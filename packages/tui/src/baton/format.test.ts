import { describe, expect, it } from "bun:test"
import type { SessionMessageAssistantTool } from "@opencode/client"
import { filterSlashCommands, resolveSlashCommand } from "./commands"
import {
  computeComposerHeight,
  computeSplitGrow,
  formatAssistantDisplay,
  formatToolSummary,
} from "./format"
import { parseLlamaCppMetrics, parseOllamaPs, parseOpenAiModels } from "./telemetry"

describe("baton output formatting and layout helpers", () => {
  it("extracts tasks and verdict cards cleanly while stripping raw JSON fences", () => {
    const raw = `Plan ready for execution.

\`\`\`baton-tasks
[
  { "id": "t1", "title": "Fix wrapping header", "status": "done" },
  { "id": "t2", "title": "Add zoom mode", "status": "in_progress" }
]
\`\`\`

\`\`\`baton-verdict
{
  "decision": "approve",
  "summary": "All layout tests pass.",
  "feedback": "Clean header and footer behavior."
}
\`\`\``

    const formatted = formatAssistantDisplay(raw)
    expect(formatted.body).toBe("Plan ready for execution.")
    expect(formatted.pendingBlock).toBeUndefined()
    expect(formatted.tasksCard?.length).toBe(2)
    expect(formatted.tasksCard?.[0]?.title).toBe("Fix wrapping header")
    expect(formatted.verdictCard?.decision).toBe("approve")
    expect(formatted.verdictCard?.summary).toBe("All layout tests pass.")
  })

  it("supports XML baton blocks and hides incomplete streaming JSON tails", () => {
    const xmlRaw = `Checking workspace.
<baton-tasks>[{"id":"t1","title":"Check telemetry","status":"pending"}]</baton-tasks>`
    const xmlFormatted = formatAssistantDisplay(xmlRaw)
    expect(xmlFormatted.body).toBe("Checking workspace.")
    expect(xmlFormatted.tasksCard?.[0]?.id).toBe("t1")

    const partial = `Drafting plan now.\n\n\`\`\`baton-tasks\n[{ "id": "t1", "title": "Half typed`
    const streamingFormatted = formatAssistantDisplay(partial)
    expect(streamingFormatted.body).toBe("Drafting plan now.")
    expect(streamingFormatted.pendingBlock).toBe("tasks")
    expect(streamingFormatted.tasksCard).toBeUndefined()
  })

  it("formats tool call summaries and flags file edits", () => {
    const editTool: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-edit",
      name: "edit",
      time: { created: 1000, ran: 1000, completed: 2400 },
      state: {
        status: "completed",
        input: { filePath: "packages/tui/src/routes/baton/index.tsx" },
        content: [{ type: "text", text: "ok" }],
      },
    }
    const summary = formatToolSummary(editTool)
    expect(summary.isFileEdit).toBe(true)
    expect(summary.durationLabel).toBe("1.4s")
    expect(summary.target).toBe("packages/tui/src/routes/baton/index.tsx")

    const streamingTool: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-bash",
      name: "bash",
      time: { created: 1000 },
      state: { status: "streaming", input: "{\"command\":\"bun test\"}" },
    }
    const streamSummary = formatToolSummary(streamingTool)
    expect(streamSummary.isFileEdit).toBe(false)
    expect(streamSummary.target).toBe("")
    expect(streamSummary.durationLabel).toBeUndefined()
  })

  it("computes bounded composer heights and split pane grow factors", () => {
    expect(computeComposerHeight("", 60)).toBe(1)
    expect(computeComposerHeight("short prompt", 60)).toBe(1)
    expect(computeComposerHeight("a\nb\nc", 60)).toBe(3)
    expect(computeComposerHeight("a\nb\nc\nd\ne\nf", 60)).toBe(4)
    expect(computeComposerHeight("x".repeat(90), 40)).toBe(3)

    expect(computeSplitGrow("balanced")).toEqual({ orchestrator: 1, coder: 1 })
    expect(computeSplitGrow("orchestrator")).toEqual({ orchestrator: 2, coder: 1 })
    expect(computeSplitGrow("coder")).toEqual({ orchestrator: 1, coder: 2 })
  })
})

describe("baton local engine probing parsers and new slash commands", () => {
  it("parses llama-server Prometheus metrics, ollama ps, and OpenAI /v1/models", () => {
    const prom = `
# HELP llamacpp:predicted_tokens_seconds Average token generation speed
llamacpp:predicted_tokens_seconds 68.42
llamacpp:prompt_tokens_seconds 412.5
llamacpp:kv_cache_usage_ratio 0.375
llamacpp:requests_processing 1
`
    expect(parseLlamaCppMetrics(prom)).toEqual({
      tps: 68.42,
      promptTps: 412.5,
      kvUsedPct: 38,
      activeCount: 1,
    })

    const gib = 1024 * 1024 * 1024
    const ollama = parseOllamaPs({
      models: [
        {
          name: "qwen3-coder:30b",
          size: 20 * gib,
          size_vram: 18 * gib,
          context_length: 65536,
          details: { quantization_level: "Q4_K_M" },
        },
      ],
    })
    expect(ollama.host?.online).toBe(true)
    expect(ollama.host?.gttUsedPct).toBe(90)
    expect(ollama.models[0]?.quant).toBe("Q4_K_M")

    const models = parseOpenAiModels(
      { data: [{ id: "qwen2.5-coder-32b-q4_k_m", max_model_len: 131072 }] },
      "lmstudio",
      "lm-studio",
    )
    expect(models.length).toBe(1)
    expect(models[0]?.ctx).toBe(131072)
    expect(models[0]?.quant).toBe("Q4_K_M")
  })

  it("resolves and filters zoom, split, thinking, keep, and revert slash commands", () => {
    expect(resolveSlashCommand("zoom")?.name).toBe("zoom")
    expect(resolveSlashCommand("split")?.name).toBe("split")
    expect(resolveSlashCommand("think")?.name).toBe("thinking")
    expect(resolveSlashCommand("accept")?.name).toBe("keep")
    expect(resolveSlashCommand("revert")?.name).toBe("revert")

    expect(filterSlashCommands("/zoo", 5).map((cmd) => cmd.name)).toContain("zoom")
    expect(filterSlashCommands("/spl", 5).map((cmd) => cmd.name)).toContain("split")
  })
})
