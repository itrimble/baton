import fs from "fs"
import os from "os"
import path from "path"
import type { ModelSelection } from "./types"

export type SkillSourceInfo = {
  id: string
  label: string
  dir: string
  exists: boolean
  skillCount: number
  skillNames: string[]
}

export type PluginCandidate = {
  name: string
  harness: string
  sourcePath: string
  isDirectory: boolean
  alreadyInstalled: boolean
}

export type HarnessId = "opencode" | "mcode" | "claude" | "codex" | "baton"

export type HarnessConfigSummary = {
  id: HarnessId
  label: string
  configPath: string
  exists: boolean
  defaultModel?: string
  providerNames: string[]
  mcpCount: number
  pluginRefs: string[]
  summary: string
}

export type HarnessImportSuggestion = {
  sourceLabel: string
  orchestratorModel?: ModelSelection
  coderModel?: ModelSelection
  theme?: string
  notes: string[]
}

export type ImportSkillsResult = {
  targetDir: string
  imported: string[]
  skipped: string[]
  errors: string[]
}

export function resolveHomeDir(homeDir?: string) {
  return homeDir ?? os.homedir()
}

export function defaultBatonSkillsTargetDir(workingDirectory: string) {
  return path.join(workingDirectory, ".opencode", "skills")
}

export function defaultBatonPluginsTargetDir(workingDirectory: string) {
  return path.join(workingDirectory, ".opencode", "plugins")
}

function listSkillNames(dir: string) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .filter((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return fs.existsSync(path.join(full, "SKILL.md"))
      if (entry.isSymbolicLink()) return fs.existsSync(path.join(full, "SKILL.md"))
      return false
    })
    .map((entry) => entry.name)
    .sort()
}

export function discoverGlobalSkillSources(homeDir?: string): SkillSourceInfo[] {
  const home = resolveHomeDir(homeDir)
  const sources = [
    { id: "agents", label: "Shared Agents (~/.agents/skills)", dir: path.join(home, ".agents", "skills") },
    { id: "claude", label: "Claude Code (~/.claude/skills)", dir: path.join(home, ".claude", "skills") },
    { id: "gemini", label: "Antigravity / Gemini (~/.gemini/skills)", dir: path.join(home, ".gemini", "skills") },
    { id: "mcode", label: "MiniMax Code (~/.minimax/skills)", dir: path.join(home, ".minimax", "skills") },
    { id: "opencode", label: "OpenCode (~/.config/opencode/skills)", dir: path.join(home, ".config", "opencode", "skills") },
  ]
  return sources.map((source) => {
    const exists = fs.existsSync(source.dir)
    const names = exists ? listSkillNames(source.dir) : []
    return {
      ...source,
      exists,
      skillCount: names.length,
      skillNames: names,
    }
  })
}

function validateEntryPath(
  targetDir: string,
  name: string,
): { ok: true; dest: string } | { ok: false; error: string } {
  if (!name || name === "." || name === ".." || name.includes("\0") || name.includes("/") || name.includes("\\")) {
    return { ok: false, error: `Unsafe entry name: ${name}` }
  }
  const resolvedDir = path.resolve(targetDir)
  const resolvedDest = path.resolve(resolvedDir, name)
  if (!resolvedDest.startsWith(resolvedDir + path.sep)) {
    return { ok: false, error: `Path escapes target directory: ${name}` }
  }
  return { ok: true, dest: resolvedDest }
}

export function assertSafeEntryPath(targetDir: string, name: string): string {
  const checked = validateEntryPath(targetDir, name)
  if (!checked.ok) throw new Error(checked.error)
  return checked.dest
}

export function importSkillsFromSource(
  sourceDir: string,
  targetDir: string,
  skillNames?: string[],
): ImportSkillsResult {
  if (!fs.existsSync(sourceDir)) {
    return {
      targetDir,
      imported: [],
      skipped: [],
      errors: [`Source directory not found: ${sourceDir}`],
    }
  }

  fs.mkdirSync(targetDir, { recursive: true })
  const available = listSkillNames(sourceDir)
  const requested = skillNames && skillNames.length > 0 ? skillNames : available

  const imported: string[] = []
  const skipped: string[] = []
  const errors: string[] = []

  for (const name of requested) {
    const checked = validateEntryPath(targetDir, name)
    if (!checked.ok) {
      errors.push(checked.error)
      continue
    }
    if (!available.includes(name)) {
      errors.push(`Skill not found or missing SKILL.md: ${name}`)
      continue
    }
    const src = path.join(sourceDir, name)
    const dst = checked.dest
    if (fs.existsSync(dst)) {
      skipped.push(name)
      continue
    }
    const realSrc = fs.realpathSync(src)
    fs.symlinkSync(realSrc, dst, process.platform === "win32" ? "junction" : "dir")
    imported.push(name)
  }

  return { targetDir, imported, skipped, errors }
}

