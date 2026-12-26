/* Downloads (group inb): the page in each of its outcomes (scanning, failed, no folder, empty, list,
 * hidden files, no matches, a damaged zip), the folder picker, the menu of a file that matches nothing,
 * the Find on SoundCloud dialog, "Move all", and the toasts these raise.
 *
 * Nothing here writes: /api/inbox scans the sandbox's Downloads (a read), the shape of the answer is
 * changed in `transform`; every answer that would move, hide or add something is a state route that
 * returns the page's own view, and /api/inbox-find and /api/sc/* (never served) are answered here. */
"use strict";
const { closeAll, onPage, both, until, settled, WHOLE_COLLECTION, OWN_VIEW } = require("../scenario-lib");
const L = require("../fixtures/inb/lib");
const { ANY, hasKey, holds, toastIs, openInbox, candidatesFor, REF, leaveToast } = L;

const ROW = "#page-body .tr.ib-row";
const MATCHED = `${ROW}:not(.ib-other)`;
const OTHER = `${ROW}.ib-other:not(.ib-hidden)`;
const MATCHED_MORE = `${MATCHED} .ib-acts .btn-icon`;
const OTHER_FIND = `${OTHER} .ib-acts .btn-accent`;
const OTHER_MOVE = `${OTHER} .ib-acts .btn-ghost:not(.btn-icon)`;
const OTHER_MORE = `${OTHER} .ib-acts .btn-icon`;
const OTHER_PICK = `${OTHER} .pick-ck`;
const FIND_READY = "!!document.querySelector('#flist') && !document.querySelector('#flist .ex-wait') && !!document.querySelector('#flist').children.length";
const TOAST = "#toast.show";

const PAGE = ["core", "min", "large"], PAGE_S = [...PAGE, "stress", "stress-min"];
const DLG = ["core", "min"], DLG_S = [...DLG, "stress", "stress-min"];

/** the account of a desktop app signed in to SoundCloud, or one that is not */
const scBoot = (signedIn) => ({
  routes: {
    "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
    "POST /api/sc/status": () => ({ json: { available: true, signed_in: signedIn, me: signedIn ? { username: "djyou", avatar: "" } : null,
      can: signedIn ? { ok: true, likes: false } : null, captcha: false, url: "https://soundcloud.com/discover", now: null, start: null } }),
    "POST /api/sc/*": () => ({ json: { ok: true } }),
  },
});

/* ---------- entries ---------- */

/** the folder picker, from the menu of the first matched file */
async function openDest(win) {
  await openInbox(win);
  await win.click(MATCHED_MORE);
  await win.waitFor(".menu.show");
  await win.click(".menu .menu-item:first-child");
}

/** the Find dialog of the first file that matches nothing, its answer a route */
async function openFind(win, answer) {
  await openInbox(win);
  win.route("POST /api/inbox-find", answer);
  await win.click(OTHER_FIND);
  await win.waitFor(FIND_READY);
}
const found = (inPlaylist) => (req) => ({ json: { candidates: candidatesFor(req.body && req.body.file, inPlaylist) } });
/** the same results, the second one a track you have a file of */
const foundHave = (req) => ({ json: { candidates: candidatesFor(req.body && req.body.file, 4).map((c, k) =>
  (k === 1 ? { ...c, cur_file: `${c.user} - ${c.title}.mp3`, cur_key: `/music/${c.user} - ${c.title}.mp3` } : c)) } });

/** Find, then pick result `k`; the move and the add are answered with the page's own view */
async function findAndPick(win, { k, add, inPlaylist }) {
  await openFind(win, found(inPlaylist));
  const data = await win.js(`return DATA`);
  win.route("POST /api/inbox-move", () => ({ json: { ...data, move_report: { key: "moved.wav", undo: REF } } }));
  win.route("POST /api/sc/add", add ? add : () => ({ json: data }));
  await win.click(`#flist .opt[data-k="${k}"]`);
  await win.waitFor(TOAST);
}

