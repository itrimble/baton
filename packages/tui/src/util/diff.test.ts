import { expect, test } from "bun:test"
import { splitPatchHunks } from "./diff"

const edited = `diff --git a/index.html b/index.html
index 1111111..2222222 100644
--- a/index.html
+++ b/index.html
@@ -1,2 +1,3 @@
 <html>
-<title>a</title>
+<title>b</title>
+<body>`

const added = `diff --git a/smoke.mjs b/smoke.mjs
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/smoke.mjs
@@ -0,0 +1,2 @@
+one
+two
`

test("a patch covering several files is split by file and finishes", () => {
  const hunks = splitPatchHunks(`${edited}\n${added}`)
  expect(hunks.map((hunk) => hunk.header)).toEqual(["index.html", "smoke.mjs"])
  expect(hunks[0]!.patch).not.toContain("smoke.mjs")
  expect(hunks[1]!.patch).toBe(added)
})

test("a file with several hunks keeps its own header and row counts beside another file", () => {
  const two = `${edited}\n@@ -10,2 +11,1 @@ body\n keep\n-gone\n`
  const hunks = splitPatchHunks(two + added)
  expect(hunks.map((hunk) => hunk.rows)).toEqual([3, 2, undefined])
  expect(hunks[1]!.header).toBe("index.html @@ -10,2 +11,1 @@ body")
  expect(hunks[1]!.patch).toStartWith("diff --git a/index.html")
})

test("a line that is not part of a hunk does not stop the split", () => {
  const hunks = splitPatchHunks("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\nstray\n@@ -5 +5 @@\n-c\n+d\n")
  expect(hunks.map((hunk) => hunk.rows)).toEqual([1, 1])
})

test("text inside a changed line cannot pass for a header after another kind of line break", () => {
  for (const br of ["\r", "\u2028", "\u2029"]) {
    const body = `+safe${br}diff --git a/x b/x${br}@@ -1 +1 @@ hidden`
    const patch = `--- /dev/null\n+++ b/x\n@@ -0,0 +1,2 @@\n${body}\n+last\n`
    expect(splitPatchHunks(patch)).toEqual([{ patch }])
    const joined = splitPatchHunks(`diff --git a/x b/x\n${patch}${added}`)
    expect(joined.length).toBe(2)
    expect(joined[0]!.patch).toContain(`${body}\n+last`)
  }
})
