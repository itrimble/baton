import os from "os"
import path from "path"
import type { ModelSelection } from "./types"

export type RoleLiveTiming = {
  evalTps?: number
  prefillTps?: number
  ttftMs?: number
  promptTokens?: number
  outputTokens?: number
  reasoningTokens?: number
  durationMs?: number
  modelLabel?: string
  quant?: string
  tpsHistory: number[]
  updatedAt?: number
}

export type LabHostTelemetry = {
  name: string
  online: boolean
  mode?: string
  dailyModel?: string
  tps?: number
  activeCount: number
  kvPoolTokens?: number
  kvFreeTokens?: number
  kvUsedTokens?: number
  kvUsedPct?: number
  gttTotalBytes?: number
  gttUsedBytes?: number
  gttUsedPct?: number
}

export type LabActiveModel = {
  id: string
  host: string
  ctx?: number
  engine?: string
  busy?: boolean
  quant?: string
}

export type LabRouterSnapshot = {
  reachable: boolean
  url: string
  fetchedAt: number
  inFlightCount: number
  hosts: LabHostTelemetry[]
  models: LabActiveModel[]
  error?: string
}

export type BatonLiveStats = {
  hostname: string
  projectFolder: string
  projectPath: string
  orchestrator: RoleLiveTiming
  coder: RoleLiveTiming
  labRouter: LabRouterSnapshot
  sessionTotals: {
    turns: number
    inputTokens: number
    outputTokens: number
    reasoningTokens: number
    costUsd: number
  }
}

export function defaultLabRouterHealthUrl() {
  return process.env.LAB_ROUTER_HEALTH_URL ?? "http://127.0.0.1:18150/health"
}

export function createInitialRoleTiming(): RoleLiveTiming {
  return { tpsHistory: [] }
}

export function createInitialLiveStats(workingDirectory: string): BatonLiveStats {
  const folder = path.basename(workingDirectory) || workingDirectory
  return {
    hostname: os.hostname().replace(/\.local$/, ""),
    projectFolder: folder,
    projectPath: workingDirectory,
    orchestrator: createInitialRoleTiming(),
    coder: createInitialRoleTiming(),
    labRouter: {
      reachable: false,
      url: defaultLabRouterHealthUrl(),
      fetchedAt: 0,
      inFlightCount: 0,
      hosts: [],
      models: [],
    },
    sessionTotals: {
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      costUsd: 0,
    },
  }
}

const QUANT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(MXFP4|FP4|NVFP4)\b/i, label: "FP4" },
  { pattern: /\b(FP8|FP8_E4M3|E4M3)\b/i, label: "FP8" },
  { pattern: /\b(BF16)\b/i, label: "BF16" },
  { pattern: /\b(FP16)\b/i, label: "FP16" },
  { pattern: /\b(IQ[1-4]_[A-Z]+|Q[2-8]_[0-9A-Za-z_]+)\b/i, label: "" },
  { pattern: /\b(4bit|4-bit)\b/i, label: "4bit" },
  { pattern: /\b(8bit|8-bit|INT8)\b/i, label: "8bit" },
  { pattern: /\b(3bit|3-bit|2bit|2-bit|6bit|6-bit)\b/i, label: "" },
]

export function inferQuantization(
  selection?: Pick<ModelSelection, "providerID" | "modelID"> | string,
  extraHint?: string,
): string | undefined {
  const raw =
    typeof selection === "string"
      ? `${selection} ${extraHint ?? ""}`
      : selection
        ? `${selection.providerID}/${selection.modelID} ${extraHint ?? ""}`
        : extraHint ?? ""
  if (!raw.trim()) return undefined

  for (const rule of QUANT_PATTERNS) {
    const match = raw.match(rule.pattern)
    if (!match) continue
    return rule.label || match[1]?.toUpperCase()
  }

  if (/(^|\/)(cli\/(claude|codex|mcode|gemini)|claude-agent|google-ai-plan|github-copilot|opencode-go)\b/i.test(raw)) {
    return "SUB"
  }
  if (/anthropic|openai|google|minimax/i.test(raw)) return "API"
  if (/qwen|coder|llama|deepseek|mistral|strix|halogen|nitro|lab\//i.test(raw)) {
    if (/\bmlx\b/i.test(raw)) return "MLX"
    return "GGUF"
  }
  return undefined
}

export function formatBytesGiB(bytes?: number) {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "--"
  const gib = bytes / (1024 * 1024 * 1024)
  if (gib >= 100) return `${Math.round(gib)}G`
  return `${gib.toFixed(1)}G`
}

export function formatTps(tps?: number) {
  if (tps === undefined || !Number.isFinite(tps) || tps <= 0) return "--"
  if (tps >= 100) return `${Math.round(tps)}`
  return tps.toFixed(1)
}

