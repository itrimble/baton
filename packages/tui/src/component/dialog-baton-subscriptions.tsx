import { createMemo, onMount } from "solid-js"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useData } from "../context/data"
import { useLocation } from "../context/location"
import { useToast } from "../ui/toast"
import { DialogIntegration } from "./dialog-integration"
import type { BatonContext } from "../context/baton"
import { NF, providerIcon } from "../baton/icons"
import {
  NATIVE_SUBSCRIPTION_IDS,
  SUBSCRIPTION_DESCRIPTIONS,
  discoverCliHarnesses,
  type CliHarnessInfo,
} from "../baton/subscriptions"

type SubscriptionOption =
  | { kind: "cli"; harness: CliHarnessInfo }
  | { kind: "oauth"; integrationID: string; title: string }

function assignHarnessToRole(
  baton: BatonContext,
  harness: CliHarnessInfo,
  role: "orchestrator" | "coder",
) {
  if (role === "orchestrator") {
    baton.setOrchestratorModel(harness.model)
  } else {
    baton.setCoderModel(harness.model)
  }
}

export function DialogBatonSubscriptions(props: {
  baton: BatonContext
  defaultRole?: "orchestrator" | "coder"
}) {
  const dialog = useDialog()
  const data = useData()
  const location = useLocation()
  const toast = useToast()
  onMount(() => dialog.setSize("xlarge"))

  const cliHarnesses = createMemo(() => discoverCliHarnesses())
  const integrations = createMemo(() => data.location.integration.list(location.ref) ?? [])

  function openRolePicker(harness: CliHarnessInfo) {
    if (props.defaultRole) {
      assignHarnessToRole(props.baton, harness, props.defaultRole)
      toast.show({
        variant: "success",
        message: `${props.defaultRole === "orchestrator" ? "Orchestrator" : "Coder"} set to ${harness.name}`,
      })
      dialog.clear()
      return
    }

    const roleOptions: DialogSelectOption<"orchestrator" | "coder">[] = [
      {
        value: "orchestrator",
        title: `• ${NF.orchestrator} Orchestrator — Read-only architect & reviewer`,
        description: `cli/${harness.id}`,
        onSelect: () => {
          assignHarnessToRole(props.baton, harness, "orchestrator")
          toast.show({ variant: "success", message: `Orchestrator set to ${harness.name}` })
          dialog.clear()
        },
      },
      {
        value: "coder",
        title: `• ${NF.coder} Coder — File edits & tools`,
        description: `cli/${harness.id}`,
        onSelect: () => {
          assignHarnessToRole(props.baton, harness, "coder")
          toast.show({ variant: "success", message: `Coder set to ${harness.name}` })
          dialog.clear()
        },
      },
    ]

    dialog.replace(() => (
      <DialogSelect<"orchestrator" | "coder">
        title={`Use ${harness.name} as…`}
        options={roleOptions}
        flat
      />
    ))
  }

  const options = createMemo<DialogSelectOption<SubscriptionOption>[]>(() => {
    const out: DialogSelectOption<SubscriptionOption>[] = []

    for (const harness of cliHarnesses()) {
      const status = !harness.installed
        ? "not installed"
        : harness.authenticated
          ? `${NF.check} ready`
          : `login: ${harness.loginHint}`
      out.push({
        value: { kind: "cli", harness },
        title: `• ${providerIcon(harness.model)} ${harness.name}`,
        description: `cli/${harness.id}`,
        category: `${NF.badge} Signed-In Subscription CLIs (No API Key)`,
        footer: status,
        disabled: !harness.installed,
        onSelect: () => {
          if (!harness.installed) {
            toast.show({
              variant: "warning",
              message: `${harness.name} is not installed. Install it and run "${harness.loginHint}".`,
            })
            return
          }
          if (!harness.authenticated) {
            toast.show({
              variant: "info",
              message: `Run "${harness.loginHint}" in your terminal to sign in, then re-open /subs.`,
            })
            return
          }
          openRolePicker(harness)
        },
      })
    }

    const byId = new Map(integrations().map((item) => [item.id, item]))
    const orderedIds: string[] = [...NATIVE_SUBSCRIPTION_IDS]
    for (const item of integrations()) {
      if (item.connections.length > 0 && !orderedIds.includes(item.id)) {
        orderedIds.push(item.id)
      }
    }

    for (const id of orderedIds) {
      const item = byId.get(id)
      if (!item) continue
      const connected = item.connections.length > 0 && !item.connections[0]?.status
      const needsSignIn = Boolean(item.connections[0]?.status ?? item.experimental?.status)
      const desc = SUBSCRIPTION_DESCRIPTIONS[item.id] ?? "Provider OAuth / credentials"
      out.push({
        value: { kind: "oauth", integrationID: item.id, title: item.name },
        title: `• ${providerIcon(item.id)} ${item.name}`,
        description: desc,
        category: `${NF.key} Native OAuth & Account Subscriptions`,
        footer: connected ? `${NF.check} connected` : needsSignIn ? "Sign in ->" : "OAuth ->",
        onSelect: () => {
          dialog.replace(() => (
            <DialogIntegration
              integrationID={item.id}
              autoConnect
              onConnected={() => props.baton.openModelPicker(props.defaultRole ?? "orchestrator")}
            />
          ))
        },
      })
    }

    return out
  })

  return (
    <DialogSelect<SubscriptionOption>
      searchInTitle
      title={`${NF.badge} Subscriptions & Signed-In Harnesses`}
      titlePlaceholder="Search Claude, Codex, ChatGPT, Google AI, Copilot, MiniMax..."
      options={options()}
      flat
    />
  )
}
