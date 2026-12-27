import {
  buildArchitectPlanPrompt,
  buildArchitectReviewPrompt,
  buildCoderEditorPrompt,
  buildProjectAuditPrompt,
  parseAudit,
  parseMilestones,
  parseTasksFromResponse,
  parseVerdictFromResponse,
} from "./prompts"
import { BatonPairRunner, createPairRun, splitTasks, type BatonPair, type PairDriver, type PairResult } from "./pair"
import { buildImprovePrompt, parseImprovements } from "./improve"
import type { BatonMilestone, BatonProject, HandoffOutcome, ProjectAudit, ProjectWork } from "./project"
import type {
  BatonDiffStats,
  BatonSharedState,
  BatonTask,
  BatonTestStatus,
  BatonVerdict,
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
    /** The same question again after an outage. A reviewer still judges the files as they were the first time. */
    retrying?: boolean
  }): Promise<string>
  captureDiff(): Promise<{ diff: string; stats: BatonDiffStats }>
  runTests(command: string, signal: AbortSignal): Promise<BatonTestStatus>
  describeRepo(): Promise<string>
  abortSession?(sessionID: string): Promise<void>
  /** Needed for a second coder. */
  pair?: PairDriver
}

export interface HandoffStateSink {
  get(): BatonSharedState
  update(patch: Partial<BatonSharedState>): void
}

export type HandoffOptions = {
  /** Let the planner answer with milestones when the goal is a whole project. */
  offerMilestones?: boolean
  /** Set for one milestone of a project, which carries on afterwards. */
  milestone?: { feedback?: string; maxRounds: number; onRound: () => void }
  signal?: AbortSignal
  /** Wraps each question to a model, so a project can wait out an outage. */
  retry?: <T>(work: () => Promise<T>) => Promise<T>
}

export type HandoffResult = HandoffOutcome | { kind: "project"; milestones: BatonMilestone[] }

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
  return tasks.map((task) =>
    task.status === "in_progress" || task.status === "pending" ? { ...task, status: "done" } : task,
  )
}

export class BatonHandoffController {
  private activeAbort: AbortController | null = null
  private pairRunner: BatonPairRunner | undefined

  constructor(
    private readonly driver: HandoffDriver,
    private readonly sink: HandoffStateSink,
  ) {}

  isRunning(): boolean {
    return this.activeAbort !== null
  }