export function formatTtft(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return "--"
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

export function formatTokensCompact(count?: number) {
  if (count === undefined || !Number.isFinite(count) || count < 0) return "0"
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 10_000) return `${Math.round(count / 1000)}k`
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`
  return String(Math.round(count))
}

export function formatContextKi(tokens?: number) {
  if (tokens === undefined || !Number.isFinite(tokens) || tokens < 0) return "--"
  if (tokens === 0) return "0"
  if (tokens >= 1024 * 1024) return `${(tokens / (1024 * 1024)).toFixed(1)}M`
  if (tokens >= 10240) return `${Math.round(tokens / 1024)}k`
  if (tokens >= 1024) return `${(tokens / 1024).toFixed(1)}k`
  return String(Math.round(tokens))
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined
}

export function parseLabRouterHealth(payload: unknown, url = defaultLabRouterHealthUrl()): LabRouterSnapshot {
  const root = asRecord(payload)
  if (!root) {
    return {
      reachable: false,
      url,
      fetchedAt: Date.now(),
      inFlightCount: 0,
      hosts: [],
      models: [],
      error: "Invalid health payload",
    }
  }

  const fleet = asRecord(root.fleet)
  const fleetHosts = asRecord(fleet?.hosts) ?? {}
  const boxes = asRecord(root.boxes) ?? {}
  const hostNames = Array.from(new Set([...Object.keys(fleetHosts), ...Object.keys(boxes)]))

  const hosts: LabHostTelemetry[] = hostNames.map((name) => {
    const fHost = asRecord(fleetHosts[name])
    const box = asRecord(boxes[name])
    const daily = asRecord(box?.daily)

    const kvPoolTokens = asNumber(fHost?.kv_pool)
    const kvFreeTokens = asNumber(fHost?.kv_free)
    const kvUsedTokens =
      kvPoolTokens !== undefined && kvFreeTokens !== undefined
        ? Math.max(0, kvPoolTokens - kvFreeTokens)
        : undefined
    const kvUsedPct =
      kvPoolTokens && kvUsedTokens !== undefined
        ? Math.round((kvUsedTokens / kvPoolTokens) * 100)
        : undefined

    const gttTotalBytes = asNumber(box?.gtt_total)
    const gttUsedBytes = asNumber(box?.gtt_used)
    const gttUsedPct =
      gttTotalBytes && gttUsedBytes !== undefined
        ? Math.round((gttUsedBytes / gttTotalBytes) * 100)
        : undefined

    return {
      name,
      online: asBoolean(box?.online) ?? Boolean(fHost),
      mode: asString(box?.mode),
      dailyModel: asString(daily?.model),
      tps: asNumber(fHost?.tps),
      activeCount: asNumber(fHost?.active) ?? 0,
      kvPoolTokens,
      kvFreeTokens,
      kvUsedTokens,
      kvUsedPct,
      gttTotalBytes,
      gttUsedBytes,
      gttUsedPct,
    }
  })

  const rawModels = Array.isArray(root.models) ? root.models : []
  const models: LabActiveModel[] = rawModels
    .map((entry) => asRecord(entry))
    .filter((entry): entry is Record<string, unknown> => entry !== undefined)
    .map((entry) => {
      const id = asString(entry.id) ?? asString(entry.served_id) ?? "unknown"
      return {
        id,
        host: asString(entry.host) ?? "unknown",
        ctx: asNumber(entry.ctx),
        engine: asString(entry.engine),
        busy: asBoolean(entry.busy),
        quant: inferQuantization(id, asString(entry.engine)),
      }
    })

  const inFlight = Array.isArray(root.in_flight) ? root.in_flight.length : 0

  return {
    reachable: true,
    url,
    fetchedAt: Date.now(),
    inFlightCount: inFlight,
    hosts,
    models,
  }
}

export async function pollLabRouterHealth(url = defaultLabRouterHealthUrl(), timeoutMs = 1500): Promise<LabRouterSnapshot> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal })
    .then(async (res) => {
      if (!res.ok) {
        return {
          reachable: false,
          url,
          fetchedAt: Date.now(),
          inFlightCount: 0,
          hosts: [],
          models: [],
          error: `HTTP ${res.status}`,
        }
      }
      const json = await res.json()
      return parseLabRouterHealth(json, url)
    })
    .catch((err) => ({
      reachable: false,
      url,
      fetchedAt: Date.now(),
      inFlightCount: 0,
      hosts: [],
      models: [],
      error: err instanceof Error ? err.message : String(err),
    }))
    .finally(() => clearTimeout(timer))
}

export function selectActiveHost(snapshot: LabRouterSnapshot, modelID?: string) {
  if (modelID) {
    const matchedModel = snapshot.models.find(
      (model) => model.id === modelID || modelID.endsWith(`/${model.id}`) || model.id.includes(modelID),
    )
    if (matchedModel) {
      const host = snapshot.hosts.find((item) => item.name === matchedModel.host)
      if (host) return { host, model: matchedModel }
    }
  }
  const busyHost = snapshot.hosts.find((host) => host.activeCount > 0 && host.online)
  if (busyHost) return { host: busyHost, model: snapshot.models.find((m) => m.host === busyHost.name) }
  const firstOnline = snapshot.hosts.find((host) => host.online)
  if (firstOnline) return { host: firstOnline, model: snapshot.models.find((m) => m.host === firstOnline.name) }
  return { host: snapshot.hosts[0], model: snapshot.models[0] }
}
