import { describe, expect, test } from "bun:test"
import { computeDiffStats } from "./git"
import { BatonHandoffController, type HandoffDriver } from "./handoff"
import { isMcodeModel, MCODE_MODEL } from "./mcode"
import { parseTasksFromResponse, parseVerdictFromResponse } from "./prompts"
import { createInitialBatonState, type BatonSharedState } from "./types"

describe("Baton prompt parsers", () => {
  test("parses fenced baton-tasks JSON block", () => {
    const raw = [
      "Here is the plan:",
      "```baton-tasks",
      '[{"id":"t1","title":"Add cache miss check"},{"id":"t2","title":"Add unit test"}]',
      "```",
    ].join("\n")

    const tasks = parseTasksFromResponse(raw)
    expect(tasks).toEqual([
      { id: "t1", title: "Add cache miss check", status: "pending" },
      { id: "t2", title: "Add unit test", status: "pending" },
    ])
  })

  test("falls back to markdown checklist when baton-tasks JSON is missing or malformed", () => {
    const raw = [
      "```baton-tasks",
      "{not valid json",
      "```",
      "- [ ] Update parser",
      "- [ ] Verify edge cases",
    ].join("\n")

    const tasks = parseTasksFromResponse(raw)
    expect(tasks).toEqual([
      { id: "t1", title: "Update parser", status: "pending" },
      { id: "t2", title: "Verify edge cases", status: "pending" },
    ])
  })

  test("parses fenced baton-verdict JSON block for approve, revise, and stop", () => {
    const revise = parseVerdictFromResponse(
      'Review complete.\n```baton-verdict\n{"decision":"revise","summary":"Handle empty list","feedback":"Return 0 when empty","taskUpdates":[{"id":"t1","status":"in_progress"}]}\n```',
    )
    expect(revise.decision).toBe("revise")
    expect(revise.summary).toBe("Handle empty list")
    expect(revise.feedback).toBe("Return 0 when empty")
    expect(revise.taskUpdates).toEqual([{ id: "t1", status: "in_progress" }])

    const approve = parseVerdictFromResponse(
      '<baton-verdict>{"decision":"approve","summary":"Looks solid","feedback":"","taskUpdates":[{"id":"t1","status":"done"}]}</baton-verdict>',
    )
    expect(approve.decision).toBe("approve")
    expect(approve.taskUpdates).toEqual([{ id: "t1", status: "done" }])

    const stop = parseVerdictFromResponse(
      '```baton-verdict\n{"decision":"stop","summary":"Missing fixture","feedback":"Need sample data"}\n```',
    )
    expect(stop.decision).toBe("stop")
  })

  test("falls back safely on plain-text verdict", () => {
    const approved = parseVerdictFromResponse("LGTM, approved.")
    expect(approved.decision).toBe("approve")

    const needsWork = parseVerdictFromResponse("There is a bug when input is empty, please fix.")
    expect(needsWork.decision).toBe("revise")
    expect(needsWork.feedback).toContain("empty")
  })
})

describe("computeDiffStats", () => {
  test("counts files, additions, and deletions from unified diff", () => {
    const diff = [
      "diff --git a/foo.ts b/foo.ts",
      "--- a/foo.ts",
      "+++ b/foo.ts",
      "@@ -1,2 +1,3 @@",
      "-const a = 1",
      "+const a = 2",
      "+const b = 3",
    ].join("\n")

    expect(computeDiffStats(diff)).toEqual({ files: 1, additions: 2, deletions: 1 })
    expect(computeDiffStats("")).toEqual({ files: 0, additions: 0, deletions: 0 })
  })
})

