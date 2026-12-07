/* Which string keys and openers the ordinary UI can show (S2 of the screens runbook). The feature
 * behind DJ_HQ_DO_ALL_FEATURE_ENABLED ships switched off, so what is rendered only while `APP.do_all`
 * is true is out of scope; this is a rule about reachability, not about a key prefix. Every key of
 * each language falls in exactly one class:
 *
 *   feature-only  rendered only by code that runs while APP.do_all is true: the doall area outside
 *                 doall.code.*, the doall.code.* keys whose code is thrown only in src/pipeline.ts or
 *                 nowhere, the guide parts of web/guide.js GUIDE_DO_ALL, the tour's doall step, the
 *                 texts with a NoDa twin, and the branches of other areas that test APP.do_all
 *   shared        a doall.code.<code> key whose code is thrown outside the feature's pipeline (web/i18n.js
 *                 errKey tries doall.code.* for every server error): its code is a string literal in
 *                 src/ outside src/pipeline.ts
 *   app           every other key
 * In scope: app + shared. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..");
const LANGS = ["en", "pl"];
const FORMS = ["one", "few", "many", "other"];

/** branches of other areas that test APP.do_all, each with where it is */
const DO_ALL_BRANCHES = [
  { key: "config.exOut", where: "web/pages/config.js: APP.do_all ? 'exOut' : 'exOutNoDa'" },
  { key: "config.imMachine", where: "web/pages/config.js: APP.do_all ? 'imMachine' : 'imMachineNoDa'" },
  { key: "config.imMachineOpt", where: "web/pages/config.js: APP.do_all ? 'imMachineOpt' : 'imMachineOptNoDa'" },
  { key: "config.imDoneDoAll", where: "web/pages/config.js: the done note of an import that set up Do everything" },
  { key: "sync.what.localDa", where: "web/sync.js: APP.do_all ? 'sync.what.localDa' : 'sync.what.local'" },
  { key: "sync.join.mDoAll", where: "web/sync.js: if (m.do_all && APP.do_all)" },
];
/** web/guide.js GUIDE_DO_ALL: [page, section, item or -1 for the whole section], counted from 0 */
const GUIDE_DO_ALL = [["inbox", 2, 4], ["prepare", 1, -1], ["settings", 0, 2]];

/** every key of every language: { en: Map(key → value), pl: … } plus the file that added it */
function dictionaries() {
  const out = Object.fromEntries(LANGS.map((l) => [l, new Map()]));
  const files = {};
  const flat = (prefix, obj, lang, file) => {
    for (const [k, v] of Object.entries(obj || {})) {
      const key = prefix + "." + k;
      const plural = v && typeof v === "object" && Object.keys(v).length && Object.keys(v).every((f) => FORMS.includes(f));
      if (typeof v === "string" || plural || (v && v.__raw !== undefined)) { out[lang].set(key, v); files[key] = file; }
      else if (v && typeof v === "object" && !Array.isArray(v)) flat(key, v, lang, file);
    }
  };
  for (const lang of LANGS) {
    const dir = path.join(ROOT, "web", "lang", lang);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js")).sort()) {
      const rel = `web/lang/${lang}/${f}`;
      const ctx = { I18N: { add: (l, area, obj) => flat(area, obj, l, rel), raw: (h) => ({ __raw: h }) } };
      vm.runInNewContext(fs.readFileSync(path.join(dir, f), "utf8"), ctx, { filename: rel });
    }
  }
  return { keys: out, files };
}

/** every string literal of src/*.ts outside src/pipeline.ts, and those of src/pipeline.ts */
function literals() {
  const outside = new Set(), pipeline = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, "src")).filter((x) => x.endsWith(".ts"))) {
    const text = fs.readFileSync(path.join(ROOT, "src", f), "utf8");
    const set = f === "pipeline.ts" ? pipeline : outside;
    for (const m of text.matchAll(/["'`]([a-z][a-z0-9_]*)["'`]/g)) set.add(m[1]);
  }
  return { outside, pipeline };
}

/** the classes: { classOf(key) → { cls, why }, counts per language, lists } */
function classify() {
  const { keys, files } = dictionaries();
  const lit = literals();
  const guideCut = (k) => {
    for (const [page, s, i] of GUIDE_DO_ALL) {
      const p = `guide.${page}.s${s + 1}.`;
      // an item (i<n>.name, i<n>.text) or, in a section of tips, the tip t<n>
      if (i < 0 ? k.startsWith(p) : (k.startsWith(`${p}i${i + 1}.`) || k === `${p}t${i + 1}`)) return `web/guide.js GUIDE_DO_ALL ${page} section ${s + 1}${i < 0 ? "" : " item " + (i + 1)}`;
    }
    return null;
  };
  const all = new Set([...keys.en.keys(), ...keys.pl.keys()]);
  const cls = new Map();
  for (const k of all) {
    let c = null;
    if (k.startsWith("doall.code.")) {
      const code = k.slice("doall.code.".length);
      if (lit.outside.has(code)) c = { cls: "shared", why: `the code ${code} is thrown outside src/pipeline.ts` };
      else c = { cls: "feature-only", why: lit.pipeline.has(code) ? `the code ${code} occurs only in src/pipeline.ts` : `the code ${code} occurs nowhere in src/` };
    } else if (k.startsWith("doall.")) c = { cls: "feature-only", why: "the doall area: web/pages/doall.js runs only while APP.do_all is true" };
    else if (/^tour\.(?:.*\.)?doall\./.test(k)) c = { cls: "feature-only", why: "web/tour.js adds the doall step only while APP.do_all is true" };
    else if (guideCut(k)) c = { cls: "feature-only", why: guideCut(k) };
    else if (/\.text$/.test(k) && all.has(k + "NoDa")) c = { cls: "feature-only", why: "web/guide.js shows the NoDa twin while APP.do_all is false" };
    else {
      const b = DO_ALL_BRANCHES.find((x) => x.key === k);
      c = b ? { cls: "feature-only", why: b.where } : { cls: "app", why: "" };
    }
    cls.set(k, c);
  }
  const counts = {};
  for (const lang of LANGS) {
    const n = { total: keys[lang].size, "feature-only": 0, shared: 0, app: 0 };
    for (const k of keys[lang].keys()) n[cls.get(k).cls]++;
    counts[lang] = n;
  }
  const inScope = [...cls].filter(([, v]) => v.cls !== "feature-only").map(([k]) => k).sort();
  const shared = [...cls].filter(([, v]) => v.cls === "shared").map(([k]) => k).sort();
  // shared keys shadowed by an err.* key of the same code unless the caller names the area
  const shadowed = shared.filter((k) => all.has("err." + k.slice("doall.code.".length)));
  return { classOf: (k) => cls.get(k) || null, counts, inScope, shared, shadowed, keys, files, all };
}

/** the shared rule recomputed from scratch, for the test: { key: true } */
function sharedRule() {
  const { keys } = dictionaries();
  const { outside } = literals();
  return [...keys.en.keys()].filter((k) => k.startsWith("doall.code.") && outside.has(k.slice(11))).sort();
}

module.exports = { classify, dictionaries, sharedRule, DO_ALL_BRANCHES, GUIDE_DO_ALL, LANGS };
