/* Offline checks of Track analysis' list on a large library (web/pages/keys.js): only the rows in view are drawn, the
 * last file is reached with End and with the scroll bar, the chosen track comes into view, and Next goes on from the
 * track's old place once a filter drops it.
 *
 *   npm run test:keys-list
 *
 * The page's code runs in a sandbox with its own i18n and a fake DOM just large enough for the list; no window, no
 * server, no build. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
let failed = 0, passed = 0;
const TESTS = [];
const test = (name, fn) => TESTS.push([name, fn]);
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

const ROW = 44, VIEW = 440;   // a row's height (keys.css) and the list's here: ten rows in view

/* ---------- a DOM of the list: its two gaps and its rows ---------- */
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
class El {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.children = []; this.parentElement = null; this.style = {};
    const h = /height:(\d+)px/.exec(attrs.style || "");
    if (h) this.style.height = h[1] + "px";
  }
  get classes() { return (this.attrs.class || "").split(" "); }
  get dataset() { return Object.fromEntries(Object.entries(this.attrs).filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5), v])); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  get classList() { return { toggle: (c, on) => { this.attrs.class = [...this.classes.filter((x) => x !== c), ...(on ? [c] : [])].join(" "); } }; }
  contains(x) { for (; x; x = x.parentElement) if (x === this) return true; return false; }
  /** the list's selectors: the last part's class, with `[data-path]` or `[data-key]` */
  matches(sel) {
    const last = sel.split(" ").pop().replace(/:not\([^)]*\)/g, "");
    const cls = /^\.([\w-]+)/.exec(last), attr = /\[([\w-]+)\]/.exec(last);
    return (!cls || this.classes.includes(cls[1])) && (!attr || attr[1] in this.attrs) && !!(cls || attr);
  }
  querySelectorAll(sel) { return this.children.filter((c) => c.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let x = this; x; x = x.parentElement) if (x.matches(sel)) return x; return null; }
  get isConnected() { return !!this.parentElement; }
  get offsetHeight() { return ROW; }
  addEventListener() {}
  focus() { this.doc.activeElement = this; this.doc.fire("focusin", { target: this }); }
  scrollIntoView() {
    const list = this.parentElement, top = list.children.slice(0, list.children.indexOf(this)).reduce((a, c) => a + c.height, 0);
    if (top < list.scrollTop) list.scrollTop = top; else if (top + ROW > list.scrollTop + VIEW) list.scrollTop = top + ROW - VIEW;
  }
  get height() { return this.classes.includes("kp-row") ? ROW : parseInt(this.style.height, 10) || 0; }
  remove() { const p = this.parentElement; p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; if (this.doc.activeElement === this) this.doc.activeElement = this.doc.body; }
  insertAdjacentHTML(where, html) {
    assert.strictEqual(where, "beforebegin");
    const p = this.parentElement, els = parse(html, this.doc);
    for (const e of els) e.parentElement = p;
    p.children.splice(p.children.indexOf(this), 0, ...els);
  }
}
/** the list's markup as elements: a gap or a row each, with the attributes of its opening tag */
function parse(html, doc) {
  return html.split(/(?=<(?:button|div) class="kp-(?:row|gap)[ "])/).filter((s) => s.trim()).map((s) => {
    const open = /^<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>/.exec(s);
    assert.ok(open, "a row or a gap: " + s.slice(0, 80));
    const attrs = {};
    for (const m of open[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = unesc(m[2] || "");
    const el = new El(open[1], attrs);
    el.doc = doc;
    return el;
  });
}
class List extends El {
  constructor(html, doc) {
    super("div", { id: "kp-list", class: "kp-list" });
    this.doc = doc; this.clientHeight = VIEW; this.top = 0;
    for (const e of parse(html, doc)) { e.parentElement = this; this.children.push(e); }
  }
  get scrollTop() { return this.top; }
  set scrollTop(v) {
    const max = Math.max(0, this.children.reduce((a, c) => a + c.height, 0) - this.clientHeight);
    const to = Math.max(0, Math.min(max, v));
    if (to === this.top) return;
    this.top = to;
    if (this.onscroll) this.onscroll();
  }
  get rows() { return this.querySelectorAll(".kp-row"); }
}

/* ---------- the page ---------- */
/** `n` files; those in `nokey` (by place) have no key */
const files = (n, nokey = []) => Array.from({ length: n }, (_, i) => {
  const id = String(i + 1).padStart(4, "0"), has = !nokey.includes(i);
  return { path: `/m/${id}.wav`, base: id + ".wav", disp: id + ".wav", title: "Track " + id, artist: "Artist", key: has ? "8A" : null, cam: has ? "8A" : null,
    can_write: true, rb: { bpm: 100 + (i * 37) % 80, cues: 0, key: null } };
});
function page(list) {
  const listeners = {}, frames = [], played = [];
  let el = null;
  const doc = {
    activeElement: null, body: new El("body"), documentElement: new El("html"),
    querySelector: (s) => s === "#kp-list" ? el : null,
    querySelectorAll: (s) => el && /\.kp-row/.test(s) ? el.querySelectorAll(s) : [],
    getElementById: () => null,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type, e) { for (const fn of listeners[type] || []) fn(e); return e; },
  };
  doc.activeElement = doc.body;
  const ctx = vm.createContext({
    console, Intl, setTimeout: () => 0, clearTimeout() {},
    window: { addEventListener() {}, innerHeight: 800 }, navigator: { platform: "MacIntel", language: "en" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, cancelAnimationFrame() {},
    document: doc, PAGE: "keys", PAGES: {}, PREFS: {}, DATA: { settings: {} }, Q: "", MENU: null, TOUR: null,
    FOCUSABLE: "[tabindex-child]",
    esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    icon: () => "", artTile: () => '<span class="art"></span>', emptyHtml: (o) => o.title, topOverlay: () => null,
    toast() {}, errText: String, api: async (url, body) => ({ key: body.key, cam: body.key, undo: [] }),
  });
  ctx.setPref = (k, v) => { ctx.PREFS[k] = v; };
  for (const f of ["i18n.js", "lang/en/common.js", "lang/en/keys.js", "listkit.js", "pages/keys.js"])
    vm.runInContext(read("web/" + f), ctx, { filename: f });
  const run = (code) => vm.runInContext(code, ctx);
  ctx.played = played;
  run(`kpPaint = kpLoop = kpWaveLoad = kpReDrone = () => {}; var $ = (s) => document.querySelector(s);
    playFile = (p) => played.push(p); plSetQueue = () => {};`);
  /** the page drawn anew, as render() does it */
  ctx.render = () => {
    const html = run("PAGES.keys.body(Q.trim().toLowerCase())");
    const m = /<div class="kp-list" id="kp-list"[^>]*>([\s\S]*?)<\/div>\n\s*<\/aside>/.exec(html);
    assert.ok(m, "the list is in the page");
    const fresh = new List(m[1], doc);
    doc.activeElement = doc.body;
    el = fresh;
    ctx.fresh = fresh;
    run("kListWire(fresh); kKeepApply()");
  };
  ctx.files = list;
  run("KEYS = { files, rb: { on: true } }");
  const frame = () => { for (const f of frames.splice(0)) f(); };
  /** a key on the element with the focus: the document's listeners first (web/listkit.js), then the list's */
  const press = (key, more = {}) => {
    const e = { key, target: doc.activeElement, prevented: false, stopped: false, ...more,
      preventDefault() { this.prevented = true; this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    doc.fire("keydown", e);
    if (!e.stopped && el.contains(e.target) && el.onkeydown) el.onkeydown(e);
    frame();
    return e;
  };
  const rows = () => el.rows;
  const row = (p) => rows().find((r) => r.dataset.path === p);
  /** the row is wholly within the list's view */
  const inView = (p) => {
    const r = row(p);
    if (!r) return false;
    const top = el.children.slice(0, el.children.indexOf(r)).reduce((a, c) => a + c.height, 0);
    return top >= el.scrollTop && top + ROW <= el.scrollTop + VIEW;
  };
  return { ctx, run, doc, played, press, frame, rows, row, inView, list: () => el, sel: () => run("KSEL") };
}
const height = (list) => list.children.reduce((a, c) => a + c.height, 0);
const tabStops = (P) => P.rows().filter((r) => r.getAttribute("tabindex") === "0").length;

test("5000 files: a few rows are drawn, the list keeps its whole height, and each row says its place", () => {
  const P = page(files(5000));
  P.ctx.render();
  assert.ok(P.rows().length > 10 && P.rows().length <= 80, "rows drawn: " + P.rows().length);
  assert.strictEqual(height(P.list()), 5000 * ROW);
  const first = P.rows()[0];
  assert.deepStrictEqual([first.getAttribute("aria-posinset"), first.getAttribute("aria-setsize")], ["1", "5000"]);
  assert.strictEqual(tabStops(P), 1);
});

test("End reaches the last file, Home the first, the arrows go row by row; nothing is chosen on the way", () => {
  const P = page(files(5000));
  P.ctx.render();
  P.rows()[0].focus();
  P.press("End");
  assert.strictEqual(P.doc.activeElement.dataset.path, "/m/5000.wav");
  assert.ok(P.inView("/m/5000.wav") && P.rows().length <= 80, "drawn: " + P.rows().length);
  P.press("ArrowUp");
  assert.strictEqual(P.doc.activeElement.dataset.path, "/m/4999.wav");
  P.press("Home");
  assert.strictEqual(P.doc.activeElement.dataset.path, "/m/0001.wav");
  P.press("ArrowDown");
  assert.strictEqual(P.doc.activeElement.dataset.path, "/m/0002.wav");
  assert.deepStrictEqual([P.sel(), tabStops(P), P.played.length], ["", 1, 0]);
  assert.strictEqual(P.press("ArrowDown", { shiftKey: true }).prevented, false, "Shift with the arrows stays the beat jump");
});

test("the scroll bar reaches the last file, the rows that stay keep their element, never more than 80", () => {
  const P = page(files(5000));
  P.ctx.render();
  const list = P.list();
  for (const top of [200 * ROW, 210 * ROW, 190 * ROW, 4000 * ROW, 1e9]) {
    const before = new Map(P.rows().map((r) => [r.dataset.path, r]));
    list.scrollTop = top; P.frame();
    assert.ok(P.rows().length <= 80, "drawn: " + P.rows().length);
    assert.strictEqual(height(list), 5000 * ROW);
    const places = P.rows().map((r) => +r.getAttribute("aria-posinset"));
    assert.deepStrictEqual(places, places.map((_, i) => places[0] + i), "in order, none twice");
    const first = Math.floor(list.scrollTop / ROW) + 1;
    assert.ok(places[0] <= first && places.at(-1) >= first + 9, "the rows in view are drawn at " + top);
    for (const r of P.rows()) if (before.has(r.dataset.path)) assert.strictEqual(r, before.get(r.dataset.path));
    assert.strictEqual(tabStops(P), 1, "one stop for Tab");
  }
  assert.ok(P.inView("/m/5000.wav"));
});

test("a focused row scrolled out of the drawn part: the arrows go on from it", () => {
  const P = page(files(5000));
  P.ctx.render();
  P.rows()[2].focus();
  P.list().scrollTop = 3000 * ROW; P.frame();
  assert.strictEqual(P.doc.activeElement, P.doc.body);
  P.press("ArrowDown");
  assert.strictEqual(P.doc.activeElement.dataset.path, "/m/0004.wav");
  assert.ok(P.inView("/m/0004.wav"));
});

test("Enter and Space choose once, however long the key is held", () => {
  const P = page(files(100));
  P.ctx.render();
  P.rows()[3].focus();
  P.press("Enter");
  P.press("Enter", { repeat: true });
  assert.deepStrictEqual([P.sel(), P.played], ["/m/0004.wav", ["/m/0004.wav"]]);
  P.press("ArrowDown");
  P.press(" ");
  P.press(" ", { repeat: true });
  assert.deepStrictEqual([P.sel(), P.played], ["/m/0005.wav", ["/m/0004.wav", "/m/0005.wav"]]);
});

test("the chosen track comes into view: chosen elsewhere, on opening the page, after a sort and a search", () => {
  const P = page(files(5000));
  P.ctx.render();
  P.run("kpSelect('/m/4000.wav'); kpRowInView('/m/4000.wav')");
  assert.ok(P.inView("/m/4000.wav") && P.rows().length <= 80);
  assert.strictEqual(P.row("/m/4000.wav").getAttribute("tabindex"), "0");
  const Q = page(files(5000));
  Q.run("KSEL = '/m/2500.wav'");
  Q.ctx.render();
  assert.ok(Q.inView("/m/2500.wav"), "on opening the page");
  P.run("K_SORT.set('bpm', 'desc')");
  assert.ok(P.inView("/m/4000.wav"), "after a sort");
  assert.strictEqual(P.sel(), "/m/4000.wav");
  P.list().scrollTop = 0; P.frame();
  P.ctx.render();
  assert.strictEqual(P.list().scrollTop, 0, "a redraw that keeps the order keeps the scroll");
  P.run("Q = '00'"); P.ctx.render();
  assert.ok(P.inView("/m/4000.wav"), "after a search");
  P.run("Q = ''; K_SORT.set('')");
  assert.ok(P.inView("/m/4000.wav"), "back to the list's order");
});

/** ten files, then thirty without a key among two hundred */
const NOKEY = Array.from({ length: 30 }, (_, i) => 5 + i * 6);
const without = (i) => `/m/${String(NOKEY[i] + 1).padStart(4, "0")}.wav`;

test("filter \"without a key\", save a key on the 3rd track, Next: the old 4th opens; Previous: the 2nd", async () => {
  for (const [step, want] of [[1, without(3)], [-1, without(1)]]) {
    const P = page(files(200, NOKEY));
    P.ctx.render();
    P.run("K_SHOW.set(['nokey']); render()");
    P.run(`kpSelect(${JSON.stringify(without(2))})`);
    await P.run("kpWrite('5A')");
    assert.ok(!P.run("KP.order").includes(without(2)), "the saved track left the filtered list");
    assert.deepStrictEqual([!!P.run("kpNeighbour(1)"), !!P.run("kpNeighbour(-1)")], [true, true]);
    P.run(`kpStep(${step})`);
    assert.strictEqual(P.sel(), want);
    assert.ok(P.inView(want));
  }
});

test("Next from the last track that left the list has nowhere to go; a new search forgets the old place", async () => {
  const P = page(files(200, NOKEY));
  P.ctx.render();
  P.run("K_SHOW.set(['nokey']); render()");
  P.run(`kpSelect(${JSON.stringify(without(29))})`);
  await P.run("kpWrite('5A')");
  assert.deepStrictEqual([P.run("kpNeighbour(1)"), P.run("kpNeighbour(-1)")], ["", without(28)]);
  P.run("Q = '.wav'"); P.ctx.render();
  P.run("kpStep(1)");
  assert.strictEqual(P.sel(), without(0), "as for a track never in this list: from the start");
});

test("a track a rekordbox playlist holds twice has two rows with keys of their own", () => {
  const P = page(files(3));
  P.run("kWinSet([{ f: files[0] }, { r: { title: 'x' } }, { f: files[0] }])");
  assert.deepStrictEqual([...P.run("K_WIN.keys")], ["/m/0001.wav", "/m/0001.wav\n2"]);
  assert.strictEqual(P.run("kKeyPath(K_WIN.keys[1])"), "/m/0001.wav");
});

(async () => {
  for (const [name, fn] of TESTS) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e.stack || e.message).split("\n").slice(0, 8).join("\n     ")); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
