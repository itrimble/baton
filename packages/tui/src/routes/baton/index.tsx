import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, untrack } from "solid-js"
import { useClient } from "../../context/client"
import { TextAttributes, type MouseEvent, type ScrollBoxRenderable, type TextareaRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { useBaton } from "../../context/baton"
import { useClipboard } from "../../context/clipboard"
import { useData } from "../../context/data"
import { useLocation } from "../../context/location"
import { useTheme } from "../../context/theme"
import { useRoute } from "../../context/route"
import { useExit } from "../../context/exit"
import { useDialog } from "../../ui/dialog"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { useConfig, useCursorStyle } from "../../config"
import { Keymap } from "../../context/keymap"
import { SplitBorder } from "../../ui/border"
import { clickedLink } from "../../ui/link"
import { Spinner } from "../../component/spinner"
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
import { DialogBatonKeepGoing, keepGoingLabel } from "../../component/dialog-baton-keep-going"
import { BatonPipeline } from "../../component/baton-pipeline"
import { PermissionPrompt } from "../session/permission"
import { getScrollAcceleration } from "../../util/scroll"
import { emptyPrompt, usePromptHistory } from "../../prompt/history"
import { useToast } from "../../ui/toast"
import { openLink } from "../../baton/links"
import { projectNote, reviewOutcome } from "../../baton/next-step"
import { cliHarnessDisplayName, isCliHarnessModel } from "../../baton/subscriptions"
import { filterSlashCommands, resolveSlashCommand } from "../../baton/commands"
import {
  computeComposerHeight,
  computePaneLayout,
  computeSplitGrow,
  type SplitBias,
  type ZoomTarget,
} from "../../baton/format"
import { NF, batonPassBanner, phaseTagline, providerIcon } from "../../baton/icons"
import { formatReadout, selectActiveHost } from "../../baton/telemetry"
import { BatonDrawer, DRAWER_TABS, type DrawerTab } from "./drawer"
import { CliMessageFeed, CollapsedPaneControl, MessageFeed, extractLatestFeedText, formatModel } from "./feeds"
import { BatonHeader } from "./header"
import { BatonPairPane, pairTitle } from "./pair"

type InputMode = "handoff" | "orchestrator" | "coder"

export function BatonWorkspace() {
  const baton = useBaton()
  const clipboard = useClipboard()
  const data = useData()
  const location = useLocation()
  const theme = useTheme()
  const route = useRoute()
  const exit = useExit()
  const dialog = useDialog()
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const renderer = useRenderer()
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
  // nowMs only moves while something is running. The time left also has to be right when nothing is.
  const [clock, setClock] = createSignal(Date.now())
  const clockTimer = setInterval(() => setClock(Date.now()), 20_000)
  onCleanup(() => clearInterval(clockTimer))
  const [inputText, setInputText] = createSignal("")
  const [kept, setKept] = createSignal(false)
  const outcome = createMemo(() =>
    reviewOutcome(baton.state, { approval: config.baton?.approval ?? "orchestrator", kept: kept() }),
  )
  createEffect(() => {
    if (baton.state.phase !== "done") setKept(false)
  })
  const client = useClient()
  createEffect(() => {
    if (client.connection.status() === "connected") void untrack(() => baton.continueProject({ interrupted: true }))
  })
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
  const suggestion = createMemo(() => (mode() === "handoff" ? baton.state.suggestion : undefined))
  const placeholder = createMemo(() => {
    const next = suggestion()
    if (next) return `${next}  (→ to use)`
    if (mode() === "handoff") return "Describe a coding task for Cloud Orchestrator → Local Coder…"
    if (mode() === "orchestrator") return "Ask the Cloud Orchestrator directly…"
    return "Send an edit instruction directly to the Local Coder…"
  })
  const composerHeight = createMemo(() =>
    computeComposerHeight(inputText() || placeholder(), Math.max(24, dimensions().width - 8)),
  )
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

  function openDrawer(tab: DrawerTab) {
    setDrawerOpen(true)
    setDrawerTab(tab)
    if (tab === "diff") void baton.refreshDiff()
    if (tab === "stats") void baton.refreshTelemetry()
  }

  // Returns nothing: a key command that returns false passes the key on, and Ctrl+D would then quit the app.
  function toggleDrawer() {
    if (drawerOpen()) setDrawerOpen(false)
    else openDrawer("tasks")
  }

  function nextDrawerTab() {
    if (!drawerOpen()) return openDrawer("tasks")
    openDrawer(DRAWER_TABS[(DRAWER_TABS.indexOf(drawerTab()) + 1) % DRAWER_TABS.length]!)
  }

  function openDiffDrawer() {
    setDrawerOpen(true)
    setDrawerTab("diff")
    void baton.refreshDiff()
  }

  function copyTarget(rawTarget?: string) {
    const lower = (rawTarget ?? "").trim().toLowerCase()
    if (lower === "diff" || (!lower && drawerOpen() && drawerTab() === "diff" && baton.state.diff.trim())) {
      const diffText = baton.state.diff.trim()
      if (!diffText) {
        toast.show({ variant: "info", message: "Working tree diff is empty" })
        return
      }
      void clipboard
        .write(diffText)
        .then(
          () => toast.show({ variant: "info", message: `Copied unified diff (${diffText.split("\n").length} lines)` }),
          toast.error,
        )
      return
    }
    const targetPane: "orchestrator" | "coder" =
      lower === "orch" || lower === "orchestrator"
        ? "orchestrator"
        : lower === "coder" || lower === "local"
          ? "coder"
          : scrollPane()
    const text =
      targetPane === "orchestrator"
        ? extractLatestFeedText({
            cliMessages: baton.state.orchestratorCliMessages,
            sessionMessages:
              baton.state.orchestratorSessionID && !baton.state.orchestratorSessionID.startsWith("cli:")
                ? (data.session.message.list(baton.state.orchestratorSessionID) ?? [])
                : [],
          })
        : extractLatestFeedText({
            cliMessages: baton.state.coderCliMessages,
            sessionMessages:
              baton.state.coderSessionID && !baton.state.coderSessionID.startsWith("cli:")
                ? (data.session.message.list(baton.state.coderSessionID) ?? [])
                : [],
          })
    if (!text) {
      toast.show({ variant: "info", message: `No ${targetPane} reply to copy yet` })
      return
    }
    void clipboard
      .write(text)
      .then(() => toast.show({ variant: "info", message: `Copied latest ${targetPane} reply` }), toast.error)
  }

  function confirmRevert() {
    dialog.replace(() => (
      <DialogConfirm
        title="Stash & Revert Changes?"
        message="Moves tracked edits and untracked files into git stash so you can recover them anytime with 'git stash pop'."
        label={{ confirm: "Stash & Revert", cancel: "Cancel" }}
        onConfirm={() => void baton.revertDiff()}
      />
    ))
  }

  function confirmReset() {
    const hasState = Boolean(
      baton.state.goal ||
        baton.state.tasks.length > 0 ||
        baton.state.orchestratorSessionID ||
        baton.state.coderSessionID ||
        baton.state.orchestratorCliMessages.length > 0 ||
        baton.state.coderCliMessages.length > 0,
    )
    if (!hasState) {
      baton.resetWorkspace()
      return
    }
    dialog.replace(() => (
      <DialogConfirm
        title="Reset Baton Workspace?"
        message="Clears the current goal, tasks, and pane history (git files are untouched)."
        label={{ confirm: "Reset", cancel: "Cancel" }}
        onConfirm={() => baton.resetWorkspace()}
      />
    ))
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
  const showPair = createMemo(() => baton.state.pairRun?.active === true)
  const coderBusy = createMemo(
    () =>
      baton.state.coderCliBusy ||
      Boolean(showPair() && baton.state.pairRun?.lanes.some((lane) => lane.status === "coding")) ||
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
      setDrawerTab("tasks")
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
    const lanes = showPair() ? baton.state.pairRun!.lanes.map((lane) => lane.sessionID) : []
    return [baton.state.coderSessionID, ...lanes]
      .flatMap((id) => (id ? (data.session.permission.list(id) ?? []) : []))
      .at(0)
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

  function keepChanges() {
    void baton.acceptReview()
    setKept(true)
  }

  function cycleMode() {
    const current = mode()
    const next: InputMode = current === "handoff" ? "orchestrator" : current === "orchestrator" ? "coder" : "handoff"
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
        toggleDrawer()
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
      case "compare":
      case "versus":
      case "vs":
        baton.usePair("compare", arg)
        return
      case "share":
      case "duo":
        baton.usePair("share", arg)
        return
      case "finish":
        baton.finishPair()
        return
      case "continue":
      case "resume":
        void baton.continueProject()
        return
      case "keep-going":
      case "keepgoing":
      case "overnight":
        if (arg.trim()) void baton.keepGoing(arg)
        else openKeepGoing()
        return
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
        keepChanges()
        return
      case "copy":
      case "cp":
      case "yank":
        copyTarget(arg)
        return
      case "revert":
        confirmRevert()
        return
      case "reset":
      case "clear":
        confirmReset()
        return
      case "classic":
      case "home":
        route.navigate({ type: "home" })
        return
      case "exit":
      case "quit":
      case "q":
        if (baton.isRunning()) void baton.abort({ closing: true })
        exit()
        return
      default:
        toast.show({
          variant: "info",
          message: "Try /subs, /models, /settings, /stats, /import, /skills, /mcp, /themes, /help, /classic",
        })
        return
    }
  }

  function resolveScrollTarget(paneOverride?: "orchestrator" | "coder") {
    const layout = paneLayout()
    const preferred =
      paneOverride ??
      (zoomTarget() === "orchestrator" ? "orchestrator" : zoomTarget() === "coder" ? "coder" : scrollPane())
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
        // Not ctrl+m: most terminals send it as Enter.
        bind: "ctrl+l",
        title: "Switch remote / Tailscale / local machine",
        group: "Baton",
        run: () => baton.openMachinePicker("coder"),
      },
      {
        id: "baton.toggle.drawer",
        bind: "ctrl+d",
        title: "Toggle shared state drawer",
        group: "Baton",
        run: toggleDrawer,
      },
      {
        id: "baton.drawer.next_tab",
        bind: "shift+tab",
        title: "Next drawer tab",
        group: "Baton",
        run: nextDrawerTab,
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
        id: "baton.keep.going",
        bind: "ctrl+f",
        title: "Choose how long Baton keeps going by itself",
        group: "Baton",
        run: openKeepGoing,
      },
      {
        id: "baton.open.import",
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
        run: () => void setShowThinking((prev) => !prev),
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
      {
        id: "baton.copy.latest",
        bind: "ctrl+y",
        title: "Copy latest message or diff to clipboard",
        group: "Baton",
        run: () => copyTarget(),
      },
    ],
  }))

  function openKeepGoing() {
    const typed = textarea && !textarea.isDestroyed ? textarea.plainText.trim() : ""
    dialog.replace(() => <DialogBatonKeepGoing baton={baton} draft={typed !== "" && !typed.startsWith("/")} />)
  }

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
      textareaTarget() !== undefined &&
      suggestion() !== undefined &&
      inputText() === "" &&
      dialog.stack.length === 0 &&
      !pendingPermission(),
    priority: 10,
    commands: [
      {
        id: "baton.suggestion.use",
        bind: "right",
        title: "Use the suggested next prompt",
        group: "Baton",
        run: () => fillCommand(suggestion() ?? ""),
      },
    ],
  }))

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
    selectActiveHost(baton.stats.labRouter, baton.state.coderModel?.modelID, baton.activeMachine()?.name),
  )

  const telemetryLine = createMemo(() => {
    const cluster = activeCluster()
    const isOrchPhase = baton.state.phase === "planning" || baton.state.phase === "reviewing"
    const roleTiming = isOrchPhase ? baton.stats.orchestrator : baton.stats.coder
    const fallbackHost = cluster.host
    // The host's speed belongs to its local model, so never show it for a CLI subscription.
    const roleModel = isOrchPhase ? baton.state.orchestratorModel : baton.state.coderModel
    return formatReadout(
      {
        folder: baton.stats.projectFolder,
        host: fallbackHost?.name ?? baton.stats.hostname,
        tps: roleTiming.evalTps ?? (isCliHarnessModel(roleModel) ? undefined : fallbackHost?.tps),
        promptTps: roleTiming.prefillTps,
        firstTokenMs: roleTiming.ttftMs,
        kvUsed: fallbackHost?.kvUsedTokens,
        kvTotal: fallbackHost?.kvPoolTokens,
        context: cluster.model?.ctx,
        quant: roleTiming.quant ?? cluster.model?.quant,
        memoryUsed: fallbackHost?.gttUsedBytes,
        memoryTotal: fallbackHost?.gttTotalBytes,
      },
      dimensions().width - 4,
    )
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
    <box
      flexGrow={1}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      onMouseUp={(event: MouseEvent) => {
        const link = clickedLink(renderer, event)
        if (!link) return
        event.stopPropagation()
        void openLink(link, baton.workingDirectory()).catch(toast.error)
      }}
    >
      {/* Top Header Bar */}
      <BatonHeader
        baton={baton}
        compactHeader={compactHeader}
        animTick={animTick}
        nowMs={nowMs}
        phaseColor={phaseColor}
        testBadgeColor={testBadgeColor}
        orchestratorAccent={orchestratorAccent}
        coderAccent={coderAccent}
        relayStatusBanner={relayStatusBanner}
        telemetryLine={telemetryLine}
        activeHostName={() => activeCluster().host?.name}
        onOpenDiff={openDiffDrawer}
        onOpenTests={() => {
          setDrawerOpen(true)
          setDrawerTab("tests")
        }}
        onOpenStats={() => dialog.replace(() => <DialogBatonStats baton={baton} />)}
        onOpenSubs={() => dialog.replace(() => <DialogBatonSubscriptions baton={baton} />)}
        onOpenImport={() => dialog.replace(() => <DialogBatonImport baton={baton} />)}
        onOpenHelp={() => dialog.replace(() => <DialogBatonHelp />)}
        onNavigateClassic={() => route.navigate({ type: "home" })}
      />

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
            <text fg={theme.text.action.primary.base} wrapMode="none">
              [Expand Both]
            </text>
          </box>
        </box>
      </Show>

      {/* Dual-Pane Split Viewport */}
      <Show when={paneLayout().splitContainerVisible}>
        <box
          flexGrow={1}
          minHeight={3}
          overflow="hidden"
          flexDirection={wide() ? "row" : "column"}
          gap={1}
          paddingTop={0}
        >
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
              flexGrow={
                zoomTarget() === "orchestrator" || paneLayout().coder === "collapsed" ? 1 : splitGrow().orchestrator
              }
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
                      <text fg={theme.text.action.primary.base} wrapMode="none">
                        [↓ Live]
                      </text>
                    </box>
                  </Show>
                  <box
                    onMouseUp={() => {
                      setScrollPane("orchestrator")
                      scrollActivePane(-6, "orchestrator")
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [▲]
                    </text>
                  </box>
                  <box
                    onMouseUp={() => {
                      setScrollPane("orchestrator")
                      scrollActivePane(6, "orchestrator")
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [▼]
                    </text>
                  </box>
                  <box
                    onMouseUp={() => {
                      setPaneCollapsed("orchestrator", true)
                      if (coderCollapsed()) setDrawerOpen(true)
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [–]
                    </text>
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
                    harnessName={cliHarnessDisplayName(baton.state.orchestratorModel)}
                    nowMs={nowMs}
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
                  {`${providerIcon(baton.state.coderModel ?? undefined)} ${showPair() ? pairTitle(baton.state.pairRun!.mode) : `LOCAL CODER · ${formatModel(baton.state.coderModel, Math.max(16, Math.floor(dimensions().width / 4) - 10))}`}`}
                </text>
                <box flexDirection="row" gap={1} alignItems="center" flexShrink={0}>
                  <Show when={coderAway()}>
                    <box onMouseUp={() => scrollPaneToBottom("coder")}>
                      <text fg={theme.text.action.primary.base} wrapMode="none">
                        [↓ Live]
                      </text>
                    </box>
                  </Show>
                  <box
                    onMouseUp={() => {
                      setScrollPane("coder")
                      scrollActivePane(-6, "coder")
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [▲]
                    </text>
                  </box>
                  <box
                    onMouseUp={() => {
                      setScrollPane("coder")
                      scrollActivePane(6, "coder")
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [▼]
                    </text>
                  </box>
                  <box
                    onMouseUp={() => {
                      setPaneCollapsed("coder", true)
                      if (orchCollapsed()) setDrawerOpen(true)
                    }}
                  >
                    <text fg={theme.text.faint} wrapMode="none">
                      [–]
                    </text>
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
              <Show when={showPair()}>
                <BatonPairPane
                  baton={baton}
                  nowMs={nowMs}
                  accentColor={coderAccent}
                  orchestratorAccent={orchestratorAccent}
                  showThinking={showThinking}
                  showCode={showCode}
                  onToggleThinking={() => setShowThinking((v) => !v)}
                  onOpenDiff={openDiffDrawer}
                  scrollRef={(box) => (coderScroll = box)}
                  onScrollFocus={() => setScrollPane("coder")}
                />
              </Show>
              <Show when={!showPair()}>
                <Show
                  when={!useCliCoder()}
                  fallback={
                    <CliMessageFeed
                      messages={baton.state.coderCliMessages}
                      harnessName={cliHarnessDisplayName(baton.state.coderModel)}
                      nowMs={nowMs}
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
              </Show>
            </box>
          </Show>
        </box>
      </Show>

      {/* Shared State Drawer */}
      <BatonDrawer
        baton={baton}
        drawerOpen={drawerOpen}
        drawerTab={drawerTab}
        nowMs={nowMs}
        drawerFullHeight={() => paneLayout().drawerFullHeight}
        terminalHeight={() => dimensions().height}
        scrollAcceleration={scrollAcceleration}
        testBadgeColor={testBadgeColor}
        onSelectTab={openDrawer}
        onToggleOpen={toggleDrawer}
        onOpenStats={() => dialog.replace(() => <DialogBatonStats baton={baton} />)}
        onCopyDiff={() => copyTarget("diff")}
      />

      <Show
        when={baton.runsInOtherWindow() ? "Another Baton window is working on this project." : projectNote(baton.state)}
      >
        {(note) => (
          <box flexShrink={0} flexDirection="row" gap={2} paddingLeft={2} paddingRight={2}>
            <text
              fg={baton.state.project?.status === "paused" ? theme.text.feedback.warning.base : theme.text.base}
              flexShrink={1}
            >
              {`${NF.spark} ${note()}`}
            </text>
            <Show when={baton.state.project?.status === "paused" && !baton.isRunning() && !baton.runsInOtherWindow()}>
              <box onMouseUp={() => void baton.continueProject()} flexShrink={0}>
                <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD} wrapMode="none">
                  [Continue]
                </text>
              </box>
            </Show>
          </box>
        )}
      </Show>

      {/* Interactive Review Verdict Bar */}
      <Show when={outcome() === "approved" && baton.state.project?.status !== "finished"}>
        <text fg={theme.text.muted} wrapMode="none" flexShrink={0} paddingLeft={2}>
          {`${NF.spark} Approved. ${baton.state.saveNote ?? "/keep commits the changes."}`}
        </text>
      </Show>
      <Show
        when={
          outcome() === "decide" &&
          !(showPair() && !baton.state.pairRun?.landed) &&
          !(baton.state.project && baton.state.diffStats.files === 0)
        }
      >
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
            {`${NF.spark} ${baton.state.phase === "done" ? "Review Ready" : "Not approved yet"} (+${baton.state.diffStats.additions}/-${baton.state.diffStats.deletions} in ${baton.state.diffStats.files}f)`}
          </text>
          <box flexDirection="row" gap={2} flexShrink={0}>
            <box onMouseUp={keepChanges}>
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
              <text fg={theme.text.action.primary.base} wrapMode="none">
                [Revise...]
              </text>
            </box>
            <box onMouseUp={openDiffDrawer}>
              <text fg={theme.text.action.primary.base} wrapMode="none">
                [Full Diff]
              </text>
            </box>
            <box onMouseUp={confirmRevert}>
              <text fg={theme.text.feedback.error.base} wrapMode="none">
                [Revert]
              </text>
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
            <box onMouseUp={openKeepGoing}>
              <text fg={baton.keepGoingSetting() ? theme.text.action.primary.base : theme.text.muted} wrapMode="none">
                {keepGoingLabel(baton, clock())}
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
                <text fg={theme.text.muted} wrapMode="none">
                  [Ctrl+R Rev]
                </text>
              </box>
              <box
                onMouseUp={() => {
                  setDrawerOpen(true)
                  setDrawerTab("tests")
                  void baton.runTestsNow()
                }}
              >
                <text fg={theme.text.muted} wrapMode="none">
                  [Ctrl+T Test]
                </text>
              </box>
            </Show>
          </box>
          <Show when={dimensions().width >= 190}>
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
            placeholder={placeholder()}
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
