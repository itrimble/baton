import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  type ParentProps,
} from "solid-js"
import { TextAttributes, type RGBA, type ScrollBoxRenderable, type TextareaRenderable } from "@opentui/core"
import type { SessionMessageInfo } from "@opencode/client"
import { useBaton } from "../../context/baton"
import { useData } from "../../context/data"
import { useLocation } from "../../context/location"
import { useTheme, useThemes } from "../../context/theme"
import { useRoute } from "../../context/route"
import { useExit } from "../../context/exit"
import { useDialog } from "../../ui/dialog"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { useConfig, useCursorStyle } from "../../config"
import { Keymap } from "../../context/keymap"
import { SplitBorder } from "../../ui/border"
import { Spinner } from "../../component/spinner"
import { PatchDiff } from "../../component/patch-diff"
import { DialogConfig } from "../../component/dialog-config"
import { DialogMcp } from "../../component/dialog-mcp"
import { DialogSkill } from "../../component/dialog-skill"
import { DialogThemeList } from "../../component/dialog-theme-list"
import { DialogUsage } from "../../component/usage"
import { DialogStatus } from "../../component/dialog-status"
import { DialogIntegration } from "../../component/dialog-integration"
import { DialogModel } from "../../component/dialog-model"
import { DialogBatonStats } from "../../component/dialog-baton-stats"
import { DialogBatonImport } from "../../component/dialog-baton-import"
import { DialogBatonSubscriptions } from "../../component/dialog-baton-subscriptions"
import { DialogBatonMachines } from "../../component/dialog-baton-machines"
import { DialogBatonHelp } from "../../component/dialog-baton-help"
import { BatonPipeline } from "../../component/baton-pipeline"
import { PermissionPrompt } from "../session/permission"
import { getScrollAcceleration } from "../../util/scroll"
import { emptyPrompt, usePromptHistory } from "../../prompt/history"
import { useToast } from "../../ui/toast"
import type { BatonCliMessage, BatonTask, ModelSelection } from "../../baton/types"
import { cliHarnessDisplayName, isCliHarnessModel } from "../../baton/subscriptions"
import { filterSlashCommands, resolveSlashCommand } from "../../baton/commands"
import {
  computeComposerHeight,
  computePaneLayout,
  computeSplitGrow,
  formatAssistantDisplay,
  formatToolCodePreview,
  formatToolSummary,
  type SplitBias,
  type ToolPreviewLineKind,
  type ZoomTarget,
} from "../../baton/format"
import {
  NF,
  RELAY_DOTS,
  batonPassBanner,
  phaseTagline,
  providerIcon,
  renderSparkline,
} from "../../baton/icons"
import {
  formatBytesGiB,
  formatClockTime,
  formatContextKi,
  formatDurationCompact,
  formatTokensCompact,
  formatTps,
  formatTtft,
  renderMeterBar,
  selectActiveHost,
} from "../../baton/telemetry"

type InputMode = "handoff" | "orchestrator" | "coder"
type DrawerTab = "tasks" | "diff" | "tests" | "stats"

function formatModel(model: ModelSelection | null, maxLen = 36): string {
  if (!model) return "unassigned"
  const full = `${model.providerID}/${model.modelID}`
  if (full.length <= maxLen) return full
  return `${full.slice(0, Math.max(8, maxLen - 1))}…`
}

function BatonMarkdown(props: {
  content: string
  streaming?: boolean
  muted?: boolean
}) {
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
              {(task) => (
                <text fg={theme.text.muted}>{`${taskMarker(task.status)} ${task.id}: ${task.title}`}</text>
              )}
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
              <BatonMarkdown content={verdict().feedback} streaming={false} muted={true} />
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

function MessageFeed(props: {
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
                    <BatonMarkdown content={msg.type === "user" ? msg.text : ""} />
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
                                    {part.type === "reasoning"
                                      ? `▸ Thinking (${part.text.split("\n").length}L · ${part.text.length}c · Ctrl+E)`
                                      : ""}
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
                                          <For each={resolved().lines}>
                                            {(line) => (
                                              <text fg={previewLineColor(line.kind)} wrapMode="none">
                                                {line.text}
                                              </text>
                                            )}
                                          </For>
                                          <Show when={resolved().truncatedCount > 0}>
                                            <text fg={theme.text.faint}>
                                              {`… +${resolved().truncatedCount} more lines · click for full diff`}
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
                      ? `Execution failed: ${String((msg.error as { message?: unknown }).message ?? "unknown error")}`
                      : "Execution failed"}
                  </text>
                </Match>
              </Switch>
            )}
          </For>
    </BatonFeedScrollbox>
  )
}

