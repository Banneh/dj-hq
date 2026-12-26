/* Static completeness (S10 of the screens runbook): a scan of web/ for every page, every opener (a
 * top-level function that calls dialog, modal, uiConfirm, showMenu or showPopover) and, inside each
 * opener, every call site of those primitives and of toast. Each call site is a branch
 * (`exportXml#dialog`, `exportXml#failed`); content that changes inside one call is a branch the
 * author adds below with its condition quoted (`exportXml#none`). An opener with parameters and two or
 * more callers is reported and marked a wrapper or not (WRAPPERS); a wrapper's callers are its entry
 * points, each mapped like an opener (`newsDialog` through `openNews` and `maybeShowNews`).
 *
 * Every page, opener, branch and entry point must be named by a state's `covers`, an exclusion or a
 * missing entry. A toast branch whose text is a common.* wrapper or a bare errText may instead be
 * answered by a text sheet (`sheet`), counted on its own line. While the scenarios are not written the
 * gaps are printed and the check passes; FATAL_GAPS makes a gap fatal. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
/** on: an unnamed page, opener, branch or entry point fails npm run test:screens */
const FATAL_GAPS = true;
const PRIMITIVES = ["dialog", "modal", "uiConfirm", "showMenu", "showPopover"];

/** branches inside one call, added by hand: [item, condition] */
const EXTRA_BRANCHES = [
  ["exportXml#none", "the dialog's sub line without a playlist: `lists.length ? … : th('prepare.xml.none')`"],
];
/** openers with parameters and two or more callers: a wrapper (its callers are the entry points) or not */
const WRAPPERS = {
  ibAskReplace: { wrapper: false, why: "the two file names only fill its question; it is one dialog from every caller" },
  openBackups: { wrapper: false, why: "the run only chooses which entries the list shows first" },
  kitShowOpen: { wrapper: false, why: "the filter only chooses whose options its menu lists (listkit.js)" },
  newsDialog: { wrapper: true, why: "its list, title and sub come from its two callers, openNews and maybeShowNews" },
  sbAskName: { wrapper: true, why: "its title, button and starting name come from its callers, sbNewSet and sbRenameSet" },
  ibPickDest: { wrapper: true, why: "its heading and row label are text keys its callers pass (Downloads, Settings)" },
  stTypePath: { wrapper: true, why: "its title, placeholder and next step come from its callers" },
  undoRefs: { wrapper: false, why: "the refs only choose what is undone; its confirmation and toasts are its own" },
  openHistory: { wrapper: false, why: "the id or file only chooses whose history the dialog shows" },
  openCheckMatch: { wrapper: false, why: "the id only chooses where the queue starts" },
  daConfigure: { wrapper: false, why: "the start step only chooses the wizard's first page" },
  openCheckNames: { wrapper: false, why: "the scope only chooses which names are listed" },
  openAssign: { wrapper: false, why: "the id only chooses the track whose files are listed" },
  openRename: { wrapper: false, why: "the keys only choose which files the dialog lists (one row's, or the playlist's)" },
  stAiffToast: { wrapper: false, why: "the report only fills its own toast or dialog" },
  openBackups: { wrapper: false, why: "the run only chooses which conversion's files it opens on" },
  ppConvertAsk: { wrapper: false, why: "the preview only fills its own dialog" },
  uiAddLibrary: { wrapper: false, why: "a failed link only fills the field of its own dialog" },
  rbTurnOn: { wrapper: false, why: "the argument only says what runs once it is on; it is one question from every caller" },
  stRbResult: { wrapper: false, why: "the result only fills its own dialog" },
  syncWizard: { wrapper: false, why: "the mode chooses which of its own flows it opens (set up or join)" },
  rblNodeMenu: { wrapper: false, why: "the anchor and id only choose which node of the tree the menu is for" },
  scSignOut: { wrapper: false, why: "`again` only skips its confirmation when the user retries a sign-out that was not confirmed" },
};

