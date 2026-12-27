import { Show } from "solid-js"
import { TextAttributes, type RGBA } from "@opentui/core"
import type { BatonContext } from "../../context/baton"
import { useTheme } from "../../context/theme"
import { SplitBorder } from "../../ui/border"
import { NF, RELAY_DOTS, providerIcon } from "../../baton/icons"
import { projectPlace } from "../../baton/next-step"
import { formatWallTime, runWallTime } from "../../baton/timing"
import { formatModel } from "./feeds"

export function BatonHeader(props: {
  baton: BatonContext
  compactHeader: () => boolean
  animTick: () => number
  nowMs: () => number
  phaseColor: () => RGBA
  testBadgeColor: () => RGBA
  orchestratorAccent: () => RGBA
  coderAccent: () => RGBA
  relayStatusBanner: () => string
  telemetryLine: () => string
  activeHostName: () => string | undefined
  onOpenDiff: () => void
  onOpenTests: () => void
  onOpenStats: () => void
  onOpenSubs: () => void
  onOpenImport: () => void
  onOpenHelp: () => void
  onNavigateClassic: () => void
}) {
  const theme = useTheme()
  return (
    <box
      flexShrink={0}
      flexDirection="column"
      border={["bottom"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingRight={1}
      gap={0}
    >
      <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
        <box flexDirection="row" gap={2} alignItems="center" flexShrink={1} minWidth={0} overflow="hidden">
          <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
            {`${NF.baton} BATON`}
          </text>
          <text fg={props.phaseColor()} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
            {props.baton.state.phase.toUpperCase()}
            {props.baton.isRunning() ? ` ${RELAY_DOTS[props.animTick() % RELAY_DOTS.length]}` : ""}
          </text>
          <Show when={projectPlace(props.baton.state)}>
            {(place) => (
              <text fg={theme.text.base} wrapMode="none" flexShrink={0}>
                {place()}
              </text>
            )}
          </Show>
          <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
            {`R${props.baton.state.round}/${props.baton.state.maxRounds}`}
          </text>
          <Show when={runWallTime(props.baton.state.timing, props.nowMs()) > 0}>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              {`${NF.clock} ${formatWallTime(runWallTime(props.baton.state.timing, props.nowMs()))}`}
            </text>
          </Show>
          <Show when={!props.compactHeader()}>
            <text
              fg={props.baton.transition.until > props.nowMs() ? theme.text.feedback.warning.base : theme.text.faint}
              wrapMode="none"
            >
              {props.relayStatusBanner()}
            </text>
          </Show>
        </box>
        <box flexDirection="row" gap={2} alignItems="center" flexShrink={0}>
          <box onMouseUp={props.onOpenDiff}>
            <text fg={theme.text.muted} wrapMode="none">
              {`Diff: +${props.baton.state.diffStats.additions} -${props.baton.state.diffStats.deletions}`}
              {props.compactHeader() ? "" : ` (${props.baton.state.diffStats.files}f)`}
            </text>
          </box>
          <box onMouseUp={props.onOpenTests}>
            <text fg={props.testBadgeColor()} wrapMode="none">
              {`Tests: ${props.baton.state.testStatus.status.toUpperCase()}`}
            </text>
          </box>
          <box onMouseUp={props.onOpenStats}>
            <text fg={theme.text.action.primary.base} wrapMode="none">{`[${NF.stats} Stats]`}</text>
          </box>
          <box onMouseUp={props.onOpenSubs}>
            <text fg={theme.text.action.primary.base} wrapMode="none">{`[${NF.badge} Subs]`}</text>
          </box>
          <Show when={!props.compactHeader()}>
            <box onMouseUp={props.onOpenImport}>
              <text fg={theme.text.muted} wrapMode="none">{`[${NF.skill} Import]`}</text>
            </box>
            <box onMouseUp={props.onOpenHelp}>
              <text fg={theme.text.faint} wrapMode="none">
                [Help]
              </text>
            </box>
            <box onMouseUp={props.onNavigateClassic}>
              <text fg={theme.text.faint} wrapMode="none">
                [Classic]
              </text>
            </box>
          </Show>
        </box>
      </box>

      <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
        <box flexDirection="row" gap={2} alignItems="center" flexShrink={1}>
          <box onMouseUp={() => props.baton.openModelPicker("orchestrator")} flexShrink={1}>
            <text fg={props.orchestratorAccent()} wrapMode="none">
              {`[Ctrl+O] ${providerIcon(props.baton.state.orchestratorModel ?? undefined)} Orch: ${formatModel(props.baton.state.orchestratorModel)}`}
            </text>
          </box>
          <box onMouseUp={() => props.baton.openModelPicker("coder")} flexShrink={1}>
            <text fg={props.coderAccent()} wrapMode="none">
              {`[Ctrl+K] ${providerIcon(props.baton.state.coderModel ?? undefined)} Coder: ${formatModel(props.baton.state.coderModel)}`}
            </text>
          </box>
          <Show when={props.baton.state.pair}>
            {(pair) => (
              <box onMouseUp={() => props.baton.usePair(pair().mode)} flexShrink={1}>
                <text fg={props.coderAccent()} wrapMode="none">
                  {`${pair().mode === "compare" ? "vs" : "with"} ${formatModel(pair().model)}`}
                </text>
              </box>
            )}
          </Show>
        </box>
        <box onMouseUp={() => props.baton.openMachinePicker("coder")} flexShrink={0}>
          <text fg={theme.text.action.primary.base} wrapMode="none">
            {`[Ctrl+L] ${NF.host} ${props.baton.activeMachine()?.name ?? props.activeHostName() ?? props.baton.stats.hostname}`}
          </text>
        </box>
      </box>

      <box onMouseUp={props.onOpenStats}>
        <text fg={props.baton.stats.labRouter.reachable ? theme.text.muted : theme.text.faint} wrapMode="none">
          {props.telemetryLine()}
        </text>
      </box>
    </box>
  )
}
