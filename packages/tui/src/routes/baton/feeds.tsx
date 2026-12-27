import { createMemo, For, Match, onCleanup, Show, Switch, type ParentProps } from "solid-js"
import { TextAttributes, type RGBA, type ScrollBoxRenderable } from "@opentui/core"
import type { SessionMessageAssistantReasoning, SessionMessageInfo } from "@opencode/client"
import { useData } from "../../context/data"
import { useTheme, useThemes } from "../../context/theme"
import { useConfig } from "../../config"
import { SplitBorder } from "../../ui/border"
import { Spinner } from "../../component/spinner"
import { getScrollAcceleration } from "../../util/scroll"
import type { BatonCliMessage, BatonTask, ModelSelection } from "../../baton/types"
import {
  formatAssistantDisplay,
  formatToolCodePreview,
  formatToolSummary,
  type ToolPreviewLineKind,
} from "../../baton/format"
import { NF, RELAY_DOTS } from "../../baton/icons"
import { countPoints } from "../../baton/feedback"
import { compactLinks } from "../../baton/links"
import { hidePromptDiff } from "../../baton/review-diff"
import { formatWallTime } from "../../baton/timing"

export function formatModel(model: ModelSelection | null, maxLen = 36): string {
  if (!model) return "unassigned"
  const full = `${model.providerID}/${model.modelID}`
  if (full.length <= maxLen) return full
  return `${full.slice(0, Math.max(8, maxLen - 1))}…`
}

export function thinkingLabel(part: Pick<SessionMessageAssistantReasoning, "text" | "time">): string {
  const words = part.text.split(/\s+/).filter(Boolean).length
  const size = `${words.toLocaleString("en-US")} ${words === 1 ? "word" : "words"}`
  if (part.time?.completed === undefined) return `Thinking… ${size}`
  const elapsed = part.time.completed - part.time.created
  return elapsed >= 1000 ? `Thought for ${formatWallTime(elapsed)}, ${size}` : `Thought, ${size}`
}

export function taskMarker(status: BatonTask["status"]): string {
  switch (status) {
    case "done":
      return "[x]"
    case "in_progress":
      return "[~]"
    case "failed":
      return "[!]"
    default:
      return "[ ]"
  }
}

export function extractLatestFeedText(input: {
  cliMessages: readonly BatonCliMessage[]
  sessionMessages: readonly SessionMessageInfo[]
}): string | undefined {
  for (let i = input.cliMessages.length - 1; i >= 0; i -= 1) {
    const msg = input.cliMessages[i]
    if (msg?.role === "assistant" && msg.text.trim()) return msg.text.trim()
  }
  for (let i = input.sessionMessages.length - 1; i >= 0; i -= 1) {
    const msg = input.sessionMessages[i]
    if (msg?.type !== "assistant") continue
    const texts: string[] = []
    for (const part of msg.content) {
      if (part.type === "text" && part.text.trim()) texts.push(part.text.trim())
    }
    if (texts.length > 0) return texts.join("\n\n")
  }
  return undefined
}

export function BatonMarkdown(props: { content: string; streaming?: boolean; muted?: boolean }) {
  const theme = useTheme()
  const themes = useThemes()
  const trimmed = () => props.content.trim()
  return (
    <Show when={trimmed().length > 0}>
      {/* Apply content before streaming so completion keeps the final tokens. */}
      <markdown
        syntaxStyle={themes.currentSyntax()}
        content={trimmed()}
        streaming={Boolean(props.streaming)}
        tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }}
        conceal={true}
        inlineHook={compactLinks}
        fg={props.muted ? theme.text.muted : theme.markdown.text}
        bg={theme.background.base}
      />
    </Show>
  )
}

