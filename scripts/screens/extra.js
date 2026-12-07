/* An extra scenario file (S9 of the screens runbook): `--extra <file>` captures that file's group, and
 * nothing else, into its own subfolder of the run, `<run>/<group.out>/`.
 *
 * Trust: the file is code the runner runs with its own rights; these checks bound what the runner
 * writes and serves on its behalf, not what its own code does. Run only a file you would run as a
 * script. The guards are in place before it loads.
 *
 *   - the file's canonical path is outside this repo; refused when CI or GITHUB_ACTIONS is set
 *   - identity: SHA-256 over the file, every input (its path as listed and its content), the
 *     provenance and the contract number; every frame entry carries it
 *   - one group, one subfolder: `out` may not name another entry of the run, differ from one only by
 *     letter case, or be a link; no other subfolder may carry the same group id
 *   - --resume continues a subfolder only with the same identity (else: what changed, exit 3);
 *     --recapture captures the group anew into a staging folder beside the run and publishes it only
 *     when it passed, under a run lock; an interrupted replacement is recovered on the next invocation
 *   - nothing of it enters the root: after the run folder and the identity part of its run.json are
 *     made, no root file, root index or root thumbnail changes */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..", "..");
const plan = require("./plan");
const output = require("./output");
const sandbox = require("./sandbox");
const ledger = require("./ledger");

const err3 = (m) => Object.assign(new Error(m), { exit: 3 });

/** the extra file, checked and loaded (after the guards), with its inputs and identity */
function loadExtra(file) {
  const real = sandbox.canonical(path.resolve(file));
  if (sandbox.inside(real, ROOT)) throw err3(`--extra ${real} is inside this repo`);
  if (!fs.existsSync(real) || !fs.statSync(real).isFile()) throw err3(`--extra ${real} is not a file`);
  const g = plan.loadFile(real, "extra");
  const base = path.dirname(real);
  const inputs = (g.group.inputs || []).map((p) => ({ listed: String(p), file: sandbox.canonical(path.resolve(base, String(p))) }));
  for (const i of inputs) if (!fs.existsSync(i.file) || !fs.statSync(i.file).isFile()) throw err3(`input ${i.listed} of the extra file is not a file`);
  let preludePath = null;
  if (g.module.prelude) {
    preludePath = sandbox.canonical(path.resolve(base, g.module.prelude));
    if (!inputs.some((i) => i.file === preludePath)) throw err3(`the prelude ${g.module.prelude} is not one of the file's inputs`);
  }
  // static served files must be its own inputs (or the sandbox, checked when served)
  const own = new Set(inputs.map((i) => i.file));
  const checkRoutes = (map, where) => {
    for (const [key, h] of Object.entries(map || {})) {
      require("./filter").keyMatcher(key);   // an https key that is no external fixture is exit 3 here
      if (h && typeof h === "object" && h.file && !own.has(sandbox.canonical(path.resolve(base, h.file)))) throw err3(`${where} ${key}: { file } ${h.file} is not one of the file's inputs`);
    }
  };
  checkRoutes(g.module.routes, "route");
  for (const [n, b] of Object.entries(g.boots || {})) checkRoutes(b.routes, `boot ${n} route`);
  for (const s of g.states) checkRoutes(s.routes, `state ${s.id} route`);
  const identity = identityOf(real, inputs, g.group.provenance);
  return { ...g, real, inputs, preludePath, identity, out: g.group.out };
}

function identityOf(file, inputs, provenance) {
  const h = crypto.createHash("sha256");
  h.update("contract " + plan.CONTRACT + "\0");
  h.update(fs.readFileSync(file));
  for (const i of inputs) { h.update("\0input " + i.listed + "\0"); h.update(fs.readFileSync(i.file)); }
  h.update("\0provenance " + JSON.stringify(provenance === undefined ? null : provenance));
  return h.digest("hex");
}
/** what changed between a recorded identity record and the current file */
function changes(rec, x) {
  const out = [];
  const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  if (rec.fileSha256 !== sha(x.real)) out.push("the extra file");
  const before = new Map((rec.inputs || []).map((i) => [i.listed, i.sha256]));
  for (const i of x.inputs) if (before.get(i.listed) !== sha(i.file)) out.push(`the input ${i.listed}`);
  for (const k of before.keys()) if (!x.inputs.some((i) => i.listed === k)) out.push(`the input ${k} (gone)`);
  if (JSON.stringify(rec.provenance === undefined ? null : rec.provenance) !== JSON.stringify(x.group.provenance === undefined ? null : x.group.provenance)) out.push("the provenance");
  return out.length ? out : ["the contract or the identity record"];
}
function identityRecord(x) {
  const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  return { identity: x.identity, fileSha256: sha(x.real), inputs: x.inputs.map((i) => ({ listed: i.listed, sha256: sha(i.file) })), provenance: x.group.provenance === undefined ? null : x.group.provenance, contract: plan.CONTRACT };
}

