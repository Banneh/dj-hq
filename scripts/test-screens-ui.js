/* The screens tool in hidden Electron (npm run test:screens-ui): the runner on fixture states, offline.
 *
 *   guards     rows C1 to C10, R1 and R2 (scripts/screens/fixtures/zguards.js), with a decoy listener
 *              and Chromium's net log as observers
 *   idle       row R3 (fixtures/zidle.js): the default boot of every profile through 20 minutes
 *   lifecycle  rows LC1 to LC6 (fixtures/zlife.js)
 *   identity   rows ID1 to ID3: two layers give two files; a clash of ids, a --resume into a run of
 *              another commit and an --out inside the repo are exit 3; two invocations, two run folders
 * Each fixture state reports its row as "ROW <id> ok|FAIL …"; run folders go to a temp folder outside
 * the repo and are removed afterwards. More rows come from the files under scripts/screens/tests-ui/. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const ELECTRON = require(path.join(ROOT, "node_modules", "electron"));
const RUN = path.join(__dirname, "screens", "run.js");
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-screens-ui-"));

let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error("  FAIL " + msg); } return cond; };
const section = (s) => console.log("\n" + s);

/** one runner invocation; returns { code, out, rows, runDir } */
function runner(args, { env = {} } = {}) {
  const r = cp.spawnSync(ELECTRON, [RUN, ...args], { cwd: ROOT, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
  const out = (r.stdout || "") + (r.stderr || "");
  const rows = [...out.matchAll(/^\s*ROW (.+?) (ok|FAIL) (.*)$/gm)].map((m) => ({ id: m[1], ok: m[2] === "ok", detail: m[3] }));
  const runDir = (/^run folder: (.+)$/m.exec(out) || [])[1] || null;
  return { code: r.status, out, rows, runDir };
}
function rows(r, expected) {
  for (const id of expected) {
    const x = r.rows.find((y) => y.id === id);
    ok(x && x.ok, `${id}: ${x ? x.detail : "not reported"}`);
  }
}
const verdict = (out) => (/^traffic: .*$/m.exec(out) || [""])[0];

function guards() {
  section("guards: C1 to C10, R1, R2 (observers: decoy, sink, net log)");
  const netLog = path.join(OUT, "netlog.json");
  const r = runner(["--out", OUT, "--fixture", "zguards", "--lang", "en", "--mode", "light", "--netlog", netLog]);
  ok(r.code === 0, `the guard fixtures ran (exit ${r.code})\n${r.out.slice(-2000)}`);
  rows(r, ["C1 page", "C2 page", "C3 page", "C4 page", "C5 page", "C1 partition", "C2 partition", "C3 partition", "C6", "C7",
    "C8 net.fetch", "C8 net.fetch decoy", "C8 net.request", "C8 net.request decoy", "C9 partition fetch", "C10 resolveHost", "R1", "R2", "DECOY"]);
  ok(/unexpected 0/.test(verdict(r.out)), "the verdict counts no unexpected entry: " + verdict(r.out));
  const nl = require("./screens/observers").netlog(netLog);
  ok(nl && nl.connects.length === 0 && nl.resolves.length === 0, `the net log saw ${nl ? nl.connects.length : "?"} connection(s) and ${nl ? nl.resolves.length : "?"} look-up(s) (want 0, 0)`);
  console.log(`  ${r.rows.filter((x) => x.ok).length}/${r.rows.length} rows; ${verdict(r.out)}; net log: ${nl ? nl.events : 0} events, ${nl ? nl.connects.length : "?"} connections, ${nl ? nl.resolves.length : "?"} look-ups`);
}

function idle() {
  section("idle boot: R3 on every profile");
  const r = runner(["--out", OUT, "--fixture", "zidle", "--lang", "en", "--mode", "light"]);
  ok(r.code === 0, `the idle boots ran (exit ${r.code})\n${r.out.slice(-2000)}`);
  rows(r, ["R3-typical", "R3-stress", "R3-empty", "R3-broken"]);
  ok(/unexpected 0/.test(verdict(r.out)), "unexpected 0: " + verdict(r.out));
  console.log(`  ${r.rows.filter((x) => x.ok).length}/${r.rows.length} rows; ${verdict(r.out)}`);
}

function lifecycle() {
  section("lifecycle: LC1 to LC6; identity: ID1");
  const r = runner(["--out", OUT, "--fixture", "zlife", "--lang", "en", "--mode", "light"]);
  ok(r.code === 0, `the lifecycle fixtures ran (exit ${r.code})\n${r.out.slice(-2000)}`);
  rows(r, ["LC1", "LC2", "LC3-reload", "LC3-boot", "LC4", "LC5", "LC6"]);
  const m = r.runDir && JSON.parse(fs.readFileSync(path.join(r.runDir, "manifest.json"), "utf8"));
  const f4 = m && m.frames.find((f) => f.state === "LC-4a");
  ok(f4 && f4.ok && !(f4.fatal || []).includes("console-error"), "LC4: the frame of the state that left a hold has no console-error");
  const f1 = m && m.frames.find((f) => f.state === "LC-1");
  ok(f1 && f1.ok && f1.size > 0, "LC1: the frame shows the loading state (" + (f1 && (f1.fatal || []).join(",")) + ")");
  // ID1: one state in core and focus gives two files
  const id1 = m ? m.frames.filter((f) => f.state === "LC-ID1") : [];
  ok(id1.length === 2 && new Set(id1.map((f) => f.layer)).size === 2 && id1.every((f) => fs.existsSync(path.join(r.runDir, f.file))), `ID1: ${id1.map((f) => f.file).join(", ")}`);
  console.log(`  ${r.rows.filter((x) => x.ok).length}/${r.rows.length} rows; ID1 files: ${id1.length}`);
  return r.runDir;
}

function identity(someRun) {
  section("identity: ID2, ID3");
  const dup = runner(["--list", "--fixture", "zdup"]);
  ok(dup.code === 3, `ID2: two planned frames with one id is exit 3 (got ${dup.code})`);
  // a --resume into a run of another commit
  const copy = path.join(OUT, "other-commit");
  fs.cpSync(someRun, copy, { recursive: true });
  const rj = JSON.parse(fs.readFileSync(path.join(copy, "run.json"), "utf8"));
  rj.commit = "0".repeat(40);
  fs.writeFileSync(path.join(copy, "run.json"), JSON.stringify(rj));
  const before = fs.readdirSync(copy).join(",");
  const res = runner(["--resume", copy, "--fixture", "zlife", "--state", "LC-ID1", "--layer", "core", "--lang", "en", "--mode", "light"]);
  ok(res.code === 3 && fs.readdirSync(copy).join(",") === before, `ID2: --resume into a run of another commit is exit 3 and writes nothing (got ${res.code})`);
  const inside = path.join(ROOT, "tmp-screens-out-test");
  const ins = runner(["--out", inside, "--fixture", "zlife", "--state", "LC-ID1", "--layer", "core", "--lang", "en", "--mode", "light"]);
  ok(ins.code === 3 && !fs.existsSync(inside), `ID2: an --out inside the repo is exit 3 and creates nothing (got ${ins.code})`);
  // ID3: two invocations without --resume, two run folders
  const out3 = path.join(OUT, "id3");
  const a = runner(["--out", out3, "--fixture", "zlife", "--state", "LC-ID1", "--layer", "core", "--lang", "en", "--mode", "light"]);
  const b = runner(["--out", out3, "--fixture", "zlife", "--state", "LC-ID1", "--layer", "core", "--lang", "en", "--mode", "light"]);
  const dirs = fs.existsSync(out3) ? fs.readdirSync(out3) : [];
  ok(a.code === 0 && b.code === 0 && dirs.length === 2 && a.runDir !== b.runDir, `ID3: two invocations made ${dirs.length} run folders`);
  console.log(`  ID2: clash ${dup.code}, other commit ${res.code}, out inside ${ins.code}; ID3: ${dirs.length} run folders`);
}

async function main() {
  // --only <name>: one section (guards, idle, lifecycle, or a file of scripts/screens/tests-ui/), for work on it
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  try {
    if (!only || only === "guards") guards();
    if (!only || only === "idle") idle();
    if (!only || only === "lifecycle") { const run = lifecycle(); if (run) identity(run); }
    const more = path.join(__dirname, "screens", "tests-ui");
    if (fs.existsSync(more)) for (const f of fs.readdirSync(more).filter((x) => x.endsWith(".js") && (!only || x === only + ".js")).sort()) await require(path.join(more, f)).run({ ok, section, runner, OUT, ROOT });
  } catch (e) {
    failures++;
    console.error(e && e.stack || e);
  } finally {
    fs.rmSync(OUT, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} failure(s)` : "\nall screens UI checks passed");
  process.exit(failures ? 1 : 0);
}
main();
