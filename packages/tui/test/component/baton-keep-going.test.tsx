/** @jsxImportSource @opentui/solid */
import { InputRenderable, TextareaRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { onMount } from "solid-js"
import { DialogBatonKeepGoing, keepGoingLabel } from "../../src/component/dialog-baton-keep-going"
import { ConfigProvider } from "../../src/config"
import type { BatonContext } from "../../src/context/baton"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider } from "../../src/context/theme"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { Toast, ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

async function open(root: string, options: { running?: boolean; goal?: string; draft?: boolean; until?: number }) {
  const calls: string[] = []
  const baton = {
    state: { goal: options.goal ?? "" },
    isRunning: () => options.running ?? false,
    keepGoingSetting: () => (options.until ? { until: options.until } : undefined),
    keepGoing: async (raw: string) => void calls.push(`now ${raw || "on"}`),
    keepGoingNext: async (raw: string) => void calls.push(`next ${raw || "on"}`),
  } as unknown as BatonContext
  function Fixture() {
    const dialog = useDialog()
    onMount(() => dialog.replace(() => <DialogBatonKeepGoing baton={baton} draft={options.draft ?? false} />))
    return <Toast />
  }
  const app = await testRender(
    () => (
      <TestTuiContexts directory={root} paths={{ home: root, state: root, worktree: root }}>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <Keymap.Provider>
            <ThemeProvider mode="dark" source={emptyThemeSource}>
              <ToastProvider>
                <DialogProvider>
                  <Fixture />
                </DialogProvider>
              </ToastProvider>
            </ThemeProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 26, kittyKeyboard: true, targetFps: 60 },
  )
  app.renderer.start()
  await app.waitForFrame((frame) => frame.includes("Until I stop it"))
  await app.waitFor(() => app.renderer.currentFocusedEditor instanceof InputRenderable)
  await app.renderOnce()
  return { app, calls }
}

test("the button says what is set and how long is left", () => {
  const now = new Date(2026, 11, 26, 18, 30).getTime()
  const label = (setting?: { until?: number }) => keepGoingLabel({ keepGoingSetting: () => setting }, now)
  expect(label()).toBe("[Ctrl+F Keep going: off]")
  expect(label({})).toBe("[Ctrl+F Keeps going until you stop it]")
  expect(label({ until: new Date(2026, 11, 27, 17).getTime() })).toBe(
    "[Ctrl+F Keeps going until 5pm tomorrow · 22h left]",
  )
})

test("picking a time while work is running changes that work", async () => {
  await using tmp = await tmpdir()
  const { app, calls } = await open(tmp.path, { running: true, goal: "Build a game", until: Date.now() + 3_600_000 })
  try {
    const frame = app.captureCharFrame()
    if (process.env.SHOW_FRAME) console.log(frame)
    for (const text of ["For 8 hours", "For 24 hours", "Until 7am", "Until 5pm", "Another time", "Turn off"])
      expect(frame).toContain(text)
    await app.mockInput.typeText("5pm")
    await app.waitForFrame((next) => !next.includes("For 24 hours"))
    app.mockInput.pressEnter()
    await app.waitFor(() => calls.length > 0)
    expect(calls).toEqual(["now until 5pm"])
  } finally {
    app.renderer.destroy()
  }
})

test("with a goal typed but not sent, the time is for that goal", async () => {
  await using tmp = await tmpdir()
  const { app, calls } = await open(tmp.path, { goal: "The last job", draft: true })
  try {
    expect(app.captureCharFrame()).toContain("Keep going on the next goal")
    expect(app.captureCharFrame()).not.toContain("Turn off")
    await app.mockInput.typeText("I stop")
    await app.waitForFrame((next) => !next.includes("For 24 hours"))
    app.mockInput.pressEnter()
    await app.waitFor(() => calls.length > 0)
    expect(calls).toEqual(["next on"])
  } finally {
    app.renderer.destroy()
  }
})

test("another time is typed, and one that can't be read is refused", async () => {
  await using tmp = await tmpdir()
  const { app, calls } = await open(tmp.path, { goal: "The last job" })
  try {
    expect(app.captureCharFrame()).toContain("Start again and keep going: The last job")
    await app.mockInput.typeText("another")
    await app.waitForFrame((next) => !next.includes("For 24 hours"))
    app.mockInput.pressEnter()
    await app.waitForFrame((next) => next.includes("Keep going until"))
    await app.waitFor(() => app.renderer.currentFocusedEditor instanceof TextareaRenderable)
    await app.mockInput.typeText("later")
    app.mockInput.pressEnter()
    await app.waitForFrame((next) => next.includes("Type a time such as"))
    expect(calls).toEqual([])
    app.mockInput.pressKey("c", { ctrl: true })
    await app.mockInput.typeText("9:30pm")
    app.mockInput.pressEnter()
    await app.waitFor(() => calls.length > 0)
    expect(calls).toEqual(["now until 9:30pm"])
  } finally {
    app.renderer.destroy()
  }
})
