/* The static part of npm run test:screens (plain Node, no window): the string classes of S2 and the
 * completeness scan of S10. Loaded by scripts/test-screens.js. */
"use strict";
const reachMod = require("./reach");
const plan = require("./plan");
const scanMod = require("./scan");

async function run({ ok, section, ...opts }) {
  section("strings: three classes partition every key of each language");
  const r = reachMod.classify();
  for (const lang of reachMod.LANGS) {
    const c = r.counts[lang];
    ok(c["feature-only"] + c.shared + c.app === c.total, `${lang}: the classes sum to ${c["feature-only"] + c.shared + c.app}, the dictionary holds ${c.total}`);
    console.log(`  ${lang}: ${c.total} keys = feature-only ${c["feature-only"]} + shared ${c.shared} + app ${c.app}`);
  }
  ok(JSON.stringify(r.shared) === JSON.stringify(reachMod.sharedRule()), "the shared class equals the shared rule recomputed (a new shared code must be classified)");
  for (const k of r.all) ok(r.classOf(k), `${k} has a class`);
  ok(r.counts.en.total === r.counts.pl.total, "en and pl hold the same number of keys");
  console.log(`  in scope (app + shared): ${r.inScope.length} keys; shared ${r.shared.length}, of them ${r.shadowed.length} shadowed by an err.* key of the same code`);

  section("scenario helpers: attribution marks");
  const lib = require("./scenario-lib");
  const marked = "⁡Save⁣ ⁢all⁤⁠";
  ok(lib.stripMarks(marked) === "Save all", "stripMarks drops U+2060 to U+2064: " + JSON.stringify(lib.stripMarks(marked)));
  ok(new Function(lib.NO_MARKS_JS + " return noMarks(arguments[0]);")(marked) === "Save all", "the page-side noMarks does the same");
  const fake = { js: async () => marked };
  ok((await lib.shows(".x", "Save all")(fake)) === true, "shows() compares a marked text without its marks");
  console.log("  stripMarks, noMarks and shows() ignore the attribution marks");

  const groups = plan.loadGroups({}).groups;
  section("CI shards: layer core of every repo group, each group once");
  const coreGroups = groups.filter((g) => plan.planFrames([g], { layer: ["core"] }).length > 0).map((g) => g.id).sort();
  const sharded = plan.CI_SHARDS.flat();
  ok(JSON.stringify([...sharded].sort()) === JSON.stringify(coreGroups) && new Set(sharded).size === sharded.length,
    `the shards hold every group with a core state once: shards ${JSON.stringify(plan.CI_SHARDS)}, groups ${coreGroups.join(", ")}`);
  const s2 = plan.selection({ "ci-shard": "2" });
  ok(JSON.stringify(s2.group) === JSON.stringify(plan.CI_SHARDS[1]) && JSON.stringify(s2.layer) === '["core"]' && !s2.lang && !s2.mode && !s2.state,
    "--ci-shard 2 selects its groups in layer core and nothing else: " + JSON.stringify(s2));
  const refuses = (a) => { try { plan.selection(a); return false; } catch (e) { return e instanceof plan.UsageError; } };
  ok(refuses({ "ci-shard": "2", lang: "en" }) && refuses({ "ci-shard": String(plan.CI_SHARDS.length + 1) }) && refuses({ "ci-shard": "x" }),
    "--ci-shard refuses another selection flag and a shard that does not exist");
  const sizes = plan.CI_SHARDS.map((_, i) => plan.planFrames(groups, plan.selection({ "ci-shard": String(i + 1) })).length);
  console.log(`  ${plan.CI_SHARDS.length} shards, core frames ${sizes.join(" / ")} (all of core: ${plan.planFrames(groups, { layer: ["core"] }).length})`);

  section("retired names: the screenshot scripts the tool replaced");
  // built from parts, so that this file does not hold them; every tracked file of the commit is read
  const SCREENS = "screens", REVIEW = "review";
  const retired = [new RegExp(REVIEW + "-" + SCREENS), new RegExp(SCREENS + "-sync\\.js"), new RegExp(SCREENS + ":" + REVIEW), new RegExp(SCREENS + ":sync(?!-)")];
  const ROOT = require("path").resolve(__dirname, "..", "..");
  const tracked = (opts && opts.tracked) || [];
  const hits = [];
  for (const f of tracked) {
    let text;
    try { text = require("fs").readFileSync(require("path").join(ROOT, f), "utf8"); } catch { continue; }
    if (text.includes("\0")) continue;
    for (const re of retired) if (re.test(text)) hits.push(f + " (" + re.source + ")");
  }
  ok(tracked.length > 0, "the tracked files of the commit were listed");
  ok(hits.length === 0, "a tracked file names a retired script: " + hits.slice(0, 10).join(", "));
  console.log(`  retired names: ${hits.length} hits (${tracked.length} tracked files read)`);

  section("comparison: raster rounding is not a change");
  const cmp = require("./compare");
  const px = (...v) => Buffer.from(v);
  ok(cmp.countChanged(px(10, 10, 10, 255, 200, 200, 200, 255), px(12, 9, 11, 255, 200, 200, 198, 255)) === 0, `a difference of up to ${cmp.ROUNDING} levels per channel is the same picture`);
  ok(cmp.countChanged(px(10, 10, 10, 255, 200, 200, 200, 255), px(10, 10, 14, 255, 0, 200, 200, 255)) === 2, "3 levels or more is a changed pixel, each counted once");
  console.log(`  rounding allowed: ${cmp.ROUNDING} levels per channel`);

  section("completeness: pages, openers, branches, wrappers");
  const txt = groups.find((g) => g.id === "txt");
  const c = scanMod.completeness(groups, { sheetKeys: new Set((txt && txt.module.sheetKeys) || []) });
  const t = c.totals;
  console.log(`  scan: ${t.pages} pages, ${t.openers} openers, ${t.branches} branches, ${t.wrappers} wrappers with ${t.entryPoints} entry points; ${t.items} items`);
  console.log(`  named: ${t.byState} by a state, ${t.excluded} excluded, ${t.missing} missing, ${t.sheet} by a sheet; gaps ${t.gaps}${scanMod.FATAL_GAPS ? " (fatal)" : " (printed, not fatal yet)"}`);
  const ex = c.openers.find((o) => o.name === "exportXml");
  const exItems = c.rows.filter((x) => x.item.startsWith("exportXml#")).map((x) => x.item);
  ok(ex && exItems.includes("exportXml#dialog") && exItems.includes("exportXml#failed") && exItems.includes("exportXml#none"), "exportXml has its dialog, its failure toast and the none branch: " + exItems.join(", "));
  const news = c.openers.find((o) => o.name === "newsDialog");
  ok(news && news.wrapper && news.callers.includes("openNews") && news.callers.includes("maybeShowNews"), "newsDialog is a wrapper with the entry points openNews and maybeShowNews");
  ok(c.unmarked.length === 0, "every opener with parameters and two or more callers is marked wrapper or not: " + c.unmarked.join(", "));
  ok(!c.fatal, "the scan's gaps are fatal now: " + c.gaps.slice(0, 10).join(", "));
  console.log(`  unnamed: ${c.gaps.length}`);
  if (c.gaps.length) console.log(`  gaps (${c.gaps.length}): ${c.gaps.slice(0, 12).join(", ")}${c.gaps.length > 12 ? ", …" : ""}`);
}

module.exports = { run };
