/* The dialogs and toasts that Settings opens from its cards (SET-10): the playlist's own settings, the
 * link of the playlist (change, confirm, the toasts of the change), removing a folder, cleaning the
 * backups, the original files after a conversion, restoring rekordbox, and the pickers of the folder new
 * tracks go to. Every writing call a flow makes is answered by the state; nothing reaches the server. */
"use strict";
const L = require("./lib");

const LINK = "https://soundcloud.com/you/sets/other-playlist";
/** a question that must not be answered by Enter: Cancel has the focus */
const CANCEL = `return !!(document.activeElement && document.activeElement.matches('.dialog [data-close]')) || 'Cancel does not have the focus';`;

/** a dialog state: `call` is page code that opens it (not awaited, it waits on the dialog) */
const dialog = (id, covers, call, { routes, prep = "", text, layers = ["core", "min"], after, check } = {}) => ({
  id, kind: "dialog", profile: "typical", layers, covers,
  async enter(win) {
    await L.begin(win, { routes, prep });
    await win.js(call + "\nreturn true;");
    await win.idle();
    if (after) await after(win);
  },
  assert: async (win) => {
    if ((await L.shows(".dialog")(win)) !== true) return "no dialog is open";
    const said = await L.dialogSays(text)(win);
    if (said !== true || !check) return said;
    // check: page code that answers true, or what is wrong
    return win.js(check);
  },
  leave: async (win) => L.finish(win),
});

/** a toast state: `call` opens a flow, `clicks` are the buttons it presses in turn */
const toast = (id, covers, call, text, { routes, prep = "", clicks = [], layers = ["core", "min"] } = {}) => ({
  id, kind: "toast", profile: "typical", layers, covers,
  async enter(win) {
    await L.begin(win, { routes, prep });
    await win.js(call + "\nreturn true;");
    await win.idle();
    for (const sel of clicks) { await win.js(L.press(sel)); await win.tick(300); }
  },
  assert: L.toastSays(text),
  leave: async (win) => L.finish(win, { toast: true }),
});

/** the first root of the collection as the page lists it (the last one for the stress profile's longest path) */
const ROOT = "const r = DATA.collection.roots[DATA.collection.roots.length - 1];";

const CONFIRM = { confirm: { had: 14, same: 6, of: 9, unreadable: 1 } };
const REPORT = (r) => async () => ({ json: await L.view({ fetch_report: r }) });
const STATUS = { on: true, db_found: true, db_path: "/Volumes/Music/rekordbox/master.db", backup: "master.db.djhq-backup" };
const rbxRestore = (req) => {
  const op = req.body && req.body.op;
  if (op === "status") return { json: L.rbx(STATUS) };
  if (op === "restore") return { json: L.rbx({ ...STATUS, backup: null, restored: "master.db.djhq-backup" }) };
  return { json: { error: "unexpected rekordbox call " + op } };
};
const hold = (win) => win.__setHold;

