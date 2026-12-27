import fs from "fs/promises"
import os from "os"
import path from "path"
import type { BatonDiffStats, BatonTestStatus } from "./types"

export type DiffCaptureResult = {
  diff: string
  stats: BatonDiffStats
}

const SECRET_FILE =
  /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.netrc|\.npmrc|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx))$/i
// Fixed whatever the user's git settings say, because withholdSecrets reads the file names from this format.
const DIFF_FORMAT = ["--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/"]
const MAX_NEW_FILES = 500
const MAX_TEST_LINES = 200
// Long enough for a check that plays a whole game on a busy computer. Only a check that hangs should reach it.
export const DEFAULT_TEST_TIMEOUT_MS = 20 * 60_000

export function nullDiffPath(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "NUL" : "/dev/null"
}

export function buildShellCommand(command: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    return [process.env.ComSpec || "cmd.exe", "/d", "/s", "/c", command]
  }
  return ["sh", "-lc", command]
}

export async function runCmd(
  cwd: string,
  argv: string[],
  options: { env?: Record<string, string>; stdin?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(argv, {
    cwd,
    env: { ...process.env, ...options.env },
    stdin: options.stdin === undefined ? "ignore" : Buffer.from(options.stdin),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}

export function computeDiffStats(diff: string): BatonDiffStats {
  if (!diff.trim()) return { files: 0, additions: 0, deletions: 0 }
  let files = 0
  let additions = 0
  let deletions = 0
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      files += 1
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      additions += 1
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deletions += 1
    }
  }
  return { files, additions, deletions }
}

export function mayHoldSecrets(file: string): boolean {
  return SECRET_FILE.test(file)
}

/** Name changed secret files but drop their contents, because the diff goes to a cloud model. */
function withholdSecrets(diff: string): string {
  return diff
    .split(/\n(?=diff --git )/)
    .map((section) => {
      const header = section.split("\n", 1)[0]!
      const file = / "?b\/(.+?)"?$/.exec(header)?.[1]
      // A name that can't be read counts as a secret.
      return section && (!file || mayHoldSecrets(file))
        ? `${header}\n(contents withheld: this file may hold secrets)`
        : section
    })
    .join("\n")
}

/** Diff new files along with the rest, using a throwaway copy of the index so your own staging is untouched. */
async function diffWithNewFiles(cwd: string, files: string[], base: string | undefined): Promise<string> {
  const root = (await runCmd(cwd, ["git", "rev-parse", "--show-toplevel"])).stdout.trim()
  const index = path.resolve(root, (await runCmd(root, ["git", "rev-parse", "--git-path", "index"])).stdout.trim())
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "baton-index-"))
  const env = { GIT_INDEX_FILE: path.join(temporary, "index") }
  try {
    const original = await fs.stat(index).catch(() => undefined)
    if (original) {
      await fs.copyFile(index, env.GIT_INDEX_FILE)
      // Git uses the index's own time to spot edits made in the same second, so the copy must keep it.
      await fs.utimes(env.GIT_INDEX_FILE, original.atime, original.mtime)
    }
    const add = [
      "git",
      "--literal-pathspecs",
      "add",
      "--intent-to-add",
      "--pathspec-from-file=-",
      "--pathspec-file-nul",
    ]
    await runCmd(root, add, { env, stdin: files.join("\0") })
    return (await runCmd(root, ["git", "diff", ...DIFF_FORMAT, ...(base ? [base] : [])], { env })).stdout
  } finally {
    await fs.rm(temporary, { recursive: true, force: true })
  }
}

/** What changed since `base`, which is the last commit unless given. */
export async function captureWorkingDiff(cwd: string, base = "HEAD"): Promise<DiffCaptureResult> {
  const hasHead = (await runCmd(cwd, ["git", "rev-parse", "--verify", base])).code === 0
  const tracked = hasHead
    ? await runCmd(cwd, ["git", "diff", ...DIFF_FORMAT, base])
    : await runCmd(cwd, ["git", "diff", ...DIFF_FORMAT])

  const untracked = (
    await runCmd(cwd, ["git", "ls-files", "--others", "--exclude-standard", "-z", "--full-name", ":/"])
  ).stdout
    .split("\0")
    .filter((file) => file && !file.endsWith("/"))
    .slice(0, MAX_NEW_FILES)
  const diff = withholdSecrets(
    untracked.length > 0 ? await diffWithNewFiles(cwd, untracked, hasHead ? base : undefined) : tracked.stdout,
  )

  return {
    diff,
    stats: computeDiffStats(diff),
  }
}

export async function runTestCommand(
  cwd: string,
  command: string,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TEST_TIMEOUT_MS,
): Promise<BatonTestStatus> {
  const trimmed = command.trim()
  if (!trimmed) {
    return { status: "idle", command: "", output: "", updatedAt: Date.now() }
  }

  const proc = Bun.spawn(buildShellCommand(trimmed), {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  })

  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      proc.kill()
    } catch {
      // Process may already have exited.
    }
  }, timeoutMs)

  const onAbort = () => {
    try {
      proc.kill()
    } catch {
      // Process may already have exited.
    }
  }
  signal?.addEventListener("abort", onAbort, { once: true })

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    const combined = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join("\n")
    const lines = combined ? combined.split(/\r?\n/) : []
    const tail = lines.slice(-MAX_TEST_LINES).join("\n")
    const output = timedOut
      ? `${tail ? tail + "\n" : ""}[Timed out after ${Math.round(timeoutMs / 1000)}s]`
      : signal?.aborted
        ? `${tail ? tail + "\n" : ""}[Aborted]`
        : tail

    return {
      status: !timedOut && !signal?.aborted && exitCode === 0 ? "passed" : "failed",
      command: trimmed,
      exitCode,
      output,
      updatedAt: Date.now(),
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
}

export async function revertTrackedWorkingDiff(
  cwd: string,
): Promise<{ reverted: boolean; stashed?: boolean; message: string }> {
  const inside = await runCmd(cwd, ["git", "rev-parse", "--is-inside-work-tree"])
  if (inside.code !== 0 || inside.stdout.trim() !== "true") {
    return { reverted: false, message: "Not inside a git working tree" }
  }
  const status = await runCmd(cwd, ["git", "status", "--porcelain"])
  if (!status.stdout.trim()) {
    return { reverted: false, message: "Working tree is already clean" }
  }
  const hasHead = await runCmd(cwd, ["git", "rev-parse", "--verify", "HEAD"])
  if (hasHead.code !== 0) {
    return { reverted: false, message: "Cannot stash revert before first commit (no HEAD)" }
  }
  const stashMsg = `baton-revert-${new Date().toISOString()}`
  const stash = await runCmd(cwd, ["git", "stash", "push", "-u", "-m", stashMsg])
  if (stash.code === 0) {
    return {
      reverted: true,
      stashed: true,
      message: "Reverted changes (saved backup in git stash — run 'git stash pop' to undo)",
    }
  }
  const fallback = await runCmd(cwd, [
    "git",
    "-c",
    "user.name=Baton",
    "-c",
    "user.email=baton@local",
    "stash",
    "push",
    "-u",
    "-m",
    stashMsg,
  ])
  if (fallback.code === 0) {
    return {
      reverted: true,
      stashed: true,
      message: "Reverted changes (saved backup in git stash — run 'git stash pop' to undo)",
    }
  }
  return {
    reverted: false,
    message: fallback.stderr.trim() || stash.stderr.trim() || "git stash failed",
  }
}
