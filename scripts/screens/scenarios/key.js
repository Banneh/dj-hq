/* Track analysis (group key): the Key tab (the piano and its steps), the Grid & cues tab (cues, grid,
 * phrases), the deck's waveform, the list of files and what opens from them. The page draws its waveform
 * from POST /api/peaks and plays through an audio element: here the waveform is a made-up one of a fixed
 * tempo (fixtures/key/data.js), nothing plays and nothing sounds (fixtures/key/prelude.js), and the deck's
 * animation loop is stopped once a state has put the page where it wants it (fixtures/key/lib.js).
 * rekordbox is answered by the page's own routes: its list, what it holds for a file, its sync. Nothing
 * writes: the writes a state may trigger are answered by the state, never passed on. */
"use strict";
const { onPage, shows, both, settled } = require("../scenario-lib");
const { CLOCK } = require("../profiles");
const L = require("../fixtures/key/lib");
const { D } = L;

const base = { profile: "typical", fresh: true, leave: L.leave };
/** the layers of a state that shows files: both data profiles, the tracks of the list on screen */
const FILES = ["core", "min", "stress", "stress-min"];
const PAGE = [...FILES, "large"];

/** a state that opens the page with some options and then runs `then` */
const opens = (o, then) => async (win) => { await L.open(win, o); if (then) { await then(win); await L.freeze(win); } };
const click = (sel) => `const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error(${JSON.stringify("nothing matches " + sel)});
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`;
const popover = (cls) => L.holds(`document.querySelector('.menu.popover${cls ? "." + cls : ""}')`, "the popover is not open");

const onKey = L.holds("PAGE === 'keys' && KSEL && !KP.el.hidden");
/** the transport, the list's filter and its first row are all on the first screen at once (both layouts) */
const LIST_AT_HAND = L.holds(`(() => { const b = document.getElementById('page-body').getBoundingClientRect();
  const inView = e => { if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5; };
  return inView(document.getElementById('kp-play')) && inView(document.getElementById('ka-show')) && inView(document.querySelector('#kp-list .kp-row')); })()`,
  "the transport, the filter and the first track are not all on the first screen");
/** End in the list reaches its last drawn row (no 600 presses of Tab), and focus alone chooses nothing */
const END_REACHES_LAST = async (win) => (await win.js(`const rows = document.querySelectorAll('#kp-list .kp-row'), first = rows[0], last = rows[rows.length - 1];
  if (!first) return 'no row'; const before = KSEL, key = (e, k) => e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  first.focus(); key(first, 'ArrowDown');
  const down = document.activeElement === rows[1];
  key(rows[1], 'End');
  const ok = down && document.activeElement === last && KSEL === before && [...rows].filter(r => r.tabIndex === 0).length === 1;
  first.focus(); last.tabIndex = -1; first.tabIndex = 0; document.activeElement.blur();
  return ok || '↓ or End does not move the focus in the list, or the focus chose a file'`)) ;
const onCue = L.holds("PAGE === 'keys' && KSEL && !KP.cueEl.hidden && kpTabNow() === 'cue'");

/** the rekordbox status of a computer that has rekordbox, its sync set as the state says; any other operation is refused */
const syncRoute = (win, sync) => win.route("POST /api/rekordbox", (req) => {
  const op = (req.body && req.body.op) || "status";
  if (op !== "status") return { status: 400, json: { error: "bad_request", vars: { text: op } } };
  return { json: D.rbStatus(typeof sync === "function" ? sync(CLOCK[win.profile]) : sync) };
});

