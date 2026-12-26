/* Collection (group col): the page, its filters, the menus and popovers of a row, the Find dialog and
 * the delete dialog with their toasts.
 *
 * The collection's view is read through POST /api/collection/view (a real route of the run's server).
 * States that need a shape the profiles do not have (copies of one recording, a file in several
 * playlists, no folders, a file already found) change that answer with a `transform`, so the page
 * loads it the way it loads the real one. Deleting and "found" never reach the server: a state route
 * answers the call with the current view (from the server's read-only /api/rescan) and a report, and
 * the transform leaves the deleted files out of the next read. Everything a state sets is undone in
 * `leave`. */
"use strict";
const { closeAll, clickJs, onPage, shows, both, until, settled } = require("../scenario-lib");

/** the run of the worker this file runs in (setupRun): its api() reads the view for the state routes */
let RUN = null;
/** Windows of one worker run states at the same time, so nothing a state changes lives in this module:
 *  what a state "deletes" or "finds" is a closure made in its `enter` (win.route), and a hold is read
 *  back with win.held. */

/** prepared SoundCloud results for the Find dialog, instead of a live search */
const CANDIDATES = [
  { id: 900201, url: "https://soundcloud.com/unknown/live-jam-03", title: "Live Jam 03 (Studio Session)", user: "Unknown Artist", dur: 492, score: 0.91, name: 0.76, dur_diff: 0, in_playlist: null },
  { id: 900202, url: "https://soundcloud.com/live-jams/jam-3", title: "Jam 3", user: "Live Jams", dur: 455, score: 0.62, name: 0.55, dur_diff: -37, in_playlist: null },
  { id: 900203, url: "https://soundcloud.com/radio-u/live-jam", title: "Live Jam (Radio Mix)", user: "Radio U", dur: 221, score: 0.51, name: 0.51, dur_diff: -271, in_playlist: null },
];
/** the same results, the best one already a track of the playlist */
const CANDIDATES_IN_PLAYLIST = CANDIDATES.map((c, i) => (i === 0 ? { ...c, in_playlist: 3 } : c));

const baseName = (n) => String(n).split(/[\\/]/).pop();

// ---------------------------------------------------------------- the view, reshaped

const isUsed = (f) => (f.in || []).length > 0;

/** copies of one recording: a file a playlist uses with an unmatched copy of it, then unmatched pairs.
 *  Groups are made on the whole list, so a file deleted later leaves its group and the rest stays. */
function dupGroups(files) {
  const used = files.filter(isUsed), spare = files.filter((f) => !isUsed(f));
  const pairs = Math.min(used.length, spare.length, 4);
  const groups = [];
  for (let k = 0; k < pairs; k++) groups.push([used[k], spare[k]]);
  const rest = spare.slice(pairs);
  for (let k = 0; k + 1 < rest.length && groups.length < 6; k += 2) groups.push([rest[k], rest[k + 1]]);
  return groups;
}

/** a transform of the collection view; `o` is read at every call: { dups, triple, pending, multi, twins, noFolders, looks } */
const collectionView = (o = {}, ctx = {}) => ({
  transform(_req, res) {
    const j = res && res.json;
    if (!j || j.error || !Array.isArray(j.files)) return res;
    const out = JSON.parse(JSON.stringify(j));
    if (o.noFolders) return { ...res, json: { ...out, roots: [], files: [], total: 0, unmatched: 0, untagged: 0, incompatible: 0, dups: 0, dups_pending: 0, cloud_only: 0 } };
    let groups = o.dups ? dupGroups(out.files) : [];
    // one recording three times: the copy a playlist uses and two that none does
    if (o.triple) {
      const used = out.files.find(isUsed), spare = out.files.filter((f) => !isUsed(f));
      groups = [[used, ...spare.slice(0, 2)]];
    }
    // what a state "found" or "deleted"
    const DELETED = ctx.deleted || new Set(), FOUND = ctx.found || new Map();
    for (const f of out.files) { const c = FOUND.get(f.name); if (c) f.found = { id: c.id, url: c.url, title: c.title, user: c.user, dur: "8:12" }; }
    // a file in two or three playlists
    if (o.multi) out.files.filter(isUsed).slice(0, 4).forEach((f, k) => {
      f.in.push({ lib: "lib2", name: "Peak Hour Warm-Ups", track: [f.artist, f.title].filter(Boolean).join(" - "), id: 990000 + k, pinned: false });
      if (k % 2 === 0) f.in.push({ lib: "lib3", name: "Sunday Selects", track: [f.artist, f.title].filter(Boolean).join(" - "), id: 991000 + k, pinned: false });
    });
    // one file matched to the same long track in two playlists whose names differ in their last word only
    if (o.twins) {
      const f = out.files.find(isUsed);
      if (f) f.in.push(...["A", "B"].map((x, k) => ({ lib: "lib-tw" + k, name: "Warm-Up Selection: Deep and Melodic Afterhours Vol. 2, Part " + x, id: 992000 + k, pinned: false,
        track: "Aurelia_Kane_Featuring_Velour_Static - SirensOverLisbonClubEditExtendedVersionRemasteredFinalFinalVersionTwoPointOh (Original Mix)" })));
    }
    // what Find all left: the first open file has a sure match waiting to be added, the rest take pick, playlist and none
    // in turn (one of the picks with a very long best name)
    if (o.looks) {
      // the profile has one or two files in no playlist: a few of the others are taken out of theirs
      let take = Math.max(0, 6 - out.files.filter((f) => f.unmatched && !f.found && !f.no_sc).length);
      for (const f of out.files) if (take > 0 && (f.in || []).length) { f.in = []; f.unmatched = true; f.dup = undefined; take--; }
      const open = out.files.filter((f) => f.unmatched && !f.found && !f.no_sc && !DELETED.has(f.name));
      open.forEach((f, k) => {
        const name = [f.artist || "Unknown Artist", f.title].join(" - ");
        if (k === 0) { f.found = { id: 900301, url: "https://soundcloud.com/unknown/found", title: f.title, user: f.artist || "Unknown Artist", dur: "8:12" }; return; }
        const kind = ["pick", "playlist", "none"][(k - 1) % 3];
        f.look = kind === "none" ? { kind, n: 0, best: "" }
          : { kind, n: kind === "pick" ? 1 + (k % 4) : 1, best: k === 4 ? "Aurelia Kane Featuring Velour Static - Sirens Over Lisbon Club Edit Extended Version Remastered" : name };
      });
    }
    out.files = out.files.filter((f) => !DELETED.has(f.name));
    let live = 0;
    groups.forEach((g, gi) => {
      const rest = g.filter((f) => !DELETED.has(f.name));
      if (rest.length < 2) return;
      live++;
      const keep = rest.find(isUsed) || rest[0];
      for (const f of rest) f.dup = { group: gi + 1, n: rest.length, keep: f === keep, others: rest.filter((x) => x !== f).map((x) => x.disp) };
    });
    out.dups = live;
    if (o.pending) out.dups_pending = o.pending;
    out.total = out.files.length;
    out.unmatched = out.files.filter((f) => f.unmatched).length;
    out.untagged = out.files.filter((f) => f.tagged === false).length;
    return { ...res, json: out };
  },
});

