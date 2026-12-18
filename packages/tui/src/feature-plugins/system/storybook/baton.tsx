import type { SessionMessageAssistantTool } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { For, Show, createMemo, createSignal } from "solid-js"
import { formatAssistantDisplay, formatToolSummary, type ZoomTarget } from "../../../baton/format"
import { NF } from "../../../baton/icons"
import type { BatonPhase } from "../../../baton/types"
import { BatonPipeline } from "../../../component/baton-pipeline"
import { SplitBorder } from "../../../ui/border"
import { useTerminalDimensions } from "../../../util/terminal-dimensions"
import type { Story } from "./index"
import { StoryFooter } from "./footer"

const PHASES: readonly BatonPhase[] = [
  "idle",
  "planning",
  "coding",
  "testing",
  "reviewing",
  "awaiting_user",
  "done",
  "error",
]

const SAMPLE_ORCHESTRATOR_REPLY = `I mapped the layout gaps and split the fix into focused edits.

\`\`\`baton-tasks
[
  { "id": "t1", "title": "Prevent header chip wrapping on narrow terminals", "status": "done" },
  { "id": "t2", "title": "Auto-grow composer from 1 to 4 lines", "status": "in_progress" },
  { "id": "t3", "title": "Add pane zoom and split bias shortcuts", "status": "pending" }
]
\`\`\`

\`\`\`baton-verdict
{
  "decision": "approve",
  "summary": "Header alignment and composer growth look clean across breakpoints.",
  "feedback": "Verified 100-col and 140-col snapshots with zero clipping."
}
\`\`\``

const SAMPLE_REASONING =
  "Checking width breakpoints between 96 and 118 columns so secondary chips collapse cleanly without pushing the telemetry bar onto two lines."

const SAMPLE_TOOLS: readonly SessionMessageAssistantTool[] = [
  {
    type: "tool",
    id: "tool-1",
    name: "read",
    time: { created: 1000, ran: 1000, completed: 1045 },
    state: {
      status: "completed",
      input: { filePath: "packages/tui/src/routes/baton/index.tsx" },
      content: [{ type: "text", text: "ok" }],
    },
  },
  {
    type: "tool",
    id: "tool-2",
    name: "edit",
    time: { created: 1100, ran: 1150, completed: 2450 },
    state: {
      status: "completed",
      input: { filePath: "packages/tui/src/component/baton-pipeline.tsx" },
      content: [{ type: "text", text: "updated" }],
    },
  },
  {
    type: "tool",
    id: "tool-3",
    name: "bash",
    time: { created: 2500, ran: 2510, completed: 3320 },
    state: {
      status: "completed",
      input: { command: "bun test src/baton/" },
      content: [{ type: "text", text: "pass" }],
    },
  },
]

