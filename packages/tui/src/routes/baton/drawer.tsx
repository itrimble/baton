import { For, Match, Show, Switch } from "solid-js"
import { TextAttributes, type RGBA } from "@opentui/core"
import type { BatonContext } from "../../context/baton"
import { useTheme } from "../../context/theme"
import { SplitBorder } from "../../ui/border"
import { PatchDiff } from "../../component/patch-diff"
import type { getScrollAcceleration } from "../../util/scroll"
import { NF, renderSparkline } from "../../baton/icons"
import {
  formatBytesGiB,
  formatClockTime,
  formatContextKi,
  formatDurationCompact,
  formatTokensCompact,
  formatTps,
  formatTtft,
  renderMeterBar,
} from "../../baton/telemetry"
import { currentMilestone, settledImprovements, type MilestoneStatus } from "../../baton/project"
import { formatRunTiming, formatWallTime } from "../../baton/timing"
import { taskMarker } from "./feeds"

function milestoneMarker(status: MilestoneStatus): string {
  if (status === "done") return "[x]"
  if (status === "set_aside") return "[-]"
  return status === "pending" ? "[ ]" : "[~]"
}

export const DRAWER_TABS = ["tasks", "diff", "tests", "stats"] as const
export type DrawerTab = (typeof DRAWER_TABS)[number]

