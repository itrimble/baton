import { describe, expect, it } from "bun:test"
import { buildImprovePrompt, parseImprovements } from "./improve"
import { projectNote, projectPlace } from "./next-step"
import { createProject, type BatonProject } from "./project"
import { createInitialBatonState } from "./types"

const project: BatonProject = {
  ...createProject("Build BRIEF.md", [{ id: "M1", title: "Movement", status: "done" }]),
  complete: true,
  keepGoing: {},
  history: [
    { id: "Extra 1", title: "Better light", status: "done", extra: true, commit: "abc" },
    { id: "Extra 2", title: "Rain", status: "set_aside", extra: true, note: "Too slow" },
  ],
}

describe("choosing improvements", () => {
  it("tells the planner what was made and what failed, so it doesn't repeat itself", () => {
    const text = buildImprovePrompt(project, createInitialBatonState())
    expect(text).toContain("### Improvements Already Made\n- Better light")
    expect(text).toContain("### Tried and Set Aside, Do Not Propose Again\n- Rain (Too slow)")
  })

  it("reads the list, and never takes a broken reply for an empty one", () => {
    const block = (json: string) => `Thoughts.\n\`\`\`baton-improve\n${json}\n\`\`\``
    expect(parseImprovements(block('{"next":[{"title":"Rain","details":"d"}]}'))).toEqual([
      { title: "Rain", details: "d" },
    ])
    expect(parseImprovements(block('{"next":[]}'))).toEqual([])
    expect(parseImprovements(block('{"next":[{"name":"Rain"}]}'))).toBeUndefined()
    expect(parseImprovements("Nothing to do.")).toBeUndefined()
  })

  it("shows what happened overnight", () => {
    expect(projectNote({ project })).toBe(
      "Keeps going until you stop it. Improvements: 1 saved, 1 set aside (see Tasks).",
    )
    expect(projectPlace({ project })).toBe("Choosing what's next")
    const finished: BatonProject = { ...project, milestones: [], status: "finished", reason: "Nothing more." }
    expect(projectNote({ project: finished })).toBe(
      "Project finished. Improvements: 1 saved, 1 set aside (see Tasks). Nothing more.",
    )
    expect(projectPlace({ project: finished })).toBeUndefined()
    expect(
      projectNote({ project: { ...project, status: "paused", reason: "It worked until 7:00, as you asked." } }),
    ).toBe(
      "Project paused. Improvements: 1 saved, 1 set aside (see Tasks). It worked until 7:00, as you asked. /continue carries on.",
    )
  })
})
