/* Offline checks of the keyboard shortcuts' stored form, Mod = Cmd on a Mac and Ctrl on Windows:
 * reading and writing keys, matching keydowns, recording, showing, the editor's model and its
 * warnings for other systems (web/shortcuts.js), and the one-time rewrite of sets saved before Mod
 * (src/shortcuts.ts, core.migrateKeyPrefs).
 *
 *   npm run test:shortcuts
 *
 * Every system is injected: the page's code runs in a sandbox per system with that system's
 * navigator (and the real i18n with both languages), the server's gets the platform as an argument.
 * The preferences are a fresh database in a temp folder; nothing of yours is read. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const ks = require("../dist/shortcuts");
const core = require("../dist/core");
const { DEFAULT_TEMPLATE } = require("../dist/cuesuggest");

const ROOT = path.resolve(__dirname, "..");
let failed = 0, passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}
/** a test that awaits: run in order after the synchronous ones */
const LATER = []; function testAsync(name, fn) { LATER.push([name, fn]); }
const OSES = ["darwin", "win32"];

// ---------------- the page (web/shortcuts.js) in a sandbox per system ----------------
const NAV = { darwin: { platform: "MacIntel" }, win32: { platform: "Win32" } };
const PAGE_FILES = ["web/i18n.js", "web/lang/en/app.js", "web/lang/en/shortcuts.js", "web/lang/pl/app.js", "web/lang/pl/shortcuts.js", "web/shortcuts.js"];
const SOURCES = PAGE_FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]);
/** a fresh page on a system, with these saved keys (PREFS.keys; undefined = none) */
function page(plat, keys, lang = "en") {
  const sent = [];
  const ctx = vm.createContext({
    console,
    navigator: NAV[plat],
    PREFS: keys === undefined ? {} : { keys: JSON.parse(JSON.stringify(keys)) },
    APP: { sc: true },
    fetch: (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return Promise.resolve({}); },
    esc: (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    icon: () => "",
  });
  ctx.setPref = (k, v) => { ctx.PREFS[k] = v; };
  ctx.toastHide = (el) => el.classList.remove("show");   // app.js's toast, as far as Discover closes it
  // app.js's switch, as it reads: the app has SoundCloud and the view does not turn it off (the shell's own cases: scripts/test-shell-scope.js)
  ctx.scOn = vm.runInContext("(() => !!APP.sc && !(typeof DATA !== 'undefined' && DATA && DATA.settings && DATA.settings.sc_enabled === false))", ctx);
  for (const [f, src] of SOURCES) vm.runInContext(src, ctx, { filename: f });
  // values from the sandbox come from another realm: copied, so deepStrictEqual compares them as plain data
  const run = (code) => clone(vm.runInContext(code, ctx));
  run(`I18N.init(${JSON.stringify(lang)})`);
  const call = (fn, ...args) => run(`${fn}(...${JSON.stringify(args)})`);
  return { ctx, run, call, sent, keys: () => clone(ctx.PREFS.keys) };
}
const clone = (v) => v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v;
/** a keydown: 'Ctrl+Shift+KeyK' → { code, ctrlKey, shiftKey, … } */
const key = (combo) => {
  const p = combo.split("+"), code = p.pop();
  return { code, ctrlKey: p.includes("Ctrl"), altKey: p.includes("Alt"), shiftKey: p.includes("Shift"), metaKey: p.includes("Meta") };
};
const ev = (pg, fn, combo, ...more) => pg.run(`${fn}(${JSON.stringify(key(combo))}${more.map((m) => ", " + JSON.stringify(m)).join("")})`);
/** the physical primary modifier of a system, for the expectations */
const PRIM = { darwin: "Meta", win32: "Ctrl" };
/** keys pressed with the primary modifier: what the layout makes of them, their place, whether that is the undo key */
const UNDO_KEYS = [["z", "KeyZ", true, "QWERTY Z"], ["Z", "KeyZ", true, "QWERTY Z, Caps Lock on"], ["y", "KeyY", false, "QWERTY Y"],
  ["z", "KeyY", true, "QWERTZ Z"], ["y", "KeyZ", false, "QWERTZ Y"], ["z", "KeyW", true, "AZERTY Z"], ["w", "KeyZ", false, "AZERTY W"],
  [";", "KeyZ", false, "Dvorak ;"], ["\u044f", "KeyZ", true, "a Cyrillic layout's key in Z's place"], ["z", "Shift+KeyY", false, "redo on QWERTZ"]];

test("the page knows its system from the navigator (and reads an unknown one as Windows)", () => {
  const pg = page("win32");
  const of = (nav) => pg.run(`kbPlatformOf(${JSON.stringify(nav)})`);
  assert.strictEqual(of({ platform: "MacIntel" }), "darwin");
  assert.strictEqual(of({ platform: "Win32" }), "win32");
  assert.strictEqual(of({ platform: "Linux x86_64" }), "win32");
  assert.strictEqual(of({ userAgentData: { platform: "macOS" }, platform: "" }), "darwin");
  assert.strictEqual(of({ userAgentData: { platform: "Windows" } }), "win32");
  assert.strictEqual(of({ userAgentData: { platform: "" }, platform: "MacIntel" }), "darwin");
  assert.strictEqual(of({}), "win32");
  assert.strictEqual(of(null), "win32");
  for (const p of OSES) assert.strictEqual(page(p).run("KB_PLAT"), p);
});

test("Mod is Cmd on a Mac and Ctrl elsewhere: a stored key as each system presses it (kbPhys)", () => {
  const pg = page("darwin");
  const phys = (c, p) => pg.call("kbPhys", c, p);
  assert.strictEqual(phys("Mod+KeyK", "darwin"), "Meta+KeyK");
  assert.strictEqual(phys("Mod+KeyK", "win32"), "Ctrl+KeyK");
  assert.strictEqual(phys("Mod+Shift+KeyK", "darwin"), "Shift+Meta+KeyK");
  assert.strictEqual(phys("Mod+Alt+Shift+ArrowLeft", "win32"), "Ctrl+Alt+Shift+ArrowLeft");
  // Ctrl and Meta are the physical keys on every system
  assert.strictEqual(phys("Ctrl+KeyK", "darwin"), "Ctrl+KeyK");
  assert.strictEqual(phys("Meta+KeyK", "win32"), "Meta+KeyK");
  // Mod and its physical key together are one key
  assert.strictEqual(phys("Mod+Ctrl+KeyK", "win32"), "Ctrl+KeyK");
  assert.strictEqual(phys("Mod+Ctrl+KeyK", "darwin"), "Ctrl+Meta+KeyK");
  // a delete modifier is modifiers only
  assert.strictEqual(phys("Mod+Alt", "darwin"), "Alt+Meta");
  assert.strictEqual(phys("Mod", "win32"), "Ctrl");
  assert.strictEqual(phys("Shift", "win32"), "Shift");
  // keys without modifiers, and a modifier this version doesn't know (it never matches a keydown)
  assert.strictEqual(phys("Space", "win32"), "Space");
  assert.strictEqual(phys("Hyper+KeyK", "darwin"), "Hyper+KeyK");
  assert.strictEqual(phys("", "darwin"), "");
});

test("a pressed key is stored with Mod for the system's primary modifier (kbNeutral, kbCanon)", () => {
  const pg = page("darwin");
  const neu = (c, p) => pg.call("kbNeutral", c, p), canon = (c, p) => pg.call("kbCanon", c, p);
  assert.strictEqual(neu("Meta+KeyK", "darwin"), "Mod+KeyK");
  assert.strictEqual(neu("Ctrl+KeyK", "darwin"), "Ctrl+KeyK");   // Control on a Mac stays itself
  assert.strictEqual(neu("Ctrl+KeyK", "win32"), "Mod+KeyK");
  assert.strictEqual(neu("Meta+KeyK", "win32"), "Meta+KeyK");    // the Windows key stays itself
  assert.strictEqual(neu("Ctrl+Alt+Shift+Meta+KeyL", "darwin"), "Mod+Ctrl+Alt+Shift+KeyL");
  assert.strictEqual(neu("Ctrl+Alt+Shift+Meta+KeyL", "win32"), "Mod+Alt+Shift+Meta+KeyL");
  assert.strictEqual(neu("Alt+Meta", "darwin"), "Mod+Alt");
  // what another system stored, as this one would store it
  assert.strictEqual(canon("Ctrl+KeyK", "win32"), "Mod+KeyK");
  assert.strictEqual(canon("Ctrl+KeyK", "darwin"), "Ctrl+KeyK");
  assert.strictEqual(canon("Meta+KeyK", "darwin"), "Mod+KeyK");
  assert.strictEqual(canon("Meta+KeyK", "win32"), "Meta+KeyK");
  // round trip: stored → pressed → stored, on every system, for keys stored there
  for (const p of OSES)
    for (const c of ["Mod+KeyK", "Mod+Alt+Shift+ArrowLeft", "Alt+Digit1", "Shift+Slash", "Space", "Mod", "Mod+Alt", "Shift", "Hyper+KeyK",
      p === "darwin" ? "Ctrl+KeyK" : "Meta+KeyK", p === "darwin" ? "Mod+Ctrl+Shift+KeyK" : "Mod+Shift+Meta+KeyK"])
      assert.strictEqual(neu(pg.call("kbPhys", c, p), p), c, `${p}: ${c}`);
});

test("the server's rewrite and the page's recording agree on every system", () => {
  const pg = page("win32");
  const pressed = ["KeyK", "Ctrl+KeyK", "Meta+KeyK", "Ctrl+Meta+KeyK", "Ctrl+Alt+Shift+Meta+KeyL", "Alt+Shift+Digit1", "Shift+ArrowLeft",
    "Ctrl", "Meta", "Ctrl+Alt", "Alt+Shift+Meta", "Space", "Mod+KeyK"];
  for (const p of OSES) for (const c of pressed) assert.strictEqual(ks.neutralCombo(c, p), pg.call("kbNeutral", c, p), `${p}: ${c}`);
  for (const p of OSES) assert.strictEqual(ks.primaryMod(p), pg.call("kbPrim", p));
});

const MINE = { $v: 2, "cue.loop": "Mod+KeyL", "app.search": "Mod+Shift+KeyF", "hot.0": "Mod+Digit1", "mod.hotDel": "Alt", "dc.like": "Mod+KeyJ", "cue.memory": "Mod+KeyM", "mod.memDel": "Mod+Shift" };

test("one stored set matches Cmd on a Mac and Ctrl on Windows", () => {
  for (const p of OSES) {
    const pg = page(p, MINE), prim = PRIM[p], other = p === "darwin" ? "Ctrl" : "Meta";
    assert.strictEqual(ev(pg, "kbFind", `${prim}+KeyL`, "cue."), "cue.loop", p);
    assert.strictEqual(ev(pg, "kbFind", `${other}+KeyL`, "cue."), "", p);
    assert.strictEqual(ev(pg, "kbFind", "KeyL", "cue."), "", p);
    assert.strictEqual(ev(pg, "kbIs", `${prim}+Shift+KeyF`, "app.search"), true, p);
    assert.strictEqual(ev(pg, "kbIs", "Slash", "app.search"), false, p);
    assert.deepStrictEqual(ev(pg, "kbHot", `${prim}+Digit1`), { slot: 0, del: false }, p);
    assert.deepStrictEqual(ev(pg, "kbHot", `${prim}+Alt+Digit1`), { slot: 0, del: true }, p);
    assert.deepStrictEqual(ev(pg, "kbHot", "Alt+Digit2"), { slot: 1, del: false }, p);   // a default
    assert.strictEqual(ev(pg, "kbMem", `${prim}+KeyM`), "set", p);
    assert.strictEqual(ev(pg, "kbMem", `${prim}+Shift+KeyM`), "del", p);
    assert.strictEqual(ev(pg, "kbNote", "KeyA"), 0, p);
    // the SoundCloud page gets this computer's keydowns, as the server checks them
    const dc = pg.run("kbDiscoverCombos()");
    assert.ok(dc.includes(`${prim}+KeyJ`), dc.join(" "));
    assert.ok(dc.every((c) => /^[A-Za-z0-9+]{1,40}$/.test(c)), dc.join(" "));
  }
});

test("a set saved before Mod still matches on the computer that saved it", () => {
  const mac = page("darwin", { "cue.loop": "Meta+KeyL", "hot.0": "Ctrl+Digit1" });
  assert.strictEqual(ev(mac, "kbFind", "Meta+KeyL", "cue."), "cue.loop");
  assert.deepStrictEqual(ev(mac, "kbHot", "Ctrl+Digit1"), { slot: 0, del: false });
  const win = page("win32", { "cue.loop": "Ctrl+KeyL", "hot.0": "Meta+Digit1" });
  assert.strictEqual(ev(win, "kbFind", "Ctrl+KeyL", "cue."), "cue.loop");
  assert.deepStrictEqual(ev(win, "kbHot", "Meta+Digit1"), { slot: 0, del: false });
});

test("a Mac's Control key is Ctrl on Windows; the system's own keys stay the system's there", () => {
  const set = { $v: 2, "cue.loop": "Ctrl+KeyK", "cue.tap": "Ctrl+KeyC" };   // recorded on a Mac with Control
  const mac = page("darwin", set);
  assert.strictEqual(ev(mac, "kbFind", "Ctrl+KeyK", "cue."), "cue.loop");
  assert.strictEqual(ev(mac, "kbFind", "Meta+KeyK", "cue."), "");
  assert.strictEqual(ev(mac, "kbFind", "Ctrl+KeyC", "cue."), "cue.tap");   // Control+C is free on a Mac
  const pg = page("win32", set);
  assert.strictEqual(ev(pg, "kbFind", "Ctrl+KeyK", "cue."), "cue.loop");
  assert.strictEqual(ev(pg, "kbFind", "Ctrl+KeyC", "cue."), "");   // Ctrl+C copies there
  assert.strictEqual(pg.call("kbKey", "cue.tap"), "");
});

test("recording stores the primary modifier as Mod and the other one as itself", () => {
  const rec = (p, combo) => { const pg = page(p); return pg.run(`kbNeutral(kbCombo(${JSON.stringify(key(combo))}))`); };
  assert.strictEqual(rec("darwin", "Meta+KeyK"), "Mod+KeyK");
  assert.strictEqual(rec("darwin", "Ctrl+KeyK"), "Ctrl+KeyK");
  assert.strictEqual(rec("darwin", "Alt+Shift+Meta+KeyK"), "Mod+Alt+Shift+KeyK");
  assert.strictEqual(rec("win32", "Ctrl+KeyK"), "Mod+KeyK");
  assert.strictEqual(rec("win32", "Meta+KeyK"), "Meta+KeyK");
  assert.strictEqual(rec("win32", "Ctrl+Alt+KeyK"), "Mod+Alt+KeyK");
  for (const p of OSES) assert.strictEqual(page(p).run(`kbCombo(${JSON.stringify({ code: "ShiftLeft", shiftKey: true })})`), "", p);
});

test("the app's and the system's keys are refused with Mod on every system", () => {
  for (const p of OSES) {
    const pg = page(p), refuse = (id, c) => pg.run(`kbRefuse(KB_BY_ID[${JSON.stringify(id)}], ${JSON.stringify(c)})`);
    assert.strictEqual(refuse("cue.loop", "Mod+KeyQ"), "system", p);
    assert.strictEqual(refuse("cue.loop", "Mod+Shift+KeyC"), "system", p);
    assert.strictEqual(refuse("cue.loop", "Mod+KeyK"), "", p);
    assert.strictEqual(refuse("cue.loop", "Escape"), "none", p);
    assert.strictEqual(refuse("note.0", "Mod+KeyK"), "noteKey", p);
    assert.strictEqual(refuse("dc.next", "Shift+ArrowLeft"), "fixed.sc", p);
    assert.strictEqual(refuse("cue.loop", "Ctrl+KeyQ"), p === "darwin" ? "" : "system", p);   // Control+Q is free on a Mac
  }
});

test("setting a key saves the set with its format and keeps what this version doesn't know", () => {
  for (const p of OSES) {
    const pg = page(p, { $v: 2, "future.action": "Mod+KeyU", "cue.tap": "Alt+KeyY" });
    assert.deepStrictEqual(pg.call("kbSet", "cue.loop", "Mod+KeyL"), {}, p);
    assert.deepStrictEqual(pg.keys(), { $v: 2, "future.action": "Mod+KeyU", "cue.tap": "Alt+KeyY", "cue.loop": "Mod+KeyL" }, p);
    pg.call("kbReset", ["cue.loop", "cue.tap"]);
    assert.deepStrictEqual(pg.keys(), { $v: 2, "future.action": "Mod+KeyU" }, p);
  }
  // a set from before Mod that the start didn't rewrite: the next change rewrites it as the server would
  for (const [p, old] of [["darwin", { "cue.loop": "Meta+KeyL", "cue.metro": "Ctrl+KeyK", "mod.hotDel": "Meta" }],
    ["win32", { "cue.loop": "Ctrl+KeyL", "cue.metro": "Meta+KeyK", "mod.hotDel": "Ctrl+Alt" }]]) {
    const pg = page(p, old);
    pg.call("kbSet", "cue.tap", "Mod+KeyB");
    assert.deepStrictEqual(pg.keys(), Object.assign({}, ks.migrateKeys(old, p).keys, { "cue.tap": "Mod+KeyB" }), p);
    assert.strictEqual(pg.call("kbKey", "cue.loop"), PRIM[p] + "+KeyL", p);
  }
});

test("the same keys again change nothing, a key from another computer included", () => {
  const pg = page("win32", { $v: 2, "cue.loop": "Ctrl+KeyK" });   // a Mac's Control+K: Ctrl+K here
  assert.deepStrictEqual(pg.call("kbSet", "cue.loop", "Mod+KeyK"), {});
  assert.deepStrictEqual(pg.keys(), { $v: 2, "cue.loop": "Ctrl+KeyK" });   // the Mac keeps its Control+K
});

test("clashes are found by the keys this computer presses", () => {
  const pg = page("win32", { $v: 2, "cue.loop": "Ctrl+KeyK" });
  const r = pg.call("kbSet", "cue.tap", "Mod+KeyK", true);   // Ctrl+K here too
  assert.ok(r.ask && r.ask.other === "cue.loop", JSON.stringify(r));
  const mac = page("darwin", { $v: 2, "cue.loop": "Ctrl+KeyK" });
  assert.deepStrictEqual(mac.call("kbSet", "cue.tap", "Mod+KeyK", true), {});   // ⌘K is not Control+K
  // a delete modifier is checked with the keys it makes on this computer
  assert.deepStrictEqual(page("win32").call("kbSet", "mod.memDel", "Mod"), {});   // the memory cue on Alt+M: Ctrl+Alt+M
  const sys = page("win32", { $v: 2, "cue.memory": "KeyC" }).call("kbSet", "mod.memDel", "Mod");   // Ctrl+C: copy
  assert.strictEqual(sys.system && sys.system.id, "memDel", JSON.stringify(sys));
  assert.deepStrictEqual(page("darwin", { $v: 2, "cue.memory": "KeyC" }).call("kbSet", "mod.memDel", "Ctrl"), {});   // Control+C on a Mac
});

test("a key shows ⌘ on a Mac and Ctrl elsewhere, the Windows key by name", () => {
  const text = (p, c) => page(p).call("kbComboText", c);
  assert.strictEqual(text("darwin", "Mod+Shift+KeyK"), "Shift+⌘+K");
  assert.strictEqual(text("win32", "Mod+Shift+KeyK"), "Ctrl+Shift+K");
  assert.strictEqual(text("darwin", "Meta+KeyK"), "⌘+K");   // saved before Mod
  assert.strictEqual(text("win32", "Meta+KeyK"), "Win+K");
  assert.strictEqual(text("darwin", "Alt+KeyL"), "Option+L");
  assert.strictEqual(text("win32", "Alt+ArrowLeft"), "Alt+←");
  assert.strictEqual(text("darwin", "Ctrl+KeyK"), "Ctrl+K");
  assert.strictEqual(text("win32", "Ctrl+KeyK"), "Ctrl+K");
  assert.strictEqual(text("win32", "Space"), "Space");
  // another system's names, from here
  assert.strictEqual(page("darwin").call("kbComboText", "Mod+KeyK", "win32"), "Ctrl+K");
  // a delete modifier, and its chips in the editor
  assert.strictEqual(page("darwin", { $v: 2, "mod.hotDel": "Mod+Alt" }).call("kbText", "mod.hotDel"), "Option+⌘");
  assert.strictEqual(page("win32", { $v: 2, "mod.hotDel": "Mod+Alt" }).call("kbText", "mod.hotDel"), "Ctrl+Alt");
  const chips = (p) => { const pg = page(p); return pg.run("kbChips().map(m => m + '=' + kbModName(m))").join(" "); };
  assert.strictEqual(chips("darwin"), "Ctrl=Ctrl Alt=Option Shift=Shift Mod=⌘");
  assert.strictEqual(chips("win32"), "Mod=Ctrl Alt=Alt Shift=Shift Meta=Win");
  assert.strictEqual(page("darwin").run("kbModsText()"), "Ctrl, Option, Shift, and ⌘");
});

test("a delete modifier's chip toggles what it is on this computer", () => {
  const pg = page("win32", { $v: 2, "mod.hotDel": "Ctrl" });   // a Mac's Control: this computer's Ctrl chip is on
  assert.ok(pg.run("[...new Set(kbParse(kbCanon(kbGet('mod.hotDel'))).mods)]").includes("Mod"));
  pg.run("KBE = { wait: '', msg: '', note: '' }; kbRender = () => {}");   // the editor, without its dialog
  pg.call("kbToggleMod", "mod.hotDel", "Shift");
  assert.strictEqual(pg.keys()["mod.hotDel"], "Mod+Shift");   // changed here, so stored as this computer means it
});

test("the default keys work everywhere: no warnings on any system", () => {
  for (const p of OSES) {
    const pg = page(p);
    const warned = pg.run("KB_DEF.filter(d => kbWarnings(d.id).length).map(d => d.id + ': ' + kbWarnings(d.id).join(' '))");
    assert.deepStrictEqual(warned, [], p);
  }
});

test("a key another system keeps for itself gets a note naming the system", () => {
  const warn = (p, keys, id, lang) => page(p, Object.assign({ $v: 2 }, keys), lang).call("kbWarnings", id);
  for (const p of OSES) {
    assert.deepStrictEqual(warn(p, { "cue.loop": "Alt+F4" }, "cue.loop"), ["Windows: Alt+F4 closes the window."], p);
    assert.deepStrictEqual(warn(p, { "cue.loop": "Mod+Shift+Digit3" }, "cue.loop"), ["macOS: Shift+⌘+3 takes a screenshot."], p);
    assert.deepStrictEqual(warn(p, { "cue.loop": "Meta+KeyD" }, "cue.loop"), ["Windows: Win+D is a Windows shortcut."], p);
    assert.deepStrictEqual(warn(p, { "cue.loop": "Ctrl+ArrowUp" }, "cue.loop"), ["macOS: Ctrl+↑ opens Mission Control."], p);
    // a Mac's Control+C is Windows' copy
    assert.deepStrictEqual(warn(p, { "cue.loop": "Ctrl+KeyC" }, "cue.loop"), ["Windows: the app’s menu or the system keeps Ctrl+C."], p);
    assert.deepStrictEqual(warn(p, { "cue.loop": "Alt+F4" }, "cue.loop", "pl"), ["Windows: Alt+F4 zamyka okno."], p);
  }
  // the note the editor's foot shows after the key is set
  assert.strictEqual(page("darwin", { $v: 2, "cue.loop": "Alt+F4" }).call("kbWarnText", "cue.loop"),
    "This key may not work on every computer. Windows: Alt+F4 closes the window.");
});

test("two keys that are one key on another system get a note there", () => {
  // recorded on a Mac: ⌘K and Control+K, both Ctrl+K on Windows
  const pg = page("darwin", { $v: 2, "cue.loop": "Mod+KeyK", "cue.tap": "Ctrl+KeyK" });
  assert.deepStrictEqual(pg.call("kbWarnings", "cue.tap"), ["Windows: Ctrl+K is also “Loop”."]);
  assert.deepStrictEqual(pg.call("kbWarnings", "cue.loop"), ["Windows: Ctrl+K is also “Tap tempo”."]);
  // keys of places that never meet (Discover, Track analysis) don't count
  assert.deepStrictEqual(page("darwin", { $v: 2, "dc.like": "Mod+KeyK", "cue.tap": "Ctrl+KeyK" }).call("kbWarnings", "cue.tap"), []);
  // every system's note, in order: a Windows key's Win+Q is ⌘Q, quit, on a Mac
  assert.deepStrictEqual(page("win32", { $v: 2, "dc.like": "Meta+KeyQ" }).call("kbWarnings", "dc.like"),
    ["macOS: the app’s menu or the system keeps ⌘+Q.", "Windows: Win+Q is a Windows shortcut."]);
});

test("a delete modifier's note gives one of its keys per system", () => {
  const pg = page("win32", { $v: 2, "mod.hotDel": "Meta" });   // Win held with Alt+1…8
  // on a Mac the same keys are Option+⌘+1, which opens New there
  assert.deepStrictEqual(pg.call("kbWarnings", "mod.hotDel"), ["macOS: Option+⌘+1 is also “New”.", "Windows: Alt+Win+1 is a Windows shortcut."]);
});

test("the SoundCloud page and the app menu learn this computer's keydowns", () => {
  for (const p of OSES) {
    const pg = page(p, Object.assign({}, MINE, { "cue.tap": "Ctrl+KeyC" }));
    pg.run("kbTell()");
    const b = pg.sent.find((s) => s.url === "/api/sc/keys").body, phys = (c) => pg.call("kbPhys", c);
    const taken = pg.sent.find((s) => s.url === "/api/menu/keys").body.taken;   // the app menu's, not SoundCloud's
    assert.ok(b.keys.includes(phys("Mod+KeyJ")) && !b.keys.some((c) => c.includes("Mod")), JSON.stringify(b.keys));
    for (const c of ["Mod+KeyL", "Mod+Alt+Digit1", "Mod+Shift+KeyF"]) assert.ok(taken.includes(phys(c)), `${p}: ${c} in ${JSON.stringify(taken)}`);
    assert.strictEqual(taken.includes("Ctrl+KeyC"), p === "darwin", p);   // a Mac's Control+C; copy elsewhere, never taken there
    assert.ok(taken.every((c) => /^[A-Za-z0-9+]{1,40}$/.test(c) && !c.includes("Mod")), JSON.stringify(taken));
  }
});

test("U50: the app menu frees the role of a taken key with the primary modifier", () => {
  assert.deepStrictEqual(ks.menuRolesFreed(["Meta+KeyR"], "darwin"), ["reload"]);
  assert.deepStrictEqual(ks.menuRolesFreed(["Ctrl+KeyR"], "win32"), ["reload"]);
  assert.deepStrictEqual(ks.menuRolesFreed(["Ctrl+KeyR"], "linux"), ["reload"]);
  assert.deepStrictEqual(ks.menuRolesFreed(["Meta+KeyR"], "win32"), []);
  assert.deepStrictEqual(ks.menuRolesFreed(["Ctrl+KeyR"], "darwin"), []);
  assert.deepStrictEqual(ks.menuRolesFreed(["Meta+KeyM", "Meta+KeyI"], "darwin"), ["minimize", "toggleDevTools"]);
});

test("U63 macOS: a freed role item keeps its role and gets an empty accelerator", () => {
  const roles = Object.values(ks.MENU_KEYS).flat();
  const tpl = [{ label: "View", submenu: [...roles.map((role) => ({ role, label: role })), { role: "copy", label: "Copy" }] }];
  ks.freeMenuItems(tpl, new Set(roles), "darwin");
  const items = tpl[0].submenu;
  for (const [i, role] of roles.entries()) {
    const it = items[i];
    assert.strictEqual(it.role, role, role);
    assert.strictEqual(it.accelerator, "", role);
    assert.ok(!("click" in it) && !("registerAccelerator" in it), `${role}: ${JSON.stringify(it)}`);
    assert.strictEqual(it.label, role, role);
  }
  assert.deepStrictEqual(items[roles.length], { role: "copy", label: "Copy" });
});

test("U50 Windows and Linux: a freed role item keeps its role and stops registering its key", () => {
  for (const p of ["win32", "linux"]) {
    const tpl = [{ label: "View", submenu: [{ role: "reload", label: "Reload" }, { role: "copy", label: "Copy" }] }];
    ks.freeMenuItems(tpl, new Set(["reload"]), p);
    const [rl, cp] = tpl[0].submenu;
    assert.strictEqual(rl.role, "reload", p);
    assert.strictEqual(rl.registerAccelerator, false, p);
    assert.strictEqual(rl.click, undefined, p);
    assert.deepStrictEqual(cp, { role: "copy", label: "Copy" }, p);
  }
});

test("U63: src/main.ts has no replacement menu actions", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "main.ts"), "utf8");
  assert.ok(!src.includes("MENU_ACTIONS"), "MENU_ACTIONS is back");
  assert.ok(!src.includes(".click ="), "an item's click is set in src/main.ts");
});

