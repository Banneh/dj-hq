/* Row V7 of --verify: separation. Every entry of the run folder is on the public list (S11), a group
 * folder of this repo, a marked extra subfolder or native/; each extra subfolder has a manifest whose
 * provenance fits it; no root file, root index or root thumbnail name holds a path under an extra
 * subfolder, a state id with an extra group's prefix, or an extra file's path. */
"use strict";
const fs = require("fs");
const path = require("path");
const output = require("./output");
const plan = require("./plan");

/** the marked extra subfolders of a run: [{ name, run }] */
function extraSubfolders(runDir) {
  const out = [];
  for (const e of fs.readdirSync(runDir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const r = output.readJson(path.join(runDir, e.name, "run.json"));
    if (r && r.kind === "extra" && r.out === e.name) out.push({ name: e.name, run: r });
  }
  return out;
}

function separation(runDir, run, manifest, diffs) {
  const extras = extraSubfolders(runDir);
  const allowed = new Set([...output.PUBLIC, ...output.ALSO, ...plan.REPO_GROUPS, ...(manifest.provenance && manifest.provenance.groups || [])]);
  for (const e of fs.readdirSync(runDir)) {
    if (allowed.has(e) || extras.some((x) => x.name === e)) continue;
    diffs.push(`V7: ${e} is on no list of the run folder`);
  }
  for (const x of extras) {
    const m = output.readJson(path.join(runDir, x.name, "manifest.json"));
    const p = m && m.provenance;
    if (!p || p.kind !== "extra" || p.out !== x.name || p.runId !== run.runId || p.identity !== x.run.identity) diffs.push(`V7: ${x.name}/manifest.json has no provenance that fits it`);
  }
  const needles = [];
  for (const x of extras) {
    needles.push(x.name + "/", x.run.group.toUpperCase() + "-");
    for (const inv of x.run.invocations || []) if (inv.file) needles.push(inv.file);
    if (x.run.file) needles.push(x.run.file);
  }
  if (needles.length) {
    for (const f of ["run.json", "manifest.json", "lint.json", "coverage.json", "index.html"]) {
      const fp = path.join(runDir, f);
      if (!fs.existsSync(fp)) continue;
      const text = fs.readFileSync(fp, "utf8");
      for (const n of needles) if (text.includes(n)) diffs.push(`V7: ${f} names ${n}`);
    }
    const thumbs = path.join(runDir, "thumbs");
    const walk = (d) => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else for (const n of needles) if (path.relative(thumbs, p).includes(n.replace(/\/$/, ""))) diffs.push(`V7: thumbs/${path.relative(thumbs, p)} names ${n}`); } };
    walk(thumbs);
  }
  return extras.map((x) => x.name);
}

module.exports = { separation, extraSubfolders };
