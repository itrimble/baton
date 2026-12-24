import {
  buildArchitectPlanPrompt,
  buildArchitectReviewPrompt,
  buildCoderEditorPrompt,
  parseTasksFromResponse,
  parseVerdictFromResponse,
} from "./prompts"
import type {
  BatonDiffStats,
  BatonSharedState,
  BatonTask,
  BatonTestStatus,
  ModelSelection,
} from "./types"

export type HandoffRole = "orchestrator" | "coder"

export interface HandoffDriver {
  ensureSession(role: HandoffRole, model: ModelSelection): Promise<string>
  promptAndWait(input: {
    role: HandoffRole
    sessionID: string
    model: ModelSelection
    text: string
    signal: AbortSignal
  }): Promise<string>
  captureDiff(): Promise<{ diff: string; stats: BatonDiffStats }>
  runTests(command: string, signal: AbortSignal): Promise<BatonTestStatus>
  describeRepo(): Promise<string>
  abortSession?(sessionID: string): Promise<void>
}

export interface HandoffStateSink {
  get(): BatonSharedState
  update(patch: Partial<BatonSharedState>): void
}

function applyTaskUpdates(
  tasks: readonly BatonTask[],
  updates?: ReadonlyArray<{ id: string; status: BatonTask["status"] }>,
): BatonTask[] {
  if (!updates || updates.length === 0) return [...tasks]
  const map = new Map(updates.map((item) => [item.id, item.status]))
  return tasks.map((task) => {
    const next = map.get(task.id)
    return next ? { ...task, status: next } : task
  })
}

function markNextTaskInProgress(tasks: readonly BatonTask[]): BatonTask[] {
  let activated = false
  return tasks.map((task) => {
    if (!activated && task.status === "pending") {
      activated = true
      return { ...task, status: "in_progress" }
    }
    return task
  })
}

function markActiveTasksDone(tasks: readonly BatonTask[]): BatonTask[] {
  return tasks.map((task) => (task.status === "in_progress" || task.status === "pending" ? { ...task, status: "done" } : task))
}

export class BatonHandoffController {
  private activeAbort: AbortController | null = null

  constructor(
    private readonly driver: HandoffDriver,
    private readonly sink: HandoffStateSink,
  ) {}

  isRunning(): boolean {
    return this.activeAbort !== null
  }

  async abort(): Promise<void> {
    const controller = this.activeAbort
    if (!controller) return
    controller.abort()
    const state = this.sink.get()
    await Promise.allSettled([
      state.orchestratorSessionID && this.driver.abortSession
        ? this.driver.abortSession(state.orchestratorSessionID)
        : Promise.resolve(),
      state.coderSessionID && this.driver.abortSession
        ? this.driver.abortSession(state.coderSessionID)
        : Promise.resolve(),
    ])
    this.sink.update({ phase: "awaiting_user", error: "Handoff aborted by user." })
  }

  async refreshDiff(): Promise<void> {
    const captured = await this.driver.captureDiff()
    this.sink.update({ diff: captured.diff, diffStats: captured.stats })
  }

  async runTestsNow(commandOverride?: string): Promise<BatonTestStatus> {
    const current = this.sink.get()
    const command = (commandOverride ?? current.testStatus.command).trim()
    if (!command) {
      const idle: BatonTestStatus = { status: "idle", command: "", output: "" }
      this.sink.update({ testStatus: idle })
      return idle
    }
    this.sink.update({
      testStatus: { ...current.testStatus, status: "running", command },
    })
    const controller = new AbortController()
    const result = await this.driver.runTests(command, controller.signal)
    this.sink.update({ testStatus: result })
    return result
  }