/** the question of moving many */
const DLG_GO = ".dialog .dlg-foot .btn-primary";
async function openMoveAll(win, shape) {
  await openInbox(win, shape);
  await win.click("#ib-moveall");
  await win.waitFor(DLG_GO);
}
const REP = "#fk-rep-inbox";
/** move them, confirmed: the answer of /api/inbox-move-many is a route */
async function moveAll(win, report) {
  await openInbox(win, L.matchKinds);
  const data = await win.js(`return DATA`);
  const rows = await win.js(`return INBOX.items.map(x => ({ name: x.name, up: x.action === 'upgrade' }))`);
  win.route("POST /api/inbox-move-many", report(data, rows));
  await win.click("#ib-moveall");
  await win.waitFor(DLG_GO);
  await win.click('.dialog [data-a="all"]');
  await win.tick(2000);   // the dialog closes before the run starts
  await win.waitFor(`!!document.querySelector('${REP} .note') && !document.querySelector('${REP} .spin')`);
}
const clearReport = async (win) => { await win.js(`IB_REP.close(); return true;`); return leaveToast(win); };

/** the whole collection: the server matches nothing there, so every download is in `unmatched` */
const NO_MATCHES = (v) => ({ ...v, items: [], unmatched: [...(v.items || []).map((x) => ({ name: x.name, dur: x.dur, artist: x.artist, title: x.title, zip: x.zip })), ...(v.unmatched || [])] });

