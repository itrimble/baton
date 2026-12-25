import { afterEach, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { filterSlashCommands, resolveSlashCommand } from "./commands"
import {
  isComputePeer,
  labHostProviderID,
  matchMachineQuery,
  mergeMachines,
  modelForMachine,
  normalizeOpenAiBaseUrl,
  parseOllamaTags,
  parseTailscaleStatus,
  readConfiguredLocalProviders,
  slugifyMachineId,
  upsertOpenCodeRemoteProvider,
} from "./machines"
import { parseLabRouterHealth, selectActiveHost, shouldKeepLabSnapshot } from "./telemetry"

const tempDirs: string[] = []

function makeTempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "baton-machines-test-"))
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

describe("tailscale discovery and endpoint normalization", () => {
  it("parses tailscale status JSON and filters compute peers", () => {
    const peers = parseTailscaleStatus({
      Self: {
        HostName: "MBP-M4Max",
        DNSName: "mbp-m4max-1.tail3ca47a.ts.net.",
        TailscaleIPs: ["100.98.101.19", "fd7a:115c:a1e0::c33:6514"],
        OS: "macOS",
        Online: true,
      },
      Peer: {
        "node-strix1": {
          HostName: "strix1",
          DNSName: "strix1.tail3ca47a.ts.net.",
          TailscaleIPs: ["100.102.46.20"],
          OS: "linux",
          Online: true,
        },
        "node-strix2": {
          HostName: "strix2",
          DNSName: "strix2.tail3ca47a.ts.net.",
          TailscaleIPs: ["100.89.232.26"],
          OS: "linux",
          Online: true,
        },
        "node-mini": {
          HostName: "m4-mini",
          DNSName: "m4-mini.tail3ca47a.ts.net.",
          TailscaleIPs: ["100.120.153.82"],
          OS: "macOS",
          Online: true,
        },
        "node-phone": {
          HostName: "iphone182",
          DNSName: "iphone182.tail3ca47a.ts.net.",
          TailscaleIPs: ["100.118.72.108"],
          OS: "iOS",
          Online: true,
        },
      },
    })

    expect(peers.length).toBe(5)
    expect(peers[0]?.isSelf).toBe(true)
    expect(peers[0]?.dnsName).toBe("mbp-m4max-1.tail3ca47a.ts.net")

    const compute = peers.filter(isComputePeer)
    expect(compute.map((p) => p.hostName)).toEqual(["MBP-M4Max", "strix1", "strix2", "m4-mini"])
  })

  it("normalizes OpenAI-compatible base URLs and parses Ollama tags", () => {
    expect(normalizeOpenAiBaseUrl("strix1:8080")).toBe("http://strix1:8080/v1")
    expect(normalizeOpenAiBaseUrl("http://100.120.153.82:11434")).toBe("http://100.120.153.82:11434/v1")
    expect(normalizeOpenAiBaseUrl("https://m4-mini.tail3ca47a.ts.net/v1/")).toBe(
      "https://m4-mini.tail3ca47a.ts.net/v1",
    )
    expect(normalizeOpenAiBaseUrl("ftp://bad-host")).toBeUndefined()
    expect(normalizeOpenAiBaseUrl("")).toBeUndefined()

    expect(slugifyMachineId("MBP M4 Max")).toBe("mbp-m4-max")
    expect(
      parseOllamaTags({
        models: [{ name: "qwen3:30b" }, { model: "gemma3:4b" }, { name: "qwen3:30b" }],
      }),
    ).toEqual(["qwen3:30b", "gemma3:4b"])
  })
})

