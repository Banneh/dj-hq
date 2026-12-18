/* The data notes above every page (SHL-12) and the "Folder is gone" dialog (SHL-13). A note is put into the
 * page's own view (`state_problem`, `link_missing`, `folders_away`) and drawn by its own `render()`; the
 * `broken` data gives the real thing, with every note at once. */
"use strict";
const { CM, ST, ask, home, HOME_OF, LONGEST_ROOT, closeAll, shows, both } = require("./lib");
const { WHOLE_COLLECTION, OWN_VIEW } = require("../../scenario-lib");

const notes = (id, o) => ({ id, kind: "part", profile: "typical", layers: CM, crop: ".safety-notes", covers: ["safetyNotesHtml"], leave: notesLeave, ...o });
const GO_MISSING = `if (PAGE !== 'missing') go('missing');`;

/** the page's own text of an app.safety key, as the plain text the note shows */
const SAFE = (key, vals) => `(() => { const d = document.createElement('div'); d.innerHTML = safetyText(${JSON.stringify(key)}, ${vals}); return d.textContent; })()`;
/** assert: the note box holds `want` (the page's own text) in a red or an amber note */
const noteIs = (want, kind) => async (win) => {
  const text = await ask(win, want);
  const r = await win.js(`const n = [...document.querySelectorAll('.safety-notes .note')].find(x => x.textContent.includes(${JSON.stringify(text)})); return n ? { kind: ['red', 'amber'].find(k => n.classList.contains('note-' + k)) || '', shown: n.getClientRects().length > 0 } : null;`);
  if (!r) return `no note holds "${text.slice(0, 80)}"`;
  if (!r.shown) return "the note is not on screen";
  return r.kind === kind || `the note is ${r.kind || "plain"}, not ${kind}`;
};
/** the notes are the page's own view put back, and the "asked once" mark of the folder dialog forgotten */
const FORGET_ASKED = `const id = DATA.active; AWAY_ASKED.mem = AWAY_ASKED.mem.filter(x => x !== id);
  try { sessionStorage.setItem(AWAY_ASKED.key, JSON.stringify(AWAY_ASKED.all().filter(x => x !== id))); } catch {}`;
async function notesLeave(win) {
  await win.js(`delete DATA.state_problem; DATA.link_missing = false; DATA.folders_away = window.__shlAway || []; window.__shlAway = null; ${FORGET_ASKED} render(); return true;`);
  await home(win);
}

// ---- SHL-12a to g: the seven states of the saved data ----
/** the code, the text key it shows, the colour (a state.json that is not used loses nothing by itself) */
const PROBLEMS = [
  ["SHL-12a", "state_unreadable", "stateMoved", "red"], ["SHL-12b", "state_unreadable_kept", "stateKept", "red"],
  ["SHL-12c", "state_newer", "stateNewer", "red"], ["SHL-12d", "state_import_failed", "stateImportFailed", "red"],
  ["SHL-12e", "state_store_failed", "stateStoreFailed", "red"], ["SHL-12f", "state_db_replaced", "stateDbReplaced", "red"],
  ["SHL-12g", "state_json_ignored", "stateJsonIgnored", "amber"],
];
/** the file names the notes say, under the data folder the page shows its paths below */
const DATA_FILES = `const D = ${HOME_OF} + '/Library/Application Support/DJ HQ/';
  const files = { file: D + 'state.json.unreadable-2026-03-14', from: D + 'state.json' };`;
const problem = ([id, code, key, kind]) => notes(id, {
  async enter(win) { await win.js(`${GO_MISSING} ${DATA_FILES} DATA.state_problem = { code: ${JSON.stringify(code)}, ...files }; render(); return true;`); },
  assert: async (win) => noteIs(SAFE(key, `{ file: DATA.state_problem.file, from: DATA.state_problem.from }`), kind)(win) });

