import type { LandResult } from "./copies"
import { buildPairPickPrompt, parsePick } from "./prompts"
import type { BatonCliMessage, BatonDiffStats, BatonTask, BatonTestStatus, ModelSelection } from "./types"

/**
 * Two coders on one job, each in its own copy of the project. `compare` gives both the same work and keeps the better
 * result. `share` gives each its own tasks and combines them. Either way the result lands in the project, and the
 * normal checks and review follow.
 */
export type PairMode = "compare" | "share"
export type LaneID = "a" | "b"

/** The second coder. The first is the normal coder. */
export type BatonPair = { mode: PairMode; model: ModelSelection }

export type BatonLane = {
  id: LaneID
  model: ModelSelection
  sessionID: string | null
  cliMessages: BatonCliMessage[]
  status: "waiting" | "coding" | "ready" | "checking" | "passed" | "failing" | "stopped" | "failed"
  error: string | undefined
  startedAt: number | undefined
  /** Coding time in milliseconds, once it has finished. */
  ms: number | undefined
  stats: BatonDiffStats
}

export type BatonPairRun = {
  mode: PairMode
  /** True while the coders' panes should show. */
  active: boolean
  lanes: BatonLane[]
  winner: LaneID | undefined
  /** True once their work is in the project. */
  landed: boolean
  /** How it ended, as one sentence. */
  note: string | undefined
}

export interface PairDriver {
  /** Make fresh copies of the project. */
  open(): Promise<void>
  code(input: { lane: LaneID; model: ModelSelection; text: string; signal: AbortSignal }): Promise<void>
  diff(lane: LaneID): Promise<{ diff: string; stats: BatonDiffStats }>
  check(lane: LaneID, command: string, signal: AbortSignal): Promise<BatonTestStatus>
  land(lanes: LaneID[]): Promise<LandResult>
  /** Remove the copies. `keep` leaves them for the user and returns where they are. */
  close(options?: { keep: boolean }): Promise<string | undefined>
}

export type PairVersion = { lane: LaneID; diff: string; stats: BatonDiffStats; test?: BatonTestStatus }
export type PairResult = { kind: "landed"; conflicts: string[] } | { kind: "blocked"; reason: string }

const NO_CHANGES: BatonDiffStats = { files: 0, additions: 0, deletions: 0 }

export function laneName(lane: LaneID): string {
  return `Coder ${lane.toUpperCase()}`
}

export function createPairRun(mode: PairMode, models: readonly ModelSelection[]): BatonPairRun {
  return {
    mode,
    active: true,
    winner: undefined,
    landed: false,
    note: undefined,
    lanes: (["a", "b"] as const).map((id, index) => ({
      id,
      model: models[index]!,
      sessionID: null,
      cliMessages: [],
      status: "waiting",
      error: undefined,
      startedAt: undefined,
      ms: undefined,
      stats: NO_CHANGES,
    })),
  }
}

/** Each coder's own tasks. Undefined when the work wasn't split, so one coder should do all of it. */
export function splitTasks(tasks: readonly BatonTask[]): Record<LaneID, BatonTask[]> | undefined {
  const b = tasks.filter((task) => task.coder === "b")
  const a = tasks.filter((task) => task.coder !== "b")
  return a.length > 0 && b.length > 0 ? { a, b } : undefined
}

export class BatonPairRunner {
  private readonly stops = new Map<LaneID, AbortController>()

  constructor(
    private readonly driver: PairDriver,
    private readonly sink: { get(): BatonPairRun; update(run: BatonPairRun): void },
    private readonly now: () => number = Date.now,
  ) {}

  /** Stop waiting for a slow coder once the other has finished. */
  finishNow(): boolean {
    const lanes = this.sink.get().lanes
    const slow = lanes.filter((lane) => lane.status === "coding")
    if (slow.length === 0 || !lanes.some((lane) => lane.status === "ready")) return false
    slow.forEach((lane) => this.stops.get(lane.id)?.abort())
    return true
  }