/** the subfolder rules: returns its path; exit 3 on a clash */
function checkSub(runDir, x) {
  const sub = path.join(runDir, x.out);
  for (const e of fs.readdirSync(runDir)) {
    const p = path.join(runDir, e);
    const st = fs.lstatSync(p);
    const r = st.isDirectory() ? output.readJson(path.join(p, "run.json")) : null;
    const marked = r && r.kind === "extra" && r.out === e;
    if (e === x.out) {
      if (st.isSymbolicLink()) throw err3(`${x.out} in the run folder is a link`);
      if (!marked) throw err3(`${x.out} names an entry of the run folder that is not this group's subfolder`);
      if (r.group !== x.id) throw err3(`${x.out} is the subfolder of the group ${r.group}, not ${x.id}`);
    } else if (e.toLowerCase() === x.out.toLowerCase()) throw err3(`${x.out} differs from the entry ${e} only by letter case`);
    else if (marked && r.group === x.id) throw err3(`the subfolder ${e} carries the group ${x.id} already`);
  }
  return sub;
}

/** after the folder is made: inside the canonical run folder, not a link */
function checkMade(runDir, dir) {
  const st = fs.lstatSync(dir);
  if (st.isSymbolicLink() || !sandbox.inside(dir, runDir) || sandbox.canonical(dir) === sandbox.canonical(runDir)) throw err3(`${dir} does not lie inside the run folder`);
}

const lockOf = (runDir) => runDir + ".lock";
/** an interrupted replacement: put the last verified subfolder back */
function recover(runDir, out) {
  const lock = lockOf(runDir);
  if (!fs.existsSync(lock)) return null;
  const info = output.readJson(path.join(lock, "info.json"), {});
  let alive = false;
  try { process.kill(info.pid, 0); alive = true; } catch (e) { alive = e.code === "EPERM"; }
  if (alive) throw err3(`${path.basename(runDir)} is busy: another invocation is publishing into it`);
  const sub = path.join(runDir, out);
  if (info.previous && fs.existsSync(info.previous)) {
    if (fs.existsSync(sub)) fs.rmSync(sub, { recursive: true, force: true });
    fs.renameSync(info.previous, sub);
  }
  if (info.staging) fs.rmSync(info.staging, { recursive: true, force: true });
  fs.rmSync(lock, { recursive: true, force: true });
  return "recovered the last verified subfolder after an interrupted replacement";
}