// ---- SHL-12h to l: no link, and the four states of a folder ----
const FOLDERS = [["SHL-12i", "unreadable", "folderUnreadable"], ["SHL-12j", "empty", "folderEmpty"], ["SHL-12k", "waiting", "folderWaiting"], ["SHL-12l", "missing", "folderMissing"]];
const folder = ([id, why, key]) => notes(id, { layers: ST,
  async enter(win) {
    // the dialog of a folder that is gone is asked once per playlist and session: it was, so the note stands alone
    await win.js(`${GO_MISSING} window.__shlAway = DATA.folders_away; AWAY_ASKED.add(DATA.active); DATA.folders_away = [{ dir: ${LONGEST_ROOT}, why: ${JSON.stringify(why)} }]; render(); return true;`);
  },
  assert: async (win) => noteIs(SAFE(key, `{ dir: shortPath(DATA.folders_away[0].dir) }`), "amber")(win) });

/** a note on top of a page's body holds the text of `key` */
const noteSays = (key) => async (win) => (await win.js(`return [...document.querySelectorAll('#page-body > .note')].some(n => n.textContent.includes(t(${JSON.stringify(key)})))`)) || `no note says ${key}`;
async function scopeLeave(win) { await win.js(OWN_VIEW); await home(win); }

const states = [
  // the whole collection without a collection folder: the note asks for one
  { id: "SHL-12v", kind: "page", profile: "typical", layers: CM, covers: [], leave: scopeLeave,
    async enter(win) { await win.js(`${WHOLE_COLLECTION} DATA.collection = { ...DATA.collection, roots: [] }; go('collection'); return true;`); },
    assert: noteSays("app.empty.noRoots") },
  // SoundCloud turned off: a playlist page says so and where to turn it on; Discover and Likes are gone
  { id: "SHL-12w", kind: "page", profile: "typical", layers: CM, boot: "sc", covers: [], leave: scopeLeave,
    async enter(win) { await win.js(`window.__data = DATA; DATA = { ...DATA, settings: { ...DATA.settings, sc_enabled: false } }; go('missing'); return true;`); },
    assert: both(noteSays("app.scOff.note"), async (win) => (await win.js(`return !document.querySelector('.nav-item[data-page="discover"]') && !document.querySelector('.nav-item[data-page="likes"]')`)) || "Discover or Likes is in the sidebar") },

  ...PROBLEMS.map(problem),
  notes("SHL-12h", {
    async enter(win) { await win.js(`${GO_MISSING} DATA.link_missing = true; render(); return true;`); },
    assert: noteIs(SAFE("linkMissing", "{}"), "amber") }),
  ...FOLDERS.map(folder),
];

// ---- SHL-12n to u: changes waiting for rekordbox: the note, and the dialog that saves or drops them ----
/** what `POST /api/rekordbox` answers here: three changes waiting, and for op "plan" the list of them */
const RB_PLAN = { stamp: "s1", more: 2, new_tracks: true, error: null, items: [
  { kind: "add", name: "Trance/Oriel - Tidal Wave.wav", path: "/n/1.wav", what: "write" },
  { kind: "add", name: "Trance/Vesper Sound - Night Drive (Extended Club Mix).ogg", path: "/n/2.ogg", what: "format" },
  { kind: "path", name: "Trance/Aurelia Kane - Glasshouse.aif", path: "/n/3.aif", from: "/n/3.flac", what: "write" },
  { kind: "path", name: "Trance/Kessler & Monroe - Half Light.wav", path: "/n/4.wav", from: "/n/old.wav", what: "unknown" },
  { kind: "file", name: "Trance/Luma District - Northern Sky.wav", path: "/n/5.wav", what: "write" },
] };
/** the same on the stress data: names no line holds, folders in folders, and every reason nothing is written */
const LONG_DIR = "Warehouse Recordings 2019 to 2026, Extended Club Mixes and Unreleased Edits/Peak Time, Driving and Hypnotic Techno from the Northern Harbour Sessions/";
const LONG_NAME = "Aurelia_Kane_and_the_Meridian_Light_Orchestra-Glasshouse_Pt2_Extended_Original_Club_Mix_Remastered_24bit_Vinyl_Rip_Final_Master_v3";
const RB_PLAN_LONG = { stamp: "s1", more: 1234, new_tracks: true, error: null, items: [
  { kind: "add", name: LONG_DIR + LONG_NAME + ".wav", path: "/n/1.wav", what: "write" },
  { kind: "add", name: LONG_DIR + LONG_NAME + ".ogg", path: "/n/2.ogg", what: "format" },
  { kind: "path", name: LONG_DIR + "Kessler & Monroe feat. The Northern Quarter Choir - Half Light (Vesper Sound's Seven in the Morning Reinterpretation).aif", path: "/n/3.aif", from: "/n/3.flac", what: "unknown" },
  { kind: "path", name: LONG_NAME + ".aif", path: "/n/4.aif", from: "/n/4.flac", what: "gone" },
  { kind: "file", name: "Short.wav", path: "/n/5.wav", what: "there" },
  { kind: "file", name: LONG_DIR + LONG_NAME + LONG_NAME + ".wav", path: "/n/6.wav", what: "write" },
] };
const rbPlan = (win) => win.profile === "stress" ? RB_PLAN_LONG : RB_PLAN;
const rbStatusOf = (o) => ({ on: true, driver: true, db_found: true, db_path: "", running: false, pending: 3, renames: 1, waiting: 3, adds: 0, held: true, analysis: "ask",
  backup: null, last: null, sync: { min: 0, at: null, n: 0, error: null, copy: false }, ...o });