  async sendDirect(role: HandoffRole, text: string): Promise<string> {
    const state = this.sink.get()
    const model = role === "orchestrator" ? state.orchestratorModel : state.coderModel
    if (!model) {
      throw new Error(`No ${role === "orchestrator" ? "Cloud Orchestrator" : "Local Coder"} model selected.`)
    }
    const sessionID = await this.driver.ensureSession(role, model)
    this.sink.update(
      role === "orchestrator" ? { orchestratorSessionID: sessionID } : { coderSessionID: sessionID },
    )
    const controller = new AbortController()
    this.activeAbort = controller
    try {
      const reply = await this.driver.promptAndWait({
        role,
        sessionID,
        model,
        text,
        signal: controller.signal,
      })
      if (role === "coder") {
        await this.refreshDiff()
      }
      return reply
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }

  async runReviewNow(): Promise<void> {
    const state = this.sink.get()
    if (!state.orchestratorModel) {
      throw new Error("Select a Cloud Orchestrator model before running review.")
    }
    const controller = new AbortController()
    this.activeAbort = controller
    try {
      await this.refreshDiff()
      if (this.sink.get().testStatus.command.trim()) {
        this.sink.update({ phase: "testing" })
        const testStatus = await this.driver.runTests(this.sink.get().testStatus.command, controller.signal)
        this.sink.update({ testStatus })
        await this.refreshDiff()
      }
      if (controller.signal.aborted) return

      this.sink.update({ phase: "reviewing", error: undefined })
      const orchestratorSessionID = await this.driver.ensureSession("orchestrator", state.orchestratorModel)
      this.sink.update({ orchestratorSessionID })

      const latest = this.sink.get()
      const reviewReply = await this.driver.promptAndWait({
        role: "orchestrator",
        sessionID: orchestratorSessionID,
        model: state.orchestratorModel,
        text: buildArchitectReviewPrompt(latest.goal || "Manual review of current changes", latest),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return

      const verdict = parseVerdictFromResponse(reviewReply)
      const nextTasks =
        verdict.decision === "approve"
          ? markActiveTasksDone(applyTaskUpdates(latest.tasks, verdict.taskUpdates))
          : applyTaskUpdates(latest.tasks, verdict.taskUpdates)

      this.sink.update({
        tasks: nextTasks,
        suggestion: verdict.next,
        feedbackHistory: [
          ...latest.feedbackHistory,
          {
            round: latest.round,
            decision: verdict.decision,
            summary: verdict.summary,
            feedback: verdict.feedback,
            timestamp: Date.now(),
          },
        ],
        phase: verdict.decision === "approve" ? "done" : "awaiting_user",
      })
    } catch (error) {
      if (!controller.signal.aborted) {
        this.sink.update({
          phase: "error",
          error: error instanceof Error ? error.message : String(error),
        })
      }
      throw error
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }

  async runHandoff(goal: string): Promise<void> {
    const trimmedGoal = goal.trim()
    if (!trimmedGoal) return
    if (this.activeAbort) {
      throw new Error("A Baton handoff is already running.")
    }

    const initial = this.sink.get()
    if (!initial.orchestratorModel) {
      throw new Error("Select a Cloud Orchestrator model first (/orchestrator).")
    }
    if (!initial.coderModel) {
      throw new Error("Select a Local Coder model first (/coder).")
    }

    const controller = new AbortController()
    this.activeAbort = controller

    try {
      this.sink.update({
        goal: trimmedGoal,
        phase: "planning",
        round: 0,
        tasks: [],
        feedbackHistory: [],
        suggestion: undefined,
        error: undefined,
      })

      await this.refreshDiff()
      if (controller.signal.aborted) return

      const orchestratorSessionID = await this.driver.ensureSession("orchestrator", initial.orchestratorModel)
      const coderSessionID = await this.driver.ensureSession("coder", initial.coderModel)
      this.sink.update({ orchestratorSessionID, coderSessionID })

      const repoContext = await this.driver.describeRepo()
      if (controller.signal.aborted) return

      const architectPlan = await this.driver.promptAndWait({
        role: "orchestrator",
        sessionID: orchestratorSessionID,
        model: initial.orchestratorModel,
        text: buildArchitectPlanPrompt(trimmedGoal, repoContext),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return

      const parsedTasks = parseTasksFromResponse(architectPlan)
      const tasks: BatonTask[] =
        parsedTasks.length > 0 ? parsedTasks : [{ id: "t1", title: trimmedGoal.slice(0, 120), status: "pending" }]
      this.sink.update({ tasks })

      let feedback: string | undefined
      const maxRounds = Math.max(1, initial.maxRounds || 3)

      for (let round = 1; round <= maxRounds; round += 1) {
        if (controller.signal.aborted) return

        const stateBeforeCode = this.sink.get()
        const activeTasks = markNextTaskInProgress(stateBeforeCode.tasks)
        this.sink.update({
          round,
          phase: "coding",
          tasks: activeTasks,
        })

        // Read the coder again each round, so switching machine or model mid-run applies from the next round.
        const coderModel = this.sink.get().coderModel ?? initial.coderModel
        const roundSessionID = await this.driver.ensureSession("coder", coderModel)
        this.sink.update({ coderSessionID: roundSessionID })
        const coderPrompt = buildCoderEditorPrompt(
          trimmedGoal,
          architectPlan,
          this.sink.get(),
          feedback,
        )
        await this.driver.promptAndWait({
          role: "coder",
          sessionID: roundSessionID,
          model: coderModel,
          text: coderPrompt,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return

        await this.refreshDiff()
        if (controller.signal.aborted) return

        const testCommand = this.sink.get().testStatus.command.trim()
        if (testCommand) {
          this.sink.update({
            phase: "testing",
            testStatus: { ...this.sink.get().testStatus, status: "running", command: testCommand },
          })
          const testResult = await this.driver.runTests(testCommand, controller.signal)
          this.sink.update({ testStatus: testResult })
          // Tests can write files too, such as screenshots, and the reviewer should see those.
          await this.refreshDiff()
          if (controller.signal.aborted) return
        }

        this.sink.update({ phase: "reviewing" })
        const stateBeforeReview = this.sink.get()
        const reviewReply = await this.driver.promptAndWait({
          role: "orchestrator",
          sessionID: orchestratorSessionID,
          model: initial.orchestratorModel,
          text: buildArchitectReviewPrompt(trimmedGoal, stateBeforeReview),
          signal: controller.signal,
        })
        if (controller.signal.aborted) return

        const verdict = parseVerdictFromResponse(reviewReply)
        const updatedTasks =
          verdict.decision === "approve"
            ? markActiveTasksDone(applyTaskUpdates(stateBeforeReview.tasks, verdict.taskUpdates))
            : applyTaskUpdates(stateBeforeReview.tasks, verdict.taskUpdates)

        this.sink.update({
          tasks: updatedTasks,
          suggestion: verdict.next,
          feedbackHistory: [
            ...stateBeforeReview.feedbackHistory,
            {
              round,
              decision: verdict.decision,
              summary: verdict.summary,
              feedback: verdict.feedback,
              timestamp: Date.now(),
            },
          ],
        })

        if (verdict.decision === "approve") {
          this.sink.update({ phase: "done" })
          return
        }
        if (verdict.decision === "stop" || round >= maxRounds) {
          this.sink.update({ phase: "awaiting_user" })
          return
        }
        feedback = verdict.feedback || verdict.summary
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.sink.update({
          phase: "error",
          error: error instanceof Error ? error.message : String(error),
        })
      }
      throw error
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }
}
