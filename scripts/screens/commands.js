/* The runner's commands: --list, --doctor and a capture (with --resume, --extra, --compare). */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const plan = require("./plan");
const output = require("./output");
const sandbox = require("./sandbox");
const ledger = require("./ledger");

function guardsNode() {
  const egress = require("./egress");
  egress.install({ extraBinaries: [...egress.appBinaries(ROOT), { file: process.execPath, reason: "the runner's own capture workers (this Electron binary)" }] });
  require("./dbguard").install();
}

/** --list [--json]: the planned frames; no window, no sandbox */
async function list(a) {
  guardsNode();
  const { groups, extra } = plan.loadGroups({ fixtures: a.fixture ? a.fixture.split(",") : [], extra: a.extra ? path.resolve(a.extra) : null });
  const sel = plan.selection(a);
  const gs = extra ? [extra] : groups;
  const frames = plan.planFrames(gs, sel);
  plan.checkIds(frames);
  const t = plan.totals(frames);
  const states = new Set(frames.map((f) => f.group + "/" + f.state));
  if (a.json) {
    process.stdout.write(JSON.stringify({ frames: frames.map((f) => f.id), totals: t, states: states.size, missing: plan.missingIn(gs, sel).map((m) => m.id) }, null, 1) + "\n");
    return 0;
  }
  console.log(`manifest: ${states.size} states in ${new Set(frames.map((f) => f.group)).size} groups, ${frames.length} logical frames`);
  for (const g of gs) {
    const n = g.states.filter((s) => frames.some((f) => f.group === g.id && f.state === s.id));
    if (n.length) console.log(`  ${g.id}: ${n.map((s) => s.id).join(", ")}`);
  }
  for (const [l, v] of Object.entries(t)) console.log(`  layer ${l}: ${v.states} states, ${v.logicalFrames} logical frames`);
  const miss = plan.missingIn(gs, sel);
  if (miss.length) console.log(`  missing (${miss.length}): ${miss.map((m) => m.id).join(", ")}`);
  return 0;
}

/** --doctor: sandbox paths, guards, preflight */
async function doctor(a, electron) {
  const { app } = electron;
  const chromium = require("./chromium");
  const ready = chromium.install(electron, {});
  guardsNode();
  const sb = sandbox.take({ purpose: "doctor" });
  try {
    const env = { ...process.env };
    const p = sandbox.applyEnv(sb, "typical", env);
    console.log(`sandbox: ${sb.dir}`);
    const rows = { home: env.HOME, USERPROFILE: env.USERPROFILE, APPDATA: env.APPDATA, LOCALAPPDATA: env.LOCALAPPDATA, ...Object.fromEntries(Object.keys(p.xdg).map((k) => [k, env[k]])),
      "data folder (DJHQ_DATA_DIR)": env.DJHQ_DATA_DIR, "rekordbox master.db (DJHQ_RB_DB)": env.DJHQ_RB_DB, userData: p.userData, sessionData: p.sessionData };
    let allIn = true;
    for (const [k, v] of Object.entries(rows)) { const ok = sandbox.inside(v, sb.dir); allIn = allIn && ok; console.log(`  ${ok ? "inside " : "OUTSIDE"} ${k}: ${v}`); }
    const bad = sandbox.check(sb, { masterDb: env.DJHQ_RB_DB, homedir: env.HOME, dataDir: p.data, userData: p.userData, sessionData: p.sessionData }, { env });
    console.log(`sandbox guard: ${bad.length ? "REFUSED: " + bad.join("; ") : "ok"}`);
    await ready;
    const pre = require("./preflight");
    const n = await pre.nodeHalf();
    await app.whenReady();
    chromium.afterReady(electron);
    const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
    const c = await pre.chromiumHalf(electron, SC_PARTITION);
    console.log(pre.line(n, c));
    console.log(ledger.verdictLine());
    return !allIn || bad.length || !n.ok || !c.ok ? 3 : 0;
  } finally { sandbox.remove(sb); }
}

/** the identity fields of run.json that a --resume must match */
const IDENT = ["commit", "diffHash", "platform", "scale"];

