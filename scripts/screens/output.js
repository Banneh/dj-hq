/* The output of the screens runner (S11 of the screens runbook): the run folder, run.json, the
 * manifests, and the checks on where a run may write. Git is asked here, before the guards are in
 * place (they refuse child processes). */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cp = require("child_process");
const { canonical, inside } = require("./sandbox");

const ROOT = path.resolve(__dirname, "..", "..");
const VERSION = require(path.join(ROOT, "package.json")).version;
/** the public part of a run, and what else may sit beside it */
const PUBLIC = ["run.json", "manifest.json", "lint.json", "coverage.json", "index.html", "thumbs", "review", "compare"];
const ALSO = ["native"];

function git(args, cwd = ROOT) {
  return cp.execFileSync("git", args, { cwd, encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 512 * 1024 * 1024 });
}

/** commit, dirty and a hash of the diff: tracked changes plus untracked files (ignored files and a
 *  worktree's node_modules link do not count) */
function gitInfo() {
  const commit = git(["rev-parse", "HEAD"]).toString("utf8").trim();
  const h = crypto.createHash("sha256");
  const diff = git(["diff", "HEAD", "--binary"]);
  h.update(diff);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]).toString("utf8").split("\0").filter((f) => f && f !== "node_modules");
  for (const f of untracked.sort()) {
    h.update("\0" + f + "\0");
    try { h.update(fs.readFileSync(path.join(ROOT, f))); } catch { /* a link or a folder */ }
  }
  const dirty = diff.length > 0 || untracked.length > 0;
  return { commit, short: commit.slice(0, 7), dirty, diffHash: dirty ? h.digest("hex") : null };
}

/** --out: outside the repo tree, and ignored when inside another git work tree; returns the canonical path */
function checkOut(out) {
  if (!out) return null;
  const real = canonical(path.resolve(out));
  if (inside(real, ROOT)) return { error: `--out ${real} is inside this repo` };
  // the nearest existing folder, then its work tree, if any
  let probe = real;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  let top = null;
  try { top = git(["rev-parse", "--show-toplevel"], probe).toString("utf8").trim(); } catch { top = null; }
  if (top) {
    try { cp.execFileSync("git", ["check-ignore", "-q", path.join(real, "probe")], { cwd: top, stdio: "ignore" }); }
    catch { return { error: `--out ${real} lies inside the git work tree ${top} and is not ignored there` }; }
  }
  return { path: real };
}

const pad = (n) => String(n).padStart(2, "0");
/** a new run folder by exclusive mkdir: <yyyymmdd>-<hhmmss>-<version>-<short sha>[-2, -3 …] */
function newRunDir(out, short) {
  const d = new Date();
  const base = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${VERSION}-${short}`;
  fs.mkdirSync(out, { recursive: true });
  for (let i = 1; i < 1000; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    try { fs.mkdirSync(path.join(out, name)); return path.join(out, name); } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
  throw new Error("no free run folder name");
}

const readJson = (f, dflt = null) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return dflt; } };
function writeJson(f, v) {
  const tmp = f + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1) + "\n");
  fs.renameSync(tmp, f);
}
const sha256File = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

module.exports = { ROOT, VERSION, PUBLIC, ALSO, gitInfo, checkOut, newRunDir, readJson, writeJson, sha256File };