testAsync("U50: POST /api/menu/keys hands the valid combos to the app menu", async () => {
  const { startServer } = require("../dist/server");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-menukeys-"));
  const got = [];
  const server = await startServer({ dataDir, port: 0, menuKeys: (t) => got.push(t) });
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/menu/keys`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ taken: ["Meta+KeyR", "bad key!", 7] }) });
    assert.deepStrictEqual(await r.json(), { ok: true });
    assert.deepStrictEqual(got, [["Meta+KeyR"]]);
  } finally {
    await new Promise((res) => server.close(res));
    try { core.shutdown(); } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("the pages' keys: thirteen of them on Mod+Alt, no clash on any system, and a key you saved stays yours", () => {
  const want = [["new", "Digit1"], ["discover", "Digit2"], ["likes", "Digit3"], ["missing", "Digit4"], ["proposals", "Digit5"], ["inbox", "Digit6"], ["all", "Digit7"],
    ["have", "Digit8"], ["collection", "Digit9"], ["keys", "Digit0"], ["rblib", "KeyR"], ["setbuilder", "KeyB"], ["prepare", "KeyP"]];
  for (const p of OSES) {
    const pg = page(p);
    assert.deepStrictEqual(pg.run("KB_DEF.filter(d => d.g === 'page').map(d => [d.id.slice(5), kbGet(d.id)])"), want.map(([id, c]) => [id, "Mod+Alt+" + c]), p);
    assert.strictEqual(pg.run("kbConflict(Object.fromEntries(KB_DEF.map(d => [d.id, kbGet(d.id)])))"), null, p);
    for (const [id, c] of want) {
      assert.strictEqual(pg.run(`kbFind(${JSON.stringify(key(PRIM[p] + "+Alt+" + c))}, 'page.')`), "page." + id, p + " " + id);
      assert.strictEqual(pg.run(`kbFind(${JSON.stringify(key("Alt+" + c))}, 'page.')`), "", p + ": Alt alone opens no page");
    }
  }
  const pg = page("win32", { $v: 2, "cue.tap": "Mod+Alt+KeyB" });
  assert.strictEqual(pg.run("kbGet('page.setbuilder')"), "", "the saved key stays the tap's");
  assert.strictEqual(pg.run("kbGet('page.rblib')"), "Mod+Alt+KeyR");
  // a saved delete modifier that makes a page's key: the delete combo stays, and other keys can still be changed
  for (const p of OSES) {
    const held = page(p, { $v: 2, "mod.hotDel": "Mod" });
    assert.deepStrictEqual(held.run("['page.new', 'page.have', 'page.collection'].map(kbGet)"), ["", "", "Mod+Alt+Digit9"], p);
    assert.deepStrictEqual(held.call("kbSet", "cue.tap", "Alt+KeyY"), {}, p);
  }
});

test("both languages have every shortcut string, the warnings' included", () => {
  const pg = page("darwin");
  const keys = (lang) => pg.run(`Object.keys(I18N._dict.${lang}).filter(k => k.startsWith('shortcuts.')).sort()`);
  assert.deepStrictEqual(keys("pl"), keys("en"));
  const whats = pg.run("[...new Set(KB_OS.map(r => r.what)), 'app', 'clash']");
  for (const w of whats) for (const lang of ["en", "pl"])
    assert.ok(pg.run(`I18N._dict.${lang}['shortcuts.os.what.${w}']`), `${lang}: shortcuts.os.what.${w}`);
  for (const lang of ["en", "pl"]) for (const p of OSES) assert.ok(pg.run(`I18N._dict.${lang}['shortcuts.os.name.${p}']`), `${lang}: ${p}`);
});

// ---------------- the one-time rewrite (src/shortcuts.ts, core.migrateKeyPrefs) ----------------
const OLD = { "cue.loop": "Meta+KeyL", "cue.tap": "Ctrl+KeyT", "app.search": "Ctrl+Alt+Shift+Meta+KeyF", "mod.hotDel": "Meta", "mod.memDel": "Ctrl+Alt", "hot.0": "Alt+Digit1" };
const NEW = {
  darwin: { $v: 2, "cue.loop": "Mod+KeyL", "cue.tap": "Ctrl+KeyT", "app.search": "Mod+Ctrl+Alt+Shift+KeyF", "mod.hotDel": "Mod", "mod.memDel": "Ctrl+Alt", "hot.0": "Alt+Digit1" },
  win32: { $v: 2, "cue.loop": "Meta+KeyL", "cue.tap": "Mod+KeyT", "app.search": "Mod+Alt+Shift+Meta+KeyF", "mod.hotDel": "Meta", "mod.memDel": "Mod+Alt", "hot.0": "Alt+Digit1" },
};

test("an old set gets Mod for the primary modifier of the computer that saved it", () => {
  for (const p of OSES) {
    const r = ks.migrateKeys(OLD, p);
    assert.strictEqual(r.changed, true, p);
    assert.deepStrictEqual(r.keys, NEW[p], p);
    // and it still means the same keys there
    const before = page(p, OLD), after = page(p, r.keys);
    for (const id of Object.keys(OLD)) assert.strictEqual(after.call("kbKey", id), before.call("kbKey", id), `${p}: ${id}`);
  }
});

test("the rewrite runs once: a marked set is never rewritten, also on another system", () => {
  for (const p of OSES) {
    const once = ks.migrateKeys(OLD, p).keys;
    for (const q of OSES) {
      const again = ks.migrateKeys(once, q);
      assert.strictEqual(again.changed, false, `${p} → ${q}`);
      assert.strictEqual(again.keys, once);
    }
  }
  // a Mac's set with Control stays Control on Windows
  const mac = { $v: 2, "cue.loop": "Ctrl+KeyK" };
  assert.deepStrictEqual(ks.migrateKeys(mac, "win32"), { keys: mac, changed: false });
});

test("no set, a newer format or a value of another kind is left as it is", () => {
  for (const v of [undefined, null, "Meta+KeyK", 5, [], ["Meta+KeyK"], { $v: 3, "cue.loop": "Meta+KeyL" }, { $v: "x" }])
    for (const p of OSES) {
      const r = ks.migrateKeys(v, p);
      assert.strictEqual(r.changed, false, JSON.stringify(v));
      assert.strictEqual(r.keys, v);
    }
  // in an old set, what isn't a key this format knows stays as it was
  const r = ks.migrateKeys({ "cue.loop": "Hyper+KeyL", "cue.tap": 7, "cue.quant": "", "x.y": "Ctrl++", "cue.metro": "Meta+KeyK" }, "darwin");
  assert.deepStrictEqual(r.keys, { $v: 2, "cue.loop": "Hyper+KeyL", "cue.tap": 7, "cue.quant": "", "x.y": "Ctrl++", "cue.metro": "Mod+KeyK" });
  // an own "__proto__" stays an entry, the prototype untouched
  const p = ks.migrateKeys(JSON.parse('{"__proto__":"Meta+KeyP","cue.loop":"Meta+KeyL"}'), "darwin").keys;
  assert.strictEqual(Object.getPrototypeOf(p), Object.prototype);
  assert.strictEqual(Object.getOwnPropertyDescriptor(p, "__proto__").value, "Mod+KeyP");
  assert.strictEqual(JSON.parse(JSON.stringify(p))["cue.loop"], "Mod+KeyL");
});

test("starting the app rewrites the saved set once and keeps it (a temp database)", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-keys-"));
  try {
    core.init(tmp, false);
    assert.strictEqual(core.getPrefs().keys, undefined);
    assert.strictEqual(core.migrateKeyPrefs("darwin"), false);   // nothing saved, nothing written
    assert.strictEqual(core.getPrefs().keys, undefined);
    core.setPrefs({ keys: OLD });
    assert.strictEqual(core.migrateKeyPrefs("win32"), true);
    assert.deepStrictEqual(core.getPrefs().keys, NEW.win32);
    assert.strictEqual(core.migrateKeyPrefs("darwin"), false);   // marked: a Mac leaves it
    core.shutdown();
    core.init(tmp, false);   // the next start (on whatever system runs this test) reads it back as it was
    assert.deepStrictEqual(core.getPrefs().keys, NEW.win32);
    // an old set found at start is rewritten for the system that runs
    core.setPrefs({ keys: OLD });
    core.shutdown();
    core.init(tmp, false);
    assert.deepStrictEqual(core.getPrefs().keys, ks.migrateKeys(OLD, process.platform).keys);
    core.shutdown();
  } finally {
    try { core.shutdown(); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Discover's remove key: Shift+A by default, forwarded from the SoundCloud page, changeable", () => {
  for (const p of OSES) {
    const pg = page(p);
    assert.strictEqual(pg.call("kbGet", "dc.remove"), "Shift+KeyA", p);
    assert.strictEqual(ev(pg, "kbFind", "Shift+KeyA", "dc."), "dc.remove", p);
    assert.strictEqual(ev(pg, "kbFind", "KeyA", "dc."), "dc.add", p);
    assert.ok(pg.run("kbDiscoverCombos()").includes("Shift+KeyA"), p);
    assert.strictEqual(pg.run("kbConflict((kbGet(''), KB.map))"), null, p);
    const mine = page(p, { $v: 2, "dc.remove": "Mod+Backspace" });
    assert.strictEqual(ev(mine, "kbFind", `${PRIM[p]}+Backspace`, "dc."), "dc.remove", p);
    assert.strictEqual(page(p, undefined, "pl").call("kbLabel", "dc.remove"), "Usuń z playlisty", p);
    assert.strictEqual(page(p, undefined, "en").call("kbLabel", "dc.remove"), "Remove from the playlist", p);
  }
  // the SoundCloud page forwards these before the first kbTell (no Discover default has Mod: one system stands for all)
  const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");
  const initial = JSON.parse(/let scKeys: string\[\] = (\[[^\]]*\]);/.exec(main)[1]);
  assert.deepStrictEqual(initial, page("win32").run("kbDiscoverCombos()"));
});

test("an upgrade keeps a saved Shift+A: Remove has no key there until that key is free or one is chosen", () => {
  const saved = { $v: 2, "dc.like": "Shift+KeyA" };
  for (const p of OSES) {
    const pg = page(p, saved);
    assert.strictEqual(pg.call("kbGet", "dc.remove"), "", p);
    assert.strictEqual(pg.call("kbText", "dc.remove"), "", p);
    assert.ok(pg.call("kbKeyBtn", "dc.remove").includes("<kbd>&nbsp;</kbd></button>"), p);   // the editor still has a cap to click
    assert.ok(pg.call("kbKeyBtn", "dc.remove").includes('aria-label="Remove from the playlist: no key"'), p);   // and a screen reader hears there is no key
    assert.ok(page(p, saved, "pl").call("kbKeyBtn", "dc.remove").includes('aria-label="Usuń z playlisty: brak klawisza"'), p);
    assert.strictEqual(ev(pg, "kbFind", "Shift+KeyA", "dc."), "dc.like", p);
    assert.strictEqual(pg.run("kbConflict((kbGet(''), KB.map))"), null, p);
    assert.strictEqual(pg.run("kbDiscoverCombos()").filter((c) => c === "Shift+KeyA").length, 1, p);
    assert.deepStrictEqual(pg.keys(), saved, p);   // reading the set writes nothing
    // a set from before Mod, and a key that works everywhere, win the same way
    assert.strictEqual(page(p, { "dc.like": "Shift+KeyA" }).call("kbGet", "dc.remove"), "", p);
    const guide = page(p, { $v: 2, "app.guide": "Shift+KeyA" });
    assert.strictEqual(guide.call("kbGet", "dc.remove"), "", p);
    assert.strictEqual(ev(guide, "kbFind", "Shift+KeyA", "dc."), "", p);
    // a key that works on Track analysis only takes nothing from Discover
    assert.strictEqual(page(p, { $v: 2, "cue.tap": "Shift+KeyA" }).call("kbGet", "dc.remove"), "Shift+KeyA", p);
    // the key freed: Remove has its default at once
    const freed = page(p, saved);
    assert.deepStrictEqual(freed.call("kbSet", "dc.like", "KeyL"), {}, p);
    assert.strictEqual(freed.call("kbGet", "dc.remove"), "Shift+KeyA", p);
    assert.deepStrictEqual(freed.keys(), { $v: 2 }, p);
    // Remove's reset in the editor gives it Shift+A and sends Like back to its default
    const reset = page(p, saved);
    reset.call("kbReset", ["dc.remove"]);
    assert.strictEqual(reset.call("kbGet", "dc.remove"), "Shift+KeyA", p);
    assert.strictEqual(reset.call("kbGet", "dc.like"), "KeyL", p);
    // another key chosen for Remove: both are saved
    const chosen = page(p, saved);
    assert.deepStrictEqual(chosen.call("kbSet", "dc.remove", "Mod+Backspace"), {}, p);
    assert.deepStrictEqual(chosen.keys(), { $v: 2, "dc.remove": "Mod+Backspace", "dc.like": "Shift+KeyA" }, p);
    // a change elsewhere leaves Remove without a key
    const other = page(p, saved);
    other.call("kbSet", "dc.next", "KeyJ");
    assert.strictEqual(other.call("kbGet", "dc.remove"), "", p);
    assert.deepStrictEqual(other.keys(), { $v: 2, "dc.next": "KeyJ", "dc.like": "Shift+KeyA" }, p);
  }
});

// Track analysis' list is built from the shared list parts
const LISTKIT = fs.readFileSync(path.join(ROOT, "web/listkit.js"), "utf8");
// the three pages that listen, in index.html's order, and the document's two phases
const KA_SOURCES = ["web/lang/en/common.js", "web/lang/en/discover.js", "web/pages/discover.js", "web/pages/keys.js", "web/pages/cues.js"].map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]);
/** those pages with these saved keys, on this page and tab of Track analysis, SoundCloud's bar up and a track
 *  in the playlist playing; o: the selected file (ksel), a piano shown (el), a clicked cover still loading (loading: its URL),
 *  the piano's last note (last), the focus inside the piano's deck (inDeck), the bottom bar on screen (barSeen: hidden on
 *  Track analysis), the real dcSet and dcRemoveLive (real). `said`: the app's toasts */
const kaSetup = (p, keys, where, tab = "cue", o = {}) => {
  const { ksel = "a.wav", el = true, loading = null, last = null, inDeck = false, barSeen = where !== "keys", real = false } = o;
  const pg = page(p, keys), heard = [], done = [], said = [];
  vm.runInContext(LISTKIT, pg.ctx, { filename: "web/listkit.js" });   // before the document below: its list keys are not these tests'
  Object.assign(pg.ctx, {
    PAGES: {}, done, said, window: { addEventListener: () => {} }, localStorage: { getItem: () => null, setItem: () => {} }, setTimeout, clearTimeout,
    document: { activeElement: inDeck ? { tagName: "DIV", closest: () => ({}) } : null, querySelector: (s) => s === "#player" ? { getClientRects: () => (barSeen ? [{}] : []) } : null, addEventListener: (type, fn, capture) => { if (type === "keydown") heard.push({ fn, capture: !!capture }); if (type === "keyup") (heard.up = heard.up || []).push(fn); } },
  });
  for (const [f, src] of KA_SOURCES) vm.runInContext(src, pg.ctx, { filename: f });
  pg.run(`var PAGE = ${JSON.stringify(where)}, MENU = null, DATA = { active: 'a', libraries: [{ id: 'a', url: 'link' }] };
    KSEL = ${JSON.stringify(ksel)}; KP.el = ${el ? "{}" : "null"}; KP.tab = ${JSON.stringify(tab)}; DC.barOn = true;
    DC.loading = ${loading ? `{ url: ${JSON.stringify(loading)}, at: Date.now() }` : "null"}; KP.last = ${JSON.stringify(last)};
    toast = (msg, isErr) => { const pg = PAGES[PAGE]; if (pg && pg.toast && pg.toast(msg, isErr)) return; said.push(msg); };   // app.js's, without the page
    SC = { signed_in: true, can: { ok: true }, now: { url: 'u', in_playlist: true, track: {} } };
    ${real ? "" : "dcSet = (url, add) => { done.push(add ? 'add' : 'remove'); SC.now.in_playlist = add; }; dcRemoveLive = (url) => dcSet(url, false);"}
    kcTap = () => done.push('tap'); kcDelHot = () => done.push('delHot'); kpOct = () => done.push('octave'); kpTyping = () => {};
    kpPaint = () => done.push('mark'); kpSetRoot = () => done.push('root'); kpSus = () => done.push('sustain'); 0`);
  return { pg, heard, done, said };
};

test("a focused transition waveform keeps its arrows while SoundCloud's bar is up", () => {
  for (const p of OSES) {
    const { pg, heard, done } = kaSetup(p, undefined, "setbuilder");
    pg.run("dcPlayer = (action, n) => done.push(action + (n || '')); dcStep = (d) => done.push('step' + d); 0");
    /** one key with the focus on `focus`; true when the SoundCloud listener took it */
    const press = (focus, combo, name) => {
      pg.ctx.document.activeElement = focus;
      let prevented = false, stopped = false;
      const e = Object.assign(key(combo), { key: name, preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
      for (const l of heard.filter((l) => l.capture)) l.fn(e);
      assert.strictEqual(prevented, stopped, `${p} ${combo}`);
      return stopped;
    };
    const el = (sel) => ({ tagName: "CANVAS", closest: (s) => (s.includes(sel) ? {} : null) });
    const wave = el('[data-sbk^="wave:"]'), jog = el('[data-sbk^="dk:jog:"]'), other = el("none");
    for (const [combo, name] of [["ArrowLeft", "ArrowLeft"], ["ArrowRight", "ArrowRight"], ["Shift+ArrowLeft", "ArrowLeft"], ["Shift+ArrowRight", "ArrowRight"]]) {
      assert.strictEqual(press(wave, combo, name), false, `${p} ${combo} on the waveform`);
      assert.deepStrictEqual(done.splice(0), [], `${p} ${combo}: SoundCloud gets nothing`);
      assert.strictEqual(press(jog, combo, name), false, `${p} ${combo} on a deck's jog strip`);
      assert.deepStrictEqual(done.splice(0), [], `${p} ${combo}: SoundCloud gets nothing from the jog strip`);
      assert.strictEqual(press(other, combo, name), true, `${p} ${combo} elsewhere`);
      assert.strictEqual(done.splice(0).length, 1, `${p} ${combo}: SoundCloud acts`);
    }
    // the other keys of the player act there as before
    assert.strictEqual(press(wave, "Space", " "), true, p);
    assert.deepStrictEqual(done.splice(0), ["toggle"], p);
  }
});

