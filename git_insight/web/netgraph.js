/* Branch & worktree network: small force-directed layout with drag, pan and zoom. */
(function () {
  "use strict";
  const { esc, ago, tipAttr } = window.UI;
  const NS = "http://www.w3.org/2000/svg";
  const base = (p) => (p || "").split(/[\\/]/).filter(Boolean).pop() || p;

  /** Build nodes and links from the API's branches + worktrees. */
  function buildModel(branches, worktrees, opt) {
    const nodes = [], links = [], byId = new Map();
    const add = (n) => { if (!byId.has(n.id)) { byId.set(n.id, n); nodes.push(n); } return byId.get(n.id); };
    const def = branches.default;
    const locals = branches.items.filter((b) => !b.remote);
    const localNames = new Set(locals.map((b) => b.name));
    const defId = "b:" + def;

    for (const b of locals) {
      if (!opt.merged && b.merged && !b.default && !b.current) continue;
      add({ id: "b:" + b.name, kind: b.default ? "default" : "local", label: b.name, data: b,
        r: b.default ? 22 : 11 + Math.min(10, Math.sqrt(b.ahead || 0) * 2.2) });
    }
    for (const b of locals) {
      if (b.default || !byId.has("b:" + b.name) || !byId.has(defId)) continue;
      const len = 170 + Math.min(170, Math.log2(1 + b.ahead + b.behind) * 28);
      links.push({ s: "b:" + b.name, t: defId, kind: "fork", len,
        label: (b.ahead || b.behind) ? `+${b.ahead} −${b.behind}` : "even" });
    }
    if (opt.remotes) {
      for (const b of branches.items.filter((x) => x.remote)) {
        const tracker = locals.find((l) => l.upstream === b.name);
        const local = b.name.split("/").slice(1).join("/");
        const target = tracker && byId.has("b:" + tracker.name) ? "b:" + tracker.name
          : localNames.has(local) && byId.has("b:" + local) ? "b:" + local : byId.has(defId) ? defId : null;
        add({ id: "r:" + b.name, kind: "remote", label: b.name, data: b, r: 9 });
        if (target) {
          const l = tracker ? tracker : null;
          links.push({ s: "r:" + b.name, t: target, kind: "track", len: 120,
            label: l && (l.upstreamAhead || l.upstreamBehind) ? `↑${l.upstreamAhead} ↓${l.upstreamBehind}` : "" });
        }
      }
    }
    if (opt.worktrees) {
      for (const w of worktrees) {
        if (w.bare) continue;
        const n = add({ id: "w:" + w.path, kind: "worktree", label: base(w.path), data: w, r: 14 });
        let target = w.branch ? "b:" + w.branch : null;
        if (target && !byId.has(target)) {
          const b = locals.find((x) => x.name === w.branch);
          if (b) add({ id: target, kind: "local", label: b.name, data: b, r: 11 });
          else target = null;
        }
        if (!target && w.head) {
          target = "c:" + w.head;
          add({ id: target, kind: "detached", label: w.head.slice(0, 7), data: { sha: w.head }, r: 8 });
          if (byId.has(defId)) links.push({ s: target, t: defId, kind: "track", len: 110, label: "detached" });
        }
        if (target) links.push({ s: n.id, t: target, kind: "wt", len: 105, label: "" });
      }
    }
    for (const l of links) { l.source = byId.get(l.s); l.target = byId.get(l.t); }
    return { nodes, links: links.filter((l) => l.source && l.target), defId };
  }

  class NetGraph {
    constructor(svg, opts = {}) {
      this.svg = svg; this.opts = opts; this.onSelect = opts.onSelect || (() => {});
      this.view = { x: 0, y: 0, k: 1 }; this.model = null; this.alpha = 0; this.sel = null;
      this.root = document.createElementNS(NS, "g"); svg.appendChild(this.root);
      if (opts.interactive !== false) this._initInteraction();
      new ResizeObserver(() => this._fit(false)).observe(svg);
    }

    setData(branches, worktrees, opt = { remotes: true, worktrees: true, merged: true }) {
      const old = new Map((this.model ? this.model.nodes : []).map((n) => [n.id, n]));
      this.model = buildModel(branches, worktrees, opt);
      const N = this.model.nodes.length;
      this.model.nodes.forEach((n, i) => {
        const o = old.get(n.id);
        if (o) { n.x = o.x; n.y = o.y; n.fixed = o.fixed; }
        else if (n.id === this.model.defId) { n.x = 0; n.y = 0; }
        else { const a = (i / Math.max(1, N)) * Math.PI * 2; n.x = Math.cos(a) * 180 + Math.random() * 10; n.y = Math.sin(a) * 180 + Math.random() * 10; }
        n.vx = n.vy = 0;
      });
      const def = this.model.nodes.find((n) => n.id === this.model.defId);
      if (def && !old.size) def.fixed = true;
      this._build();
      this.alpha = old.size ? 0.4 : 1;
      if (!old.size) { for (let i = 0; i < 260; i++) this._tick(); this._fit(true); }
      this._run();
    }

    relayout() {
      if (!this.model) return;
      this.model.nodes.forEach((n, i) => {
        if (n.id === this.model.defId) { n.x = 0; n.y = 0; n.fixed = true; return; }
        n.fixed = false; const a = Math.random() * Math.PI * 2; n.x = Math.cos(a) * 200; n.y = Math.sin(a) * 200;
      });
      this.alpha = 1; for (let i = 0; i < 260; i++) this._tick(); this._fit(true); this._run();
    }

    _tick() {
      const { nodes, links } = this.model, a = this.alpha;
      for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const q = nodes[j];
          let dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
          const d = Math.sqrt(d2), minD = p.r + q.r + 80;
          let f = (11000 / d2) * a;
          if (d < minD) f += ((minD - d) / d) * 0.5;
          const fx = (dx / d) * f, fy = (dy / d) * f;
          p.vx -= fx; p.vy -= fy; q.vx += fx; q.vy += fy;
        }
      }
      for (const l of links) {
        const s = l.source, t = l.target, dx = t.x - s.x, dy = t.y - s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = ((d - l.len) / d) * 0.08 * a, fx = dx * f, fy = dy * f;
        s.vx += fx; s.vy += fy; t.vx -= fx; t.vy -= fy;
      }
      for (const n of nodes) {
        n.vx -= n.x * 0.004 * a; n.vy -= n.y * 0.004 * a;
        if (n.fixed || n === this.dragging) { n.vx = n.vy = 0; continue; }
        n.vx *= 0.6; n.vy *= 0.6; n.x += n.vx; n.y += n.vy;
      }
      this.alpha *= 0.985;
    }

    _run() {
      cancelAnimationFrame(this._raf);
      const step = () => {
        if (this.alpha < 0.01 && !this.dragging) { this._draw(); return; }
        this._tick(); this._draw(); this._raf = requestAnimationFrame(step);
      };
      step();
    }

    _fit(force) {
      if (!this.model || !this.model.nodes.length) return;
      if (!force && this.userMoved) return this._applyView();
      const W = this.svg.clientWidth || 800, H = this.svg.clientHeight || 500;
      const xs = this.model.nodes.map((n) => n.x), ys = this.model.nodes.map((n) => n.y);
      const minX = Math.min(...xs) - 90, maxX = Math.max(...xs) + 90, minY = Math.min(...ys) - 60, maxY = Math.max(...ys) + 70;
      const k = Math.min(1.6, W / (maxX - minX), H / (maxY - minY));
      this.view = { k, x: W / 2 - ((minX + maxX) / 2) * k, y: H / 2 - ((minY + maxY) / 2) * k };
      this._applyView();
    }
    _applyView() { this.root.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`); }

    _build() {
      const { nodes, links } = this.model;
      let s = `<g class="links">`;
      links.forEach((l, i) => {
        s += `<path class="n-edge ${l.kind === "track" ? "track" : l.kind === "wt" ? "wt" : ""}" data-l="${i}"/>`;
        if (l.label) s += `<text class="n-elabel" data-ll="${i}" text-anchor="middle">${esc(l.label)}</text>`;
      });
      s += `</g><g class="nodes">`;
      nodes.forEach((n, i) => { s += `<g class="n-node" data-n="${i}" ${tipAttr(this._tip(n))}>${this._shape(n)}</g>`; });
      this.root.innerHTML = s + `</g>`;
      this.linkEls = links.map((_, i) => this.root.querySelector(`[data-l="${i}"]`));
      this.labelEls = links.map((_, i) => this.root.querySelector(`[data-ll="${i}"]`));
      this.nodeEls = nodes.map((_, i) => this.root.querySelector(`[data-n="${i}"]`));
      this._draw();
    }

    _tip(n) {
      const d = n.data;
      if (n.kind === "worktree") return `<b>Worktree ${esc(n.label)}</b><br>${esc(d.path)}<br>${d.branch ? "branch " + esc(d.branch) : "detached HEAD"}<br>${d.changes == null ? "" : d.changes ? d.changes + " uncommitted changes" : "clean"}`;
      if (n.kind === "detached") return `<b>Detached HEAD</b><br>${esc(d.sha)}`;
      return `<b>${esc(d.name)}</b><br>${esc(d.subject)}<br>${esc(d.author)} · ${ago(d.time)}` +
        (n.kind === "local" ? `<br>vs default: +${d.ahead} / −${d.behind}${d.merged ? " · merged" : ""}` : "");
    }

    _shape(n) {
      const d = n.data, r = n.r;
      let shape, sub = "";
      if (n.kind === "worktree") {
        const dirty = d.changes > 0;
        shape = `<rect x="${-r - 4}" y="${-r}" width="${2 * r + 8}" height="${2 * r}" rx="6" style="fill:var(--c4)"/>
          <path d="M-8,-5h6l2,2h8v9h-16z" fill="none" stroke="#fff" stroke-width="1.6"/>` +
          (dirty ? `<circle cx="${r + 4}" cy="${-r}" r="8" style="fill:var(--warn)"/><text x="${r + 4}" y="${-r + 3.5}" text-anchor="middle" style="fill:#000;font-size:10px;font-weight:700">${d.changes > 99 ? "99+" : d.changes}</text>` : "");
        sub = d.current ? "this worktree" : d.main ? "main worktree" : d.changes == null ? "missing" : dirty ? d.changes + " changes" : "clean";
      } else if (n.kind === "remote") {
        shape = `<circle r="${r}" style="fill:var(--card);stroke:var(--c5)" stroke-width="2.5" stroke-dasharray="4 3"/>`;
        sub = ago(d.time);
      } else if (n.kind === "detached") {
        shape = `<rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" style="fill:var(--bad)"/>`;
        sub = "detached";
      } else {
        const col = n.kind === "default" ? "var(--c0)" : d.merged ? "var(--faint)" : "var(--c1)";
        shape = (d.current ? `<circle r="${r + 6}" fill="none" style="stroke:var(--accent)" stroke-width="2.5"/>` : "") +
          `<circle r="${r}" style="fill:${col}"/>` +
          (d.current ? `<text y="4" text-anchor="middle" style="fill:#fff;font-size:9px;font-weight:700">HEAD</text>` : "");
        sub = n.kind === "default" ? "default · " + ago(d.time) : (d.merged ? "merged · " : "") + ago(d.time);
      }
      const ly = n.kind === "worktree" ? r + 16 : r + 15;
      return shape + `<text class="n-label" y="${ly}" text-anchor="middle">${esc(n.label)}</text>` +
        `<text class="n-sub" y="${ly + 13}" text-anchor="middle">${esc(sub)}</text>`;
    }

    _draw() {
      const { nodes, links } = this.model;
      links.forEach((l, i) => {
        const s = l.source, t = l.target, mx = (s.x + t.x) / 2, my = (s.y + t.y) / 2;
        const dx = t.x - s.x, dy = t.y - s.y, bend = l.kind === "fork" ? 0.12 : 0;
        const cx = mx - dy * bend, cy = my + dx * bend;
        this.linkEls[i].setAttribute("d", `M${s.x},${s.y}Q${cx},${cy} ${t.x},${t.y}`);
        if (this.labelEls[i]) { this.labelEls[i].setAttribute("x", (mx + cx) / 2); this.labelEls[i].setAttribute("y", (my + cy) / 2 - 4); }
      });
      nodes.forEach((n, i) => {
        this.nodeEls[i].setAttribute("transform", `translate(${n.x},${n.y})`);
        this.nodeEls[i].style.opacity = this.sel && this.sel !== n && !this._adjacent(this.sel, n) ? 0.35 : 1;
      });
    }
    _adjacent(a, b) { return this.model.links.some((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a)); }

    _point(e) {
      const r = this.svg.getBoundingClientRect();
      return { x: (e.clientX - r.left - this.view.x) / this.view.k, y: (e.clientY - r.top - this.view.y) / this.view.k };
    }

    _initInteraction() {
      let panning = null, moved = false;
      this.svg.addEventListener("mousedown", (e) => {
        const g = e.target.closest(".n-node"); moved = false;
        if (g) { this.dragging = this.model.nodes[+g.dataset.n]; this.alpha = Math.max(this.alpha, 0.3); this._run(); }
        else panning = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y };
        e.preventDefault();
      });
      window.addEventListener("mousemove", (e) => {
        if (this.dragging) { const p = this._point(e); this.dragging.x = p.x; this.dragging.y = p.y; this.dragging.fixed = true; moved = true; this.alpha = Math.max(this.alpha, 0.2); }
        else if (panning) { this.view.x = panning.vx + e.clientX - panning.x; this.view.y = panning.vy + e.clientY - panning.y; this.userMoved = moved = true; this._applyView(); }
      });
      window.addEventListener("mouseup", (e) => {
        if (this.dragging && !moved) this._select(this.dragging);
        else if (panning && !moved && e.target === this.svg) this._select(null);
        this.dragging = null; panning = null;
      });
      this.svg.addEventListener("wheel", (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;  // plain wheel scrolls the page; pinch / Ctrl+wheel zooms
        e.preventDefault();
        const r = this.svg.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
        const k = Math.max(0.2, Math.min(4, this.view.k * (e.deltaY < 0 ? 1.12 : 0.89)));
        this.view.x = mx - ((mx - this.view.x) * k) / this.view.k; this.view.y = my - ((my - this.view.y) * k) / this.view.k;
        this.view.k = k; this.userMoved = true; this._applyView();
      }, { passive: false });
    }

    _select(n) { this.sel = n; this._draw(); this.onSelect(n); }
  }

  window.NetGraph = NetGraph;
})();