  /** Stop waiting for the slower of two coders. False when neither has finished yet. */
  finishPair(): boolean {
    return this.pairRunner?.finishNow() ?? false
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
      ...(state.pairRun?.active ? state.pairRun.lanes : []).map(
        (lane) => lane.sessionID && this.driver.abortSession?.(lane.sessionID),
      ),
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
    this.sink.update(role === "orchestrator" ? { orchestratorSessionID: sessionID } : { coderSessionID: sessionID })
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

  /** The last look at a finished project. Undefined when the reply couldn't be read, even after asking again. */
  async auditProject(
    project: BatonProject,
    options: Pick<HandoffOptions, "retry"> & { signal: AbortSignal },
  ): Promise<ProjectAudit | undefined> {
    const model = this.sink.get().orchestratorModel
    if (!model) throw new Error("Select a Cloud Orchestrator model first (/orchestrator).")
    const controller = this.start(options.signal)
    try {
      const command = this.sink.get().testStatus.command.trim()
      if (command) {
        this.sink.update({
          phase: "testing",
          testStatus: { ...this.sink.get().testStatus, status: "running", command },
        })
        this.sink.update({ testStatus: await this.driver.runTests(command, controller.signal) })
      }
      this.sink.update({ phase: "reviewing" })
      const ask = async () => {
        await this.refreshDiff()
        if (controller.signal.aborted) return undefined
        const text = buildProjectAuditPrompt(project, this.sink.get())
        return parseAudit(await this.ask("orchestrator", model, text, controller.signal, options.retry))
      }
      const audit = (await ask()) ?? (await ask())
      // A failing check outranks the model's word that nothing is missing.
      if (audit?.missing.length === 0 && this.sink.get().testStatus.status === "failed")
        return { missing: [{ title: "Make the check pass", details: `\`${command}\` fails on the finished project.` }] }
      return audit
    } catch (error) {
      if (controller.signal.aborted) return undefined
      throw error
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }

  /** Ask the orchestrator what to improve next, once everything asked for is built. */
  async improveProject(
    project: BatonProject,
    options: Pick<HandoffOptions, "retry"> & { signal: AbortSignal },
  ): Promise<ProjectWork[] | undefined> {
    const model = this.sink.get().orchestratorModel
    if (!model) throw new Error("Select a Cloud Orchestrator model first (/orchestrator).")
    const controller = this.start(options.signal)
    try {
      this.sink.update({ phase: "planning" })
      const ask = async () => {
        if (controller.signal.aborted) return undefined
        const text = buildImprovePrompt(project, this.sink.get())
        return parseImprovements(await this.ask("orchestrator", model, text, controller.signal, options.retry))
      }
      return (await ask()) ?? (await ask())
    } catch (error) {
      if (controller.signal.aborted) return undefined
      throw error
    } finally {
      if (this.activeAbort === controller) this.activeAbort = null
    }
  }

  private start(signal?: AbortSignal): AbortController {
    const controller = new AbortController()
    if (signal?.aborted) controller.abort()
    signal?.addEventListener("abort", () => controller.abort(), { once: true })
    this.activeAbort = controller
    return controller
  }

  private ask(
    role: HandoffRole,
    model: ModelSelection,
    text: string,
    signal: AbortSignal,
    retry: HandoffOptions["retry"] = (work) => work(),
  ): Promise<string> {
    const tries = { count: 0 }
    return retry(async () => {
      const retrying = tries.count++ > 0
      const sessionID = await this.driver.ensureSession(role, model)
      this.sink.update(role === "orchestrator" ? { orchestratorSessionID: sessionID } : { coderSessionID: sessionID })
      return this.driver.promptAndWait({ role, sessionID, model, text, signal, retrying })
    })
  }

  /** Two coders, unless the work was to be shared and didn't split. */
  private pairFor(pair: BatonPair | undefined, tasks: readonly BatonTask[]): BatonPair | undefined {
    if (!pair || !this.driver.pair) return undefined
    return pair.mode === "compare" || splitTasks(tasks) ? pair : undefined
  }

  private async runPair(
    pair: BatonPair,
    input: {
      goal: string
      plan: string
      models: ModelSelection[]
      orchestrator: ModelSelection
      signal: AbortSignal
      retry?: HandoffOptions["retry"]
    },
  ): Promise<PairResult> {
    this.sink.update({ pairRun: createPairRun(pair.mode, input.models) })
    const runner = new BatonPairRunner(this.driver.pair!, {
      get: () => this.sink.get().pairRun!,
      update: (pairRun) => this.sink.update({ pairRun }),
    })
    this.pairRunner = runner
    try {
      return await runner.run({
        goal: input.goal,
        text: (lane) =>
          buildCoderEditorPrompt(
            input.goal,
            input.plan,
            this.sink.get(),
            undefined,
            pair.mode === "share" ? lane : undefined,
          ),
        command: this.sink.get().testStatus.command.trim(),
        ask: (text) => {
          this.sink.update({ phase: "reviewing" })
          return this.ask("orchestrator", input.orchestrator, text, input.signal, input.retry)
        },
        signal: input.signal,
        retry: input.retry,
      })
    } finally {
      this.pairRunner = undefined
    }
  }

  async runHandoff(goal: string, options: HandoffOptions = {}): Promise<HandoffResult> {
    const trimmedGoal = goal.trim()
    if (!trimmedGoal) return { kind: "aborted" }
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

    const controller = this.start(options.signal)
    const { milestone, retry } = options

    try {
      this.sink.update({
        goal: trimmedGoal,
        phase: "planning",
        round: 0,
        tasks: [],
        feedbackHistory: [],
        suggestion: undefined,
        error: undefined,
        pairRun: undefined,
      })

      await this.refreshDiff()
      if (controller.signal.aborted) return { kind: "aborted" }

      const repoContext = await this.driver.describeRepo()
      if (controller.signal.aborted) return { kind: "aborted" }

      const architectPlan = await this.ask(
        "orchestrator",
        initial.orchestratorModel,
        buildArchitectPlanPrompt(trimmedGoal, repoContext, {
          offerMilestones: options.offerMilestones,
          lastFeedback: milestone?.feedback,
          share: initial.pair?.mode === "share" && Boolean(this.driver.pair),
        }),
        controller.signal,
        retry,
      )
      if (controller.signal.aborted) return { kind: "aborted" }

      const milestones = options.offerMilestones ? parseMilestones(architectPlan) : undefined
      if (milestones) return { kind: "project", milestones }

      const parsedTasks = parseTasksFromResponse(architectPlan)
      const tasks: BatonTask[] =
        parsedTasks.length > 0 ? parsedTasks : [{ id: "t1", title: trimmedGoal.slice(0, 120), status: "pending" }]
      this.sink.update({ tasks })

      let feedback: string | undefined
      const maxRounds = Math.max(1, Math.min(initial.maxRounds || 3, milestone?.maxRounds ?? Infinity))

      for (let round = 1; round <= maxRounds; round += 1) {
        if (controller.signal.aborted) return { kind: "aborted" }

        const stateBeforeCode = this.sink.get()
        const pair = round === 1 ? this.pairFor(initial.pair, tasks) : undefined
        const activeTasks = pair
          ? stateBeforeCode.tasks.map((task) =>
              task.status === "pending" ? { ...task, status: "in_progress" as const } : task,
            )
          : markNextTaskInProgress(stateBeforeCode.tasks)
        this.sink.update({
          round,
          phase: "coding",
          tasks: activeTasks,
        })
        milestone?.onRound()

        // Read the coder again each round, so switching machine or model mid-run applies from the next round.
        const coderModel = this.sink.get().coderModel ?? initial.coderModel
        const extra = { conflicts: [] as string[] }
        if (pair) {
          const result = await this.runPair(pair, {
            goal: trimmedGoal,
            plan: architectPlan,
            models: [coderModel, pair.model],
            orchestrator: initial.orchestratorModel,
            signal: controller.signal,
            retry,
          })
          if (controller.signal.aborted) return { kind: "aborted" }
          if (result.kind === "blocked") {
            if (!milestone) this.sink.update({ phase: "awaiting_user", error: result.reason })
            return { kind: "stopped", feedback: result.reason }
          }
          extra.conflicts = result.conflicts
          this.sink.update({ phase: "coding" })
        }
        if (!pair || extra.conflicts.length > 0) {
          const run = this.sink.get().pairRun
          if (run) this.sink.update({ pairRun: { ...run, active: false } })
          const clash =
            extra.conflicts.length > 0
              ? `Two coders' work was combined and these files clash: ${extra.conflicts.join(", ")}. Keep what both sides meant and remove every conflict marker. A file without markers holds only one side's version.`
              : feedback
          const coderPrompt = buildCoderEditorPrompt(trimmedGoal, architectPlan, this.sink.get(), clash)
          await this.ask("coder", coderModel, coderPrompt, controller.signal, retry)
        }
        if (controller.signal.aborted) return { kind: "aborted" }

        await this.refreshDiff()
        if (controller.signal.aborted) return { kind: "aborted" }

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
          if (controller.signal.aborted) return { kind: "aborted" }
        }

        this.sink.update({ phase: "reviewing" })
        const stateBeforeReview = this.sink.get()
        const reviewReply = await this.ask(
          "orchestrator",
          initial.orchestratorModel,
          buildArchitectReviewPrompt(trimmedGoal, stateBeforeReview),
          controller.signal,
          retry,
        )
        if (controller.signal.aborted) return { kind: "aborted" }

        const reply = parseVerdictFromResponse(reviewReply)
        // The next milestone builds on this one, so a failing check outranks an approval.
        const verdict: BatonVerdict =
          milestone && reply.decision === "approve" && stateBeforeReview.testStatus.status === "failed"
            ? {
                ...reply,
                decision: "revise",
                feedback: `The check \`${stateBeforeReview.testStatus.command}\` still fails. Fix that first.`,
              }
            : reply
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
          if (!milestone) this.sink.update({ phase: "done" })
          return { kind: "approved", summary: verdict.summary }
        }
        feedback = verdict.feedback || verdict.summary
        if (verdict.decision === "stop" || round >= maxRounds) {
          if (!milestone) this.sink.update({ phase: "awaiting_user" })
          return { kind: verdict.decision === "stop" ? "stopped" : "rejected", feedback }
        }
      }
      return { kind: "aborted" }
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
