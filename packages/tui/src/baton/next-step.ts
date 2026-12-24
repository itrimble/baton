import { currentMilestone, doneCount } from "./project"
import { formatWallTime } from "./timing"
import type { BatonSharedState } from "./types"

export type BatonApproval = "orchestrator" | "ask"

/**
 * What to show once a run ends. The buttons appear only when a person has something to decide: the
 * orchestrator didn't approve, or the user asked to confirm every run.
 */
export function reviewOutcome(
  state: Pick<BatonSharedState, "phase" | "diffStats" | "saveNote">,
  options: { approval: BatonApproval; kept: boolean },
): "decide" | "approved" | undefined {
  if (state.phase === "awaiting_user") return "decide"
  if (state.phase !== "done" || (state.diffStats.files === 0 && !state.saveNote)) return undefined
  return options.approval === "ask" && !options.kept ? "decide" : "approved"
}

/** One line about the project: what it is waiting for, why it paused, or that it is finished. */
export function projectNote(state: Pick<BatonSharedState, "project" | "waiting" | "saveNote">): string | undefined {
  if (state.waiting) return state.waiting
  const project = state.project
  if (!project) return undefined
  if (project.status === "paused") {
    const reason = project.reason ?? ""
    return `Project paused. ${reason}${reason.includes("/keep") ? "" : " /continue carries on."}`
  }
  if (project.status === "finished") {
    const time = project.milestones.reduce((total, milestone) => total + (milestone.ms ?? 0), 0)
    const spent = time > 0 ? ` in ${formatWallTime(time)}` : ""
    return `Project finished: ${doneCount(project)} milestones${spent}. ${state.saveNote ?? ""}`.trim()
  }
  return undefined
}

/** Where the project is, such as "M3 (3 of 5)". */
export function projectPlace(state: Pick<BatonSharedState, "project">): string | undefined {
  const project = state.project
  if (!project) return undefined
  const count = project.milestones.length
  const current = currentMilestone(project)
  if (!current) return project.status === "finished" ? `${count} of ${count} done` : "Final check"
  return `${current.id} (${project.milestones.indexOf(current) + 1} of ${count})`
}