test("a focused transition waveform keeps its arrows when previous / next track are remapped to them", () => {
  const player = fs.readFileSync(path.join(ROOT, "web/player.js"), "utf8");
  const remaps = [["ArrowLeft", "ArrowRight"], ["Shift+ArrowLeft", "Shift+ArrowRight"]];
  for (const p of OSES) for (const [prev, next] of remaps) for (const file of ["", "/m/b.wav"]) {
    const { pg, heard, done } = kaSetup(p, { $v: 2, "queue.prev": prev, "queue.next": next }, "setbuilder");
    vm.runInContext(player, pg.ctx, { filename: "web/player.js" });
    pg.ctx.$ = (s) => (s === "#player" ? { hidden: false } : null);
    // the bar is SoundCloud's, or a file of a queue of three
    pg.run(`dcPlayer = (action, n) => done.push(action + (n || '')); dcStep = (d) => done.push('step' + d);
      PLAYER.path = ${JSON.stringify(file)};
      PLAYER.queue = ${file ? "{ paths: ['/m/a.wav', '/m/b.wav', '/m/c.wav'], open: (x) => done.push(x) }" : "null"}; 0`);
    /** one key with the focus on `focus`, heard by every capturing listener; what it did */
    const press = (focus, combo) => {
      pg.ctx.document.activeElement = focus;
      let prevented = false, stopped = false;
      const e = Object.assign(key(combo), { key: combo.split("+").pop(), preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
      for (const l of heard.filter((l) => l.capture)) l.fn(e);
      return { prevented, stopped, done: done.splice(0) };
    };
    const el = (sel) => ({ tagName: "CANVAS", closest: (s) => (s.includes(sel) ? {} : null) });
    for (const [combo, d] of [[prev, -1], [next, 1]]) {
      const what = `${p} ${combo}, ${file ? "a file" : "SoundCloud"} in the bar`;
      assert.deepStrictEqual(press(el('[data-sbk^="wave:"]'), combo), { prevented: false, stopped: false, done: [] }, what + ", on the waveform");
      assert.deepStrictEqual(press(el('[data-sbk^="dk:jog:"]'), combo), { prevented: false, stopped: false, done: [] }, what + ", on a deck's jog strip");
      const other = press(el("none"), combo), step = file ? (d < 0 ? "/m/a.wav" : "/m/c.wav") : "step" + d;
      assert.ok(other.stopped && other.done.includes(step), what + ", elsewhere: " + JSON.stringify(other));
    }
  }
});

test("the rekordbox tree keeps its arrows, Space and letters: neither player hears them, with a file or SoundCloud in the bar", () => {
  const player = fs.readFileSync(path.join(ROOT, "web/player.js"), "utf8");
  const tree = fs.readFileSync(path.join(ROOT, "web/pages/rblib.js"), "utf8").match(/\/\* -{10} the tree by keyboard[\s\S]*?(?=\/\* -{10} an intelligent)/)[0];
  // previous / next track remapped to the plain arrows: the queue's capturing listener leaves them to the tree too
  const remap = { $v: 2, "queue.prev": "ArrowUp", "queue.next": "ArrowDown" };
  for (const p of OSES) for (const keys of [undefined, remap]) for (const file of ["", "/m/a.wav"]) {
    const { pg, heard, done } = kaSetup(p, keys, "rblib");
    vm.runInContext(player, pg.ctx, { filename: "web/player.js" });
    vm.runInContext(tree, pg.ctx, { filename: "web/pages/rblib.js (the tree)" });
    pg.ctx.$ = (s) => (s === "#player" ? { hidden: false } : null);
    pg.run(`var RBL_NODE = '', RBL_MENU_BACK = false, rblCovered = () => false;
      PLAYER.path = ${JSON.stringify(file)}; PLAYER.audio = { currentTime: 30, duration: 200, paused: false };
      PLAYER.queue = ${file ? "{ paths: ['/m/a.wav', '/m/b.wav'], open: (x) => done.push(x) }" : "null"};
      plPaint = () => {}; plSeekTo = (s) => done.push('seek ' + s); togglePlay = () => done.push('play');
      dcPlayer = (action, n) => done.push(action + (n || '')); dcStep = (d) => done.push('step' + d); 0`);
    const row = { dataset: { node: "p1" } };
    const item = { tagName: "BUTTON", getAttribute: (a) => ({ "aria-level": "1" })[a] || null, focus() {},
      closest: (s) => (s === ".rbl-row" ? row : s === ".rbl-treebox" ? {} : null), querySelector: () => ({ textContent: "Warm up" }) };
    pg.ctx.document.querySelectorAll = () => [item];
    pg.ctx.document.querySelector = () => null;
    /** one key with the focus on `focus`: the capturing listeners, then the tree's own handler (when the key is on the tree),
     *  then the bubbling ones, as long as nobody stopped it; what the players did */
    const press = (name, focus) => {
      pg.ctx.document.activeElement = focus;
      let stopped = false, prevented = false;
      const e = Object.assign(key(name), { key: name === "Space" ? " " : /^Key/.test(name) ? name.slice(3).toLowerCase() : name, target: focus, isComposing: false, repeat: false,
        preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
      for (const l of heard.filter((l) => l.capture)) l.fn(e);
      if (!stopped && focus === item) pg.run("rblTreeKey")(e);
      if (!stopped) for (const l of heard.filter((l) => !l.capture)) l.fn(e);
      return { done: pg.run("done.splice(0)").join(), prevented };
    };
    const what = `${p}, ${keys ? "remapped" : "default"} keys, ${file ? "a file" : "SoundCloud"} in the bar`;
    const other = { tagName: "DIV", closest: () => null };
    assert.ok(press("ArrowLeft", other).done, what + ": elsewhere the players use the arrows");
    for (const name of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyL", "KeyN"])
      assert.strictEqual(press(name, item).done, "", `${what}: ${name} on the tree`);
    assert.deepStrictEqual(press("Space", item), { done: "", prevented: false }, what + ": Space presses the item");
  }
});

test("on Track analysis Shift+A never removes (the bar is hidden there); its own Shift+A still acts", () => {
  /** what one Shift+A does there (o as kaSetup's, plus repeat: a held key's repeat) */
  const press = (p, keys, where, tab = "cue", o = {}) => {
    const { heard, done, said } = kaSetup(p, keys, where, tab, o);
    let stopped = false;
    const e = Object.assign(key("Shift+KeyA"), { repeat: !!o.repeat, preventDefault: () => {}, stopPropagation: () => { stopped = true; } });
    // every capture listener of the document hears it; the others only when none stopped it
    for (const l of heard.filter((l) => l.capture)) l.fn(e);
    if (!stopped) for (const l of heard.filter((l) => !l.capture)) l.fn(e);
    if (o.said) o.said.push(...said);
    return [...done];
  };
  for (const p of OSES) {
    const tap = { $v: 2, "cue.tap": "Shift+KeyA" };
    assert.deepStrictEqual(press(p, tap, "keys"), ["tap"], p);
    assert.deepStrictEqual(press(p, tap, "keys", "key"), ["tap"], p);
    assert.deepStrictEqual(press(p, { $v: 2, "piano.octDown": "Shift+KeyA" }, "keys", "key"), ["octave"], p);
    assert.deepStrictEqual(press(p, { $v: 2, "hot.0": "KeyA" }, "keys"), ["delHot"], p);   // Shift is the delete modifier
    // Shift+A goes on removing everywhere else; on Track analysis (the bar hidden) never, even when none of its keys is Shift+A
    assert.deepStrictEqual(press(p, tap, "discover"), ["remove"], p);
    assert.deepStrictEqual(press(p, tap, "playlist"), ["remove"], p);
    assert.deepStrictEqual(press(p, undefined, "keys"), [], p);
    assert.deepStrictEqual(press(p, undefined, "playlist", "cue", { barSeen: false }), [], p);
    // ... nor where its Shift+A would do nothing: the piano on Grid & cues or not shown, a cue key with no track selected
    assert.deepStrictEqual(press(p, { $v: 2, "piano.octDown": "Shift+KeyA" }, "keys", "cue"), [], p);
    assert.deepStrictEqual(press(p, { $v: 2, "piano.octDown": "Shift+KeyA" }, "keys", "key", { el: false }), [], p);
    assert.deepStrictEqual(press(p, { $v: 2, "cue.tap": "Shift+KeyA" }, "keys", "cue", { ksel: "" }), [], p);
    // a held key removes once; a clicked cover still loading (the bar shows it) keeps the playing track
    assert.deepStrictEqual(press(p, undefined, "discover", "cue", { repeat: true }), [], p);
    assert.deepStrictEqual(press(p, undefined, "discover", "cue", { loading: "v" }), [], p);
    assert.deepStrictEqual(press(p, undefined, "discover", "cue", { loading: "u" }), ["remove"], p);
    // ... and the press says why, on Discover and with the bar at the bottom of another page
    for (const where of ["discover", "playlist"]) {
      const said = [];
      assert.deepStrictEqual(press(p, undefined, where, "cue", { loading: "v", said }), [], p + " " + where);
      assert.deepStrictEqual(said, ["Still looking this track up, try again in a moment"], p + " " + where);
    }
    // a piano key that can't act now (no note played yet, or Tab in the deck) does nothing, and Remove neither; once it can, it acts
    const mark = { $v: 2, "piano.mark": "Shift+KeyA" }, rootLast = { $v: 2, "piano.rootLast": "Shift+KeyA" }, sus = { $v: 2, "piano.sustain": "Shift+KeyA" };
    assert.deepStrictEqual(press(p, mark, "keys", "key"), [], p);
    assert.deepStrictEqual(press(p, mark, "keys", "key", { last: 60 }), ["mark"], p);
    assert.deepStrictEqual(press(p, rootLast, "keys", "key"), [], p);
    assert.deepStrictEqual(press(p, rootLast, "keys", "key", { last: 60 }), ["root"], p);
    assert.deepStrictEqual(press(p, sus, "keys", "key", { inDeck: true }), [], p);
    assert.deepStrictEqual(press(p, sus, "keys", "key"), ["sustain"], p);
    // a piano key and a cue key on the same Shift+A: on the Key tab the piano comes first, so with no note to
    // mark neither acts (nor Remove); once a note is played the piano marks it, and on Grid & cues the cue taps
    const both = { $v: 2, "piano.mark": "Shift+KeyA", "cue.tap": "Shift+KeyA" };
    assert.deepStrictEqual(press(p, both, "keys", "key"), [], p);
    assert.deepStrictEqual(press(p, both, "keys", "key", { last: 60 }), ["mark"], p);
    assert.deepStrictEqual(press(p, both, "keys", "cue"), ["tap"], p);
  }
});

test("a file played from disk takes the bar, and Shift+A no longer removes the SoundCloud track behind it", () => {
  const player = fs.readFileSync(path.join(ROOT, "web/player.js"), "utf8");
  for (const p of OSES) {
    const { pg, heard, done } = kaSetup(p, undefined, "playlist");
    vm.runInContext(player, pg.ctx, { filename: "web/player.js" });
    // the audio element and the bar's drawing are the page's; playFile itself runs as it is
    pg.run(`plEnsure = () => ({ play: () => Promise.resolve(), paused: false }); plSync = () => {};
      fetch = () => Promise.resolve({ json: () => ({}) }); 0`);
    const fire = () => {
      let stopped = false;
      const e = Object.assign(key("Shift+KeyA"), { repeat: false, preventDefault: () => {}, stopPropagation: () => { stopped = true; } });
      for (const l of heard.filter((l) => l.capture)) l.fn(e);
      if (!stopped) for (const l of heard.filter((l) => !l.capture)) l.fn(e);
    };
    fire();
    assert.deepStrictEqual([...done], ["remove"], p + ": the SoundCloud bar removes");
    pg.run("playFile('/tmp/sine.wav', 'sine'); 0");
    assert.strictEqual(pg.run("DC.barOn"), false, p);
    fire();
    assert.deepStrictEqual([...done], ["remove"], p + ": with the file in the bar nothing more is removed");
  }
});

test("a held Remove forwarded from the SoundCloud page is one press", () => {
  const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");
  assert.ok(main.includes('wc.on("before-input-event"'), "the app watches the view's native key presses");
  assert.ok(main.includes("isAutoRepeat"), "a held key is marked by the native input");
  assert.ok(main.includes("console.log('djhq:key:' + combo);"), "the SoundCloud page reports only the combo");
  assert.ok(!main.includes("'repeat:'"), "the page no longer marks a repeat itself");
  for (const p of OSES) {
    const { pg, done } = kaSetup(p, undefined, "discover");
    pg.run("dcKey('Shift+KeyA', true)");
    assert.deepStrictEqual([...done], [], p);
    pg.run("dcKey('Shift+KeyA', false)");
    assert.deepStrictEqual([...done], ["remove"], p);
  }
});

test("the SoundCloud page's key listener hears the track page's frame too, once per document, never while typing", () => {
  const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8");
  assert.ok(main.includes('"did-frame-finish-load"'), "the listener is put in again when a frame has loaded");
  // the page script as the view runs it, with a known key set
  const start = main.indexOf("const SC_KEYS_JS = () => `");
  assert.ok(start >= 0, "SC_KEYS_JS not found");
  const from = start + "const SC_KEYS_JS = () => `".length;
  const code = main.slice(from, main.indexOf("`;", from)).replace("${scKeysSetJs()}", 'window.__djhqKeySet = new Set(["Shift+KeyA"]); window.__djhqUndo = { key: "Meta+KeyZ", until: 0 };');
  assert.ok(!code.includes("${") && !code.includes("\\"), "the page script has no other template part and no backslash");
  /** a stand-in document: its keydown listeners, its focus, its frames */
  const doc = (frames = []) => { const d = { heard: [], activeElement: null, querySelectorAll: (s) => (s === "iframe" ? frames : []),
    addEventListener: (type, fn, capture) => { if (type === "keydown") d.heard.push({ fn, capture: !!capture }); } }; return d; };
  const child = doc();
  const top = doc([{ contentDocument: child }, { contentDocument: null }, { get contentDocument() { throw new Error("another site's frame"); } }]);
  const logged = [];
  const ctx = vm.createContext({ console: { log: (m) => logged.push(String(m)) }, document: top });
  ctx.window = ctx;
  vm.runInContext(code, ctx);
  vm.runInContext(code, ctx);   // dom-ready, then a frame's load: no second listener anywhere
  assert.deepStrictEqual([top.heard.length, child.heard.length], [1, 1]);
  assert.ok(top.heard[0].capture && child.heard[0].capture);
  const press = (d, combo, letter) => {
    let prevented = false;
    const e = Object.assign(key(combo), { key: letter, isComposing: false, preventDefault: () => { prevented = true; }, stopPropagation: () => {} });
    for (const l of d.heard) l.fn(e);
    return prevented;
  };
  assert.strictEqual(press(child, "Shift+KeyA"), true);
  assert.deepStrictEqual(logged, ["djhq:key:Shift+KeyA"]);
  assert.strictEqual(press(child, "KeyQ"), false);   // not a Discover key: the page's own
  assert.deepStrictEqual(logged, ["djhq:key:Shift+KeyA"]);
  child.activeElement = { tagName: "INPUT" };
  assert.strictEqual(press(child, "Shift+KeyA"), false);
  assert.deepStrictEqual(logged, ["djhq:key:Shift+KeyA"], "a key typed in the frame's field is forwarded");
  child.activeElement = { tagName: "DIV", isContentEditable: true };
  press(child, "Shift+KeyA");
  assert.deepStrictEqual(logged, ["djhq:key:Shift+KeyA"]);
  // the focus in the main document's own field, the frame's being a button: only the frame's press goes
  top.activeElement = { tagName: "TEXTAREA" };
  child.activeElement = { tagName: "BUTTON" };
  press(top, "Shift+KeyA");
  press(child, "Shift+KeyA");
  assert.deepStrictEqual(logged, ["djhq:key:Shift+KeyA", "djhq:key:Shift+KeyA"]);
  // the undo key is the page's own, unless a removal can be undone: until its time, or until it is called off.
  // The state as src/main.ts writes it into the page (scKeysSetJs)
  const set = /const scKeysSetJs = \(\) => `(.*)`;/.exec(main);
  assert.ok(set, "scKeysSetJs not found");
  const tell = (key, until) => vm.runInContext(new Function("scKeys", "SC_UNDO", "scUndoUntil", "return `" + set[1] + "`")(["Shift+KeyA"], key, until), ctx);
  for (const p of OSES) {
    const UNDO = PRIM[p] + "+KeyZ";
    for (const d of [top, child]) {
      d.activeElement = { tagName: "BUTTON" };
      const takes = (until, want, why) => {
        tell(UNDO, until);
        logged.length = 0;
        assert.strictEqual(press(d, UNDO), want, p + ": " + why);
        assert.deepStrictEqual(logged, want ? ["djhq:key:" + UNDO] : [], p + ": " + why);
      };
      takes(0, false, "no removal to undo");
      takes(Date.now() + 5000, true, "a removal can be undone");
      takes(Date.now() - 1, false, "its time is over");
      takes(Date.now() + 5000, true, "a newer removal");
      d.activeElement = { tagName: "INPUT" };
      assert.strictEqual(press(d, UNDO), false, p + ": typed in a field");
      d.activeElement = { tagName: "BUTTON" };
      takes(0, false, "called off early");
      assert.strictEqual(press(d, "Shift+KeyA"), true, p + ": Discover's own keys stay");
      // which key it is goes by the layout's letter; it is reported by the one name
      tell(UNDO, Date.now() + 5000);
      for (const [letter, code, ours, why] of UNDO_KEYS) {
        logged.length = 0;
        assert.strictEqual(press(d, PRIM[p] + "+" + code, letter), ours, p + ": " + why);
        assert.deepStrictEqual(logged, ours ? ["djhq:key:" + UNDO] : [], p + ": " + why);
      }
    }
  }
});

test("the native check of a forwarded key knows the undo key by the layout's letter, as the page does", () => {
  // the handler as the view runs it: keyIn is what a key line from the page must match
  const main = fs.readFileSync(path.join(ROOT, "src/main.ts"), "utf8"), head = 'wc.on("before-input-event", (_e, i) => {';
  const start = main.indexOf(head);
  assert.ok(start >= 0, "the view's native key handler not found");
  const native = new Function("i", "scKeys", "SC_UNDO", "let keyIn = null; (() => {" + main.slice(start + head.length, main.indexOf("\n  });", start)) + "})(); return keyIn;");
  for (const p of OSES) {
    const UNDO = PRIM[p] + "+KeyZ";
    const hit = (combo, letter) => {
      const k = key(combo), r = native({ type: "keyDown", key: letter, code: k.code, control: k.ctrlKey, alt: k.altKey, shift: k.shiftKey, meta: k.metaKey }, ["Shift+KeyA"], UNDO);
      return r && r.combo;
    };
    for (const [letter, code, ours, why] of UNDO_KEYS) assert.strictEqual(hit(PRIM[p] + "+" + code, letter), ours ? UNDO : null, p + ": " + why);
    assert.strictEqual(hit("Shift+KeyA", "A"), "Shift+KeyA", p);
    assert.strictEqual(hit("KeyZ", "z"), null, p + ": Z on its own");
  }
});

testAsync("the SoundCloud page is told until when the undo key is ours, and at once when no longer", async () => {
  for (const p of OSES) {
    const { pg, heard } = kaSetup(p, undefined, "playlist", "cue", { real: true });
    const told = [];
    pg.ctx.told = told;
    const ready = `api = () => Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], sc_result: { title: 'T', at: 3 } });
      SC.me = { id: 1 }; SC.now.in_playlist = true; 0`;
    pg.run(`fetch = (u, init) => (u === '/api/sc/undokey' && told.push(JSON.parse(init.body).until),
        Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
          me: { id: 1 }, can: { ok: true }, now: { url: 'u', in_playlist: true, track: {} } } : {}) }));
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; ${ready}`);
    const settle = () => new Promise((r) => setTimeout(r, 10));
    /** a removal: the page is told the offer's own end */
    const remove = async (why) => {
      pg.run(ready);
      fireKey(heard, "Shift+KeyA");
      await settle();
      assert.strictEqual(told[told.length - 1], pg.run("DC.undo.until"), p + ": " + why);
    };
    /** after this the key is no longer ours, said once */
    const ends = async (code, why) => {
      const n = told.length;
      pg.run(code + "; 0");
      await settle();
      assert.deepStrictEqual(told.slice(n), [0], p + ": " + why);
    };
    await remove("a removal");
    await ends("dcUndoKey(false)", "undone");
    await remove("removed again");
    await ends("dcLike('u', true)", "a like in between");
    await remove("removed again");
    await ends("dcSet('w', true)", "an add in between");
    await remove("removed again");
    await ends("scTake({ available: true, signed_in: true, me: { id: 2 }, now: SC.now }, 1e9)", "another account");
    // nothing to undo: nothing to say
    const n = told.length;
    pg.run("SC.me = { id: 1 }; dcUndoDrop(); 0");
    await settle();
    assert.strictEqual(told.length, n, p);
    // a second removal replaces the first: the last word is the newer one's time
    await remove("the first");
    await remove("the second");
  }
});

/** a keydown through the document's listeners, as the browser sends it: the capture ones, then the others unless stopped */
const fireKey = (heard, combo, repeat = false, letter) => {
  let stopped = false;
  const e = Object.assign(key(combo), { key: letter, repeat, preventDefault: () => {}, stopPropagation: () => { stopped = true; } });
  for (const l of heard.filter((l) => l.capture)) l.fn(e);
  if (!stopped) for (const l of heard.filter((l) => !l.capture)) l.fn(e);
};

test("a held key adds, removes or likes once, even when Shift is let go", () => {
  for (const p of OSES) {
    const { heard, done } = kaSetup(p, undefined, "playlist");
    fireKey(heard, "Shift+KeyA", false);
    fireKey(heard, "KeyA", true);
    fireKey(heard, "KeyL", true);
    assert.deepStrictEqual([...done], ["remove"], p);
    fireKey(heard, "KeyA", false);
    assert.deepStrictEqual([...done], ["remove", "add"], p);
  }
});

test("Remove says why it can't act on a bottom-bar page", () => {
  for (const p of OSES) {
    const a = kaSetup(p, undefined, "playlist");
    a.pg.run("SC.now.in_playlist = false; 0");
    fireKey(a.heard, "Shift+KeyA");
    assert.deepStrictEqual([...a.said], ["Not in the playlist"], p);
    assert.deepStrictEqual([...a.done], [], p);
    const b = kaSetup(p, undefined, "playlist");
    b.pg.run("SC.signed_in = false; 0");
    fireKey(b.heard, "Shift+KeyA");
    assert.deepStrictEqual([...b.said], ["Sign in on SoundCloud on the Discover page to remove tracks"], p);
    assert.deepStrictEqual([...b.done], [], p);
  }
});

testAsync("Remove acts only on the track SoundCloud's player has, and the list follows", async () => {
  /** one Shift+A on this page, SoundCloud's player having LIVE, the removal answering (ok) or failing */
  const run = async (p, where, live, ok) => {
    const { pg, done, said } = kaSetup(p, undefined, where, "cue", { real: true });
    pg.run(`var LIVE = ${JSON.stringify(live)}, OK = ${ok};
      fetch = (u) => Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
        me: { id: 1 }, now: { url: LIVE, track: {} } } : {}) });
      api = (u) => (done.push('api ' + u), OK ? Promise.resolve({ sc_result: { title: 'T' } }) : Promise.reject(new Error('offline')));
      errText = (e) => e.message; render = () => done.push('render'); renderSidebar = () => {}; dcRenderBar = () => {};
      dcPoll = () => done.push('poll'); loadLikes = () => done.push('likes');
      dcKey('Shift+KeyA', false); 0`);
    await new Promise((r) => setTimeout(r, 10));
    return { done: [...done], said: [...said] };
  };
  for (const p of OSES) {
    let r = await run(p, "playlist", "u", true);
    assert.deepStrictEqual(r.done, ["api /api/sc/remove", "render"], p);
    assert.deepStrictEqual(r.said, ["Removed “T”"], p);
    r = await run(p, "playlist", "v", true);
    assert.deepStrictEqual(r.done, ["poll"], p);
    assert.deepStrictEqual(r.said, ["Couldn’t confirm which track is playing. Check the bar and press the key again"], p);
    r = await run(p, "playlist", "u", false);
    assert.deepStrictEqual(r.said, ["Couldn’t remove it: offline"], p);
    assert.ok(r.done.includes("poll") && !r.done.includes("render"), p + " " + r.done);
    r = await run(p, "likes", "u", true);
    assert.deepStrictEqual(r.done, ["api /api/sc/remove", "render", "likes"], p);
  }
});

testAsync("a Remove waiting for SoundCloud's answer is dropped when the playlist or the bar changes under it", async () => {
  const RECHECK = "Couldn’t confirm which track is playing. Check the bar and press the key again";
  const player = fs.readFileSync(path.join(ROOT, "web/player.js"), "utf8");
  /** one Shift+A with the status reply held back; meanwhile: what happens before it comes; fail: how the removal answers;
   *  before: what happens ahead of the key press (a player request made there gets no answer) */
  const run = async (p, where, meanwhile = "", fail = "", before = "") => {
    const { pg, said } = kaSetup(p, undefined, where, "cue", { real: true }), sent = [];
    vm.runInContext(player, pg.ctx, { filename: "web/player.js" });
    pg.ctx.sent = sent;
    pg.run(`var REPLY = null, seen = true;
      fetch = (u) => u === '/api/sc/status' ? new Promise((r) => { REPLY = () => r({ json: () => ({ available: true, session: 'in',
        signed_in: true, me: { id: 1 }, now: { url: 'u', track: {} } }) }); })
        : u === '/api/sc/player' && ${!!before} ? new Promise(() => {}) : Promise.resolve({ json: () => ({}) });
      api = (u, body) => (sent.push([u, body]), ${fail ? `Promise.reject(Object.assign(new Error('x'), { code: '${fail}' }))` : "Promise.resolve({ sc_result: { title: 'T' } })"});
      document.querySelector = (s) => s === '#player' ? { getClientRects: () => (seen ? [{}] : []) } : null;
      plEnsure = () => ({ play: () => Promise.resolve(), paused: false }); plSync = () => {}; plRender = () => {};
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; scBarRender = () => {};
      dcPoll = () => {}; dcTicker = () => {}; document.querySelectorAll = () => [];
      ${before}; dcKey('Shift+KeyA', false); ${meanwhile}; REPLY(); 0`);
    await new Promise((r) => setTimeout(r, 10));
    pg.run("clearTimeout(DC.pollSoon); clearTimeout(DC.markSoon); 0");
    return { sent: clone(sent), said: [...said] };
  };
  for (const p of OSES) {
    // nothing changes: the removal goes, and names the playlist and the track the key was pressed for
    let r = await run(p, "playlist");
    assert.deepStrictEqual(r.sent, [["/api/sc/remove", { url: "u", lib: "a", link: "link", playing: "u" }]], p);
    // a seek or a next that was answered before the key press holds nothing back
    r = await run(p, "discover", "", "", "DC.epoch = 5; DC.stepping = false");
    assert.strictEqual(r.sent.length, 1, p);
    // next or previous still on its way at the key press
    for (const step of ["dcKey('KeyN', false)", "dcKey('KeyP', false)"]) {
      r = await run(p, "discover", "", "", step);
      assert.deepStrictEqual(r.sent, [], p + ": " + step);
      assert.deepStrictEqual(r.said, [RECHECK], p + ": " + step);
    }
    // another playlist picked, or its link changed, while the status was asked: a new press would act on that one
    for (const [name, meanwhile] of [
      ["another playlist picked", "DATA = { active: 'b' }"],
      ["the playlist's link changed", "DATA = { active: 'a', libraries: [{ id: 'a', url: 'new link' }] }"],
    ]) {
      r = await run(p, "playlist", meanwhile);
      assert.deepStrictEqual(r.sent, [], p + ": " + name);
      assert.deepStrictEqual(r.said, ["The active playlist changed, so nothing was removed"], p + ": " + name);
    }
    for (const [name, meanwhile] of [
      ["Next pressed", "dcKey('KeyN', false)"],
      ["Previous pressed", "dcKey('KeyP', false)"],
      ["a file from disk takes the bar", "playFile('/tmp/sine.wav', 'sine')"],
      ["a clicked cover starting", "scPlayBg('v')"],
      ["the playing bar closed", "SC.now.playing = true; scBarClose()"],
      ["Track analysis hides the bar", "PAGE = 'keys'; seen = false"],
    ]) {
      r = await run(p, "playlist", meanwhile);
      assert.deepStrictEqual(r.sent, [], p + ": " + name);
      assert.deepStrictEqual(r.said, [RECHECK], p + ": " + name);
    }
    // the switch reached the server first: it refuses, and the page says nothing was removed
    r = await run(p, "playlist", "", "library_changed");
    assert.deepStrictEqual(r.said, ["The active playlist changed, so nothing was removed"], p);
    // SoundCloud's own page moved on to another track first: nothing was removed, press again
    r = await run(p, "playlist", "", "track_changed");
    assert.deepStrictEqual(r.said, [RECHECK], p);
  }
});

testAsync("after a Remove on Collection the file loses the playlist's badge and leaves its filter", async () => {
  for (const p of OSES) {
    const { pg } = kaSetup(p, undefined, "collection", "cue", { real: true });
    loadCollectionPage(pg);
    pg.run(`fetch = () => Promise.resolve({ json: () => ({ available: true, session: 'in', signed_in: true, me: { id: 1 }, now: { url: 'u', track: {} } }) });
      COLL = { roots: [], files: [{ in: [{ lib: 'a' }] }] };
      api = (u) => Promise.resolve(u === '/api/collection/view' ? { roots: [], files: [{ in: [] }] } : { sc_result: { title: 'T' } });
      render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {};
      dcKey('Shift+KeyA', false); 0`);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepStrictEqual(pg.run("COLL.files[0].in"), [], p);
    assert.strictEqual(pg.run("COLL.files.filter((f) => coIn(f, 'lib:a')).length"), 0, p);
  }
});

/** the Collection page with the shared list and file parts it is built on */
function loadCollectionPage(pg) {
  for (const f of ["web/pages/filekit.js", "web/pages/extras.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), pg.ctx, { filename: f });
}

/** a Discover page whose requests wait to be answered by hand: `asked` lists them in order, each with answer(value) */
const heldPage = (p, where, file) => {
  const { pg, said } = kaSetup(p, undefined, where, "cue", { real: true }), asked = [];
  // what the page only tells the SoundCloud side (dcUndoTell) is answered at once: no read or write of these tests
  pg.ctx.held = (url) => url === "/api/sc/undokey" ? Promise.resolve({ ok: true }) : new Promise((answer) => asked.push({ url, answer }));
  // kaSetup has loaded the shared list parts (web/listkit.js) already: each file once
  if (file === "web/pages/extras.js") loadCollectionPage(pg);
  else if (file) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), pg.ctx, { filename: file });
  pg.run(`SC.me = { id: 1 };
    var STATUS = (inList, liked = false) => ({ available: true, session: 'in', signed_in: true, me: { id: 1 }, can: { ok: true },
      now: { url: 'u', in_playlist: inList, liked, track: {} } });
    fetch = (u) => held(u).then((v) => ({ json: () => v }));
    // a write answers the whole view: with its playlist still open (Add and Remove need one, DATA.active)
    api = (u, b) => held(u, b).then((v) => v && typeof v === 'object' && 'sc_result' in v && !('active' in v) ? { active: 'a', libraries: [{ id: 'a', url: 'link' }], ...v } : v);
    errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcTicker = () => {}; 0`);
  const settle = () => new Promise((r) => setTimeout(r, 10));
  /** answer the oldest request to url that still waits */
  const answer = async (url, value) => {
    const i = asked.findIndex((a) => a.url === url);
    assert.ok(i >= 0, "nothing asked " + url + " (" + asked.map((a) => a.url) + ")");
    asked.splice(i, 1)[0].answer(clone(value));
    await settle();
  };
  /** one removal by the key: its status check, then the write */
  const remove = async () => {
    pg.run("dcKey('Shift+KeyA', false); 0");
    const check = asked.map((a) => a.url).lastIndexOf("/api/sc/status");   // the newest one: a poll may wait before it
    asked.splice(check, 1)[0].answer(pg.run("STATUS(true)"));
    await settle();
    await answer("/api/sc/remove", { sc_result: { title: "T" } });
  };
  return { pg, said, asked, answer, remove, settle };
};

testAsync("a likes or Collection read from before a Remove does not bring the track back", async () => {
  const likes = (...ids) => ({ tracks: ids.map((id) => ({ id })) });
  const files = (...libs) => ({ roots: [], files: [{ in: libs.map((lib) => ({ lib })) }] });
  for (const p of OSES) {
    for (const where of ["likes", "playlist"]) {
      const h = heldPage(p, where, "web/pages/likes.js");
      h.pg.run("loadLikes(); 0");
      await h.remove();
      if (where === "likes") {
        // the old read answers last: the new one was started in spite of it, and stays
        h.asked.reverse();
        await h.answer("/api/sc/likes", likes(902));
        await h.answer("/api/sc/likes", likes(901, 902));
        assert.deepStrictEqual(h.pg.run("LIKES.tracks.map((t) => t.id)"), [902], p);
      } else {
        await h.answer("/api/sc/likes", likes(901, 902));
        assert.strictEqual(h.pg.run("LIKES"), null, p);   // read again when the page is shown
      }
    }
    for (const where of ["collection", "playlist"]) {
      const h = heldPage(p, where, "web/pages/extras.js");
      h.pg.run("COLL = { roots: [], files: [{ in: [{ lib: 'a' }] }] }; var DONE = false; loadCollection({ quiet: true }).then(() => { DONE = true; }); 0");
      await h.remove();
      const old = h.asked.shift();
      assert.strictEqual(old.url, "/api/collection/view", p + " " + where);
      // the old read answers first here: its caller waits for the newer one
      old.answer(files("a"));
      await h.settle();
      assert.strictEqual(h.pg.run("DONE"), false, p + " " + where);
      await h.answer("/api/collection/view", files());
      assert.deepStrictEqual(h.pg.run("[DONE, COLL_BUSY, COLL.files.filter((f) => coIn(f, 'lib:a')).length]"), [true, false, 0], p + " " + where);
      // and when it answers last, it writes nothing
      h.pg.run("loadCollection({ quiet: true }); loadCollection({ quiet: true }); 0");
      h.asked.reverse();
      await h.answer("/api/collection/view", files());
      await h.answer("/api/collection/view", files("a"));
      assert.deepStrictEqual(h.pg.run("[COLL_BUSY, COLL.files[0].in]"), [false, []], p + " " + where);
    }
  }
});

testAsync("a status poll from before a Remove, Add or Like does not bring the old state back", async () => {
  for (const p of OSES) {
    // Remove, then A puts the track back at once
    let h = heldPage(p, "playlist");
    h.pg.run("dcPoll(); 0");
    await h.remove();
    await h.answer("/api/sc/status", h.pg.run("STATUS(true)"));
    assert.strictEqual(h.pg.run("SC.now.in_playlist"), false, p);
    h.pg.run("dcKey('KeyA', false); 0");
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/add"], p);
    // Add
    h = heldPage(p, "playlist");
    h.pg.run("SC.now.in_playlist = false; dcPoll(); dcKey('KeyA', false); 0");
    await h.answer("/api/sc/add", { sc_result: {} });
    await h.answer("/api/sc/status", h.pg.run("STATUS(false)"));
    assert.strictEqual(h.pg.run("SC.now.in_playlist"), true, p);
    // the heart
    h = heldPage(p, "playlist");
    h.pg.run("dcPoll(); dcKey('KeyL', false); 0");
    await h.answer("/api/sc/like", { sc_like: {} });
    await h.answer("/api/sc/status", h.pg.run("STATUS(true, false)"));
    assert.strictEqual(h.pg.run("SC.now.liked"), true, p);
  }
});

testAsync("a removal by the key can be undone, from its toast or the system's undo key, and every outcome is said", async () => {
  /** a page with the real dcSet and dcRemoveLive; api answers ANSWER (an object, or {code} to fail with that code),
   *  the status says inList; `log`: what was asked of the server and what was said, with an action's label */
  const setup = (p, where = "playlist") => {
    const { pg, heard } = kaSetup(p, undefined, where, "cue", { real: true }), log = [];
    pg.ctx.log = log;
    pg.run(`var ANSWER = { sc_result: { title: 'T', at: 3 } }, IN_LIST = true, TRACK = {};
      fetch = (u) => Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
        me: { id: 1 }, can: { ok: true }, now: { url: 'u', in_playlist: IN_LIST, track: TRACK } } : {}) });
      api = (u, body) => (log.push(['api', u, JSON.parse(JSON.stringify(body))]),
        ANSWER.code ? Promise.reject(Object.assign(new Error('x'), { code: ANSWER.code }))
          : Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], ...JSON.parse(JSON.stringify(ANSWER)) }));   // the view, with the same playlist
      toast = (msg, isErr, ms, action) => { log.push(['said', msg].concat(action ? [action.label] : [])); if (action) LAST_ACTION = action; };
      var LAST_ACTION = null;
      inboxChanged = () => log.push(['inbox']);
      SC.me = { id: 1 };
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
    const settle = () => new Promise((r) => setTimeout(r, 10));
    const shiftA = async () => { fireKey(heard, "Shift+KeyA"); await settle(); };
    const take = () => { const l = clone(log); log.length = 0; return l; };
    return { pg, heard, settle, shiftA, take };
  };
  for (const p of OSES) {
    const UNDO = PRIM[p] + "+KeyZ";
    // the fresh status says the track is not there any more: no write, and it says so
    let h = setup(p);
    h.pg.run("IN_LIST = false; 0");
    await h.shiftA();
    assert.deepStrictEqual(h.take(), [["said", "Not in the playlist"]], p);
    // the fresh status could not tell which track it is (a repaired link naming another one): press again, not "not there"
    h = setup(p);
    h.pg.run("IN_LIST = false; TRACK = null; 0");
    await h.shiftA();
    assert.deepStrictEqual(h.take(), [["said", "Couldn’t confirm which track is playing. Check the bar and press the key again"]], p);
    // a write still under way: the key says to wait
    h = setup(p);
    h.pg.run("DC.busy = true; 0");
    await h.shiftA();
    assert.deepStrictEqual(h.take(), [["said", "Still saving the last change. Try again in a moment"]], p);
    // the server refuses: another playlist active, another track in SoundCloud's player
    for (const [code, text] of [["library_changed", "The active playlist changed, so nothing was removed"],
      ["track_changed", "Couldn’t confirm which track is playing. Check the bar and press the key again"]]) {
      h = setup(p);
      h.pg.run(`ANSWER = { code: '${code}' }; 0`);
      await h.shiftA();
      assert.deepStrictEqual(h.take(), [["api", "/api/sc/remove", { url: "u", lib: "a", link: "link", playing: "u" }], ["said", text]], p + " " + code);
      assert.strictEqual(h.pg.run("DC.undo"), null, p + " " + code);
    }
    // removed: the toast offers Undo, Downloads looks again
    h = setup(p);
    await h.shiftA();
    assert.deepStrictEqual(h.take(), [["api", "/api/sc/remove", { url: "u", lib: "a", link: "link", playing: "u" }], ["inbox"], ["said", "Removed “T”", "Undo"]], p);
    // the system's undo key puts it back at its place, without a like
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take(), [["api", "/api/sc/add", { url: "u", lib: "a", link: "link", like: false, at: 3 }], ["inbox"], ["said", "Put “T” back"]], p);
    // once only
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p);
    // the toast's Undo does the same
    await h.shiftA();
    h.take();
    h.pg.run("LAST_ACTION.onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.take()[0], ["api", "/api/sc/add", { url: "u", lib: "a", link: "link", like: false, at: 3 }], p);
    // the offer ends with its time (7 s): later the key is not ours and the button does nothing
    await h.shiftA();
    h.take();
    assert.ok(h.pg.run("DC.undo.until > Date.now() && DC.undo.until <= Date.now() + 7000"), p);
    h.pg.run("DC.undo.until = Date.now() - 1; 0");
    assert.strictEqual(h.pg.run(`dcKey(${JSON.stringify(UNDO)}, false)`), false, p);
    h.pg.run("LAST_ACTION.onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": after the offer's time");
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    h.pg.run("SC.now.in_playlist = true; 0");
    // the undo key is the one the layout calls Z, wherever it is
    for (const [letter, code, ours, why] of UNDO_KEYS) {
      await h.shiftA();
      h.take();
      fireKey(h.heard, PRIM[p] + "+" + code, false, letter);
      await h.settle();
      assert.deepStrictEqual(h.take().map((x) => x[1]).slice(0, 1), ours ? ["/api/sc/add"] : [], p + ": " + why);
      h.pg.run("dcUndoDrop(); SC.now.in_playlist = true; 0");
    }
    // typed in a field, the undo key is the field's; a held one does nothing
    await h.shiftA();
    h.take();
    h.pg.run("document.activeElement = { tagName: 'INPUT' }; 0");
    fireKey(h.heard, UNDO);
    fireKey(h.heard, UNDO, true);
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p);
    h.pg.run("document.activeElement = null; 0");
    fireKey(h.heard, UNDO, true);
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": held");
    // forwarded from the SoundCloud page (dcKey) it acts as the key does
    assert.strictEqual(h.pg.run(`dcKey(${JSON.stringify(UNDO)}, false)`), true, p);
    await h.settle();
    assert.deepStrictEqual(h.take().map((x) => x.slice(0, 2)), [["api", "/api/sc/add"], ["inbox"], ["said", "Put “T” back"]], p);
    assert.strictEqual(h.pg.run(`dcKey(${JSON.stringify(UNDO)}, false)`), false, p);
    // the undo refused because the playlist changed, or failing otherwise
    for (const [code, said] of [["library_changed", ["said", "The active playlist changed, so the track wasn’t put back"]],
      ["sc_offline", ["said", "Couldn’t undo: x", "Undo"]]]) {
      h.pg.run("ANSWER = { sc_result: { title: 'T', at: 3 } }; SC.now.in_playlist = true; 0");   // the bar again, after a failed undo
      await h.shiftA();
      h.take();
      h.pg.run(`ANSWER = { code: '${code}' }; 0`);
      fireKey(h.heard, UNDO);
      await h.settle();
      assert.deepStrictEqual(h.take().pop(), said, p + " " + code);
      if (code === "library_changed") assert.strictEqual(h.pg.run("DC.undo"), null, p + " " + code);
    }
    // a failed Undo is offered again: the key sends the same add once more
    assert.ok(h.pg.run("DC.undo.until > Date.now() && DC.undo.until <= Date.now() + 7000"), p + ": offered again");
    h.pg.run("ANSWER = { sc_result: { title: 'T', at: 3 } }; 0");
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take(), [["api", "/api/sc/add", { url: "u", lib: "a", link: "link", like: false, at: 3 }], ["inbox"], ["said", "Put “T” back"]], p);
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    // ... for its own 7 seconds only
    h.pg.run("SC.now.in_playlist = true; 0");
    await h.shiftA();
    h.pg.run("ANSWER = { code: 'sc_offline' }; 0");
    fireKey(h.heard, UNDO);
    await h.settle();
    h.take();
    h.pg.run("DC.undo.until = Date.now() - 1; 0");
    assert.strictEqual(h.pg.run(`dcKey(${JSON.stringify(UNDO)}, false)`), false, p + ": after the second offer's time");
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p);
    // signed in as someone else since: not undone, and no longer offered
    h.pg.run("ANSWER = { sc_result: { title: 'T', at: 3 } }; SC.now.in_playlist = true; 0");
    await h.shiftA();
    h.take();
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.who"), "1", p);
    h.pg.run("SC.me = { id: 2 }; 0");
    assert.strictEqual(h.pg.run(`dcKey(${JSON.stringify(UNDO)}, false)`), false, p);
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    h.pg.run("SC.me = { id: 1 }; SC.now.in_playlist = true; 0");
    // another write drops the offer
    await h.shiftA();
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.at"), 3, p);
    h.pg.run("dcSet('w', true); 0");
    await h.settle();
    h.take();
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": after another write");
    // a Like in between: the removal can no longer be undone
    h.pg.run("SC.now.in_playlist = true; 0");
    await h.shiftA();
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.at"), 3, p);
    h.pg.run("dcLike('u', true); 0");
    await h.settle();
    h.take();
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": after a Like");
    // the toast's Undo after a change of account: nothing sent, the offer gone
    h.pg.run("SC.now.in_playlist = true; 0");
    await h.shiftA();
    h.take();
    const button = h.pg.run("LAST_ACTION");
    assert.ok(button, p);
    h.pg.run("SC.me = { id: 2 }; LAST_ACTION.onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": another account");
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    h.pg.run("SC.me = { id: 1 }; 0");
    // the Undo button of an earlier removal undoes nothing, and its toast goes once a newer removal takes the offer
    h = setup(p);
    h.pg.run(`var SHOWN = true, BTN = { isConnected: true, closest: () => ({ classList: { remove: () => { SHOWN = false; } } }) };
      document.querySelector = (q) => q === '#toast .toast-act' ? BTN : q === '#player' ? { getClientRects: () => [{}] } : null; 0`);
    await h.shiftA();
    h.pg.run("var FIRST = LAST_ACTION; SC.now.in_playlist = true; 0");
    await h.shiftA();
    assert.strictEqual(h.pg.run("SHOWN"), false, p + ": the first removal's toast still offers Undo");
    h.take();
    h.pg.run("FIRST.onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.take(), [], p + ": an earlier removal's button");
    h.pg.run("LAST_ACTION.onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.take()[0].slice(0, 2), ["api", "/api/sc/add"], p);
    // an add that changed nothing (already there) keeps the last removal undoable, from the bar and from other pages
    h = setup(p);
    await h.shiftA();
    h.pg.run("ANSWER = { sc_result: { title: 'W', unchanged: true } }; SC.can = { ok: true }; dcSet('w', true); 0");
    await h.settle();
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.url"), "u", p + ": dcSet");
    h.pg.run("scAddUrl('w'); 0");
    await h.settle();
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.url"), "u", p + ": scAddUrl");
    // ... and one that wrote ends it
    h.pg.run("ANSWER = { sc_result: { title: 'W' } }; scAddUrl('w'); 0");
    await h.settle();
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    // an add that changed nothing says the track is there already, not Added: from the Discover bar and from other pages
    for (const [likes, text] of [[false, "Already in the playlist"], [true, "Already in your Likes"]]) {
      h = setup(p);
      h.pg.run(`ANSWER = { sc_result: { title: 'W', unchanged: true } }; SC.can = { ok: true, likes: ${likes} };
        dcToast = (msg) => (log.push(['bar', msg]), true); dcSet('w', true); 0`);
      await h.settle();
      assert.deepStrictEqual(h.take().pop(), ["bar", text], p + ": dcSet");
      h.pg.run("scAddUrl('w'); 0");
      await h.settle();
      assert.deepStrictEqual(h.take().pop(), ["said", text], p + ": scAddUrl");
    }
    // an Undo of a track already put back meanwhile says it is there, not that it was put back
    h = setup(p);
    await h.shiftA();
    h.pg.run("ANSWER = { sc_result: { title: 'T', unchanged: true } }; 0");
    fireKey(h.heard, UNDO);
    await h.settle();
    assert.deepStrictEqual(h.take().pop(), ["said", "Already in the playlist"], p);
    // the server wrote nothing (not there): said so, and no Undo
    h = setup(p);
    h.pg.run("ANSWER = { sc_result: { title: 'T', unchanged: true } }; 0");
    await h.shiftA();
    assert.deepStrictEqual(h.take().pop(), ["said", "Not in the playlist"], p);
    assert.strictEqual(h.pg.run("DC.undo"), null, p);
    // a Likes library says Likes
    h = setup(p);
    h.pg.run("ANSWER = { sc_result: { title: 'T', unchanged: true } }; SC.can = { ok: true, likes: true }; 0");
    h.pg.run("dcSet('u', false); 0");
    await h.settle();
    assert.deepStrictEqual(h.take().pop(), ["said", "Not in your Likes"], p);
  }
});

testAsync("on a Likes library the remove key asks the server, though DJ HQ's list lacks the track", async () => {
  for (const p of OSES) {
    const { pg, heard } = kaSetup(p, undefined, "playlist", "cue", { real: true }), log = [], settle = () => new Promise((r) => setTimeout(r, 10));
    pg.ctx.log = log;
    pg.run(`SC.me = { id: 1 }; SC.can = { ok: true, likes: true }; SC.now.in_playlist = false;
      var ANSWER = { sc_result: { title: 'T' } };
      fetch = (u) => Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
        me: { id: 1 }, can: { ok: true, likes: true }, now: { url: 'u', in_playlist: false, liked: true, track: {} } } : {}) });
      api = (u, body) => (log.push(['api', u, JSON.parse(JSON.stringify(body))]),
        Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], ...JSON.parse(JSON.stringify(ANSWER)) }));
      toast = (msg, isErr, ms, action) => log.push(['said', msg].concat(action ? [action.label] : []));
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
    const sent = ["api", "/api/sc/remove", { url: "u", lib: "a", link: "link", playing: "u" }];
    fireKey(heard, "Shift+KeyA");
    await settle();
    assert.deepStrictEqual(clone(log), [sent, ["said", "Removed “T”", "Undo"]], p);
    // the account does not like it either: the server says so, and nothing is offered
    log.length = 0;
    pg.run("dcUndoDrop(); SC.now.in_playlist = false; ANSWER = { sc_result: { title: 'T', unchanged: true } }; 0");
    fireKey(heard, "Shift+KeyA");
    await settle();
    assert.deepStrictEqual(clone(log), [sent, ["said", "Not in your Likes"]], p);
    assert.strictEqual(pg.run("DC.undo"), null, p);
    // sent, but nothing says the account liked it: said as removed, with no Undo
    log.length = 0;
    pg.run("SC.now.in_playlist = false; ANSWER = { sc_result: { title: 'T', unsure: true } }; 0");
    fireKey(heard, "Shift+KeyA");
    await settle();
    assert.deepStrictEqual(clone(log), [sent, ["said", "Removed “T”"]], p);
    assert.strictEqual(pg.run("DC.undo"), null, p);
  }
});

