/* The static part of npm run test:screens (plain Node, no window): the string classes of S2 and the
 * completeness scan of S10. Loaded by scripts/test-screens.js. */
"use strict";
const reachMod = require("./reach");
const plan = require("./plan");
const scanMod = require("./scan");

async function run({ ok, section }) {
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

  section("completeness: pages, openers, branches, wrappers");
  const groups = plan.loadGroups({}).groups;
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
  if (c.gaps.length) console.log(`  gaps (${c.gaps.length}): ${c.gaps.slice(0, 12).join(", ")}${c.gaps.length > 12 ? ", …" : ""}`);
}

module.exports = { run };
