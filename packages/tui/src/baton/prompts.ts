import { tidyFeedback } from "./feedback"
import { MAX_MILESTONES, type BatonMilestone, type BatonProject, type ProjectAudit } from "./project"
import { fitReviewDiff } from "./review-diff"
import type { BatonSharedState, BatonTask, BatonTaskStatus, BatonVerdict, BatonVerdictDecision } from "./types"

const MAX_TEST_OUTPUT_CHARS = 6_000
const MAX_SUGGESTION_CHARS = 300

function truncateBlock(text: string, maxChars: number, label: string): string {
  const trimmed = text.trim()
  if (!trimmed) return "(none)"
  if (trimmed.length <= maxChars) return trimmed
  const head = trimmed.slice(0, maxChars)
  return `${head}\n... [${label} truncated: ${trimmed.length - maxChars} chars omitted]`
}

function formatTaskList(tasks: readonly BatonTask[]): string {
  if (tasks.length === 0) return "- (no structured tasks yet)"
  return tasks
    .map((task) => {
      const marker =
        task.status === "done"
          ? "[x]"
          : task.status === "in_progress"
            ? "[~]"
            : task.status === "failed"
              ? "[!]"
              : "[ ]"
      return `- ${marker} (${task.id}) ${task.title}${task.notes ? ` — ${task.notes}` : ""}`
    })
    .join("\n")
}

/**
 * Aider-inspired Architect prompt: the Cloud Orchestrator inspects context read-only,
 * describes the architectural plan, and emits a structured <baton-tasks> block.
 */
export function buildArchitectPlanPrompt(
  goal: string,
  repoContext: string,
  options: { offerMilestones?: boolean; lastFeedback?: string } = {},
): string {
  return [
    "You are the **Cloud Orchestrator (Architect)** in Baton's Architect/Editor workflow.",
    "Do NOT edit, write, or create any files directly. Your job is to design the solution in plain language for the Local Coder (Editor) to implement.",
    "",
    "### User Goal",
    goal.trim(),
    "",
    "### Repository Context",
    repoContext.trim() || "(current working tree)",
    "",
    ...(options.lastFeedback?.trim()
      ? [
          "### Last Try",
          "The previous plan for this goal ran out of review rounds. Its edits are still in the working tree. Find out why it failed and plan a different way through. The last review said:",
          options.lastFeedback.trim(),
          "",
        ]
      : []),
    ...(options.offerMilestones
      ? [
          "### One Job or a Whole Project",
          "If the goal asks for a whole project that needs several separate milestones, such as building everything in a brief, do not plan the work yet. Reply with only this block, in build order, using the brief's own milestones if it has them. Read the project first and mark milestones that are already finished as `done`:",
          "```baton-milestones",
          '[{"id":"M1","title":"Movement and collision","details":"What must work when it is finished","status":"done"},{"id":"M2","title":"Doors and pickups","details":"What must work when it is finished","status":"pending"}]',
          "```",
          "Anything smaller is one job, including a goal that names a single milestone. For one job, ignore this section and follow the instructions below.",
          "",
        ]
      : []),
    "### Instructions",
    "1. Briefly inspect only what you need (read-only) to understand the relevant files, constraints, and edge cases.",
    "2. Write a concise, unambiguous implementation plan describing exact files to change, intended behavior, boundary cases, and checks to preserve.",
    "3. End your reply with a fenced `<baton-tasks>` JSON block listing 1 to 6 concrete tasks for the Local Coder:",
    "```baton-tasks",
    '[{"id":"t1","title":"Short imperative task"}]',
    "```",
  ].join("\n")
}

/**
 * Aider-inspired Editor prompt: the Local Coder receives the Architect's plan,
 * the active task queue, and any Orchestrator review findings or failing test output.
 */
