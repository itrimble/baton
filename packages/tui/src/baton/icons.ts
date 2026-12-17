import type { BatonPhase, ModelSelection } from "./types"

function isAsciiFallback() {
  return process.env.BATON_ASCII === "1"
}

function glyph(nf: string, ascii: string) {
  return isAsciiFallback() ? ascii : nf
}

export const NF = {
  get baton() {
    return glyph("\uf0e7", "*")
  },
  get orchestrator() {
    return glyph("\uf0e8", "O")
  },
  get coder() {
    return glyph("\uf121", "C")
  },
  get terminal() {
    return glyph("\uf120", ">_")
  },
  get spark() {
    return glyph("\uf06d", "~")
  },
  get chip() {
    return glyph("\uf2db", "#")
  },
  get kv() {
    return glyph("\uf1c0", "KV")
  },
  get speed() {
    return glyph("\uf0e4", "t/s")
  },
  get clock() {
    return glyph("\uf017", "ms")
  },
  get quant() {
    return glyph("\uf02b", "Q")
  },
  get host() {
    return glyph("\uf108", "@")
  },
  get folder() {
    return glyph("\uf07c", "/")
  },
  get skill() {
    return glyph("\uf02d", "S")
  },
  get plugin() {
    return glyph("\uf1e6", "P")
  },
  get settings() {
    return glyph("\uf013", "*")
  },
  get check() {
    return glyph("\uf00c", "OK")
  },
  get fail() {
    return glyph("\uf00d", "X")
  },
  get branch() {
    return glyph("\ue0a0", "git")
  },
  get stats() {
    return glyph("\uf080", "stats")
  },
  get rocket() {
    return glyph("\uf135", "^")
  },
  get globe() {
    return glyph("\uf0ac", "net")
  },
  get lightbulb() {
    return glyph("\uf0eb", "?")
  },
  get cube() {
    return glyph("\uf1b2", "[]")
  },
  get flask() {
    return glyph("\uf0c3", "lab")
  },
  get google() {
    return glyph("\uf1a0", "G")
  },
  get key() {
    return glyph("\uf084", "KEY")
  },
  get badge() {
    return glyph("\uf02e", "SUB")
  },
}

const PROVIDER_PATTERNS: Array<{ match: RegExp; nf: string; ascii: string }> = [
  { match: /(anthropic|claude)/i, nf: "\uf0eb", ascii: "Ant" },
  { match: /(openai|gpt|codex|o1|o3|o4)/i, nf: "\uf1b2", ascii: "OAI" },
  { match: /(google|gemini)/i, nf: "\uf1a0", ascii: "Gem" },
  { match: /(copilot|github)/i, nf: "\uf09b", ascii: "Cop" },
  { match: /(mcode|minimax)/i, nf: "\uf120", ascii: "CLI" },
  { match: /^(cli)\b/i, nf: "\uf120", ascii: "CLI" },
  { match: /(lab|strix|qwen|llama|mlx|local)/i, nf: "\uf2db", ascii: "Lab" },
  { match: /(xai|grok)/i, nf: "\uf135", ascii: "xAI" },
  { match: /(deepseek|mistral|cohere)/i, nf: "\uf0c3", ascii: "Lab" },
  { match: /(openrouter|router)/i, nf: "\uf0ac", ascii: "Net" },
]

export function providerIcon(selection?: Pick<ModelSelection, "providerID" | "modelID"> | string) {
  if (!selection) return glyph("\uf059", "?")
  const key =
    typeof selection === "string"
      ? selection
      : `${selection.providerID}/${selection.modelID}`
  for (const entry of PROVIDER_PATTERNS) {
    if (entry.match.test(key)) return glyph(entry.nf, entry.ascii)
  }
  return glyph("\uf1b2", "AI")
}

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
export const RELAY_DOTS = ["●○○○", "○●○○", "○○●○", "○○○●"]
const SPARKLINE_BLOCKS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"]

export function renderSparkline(samples: readonly number[], width = 10) {
  const clean = samples.filter((value) => Number.isFinite(value) && value >= 0).slice(-width)
  if (clean.length === 0) return "·".repeat(Math.min(width, 6))
  const max = Math.max(...clean, 1)
  return clean
    .map((value) => {
      const ratio = Math.min(1, Math.max(0, value / max))
      const index = Math.min(SPARKLINE_BLOCKS.length - 1, Math.round(ratio * (SPARKLINE_BLOCKS.length - 1)))
      return SPARKLINE_BLOCKS[index] ?? "▁"
    })
    .join("")
}

