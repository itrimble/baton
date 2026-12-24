import { createMemo, createSignal, onMount } from "solid-js"
import * as fuzzysort from "fuzzysort"
import type { BatonContext, MachineRole } from "../context/baton"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import { NF } from "../baton/icons"
import type { BatonMachine } from "../baton/machines"

function machineCategory(machine: BatonMachine): string {
  if (!machine.online) return "Offline Tailscale Machines"
  if (machine.sources.includes("lab-router")) return `${NF.chip} Cluster Machines (lab-router)`
  if (machine.sources.includes("local-provider")) return `${NF.host} Local Model Servers (This Mac)`
  if (machine.sources.includes("tailscale") || machine.sources.includes("self")) {
    return `${NF.globe} Tailscale Connected Machines`
  }
  return `${NF.rocket} Custom Remote Endpoints`
}

function machineDescription(machine: BatonMachine): string {
  const parts: string[] = []
  if (machine.isSelf && machine.sources.includes("self")) parts.push("This Mac")
  parts.push(machine.baseURL ?? machine.dnsName ?? machine.address)
  if (machine.models.length > 0) {
    parts.push(`${machine.models.length} model${machine.models.length === 1 ? "" : "s"}`)
  }
  return parts.join(" · ")
}

function machineFooter(machine: BatonMachine): string {
  const parts: string[] = [machine.online ? "online" : "offline"]
  if (machine.tps && machine.tps > 0) parts.push(`${machine.tps.toFixed(1)} t/s`)
  if (machine.vramLabel) parts.push(machine.vramLabel)
  if (machine.os && machine.os !== "unknown") parts.push(machine.os)
  return parts.join(" · ")
}

function DialogMachineModels(props: {
  baton: BatonContext
  machine: BatonMachine
  models: readonly string[]
  role: MachineRole
}) {
  const dialog = useDialog()
  onMount(() => dialog.setSize("xlarge"))
  const [query, setQuery] = createSignal("")

  const allOptions = createMemo<DialogSelectOption<string>[]>(() =>
    props.models.map((modelId, idx) => ({
      value: modelId,
      title: `• ${NF.coder} ${modelId}`,
      description: `${props.machine.name} (${props.machine.providerID ?? props.machine.address})`,
      category: idx === 0 ? "Recommended on Host" : `Models on ${props.machine.name}`,
      footer: idx === 0 ? "default" : (props.machine.providerID ?? "remote"),
      onSelect: () => {
        dialog.clear()
        void props.baton.switchMachine(props.machine, { role: props.role, modelID: modelId })
      },
    })),
  )

  const options = createMemo(() => {
    const needle = query().trim()
    if (!needle) return allOptions()
    return fuzzysort.go(needle, allOptions(), { keys: ["title", "description"] }).map((hit) => hit.obj)
  })

  return (
    <DialogSelect<string>
      searchInTitle
      titlePlaceholder={`Pick model on ${props.machine.name} (${props.role})`}
      title={`Select Model on ${props.machine.name}`}
      options={options()}
      current={props.models[0]}
      flat
      skipFilter
      onFilter={setQuery}
      actions={[
        {
          command: "machine.models.back",
          title: "Back to machines",
          selection: "none",
          onTrigger: () => dialog.replace(() => <DialogBatonMachines baton={props.baton} role={props.role} />),
        },
      ]}
    />
  )
}

