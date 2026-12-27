/**
 * Works through a project's milestones one handoff at a time: build, review, save, next. It stops when a final check
 * finds nothing missing, or pauses with a reason a person can act on.
 */

import { clockTime, type KeepGoing } from "./keep-going"

/**
 * `approved` means the reviewer said yes but the work isn't saved yet. `set_aside` means it was given up on, its
 * changes were taken out of the folder, and work went on without it.
 */
export type MilestoneStatus = "pending" | "building" | "approved" | "done" | "set_aside"

export type BatonMilestone = {
  id: string
  title: string
  details?: string
  status: MilestoneStatus
  /** Time spent building it, in milliseconds. */
  ms?: number
  /** An improvement Baton chose itself. Nothing depends on it, so it can be set aside. */
  extra?: boolean
  /** The commit it was saved as. */
  commit?: string
  /** Why it was set aside, and where its changes are. */
  note?: string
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
  /** Set while the project should carry on by itself once everything asked for is built. */
  keepGoing?: KeepGoing
  /** Everything asked for has passed the final check, so only improvements are left. */
  complete?: boolean
  /** Improvements from earlier batches, oldest first. */
  history?: BatonMilestone[]
  /** Improvements chosen so far, which numbers them. */
  improvements?: number
  /** Batches in a row that added nothing. */
  dryBatches?: number
}

export type HandoffOutcome =
  | { kind: "approved"; summary: string }
  | { kind: "rejected"; feedback: string }
  | { kind: "stopped"; feedback: string }
  | { kind: "aborted" }

export type ProjectSave = { ok: true; commit?: string } | { ok: false; reason: string }
export type ProjectWork = Pick<BatonMilestone, "title" | "details">
export type ProjectAudit = { missing: ProjectWork[] }
export type SetAsideResult = { ok: true; where?: string } | { ok: false; reason: string }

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
  /** The most useful improvements to make next. Undefined when the reply couldn't be read. */
  improve(project: BatonProject, signal: AbortSignal): Promise<ProjectWork[] | undefined>
  /** Keep a copy of the changes that weren't approved, then take them out of the folder. */
  setAside(milestone: BatonMilestone): Promise<SetAsideResult>
  update(project: BatonProject): void
}

export const MAX_MILESTONES = 24
const MAX_RETRIES = 1
const MAX_AUDITS = 3
const MAX_AUDIT_MILESTONES = 6
/** Nobody is there to ask overnight, so a required milestone gets more fresh plans before the project pauses. */
const MAX_UNATTENDED_RETRIES = 4
export const MAX_IMPROVEMENTS = 5
const MAX_DRY_BATCHES = 2
const MAX_HISTORY = 200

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
  return { ...project, status: "running", reason: undefined, rounds: 0, retries: 0, audits: 0, dryBatches: 0 }
}

/** Count the current milestone as done because the user accepted it. */
export function acceptMilestone(project: BatonProject): BatonProject {
  const current = currentMilestone(project)
  if (!current) return project
  return { ...setMilestone(project, current.id, { status: "done" }), feedback: undefined }
}

export function currentMilestone(project: BatonProject): BatonMilestone | undefined {
  return project.milestones.find((milestone) => milestone.status !== "done" && milestone.status !== "set_aside")
}

export function doneCount(project: BatonProject): number {
  return project.milestones.filter((milestone) => milestone.status === "done").length
}

/** Every improvement so far that ended one way or the other, oldest first. */
export function settledImprovements(project: BatonProject): BatonMilestone[] {
  return [...(project.history ?? []), ...project.milestones].filter(
    (milestone) => milestone.extra && (milestone.status === "done" || milestone.status === "set_aside"),
  )
}