function BatonAssistantBlock(props: {
  text: string
  streaming?: boolean
  orchestratorAccent: () => ReturnType<typeof useTheme>["text"]["base"]
}) {
  const theme = useTheme()
  const parsed = createMemo(() => formatAssistantDisplay(props.text))
  const verdictColor = () => {
    const decision = parsed().verdictCard?.decision
    if (decision === "approve") return theme.text.feedback.success.base
    if (decision === "stop") return theme.text.feedback.error.base
    return theme.text.feedback.warning.base
  }

  return (
    <box flexDirection="column" gap={0}>
      <Show when={parsed().body.length > 0}>
        <BatonMarkdown content={parsed().body} streaming={props.streaming} />
      </Show>
      <Show when={parsed().pendingBlock === "tasks"}>
        <text fg={theme.text.muted}>{`${NF.skill} Updating task plan…`}</text>
      </Show>
      <Show when={parsed().pendingBlock === "verdict"}>
        <text fg={theme.text.muted}>{`${NF.spark} Formatting verdict…`}</text>
      </Show>
      <Show when={parsed().tasksCard}>
        {(tasks) => (
          <box
            border={["left"]}
            customBorderChars={SplitBorder.customBorderChars}
            borderColor={props.orchestratorAccent()}
            paddingLeft={1}
            marginTop={0}
            flexDirection="column"
          >
            <text fg={props.orchestratorAccent()} attributes={TextAttributes.BOLD}>
              {`${NF.skill} Plan Tasks (${tasks().length})`}
            </text>
            <For each={tasks()}>
              {(task) => <text fg={theme.text.muted}>{`${taskMarker(task.status)} ${task.id}: ${task.title}`}</text>}
            </For>
          </box>
        )}
      </Show>
      <Show when={parsed().verdictCard}>
        {(verdict) => (
          <box
            border={["left"]}
            customBorderChars={SplitBorder.customBorderChars}
            borderColor={verdictColor()}
            paddingLeft={1}
            marginTop={0}
            flexDirection="column"
          >
            <text fg={verdictColor()} attributes={TextAttributes.BOLD}>
              {`${NF.spark} Verdict: ${verdict().decision.toUpperCase()} — ${verdict().summary}`}
            </text>
            <Show when={verdict().feedback.length > 0}>
              {/* The reply above usually explains the same fixes at length, so say how many went out and stop there. */}
              <Show
                when={parsed().body.length < verdict().feedback.length}
                fallback={
                  <text fg={theme.text.muted}>
                    {`${countPoints(verdict().feedback)} ${countPoints(verdict().feedback) === 1 ? "fix" : "fixes"} sent to the coder.`}
                  </text>
                }
              >
                <BatonMarkdown content={verdict().feedback} streaming={false} />
              </Show>
            </Show>
          </box>
        )}
      </Show>
    </box>
  )
}

function BatonFeedScrollbox(
  props: ParentProps<{
    hasItems: boolean
    emptyTitle: string
    emptyHint: string
    accentColor: () => ReturnType<typeof useTheme>["text"]["base"]
    scrollRef?: (box: ScrollBoxRenderable | undefined) => void
    onScrollFocus?: () => void
    onAwayChange?: (away: boolean) => void
  }>,
) {
  const theme = useTheme()
  const config = useConfig().data
  const scrollAcceleration = createMemo(() => getScrollAcceleration(config))
  let scroll: ScrollBoxRenderable | undefined
  onCleanup(() => props.scrollRef?.(undefined))

  return (
    <Show
      when={props.hasItems}
      fallback={
        <box flexGrow={1} padding={1} justifyContent="center" alignItems="flex-start" flexDirection="column" gap={1}>
          <text fg={props.accentColor()} attributes={TextAttributes.BOLD}>
            {props.emptyTitle}
          </text>
          <text fg={theme.text.muted}>{props.emptyHint}</text>
        </box>
      }
    >
      <scrollbox
        ref={(r: ScrollBoxRenderable) => {
          scroll = r
          props.scrollRef?.(r)
        }}
        flexGrow={1}
        minHeight={0}
        stickyScroll={true}
        stickyStart="bottom"
        scrollAcceleration={scrollAcceleration()}
        onMouseScroll={(event) => {
          props.onScrollFocus?.()
          if (!scroll || scroll.isDestroyed) return
          if (event.scroll?.direction === "up") {
            scroll.stickyScroll = false
            props.onAwayChange?.(true)
            return
          }
          setTimeout(() => {
            if (!scroll || scroll.isDestroyed) return
            const atBottom = scroll.scrollTop + scroll.viewport.height >= scroll.scrollHeight - 1
            if (atBottom) {
              scroll.stickyScroll = true
              props.onAwayChange?.(false)
            }
          }, 0)
        }}
        verticalScrollbarOptions={{
          paddingLeft: 1,
          visible: true,
          trackOptions: {
            backgroundColor: theme.background.base,
            foregroundColor: theme.border.base,
          },
        }}
      >
        <box flexDirection="column" gap={1} paddingRight={1}>
          {props.children}
        </box>
      </scrollbox>
    </Show>
  )
}

