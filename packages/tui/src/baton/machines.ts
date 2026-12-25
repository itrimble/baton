import fs from "fs"
import os from "os"
import path from "path"
import { Option, Schema } from "effect"
import {
  asBoolean,
  asRecord,
  asString,
  formatBytesGiB,
  labRouterApiUrl,
  parseOpenAiModels,
  type LabRouterSnapshot,
} from "./telemetry"

export type MachineSource = "self" | "lab-router" | "tailscale" | "local-provider" | "custom"

export type TailscalePeer = {
  id: string
  hostName: string
  dnsName: string
  ip: string
  os: string
  online: boolean
  isSelf: boolean
}

export type ProbedEndpoint = {
  url: string
  engine: string
  port: number
  models: string[]
  reachable: boolean
}

export type ConfiguredProviderInfo = {
  id: string
  name: string
  baseURL?: string
  models: string[]
  /** Set when every request from this provider asks lab-router for one box. */
  labHost?: string
}

export type SavedRemoteMachine = {
  id: string
  name: string
  baseURL: string
  providerID?: string
  defaultModel?: string
}

export type BatonMachine = {
  id: string
  name: string
  address: string
  dnsName?: string
  os?: string
  online: boolean
  isSelf?: boolean
  sources: MachineSource[]
  providerID?: string
  baseURL?: string
  models: string[]
  /** lab-router boxes only: the models loaded on this box now. */
  running?: string[]
  endpoints: ProbedEndpoint[]
  vramLabel?: string
  tps?: number
}

const TAILSCALE_BINARIES = [
  "/usr/local/bin/tailscale",
  "/opt/homebrew/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
]

const PROBE_TARGETS: ReadonlyArray<{ port: number; engine: string; kind: "ollama" | "openai" }> = [
  { port: 18150, engine: "lab-router", kind: "openai" },
  { port: 11434, engine: "ollama", kind: "ollama" },
  { port: 11435, engine: "ollama", kind: "openai" },
  { port: 8080, engine: "llama.cpp", kind: "openai" },
  { port: 8000, engine: "omlx", kind: "openai" },
  { port: 8001, engine: "tensorfold", kind: "openai" },
  { port: 8002, engine: "vllm", kind: "openai" },
  { port: 8003, engine: "strata", kind: "openai" },
  { port: 1234, engine: "lm-studio", kind: "openai" },
]

const NON_COMPUTE_OS = new Set(["ios", "android"])

const decodeJsonText = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

function parseJsonSafe(raw: string): unknown {
  const decoded = decodeJsonText(raw)
  return Option.isSome(decoded) ? decoded.value : undefined
}

function normalizeHostKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/\.local$/, "")
    .split(".")[0] ?? ""
}

function uniqueStrings(items: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const trimmed = item?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function hostFromUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl || !URL.canParse(rawUrl)) return undefined
  return new URL(rawUrl).hostname.toLowerCase()
}

function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "0.0.0.0"
}

export function isPrivateOrTailscaleHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "")
  if (!host) return false
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.startsWith("127.") ||
    host.endsWith(".localhost")
  ) {
    return true
  }
  if (host.includes(":")) {
    return host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    const c = Number(ipv4[3])
    const d = Number(ipv4[4])
    if (a > 255 || b > 255 || c > 255 || d > 255) return false
    if (a === 10 || a === 127) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 169 && b === 254) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return false
  }
  if (!host.includes(".")) return true
  if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".ts.net") || host.endsWith(".internal")) {
    return true
  }
  return false
}

export function isInsecureRemoteHttpUrl(baseURL: string): boolean {
  if (!URL.canParse(baseURL)) return false
  const parsed = new URL(baseURL)
  return parsed.protocol === "http:" && !isPrivateOrTailscaleHost(parsed.hostname)
}

export function slugifyMachineId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned || "remote"
}

export function normalizeOpenAiBaseUrl(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed || /\s/.test(trimmed)) return undefined
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(trimmed)
  if (schemeMatch) {
    const scheme = schemeMatch[1]?.toLowerCase()
    if (scheme !== "http" && scheme !== "https") return undefined
  }
  const withScheme = schemeMatch ? trimmed : `http://${trimmed}`
  if (!URL.canParse(withScheme)) return undefined
  const parsed = new URL(withScheme)
  if (!parsed.hostname) return undefined
  const cleanPath = parsed.pathname.replace(/\/+$/, "")
  parsed.pathname = !cleanPath || cleanPath === "/" ? "/v1" : cleanPath
  parsed.search = ""
  parsed.hash = ""
  return parsed.toString().replace(/\/+$/, "")
}

