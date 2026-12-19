import type { BatonDiffStats, BatonTestStatus } from "./types"

export type DiffCaptureResult = {
  diff: string
  stats: BatonDiffStats
}

const MAX_TEST_LINES = 200
const DEFAULT_TEST_TIMEOUT_MS = 120_000

export function nullDiffPath(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "NUL" : "/dev/null"
}

export function buildShellCommand(command: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    return [process.env.ComSpec || "cmd.exe", "/d", "/s", "/c", command]
  }
  return ["sh", "-lc", command]
}

async function runCmd(cwd: string, argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(argv, {
    cwd,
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

export async function captureWorkingDiff(cwd: string): Promise<DiffCaptureResult> {
  const hasHead = (await runCmd(cwd, ["git", "rev-parse", "--verify", "HEAD"])).code === 0
  const tracked = hasHead
    ? await runCmd(cwd, ["git", "diff", "HEAD", "--no-color"])
    : await runCmd(cwd, ["git", "diff", "--no-color"])

  const status = await runCmd(cwd, ["git", "status", "--short"])
  const untrackedLines = status.stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("?? "))
    .map((line) => line.slice(3).trim())
    .filter(Boolean)

  let diff = tracked.stdout
  if (untrackedLines.length > 0) {
    const nullPath = nullDiffPath()
    const sections = await Promise.all(
      untrackedLines.slice(0, 12).map(async (relPath) => {
        const result = await runCmd(cwd, ["git", "diff", "--no-index", "--no-color", nullPath, relPath])
        return result.stdout
      }),
    )
    const extra = sections.filter(Boolean).join("\n")
    if (extra) diff = diff ? `${diff.trimEnd()}\n${extra}` : extra
  }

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
