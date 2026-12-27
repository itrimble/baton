import { createHash } from "crypto"
import fs from "fs/promises"
import { constants } from "fs"
import os from "os"
import path from "path"
import { runCmd } from "./git"

/** A private copy of the project for one coder. `base` is the commit holding the files as they were when copied. */
export type ProjectCopy = { root: string; directory: string; base: string }

export type LandResult = {
  /** Files both copies changed in ways that don't fit together. They hold conflict markers or one side's version. */
  conflicts: string[]
  /** Files the user changed while the coders worked. When there are any, nothing is written. */
  blocked: string[]
}

const FOLDER = "baton-copies"
/** Only for disks that can't share the copied blocks, where a copy costs real space. */
const MAX_COPY_BYTES = 2 * 1024 ** 3

/** Copy the project once for each name, ignored files such as node_modules included, so checks work in the copy. */
export async function makeCopies(
  cwd: string,
  state: string,
  names: readonly string[],
): Promise<{ root: string; folder: string; copies: ProjectCopy[] }> {
  const found = await runCmd(cwd, ["git", "rev-parse", "--show-toplevel"])
  if (found.code !== 0) throw new Error("Two coders need a git project. Run git init here first.")
  const root = await fs.realpath(found.stdout.trim())
  const inside = path.relative(root, await fs.realpath(cwd))
  const parent = path.join(state, FOLDER)
  await fs.mkdir(parent, { recursive: true, mode: 0o700 })
  await removeStale(parent, projectKey(root))
  const folder = path.join(parent, `${projectKey(root)}-${process.pid}`)
  if (!(await sharesBlocks(root, parent)) && (await isLargerThan(root, MAX_COPY_BYTES)))
    throw new Error("This project is too large to copy for two coders (over 2 GB).")

  await fs.mkdir(folder, { mode: 0o700 })
  const copies = await Promise.all(names.map((name) => makeCopy(root, path.join(folder, name), inside)))
  return { root, folder, copies }
}

export async function removeCopies(folder: string): Promise<void> {
  if (path.basename(path.dirname(folder)) !== FOLDER) return
  await fs.rm(folder, { recursive: true, force: true })
}

async function makeCopy(root: string, target: string, inside: string): Promise<ProjectCopy> {
  await fs.cp(root, target, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
    // The copy gets its own history, so nothing a coder does with git can reach the real project.
    filter: (source) => path.basename(source) !== ".git",
  })
  const git = async (argv: string[], stdin?: string) => {
    const result = await runCmd(target, ["git", ...argv], { stdin })
    if (result.code !== 0) throw new Error(`Couldn't prepare a copy of the project: ${result.stderr.trim()}`)
    return result.stdout
  }
  await git(["init", "-q"])
  await git(["config", "user.name", "Baton"])
  await git(["config", "user.email", "baton@localhost"])
  await git(["config", "commit.gpgsign", "false"])
  await git(["config", "core.autocrlf", "false"])
  await git(["config", "core.hooksPath", path.join(target, ".git", "no-hooks")])
  // Store every file byte for byte, so a landed file is compared with exactly what was copied.
  await fs.mkdir(path.join(target, ".git", "info"), { recursive: true })
  await fs.writeFile(path.join(target, ".git", "info", "attributes"), "* -text -filter -ident\n")
  await copyIgnoreRules(root, target, git)
  const tracked = (await runCmd(root, ["git", "ls-files", "-z"])).stdout.split("\0").filter(Boolean)
  const present = await Promise.all(
    tracked.map(async (file) => ((await readFile(path.join(target, file))) === undefined ? [] : [file])),
  )
  const files = present.flat().join("\0")
  if (files) await git(["--literal-pathspecs", "add", "-f", "--pathspec-from-file=-", "--pathspec-file-nul"], files)
  await git(["add", "-A"])
  await git(["commit", "-q", "--allow-empty", "-m", "Project before the coder started"])
  const base = (await git(["rev-parse", "HEAD"])).trim()
  return { root: target, directory: path.join(target, inside), base }
}

