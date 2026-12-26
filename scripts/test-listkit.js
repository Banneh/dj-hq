/* Offline checks of the shared list parts (web/listkit.js): the Show menu's rules, the line above a list, sorting,
 * arrow keys and focus after a redraw, selection, their strings in both languages, and the time on a large list.
 *
 *   npm run test:listkit
 *
 * The script runs in a sandbox with its own i18n and a fake DOM just large enough for it; no window, no server,
 * no build. How the parts look and behave in the app is the screens tool's (fixture zlist). */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
let failed = 0, passed = 0;
const TESTS = [];
const test = (name, fn) => TESTS.push([name, fn]);
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const clone = (v) => v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v;
const same = (got, want, msg) => assert.deepStrictEqual(clone(got), want, msg);   // arrays made in the sandbox have its prototypes

/* ---------- a DOM of rows ---------- */
class Node {
  constructor(tag, attrs = {}, children = []) {
    this.tagName = tag.toUpperCase(); this.attrs = {}; this.children = []; this.parentElement = null;
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
    for (const c of children) this.add(c);
  }
  add(c) { c.parentElement = this; this.children.push(c); return c; }
  get id() { return this.attrs.id || ""; }
  get type() { return this.attrs.type || ""; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  contains(x) { for (; x; x = x.parentElement) if (x === this) return true; return false; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) {
    if (sel === "[data-key]") return this.all().filter((x) => x.getAttribute("data-key") !== null);
    if (sel === "FOCUSABLE") return this.all().filter((x) => ["BUTTON", "A", "INPUT", "SELECT"].includes(x.tagName));
    return [];
  }
  closest(sel) {
    const is = sel === ".pick-ck" ? (x) => x.cls === "pick-ck" : sel === "button" ? (x) => x.tagName === "BUTTON" : () => false;
    for (let x = this; x; x = x.parentElement) if (is(x)) return x;
    return null;
  }
  get isConnected() { return true; }
  focus() { this.doc.activeElement = this; this.doc.fire("focusin", { target: this }); }
  scrollIntoView() { this.doc.scrolled.push(this.getAttribute("data-key")); }
}

/** a sandbox: i18n, the common strings, listkit.js */
function world({ lang = "en", prefs = {} } = {}) {
  const listeners = {}, stored = [], opened = [];
  const root = new Node("div", { id: "list" });
  const body = new Node("body");
  const doc = {
    body, documentElement: new Node("html"), activeElement: null, scrolled: [],
    querySelector: (sel) => sel === "#list" ? root : null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, e) { for (const fn of listeners[type] || []) fn(e); return e; },
  };
  doc.activeElement = body;
  const sandbox = {
    console, Intl, PAGE: "likes", PAGES: {}, PREFS: clone(prefs), TOUR: null, MENU: null,
    navigator: { platform: "MacIntel" }, window: { innerHeight: 800 },
    FOCUSABLE: "FOCUSABLE",
    esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    icon: (n) => `[${n}]`,
    topOverlay: () => null,
    setPref: (k, v) => { sandbox.PREFS[k] = v; stored.push([k, clone(v)]); },
    showPopover: (a, html, o) => { opened.push({ html, o }); return null; },
    document: doc,
  };
  const ctx = vm.createContext(sandbox);
  for (const f of ["web/i18n.js", "web/lang/en/common.js", "web/lang/pl/common.js", "web/listkit.js"]) vm.runInContext(read(f), ctx, { filename: f });
  const run = (code) => vm.runInContext(code, ctx);
  run(`I18N.init(${JSON.stringify(lang)})`);
  return { ctx, run, stored, opened, doc, root, put: (name, v) => { ctx[name] = v; } };
}

