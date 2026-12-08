/* npm run test:screens-ui, shown paths (S16, fixtures/zpaths.js): rows SP1 to SP3 and the finding
 * sandbox-path in one run; SP4, the same state captured in two different slots and compared; SP6, the
 * visible app (stub entry) is not translated. SP5 and SP7 are in npm run test:screens. */
"use strict";
const fs = require("fs");
const path = require("path");

function run({ ok, section, runner, OUT, ROOT }) {
  section("shown paths: SP1 to SP4, SP6");
  const base = ["--fixture", "zpaths", "--layer", "core", "--lang", "en", "--mode", "light"];
  const r = runner(["--out", OUT, ...base, "--state", "SP1,SP2,SP3,SP-leak"]);
  ok(r.code === 0, `the shown path fixtures ran (exit ${r.code})\n${r.out.slice(-1500)}`);
  for (const id of ["SP1", "SP2", "SP3"]) {
    const x = r.rows.find((y) => y.id === id);
    ok(x && x.ok, `${id}: ${x ? x.detail : "not reported"}`);
  }
  if (r.runDir) {
    // the finding sandbox-path: on the frame with a real path typed past the filter, never fatal, and on no other
    const m = JSON.parse(fs.readFileSync(path.join(r.runDir, "manifest.json"), "utf8"));
    const withIt = m.frames.filter((f) => f.checks && f.checks["sandbox-path"]).map((f) => f.state);
    const leak = m.frames.find((f) => f.state === "SP-leak");
    ok(JSON.stringify(withIt) === JSON.stringify(["SP-leak"]) && leak.ok, `sandbox-path: only on SP-leak, not fatal: ${JSON.stringify(withIt)} ${JSON.stringify(leak && leak.checks)}`);
  }
  // SP4: the first run takes a slot; this process holds the lowest free one, so the second takes another
  const out4 = path.join(OUT, "sp4");
  const a = runner(["--out", out4, ...base, "--state", "SP4"]);
  const sandbox = require(path.join(ROOT, "scripts", "screens", "sandbox"));
  const held = sandbox.take({ purpose: "test-sp4" });
  let b;
  try { b = runner(["--out", out4, ...base, "--state", "SP4"]); } finally { sandbox.remove(held); }
  const slot = (x) => (x.rows.find((y) => y.id === "SP4-slot") || {}).detail;
  ok(a.code === 0 && b.code === 0 && a.runDir && b.runDir, `SP4: both captures ran (exit ${a.code}, ${b.code})\n${b.out.slice(-800)}`);
  ok(slot(a) && slot(b) && slot(a) !== slot(b), `SP4: two different slots (${slot(a)}, ${slot(b)})`);
  if (a.runDir && b.runDir) {
    const c = runner(["--compare", a.runDir, "--against", b.runDir, "--fail-on-change", ...base, "--state", "SP4"]);
    ok(c.code === 0, `SP4: --compare --against --fail-on-change exits 0 (got ${c.code})\n${c.out.slice(-800)}`);
    const pick = (d) => { const m = JSON.parse(fs.readFileSync(path.join(d, "manifest.json"), "utf8")); return m.frames.find((f) => f.state === "SP4"); };
    const fa = pick(a.runDir), fb = pick(b.runDir);
    ok(fa && fb && fa.sha256 && fa.sha256 === fb.sha256, `SP4: byte-identical files (${fa && fa.sha256}, ${fb && fb.sha256})`);
  }
  // SP6: --app, stub entry: the app's own answer reaches its window with the sandbox's real paths
  const marker = path.join(OUT, "marker-sp6.json");
  const stub = path.join(ROOT, "scripts", "screens", "fixtures", "app-stub.js");
  const l = runner(["--app", "--entry", stub, "--marker", marker, "--stub-mode", "paths"]);
  const m = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, "utf8")) : null;
  const p = m && m.results && m.results.paths;
  ok(l.code === 0 && p && p.status === 200 && p.sandbox > 0 && p.shown === 0, `SP6: --app is not translated: ${JSON.stringify(p)} (exit ${l.code})`);
  console.log(`  SP1 to SP3 rows; SP4 slots ${slot(a)} and ${slot(b)}; SP6 ${JSON.stringify(p)}`);
}

module.exports = { run };
