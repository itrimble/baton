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

export type KeepGoingChoice = {
  /** What `/keep-going` would be given. */
  request: string
  title: string
  detail: string
}

/** The times offered in the Keep Going list, soonest first. */
export function keepGoingChoices(now: number): KeepGoingChoice[] {
  const timed = ["until 7am", "until 5pm", "8h", "24h"].flatMap((request) => {
    const parsed = parseKeepGoing(request, now)
    if (parsed.kind !== "on" || parsed.until === undefined) return []
    const length = request.endsWith("h") ? `For ${request.slice(0, -1)} hours` : undefined
    const until = describeUntil(parsed, now)
    return [
      {
        request,
        until: parsed.until,
        title: length ?? capitalize(until),
        detail: length ? until : timeLeft(parsed.until, now),
      },
    ]
  })
  return [
    ...timed.sort((a, b) => a.until - b.until).map(({ request, title, detail }) => ({ request, title, detail })),
    { request: "", title: "Until I stop it", detail: "/abort stops it" },
  ]
}

/** A time typed on its own, such as "5pm", "17:30" or "10h", as something `/keep-going` takes. */
export function readTypedTime(raw: string, now: number): string | undefined {
  const text = raw.trim()
  return [text, `until ${text}`].find((request) => {
    const parsed = parseKeepGoing(request, now)
    return parsed.kind === "on" && parsed.until !== undefined && !parsed.goal
  })
}

/** "until 5pm tomorrow", or "until you stop it". */
export function describeUntil(keepGoing: KeepGoing, now = Date.now()): string {
  if (keepGoing.until === undefined) return "until you stop it"
  const day = dayName(keepGoing.until, now)
  return `until ${clockTime(keepGoing.until)}${day ? ` ${day}` : ""}`
}

export function timeLeft(until: number, now: number): string {
  const minutes = Math.ceil((until - now) / MINUTE)
  if (minutes <= 0) return "finishing up"
  if (minutes < 60) return `${minutes}m left`
  return `${Math.floor(minutes / 60)}h left`
}

export function clockTime(time: number): string {
  const date = new Date(time)
  const minutes = date.getMinutes()
  return `${date.getHours() % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}${date.getHours() < 12 ? "am" : "pm"}`
}

function dayName(time: number, now: number): string | undefined {
  const days = Math.round(
    (new Date(time).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / (24 * 60 * MINUTE),
  )
  if (days <= 0) return undefined
  return days === 1 ? "tomorrow" : `on ${new Date(time).toLocaleDateString("en-US", { weekday: "long" })}`
}

function capitalize(text: string): string {
  return text.slice(0, 1).toUpperCase() + text.slice(1)
}

/** The next time the clock shows this, today or tomorrow. */
function nextTime(hour: number, minute: number, half: string | undefined, now: number): number | undefined {
  if (minute > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return undefined
  const date = new Date(now)
  date.setHours(half ? (hour % 12) + (half === "pm" ? 12 : 0) : hour, minute, 0, 0)
  if (date.getTime() <= now) date.setDate(date.getDate() + 1)
  return date.getTime()
}