/** a filter over six tracks: two options that exclude each other in one group, two more groups */
const ROWS = [
  { id: "a", have: true, fresh: true, cue: false, bpm: 128, title: "Beta 10" },
  { id: "b", have: true, fresh: false, cue: true, bpm: 120, title: "Beta 2" },
  { id: "c", have: false, fresh: true, cue: true, bpm: null, title: "alpha" },
  { id: "d", have: false, fresh: false, cue: false, bpm: 140, title: "Ćma" },
  { id: "e", have: false, fresh: false, cue: true, bpm: 120, title: "Cma" },
  { id: "f", have: true, fresh: false, cue: false, bpm: "", title: "Zed" },
];
const FILTER = `
  var CHANGED = 0, FROM = 0, OLD = null, FRESH_ON = true;
  var F = showFilter({ id: 'likes.main',
    groups: [
      { id: 'state', options: [
        { id: 'missing', label: () => 'Missing', test: r => !r.have },
        { id: 'have', label: () => 'In the collection', test: r => r.have, name: () => 'owned', tip: () => 'tip "x"' } ] },
      { id: 'new', options: [ { id: 'fresh', label: () => 'Just added', test: r => r.fresh, when: () => FRESH_ON } ] },
      { id: 'cue', options: [ { id: 'nocue', label: () => 'No cues', test: (r, c) => c.cue(r) } ] } ],
    defaults: ['missing'], keep: KEEP, from: () => { FROM++; return OLD; },
    ctx: () => ({ cue: r => !r.cue }), rows: () => ROWS, changed: () => { CHANGED++; } });`;
function filterWorld(keep, o) {
  const w = world(o);
  w.put("ROWS", clone(ROWS)); w.put("KEEP", keep);
  w.run(FILTER);
  w.ids = () => clone(w.run("F.apply(ROWS)")).map((r) => r.id).join("");
  return w;
}

test("Show: OR inside a group, AND between groups; no choice gives the same array back", () => {
  const w = filterWorld(false);
  same(w.run("F.ids()"), ["missing"], "the defaults");
  assert.strictEqual(w.ids(), "cde");
  w.run("F.set(['have', 'missing'])");
  assert.strictEqual(w.ids(), "abcdef", "both of one group: either");
  w.run("F.set(['missing', 'have', 'fresh'])");
  assert.strictEqual(w.ids(), "ac", "and fresh");
  w.run("F.set(['missing', 'nocue'])");
  assert.strictEqual(w.ids(), "d", "the test gets ctx");
  w.run("F.set([])");
  same(w.run("F.ids()"), []);
  assert.strictEqual(w.run("F.on()"), false);
  assert.strictEqual(w.run("F.apply(ROWS) === ROWS"), true);
  w.run("F.set(null)");
  same(w.run("F.ids()"), ["missing"], "set(null) = the defaults again");
  assert.strictEqual(w.run("CHANGED"), 0, "set is silent");
});

test("Show: ids in menu order, unknown ids dropped, an option that is not offered does not filter", () => {
  const w = filterWorld(true);
  w.run("F.set(['nocue', 'gone', 'missing'])");
  same(w.run("PREFS['show.likes.main']"), ["nocue", "missing"]);
  same(w.run("F.ids()"), ["missing", "nocue"], "menu order");
  w.run("F.set(['fresh', 'missing'])");
  w.run("FRESH_ON = false");
  same(w.run("F.ids()"), ["missing"]);
  assert.strictEqual(w.ids(), "cde");
  same(w.run("Object.keys(F.counts())"), ["missing", "have", "nocue"]);
  w.run("F.toggle('have'); FRESH_ON = true");
  same(w.run("F.ids()"), ["missing", "have", "fresh"], "what was chosen for it stays while it is away");
  w.run("F.toggle('nonsense')");
  assert.strictEqual(w.run("CHANGED"), 1, "an unknown id changes nothing");
});

test("Show: toggle and clear store and then draw; clear shows all also where defaults exist", () => {
  const w = filterWorld(true);
  w.run("F.toggle('nocue')");
  same(w.run("F.ids()"), ["missing", "nocue"], "added to the defaults");
  assert.strictEqual(w.run("F.has('nocue') && CHANGED === 1"), true);
  w.run("F.clear()");
  same(w.run("F.ids()"), []);
  same(w.stored.map((x) => x[0]), ["show.likes.main", "show.likes.main"]);
  const m = filterWorld(false);
  m.run("F.toggle('have')");
  assert.strictEqual(m.stored.length, 0, "keep false: nothing saved");
  same(m.run("F.ids()"), ["missing", "have"]);
});

