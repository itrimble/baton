/** Settings for a project that carries on by itself after everything asked for is built. */
export type KeepGoing = {
  /** Start nothing new after this time, in milliseconds. Without it, work goes on until stopped. */
  until?: number
}

export type KeepGoingRequest = { kind: "off" } | { kind: "on"; until?: number; goal?: string } | { kind: "error" }

export const KEEP_GOING_USAGE = "Usage: /keep-going [until 7am | 8h | off] [what to build]"

const MINUTE = 60_000
const MAX_HOURS = 24 * 7

/** Read what follows `/keep-going`: "off", "until 7am", "8h", or nothing, then optionally a goal. */
export function parseKeepGoing(raw: string, now: number): KeepGoingRequest {
  const text = raw.trim()
  if (!text) return { kind: "on" }
  if (/^(off|stop|none)$/i.test(text)) return { kind: "off" }
  const goal = (rest: string) => rest.replace(/^[\s:,.-]+/, "").trim() || undefined

  const clock = /^(?:until|till)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?=$|[\s:,.-])/i.exec(text)
  if (clock) {
    const until = nextTime(Number(clock[1]), Number(clock[2] ?? 0), clock[3]?.toLowerCase(), now)
    return until === undefined ? { kind: "error" } : { kind: "on", until, goal: goal(text.slice(clock[0].length)) }
  }
  if (/^(until|till)\b/i.test(text)) return { kind: "error" }

  const length = /^(?:for\s+)?(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)(?=$|[\s:,.-])/i.exec(text)
  if (!length) return { kind: "on", goal: goal(text) }
  const minutes = Number(length[1]) * (length[2]!.toLowerCase().startsWith("h") ? 60 : 1)
  if (minutes <= 0 || minutes > MAX_HOURS * 60) return { kind: "error" }
  return { kind: "on", until: now + minutes * MINUTE, goal: goal(text.slice(length[0].length)) }
}

export function describeUntil(keepGoing: KeepGoing): string {
  if (keepGoing.until === undefined) return "until you stop it"
  return `until ${clockTime(keepGoing.until)}`
}

export function clockTime(time: number): string {
  const date = new Date(time)
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`
}

/** The next time the clock shows this, today or tomorrow. */
function nextTime(hour: number, minute: number, half: string | undefined, now: number): number | undefined {
  if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return undefined
  const date = new Date(now)
  date.setHours(half ? (hour % 12) + (half === "pm" ? 12 : 0) : hour, minute, 0, 0)
  if (date.getTime() <= now) date.setDate(date.getDate() + 1)
  return date.getTime()
}
