/* Shared helpers and hand-written SVG charts (no dependencies). */
(function () {
  "use strict";

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString());
  const short = (n) => {
    n = Number(n) || 0;
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (Math.abs(n) >= 1e4) return (n / 1e3).toFixed(0) + "k";
    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
    return String(n);
  };
  const bytes = (b) => {
    const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; b = Number(b) || 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (i ? b.toFixed(1) : b) + " " + u[i];
  };
  const date = (t) => new Date(t * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const dateTime = (t) => new Date(t * 1000).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const ago = (t) => {
    const s = Date.now() / 1000 - t;
    const units = [[31536000, "y"], [2592000, "mo"], [604800, "w"], [86400, "d"], [3600, "h"], [60, "m"]];
    for (const [sec, u] of units) if (s >= sec) return Math.floor(s / sec) + u + " ago";
    return "just now";
  };
  const color = (i) => "var(--c" + (((i % 10) + 10) % 10) + ")";
  const hashStr = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
  const initials = (name) => (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const avatar = (name, email) => `<span class="avatar" style="background:${color(hashStr(email || name || ""))}">${esc(initials(name))}</span>`;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  /* ---------- tooltip: any element with data-tip shows it on hover ---------- */
  const tipEl = () => document.getElementById("tooltip");
  function placeTip(e) {
    const t = tipEl(); const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = t.getBoundingClientRect();
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  document.addEventListener("mouseover", (e) => {
    const el = e.target.closest && e.target.closest("[data-tip]");
    const t = tipEl(); if (!t) return;
    if (!el) { t.classList.add("hidden"); return; }
    t.innerHTML = el.getAttribute("data-tip"); t.classList.remove("hidden"); placeTip(e);
  });
  document.addEventListener("mousemove", (e) => { const t = tipEl(); if (t && !t.classList.contains("hidden")) placeTip(e); });
  const tipAttr = (html) => `data-tip="${esc(html)}"`;

  const width = (el) => Math.max(320, el.clientWidth || 800);
  const niceMax = (v) => {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  };
  const empty = (el, msg) => { el.innerHTML = `<div class="empty">${esc(msg || "No data yet")}</div>`; };

  /* ---------- area / line over time ---------- */
  function timeSeries(el, pts, opts = {}) {
    if (!pts.length) return empty(el);
    const W = width(el), H = opts.height || 220, m = { l: 40, r: 12, t: 10, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const max = niceMax(Math.max(...pts.map((p) => p.value)));
    const x = (i) => m.l + (pts.length === 1 ? iw / 2 : (i * iw) / (pts.length - 1));
    const y = (v) => m.t + ih - (v / max) * ih;
    const line = pts.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + "," + y(p.value).toFixed(1)).join("");
    const area = line + `L${x(pts.length - 1)},${m.t + ih}L${x(0)},${m.t + ih}Z`;
    let grid = "";
    for (let k = 0; k <= 4; k++) {
      const v = (max * k) / 4, yy = y(v);
      grid += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${short(v)}</text>`;
    }
    const every = Math.max(1, Math.ceil(pts.length / Math.floor(iw / 70)));
    let xt = "";
    pts.forEach((p, i) => { if (i % every === 0) xt += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`; });
    const bw = iw / Math.max(1, pts.length);
    let hits = "";
    pts.forEach((p, i) => {
      hits += `<g ${tipAttr(`<b>${esc(p.tip || p.label)}</b><br>${fmt(p.value)} ${esc(opts.unit || "commits")}`)}>` +
        `<rect x="${x(i) - bw / 2}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>` +
        (p.value ? `<circle cx="${x(i)}" cy="${y(p.value)}" r="${pts.length > 80 ? 0 : 2.5}" style="fill:var(--accent)"/>` : "") + `</g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">
      <defs><linearGradient id="ag${el.id}" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" style="stop-color:var(--accent);stop-opacity:.45"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient></defs>
      <g class="axis grid">${grid}</g><g class="axis">${xt}</g>
      <path d="${area}" fill="url(#ag${el.id})"/><path d="${line}" fill="none" style="stroke:var(--accent)" stroke-width="2"/>${hits}</svg>`;
  }

  /* ---------- weekday × hour heatmap ---------- */
  function heatmap(el, matrix) {
    const W = width(el), m = { l: 36, r: 6, t: 6, b: 22 };
    const cw = (W - m.l - m.r) / 24, ch = Math.min(26, cw), H = m.t + ch * 7 + m.b;
    const max = Math.max(1, ...matrix.flat());
    let s = "";
    matrix.forEach((row, d) => {
      s += `<text x="${m.l - 6}" y="${m.t + d * ch + ch / 2 + 4}" text-anchor="end">${WEEKDAYS[d]}</text>`;
      row.forEach((v, h) => {
        const op = v ? 0.15 + 0.85 * (v / max) : 0.05;
        s += `<rect x="${m.l + h * cw + 1}" y="${m.t + d * ch + 1}" width="${cw - 2}" height="${ch - 2}" rx="3"
          style="fill:var(--c2);fill-opacity:${op.toFixed(2)}" ${tipAttr(`<b>${WEEKDAYS[d]} ${h}:00–${h + 1}:00</b><br>${fmt(v)} commits`)}/>`;
      });
    });
    for (let h = 0; h < 24; h += 3) s += `<text x="${m.l + h * cw + cw / 2}" y="${H - 6}" text-anchor="middle">${h}h</text>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}"><g class="axis">${s}</g></svg>`;
  }

  /* ---------- diverging bars: added (up) vs removed (down) ---------- */
  function diverging(el, rows) {
    if (!rows.length) return empty(el);
    const W = width(el), H = 220, m = { l: 44, r: 8, t: 8, b: 24 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, mid = m.t + ih / 2;
    const max = niceMax(Math.max(1, ...rows.map((r) => Math.max(r.added, r.removed))));
    const bw = iw / rows.length, sc = (v) => (v / max) * (ih / 2);
    let s = `<g class="axis grid"><line x1="${m.l}" x2="${W - m.r}" y1="${mid}" y2="${mid}"/>
      <text x="${m.l - 6}" y="${m.t + 8}" text-anchor="end">+${short(max)}</text>
      <text x="${m.l - 6}" y="${m.t + ih}" text-anchor="end">−${short(max)}</text></g>`;
    rows.forEach((r, i) => {
      const x = m.l + i * bw + bw * 0.12, w = Math.max(1, bw * 0.76);
      s += `<g ${tipAttr(`<b>${esc(r.label)}</b><br><span class=add>+${fmt(r.added)}</span> / <span class=del>−${fmt(r.removed)}</span>`)}>
        <rect x="${m.l + i * bw}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>
        <rect x="${x}" y="${mid - sc(r.added)}" width="${w}" height="${sc(r.added)}" rx="2" style="fill:var(--ok)"/>
        <rect x="${x}" y="${mid}" width="${w}" height="${sc(r.removed)}" rx="2" style="fill:var(--bad)"/></g>`;
    });
    const every = Math.max(1, Math.ceil(rows.length / Math.floor(iw / 70)));
    let xt = ""; rows.forEach((r, i) => { if (i % every === 0) xt += `<text x="${m.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(r.label)}</text>`; });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${s}<g class="axis">${xt}</g></svg>`;
  }

  /* ---------- horizontal bars ---------- */
  function hbars(el, rows, opts = {}) {
    if (!rows.length) return empty(el);
    const W = width(el), rh = 26, lw = opts.labelWidth || Math.min(260, W * 0.42);
    const H = rows.length * rh + 4, max = Math.max(1, ...rows.map((r) => r.value));
    let s = "";
    rows.forEach((r, i) => {
      const y = i * rh, bw = ((W - lw - 70) * r.value) / max;
      s += `<g ${tipAttr(r.tip || `<b>${esc(r.label)}</b><br>${fmt(r.value)}`)}>
        <rect x="0" y="${y}" width="${W}" height="${rh}" fill="transparent"/>
        <text class="lbl" x="${lw - 8}" y="${y + rh / 2 + 4}" text-anchor="end">${esc(clip(r.label, lw / 7))}</text>
        <rect x="${lw}" y="${y + 5}" width="${Math.max(2, bw)}" height="${rh - 10}" rx="4" style="fill:${r.color || color(opts.colorIndex == null ? i : opts.colorIndex)}"/>
        <text class="val" x="${lw + Math.max(2, bw) + 6}" y="${y + rh / 2 + 4}">${esc(r.valueLabel || fmt(r.value))}</text></g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${s}</svg>`;
  }
  const clip = (s, n) => { s = String(s); n = Math.max(6, Math.floor(n)); return s.length > n ? "…" + s.slice(s.length - n + 1) : s; };

  /* ---------- vertical bars ---------- */
  function vbars(el, labels, values, opts = {}) {
    const W = width(el), H = opts.height || 180, m = { l: 34, r: 6, t: 8, b: 22 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b, max = niceMax(Math.max(1, ...values)), bw = iw / values.length;
    let s = "";
    for (let k = 0; k <= 2; k++) { const yy = m.t + ih - (ih * k) / 2; s += `<g class="axis grid"><line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${short((max * k) / 2)}</text></g>`; }
    values.forEach((v, i) => {
      const h = (v / max) * ih, x = m.l + i * bw;
      s += `<g ${tipAttr(`<b>${esc(labels[i])}</b><br>${fmt(v)} commits`)}><rect x="${x}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>
        <rect x="${x + bw * 0.15}" y="${m.t + ih - h}" width="${bw * 0.7}" height="${h}" rx="3" style="fill:${opts.color || "var(--c1)"}"/></g>`;
      if (!opts.every || i % opts.every === 0) s += `<g class="axis"><text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(labels[i])}</text></g>`;
    });
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${s}</svg>`;
  }

  /* ---------- donut + legend ---------- */
  function donut(el, rows, opts = {}) {
    if (!rows.length) return empty(el);
    const top = rows.slice(0, 9);
    const rest = rows.slice(9).reduce((a, r) => a + r.value, 0);
    if (rest) top.push({ label: "Other", value: rest });
    const total = top.reduce((a, r) => a + r.value, 0) || 1;
    const W = width(el), R = 82, r0 = 52, cx = R + 10, cy = R + 10, H = Math.max(2 * R + 20, top.length * 22 + 10);
    let a0 = -Math.PI / 2, s = "", lg = "";
    top.forEach((r, i) => {
      const a1 = a0 + (r.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (a, rad) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
      const [x0, y0] = p(a0, R), [x1, y1] = p(Math.min(a1, a0 + Math.PI * 1.9999), R), [x2, y2] = p(Math.min(a1, a0 + Math.PI * 1.9999), r0), [x3, y3] = p(a0, r0);
      const pct = ((r.value / total) * 100).toFixed(1);
      const tip = tipAttr(`<b>${esc(r.label)}</b><br>${esc(r.valueLabel || fmt(r.value))} · ${pct}%`);
      s += `<path ${tip} d="M${x0},${y0}A${R},${R} 0 ${large} 1 ${x1},${y1}L${x2},${y2}A${r0},${r0} 0 ${large} 0 ${x3},${y3}Z" style="fill:${color(i)}" stroke="var(--card)" stroke-width="2"/>`;
      lg += `<g ${tip}><rect x="${2 * R + 40}" y="${i * 22 + 6}" width="12" height="12" rx="3" style="fill:${color(i)}"/>
        <text class="lbl" x="${2 * R + 60}" y="${i * 22 + 16}">${esc(r.label)}</text>
        <text class="val" x="${W - 4}" y="${i * 22 + 16}" text-anchor="end">${esc(r.valueLabel || fmt(r.value))} · ${pct}%</text></g>`;
      a0 = a1;
    });
    s += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" style="fill:var(--text);font-size:20px;font-weight:650">${esc(opts.center || short(total))}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" class="val">${esc(opts.centerLabel || "total")}</text>`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${s}${lg}</svg>`;
  }

  /* ---------- contribution calendar ---------- */
  function calendar(el, byDay, weeks = 26) {
    const W = width(el), m = { l: 28, t: 16 };
    const cell = Math.min(16, (W - m.l) / weeks), H = m.t + cell * 7 + 4;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(today); start.setDate(start.getDate() - ((today.getDay() + 6) % 7) - (weeks - 1) * 7);
    const max = Math.max(1, ...Object.values(byDay));
    let s = "", lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      for (let d = 0; d < 7; d++) {
        const dt = new Date(start); dt.setDate(start.getDate() + w * 7 + d);
        if (dt > today) continue;
        const key = dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
        const v = byDay[key] || 0;
        if (d === 0 && dt.getMonth() !== lastMonth) { lastMonth = dt.getMonth(); s += `<text x="${m.l + w * cell}" y="10" class="val">${MONTHS[lastMonth]}</text>`; }
        s += `<rect x="${m.l + w * cell + 1}" y="${m.t + d * cell + 1}" width="${cell - 2}" height="${cell - 2}" rx="2.5"
          style="fill:${v ? "var(--c2)" : "var(--card2)"};fill-opacity:${v ? (0.3 + 0.7 * v / max).toFixed(2) : 1}"
          ${tipAttr(`<b>${dt.toDateString()}</b><br>${v} commit${v === 1 ? "" : "s"}`)}/>`;
      }
    }
    ["Mon", "", "Wed", "", "Fri", "", ""].forEach((l, d) => { if (l) s += `<text x="0" y="${m.t + d * cell + cell - 4}" class="val">${l}</text>`; });
    el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" height="${H}">${s}</svg></div>`;
  }

  window.UI = { esc, fmt, short, bytes, date, dateTime, ago, color, hashStr, avatar, tipAttr, MONTHS, WEEKDAYS };
  window.Charts = { timeSeries, heatmap, diverging, hbars, vbars, donut, calendar, empty };
})();
