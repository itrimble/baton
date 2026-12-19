import { Show, createMemo, createSignal, onCleanup } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { useBatonOptional } from "../context/baton"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { SplitBorder } from "../ui/border"
import type { BatonPhase } from "../baton/types"
import { NF, buildPipelineFrame, providerIcon } from "../baton/icons"
import { formatBytesGiB, selectActiveHost } from "../baton/telemetry"

export type PipelineCompactLayout = {
  isCompact: boolean
  connectorWidth: number
  showHostBadge: boolean
  shortHostOnly: boolean
  showTitle: boolean
}

export function computePipelineCompactLayout(width: number): PipelineCompactLayout {
  const isCompact = width < 96
  const connectorWidth = width >= 132 ? 9 : width >= 100 ? 6 : width >= 84 ? 3 : 1
  return {
    isCompact,
    connectorWidth,
    showHostBadge: width >= 76,
    shortHostOnly: width < 92,
    showTitle: width >= 68,
  }
}

export function BatonPipeline(props: {
  phase?: BatonPhase
  showSubtitle?: boolean
  maxWidth?: number
  compact?: boolean
  orchestratorLabel?: string
  coderLabel?: string
  hostSummary?: string
  tick?: number
}) {
  const baton = useBatonOptional()
  const theme = useTheme()
  const dimensions = useTerminalDimensions()

  const [internalTick, setInternalTick] = createSignal(0)
  const timer =
    props.tick === undefined
      ? setInterval(() => setInternalTick((value) => (value + 1) % 10000), 140)
      : undefined
  onCleanup(() => {
    if (timer) clearInterval(timer)
  })

  const activeTick = () => props.tick ?? internalTick()
  const phase = (): BatonPhase => props.phase ?? baton?.state.phase ?? "idle"
  const availableWidth = () => props.maxWidth ?? dimensions().width
  const layout = createMemo(() => computePipelineCompactLayout(availableWidth()))
  const isCompact = () => Boolean(props.compact) || layout().isCompact
  const connectorWidth = () => layout().connectorWidth

  const frame = createMemo(() => buildPipelineFrame(activeTick(), phase(), connectorWidth()))

  const orchestratorAccent = () => theme.categorical[0][500]
  const coderAccent = () => (theme.categorical[1] ?? theme.categorical[0])[500]

  const stageColor = (stage: "plan" | "code" | "test" | "review") => {
    if (phase() === "error" && stage === "review") return theme.text.feedback.error.base
    const f = frame()
    if (f.allComplete) return theme.text.feedback.success.base
    if (f.activeStage !== stage) return theme.text.muted
    if (stage === "plan") return orchestratorAccent()
    if (stage === "code") return coderAccent()
    if (stage === "test") return theme.text.feedback.success.base
    return theme.text.action.primary.base
  }

  const connectorColor = (index: number) => {
    const f = frame()
    if (f.allComplete) return theme.text.feedback.success.base
    if (f.activeConnector !== index) return theme.text.faint
    if (f.activeStage === "plan") return orchestratorAccent()
    if (f.activeStage === "code") return coderAccent()
    if (f.activeStage === "test") return theme.text.feedback.success.base
    return theme.text.action.primary.base
  }

  const orchLabel = () => {
    if (props.orchestratorLabel) return props.orchestratorLabel
    const model = baton?.state.orchestratorModel
    if (!model) return "Orchestrator"
    return `${providerIcon(model)} ${model.modelID.slice(0, 20)}`
  }

  const coderLabel = () => {
    if (props.coderLabel) return props.coderLabel
    const model = baton?.state.coderModel
    if (!model) return "Coder"
    return `${providerIcon(model)} ${model.modelID.slice(0, 22)}`
  }

  const hostBadge = createMemo(() => {
    const shortOnly = isCompact() && layout().shortHostOnly
    if (props.hostSummary) {
      return shortOnly ? (props.hostSummary.split(" · ")[0] ?? props.hostSummary) : props.hostSummary
    }
    if (!baton) return "local"
    const selected = baton.activeMachine()
    const active = selectActiveHost(baton.stats.labRouter, baton.state.coderModel?.modelID, selected?.name)
    const host = active.host
    if (!host) return selected?.name ?? baton.stats.hostname
    if (shortOnly) return host.name
    const parts = [host.name]
    if (host.tps && host.tps > 0) parts.push(`${host.tps.toFixed(1)} t/s`)
    if (host.gttUsedBytes && host.gttTotalBytes) {
      parts.push(`${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)}`)
      return parts.join(" · ")
    }
    if (active.model?.quant) parts.push(active.model.quant)
    return parts.join(" · ")
  })

  return (
    <Show
      when={!isCompact()}
      fallback={
        <box
          paddingLeft={1}
          paddingRight={1}
          backgroundColor={theme.background.raised.base}
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          gap={1}
          overflow="hidden"
          flexShrink={0}
        >
          <box flexDirection="row" gap={1} alignItems="center" minWidth={0} overflow="hidden" flexShrink={1}>
            <Show when={layout().showTitle}>
              <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
                {`${NF.baton} BATON`}
              </text>
            </Show>
            <text fg={stageColor("plan")} wrapMode="none">
              [1 PLAN]
            </text>
            <text fg={connectorColor(0)} wrapMode="none">
              {frame().connectors[0]}
            </text>
            <text fg={stageColor("code")} wrapMode="none">
              [2 CODE]
            </text>
            <text fg={connectorColor(1)} wrapMode="none">
              {frame().connectors[1]}
            </text>
            <text fg={stageColor("test")} wrapMode="none">
              [3 TEST]
            </text>
            <text fg={connectorColor(2)} wrapMode="none">
              {frame().connectors[2]}
            </text>
            <text fg={stageColor("review")} wrapMode="none">
              [4 REV]
            </text>
          </box>
          <Show when={layout().showHostBadge}>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              {hostBadge()}
            </text>
          </Show>
        </box>
      }
    >
      <box
        border={["left", "right"]}
        borderColor={theme.border.base}
        customBorderChars={{ ...SplitBorder.customBorderChars, topLeft: "┌", bottomLeft: "└" }}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.background.raised.base}
        flexDirection="column"
        flexShrink={0}
      >
        <box flexDirection="row" justifyContent="space-between" alignItems="center">
          <box flexDirection="row" gap={2} alignItems="center" flexShrink={1}>
            <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
              {`${NF.baton} BATON PIPELINE`}
            </text>
            <text fg={theme.text.muted} wrapMode="none">
              {`${orchLabel()}  →  ${coderLabel()}`}
            </text>
          </box>
          <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
            {hostBadge()}
          </text>
        </box>

        <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
          <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
            <text fg={stageColor("plan")} attributes={TextAttributes.BOLD} wrapMode="none">
              {`[1 PLAN ${NF.orchestrator}]`}
            </text>
            <text fg={connectorColor(0)} wrapMode="none">
              {frame().connectors[0]}
            </text>
            <text fg={stageColor("code")} attributes={TextAttributes.BOLD} wrapMode="none">
              {`[2 CODE ${NF.coder}]`}
            </text>
            <text fg={connectorColor(1)} wrapMode="none">
              {frame().connectors[1]}
            </text>
            <text fg={stageColor("test")} attributes={TextAttributes.BOLD} wrapMode="none">
              {`[3 TEST ${NF.check}]`}
            </text>
            <text fg={connectorColor(2)} wrapMode="none">
              {frame().connectors[2]}
            </text>
            <text fg={stageColor("review")} attributes={TextAttributes.BOLD} wrapMode="none">
              {`[4 REVIEW ${NF.spark}]`}
            </text>
          </box>
          <Show when={props.showSubtitle !== false && availableWidth() >= 156}>
            <text fg={theme.text.faint} wrapMode="none" flexShrink={1}>
              {frame().loopCaption}
            </text>
          </Show>
        </box>
      </box>
    </Show>
  )
}
