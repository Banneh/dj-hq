/* The offline indexes of a run (S11 of the screens runbook). Never one that scans: the root index is
 * built from the root manifest alone, at the end of every invocation of this repo's groups;
 * the combined index of an extra subfolder reads the root manifest and that subfolder's manifest,
 * each by its known path and only when its provenance fits, and records the root manifest's SHA-256.
 *
 * An index opens from disk without a server or network: a thumbnail grid with filters (group, state,
 * layer, language, mode, palette, profile, window, warnings only); a state view with its variants side
 * by side (pl beside en, light beside dark, typical beside stress, the windows); keyboard navigation;
 * zoom to full resolution; the findings drawn on the image; marking a frame ok or defect with a note
 * and exporting the notes to a file; the comparisons of the run (a slider and the changed frames). */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const THUMB_W = 360;

/** a JPEG thumbnail of `png` at `out` (Electron's image module) */
function thumb(png, out) {
  const { nativeImage } = require("electron");
  const img = nativeImage.createFromPath(png);
  if (img.isEmpty()) return false;
  const s = img.getSize();
  const t = img.resize({ width: Math.min(THUMB_W, s.width), quality: "good" });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, t.toJPEG(78));
  return true;
}

/** the data an index page needs about a frame */
function frameData(f, prefix, thumbsPrefix) {
  return { id: f.id, g: f.group, s: f.state, k: f.kind, l: f.layer, p: f.profile, w: f.window, pa: f.palette, m: f.mode, la: f.lang, tb: f.titlebar,
    ok: !!f.ok, file: f.size ? prefix + f.file : null, parts: (f.parts || []).map((x) => prefix + x.file), thumb: f.size ? thumbsPrefix + f.file.replace(/\.png$/, ".jpg") : null,
    checks: f.checks || {}, boxes: f.boxes || {}, fatal: f.fatal || [], reason: f.reason || null, px: f.pixels || null, vol: f.volatile || null, metrics: f.metrics || null };
}

/** the thumbnails of `frames` under `thumbsDir` (made when missing or older than the picture) */
function thumbs(dir, frames, thumbsDir) {
  let n = 0;
  for (const f of frames) {
    if (!f.size) continue;
    const png = path.join(dir, f.file), out = path.join(thumbsDir, f.file.replace(/\.png$/, ".jpg"));
    if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(png).mtimeMs) { n++; continue; }
    if (thumb(png, out)) n++;
  }
  return n;
}

/** the root index: <run>/index.html and <run>/thumbs/, from <run>/manifest.json alone */
function buildRoot(runDir, { comparisons } = {}) {
  const m = JSON.parse(fs.readFileSync(path.join(runDir, "manifest.json"), "utf8"));
  if (!m.provenance || m.provenance.kind !== "repo") throw new Error("the root manifest's provenance is not this repo's");
  const n = thumbs(runDir, m.frames, path.join(runDir, "thumbs"));
  const comps = comparisons || listComparisons(runDir);
  const data = { title: m.provenance.runId, groups: m.provenance.groups, frames: m.frames.map((f) => frameData(f, "", "thumbs/")), comparisons: comps };
  fs.writeFileSync(path.join(runDir, "index.html"), page(data));
  console.log(`index: ${path.join(runDir, "index.html")} (groups ${m.provenance.groups.join(", ") || "none"}; ${m.frames.length} frames, ${n} thumbnails)`);
  return { frames: m.frames.length, thumbs: n };
}

/** compare/<id>/compare.json of the run: known paths, one per comparison this run holds */
function listComparisons(runDir) {
  const dir = path.join(runDir, "compare");
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const id of fs.readdirSync(dir).sort()) {
    const f = path.join(dir, id, "compare.json");
    if (!fs.existsSync(f)) continue;
    const c = JSON.parse(fs.readFileSync(f, "utf8"));
    out.push({ baseline: c.baseline, href: `compare/${id}/index.html`, counts: c.counts });
  }
  return out;
}

