export type BatonSlashCategory = "Subscriptions & Models" | "Relay & Actions" | "Workspace & Telemetry" | "System"

export type BatonSlashCommand = {
  name: string
  usage: string
  description: string
  aliases?: readonly string[]
  category: BatonSlashCategory
  takesArg?: boolean
}

export const BATON_SLASH_COMMANDS: readonly BatonSlashCommand[] = [
  {
    name: "subs",
    usage: "/subs",
    description: "Connect ChatGPT, Claude, Codex, MiniMax & Copilot subscriptions",
    aliases: ["subscriptions", "subscription", "sub", "login", "auth"],
    category: "Subscriptions & Models",
  },
  {
    name: "models",
    usage: "/models [orch|coder|all]",
    description: "Pick Orchestrator or Coder model (/models coder | /models all)",
    aliases: ["model"],
    category: "Subscriptions & Models",
  },
  {
    name: "orch",
    usage: "/orch [message]",
    description: "Pick Orchestrator model, or send direct message (/orch <msg>)",
    aliases: ["orchestrator"],
    category: "Subscriptions & Models",
  },
  {
    name: "coder",
    usage: "/coder [instruction]",
    description: "Pick Local Coder model, or send direct edit (/coder <msg>)",
    aliases: ["local"],
    category: "Subscriptions & Models",
  },
  {
    name: "machines",
    usage: "/machines [host|url]",
    description: "Switch remote, Tailscale, or local machine (strix1, strix2, MBP, mini)",
    aliases: ["machine", "host", "hosts", "remote", "tailscale", "ts"],
    category: "Subscriptions & Models",
  },
  {
    name: "compare",
    usage: "/compare [host|model|off]",
    description: "Give two coders the same job and keep the better result",
    aliases: ["versus", "vs"],
    category: "Subscriptions & Models",
  },
  {
    name: "share",
    usage: "/share [host|model|off]",
    description: "Split each job between two coders",
    aliases: ["duo"],
    category: "Subscriptions & Models",
  },
  {
    name: "finish",
    usage: "/finish",
    description: "Stop waiting for the slower of two coders",
    category: "Relay & Actions",
  },
  {
    name: "stats",
    usage: "/stats [drawer]",
    description: "Open live eval t/s, prefill, TTFT, KV & VRAM telemetry",
    aliases: ["telemetry"],
    category: "Workspace & Telemetry",
  },
  {
    name: "import",
    usage: "/import",
    description: "Import global skills, plugins & non-secret harness settings",
    aliases: ["plugins"],
    category: "Workspace & Telemetry",
  },
  {
    name: "skills",
    usage: "/skills [import]",
    description: "Browse loaded skills (or /skills import)",
    category: "Workspace & Telemetry",
  },
  {
    name: "settings",
    usage: "/settings",
    description: "Open TUI settings (final approval, saving, theme, permissions)",
    aliases: ["config"],
    category: "System",
  },
  {
    name: "themes",
    usage: "/themes",
    description: "Switch TUI color theme",
    aliases: ["theme"],
    category: "System",
  },
  {
    name: "mcp",
    usage: "/mcp",
    description: "Inspect and manage MCP servers",
    category: "Workspace & Telemetry",
  },
  {
    name: "connect",
    usage: "/connect",
    description: "Connect a provider integration or OAuth account",
    category: "Subscriptions & Models",
  },
  {
    name: "usage",
    usage: "/usage",
    description: "View token & cost usage summary",
    category: "Workspace & Telemetry",
  },
  {
    name: "status",
    usage: "/status",
    description: "View server, provider & runtime status",
    category: "Workspace & Telemetry",
  },
  {
    name: "review",
    usage: "/review",
    description: "Ask Orchestrator to review the current diff & tests now",
    category: "Relay & Actions",
  },
  {
    name: "test",
    usage: "/test [command]",
    description: "Run test suite, or set test command (/test <cmd>)",
    aliases: ["tests"],
    category: "Relay & Actions",
  },
  {
    name: "diff",
    usage: "/diff",
    description: "Open unified git diff in the drawer",
    category: "Relay & Actions",
  },
  {
    name: "tasks",
    usage: "/tasks",
    description: "Open the task list in the drawer (Shift+Tab switches tabs)",
    category: "Relay & Actions",
  },
  {
    name: "drawer",
    usage: "/drawer",
    description: "Toggle the shared state drawer open/closed",
    category: "Relay & Actions",
  },
  {
    name: "rounds",
    usage: "/rounds <1-8>",
    description: "Set max handoff rounds (/rounds <1-8>)",
    takesArg: true,
    category: "Relay & Actions",
  },
  {
    name: "continue",
    usage: "/continue",
    description: "Carry on with a paused project",
    aliases: ["resume"],
    category: "Relay & Actions",
  },
  {
    name: "keep-going",
    usage: "/keep-going [until 7am | 8h | off] [goal]",
    description: "Keep improving the project by itself until a time, or until you stop it",
    aliases: ["keepgoing", "overnight"],
    takesArg: true,
    category: "Relay & Actions",
  },
  {
    name: "abort",
    usage: "/abort",
    description: "Stop the active run (a project pauses; /continue carries on)",
    aliases: ["stop"],
    category: "Relay & Actions",
  },
  {
    name: "zoom",
    usage: "/zoom [orch|coder|diff|reset]",
    description: "Zoom a single pane or diff view (Ctrl+Z cycles)",
    category: "Relay & Actions",
  },
  {
    name: "split",
    usage: "/split [orch|coder|even]",
    description: "Adjust pane split ratio (Ctrl+[ / Ctrl+])",
    category: "Relay & Actions",
  },
  {
    name: "collapse",
    aliases: ["fold", "hide", "expand"],
    usage: "/collapse [orch|coder|both|none]",
    description: "Collapse or expand Orchestrator / Coder panes (Alt+1 / Alt+2)",
    category: "Relay & Actions",
  },
  {
    name: "thinking",
    usage: "/thinking",
    description: "Toggle model reasoning visibility in panes (Ctrl+E)",
    aliases: ["think", "reasoning"],
    category: "Relay & Actions",
  },
  {
    name: "code",
    usage: "/code",
    description: "Toggle inline code & diff previews inside panes",
    aliases: ["preview"],
    category: "Relay & Actions",
  },
  {
    name: "keep",
    usage: "/keep",
    description: "Accept and save the current changes",
    aliases: ["accept", "approve"],
    category: "Relay & Actions",
  },
  {
    name: "copy",
    usage: "/copy [orch|coder|diff]",
    description: "Copy latest pane message or unified diff (Ctrl+Y)",
    aliases: ["cp", "yank"],
    category: "Relay & Actions",
  },
  {
    name: "revert",
    usage: "/revert",
    description: "Stash & revert working-tree changes (undoable with git stash pop)",
    category: "Relay & Actions",
  },
  {
    name: "clear",
    usage: "/clear",
    description: "Reset workspace tasks, messages & run state",
    aliases: ["reset"],
    category: "System",
  },
  {
    name: "help",
    usage: "/help",
    description: "Show Baton commands & hotkeys reference",
    aliases: ["?"],
    category: "System",
  },
  {
    name: "classic",
    usage: "/classic",
    description: "Switch to Classic single-pane OpenCode view",
    aliases: ["home"],
    category: "System",
  },
  {
    name: "exit",
    usage: "/exit",
    description: "Exit Baton cleanly (aliases: /quit, /q)",
    aliases: ["quit", "q"],
    category: "System",
  },
]