/** the source with comments, strings, templates and regexes blanked out (same length), and its top-level functions */
function parse(src) {
  const out = src.split("");
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " "; };
  let i = 0, depth = 0;
  const tpl = [];   // brace depth at which each open template's ${ … } began
  let prev = "";    // the last significant character
  const regexOk = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev);
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === "/" && n === "/") { const e = src.indexOf("\n", i); const end = e < 0 ? src.length : e; blank(i, end); i = end; continue; }
    if (c === "/" && n === "*") { const e = src.indexOf("*/", i + 2); const end = e < 0 ? src.length : e + 2; blank(i, end); i = end; continue; }
    if (c === "'" || c === '"') { let j = i + 1; while (j < src.length && src[j] !== c) { if (src[j] === "\\") j++; j++; } blank(i + 1, j); i = j + 1; prev = c; continue; }
    if (c === "`" || (c === "}" && tpl.length && tpl[tpl.length - 1] === depth)) {
      if (c === "}") tpl.pop();
      let j = i + 1;
      while (j < src.length && src[j] !== "`" && !(src[j] === "$" && src[j + 1] === "{")) { if (src[j] === "\\") j++; j++; }
      blank(i + 1, j);
      if (src[j] === "$") { tpl.push(depth); i = j + 2; prev = "{"; continue; }
      i = j + 1; prev = "`"; continue;
    }
    if (c === "/" && regexOk()) {
      let j = i + 1, cls = false;
      while (j < src.length && (cls || src[j] !== "/") && src[j] !== "\n") { if (src[j] === "\\") j++; else if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; j++; }
      blank(i + 1, j); i = j + 1; while (/[a-z]/.test(src[i] || "")) i++; prev = "/"; continue;
    }
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  const code = out.join("");
  // top-level functions: `function f(` / `async function f(` / `const f = (…) =>` / `const f = async (…) =>` at depth 0
  const fns = [];
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{|^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>\s*\{/gm;
  let m;
  while ((m = re.exec(code))) {
    const name = m[1] || m[3];
    const params = (m[2] != null ? m[2] : m[4] != null ? m[4] : m[5] || "").trim();
    let j = re.lastIndex - 1, d = 0;
    for (; j < code.length; j++) { if (code[j] === "{") d++; else if (code[j] === "}") { d--; if (!d) break; } }
    fns.push({ name, params, start: m.index, bodyStart: re.lastIndex, end: j, line: code.slice(0, m.index).split("\n").length });
  }
  return { code, fns };
}

/** the text of a call's arguments from the open paren at `at` (in the real source) */
function callArgs(src, at) {
  let d = 0, j = at;
  for (; j < src.length; j++) { if (src[j] === "(") d++; else if (src[j] === ")") { d--; if (!d) break; } }
  return src.slice(at + 1, j);
}

function scan() {
  const files = [...fs.readdirSync(path.join(ROOT, "web")).filter((f) => f.endsWith(".js")).map((f) => "web/" + f),
    ...fs.readdirSync(path.join(ROOT, "web", "pages")).filter((f) => f.endsWith(".js")).map((f) => "web/pages/" + f)].sort();
  const pages = [], all = [];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const { code, fns } = parse(src);
    for (const m of code.matchAll(/^PAGES\.([A-Za-z_$][\w$]*)\s*=/gm)) pages.push({ id: m[1], file: rel });
    for (const f of fns) all.push({ ...f, file: rel, src, code });
  }
  const isPrim = (f) => f.file === "web/app.js" && [...PRIMITIVES, "toast"].includes(f.name);
  const openers = [];
  for (const f of all) {
    if (isPrim(f)) continue;
    const body = f.code.slice(f.bodyStart, f.end);
    const sites = [];
    for (const m of body.matchAll(/(?<![\w$.])(dialog|modal|uiConfirm|showMenu|showPopover|toast)\s*\(/g)) {
      const at = f.bodyStart + m.index + m[0].length - 1;
      sites.push({ prim: m[1], at, args: callArgs(f.src, at) });
    }
    if (!sites.some((s) => s.prim !== "toast")) continue;
    const used = new Map();
    const branches = sites.map((s) => {
      let label = s.prim, key = null, sheet = false;
      if (s.prim === "toast") {
        const k = /\b(?:t|th|tn|tnh)\(\s*['"`]([\w.]+)['"`]/.exec(s.args);
        key = k ? k[1] : null;
        label = key ? key.split(".").pop() : /^\s*errText\(/.test(s.args) ? "errText" : "toast";
        sheet = (key && key.startsWith("common.")) || (!key && /^\s*errText\(/.test(s.args));
      }
      const n = (used.get(label) || 0) + 1;
      used.set(label, n);
      return { name: `${f.name}#${n > 1 ? label + n : label}`, prim: s.prim, key, sheet };
    });
    const callers = all.filter((g) => g !== f && new RegExp(`(?<![\\w$.])${f.name}\\s*\\(`).test(g.code.slice(g.bodyStart, g.end))).map((g) => g.name);
    openers.push({ name: f.name, file: f.file, line: f.line, params: f.params, branches, callers: [...new Set(callers)] });
  }
  // wrappers: parameters and two or more callers
  const wrapperCandidates = openers.filter((o) => o.params && o.callers.length >= 2);
  for (const o of wrapperCandidates) { o.candidate = true; const w = WRAPPERS[o.name]; if (w) { o.wrapper = !!w.wrapper; o.why = w.why; } }
  // items to cover
  const items = [];
  for (const p of pages) items.push({ item: "page:" + p.id, kind: "page", file: p.file });
  for (const o of openers) {
    if (o.wrapper) { for (const c of o.callers) items.push({ item: c, kind: "entry", via: o.name, file: o.file }); continue; }
    const prims = o.branches.filter((b) => b.prim !== "toast");
    if (o.branches.length === 1) items.push({ item: o.name, kind: "opener", file: o.file, prim: prims[0].prim });
    else for (const b of o.branches) items.push({ item: b.name, kind: b.prim === "toast" ? "toast" : "branch", file: o.file, key: b.key, sheetable: b.sheet, opener: o.name });
  }
  for (const [name, why] of EXTRA_BRANCHES) items.push({ item: name, kind: "branch", file: (openers.find((o) => name.startsWith(o.name + "#")) || {}).file, condition: why, opener: name.split("#")[0] });
  return { pages, openers, items, wrapperCandidates };
}

/** names every item by covers, exclusions, missing entries or a sheet; returns the totals and the gaps */
function completeness(groups, { sheetKeys = new Set() } = {}) {
  const { excluded } = require("./exclusions");
  const s = scan();
  const covered = new Map(), missing = new Map();
  for (const g of groups) {
    for (const st of g.states) for (const c of st.covers || []) covered.set(c, (covered.get(c) || []).concat(g.id + "/" + st.id));
    for (const m of g.missing) for (const c of m.covers || []) missing.set(c, m.id);
  }
  const rows = [];
  for (const it of s.items) {
    let how = null;
    if (covered.has(it.item)) how = "state";
    else if (it.opener && covered.has(it.opener) && it.kind === "branch" && s.openers.find((o) => o.name === it.opener).branches.filter((b) => b.prim !== "toast").length === 1) how = "state";
    else if (excluded(it)) how = "excluded " + excluded(it).decision;
    else if (missing.has(it.item)) how = "missing " + missing.get(it.item);
    else if (it.kind === "toast" && it.sheetable && it.key && sheetKeys.has(it.key)) how = "sheet";
    rows.push({ ...it, how });
  }
  const unmarked = s.wrapperCandidates.filter((o) => o.wrapper === undefined).map((o) => o.name);
  const gaps = rows.filter((r) => !r.how).map((r) => r.item);
  const totals = { pages: s.pages.length, openers: s.openers.length, branches: s.openers.reduce((n, o) => n + o.branches.length, 0) + EXTRA_BRANCHES.length,
    wrappers: s.openers.filter((o) => o.wrapper).length, entryPoints: rows.filter((r) => r.kind === "entry").length, items: rows.length,
    byState: rows.filter((r) => r.how === "state").length, excluded: rows.filter((r) => r.how && r.how.startsWith("excluded")).length,
    missing: rows.filter((r) => r.how && r.how.startsWith("missing")).length, sheet: rows.filter((r) => r.how === "sheet").length, gaps: gaps.length };
  return { ...s, rows, gaps, unmarked, totals, fatal: FATAL_GAPS && (gaps.length > 0 || unmarked.length > 0) };
}

module.exports = { scan, completeness, parse, FATAL_GAPS, EXTRA_BRANCHES, WRAPPERS };