testAsync("on a Likes library Add comes back, in the bar and on its keys, once the account no longer likes the track", async () => {
  for (const p of OSES) {
    // DJ HQ's list still has the track; liked: what the status knows of the account (null: its list can't tell)
    for (const key of ["KeyA", "KeyL"]) {
      for (const [liked, offered] of [[false, true], [true, false], [null, false]]) {
        const { pg, heard } = kaSetup(p, undefined, "playlist", "cue", { real: true }), log = [], why = `${p} ${key} liked ${liked}`;
        pg.ctx.log = log;
        pg.run(`SC.me = { id: 1 }; SC.can = { ok: true, likes: true }; SC.now.in_playlist = true; SC.now.liked = ${liked};
          api = (u) => (log.push(u), Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], sc_result: { title: 'T' } }));
          dcToast = (msg) => (log.push(msg), true); toast = (msg) => log.push(msg); linkBtn = () => '';
          errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
        const bar = () => pg.run("dcActsHtml(SC.now, false)");
        assert.deepStrictEqual([bar().includes("dcSet('u',true)"), bar().includes('class="dc-in"')], [offered, !offered], why + ": the bar");
        fireKey(heard, key);
        await new Promise((r) => setTimeout(r, 10));
        assert.deepStrictEqual(clone(log), offered ? ["/api/sc/add", "Added “T”. It’s in Missing now"] : ["Already in your Likes"], why);
        assert.ok(bar().includes('class="dc-in"'), why + ": in after it");
      }
    }
  }
});

testAsync("on Discover a removal's Undo is in the bar's message line, above the SoundCloud view", async () => {
  for (const p of OSES) {
    const { pg, heard } = kaSetup(p, undefined, "discover", "cue", { real: true }), log = [];
    pg.ctx.log = log;
    pg.run(`DC.active = true; SC.me = { id: 1 };
      fetch = (u) => Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
        me: { id: 1 }, can: { ok: true }, now: { url: 'u', in_playlist: true, track: {} } } : {}) });
      api = (u, body) => (log.push(['api', u, JSON.parse(JSON.stringify(body))]),
        Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], sc_result: { title: 'T', at: 3 } }));
      var GLOBAL = [];
      toast = (msg, isErr, ms, action) => { if (!action && PAGES[PAGE].toast(msg, isErr, ms)) return; GLOBAL.push([msg, action ? action.label : null]); };
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
    fireKey(heard, "Shift+KeyA");
    await new Promise((r) => setTimeout(r, 10));
    assert.deepStrictEqual(pg.run("GLOBAL"), [], p + ": nothing went to the toast under the view");
    assert.deepStrictEqual(pg.run("[DC.msg.text, DC.msg.action.label]"), ["Removed “T”", "Undo"], p);
    const html = pg.run("dcMsgHtml()");
    assert.ok(html.includes('onclick="dcMsgAct()"') && html.includes(">Undo</button>") && html.includes("Removed “T”"), html);
    pg.run("clearTimeout(DC.msgTimer); dcMsgAct(); 0");
    await new Promise((r) => setTimeout(r, 10));
    assert.deepStrictEqual(clone(log).map((x) => x.slice(0, 2)), [["api", "/api/sc/remove"], ["api", "/api/sc/add"]], p);
    assert.deepStrictEqual(clone(log[1][2]), { url: "u", lib: "a", link: "link", like: false, at: 3 }, p);
    assert.strictEqual(pg.run("DC.msg && DC.msg.text"), "Put “T” back", p);
    assert.strictEqual(pg.run("DC.msg.action"), null, p);
    pg.run("clearTimeout(DC.msgTimer); 0");
    // another write while the line still offers Undo: its button goes
    pg.run("SC.now.in_playlist = true; 0");
    fireKey(heard, "Shift+KeyA");
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(pg.run("DC.msg.action.label"), "Undo", p);
    pg.run("dcUndoDrop(); 0");
    assert.ok(!pg.run("dcMsgHtml()").includes("dcMsgAct"), p);
    pg.run("clearTimeout(DC.msgTimer); 0");
  }
});

