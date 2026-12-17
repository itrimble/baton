import { describe, expect, it } from "bun:test"
import { filterSlashCommands, resolveSlashCommand } from "./commands"

describe("baton slash command registry and autocomplete", () => {
  it("populates commands with explainers when typing '/' and filters by query", () => {
    const initial = filterSlashCommands("/", 8)
    expect(initial.length).toBe(8)
    expect(initial.every((cmd) => cmd.description.length > 5)).toBe(true)

    const subs = filterSlashCommands("/su", 8)
    expect(subs[0]?.name).toBe("subs")

    const models = filterSlashCommands("/mo", 8)
    expect(models[0]?.name).toBe("models")

    expect(filterSlashCommands("/test cargo", 8)).toEqual([])
    expect(filterSlashCommands("hello world", 8)).toEqual([])
  })

  it("resolves primary names and aliases case-insensitively", () => {
    expect(resolveSlashCommand("login")?.name).toBe("subs")
    expect(resolveSlashCommand("orch")?.name).toBe("orch")
    expect(resolveSlashCommand("config")?.name).toBe("settings")
    expect(resolveSlashCommand("?")?.name).toBe("help")
    expect(resolveSlashCommand("MODELS")?.name).toBe("models")
    expect(resolveSlashCommand("unknowncmd")).toBeUndefined()
  })
})
