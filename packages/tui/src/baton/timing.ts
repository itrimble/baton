import type { BatonPhase } from "./types"

export type BatonTimedPhase = "planning" | "coding" | "testing" | "reviewing"

/** Wall time of one handoff. Time between runs, while Baton waits for you, is not counted. */
export type BatonRunTiming = {
  totals: Record<BatonTimedPhase, number>
  active?: { phase: BatonTimedPhase; since: number }
}

export function createRunTiming(): BatonRunTiming {
  return { totals: { planning: 0, coding: 0, testing: 0, reviewing: 0 } }
}

/** Close the running phase and open the next one. Planning starts a new handoff, so it starts from zero. */
export function advanceRunTiming(timing: BatonRunTiming, phase: BatonPhase, now: number): BatonRunTiming {
  if (timing.active?.phase === phase) return timing
  const totals = phase === "planning" ? createRunTiming().totals : phaseWallTimes(timing, now)
  return { totals, active: isTimedPhase(phase) ? { phase, since: now } : undefined }
}

export function phaseWallTimes(timing: BatonRunTiming, now: number): Record<BatonTimedPhase, number> {
  if (!timing.active) return { ...timing.totals }
  const elapsed = Math.max(0, now - timing.active.since)
  return { ...timing.totals, [timing.active.phase]: timing.totals[timing.active.phase] + elapsed }
}

export function runWallTime(timing: BatonRunTiming, now: number): number {
  const totals = phaseWallTimes(timing, now)
  return totals.planning + totals.coding + totals.testing + totals.reviewing
}

export function formatWallTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  if (minutes === 0) return `${seconds}s`
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`
}

export function formatRunTiming(timing: BatonRunTiming, now: number): string {
  const totals = phaseWallTimes(timing, now)
  return `Wall ${formatWallTime(runWallTime(timing, now))} · plan ${formatWallTime(totals.planning)} · code ${formatWallTime(totals.coding)} · test ${formatWallTime(totals.testing)} · review ${formatWallTime(totals.reviewing)}`
}

function isTimedPhase(phase: BatonPhase): phase is BatonTimedPhase {
  return phase === "planning" || phase === "coding" || phase === "testing" || phase === "reviewing"
}
