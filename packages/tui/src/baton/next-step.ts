import { describeUntil } from "./keep-going"
import { currentMilestone, doneCount, settledImprovements, type BatonProject } from "./project"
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
export function projectNote(
  state: Pick<BatonSharedState, "project"> & Partial<Pick<BatonSharedState, "waiting" | "saveNote">>,
): string | undefined {
  if (state.waiting) return state.waiting
  const project = state.project
  if (!project) return undefined
  if (project.status === "paused") {
    const reason = project.reason ?? ""
    return `Project paused. ${improvementTally(project)}${reason}${reason.includes("/keep") ? "" : " /continue carries on."}`
  }
  if (project.status === "finished") {
    const time = project.milestones.reduce((total, milestone) => total + (milestone.ms ?? 0), 0)
    const spent = time > 0 ? ` in ${formatWallTime(time)}` : ""
    const tally = improvementTally(project)
    const count = doneCount(project)
    return `Project finished${count > 0 ? `: ${count} milestones${spent}` : ""}. ${tally}${tally && project.reason ? `${project.reason} ` : ""}${state.saveNote ?? ""}`.trim()
  }
  if (project.keepGoing) return `Keeps going ${describeUntil(project.keepGoing)}. ${improvementTally(project)}`.trim()
  return undefined
}

/** What it did on its own, such as "Improvements: 6 saved, 1 set aside (see Tasks). " */
function improvementTally(project: BatonProject): string {
  const settled = settledImprovements(project)
  if (settled.length === 0) return ""
  const saved = settled.filter((item) => item.status === "done").length
  const aside = settled.length - saved
  return `Improvements: ${saved} saved${aside > 0 ? `, ${aside} set aside` : ""} (see Tasks). `
}

/** Where the project is, such as "M3 (3 of 5)". */
export function projectPlace(state: Pick<BatonSharedState, "project">): string | undefined {
  const project = state.project
  if (!project) return undefined
  const count = project.milestones.length
  const extra = currentMilestone(project)
  if (extra?.extra) return extra.id
  if (!extra && project.complete && project.status === "running") return "Choosing what's next"
  const current = currentMilestone(project)
  if (!current) {
    if (project.status !== "finished") return "Final check"
    return count > 0 ? `${count} of ${count} done` : undefined
  }
  return `${current.id} (${project.milestones.indexOf(current) + 1} of ${count})`
}