export function isComputePeer(peer: TailscalePeer): boolean {
  return !NON_COMPUTE_OS.has(peer.os.trim().toLowerCase())
}

export function parseOllamaTags(json: unknown): string[] {
  const root = asRecord(json)
  if (!root || !Array.isArray(root.models)) return []
  const names: string[] = []
  for (const item of root.models) {
    const record = asRecord(item)
    const name = asString(record?.name) ?? asString(record?.model)
    if (name) names.push(name)
  }
  return uniqueStrings(names)
}

function parsePeerNode(key: string, value: unknown, isSelf: boolean): TailscalePeer | undefined {
  const rec = asRecord(value)
  if (!rec) return undefined
  const hostName = asString(rec.HostName) ?? ""
  const dnsNameRaw = asString(rec.DNSName) ?? ""
  const dnsName = dnsNameRaw.replace(/\.$/, "")
  const ips = Array.isArray(rec.TailscaleIPs) ? rec.TailscaleIPs : []
  const ip = ips.map((entry) => asString(entry)).find((entry): entry is string => Boolean(entry)) ?? ""
  if (!ip || (!hostName && !dnsName)) return undefined
  const osName = asString(rec.OS) ?? "unknown"
  const online = asBoolean(rec.Online) ?? isSelf
  const fallbackName = dnsName.split(".")[0] ?? key
  return {
    id: slugifyMachineId(hostName || fallbackName),
    hostName: hostName || fallbackName,
    dnsName,
    ip,
    os: osName,
    online,
    isSelf,
  }
}

export function parseTailscaleStatus(json: unknown): TailscalePeer[] {
  const root = asRecord(json)
  if (!root) return []
  const peers: TailscalePeer[] = []
  const selfPeer = parsePeerNode("self", root.Self, true)
  if (selfPeer) peers.push(selfPeer)
  const peerMap = asRecord(root.Peer)
  if (peerMap) {
    for (const [key, val] of Object.entries(peerMap)) {
      const peer = parsePeerNode(key, val, false)
      if (peer) peers.push(peer)
    }
  }
  return peers
}

function resolveTailscaleBinary(): string | undefined {
  for (const candidate of TAILSCALE_BINARIES) {
    if (fs.existsSync(candidate)) return candidate
  }
  return Bun.which("tailscale") ?? undefined
}

export async function discoverTailscalePeers(
  timeoutMs = 1500,
): Promise<{ available: boolean; peers: TailscalePeer[]; error?: string }> {
  const bin = resolveTailscaleBinary()
  if (!bin) {
    return { available: false, peers: [], error: "Tailscale CLI not found" }
  }
  const proc = Bun.spawn([bin, "status", "--json"], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const timer = setTimeout(() => {
    proc.kill()
  }, timeoutMs)

  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]).finally(() => clearTimeout(timer))

  if (code !== 0) {
    return {
      available: true,
      peers: [],
      error: stderr.trim() || `tailscale exited with code ${code}`,
    }
  }
  const parsed = parseJsonSafe(stdout)
  if (!parsed) {
    return { available: true, peers: [], error: "Failed to parse tailscale status JSON" }
  }
  return { available: true, peers: parseTailscaleStatus(parsed) }
}

function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { signal: controller.signal })
    .then((res) => (res.ok ? res.json() : undefined))
    .catch(() => undefined)
    .finally(() => clearTimeout(timer))
}

