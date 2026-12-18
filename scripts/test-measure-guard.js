/* scripts/measure-collection.js measures only a folder scripts/gen-big-collection.js made: DJ HQ's scan removes
 * old temp-named files, so a real folder must never reach it. Run with: node scripts/test-measure-guard.js
 * (needs npm run build first). Synthetic data only, in one temp folder that is removed at the end. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const MARKER = ".djhq-synthetic-collection.json";
const TEMP_NAME = "Only copy.mp3.tmp.mp3";

if (!fs.existsSync(path.join(ROOT, "dist", "server.js"))) { console.error("dist/ is missing: run npm run build first"); process.exit(2); }

let bad = 0;
const check = (name, ok, why) => { if (!ok) bad++; console.log(`${ok ? "ok" : "FAIL"} ${name}${ok || !why ? "" : ": " + why}`); };
const node = (script, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...args], { encoding: "utf8", cwd: ROOT });
const mp3 = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const r = mp3(p); if (r) return r; } else if (/\.mp3$/i.test(e.name)) return p;
  }
  return null;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-measure-guard-"));
try {
  const gen = path.join(tmp, "gen"), genMusic = path.join(gen, "Music"), plain = path.join(tmp, "plain");

  // a. the generator leaves its marker
  const g = node("gen-big-collection.js", "--out", gen, "--files", "3");
  let marker = null;
  try { marker = JSON.parse(fs.readFileSync(path.join(genMusic, MARKER), "utf8")); } catch {}
  check("a. generator exits 0 and writes the marker", g.status === 0 && !!marker && marker.generator === "scripts/gen-big-collection.js" && marker.files === 3 && Array.isArray(marker.list) && marker.list.length === 3,
    `exit ${g.status}, marker ${JSON.stringify(marker)}, stderr ${g.stderr.trim()}`);
  if (g.status !== 0) process.exit(1);

  // b. U13: a copy without the marker, with an old temp-named file the scan would remove
  fs.cpSync(genMusic, plain, { recursive: true });
  fs.rmSync(path.join(plain, MARKER), { force: true });
  const lone = path.join(plain, TEMP_NAME);
  fs.copyFileSync(mp3(plain), lone);
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(lone, old, old);
  const b = node("measure-collection.js", "--music", plain);
  check("b. a folder without the marker is refused and keeps its files", b.status === 2 && b.stderr.includes(MARKER) && fs.existsSync(lone),
    `exit ${b.status}, stderr ${b.stderr.trim()}, temp-named file ${fs.existsSync(lone) ? "kept" : "GONE"}`);

  // c. a marker that is not the generator's
  fs.writeFileSync(path.join(plain, MARKER), "{}\n");
  const c = node("measure-collection.js", "--music", plain);
  check("c. a marker without the generator's name is refused", c.status === 2 && c.stderr.includes(MARKER) && fs.existsSync(lone),
    `exit ${c.status}, stderr ${c.stderr.trim()}, temp-named file ${fs.existsSync(lone) ? "kept" : "GONE"}`);

  // d. U13: a generated folder merged with a stale temp-named file keeps its marker; the file survives, nothing starts
  const merged = path.join(tmp, "merged");
  fs.cpSync(genMusic, merged, { recursive: true });
  const stale = path.join(merged, TEMP_NAME);
  fs.copyFileSync(mp3(merged), stale);
  fs.utimesSync(stale, old, old);
  const m = node("measure-collection.js", "--music", merged);
  check("d. a generated folder holding a file the generator did not make is refused and keeps it",
    m.status === 2 && m.stderr.includes(TEMP_NAME) && fs.existsSync(stale) && !m.stdout.includes("audio files"),
    `exit ${m.status}, stdout ${m.stdout.trim()}, stderr ${m.stderr.trim()}, temp-named file ${fs.existsSync(stale) ? "kept" : "GONE"}`);

  // e. a generated folder is measured
  const e = node("measure-collection.js", "--music", genMusic);
  check("e. a generated folder is measured", e.status === 0 && e.stdout.includes("add_root, the first scan"), `exit ${e.status}, stderr ${e.stderr.trim()}`);
  // f. U51: DJ HQ's server trims spaces at both ends of a folder name, so "<x>/Music " would be scanned as "<x>/Music"
  // (a sibling that holds an old temp-named file). The path is refused before anything starts and the sibling keeps its files.
  if (process.platform === "win32") console.log("skip f. Windows drops spaces at the end of a name");
  else {
    const sp = path.join(tmp, "space"), spPlain = path.join(sp, "Music"), spSpace = path.join(sp, "Music ");
    fs.cpSync(genMusic, spPlain, { recursive: true });
    fs.cpSync(genMusic, spSpace, { recursive: true });
    const sibling = path.join(spPlain, TEMP_NAME);
    fs.copyFileSync(mp3(spPlain), sibling);
    fs.utimesSync(sibling, old, old);
    const f = node("measure-collection.js", "--music", spPlain + " ");
    check("f. U51: a folder name with a space at the end is refused; the sibling keeps its files",
      f.status === 2 && fs.existsSync(sibling) && !f.stdout.includes("audio files") && f.stderr.includes("DJ HQ would scan"),
      `exit ${f.status}, stdout ${f.stdout.trim()}, stderr ${f.stderr.trim()}, temp-named file ${fs.existsSync(sibling) ? "kept" : "GONE"}`);

    // g-i. U51: path.resolve drops a trailing "/" and "/.", so "<x>/Music /" and "<x>/Music /." looked like the
    // folder "<x>/Music " to the guard, while the server trims the space and scans "<x>/Music". Any folder name
    // in the path that starts or ends with a space is refused, whatever comes after it.
    const refused = (r) => r.status === 2 && !r.stdout.includes("audio files") && r.stderr.includes("DJ HQ would scan");
    const info = (r) => `exit ${r.status}, stdout ${r.stdout.trim()}, stderr ${r.stderr.trim()}, temp-named file ${fs.existsSync(sibling) ? "kept" : "GONE"}`;
    for (const [name, suffix] of [["g. U51: a folder name with a space at the end, given with a trailing slash, is refused; the sibling keeps its files", "/"],
      ["h. U51: the same folder given as \"<dir>/.\" is refused; the sibling keeps its files", "/."]]) {
      if (!fs.existsSync(sibling)) { check(name, false, "the sibling's temp-named file was already gone before this check"); continue; }
      const r = node("measure-collection.js", "--music", spSpace + suffix);
      check(name, refused(r) && fs.existsSync(sibling), info(r));
    }
    const padMusic = path.join(tmp, "pad ", "Music");
    fs.mkdirSync(path.dirname(padMusic), { recursive: true });
    fs.cpSync(genMusic, padMusic, { recursive: true });
    const i = node("measure-collection.js", "--music", padMusic);
    check("i. U51: a folder inside a folder whose name ends with a space is refused", refused(i),
      `exit ${i.status}, stdout ${i.stdout.trim()}, stderr ${i.stderr.trim()}`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(bad ? 1 : 0);
