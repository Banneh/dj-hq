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

  section("focus ring of a menu item: 3:1 against both colours it touches, every palette and mode");
  for (const r of menuRingContrast(require("fs").readFileSync(require("path").join(ROOT, "web", "app.css"), "utf8"))) {
    ok(r.ratio >= 3, `${r.palette} ${r.mode}: the ring (${r.ring}) against ${r.against} is ${r.ratio.toFixed(2)}:1, under 3:1`);
    if (r.against === "the item (" + r.itemBg + ")") console.log(`  ${r.palette} ${r.mode}: ${r.ring} ${r.ratio.toFixed(2)}:1 on the item`);
  }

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

/** The contrast of a menu item's focus ring with each colour it touches, computed from web/app.css: the ring's
 *  colour token (.menu-item:focus-visible), the focused item's background (inside the ring), the danger item's
 *  hover background laid over the menu (an item can have the pointer and the focus at once) and the menu's own
 *  background (outside it), in each [data-palette][data-mode] block. WCAG 2 relative luminance; a translucent
 *  token is laid over the colour under it first. One row per palette, mode and neighbour */
function menuRingContrast(css) {
  const rule = (sel) => {
    const i = css.indexOf(sel + " {");
    if (i < 0) throw new Error(`web/app.css has no rule "${sel}"`);
    return css.slice(i, css.indexOf("}", i));
  };
  const varOf = (sel, prop) => {
    const m = new RegExp(`(?:^|[;{\\s])${prop}\\s*:[^;]*?var\\((--[\\w-]+)\\)`).exec(rule(sel));
    if (!m) throw new Error(`"${sel}" sets no ${prop} from a token`);
    return m[1];
  };
  const ring = varOf(".menu-item:focus-visible", "outline");
  const itemBg = varOf(".menu-item:hover, .menu-item:focus-visible", "background");
  const dangerBg = varOf(".menu-item.danger:hover", "background");
  const menuBg = varOf(".menu", "background");
  const rgba = (s) => {
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
    m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(s);
    if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
    throw new Error("not a colour: " + s);
  };
  const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = (c) => { const l = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const rows = [];
  const re = /\[data-palette="([\w-]+)"\]\[data-mode="(\w+)"\]\s*\{([^}]*)\}/g;
  for (let m; (m = re.exec(css));) {
    const tok = {};
    for (const d of m[3].split(";")) { const k = d.indexOf(":"); if (k > 0) tok[d.slice(0, k).trim()] = d.slice(k + 1).trim(); }
    const get = (name) => { if (!tok[name]) throw new Error(`${m[1]} ${m[2]} has no ${name}`); return rgba(tok[name]); };
    const menu = get(menuBg), ringC = over(get(ring), menu);
    const item = over(get(itemBg), menu), danger = over(get(dangerBg), menu);
    for (const [against, c] of [["the item (" + itemBg + ")", item], ["the danger item with the pointer (" + dangerBg + ")", danger], ["the menu (" + menuBg + ")", menu]])
      rows.push({ palette: m[1], mode: m[2], ring, itemBg, against, ratio: ratio(ringC, c) });
  }
  if (rows.length < 6 * 3) throw new Error(`web/app.css: ${rows.length / 3} palette blocks, not 6`);
  return rows;
}

module.exports = { run, menuRingContrast };