testAsync("an Add or a heart that fails is said on every page: in the Discover bar there, as a toast elsewhere", async () => {
  for (const p of OSES) {
    for (const [page, where] of [["playlist", "toast"], ["discover", "bar"]]) {
      const { pg } = kaSetup(p, undefined, page, "cue", { real: true }), why = `${p} ${page}`;
      pg.run(`DC.active = ${page === "discover"}; SC.me = { id: 1 }; SC.can = { ok: true };
        api = () => Promise.reject(Object.assign(new Error('x'), { code: 'sc_status' }));
        var TOASTS = [];
        toast = (msg, isErr, ms, action) => { if (!action && PAGES[PAGE] && PAGES[PAGE].toast(msg, isErr, ms)) return; TOASTS.push([msg, !!isErr]); };
        errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
      const said = () => clone(pg.run(where === "bar" ? "DC.msg ? [[DC.msg.text, DC.msg.err]] : []" : "TOASTS"));
      for (const [call, text] of [["dcSet('u', true)", "Couldn’t add the track: x"], ["dcLike('u', true)", "Couldn’t like the track: x"]]) {
        pg.run("TOASTS.length = 0; clearTimeout(DC.msgTimer); DC.msg = null; 0");
        pg.run(call + "; 0");
        await new Promise((r) => setTimeout(r, 10));
        assert.strictEqual(said().length, 1, `${why} ${call}: ${JSON.stringify(said())}`);
        assert.strictEqual(said()[0][1], true, `${why} ${call}`);
      }
      pg.run("clearTimeout(DC.msgTimer); 0");
    }
  }
});

testAsync("a Like pressed while a Remove is being checked: the removal says to wait instead of doing nothing", async () => {
  for (const p of OSES) {
    const h = heldPage(p, "playlist");
    h.pg.run("dcKey('Shift+KeyA', false); dcKey('KeyL', false); 0");
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/status", "/api/sc/like"], p);
    await h.answer("/api/sc/status", h.pg.run("STATUS(true)"));
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/like"], p + ": a removal was sent");
    assert.deepStrictEqual([...h.said], ["Still saving the last change. Try again in a moment"], p);
  }
});

testAsync("an Undo still on its way is not sent twice, and one called off meanwhile is not offered again", async () => {
  for (const p of OSES) {
    const key = `dcKey(${JSON.stringify(PRIM[p] + "+KeyZ")}, false)`;
    /** a removal, then its Undo whose add is still out */
    const going = async () => {
      const h = heldPage(p, "playlist");
      await h.remove();
      // before the key: dcSet takes the toast to say with when it starts
      h.pg.run("dcPoll = () => {}; var SAID = []; toast = (msg, isErr, ms, action) => SAID.push([msg, action ? action.label : null]); 0");
      assert.strictEqual(h.pg.run(key), true, p);
      assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/add"], p);
      return h;
    };
    const fail = async (h) => {
      h.asked.shift().answer(Promise.reject(Object.assign(new Error("x"), { code: "sc_offline" })));
      await h.settle();
    };
    let h = await going();
    assert.strictEqual(h.pg.run(key), true, p);
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/add"], p + ": sent twice");
    assert.deepStrictEqual(clone(h.pg.run("SAID")), [["Still saving the last change. Try again in a moment", null]], p);
    // its time running out while the add is out does not end it
    h.pg.run("DC.undo.until = Date.now() - 1; 0");
    assert.strictEqual(h.pg.run(key), true, p);
    await fail(h);
    assert.deepStrictEqual(clone(h.pg.run("SAID.pop()")), ["Couldn’t undo: x", "Undo"], p);
    assert.ok(h.pg.run("DC.undo && !DC.undo.going && DC.undo.until > Date.now()"), p);
    // called off by another write, or by another account, before the failure
    for (const [off, why] of [["dcUndoDrop()", "another write"], ["SC.me = { id: 2 }", "another account"]]) {
      h = await going();
      h.pg.run(off + "; 0");
      await fail(h);
      assert.deepStrictEqual(clone(h.pg.run("SAID.pop()")), ["Couldn’t undo: x", null], p + ": " + why);
      assert.strictEqual(h.pg.run("DC.undo"), null, p + ": " + why);
    }
  }
});

testAsync("the toast of a failed Undo keeps its reason when its button goes", async () => {
  for (const p of OSES) {
    const h = heldPage(p, "playlist");
    h.pg.run(`var SHOWN = true, BUTTON = true, BTN = { isConnected: true, remove: () => { BUTTON = false; },
        closest: () => ({ classList: { remove: () => { SHOWN = false; } } }) };
      document.querySelector = (q) => q === '#toast .toast-act' ? BTN : q === '#player' ? { getClientRects: () => [{}] } : null; 0`);
    await h.remove();
    h.pg.run(`dcPoll = () => {}; dcKey(${JSON.stringify(PRIM[p] + "+KeyZ")}, false); SHOWN = true; 0`);
    h.asked.shift().answer(Promise.reject(Object.assign(new Error("x"), { code: "sc_offline" })));
    await h.settle();
    h.pg.run("dcUndoDrop(); 0");   // as when the next status says the account is signed out (scTake)
    assert.deepStrictEqual(clone(h.pg.run("[SHOWN, BUTTON, DC.undo]")), [true, false, null], p);
  }
});

testAsync("on Discover a failed Undo is said in the bar's message line, with Undo again", async () => {
  for (const p of OSES) {
    const { pg, heard } = kaSetup(p, undefined, "discover", "cue", { real: true }), settle = () => new Promise((r) => setTimeout(r, 10));
    pg.run(`DC.active = true; SC.me = { id: 1 };
      var FAIL = false, ADDS = 0;
      fetch = (u) => Promise.resolve({ json: () => (u === '/api/sc/status' ? { available: true, session: 'in', signed_in: true,
        me: { id: 1 }, can: { ok: true }, now: { url: 'u', in_playlist: true, track: {} } } : {}) });
      api = (u) => (u === '/api/sc/add' && ADDS++, FAIL ? Promise.reject(Object.assign(new Error('x'), { code: 'sc_offline' }))
        : Promise.resolve({ active: 'a', libraries: [{ id: 'a', url: 'link' }], sc_result: { title: 'T', at: 3 } }));
      errText = (e) => e.message; render = () => {}; renderSidebar = () => {}; dcRenderBar = () => {}; dcPoll = () => {}; dcTicker = () => {}; 0`);
    fireKey(heard, "Shift+KeyA");
    await settle();
    pg.run("FAIL = true; clearTimeout(DC.msgTimer); dcMsgAct(); 0");
    await settle();
    assert.deepStrictEqual(clone(pg.run("[DC.msg.text, DC.msg.err, DC.msg.action.label]")), ["Couldn’t undo: x", true, "Undo"], p);
    pg.run("FAIL = false; clearTimeout(DC.msgTimer); dcMsgAct(); 0");
    await settle();
    assert.deepStrictEqual(clone(pg.run("[ADDS, DC.msg.text, DC.msg.action, DC.undo]")), [2, "Put “T” back", null, null], p);
    pg.run("clearTimeout(DC.msgTimer); 0");
  }
});

testAsync("a likes read from before the Undo of a removal does not hide the track again", async () => {
  const likes = (...ids) => ({ tracks: ids.map((id) => ({ id })) });
  for (const p of OSES) {
    const h = heldPage(p, "likes", "web/pages/likes.js");
    await h.remove();   // on Your Likes: the list is read again (the read held)
    h.pg.run(`dcKey(${JSON.stringify(PRIM[p] + "+KeyZ")}, false); 0`);
    await h.answer("/api/sc/add", { sc_result: { title: "T" } });   // the undo: read again too
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/likes", "/api/sc/likes"], p);
    await h.answer("/api/sc/likes", likes(902));   // the read from before the undo answers first
    assert.notDeepStrictEqual(h.pg.run("LIKES && LIKES.tracks.map((t) => t.id)"), [902], p);
    await h.answer("/api/sc/likes", likes(901, 902));
    assert.deepStrictEqual(h.pg.run("LIKES.tracks.map((t) => t.id)"), [901, 902], p);
  }
});

// ---------------- Track analysis' deck: a cue's loop and Listen on a suggested cue ----------------

/** an audio element as far as the deck uses one: a new `src` forgets the length, `meta()` brings it */
const fakeAudio = () => {
  let waiting = [];
  return {
    paused: true, currentTime: 0, duration: NaN,
    set src(_url) { this.currentTime = 0; this.duration = NaN; this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
    addEventListener(type, fn) { if (type === "loadedmetadata") waiting.push(fn); },   // `once` ones, all of them here
    meta(sec = 600) { this.duration = sec; const l = waiting; waiting = []; for (const fn of l) fn(); },
  };
};
/** Track analysis with 'a.wav' (600 s, a hand grid of 128 BPM) open, loaded and paused; `frame` runs the deck's
 *  animation frame once */
const deckSetup = () => {
  const { pg, heard } = kaSetup("win32", undefined, "keys", "cue", { el: false });
  for (const f of ["web/lang/en/keys.js", "web/player.js", "web/pages/cuesuggest.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), pg.ctx, { filename: f });
  const audio = fakeAudio(), frames = [];
  pg.ctx.document.querySelectorAll = () => [];
  Object.assign(pg.ctx, { AUDIO: audio, $: () => null, requestAnimationFrame: (fn) => frames.push(fn) });
  pg.run(`PLAYER.audio = AUDIO; PLAYER.path = KSEL; KC.path = KSEL; KC.hand = { bpm: 128, ms: 0 };
    KEYS = { files: [{ path: KSEL, base: 'a.wav', disp: 'a.wav' }] };
    scYield = () => {}; plSync = () => {}; kcKeep = () => {}; kcAutoSoon = () => {}; 0`);
  audio.duration = 600;
  const frame = () => { assert.ok(frames.length, "the deck asked for no frame"); frames.shift()(); };
  return { pg, audio, frame, heard };
};
/** what POST /api/track/suggest answers for one place of the built-in template: the suggestion carries its rule */
const sug = (id, ms, out) => ({ id, ms, out, rule: DEFAULT_TEMPLATE.rules.find((r) => r.id === id) });
/** the answer's `template` (the built-in one, no playlist's) */
const TEMPLATE = { id: DEFAULT_TEMPLATE.id, name: DEFAULT_TEMPLATE.name, rules: DEFAULT_TEMPLATE.rules, lib: null };
/** a card of the open file with these suggestions (as `sug` builds them), as the page keeps it after a search */
const cardOf = (list) => `SUG.cur = { path: KSEL, busy: false, err: '', got: new Set(${JSON.stringify(list.map((x) => x.id))}), template: ${JSON.stringify(TEMPLATE)}, list: ${JSON.stringify(list)} };`;
/** a card with the entry (a point at 60 s) and the end loop (200 s to 260 s) suggested for the open file */
const SUGGEST_CARD = cardOf([sug("in", 60000, null), sug("out", 200000, 260000)]);
const END_LOOP = { from: 200, len: 60, beats: -1 };

test("Listen plays from the suggestion: a paused file starts, a playing one goes on", () => {
  const { pg, audio } = deckSetup();
  const now = () => [audio.currentTime, audio.paused, clone(pg.run("KP.loop"))];
  audio.currentTime = 10;
  pg.run(`${SUGGEST_CARD} ksugListen('out'); 0`);
  assert.deepStrictEqual(now(), [200, false, END_LOOP]);
  pg.run("ksugListen('in'); 0");
  assert.deepStrictEqual(now(), [60, false, null]);
  assert.strictEqual(pg.run("KC.cues.length"), 0, "listening sets nothing");
});

test("Earlier and Later move a suggestion by the beat jump's length and say how far", () => {
  const { pg } = deckSetup();
  pg.run(`KP.wavePath = KSEL; KP.wave = { dur: 600 }; ${SUGGEST_CARD} 0`);
  const at = () => pg.run("SUG.cur.list[0].ms"), card = () => pg.run("ksugCard()");
  pg.run("KC.jump = 4; ksugMove('in', KC.jump); 0");
  assert.strictEqual(at(), 61875, "1 bar: 4 beats of 128 BPM");
  assert.ok(card().includes('title="1 bar earlier"') && card().includes('title="1 bar later"'), card());
  pg.run("KC.jump = .25; ksugMove('in', KC.jump); 0");
  assert.strictEqual(at(), 61992, "a quarter of a beat is not rounded away");
  assert.ok(card().includes('title="1/4 beat later"'), card());
  pg.run("KC.jump = 2; 0");
  assert.ok(card().includes('title="2 beats later"'), card());
  pg.run("KC.jump = 128; 0");
  assert.ok(card().includes('title="32 bars later"'), card());
});

// a loop's length is exact: its end is the beat n beats on, and the loop shows as n beats, not 16.01
/** rekordbox's beat list for a constant tempo, in whole ms like the analysis file's: 'bpm' x 100 and the number in the bar */
const rbBeats = (bpm, count = 600, first = 130) => Array.from({ length: count }, (_, i) => ({ ms: Math.round(first + i * 60000 / bpm), n: i % 4 + 1, bpm }));
/** Track analysis on rekordbox's grid (no hand grid), with this tempo */
const rbDeck = (bpm) => {
  const d = deckSetup(), beats = rbBeats(bpm);
  d.pg.run(`KC.hand = null; KC.rb = { in_rb: true, cues: [], grid: ${JSON.stringify(beats)} }; KP.wavePath = KSEL; KP.wave = { dur: 600 }; KC.loading = false; 0`);
  return { ...d, beats };
};

for (const bpm of [126, 128, 174]) {
  test(`a 16-beat loop on rekordbox's grid at ${bpm} BPM shows as 16 and halves and doubles to whole beats`, () => {
    const { pg, beats } = rbDeck(bpm);
    for (const k of [40, 41, 42, 43, 44, 100, 101]) {
      const ms = beats[k].ms, out = beats[k + 16].ms, L = { from: ms / 1000, len: (out - ms) / 1000, beats: -1 };
      const show = (loop) => pg.run(`kcLenShow(kcBeatsOf(${JSON.stringify(loop)}))`);
      assert.strictEqual(show(L), "16", `beat ${k}: ${out - ms} ms`);
      // halve and double: the end is the beat 8 / 32 beats on, not 8 / 32 times the length of one beat
      const half = pg.run(`kcLoopScaled(${JSON.stringify(L)}, .5)`), twice = pg.run(`kcLoopScaled(${JSON.stringify(L)}, 2)`);
      assert.strictEqual(Math.round(ms + half.len * 1000), beats[k + 8].ms, `beat ${k}: halved`);
      assert.strictEqual(Math.round(ms + twice.len * 1000), beats[k + 32].ms, `beat ${k}: doubled`);
      assert.deepStrictEqual([half.shown, twice.shown], [8, 32]);
      assert.strictEqual(show({ from: half.len, len: 0, beats: 8 }), "8", "a loop made with the Loop button says its beats");
    }
  });
}

test("a loop that is not whole beats still shows its length: 3 ms or more off is not rounded away", () => {
  const { pg, beats } = rbDeck(126), ms = beats[40].ms;
  const show = (out) => pg.run(`kcLenShow(kcBeatsOf({ from: ${ms / 1000}, len: ${(out - ms) / 1000}, beats: -1 }))`);
  assert.strictEqual(show(beats[56].ms + 1), "16", "a ms off is the ms the cue was stored in");
  assert.strictEqual(show(beats[56].ms + 2), "16", "and two (both ends rounded the other way)");
  assert.strictEqual(show(beats[56].ms + 6), "16.01", "6 ms is a wrong loop");
  assert.strictEqual(show(beats[56].ms - 40), "15.92");
  assert.strictEqual(show(beats[44].ms), "4");
  assert.strictEqual(show(beats[41].ms), "1");
  assert.strictEqual(show(Math.round(ms + 238.1)), "1/2", "half a beat");
});

test("a loop on a grid whose tempo changes: its length is the beats' own, however far the tempo moved", () => {
  const { pg } = deckSetup();
  // 120 BPM (500 ms) for 20 beats, then 100 BPM (600 ms): a loop over the change is 16 beats of this grid
  const beats = Array.from({ length: 80 }, (_, i) => ({ ms: i <= 20 ? 1000 + i * 500 : 11000 + (i - 20) * 600, n: i % 4 + 1, bpm: i < 20 ? 120 : 100 }));
  pg.run(`KC.hand = null; KC.rb = { in_rb: true, cues: [], grid: ${JSON.stringify(beats)} }; 0`);
  const ms = beats[12].ms, out = beats[28].ms;
  assert.strictEqual(pg.run(`kcLenShow(kcBeatsOf({ from: ${ms / 1000}, len: ${(out - ms) / 1000}, beats: -1 }))`), "16");
  assert.strictEqual(pg.run(`kcBeatsFrom(${ms}, 16)`), out);
  assert.strictEqual(pg.run(`kcBeatsFrom(${out}, -16)`), ms);
});

for (const [name, setup] of [["a hand grid", (pg) => pg.run("KC.hand = { bpm: 126, ms: 130 }; 0")], ["rekordbox's grid", null]]) {
  test(`Add stores the suggested loop's out as it is, ${name}: 16 beats of the grid, shown as 16`, () => {
    const { pg, beats } = rbDeck(126);
    if (setup) setup(pg);
    const T = (k) => setup ? Math.round(130 + k * 60000 / 126) : beats[k].ms;
    const list = [sug("intro", T(48), T(64)), sug("out", T(200), T(232))];
    pg.run(`${cardOf(list)} ksugAdd(['intro', 'out']); 0`);
    const cues = clone(pg.run("KC.cues.map(c => [c.kind, c.slot ?? null, c.ms, c.out])"));
    assert.deepStrictEqual(cues, [["hot", 0, T(48), T(64)], ["hot", 2, T(200), T(232)], ["memory", null, T(200), T(232)]]);
    for (const [, , ms, out] of cues) {
      const n = ms === T(48) ? 16 : 32;
      assert.strictEqual(pg.run(`kcLenShow(kcBeatsOf({ from: ${ms / 1000}, len: ${(out - ms) / 1000}, beats: -1 }))`), String(n));
    }
  });
}

testAsync("a corrected grid keeps a suggested loop at its beats: the end is the beat 16 on, not 16 times one beat's length", async () => {
  const { pg } = deckSetup(), asked = gridApi(pg);
  pg.run(`${GRID_CARD} ksugAdd(['intro']); 0`);
  // 126.02 BPM from 130 ms: a beat is 476.1 ms, 16 beats 7617.5 ms
  await later(pg, "kcSetGrid({ bpm: 126.02, ms: 130 })");
  const beat = 60000 / 126.02, [kind, , ms, out] = cueRows(pg)[0], k = Math.round((ms - 130) / beat);
  assert.strictEqual(kind, "hot");
  assert.ok(Math.abs(130 + k * beat - ms) <= 0.5, "it starts on a beat");
  assert.strictEqual(out, Math.round(130 + (k + 16) * beat), "and ends the beat 16 on");
  assert.ok(asked.includes("/api/track/suggest"));
});

/** a card with all three places (intro loop 8 s to 16 s at 120 BPM, entry at 60 s, end loop 200 s to 264 s), 120 BPM grid */
const GRID_CARD = `KP.wavePath = KSEL; KP.wave = { dur: 600 }; KC.loading = false; KC.hand = { bpm: 120, ms: 0 };
  ${cardOf([sug("intro", 8000, 16000), sug("in", 60000, null), sug("out", 200000, 264000)])}`;
/** the page's api answering the grid save and the search, and what it was asked */
const gridApi = (pg) => { const asked = []; pg.ctx.api = async (url) => { asked.push(url); return url === "/api/track/suggest" ? { suggestions: [], fixes: [] } : {}; }; return asked; };
/** a page function that answers a promise (run copies its answer, which loses it) */
const later = (pg, code) => vm.runInContext(code, pg.ctx);
const cueRows = (pg) => clone(pg.run("KC.cues.map(c => [c.kind, c.slot ?? null, c.ms, c.out ?? null])"));

testAsync("a corrected grid moves the cues added from suggestions to the nearest bar start, asks the card again and leaves other cues alone", async () => {
  const { pg } = deckSetup(), asked = gridApi(pg);
  pg.run(`${GRID_CARD} KC.cues.push({ kind: 'memory', ms: 12345, out: null }); ksugAdd(['intro', 'in', 'out']); 0`);
  assert.strictEqual(pg.run("KC.cues.length"), 5, "hot A, B, C, a memory loop and the user's own cue");
  // the user changes one of them: its description
  pg.run("KC.cues.find(c => c.kind === 'hot' && c.slot === 1).comment = 'mine'; 0");
  assert.strictEqual(pg.run("!!SUG.cur"), true);
  // three nudges in a row: one move, one search
  await Promise.all([300, 310, 320].map((ms) => later(pg, `kcSetGrid({ bpm: 120, ms: ${ms} })`)));
  assert.deepStrictEqual(asked, ["/api/track/grid", "/api/track/grid", "/api/track/grid", "/api/track/suggest"]);
  assert.deepStrictEqual(cueRows(pg), [
    ["hot", 0, 8320, 16320], ["memory", null, 12345, null], ["hot", 1, 60000, null], ["hot", 2, 200320, 216320], ["memory", null, 200320, 216320]]);
  assert.ok(pg.ctx.said.length === 1 && /^Moved 3 suggested cues/.test(pg.ctx.said[0]), pg.ctx.said.join("|"));
  assert.strictEqual(pg.run("!!SUG.cur && !SUG.cur.busy"), true, "the card asked again");
  // the same grid again: nothing moves, no toast
  pg.ctx.said.length = 0;
  await later(pg, "kcSetGrid({ bpm: 120, ms: 320 })");
  assert.strictEqual(pg.ctx.said.length, 0);
  // the cue added moved with the grid; a later correction moves it again
  await later(pg, "kcSetGrid({ bpm: 120, ms: 1000 })");
  assert.deepStrictEqual(cueRows(pg)[0], ["hot", 0, 9000, 17000]);
});

/** a card of a template with two memory loops (the end loop's rule has auto), a loop on a pad only and a point with a memory cue */
const AUTO_RULES = [
  { id: "l1", place: { at: "intro_loop" }, bars: 0, loop: 16, hot: 0, memory: true, auto: false, color: null, name: "" },
  { id: "l2", place: { at: "end_loop" }, bars: 0, loop: 32, hot: 2, memory: true, auto: true, color: null, name: "" },
  { id: "l3", place: { at: "entry" }, bars: 8, loop: 8, hot: 3, memory: false, auto: false, color: null, name: "" },
  { id: "p1", place: { at: "entry" }, bars: 0, loop: 0, hot: 1, memory: true, auto: false, color: null, name: "" },
];
const AUTO_LIST = [{ id: "l1", ms: 8000, out: 16000 }, { id: "l2", ms: 200000, out: 264000 }, { id: "l3", ms: 70000, out: 74000 }, { id: "p1", ms: 60000, out: null }]
  .map((x, i) => ({ ...x, rule: AUTO_RULES[i] }));
const AUTO_CARD = `KP.wavePath = KSEL; KP.wave = { dur: 600 }; KC.loading = false; KC.hand = { bpm: 120, ms: 0 };
  SUG.cur = { path: KSEL, busy: false, err: '', got: new Set(${JSON.stringify(AUTO_LIST.map((x) => x.id))}), template: { id: 't', name: 'T', rules: ${JSON.stringify(AUTO_RULES)}, lib: null }, list: ${JSON.stringify(AUTO_LIST)} };`;

test("a memory loop's row has an Auto loop switch that starts as its rule says and sets what Add adds", () => {
  const { pg } = deckSetup();
  pg.run(`${AUTO_CARD} 0`);
  const sw = (id) => {
    const tag = pg.run("ksugCard()").match(new RegExp(`<button[^>]*data-sa="auto" data-sid="${id}"[^>]*>`));
    return tag && [/aria-pressed="(\w+)"/.exec(tag[0])[1], / disabled/.test(tag[0])];
  };
  // the switch is on memory loops only: not on the loop that is a pad's alone, not on a point
  assert.deepStrictEqual(sw("l1"), ["false", false]);
  assert.deepStrictEqual(sw("l2"), ["true", false], "the rule says auto");
  assert.strictEqual(sw("l3"), null, "a loop with no memory cue cannot be active");
  assert.strictEqual(sw("p1"), null, "a point has no switch");
  const to = (id) => pg.run(`ksugTo(ksugPlan().find(r => r.s.id === '${id}')).replace(/[\\u2060-\\u2064]/g, '')`);
  assert.deepStrictEqual([to("l1"), to("l2")], ["Hot cue A + memory cue", "Hot cue C + memory cue, auto"], "the row says what it adds");
  // turning the intro loop on turns the end loop off: one per track
  pg.run("ksugAutoSet('l1'); 0");
  assert.deepStrictEqual([sw("l1"), sw("l2")], [["true", false], ["false", false]]);
  pg.run("ksugAdd(['l1', 'l2']); 0");
  const mems = clone(pg.run("KC.cues.filter(c => c.kind === 'memory').map(c => [c.ms, c.out ?? null, !!c.active])"));
  assert.deepStrictEqual(mems, [[8000, 16000, true], [200000, 264000, false]]);
  // the track has one now: the other rows' switches are off, and cannot be pressed
  pg.run(`${AUTO_CARD} KC.cues = KC.cues.filter(c => c.kind === 'memory' && c.ms === 8000); 0`);
  assert.deepStrictEqual(sw("l2"), ["false", true]);
  assert.ok(pg.run("ksugCard().replace(/[\\u2060-\\u2064]/g, '')").includes("The track has an auto loop already."));
  pg.run("ksugAutoSet('l2'); ksugAdd(['l2']); 0");
  assert.strictEqual(pg.run("KC.cues.filter(c => c.active).length"), 1, "the track's own auto loop stays the only one");
});

test("the Auto loop switch turns a rule's auto off for that suggestion, and back on", () => {
  const { pg } = deckSetup();
  pg.run(`${AUTO_CARD} ksugAutoSet('l2'); 0`);
  assert.strictEqual(pg.run("ksugPlan().filter(r => r.auto).length"), 0);
  pg.run("ksugAdd(['l2']); 0");
  assert.deepStrictEqual(clone(pg.run("KC.cues.filter(c => c.kind === 'memory').map(c => !!c.active)")), [false]);
  pg.run(`${AUTO_CARD} KC.cues = []; ksugAutoSet('l2'); ksugAutoSet('l2'); ksugAutoSet('l2'); ksugAutoSet('l2'); 0`);
  assert.strictEqual(pg.run("ksugPlan().find(r => r.s.id === 'l2').auto"), true);
  pg.run("ksugAdd(['l2']); 0");
  assert.deepStrictEqual(clone(pg.run("KC.cues.filter(c => c.kind === 'memory').map(c => !!c.active)")), [true]);
});

testAsync("a corrected grid keeps the loop length of a custom rule in beats and its own pad", async () => {
  const { pg } = deckSetup(); gridApi(pg);
  const rule = { id: "x1", place: { at: "entry" }, bars: 0, loop: 8, hot: 5, memory: false, auto: false, color: null, name: "" };
  const list = [{ id: "x1", ms: 60000, out: 64000, rule }];
  pg.run(`KP.wavePath = KSEL; KP.wave = { dur: 600 }; KC.loading = false; KC.hand = { bpm: 120, ms: 0 };
    SUG.cur = { path: KSEL, busy: false, err: '', got: new Set(['x1']), template: { id: 't', name: 'T', rules: [${JSON.stringify(rule)}], lib: null }, list: ${JSON.stringify(list)} }; ksugAdd(['x1']); 0`);
  assert.deepStrictEqual(cueRows(pg), [["hot", 5, 60000, 64000]]);
  await later(pg, "kcSetGrid({ bpm: 120, ms: 300 })");
  assert.deepStrictEqual(cueRows(pg), [["hot", 5, 60300, 64300]], "8 beats of 120 BPM stay 4 s");
});

testAsync("a grid correction with the card closed moves the cues but does not open it; a failed save moves nothing", async () => {
  const { pg } = deckSetup(), asked = gridApi(pg);
  pg.run(`${GRID_CARD} ksugAdd(['in']); ksugClose(); 0`);
  await later(pg, "kcSetGrid({ bpm: 120, ms: 500 })");
  assert.deepStrictEqual(asked, ["/api/track/grid"], "no search");
  assert.deepStrictEqual(cueRows(pg), [["hot", 1, 60500, null]]);
  pg.ctx.api = async () => { throw new Error("no"); };
  assert.strictEqual(await later(pg, "kcSetGrid({ bpm: 120, ms: 0 })"), false);
  assert.deepStrictEqual(cueRows(pg), [["hot", 1, 60500, null]]);
});

testAsync("Suggest cues by itself asks once per file on Grid & cues; the key asks again, even with the card open", async () => {
  const { pg } = deckSetup(), asked = [];
  let fail = false;
  pg.ctx.api = async (url) => { asked.push(url); if (fail) throw new Error("no"); return { suggestions: [sug("in", 60000, null)], fixes: [], template: TEMPLATE }; };
  pg.run(`kcRender = () => {}; KP.cueEl = { hidden: false }; KC.loading = false; KC.hand = { bpm: 120, ms: 0 }; DATA.settings = { cue_suggest: false }; 0`);
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const open = (name) => pg.run(`KSEL = ${JSON.stringify(name)}; KC.path = KSEL; KC.loading = false; 0`);
  const card = () => pg.run("!!SUG.cur && !SUG.cur.busy");
  pg.run("ksugAuto(); 0"); await wait();
  assert.deepStrictEqual(asked, [], "the setting is off");
  pg.run("DATA.settings.cue_suggest = true; ksugAuto(); ksugAuto(); 0"); await wait();
  assert.deepStrictEqual(asked, ["/api/track/suggest"], "once, however often it is called");
  assert.strictEqual(card(), true);
  pg.run("ksugClose(); ksugAuto(); 0"); await wait();
  assert.strictEqual(asked.length, 1, "not again for a file whose card was closed");
  // not while the grid or the cues are missing, or on another tab or part
  open("b.wav"); pg.run("KC.hand = null; KC.auto = null; KC.rb = null; ksugAuto(); 0"); await wait();
  assert.strictEqual(asked.length, 1, "no grid yet");
  pg.run("KC.hand = { bpm: 120, ms: 0 }; KC.loading = true; ksugAuto(); 0"); await wait();
  assert.strictEqual(asked.length, 1, "cues not read yet");
  pg.run("KC.loading = false; KP.tab = 'key'; ksugAuto(); 0"); await wait();
  assert.strictEqual(asked.length, 1, "the Key tab");
  pg.run("KP.tab = 'cue'; ksugAuto(); 0"); await wait();
  assert.strictEqual(asked.length, 2, "another file is asked for in turn");
  assert.strictEqual(card(), true);
  // the key asks again with the card open, and not while a search is on its way
  pg.run("ksugKey(); 0"); await wait();
  assert.strictEqual(asked.length, 3);
  pg.run("SUG.cur.busy = true; ksugKey(); 0"); await wait();
  assert.strictEqual(asked.length, 3);
  // an error nobody asked for leaves no card
  fail = true; open("c.wav"); pg.run("SUG.cur = null; ksugAuto(); 0"); await wait();
  assert.deepStrictEqual([asked.length, pg.run("SUG.cur")], [4, null]);
  // the key's own error shows
  pg.run("ksugKey(); 0"); await wait();
  assert.strictEqual(pg.run("!!SUG.cur && !!SUG.cur.err"), true);
});

test("Save and Add all have keys of their own on every system, free of every other action, and a key you saved stays yours", () => {
  for (const p of OSES) {
    const pg = page(p);
    for (const [id, c] of [["cue.save", "Mod+KeyS"], ["cue.addAll", "Alt+Shift+KeyS"]]) {
      assert.strictEqual(pg.call("kbGet", id), c, p);
      assert.deepStrictEqual(pg.call("kbWarnings", id), [], p);
    }
    assert.strictEqual(pg.run("kbConflict(KB_DEF.reduce((m, d) => (m[d.id] = kbGet(d.id), m), {}))"), null, p + ": no clash");
    const mine = page(p, { format: 2, "cue.loop": "Mod+KeyS" });
    assert.strictEqual(mine.call("kbGet", "cue.save"), "", p + ": your key stays yours");
    assert.strictEqual(mine.call("kbAria", "cue.save"), "");
    assert.strictEqual(mine.call("kbKbd", "cue.save"), "");
  }
  assert.strictEqual(page("win32").call("kbAria", "cue.save"), ' aria-keyshortcuts="Control+S"');
  assert.strictEqual(page("darwin").call("kbAria", "cue.save"), ' aria-keyshortcuts="Meta+S"');
  assert.strictEqual(page("win32", undefined, "pl").run("kbLabel('cue.save')"), "Zapisz cue, frazy albo klucz");
  assert.strictEqual(page("win32", undefined, "en").run("kbLabel('cue.addAll')"), "Add all suggested cues");
});

test("Cmd/Ctrl+S saves what the open tab shows and Alt+Shift+S adds all suggestions; neither in a field or under a dialog", () => {
  for (const p of OSES) {
    const { pg, heard } = kaSetup(p, undefined, "keys", "cue"), clicks = [];
    pg.ctx.clicks = clicks;
    pg.run(`var BTN = { '.kc-save [data-save]': 'cues or phrases', '#kp-compare [data-save]': 'key' };
      const find = (s) => BTN[s] ? { disabled: false, click: () => clicks.push(BTN[s]) } : null;
      KP.deckEl = null; KP.el = { querySelector: find }; KP.cueEl = { querySelector: find }; ksugAddAll = () => clicks.push('all'); 0`);
    let dialog = false;
    const player = pg.ctx.document.querySelector;
    pg.ctx.document.querySelector = (s) => s === ".overlay" ? (dialog ? {} : null) : player(s);
    const press = (combo, at = null) => {
      let prevented = false;
      pg.ctx.document.activeElement = at;
      const e = Object.assign(key(combo), { preventDefault: () => { prevented = true; }, stopPropagation: () => {}, stopImmediatePropagation: () => {} });
      for (const l of heard) l.fn(e);
      return prevented;
    };
    const save = PRIM[p] + "+KeyS";
    assert.ok(press(save), p);
    press("Alt+Shift+KeyS");
    pg.run("KP.tab = 'key'; 0");
    press(save);
    assert.deepStrictEqual(clicks.splice(0), ["cues or phrases", "all", "key"], p);
    pg.run("KP.tab = 'cue'; 0");
    assert.ok(press(save, { tagName: "INPUT", type: "text" }), "no browser save from a field: " + p);
    dialog = true;
    assert.ok(press(save), "nor under a dialog: " + p);
    dialog = false;
    pg.run("KSEL = ''; 0");
    assert.ok(press(save), "nor with no track: " + p);
    assert.deepStrictEqual(clicks, [], p);
  }
});

test("the Save buttons show their key and follow a changed one; Save my cues, Add to rekordbox and Turn on have none", () => {
  const { pg } = kaSetup("win32", undefined, "keys", "cue");
  vm.runInContext(fs.readFileSync(path.join(ROOT, "web/lang/en/keys.js"), "utf8"), pg.ctx, { filename: "web/lang/en/keys.js" });
  pg.ctx.spin = (s) => s;
  const act = (a) => pg.run(`kcActHtml(${JSON.stringify(a)}, 0)`);
  for (const a of ["rb", "retry", "phrSave", "phrRetry"]) {
    assert.ok(/data-save aria-keyshortcuts="Control\+S"/.test(act(a)) && /<kbd>S<\/kbd>/.test(act(a)), a);
  }
  assert.ok(act("rbclear").includes("data-save") && !act("rbclear").includes("<kbd>"), "removing all cues asks, and shows no key");
  for (const a of ["mine", "rbadd", "turnon", "busy", "cancel", "xml"]) assert.ok(!act(a).includes("data-save"), a);
  pg.run("kbSet('cue.save', 'Alt+KeyW'); 0");
  assert.ok(act("rb").includes('aria-keyshortcuts="Alt+W"') && act("rb").includes("<kbd>W</kbd>"), act("rb"));
});

test("Suggest cues has a free Alt key of its own on every system and a name in both languages", () => {
  for (const p of OSES) for (const lang of ["en", "pl"]) {
    const pg = page(p, undefined, lang);
    assert.strictEqual(pg.call("kbGet", "cue.suggest"), "Alt+KeyS", p);
    assert.deepStrictEqual(pg.call("kbWarnings", "cue.suggest"), [], p);
    const others = pg.run("KB_DEF.filter(d => d.id !== 'cue.suggest' && kbGet(d.id) === 'Alt+KeyS').map(d => d.id)");
    assert.deepStrictEqual(others, [], "no other action has Alt+S: " + p);
  }
  assert.strictEqual(page("win32", undefined, "en").run("kbLabel('cue.suggest')"), "Suggest cues");
  assert.strictEqual(page("win32", undefined, "pl").run("kbLabel('cue.suggest')"), "Proponuj cue");
});

test("Listen on a file the player does not hold loads it and plays from the suggestion, not from 0:00", () => {
  const { pg, audio } = deckSetup();
  const listen = () => pg.run(`KSEL = KC.path; PLAYER.path = ''; KP.loop = null; ${SUGGEST_CARD}
    KC.cues = [{ kind: 'memory', ms: 1000, out: null }]; ksugListen('out'); 0`);
  const now = () => [audio.currentTime, clone(pg.run("KP.loop"))];
  listen();
  assert.strictEqual(pg.run("PLAYER.path"), "a.wav");
  assert.deepStrictEqual(now(), [0, null], "nothing before the length is there");
  audio.meta();
  assert.deepStrictEqual(now(), [200, END_LOOP]);
  assert.strictEqual(audio.paused, false);
  assert.deepStrictEqual(clone(pg.run("[SUG.cur.list.length, KC.cues.length]")), [2, 1], "the card and the draft stay");
  // the suggestion is gone by the time the length arrives
  listen();
  pg.run("ksugSkip('out'); 0");
  audio.meta();
  assert.deepStrictEqual(now(), [0, null]);
  // another file was opened meanwhile ...
  listen();
  pg.run("KSEL = 'b.wav'; playFile('b.wav'); 0");
  audio.meta();
  assert.deepStrictEqual(now(), [0, null]);
  // ... also when it is the first one again, loaded anew
  listen();
  pg.run("playFile('b.wav'); playFile('a.wav'); PLAYER.since++; 0");   // ++: a later load, here within the same millisecond
  audio.meta();
  assert.deepStrictEqual(now(), [0, null]);
});

test("a track with an auto loop loads with no loop armed in DJ HQ's player", async () => {
  const { pg } = deckSetup();
  pg.run(`api = () => Promise.resolve({ rb: { cues: [] }, grid: null, cues: [
      { kind: 'memory', ms: 200000, out: 207500, active: true }, { kind: 'memory', ms: 50000 }] });
    kcRender = () => {}; kpDraw = () => {}; kcCompare = () => {}; KP.loop = null; 0`);
  await pg.run("kcLoad(KSEL)");
  assert.strictEqual(pg.run("KC.cues.filter(c => c.active).length"), 1, "the flag is kept on the cue");
  assert.strictEqual(pg.run("KP.loop"), null, "the auto loop is not armed on load");
  assert.strictEqual(pg.run("typeof kcArmAuto"), "undefined");
});
const WAITING = { from: 200, len: 7.5, beats: -1 };
/** the track's auto loop as it waits (16 beats at 200 s), or another loop in its place */
const armLoop = (pg, beats = -1) => pg.run(`KP.loop = { from: 200, len: 7.5, beats: ${beats} }; 0`);
const loopNow = (pg) => { const L = clone(pg.run("KP.loop")); if (L) delete L.lastCt; return L; };

test("a waiting auto loop keeps its place and length when the loop or jump length changes", () => {
  const { pg, audio } = deckSetup();
  audio.currentTime = 10;
  armLoop(pg);
  pg.run("kcLoopSize(1); kcHot(0); 0");
  assert.deepStrictEqual(loopNow(pg), WAITING);
  assert.strictEqual(pg.run("KC.loopBeats"), 8);
  assert.deepStrictEqual(clone(pg.run("KC.cues.map(c => [c.ms, c.out])")), [[9844, null]], "a point at the play head");
  // "loop = jump" on: the jump's length goes to the loop length the same way
  pg.run("kcLinkSet(true); kcJumpSize(1); 0");
  assert.deepStrictEqual(loopNow(pg), WAITING);
  assert.strictEqual(pg.run("KC.loopBeats === KC.jump"), true);
  // in the loop, a cue's loop too, − halves it from its start (the stored cue is not touched)
  audio.currentTime = 201;
  pg.run("kcLoopSize(-1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: WAITING.len / 2, beats: -1 });
});

test("loop = jump: a jump size change or turning the link on sets the next loop's length, never the loop in play", () => {
  const { pg, audio } = deckSetup();
  audio.currentTime = 201;
  const L = { from: 200, len: 8 * 60 / 128, beats: 8 };   // a loop of 8 beats playing, the play head in it
  pg.run(`KC.loopBeats = 8; KP.loop = ${JSON.stringify(L)}; 0`);
  pg.run("kcLinkSet(true); 0");
  assert.strictEqual(pg.run("KC.loopBeats === KC.jump"), true, "the next loop gets the jump's length");
  assert.deepStrictEqual(loopNow(pg), L, "turning the link on leaves the loop in play");
  pg.run("kcJumpSize(1); 0");
  assert.strictEqual(pg.run("KC.loopBeats === KC.jump"), true);
  pg.run("kcJumpSize(-1); kcJumpSize(-1); 0");
  assert.strictEqual(pg.run("KC.loopBeats === KC.jump"), true);
  assert.deepStrictEqual(loopNow(pg), L, "a jump size change leaves the loop in play");
  assert.strictEqual(audio.currentTime, 201, "and the play head");
  // the loop size doubles the loop in play (8 to 16 beats) and sets the jump to its new length
  pg.run("kcLoopSize(1); 0");
  assert.strictEqual(pg.run("KC.jump"), 16);
  assert.strictEqual(pg.run("KC.loopBeats"), 16);
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: 16 * 60 / 128, beats: 16 });
});

test("a jump that stays before a waiting auto loop leaves it waiting; one out of a loop still ends it", () => {
  const { pg, audio, frame } = deckSetup();
  /** a loop armed with the play head at `from`, then moved by `go`; the loop after the next frame */
  const after = (from, go, beats = -1) => {
    audio.currentTime = from;
    armLoop(pg, beats);
    frame();
    go();
    frame();
    return loopNow(pg);
  };
  const to = (s) => () => { audio.currentTime = s; };
  pg.run("kpLoop(); 0");
  assert.deepStrictEqual(after(10, () => pg.run("kcJump(1); 0")), WAITING, "a beat jump forward");
  assert.ok(audio.currentTime > 11, "the jump itself happened");
  assert.deepStrictEqual(after(10, () => pg.run("kcJump(-1); 0")), WAITING, "a beat jump back");
  assert.strictEqual(after(10, to(300)), null, "past its end");
  assert.strictEqual(after(201, to(10)), null, "out of the loop it was in");
  assert.strictEqual(after(300, to(10)), null, "from past its end");
  assert.strictEqual(after(10, to(12), 16), null, "a loop of the Loop button");
});

/** the hot cue on pad 1 (A) with a loop from 200 s, engaged the way a pad press does; Quantize off or on */
const padLoop = (pg, quant) => pg.run(`KC.quant = ${quant}; KC.cues = [{ kind: 'hot', slot: 0, ms: 200000, out: 207500, active: true }]; kcGo(KC.cues[0]); 0`);
const cuesNow = (pg) => clone(pg.run("KC.cues.filter(c => c.slot !== 0 || c.kind !== 'hot').map(c => [c.kind, c.slot == null ? -1 : c.slot, c.ms, c.out == null ? null : c.out])"));

test("Quantize off: a new pad goes exactly where the play head is, also in or just before a hot cue's loop; a memory cue takes the loop that is in play", () => {
  const { pg, audio } = deckSetup();
  padLoop(pg, false);
  assert.deepStrictEqual(loopNow(pg), WAITING, "the pad engaged the cue's loop");
  for (const at of [201.3, 199.97, 207.51]) {
    audio.currentTime = at;
    pg.run("kcHot(1); kcMemory(); 0");
    const rows = cuesNow(pg), hot = rows.find((r) => r[0] === "hot"), mem = rows.find((r) => r[0] === "memory");
    assert.deepStrictEqual(hot, ["hot", 1, Math.round(at * 1000), null], `pad 2 at ${at} s`);
    // in the cue's loop (or within 50 ms before it) the memory cue is that loop, exactly
    assert.deepStrictEqual(mem, ["memory", -1, 200000, 207500], `memory cue at ${at} s`);
    pg.run("KC.cues = KC.cues.filter(c => c.slot === 0); 0");
  }
  assert.deepStrictEqual(loopNow(pg), WAITING, "the cue's loop was left as it was");
  // the loop still waiting far ahead is no loop in play: a point at the play head
  audio.currentTime = 150.5;
  pg.run("kcMemory(); 0");
  assert.deepStrictEqual(cuesNow(pg), [["memory", -1, 150500, null]]);
});

test("Quantize on: a new cue in a hot cue's loop is quantized at the play head, not the loop's start", () => {
  const { pg, audio } = deckSetup();
  padLoop(pg, true);
  audio.currentTime = 201.3;
  pg.run("kcHot(1); 0");
  assert.deepStrictEqual(cuesNow(pg)[0], ["hot", 1, 201094, null], "the beat nearest 201.3 s (128 BPM, 468.75 ms)");
});

test("Quantize off: Loop, a loop's cue and a jump keep the play head's own place; a loop of the Loop button gives its start and length to a new cue", () => {
  const { pg, audio } = deckSetup();
  pg.run("KC.quant = false; 0");
  audio.currentTime = 10.123;
  pg.run("kcLoop(); 0");
  assert.strictEqual(Math.round(loopNow(pg).from * 1000), 10123, "the loop starts at the play head");
  audio.currentTime = 10.5;
  pg.run("kcHot(2); 0");
  assert.deepStrictEqual(clone(pg.run("KC.cues.map(c => [c.ms, c.out])")), [[10123, 10123 + Math.round(loopNow(pg).len * 1000)]], "the made loop is the cue's");
  // a click on the waveform and a beat jump land where they say
  pg.run("KP.loop = null; kpSeek(33.333); 0");
  assert.strictEqual(audio.currentTime, 33.333);
});

/** Track analysis' card drawn (kcRender) into a stand-in for its box: every control the card binds is an object whose
 *  `onclick` / `onchange` is the handler the page really attached in that render. `ctl(sel)` is the control of the LAST render. */
const cardBox = (pg) => {
  let els = new Map(), last = "";
  const mk = () => ({ classList: { remove() {}, add() {}, toggle() {}, contains: () => false }, dataset: {}, style: {}, setAttribute() {}, blur() {}, focus() {}, replaceChildren() {}, closest: () => null, matches: () => false, querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({}) });
  const box = {
    set innerHTML(h) { els = new Map(); last = h; }, get innerHTML() { return ""; },
    querySelector(s) { if (!els.has(s)) els.set(s, mk()); return els.get(s); },
    dataset: {}, querySelectorAll: () => [], contains: () => false, replaceChildren() {},
  };
  pg.ctx.__box = box; pg.ctx.document.documentElement = { lang: "en" };
  pg.run("KP.cueEl = __box; 0");
  return { render: () => pg.run("kcRender(); 0"), ctl: (s) => els.get(s), html: () => els, markup: () => last };
};

const QRES = [0.25, 0.5, 1, 4];
/** where `ms` goes on a grid of beats `len` ms apart from `first` (a bar every 4 beats, its "one" at `first`), `res` beats */
const snapTo = (ms, first, len, res) => Math.round(first + Math.round((ms - first) / (len * res)) * len * res);
const GRIDS = {
  hand: { first: 0, len: 468.75, set: "KC.rb = null; KC.hand = { bpm: 128, ms: 0 };" },
  rekordbox: { first: 1000, len: 500, set: "KC.hand = null; KC.rb = { grid: Array.from({ length: 600 }, (_, i) => ({ ms: 1000 + i * 500, n: i % 4 + 1, bpm: 120 })) };" },
};

test("Quantize switched off and on again, then a resolution chosen: a hot cue, a memory cue and the Loop button snap to it (hand grid and rekordbox's)", () => {
  for (const [name, g] of Object.entries(GRIDS)) {
    const { pg, audio } = deckSetup(), card = cardBox(pg);
    pg.run(`${g.set} 0`);
    card.render();
    assert.strictEqual(pg.run("KC.quant"), true, name);
    card.ctl("#kc-q").onclick(); assert.strictEqual(pg.run("KC.quant"), false, name + " off");
    card.ctl("#kc-q").onclick(); assert.strictEqual(pg.run("KC.quant"), true, name + " on again");
    for (const res of QRES) {
      card.ctl("#kc-qres").onchange({ target: { value: String(res), blur() {} } });
      assert.strictEqual(pg.run("KC.qres"), res, name + " resolution " + res);
      for (const at of [12.3456, 33.1, 71.77]) {
        const want = snapTo(at * 1000, g.first, g.len, res);
        audio.currentTime = at;
        pg.run("KC.cues = []; KP.loop = null; kcHot(1); kcMemory(); 0");
        assert.deepStrictEqual(cuesNow(pg).map((c) => [c[0], c[2]]), [["hot", want], ["memory", want]], `${name} res ${res} at ${at} s`);
        pg.run("KC.cues = []; kcLoop(); 0");
        assert.strictEqual(Math.round(loopNow(pg).from * 1000), want, `${name} Loop, res ${res} at ${at} s`);
        pg.run("KP.loop = null; 0");
      }
    }
  }
});

test("Quantize on, a loop made while it was off is playing: a new cue snaps to the chosen resolution; its length stays the loop's", () => {
  for (const [name, g] of Object.entries(GRIDS)) {
    const { pg, audio } = deckSetup(), card = cardBox(pg);
    pg.run(`${g.set} 0`);
    card.render();
    card.ctl("#kc-q").onclick();   // off
    audio.currentTime = 10.123;
    pg.run("kcLoop(); 0");
    const L = loopNow(pg), from = Math.round(L.from * 1000);
    assert.strictEqual(from, 10123, name + ": made where the play head was, not snapped");
    card.ctl("#kc-q").onclick();   // on again
    for (const res of QRES) {
      card.ctl("#kc-qres").onchange({ target: { value: String(res), blur() {} } });
      audio.currentTime = 10.2;
      const want = snapTo(from, g.first, g.len, res);
      pg.run("KC.cues = []; kcHot(2); kcMemory(); 0");
      assert.deepStrictEqual(clone(pg.run("KC.cues.map(c => [c.kind, c.ms, c.out - c.ms])")), [["hot", want, Math.round(L.len * 1000)], ["memory", want, Math.round(L.len * 1000)]], `${name} res ${res}`);
      assert.deepStrictEqual(loopNow(pg), L, name + ": the loop in play was left as it was");
    }
    // Quantize off again: the loop's own start
    card.ctl("#kc-q").onclick();
    pg.run("KC.cues = []; kcHot(2); 0");
    assert.strictEqual(pg.run("KC.cues[0].ms"), from, name + " off");
  }
});

// ---------------- the gapless loop (pages/deckloop.js) over a made-up audio context ----------------

/** a context as far as the loop uses one: its sources note how they were started and stopped */
const fakeContext = () => {
  const sources = [], gains = [];
  const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  return {
    sources, gains, currentTime: 100, sampleRate: 48000, outputLatency: 0, state: "running", destination: {},
    resume: () => Promise.resolve(),
    createGain() { const g = { gain: param(), connect() {} }; gains.push(g); return g; },
    createBufferSource() {
      const s = { loop: false, loopStart: 0, loopEnd: 0, started: null, stopped: null, connect() {},
        start(t, off) { s.started = [t, off]; }, stop(t) { s.stopped = t; } };
      sources.push(s);
      return s;
    },
    decodeAudioData: () => Promise.resolve({ sampleRate: 48000, duration: 600, length: 600 * 48000 }),
  };
};
/** the deck with the loop player, 'a.wav' decoded, playing and in a loop of 200 s to 208 s (the play head at 201 s);
 *  `frame` runs a frame of the deck, `later` the timers it left */
const loopSetup = async (o = {}) => {
  const d = deckSetup(), { pg, audio } = d, ctx = fakeContext(), timers = [], on = {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, "web/pages/deckloop.js"), "utf8"), pg.ctx, { filename: "web/pages/deckloop.js" });
  const meta = audio.addEventListener;
  audio.addEventListener = (type, fn) => { (on[type] = on[type] || []).push(fn); meta.call(audio, type, fn); };
  Object.assign(audio, { volume: 1, muted: false, seeking: false });
  const asked = [];
  Object.assign(pg.ctx, { CTX: ctx, setTimeout: (fn) => { timers.push(fn); return timers.length; }, performance: { now: () => 0 },
    fetch: (url) => { asked.push(url); return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }); } });
  pg.run("KP.ac = CTX; 0");
  if (o.duration) audio.duration = o.duration;
  audio.play();
  audio.currentTime = 201;
  pg.run("KP.loop = { from: 200, len: 8, beats: -1 }; kpLoop(); 0");
  const later = () => { for (const fn of timers.splice(0)) fn(); };
  const emit = (type) => { for (const fn of on[type] || []) fn(); };
  d.frame();                                            // asks for the file
  await new Promise((r) => setImmediate(r));            // ... which is decoded
  await new Promise((r) => setImmediate(r));
  d.frame();                                            // takes over
  later();
  return { ...d, ctx, later, emit, asked };
};
const sounding = (ctx) => ctx.sources.filter((s) => s.started && s.stopped == null);

