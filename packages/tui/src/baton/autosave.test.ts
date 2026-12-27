import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import {
  describeSave,
  markFiles,
  MIXED,
  saveApprovedWork,
  setAsideWork,
  trackChanges,
  type FileMarks,
} from "./autosave"
import { captureWorkingDiff } from "./git"

let repo = ""
const message = { subject: "Add menu", body: "Goal: menu" }

function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: repo })
  return result.stdout.toString().trim()
}
function write(file: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
  fs.writeFileSync(path.join(repo, file), text)
}
async function work(owned: FileMarks, change: () => void) {
  const before = (await markFiles(repo))!
  change()
  return trackChanges(owned, before, (await markFiles(repo))!)
}

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "baton-save-")))
  git("init", "-q", "-b", "main")
  git("config", "user.name", "T")
  git("config", "user.email", "t@example.invalid")
  git("config", "commit.gpgsign", "false")
  write("app.js", "1\n")
  write("old.js", "1\n")
  write("mine.js", "1\n")
  git("add", "-A")
  git("commit", "-qm", "init")
})
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }))

describe("baton autosave", () => {
  it("commits edits, new files and deletions, and leaves the user's own work alone", async () => {
    write("mine.js", "my edit\n")
    git("add", "mine.js")
    write("notes [1].txt", "mine\n")
    const owned = await work({}, () => {
      write("app.js", "2\n")
      write("new dir/a [1].js", "new\n")
      fs.rmSync(path.join(repo, "old.js"))
    })
    const result = await saveApprovedWork(repo, owned, message)
    expect(result).toMatchObject({ files: 3, skipped: [] })
    expect(git("show", "--name-status", "--format=%s", "HEAD").split("\n").filter(Boolean)).toEqual([
      "Add menu",
      "M\tapp.js",
      "A\tnew dir/a [1].js",
      "D\told.js",
    ])
    expect(git("status", "--porcelain").split("\n")).toEqual(["M  mine.js", '?? "notes [1].txt"'])
  })

  it("does not commit a file that also holds the user's edits", async () => {
    write("app.js", "my edit\n")
    const owned = await work({}, () => write("app.js", "my edit\nbaton\n"))
    expect(owned).toEqual({ "app.js": MIXED })
    expect(describeSave(await saveApprovedWork(repo, owned, message))).toBe(
      "Not committed: app.js changed outside this run. /keep commits it anyway.",
    )
    const clean = await work({}, () => write("old.js", "2\n"))
    write("old.js", "2\nmine\n")
    expect(await saveApprovedWork(repo, clean, message)).toHaveProperty("reason")
    expect(git("rev-list", "--count", "HEAD")).toBe("1")
    expect(await saveApprovedWork(repo, clean, message, { includeMixed: true })).toMatchObject({ files: 1 })
  })

  it("keeps work from an unapproved run and saves it once a later run is approved", async () => {
    const first = await work({}, () => write("app.js", "2\n"))
    const second = await work(first, () => write("old.js", "2\n"))
    expect(await saveApprovedWork(repo, await work(second, () => write("app.js", "3\n")), message)).toMatchObject({
      files: 2,
    })
  })

  it("leaves out files that may hold secrets", async () => {
    const owned = await work({}, () => {
      write(".env", "KEY=1\n")
      write(".env.example", "KEY=\n")
    })
    expect(await saveApprovedWork(repo, owned, message)).toMatchObject({ files: 1, skipped: [".env"] })
    expect(git("show", "--name-only", "--format=", "HEAD")).toBe(".env.example")
  })

  it("keeps the contents of secret files away from the reviewer", async () => {
    write(".env", "TOKEN=old\n")
    git("add", "-f", ".env")
    git("commit", "-qm", "env")
    write(".env", "TOKEN=hunter2\n")
    write("certs/site.key", "hunter3\n")
    write("app.js", "2\n")
    const { diff } = await captureWorkingDiff(repo)
    expect(diff).not.toMatch(/hunter|TOKEN/)
    expect(diff).toContain("b/.env")
    expect(diff).toContain("b/certs/site.key")
    expect(diff).toContain("+2")
  })

  it("withholds secrets whatever the git settings, and when the file is renamed", async () => {
    write(".env", "TOKEN=hunter2\nA=1\nB=2\nC=3\nD=4\n")
    git("add", "-f", ".env")
    git("commit", "-qm", "env")
    for (const setting of ["diff.noprefix", "diff.mnemonicPrefix"]) {
      git("config", setting, "true")
      write(".env", "TOKEN=hunter3\nA=1\nB=2\nC=3\nD=4\n")
      write("new.js", "1\n")
      expect((await captureWorkingDiff(repo)).diff).not.toContain("hunter")
      git("config", "--unset", setting)
    }
    git("checkout", "-q", ".env")
    git("config", "diff.renames", "true")
    git("mv", ".env", "settings.txt")
    write("settings.txt", "TOKEN=\nA=1\nB=2\nC=3\nD=4\n")
    expect((await captureWorkingDiff(repo)).diff).not.toContain("hunter")
  })

  it("restores the index when a hook refuses the commit", async () => {
    write(".git/hooks/pre-commit", "#!/bin/sh\necho nope >&2\nexit 1\n")
    fs.chmodSync(path.join(repo, ".git/hooks/pre-commit"), 0o755)
    const owned = await work({}, () => write("new.js", "1\n"))
    expect(describeSave(await saveApprovedWork(repo, owned, message))).toContain("nope")
    expect(git("status", "--porcelain")).toBe("?? new.js")
  })

  it("shows the reviewer every new file, including those in new folders", async () => {
    for (let index = 0; index < 20; index += 1) write(`fresh/f${index}.js`, `${index}\n`)
    const captured = await captureWorkingDiff(repo)
    expect(captured.stats).toEqual({ files: 20, additions: 20, deletions: 0 })
    expect(git("diff", "--cached", "--name-only")).toBe("")
  })
})

