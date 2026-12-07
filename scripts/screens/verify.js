/* --verify <folder> [--extra <file>] [--expect-selection ci-windows[-<n>]] (S12.1 of the screens
 * runbook). Reads only: no window, no capture, nothing written. Exit 0 when every row holds; 1 with
 * each difference printed; 3 when the run cannot be judged here (another commit, another diff, an
 * extra identity that differs, a run that is busy). */
"use strict";
const fs = require("fs");
const path = require("path");
const plan = require("./plan");
const output = require("./output");

/** the CI capture's exact selection: frames come from macOS (local runs) and Windows (CI) only.
 *  `ci-windows` is all of `core`; `ci-windows-<n>` is shard n of plan.js CI_SHARDS (its groups, `core`) */
const EXPECT = {
  "ci-windows": { platform: "win32", selection: { layer: ["core"], lang: null, mode: null, kind: null } },
  ...Object.fromEntries(plan.CI_SHARDS.map((groups, i) => [`ci-windows-${i + 1}`, { platform: "win32", selection: { layer: ["core"], group: [...groups] } }])),
};
const ALL = { lang: ["en", "pl"], mode: ["light", "dark"] };

/** a selection with sorted lists, and a list that names every value read as "all" */
function normalise(sel) {
  const out = {};
  for (const k of ["state", "group", "layer", "lang", "mode", "profile", "window", "kind"]) {
    let v = sel && sel[k] ? [...sel[k]].sort() : null;
    if (v && ALL[k] && ALL[k].every((x) => v.includes(x)) && v.length === ALL[k].length) v = null;
    out[k] = v;
  }
  return out;
}

function findRun(folder) {
  const f = path.resolve(folder);
  if (fs.existsSync(path.join(f, "run.json"))) return f;
  const subs = fs.existsSync(f) ? fs.readdirSync(f).filter((d) => fs.existsSync(path.join(f, d, "run.json"))) : [];
  if (subs.length === 1) return path.join(f, subs[0]);
  throw Object.assign(new Error(`${f} is not a run folder and holds ${subs.length} of them`), { exit: 3 });
}