/** the page holds the view of a rekordbox link with changes waiting, and has looked at rekordbox once */
async function rbEnter(win, o) {
  const s = rbStatusOf(o);
  win.route("POST /api/rekordbox", (req) => ({ json: req.body && req.body.op === "plan" ? { ...s, plan: rbPlan(win) } : s }));
  await win.js(`${GO_MISSING} window.__shlRb = DATA.rb; DATA.rb = { on: true, waiting: 0 }; render(); rbStatus(${JSON.stringify(s)}); return true;`);
}
async function rbLeave(win) {
  await closeAll(win);
  await win.tick(300);
  await win.js(`DATA.rb = window.__shlRb; RBN.running = undefined; RBN.later = 0; RBN.said = ''; clearTimeout(RBN.timer); RBN.timer = 0; render(); return true;`);
  await home(win);
}
const rbNote = (id, o, key) => ({ id, kind: "part", profile: "typical", layers: CM, crop: ".rb-notes", covers: [], leave: rbLeave,
  async enter(win) { await rbEnter(win, o); },
  async assert(win) {
    const want = await ask(win, `t('rb.note.${key}')`);
    return shows(".rb-notes .note-amber", want)(win);
  } });
/** page code: what does not fit in the dialog's width, or a button that is outside the window ('' when all is well) */
const RB_FITS = `(() => {
  const d = document.querySelector('.dialog.rb-save'), box = d.getBoundingClientRect(), body = d.querySelector('.dlg-body');
  if (body.scrollWidth > body.clientWidth) return 'the dialog scrolls sideways';
  for (const e of d.querySelectorAll('.rb-list bdi, .rb-why, .rb-auto label span')) {
    const r = e.getBoundingClientRect();
    if (r.left < box.left || r.right > box.right) return 'cut: ' + e.textContent.slice(0, 60);
  }
  for (const b of d.querySelectorAll('.dlg-foot .btn')) {
    const r = b.getBoundingClientRect();
    if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return 'outside the window: ' + b.textContent;
  }
  return '';
})()`;
const rbDialog = (id, o, covers, { drop = false, end = false, layers = CM, check }) => ({ id, kind: "dialog", profile: "typical", layers, covers, leave: rbLeave,
  async enter(win) {
    await rbEnter(win, o);
    await win.js(`openRbSave(); return true;`);
    await win.waitFor(".dialog.rb-save .rb-list");
    if (end) { await win.js(`const b = document.querySelector('.dialog.rb-save .dlg-body'); b.scrollTop = b.scrollHeight; return true;`); await win.idle(); }
    if (drop) {
      await win.js(`document.querySelector('.dialog.rb-save [data-a=drop]').click(); return true;`);
      await win.waitFor(".dialog:not(.rb-save) [data-a=ok]");
    }
  },
  assert: async (win) => win.js(check) });