export function resolveSlashCommand(cmdName: string): BatonSlashCommand | undefined {
  const needle = cmdName.trim().toLowerCase()
  if (!needle) return undefined
  return BATON_SLASH_COMMANDS.find(
    (cmd) => cmd.name.toLowerCase() === needle || Boolean(cmd.aliases?.some((alias) => alias.toLowerCase() === needle)),
  )
}

function commandMatchScore(cmd: BatonSlashCommand, query: string): number {
  const name = cmd.name.toLowerCase()
  if (name === query) return 100
  if (name.startsWith(query)) return 90
  if (cmd.aliases?.some((alias) => alias.toLowerCase() === query)) return 85
  if (cmd.aliases?.some((alias) => alias.toLowerCase().startsWith(query))) return 80
  if (name.includes(query)) return 60
  if (cmd.aliases?.some((alias) => alias.toLowerCase().includes(query))) return 50
  if (cmd.description.toLowerCase().includes(query)) return 30
  return 0
}

export function filterSlashCommands(rawInput: string, limit = 8): BatonSlashCommand[] {
  if (!rawInput.startsWith("/") || rawInput.includes("\n") || rawInput.includes(" ")) {
    return []
  }
  const query = rawInput.slice(1).trim().toLowerCase()
  if (!query) {
    return BATON_SLASH_COMMANDS.slice(0, limit)
  }
  return BATON_SLASH_COMMANDS.map((cmd) => ({ cmd, score: commandMatchScore(cmd, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.cmd)
}
