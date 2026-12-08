/* Run comparison (S11 of the screens runbook). `--compare <baseline>` captures the selection into a new
 * run and compares it; with `--against <run>` nothing is captured and the two folders are compared.
 * Frames are matched by their full id inside the selected layers and reported as same, changed, only in
 * the baseline, only in the other; volatile frames are listed apart. Only the baseline frames inside the
 * newer run's selections count (a run of a few states against a full baseline). Results go to
 * compare/<baseline run id>/ of the newer run (for an extra group, under its subfolder): compare.json,
 * a diff image per changed frame, an index with a slider and changed-frames.txt, the list a review
 * gets (one line a state). The run folder takes no other file. The baseline is never written, and the
 * two folders must differ. `--fail-on-change` turns any result but "same" into exit 1. */
"use strict";
const fs = require("fs");
const path = require("path");
const { canonical } = require("./sandbox");
const output = require("./output");

/** the pictures of a frame: [main, parts…] as { file, sha256 } */
const pics = (f) => (f.size ? [{ file: f.file, sha256: f.sha256 }, ...(f.parts || []).map((p) => ({ file: p.file, sha256: p.sha256 }))] : []);

/** true when two PNGs hold the same pixels (an encoder may write the same pixels differently) */
function samePixels(a, b) {
  const { nativeImage } = require("electron");
  const x = nativeImage.createFromPath(a), y = nativeImage.createFromPath(b);
  const sx = x.getSize(), sy = y.getSize();
  if (sx.width !== sy.width || sx.height !== sy.height) return { same: false, why: `size ${sx.width}x${sx.height} / ${sy.width}x${sy.height}` };
  const bx = x.toBitmap(), by = y.toBitmap();
  const n = countChanged(bx, by);
  return { same: n === 0, pixels: n, size: sx, bx, by };
}
/** a channel that differs by at most this many levels is the same picture: the rasteriser rounds an
 *  edge or a soft shadow by one level now and then, from one run to the next */
const ROUNDING = 2;
/** pixel i (of BGRA bitmaps) changed, beyond rounding */
const pixelChanged = (bx, by, i) => Math.abs(bx[i] - by[i]) > ROUNDING || Math.abs(bx[i + 1] - by[i + 1]) > ROUNDING
  || Math.abs(bx[i + 2] - by[i + 2]) > ROUNDING || Math.abs(bx[i + 3] - by[i + 3]) > ROUNDING;
function countChanged(bx, by) {
  let n = 0;
  for (let i = 0; i < bx.length; i += 4) if (pixelChanged(bx, by, i)) n++;
  return n;
}
/** the newer picture dimmed, with every changed pixel in red */
function diffImage(r, out) {
  const { nativeImage } = require("electron");
  const d = Buffer.from(r.by);
  for (let i = 0; i < d.length; i += 4) {
    const changed = pixelChanged(r.bx, r.by, i);
    if (changed) { d[i] = 0; d[i + 1] = 0; d[i + 2] = 255; d[i + 3] = 255; }   // BGRA red
    else { d[i] = Math.round(d[i] * 0.35 + 166); d[i + 1] = Math.round(d[i + 1] * 0.35 + 166); d[i + 2] = Math.round(d[i + 2] * 0.35 + 166); }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, nativeImage.createFromBitmap(d, { width: r.size.width, height: r.size.height }).toPNG());
}

/** the frames a run captured: a test of a frame against the selections of its invocations (every frame
 *  passes when the run records none) */
const SEL_KEYS = ["state", "group", "layer", "lang", "mode", "profile", "window", "kind"];
function selectedBy(run) {
  const sels = ((run && run.invocations) || []).map((i) => i.selection).filter(Boolean);
  if (!sels.length) return () => true;
  return (f) => sels.some((s) => SEL_KEYS.every((k) => !s[k] || !s[k].length || s[k].includes(f[k])));
}