function CliMessageFeed(props: {
  messages: readonly BatonCliMessage[]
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
                    <BatonMarkdown content={msg.text} />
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
                      <text fg={theme.text.muted}>Running mcode exec…</text>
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

function taskMarker(status: BatonTask["status"]): string {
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

function CollapsedPaneControl(props: {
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

export function BatonWorkspace() {
  const baton = useBaton()
  const data = useData()
  const location = useLocation()
  const theme = useTheme()
  const route = useRoute()
  const exit = useExit()
  const dialog = useDialog()
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const cursorStyle = useCursorStyle()
  const config = useConfig().data

  const [mode, setMode] = createSignal<InputMode>("handoff")
  const [drawerOpen, setDrawerOpen] = createSignal(dimensions().height >= 26)
  const [drawerTab, setDrawerTab] = createSignal<DrawerTab>("tasks")
  const [showThinking, setShowThinking] = createSignal(false)
  const [showCode, setShowCode] = createSignal(true)
  const [zoomTarget, setZoomTarget] = createSignal<ZoomTarget>("none")
  const [orchCollapsed, setOrchCollapsed] = createSignal(false)
  const [coderCollapsed, setCoderCollapsed] = createSignal(false)
  const [splitBias, setSplitBias] = createSignal<SplitBias>("balanced")
  const [animTick, setAnimTick] = createSignal(0)
  const [nowMs, setNowMs] = createSignal(Date.now())
  const [inputText, setInputText] = createSignal("")
  const [slashIndex, setSlashIndex] = createSignal(0)
  const [slashDismissed, setSlashDismissed] = createSignal(false)
  const [scrollPane, setScrollPane] = createSignal<"orchestrator" | "coder">("orchestrator")
  const [orchAway, setOrchAway] = createSignal(false)
  const [coderAway, setCoderAway] = createSignal(false)
  const [textareaTarget, setTextareaTarget] = createSignal<TextareaRenderable | undefined>()
  let textarea: TextareaRenderable | undefined
  let orchScroll: ScrollBoxRenderable | undefined
  let coderScroll: ScrollBoxRenderable | undefined
  let lastHistoryText: string | undefined
  const history = usePromptHistory(() => ({ ...emptyPrompt(), text: inputText() }))
  onCleanup(() => setTextareaTarget(undefined))

  const wide = createMemo(() => dimensions().width >= 100)
  const compactHeader = createMemo(() => dimensions().width < 118)
  const composerHeight = createMemo(() => computeComposerHeight(inputText(), Math.max(24, dimensions().width - 8)))
  const splitGrow = createMemo(() => computeSplitGrow(splitBias()))
  const paneLayout = createMemo(() =>
    computePaneLayout({
      zoomTarget: zoomTarget(),
      orchestratorCollapsed: orchCollapsed(),
      coderCollapsed: coderCollapsed(),
    }),
  )
  const orchestratorAccent = () => theme.categorical[0][500]
  const coderAccent = () => (theme.categorical[1] ?? theme.categorical[0])[500]
  const scrollAcceleration = createMemo(() => getScrollAcceleration(config))

  function setPaneCollapsed(pane: "orchestrator" | "coder", collapsed: boolean) {
    if (pane === "orchestrator") {
      setOrchCollapsed(collapsed)
      if (collapsed) {
        if (zoomTarget() === "orchestrator") setZoomTarget("none")
        if (!coderCollapsed() && scrollPane() === "orchestrator") setScrollPane("coder")
        return
      }
      if (zoomTarget() === "coder" || zoomTarget() === "diff") setZoomTarget("none")
      return
    }
    setCoderCollapsed(collapsed)
    if (collapsed) {
      if (zoomTarget() === "coder") setZoomTarget("none")
      if (!orchCollapsed() && scrollPane() === "coder") setScrollPane("orchestrator")
      return
    }
    if (zoomTarget() === "orchestrator" || zoomTarget() === "diff") setZoomTarget("none")
  }

  function togglePaneCollapse(pane: "orchestrator" | "coder") {
    const next = pane === "orchestrator" ? !orchCollapsed() : !coderCollapsed()
    setPaneCollapsed(pane, next)
    if (orchCollapsed() && coderCollapsed()) setDrawerOpen(true)
  }

  function openDiffDrawer() {
    setDrawerOpen(true)
    setDrawerTab("diff")
    void baton.refreshDiff()
  }

  function applyZoom(target: ZoomTarget) {
    setZoomTarget(target)
    if (target === "diff") {
      setDrawerOpen(true)
      setDrawerTab("diff")
      void baton.refreshDiff()
    }
  }

  function cycleZoom() {
    const order: ZoomTarget[] = ["none", "orchestrator", "coder", "diff"]
    const next = order[(order.indexOf(zoomTarget()) + 1) % order.length] ?? "none"
    applyZoom(next)
  }

  function stepSplit(direction: "left" | "right") {
    const current = splitBias()
    if (direction === "left") {
      setSplitBias(current === "coder" ? "balanced" : "orchestrator")
      return
    }
    setSplitBias(current === "orchestrator" ? "balanced" : "coder")
  }

  const useCliOrchestrator = createMemo(() => isCliHarnessModel(baton.state.orchestratorModel))
  const useCliCoder = createMemo(() => isCliHarnessModel(baton.state.coderModel))

  const slashMatches = createMemo(() => (slashDismissed() ? [] : filterSlashCommands(inputText(), 8)))
  const slashPopupOpen = createMemo(() => slashMatches().length > 0)

  createEffect(() => {
    const max = slashMatches().length
    if (max === 0) {
      setSlashIndex(0)
      return
    }
    if (slashIndex() >= max) {
      setSlashIndex(max - 1)
    }
  })

  const orchestratorBusy = createMemo(
    () =>
      baton.state.orchestratorCliBusy ||
      Boolean(
        baton.state.orchestratorSessionID &&
          !baton.state.orchestratorSessionID.startsWith("cli:") &&
          data.session.status(baton.state.orchestratorSessionID) === "running",
      ),
  )
  const coderBusy = createMemo(
    () =>
      baton.state.coderCliBusy ||
      Boolean(
        baton.state.coderSessionID &&
          !baton.state.coderSessionID.startsWith("cli:") &&
          data.session.status(baton.state.coderSessionID) === "running",
      ),
  )

  const animActive = createMemo(
    () => baton.isRunning() || orchestratorBusy() || coderBusy() || baton.transition.until > nowMs(),
  )

  createEffect(() => {
    if (!animActive()) return
    const timer = setInterval(() => {
      setAnimTick((tick) => (tick + 1) % 10000)
      setNowMs(Date.now())
    }, 140)
    onCleanup(() => clearInterval(timer))
  })

  // Auto-open the live diff drawer and poll git diff while the Local Coder is editing files.
  let previousCoderPhase = baton.state.phase
  createEffect(() => {
    const phase = baton.state.phase
    if (phase === "coding" && previousCoderPhase !== "coding") {
      setDrawerTab("diff")
      if (dimensions().height >= 26) setDrawerOpen(true)
    }
    previousCoderPhase = phase
  })

  createEffect(() => {
    if (baton.state.phase !== "coding" && !coderBusy()) return
    void baton.refreshDiff()
    const timer = setInterval(() => {
      void baton.refreshDiff()
    }, 2500)
    onCleanup(() => clearInterval(timer))
  })

  const pendingPermission = createMemo(() => {
    const id = baton.state.coderSessionID
    if (!id) return undefined
    return data.session.permission.list(id)?.[0]
  })

  function focusInput() {
    setTimeout(() => {
      if (!textarea || textarea.isDestroyed) return
      if (dialog.stack.length > 0 || pendingPermission()) return
      textarea.focus()
    }, 10)
  }

  onMount(() => {
    focusInput()
  })

  createEffect(() => {
    if (dialog.stack.length === 0 && !pendingPermission()) {
      focusInput()
    }
  })

  function cycleMode() {
    const current = mode()
    const next: InputMode =
      current === "handoff" ? "orchestrator" : current === "orchestrator" ? "coder" : "handoff"
    setMode(next)
    setNowMs(Date.now())
    baton.pulseTransition(
      "phase",
      next === "handoff"
        ? "Mode -> Baton Relay"
        : next === "orchestrator"
          ? "Mode -> Direct Orchestrator"
          : "Mode -> Direct Coder",
      next === "coder" ? "to-coder" : "to-orch",
      1500,
    )
  }

  function fillCommand(commandText: string) {
    if (!textarea || textarea.isDestroyed) return
    textarea.setText(commandText)
    textarea.gotoLineEnd()
    setInputText(commandText)
    setSlashDismissed(false)
    focusInput()
  }

  function runSlashCommand(cmdName: string, arg: string) {
    switch (cmdName.toLowerCase()) {
      case "orchestrator":
      case "orch":
        if (arg) {
          baton.pulseTransition("phase", "Direct -> Orchestrator", "to-orch", 1500)
          void baton.sendDirect("orchestrator", arg)
          return
        }
        baton.openModelPicker("orchestrator")
        return
      case "coder":
      case "local":
        if (arg) {
          baton.pulseTransition("phase", "Direct -> Coder", "to-coder", 1500)
          void baton.sendDirect("coder", arg)
          return
        }
        baton.openModelPicker("coder")
        return
      case "machines":
      case "machine":
      case "host":
      case "hosts":
      case "remote":
      case "tailscale":
      case "ts": {
        const lower = arg.trim().toLowerCase()
        if (!lower) {
          dialog.replace(() => <DialogBatonMachines baton={baton} role="coder" />)
          return
        }
        if (lower === "refresh" || lower === "scan") {
          toast.show({ variant: "info", message: "Scanning Tailscale peers and LLM ports…" })
          void baton.refreshMachines({ probeTargets: true })
          return
        }
        void baton.switchMachine(arg)
        return
      }
      case "models":
      case "model": {
        const lower = arg.toLowerCase()
        if (lower === "all" || lower === "catalog") {
          dialog.replace(() => <DialogModel />)
          return
        }
        if (lower === "coder" || lower === "local") {
          baton.openModelPicker("coder")
          return
        }
        baton.openModelPicker("orchestrator")
        return
      }
      case "settings":
      case "config":
        dialog.replace(() => <DialogConfig />)
        return
      case "help":
      case "?":
        dialog.replace(() => <DialogBatonHelp />)
        return
      case "stats":
      case "telemetry":
        if (arg.toLowerCase() === "drawer") {
          setDrawerOpen(true)
          setDrawerTab("stats")
          void baton.refreshTelemetry()
          return
        }
        dialog.replace(() => <DialogBatonStats baton={baton} />)
        return
      case "import":
      case "plugins":
        dialog.replace(() => <DialogBatonImport baton={baton} />)
        return
      case "subscriptions":
      case "subscription":
      case "subs":
      case "sub":
      case "login":
      case "auth":
        dialog.replace(() => <DialogBatonSubscriptions baton={baton} />)
        return
      case "skills":
        if (arg.toLowerCase() === "import") {
          dialog.replace(() => <DialogBatonImport baton={baton} />)
          return
        }
        dialog.replace(() => (
          <DialogSkill
            location={location.ref}
            onSelect={(skill) => {
              if (textarea && !textarea.isDestroyed) {
                textarea.insertText(`/${skill} `)
                setInputText(textarea.plainText)
              }
              dialog.clear()
            }}
          />
        ))
        return
      case "mcp":
        dialog.replace(() => <DialogMcp />)
        return
      case "themes":
      case "theme":
        dialog.replace(() => <DialogThemeList />)
        return
      case "usage":
        dialog.replace(() => <DialogUsage />)
        return
      case "status":
        dialog.replace(() => <DialogStatus />)
        return
      case "connect":
        dialog.replace(() => <DialogIntegration />)
        return
      case "test":
      case "tests":
        setDrawerOpen(true)
        setDrawerTab("tests")
        void baton.runTestsNow(arg || undefined)
        return
      case "review":
        void baton.runReviewNow()
        return
      case "diff":
        setDrawerOpen(true)
        setDrawerTab("diff")
        void baton.refreshDiff()
        return
      case "tasks":
        setDrawerOpen(true)
        setDrawerTab("tasks")
        return
      case "drawer":
        setDrawerOpen((open) => {
          const next = !open
          if (next && drawerTab() === "diff") void baton.refreshDiff()
          if (next && drawerTab() === "stats") void baton.refreshTelemetry()
          return next
        })
        return
      case "rounds": {
        const parsed = Number(arg)
        if (!Number.isFinite(parsed) || parsed < 1) {
          toast.show({ variant: "warning", message: "Usage: /rounds <1-8>" })
          return
        }
        baton.setMaxRounds(parsed)
        toast.show({ variant: "info", message: `Max rounds set to ${baton.state.maxRounds}` })
        return
      }
      case "abort":
      case "stop":
        void baton.abort()
        return
      case "zoom": {
        const lower = arg.toLowerCase()
        if (!lower) {
          cycleZoom()
          return
        }
        if (lower === "orch" || lower === "orchestrator") {
          applyZoom("orchestrator")
          return
        }
        if (lower === "coder" || lower === "local") {
          applyZoom("coder")
          return
        }
        if (lower === "diff") {
          applyZoom("diff")
          return
        }
        if (lower === "none" || lower === "reset" || lower === "off") {
          applyZoom("none")
          return
        }
        toast.show({ variant: "warning", message: "Usage: /zoom [orch|coder|diff|reset]" })
        return
      }
      case "split": {
        const lower = arg.toLowerCase()
        if (!lower || lower === "even" || lower === "balanced" || lower === "reset") {
          setSplitBias("balanced")
          return
        }
        if (lower === "orch" || lower === "orchestrator") {
          setSplitBias("orchestrator")
          return
        }
        if (lower === "coder" || lower === "local") {
          setSplitBias("coder")
          return
        }
        toast.show({ variant: "warning", message: "Usage: /split [orch|coder|even]" })
        return
      }
      case "collapse": {
        const lower = arg.toLowerCase()
        if (!lower) {
          if (orchCollapsed() || coderCollapsed()) {
            setPaneCollapsed("orchestrator", false)
            setPaneCollapsed("coder", false)
            return
          }
          toast.show({ variant: "info", message: "Usage: /collapse [orch|coder|both|none] (or Alt+1 / Alt+2)" })
          return
        }
        if (lower === "orch" || lower === "orchestrator") {
          setPaneCollapsed("orchestrator", true)
          if (coderCollapsed()) setDrawerOpen(true)
          return
        }
        if (lower === "coder" || lower === "local") {
          setPaneCollapsed("coder", true)
          if (orchCollapsed()) setDrawerOpen(true)
          return
        }
        if (lower === "both") {
          setPaneCollapsed("orchestrator", true)
          setPaneCollapsed("coder", true)
          setDrawerOpen(true)
          return
        }
        if (lower === "none" || lower === "off" || lower === "reset" || lower === "expand" || lower === "all") {
          setPaneCollapsed("orchestrator", false)
          setPaneCollapsed("coder", false)
          return
        }
        toast.show({ variant: "warning", message: "Usage: /collapse [orch|coder|both|none]" })
        return
      }
      case "expand": {
        const lower = arg.toLowerCase()
        if (lower === "orch" || lower === "orchestrator") {
          setPaneCollapsed("orchestrator", false)
          return
        }
        if (lower === "coder" || lower === "local") {
          setPaneCollapsed("coder", false)
          return
        }
        setPaneCollapsed("orchestrator", false)
        setPaneCollapsed("coder", false)
        return
      }
      case "thinking":
      case "think":
      case "reasoning":
        setShowThinking((prev) => !prev)
        return
      case "code":
      case "preview":
        setShowCode((prev) => !prev)
        return
      case "keep":
      case "accept":
      case "approve":
        baton.acceptReview()
        return
      case "revert":
        void baton.revertDiff()
        return
      case "reset":
      case "clear":
        baton.resetWorkspace()
        return
      case "classic":
      case "home":
        route.navigate({ type: "home" })
        return
      case "exit":
      case "quit":
      case "q":
        if (baton.isRunning()) void baton.abort()
        exit()
        return
      default:
        toast.show({
          variant: "info",
          message:
            "Try /subs, /models, /settings, /stats, /import, /skills, /mcp, /themes, /help, /classic",
        })
        return
    }
  }

  function resolveScrollTarget(paneOverride?: "orchestrator" | "coder") {
    const layout = paneLayout()
    const preferred =
      paneOverride ??
      (zoomTarget() === "orchestrator"
        ? "orchestrator"
        : zoomTarget() === "coder"
          ? "coder"
          : scrollPane())
    const pane =
      preferred === "orchestrator" && layout.orchestrator !== "expanded" && layout.coder === "expanded"
        ? "coder"
        : preferred === "coder" && layout.coder !== "expanded" && layout.orchestrator === "expanded"
          ? "orchestrator"
          : preferred
    const box = pane === "coder" ? (coderScroll ?? orchScroll) : (orchScroll ?? coderScroll)
    const resolvedPane: "orchestrator" | "coder" = box === coderScroll ? "coder" : "orchestrator"
    return { pane: resolvedPane, box }
  }

  function setPaneAway(pane: "orchestrator" | "coder", away: boolean) {
    if (pane === "coder") {
      setCoderAway(away)
      return
    }
    setOrchAway(away)
  }

  function scrollActivePane(delta: number, paneOverride?: "orchestrator" | "coder") {
    const { pane, box } = resolveScrollTarget(paneOverride)
    if (!box || box.isDestroyed) return
    if (delta < 0) {
      box.stickyScroll = false
      box.scrollBy(delta)
      setPaneAway(pane, true)
      return
    }
    box.scrollBy(delta)
    const atBottom = box.scrollTop + box.viewport.height >= box.scrollHeight - 1
    if (atBottom) {
      box.stickyScroll = true
      setPaneAway(pane, false)
    }
  }

  function scrollPaneToBottom(pane: "orchestrator" | "coder") {
    const { box } = resolveScrollTarget(pane)
    if (!box || box.isDestroyed) return
    box.stickyScroll = true
    box.scrollTo(box.scrollHeight)
    setPaneAway(pane, false)
  }

  function pageDelta(fraction: number, sign: 1 | -1) {
    const { box } = resolveScrollTarget()
    const height = box && !box.isDestroyed ? box.viewport.height : 16
    return sign * Math.max(4, Math.floor(height * fraction))
  }

  function submit() {
    if (!textarea || textarea.isDestroyed) return
    const raw = textarea.plainText.trim()
    if (!raw) return
    void history.append({ ...emptyPrompt(), text: raw })
    textarea.setText("")
    setInputText("")
    setSlashDismissed(false)

    if (raw.startsWith("/")) {
      const [cmd, ...rest] = raw.slice(1).split(/\s+/)
      const arg = rest.join(" ").trim()
      const rawCmd = (cmd ?? "").toLowerCase()
      const exact = resolveSlashCommand(rawCmd)
      if (!exact && !arg && slashPopupOpen()) {
        const highlighted = slashMatches()[slashIndex()]
        if (highlighted) {
          if (highlighted.takesArg) {
            fillCommand(`/${highlighted.name} `)
            return
          }
          runSlashCommand(highlighted.name, "")
          return
        }
      }
      if (exact?.takesArg && !arg) {
        fillCommand(`/${exact.name} `)
        return
      }
      runSlashCommand(rawCmd === "expand" ? "expand" : (exact?.name ?? rawCmd), arg)
      return
    }

    const currentMode = mode()
    if (currentMode === "handoff") {
      void baton.runHandoff(raw)
    } else if (currentMode === "orchestrator") {
      void baton.sendDirect("orchestrator", raw)
    } else {
      void baton.sendDirect("coder", raw)
    }
  }

  Keymap.createLayer(() => ({
    target: textareaTarget,
    enabled: () =>
      textareaTarget() !== undefined && slashPopupOpen() && dialog.stack.length === 0 && !pendingPermission(),
    priority: 10,
    commands: [
      {
        id: "baton.slash.up",
        bind: "up",
        title: "Previous slash command",
        group: "Baton",
        run: () => {
          const count = slashMatches().length
          if (count > 0) setSlashIndex((idx) => (idx - 1 + count) % count)
        },
      },
      {
        id: "baton.slash.prev",
        bind: "ctrl+p",
        title: "Previous slash command",
        group: "Baton",
        run: () => {
          const count = slashMatches().length
          if (count > 0) setSlashIndex((idx) => (idx - 1 + count) % count)
        },
      },
      {
        id: "baton.slash.down",
        bind: "down",
        title: "Next slash command",
        group: "Baton",
        run: () => {
          const count = slashMatches().length
          if (count > 0) setSlashIndex((idx) => (idx + 1) % count)
        },
      },
      {
        id: "baton.slash.next",
        bind: "ctrl+n",
        title: "Next slash command",
        group: "Baton",
        run: () => {
          const count = slashMatches().length
          if (count > 0) setSlashIndex((idx) => (idx + 1) % count)
        },
      },
      {
        id: "baton.slash.complete",
        bind: "tab",
        title: "Complete slash command",
        group: "Baton",
        run: () => {
          const chosen = slashMatches()[slashIndex()]
          if (!chosen) return
          fillCommand(`/${chosen.name}${chosen.takesArg ? " " : ""}`)
        },
      },
      {
        id: "baton.slash.dismiss",
        bind: "escape",
        title: "Dismiss slash menu",
        group: "Baton",
        run: () => setSlashDismissed(true),
      },
    ],
  }))

  Keymap.createLayer(() => ({
    mode: "global",
    enabled: () => dialog.stack.length === 0 && !pendingPermission(),
    priority: 3,
    commands: [
      {
        id: "session.page.up",
        title: "Scroll pane page up",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.5, -1)),
      },
      {
        id: "session.page.down",
        title: "Scroll pane page down",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.5, 1)),
      },
      {
        id: "session.half.page.up",
        title: "Scroll pane half page up",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.25, -1)),
      },
      {
        id: "session.half.page.down",
        title: "Scroll pane half page down",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.25, 1)),
      },
      {
        id: "session.line.up",
        title: "Scroll pane line up",
        group: "Baton",
        run: () => scrollActivePane(-3),
      },
      {
        id: "session.line.down",
        title: "Scroll pane line down",
        group: "Baton",
        run: () => scrollActivePane(3),
      },
      {
        id: "baton.scroll.up",
        bind: "shift+up",
        title: "Scroll active pane up",
        group: "Baton",
        run: () => scrollActivePane(-4),
      },
      {
        id: "baton.scroll.down",
        bind: "shift+down",
        title: "Scroll active pane down",
        group: "Baton",
        run: () => scrollActivePane(4),
      },
      {
        id: "baton.scroll.page_up",
        bind: "alt+up",
        title: "Scroll active pane up (alt)",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.5, -1)),
      },
      {
        id: "baton.scroll.page_down",
        bind: "alt+down",
        title: "Scroll active pane down (alt)",
        group: "Baton",
        run: () => scrollActivePane(pageDelta(0.5, 1)),
      },
    ],
  }))

  Keymap.createLayer(() => ({
    mode: "base",
    enabled: () => dialog.stack.length === 0 && !pendingPermission(),
    priority: 1,
    commands: [
      {
        id: "baton.pick.orchestrator",
        bind: "ctrl+o",
        title: "Pick Cloud Orchestrator",
        group: "Baton",
        run: () => baton.openModelPicker("orchestrator"),
      },
      {
        id: "baton.pick.coder",
        bind: "ctrl+k",
        title: "Pick Local Coder",
        group: "Baton",
        run: () => baton.openModelPicker("coder"),
      },
      {
        id: "baton.pick.machine",
        bind: "ctrl+m",
        title: "Switch remote / Tailscale / local machine",
        group: "Baton",
        run: () => baton.openMachinePicker("coder"),
      },
      {
        id: "baton.toggle.drawer",
        bind: "ctrl+d",
        title: "Toggle shared state drawer",
        group: "Baton",
        run: () => setDrawerOpen((open) => !open),
      },
      {
        id: "baton.run.review",
        bind: "ctrl+r",
        title: "Run Orchestrator review",
        group: "Baton",
        run: () => void baton.runReviewNow(),
      },
      {
        id: "baton.run.tests",
        bind: "ctrl+t",
        title: "Run tests",
        group: "Baton",
        run: () => {
          setDrawerOpen(true)
          setDrawerTab("tests")
          void baton.runTestsNow()
        },
      },
      {
        id: "baton.cycle.mode",
        bind: "tab",
        title: "Cycle target mode",
        group: "Baton",
        run: () => {
          if (slashPopupOpen()) return
          cycleMode()
        },
      },
      {
        id: "baton.open.stats",
        bind: "ctrl+g",
        title: "Open live telemetry stats",
        group: "Baton",
        run: () => dialog.replace(() => <DialogBatonStats baton={baton} />),
      },
      {
        id: "baton.open.import",
        bind: "ctrl+i",
        title: "Import global skills, plugins, and settings",
        group: "Baton",
        run: () => dialog.replace(() => <DialogBatonImport baton={baton} />),
      },
      {
        id: "baton.open.subscriptions",
        bind: "ctrl+u",
        title: "Connect subscriptions & signed-in CLIs",
        group: "Baton",
        run: () => dialog.replace(() => <DialogBatonSubscriptions baton={baton} />),
      },
      {
        id: "baton.toggle.thinking",
        bind: "ctrl+e",
        title: "Toggle reasoning visibility",
        group: "Baton",
        run: () => setShowThinking((prev) => !prev),
      },
      {
        id: "baton.cycle.zoom",
        bind: "ctrl+z",
        title: "Cycle pane zoom",
        group: "Baton",
        run: cycleZoom,
      },
      {
        id: "baton.split.orchestrator",
        bind: "ctrl+[",
        title: "Expand Orchestrator split",
        group: "Baton",
        run: () => stepSplit("left"),
      },
      {
        id: "baton.split.coder",
        bind: "ctrl+]",
        title: "Expand Coder split",
        group: "Baton",
        run: () => stepSplit("right"),
      },
      {
        id: "baton.collapse.orchestrator",
        bind: "alt+1",
        title: "Collapse or expand Orchestrator pane",
        group: "Baton",
        run: () => togglePaneCollapse("orchestrator"),
      },
      {
        id: "baton.collapse.coder",
        bind: "alt+2",
        title: "Collapse or expand Coder pane",
        group: "Baton",
        run: () => togglePaneCollapse("coder"),
      },
    ],
  }))

  function applyHistoryText(text: string) {
    if (!textarea || textarea.isDestroyed) return
    lastHistoryText = text
    textarea.setText(text)
    textarea.gotoLineEnd()
    setInputText(text)
    setSlashDismissed(true)
  }

  Keymap.createLayer(() => ({
    target: textareaTarget,
    enabled: () =>
      textareaTarget() !== undefined && !slashPopupOpen() && dialog.stack.length === 0 && !pendingPermission(),
    priority: 5,
    commands: [
      {
        id: "prompt.history.previous",
        title: "Previous prompt",
        group: "Baton",
        run: () => {
          if (!textarea || textarea.isDestroyed) return false
          const visualRow = textarea.scrollY + textarea.visualCursor.visualRow
          if (visualRow > 0) {
            textarea.moveCursorUp()
            return
          }
          const item = history.move(-1, textarea.plainText)
          if (!item) return false
          applyHistoryText(item.text)
        },
      },
      {
        id: "prompt.history.next",
        title: "Next prompt",
        group: "Baton",
        run: () => {
          if (!textarea || textarea.isDestroyed) return false
          const totalLines = textarea.editorView.getTotalVirtualLineCount()
          const visualRow = textarea.scrollY + textarea.visualCursor.visualRow
          if (visualRow < Math.max(0, totalLines - 1)) {
            textarea.moveCursorDown()
            return
          }
          const item = history.move(1, textarea.plainText)
          if (!item) return false
          applyHistoryText(item.text)
        },
      },
    ],
  }))

  const activeCluster = createMemo(() =>
    selectActiveHost(
      baton.stats.labRouter,
      baton.state.coderModel?.modelID,
      baton.activeMachine()?.name,
    ),
  )

  const telemetryLine = createMemo(() => {
    const cluster = activeCluster()
    const isOrchPhase = baton.state.phase === "planning" || baton.state.phase === "reviewing"
    const roleTiming = isOrchPhase ? baton.stats.orchestrator : baton.stats.coder
    const fallbackHost = cluster.host
    const evalVal = roleTiming.evalTps ?? fallbackHost?.tps
    const prefillVal = roleTiming.prefillTps
    const ttftVal = roleTiming.ttftMs
    const quantVal = roleTiming.quant ?? cluster.model?.quant ?? "--"
    const kvStr = fallbackHost?.kvPoolTokens
      ? `${formatContextKi(fallbackHost.kvUsedTokens)}/${formatContextKi(fallbackHost.kvPoolTokens)}`
      : "--"
    const ctxStr = cluster.model?.ctx ? ` · ctx ${formatContextKi(cluster.model.ctx)}` : ""
    const vramStr = fallbackHost?.gttTotalBytes
      ? `${formatBytesGiB(fallbackHost.gttUsedBytes)}/${formatBytesGiB(fallbackHost.gttTotalBytes)}(${fallbackHost.gttUsedPct ?? 0}%)`
      : "--"
    const hostLabel = fallbackHost?.name ?? baton.stats.hostname
    const spark = renderSparkline(roleTiming.tpsHistory, 6)
    return `${NF.host} ${hostLabel} · ${NF.folder} ${baton.stats.projectFolder} · ${NF.speed} ${formatTps(evalVal)}t/s ${spark} · prefill ${formatTps(prefillVal)} · ${NF.clock} ${formatTtft(ttftVal)} · ${NF.kv} kv ${kvStr}${ctxStr} · ${NF.quant} ${quantVal} · ${NF.chip} ${vramStr}`
  })

  const relayStatusBanner = createMemo(() => {
    if (baton.transition.until > nowMs() && baton.transition.label) {
      return `${NF.baton} ${baton.transition.label}`
    }
    if (baton.isRunning()) {
      const orchShort = baton.state.orchestratorModel?.modelID ?? "orch"
      const coderShort = baton.state.coderModel?.modelID ?? "coder"
      return batonPassBanner(baton.state.phase, animTick(), orchShort.slice(0, 14), coderShort.slice(0, 16))
    }
    return phaseTagline(baton.state.phase, animTick())
  })

  const phaseColor = createMemo(() => {
    switch (baton.state.phase) {
      case "done":
        return theme.text.feedback.success.base
      case "error":
        return theme.text.feedback.error.base
      case "planning":
      case "reviewing":
        return theme.text.feedback.info.base
      case "coding":
      case "testing":
        return theme.text.feedback.warning.base
      default:
        return theme.text.muted
    }
  })

  const testBadgeColor = createMemo(() => {
    switch (baton.state.testStatus.status) {
      case "passed":
        return theme.text.feedback.success.base
      case "failed":
        return theme.text.feedback.error.base
      case "running":
        return theme.text.feedback.warning.base
      default:
        return theme.text.muted
    }
  })

  const modeLabel = createMemo(() => {
    const current = mode()
    if (current === "handoff") return "HANDOFF"
    if (current === "orchestrator") return "ORCH"
    return "CODER"
  })

  return (
    <box flexGrow={1} flexDirection="column" paddingLeft={1} paddingRight={1} paddingTop={0} paddingBottom={0} gap={0}>
      {/* Top Header Bar */}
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
        <box flexDirection="row" justifyContent="space-between" alignItems="center">
          <box flexDirection="row" gap={2} alignItems="center" flexShrink={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
              {`${NF.baton} BATON`}
            </text>
            <text fg={phaseColor()} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>
              {baton.state.phase.toUpperCase()}
              {baton.isRunning() ? ` ${RELAY_DOTS[animTick() % RELAY_DOTS.length]}` : ""}
            </text>
            <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>
              {`R${baton.state.round}/${baton.state.maxRounds}`}
            </text>
            <Show when={!compactHeader()}>
              <text
                fg={baton.transition.until > nowMs() ? theme.text.feedback.warning.base : theme.text.faint}
                wrapMode="none"
              >
                {relayStatusBanner()}
              </text>
            </Show>
          </box>
          <box flexDirection="row" gap={2} alignItems="center" flexShrink={0}>
            <box onMouseUp={openDiffDrawer}>
              <text fg={theme.text.muted} wrapMode="none">
                {`Diff: +${baton.state.diffStats.additions} -${baton.state.diffStats.deletions}`}
                {compactHeader() ? "" : ` (${baton.state.diffStats.files}f)`}
              </text>
            </box>
            <box
              onMouseUp={() => {
                setDrawerOpen(true)
                setDrawerTab("tests")
              }}
            >
              <text fg={testBadgeColor()} wrapMode="none">
                {`Tests: ${baton.state.testStatus.status.toUpperCase()}`}
              </text>
            </box>
            <box onMouseUp={() => dialog.replace(() => <DialogBatonStats baton={baton} />)}>
              <text fg={theme.text.action.primary.base} wrapMode="none">{`[${NF.stats} Stats]`}</text>
            </box>
            <box onMouseUp={() => dialog.replace(() => <DialogBatonSubscriptions baton={baton} />)}>
              <text fg={theme.text.action.primary.base} wrapMode="none">{`[${NF.badge} Subs]`}</text>
            </box>
            <Show when={!compactHeader()}>
              <box onMouseUp={() => dialog.replace(() => <DialogBatonImport baton={baton} />)}>
                <text fg={theme.text.muted} wrapMode="none">{`[${NF.skill} Import]`}</text>
              </box>
              <box onMouseUp={() => dialog.replace(() => <DialogBatonHelp />)}>
                <text fg={theme.text.faint} wrapMode="none">[Help]</text>
              </box>
              <box onMouseUp={() => route.navigate({ type: "home" })}>
                <text fg={theme.text.faint} wrapMode="none">[Classic]</text>
              </box>
            </Show>
          </box>
        </box>

        <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
          <box flexDirection="row" gap={2} alignItems="center" flexShrink={1}>
            <box onMouseUp={() => baton.openModelPicker("orchestrator")} flexShrink={1}>
              <text fg={orchestratorAccent()} wrapMode="none">
                {`[Ctrl+O] ${providerIcon(baton.state.orchestratorModel ?? undefined)} Orch: ${formatModel(baton.state.orchestratorModel)}`}
              </text>
            </box>
            <box onMouseUp={() => baton.openModelPicker("coder")} flexShrink={1}>
              <text fg={coderAccent()} wrapMode="none">
                {`[Ctrl+K] ${providerIcon(baton.state.coderModel ?? undefined)} Coder: ${formatModel(baton.state.coderModel)}`}
              </text>
            </box>
          </box>
          <box onMouseUp={() => baton.openMachinePicker("coder")} flexShrink={0}>
            <text fg={theme.text.action.primary.base} wrapMode="none">
              {`[Ctrl+M] ${NF.host} ${baton.activeMachine()?.name ?? activeCluster().host?.name ?? baton.stats.hostname}`}
            </text>
          </box>
        </box>

        <box onMouseUp={() => dialog.replace(() => <DialogBatonStats baton={baton} />)}>
          <text fg={baton.stats.labRouter.reachable ? theme.text.muted : theme.text.faint} wrapMode="none">
            {telemetryLine()}
          </text>
        </box>
      </box>

      {/* Startup & Phase Relay Pipeline */}
      <Show when={dimensions().height >= 20}>
        <BatonPipeline phase={baton.state.phase} maxWidth={dimensions().width} />
      </Show>

      {/* Compact dual-pane restore strip when both panes are collapsed */}
      <Show when={paneLayout().dualCollapsedBar}>
        <box
          flexShrink={0}
          height={3}
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          gap={2}
          border={["top", "right", "bottom", "left"]}
          customBorderChars={SplitBorder.customBorderChars}
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" gap={2} alignItems="center" flexShrink={1}>
            <box onMouseUp={() => setPaneCollapsed("orchestrator", false)}>
              <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
                {`[+] ${providerIcon(baton.state.orchestratorModel ?? undefined)} ORCHESTRATOR${orchestratorBusy() ? " (Thinking)" : ""}`}
              </text>
            </box>
            <box onMouseUp={() => setPaneCollapsed("coder", false)}>
              <text fg={coderAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
                {`[+] ${providerIcon(baton.state.coderModel ?? undefined)} LOCAL CODER${coderBusy() ? " (Editing)" : ""}`}
              </text>
            </box>
          </box>
          <box
            onMouseUp={() => {
              setPaneCollapsed("orchestrator", false)
              setPaneCollapsed("coder", false)
            }}
            flexShrink={0}
          >
            <text fg={theme.text.action.primary.base} wrapMode="none">[Expand Both]</text>
          </box>
        </box>
      </Show>

      {/* Dual-Pane Split Viewport */}
      <Show when={paneLayout().splitContainerVisible}>
        <box flexGrow={1} minHeight={3} overflow="hidden" flexDirection={wide() ? "row" : "column"} gap={1} paddingTop={0}>
          {/* Left/Top Pane: Cloud Orchestrator */}
          <Show when={paneLayout().orchestrator === "collapsed"}>
            <CollapsedPaneControl
              wide={wide()}
              shortTitle="ORC"
              fullTitle={`ORCHESTRATOR · ${formatModel(baton.state.orchestratorModel, 24)}`}
              hotkeyHint="[Alt+1]"
              icon={providerIcon(baton.state.orchestratorModel ?? undefined)}
              accent={orchestratorAccent()}
              busy={orchestratorBusy()}
              busyLabel="Thinking"
              tick={animTick()}
              onExpand={() => setPaneCollapsed("orchestrator", false)}
            />
          </Show>
          <Show when={paneLayout().orchestrator === "expanded"}>
            <box
              flexGrow={zoomTarget() === "orchestrator" || paneLayout().coder === "collapsed" ? 1 : splitGrow().orchestrator}
              flexBasis={0}
              minWidth={0}
              minHeight={0}
              flexDirection="column"
              onMouseUp={() => setScrollPane("orchestrator")}
              border={["top", "right", "bottom", "left"]}
              customBorderChars={SplitBorder.customBorderChars}
              borderColor={
                orchestratorBusy() || baton.state.phase === "planning" || baton.state.phase === "reviewing"
                  ? orchestratorAccent()
                  : theme.border.base
              }
              paddingLeft={1}
              paddingRight={1}
            >
              <box flexShrink={0} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={1}>
                  {`${providerIcon(baton.state.orchestratorModel ?? undefined)} ORCHESTRATOR · ${formatModel(baton.state.orchestratorModel, Math.max(16, Math.floor(dimensions().width / 4) - 10))}`}
                </text>
                <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                  <Show when={orchAway()}>
                    <box onMouseUp={() => scrollPaneToBottom("orchestrator")}>
                      <text fg={theme.text.action.primary.base} wrapMode="none">[↓ Live]</text>
                    </box>
                  </Show>
                  <box onMouseUp={() => { setScrollPane("orchestrator"); scrollActivePane(-6, "orchestrator") }}>
                    <text fg={theme.text.faint} wrapMode="none">[▲]</text>
                  </box>
                  <box onMouseUp={() => { setScrollPane("orchestrator"); scrollActivePane(6, "orchestrator") }}>
                    <text fg={theme.text.faint} wrapMode="none">[▼]</text>
                  </box>
                  <box onMouseUp={() => { setPaneCollapsed("orchestrator", true); if (coderCollapsed()) setDrawerOpen(true) }}>
                    <text fg={theme.text.faint} wrapMode="none">[–]</text>
                  </box>
                  <Show
                    when={orchestratorBusy()}
                    fallback={
                      <text fg={theme.text.faint} wrapMode="none">
                        {zoomTarget() === "orchestrator" ? "[Zoomed]" : "Architect"}
                      </text>
                    }
                  >
                    <Spinner color={orchestratorAccent()}>Thinking</Spinner>
                  </Show>
                </box>
              </box>
              <Show
                when={!useCliOrchestrator()}
                fallback={
                  <CliMessageFeed
                    messages={baton.state.orchestratorCliMessages}
                    emptyTitle={`Architect & Reviewer (${cliHarnessDisplayName(baton.state.orchestratorModel)})`}
                    emptyHint="Type a task below to start a Baton handoff, or press Ctrl+O / Ctrl+U to change subscription."
                    accentColor={orchestratorAccent}
                    orchestratorAccent={orchestratorAccent}
                    scrollRef={(box) => (orchScroll = box)}
                    onScrollFocus={() => setScrollPane("orchestrator")}
                    onAwayChange={setOrchAway}
                  />
                }
              >
                <MessageFeed
                  sessionID={baton.state.orchestratorSessionID}
                  emptyTitle="Architect & Reviewer (Read-Only)"
                  emptyHint="Type a task below to start a Baton handoff, or press Ctrl+O to pick your Cloud Orchestrator."
                  accentColor={orchestratorAccent}
                  orchestratorAccent={orchestratorAccent}
                  showThinking={showThinking}
                  showCode={showCode}
                  onToggleThinking={() => setShowThinking((v) => !v)}
                  onOpenDiff={openDiffDrawer}
                  scrollRef={(box) => (orchScroll = box)}
                  onScrollFocus={() => setScrollPane("orchestrator")}
                  onAwayChange={setOrchAway}
                />
              </Show>
            </box>
          </Show>

          {/* Right/Bottom Pane: Local Coder */}
          <Show when={paneLayout().coder === "collapsed"}>
            <CollapsedPaneControl
              wide={wide()}
              shortTitle="CDR"
              fullTitle={`LOCAL CODER · ${formatModel(baton.state.coderModel, 24)}`}
              hotkeyHint="[Alt+2]"
              icon={providerIcon(baton.state.coderModel ?? undefined)}
              accent={coderAccent()}
              busy={coderBusy()}
              busyLabel="Editing"
              tick={animTick()}
              onExpand={() => setPaneCollapsed("coder", false)}
            />
          </Show>
          <Show when={paneLayout().coder === "expanded"}>
            <box
              flexGrow={zoomTarget() === "coder" || paneLayout().orchestrator === "collapsed" ? 1 : splitGrow().coder}
              flexBasis={0}
              minWidth={0}
              minHeight={0}
              flexDirection="column"
              onMouseUp={() => setScrollPane("coder")}
              border={["top", "right", "bottom", "left"]}
              customBorderChars={SplitBorder.customBorderChars}
              borderColor={coderBusy() || baton.state.phase === "coding" ? coderAccent() : theme.border.base}
              paddingLeft={1}
              paddingRight={1}
            >
              <box flexShrink={0} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
                <text fg={coderAccent()} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={1}>
                  {`${providerIcon(baton.state.coderModel ?? undefined)} LOCAL CODER · ${formatModel(baton.state.coderModel, Math.max(16, Math.floor(dimensions().width / 4) - 10))}`}
                </text>
                <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                  <Show when={coderAway()}>
                    <box onMouseUp={() => scrollPaneToBottom("coder")}>
                      <text fg={theme.text.action.primary.base} wrapMode="none">[↓ Live]</text>
                    </box>
                  </Show>
                  <box onMouseUp={() => { setScrollPane("coder"); scrollActivePane(-6, "coder") }}>
                    <text fg={theme.text.faint} wrapMode="none">[▲]</text>
                  </box>
                  <box onMouseUp={() => { setScrollPane("coder"); scrollActivePane(6, "coder") }}>
                    <text fg={theme.text.faint} wrapMode="none">[▼]</text>
                  </box>
                  <box onMouseUp={() => { setPaneCollapsed("coder", true); if (orchCollapsed()) setDrawerOpen(true) }}>
                    <text fg={theme.text.faint} wrapMode="none">[–]</text>
                  </box>
                  <Show
                    when={coderBusy()}
                    fallback={
                      <text fg={theme.text.faint} wrapMode="none">
                        {zoomTarget() === "coder" ? "[Zoomed]" : "Editor"}
                      </text>
                    }
                  >
                    <Spinner color={coderAccent()}>Editing</Spinner>
                  </Show>
                </box>
              </box>
              <Show
                when={!useCliCoder()}
                fallback={
                  <CliMessageFeed
                    messages={baton.state.coderCliMessages}
                    emptyTitle={`Local Coder (${cliHarnessDisplayName(baton.state.coderModel)})`}
                    emptyHint="Applies plans directly in the workspace via your CLI subscription. Press Ctrl+K / Ctrl+U to switch."
                    accentColor={coderAccent}
                    orchestratorAccent={orchestratorAccent}
                    scrollRef={(box) => (coderScroll = box)}
                    onScrollFocus={() => setScrollPane("coder")}
                    onAwayChange={setCoderAway}
                  />
                }
              >
                <MessageFeed
                  sessionID={baton.state.coderSessionID}
                  emptyTitle="Local Coder (Editor & Tools)"
                  emptyHint="Applies the Architect's plan with file edits and tools. Press Ctrl+K to pick your Local Coder."
                  accentColor={coderAccent}
                  orchestratorAccent={orchestratorAccent}
                  showThinking={showThinking}
                  showCode={showCode}
                  onToggleThinking={() => setShowThinking((v) => !v)}
                  onOpenDiff={openDiffDrawer}
                  scrollRef={(box) => (coderScroll = box)}
                  onScrollFocus={() => setScrollPane("coder")}
                  onAwayChange={setCoderAway}
                />
              </Show>
            </box>
          </Show>
        </box>
      </Show>

      {/* Shared State Drawer */}
      <box
        flexShrink={paneLayout().drawerFullHeight ? 1 : 0}
        flexGrow={paneLayout().drawerFullHeight ? 1 : 0}
        flexBasis={paneLayout().drawerFullHeight ? 0 : "auto"}
        minHeight={3}
        overflow="hidden"
        flexDirection="column"
        border={["top", "right", "bottom", "left"]}
        customBorderChars={SplitBorder.customBorderChars}
        borderColor={theme.border.base}
        marginTop={0}
        paddingLeft={1}
        paddingRight={1}
        height={
          paneLayout().drawerFullHeight
            ? "auto"
            : drawerOpen()
              ? dimensions().height >= 34
                ? 8
                : 5
              : 3
        }
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" alignItems="center">
          <box flexDirection="row" gap={2}>
            <box
              onMouseUp={() => {
                setDrawerOpen(true)
                setDrawerTab("tasks")
              }}
            >
              <text
                fg={drawerTab() === "tasks" ? theme.text.base : theme.text.muted}
                attributes={drawerTab() === "tasks" ? TextAttributes.BOLD : TextAttributes.NONE}
              >
                {`Tasks (${baton.state.tasks.length})`}
              </text>
            </box>
            <box
              onMouseUp={() => {
                setDrawerOpen(true)
                setDrawerTab("diff")
                void baton.refreshDiff()
              }}
            >
              <text
                fg={drawerTab() === "diff" ? theme.text.base : theme.text.muted}
                attributes={drawerTab() === "diff" ? TextAttributes.BOLD : TextAttributes.NONE}
              >
                {`Unified Diff (+${baton.state.diffStats.additions}/-${baton.state.diffStats.deletions})`}
              </text>
            </box>
            <box
              onMouseUp={() => {
                setDrawerOpen(true)
                setDrawerTab("tests")
              }}
            >
              <text
                fg={drawerTab() === "tests" ? theme.text.base : theme.text.muted}
                attributes={drawerTab() === "tests" ? TextAttributes.BOLD : TextAttributes.NONE}
              >
                {`Tests (${baton.state.testStatus.status})`}
              </text>
            </box>
            <box
              onMouseUp={() => {
                setDrawerOpen(true)
                setDrawerTab("stats")
                void baton.refreshTelemetry()
              }}
            >
              <text
                fg={drawerTab() === "stats" ? theme.text.base : theme.text.muted}
                attributes={drawerTab() === "stats" ? TextAttributes.BOLD : TextAttributes.NONE}
              >
                {`${NF.stats} Stats`}
              </text>
            </box>
          </box>
          <box flexDirection="row" gap={2}>
            <Show when={baton.isRunning()}>
              <box onMouseUp={() => void baton.abort()}>
                <text fg={theme.text.feedback.error.base}>[Abort]</text>
              </box>
            </Show>
            <box onMouseUp={() => setDrawerOpen((open) => !open)}>
              <text fg={theme.text.faint}>{drawerOpen() ? "[Ctrl+D Hide]" : "[Ctrl+D Show]"}</text>
            </box>
          </box>
        </box>

        <Show when={drawerOpen() || paneLayout().drawerFullHeight}>
          <scrollbox flexGrow={1} minHeight={0} scrollAcceleration={scrollAcceleration()}>
            <Switch>
              <Match when={drawerTab() === "tasks"}>
                <box flexDirection="column" gap={0}>
                  <Show when={baton.state.error}>
                    <text fg={theme.text.feedback.error.base}>{`Error: ${baton.state.error}`}</text>
                  </Show>
                  <Show
                    when={baton.state.tasks.length > 0}
                    fallback={<text fg={theme.text.muted}>No active tasks yet. Submit a goal below to plan and code.</text>}
                  >
                    <For each={baton.state.tasks}>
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
                  <Show when={baton.state.feedbackHistory.length > 0}>
                    {(() => {
                      const latest = baton.state.feedbackHistory[baton.state.feedbackHistory.length - 1]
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

              <Match when={drawerTab() === "diff"}>
                <Show
                  when={baton.state.diff.trim().length > 0}
                  fallback={<text fg={theme.text.muted}>Working tree is clean. No unified diff yet.</text>}
                >
                  <PatchDiff
                    diff={baton.state.diff}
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

              <Match when={drawerTab() === "tests"}>
                <box flexDirection="column" gap={0}>
                  <box flexDirection="row" gap={2}>
                    <text fg={theme.text.base}>
                      {`Command: ${baton.state.testStatus.command || "(none — run /test <cmd> to configure)"}`}
                    </text>
                    <Show when={baton.state.testStatus.command}>
                      <box onMouseUp={() => void baton.runTestsNow()}>
                        <text fg={theme.text.action.primary.base}>[Run Now]</text>
                      </box>
                    </Show>
                  </box>
                  <Show when={baton.state.testStatus.output.trim().length > 0}>
                    <text fg={testBadgeColor()}>{baton.state.testStatus.output}</text>
                  </Show>
                </box>
              </Match>

              <Match when={drawerTab() === "stats"}>
                <box flexDirection="column" gap={0}>
                  <box flexDirection="row" justifyContent="space-between" alignItems="center">
                    <text fg={theme.text.base}>
                      {`${NF.host} ${baton.stats.hostname} · ${NF.folder} ${baton.stats.projectFolder} · ${baton.stats.sessionTotals.turns} steps · ${formatTokensCompact(baton.stats.sessionTotals.outputTokens)} out · cache ${formatTokensCompact(baton.stats.sessionTotals.cacheReadTokens)}`}
                    </text>
                    <box onMouseUp={() => dialog.replace(() => <DialogBatonStats baton={baton} />)}>
                      <text fg={theme.text.action.primary.base}>[Ctrl+G Full Stats]</text>
                    </box>
                  </box>
                  <text fg={theme.text.muted}>
                    {`Orch ${formatTps(baton.stats.orchestrator.evalTps)}t/s ${renderSparkline(baton.stats.orchestrator.tpsHistory, 8)} (ttft ${formatTtft(baton.stats.orchestrator.ttftMs)}) · Coder ${formatTps(baton.stats.coder.evalTps)}t/s ${renderSparkline(baton.stats.coder.tpsHistory, 8)} (ttft ${formatTtft(baton.stats.coder.ttftMs)}${
                      baton.stats.coder.cacheHitPct !== undefined ? `, cache ${baton.stats.coder.cacheHitPct}%` : ""
                    })`}
                  </text>
                  <Show
                    when={baton.stats.labRouter.hosts.length > 0}
                    fallback={<text fg={theme.text.faint}>Lab Router: waiting for health telemetry…</text>}
                  >
                    <For each={baton.stats.labRouter.hosts}>
                      {(host) => (
                        <text fg={host.online ? theme.text.base : theme.text.faint}>
                          {`${NF.chip} ${host.name.padEnd(7)} ${host.lock ? `[${host.lock}]` : "free"} · VRAM ${renderMeterBar(host.gttUsedPct, 8)} ${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)} (${host.gttUsedPct ?? 0}%) · KV ${renderMeterBar(host.kvUsedPct, 8)} ${formatContextKi(host.kvUsedTokens)}/${formatContextKi(host.kvPoolTokens)} · ${formatTps(host.tps)}t/s`}
                        </text>
                      )}
                    </For>
                  </Show>
                  <Show when={baton.stats.recentRequests[0]}>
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

      {/* Interactive Review Verdict Bar */}
      <Show when={baton.state.phase === "awaiting_user" || (baton.state.phase === "done" && baton.state.diffStats.files > 0)}>
        <box
          flexShrink={0}
          flexDirection="row"
          justifyContent="space-between"
          alignItems="center"
          border={["top", "right", "bottom", "left"]}
          customBorderChars={SplitBorder.customBorderChars}
          borderColor={theme.text.action.primary.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none">
            {`${NF.spark} Review Ready (+${baton.state.diffStats.additions}/-${baton.state.diffStats.deletions} in ${baton.state.diffStats.files}f)`}
          </text>
          <box flexDirection="row" gap={2} flexShrink={0}>
            <box onMouseUp={() => baton.acceptReview()}>
              <text fg={theme.text.feedback.success.base} attributes={TextAttributes.BOLD} wrapMode="none">
                [Keep Changes]
              </text>
            </box>
            <box
              onMouseUp={() => {
                setMode("coder")
                fillCommand("Revise: ")
              }}
            >
              <text fg={theme.text.action.primary.base} wrapMode="none">[Revise...]</text>
            </box>
            <box onMouseUp={openDiffDrawer}>
              <text fg={theme.text.action.primary.base} wrapMode="none">[Full Diff]</text>
            </box>
            <box onMouseUp={() => void baton.revertDiff()}>
              <text fg={theme.text.feedback.error.base} wrapMode="none">[Revert Tracked]</text>
            </box>
          </box>
        </box>
      </Show>

      {/* Optional Permission Prompt from Coder Session */}
      <Show when={pendingPermission()}>
        {(request) => <PermissionPrompt request={request()} directory={baton.workingDirectory()} />}
      </Show>

      {/* Live Slash Command Autocomplete Popup */}
      <Show when={slashPopupOpen()}>
        <box
          flexShrink={0}
          flexDirection="column"
          border={["top", "right", "bottom", "left"]}
          customBorderChars={SplitBorder.customBorderChars}
          borderColor={theme.text.action.primary.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <box flexDirection="row" justifyContent="space-between" alignItems="center">
            <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD}>
              Commands
            </text>
            <text fg={theme.text.faint}>↑↓ navigate · Tab complete · Enter run · Esc close</text>
          </box>
          <For each={slashMatches()}>
            {(item, index) => {
              const active = () => index() === slashIndex()
              return (
                <box
                  onMouseUp={() => {
                    if (!textarea || textarea.isDestroyed) return
                    if (item.takesArg) {
                      fillCommand(`/${item.name} `)
                      return
                    }
                    textarea.setText("")
                    setInputText("")
                    setSlashDismissed(false)
                    runSlashCommand(item.name, "")
                  }}
                >
                  <text
                    fg={active() ? theme.text.base : theme.text.muted}
                    attributes={active() ? TextAttributes.BOLD : TextAttributes.NONE}
                    wrapMode="none"
                  >
                    {`${active() ? "▸" : "•"} /${item.name.padEnd(11)} ${item.description}`}
                  </text>
                </box>
              )
            }}
          </For>
        </box>
      </Show>

      {/* Bottom Input Bar */}
      <box
        flexShrink={0}
        minHeight={composerHeight() + 3}
        flexDirection="column"
        border={["top", "right", "bottom", "left"]}
        customBorderChars={SplitBorder.customBorderChars}
        borderColor={theme.border.base}
        marginTop={0}
        paddingLeft={1}
        paddingRight={1}
      >
        <box flexDirection="row" justifyContent="space-between" alignItems="center" gap={2}>
          <box flexDirection="row" gap={2} flexShrink={0}>
            <box onMouseUp={cycleMode}>
              <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD} wrapMode="none">
                {`[Tab] ${modeLabel()}`}
              </text>
            </box>
            <box onMouseUp={cycleZoom}>
              <text fg={zoomTarget() === "none" ? theme.text.muted : theme.text.action.primary.base} wrapMode="none">
                {zoomTarget() === "none" ? "[Ctrl+Z Zoom]" : `[Ctrl+Z ${zoomTarget()}]`}
              </text>
            </box>
            <box onMouseUp={() => setShowThinking((prev) => !prev)}>
              <text fg={showThinking() ? theme.text.action.primary.base : theme.text.muted} wrapMode="none">
                {showThinking() ? "[Ctrl+E Think:ON]" : "[Ctrl+E Think]"}
              </text>
            </box>
            <Show when={wide()}>
              <box onMouseUp={() => setShowCode((prev) => !prev)}>
                <text fg={showCode() ? theme.text.action.primary.base : theme.text.muted} wrapMode="none">
                  {showCode() ? "[Code:ON]" : "[Code:OFF]"}
                </text>
              </box>
              <box onMouseUp={() => void baton.runReviewNow()}>
                <text fg={theme.text.muted} wrapMode="none">[Ctrl+R Rev]</text>
              </box>
              <box
                onMouseUp={() => {
                  setDrawerOpen(true)
                  setDrawerTab("tests")
                  void baton.runTestsNow()
                }}
              >
                <text fg={theme.text.muted} wrapMode="none">[Ctrl+T Test]</text>
              </box>
            </Show>
          </box>
          <Show when={dimensions().width >= 142}>
            <text fg={theme.text.faint} wrapMode="none" flexShrink={1}>
              /subs · /models · /machines · /zoom · /split · /thinking · /help
            </text>
          </Show>
        </box>

        <box flexDirection="row" gap={1} alignItems="flex-start">
          <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD}>
            ›
          </text>
          <textarea
            flexGrow={1}
            height={composerHeight()}
            wrapMode="word"
            ref={(val: TextareaRenderable) => {
              textarea = val
              setTextareaTarget(val)
            }}
            onContentChange={() => {
              if (!textarea || textarea.isDestroyed) return
              const value = textarea.plainText
              const fromHistory = lastHistoryText !== undefined && value === lastHistoryText
              if (!fromHistory) {
                lastHistoryText = undefined
                history.reset()
              }
              setInputText(value)
              setSlashDismissed(fromHistory)
              setSlashIndex(0)
            }}
            onSubmit={() => {
              setTimeout(() => submit(), 0)
            }}
            placeholder={
              mode() === "handoff"
                ? "Describe a coding task for Cloud Orchestrator → Local Coder…"
                : mode() === "orchestrator"
                  ? "Ask the Cloud Orchestrator directly…"
                  : "Send an edit instruction directly to the Local Coder…"
            }
            placeholderColor={theme.text.muted}
            textColor={theme.text.formfield.base}
            focusedTextColor={theme.text.formfield.base}
            cursorColor={theme.text.base}
            cursorStyle={cursorStyle()}
          />
        </box>
      </box>
    </box>
  )
}