async function capture(a, electron) {
  const { app } = electron;
  const t0 = Date.now();
  const extraFile = a.extra ? path.resolve(a.extra) : null;
  if (extraFile) return require("./extra").capture(a, electron);
  // git before the guards (they refuse child processes)
  const info = output.gitInfo();
  const out = a.out || process.env.DJHQ_SCREENS_OUT;
  if (!out && !a.resume) throw Object.assign(new Error("a new run needs --out <dir> (or DJHQ_SCREENS_OUT)"), { exit: 2 });
  let outReal = null;
  if (!a.resume) {
    const c = output.checkOut(out);
    if (c.error) throw Object.assign(new Error(c.error), { exit: 3 });
    outReal = c.path;
  }
  const scale = Number(process.env.DJHQ_SCREENS_SCALE) || 2;
  const chromium = require("./chromium");
  const ready = chromium.install(electron, {});
  guardsNode();
  await ready;
  const pre = require("./preflight");
  const n = await pre.nodeHalf();
  await app.whenReady();
  chromium.afterReady(electron);
  const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
  const c = await pre.chromiumHalf(electron, SC_PARTITION);
  console.log(pre.line(n, c));
  if (!n.ok || !c.ok) return 3;

  const fixtures = a.fixture ? a.fixture.split(",") : [];
  const { groups } = plan.loadGroups({ fixtures });
  const sel = plan.selection(a);
  const frames = plan.planFrames(groups, sel);
  plan.checkIds(frames);
  if (!frames.length) { console.log("nothing selected"); }

  // the run folder: new, or exactly the one to resume
  let runDir, run, manifest;
  if (a.resume) {
    runDir = path.resolve(a.resume);
    run = output.readJson(path.join(runDir, "run.json"));
    if (!run) throw Object.assign(new Error(`${runDir} has no run.json`), { exit: 3 });
    const now = { commit: info.commit, diffHash: info.diffHash, platform: process.platform, scale };
    const diff = IDENT.filter((k) => String(run[k]) !== String(now[k]));
    if (diff.length) throw Object.assign(new Error(`--resume refused: ${diff.map((k) => `${k} ${run[k]} → ${now[k]}`).join(", ")}`), { exit: 3 });
    manifest = output.readJson(path.join(runDir, "manifest.json"), null);
  } else {
    runDir = output.newRunDir(outReal, info.short);
    run = { runId: path.basename(runDir), commit: info.commit, dirty: info.dirty, diffHash: info.diffHash, platform: process.platform, scale, contract: plan.CONTRACT, invocations: [] };
    output.writeJson(path.join(runDir, "run.json"), run);
  }
  manifest = manifest || { provenance: { kind: "repo", runId: run.runId, groups: [], contract: plan.CONTRACT }, frames: [], totals: {} };
  const done = new Map(manifest.frames.filter((f) => f.ok).map((f) => [f.id, f]));
  const todo = frames.filter((f) => !done.has(f.id));
  // no planned file may overwrite one that exists
  for (const f of todo) {
    const fp = path.join(runDir, f.file);
    if (fs.existsSync(fp) && !manifest.frames.some((m) => m.id === f.id)) throw Object.assign(new Error(`${f.file} exists and is not this run's`), { exit: 3 });
  }
  // the attribution render rides on the first planned variant of each state and language (core first)
  const firstOf = new Set();
  for (const f of frames) {
    const k = `${f.group}/${f.state}/${f.lang}`;
    if (f.layer !== "sheets" && !firstOf.has(k)) { firstOf.add(k); f.attribution = true; }
  }
  console.log(`run: ${runDir}`);
  console.log(`planned: ${frames.length} frames, ${todo.length} to capture${done.size ? `, ${frames.length - todo.length} kept` : ""}`);
  const inv = { n: run.invocations.length + 1, selection: sel, fixtures: fixtures.length ? fixtures : undefined, start: new Date().toISOString() };

  // one worker per profile, in one sandbox
  const results = new Map();
  let fatal = 0, sb = null;
  const verdicts = [];
  let workerSeconds = 0;
  try {
    if (todo.length) sb = sandbox.take({ purpose: "run" });
    const byProfile = new Map();
    for (const f of todo) { if (!byProfile.has(f.profile)) byProfile.set(f.profile, []); byProfile.get(f.profile).push(f); }
    for (const [profile, list] of byProfile) {
      const profiles = require("./profiles");
      const P = sb.paths(profile);
      const tb = Date.now();
      const built = await profiles.build(profile, P.home);
      fs.writeFileSync(path.join(sb.profileDir(profile), "profile.json"), JSON.stringify({ name: profile, clock: built.clock, cases: built.cases }));
      console.log(`profile ${profile}: built in ${((Date.now() - tb) / 1000).toFixed(1)} s`);
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      sandbox.applyEnv(sb, profile, env);
      env.TZ = "UTC";   // dates and times in the frames are the same on every machine
      const used = [...new Set(list.map((f) => f.group))];
      const cfg = { sandbox: sb.dir, profile, scale, outDir: runDir, commit: info.commit, invocation: inv.n, windows: Number(a.windows) || 4,
        netLog: a.netlog || null, frames: list.map((f) => ({ ...f, attribution: !!f.attribution })),
        groups: groups.filter((g) => used.includes(g.id)).map((g) => ({ file: g.file, kind: g.kind })) };
      const cfgFile = path.join(sb.dir, `worker-${profile}.json`);
      fs.writeFileSync(cfgFile, JSON.stringify(cfg));
      const r = await runWorker(cfgFile, env, (ev) => {
        if (ev.type === "frame") {
          results.set(ev.id, ev);
          // progress, so that a long run (a CI log) shows its pace
          if (results.size % 50 === 0 || results.size === todo.length) {
            const s = (Date.now() - t0) / 1000;
            console.log(`  progress: ${results.size}/${todo.length} frames, ${Math.round(s)} s, ${(results.size / s).toFixed(2)} frames/s`);
          }
          if (!ev.ok) console.log(`  FAIL ${ev.id}: ${ev.fatal.join(", ")}${ev.reason ? " (" + ev.reason + ")" : ""}${ev.errors ? " " + ev.errors.map((x) => x.text.split("\n")[0]).join(" | ") : ""}${ev.traffic ? " " + JSON.stringify(ev.traffic) : ""}`);
        } else if (ev.type === "preflight") console.log(`  worker ${profile}: ${ev.line}`);
        else if (ev.type === "verdict") verdicts.push(ev.verdict);
        else if (ev.type === "timing") workerSeconds += ev.seconds;
        else if (ev.type === "fatal") { console.error(`  worker ${profile}: ${ev.text}`); fatal = Math.max(fatal, ev.exit || 1); }
        else if (ev.type === "log") console.log(`  ${ev.text}`);
        else if (ev.type === "group-failed") console.log(`  FAIL group ${ev.group}: ${ev.reason}`);
      }, a);
      if (r.code && !fatal) fatal = r.code === 3 ? 3 : 1;
    }
  } finally {
    if (sb && !a["keep-sandbox"]) { try { sandbox.remove(sb); } catch (e) { console.error("sandbox: " + e.message); } }
  }
  for (const v of verdicts) ledger.absorb(v);

  // the manifest: kept frames, then this invocation's, in plan order
  const byId = new Map(manifest.frames.map((f) => [f.id, f]));
  for (const f of todo) {
    const ev = results.get(f.id);
    const entry = { id: f.id, group: f.group, state: f.state, kind: f.kind, layer: f.layer, profile: f.profile, window: f.window, palette: f.palette, mode: f.mode,
      lang: f.lang, titlebar: f.titlebar, file: f.file, invocation: inv.n };
    if (!ev) Object.assign(entry, { ok: false, assert: false, fatal: ["not-run"] });
    else {
      const main = (ev.files || []).find((x) => x.part === 1);
      Object.assign(entry, { ok: ev.ok, assert: !!ev.assert, fatal: ev.fatal, checks: ev.checks, pixels: ev.pixels, requests: ev.requests, ...(ev.timing ? { timing: ev.timing } : {}), ...(ev.waits && Object.keys(ev.waits).length ? { waits: ev.waits } : {}),
        ...(main ? { size: main.size, sha256: main.sha256 } : {}), parts: (ev.files || []).filter((x) => x.part > 1), ...(ev.reason ? { reason: ev.reason } : {}),
        ...(ev.errors ? { errors: ev.errors } : {}), ...(ev.traffic ? { traffic: ev.traffic } : {}), ...(ev.volatile ? { volatile: ev.volatile } : {}),
        ...(ev.metrics ? { metrics: ev.metrics } : {}), ...(ev.boxes ? { boxes: ev.boxes } : {}), ...(ev.uncomputed ? { uncomputed: ev.uncomputed } : {}), ...(ev.focus ? { focus: ev.focus } : {}),
        ...(ev.strings ? { strings: ev.strings } : {}), ...(ev.sheet ? { sheet: ev.sheet } : {}), ...(ev.added ? { added: ev.added } : {}),
        ...(ev.attribution ? { attribution: ev.attribution } : {}) });
    }
    byId.set(f.id, entry);
  }
  manifest.frames = [...byId.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  manifest.provenance.groups = [...new Set(manifest.frames.map((f) => f.group))].sort();
  manifest.totals = recount(manifest.frames);
  output.writeJson(path.join(runDir, "manifest.json"), manifest);

  const verdict = ledger.verdict();
  const failed = manifest.frames.filter((f) => !f.ok && todo.some((t) => t.id === f.id));
  inv.end = new Date().toISOString();
  inv.traffic = { pass: verdict.pass, fixtures: verdict.fixtures, probes: verdict.probes, unexpected: verdict.unexpected };
  let code = fatal === 3 ? 3 : (fatal || failed.length || verdict.unexpected) ? 1 : 0;
  inv.exit = code;
  run.invocations.push(inv);
  output.writeJson(path.join(runDir, "run.json"), run);
  const lint = output.readJson(path.join(runDir, "lint.json"), {}) || {};
  lint.totals = lintTotals(manifest.frames);
  lint.traffic = { ...verdict, line: ledger.verdictLine(verdict) };
  lint.failed = manifest.frames.filter((f) => !f.ok).map((f) => ({ id: f.id, fatal: f.fatal, reason: f.reason }));
  output.writeJson(path.join(runDir, "lint.json"), lint);
  const cov = require("./coverage");
  output.writeJson(path.join(runDir, "coverage.json"), cov.compute({ groups, run, manifest, exclusions: require("./exclusions").list(), strings: true }));
  // --compare <baseline>: this run against it (results under compare/<baseline id>/ of this run)
  let changes = 0;
  if (a.compare) {
    const res = require("./compare").compareDirs(path.resolve(a.compare), runDir, { layers: [...new Set(frames.map((f) => f.layer))] });
    changes = res.counts.changed + res.counts.onlyBaseline + res.counts.onlyOther;
  }
  require("./index-page").buildRoot(runDir);

  // the sample line: what this invocation captured
  const mine = manifest.frames.filter((f) => f.invocation === inv.n && f.size);
  const files = mine.reduce((n, f) => n + 1 + (f.parts || []).length, 0);
  const bytes = mine.reduce((n, f) => n + f.size + (f.parts || []).reduce((m, p) => m + p.size, 0), 0);
  const secs = (Date.now() - t0) / 1000;
  console.log(`failed: ${failed.length}`);
  console.log(ledger.verdictText(verdict));
  console.log(`sample: ${mine.length} frames, ${files} files, ${secs.toFixed(1)} s, ${(mine.length / secs).toFixed(2)} frames/s, ${Math.round(bytes / Math.max(1, files))} bytes/file, ${Math.round(bytes / Math.max(1, mine.length))} bytes/frame (capture ${workerSeconds.toFixed(1)} s)`);
  if (a.compare && a["fail-on-change"] && changes && !code) { console.log(`compare: ${changes} difference(s): exit 1 (--fail-on-change)`); code = 1; }
  console.log(`run folder: ${runDir}`);
  return code;
}

function recount(frames) {
  const t = {};
  for (const f of frames) {
    const x = t[f.layer] || (t[f.layer] = { states: new Set(), logicalFrames: 0, files: 0 });
    x.states.add(f.group + "/" + f.state);
    x.logicalFrames++;
    if (f.size) x.files += 1 + (f.parts || []).length;
  }
  return Object.fromEntries(Object.entries(t).sort().map(([k, v]) => [k, { states: v.states.size, logicalFrames: v.logicalFrames, files: v.files }]));
}
function lintTotals(frames) {
  const fatal = {}, findings = {};
  for (const f of frames) {
    for (const k of f.fatal || []) fatal[k] = (fatal[k] || 0) + 1;
    for (const [k, v] of Object.entries(f.checks || {})) if (Array.isArray(v) ? v.length : v) findings[k] = (findings[k] || 0) + (Array.isArray(v) ? v.length : 1);
  }
  return { frames: frames.length, fatal, findings };
}

/** the workers still running: the runner takes them down with it (a worker also stops on its own
 *  when the runner is gone, see run.js) */
const LIVE = new Set();
function killLive() { for (const c of LIVE) { try { c.kill("SIGKILL"); } catch { /* gone */ } } LIVE.clear(); }
let signalsHooked = false;
function hookSignals() {
  if (signalsHooked) return;
  signalsHooked = true;
  process.on("exit", killLive);
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { killLive(); process.exit(130); });
}