export async function runProject(
  start: BatonProject,
  driver: ProjectDriver,
  options: {
    maxRounds: number
    askFirst: boolean
    signal: AbortSignal
    now?: () => number
    keepGoing?: () => KeepGoing | undefined
  },
): Promise<BatonProject> {
  const now = options.now ?? Date.now
  let project = start
  const update = (next: BatonProject) => {
    // The setting can change while the project runs.
    project = options.keepGoing ? { ...next, keepGoing: options.keepGoing() } : next
    driver.update(project)
  }
  const pause = (reason: string) => {
    update({ ...project, status: "paused", reason })
    return project
  }
  const timeUp = () => {
    const until = project.keepGoing?.until
    return until !== undefined && now() >= until ? `It worked until ${clockTime(until)}, as you asked.` : undefined
  }
  const overLimit = () => !project.keepGoing && project.rounds >= options.maxRounds
  /** Returns the reason to pause, or undefined once the milestone is saved. */
  const save = async (milestone: BatonMilestone, summary: string) => {
    const saved = await driver.save(milestone, summary)
    if (!saved.ok) return `${milestone.id} is approved but not saved: ${saved.reason}`
    update({
      ...setMilestone(project, milestone.id, { status: "done", commit: saved.commit }),
      retries: 0,
      feedback: undefined,
      dryBatches: 0,
    })
    return undefined
  }
  /** Give up on an improvement and clear its changes away, so they can't end up in the next commit. */
  const setAside = async (milestone: BatonMilestone, why: string) => {
    const result = await driver.setAside(milestone)
    if (!result.ok) return `${milestone.id} wasn't approved, and its changes couldn't be set aside: ${result.reason}`
    const note = `${sentence(firstLine(why))}${result.where ? ` Its changes are kept in ${result.where}.` : ""}`
    update({
      ...setMilestone(project, milestone.id, { status: "set_aside", note }),
      retries: 0,
      feedback: undefined,
    })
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

      // Work that is already approved still gets saved below.
      const milestone = currentMilestone(project)
      const late = milestone?.status === "approved" ? undefined : timeUp()
      if (late) return pause(late)
      if (!milestone && project.complete) {
        if (!project.keepGoing) {
          update({ ...project, status: "finished" })
          return project
        }
        const next = await nextBatch()
        if (next) return next
        continue
      }
      if (!milestone) {
        if (project.audits >= MAX_AUDITS)
          return pause(`The final check still found something missing after ${MAX_AUDITS} tries.`)
        update({ ...project, audits: project.audits + 1 })
        const audit = await driver.audit(project, options.signal)
        if (options.signal.aborted) return pause("You stopped it.")
        if (!audit) return pause("The final check gave no clear answer.")
        if (audit.missing.length === 0) {
          update({ ...project, complete: true })
          continue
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

      if (overLimit()) return pause(`It used its limit of ${options.maxRounds} rounds.`)

      update(setMilestone(project, milestone.id, { status: "building" }))
      const startedAt = now()
      const outcome = await driver.build({
        goal: milestoneGoal(project, milestone),
        feedback: project.feedback,
        maxRounds: project.keepGoing ? Infinity : options.maxRounds - project.rounds,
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
      if (milestone.extra && (outcome.kind === "stopped" || project.retries >= MAX_RETRIES)) {
        const problem = await setAside(milestone, outcome.feedback)
        if (problem) return pause(problem)
        continue
      }
      if (outcome.kind === "stopped") return pause(`${milestone.id} is blocked: ${firstLine(outcome.feedback)}`)
      if (overLimit()) return pause(`It used its limit of ${options.maxRounds} rounds.`)
      if (project.retries >= (project.keepGoing ? MAX_UNATTENDED_RETRIES : MAX_RETRIES))
        return pause(`${milestone.id} wasn't approved, even after a fresh plan: ${firstLine(outcome.feedback)}`)
      update({ ...project, retries: project.retries + 1 })
    }
  }

  /** Choose the next improvements. Returns the project when there is a reason to stop instead. */
  async function nextBatch(): Promise<BatonProject | undefined> {
    const batch = project.milestones.filter((milestone) => milestone.extra)
    const dry = (project.dryBatches ?? 0) + (batch.length > 0 && batch.every((item) => item.status !== "done") ? 1 : 0)
    update({ ...archive(project), dryBatches: dry })
    if (dry >= MAX_DRY_BATCHES) return finish()
    const ideas = await driver.improve(project, options.signal)
    if (options.signal.aborted) return pause("You stopped it.")
    if (!ideas?.length) {
      update({ ...project, dryBatches: dry + 1 })
      return dry + 1 >= MAX_DRY_BATCHES ? finish() : undefined
    }
    const first = (project.improvements ?? 0) + 1
    const chosen = ideas.slice(0, MAX_IMPROVEMENTS).map(
      (idea, index): BatonMilestone => ({
        id: `Extra ${first + index}`,
        title: idea.title,
        details: idea.details,
        status: "pending",
        extra: true,
      }),
    )
    update({
      ...project,
      milestones: [...project.milestones, ...chosen],
      improvements: first + chosen.length - 1,
    })
    return undefined
  }

  function finish() {
    update({ ...project, status: "finished", reason: "It found nothing more worth adding." })
    return project
  }
}

/** Move settled improvements into the history, which makes room for the next batch. */
function archive(project: BatonProject): BatonProject {
  const settled = project.milestones.filter((milestone) => milestone.extra)
  if (settled.length === 0) return project
  return {
    ...project,
    milestones: project.milestones.filter((milestone) => !milestone.extra),
    history: [...(project.history ?? []), ...settled].slice(-MAX_HISTORY),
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

function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`
}

function firstLine(text: string): string {
  const line = text.trim().split("\n")[0] ?? ""
  return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line || "no reason given."
}