/** the list for review (D21 of the screens runbook): one line a state, with its group and its number of
 *  frames: changed, new (only in the other run), gone (only in the baseline), volatile (not compared) */
const CHANGED_LIST = "changed-frames.txt";
function changedList(res, nf, bf) {
  const lines = [];
  const add = (what, ids, frames) => {
    const per = new Map();
    for (const id of ids) {
      const f = frames.get(id) || {};
      const k = `${f.group || "?"} ${f.state || id}`;
      per.set(k, (per.get(k) || 0) + 1);
    }
    for (const [k, n] of [...per].sort((a, b) => a[0].localeCompare(b[0]))) lines.push(`${what.padEnd(8)} ${k}: ${n}`);
  };
  add("changed", res.changed.map((c) => c.id), nf);
  add("new", res.onlyOther, nf);
  add("gone", res.onlyBaseline, bf);
  add("volatile", res.volatile, nf);
  return `# frames of ${res.other || "this run"} against ${res.baseline} (state: frames)\n${lines.join("\n")}${lines.length ? "\n" : ""}`;
}

/** compare the manifest at `baseDir` (baseline) with the one at `newDir`; writes under `newDir/compare/<id>/`:
 *  compare.json, index.html, the diff pictures and changed-frames.txt */
function compareDirs(baseDir, newDir, { layers = null, label } = {}) {
  if (canonical(baseDir) === canonical(newDir)) throw Object.assign(new Error("the baseline and the other run are the same folder"), { exit: 2 });
  const B = output.readJson(path.join(baseDir, "manifest.json"));
  const N = output.readJson(path.join(newDir, "manifest.json"));
  if (!B || !N) throw Object.assign(new Error("both folders need a manifest.json"), { exit: 2 });
  const sel = layers || [...new Set(N.frames.map((f) => f.layer))];
  // a run of a few states (D21: only the states a change touches) is compared with those states of a full
  // baseline: a baseline frame outside every selection the other run captured is not "only in the baseline"
  const inScope = selectedBy(output.readJson(path.join(newDir, "run.json")));
  const bf = new Map(B.frames.filter((f) => sel.includes(f.layer) && inScope(f)).map((f) => [f.id, f]));
  const nf = new Map(N.frames.filter((f) => sel.includes(f.layer)).map((f) => [f.id, f]));
  const baseId = B.provenance && B.provenance.runId ? B.provenance.runId + (B.provenance.kind === "extra" ? "-" + B.provenance.out : "") : path.basename(baseDir);
  const outDir = path.join(newDir, "compare", baseId);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const res = { baseline: baseId, other: N.provenance && N.provenance.runId, layers: sel, same: [], changed: [], onlyBaseline: [], onlyOther: [], volatile: [] };
  for (const [id, f] of nf) {
    const b = bf.get(id);
    if (!b) { res.onlyOther.push(id); continue; }
    if (f.volatile || b.volatile) { res.volatile.push(id); continue; }
    const P = pics(f), Q = pics(b);
    if (P.length !== Q.length || !P.length) { res.changed.push({ id, why: `${Q.length} picture(s) / ${P.length}` }); continue; }
    let changed = null;
    for (let i = 0; i < P.length; i++) {
      if (output.sha256File(path.join(baseDir, Q[i].file)) === output.sha256File(path.join(newDir, P[i].file))) continue;   // the files, not their records
      const r = samePixels(path.join(baseDir, Q[i].file), path.join(newDir, P[i].file));
      if (!r.same) {
        const diff = path.join(outDir, P[i].file);
        if (r.bx) diffImage(r, diff);
        changed = { id, part: i + 1, why: r.why || `${r.pixels} pixel(s)`, diff: r.bx ? path.relative(outDir, diff).split(path.sep).join("/") : null,
          base: path.relative(outDir, path.join(baseDir, Q[i].file)).split(path.sep).join("/"), other: path.relative(outDir, path.join(newDir, P[i].file)).split(path.sep).join("/") };
        break;
      }
    }
    if (changed) res.changed.push(changed); else res.same.push(id);
  }
  for (const id of bf.keys()) if (!nf.has(id)) res.onlyBaseline.push(id);
  res.counts = { same: res.same.length, changed: res.changed.length, onlyBaseline: res.onlyBaseline.length, onlyOther: res.onlyOther.length, volatile: res.volatile.length };
  output.writeJson(path.join(outDir, "compare.json"), res);
  fs.writeFileSync(path.join(outDir, "index.html"), comparePage(res));
  fs.writeFileSync(path.join(outDir, CHANGED_LIST), changedList(res, nf, bf));
  console.log(`compare ${label || ""}against ${baseId}: same ${res.counts.same}, changed ${res.counts.changed}, only in the baseline ${res.counts.onlyBaseline}, only in the other ${res.counts.onlyOther}, volatile ${res.counts.volatile}`);
  for (const c of res.changed) console.log(`  changed ${c.id}${c.part > 1 ? " part " + c.part : ""}: ${c.why}`);
  for (const id of res.onlyBaseline) console.log(`  only in the baseline ${id}`);
  for (const id of res.onlyOther) console.log(`  only in the other ${id}`);
  return res;
}

