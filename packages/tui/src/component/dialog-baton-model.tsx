import { createMemo, createSignal, onMount } from "solid-js"
import * as fuzzysort from "fuzzysort"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useDialog } from "../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { DialogIntegration } from "./dialog-integration"
import type { ModelSelection } from "../baton/types"
import { discoverCliHarnesses } from "../baton/subscriptions"
import { NF, providerIcon } from "../baton/icons"
import { inferQuantization } from "../baton/telemetry"

export function DialogBatonModel(props: {
  role: "orchestrator" | "coder" | "second"
  current: ModelSelection | null
  onSelect: (model: ModelSelection) => void
  onOpenMachines?: () => void
}) {
  const dialog = useDialog()
  const data = useData()
  const location = useLocation()
  onMount(() => dialog.setSize("xlarge"))
  const [query, setQuery] = createSignal("")

  const providers = createMemo(
    () => new Map((data.location.provider.list(location.ref) ?? []).map((item) => [item.id, item])),
  )
  const models = createMemo(() => data.location.model.list(location.ref) ?? [])

  const allOptions = createMemo<DialogSelectOption<ModelSelection>[]>(() => {
    const cliOptions: DialogSelectOption<ModelSelection>[] = discoverCliHarnesses()
      .filter((harness) => harness.installed)
      .map((harness) => ({
        value: harness.model,
        title: `• ${providerIcon(harness.model)} ${harness.name}`,
        description: `cli/${harness.id}`,
        category: `${NF.badge} Subscription CLI Harnesses (No API Key)`,
        footer: harness.authenticated ? `SUB · ready` : `SUB · ${harness.loginHint}`,
        onSelect: () => {
          props.onSelect(harness.model)
          dialog.clear()
        },
      }))

    return [
      ...cliOptions,
      ...models()
        .filter((model) => model.status !== "deprecated")
        .map((model) => {
          const provider = providers().get(model.providerID)
          const value: ModelSelection = { providerID: model.providerID, modelID: model.id }
          const providerName = provider?.name ?? model.providerID
          const icon = providerIcon(value)
          const quant = inferQuantization(value)
          return {
            value,
            title: `• ${icon} ${model.name || model.id}`,
            description: model.id,
            category: `${icon} ${providerName}`,
            footer: quant ?? providerName,
            onSelect: () => {
              props.onSelect(value)
              dialog.clear()
            },
          }
        }),
    ]
  })

  const options = createMemo(() => {
    const needle = query().trim()
    if (!needle) return allOptions()
    return fuzzysort.go(needle, allOptions(), { keys: ["title", "description", "category"] }).map((hit) => hit.obj)
  })

  const title = () =>
    props.role === "orchestrator"
      ? "Select Cloud Orchestrator (Architect & Reviewer)"
      : "Select Local Coder (Editor & Tools)"

  return (
    <DialogSelect<ModelSelection>
      searchInTitle
      titlePlaceholder={title()}
      title={title()}
      options={options()}
      current={props.current ?? undefined}
      flat
      skipFilter
      onFilter={setQuery}
      actions={[
        ...(props.onOpenMachines
          ? [
              {
                command: "model.dialog.machines",
                title: "Switch machine / Tailscale host",
                selection: "none" as const,
                onTrigger: () => props.onOpenMachines?.(),
              },
            ]
          : []),
        {
          command: "model.dialog.provider",
          title: "Connect subscription / provider",
          selection: "none",
          onTrigger: () => {
            dialog.replace(() => (
              <DialogIntegration
                onConnected={() =>
                  dialog.replace(() => (
                    <DialogBatonModel
                      role={props.role}
                      current={props.current}
                      onSelect={props.onSelect}
                    />
                  ))
                }
              />
            ))
          },
        },
      ]}
    />
  )
}