/** start one worker; `on` gets each event; resolves { code } */
function runWorker(cfgFile, env, on, a) {
  hookSignals();
  return new Promise((resolve) => {
    const child = cp.spawn(process.execPath, [path.join(__dirname, "run.js"), "--worker", cfgFile], { env, stdio: ["ignore", "pipe", "pipe"] });
    LIVE.add(child);
    let buf = "";
    const tail = [];
    let last = Date.now();
    const keep = (l) => { tail.push(l); if (tail.length > 60) tail.shift(); if (a && a.verbose) console.log("    | " + l); };
    child.stdout.on("data", (d) => {
      last = Date.now();
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.startsWith("@@screens ")) { try { on(JSON.parse(line.slice(10))); } catch (e) { keep("bad event: " + e.message); } }
        else if (line.trim()) keep(line);
      }
    });
    child.stderr.on("data", (d) => { for (const l of d.toString("utf8").split("\n")) if (l.trim()) keep(l); });
    const dog = setInterval(() => { if (Date.now() - last > 5 * 60 * 1000) { keep("watchdog: no event for 5 minutes, killing the worker"); child.kill("SIGKILL"); } }, 10000);
    child.on("close", (code) => {
      LIVE.delete(child);
      clearInterval(dog);
      if (code) { console.error(`  worker exited ${code}; its last lines:`); for (const l of tail.slice(-25)) console.error("    | " + l); }
      resolve({ code: code || 0 });
    });
  });
}

module.exports = { list, doctor, capture, guardsNode, runWorker, recount, lintTotals };
void os;
