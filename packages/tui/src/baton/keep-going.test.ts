import { describe, expect, it } from "bun:test"
import { describeUntil, parseKeepGoing } from "./keep-going"

const now = new Date(2026, 11, 26, 22, 30).getTime()
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()

describe("keep going", () => {
  it("reads a time, a length, a goal, or nothing", () => {
    expect(parseKeepGoing("", now)).toEqual({ kind: "on" })
    expect(parseKeepGoing("off", now)).toEqual({ kind: "off" })
    expect(parseKeepGoing("until 7am", now)).toEqual({ kind: "on", until: at(27, 7) })
    expect(parseKeepGoing("until 23:15", now)).toEqual({ kind: "on", until: at(26, 23, 15) })
    expect(parseKeepGoing("until 12am", now)).toEqual({ kind: "on", until: at(27, 0) })
    expect(parseKeepGoing("8h", now)).toEqual({ kind: "on", until: at(27, 6, 30) })
    expect(parseKeepGoing("for 90 minutes: Build BRIEF.md", now)).toEqual({
      kind: "on",
      until: at(27, 0),
      goal: "Build BRIEF.md",
    })
    expect(parseKeepGoing("make the lighting better", now)).toEqual({ kind: "on", goal: "make the lighting better" })
  })

  it("refuses a time it can't read instead of running all night", () => {
    for (const text of ["until later", "until 25:00", "until 13pm", "0h", "until 7:75"])
      expect(parseKeepGoing(text, now)).toEqual({ kind: "error" })
  })

  it("says how long it runs", () => {
    expect(describeUntil({})).toBe("until you stop it")
    expect(describeUntil({ until: at(27, 7) })).toBe("until 7:00")
  })
})
