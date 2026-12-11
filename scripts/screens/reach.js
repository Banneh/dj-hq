/* Which string keys the UI can show (S2 of the screens runbook): every key of each language is in
 * scope. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..", "..");
const LANGS = ["en", "pl"];
const FORMS = ["one", "few", "many", "other"];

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

/** the keys: how many each language holds, all of them (sorted, in scope), the values and the files */
function classify() {
  const { keys, files } = dictionaries();
  const all = new Set([...keys.en.keys(), ...keys.pl.keys()]);
  const counts = Object.fromEntries(LANGS.map((lang) => [lang, { total: keys[lang].size }]));
  return { counts, inScope: [...all].sort(), keys, files, all };
}

module.exports = { classify, dictionaries, LANGS };