export async function probeMachineEndpoints(
  address: string,
  options?: { timeoutMs?: number; customBaseURL?: string },
): Promise<ProbedEndpoint[]> {
  const host = address.trim()
  const timeoutMs = options?.timeoutMs ?? 900
  const tasks: Promise<ProbedEndpoint | undefined>[] = []

  if (host) {
    for (const target of PROBE_TARGETS) {
      if (target.kind === "ollama") {
        tasks.push(
          fetchJson(`http://${host}:${target.port}/api/tags`, timeoutMs).then((json) => {
            if (!json) return undefined
            return {
              url: `http://${host}:${target.port}/v1`,
              engine: target.engine,
              port: target.port,
              models: parseOllamaTags(json),
              reachable: true,
            }
          }),
        )
        continue
      }
      tasks.push(
        fetchJson(`http://${host}:${target.port}/v1/models`, timeoutMs).then((json) => {
          if (!json) return undefined
          const models = parseOpenAiModels(json, host, target.engine).map((item) => item.id)
          return {
            url: `http://${host}:${target.port}/v1`,
            engine: target.engine,
            port: target.port,
            models: uniqueStrings(models),
            reachable: true,
          }
        }),
      )
    }
  }

  const normalizedCustom = options?.customBaseURL ? normalizeOpenAiBaseUrl(options.customBaseURL) : undefined
  if (normalizedCustom && URL.canParse(normalizedCustom)) {
    const parsedUrl = new URL(normalizedCustom)
    const port = Number(parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80))
    const alreadyScheduled = PROBE_TARGETS.some(
      (t) => normalizedCustom === `http://${host}:${t.port}/v1`,
    )
    if (!alreadyScheduled) {
      tasks.push(
        fetchJson(`${normalizedCustom}/models`, timeoutMs).then((json) => {
          if (!json) return undefined
          const models = parseOpenAiModels(json, parsedUrl.hostname, "custom").map((item) => item.id)
          return {
            url: normalizedCustom,
            engine: "custom",
            port,
            models: uniqueStrings(models),
            reachable: true,
          }
        }),
      )
    }
  }

  const results = await Promise.all(tasks)
  return results.filter((entry): entry is ProbedEndpoint => entry !== undefined)
}

function resolveOpenCodeConfigPath(homeDir?: string): string {
  const isolated = homeDir ? undefined : process.env.OPENCODE_CONFIG_DIR
  return path.join(isolated || path.join(homeDir ?? os.homedir(), ".config", "opencode"), "opencode.json")
}

/** lab-router sends a request carrying this header to the named box, or refuses it. */
export const LAB_HOST_HEADER = "x-lab-host"

export function labHostProviderID(host: string): string {
  return `lab-${slugifyMachineId(host)}`
}

/** The model to use on `machine`: the asked-for one, else the current one if it is loaded there, else one that is. */
export function modelForMachine(machine: BatonMachine, asked?: string, current?: string): string | undefined {
  if (asked) return asked
  const ready = machine.running?.length ? machine.running : machine.models
  if (current && ready.includes(current)) return current
  return ready[0]
}

export function readConfiguredLocalProviders(homeDir?: string): ConfiguredProviderInfo[] {
  const configPath = resolveOpenCodeConfigPath(homeDir)
  if (!fs.existsSync(configPath)) return []
  const parsed = parseJsonSafe(fs.readFileSync(configPath, "utf8"))
  const root = asRecord(parsed)
  const providersMap = asRecord(root?.providers) ?? asRecord(root?.provider)
  if (!providersMap) return []

  const list: ConfiguredProviderInfo[] = []
  for (const [id, rawProvider] of Object.entries(providersMap)) {
    const rec = asRecord(rawProvider)
    if (!rec) continue
    const settings = asRecord(rec.settings) ?? asRecord(rec.options)
    const baseURL = asString(settings?.baseURL) ?? asString(rec.api)
    const modelsMap = asRecord(rec.models)
    const models = modelsMap ? Object.keys(modelsMap) : []
    list.push({
      id,
      name: asString(rec.name) ?? id,
      baseURL,
      models,
      labHost: asString(asRecord(rec.headers)?.[LAB_HOST_HEADER]),
    })
  }
  return list
}

