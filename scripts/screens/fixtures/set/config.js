/* Moving or backing up the setup (SET-13 export, SET-14 import). The save dialog, the file picker and
 * the folder counts are native or would read the user's folders, and applying an import would rewrite
 * the profile: every call of both flows is answered by the state, with paths from the run's sandbox. */
"use strict";
const L = require("./lib");

const STRESS = ["core", "min", "stress", "stress-min"];
const OK = ".dialog [data-a=ok]";
const PRIMARY = ".dialog [data-k=primary]";

// ---- export ----
/** what the export dialog is told about the playlists: a private link, a folder that is away, a link that is missing */
const info = (o) => () => ({ json: {
  libraries: [{ name: "Trance Selection", private_link: true, private_tracks: 2, link_missing: false, folders_away: [] },
              { name: "Warm-up sets", private_link: false, link_missing: true, folders_away: [L.music("Old Drive")] }],
  roots_away: [], can_save: true, file_name: "dj-hq-setup-2026-03-14.json", ...o } });

const exportState = (id, kind, covers, o) => ({
  id, kind, profile: "typical", layers: ["core", "min"], covers,
  async enter(win) {
    await L.begin(win, { routes: o.routes(), prep: o.prep || "" });
    await win.js((o.call || "cfExport();") + "\nreturn true;");
    await win.idle();
    for (const sel of o.clicks || []) { await win.js(L.press(sel)); await win.tick(300); }
  },
  assert: o.assert, leave: async (win) => L.finish(win, { toast: kind === "toast" }),
  ...(o.layers ? { layers: o.layers } : {}),
});

// ---- import ----
const plan = () => ({
  v2: true, plan: "plan-1", file_name: "dj-hq-setup-2026-03-12.json",
  file: { app_version: "3.8.2", platform: "darwin", exported_at: "2026-03-12T18:20:00.000Z" },
  libraries: [
    { i: 0, name: "Trance Selection", fetched: true, tracks: 14, pins: 6, by_hand: 1, other_pins: 2, edits: 3, overrides: 1, na: 1, found: 1, link: "ok", folders: [] },
    { i: 1, name: "Warm-up sets", fetched: false, tracks: 0, pins: 0, by_hand: 0, other_pins: 0, edits: 0, overrides: 0, na: 0, found: 0, link: "missing", folders: [] },
  ],
  roots: [{ i: 0, name: "Trance", hint: "/Users/dj/Music/Trance", suggest: L.music("Trance"), wants: { pins: 6 } },
          { i: 1, name: "Bandcamp purchases", hint: "/Users/dj/Music/Bandcamp purchases", suggest: L.music("Bandcamp purchases"), wants: { pins: 2 } }],
  dropped: { edits: 1, found: 0, pins: 0 }, notes: [],
  machine: { inbox_dir: "/Users/dj/Downloads", same_platform: true },
  replaces: [{ name: "Trance Selection" }],
});
const probe = (req) => {
  const b = req.body || {};
  return { json: { dir: b.dir, pins: b.root === 1 ? { total: 2, found: 1 } : { total: 6, found: 6 }, known: { total: 3, found: 3 }, needs_subfolders: false, ambiguous: 0 } };
};
const applied = async (reveal) => ({ json: await L.view({ can_reveal: reveal, import_report: {
  libraries: [{ name: "Trance Selection", dir: L.music("Trance"), pins: 6, files_pending: false }, { name: "Warm-up sets", dir: L.music("Bandcamp purchases"), pins: 0, files_pending: true }],
  backups: [L.data("backups/20260314-120000-before-import.djhq.db")] } }) });
const importRoutes = (reveal = false) => ({ "POST /api/config/import/plan": () => ({ json: plan() }), "POST /api/config/import/probe": probe,
  "POST /api/config/import/apply": () => applied(reveal) });