const PLUGIN_NOISE_PATTERN =
  /\.bak\b|\.tmp\b|\.lock$|\.log$|^installed_plugins\.json|^known_marketplaces\.json$|^blocklist\.json$|^up-to-date-pins\.json$|cache.*\.json$|^cache$|^marketplaces$|^synced$|^data$|^store$|^node_modules$|^package\.json$/i

function listPluginEntries(dir: string) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .filter((entry) => !PLUGIN_NOISE_PATTERN.test(entry.name))
}

export function discoverGlobalPlugins(workingDirectory: string, homeDir?: string): PluginCandidate[] {
  const home = resolveHomeDir(homeDir)
  const targetDir = defaultBatonPluginsTargetDir(workingDirectory)
  const roots = [
    { harness: "OpenCode", dir: path.join(home, ".config", "opencode", "plugins") },
    { harness: "MiniMax Code", dir: path.join(home, ".minimax", "plugins") },
    { harness: "Claude Code", dir: path.join(home, ".claude", "plugins") },
    { harness: "Agents", dir: path.join(home, ".agents", "plugins") },
  ]

  const candidates: PluginCandidate[] = []
  for (const root of roots) {
    if (!fs.existsSync(root.dir)) continue
    for (const entry of listPluginEntries(root.dir)) {
      const sourcePath = path.join(root.dir, entry.name)
      const installedPath = path.join(targetDir, entry.name)
      candidates.push({
        name: entry.name,
        harness: root.harness,
        sourcePath,
        isDirectory: entry.isDirectory(),
        alreadyInstalled: fs.existsSync(installedPath),
      })
    }
  }
  return candidates
}

export function importPlugin(candidate: PluginCandidate, targetDir: string) {
  fs.mkdirSync(targetDir, { recursive: true })
  const dest = assertSafeEntryPath(targetDir, candidate.name)
  if (fs.existsSync(dest)) return { status: "skipped" as const, dest }
  const realSrc = fs.realpathSync(candidate.sourcePath)
  if (process.platform === "win32" && !candidate.isDirectory) {
    fs.copyFileSync(realSrc, dest)
    return { status: "imported" as const, dest }
  }
  fs.symlinkSync(realSrc, dest, process.platform === "win32" ? "junction" : candidate.isDirectory ? "dir" : "file")
  return { status: "imported" as const, dest }
}

function parseJsonSafe(raw: string): Record<string, unknown> | undefined {
  // Config files live outside our schema boundary and may be malformed user edits.
  return parseJson5Safe(raw) ?? parseStrictJson(raw)
}

