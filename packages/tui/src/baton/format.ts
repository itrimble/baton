import type { SessionMessageAssistantTool } from "@opencode/client"
import { NF } from "./icons"
import { parseTasksFromResponse, parseVerdictFromResponse } from "./prompts"
import type { BatonTask, BatonVerdict } from "./types"

export type SplitBias = "balanced" | "orchestrator" | "coder"
export type ZoomTarget = "none" | "orchestrator" | "coder" | "diff"
export type PaneRenderMode = "expanded" | "collapsed" | "hidden"

export type BatonPaneLayout = {
  splitContainerVisible: boolean
  dualCollapsedBar: boolean
  drawerFullHeight: boolean
  orchestrator: PaneRenderMode
  coder: PaneRenderMode
}

export type FormattedAssistantDisplay = {
  body: string
  tasksCard?: BatonTask[]
  verdictCard?: BatonVerdict
  pendingBlock?: "tasks" | "verdict"
}

export type FormattedToolSummary = {
  icon: string
  label: string
  target: string
  durationLabel?: string
  isFileEdit: boolean
  status: SessionMessageAssistantTool["state"]["status"]
}

export type ToolPreviewLineKind = "add" | "remove" | "meta" | "code"

export type ToolPreviewLine = {
  kind: ToolPreviewLineKind
  text: string
}

export type FormattedToolPreview = {
  header?: string
  lines: ToolPreviewLine[]
  truncatedCount: number
}