const states = [
  dialog("SET-10a", ["plSettingsDialog"], "plSettingsDialog();", { text: "t('common.removeThisLibrary')", layers: ["core", "min", "stress", "stress-min"] }),
  dialog("SET-10b", ["stChangeLink"], "stChangeLink();", { text: "t('settings.link.use')" }),
  dialog("SET-10c", ["stSetLink#uiConfirm"], `stSetLink(${JSON.stringify(LINK)});`, {
    routes: { "POST /api/library": () => ({ json: CONFIRM }) }, text: "tn('settings.link.confirm.title', 8, { had: 14 })", check: CANCEL,
    after: (win) => win.tick(2700),   // the "fetching" toast has gone
  }),
  dialog("SET-10d", ["stRemoveRoot#uiConfirm"], `${ROOT} stRemoveRoot(r.id, r.path);`, { text: "t('settings.removeFolder.ok')", check: CANCEL, layers: ["core", "min", "stress", "stress-min"] }),
  dialog("SET-10e", ["stCleanBackups#uiConfirm"], "stCleanBackups();", { prep: "DATA.backup_bytes = 1.8e9; render(); return true;",
    text: "t('settings.cleanBackups.title', { name: DATA.libraries.find(l => l.id === DATA.active).name })", check: CANCEL }),
  dialog("SET-10h", ["stOriginals"], "const s = document.getElementById('st-originals'); s.value = 'delete'; stOriginals(s);", { text: "t('settings.conv.delAsk.ok')",
    // a rule nothing can undo later: filled red (not the accent), Cancel has the focus
    check: `const ok = document.querySelector('.dialog [data-a=ok]');
      if (!ok || !ok.classList.contains('btn-danger-solid')) return 'the delete button is not the filled red one';
      return document.activeElement && document.activeElement.matches('.dialog [data-close]') ? true : 'Cancel does not have the focus';` }),
  dialog("SET-10i", ["stRbxRestore#uiConfirm"], "stRbxRestore();", { routes: { "POST /api/rekordbox": rbxRestore }, text: "t('settings.rbx.restoreTitle')" }),
  dialog("SET-10j", ["stPickMoveTarget"], "stPickMoveTarget();", { text: "t('inbox.dest.sub')", layers: ["core", "min", "stress", "stress-min"], after: (win) => win.waitFor("#dest-list .dest-row") }),
  dialog("SET-10k", ["stPickPlTarget"], "stPickPlTarget();", { text: "t('inbox.dest.sub')", layers: ["core", "min", "stress", "stress-min"], after: (win) => win.waitFor("#dest-list .dest-row") }),

  // the toasts of those flows
  // subfolders off: how many tracks lost their file, with Undo
  toast("SET-10w", ["stRootSub#subfoldersLost"], `${ROOT} stRootSub(r.id, { checked: false });`, "tn('settings.toast.subfoldersLost', 4)", {
    routes: { "POST /api/collection": async () => ({ json: await L.view({ subfolders_report: { lost: [], lost_count: 4 } }) }) },
  }),
  toast("SET-10l", ["stRemoveRoot#folderRemovedLost"], `${ROOT} stRemoveRoot(r.id, r.path);`, "tn('settings.toast.folderRemovedLost', 3)", {
    routes: { "POST /api/collection": async () => ({ json: await L.view({ remove_report: { lost_count: 3 } }) }) }, clicks: [".dialog [data-a=ok]"] }),
  {
    // the link is being fetched: the request is held, so the toast is the whole state
    id: "SET-10m", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["stSetLink#fetching"],
    async enter(win) {
      await L.begin(win, { routes: {} });
      win.__setHold = win.hold("POST /api/library");
      await win.js(`stSetLink(${JSON.stringify(LINK)}); return true;`);
      await hold(win).waitFor(1);
      await win.idle();
    },
    assert: L.toastSays("t('settings.link.fetching')"),
    async leave(win) {
      await hold(win).releaseAll({ json: await L.view({ fetch_report: { had: 0, of: 0, same: 0, unreadable: 0 } }) });
      await win.idle();
      await L.finish(win, { toast: true });
    },
  },
  toast("SET-10n", ["stSetLink#notChanged"], `stSetLink(${JSON.stringify(LINK)});`, "t('settings.link.notChanged')", {
    routes: { "POST /api/library": () => ({ json: CONFIRM }) }, clicks: [".dialog [data-close]"] }),
  toast("SET-10o", ["stSetLink#changed"], `stSetLink(${JSON.stringify(LINK)});`, "t('settings.link.changed', { unread: '' })", {
    routes: { "POST /api/library": REPORT({ had: 0, of: 0, same: 0, unreadable: 0 }) } }),
  toast("SET-10p", ["stSetLink#changedCount"], `stSetLink(${JSON.stringify(LINK)});`, "tn('settings.link.changedCount', 15, { same: I18N.num(14), unread: unreadableNote({ unreadable: 1 }) })", {
    routes: { "POST /api/library": REPORT({ had: 14, of: 15, same: 14, unreadable: 1 }) } }),
  toast("SET-10q", ["stSetLink#failed"], `stSetLink(${JSON.stringify(LINK)});`, "t('settings.link.failed', { msg: errText({ code: 'sc_playlist_private' }) })", {
    routes: { "POST /api/library": () => ({ json: { error: "sc_playlist_private" } }) } }),
  // one playlist once: a link that is here already, as another playlist's new link and as a playlist added
  toast("SET-10u", ["stSetLink#failed"], `stSetLink(${JSON.stringify(LINK)});`, "t('settings.link.failed', { msg: errText({ code: 'playlist_known' }) })", {
    routes: { "POST /api/library": () => ({ json: { error: "this playlist is already in DJ HQ", code: "playlist_known" } }) } }),
  toast("SET-10v", ["addLibrary#known"], `addLibrary('', ${JSON.stringify(LINK)});`, "t('app.lib.known')", {
    routes: { "POST /api/library": async () => ({ json: await L.view({ library_known: true }) }) } }),
  toast("SET-10r", ["stCleanBackups#freed"], "stCleanBackups();", "t('settings.toast.freed', { size: stBytes(1.8e9) })", {
    routes: { "POST /api/clean-backups": async () => ({ json: await L.view({ clean_report: { freed_bytes: 1.8e9 }, backup_bytes: 0 }) }) },
    prep: "DATA.backup_bytes = 1.8e9; render(); return true;", clicks: [".dialog [data-a=ok]"] }),
  toast("SET-10s", ["stCleanBackups#cleanFailed"], "stCleanBackups();", "t('settings.toast.cleanFailed', { msg: errText({ code: 'rb_write_denied' }) })", {
    routes: { "POST /api/clean-backups": () => ({ json: { error: "rb_write_denied" } }) },
    prep: "DATA.backup_bytes = 1.8e9; render(); return true;", clicks: [".dialog [data-a=ok]"] }),
  toast("SET-10t", ["stRbxRestore#restored"], "stRbxRestore();", "t('settings.rbx.restored', { file: 'master.db.djhq-backup' })", {
    routes: { "POST /api/rekordbox": rbxRestore }, clicks: [".dialog [data-a=ok]"] }),
];

module.exports = { states, missing: [] };
