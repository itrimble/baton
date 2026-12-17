import { afterEach, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import {
  NF,
  batonPassBanner,
  buildPipelineFrame,
  phaseTagline,
  providerIcon,
  renderBatonPassTrack,
  renderSparkline,
} from "./icons"
import {
  formatBytesGiB,
  formatContextKi,
  formatTokensCompact,
  formatTps,
  formatTtft,
  inferQuantization,
  parseLabRouterHealth,
  selectActiveHost,
} from "./telemetry"
import {
  discoverGlobalPlugins,
  discoverGlobalSkillSources,
  discoverHarnessConfigs,
  extractHarnessImportSuggestion,
  importPlugin,
  importSkillsFromSource,
} from "./import"

const tempDirs: string[] = []

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baton-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  delete process.env.BATON_ASCII
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe("baton nerd font icons and animations", () => {
  it("selects distinct provider icons and supports ASCII fallback", () => {
    const mcodeIcon = providerIcon({ providerID: "cli", modelID: "mcode" })
    const claudeCliIcon = providerIcon({ providerID: "cli", modelID: "claude" })
    const codexCliIcon = providerIcon({ providerID: "cli", modelID: "codex" })
    const geminiCliIcon = providerIcon({ providerID: "cli", modelID: "gemini" })
    const copilotIcon = providerIcon("github-copilot")
    const labIcon = providerIcon({ providerID: "lab", modelID: "halogen-qwen4-35b-a3b" })

    expect(new Set([mcodeIcon, claudeCliIcon, codexCliIcon, geminiCliIcon, copilotIcon, labIcon]).size).toBe(6)

    process.env.BATON_ASCII = "1"
    expect(providerIcon({ providerID: "cli", modelID: "mcode" })).toBe("CLI")
    expect(providerIcon({ providerID: "cli", modelID: "claude" })).toBe("Ant")
    expect(providerIcon({ providerID: "cli", modelID: "codex" })).toBe("OAI")
    expect(providerIcon({ providerID: "cli", modelID: "gemini" })).toBe("Gem")
    expect(providerIcon("github-copilot")).toBe("Cop")
    expect(providerIcon({ providerID: "lab", modelID: "halogen-qwen4" })).toBe("Lab")
    expect(NF.baton).toBe("*")
  })

  it("renders sparklines, relay tracks, banners, and taglines", () => {
    const spark = renderSparkline([10, 40, 80, 120], 4)
    expect(spark.length).toBe(4)
    expect(spark[0]).not.toBe(spark[3])

    const trackForward0 = renderBatonPassTrack(0, "to-coder", 10)
    const trackForward3 = renderBatonPassTrack(3, "to-coder", 10)
    expect(trackForward0).not.toBe(trackForward3)
    expect(trackForward0.length).toBe(10)

    const banner = batonPassBanner("coding", 2, "mcode", "qwen4")
    expect(banner).toContain("RELAY")
    expect(banner).toContain("mcode")
    expect(banner).toContain("qwen4")
    expect(phaseTagline("done", 0).length).toBeGreaterThan(5)
  })

  it("builds animated Baton Pipeline frames across startup and active phases", () => {
    const stages = new Set<string>()
    const connector0Frames = new Set<string>()
    for (let t = 0; t < 30; t++) {
      const f = buildPipelineFrame(t, "idle", 7)
      stages.add(f.activeStage)
      connector0Frames.add(f.connectors[0])
      expect(f.allComplete).toBe(false)
    }
    expect(stages.has("plan")).toBe(true)
    expect(stages.has("code")).toBe(true)
    expect(stages.has("test")).toBe(true)
    expect(stages.has("review")).toBe(true)
    expect(connector0Frames.size).toBeGreaterThan(2)

    expect(buildPipelineFrame(1, "planning", 7).activeStage).toBe("plan")
    expect(buildPipelineFrame(1, "coding", 7).activeStage).toBe("code")
    expect(buildPipelineFrame(1, "testing", 7).activeStage).toBe("test")
    expect(buildPipelineFrame(1, "reviewing", 7).activeStage).toBe("review")

    const done = buildPipelineFrame(0, "done", 7)
    expect(done.allComplete).toBe(true)
    expect(done.loopCaption).toContain("finish line")

    process.env.BATON_ASCII = "1"
    const asciiFrame = buildPipelineFrame(3, "idle", 7)
    expect(asciiFrame.connectors[0]).toContain("*")
  })
})

describe("baton telemetry formatting and lab-router health parser", () => {
  it("infers quantization tags and formats counters", () => {
    expect(inferQuantization("lab/qwen3-coder-Q4_K_M")).toBe("Q4_K_M")
    expect(inferQuantization("lab/model-MXFP4-v2")).toBe("FP4")
    expect(inferQuantization("lab/model-fp8")).toBe("FP8")
    expect(inferQuantization({ providerID: "cli", modelID: "mcode" })).toBe("SUB")
    expect(inferQuantization({ providerID: "cli", modelID: "claude" })).toBe("SUB")
    expect(inferQuantization({ providerID: "cli", modelID: "codex" })).toBe("SUB")
    expect(inferQuantization("claude-agent/claude-opus")).toBe("SUB")
    expect(inferQuantization("google-ai-plan/gemini")).toBe("SUB")
    expect(inferQuantization("github-copilot/gpt-4o")).toBe("SUB")
    expect(inferQuantization("anthropic/claude-sonnet-4")).toBe("API")
    expect(inferQuantization({ providerID: "lab", modelID: "halogen-qwen4-35b-a3b" })).toBe("GGUF")

    expect(formatBytesGiB(64 * 1024 * 1024 * 1024)).toBe("64.0G")
    expect(formatBytesGiB(120 * 1024 * 1024 * 1024)).toBe("120G")
    expect(formatTps(74.26)).toBe("74.3")
    expect(formatTtft(342)).toBe("342ms")
    expect(formatTtft(1520)).toBe("1.52s")
    expect(formatTokensCompact(2450)).toBe("2.5k")
    expect(formatContextKi(393216)).toBe("384k")
    expect(formatContextKi(524288)).toBe("512k")
    expect(formatContextKi(0)).toBe("0")
  })

  it("parses lab-router health payload cleanly", () => {
    const gib = 1024 * 1024 * 1024
    const snap = parseLabRouterHealth({
      fleet: {
        hosts: {
          strix1: { active: 1, tokens: 1200, kv_pool: 524288, kv_free: 327680, tps: 68.4 },
          strix2: { active: 0, tokens: 0, kv_pool: 524288, kv_free: 524288, tps: 0 },
        },
      },
      boxes: {
        strix1: { online: true, mode: "daily", gtt_total: 96 * gib, gtt_used: 48 * gib, daily: { model: "halogen-qwen4-35b-a3b" } },
        strix2: { online: false, mode: "sleep", gtt_total: 96 * gib, gtt_used: 0 },
      },
      models: [
        { id: "halogen-qwen4-35b-a3b", host: "strix1", ctx: 131072, engine: "llama.cpp-Q4_K_M", busy: true },
      ],
      in_flight: [{ model: "halogen-qwen4-35b-a3b", host: "strix1" }],
    })

    expect(snap.reachable).toBe(true)
    expect(snap.inFlightCount).toBe(1)
    expect(snap.hosts.length).toBe(2)

    const picked = selectActiveHost(snap, "halogen-qwen4-35b-a3b")
    expect(picked.host?.name).toBe("strix1")
    expect(picked.host?.kvUsedTokens).toBe(196608)
    expect(picked.host?.kvUsedPct).toBe(38)
    expect(picked.host?.gttUsedPct).toBe(50)
    expect(picked.model?.quant).toBe("Q4_K_M")
  })
})

describe("baton global skill, plugin, and harness importer", () => {
  it("discovers and symlinks global skills and plugins without touching sources", () => {
    const fakeHome = makeTempDir()
    const repoDir = makeTempDir()

    const claudeSkills = path.join(fakeHome, ".claude", "skills")
    fs.mkdirSync(path.join(claudeSkills, "alpha-skill"), { recursive: true })
    fs.writeFileSync(path.join(claudeSkills, "alpha-skill", "SKILL.md"), "# alpha\n")
    fs.mkdirSync(path.join(claudeSkills, "not-a-skill"), { recursive: true })

    const sources = discoverGlobalSkillSources(fakeHome)
    const claude = sources.find((s) => s.id === "claude")
    expect(claude?.exists).toBe(true)
    expect(claude?.skillCount).toBe(1)
    expect(claude?.skillNames).toEqual(["alpha-skill"])

    const targetSkills = path.join(repoDir, ".opencode", "skills")
    const first = importSkillsFromSource(claudeSkills, targetSkills)
    expect(first.imported).toEqual(["alpha-skill"])
    expect(fs.lstatSync(path.join(targetSkills, "alpha-skill")).isSymbolicLink()).toBe(true)

    const second = importSkillsFromSource(claudeSkills, targetSkills)
    expect(second.imported).toEqual([])
    expect(second.skipped).toEqual(["alpha-skill"])

    const ocPlugins = path.join(fakeHome, ".config", "opencode", "plugins")
    fs.mkdirSync(path.join(ocPlugins, "sample-plugin"), { recursive: true })
    fs.writeFileSync(path.join(ocPlugins, "installed_plugins.json.bak-123"), "{}")
    fs.writeFileSync(path.join(ocPlugins, "known_marketplaces.json"), "{}")
    fs.writeFileSync(path.join(ocPlugins, "blocklist.json"), "{}")
    fs.writeFileSync(path.join(ocPlugins, "up-to-date-pins.json"), "{}")
    fs.writeFileSync(path.join(ocPlugins, "plugin-directory-cache-v2.json"), "{}")
    fs.writeFileSync(path.join(ocPlugins, "plugin-directory-cache-v2.json.tmp.123"), "{}")
    fs.mkdirSync(path.join(ocPlugins, "cache"), { recursive: true })
    fs.mkdirSync(path.join(ocPlugins, "marketplaces"), { recursive: true })
    fs.mkdirSync(path.join(ocPlugins, "synced"), { recursive: true })
    fs.mkdirSync(path.join(ocPlugins, "data"), { recursive: true })
    fs.mkdirSync(path.join(ocPlugins, "store"), { recursive: true })
    const plugins = discoverGlobalPlugins(repoDir, fakeHome)
    expect(plugins.length).toBe(1)
    expect(plugins[0]?.name).toBe("sample-plugin")
    expect(plugins[0]?.alreadyInstalled).toBe(false)

    const linked = importPlugin(plugins[0]!, path.join(repoDir, ".opencode", "plugins"))
    expect(linked.status).toBe("imported")
    const pluginsAfter = discoverGlobalPlugins(repoDir, fakeHome)
    expect(pluginsAfter[0]?.alreadyInstalled).toBe(true)
  })

  it("extracts non-secret model/provider metadata from harness configs", () => {
    const fakeHome = makeTempDir()
    fs.mkdirSync(path.join(fakeHome, ".config", "opencode"), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, ".config", "opencode", "opencode.json"),
      JSON.stringify({
        model: "anthropic/claude-opus-4",
        small_model: "lab/halogen-qwen4-35b-a3b",
        provider: {
          lab: { options: { apiKey: "SECRET_SHOULD_NEVER_LEAK" } },
        },
        mcp: { github: { type: "local" } },
      }),
    )

    fs.mkdirSync(path.join(fakeHome, ".minimax"), { recursive: true })
    fs.writeFileSync(
      path.join(fakeHome, ".minimax", "config.yaml"),
      "model: MiniMax-M2.7\napi_key: SECRET_MCODE_KEY\n",
    )

    const summaries = discoverHarnessConfigs(fakeHome)
    const oc = summaries.find((s) => s.id === "opencode")!
    expect(oc.exists).toBe(true)
    expect(oc.mcpCount).toBe(1)
    expect(JSON.stringify(oc)).not.toContain("SECRET_")

    const suggestion = extractHarnessImportSuggestion(oc)
    expect(suggestion.orchestratorModel).toEqual({
      providerID: "anthropic",
      modelID: "claude-opus-4",
    })
    expect(suggestion.coderModel).toEqual({
      providerID: "lab",
      modelID: "halogen-qwen4-35b-a3b",
    })

    const mcode = summaries.find((s) => s.id === "mcode")!
    expect(JSON.stringify(mcode)).not.toContain("SECRET_")
    const mcodeSuggestion = extractHarnessImportSuggestion(mcode)
    expect(mcodeSuggestion.orchestratorModel?.providerID).toBe("cli")
    expect(mcodeSuggestion.orchestratorModel?.modelID).toBe("mcode")
  })
})