/** the import dialog at step `n` (0 file, 1 summary, 2 folders, 3 confirm, 4 done): each step's own button, pressed in turn */
const importStep = (id, n, text, layers, reveal) => ({
  id, kind: "dialog", profile: "typical", layers: layers || ["core", "min"], covers: n === 0 ? ["cfImport"] : [],
  async enter(win) {
    await L.begin(win, { routes: importRoutes(reveal), prep: "DATA.can_pick = true; return true;" });
    await win.js("cfImport(); return true;");
    await win.idle();
    for (let i = 0; i < n; i++) {
      if (n === 4 && i === 3) await win.js("cfSetReplace(true); return true;");
      await win.js(L.press(PRIMARY));
      await win.tick(300);
    }
  },
  assert: async (win) => (await win.js(`const e = document.querySelector('.dialog .cf-body'); if (!e) return 'the import dialog is not open'; const s = document.querySelector('.dialog .wt-step');
    return CFG.imp && CFG.imp.i === ${n} || 'the import is at step ' + (CFG.imp && CFG.imp.i)`)) === true ? L.dialogSays(text)(win) : `the import is not at step ${n}`,
  leave: async (win) => L.finish(win),
});

const states = [
  exportState("SET-13a", "dialog", ["cfExport#dialog"], { routes: () => ({ "POST /api/config/export-info": info({}) }), layers: STRESS,
    assert: L.dialogSays("cfT('exTitle')") }),
  {
    id: "SET-13b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["cfSavedNote"],
    async enter(win) { await L.begin(win, {}); await win.js(`cfSavedNote(${JSON.stringify(L.home("Documents", "DJ HQ setup.json"))}); return true;`); await win.idle(); },
    assert: L.dialogSays("t('common.showInFolder')"), leave: async (win) => L.finish(win),
  },
  exportState("SET-13c", "toast", ["cfExport#exFailed"], { routes: () => ({ "POST /api/config/export-info": () => ({ json: { error: "rb_write_denied" } }) }),
    assert: L.toastSays("t('config.exFailed', { error: errText({ code: 'rb_write_denied' }, 'config') })") }),
  exportState("SET-13d", "dialog", ["cfExport#exFailed"], { routes: () => ({ "POST /api/config/export-info": info({}), "POST /api/config/export": () => ({ json: { error: "rb_write_denied" } }) }),
    clicks: [OK], assert: L.says(".dialog .note-red", "t('config.exFailed', { error: errText({ code: 'rb_write_denied' }, 'config') })") }),
  exportState("SET-13e", "toast", ["cfExport#exSaved"], { prep: "DATA.can_reveal = false; return true;",
    routes: () => ({ "POST /api/config/export-info": info({}), "POST /api/config/export": () => ({ json: { path: L.home("Documents", "DJ HQ setup.json") } }) }),
    clicks: [OK], assert: L.both(L.toastSays("t('config.exSaved', { file: '@@' }).split('@@')[0].trim()"), L.toastSays("'DJ HQ setup.json'")) }),
  exportState("SET-13f", "toast", ["cfExport#exDownloaded"], { prep: "HTMLAnchorElement.prototype.click = function () {}; return true;",
    routes: () => ({ "POST /api/config/export-info": info({ can_save: false }) }), clicks: [OK],
    assert: L.toastSays("t('config.exDownloaded', { file: 'dj-hq-setup-2026-03-14.json' })") }),

  importStep("SET-14a", 0, "cfT('imTitle')"),
  importStep("SET-14b", 1, "cfT('imTitle')"),
  importStep("SET-14c", 2, "cfT('imTitle')", STRESS),
  importStep("SET-14d", 3, "cfT('imTitle')", STRESS),
  importStep("SET-14e", 4, "cfT('imTitle')", STRESS),
  // in the app the copy of the data as it was can be shown in its folder
  importStep("SET-14f", 4, "cfT('imDoneBackup')", ["core", "min"], true),
];

module.exports = { states, missing: [] };