async function capture(a, electron) {
  const { app } = electron;
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw err3("--extra is refused in CI (CI or GITHUB_ACTIONS is set)");
  if (a.group && a.group !== "") { /* --group is implied: checked against the file's id below */ }
  const t0 = Date.now();
  const info = output.gitInfo();
  const out = a.out || process.env.DJHQ_SCREENS_OUT;
  if (!out && !a.resume) throw Object.assign(new Error("a new run needs --out <dir> (or DJHQ_SCREENS_OUT)"), { exit: 2 });
  let outReal = null;
  if (!a.resume) { const c = output.checkOut(out); if (c.error) throw err3(c.error); outReal = c.path; }
  const scale = Number(process.env.DJHQ_SCREENS_SCALE) || 2;
  const chromium = require("./chromium");
  const ready = chromium.install(electron, {});
  require("./commands").guardsNode();
  await ready;
  const pre = require("./preflight");
  const n = await pre.nodeHalf();
  await app.whenReady();
  chromium.afterReady(electron);
  const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
  const c = await pre.chromiumHalf(electron, SC_PARTITION);
  console.log(pre.line(n, c));
  if (!n.ok || !c.ok) return 3;
  const x = loadExtra(a.extra);
  if (a.group && a.group !== x.id) throw Object.assign(new Error(`--group ${a.group} with --extra: the file's group is ${x.id}`), { exit: 2 });
  const sel = plan.selection({ ...a, group: x.id });
  const frames = plan.planFrames([x], sel);
  plan.checkIds(frames);

  // the run: an existing one (resume) or a new one (only its folder and the identity part of run.json)
  let runDir, run;
  if (a.resume) {
    runDir = path.resolve(a.resume);
    run = output.readJson(path.join(runDir, "run.json"));
    if (!run) throw err3(`${runDir} has no run.json`);
    const now = { commit: info.commit, diffHash: info.diffHash, platform: process.platform, scale };
    const diff = ["commit", "diffHash", "platform", "scale"].filter((k) => String(run[k]) !== String(now[k]));
    if (diff.length) throw err3(`--resume refused: ${diff.map((k) => `${k} ${run[k]} → ${now[k]}`).join(", ")}`);
  }
  // every check of the subfolder before anything is written
  let sub, subRun = null, prior = null;
  if (a.resume) {
    const note = recover(runDir, x.out);
    if (note) console.log(note);
    sub = checkSub(runDir, x);
    subRun = fs.existsSync(sub) ? output.readJson(path.join(sub, "run.json")) : null;
    if (subRun && subRun.identity !== x.identity) {
      if (!a.recapture) { console.error(`extra: the identity changed: ${changes(subRun.identityRecord || {}, x).join(", ")}; nothing written (--recapture captures the group anew)`); return 3; }
      prior = subRun;
    }
  }
  if (!a.resume) {
    runDir = output.newRunDir(outReal, info.short);
    run = { runId: path.basename(runDir), commit: info.commit, dirty: info.dirty, diffHash: info.diffHash, platform: process.platform, scale, contract: plan.CONTRACT, invocations: [] };
    output.writeJson(path.join(runDir, "run.json"), run);
    sub = checkSub(runDir, x);
  }
  // where this invocation writes: the subfolder, or a staging folder beside the run (recapture)
  const staging = prior ? path.join(path.dirname(runDir), `${path.basename(runDir)}.${x.out}.staging-${process.pid}`) : null;
  const target = staging || sub;
  const fresh = !fs.existsSync(target);
  fs.mkdirSync(target, { recursive: true });
  if (!staging) checkMade(runDir, target);
  let manifest = !prior && !fresh ? output.readJson(path.join(target, "manifest.json")) : null;
  const rec = identityRecord(x);
  manifest = manifest || { provenance: { kind: "extra", runId: run.runId, groups: [x.id], out: x.out, contract: plan.CONTRACT, identity: x.identity }, frames: [], totals: {} };
  subRun = (!prior && subRun) || { kind: "extra", group: x.id, out: x.out, runId: run.runId, identity: x.identity, identityRecord: rec, invocations: [], replaced: prior ? [...(prior.replaced || []), { identity: prior.identity, at: new Date().toISOString() }] : [] };
  output.writeJson(path.join(target, "run.json"), subRun);
  const done = new Set(manifest.frames.filter((f) => f.ok).map((f) => f.id));
  const todo = frames.filter((f) => !done.has(f.id));
  const firstOf = new Set();
  for (const f of frames) { const k = `${f.state}/${f.lang}`; if (!firstOf.has(k)) { firstOf.add(k); f.attribution = true; } }
  console.log(`extra ${x.id}: ${frames.length} frames planned, ${todo.length} to capture, into ${staging ? "a staging folder (recapture)" : x.out + "/"}`);
  const inv = { n: subRun.invocations.length + 1, args: process.argv.slice(2).filter((s) => s !== "--worker"), file: x.real, selection: sel, start: new Date().toISOString() };

  const results = new Map();
  let fatal = 0, sb = null, verdicts = [];
  try {
    if (todo.length) sb = sandbox.take({ purpose: "extra" });
    const byProfile = new Map();
    for (const f of todo) { if (!byProfile.has(f.profile)) byProfile.set(f.profile, []); byProfile.get(f.profile).push(f); }
    for (const [profile, list] of byProfile) {
      const profiles = require("./profiles");
      const P = sb.paths(profile);
      const built = await profiles.build(profile, P.home);
      fs.writeFileSync(path.join(sb.profileDir(profile), "profile.json"), JSON.stringify({ name: profile, clock: built.clock, cases: built.cases }));
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      sandbox.applyEnv(sb, profile, env);
      env.TZ = "UTC";
      const cfg = { sandbox: sb.dir, profile, scale, outDir: target, commit: info.commit, invocation: inv.n, windows: Number(a.windows) || 4,
        frames: list.map((f) => ({ ...f, attribution: !!f.attribution })),
        groups: [{ file: x.real, kind: "extra", inputs: x.inputs.map((i) => i.file), preludePath: x.preludePath }] };
      const cfgFile = path.join(sb.dir, `worker-${profile}.json`);
      fs.writeFileSync(cfgFile, JSON.stringify(cfg));
      const r = await require("./commands").runWorker(cfgFile, env, (ev) => {
        if (ev.type === "frame") { results.set(ev.id, ev); if (!ev.ok) console.log(`  FAIL ${ev.id}: ${ev.fatal.join(", ")}${ev.reason ? " (" + ev.reason + ")" : ""}${ev.errors ? " " + ev.errors.map((e) => e.text.split("\n")[0]).join(" | ") : ""}`); }
        else if (ev.type === "verdict") verdicts.push(ev.verdict);
        else if (ev.type === "fatal") { console.error(`  worker: ${ev.text}`); fatal = Math.max(fatal, ev.exit || 1); }
        else if (ev.type === "log") console.log(`  ${ev.text}`);
        else if (ev.type === "group-failed") console.log(`  FAIL group ${ev.group}: ${ev.reason}`);
      }, a);
      if (r.code && !fatal) fatal = r.code === 3 ? 3 : 1;
    }
  } finally { if (sb) { try { sandbox.remove(sb); } catch (e) { console.error("sandbox: " + e.message); } } }
  for (const v of verdicts) ledger.absorb(v);

  const byId = new Map(manifest.frames.map((f) => [f.id, f]));
  for (const f of todo) {
    const ev = results.get(f.id);
    const main = ev && (ev.files || []).find((y) => y.part === 1);
    byId.set(f.id, { id: f.id, group: f.group, state: f.state, kind: f.kind, layer: f.layer, profile: f.profile, window: f.window, palette: f.palette, mode: f.mode, lang: f.lang,
      titlebar: f.titlebar, file: f.file, invocation: inv.n, identity: x.identity, ok: !!(ev && ev.ok), assert: !!(ev && ev.assert), fatal: ev ? ev.fatal : ["not-run"],
      ...(main ? { size: main.size, sha256: main.sha256 } : {}), parts: ev ? (ev.files || []).filter((y) => y.part > 1) : [],
      ...(ev && ev.checks ? { checks: ev.checks } : {}), ...(ev && ev.boxes ? { boxes: ev.boxes } : {}), ...(ev && ev.reason ? { reason: ev.reason } : {}),
      ...(ev && ev.strings ? { strings: ev.strings } : {}), ...(ev && ev.added ? { added: ev.added } : {}), ...(ev && ev.attribution ? { attribution: ev.attribution } : {}),
      ...(ev && ev.volatile ? { volatile: ev.volatile } : {}) });
  }
  manifest.frames = [...byId.values()].sort((p, q) => (p.id < q.id ? -1 : 1));
  manifest.totals = require("./commands").recount(manifest.frames);
  const verdict = ledger.verdict();
  const failed = manifest.frames.filter((f) => !f.ok);
  inv.end = new Date().toISOString();
  inv.traffic = { pass: verdict.pass, fixtures: verdict.fixtures, probes: verdict.probes, unexpected: verdict.unexpected };
  let code = fatal === 3 ? 3 : (fatal || failed.length || verdict.unexpected) ? 1 : 0;
  inv.exit = code;
  subRun.invocations.push(inv);
  output.writeJson(path.join(target, "manifest.json"), manifest);
  output.writeJson(path.join(target, "run.json"), subRun);
  output.writeJson(path.join(target, "lint.json"), { totals: require("./commands").lintTotals(manifest.frames), traffic: { ...verdict, line: ledger.verdictLine(verdict) },
    failed: failed.map((f) => ({ id: f.id, fatal: f.fatal, reason: f.reason })) });
  output.writeJson(path.join(target, "coverage.json"), coverageOf(x, subRun, manifest));

  // a recapture: published only when it passed, under the run lock; the prior result stays otherwise
  if (staging) {
    if (code !== 0) {
      fs.rmSync(staging, { recursive: true, force: true });
      console.log(`extra: the recapture failed; the previous ${x.out}/ (identity ${prior.identity.slice(0, 12)}) is kept`);
      return code;
    }
    const lock = lockOf(runDir);
    try { fs.mkdirSync(lock); } catch { throw err3(`${path.basename(runDir)} is busy`); }
    const previous = path.join(path.dirname(runDir), `${path.basename(runDir)}.${x.out}.previous-${process.pid}`);
    fs.writeFileSync(path.join(lock, "info.json"), JSON.stringify({ pid: process.pid, previous, staging }));
    fs.renameSync(sub, previous);
    fs.renameSync(staging, sub);
    checkMade(runDir, sub);
    fs.rmSync(previous, { recursive: true, force: true });
    fs.rmSync(lock, { recursive: true, force: true });
    console.log(`extra: ${x.out}/ replaced (identity ${prior.identity.slice(0, 12)} → ${x.identity.slice(0, 12)})`);
  }
  if (a.compare) {
    const res = require("./compare").compareDirs(path.resolve(a.compare), sub, {});
    if (a["fail-on-change"] && (res.counts.changed + res.counts.onlyBaseline + res.counts.onlyOther) && !code) code = 1;
  }
  require("./index-page").buildCombined(runDir, x.out);
  const mine = manifest.frames.filter((f) => f.invocation === inv.n && f.size);
  const files = mine.reduce((m, f) => m + 1 + (f.parts || []).length, 0);
  console.log(`failed: ${failed.length}`);
  console.log(ledger.verdictText(verdict));
  console.log(`extra sample: ${mine.length} frames, ${files} files, ${((Date.now() - t0) / 1000).toFixed(1)} s (reported apart, never added to this repo's totals)`);
  console.log(`run folder: ${runDir}`);
  return code;
}