test("dlPos after 1000 repeats is where the elapsed time puts it in the loop", () => {
  const { pg } = deckSetup();
  vm.runInContext(fs.readFileSync(path.join(ROOT, "web/pages/deckloop.js"), "utf8"), pg.ctx, { filename: "web/pages/deckloop.js" });
  const from = 1, len = 0.46875, off = 1.1, t0 = 5, t = t0 + 1000 * len + 0.2;
  const at = (x) => pg.run(`dlPos({ off: ${off}, t0: ${t0}, loop: { from: ${from}, to: ${from + len} } }, ${x})`);
  assert.ok(Math.abs(at(t) - (from + ((off - from + (t - t0)) % len))) < 1e-6, String(at(t)));
  assert.strictEqual(at(t0 - 1), off, "never before its start");
  assert.strictEqual(pg.run("dlPos({ off: 1.1, t0: 5, loop: null }, 25)"), 21.1, "no loop: straight on");
});

testAsync("a loop plays from the decoded file and the element goes silent", async () => {
  const { ctx, audio, pg, asked } = await loopSetup();
  assert.deepStrictEqual(asked, ["/api/file?path=a.wav"]);
  assert.strictEqual(sounding(ctx).length, 1);
  const s = sounding(ctx)[0];
  assert.deepStrictEqual([s.loop, s.loopStart, s.loopEnd], [true, 200, 208]);
  assert.ok(Math.abs(s.started[0] - 100.03) < 1e-4 && Math.abs(s.started[1] - 201.03) < 1e-4, "30 ms ahead: " + s.started);
  assert.strictEqual(audio.volume, 0);
  assert.strictEqual(audio.paused, false, "the element still says that the file plays");
  ctx.currentTime = 110.03;   // 10 s on: once round the 8 s loop
  assert.ok(Math.abs(pg.run("kpAt()") - 203.03) < 1e-4, "the play head follows what is heard: " + pg.run("kpAt()"));
});

testAsync("pause, a jump out of the loop and another file give the element its sound back", async () => {
  let s = await loopSetup();
  s.audio.pause(); s.emit("pause");
  assert.deepStrictEqual([s.audio.volume, sounding(s.ctx).length], [1, 0], "pause");
  assert.ok(Math.abs(s.audio.currentTime - 201.03) < 1e-4, "where the loop was heard: " + s.audio.currentTime);
  s = await loopSetup();
  s.pg.run("kpSeek(300); 0");
  assert.deepStrictEqual([s.audio.volume, s.audio.currentTime, sounding(s.ctx).length], [1, 300, 0], "a jump out");
  s = await loopSetup();
  s.pg.run("KSEL = 'b.wav'; KEYS.files.push({ path: 'b.wav', base: 'b.wav', disp: 'b.wav' }); KP.loop = null; playFile('b.wav'); 0");
  s.audio.play();
  s.frame();
  assert.deepStrictEqual([s.audio.volume, sounding(s.ctx).length], [1, 0], "another file");
});

testAsync("a jump inside the loop plays on from there; leaving the page hands the sound back", async () => {
  const s = await loopSetup();
  s.pg.run("plSeekTo(205); 0");
  assert.strictEqual(sounding(s.ctx).length, 1);
  assert.ok(Math.abs(sounding(s.ctx)[0].started[1] - 205) < 1e-4);
  assert.strictEqual(s.audio.volume, 0);
  s.ctx.currentTime += 1;
  s.pg.run("dlHide(); 0");
  assert.deepStrictEqual([s.audio.volume, sounding(s.ctx).length, s.pg.run("DL.buf")], [1, 0, null]);
  assert.ok(Math.abs(s.audio.currentTime - 205.99) < 1e-4, String(s.audio.currentTime));
});

testAsync("Loop off keeps playing from the decoded file, past the loop's end", async () => {
  const { ctx, pg, frame, audio } = await loopSetup();
  ctx.currentTime = 101.03;
  pg.run("kcLoop(); 0");
  frame();
  const s = sounding(ctx)[0];
  assert.strictEqual(sounding(ctx).length, 1);
  assert.strictEqual(s.loop, false);
  ctx.currentTime = 111.03;
  assert.ok(pg.run("dlOn()") && pg.run("kpAt()") > 208, "heard: " + pg.run("kpAt()"));
  assert.strictEqual(audio.volume, 0);
});

testAsync("a shorter loop keeps the place, counted round its length", async () => {
  const { ctx, pg, frame } = await loopSetup();
  ctx.currentTime = 106.03;   // heard: 207.03
  pg.run("KC.hand = { bpm: 120, ms: 0 }; kcSetLoop(4); 0");   // 4 beats of 120 BPM: 2 s
  assert.strictEqual(pg.run("KP.loop.len"), 2);
  frame();
  const s = sounding(ctx)[0];
  assert.deepStrictEqual([s.loopStart, s.loopEnd], [200, 202]);
  assert.ok(Math.abs(s.started[1] - (200 + (207.04 - 200) % 2)) < 1e-4, String(s.started[1]));
});

testAsync("the metronome clicks the loop's first beat right after its last", async () => {
  const { ctx, pg, audio } = await loopSetup(), clicks = [];
  ctx.createOscillator = () => ({ frequency: {}, connect() {}, start(t) { clicks.push([t, this.frequency.value]); }, stop() {} });
  const gain = ctx.createGain.bind(ctx);
  ctx.createGain = () => { const g = gain(); g.gain.exponentialRampToValueAtTime = () => {}; return g; };
  pg.run("KC.hand = { bpm: 120, ms: 0 }; KC.metro = true; 0");
  audio.currentTime = 207.95;
  ctx.currentTime = 106.95;   // heard from the file: 207.95, 50 ms before the loop's end
  pg.run("kcTick(); 0");
  ctx.currentTime = 106.96;
  pg.run("kcTick(); 0");
  assert.strictEqual(clicks.length, 1, "one click, not one a frame");
  assert.ok(Math.abs(clicks[0][0] - 107) < 1e-4, "at the loop's end: " + clicks[0][0]);
  assert.strictEqual(clicks[0][1], 1760, "the beat on the loop's start is a bar's first");
});

testAsync("a file over 20 minutes loops the old way, by the element", async () => {
  const { ctx, audio, frame, asked } = await loopSetup({ duration: 1300 });
  assert.deepStrictEqual([asked.length, ctx.sources.length, audio.volume], [0, 0, 1]);
  audio.currentTime = 207.9;   // played towards the end, not jumped there
  frame();
  audio.currentTime = 208.1;
  frame();
  assert.strictEqual(audio.currentTime, 200);
});

// ---------------- Remove on Your Likes (web/pages/likes.js, scRemoveUrl) ----------------
/** a likes row, in the active playlist (inActive) or not */
const likesRow = (url, inActive, have = null) => ({ url, have, in_active: inActive, in_playlist: inActive ? ["Mine", "Other"] : ["Other"] });
/** a list of Your Likes as loadLikes keeps it: of account 1, read while library `lib` was active */
const likesRead = (o = {}) => ({ who: "1", lib: "a", likes_lib: false, total: 2, have: 1, missing: 1,
  tracks: [likesRow("u", true), likesRow("v", true, { lib: "Mine" })], ...o });
const LIKES_VIEW = { active: "a", libraries: [{ id: "a", url: "link", name: "Mine" }] };
/** heldPage with Your Likes loaded, library `a` (named Mine) active and this list in it */
const likesPage = (p, list = likesRead(), where = "likes") => {
  const h = heldPage(p, where, "web/pages/likes.js");
  vm.runInContext(fs.readFileSync(path.join(ROOT, "web/lang/en/likes.js"), "utf8"), h.pg.ctx, { filename: "web/lang/en/likes.js" });
  h.pg.run(`DATA = ${JSON.stringify(LIKES_VIEW)}; LIKES = ${JSON.stringify(list)}; 0`);
  return h;
};
const likesState = (h) => h.pg.run("LIKES && { total: LIKES.total, have: LIKES.have, missing: LIKES.missing, rows: LIKES.tracks.map((r) => [r.url, r.in_active, r.in_playlist]) }");

test("lkChanged on a playlist: the row says it is out, or in again, and a read on its way is dropped", () => {
  const h = likesPage("win32");
  h.pg.run("LK_BUSY = { who: '1', seq: 1 }; lkChanged('u', false); 0");
  assert.strictEqual(h.pg.run("LK_BUSY"), null);
  assert.deepStrictEqual(likesState(h), { total: 2, have: 1, missing: 1, rows: [["u", false, ["Other"]], ["v", true, ["Mine", "Other"]]] });
  h.pg.run("lkChanged('u', true); 0");
  assert.deepStrictEqual(likesState(h).rows[0], ["u", true, ["Other", "Mine"]]);
  // no list of this account: there is nothing to keep
  h.pg.run("LIKES.who = '2'; lkChanged('u', false); 0");
  assert.strictEqual(h.pg.run("LIKES"), null);
});

test("lkChanged on a Likes library: the removed track's row goes, with its count", () => {
  const h = likesPage("win32", likesRead({ likes_lib: true }));
  h.pg.run("lkChanged('u', false); 0");
  assert.deepStrictEqual(likesState(h), { total: 1, have: 1, missing: 0, rows: [["v", true, ["Mine", "Other"]]] });
  h.pg.run("lkChanged('v', false); 0");
  assert.deepStrictEqual(likesState(h), { total: 0, have: 0, missing: 0, rows: [] });
  // an Undo brings it back with the next read, not in place
  h.pg.run("lkChanged('v', true); 0");
  assert.deepStrictEqual(likesState(h).rows, []);
});

testAsync("a removal on Your Likes keeps the other rows on screen while the new read is out, and so does its Undo", async () => {
  for (const p of OSES) {
    const h = likesPage(p);
    h.pg.run("var DRAWN = []; render = () => DRAWN.push(lkRows().length); scRemoveUrl('u'); 0");
    await h.answer("/api/sc/remove", { ...LIKES_VIEW, sc_result: { title: "T" } });
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/likes"], p + ": the list is read again");
    assert.deepStrictEqual(clone(h.pg.run("DRAWN")), [2], p + ": drawn once, with both rows");
    assert.deepStrictEqual(likesState(h).rows, [["u", false, ["Other"]], ["v", true, ["Mine", "Other"]]], p);
    assert.strictEqual(h.pg.run("DC.undo && DC.undo.url"), "u", p);
    h.pg.run(`dcKey(${JSON.stringify(PRIM[p] + "+KeyZ")}, false); 0`);
    await h.answer("/api/sc/add", { ...LIKES_VIEW, sc_result: { title: "T" } });
    assert.deepStrictEqual(likesState(h).rows[0], ["u", true, ["Other", "Mine"]], p + ": back");
  }
});

testAsync("on Your Likes an Add or a heart keeps the list, reads it behind, and an Add can be undone", async () => {
  for (const p of OSES) {
    // Add from the bar or its key (dcSet) on a track the list has
    const h = likesPage(p, likesRead({ tracks: [likesRow("u", false), likesRow("v", true, { lib: "Mine" })] }));
    h.pg.run("var TOASTS = []; toast = (msg, isErr, ms, action) => TOASTS.push([msg, action ? action.label : null, action]); 0");
    h.pg.run("dcSet('u', true); 0");
    await h.answer("/api/sc/add", { ...LIKES_VIEW, sc_result: { title: "T" } });
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/likes"], p + ": read again behind the list");
    assert.deepStrictEqual(likesState(h).rows[0], ["u", true, ["Other", "Mine"]], p);
    assert.strictEqual(h.pg.run("LIKES.tracks[0].kept"), true, p + ": the row stays until the read is drawn");
    assert.deepStrictEqual(clone(h.pg.run("TOASTS.map((x) => x.slice(0, 2))")), [["Added “T” to Mine", "Undo"]], p);
    await h.answer("/api/sc/likes", likesRead());
    // its Undo takes the track off the playlist it was added to
    h.pg.run("TOASTS[0][2].onclick(); 0");
    await h.settle();
    assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/remove"], p);
    await h.answer("/api/sc/remove", { ...LIKES_VIEW, sc_result: { title: "T" } });
    // the heart keeps the list too
    const g = likesPage(p);
    g.pg.run("toast = () => {}; dcLike('u', true); 0");
    await g.answer("/api/sc/like", { sc_like: { title: "T" } });
    assert.ok(g.pg.run("!!LIKES && LIKES.tracks.length === 2"), p + ": the list is gone");
    assert.deepStrictEqual(g.asked.map((a) => a.url), ["/api/sc/likes"], p);
  }
});

testAsync("scRemoveUrl while a write or a check is under way writes nothing and says to wait", async () => {
  for (const p of OSES) {
    for (const busy of ["DC.busy = true", "DC.removeCheck = true"]) {
      const h = likesPage(p);
      h.pg.run(`${busy}; scRemoveUrl('u'); 0`);
      await h.settle();
      assert.deepStrictEqual(h.asked, [], p + ": " + busy);
      assert.deepStrictEqual([...h.said], ["Still saving the last change. Try again in a moment"], p + ": " + busy);
    }
    // otherwise it removes from the playlist it was meant for
    const h = likesPage(p);
    h.pg.run("api = (u, body) => (done.push([u, body]), Promise.resolve({ sc_result: {} })); scRemoveUrl('u'); 0");
    await h.settle();
    assert.deepStrictEqual(clone(h.pg.ctx.done[0]), ["/api/sc/remove", { url: "u", lib: "a", link: "link" }], p);
    // an account that can't change the playlist gets the track's page instead
    const g = likesPage(p);
    g.pg.run("var OPENED = []; dcOpen = (url) => OPENED.push(url); SC.can = { ok: false }; scRemoveUrl('u'); 0");
    assert.deepStrictEqual([g.asked.length, clone(g.pg.run("OPENED"))], [0, ["u"]], p);
  }
});

testAsync("Your Likes offers Add or Remove only on a list read for the active playlist, and reads another one again", async () => {
  const h = likesPage("win32");
  h.pg.run("tag = artHtml = viaHtml = waitingBtn = linkBtn = titleLink = idArg = () => ''; waitingFile = () => null; 0");
  const row = (o, list = "LIKES") => h.pg.run(`lkRow({ ...LIKES.tracks[0], ...${JSON.stringify(o)} }, ${list})`);
  assert.ok(row({}).includes("lkMenu(this, ") && !row({}).includes("lkAdd"), row({}));
  assert.ok(row({ in_active: false }).includes("lkAdd('u')"));
  assert.ok(!row({ in_active: false }, "{ ...LIKES, likes_lib: true }").includes("lkAdd"), "a Likes library: every like is in it");
  for (const inActive of [true, false]) {
    const html = row({ in_active: inActive }, "{ ...LIKES, lib: 'b' }");
    assert.ok(!html.includes("lkAdd"), html);
  }
  // Remove is in the row's ⋯ menu, on the same terms
  h.pg.run("var MENUS = []; showMenu = (a, items) => MENUS.push(items.map((x) => x.label || x)); scMenuItems = () => []; LIKES.tracks[0].id = 1; 0");
  const menu = (change) => { h.pg.run(`MENUS.length = 0; ${change}; lkMenu(null, 1); 0`); return clone(h.pg.run("MENUS[0]")); };
  assert.deepStrictEqual(menu(""), ["-", "Remove from the playlist on SoundCloud"]);
  assert.deepStrictEqual(menu("LIKES.tracks[0].in_active = false"), []);
  // a Likes library: every like is in it, and Remove names the Likes
  assert.deepStrictEqual(menu("LIKES.likes_lib = true; SC.can = { ok: true, likes: true }"), ["-", "Remove from your Likes on SoundCloud"]);
  h.pg.run("LIKES.likes_lib = false; SC.can = { ok: true }; LIKES.tracks[0].in_active = true; 0");
  h.pg.run("PAGES.likes.onShow(); 0");
  assert.deepStrictEqual(h.asked, [], "the list of the active playlist is kept");
  h.pg.run("LIKES.lib = 'b'; PAGES.likes.onShow(); 0");
  assert.deepStrictEqual(h.asked.map((a) => a.url), ["/api/sc/likes"]);
  await h.answer("/api/sc/likes", likesRead());
  assert.strictEqual(h.pg.run("LIKES.lib"), "a");
});

// ---------------- bar markers on the waveforms (cues.js: kcBarList, kcBarsDraw, kcDraw) ----------------
/** a deck with a hand grid (120 BPM, a bar is 2 s) and the marker colours read from web/app.css's tokens; `draw` runs kcDraw on
 *  two recording contexts and answers what each filled: [colour, x, y, w, h] in order */
function barSetup() {
  const { pg } = deckSetup();
  const css = fs.readFileSync(path.join(ROOT, "web/app.css"), "utf8"), tok = {};
  for (const n of ["--wave-bar", "--wave-phrase"]) tok[n] = (css.match(new RegExp(n + ":\\s*([^;]+);")) || [])[1];
  assert.ok(tok["--wave-bar"] && tok["--wave-phrase"] && tok["--wave-bar"] !== tok["--wave-phrase"], "the tokens are in app.css");
  pg.ctx.getComputedStyle = () => ({ getPropertyValue: (n) => tok[n] });
  pg.ctx.document.documentElement = {};
  pg.run("KC.cues = []; KC.hand = { bpm: 120, ms: 0 }; DATA.settings = {}; 0");
  const rec = () => { const out = []; return { out, fillStyle: "", font: "", textBaseline: "", textAlign: "", fillRect(x, y, w, h) { out.push([this.fillStyle, x, y, w, h]); }, fillText() {}, measureText: () => ({ width: 10 }), beginPath() {}, moveTo() {}, lineTo() {}, fill() {}, save() {}, restore() {} }; };
  const draw = ({ W = 3000, H = 40, DW = 1000, DH = 200, at = 15000, span = 10000, dur = 600000 } = {}) => {
    const oc = rec(), dc = rec();
    pg.ctx.__oc = oc; pg.ctx.__dc = dc;
    pg.run(`kcDraw(__oc, ${W}, ${H}, __dc, ${DW}, ${DH}, ${at}, ${span}, ${dur}); 0`);
    return { over: oc.out, close: dc.out };
  };
  return { pg, draw, bar: tok["--wave-bar"], phrase: tok["--wave-phrase"] };
}
test("bar markers: a tick per bar and a line for every 8th bar on the overview, where the grid puts them", () => {
  const { pg, draw, bar, phrase } = barSetup();
  const list = pg.run("(() => { const L = kcBarList(600000); return { n: L.ms.length, ms: L.ms.slice(0, 3), no: L.no.slice(0, 3) }; })()");
  assert.deepStrictEqual(list, { n: 301, ms: [0, 2000, 4000], no: [1, 2, 3] });
  const { over } = draw();
  const lines = over.filter((r) => r[0] === phrase), ticks = over.filter((r) => r[0] === bar);
  // bars 1, 9, 17 … (every 8th from the first): 16 s apart = 80 px of 3000
  assert.deepStrictEqual(lines.slice(0, 3).map((r) => r[1]), [0, 80, 160]);
  assert.strictEqual(lines.length, 38);
  assert.ok(lines.every((r) => r[2] === 0 && r[3] >= 2 && r[4] === 40), "a highlighted bar is a line over the whole height");
  assert.strictEqual(ticks.length, 301 - 38, "the other bars have a tick");
  assert.ok(ticks.every((r) => r[2] === 0 && r[4] === 12 && r[3] === 1), "a bar tick is short and thin");
  assert.deepStrictEqual(ticks.slice(0, 2).map((r) => r[1]), [10, 20]);
  // every 16th, every 4th, none
  pg.run("DATA.settings.bar_phrase = 16; 0");
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 3).map((r) => r[1]), [0, 160, 320]);
  pg.run("DATA.settings.bar_phrase = 4; 0");
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 3).map((r) => r[1]), [0, 40, 80]);
  pg.run("DATA.settings.bar_phrase = 0; 0");
  const none = draw().over;
  assert.strictEqual(none.filter((r) => r[0] === phrase).length, 0);
  assert.strictEqual(none.filter((r) => r[0] === bar).length, 301);
});
test("bar markers: a corrected grid moves them at once; markers off draw none; a dense overview keeps only the highlighted bars", () => {
  const { pg, draw, bar, phrase } = barSetup();
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 2).map((r) => r[1]), [0, 80]);
  pg.run("KC.hand = { bpm: 120, ms: 500 }; 0");   // what kcSetGrid does before its request
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 2).map((r) => r[1]), [3, 83], "the first bar starts at 500 ms: 3 px");
  pg.run("KC.hand = { bpm: 60, ms: 0 }; 0");      // a bar is 4 s: the list follows the tempo
  assert.strictEqual(pg.run("kcBarList(600000).ms.length"), 151);
  pg.run("KC.hand = { bpm: 120, ms: 0 }; 0");
  // 300 px wide: a bar is 1 px, a highlighted one every 8 px
  const dense = draw({ W: 300 }).over;
  assert.strictEqual(dense.filter((r) => r[0] === bar).length, 0, "no tick for bars under 3 px apart");
  assert.strictEqual(dense.filter((r) => r[0] === phrase).length, 38);
  assert.strictEqual(draw({ W: 100 }).over.length, 0, "not even every 8th bar fits");
  // off: nothing on either waveform but the grid's own lines
  pg.run("DATA.settings.bar_marks = false; 0");
  const off = draw();
  assert.strictEqual(off.over.length, 0);
  assert.ok(!off.close.some((r) => r[0] === phrase), "no highlighted bar on the close-up either");
  pg.run("DATA.settings.bar_marks = true; delete DATA.settings.bar_phrase; 0");
  assert.strictEqual(draw().over.filter((r) => r[0] === phrase).length, 38, "on and every 8th bars are the defaults");
});
test("bar markers: the close-up colours the highlighted bar's line and number, the other bars keep theirs", () => {
  const { pg, draw, bar, phrase } = barSetup();
  // 10 s around 15 s in 1000 px: 100 px a second; bar starts at 10, 12, 14, 16, 18, 20 s; bar 9 starts at 16 s (x = 600)
  const { close } = draw();
  const at = (x) => close.find((r) => r[1] === x && r[2] === 0 && r[4] === 200);
  assert.deepStrictEqual(at(600), [phrase, 600, 0, 3, 200], "bar 9 is the highlighted one");
  assert.deepStrictEqual(at(400), [bar, 400, 0, 2, 200], "bar 8's start is an ordinary bar line");
  assert.ok(close.some((r) => r[0] === phrase && r[3] > 3 && r[2] === 2), "its number sits on the highlight colour");
  pg.run("DATA.settings.bar_phrase = 0; 0");
  assert.ok(!draw().close.some((r) => r[0] === phrase), "highlight off: only bar lines");
  pg.run("DATA.settings.bar_phrase = 8; DATA.settings.bar_marks = false; 0");
  const off = draw().close;
  assert.deepStrictEqual(off.find((r) => r[1] === 600 && r[4] === 200), [bar, 600, 0, 2, 200]);
});
test("bar markers: rekordbox's grid numbers its bars as the deck does, also before its first bar and after its last beat", () => {
  const { pg } = barSetup();
  // 12 beats of 120 BPM from 1 s, the first of them the 3rd of its bar
  pg.run(`KC.hand = null; KC.rb = { grid: Array.from({ length: 12 }, (_, i) => ({ ms: 1000 + i * 500, n: (i + 2) % 4 + 1, bpm: 120 })) }; 0`);
  const r = pg.run("(() => { const L = kcBarList(20000); return L.ms.map((ms, i) => [ms, L.no[i], kcBarOf(kcBeatAt(ms + 1))]); })()");
  assert.deepStrictEqual(r.slice(0, 3), [[2000, 1, 1], [4000, 2, 2], [6000, 3, 3]]);
  assert.ok(r.length >= 9 && r.every(([, a, b]) => a === b), JSON.stringify(r));
  assert.strictEqual(r[r.length - 1][0] % 2000, 0);
});

// ---------------- the phrase start bar: where the highlighted bars begin (cues.js: kcPhraseBar, kcPhraseSet, kcPhraseMenu) ----------------
/** barSetup with an open, loaded file (600 s), the page's api recorded, the play head at `sec` seconds */
function phraseSetup(sec = 15) {
  const s = barSetup(), asked = [];
  s.pg.ctx.api = async (url, body) => { asked.push([url, body]); return {}; };
  s.pg.ctx.toast = () => {};
  s.pg.run(`KP.wavePath = KSEL; KP.wave = { dur: 600 }; KC.loading = false; KC.phr = 1; 0`);
  const audio = s.pg.ctx.AUDIO; audio.currentTime = sec;
  return { ...s, asked, audio };
}
test("phrase start bar: the highlighted bars count from it on both waveforms and none before it", () => {
  const { pg, draw, phrase } = phraseSetup();
  assert.strictEqual(pg.run("kcPhraseBar()"), 1);
  pg.run("KC.phr = 3; 0");   // 120 BPM: a bar is 2 s, 5 px of 3000 a second
  const over = draw().over.filter((r) => r[0] === phrase).map((r) => r[1]);
  assert.deepStrictEqual(over.slice(0, 3), [20, 100, 180], "bars 3, 11, 19, none at bar 1");
  assert.ok(!over.includes(0), "nothing at bar 1");
  assert.strictEqual(over.length, 38, "bars 3 to 299");
  assert.deepStrictEqual(pg.run("[1, 2, 3, 4, 10, 11].map((b) => kcBarIsPhrase(b, 8))"), [false, false, true, false, false, true]);
  // the close-up: from bar 2 every 4th bar is 2, 6, 10: bar 10 starts at 18 s (x 800), bar 9 (x 600) is an ordinary one
  pg.run("KC.phr = 2; DATA.settings.bar_phrase = 4; 0");
  const { close } = draw(), at = (x) => close.find((r) => r[1] === x && r[2] === 0 && r[4] === 200);
  assert.strictEqual(at(800)[0], phrase);
  assert.notStrictEqual(at(600)[0], phrase);
  // another file: the anchor starts again at bar 1
  pg.run("KC.phr = 1; 0");
  assert.strictEqual(at.call(null, 600) && draw().close.find((r) => r[1] === 600 && r[4] === 200)[0], phrase, "bar 9 again");
});
test("phrase start bar: Here takes the bar under the play head, + and - move a whole bar, Reset goes back to bar 1; each change is sent once", async () => {
  const { pg, asked, audio } = phraseSetup(25);   // 25 s is in bar 13 (a bar is 2 s)
  const run = (code) => vm.runInContext(code, pg.ctx);
    await run("kcPhraseEdit('here')");
  assert.deepStrictEqual(clone(asked), [["/api/track/phrase-bar", { path: pg.run("KSEL"), bar: 13 }]]);
  assert.strictEqual(pg.run("kcPhraseBar()"), 13);
  await run("kcPhraseEdit('here')");
  assert.strictEqual(asked.length, 1, "the same bar again asks nothing");
  await run("kcPhraseEdit('more')"); await run("kcPhraseEdit('less')"); await run("kcPhraseEdit('less')");
  assert.deepStrictEqual(asked.slice(1).map((a) => a[1].bar), [14, 13, 12]);
  audio.currentTime = 0.5;   // before the first bar's end: bar 1
  await run("kcPhraseEdit('here')");
  assert.strictEqual(pg.run("kcPhraseBar()"), 1);
  await run("kcPhraseEdit('reset')");
  assert.strictEqual(asked.length, 5, "already bar 1");
  await run("kcPhraseSet(9)"); await run("kcPhraseEdit('reset')");
  assert.deepStrictEqual(asked.slice(5).map((a) => a[1].bar), [9, 1]);
});
test("phrase start bar: - goes below bar 1 to 0, -1 … down to -31, + comes back, Reset is bar 1", async () => {
  const { pg, asked } = phraseSetup(0.5);
  const run = (code) => vm.runInContext(code, pg.ctx);
  await run("kcPhraseEdit('less')"); await run("kcPhraseEdit('less')");
  assert.deepStrictEqual(asked.map((a) => a[1].bar), [0, -1]);
  assert.strictEqual(pg.run("kcPhraseBar()"), -1);
  await run("kcPhraseEdit('more')");
  assert.strictEqual(pg.run("kcPhraseBar()"), 0);
  await run("kcPhraseEdit('more')");
  assert.strictEqual(pg.run("kcPhraseBar()"), 1);
  assert.deepStrictEqual(asked.map((a) => a[1].bar), [0, -1, 0, 1]);
  await run("kcPhraseSet(-500)");   // the end of the way back is a phrase less one bar: -7 for every 8th
  assert.strictEqual(pg.run("kcPhraseBar()"), -7);
  assert.strictEqual(asked[asked.length - 1][1].bar, -7);
  const n = asked.length;
  await run("kcPhraseEdit('less')");
  assert.strictEqual(asked.length, n, "nothing earlier than -7");
  assert.ok(/data-ph="less"[^>]*disabled/.test(pg.run("kcPhraseHtml()")));
  await run("kcPhraseEdit('reset')");
  assert.strictEqual(asked[asked.length - 1][1].bar, 1);
  pg.run("KC.phr = 0; 0");   // a file kept at 0 shows 0 and its "-" is open, its reset is too
  const html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes('id="kc-phbar" role="status">0<') && !/data-ph="less"[^>]*disabled/.test(html) && /data-ph="reset"(?! disabled)/.test(html), html);
  pg.run("KC.phr = 'x'; 0"); assert.strictEqual(pg.run("kcPhraseBar()"), 1);
  pg.run("KC.phr = 1; DATA.settings.bar_phrase = 32; 0");
  await run("kcPhraseSet(-500)");
  assert.strictEqual(pg.run("kcPhraseBar()"), -31, "every 32nd bar: down to -31");
});
test("phrase length: a file's own length (4, 8, 16, 32) wins over the setting, Default follows it; the start moves by whole phrases when it is too early", async () => {
  const { pg, asked, draw, phrase } = phraseSetup(0.5);
  const run = (code) => vm.runInContext(code, pg.ctx);
  assert.strictEqual(pg.run("kcPhraseLen()"), 8, "none set: Settings' 8");
  let html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes("Phrase length") && html.includes('value="" selected>Default (8)<') && html.includes('<option value="16">16 bars<'), html);
  await run("kcPhraseLenSet(16)");
  assert.deepStrictEqual(clone(asked), [["/api/track/phrase-bar", { path: pg.run("KSEL"), len: 16 }]], "only the length is sent when the start stays");
  assert.strictEqual(pg.run("kcPhraseLen()"), 16);
  assert.deepStrictEqual(pg.run("[1, 8, 9, 16, 17, 33].map((b) => kcBarIsPhrase(b, kcPhraseLen()))"), [true, false, false, false, true, true]);
  // the overview and the close-up use it: bars 1, 17, 33 (a bar is 2 s, 5 px of 3000 a second)
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 3).map((r) => r[1]), [0, 160, 320]);
  assert.ok(pg.run("kcPhraseHtml()").includes('<option value="16" selected>'));
  await run("kcPhraseLenSet(16)");
  assert.strictEqual(asked.length, 1, "the same length again asks nothing");
  // a start before the track: -15 fits every 16th, then a shorter phrase moves it by whole phrases to -7 (-15 + 8), the same count
  await run("kcPhraseSet(-15)");
  assert.deepStrictEqual(pg.run("[1, 2, 9, 17, 25].map((b) => kcBarIsPhrase(b, 16))"), [true, false, false, true, false], "-15 + 16 = bar 1");
  assert.strictEqual(pg.run("kcPhraseBar()"), -15);
  await run("kcPhraseLenSet(8)");
  assert.strictEqual(pg.run("kcPhraseBar()"), -7);
  assert.deepStrictEqual(clone(asked[asked.length - 1][1]), { path: pg.run("KSEL"), len: 8, bar: -7 });
  assert.deepStrictEqual(pg.run("[1, 2, 9, 17, 25].map((b) => kcBarIsPhrase(b, 8))"), [true, false, true, true, true], "-7 + 8 = bar 1: the phase of the count (-15 mod 8) is kept");
  // Default again, and Settings off: the row stays (the file's own length turns the highlight on for it), the first fits Default (off)
  await run("kcPhraseLenSet(null)");
  assert.strictEqual(asked[asked.length - 1][1].len, null);
  assert.strictEqual(pg.run("kcPhraseLen()"), 8);
  pg.run("DATA.settings.bar_phrase = 0; KC.phr = 1; 0");
  assert.strictEqual(pg.run("kcPhraseLen()"), 0);
  assert.strictEqual(draw().over.filter((r) => r[0] === phrase).length, 0, "no length at all: no highlight");
  html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes("Default (off)") && !html.includes("Highlighted: bars"), html);
  assert.strictEqual(pg.run("kcPhraseMenu({ getBoundingClientRect: () => ({ left: 0, width: 1000 }) }, 600, 50)"), false, "no highlight, no menu");
  await run("kcPhraseLenSet(4)");
  assert.deepStrictEqual(draw().over.filter((r) => r[0] === phrase).slice(0, 3).map((r) => r[1]), [0, 40, 80], "its own 4 bars: on for this file only");
  assert.strictEqual(pg.run("kcPhraseMin()"), -3);
  // another file starts with none
  pg.run("KC.plen = null; 0");
  assert.strictEqual(pg.run("kcPhraseLen()"), 0);
});
test("phrase start bar: an anchor of 0 or below counts on from before the track; bars start at 1, so bar 1 is not highlighted unless it counts", () => {
  const { pg, draw, phrase } = phraseSetup();
  pg.run("KC.phr = 0; 0");   // every 8th from bar 0: 8, 16, 24 (a bar is 2 s, 5 px of 3000 a second)
  assert.deepStrictEqual(pg.run("[0, 1, 2, 7, 8, 9, 16, 24, 25].map((b) => kcBarIsPhrase(b, 8))"), [false, false, false, false, true, false, true, true, false]);
  const over = draw().over.filter((r) => r[0] === phrase).map((r) => r[1]);
  assert.deepStrictEqual(over.slice(0, 3), [70, 150, 230], "bars 8, 16, 24 start at 14, 30, 46 s");
  assert.ok(!over.includes(0), "nothing at bar 1");
  // -2 with every 4th: 2, 6, 10 (the bar after the anchor's own count: -2, 2, 6 …)
  pg.run("KC.phr = -2; DATA.settings.bar_phrase = 4; 0");
  assert.deepStrictEqual(pg.run("[1, 2, 3, 5, 6, 10, 11, 14].map((b) => kcBarIsPhrase(b, 4))"), [false, true, false, false, true, true, false, true]);
  const { close } = draw(), at = (x) => close.find((r) => r[1] === x && r[2] === 0 && r[4] === 200);
  assert.strictEqual(at(800)[0], phrase, "bar 10 starts at 18 s");
  assert.notStrictEqual(at(600)[0], phrase, "bar 9 is an ordinary one");
  // a count that reaches bar 1 highlights it: -3 with every 4th is 1, 5, 9
  pg.run("KC.phr = -3; 0");
  assert.deepStrictEqual(pg.run("[1, 2, 5, 9].map((b) => kcBarIsPhrase(b, 4))"), [true, false, true, true]);
  // the row: the first highlighted bars and the line saying it is before the track
  pg.run("KC.phr = 0; DATA.settings.bar_phrase = 8; 0");
  let html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes("bars 8, 16, 24 and on") && html.includes("Before the track starts"), html);
  pg.run("KC.phr = -2; DATA.settings.bar_phrase = 4; 0");
  html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes(">-2<") && html.includes("bars 2, 6, 10 and on") && html.includes("Before the track starts"), html);
  pg.run("KC.phr = 1; 0");
  assert.ok(!pg.run("kcPhraseHtml()").includes("Before the track starts"));
  pg.run("KC.phr = 3; 0");
  assert.ok(!pg.run("kcPhraseHtml()").includes("Before the track starts"));
});
test("phrase start bar: a bar past the track's end stands at the last bar; the grid changing leaves the bar number as it is", async () => {
  const { pg, asked, draw, phrase } = phraseSetup();
  const run = (code) => vm.runInContext(code, pg.ctx);
  await run("kcPhraseSet(99999)");
  assert.deepStrictEqual(asked.map((a) => a[1].bar), [301], "600 s of 2 s bars: the last bar is 301");
  pg.run("KC.phr = 500; 0");   // kept from a longer file
  draw();
  assert.strictEqual(pg.run("kcPhraseBar()"), 301);
  pg.run("KC.phr = 5; 0");
  const first = (x) => x.over.filter((r) => r[0] === phrase)[0][1];
  assert.strictEqual(first(draw()), 40, "bar 5 starts at 8 s");
  pg.run("KC.hand = { bpm: 120, ms: 500 }; 0");   // the grid moves by half a second: the same bar number
  assert.strictEqual(first(draw()), 43, "bar 5 follows the grid (8.5 s)");
  assert.strictEqual(pg.run("kcPhraseBar()"), 5);
});
test("phrase start bar: right-click on the close-up offers to start the phrases at the bar under the pointer; the control row shows the bar", async () => {
  const { pg, asked } = phraseSetup(15);
  const items = [];
  pg.ctx.showMenu = (_a, list) => items.push(...list);
  pg.run("KP.zoom = 10; 0");
  pg.ctx.det = { getBoundingClientRect: () => ({ left: 0, width: 1000 }) };
  assert.strictEqual(pg.run("kcPhraseMenu(det, 600, 50)"), true);   // 15 s + 1 s: bar 9
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].label, "Start phrases at bar 9");
  assert.ok(!items[0].disabled);
  await items[0].onclick();
  assert.deepStrictEqual(asked.map((a) => a[1].bar), [9]);
  items.length = 0; pg.run("kcPhraseMenu(det, 600, 50)");
  assert.ok(items[0].disabled, "already the phrase start");
  pg.run("DATA.settings.bar_phrase = 0; 0");
  assert.strictEqual(pg.run("kcPhraseMenu(det, 600, 50)"), false, "no highlight, no menu");
  pg.run("DATA.settings.bar_phrase = 8; KC.phr = 3; 0");
  const html = pg.run("kcPhraseHtml()");
  assert.ok(html.includes("Phrases start at bar") && html.includes(">3<") && html.includes("Bars 3") === false && html.includes("bars 3, 11, 19"), html);
  assert.ok(/data-ph="here"/.test(html) && /data-ph="reset"(?! disabled)/.test(html));
  pg.run("KC.phr = 1; 0");
  assert.ok(/data-ph="reset" disabled/.test(pg.run("kcPhraseHtml()")) && !/data-ph="less"[^>]*disabled/.test(pg.run("kcPhraseHtml()")), "at bar 1 only Back to bar 1 is closed: - goes on to 0");
});

