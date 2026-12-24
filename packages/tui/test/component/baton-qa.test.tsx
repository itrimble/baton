/** @jsxImportSource @opentui/solid */
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { BatonPipeline, computePipelineCompactLayout } from "../../src/component/baton-pipeline"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { CliMessageFeed, CollapsedPaneControl } from "../../src/routes/baton/feeds"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("computePipelineCompactLayout scales connectors and short host mode cleanly", () => {
  expect(computePipelineCompactLayout(60)).toEqual({
    isCompact: true,
    connectorWidth: 1,
    showHostBadge: false,
    shortHostOnly: true,
    showTitle: false,
  })
  expect(computePipelineCompactLayout(80)).toEqual({
    isCompact: true,
    connectorWidth: 1,
    showHostBadge: true,
    shortHostOnly: true,
    showTitle: true,
  })
  expect(computePipelineCompactLayout(90)).toEqual({
    isCompact: true,
    connectorWidth: 3,
    showHostBadge: true,
    shortHostOnly: true,
    showTitle: true,
  })
  expect(computePipelineCompactLayout(100)).toEqual({
    isCompact: false,
    connectorWidth: 6,
    showHostBadge: true,
    shortHostOnly: false,
    showTitle: true,
  })
  expect(computePipelineCompactLayout(140)).toEqual({
    isCompact: false,
    connectorWidth: 9,
    showHostBadge: true,
    shortHostOnly: false,
    showTitle: true,
  })
})

test("BatonPipeline avoids text collisions at narrow 80-col width and expands cleanly at 130 cols", async () => {
  await using temporary = await tmpdir()

  const narrow = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ home: temporary.path, state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <BatonPipeline phase="coding" maxWidth={80} hostSummary="strix2 · 32.3G/116G" tick={0} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 3, kittyKeyboard: true },
  )

  try {
    await narrow.renderOnce()
    const frame = narrow.captureCharFrame()
    expect(frame).toContain("BATON")
    expect(frame).toContain("[1 PLAN]")
    expect(frame).toContain("[4 REV]")
    expect(frame).toContain("strix2")
    expect(frame).not.toContain("[4 REVstrix2")
  } finally {
    narrow.renderer.destroy()
  }

  const wide = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ home: temporary.path, state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <BatonPipeline
              phase="coding"
              maxWidth={130}
              orchestratorLabel="claude"
              coderLabel="qwen4"
              hostSummary="strix2 · 32.3G/116G"
              tick={0}
            />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 130, height: 4, kittyKeyboard: true },
  )

  try {
    await wide.renderOnce()
    const frame = wide.captureCharFrame()
    expect(frame).toContain("BATON PIPELINE")
    expect(frame).toContain("strix2 · 32.3G/116G")
    expect(frame).toContain("[4 REVIEW")
  } finally {
    wide.renderer.destroy()
  }
})

test("CollapsedPaneControl renders crisp vertical rail in wide mode and horizontal bar in narrow mode", async () => {
  await using temporary = await tmpdir()
  const accent = RGBA.fromHex("#7c3aed")

  const wideRail = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ home: temporary.path, state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <box width={40} height={8} flexDirection="row">
              <CollapsedPaneControl
                wide={true}
                shortTitle="ORC"
                fullTitle="ORCHESTRATOR · claude"
                hotkeyHint="[Alt+1]"
                icon="*"
                accent={accent}
                busy={false}
                busyLabel="Thinking"
                tick={0}
                onExpand={() => {}}
              />
            </box>
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 40, height: 8, kittyKeyboard: true },
  )

  try {
    await wideRail.renderOnce()
    const frame = wideRail.captureCharFrame()
    expect(frame).toContain("[+]")
    expect(frame).toContain("ORC")
  } finally {
    wideRail.renderer.destroy()
  }

  const narrowBar = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ home: temporary.path, state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <CollapsedPaneControl
              wide={false}
              shortTitle="ORC"
              fullTitle="ORCHESTRATOR · gemini-helium"
              hotkeyHint="[Alt+1]"
              icon="*"
              accent={accent}
              busy={false}
              busyLabel="Thinking"
              tick={0}
              onExpand={() => {}}
            />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 72, height: 4, kittyKeyboard: true },
  )

  try {
    await narrowBar.renderOnce()
    const frame = narrowBar.captureCharFrame()
    expect(frame).toContain("[+]")
    expect(frame).toContain("ORCHESTRATOR")
    expect(frame).toContain("[Alt+1]")
  } finally {
    narrowBar.renderer.destroy()
  }
})

test("CliMessageFeed names the CLI that is running and how long it has been waiting", async () => {
  await using temporary = await tmpdir()
  const accent = RGBA.fromHex("#7c3aed")

  const feed = await testRender(
    () => (
      <TestTuiContexts directory={temporary.path} paths={{ home: temporary.path, state: temporary.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <CliMessageFeed
              messages={[{ id: "a1", role: "assistant", text: "", streaming: true, timestamp: 1_000 }]}
              harnessName="Gemini CLI"
              nowMs={() => 76_000}
              emptyTitle="Empty"
              emptyHint="Hint"
              accentColor={() => accent}
              orchestratorAccent={() => accent}
            />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 60, height: 6, kittyKeyboard: true },
  )

  try {
    await feed.renderOnce()
    expect(feed.captureCharFrame()).toContain("Running Gemini CLI… 1m15s")
  } finally {
    feed.renderer.destroy()
  }
})
