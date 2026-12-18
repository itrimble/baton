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

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

export function asBoolean(value: unknown): boolean | undefined {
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

export function selectActiveHost(snapshot: LabRouterSnapshot, modelID?: string, preferredHost?: string) {
  if (preferredHost) {
    const needle = preferredHost.trim().toLowerCase()
    const preferred = snapshot.hosts.find((host) => host.name.toLowerCase() === needle)
    if (preferred) {
      return {
        host: preferred,
        model: snapshot.models.find((m) => m.host === preferred.name),
      }
    }
  }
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

function parsePrometheusMetric(raw: string, names: string[]): number | undefined {
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const spaceIdx = trimmed.lastIndexOf(" ")
    if (spaceIdx <= 0) continue
    const metricPart = trimmed.slice(0, spaceIdx)
    const metricName = metricPart.split("{")[0]?.trim()
    if (!metricName || !names.includes(metricName)) continue
    const parsed = Number(trimmed.slice(spaceIdx + 1).trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function parseLlamaCppMetrics(raw: string): {
  tps?: number
  promptTps?: number
  kvUsedPct?: number
  activeCount: number
} {
  const tps = parsePrometheusMetric(raw, [
    "llamacpp:predicted_tokens_seconds",
    "llamacpp_predicted_tokens_seconds",
  ])
  const promptTps = parsePrometheusMetric(raw, [
    "llamacpp:prompt_tokens_seconds",
    "llamacpp_prompt_tokens_seconds",
  ])
  const kvRatio = parsePrometheusMetric(raw, [
    "llamacpp:kv_cache_usage_ratio",
    "llamacpp_kv_cache_usage_ratio",
  ])
  const active = parsePrometheusMetric(raw, [
    "llamacpp:requests_processing",
    "llamacpp_requests_processing",
  ])
  const kvUsedPct =
    kvRatio !== undefined ? Math.round(Math.min(1, Math.max(0, kvRatio)) * 100) : undefined
  return {
    tps: tps && tps > 0 ? tps : undefined,
    promptTps: promptTps && promptTps > 0 ? promptTps : undefined,
    kvUsedPct,
    activeCount: active !== undefined ? Math.max(0, Math.round(active)) : 0,
  }
}

export function parseOpenAiModels(json: unknown, hostName: string, engine: string): LabActiveModel[] {
  const root = asRecord(json)
  if (!root) return []
  const rawList = Array.isArray(root.data) ? root.data : Array.isArray(root.models) ? root.models : []
  const models: LabActiveModel[] = []
  for (const item of rawList) {
    const entry = asRecord(item)
    const id = asString(entry?.id) ?? asString(entry?.name)
    if (!id) continue
    const ctx = asNumber(entry?.max_model_len) ?? asNumber(entry?.context_length)
    models.push({
      id,
      host: hostName,
      ctx,
      engine,
      busy: false,
      quant: inferQuantization(id, engine),
    })
  }
  return models
}

export function parseOllamaPs(json: unknown, hostName = "ollama"): {
  host?: LabHostTelemetry
  models: LabActiveModel[]
} {
  const root = asRecord(json)
  if (!root || !Array.isArray(root.models)) return { models: [] }
  const models: LabActiveModel[] = []
  let vramUsedBytes = 0
  let totalSizeBytes = 0
  for (const item of root.models) {
    const entry = asRecord(item)
    const id = asString(entry?.name) ?? asString(entry?.model)
    if (!id) continue
    const details = asRecord(entry?.details)
    const quantLabel = asString(details?.quantization_level)
    const vram = asNumber(entry?.size_vram) ?? 0
    const size = asNumber(entry?.size) ?? vram
    vramUsedBytes += vram
    totalSizeBytes += size
    models.push({
      id,
      host: hostName,
      ctx: asNumber(entry?.context_length),
      engine: quantLabel ? `ollama-${quantLabel}` : "ollama",
      busy: true,
      quant: quantLabel ?? inferQuantization(id, "ollama"),
    })
  }
  const host: LabHostTelemetry = {
    name: hostName,
    online: true,
    mode: "ollama",
    dailyModel: models[0]?.id,
    activeCount: models.length,
    gttUsedBytes: vramUsedBytes > 0 ? vramUsedBytes : undefined,
    gttTotalBytes: totalSizeBytes > 0 ? totalSizeBytes : undefined,
    gttUsedPct: totalSizeBytes > 0 ? Math.round((vramUsedBytes / totalSizeBytes) * 100) : undefined,
  }
  return { host, models }
}

function fetchTextWithTimeout(url: string, timeoutMs: number): Promise<string | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal })
    .then(async (res) => (res.ok ? res.text() : undefined))
    .catch(() => undefined)
    .finally(() => clearTimeout(timer))
}

function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal })
    .then(async (res) => (res.ok ? res.json() : undefined))
    .catch(() => undefined)
    .finally(() => clearTimeout(timer))
}