// ---------------- Track analysis: the rekordbox playlists in the list's filter (web/pages/keysrb.js, keys.js) ----------------
/** keys.js and keysrb.js with the page's globals stubbed: `rbOn` rekordbox readable, `tree` / `lists` what POST /api/rblib answers
 *  (an Error with a code to fail), the collection's files (`files`), the file in the deck (`ksel`), the browser's storage (`store`)
 *  and `fail` (a playlist whose tracks can't be read). `queue`: what the player was handed, `played`: the files kpSelect opened */
const TA_FILES = ["web/lang/en/common.js", "web/lang/pl/common.js", "web/listkit.js", "web/lang/en/err.js", "web/lang/en/keys.js", "web/lang/en/keysrb.js", "web/lang/pl/keys.js", "web/lang/pl/keysrb.js", "web/pages/keys.js", "web/pages/keysrb.js"];
const TA_SRC = TA_FILES.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]);
function taPage(o = {}) {
  const pg = page("win32"), asked = [], played = [], queue = [], store = o.store || {}, menu = { open: null };
  const files = o.files || ["/m/a.wav", "/m/b.wav", "/m/c.wav", "/m/d.wav"];
  const answer = (url, body) => {
    asked.push(body);
    if (body.op === "tree") { if (o.tree instanceof Error) throw o.tree; return o.tree || TA_TREE; }
    const id = body.op === "collection" ? (body.only ? "*none" : "*all") : body.id;   // the collection's lists are named as the server names them
    if (o.fail === id) throw Object.assign(new Error("x"), { code: "rb_db_unreadable" });
    return { id, rows: (o.lists || TA_LISTS)[id] || [] };
  };
  Object.assign(pg.ctx, {
    PAGE: "keys", PAGES: {}, played, queue, toast: () => {}, render: () => { pg.ctx.renders = (pg.ctx.renders || 0) + 1; }, renders: 0,
    plSetQueue: (q) => queue.push(q), kSyncHtml: () => "", artTile: () => "",   // the row's cover (pages/extras.js): not under test
    emptyHtml: (e) => `<div class="empty">${e.title}${e.acts || ""}</div>`, errHtml: String, kpBuild: () => {}, MENU: null, setTimeout, clearTimeout, window: { addEventListener: () => {} },
    Q: "", DATA: { settings: {} }, closeMenu: () => {}, go: () => {}, topOverlay: () => null,
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    document: { activeElement: null, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener: () => {} },
    api: async (url, body) => answer(url, body),
  });
  for (const [f, src] of TA_SRC) vm.runInContext(src, pg.ctx, { filename: f });
  Object.assign(pg.ctx, { kpSelect: (p) => played.push(p), kpRowInView: () => {} });   // the deck and the row's scroll: not under test
  pg.run(`KEYS = { rb: { on: ${o.rbOn !== false} }, files: ${JSON.stringify(files.map((p, i) => ({ path: p, disp: "Trance/" + p.slice(3), base: p.slice(3), title: "File " + p.slice(3, 4), key: "8A", cam: "8A", rb: { bpm: 120 + i } })))} }; KSEL = ${JSON.stringify(o.ksel || "")}; 0`);
  const body = (q = "") => pg.run(`PAGES.keys.body(${JSON.stringify(q)})`);
  // `menu`: the source button's menu; `filters`: the items of Show; `shown`: the rows' order after the next draw
  const later = (code) => vm.runInContext(code, pg.ctx);
  return { pg, asked, played, queue, store, body, menu: () => pg.run("kSrcHtml()"), filters: () => pg.run("K_SHOW.items()"), later,
    shown: () => clone(pg.run("(PAGES.keys.body(''), KP.order)")), order: () => pg.run("KP.order") };
}
const taNode = (id, parent, seq, name, kind, n) => ({ id, parent, seq, name, kind, n });
const TA_TREE = { source: "live", at: 0, cloud: false, missing: [], tags: [], nodes: [
  taNode("f", "root", 1, "Sets", "folder", null), taNode("p1", "f", 1, "Warm up", "playlist", 5), taNode("s1", "root", 2, "Fast", "smart", null), taNode("p2", "root", 3, "Favourites", "playlist", 1) ] };
