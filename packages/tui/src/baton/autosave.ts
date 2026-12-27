import fs from "fs"
import os from "os"
import path from "path"
import { mayHoldSecrets } from "./git"

/** Uncommitted files and a fingerprint of each. `MIXED` marks a file that also holds edits Baton didn't make. */
export type FileMarks = Record<string, string>
export type SaveResult = { commit: string; files: number; skipped: string[] } | { reason: string; nothing?: true }

export const MIXED = "mixed"
const MAX_FILES = 500
const GIT_TIMEOUT_MS = 120_000

/** Undefined when the folder isn't a git project or has too many changes to track. */
export async function markFiles(cwd: string): Promise<FileMarks | undefined> {
  const root = await gitRoot(cwd)
  if (!root) return undefined
  const status = await git(root, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"])
  if (status.code !== 0) return undefined
  const files = status.stdout
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3))
  if (files.length > MAX_FILES) return undefined
  return Object.fromEntries(
    files.flatMap((file) => {
      const mark = fingerprint(path.join(root, file))
      return mark ? [[file, mark]] : []
    }),
  )
}

/** Update the list of files Baton changed, given the marks before and after its coder worked. */
export function trackChanges(owned: FileMarks, before: FileMarks, after: FileMarks): FileMarks {
  return Object.fromEntries(
    Object.entries(after).flatMap(([file, mark]) => {
      const prior = owned[file]
      if (before[file] === mark) return prior ? [[file, prior === mark ? mark : MIXED]] : []
      return [[file, before[file] === undefined || before[file] === prior ? mark : MIXED]]
    }),
  )
}

/** Commit the files Baton changed and nothing else. Never pushes. */
export async function saveApprovedWork(
  cwd: string,
  owned: FileMarks,
  message: { subject: string; body: string },
  options: { includeMixed?: boolean } = {},
): Promise<SaveResult> {
  const root = await gitRoot(cwd)
  const current = await markFiles(cwd)
  if (!root || !current) return { reason: "this folder isn't a git project, or it has too many changed files" }
  const pending = Object.keys(owned).filter((file) => current[file] !== undefined)
  const mixed = pending.filter((file) => owned[file] !== current[file])
  if (mixed.length > 0 && !options.includeMixed)
    return { reason: `${listFiles(mixed)} changed outside this run. /keep commits it anyway` }
  const skipped = pending.filter(mayHoldSecrets)
  const files = pending.filter((file) => !mayHoldSecrets(file))
  if (files.length === 0)
    return {
      reason: skipped.length > 0 ? `${listFiles(skipped)} may hold secrets` : "Baton changed no files",
      nothing: true,
    }
  if ((await git(root, ["symbolic-ref", "-q", "HEAD"])).code !== 0) return { reason: "git isn't on a branch" }
  if (await midMerge(root)) return { reason: "a merge or rebase is in progress" }

  const list = files.join("\0")
  const untracked = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).stdout.split("\0")
  const added = files.filter((file) => untracked.includes(file)).join("\0")
  const pathspec = ["--pathspec-from-file=-", "--pathspec-file-nul"]
  if (added) await git(root, ["--literal-pathspecs", "add", "--intent-to-add", ...pathspec], added)
  // --only leaves anything you staged yourself out of the commit, and still staged.
  const commit = await git(
    root,
    ["--literal-pathspecs", "commit", "-q", "--only", "-m", message.subject, "-m", message.body, ...pathspec],
    list,
  )
  if (commit.code !== 0) {
    if (added) await git(root, ["--literal-pathspecs", "rm", "-q", "-f", "--cached", ...pathspec], added)
    const detail = commit.stderr.trim().split("\n")[0]
    return { reason: `git refused the commit${detail ? ` (${detail.slice(0, 120)})` : ""}` }
  }
  return { commit: (await git(root, ["rev-parse", "--short", "HEAD"])).stdout.trim(), files: files.length, skipped }
}

/**
 * Keep a copy of the changes Baton made under a private git ref, then put those files back to the last commit.
 * Files with edits Baton didn't make stop it, because those edits would go too.
 */
