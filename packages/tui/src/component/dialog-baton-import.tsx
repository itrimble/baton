import { createMemo, createSignal, onMount } from "solid-js"
import { DialogSelect, type DialogSelectOption } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"
import { useToast } from "../ui/toast"
import type { BatonContext } from "../context/baton"
import { NF, providerIcon } from "../baton/icons"
import {
  defaultBatonPluginsTargetDir,
  defaultBatonSkillsTargetDir,
  discoverGlobalPlugins,
  discoverGlobalSkillSources,
  discoverHarnessConfigs,
  extractHarnessImportSuggestion,
  importPlugin,
  importSkillsFromSource,
  type HarnessConfigSummary,
  type PluginCandidate,
  type SkillSourceInfo,
} from "../baton/import"

type ImportActionValue =
  | { kind: "skill-source"; source: SkillSourceInfo }
  | { kind: "plugin"; plugin: PluginCandidate }
  | { kind: "harness"; harness: HarnessConfigSummary }

export function DialogBatonImport(props: { baton: BatonContext }) {
  const baton = props.baton
  const dialog = useDialog()
  const toast = useToast()
  onMount(() => dialog.setSize("xlarge"))
  const [refreshTick, setRefreshTick] = createSignal(0)

  const skillSources = createMemo(() => {
    refreshTick()
    return discoverGlobalSkillSources()
  })

  const pluginCandidates = createMemo(() => {
    refreshTick()
    return discoverGlobalPlugins(baton.workingDirectory())
  })

  const harnessSummaries = createMemo(() => {
    refreshTick()
    return discoverHarnessConfigs()
  })

  function handleImportSkillSource(source: SkillSourceInfo) {
    if (!source.exists || source.skillCount === 0) {
      toast.show({ variant: "warning", message: `No skills found in ${source.dir}` })
      return
    }
    const targetDir = defaultBatonSkillsTargetDir(baton.workingDirectory())
    const result = importSkillsFromSource(source.dir, targetDir)
    void baton.syncSkills()
    baton.pulseTransition(
      "import",
      `${NF.skill} Imported ${result.imported.length} skills from ${source.id}`,
      "pulse",
      2400,
    )
    setRefreshTick((t) => t + 1)
    toast.show({
      variant: "success",
      message: `Skills: +${result.imported.length} linked, ${result.skipped.length} already present`,
    })
  }

  function handleImportPlugin(plugin: PluginCandidate) {
    const targetDir = defaultBatonPluginsTargetDir(baton.workingDirectory())
    const result = importPlugin(plugin, targetDir)
    baton.pulseTransition(
      "import",
      `${NF.plugin} ${result.status === "imported" ? "Linked" : "Verified"} plugin ${plugin.name}`,
      "pulse",
      2200,
    )
    setRefreshTick((t) => t + 1)
    toast.show({
      variant: result.status === "imported" ? "success" : "info",
      message:
        result.status === "imported"
          ? `Linked plugin ${plugin.name} into .opencode/plugins/`
          : `${plugin.name} is already linked in .opencode/plugins/`,
    })
  }

  function handleImportHarness(summary: HarnessConfigSummary) {
    if (!summary.exists) {
      toast.show({ variant: "warning", message: `${summary.label}: config not found` })
      return
    }
    const suggestion = extractHarnessImportSuggestion(summary)
    if (suggestion.orchestratorModel) {
      baton.setOrchestratorModel(suggestion.orchestratorModel)
    }
    if (suggestion.coderModel) {
      baton.setCoderModel(suggestion.coderModel)
    }
    baton.pulseTransition(
      "import",
      `${NF.settings} Applied ${summary.label} defaults`,
      "pulse",
      2400,
    )
    toast.show({
      variant: "success",
      message:
        suggestion.notes[0] ?? `${summary.label} inspected (non-secret defaults applied)`,
    })
    dialog.clear()
  }

  const options = createMemo<DialogSelectOption<ImportActionValue>[]>(() => {
    const out: DialogSelectOption<ImportActionValue>[] = []

    for (const source of skillSources()) {
      out.push({
        value: { kind: "skill-source", source },
        title: `• ${NF.skill} ${source.label}`,
        description: source.exists ? source.dir : "Directory not present",
        category: `${NF.skill} Global Skills (symlink into .opencode/skills)`,
        footer: source.exists ? `${source.skillCount} skills` : "missing",
        disabled: !source.exists || source.skillCount === 0,
        onSelect: () => handleImportSkillSource(source),
      })
    }

    for (const plugin of pluginCandidates()) {
      out.push({
        value: { kind: "plugin", plugin },
        title: `• ${NF.plugin} ${plugin.name}`,
        description: plugin.harness,
        category: `${NF.plugin} Global Plugins (link into .opencode/plugins)`,
        footer: plugin.alreadyInstalled ? `${NF.check} linked` : "import",
        onSelect: () => handleImportPlugin(plugin),
      })
    }

    for (const harness of harnessSummaries()) {
      const icon = providerIcon(harness.defaultModel ?? harness.id)
      out.push({
        value: { kind: "harness", harness },
        title: `• ${icon} ${harness.label}`,
        description: harness.exists ? harness.summary : "Not configured",
        category: `${NF.settings} Harness Settings (safe non-secret import)`,
        footer: harness.exists ? harness.defaultModel ?? "detected" : "missing",
        disabled: !harness.exists,
        onSelect: () => handleImportHarness(harness),
      })
    }

    return out
  })

  return (
    <DialogSelect<ImportActionValue>
      searchInTitle
      title={`${NF.skill} Import Skills, Plugins & Harness Settings`}
      titlePlaceholder="Filter global skills, plugins, harnesses..."
      options={options()}
      flat
    />
  )
}
