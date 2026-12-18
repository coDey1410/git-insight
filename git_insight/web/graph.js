/* Commit graph: lane layout + virtualised SVG rendering with pan, zoom, search. */
(function () {
  "use strict";
  const { esc, color, date, ago } = window.UI;

  /** Assign each commit a lane and compute edges (commits must be child-before-parent). */
  function layout(commits, pinned) {
    const n = commits.length;
    const idx = new Map(commits.map((c, i) => [c.hash, i]));
    // Reserve lane 0 for the pinned commit (HEAD / default branch) so it stays leftmost.
    const lanes = pinned && idx.has(pinned) ? [pinned] : [];
    const laneOf = new Array(n);
    const edges = [];
    let maxLane = 1;
    const freeLane = () => { let l = lanes.indexOf(null); if (l < 0) { l = lanes.length; lanes.push(null); } return l; };
    for (let i = 0; i < n; i++) {
      const c = commits[i];
      let lane = lanes.indexOf(c.hash);
      if (lane < 0) lane = freeLane();
      for (let j = 0; j < lanes.length; j++) if (lanes[j] === c.hash) lanes[j] = null;
      laneOf[i] = lane;
      c.parents.forEach((p, k) => {
        let via;
        if (k === 0) { via = lane; lanes[lane] = p; }
        else {
          via = lanes.indexOf(p);
          if (via < 0) { via = freeLane(); lanes[via] = p; }
        }
        edges.push({ from: i, to: idx.has(p) ? idx.get(p) : -1, via, merge: k > 0 });
      });
      while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
      maxLane = Math.max(maxLane, lanes.length, lane + 1);
    }
    return { laneOf, edges, maxLane: Math.min(maxLane, 40), idx };
  }

  class CommitGraph {
    constructor(opts) {
      this.scroll = opts.scroll; this.svg = opts.svg; this.onSelect = opts.onSelect || (() => {});
      this.zoom = 1; this.commits = []; this.selected = null; this.match = null;
      this._raf = 0;
      this.scroll.addEventListener("scroll", () => this.schedule());
      window.addEventListener("resize", () => this.schedule());
      this.scroll.addEventListener("wheel", (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        this.setZoom(this.zoom * (e.deltaY < 0 ? 1.1 : 0.9), e);
      }, { passive: false });
      this._initPan();
      this.svg.addEventListener("click", (e) => {
        if (this._dragged) return;
        const row = e.target.closest(".g-row");
        if (row) this.select(row.dataset.hash, false);
      });
    }

    _initPan() {
      let sx, sy, sl, st, down = false;
      this.scroll.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        down = true; this._dragged = false; sx = e.clientX; sy = e.clientY; sl = this.scroll.scrollLeft; st = this.scroll.scrollTop;
      });
      window.addEventListener("mousemove", (e) => {
        if (!down) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!this._dragged && Math.hypot(dx, dy) < 4) return;
        this._dragged = true; this.scroll.classList.add("dragging");
        this.scroll.scrollLeft = sl - dx; this.scroll.scrollTop = st - dy;
      });
      window.addEventListener("mouseup", () => { down = false; this.scroll.classList.remove("dragging"); setTimeout(() => (this._dragged = false), 0); });
    }

    get rowH() { return 30 * this.zoom; }
    get laneW() { return 18 * this.zoom; }

    setData(commits, pinned) {
      const keep = this.selected;
      this.commits = commits;
      this.L = layout(commits, pinned);
      this.selected = keep && this.L.idx.has(keep) ? keep : null;
      this.schedule();
    }

    setFilter(matchSet) { this.match = matchSet; this.schedule(); }

    setZoom(z, evt) {
      z = Math.max(0.5, Math.min(2.2, z));
      const rect = this.scroll.getBoundingClientRect();
      const oy = evt ? evt.clientY - rect.top : this.scroll.clientHeight / 2;
      const row = (this.scroll.scrollTop + oy) / this.rowH;
      this.zoom = z;
      this.render();
      this.scroll.scrollTop = row * this.rowH - oy;
      document.getElementById("g-zoom-label").textContent = Math.round(z * 100) + "%";
    }

    select(hash, scrollTo = true) {
      if (!this.L || !this.L.idx.has(hash)) return false;
      this.selected = hash;
      if (scrollTo) {
        const i = this.L.idx.get(hash);
        this.scroll.scrollTop = Math.max(0, i * this.rowH - this.scroll.clientHeight / 3);
      }
      this.render();
      this.onSelect(hash);
      return true;
    }

    schedule() { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); }); }

    render() {
      if (!this.L) return;
      const z = this.zoom, rowH = this.rowH, laneW = this.laneW, n = this.commits.length;
      const gx = 14 * z, graphW = gx * 2 + this.L.maxLane * laneW;
      const W = Math.max(this.scroll.clientWidth, graphW + 560 * z), H = Math.max(n * rowH, 10);
      const x = (l) => gx + Math.min(l, this.L.maxLane - 1) * laneW;
      const y = (r) => r * rowH + rowH / 2;
      const top = this.scroll.scrollTop, r0 = Math.max(0, Math.floor(top / rowH) - 20);
      const r1 = Math.min(n - 1, Math.ceil((top + this.scroll.clientHeight) / rowH) + 20);
      const fs = 12.5 * z, ms = 11.5 * z;
      const metaW = { hash: 70 * z, date: 105 * z, author: 150 * z };
      const xHash = W - 12 * z - metaW.hash, xDate = xHash - metaW.date, xAuthor = xDate - metaW.author;
      const m = this.match;
      const { laneOf } = this.L;
      const curve = (a, b, c, d) => { const my = (b + d) / 2; return `C${a},${my} ${c},${my} ${c},${d}`; };

      let edges = "";
      for (const e of this.L.edges) {
        const lo = e.from, hi = e.to < 0 ? n : e.to;
        if (hi < r0 || lo > r1) continue;
        const xf = x(laneOf[e.from]), yf = y(e.from), xv = x(e.via);
        const yt = e.to < 0 ? H : y(e.to), xt = e.to < 0 ? xv : x(laneOf[e.to]);
        let d = `M${xf},${yf}`, cy = yf;
        if (xv !== xf) { const ny = Math.min(yf + rowH, yt); d += curve(xf, yf, xv, ny); cy = ny; }
        if (xt !== xv) { const sy = Math.max(cy, yt - rowH); if (sy > cy) d += `L${xv},${sy}`; d += curve(xv, sy, xt, yt); }
        else d += `L${xt},${yt}`;
        const dim = m && !(m.has(this.commits[e.from].hash) && (e.to < 0 || m.has(this.commits[e.to].hash)));
        edges += `<path class="g-edge${dim ? " dim" : ""}" d="${d}" style="stroke:${color(e.merge ? e.via : laneOf[e.from])}" stroke-width="${2 * z}"/>`;
      }

      let rows = "";
      for (let i = r0; i <= r1; i++) {
        const c = this.commits[i], lane = laneOf[i], cx = x(lane), cy = y(i);
        const isMerge = c.parents.length > 1, isHead = c.refs.some((r) => r.type === "head");
        const cls = "g-row" + (c.hash === this.selected ? " sel" : "") + (m && !m.has(c.hash) ? " dim" : "");
        let refs = "", rx = graphW;
        for (const r of c.refs) {
          if (r.type === "head" && c.refs.some((q) => q.type === "branch")) continue;
          const label = r.type === "tag" ? "🏷 " + r.name : r.type === "head" ? "HEAD" : r.name;
          const w = label.length * 6.7 * z + 14 * z, h = 18 * z;
          let fill, stroke, tc;
          if (r.type === "tag") { fill = "color-mix(in srgb, var(--c6) 22%, transparent)"; stroke = "var(--c6)"; tc = "var(--c6)"; }
          else if (r.type === "remote") { fill = "transparent"; stroke = "var(--c5)"; tc = "var(--c5)"; }
          else if (r.type === "head") { fill = "var(--accent)"; stroke = "var(--accent)"; tc = "#fff"; }
          else { fill = color(lane); stroke = color(lane); tc = "#fff"; }
          const isCur = r.type === "branch" && isHead && c.refs.findIndex((q) => q.type === "head") >= 0 && c.refs[c.refs.findIndex((q) => q.type === "head") + 1] === r;
          refs += `<g class="g-ref"><rect x="${rx}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${h / 2}" style="fill:${fill};stroke:${stroke}" stroke-width="${isCur ? 2.5 : 1}"/>` +
            `<text x="${rx + w / 2}" y="${cy + 4 * z}" text-anchor="middle" style="fill:${tc};font-size:${11 * z}px">${esc(label)}</text></g>`;
          rx += w + 5 * z;
        }
        const subMax = Math.max(10, Math.floor((xAuthor - rx - 16 * z) / (7 * z)));
        const sub = c.subject.length > subMax ? c.subject.slice(0, subMax - 1) + "…" : c.subject;
        const r = (isMerge ? 4.5 : 6) * z * (isHead ? 1.25 : 1);
        const node = isMerge
          ? `<circle class="g-node" cx="${cx}" cy="${cy}" r="${r + 1.5 * z}" style="fill:var(--card);stroke:${color(lane)}" stroke-width="${2.5 * z}"/>`
          : `<circle class="g-node" cx="${cx}" cy="${cy}" r="${r}" style="fill:${color(lane)}"/>`;
        const halo = isHead ? `<circle cx="${cx}" cy="${cy}" r="${r + 5 * z}" fill="none" style="stroke:var(--accent)" stroke-width="${1.5 * z}" stroke-dasharray="${3 * z} ${2 * z}"/>` : "";
        rows += `<g class="${cls}" data-hash="${c.hash}">
          <rect class="g-bg" x="0" y="${i * rowH}" width="${W}" height="${rowH}" fill="transparent"/>
          ${halo}${node}${refs}
          <text class="g-sub" x="${rx + 6 * z}" y="${cy + 4.5 * z}" style="font-size:${fs}px">${esc(sub)}</text>
          <text class="g-meta" x="${xAuthor}" y="${cy + 4 * z}" style="font-size:${ms}px">${esc(c.author.slice(0, 20))}</text>
          <text class="g-meta" x="${xDate}" y="${cy + 4 * z}" style="font-size:${ms}px" ${window.UI.tipAttr(date(c.time))}>${esc(ago(c.time))}</text>
          <text class="g-meta mono" x="${xHash}" y="${cy + 4 * z}" style="font-size:${ms}px">${c.hash.slice(0, 7)}</text></g>`;
      }
      this.svg.setAttribute("width", W);
      this.svg.setAttribute("height", H);
      this.svg.innerHTML = `<g>${edges}</g><g>${rows}</g>`;
    }
  }

  window.CommitGraph = CommitGraph;
  window.commitLayout = layout;
})();