const taRow = (no, title, file, exists = true) => ({ no, title, artist: "Artist " + no, bpm: 128, key: "8A", key_show: "8A", file: file ? { path: file, disp: "Trance/" + title } : null, exists });
// rekordbox's order is not the collection's: c, then a file rekordbox has that is not listed, then a, a missing file, then b
const TA_LISTS = { p1: [taRow(1, "Third", "/m/c.wav"), taRow(2, "Not mine", null), taRow(3, "First", "/m/a.wav"), taRow(4, "Gone", null, false), taRow(5, "Outside the list", "/m/elsewhere.wav")], p2: [taRow(1, "Second", "/m/b.wav")] };
const settle = () => new Promise((r) => setImmediate(r));
const rows = (html) => (html.match(/<(?:button|div) class="kp-row[^>]*>/g) || []);

const taSrc = (html) => (html.match(/<button type="button" class="btn btn-sm ka-src[\s\S]*?<\/button>/) || [""])[0];
const taShow = (html) => (html.match(/<button type="button" class="btn show-btn[^>]*>/) || [""])[0];

testAsync("no source button and no playlists, and the library is never asked, where rekordbox can't be read", async () => {
  const h = taPage({ rbOn: false });
  assert.ok(!h.body().includes('id="ka-src"'), h.body());
  assert.ok(!h.menu().includes("co-grp"), h.menu());
  assert.deepStrictEqual(clone(h.asked), [], "no request to /api/rblib");
  // of the filters only the one that needs no rekordbox
  assert.deepStrictEqual([...h.filters().matchAll(/data-show="(\w+)"/g)].map((m) => m[1]), ["nokey"]);
  // the analysis can be read but the library answers "no database": the group is gone once the answer is in
  const gone = taPage({ tree: Object.assign(new Error("no db"), { code: "rb_db_missing" }) });
  await gone.later("krbEnsure()");
  await gone.later("krbRead()");
  assert.ok(!gone.menu().includes("co-grp"), gone.menu());
  // a library that exists but fails to read: the group is one entry that says so and tries again
  const bad = taPage({ tree: Object.assign(new Error("x"), { code: "rb_db_unreadable" }) });
  await bad.later("krbRead()");
  const html = bad.menu();
  assert.ok(html.includes("rekordbox playlists") && html.includes("data-retry") && html.includes("Could not read the playlists") && html.includes("Try again") && !html.includes('data-src="p1"'), html);
});

testAsync("the source menu reads the library when it opens: the whole collection, then the playlists as paths with their counts (not the intelligent ones)", async () => {
  const h = taPage();
  assert.deepStrictEqual(clone(h.asked), [], "nothing is read before the menu or a chosen playlist needs it");
  assert.ok(taSrc(h.body()).includes("Tracks: whole collection"), h.body());
  // before the answer: the heading and a line that it is reading
  assert.ok(/co-wait" [^>]*disabled/.test(h.menu()) && h.menu().includes("Reading the playlists"), h.menu());
  h.pg.run("krbEnsure(); 0");
  await settle();
  assert.deepStrictEqual(clone(h.asked), [{ op: "tree" }]);
  const html = h.menu();
  assert.ok(/data-src=""[^>]*><i class="led"><\/i><span class="nm">Whole collection<\/span><span class="n">4<\/span>/.test(html), html);
  assert.ok(html.indexOf('data-src=""') < html.indexOf("co-grp") && html.indexOf("co-grp") < html.indexOf('data-src="p1"'), "the group follows the collection");
  assert.ok(html.includes("<span class=\"nm\">Sets / Warm up</span><span class=\"n\">5</span>") && html.includes("<span class=\"nm\">Favourites</span><span class=\"n\">1</span>") && !html.includes("Fast"), html);
  assert.ok(html.indexOf("Sets / Warm up") < html.indexOf("Favourites"), "tree order");
  assert.ok(/co-grp[^>]*>.*<span class="n">2<\/span>/.test(html), "the heading carries the number of playlists");
  await h.later("krbEnsure()");
  assert.strictEqual(h.asked.length, 1, "the tree is cached: opening the menu again asks nothing");
  // the page shown again reads it again, the next time it is needed
  h.pg.run("krbShow(); 0"); await h.later("krbEnsure()");
  assert.strictEqual(h.asked.length, 2);
  // the same menu in Polish
  const pl = taPage(); pl.pg.run("I18N.init('pl'); 0");
  await pl.later("krbRead()");
  assert.ok(pl.menu().includes("Playlisty rekordboxa") && pl.menu().includes("Cała kolekcja"), pl.menu());
  assert.ok(taSrc(pl.body()).includes("Utwory: cała kolekcja"), pl.body());
});

testAsync("Show: several filters at once (one of a group, every group), counted, remembered; the old toggle is read once", async () => {
  const h = taPage({ files: ["/m/a.wav", "/m/b.wav", "/m/c.wav", "/m/d.wav", "/m/e.wav"] });
  // a: 3 cues, b: none, c: not in rekordbox, d: one memory cue, e: none
  h.pg.run("KEYS.files[0].rb.cues = 3; KEYS.files[1].rb.cues = 0; KEYS.files[2].rb = null; KEYS.files[3].rb.cues = 1; KEYS.files[4].rb.cues = 0; 0");
  assert.strictEqual(rows(h.body()).length, 5);
  assert.ok(taShow(h.body()).includes('title="Show: all"'), h.body());
  assert.ok(!h.body().includes("list-n"), "no count line while the whole list is on screen");
  assert.deepStrictEqual([...h.filters().matchAll(/data-show="(\w+)"/g)].map((m) => m[1]), ["nokey", "differ", "rb", "norb", "nocue", "unsaved"]);
  h.pg.run("K_SHOW.toggle('nocue'); 0");
  let html = h.body();
  assert.deepStrictEqual(h.order(), ["/m/b.wav", "/m/c.wav", "/m/e.wav"], "the deck and the queue go through the same files");
  assert.ok(/<b>3<\/b> of 5 tracks/.test(html) && html.includes('id="show-keys-clear"') && taShow(html).includes("only without cues"), html);
  assert.deepStrictEqual(clone(h.pg.ctx.PREFS["show.keys"]), ["nocue"], "remembered");
  assert.ok(/data-show="nocue"[\s\S]*?<span class="n">3<\/span>/.test(h.filters()), h.filters());
  // across groups: and; within a group: or
  h.pg.run("KEYS.files[1].rb.key = 'Am'; KEYS.files[4].rb.key = 'Am'; K_SHOW.set(['nocue', 'rb']); 0");
  assert.deepStrictEqual(h.shown(), ["/m/b.wav", "/m/e.wav"], "Analysed and without cues");
  h.pg.run("K_SHOW.set(['rb', 'norb']); 0");
  assert.deepStrictEqual(h.shown(), ["/m/a.wav", "/m/b.wav", "/m/c.wav", "/m/d.wav", "/m/e.wav"], "analysed or not in rekordbox");
  // a search narrows it too
  h.pg.run("K_SHOW.set(['nocue']); 0");
  assert.strictEqual(rows(h.body("b.wav")).length, 1);
  // nothing left: said, with the way back that takes the filters off
  h.pg.run("KEYS.files.forEach(f => { f.rb = { cues: 1 }; }); 0");
  const none = h.body();
  assert.strictEqual(rows(none).length, 0); assert.ok(none.includes("kShowAll()") && none.includes("Show all"), none.slice(-300));
  h.pg.run("kShowAll(); 0");
  assert.strictEqual(rows(h.body()).length, 5); assert.deepStrictEqual(clone(h.pg.ctx.PREFS["show.keys"]), []);
  // the toggle of an older version is one of the filters now: read once, then forgotten
  const old = taPage({ store: { "djhq.keys.nocue": "1" } });
  old.pg.run("KEYS.files[0].rb.cues = 2; 0");
  assert.deepStrictEqual(old.shown(), ["/m/b.wav", "/m/c.wav", "/m/d.wav"]);
  assert.deepStrictEqual(clone(old.pg.ctx.PREFS["show.keys"]), ["nocue"]);
  assert.strictEqual(old.store["djhq.keys.nocue"], undefined);
  // Polish
  old.pg.run("I18N.init('pl'); 0");
  assert.ok(taShow(old.body()).includes("tylko bez cue"), old.body());
  // no rekordbox on this computer: its filters are not offered and do not filter, even when one was left on
  const off = taPage({ rbOn: false });
  off.pg.ctx.PREFS["show.keys"] = ["nocue", "differ"];
  assert.strictEqual(rows(off.body()).length, 4);
});

testAsync("sorting: title, artist, key on the wheel, BPM; the deck's order follows", async () => {
  const h = taPage({ files: ["/m/c.wav", "/m/a.wav", "/m/b.wav"] });
  h.pg.run("KEYS.files[0].key = '2A'; KEYS.files[1].key = '10B'; KEYS.files[2].key = '2B'; KEYS.files[0].rb.bpm = 130; KEYS.files[1].rb.bpm = 120; KEYS.files[2].rb = null; 0");
  assert.deepStrictEqual(h.shown(), ["/m/c.wav", "/m/a.wav", "/m/b.wav"], "the list's order");
  assert.ok(h.body().includes("List order"), h.body());
  h.pg.run("K_SORT.set('title'); 0");
  assert.deepStrictEqual(h.shown(), ["/m/a.wav", "/m/b.wav", "/m/c.wav"]);
  h.pg.run("K_SORT.set('key'); 0");
  assert.deepStrictEqual(h.shown(), ["/m/c.wav", "/m/b.wav", "/m/a.wav"], "2A, 2B, 10B");
  h.pg.run("K_SORT.set('bpm', 'desc'); 0");
  assert.deepStrictEqual(h.shown(), ["/m/c.wav", "/m/a.wav", "/m/b.wav"], "a file without a BPM comes last");
});

testAsync("a filter over a rekordbox playlist: its tracks in order, filtered, the tracks that are not files left out; and In no playlist", async () => {
  // c has two cues, a none, b four; the others of p1 are not files of the list
  const tree = { ...TA_TREE, collection: { n: 5, orphans: 3 } };
  const lists = { ...TA_LISTS, "*none": [taRow(1, "Lonely", "/m/a.wav"), taRow(2, "Busy", "/m/b.wav"), taRow(3, "Not mine", null)] };
  const h = taPage({ tree, lists });
  h.pg.run("KEYS.files[0].rb.cues = 0; KEYS.files[1].rb.cues = 4; KEYS.files[2].rb.cues = 2; K_SHOW.set(['nocue']); 0");
  await h.later("krbRead()");
  h.pg.run("kSetSource('p1'); 0");
  await settle();
  let html = h.body();
  assert.deepStrictEqual(clone(h.order()), ["/m/a.wav"], "p1 is c, a; c has cues");
  assert.strictEqual(rows(html).length, 1, "the tracks that are not files of the collection are left out");
  assert.ok(!html.includes("Not mine") && !html.includes("Gone") && /<b>1<\/b> of 5 tracks/.test(html), html);
  assert.ok(taSrc(html).includes("Sets / Warm up"), taSrc(html));
  assert.strictEqual(h.store["djhq.keys.rbpl"], "p1");
  // the filter off: the whole playlist again, in its order, the others dimmed in their places
  h.pg.run("K_SHOW.set([]); 0");
  html = h.body();
  assert.strictEqual(rows(html).length, 5); assert.deepStrictEqual(clone(h.order()), ["/m/c.wav", "/m/a.wav"]);
  // sorting a playlist
  h.pg.run("K_SORT.set('title'); 0");
  assert.deepStrictEqual(h.shown(), ["/m/a.wav", "/m/c.wav"]);
  h.pg.run("K_SORT.set(''); K_SHOW.set(['nocue']); kSetSource('p2'); 0");
  await settle();
  html = h.body();
  assert.strictEqual(rows(html).length, 0); assert.ok(html.includes("kShowAll()"), html);
  h.pg.run("kShowAll(); 0");
  assert.deepStrictEqual(h.shown(), ["/m/b.wav"], "the filters off first, the playlist stays");
  // In no playlist: the tracks of the collection that are in none
  h.pg.run("kSetSource('*none'); K_SHOW.set(['nocue']); 0");
  await settle();
  assert.deepStrictEqual(clone(h.asked.at(-1)), { op: "collection", only: "orphans" });
  assert.strictEqual(h.store["djhq.keys.rbpl"], "*none");
  assert.deepStrictEqual(h.shown(), ["/m/a.wav"], "in no playlist and without cues");
});

testAsync("choosing a playlist shows the same list with its tracks in its order: files as rows, the others dimmed in their place and not clickable", async () => {
  const h = taPage({ ksel: "/m/a.wav" });
  await h.later("krbRead()");
  h.pg.run("kSetSource('p1'); 0");
  await settle();
  assert.deepStrictEqual(clone(h.asked), [{ op: "tree" }, { op: "list", id: "p1" }]);
  const html = h.body();
  const r = rows(html);
  assert.strictEqual(r.length, 5, "every track of the playlist is a row of the list, in rekordbox's order");
  const files = [...html.matchAll(/class="kp-row( on)?" role="option" aria-selected="(\w+)" tabindex="(-?\d)" data-path="([^"]+)"/g)].map((m) => m[4]);
  assert.deepStrictEqual(files, ["/m/c.wav", "/m/a.wav"], "the collection's files, in the playlist's order (not the list's)");
  assert.ok(html.indexOf('data-path="/m/c.wav"') < html.indexOf("Not mine") && html.indexOf("Not mine") < html.indexOf('data-path="/m/a.wav"') && html.indexOf('data-path="/m/a.wav"') < html.indexOf("Gone"), "dimmed rows stand in their place");
  const off = html.match(/<div class="kp-row off"[\s\S]*?<\/div>/g);
  assert.strictEqual(off.length, 3);
  for (const [row, why] of [[off[0], "Not in your collection"], [off[1], "File missing"], [off[2], "Not in your collection"]]) {
    assert.ok(row.includes('aria-disabled="true"') && !row.includes("onclick") && !row.includes("data-path") && !row.includes("tabindex"), row);
    assert.ok(row.includes(why), row);
  }
  assert.ok(html.includes("kp-row on") && html.includes('data-path="/m/a.wav"'), "the file in the deck is marked as in any list");
  assert.ok(/class="kp-k[^"]*"[^>]*>8A/.test(html) && html.includes("onclick=\"kpSelect(this.dataset.path)\""), "the normal row: key, click loads");
  assert.ok(taSrc(html).includes("Sets / Warm up") && taSrc(html).includes("ka-src on"), "the source button names the playlist as a path");
  // the deck's ◀ ▶ and n / N, and the queue, follow the list: the files only, in the playlist's order
  assert.deepStrictEqual(h.order(), ["/m/c.wav", "/m/a.wav"]);
  assert.deepStrictEqual(clone(h.queue[h.queue.length - 1].paths), ["/m/c.wav", "/m/a.wav"]);
  h.pg.run("KSEL = '/m/c.wav'; kpStep(1); 0");
  assert.deepStrictEqual(clone(h.played), ["/m/a.wav"], "next goes to the next file of the playlist, over the dimmed rows");
  h.pg.run("KSEL = '/m/c.wav'; kpStep(-1); 0");
  assert.strictEqual(h.played.length, 1, "nothing before the first");
  // a search keeps the rows that match (a file by its name, another track by title or artist)
  const found = h.body("not mine");
  assert.strictEqual(rows(found).length, 1);
  assert.ok(found.includes("Not mine"));
  // another playlist: its own list; the whole collection again: the plain list
  h.pg.run("kSetSource('p2'); 0"); await settle();
  assert.deepStrictEqual(h.shown(), ["/m/b.wav"]);
  h.pg.run("kSetSource(''); 0");
  assert.deepStrictEqual(h.shown(), ["/m/a.wav", "/m/b.wav", "/m/c.wav", "/m/d.wav"]);
  assert.strictEqual(h.store["djhq.keys.rbpl"], undefined, "the whole collection forgets the playlist");
});

testAsync("the list says it is reading, or that it could not, while the chosen playlist has no rows (Try again reads again)", async () => {
  const h = taPage({ fail: "p1" });
  await h.later("krbRead()");
  h.pg.run("kSetSource('p1'); 0");
  assert.ok(h.body().includes("Reading the playlist"), "busy: the spinner line in the list");
  await settle();
  const html = h.body();
  assert.ok(html.includes("kp-state-err") && html.includes("Try again") && html.includes("krbReadList(&quot;p1&quot;)") && rows(html).length === 0, html);
  assert.deepStrictEqual(h.order(), [], "no files to step over");
  // an empty playlist
  const e = taPage({ lists: { p1: [] } });
  await e.later("krbRead()"); e.pg.run("kSetSource('p1'); 0"); await settle();
  assert.ok(e.body().includes("This playlist has no tracks") && e.body().includes("kShowCollection()"), e.body());
});

testAsync("the chosen playlist is remembered, and one that is gone from rekordbox, or can't be read here, falls back to the whole collection", async () => {
  const store = {}, h = taPage({ store });
  await h.later("krbRead()");
  h.pg.run("kSetSource('p2'); 0");
  assert.strictEqual(store["djhq.keys.rbpl"], "p2");
  // a new page with the same storage starts on the playlist and reads the library and the playlist as soon as the page is drawn
  const again = taPage({ store });
  assert.strictEqual(again.pg.run("kPl()"), "p2");
  assert.ok(again.body().includes("Reading the playlist"));
  again.pg.run("krbAfter(); 0");
  await settle();
  assert.deepStrictEqual(clone(again.asked), [{ op: "tree" }, { op: "list", id: "p2" }]);
  assert.deepStrictEqual(again.order(), [], "(order is made by the next draw)");
  again.body();
  assert.deepStrictEqual(again.order(), ["/m/b.wav"]);
  // a playlist that is gone: the whole collection, and forgotten
  const gone = taPage({ store: { "djhq.keys.rbpl": "nope" } });
  assert.strictEqual(gone.pg.run("kPl()"), "nope");
  await gone.later("krbRead()");
  gone.body();
  assert.strictEqual(gone.pg.run("kPl()"), "");
  assert.strictEqual(gone.store["djhq.keys.rbpl"], undefined);
  assert.deepStrictEqual(clone(gone.asked), [{ op: "tree" }], "no tracks asked for a playlist that is not there");
  // rekordbox that can't be read now (or never): the remembered playlist is not applied
  const off = taPage({ store: { "djhq.keys.rbpl": "p1" }, rbOn: false });
  off.body();
  assert.strictEqual(off.pg.run("kPl()"), "");
  assert.deepStrictEqual(clone(off.asked), []);
  const nodb = taPage({ store: { "djhq.keys.rbpl": "p1" }, tree: Object.assign(new Error("no db"), { code: "rb_db_missing" }) });
  await nodb.later("krbRead()"); nodb.body();
  assert.strictEqual(nodb.pg.run("kPl()"), "");
});

test("the playlists' strings are in English and Polish under the same keys, plain sentences", () => {
  const dict = (f) => { let got; vm.runInNewContext(fs.readFileSync(path.join(ROOT, f), "utf8"), { I18N: { add: (_l, _a, d) => { got = d; } } }); return got; };
  const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "object" ? flat(v, pre + k + ".") : [pre + k]).sort();
  const en = dict("web/lang/en/keysrb.js"), pl = dict("web/lang/pl/keysrb.js");
  const strings = (o) => Object.values(o).flatMap((v) => typeof v === "object" ? strings(v) : [v]);
  assert.deepStrictEqual(flat(en), flat(pl));
  for (const v of [...strings(en), ...strings(pl)]) assert.ok(!/[–—→]/.test(v), "no long dash or arrow: " + v);
  // every key the page asks for is there
  const src = fs.readFileSync(path.join(ROOT, "web/pages/keysrb.js"), "utf8");
  for (const m of src.matchAll(/t\('krb\.(\w+)'/g)) assert.ok(en[m[1]], "krb." + m[1]);
});

// ---------------- Reloop / Exit, − / + as halve / double, the CUE button and CALL ----------------

/** the play head at `at` s, playing or paused */
const headAt = (audio, at, playing = false) => { audio.currentTime = at; audio.paused = !playing; };
const KEYS_CUE = { reloop: "Alt+KeyR", cue: "Alt+KeyC", prev: "Alt+Comma", next: "Alt+Period" };

test("Reloop / Exit: in a loop it ends it and the track plays on; out of it goes back to the last loop's start", () => {
  const { pg, audio } = deckSetup();
  pg.run("KC.quant = false; 0");
  headAt(audio, 10, true);
  assert.deepStrictEqual(clone(pg.run("[kcLoopInfo().inLoop, kcLoopInfo().can]")), [false, false], "no loop on this track yet: Reloop is off");
  pg.run("kcReloop(); 0");
  assert.strictEqual(pg.run("KP.loop"), null, "and does nothing");
  pg.run("kcLoop(); 0");   // 4 beats from 10 s
  const made = loopNow(pg);
  assert.deepStrictEqual(made, { from: 10, len: 4 * 60 / 128, beats: 4 });
  headAt(audio, 10.5, true);
  assert.deepStrictEqual(clone(pg.run("[kcLoopInfo().inLoop, kcLoopInfo().can]")), [true, true]);
  pg.run("kcReloop(); 0");
  assert.strictEqual(pg.run("KP.loop"), null, "Exit: the loop is gone");
  assert.strictEqual(audio.currentTime, 10.5, "the play head is where it was");
  assert.strictEqual(audio.paused, false);
  headAt(audio, 100, true);
  pg.run("kcReloop(); 0");
  assert.deepStrictEqual(loopNow(pg), made, "Reloop: the same loop again");
  assert.strictEqual(audio.currentTime, 10, "from its start");
  assert.strictEqual(audio.paused, false, "still playing");
  // the Loop button's own off also leaves the loop to Reloop
  pg.run("kcLoop(); 0");
  assert.strictEqual(pg.run("KP.loop"), null);
  headAt(audio, 300);
  pg.run("kcReloop(); 0");
  assert.deepStrictEqual(loopNow(pg), made);
  assert.strictEqual(audio.paused, true, "a paused deck stays paused");
});

test("Reloop after a cue's loop, and with a cue's loop waiting: it enters that loop at its start", () => {
  const { pg, audio } = deckSetup();
  padLoop(pg, false);
  headAt(audio, 203, true);
  assert.deepStrictEqual(loopNow(pg), WAITING);
  pg.run("kcReloop(); 0");
  assert.strictEqual(pg.run("KP.loop"), null, "inside the cue's loop it exits");
  headAt(audio, 250, true);
  pg.run("kcReloop(); 0");
  assert.deepStrictEqual(loopNow(pg), WAITING);
  assert.strictEqual(audio.currentTime, 200);
  // a cue's loop waiting ahead (not yet reached) is entered as well
  pg.run("KP.loop = null; KC.last = null; 0");
  armLoop(pg);
  headAt(audio, 10, true);
  assert.strictEqual(pg.run("kcLoopInfo().inLoop"), false);
  pg.run("kcReloop(); 0");
  assert.strictEqual(audio.currentTime, 200);
  assert.deepStrictEqual(loopNow(pg), WAITING);
  // another track forgets it
  pg.run("KC.path = 'x'; KP.loop = null; api = () => Promise.resolve({ rb: { cues: [] }, grid: null, cues: [] }); kcRender = () => {}; kpDraw = () => {}; kcCompare = () => {}; 0");
  later(pg, "kcLoad(KSEL)");
  assert.strictEqual(pg.run("KC.last"), null);
});

test("− / + in a loop in play halve and double it from its start; without a loop they set the next loop's length", () => {
  const { pg, audio } = deckSetup();
  pg.run("KC.quant = false; KC.link = false; KC.loopBeats = 4; 0");
  const len = (b) => b * 60 / 128;
  pg.run(`KP.loop = { from: 200, len: ${len(8)}, beats: 8 }; 0`);
  headAt(audio, 201, true);
  pg.run("kcLoopSize(-1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: len(4), beats: 4 }, "halved: the Loop button's loop keeps its beats field true");
  assert.strictEqual(audio.currentTime, 201);
  pg.run("kcLoopSize(1); kcLoopSize(1); kcLoopSize(1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: len(32), beats: 32 });
  assert.strictEqual(pg.run("KC.loopBeats"), 32, "the next loop follows while it is a step of the selector");
  pg.run("kcLoopSize(1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: len(64), beats: 64 }, "past the selector's steps too");
  assert.strictEqual(pg.run("KC.loopBeats"), 32);
  assert.strictEqual(pg.run("kcLoopInfo().shown"), 64, "the selector shows the loop that plays");
  // the shortest is 1/32 of a beat, the longest 512 beats
  pg.run(`KP.loop = { from: 200, len: ${len(1 / 16)}, beats: 1 / 16 }; kcLoopSize(-1); 0`);
  assert.strictEqual(loopNow(pg).beats, 1 / 32);
  assert.strictEqual(pg.run("kcLoopInfo().less"), false);
  pg.run("kcLoopSize(-1); 0");
  assert.strictEqual(loopNow(pg).beats, 1 / 32, "no shorter");
  pg.run(`KP.loop = { from: 100, len: ${len(256)}, beats: 256 }; kcLoopSize(1); kcLoopSize(1); 0`);
  assert.strictEqual(loopNow(pg).beats, 512, "no longer than 512 beats");
  // not past the end of the track (600 s)
  pg.run("KP.loop = { from: 599, len: 0.9, beats: -1 }; 0");
  headAt(audio, 599.2, true);
  pg.run("kcLoopSize(1); 0");
  assert.strictEqual(loopNow(pg).len, 0.9);
  assert.strictEqual(pg.run("kcLoopInfo().more"), false);
  // the play head behind the end of a shorter loop goes to the same place in it
  pg.run(`KP.loop = { from: 200, len: ${len(8)}, beats: 8 }; 0`);
  headAt(audio, 203.5, true);
  pg.run("kcLoopSize(-1); kcLoopSize(-1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: len(2), beats: 2 });
  assert.ok(audio.currentTime >= 200 && audio.currentTime < 200 + len(2), String(audio.currentTime));
  // a loop of a cue: the cue itself is not changed
  pg.run("KP.loop = null; KC.cues = [{ kind: 'memory', ms: 200000, out: 207500 }]; kcGo(KC.cues[0]); 0");
  headAt(audio, 201, true);
  pg.run("kcLoopSize(-1); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 200, len: 3.75, beats: -1 });
  assert.deepStrictEqual(clone(pg.run("KC.cues.map(c => [c.ms, c.out])")), [[200000, 207500]]);
  // no loop in play: the next loop's length, as before
  pg.run("KP.loop = null; KC.loopBeats = 4; kcLoopSize(1); 0");
  assert.strictEqual(pg.run("KC.loopBeats"), 8);
  assert.strictEqual(pg.run("KP.loop"), null);
  // the cue's loop waiting ahead is not "in play": it keeps its length, the selector the next one's
  armLoop(pg); headAt(audio, 10, true);
  pg.run("kcLoopSize(1); 0");
  assert.deepStrictEqual(loopNow(pg), WAITING);
  assert.strictEqual(pg.run("KC.loopBeats"), 16);
});

test("CUE: paused away from the cue point it sets it at the play head (on the grid with Quantize); playing it returns and pauses", () => {
  const { pg, audio } = deckSetup();
  assert.strictEqual(pg.run("kcCueInit(), KC.cuePoint"), 0, "no memory cue: the start of the track");
  // Quantize on: the nearest beat (128 BPM, 468.75 ms), the play head goes there
  headAt(audio, 10.3);
  pg.run("kcCueDown(); kcCueUp(); 0");
  assert.strictEqual(pg.run("KC.cuePoint"), 10313);
  assert.strictEqual(audio.currentTime, 10.313, "the play head goes to the (millisecond) cue point");
  assert.strictEqual(audio.paused, true);
  assert.strictEqual(pg.run("KC.hold"), null, "setting it holds nothing");
  // Quantize off: exactly there
  pg.run("KC.quant = false; 0");
  headAt(audio, 20.123);
  pg.run("kcCueDown(); kcCueUp(); 0");
  assert.strictEqual(pg.run("KC.cuePoint"), 20123);
  assert.strictEqual(audio.currentTime, 20.123);
  assert.deepStrictEqual(clone(pg.run("KC.cues")), [], "not a cue of the track");
  // playing: back to the cue point, paused
  headAt(audio, 77, true);
  pg.run("kcCueDown(); kcCueUp(); 0");
  assert.deepStrictEqual([audio.currentTime, audio.paused, pg.run("KC.cuePoint")], [20.123, true, 20123]);
  // playing in a loop: back to the cue point outside it ends the loop
  pg.run("kcLoop(); 0");
  headAt(audio, 20.5, true);
  pg.run("kcCueDown(); 0");
  assert.deepStrictEqual([audio.paused, pg.run("KP.loop === null || KP.loop.from <= 20.123")], [true, true]);
});

test("CUE on the cue point plays while it is held and goes back when let go; Play while holding keeps it playing", () => {
  const { pg, audio } = deckSetup();
  pg.run("KC.cuePoint = 10000; 0");
  headAt(audio, 10);
  pg.run("kcCueDown('KeyC'); 0");
  assert.strictEqual(audio.paused, false, "plays while held");
  assert.ok(pg.run("!!KC.hold"));
  audio.currentTime = 12.5;
  pg.run("kcCueUp(); 0");
  assert.deepStrictEqual([audio.paused, audio.currentTime, pg.run("KC.hold")], [true, 10, null], "let go: back to the cue point, paused");
  // Play pressed while CUE is held: the track plays on after CUE is let go
  pg.run("kcCueDown('KeyC'); 0");
  audio.currentTime = 11;
  pg.run("togglePlay(); 0");
  assert.strictEqual(audio.paused, false, "Play does not pause it");
  pg.run("kcCueUp(); 0");
  assert.deepStrictEqual([audio.paused, audio.currentTime], [false, 11], "and it plays on");
  // Play with no CUE held toggles as ever
  pg.run("togglePlay(); 0");
  assert.strictEqual(audio.paused, true);
});

test("Ctrl+1 / 2 / 3 / 4 set a loop of 4 / 8 / 16 / 32 beats; the same key again exits it, another size resizes it from its start, exact on the grid", () => {
  const { pg, audio, heard } = deckSetup();
  pg.run("KC.quant = false; KC.link = false; KC.loopBeats = 2; 0");
  const len = (b) => b * 60 / 128;
  /** the loop in play, its length to a microsecond (the grid's own float) */
  const loopIs = (exp, msg) => { const L = loopNow(pg); assert.ok(L, msg + ": a loop"); assert.deepStrictEqual({ ...L, len: Math.round(L.len * 1e6) / 1e6 }, { ...exp, len: Math.round(exp.len * 1e6) / 1e6 }, msg); };
  headAt(audio, 10, true);
  fireKey(heard, "Ctrl+Digit2", true);
  assert.strictEqual(pg.run("KP.loop"), null, "a held key does not repeat it");
  fireKey(heard, "Ctrl+Digit2");
  loopIs({ from: 10, len: len(8), beats: 8 }, "8 beats from the play head");
  fireKey(heard, "Ctrl+Digit2");
  assert.strictEqual(pg.run("KP.loop"), null, "the same size while it plays: out");
  fireKey(heard, "Ctrl+Digit1");
  loopIs({ from: 10, len: len(4), beats: 4 }, "loop");
  headAt(audio, 11, true);
  fireKey(heard, "Ctrl+Digit3");
  loopIs({ from: 10, len: len(16), beats: 16 }, "another size: resized from its start, the play head stays");
  assert.strictEqual(audio.currentTime, 11);
  fireKey(heard, "Ctrl+Digit4");
  loopIs({ from: 10, len: len(32), beats: 32 }, "loop");
  assert.strictEqual(pg.run("KC.loopBeats"), 32, "the next loop follows");
  fireKey(heard, "Ctrl+Digit1");
  loopIs({ from: 10, len: len(4), beats: 4 }, "down again");
  fireKey(heard, "Ctrl+Digit1");
  assert.strictEqual(pg.run("KP.loop"), null);
  // a loop halved with − is 4 beats exactly: its key exits it
  pg.run(`KP.loop = { from: 10, len: ${len(8)}, beats: 8 }; kcLoopSize(-1); 0`);
  fireKey(heard, "Ctrl+Digit1");
  assert.strictEqual(pg.run("KP.loop"), null);
  // quantized: from the grid line near the play head
  pg.run("KC.quant = true; 0");
  headAt(audio, 10.1, true);
  const q = pg.run("kcQ(kcNow()) / 1000");
  fireKey(heard, "Ctrl+Digit2");
  assert.strictEqual(loopNow(pg).from, q);
  assert.strictEqual(loopNow(pg).beats, 8);
  // a cue's loop (beats -1) is resized and stays a cue's loop
  pg.run(`KP.loop = { from: 200, len: ${len(8)}, beats: -1 }; KC.quant = false; 0`);
  headAt(audio, 201, true);
  fireKey(heard, "Ctrl+Digit1");
  loopIs({ from: 200, len: len(4), beats: -1 }, "4 beats, still the cue's");
  // not past the end of the track (600 s)
  pg.run("KP.loop = null; 0");
  headAt(audio, 599.5, true);
  fireKey(heard, "Ctrl+Digit1");
  const edge = loopNow(pg);
  assert.ok(edge && edge.from === 599.5, "a loop from the play head is made as the Loop button makes it");
  fireKey(heard, "Ctrl+Digit4");
  assert.strictEqual(loopNow(pg).beats, 4, "32 beats would run past the end: it stays");
  // linked to the jump: the jump follows
  pg.run("KP.loop = null; KC.link = true; 0");
  headAt(audio, 10, true);
  fireKey(heard, "Ctrl+Digit3");
  assert.strictEqual(pg.run("KC.jump"), 16);
  // a memory cue key calls the cue and nothing else (it once fell through to "shorter loop")
  pg.run("KC.cues = [{ kind: 'memory', ms: 50000, out: null }]; globalThis.__sizes = 0; const was = kcLoopSize; kcLoopSize = d => { __sizes++; return was(d); }; 0");
  headAt(audio, 11, true);
  fireKey(heard, "Alt+Shift+KeyQ");
  assert.strictEqual(pg.run("__sizes"), 0, "no loop size change");
  assert.strictEqual(audio.currentTime, 50, "the memory cue was called");
});

test("the loop size keys: Control on every system, free of clashes, named in both languages and listed in the Loop tooltips", () => {
  for (const p of OSES) for (const lang of ["en", "pl"]) {
    const pg = page(p, undefined, lang);
    [4, 8, 16, 32].forEach((n, i) => {
      assert.strictEqual(pg.call("kbGet", "cue.loop" + n), "Ctrl+Digit" + (i + 1), p);
      assert.strictEqual(pg.call("kbKey", "cue.loop" + n), "Ctrl+Digit" + (i + 1), p + ": the physical Control, as a Mac's Control+1");
      assert.strictEqual(ev(pg, "kbFind", "Ctrl+Digit" + (i + 1), "cue."), "cue.loop" + n, p);
      assert.strictEqual(ev(pg, "kbFind", PRIM[p] === "Meta" ? "Meta+Digit" + (i + 1) : "Alt+Digit" + (i + 1), "cue.loop"), "", p + ": not Cmd+digit, not the hot cue's");
      assert.deepStrictEqual(pg.call("kbWarnings", "cue.loop" + n), [], p);
      assert.ok(pg.run(`!kbSystem(KB_BY_ID['cue.loop${n}'].k)`), p);
      assert.ok(pg.call("kbLabel", "cue.loop" + n).includes(String(n)), lang);
    });
    assert.strictEqual(pg.run("kbConflict(KB.map || (kbGet(''), KB.map))"), null, p);
    assert.strictEqual(pg.run("kbText('cue.loop8')"), "Ctrl+2", p);
  }
  // the tooltips of the Loop group and of the size name the four keys
  const en = fs.readFileSync(path.join(ROOT, "web/lang/en/keys.js"), "utf8"), pl = fs.readFileSync(path.join(ROOT, "web/lang/pl/keys.js"), "utf8");
  for (const src of [en, pl]) for (const k of ["loop4", "loop8", "loop16", "loop32"]) assert.ok(new RegExp(`loopKeys: .*k_cue_${k}`).test(src) && new RegExp(`loopTip: .*k_cue_${k}`).test(src), k);
});

test("CUE, Reloop and CALL have keys, and CUE held as a key plays until the key is let go", () => {
  const { pg, audio, heard } = deckSetup();
  const up = (code) => heard.up.forEach((fn) => fn({ code }));
  pg.run("KC.cuePoint = 10000; KC.cues = [{ kind: 'memory', ms: 30000, out: null }]; 0");
  headAt(audio, 10);
  fireKey(heard, KEYS_CUE.cue);
  assert.strictEqual(audio.paused, false);
  fireKey(heard, KEYS_CUE.cue, true);   // the key repeating
  audio.currentTime = 15;
  up("KeyQ");   // another key's release changes nothing
  assert.strictEqual(audio.paused, false);
  up("KeyC");
  assert.deepStrictEqual([audio.paused, audio.currentTime], [true, 10]);
  // Alt let go first ends it too
  fireKey(heard, KEYS_CUE.cue);
  up("AltLeft");
  assert.strictEqual(audio.paused, true);
  fireKey(heard, KEYS_CUE.next);
  assert.deepStrictEqual([audio.currentTime, pg.run("KC.cuePoint")], [30, 30000]);
  fireKey(heard, KEYS_CUE.prev);
  assert.strictEqual(audio.currentTime, 30, "no memory cue before it");
  pg.run("KP.loop = null; kcLoop(); 0");
  assert.ok(pg.run("!!KP.loop"));
  headAt(audio, 31, true);
  fireKey(heard, KEYS_CUE.reloop);
  assert.strictEqual(pg.run("KP.loop"), null);
});

test("CALL goes to the previous / next memory cue, pauses there, makes it the cue point and arms its loop for Reloop", () => {
  const { pg, audio } = deckSetup();
  pg.run(`KC.quant = false; KC.cues = [{ kind: 'memory', ms: 30000, out: null }, { kind: 'hot', slot: 0, ms: 25000, out: null },
    { kind: 'memory', ms: 20000, out: 25000, active: true }, { kind: 'memory', ms: 10000, out: null }]; 0`);
  const at = () => [audio.currentTime, audio.paused, pg.run("KC.cuePoint")];
  headAt(audio, 15, true);
  pg.run("kcCall(1); 0");
  assert.deepStrictEqual(at(), [20, true, 20000], "next one from the play head (a hot cue is not a memory cue)");
  assert.strictEqual(pg.run("KP.loop"), null, "its loop is not engaged, though it is an auto loop");
  assert.deepStrictEqual(clone(pg.run("(({ from, len, beats }) => ({ from, len, beats }))(KC.last)")), { from: 20, len: 5, beats: -1 });
  assert.strictEqual(pg.run("kcLoopInfo().can"), true, "Reloop is on");
  pg.run("kcCall(1); 0");
  assert.deepStrictEqual(at(), [30, true, 30000]);
  pg.run("kcCall(1); 0");
  assert.deepStrictEqual(at(), [30, true, 30000], "nothing after the last");
  pg.run("kcCall(-1); kcCall(-1); 0");
  assert.deepStrictEqual(at(), [10, true, 10000]);
  pg.run("kcCall(-1); 0");
  assert.deepStrictEqual(at(), [10, true, 10000], "nothing before the first");
  assert.strictEqual(pg.run("KP.loop"), null);
  // Reloop enters the memory loop that CALL passed (the last one armed)
  pg.run("kcReloop(); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 20, len: 5, beats: -1 });
  assert.strictEqual(audio.currentTime, 20);
  // a cue point set by CUE is a start for CALL too
  pg.run("KP.loop = null; 0");
  headAt(audio, 25);
  pg.run("kcCall(-1); 0");
  assert.strictEqual(audio.currentTime, 20);
});

test("a click on a memory cue's row jumps there and makes it the cue point; a paused deck stays paused, a loop is the cue's", () => {
  const { pg, audio } = deckSetup(), card = cardBox(pg);
  pg.run("KC.cues = [{ kind: 'memory', ms: 40000, out: null }, { kind: 'memory', ms: 50000, out: 56000 }]; KC.cuePoint = 0; 0");
  headAt(audio, 5);
  card.render();
  const click = (go) => card.ctl(".kc-mlist").onclick({ target: { closest: (sel) => sel === "[data-go]" ? { dataset: { go: String(go) } } : null } });
  click(0);
  assert.deepStrictEqual([audio.currentTime, audio.paused, pg.run("KC.cuePoint")], [40, true, 40000]);
  click(1);
  assert.deepStrictEqual([audio.currentTime, audio.paused, pg.run("KC.cuePoint")], [50, true, 50000]);
  assert.deepStrictEqual(loopNow(pg), { from: 50, len: 6, beats: -1 }, "as with a pad, the cue's loop");
  headAt(audio, 70, true);
  click(0);
  assert.deepStrictEqual([audio.currentTime, audio.paused, pg.run("KC.cuePoint")], [40, false, 40000], "a playing deck plays on");
  // CUE then returns to it
  headAt(audio, 90, true);
  pg.run("kcCueDown(); 0");
  assert.deepStrictEqual([audio.currentTime, audio.paused], [40, true]);
});

test("a track's cue point starts at its first memory cue, else at 0; an auto loop is not engaged by loading", async () => {
  const { pg } = deckSetup();
  const load = async (cues) => {
    pg.run(`api = () => Promise.resolve({ rb: { cues: [] }, grid: null, cues: ${JSON.stringify(cues)} });
      kcRender = () => {}; kpDraw = () => {}; kcCompare = () => {}; KP.loop = null; KC.path = 'x'; 0`);
    await later(pg, "kcLoad(KSEL)");
    return [pg.run("KC.cuePoint"), pg.run("KP.loop"), pg.run("KC.last")];
  };
  assert.deepStrictEqual(await load([{ kind: "memory", ms: 50000 }, { kind: "memory", ms: 20000, out: 25000, active: true }, { kind: "hot", slot: 0, ms: 1000 }]), [20000, null, null]);
  assert.deepStrictEqual(await load([{ kind: "hot", slot: 0, ms: 1000 }]), [0, null, null]);
});

test("the cue point and the loop buttons are drawn, and their strings and keys are in both languages", () => {
  const flat = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "object" ? flat(v, pre + k + ".") : [[pre + k, v]]);
  // a file adds to its area more than once: the area's own parts, merged
  const own = path.basename;
  const dict = (f) => {
    const got = {}, merge = (to, from) => { for (const [k, v] of Object.entries(from)) to[k] = v && typeof v === "object" ? merge(to[k] || {}, v) : v; return to; };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, f), "utf8"), { I18N: { add: (_l, area, d) => { if (area === own(f, ".js")) merge(got, d); } } });
    return got;
  };
  for (const f of ["keys", "shortcuts"]) {
    const names = (l) => [...new Set(flat(dict(`web/lang/${l}/${f}.js`)).map((x) => x[0].replace(/\.(one|few|many|other)$/, "")))];
    assert.deepStrictEqual(names("en"), names("pl"), f);
  }
  for (const k of ["cueBtn", "cueTip", "reloop", "exit", "reloopTip", "exitTip", "reloopNone", "loopHalve", "loopDouble", "call", "callTip", "callPrev", "callNext"]) {
    for (const l of ["en", "pl"]) {
      const v = dict(`web/lang/${l}/keys.js`).cue[k];
      assert.ok(v && !/[–—→]/.test(v), `${l} keys.cue.${k}: ${v}`);
    }
  }
  const { pg } = deckSetup();
  const drawn = [];
  const cx = () => new Proxy({}, { get: (t, k) => k in t ? t[k] : k === "measureText" ? () => ({ width: 10 }) : (...a) => { if (k === "fillRect") drawn.push(a); }, set: (t, k, v) => { t[k] = v; return true; } });
  pg.run("KC.cuePoint = 60000; 0");
  pg.ctx.__c = [cx(), cx()];
  pg.run("window.devicePixelRatio = 1; kcDraw(__c[0], 600, 40, __c[1], 800, 100, 60000, 12000, 600000); 0");
  assert.ok(drawn.some((a) => a[0] === 400 && a[3] === 100), "a line on the close-up at the cue point (the play head's place)");
  assert.ok(drawn.some((a) => a[0] === 60 && a[3] === 40), "and one on the overview");
});

test("a memory cue made while a loop is in play is a loop memory cue: the Loop button's (key and button), one entered again by Reloop, a cue's own, one that CALL armed", () => {
  const { pg, audio, heard } = deckSetup(), card = cardBox(pg);
  const mems = () => clone(pg.run("KC.cues.filter(c => c.kind === 'memory').map(c => [c.ms, c.out ?? null])"));
  const clear = () => pg.run("KC.cues = []; 0");
  pg.run("KC.quant = false; 0");
  headAt(audio, 10.123, true);
  pg.run("kcLoop(); 0");   // 4 beats of 128 BPM = 1875 ms
  headAt(audio, 10.5, true);
  fireKey(heard, "Alt+KeyM");   // the memory cue's key
  assert.deepStrictEqual(mems(), [[10123, 11998]], "the key: the loop's start and length");
  clear();
  card.render();
  card.ctl("[data-mnew]").onclick({ currentTarget: { blur() {} } });
  assert.deepStrictEqual(mems(), [[10123, 11998]], "the + Memory cue button");
  // a loop of the Loop button, left with Exit and entered again with Reloop
  clear();
  pg.run("kcReloop(); 0");
  headAt(audio, 50, true);
  pg.run("kcReloop(); 0");
  assert.ok(pg.run("!!KP.loop") && audio.currentTime === 10.123);
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[10123, 11998]], "entered again by Reloop");
  // a cue's own loop in play (a pad's), with Quantize on: its start and length as they are
  clear();
  pg.run("KC.quant = true; KP.loop = null; KC.cues = [{ kind: 'hot', slot: 0, ms: 200000, out: 207500 }]; kcGo(KC.cues[0]); 0");
  headAt(audio, 203, true);
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[200000, 207500]], "a pad's loop");
  // a memory loop called by CALL and entered by Reloop, the cue itself gone (or a point only: it becomes the loop)
  pg.run("KP.loop = null; KC.cues = [{ kind: 'memory', ms: 300000, out: 312000 }]; 0");
  headAt(audio, 100, true);
  pg.run("kcCall(1); 0");
  pg.run("kcReloop(); 0");
  assert.deepStrictEqual(loopNow(pg), { from: 300, len: 12, beats: -1 });
  headAt(audio, 305, true);
  pg.run("KC.cues = []; 0");
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[300000, 312000]], "called by CALL, entered by Reloop");
  pg.run("KC.cues = [{ kind: 'memory', ms: 300000, out: null }]; 0");
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[300000, 312000]], "a point at the loop's start becomes the loop, not a second cue");
  // a halved cue loop is stored halved
  pg.run("KC.cues = []; kcLoopSize(-1); 0");
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[300000, 306000]]);
  // no loop in play: a point at the play head, as before; a pad's point too
  pg.run("KP.loop = null; KC.cues = []; KC.quant = false; 0");
  headAt(audio, 77.7, true);
  fireKey(heard, "Alt+KeyM");
  assert.deepStrictEqual(mems(), [[77700, null]]);
});

test("a pad pressed in a loop keeps its behaviour: a point at the play head in a cue's loop, the loop of the Loop button copied", () => {
  const { pg, audio } = deckSetup();
  padLoop(pg, false);
  headAt(audio, 203, true);
  pg.run("kcHot(1); 0");
  assert.deepStrictEqual(cuesNow(pg), [["hot", 1, 203000, null]]);
  pg.run("KC.cues = []; KP.loop = null; kcLoop(); kcHot(2); 0");
  assert.strictEqual(cueRows(pg)[0][3] > cueRows(pg)[0][2], true, "the Loop button's loop is the pad's loop");
});

test("memory cue 1 to 10 have keys (Mod+E R T U I O P; Mod+Q W Y belong to the system, so Alt+Shift) that call them in time order", () => {
  for (const p of OSES) {
    const pg = page(p, undefined);
    const keys = [...Array(10).keys()].map((i) => pg.run(`kbKey('cue.mem${i + 1}')`));
    assert.ok(keys.every(Boolean), p + ": every one has a key " + keys);
    assert.strictEqual(new Set(keys).size, 10, p);
    assert.deepStrictEqual(keys.slice(0, 3), ["Alt+Shift+KeyQ", "Alt+Shift+KeyW", `${PRIM[p]}+KeyE`], p);
    assert.strictEqual(keys[5], "Alt+Shift+KeyY", p);
    assert.strictEqual(keys[9], `${PRIM[p]}+KeyP`, p);
    assert.strictEqual(pg.run("kbConflict(KB.map)"), null, p + ": no clash");
    assert.strictEqual(pg.run("kbLabel('cue.mem4')"), "Call memory cue 4");
  }
  assert.strictEqual(page("win32", undefined, "pl").run("kbLabel('cue.mem4')"), "Przywołaj memory cue 4");
  // the app's own keys: quit and close are not taken
  const pg = page("darwin", undefined);
  assert.ok(pg.run("KB_DEF.filter(d => /^cue\\.mem\\d/.test(d.id)).every(d => !kbSystem(d.k))"));
});

test("a memory cue's key calls the n-th one in time order: there, paused, the cue point, its loop armed; none there: nothing", () => {
  const { pg, audio, heard } = deckSetup(), card = cardBox(pg);
  pg.run(`KC.quant = false; KC.cues = [{ kind: 'memory', ms: 30000, out: null }, { kind: 'memory', ms: 20000, out: 25000, active: true },
    { kind: 'memory', ms: 10000, out: null }]; 0`);
  const at = () => [audio.currentTime, audio.paused, pg.run("KC.cuePoint")];
  headAt(audio, 50, true);
  fireKey(heard, "Alt+Shift+KeyQ");   // 1
  assert.deepStrictEqual(at(), [10, true, 10000]);
  fireKey(heard, "Alt+Shift+KeyW");   // 2: the loop, armed not engaged
  assert.deepStrictEqual(at(), [20, true, 20000]);
  assert.strictEqual(pg.run("KP.loop"), null);
  assert.deepStrictEqual(clone(pg.run("(({ from, len }) => ({ from, len }))(KC.last)")), { from: 20, len: 5 });
  fireKey(heard, "Ctrl+KeyE");   // 3
  assert.deepStrictEqual(at(), [30, true, 30000]);
  fireKey(heard, "Ctrl+KeyR");   // 4: there is none
  assert.deepStrictEqual(at(), [30, true, 30000]);
  // the rows show their keys
  card.render();
  const html = card.markup();
  assert.ok(html.includes(`title="Jump to this memory cue; it becomes the cue point (${pg.run("kbText('cue.mem1')")} calls it and stops there)"`), html.match(/data-go="\d"[^>]*>/g));
});

(async () => {
  for (const [name, fn] of LATER) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