export function DialogBatonMachines(props: { baton: BatonContext; role?: MachineRole }) {
  const dialog = useDialog()
  const toast = useToast()
  const [role, setRole] = createSignal<MachineRole>(props.role ?? "coder")
  const [query, setQuery] = createSignal("")

  onMount(() => {
    dialog.setSize("xlarge")
    void props.baton.refreshMachines()
  })

  async function handleSelectMachine(machine: BatonMachine) {
    const isCluster = machine.sources.includes("lab-router") && machine.providerID === "lab"
    const probed =
      !isCluster && machine.online && machine.endpoints.length === 0
        ? await props.baton.probeMachine(machine)
        : machine.endpoints
    const discoveredModels = [...new Set([...machine.models, ...probed.flatMap((ep) => ep.models)])]
    if (discoveredModels.length > 1) {
      dialog.replace(() => (
        <DialogMachineModels
          baton={props.baton}
          machine={{ ...machine, endpoints: probed, models: discoveredModels }}
          models={discoveredModels}
          role={role()}
        />
      ))
      return
    }
    dialog.clear()
    await props.baton.switchMachine(machine, { role: role(), modelID: discoveredModels[0] })
  }

  const allOptions = createMemo<DialogSelectOption<string>[]>(() =>
    props.baton.machines().map((machine) => {
      const current = props.baton.activeMachine()?.id === machine.id
      return {
        value: machine.id,
        title: `• ${machine.isSelf ? NF.host : machine.sources.includes("lab-router") ? NF.chip : NF.globe} ${machine.name}${current ? " (active)" : ""}`,
        description: machineDescription(machine),
        category: machineCategory(machine),
        footer: machineFooter(machine),
        onSelect: () => {
          void handleSelectMachine(machine)
        },
      }
    }),
  )

  const options = createMemo(() => {
    const needle = query().trim()
    if (!needle) return allOptions()
    return fuzzysort
      .go(needle, allOptions(), { keys: ["title", "description", "category", "footer"] })
      .map((hit) => hit.obj)
  })

  const title = () => {
    const tsBadge = props.baton.tailscaleAvailable() ? "Tailscale" : "No Tailscale CLI"
    const scanBadge = props.baton.machinesScanning() ? "scanning…" : `${props.baton.machines().length} hosts`
    return `Switch Machine (${role() === "coder" ? "Local Coder" : role() === "second" ? "Second Coder" : "Orchestrator"}) · ${tsBadge} · ${scanBadge}`
  }

  return (
    <DialogSelect<string>
      searchInTitle
      titlePlaceholder={title()}
      title={title()}
      options={options()}
      current={role() === "second" ? undefined : props.baton.activeMachine()?.id}
      flat
      skipFilter
      onFilter={setQuery}
      actions={[
        {
          command: "machine.add",
          title: "Add custom host / URL",
          selection: "none",
          onTrigger: () => {
            dialog.replace(() => (
              <DialogPrompt
                size="large"
                title="Add Remote or Local LLM Endpoint"
                subtitle="Enter host:port or OpenAI-compatible URL (Ollama, llama.cpp, vLLM, oMLX)"
                placeholder="e.g. m4-mini:11434 or http://100.120.153.82:8080/v1"
                onCancel={() => dialog.replace(() => <DialogBatonMachines baton={props.baton} role={role()} />)}
                onConfirm={(value) => {
                  const trimmed = value.trim()
                  if (!trimmed) {
                    toast.show({ variant: "warning", message: "Endpoint cannot be empty" })
                    return
                  }
                  dialog.replace(() => (
                    <DialogPrompt
                      size="large"
                      title="API Key (Optional)"
                      subtitle="Press Enter to skip for local / Tailscale servers, or paste a Bearer key (stored in opencode.json only)"
                      placeholder="sk-... (optional)"
                      onCancel={() => dialog.replace(() => <DialogBatonMachines baton={props.baton} role={role()} />)}
                      onConfirm={(keyValue) => {
                        dialog.clear()
                        void props.baton
                          .addCustomMachine({ baseURL: trimmed, apiKey: keyValue.trim() || undefined })
                          .then((res) => {
                            if (res.ok && res.machine) {
                              void props.baton.switchMachine(res.machine, { role: role() })
                            }
                          })
                      }}
                    />
                  ))
                }}
              />
            ))
          },
        },
        {
          command: "machine.scan",
          title: "Rescan Tailscale & probes",
          selection: "none",
          onTrigger: () => {
            toast.show({ variant: "info", message: "Scanning Tailscale peers and LLM ports…" })
            void props.baton.refreshMachines({ probeTargets: true })
          },
        },
        {
          command: "machine.role",
          title: "Toggle role (Coder/Orch)",
          selection: "none",
          onTrigger: () => setRole((prev) => (prev === "coder" ? "orchestrator" : "coder")),
        },
      ]}
    />
  )
}
