import { Show, createMemo, createSignal, onCleanup } from "solid-js"
import { TextAttributes } from "@opentui/core"
import { useBaton } from "../context/baton"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import { SplitBorder } from "../ui/border"
import type { BatonPhase } from "../baton/types"
import { NF, buildPipelineFrame, providerIcon } from "../baton/icons"
import { formatBytesGiB, selectActiveHost } from "../baton/telemetry"

export function BatonPipeline(props: {
  phase?: BatonPhase
  showSubtitle?: boolean
  maxWidth?: number
}) {
  const baton = useBaton()
  const theme = useTheme()
  const dimensions = useTerminalDimensions()
  const [tick, setTick] = createSignal(0)

  const timer = setInterval(() => {
    setTick((value) => (value + 1) % 100000)
  }, 130)
  onCleanup(() => clearInterval(timer))

  const phase = () => props.phase ?? baton.state.phase
  const wide = createMemo(() => dimensions().width >= 96)
  const connectorWidth = createMemo(() => (wide() ? 8 : 5))
  const frame = createMemo(() => buildPipelineFrame(tick(), phase(), connectorWidth()))

  const activeCluster = createMemo(() =>
    selectActiveHost(baton.stats.labRouter, baton.state.coderModel?.modelID),
  )

  const stageColor = (stage: "plan" | "code" | "test" | "review") => {
    const f = frame()
    if (f.allComplete) return theme.text.feedback.success.base
    if (f.activeStage !== stage) return theme.text.muted
    if (stage === "code") return theme.text.feedback.warning.base
    if (stage === "test") return theme.text.feedback.success.base
    return theme.text.feedback.info.base
  }

  const stageAttrs = (stage: "plan" | "code" | "test" | "review") =>
    frame().activeStage === stage || frame().allComplete ? TextAttributes.BOLD : TextAttributes.NONE

  const connectorColor = (index: number) => {
    const f = frame()
    if (f.allComplete) return theme.text.feedback.success.base
    if (f.activeConnector !== index) return theme.text.faint
    if (f.activeStage === "code") return theme.text.feedback.warning.base
    if (f.activeStage === "test") return theme.text.feedback.success.base
    return theme.text.feedback.info.base
  }

  const orchLabel = () => {
    const m = baton.state.orchestratorModel
    return m ? `${providerIcon(m)} ${m.providerID}/${m.modelID}` : `${NF.orchestrator} unassigned`
  }

  const coderLabel = () => {
    const m = baton.state.coderModel
    return m ? `${providerIcon(m)} ${m.providerID}/${m.modelID}` : `${NF.coder} unassigned`
  }

  return (
    <box
      flexShrink={0}
      width="100%"
      maxWidth={props.maxWidth}
      flexDirection="column"
      border={["top", "right", "bottom", "left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingRight={1}
      gap={0}
    >
      <box flexDirection="row" justifyContent="space-between" alignItems="center">
        <box flexDirection="row" gap={2} alignItems="center">
          <text fg={theme.text.feedback.info.base} attributes={TextAttributes.BOLD}>
            {`${NF.baton} BATON PIPELINE`}
          </text>
          <text fg={theme.text.muted} wrapMode="none">
            {`${orchLabel()}  →  ${coderLabel()}`}
          </text>
        </box>
        <Show when={baton.stats.labRouter.reachable}>
          {(() => {
            const host = activeCluster().host
            if (!host) return null
            const vram = host.gttTotalBytes
              ? `VRAM ${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)}`
              : ""
            return (
              <text fg={theme.text.feedback.success.base} wrapMode="none">
                {`${NF.host} ${host.name}${vram ? ` · ${vram}` : ""}`}
              </text>
            )
          })()}
        </Show>
      </box>

      <box flexDirection="row" justifyContent="center" alignItems="center" gap={1}>
        <text fg={stageColor("plan")} attributes={stageAttrs("plan")} wrapMode="none">
          {wide() ? `[ 1 ${NF.lightbulb} PLAN ]` : "[PLAN]"}
        </text>
        <text fg={connectorColor(0)} wrapMode="none">
          {frame().connectors[0]}
        </text>
        <text fg={stageColor("code")} attributes={stageAttrs("code")} wrapMode="none">
          {wide() ? `[ 2 ${NF.chip} CODE ]` : "[CODE]"}
        </text>
        <text fg={connectorColor(1)} wrapMode="none">
          {frame().connectors[1]}
        </text>
        <text fg={stageColor("test")} attributes={stageAttrs("test")} wrapMode="none">
          {wide() ? `[ 3 ${NF.check} TEST ]` : "[TEST]"}
        </text>
        <text fg={connectorColor(2)} wrapMode="none">
          {frame().connectors[2]}
        </text>
        <text fg={stageColor("review")} attributes={stageAttrs("review")} wrapMode="none">
          {wide() ? `[ 4 ${NF.orchestrator} REVIEW ]` : "[REVIEW]"}
        </text>
      </box>

      <Show when={props.showSubtitle}>
        <box flexDirection="row" justifyContent="space-between" alignItems="center">
          <text fg={theme.text.faint} wrapMode="none">
            {frame().loopCaption}
          </text>
          <Show when={wide()}>
            <text fg={theme.text.muted} wrapMode="none">
              Type /baton · /subs · /help
            </text>
          </Show>
        </box>
      </Show>
    </box>
  )
}
