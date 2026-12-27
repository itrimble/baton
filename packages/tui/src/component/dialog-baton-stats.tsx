import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { Keymap } from "../context/keymap"
import { useTheme } from "../context/theme"
import { useTerminalDimensions } from "../util/terminal-dimensions"
import type { BatonContext } from "../context/baton"
import { useToast } from "../ui/toast"
import { NF, providerIcon, renderSparkline } from "../baton/icons"
import {
  computeMedian,
  formatBytesGiB,
  formatClockTime,
  formatContextKi,
  formatDurationCompact,
  formatTokensCompact,
  formatTps,
  formatTtft,
  renderMeterBar,
  selectActiveHost,
  type LabActiveModel,
  type LabHostTelemetry,
  type LabModelRecipe,
  type LabModelStatus,
} from "../baton/telemetry"
import { isCliHarnessModel } from "../baton/subscriptions"
import { formatRunTiming } from "../baton/timing"

type GroupedModel = {
  id: string
  hosts: string[]
  ctx?: number
  engine?: string
  vision?: boolean
  status: LabModelStatus
  quant?: string
  recipe?: LabModelRecipe
}

function groupActiveModels(models: readonly LabActiveModel[]): GroupedModel[] {
  const byId = new Map<string, GroupedModel>()
  for (const model of models) {
    const existing = byId.get(model.id)
    const status: LabModelStatus = model.status ?? (model.busy ? "working" : "ready")
    const hostList = model.hosts && model.hosts.length > 0 ? model.hosts : [model.host]
    if (!existing) {
      byId.set(model.id, {
        id: model.id,
        hosts: [...new Set(hostList)],
        ctx: model.ctx,
        engine: model.engine,
        vision: model.vision,
        status,
        quant: model.quant,
        recipe: model.recipe,
      })
      continue
    }
    for (const host of hostList) {
      if (!existing.hosts.includes(host)) existing.hosts.push(host)
    }
    if (status === "working") existing.status = "working"
    existing.ctx = existing.ctx ?? model.ctx
    existing.engine = existing.engine ?? model.engine
    existing.vision = existing.vision ?? model.vision
    existing.quant = existing.quant ?? model.quant
    existing.recipe = existing.recipe ?? model.recipe
  }
  return [...byId.values()]
}

function formatRecipeSummary(recipe: LabModelRecipe): string {
  const parts: string[] = []
  if (recipe.temperature !== undefined) parts.push(`temp ${recipe.temperature}`)
  if (recipe.topP !== undefined) parts.push(`top_p ${recipe.topP}`)
  if (recipe.topK !== undefined) parts.push(`top_k ${recipe.topK}`)
  if (recipe.minP !== undefined) parts.push(`min_p ${recipe.minP}`)
  if (recipe.reasoningEffort) parts.push(`reasoning ${recipe.reasoningEffort}`)
  if (recipe.maxTokensDefault !== undefined) parts.push(`max_out ${formatContextKi(recipe.maxTokensDefault)}`)
  if (recipe.source) parts.push(`(${recipe.source})`)
  return parts.join(" · ")
}

function formatBoxMode(mode?: string): string {
  if (!mode) return "coding mode"
  if (mode === "regular") return "coding mode"
  if (mode === "bench" || mode === "benchmark") return "bench mode"
  return `${mode} mode`
}

function statusGlyph(status: LabModelStatus): string {
  if (status === "working" || status === "ready" || status === "loading") return "●"
  if (status === "loadable") return "○"
  return "◌"
}

function modelStateLabel(status: LabModelStatus): string {
  if (status === "working") return "working"
  if (status === "ready") return "loaded, answers at once"
  if (status === "loading") return "loading"
  if (status === "loadable") return "loadable"
  return "unavailable"
}

function hostLockLabel(host: LabHostTelemetry): string {
  if (host.bench && host.bench.length > 0) return `LOCKED (bench: ${host.bench.join(", ")})`
  if (host.lock) return host.lock
  return "free"
}

