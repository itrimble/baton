import { describe, expect, it } from "bun:test"
import {
  computeMedian,
  formatDurationCompact,
  measureStreamTps,
  parseLabRouterHealth,
  parseLabRouterModels,
  renderMeterBar,
  formatReadout,
} from "./telemetry"

describe("baton telemetry meters and lab-router parsers", () => {
  it("renders shaded meter bars with clamping and ASCII fallback", () => {
    const prev = process.env.BATON_ASCII
    process.env.BATON_ASCII = ""
    try {
      expect(renderMeterBar(0, 10)).toBe("░░░░░░░░░░")
      expect(renderMeterBar(50, 10)).toBe("█████░░░░░")
      expect(renderMeterBar(140, 6)).toBe("██████")
      expect(renderMeterBar(undefined, 4)).toBe("░░░░")

      process.env.BATON_ASCII = "1"
      expect(renderMeterBar(50, 6)).toBe("###---")
    } finally {
      if (prev === undefined) delete process.env.BATON_ASCII
      else process.env.BATON_ASCII = prev
    }
  })

  it("reports no speed for a reply that arrives all at once", () => {
    expect(measureStreamTps({ chars: 18_000, firstChars: 18_000, streamMs: 5 })).toBeUndefined()
    expect(measureStreamTps({ chars: 18_000, firstChars: 18_000, streamMs: 9_000 })).toBeUndefined()
    expect(measureStreamTps({ chars: 18_000, firstChars: 9_000, streamMs: 5 })).toBeUndefined()
    expect(measureStreamTps({ chars: 4_100, firstChars: 100, streamMs: 10_000 })).toBe(100)
  })

  it("computes medians and compact durations", () => {
    expect(computeMedian([])).toBeUndefined()
    expect(computeMedian([71, 88, 77])).toBe(77)
    expect(computeMedian([70, 90, 80, 100])).toBe(85)

    expect(formatDurationCompact(undefined)).toBe("--")
    expect(formatDurationCompact(401)).toBe("401ms")
    expect(formatDurationCompact(9400)).toBe("9.4s")
    expect(formatDurationCompact(75_000)).toBe("1m15s")
  })

  it("parses lab-router /health coordination, boxes, locks, memory free counts, and models", () => {
    const gib = 1024 * 1024 * 1024
    const snapshot = parseLabRouterHealth({
      coordination: { coordinator: "strix1", mode: "shared", healthy: true },
      fleet: {
        hosts: {
          strix1: { active: 1, tokens: 2048, kv_pool: 524288, kv_free: 262144, tps: 112.4, samples: 4 },
        },
      },
      boxes: {
        strix1: {
          online: true,
          mode: "regular",
          lock: "",
          lock_raw: "",
          bench: [],
          loading: [],
          rpc_worker: "inactive",
          gtt_total: 120 * gib,
          gtt_used: 36 * gib,
        },
        strix2: {
          online: true,
          mode: "bench",
          lock: "bench: llama-bench",
          bench: ["llama-bench"],
          rpc_worker: "active",
          gtt_total: 120 * gib,
          gtt_used: 60 * gib,
        },
      },
      models: [
        {
          id: "halogen-qwen4-35b-a3b",
          host: "strix1",
          port: 18102,
          ctx: 393216,
          engine: "Halogen",
          vision: true,
          busy: true,
        },
      ],
      in_flight: [{ id: "req-1", model: "halogen-qwen4-35b-a3b", host: "strix1" }],
      loads: ["qwen4-35b-a3b-q8"],
    })

    expect(snapshot.coordinator).toEqual({ host: "strix1", mode: "shared", healthy: true })
    expect(snapshot.inFlightCount).toBe(1)
    expect(snapshot.inFlightDetails.length).toBe(1)
    expect(snapshot.loadingModels).toEqual(["qwen4-35b-a3b-q8"])

    const strix1 = snapshot.hosts.find((h) => h.name === "strix1")
    expect(strix1?.mode).toBe("regular")
    expect(strix1?.lock).toBeUndefined()
    expect(strix1?.kvUsedPct).toBe(50)
    expect(strix1?.gttUsedPct).toBe(30)
    expect(strix1?.gttFreeBytes).toBe(84 * gib)
    expect(strix1?.rpcWorker).toBe("inactive")

    const strix2 = snapshot.hosts.find((h) => h.name === "strix2")
    expect(strix2?.mode).toBe("bench")
    expect(strix2?.lock).toBe("bench: llama-bench")
    expect(strix2?.bench).toEqual(["llama-bench"])

    expect(snapshot.models[0]?.status).toBe("working")
    expect(snapshot.models[0]?.vision).toBe(true)
    expect(snapshot.models[0]?.port).toBe(18102)
  })

  it("parses lab-router /v1/models catalog statuses, hosts, and sampling recipes", () => {
    const models = parseLabRouterModels({
      object: "list",
      data: [
        {
          id: "halogen-qwen4-35b-a3b",
          owned_by: "strix1, strix2 (Halogen)",
          context_length: 393216,
          status: "running",
          hosts: ["strix1", "strix2"],
          vision: true,
          recipe: {
            source: "card",
            sampling: { temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0.0 },
            reasoning_effort: "high",
            max_tokens_default: 65536,
          },
        },
        {
          id: "mellum",
          owned_by: "strix1, strix2 (llama.cpp)",
          context_length: 65536,
          status: "unavailable",
          hosts: ["strix1", "strix2"],
          vision: false,
        },
      ],
    })

    expect(models.length).toBe(2)
    expect(models[0]?.status).toBe("ready")
    expect(models[0]?.engine).toBe("Halogen")
    expect(models[0]?.hosts).toEqual(["strix1", "strix2"])
    expect(models[0]?.recipe).toEqual({
      temperature: 1.0,
      topP: 0.95,
      topK: 20,
      minP: 0.0,
      reasoningEffort: "high",
      maxTokensDefault: 65536,
      source: "card",
    })
    expect(models[1]?.status).toBe("unavailable")
  })
})

describe("header readout", () => {
  const input = {
    folder: "build-qwen4",
    host: "strix1",
    tps: 122,
    promptTps: 3544,
    firstTokenMs: 678,
    kvUsed: 176 * 1024,
    kvTotal: 512 * 1024,
    context: 384 * 1024,
    quant: "GGUF",
    memoryUsed: 35 * 1024 ** 3,
    memoryTotal: 116 * 1024 ** 3,
  }
  it("labels every number", () => {
    const line = formatReadout(input, 200)
    for (const text of [
      "writing 122 tok/s",
      "reading 3,544 tok/s",
      "first word 678ms",
      "cache 176k of 512k",
      "context 384k",
    ])
      expect(line).toContain(text)
    expect(line).toContain("(30%)")
  })
  it("drops the least useful numbers first and leaves out missing ones", () => {
    const narrow = formatReadout(input, 90)
    expect(narrow.length).toBeLessThanOrEqual(90)
    expect(narrow).toContain("writing 122 tok/s")
    expect(narrow).not.toContain("GGUF")
    expect(formatReadout({ folder: "app", host: "mac" }, 90)).not.toContain("--")
  })
})
