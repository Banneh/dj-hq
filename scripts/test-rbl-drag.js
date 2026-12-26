/* Offline checks of the rekordbox page's playlist editing (web/pages/rbldrag.js, web/pages/rblib.js): the pure helpers
 * of drag and drop on tables of cases, the drag handlers fed with synthetic events (what a drop sends to the server, what
 * it never sends), the buttons, the tree's New / Rename / Move to / Delete, and the strings of area `rblib` in both languages.
 *
 *   npm run test:rbl-drag
 *
 * The page's code runs in a sandbox with its own i18n and a recording `api`; no window, no server, no rekordbox. */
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
const settle = () => new Promise((r) => setImmediate(r)).then(() => new Promise((r) => setImmediate(r)));

/* ---------- the world: a tree, two lists, a recording api ---------- */
const NODES = [
  { id: "f1", parent: "root", seq: 1, kind: "folder", name: "Sets", special: false },
  { id: "f2", parent: "f1", seq: 1, kind: "folder", name: "Warm up", special: false },
  { id: "p1", parent: "f1", seq: 2, kind: "playlist", name: "Peak time", special: false, n: 3 },
  { id: "p3", parent: "f2", seq: 1, kind: "playlist", name: "Opening", special: false, n: 0 },
  { id: "p2", parent: "root", seq: 2, kind: "playlist", name: "Closers", special: false, n: 0 },
  { id: "s1", parent: "root", seq: 3, kind: "smart", name: "Fast", special: false },
  { id: "sp", parent: "root", seq: 4, kind: "playlist", name: "All tracks", special: true },
];
const track = (n, cid, sid) => ({ no: n, content_id: cid, sid: sid || "", title: "Title " + cid, artist: "Artist", bpm: 120, key: "8A", key_show: "8A", path: "/x/" + cid + ".wav", file: null, exists: true });
const TGT = () => ({ id: "p1", ver: "lv1", rows: [track(1, "c1", "x1"), track(2, "c2", "x2"), track(3, "c3", "x3")] });
const SRC = () => ({ id: "*all", ver: "", rows: ["c1", "c2", "c3", "c4", "c5", "c6"].map((c, i) => track(i + 1, c)) });

/** a fresh page: i18n, both languages of the page, the two scripts; every global the page expects is a stub that records */
function world(over = {}) {
  const real = !!over.real; delete over.real;   // real: the page's own shortcuts.js and player.js (and a document with real event phases), not stubs
  const calls = [], toasts = [], menus = [], confirms = [], state = { renders: 0, answer: null, undone: [] };
  const sandbox = {
    console, setTimeout, clearTimeout, PAGE: "rblib", PAGES: {}, PREFS: {}, APP: {}, navigator: { platform: "MacIntel" },
    esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    icon: () => "", tag: (x) => x, noteHtml: (x) => x, emptyHtml: (o) => o.title || "", factsHtml: (a) => a.join(" "),
    render: () => { state.renders++; },
    ...(real ? {} : { kbPrim: () => "Meta", kbText: () => "", kbIs: (e, id) => e.kb === id, kbUndo: (e) => e.kb === "undo", kbComboText: () => "⌘+Z" }),
    fetch: () => Promise.resolve({}), fmtDate: () => "", fmtTime: () => "",
    api: async (url, body) => {
      calls.push({ url, body: clone(body) });
      if (url === "/api/rekordbox") {
        if (!body || body.op !== "set") return { running: !!state.running };
        if (state.failSet) throw state.failSet;
        state.on = true;
        return { on: true, running: false };
      }
      if (url === "/api/rblib/edit") {
        if (state.fail) throw state.fail;
        return state.answer ? clone(state.answer(body)) : { nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"], list: { id: body.id, ver: "lv1", rows: body.id === "p1" ? TGT().rows : [] }, added: (body.content_ids || []).length };
      }
      if (body && body.op === "tree") return { nodes: clone(NODES), ver: "tv3", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: state.on !== false, cloud: false, schema: true }, source: "live" };
      if (body && body.op === "list") return { id: body.id, ver: "pv", rows: [] };
      if (body && body.op === "collection") return { id: "*all", rows: SRC().rows };
      return {};
    },
    toast: (msg, isErr, ms, action) => toasts.push({ msg, isErr, action }),
    undoRefs: async (refs) => { state.undone.push(refs); },
    showMenu: (anchor, items) => { menus.push(items); return {}; },
    uiConfirm: async (o) => { confirms.push(o); return state.yes !== false; },
    artTile: () => "",   // the row's cover (pages/extras.js): not under test
    DATA: null,   // rbsave.js keeps the header's box from it: not under test
    setPref: (k, v) => { sandbox.PREFS[k] = v; },
    ...over,
  };
  const ctx = vm.createContext(sandbox);
  const files = ["web/i18n.js", "web/lang/en/rblib.js", "web/lang/pl/rblib.js", "web/lang/en/keysrb.js", "web/lang/en/common.js", "web/lang/pl/common.js", "web/lang/en/rekordbox.js", "web/lang/pl/rekordbox.js", "web/lang/en/shortcuts.js", ...(real ? ["web/shortcuts.js", "web/player.js"] : []), "web/listkit.js", "web/pages/rbldrag.js", "web/pages/rblib.js", "web/rbsave.js"];
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  // the key reader of pages/keys.js (the search by key and the sort by it), without the rest of that page
  const keysPage = read("web/pages/keys.js");
  vm.runInContext(keysPage.match(/^const kCam = .*$/m)[0] + "\n" + keysPage.match(/^function kParse\(s\) \{[\s\S]*?^\}/m)[0], ctx, { filename: "web/pages/keys.js" });
  const run = (code) => vm.runInContext(code, ctx);
  run("I18N.init('en')");
  const w = { ctx, run, calls, toasts, menus, confirms, state,
    edits: () => calls.filter((c) => c.url === "/api/rblib/edit").map((c) => c.body) };
  w.set = (o = {}) => {
    ctx.__o = Object.assign({ nodes: clone(NODES), tgt: TGT(), src: SRC(), sel: "p1" }, o);
    run(`RBL = { nodes: __o.nodes, ver: 'tv1', missing: [], tags: [], cloud: false, collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true } };
      RBL_RUN = false; RBL_EDIT = false; RBL_SPLIT = true; RBL_SEL = __o.sel; RBL_LIST = __o.tgt; RBL_SRC = '*all'; RBL_SLIST = __o.src; RBL_DRAG = null; RBL_REN = null;
      RBL_PICK.src.clear(); RBL_PICK.tgt.clear(); RBL_ANCHOR.src = RBL_ANCHOR.tgt = null; RBL_Q.src = RBL_Q.tgt = '';`);
    return w;
  };
  return w.set();
}
/** a DOM element enough for the handlers */
function el(dataset, rect, rows) {
  const classes = new Set();
  return {
    dataset, classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), has: (c) => classes.has(c) },
    getBoundingClientRect: () => rect, querySelectorAll: () => rows || [], contains: () => false, scrollTop: 0, classes,
  };
}
/** rows 32 px high from y = 0: their middles are 16, 48, 80 … */
const rowEls = (keys, pane = "tgt") => keys.map((k, i) => el({ pane, key: k }, { top: i * 32, height: 32 }));
const evt = (cur, y, extra = {}) => ({ currentTarget: cur, clientY: y, prevented: false, preventDefault() { this.prevented = true; }, dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: "", dropEffect: "" }, relatedTarget: null, ...extra });

/* ---------- the pure helpers, on tables of cases ---------- */
test("rblDropIndex: the gap the pointer means among the rows' middles", () => {
  const w = world(), f = (m, y) => w.run(`rblDropIndex(${JSON.stringify(m)}, ${y})`);
  assert.strictEqual(f([16, 48, 80], -5), 0, "above the first");
  assert.strictEqual(f([16, 48, 80], 0), 0);
  assert.strictEqual(f([16, 48, 80], 15), 0);
  assert.strictEqual(f([16, 48, 80], 16), 1, "on a middle: after that row");
  assert.strictEqual(f([16, 48, 80], 40), 1, "between");
  assert.strictEqual(f([16, 48, 80], 79), 2);
  assert.strictEqual(f([16, 48, 80], 80), 3, "after the last");
  assert.strictEqual(f([16, 48, 80], 900), 3, "far below");
  assert.strictEqual(f([], 40), 0, "no rows");
});

test("rblReorder: the picked rows keep their order and land before the first unpicked row at or after the gap", () => {
  const w = world(), f = (o, p, at) => w.run(`rblReorder(${JSON.stringify(o)}, ${JSON.stringify(p)}, ${at})`).join("");
  assert.strictEqual(f(["a", "b", "c", "d"], ["c"], 0), "cabd", "to the top");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a"], 4), "bcda", "to the bottom");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a"], 2), "bacd", "between");
  assert.strictEqual(f(["a", "b", "c", "d"], ["d"], 1), "adbc");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b"], 1), "abcd", "where it is: nothing moves");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b"], 2), "abcd", "just after itself: nothing moves");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "b", "c", "d"], 2), "abcd", "all picked");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "c"], 4), "bdac", "not contiguous, to the end");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "c"], 0), "acbd", "not contiguous, to the top");
  assert.strictEqual(f(["a", "b", "c", "d", "e"], ["b", "d"], 3), "acbde", "the gap is before a picked row: they land before the next unpicked one, e");
  assert.strictEqual(f([], [], 0), "", "an empty list");
  assert.strictEqual(f(["a"], ["a"], 5), "a", "a gap past the end is the end");
  assert.strictEqual(f(["a", "b"], ["b"], -3), "ba", "a gap before the start is the start");
});

test("rblNudge: each picked row one place, never over another picked row, the edge stays", () => {
  const w = world(), f = (o, p, d) => w.run(`rblNudge(${JSON.stringify(o)}, ${JSON.stringify(p)}, ${d})`).join("");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b"], -1), "bacd");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b"], 1), "acbd");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a"], -1), "abcd", "at the top");
  assert.strictEqual(f(["a", "b", "c", "d"], ["d"], 1), "abcd", "at the bottom");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b", "c"], -1), "bcad", "a block moves as one");
  assert.strictEqual(f(["a", "b", "c", "d"], ["b", "c"], 1), "adbc");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "b"], -1), "abcd", "a block at the top stays");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "c"], 1), "badc", "apart: each one place");
  assert.strictEqual(f(["a", "b", "c", "d"], ["a", "b", "c", "d"], 1), "abcd");
});

test("rblRange: the keys from the anchor to the row, either way, both included", () => {
  const w = world(), f = (o, a, id) => w.run(`rblRange(${JSON.stringify(o)}, ${JSON.stringify(a)}, ${JSON.stringify(id)})`).join("");
  assert.strictEqual(f(["a", "b", "c", "d"], "b", "d"), "bcd");
  assert.strictEqual(f(["a", "b", "c", "d"], "d", "b"), "bcd", "upwards");
  assert.strictEqual(f(["a", "b", "c", "d"], "c", "c"), "c");
  assert.strictEqual(f(["a", "b", "c", "d"], null, "c"), "c", "no anchor");
  assert.strictEqual(f(["a", "b", "c", "d"], "x", "c"), "c", "an anchor that is gone");
  assert.strictEqual(f(["a", "b", "c", "d"], "a", "x"), "", "a row that is not there");
  assert.strictEqual(f([], "a", "b"), "");
});

test("rblTreeZone: before, after and (a folder) into", () => {
  const w = world(), f = (top, h, y, folder) => w.run(`rblTreeZone(${top}, ${h}, ${y}, ${folder})`);
  assert.strictEqual(f(100, 30, 100, true), "before");
  assert.strictEqual(f(100, 30, 109, true), "before");
  assert.strictEqual(f(100, 30, 110, true), "into");
  assert.strictEqual(f(100, 30, 115, true), "into");
  assert.strictEqual(f(100, 30, 121, true), "after");
  assert.strictEqual(f(100, 30, 130, true), "after");
  assert.strictEqual(f(100, 30, 114, false), "before", "a playlist: halves");
  assert.strictEqual(f(100, 30, 115, false), "after");
  assert.strictEqual(f(100, 0, 100, true), "into", "no height: the middle");
});

test("rblCanMove: user nodes only, into folders only, never into oneself or below", () => {
  const w = world(), f = (id, parent) => w.run(`rblCanMove(RBL.nodes, ${JSON.stringify(id)}, ${JSON.stringify(parent)})`);
  assert.strictEqual(f("p1", "root"), true);
  assert.strictEqual(f("p2", "f1"), true);
  assert.strictEqual(f("p2", "p1"), false, "a playlist is no folder");
  assert.strictEqual(f("f1", "f1"), false, "into itself");
  assert.strictEqual(f("f1", "f2"), false, "into its child");
  assert.strictEqual(f("f1", "root"), true);
  assert.strictEqual(f("f2", "root"), true);
  assert.strictEqual(f("s1", "root"), false, "an intelligent playlist");
  assert.strictEqual(f("sp", "f1"), false, "rekordbox's own");
  assert.strictEqual(f("p1", "nope"), false, "a folder that is not there");
  assert.strictEqual(f("nope", "root"), false);
});

test("rblNodeSpot: where a node dropped on a zone goes (the place counts the level without it)", () => {
  const w = world(), f = (id, on, zone) => w.run(`rblNodeSpot(RBL.nodes, ${JSON.stringify(id)}, RBL.nodes.find(n => n.id === ${JSON.stringify(on)}), ${JSON.stringify(zone)})`);
  assert.deepStrictEqual(clone(f("p2", "f1", "before")), { parent: "root", at: 0 });
  assert.deepStrictEqual(clone(f("p2", "f1", "after")), { parent: "root", at: 1 }, "p2 is not counted: the level is f1, s1, sp");
  assert.deepStrictEqual(clone(f("p1", "p2", "after")), { parent: "root", at: 2 }, "p1 comes from f1: the top level is f1, p2, s1, sp");
  assert.deepStrictEqual(clone(f("p2", "f1", "into")), { parent: "f1" }, "into: the end of the folder (no place; undefined does not survive the copy)");
  assert.strictEqual(f("p2", "p2", "before"), null, "on itself");
});

test("rblMoveTargets: the top level and the folders a node can go into, its own subtree and its folder left out", () => {
  const w = world(), f = (id) => w.run(`rblMoveTargets(RBL.nodes, ${JSON.stringify(id)})`).map((x) => x.id + "=" + x.path).join("|");
  assert.strictEqual(f("p2"), "f1=Sets|f2=Sets / Warm up", "p2 is at the top: no 'Top level'");
  assert.strictEqual(f("p1"), "root=|f2=Sets / Warm up", "p1 is in Sets: not Sets again");
  assert.strictEqual(f("f1"), "", "a top folder: nowhere (not into itself or its child)");
  assert.strictEqual(f("f2"), "root=", "f2 is in f1: top level, not f1, not itself");
  assert.strictEqual(f("s1"), "", "an intelligent playlist");
  assert.strictEqual(f("sp"), "");
  assert.strictEqual(f("nope"), "");
});

test("rblCountInside and rblFreeName", () => {
  const w = world();
  assert.strictEqual(w.run("rblCountInside(RBL.nodes, 'f1')"), 3, "f2, p1 and p3");
  assert.strictEqual(w.run("rblCountInside(RBL.nodes, 'f2')"), 1);
  assert.strictEqual(w.run("rblCountInside(RBL.nodes, 'p1')"), 0);
  assert.strictEqual(w.run("rblFreeName(RBL.nodes, 'root', 'New playlist')"), "New playlist");
  assert.strictEqual(w.run("rblFreeName([{parent:'root',name:'New playlist'}], 'root', 'New playlist')"), "New playlist 2");
  assert.strictEqual(w.run("rblFreeName([{parent:'root',name:'new playlist'},{parent:'root',name:'New playlist 2'}], 'root', 'New playlist')"), "New playlist 3");
  assert.strictEqual(w.run("rblFreeName([{parent:'f1',name:'New playlist'}], 'root', 'New playlist')"), "New playlist", "another level");
});

