import { For, Show } from "solid-js"
import { TextAttributes, type RGBA, type ScrollBoxRenderable } from "@opentui/core"
import { isCliHarnessModel, cliHarnessDisplayName } from "../../baton/subscriptions"
import { providerIcon } from "../../baton/icons"
import type { BatonLane, PairMode } from "../../baton/pair"
import { formatWallTime } from "../../baton/timing"
import type { BatonContext } from "../../context/baton"
import { useTheme } from "../../context/theme"
import { CliMessageFeed, formatModel, MessageFeed } from "./feeds"

export function pairTitle(mode: PairMode): string {
  return mode === "compare" ? "TWO CODERS · same job, best one kept" : "TWO CODERS · sharing the job"
}

/** One line of progress, such as "Coding · 3m10s · 4 files". */
export function laneStatus(lane: BatonLane, winner: boolean, nowMs: number): string {
  const files = `${lane.stats.files} ${lane.stats.files === 1 ? "file" : "files"}`
  const time = lane.ms ?? (lane.startedAt === undefined ? undefined : Math.max(0, nowMs - lane.startedAt))
  const line = (label: string) => [label, ...(time === undefined ? [] : [formatWallTime(time)]), files].join(" · ")
  if (winner) return line("Winner")
  if (lane.status === "waiting") return "Waiting"
  if (lane.status === "coding") return line("Coding")
  if (lane.status === "checking") return line("Checking")
  if (lane.status === "passed") return line("Checks pass")
  if (lane.status === "failing") return line("Checks fail")
  if (lane.status === "stopped") return "Stopped"
  if (lane.status === "failed") return `Failed: ${lane.error?.split("\n")[0] ?? "no reason given"}`
  return line("Done")
}

/** Both coders, one above the other. */
export function BatonPairPane(props: {
  baton: BatonContext
  nowMs: () => number
  accentColor: () => RGBA
  orchestratorAccent: () => RGBA
  showThinking: () => boolean
  showCode: () => boolean
  onToggleThinking: () => void
  onOpenDiff: () => void
  scrollRef: (box: ScrollBoxRenderable | undefined) => void
  onScrollFocus: () => void
}) {
  const theme = useTheme()
  const run = () => props.baton.state.pairRun
  const canFinish = () =>
    run()?.lanes.some((lane) => lane.status === "ready") && run()?.lanes.some((lane) => lane.status === "coding")

  return (
    <>
      <For each={["a", "b"] as const}>
        {(id, index) => (
          <Show when={run()?.lanes[index()]}>
            {(lane) => (
              <box flexDirection="column" flexGrow={1} flexBasis={0} minHeight={0}>
                <box flexShrink={0} flexDirection="row" justifyContent="space-between" gap={1}>
                  <text fg={props.accentColor()} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={1}>
                    {`${id.toUpperCase()} ${providerIcon(lane().model)} ${formatModel(lane().model, 34)}`}
                  </text>
                  <text
                    fg={
                      run()?.winner === id
                        ? theme.text.feedback.success.base
                        : lane().status === "failed" || lane().status === "failing"
                          ? theme.text.feedback.warning.base
                          : theme.text.muted
                    }
                    wrapMode="none"
                    flexShrink={2}
                  >
                    {laneStatus(lane(), run()?.winner === id, props.nowMs())}
                  </text>
                </box>
                <Show
                  when={!isCliHarnessModel(lane().model)}
                  fallback={
                    <CliMessageFeed
                      messages={lane().cliMessages}
                      harnessName={cliHarnessDisplayName(lane().model)}
                      nowMs={props.nowMs}
                      emptyTitle={`Coder ${id.toUpperCase()}`}
                      emptyHint="Getting its own copy of the project ready."
                      accentColor={props.accentColor}
                      orchestratorAccent={props.orchestratorAccent}
                      scrollRef={id === "a" ? props.scrollRef : undefined}
                      onScrollFocus={props.onScrollFocus}
                    />
                  }
                >
                  <MessageFeed
                    sessionID={lane().sessionID}
                    emptyTitle={`Coder ${id.toUpperCase()}`}
                    emptyHint="Getting its own copy of the project ready."
                    accentColor={props.accentColor}
                    orchestratorAccent={props.orchestratorAccent}
                    showThinking={props.showThinking}
                    showCode={props.showCode}
                    onToggleThinking={props.onToggleThinking}
                    onOpenDiff={props.onOpenDiff}
                    scrollRef={id === "a" ? props.scrollRef : undefined}
                    onScrollFocus={props.onScrollFocus}
                  />
                </Show>
              </box>
            )}
          </Show>
        )}
      </For>
      <Show when={canFinish()}>
        <box onMouseUp={() => props.baton.finishPair()} flexShrink={0}>
          <text fg={theme.text.action.primary.base} wrapMode="none">
            [Don't wait for the other coder] /finish
          </text>
        </box>
      </Show>
    </>
  )
}