export function MessageFeed(props: {
  sessionID: string | null
  emptyTitle: string
  emptyHint: string
  accentColor: () => ReturnType<typeof useTheme>["text"]["base"]
  orchestratorAccent: () => ReturnType<typeof useTheme>["text"]["base"]
  showThinking: () => boolean
  showCode: () => boolean
  onToggleThinking: () => void
  onOpenDiff: () => void
  scrollRef?: (box: ScrollBoxRenderable | undefined) => void
  onScrollFocus?: () => void
  onAwayChange?: (away: boolean) => void
}) {
  const data = useData()
  const theme = useTheme()
  const themes = useThemes()
  const messages = createMemo<readonly SessionMessageInfo[]>(() =>
    props.sessionID ? data.session.message.list(props.sessionID) : [],
  )

  function previewLineColor(kind: ToolPreviewLineKind) {
    if (kind === "add") return theme.diff.text.added
    if (kind === "remove") return theme.diff.text.removed
    if (kind === "meta") return theme.diff.text.hunkHeader
    return theme.text.base
  }

  return (
    <BatonFeedScrollbox
      hasItems={messages().length > 0}
      emptyTitle={props.emptyTitle}
      emptyHint={props.emptyHint}
      accentColor={props.accentColor}
      scrollRef={props.scrollRef}
      onScrollFocus={props.onScrollFocus}
      onAwayChange={props.onAwayChange}
    >
      <For each={messages()}>
        {(msg) => (
          <Switch>
            <Match when={msg.type === "user"}>
              <box
                border={["left"]}
                customBorderChars={SplitBorder.customBorderChars}
                borderColor={theme.border.base}
                paddingLeft={1}
                flexDirection="column"
              >
                <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                  PROMPT
                </text>
                <BatonMarkdown content={msg.type === "user" ? hidePromptDiff(msg.text) : ""} />
              </box>
            </Match>
            <Match when={msg.type === "assistant"}>
              <box flexDirection="column" gap={0}>
                <For each={msg.type === "assistant" ? msg.content : []}>
                  {(part) => (
                    <Switch>
                      <Match when={part.type === "reasoning" && part.text.trim().length > 0}>
                        <box flexDirection="column" onMouseUp={props.onToggleThinking}>
                          <Show
                            when={props.showThinking()}
                            fallback={
                              <text fg={theme.text.faint}>
                                {part.type === "reasoning" ? `▸ ${thinkingLabel(part)} (Ctrl+E shows it)` : ""}
                              </text>
                            }
                          >
                            <box flexDirection="column" gap={0}>
                              <text fg={theme.text.faint}>▾ Thinking:</text>
                              <BatonMarkdown
                                content={part.type === "reasoning" ? part.text : ""}
                                streaming={
                                  part.type === "reasoning" &&
                                  part.time?.completed === undefined &&
                                  msg.type === "assistant" &&
                                  msg.time.completed === undefined
                                }
                                muted={true}
                              />
                            </box>
                          </Show>
                        </box>
                      </Match>
                      <Match when={part.type === "text" && part.text.trim().length > 0}>
                        <BatonAssistantBlock
                          text={part.type === "text" ? part.text : ""}
                          streaming={msg.type === "assistant" && msg.time.completed === undefined}
                          orchestratorAccent={props.orchestratorAccent}
                        />
                      </Match>
                      <Match when={part.type === "tool"}>
                        {(() => {
                          if (part.type !== "tool") return null
                          const info = createMemo(() => formatToolSummary(part))
                          const preview = createMemo(() =>
                            props.showCode() ? formatToolCodePreview(part, 12) : undefined,
                          )
                          const fg = () => {
                            const summary = info()
                            if (summary.status === "error") return theme.text.feedback.error.base
                            if (summary.isFileEdit) return theme.text.action.primary.base
                            return theme.text.muted
                          }
                          const suffix = () => {
                            const summary = info()
                            const parts: string[] = []
                            if (summary.target) parts.push(summary.target)
                            if (summary.durationLabel) parts.push(`(${summary.durationLabel})`)
                            if (summary.status === "running" || summary.status === "streaming") parts.push("…")
                            if (summary.status === "error") parts.push("[ERR]")
                            return parts.length > 0 ? ` ${parts.join(" ")}` : ""
                          }
                          return (
                            <box
                              flexDirection="column"
                              onMouseUp={() => (info().isFileEdit ? props.onOpenDiff() : undefined)}
                            >
                              <text fg={fg()}>{`  ${info().icon} ${info().label}${suffix()}`}</text>
                              <Show when={preview()}>
                                {(resolved) => (
                                  <Show when={resolved().lines.length > 0}>
                                    <box
                                      border={["left"]}
                                      customBorderChars={SplitBorder.customBorderChars}
                                      borderColor={info().isFileEdit ? props.accentColor() : theme.border.base}
                                      paddingLeft={1}
                                      marginLeft={2}
                                      flexDirection="column"
                                    >
                                      <Show when={resolved().header}>
                                        {(header) => <text fg={theme.text.faint}>{header()}</text>}
                                      </Show>
                                      <Show
                                        when={resolved().filetype}
                                        fallback={
                                          <For each={resolved().lines}>
                                            {(line) => (
                                              <text fg={previewLineColor(line.kind)} wrapMode="none">
                                                {line.text}
                                              </text>
                                            )}
                                          </For>
                                        }
                                      >
                                        {(filetype) => (
                                          <code
                                            filetype={filetype()}
                                            syntaxStyle={themes.currentSyntax()}
                                            content={resolved()
                                              .lines.map((line) => line.text)
                                              .join("\n")}
                                            conceal={false}
                                            wrapMode="none"
                                            fg={theme.text.base}
                                          />
                                        )}
                                      </Show>
                                      <Show when={resolved().truncatedCount > 0}>
                                        <text fg={theme.text.faint}>
                                          {`… ${resolved().truncatedCount.toLocaleString("en-US")} more lines${info().isFileEdit ? " · click for full diff" : ""}`}
                                        </text>
                                      </Show>
                                    </box>
                                  </Show>
                                )}
                              </Show>
                            </box>
                          )
                        })()}
                      </Match>
                    </Switch>
                  )}
                </For>
                <Show when={msg.type === "assistant" && msg.error}>
                  <text fg={theme.text.feedback.error.base}>
                    {msg.type === "assistant" && msg.error ? `Error: ${msg.error.message}` : ""}
                  </text>
                </Show>
              </box>
            </Match>
            <Match when={msg.type === "idle" && msg.outcome === "failed"}>
              <text fg={theme.text.feedback.error.base}>
                {msg.type === "idle" && msg.outcome === "failed" && msg.error
                  ? // SAFETY: idle failed event carries an unstructured error object with optional message.
                    `Execution failed: ${String((msg.error as { message?: unknown }).message ?? "unknown error")}`
                  : "Execution failed"}
              </text>
            </Match>
          </Switch>
        )}
      </For>
    </BatonFeedScrollbox>
  )
}