describe("BatonHandoffController", () => {
  function createHarness(maxRounds = 3) {
    let state: BatonSharedState = {
      ...createInitialBatonState(),
      maxRounds,
      orchestratorModel: { providerID: "anthropic", modelID: "claude-sonnet" },
      coderModel: { providerID: "ollama", modelID: "qwen3-coder" },
      testStatus: { status: "idle", command: "bun test", output: "" },
    }
    const sink = {
      get: () => state,
      update: (patch: Partial<BatonSharedState>) => {
        state = { ...state, ...patch }
      },
    }
    return {
      sink,
      getState: () => state,
    }
  }

  test("runs Architect -> Coder -> Tests -> Review -> Revise -> Approve loop", async () => {
    const harness = createHarness(3)
    const coderPrompts: string[] = []
    let coderCalls = 0
    let orchestratorCalls = 0

    const driver: HandoffDriver = {
      async ensureSession(role) {
        return role === "orchestrator" ? "orch-1" : "coder-1"
      },
      async describeRepo() {
        return "Working directory: /tmp/repo"
      },
      async promptAndWait(input) {
        if (input.role === "orchestrator") {
          orchestratorCalls += 1
          if (orchestratorCalls === 1) {
            return 'Plan:\n```baton-tasks\n[{"id":"t1","title":"Fix empty queue"}]\n```'
          }
          if (orchestratorCalls === 2) {
            return '```baton-verdict\n{"decision":"revise","summary":"Still fails empty test","feedback":"Guard length === 0 before dividing"}\n```'
          }
          return '```baton-verdict\n{"decision":"approve","summary":"All checks pass","feedback":"","taskUpdates":[{"id":"t1","status":"done"}]}\n```'
        }
        coderCalls += 1
        coderPrompts.push(input.text)
        return `Applied round ${coderCalls} edits.`
      },
      async captureDiff() {
        return {
          diff: `diff --git a/q.ts b/q.ts\n--- a/q.ts\n+++ b/q.ts\n@@ -1 +1 @@\n-x\n+round-${coderCalls}`,
          stats: { files: 1, additions: 1, deletions: 1 },
        }
      },
      async runTests(command) {
        if (coderCalls === 1) {
          return {
            status: "failed",
            command,
            exitCode: 1,
            output: "AssertionError: ZeroDivisionError",
            updatedAt: 1000,
          }
        }
        return {
          status: "passed",
          command,
          exitCode: 0,
          output: "1 pass",
          updatedAt: 2000,
        }
      },
    }

    const controller = new BatonHandoffController(driver, harness.sink)
    await controller.runHandoff("Return 0 for empty queue")

    const final = harness.getState()
    expect(final.phase).toBe("done")
    expect(final.round).toBe(2)
    expect(final.tasks).toEqual([{ id: "t1", title: "Fix empty queue", status: "done" }])
    expect(final.testStatus.status).toBe("passed")
    expect(final.feedbackHistory).toHaveLength(2)
    expect(final.feedbackHistory[0]?.decision).toBe("revise")
    expect(final.feedbackHistory[1]?.decision).toBe("approve")
    expect(coderPrompts[1]).toContain("Guard length === 0 before dividing")
    expect(coderPrompts[1]).toContain("ZeroDivisionError")
  })

  test("stops in awaiting_user when maxRounds is reached without approval", async () => {
    const harness = createHarness(2)
    let orchestratorCalls = 0

    const driver: HandoffDriver = {
      async ensureSession(role) {
        return role === "orchestrator" ? "orch-1" : "coder-1"
      },
      async describeRepo() {
        return "repo"
      },
      async promptAndWait(input) {
        if (input.role === "orchestrator") {
          orchestratorCalls += 1
          if (orchestratorCalls === 1) {
            return '```baton-tasks\n[{"id":"t1","title":"Task 1"}]\n```'
          }
          return '```baton-verdict\n{"decision":"revise","summary":"Needs another pass","feedback":"Still missing edge case"}\n```'
        }
        return "Edited"
      },
      async captureDiff() {
        return { diff: "", stats: { files: 0, additions: 0, deletions: 0 } }
      },
      async runTests(command) {
        return { status: "passed", command, exitCode: 0, output: "ok", updatedAt: 1 }
      },
    }

    const controller = new BatonHandoffController(driver, harness.sink)
    await controller.runHandoff("Test max rounds")

    const final = harness.getState()
    expect(final.phase).toBe("awaiting_user")
    expect(final.round).toBe(2)
    expect(final.feedbackHistory).toHaveLength(2)
  })

  test("a machine switch during a run applies from the next round", async () => {
    const harness = createHarness(2)
    const used: string[] = []
    let orchestratorCalls = 0
    const driver: HandoffDriver = {
      async ensureSession(role, model) {
        return `${role}-${model.providerID}`
      },
      async describeRepo() {
        return "repo"
      },
      async promptAndWait(input) {
        if (input.role === "coder") {
          used.push(`${input.model.providerID} ${input.sessionID}`)
          harness.sink.update({ coderModel: { providerID: "lab-strix2", modelID: "deepseek" } })
          return "Edited"
        }
        orchestratorCalls += 1
        if (orchestratorCalls === 1) return '```baton-tasks\n[{"id":"t1","title":"Task 1"}]\n```'
        return '```baton-verdict\n{"decision":"revise","summary":"Again","feedback":"Again"}\n```'
      },
      async captureDiff() {
        return { diff: "", stats: { files: 0, additions: 0, deletions: 0 } }
      },
      async runTests(command) {
        return { status: "passed", command, exitCode: 0, output: "ok", updatedAt: 1 }
      },
    }
    const first = harness.getState().coderModel!.providerID
    await new BatonHandoffController(driver, harness.sink).runHandoff("Switch boxes")
    expect(used).toEqual([`${first} coder-${first}`, "lab-strix2 coder-lab-strix2"])
  })

  test("identifies cli/mcode orchestrator model", () => {
    expect(isMcodeModel(MCODE_MODEL)).toBe(true)
    expect(isMcodeModel({ providerID: "lab", modelID: "halogen-qwen4-35b-a3b" })).toBe(false)
    expect(isMcodeModel(null)).toBe(false)
  })
})
