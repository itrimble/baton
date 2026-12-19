import fs from "fs"
import os from "os"
import path from "path"
import { MCODE_MODEL, resolveMcodeBinary, runMcodeExec } from "./mcode"
import type { ModelSelection } from "./types"

export { MCODE_MODEL }

export type CliHarnessId = "claude" | "codex" | "mcode" | "gemini"

export type CliHarnessInfo = {
  id: CliHarnessId
  model: ModelSelection
  name: string
  subscriptionLabel: string
  binaryPath: string | null
  installed: boolean
  authenticated: boolean
  loginHint: string
}

export type CliExecResult = {
  text: string
  ttftMs?: number
  durationMs?: number
  inputTokens?: number
  outputTokens?: number
  reasoningTokens?: number
  costUsd?: number
}

export const CLAUDE_CLI_MODEL: ModelSelection = { providerID: "cli", modelID: "claude" }
export const CODEX_CLI_MODEL: ModelSelection = { providerID: "cli", modelID: "codex" }
export const GEMINI_CLI_MODEL: ModelSelection = { providerID: "cli", modelID: "gemini" }

export const CLI_HARNESS_MODELS: Record<CliHarnessId, ModelSelection> = {
  claude: CLAUDE_CLI_MODEL,
  codex: CODEX_CLI_MODEL,
  mcode: MCODE_MODEL,
  gemini: GEMINI_CLI_MODEL,
}

export const NATIVE_SUBSCRIPTION_IDS = [
  "openai",
  "anthropic",
  "claude-agent",
  "google-ai-plan",
  "github-copilot",
  "opencode",
  "opencode-go",
] as const

export const SUBSCRIPTION_DESCRIPTIONS: Record<string, string> = {
  openai: "ChatGPT Plus / Pro OAuth or API",
  anthropic: "Claude Pro / Max (Claude Agent) or API",
  "claude-agent": "Claude Pro / Max Subscription",
  "google-ai-plan": "Google AI Pro / Ultra OAuth",
  "github-copilot": "GitHub Copilot Subscription",
  opencode: "OpenCode Zen Subscription",
  "opencode-go": "OpenCode Go Subscription",
}

type CliHarnessSpec = {
  id: CliHarnessId
  model: ModelSelection
  name: string
  subscriptionLabel: string
  binaryName: string
  fallbackPaths: string[]
  authPaths: string[]
  loginHint: string
}

function harnessSpecs(homeDir: string): CliHarnessSpec[] {
  return [
    {
      id: "claude",
      model: CLAUDE_CLI_MODEL,
      name: "Claude Code (Pro/Max)",
      subscriptionLabel: "Claude Pro / Max",
      binaryName: "claude",
      fallbackPaths: [
        path.join(homeDir, ".local", "bin", "claude"),
        "/opt/homebrew/bin/claude",
        "/usr/local/bin/claude",
      ],
      authPaths: [
        path.join(homeDir, ".claude", ".credentials.json"),
        path.join(homeDir, ".claude", "settings.json"),
      ],
      loginHint: "claude login",
    },
    {
      id: "codex",
      model: CODEX_CLI_MODEL,
      name: "OpenAI Codex (ChatGPT Plus/Pro)",
      subscriptionLabel: "ChatGPT Plus / Pro",
      binaryName: "codex",
      fallbackPaths: [
        path.join(homeDir, ".local", "bin", "codex"),
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
      ],
      authPaths: [path.join(homeDir, ".codex", "auth.json")],
      loginHint: "codex login",
    },
    {
      id: "mcode",
      model: MCODE_MODEL,
      name: "MiniMax Code (Token Plan)",
      subscriptionLabel: "MiniMax Token Plan",
      binaryName: "mcode",
      fallbackPaths: [
        path.join(homeDir, ".minimax-code", "bin", "mcode"),
        path.join(homeDir, ".local", "bin", "mcode"),
      ],
      authPaths: [
        path.join(homeDir, ".minimax", "config.yaml"),
        path.join(homeDir, ".minimax"),
      ],
      loginHint: "mcode login",
    },
    {
      id: "gemini",
      model: GEMINI_CLI_MODEL,
      name: "Gemini CLI (Google AI)",
      subscriptionLabel: "Google AI Pro / Ultra",
      binaryName: "gemini",
      fallbackPaths: [
        path.join(homeDir, ".local", "bin", "gemini"),
        "/opt/homebrew/bin/gemini",
        "/usr/local/bin/gemini",
      ],
      authPaths: [
        path.join(homeDir, ".gemini", "oauth_creds.json"),
        path.join(homeDir, ".gemini", "settings.json"),
      ],
      loginHint: "gemini",
    },
  ]
}

