import { describe, expect, it } from "bun:test"
import { describeUntil, keepGoingChoices, parseKeepGoing, readTypedTime, timeLeft } from "./keep-going"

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
    expect(describeUntil({ until: at(26, 23, 15) }, now)).toBe("until 11:15pm")
    expect(describeUntil({ until: at(27, 0) }, now)).toBe("until 12am tomorrow")
    expect(describeUntil({ until: at(27, 17) }, now)).toBe("until 5pm tomorrow")
    expect(describeUntil({ until: at(29, 12) }, now)).toBe("until 12pm on Tuesday")
    expect(timeLeft(at(27, 17), now)).toBe("18h left")
    expect(timeLeft(at(26, 22, 50), now)).toBe("20m left")
    expect(timeLeft(now, now)).toBe("finishing up")
  })

  it("offers times to pick, soonest first", () => {
    expect(keepGoingChoices(now).map((choice) => `${choice.title}: ${choice.detail}`)).toEqual([
      "For 8 hours: until 6:30am tomorrow",
      "Until 7am tomorrow: 8h left",
      "Until 5pm tomorrow: 18h left",
      "For 24 hours: until 10:30pm tomorrow",
      "Until I stop it: /abort stops it",
    ])
    for (const choice of keepGoingChoices(now)) expect(parseKeepGoing(choice.request, now).kind).toBe("on")
  })

  it("reads a time typed on its own, and nothing else", () => {
    expect(readTypedTime(" 5pm ", now)).toBe("until 5pm")
    expect(readTypedTime("17:30", now)).toBe("until 17:30")
    expect(readTypedTime("10h", now)).toBe("10h")
    for (const text of ["", "later", "5pm build a game", "25:00", "0h"])
      expect(readTypedTime(text, now)).toBeUndefined()
  })
})