test("Show: from is read once, and only while nothing is saved", () => {
  const w = filterWorld(true);
  w.run("OLD = ['have', 'gone']");
  same(w.run("F.ids()"), ["have"]);
  w.run("F.ids(); F.has('have')");
  assert.strictEqual(w.run("FROM"), 1);
  same(w.stored, [["show.likes.main", ["have"]]]);
  const none = filterWorld(true);
  same(none.run("F.ids()"), ["missing"], "no older setting: the defaults");
  none.run("F.ids()");
  assert.strictEqual(none.run("FROM"), 1);
  assert.strictEqual(none.stored.length, 0);
  const saved = filterWorld(true, { prefs: { "show.likes.main": [] } });
  saved.run("OLD = ['have']");
  same(saved.run("F.ids()"), []);
  assert.strictEqual(saved.run("FROM"), 0);
});

test("Show: counts are the rows of the whole list that match each option alone", () => {
  const w = filterWorld(false);
  same(w.run("F.counts()"), { missing: 3, have: 3, fresh: 2, nocue: 3 });
});

test("Show: the button says what is chosen, in both languages; compact puts the label outside", () => {
  const en = filterWorld(false);
  en.run("F.set(['nocue', 'have'])");
  const html = en.run("F.button()");
  assert.ok(html.startsWith('<button type="button" class="btn show-btn on" id="show-likes-main" aria-haspopup="menu" aria-expanded="false" title="Show: owned, no cues" aria-label="Show: owned, no cues">'), html);
  assert.ok(html.includes('[sliders]<span class="show-tx">Show: owned, no cues</span>[chevronDown]'), html);
  en.run("F.set([])");
  assert.ok(en.run("F.button()").includes('class="btn show-btn" id="show-likes-main"'));
  assert.ok(en.run("F.button()").includes(">Show: all</span>"));
  const c = en.run("F.button({ compact: true, align: 'right' })");
  assert.ok(c.startsWith('<div class="show-c"><span class="show-l">Show</span><button'), c);
  assert.ok(c.includes('<span class="show-tx">all</span>') && !c.includes("[sliders]"), c);
  const pl = filterWorld(false, { lang: "pl" });
  assert.ok(pl.run("F.button()").includes(">Pokaż: missing</span>"));
  pl.run("F.set([])");
  assert.ok(pl.run("F.button()").includes(">Pokaż: wszystkie</span>"));
});

test("Show: the menu's items", () => {
  const w = filterWorld(false);
  const items = w.run("F.items()");
  assert.ok(items.includes('<button type="button" class="menu-item show-it checked" role="menuitemcheckbox" aria-checked="true" data-show="missing" tabindex="-1">'), items);
  assert.ok(items.includes('class="menu-item show-it" role="menuitemcheckbox" aria-checked="false" data-show="have" tabindex="-1" title="tip &quot;x&quot;">'), items);
  assert.ok(items.includes('<span class="show-ck" aria-hidden="true">[check]</span><span class="mi-tx">In the collection</span><span class="n">3</span>'), items);
});

test("Show: during the tour every filter reads nothing and stores nothing", () => {
  const w = filterWorld(true);
  w.put("TOUR", { demo: true });
  w.run("OLD = ['have']; F.set(['have']); F.toggle('nocue'); F.clear()");
  same(w.run("F.ids()"), []);
  assert.strictEqual(w.stored.length, 0);
  assert.strictEqual(w.run("FROM"), 0);
});

test("listCount: nothing for the whole list; the numbers, the picked rows and Clear; a cut list", () => {
  const w = filterWorld(false);
  w.run("F.set([])");
  assert.strictEqual(w.run("listCount({ shown: 6, total: 6, filter: F })"), "");
  assert.strictEqual(w.run("listCount({ shown: 3, total: 6, filter: F })"), '<p class="list-n" role="status"><b>3</b> of 6 tracks</p>', "a search alone: no Clear");
  w.run("F.set(['have'])");
  assert.strictEqual(w.run("listCount({ shown: 6, total: 6, filter: F, pick: { size: 2 } })"),
    '<p class="list-n" role="status"><b>6</b> of 6 tracks · selected: 2 <button type="button" class="btn btn-ghost btn-sm" id="show-likes-main-clear">Clear</button></p>');
  assert.strictEqual(w.run("listCount({ shown: 1, total: 1, always: true, unit: 'files', pick: { size: 0 } })"), '<p class="list-n" role="status"><b>1</b> of 1 file</p>');
  assert.strictEqual(w.run("listCount({ shown: 5000, total: 5000, cap: 1000 })"), '<p class="list-n" role="status">first <b>1,000</b> of 5,000 tracks</p>');
  const pl = world({ lang: "pl" });
  assert.strictEqual(pl.run("listCount({ shown: 1, total: 22, unit: 'files' })"), '<p class="list-n" role="status"><b>1</b> z 22 plików</p>');
});