// ---------------------------------------------------------------- helpers

/** go to the page afresh and wait until the collection is read (and, unless `empty`, has rows) */
async function collection(win, { empty = false } = {}) {
  await win.js(`COLL = null; if (PAGE === 'collection') go('all'); go('collection'); return true;`);
  await until(win, "COLL && !COLL_BUSY");
  if (!empty) await until(win, "document.querySelectorAll('#page-body .tr').length > 0");
  await win.idle();
}

/** leave the page and the data as they were found: no overlay, no filter, no search, no edit, no toast */
async function reset(win) {
  await closeAll(win);
  await win.js(`CO_SHOW.set([]); CO_SORT.set(''); CO_PICK.clear(); CO_REP.close(); CO_FIND_REP.close(); CIN = ''; Q = ''; EDIT_ID = null; const q = document.getElementById('q'); if (q) q.value = '';
    clearTimeout(COLL_DUPS_T); go('all'); COLL = null; return true;`);
  await win.tick(8000);
}

/** the first visible element of an opener call on row `i`: the button whose onclick reads `<fn>(this, <i>)` */
const anchorJs = (fn, i) => `[...document.querySelectorAll('[onclick*="${fn}(this, "]')].filter(e => e.getClientRects().length)
    .find(e => e.getAttribute('onclick').includes('${fn}(this, ' + ${i} + ')'))`;

/** open `fn(anchor, i)` for the first file where `pred` (an expression over `f`) holds, with its row scrolled in */
const openOn = (fn, pred) => async (win) => {
  await collection(win);
  await win.js(`const i = COLL.files.findIndex(f => ${pred}); if (i < 0) throw new Error('no file where ${pred.replace(/'/g, "\\'")}');
    const a = ${anchorJs(fn, "i")}; if (!a) throw new Error('no ${fn} button for file ' + i);
    a.scrollIntoView({ block: 'center' }); ${fn}(a, i); return true;`);
};

/** assert: the last visible element matching `sel` holds the page's own text of `expr` (so it holds in both languages) */
const showsText = (sel, expr) => async (win) => {
  // the attribution render wraps every text of t() in marks of no width: both sides are cleaned of them
  const r = await win.js(`const norm = (s) => String(s).replace(/[\\u2060-\\u2064]/g, '').replace(/\\s+/g, ' ').trim();
    const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length).pop();
    if (!e) return ${JSON.stringify(sel + " is not on screen")}; const want = norm(${expr});
    return norm(e.textContent).includes(want) ? true : ${JSON.stringify(sel + " does not hold ")} + JSON.stringify(want) + ' (it has ' + JSON.stringify(norm(e.textContent).slice(0, 160)) + ')';`);
  return r;
};
/** assert: the state's own value in the page */
const pageIs = (expr, what) => async (win) => (await win.js(`return !!(${expr})`)) || what;
/** assert: a facts line shows only rows of the list (rows exist) */
const rows = async (win) => (await win.js(`return document.querySelectorAll('#page-body .tr').length > 0`)) || "no rows listed";

/** the page layers: a page with files */
const PAGE_LAYERS = ["core", "min", "stress", "stress-min", "large"];
/** a dialog, menu, popover or toast over files */
const OVER_LAYERS = ["core", "min", "stress", "stress-min"];

/** click the dialog's confirm button and wait for the report above the list */
async function confirmDelete(win) {
  await win.waitFor(".dialog [data-a=go]");
  await win.click(".dialog [data-a=go]");
  await until(win, "CO_REP.state && !CO_REP.state.busy && document.querySelector('#fk-rep-collection .note')");
  await win.tick(500);   // the dialog's own closing timer
}
const delAsk = "const f = COLL.files.find(f => f.unmatched && !f.dup); if (!f) throw new Error('no unmatched file'); coDelete([f]); return true;";
const REP = "#fk-rep-collection";

// ---------------------------------------------------------------- the delete routes

/** the delete the app would make, answered without touching a file: the current view and a report;
 *  the names go into `deleted`, which the state's read of the collection leaves out */