/** the combined index of an extra subfolder: the root manifest and the subfolder's, by their paths */
function buildCombined(runDir, out, { comparisons } = {}) {
  const rootFile = path.join(runDir, "manifest.json");
  const sub = path.join(runDir, out);
  const root = fs.existsSync(rootFile) ? JSON.parse(fs.readFileSync(rootFile, "utf8")) : null;
  const mine = JSON.parse(fs.readFileSync(path.join(sub, "manifest.json"), "utf8"));
  if (!mine.provenance || mine.provenance.kind !== "extra" || mine.provenance.out !== out) throw new Error(`${out}/manifest.json has no provenance that fits it`);
  const rootOk = root && root.provenance && root.provenance.kind === "repo" && root.provenance.runId === mine.provenance.runId;
  const rootSha = rootOk ? crypto.createHash("sha256").update(fs.readFileSync(rootFile)).digest("hex") : null;
  const n = thumbs(sub, mine.frames, path.join(sub, "thumbs"));
  const frames = [...(rootOk ? root.frames.map((f) => frameData(f, "../", "../thumbs/")) : []), ...mine.frames.map((f) => frameData(f, "", "thumbs/"))];
  const groups = [...(rootOk ? root.provenance.groups : []), ...mine.provenance.groups];
  const data = { title: `${mine.provenance.runId} + ${out}`, groups, frames, comparisons: comparisons || listComparisons(sub), rootManifestSha256: rootSha };
  fs.writeFileSync(path.join(sub, "index.html"), page(data));
  console.log(`combined index: ${out}/index.html (groups ${groups.join(", ")}; ${frames.length} frames, ${n} thumbnails of its own; root manifest ${rootSha ? rootSha.slice(0, 12) : "none"})`);
  return { frames: frames.length, rootSha, groups };
}