const SORT = `
  var CHANGED = 0;
  var COLS = { title: { label: () => 'Title', get: r => r.title }, bpm: { label: () => 'BPM', get: r => r.bpm, type: 'num', cls: 'r' },
    added: { label: () => 'Added', get: r => r.added, type: 'num', first: 'desc' } };
  var S = listSort({ id: 'missing', cols: COLS, base: { label: () => 'Playlist order' }, changed: () => { CHANGED++; } });
  var B = listSort({ id: 'coll.main', cols: COLS, base: { col: 'added', dir: 'desc' }, changed: () => {} });`;
function sortWorld(o) {
  const w = world(o);
  w.put("ROWS", ROWS.map((r, i) => ({ ...r, added: i })));
  w.run(SORT);
  w.order = (s = "S") => clone(w.run(`${s}.apply(ROWS)`)).map((r) => r.id).join("");
  w.at = (s = "S") => clone(w.run(`[${s}.col, ${s}.dir]`));
  return w;
}

test("sort: first direction, the other, then the base order", () => {
  const w = sortWorld();
  same(w.at(), ["", ""]);
  assert.strictEqual(w.run("S.apply(ROWS) === ROWS"), true, "untouched");
  w.run("S.click('bpm')"); same(w.at(), ["bpm", "asc"]);
  w.run("S.click('bpm')"); same(w.at(), ["bpm", "desc"]);
  w.run("S.click('bpm')"); same(w.at(), ["", ""]);
  w.run("S.click('added')"); same(w.at(), ["added", "desc"], "its first direction");
  w.run("S.click('added')"); same(w.at(), ["added", "asc"]);
  w.run("S.click('added')"); same(w.at(), ["", ""]);
  assert.strictEqual(w.run("CHANGED"), 6);
});

test("sort: a base that is a column", () => {
  const w = sortWorld();
  same(w.at("B"), ["added", "desc"]);
  assert.strictEqual(w.order("B"), "fedcba");
  w.run("B.click('added')"); same(w.at("B"), ["added", "asc"], "on this column: the other one");
  w.run("B.click('added')"); same(w.at("B"), ["added", "desc"], "then the base");
  same(w.run("PREFS['sort.coll.main']"), null);
  w.run("B.click('title')"); same(w.at("B"), ["title", "asc"]);
  w.run("B.click('title')"); w.run("B.click('title')"); same(w.at("B"), ["added", "desc"]);
});

test("sort: stable; rows without a value last in both directions; text by the language's collation", () => {
  const w = sortWorld();
  w.run("S.set('bpm', 'asc')");
  assert.strictEqual(w.order(), "beadcf", "b and e keep their order, c and f have no tempo");
  w.run("S.set('bpm', 'desc')");
  assert.strictEqual(w.order(), "dabecf");
  w.run("S.set('title', 'asc')");
  assert.strictEqual(w.order(), "cbadef", "Beta 2 before Beta 10, case aside; Ć as C in English, in their order");
  const pl = sortWorld({ lang: "pl" });
  pl.run("S.set('title', 'asc')");
  assert.strictEqual(pl.order(), "cbaedf", "Ć after C in Polish");
});

test("sort: a saved column that is gone reads as the base; the choice is remembered", () => {
  const w = sortWorld({ prefs: { "sort.missing": { col: "gone", dir: "asc" }, "sort.coll.main": { col: "gone", dir: "asc" } } });
  same(w.at(), ["", ""]);
  same(w.at("B"), ["added", "desc"]);
  const kept = sortWorld({ prefs: { "sort.missing": { col: "bpm", dir: "desc" } } });
  same(kept.at(), ["bpm", "desc"]);
  kept.run("S.set('')");
  same(kept.stored, [["sort.missing", null]]);
});