/* ---------- the handlers, fed with synthetic events ---------- */
/** a drag of source rows `keys` (the first is the one under the pointer) over the target box, dropped at y */
async function dragSrc(w, keys, y, drop = true) {
  const start = evt(el({ pane: "src", key: keys[0] }, { top: 0, height: 32 }), 0);
  w.run("rblDragStart")(start);
  const box = el({ pane: "tgt" }, { top: 0, height: 96 }, rowEls(["x1", "x2", "x3"]));
  const over = evt(box, y); w.run("rblDragOver")(over);
  if (drop) { const dr = evt(box, y); w.run("rblDragDrop")(dr); await settle(); return { start, over, dr, box }; }
  return { start, over, box };
}

test("a drop of one source row into the target at a gap sends add with at: k", async () => {
  const w = world();
  const r = await dragSrc(w, ["c5"], 40);   // y 40: between the 1st and 2nd row (middles 16, 48, 80): gap 1
  assert.strictEqual(r.start.prevented, false);
  assert.strictEqual(r.over.prevented, true, "the target takes it");
  assert.deepStrictEqual(w.edits(), [{ op: "add", id: "p1", ver: "lv1", content_ids: ["c5"], at: 1 }]);
  assert.strictEqual(w.run("RBL_DRAG"), null, "the drag is over");
  assert.ok(/Added to Peak time: 0/.test(w.toasts[0].msg) || w.toasts[0].msg.startsWith("Added to Peak time"), w.toasts[0].msg);
  assert.ok(!w.toasts[0].action, "no Undo on the toast: the header has it");
});

test("a selection dragged from a row of it is added in the source's order, at the end past the last row", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c4'); RBL_PICK.src.add('c2'); RBL_PICK.src.add('c6')");
  await dragSrc(w, ["c4"], 500);
  assert.deepStrictEqual(w.edits(), [{ op: "add", id: "p1", ver: "lv1", content_ids: ["c2", "c4", "c6"], at: 3 }]);
});

test("the unselected row under the pointer is dragged alone, even when others are selected", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c2'); RBL_PICK.src.add('c3')");
  await dragSrc(w, ["c5"], 0);
  assert.deepStrictEqual(w.edits(), [{ op: "add", id: "p1", ver: "lv1", content_ids: ["c5"], at: 0 }]);
});

test("with a search the gap is read among the whole list: after the last row drawn is after it in the list", async () => {
  const w = world();
  w.run("RBL_Q.tgt = 'title c2'");   // only c2 (x2) is drawn
  assert.strictEqual(w.run("rblShown('tgt').rows.length"), 1);
  assert.strictEqual(w.run("rblRealIndex(0)"), 1, "before the one row drawn = before x2");
  assert.strictEqual(w.run("rblRealIndex(1)"), 2, "after it");
  w.run("RBL_Q.tgt = 'nothing matches'");
  assert.strictEqual(w.run("rblRealIndex(0)"), 3, "no rows drawn: the end");
});

test("a drag within the target sends reorder with rblReorder's order", async () => {
  const w = world();
  w.run("RBL_PICK.tgt.add('x3')");
  const start = evt(el({ pane: "tgt", key: "x3" }, { top: 64, height: 32 }), 70);
  w.run("rblDragStart")(start);
  const box = el({ pane: "tgt" }, { top: 0, height: 96 }, rowEls(["x1", "x2", "x3"]));
  const dr = evt(box, 5); w.run("rblDragOver")(dr); w.run("rblDragDrop")(dr);
  await settle();
  assert.deepStrictEqual(w.edits(), [{ op: "reorder", id: "p1", ver: "lv1", order: ["x3", "x1", "x2"] }]);
});

test("a drag within the target to where the rows already are sends nothing", async () => {
  const w = world();
  const start = evt(el({ pane: "tgt", key: "x2" }, { top: 32, height: 32 }), 40);
  w.run("rblDragStart")(start);
  const box = el({ pane: "tgt" }, { top: 0, height: 96 }, rowEls(["x1", "x2", "x3"]));
  const dr = evt(box, 60); w.run("rblDragOver")(dr); w.run("rblDragDrop")(dr);   // gap 2: right after x2
  await settle();
  assert.deepStrictEqual(w.edits(), []);
  assert.strictEqual(w.run("RBL_DRAG"), null);
});

test("a drop on a playlist of the tree adds at its end (its version is read first); the source is not a drop target", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c1'); RBL_PICK.src.add('c3')");
  w.run("rblDragStart")(evt(el({ pane: "src", key: "c3" }, { top: 0, height: 32 }), 0));
  const row = el({ node: "p2", kind: "playlist" }, { top: 100, height: 30 });
  const over = evt(row, 110); w.run("rblTreeOver")(over);
  assert.strictEqual(over.prevented, true);
  assert.ok(row.classes.has("rbl-z-into"), "the node is highlighted");
  const dr = evt(row, 110); w.run("rblTreeDrop")(dr);
  await settle();
  assert.deepStrictEqual(w.calls.map((c) => c.url + " " + (c.body.op || "")), ["/api/rblib list", "/api/rblib/edit add"]);
  assert.deepStrictEqual(w.edits(), [{ op: "add", id: "p2", ver: "pv", content_ids: ["c1", "c3"] }]);
  // the source pane takes no drop
  const w2 = world();
  w2.run("rblDragStart")(evt(el({ pane: "src", key: "c1" }, { top: 0, height: 32 }), 0));
  const src = el({ pane: "src" }, { top: 0, height: 96 }, rowEls(["c1", "c2", "c3"], "src"));
  const o = evt(src, 40); w2.run("rblDragOver")(o); w2.run("rblDragDrop")(evt(src, 40));
  await settle();
  assert.strictEqual(o.prevented, false);
  assert.deepStrictEqual(w2.edits(), []);
});

test("tracks are no drop onto an intelligent playlist, one of rekordbox's own, or a folder", async () => {
  const w = world();
  for (const [node, kind] of [["s1", "smart"], ["sp", "playlist"], ["f1", "folder"]]) {
    w.run("rblDragStart")(evt(el({ pane: "src", key: "c1" }, { top: 0, height: 32 }), 0));
    const row = el({ node, kind }, { top: 100, height: 30 });
    const o = evt(row, 115); w.run("rblTreeOver")(o);
    assert.strictEqual(o.prevented, false, node);
    w.run("rblTreeDrop")(evt(row, 115));
    await settle();
    assert.strictEqual(w.run("RBL_DRAG"), null);
  }
  assert.deepStrictEqual(w.calls, []);
});

test("a folder dropped into its child, or onto itself, sends nothing and is no drop target", async () => {
  const w = world();
  w.run("rblDragStart")(evt(el({ node: "f1" }, { top: 0, height: 30 }), 0));
  assert.strictEqual(w.run("RBL_DRAG").kind, "node");
  for (const [node, kind, y] of [["f2", "folder", 115], ["f1", "folder", 115], ["p3", "playlist", 100], ["p1", "playlist", 100]]) {
    const row = el({ node, kind }, { top: 100, height: 30 });
    const o = evt(row, y); w.run("rblTreeOver")(o);
    assert.strictEqual(o.prevented, false, node + " is no place for it");
    w.run("rblTreeDrop")(evt(row, y));
    w.run("rblDragStart")(evt(el({ node: "f1" }, { top: 0, height: 30 }), 0));
  }
  await settle();
  assert.deepStrictEqual(w.edits(), []);
});

test("a node dropped before, after and into: one move each, with the place in the level without it", async () => {
  const w = world();
  const drop = async (id, node, kind, y) => {
    w.run("rblDragStart")(evt(el({ node: id }, { top: 0, height: 30 }), 0));
    const row = el({ node, kind }, { top: 100, height: 30 });
    const o = evt(row, y); w.run("rblTreeOver")(o);
    assert.strictEqual(o.prevented, true, `${id} on ${node}`);
    w.run("rblTreeDrop")(evt(row, y)); await settle();
  };
  await drop("p2", "f1", "folder", 115);   // the middle of a folder: into
  await drop("p2", "f1", "folder", 101);   // the upper third: before f1
  await drop("p2", "f1", "folder", 129);   // the lower third: after f1
  await drop("f2", "p2", "playlist", 125); // the lower half of a playlist: after it
  assert.deepStrictEqual(w.edits(), [
    { op: "move", id: "p2", parent: "f1", ver: "tv1" },
    { op: "move", id: "p2", parent: "root", at: 0, ver: "tv2" },
    { op: "move", id: "p2", parent: "root", at: 1, ver: "tv2" },
    { op: "move", id: "f2", parent: "root", at: 2, ver: "tv2" },
  ]);
});

test("dragend without a drop sends nothing and clears the drag, the marks and the scroll loop", () => {
  const w = world();
  w.run("rblDragStart")(evt(el({ pane: "src", key: "c1" }, { top: 0, height: 32 }), 0));
  assert.ok(w.run("RBL_DRAG"));
  const box = el({ pane: "tgt" }, { top: 0, height: 96 }, rowEls(["x1", "x2", "x3"]));
  w.run("rblDragOver")(evt(box, 5));
  assert.ok(w.run("RBL_DRAG").over);
  w.run("rblDragEnd")();
  assert.strictEqual(w.run("RBL_DRAG"), null);
  assert.deepStrictEqual(w.calls, []);
  // leaving the box drops the line too
  w.run("rblDragStart")(evt(el({ pane: "src", key: "c1" }, { top: 0, height: 32 }), 0));
  w.run("rblDragOver")(evt(box, 5));
  w.run("rblDragLeave")({ currentTarget: box, relatedTarget: null });
  assert.strictEqual(w.run("RBL_DRAG").over, null);
  assert.strictEqual(w.run("RBL_DRAG").scroll, null);
});

test("while editing is off, running, cloud, schema-less or busy: no drag starts and nothing is sent", async () => {
  for (const [name, code] of [["off", "RBL.edit.on = false"], ["running", "RBL_RUN = true"], ["cloud", "RBL.edit.cloud = true"], ["schema", "RBL.edit.schema = false"], ["busy", "RBL_EDIT = true"]]) {
    const w = world();
    w.run(code);
    const s = evt(el({ pane: "src", key: "c1" }, { top: 0, height: 32 }), 0);
    w.run("rblDragStart")(s);
    assert.strictEqual(s.prevented, true, name);
    assert.strictEqual(w.run("RBL_DRAG"), null, name);
    assert.strictEqual(w.run("rblCan()"), false, name);
    w.run("rblAddSel()"); w.run("rblRemoveSel()"); w.run("rblNudgeSel(1)"); w.run("rblCreate(false)");
    await settle();
    assert.deepStrictEqual(w.edits(), [], name);
  }
  // the hint says why (not while it is only busy)
  const w = world();
  w.run("RBL.edit.on = false"); assert.ok(/because the rekordbox connection is off/.test(w.run("rblHint()")));
  w.set(); w.run("RBL_RUN = true"); assert.ok(/rekordbox is open/.test(w.run("rblHint()")));
  w.set(); w.run("RBL.edit.cloud = true"); assert.strictEqual(w.run("rblHint()"), "", "Cloud Library Sync has its own note");
  w.set(); w.run("RBL.edit.schema = false"); assert.ok(w.run("rblHint()").length > 5);
  w.set(); assert.strictEqual(w.run("rblHint()"), "");
});

test("a smart or special node is no target: no add, no rows to drag out, and the menu says why", async () => {
  for (const sel of ["s1", "sp"]) {
    const w = world({}).set({ sel, tgt: { id: sel, ver: "z", rows: [] } });
    assert.strictEqual(w.run("rblTargetId()"), "", sel);
    w.run("RBL_PICK.src.add('c1')");
    w.run("rblAddSel()");
    await settle();
    assert.deepStrictEqual(w.edits(), [], sel);
    w.run(`rblNodeMenu({}, ${JSON.stringify(sel)})`);
    assert.strictEqual(w.menus.length, 1);
    assert.strictEqual(w.menus[0].length, 1, "one line, no actions");
    assert.ok(w.menus[0][0].header && /can’t be changed|keeps this list itself/.test(w.menus[0][0].label), w.menus[0][0].label);
  }
});

test("selection: click selects one, Mod+click toggles, Shift+click takes the range from the anchor", () => {
  const w = world(), S = () => [...w.run("RBL_PICK.src")].join(",");
  const click = (key, o = {}) => w.run("rblRowClick")({ currentTarget: el({ pane: "src", key }), shiftKey: false, metaKey: false, ctrlKey: false, ...o }, "src");
  click("c2"); assert.strictEqual(S(), "c2");
  click("c4", { metaKey: true }); assert.strictEqual(S(), "c2,c4", "Mod+click adds");
  click("c2", { metaKey: true }); assert.strictEqual(S(), "c4", "Mod+click again removes");
  click("c4"); click("c6", { shiftKey: true }); assert.strictEqual(S(), "c4,c5,c6", "Shift+click from the anchor");
  click("c1", { shiftKey: true }); assert.strictEqual(S(), "c1,c2,c3,c4", "and the other way");
  click("c3"); assert.strictEqual(S(), "c3", "a plain click selects only it");
  // Ctrl is no Mod on this (Mac) page
  click("c5", { ctrlKey: true }); assert.strictEqual(S(), "c5");
});

test("the buttons: add the source selection at the end, remove the target's, move up and down", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c6'); RBL_PICK.src.add('c1')");
  w.run("rblAddSel()"); await settle();
  w.run("RBL_PICK.tgt.add('x2')");
  w.run("rblNudgeSel(-1)"); await settle();
  w.run("rblNudgeSel(1)"); await settle();
  w.run("RBL_PICK.tgt.add('x3')");
  w.run("rblRemoveSel()"); await settle();
  assert.deepStrictEqual(w.edits(), [
    { op: "add", id: "p1", ver: "lv1", content_ids: ["c1", "c6"] },
    { op: "reorder", id: "p1", ver: "lv1", order: ["x2", "x1", "x3"] },
    { op: "reorder", id: "p1", ver: "lv1", order: ["x1", "x3", "x2"] },
    { op: "remove", id: "p1", ver: "lv1", sids: ["x2", "x3"] },
  ]);
  // an edge: nothing to move, nothing sent
  const w2 = world();
  w2.run("RBL_PICK.tgt.add('x1')"); w2.run("rblNudgeSel(-1)");
  await settle();
  assert.deepStrictEqual(w2.edits(), []);
  // buttons off without a selection
  assert.ok(/Add to Peak time/.test(w.run("rblTools()")));
});

test("the page's keys: rbl.add, rbl.up, rbl.down act; a text field keeps its keys", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c2'); RBL_PICK.tgt.add('x3')");
  const key = (kb, tagName = "DIV") => { const e = { kb, target: { tagName }, defaultPrevented: false, prevented: false, preventDefault() { this.prevented = true; } }; w.run("rblKeydown")(e); return e; };
  assert.strictEqual(key("rbl.add", "INPUT").prevented, false, "typing");
  assert.strictEqual(key("rbl.up", "SELECT").prevented, false);
  assert.strictEqual(key("other").prevented, false);
  assert.strictEqual(key("rbl.add").prevented, true);
  await settle();
  assert.strictEqual(key("rbl.up").prevented, true);
  await settle();
  assert.deepStrictEqual(w.edits().map((e) => e.op), ["add", "reorder"]);
  w.run("PAGE = 'other'");
  assert.strictEqual(key("rbl.down").prevented, false, "only on its page");
});