const rbStates = [
  rbNote("SHL-12n", { running: true }, "open"),
  rbNote("SHL-12o", { running: false }, "closed"),
  rbNote("SHL-12p", { running: false, held: false, adds: 2 }, "ask"),
  rbDialog("SHL-12q", { adds: 2 }, ["openRbSave"], { layers: ST, check: `const d = document.querySelector('.dialog.rb-save');
    return ${RB_FITS} || !!d.querySelector('.rb-auto input[value=add]:checked') && !d.querySelector('[data-a=ok]').disabled || 'no choice about auto analysis, or nothing can be saved';` }),
  // the same list scrolled to its end: the choice about auto analysis
  rbDialog("SHL-12u", { adds: 2 }, [], { layers: ["stress", "stress-min"], end: true, check: `const b = document.querySelector('.dialog.rb-save .dlg-body').getBoundingClientRect(), a = document.querySelector('.dialog.rb-save .rb-remember').getBoundingClientRect();
    return ${RB_FITS} || a.top >= b.top && a.bottom <= b.bottom || 'the end of the list is not in view';` }),
  rbDialog("SHL-12r", { running: true }, [], { check: `const d = document.querySelector('.dialog.rb-save');
    return d.querySelector('[data-a=ok]').disabled && d.textContent.includes(t('rb.dlg.open')) && !!d.querySelector('[data-a=again]') || 'Save is on while rekordbox is open';` }),
  rbDialog("SHL-12s", {}, ["rbDrop"], { drop: true, check: `const d = [...document.querySelectorAll('.dialog')].pop();
    return d.textContent.includes(t('rb.dlg.dropText')) && document.activeElement === d.querySelector('[data-close]') || 'the question is not asked, or Cancel has no focus';` }),
  { id: "SHL-12t", kind: "toast", profile: "typical", layers: CM, covers: ["rbDrop#dropped"], leave: async (win) => { await win.tick(8000); await rbLeave(win); },
    async enter(win) {
      await rbEnter(win, {});
      win.route("POST /api/rekordbox", (req) => {
        const s = rbStatusOf(req.body.op === "discard" ? { waiting: 0, pending: 0, renames: 0, held: false } : {});
        return { json: req.body.op === "plan" ? { ...s, plan: rbPlan(win) } : s };
      });
      await win.js(`openRbSave(); return true;`);
      await win.waitFor(".dialog.rb-save .rb-list");
      await win.js(`document.querySelector('.dialog.rb-save [data-a=drop]').click(); return true;`);
      await win.waitFor(".dialog:not(.rb-save) [data-a=ok]");
      await win.js(`[...document.querySelectorAll('.dialog')].pop().querySelector('[data-a=ok]').click(); return true;`);
      await win.waitFor("#toast.show");
      await win.tick(300);
    },
    assert: async (win) => (await win.js(`return document.querySelector('#toast').textContent.includes(t('rb.dlg.dropped')) && !document.querySelector('.rb-notes .note')`)) || "no toast, or the note is still there" },
];
states.push(...rbStates);

// ---- on the broken data (real answers of the server) ----
const brokenStates = [
  notes("SHL-12m", { profile: "broken", leave: home,
    async enter(win) { await closeAll(win); await win.js(`go('missing'); return true;`); },
    async assert(win) {
      const n = await ask(win, `document.querySelectorAll('.safety-notes .note').length`);
      return n >= 3 || `the broken data shows ${n} notes, three or more were expected`;
    } }),
  { id: "SHL-13a", kind: "dialog", profile: "broken", layers: CM, covers: ["askFolderGone"],
    async enter(win) {
      // it opened by itself on the first document of the window: ask for it again as the page does
      await closeAll(win);
      await win.js(`go('missing'); AWAY_ASKED.mem = []; try { sessionStorage.removeItem(AWAY_ASKED.key); } catch {} askFolderGone(); return true;`);
    },
    async assert(win) {
      const want = await ask(win, `t('app.safety.folderGoneTitle', { name: ((DATA.libraries || []).find(l => l.id === DATA.active) || {}).name || '' })`);
      return both(shows(".overlay .dialog .dlg-head", want), shows(".overlay .dialog .btn-primary"))(win);
    },
    leave: home },
];

module.exports = { states, brokenStates };