  async run(input: {
    goal: string
    text: (lane: LaneID) => string
    command: string
    ask: (text: string) => Promise<string>
    signal: AbortSignal
    retry?: <T>(work: () => Promise<T>) => Promise<T>
  }): Promise<PairResult> {
    const outcome = { keep: false }
    try {
      const retry = input.retry ?? ((work) => work())
      // One coder failing is fine, because the other carries on. Only an outage of both is worth waiting for.
      await retry(async () => {
        await this.driver.open()
        const errors = await Promise.all(this.sink.get().lanes.map((lane) => this.code(lane, input)))
        if (input.signal.aborted) throw new Error("Aborted")
        if (errors.every((error) => error !== undefined)) throw errors[0]
      })

      const versions = await this.versions()
      const mode = this.sink.get().mode
      const winner = mode === "compare" ? await this.pick(versions, input) : undefined
      if (input.signal.aborted) throw new Error("Aborted")
      const landing = mode === "compare" ? versions.filter((item) => item.lane === winner) : versions
      const landed = await this.driver.land(landing.map((item) => item.lane))
      if (landed.blocked.length > 0) {
        outcome.keep = true
        const folder = await this.driver.close({ keep: true })
        const files = landed.blocked.slice(0, 3).join(", ") + (landed.blocked.length > 3 ? " and others" : "")
        const reason = `You changed ${files} while the coders worked, so nothing was applied. Their versions are in ${folder}`
        this.patch({ winner: undefined, note: undefined })
        return { kind: "blocked", reason }
      }
      this.patch({ landed: true })
      if (mode === "share") this.patch({ note: this.shareNote(versions, landed.conflicts) })
      return { kind: "landed", conflicts: landed.conflicts }
    } finally {
      if (!outcome.keep) await this.driver.close().catch(() => undefined)
    }
  }

  private async code(
    lane: BatonLane,
    input: { text: (lane: LaneID) => string; signal: AbortSignal },
  ): Promise<Error | undefined> {
    const stop = new AbortController()
    this.stops.set(lane.id, stop)
    const startedAt = this.now()
    this.patchLane(lane.id, { status: "coding", startedAt, ms: undefined, error: undefined, stats: NO_CHANGES })
    const error = await this.driver
      .code({
        lane: lane.id,
        model: lane.model,
        text: input.text(lane.id),
        signal: AbortSignal.any([input.signal, stop.signal]),
      })
      .then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
      )
    const stopped = stop.signal.aborted
    this.patchLane(lane.id, {
      status: stopped ? "stopped" : error ? "failed" : "ready",
      error: stopped ? undefined : error?.message,
      ms: this.now() - startedAt,
    })
    return stopped ? new Error("Stopped") : error
  }

  /** The finished versions that changed something. */
  private async versions(): Promise<PairVersion[]> {
    const ready = this.sink.get().lanes.filter((lane) => lane.status === "ready")
    const versions = await Promise.all(
      ready.map(async (lane) => ({ lane: lane.id, ...(await this.driver.diff(lane.id)) })),
    )
    versions.forEach((version) => this.patchLane(version.lane, { stats: version.stats }))
    return versions.filter((version) => version.stats.files > 0)
  }

  private async pick(
    versions: PairVersion[],
    input: { goal: string; command: string; ask: (text: string) => Promise<string>; signal: AbortSignal },
  ): Promise<LaneID | undefined> {
    const win = (lane: LaneID, why: string) => {
      this.patch({ winner: lane, note: `${laneName(lane)} won: ${why}` })
      return lane
    }
    if (versions.length === 0) {
      this.patch({ note: "Neither coder changed anything." })
      return undefined
    }
    if (versions.length === 1) return win(versions[0]!.lane, "the other coder had nothing to compare.")

    // One at a time: two checks can want the same port or browser.
    const checked: PairVersion[] = []
    for (const version of versions) {
      if (!input.command || input.signal.aborted) {
        checked.push(version)
        continue
      }
      this.patchLane(version.lane, { status: "checking" })
      const test = await this.driver.check(version.lane, input.command, input.signal)
      this.patchLane(version.lane, { status: test.status === "passed" ? "passed" : "failing" })
      checked.push({ ...version, test })
    }
    if (input.signal.aborted) return undefined
    const passed = checked.filter((version) => version.test?.status === "passed")
    if (passed.length === 1) return win(passed[0]!.lane, "only its checks pass.")

    const text = buildPairPickPrompt(input.goal, checked)
    const first = parsePick(await input.ask(text))
    const pick = first ?? (input.signal.aborted ? undefined : parsePick(await input.ask(text)))
    if (input.signal.aborted) return undefined
    return pick
      ? win(pick.winner, pick.reason || "the reviewer preferred it.")
      : win("a", "the reviewer gave no clear pick, so the first coder's version was used.")
  }

  private shareNote(versions: PairVersion[], conflicts: string[]): string {
    if (versions.length === 0) return "Neither coder changed anything."
    if (versions.length === 1) return `Only ${laneName(versions[0]!.lane)}'s work was used. The other changed nothing.`
    if (conflicts.length === 0) return "Both coders' work was combined."
    return `Both coders' work was combined, with ${conflicts.length} clashing ${conflicts.length === 1 ? "file" : "files"} to sort out.`
  }

  private patch(patch: Partial<BatonPairRun>) {
    this.sink.update({ ...this.sink.get(), ...patch })
  }

  private patchLane(id: LaneID, patch: Partial<BatonLane>) {
    const run = this.sink.get()
    this.sink.update({ ...run, lanes: run.lanes.map((lane) => (lane.id === id ? { ...lane, ...patch } : lane)) })
  }
}