export function buildCoderEditorPrompt(
  goal: string,
  architectPlan: string,
  state: Pick<BatonSharedState, "round" | "maxRounds" | "tasks" | "testStatus">,
  feedback?: string,
): string {
  const parts = [
    `You are the **Local Coder (Editor)** in Baton's Architect/Editor workflow (Round ${state.round} of ${state.maxRounds}).`,
    "Your job is to implement the Architect's plan cleanly in the workspace using your editing tools. Keep changes minimal and strictly aligned with the plan.",
    "",
    "### User Goal",
    goal.trim(),
    "",
    "### Architect Plan",
    architectPlan.trim() || "(follow the user goal above)",
    "",
    "### Task Queue",
    formatTaskList(state.tasks),
  ]

  if (feedback?.trim()) {
    parts.push("", "### Orchestrator Review Feedback to Address", feedback.trim())
  }

  if (state.testStatus.status === "failed" && state.testStatus.command) {
    parts.push(
      "",
      `### Failing Test Output (\`${state.testStatus.command}\`, exit ${state.testStatus.exitCode ?? "?"})`,
      "```",
      truncateBlock(state.testStatus.output, MAX_TEST_OUTPUT_CHARS, "test output"),
      "```",
    )
  }

  parts.push(
    "",
    "### Instructions",
    "Apply the needed edits to the codebase, verify syntax/imports where helpful, and summarize what you changed and which files were touched.",
  )
  return parts.join("\n")
}

/**
 * Architect review prompt: packages Baton's Shared State Object (tasks, unified diff, test status)
 * so the Cloud Orchestrator can approve, request revisions, or stop.
 */
export function buildArchitectReviewPrompt(
  goal: string,
  state: Pick<BatonSharedState, "round" | "maxRounds" | "tasks" | "diff" | "diffStats" | "testStatus">,
): string {
  const testHeader = state.testStatus.command
    ? `${state.testStatus.status.toUpperCase()} (\`${state.testStatus.command}\`, exit ${state.testStatus.exitCode ?? "n/a"})`
    : "NOT CONFIGURED"
  const review = fitReviewDiff(state.diff)

  return [
    `You are the **Cloud Orchestrator (Reviewer)** reviewing Round ${state.round} of ${state.maxRounds}.`,
    "Do NOT edit files directly. Evaluate the Local Coder's unified diff and test status against the user goal and task queue.",
    "",
    "### User Goal",
    goal.trim(),
    "",
    "### Task Queue",
    formatTaskList(state.tasks),
    "",
    `### Test Status: ${testHeader}`,
    ...(state.testStatus.output.trim()
      ? ["```", truncateBlock(state.testStatus.output, MAX_TEST_OUTPUT_CHARS, "test output"), "```"]
      : []),
    "",
    `### Unified Diff (${state.diffStats.files} files, +${state.diffStats.additions} -${state.diffStats.deletions})`,
    "```diff",
    review.diff,
    "```",
    "",
    "### Instructions",
    ...(review.cutFiles.length > 0
      ? [`The diff was too large to send whole. Open these files before you decide: ${review.cutFiles.join(", ")}`]
      : []),
    "Review correctness, edge cases, and test results. End your reply with a fenced `<baton-verdict>` JSON block:",
    "```baton-verdict",
    '{"decision":"approve","summary":"Concise 1-line summary","feedback":"1. `src/file.js`: what to fix\\n2. `src/other.js`: what to fix","next":"One short prompt the user could send next","taskUpdates":[{"id":"t1","status":"done"}]}',
    "```",
    'Allowed `decision` values: `"approve"`, `"revise"`, or `"stop"`.',
    "`feedback` is for `revise`: a numbered list, one fix per line separated by \\n, with file names and code in backticks. Leave it empty when you approve.",
    "`next` is the single most useful next step for this project, written as a plain-language instruction under 200 characters. Do not repeat finished work.",
  ].join("\n")
}

/** The final check: is everything the project asked for there? Only files the last check wrote can still be uncommitted. */
export function buildProjectAuditPrompt(
  project: BatonProject,
  state: Pick<BatonSharedState, "testStatus" | "diff">,
): string {
  const { testStatus } = state
  const uncommitted = fitReviewDiff(state.diff)
  return [
    "You are the **Cloud Orchestrator (Reviewer)**. Every milestone of this project is built and saved. Check the finished project against what was asked for.",
    "Do NOT edit files. Read the brief and the code yourself; the milestone list alone proves nothing.",
    "",
    "### What Was Asked For",
    project.goal.trim(),
    "",
    "### Milestones Built",
    ...project.milestones.map((milestone) => `- ${milestone.id} ${milestone.title}`),
    "",
    `### Test Status: ${testStatus.command ? `${testStatus.status.toUpperCase()} (\`${testStatus.command}\`)` : "NOT CONFIGURED"}`,
    ...(testStatus.output.trim()
      ? ["```", truncateBlock(testStatus.output, MAX_TEST_OUTPUT_CHARS, "test output"), "```"]
      : []),
    "",
    ...(state.diff.trim()
      ? [
          "### Not Committed Yet",
          "```diff",
          uncommitted.diff,
          "```",
          ...(uncommitted.cutFiles.length > 0
            ? [`Cut short, open these files: ${uncommitted.cutFiles.join(", ")}`]
            : []),
          "",
        ]
      : []),
    "### Instructions",
    "List only things that were asked for and are missing or broken, or a failing check. Do not add ideas of your own. End your reply with a fenced `<baton-audit>` JSON block, with an empty list when nothing is missing:",
    "```baton-audit",
    '{"missing":[{"title":"Short name of the missing work","details":"What must work when it is finished"}]}',
    "```",
  ].join("\n")
}

