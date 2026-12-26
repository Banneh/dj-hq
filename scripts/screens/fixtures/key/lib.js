/* Track analysis (group key): how a state opens the page. Every state starts a document of its own
 * (`fresh`), sets the tab and the part it shows (the page remembers them in localStorage, so no state
 * relies on the default) and puts them back in `leave`. */
"use strict";
const { closeAll, until } = require("../../scenario-lib");
const D = require("./data");

/** what the page keeps in localStorage for this page */
const LS = ["djhq.keys.tab", "djhq.keys.part", "djhq.keys.keyCues", "djhq.keys.jump", "djhq.keys.loopjump", "djhq.keys.rbpl", "djhq.keys.nocue"];

/** a file of the list that a state opens, by property (never by title or id): `kind` is `key` (a tag key and
 *  nothing else asked), `same` (rekordbox's key equals the tag's), `differ` (it does not), `rb` (a key only in
 *  rekordbox) or `none` (no key in the tag or in rekordbox). On the `stress` data the one with the longest name of
 *  those wins. */
const pickCode = (kind, profile) => `(() => {
  const ok = KEYS.files.filter(f => f.can_write && ${{ key: "f.key", same: "f.key && f.rb && !f.differ", differ: "f.differ", rb: "!f.key && f.rb && f.rb.key", none: "!f.key && !(f.rb && f.rb.key)" }[kind]});
  ${profile === "stress" ? "ok.sort((a, b) => (b.disp || '').length - (a.disp || '').length || (a.path < b.path ? -1 : 1));" : ""}
  return ok[0] || null; })()`;

/** the routes every state of the group answers the way a computer with rekordbox does, unless it says otherwise:
 *  the list, the waveform of any file, what rekordbox holds for one, and the writes a state may trigger */
function routes(o = {}) {
  const r = {
    "POST /api/keys": { transform: (_req, res) => o.keys ? o.keys(res) : D.listWithKeys(res, { rb: o.rb !== false, target: o.target }) },
    "POST /api/peaks": D.peaks(o.auto !== false),
    "POST /api/peaks/fine": D.peaksFine(),
    "POST /api/track": (req) => ({ json: D.track(req.body && req.body.path, o.track || {}) }),
    "POST /api/track/suggest": (req) => ({ json: D.suggestions(req.body && req.body.path, o.suggest || {}) }),
    // the rekordbox playlists of the filter are there only where rekordbox's library answers: a state that shows it says so (o.rblib)
    "POST /api/rblib": o.rblib || D.rbFail("rb_db_missing", "no rekordbox database on this computer"),
    // what is not saved or waits, over all files (asked when the page shows): nothing, unless the state says
    "POST /api/track/pending": o.pending || (() => ({ json: PENDING() })),
    // phrases edited on the page are kept as a draft: answered here, never passed on
    "POST /api/track/phrase-draft": () => ({ json: { phr_draft: null, wait: null } }),
  };
  return { ...r, ...(o.extra || {}) };
}
/** the writes the page may make while a state shows (a draft of cues, a grid by hand): answered, never passed on */
const WRITES = {
  "POST /api/track/cues": () => ({ json: { cues: null } }),
  "POST /api/track/grid": () => ({ json: { grid: null } }),
};

/** the answer of POST /api/track/pending: `files` by path, as the server counts them */
const PENDING = (files = {}, o = {}) => ({ files, unsaved: 0, ask: 0, wait: 0, running: false, ...o });

/** open Track analysis: tab, part, a file opened (`file`: false for none), the deck's loop stopped so a frame holds still.
 *  The rekordbox connection is on (`off`: it is not).
 *  o: { tab, part, file: 'key' | 'same' | 'differ' | 'rb' | 'none' | false, step, zoom, grid, cuesOnKey, off } */
