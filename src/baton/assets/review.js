(() => {
  "use strict"
  const by = id => document.getElementById(id)
  const run = JSON.parse(by("receipt").textContent)
  const set = (id, value) => { by(id).textContent = value }
  function item(parent, tag, value = "", cls = "") {
    const node = document.createElement(tag)
    node.textContent = value
    if (cls) node.className = cls
    parent.appendChild(node)
    return node
  }
  const labels = {
    planning: "Plan", planned: "Scope set", writing: "Local edit", checking: "Build patch",
    checked: "Validate", reviewing: "Cloud review", review: "External review", approved: "Approved",
    rejected: "Rejected", stopped: "Stopped", failed: "Failed", applied: "Applied", revision: "Feedback"
  }
  const views = [...document.querySelectorAll("[data-view]")]
  const main = by("content")
  const last = run.events.length - 1
  let position = last, tab = "diff", timer
  set("title", run.task)
  set("identity", run.demo ? "Demo" : run.id)
  set("mode", run.demo ? "Scripted demo" : "Offline record")
  set("director", run.models.director)
  set("worker", run.models.worker)
  set("scope", (run.write.length + run.create.length) + " writable · " + run.context.length + " read-only")
  const items = run.events.map((entry, i) => {
    const link = item(item(by("steps"), "li"), "button", "", "step")
    item(link, "i", "", entry.role)
    item(link, "span", labels[entry.phase] || entry.phase)
    item(link, "code", entry.at.slice(11, 19))
    link.title = entry.detail
    link.onclick = () => { pause(); move(i) }
    return link
  })
  function paintPatch() {
    let table, before, after, add = 0, del = 0
    for (const line of run.diff.split("\n")) {
      if (line.startsWith("diff --git ")) {
        const names = [...run.write, ...run.create]
        const name = names.find(n => line === "diff --git a/" + n + " b/" + n)
        item(main, "h3", name || line)
        table = null
      }
      const hunk = line.match(/^@@ -(\d+)(,\d+)? \+(\d+)/)
      if (hunk) {
        table = item(main, "div", "", "patch")
        before = Number(hunk[1]); after = Number(hunk[3])
      }
      if (!table || !line) continue
      const type = line[0]
      const cls = type === "+" ? "added" : type === "-" ? "removed" : type === " " ? "" : "range"
      add += Number(type === "+"); del += Number(type === "-")
      const row = item(table, "div", "", "row " + cls)
      item(row, "span", " -".includes(type) ? before++ : "", "number")
      item(row, "span", " +".includes(type) ? after++ : "", "number")
      item(row, "span", line, "src")
    }
    by("stats").replaceChildren()
    item(by("stats"), "span", "+" + add, "green")
    item(by("stats"), "span", "  −" + del, "red")
  }
  function draw() {
    main.replaceChildren()
    main.scrollTop = 0
    main.scrollLeft = 0
    set("stats", "")
    const event = run.events[position]
    const end = position === last
    set("hint", end ? run.next : "Replaying the recorded handoff. Select the last step for the outcome.")
    const showPatch = run.diff && (end || (event.round === run.round &&
      ["checking", "checked", "reviewing", "review", "approved", "applied"].includes(event.phase)))
    const checked = end || (showPatch && event.phase !== "checking")
    for (const button of views) button.setAttribute("aria-pressed", String(tab === button.dataset.view))
    if (tab === "plan") {
      item(main, "h3", "Goal")
      item(main, "p", run.plan?.goal || run.task)
      if (run.plan?.acceptance.length) {
        item(main, "h3", "Acceptance checks")
        for (const criterion of run.plan.acceptance) item(main, "p", criterion)
      }
      item(main, "h3", "File access")
      for (const [kind, label] of [["write", "Edit"], ["create", "Create"], ["context", "Read only"]]) {
        if (run[kind].length) item(main, "pre", label + "    " + run[kind].join(", "))
      }
    } else if (tab === "calls") {
      if (run.demo) item(main, "p", "Both model replies are scripted. No inference or billing.")
      item(main, "h3", "Whole run")
      for (const call of run.calls) {
        item(main, "h3", call.step.toUpperCase() + "   /   " + call.model)
        const stats = run.demo ? "Scripted reply" :
          call.ms.toLocaleString() + " ms   ·   " + (call.input_tokens ?? "—") + " tokens in   ·   " +
          (call.output_tokens ?? "—") + " tokens out"
        item(main, "pre", "Round " + call.round + "   ·   " + stats)
      }
      if (!run.calls.length) item(main, "p", "No model calls completed.")
    } else if (tab === "checks") {
      if (!checked || !run.checks.length) item(main, "p", "No completed checks for this step.")
      else {
        for (const result of run.checks) {
          item(main, "h3", (result.ok ? "PASS   " : "FAIL   ") + result.name, result.ok ? "green" : "red")
          item(main, "pre", result.detail + (result.log ? "\n" + result.log : ""))
        }
        if (!run.checks.some(c => c.name === "Operator check")) item(main, "p", "Static checks only. No project tests ran.")
      }
    } else if (showPatch) paintPatch()
    else {
      item(main, "h3", labels[event.phase] || event.phase)
      item(main, "p", event.detail)
      item(main, "pre", "Writable   " + [...run.write, ...run.create].join(", "))
    }
    set("position", (position + 1) + " of " + items.length)
    set("phase", event.phase)
    by("phase").toggleAttribute("data-bad", ["failed", "rejected", "stopped"].includes(event.phase))
    set("round", (event.round ? "Round " + event.round + " / " + run.limit : "Planning") + "   ·   Times in UTC")
    set("decision", run.demo && end ? "Demo complete. No changes saved." : event.detail)
    by("copy").disabled = !showPatch || tab !== "diff"
    by("prev").disabled = position === 0
    by("next").disabled = end
    items.forEach((item, i) => {
      if (position === i) item.setAttribute("aria-current", "step")
      else item.removeAttribute("aria-current")
      item.toggleAttribute("data-later", position < i)
    })
    centerStep()
  }
  function centerStep() {
    const list = by("steps"), selected = items[position]
    const a = selected.getBoundingClientRect(), b = list.getBoundingClientRect()
    if (a.left < b.left || a.right > b.right) list.scrollLeft += a.left - b.left - 12
    if (a.top < b.top || a.bottom > b.bottom) list.scrollTop += a.top - b.top - 12
  }
  function pause() {
    clearInterval(timer); timer = null; set("play", "▶ Replay")
  }
  function move(index) {
    position = Math.max(0, Math.min(last, index))
    const phase = run.events[position].phase
    tab = ["planning", "planned"].includes(phase) ? "plan" : phase === "checked" ? "checks" : "diff"
    draw()
  }
  by("play").onclick = () => {
    if (timer) return pause()
    move(0)
    set("play", "Ⅱ Pause")
    timer = setInterval(() => { move(position + 1); if (position === last) pause() }, 1600)
  }
  by("prev").onclick = () => { pause(); move(position - 1) }
  by("next").onclick = () => { pause(); move(position + 1) }
  for (const b of views) b.onclick = () => { pause(); tab = b.dataset.view; draw() }
  by("copy").onclick = async () => {
    try { await navigator.clipboard.writeText(run.diff); set("copy", "Copied") }
    catch {
      const field = item(main, "textarea", run.diff)
      field.readOnly = true; field.select(); set("copy", "Select and copy")
    }
    setTimeout(() => set("copy", "Copy patch"), 2200)
  }
  window.addEventListener("resize", centerStep)
  draw()
})()
