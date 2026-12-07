/* The data notes above every page (SHL-12) and the "Folder is gone" dialog (SHL-13). A note is put into the
 * page's own view (`state_problem`, `link_missing`, `folders_away`) and drawn by its own `render()`; the
 * `broken` data gives the real thing, with every note at once. */
"use strict";
const { CM, ST, ask, home, HOME_OF, LONGEST_ROOT, closeAll, shows, both } = require("./lib");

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

const states = [
  ...PROBLEMS.map(problem),
  notes("SHL-12h", {
    async enter(win) { await win.js(`${GO_MISSING} DATA.link_missing = true; render(); return true;`); },
    assert: noteIs(SAFE("linkMissing", "{}"), "amber") }),
  ...FOLDERS.map(folder),
];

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
