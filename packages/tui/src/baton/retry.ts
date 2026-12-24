const SECOND = 1000
const WAITS = [30 * SECOND, 120 * SECOND, 300 * SECOND, 600 * SECOND, 1200 * SECOND]

export type RetryNotice = { attempt: number; of: number; waitMs: number; error: string }

/** Try again after an outage, waiting longer each time. Throws the last error once every wait is used. */
export async function withRetry<T>(
  work: () => Promise<T>,
  options: {
    signal: AbortSignal
    onWait: (notice: RetryNotice | undefined) => void
    waits?: readonly number[]
  },
): Promise<T> {
  const waits = options.waits ?? WAITS
  for (const [index, waitMs] of waits.entries()) {
    const result = await work().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    if (result.ok) return result.value
    if (options.signal.aborted) throw result.error
    const error = result.error instanceof Error ? result.error.message : String(result.error)
    // Waiting doesn't install a missing program.
    if (/not installed/i.test(error)) throw result.error
    options.onWait({ attempt: index + 1, of: waits.length, waitMs, error })
    await sleep(waitMs, options.signal)
    options.onWait(undefined)
    if (options.signal.aborted) throw result.error
  }
  return work()
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener("abort", finish, { once: true })
  })
}
