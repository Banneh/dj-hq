/* Prepare (group pre): the four cards, the player choice, the card menus, the confirmations and their
 * toasts, the rekordbox XML export and the cue fix. The routes that would convert, restore or write a
 * file (/api/convert, /api/restore, /api/export-xml, /api/cue-fix) are answered by the states with
 * handlers; the page keeps the view it was given and leaves restore it. */
"use strict";
const path = require("path");
const { closeAll, clickJs, onPage, shows, both, settled, page } = require("../scenario-lib");

/** where the app writes the rekordbox XML (the data folder of the profile), set once per run */
let XML_FILE = "";

/** keep the view, the Tasks list and the run counter, to put them back in `leave` */
const SAVE = `if (!window.__pre) window.__pre = { data: JSON.parse(JSON.stringify(DATA)), queue: QUEUE.slice() };`;
const RESTORE = `if (window.__pre) { DATA = window.__pre.data; QUEUE = window.__pre.queue; window.__pre = null; }
  PP_ALL = null; render(); return true;`;
/** every file tagged and playable: the page has nothing left to do */
const ALL_READY = `${SAVE} DATA.untagged = 0; DATA.incompatible = 0; DATA.backups = 0;
  for (const x of DATA.tracks) { x.tagged = true; x.incompat = false; } render(); return true;`;
/** a conversion done once: Restore comes first on the Player compatibility card */
const HAS_BACKUPS = `${SAVE} DATA.incompatible = 0; DATA.backups = 2;
  for (const x of DATA.tracks) x.incompat = false; render(); return true;`;

/** leave of a state that patched the view or the page: close what is open, let the toast go, put the view back */
async function leaveView(win) {
  await closeDialogs(win);
  await win.tick(8000);
  await win.js(RESTORE);
  await win.idle();
}

/** a toast shows `want` (an expression run in the page) and is an error toast or not */
const toastIs = (want, err) => async (win) => win.js(`const e = document.querySelector('#toast');
  if (!e || !e.classList.contains('show')) return 'no toast is shown';
  if (${!!err} !== e.classList.contains('err')) return 'the toast is ${err ? "not " : ""}an error toast';
  const w = (${want}).replace(/[.!]?$/, '');
  return e.textContent.includes(w) || 'the toast says: ' + e.textContent`);

/** the dialog on top: a closed one stays in the page for 180 ms of page time */
const TOP = `[...document.querySelectorAll('.dialog')].pop()`;
/** leave of a dialog state: close it and let its overlay go (a removal timer of the page) */
async function closeDialogs(win) { await closeAll(win); await win.tick(300); }

/** press the primary button of the open dialog and let it close */
async function confirmDialog(win) {
  await win.waitFor(".dialog [data-a=ok]");
  await win.js(`${TOP}.querySelector('[data-a=ok]').click(); return true;`);
  await win.tick(300);
}

// ---------- the answers of the state routes ----------

/** the view the page holds now, as the server would answer it, with `patch` on top */
const viewOf = (win) => win.js(`return JSON.parse(JSON.stringify(DATA))`);
const answer = (view, patch) => () => ({ json: { ...view, ...patch } });
/** a failure the page's api() throws: the code the page looks up and its variables */
const failure = (code, vars) => () => ({ json: { error: code, code, vars: vars || {} } });
/** files the page itself lists, to name in a faked report */
const fileNames = (win, pick) => win.js(`return DATA.tracks.filter(x => x.file && (${pick})).map(x => x.file)`);

/** the playlists the export lists: the page's own libraries */
async function exportAnswer(win, none) {
  const libs = await win.js(`return { names: DATA.libraries.map(l => l.name), have: DATA.have }`);
  const playlists = none ? [] : libs.names.map((n, i) => ({ playlist: n, tracks: i === 0 ? libs.have : 2 }));
  win.route("POST /api/export-xml", () => ({ json: { path: XML_FILE, playlists, tracks: playlists.reduce((a, p) => a + p.tracks, 0) } }));
}

/** the cue fix: the plan (from the page's own files) and then the result; `fail` names the call that throws */
async function cueFixAnswer(win, { moved = true, fail = null } = {}) {
  const tracks = await win.js(`return DATA.tracks.filter(x => x.file).slice(0, 8).map((x, i) => ({ name: x.title, artist: i === 3 ? '' : x.artist, moved: 1 + (i % 3), cues: 3 + (i % 4) }))`);
  const n = tracks.reduce((a, x) => a + x.moved, 0);
  const seen = { file: XML_FILE, with_cues: 58, analysed: 41, unclear: 3 };
  win.route("POST /api/cue-fix", (req) => {
    const apply = !!(req.body && req.body.apply);
    if (fail === "check" && !apply) return failure("rb_xml_unreadable", { path: XML_FILE })();
    if (fail === "write" && apply) return failure("rb_xml_unreadable", { path: XML_FILE })();
    if (!moved) return { json: { ...seen, moved: 0, tracks: [], backup: "" } };
    return { json: { ...seen, moved: n, tracks, backup: apply ? XML_FILE + ".bak" : "" } };
  });
}

