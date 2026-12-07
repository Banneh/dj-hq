/* npm run test:screens-ui, the contract with an extra scenario file (rows X1 to X5, K4 and V8 of the
 * screens runbook), on a copy of scripts/screens/fixtures/extra-sample.js and its two inputs made
 * outside the repo. */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/** path, size and SHA-256 of every file under `dir`, leaving out `skip` (a top-level entry) */
function listing(dir, skip) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), rel = path.relative(dir, p);
      if (skip && rel.split(path.sep)[0] === skip) continue;
      if (e.isSymbolicLink()) { out.push(`${rel} link`); continue; }
      if (e.isDirectory()) walk(p);
      else { const b = fs.readFileSync(p); out.push(`${rel} ${b.length} ${crypto.createHash("sha256").update(b).digest("hex")}`); }
    }
  };
  walk(dir);
  return out.join("\n");
}

function run({ ok, section, runner, OUT, ROOT }) {
  section("extra scenario file: X1 to X5, K4, V8");
  const src = path.join(ROOT, "scripts", "screens", "fixtures");
  const X = path.join(OUT, "xs");
  const copy = (name, edit) => {
    const dir = path.join(X, name);
    fs.mkdirSync(path.join(dir, "extra-sample"), { recursive: true });
    for (const f of ["ui.js", "ui.css"]) fs.copyFileSync(path.join(src, "extra-sample", f), path.join(dir, "extra-sample", f));
    let text = fs.readFileSync(path.join(src, "extra-sample.js"), "utf8");
    if (edit) text = edit(text);
    fs.writeFileSync(path.join(dir, "extra-sample.js"), text);
    return path.join(dir, "extra-sample.js");
  };
  const file = copy("main");
  const sel = ["--lang", "en", "--mode", "light"];
  const out1 = path.join(OUT, "x1");

  // X5 (first half) and X1: a repo invocation, then the extra file into the same run
  const repo = runner(["--out", out1, "--fixture", "zlife", "--state", "LC-ID1", "--layer", "core", ...sel]);
  ok(repo.code === 0 && repo.runDir, `a repo invocation to start the run (exit ${repo.code})`);
  if (!repo.runDir) return;
  const runDir = repo.runDir;
  // in CI an extra file is refused before it loads (a public repo's artifacts can be downloaded): that
  // refusal is the row there, for a capture and for --verify; the rows below need a run outside CI
  if (process.env.CI || process.env.GITHUB_ACTIONS) {
    const before0 = listing(runDir);
    const c = runner(["--extra", file, "--resume", runDir, ...sel]);
    const v = runner(["--verify", runDir, "--extra", file]);
    const refused = (r) => r.code === 3 && /--extra is refused in CI/.test(r.out);
    ok(refused(c) && refused(v) && listing(runDir) === before0 && !fs.existsSync(path.join(runDir, "xsample")),
      `CI: --extra is refused for a capture (exit ${c.code}) and for --verify (exit ${v.code}), the run folder unchanged`);
    console.log("  CI: --extra refused (capture and --verify), the run folder unchanged; X1 to X5, K4 and V8 run outside CI");
    return;
  }
  const before = listing(runDir, "xsample");
  const e1 = runner(["--extra", file, "--resume", runDir, ...sel]);
  ok(e1.code === 0, `X1: the extra file ran (exit ${e1.code})\n${e1.out.slice(-1500)}`);
  const hooks = [...e1.out.matchAll(/XHOOK (\w+)/g)].map((m) => m[1]);
  const order = hooks.filter((h, i) => i === 0 || h !== hooks[i - 1]);
  ok(order[0] === "setupRun" && order[1] === "setupWindow" && order.includes("setupDocument") && order.includes("enter") &&
    order[order.length - 2] === "teardownWindow" && order[order.length - 1] === "teardownRun", "X1: the hook order follows the contract: " + order.join(" → "));
  ok(/XROW reload ok/.test(e1.out), "X1: reload, prelude, served script and transform: " + ((/XROW reload \S+ (.*)/.exec(e1.out) || [])[1] || ""));
  const sub = path.join(runDir, "xsample");
  const m1 = fs.readFileSync(path.join(sub, "manifest.json"), "utf8");
  const e1b = runner(["--extra", file, "--resume", runDir, ...sel]);
  ok(e1b.code === 0 && /0 to capture/.test(e1b.out) && fs.readFileSync(path.join(sub, "manifest.json"), "utf8").includes(JSON.parse(m1).frames[0].sha256),
    `X1: the second invocation captures nothing and keeps every frame (exit ${e1b.code})`);
  // X5: separation, both ways
  ok(listing(runDir, "xsample") === before, "X5: the run folder without xsample/ is byte for byte the same after the extra invocation");
  for (const f of ["run.json", "manifest.json", "lint.json", "coverage.json", "index.html"]) {
    const p = path.join(runDir, f);
    if (!fs.existsSync(p)) continue;
    const t = fs.readFileSync(p, "utf8");
    ok(!/XSAMPLE|xsample/.test(t) && !t.includes(file), `X5: ${f} names neither XSAMPLE nor the extra file`);
  }
  const gen = fs.readdirSync(path.join(ROOT, "docs", "generated")).map((f) => fs.readFileSync(path.join(ROOT, "docs", "generated", f), "utf8")).join("\n");
  ok(!/XSAMPLE|xsample/.test(gen), "X5: docs/generated names no XSAMPLE");
  const comb = fs.readFileSync(path.join(sub, "index.html"), "utf8");
  ok(/"zlife"/.test(comb) && /"xsample"/.test(comb), "X5: xsample/index.html lists the repo group and xsample");
  const subBefore = listing(sub);
  const repo2 = runner(["--resume", runDir, "--fixture", "zlife", "--state", "LC-2", "--layer", "core", ...sel]);
  ok(repo2.code === 0 && listing(sub) === subBefore && !/xsample/i.test(fs.readFileSync(path.join(runDir, "index.html"), "utf8")),
    `X5: a later repo invocation leaves xsample/ the same and its index lists no xsample (exit ${repo2.code})`);
  // K4
  const cov = JSON.parse(fs.readFileSync(path.join(sub, "coverage.json"), "utf8"));
  ok(JSON.stringify(cov.strings && cov.strings.own) === JSON.stringify(["xsample.note", "xsample.title"]), "K4: the extra coverage holds exactly its two keys: " + JSON.stringify(cov.strings));
  ok(!fs.readFileSync(path.join(runDir, "coverage.json"), "utf8").includes("xsample."), "K4: the root coverage holds none of them");
  // V8 (the combined index is rebuilt by an extra invocation after the repo one)
  const e1c = runner(["--extra", file, "--resume", runDir, ...sel]);
  const v = runner(["--verify", runDir, "--extra", file]);
  ok(e1c.code === 0 && v.code === 0, `V8: --verify --extra passes (exit ${v.code})\n${v.out.slice(-1200)}`);

  // X2: each refusal is exit 3 and writes nothing
  const outs = path.join(OUT, "x2");
  fs.mkdirSync(outs, { recursive: true });
  const refuse = (label, args, env) => {
    const pre = listing(outs) + "\n" + listing(runDir);
    const r = runner(args, { env });
    ok(r.code === 3 && listing(outs) + "\n" + listing(runDir) === pre, `X2: ${label} is exit 3 and writes nothing (exit ${r.code}): ${(/screens: (.*)/.exec(r.out) || [])[1] || r.out.slice(-300)}`);
  };
  refuse("out reserved", ["--extra", copy("reserved-out", (t) => t.replace('out: "xsample"', 'out: "pls"')), "--out", outs, ...sel]);
  refuse("out ../x", ["--extra", copy("dotdot", (t) => t.replace('out: "xsample"', 'out: "../x"')), "--out", outs, ...sel]);
  fs.symlinkSync(OUT, path.join(runDir, "xlink"), "junction");
  refuse("out a link leaving the run folder", ["--extra", copy("link", (t) => t.replace('out: "xsample"', 'out: "xlink"').replace(/id: "xsample"/, 'id: "xlink"').replace(/XSAMPLE-/g, "XLINK-")), "--resume", runDir, ...sel]);
  fs.unlinkSync(path.join(runDir, "xlink"));
  refuse("a reserved group id", ["--extra", copy("reserved-id", (t) => t.replace(/id: "xsample"/, 'id: "txt"')), "--out", outs, ...sel]);
  refuse("a state id with another group's prefix", ["--extra", copy("prefix", (t) => t.replace('id: "XSAMPLE-PART"', 'id: "PLS-PART"')), "--out", outs, ...sel]);
  refuse("--extra inside the repo", ["--extra", path.join(src, "extra-sample.js"), "--out", outs, ...sel]);
  refuse("--extra with CI=true", ["--extra", file, "--out", outs, ...sel], { CI: "true" });
  refuse("a { file } outside the inputs", ["--extra", copy("file", (t) => t.replace('{ file: input("ui.css")', `{ file: ${JSON.stringify(path.join(ROOT, "package.json"))}`)), "--out", outs, ...sel]);
  refuse("an https route key that is no external fixture", ["--extra", copy("https", (t) => t.replace('"GET /api/xsample/data"', '"GET https://example.invalid/x"')), "--out", outs, ...sel]);

  // X4: another group id with the same out; the same group id with another out
  refuse("another group id with the same out", ["--extra", copy("other-id", (t) => t.replace(/id: "xsample"/, 'id: "xother"').replace(/XSAMPLE-/g, "XOTHER-")), "--resume", runDir, ...sel]);
  refuse("the same group id with another out", ["--extra", copy("other-out", (t) => t.replace('out: "xsample"', 'out: "xsample2"')), "--resume", runDir, ...sel]);

  // X3: one byte of an input changed; then --recapture; a failing recapture keeps the prior result
  const subNow = listing(sub);
  fs.appendFileSync(path.join(path.dirname(file), "extra-sample", "ui.css"), " ");
  const r3 = runner(["--extra", file, "--resume", runDir, ...sel]);
  ok(r3.code === 3 && /the input extra-sample\/ui\.css/.test(r3.out) && listing(sub) === subNow, `X3: a changed input is exit 3 naming it, the subfolder untouched (exit ${r3.code})`);
  const r3b = runner(["--extra", file, "--resume", runDir, "--recapture", ...sel]);
  const sr = JSON.parse(fs.readFileSync(path.join(sub, "run.json"), "utf8"));
  ok(r3b.code === 0 && sr.replaced && sr.replaced.length === 1 && /replaced/.test(r3b.out), `X3: --recapture captures the group anew and notes one replaced identity (exit ${r3b.code})`);
  const good = listing(sub);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("assert: hasCard },\n  ],", "assert: async () => \"XSAMPLE fails on purpose\" },\n  ],"));
  const r3c = runner(["--extra", file, "--resume", runDir, "--recapture", ...sel]);
  ok(r3c.code === 1 && listing(sub) === good && !fs.readdirSync(path.dirname(runDir)).some((e) => /staging|previous|\.lock$/.test(e)),
    `X3: a failed recapture leaves the prior result intact and no staging behind (exit ${r3c.code})`);
  console.log(`  X1 hooks ${order.join(" → ")}; X2, X4 refusals; X3 recapture; X5 separation; K4 ${JSON.stringify(cov.strings && cov.strings.own)}; V8 ${v.code}`);
}

module.exports = { run };
