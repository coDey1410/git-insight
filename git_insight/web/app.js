/* git-insight front-end: loads /api/all and renders each tab. */
(function () {
  "use strict";
  const { esc, fmt, short, bytes, date, dateTime, ago, avatar, tipAttr, MONTHS, WEEKDAYS } = window.UI;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  let D = null;               // last /api/all payload
  let fp = null;              // repo fingerprint
  let activeTab = "overview";
  const stale = new Set();    // tabs that need re-rendering when shown

  /* ------------------------------------------------------------ theme */
  const savedTheme = localStorage.getItem("gi-theme");
  document.documentElement.dataset.theme = savedTheme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  $("#theme").onclick = () => {
    const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t; localStorage.setItem("gi-theme", t);
  };

  /* ------------------------------------------------------------- tabs */
  function showTab(name) {
    activeTab = name;
    $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    $$(".panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + name));
    location.hash = name;
    window.scrollTo(0, 0);
    if (D && stale.has(name)) { stale.delete(name); RENDER[name](); }
  }
  $$(".tab").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-goto]"); if (a) { e.preventDefault(); showTab(a.dataset.goto); }
    const c = e.target.closest("[data-commit]"); if (c) { e.preventDefault(); openCommit(c.dataset.commit); }
  });

  /* ------------------------------------------------------------- data */
  async function api(path) {
    const r = await fetch("/api/" + path);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  }
  function showError(msg) { const e = $("#error"); e.textContent = msg; e.classList.toggle("hidden", !msg); }

  async function load() {
    try {
      D = await api("all"); fp = D.fp; showError("");
      ["overview", "graph", "branches", "stats"].forEach((t) => stale.add(t));
      renderHeader();
      stale.delete(activeTab); RENDER[activeTab]();
    } catch (e) { showError("Could not load repository data: " + e.message); }
  }
  async function poll() {
    if (!$("#live").checked || document.hidden) return;
    try {
      const f = await api("fingerprint");
      if (f.fp !== fp) return load();
      const st = await api("status");
      if (JSON.stringify(st) !== JSON.stringify(D.status)) {
        D.status = st; renderHeader();
        if (activeTab === "overview") renderOverview(); else stale.add("overview");
      }
    } catch (e) { showError("Lost connection to git-insight server (" + e.message + ")"); }
  }
  setInterval(poll, 3000);
  $("#refresh").onclick = load;

  /* ----------------------------------------------------------- header */
  function renderHeader() {
    const s = D.summary, st = D.status;
    $("#repo-name").textContent = s.name;
    document.title = s.name + " · git-insight";
    const h = $("#repo-head");
    h.innerHTML = s.head.branch ? "⎇ " + esc(s.head.branch) : s.head.sha ? "detached " + s.head.sha.slice(0, 7) : "no commits";
    h.className = "pill " + (st.clean ? "ok" : "warn");
  }

  const stat = (k, v, s, tip) => `<div class="stat" ${tip ? tipAttr(tip) : ""}><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="s">${s || "&nbsp;"}</div></div>`;

  /* --------------------------------------------------------- overview */
  function renderOverview() {
    const s = D.summary, st = D.status, t = D.stats.totals, br = D.branches;
    const locals = br.items.filter((b) => !b.remote);
    const cur = locals.find((b) => b.current);
    $("#ov-cards").innerHTML = [
      stat("Current branch", esc(s.head.branch || "detached"), cur && cur.upstream ? `tracks ${esc(cur.upstream)}` : "no upstream"),
      stat("HEAD", `<span class="mono">${s.head.sha ? s.head.sha.slice(0, 7) : "—"}</span>`, D.graph.find((c) => c.hash === s.head.sha) ? esc(ago(D.graph.find((c) => c.hash === s.head.sha).time)) : ""),
      stat("Upstream", st.upstream ? `↑${st.ahead} ↓${st.behind}` : "—", st.upstream ? (st.ahead || st.behind ? "out of sync" : "in sync") : "not tracking"),
      stat("Commits", fmt(t.commits), `${fmt(t.merges)} merges${s.truncated ? " · capped" : ""}`),
      stat("Contributors", fmt(t.contributors), D.stats.contributors[0] ? "top: " + esc(D.stats.contributors[0].name) : ""),
      stat("Branches", fmt(t.localBranches), `${fmt(t.remoteBranches)} remote · ${t.mergedBranches} merged`),
      stat("Worktrees", fmt(t.worktrees), `${D.worktrees.filter((w) => w.changes).length} with changes`),
      stat("Tags", fmt(t.tags), D.tags[0] ? "latest " + esc(D.tags[0].name) : ""),
      stat("Stashes", fmt(t.stashes), D.stashes[0] ? esc(ago(D.stashes[0].time)) : ""),
      stat("Repo age", t.ageDays ? fmt(t.ageDays) + " d" : "—", t.firstCommit ? "since " + date(t.firstCommit) : ""),
      stat("Tracked files", fmt(t.files), bytes(t.workingTreeBytes)),
      stat(".git size", bytes(D.stats.size.bytes), fmt(D.stats.size.objects) + " objects"),
    ].join("");

    // status
    const badge = $("#st-badge");
    const nChanges = st.staged.length + st.unstaged.length + st.untracked.length + st.conflicted.length;
    badge.textContent = st.conflicted.length ? "conflicts" : st.clean ? "clean" : nChanges + " changes";
    badge.className = "pill " + (st.conflicted.length ? "bad" : st.clean ? "ok" : "warn");
    const group = (title, items, cls) => !items.length ? "" :
      `<div class="st-group"><h3><span class="pill ${cls}">${items.length}</span>${title}</h3>` +
      items.slice(0, 60).map((f) => `<div class="st-file"><span class="code ${esc(f.code[0] === "?" ? "U" : f.code[0])}">${esc(f.code[0] === "?" ? "U" : f.code[0])}</span><span class="mono">${esc(f.path)}</span>${f.from ? `<span class="muted">← ${esc(f.from)}</span>` : ""}</div>`).join("") +
      (items.length > 60 ? `<div class="muted">…and ${items.length - 60} more</div>` : "") + `</div>`;
    $("#ov-status").innerHTML = st.clean
      ? `<div class="clean"><svg width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 12l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>Working tree clean — nothing to commit.</div>`
      : group("Conflicts", st.conflicted, "bad") + group("Staged (ready to commit)", st.staged, "ok") +
        group("Changed, not staged", st.unstaged, "warn") + group("Untracked", st.untracked, "");

    // recent commits
    const recent = D.graph.slice().sort((a, b) => b.time - a.time).slice(0, 10);
    $("#ov-recent").innerHTML = recent.length ? recent.map((c) => `<div class="rc" data-commit="${c.hash}">
      ${avatar(c.author, c.email)}
      <div style="min-width:0"><div class="sub">${esc(c.subject)}</div><div class="meta">${esc(c.author)} · <span class="mono">${c.hash.slice(0, 7)}</span> · <span class="add">+${fmt(c.added)}</span> <span class="del">−${fmt(c.removed)}</span></div></div>
      <div class="meta">${esc(ago(c.time))}</div></div>`).join("") : `<div class="empty">No commits yet.</div>`;

    // mini branch map
    if (!miniNet) miniNet = new NetGraph(document.querySelector("#ov-mini").appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg")), { interactive: false });
    miniNet.setData(D.branches, D.worktrees, { remotes: false, worktrees: true, merged: true });

    Charts.calendar($("#ov-calendar"), D.stats.byDay, 26);
    const facts = [
      ["Active days", fmt(t.activeDays)], ["Longest streak", t.longestStreak + " days"],
      ["Current streak", t.currentStreak + " days"], ["Commits / active day", t.avgCommitsPerActiveDay],
      ["Busiest day", t.busiestDay ? `${t.busiestDay.date} (${t.busiestDay.commits})` : "—"],
      ["Last commit", t.lastCommit ? ago(t.lastCommit) : "—"],
    ];
    $("#ov-facts").innerHTML = facts.map(([k, v]) => `<div><span class="muted">${k}</span><b>${esc(v)}</b></div>`).join("");
  }
  let miniNet = null;

  /* ----------------------------------------------------- commit graph */
  const cg = new CommitGraph({ scroll: $("#g-scroll"), svg: $("#g-svg"), onSelect: (h) => openCommit(h, true) });
  $("#g-zoom-in").onclick = () => cg.setZoom(cg.zoom * 1.15);
  $("#g-zoom-out").onclick = () => cg.setZoom(cg.zoom / 1.15);
  $("#g-head").onclick = () => D && D.summary.head.sha && cg.select(D.summary.head.sha);
  ["#g-search", "#g-branch", "#g-author"].forEach((s) => $(s).addEventListener("input", applyFilter));

  function renderGraph() {
    const keepB = $("#g-branch").value, keepA = $("#g-author").value;
    const branchOpts = D.branches.items.map((b) => `<option value="${esc(b.sha)}|${esc(b.name)}">${b.remote ? "☁ " : "⎇ "}${esc(b.name)}</option>`).join("");
    $("#g-branch").innerHTML = `<option value="">All branches</option>` + branchOpts +
      D.tags.map((t) => `<option value="${esc(t.commit)}|tag:${esc(t.name)}">🏷 ${esc(t.name)}</option>`).join("");
    $("#g-author").innerHTML = `<option value="">All authors</option>` +
      D.stats.contributors.map((p) => `<option value="${esc(p.email)}">${esc(p.name)} (${p.commits})</option>`).join("");
    $("#g-branch").value = keepB; $("#g-author").value = keepA;
    const defB = D.branches.items.find((b) => b.default);
    cg.setData(D.graph, defB ? defB.sha : D.summary.head.sha);
    applyFilter();
    $("#g-count").textContent = `${fmt(D.graph.length)} commits${D.summary.truncated ? " (newest " + fmt(D.summary.maxCommits) + ")" : ""}`;
  }

  function applyFilter() {
    if (!D) return;
    const q = $("#g-search").value.trim().toLowerCase(), br = $("#g-branch").value, au = $("#g-author").value;
    if (!q && !br && !au) return cg.setFilter(null);
    let reach = null;
    if (br) {
      const tip = br.split("|")[0], idx = new Map(D.graph.map((c) => [c.hash, c]));
      reach = new Set(); const stack = [tip];
      while (stack.length) { const h = stack.pop(); if (reach.has(h) || !idx.has(h)) continue; reach.add(h); stack.push(...idx.get(h).parents); }
    }
    const m = new Set();
    for (const c of D.graph) {
      if (reach && !reach.has(c.hash)) continue;
      if (au && c.email !== au) continue;
      if (q && !(c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q))) continue;
      m.add(c.hash);
    }
    cg.setFilter(m);
    $("#g-count").textContent = `${fmt(m.size)} of ${fmt(D.graph.length)} commits match`;
  }

  async function openCommit(hash, fromGraph) {
    if (!fromGraph) { showTab("graph"); if (cg.select(hash)) return; }
    const p = $("#g-detail"); p.classList.remove("hidden");
    p.innerHTML = `<div class="muted">Loading ${esc(hash.slice(0, 7))}…</div>`;
    try {
      const c = await api("commit/" + hash);
      const maxF = Math.max(1, ...c.files.map((f) => f.added + f.removed));
      const [title, ...rest] = c.message.split("\n");
      p.innerHTML = `<button class="close" title="Close">×</button>
        <h3>${esc(title)}</h3>
        ${c.refs.map((r) => `<span class="pill ${r.type === "tag" ? "warn" : r.type === "head" ? "info" : ""}">${esc(r.name)}</span>`).join(" ")}
        ${rest.join("\n").trim() ? `<div class="body">${esc(rest.join("\n").trim())}</div>` : ""}
        <div class="kv">
          <div>Commit</div><div class="mono">${esc(c.hash)}</div>
          <div>Author</div><div>${avatar(c.author, c.email)} ${esc(c.author)} <span class="muted">&lt;${esc(c.email)}&gt;</span></div>
          <div>Date</div><div>${esc(dateTime(c.time))} <span class="muted">(${esc(ago(c.time))})</span></div>
          ${c.committer !== c.author ? `<div>Committer</div><div>${esc(c.committer)}</div>` : ""}
          <div>Parents</div><div>${c.parents.map((x) => `<a href="#" class="mono" data-commit="${x}">${x.slice(0, 7)}</a>`).join(" ") || "root commit"}</div>
          <div>Changes</div><div><span class="add">+${fmt(c.added)}</span> <span class="del">−${fmt(c.removed)}</span> in ${c.files.length} files</div>
          <div>On branches</div><div>${c.branches.slice(0, 12).map((b) => `<span class="pill">${esc(b)}</span>`).join(" ") || "—"}</div>
        </div>
        <div class="files">${c.files.map((f) => `<div class="f"><span class="code ${esc(f.status)}">${esc(f.status)}</span>
          <span class="p mono" title="${esc(f.path)}">${esc(f.path)}</span>
          <span class="mono">${f.binary ? "bin" : `<span class="add">+${f.added}</span> <span class="del">−${f.removed}</span>`}
          <span class="bar-ad"><i style="width:${(f.added / maxF) * 100}%;background:var(--ok)"></i><i style="width:${(f.removed / maxF) * 100}%;background:var(--bad)"></i></span></span></div>`).join("")}</div>`;
      p.querySelector(".close").onclick = () => p.classList.add("hidden");
    } catch (e) { p.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
  }

  /* ------------------------------------------------- branches & worktrees */
  const net = new NetGraph($("#b-svg"), { onSelect: showNode });
  const netOpts = () => ({ remotes: $("#b-remotes").checked, worktrees: $("#b-worktrees").checked, merged: $("#b-merged").checked });
  ["#b-remotes", "#b-worktrees", "#b-merged"].forEach((s) => ($(s).onchange = () => D && net.setData(D.branches, D.worktrees, netOpts())));
  $("#b-reset").onclick = () => { net.userMoved = false; net.relayout(); };

  function showNode(n) {
    const p = $("#b-detail");
    if (!n) return p.classList.add("hidden");
    p.classList.remove("hidden");
    const d = n.data;
    let html = `<button class="close">×</button>`;
    if (n.kind === "worktree") {
      html += `<h3>📁 ${esc(n.label)}</h3><span class="pill info">worktree</span> ${d.main ? '<span class="pill">main</span>' : ""} ${d.current ? '<span class="pill ok">this one</span>' : ""}
        <div class="kv"><div>Path</div><div class="mono">${esc(d.path)}</div>
        <div>Branch</div><div>${d.branch ? esc(d.branch) : "detached HEAD"}</div>
        <div>HEAD</div><div><a href="#" class="mono" data-commit="${esc(d.head)}">${esc((d.head || "").slice(0, 10))}</a></div>
        <div>Changes</div><div>${d.changes == null ? "folder missing" : d.changes ? d.changes + " uncommitted" : "clean"}</div>
        <div>Locked</div><div>${d.locked ? esc(d.locked === true ? "yes" : d.locked) : "no"}</div>
        <div>Prunable</div><div>${d.prunable ? esc(d.prunable === true ? "yes" : d.prunable) : "no"}</div></div>`;
    } else if (n.kind === "detached") {
      html += `<h3>Detached HEAD</h3><div class="kv"><div>Commit</div><div><a href="#" class="mono" data-commit="${esc(d.sha)}">${esc(d.sha.slice(0, 10))}</a></div></div>`;
    } else {
      html += `<h3>${n.kind === "remote" ? "☁" : "⎇"} ${esc(d.name)}</h3>
        ${d.default ? '<span class="pill warn">default</span>' : ""} ${d.current ? '<span class="pill info">HEAD</span>' : ""} ${d.remote ? '<span class="pill">remote</span>' : '<span class="pill">local</span>'} ${d.merged && !d.default ? '<span class="pill ok">merged</span>' : ""}
        <div class="kv"><div>Tip</div><div><a href="#" class="mono" data-commit="${esc(d.sha)}">${esc(d.sha.slice(0, 10))}</a></div>
        <div>Last commit</div><div>${esc(d.subject)}</div>
        <div>Author</div><div>${esc(d.author)} · ${esc(ago(d.time))}</div>
        ${!d.default ? `<div>vs ${esc(D.branches.default)}</div><div><span class="add">${d.ahead} ahead</span> · <span class="del">${d.behind} behind</span></div>
        <div>Fork point</div><div>${d.mergeBase ? `<a href="#" class="mono" data-commit="${esc(d.mergeBase)}">${esc(d.mergeBase.slice(0, 10))}</a>` : "—"}</div>` : ""}
        ${!d.remote ? `<div>Upstream</div><div>${d.upstream ? esc(d.upstream) + (d.upstreamGone ? " (gone)" : ` · ↑${d.upstreamAhead} ↓${d.upstreamBehind}`) : "none"}</div>` : ""}
        ${(() => { const w = D.worktrees.find((x) => x.branch === d.name); return w ? `<div>Worktree</div><div class="mono">${esc(w.path)}</div>` : ""; })()}
        </div><button class="btn" data-commit="${esc(d.sha)}">Show in commit graph →</button>`;
    }
    p.innerHTML = html;
    p.querySelector(".close").onclick = () => { p.classList.add("hidden"); net._select(null); };
  }

  function renderBranches() {
    net.setData(D.branches, D.worktrees, netOpts());
    const rows = D.branches.items.slice().sort((a, b) => (b.default - a.default) || (a.remote - b.remote) || (b.time - a.time));
    $("#b-table").innerHTML = `<table><tr><th>Branch</th><th class="num">Ahead</th><th class="num">Behind</th><th>Upstream</th><th>Last commit</th></tr>` +
      rows.map((b) => `<tr><td>${b.current ? "<b>● </b>" : ""}<a href="#" data-commit="${esc(b.sha)}">${esc(b.name)}</a>
        ${b.default ? '<span class="pill warn">default</span>' : ""}${b.remote ? '<span class="pill">remote</span>' : ""}${b.merged && !b.default ? '<span class="pill ok">merged</span>' : ""}</td>
        <td class="num add">${b.default ? "" : b.ahead}</td><td class="num del">${b.default ? "" : b.behind}</td>
        <td>${b.upstream ? esc(b.upstream) + (b.upstreamGone ? " (gone)" : ` <span class="muted">↑${b.upstreamAhead} ↓${b.upstreamBehind}</span>`) : '<span class="muted">—</span>'}</td>
        <td class="muted">${esc(ago(b.time))}</td></tr>`).join("") + `</table>`;
    $("#w-table").innerHTML = `<table><tr><th>Path</th><th>Branch</th><th>HEAD</th><th>State</th></tr>` +
      D.worktrees.map((w) => `<tr><td class="mono">${esc(w.path)} ${w.current ? '<span class="pill ok">this</span>' : ""}</td>
        <td>${w.branch ? esc(w.branch) : '<span class="pill bad">detached</span>'}</td>
        <td><a href="#" class="mono" data-commit="${esc(w.head)}">${esc((w.head || "").slice(0, 7))}</a></td>
        <td>${w.bare ? "bare" : w.changes == null ? '<span class="pill bad">missing</span>' : w.changes ? `<span class="pill warn">${w.changes} changes</span>` : '<span class="pill ok">clean</span>'}
        ${w.locked ? '<span class="pill">locked</span>' : ""}${w.prunable ? '<span class="pill bad">prunable</span>' : ""}</td></tr>`).join("") + `</table>`;
  }

  /* -------------------------------------------------------------- stats */
  function bucketTime(byDay) {
    const keys = Object.keys(byDay).sort();
    if (!keys.length) return { pts: [], note: "" };
    const first = new Date(keys[0] + "T00:00:00"), last = new Date();
    const spanDays = (last - first) / 864e5;
    const pts = [];
    if (spanDays <= 120) {
      for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
        const k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
        pts.push({ label: `${MONTHS[d.getMonth()]} ${d.getDate()}`, tip: d.toDateString(), value: byDay[k] || 0 });
      }
      return { pts, note: "per day" };
    }
    if (spanDays <= 900) {
      const start = new Date(first); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
      const weeks = new Map();
      for (const k of keys) { const d = new Date(k + "T00:00:00"); const w = Math.floor((d - start) / (7 * 864e5)); weeks.set(w, (weeks.get(w) || 0) + byDay[k]); }
      const nW = Math.floor((last - start) / (7 * 864e5));
      for (let w = 0; w <= nW; w++) { const d = new Date(start); d.setDate(d.getDate() + w * 7); pts.push({ label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, tip: "Week of " + d.toDateString(), value: weeks.get(w) || 0 }); }
      return { pts, note: "per week" };
    }
    const months = new Map();
    for (const k of keys) months.set(k.slice(0, 7), (months.get(k.slice(0, 7)) || 0) + byDay[k]);
    for (let d = new Date(first.getFullYear(), first.getMonth(), 1); d <= last; d.setMonth(d.getMonth() + 1)) {
      const k = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      pts.push({ label: `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`, tip: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, value: months.get(k) || 0 });
    }
    return { pts, note: "per month" };
  }

  function renderStats() {
    const S = D.stats, t = S.totals;
    $("#s-cards").innerHTML = [
      stat("Commits", fmt(t.commits), `${fmt(t.merges)} merges`),
      stat("Contributors", fmt(t.contributors)),
      stat("Lines added", `<span class="add">+${short(t.linesAdded)}</span>`, fmt(t.linesAdded)),
      stat("Lines removed", `<span class="del">−${short(t.linesRemoved)}</span>`, fmt(t.linesRemoved)),
      stat("Net lines", short(t.linesAdded - t.linesRemoved), "added − removed"),
      stat("Avg commit size", fmt(t.avgLinesPerCommit) + " lines", "added + removed"),
      stat("Commits / day", t.avgCommitsPerDay, `${t.avgCommitsPerActiveDay} per active day`),
      stat("Active days", fmt(t.activeDays), `of ${fmt(t.ageDays)} days`),
      stat("Longest streak", t.longestStreak + " d", `current: ${t.currentStreak} d`),
      stat("Busiest day", t.busiestDay ? t.busiestDay.commits : "—", t.busiestDay ? t.busiestDay.date : ""),
      stat("Biggest commit", t.biggestCommit ? short(t.biggestCommit.size) + " lines" : "—", t.biggestCommit ? esc(t.biggestCommit.subject) : "", t.biggestCommit ? esc(t.biggestCommit.subject) : ""),
      stat("Avg message length", t.avgSubjectLength + " ch", "subject line"),
      stat("First commit", t.firstCommit ? date(t.firstCommit) : "—", t.firstCommit ? ago(t.firstCommit) : ""),
      stat("Last commit", t.lastCommit ? date(t.lastCommit) : "—", t.lastCommit ? ago(t.lastCommit) : ""),
      stat("Tracked files", fmt(t.files), bytes(t.workingTreeBytes)),
      stat(".git size", bytes(S.size.bytes), `${fmt(S.size.objects)} objects · ${S.size.packs} packs`),
    ].join("");

    const tb = bucketTime(S.byDay);
    $("#s-time-note").textContent = tb.note;
    Charts.timeSeries($("#s-time"), tb.pts);
    Charts.heatmap($("#s-heat"), S.heatmap);
    Charts.diverging($("#s-lines"), S.linesByMonth.map((m) => ({ label: MONTHS[+m.month.slice(5) - 1] + " " + m.month.slice(2, 4), added: m.added, removed: m.removed })));
    Charts.hbars($("#s-contrib"), S.contributors.slice(0, 10).map((p, i) => ({ label: p.name, value: p.commits,
      valueLabel: `${fmt(p.commits)} · +${short(p.added)} −${short(p.removed)}`,
      tip: `<b>${esc(p.name)}</b><br>${esc(p.email)}<br>${fmt(p.commits)} commits (${((p.commits / Math.max(1, t.commits)) * 100).toFixed(1)}%)<br>+${fmt(p.added)} / −${fmt(p.removed)} lines` })));
    Charts.donut($("#s-kinds"), S.fileKinds.map((k) => ({ label: k.kind, value: k.files, valueLabel: `${fmt(k.files)} files · ${bytes(k.bytes)}` })), { centerLabel: "files" });
    Charts.hbars($("#s-files"), S.topFiles.slice(0, 12).map((f) => ({ label: f.path, value: f.commits,
      valueLabel: `${f.commits} commits`, tip: `<b>${esc(f.path)}</b><br>${f.commits} commits<br>+${fmt(f.added)} / −${fmt(f.removed)} lines` })), { colorIndex: 3 });
    Charts.donut($("#s-types"), S.commitTypes.map((k) => ({ label: k.type, value: k.commits })), { centerLabel: "commits" });
    Charts.vbars($("#s-weekday"), WEEKDAYS, S.byWeekday, { color: "var(--c4)" });
    Charts.vbars($("#s-hour"), Array.from({ length: 24 }, (_, h) => h + "h"), S.byHour, { color: "var(--c5)", every: 3 });

    $("#s-contrib-table").innerHTML = `<table><tr><th>#</th><th>Contributor</th><th class="num">Commits</th><th class="num">Share</th><th class="num">Added</th><th class="num">Removed</th><th>First</th><th>Last</th></tr>` +
      S.contributors.map((p, i) => `<tr><td class="muted">${i + 1}</td><td>${avatar(p.name, p.email)} ${esc(p.name)} <span class="muted">${esc(p.email)}</span></td>
        <td class="num">${fmt(p.commits)}</td><td class="num">${((p.commits / Math.max(1, t.commits)) * 100).toFixed(1)}%</td>
        <td class="num add">+${fmt(p.added)}</td><td class="num del">−${fmt(p.removed)}</td>
        <td class="muted">${date(p.first)}</td><td class="muted">${ago(p.last)}</td></tr>`).join("") + `</table>`;

    $("#s-tags").innerHTML = D.tags.length ? D.tags.slice(0, 30).map((g) => `<div class="list-row"><span>🏷 <a href="#" data-commit="${esc(g.commit)}">${esc(g.name)}</a> ${g.annotated ? '<span class="pill">annotated</span>' : ""}</span><span class="muted">${g.time ? esc(date(g.time)) : ""}</span></div>`).join("") : `<div class="empty">No tags.</div>`;
    $("#s-stashes").innerHTML = D.stashes.length ? D.stashes.map((s) => `<div class="list-row"><span><span class="mono">${esc(s.ref)}</span> ${esc(s.message)}</span><span class="muted">${esc(ago(s.time))}</span></div>`).join("") : `<div class="empty">No stashes.</div>`;
    const cfg = D.summary.config;
    $("#s-remotes").innerHTML = (D.summary.remotes.length ? D.summary.remotes.map((r) => `<div class="list-row"><b>${esc(r.name)}</b><span class="mono muted" style="overflow:hidden;text-overflow:ellipsis">${esc(r.fetch || r.push)}</span></div>`).join("") : `<div class="empty">No remotes configured.</div>`) +
      `<div class="list-row"><span class="muted">user.name</span><span>${esc(cfg.userName || "—")}</span></div>
       <div class="list-row"><span class="muted">user.email</span><span>${esc(cfg.userEmail || "—")}</span></div>
       <div class="list-row"><span class="muted">git version</span><span>${esc(cfg.gitVersion)}</span></div>
       <div class="list-row"><span class="muted">repo root</span><span class="mono" style="overflow:hidden;text-overflow:ellipsis">${esc(D.summary.root)}</span></div>`;
  }

  const RENDER = { overview: renderOverview, graph: renderGraph, branches: renderBranches, stats: renderStats };
  let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (D && activeTab === "stats") renderStats(); if (D && activeTab === "overview") Charts.calendar($("#ov-calendar"), D.stats.byDay, 26); }, 200); });

  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  const initial = location.hash.slice(1);
  if (RENDER[initial]) showTab(initial);
  load();
})();
