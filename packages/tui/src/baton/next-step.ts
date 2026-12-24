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