function parseJson5Safe(raw: string): Record<string, unknown> | undefined {
  try {
    const val = Bun.JSON5.parse(raw)
    return typeof val === "object" && val !== null && !Array.isArray(val)
      ? (val as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function parseStrictJson(raw: string): Record<string, unknown> | undefined {
  try {
    const val = JSON.parse(raw)
    return typeof val === "object" && val !== null && !Array.isArray(val)
      ? (val as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function readRecord(obj: Record<string, unknown> | undefined, key: string): Record<string, unknown> | undefined {
  if (!obj) return undefined
  const value = obj[key]
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function readString(obj: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!obj) return undefined
  const value = obj[key]
  return typeof value === "string" ? value : undefined
}

function readStringArray(obj: Record<string, unknown> | undefined, key: string): string[] {
  if (!obj) return []
  const value = obj[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === "string")
}

function extractRegexKey(raw: string, pattern: RegExp) {
  const match = raw.match(pattern)
  return match?.[1]?.trim()
}

export function discoverHarnessConfigs(homeDir?: string): HarnessConfigSummary[] {
  const home = resolveHomeDir(homeDir)
  return [
    readOpenCodeSummary(path.join(home, ".config", "opencode", "opencode.json")),
    readMinimaxSummary(path.join(home, ".minimax", "config.yaml")),
    readClaudeSummary(path.join(home, ".claude", "settings.json")),
    readCodexSummary(path.join(home, ".codex", "config.toml")),
    readBatonSummary(path.join(home, ".baton", "config.json")),
  ]
}

function readOpenCodeSummary(configPath: string): HarnessConfigSummary {
  if (!fs.existsSync(configPath)) {
    return {
      id: "opencode",
      label: "OpenCode",
      configPath,
      exists: false,
      providerNames: [],
      mcpCount: 0,
      pluginRefs: [],
      summary: "Not configured",
    }
  }
  const parsed = parseJsonSafe(fs.readFileSync(configPath, "utf8"))
  const providers = Object.keys(readRecord(parsed, "providers") ?? readRecord(parsed, "provider") ?? {})
  const mcpCount = Object.keys(readRecord(parsed, "mcp") ?? {}).length
  const pluginsPlural = readStringArray(parsed, "plugins")
  const pluginRefs = pluginsPlural.length > 0 ? pluginsPlural : readStringArray(parsed, "plugin")
  const defaultModel = readString(parsed, "model")
  return {
    id: "opencode",
    label: "OpenCode",
    configPath,
    exists: true,
    defaultModel,
    providerNames: providers,
    mcpCount,
    pluginRefs,
    summary: `${providers.length} providers · ${mcpCount} MCP · ${pluginRefs.length} plugins`,
  }
}

function readMinimaxSummary(configPath: string): HarnessConfigSummary {
  if (!fs.existsSync(configPath)) {
    return {
      id: "mcode",
      label: "MiniMax Code (mcode)",
      configPath,
      exists: false,
      providerNames: [],
      mcpCount: 0,
      pluginRefs: [],
      summary: "Not configured",
    }
  }
  const raw = fs.readFileSync(configPath, "utf8")
  const defaultModel = extractRegexKey(raw, /^\s*model:\s*["']?([^\n"']+)/m)
  return {
    id: "mcode",
    label: "MiniMax Code (mcode)",
    configPath,
    exists: true,
    defaultModel: defaultModel ?? "MiniMax-M2.7",
    providerNames: ["cli/mcode"],
    mcpCount: 0,
    pluginRefs: [],
    summary: `model ${defaultModel ?? "MiniMax-M2.7"} (keys redacted)`,
  }
}

function readClaudeSummary(configPath: string): HarnessConfigSummary {
  if (!fs.existsSync(configPath)) {
    return {
      id: "claude",
      label: "Claude Code",
      configPath,
      exists: false,
      providerNames: [],
      mcpCount: 0,
      pluginRefs: [],
      summary: "Not configured",
    }
  }
  const parsed = parseJsonSafe(fs.readFileSync(configPath, "utf8"))
  const defaultModel = readString(parsed, "model")
  const enabledPlugins = readRecord(parsed, "enabledPlugins")
  const pluginRefs = enabledPlugins
    ? Object.keys(enabledPlugins).filter((key) => enabledPlugins[key] === true)
    : []
  const mcpCount = Object.keys(readRecord(parsed, "mcpServers") ?? {}).length
  return {
    id: "claude",
    label: "Claude Code",
    configPath,
    exists: true,
    defaultModel,
    providerNames: ["anthropic"],
    mcpCount,
    pluginRefs,
    summary: `${pluginRefs.length} enabled plugins · ${mcpCount} MCP`,
  }
}

function readCodexSummary(configPath: string): HarnessConfigSummary {
  if (!fs.existsSync(configPath)) {
    return {
      id: "codex",
      label: "Codex CLI",
      configPath,
      exists: false,
      providerNames: [],
      mcpCount: 0,
      pluginRefs: [],
      summary: "Not configured",
    }
  }
  const raw = fs.readFileSync(configPath, "utf8")
  const defaultModel = extractRegexKey(raw, /^\s*model\s*=\s*["']([^"']+)["']/m)
  const provider = extractRegexKey(raw, /^\s*model_provider\s*=\s*["']([^"']+)["']/m)
  const mcpMatches = raw.match(/^\s*\[mcp_servers\./gm) ?? []
  return {
    id: "codex",
    label: "Codex CLI",
    configPath,
    exists: true,
    defaultModel,
    providerNames: provider ? [provider] : ["openai"],
    mcpCount: mcpMatches.length,
    pluginRefs: [],
    summary: `model ${defaultModel ?? "default"} · ${mcpMatches.length} MCP`,
  }
}

function readBatonSummary(configPath: string): HarnessConfigSummary {
  if (!fs.existsSync(configPath)) {
    return {
      id: "baton",
      label: "Legacy Baton (~/.baton)",
      configPath,
      exists: false,
      providerNames: [],
      mcpCount: 0,
      pluginRefs: [],
      summary: "Not configured",
    }
  }
  const parsed = parseJsonSafe(fs.readFileSync(configPath, "utf8"))
  const orch = readRecord(parsed, "orchestrator")
  const coder = readRecord(parsed, "coder")
  const defaultModel = readString(orch, "model") ?? readString(coder, "model")
  return {
    id: "baton",
    label: "Legacy Baton (~/.baton)",
    configPath,
    exists: true,
    defaultModel,
    providerNames: [readString(orch, "provider"), readString(coder, "provider")].filter(
      (item): item is string => Boolean(item),
    ),
    mcpCount: 0,
    pluginRefs: [],
    summary: defaultModel ? `default ${defaultModel}` : "Legacy Baton config present",
  }
}

function splitModelRef(raw: string, fallbackProvider: string): ModelSelection | undefined {
  const cleaned = raw.trim()
  if (!cleaned) return undefined
  if (cleaned === "cli/mcode" || cleaned === "mcode") {
    return { providerID: "cli", modelID: "mcode" }
  }
  const slash = cleaned.indexOf("/")
  if (slash > 0) {
    const providerID = cleaned.slice(0, slash)
    const modelID = cleaned.slice(slash + 1)
    return { providerID, modelID }
  }
  return { providerID: fallbackProvider, modelID: cleaned }
}

export function extractHarnessImportSuggestion(
  summary: HarnessConfigSummary,
): HarnessImportSuggestion {
  if (!summary.exists) {
    return {
      sourceLabel: summary.label,
      notes: [`No config file at ${summary.configPath}`],
    }
  }

  if (summary.id === "mcode") {
    return {
      sourceLabel: summary.label,
      orchestratorModel: {
        providerID: "cli",
        modelID: "mcode",
      },
      notes: [`Mapped mcode (${summary.defaultModel ?? "MiniMax"}) -> Orchestrator (cli/mcode)`],
    }
  }

  if (summary.id === "opencode") {
    const parsed = parseJsonSafe(fs.readFileSync(summary.configPath, "utf8"))
    const modelStr = readString(parsed, "model")
    const smallStr = readString(parsed, "small_model")
    const theme = readString(parsed, "theme")
    const notes: string[] = []
    const orchestratorModel = modelStr ? splitModelRef(modelStr, "opencode") : undefined
    const coderModel = smallStr ? splitModelRef(smallStr, "lab") : undefined
    if (orchestratorModel) notes.push(`Orchestrator <- ${orchestratorModel.providerID}/${orchestratorModel.modelID}`)
    if (coderModel) notes.push(`Coder <- ${coderModel.providerID}/${coderModel.modelID}`)
    if (theme) notes.push(`Theme hint: ${theme}`)
    if (summary.providerNames.length > 0) notes.push(`Providers configured: ${summary.providerNames.join(", ")}`)
    return {
      sourceLabel: summary.label,
      orchestratorModel,
      coderModel,
      theme,
      notes,
    }
  }

  if (summary.id === "claude") {
    const model = summary.defaultModel ? splitModelRef(summary.defaultModel, "anthropic") : undefined
    return {
      sourceLabel: summary.label,
      orchestratorModel: model,
      notes: [
        model ? `Orchestrator <- ${model.providerID}/${model.modelID}` : "No default model set in Claude settings",
        `${summary.pluginRefs.length} enabled Claude plugins detected (importable via Skills/Plugins)`,
      ],
    }
  }

  if (summary.id === "codex") {
    const model = summary.defaultModel
      ? splitModelRef(summary.defaultModel, summary.providerNames[0] ?? "openai")
      : undefined
    return {
      sourceLabel: summary.label,
      orchestratorModel: model,
      notes: [
        model ? `Orchestrator <- ${model.providerID}/${model.modelID}` : "No default model set in Codex config",
        `${summary.mcpCount} MCP server blocks detected`,
      ],
    }
  }

  const parsed = parseJsonSafe(fs.readFileSync(summary.configPath, "utf8"))
  const orch = readRecord(parsed, "orchestrator")
  const coder = readRecord(parsed, "coder")
  const orchModel = readString(orch, "model")
  const coderModelRaw = readString(coder, "model")
  const orchProv = readString(orch, "provider") ?? "cli"
  const coderProv = readString(coder, "provider") ?? "lab"
  const orchestratorModel = orchModel ? splitModelRef(orchModel, orchProv) : undefined
  const coderModel = coderModelRaw ? splitModelRef(coderModelRaw, coderProv) : undefined
  const notes: string[] = []
  if (orchestratorModel) notes.push(`Orchestrator <- ${orchestratorModel.providerID}/${orchestratorModel.modelID}`)
  if (coderModel) notes.push(`Coder <- ${coderModel.providerID}/${coderModel.modelID}`)
  return {
    sourceLabel: summary.label,
    orchestratorModel,
    coderModel,
    notes,
  }
}