const MAX_TITLE_CHARS = 120
const MAX_DETAIL_CHARS = 1_000

/** Two or more milestones, or undefined when the reply plans a single job. */
export function parseMilestones(text: string): BatonMilestone[] | undefined {
  const list = parseJsonBlock(text, "baton-milestones")
  if (!Array.isArray(list)) return undefined
  const milestones = list.slice(0, MAX_MILESTONES).flatMap((item, index): BatonMilestone[] => {
    const work = parseWork(item)
    if (!work) return []
    const record = item as Record<string, unknown>
    const id = typeof record.id === "string" ? cleanLine(record.id, 12) : ""
    return [{ id: id || `M${index + 1}`, ...work, status: record.status === "done" ? "done" : "pending" }]
  })
  if (milestones.length < 2) return undefined
  // Progress is tracked by id, so a repeated one is numbered again.
  const unique = new Set(milestones.map((milestone) => milestone.id)).size === milestones.length
  return unique ? milestones : milestones.map((milestone, index) => ({ ...milestone, id: `M${index + 1}` }))
}

export function parseAudit(text: string): ProjectAudit | undefined {
  const block = parseJsonBlock(text, "baton-audit")
  if (!block || typeof block !== "object" || !("missing" in block) || !Array.isArray(block.missing)) return undefined
  const missing = block.missing.flatMap((item) => parseWork(item) ?? [])
  // An entry that can't be read must not turn into "nothing is missing".
  return block.missing.length > 0 && missing.length === 0 ? undefined : { missing }
}

function parseWork(item: unknown): Pick<BatonMilestone, "title" | "details"> | undefined {
  if (!item || typeof item !== "object") return undefined
  const { title, details } = item as Record<string, unknown>
  const name = typeof title === "string" ? cleanLine(title, MAX_TITLE_CHARS) : ""
  if (!name) return undefined
  const more = typeof details === "string" ? details.trim().slice(0, MAX_DETAIL_CHARS) : ""
  return more ? { title: name, details: more } : { title: name }
}

function cleanLine(raw: string, max: number): string {
  return raw.replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim().slice(0, max)
}

function parseJsonBlock(text: string, tagName: string): unknown {
  const block = extractJsonBlock(text, tagName)
  if (!block) return undefined
  try {
    return JSON.parse(block)
  } catch {
    return undefined
  }
}

const VALID_TASK_STATUSES = new Set<BatonTaskStatus>(["pending", "in_progress", "done", "failed"])
const VALID_DECISIONS = new Set<BatonVerdictDecision>(["approve", "revise", "stop"])

function extractJsonBlock(text: string, tagName: string): string | undefined {
  const fencedPattern = new RegExp("```" + tagName + "\\s*\\n([\\s\\S]*?)```", "i")
  const fenced = fencedPattern.exec(text)
  if (fenced?.[1]) return fenced[1].trim()

  const xmlPattern = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, "i")
  const xml = xmlPattern.exec(text)
  if (xml?.[1]) return xml[1].trim()
  return undefined
}

