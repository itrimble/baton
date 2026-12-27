import { describe, expect, it } from "bun:test"
import {
  acceptMilestone,
  continueProject,
  createProject,
  milestoneGoal,
  runProject,
  type BatonMilestone,
  type BatonProject,
  type HandoffOutcome,
  type ProjectAudit,
  type ProjectDriver,
  type ProjectWork,
  type SetAsideResult,
} from "./project"
import { withRetry } from "./retry"

const milestone = (id: string, status: BatonMilestone["status"] = "pending"): BatonMilestone => ({
  id,
  title: `build ${id}`,
  status,
})
const approved: HandoffOutcome = { kind: "approved", summary: "ok" }
const rejected: HandoffOutcome = { kind: "rejected", feedback: "Doors don't open" }

function harness(input: {
  outcomes?: HandoffOutcome[]
  audits?: (ProjectAudit | undefined)[]
  saves?: string[]
  onBuild?: (count: number) => void
  ideas?: (ProjectWork[] | undefined)[]
  asides?: SetAsideResult[]
}) {
  const log: string[] = []
  const goals: { goal: string; feedback?: string }[] = []
  const outcomes = [...(input.outcomes ?? [])]
  const audits = [...(input.audits ?? [])]
  const saves = [...(input.saves ?? [])]
  const ideas = [...(input.ideas ?? [])]
  const asides = [...(input.asides ?? [])]
  const updates: BatonProject[] = []
  const driver: ProjectDriver = {
    async build({ goal, feedback, onRound }) {
      goals.push({ goal, feedback })
      log.push(`build ${/milestone ((?:Fix |Extra )?\S+) of/.exec(goal)?.[1]}`)
      onRound()
      input.onBuild?.(goals.length)
      return outcomes.shift() ?? approved
    },
    async save(item) {
      log.push(`save ${item.id}`)
      const reason = saves.shift()
      return reason ? { ok: false, reason } : { ok: true, commit: `c${log.length}` }
    },
    async improve() {
      log.push("improve")
      return ideas.shift() ?? []
    },
    async setAside(item) {
      log.push(`aside ${item.id}`)
      return asides.shift() ?? { ok: true, where: "refs/x" }
    },
    async audit() {
      log.push("audit")
      return audits.length > 0 ? audits.shift() : { missing: [] }
    },
    update: (project) => updates.push(project),
  }
  const abort = new AbortController()
  const run = (project: BatonProject, options: Partial<Parameters<typeof runProject>[2]> = {}) =>
    runProject(project, driver, { maxRounds: 40, askFirst: false, signal: abort.signal, ...options })
  return { log, goals, updates, abort, run }
}