test("Remove has a key (rbl.remove) and Delete / Backspace on a row of the playlist; not from the source pane or a text field", async () => {
  const w = world();
  w.run("RBL_PICK.tgt.add('x2'); RBL_PICK.tgt.add('x3'); RBL_PICK.src.add('c2')");
  const key = (kb, tagName = "DIV") => { const e = { kb, target: { tagName }, defaultPrevented: false, prevented: false, preventDefault() { this.prevented = true; } }; w.run("rblKeydown")(e); return e; };
  assert.strictEqual(key("rbl.remove", "INPUT").prevented, false, "typing");
  assert.deepStrictEqual(w.edits(), []);
  // Delete and Backspace on a row of the source pane: nothing
  const row = (k, pane) => { const e = { key: k, prevented: false, currentTarget: { dataset: { key: "c2" } }, preventDefault() { this.prevented = true; } }; w.run("rblRowKey")(e, pane); return e; };
  assert.strictEqual(row("Delete", "src").prevented, false);
  assert.strictEqual(row("Backspace", "src").prevented, false);
  await settle();
  assert.deepStrictEqual(w.edits(), []);
  // the playlist's row: the selection leaves the playlist, with the same request as the button
  assert.strictEqual(row("Delete", "tgt").prevented, true);
  await settle();
  assert.deepStrictEqual(w.edits(), [{ op: "remove", id: "p1", ver: "lv1", sids: ["x2", "x3"] }]);
  // the key does the same, and says nothing when nothing is selected or rekordbox can't be written
  w.run("RBL_PICK.tgt.add('x1')");
  assert.strictEqual(key("rbl.remove").prevented, true);
  await settle();
  assert.strictEqual(w.edits().length, 2);
  assert.strictEqual(w.edits()[1].op, "remove");
  w.run("RBL_PICK.tgt.clear()");   // as after an answer without the removed rows (this stub answers the whole list)
  assert.strictEqual(row("Backspace", "tgt").prevented, false, "nothing selected");
  w.run("RBL_PICK.tgt.add('x1'); RBL.edit.on = false");
  key("rbl.remove"); row("Delete", "tgt");
  await settle();
  assert.strictEqual(w.edits().length, 2, "writes off: nothing sent");
  // the tooltip of the button names the keys
  w.run("RBL.edit.on = true; RBL_PICK.tgt.add('x1')");
  assert.ok(/title="Remove from playlist; also Delete or Backspace/.test(w.run("rblTools()")), w.run("rblTools()"));
});

/* ---------- the rows' keys: previous / next track, Home / End, Space plays ---------- */
/** a world whose source rows c1, c2, c4 have a file (c3, c5, c6 have none) and a recording player */
function playWorld(player, over) {
  const played = [], queues = [], PLAYER = Object.assign({ path: "", audio: null }, player || {});
  const w = world({ ...over, PLAYER, playFile: (p, label, sub) => { played.push({ p, label, sub }); PLAYER.path = p; PLAYER.audio = { paused: false }; }, plSetQueue: (q) => queues.push(q) });
  w.run(`RBL_SLIST.rows.forEach((r, i) => { if (['c1', 'c2', 'c4'].includes(r.content_id)) r.file = { path: '/m/' + r.content_id + '.wav', disp: 'Coll/' + r.content_id }; })`);
  Object.assign(w, { played, queues, PLAYER });
  return w;
}
/* ---------- the real keyboard path: shortcuts.js, player.js and the page's own listeners on a document with real event phases ---------- */
/** a document: listeners by phase (capture first, then the element's own onkeydown, then bubble), stopPropagation / stopImmediatePropagation / preventDefault as the browser has them */
function fakeDocument() {
  const L = [], body = { tagName: "BODY", dataset: {}, classList: { add() {}, remove() {}, contains: () => false }, closest: () => null, getAttribute: () => null, blur() {} };
  // scrollable boxes that keep their scrollTop until the page is drawn again (doc.redraw), and the playlist's rows, which record scrollIntoView
  const els = {}, scrolled = [];
  const box = (sel) => els[sel] || (els[sel] = { scrollTop: 0, innerHTML: "", classList: { toggle() {} }, focus() {} });
  const lookup = (sel) => { if (["#rbl-b-src", "#rbl-b-tgt", ".rbl-treebox", "#page-body"].includes(sel)) return box(sel); const m = /^#rbl-b-tgt tr\[data-key="(.*)"\]$/.exec(sel); return m ? { focus() {}, scrollIntoView: (o) => scrolled.push({ key: m[1], ...o }) } : null; };
  const doc = { body, documentElement: {}, activeElement: body, querySelector: lookup, querySelectorAll: () => [], getElementById: (id) => lookup("#" + id), els, scrolled, box,
    redraw() { for (const k of Object.keys(els)) els[k].scrollTop = 0; },
    addEventListener(type, fn, cap) { if (!L.some((l) => l.type === type && l.fn === fn && l.cap === !!cap)) L.push({ type, fn, cap: !!cap }); },
    removeEventListener(type, fn, cap) { const i = L.findIndex((l) => l.type === type && l.fn === fn && l.cap === !!cap); if (i >= 0) L.splice(i, 1); },
    listeners: (type) => L.filter((l) => l.type === type).length };
  doc.fire = (e) => {
    const phase = (cap) => { for (const l of [...L]) { if (l.type !== "keydown" || l.cap !== cap) continue; if (e.imm) break; l.fn(e); } };
    phase(true);
    if (!e.stopped && e.target && e.target.onkeydown) e.target.onkeydown(e);
    if (!e.stopped) phase(false);
    return e;
  };
  return doc;
}
const KEY_OF = { Space: " ", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", Enter: "Enter", Delete: "Delete" };
/** a keydown as Chromium makes it: 'Alt+Shift+ArrowRight' → code, key and the modifier flags; the combo's modifiers are physical keys */
function keydown(combo, target) {
  const p = combo.split("+"), code = p.pop();
  return { code, key: KEY_OF[code] || code, ctrlKey: p.includes("Ctrl"), altKey: p.includes("Alt"), shiftKey: p.includes("Shift"), metaKey: p.includes("Meta"), repeat: false, isComposing: false,
    target, defaultPrevented: false, stopped: false, imm: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; this.imm = true; } };
}
/** the page with its real keys: the rekordbox page is shown (onShow), a player with a fake audio element, the files c1, c2, c4 playable.
 *  `focus(where, key)` puts the focus on the body, a row ('src' / 'tgt'), a pane's rows' box, or a button; `press(combo)` is a keydown at the focus through the document */
function realWorld(over = {}) {
  const doc = fakeDocument(), PLAYER_BOX = { hidden: true };
  const w = world({ real: true, __box: PLAYER_BOX, document: doc, render: () => doc.redraw(), CSS: { escape: (x) => x }, $: (s) => (s === "#player" ? PLAYER_BOX : null), ...over });
  w.run(`plEnsure = () => PLAYER.audio || (PLAYER.audio = { paused: true, currentTime: 0, duration: 200, muted: false, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; }, removeAttribute() {}, load() {} });
    plRender = () => { __box.hidden = !PLAYER.path; }`);
  // the lists the page reads on opening, with files on c1, c2, c4
  w.files = () => w.run(`[RBL_SLIST, RBL_LIST].forEach(L => L && L.rows && L.rows.forEach(r => { if (['c1', 'c2', 'c4'].includes(r.content_id)) r.file = { path: '/m/' + r.content_id + '.wav', disp: 'Coll/' + r.content_id }; }))`);
  w.run("PAGES.rblib.onShow = " + "PAGES.rblib.onShow");   // the page's own, as registered
  w.doc = doc;
  w.show = () => { w.ctx.PAGES.rblib.onShow(); };
  const pane = (p) => ({ dataset: { rblPane: p } }), rows = (p) => ({ dataset: { pane: p } });
  w.focus = (where, k) => {
    const on = (p) => ({ "[data-rbl-pane]": pane(p), ".rbl-rows": rows(p), ".rbl-p": pane(p) });
    let t;
    if (where === "body") t = doc.body;
    else if (where === "src" || where === "tgt") t = { tagName: "TR", dataset: { pane: where, key: k }, getAttribute: () => null, blur() {}, closest: (sel) => ({ ...on(where), "tr[data-key]": { dataset: { pane: where, key: k } } })[sel] || null,
      onkeydown: (e) => { e.currentTarget = t; w.run("rblRowKey")(e, where); } };
    else if (where === "box") t = { tagName: "DIV", dataset: {}, getAttribute: () => null, blur() {}, closest: (sel) => on(k)[sel] || null };
    else if (where === "btn") t = { tagName: "BUTTON", dataset: {}, getAttribute: () => null, blur() {}, closest: (sel) => on(k)[sel] || null };
    else if (where === "range") t = { tagName: "INPUT", type: "range", dataset: {}, getAttribute: () => null, blur() {}, closest: () => null };
    else throw new Error("focus " + where);
    doc.activeElement = t; return t;
  };
  w.press = (combo) => doc.fire(keydown(combo, doc.activeElement));
  w.playing = () => w.run("rblPlaying()");
  w.show();
  return settle().then(() => { w.files(); return w; });
}

/** a keydown of the page: `at` is where the focus is ('row' of a pane, 'box' = a pane's rows' box, 'body', a tag, 'btn' = a button of the pane, 'menu' = a button that opens a menu) */
function keyEv(key, o = {}) {
  const pane = o.pane || "src", at = o.at || "row";
  const stub = (tagName, extra = {}) => ({ tagName, getAttribute: () => null, closest(sel) { return (extra.on || {})[sel] || null; }, ...extra });
  const paneEl = { dataset: { rblPane: pane } }, rowsEl = { dataset: { pane } };
  const target = at === "body" ? stub("BODY") : at === "box" ? stub("DIV", { on: { "[data-rbl-pane]": paneEl, ".rbl-rows": rowsEl } })
    : at === "row" ? stub("TR", { on: { "[data-rbl-pane]": paneEl, ".rbl-rows": rowsEl, "tr[data-key]": { dataset: { pane, key: o.key } } } })
    : at === "btn" ? stub("BUTTON", { on: { "[data-rbl-pane]": paneEl, ".rbl-p": paneEl } })
    : at === "menu" ? stub("BUTTON", { getAttribute: (a) => a === "aria-haspopup" ? "menu" : null, on: { ".rbl-p": paneEl, "[data-rbl-pane]": paneEl } })
    : stub(at);
  return { key, kb: o.kb || "", shiftKey: !!o.shift, altKey: !!o.alt, ctrlKey: false, metaKey: false, repeat: !!o.repeat, target, defaultPrevented: false, prevented: false, stopped: false,
    preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
}
const pressed = (w, key, o) => { const e = keyEv(key, o); w.run("rblNavKey")(e); return e; };
const space = (w, o) => pressed(w, " ", { kb: "player.toggle", ...o });
const picked = (w, pane = "src") => [...w.run(`RBL_PICK.${pane}`)].join(",");
const clickRow = (w, pane, key) => w.run("rblRowClick")({ currentTarget: el({ pane, key }), shiftKey: false, metaKey: false, ctrlKey: false }, pane);

test("ArrowDown / ArrowUp move the selection to the next / previous track, Home and End to the first and last, and the browser does not scroll", () => {
  const w = world();
  let e = pressed(w, "ArrowDown", { at: "body" });
  assert.ok(e.prevented && e.stopped, "no native scroll");
  assert.strictEqual(picked(w), "c1", "from nothing the first");
  pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c2");
  pressed(w, "ArrowDown"); pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c4");
  pressed(w, "ArrowUp"); assert.strictEqual(picked(w), "c3");
  pressed(w, "End"); assert.strictEqual(picked(w), "c6");
  e = pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c6", "the last stays"); assert.ok(e.prevented, "still no scroll at the edge");
  pressed(w, "Home"); assert.strictEqual(picked(w), "c1");
  e = pressed(w, "ArrowUp"); assert.strictEqual(picked(w), "c1"); assert.ok(e.prevented);
  const w2 = world(); pressed(w2, "ArrowUp", { at: "body" }); assert.strictEqual(picked(w2), "c6", "from nothing, Up takes the last");
  pressed(w, "ArrowDown");
  assert.strictEqual(w.run("RBL_ANCHOR.src"), "c2", "the anchor follows, so Shift+click goes on from the row the keys reached");
});

test("Shift+Arrow extends the selection from the anchor (and back), Shift+Home / End to the ends", () => {
  const w = world();
  w.run("RBL_PICK.src.add('c2'); RBL_ANCHOR.src = 'c2'; RBL_CUR.src = 'c2'");
  pressed(w, "ArrowDown", { shift: true }); pressed(w, "ArrowDown", { shift: true }); assert.strictEqual(picked(w), "c2,c3,c4");
  pressed(w, "ArrowUp", { shift: true }); assert.strictEqual(picked(w), "c2,c3");
  pressed(w, "ArrowUp", { shift: true }); pressed(w, "ArrowUp", { shift: true }); assert.strictEqual(picked(w), "c1,c2", "past the anchor the range turns round");
  pressed(w, "End", { shift: true }); assert.strictEqual(picked(w), "c2,c3,c4,c5,c6");
  pressed(w, "Home", { shift: true }); assert.strictEqual(picked(w), "c1,c2");
});

test("focus situations: a click, a row, the rows' box, a button of the pane, the page; the arrows move the selection each time and never scroll", () => {
  const w = world();
  // a click on a row of the playlist makes that pane the one, and the arrows go on from the row clicked
  clickRow(w, "tgt", "x1");
  assert.strictEqual(picked(w, "tgt"), "x1");
  let e = pressed(w, "ArrowDown", { at: "body" });
  assert.strictEqual(picked(w, "tgt"), "x2", "the page has the focus: the pane last used"); assert.ok(e.prevented);
  assert.strictEqual(picked(w, "src"), "", "the other pane stays");
  // click on a row of the source, then ArrowDown with the focus on that row
  clickRow(w, "src", "c2");
  e = pressed(w, "ArrowDown", { pane: "src", key: "c2" }); assert.strictEqual(picked(w, "src"), "c3"); assert.ok(e.prevented && e.stopped);
  // the focus is in the target pane's rows' box while the last used was the source: the box's pane
  pressed(w, "ArrowDown", { at: "box", pane: "tgt" }); assert.strictEqual(picked(w, "tgt"), "x3");
  assert.strictEqual(w.run("RBL_ACT"), "tgt");
  // a pane's own button (Add, Remove: it keeps the focus after a click) passes the arrows to the rows; Space stays the button's
  e = pressed(w, "ArrowUp", { at: "btn", pane: "tgt" }); assert.ok(e.prevented); assert.strictEqual(picked(w, "tgt"), "x2");
  assert.strictEqual(space(w, { at: "btn", pane: "tgt" }).prevented, false, "Space on a button presses it");
  // an untouched pane, the box focused and no row: the first arrow takes the first row, Up the last
  const w2 = world(); pressed(w2, "ArrowDown", { at: "box", pane: "tgt" }); assert.strictEqual(picked(w2, "tgt"), "x1");
  const w3 = world(); pressed(w3, "ArrowUp", { at: "box", pane: "src" }); assert.strictEqual(picked(w3, "src"), "c6");
});

test("the arrows are left alone in a field, a menu button, outside the panes, on another page, in One list, with a dialog open or no rows", () => {
  const w = world();
  assert.strictEqual(pressed(w, "ArrowDown", { at: "INPUT" }).prevented, false, "typing in the search");
  assert.strictEqual(pressed(w, "ArrowDown", { at: "SELECT" }).prevented, false);
  assert.strictEqual(pressed(w, "ArrowDown", { at: "menu" }).prevented, false, "a button that opens a menu keeps its arrows");
  assert.strictEqual(pressed(w, "ArrowDown", { at: "A" }).prevented, false);
  assert.strictEqual(pressed(w, "ArrowDown", { at: "body", alt: true }).prevented, false, "Alt+arrow is the queue's key");
  assert.strictEqual(pressed(w, "ArrowUp", { at: "body", alt: true, shift: true }).prevented, false, "Alt+Shift+arrow is rbl.up");
  assert.strictEqual(picked(w), "");
  w.run("RBL_SPLIT = false"); assert.strictEqual(pressed(w, "ArrowDown", { at: "body" }).prevented, false, "One list has no rows to select"); w.run("RBL_SPLIT = true");
  w.run("PAGE = 'other'"); assert.strictEqual(pressed(w, "ArrowDown", { at: "body" }).prevented, false); w.run("PAGE = 'rblib'");
  w.run("RBL_Q.src = 'zzz'"); assert.strictEqual(pressed(w, "ArrowDown", { at: "body" }).prevented, false, "a search that keeps nothing: nothing to move to");
  w.run("RBL_Q.src = 'title c2'"); pressed(w, "ArrowDown", { at: "body" }); assert.strictEqual(picked(w), "c2", "the search narrows the rows the arrows go through");
  w.run("RBL_Q.src = ''");
  const d = keyEv("ArrowDown", { at: "body" }); d.defaultPrevented = true; w.run("rblNavKey")(d); assert.strictEqual(d.prevented, false);
});

test("Space plays the track on the cursor in DJ HQ's player, hands the same file back to it to pause, and never scrolls or picks", () => {
  const w = playWorld();
  clickRow(w, "src", "c1");
  let e = space(w, { key: "c1" });
  assert.ok(e.prevented && e.stopped, "no scroll, and the player's own Space does not run too");
  assert.deepStrictEqual(clone(w.played), [{ p: "/m/c1.wav", label: "Title c1", sub: "Artist" }]);
  // the bar's queue is the pane's tracks with a file, in order
  assert.deepStrictEqual(clone(w.queues[0].paths), ["/m/c1.wav", "/m/c2.wav", "/m/c4.wav"]);
  assert.deepStrictEqual(clone(w.queues[0].info("/m/c2.wav")), { label: "Title c2", sub: "Artist" });
  // Space again: the player is asked for the same file (playFile of the loaded file pauses / resumes it)
  space(w, { key: "c1" });
  assert.strictEqual(w.played.length, 2); assert.strictEqual(w.played[1].p, "/m/c1.wav");
  assert.strictEqual(picked(w), "c1", "the selection is not changed by Space");
  // on the rows' box with a cursor: the cursor's row; a held key: once
  w.played.length = 0;
  w.run("RBL_CUR.src = 'c2'");
  space(w, { at: "box" }); space(w, { at: "box", repeat: true });
  assert.deepStrictEqual(w.played.map((x) => x.p), ["/m/c2.wav"]);
  // the Space of a focused row is that row's, whatever the cursor says
  space(w, { key: "c4" }); assert.strictEqual(w.played[1].p, "/m/c4.wav");
  // nothing under the cursor, a field, the page, another key: left to others
  const w2 = playWorld();
  assert.strictEqual(space(w2, { at: "box" }).prevented, false, "no cursor and nothing selected: Space stays the player's");
  assert.strictEqual(space(w2, { at: "INPUT" }).prevented, false);
  assert.strictEqual(space(w2, { at: "body" }).prevented, false, "focus on the page, not on the rows: the player's Space");
  assert.strictEqual(pressed(w2, " ", { kb: "", key: "c1" }).prevented, false, "a key that is not the player's toggle");
  assert.deepStrictEqual(w2.played, []);
});

test("Space on a track with no file plays nothing and says so; it leaves what plays alone", () => {
  const w = playWorld({ path: "/m/c1.wav", audio: { paused: false } });
  w.run("RBL_CUR.src = 'c3'");
  const e = space(w, { key: "c3" });
  assert.ok(e.prevented, "still no scroll");
  assert.deepStrictEqual(w.played, []);
  assert.deepStrictEqual(w.toasts.map((x) => x.msg), ["Not in your collection"]);
  assert.strictEqual(w.PLAYER.audio.paused, false);
});

test("while a file plays, the arrows switch to the track they land on (not while paused, not for a track with no file, not twice for the same file)", async () => {
  const w = playWorld({ path: "/m/c1.wav", audio: { paused: false } });
  w.run("RBL_PICK.src.add('c1'); RBL_ANCHOR.src = RBL_CUR.src = 'c1'");
  pressed(w, "ArrowDown"); assert.deepStrictEqual(w.played.map((x) => x.p), ["/m/c2.wav"], "the next track plays");
  pressed(w, "ArrowDown"); assert.strictEqual(w.played.length, 1, "c3 has no file: c2 plays on");
  pressed(w, "ArrowDown"); assert.deepStrictEqual(w.played.map((x) => x.p), ["/m/c2.wav", "/m/c4.wav"]);
  // landing on the file that plays does not toggle it
  w.played.length = 0;
  w.run("RBL_CUR.src = 'c3'"); pressed(w, "ArrowDown");
  assert.strictEqual(w.played.length, 0);
  // paused: the selection moves, nothing starts
  w.PLAYER.audio.paused = true; w.run("RBL_CUR.src = 'c1'");
  pressed(w, "ArrowDown"); pressed(w, "ArrowDown");
  assert.strictEqual(w.played.length, 0);
  // a held key does not start a file per row: the one it stops on does, after a moment
  w.PLAYER.audio.paused = false; w.PLAYER.path = "/m/c4.wav"; w.run("RBL_CUR.src = 'c4'");
  pressed(w, "ArrowUp", { repeat: true }); pressed(w, "ArrowUp", { repeat: true }); pressed(w, "ArrowUp", { repeat: true });
  assert.strictEqual(w.played.length, 0);
  await new Promise((r) => setTimeout(r, 260));
  assert.strictEqual(picked(w), "c1");
  assert.deepStrictEqual(w.played.map((x) => x.p), ["/m/c1.wav"]);
  // Home lands on the first at once
  w.run("RBL_CUR.src = 'c4'"); w.PLAYER.path = "/m/c4.wav"; pressed(w, "Home");
  assert.strictEqual(w.played.length, 2); assert.strictEqual(w.played[1].p, "/m/c1.wav");
});

test("the row of the file in the bar is marked, with a play or a pause mark in place of its number", () => {
  const w = playWorld({ path: "/m/c2.wav", audio: { paused: false } });
  const row = (key) => { const r = w.run("RBL_SLIST").rows.find((x) => x.content_id === key); return w.run("rblPRow")("src", r, null); };
  const h = row("c2");
  assert.ok(/class="rbl-play"/.test(h) && h.includes('data-rbl-st="play"') && h.includes('data-path="/m/c2.wav"'), h);
  assert.ok(!h.includes('<td class="rbl-no">2</td>'), "the play mark stands in for the number");
  w.PLAYER.audio.paused = true;
  assert.ok(row("c2").includes('data-rbl-st="pause"'));
  const other = row("c1");
  assert.ok(!other.includes("rbl-play") && other.includes('<td class="rbl-no">1</td>'), other);
  assert.ok(!row("c3").includes("data-path"), "a row with no file is never marked");
  w.run("RBL_PICK.src.add('c2')");
  assert.ok(/class="rbl-sel rbl-play"/.test(row("c2")));
});

test("Space on a row no longer picks it; Enter picks only it, Mod+Enter toggles it", () => {
  const w = world();
  const row = (k, o = {}) => { const e = { key: k, metaKey: false, ctrlKey: false, prevented: false, currentTarget: { dataset: { key: "c2" } }, preventDefault() { this.prevented = true; }, ...o }; w.run("rblRowKey")(e, "src"); return e; };
  assert.strictEqual(row(" ").prevented, false); assert.strictEqual(picked(w), "");
  row("Enter"); assert.strictEqual(picked(w), "c2");
  w.run("RBL_PICK.src.add('c4')"); row("Enter"); assert.strictEqual(picked(w), "c2", "plain Enter takes only that row");
  row("Enter", { metaKey: true }); assert.strictEqual(picked(w), "", "Mod+Enter toggles it off");
  assert.strictEqual(w.run("RBL_ACT"), "src");
});

test("Show, Not in this playlist: the source rows the playlist has are left out (count, arrows, Space, selection follow), and an add hides the track at once", async () => {
  const w = playWorld();
  const shown = () => w.run("rblShown('src').all").map((r) => r.content_id).join(",");
  assert.strictEqual(shown(), "c1,c2,c3,c4,c5,c6", "nothing is chosen at first");
  assert.ok(w.run("RBL_SHOW.button()").includes("Show: all"), w.run("RBL_SHOW.button()"));
  assert.ok(w.run("rblPaneHtml('src')").includes('id="show-rblib"'), "the button is in the source's search row");
  assert.ok(!w.run("rblPaneHtml('tgt')").includes("show-rblib"), "not on the target");
  assert.strictEqual(w.run("rblPaneCount('src')"), '<p class="list-n" role="status"><b>6</b> of 6 tracks</p>', "the source always says of how many");
  w.run("RBL_PICK.src.add('c2'); RBL_PICK.src.add('c5'); RBL_CUR.src = 'c2'");
  w.run("RBL_SHOW.toggle('notin')");
  assert.strictEqual(shown(), "c4,c5,c6", "c1 to c3 are in Peak time");
  assert.strictEqual(picked(w), "c5", "the hidden row is not selected any more");
  assert.ok(w.run("RBL_SHOW.button()").includes("Show: not in this playlist"));
  assert.strictEqual(w.run("rblPaneCount('src')"), '<p class="list-n" role="status"><b>3</b> of 6 tracks · selected: 1 <button type="button" class="btn btn-ghost btn-sm" id="show-rblib-clear">Clear</button></p>');
  assert.ok(!w.run("rblPaneBody('src')").includes('data-key="c2"') && w.run("rblPaneBody('src')").includes('data-key="c4"'));
  // the keys skip the hidden rows
  w.run("RBL_PICK.src.clear(); RBL_CUR.src = null");
  pressed(w, "ArrowDown", { at: "body" }); assert.strictEqual(picked(w), "c4"); pressed(w, "ArrowUp"); assert.strictEqual(picked(w), "c4");
  pressed(w, "End"); assert.strictEqual(picked(w), "c6");
  w.run("RBL_CUR.src = 'c4'"); space(w, { key: "c4" }); assert.strictEqual(w.played[0].p, "/m/c4.wav");
  assert.deepStrictEqual(clone(w.queues[0].paths), ["/m/c4.wav"], "the queue is what is shown");
  // an add: the track is in the playlist, the source hides it at once and the selection leaves it
  w.state.answer = (b) => ({ nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"],
    list: { id: "p1", ver: "lv2", rows: TGT().rows.concat([track(4, "c4", "x4")]) }, added: 1 });
  w.run("RBL_PICK.src.clear(); RBL_PICK.src.add('c4'); RBL_PICK.src.add('c5')");
  w.run("rblAddSel()"); await settle();
  assert.deepStrictEqual(w.edits()[0].content_ids, ["c4", "c5"]);
  assert.strictEqual(shown(), "c5,c6"); assert.strictEqual(picked(w), "c5");
  // everything in: the pane says so; with a search, or a second filter, it is the plain "no track matches"
  w.run("RBL_SLIST.rows = RBL_SLIST.rows.filter(r => ['c1', 'c2'].includes(r.content_id))");
  assert.strictEqual(w.run("rblPaneBody('src')"), "Every track here is already in Peak time.");
  w.run("RBL_Q.src = 'zzz'"); assert.strictEqual(w.run("rblPaneBody('src')"), "No track matches"); w.run("RBL_Q.src = ''");
  w.run("RBL_SHOW.set(['notin', 'nocue'])"); assert.strictEqual(w.run("rblPaneBody('src')"), "No track matches");
  w.run("RBL_SHOW.set(['notin'])");
  // no playlist to compare with (a folder, an intelligent list): not offered, nothing hidden
  w.run("RBL_SEL = 'f1'; RBL_LIST = null");
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.ids()")), []); assert.strictEqual(shown(), "c1,c2");
  assert.ok(!w.run("RBL_SHOW.items()").includes('data-show="notin"'));
  // One list: not offered either
  w.run("RBL_SEL = 'p1'; RBL_LIST = __o.tgt; RBL_SPLIT = false");
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.ids()")), []);
});

test("Show, Without cues and In no playlist: any source for the cues, the collection for the playlists; counts; One list", async () => {
  const w = playWorld();
  w.run(`RBL_SLIST.rows.forEach((r, i) => { r.cues = [2, 0, undefined, 1, 0, 3][i]; r.in_pl = [1, 0, 2, 0, 1, 0][i]; if (['c2', 'c4'].includes(r.content_id)) r.file = { path: '/m/' + r.content_id + '.wav', disp: 'Coll/' + r.content_id }; })`);
  const shown = () => w.run("rblShown('src').all").map((r) => r.content_id).join(",");
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.counts()")), { notin: 3, orphans: 3, nocue: 3 }, "each option alone, on the whole list");
  w.run("RBL_PICK.src.add('c1'); RBL_PICK.src.add('c5'); RBL_CUR.src = 'c1'");
  w.run("RBL_SHOW.toggle('nocue')");
  assert.strictEqual(shown(), "c2,c3,c5", "no cue count counts as none");
  assert.deepStrictEqual(clone(w.run("PREFS['show.rblib']")), ["nocue"], "remembered");
  assert.strictEqual(picked(w), "c5", "a row that is hidden is not selected any more");
  assert.deepStrictEqual(clone(w.run("rblShown('tgt').all.map(r => r.content_id)")), ["c1", "c2", "c3"], "the target keeps its tracks");
  // the arrows skip the hidden rows
  w.run("RBL_PICK.src.clear(); RBL_CUR.src = null");
  pressed(w, "ArrowDown", { at: "body" }); assert.strictEqual(picked(w), "c2"); pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c3"); pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c5");
  pressed(w, "ArrowDown"); assert.strictEqual(picked(w), "c5"); pressed(w, "Home"); assert.strictEqual(picked(w), "c2"); pressed(w, "End"); assert.strictEqual(picked(w), "c5");
  w.run("RBL_CUR.src = 'c2'"); space(w, { key: "c2" }); assert.strictEqual(w.played[0].p, "/m/c2.wav");
  assert.deepStrictEqual(clone(w.queues[0].paths), ["/m/c2.wav"], "the queue is what is shown (c4 has cues, so it is hidden)");
  // with the other filters, AND between them
  w.run("RBL_SHOW.set(['notin', 'nocue'])"); assert.strictEqual(shown(), "c5");
  w.run("RBL_SHOW.set(['orphans'])"); assert.strictEqual(shown(), "c2,c4,c6", "the page tests the rows, the whole collection is read");
  assert.deepStrictEqual(clone(w.run("rblAsk('*all')")), { op: "collection" });
  w.run("RBL_SHOW.set(['orphans', 'nocue'])"); assert.strictEqual(shown(), "c2");
  // a playlist as the source: the cues narrow it, "In no playlist" is not offered and does not filter
  w.run("RBL_SRC = 'p2'; RBL_SLIST = { id: 'p2', ver: 'x', rows: [Object.assign({}, __o.src.rows[0], {cues: 5}), Object.assign({}, __o.src.rows[1], {cues: 0})] }");
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.ids()")), ["nocue"]); assert.strictEqual(shown(), "c2");
  // nothing left: the pane says why
  w.run("RBL_SHOW.set(['nocue']); RBL_SLIST.rows.forEach(r => { r.cues = 1; })");
  assert.strictEqual(w.run("rblPaneBody('src')"), "Every track here has cues.");
  w.run("RBL_SRC = '*all'; RBL_SLIST = __o.src; RBL_SHOW.set(['orphans']); RBL_SLIST.rows.forEach(r => { r.in_pl = 1; })");
  assert.strictEqual(w.run("rblPaneBody('src')"), w.run("t('krb.emptyNone')"));
  // One list: the collection has the button in its head and the filter applies to it
  w.run("RBL_SHOW.set(['nocue']); RBL_SPLIT = false; RBL_SEL = '*all'; RBL_LIST = { id: '*all', rows: __o.src.rows.map((r, i) => Object.assign({}, r, { cues: i % 2 })) }");
  const one = w.run("rblDetail()");
  assert.ok(one.includes('id="show-rblib"') && one.includes("<b>3</b> of 6 tracks") && one.includes("Title c1") && !one.includes("Title c2"), one);
  w.run("RBL_SEL = 'p1'; RBL_LIST = __o.tgt");
  assert.ok(!w.run("rblDetail()").includes("show-rblib"), "a playlist in One list has no Show button");
  // Polish
  w.run("RBL_SPLIT = true; RBL_SEL = 'p1'; RBL_SHOW.set(['notin', 'nocue']); I18N.init('pl')");
  assert.ok(w.run("RBL_SHOW.button()").includes("Pokaż: nie w tej playliście, bez cue"), w.run("RBL_SHOW.button()"));
});

test("Show: the two switches kept before are read once and removed; in_pl is read again after an edit that needs it", async () => {
  const store = { "djhq.rblib.have": "0", "djhq.rblib.nocue": "1" };
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const w = world({ localStorage });
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.ids()")), ["notin", "nocue"]);
  assert.deepStrictEqual(clone(w.run("PREFS['show.rblib']")), ["notin", "nocue"]);
  assert.deepStrictEqual(store, {});
  const fresh = world({ localStorage });
  assert.deepStrictEqual(clone(fresh.run("RBL_SHOW.ids()")), [], "nothing was kept: nothing is chosen, nothing is written");
  assert.strictEqual(fresh.run("PREFS['show.rblib']"), undefined);
  // an add: the collection is read again while "In no playlist" is on, or when the number of those tracks changed
  const reads = (x) => x.calls.filter((c) => c.url === "/api/rblib" && c.body.op === "collection").length;
  const add = async (x, filters, orphans) => {
    x.set();
    x.run(`RBL_SHOW.set(${JSON.stringify(filters)}); RBL_SLIST.rows.forEach(r => { r.in_pl = 0; }); RBL_PICK.src.add('c4')`);
    x.state.answer = () => ({ nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"], list: { id: "p1", ver: "lv2", rows: TGT().rows }, added: 1 });
    const before = reads(x);
    x.run("rblAddSel()"); await settle();
    return reads(x) - before;
  };
  assert.strictEqual(await add(world(), [], 2), 0);
  assert.strictEqual(await add(world(), ["orphans"], 2), 1);
  assert.strictEqual(await add(world(), [], 1), 1);
});

test("answers: the toast says what was done without an Undo, unchanged = no toast, skipped named, rb_pl_changed reads again, rb_running waits", async () => {
  const w = world();
  w.run("RBL_PICK.src.add('c1')");
  w.run("rblAddSel()"); await settle();
  assert.strictEqual(w.toasts.length, 1);
  assert.ok(/Added to Peak time: 1/.test(w.toasts[0].msg) && !w.toasts[0].action, "the header has the Undo: " + w.toasts[0].msg);
  // unchanged, nothing skipped: silent
  w.state.answer = (b) => ({ nodes: clone(NODES), ver: "tv1", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, unchanged: true, list: { id: b.id, ver: "lv1", rows: TGT().rows } });
  w.toasts.length = 0;
  w.run("rblAddSel()"); await settle();
  assert.deepStrictEqual(w.toasts, []);
  // skipped duplicates: told, without an Undo
  w.state.answer = (b) => ({ nodes: clone(NODES), ver: "tv1", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, unchanged: true, skipped: 1, list: { id: b.id, ver: "lv1", rows: TGT().rows } });
  w.run("rblAddSel()"); await settle();
  assert.strictEqual(w.toasts.length, 1);
  assert.ok(/already there: 1/.test(w.toasts[0].msg) && !w.toasts[0].action, w.toasts[0].msg);
  // the playlists changed meanwhile
  w.state.answer = null; w.state.fail = Object.assign(new Error("x"), { code: "rb_pl_changed" });
  w.calls.length = 0; w.toasts.length = 0;
  w.run("rblAddSel()"); await settle();
  assert.ok(w.toasts[0].isErr && /changed in rekordbox meanwhile/.test(w.toasts[0].msg), w.toasts[0].msg);
  assert.ok(w.calls.some((c) => c.url === "/api/rblib" && c.body.op === "tree"), "the tree is read again");
  // rekordbox is running
  w.state.fail = Object.assign(new Error("x"), { code: "rb_running" }); w.state.running = true;
  w.run("RBL_EDIT = false"); w.run("rblAddSel()"); await settle();
  assert.strictEqual(w.run("RBL_RUN"), true);
  assert.strictEqual(w.run("rblCan()"), false);
  w.run("clearTimeout(RBL_TIMER)");
});

test("the tree: New playlist and New folder (inside the chosen folder, else at the top, named so it is free), then renamed inline", async () => {
  const w = world().set({ sel: "f1" });
  w.run("rblCreate(false)"); await settle();
  assert.deepStrictEqual(w.edits()[0], { op: "create", parent: "f1", name: "New playlist", folder: false, ver: "tv1" });
  const w2 = world().set({ sel: "p1" });
  w2.run("rblCreate(true)"); await settle();
  assert.deepStrictEqual(w2.edits()[0], { op: "create", parent: "root", name: "New folder", folder: true, ver: "tv1" });
  const w3 = world().set({ nodes: [...clone(NODES), { id: "n9", parent: "root", seq: 9, kind: "playlist", name: "New playlist", special: false }], sel: "p2" });
  w3.run("rblCreate(false)"); await settle();
  assert.strictEqual(w3.edits()[0].name, "New playlist 2");
  // the answer has the new node: it goes into rename
  const w4 = world().set({ sel: "p2" });
  w4.state.answer = () => ({ nodes: [...clone(NODES), { id: "n7", parent: "root", seq: 9, kind: "playlist", name: "New playlist", special: false, n: 0 }], ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u2"] });
  w4.run("rblCreate(false)"); await settle();
  assert.strictEqual(w4.run("RBL_REN"), "n7");
  assert.ok(/Created New playlist/.test(w4.toasts[0].msg) && !w4.toasts[0].action, "one toast, no Undo of its own");
});

test("rename: Enter or blur saves, Esc and an unchanged or empty name do not", async () => {
  const w = world();
  w.run("RBL_REN = 'p2'"); w.run("rblRenDone")("  Final hour ");
  await settle();
  assert.deepStrictEqual(w.edits(), [{ op: "rename", id: "p2", name: "Final hour", ver: "tv1" }]);
  assert.strictEqual(w.run("RBL_REN"), null);
  // blur after Enter: the second call finds nothing to do
  w.run("rblRenDone")("Again"); await settle();
  assert.strictEqual(w.edits().length, 1);
  for (const v of ["Closers", "   ", ""]) { w.run("RBL_REN = 'p2'"); w.run("rblRenDone")(v); }
  await settle();
  assert.strictEqual(w.edits().length, 1, "same name, blank: no edit");
  w.run("RBL_REN = 'p2'");
  w.run("rblRenKey")({ key: "Escape", preventDefault() {}, currentTarget: { value: "Zzz" } });
  w.run("rblRenDone")("Zzz"); await settle();
  assert.strictEqual(w.edits().length, 1, "Esc cancels, the blur after it saves nothing");
  w.run("RBL_REN = 'p2'");
  w.run("rblRenKey")({ key: "Enter", preventDefault() {}, currentTarget: { value: "Enter name" } }); await settle();
  assert.deepStrictEqual(w.edits()[1], { op: "rename", id: "p2", name: "Enter name", ver: "tv2" }, "the version of the answer before");
  // not on a smart or special node
  w.run("rblRenameStart('s1'); rblRenameStart('sp')");
  assert.strictEqual(w.run("RBL_REN"), null);
});

test("delete: a confirm that names the items inside a folder; no is no edit; one request and one Undo", async () => {
  const w = world();
  w.state.yes = false;
  await w.run("rblDelete('f1')");
  assert.strictEqual(w.confirms.length, 1);
  assert.ok(/Delete the folder Sets and everything in it/.test(w.confirms[0].title), w.confirms[0].title);
  assert.ok(/Items inside: 3/.test(w.confirms[0].body), w.confirms[0].body);
  assert.strictEqual(w.confirms[0].danger, true);
  assert.strictEqual(w.confirms[0].safe, true, "Cancel has the focus: Enter deletes nothing");
  assert.deepStrictEqual(w.edits(), []);
  w.state.yes = true;
  await w.run("rblDelete('p2')");
  assert.ok(/Delete the playlist Closers\?/.test(w.confirms[1].title));
  assert.ok(!/Items inside/.test(w.confirms[1].body));
  assert.deepStrictEqual(w.edits(), [{ op: "delete", id: "p2", ver: "tv1" }]);
  assert.strictEqual(w.toasts.length, 1);
  assert.ok(!w.toasts[0].action);
  // not a smart or special node
  await w.run("rblDelete('s1')"); await w.run("rblDelete('sp')");
  assert.strictEqual(w.confirms.length, 2);
});

test("the node menu: Rename, Move to (no own subtree), Delete; Move to lists the top level and folders as paths", async () => {
  const w = world();
  w.run("rblNodeMenu({}, 'p1')");
  const items = w.menus[0].filter((x) => x !== "-");
  assert.deepStrictEqual(clone(items.map((x) => x.label)), ["Rename", "Move to", "Delete"]);
  assert.ok(items.every((x) => !x.disabled));
  assert.strictEqual(items[2].danger, true);
  items[1].onclick();   // opens the second menu
  const dest = w.menus[1];
  assert.deepStrictEqual(clone(dest.slice(1).map((x) => x.label)), ["Top level", "Sets / Warm up"]);
  dest[2].onclick(); await settle();
  assert.deepStrictEqual(w.edits(), [{ op: "move", id: "p1", parent: "f2", ver: "tv1" }]);
  // a folder's own subtree is left out; and off: disabled with the reason on top
  const w2 = world();
  w2.run("rblNodeMenu({}, 'f1')");
  assert.ok(w2.menus[0].find((x) => x.label === "Move to").disabled, "nowhere to go");
  const w3 = world(); w3.run("RBL_RUN = true; rblNodeMenu({}, 'p1')");
  assert.ok(w3.menus[0][0].header && /rekordbox is open/.test(w3.menus[0][0].label));
  assert.ok(w3.menus[0].filter((x) => x !== "-" && !x.header).every((x) => x.disabled));
});

test("one Tab stop per pane: the first row, then the row the keys are on", () => {
  const w = world();
  const stops = (pane) => [...w.run(`rblPaneBody('${pane}')`).matchAll(/data-key="([^"]+)"[^>]*tabindex="0"/g)].map((m) => m[1]).join(",");
  const others = (pane) => (w.run(`rblPaneBody('${pane}')`).match(/tabindex="-1"/g) || []).length;
  assert.strictEqual(stops("src"), "c1"); assert.strictEqual(others("src"), 5);
  assert.strictEqual(stops("tgt"), "x1"); assert.strictEqual(others("tgt"), 2);
  clickRow(w, "src", "c3"); clickRow(w, "tgt", "x2");
  assert.strictEqual(stops("src"), "c3"); assert.strictEqual(stops("tgt"), "x2");
  pressed(w, "ArrowDown", { at: "body" });
  assert.strictEqual(stops("tgt"), "x3", "the arrows move the stop");
  w.run("RBL_Q.src = 'title c5'");
  assert.strictEqual(stops("src"), "c5", "the stop row is not drawn: the first drawn takes over");
});

test("a delete rekordbox turns down keeps the chosen playlist open", async () => {
  const w = world();
  w.set({ sel: "p2", tgt: { id: "p2", ver: "lv1", rows: TGT().rows } });
  w.state.fail = Object.assign(new Error("changed"), { code: "rb_verify" });
  await w.run("rblDelete('p2')"); await settle();
  assert.strictEqual(w.edits().length, 1);
  assert.strictEqual(w.run("RBL_SEL"), "p2");
  assert.strictEqual(w.run("RBL_LIST.id"), "p2");
});

test("side by side only the playlist being changed is accented; the source has a quiet mark, an intelligent one says so in its name", () => {
  const w = world(), tree = () => w.run("rblTree(RBL.nodes)"), button = (name) => tree().match(new RegExp(`<button class="rbl-node[^>]*>[^<]*<span class="rbl-nm">${name}</span>`))[0];
  assert.ok(!w.run("rblAllEntry()").includes("aria-current") && w.run("rblAllEntry()").includes('class="rbl-node rbl-from"'));
  assert.ok(w.run("rblAllEntry()").includes('aria-label="Take tracks from: rekordbox collection, 6 tracks"'), w.run("rblAllEntry()"));
  w.run("RBL_SRC = 'p2'");
  assert.ok(button("Closers").includes("rbl-from") && button("Closers").includes('title="Take tracks from: Closers"') && !button("Closers").includes("aria-current"));
  assert.ok(button("Peak time").includes('aria-current="true"') && !button("Peak time").includes("rbl-from"));
  w.run("RBL_SRC = 'p1'");
  assert.ok(button("Peak time").includes('aria-current="true"') && !button("Peak time").includes("rbl-from"), "both: the accent wins");
  assert.ok(button("Fast").includes('title="Fast (Intelligent)"') && button("Fast").includes('aria-label="Fast, Intelligent"'), button("Fast"));
  assert.ok(!tree().includes('<span class="rbl-nm">Fast</span>Intelligent'), "no tag in the tree");
  w.run("RBL_SPLIT = false; RBL_SEL = '*all'");
  assert.ok(w.run("rblAllEntry()").includes('aria-current="true"') && !w.run("rblAllEntry()").includes("rbl-from"), "One list is as before");
});

test("what could not be read is named in the page's words", () => {
  const w = world(), f = (m) => w.run(`rblParts(${JSON.stringify(m)})`);
  assert.strictEqual(f(["djmdMyTag", "djmdSongMyTag.TrackNo"]), "My Tag");
  assert.strictEqual(f(["djmdPlaylist.SmartList", "djmdSongPlaylist", "djmdPlaylist.Seq"]), "rules of intelligent playlists, tracks of playlists, and playlists");
  assert.strictEqual(f(["djmdSomethingNew"]), "playlists");
  w.run("RBL.missing = ['djmdMyTag']");
  assert.ok(!w.run("rblHtml()").includes("rbl-tags"), "no My Tag section when it was not read");
});

test("an empty library has New playlist and New folder; a connection that is off offers Turn on", () => {
  const w = world({ emptyHtml: (o) => o.title + " " + (o.text || ""), noteHtml: (text, acts) => text + (acts || "") }), html = () => w.run("rblHtml()");
  w.run("RBL.nodes = []; RBL.collection = { n: 0, orphans: 0 }");
  assert.ok(html().includes("rblCreate(false)") && html().includes("Make the first one here or in rekordbox."));
  assert.ok(!w.run("PAGES.rblib.actions()").includes("rblSetSplit"), "no layout switch with nothing to lay out");
  w.run("RBL.edit.on = false");
  assert.ok(html().includes("Playlists you make in rekordbox show up here.") && html().includes("rbTurnOn()"));
  w.run("RBL.edit.on = true; RBL_RUN = true");
  assert.ok(!html().includes("rbTurnOn()"), "rekordbox open: the connection is on, nothing to turn on");
});

/* ---------- the connection switched off ---------- */
const noteWorld = () => world({ noteHtml: (text, acts, tone) => `[note ${tone || ""}|${text}|${acts || ""}]` });

test("switched off: the note above the lists has the primary button Turn on, and no other reason does", () => {
  const w = noteWorld(), html = () => w.run("rblHtml()");
  assert.ok(!html().includes("rbTurnOn"), "on: no button");
  w.run("RBL.edit.on = false");
  assert.ok(/\[note plain\|You can look at everything here[^|]*\|<button class="btn btn-sm btn-primary" type="button" onclick="rbTurnOn\(\)">Turn on<\/button>\]/.test(html()), html().slice(0, 400));
  assert.ok(html().indexOf("rbTurnOn") < html().indexOf("rbl-split"), "above the lists");
  assert.ok(html().includes("Title c4"), "the lists are still read");
  w.run("RBL.edit.on = true; RBL.edit.schema = false");
  assert.ok(!html().includes("rbTurnOn"), "another reason: nothing to turn on");
  w.run("RBL.edit = { on: false, cloud: true, schema: true }");
  assert.ok(!html().includes("rbTurnOn"), "Cloud Library Sync: the switch would not help");
});

test("Turn on, yes: the confirm says what DJ HQ may change, the switch goes on, the tree is read again and the buttons work on the same page", async () => {
  const w = noteWorld();
  w.run("RBL.edit.on = false; RBL_BUSY = true");   // a read that may still answer "off" is on its way
  assert.strictEqual(w.run("rblCan()"), false);
  w.ctx.__ran = 0;
  assert.strictEqual(await w.run("rbTurnOn(() => { __ran++; })"), true);
  await settle();
  assert.strictEqual(w.confirms.length, 1);
  assert.strictEqual(w.confirms[0].title, "Turn on the rekordbox connection?");
  assert.strictEqual(w.confirms[0].ok, "Turn on");
  assert.ok(/only while rekordbox is closed and makes a copy of the database first\. You can turn it off in Settings\./.test(w.confirms[0].body), w.confirms[0].body);
  assert.deepStrictEqual(w.calls.filter((c) => c.url === "/api/rekordbox" && c.body.op === "set").map((c) => c.body), [{ op: "set", on: true }]);
  assert.ok(w.calls.some((c) => c.url === "/api/rblib" && c.body.op === "tree"), "the tree is read again");
  assert.strictEqual(w.run("RBL.edit.on && rblCan()"), true);
  assert.ok(!w.run("rblHtml()").includes("rbTurnOn"), "the note is gone");
  assert.strictEqual(w.ctx.__ran, 1, "then() ran once");
  assert.deepStrictEqual(w.edits(), [], "turning on writes nothing by itself");
});

test("Turn on, cancel: nothing is sent, nothing changes; a failure is said and resolves false", async () => {
  const w = noteWorld();
  w.run("RBL.edit.on = false");
  w.state.yes = false; w.ctx.__ran = 0;
  assert.strictEqual(await w.run("rbTurnOn(() => { __ran++; })"), false);
  assert.deepStrictEqual(w.calls, []);
  assert.deepStrictEqual(w.toasts, []);
  assert.strictEqual(w.run("RBL.edit.on"), false);
  w.state.yes = true; w.state.failSet = new Error("disk is full");
  assert.strictEqual(await w.run("rbTurnOn(() => { __ran++; })"), false);
  assert.strictEqual(w.ctx.__ran, 0);
  assert.strictEqual(w.toasts.length, 1);
  assert.ok(w.toasts[0].isErr && /disk is full/.test(w.toasts[0].msg), w.toasts[0].msg);
  assert.strictEqual(w.run("rblCan()"), false);
});

test("rbOffAct: the toast's action is Turn on and it asks the same question; the texts are in both languages", async () => {
  const w = world();
  const a = w.run("rbOffAct()");
  assert.strictEqual(a.label, "Turn on");
  assert.strictEqual(a.icon, "disc");
  w.state.yes = false;
  a.onclick(); await settle();
  assert.strictEqual(w.confirms.length, 1);
  for (const k of ["turnOn", "title", "body"]) assert.ok(w.run(`I18N.has('rekordbox.off.${k}')`), k);
  w.run("I18N.set('pl')");
  assert.strictEqual(w.run("t('rekordbox.off.turnOn')"), "Włącz");
  assert.ok(/^DJ HQ będzie mógł zmieniać bazę rekordboxa/.test(w.run("t('rekordbox.off.body')")));
});

/* ---------- the header's Undo ---------- */
const UNDO = { key: "rb:lib", at: 7, kind: "rb_pl_add", vars: { n: 1, name: "Warm up", title: "Low Tide" } };
const withUndo = (u = UNDO) => { const w = world({ factsHtml: (a) => a.join(" | ") }); w.ctx.__u = u; w.run("RBL.last_undo = __u"); return w; };
const head = (w) => w.run("PAGES.rblib.actions()");
const undoKey = (w, target = { tagName: "DIV" }) => { const e = { kb: "undo", target, prevented: false, preventDefault() { this.prevented = true; } }; w.run("rblKeydown")(e); return e; };

test("the header's Undo says what it takes back, in both languages; none without a change to undo", () => {
  const w = world();
  assert.ok(!head(w).includes("rbl-undo"), "nothing to undo");
  const said = (kind, vars) => { w.ctx.__u = { key: "rb:lib", at: 1, kind: "rb_pl_" + kind, vars }; return w.run("rblUndoText(__u)"); };
  const all = () => [said("add", { n: 1, name: "A", title: "Low Tide" }), said("add", { n: 3, name: "A" }), said("add", { n: 1, name: "A", title: "" }),
    said("remove", { n: 1, name: "A", title: "Low Tide" }), said("remove", { n: 2, name: "A" }), said("reorder", { n: 9, name: "A" }),
    said("create", { n: 1, name: "A" }), said("rename", { n: 1, name: "A" }), said("move", { n: 1, name: "A" }), said("delete", { n: 4, name: "A" })];
  assert.deepStrictEqual(all(), ["Undo: added “Low Tide”", "Undo: added to A: 3", "Undo: added to A: 1", "Undo: removed “Low Tide”", "Undo: removed from A: 2",
    "Undo: new order in A", "Undo: created A", "Undo: renamed to A", "Undo: moved A", "Undo: deleted A"]);
  w.run("I18N.set('pl')");
  assert.deepStrictEqual(all(), ["Cofnij: dodano „Low Tide”", "Cofnij: dodano do A: 3", "Cofnij: dodano do A: 1", "Cofnij: usunięto „Low Tide”", "Cofnij: usunięto z A: 2",
    "Cofnij: nowa kolejność w A", "Cofnij: utworzono A", "Cofnij: zmieniono nazwę na A", "Cofnij: przeniesiono A", "Cofnij: usunięto A"]);
});

test("the header's Undo: first of the actions, the whole text and the key in its title; off with the reason, and the sentence in the subtitle goes", () => {
  const w = withUndo({ ...UNDO, vars: { n: 1, name: "A", title: 'A "very" <long> title' } });
  const btn = () => head(w).slice(0, head(w).indexOf("</button>"));
  assert.ok(head(w).startsWith('<button class="btn rbl-undo" type="button" id="rbl-undo" onclick="rblUndo()" title="'), head(w).slice(0, 120));
  assert.ok(btn().includes('title="Undo: added “A &quot;very&quot; &lt;long&gt; title” (⌘+Z)"'), btn());
  assert.ok(btn().includes('<span class="rbl-undo-t">Undo: added “A &quot;very&quot; &lt;long&gt; title”</span>'), btn());
  assert.ok(w.run("PAGES.rblib.sub()").includes("changes are saved in rekordbox right away"));
  for (const [name, code, why] of [["off", "RBL.edit.on = false", "rekordbox connection is off"], ["running", "RBL_RUN = true", "rekordbox is open"], ["cloud", "RBL.edit.cloud = true", "Cloud Library Sync"]]) {
    const v = withUndo();
    v.run(code);
    const b = head(v).slice(0, head(v).indexOf("</button>"));
    assert.ok(/onclick="rblUndo\(\)" disabled title="Undo: added “Low Tide”\. /.test(b) && b.includes(why), name + ": " + b);
    assert.ok(!v.run("PAGES.rblib.sub()").includes("right away"), name);
    const e = undoKey(v);
    assert.strictEqual(e.prevented, false, name);
    assert.deepStrictEqual(v.state.undone, [], name);
  }
  const busy = withUndo();
  busy.run("RBL_EDIT = true");
  assert.ok(/onclick="rblUndo\(\)" disabled/.test(head(busy)), "while an edit runs");
});

test("the header's Undo and the system's undo key take the one step back and read the tree again; not in a field, under a dialog, a menu or the tour", async () => {
  for (const by of ["button", "key"]) {
    const w = withUndo();
    if (by === "button") await w.run("rblUndo()");
    else assert.strictEqual(undoKey(w).prevented, true);
    await settle(); await settle();
    assert.deepStrictEqual(clone(w.state.undone), [[{ key: "rb:lib", at: 7 }]], by);
    assert.ok(w.calls.some((c) => c.url === "/api/rblib" && c.body.op === "tree"), by);
    assert.strictEqual(w.run("RBL_EDIT"), false, by);
    assert.ok(!head(w).includes("rbl-undo"), by + ": the tree names nothing more");
    undoKey(w); await settle();
    assert.strictEqual(w.state.undone.length, 1, "nothing to undo: nothing happens");
  }
  const w = withUndo();
  assert.strictEqual(undoKey(w, { tagName: "INPUT" }).prevented, false, "a text field keeps its own undo");
  w.ctx.document = { querySelector: () => ({}) };
  assert.strictEqual(undoKey(w).prevented, false, "a dialog or a menu");
  w.ctx.document = undefined; w.ctx.TOUR = {};
  assert.strictEqual(undoKey(w).prevented, false, "the tour");
  await settle();
  assert.deepStrictEqual(w.state.undone, []);
});

/* ---------- the strings ---------- */
test("the strings of area rblib are the same keys in English and Polish, and every key the page asks for is there", () => {
  const dict = (lang, file) => { let out = null; vm.runInNewContext(read(`web/lang/${lang}/${file}.js`), { I18N: { add: (l, a, d) => { if (a === file) out = d; } } }); return out; };
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => v && typeof v === "object" && !Object.keys(v).every((k) => ["one", "few", "many", "other"].includes(k)) ? flat(v, p + k + ".") : [p + k]).sort();
  const en = dict("en", "rblib"), pl = dict("pl", "rblib");
  assert.deepStrictEqual(flat(en), flat(pl));
  const keys = new Set(flat(en));
  const src = read("web/pages/rblib.js") + read("web/pages/rbldrag.js");
  for (const m of src.matchAll(/\bt[nh]?\('rblib\.([\w.]+)'/g)) if (!m[1].endsWith(".")) assert.ok(keys.has(m[1]), "rblib." + m[1]);
  for (const m of src.matchAll(/'(rblib\.[\w.]+)'/g)) if (!/\.$/.test(m[1])) assert.ok(keys.has(m[1].slice(6)) || /\.(prop|op)\./.test(m[1]), m[1]);
  const flatDeep = (o, p = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "string" ? [p + k + "=" + v] : v && typeof v === "object" ? flatDeep(v, p + k + ".") : []);
  for (const v of [...flatDeep(en), ...flatDeep(pl)]) assert.ok(!/[–—→]/.test(v), "no long dash or arrow: " + v);
  // the shortcut labels
  const ks = (l) => dict(l, "shortcuts");
  for (const l of ["en", "pl"]) { const d = ks(l); assert.ok(d.group.rbl); for (const k of ["add", "remove", "up", "down"]) assert.ok(d.act.rbl[k], l + " " + k); }
  // the three keys are in the table and do not clash (test:shortcuts checks the whole table)
  const kb = read("web/shortcuts.js");
  for (const [id, k] of [["rbl.add", "Alt+Shift+ArrowRight"], ["rbl.up", "Alt+Shift+ArrowUp"], ["rbl.down", "Alt+Shift+ArrowDown"], ["rbl.remove", "Alt+Shift+ArrowLeft"]]) assert.ok(kb.includes(`id: '${id}', k: '${k}', ctx: 'rbl', late: true`), id);
});

/* ---------- the same keys through the real path (shortcuts.js, player.js, the page's listeners, real event phases) ---------- */
test("real path: the page's keys work right after opening (nothing picked: the row the keys are on), from every focus", async () => {
  for (const where of ["body", "src", "tgt", "box", "btn"]) {
    const w = await realWorld();
    assert.ok(w.doc.listeners("keydown") >= 4, "the page and the player listen");
    w.focus(where, where === "src" ? "c2" : where === "tgt" ? "x1" : "src");
    // nothing picked and no row the keys are on: nothing to add, and nothing breaks
    let e = w.press("Alt+Shift+ArrowRight"); await settle();
    assert.deepStrictEqual(w.edits(), [], where + ": no row, no add");
    // the keys went through a row (a click, an arrow): Add takes it though it is not picked
    w.run("RBL_CUR.src = 'c2'");
    e = w.press("Alt+Shift+ArrowRight"); await settle();
    assert.ok(e.defaultPrevented, where);
    assert.deepStrictEqual(w.edits().map((x) => [x.op, x.content_ids]), [["add", ["c2"]]], where + ": the cursor row is added");
    assert.strictEqual(picked(w), "c2", "and picked, so it shows what was added");
    // with a selection it is the selection
    w.run("RBL_PICK.src.clear(); RBL_PICK.src.add('c3'); RBL_PICK.src.add('c5')");
    w.press("Alt+Shift+ArrowRight"); await settle();
    assert.deepStrictEqual(w.edits().pop().content_ids, ["c3", "c5"], where);
    // the playlist's keys
    w.run("RBL_PICK.tgt.add('x2')");
    w.press("Alt+Shift+ArrowUp"); await settle();
    w.press("Alt+Shift+ArrowDown"); await settle();
    w.press("Alt+Shift+ArrowLeft"); await settle();
    assert.deepStrictEqual(w.edits().slice(-3).map((x) => x.op), ["reorder", "reorder", "remove"], where);
  }
});

test("real path: the keys keep working while a file plays, paused or not, and Space still plays / pauses once", async () => {
  const w = await realWorld();
  const add = async (c) => { w.run(`RBL_PICK.src.clear(); RBL_PICK.src.add('${c}')`); const n = w.edits().length; const e = w.press("Alt+Shift+ArrowRight"); await settle(); assert.ok(e.defaultPrevented); assert.strictEqual(w.edits().length, n + 1, "one add"); return w.edits().pop(); };
  w.focus("src", "c1");
  let e = w.press("Space");
  assert.ok(e.defaultPrevented && w.playing() && w.run("PLAYER.path") === "/m/c1.wav", "Space plays the row's file");
  assert.strictEqual(w.run("PLAYER.audio.paused"), false, "and it plays (the bar's Space handler did not toggle it back)");
  for (const where of ["src", "tgt", "box", "btn", "body"]) {
    w.focus(where, where === "src" ? "c1" : where === "tgt" ? "x1" : "src");
    assert.deepStrictEqual((await add("c4")).content_ids, ["c4"], "playing, focus " + where);
    w.run("RBL_PICK.tgt.clear(); RBL_PICK.tgt.add('x2')");
    const n = w.edits().length;
    w.press("Alt+Shift+ArrowUp"); await settle(); w.press("Alt+Shift+ArrowDown"); await settle(); w.press("Alt+Shift+ArrowLeft"); await settle();
    assert.deepStrictEqual(w.edits().slice(n).map((x) => x.op), ["reorder", "reorder", "remove"], "playing, focus " + where);
    assert.strictEqual(w.run("PLAYER.audio.paused"), false, "the file plays on");
  }
  // Space on a row pauses (once) and plays again
  w.focus("src", "c1");
  w.press("Space"); assert.strictEqual(w.run("PLAYER.audio.paused"), true, "paused");
  assert.strictEqual((await add("c2")).op, "add", "paused: the keys work");
  w.focus("src", "c1"); w.press("Space"); assert.strictEqual(w.run("PLAYER.audio.paused"), false, "plays again");
  // the page's focus on the body: the bar's Space handler plays / pauses, the keys of the playlist are not its
  w.focus("body"); w.press("Space"); assert.strictEqual(w.run("PLAYER.audio.paused"), true);
  assert.strictEqual((await add("c1")).op, "add");
});

test("real path: a playing row is not marked with the attribute the player's own buttons use (plSync would wipe its cells)", async () => {
  const w = await realWorld();
  w.run("RBL_PICK.src.add('c1')");
  w.focus("src", "c1"); w.press("Space"); await settle();
  const html = w.run("rblPRow('src', RBL_SLIST.rows.find(r => r.content_id === 'c1'), new Set())");
  assert.ok(html.includes("rbl-play") && html.includes('data-rbl-st="play"'), html);
  assert.ok(!/data-play=/.test(html), "player.js sets the inner HTML of every [data-play] element to a play icon");
  // the same on the live rows: the mark rblPlayMark sets
  const tr = { dataset: { path: "/m/c1.wav", no: "1" }, classList: { toggle() {} }, querySelector: () => null };
  w.doc.querySelectorAll = (sel) => (sel.startsWith(".rbl-rows") ? [tr] : []);
  w.run("plSync")();
  assert.strictEqual(tr.dataset.rblSt, "play"); assert.strictEqual(tr.dataset.play, undefined);
});

test("real path: after an add (button, key, drop) and a remove the lists and the tree stay scrolled where they were; the new rows are brought into view only when they are out of it", async () => {
  const more = { x4: track(4, "c2", "x4") };
  for (const how of ["button", "key", "drop", "remove"]) {
    const w = await realWorld();
    w.state.answer = (body) => ({ nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"],
      list: { id: "p1", ver: "lv2", rows: body.op === "add" ? [...TGT().rows, more.x4] : TGT().rows.slice(0, 1) }, added: 1 });
    const { box, scrolled } = w.doc;
    w.ctx.__t = TGT(); w.run("RBL_LIST = __t");
    w.focus("body");
    box("#rbl-b-src").scrollTop = 420; box("#rbl-b-tgt").scrollTop = 150; box(".rbl-treebox").scrollTop = 30;
    w.run("RBL_PICK.src.clear(); RBL_PICK.src.add('c2'); RBL_PICK.tgt.clear(); RBL_PICK.tgt.add('x3'); RBL_CUR.src = 'c2'");
    if (how === "button") w.run("rblAddSel()");
    else if (how === "key") w.press("Alt+Shift+ArrowRight");
    else if (how === "drop") w.run("rblDropTracks(['c2'], 'src')");
    else w.press("Alt+Shift+ArrowLeft");
    await settle();
    assert.ok(w.edits().length, how + ": an edit was sent");
    assert.deepStrictEqual([box("#rbl-b-src").scrollTop, box("#rbl-b-tgt").scrollTop, box(".rbl-treebox").scrollTop], [420, 150, 30], how + ": nobody jumped to the top");
    assert.ok(w.run("RBL_PICK.src.has('c2')") || how === "remove", how + ": the source selection stays");
    assert.strictEqual(w.run("RBL_CUR.src"), "c2", how + ": and its cursor");
    if (how === "remove") assert.deepStrictEqual(scrolled, [], "a remove scrolls nothing");
    else assert.deepStrictEqual(scrolled, [{ key: "x4", block: "nearest" }], how + ": the new row, the least that shows it");
  }
});

/* ---------- where the keyboard is after an edit ---------- */
/** a world with a document that keeps the focus: the rows of both panes can take it, a repainted pane or a redrawn page drops it.
 *  `list` is the playlist as rekordbox holds it: a remove and an add change it, and the answer carries it */
function focusWorld(n = 12) {
  const scrolled = [], doc = { body: { tagName: "BODY", closest: () => null }, documentElement: {} };
  doc.activeElement = doc.body;
  let w = null;
  const shown = (pane) => w.run(`rblShownKeys('${pane}')`);
  const rowEl = (pane, key) => ({ tagName: "TR", dataset: { pane, key }, isConnected: true, getAttribute: () => null,
    focus() { doc.activeElement = this; }, scrollIntoView() { scrolled.push(key); },
    closest: (sel) => sel === "[data-rbl-pane]" ? { dataset: { rblPane: pane } } : sel === "tr[data-key]" ? { dataset: { pane, key } } : sel === ".rbl-rows" ? { dataset: { pane }, querySelectorAll: () => [] } : null });
  const drop = (pane) => { const a = doc.activeElement; if (a.dataset && (!pane || a.dataset.pane === pane)) doc.activeElement = doc.body; };
  const boxes = {};
  const box = (id) => {
    const pane = id.slice(-3), rows = /^rbl-b-/.test(id);
    return boxes[id] || (boxes[id] = { scrollTop: 0, classList: { toggle() {} }, querySelectorAll: () => [], focus() {}, set innerHTML(v) { if (rows) drop(pane); }, get innerHTML() { return ""; } });
  };
  doc.querySelector = (sel) => { const m = /^#rbl-b-(src|tgt) tr\[data-key="(.*)"\]$/.exec(sel); return m && shown(m[1]).includes(m[2]) ? rowEl(m[1], m[2]) : null; };
  doc.getElementById = (id) => /^rbl-[bct]-(src|tgt)$/.test(id) ? box(id) : null;
  w = world({ document: doc, CSS: { escape: (x) => x }, render: () => { doc.activeElement = doc.body; }, $: () => null });
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  const tgt = { id: "p1", ver: "lv1", rows: ids.map((i) => track(i, "c" + i, "x" + i)) };
  const src = { id: "*all", ver: "", rows: ids.concat([n + 1, n + 2, n + 3]).map((i) => track(i, "c" + i)) };
  w.set({ tgt, src });
  let list = clone(tgt.rows);
  w.state.answer = (body) => {
    if (body.op === "remove") list = list.filter((r) => !body.sids.includes(r.sid));
    if (body.op === "add") list = list.concat(body.content_ids.map((c) => track(0, c, "y" + c)));
    return { nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"], list: { id: "p1", ver: "lv2", rows: list }, added: (body.content_ids || []).length };
  };
  w.doc = doc; w.scrolled = scrolled;
  w.on = () => doc.activeElement.dataset ? doc.activeElement.dataset.pane + ":" + doc.activeElement.dataset.key : "";
  w.go = (pane, key) => { clickRow(w, pane, key); doc.querySelector(`#rbl-b-${pane} tr[data-key="${key}"]`).focus(); };
  /** a key pressed where the focus is, as the page's listeners and the row's own get it */
  w.key = (name) => {
    const at = doc.activeElement;
    const e = { key: name, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, repeat: false, isComposing: false, target: at, currentTarget: at, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    if (name === "Delete") { if (at.dataset) w.run("rblRowKey")(e, at.dataset.pane); } else w.run("rblNavKey")(e);
  };
  return w;
}

test("after Delete the keyboard is on the row now at that place, unselected: a second Delete does nothing, ↓ then Delete takes the row it stands on", async () => {
  const w = focusWorld();
  w.go("tgt", "x5");
  w.key("Delete"); await settle();
  assert.deepStrictEqual(w.edits().map((e) => e.sids.join()), ["x5"]);
  assert.strictEqual(w.on(), "tgt:x6", "the old sixth row");
  assert.strictEqual(picked(w, "tgt"), "", "and it is not selected");
  w.key("Delete"); await settle();
  assert.strictEqual(w.edits().length, 1, "a second Delete does nothing");
  w.key("ArrowDown");
  assert.strictEqual(w.on(), "tgt:x7");
  w.key("Delete"); await settle();
  assert.deepStrictEqual(w.edits().map((e) => e.sids.join()), ["x5", "x7"]);
  assert.strictEqual(w.on(), "tgt:x8");
});

test("the last row removed: the keyboard goes to the new last row; a button of the pane that lost its rows gives the focus back to a row", async () => {
  const w = focusWorld(4);
  w.go("tgt", "x4");
  const button = { tagName: "BUTTON", isConnected: true, closest: (sel) => sel === "[data-rbl-pane]" ? { dataset: { rblPane: "tgt" } } : null };
  w.doc.activeElement = button;   // Remove pressed with the mouse
  await w.run("rblRemoveSel()"); await settle();
  assert.strictEqual(w.on(), "tgt:x3");
  assert.strictEqual(picked(w, "tgt"), "");
});

test("the header's Undo: the track comes back, the keyboard is on the list last used and nothing gets selected", async () => {
  const w = focusWorld();
  // rekordbox after the undo of an add: the track that was added (x3) is gone from the playlist
  const api = w.ctx.api, back = clone(w.run("RBL_LIST.rows")).filter((r) => r.sid !== "x3");
  w.ctx.api = async (url, body) => body && body.op === "list" ? { id: "p1", ver: "lv3", rows: back } : api(url, body);
  w.run("RBL.last_undo = { key: 'rb:lib', at: 7, kind: 'rb_pl_add', vars: { n: 1, name: 'Peak time' } }");
  w.go("tgt", "x3");
  await w.run("rblUndo()"); await settle();
  assert.deepStrictEqual(clone(w.state.undone), [[{ key: "rb:lib", at: 7 }]]);
  assert.strictEqual(w.on(), "tgt:x4", "the row now at its place");
  assert.strictEqual(picked(w, "tgt"), "");
});

test("up and down keep the focus and the selection on the moved track and keep its row in view", async () => {
  const w = focusWorld();
  let list = null;
  w.state.answer = (body) => {
    list = body.order.map((sid) => track(0, "c" + sid.slice(1), sid));
    return { nodes: clone(NODES), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"], list: { id: "p1", ver: "lv2", rows: list } };
  };
  w.go("tgt", "x5");
  await w.run("rblNudgeSel(-1)"); await settle();
  assert.deepStrictEqual(list.slice(3, 5).map((r) => r.sid), ["x5", "x4"]);
  assert.strictEqual(w.on(), "tgt:x5");
  assert.strictEqual(picked(w, "tgt"), "x5");
  assert.strictEqual(w.scrolled[w.scrolled.length - 1], "x5");
});

test("an add with \"Not in this playlist\" on: the added track leaves the source, the keyboard goes to the next one, nothing is selected by it", async () => {
  const w = focusWorld();
  w.run("RBL_SHOW.set(['notin'])");
  assert.deepStrictEqual(clone(w.run("rblShownKeys('src')")), ["c13", "c14", "c15"]);
  w.go("src", "c14");
  await w.run("rblAddSel()"); await settle();
  assert.deepStrictEqual(w.edits()[0].content_ids, ["c14"]);
  assert.deepStrictEqual(clone(w.run("rblShownKeys('src')")), ["c13", "c15"]);
  assert.strictEqual(w.on(), "src:c15");
  assert.strictEqual(picked(w, "src"), "");
});

test("Add, Remove, Up, Down and a drag take only the selected rows on screen, in their order; a hidden one stays selected", async () => {
  const w = focusWorld(3);
  const titles = { x1: "Low tide", x2: "Night", x3: "Static" };
  w.ctx.__t = titles;
  w.run("RBL_LIST.rows.forEach(r => r.title = __t[r.sid]); RBL_PICK.tgt = RBL_PICK.tgt; ['x3', 'x2', 'x1'].forEach(k => RBL_PICK.tgt.add(k))");
  w.run("RBL_Q.tgt = 'low'");
  assert.ok(/ 1 selected$/.test(w.run("rblPaneCount('tgt')")), w.run("rblPaneCount('tgt')"));
  assert.deepStrictEqual(clone(w.run("rblPicked('tgt')")), ["x1"]);
  await w.run("rblRemoveSel()"); await settle();
  assert.deepStrictEqual(w.edits()[0].sids, ["x1"], "Remove takes 1");
  w.run("RBL_Q.tgt = ''");
  assert.deepStrictEqual(clone(w.run("rblPicked('tgt')")), ["x2", "x3"], "the hidden rows are still selected, in the list's order");
  w.run("RBL_Q.tgt = 'nothing like it'");
  assert.ok(!/selected/.test(w.run("rblPaneCount('tgt')")), w.run("rblPaneCount('tgt')"));
  const tools = w.run("rblTools()");
  for (const fn of ["rblRemoveSel()", "rblNudgeSel(-1)", "rblNudgeSel(1)"]) assert.ok(new RegExp(`<button[^>]*disabled[^>]*onclick="${fn.replace(/[()]/g, "\\$&")}"|<button[^>]*onclick="${fn.replace(/[()]/g, "\\$&")}"[^>]*disabled`).test(tools), fn + " off: " + tools);
  await w.run("rblRemoveSel()"); await w.run("rblNudgeSel(1)"); await settle();
  assert.strictEqual(w.edits().length, 1);
});

test("a new playlist becomes the one being changed and its name is open: an add then lands in it; a new folder only opens for its name", async () => {
  const w = focusWorld(3);
  const made = (folder) => ({ id: folder ? "f9" : "n9", parent: "root", seq: 9, kind: folder ? "folder" : "playlist", name: "New", special: false, n: 0 });
  let nodes = clone(NODES);
  const add = w.state.answer;
  w.state.answer = (body) => {
    if (body.op !== "create") return { ...add(body), nodes };
    nodes = nodes.concat(made(body.folder));
    return { nodes, ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"] };
  };
  await w.run("rblCreate(false)"); await settle();
  assert.strictEqual(w.run("RBL_SEL"), "n9");
  assert.strictEqual(w.run("RBL_REN"), "n9");
  assert.strictEqual(w.run("rblTargetId()"), "n9");
  w.run("RBL_PICK.src.add('c2')");
  await w.run("rblAddSel()"); await settle();
  assert.strictEqual(w.edits()[1].id, "n9", "the tracks land in the new one");
  await w.run("rblCreate(true)"); await settle();
  assert.strictEqual(w.run("RBL_SEL"), "n9", "a folder is not chosen");
  assert.strictEqual(w.run("RBL_REN"), "f9");
});

test("another playlist or another source starts with an empty search; what the Show menu narrows stays", async () => {
  const w = focusWorld(3);
  w.run("RBL_Q.src = 'abc'; RBL_Q.tgt = 'def'; RBL_SHOW.set(['nocue'])");
  await w.run("rblPick('p2')");
  assert.deepStrictEqual(clone(w.run("[RBL_Q.src, RBL_Q.tgt]")), ["abc", ""]);
  w.run("rblSetSrc('p1')"); await settle();
  assert.strictEqual(w.run("RBL_Q.src"), "");
  assert.deepStrictEqual(clone(w.run("RBL_SHOW.ids()")), ["nocue"]);
});

/* ---------- columns, sorting, search by BPM and key, the limit ---------- */
/** a source of rows made from [title, bpm, key] */
const srcOf = (list) => ({ id: "*all", ver: "", rows: list.map(([title, bpm, key], i) => ({ ...track(i + 1, "s" + i), title, artist: "A", bpm, key, key_show: key })) });
const titles = (w, pane) => clone(w.run(`rblShown('${pane}').rows.map(r => r.title)`));
const search = (w, q) => { w.run("rblSearch")("src", q); return titles(w, "src"); };
const bodyOf = (w, pane) => w.run(`rblPaneBody('${pane}')`);

test("the search takes a BPM (whole: rounded; with decimals: to those places) and a key in any notation, besides the text", () => {
  const w = world().set({ src: srcOf([["low", 127.6, "8A"], ["high", 128.4, "Am"], ["Room 128", 90, "9A"], ["half", 122.5, "8B"], ["near", 122.46, "A#m"], ["none", 0, ""], ["am I", 100, "3B"]]) });
  assert.deepStrictEqual(search(w, "128"), ["low", "high", "Room 128"]);
  assert.deepStrictEqual(search(w, "122,5"), ["half", "near"], "122.46 is 122.5 to one place");
  assert.deepStrictEqual(search(w, "122.5"), ["half", "near"]);
  assert.deepStrictEqual(search(w, "122.46"), ["near"]);
  assert.deepStrictEqual(search(w, "8a"), ["low", "high"]);
  assert.deepStrictEqual(search(w, "Am"), ["low", "high", "am I"], "the same tracks as 8A, and the titles with the letters");
  assert.deepStrictEqual(search(w, "a"), ["low", "high", "Room 128", "half", "near", "none", "am I"], "one letter is text only (the artist)");
  assert.deepStrictEqual(search(w, "9"), [], "one digit is no BPM");
});

test("a column header sorts its pane: BPM and key with none last, # goes back; the order is the screen's, the queue's and the selection's", () => {
  const queued = [];
  const w = world({ PLAYER: { path: "", queue: null }, plSetQueue: (q) => { queued.push(q.paths.join()); w.ctx.PLAYER.queue = q; } })
    .set({ src: srcOf([["d", 130, "9A"], ["b", 0, ""], ["c", 120, "8B"], ["a", 125, "Am"]]) });
  const order = () => titles(w, "src").join("");
  assert.strictEqual(order(), "dbca");
  w.run("RBL_SORT.src.click('bpm')");
  assert.strictEqual(order(), "cadb", "rising, the track without a BPM last");
  w.run("RBL_SORT.src.click('bpm')");
  assert.strictEqual(order(), "dacb");
  w.run("RBL_SORT.src.click('key')");
  assert.strictEqual(order(), "acdb", "8A before 8B before 9A, none last");
  w.run("RBL_SORT.src.click('title')");
  assert.strictEqual(order(), "abcd");
  w.run("RBL_SLIST.rows.forEach(r => r.file = { path: '/m/' + r.title, disp: r.title }); rblSetQueue('src')");
  assert.strictEqual(queued[0], "/m/a,/m/b,/m/c,/m/d");
  w.run("['s0', 's1'].forEach(k => RBL_PICK.src.add(k))");
  assert.deepStrictEqual(clone(w.run("rblPicked('src')")), ["s1", "s0"], "b then d, as on screen");
  w.run("RBL_SORT.src.click('title')");
  assert.strictEqual(queued[queued.length - 1], "/m/d,/m/c,/m/b,/m/a", "the queue handed over follows the new order");
  w.run("rblSortBase('src')");
  assert.strictEqual(order(), "dbca");
  const head = bodyOf(w, "src");
  assert.ok(/<th scope="col" class="rbl-no"><button type="button" class="sort-b" id="sort-rblib-src-no" title="Playlist order"/.test(head), head.slice(0, 400));
  for (const col of ["title", "bpm", "key"]) assert.ok(head.includes(`id="sort-rblib-src-${col}"`), col);
  assert.ok(!head.includes("sort-rblib-src-artist"), "no artist column in a pane");
});

test("while the playlist is sorted its order can't be changed: Up, Down and a drop between rows are off and say why; adding goes to the end", async () => {
  const w = world();
  w.run("RBL_PICK.tgt.add('x2'); RBL_PICK.src.add('c4'); RBL_SORT.tgt.click('title')");
  const tools = w.run("rblTools()");
  for (const fn of ["rblNudgeSel(-1)", "rblNudgeSel(1)"]) assert.ok(tools.includes(`onclick="${fn}" disabled title="The list is sorted. Click # to go back to the playlist order and move tracks."`), tools);
  await w.run("rblNudgeSel(-1)"); await w.run("rblDropTracks(['x3'], 'tgt', 0)"); await settle();
  assert.deepStrictEqual(w.edits(), []);
  const box = { dataset: { pane: "tgt" }, classList: { add() {}, remove() {} }, querySelectorAll: () => { throw new Error("no place between rows is read"); }, getBoundingClientRect: () => ({ top: 0, height: 100 }) };
  const ev = () => ({ currentTarget: box, clientY: 1, prevented: false, preventDefault() { this.prevented = true; }, dataTransfer: {} });
  w.run("RBL_DRAG = { kind: 'tracks', pane: 'tgt', keys: ['x3'], n: 1 }");
  let e = ev(); w.run("rblDragOver")(e);
  assert.strictEqual(e.prevented, false, "its own tracks are no drop");
  w.run("RBL_DRAG = { kind: 'tracks', pane: 'src', keys: ['c4'], n: 1 }");
  e = ev(); w.run("rblDragOver")(e);
  assert.strictEqual(e.prevented, true, "tracks of the source are dropped on the list");
  w.run("rblDragDrop")(ev()); await settle();
  assert.deepStrictEqual(w.edits(), [{ op: "add", id: "p1", ver: "lv1", content_ids: ["c4"] }], "no place: the end");
  w.run("rblSortBase('tgt')");
  w.run("RBL_PICK.tgt.add('x2')");
  assert.ok(!/rbl-nomove/.test(w.run("rblTools()")));
});

test("5000 tracks: the line above says the first 1000, no line under the list; sorted by BPM the slowest 1000 are shown", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ["t" + i, 200 - (i % 100) / 2 - i / 100000, "8A"]);
  const w = world().set({ src: srcOf(rows) });
  assert.ok(/first <b>1,000<\/b> of 5,000 tracks/.test(w.run("rblPaneCount('src')")), w.run("rblPaneCount('src')"));
  assert.strictEqual(w.run("rblShown('src').rows.length"), 1000);
  assert.ok(!/rbl-foot/.test(bodyOf(w, "src")));
  w.run("RBL_SORT.src.click('bpm')");
  const shown = clone(w.run("rblShown('src').rows.map(r => r.bpm)"));
  const all = rows.map((r) => r[1]).sort((a, b) => a - b);
  assert.deepStrictEqual(shown, all.slice(0, 1000));
});

test("a track whose file is gone has the amber mark after its title, the artist under it; a track that is only not in the collection has none", () => {
  const w = world().set({ tgt: { id: "p1", ver: "v", rows: [{ ...track(1, "c1", "x1"), exists: false }, track(2, "c2", "x2")] } });
  w.ctx.tag = (text, kind, ico) => `<span class="tag tag-${kind}" data-ico="${ico}">${text}</span>`;
  const [, gone, there] = bodyOf(w, "tgt").split("<tr ");
  assert.ok(gone.includes('<span class="rbl-ti" title="Title c1">Title c1</span><span class="tag tag-warn" data-ico="alert">File missing</span></span><span class="rbl-ar" title="Artist">Artist</span>'), gone);
  assert.ok(!/tag-warn/.test(there) && /rbl-ar/.test(there), there);
  w.run("I18N.init('pl')");
  assert.ok(bodyOf(w, "tgt").includes(">Brak pliku</span>"));
});

test("an intelligent playlist is no source: the picker leaves it out and a chosen one falls back to the collection", async () => {
  const w = world();
  const pane = w.run("rblPaneHtml('src')");
  assert.ok(pane.includes('<option value="p1"') && !pane.includes('<option value="s1"'), pane);
  assert.ok(pane.includes('placeholder="Title, artist, BPM or key"'));
  assert.ok(w.run("rblTree(RBL.nodes)").includes("Fast"), "the tree keeps it");
  w.run("RBL_SRC = 's1'");
  await w.run("rblRead()"); await settle();
  assert.strictEqual(w.run("RBL_SRC"), "*all");
});

/* ---------- the tree by keyboard ---------- */
/** a world whose document holds the tree as the page draws it: its items are read from the markup, again after every redraw */
function treeWorld() {
  const doc = { body: { tagName: "BODY", closest: () => null }, documentElement: {} };
  doc.activeElement = doc.body;
  let w = null, items = null;
  const build = () => {
    const html = w.run("rblAllEntry() + rblTree(RBL.nodes)");
    return [...html.matchAll(/data-node="([^"]*)"[\s\S]*?<button class="rbl-node[^"]*"([^>]*)>(?:<[^s][^>]*>)*<span class="rbl-nm">([^<]*)<\/span>/g)].map(([, id, attrs, name]) => {
      const at = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      const el = { tagName: "BUTTON", isConnected: true, tabIndex: +at.tabindex, attrs: at, classList: { contains: () => false },
        getAttribute: (n) => (n in at ? at[n] : null), querySelector: () => ({ textContent: name }), focus() { doc.activeElement = this; w.run("rblTreeIn")({ target: this }); },
        closest: (sel) => (sel === ".rbl-row" ? row : sel === ".rbl-treebox" ? {} : null) };
      const more = { tagName: "BUTTON", classList: { contains: (c) => c === "rbl-more" }, getAttribute: () => null, closest: (sel) => (sel === ".rbl-row" ? row : sel === ".rbl-treebox" ? {} : null), focus() { doc.activeElement = this; w.run("rblTreeIn")({ target: this }); } };
      const row = { dataset: { node: id }, querySelector: (s) => (s === ".rbl-more" ? (id === "*all" ? null : more) : el) };
      el.more = more;
      return el;
    });
  };
  const list = () => items || (items = build());
  doc.querySelectorAll = (sel) => (sel === '.rbl-treebox [role="treeitem"]' ? list() : []);
  doc.querySelector = () => null;
  doc.getElementById = () => null;
  w = world({ document: doc, CSS: { escape: (x) => x }, $: () => null, render: () => { items = null; doc.activeElement = doc.body; } });
  w.doc = doc; w.items = list;
  w.ids = () => list().map((x) => x.closest(".rbl-row").dataset.node);
  w.at = () => { const a = doc.activeElement; return a.closest && a.closest(".rbl-row") ? a.closest(".rbl-row").dataset.node : ""; };
  w.tab = () => list().filter((x) => x.tabIndex === 0).map((x) => x.closest(".rbl-row").dataset.node);
  w.press = (key, o = {}) => {
    const e = { key, shiftKey: !!o.shift, altKey: false, ctrlKey: false, metaKey: false, isComposing: false, target: doc.activeElement, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    w.run("rblTreeKey")(e);
    return e;
  };
  return w;
}

test("the tree is one Tab stop with the roles of a tree: the chosen node, later the last focused one", () => {
  const w = treeWorld();
  assert.deepStrictEqual(w.ids(), ["*all", "f1", "f2", "p3", "p1", "p2", "s1", "sp"]);
  assert.deepStrictEqual(w.tab(), ["p1"]);
  assert.deepStrictEqual(w.items().map((x) => x.getAttribute("aria-level")).join(), "1,1,2,3,2,1,1,1");
  assert.deepStrictEqual(w.items().filter((x) => x.getAttribute("aria-selected") === "true").map((x) => x.closest(".rbl-row").dataset.node), ["p1"]);
  assert.strictEqual(w.items()[1].getAttribute("aria-expanded"), "true");
  assert.strictEqual(w.items()[4].getAttribute("aria-expanded"), null, "a playlist folds nothing");
  const html = w.run("rblHtml()");
  assert.ok(/<div class="rbl-treebox" role="tree" aria-label="[^"]+" onkeydown="rblTreeKey\(event\)"/.test(html), html.slice(0, 600));
  assert.ok(/<ul class="rbl-ul" role="group">/.test(html));
  assert.ok(!/<button class="rbl-tog" type="button" (?!tabindex="-1")/.test(html) && !/rbl-more" type="button" (?!tabindex="-1")/.test(html), "fold and More are no Tab stops");
  assert.ok(/title="Sets \/ Warm up \/ Opening"/.test(html), "a cut name has its path in the title");
  w.run("RBL_SEL = ''; RBL_NODE = ''");
  assert.ok(/data-node="\*all"[\s\S]*?tabindex="0"/.test(w.run("rblAllEntry()")), "nothing chosen: the first");
});

test("arrows, Home, End and letters move without choosing; → and ← open, close and go in or out; Enter is the button's own", () => {
  const w = treeWorld();
  w.run("RBL_SHUT.add('f1'); RBL_SHUT.add('f2'); render()");
  w.items().find((x) => x.tabIndex === 0).focus();
  assert.strictEqual(w.at(), "*all", "the chosen one is inside a closed folder");
  let e = w.press("ArrowDown");
  assert.deepStrictEqual([w.at(), e.prevented, e.stopped], ["f1", true, true]);
  w.press("ArrowRight");
  assert.strictEqual(w.at(), "f1", "→ first opens");
  assert.ok(w.ids().includes("f2"));
  w.press("ArrowRight");
  assert.strictEqual(w.at(), "f2", "→ then goes to the first child");
  w.press("ArrowRight"); w.press("ArrowRight");
  assert.strictEqual(w.at(), "p3");
  assert.deepStrictEqual(w.calls, [], "nothing was read: the arrows choose nothing");
  e = w.press("Enter");
  assert.deepStrictEqual([e.prevented, e.stopped], [false, true], "the button presses itself, nobody else hears the key");
  w.press("ArrowLeft");
  assert.strictEqual(w.at(), "f2", "← on a playlist: its folder");
  w.press("ArrowLeft");
  assert.ok(w.at() === "f2" && !w.ids().includes("p3"), "← closes an open folder");
  w.press("ArrowLeft");
  assert.strictEqual(w.at(), "f1", "← on a closed folder: its parent");
  w.press("End"); assert.strictEqual(w.at(), "sp");
  w.press("Home"); assert.strictEqual(w.at(), "*all");
  w.press("c"); assert.strictEqual(w.at(), "p2", "Closers");
  w.press("f"); assert.strictEqual(w.at(), "s1", "Fast");
  e = w.press("ArrowDown", { shift: true });
  assert.ok(!e.stopped && w.at() === "s1", "a key with Shift is not the tree's");
  assert.deepStrictEqual(w.tab(), ["s1"]);
});

test("F2 renames and the menu key opens More; after a redraw the keyboard is on the same node, after a delete on the one at its place", async () => {
  const w = treeWorld();
  w.items().find((x) => x.tabIndex === 0).focus();
  w.press("ContextMenu");
  assert.strictEqual(w.menus.length, 1);
  const more = w.doc.activeElement.more;
  more.focus();   // what closing the menu does: the focus back on the button it hung from
  assert.strictEqual(w.at(), "p1");
  assert.strictEqual(w.doc.activeElement.getAttribute("role"), "treeitem", "and on to the node");
  w.press("F10", { shift: true });
  assert.strictEqual(w.menus.length, 2);
  w.items().find((x) => x.tabIndex === 0).focus();
  w.press("F2");
  assert.strictEqual(w.run("RBL_REN"), "p1");
  w.run("RBL_REN = null; render()");
  // deleted: the node now at its place
  const left = NODES.filter((n) => n.id !== "p1");
  w.state.answer = () => ({ nodes: clone(left), ver: "tv2", missing: [], tags: [], collection: { n: 6, orphans: 2 }, edit: { on: true, cloud: false, schema: true }, undo: ["u1"] });
  w.items().find((x) => x.closest(".rbl-row").dataset.node === "p1").focus();
  await w.run("rblDelete('p1')"); await settle();
  assert.strictEqual(w.at(), "p2", "the next node is at its place");
});

(async () => {
  for (const [name, fn] of TESTS) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
