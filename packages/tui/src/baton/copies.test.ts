import { afterEach, describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { landCopies, makeCopies, removeCopies } from "./copies"
import { captureWorkingDiff, runCmd } from "./git"

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => fs.rm(folder, { recursive: true, force: true })))
})

async function setup(files: Record<string, string>) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "baton-copies-test-")))
  folders.push(home)
  const root = path.join(home, "project")
  await write(root, files)
  await runCmd(root, ["git", "init", "-q"])
  await runCmd(root, ["git", "add", "-A"])
  await runCmd(root, ["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start"])
  const state = path.join(home, "state")
  return { root, state, open: (cwd = root) => makeCopies(cwd, state, ["a", "b"]) }
}

async function write(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), text)
  }
}

const read = (root: string, file: string) => fs.readFile(path.join(root, file), "utf8").catch(() => undefined)

describe("project copies", () => {
  test("copies unsaved work and ignored files, and leaves the project alone", async () => {
    const { root, open } = await setup({ "a.txt": "one\n", ".gitignore": "node_modules\n" })
    await write(root, { "a.txt": "unsaved\n", "new.txt": "new\n", "node_modules/x/i.js": "x" })
    const before = (await runCmd(root, ["git", "status", "--short"])).stdout
    const { copies, folder } = await open()
    const copy = copies[0]!
    expect(await read(copy.directory, "a.txt")).toBe("unsaved\n")
    expect(await read(copy.directory, "node_modules/x/i.js")).toBe("x")
    await write(copy.directory, { "a.txt": "coder\n" })
    // The coder's changes are measured from the copied files, even when the coder commits.
    await runCmd(copy.root, ["git", "commit", "-qam", "coder"])
    expect((await captureWorkingDiff(copy.directory, copy.base)).stats).toEqual({
      files: 1,
      additions: 1,
      deletions: 1,
    })
    expect(await read(root, "a.txt")).toBe("unsaved\n")
    expect((await runCmd(root, ["git", "status", "--short"])).stdout).toBe(before)
    await removeCopies(folder)
    expect(await fs.stat(folder).catch(() => undefined)).toBeUndefined()
  })

  test("works from a subfolder and refuses a folder without git", async () => {
    const { root, state, open } = await setup({ "packages/app/a.txt": "one\n" })
    const { copies } = await open(path.join(root, "packages/app"))
    expect(await read(copies[1]!.directory, "a.txt")).toBe("one\n")
    await fs.mkdir(path.join(root, "../plain"))
    await expect(makeCopies(path.join(root, "../plain"), state, ["a"])).rejects.toThrow("git project")
  })

  test("lands one copy: edits, new files, deletions, modes and links", async () => {
    const { root, open } = await setup({ "a.txt": "one\n", "gone.txt": "bye\n", "same.txt": "same\n", "run.sh": "x\n" })
    const { copies } = await open()
    const copy = copies[1]!
    await write(copy.root, { "a.txt": "two\n", "src/new.txt": "new\n", "run.sh": "y\n" })
    await fs.chmod(path.join(copy.root, "run.sh"), 0o755)
    await fs.symlink("a.txt", path.join(copy.root, "link"))
    await fs.rm(path.join(copy.root, "gone.txt"))
    await write(root, { "mine.txt": "mine\n", "same.txt": "my edit\n" })
    expect(await landCopies(root, [copy])).toEqual({ conflicts: [], blocked: [] })
    expect(await read(root, "a.txt")).toBe("two\n")
    expect(await read(root, "src/new.txt")).toBe("new\n")
    expect(await read(root, "gone.txt")).toBeUndefined()
    expect((await fs.stat(path.join(root, "run.sh"))).mode & 0o111).not.toBe(0)
    expect(await fs.readlink(path.join(root, "link"))).toBe("a.txt")
    expect(await read(root, "mine.txt")).toBe("mine\n")
    expect(await read(root, "same.txt")).toBe("my edit\n")
  })

  test("writes nothing when the user changed the same file meanwhile", async () => {
    const { root, open } = await setup({ "a.txt": "one\n", "b.txt": "one\n" })
    const { copies } = await open()
    await write(copies[0]!.root, { "a.txt": "coder\n", "b.txt": "coder\n" })
    await write(root, { "a.txt": "mine\n" })
    expect(await landCopies(root, [copies[0]!])).toEqual({ conflicts: [], blocked: ["a.txt"] })
    expect(await read(root, "a.txt")).toBe("mine\n")
    expect(await read(root, "b.txt")).toBe("one\n")
  })

  test("never writes through a link that leaves the project", async () => {
    const { root, open } = await setup({ "a.txt": "one\n" })
    const { copies } = await open()
    await write(copies[0]!.root, { "out/x.txt": "x\n" })
    await fs.mkdir(path.join(root, "../elsewhere"))
    await fs.symlink("../elsewhere", path.join(root, "out"))
    expect((await landCopies(root, [copies[0]!])).blocked).toEqual(["out/x.txt"])
    expect(await fs.readdir(path.join(root, "../elsewhere"))).toEqual([])
  })

  test("never writes through a link that the other coder made", async () => {
    // Mac disks usually ignore case, so `Out` and `out` are the same place there.
    for (const link of process.platform === "darwin" ? ["out", "Out"] : ["out"]) {
      const { root, open } = await setup({ "a.txt": "one\n" })
      const { copies } = await open()
      const elsewhere = path.join(root, "../elsewhere")
      await fs.mkdir(elsewhere)
      await fs.symlink(elsewhere, path.join(copies[0]!.root, link))
      await write(copies[1]!.root, { "out/x.txt": "x\n" })
      expect(await landCopies(root, copies)).toEqual({ conflicts: [link], blocked: [] })
      expect(await fs.readdir(elsewhere)).toEqual([])
      expect((await fs.lstat(path.join(root, "out"))).isDirectory()).toBe(true)
      expect(await read(root, "out/x.txt")).toBe("x\n")
    }
  })

  test("keeps files out of the diff that only this checkout ignores", async () => {
    const { root, open } = await setup({ "a.txt": "one\n" })
    await write(root, { ".git/info/exclude": "private.txt\n", ".git/my-ignores": "local.txt\n" })
    await runCmd(root, ["git", "config", "core.excludesFile", ".git/my-ignores"])
    await write(root, { "private.txt": "secret\n", "local.txt": "secret\n" })
    const { copies } = await open()
    const copy = copies[0]!
    await write(copy.root, { "a.txt": "two\n", "private.txt": "changed\n", "local.txt": "changed\n" })
    const { diff, stats } = await captureWorkingDiff(copy.directory, copy.base)
    expect(stats.files).toBe(1)
    expect(diff).not.toMatch(/private|local|secret/)
    await landCopies(root, [copy])
    expect(await read(root, "a.txt")).toBe("two\n")
    expect(await read(root, "private.txt")).toBe("secret\n")
    expect(await read(root, "local.txt")).toBe("secret\n")
  })

  test("follows a linked ignore file, and stops when the rules can't be read", async () => {
    const { root, open } = await setup({ "a.txt": "one\n" })
    const exclude = path.join(root, ".git/info/exclude")
    await write(root, { "../rules": "private.txt\n", "private.txt": "secret\n" })
    await fs.rm(exclude, { force: true })
    await fs.symlink(path.join(root, "../rules"), exclude)
    const { copies } = await open()
    await write(copies[0]!.root, { "private.txt": "changed\n" })
    expect((await captureWorkingDiff(copies[0]!.directory, copies[0]!.base)).stats.files).toBe(0)

    await fs.rm(exclude)
    await fs.mkdir(exclude)
    await expect(open()).rejects.toThrow("ignore rules")
    await fs.rmdir(exclude)
    await open()
  })

  test("combines two copies and names the files that clash", async () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index}`)
    const edit = (at: number, text: string) => lines.map((line, index) => (index === at ? text : line)).join("\n")
    const { root, open } = await setup({ "both.txt": lines.join("\n"), "clash.txt": "one\n", "kept.txt": "one\n" })
    const { copies } = await open()
    const [a, b] = [copies[0]!, copies[1]!]
    await write(a.root, { "both.txt": edit(1, "from A"), "clash.txt": "A\n", "only-a.txt": "a\n", "kept.txt": "A\n" })
    await write(b.root, { "both.txt": edit(18, "from B"), "clash.txt": "B\n", "only-b.txt": "b\n" })
    await fs.rm(path.join(b.root, "kept.txt"))
    const result = await landCopies(root, [a, b])
    expect(result).toEqual({ conflicts: ["clash.txt", "kept.txt"], blocked: [] })
    const both = await read(root, "both.txt")
    expect(both).toContain("from A")
    expect(both).toContain("from B")
    expect(await read(root, "clash.txt")).toContain("<<<<<<< coder A")
    expect(await read(root, "kept.txt")).toBe("A\n")
    expect(await read(root, "only-a.txt")).toBe("a\n")
    expect(await read(root, "only-b.txt")).toBe("b\n")
  })
})