function comparePage(res) {
  const json = JSON.stringify(res).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Compare with ${res.baseline}</title>
<style>body{margin:0;font:13px/1.4 -apple-system,"Segoe UI",system-ui,sans-serif;padding:14px}li{cursor:pointer;margin:2px 0}.sl{position:relative;display:inline-block;max-width:100%}
.sl img{display:block;max-width:90vw}.sl .top{position:absolute;inset:0;overflow:hidden;width:50%}.sl .top img{max-width:none}input[type=range]{width:90vw}</style></head><body>
<h3>Compared with ${res.baseline}</h3><p id="c"></p><ul id="l"></ul><div id="v"></div>
<script id="d" type="application/json">${json}</script><script>
const R = JSON.parse(document.getElementById('d').textContent);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
document.getElementById('c').textContent = JSON.stringify(R.counts);
document.getElementById('l').innerHTML = R.changed.map((c, i) => '<li data-i="' + i + '">' + esc(c.id) + ' (' + esc(c.why) + ')</li>').join('')
  + R.onlyBaseline.map((id) => '<li>only in the baseline: ' + esc(id) + '</li>').join('') + R.onlyOther.map((id) => '<li>only in the other: ' + esc(id) + '</li>').join('');
document.querySelectorAll('li[data-i]').forEach((li) => { li.onclick = () => { const c = R.changed[+li.dataset.i];
  document.getElementById('v').innerHTML = '<p>' + esc(c.id) + '</p><div class="sl"><img src="' + esc(c.other) + '"><div class="top"><img src="' + esc(c.base) + '"></div></div><br><input type="range" min="0" max="100" value="50"><p>changed pixels:</p>' + (c.diff ? '<img style="max-width:90vw" src="' + esc(c.diff) + '">' : '');
  const top = document.querySelector('.sl .top'), w = document.querySelector('.sl img').clientWidth; document.querySelector('.sl .top img').style.width = w + 'px';
  document.querySelector('input[type=range]').oninput = (e) => { top.style.width = e.target.value + '%'; }; }; });
</script></body></html>`;
}

/** --compare <baseline> --against <run> [--fail-on-change]: nothing captured */
async function compareOnly(a) {
  const base = path.resolve(a.compare), other = path.resolve(a.against);
  const res = compareDirs(base, other, {});
  try { require("./index-page").buildRoot(other); } catch (e) { if (!/provenance/.test(e.message)) throw e; }
  const changed = res.counts.changed + res.counts.onlyBaseline + res.counts.onlyOther;
  return a["fail-on-change"] && changed ? 1 : 0;
}

module.exports = { compareDirs, compareOnly, countChanged, ROUNDING };