export function CliMessageFeed(props: {
  messages: readonly BatonCliMessage[]
  harnessName: string
  nowMs: () => number
  emptyTitle: string
  emptyHint: string
  accentColor: () => ReturnType<typeof useTheme>["text"]["base"]
  orchestratorAccent: () => ReturnType<typeof useTheme>["text"]["base"]
  scrollRef?: (box: ScrollBoxRenderable | undefined) => void
  onScrollFocus?: () => void
  onAwayChange?: (away: boolean) => void
}) {
  const theme = useTheme()

  return (
    <BatonFeedScrollbox
      hasItems={props.messages.length > 0}
      emptyTitle={props.emptyTitle}
      emptyHint={props.emptyHint}
      accentColor={props.accentColor}
      scrollRef={props.scrollRef}
      onScrollFocus={props.onScrollFocus}
      onAwayChange={props.onAwayChange}
    >
      <For each={props.messages}>
        {(msg) => (
          <Switch>
            <Match when={msg.role === "user"}>
              <box
                border={["left"]}
                customBorderChars={SplitBorder.customBorderChars}
                borderColor={theme.border.base}
                paddingLeft={1}
                flexDirection="column"
              >
                <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                  PROMPT
                </text>
                <BatonMarkdown content={hidePromptDiff(msg.text)} />
              </box>
            </Match>
            <Match when={msg.role === "assistant"}>
              <box flexDirection="column" gap={0}>
                <Show when={msg.text.trim().length > 0}>
                  <BatonAssistantBlock
                    text={msg.text}
                    streaming={Boolean(msg.streaming)}
                    orchestratorAccent={props.orchestratorAccent}
                  />
                </Show>
                <Show when={msg.streaming && msg.text.trim().length === 0}>
                  <text
                    fg={theme.text.muted}
                  >{`Running ${props.harnessName}… ${formatWallTime(props.nowMs() - msg.timestamp)}`}</text>
                </Show>
                <Show when={msg.error}>
                  <text fg={theme.text.feedback.error.base}>{`Error: ${msg.error}`}</text>
                </Show>
              </box>
            </Match>
          </Switch>
        )}
      </For>
    </BatonFeedScrollbox>
  )
}