const deleteDone = (deleted) => async (req) => {
  const names = (req.body && req.body.files) || [];
  for (const n of names) deleted.add(n);
  const v = await RUN.api("/api/rescan");
  v.delete_report = { done: names.length, run: "del-shot", undo: [{ key: "f:" + names[0], at: 1 }], errors: [], error_items: [] };
  return { json: v };
};
/** a delete that fails for its file: the file is gone from the folder already */
const deleteFails = async (req) => {
  const names = (req.body && req.body.files) || [];
  const v = await RUN.api("/api/rescan");
  const name = baseName(names[0] || "");
  v.delete_report = { done: 0, undo: [], errors: [name + ": no longer in the collection"],
    error_items: [{ name, code: "delete_gone", vars: { name }, text: name + ": no longer in the collection" }] };
  return { json: v };
};
/** a delete of several files where the first goes and the others fail */
const deletePartly = async (req) => {
  const names = (req.body && req.body.files) || [];
  const v = await RUN.api("/api/rescan");
  const bad = names.slice(1).map((n) => baseName(n));
  v.delete_report = { done: 1, run: "del-shot", undo: [{ key: "f:" + names[0], at: 1 }], errors: bad.map((n) => n + ": no longer in the collection"),
    error_items: bad.map((name) => ({ name, code: "delete_gone", vars: { name }, text: name + ": no longer in the collection" })) };
  return { json: v };
};
/** the match the user picked, answered with the current view; `found` is what the state's read shows next */
const foundOk = (found) => async (req) => {
  const c = req.body && req.body.track;
  if (c && req.body.file) found.set(req.body.file, c);
  return { json: await RUN.api("/api/rescan") };
};

/** Find all's answer: the current view and its report */
const findAllDone = async () => {
  const v = await RUN.api("/api/rescan");
  v.find_report = { found: 1, in_playlist: 2, unsure: 3, none: 2, left: 0, errors: [], error_items: [] };
  return { json: v };
};

/** the Find dialog's own search, answered with prepared results */
const findWith = (candidates, more = {}) => (req) => ({ json: { q: req.body && req.body.q, candidates, ...more } });

const UNMATCHED = "f.unmatched && !f.found && !f.no_sc";
const IN_ACTIVE_UNTAGGED = "f.tagged === false && (f.in || []).some(u => u.lib === DATA.active)";
const openFind = `openFind(COLL.files.findIndex(f => ${UNMATCHED})); return true;`;
/** Find opened and its first search answered (the list shows results or says why not), in real time */
async function found(win) {
  await win.js(openFind);
  await win.waitFor(".dialog .optlist .opt, .dialog .optlist .empty");
  await win.idle();
}