/** the extra group's coverage: its scope and items, and its own keys (the dictionary delta) */
function coverageOf(x, subRun, manifest) {
  const cov = require("./coverage").compute({ groups: [x], run: subRun, manifest, exclusions: [] });
  const reach = require("./reach").classify();
  const own = new Set(), replaced = new Set(), proven = new Set();
  for (const f of manifest.frames) {
    for (const a of f.added || []) for (const k of a.keys) { own.add(k); if (reach.all.has(k)) replaced.add(k); }
    for (const k of (f.strings && f.strings.proven) || []) proven.add(k);
  }
  cov.strings = { own: [...own].sort(), proven: [...own].filter((k) => proven.has(k)).sort(), replaced: [...replaced].sort() };
  return cov;
}

/** V8: the rows V2 to V6 for the subfolder, planned from the given file; the identity; the combined index */
async function verifyExtra(a, runDir, run, diffs) {
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw err3("--extra is refused in CI (CI or GITHUB_ACTIONS is set)");
  const x = loadExtra(a.extra);
  const sub = path.join(runDir, x.out);
  const subRun = output.readJson(path.join(sub, "run.json"));
  if (!subRun || subRun.kind !== "extra") { diffs.push(`V8: ${x.out}/ is not this group's subfolder`); return null; }
  if (subRun.identity !== x.identity) throw err3(`V8: the extra identity differs (${changes(subRun.identityRecord || {}, x).join(", ")})`);
  const manifest = output.readJson(path.join(sub, "manifest.json"), { frames: [] });
  const r = require("./verify").checkManifest({ dir: sub, rel: x.out, manifest, lint: output.readJson(path.join(sub, "lint.json")), coverage: output.readJson(path.join(sub, "coverage.json")),
    run: subRun, groups: { groups: [x] }, diffs, kind: "extra", outName: x.out });
  const noId = manifest.frames.filter((f) => f.identity !== x.identity);
  if (noId.length) diffs.push(`V8: ${noId.length} frame(s) do not carry the identity`);
  const idx = path.join(sub, "index.html");
  const rootFile = path.join(runDir, "manifest.json");
  const meta = fs.existsSync(idx) ? (/name="screens-root-manifest-sha256" content="([0-9a-f]*)"/.exec(fs.readFileSync(idx, "utf8")) || [])[1] : null;
  const want = fs.existsSync(rootFile) ? crypto.createHash("sha256").update(fs.readFileSync(rootFile)).digest("hex") : "";
  if (meta == null) diffs.push(`V8: ${x.out}/index.html is missing`);
  else if (meta !== want) diffs.push(`V8: ${x.out}/index.html was built from another root manifest`);
  return `extra ${x.id}: ${r.frames} frames in ${x.out}/, identity ${x.identity.slice(0, 12)}`;
}

module.exports = { capture, verifyExtra, loadExtra, identityOf };