export function renderBatonPassTrack(tick: number, direction: "to-coder" | "to-orch", width = 16) {
  const safeWidth = Math.max(8, width)
  const pos = tick % safeWidth
  const sparkPos = direction === "to-coder" ? pos : safeWidth - 1 - pos
  const sparkChar = glyph("\uf0e7", "*")
  const cells = Array.from({ length: safeWidth }, (_, index) => {
    if (index === sparkPos) return sparkChar
    const dist = Math.abs(index - sparkPos)
    if (dist === 1) return "="
    return "-"
  })
  return cells.join("")
}

export function batonPassBanner(
  phase: BatonPhase,
  tick: number,
  fromLabel: string,
  toLabel: string,
) {
  const toCoder = phase === "coding" || phase === "testing"
  const direction = toCoder ? "to-coder" : "to-orch"
  const track = renderBatonPassTrack(tick, direction, 14)
  const arrow = toCoder ? "->" : "<-"
  const left = toCoder ? fromLabel : toLabel
  const right = toCoder ? toLabel : fromLabel
  return `${NF.baton} RELAY ${left} ${arrow} [${track}] ${arrow} ${right}`
}

const PHASE_TAGLINES: Record<BatonPhase, readonly string[]> = {
  idle: [
    "Ready on the starting blocks",
    "Baton chalked, lanes clear",
    "Waiting for your next milestone",
  ],
  planning: [
    "Mapping the attack plan",
    "Sketching diffs before touching disk",
    "Sizing up the codebase",
  ],
  coding: [
    "Local GPU burning rubber",
    "Hands on keyboard, writing code",
    "Implementing tasks at full throttle",
  ],
  testing: [
    "Putting changes under the microscope",
    "Running checks on the worktree",
    "Verifying every edge case",
  ],
  reviewing: [
    "Inspecting diff + test output",
    "Orchestrator checking every hunk",
    "Judging pass or another lap",
  ],
  awaiting_user: [
    "Waiting on your call",
    "Paused cleanly at the handoff line",
  ],
  done: [
    "Clean handoff across the finish line",
    "Approved and ready to ship",
    "Baton anchored cleanly",
  ],
  error: [
    "Dropped the baton — check diagnostics",
    "Hit a snag on the track",
  ],
}

export function phaseTagline(phase: BatonPhase, tick: number) {
  const choices = PHASE_TAGLINES[phase]
  if (choices.length === 0) return ""
  const bucket = Math.floor(tick / 16) % choices.length
  return choices[bucket] ?? choices[0] ?? ""
}

export type PipelineStageId = "plan" | "code" | "test" | "review"

export type PipelineFrame = {
  activeStage: PipelineStageId
  activeConnector: number
  connectors: [string, string, string]
  loopCaption: string
  allComplete: boolean
}

function renderStageConnector(
  width: number,
  sparkPos: number | undefined,
  direction: "forward" | "reverse",
  complete: boolean,
) {
  const ascii = isAsciiFallback()
  const safeWidth = Math.max(5, width)
  const bodyWidth = safeWidth - 1
  if (complete) {
    const fill = ascii ? "=" : "━"
    const arrow = ascii ? ">" : "▶"
    return `${fill.repeat(bodyWidth)}${arrow}`
  }
  const rail = ascii ? "-" : "─"
  const trail = ascii ? "=" : "═"
  const forwardArrow = ascii ? ">" : "▶"
  const reverseArrow = ascii ? "<" : "◀"

  if (sparkPos === undefined) {
    return `${rail.repeat(bodyWidth)}${forwardArrow}`
  }

  const clamped = sparkPos % bodyWidth
  const target = direction === "reverse" ? bodyWidth - 1 - clamped : clamped
  const cells = Array.from({ length: bodyWidth }, (_, idx) => {
    if (idx === target) return NF.baton
    if (Math.abs(idx - target) === 1) return trail
    return rail
  })
  return direction === "reverse"
    ? `${reverseArrow}${cells.join("")}`
    : `${cells.join("")}${forwardArrow}`
}

