import fs from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"
import type { MarkdownInlineSpan } from "@opentui/core"
import { openPath, openUrl } from "@opencode/util/open"

export type LinkTarget = { kind: "web"; url: string } | { kind: "file"; path: string; line?: number }

/** Types a viewer shows. Anything else opens as text or is only revealed, because links come from model output. */
const VIEWABLE =
  /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|ico|avif|svg|pdf|html?|mov|mp4|m4v|webm|mp3|m4a|wav|aiff)$/i

/**
 * Hide the address after a file link's label, and keep the line number, such as `items.js:282`. The renderer draws
 * `[label](address)` as separate pieces: label, space, "(", address, ")". Web addresses stay visible, so you can see
 * where a link goes.
 */
export function compactLinks(spans: MarkdownInlineSpan[]): MarkdownInlineSpan[] {
  const starts = spans.flatMap((span, index) => {
    const url = spans[index + 2]?.link?.url
    const hidden =
      url?.startsWith("file:") &&
      span.text === " " &&
      spans[index - 1]?.link?.url === url &&
      spans[index + 1]?.text === "(" &&
      spans[index + 2]?.text === url &&
      spans[index + 3]?.text === ")"
    return hidden ? [index] : []
  })
  return spans.flatMap((span, index) => {
    if (starts.includes(index)) {
      const label = spans[index - 1]!
      const line = lineNumber(label.link!.url)
      return line ? [{ ...label, text: `:${line}` }] : []
    }
    return starts.some((start) => index > start && index <= start + 3) ? [] : [span]
  })
}

/** Work out what a clicked link means: a web address with or without https, or a file in the project. */
export function resolveLink(link: string, directory: string): LinkTarget | undefined {
  if (/^https?:\/\//i.test(link)) return URL.canParse(link) ? { kind: "web", url: link } : undefined
  const file = localPath(link, directory)
  if (file) return { kind: "file", path: file, line: lineNumber(link) }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/i.test(link)) return { kind: "web", url: `http://${link}` }
  if (/^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#]|$)/i.test(link)) return { kind: "web", url: `https://${link}` }
  return undefined
}

export async function openLink(link: string, directory: string): Promise<void> {
  const target = resolveLink(link, directory)
  if (!target) throw new Error(`Can't find this file or address: ${link}`)
  if (target.kind === "web") {
    await openUrl(target.url)
    return
  }
  const opener = process.env.BATON_FILE_OPENER
  const command = opener
    ? [opener, target.path, ...(target.line ? [String(target.line)] : [])]
    : macOpenCommand(target.path)
  if (!opener && process.platform !== "darwin") {
    await openPath(VIEWABLE.test(target.path) ? target.path : path.dirname(target.path))
    return
  }
  const code = await Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited
  if (code !== 0) throw new Error(`Couldn't open ${target.path}`)
}

/** `open -t` only ever shows text, and `open -R` only reveals the file in Finder, so neither can run it. */
export function macOpenCommand(file: string): string[] {
  if (fs.statSync(file).isDirectory()) return path.extname(file) ? ["open", "-R", file] : ["open", file]
  if (VIEWABLE.test(file)) return ["open", file]
  return ["open", isText(file) ? "-t" : "-R", file]
}

function localPath(link: string, directory: string): string | undefined {
  const bare = link.replace(/#.*$/, "").replace(/(:\d+)+$/, "")
  try {
    const file = /^file:/i.test(bare)
      ? fileURLToPath(bare)
      : path.resolve(directory, decodeURIComponent(bare).replace(/^~(?=\/)/, os.homedir()))
    // Follow links, so a file named notes.pdf that points at a program is judged as the program.
    return bare ? fs.realpathSync(file) : undefined
  } catch {
    return undefined
  }
}

function lineNumber(link: string): number | undefined {
  const line = /(?:#L|:)(\d+)(?:[-:].*)?$/.exec(link)?.[1]
  return line ? Number(line) : undefined
}

function isText(file: string): boolean {
  const handle = fs.openSync(file, "r")
  try {
    const buffer = Buffer.alloc(8_000)
    return !buffer.subarray(0, fs.readSync(handle, buffer)).includes(0)
  } finally {
    fs.closeSync(handle)
  }
}