describe("milestones", () => {
  it("builds, saves and checks every milestone without asking", async () => {
    const test = harness({})
    const done = await test.run(
      createProject("Build BRIEF.md", [milestone("M1", "done"), milestone("M2"), milestone("M3")]),
    )
    expect(test.log).toEqual(["build M2", "save M2", "build M3", "save M3", "audit"])
    expect(done.status).toBe("finished")
    expect(done.milestones.every((item) => item.status === "done")).toBe(true)
  })

  it("plans a failed milestone once more with the review notes, then pauses without moving on", async () => {
    const test = harness({ outcomes: [rejected, rejected] })
    const paused = await test.run(createProject("g", [milestone("M1"), milestone("M2")]))
    expect(test.log).toEqual(["build M1", "build M1"])
    expect(test.goals.map((goal) => goal.feedback)).toEqual([undefined, "Doors don't open"])
    expect(paused).toMatchObject({
      status: "paused",
      reason: "M1 wasn't approved, even after a fresh plan: Doors don't open",
    })

    const next = harness({})
    expect((await next.run(continueProject(paused))).status).toBe("finished")
    expect(next.log[0]).toBe("build M1")
  })

  it("gives each milestone its own second chance", async () => {
    const test = harness({ outcomes: [rejected, approved, rejected, approved] })
    expect((await test.run(createProject("g", [milestone("M1"), milestone("M2")]))).status).toBe("finished")
    expect(test.goals[2]?.feedback).toBeUndefined()
  })

  it("pauses when approved work can't be saved, and only saves it when continued", async () => {
    const test = harness({ saves: ["app.js changed outside this run"] })
    const paused = await test.run(createProject("g", [milestone("M1"), milestone("M2")]))
    expect(paused.reason).toBe("M1 is approved but not saved: app.js changed outside this run")
    const next = harness({})
    await next.run(continueProject(paused))
    expect(next.log).toEqual(["save M1", "build M2", "save M2", "audit"])
  })

  it("waits for the user after each milestone when asked to", async () => {
    const test = harness({})
    const paused = await test.run(createProject("g", [milestone("M1"), milestone("M2")]), { askFirst: true })
    expect(test.log).toEqual(["build M1"])
    expect(paused.status).toBe("paused")
    const next = harness({})
    await next.run(continueProject(acceptMilestone(paused)), { askFirst: true })
    expect(next.log).toEqual(["build M2"])
  })

  it("never saves approved work by itself when the user wants to be asked", async () => {
    const test = harness({})
    const paused = await test.run(createProject("g", [milestone("M1", "approved"), milestone("M2")]), {
      askFirst: true,
    })
    expect(test.log).toEqual([])
    expect(paused.reason).toBe("M1 is approved. /keep saves it and carries on.")
  })

  it("stops at once when the reviewer reports a blocker", async () => {
    const test = harness({ outcomes: [{ kind: "stopped", feedback: "Needs a paid key" }] })
    const paused = await test.run(createProject("g", [milestone("M1")]))
    expect(test.log).toEqual(["build M1"])
    expect(paused.reason).toBe("M1 is blocked: Needs a paid key")
  })

  it("builds what the final check finds missing, and checks at most three times", async () => {
    const missing = { missing: [{ title: "Add saving" }] }
    const test = harness({ audits: [missing] })
    expect((await test.run(createProject("g", [milestone("M1", "done")]))).status).toBe("finished")
    expect(test.log).toEqual(["audit", "build Fix 1", "save Fix 1", "audit"])

    const endless = harness({ audits: [missing, missing, missing, missing] })
    const paused = await endless.run(createProject("g", [milestone("M1", "done")]))
    expect(paused.status).toBe("paused")
    expect(endless.log.filter((entry) => entry === "audit")).toHaveLength(3)

    const unclear = harness({ audits: [undefined] })
    expect((await unclear.run(createProject("g", [milestone("M1", "done")]))).reason).toContain("no clear answer")
  })

  it("pauses with the error when a model stays unreachable", async () => {
    const test = harness({
      onBuild: () => {
        throw new Error("Connection refused")
      },
    })
    const paused = await test.run(createProject("g", [milestone("M1")]))
    expect(paused).toMatchObject({ status: "paused", reason: "It kept failing: Connection refused" })
  })

  it("stops at the round limit", async () => {
    const test = harness({})
    const paused = await test.run(createProject("g", [milestone("M1"), milestone("M2"), milestone("M3")]), {
      maxRounds: 2,
    })
    expect(test.log).toEqual(["build M1", "save M1", "build M2", "save M2"])
    expect(paused.reason).toBe("It used its limit of 2 rounds.")
  })

  it("stops when the user does, even if an approval arrives at the same moment", async () => {
    const test = harness({ onBuild: () => test.abort.abort() })
    const paused = await test.run(createProject("g", [milestone("M1")]))
    expect(test.log).toEqual(["build M1"])
    expect(paused).toMatchObject({ status: "paused", reason: "You stopped it." })
  })

  it("asks for one milestone and names what is done and what comes later", () => {
    const goal = milestoneGoal(
      createProject("Build BRIEF.md", [milestone("M1", "done"), milestone("M2"), milestone("M3")]),
      milestone("M2"),
    )
    expect(goal).toContain("Build milestone M2 of this project, completely, and nothing beyond it: build M2")
    expect(goal).toContain("Already built, keep working: M1 build M1")
    expect(goal).toContain("Comes later, don't start: M3 build M3")
  })
})

describe("waiting out an outage", () => {
  it("tries again, says why, and gives up after the last wait", async () => {
    const signal = new AbortController().signal
    const errors: (string | undefined)[] = []
    let calls = 0
    const work = async () => {
      calls += 1
      if (calls < 3) throw new Error(`down ${calls}`)
      return "up"
    }
    const onWait = (notice?: { error: string }) => errors.push(notice?.error)
    expect(await withRetry(work, { signal, onWait, waits: [1, 1, 1] })).toBe("up")
    expect(errors).toEqual(["down 1", undefined, "down 2", undefined])
    const fail = () => Promise.reject(new Error("still down"))
    await expect(withRetry(fail, { signal, onWait, waits: [1] })).rejects.toThrow("still down")
  })

  it("doesn't wait for something waiting can't fix", async () => {
    const waits: unknown[] = []
    const missing = () => Promise.reject(new Error("gemini CLI is not installed on this machine"))
    const options = {
      signal: new AbortController().signal,
      onWait: (notice: unknown) => waits.push(notice),
      waits: [1],
    }
    await expect(withRetry(missing, options)).rejects.toThrow("not installed")
    expect(waits).toEqual([])
  })

  it("doesn't wait after the user stops", async () => {
    const abort = new AbortController()
    const waiting = withRetry(() => Promise.reject(new Error("down")), {
      signal: abort.signal,
      onWait: () => queueMicrotask(() => abort.abort()),
      waits: [60_000],
    })
    await expect(waiting).rejects.toThrow("down")
  })
})