/** A project's own ignore rules can sit outside its files. Without them, private files would show up as changes. */
async function copyIgnoreRules(root: string, target: string, git: (argv: string[]) => Promise<string>) {
  // Going on without the rules could show private files to the reviewer, so any doubt stops here.
  const unreadable = (cause?: unknown) => new Error("Couldn't read this project's ignore rules.", { cause })
  const exclude = await runCmd(root, ["git", "rev-parse", "--git-path", "info/exclude"])
  if (exclude.code !== 0) throw unreadable()
  // Git follows a link here, so read what it points to.
  const rules = await fs.readFile(path.resolve(root, exclude.stdout.trim())).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return ""
    throw unreadable(error)
  })
  await fs.writeFile(path.join(target, ".git", "info", "exclude"), rules)
  // Git answers 1 when the setting isn't there.
  const file = await runCmd(root, ["git", "config", "--type=path", "--get", "core.excludesFile"])
  if (file.code > 1) throw unreadable()
  const setting = file.stdout.trim()
  // An empty setting is a real choice: it turns the user's global ignore file off.
  if (file.code === 0) await git(["config", "core.excludesFile", setting && path.resolve(root, setting)])
}

/** Bring the copies' changes into the project. Changes are uncommitted, like a coder working in place. */
export async function landCopies(root: string, copies: readonly ProjectCopy[]): Promise<LandResult> {
  const changed = await Promise.all(copies.map(changedFiles))
  const files = [...new Set(changed.flatMap((list) => [...list]))].sort()
  const merged = await Promise.all(
    files.map(async (file) => {
      const sides = copies.filter((_, index) => changed[index]!.has(file))
      const [base, current, ...results] = await Promise.all([
        readBase(sides[0]!, file),
        readFile(path.join(root, file)),
        ...sides.map((copy) => readFile(path.join(copy.root, file))),
      ])
      const result =
        results.length === 1 || sameFile(results[0], results[1])
          ? { data: results[0], conflict: false }
          : await mergeFile(base, results[0], results[1])
      // Copying the file itself keeps its mode, and keeps a link a link.
      const whole = sides.find((_, index) => sameFile(results[index], result.data))
      return {
        file,
        ...result,
        base,
        current,
        from: whole && path.join(whole.root, file),
        like: path.join(sides[0]!.root, file),
      }
    }),
  )
  // One coder can make a file or link where the other made a folder. Keep the folder, so nothing goes through the link.
  const folders = new Set(merged.flatMap((plan) => (plan.data ? parentFolders(plan.file).map(diskName) : [])))
  const plans = merged.map((plan) =>
    plan.data && folders.has(diskName(plan.file)) ? { ...plan, data: undefined, conflict: true } : plan,
  )
  const outside = await Promise.all(plans.map((plan) => leavesProject(root, plan.file)))
  const blocked = plans.flatMap((plan, index) => {
    const free = sameFile(plan.current, plan.base) || sameFile(plan.current, plan.data)
    return free && !outside[index] ? [] : [plan.file]
  })
  if (blocked.length > 0) return { conflicts: [], blocked }

  // Deleted files go first: a new folder may take the name of a deleted file.
  for (const plan of plans) if (!plan.data) await fs.rm(path.join(root, plan.file), { force: true })
  for (const plan of plans) {
    if (!plan.data) continue
    const target = path.join(root, plan.file)
    if (await leavesProject(root, plan.file)) throw new Error(`${plan.file} is behind a link, so it wasn't written.`)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.rm(target, { force: true })
    if (plan.from) {
      await fs.cp(plan.from, target, { verbatimSymlinks: true })
      continue
    }
    await fs.writeFile(target, plan.data)
    const like = await fs.lstat(plan.like).catch(() => undefined)
    if (like?.isFile()) await fs.chmod(target, like.mode & 0o777)
  }
  return { conflicts: plans.filter((plan) => plan.conflict).map((plan) => plan.file), blocked: [] }
}

async function changedFiles(copy: ProjectCopy): Promise<Set<string>> {
  await runCmd(copy.root, ["git", "add", "-A"])
  const list = await runCmd(copy.root, ["git", "diff", "--cached", "--name-only", "--no-renames", "-z", copy.base])
  if (list.code !== 0) throw new Error(`Couldn't read a coder's changes: ${list.stderr.trim()}`)
  return new Set(list.stdout.split("\0").filter(Boolean))
}

