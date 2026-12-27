import { For, onMount } from "solid-js"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogHelp } from "../ui/dialog-help"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { NF } from "../baton/icons"
import { BATON_SLASH_COMMANDS, type BatonSlashCategory } from "../baton/commands"

const CATEGORIES: readonly BatonSlashCategory[] = [
  "Subscriptions & Models",
  "Relay & Actions",
  "Workspace & Telemetry",
  "System",
]

const HOTKEYS: readonly { key: string; label: string }[] = [
  { key: "Ctrl+O", label: "Pick Cloud Orchestrator model" },
  { key: "Ctrl+K", label: "Pick Local Coder model" },
  { key: "Ctrl+L", label: "Switch remote / Tailscale / local machine" },
  { key: "Ctrl+U", label: "Open Subscriptions & signed-in CLIs" },
  { key: "Ctrl+G", label: "Open Live Telemetry & cluster stats" },
  { key: "Ctrl+F", label: "Keep going: choose how long Baton works by itself" },
  { key: "Ctrl+D", label: "Show or hide the drawer (opens on Tasks)" },
  { key: "Shift+Tab", label: "Next drawer tab: Tasks, Diff, Tests, Stats" },
  { key: "Ctrl+R / Ctrl+T", label: "Run Orchestrator review / Run tests" },
  { key: "Ctrl+Y", label: "Copy latest message or diff to clipboard" },
  { key: "Tab", label: "Cycle input mode (or complete /cmd)" },
  { key: "Alt+1 / Alt+2", label: "Collapse or expand Orchestrator / Coder pane" },
  { key: "Right arrow", label: "Use the suggested next prompt" },
  { key: "Up / Down", label: "Browse persistent prompt history" },
  { key: "PgUp / Shift+↑↓", label: "Scroll active pane up / down" },
]

export function DialogBatonHelp() {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  onMount(() => dialog.setSize("xlarge"))

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "o",
        title: "Open classic keymap help",
        group: "Help",
        run: () => dialog.replace(() => <DialogHelp />),
      },
      { bind: "return", title: "Close help", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Close help", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  return (
    <DialogLayout
      header={<DialogHeader title={`${NF.lightbulb} Baton Harness Quick Reference`} closeLabel="o classic · esc" />}
      footer={{
        actions: {
          secondary: [
            {
              title: "classic help",
              key: "o",
              onTrigger: () => dialog.replace(() => <DialogHelp />),
            },
          ],
          primary: [{ title: "ok", key: "enter", onTrigger: () => dialog.clear() }],
        },
      }}
    >
      <scrollbox height={20}>
        <box flexDirection="column" gap={1}>
          <For each={CATEGORIES}>
            {(category) => (
              <box flexDirection="column" gap={0}>
                <text fg={theme.text.feedback.info.base}>
                  <strong>{category}</strong>
                </text>
                <For each={BATON_SLASH_COMMANDS.filter((cmd) => cmd.category === category)}>
                  {(cmd) => (
                    <text fg={theme.text.base}>
                      {`• ${cmd.usage.padEnd(22)} ${cmd.description}`}
                    </text>
                  )}
                </For>
              </box>
            )}
          </For>

          <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
            <text fg={theme.text.feedback.success.base}>
              <strong>{NF.terminal} Hotkeys</strong>
            </text>
            <For each={HOTKEYS}>
              {(item) => (
                <text fg={theme.text.base}>
                  {`• ${item.key.padEnd(16)} ${item.label}`}
                </text>
              )}
            </For>
          </box>
        </box>
      </scrollbox>
    </DialogLayout>
  )
}