export function upsertOpenCodeRemoteProvider(input: {
  providerID: string
  name: string
  baseURL: string
  models: string[]
  apiKey?: string
  /** Send every request to this lab-router box. Model details are copied from the shared `lab` provider. */
  labHost?: string
  homeDir?: string
}): { configPath: string; providerID: string } {
  const configPath = resolveOpenCodeConfigPath(input.homeDir)
  fs.mkdirSync(path.dirname(configPath), { recursive: true })

  const exists = fs.existsSync(configPath)
  const existingRaw = exists ? fs.readFileSync(configPath, "utf8") : "{}"
  const parsed = parseJsonSafe(existingRaw)
  if (exists && existingRaw.trim().length > 0 && !asRecord(parsed)) {
    throw new Error(`Refusing to overwrite malformed OpenCode config at ${configPath}. Fix the JSON syntax first.`)
  }
  const root: Record<string, unknown> = asRecord(parsed) ? { ...(parsed as Record<string, unknown>) } : {}

  const existingProviders = asRecord(root.providers) ? { ...(root.providers as Record<string, unknown>) } : {}
  const labProvider = input.labHost ? asRecord(existingProviders.lab) : undefined
  const prevProvider = { ...labProvider, ...asRecord(existingProviders[input.providerID]) }
  const prevModels = { ...asRecord(labProvider?.models), ...asRecord(prevProvider.models) }

  const nextModels: Record<string, unknown> = { ...prevModels }
  for (const modelId of input.models) {
    if (!modelId.trim()) continue
    if (!nextModels[modelId]) {
      nextModels[modelId] = { name: modelId }
    }
  }

  const nextSettings: Record<string, unknown> = {
    ...(asRecord(prevProvider.settings) ?? {}),
    baseURL: input.baseURL,
    headerTimeout: 600000,
    chunkTimeout: 900000,
  }
  const trimmedKey = input.apiKey?.trim()
  if (trimmedKey) {
    nextSettings.apiKey = trimmedKey
  }

  existingProviders[input.providerID] = {
    ...prevProvider,
    name: input.name,
    package: "@opencode/ai/providers/openai-compatible",
    settings: nextSettings,
    ...(input.labHost
      ? { headers: { ...asRecord(prevProvider.headers), [LAB_HOST_HEADER]: input.labHost } }
      : { discovery: { format: "openai" } }),
    models: nextModels,
  }

  root.providers = existingProviders
  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(root, null, 2)}\n`, { encoding: "utf8", mode: 0o600 })
    fs.renameSync(tmpPath, configPath)
  } catch (error) {
    fs.rmSync(tmpPath, { force: true })
    throw error
  }
  return { configPath, providerID: input.providerID }
}

function machineSortRank(machine: BatonMachine): number {
  if (machine.sources.includes("lab-router") && machine.online) return 0
  if (machine.isSelf) return 1
  if (machine.sources.includes("local-provider") && machine.online) return 2
  if (machine.sources.includes("tailscale") && machine.online) return 3
  if (machine.sources.includes("custom") && machine.online) return 4
  if (machine.online) return 5
  return 6
}

export function mergeMachines(input: {
  tailscalePeers: readonly TailscalePeer[]
  labRouter: LabRouterSnapshot
  configuredProviders: readonly ConfiguredProviderInfo[]
  customMachines: readonly SavedRemoteMachine[]
  localHostname: string
  probedEndpoints?: ReadonlyMap<string, readonly ProbedEndpoint[]>
}): BatonMachine[] {
  const byKey = new Map<string, BatonMachine>()
  const computePeers = input.tailscalePeers.filter(isComputePeer)
  const peerByKey = new Map<string, TailscalePeer>()
  for (const peer of computePeers) {
    peerByKey.set(normalizeHostKey(peer.hostName), peer)
    const dnsShort = normalizeHostKey(peer.dnsName)
    if (dnsShort) peerByKey.set(dnsShort, peer)
  }

  const matchedPeerIds = new Set<string>()

  // 1. lab-router cluster boxes (e.g. strix1, strix2)
  for (const host of input.labRouter.hosts) {
    const hostKey = normalizeHostKey(host.name)
    const peer = peerByKey.get(hostKey)
    if (peer) matchedPeerIds.add(peer.id)
    const id = slugifyMachineId(host.name)
    const hostModels = input.labRouter.models.filter((m) => m.host === host.name).map((m) => m.id)
    const models = uniqueStrings([...hostModels, host.dailyModel])
    const vramLabel =
      host.gttTotalBytes && host.gttUsedBytes !== undefined
        ? `${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)}`
        : undefined
    const sources: MachineSource[] = peer ? ["lab-router", "tailscale"] : ["lab-router"]
    byKey.set(id, {
      id,
      name: host.name,
      address: peer?.ip ?? "127.0.0.1",
      dnsName: peer?.dnsName || undefined,
      os: peer?.os,
      online: host.online || Boolean(peer?.online),
      isSelf: peer?.isSelf ?? normalizeHostKey(input.localHostname) === hostKey,
      sources,
      providerID: "lab",
      baseURL: labRouterApiUrl(input.labRouter.url),
      models,
      running: hostModels,
      endpoints: [],
      vramLabel,
      tps: host.tps,
    })
  }

  // 2. Remaining Tailscale compute peers (self, m4-mini, omarchy-ai, ian-NAS, etc.)
  for (const peer of computePeers) {
    if (matchedPeerIds.has(peer.id)) continue
    const id = peer.id
    const existing = byKey.get(id)
    if (existing) continue
    byKey.set(id, {
      id,
      name: peer.hostName,
      address: peer.isSelf ? "127.0.0.1" : peer.ip,
      dnsName: peer.dnsName || undefined,
      os: peer.os,
      online: peer.online,
      isSelf: peer.isSelf,
      sources: peer.isSelf ? ["self", "tailscale"] : ["tailscale"],
      models: [],
      endpoints: [],
    })
  }

  // 3. Configured local & remote OpenCode providers
  for (const provider of input.configuredProviders) {
    if (provider.labHost || (provider.id === "lab" && input.labRouter.hosts.length > 0)) continue
    const host = hostFromUrl(provider.baseURL)
    if (!provider.baseURL) continue
    const loopback = isLoopbackHost(host)
    if (!loopback && host) {
      const matching = [...byKey.values()].find(
        (m) => m.address === host || normalizeHostKey(m.dnsName ?? "") === normalizeHostKey(host),
      )
      if (matching) {
        matching.providerID = matching.providerID ?? provider.id
        matching.baseURL = matching.baseURL ?? provider.baseURL
        matching.models = uniqueStrings([...matching.models, ...provider.models])
        continue
      }
    }
    const id = slugifyMachineId(`local-${provider.id}`)
    byKey.set(id, {
      id,
      name: `${provider.name} (${provider.id})`,
      address: loopback ? "127.0.0.1" : host ?? "127.0.0.1",
      online: true,
      isSelf: loopback,
      sources: [loopback ? "local-provider" : "custom"],
      providerID: provider.id,
      baseURL: provider.baseURL,
      models: uniqueStrings(provider.models),
      endpoints: [],
    })
  }

  // 4. User-saved custom endpoints
  for (const custom of input.customMachines) {
    const host = hostFromUrl(custom.baseURL) ?? custom.name
    const existingByUrl = [...byKey.values()].find((m) => m.baseURL === custom.baseURL)
    if (existingByUrl) {
      if (!existingByUrl.sources.includes("custom")) existingByUrl.sources.push("custom")
      if (custom.defaultModel) {
        existingByUrl.models = uniqueStrings([custom.defaultModel, ...existingByUrl.models])
      }
      continue
    }
    const id = slugifyMachineId(custom.id || custom.name)
    byKey.set(id, {
      id,
      name: custom.name,
      address: host,
      online: true,
      sources: ["custom"],
      providerID: custom.providerID ?? `baton-${id}`,
      baseURL: custom.baseURL,
      models: uniqueStrings([custom.defaultModel]),
      endpoints: [],
    })
  }

  // 5. Enrich with cached live probes
  const out = [...byKey.values()].map((machine) => {
    const probed = input.probedEndpoints?.get(machine.id)
    if (!probed || probed.length === 0) return machine
    const probedModels = probed.flatMap((ep) => ep.models)
    return {
      ...machine,
      online: machine.online || probed.some((ep) => ep.reachable),
      endpoints: [...probed],
      models: uniqueStrings([...machine.models, ...probedModels]),
    }
  })

  return out.sort((a, b) => {
    const rankDiff = machineSortRank(a) - machineSortRank(b)
    if (rankDiff !== 0) return rankDiff
    return a.name.localeCompare(b.name)
  })
}

export function matchMachineQuery(machines: readonly BatonMachine[], query: string): BatonMachine | undefined {
  const needle = query.trim().toLowerCase()
  if (!needle) return undefined

  const exact = machines.find(
    (m) =>
      m.id.toLowerCase() === needle ||
      m.name.toLowerCase() === needle ||
      m.address.toLowerCase() === needle ||
      normalizeHostKey(m.dnsName ?? "") === normalizeHostKey(needle),
  )
  if (exact) return exact

  if (needle === "mbp" || needle === "local" || needle === "mac" || needle === "this") {
    const selfMachine = machines.find((m) => m.isSelf && m.sources.includes("self"))
    if (selfMachine) return selfMachine
  }

  return machines.find(
    (m) =>
      m.id.toLowerCase().includes(needle) ||
      m.name.toLowerCase().includes(needle) ||
      (m.providerID && m.providerID.toLowerCase().includes(needle)),
  )
}
