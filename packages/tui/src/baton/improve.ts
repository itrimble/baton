import {
  MAX_IMPROVEMENTS,
  settledImprovements,
  type BatonMilestone,
  type BatonProject,
  type ProjectWork,
} from "./project"
import { cleanLine, parseJsonBlock, parseWork } from "./prompts"
import type { BatonSharedState } from "./types"

const MAX_PAST_IMPROVEMENTS = 60

/** Asks what to improve next, once everything asked for is built. */
export function buildImprovePrompt(project: BatonProject, state: Pick<BatonSharedState, "testStatus">): string {
  const past = settledImprovements(project)
  const list = (items: BatonMilestone[], empty: string) =>
    items.length > 0
      ? items
          .slice(-MAX_PAST_IMPROVEMENTS)
          .map((item) => `- ${item.title}${item.note ? ` (${cleanLine(item.note, 200)})` : ""}`)
      : [empty]
  return [
    "You are the **Cloud Orchestrator (Architect)**. Everything asked for is built, saved and checked. The person who asked is away and wants the work to keep getting better until they return. Choose what to improve next.",
    "Do NOT edit files.",
    "",
    "### What Was Asked For",
    project.goal.trim(),
    "",
    "### Built",
    ...list(
      project.milestones.filter((item) => item.status === "done" && !item.extra),
      "- The whole project",
    ),
    "",
    "### Improvements Already Made",
    ...list(
      past.filter((item) => item.status === "done"),
      "- None yet",
    ),
    "",
    "### Tried and Set Aside, Do Not Propose Again",
    ...list(
      past.filter((item) => item.status === "set_aside"),
      "- None",
    ),
    "",
    `### Test Status: ${state.testStatus.command ? `${state.testStatus.status.toUpperCase()} (\`${state.testStatus.command}\`)` : "NOT CONFIGURED"}`,
    "",
    "### Instructions",
    "Read the brief and the code. If the folder has screenshots or other output of the finished work, open the newest ones and judge what is really there. Passing checks prove that it runs, not that it is good.",
    "Judge it as a demanding first-time user would. Find the weakest things they would notice, such as something broken, confusing, ugly, dull or unfinished, and put the worst first.",
    `List at most ${MAX_IMPROVEMENTS}. Each one must stand on its own, change something the user can notice, fit in one sitting, stay within the limits set by the brief, and say how to tell that it worked. Do not list refactoring, documentation or tests for their own sake. Nothing may need money, an account, a new download, publishing or a decision that belongs to the user.`,
    "If nothing is worth doing, answer with an empty list. End your reply with a fenced `<baton-improve>` JSON block:",
    "```baton-improve",
    '{"next":[{"title":"Short name of the improvement","details":"What is weak now, what it should be, and how to check it"}]}',
    "```",
  ].join("\n")
}

export function parseImprovements(text: string): ProjectWork[] | undefined {
  const block = parseJsonBlock(text, "baton-improve")
  if (!block || typeof block !== "object" || !("next" in block) || !Array.isArray(block.next)) return undefined
  const next = block.next.flatMap((item) => parseWork(item) ?? [])
  return block.next.length > 0 && next.length === 0 ? undefined : next
}
