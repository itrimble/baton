/** About 50k tokens. A diff under this size reaches the reviewer whole. */
export const MAX_REVIEW_DIFF_CHARS = 200_000
const MAX_PANE_DIFF_CHARS = 4_000
const DIFF_OPEN = "\n```diff\n"
const DIFF_CLOSE = "\n```\n\n### Instructions"

/**
 * Fit a diff to the limit without hiding any file: small files stay whole, the largest are cut, and
 * the files that were cut are named so the reviewer knows to open them.
 */
export function fitReviewDiff(diff: string, maxChars = MAX_REVIEW_DIFF_CHARS): { diff: string; cutFiles: string[] } {
  const trimmed = diff.trim()
  if (trimmed.length <= maxChars) return { diff: trimmed || "(none)", cutFiles: [] }
  const sections = trimmed.split(/\n(?=diff --git )/)
  const limit = perFileLimit(
    sections.map((section) => section.length),
    maxChars,
  )
  return {
    diff: sections
      .map((section) =>
        section.length <= limit
          ? section
          : `${section.slice(0, limit)}\n... [${fileName(section)}: ${section.length - limit} more chars not shown]`,
      )
      .join("\n"),
    cutFiles: sections.filter((section) => section.length > limit).map(fileName),
  }
}

/** The reviewer gets the diff in its prompt; you already have it in the drawer, so the pane skips a large one. */
export function hidePromptDiff(prompt: string): string {
  const open = prompt.indexOf(DIFF_OPEN)
  const close = prompt.lastIndexOf(DIFF_CLOSE)
  if (open < 0 || close - open <= MAX_PANE_DIFF_CHARS) return prompt
  const chars = close - open - DIFF_OPEN.length
  return `${prompt.slice(0, open)}\n(${chars.toLocaleString("en-US")} characters of diff sent to the reviewer. Ctrl+D shows it.)${prompt.slice(close + "\n```".length)}`
}

/** The largest per-file size that keeps the total within the limit when smaller files stay whole. */
function perFileLimit(sizes: readonly number[], maxChars: number): number {
  const sorted = sizes.toSorted((a, b) => a - b)
  const used = sorted.map((_, index) => sorted.slice(0, index).reduce((sum, size) => sum + size, 0))
  const first = sorted.findIndex((size, index) => size > (maxChars - used[index]!) / (sorted.length - index))
  return first < 0 ? maxChars : Math.floor((maxChars - used[first]!) / (sorted.length - first))
}

function fileName(section: string): string {
  return /^diff --git .* b\/(.+)$/m.exec(section)?.[1] ?? "unnamed file"
}