export async function setAsideWork(
  cwd: string,
  owned: FileMarks,
  name: string,
): Promise<{ ref: string; files: number } | { nothing: true } | { reason: string }> {
  const root = await gitRoot(cwd)
  const current = await markFiles(cwd)
  if (!root || !current) return { reason: "this folder isn't a git project, or it has too many changed files" }
  const pending = Object.keys(owned).filter((file) => current[file] !== undefined)
  const mixed = pending.filter((file) => owned[file] !== current[file])
  if (mixed.length > 0) return { reason: `${listFiles(mixed)} changed outside this run` }
  const secret = pending.filter(mayHoldSecrets)
  if (secret.length > 0) return { reason: `${listFiles(secret)} may hold secrets, so Baton won't copy it` }
  if (pending.length === 0) return { nothing: true }
  if (await midMerge(root)) return { reason: "a merge or rebase is in progress" }
  const head = (await git(root, ["rev-parse", "--verify", "HEAD"])).stdout.trim()
  if (!head) return { reason: "there is no commit to go back to" }

  // The copy is built in an index of its own, so nothing you staged is touched.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "baton-aside-"))
  const env = { GIT_INDEX_FILE: path.join(folder, "index") }
  const pathspec = ["--pathspec-from-file=-", "--pathspec-file-nul"]
  const list = pending.join("\0")
  const ref = `refs/baton/set-aside/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`
  try {
    const steps = [
      await git(root, ["read-tree", head], undefined, env),
      await git(root, ["--literal-pathspecs", "add", "-A", "-f", ...pathspec], list, env),
    ]
    const tree = await git(root, ["write-tree"], undefined, env)
    const commit = await git(
      root,
      [
        "-c",
        "user.name=Baton",
        "-c",
        "user.email=baton@local",
        "commit-tree",
        tree.stdout.trim(),
        "-p",
        head,
        "-m",
        `Set aside: ${name}`,
      ],
      undefined,
    )
    const stored = await git(root, ["update-ref", ref, commit.stdout.trim()])
    if ([...steps, tree, commit, stored].some((step) => step.code !== 0) || !commit.stdout.trim())
      return { reason: "git couldn't copy them" }
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }

  // Only now that the copy exists do the files change.
  const tracked = (await git(root, ["ls-tree", "-r", "-z", "--name-only", head])).stdout.split("\0")
  const known = new Set(tracked)
  const old = pending.filter((file) => known.has(file))
  const added = pending.filter((file) => !known.has(file))
  if (old.length > 0) {
    const back = await git(
      root,
      ["--literal-pathspecs", "restore", `--source=${head}`, "--staged", "--worktree", ...pathspec],
      old.join("\0"),
    )
    if (back.code !== 0) return { reason: `git couldn't put the files back. A copy is in ${ref}` }
  }
  if (added.length > 0) {
    await git(
      root,
      ["--literal-pathspecs", "rm", "-q", "-f", "--cached", "--ignore-unmatch", ...pathspec],
      added.join("\0"),
    )
    for (const file of added) fs.rmSync(path.join(root, file), { force: true })
  }
  return { ref, files: pending.length }
}

/** One line for the workspace, such as "Saved as commit 1a2b3c4 (5 files)". */
export function describeSave(result: SaveResult): string {
  if ("reason" in result) return `Not committed: ${result.reason}.`
  const skipped = result.skipped.length > 0 ? ` Left out ${listFiles(result.skipped)}, which may hold secrets.` : ""
  return `Saved as commit ${result.commit} (${result.files} ${result.files === 1 ? "file" : "files"}).${skipped} Undo: git revert ${result.commit}`
}

function listFiles(files: string[]): string {
  return files.length > 2 ? `${files[0]} and ${files.length - 1} more` : files.join(" and ")
}

function fingerprint(file: string): string | undefined {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return "deleted"
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(file)}`
  if (!stat.isFile()) return undefined
  return `${stat.mode & 0o111 ? "x" : "f"}:${Bun.hash(fs.readFileSync(file)).toString(36)}`
}

async function midMerge(root: string): Promise<boolean> {
  const names = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]
  const paths = await Promise.all(names.map((name) => git(root, ["rev-parse", "--git-path", name])))
  return paths.some((result) => fs.existsSync(path.resolve(root, result.stdout.trim())))
}

async function gitRoot(cwd: string): Promise<string | undefined> {
  const result = await git(cwd, ["rev-parse", "--show-toplevel"])
  return result.code === 0 ? result.stdout.trim() : undefined
}

async function git(cwd: string, args: string[], stdin?: string, env?: Record<string, string>) {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdin: stdin === undefined ? "ignore" : Buffer.from(stdin),
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
    timeout: GIT_TIMEOUT_MS,
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout, stderr }
}