export function DialogBatonStats(props: { baton: BatonContext }) {
  const baton = props.baton
  const dialog = useDialog()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const [showAllModels, setShowAllModels] = createSignal(false)
  onMount(() => dialog.setSize("xlarge"))
  const [nowMs, setNowMs] = createSignal(Date.now())
  const clock = setInterval(() => setNowMs(Date.now()), 1000)
  onCleanup(() => clearInterval(clock))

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
      {
        bind: "m",
        title: "Toggle all catalog models",
        group: "Stats",
        run: () => setShowAllModels((prev) => !prev),
      },
      { bind: "q", title: "Close stats", group: "Dialog", run: () => dialog.clear() },
      { bind: "return", title: "Close stats", group: "Dialog", run: () => dialog.clear() },
      { bind: "escape", title: "Close stats", group: "Dialog", run: () => dialog.clear() },
    ],
  }))

  const activeCluster = createMemo(() =>
    selectActiveHost(baton.stats.labRouter, baton.state.coderModel?.modelID),
  )
  const orchSpark = createMemo(() => renderSparkline(baton.stats.orchestrator.tpsHistory, 12))
  const coderSpark = createMemo(() => renderSparkline(baton.stats.coder.tpsHistory, 12))
  const orchMedian = createMemo(() => computeMedian(baton.stats.orchestrator.tpsHistory))
  const coderMedian = createMemo(() => computeMedian(baton.stats.coder.tpsHistory))

  const groupedActive = createMemo(() => groupActiveModels(baton.stats.labRouter.models))
  const unloadedCatalog = createMemo(() => {
    const activeIds = new Set(groupedActive().map((m) => m.id))
    return baton.stats.labRouter.catalogModels.filter((m) => !activeIds.has(m.id))
  })

  const freeBoxCount = createMemo(
    () =>
      baton.stats.labRouter.hosts.filter(
        (h) => h.online && !h.lock && (!h.bench || h.bench.length === 0),
      ).length,
  )

  const overallCachePct = createMemo(() => {
    const read = baton.stats.sessionTotals.cacheReadTokens
    const denom = baton.stats.sessionTotals.inputTokens + read + baton.stats.sessionTotals.cacheWriteTokens
    if (denom <= 0) return undefined
    return Math.round((read / denom) * 1000) / 10
  })

  const scrollHeight = createMemo(() => Math.max(16, Math.min(34, dimensions().height - 10)))

  function statusColor(status: LabModelStatus) {
    if (status === "working") return theme.text.feedback.info.base
    if (status === "ready") return theme.text.feedback.success.base
    if (status === "loading") return theme.text.feedback.warning.base
    if (status === "loadable") return theme.text.muted
    return theme.text.faint
  }

  return (
    <DialogLayout
      header={
        <DialogHeader
          title={`${NF.stats} Baton Local AI Telemetry & Cluster Monitor`}
          closeLabel="r refresh · m models · esc"
        />
      }
      footer={{
        actions: {
          secondary: [
            {
              title: "refresh",
              key: "r",
              onTrigger: () => void baton.refreshTelemetry(),
            },
            {
              title: showAllModels() ? "loaded only" : "all models",
              key: "m",
              onTrigger: () => setShowAllModels((prev) => !prev),
            },
          ],
          primary: [{ title: "close", key: "esc", onTrigger: () => dialog.clear() }],
        },
      }}
    >
      <scrollbox height={scrollHeight()}>
        <box flexDirection="column" gap={1} paddingRight={1}>
          {/* Section 1: Cluster & GPU Boxes (lab-gpu / lab-status style) */}
          <box flexDirection="column" gap={0}>
            <box flexDirection="row" justifyContent="space-between" alignItems="center">
              <text fg={theme.text.action.primary.base}>
                <strong>{`${NF.chip} Cluster & GPU Boxes`}</strong>
              </text>
              <text
                fg={
                  baton.stats.labRouter.reachable
                    ? theme.text.feedback.success.base
                    : theme.text.feedback.warning.base
                }
              >
                {baton.stats.labRouter.reachable
                  ? `${NF.check} online · ${freeBoxCount()}/${baton.stats.labRouter.hosts.length} free · in-flight: ${
                      baton.stats.labRouter.inFlightCount > 0 ? baton.stats.labRouter.inFlightCount : "nothing"
                    }`
                  : `offline (${baton.stats.labRouter.error ?? baton.stats.labRouter.url})`}
              </text>
            </box>

            <Show when={baton.stats.labRouter.coordinator?.host}>
              {(coordHost) => (
                <text fg={theme.text.muted}>
                  {`  Coordinator: ${coordHost()} (${baton.stats.labRouter.coordinator?.mode ?? "shared"}) · ${
                    baton.stats.labRouter.coordinator?.healthy ? "healthy" : "degraded"
                  } · ${NF.host} ${baton.stats.hostname} · ${NF.folder} ${baton.stats.projectFolder}`}
                </text>
              )}
            </Show>

            <Show
              when={baton.stats.labRouter.hosts.length > 0}
              fallback={
                <text fg={theme.text.muted}>
                  {`  No local GPU hosts responding yet · ${NF.host} ${baton.stats.hostname} · ${NF.folder} ${baton.stats.projectFolder}`}
                </text>
              }
            >
              <For each={baton.stats.labRouter.hosts}>
                {(host) => {
                  const lockText = () => hostLockLabel(host)
                  const locked = () => lockText() !== "free"
                  return (
                    <box flexDirection="column" gap={0} marginTop={0}>
                      <text fg={!host.online ? theme.text.feedback.error.base : locked() ? theme.text.feedback.warning.base : theme.text.base}>
                        {`  ● ${host.name.padEnd(8)} ${host.online ? "online" : "OFFLINE"} · GPU lock: ${lockText()} · ${formatBoxMode(host.mode)} · slots ${host.activeCount}${
                          host.tps ? ` · ${formatTps(host.tps)} t/s` : ""
                        }${host.rpcWorker ? ` · rpc ${host.rpcWorker}` : ""}`}
                      </text>
                      <Show when={host.gttTotalBytes !== undefined && host.gttUsedBytes !== undefined}>
                        <text fg={theme.text.muted}>
                          {`    Memory  ${renderMeterBar(host.gttUsedPct, 18)}  ${formatBytesGiB(host.gttUsedBytes)} / ${formatBytesGiB(host.gttTotalBytes)} (${host.gttUsedPct ?? 0}%) · ${formatBytesGiB(host.gttFreeBytes)} free`}
                        </text>
                      </Show>
                      <Show when={host.kvPoolTokens !== undefined}>
                        <text fg={theme.text.muted}>
                          {`    KV Pool ${renderMeterBar(host.kvUsedPct, 18)}  ${formatContextKi(host.kvUsedTokens)} / ${formatContextKi(host.kvPoolTokens)} (${host.kvUsedPct ?? 0}%) · ${formatContextKi(host.kvFreeTokens)} free`}
                        </text>
                      </Show>
                    </box>
                  )
                }}
              </For>
            </Show>
          </box>

          {/* Section 2: Models & Sampling Recipe (lab-status style) */}
          <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
            <box flexDirection="row" justifyContent="space-between" alignItems="center">
              <text fg={theme.text.action.primary.base}>
                <strong>{`${NF.coder} Loaded Models & Sampling Recipe`}</strong>
              </text>
              <text fg={theme.text.faint}>● working  ● ready  ● loading  ○ loadable  ◌ unavail</text>
            </box>

            <Show
              when={groupedActive().length > 0}
              fallback={<text fg={theme.text.muted}>  No local models currently loaded.</text>}
            >
              <For each={groupedActive()}>
                {(model) => (
                  <box flexDirection="column" gap={0}>
                    <text fg={statusColor(model.status)}>
                      {`  ${statusGlyph(model.status)} ${providerIcon(model.id)} ${model.id}  (${model.hosts.join(", ")} · ${model.engine ?? "local"} · ctx ${
                        model.ctx ? formatContextKi(model.ctx) : "--"
                      }${model.vision ? " · vision" : ""}) — ${modelStateLabel(model.status)}`}
                    </text>
                    <Show when={model.recipe}>
                      {(recipe) => (
                        <text fg={theme.text.faint}>
                          {`      recipe: ${formatRecipeSummary(recipe())}`}
                        </text>
                      )}
                    </Show>
                  </box>
                )}
              </For>
            </Show>

            <Show when={unloadedCatalog().length > 0}>
              <Show
                when={showAllModels()}
                fallback={
                  <box onMouseUp={() => setShowAllModels(true)}>
                    <text fg={theme.text.muted}>
                      {`  ○ and ${unloadedCatalog().length} more cataloged models — press m to inspect`}
                    </text>
                  </box>
                }
              >
                <For each={unloadedCatalog()}>
                  {(model) => (
                    <text fg={statusColor(model.status ?? "unavailable")}>
                      {`  ${statusGlyph(model.status ?? "unavailable")} ${model.id}  (${model.host} · ${model.engine ?? "local"} · ctx ${
                        model.ctx ? formatContextKi(model.ctx) : "--"
                      }) — ${modelStateLabel(model.status ?? "unavailable")}`}
                    </text>
                  )}
                </For>
              </Show>
            </Show>
          </box>

          {/* Section 3: Throughput, Latency & Prompt Cache (run-meters style) */}
          <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
            <text fg={theme.text.action.primary.base}>
              <strong>{`${NF.speed} Decode, Prefill & Prompt Cache`}</strong>
            </text>
            <text fg={theme.text.base}>
              {`  ${providerIcon(baton.state.orchestratorModel ?? undefined)} Orch   ${
                baton.state.orchestratorModel
                  ? `${baton.state.orchestratorModel.providerID}/${baton.state.orchestratorModel.modelID}`
                  : "unassigned"
              } [${baton.stats.orchestrator.quant ?? "--"}] · eval ${formatTps(baton.stats.orchestrator.evalTps)} t/s ${orchSpark()}${
                orchMedian() ? ` (med ${formatTps(orchMedian())})` : ""
              }`}
            </text>
            <text fg={theme.text.muted}>
              {`         prefill ${formatTps(baton.stats.orchestrator.prefillTps)} t/s · first byte ${formatTtft(baton.stats.orchestrator.ttftMs)} · cache ${
                baton.stats.orchestrator.cacheHitPct !== undefined ? `${baton.stats.orchestrator.cacheHitPct}%` : "--"
              } (${formatTokensCompact(baton.stats.orchestrator.cacheReadTokens)} read) · prompt ${formatTokensCompact(baton.stats.orchestrator.promptTokens)}`}
            </text>
            <text fg={theme.text.base}>
              {`  ${providerIcon(baton.state.coderModel ?? undefined)} Coder  ${
                baton.state.coderModel
                  ? `${baton.state.coderModel.providerID}/${baton.state.coderModel.modelID}`
                  : "unassigned"
              } [${baton.stats.coder.quant ?? activeCluster().model?.quant ?? "--"}] · eval ${formatTps(baton.stats.coder.evalTps ?? (isCliHarnessModel(baton.state.coderModel) ? undefined : activeCluster().host?.tps))} t/s ${coderSpark()}${
                coderMedian() ? ` (med ${formatTps(coderMedian())})` : ""
              }`}
            </text>
            <text fg={theme.text.muted}>
              {`         prefill ${formatTps(baton.stats.coder.prefillTps)} t/s · first byte ${formatTtft(baton.stats.coder.ttftMs)} · cache ${
                baton.stats.coder.cacheHitPct !== undefined ? `${baton.stats.coder.cacheHitPct}%` : "--"
              } (${formatTokensCompact(baton.stats.coder.cacheReadTokens)} read) · prompt ${formatTokensCompact(baton.stats.coder.promptTokens)}`}
            </text>
            <text fg={theme.text.base}>{`  Last handoff: ${formatRunTiming(baton.state.timing, nowMs())}`}</text>
            <text fg={theme.text.muted}>
              {`  Totals: ${baton.stats.sessionTotals.turns} steps · in ${formatTokensCompact(baton.stats.sessionTotals.inputTokens)} · cache ${formatTokensCompact(baton.stats.sessionTotals.cacheReadTokens)}${
                overallCachePct() !== undefined ? ` (${overallCachePct()}% hit)` : ""
              } · out ${formatTokensCompact(baton.stats.sessionTotals.outputTokens)} · think ${formatTokensCompact(baton.stats.sessionTotals.reasoningTokens)} · $${baton.stats.sessionTotals.costUsd.toFixed(4)}`}
            </text>
          </box>

          {/* Section 4: Recent Requests (lab-status --last style) */}
          <box flexDirection="column" border={["top"]} borderColor={theme.border.base} paddingTop={1} gap={0}>
            <text fg={theme.text.action.primary.base}>
              <strong>{`${NF.clock} Recent Requests (this session)`}</strong>
            </text>
            <Show
              when={baton.stats.recentRequests.length > 0}
              fallback={<text fg={theme.text.muted}>  No completed steps yet. Run a prompt to record timings.</text>}
            >
              <For each={baton.stats.recentRequests.slice(0, 8)}>
                {(req) => (
                  <text fg={theme.text.base}>
                    {`  ${formatClockTime(req.timestamp)}  ${(req.role === "orchestrator" ? "orch" : "coder").padEnd(5)}  ${req.modelLabel.slice(0, 26).padEnd(26)}  ttft ${formatDurationCompact(req.ttftMs).padEnd(5)}  tot ${formatDurationCompact(req.durationMs).padEnd(5)}  ${formatTokensCompact(req.promptTokens)} in  ${formatTokensCompact(req.outputTokens)} out  ${formatTps(req.evalTps)} t/s${
                      req.cacheHitPct !== undefined ? `  cache ${req.cacheHitPct}%` : ""
                    }`}
                  </text>
                )}
              </For>
            </Show>
          </box>
        </box>
      </scrollbox>
    </DialogLayout>
  )
}
