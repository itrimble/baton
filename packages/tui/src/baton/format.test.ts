import { describe, expect, it } from "bun:test"
import type { JsonValue, SessionMessageAssistantTool } from "@opencode/client"
import { filterSlashCommands, resolveSlashCommand } from "./commands"
import {
  computeComposerHeight,
  computePaneLayout,
  computeSplitGrow,
  extractStreamingJsonString,
  formatAssistantDisplay,
  formatToolCodePreview,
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
      state: { status: "streaming", input: '{"command":"bun test"}' },
    }
    const streamSummary = formatToolSummary(streamingTool)
    expect(streamSummary.isFileEdit).toBe(false)
    expect(streamSummary.target).toBe("bun test")
    expect(streamSummary.durationLabel).toBeUndefined()
  })

  it("extracts partial streaming tool targets and live code previews across write, edit, execute, and bash", () => {
    const partialJson = '{"path":"src/game/Snow.ts","content":"line 1\\nline 2\\nline 3\\nline 4'
    expect(extractStreamingJsonString(partialJson, "path")).toBe("src/game/Snow.ts")
    expect(extractStreamingJsonString(partialJson, "content")).toBe("line 1\nline 2\nline 3\nline 4")

    const streamingWrite: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-write-stream",
      name: "write",
      time: { created: 1000 },
      state: { status: "streaming", input: partialJson },
    }
    expect(formatToolSummary(streamingWrite).target).toBe("src/game/Snow.ts")
    expect(formatToolSummary(streamingWrite).isFileEdit).toBe(true)
    const writePreview = formatToolCodePreview(streamingWrite, 2)
    expect(writePreview?.header).toBe("Streaming file…")
    expect(writePreview?.truncatedCount).toBe(2)
    expect(writePreview?.lines).toEqual([
      { kind: "add", text: "+ line 3" },
      { kind: "add", text: "+ line 4" },
    ])

    const completedEdit: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-edit-patch",
      name: "edit",
      time: { created: 1000, ran: 1010, completed: 1250 },
      state: {
        status: "completed",
        input: { path: "src/game/World.ts" },
        content: [{ type: "text", text: "updated" }],
        metadata: {
          files: [
            {
              file: "src/game/World.ts",
              additions: 1,
              deletions: 1,
              patch: "@@ -10,3 +10,3 @@\n const fps = 60\n-const snow = false\n+const snow = true",
            },
          ],
        },
      },
    }
    const editPreview = formatToolCodePreview(completedEdit, 10)
    expect(editPreview?.lines).toEqual([
      { kind: "meta", text: "src/game/World.ts (+1/-1)" },
      { kind: "meta", text: "@@ -10,3 +10,3 @@" },
      { kind: "code", text: " const fps = 60" },
      { kind: "remove", text: "-const snow = false" },
      { kind: "add", text: "+const snow = true" },
    ])

    const streamingEdit: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-edit-stream",
      name: "edit",
      time: { created: 1000 },
      state: {
        status: "streaming",
        input: '{"path":"src/a.ts","oldString":"a()","newString":"b()\\nc()',
      },
    }
    expect(formatToolCodePreview(streamingEdit, 6)?.lines).toEqual([
      { kind: "remove", text: "- a()" },
      { kind: "add", text: "+ b()" },
      { kind: "add", text: "+ c()" },
    ])

    const completedExecute: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-exec",
      name: "execute",
      time: { created: 1000, ran: 1010, completed: 1500 },
      state: {
        status: "completed",
        input: { code: "await edit('src/game/Input.ts')" },
        content: [{ type: "text", text: "done" }],
        metadata: {
          files: [{ file: "src/game/Input.ts", additions: 2, deletions: 1, patch: "+fixed()\n-old()" }],
        },
      },
    }
    const execSummary = formatToolSummary(completedExecute)
    expect(execSummary.isFileEdit).toBe(true)
    expect(execSummary.target).toBe("src/game/Input.ts")
    expect(execSummary.label).toBe("edit")
    expect(formatToolCodePreview(completedExecute, 6)?.lines[1]).toEqual({ kind: "add", text: "+fixed()" })

    const bashDone: SessionMessageAssistantTool = {
      type: "tool",
      id: "t-bash-done",
      name: "bash",
      time: { created: 1000, ran: 1010, completed: 1400 },
      state: {
        status: "completed",
        input: { command: "bun test src/game/Input.test.ts --reporter=verbose --timeout=5000" },
        content: [{ type: "text", text: "running\n46 pass\n0 fail" }],
      },
    }
    const bashPreview = formatToolCodePreview(bashDone, 6)
    expect(bashPreview?.lines[0]?.kind).toBe("meta")
    expect(bashPreview?.lines.at(-1)).toEqual({ kind: "code", text: "0 fail" })
  })

  it("names what a script did instead of showing its first line", () => {
    const script = (metadata: Record<string, JsonValue>, output: string): SessionMessageAssistantTool => ({
      type: "tool",
      id: "t-script",
      name: "execute",
      time: { created: 1000, ran: 1000, completed: 1072 },
      state: {
        status: "completed",
        input: { code: "// @input: cmd <<'ENDCMD'\ncd /repo\nwc -l src/*.js\nENDCMD" },
        content: [{ type: "text", text: output }],
        metadata,
      },
    })
    const shell = script(
      { toolCalls: [{ tool: "shell", input: { command: "cd /repo\necho '=== cap ==='\nwc -l src/*.js | tail -8" } }] },
      "Logs:\n=== cap ===\n 598 src/engine.js\nPASS picture is not black",
    )
    expect(formatToolSummary(shell)).toMatchObject({
      label: "shell",
      target: "wc -l src/*.js | tail -8",
      isFileEdit: false,
    })
    expect(formatToolCodePreview(shell, 12)?.lines.map((line) => line.text)).toEqual([
      "=== cap ===",
      " 598 src/engine.js",
      "PASS picture is not black",
    ])

    const edit = script(
      {
        toolCalls: [
          { tool: "read", input: { path: "src/ai.js" } },
          { tool: "write", input: { path: "src/ai.js" } },
        ],
      },
      "Logs:\nOK",
    )
    expect(formatToolSummary(edit)).toMatchObject({ label: "write", target: "src/ai.js", isFileEdit: true })
    expect(formatToolCodePreview(edit, 12)?.lines.map((line) => line.text)).toEqual([
      "→ read src/ai.js",
      "→ write src/ai.js",
      "OK",
    ])
    expect(formatToolSummary(script({}, "")).target).toBe("wc -l src/*.js")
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
    expect(resolveSlashCommand("collapse")?.name).toBe("collapse")
    expect(resolveSlashCommand("expand")?.name).toBe("collapse")
    expect(resolveSlashCommand("think")?.name).toBe("thinking")
    expect(resolveSlashCommand("accept")?.name).toBe("keep")
    expect(resolveSlashCommand("revert")?.name).toBe("revert")

    expect(filterSlashCommands("/zoo", 5).map((cmd) => cmd.name)).toContain("zoom")
    expect(filterSlashCommands("/spl", 5).map((cmd) => cmd.name)).toContain("split")
    expect(filterSlashCommands("/col", 5).map((cmd) => cmd.name)).toContain("collapse")
    expect(filterSlashCommands("/exp", 5).map((cmd) => cmd.name)).toContain("collapse")
    expect(resolveSlashCommand("exit")?.name).toBe("exit")
    expect(resolveSlashCommand("quit")?.name).toBe("exit")
    expect(resolveSlashCommand("q")?.name).toBe("exit")
    expect(filterSlashCommands("/qu", 5).map((cmd) => cmd.name)).toContain("exit")
  })

  it("computes pane render modes across collapse and zoom states", () => {
    expect(computePaneLayout({ zoomTarget: "none", orchestratorCollapsed: false, coderCollapsed: false })).toEqual({
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "expanded",
      coder: "expanded",
    })
    expect(computePaneLayout({ zoomTarget: "none", orchestratorCollapsed: true, coderCollapsed: false })).toEqual({
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "collapsed",
      coder: "expanded",
    })
    expect(computePaneLayout({ zoomTarget: "none", orchestratorCollapsed: false, coderCollapsed: true })).toEqual({
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "expanded",
      coder: "collapsed",
    })
    expect(computePaneLayout({ zoomTarget: "none", orchestratorCollapsed: true, coderCollapsed: true })).toEqual({
      splitContainerVisible: false,
      dualCollapsedBar: true,
      drawerFullHeight: true,
      orchestrator: "collapsed",
      coder: "collapsed",
    })
    expect(
      computePaneLayout({ zoomTarget: "orchestrator", orchestratorCollapsed: true, coderCollapsed: true }),
    ).toEqual({
      splitContainerVisible: true,
      dualCollapsedBar: false,
      drawerFullHeight: false,
      orchestrator: "expanded",
      coder: "hidden",
    })
    expect(computePaneLayout({ zoomTarget: "diff", orchestratorCollapsed: false, coderCollapsed: false })).toEqual({
      splitContainerVisible: false,
      dualCollapsedBar: false,
      drawerFullHeight: true,
      orchestrator: "hidden",
      coder: "hidden",
    })
  })
})
