import { rename } from "fs/promises"
import { createEffect, createMemo, createSignal, onCleanup, untrack, useContext } from "solid-js"
import { createStore } from "solid-js/store"
import path from "path"
import type { SessionMessageInfo } from "@opencode/client"
import { SessionTurn } from "@opencode/util/session-turn"
import { createSimpleContext } from "./helper"
import { useConfig } from "../config"
import { useClient } from "./client"
import { useData } from "./data"
import { useLocation } from "./location"
import { useLocal } from "./local"
import { useSessionTabs } from "./session-tabs"
import { useStorage } from "./storage"
import { useEvent } from "./event"
import { useDialog } from "../ui/dialog"
import { useToast } from "../ui/toast"
import { DialogBatonModel } from "../component/dialog-baton-model"
import { DialogBatonMachines } from "../component/dialog-baton-machines"
import {
  describeSave,
  markFiles,
  saveApprovedWork,
  setAsideWork,
  trackChanges,
  type FileMarks,
} from "../baton/autosave"
import { describeUntil, KEEP_GOING_USAGE, parseKeepGoing, type KeepGoing } from "../baton/keep-going"
import { captureWorkingDiff, revertTrackedWorkingDiff, runTestCommand } from "../baton/git"
import { BatonHandoffController, type HandoffDriver, type HandoffRole } from "../baton/handoff"
import {
  discoverTailscalePeers,
  isInsecureRemoteHttpUrl,
  labHostProviderID,
  matchMachineQuery,
  mergeMachines,
  modelForMachine,
  normalizeOpenAiBaseUrl,
  probeMachineEndpoints,
  readConfiguredLocalProviders,
  slugifyMachineId,
  upsertOpenCodeRemoteProvider,
  type BatonMachine,
  type ConfiguredProviderInfo,
  type ProbedEndpoint,
  type SavedRemoteMachine,
  type TailscalePeer,
} from "../baton/machines"
import { hidePromptDiff } from "../baton/review-diff"
import { getCliHarnessId, isCliHarnessModel, runCliHarnessExec } from "../baton/subscriptions"
import {
  createInitialLiveStats,
  inferQuantization,
  measureStreamTps,
  pollLabRouterHealth,
  probeLocalEngines,
  selectActiveHost,
  shouldKeepLabSnapshot,
  type BatonLiveStats,
  type BatonRequestRecord,
} from "../baton/telemetry"
import { advanceRunTiming, formatWallTime, phaseWallTimes, type BatonRunTiming } from "../baton/timing"
import {
  createInitialBatonState,
  type BatonCliMessage,
  type BatonPhase,
  type BatonSharedState,
  type BatonTask,
  type ModelSelection,
} from "../baton/types"
import {
  acceptMilestone,
  continueProject,
  createProject,
  currentMilestone,
  milestoneGoal,
  runProject,
  type BatonProject,
  type HandoffOutcome,
  type ProjectDriver,
  type ProjectSave,
  type SetAsideResult,
} from "../baton/project"
import { projectNote } from "../baton/next-step"
import { withRetry } from "../baton/retry"
import { isAlive, landCopies, makeCopies, removeCopies, type ProjectCopy } from "../baton/copies"
import type { BatonPair, LaneID, PairDriver, PairMode } from "../baton/pair"
import { useTuiPaths } from "./runtime"
import { useAttention } from "./attention"

export type BatonTransitionState = {
  kind: "phase" | "model" | "import" | "none"
  label: string
  until: number
  direction: "to-coder" | "to-orch" | "pulse"
}

type ActiveStepTiming = {
  role: HandoffRole
  startedAt: number
  firstTokenAt?: number
  streamedChars: number
  lastUpdateAt: number
  lastSampleAt: number
}

type PersistedBatonRun = {
  directory: string
  goal: string
  tasks: BatonTask[]
  round: number
  phase: BatonPhase
  orchestratorSessionID?: string | null
  coderSessionID?: string | null
  timing?: BatonRunTiming["totals"]
  suggestion?: string
  saveNote?: string
  updatedAt: number
}

type PersistedBatonConfig = {
  orchestratorModel?: ModelSelection | null
  coderModel?: ModelSelection | null
  /** The second coder, when two work on each job. */
  pair?: BatonPair | null
  testCommand?: string
  maxRounds?: number
  activeMachineId?: string | null
  customMachines?: SavedRemoteMachine[]
  lastRun?: PersistedBatonRun | null
  /** CLI replies have no session to reload from, so the latest ones are kept here. */
  cliMessages?: { directory: string; orchestrator: BatonCliMessage[]; coder: BatonCliMessage[] }
  /** Files Baton changed that aren't committed yet. */
  unsaved?: { directory: string; files: FileMarks }
  /** Projects by folder. `pid` is the Baton window working on it. */
  projects?: Record<string, PersistedProject>
}

type PersistedProject = {
  project: BatonProject
  pid: number
  /** The files as they were when the current step began, so a crash doesn't make the coder's edits look like yours. */
  baseline?: FileMarks
}

/** The second coder is picked like the first, but never replaces it. */
export type MachineRole = HandoffRole | "second"

const DEFAULT_PROJECT_ROUNDS = 40

const MAX_SAVED_CLI_MESSAGES = 12

const LOCAL_PROVIDER_HINTS = [
  "lab",
  "strix",
  "halogen",
  "omlx",
  "ollama",
  "lmstudio",
  "llamacpp",
  "llama.cpp",
  "vllm",
  "local",
  "mlx",
]
const CLOUD_PROVIDER_HINTS = [
  "minimax",
  "anthropic",
  "openai",
  "google",
  "gemini",
  "deepseek",
  "openrouter",
  "groq",
  "xai",
]

function parseEnvModel(value: string | undefined): ModelSelection | null {
  if (!value) return null
  const trimmed = value.trim()
  const slash = trimmed.indexOf("/")
  if (slash <= 0 || slash === trimmed.length - 1) return null
  return {
    providerID: trimmed.slice(0, slash),
    modelID: trimmed.slice(slash + 1),
  }
}

function isLocalHint(providerID: string, modelID: string): boolean {
  const hay = `${providerID}/${modelID}`.toLowerCase()
  return LOCAL_PROVIDER_HINTS.some((hint) => hay.includes(hint))
}

function isCloudHint(providerID: string, modelID: string): boolean {
  const hay = `${providerID}/${modelID}`.toLowerCase()
  return CLOUD_PROVIDER_HINTS.some((hint) => hay.includes(hint)) && !isLocalHint(providerID, modelID)
}

function extractAssistantText(messages: readonly SessionMessageInfo[], sinceIndex: number): string {
  const slice = messages.slice(Math.max(0, sinceIndex))
  const collect = (list: readonly SessionMessageInfo[]) => {
    const out: string[] = []
    for (const msg of list) {
      if (msg.type !== "assistant") continue
      const parts = msg.content
        .filter((part): part is Extract<typeof part, { type: "text" }> => part.type === "text")
        .map((part) => part.text)
        .filter(Boolean)
      if (parts.length > 0) out.push(parts.join("\n"))
    }
    return out.join("\n\n").trim()
  }
  const recent = collect(slice)
  if (recent) return recent
  const lastAssistant = [...messages].reverse().find((msg) => msg.type === "assistant")
  return lastAssistant ? collect([lastAssistant]) : ""
}