test("sort: header cells and the Sort list", () => {
  const w = sortWorld();
  assert.strictEqual(w.run("S.head('bpm')"), '<span role="columnheader" class="r"><button type="button" class="sort-b" id="sort-missing-bpm">BPM[arrowUp]</button></span>');
  w.run("S.set('bpm', 'desc')");
  assert.strictEqual(w.run("S.head('bpm')"), '<span role="columnheader" class="r sorted" aria-sort="descending"><button type="button" class="sort-b" id="sort-missing-bpm">BPM[arrowDown]</button></span>');
  assert.strictEqual(w.run("S.head('title', { tag: 'th' })"), '<th scope="col"><button type="button" class="sort-b" id="sort-missing-title">Title[arrowUp]</button></th>');
  const sel = w.run("S.select()");
  assert.ok(sel.startsWith('<label class="sort-sel"><span>Sort</span><span class="select-wrap"><select id="sort-missing"><option value="">Playlist order</option><option value="title:asc">Title, ascending</option><option value="title:desc">Title, descending</option>'), sel);
  assert.ok(sel.includes('<option value="bpm:desc" selected>BPM, descending</option>'), sel);
  const b = w.run("B.select()");
  assert.ok(b.includes('id="sort-coll-main"><option value="title:asc">') && b.includes('<option value="added:desc" selected>'), b);
  // a click on a header button and a choice in the list reach the sort
  const btn = new Node("button", { id: "sort-missing-title" });
  w.doc.fire("click", { target: btn });
  same(w.at(), ["title", "asc"]);
  w.doc.fire("change", { target: { id: "sort-missing", value: "bpm:asc" } });
  same(w.at(), ["bpm", "asc"]);
});

/** a pick over 100 keys, none of them drawn */
function pickWorld() {
  const w = world();
  w.put("KEYS", Array.from({ length: 100 }, (_, i) => "k" + i));
  w.run("var CHANGED = 0; var P = listPick({ id: 'collection', unit: 'files', keys: () => KEYS, changed: () => { CHANGED++; } })");
  return w;
}

test("selection: a range over rows that are not in the DOM", () => {
  const w = pickWorld();
  w.run("P.click('k10', true, false); P.click('k13', true, true)");
  same(w.run("P.list()"), ["k10", "k11", "k12", "k13"]);
  w.run("P.click('k11', false, true)");
  same(w.run("P.list()"), ["k10"], "from the last clicked row (k13) to this one");
  w.run("P.click('k3', true, true)");
  assert.strictEqual(w.run("P.size"), 9, "k3 to k11");
  assert.strictEqual(w.run("CHANGED"), 4);
});

test("selection: Shift+arrows grow and shrink from where they started", () => {
  const w = pickWorld();
  w.run("P.toggle('k50'); P.toggle('k5'); P.extend('k5', 'k6'); P.extend('k6', 'k7')");
  same(w.run("P.list()"), ["k5", "k6", "k7", "k50"]);
  w.run("P.extend('k7', 'k6'); P.extend('k6', 'k5'); P.extend('k5', 'k4')");
  same(w.run("P.list()"), ["k4", "k5", "k50"]);
});

test("selection: hidden picks are kept and counted, never listed; all() works on the visible rows only", () => {
  const w = pickWorld();
  w.run("P.set(['k1', 'k2', 'k3']); KEYS = ['k2', 'k4', 'k5']");
  same(w.run("P.list()"), ["k2"]);
  assert.strictEqual(w.run("P.size"), 1);
  assert.strictEqual(w.run("P.hidden"), 2);
  w.run("P.all()");
  same(w.run("P.list()"), ["k2", "k4", "k5"]);
  assert.strictEqual(w.run("P.hidden"), 2);
  w.run("P.all()");
  same([w.run("P.size"), w.run("P.hidden")], [0, 2], "all on: all off, the hidden ones stay");
  w.run("P.clear()");
  assert.strictEqual(w.run("P.hidden"), 0, "Clear drops them too");
  w.run("P.set(['k4', 'k5']); P.prune(['k5', 'k9'])");
  assert.strictEqual(w.run("P.has('k4')"), false);
  assert.strictEqual(w.run("P.has('k5')"), true);
});

