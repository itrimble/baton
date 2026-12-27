import { describe, expect, it } from "bun:test"
import { countPoints, tidyFeedback } from "./feedback"
import { buildCoderEditorPrompt, parseVerdictFromResponse } from "./prompts"
import { createInitialBatonState } from "./types"

const RUN_ON =
  "1) src/atmosphere.js: accept optional parent in halo() so the halo attaches to ferry instead of floating at world (0, 6.9, 6.5) as seen in shots/M5.png. 2) src/ui_modals.js: update .sel classes in place; keep src/ui_modals.js <= 600 lines. 3) src/save.js: reset n.flinchT = 0. 4) src/ai.js: keep src/ai.js <= 600 lines. 5) src/items.js & src/main.js: sync cancelSway(). 6) index.html: stop the wrap. Re-verify src/*.js and pass npm run check."

describe("review feedback", () => {
  it("puts each numbered fix on its own line and leaves other numbers alone", () => {
    const tidy = tidyFeedback(RUN_ON)
    expect(tidy.split("\n")).toHaveLength(6)
    expect(countPoints(tidy)).toBe(6)
    expect(tidy).toContain("(0, 6.9, 6.5)")
    expect(tidy).toContain("<= 600 lines.")
    expect(tidy).toStartWith("1. `src/atmosphere.js`: accept optional parent in `halo()` so")
    expect(tidy).toContain("`shots/M5.png`.")
    expect(tidy).toContain("`src/*.js`")
  })

  it("keeps lists and code marks the reviewer already wrote", () => {
    const listed = "1. src/a.js: fix `put(term.x)`.\n2. Re-run `npm run check`."
    expect(tidyFeedback(listed)).toBe(listed)
    expect(tidyFeedback("Wait 2. Then retry in 3) steps.")).toBe("Wait 2. Then retry in 3) steps.")
    expect(tidyFeedback("Return 0 when empty")).toBe("Return 0 when empty")
    expect(countPoints("Return 0 when empty")).toBe(1)
  })

  it("reaches the coder already split", () => {
    const block = JSON.stringify({ decision: "revise", summary: "Fix six things", feedback: RUN_ON })
    const verdict = parseVerdictFromResponse(`\`\`\`baton-verdict\n${block}\n\`\`\``)
    expect(buildCoderEditorPrompt("goal", "plan", createInitialBatonState(), verdict.feedback)).toContain(
      "\n2. `src/ui_modals.js`: update",
    )
  })
})