function openAiBaseCandidates(): Array<{ base: string; name: string; engine: string }> {
  const list: Array<{ base: string; name: string; engine: string }> = [
    { base: "http://127.0.0.1:1234", name: "lmstudio", engine: "lm-studio" },
  ]
  const envBase = process.env.OPENAI_BASE_URL?.trim()
  if (envBase) {
    const clean = envBase.replace(/\/+$/, "").replace(/\/v1$/, "")
    if (!clean.includes(":8080") && !clean.includes(":1234") && !clean.includes(":11434")) {
      list.push({ base: clean, name: "openai-local", engine: "openai-compatible" })
    }
  }
  return list
}

export async function probeLocalEngines(timeoutMs = 900): Promise<LabRouterSnapshot> {
  const fetchedAt = Date.now()
  const hosts: LabHostTelemetry[] = []
  const models: LabActiveModel[] = []
  const detectedUrls: string[] = []

  const llamaPromise = Promise.all([
    fetchJsonWithTimeout("http://127.0.0.1:8080/v1/models", timeoutMs),
    fetchTextWithTimeout("http://127.0.0.1:8080/metrics", timeoutMs),
  ]).then(([modelsJson, metricsText]) => {
    const parsedModels = parseOpenAiModels(modelsJson, "llama.cpp", "llama.cpp")
    const metrics = metricsText ? parseLlamaCppMetrics(metricsText) : undefined
    if (parsedModels.length === 0 && !metrics) return
    detectedUrls.push("http://127.0.0.1:8080")
    for (const model of parsedModels) {
      models.push({
        id: model.id,
        host: model.host,
        ctx: model.ctx,
        engine: model.engine,
        busy: (metrics?.activeCount ?? 0) > 0,
        quant: model.quant,
      })
    }
    hosts.push({
      name: "llama.cpp",
      online: true,
      mode: "llama-server",
      dailyModel: parsedModels[0]?.id,
      tps: metrics?.tps,
      activeCount: metrics?.activeCount ?? 0,
      kvUsedPct: metrics?.kvUsedPct,
    })
  })

  const ollamaPromise = fetchJsonWithTimeout("http://127.0.0.1:11434/api/ps", timeoutMs).then((psJson) => {
    const parsed = parseOllamaPs(psJson, "ollama")
    if (!parsed.host) return
    detectedUrls.push("http://127.0.0.1:11434")
    hosts.push(parsed.host)
    models.push(...parsed.models)
  })

  const openAiPromises = openAiBaseCandidates().map((candidate) =>
    fetchJsonWithTimeout(`${candidate.base}/v1/models`, timeoutMs).then((json) => {
      const parsedModels = parseOpenAiModels(json, candidate.name, candidate.engine)
      if (parsedModels.length === 0) return
      detectedUrls.push(candidate.base)
      models.push(...parsedModels)
      hosts.push({
        name: candidate.name,
        online: true,
        mode: candidate.engine,
        dailyModel: parsedModels[0]?.id,
        activeCount: 0,
      })
    }),
  )

  await Promise.all([llamaPromise, ollamaPromise, ...openAiPromises])

  return {
    reachable: hosts.length > 0,
    url: detectedUrls[0] ?? "local-probe",
    fetchedAt,
    inFlightCount: hosts.reduce((acc, host) => acc + host.activeCount, 0),
    hosts,
    models,
  }
}