export function CollapsedPaneControl(props: {
  wide: boolean
  shortTitle: string
  fullTitle: string
  hotkeyHint: string
  icon: string
  accent: RGBA
  busy: boolean
  busyLabel: string
  tick: number
  onExpand: () => void
}) {
  const theme = useTheme()
  return (
    <Show
      when={props.wide}
      fallback={
        <box
          flexShrink={0}
          height={3}
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          gap={1}
          onMouseUp={props.onExpand}
          border={["top", "right", "bottom", "left"]}
          customBorderChars={SplitBorder.customBorderChars}
          borderColor={props.busy ? props.accent : theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={props.accent} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={1}>
            {`[+] ${props.icon} ${props.fullTitle}`}
          </text>
          <Show
            when={props.busy}
            fallback={
              <text fg={theme.text.faint} wrapMode="none" flexShrink={0}>
                {props.hotkeyHint}
              </text>
            }
          >
            <Spinner color={props.accent}>{props.busyLabel}</Spinner>
          </Show>
        </box>
      }
    >
      <box
        flexShrink={0}
        flexGrow={0}
        width={5}
        flexDirection="column"
        alignItems="center"
        justifyContent="space-between"
        onMouseUp={props.onExpand}
        border={["top", "right", "bottom", "left"]}
        customBorderChars={SplitBorder.customBorderChars}
        borderColor={props.busy ? props.accent : theme.border.base}
      >
        <box flexDirection="column" alignItems="center">
          <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD} wrapMode="none">
            [+]
          </text>
          <text fg={props.accent} attributes={TextAttributes.BOLD} wrapMode="none">
            {props.icon}
          </text>
          <text fg={props.accent} attributes={TextAttributes.BOLD} wrapMode="none">
            {props.shortTitle}
          </text>
        </box>
        <text fg={props.busy ? props.accent : theme.text.faint} wrapMode="none">
          {props.busy ? (RELAY_DOTS[props.tick % RELAY_DOTS.length] ?? "*") : "·"}
        </text>
      </box>
    </Show>
  )
}