const TASKS_BLOCK_RE = /```baton-tasks\b[\s\S]*?```|<baton-tasks>[\s\S]*?<\/baton-tasks>/gi
const VERDICT_BLOCK_RE = /```baton-verdict\b[\s\S]*?```|<baton-verdict>[\s\S]*?<\/baton-verdict>/gi
const PENDING_FENCE_RE = /```baton-(tasks|verdict)\b[\s\S]*$/i
const PENDING_XML_RE = /<baton-(tasks|verdict)\b[^>]*>[\s\S]*$/i

const FILE_EDIT_TOOLS = new Set(["edit", "write", "multiedit", "apply_patch", "patch"])

const TOOL_GLYPHS: Record<string, () => string> = {
  read: () => NF.skill,
  edit: () => NF.coder,
  write: () => NF.coder,
  multiedit: () => NF.coder,
  apply_patch: () => NF.coder,
  patch: () => NF.coder,
  execute: () => NF.coder,
  bash: () => NF.terminal,
  shell: () => NF.terminal,
  grep: () => NF.lightbulb,
  glob: () => NF.folder,
  list: () => NF.folder,
  webfetch: () => NF.globe,
  websearch: () => NF.globe,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function decodeJsonStringAt(
  raw: string,
  startQuoteIndex: number,
  allowUnterminated: boolean,
): { value: string; nextIndex: number } | undefined {
  let out = ""
  let i = startQuoteIndex + 1
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '"') {
      return { value: out, nextIndex: i + 1 }
    }
    if (ch === "\\") {
      if (i + 1 >= raw.length) {
        if (allowUnterminated) return { value: out, nextIndex: raw.length }
        return undefined
      }
      const next = raw[i + 1]
      if (next === "n") out += "\n"
      else if (next === "r") out += "\r"
      else if (next === "t") out += "\t"
      else if (next === "b") out += "\b"
      else if (next === "f") out += "\f"
      else if (next === "u") {
        const hex = raw.slice(i + 2, i + 6)
        if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(Number.parseInt(hex, 16))
          i += 6
          continue
        }
        if (allowUnterminated && i + 6 > raw.length) {
          return { value: out, nextIndex: raw.length }
        }
        out += "\\u"
      } else {
        out += next
      }
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  if (allowUnterminated) {
    return { value: out, nextIndex: raw.length }
  }
  return undefined
}

/** Extracts a complete or in-progress JSON string property without throwing on partial streams. */
export function extractStreamingJsonString(rawJson: string, key: string): string | undefined {
  let i = 0
  while (i < rawJson.length) {
    if (rawJson[i] !== '"') {
      i += 1
      continue
    }
    const parsedKey = decodeJsonStringAt(rawJson, i, false)
    if (!parsedKey) return undefined
    let cursor = parsedKey.nextIndex
    while (cursor < rawJson.length && /\s/.test(rawJson[cursor] ?? "")) cursor += 1
    if (rawJson[cursor] !== ":") {
      i = parsedKey.nextIndex
      continue
    }
    cursor += 1
    while (cursor < rawJson.length && /\s/.test(rawJson[cursor] ?? "")) cursor += 1
    if (rawJson[cursor] === '"') {
      const parsedVal = decodeJsonStringAt(rawJson, cursor, parsedKey.value === key)
      if (parsedKey.value === key) return parsedVal?.value
      if (!parsedVal) return undefined
      i = parsedVal.nextIndex
      continue
    }
    i = cursor
  }
  return undefined
}

function readInputRecord(part: SessionMessageAssistantTool) {
  if (part.state.status === "streaming") return undefined
  return part.state.input
}

function readMetadataRecord(part: SessionMessageAssistantTool) {
  if (part.state.status === "streaming") return undefined
  return part.state.metadata
}

function readStringField(record: Record<string, unknown> | undefined, key: string) {
  const value = record?.[key]
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function readToolStringField(
  part: SessionMessageAssistantTool,
  keys: readonly string[],
  preserveWhitespace = false,
): string | undefined {
  if (part.state.status === "streaming") {
    for (const key of keys) {
      const val = extractStreamingJsonString(part.state.input, key)
      if (val === undefined) continue
      const candidate = preserveWhitespace ? val : val.trim()
      if (candidate.length > 0) return candidate
    }
    return undefined
  }
  const input = part.state.input
  for (const key of keys) {
    const val = input[key]
    if (typeof val !== "string") continue
    const candidate = preserveWhitespace ? val : val.trim()
    if (candidate.length > 0) return candidate
  }
  return undefined
}

function formatDurationMs(part: SessionMessageAssistantTool) {
  if (!part.time.completed) return undefined
  const start = part.time.ran ?? part.time.created
  const elapsed = Math.max(0, part.time.completed - start)
  if (elapsed < 1000) return `${elapsed}ms`
  return `${(elapsed / 1000).toFixed(1)}s`
}

function compactTarget(raw: string) {
  const singleLine = raw.replace(/\s+/g, " ").trim()
  if (singleLine.length <= 56) return singleLine
  return `${singleLine.slice(0, 53)}...`
}

function clampLine(raw: string, limit = 140) {
  const clean = raw.replace(/\r$/, "")
  if (clean.length <= limit) return clean
  return `${clean.slice(0, limit - 1)}…`
}

function splitContentLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\n+$/, "")
  if (!normalized) return []
  return normalized.split("\n")
}

function takeHead(lines: readonly ToolPreviewLine[], maxLines: number): FormattedToolPreview {
  if (lines.length <= maxLines) {
    return { lines: [...lines], truncatedCount: 0 }
  }
  return {
    lines: lines.slice(0, maxLines),
    truncatedCount: lines.length - maxLines,
  }
}

function takeTail(lines: readonly ToolPreviewLine[], maxLines: number, header?: string): FormattedToolPreview {
  if (lines.length <= maxLines) {
    return { header, lines: [...lines], truncatedCount: 0 }
  }
  return {
    header,
    lines: lines.slice(-maxLines),
    truncatedCount: lines.length - maxLines,
  }
}

type MetadataFileChange = {
  file: string
  patch: string
  additions?: number
  deletions?: number
}

function readMetadataFiles(part: SessionMessageAssistantTool): MetadataFileChange[] {
  const raw = readMetadataRecord(part)?.files
  if (!Array.isArray(raw)) return []
  const files: MetadataFileChange[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const file =
      readStringField(item, "file") ??
      readStringField(item, "relativePath") ??
      readStringField(item, "filePath")
    if (!file) continue
    const patch = typeof item.patch === "string" ? item.patch : ""
    const additions = typeof item.additions === "number" ? item.additions : undefined
    const deletions = typeof item.deletions === "number" ? item.deletions : undefined
    files.push({ file, patch, additions, deletions })
  }
  return files
}

function classifyDiffLines(patch: string): ToolPreviewLine[] {
  const lines: ToolPreviewLine[] = []
  for (const rawLine of splitContentLines(patch)) {
    if (
      rawLine.startsWith("Index:") ||
      rawLine.startsWith("====") ||
      rawLine.startsWith("--- ") ||
      rawLine.startsWith("+++ ")
    ) {
      continue
    }
    if (rawLine.startsWith("@@") || rawLine.startsWith("*** ")) {
      lines.push({ kind: "meta", text: clampLine(rawLine) })
      continue
    }
    if (rawLine.startsWith("+")) {
      lines.push({ kind: "add", text: clampLine(rawLine) })
      continue
    }
    if (rawLine.startsWith("-")) {
      lines.push({ kind: "remove", text: clampLine(rawLine) })
      continue
    }
    lines.push({ kind: "code", text: clampLine(rawLine) })
  }
  return lines
}

function readToolErrorText(part: SessionMessageAssistantTool): string | undefined {
  if (part.state.status !== "error") return undefined
  const message = part.state.error?.message
  return typeof message === "string" && message.trim() ? message : undefined
}

function readToolOutputText(part: SessionMessageAssistantTool): string | undefined {
  if (part.state.status !== "completed" && part.state.status !== "error") return undefined
  const content = part.state.content
  if (!Array.isArray(content)) return undefined
  const chunks: string[] = []
  for (const item of content) {
    if (item.type === "text" && item.text.trim()) chunks.push(item.text)
  }
  return chunks.length > 0 ? chunks.join("\n") : undefined
}

export function formatAssistantDisplay(raw: string): FormattedAssistantDisplay {
  const hasTasks = /```baton-tasks\b[\s\S]*?```|<baton-tasks>[\s\S]*?<\/baton-tasks>/i.test(raw)
  const hasVerdict = /```baton-verdict\b[\s\S]*?```|<baton-verdict>[\s\S]*?<\/baton-verdict>/i.test(raw)

  const tasksCard = hasTasks ? parseTasksFromResponse(raw) : undefined
  const verdictCard = hasVerdict ? parseVerdictFromResponse(raw) : undefined

  const strippedComplete = raw.replace(TASKS_BLOCK_RE, "").replace(VERDICT_BLOCK_RE, "")
  const pendingMatch = PENDING_FENCE_RE.exec(strippedComplete) ?? PENDING_XML_RE.exec(strippedComplete)
  const pendingTag = pendingMatch?.[1]?.toLowerCase()
  const pendingBlock = pendingTag === "tasks" || pendingTag === "verdict" ? pendingTag : undefined

  const cleaned = pendingMatch ? strippedComplete.slice(0, pendingMatch.index) : strippedComplete
  const body = cleaned.replace(/\n{3,}/g, "\n\n").trim()

  return {
    body,
    tasksCard: tasksCard && tasksCard.length > 0 ? tasksCard : undefined,
    verdictCard,
    pendingBlock,
  }
}

export function formatToolSummary(part: SessionMessageAssistantTool): FormattedToolSummary {
  const key = part.name.toLowerCase()
  const icon = (TOOL_GLYPHS[key] ?? (() => NF.cube))()
  const changedFiles = readMetadataFiles(part)
  let rawTarget =
    readToolStringField(part, ["filePath", "path", "command", "pattern", "query", "url"]) ?? ""

  if (key === "execute") {
    if (changedFiles.length === 1) {
      rawTarget = changedFiles[0]?.file ?? rawTarget
    } else if (changedFiles.length > 1) {
      rawTarget = `${changedFiles[0]?.file} (+${changedFiles.length - 1} more)`
    } else if (!rawTarget) {
      const code = readToolStringField(part, ["code"])
      if (code) {
        const firstLine = splitContentLines(code).find((line) => line.trim().length > 0)
        rawTarget = firstLine ? firstLine.trim() : "script"
      }
    }
  }

  const label = part.name
  const target = rawTarget ? compactTarget(rawTarget) : ""
  const durationLabel = formatDurationMs(part)
  const isFileEdit = FILE_EDIT_TOOLS.has(key) || (key === "execute" && changedFiles.length > 0)

  return {
    icon,
    label,
    target,
    durationLabel,
    isFileEdit,
    status: part.state.status,
  }
}

/** Builds a compact inline code/diff preview for live streaming and completed tool calls. */
export function formatToolCodePreview(
  part: SessionMessageAssistantTool,
  maxLines = 12,
): FormattedToolPreview | undefined {
  const limit = Math.max(2, maxLines)
  const key = part.name.toLowerCase()
  const streaming = part.state.status === "streaming"

  const metadataFiles = readMetadataFiles(part)
  if (metadataFiles.length > 0) {
    const lines: ToolPreviewLine[] = []
    for (const file of metadataFiles) {
      const counts =
        file.additions !== undefined || file.deletions !== undefined
          ? ` (+${file.additions ?? 0}/-${file.deletions ?? 0})`
          : ""
      lines.push({ kind: "meta", text: clampLine(`${file.file}${counts}`) })
      for (const diffLine of classifyDiffLines(file.patch)) {
        lines.push(diffLine)
      }
    }
    return takeHead(lines, limit)
  }

  if (key === "write") {
    const content = readToolStringField(part, ["content"], true)
    if (!content) return undefined
    const lines = splitContentLines(content).map((line): ToolPreviewLine => ({
      kind: "add",
      text: clampLine(`+ ${line}`),
    }))
    if (lines.length === 0) return undefined
    if (streaming) return takeTail(lines, limit, "Streaming file…")
    return takeHead(lines, limit)
  }

  if (key === "edit" || key === "multiedit") {
    let oldText = readToolStringField(part, ["oldString", "old_string"], true)
    let newText = readToolStringField(part, ["newString", "new_string"], true)
    if (!oldText && !newText) {
      const edits = readInputRecord(part)?.edits
      if (Array.isArray(edits) && isRecord(edits[0])) {
        oldText = readStringField(edits[0], "oldString") ?? readStringField(edits[0], "old_string")
        newText = readStringField(edits[0], "newString") ?? readStringField(edits[0], "new_string")
      }
    }
    const removed = oldText
      ? splitContentLines(oldText).map((line): ToolPreviewLine => ({
          kind: "remove",
          text: clampLine(`- ${line}`),
        }))
      : []
    const added = newText
      ? splitContentLines(newText).map((line): ToolPreviewLine => ({
          kind: "add",
          text: clampLine(`+ ${line}`),
        }))
      : []
    if (removed.length === 0 && added.length === 0) return undefined
    if (streaming && added.length > 0) {
      const remCap = Math.min(removed.length, Math.max(2, Math.floor(limit / 3)))
      const addCap = Math.max(2, limit - remCap)
      const combined = [...removed.slice(0, remCap), ...added.slice(-addCap)]
      return {
        header: "Streaming edit…",
        lines: combined,
        truncatedCount: Math.max(0, removed.length + added.length - combined.length),
      }
    }
    const remBudget = added.length > 0 ? Math.max(2, Math.floor(limit / 2)) : limit
    const shownRemoved = removed.slice(0, remBudget)
    const addBudget = Math.max(0, limit - shownRemoved.length)
    const shownAdded = added.slice(0, addBudget)
    const shown = [...shownRemoved, ...shownAdded]
    return {
      lines: shown,
      truncatedCount: Math.max(0, removed.length + added.length - shown.length),
    }
  }

  if (key === "apply_patch" || key === "patch") {
    const patchText = readToolStringField(part, ["patchText", "patch"], true)
    if (!patchText) return undefined
    const lines = classifyDiffLines(patchText)
    if (lines.length === 0) return undefined
    if (streaming) return takeTail(lines, limit, "Streaming patch…")
    return takeHead(lines, limit)
  }

  if (key === "execute") {
    const lines: ToolPreviewLine[] = []
    const toolCalls = readMetadataRecord(part)?.toolCalls
    if (Array.isArray(toolCalls)) {
      for (const call of toolCalls) {
        if (!isRecord(call)) continue
        const name = readStringField(call, "name") ?? readStringField(call, "tool")
        const target = readStringField(call, "target") ?? readStringField(call, "path") ?? ""
        if (name) lines.push({ kind: "meta", text: clampLine(`→ ${name}${target ? ` ${target}` : ""}`) })
      }
    }
    const code = readToolStringField(part, ["code"], true)
    const codeLines = code
      ? splitContentLines(code).map((line): ToolPreviewLine => ({ kind: "code", text: clampLine(line) }))
      : []
    const errorText = readToolErrorText(part)
    if (streaming && codeLines.length > 0) {
      return takeTail(codeLines, limit, "Streaming script…")
    }
    if (lines.length > 0) {
      if (errorText) {
        for (const errLine of splitContentLines(errorText).slice(0, 4)) {
          lines.push({ kind: "remove", text: clampLine(errLine) })
        }
      }
      return takeHead(lines, limit)
    }
    if (codeLines.length > 0) {
      return takeHead(codeLines, limit)
    }
    if (errorText) {
      return takeTail(
        splitContentLines(errorText).map((line): ToolPreviewLine => ({ kind: "remove", text: clampLine(line) })),
        Math.min(6, limit),
      )
    }
    return undefined
  }

  if (key === "bash" || key === "shell") {
    const command = readToolStringField(part, ["command"])
    const output = readToolOutputText(part) ?? readToolErrorText(part)
    const lines: ToolPreviewLine[] = []
    if (command && (command.includes("\n") || command.length > 56)) {
      lines.push({ kind: "meta", text: clampLine(`$ ${command.replace(/\s+/g, " ")}`) })
    }
    if (output) {
      const kind: ToolPreviewLineKind = part.state.status === "error" ? "remove" : "code"
      const tailBudget = Math.max(2, Math.min(6, limit - lines.length))
      const outLines = splitContentLines(output)
      const slice = outLines.slice(-tailBudget)
      for (const line of slice) {
        lines.push({ kind, text: clampLine(line) })
      }
      return {
        lines,
        truncatedCount: Math.max(0, outLines.length - slice.length),
      }
    }
    return lines.length > 0 ? { lines, truncatedCount: 0 } : undefined
  }

  const fallbackError = readToolErrorText(part)
  if (fallbackError) {
    return takeTail(
      splitContentLines(fallbackError).map((line): ToolPreviewLine => ({ kind: "remove", text: clampLine(line) })),
      Math.min(6, limit),
    )
  }

  return undefined
}

export function computeComposerHeight(text: string, width: number): number {
  if (!text) return 1
  const usableWidth = Math.max(16, width)
  const visualLines = text
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / usableWidth)), 0)
  return Math.min(4, Math.max(1, visualLines))
}

export function computeSplitGrow(bias: SplitBias): { orchestrator: number; coder: number } {
  if (bias === "orchestrator") return { orchestrator: 2, coder: 1 }
  if (bias === "coder") return { orchestrator: 1, coder: 2 }
  return { orchestrator: 1, coder: 1 }
}

export function computePaneLayout(input: {
  zoomTarget: ZoomTarget
  orchestratorCollapsed: boolean
  coderCollapsed: boolean
}): BatonPaneLayout {
  if (input.zoomTarget === "diff") {
    return {
      splitContainerVisible: false,
      dualCollapsedBar: false,
      drawerFullHeight: true,
      orchestrator: "hidden",
      coder: "hidden",
    }
  }
  if (input.zoomTarget === "orchestrator") {
    return {
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "expanded",
      coder: "hidden",
    }
  }
  if (input.zoomTarget === "coder") {
    return {
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "hidden",
      coder: "expanded",
    }
  }
  if (input.orchestratorCollapsed && input.coderCollapsed) {
    return {
      splitContainerVisible: false,
      dualCollapsedBar: true,
      drawerFullHeight: true,
      orchestrator: "collapsed",
      coder: "collapsed",
    }
  }
  return {
    splitContainerVisible: true,
    dualCollapsedBar: false,
    drawerFullHeight: false,
    orchestrator: input.orchestratorCollapsed ? "collapsed" : "expanded",
    coder: input.coderCollapsed ? "collapsed" : "expanded",
  }
}