async function open(win, o = {}) {
  const tab = o.tab || "key", part = o.part || "cue";
  await win.js(`localStorage.setItem('djhq.keys.tab', '${tab}'); localStorage.setItem('djhq.keys.part', '${part}');
    ${o.cuesOnKey === false ? "localStorage.setItem('djhq.keys.keyCues', '0');" : ""} DATA.rb = { ...(DATA.rb || {}), on: ${!o.off} }; go('keys');
    cancelAnimationFrame(KP.raf); KP.raf = -1;   // the deck's loop redraws every frame in real time: off from the first moment
    return true;`);
  await until(win, o.file === false ? "KEYS && !KEYS.error && !KEYS_BUSY && document.querySelector('.ka-list')"
    : "KEYS && !KEYS.error && document.querySelectorAll('#page-body .kp-row').length > 0");
  if (o.file === false) { await freeze(win); return null; }
  const path = await win.js(`const f = ${pickCode(o.file || "key", win.profile)};
    if (!f) throw new Error('no file of the list fits this state'); kpSelect(f.path); return f.path;`);
  await until(win, "KP.wave && !KP.waveBusy && KC.path === KSEL && !KC.loading");
  // the file's own length, read from the audio element; a state does not wait longer for a file the page can't read
  // (real time: the element reads the file at its own pace, the page clock does not move it)
  await win.waitFor("PLAYER.audio && PLAYER.audio.readyState >= 1", 10000).catch(() => {});
  // the play head stands on a beat a third into the track, so the close-up shows the music and not the lead-in
  if (o.at !== 0) {
    const beat = D.BEAT_MS / 1000, first = D.OFFSET_MS / 1000;
    await win.js(`const dur = (PLAYER.audio && isFinite(PLAYER.audio.duration) && PLAYER.audio.duration) || KP.wave.dur;
      plSeekTo(${first} + Math.round((dur * ${o.at || 0.3} - ${first}) / ${beat}) * ${beat}); return true;`);
    // the play head is where the seek put it once the element has finished seeking
    await win.waitFor("!PLAYER.audio || !PLAYER.audio.seeking", 10000).catch(() => {});
  }
  if (o.zoom) {
    await win.js(`KP.zoom = ${o.zoom}; kpZoom(0); return true;`);
    if (o.zoom <= 6) await until(win, "KP.fine && KP.fine.path === KP.wavePath");
  }
  if (o.step) await win.js(`kpStepTo(${JSON.stringify(o.step)}); return true;`);
  if (o.grid) {
    await win.js(`KC.grid = true; kcRender(); return true;`);
    await until(win, "KP.fine && KP.fine.path === KP.wavePath");
  }
  await freeze(win);
  return path;
}
/** stop the deck's animation loop and draw it once: the loop redraws every frame in real time, a frame needs it still */
async function freeze(win) {
  await win.js(`cancelAnimationFrame(KP.raf); KP.raf = -1; kpWaveFit(); kpDraw(); return true;`);
  return win.idle();
}
/** leave: no overlay, the page's own memory of tab and part gone */
async function leave(win) {
  await win.js(`${JSON.stringify(LS)}.forEach(k => { try { localStorage.removeItem(k); } catch {} });
    if (typeof kpDroneOff === 'function' && KP.drone) kpDroneOff(); if (typeof K_SHOW !== 'undefined') { K_SHOW.set(null); setPref('sort.keys', null); } return true;`);
  await closeAll(win);
  await win.tick(8000);
}

/** a text of the page's own dictionary, in the language of the frame */
const tx = (win, key, vars) => win.js(`return t(${JSON.stringify(key)}${vars ? ", " + JSON.stringify(vars) : ""})`);
/** assert: the element is on screen and holds the text of `key` (in the language of the frame) */
const hasKey = (sel, key) => async (win) => {
  const want = await tx(win, key);
  const got = await win.js(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length).pop(); return e ? e.textContent : null`);
  if (got == null) return `${sel} is not on screen`;
  return got.includes(want) || `${sel} does not hold ${key} ("${want}")`;
};
/** assert: the page's own state says `expr` (the expression holds in the page) */
const holds = (expr, why) => async (win) => (await win.js(`try { return !!(${expr}); } catch { return false; }`)) || why || `not true: ${expr}`;

module.exports = { LS, routes, WRITES, PENDING, open, freeze, leave, pickCode, tx, hasKey, holds, D, closeAll, until };
