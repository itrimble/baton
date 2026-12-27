import { describe, expect, it } from "bun:test"
import { buildArchitectReviewPrompt } from "./prompts"
import { fitReviewDiff, hidePromptDiff } from "./review-diff"
import { createInitialBatonState } from "./types"

function file(name: string, chars: number) {
  return `diff --git a/${name} b/${name}\n+${"x".repeat(chars)}END-${name}`
}

describe("baton review diff", () => {
  it("sends a 142,000 character diff whole", () => {
    const diff = [file("a.js", 71_000), file("b.js", 71_000)].join("\n")
    const prompt = buildArchitectReviewPrompt("goal", { ...createInitialBatonState(), diff })
    expect(prompt).toContain(diff)
    expect(prompt).not.toContain("too large")
  })

  it("keeps small files whole and names the ones it cuts", () => {
    const fitted = fitReviewDiff([file("big.js", 5_000), file("small.js", 100), file("last.js", 5_000)].join("\n"), 2_000)
    expect(fitted.cutFiles).toEqual(["big.js", "last.js"])
    expect(fitted.diff).toContain("END-small.js")
    expect(fitted.diff).toContain("diff --git a/last.js b/last.js")
    expect(fitted.diff).not.toContain("END-big.js")
    expect(fitted.diff.length).toBeLessThan(2_200)
  })

  it("tells the reviewer to open files that were cut", () => {
    const prompt = buildArchitectReviewPrompt("goal", { ...createInitialBatonState(), diff: file("huge.js", 300_000) })
    expect(prompt).toContain("Open these files before you decide: huge.js")
  })

  it("leaves a large diff out of the pane but keeps the rest of the prompt", () => {
    const state = createInitialBatonState()
    const shown = hidePromptDiff(buildArchitectReviewPrompt("goal", { ...state, diff: file("a.js", 50_000) }))
    expect(shown.length).toBeLessThan(2_000)
    expect(shown).toContain("characters of diff sent to the reviewer")
    expect(shown).toContain("### Instructions")
    const small = buildArchitectReviewPrompt("goal", { ...state, diff: file("a.js", 50) })
    expect(hidePromptDiff(small)).toBe(small)
  })
})
