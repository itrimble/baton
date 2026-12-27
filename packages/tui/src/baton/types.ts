import type { BatonPair, BatonPairRun, LaneID } from "./pair"
import type { BatonProject } from "./project"
import { createRunTiming, type BatonRunTiming } from "./timing"

export type ModelSelection = {
  providerID: string
  modelID: string
}

export type BatonTaskStatus = "pending" | "in_progress" | "done" | "failed"

export type BatonTask = {
  id: string
  title: string
  status: BatonTaskStatus
  notes?: string
  /** Which of two coders does it, when they share the work. */
  coder?: LaneID
}

export type BatonTestStatus = {
  status: "idle" | "running" | "passed" | "failed"
  command: string
  exitCode?: number
  output: string
  updatedAt?: number
}

export type BatonVerdictDecision = "approve" | "revise" | "stop"

export type BatonVerdict = {
  decision: BatonVerdictDecision
  summary: string
  feedback: string
  /** A prompt the user could send next. */
  next?: string
  taskUpdates?: Array<{ id: string; status: BatonTaskStatus }>
}

export type BatonPhase = "idle" | "planning" | "coding" | "testing" | "reviewing" | "awaiting_user" | "done" | "error"

export type BatonFeedbackEntry = {
  round: number
  decision: BatonVerdictDecision
  summary: string
  feedback: string
  timestamp: number
}

export type BatonCliMessage = {
  id: string
  role: "user" | "assistant" | "system"
  text: string
  streaming?: boolean
  error?: string
  timestamp: number
}

export type BatonDiffStats = {
  files: number
  additions: number
  deletions: number
}

export type BatonSharedState = {
  goal: string
  phase: BatonPhase
  round: number
  maxRounds: number
  timing: BatonRunTiming
  orchestratorModel: ModelSelection | null
  coderModel: ModelSelection | null
  orchestratorSessionID: string | null
  orchestratorCliMessages: BatonCliMessage[]
  orchestratorCliBusy: boolean
  coderSessionID: string | null
  coderCliMessages: BatonCliMessage[]
  coderCliBusy: boolean
  tasks: BatonTask[]
  diff: string
  diffStats: BatonDiffStats
  testStatus: BatonTestStatus
  feedbackHistory: BatonFeedbackEntry[]
  /** The orchestrator's idea for the next prompt, shown in the empty composer after a run. */
  suggestion: string | undefined
  /** What happened to the approved work, such as "Saved as commit 1a2b3c4 (5 files)." */
  saveNote: string | undefined
  /** The milestones being worked through, when the goal was a whole project. */
  project: BatonProject | undefined
  /** Shown while Baton waits out an outage, such as "Trying again in 2m". */
  waiting: string | undefined
  /** Set to use a second coder. */
  pair: BatonPair | undefined
  /** The two coders' work on the current or last job. */
  pairRun: BatonPairRun | undefined
  error?: string
}

export function createInitialBatonState(): BatonSharedState {
  return {
    goal: "",
    phase: "idle",
    round: 0,
    maxRounds: 3,
    timing: createRunTiming(),
    orchestratorModel: null,
    coderModel: null,
    orchestratorSessionID: null,
    orchestratorCliMessages: [],
    orchestratorCliBusy: false,
    coderSessionID: null,
    coderCliMessages: [],
    coderCliBusy: false,
    tasks: [],
    diff: "",
    diffStats: { files: 0, additions: 0, deletions: 0 },
    testStatus: { status: "idle", command: "", output: "" },
    feedbackHistory: [],
    suggestion: undefined,
    saveNote: undefined,
    project: undefined,
    waiting: undefined,
    pair: undefined,
    pairRun: undefined,
  }
}
