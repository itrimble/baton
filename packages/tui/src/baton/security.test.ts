import { afterEach, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { buildShellCommand, nullDiffPath, revertTrackedWorkingDiff } from "./git"
import { assertSafeEntryPath, importPlugin, importSkillsFromSource } from "./import"
import { isInsecureRemoteHttpUrl, isPrivateOrTailscaleHost, upsertOpenCodeRemoteProvider } from "./machines"
import { buildCliHarnessCommand } from "./subscriptions"

const tempDirs: string[] = []

function makeTempDir(prefix = "baton-sec-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function runGit(cwd: string, argv: string[]) {
  const proc = Bun.spawn(["git", ...argv], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe("baton security, Windows portability, and reversible git revert", () => {
  it("resolves platform-appropriate null diff path and shell command", () => {
    expect(nullDiffPath("win32")).toBe("NUL")
    expect(nullDiffPath("darwin")).toBe("/dev/null")
    expect(nullDiffPath("linux")).toBe("/dev/null")

    const winCmd = buildShellCommand("bun test", "win32")
    expect(winCmd.slice(1)).toEqual(["/d", "/s", "/c", "bun test"])
    expect(winCmd[0]?.toLowerCase()).toContain("cmd")

    expect(buildShellCommand("bun test", "linux")).toEqual(["sh", "-lc", "bun test"])
    expect(buildShellCommand("bun test", "darwin")).toEqual(["sh", "-lc", "bun test"])
  })

  it("stashes tracked and untracked edits during revert so they remain recoverable", async () => {
    const repo = makeTempDir("baton-git-sec-")
    expect((await runGit(repo, ["init", "-q"])).code).toBe(0)
    fs.appendFileSync(
      path.join(repo, ".git", "config"),
      "\n[core]\n\tautocrlf = false\n[user]\n\tname = Baton\n\temail = baton@local\n",
    )
    fs.writeFileSync(path.join(repo, "app.ts"), "export const v = 1\n")
    expect((await runGit(repo, ["add", "app.ts"])).code).toBe(0)
    expect((await runGit(repo, ["commit", "-m", "init"])).code).toBe(0)

    const cleanResult = await revertTrackedWorkingDiff(repo)
    expect(cleanResult.reverted).toBe(false)

    fs.writeFileSync(path.join(repo, "app.ts"), "export const v = 2\n")
    fs.writeFileSync(path.join(repo, "scratch.ts"), "export const extra = true\n")

    const reverted = await revertTrackedWorkingDiff(repo)
    expect(reverted.reverted).toBe(true)
    expect(reverted.stashed).toBe(true)
    expect(reverted.message).toContain("git stash pop")

    expect(fs.readFileSync(path.join(repo, "app.ts"), "utf8").replace(/\r\n/g, "\n")).toBe("export const v = 1\n")
    expect(fs.existsSync(path.join(repo, "scratch.ts"))).toBe(false)

    const stashList = await runGit(repo, ["stash", "list"])
    expect(stashList.stdout).toContain("baton-revert-")

    expect((await runGit(repo, ["stash", "pop"])).code).toBe(0)
    expect(fs.readFileSync(path.join(repo, "app.ts"), "utf8").replace(/\r\n/g, "\n")).toBe("export const v = 2\n")
    expect(fs.existsSync(path.join(repo, "scratch.ts"))).toBe(true)
  })

  it("classifies private, Tailscale CGNAT, LAN, and insecure public HTTP endpoints", () => {
    expect(isPrivateOrTailscaleHost("127.0.0.1")).toBe(true)
    expect(isPrivateOrTailscaleHost("localhost")).toBe(true)
    expect(isPrivateOrTailscaleHost("[::1]")).toBe(true)
    expect(isPrivateOrTailscaleHost("10.0.0.12")).toBe(true)
    expect(isPrivateOrTailscaleHost("192.168.1.50")).toBe(true)
    expect(isPrivateOrTailscaleHost("172.16.4.8")).toBe(true)
    expect(isPrivateOrTailscaleHost("172.31.255.2")).toBe(true)
    expect(isPrivateOrTailscaleHost("100.64.0.1")).toBe(true)
    expect(isPrivateOrTailscaleHost("100.120.153.82")).toBe(true)
    expect(isPrivateOrTailscaleHost("100.127.255.254")).toBe(true)
    expect(isPrivateOrTailscaleHost("strix1")).toBe(true)
    expect(isPrivateOrTailscaleHost("strix1.tailnet-abc.ts.net")).toBe(true)
    expect(isPrivateOrTailscaleHost("m4-mini.local")).toBe(true)

    expect(isPrivateOrTailscaleHost("100.128.0.1")).toBe(false)
    expect(isPrivateOrTailscaleHost("172.32.0.1")).toBe(false)
    expect(isPrivateOrTailscaleHost("api.example.com")).toBe(false)
    expect(isPrivateOrTailscaleHost("8.8.8.8")).toBe(false)

    expect(isInsecureRemoteHttpUrl("http://api.example.com:8080/v1")).toBe(true)
    expect(isInsecureRemoteHttpUrl("http://8.8.8.8:11434/v1")).toBe(true)
    expect(isInsecureRemoteHttpUrl("https://api.example.com:8080/v1")).toBe(false)
    expect(isInsecureRemoteHttpUrl("http://100.120.153.82:8080/v1")).toBe(false)
    expect(isInsecureRemoteHttpUrl("http://192.168.1.50:11434/v1")).toBe(false)
    expect(isInsecureRemoteHttpUrl("http://strix1:8080/v1")).toBe(false)
  })

  it("writes OpenCode remote providers safely, preserves keys, and refuses malformed JSON", () => {
    const fakeHome = makeTempDir("baton-cfg-")
    const configDir = path.join(fakeHome, ".config", "opencode")
    const configPath = path.join(configDir, "opencode.json")
    fs.mkdirSync(configDir, { recursive: true })
    fs.writeFileSync(configPath, "{ invalid json here", "utf8")

    expect(() =>
      upsertOpenCodeRemoteProvider({
        providerID: "baton-custom",
        name: "Custom GPU",
        baseURL: "https://gpu.example.com/v1",
        models: ["qwen4"],
        apiKey: "sk-secret",
        homeDir: fakeHome,
      }),
    ).toThrow(/malformed OpenCode config/i)
    expect(fs.readFileSync(configPath, "utf8")).toBe("{ invalid json here")

    fs.writeFileSync(
      configPath,
      JSON.stringify({ model: "anthropic/claude-opus-4", providers: { existing: { name: "Existing" } } }, null, 2),
      "utf8",
    )

    upsertOpenCodeRemoteProvider({
      providerID: "baton-custom",
      name: "Custom GPU",
      baseURL: "https://gpu.example.com/v1",
      models: ["qwen4"],
      apiKey: "sk-secret",
      homeDir: fakeHome,
    })

    const saved = JSON.parse(fs.readFileSync(configPath, "utf8"))
    expect(saved.model).toBe("anthropic/claude-opus-4")
    expect(saved.providers.existing.name).toBe("Existing")
    expect(saved.providers["baton-custom"].settings.baseURL).toBe("https://gpu.example.com/v1")
    expect(saved.providers["baton-custom"].settings.apiKey).toBe("sk-secret")
    expect(saved.providers["baton-custom"].models.qwen4.name).toBe("qwen4")

    if (process.platform !== "win32") {
      const mode = fs.statSync(configPath).mode & 0o777
      expect(mode).toBe(0o600)
    }
  })

  it("builds CLI commands without leaking Gemini prompts into argv and preserves sandbox modes", () => {
    const gemini = buildCliHarnessCommand({
      harness: "gemini",
      binaryPath: "/usr/local/bin/gemini",
      role: "orchestrator",
      cwd: "/tmp/repo",
    })
    expect(gemini.stdinMode).toBe("pipe")
    expect(gemini.cmd).toEqual(["/usr/local/bin/gemini", "--output-format", "stream-json"])
    expect(gemini.cmd).not.toContain("-p")

    const claudeOrch = buildCliHarnessCommand({
      harness: "claude",
      binaryPath: "/usr/local/bin/claude",
      role: "orchestrator",
      cwd: "/tmp/repo",
    })
    expect(claudeOrch.cmd).toContain("plan")

    const claudeCoder = buildCliHarnessCommand({
      harness: "claude",
      binaryPath: "/usr/local/bin/claude",
      role: "coder",
      cwd: "/tmp/repo",
    })
    expect(claudeCoder.cmd).toContain("acceptEdits")

    const codexOrch = buildCliHarnessCommand({
      harness: "codex",
      binaryPath: "/usr/local/bin/codex",
      role: "orchestrator",
      cwd: "/tmp/repo",
      outFile: "/tmp/dir/out.txt",
    })
    expect(codexOrch.cmd).toContain("read-only")

    const codexCoder = buildCliHarnessCommand({
      harness: "codex",
      binaryPath: "/usr/local/bin/codex",
      role: "coder",
      cwd: "/tmp/repo",
      outFile: "/tmp/dir/out.txt",
    })
    expect(codexCoder.cmd).toContain("workspace-write")
  })

  it("rejects path traversal entries in skill and plugin imports", () => {
    const src = makeTempDir("baton-src-")
    const dst = makeTempDir("baton-dst-")

    expect(() => assertSafeEntryPath(dst, "../evil")).toThrow(/Unsafe entry name/)
    expect(() => assertSafeEntryPath(dst, "a/b")).toThrow(/Unsafe entry name/)
    expect(() => assertSafeEntryPath(dst, "a\\b")).toThrow(/Unsafe entry name/)
    expect(() => assertSafeEntryPath(dst, "..")).toThrow(/Unsafe entry name/)

    const res = importSkillsFromSource(src, dst, ["../evil", "nested/skill"])
    expect(res.imported).toEqual([])
    expect(res.errors.length).toBe(2)

    expect(() =>
      importPlugin(
        {
          name: "../escape-plugin",
          harness: "Test",
          sourcePath: path.join(src, "evil"),
          isDirectory: true,
          alreadyInstalled: false,
        },
        dst,
      ),
    ).toThrow(/Unsafe entry name/)
  })
})