module.exports = {
  contract: 1,
  group: { id: "key", title: "Track analysis" },
  prelude: "fixtures/key/prelude.js",
  setupDocument: settled,
  states: [
    // ---- the page: loading, a list that could not be read, an empty list (KEY-01) ----
    { ...base, id: "KEY-01a", kind: "page", layers: ["core", "min", "large"], covers: ["page:keys"],
      routes: L.routes(), hold: ["POST /api/keys"],
      async enter(win) { await win.js(`go('keys'); cancelAnimationFrame(KP.raf); KP.raf = -1; return true;`); },
      assert: both(onPage("keys"), L.holds("KEYS === null && !!document.querySelector('#page-body .spin')"), L.hasKey("#page-body .empty", "keys.st.loading")) },
    { ...base, id: "KEY-01b", kind: "page", layers: ["core", "min", "large"], covers: ["page:keys"],
      routes: L.routes({ extra: { "POST /api/keys": () => ({ status: 500, json: { error: "no_library" } }) } }),
      async enter(win) { await win.js(`go('keys'); cancelAnimationFrame(KP.raf); KP.raf = -1; return true;`); await L.until(win, "KEYS && KEYS.error"); },
      assert: both(onPage("keys"), L.holds("KEYS.error === true"), L.hasKey("#page-body .empty", "keys.st.failed")) },
    { ...base, id: "KEY-01c", kind: "page", layers: ["core", "min", "large", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes({ keys: D.emptyList }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.holds("KEYS.files.length === 0"), L.hasKey(".ka-list .empty", "keys.st.noFiles"), L.hasKey(".ka-list .empty", "keys.st.openColl")) },
    { ...base, id: "KEY-01d", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ target: 700 }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.holds("document.querySelectorAll('.kp-row').length === 600 && !!document.querySelector('.kp-more')"), END_REACHES_LAST) },
    // rekordbox's database is there but can't be read: the list is, with Read again
    { ...base, id: "KEY-01e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ keys: (res) => { const r = D.listWithKeys(res, { rb: false }); return { ...r, json: { ...r.json, rb: { on: false, error: "rb_db_unreadable" } } }; } }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.hasKey(".ka-list .ka-note-err", "keys.st.rbFailed"), L.hasKey(".ka-list .ka-note-err a", "keys.st.readAgain")) },
    // a search and a filter that leave nothing: the ways back, and no "change the filter" while none is set
    { ...base, id: "KEY-01f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: false }, (win) => win.js(`KSTATE = 'nokey'; Q = 'zzzz-no-such-track'; document.getElementById('q').value = Q; render(); return true;`)),
      assert: both(onPage("keys"), L.hasKey(".ka-list .empty", "keys.st.noMatch"), L.hasKey(".ka-list .empty", "keys.st.clearSearch"), L.hasKey(".ka-list .empty", "keys.st.showAll")),
      async leave(win) { await win.js(`KSTATE = 'all'; Q = ''; document.getElementById('q').value = ''; return true;`); await L.leave(win); } },

    // ---- the Key tab: the three keys, the piano and its steps (KEY-02, KEY-03) ----
    { ...base, id: "KEY-02a", kind: "page", layers: [...PAGE, "focus", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "1" }),
      assert: both(onPage("keys"), onKey, LIST_AT_HAND, L.holds("KP.step === '1' && !document.querySelector('.kp-sp[data-step=\"1\"]').hidden")) },
    // the list folded under the transport (one column); with two columns it stays beside the deck
    { ...base, id: "KEY-02e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "1" }, (win) => win.js(`kListFold(true); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds(`(() => { const two = getComputedStyle(document.getElementById('ka')).display === 'grid', shown = e => !!e && e.getClientRects().length > 0;
        return two ? shown(document.querySelector('#kp-list .kp-row')) : shown(document.querySelector('.ka-unfold')) && !shown(document.getElementById('kp-list')); })()`, "the list does not fold as its layout says")),
      async leave(win) { await win.js(`KP.listFolded = false; return true;`); await L.leave(win); } },
    { ...base, id: "KEY-02b", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "2" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === '2' && !document.querySelector('.kp-sp[data-step=\"2\"]').hidden"), shows("#kp-dur")) },
    { ...base, id: "KEY-02c", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "3" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === '3' && document.querySelectorAll('#kp-chords button').length === 7"), shows("#kp-gama")) },
    { ...base, id: "KEY-02d", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "m" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === 'm' && KP.marks.size === 0 && KP.el.classList.contains('marking')"), L.hasKey("#kp-fit", "keys.marks.none")) },
    { ...base, id: "KEY-03a", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(),
      // the home note held, sustain on, a chord pressed: the keys are lit and the computer's letters show on them
      enter: opens({ file: "same", step: "2" }, (win) => win.js(`kpDrone(); kpSus(true); [60, 64, 67].forEach(m => kpDown(m)); kpTyping(); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds("!!KP.drone && KP.sus && document.querySelectorAll('#kp-kb .on').length >= 3 && document.querySelector('#kp-kb').classList.contains('typing')")) },
    { ...base, id: "KEY-03b", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(),
      enter: opens({ file: "same", step: "m" }, (win) => win.js(`[9, 0, 4, 7, 2].forEach(p => KP.marks.add(p)); kpPaint(); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds("KP.marks.size === 5 && !!document.querySelector('#kp-kb .mk') && document.querySelectorAll('#kp-fit button').length > 0")) },

    // ---- the Grid & cues tab: cues, grid, phrases (KEY-04) ----
    { ...base, id: "KEY-04a", kind: "page", layers: [...PAGE, "palettes", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'cue' && document.querySelectorAll('.kc-pad.set').length === 4 && document.querySelectorAll('.kc-mrow[data-go]').length === 4")) },
    { ...base, id: "KEY-04b", kind: "page", layers: PAGE, covers: ["page:keys"],
      // a file rekordbox does not have: the grid DJ HQ found, with its corrections and the beat check open
      routes: L.routes({ track: { rb: "none" } }), enter: opens({ tab: "cue", part: "grid", file: "same", grid: true }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'grid' && KC.grid && kcGrid() && kcGrid().src === 'auto' && !!document.querySelector('#kc-check') && !!document.querySelector('#kc-detect')")) },
    { ...base, id: "KEY-04c", kind: "page", layers: [...PAGE, "palettes"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "phr", file: "same" }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'phr' && !!kphInfo() && document.querySelectorAll('.kph-row').length >= 2")) },

    // ---- the waveform: zoom and an active loop (KEY-05) ----
    ...[["a", 1, "1 s"], ["b", 3, "3 s"], ["c", 48, "48 s"]].map(([k, z, label]) => (
      { ...base, id: "KEY-05" + k, kind: "page", layers: PAGE, covers: ["page:keys"],
        routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same", zoom: z }),
        assert: both(onPage("keys"), onCue, L.holds(`KP.zoom === ${z} && document.getElementById('kp-zv').textContent.replace(',', '.').startsWith('${z}')`)) })),
    { ...base, id: "KEY-05d", kind: "page", layers: [...PAGE, "palettes"], covers: ["page:keys"],
      routes: L.routes(),
      // a loop of four beats from the play head, on the waveform and lit in the loop group
      enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`const a = PLAYER.audio, b = kcBeatAt(a.currentTime * 1000);
        KP.loop = { from: b.ms / 1000, len: 4 * b.len / 1000, beats: 4 }; kpDeck(); kcRender(); return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("!!KP.loop && KP.loop.beats === 4 && document.getElementById('kc-loop').getAttribute('aria-pressed') === 'true'")) },

    // ---- the list's filter, with and without rekordbox (KEY-06) ----
    { ...base, id: "KEY-06a", kind: "popover", layers: [...FILES, "focus"], covers: ["kStateOpen"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.js(`kStateOpen(document.getElementById('ka-show')); return true;`)),
      assert: both(popover("ka-showpop"), L.holds("document.querySelectorAll('.ka-showpop .co-opt').length === 5")) },
    { ...base, id: "KEY-06b", kind: "popover", layers: FILES, covers: ["kStateOpen"],
      routes: L.routes({ rb: false }), enter: opens({ file: "key" }, (win) => win.js(`kStateOpen(document.getElementById('ka-show')); return true;`)),
      assert: both(popover("ka-showpop"), L.holds("document.querySelectorAll('.ka-showpop .co-opt').length === 2")) },

    // ---- what opens from the deck and the save bar (KEY-07) ----
    { ...base, id: "KEY-07a", kind: "menu", layers: [...FILES, "focus"], covers: ["kpViewMenu#showMenu"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kp-view"))),
      assert: both(L.holds("!!document.querySelector('.menu') && document.querySelectorAll('.menu .menu-item').length >= 6"), L.holds("[...document.querySelectorAll('.menu .menu-label')].some(e => e.textContent === t('keys.wstyle.label'))")) },
    { ...base, id: "KEY-07b", kind: "popover", layers: FILES, covers: ["kpHelp"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.js(click("button[onclick^='kpHelp']"))),
      assert: both(popover("kp-helppop"), L.hasKey(".kp-help-h", "keys.helpTitle")) },
    { ...base, id: "KEY-07c", kind: "popover", layers: FILES, covers: ["kpNamesInfo"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.js(click("#kp-ninfo-b"))),
      assert: both(popover("kp-ninfopop"), L.holds("!!document.querySelector('.kp-ninfopop a[onclick*=\"settings\"]')")) },
    { ...base, id: "KEY-07d", kind: "popover", layers: FILES, covers: ["kcRender#showPopover"],
      // rekordbox can't be read: the save bar sends the cues out as an XML and says how to import it
      routes: L.routes({ track: { rb: "error" } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kc-howto"))),
      assert: both(popover("kp-ninfopop"), L.holds("!document.querySelector('.kp-ninfopop a[onclick*=\"settings\"]') && !!document.getElementById('kc-howto')")) },
    { ...base, id: "KEY-07e", kind: "menu", layers: FILES, covers: ["kcRender#showMenu"],
      routes: L.routes({ track: { rb: "error" } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kc-xml"))),
      assert: both(L.holds("document.querySelectorAll('.menu .menu-item').length === 2"), L.hasKey(".menu", "keys.cue.xmlAll")) },
    { ...base, id: "KEY-07f", kind: "menu", layers: FILES, covers: ["kphMenu"],
      routes: L.routes(),
      // a right-click on a phrase of the overview's band
      enter: opens({ tab: "cue", part: "phr", file: "same" }, (win) => win.js(`const r = kq('#kp-over').getBoundingClientRect();
        kphMenu(kq('#kp-over'), r.left + r.width * 0.5, r.bottom - 14); return true;`)),
      assert: both(L.holds("document.querySelectorAll('.menu .menu-item').length >= 5"), L.hasKey(".menu", "keys.phr.mergePrev")) },
    { ...base, id: "KEY-07g", kind: "toast", layers: FILES, covers: ["kpViewMenu#errText"],
      // choosing a waveform look when the setting can't be saved: the toast says why
      routes: L.routes({ extra: { "POST /api/settings": () => ({ status: 500, json: { error: "bad_request", vars: { text: "wave_style" } } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(click("#kp-view"));
        await win.js(`const it = [...document.querySelectorAll('.menu .menu-item')].find(x => x.textContent.includes(t('keys.wstyle.rgb')));
          if (!it) throw new Error('no RGB item'); it.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`);
        await win.waitFor("#toast.show.err");
        // the menu closes or stays open depending on when the failed save answers: closed, as after a click outside
        await win.js(`if (typeof closeMenu === 'function') closeMenu(); return true;`);
        await win.tick(200);   // closeMenu removes the menu after 120 ms
        await L.freeze(win);
      },
      assert: L.holds("document.getElementById('toast').classList.contains('show') && document.getElementById('toast').classList.contains('err') && !document.querySelector('.menu.show')") },

    // ---- the save bar of the Grid & cues tab (KEY-08) ----
    { ...base, id: "KEY-08a", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`)),
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.cue.rbIs"), L.holds("!document.querySelector('.kc-save').classList.contains('dirty')")) },
    { ...base, id: "KEY-08b", kind: "page", layers: PAGE, covers: ["page:keys"],
      // DJ HQ keeps one cue more than rekordbox has: the bar says so and offers to write them
      routes: L.routes({ track: { draft: (c) => [...c, { kind: "memory", ms: c[c.length - 1].ms + 8 * D.BEAT_MS, out: null, comment: "" }] }, extra: L.WRITES }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("document.querySelector('.kc-save').classList.contains('dirty') && !!document.getElementById('kc-fromrb') && !document.getElementById('kc-rb').disabled")) },
    { ...base, id: "KEY-08c", kind: "page", layers: PAGE, covers: ["page:keys"],
      // saving by itself is on and rekordbox is open: a cue set at the play head waits for rekordbox to close
      routes: L.routes({ extra: { ...L.WRITES, "POST /api/track/rb-write": () => ({ status: 409, json: { error: "rb_running" } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        // a few beats on from the memory cue that stands at the play head, so the new one is a new one
        await win.js(`DATA.settings.cue_autosave = true; KP.loop = null; plSeekTo(PLAYER.audio.currentTime + ${3 * D.BEAT_MS / 1000}); kcMemory(); return true;`);
        await win.tick(1700);
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.save.autoWait"), L.holds("KC.autoSay === 'wait'")) },

    // ---- the list's notes: rekordbox is off, its sync (KEY-09) ----
    { ...base, id: "KEY-09a", kind: "page", layers: [...PAGE, "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes({ rb: false, track: { rb: "error" } }), enter: opens({ file: "key" }),
      assert: both(onPage("keys"), onKey, L.hasKey(".ka-list .ka-note", "keys.list.rbOff"), L.holds("!KEYS.rb.on")) },
    ...[["b", "synced a quarter of an hour ago", (now) => ({ min: 15, at: now - 12 * 60000, n: 7 }), "keys.sync.now"],
        ["c", "sync is off", () => ({ min: 0 }), "keys.sync.turnOn"],
        ["d", "the last sync failed", (now) => ({ min: 15, at: now - 40 * 60000, n: 7, error: "rb_sync_busy" }), "keys.sync.now"]].map(([k, _what, sync, link]) => (
      { ...base, id: "KEY-09" + k, kind: "page", layers: FILES, covers: ["page:keys"],
        routes: L.routes(),
        async enter(win) { syncRoute(win, sync); await L.open(win, { file: "same" }); await L.until(win, "K_RBW.s && K_RBW.s.sync && !!document.querySelector('#ka-sync .ka-sync')"); await L.freeze(win); },
        assert: both(onPage("keys"), onKey, L.hasKey("#ka-sync .ka-sync a", link)) })),
  ].map(deckVolatile),
  missing: [],
};

/** A state with a file in the deck: the transport's icons (previous, play) beside the play button's
 *  blurred glow differ by a few shades in up to about 60 pixels from one run to the next, also with the
 *  GPU off, the scrollbars hidden and the whole page repainted before the capture. The page and its
 *  content are the same; a comparison lists these frames apart instead of as changed. */
function deckVolatile(s) {
  return s.id.startsWith("KEY-01") ? s : { ...s, volatile: "the deck's transport icons differ by a few shades between runs (the play button's blurred glow)" };
}