export const {
  use: useBaton,
  provider: BatonProvider,
  context: BatonRawContext,
} = createSimpleContext({
  name: "Baton",
  init: () => {
    const client = useClient()
    const data = useData()
    const location = useLocation()
    const local = useLocal()
    const sessionTabs = useSessionTabs()
    const storage = useStorage()
    const event = useEvent()
    const dialog = useDialog()
    const toast = useToast()
    const attention = useAttention()
    const paths = useTuiPaths()

    const [persisted, writePersisted] = storage.store<PersistedBatonConfig>("baton", {
      initial: {
        orchestratorModel: null,
        coderModel: null,
        testCommand: "",
        maxRounds: 3,
      },
    })

    // One write at a time. Concurrent writes wait on a file lock that doesn't keep their order, so an older phase
    // could land last and an approved run would come back as unfinished.
    let writes = Promise.resolve()
    function updatePersisted(mutation: (draft: PersistedBatonConfig) => void) {
      const write = writes.then(() => writePersisted(mutation))
      writes = write.catch(() => {})
      return write
    }

    const envOrchestrator = parseEnvModel(process.env.BATON_ORCHESTRATOR)
    const envCoder = parseEnvModel(process.env.BATON_CODER)
    const envTestCmd = process.env.BATON_TEST_CMD?.trim()

    const workingDirectory = createMemo(() => location.current?.directory ?? data.location.default().directory)
    const initialDir = location.current?.directory ?? data.location.default().directory
    const savedRun =
      persisted.lastRun &&
      persisted.lastRun.directory === initialDir &&
      (persisted.lastRun.goal || persisted.lastRun.orchestratorSessionID || persisted.lastRun.coderSessionID)
        ? persisted.lastRun
        : undefined
    const restoredPhase: BatonPhase | undefined = savedRun
      ? savedRun.phase === "planning" ||
        savedRun.phase === "coding" ||
        savedRun.phase === "testing" ||
        savedRun.phase === "reviewing"
        ? "awaiting_user"
        : savedRun.phase
      : undefined

    const savedCli = persisted.cliMessages?.directory === initialDir ? persisted.cliMessages : undefined
    const savedProject = persisted.projects?.[initialDir]
    const runsElsewhere =
      savedProject?.project.status === "running" && savedProject.pid !== process.pid && isAlive(savedProject.pid)
    // Set when Baton closed in the middle of a project, so this window can pick it up.
    let interrupted = savedProject?.project.status === "running" && !runsElsewhere
    const initial = createInitialBatonState()
    const [state, setState] = createStore<BatonSharedState>({
      ...initial,
      goal: savedRun?.goal ?? initial.goal,
      phase: restoredPhase ?? initial.phase,
      round: savedRun?.round ?? initial.round,
      timing: savedRun?.timing ? { totals: { ...savedRun.timing } } : initial.timing,
      tasks: savedRun?.tasks?.map((t) => ({ ...t })) ?? initial.tasks,
      orchestratorSessionID: savedRun?.orchestratorSessionID ?? initial.orchestratorSessionID,
      coderSessionID: savedRun?.coderSessionID ?? initial.coderSessionID,
      orchestratorCliMessages: savedCli?.orchestrator.map((message) => ({ ...message })) ?? [],
      coderCliMessages: savedCli?.coder.map((message) => ({ ...message })) ?? [],
      suggestion: savedRun?.suggestion,
      saveNote: savedRun?.saveNote,
      project:
        savedProject && !runsElsewhere
          ? interrupted
            ? { ...savedProject.project, status: "paused", reason: "Baton closed while it was running." }
            : { ...savedProject.project }
          : undefined,
      orchestratorModel: envOrchestrator ?? persisted.orchestratorModel ?? null,
      coderModel: envCoder ?? persisted.coderModel ?? null,
      pair: persisted.pair ? { ...persisted.pair } : undefined,
      maxRounds: persisted.maxRounds && persisted.maxRounds >= 1 ? persisted.maxRounds : 3,
      testStatus: {
        ...initial.testStatus,
        command: envTestCmd || persisted.testCommand || "",
      },
    })

    if (state.orchestratorSessionID && !state.orchestratorSessionID.startsWith("cli:")) {
      void data.session.sync(state.orchestratorSessionID).catch(() => {})
      void data.session.message.sync(state.orchestratorSessionID).catch(() => {})
    }
    if (state.coderSessionID && !state.coderSessionID.startsWith("cli:")) {
      void data.session.sync(state.coderSessionID).catch(() => {})
      void data.session.message.sync(state.coderSessionID).catch(() => {})
    }

    const availableModels = createMemo(() => data.location.model.list(location.ref) ?? [])

    // Before the save below, so each saved phase change carries the time up to it.
    createEffect(() => {
      const phase = state.phase
      untrack(() => setState("timing", advanceRunTiming(state.timing, phase, Date.now())))
    })

    createEffect(() => {
      const goal = state.goal
      const phase = state.phase
      const round = state.round
      const tasks = state.tasks.map((t) => ({ ...t }))
      const orchestratorSessionID = state.orchestratorSessionID
      const coderSessionID = state.coderSessionID
      const timing = phaseWallTimes(state.timing, Date.now())
      const suggestion = state.suggestion
      const saveNote = state.saveNote
      const directory = workingDirectory()
      if (!goal && tasks.length === 0 && !orchestratorSessionID && !coderSessionID) return
      void updatePersisted((draft) => {
        draft.lastRun = {
          directory,
          goal,
          tasks,
          round,
          phase,
          orchestratorSessionID,
          coderSessionID,
          timing,
          suggestion,
          saveNote,
          updatedAt: Date.now(),
        }
      }).catch(() => {})
    })

    createEffect(() => {
      if (state.orchestratorCliBusy || state.coderCliBusy) return
      const keep = (messages: readonly BatonCliMessage[]) =>
        messages
          .slice(-MAX_SAVED_CLI_MESSAGES)
          .map((message) => ({ ...message, text: hidePromptDiff(message.text), streaming: false }))
      const orchestrator = keep(state.orchestratorCliMessages)
      const coder = keep(state.coderCliMessages)
      const directory = workingDirectory()
      if (orchestrator.length + coder.length === 0 && !untrack(() => persisted.cliMessages)) return
      void updatePersisted((draft) => {
        draft.cliMessages = { directory, orchestrator, coder }
      }).catch(() => {})
    })

    function activeBatonSessionIDs(extra?: string): string[] {
      const lanes = state.pairRun?.lanes.map((lane) => lane.sessionID) ?? []
      const ids = [state.orchestratorSessionID, state.coderSessionID, ...lanes, extra]
      return [...new Set(ids.filter((id): id is string => Boolean(id && !id.startsWith("cli:"))))]
    }

    createEffect(() => {
      sessionTabs.retain("baton", activeBatonSessionIDs())
    })
    onCleanup(() => sessionTabs.retain("baton", []))

    const [stats, setStats] = createStore<BatonLiveStats>(createInitialLiveStats(workingDirectory()))
    const [tailscalePeers, setTailscalePeers] = createSignal<TailscalePeer[]>([])
    const [tailscaleAvailable, setTailscaleAvailable] = createSignal(false)
    const [configuredProviders, setConfiguredProviders] =
      createSignal<ConfiguredProviderInfo[]>(readConfiguredLocalProviders())
    const [customMachines, setCustomMachines] = createSignal<SavedRemoteMachine[]>(persisted.customMachines ?? [])
    const [activeMachineId, setActiveMachineId] = createSignal<string | null>(persisted.activeMachineId ?? null)
    const [probedEndpoints, setProbedEndpoints] = createSignal<ReadonlyMap<string, readonly ProbedEndpoint[]>>(
      new Map(),
    )
    const [machinesScanning, setMachinesScanning] = createSignal(false)

    const machines = createMemo(() =>
      mergeMachines({
        tailscalePeers: tailscalePeers(),
        labRouter: stats.labRouter,
        configuredProviders: configuredProviders(),
        customMachines: customMachines(),
        localHostname: stats.hostname,
        probedEndpoints: probedEndpoints(),
      }),
    )

    const activeMachine = createMemo(() => {
      const id = activeMachineId()
      if (!id) return undefined
      const machine = machines().find((item) => item.id === id)
      if (!machine?.sources.includes("lab-router")) return machine
      // Name a lab box only while a role is really held to it; plain `lab` models may run on either box.
      const held = labHostProviderID(machine.name)
      const inUse = [state.coderModel?.providerID, state.orchestratorModel?.providerID].includes(held)
      return inUse ? machine : undefined
    })

    const [transition, setTransition] = createStore<BatonTransitionState>({
      kind: "none",
      label: "",
      until: 0,
      direction: "pulse",
    })

    function pulseTransition(
      kind: BatonTransitionState["kind"],
      label: string,
      direction: BatonTransitionState["direction"] = "pulse",
      durationMs = 2400,
    ) {
      setTransition({
        kind,
        label,
        until: Date.now() + durationMs,
        direction,
      })
    }

    function pushTpsSample(role: HandoffRole, tps: number) {
      if (!Number.isFinite(tps) || tps <= 0) return
      const existing = stats[role].tpsHistory
      const next = [...existing, Number(tps.toFixed(1))].slice(-24)
      setStats(role, "tpsHistory", next)
    }

    function recordRequest(entry: BatonRequestRecord) {
      const next = [entry, ...stats.recentRequests].slice(0, 10)
      setStats("recentRequests", next)
    }

    // Keep project folder & quant tags synchronized with directory and selected models.
    createEffect(() => {
      const dir = workingDirectory()
      const folder = path.basename(dir) || dir
      setStats("projectPath", dir)
      setStats("projectFolder", folder)
    })

    createEffect(() => {
      const orch = state.orchestratorModel
      const coder = state.coderModel
      if (orch) {
        setStats("orchestrator", "modelLabel", `${orch.providerID}/${orch.modelID}`)
        setStats("orchestrator", "quant", inferQuantization(orch))
      }
      if (coder) {
        const active = selectActiveHost(stats.labRouter, coder.modelID)
        setStats("coder", "modelLabel", `${coder.providerID}/${coder.modelID}`)
        setStats("coder", "quant", active.model?.quant ?? inferQuantization(coder, active.model?.engine))
      }
    })

    // Trigger baton relay animations when phases transition.
    let previousPhase: BatonPhase = state.phase
    createEffect(() => {
      const nextPhase = state.phase
      if (nextPhase === previousPhase) return
      const direction: BatonTransitionState["direction"] =
        nextPhase === "coding" || nextPhase === "testing"
          ? "to-coder"
          : nextPhase === "reviewing" || nextPhase === "planning"
            ? "to-orch"
            : "pulse"
      const label =
        nextPhase === "coding"
          ? "Pass -> Local Coder"
          : nextPhase === "testing"
            ? "Running checks"
            : nextPhase === "reviewing"
              ? "Pass -> Orchestrator"
              : nextPhase === "planning"
                ? "Planning architecture"
                : nextPhase === "done"
                  ? "Finish line crossed"
                  : `Phase -> ${nextPhase}`
      pulseTransition("phase", label, direction, 2600)
      previousPhase = nextPhase
    })

    async function refreshTelemetry() {
      const labSnapshot = await pollLabRouterHealth()
      if (
        shouldKeepLabSnapshot(
          untrack(() => stats.labRouter),
          labSnapshot,
        )
      )
        return
      const snapshot = labSnapshot.reachable ? labSnapshot : await probeLocalEngines()
      setStats("labRouter", snapshot)
      const coder = untrack(() => state.coderModel)
      if (!coder) return
      const preferred = untrack(() => activeMachine()?.name)
      const active = selectActiveHost(snapshot, coder.modelID, preferred)
      if (active.model?.quant) {
        setStats("coder", "quant", active.model.quant)
      }
      if (active.host?.tps && !isCliHarnessModel(coder) && untrack(() => stats.coder.evalTps) === undefined) {
        setStats("coder", "evalTps", active.host.tps)
      }
    }

    async function probeMachine(machine: BatonMachine): Promise<ProbedEndpoint[]> {
      const found = await probeMachineEndpoints(machine.address, { customBaseURL: machine.baseURL })
      setProbedEndpoints((prev) => {
        const next = new Map(prev)
        next.set(machine.id, found)
        return next
      })
      return found
    }

    async function refreshMachines(options?: { probeTargets?: boolean }) {
      setMachinesScanning(true)
      setConfiguredProviders(readConfiguredLocalProviders())
      const [ts] = await Promise.all([discoverTailscalePeers(), refreshTelemetry()])
      setTailscaleAvailable(ts.available)
      setTailscalePeers(ts.peers)
      if (options?.probeTargets) {
        const targets = untrack(() => machines()).filter((m) => m.online)
        await Promise.all(targets.map((machine) => probeMachine(machine)))
      }
      setMachinesScanning(false)
    }

    void refreshMachines()

    let telemetryDisposed = false
    let telemetryTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleTelemetryPoll = () => {
      if (telemetryDisposed) return
      const delay = untrack(() => (state.phase !== "idle" && state.phase !== "done" ? 2000 : 5000))
      telemetryTimer = setTimeout(async () => {
        await refreshTelemetry()
        scheduleTelemetryPoll()
      }, delay)
    }
    void refreshTelemetry().then(() => scheduleTelemetryPoll())
    onCleanup(() => {
      telemetryDisposed = true
      if (telemetryTimer) clearTimeout(telemetryTimer)
    })

    // Sync the default location when Baton is the initial route so the provider/model catalog loads immediately.
    createEffect(() => {
      if (location.current) return
      const def = data.location.default()
      if (!def?.directory) return
      untrack(() => location.set({ ...def }))
    })

    // Populate smart defaults once models are cataloged if the user has not saved slots yet.
    createEffect(() => {
      const models = availableModels().filter((m) => m.status !== "deprecated")
      if (models.length === 0) return

      const current = local.model.current()
      if (!state.orchestratorModel) {
        const cloud =
          (current && isCloudHint(current.providerID, current.modelID) ? current : undefined) ??
          models.find((m) => isCloudHint(m.providerID, m.id)) ??
          (current ? { providerID: current.providerID, modelID: current.modelID } : undefined) ??
          (models[0] ? { providerID: models[0].providerID, modelID: models[0].id } : null)
        if (cloud) {
          setState("orchestratorModel", { providerID: cloud.providerID, modelID: cloud.modelID })
        }
      }

      if (!state.coderModel) {
        const localMatch =
          (current && isLocalHint(current.providerID, current.modelID) ? current : undefined) ??
          models.find((m) => isLocalHint(m.providerID, m.id)) ??
          (current ? { providerID: current.providerID, modelID: current.modelID } : undefined) ??
          (models[0] ? { providerID: models[0].providerID, modelID: models[0].id } : null)
        if (localMatch) {
          setState("coderModel", { providerID: localMatch.providerID, modelID: localMatch.modelID })
        }
      }
    })

    const waiters = new Map<
      string,
      Array<{
        resolve: () => void
        reject: (error: Error) => void
      }>
    >()

    function notifyWaiters(sessionID: string, error?: Error) {
      const queue = waiters.get(sessionID)
      if (!queue || queue.length === 0) return
      waiters.delete(sessionID)
      for (const entry of queue) {
        if (error) entry.reject(error)
        else entry.resolve()
      }
    }

    const stepTimings = new Map<string, ActiveStepTiming>()

    function roleForSession(sessionID: string): HandoffRole | undefined {
      if (sessionID === state.orchestratorSessionID) return "orchestrator"
      if (sessionID === state.coderSessionID || sessionID === state.pairRun?.lanes[0]?.sessionID) return "coder"
      return undefined
    }

    onCleanup(
      event.on("session.step.started", (evt) => {
        const role = roleForSession(evt.data.sessionID)
        if (!role) return
        stepTimings.set(evt.data.sessionID, {
          role,
          startedAt: evt.data.started || evt.created || Date.now(),
          streamedChars: 0,
          lastUpdateAt: 0,
          lastSampleAt: 0,
        })
      }),
    )

    onCleanup(
      event.on("session.step.first-token", (evt) => {
        const rec = stepTimings.get(evt.data.sessionID)
        if (!rec) return
        const now = evt.created || Date.now()
        rec.firstTokenAt = now
        const ttftMs = Math.max(1, now - rec.startedAt)
        setStats(rec.role, "ttftMs", ttftMs)
        setStats(rec.role, "updatedAt", now)
      }),
    )

    function handleStreamDelta(sessionID: string, deltaText: string, created?: number) {
      const rec = stepTimings.get(sessionID)
      if (!rec || !deltaText) return
      const now = created || Date.now()
      if (!rec.firstTokenAt) {
        rec.firstTokenAt = now
        setStats(rec.role, "ttftMs", Math.max(1, now - rec.startedAt))
      }
      rec.streamedChars += deltaText.length
      if (now - rec.lastUpdateAt < 250) return
      rec.lastUpdateAt = now
      const evalMs = Math.max(100, now - rec.firstTokenAt)
      const estTokens = Math.max(1, Math.round(rec.streamedChars / 4))
      const liveTps = (estTokens * 1000) / evalMs
      setStats(rec.role, "evalTps", liveTps)
      setStats(rec.role, "outputTokens", estTokens)
      setStats(rec.role, "updatedAt", now)
      if (now - rec.lastSampleAt >= 700) {
        rec.lastSampleAt = now
        pushTpsSample(rec.role, liveTps)
      }
    }

    onCleanup(
      event.on("session.text.delta", (evt) => {
        handleStreamDelta(evt.data.sessionID, evt.data.delta, evt.created)
      }),
    )
    onCleanup(
      event.on("session.reasoning.delta", (evt) => {
        handleStreamDelta(evt.data.sessionID, evt.data.delta, evt.created)
      }),
    )

    onCleanup(
      event.on("session.step.ended", (evt) => {
        const rec = stepTimings.get(evt.data.sessionID)
        stepTimings.delete(evt.data.sessionID)
        const role = rec?.role ?? roleForSession(evt.data.sessionID)
        if (!role) {
          // The second coder has no readout of its own, but its tokens still count.
          if (evt.data.sessionID === state.pairRun?.lanes[1]?.sessionID)
            setStats("sessionTotals", {
              turns: stats.sessionTotals.turns + 1,
              inputTokens: stats.sessionTotals.inputTokens + evt.data.tokens.input,
              outputTokens: stats.sessionTotals.outputTokens + evt.data.tokens.output,
              reasoningTokens: stats.sessionTotals.reasoningTokens + evt.data.tokens.reasoning,
              cacheReadTokens: stats.sessionTotals.cacheReadTokens + evt.data.tokens.cache.read,
              cacheWriteTokens: stats.sessionTotals.cacheWriteTokens + evt.data.tokens.cache.write,
              costUsd: stats.sessionTotals.costUsd + evt.data.cost,
            })
          return
        }
        const now = evt.created || Date.now()
        const outputTokens = evt.data.tokens.output + evt.data.tokens.reasoning
        const inputTokens = evt.data.tokens.input
        const cacheRead = evt.data.tokens.cache.read
        const cacheWrite = evt.data.tokens.cache.write
        const promptTotal = inputTokens + cacheRead + cacheWrite
        const cacheHitPct = SessionTurn.cacheHitPercent(evt.data.tokens)
        const effectiveOutput = outputTokens > 0 ? outputTokens : Math.round((rec?.streamedChars ?? 0) / 4)
        const ttftMs = rec?.firstTokenAt ? Math.max(1, rec.firstTokenAt - rec.startedAt) : stats[role].ttftMs
        const evalStart = rec?.firstTokenAt ?? rec?.startedAt ?? now - 1000
        const evalMs = Math.max(50, now - evalStart)
        const durationMs = rec ? Math.max(1, now - rec.startedAt) : undefined
        const evalTps = effectiveOutput > 0 ? (effectiveOutput * 1000) / evalMs : stats[role].evalTps
        const prefillTokens = inputTokens > 0 ? inputTokens : promptTotal
        const prefillTps = ttftMs && prefillTokens > 0 ? (prefillTokens * 1000) / ttftMs : undefined
        const selectedModel = role === "orchestrator" ? state.orchestratorModel : state.coderModel
        const modelLabel =
          stats[role].modelLabel ?? (selectedModel ? `${selectedModel.providerID}/${selectedModel.modelID}` : role)

        setStats(role, {
          evalTps,
          prefillTps: prefillTps ?? stats[role].prefillTps,
          ttftMs,
          promptTokens: promptTotal,
          outputTokens: effectiveOutput,
          reasoningTokens: evt.data.tokens.reasoning,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
          cacheHitPct,
          durationMs,
          updatedAt: now,
        })
        if (evalTps) pushTpsSample(role, evalTps)

        setStats("sessionTotals", {
          turns: stats.sessionTotals.turns + 1,
          inputTokens: stats.sessionTotals.inputTokens + inputTokens,
          outputTokens: stats.sessionTotals.outputTokens + evt.data.tokens.output,
          reasoningTokens: stats.sessionTotals.reasoningTokens + evt.data.tokens.reasoning,
          cacheReadTokens: stats.sessionTotals.cacheReadTokens + cacheRead,
          cacheWriteTokens: stats.sessionTotals.cacheWriteTokens + cacheWrite,
          costUsd: stats.sessionTotals.costUsd + evt.data.cost,
        })

        recordRequest({
          timestamp: now,
          role,
          modelLabel,
          ttftMs,
          durationMs,
          promptTokens: promptTotal,
          outputTokens: effectiveOutput,
          reasoningTokens: evt.data.tokens.reasoning,
          evalTps,
          prefillTps,
          cacheHitPct,
          finish: evt.data.finish,
        })
      }),
    )

    onCleanup(
      event.on("session.execution.succeeded", (evt) => {
        notifyWaiters(evt.data.sessionID)
      }),
    )
    onCleanup(
      event.on("session.execution.failed", (evt) => {
        const message =
          evt.data.error && typeof evt.data.error === "object" && "message" in evt.data.error
            ? String((evt.data.error as { message?: unknown }).message ?? "Session execution failed")
            : "Session execution failed"
        notifyWaiters(evt.data.sessionID, new Error(message))
      }),
    )
    onCleanup(
      event.on("session.execution.interrupted", (evt) => {
        notifyWaiters(evt.data.sessionID, new Error(`Session execution interrupted (${evt.data.reason ?? "aborted"})`))
      }),
    )

    function waitForExecution(sessionID: string, signal: AbortSignal): Promise<void> {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error("Aborted"))
          return
        }
        const entry = {
          resolve: () => {
            signal.removeEventListener("abort", onAbort)
            resolve()
          },
          reject: (error: Error) => {
            signal.removeEventListener("abort", onAbort)
            reject(error)
          },
        }
        const onAbort = () => {
          const list = waiters.get(sessionID)
          if (list) {
            const idx = list.indexOf(entry)
            if (idx >= 0) list.splice(idx, 1)
          }
          reject(new Error("Aborted"))
        }
        signal.addEventListener("abort", onAbort, { once: true })
        const existing = waiters.get(sessionID) ?? []
        existing.push(entry)
        waiters.set(sessionID, existing)
      })
    }

    const config = useConfig()
    const tracking = {
      active: false,
      saving: Promise.resolve(),
      /** The files as they were when the reviewer was asked, so later changes don't count as reviewed. */
      reviewed: undefined as FileMarks | undefined,
      /** The files as they were before Baton changed any. */
      before: undefined as FileMarks | undefined,
      /** Left over from a step that never finished because Baton closed. */
      baseline: interrupted ? savedProject?.baseline : undefined,
      files: persisted.unsaved?.directory === initialDir ? { ...persisted.unsaved.files } : ({} as FileMarks),
    }

    const driver = {
      async ensureSession(role: HandoffRole, model: ModelSelection): Promise<string> {
        if (isCliHarnessModel(model)) {
          return `cli:${model.modelID}`
        }
        const existingID = role === "orchestrator" ? state.orchestratorSessionID : state.coderSessionID
        if (existingID && !existingID.startsWith("cli:") && data.session.get(existingID)) {
          await client.api.session.switchModel({
            sessionID: existingID,
            model: { providerID: model.providerID, id: model.modelID },
          })
          return existingID
        }

        const agents = data.location.agent.list(location.ref) ?? []
        const preferredAgent =
          role === "orchestrator"
            ? (agents.find((a) => a.id === "plan")?.id ?? agents.find((a) => a.id === "build")?.id)
            : (agents.find((a) => a.id === "build")?.id ?? agents[0]?.id)

        const created = data.session.create({
          title: role === "orchestrator" ? "Baton · Cloud Orchestrator" : "Baton · Local Coder",
          location: { directory: workingDirectory() },
          agent: preferredAgent,
          model: { providerID: model.providerID, id: model.modelID },
        })
        // Retain before waiting on the HTTP response so the session.created echo cannot evict transcripts on Baton route.
        setState(role === "orchestrator" ? "orchestratorSessionID" : "coderSessionID", created.id)
        sessionTabs.retain("baton", activeBatonSessionIDs(created.id))
        await created.request
        if (role === "orchestrator") {
          await client.api.session
            .update({
              sessionID: created.id,
              permissions: [
                { action: "write", resource: "*", effect: "deny" },
                { action: "edit", resource: "*", effect: "deny" },
                { action: "bash", resource: "*", effect: "deny" },
                { action: "patch", resource: "*", effect: "deny" },
              ],
            })
            .catch(() => {})
        }
        return created.id
      },

      async promptAndWait(
        input: Parameters<HandoffDriver["promptAndWait"]>[0] & { lane?: LaneID; directory?: string },
      ) {
        if (tracking.active && !input.retrying)
          tracking.reviewed =
            input.role === "orchestrator" ? await markFiles(workingDirectory()).catch(() => undefined) : undefined
        const cliHarness = getCliHarnessId(input.model)
        if (cliHarness) {
          const isOrch = input.role === "orchestrator"
          const lane = input.lane
          const laneIndex = lane === "b" ? 1 : 0
          const getCliMessages = () =>
            lane
              ? (state.pairRun?.lanes[laneIndex]?.cliMessages ?? [])
              : isOrch
                ? state.orchestratorCliMessages
                : state.coderCliMessages
          const setCliBusy = (val: boolean) => {
            if (!lane) setState(isOrch ? "orchestratorCliBusy" : "coderCliBusy", val)
          }
          const appendCliMessages = (items: BatonCliMessage[]) => {
            const next = [...getCliMessages(), ...items]
            if (lane) return void (state.pairRun && setState("pairRun", "lanes", laneIndex, "cliMessages", next))
            setState(isOrch ? "orchestratorCliMessages" : "coderCliMessages", next)
          }
          const patchCliMessage = (idx: number, patch: Partial<BatonCliMessage>) => {
            if (lane) return void (state.pairRun && setState("pairRun", "lanes", laneIndex, "cliMessages", idx, patch))
            setState(isOrch ? "orchestratorCliMessages" : "coderCliMessages", idx, patch)
          }
          // The readout has room for one coder. With two, it follows the first.
          const setRoleStats = (patch: Partial<BatonLiveStats["coder"]>) => {
            if (lane !== "b") setStats(input.role, patch)
          }

          const userMsg: BatonCliMessage = {
            id: `cli-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: "user",
            text: input.text,
            timestamp: Date.now(),
          }
          const assistantID = `cli-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          const assistantMsg: BatonCliMessage = {
            id: assistantID,
            role: "assistant",
            text: "",
            streaming: true,
            timestamp: Date.now(),
          }
          const startedAt = Date.now()
          let firstTokenAt: number | undefined
          let firstChars = 0
          let lastSampleAt = 0
          setCliBusy(true)
          appendCliMessages([userMsg, assistantMsg])
          try {
            const execResult = await runCliHarnessExec({
              harness: cliHarness,
              role: input.role,
              cwd: input.directory ?? workingDirectory(),
              prompt: input.text,
              signal: input.signal,
              onChunk: (accumulated) => {
                const now = Date.now()
                if (!firstTokenAt && accumulated.length > 0) {
                  firstTokenAt = now
                  firstChars = accumulated.length
                  setRoleStats({ ttftMs: Math.max(1, firstTokenAt - startedAt) })
                }
                if (firstTokenAt) {
                  const estTokens = Math.max(1, Math.round(accumulated.length / 4))
                  const liveTps = measureStreamTps({
                    chars: accumulated.length,
                    firstChars,
                    streamMs: now - firstTokenAt,
                  })
                  setRoleStats({ evalTps: liveTps })
                  setRoleStats({ outputTokens: estTokens })
                  setRoleStats({ updatedAt: now })
                  if (liveTps && now - lastSampleAt >= 700) {
                    lastSampleAt = now
                    pushTpsSample(input.role, liveTps)
                  }
                }
                const idx = getCliMessages().findIndex((m) => m.id === assistantID)
                if (idx >= 0) {
                  patchCliMessage(idx, { text: accumulated })
                }
              },
            })
            const endedAt = Date.now()
            const reply = execResult.text
            const outTokens = execResult.outputTokens ?? Math.max(1, Math.round(reply.length / 4))
            const inTokens = execResult.inputTokens ?? Math.max(1, Math.round(input.text.length / 4))
            const reasoningTokens = execResult.reasoningTokens ?? 0
            const ttftMs = execResult.ttftMs ?? (firstTokenAt ? Math.max(1, firstTokenAt - startedAt) : undefined)
            const totalDurationMs = execResult.durationMs ?? Math.max(1, endedAt - startedAt)
            const streamTps = firstTokenAt
              ? measureStreamTps({ chars: reply.length, firstChars, streamMs: endedAt - firstTokenAt })
              : undefined
            // Trust the CLI's own timings when it reports them; otherwise only a streamed reply has a speed.
            const reportedMs =
              execResult.outputTokens && execResult.ttftMs && execResult.durationMs
                ? execResult.durationMs - execResult.ttftMs
                : 0
            const evalTps = reportedMs > 0 ? (outTokens * 1000) / reportedMs : streamTps
            const prefillTps = evalTps && ttftMs && inTokens > 0 ? (inTokens * 1000) / ttftMs : undefined
            setRoleStats({
              evalTps,
              prefillTps,
              ttftMs,
              promptTokens: inTokens,
              outputTokens: outTokens,
              reasoningTokens,
              durationMs: totalDurationMs,
              updatedAt: endedAt,
            })
            if (evalTps) pushTpsSample(input.role, evalTps)
            setStats("sessionTotals", {
              turns: stats.sessionTotals.turns + 1,
              inputTokens: stats.sessionTotals.inputTokens + inTokens,
              outputTokens: stats.sessionTotals.outputTokens + outTokens,
              reasoningTokens: stats.sessionTotals.reasoningTokens + reasoningTokens,
              cacheReadTokens: stats.sessionTotals.cacheReadTokens,
              cacheWriteTokens: stats.sessionTotals.cacheWriteTokens,
              costUsd: stats.sessionTotals.costUsd + (execResult.costUsd ?? 0),
            })
            recordRequest({
              timestamp: endedAt,
              role: input.role,
              modelLabel: `${input.model.providerID}/${input.model.modelID}`,
              ttftMs,
              durationMs: totalDurationMs,
              promptTokens: inTokens,
              outputTokens: outTokens,
              reasoningTokens,
              evalTps,
              prefillTps,
            })
            const idx = getCliMessages().findIndex((m) => m.id === assistantID)
            if (idx >= 0) {
              patchCliMessage(idx, {
                text: reply,
                streaming: false,
              })
            }
            return reply
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            const idx = getCliMessages().findIndex((m) => m.id === assistantID)
            if (idx >= 0) {
              patchCliMessage(idx, {
                streaming: false,
                error: message,
              })
            }
            throw error
          } finally {
            setCliBusy(false)
          }
        }

        sessionTabs.retain("baton", activeBatonSessionIDs(input.sessionID))
        const beforeCount = data.session.message.list(input.sessionID).length
        const completion = waitForExecution(input.sessionID, input.signal)
        await data.session.prompt({
          sessionID: input.sessionID,
          text: input.text,
          prepare: async () => {
            await client.api.session.switchModel({
              sessionID: input.sessionID,
              model: { providerID: input.model.providerID, id: input.model.modelID },
            })
          },
        })
        await completion
        await data.session.message.sync(input.sessionID).catch(() => {})
        return extractAssistantText(data.session.message.list(input.sessionID), beforeCount)
      },

      async captureDiff() {
        return captureWorkingDiff(workingDirectory())
      },

      async runTests(command, signal) {
        return runTestCommand(workingDirectory(), command, signal)
      },

      async describeRepo() {
        const dir = workingDirectory()
        const statusProc = Bun.spawn(["git", "status", "--short"], { cwd: dir, stdout: "pipe", stderr: "pipe" })
        const lsProc = Bun.spawn(["git", "ls-files"], { cwd: dir, stdout: "pipe", stderr: "pipe" })
        const [statusOut, files] = await Promise.all([
          new Response(statusProc.stdout).text(),
          new Response(lsProc.stdout).text(),
        ])
        const filePreview = files.split(/\r?\n/).filter(Boolean).slice(0, 80).join("\n")
        return [
          `Working directory: ${dir}`,
          `Git status:\n${statusOut.trim() || "(clean working tree)"}`,
          filePreview ? `Tracked files (first 80):\n${filePreview}` : "",
        ]
          .filter(Boolean)
          .join("\n\n")
      },

      async abortSession(sessionID) {
        if (sessionID.startsWith("cli:")) return
        await client.api.session.interrupt({ sessionID }).catch(() => {})
      },
    } satisfies HandoffDriver

    function createPairDriver(): PairDriver {
      const open = { root: "", folder: "", copies: {} as Partial<Record<LaneID, ProjectCopy>> }
      const copyFor = (lane: LaneID) => {
        const copy = open.copies[lane]
        if (!copy) throw new Error("The coder's copy of the project is missing.")
        return copy
      }
      const laneIndex = (lane: LaneID) => (lane === "b" ? 1 : 0)
      return {
        async open() {
          const made = await makeCopies(workingDirectory(), paths.state, ["a", "b"])
          open.root = made.root
          open.folder = made.folder
          open.copies = { a: made.copies[0], b: made.copies[1] }
        },
        async code({ lane, model, text, signal }) {
          const copy = copyFor(lane)
          const sessionID = await createLaneSession(lane, model, copy.directory)
          if (signal.aborted) throw new Error("Aborted")
          const stop = () => void driver.abortSession(sessionID)
          signal.addEventListener("abort", stop, { once: true })
          const poll = setInterval(() => {
            void captureWorkingDiff(copy.directory, copy.base).then(
              ({ stats }) => state.pairRun?.active && setState("pairRun", "lanes", laneIndex(lane), "stats", stats),
              () => {},
            )
          }, 5_000)
          try {
            await driver.promptAndWait({
              role: "coder",
              sessionID,
              model,
              text,
              signal,
              lane,
              directory: copy.directory,
            })
          } finally {
            clearInterval(poll)
            signal.removeEventListener("abort", stop)
          }
        },
        diff: (lane) => captureWorkingDiff(copyFor(lane).directory, copyFor(lane).base),
        check: (lane, command, signal) => runTestCommand(copyFor(lane).directory, command, signal),
        async land(lanes) {
          // What lands now hasn't been reviewed yet, so the marks from the last question don't cover it.
          tracking.reviewed = undefined
          // The coders worked in copies, so anything that changed here until now is the user's.
          tracking.before = await markFiles(workingDirectory()).catch(() => undefined)
          if (projectRun.abort) await rememberProject({ baseline: tracking.before })
          return landCopies(open.root, lanes.map(copyFor))
        },
        async close(options) {
          const folder = open.folder
          open.copies = {}
          open.folder = ""
          if (!folder) return undefined
          if (!options?.keep) return void (await removeCopies(folder))
          // Under another name, so the next job doesn't clear it away.
          const kept = `${folder}-kept-${Date.now()}`
          await rename(folder, kept)
          return kept
        },
      }
    }

    async function createLaneSession(lane: LaneID, model: ModelSelection, directory: string): Promise<string> {
      const index = lane === "b" ? 1 : 0
      if (isCliHarnessModel(model)) return `cli:${model.modelID}`
      const agents = data.location.agent.list(location.ref) ?? []
      const created = data.session.create({
        title: `Baton · Coder ${lane.toUpperCase()}`,
        location: { directory },
        agent: agents.find((agent) => agent.id === "build")?.id ?? agents[0]?.id,
        model: { providerID: model.providerID, id: model.modelID },
      })
      setState("pairRun", "lanes", index, "sessionID", created.id)
      sessionTabs.retain("baton", activeBatonSessionIDs(created.id))
      await created.request
      return created.id
    }

    const controller = new BatonHandoffController(
      { ...driver, pair: createPairDriver() },
      {
        get: () => state,
        update: (patch) => {
          for (const [key, value] of Object.entries(patch)) {
            setState(key as keyof BatonSharedState, value as never)
          }
        },
      },
    )

    // Refresh initial working tree diff on startup.
    void controller.refreshDiff().catch(() => {})

    function setOrchestratorModel(model: ModelSelection) {
      const prev = state.orchestratorModel
      const switchingHarness =
        isCliHarnessModel(prev) !== isCliHarnessModel(model) ||
        (isCliHarnessModel(model) && prev?.modelID !== model.modelID)
      if (switchingHarness) {
        setState("orchestratorSessionID", null)
      }
      setState("orchestratorModel", model)
      pulseTransition("model", `Orchestrator -> ${model.providerID}/${model.modelID}`, "to-orch", 2200)
      void updatePersisted((draft) => {
        draft.orchestratorModel = model
      }).catch(() => {})
    }

    function setCoderModel(model: ModelSelection) {
      const prev = state.coderModel
      const switchingHarness =
        isCliHarnessModel(prev) !== isCliHarnessModel(model) ||
        (isCliHarnessModel(model) && prev?.modelID !== model.modelID)
      if (switchingHarness) {
        setState("coderSessionID", null)
      }
      setState("coderModel", model)
      pulseTransition("model", `Coder -> ${model.providerID}/${model.modelID}`, "to-coder", 2200)
      void updatePersisted((draft) => {
        draft.coderModel = model
      }).catch(() => {})
    }

    function setTestCommand(command: string) {
      const trimmed = command.trim()
      setState("testStatus", "command", trimmed)
      void updatePersisted((draft) => {
        draft.testCommand = trimmed
      }).catch(() => {})
    }

    function setMaxRounds(rounds: number) {
      const clamped = Math.max(1, Math.min(8, Math.round(rounds)))
      setState("maxRounds", clamped)
      void updatePersisted((draft) => {
        draft.maxRounds = clamped
      }).catch(() => {})
    }

    function syncProviderCatalog() {
      data.location.provider.invalidate(location.ref)
      return Promise.all([
        data.location.model.sync(location.ref).catch(() => {}),
        data.location.provider.sync(location.ref).catch(() => {}),
      ])
    }

    // What the second coder is being picked for.
    const pairChoice: { mode: PairMode } = { mode: state.pair?.mode ?? "compare" }

    function setPair(pair: BatonPair | undefined) {
      setState({ pair })
      void updatePersisted((draft) => {
        draft.pair = pair ?? null
      }).catch(() => {})
    }

    function selectModelForRole(role: MachineRole, model: ModelSelection) {
      if (role === "second") {
        setPair({ mode: pairChoice.mode, model })
        return
      }
      if (role === "orchestrator") {
        setOrchestratorModel(model)
        return
      }
      setCoderModel(model)
    }

    async function addCustomMachine(input: { name?: string; baseURL: string; apiKey?: string }): Promise<{
      ok: boolean
      machine?: BatonMachine
      message: string
    }> {
      const normalized = normalizeOpenAiBaseUrl(input.baseURL)
      if (!normalized || !URL.canParse(normalized)) {
        const msg = "Enter a valid host:port or http(s) URL (for example strix1:8080 or http://100.120.153.82:11434)"
        toast.show({ variant: "warning", message: msg })
        return { ok: false, message: msg }
      }
      if (isInsecureRemoteHttpUrl(normalized)) {
        toast.show({
          variant: "warning",
          message: "Using unencrypted http:// to a public host. Prefer https:// or Tailscale.",
        })
      }
      const parsedUrl = new URL(normalized)
      const name = input.name?.trim() || parsedUrl.hostname
      const id = slugifyMachineId(`custom-${name}-${parsedUrl.port || "80"}`)
      const providerID = `baton-${id}`
      const probed = await probeMachineEndpoints(parsedUrl.hostname, { customBaseURL: normalized })
      const exactEndpoint = probed.find((ep) => ep.url === normalized) ?? probed[0]
      const models = exactEndpoint?.models ?? []

      try {
        upsertOpenCodeRemoteProvider({
          providerID,
          name: `${name} (${parsedUrl.hostname})`,
          baseURL: normalized,
          models,
          apiKey: input.apiKey,
        })
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        toast.error(error)
        return { ok: false, message: msg }
      }
      setConfiguredProviders(readConfiguredLocalProviders())
      void syncProviderCatalog()

      const entry: SavedRemoteMachine = {
        id,
        name,
        baseURL: normalized,
        providerID,
        defaultModel: models[0],
      }
      setCustomMachines((prev) => {
        const next = [...prev.filter((item) => item.id !== id && item.baseURL !== normalized), entry]
        void updatePersisted((draft) => {
          draft.customMachines = next
        }).catch(() => {})
        return next
      })
      setProbedEndpoints((prev) => {
        const next = new Map(prev)
        next.set(id, probed)
        return next
      })
      const created = machines().find((m) => m.id === id)
      return {
        ok: true,
        machine: created,
        message: `Saved ${name} (${normalized})`,
      }
    }

    function removeCustomMachine(id: string) {
      setCustomMachines((prev) => {
        const next = prev.filter((item) => item.id !== id)
        void updatePersisted((draft) => {
          draft.customMachines = next
          if (draft.activeMachineId === id) draft.activeMachineId = null
        }).catch(() => {})
        return next
      })
      if (activeMachineId() === id) setActiveMachineId(null)
    }

    async function switchMachine(
      target: BatonMachine | string,
      options?: { role?: MachineRole; modelID?: string },
    ): Promise<{ ok: boolean; message: string }> {
      const role = options?.role ?? "coder"
      let machine = typeof target === "string" ? matchMachineQuery(machines(), target) : target

      if (!machine && typeof target === "string") {
        const looksLikeEndpoint = target.includes(":") || target.includes("://") || target.includes(".")
        if (looksLikeEndpoint) {
          const added = await addCustomMachine({ baseURL: target })
          if (!added.ok || !added.machine) return { ok: false, message: added.message }
          machine = added.machine
        }
      }

      if (!machine) {
        const msg = `No machine found matching "${String(target)}"`
        toast.show({ variant: "warning", message: msg })
        return { ok: false, message: msg }
      }

      if (role !== "second") {
        setActiveMachineId(machine.id)
        void updatePersisted((draft) => {
          draft.activeMachineId = machine.id
        }).catch(() => {})
      }

      let endpoints = machine.endpoints
      const isClusterProvider = machine.sources.includes("lab-router") && machine.providerID === "lab"
      if (endpoints.length === 0 && !isClusterProvider && machine.online) {
        endpoints = await probeMachine(machine)
      }

      const bestDirect =
        endpoints.find((ep) => ep.reachable && ep.models.length > 0) ?? endpoints.find((ep) => ep.reachable)

      let providerID = machine.providerID
      let modelID = options?.modelID

      if (isClusterProvider) {
        const current = (
          role === "orchestrator" ? state.orchestratorModel : role === "second" ? state.pair?.model : state.coderModel
        )?.modelID
        providerID = labHostProviderID(machine.name)
        modelID = modelForMachine(machine, modelID, current)
        upsertOpenCodeRemoteProvider({
          providerID,
          name: `${machine.name} (lab-router)`,
          baseURL: configuredProviders().find((item) => item.id === "lab")?.baseURL ?? machine.baseURL ?? "",
          models: modelID ? [...machine.models, modelID] : machine.models,
          labHost: machine.name,
        })
        setConfiguredProviders(readConfiguredLocalProviders())
        // The server notices the edited config a moment later; wait for the box's models before using them.
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await syncProviderCatalog()
          if (availableModels().some((item) => item.providerID === providerID && item.id === modelID)) break
          await new Promise((resolve) => setTimeout(resolve, 250))
        }
      } else if (!providerID && bestDirect) {
        providerID = `baton-${machine.id}`
        upsertOpenCodeRemoteProvider({
          providerID,
          name: `${machine.name} (${bestDirect.engine})`,
          baseURL: bestDirect.url,
          models: bestDirect.models,
        })
        setConfiguredProviders(readConfiguredLocalProviders())
        await syncProviderCatalog()
        modelID = modelID ?? bestDirect.models[0]
      } else if (providerID) {
        const existingCfg = configuredProviders().find((item) => item.id === providerID)
        if (!existingCfg && (bestDirect?.url || machine.baseURL)) {
          upsertOpenCodeRemoteProvider({
            providerID,
            name: machine.name,
            baseURL: bestDirect?.url ?? machine.baseURL ?? "",
            models: bestDirect?.models ?? machine.models,
          })
          setConfiguredProviders(readConfiguredLocalProviders())
          await syncProviderCatalog()
        }
        modelID =
          modelID ??
          machine.models[0] ??
          bestDirect?.models[0] ??
          availableModels().find((item) => item.providerID === providerID && item.status !== "deprecated")?.id
      }

      void refreshTelemetry()

      if (providerID && modelID) {
        selectModelForRole(role, { providerID, modelID })
        pulseTransition(
          "model",
          `Host -> ${machine.name} (${modelID})`,
          role === "orchestrator" ? "to-orch" : "to-coder",
          2400,
        )
        const who = role === "orchestrator" ? "Orchestrator" : role === "second" ? "Second coder" : "Coder"
        const msg = `Switched ${who} to ${machine.name} (${providerID}/${modelID})`
        toast.show({ variant: "success", message: msg })
        return { ok: true, message: msg }
      }

      pulseTransition("model", `Pinned -> ${machine.name}`, "pulse", 2200)
      const msg = machine.online
        ? `Pinned ${machine.name} (${machine.address}) — no open LLM server responded on ports 11434/8080/8000/1234/18150. Run /machines ${machine.name}:<port> for a custom port.`
        : `${machine.name} appears offline on Tailscale`
      toast.show({ variant: "warning", message: msg })
      return { ok: false, message: msg }
    }

    function openModelPicker(role: MachineRole) {
      dialog.replace(() => (
        <DialogBatonModel
          role={role}
          current={
            role === "orchestrator"
              ? state.orchestratorModel
              : role === "second"
                ? (state.pair?.model ?? null)
                : state.coderModel
          }
          onOpenMachines={(): void => {
            dialog.replace(() => <DialogBatonMachines baton={api} role={role} />)
          }}
          onSelect={(model) => {
            selectModelForRole(role, model)
            toast.show({
              variant: "success",
              message: `${role === "orchestrator" ? "Orchestrator" : role === "second" ? "Second coder" : "Coder"} set to ${model.providerID}/${model.modelID}`,
            })
          }}
        />
      ))
    }

    function rememberUnsaved(files: FileMarks) {
      const directory = workingDirectory()
      tracking.files = files
      return updatePersisted((draft) => {
        draft.unsaved = { directory, files }
      }).catch(() => {})
    }

    function rememberProject(patch: Partial<PersistedProject>) {
      const directory = workingDirectory()
      return updatePersisted((draft) => {
        const saved = draft.projects?.[directory]
        if (saved) draft.projects = { ...draft.projects, [directory]: { ...saved, ...patch } }
      }).catch(() => {})
    }

    /** Run the coder and note which files changed, so an approval can commit those files and no others. */
    async function trackWork(work: () => Promise<unknown>) {
      if (tracking.active) return void (await work())
      tracking.active = true
      const directory = workingDirectory()
      await tracking.saving
      tracking.before = tracking.baseline ?? (await markFiles(directory).catch(() => undefined))
      tracking.baseline = undefined
      tracking.reviewed = undefined
      if (projectRun.abort) await rememberProject({ baseline: tracking.before })
      try {
        await work()
      } finally {
        // When Baton closes mid-project, the saved baseline has to survive so the next window can finish this step.
        if (!(projectRun.closing && projectRun.abort)) {
          const after = tracking.reviewed ?? (await markFiles(directory).catch(() => undefined))
          const before = tracking.before
          await rememberUnsaved(before && after ? trackChanges(tracking.files, before, after) : {})
          if (projectRun.abort) await rememberProject({ baseline: undefined })
        }
        tracking.active = false
      }
    }

    type SaveOptions = { includeMixed?: boolean; subject?: string }

    function saveApproved(options: SaveOptions = {}): Promise<ProjectSave> {
      const saved = tracking.saving.then(() => commitApproved(options))
      tracking.saving = saved.then(
        () => {},
        () => {},
      )
      return saved
    }

    async function commitApproved(options: SaveOptions): Promise<ProjectSave> {
      if (config.data.baton?.autosave === false) {
        setState("saveNote", "Not committed: saving is off in /settings.")
        return { ok: true }
      }
      const summary = options.subject || state.feedbackHistory.at(-1)?.summary || state.goal || "Baton changes"
      const goal = options.subject ? (state.project?.goal ?? state.goal) : state.goal
      const reviewer = state.orchestratorModel
      const result = await saveApprovedWork(
        workingDirectory(),
        tracking.files,
        {
          subject: summary.length > 72 ? `${summary.slice(0, 71).trimEnd()}…` : summary,
          body: [
            ...(goal ? [`Goal: ${goal}`] : []),
            `Saved by Baton${reviewer ? `. Reviewed by ${reviewer.providerID}/${reviewer.modelID}.` : "."}`,
          ].join("\n\n"),
        },
        options,
      ).catch((error) => ({ reason: error instanceof Error ? error.message : String(error) }))
      setState("saveNote", describeSave(result))
      if ("commit" in result) await rememberUnsaved({})
      await controller.refreshDiff().catch(() => {})
      if ("commit" in result) return { ok: true, commit: result.commit }
      return "nothing" in result ? { ok: true } : { ok: false, reason: `${result.reason}.` }
    }

    async function setAside(name: string): Promise<SetAsideResult> {
      await tracking.saving
      const result = await setAsideWork(workingDirectory(), tracking.files, name).catch((error) => ({
        reason: error instanceof Error ? error.message : String(error),
      }))
      if ("reason" in result) return { ok: false, reason: `${result.reason}.` }
      await rememberUnsaved({})
      await controller.refreshDiff().catch(() => {})
      return { ok: true, where: "ref" in result ? result.ref : undefined }
    }

    /** Why this folder can't be left to work alone, or undefined when it can. */
    async function cannotKeepGoing(): Promise<string | undefined> {
      if (!state.testStatus.command.trim())
        return "Set a check first with /test <command>. Without one, nothing would catch a broken build while you're away."
      if (config.data.baton?.approval === "ask")
        return "Baton is set to ask you before saving. Change that in /settings first."
      if (config.data.baton?.autosave === false) return "Saving is off. Turn it on in /settings first."
      if (!(await markFiles(workingDirectory()).catch(() => undefined)))
        return "This folder must be a git project, so each step can be saved and undone."
      return undefined
    }

    const [keepGoing, setKeepGoing] = createSignal(savedProject?.project.keepGoing as KeepGoing | undefined)
    /** Chosen while nothing was running. It applies to the next goal. */
    const [nextKeepGoing, setNextKeepGoing] = createSignal<KeepGoing | undefined>()

    const projectRun = {
      abort: undefined as AbortController | undefined,
      /** Baton is closing: leave the project marked as running, so it resumes next time. */
      closing: false,
      /** Covers the moment between planning a project and starting it. */
      handoff: false,
      get keepGoing() {
        return keepGoing()
      },
      set keepGoing(value: KeepGoing | undefined) {
        setKeepGoing(value)
      },
    }

    /** An idle Mac would go to sleep and stop the work. */
    function stayAwake(): () => void {
      if (process.platform !== "darwin") return () => {}
      try {
        const proc = Bun.spawn(["/usr/bin/caffeinate", "-i", "-w", String(process.pid)], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        })
        return () => proc.kill()
      } catch {
        return () => {}
      }
    }

    /** True while another Baton window works on this folder's project. Two coders in one folder would clash. */
    function runsInOtherWindow() {
      const saved = persisted.projects?.[workingDirectory()]
      return saved?.project.status === "running" && saved.pid !== process.pid && isAlive(saved.pid)
    }

    function isRunning() {
      return controller.isRunning() || projectRun.handoff || projectRun.abort !== undefined
    }

    /** Works out what to run from the saved project, which another window may have moved on. */
    type NextProject = (saved: BatonProject | undefined) => BatonProject | undefined

    /** Take the project for this window, unless another window is already working on it. */
    async function claimProject(next: NextProject) {
      const directory = workingDirectory()
      const claim: { project?: BatonProject; saved?: BatonProject; busy: boolean } = { busy: false }
      await updatePersisted((draft) => {
        const saved = draft.projects?.[directory]
        if (saved?.project.status === "running" && saved.pid !== process.pid && isAlive(saved.pid)) {
          claim.busy = true
          return
        }
        claim.saved = saved?.project
        const project = next(saved?.project)
        if (!project) return
        claim.project = project
        const others = Object.entries(draft.projects ?? {}).filter(([, item]) => item.project.status !== "finished")
        draft.projects = {
          ...Object.fromEntries(others),
          [directory]: { project, pid: process.pid, baseline: saved?.baseline },
        }
      })
      return claim
    }

    function createProjectDriver(signal: AbortSignal): ProjectDriver {
      const retry = <T,>(work: () => Promise<T>) =>
        withRetry(work, {
          signal,
          persist: () => {
            const keepGoing = projectRun.keepGoing
            return keepGoing !== undefined && (keepGoing.until === undefined || Date.now() < keepGoing.until)
          },
          onWait: (notice) =>
            setState(
              "waiting",
              notice &&
                `No answer: ${notice.error.split("\n")[0]!.slice(0, 100)}. Trying again in ${formatWallTime(notice.waitMs)} (${notice.of ? `${notice.attempt} of ${notice.of}` : `try ${notice.attempt}`}).`,
            ),
        })
      return {
        async build(input) {
          const result: { outcome: HandoffOutcome } = { outcome: { kind: "aborted" } }
          await trackWork(async () => {
            const outcome = await controller.runHandoff(input.goal, {
              milestone: { feedback: input.feedback, maxRounds: input.maxRounds, onRound: input.onRound },
              signal: input.signal,
              retry,
            })
            if (outcome.kind !== "project") result.outcome = outcome
          })
          return result.outcome
        },
        save: (milestone, summary) => saveApproved({ subject: `${milestone.id}: ${summary}` }),
        async audit(project, auditSignal) {
          const result: { audit: Awaited<ReturnType<ProjectDriver["audit"]>> } = { audit: undefined }
          // Checks can write files, such as screenshots, and those are Baton's too.
          await trackWork(async () => {
            result.audit = await controller.auditProject(project, { signal: auditSignal, retry })
          })
          return result.audit
        },
        async improve(project, improveSignal) {
          const result: { ideas: Awaited<ReturnType<ProjectDriver["improve"]>> } = { ideas: undefined }
          await trackWork(async () => {
            result.ideas = await controller.improveProject(project, { signal: improveSignal, retry })
          })
          return result.ideas
        },
        setAside: (milestone) => setAside(`${milestone.id} ${milestone.title}`),
        update(project) {
          if (projectRun.closing) return
          setState({ project })
          void rememberProject({ project })
        },
      }
    }

    async function startProject(next: NextProject) {
      if (projectRun.abort) return
      const abort = new AbortController()
      projectRun.abort = abort
      interrupted = false
      try {
        const claim = await claimProject(next)
        if (claim.busy) {
          toast.show({ variant: "warning", message: "Another Baton window is working on this project." })
          return
        }
        const project = claim.project
        if (!project) {
          setState("project", claim.saved)
          toast.show({ variant: "info", message: "Another Baton window has already moved this project on." })
          return
        }
        const maxRounds = config.data.baton?.project_rounds ?? DEFAULT_PROJECT_ROUNDS
        if (maxRounds === 0 && !projectRun.keepGoing) {
          const paused: BatonProject = {
            ...project,
            status: "paused",
            reason: "Keep going is off. Turn it on in /settings first.",
          }
          setState("project", paused)
          await rememberProject({ project: paused })
          return
        }
        setState({ project, waiting: undefined, saveNote: undefined, error: undefined })
        const result = await runProject(project, createProjectDriver(abort.signal), {
          maxRounds,
          askFirst: config.data.baton?.approval === "ask",
          signal: abort.signal,
          keepGoing: () => projectRun.keepGoing,
        }).finally(stayAwake())
        if (projectRun.closing) return
        if (result.status === "finished") projectRun.keepGoing = undefined
        // The final check saw these files too. They are what the check command wrote, such as screenshots.
        if (result.status === "finished" && Object.keys(tracking.files).length > 0) {
          if (config.data.baton?.approval === "ask")
            setState("saveNote", "The last check changed some files. /keep saves them.")
          else await saveApproved({ subject: "Final check" })
        }
        setState({
          phase: result.status === "finished" ? "done" : "awaiting_user",
          waiting: undefined,
          error: undefined,
        })
        if (abort.signal.aborted) return
        void attention
          .notify({
            title: result.status === "finished" ? "Project finished" : "Project paused",
            message:
              result.status === "finished"
                ? `${stats.projectFolder}: ${projectNote({ project: result }) ?? "done."}`
                : `${stats.projectFolder}: ${result.reason ?? "it needs you."}`,
          })
          .catch(() => {})
      } finally {
        projectRun.abort = undefined
      }
    }

    async function saveIfApproved() {
      if (state.phase === "done" && config.data.baton?.approval !== "ask") await saveApproved()
    }

    /** Continuing by hand after the time was up means finishing the goal, not stopping again at once. */
    function forgetPastDeadline() {
      const until = projectRun.keepGoing?.until
      if (until !== undefined && until <= Date.now()) projectRun.keepGoing = undefined
    }

    /** With keep going on, a single job that has ended becomes a project of its own. */
    async function carryOn(goal: string, outcome: HandoffOutcome | undefined) {
      if (!projectRun.keepGoing || !outcome || outcome.kind === "aborted" || outcome.kind === "stopped") return
      const title = goal.split("\n")[0]!.slice(0, 120)
      if (outcome.kind === "approved") return startProject(() => createProject(goal, []))
      await startProject(() => ({
        ...createProject(goal, [{ id: "M1", title, status: "pending" }]),
        feedback: outcome.feedback,
      }))
    }

    function resetWorkspace() {
      const directory = workingDirectory()
      projectRun.keepGoing = undefined
      projectRun.abort?.abort()
      const next = createInitialBatonState()
      setState({
        ...next,
        orchestratorModel: state.orchestratorModel,
        coderModel: state.coderModel,
        maxRounds: state.maxRounds,
        pair: state.pair,
        orchestratorCliMessages: [],
        orchestratorCliBusy: false,
        coderCliMessages: [],
        coderCliBusy: false,
        testStatus: {
          ...next.testStatus,
          command: state.testStatus.command,
        },
      })
      void updatePersisted((draft) => {
        draft.lastRun = null
        draft.projects = Object.fromEntries(Object.entries(draft.projects ?? {}).filter(([key]) => key !== directory))
      }).catch(() => {})
      void controller.refreshDiff().catch(() => {})
    }

    const api = {
      state,
      stats,
      transition,
      machines,
      activeMachine,
      tailscaleAvailable,
      machinesScanning,
      workingDirectory,
      isRunning,
      runsInOtherWindow,
      pulseTransition,
      refreshTelemetry,
      refreshMachines,
      probeMachine,
      switchMachine,
      addCustomMachine,
      removeCustomMachine,
      openMachinePicker(role: MachineRole = "coder"): void {
        dialog.replace(() => <DialogBatonMachines baton={api} role={role} />)
      },
      syncSkills: () => data.location.skill.sync(location.ref).catch(() => {}),
      setOrchestratorModel,
      setCoderModel,
      setTestCommand,
      setMaxRounds,
      /** `/compare` and `/share`: pick a second coder, change how the two work, or go back to one. */
      usePair(mode: PairMode, arg = "") {
        const choice = arg.trim().toLowerCase()
        if (["off", "none", "stop", "single"].includes(choice)) {
          setPair(undefined)
          toast.show({ variant: "info", message: "Back to one coder." })
          return
        }
        pairChoice.mode = mode
        if (!choice && state.pair && state.pair.mode !== mode) {
          setPair({ ...state.pair, mode })
          toast.show({
            variant: "success",
            message:
              mode === "compare"
                ? "Both coders get every job. The better one is kept."
                : "The two coders split each job.",
          })
          return
        }
        if (choice === "model" || choice === "models") return api.openModelPicker("second")
        if (choice) return void switchMachine(arg.trim(), { role: "second" })
        api.openMachinePicker("second")
      },
      finishPair() {
        if (controller.finishPair()) return
        toast.show({ variant: "info", message: "Neither coder has finished yet." })
      },
      openModelPicker,
      resetWorkspace,
      async runHandoff(goal: string, options: { keepGoing?: KeepGoing } = {}) {
        if (isRunning()) {
          toast.show({ variant: "warning", message: "Baton is already working. /abort stops it." })
          return
        }
        if (runsInOtherWindow()) {
          toast.show({ variant: "warning", message: "Another Baton window is working on this project." })
          return
        }
        projectRun.handoff = true
        // Keep going belongs to the project it was asked for, not to the next job.
        const chosen = nextKeepGoing()
        setNextKeepGoing(undefined)
        const late = chosen?.until !== undefined && chosen.until <= Date.now()
        projectRun.keepGoing = options.keepGoing ?? (late ? undefined : chosen)
        try {
          setState("saveNote", undefined)
          if (state.project?.status === "finished") setState("project", undefined)
          const result: { milestones?: BatonProject["milestones"]; outcome?: HandoffOutcome } = {}
          await trackWork(async () => {
            const outcome = await controller.runHandoff(goal, {
              offerMilestones: config.data.baton?.project_rounds !== 0,
            })
            if (outcome.kind === "project") result.milestones = outcome.milestones
            else result.outcome = outcome
          })
          if (result.milestones) await startProject(() => createProject(goal, result.milestones ?? []))
          else {
            await saveIfApproved()
            await carryOn(goal, result.outcome)
          }
        } catch (error) {
          toast.error(error)
        } finally {
          projectRun.handoff = false
        }
      },
      /** `/keep-going`: carry on by itself after the goal is met, until a time or until stopped. */
      async keepGoing(raw: string) {
        const request = parseKeepGoing(raw, Date.now())
        const say = (variant: "info" | "warning", message: string) => toast.show({ variant, message })
        if (request.kind === "error") return say("warning", KEEP_GOING_USAGE)
        if (runsInOtherWindow()) return say("warning", "Another Baton window is working on this project.")
        if (request.kind === "off") {
          setNextKeepGoing(undefined)
          projectRun.keepGoing = undefined
          if (state.project) {
            const project = { ...state.project, keepGoing: undefined }
            setState({ project })
            await rememberProject({ project })
          }
          return say("info", "Keep going is off. Baton stops when the goal is met.")
        }
        const problem = await cannotKeepGoing()
        if (problem) return say("warning", problem)
        if (isRunning() && request.goal) return say("warning", "Baton is already working. /abort stops it.")
        const goal = request.goal ?? state.project?.goal ?? state.goal
        if (!goal) return say("warning", KEEP_GOING_USAGE)

        setNextKeepGoing(undefined)
        const keepGoing: KeepGoing = { until: request.until }
        projectRun.keepGoing = keepGoing
        say("info", `Baton keeps going ${describeUntil(keepGoing)}. /abort stops it.`)
        if (isRunning()) {
          // A running project picks the setting up at its next step. A single job turns into a project when it ends.
          if (state.project && projectRun.abort) {
            const project = { ...state.project, keepGoing }
            setState({ project })
            await rememberProject({ project })
          }
          return
        }
        if (request.goal) return api.runHandoff(request.goal, { keepGoing })
        await startProject((saved) =>
          saved ? { ...continueProject(saved), keepGoing } : { ...createProject(goal, []), keepGoing },
        ).catch(toast.error)
      },
      /** How long the work in hand carries on by itself, or what was chosen for the next goal. */
      keepGoingSetting(): KeepGoing | undefined {
        return isRunning() || state.project?.status === "paused" ? keepGoing() : nextKeepGoing()
      },
      /** From the Keep Going list: set it for the goal about to be sent, not for the last one. */
      async keepGoingNext(raw: string) {
        const request = parseKeepGoing(raw, Date.now())
        if (request.kind !== "on") return
        const problem = await cannotKeepGoing()
        if (problem) return toast.show({ variant: "warning", message: problem })
        setNextKeepGoing({ until: request.until })
        toast.show({ variant: "info", message: `Your next goal keeps going ${describeUntil(request)}.` })
      },
      /** Carry on with a paused project. At startup, `interrupted` limits it to one that was cut off. */
      async continueProject(options: { interrupted?: boolean } = {}) {
        const project = state.project
        if (options.interrupted && !interrupted) return
        if (isRunning()) return
        if (!project || project.status === "finished") {
          toast.show({ variant: "info", message: "There is no paused project here." })
          return
        }
        // Load the coder's session first, or it would start a new one and lose what it was doing.
        if (state.coderSessionID && !state.coderSessionID.startsWith("cli:"))
          await data.session.sync(state.coderSessionID).catch(() => {})
        if (!options.interrupted) forgetPastDeadline()
        await startProject((saved) => {
          if (options.interrupted) return saved?.status === "running" ? saved : undefined
          return saved?.status === "paused" ? continueProject(saved) : undefined
        }).catch(toast.error)
      },
      async sendDirect(role: HandoffRole, text: string) {
        try {
          if (role === "orchestrator") return void (await controller.sendDirect(role, text))
          setState("saveNote", undefined)
          await trackWork(() => controller.sendDirect(role, text))
        } catch (error) {
          toast.error(error)
        }
      },
      async runReviewNow() {
        try {
          setState("saveNote", undefined)
          await trackWork(() => controller.runReviewNow())
          await saveIfApproved()
        } catch (error) {
          toast.error(error)
        }
      },
      async runTestsNow(command?: string) {
        if (command !== undefined) setTestCommand(command)
        try {
          await trackWork(() => controller.runTestsNow(command))
        } catch (error) {
          toast.error(error)
        }
      },
      async refreshDiff() {
        await controller.refreshDiff().catch(toast.error)
      },
      async revertDiff() {
        const result = await revertTrackedWorkingDiff(workingDirectory())
        await controller.refreshDiff().catch(() => {})
        if (result.reverted) {
          toast.show({ variant: "info", message: result.message })
          return true
        }
        toast.show({ variant: "warning", message: result.message })
        return false
      },
      async acceptReview() {
        if (isRunning()) return
        if (runsInOtherWindow()) {
          toast.show({ variant: "warning", message: "Another Baton window is working on this project." })
          return
        }
        const project = state.project
        const current = project?.status === "paused" ? currentMilestone(project) : undefined
        // Keeping work the reviewer has judged settles that milestone. Keeping half-done work only saves it.
        const judged = current?.status === "approved" || (current?.status === "building" && Boolean(project?.feedback))
        // A separate job done while the project was paused must not count as its milestone.
        const inProject = project && current && state.goal === milestoneGoal(project, current)
        const settles = inProject && judged
        setState("phase", "done")
        const saved = await saveApproved({
          includeMixed: true,
          subject: inProject ? `${current.id}: ${current.title}` : undefined,
        })
        if (!settles || !saved.ok) return
        forgetPastDeadline()
        await startProject((latest) =>
          latest && currentMilestone(latest)?.id === current.id ? continueProject(acceptMilestone(latest)) : undefined,
        ).catch(toast.error)
      },
      /** Stop working. Pass `closing` when Baton is quitting, so a project resumes next time. */
      async abort(options: { closing?: boolean } = {}) {
        const inProject = projectRun.abort !== undefined
        if (options.closing) projectRun.closing = true
        projectRun.abort?.abort()
        await controller.abort()
        if (options.closing) return
        toast.show({
          variant: "info",
          message: inProject ? "Project paused. /continue carries on." : "Baton handoff aborted",
        })
      },
    }

    return api
  },
})

export function useBatonOptional() {
  return useContext(BatonRawContext)
}

export type BatonContext = ReturnType<typeof useBaton>