test("selection: the header box, a row's box and the bar", () => {
  const w = pickWorld();
  assert.strictEqual(w.run("P.head()"), '<input type="checkbox" class="pick-ck" id="pick-collection-all" data-pick="collection" aria-label="Select all visible">');
  assert.strictEqual(w.run("P.box('a\"b', 'Night <Drive>')"), '<input type="checkbox" class="pick-ck" data-pick="collection" data-pick-key="a&quot;b" aria-label="Select Night &lt;Drive&gt;">');
  assert.strictEqual(w.run("P.bar('<i></i>')"), "");
  w.run("P.set(['k1', 'k2'])");
  const bar = w.run("P.bar('<i></i>')");
  assert.strictEqual(bar, '<div class="sel-bar" role="region" aria-label="Selected files"><b role="status">Selected: 2 files</b><i></i><button type="button" class="btn btn-ghost btn-sm" data-pick-clear="collection">Clear</button></div>');
  w.run("KEYS = ['k1']");
  assert.ok(w.run("P.bar('<i></i>')").includes('<span class="faint">Hidden and left out: 1</span>'));
  w.run("KEYS = []");
  const none = w.run("P.bar('<i></i>')");
  assert.ok(none.includes("Selected: 0 files") && !none.includes("<i></i>"), "nothing visible: no actions, the count and Clear: " + none);
});

/** a list of rows with a button each, drawn from `KEYS` */
function navWorld(keys) {
  const w = world();
  w.put("KEYS", keys.slice());
  w.run("var ENTERED = ''; var P = listPick({ id: 'likes', unit: 'tracks', keys: () => KEYS }); var N = listNav({ id: 'likes', root: '#list', keys: () => KEYS, enter: k => { ENTERED = k; }, pick: P })");
  const nav = w.run("N");
  w.paint = () => {
    w.root.children = [];
    for (const k of w.ctx.KEYS) {
      const row = w.root.add(new Node("div", { "data-key": k }, [new Node("button")]));
      row.doc = w.doc; row.children[0].doc = w.doc;
    }
    w.doc.activeElement = w.doc.body;
  };
  w.row = (k) => w.root.children.find((r) => r.getAttribute("data-key") === k);
  w.focused = () => {
    const a = w.doc.activeElement;
    return a === w.doc.body ? null : a.getAttribute("data-key") || a.parentElement.getAttribute("data-key") + ":button";
  };
  w.key = (key, o = {}) => w.doc.fire("keydown", { key, target: w.doc.activeElement, stopped: false, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...o });
  w.paint();
  nav.sync();
  return w;
}

test("rows: one in the Tab order, with its controls; the others are out of it", () => {
  const w = navWorld(["a", "b", "c"]);
  same(w.root.children.map((r) => r.getAttribute("tabindex")), ["0", "-1", "-1"]);
  same(w.root.children.map((r) => r.children[0].getAttribute("tabindex")), [null, "-1", "-1"]);
  w.row("b").children[0].focus();
  same(w.root.children.map((r) => r.getAttribute("tabindex")), ["-1", "0", "-1"], "focus inside a row makes it current");
  same(w.root.children.map((r) => r.children[0].getAttribute("tabindex")), ["-1", null, "-1"]);
  assert.strictEqual(w.run("N.cur"), "b");
  assert.strictEqual(w.run("N.attrs('b')"), 'data-key="b" tabindex="0"');
  assert.strictEqual(w.run("N.attrs('a\"<')"), 'data-key="a&quot;&lt;" tabindex="-1"');
});

test("rows: arrows, Home and End; Enter on the row itself; keys with Ctrl or Alt are left alone", () => {
  const w = navWorld(["a", "b", "c", "d"]);
  w.row("a").focus();
  let e = w.key("ArrowDown");
  assert.ok(e.prevented && e.stopped);
  assert.strictEqual(w.focused(), "b");
  w.key("End"); assert.strictEqual(w.focused(), "d");
  w.key("ArrowDown"); assert.strictEqual(w.focused(), "d", "no wrap");
  w.key("Home"); assert.strictEqual(w.focused(), "a");
  e = w.key("ArrowDown", { altKey: true });
  assert.ok(!e.prevented && w.focused() === "a");
  e = w.key(" ");
  assert.ok(!e.prevented && !e.stopped, "Space stays the player's");
  e = w.key("ArrowRight");
  assert.ok(!e.prevented, "and ← →");
  w.key("Enter");
  assert.strictEqual(w.run("ENTERED"), "a");
  w.run("ENTERED = ''");
  w.row("b").children[0].focus();
  w.key("Enter");
  assert.strictEqual(w.run("ENTERED"), "", "Enter on a button is the button's");
  w.key("ArrowDown");
  assert.strictEqual(w.focused(), "c", "arrows work from a button too");
  w.key("ArrowDown", { shiftKey: true });
  same(w.run("P.list()"), ["c", "d"], "Shift+arrow picks the range");
});

