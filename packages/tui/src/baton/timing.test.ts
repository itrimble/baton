import { describe, expect, it } from "bun:test"
import { advanceRunTiming, createRunTiming, formatRunTiming, formatWallTime, runWallTime } from "./timing"
import type { BatonPhase } from "./types"

function run(steps: ReadonlyArray<[BatonPhase, number]>) {
  return steps.reduce((timing, [phase, at]) => advanceRunTiming(timing, phase, at), createRunTiming())
}

describe("baton wall time", () => {
  it("adds up each phase across rounds and stops when the run ends", () => {
    const timing = run([
      ["planning", 0],
      ["coding", 60_000],
      ["testing", 360_000],
      ["reviewing", 370_000],
      ["coding", 400_000],
      ["reviewing", 500_000],
      ["done", 520_000],
    ])
    expect(timing.totals).toEqual({ planning: 60_000, coding: 400_000, testing: 10_000, reviewing: 50_000 })
    expect(runWallTime(timing, 9_000_000)).toBe(520_000)
  })

  it("keeps counting the active phase", () => {
    const timing = run([["planning", 0], ["coding", 10_000]])
    expect(formatRunTiming(timing, 3_610_000)).toBe("Wall 1h00m · plan 10s · code 1h00m · test 0s · review 0s")
  })

  it("starts from zero on a new handoff but adds a later manual review", () => {
    const done = run([["planning", 0], ["coding", 10_000], ["done", 20_000]])
    expect(runWallTime(advanceRunTiming(done, "reviewing", 90_000), 95_000)).toBe(25_000)
    expect(runWallTime(advanceRunTiming(done, "planning", 90_000), 95_000)).toBe(5_000)
  })

  it("formats seconds, minutes and hours without rounding up to 60", () => {
    expect(formatWallTime(59_999)).toBe("59s")
    expect(formatWallTime(119_900)).toBe("1m59s")
    expect(formatWallTime(15_420_000)).toBe("4h17m")
  })
})
