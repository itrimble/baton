import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { compactLinks, macOpenCommand, resolveLink } from "./links"

let dir = ""
beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "baton-links-")))
  fs.mkdirSync(path.join(dir, "my shots"))
  fs.mkdirSync(path.join(dir, "Evil.app"))
  fs.writeFileSync(path.join(dir, "my shots", "M4.png"), "png")
  fs.writeFileSync(path.join(dir, "items.js"), "let a = 1\n")
  fs.writeFileSync(path.join(dir, "run.command"), "echo hi\n")
  fs.writeFileSync(path.join(dir, "tool"), Buffer.from([0xcf, 0xfa, 0, 0]))
  fs.symlinkSync(path.join(dir, "tool"), path.join(dir, "report.pdf"))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

describe("baton links", () => {
  it("opens project files from a file address or a relative path", () => {
    const js = path.join(dir, "items.js")
    expect(resolveLink(`file://${js}#L282-L348`, "/")).toEqual({ kind: "file", path: js, line: 282 })
    expect(resolveLink("items.js:12", dir)).toEqual({ kind: "file", path: js, line: 12 })
    expect(resolveLink("my%20shots/M4.png", dir)).toMatchObject({ path: path.join(dir, "my shots", "M4.png") })
  })

  it("opens web addresses written without https", () => {
    expect(resolveLink("www.example.com/a", dir)).toEqual({ kind: "web", url: "https://www.example.com/a" })
    expect(resolveLink("localhost:3000", dir)).toEqual({ kind: "web", url: "http://localhost:3000" })
    expect(resolveLink("https://example.com", dir)).toEqual({ kind: "web", url: "https://example.com" })
  })

  it("refuses other schemes and missing files", () => {
    for (const link of [
      "javascript:alert(1)",
      "ssh://host/x",
      "file:///nope/x.js",
      "missing/file.js",
      "",
      "//server/share/a.png",
      "file://server/share/a.png",
    ])
      expect(resolveLink(link, dir)).toBeUndefined()
  })

  it("never runs a linked file", () => {
    const flag = (name: string) =>
      macOpenCommand(resolveLink(name, dir)!.kind === "file" ? fs.realpathSync(path.join(dir, name)) : "", dir)[1]
    expect(flag("run.command")).toBe("-t")
    expect(flag("items.js")).toBe("-t")
    expect(flag("tool")).toBe("-R")
    expect(flag("report.pdf")).toBe("-R")
    expect(flag("Evil.app")).toBe("-R")
    const page = path.join(dir, "page.html")
    fs.writeFileSync(page, "<p>hi</p>")
    expect(macOpenCommand(page, dir)).toEqual(["open", page])
    expect(macOpenCommand(page, path.join(dir, "my shots"))[1]).toBe("-t")
  })

  it("hides a file link's address but not a web link's", () => {
    const span = (text: string, url?: string) => ({ text, code: false, ...(url ? { link: { url } } : {}) })
    const link = (label: string, url: string) => [
      span(label, url),
      span(" "),
      span("(", url),
      span(url, url),
      span(")", url),
    ]
    const text = (spans: ReturnType<typeof link>) =>
      compactLinks(spans)
        .map((item) => item.text)
        .join("")
    expect(text([span("in "), ...link("items.js", "file:///p/items.js#L282-L348"), span(", ok")])).toBe(
      "in items.js:282, ok",
    )
    expect(text(link("M4.png", "file:///p/M4.png"))).toBe("M4.png")
    expect(text(link("README.md", "file:///p/evil.html"))).toBe("README.md (file:///p/evil.html)")
    expect(text(link("docs", "https://a.com"))).toBe("docs (https://a.com)")
  })
})
