import type { SessionMessageAssistantTool } from "@opencode/client"
import { NF } from "./icons"
import { parseTasksFromResponse, parseVerdictFromResponse } from "./prompts"
import type { BatonTask, BatonVerdict } from "./types"

export type SplitBias = "balanced" | "orchestrator" | "coder"
export type ZoomTarget = "none" | "orchestrator" | "coder" | "diff"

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
  bash: () => NF.terminal,
  shell: () => NF.terminal,
  grep: () => NF.lightbulb,
  glob: () => NF.folder,
  list: () => NF.folder,
  webfetch: () => NF.globe,
  websearch: () => NF.globe,
}

function readInputRecord(part: SessionMessageAssistantTool) {
  if (part.state.status === "streaming") return undefined
  return part.state.input
}

function readStringField(record: Record<string, unknown> | undefined, key: string) {
  const value = record?.[key]
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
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
  const input = readInputRecord(part)
  const rawTarget =
    readStringField(input, "filePath") ??
    readStringField(input, "path") ??
    readStringField(input, "command") ??
    readStringField(input, "pattern") ??
    readStringField(input, "query") ??
    readStringField(input, "url") ??
    ""

  const label = part.name
  const target = rawTarget ? compactTarget(rawTarget) : ""
  const durationLabel = formatDurationMs(part)
  const isFileEdit = FILE_EDIT_TOOLS.has(key)

  return {
    icon,
    label,
    target,
    durationLabel,
    isFileEdit,
    status: part.state.status,
  }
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
