import { createMemo } from "solid-js"
import type { BatonContext } from "../context/baton"
import { describeUntil, keepGoingChoices, readTypedTime, timeLeft } from "../baton/keep-going"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useToast } from "../ui/toast"

/** The button under the panes: what is set, and how long is left. */
export function keepGoingLabel(baton: Pick<BatonContext, "keepGoingSetting">, now: number): string {
  const setting = baton.keepGoingSetting()
  if (!setting) return "[Ctrl+F Keep going: off]"
  const left = setting.until === undefined ? "" : ` · ${timeLeft(setting.until, now)}`
  return `[Ctrl+F Keeps going ${describeUntil(setting, now)}${left}]`
}

/** Pick how long Baton works by itself. `draft` is true when a goal is typed but not sent. */
export function DialogBatonKeepGoing(props: { baton: BatonContext; draft: boolean }) {
  const dialog = useDialog()
  const toast = useToast()
  const lastGoal = () => (props.baton.state.project?.goal ?? props.baton.state.goal ?? "").split("\n")[0]!.trim()
  const forNext = () => !props.baton.isRunning() && (props.draft || !lastGoal())
  const title = () => {
    if (props.baton.isRunning()) return "Keep going"
    if (forNext()) return "Keep going on the next goal"
    const goal = lastGoal()
    return `Start again and keep going: ${goal.length > 44 ? `${goal.slice(0, 43).trimEnd()}…` : goal}`
  }

  function choose(request: string) {
    const next = forNext()
    dialog.clear()
    void (next ? props.baton.keepGoingNext(request) : props.baton.keepGoing(request))
  }

  function askTime() {
    dialog.replace(() => (
      <DialogPrompt
        title="Keep going until"
        placeholder="5pm, 17:30 or 10h"
        onConfirm={(value) => {
          const request = readTypedTime(value, Date.now())
          if (request) return choose(request)
          toast.show({ variant: "warning", message: "Type a time such as 5pm or 17:30, or a length such as 10h." })
        }}
      />
    ))
  }

  const options = createMemo<DialogSelectOption<string>[]>(() => [
    ...keepGoingChoices(Date.now()).map((choice) => ({
      value: choice.request || "on",
      title: choice.title,
      description: choice.detail,
      onSelect: () => choose(choice.request),
    })),
    { value: "other", title: "Another time…", description: "type one", onSelect: askTime },
    ...(props.baton.keepGoingSetting()
      ? [
          {
            value: "off",
            title: "Turn off",
            description: "stop when the goal is met",
            onSelect: () => {
              dialog.clear()
              void props.baton.keepGoing("off")
            },
          },
        ]
      : []),
  ])

  return <DialogSelect<string> title={title()} options={options()} flat />
}
