/* npm run test:screens-ui, the offline index and run comparison: the index of a fixture run opens from
 * disk with no console error and no request off disk, one thumbnail per frame; row ID4: a copy of the
 * run with one pixel of one picture changed compares as exactly that frame changed (exit 1 with
 * --fail-on-change), an unchanged copy as the same (exit 0); ID5: the comparison writes the list for
 * review (compare/<baseline>/changed-frames.txt) and the folder still verifies; ID6: a run of one state
 * against a run of two lists nothing as only in the baseline. */
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

function run({ ok, section, runner, OUT, ROOT }) {
  section("index and comparison: the index from disk, ID4");
  const ELECTRON = require(path.join(ROOT, "node_modules", "electron"));
  const r = runner(["--out", path.join(OUT, "idx"), "--fixture", "zlife", "--state", "LC-2,LC-ID1", "--layer", "core", "--mode", "light"]);
  ok(r.code === 0 && r.runDir, `the fixture run for the index (exit ${r.code})`);
  if (!r.runDir) return;
  const chk = cp.spawnSync(ELECTRON, [path.join(ROOT, "scripts", "screens", "index-check.js"), r.runDir], { encoding: "utf8", timeout: 120000 });
  const line = (chk.stdout || "").trim().split("\n").pop();
  let res = null;
  try { res = JSON.parse(line); } catch { res = null; }
  ok(chk.status === 0 && res && res.ok, `the index opens from disk: ${line} ${chk.stderr || ""}`);
  // ID4
  const m = JSON.parse(fs.readFileSync(path.join(r.runDir, "manifest.json"), "utf8"));
  const target = m.frames.find((f) => f.size);
  const same = path.join(OUT, "idx-same"), changed = path.join(OUT, "idx-changed");
  fs.cpSync(r.runDir, same, { recursive: true });
  fs.cpSync(r.runDir, changed, { recursive: true });
  cp.spawnSync(ELECTRON, [path.join(ROOT, "scripts", "screens", "fixtures", "pixel-flip.js"), path.join(changed, target.file)], { timeout: 60000 });
  const a = runner(["--compare", r.runDir, "--against", changed, "--fail-on-change"]);
  const named = [...a.out.matchAll(/^\s*changed ([^\s:]+)/gm)].map((x) => x[1]);
  ok(a.code === 1 && named.length === 1 && named[0] === target.id, `ID4: one changed pixel is exit 1 naming ${target.id} (got ${a.code}, ${named.join(", ")})`);
  const b = runner(["--compare", r.runDir, "--against", same, "--fail-on-change"]);
  ok(b.code === 0, `ID4: an unchanged copy is exit 0 (got ${b.code})`);
  ok(!fs.existsSync(path.join(r.runDir, "compare")), "the baseline folder is never written");
  // ID5: the list for review is written by the comparison, inside compare/ (a run folder takes no other
  // file), one line a state; the run folder that holds it still verifies
  const baseId = JSON.parse(fs.readFileSync(path.join(r.runDir, "run.json"), "utf8")).runId;
  const list = (dir) => { try { return fs.readFileSync(path.join(dir, "compare", baseId, "changed-frames.txt"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")); } catch { return null; } };
  const lc = list(changed), ls = list(same);
  ok(lc && lc.length === 1 && lc[0].startsWith("changed") && lc[0].includes(` ${target.group} ${target.state}: 1`), `ID5: changed-frames.txt names the one changed state (${lc ? lc.join(" | ") : "missing"})`);
  ok(ls && ls.length === 0, `ID5: an unchanged copy lists nothing (${ls ? ls.join(" | ") : "missing"})`);
  const v = runner(["--verify", same]);
  ok(v.code === 0, `ID5: a run folder with its comparison and list verifies (exit ${v.code})\n${v.out.slice(-800)}`);
  // ID6: a run of one of the baseline's states compares with that state only: the other is not "only in the baseline"
  const one = runner(["--out", path.join(OUT, "idx-one"), "--fixture", "zlife", "--state", "LC-2", "--layer", "core", "--mode", "light"]);
  ok(one.code === 0 && one.runDir, `ID6: the run of one state (exit ${one.code})`);
  if (one.runDir) {
    const c = runner(["--compare", r.runDir, "--against", one.runDir]);
    const gone = /only in the baseline (\d+)/.exec(c.out);
    ok(c.code === 0 && gone && gone[1] === "0", `ID6: nothing is only in the baseline (exit ${c.code}, ${gone ? gone[1] : "?"})\n${c.out.slice(-600)}`);
  }
  console.log(`  index: ${res ? `${res.tiles} tiles, ${res.thumbnails} thumbnails, ${res.consoleErrors} console errors, ${res.offDisk} requests off disk` : "?"}; ID4: changed ${a.code}, same ${b.code}; ID5: list ${lc ? lc.length : "?"}/${ls ? ls.length : "?"}, verify ${v.code}`);
}

module.exports = { run };
