import { describe, expect, test } from "bun:test"
import type { LandResult } from "./copies"
import { BatonHandoffController, type HandoffDriver } from "./handoff"
import type { LaneID, PairDriver, PairMode } from "./pair"
import { buildArchitectPlanPrompt, parsePick } from "./prompts"
import { createInitialBatonState, type BatonSharedState } from "./types"

const block = (name: string, value: unknown) => `\`\`\`${name}\n${JSON.stringify(value)}\n\`\`\``
const approve = block("baton-verdict", { decision: "approve", summary: "Good" })
const revise = block("baton-verdict", { decision: "revise", summary: "No", feedback: "Fix it" })
const pickB = block("baton-pick", { winner: "b", reason: "Handles empty input" })
const onePlan = block("baton-tasks", [{ id: "t1", title: "Work" }])
const sharedPlan = block("baton-tasks", [
  { id: "t1", title: "Engine", coder: "a" },
  { id: "t2", title: "Menus", coder: "b" },
])

type Lane = { fails?: string; files?: number; check?: "passed" | "failed"; hangs?: boolean }

function setup(input: {
  mode?: PairMode
  replies: string[]
  lanes?: Partial<Record<LaneID, Lane>>
  land?: LandResult
  onCode?: (lane: LaneID) => void
}) {
  const state: { current: BatonSharedState } = {
    current: {
      ...createInitialBatonState(),
      orchestratorModel: { providerID: "cli", modelID: "gemini" },
      coderModel: { providerID: "lab-strix1", modelID: "qwen" },
      pair: { mode: input.mode ?? "compare", model: { providerID: "lab-strix2", modelID: "deepseek" } },
      testStatus: { status: "idle", command: "npm run check", output: "" },
    },
  }
  const log: string[] = []
  const prompts: { who: string; text: string }[] = []
  const lane = (id: LaneID): Lane => input.lanes?.[id] ?? {}
  const pair: PairDriver = {
    open: async () => void log.push("open"),
    async code({ lane: id, model, text, signal }) {
      log.push(`code ${id} ${model.modelID}`)
      prompts.push({ who: id, text })
      input.onCode?.(id)
      if (lane(id).fails) throw new Error(lane(id).fails)
      if (lane(id).hangs)
        await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("Aborted"))))
    },
    diff: async (id) => ({
      diff: `diff of ${id}`,
      stats: { files: lane(id).files ?? 1, additions: 1, deletions: 0 },
    }),
    async check(id, command) {
      log.push(`check ${id}`)
      return { status: lane(id).check ?? "passed", command, output: "" }
    },
    async land(lanes) {
      log.push(`land ${lanes.join("+")}`)
      return input.land ?? { conflicts: [], blocked: [] }
    },
    async close(options) {
      log.push(options?.keep ? "keep copies" : "remove copies")
      return "/copies"
    },
  }
  const driver: HandoffDriver = {
    pair,
    ensureSession: async (role) => role,
    describeRepo: async () => "repo",
    async promptAndWait(request) {
      prompts.push({ who: request.role, text: request.text })
      log.push(request.role === "coder" ? "code project" : "ask")
      return request.role === "coder" ? "edited" : (input.replies.shift() ?? "")
    },
    captureDiff: async () => ({ diff: "", stats: { files: 0, additions: 0, deletions: 0 } }),
    async runTests(command) {
      log.push("check project")
      return { status: "passed", command, output: "" }
    },
  }
  const controller = new BatonHandoffController(driver, {
    get: () => state.current,
    update: (patch) => void (state.current = { ...state.current, ...patch }),
  })
  return { controller, log, prompts, state }
}

