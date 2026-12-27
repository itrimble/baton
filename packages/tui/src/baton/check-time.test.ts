import { expect, test } from "bun:test"
import { DEFAULT_TEST_TIMEOUT_MS, runTestCommand } from "./git"

test("gives a slow check time to finish, and still stops one that hangs", async () => {
  expect(DEFAULT_TEST_TIMEOUT_MS).toBeGreaterThanOrEqual(15 * 60_000)
  const hung = await runTestCommand(process.cwd(), "exec sleep 20", undefined, 200)
  expect(hung.status).toBe("failed")
  expect(hung.output).toContain("Timed out")
})
