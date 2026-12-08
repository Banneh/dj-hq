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

  section("focus rings: 3:1 against every colour they sit on, every palette and mode");
  const low = {};
  for (const r of focusRingContrast(require("fs").readFileSync(require("path").join(ROOT, "web", "app.css"), "utf8"))) {
    ok(r.ratio >= 3, `${r.palette} ${r.mode}: the ${r.ring} ring (${r.colour}) against ${r.against} is ${r.ratio.toFixed(2)}:1, under 3:1`);
    const k = `${r.palette} ${r.mode}`;
    if (!low[k] || r.ratio < low[k].ratio) low[k] = r;
  }
  for (const [k, r] of Object.entries(low)) console.log(`  ${k}: lowest ${r.ratio.toFixed(2)}:1 (the ${r.ring} ring against ${r.against})`);

  section("focus indicators: no :focus rule of web/ draws with the bare --accent");
  const bad = focusAccentRules(require("path").join(ROOT, "web"));
  ok(bad.list.length === 0, "a focus rule uses var(--accent), not var(--focus) (or var(--accent-text) on an accent fill): " + bad.list.join("; "));
  ok(bad.ringOnly.length === 0, "a focus rule draws with var(--ring) alone (no outline, no border colour): " + bad.ringOnly.join("; "));
  console.log(`  ${bad.rules} focus rules in ${bad.files} style sheets, ${bad.list.length} with the bare --accent, ${bad.ringOnly.length} with --ring alone`);
  // the check itself: the rules the second review found are flagged, the solid ones are not
  {
    const os = require("os"), fs = require("fs"), path = require("path");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-focus-rules-"));
    fs.writeFileSync(path.join(tmp, "x.css"), [".a:focus-visible { outline: none; box-shadow: var(--ring); }", ".b summary:focus-visible { box-shadow: var(--ring); outline: none; }",
      ".c:focus-visible { box-shadow: var(--ring); }", ".d:focus { border-color: var(--focus); box-shadow: var(--ring); }",
      ".e:focus-visible { outline: 2px solid var(--focus); box-shadow: var(--ring); }", ".f:focus-visible { outline: 0; box-shadow: var(--ring); }"].join("\n"));
    try {
      const r = focusAccentRules(tmp).ringOnly.map((x) => x.replace(/^.*: /, ""));
      ok(JSON.stringify(r) === JSON.stringify([".a:focus-visible", ".b summary:focus-visible", ".c:focus-visible", ".f:focus-visible"]), "the --ring check flags the ring alone and nothing else: " + JSON.stringify(r));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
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

/** The contrast of each focus ring with every colour it sits on, computed from web/app.css in each
 *  [data-palette][data-mode] block (its tokens, with the [data-mode] rule's tokens on top; var() resolved):
 *  - the global ring (`:focus-visible`, 2 px outside the element: the 2 px gap shows what is around it, so
 *    the element's own fill never touches it) against the page (--bg), the sidebar (--sb-bg), every surface
 *    (--surface, --surface-2, --surface-3) and a text field's background;
 *  - the ring of an accent fill (`.btn-primary:focus-visible`, the same gap) against the same colours;
 *  - a menu item's ring (inside the item) against the focused item, the danger item with the pointer (laid
 *    over the menu) and the menu.
 *  WCAG 2 relative luminance; a translucent colour is laid over the one under it first. One row per palette,
 *  mode, ring and neighbour */
function focusRingContrast(css) {
  const rule = (sel) => {
    const at = css.indexOf("\n" + sel + " {");
    if (at < 0) throw new Error(`web/app.css has no rule "${sel}"`);
    return css.slice(at + 1, css.indexOf("}", at));
  };
  const decls = (body) => {
    const o = {};
    for (const d of body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[^{]*\{/, "").split(";")) { const k = d.indexOf(":"); if (k > 0) o[d.slice(0, k).trim()] = d.slice(k + 1).trim(); }
    return o;
  };
  const varOf = (sel, prop) => {
    const v = decls(rule(sel))[prop], m = v && /var\((--[\w-]+)\)/.exec(v);
    if (!m) throw new Error(`"${sel}" sets no ${prop} from a token`);
    return m[1];
  };
  const global = varOf(":focus-visible", "outline"), primary = varOf(".btn-primary:focus-visible, .badge-accent:focus-visible", "outline-color");
  const offset = parseFloat(decls(rule(":focus-visible"))["outline-offset"]);
  if (!(offset >= 2)) throw new Error(`:focus-visible has outline-offset ${offset}: the ring would touch the element's own fill`);
  const menuRing = varOf(".menu-item:focus-visible", "outline");
  const itemBg = varOf(".menu-item:hover, .menu-item:focus-visible", "background");
  const dangerBg = varOf(".menu-item.danger:hover", "background");
  const menuBg = varOf(".menu", "background");
  const fieldBg = varOf(".input, .search input, .dialog input[type=text], .dialog input:not([type])", "background");
  const surfaces = ["--bg", "--sb-bg", "--surface", "--surface-2", "--surface-3", fieldBg].filter((x, i, a) => a.indexOf(x) === i);
  const modes = { light: decls(rule('[data-mode="light"]')), dark: decls(rule('[data-mode="dark"]')) };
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
  let blocks = 0;
  const re = /\[data-palette="([\w-]+)"\]\[data-mode="(\w+)"\]\s*\{([^}]*)\}/g;
  for (let m; (m = re.exec(css));) {
    blocks++;
    const tok = { ...decls("{" + m[3]), ...(modes[m[2]] || {}) };
    const value = (name, seen = []) => {
      const v = tok[name];
      if (!v || seen.includes(name)) throw new Error(`${m[1]} ${m[2]} has no ${name}`);
      const r = /^var\((--[\w-]+)\)$/.exec(v);
      return r ? value(r[1], [...seen, name]) : v;
    };
    const get = (name) => rgba(value(name));
    const add = (ring, name, against, under) => rows.push({ palette: m[1], mode: m[2], ring, colour: `${name} ${value(name)}`, against, ratio: ratio(over(get(name), under), under) });
    for (const s of surfaces) {
      const c = over(get(s), get("--surface"));
      add("global", global, s, c);
      add("accent button", primary, s, c);
    }
    const menu = get(menuBg);
    add("menu item", menuRing, "the item (" + itemBg + ")", over(get(itemBg), menu));
    add("menu item", menuRing, "the danger item with the pointer (" + dangerBg + ")", over(get(dangerBg), menu));
    add("menu item", menuRing, "the menu (" + menuBg + ")", menu);
  }
  if (blocks !== 6) throw new Error(`web/app.css: ${blocks} palette blocks, not 6`);
  return rows;
}

/** Every rule of every style sheet under `dir` whose selector holds :focus, :focus-visible or :focus-within and
 *  whose declarations use var(--accent) itself (not --accent-text, --accent-soft…): such a ring or border
 *  falls under 3:1 in the light palettes. A focus indicator takes var(--focus), or var(--accent-text) on an
 *  accent fill. Returns { files, rules, list: ["path: selector"], ringOnly }.
 *  ringOnly: the focus rules that draw with var(--ring) (a translucent glow, about 1.3:1 to 1.7:1 against what is
 *  around it) and set neither an outline nor a border colour of their own: the glow would then be the only sign of
 *  the focus. The ring may go with a solid indicator, never stand for one. */
function focusAccentRules(dir) {
  const fs = require("fs"), path = require("path");
  const sheets = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name.endsWith(".css")) sheets.push(p);
  } };
  walk(dir);
  let rules = 0;
  const list = [], ringOnly = [];
  // a solid indicator in the rule itself: an outline that draws (not none, not 0 wide), or a border colour
  const solid = (body) => /(^|;)\s*outline\s*:(?!\s*(none\b|0(px)?\s*(;|$)))[^;]+/.test(body) || /(^|;)\s*border(-[a-z]+)?-color\s*:|(^|;)\s*border\s*:[^;]*var\(--/.test(body);
  for (const f of sheets) {
    const css = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!/:focus(-visible|-within)?\b/.test(sel)) continue;
      rules++;
      const where = `${path.relative(path.dirname(dir), f)}: ${sel}`;
      if (/var\(--accent\)/.test(m[2])) list.push(where);
      if (/var\(--ring\)/.test(m[2]) && !solid(m[2])) ringOnly.push(where);
    }
  }
  if (!sheets.length || !rules) throw new Error(`no style sheet with a focus rule under ${dir}`);
  return { files: sheets.length, rules, list, ringOnly };
}

module.exports = { run, focusRingContrast, focusAccentRules };