module.exports = {
  contract: 1,
  group: { id: "inb", title: "Downloads" },
  boots: { sc: scBoot(true), scOut: scBoot(false) },
  setupDocument: settled,
  states: [
    /* INB-01 scanning, failed, no folder */
    { id: "INB-01a", kind: "page", profile: "typical", layers: [...PAGE], covers: ["page:inbox"],
      async enter(win) {
        win._inbHold = win.hold("POST /api/inbox");
        await win.js(`INBOX = null; go('inbox'); return true;`);
        await win._inbHold.waitFor(1);
      },
      assert: holds(`PAGE === 'inbox' && INBOX === null && !!document.querySelector('#page-body .ib-spin') && !!document.querySelector('#ph-actions button[disabled]')`, "the scan is not under way"),
      async leave(win) { await win._inbHold.releaseAll(); await until(win, "INBOX && !IB_BUSY"); return closeAll(win); } },
    { id: "INB-01b", kind: "page", profile: "typical", layers: [...PAGE], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        const dir = await win.js(`return INBOX.dir`);
        win.route("POST /api/inbox", () => ({ status: 500, json: { error: `EACCES: permission denied, scandir '${dir}'` } }));
        await win.js(`loadInbox(); return true;`);
        await until(win, "INBOX && INBOX.error && !IB_BUSY");
      },
      assert: both(holds(`PAGE === 'inbox' && !!INBOX.error`), hasKey("#page-body .empty", "inbox.failedTitle")), leave: closeAll },
    { id: "INB-01c", kind: "page", profile: "typical", layers: [...PAGE], covers: ["page:inbox"],
      async enter(win) { await openInbox(win, L.noFolder); },
      assert: both(holds(`PAGE === 'inbox' && INBOX.exists === false`), hasKey("#page-body .empty", "inbox.noFolderTitle")), leave: closeAll },

    /* INB-02 empty; empty with "already moved" */
    { id: "INB-02a", kind: "page", profile: "empty", layers: [...PAGE, "plain-titlebar"], covers: ["page:inbox"],
      async enter(win) { await openInbox(win); },
      assert: both(holds(`PAGE === 'inbox' && INBOX.items.length === 0 && INBOX.unmatched.length === 0 && !INBOX.already`), hasKey("#page-body .empty", "inbox.emptyTitle")), leave: closeAll },
    { id: "INB-02b", kind: "page", profile: "empty", layers: [...PAGE], covers: ["page:inbox"],
      async enter(win) { await openInbox(win, L.alreadyThere); },
      assert: both(holds(`PAGE === 'inbox' && INBOX.items.length === 0 && INBOX.already > 0`), hasKey("#page-body .empty", "inbox.emptyTitle"), hasKey("#page-body .empty .faint", "inbox.emptyAlready", { n: 3, dir: ANY })), leave: closeAll },

    /* INB-03 list with the "other" section; the hidden ones expanded; the match labels */
    { id: "INB-03a", kind: "page", profile: "typical", layers: [...PAGE_S, "palettes", "focus", "plain-titlebar"], covers: ["page:inbox", "ibRow"],
      async enter(win) { await openInbox(win); },
      assert: both(onPage("inbox"), holds(`document.querySelectorAll('${MATCHED} .ib-act').length > 0 && document.querySelectorAll('${OTHER}').length > 0`, "no matched file or no file that matches nothing"),
        // every time whole and at least 8 px from the row's first action (also when the actions went under the text)
        holds(`[...document.querySelectorAll('${ROW}')].every((row) => { const d = row.querySelector('.dur'), a = row.querySelector('.ib-acts .btn');
          if (!d || !a || !d.textContent.trim()) return true; const r = d.getBoundingClientRect(), b = a.getBoundingClientRect();
          return d.scrollWidth <= d.clientWidth + 1 && (b.top >= r.bottom || b.left - r.right >= 8); })`, "a time is cut or comes closer than 8 px to an action"),
        // a lossless file that replaces one: the replaced file's name with its extension, in its own element
        holds(`[...document.querySelectorAll('${MATCHED} .ib-up')].every((u) => { const e = u.querySelector('.fn-ext'); return !!e && e.getClientRects().length > 0; })`, "a replaced file shows no extension")),
      leave: closeAll },
    { id: "INB-03b", kind: "page", profile: "typical", layers: [...PAGE_S], covers: ["page:inbox", "ibHiddenSec"],
      async enter(win) {
        await openInbox(win, L.withHidden);
        await win.js(`PREFS[IB_HID_KEY] = true; render(); return true;`);
      },
      assert: both(onPage("inbox"), holds(`document.querySelector('.ib-hid-head').getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#page-body .ib-hidden').length > 0`, "the Hidden group is not open")),
      async leave(win) { await win.js(`delete PREFS[IB_HID_KEY]; return true;`); return closeAll(win); } },
    { id: "INB-03c", kind: "page", profile: "typical", layers: [...PAGE_S, "palettes"], covers: ["page:inbox", "ibRow", "ibOtherRow"],
      async enter(win) { await openInbox(win, L.matchKinds); },
      assert: both(onPage("inbox"),
        hasKey(`${MATCHED} .tag`, "inbox.fromDl"), hasKey(`${MATCHED} .tag`, "inbox.closeMatch", { diff: ANY }),
        holds(`[...document.querySelectorAll('${OTHER} .tag')].some(x => x.textContent.includes('MP3'))`, "no file that matches nothing is marked MP3")),
      leave: closeAll },

    /* INB-04 no matches; search without results */
    { id: "INB-04a", kind: "page", profile: "typical", layers: [...PAGE_S, "plain-titlebar"], covers: ["page:inbox"],
      async enter(win) { await openInbox(win, L.noMatches); },
      assert: both(holds(`PAGE === 'inbox' && INBOX.items.length === 0 && INBOX.unmatched.length > 0`), hasKey("#page-body .empty", "inbox.nothingTitle"), holds(`document.querySelectorAll('${OTHER}').length > 0`)),
      leave: closeAll },
    { id: "INB-04b", kind: "page", profile: "typical", layers: [...PAGE], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        await win.js(`const q = document.getElementById('q'); q.value = 'zqxjv'; q.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
        await win.idle();
      },
      assert: both(holds(`PAGE === 'inbox' && Q === 'zqxjv'`), hasKey("#page-body .empty", "inbox.noMatchTitle")),
      async leave(win) { await win.js(`const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); return true;`); return closeAll(win); } },

    /* INB-05 the folder picker: list, none, error */
    { id: "INB-05a", kind: "dialog", profile: "typical", layers: [...DLG_S], covers: ["ibMoveTo"],
      async enter(win) { await openDest(win); await win.waitFor("#dest-list .dest-row"); },
      // a radio per folder, nothing chosen yet: the footer says so and its button waits
      assert: both(hasKey(".dialog h3", "inbox.dest.title"), holds(`document.querySelectorAll('#dest-list .dest-row input[type=radio]').length > 0`),
        hasKey("#dest-sel", "inbox.dest.noneSel"), holds(`document.querySelector('.dialog [data-a=pick]').disabled`, "Move here works with no folder chosen")), leave: closeAll },
    { id: "INB-05b", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["ibMoveTo"],
      async enter(win) {
        win.route("POST /api/move-targets", () => ({ json: { targets: [] } }));
        await openDest(win);
        await win.waitFor("!!document.querySelector('#dest-list .empty') && !document.querySelector('#dest-list .ex-wait')");
      },
      assert: both(hasKey(".dialog h3", "inbox.dest.title"), hasKey("#dest-list .empty", "inbox.dest.none")), leave: closeAll },
    { id: "INB-05c", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["ibMoveTo"],
      async enter(win) {
        win.route("POST /api/move-targets", () => ({ status: 500, json: { error: "no_collection_folder" } }));
        await openDest(win);
        await win.waitFor("!!document.querySelector('#dest-list .empty') && !document.querySelector('#dest-list .ex-wait')");
      },
      assert: both(hasKey(".dialog h3", "inbox.dest.title"), hasKey("#dest-list .empty", "inbox.dest.failed"), hasKey("#dest-list .empty", "err.no_collection_folder"),
        holds(`document.querySelector('#dest-list [data-reload]')`, "the failed list offers no Try again")), leave: closeAll },
    { id: "INB-05d", kind: "dialog", profile: "typical", layers: [...DLG], covers: [],
      // a root with a subfolder that opens, one whose subfolders can't be read, and a folder chosen
      routes: { "POST /api/move-targets": { transform: (req, res) => {
        const under = req.body && req.body.under;
        const join = (p, n) => p + (p.includes("\\") ? "\\" : "/") + n;
        if (!under) {
          const tg = (res.json && res.json.targets) || [];
          if (tg[0]) tg[0].dirs = [{ path: join(tg[0].path, "Progressive"), name: "Progressive", has_dirs: true }];
          return res;
        }
        if (/Progressive$/.test(under)) return { status: 500, json: { error: "no_collection_folder" } };
        return { json: { targets: [{ path: under, dirs: [{ path: join(under, "Progressive"), name: "Progressive", has_dirs: true },
          { path: join(under, "Uplifting"), name: "Uplifting", has_dirs: false }] }] } };
      } } },
      async enter(win) {
        await openDest(win);
        await win.waitFor("#dest-list .dest-x");
        await win.click('#dest-list [data-x="0"]');
        await win.waitFor("document.querySelectorAll('#dest-list .dest-row').length > 2");
        await win.click('#dest-list [data-x="1"]');
        await win.waitFor("#dest-list .dest-err");
        await win.click('#dest-list input[name=dest-pick][value="2"]');
        await win.waitFor("#dest-list .dest-row.on");
      },
      assert: both(hasKey("#dest-list .dest-err", "inbox.dest.failedSub"), hasKey("#dest-sel", "inbox.dest.dest"),
        holds(`document.querySelector('#dest-list [data-x="0"]').getAttribute('aria-expanded') === 'true'`, "the open root does not say it is expanded"),
        holds(`!document.querySelector('.dialog [data-a=pick]').disabled`, "Move here waits with a folder chosen")), leave: closeAll },

    /* INB-06 the menu of a file that matches nothing */
    { id: "INB-06a", kind: "menu", profile: "typical", layers: [...DLG_S, "focus"], covers: ["ibOtherMenu"],
      async enter(win) { await openInbox(win); await win.click(OTHER_MORE); await win.waitFor(".menu.show"); },
      assert: both(hasKey(".menu", "inbox.moveToMenu"), hasKey(".menu", "inbox.hide")), leave: closeAll },

    /* INB-07 Find on SoundCloud: results, none, error; with and without an account */
    { id: "INB-07a", kind: "dialog", profile: "typical", layers: [...DLG_S, "palettes", "focus"], covers: ["ibFind#dialog"],
      async enter(win) { await openFind(win, found(4)); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), holds(`document.querySelectorAll('#flist .opt').length === 3`), hasKey("#flist .opt", "tags.find.inPlaylist", { num: 4 }), hasKey(".dialog .dlg-foot", "inbox.find.later")),
      leave: closeAll },
    { id: "INB-07b", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["ibFind#dialog"],
      async enter(win) { await openFind(win, () => ({ json: { candidates: [] } })); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), hasKey("#flist .empty", "common.noResults")), leave: closeAll },
    { id: "INB-07c", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["ibFind#dialog"],
      async enter(win) { await openFind(win, () => ({ status: 500, json: { error: "sc_offline", vars: { error: "getaddrinfo ENOTFOUND api-v2.soundcloud.com" } } })); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), hasKey("#flist .empty", "tags.find.failed"), hasKey("#flist .empty", "err.sc_offline", { error: ANY })), leave: closeAll },
    { id: "INB-07d", kind: "dialog", profile: "typical", boot: "sc", layers: [...DLG_S], covers: ["ibFind#dialog"],
      async enter(win) { await openFind(win, found(4)); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), holds(`!!document.getElementById('ib-add') && document.getElementById('ib-add').checked`, "no ticked box to add the track"), hasKey(".dialog .dlg-foot", "inbox.find.alsoAdd")),
      leave: closeAll },
    { id: "INB-07e", kind: "dialog", profile: "typical", boot: "scOut", layers: [...DLG], covers: ["ibFind#dialog"],
      async enter(win) { await openFind(win, found(4)); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), hasKey(".dialog .dlg-foot", "inbox.find.laterSignIn")), leave: closeAll },
    { id: "INB-07f", kind: "toast", profile: "typical", layers: [...DLG], covers: ["ibFind#matched"],
      async enter(win) { await findAndPick(win, { k: 1, inPlaylist: 4 }); },
      assert: toastIs("inbox.find.matched", { num: 4 }), leave: leaveToast },
    { id: "INB-07g", kind: "toast", profile: "typical", boot: "sc", layers: [...DLG_S], covers: ["ibFind#added"],
      async enter(win) { await findAndPick(win, { k: 0 }); },
      assert: toastIs("inbox.find.added", { what: ANY }), leave: leaveToast },
    { id: "INB-07h", kind: "toast", profile: "typical", boot: "sc", layers: [...DLG_S], covers: ["ibFind#addFailed"],
      async enter(win) { await findAndPick(win, { k: 0, add: () => ({ status: 500, json: { error: "sc_signed_out" } }) }); },
      assert: toastIs("inbox.find.addFailed", { what: ANY, msg: ANY }, { err: true }), leave: leaveToast },
    { id: "INB-07i", kind: "toast", profile: "typical", layers: [...DLG_S], covers: ["ibFind#movedAs"],
      async enter(win) { await findAndPick(win, { k: 0 }); },
      assert: toastIs("inbox.find.movedAs", { what: ANY }), leave: leaveToast },

    { id: "INB-07j", kind: "dialog", profile: "typical", layers: [...DLG_S], covers: [],
      async enter(win) { await openFind(win, foundHave); },
      assert: both(hasKey(".dialog h3", "inbox.find.title"), hasKey("#flist .opt .ib-have", "inbox.have", { file: ANY })), leave: closeAll },

    /* INB-08 moving many: the question, and the report above the list */
    { id: "INB-08a", kind: "dialog", profile: "typical", layers: [...DLG_S], covers: ["inboxMoveAll"],
      async enter(win) { await openMoveAll(win, L.matchKinds); },
      // exact and close ones: the folder, both kinds, why each close one is, and Cancel has the focus
      assert: both(hasKey(".dialog h3", "inbox.moveAll.title", { dir: ANY }), hasKey(".dialog .dlg-body", "inbox.moveAll.name"),
        hasKey(".dialog .dlg-body", "inbox.moveAll.longer", { n: 14 }),
        holds(`!!document.querySelector('.dialog [data-a="all"]') && !!document.querySelector('.dialog [data-a="exact"]')`, "not both choices"),
        holds(`document.activeElement.matches('.dialog [data-close]')`, "Cancel does not have the focus")),
      leave: closeAll },
    { id: "INB-08b", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["inboxMoveAll"],
      async enter(win) { await openMoveAll(win); },
      // exact ones only, one of them replaces a file: it is named, and there is one choice
      assert: both(hasKey(".dialog .dlg-body", "inbox.moveAll.replaces", { file: ANY }),
        holds(`!!document.querySelector('.dialog [data-a="exact"]') && !document.querySelector('.dialog [data-a="all"]')`, "a second choice with exact ones only")),
      leave: closeAll },
    { id: "INB-08c", kind: "page", profile: "typical", layers: [...PAGE_S], covers: [],
      async enter(win) {
        await moveAll(win, (data, rows) => () => ({ json: { ...data, inbox_report: { done: rows.length, replaced: rows.filter((r) => r.up).length,
          moved: rows.map((r) => r.name), errors: [], error_items: [], aiff_kept: [], undo: REF, run: "moved-many" } } }));
      },
      assert: both(hasKey(REP, "inbox.moveAll.rep", { n: ANY }), hasKey(REP, "inbox.moveAll.repReplaced", { n: ANY }),
        holds(`!!document.querySelector('${REP} [data-a="undo"]') && !!document.querySelector('${REP} [data-a="backups"]')`, "no Undo or Restore originals")),
      leave: clearReport },
    { id: "INB-08d", kind: "page", profile: "typical", layers: [...PAGE], covers: [],
      async enter(win) {
        await moveAll(win, (data, rows) => () => ({ json: { ...data, inbox_report: { done: rows.length - 1, replaced: 0, moved: [], aiff_kept: [], undo: REF, run: "moved-many",
          errors: [], error_items: [{ name: rows[0].name, file: rows[0].name, zip: null, code: "name_taken", vars: { name: rows[0].name }, text: `${rows[0].name}: a file of that name is there`, named: true }] } } }));
        await win.click(`${REP} [data-a="details"]`);
        await win.idle();
      },
      assert: both(hasKey(REP, "inbox.moveAll.repFailed", { n: 1 }), holds(`document.querySelectorAll('${REP} .pp-rep-list li').length === 1`, "the failure is not listed"),
        hasKey(".ib-fail .btn", "inbox.pickOther")),
      async leave(win) { await win.js(`IB_FAIL.clear(); return true;`); return clearReport(win); } },
    { id: "INB-08e", kind: "page", profile: "typical", layers: [...PAGE], covers: [],
      async enter(win) { await moveAll(win, () => () => ({ status: 500, json: { error: "no_collection_folder" } })); },
      assert: hasKey(REP, "common.error", { msg: ANY }), leave: clearReport },
    { id: "INB-12f", kind: "dialog", profile: "typical", layers: [...DLG_S], covers: ["inboxMoveAll"],
      async enter(win) { await openMoveAll(win, L.closeOnly); },
      // close ones only: the header button is plain, and "Move all" is the one choice
      assert: both(hasKey("#ib-moveall", "inbox.moveAll.check", { n: ANY }), holds(`!document.querySelector('#ib-moveall.btn-primary')`, "the header button is filled"),
        hasKey(".dialog .dlg-foot .btn-primary", "inbox.moveAll.all", { n: ANY }), holds(`!document.querySelector('.dialog [data-a="exact"]')`)),
      leave: closeAll },

    /* INB-09 a zip that cannot be read */
    { id: "INB-09a", kind: "page", profile: "broken", layers: [...PAGE, "plain-titlebar"], covers: ["page:inbox"],
      async enter(win) { await openInbox(win); },
      assert: both(holds(`PAGE === 'inbox' && INBOX.zip_error_items.length > 0`), hasKey("#ph-title .sub", "inbox.sub.zipErrors", { n: 1 })), leave: closeAll },

    /* the toasts and the button of a single move, a hidden file, and what auto-move did */
    { id: "INB-10a", kind: "toast", profile: "typical", layers: [...DLG_S], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        const data = await win.js(`return DATA`);
        win.route("POST /api/inbox-move", (req) => ({ json: { ...data, move_report: { key: req.body.file, undo: REF,
          aiff_kept: [{ name: req.body.file, code: "aiff_float", vars: { bits: 32 }, text: "kept as WAV" }] } } }));
        await win.click(`${ROW}:has(.ib-up) .ib-act`);
        await win.waitFor(TOAST);
      },
      assert: both(toastIs("inbox.upgraded", { name: ANY }), hasKey(TOAST, "inbox.aiffKept", { n: 1 })), leave: leaveToast },
    { id: "INB-10b", kind: "toast", profile: "typical", layers: [...DLG_S], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        const data = await win.js(`return DATA`);
        win.route("POST /api/inbox-move", () => ({ json: { ...data, move_report: { key: "moved.wav", undo: REF } } }));
        await win.click(OTHER_MOVE);
        await win.waitFor(TOAST);
      },
      assert: toastIs("inbox.movedOther", { name: ANY }), leave: leaveToast },
    { id: "INB-10c", kind: "toast", profile: "typical", layers: [...DLG_S], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        win.route("POST /api/inbox/hide", () => ({ json: { key: "hidden", hidden: true } }));
        await win.click(OTHER_MORE);
        await win.waitFor(".menu.show");
        await win.click(".menu .menu-item:last-child");
        await win.waitFor(TOAST);
      },
      assert: both(toastIs("inbox.hiddenDone", { name: ANY }), hasKey("#page-body .ib-hid-head", "inbox.hiddenHead")), leave: leaveToast },
    { id: "INB-10d", kind: "toast", profile: "typical", layers: [...DLG], covers: ["page:inbox"],
      async enter(win) { await openInbox(win, L.autoMoved); await win.waitFor(TOAST); },
      assert: toastIs("inbox.autoMovedMore", { names: ANY, n: 1 }), leave: leaveToast },
    ...[["INB-10e", ":not(:has(.ib-up))", "common.moving"], ["INB-10f", ":has(.ib-up)", "inbox.upgrading"]].map(([id, which, key]) => (
      { id, kind: "page", profile: "typical", layers: [...PAGE], covers: ["page:inbox"],
        async enter(win) {
          await openInbox(win);
          win._inbHold = win.hold("POST /api/inbox-move");
          await win.click(`${MATCHED}${which} .ib-act`);
          await win._inbHold.waitFor(1);
        },
        assert: hasKey(`${MATCHED} .ib-act[disabled]`, key),
        async leave(win) {
          const data = await win.js(`return DATA`);
          await win._inbHold.releaseAll({ json: { ...data, move_report: { key: "moved.wav", undo: REF } } });
          return leaveToast(win);
        } })),
    // ---- the whole collection: the new downloads under their own heading, no search for a track
    { id: "INB-11a", kind: "page", profile: "typical", layers: [...PAGE], boot: "sc", covers: [],
      async enter(win) { await win.js(`${WHOLE_COLLECTION} return true;`); await openInbox(win, NO_MATCHES); },
      async assert(win) {
        return (await win.js(`const h = document.querySelector('#page-body .section');
          return !!h && h.textContent.includes(t('inbox.allTitle')) && document.querySelectorAll('#page-body .ib-other').length > 0
            && !document.querySelector('#page-body .ib-acts .btn-accent') && !document.getElementById('ib-moveall')`)) || "the list still matches against a playlist";
      },
      async leave(win) { await closeAll(win); await win.js(`INBOX = null; ${OWN_VIEW}`); await win.js(`go('missing'); return true;`); await win.idle(); } },
    /* INB-12 the rows: two files for a track and a spare, a matched file's menu, picked rows, a move that failed,
       the question before a file you have is replaced */
    { id: "INB-12a", kind: "page", profile: "typical", layers: [...PAGE_S], covers: ["page:inbox", "ibRow"],
      async enter(win) { await openInbox(win, L.rivalsAndSpare); },
      assert: both(onPage("inbox"), hasKey(`${MATCHED} .tag`, "inbox.rivals", { n: 2 }), hasKey(`${MATCHED} .tag`, "inbox.spare"),
        hasKey("#ph-title .sub", "inbox.sub.change")),
      leave: closeAll },
    { id: "INB-12b", kind: "menu", profile: "typical", layers: [...DLG_S, "focus"], covers: ["ibRowMenu"],
      async enter(win) { await openInbox(win); await win.click(MATCHED_MORE); await win.waitFor(".menu.show"); },
      assert: both(hasKey(".menu", "inbox.moveToMenu"), hasKey(".menu", "inbox.notThis"), hasKey(".menu", "inbox.hide")), leave: closeAll },
    { id: "INB-12c", kind: "page", profile: "typical", layers: [...PAGE_S], covers: ["page:inbox", "ibOtherRow"],
      async enter(win) {
        await openInbox(win);
        await win.click(OTHER_PICK);
        await win.waitFor(".sel-bar");
      },
      assert: both(onPage("inbox"), hasKey(".sel-bar b", "common.sel.files", { n: 1 }), hasKey(".sel-bar #ib-movepick", "inbox.bar.move", { dir: ANY }), hasKey(".sel-bar", "inbox.bar.other")),
      async leave(win) { await win.js(`IB_PICK.clear(); return true;`); return closeAll(win); } },
    { id: "INB-12d", kind: "page", profile: "typical", layers: [...PAGE_S], covers: ["page:inbox"],
      async enter(win) {
        await openInbox(win);
        win.route("POST /api/inbox-move", () => ({ status: 500, json: { error: "move_denied", vars: { dir: "~/Music/Trance" } } }));
        await win.click(`${MATCHED} .ib-act`);
        await win.waitFor(".ib-fail");
        await win.idle();
      },
      assert: both(onPage("inbox"), hasKey(".ib-fail[role=alert]", "err.move_denied", { dir: ANY }), hasKey(".ib-fail .btn", "inbox.pickOther")),
      async leave(win) { await win.js(`IB_FAIL.clear(); return true;`); return closeAll(win); } },
    { id: "INB-12e", kind: "dialog", profile: "typical", layers: [...DLG_S], covers: ["ibAskReplace"],
      async enter(win) {
        await openFind(win, foundHave);
        await win.click('#flist .opt[data-k="1"]');
        await win.tick(2000);   // the Find dialog closes before the question opens
        await win.waitFor("!!document.querySelector('.dialog .optlist .fn')");
      },
      // Cancel has the focus: Enter moves nothing
      assert: both(hasKey(".dialog h3", "inbox.askReplace.title"), holds(`document.querySelectorAll('.dialog .optlist .fn').length === 2`, "both files are not named"),
        holds(`!!document.activeElement && document.activeElement.matches('.dialog [data-close]')`, "Cancel does not have the focus")),
      leave: closeAll },
    { id: "INB-12g", kind: "menu", profile: "typical", layers: [...DLG], covers: ["ibSpareMenu"],
      async enter(win) { await openInbox(win, L.rivalsAndSpare); await win.click("#ib-matched .tr.ib-row:last-child .btn-icon"); await win.waitFor(".menu.show"); },
      assert: hasKey(".menu", "inbox.useThis"), leave: closeAll },
    { id: "INB-12h", kind: "dialog", profile: "typical", layers: [...DLG], covers: ["ibMovePickedTo"],
      async enter(win) {
        await openInbox(win);
        await win.click(OTHER_PICK);
        await win.waitFor(".sel-bar");
        await win.click(".sel-bar .btn-ghost:not([data-pick-clear])");
        await win.waitFor("#dest-list .dest-row");
      },
      assert: both(hasKey(".dialog h3", "inbox.dest.title"), holds(`IB_PICK.size === 1`, "the pick is gone while the folder is chosen")),
      async leave(win) { await closeAll(win); await win.js(`IB_PICK.clear(); return true;`); return closeAll(win); } },
  ],
  missing: [],
};