/** Both sides changed the file. Combine them, or keep something usable and call it a conflict. */
async function mergeFile(
  base: Buffer | undefined,
  first: Buffer | undefined,
  second: Buffer | undefined,
): Promise<{ data: Buffer | undefined; conflict: boolean }> {
  if (!first || !second) return { data: first ?? second, conflict: true }
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "baton-merge-"))
  try {
    await Promise.all([
      fs.writeFile(path.join(folder, "first"), first),
      fs.writeFile(path.join(folder, "base"), base ?? ""),
      fs.writeFile(path.join(folder, "second"), second),
    ])
    const labels = ["-L", "coder A", "-L", "before", "-L", "coder B"]
    // Without -p the result replaces the first file, which keeps its bytes intact.
    const merge = await runCmd(folder, ["git", "merge-file", "-q", ...labels, "first", "base", "second"])
    // Git gives the number of conflicts, or 128 and up when it can't merge the file at all, as with images.
    if (merge.code >= 128) return { data: first, conflict: true }
    return { data: await fs.readFile(path.join(folder, "first")), conflict: merge.code !== 0 }
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
}

async function readBase(copy: ProjectCopy, file: string): Promise<Buffer | undefined> {
  const proc = Bun.spawn(["git", "cat-file", "blob", `${copy.base}:${file}`], {
    cwd: copy.root,
    stdout: "pipe",
    stderr: "ignore",
  })
  const [data, code] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited])
  return code === 0 ? Buffer.from(data) : undefined
}

/** A file's bytes, or a link's target, which is also how git stores them. */
async function readFile(file: string): Promise<Buffer | undefined> {
  const info = await fs.lstat(file).catch(() => undefined)
  if (info?.isSymbolicLink()) return Buffer.from(await fs.readlink(file))
  return info?.isFile() ? fs.readFile(file) : undefined
}

function sameFile(a: Buffer | undefined, b: Buffer | undefined): boolean {
  if (!a || !b) return a === b
  return a.equals(b)
}

/** True when a folder on the way to the file is a link to somewhere else. */
async function leavesProject(root: string, file: string): Promise<boolean> {
  const links = await Promise.all(
    parentFolders(file).map(async (folder) => {
      const info = await fs.lstat(path.join(root, folder)).catch(() => undefined)
      return Boolean(info?.isSymbolicLink())
    }),
  )
  return links.includes(true)
}

/** Every folder above a file, such as `a` and `a/b` for `a/b/c.txt`. */
function parentFolders(file: string): string[] {
  const parts = file.split("/").slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"))
}

/** Mac and Windows disks usually treat names that differ only in case as the same file. */
function diskName(file: string): string {
  return process.platform === "linux" ? file : file.normalize("NFC").toLowerCase()
}

function projectKey(root: string): string {
  return createHash("sha256").update(root).digest("hex").slice(0, 16)
}

/** Clear copies left by a Baton that closed while its coders worked. */
async function removeStale(parent: string, key: string): Promise<void> {
  const entries = await fs.readdir(parent)
  await Promise.all(
    entries.map(async (entry) => {
      const pid = new RegExp(`^${key}-(\\d+)$`).exec(entry)?.[1]
      if (pid && (Number(pid) === process.pid || !isAlive(Number(pid)))) await removeCopies(path.join(parent, entry))
    }),
  )
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM"
  }
}

async function sharesBlocks(from: string, to: string): Promise<boolean> {
  if (process.platform !== "darwin") return false
  const [a, b] = await Promise.all([fs.stat(from), fs.stat(to)])
  return a.dev === b.dev
}

async function isLargerThan(folder: string, limit: number): Promise<boolean> {
  const total = { bytes: 0 }
  const walk = async (current: string): Promise<void> => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (total.bytes > limit) return
      if (entry.name === ".git") continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) total.bytes += (await fs.stat(full)).size
    }
  }
  await walk(folder)
  return total.bytes > limit
}
