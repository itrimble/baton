import { describe, expect, test } from "bun:test"
import { computeDiffStats } from "./git"
import { BatonHandoffController, type HandoffDriver } from "./handoff"
import { isMcodeModel, MCODE_MODEL } from "./mcode"
import { createProject } from "./project"
import { parseAudit, parseMilestones, parseTasksFromResponse, parseVerdictFromResponse } from "./prompts"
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
    const raw = ["```baton-tasks", "{not valid json", "```", "- [ ] Update parser", "- [ ] Verify edge cases"].join(
      "\n",
    )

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

describe("whole projects", () => {
  const block = (name: string, value: unknown) => `\`\`\`${name}\n${JSON.stringify(value)}\n\`\`\``

  test("reads two or more milestones, and treats anything else as one job", () => {
    expect(
      parseMilestones(
        block("baton-milestones", [
          { id: "M1", title: "Move\n around", status: "done" },
          { id: "M2", title: "Doors", details: "Open and close" },
          { title: "" },
        ]),
      ),
    ).toEqual([
      { id: "M1", title: "Move around", status: "done" },
      { id: "M2", title: "Doors", details: "Open and close", status: "pending" },
    ])
    expect(parseMilestones(block("baton-milestones", [{ id: "M1", title: "Only one" }]))).toBeUndefined()
    expect(parseMilestones(block("baton-tasks", [{ title: "a" }, { title: "b" }]))).toBeUndefined()
    const repeated = [
      { id: "M", title: "a" },
      { id: "M", title: "b" },
    ]
    expect(parseMilestones(block("baton-milestones", repeated))?.map((item) => item.id)).toEqual(["M1", "M2"])
  })

  test("never reads an unclear final check as finished", () => {
    expect(parseAudit(block("baton-audit", { missing: [] }))).toEqual({ missing: [] })
    expect(parseAudit(block("baton-audit", { missing: [{ title: "Saving" }] }))).toEqual({
      missing: [{ title: "Saving" }],
    })
    expect(parseAudit(block("baton-audit", { missing: ["Saving"] }))).toBeUndefined()
    expect(parseAudit("Everything is there.")).toBeUndefined()
  })

  function setup(replies: string[], testStatuses: ("passed" | "failed")[] = []) {
    const state: { current: BatonSharedState } = {
      current: {
        ...createInitialBatonState(),
        maxRounds: 3,
        orchestratorModel: { providerID: "cli", modelID: "gemini" },
        coderModel: { providerID: "lab", modelID: "qwen" },
        testStatus: { status: "idle", command: "npm run check", output: "" },
      },
    }
    const prompts: string[] = []
    const driver: HandoffDriver = {
      ensureSession: async (role) => role,
      describeRepo: async () => "repo",
      async promptAndWait(input) {
        prompts.push(input.text)
        return input.role === "coder" ? "edited" : (replies.shift() ?? "")
      },
      captureDiff: async () => ({ diff: "", stats: { files: 0, additions: 0, deletions: 0 } }),
      runTests: async (command) => ({ status: testStatuses.shift() ?? "passed", command, output: "" }),
    }
    const sink = {
      get: () => state.current,
      update: (patch: Partial<BatonSharedState>) => {
        state.current = { ...state.current, ...patch }
      },
    }
    return { controller: new BatonHandoffController(driver, sink), prompts, state, driver }
  }
  const plan = block("baton-tasks", [{ id: "t1", title: "Work" }])
  const approve = block("baton-verdict", { decision: "approve", summary: "Good" })

  test("hands back milestones instead of coding them as one job", async () => {
    const milestones = [
      { id: "M1", title: "a" },
      { id: "M2", title: "b" },
    ]
    const run = setup([block("baton-milestones", milestones)])
    const result = await run.controller.runHandoff("Build BRIEF.md", { offerMilestones: true })
    expect(result.kind).toBe("project")
    expect(run.prompts).toHaveLength(1)
    expect(run.controller.isRunning()).toBe(false)
  })

  test("a failing check outranks an approval inside a project", async () => {
    const run = setup([plan, approve, approve], ["failed", "passed"])
    const rounds: number[] = []
    const result = await run.controller.runHandoff("M1", { milestone: { maxRounds: 3, onRound: () => rounds.push(1) } })
    expect(result).toEqual({ kind: "approved", summary: "Good" })
    expect(rounds).toHaveLength(2)
    expect(run.prompts[3]).toContain("The check `npm run check` still fails.")
    // The project is still going, so nothing may read as finished.
    expect(run.state.current.phase).toBe("reviewing")
  })

  test("a fresh plan is told why the last one failed", async () => {
    const run = setup([plan, approve])
    await run.controller.runHandoff("M1", { milestone: { feedback: "Doors stick", maxRounds: 1, onRound() {} } })
    expect(run.prompts[0]).toContain("Doors stick")
    expect(run.prompts[0]).not.toContain("baton-milestones")
  })

  test("a failing check stops a project from finishing", async () => {
    const nothing = block("baton-audit", { missing: [] })
    const run = setup([nothing, nothing], ["failed", "passed"])
    const project = createProject("g", [{ id: "M1", title: "a", status: "done" }])
    const signal = new AbortController().signal
    const audit = await run.controller.auditProject(project, { signal })
    expect(audit?.missing.map((item) => item.title)).toEqual(["Make the check pass"])
    expect(await run.controller.auditProject(project, { signal })).toEqual({ missing: [] })
  })

  test("asking the reviewer again after an outage is marked as the same question", async () => {
    const run = setup([plan])
    const asked: (boolean | undefined)[] = []
    const ask = run.driver.promptAndWait
    run.driver.promptAndWait = async (input) => {
      if (!input.text.includes("### Unified Diff")) return ask(input)
      asked.push(input.retrying)
      if (asked.length === 1) throw new Error("503")
      return approve
    }
    const result = await run.controller.runHandoff("M1", {
      milestone: { maxRounds: 1, onRound() {} },
      retry: (work) => work().catch(() => work()),
    })
    expect(result.kind).toBe("approved")
    expect(asked).toEqual([false, true])
  })

  test("stopping the project stops the handoff it is in", async () => {
    const abort = new AbortController()
    const run = setup([plan, approve])
    const result = run.controller.runHandoff("M1", {
      signal: abort.signal,
      milestone: { maxRounds: 3, onRound: () => abort.abort() },
    })
    expect(await result).toEqual({ kind: "aborted" })
  })
})