describe("keep going", () => {
  const idea = (title: string): ProjectWork => ({ title })
  const forever = { keepGoing: () => ({}) }
  const built = () => createProject("g", [milestone("M1", "done")])

  it("stops when the goal is met unless it was asked to keep going", async () => {
    const test = harness({ ideas: [[idea("Better light")]] })
    expect((await test.run(built())).status).toBe("finished")
    expect(test.log).toEqual(["audit"])
  })

  it("improves the finished project batch by batch, and ends after two empty batches", async () => {
    const test = harness({ ideas: [[idea("Better light"), idea("Footsteps")], [idea("Rain")]] })
    const done = await test.run(built(), forever)
    expect(test.log).toEqual([
      "audit",
      "improve",
      "build Extra 1",
      "save Extra 1",
      "build Extra 2",
      "save Extra 2",
      "improve",
      "build Extra 3",
      "save Extra 3",
      "improve",
      "improve",
    ])
    expect(done).toMatchObject({ status: "finished", reason: "It found nothing more worth adding." })
    expect(done.history?.map((item) => [item.id, item.commit])).toEqual([
      ["Extra 1", "c4"],
      ["Extra 2", "c6"],
      ["Extra 3", "c9"],
    ])
    expect(done.milestones.map((item) => item.id)).toEqual(["M1"])
  })

  it("starts nothing new once the time is up, and saves what is already approved", async () => {
    let time = 0
    const test = harness({ ideas: [[idea("a"), idea("b")]], onBuild: () => (time = 100) })
    const paused = await test.run(built(), { keepGoing: () => ({ until: 50 }), now: () => time })
    expect(test.log).toEqual(["audit", "improve", "build Extra 1", "save Extra 1"])
    expect(paused.status).toBe("paused")
    expect(paused.reason).toMatch(/^It worked until \d{1,2}(:\d\d)?(am|pm), as you asked\.$/)
  })

  it("sets a failed improvement aside after a second try and carries on", async () => {
    const test = harness({ ideas: [[idea("a"), idea("b")]], outcomes: [rejected, rejected, approved] })
    const done = await test.run(built(), forever)
    expect(test.log.slice(2, 7)).toEqual([
      "build Extra 1",
      "build Extra 1",
      "aside Extra 1",
      "build Extra 2",
      "save Extra 2",
    ])
    expect(test.goals[2]?.feedback).toBeUndefined()
    expect(done.history?.[0]).toMatchObject({
      status: "set_aside",
      note: "Doors don't open. Its changes are kept in refs/x.",
    })
  })

  it("pauses rather than build on changes it couldn't clear away", async () => {
    const test = harness({
      ideas: [[idea("a"), idea("b")]],
      outcomes: [rejected, rejected],
      asides: [{ ok: false, reason: "app.js changed outside this run." }],
    })
    const paused = await test.run(built(), forever)
    expect(test.log.at(-1)).toBe("aside Extra 1")
    expect(paused.reason).toBe(
      "Extra 1 wasn't approved, and its changes couldn't be set aside: app.js changed outside this run.",
    )
  })

  it("stops after two batches where nothing was kept", async () => {
    const test = harness({ ideas: [[idea("a")], [idea("b")], [idea("c")]], outcomes: Array(6).fill(rejected) })
    expect((await test.run(built(), forever)).status).toBe("finished")
    expect(test.log.filter((entry) => entry === "improve")).toHaveLength(2)
  })

  it("never sets required work aside, but gives it more tries before it pauses", async () => {
    const test = harness({ outcomes: Array(9).fill(rejected) })
    const paused = await test.run(createProject("g", [milestone("M1"), milestone("M2")]), forever)
    expect(test.log).toEqual(Array(5).fill("build M1"))
    expect(paused.status).toBe("paused")
  })

  it("isn't held back by the round limit, and turning it off ends the project", async () => {
    let on = true
    const test = harness({ ideas: [[idea("a")], [idea("b")]], onBuild: (count) => void (on = count < 3) })
    const start = createProject("g", [milestone("M1"), milestone("M2")])
    const done = await test.run(start, { maxRounds: 1, keepGoing: () => (on ? {} : undefined) })
    expect(test.log.slice(-2)).toEqual(["build Extra 1", "save Extra 1"])
    expect(done).toMatchObject({ status: "finished", keepGoing: undefined })
  })

  it("waits out an outage for as long as it is allowed to", async () => {
    let tries = 0
    const notices: (number | undefined)[] = []
    const result = await withRetry(
      async () => {
        tries++
        if (tries < 6) throw new Error("503")
        return "up"
      },
      {
        signal: new AbortController().signal,
        waits: [1, 1],
        persist: () => true,
        onWait: (n) => n && notices.push(n.of),
      },
    )
    expect(result).toBe("up")
    expect(notices).toEqual(Array(5).fill(undefined))
  })
})
