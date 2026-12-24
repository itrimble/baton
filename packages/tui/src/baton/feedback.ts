const POINT = /(^|\s)(\d{1,2})[.)](?=\s+\S)/g
const FILE_OR_CALL =
  /(?<![\w/.`])(?:[\w@*.-]+\/)*[\w@*-]+(?:\.[\w-]+)*\.(?:tsx?|jsx?|mjs|cjs|json|css|html|md|py|sh|swift|rs|go|png|gd|toml|ya?ml)(?::\d+)?(?![\w/`])|(?<![\w.`])(?:[A-Za-z_$][\w$]*\.)*[A-Za-z_$][\w$]*\(\)/g

/**
 * Reviewers often send several fixes as one paragraph: "1) … 2) … 3) …". Put each on its own line, and mark file
 * names and calls as code when the reviewer marked none. Both the pane and the coder read the result.
 */
export function tidyFeedback(text: string): string {
  const listed = splitPoints(text.trim())
  return listed.includes("`") ? listed : listed.replace(FILE_OR_CALL, "`$&`")
}

/** How many numbered fixes the feedback holds, or 1 for plain text. */
export function countPoints(feedback: string): number {
  return Math.max(1, feedback.split("\n").filter((line) => /^\d+\. /.test(line)).length)
}

function splitPoints(text: string): string {
  if (text.includes("\n")) return text
  // Only numbers that count up from 1 are list markers, so "wait 2. Then" or "(0, 6.9)" stays as written.
  const points = [...text.matchAll(POINT)].reduce<{ start: number; body: number }[]>((found, match) => {
    if (Number(match[2]) !== found.length + 1) return found
    return [...found, { start: match.index, body: match.index + match[0].length }]
  }, [])
  if (points.length < 2) return text
  const intro = text.slice(0, points[0]!.start).trim()
  const items = points.map((point, index) => `${index + 1}. ${text.slice(point.body, points[index + 1]?.start).trim()}`)
  return [...(intro ? [intro, ""] : []), ...items].join("\n")
}