describe("setting work aside", () => {
  it("keeps a copy, puts Baton's files back, and leaves the user's own work alone", async () => {
    write("mine.js", "my edit\n")
    git("add", "mine.js")
    write("notes [1].txt", "mine\n")
    const owned = await work({}, () => {
      write("app.js", "bad\n")
      write("new/a [1].js", "bad\n")
      fs.rmSync(path.join(repo, "old.js"))
      git("add", "new")
    })
    const result = await setAsideWork(repo, owned, "Extra 1 Better light")
    if (!("ref" in result)) throw new Error(JSON.stringify(result))
    expect(result.files).toBe(3)
    expect(git("status", "--porcelain").split("\n")).toEqual(["M  mine.js", '?? "notes [1].txt"'])
    expect(fs.readFileSync(path.join(repo, "app.js"), "utf8")).toBe("1\n")
    expect(git("show", "--name-status", "--format=%s", result.ref).split("\n").filter(Boolean)).toEqual([
      "Set aside: Extra 1 Better light",
      "M\tapp.js",
      "A\tnew/a [1].js",
      "D\told.js",
    ])
    expect(git("log", "--format=%s")).toBe("init")
  })

  it("touches nothing when a file also holds the user's edits, or may hold secrets", async () => {
    const mixed = await work({}, () => write("app.js", "bad\n"))
    write("app.js", "bad and mine\n")
    expect(await setAsideWork(repo, mixed, "x")).toEqual({ reason: "app.js changed outside this run" })
    expect(fs.readFileSync(path.join(repo, "app.js"), "utf8")).toBe("bad and mine\n")
    git("checkout", "-q", "app.js")
    const secret = await work({}, () => write(".env", "KEY=1\n"))
    expect(await setAsideWork(repo, secret, "x")).toMatchObject({ reason: expect.stringContaining("may hold secrets") })
    expect(fs.existsSync(path.join(repo, ".env"))).toBe(true)
  })
})
