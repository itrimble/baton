import { afterEach, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import {
  CLAUDE_CLI_MODEL,
  CODEX_CLI_MODEL,
  GEMINI_CLI_MODEL,
  MCODE_MODEL,
} from "./subscriptions"
import {
  cliHarnessDisplayName,
  discoverCliHarnesses,
  getCliHarnessId,
  isCliHarnessModel,
  parseClaudeStreamEvent,
  parseCodexStreamEvent,
} from "./subscriptions"

const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baton-subs-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe("baton subscription CLI discovery and detection", () => {
  it("recognizes CLI harness models and display names", () => {
    expect(isCliHarnessModel(CLAUDE_CLI_MODEL)).toBe(true)
    expect(isCliHarnessModel(CODEX_CLI_MODEL)).toBe(true)
    expect(isCliHarnessModel(MCODE_MODEL)).toBe(true)
    expect(isCliHarnessModel(GEMINI_CLI_MODEL)).toBe(true)
    expect(isCliHarnessModel({ providerID: "lab", modelID: "qwen4" })).toBe(false)

    expect(getCliHarnessId(CLAUDE_CLI_MODEL)).toBe("claude")
    expect(getCliHarnessId(CODEX_CLI_MODEL)).toBe("codex")
    expect(cliHarnessDisplayName(CLAUDE_CLI_MODEL)).toBe("Claude Code")
    expect(cliHarnessDisplayName(CODEX_CLI_MODEL)).toBe("Codex CLI")
    expect(cliHarnessDisplayName(MCODE_MODEL)).toBe("MiniMax Code")
  })

  it("detects installed binaries and auth files without reading secrets", () => {
    const fakeHome = makeTempDir()
    fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, ".claude", ".credentials.json"),
      JSON.stringify({ accessToken: "SECRET_CLAUDE_TOKEN_NEVER_EXPOSED" }),
    )
    fs.mkdirSync(path.join(fakeHome, ".codex"), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, ".codex", "auth.json"),
      JSON.stringify({ token: "SECRET_CODEX_TOKEN_NEVER_EXPOSED" }),
    )

    const fakeWhich = (bin: string) => {
      if (bin === "claude") return "/usr/local/bin/claude"
      if (bin === "codex") return "/opt/homebrew/bin/codex"
      return null
    }

    const list = discoverCliHarnesses({ homeDir: fakeHome, which: fakeWhich })
    const serialized = JSON.stringify(list)
    expect(serialized).not.toContain("SECRET_")

    const claude = list.find((h) => h.id === "claude")!
    expect(claude.installed).toBe(true)
    expect(claude.authenticated).toBe(true)
    expect(claude.binaryPath).toBe("/usr/local/bin/claude")

    const codex = list.find((h) => h.id === "codex")!
    expect(codex.installed).toBe(true)
    expect(codex.authenticated).toBe(true)

    const gemini = list.find((h) => h.id === "gemini")!
    expect(gemini.installed).toBe(false)
    expect(gemini.authenticated).toBe(false)
  })
})

describe("baton subscription CLI stream parsers", () => {
  it("parses Claude Code stream-json assistant text, tools, and result telemetry", () => {
    const toolLine = JSON.stringify({
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Checking the diff now." },
          { type: "tool_use", name: "Read" },
        ],
      },
    })
    const parsedTool = parseClaudeStreamEvent(toolLine)
    expect(parsedTool?.assistantText).toBe("Checking the diff now.")
    expect(parsedTool?.toolLabel).toBe("[tool] Read")

    const resultLine = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "OK",
      ttft_ms: 1463,
      duration_ms: 1769,
      total_cost_usd: 0.55,
      usage: {
        input_tokens: 120,
        output_tokens: 45,
        output_tokens_details: { thinking_tokens: 12 },
      },
    })
    const parsedResult = parseClaudeStreamEvent(resultLine)
    expect(parsedResult?.finalResult).toBe("OK")
    expect(parsedResult?.ttftMs).toBe(1463)
    expect(parsedResult?.durationMs).toBe(1769)
    expect(parsedResult?.inputTokens).toBe(120)
    expect(parsedResult?.outputTokens).toBe(45)
    expect(parsedResult?.reasoningTokens).toBe(12)
    expect(parsedResult?.costUsd).toBe(0.55)

    const errLine = JSON.stringify({ type: "result", is_error: true, result: "Auth expired" })
    expect(parseClaudeStreamEvent(errLine)?.errorText).toBe("Auth expired")
  })

  it("parses Codex exec JSONL messages, tools, and turn usage", () => {
    const toolLine = JSON.stringify({
      type: "item.started",
      item: { id: "item_1", type: "command_execution", command: "cargo test" },
    })
    expect(parseCodexStreamEvent(toolLine)?.toolLabel).toBe("[tool] cargo test")

    const msgLine = JSON.stringify({
      type: "item.completed",
      item: { id: "item_2", type: "agent_message", text: "All tests passed." },
    })
    expect(parseCodexStreamEvent(msgLine)?.assistantText).toBe("All tests passed.")

    const usageLine = JSON.stringify({
      type: "turn.completed",
      usage: {
        input_tokens: 34217,
        cached_input_tokens: 5888,
        output_tokens: 215,
        reasoning_output_tokens: 40,
      },
    })
    const parsedUsage = parseCodexStreamEvent(usageLine)
    expect(parsedUsage?.inputTokens).toBe(34217)
    expect(parsedUsage?.outputTokens).toBe(215)
    expect(parsedUsage?.reasoningTokens).toBe(40)
  })
})
