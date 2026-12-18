import { For, Show, createMemo, onMount } from "solid-js"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import type { BatonContext } from "../context/baton"
import { useToast } from "../ui/toast"
import { NF, providerIcon, renderSparkline } from "../baton/icons"
import {
  formatBytesGiB,
  formatContextKi,
  formatTokensCompact,
  formatTps,
  formatTtft,
  selectActiveHost,
} from "../baton/telemetry"

export function DialogBatonStats(props: { baton: BatonContext }) {
  const baton = props.baton
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  onMount(() => dialog.setSize("xlarge"))

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "r",
        title: "Refresh telemetry",
        group: "Stats",
        run: () => {
          void baton.refreshTelemetry().then(() => {
            toast.show({ variant: "info", message: "Telemetry refreshed" })
          })
        },
      },
      { bind: "return", title: "Close stats", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Close stats", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  const activeCluster = createMemo(() =>
    selectActiveHost(baton.stats.labRouter, baton.state.coderModel?.modelID),
  )

  const orchSpark = createMemo(() => renderSparkline(baton.stats.orchestrator.tpsHistory, 12))
  const coderSpark = createMemo(() => renderSparkline(baton.stats.coder.tpsHistory, 12))

  return (
    <DialogLayout
      header={<DialogHeader title={`${NF.stats} Baton Live Telemetry & Cluster Stats`} closeLabel="r refresh · esc" />}
      footer={{
        actions: {
          secondary: [
            {
              title: "refresh",
              key: "r",
              onTrigger: () => void baton.refreshTelemetry(),
            },
          ],
          primary: [{ title: "close", key: "esc", onTrigger: () => dialog.clear() }],
        },
      }}
    >
      <box flexDirection="column" gap={1}>
        <box flexDirection="column" gap={0}>
          <text fg={theme.text.feedback.info.base}>
            <strong>{NF.host} Environment</strong>
          </text>
          <text fg={theme.text.base}>
            {`• Host: ${baton.stats.hostname}`}
          </text>
          <text fg={theme.text.base}>
            {`• Project: ${baton.stats.projectFolder} (${baton.stats.projectPath})`}
          </text>
        </box>

        <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
          <text fg={theme.text.feedback.info.base}>
            <strong>{NF.speed} Model Throughput & Latency</strong>
          </text>
          <text fg={theme.text.base}>
            {`• ${providerIcon(baton.state.orchestratorModel ?? undefined)} Orchestrator: ${
              baton.state.orchestratorModel
                ? `${baton.state.orchestratorModel.providerID}/${baton.state.orchestratorModel.modelID}`
                : "unassigned"
            } [${baton.stats.orchestrator.quant ?? "--"}]`}
          </text>
          <text fg={theme.text.muted}>
            {`  eval ${formatTps(baton.stats.orchestrator.evalTps)} t/s ${orchSpark()} · prefill ${formatTps(baton.stats.orchestrator.prefillTps)} t/s · ttft ${formatTtft(baton.stats.orchestrator.ttftMs)}`}
          </text>
          <text fg={theme.text.base}>
            {`• ${providerIcon(baton.state.coderModel ?? undefined)} Local Coder: ${
              baton.state.coderModel
                ? `${baton.state.coderModel.providerID}/${baton.state.coderModel.modelID}`
                : "unassigned"
            } [${baton.stats.coder.quant ?? activeCluster().model?.quant ?? "--"}]`}
          </text>
          <text fg={theme.text.muted}>
            {`  eval ${formatTps(baton.stats.coder.evalTps ?? activeCluster().host?.tps)} t/s ${coderSpark()} · prefill ${formatTps(baton.stats.coder.prefillTps)} t/s · ttft ${formatTtft(baton.stats.coder.ttftMs)}`}
          </text>
          <text fg={theme.text.muted}>
            {`• Session Totals: ${baton.stats.sessionTotals.turns} steps · in ${formatTokensCompact(baton.stats.sessionTotals.inputTokens)} · out ${formatTokensCompact(baton.stats.sessionTotals.outputTokens)} · reasoning ${formatTokensCompact(baton.stats.sessionTotals.reasoningTokens)}`}
          </text>
        </box>

        <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
          <box flexDirection="row" gap={2}>
            <text fg={theme.text.feedback.success.base}>
              <strong>{NF.chip} Strix / Lab Router Cluster</strong>
            </text>
            <text fg={baton.stats.labRouter.reachable ? theme.text.feedback.success.base : theme.text.feedback.warning.base}>
              {baton.stats.labRouter.reachable
                ? `${NF.check} online (${baton.stats.labRouter.inFlightCount} in-flight)`
                : `unreachable (${baton.stats.labRouter.error ?? baton.stats.labRouter.url})`}
            </text>
          </box>

          <Show when={baton.stats.labRouter.hosts.length > 0}>
            <For each={baton.stats.labRouter.hosts}>
              {(host) => (
                <text fg={host.online ? theme.text.base : theme.text.muted}>
                  {`• ${host.name.padEnd(7)} (${host.online ? "ON" : "OFF"}) — ${formatTps(host.tps)} t/s · KV ${formatContextKi(host.kvUsedTokens)}/${formatContextKi(host.kvPoolTokens)} (${host.kvUsedPct ?? 0}%) · VRAM ${formatBytesGiB(host.gttUsedBytes)}/${formatBytesGiB(host.gttTotalBytes)} (${host.gttUsedPct ?? 0}%)`}
                </text>
              )}
            </For>
          </Show>

          <Show when={baton.stats.labRouter.models.length > 0}>
            <box flexDirection="column" paddingTop={1} gap={0}>
              <text fg={theme.text.muted}>Loaded endpoints:</text>
              <For each={baton.stats.labRouter.models}>
                {(model) => (
                  <text fg={theme.text.base}>
                    {`• ${providerIcon(model.id)} ${model.id} (${model.host} · ctx ${model.ctx ? formatContextKi(model.ctx) : "--"} · ${model.quant ?? model.engine ?? "?"})${model.busy ? " [BUSY]" : ""}`}
                  </text>
                )}
              </For>
            </box>
          </Show>
        </box>
      </box>
    </DialogLayout>
  )
}