describe("machine merging, query matching, telemetry pinning, and opencode.json updates", () => {
  it("merges lab-router, tailscale peers, local providers, and custom machines cleanly", () => {
    const gib = 1024 * 1024 * 1024
    const labRouter = parseLabRouterHealth({
      boxes: {
        strix1: { online: true, gtt_total: 96 * gib, gtt_used: 48 * gib, daily: { model: "halogen-qwen4-35b-a3b" } },
        strix2: { online: true, gtt_total: 96 * gib, gtt_used: 24 * gib, daily: { model: "halogen-qwen4-35b-a3b" } },
      },
      fleet: {
        hosts: {
          strix1: { active: 1, tps: 71.2, kv_pool: 524288, kv_free: 400000 },
          strix2: { active: 0, tps: 68.4, kv_pool: 524288, kv_free: 524288 },
        },
      },
      models: [{ id: "halogen-qwen4-35b-a3b", host: "strix1", ctx: 393216, busy: true }],
    })

    const tailscalePeers = parseTailscaleStatus({
      Self: {
        HostName: "MBP-M4Max",
        DNSName: "mbp-m4max-1.tail3ca47a.ts.net.",
        TailscaleIPs: ["100.98.101.19"],
        OS: "macOS",
        Online: true,
      },
      Peer: {
        s1: { HostName: "strix1", DNSName: "strix1.tail3ca47a.ts.net.", TailscaleIPs: ["100.102.46.20"], OS: "linux", Online: true },
        s2: { HostName: "strix2", DNSName: "strix2.tail3ca47a.ts.net.", TailscaleIPs: ["100.89.232.26"], OS: "linux", Online: true },
        m: { HostName: "m4-mini", DNSName: "m4-mini.tail3ca47a.ts.net.", TailscaleIPs: ["100.120.153.82"], OS: "macOS", Online: true },
        off: { HostName: "neo", DNSName: "neo-1.tail3ca47a.ts.net.", TailscaleIPs: ["100.68.156.107"], OS: "macOS", Online: false },
      },
    })

    const merged = mergeMachines({
      tailscalePeers,
      labRouter,
      configuredProviders: [
        { id: "lab", name: "Strix lab", baseURL: "http://127.0.0.1:18150/v1", models: ["halogen-qwen4-35b-a3b"] },
        { id: "omlx-local", name: "oMLX Local", baseURL: "http://127.0.0.1:8000/v1", models: ["qwen-3.8-27b"] },
      ],
      customMachines: [{ id: "custom-desk", name: "desk-gpu", baseURL: "http://100.99.1.2:8080/v1" }],
      localHostname: "MBP-M4Max",
    })

    const strix1 = merged.find((m) => m.name === "strix1")
    expect(strix1?.address).toBe("100.102.46.20")
    expect(strix1?.sources).toEqual(["lab-router", "tailscale"])
    expect(strix1?.providerID).toBe("lab")
    expect(merged.filter((m) => m.name === "strix1").length).toBe(1)

    expect(matchMachineQuery(merged, "strix2")?.name).toBe("strix2")
    expect(matchMachineQuery(merged, "mbp")?.name).toBe("MBP-M4Max")
    expect(matchMachineQuery(merged, "mini")?.name).toBe("m4-mini")
    expect(matchMachineQuery(merged, "omlx-local")?.providerID).toBe("omlx-local")

    const pickedHost = selectActiveHost(labRouter, "halogen-qwen4-35b-a3b", "strix2")
    expect(pickedHost.host?.name).toBe("strix2")
  })

  it("upserts remote OpenCode provider settings without overwriting existing keys", () => {
    const fakeHome = makeTempHome()
    const configDir = path.join(fakeHome, ".config", "opencode")
    fs.mkdirSync(configDir, { recursive: true })
    fs.writeFileSync(
      path.join(configDir, "opencode.json"),
      JSON.stringify({ model: "anthropic/claude-sonnet-4", providers: { existing: { name: "KeepMe" } } }, null, 2),
      "utf8",
    )

    upsertOpenCodeRemoteProvider({
      providerID: "baton-m4-mini",
      name: "m4-mini (ollama)",
      baseURL: "http://100.120.153.82:11434/v1",
      models: ["qwen3:30b"],
      homeDir: fakeHome,
    })

    const raw = JSON.parse(fs.readFileSync(path.join(configDir, "opencode.json"), "utf8")) as {
      model: string
      providers: Record<string, unknown>
    }
    expect(raw.model).toBe("anthropic/claude-sonnet-4")
    expect(raw.providers.existing).toEqual({ name: "KeepMe" })

    const loaded = readConfiguredLocalProviders(fakeHome)
    const remote = loaded.find((p) => p.id === "baton-m4-mini")
    expect(remote?.baseURL).toBe("http://100.120.153.82:11434/v1")
    expect(remote?.models).toEqual(["qwen3:30b"])
  })

  it("resolves /machines and aliases via slash command registry", () => {
    expect(resolveSlashCommand("machines")?.name).toBe("machines")
    expect(resolveSlashCommand("host")?.name).toBe("machines")
    expect(resolveSlashCommand("tailscale")?.name).toBe("machines")
    expect(resolveSlashCommand("remote")?.name).toBe("machines")
    expect(filterSlashCommands("/mach", 5).map((cmd) => cmd.name)).toContain("machines")
  })
})

