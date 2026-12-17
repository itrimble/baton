import path from "node:path"
import type { ModelSelection } from "./types"

export const MCODE_MODEL: ModelSelection = {
  providerID: "cli",
  modelID: "mcode",
}

export function isMcodeModel(model: ModelSelection | null | undefined): boolean {
  return model?.providerID === MCODE_MODEL.providerID && model?.modelID === MCODE_MODEL.modelID
}

export function resolveMcodeBinary(): string {
  const onPath = Bun.which("mcode")
  if (onPath) return onPath
  const home = process.env.HOME ?? ""
  return path.join(home, ".minimax-code", "bin", "mcode")
}

export async function runMcodeExec(input: {
  cwd: string
  prompt: string
  role?: "orchestrator" | "coder"
  signal?: AbortSignal
  onChunk?: (accumulatedText: string) => void
}): Promise<string> {
  const binary = resolveMcodeBinary()
  const systemAppend =
    input.role === "coder"
      ? "You are the Local Coder (Editor & Tools) inside Baton. Apply the requested changes directly to files in the workspace and report concisely what you modified and verified."
      : "You are the read-only Cloud Orchestrator (Architect & Reviewer) inside Baton. Never edit, write, create, or delete files. Inspect files read-only only if needed, then return the exact requested plan or verdict block in your final message."

  const proc = Bun.spawn(
    [
      binary,
      "exec",
      "--cwd",
      input.cwd,
      "--mode",
      "standard",
      "--prompt-mode",
      "coding",
      "--no-ptc",
      "--permission",
      "smart",
      "--max-steps",
      "20",
      "--timeout",
      "180s",
      "--output-format",
      "stream-json",
      "--append-system-prompt",
      systemAppend,
      "--input",
      "-",
    ],
    {
      cwd: input.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  )

  const onAbort = () => {
    try {
      proc.kill()
    } catch {
      // Process may already have exited.
    }
  }
  input.signal?.addEventListener("abort", onAbort, { once: true })

  try {
    proc.stdin.write(input.prompt)
    await proc.stdin.end()

    const decoder = new TextDecoder()
    let buffer = ""
    let finalOutput = ""
    let streamedMessage = ""
    const statusLines: string[] = []
    let errorMessage = ""

    const emitPreview = () => {
      const body = finalOutput || streamedMessage
      const prefix = statusLines.length > 0 ? statusLines.join("\n") + (body ? "\n\n" : "") : ""
      const combined = (prefix + body).trim()
      if (combined) input.onChunk?.(combined)
    }

    const handleLine = (line: string) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let evt: Record<string, unknown>
      try {
        evt = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        return
      }
      const type = typeof evt.type === "string" ? evt.type : ""
      if ((type === "item.started" || type === "item.updated" || type === "item.completed") && evt.item && typeof evt.item === "object") {
        const item = evt.item as Record<string, unknown>
        if (item.type === "agent_message") {
          if (typeof item.content === "string") {
            streamedMessage = item.content
            emitPreview()
          } else if (typeof item.contentDelta === "string") {
            streamedMessage += item.contentDelta
            emitPreview()
          }
        } else if (item.type === "tool_call" && item.toolCall && typeof item.toolCall === "object") {
          const tc = item.toolCall as Record<string, unknown>
          if (type === "item.updated" && tc.status === 1 && typeof tc.name === "string") {
            const label = `[tool] ${tc.name}`
            if (statusLines[statusLines.length - 1] !== label) {
              statusLines.push(label)
              emitPreview()
            }
          }
        }
      } else if (type === "exec.completed" && evt.result && typeof evt.result === "object") {
        const res = evt.result as Record<string, unknown>
        if (typeof res.output === "string" && res.output.trim()) {
          finalOutput = res.output.trim()
          emitPreview()
        }
        if (res.status === "failed" && typeof res.error === "string") {
          errorMessage = res.error
        }
      } else if (type === "exec.failed" && typeof evt.error === "string") {
        errorMessage = evt.error
      }
    }

    const readStdout = (async () => {
      const reader = proc.stdout.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let nl = buffer.indexOf("\n")
        while (nl >= 0) {
          handleLine(buffer.slice(0, nl))
          buffer = buffer.slice(nl + 1)
          nl = buffer.indexOf("\n")
        }
      }
      buffer += decoder.decode()
      if (buffer.trim()) handleLine(buffer)
    })()

    const stderrPromise = new Response(proc.stderr).text()
    const [exitCode, stderr] = await Promise.all([proc.exited, stderrPromise, readStdout]).then(
      ([code, err]) => [code, err] as const,
    )

    if (input.signal?.aborted) {
      throw new Error("Aborted")
    }

    const result = (finalOutput || streamedMessage).trim()
    if (!result || (exitCode !== 0 && !finalOutput)) {
      const detail = errorMessage || stderr.trim().slice(0, 400) || `exit code ${exitCode}`
      throw new Error(`mcode exec failed: ${detail}`)
    }
    return result
  } finally {
    input.signal?.removeEventListener("abort", onAbort)
  }
}