/** open the cue fix as the card menu does (the call the menu entry makes) and wait for its first dialog */
async function startCueFix(win, selector) {
  await win.js(`ppCueFix(); return true;`);
  if (selector) await win.waitFor(selector);
}

const PLAN_ASSERT = shows(".dialog .pp-cue-list li");

module.exports = {
  contract: 1,
  group: { id: "pre", title: "Prepare" },
  setupDocument: settled,
  async setupRun(run) { XML_FILE = path.join(run.sandbox.data, "rekordbox.xml"); },
  states: [
    // ---- PRE-01 the cards and the list under them
    page("PRE-01a", "prepare", { layers: ["core", "min", "large", "stress", "stress-min", "palettes", "focus", "plain-titlebar"] }),
    { id: "PRE-01b", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${ALL_READY}`); },
      assert: both(onPage("prepare"), shows(".pp-cards .tag-ok"), shows("#page-body .empty")),
      leave: leaveView },
    { id: "PRE-01c", kind: "page", profile: "typical", layers: ["core", "min", "large", "stress", "stress-min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} PP_ALL = { kind: 'tags', done: 4, total: 14, running: true }; render(); return true;`); },
      assert: both(onPage("prepare"), shows("#pp-run"), async (win) => (await win.js(`return document.querySelector('#pp-tag') && document.querySelector('#pp-tag').disabled`)) || "Write tags is not disabled while the run goes on"),
      leave: leaveView },

    // ---- PRE-02 the player choice
    { id: "PRE-02a", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["ppDevicePop"],
      async enter(win) { await win.js(`go('prepare'); ${clickJs(".pp-change")} return true;`); },
      assert: shows(".pp-dev-pop select"), leave: closeAll },

    // ---- PRE-03 the card menus
    { id: "PRE-03a", kind: "menu", profile: "typical", layers: ["core", "min", "focus"], covers: ["ppMore"],
      async enter(win) { await win.js(`go('prepare'); ${clickJs(`.pp-more[onclick*="'tags'"]`)} return true;`); },
      assert: both(shows(".menu"), async (win) => (await win.js(`return document.querySelectorAll('.menu .menu-item').length > 0`)) || "the tags menu has no entry"),
      leave: closeAll },
    { id: "PRE-03b", kind: "menu", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.backups = 2; render(); ${clickJs(`.pp-more[onclick*="'compat'"]`)} return true;`); },
      assert: both(shows(".menu"), shows(".menu", "2")),
      leave: leaveView },
    { id: "PRE-03c", kind: "menu", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${clickJs(`.pp-more[onclick*="'rb'"]`)} return true;`); },
      assert: both(shows(".menu"), async (win) => (await win.js(`return document.querySelector('.menu') && document.querySelector('.menu').textContent.includes(t('prepare.cues.button'))`)) || "the rekordbox menu does not hold the cue fix"),
      leave: closeAll },

    // ---- PRE-04 the confirmations, and the toast each leads to
    { id: "PRE-04a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppConvert#uiConfirm"],
      async enter(win) { await win.js(`go('prepare'); ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(shows(".dialog [data-a=ok]"), shows(".dialog .path")), leave: closeDialogs },
    { id: "PRE-04b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["ppRestore#uiConfirm"],
      async enter(win) { await win.js(`go('prepare'); ${HAS_BACKUPS}`); await win.js(`ppRestore(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(shows(".dialog [data-a=ok]"), async (win) => (await win.js(`return ${TOP}.querySelector('h3').textContent.includes(tn('prepare.restoreAsk.title', DATA.backups))`)) || "the dialog does not ask about the backups"),
      leave: leaveView },
    { id: "PRE-04c", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppConvert#toast"],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        win.route("POST /api/convert", answer(view, { incompatible: 0, backups: (view.backups || 0) + 1, convert_report: { done: 1, errors: [], aiff: 1, wav: 0, skipped: 0 } }));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.convertDone', 1)`, false), leave: leaveView },
    { id: "PRE-04d", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppRestore#toast"],
      async enter(win) {
        await win.js(`go('prepare'); ${HAS_BACKUPS}`);
        const view = await viewOf(win);
        win.route("POST /api/restore", answer(view, { backups: 0, restore_report: { done: 2, errors: [] } }));
        await win.js(`ppRestore(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.restoreDone', 2)`, false), leave: leaveView },
    { id: "PRE-04e", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        const [file] = await fileNames(win, "x.incompat");
        win.route("POST /api/convert", answer(view, { convert_report: { done: 0, errors: [{ name: file, code: "aiff_backup_failed" }] } }));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.convertFailed', 1, { done: I18N.num(0), err: errLine({ name: DATA.tracks.find(x => x.file && x.incompat).file, code: 'aiff_backup_failed' }) })`, true),
      leave: leaveView },
    { id: "PRE-04f", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${HAS_BACKUPS}`);
        const view = await viewOf(win);
        const [file] = await fileNames(win, "true");
        win.route("POST /api/restore", answer(view, { restore_report: { done: 1, errors: [{ name: file, code: "aiff_backup_failed" }] } }));
        await win.js(`ppRestore(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.restoreFailed', 1, { done: I18N.num(1), err: errLine({ name: DATA.tracks.find(x => x.file).file, code: 'aiff_backup_failed' }) })`, true),
      leave: leaveView },

    // ---- PRE-05 the rekordbox XML export
    { id: "PRE-05a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min", "focus"], covers: ["exportXml#dialog"],
      async enter(win) { await exportAnswer(win, false); await win.js(`go('prepare'); exportXml(); return true;`); await win.waitFor(".dialog .steps"); },
      assert: both(shows(".dialog .path"), shows(".dialog .sub b")), leave: closeDialogs },
    { id: "PRE-05b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["exportXml#none"],
      async enter(win) { await exportAnswer(win, true); await win.js(`go('prepare'); exportXml(); return true;`); await win.waitFor(".dialog .steps"); },
      assert: both(shows(".dialog .steps"), async (win) => (await win.js(`return ${TOP}.querySelector('.sub').textContent.includes(th('prepare.xml.none'))`)) || "the dialog does not say that no playlist was fetched"), leave: closeDialogs },
    { id: "PRE-05c", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["exportXml#failed"],
      async enter(win) {
        win.route("POST /api/export-xml", failure("rb_write_full"));
        await win.js(`go('prepare'); exportXml(); return true;`);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`t('prepare.xml.failed', { msg: errText({ code: 'rb_write_full' }) })`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },

    // ---- PRE-06 the cue fix
    { id: "PRE-06a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog"],
      async enter(win) { await win.js(`go('prepare'); return true;`); await cueFixAnswer(win, { moved: false }); await startCueFix(win, ".dialog .pp-cue-seen"); },
      assert: both(shows(".dialog .pp-cue-seen"), async (win) => (await win.js(`return !${TOP}.querySelector('.pp-cue-list')`)) || "the dialog lists tracks"),
      leave: closeDialogs },
    { id: "PRE-06b", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog2"],
      async enter(win) { await win.js(`go('prepare'); return true;`); await cueFixAnswer(win); await startCueFix(win, ".dialog .pp-cue-list"); },
      assert: both(PLAN_ASSERT, shows(".dialog [data-a=ok]")), leave: closeDialogs },
    { id: "PRE-06c", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog3"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win);
        await startCueFix(win, ".dialog .pp-cue-list");
        await confirmDialog(win);
        await win.waitFor(".dialog .steps");
      },
      assert: both(shows(".dialog .steps"), async (win) => (await win.js(`return !${TOP}.querySelector('.pp-cue-list')`)) || "the plan dialog is still open"),
      leave: closeDialogs },
    { id: "PRE-06d", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppCueFix#failed"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win, { fail: "check" });
        await startCueFix(win, "#toast.show");
      },
      assert: toastIs(`t('prepare.cues.failed', { msg: '@@' }).split('@@')[0].trim()`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },
    { id: "PRE-06e", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppCueFix#failed2"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win, { fail: "write" });
        await startCueFix(win, ".dialog .pp-cue-list");
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`t('prepare.cues.failed', { msg: '@@' }).split('@@')[0].trim()`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },

    // ---- PRE-07 the list of files that need something, with every label
    { id: "PRE-07a", kind: "page", profile: "typical", layers: ["core", "min", "large", "stress", "stress-min"], covers: [],
      async enter(win) {
        // the labels a row can carry, on the first rows that have a file: no tags, a lossy file, a file only in the cloud, a WAV header to repair
        await win.js(`go('prepare'); ${SAVE}
          const rows = DATA.tracks.filter(x => x.file);
          rows.forEach((x, i) => { if (i < 5) { x.tagged = !(i === 0 || i === 2 || i === 3); x.lossy = i === 2; x.cloud_only = i === 3; x.unprobed = i === 3; if (i === 4) x.incompat = 'WAV header'; } });
          render(); return true;`);
      },
      assert: both(onPage("prepare"), shows(".pp-table .pp-tr .pp-issues"), async (win) => (await win.js(`return document.querySelectorAll('.pp-table .tr .pp-issues .tag, .pp-table .tr .pp-issues [class*=tag]').length >= 3`)) || "the list shows too few labels"),
      leave: leaveView },
  ],
  missing: [],
};