describe("switching between lab-router boxes", () => {
  function labHome() {
    const home = makeTempHome()
    const dir = path.join(home, ".config", "opencode")
    fs.mkdirSync(dir, { recursive: true })
    const lab = {
      name: "Lab",
      settings: { baseURL: "http://127.0.0.1:18150/v1", apiKey: "lab" },
      models: { qwen: { modelID: "qwen", limit: { context: 393216, output: 32768 } } },
    }
    fs.writeFileSync(path.join(dir, "opencode.json"), JSON.stringify({ providers: { lab } }), "utf8")
    return { home, file: path.join(dir, "opencode.json"), lab }
  }

  it("gives each box its own provider that names the box and keeps the model details", () => {
    const { home, file, lab } = labHome()
    for (const host of ["strix1", "strix2"]) {
      upsertOpenCodeRemoteProvider({
        providerID: labHostProviderID(host),
        name: host,
        baseURL: "http://127.0.0.1:18150/v1",
        models: ["qwen"],
        labHost: host,
        homeDir: home,
      })
    }
    const { providers } = JSON.parse(fs.readFileSync(file, "utf8"))
    expect(providers["lab-strix1"].headers).toEqual({ "x-lab-host": "strix1" })
    expect(providers["lab-strix2"].headers).toEqual({ "x-lab-host": "strix2" })
    expect(providers["lab-strix2"].models.qwen.limit.context).toBe(393216)
    expect(providers["lab-strix2"].settings.apiKey).toBe("lab")
    expect(providers.lab).toEqual(lab)
  })

  it("does not list the per-box providers as extra machines", () => {
    const { home } = labHome()
    upsertOpenCodeRemoteProvider({
      providerID: "lab-strix2",
      name: "strix2",
      baseURL: "http://127.0.0.1:18150/v1",
      models: ["qwen"],
      labHost: "strix2",
      homeDir: home,
    })
    const labRouter = parseLabRouterHealth({
      boxes: { strix1: { online: true }, strix2: { online: true } },
      models: [{ id: "qwen", host: "strix1" }, { id: "deepseek", host: "strix2" }],
    })
    const machines = mergeMachines({
      tailscalePeers: [],
      labRouter,
      configuredProviders: readConfiguredLocalProviders(home),
      customMachines: [],
      localHostname: "mac",
    })
    expect(machines.map((machine) => machine.name)).toEqual(["strix1", "strix2"])
    const [one, two] = machines
    expect(modelForMachine(one!, undefined, "qwen")).toBe("qwen")
    expect(modelForMachine(two!, undefined, "qwen")).toBe("deepseek")
    expect(modelForMachine(two!, "asked", "qwen")).toBe("asked")
  })

  it("picks a loaded model over an everyday model that is not loaded on that box", () => {
    const labRouter = parseLabRouterHealth({
      boxes: { strix2: { online: true, daily: { model: "qwen" } } },
      models: [{ id: "deepseek", host: "strix2" }],
    })
    const [two] = mergeMachines({
      tailscalePeers: [],
      labRouter,
      configuredProviders: [],
      customMachines: [],
      localHostname: "mac",
    })
    expect(two!.models).toEqual(["deepseek", "qwen"])
    expect(modelForMachine(two!, undefined, "qwen")).toBe("deepseek")
  })

  it("sends work to the router's API, not its status page, when no lab provider is set up", () => {
    const boxes = (url: string) =>
      mergeMachines({
        tailscalePeers: [],
        labRouter: parseLabRouterHealth({ boxes: { strix2: { online: true } } }, url),
        configuredProviders: [],
        customMachines: [],
        localHostname: "mac",
      }).map((machine) => machine.baseURL)
    expect(boxes("http://127.0.0.1:18150/health")).toEqual(["http://127.0.0.1:18150/v1"])
    expect(boxes("http://lab.local:9000/router/health")).toEqual(["http://lab.local:9000/router/v1"])
  })

  it("rides out a slow status check, but not a real outage", () => {
    const good = parseLabRouterHealth({ boxes: { strix1: { online: true } } })
    const missed = { ...good, reachable: false, hosts: [] }
    expect(shouldKeepLabSnapshot(good, missed, good.fetchedAt + 5_000)).toBe(true)
    expect(shouldKeepLabSnapshot(good, missed, good.fetchedAt + 60_000)).toBe(false)
    expect(shouldKeepLabSnapshot(good, good, good.fetchedAt + 5_000)).toBe(false)
  })
})