test("rows: a list of another page leaves the rows drawn in its root alone", () => {
  const w = navWorld(["a", "b", "c"]);
  w.run("PAGE = 'rblib'; KEYS = ['c', 'a', 'x']");   // the other page draws the same ids; this list keeps its old order
  w.row("a").focus();
  for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "Enter"]) {
    const e = w.key(key);
    assert.ok(!e.prevented && !e.stopped, key + " is the page's");
    assert.strictEqual(w.focused(), "a", key);
  }
  assert.strictEqual(w.run("kitLoc(document.activeElement)"), null, "and a redraw does not place the focus by it");
});

test("rows: after a redraw the focus is on the same row and control; a removed row gives its place", () => {
  const after = (keys, focus, gone, control = false) => {
    const w = navWorld(keys);
    const el = control ? w.row(focus).children[0] : w.row(focus);
    el.focus();
    w.ctx.KEPT = () => { w.run(`KEYS = KEYS.filter(k => k !== ${JSON.stringify(gone)})`); w.paint(); };
    w.run("N.keep(KEPT)");
    return w.focused();
  };
  assert.strictEqual(after(["a", "b", "c"], "b", "a"), "b", "another row removed");
  assert.strictEqual(after(["a", "b", "c"], "b", "b"), "c", "the row in the middle: the next one");
  assert.strictEqual(after(["a", "b", "c"], "c", "c"), "b", "the last: the last one");
  assert.strictEqual(after(["a"], "a", "a"), null, "the only one: nowhere to go");
  assert.strictEqual(after(["a", "b", "c"], "b", "a", true), "b:button", "the same control");
});

test("20,000 rows: filtered, sorted and selected in under half a second", () => {
  const w = world();
  w.put("BIG", Array.from({ length: 20000 }, (_, i) => ({ id: "t" + i, have: i % 3 === 0, title: "Track " + ((i * 7919) % 20000), bpm: 90 + (i % 80) })));
  w.run(`var F = showFilter({ id: 'big', groups: [{ id: 's', options: [{ id: 'have', label: () => 'Have', test: r => r.have }] }], rows: () => BIG, changed: () => {} });
    var S = listSort({ id: 'big', cols: { title: { label: () => 'Title', get: r => r.title }, bpm: { label: () => 'BPM', get: r => r.bpm, type: 'num' } }, changed: () => {} });
    var KEYS = [];
    var P = listPick({ id: 'big', unit: 'tracks', keys: () => KEYS });
    S.set('title', 'asc'); F.set(['have']);`);
  const t0 = process.hrtime.bigint();
  w.run(`KEYS = S.apply(F.apply(BIG)).map(r => r.id); F.counts(); P.click(KEYS[0], true, false); P.click(KEYS[KEYS.length - 1], true, true); P.list(); P.all(); P.all(); P.head(); P.bar('')`);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`     ${ms.toFixed(0)} ms`);
  assert.ok(ms < 500, ms + " ms");
});

test("strings: every key of the shared parts in both languages", () => {
  const w = world();
  const keys = ["show.label", "show.all", "show.btn", "show.clear", "count.tracks", "count.files", "count.firstTracks", "count.firstFiles", "count.picked",
    "sort.label", "sort.playlist", "sort.asc", "sort.desc", "sel.files", "sel.tracks", "sel.hidden", "sel.one", "sel.all", "sel.regionFiles", "sel.regionTracks"];
  const en = {};
  for (const lang of ["en", "pl"]) {
    w.run(`I18N.init('${lang}')`);
    for (const k of keys) {
      const v = w.run(`I18N.lookup('common.${k}')`);
      assert.ok(v !== undefined, lang + " common." + k);
      if (/^(count\.(tracks|files)|sel\.(files|tracks))$/.test(k)) for (const form of lang === "pl" ? ["one", "few", "many", "other"] : ["one", "other"]) assert.ok(v[form], lang + " common." + k + "." + form);
      if (lang === "en") en[k] = clone(v); else assert.notDeepStrictEqual(clone(v), en[k], k + " is translated");
    }
  }
});

(async () => {
  for (const [name, fn] of TESTS) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
