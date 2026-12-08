/* npm run test:screens-ui, string coverage (fixtures/zkeys.js): rows K1 to K3, the clip finding, and the
 * attribution render's proof that its marks change neither the visible text nor its placement (a bidi
 * text and a clipped label, compared node by node). */
"use strict";
const fs = require("fs");
const path = require("path");

function run({ ok, section, runner, OUT }) {
  section("strings: K1 to K3, clip, attribution marks keep text and layout");
  const r = runner(["--out", OUT, "--fixture", "zkeys,zlife", "--group", "zkeys", "--state", "K1,K2,K-bidi,K-off","--lang", "en", "--mode", "light"]);
  ok(r.code === 0, `the string fixtures ran (exit ${r.code})\n${r.out.slice(-1500)}`);
  if (!r.runDir) return;
  const m = JSON.parse(fs.readFileSync(path.join(r.runDir, "manifest.json"), "utf8"));
  const cov = JSON.parse(fs.readFileSync(path.join(r.runDir, "coverage.json"), "utf8"));
  const fr = (state) => m.frames.find((f) => f.state === state && f.layer === "core");
  const has = (f, k, what) => !!(f && f.strings && (f.strings[what] || []).includes(k));
  const k1 = fr("K1"), k2 = fr("K2"), kb = fr("K-bidi");
  ok(has(k1, "zk.same1", "proven") && !has(k1, "zk.same2", "proven") && has(k1, "zk.same2", "picked") && has(k1, "zk.same2", "matched"),
    "K1: the visible key is proven; its twin, looked up and removed, is picked and matched, not proven");
  ok(["zk.off", "zk.title", "zk.replaced"].every((k) => has(k2, k, "picked") && !has(k2, k, "proven")) && has(k2, "zk.ok", "proven"),
    "K2: offscreen, title-only and replaced keys are picked, not proven");
  ok(kb && kb.attribution && kb.attribution.ok && has(kb, "zk.bidi", "proven") && has(kb, "zk.clip", "proven"),
    "attribution: the bidi text and the clipped label render with the same text and layout, and are proven: " + JSON.stringify(kb && kb.attribution));
  ok(kb && kb.checks && (kb.checks.clip || []).some((x) => x.includes("zkc")), "the clipped label is flagged clip: " + JSON.stringify(kb && kb.checks));
  const ko = fr("K-off"), off = (ko && ko.checks && ko.checks.offscreen) || [];
  ok(off.some((x) => x.includes("zk-float")) && off.some((x) => x.includes("zk-edge")) && !off.some((x) => /zk-flow|zk-parked|zk-cut/.test(x)),
    "offscreen: the floating menu and the fixed button past the edge are flagged; the menus in the scrolling flow, the parked button and the button cut inside the window are not: " + JSON.stringify(off));
  ok(cov.scope.full === false && cov.complete === true && cov.outOfSelection.includes("zlife:item") && cov.outOfSelection.includes("zk:fail"),
    "K3: a run of one group and one layer: full false, complete true for its scope, other items out of selection");
  // K3: a state whose assert fails: no picture, the item uncaptured, exit 1
  const f = runner(["--out", OUT, "--fixture", "zkeys", "--state", "K3-fail", "--layer", "core", "--lang", "en", "--mode", "light"]);
  const fm = f.runDir && JSON.parse(fs.readFileSync(path.join(f.runDir, "manifest.json"), "utf8"));
  const fc = f.runDir && JSON.parse(fs.readFileSync(path.join(f.runDir, "coverage.json"), "utf8"));
  const ff = fm && fm.frames[0];
  ok(f.code === 1 && ff && !ff.assert && !ff.size && !fs.existsSync(path.join(f.runDir, ff.file)) && fc.uncaptured.some((u) => u.item === "zk:fail"),
    `K3: a failed assert writes no picture and leaves its item uncaptured (exit ${f.code})`);
  console.log(`  K1, K2, K3, clip and the attribution proof checked; proven in the run: ${cov.strings ? cov.strings.proven : "?"}`);
}

module.exports = { run };
