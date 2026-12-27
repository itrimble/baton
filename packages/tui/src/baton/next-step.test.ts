import { describe, expect, it } from "bun:test"
import { BatonHandoffController, type HandoffDriver } from "./handoff"
import { createProject } from "./project"
import { projectNote, projectPlace, reviewOutcome } from "./next-step"
import { buildArchitectReviewPrompt, parseVerdictFromResponse } from "./prompts"
import { createInitialBatonState, type BatonSharedState } from "./types"

const saveNote = undefined
const diffStats = { files: 2, additions: 5, deletions: 1 }

function verdict(fields: Record<string, unknown>) {
  return (
    "```baton-verdict\n" + JSON.stringify({ decision: "approve", summary: "ok", feedback: "", ...fields }) + "\n```"
  )
}

describe("baton next step", () => {
  it("asks nothing after an approval unless the user wants to confirm", () => {
    const done = { phase: "done" as const, diffStats, saveNote }
    expect(reviewOutcome(done, { approval: "orchestrator", kept: false })).toBe("approved")
    expect(reviewOutcome(done, { approval: "ask", kept: false })).toBe("decide")
    expect(reviewOutcome(done, { approval: "ask", kept: true })).toBe("approved")
    const clean = { files: 0, additions: 0, deletions: 0 }
    const saved = { phase: "done" as const, diffStats: clean, saveNote: "Saved." }
    expect(reviewOutcome(saved, { approval: "orchestrator", kept: false })).toBe("approved")
  })

  it("still asks when the orchestrator did not approve", () => {
    const waiting = { phase: "awaiting_user" as const, diffStats, saveNote }
    expect(reviewOutcome(waiting, { approval: "orchestrator", kept: false })).toBe("decide")
  })

  it("asks the reviewer for the next prompt and reads it as one line", () => {
    expect(buildArchitectReviewPrompt("goal", createInitialBatonState())).toContain('"next":')
    expect(parseVerdictFromResponse(verdict({ next: " Add a\n pause menu " })).next).toBe("Add a pause menu")
    expect(parseVerdictFromResponse(verdict({ next: "  " })).next).toBeUndefined()
    expect(parseVerdictFromResponse(verdict({ next: 4 })).next).toBeUndefined()
  })

  it("never suggests a slash command, because the composer would run it", () => {
    for (const next of ["/test rm -rf .", "  /revert", "\u200b/test ls", "\u0007 \u2060/test ls"]) {
      expect(parseVerdictFromResponse(verdict({ next })).next).toBeUndefined()
    }
    expect(parseVerdictFromResponse(verdict({ next: "Fix the /login page" })).next).toBe("Fix the /login page")
  })

  it("keeps the suggestion after a run and clears it when the next one starts", async () => {
    const model = { providerID: "p", modelID: "m" }
    let state: BatonSharedState = { ...createInitialBatonState(), orchestratorModel: model, coderModel: model }
    const seen: Array<string | undefined> = []
    const driver: HandoffDriver = {
      ensureSession: async (role) => role,
      promptAndWait: async (input) => {
        seen.push(state.suggestion)
        return input.text.includes("(Reviewer)") ? verdict({ next: "Add a pause menu" }) : "plan"
      },
      captureDiff: async () => ({ diff: "", stats: diffStats }),
      runTests: async (command) => ({ status: "passed", command, output: "" }),
      describeRepo: async () => "",
    }
    const controller = new BatonHandoffController(driver, {
      get: () => state,
      update: (patch) => {
        state = { ...state, ...patch }
      },
    })
    await controller.runHandoff("one")
    expect(state.suggestion).toBe("Add a pause menu")
    await controller.runHandoff("two")
    expect(seen).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
  })
})

describe("project line", () => {
  const project = createProject("g", [
    { id: "M1", title: "a", status: "done", ms: 60_000 },
    { id: "M2", title: "b", status: "building" },
  ])
  it("says where the project is and why it stopped", () => {
    expect(projectPlace({ project })).toBe("M2 (2 of 2)")
    expect(projectNote({ project, waiting: undefined, saveNote: undefined })).toBeUndefined()
    expect(projectNote({ project, waiting: "Trying again in 2m.", saveNote: undefined })).toBe("Trying again in 2m.")
    const paused = { ...project, status: "paused" as const, reason: "M2 is blocked: no key." }
    expect(projectNote({ project: paused, waiting: undefined, saveNote: undefined })).toBe(
      "Project paused. M2 is blocked: no key. /continue carries on.",
    )
  })
  it("offers /keep alone when that is the way forward", () => {
    const paused = { ...project, status: "paused" as const, reason: "M2 is approved. /keep saves it and carries on." }
    expect(projectNote({ project: paused, waiting: undefined, saveNote: undefined })).toBe(
      "Project paused. M2 is approved. /keep saves it and carries on.",
    )
  })
  it("says when it is finished", () => {
    const finished = {
      ...project,
      status: "finished" as const,
      milestones: project.milestones.map((item) => ({ ...item, status: "done" as const })),
    }
    expect(projectPlace({ project: finished })).toBe("2 of 2 done")
    expect(projectNote({ project: finished, waiting: undefined, saveNote: undefined })).toBe(
      "Project finished: 2 milestones in 1m00s.",
    )
  })
})