function walkPngs(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkPngs(p, base, out);
    else if (e.name.endsWith(".png")) out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

/** the rows V2 to V6 for one manifest (the root's, or an extra subfolder's) */
function checkManifest({ dir, rel, manifest, lint, coverage, run, groups, diffs, kind, outName }) {
  const invs = (run.invocations || []);
  // V2: planned ids from the checked-out scenario files and the recorded selections
  const planned = new Map();
  for (const inv of invs) {
    let gs = groups.groups;
    if (inv.fixtures && inv.fixtures.length) gs = plan.loadGroups({ fixtures: inv.fixtures }).groups;
    for (const f of plan.planFrames(gs, inv.selection || {})) planned.set(f.id, f);
  }
  const have = new Set((manifest.frames || []).map((f) => f.id));
  const missingIds = [...planned.keys()].filter((id) => !have.has(id));
  const extraIds = [...have].filter((id) => !planned.has(id));
  if (missingIds.length) diffs.push(`V2 ${rel}: ${missingIds.length} planned frame(s) not in the manifest: ${missingIds.slice(0, 5).join(", ")}`);
  if (extraIds.length) diffs.push(`V2 ${rel}: ${extraIds.length} frame(s) in the manifest not planned: ${extraIds.slice(0, 5).join(", ")}`);
  // V3: files, sizes, hashes; no stray picture in a group folder
  const listed = new Set();
  for (const f of manifest.frames || []) {
    const parts = [{ file: f.file, size: f.size, sha256: f.sha256 }, ...(f.parts || [])];
    for (const p of parts) {
      if (p.size == null) continue;
      listed.add(p.file);
      const fp = path.join(dir, p.file);
      if (!fs.existsSync(fp)) { diffs.push(`V3 ${rel}: ${p.file} is missing`); continue; }
      const st = fs.statSync(fp);
      if (st.size !== p.size) diffs.push(`V3 ${rel}: ${p.file} has ${st.size} bytes, recorded ${p.size}`);
      else if (output.sha256File(fp) !== p.sha256) diffs.push(`V3 ${rel}: ${p.file} differs from its recorded SHA-256`);
    }
  }
  const groupsHere = new Set((manifest.frames || []).map((f) => f.group));
  for (const g of groupsHere) for (const p of walkPngs(path.join(dir, g), dir)) if (!listed.has(p)) diffs.push(`V3 ${rel}: ${p} is not in the manifest`);
  // V4: assert held, no fatal check, no unexpected traffic
  const bad = (manifest.frames || []).filter((f) => !f.assert || !f.ok);
  if (bad.length) diffs.push(`V4 ${rel}: ${bad.length} frame(s) failed: ${bad.slice(0, 5).map((f) => f.id + " (" + (f.fatal || []).join(",") + ")").join("; ")}`);
  const fatal = lint && lint.totals && lint.totals.fatal ? Object.values(lint.totals.fatal).reduce((a, b) => a + b, 0) : null;
  if (fatal == null) diffs.push(`V4 ${rel}: lint.json has no totals`);
  else if (fatal) diffs.push(`V4 ${rel}: lint.json counts ${fatal} fatal entries`);
  if (!lint || !lint.traffic || lint.traffic.unexpected !== 0) diffs.push(`V4 ${rel}: the traffic verdict is not "unexpected 0"`);
  // V5: totals recount; only the selected layers
  const re = require("./commands").recount(manifest.frames || []);
  if (JSON.stringify(re) !== JSON.stringify(manifest.totals)) diffs.push(`V5 ${rel}: totals differ from a recount`);
  const selLayers = new Set([...planned.values()].map((f) => f.layer));
  for (const l of Object.keys(re)) if (!selLayers.has(l)) diffs.push(`V5 ${rel}: layer ${l} has frames but was not selected`);
  // V6: coverage scope and uncaptured items
  if (coverage) {
    const fx = invs.find((i) => i.fixtures && i.fixtures.length);
    const covGroups = fx ? plan.loadGroups({ fixtures: fx.fixtures }).groups : groups.groups;
    const cov = require("./coverage").compute({ groups: covGroups, run, manifest, exclusions: coverage.exclusions || [], strings: null });
    if (JSON.stringify(cov.scope.selections) !== JSON.stringify(coverage.scope && coverage.scope.selections)) diffs.push(`V6 ${rel}: coverage scope differs from the recorded selections`);
    if (!!(coverage.scope && coverage.scope.full) !== cov.scope.full) diffs.push(`V6 ${rel}: coverage claims full ${coverage.scope && coverage.scope.full}, the selections give ${cov.scope.full}`);
    const unc = (cov.uncaptured || []).map((u) => u.item).sort();
    const missingCovers = new Set(cov.missing.flatMap((m) => m.covers || []));
    const strays = unc.filter((u) => !missingCovers.has(u));
    if (strays.length) diffs.push(`V6 ${rel}: uncaptured items not on the missing list: ${strays.slice(0, 5).join(", ")}`);
    if (JSON.stringify((coverage.uncaptured || []).map((u) => u.item).sort()) !== JSON.stringify(unc)) diffs.push(`V6 ${rel}: recorded uncaptured items differ from a recount`);
  } else diffs.push(`V6 ${rel}: no coverage.json`);
  void kind; void outName;
  return { planned, frames: (manifest.frames || []).length, totals: re, missing: coverage ? (coverage.missing || []).length : 0, full: !!(coverage && coverage.scope && coverage.scope.full) };
}

async function verify(a) {
  const runDir = findRun(a.verify);
  const lock = runDir + ".lock";
  if (fs.existsSync(lock)) throw Object.assign(new Error(`${path.basename(runDir)} is busy (a replacement is being published)`), { exit: 3 });
  const run = output.readJson(path.join(runDir, "run.json"));
  const info = output.gitInfo();
  // V1: this commit, this diff, this contract
  if (run.commit !== info.commit) throw Object.assign(new Error(`V1: the run is of ${run.commit}, the checkout is ${info.commit}: it cannot be judged here`), { exit: 3 });
  if ((run.diffHash || null) !== (info.diffHash || null)) throw Object.assign(new Error(`V1: the tree's diff hash ${info.diffHash} differs from the run's ${run.diffHash}`), { exit: 3 });
  if (run.contract !== plan.CONTRACT) throw Object.assign(new Error(`V1: contract ${run.contract} is not ${plan.CONTRACT}`), { exit: 3 });
  require("./commands").guardsNode();
  const groups = plan.loadGroups({});
  const diffs = [];
  const manifest = output.readJson(path.join(runDir, "manifest.json"), null) || { provenance: { kind: "repo", runId: run.runId, groups: [] }, frames: [], totals: {} };
  // a run that holds only an extra group has no root manifest: its root rows have nothing to check
  const rootless = !(run.invocations || []).length && !fs.existsSync(path.join(runDir, "manifest.json"));
  const r = rootless ? { frames: 0, totals: {}, missing: 0, full: false } : checkManifest({ dir: runDir, rel: ".", manifest, lint: output.readJson(path.join(runDir, "lint.json")), coverage: output.readJson(path.join(runDir, "coverage.json")),
    run, groups, diffs, kind: "repo" });
  if (!rootless && (!manifest.provenance || manifest.provenance.kind !== "repo" || manifest.provenance.runId !== run.runId)) diffs.push("V7: the root manifest's provenance does not fit this run");
  // V7: separation
  const extras = require("./extra-check").separation(runDir, run, manifest, diffs);
  // V8: an extra group
  let extraResult = null;
  if (a.extra) extraResult = await require("./extra").verifyExtra(a, runDir, run, diffs);
  // CI expectations: an independent, exact selection
  if (a["expect-selection"]) {
    const e = EXPECT[a["expect-selection"]];
    if (!e) throw Object.assign(new Error(`--expect-selection ${a["expect-selection"]} is not one of ${Object.keys(EXPECT).join(", ")}`), { exit: 2 });
    const caps = (run.invocations || []);
    if (run.platform !== e.platform) diffs.push(`expect ${a["expect-selection"]}: the run's platform is ${run.platform}, not ${e.platform}`);
    if (caps.length !== 1) diffs.push(`expect ${a["expect-selection"]}: ${caps.length} capture invocations, want exactly 1`);
    for (const inv of caps) {
      if (inv.fixtures) diffs.push(`expect ${a["expect-selection"]}: invocation ${inv.n} captured fixture groups`);
      const got = normalise(inv.selection), want = normalise({ ...e.selection });
      if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`expect ${a["expect-selection"]}: invocation ${inv.n} selected ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }
    if (extras.length) diffs.push(`expect ${a["expect-selection"]}: extra subfolders ${extras.join(", ")}`);
    if (fs.existsSync(path.join(runDir, "native"))) diffs.push(`expect ${a["expect-selection"]}: native pictures`);
    if (!r.frames) diffs.push(`expect ${a["expect-selection"]}: no frames`);
  }
  if (diffs.length) { for (const d of diffs) console.log("  " + d); console.log(`verify: ${diffs.length} difference(s)`); return 1; }
  console.log(`verify: ok, ${r.frames} frames, ${r.missing} declared omissions, scope ${r.full ? "full" : "partial"}`);
  for (const [l, v] of Object.entries(r.totals)) console.log(`  ${l}: ${v.states} states, ${v.logicalFrames} logical frames, ${v.files} files`);
  if (extraResult) console.log(extraResult);
  return 0;
}

module.exports = { verify, normalise, findRun, checkManifest, EXPECT };