/** the page: data inline, no request off disk */
function page(data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="screens-root-manifest-sha256" content="${data.rootManifestSha256 || ""}">
<title>Screens: ${escapeHtml(data.title)}</title>
<style>
:root { color-scheme: light dark; --bg: #f4f4f1; --fg: #1d1d1b; --mut: #6b6b66; --line: #d9d9d3; --card: #fff; --hi: #e8590c; --bad: #c92a2a; --ok: #2b8a3e; }
@media (prefers-color-scheme: dark) { :root { --bg: #131313; --fg: #ededea; --mut: #9a9a94; --line: #2c2c2a; --card: #1c1c1b; } }
* { box-sizing: border-box; }
body { margin: 0; font: 13px/1.4 -apple-system, "Segoe UI", system-ui, sans-serif; background: var(--bg); color: var(--fg); }
header { position: sticky; top: 0; z-index: 5; background: var(--bg); border-bottom: 1px solid var(--line); padding: 10px 14px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
header h1 { font-size: 14px; margin: 0 12px 0 0; }
select, input, button { font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
button { cursor: pointer; }
#count { color: var(--mut); margin-left: auto; }
#grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; padding: 14px; }
.tile { background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; cursor: pointer; }
.tile.sel { outline: 2px solid var(--hi); }
.tile img { width: 100%; display: block; aspect-ratio: 16/10; object-fit: cover; object-position: top; background: var(--line); }
.tile .cap { padding: 6px 8px; font-size: 11px; color: var(--mut); word-break: break-all; }
.tile .cap b { color: var(--fg); font-size: 12px; }
.badge { display: inline-block; border-radius: 9px; padding: 0 6px; font-size: 10px; margin-right: 3px; background: var(--line); color: var(--fg); }
.badge.w { background: #f59f00; color: #000; } .badge.f { background: var(--bad); color: #fff; } .badge.ok { background: var(--ok); color: #fff; } .badge.d { background: var(--bad); color: #fff; }
#view { display: none; padding: 14px; }
#view.on { display: block; } #grid.off { display: none; }
.vrow { display: flex; gap: 12px; overflow-x: auto; margin-bottom: 18px; }
.vcell { flex: 0 0 auto; width: min(46vw, 720px); background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
.vcell .meta { font-size: 11px; color: var(--mut); margin-bottom: 6px; }
.shot { position: relative; }
.shot img { width: 100%; display: block; cursor: zoom-in; }
.shot .box { position: absolute; border: 2px solid var(--bad); background: rgba(201,42,42,.08); pointer-events: none; }
.shot .box span { position: absolute; top: -16px; left: -2px; background: var(--bad); color: #fff; font-size: 10px; padding: 0 3px; white-space: nowrap; }
.find { font-size: 11px; margin: 6px 0 0; padding-left: 16px; } .find li { color: var(--mut); }
.mark { display: flex; gap: 6px; margin-top: 6px; } .mark input { flex: 1; }
#zoom { position: fixed; inset: 0; background: rgba(0,0,0,.85); overflow: auto; display: none; z-index: 20; cursor: zoom-out; }
#zoom img { display: block; margin: 0 auto; }
#cmp { padding: 0 14px; }
.cmp { display: inline-block; margin-right: 10px; }
</style></head>
<body>
<header>
  <h1 id="title"></h1>
  <span id="filters"></span>
  <label><input type="checkbox" id="warn"> warnings only</label>
  <button id="export" title="Save the ok and defect marks with their notes to a file">Export notes</button>
  <span id="count"></span>
</header>
<div id="cmp"></div>
<div id="grid"></div>
<div id="view"></div>
<div id="zoom"></div>
<script id="data" type="application/json">${json}</script>
<script>
(() => {
  const D = JSON.parse(document.getElementById('data').textContent);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const KEY = 'screens-notes:' + D.title;
  let notes = {};
  try { notes = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { notes = {}; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch (e) { /* private window */ } };
  $('#title').textContent = D.title;
  const F = [['g', 'group'], ['s', 'state'], ['l', 'layer'], ['la', 'language'], ['m', 'mode'], ['pa', 'palette'], ['p', 'profile'], ['w', 'window']];
  const sel = {};
  $('#filters').innerHTML = F.map(([k, label]) => {
    const vals = [...new Set(D.frames.map((f) => f[k]))].sort();
    return '<select data-k="' + k + '" title="' + label + '"><option value="">' + label + ': all</option>' + vals.map((v) => '<option>' + esc(v) + '</option>').join('') + '</select>';
  }).join(' ');
  document.querySelectorAll('#filters select').forEach((s) => { s.onchange = () => { sel[s.dataset.k] = s.value; draw(); }; });
  $('#warn').onchange = draw;
  const warns = (f) => Object.keys(f.checks).length;
  let shown = [], cur = 0;
  function draw() {
    shown = D.frames.filter((f) => F.every(([k]) => !sel[k] || f[k] === sel[k]) && (!$('#warn').checked || warns(f) || f.fatal.length));
    cur = Math.min(cur, Math.max(0, shown.length - 1));
    $('#grid').innerHTML = shown.map((f, i) => '<div class="tile' + (i === cur ? ' sel' : '') + '" data-i="' + i + '">'
      + (f.thumb ? '<img loading="lazy" alt="" src="' + esc(f.thumb) + '">' : '<div style="aspect-ratio:16/10;display:grid;place-items:center">no picture</div>')
      + '<div class="cap"><b>' + esc(f.s) + '</b> ' + esc([f.l, f.p, f.w, f.pa + '-' + f.m, f.la, f.tb].join(' · ')) + '<br>'
      + (f.fatal.length ? '<span class="badge f">' + esc(f.fatal.join(', ')) + '</span>' : '')
      + (warns(f) ? '<span class="badge w">' + warns(f) + ' warning' + (warns(f) > 1 ? 's' : '') + '</span>' : '')
      + (notes[f.id] ? '<span class="badge ' + (notes[f.id].v === 'ok' ? 'ok' : 'd') + '">' + esc(notes[f.id].v) + '</span>' : '')
      + (f.vol ? '<span class="badge">volatile</span>' : '') + '</div></div>').join('');
    $('#count').textContent = shown.length + ' of ' + D.frames.length + ' frames';
    document.querySelectorAll('.tile').forEach((t) => { t.onclick = () => { cur = +t.dataset.i; open(shown[cur]); }; });
  }
  const order = (a, b) => (a.l + a.p + a.w + a.pa).localeCompare(b.l + b.p + b.w + b.pa) || (a.m + a.la).localeCompare(b.m + b.la);
  function shot(f, src) {
    const [W, H] = (f.w || '1x1').split('x').map(Number);
    let boxes = '';
    for (const [k, list] of Object.entries(f.boxes || {})) for (const b of list) boxes += '<div class="box" style="left:' + (100 * b[0] / W) + '%;top:' + (100 * b[1] / H) + '%;width:' + (100 * b[2] / W) + '%;height:' + (100 * b[3] / H) + '%"><span>' + esc(k) + '</span></div>';
    return '<div class="shot"><img alt="" src="' + esc(src) + '" data-full="' + esc(src) + '">' + (f.k === 'part' ? '' : boxes) + '</div>';
  }
  function open(f) {
    if (!f) return;
    const same = D.frames.filter((x) => x.g === f.g && x.s === f.s).sort(order);
    const rows = {};
    for (const x of same) (rows[[x.l, x.p, x.w, x.pa, x.tb].join(' · ')] = rows[[x.l, x.p, x.w, x.pa, x.tb].join(' · ')] || []).push(x);
    $('#view').innerHTML = '<p><button id="back">Back (Esc)</button> <b>' + esc(f.g + ' / ' + f.s) + '</b></p>' + Object.entries(rows).map(([k, list]) =>
      '<div class="meta">' + esc(k) + '</div><div class="vrow">' + list.map((x) => '<div class="vcell' + (x.id === f.id ? ' sel' : '') + '"><div class="meta">' + esc(x.m + ' · ' + x.la + (x.px ? ' · ' + x.px : '')) + '</div>'
        + (x.file ? shot(x, x.file) + x.parts.map((p) => shot(x, p)).join('') : '<p>no picture: ' + esc(x.reason || x.fatal.join(', ')) + '</p>')
        + (warns(x) ? '<ul class="find">' + Object.entries(x.checks).map(([c, v]) => '<li><b>' + esc(c) + '</b>: ' + esc([].concat(v).slice(0, 6).join('; ')) + '</li>').join('') + '</ul>' : '')
        + '<div class="mark"><button data-v="ok" data-id="' + esc(x.id) + '">ok</button><button data-v="defect" data-id="' + esc(x.id) + '">defect</button><input placeholder="note" data-id="' + esc(x.id) + '" value="' + esc(notes[x.id] ? notes[x.id].note : '') + '"></div></div>').join('') + '</div>').join('');
    $('#grid').classList.add('off'); $('#view').classList.add('on'); window.scrollTo(0, 0);
    $('#back').onclick = close;
    document.querySelectorAll('.mark button').forEach((b) => { b.onclick = () => { const n = notes[b.dataset.id] || { note: '' }; n.v = b.dataset.v; notes[b.dataset.id] = n; save(); b.parentNode.querySelectorAll('button').forEach((x) => { x.style.fontWeight = x === b ? '700' : ''; }); }; });
    document.querySelectorAll('.mark input').forEach((i) => { i.onchange = () => { const n = notes[i.dataset.id] || { v: 'defect' }; n.note = i.value; notes[i.dataset.id] = n; save(); }; });
    document.querySelectorAll('.shot img').forEach((im) => { im.onclick = () => zoom(im.dataset.full); });
  }
  function close() { $('#view').classList.remove('on'); $('#grid').classList.remove('off'); draw(); }
  function zoom(src) { $('#zoom').innerHTML = '<img alt="" src="' + esc(src) + '">'; $('#zoom').style.display = 'block'; }
  $('#zoom').onclick = () => { $('#zoom').style.display = 'none'; };
  $('#export').onclick = () => {
    const blob = new Blob([JSON.stringify({ run: D.title, notes }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'screens-notes-' + D.title + '.json'; a.click();
  };
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if ($('#zoom').style.display === 'block') { if (e.key === 'Escape') $('#zoom').style.display = 'none'; return; }
    if ($('#view').classList.contains('on')) { if (e.key === 'Escape') close(); if (e.key === 'ArrowRight' || e.key === 'j') { cur = Math.min(shown.length - 1, cur + 1); open(shown[cur]); } if (e.key === 'ArrowLeft' || e.key === 'k') { cur = Math.max(0, cur - 1); open(shown[cur]); } return; }
    const cols = Math.max(1, Math.round($('#grid').clientWidth / 232));
    const mv = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, j: 1, k: -1 }[e.key];
    if (mv) { cur = Math.max(0, Math.min(shown.length - 1, cur + mv)); draw(); const t = document.querySelector('.tile.sel'); if (t) t.scrollIntoView({ block: 'nearest' }); e.preventDefault(); }
    if (e.key === 'Enter') open(shown[cur]);
  });
  $('#cmp').innerHTML = (D.comparisons || []).length ? '<p>Comparisons: ' + D.comparisons.map((c) => '<a class="cmp" href="' + esc(c.href) + '">' + esc(c.baseline) + '</a> ' + esc(JSON.stringify(c.counts || {})) ).join(' ') + '</p>' : '';
  draw();
})();
</script>
</body></html>
`;
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

module.exports = { buildRoot, buildCombined, thumb, page };