export function buildPipelineFrame(
  tick: number,
  phase: BatonPhase = "idle",
  connectorWidth = 7,
): PipelineFrame {
  const safeTick = Math.max(0, Math.floor(tick))
  const w = Math.max(5, connectorWidth)

  if (phase === "done") {
    const doneConn = renderStageConnector(w, undefined, "forward", true)
    return {
      activeStage: "review",
      activeConnector: 2,
      connectors: [doneConn, doneConn, doneConn],
      loopCaption: "Clean handoff across the finish line",
      allComplete: true,
    }
  }

  if (phase === "planning") {
    return {
      activeStage: "plan",
      activeConnector: 0,
      connectors: [
        renderStageConnector(w, safeTick, "forward", false),
        renderStageConnector(w, undefined, "forward", false),
        renderStageConnector(w, undefined, "forward", false),
      ],
      loopCaption: "Orchestrator drafting tasks for Local Coder",
      allComplete: false,
    }
  }

  if (phase === "coding") {
    return {
      activeStage: "code",
      activeConnector: 1,
      connectors: [
        renderStageConnector(w, undefined, "forward", true),
        renderStageConnector(w, safeTick, "forward", false),
        renderStageConnector(w, undefined, "forward", false),
      ],
      loopCaption: "Local Coder writing edits & preparing checks",
      allComplete: false,
    }
  }

  if (phase === "testing") {
    return {
      activeStage: "test",
      activeConnector: 2,
      connectors: [
        renderStageConnector(w, undefined, "forward", true),
        renderStageConnector(w, undefined, "forward", true),
        renderStageConnector(w, safeTick, "forward", false),
      ],
      loopCaption: "Running verification checks on worktree",
      allComplete: false,
    }
  }

  if (phase === "reviewing") {
    return {
      activeStage: "review",
      activeConnector: 2,
      connectors: [
        renderStageConnector(w, undefined, "forward", true),
        renderStageConnector(w, undefined, "forward", true),
        renderStageConnector(w, safeTick, "reverse", false),
      ],
      loopCaption: "Orchestrator inspecting diff & test verdict",
      allComplete: false,
    }
  }

  if (phase === "error" || phase === "awaiting_user") {
    return {
      activeStage: "review",
      activeConnector: 0,
      connectors: [
        renderStageConnector(w, undefined, "forward", false),
        renderStageConnector(w, undefined, "forward", false),
        renderStageConnector(w, undefined, "forward", false),
      ],
      loopCaption:
        phase === "error"
          ? "Pipeline halted — inspect error or diagnostics"
          : "Paused at handoff — waiting on your input",
      allComplete: false,
    }
  }

  // Idle startup relay loop across all 4 stages.
  const cycleLen = w * 3 + 6
  const pos = safeTick % cycleLen
  const c0End = w + 2
  const c1End = w * 2 + 2
  const c2End = w * 3 + 2

  let activeStage: PipelineStageId = "plan"
  let activeConnector = 0
  let s0: number | undefined
  let s1: number | undefined
  let s2: number | undefined

  if (pos < 2) {
    activeStage = "plan"
    activeConnector = 0
    s0 = 0
  } else if (pos < c0End) {
    const local = pos - 2
    activeConnector = 0
    s0 = local
    activeStage = local < Math.ceil(w / 2) ? "plan" : "code"
  } else if (pos < c1End) {
    const local = pos - c0End
    activeConnector = 1
    s1 = local
    activeStage = local < Math.ceil(w / 2) ? "code" : "test"
  } else if (pos < c2End) {
    const local = pos - c1End
    activeConnector = 2
    s2 = local
    activeStage = local < Math.ceil(w / 2) ? "test" : "review"
  } else {
    activeStage = "review"
    activeConnector = 2
    s2 = w - 2
  }

  return {
    activeStage,
    activeConnector,
    connectors: [
      renderStageConnector(w, s0, "forward", false),
      renderStageConnector(w, s1, "forward", false),
      renderStageConnector(w, s2, "forward", false),
    ],
    loopCaption: "Architect plans → Local Coder edits → Tests verify → Orchestrator reviews",
    allComplete: false,
  }
}