describe("comparing two coders", () => {
  test("gives both the same prompt, keeps the picked version, then checks and reviews it as usual", async () => {
    const run = setup({ replies: [onePlan, pickB, approve] })
    expect(await run.controller.runHandoff("Build it")).toEqual({ kind: "approved", summary: "Good" })
    expect(run.log).toEqual([
      "ask",
      "open",
      "code a qwen",
      "code b deepseek",
      "check a",
      "check b",
      "ask",
      "land b",
      "remove copies",
      "check project",
      "ask",
    ])
    const [a, b] = ["a", "b"].map((who) => run.prompts.find((prompt) => prompt.who === who)?.text)
    expect(a).toBe(b!)
    expect(run.state.current.pairRun).toMatchObject({ winner: "b", note: "Coder B won: Handles empty input" })
  })

  test("the picker isn't told which model made which version", async () => {
    const run = setup({ replies: [onePlan, pickB, approve] })
    await run.controller.runHandoff("Build it")
    const pick = run.prompts.find((prompt) => prompt.text.includes("### Version a"))!.text
    expect(pick).toContain("diff of a")
    expect(pick).not.toMatch(/qwen|deepseek|strix/)
  })

  test("a version whose checks pass beats one whose checks fail, without asking", async () => {
    const run = setup({ replies: [onePlan, approve], lanes: { b: { check: "failed" } } })
    await run.controller.runHandoff("Build it")
    expect(run.log).toContain("land a")
    expect(run.log.filter((entry) => entry === "ask")).toHaveLength(2)
  })

  test("carries on with one coder when the other fails or changes nothing", async () => {
    for (const lanes of [{ a: { fails: "strix1 is down" } }, { a: { files: 0 } }]) {
      const run = setup({ replies: [onePlan, approve], lanes })
      expect((await run.controller.runHandoff("Build it")).kind).toBe("approved")
      expect(run.log).toContain("land b")
      expect(run.log).not.toContain("check a")
    }
  })

  test("reports the error when both fail, and removes the copies", async () => {
    const run = setup({ replies: [onePlan], lanes: { a: { fails: "down 1" }, b: { fails: "down 2" } } })
    await expect(run.controller.runHandoff("Build it")).rejects.toThrow("down 1")
    expect(run.log.at(-1)).toBe("remove copies")
  })

  test("fixes after a rejected review go to the normal coder in the project", async () => {
    const run = setup({ replies: [onePlan, pickB, revise, approve] })
    expect((await run.controller.runHandoff("Build it")).kind).toBe("approved")
    expect(run.log.filter((entry) => entry.startsWith("code "))).toEqual([
      "code a qwen",
      "code b deepseek",
      "code project",
    ])
    expect(run.state.current.pairRun?.active).toBe(false)
  })

  test("asks once more after an unreadable pick, then uses the first coder and says so", async () => {
    const run = setup({ replies: [onePlan, "B is nicer", "Still B", approve] })
    await run.controller.runHandoff("Build it")
    expect(run.log).toContain("land a")
    expect(run.state.current.pairRun?.note).toContain("no clear pick")
    expect(parsePick(block("baton-pick", { winner: "c" }))).toBeUndefined()
  })

  test("stops, and keeps both versions, when the user edited the same files", async () => {
    const run = setup({ replies: [onePlan, pickB], land: { conflicts: [], blocked: ["app.js"] } })
    const result = await run.controller.runHandoff("Build it")
    expect(result).toMatchObject({ kind: "stopped" })
    expect(run.state.current.error).toBe(
      "You changed app.js while the coders worked, so nothing was applied. Their versions are in /copies",
    )
    expect(run.log.at(-1)).toBe("keep copies")
    expect(run.state.current.pairRun).toMatchObject({ winner: undefined, landed: false })
  })

  test("can stop waiting for the slow coder once the other is done", async () => {
    const run = setup({ replies: [onePlan, approve], lanes: { b: { hangs: true } } })
    const result = run.controller.runHandoff("Build it")
    while (run.state.current.pairRun?.lanes[0]?.status !== "ready") await Bun.sleep(1)
    expect(run.controller.finishPair()).toBe(true)
    expect((await result).kind).toBe("approved")
    expect(run.log).toContain("land a")
    expect(run.state.current.pairRun?.lanes[1]?.status).toBe("stopped")
  })

  test("aborting lands nothing", async () => {
    const run = setup({ replies: [onePlan], lanes: { a: { hangs: true }, b: { hangs: true } } })
    const result = run.controller.runHandoff("Build it")
    while (run.state.current.pairRun?.lanes[1]?.status !== "coding") await Bun.sleep(1)
    expect(run.controller.finishPair()).toBe(false)
    await run.controller.abort()
    await result.catch(() => {})
    expect(run.log.some((entry) => entry.startsWith("land"))).toBe(false)
    expect(run.log.at(-1)).toBe("remove copies")
    expect(run.controller.isRunning()).toBe(false)
  })
})

describe("sharing work between two coders", () => {
  test("gives each coder its own tasks and combines both", async () => {
    const run = setup({ mode: "share", replies: [sharedPlan, approve] })
    expect((await run.controller.runHandoff("Build it")).kind).toBe("approved")
    expect(run.log).toContain("land a+b")
    const text = run.prompts.find((prompt) => prompt.who === "b")!.text
    const [mine, theirs] = text.split("### Another Coder Is Doing These")
    expect(mine).toContain("[coder b] Menus")
    expect(mine!.split("### Task Queue")[1]).not.toContain("Engine")
    expect(theirs).toContain("[coder a] Engine")
  })

  test("sends clashing files to the normal coder before the checks", async () => {
    const run = setup({ mode: "share", replies: [sharedPlan, approve], land: { conflicts: ["ui.js"], blocked: [] } })
    await run.controller.runHandoff("Build it")
    expect(run.log.slice(-3)).toEqual(["code project", "check project", "ask"])
    expect(run.prompts.find((prompt) => prompt.who === "coder")!.text).toContain("these files clash: ui.js")
  })

  test("uses one coder when the plan doesn't split", async () => {
    const run = setup({ mode: "share", replies: [onePlan, approve] })
    await run.controller.runHandoff("Build it")
    expect(run.log).not.toContain("open")
    expect(run.log).toContain("code project")
  })

  test("only asks for a split when sharing", () => {
    expect(buildArchitectPlanPrompt("g", "r", { share: true })).toContain("Two coders")
    expect(buildArchitectPlanPrompt("g", "r")).not.toContain("coder")
  })
})
