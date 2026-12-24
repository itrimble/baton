/**
 * Works through a project's milestones one handoff at a time: build, review, save, next. It stops when a final check
 * finds nothing missing, or pauses with a reason a person can act on.
 */

/** `approved` means the reviewer said yes but the work isn't saved yet. */
export type MilestoneStatus = "pending" | "building" | "approved" | "done"

export type BatonMilestone = {
  id: string
  title: string
  details?: string
  status: MilestoneStatus
  /** Time spent building it, in milliseconds. */
  ms?: number
}

export type BatonProject = {
  goal: string
  milestones: BatonMilestone[]
  status: "running" | "paused" | "finished"
  /** Why it paused, as one sentence. */
  reason?: string
  /** Handoff rounds since the project started or was last continued. */
  rounds: number
  /** Times the current milestone has failed and been planned again. */
  retries: number
  /** Final checks of the whole project so far. */
  audits: number
  /** Review notes from the failed try, for the fresh plan. */
  feedback?: string
}

export type HandoffOutcome =
  | { kind: "approved"; summary: string }
  | { kind: "rejected"; feedback: string }
  | { kind: "stopped"; feedback: string }
  | { kind: "aborted" }

export type ProjectSave = { ok: true } | { ok: false; reason: string }
export type ProjectAudit = { missing: Pick<BatonMilestone, "title" | "details">[] }

export interface ProjectDriver {
  /** One handoff for one milestone. `maxRounds` is what the project limit still allows. */
  build(input: {
    goal: string
    feedback?: string
    maxRounds: number
    signal: AbortSignal
    onRound: () => void
  }): Promise<HandoffOutcome>
  save(milestone: BatonMilestone, summary: string): Promise<ProjectSave>
  /** Undefined when the reply couldn't be read. */
  audit(project: BatonProject, signal: AbortSignal): Promise<ProjectAudit | undefined>
  update(project: BatonProject): void
}

export const MAX_MILESTONES = 24
const MAX_RETRIES = 1
const MAX_AUDITS = 3
const MAX_AUDIT_MILESTONES = 6

export function createProject(goal: string, milestones: readonly BatonMilestone[]): BatonProject {
  return {
    goal,
    milestones: milestones.slice(0, MAX_MILESTONES).map((milestone) => ({ ...milestone })),
    status: "running",
    rounds: 0,
    retries: 0,
    audits: 0,
  }
}

/** Continuing by hand gives a paused project its full allowance again. */
export function continueProject(project: BatonProject): BatonProject {
  return { ...project, status: "running", reason: undefined, rounds: 0, retries: 0, audits: 0 }
}

/** Count the current milestone as done because the user accepted it. */
export function acceptMilestone(project: BatonProject): BatonProject {
  const current = currentMilestone(project)
  if (!current) return project
  return { ...setMilestone(project, current.id, { status: "done" }), feedback: undefined }
}

export function currentMilestone(project: BatonProject): BatonMilestone | undefined {
  return project.milestones.find((milestone) => milestone.status !== "done")
}

export function doneCount(project: BatonProject): number {
  return project.milestones.filter((milestone) => milestone.status === "done").length
}