function normalizeTaskItem(item: unknown, index: number): BatonTask | undefined {
  if (typeof item === "string" && item.trim()) {
    return { id: `t${index + 1}`, title: item.trim(), status: "pending" }
  }
  if (!item || typeof item !== "object") return undefined
  const record = item as Record<string, unknown>
  const title = typeof record.title === "string" ? record.title.trim() : ""
  if (!title) return undefined
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : `t${index + 1}`
  const status =
    typeof record.status === "string" && VALID_TASK_STATUSES.has(record.status as BatonTaskStatus)
      ? (record.status as BatonTaskStatus)
      : "pending"
  const notes = typeof record.notes === "string" && record.notes.trim() ? record.notes.trim() : undefined
  return notes ? { id, title, status, notes } : { id, title, status }
}

/**
 * Extracts Baton tasks from an Architect response.
 * Supports ```baton-tasks / <baton-tasks> JSON blocks and falls back to markdown checklists/numbered steps.
 */
export function parseTasksFromResponse(text: string): BatonTask[] {
  const block = extractJsonBlock(text, "baton-tasks")
  if (block) {
    try {
      const parsed: unknown = JSON.parse(block)
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { tasks?: unknown }).tasks)
          ? (parsed as { tasks: unknown[] }).tasks
          : undefined
      if (list) {
        const tasks = list.map(normalizeTaskItem).filter((task): task is BatonTask => task !== undefined)
        if (tasks.length > 0) return tasks
      }
    } catch {
      // Fall through to markdown extraction if the model emitted malformed JSON.
    }
  }

  const fallback: BatonTask[] = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    const match = /^(?:[-*]\s+\[[ xX~!]\]\s+|[-*]\s+|\d+\.\s+)(.+)$/.exec(trimmed)
    if (!match?.[1]) continue
    const title = match[1].replace(/\*\*/g, "").trim()
    if (!title || title.length > 180) continue
    fallback.push({ id: `t${fallback.length + 1}`, title, status: "pending" })
    if (fallback.length >= 6) break
  }
  return fallback
}

/**
 * Extracts a structured Architect review verdict without ever throwing on malformed replies.
 */
/** The composer runs text starting with "/" as a command (/test runs a shell), so a model may not suggest one. */
function parseSuggestion(raw: string): string | undefined {
  const text = raw.replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim().slice(0, MAX_SUGGESTION_CHARS)
  return text && !text.startsWith("/") ? text : undefined
}

export function parseVerdictFromResponse(text: string): BatonVerdict {
  const block = extractJsonBlock(text, "baton-verdict")
  if (block) {
    try {
      const parsed = JSON.parse(block) as Record<string, unknown>
      const decisionRaw = typeof parsed.decision === "string" ? parsed.decision.trim().toLowerCase() : ""
      const decision: BatonVerdictDecision = VALID_DECISIONS.has(decisionRaw as BatonVerdictDecision)
        ? (decisionRaw as BatonVerdictDecision)
        : "revise"
      const summary =
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : decision === "approve"
            ? "Orchestrator approved the changes."
            : "Orchestrator requested revisions."
      const feedback = typeof parsed.feedback === "string" ? tidyFeedback(parsed.feedback) : ""
      const next = typeof parsed.next === "string" ? parseSuggestion(parsed.next) : undefined
      const taskUpdates = Array.isArray(parsed.taskUpdates)
        ? parsed.taskUpdates
            .map((entry) => {
              if (!entry || typeof entry !== "object") return undefined
              const row = entry as Record<string, unknown>
              if (
                typeof row.id === "string" &&
                typeof row.status === "string" &&
                VALID_TASK_STATUSES.has(row.status as BatonTaskStatus)
              ) {
                return { id: row.id, status: row.status as BatonTaskStatus }
              }
              return undefined
            })
            .filter((entry): entry is { id: string; status: BatonTaskStatus } => entry !== undefined)
        : undefined
      return { decision, summary, feedback, next, taskUpdates }
    } catch {
      // Fall through to heuristic parsing.
    }
  }

  const trimmed = text.trim()
  const lower = trimmed.toLowerCase()
  const decision: BatonVerdictDecision =
    /\b(approve|approved|lgtm|looks good)\b/.test(lower) &&
    !/\b(revise|reject|fail|fix|issue|bug|not approved)\b/.test(lower)
      ? "approve"
      : /\bstop\b/.test(lower) && /\bblocker\b/.test(lower)
        ? "stop"
        : "revise"

  const firstLine = trimmed.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "Review completed."
  return {
    decision,
    summary: firstLine.slice(0, 160),
    feedback: decision === "approve" ? "" : trimmed.slice(0, 1200),
  }
}