function BatonStory(props: { context: Plugin.Context }) {
  const dimensions = useTerminalDimensions()
  const theme = props.context.theme

  const [phaseIdx, setPhaseIdx] = createSignal(2)
  const [compact, setCompact] = createSignal(false)
  const [showThinking, setShowThinking] = createSignal(false)
  const [zoom, setZoom] = createSignal<ZoomTarget>("none")

  const phase = () => PHASES[phaseIdx()] ?? "coding"
  const formatted = createMemo(() => formatAssistantDisplay(SAMPLE_ORCHESTRATOR_REPLY))
  const orchestratorAccent = () => theme.categorical[0][500]
  const coderAccent = () => (theme.categorical[1] ?? theme.categorical[0])[500]

  const cycleZoom = () => {
    const order: ZoomTarget[] = ["none", "orchestrator", "coder", "diff"]
    setZoom((current) => order[(order.indexOf(current) + 1) % order.length] ?? "none")
  }

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to storybook",
        group: "Storybook",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
      {
        bind: "p",
        title: "Cycle Baton phase",
        group: "Storybook",
        run: () => setPhaseIdx((idx) => (idx + 1) % PHASES.length),
      },
      {
        bind: "c",
        title: "Toggle compact pipeline",
        group: "Storybook",
        run: () => setCompact((value) => !value),
      },
      {
        bind: "t",
        title: "Toggle thinking display",
        group: "Storybook",
        run: () => setShowThinking((value) => !value),
      },
      {
        bind: "z",
        title: "Cycle zoom",
        group: "Storybook",
        run: cycleZoom,
      },
      {
        bind: "r",
        title: "Reset fixture",
        group: "Storybook",
        run: () => {
          setPhaseIdx(2)
          setCompact(false)
          setShowThinking(false)
          setZoom("none")
        },
      },
    ],
  }))

  return (
    <box
      width={dimensions().width}
      height={dimensions().height}
      backgroundColor={theme.background.base}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      gap={1}
    >
      <BatonPipeline
        phase={phase()}
        compact={compact()}
        maxWidth={dimensions().width - 2}
        orchestratorLabel="anthropic/claude-sonnet-4"
        coderLabel="lab/qwen3-coder-30b"
        hostSummary="strix1 · 74.2 t/s · 32.0G/64.0G"
      />

      <Show when={zoom() !== "diff"}>
        <box flexGrow={1} flexDirection="row" gap={1} minHeight={4}>
          <Show when={zoom() !== "coder"}>
            <box
              flexGrow={1}
              flexBasis={0}
              flexDirection="column"
              border={["top", "right", "bottom", "left"]}
              customBorderChars={SplitBorder.customBorderChars}
              borderColor={orchestratorAccent()}
              paddingLeft={1}
              paddingRight={1}
              gap={1}
            >
              <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
                {`${NF.orchestrator} CLOUD ORCHESTRATOR · claude-sonnet-4`}
              </text>
              <Show when={formatted().body.length > 0}>
                <text fg={theme.text.base}>{formatted().body}</text>
              </Show>
              <Show when={formatted().tasksCard}>
                {(tasks) => (
                  <box
                    border={["left"]}
                    customBorderChars={SplitBorder.customBorderChars}
                    borderColor={orchestratorAccent()}
                    paddingLeft={1}
                    flexDirection="column"
                  >
                    <text fg={orchestratorAccent()} attributes={TextAttributes.BOLD}>
                      {`${NF.skill} Plan Tasks (${tasks().length})`}
                    </text>
                    <For each={tasks()}>
                      {(task) => (
                        <text fg={theme.text.muted}>{`[${task.status}] ${task.id}: ${task.title}`}</text>
                      )}
                    </For>
                  </box>
                )}
              </Show>
              <Show when={formatted().verdictCard}>
                {(verdict) => (
                  <box
                    border={["left"]}
                    customBorderChars={SplitBorder.customBorderChars}
                    borderColor={theme.text.feedback.success.base}
                    paddingLeft={1}
                    flexDirection="column"
                  >
                    <text fg={theme.text.feedback.success.base} attributes={TextAttributes.BOLD}>
                      {`${NF.spark} Verdict: ${verdict().decision.toUpperCase()} — ${verdict().summary}`}
                    </text>
                    <text fg={theme.text.muted}>{verdict().feedback}</text>
                  </box>
                )}
              </Show>
            </box>
          </Show>

          <Show when={zoom() !== "orchestrator"}>
            <box
              flexGrow={1}
              flexBasis={0}
              flexDirection="column"
              border={["top", "right", "bottom", "left"]}
              customBorderChars={SplitBorder.customBorderChars}
              borderColor={coderAccent()}
              paddingLeft={1}
              paddingRight={1}
              gap={1}
            >
              <text fg={coderAccent()} attributes={TextAttributes.BOLD} wrapMode="none">
                {`${NF.coder} LOCAL CODER · qwen3-coder-30b`}
              </text>
              <Show
                when={showThinking()}
                fallback={
                  <text fg={theme.text.faint}>
                    {`▸ Thinking (1L · ${SAMPLE_REASONING.length}c · press t)`}
                  </text>
                }
              >
                <text fg={theme.text.faint}>{`▾ Thinking:\n${SAMPLE_REASONING}`}</text>
              </Show>
              <For each={SAMPLE_TOOLS}>
                {(part) => {
                  const summary = formatToolSummary(part)
                  return (
                    <text fg={summary.isFileEdit ? theme.text.action.primary.base : theme.text.muted}>
                      {`  ${summary.icon} ${summary.label} ${summary.target} (${summary.durationLabel ?? "0ms"})`}
                    </text>
                  )
                }}
              </For>
            </box>
          </Show>
        </box>
      </Show>

      <Show when={zoom() === "diff"}>
        <box
          flexGrow={1}
          flexDirection="column"
          border={["top", "right", "bottom", "left"]}
          customBorderChars={SplitBorder.customBorderChars}
          borderColor={theme.text.action.primary.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text.action.primary.base} attributes={TextAttributes.BOLD}>
            Unified Diff Preview [Zoomed]
          </text>
          <text fg={theme.diff.text.added}>+ height={"{composerHeight()}"} wrapMode="word"</text>
          <text fg={theme.diff.text.removed}>- height={"{1}"} wrapMode="none"</text>
        </box>
      </Show>

      <StoryFooter
        context={props.context}
        title="storybook / baton workspace"
        details={[`phase:${phase()}`, `zoom:${zoom()}`, compact() ? "compact" : "full"]}
        message={showThinking() ? "thinking expanded" : "thinking collapsed"}
        controls={[
          { shortcut: "p", label: "phase" },
          { shortcut: "c", label: "compact" },
          { shortcut: "t", label: "thinking" },
          { shortcut: "z", label: "zoom" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const batonStory: Story = {
  id: "baton",
  title: "Baton dual-pane workspace",
  render: (context) => <BatonStory context={context} />,
}