module.exports = {
  contract: 1,
  group: { id: "col", title: "Collection" },
  setupDocument: settled,
  async setupRun(run) { RUN = run; },
  states: [
    // ---- COL-01: scanning, error, no folders, empty
    { id: "COL-01a", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      async enter(win) {
        const hold = win.hold("POST /api/collection/view");
        await win.js(`COLL = null; if (PAGE === 'collection') go('all'); go('collection'); return true;`);
        await hold.waitFor(1);
      },
      assert: both(onPage("collection"), pageIs("!COLL && document.querySelector('#page-body .empty .spin')", "the scanning note is not shown"),
        showsText("#page-body .empty", "t('coll.sub.scanning').replace('…', '')")),
      async leave(win) {
        win.held("POST /api/collection/view").releaseAll();
        await win.waitFor("COLL && !COLL_BUSY", 60000);   // real time: the released request is answered by the server
        await win.idle();
        await reset(win);
      } },
    { id: "COL-01b", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar"], covers: [],
      routes: { "POST /api/collection/view": () => ({ json: { error: "folder_not_found", vars: { dir: "/Users/you/Music/Trance" } } }) },
      async enter(win) { await collection(win, { empty: true }); },
      assert: both(onPage("collection"), pageIs("COLL && COLL.error", "the collection did not fail"), showsText("#page-body .empty", "t('coll.failedTitle')"),
        shows("#page-body .empty .btn")),
      leave: reset },
    { id: "COL-01c", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      routes: { "POST /api/collection/view": collectionView({ noFolders: true }) },
      async enter(win) { await collection(win, { empty: true }); },
      assert: both(onPage("collection"), pageIs("COLL && !COLL.error && !COLL.roots.length", "the collection has folders"), showsText("#page-body .empty", "t('coll.noRootsTitle')")),
      leave: reset },
    { id: "COL-01d", kind: "page", profile: "empty", layers: ["core", "min", "large", "plain-titlebar"], covers: [],
      async enter(win) { await collection(win, { empty: true }); },
      assert: both(onPage("collection"), pageIs("COLL && !COLL.error && COLL.roots.length && !COLL.files.length", "the collection is not an empty folder"),
        showsText("#page-body .empty", "t('coll.emptyTitle')")),
      leave: reset },

    // ---- COL-02: the list and its state rail
    { id: "COL-02a", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes", "focus", "plain-titlebar"], covers: ["page:collection"],
      async enter(win) { await collection(win); },
      assert: both(onPage("collection"), shows("#page-body .tr"), pageIs("!CO_SHOW.on() && CO_SORT.col === 'added' && document.querySelector('#show-collection')", "the list is not all files, newest first")), leave: reset },
    { id: "COL-02b", kind: "page", profile: "typical", layers: PAGE_LAYERS, covers: [],
      async enter(win) { await collection(win); await win.js(`CO_SHOW.set(['unmatched']); renderTop(); return true;`); },
      assert: both(onPage("collection"), rows, pageIs("CO_SHOW.has('unmatched') && !!document.querySelector('#show-collection.on')", "Show is not on unmatched"),
        pageIs("[...document.querySelectorAll('#page-body .tr')].length === COLL.files.filter(f => f.unmatched).length", "the list is not the unmatched files")), leave: reset },
    { id: "COL-02c", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes"], covers: [],
      async enter(win) { await collection(win); await win.js(`CO_SHOW.set(['tags']); renderTop(); return true;`); },
      assert: both(onPage("collection"), rows, pageIs("CO_SHOW.has('tags') && !!document.querySelector('#show-collection.on')", "Show is not on tags"),
        pageIs("[...document.querySelectorAll('#page-body .tr')].length === COLL.files.filter(coTags).length", "the list is not the files whose tags or names need work")), leave: reset },
    { id: "COL-02d", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes", "plain-titlebar"], covers: [],
      routes: { "POST /api/collection/view": collectionView({ dups: true }) },
      async enter(win) { await collection(win); await win.js(`CO_SHOW.set(['dups']); renderTop(); return true;`); },
      assert: both(onPage("collection"), rows, pageIs("CO_SHOW.has('dups') && !!document.querySelector('#show-collection.on')", "Show is not on dups"), showsText("#ph-actions .btn-danger", "t('coll.del.spares')"),
        pageIs("document.querySelector('#page-body .tr .itag, #page-body .tr .tag') && COLL.files.some(f => f.dup && !f.dup.keep)", "no copies are listed")), leave: reset },
    { id: "COL-02e", kind: "page", profile: "typical", layers: PAGE_LAYERS, covers: [],
      routes: { "POST /api/collection/view": collectionView({ pending: 4 }) },
      async enter(win) { await collection(win); },
      assert: both(onPage("collection"), rows, showsText("#ph-title .sub", "tn('coll.sub.dupsPending', 4).replace(/<[^>]+>/g, '')")), leave: reset },

    // what Find all left on the rows: a found track to add, choose, confirm, search again (and "Not on SoundCloud?");
    // To decide lists the first three, No playlist all of them
    { id: "COL-02f", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes"], covers: [],
      routes: { "POST /api/collection/view": collectionView({ looks: true }) },
      async enter(win) { await collection(win); await win.js(`CO_SHOW.set(['decide']); renderTop(); return true;`); },
      assert: both(onPage("collection"), rows, pageIs("CO_SHOW.has('decide') && !!document.querySelector('#show-collection.on')", "Show is not on decide"),
        pageIs("[...document.querySelectorAll('#page-body .tr')].length === COLL.files.filter(coDecide).length", "the list is not the files to decide"),
        pageIs("COLL.files.some(f => f.look && f.look.kind === 'pick') && COLL.files.some(f => f.look && f.look.kind === 'playlist')", "no pick and no playlist look"),
        shows("#page-body .co-pls .btn"), pageIs("!document.querySelector('#page-body .tr .btn-accent')", "a row has an accent button"), pageIs("(document.querySelector('#btn-findall.btn-primary .badge') || {}).textContent === I18N.num(coFindCount()) && coFindCount() > 0", "Find all is not the main button, or its badge is not the number of files it looks up")), leave: reset },
    { id: "COL-02g", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes", "focus"], covers: [],
      routes: { "POST /api/collection/view": collectionView({ looks: true }) },
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['unmatched']); renderTop(); const b = document.querySelector('#page-body .co-link'); if (b) b.scrollIntoView({ block: 'center' }); return true;`);
      },
      assert: both(onPage("collection"), rows, pageIs("CO_SHOW.has('unmatched') && !!document.querySelector('#show-collection.on')", "Show is not on unmatched"),
        pageIs(`(() => { const say = s => String(s).replace(/[\\u2060-\\u2064]/g, ''), has = (sel, want) => [...document.querySelectorAll(sel)].some(e => say(e.textContent).includes(say(want)));
          return has('#page-body .co-pls .btn', t('extras.look.again')) && has('#page-body .co-pls .co-link', t('extras.look.notOnSc'))
            && has('#page-body .co-pls .btn', t('extras.look.confirm')) && has('#page-body .co-pls .btn', t('extras.look.pick', { n: '' }).replace(')', '')); })()`,
          "the rows do not offer Choose, Confirm and Search again with Not on SoundCloud?"),
        pageIs("[...document.querySelectorAll('#page-body .tr.ex-row')].every(r => r.getBoundingClientRect().height <= 60.5)", "a row is taller than 60 px")), leave: reset },

    // a long list (3,000 files made in the page from the ones read), scrolled to its middle: only the rows in view
    // and their neighbours are drawn, gaps stand for the rest
    { id: "COL-02h", kind: "page", profile: "typical", layers: ["core", "min", "stress"], covers: [],
      async enter(win) {
        await collection(win);
        await win.js(`const base = COLL.files;
          COLL.files = Array.from({ length: 3000 }, (_, k) => (k < base.length ? base[k] : { ...base[k % base.length], name: base[k % base.length].name + '#' + k }));
          COLL.total = COLL.files.length; render();
          const b = document.getElementById('page-body'); b.scrollTop = (b.scrollHeight - b.clientHeight) / 2; return true;`);
      },
      assert: both(onPage("collection"), rows,
        pageIs("document.querySelectorAll('#page-body .ex-row').length < 150 && document.querySelectorAll('#page-body .ex-gap').length === 2", "the whole list is drawn"),
        pageIs(`(() => { const body = document.getElementById('page-body'), view = body.getBoundingClientRect(); let y = view.top;
          for (const row of body.querySelectorAll('.ex-row')) { const r = row.getBoundingClientRect(); if (r.bottom <= y) continue; if (r.top > y + 1) break; y = r.bottom; }
          return y >= view.bottom - 1; })()`, "the rows drawn do not cover the view")), leave: reset },

    // ---- COL-03: a filter or a search without results
    { id: "COL-03a", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      async enter(win) { await collection(win); await win.js(`Q = 'zzqx no such file'; document.getElementById('q').value = Q; renderTop(); return true;`); },
      assert: both(onPage("collection"), showsText("#page-body .empty", "t('tags.empty.noFiles')"), showsText("#page-body .empty", "t('common.tryOtherSearch')"),
        pageIs("!document.querySelector('#page-body .tr')", "rows are listed")), leave: reset },
    { id: "COL-03b", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      async enter(win) { await collection(win); await win.js(`CO_SHOW.set(['dups']); renderTop(); return true;`); },
      assert: both(onPage("collection"), pageIs("CO_SHOW.has('dups') && !!document.querySelector('#show-collection.on')", "Show is not on dups"), showsText("#page-body .empty", "t('tags.empty.noFiles')"),
        showsText("#page-body .empty", "t('tags.empty.filter')"), pageIs("!document.querySelector('#page-body .tr')", "rows are listed")), leave: reset },

    // ---- COL-04: the "In" filter
    { id: "COL-04a", kind: "popover", profile: "typical", layers: OVER_LAYERS, covers: ["coInOpen"],
      async enter(win) { await collection(win); await win.js(`coInOpen(document.getElementById('co-in')); return true;`); },
      assert: both(shows(".co-inpop .co-opt"), showsText(".co-inpop .co-all", "t('coll.in.allLong')"), shows(".co-inpop .co-find input")), leave: reset },
    { id: "COL-04b", kind: "page", profile: "typical", layers: PAGE_LAYERS, covers: [],
      async enter(win) { await collection(win); await win.js(`CIN = coFolders()[0].id; renderTop(); return true;`); },
      assert: both(onPage("collection"), rows, shows(".co-in.on"), pageIs("CIN && document.querySelectorAll('#page-body .tr').length === COLL.files.filter(f => coIn(f)).length", "the list is not the chosen folder")),
      leave: reset },

    // ---- COL-05: where a file is used
    { id: "COL-05a", kind: "popover", profile: "typical", layers: OVER_LAYERS, covers: ["coPlPop"],
      routes: { "POST /api/collection/view": collectionView({ multi: true }) },
      enter: openOn("coPlPop", "(f.in || []).length > 1"),
      assert: both(shows(".popover .co-pl-item"), showsText(".popover .pop-title", "tn('coll.inN', COLL.files.find(f => (f.in || []).length > 1).in.length)")), leave: reset },

    // ---- COL-06: the tag menu and the row menu
    { id: "COL-06a", kind: "menu", profile: "typical", layers: OVER_LAYERS, covers: ["tagMenuColl"],
      enter: openOn("tagMenuColl", IN_ACTIVE_UNTAGGED),
      assert: both(shows(".menu .menu-item"), showsText(".menu", "t('common.tagOne.now')"), showsText(".menu", "t('common.tagOne.prepare')")), leave: reset },
    { id: "COL-06b", kind: "menu", profile: "typical", layers: [...OVER_LAYERS, "focus"], covers: ["exMenu"],
      enter: openOn("exMenu", "(f.in || []).length > 0 && f.artist"),
      assert: both(shows(".menu .menu-item"), showsText(".menu", "t('tags.menu.edit')"), showsText(".menu", "t('extras.menu.find')"), showsText(".menu", "t('common.history.menu')")), leave: reset },
    { id: "COL-06c", kind: "menu", profile: "typical", layers: OVER_LAYERS, covers: ["exMenu"],
      enter: openOn("exMenu", UNMATCHED),
      assert: both(shows(".menu .menu-item"), showsText(".menu", "t('extras.noSc.mark')"), showsText(".menu", "t('coll.del.menu')"), showsText(".menu", "t('extras.menu.searchSite')")), leave: reset },
    // a file in no playlist that the player can't read: the row menu offers Convert for the player
    { id: "COL-06e", kind: "menu", profile: "typical", layers: OVER_LAYERS, covers: ["exMenu"],
      async enter(win) {
        await collection(win);
        await win.js(`const i = COLL.files.findIndex(f => ${UNMATCHED}); if (i < 0) throw new Error('no file in no playlist');
          COLL.files[i].incompat = '24-bit'; COLL.files[i].can_convert = true; render();
          const a = ${anchorJs("exMenu", "i")}; a.scrollIntoView({ block: 'center' }); exMenu(a, i); return true;`);
      },
      assert: both(shows(".menu .menu-item"), showsText(".menu", "t('common.convertOne.menu')")), leave: reset },
    // the unmatch targets of a file in two playlists that differ in their last word: the second has the focus and
    // shows whole (command, track, playlist) inside the menu, the menu inside the window, its name the full sentence
    { id: "COL-06d", kind: "menu", profile: "typical", layers: [...OVER_LAYERS, "focus"], covers: ["exMenu"],
      routes: { "POST /api/collection/view": collectionView({ twins: true }) },
      async enter(win) {
        await openOn("exMenu", "(f.in || []).some(u => u.lib === 'lib-tw1')")(win);
        // from the keyboard: into the menu, then ↓ until the target in Part B has the focus
        await win.js(`document.querySelector('.menu .menu-item:not(:disabled)').focus(); return true;`);
        for (let k = 0; k < 30; k++) {
          if (await win.js(`return (document.activeElement.getAttribute('aria-label') || '').includes('Part B')`)) return;
          await win.press("ArrowDown");
        }
        throw new Error("no unmatch target in Part B");
      },
      assert: both(showsText(".menu .mi-rich.open", "t('extras.menu.unpin')"), showsText(".menu .mi-rich.open", "'Part B'"),
        pageIs(`(() => { const m = document.querySelector('.menu'), b = m.getBoundingClientRect(), W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
          const it = document.activeElement, r = it.getBoundingClientRect(), v = m.querySelector('.menu-list').getBoundingClientRect();
          const whole = [...it.querySelectorAll('.mi-val')].every(e => e.scrollHeight <= e.clientHeight + 1);
          const name = it.getAttribute('aria-label') || '';
          return b.left >= 7.5 && b.top >= 7.5 && W - b.right >= 7.5 && H - b.bottom >= 7.5 && b.width <= 416.5 && r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5
            && whole && name.includes('Part B') && name.includes('TwoPointOh'); })()`,
          "the focused unmatch target is not whole inside the menu, or the menu leaves the window")),
      leave: reset },

    // ---- COL-07: edit in the row
    { id: "COL-07a", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      async enter(win) {
        await collection(win);
        await win.js(`const i = COLL.files.findIndex(f => (f.in || []).length > 0 && f.artist); if (i < 0) throw new Error('no matched file'); exEdit(i); return true;`);
      },
      assert: both(onPage("collection"), shows("#page-body .tr-edit #e-artist"), shows("#page-body .tr-edit #e-title"), pageIs("EDIT_ID !== null", "no row is being edited")), leave: reset },

    // ---- COL-08: Find
    { id: "COL-08a", kind: "dialog", profile: "typical", layers: [...OVER_LAYERS, "focus"], covers: ["openFind"],
      routes: { "POST /api/find": findWith(CANDIDATES) },
      async enter(win) { await collection(win); await found(win); },
      assert: both(shows(".dialog", "Live Jam 03"), shows(".dialog .optlist .opt")), leave: reset },
    { id: "COL-08b", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["openFind"],
      routes: { "POST /api/find": findWith([]) },
      async enter(win) { await collection(win); await found(win); },
      assert: both(shows(".dialog .optlist .empty"), showsText(".dialog .optlist", "t('common.noResults')")), leave: reset },
    { id: "COL-08c", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["openFind"],
      routes: { "POST /api/find": () => ({ json: { error: "sc_unreachable" } }) },
      async enter(win) { await collection(win); await found(win); },
      assert: both(shows(".dialog .optlist .empty"), showsText(".dialog .optlist", "th('tags.find.failed').replace(/<[^>]+>/g, '')")), leave: reset },
    { id: "COL-08d", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["openFind"],
      routes: { "POST /api/find": findWith(CANDIDATES_IN_PLAYLIST.slice(0, 1), { sc_searched: false }) },
      async enter(win) { await collection(win); await found(win); },
      assert: both(shows(".dialog .optlist .opt"), shows(".dialog .ex-more [data-broad]"), showsText(".dialog .ex-more", "t('extras.find.playlistOnly')")), leave: reset },
    { id: "COL-08e", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["openFind"],
      routes: { "POST /api/find": findWith(CANDIDATES) },
      async enter(win) {
        const hold = win.hold("POST /api/find");
        await collection(win);
        await win.js(openFind);
        await hold.waitFor(1);
      },
      assert: both(shows(".dialog .optlist .ex-wait .spin"), pageIs("document.querySelector('.dialog #fgo').disabled", "the search button is not busy")),
      async leave(win) { win.held("POST /api/find").releaseAll(); await win.idle(); await reset(win); } },
    { id: "COL-08f", kind: "toast", profile: "typical", layers: OVER_LAYERS, covers: ["openFind#matched"],
      routes: { "POST /api/find": findWith(CANDIDATES) },
      async enter(win) {
        const found = new Map();
        win.route("POST /api/found", foundOk(found));
        win.route("POST /api/collection/view", collectionView({}, { found }));
        await collection(win);
        await win.js(openFind);
        await win.waitFor(".dialog .optlist .opt");
        await win.click(".dialog .optlist .opt");
        await until(win, "document.querySelector('#toast.show')");
        await win.tick(500);   // the dialog's own closing timer
      },
      assert: both(shows("#toast.show"), showsText("#toast.show", "t('extras.find.found')"), pageIs("!document.querySelector('.dialog')", "the dialog is still open")), leave: reset },
    { id: "COL-08g", kind: "toast", profile: "typical", layers: OVER_LAYERS, covers: ["openFind#matched"],
      routes: { "POST /api/find": findWith(CANDIDATES_IN_PLAYLIST) },
      async enter(win) {
        win.route("POST /api/found", foundOk(new Map()));
        await collection(win);
        await win.js(openFind);
        await win.waitFor(".dialog .optlist .opt");
        await win.click(".dialog .optlist .opt");
        await until(win, "document.querySelector('#toast.show')");
        await win.tick(500);   // the dialog's own closing timer
      },
      assert: both(shows("#toast.show"), showsText("#toast.show", "t('extras.find.matched', { num: 3 })"), pageIs("!document.querySelector('.dialog')", "the dialog is still open")), leave: reset },

    // the dialog opens with what Find all saw
    { id: "COL-08h", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["openFind"],
      routes: { "POST /api/find": findWith(CANDIDATES, { sc_searched: true, saved: true }) },
      async enter(win) { await collection(win); await found(win); },
      assert: both(shows(".dialog .optlist .opt"), showsText(".dialog .ex-more", "t('extras.find.saved')")), leave: reset },
    // Find all done: the report counts what it found and offers the files to decide
    { id: "COL-08i", kind: "page", profile: "typical", layers: [...PAGE_LAYERS, "palettes"], covers: [],
      routes: { "POST /api/find-all": findAllDone, "POST /api/collection/view": collectionView({ looks: true }) },
      async enter(win) {
        await collection(win);
        await win.click("#btn-findall");
        await until(win, "document.querySelector('#fk-rep-find [data-a=action]')");
      },
      assert: both(showsText("#fk-rep-find [data-a=action]", "t('extras.findAll.show')"), showsText("#fk-rep-find", "tn('extras.findAll.unsure', 3)")), leave: reset },

    // ---- COL-09: delete files
    { id: "COL-09a", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["coDelete"],
      async enter(win) { await collection(win); await win.js(delAsk); },
      assert: both(shows(".dialog .co-del-list .opt"), showsText(".dialog", "tn('coll.del.title', 1)"), shows(".dialog .btn-danger"),
        pageIs("document.querySelectorAll('.dialog .co-del-list .opt').length === 1", "the list does not hold one file")), leave: reset },
    { id: "COL-09b", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["coDelete"],
      routes: { "POST /api/collection/view": collectionView({ dups: true }) },
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['dups']); renderTop(); return true;`);
        await win.click("#ph-actions .btn-danger");
      },
      assert: both(shows(".dialog .co-del-list .opt"), showsText(".dialog", "tn('coll.del.title', coSpares().length)"),
        pageIs("document.activeElement && document.activeElement.matches('.dialog [data-close]')", "Cancel does not have the focus"),
        pageIs("document.querySelectorAll('.dialog .co-del-list .opt').length > 1 && document.querySelector('.dialog .co-del-list .fi')", "the list does not hold the copies with what stays")), leave: reset },
    { id: "COL-09c", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      async enter(win) {
        const deleted = new Set();
        win.route("POST /api/collection/delete", deleteDone(deleted));
        win.route("POST /api/collection/view", collectionView({ dups: true }, { deleted }));
        await collection(win);
        await win.js(`CO_SHOW.set(['dups']); renderTop(); window.coDeleting = coSpares().length; return true;`);
        await win.click("#ph-actions .btn-danger");
        await confirmDelete(win);
      },
      assert: both(shows(REP + " [data-a=undo]"), shows(REP + " [data-a=backups]"), showsText(REP, "t('coll.del.done', { done: I18N.num(window.coDeleting) })"), pageIs("!document.querySelector('.dialog')", "the dialog is still open")),
      leave: reset },
    // every file failed: no count of deleted files and no Undo
    { id: "COL-09d", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      routes: { "POST /api/collection/delete": deleteFails },
      async enter(win) {
        await collection(win);
        await win.js(delAsk);
        await confirmDelete(win);
      },
      assert: both(showsText(REP, "t('coll.del.failed')"), shows(REP + " [data-a=details]"), pageIs("!document.querySelector('#fk-rep-collection [data-a=undo]')", "an Undo for nothing deleted")),
      leave: reset },
    // some deleted, some not: both counts, Undo for the ones deleted, the failures under Details
    { id: "COL-09e", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      routes: { "POST /api/collection/delete": deletePartly, "POST /api/collection/view": collectionView({ dups: true }) },
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['dups']); renderTop(); window.coDeleting = coSpares().length; return true;`);
        await win.click("#ph-actions .btn-danger");
        await confirmDelete(win);
        await win.click(REP + " [data-a=details]");
      },
      assert: both(shows(REP + " [data-a=undo]"), shows(REP + " .pp-rep-list li"), showsText(REP, "t('coll.del.partial', { done: I18N.num(1), n: I18N.num(window.coDeleting - 1) })")),
      leave: reset },
    // no answer at all: nothing is said about the files beyond that
    { id: "COL-09f", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      routes: { "POST /api/collection/delete": () => ({ status: 500, json: { error: "delete_gone", vars: { name: "x" } } }) },
      async enter(win) {
        await collection(win);
        await win.js(delAsk);
        await confirmDelete(win);
      },
      assert: both(showsText(REP, "t('coll.del.failed')"), pageIs("!document.querySelector('#fk-rep-collection [data-a=undo]')", "an Undo for nothing deleted")),
      leave: reset },
    // Delete pressed, the answer not in yet: no dialog; the count goes above the list; the files' rows are busy and
    // inert, also the one whose edit form was open, and they are not offered again
    { id: "COL-09g", kind: "page", profile: "typical", layers: OVER_LAYERS, covers: [],
      routes: { "POST /api/collection/view": collectionView({ dups: true }),
        "GET /api/run/progress": () => ({ json: { files: { running: true, kind: "delete", done: 1, total: 2, run: "del-shot" }, find: { running: false } } }) },
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['dups']); renderTop(); window.coDeleting = coSpares().length; exEdit(COLL.files.indexOf(coSpares()[0])); return true;`);
        const hold = win.hold("POST /api/collection/delete");
        await win.click("#ph-actions .btn-danger");
        await win.waitFor(".dialog [data-a=go]");
        await win.click(".dialog [data-a=go]");
        await hold.waitFor(1);
        await win.tick(1500);   // the dialog's closing timer and a poll of the count
        await until(win, "document.querySelector('#fk-rep-collection .fk-n')");
      },
      assert: both(showsText(REP, "t('coll.del.run')"), showsText(REP + " .fk-n", "t('fk.of', { done: I18N.num(1), total: I18N.num(2) })"), pageIs("!document.querySelector('.dialog')", "the dialog is still open"),
        pageIs("window.coDeleting > 0 && document.querySelectorAll('#page-body .tr.ex-row[aria-busy=\"true\"][inert]').length === window.coDeleting", "the rows of the files being deleted are not busy and inert"),
        pageIs("!document.querySelector('#page-body .tr-edit')", "an edit form is open on a file being deleted"),
        pageIs("coSpares().length === 0 && !document.querySelector('#ph-actions .btn-danger')", "Delete unmatched copies still counts them")),
      async leave(win) {
        win.held("POST /api/collection/delete").releaseAll({ status: 500, json: { error: "delete_gone", vars: { name: "x" } } });
        await win.idle();
        await reset(win);
      } },
    // a file Collection has read that the page's view does not (it came since): Check name reads the view again
    // and opens at it, with no word of another playlist
    { id: "COL-10a", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await collection(win);
        const name = await win.js(`const i = COLL.files.findIndex(f => !(f.in || []).length && f.artist);
          COLL.files[i].check_name = true; render(); window.__colData = JSON.parse(JSON.stringify(DATA)); DATA.loose = [];
          window.coNew = COLL.files[i].name; return window.coNew;`);
        win.route("POST /api/rescan", async () => {
          const v = await RUN.api("/api/rescan");
          for (const r of v.loose || []) if (r.name === name) r.check_name = true;
          return { json: v };
        });
        await win.click('#page-body [onclick*="coCheckName("]');
        await until(win, "!!document.querySelector('.dialog .nc-name') || !!document.querySelector('#toast.show')");
      },
      assert: both(shows(".dialog .nc-name"), pageIs("!document.querySelector('#toast.show') && DATA.loose.some(r => r.name === window.coNew)", "the file is said to be another playlist's")),
      async leave(win) {
        await closeAll(win);
        await win.js(`if (window.__colData) { DATA = window.__colData; window.__colData = null; } return true;`);
        await reset(win);
      } },

    // ---- COL-11: the Show menu, picked files and their questions, the first read
    { id: "COL-11a", kind: "popover", profile: "typical", layers: OVER_LAYERS, covers: ["kitShowOpen"],
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['unmatched', 'tags']); renderTop(); return true;`);
        await win.click("#show-collection");
      },
      assert: both(shows(".show-pop .show-it"), pageIs("document.querySelectorAll('.show-pop .show-it').length === 4 && document.querySelectorAll('.show-pop .show-it.checked').length === 2", "not two of four on")),
      leave: reset },
    { id: "COL-11b", kind: "page", profile: "typical", layers: PAGE_LAYERS, covers: [],
      async enter(win) { await collection(win); await win.js(`CO_PICK.set(CO_KEYS.slice(0, 3)); return true;`); },
      assert: both(onPage("collection"), rows, shows(".sel-bar"),
        pageIs("document.querySelectorAll('#page-body .tr.picked').length === 3 && CO_PICK.size === 3", "not three rows picked")),
      leave: reset },
    { id: "COL-11c", kind: "page", profile: "typical", layers: ["core", "min", "stress"], covers: [],
      routes: { "POST /api/scan/progress": () => ({ json: { busy: true, found: 1240, probed: 1100 } }) },
      async enter(win) {
        const hold = win.hold("POST /api/collection/view");
        await win.js(`COLL = null; if (PAGE === 'collection') go('all'); go('collection'); return true;`);
        await hold.waitFor(1);
        await win.tick(600);
        await until(win, "/1.?240/.test(document.querySelector('#ph-title .sub').textContent)");
      },
      assert: both(onPage("collection"), pageIs("!COLL", "the collection is read already")),
      async leave(win) {
        win.held("POST /api/collection/view").releaseAll();
        await win.waitFor("COLL && !COLL_BUSY", 60000);
        await win.idle();
        await reset(win);
      } },
    { id: "COL-11f", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["coBulkTags#uiConfirm"],
      async enter(win) {
        await collection(win);
        await win.js(`const fs = COLL.files.filter(coCanTag).slice(0, 3); if (!fs.length) throw new Error('no file needs tags');
          CO_PICK.set(fs.map(f => f.name)); coBulkTags(); return true;`);
        await win.waitFor(".dialog [data-a=ok]");
      },
      assert: both(shows(".dialog [data-a=ok]")), leave: reset },
    { id: "COL-11g", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["coBulkConvert"],
      async enter(win) {
        await collection(win);
        await win.js(`const fs = COLL.files.slice(0, 2); for (const f of fs) f.can_convert = true; CO_PICK.set(fs.map(f => f.name)); coBulkConvert(); return true;`);
        await win.waitFor(".dialog [data-a=ok]");
      },
      assert: both(shows(".dialog [data-a=ok]"), showsText(".dialog", "tn('coll.ask.convert', 2, { player: ((DATA.devices || []).find(d => d.id === DATA.device) || {}).label || '' })")),
      leave: reset },
    // three copies of one recording: two go, the one a playlist uses stays and is named under each
    { id: "COL-11d", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: [],
      routes: { "POST /api/collection/view": collectionView({ triple: true }) },
      async enter(win) {
        await collection(win);
        await win.js(`CO_SHOW.set(['dups']); renderTop(); return true;`);
        await win.click("#ph-actions .btn-danger");
        await win.waitFor(".dialog .co-del-list .fi");
      },
      assert: both(pageIs("document.querySelectorAll('.dialog .co-del-list .opt').length === 2 && document.querySelectorAll('.dialog .co-del-list .fi').length === 2 && !document.querySelector('.dialog .co-none')", "not two files that each name what stays"),
        pageIs("(() => { const going = [...document.querySelectorAll('.dialog .co-del-list .fn')].map(e => e.textContent); const keep = COLL.files.find(f => f.dup && f.dup.keep).disp; return !going.includes(keep) && [...document.querySelectorAll('.dialog .co-del-list .fi')].every(e => e.textContent.includes(keep)); })()", "the copy that stays is listed to go, or not named")),
      leave: reset },
    // Find all running: the count and Stop above the list, the button off
    { id: "COL-11e", kind: "page", profile: "typical", layers: [...OVER_LAYERS, "palettes"], covers: [],
      routes: { "POST /api/collection/view": collectionView({ looks: true }) },
      async enter(win) {
        await collection(win);
        // only now: a run reported when the page is first shown would be taken up as one already going
        win.route("GET /api/run/progress", () => ({ json: { files: { running: false }, find: { running: true, done: 3, total: 10 } } }));
        win.hold("POST /api/find-all");
        await win.click("#btn-findall");
        await win.held("POST /api/find-all").waitFor(1);
        await win.tick(1500);
        await until(win, "document.querySelector('#fk-rep-find [data-a=stop]') && document.querySelector('#fk-rep-find .fk-n')");
      },
      assert: both(showsText("#fk-rep-find", "t('extras.findAll.run')"), shows("#fk-rep-find [data-a=stop]"),
        pageIs("document.querySelector('#btn-findall').disabled", "Find all is not off while it runs")),
      async leave(win) {
        win.held("POST /api/find-all").releaseAll({ status: 500, json: { error: "find_running" } });
        await win.idle();
        await reset(win);
      } },
    // more than 300 files: asked first, with their number, and Cancel has the focus
    { id: "COL-11h", kind: "dialog", profile: "typical", layers: OVER_LAYERS, covers: ["findAll"],
      async enter(win) {
        await collection(win);
        await win.js(`const src = COLL.files.find(coFindable) || COLL.files[0];
          for (let k = 0; k < 301; k++) COLL.files.push({ ...src, name: src.name + '#' + k, unmatched: true, found: null, no_sc: false, in: [] });
          renderTop(); findAll(); return true;`);
        await win.waitFor(".dialog [data-a=ok]");
      },
      assert: both(showsText(".dialog", "t('extras.findAll.askText')"), pageIs("document.activeElement && document.activeElement.matches('.dialog [data-close]')", "Cancel does not have the focus")),
      leave: reset },
  ],
  missing: [],
};