export function getCliHarnessId(model?: ModelSelection | null): CliHarnessId | undefined {
  if (!model || model.providerID !== "cli") return undefined
  if (
    model.modelID === "claude" ||
    model.modelID === "codex" ||
    model.modelID === "mcode" ||
    model.modelID === "gemini"
  ) {
    return model.modelID
  }
  return undefined
}

export function isCliHarnessModel(model?: ModelSelection | null): boolean {
  return getCliHarnessId(model) !== undefined
}

export function cliHarnessDisplayName(model?: ModelSelection | null): string {
  const id = getCliHarnessId(model)
  if (id === "claude") return "Claude Code"
  if (id === "codex") return "Codex CLI"
  if (id === "mcode") return "MiniMax Code"
  if (id === "gemini") return "Gemini CLI"
  return model ? `${model.providerID}/${model.modelID}` : "CLI"
}

function resolveBinary(
  spec: CliHarnessSpec,
  whichFn: (bin: string) => string | null,
): string | null {
  const found = whichFn(spec.binaryName)
  if (found) return found
  if (spec.id === "mcode") {
    const mcodePath = resolveMcodeBinary()
    if (mcodePath && fs.existsSync(mcodePath)) return mcodePath
  }
  for (const candidate of spec.fallbackPaths) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

export function discoverCliHarnesses(options?: {
  homeDir?: string
  which?: (bin: string) => string | null
}): CliHarnessInfo[] {
  const homeDir = options?.homeDir ?? os.homedir()
  const whichFn = options?.which ?? ((bin: string) => Bun.which(bin))
  return harnessSpecs(homeDir).map((spec) => {
    const binaryPath = resolveBinary(spec, whichFn)
    // Check existence only — never read credential file contents.
    const authenticated = spec.authPaths.some((item) => fs.existsSync(item))
    return {
      id: spec.id,
      model: spec.model,
      name: spec.name,
      subscriptionLabel: spec.subscriptionLabel,
      binaryPath,
      installed: binaryPath !== null,
      authenticated,
      loginHint: spec.loginHint,
    }
  })
}

function parseJsonLine(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim()
  if (!trimmed.startsWith("{")) return undefined
  try {
    const parsed = JSON.parse(trimmed)
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return typeof val === "object" && val !== null && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : undefined
}

function asNumber(val: unknown): number | undefined {
  return typeof val === "number" && Number.isFinite(val) ? val : undefined
}

function asString(val: unknown): string | undefined {
  return typeof val === "string" ? val : undefined
}

export type ParsedCliChunk = {
  assistantText?: string
  deltaText?: string
  toolLabel?: string
  finalResult?: string
  errorText?: string
  ttftMs?: number
  durationMs?: number
  inputTokens?: number
  outputTokens?: number
  reasoningTokens?: number
  costUsd?: number
}

export function parseClaudeStreamEvent(line: string): ParsedCliChunk | undefined {
  const evt = parseJsonLine(line)
  if (!evt) return undefined
  const type = asString(evt.type)

  if (type === "assistant") {
    const msg = asRecord(evt.message)
    const content = Array.isArray(msg?.content) ? msg.content : []
    const textParts: string[] = []
    let toolLabel: string | undefined
    for (const part of content) {
      const rec = asRecord(part)
      if (!rec) continue
      if (rec.type === "text" && typeof rec.text === "string" && rec.text) {
        textParts.push(rec.text)
      }
      if (rec.type === "tool_use" && typeof rec.name === "string") {
        toolLabel = `[tool] ${rec.name}`
      }
    }
    return {
      assistantText: textParts.length > 0 ? textParts.join("\n") : undefined,
      toolLabel,
    }
  }

  if (type === "result") {
    const usage = asRecord(evt.usage)
    const details = asRecord(usage?.output_tokens_details)
    const resultStr = asString(evt.result)
    const isError = evt.is_error === true
    return {
      finalResult: !isError && resultStr ? resultStr : undefined,
      errorText: isError ? resultStr ?? "Claude CLI execution failed" : undefined,
      ttftMs: asNumber(evt.ttft_ms) ?? asNumber(evt.ttft_stream_ms),
      durationMs: asNumber(evt.duration_ms),
      inputTokens: asNumber(usage?.input_tokens),
      outputTokens: asNumber(usage?.output_tokens),
      reasoningTokens: asNumber(details?.thinking_tokens),
      costUsd: asNumber(evt.total_cost_usd),
    }
  }

  return undefined
}

export function parseCodexStreamEvent(line: string): ParsedCliChunk | undefined {
  const evt = parseJsonLine(line)
  if (!evt) return undefined
  const type = asString(evt.type)

  if (type === "item.completed" || type === "item.updated" || type === "item.started") {
    const item = asRecord(evt.item)
    if (!item) return undefined
    const itemType = asString(item.type)
    if (itemType === "agent_message") {
      const text = asString(item.text) ?? asString(item.content)
      if (text) return { assistantText: text }
    }
    if (itemType === "command_execution") {
      const cmd = asString(item.command) ?? "shell"
      return { toolLabel: `[tool] ${cmd.slice(0, 60)}` }
    }
    if (itemType === "mcp_tool_call") {
      const tool = asString(item.tool) ?? asString(item.server) ?? "mcp"
      return { toolLabel: `[tool] ${tool}` }
    }
    return undefined
  }

  if (type === "turn.completed") {
    const usage = asRecord(evt.usage)
    return {
      inputTokens: asNumber(usage?.input_tokens),
      outputTokens: asNumber(usage?.output_tokens),
      reasoningTokens: asNumber(usage?.reasoning_output_tokens),
    }
  }

  if (type === "turn.failed" || type === "error") {
    const msg = asString(evt.message) ?? asString(asRecord(evt.error)?.message)
    if (msg) return { errorText: msg }
  }

  return undefined
}

export function parseGeminiStreamEvent(line: string): ParsedCliChunk | undefined {
  const evt = parseJsonLine(line)
  if (!evt) {
    const trimmed = line.trim()
    return trimmed ? { deltaText: `${trimmed}\n` } : undefined
  }
  const type = asString(evt.type)
  if (type === "message" || type === "content" || type === "text") {
    const content = asString(evt.content) ?? asString(evt.text) ?? asString(evt.delta)
    if (content) return { deltaText: content }
  }
  if (type === "result" || type === "done") {
    const response = asString(evt.response) ?? asString(evt.text)
    if (response) return { finalResult: response }
  }
  return undefined
}

function buildRoleSystemPrompt(role: "orchestrator" | "coder") {
  if (role === "coder") {
    return "You are the Local Coder (Editor & Tools) inside Baton. Apply the requested edits directly in the workspace, run relevant checks if appropriate, and concisely summarize what changed."
  }
  return "You are the read-only Cloud Orchestrator (Architect & Reviewer) inside Baton. Never edit, write, create, or delete files. Inspect files read-only only if needed, then return the exact requested plan or verdict block in your final message."
}

async function consumeLines(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
) {
  const decoder = new TextDecoder()
  let buffer = ""
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let nl = buffer.indexOf("\n")
    while (nl >= 0) {
      onLine(buffer.slice(0, nl))
      buffer = buffer.slice(nl + 1)
      nl = buffer.indexOf("\n")
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) onLine(buffer)
}

export function buildCliHarnessCommand(input: {
  harness: Exclude<CliHarnessId, "mcode">
  binaryPath: string
  role: "orchestrator" | "coder"
  cwd: string
  outFile?: string
}): { cmd: string[]; stdinMode: "pipe" } {
  const rolePrompt = buildRoleSystemPrompt(input.role)
  if (input.harness === "claude") {
    return {
      cmd: [
        input.binaryPath,
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        input.role === "orchestrator" ? "plan" : "acceptEdits",
        "--append-system-prompt",
        rolePrompt,
      ],
      stdinMode: "pipe",
    }
  }
  if (input.harness === "codex") {
    return {
      cmd: [
        input.binaryPath,
        "exec",
        "--json",
        "-C",
        input.cwd,
        "--skip-git-repo-check",
        "-s",
        input.role === "orchestrator" ? "read-only" : "workspace-write",
        "-o",
        input.outFile ?? "",
        "-",
      ],
      stdinMode: "pipe",
    }
  }
  // Pass prompt via stdin instead of argv to avoid ps exposure and OS ARG_MAX limits.
  return {
    cmd: [input.binaryPath, "--output-format", "stream-json"],
    stdinMode: "pipe",
  }
}

export async function runCliHarnessExec(input: {
  harness: CliHarnessId
  role: "orchestrator" | "coder"
  cwd: string
  prompt: string
  signal?: AbortSignal
  onChunk?: (accumulatedText: string) => void
}): Promise<CliExecResult> {
  if (input.harness === "mcode") {
    const started = Date.now()
    const text = await runMcodeExec({
      cwd: input.cwd,
      prompt: input.prompt,
      role: input.role,
      signal: input.signal,
      onChunk: input.onChunk,
    })
    return {
      text,
      durationMs: Math.max(1, Date.now() - started),
    }
  }

  const info = discoverCliHarnesses().find((item) => item.id === input.harness)
  if (!info?.binaryPath) {
    throw new Error(`${input.harness} CLI is not installed on this machine. Run: ${info?.loginHint ?? input.harness}`)
  }

  const rolePrompt = buildRoleSystemPrompt(input.role)
  const tmpDir = input.harness === "codex" ? fs.mkdtempSync(path.join(os.tmpdir(), "baton-codex-")) : undefined
  if (tmpDir && process.platform !== "win32") {
    fs.chmodSync(tmpDir, 0o700)
  }
  const outFile = tmpDir ? path.join(tmpDir, "last-message.txt") : undefined

  const { cmd, stdinMode } = buildCliHarnessCommand({
    harness: input.harness,
    binaryPath: info.binaryPath,
    role: input.role,
    cwd: input.cwd,
    outFile,
  })

  const promptStdin = input.harness === "claude" ? input.prompt : `${rolePrompt}\n\n${input.prompt}`

  const proc = Bun.spawn(cmd, {
    cwd: input.cwd,
    stdin: stdinMode,
    stdout: "pipe",
    stderr: "pipe",
  })

  const onAbort = () => {
    try {
      proc.kill()
    } catch {
      // Process may already have exited.
    }
  }
  input.signal?.addEventListener("abort", onAbort, { once: true })

  let finalOutput = ""
  let streamedText = ""
  const statusLines: string[] = []
  let errorText = ""
  let ttftMs: number | undefined
  let durationMs: number | undefined
  let inputTokens: number | undefined
  let outputTokens: number | undefined
  let reasoningTokens: number | undefined
  let costUsd: number | undefined

  const emitPreview = () => {
    const body = finalOutput || streamedText
    const prefix = statusLines.length > 0 ? statusLines.join("\n") + (body ? "\n\n" : "") : ""
    const combined = (prefix + body).trim()
    if (combined) input.onChunk?.(combined)
  }

  const handleLine = (line: string) => {
    const parsed =
      input.harness === "claude"
        ? parseClaudeStreamEvent(line)
        : input.harness === "codex"
          ? parseCodexStreamEvent(line)
          : parseGeminiStreamEvent(line)
    if (!parsed) return
    if (parsed.toolLabel && statusLines[statusLines.length - 1] !== parsed.toolLabel) {
      statusLines.push(parsed.toolLabel)
      emitPreview()
    }
    if (parsed.assistantText) {
      streamedText = parsed.assistantText
      emitPreview()
    }
    if (parsed.deltaText) {
      streamedText += parsed.deltaText
      emitPreview()
    }
    if (parsed.finalResult) {
      finalOutput = parsed.finalResult.trim()
      emitPreview()
    }
    if (parsed.errorText) errorText = parsed.errorText
    if (parsed.ttftMs !== undefined) ttftMs = parsed.ttftMs
    if (parsed.durationMs !== undefined) durationMs = parsed.durationMs
    if (parsed.inputTokens !== undefined) inputTokens = parsed.inputTokens
    if (parsed.outputTokens !== undefined) outputTokens = parsed.outputTokens
    if (parsed.reasoningTokens !== undefined) reasoningTokens = parsed.reasoningTokens
    if (parsed.costUsd !== undefined) costUsd = parsed.costUsd
  }

  try {
    if (proc.stdin && typeof proc.stdin !== "number") {
      proc.stdin.write(promptStdin)
      await proc.stdin.end()
    }

    const [exitCode, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stderr).text(),
      consumeLines(proc.stdout, handleLine),
    ])

    if (input.signal?.aborted) {
      throw new Error("Aborted")
    }

    let fileFallback = ""
    if (outFile && fs.existsSync(outFile)) {
      fileFallback = fs.readFileSync(outFile, "utf8").trim()
    }

    const text = (finalOutput || streamedText || fileFallback).trim()
    if (!text || (exitCode !== 0 && !finalOutput && !fileFallback)) {
      throw new Error(errorText || stderr.trim() || `${input.harness} CLI exited with status ${exitCode}`)
    }

    return {
      text,
      ttftMs,
      durationMs,
      inputTokens,
      outputTokens,
      reasoningTokens,
      costUsd,
    }
  } finally {
    input.signal?.removeEventListener("abort", onAbort)
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }
}