export async function runProject(
  start: BatonProject,
  driver: ProjectDriver,
  options: { maxRounds: number; askFirst: boolean; signal: AbortSignal; now?: () => number },
): Promise<BatonProject> {
  const now = options.now ?? Date.now
  let project = start
  const update = (next: BatonProject) => {
    project = next
    driver.update(next)
  }
  const pause = (reason: string) => {
    update({ ...project, status: "paused", reason })
    return project
  }
  /** Returns the reason to pause, or undefined once the milestone is saved. */
  const save = async (milestone: BatonMilestone, summary: string) => {
    const saved = await driver.save(milestone, summary)
    if (!saved.ok) return `${milestone.id} is approved but not saved: ${saved.reason}`
    update({ ...setMilestone(project, milestone.id, { status: "done" }), retries: 0, feedback: undefined })
    return undefined
  }

  update({ ...project, status: "running", reason: undefined })
  try {
    return await advance()
  } catch (error) {
    if (options.signal.aborted) return pause("You stopped it.")
    return pause(`It kept failing: ${firstLine(error instanceof Error ? error.message : String(error))}`)
  }

  async function advance(): Promise<BatonProject> {
    while (true) {
      if (options.signal.aborted) return pause("You stopped it.")

      const milestone = currentMilestone(project)
      if (!milestone) {
        if (project.audits >= MAX_AUDITS)
          return pause(`The final check still found something missing after ${MAX_AUDITS} tries.`)
        update({ ...project, audits: project.audits + 1 })
        const audit = await driver.audit(project, options.signal)
        if (options.signal.aborted) return pause("You stopped it.")
        if (!audit) return pause("The final check gave no clear answer.")
        if (audit.missing.length === 0) {
          update({ ...project, status: "finished" })
          return project
        }
        const added = addMissing(project, audit)
        if (added === project) return pause(`It reached the limit of ${MAX_MILESTONES} milestones.`)
        update(added)
        continue
      }

      if (milestone.status === "approved") {
        if (options.askFirst) return pause(`${milestone.id} is approved. /keep saves it and carries on.`)
        const problem = await save(milestone, milestone.title)
        if (problem) return pause(problem)
        continue
      }

      if (project.rounds >= options.maxRounds) return pause(`It used its limit of ${options.maxRounds} rounds.`)

      update(setMilestone(project, milestone.id, { status: "building" }))
      const startedAt = now()
      const outcome = await driver.build({
        goal: milestoneGoal(project, milestone),
        feedback: project.feedback,
        maxRounds: options.maxRounds - project.rounds,
        signal: options.signal,
        onRound: () => update({ ...project, rounds: project.rounds + 1 }),
      })
      const ms = (milestone.ms ?? 0) + Math.max(0, now() - startedAt)
      update(setMilestone(project, milestone.id, { ms }))
      // Stopping wins over a late answer: the user may be about to change something.
      if (outcome.kind === "aborted" || options.signal.aborted) return pause("You stopped it.")

      if (outcome.kind === "approved") {
        update(setMilestone(project, milestone.id, { status: "approved" }))
        if (options.askFirst) return pause(`${milestone.id} is approved. /keep saves it and carries on.`)
        const problem = await save(milestone, outcome.summary)
        if (problem) return pause(problem)
        continue
      }

      update({ ...project, feedback: outcome.feedback })
      if (outcome.kind === "stopped") return pause(`${milestone.id} is blocked: ${firstLine(outcome.feedback)}`)
      if (project.rounds >= options.maxRounds) return pause(`It used its limit of ${options.maxRounds} rounds.`)
      if (project.retries >= MAX_RETRIES)
        return pause(`${milestone.id} wasn't approved, even after a fresh plan: ${firstLine(outcome.feedback)}`)
      update({ ...project, retries: project.retries + 1 })
    }
  }
}

/** What the planner, coder and reviewer are asked for: one milestone, with the whole project as background. */
export function milestoneGoal(project: BatonProject, milestone: BatonMilestone): string {
  const others = project.milestones.filter((item) => item.id !== milestone.id)
  const list = (items: BatonMilestone[]) => items.map((item) => `${item.id} ${item.title}`).join("; ")
  const done = others.filter((item) => item.status === "done")
  const later = others.filter((item) => item.status !== "done")
  return [
    `Build milestone ${milestone.id} of this project, completely, and nothing beyond it: ${milestone.title}`,
    ...(milestone.details ? [milestone.details] : []),
    "",
    `Whole project, for background: ${project.goal}`,
    ...(done.length > 0 ? [`Already built, keep working: ${list(done)}`] : []),
    ...(later.length > 0 ? [`Comes later, don't start: ${list(later)}`] : []),
  ].join("\n")
}

function setMilestone(project: BatonProject, id: string, patch: Partial<BatonMilestone>): BatonProject {
  return {
    ...project,
    milestones: project.milestones.map((milestone) => (milestone.id === id ? { ...milestone, ...patch } : milestone)),
  }
}

function addMissing(project: BatonProject, audit: ProjectAudit): BatonProject {
  const room = MAX_MILESTONES - project.milestones.length
  if (room <= 0) return project
  const count = project.milestones.filter((milestone) => milestone.id.startsWith("Fix ")).length
  return {
    ...project,
    milestones: [
      ...project.milestones,
      ...audit.missing.slice(0, Math.min(room, MAX_AUDIT_MILESTONES)).map(
        (item, index): BatonMilestone => ({
          id: `Fix ${count + index + 1}`,
          title: item.title,
          details: item.details,
          status: "pending",
        }),
      ),
    ],
  }
}

function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? ""
  return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line || "no reason given."
}