export function BatonDrawer(props: {
  baton: BatonContext
  drawerOpen: () => boolean
  drawerTab: () => DrawerTab
  nowMs: () => number
  drawerFullHeight: () => boolean
  terminalHeight: () => number
  scrollAcceleration: () => ReturnType<typeof getScrollAcceleration>
  testBadgeColor: () => RGBA
  onSelectTab: (tab: DrawerTab) => void
  onToggleOpen: () => void
  onOpenStats: () => void
  onCopyDiff: () => void
}) {
  const theme = useTheme()
  const tabStyle = (tab: DrawerTab) =>
    props.drawerTab() === tab ? TextAttributes.BOLD | TextAttributes.UNDERLINE : TextAttributes.NONE

  return (
    <box
      flexShrink={props.drawerFullHeight() ? 1 : 0}
      flexGrow={props.drawerFullHeight() ? 1 : 0}
      flexBasis={props.drawerFullHeight() ? 0 : "auto"}
      minHeight={3}
      overflow="hidden"
      flexDirection="column"
      border={["top", "right", "bottom", "left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      marginTop={0}
      paddingLeft={1}
      paddingRight={1}
      height={props.drawerFullHeight() ? "auto" : props.drawerOpen() ? (props.terminalHeight() >= 34 ? 8 : 5) : 3}
    >
      <box flexShrink={0} flexDirection="row" justifyContent="space-between" alignItems="center">
        <box flexDirection="row" gap={2}>
          <box onMouseUp={() => props.onSelectTab("tasks")}>
            <text
              fg={props.drawerTab() === "tasks" ? theme.text.base : theme.text.muted}
              attributes={tabStyle("tasks")}
            >
              {`Tasks (${props.baton.state.tasks.length})`}
            </text>
          </box>
          <box onMouseUp={() => props.onSelectTab("diff")}>
            <text fg={props.drawerTab() === "diff" ? theme.text.base : theme.text.muted} attributes={tabStyle("diff")}>
              {`Unified Diff (+${props.baton.state.diffStats.additions}/-${props.baton.state.diffStats.deletions})`}
            </text>
          </box>
          <box onMouseUp={() => props.onSelectTab("tests")}>
            <text
              fg={props.drawerTab() === "tests" ? theme.text.base : theme.text.muted}
              attributes={tabStyle("tests")}
            >
              {`Tests (${props.baton.state.testStatus.status})`}
            </text>
          </box>
          <box onMouseUp={() => props.onSelectTab("stats")}>
            <text
              fg={props.drawerTab() === "stats" ? theme.text.base : theme.text.muted}
              attributes={tabStyle("stats")}
            >
              {`${NF.stats} Stats`}
            </text>
          </box>
        </box>
        <box flexDirection="row" gap={2}>
          <text fg={theme.text.faint} wrapMode="none">
            [Shift+Tab Next]
          </text>
          <Show when={props.drawerTab() === "diff" && props.baton.state.diff.trim().length > 0}>
            <box onMouseUp={props.onCopyDiff}>
              <text fg={theme.text.action.primary.base}>[Copy Diff]</text>
            </box>
          </Show>
          <Show when={props.baton.isRunning()}>
            <box onMouseUp={() => void props.baton.abort()}>
              <text fg={theme.text.feedback.error.base}>[Abort]</text>
            </box>
          </Show>
          <box onMouseUp={props.onToggleOpen}>
            <text fg={theme.text.faint}>{props.drawerOpen() ? "[Ctrl+D Hide]" : "[Ctrl+D Show]"}</text>
          </box>
        </box>
      </box>

      <Show when={props.drawerOpen() || props.drawerFullHeight()}>
        <scrollbox flexGrow={1} minHeight={0} scrollAcceleration={props.scrollAcceleration()}>
          <Switch>
            <Match when={props.drawerTab() === "tasks"}>
              <box flexDirection="column" gap={0}>
                <Show when={props.baton.state.error}>
                  <text fg={theme.text.feedback.error.base}>{`Error: ${props.baton.state.error}`}</text>
                </Show>
                <Show when={props.baton.state.project}>
                  {(project) => (
                    <box flexDirection="row" flexWrap="wrap" columnGap={2}>
                      <For each={project().milestones}>
                        {(milestone) => (
                          <text
                            fg={
                              milestone.status === "done"
                                ? theme.text.feedback.success.base
                                : milestone.id === currentMilestone(project())?.id
                                  ? theme.text.feedback.warning.base
                                  : theme.text.muted
                            }
                            wrapMode="none"
                            flexShrink={0}
                          >
                            {`${milestoneMarker(milestone.status)} ${milestone.id}${milestone.ms ? ` ${formatWallTime(milestone.ms)}` : ""}`}
                          </text>
                        )}
                      </For>
                      <text fg={theme.text.base}>{currentMilestone(project())?.title ?? "Whole project"}</text>
                    </box>
                  )}
                </Show>
                <Show when={props.baton.state.project}>
                  {(project) => (
                    <For each={settledImprovements(project()).toReversed()}>
                      {(item) => (
                        <text fg={item.status === "done" ? theme.text.muted : theme.text.feedback.warning.base}>
                          {`${milestoneMarker(item.status)} ${item.title}${item.commit ? ` (commit ${item.commit})` : ""}${item.note ? `: ${item.note}` : ""}`}
                        </text>
                      )}
                    </For>
                  )}
                </Show>
                <Show when={props.baton.state.pairRun?.note}>
                  {(note) => <text fg={theme.text.base}>{note()}</text>}
                </Show>
                <Show
                  when={props.baton.state.tasks.length > 0}
                  fallback={
                    <text fg={theme.text.muted}>No active tasks yet. Submit a goal below to plan and code.</text>
                  }
                >
                  <For each={props.baton.state.tasks}>
                    {(task) => (
                      <text
                        fg={
                          task.status === "done"
                            ? theme.text.feedback.success.base
                            : task.status === "failed"
                              ? theme.text.feedback.error.base
                              : task.status === "in_progress"
                                ? theme.text.feedback.warning.base
                                : theme.text.base
                        }
                      >
                        {`${taskMarker(task.status)} ${task.id}: ${task.title}`}
                      </text>
                    )}
                  </For>
                </Show>
                <Show when={props.baton.state.feedbackHistory.length > 0}>
                  {(() => {
                    const latest = props.baton.state.feedbackHistory[props.baton.state.feedbackHistory.length - 1]
                    if (!latest) return null
                    return (
                      <text fg={theme.text.feedback.info.base}>
                        {`Last Review (R${latest.round} · ${latest.decision.toUpperCase()}): ${latest.summary}`}
                      </text>
                    )
                  })()}
                </Show>
              </box>
            </Match>

            <Match when={props.drawerTab() === "diff"}>
              <Show
                when={props.baton.state.diff.trim().length > 0}
                fallback={<text fg={theme.text.muted}>Working tree is clean. No unified diff yet.</text>}
              >
                <PatchDiff
                  diff={props.baton.state.diff}
                  hunkFg={theme.diff.text.hunkHeader}
                  view="unified"
                  showLineNumbers={true}
                  width="100%"
                  fg={theme.text.base}
                  addedBg={theme.diff.background.added}
                  removedBg={theme.diff.background.removed}
                  contextBg={theme.diff.background.context}
                  addedSignColor={theme.diff.highlight.added}
                  removedSignColor={theme.diff.highlight.removed}
                  lineNumberFg={theme.diff.lineNumber.text}
                  lineNumberBg={theme.diff.background.context}
                  addedLineNumberBg={theme.diff.lineNumber.background.added}
                  removedLineNumberBg={theme.diff.lineNumber.background.removed}
                />
              </Show>
            </Match>

            <Match when={props.drawerTab() === "tests"}>
              <box flexDirection="column" gap={0}>
                <box flexDirection="row" gap={2}>
                  <text fg={theme.text.base}>
                    {`Command: ${props.baton.state.testStatus.command || "(none — run /test <cmd> to configure)"}`}
                  </text>
                  <Show when={props.baton.state.testStatus.command}>
                    <box onMouseUp={() => void props.baton.runTestsNow()}>
                      <text fg={theme.text.action.primary.base}>[Run Now]</text>
                    </box>
                  </Show>
                </box>
                <Show when={props.baton.state.testStatus.output.trim().length > 0}>
                  <text fg={props.testBadgeColor()}>{props.baton.state.testStatus.output}</text>
                </Show>
              </box>
            </Match>

            <Match when={props.drawerTab() === "stats"}>
              <box flexDirection="column" gap={0}>
                <box flexDirection="row" justifyContent="space-between" alignItems="center">
                  <text fg={theme.text.base}>
                    {`${NF.host} ${props.baton.stats.hostname} · ${NF.folder} ${props.baton.stats.projectFolder} · ${props.baton.stats.sessionTotals.turns} steps · ${formatTokensCompact(props.baton.stats.sessionTotals.outputTokens)} out · cache ${formatTokensCompact(props.baton.stats.sessionTotals.cacheReadTokens)}`}
                  </text>
                  <box onMouseUp={props.onOpenStats}>
                    <text fg={theme.text.action.primary.base}>[Ctrl+G Full Stats]</text>
                  </box>
                </box>
                <text
                  fg={theme.text.base}
                >{`${NF.clock} ${formatRunTiming(props.baton.state.timing, props.nowMs())}`}</text>
                <text fg={theme.text.muted}>
                  {`Orch ${formatTps(props.baton.stats.orchestrator.evalTps)}t/s ${renderSparkline(props.baton.stats.orchestrator.tpsHistory, 8)} (ttft ${formatTtft(props.baton.stats.orchestrator.ttftMs)}) · Coder ${formatTps(props.baton.stats.coder.evalTps)}t/s ${renderSparkline(props.baton.stats.coder.tpsHistory, 8)} (ttft ${formatTtft(props.baton.stats.coder.ttftMs)}${
                    props.baton.stats.coder.cacheHitPct !== undefined
                      ? `, cache ${props.baton.stats.coder.cacheHitPct}%`
                      : ""
                  })`}
                </text>
                <Show
                  when={props.baton.stats.labRouter.hosts.length > 0}
                  fallback={<text fg={theme.text.faint}>Lab Router: waiting for health telemetry…</text>}
                >
                  <For each={props.baton.stats.labRouter.hosts}>
                    {(host) => (
                      <text fg={host.online ? theme.text.base : theme.text.faint}>
                        {`${NF.chip} ${host.name.padEnd(7)} ${host.lock ? `[${host.lock}]` : "free"} · VRAM ${renderMeterBar(host.gttUsedPct, 8)} ${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)} (${host.gttUsedPct ?? 0}%) · KV ${renderMeterBar(host.kvUsedPct, 8)} ${formatContextKi(host.kvUsedTokens)}/${formatContextKi(host.kvPoolTokens)} · ${formatTps(host.tps)}t/s`}
                      </text>
                    )}
                  </For>
                </Show>
                <Show when={props.baton.stats.recentRequests[0]}>
                  {(last) => (
                    <text fg={theme.text.faint}>
                      {`Last req ${formatClockTime(last().timestamp)} (${last().role}): ttft ${formatDurationCompact(last().ttftMs)} · ${formatDurationCompact(last().durationMs)} · ${formatTokensCompact(last().promptTokens)} in -> ${formatTokensCompact(last().outputTokens)} out (${formatTps(last().evalTps)}t/s)`}
                    </text>
                  )}
                </Show>
              </box>
            </Match>
          </Switch>
        </scrollbox>
      </Show>
    </box>
  )
}
