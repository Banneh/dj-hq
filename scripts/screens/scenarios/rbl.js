/* The rekordbox page (group rbl): rekordbox's library as it is, read only. The tree of folders and playlists,
 * the tracks of a playlist matched to the collection, an intelligent playlist's rules as sentences, a folder,
 * My Tag, and every way the library can fail to be there. The screens tool refuses any rekordbox open, so
 * every state answers POST /api/rblib itself with made-up JSON (fixtures/rbl/data.js). Nothing writes. */
"use strict";
const { closeAll, onPage, both, until, settled } = require("../scenario-lib");
const { CLOCK } = require("../profiles");
const D = require("../fixtures/rbl/data");

const base = { profile: "typical", fresh: true };
const CORE = ["core", "min"];
const holds = (expr, why) => async (win) => (await win.js(`try { return !!(${expr}); } catch (e) { return false; }`)) || why;
/** assert: an element on the page holds the text of a dictionary key (the page's own `t`) */
const says = (sel, key, vars) => async (win) => {
  const r = await win.js(`const want = t(${JSON.stringify(key)}, ${JSON.stringify(vars || {})}); const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length);
    return { want, got: e.map((x) => x.textContent).join(' | ') }`);
  return r.got.includes(r.want) || `${sel} does not say "${r.want}" (it holds "${r.got.slice(0, 120)}")`;
};
/** leave: nothing open, the page's memory gone (every state starts a document of its own, this keeps a reused one clean) */
async function leave(win) {
  await closeAll(win);
  await win.js(`RBL = null; RBL_ERR = null; RBL_BUSY = false; RBL_SEL = ''; RBL_LIST = null; RBL_SHUT.clear(); return true;`);
}
/** open the page, wait for the tree (or the failure), then `pick` a node and wait for its tracks */
const opens = (pick) => async (win) => {
  await win.js(`go('rblib'); return true;`);
  await until(win, "(RBL || RBL_ERR) && !RBL_BUSY");
  if (pick) {
    await win.js(`rblPick(${JSON.stringify(pick)}); return true;`);
    await until(win, "!RBL_LIST || !RBL_LIST.busy");
  }
  await win.idle();
};
const tableOf = (n) => holds(`document.querySelectorAll('.rbl-tbl tbody tr').length === ${n}`, `the table does not hold ${n} rows`);
const at = (win) => CLOCK[win.profile] - 3 * 60 * 60 * 1000;
/** a state whose route answers from `answer` */
const state = (id, layers, extra) => ({ ...base, id, kind: "page", layers, covers: ["page:rblib"], leave, ...extra });

const warm = D.rows(12);
const LISTS = { "p-warm": warm, "p-fav": D.rows(24), "p-peak": D.rows(8), "o-odd": D.rows(3), "100000": D.rows(5) };

module.exports = {
  contract: 1,
  group: { id: "rbl", title: "rekordbox library" },
  setupDocument: settled,
  states: [
    // a playlist chosen: matched, not in the collection, file missing, no BPM, no key
    state("RBL-01a", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, enter: opens("p-warm"),
      assert: both(onPage("rblib"), tableOf(12), says(".rbl-tbl td.rbl-file", "rblib.file.none"), says(".rbl-tbl td.rbl-file", "rblib.file.gone"),
        holds("document.querySelector('.rbl-node[aria-current=\"true\"]') && document.querySelectorAll('.rbl-tog[aria-expanded=\"true\"]').length === 2", "the chosen playlist or the open folders are not there")) }),
    // a big library: three levels of folders, long names, 400 tracks
    state("RBL-01b", ["stress", "stress-min"], { routes: { "POST /api/rblib": D.route(D.tree({ nodes: D.deepNodes() }), { big: D.rows(400, { long: true }) }) }, enter: opens("big"),
      assert: both(onPage("rblib"), tableOf(400), holds("document.querySelectorAll('.rbl-ul .rbl-ul .rbl-ul').length >= 1", "the tree is not three levels deep")) }),
    // an intelligent playlist: its rules, a My Tag that is gone, a property DJ HQ has no name for
    state("RBL-01c", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, enter: opens("s-fast"),
      assert: both(onPage("rblib"), says(".rbl-pane", "rblib.rules.all"), says(".rbl-pane", "rblib.rules.note"), says(".rbl-pane", "rblib.rules.tagGone"),
        holds("document.querySelectorAll('.rbl-rules li').length === 9 && [...document.querySelectorAll('.rbl-prop')].some(e => e.textContent === 'lastPlayedWeek')", "the nine rules or the raw property name are not shown")) }),
    // rules DJ HQ can't read
    state("RBL-01d", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, enter: opens("s-gone"),
      assert: both(onPage("rblib"), says(".rbl-pane .note", "rblib.rules.unreadable"), holds("!document.querySelector('.rbl-rules')", "rules are drawn for an unreadable list")) }),
    // a folder: what is inside it
    state("RBL-01e", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, enter: opens("f1"),
      assert: both(onPage("rblib"), says(".rbl-pane", "rblib.folder.inside"), holds("document.querySelectorAll('.rbl-kids li').length === 2", "the folder does not list its two children")) }),
    // My Tag: categories and values with counts, under the tree (nothing chosen; the capture's later pages show it in the narrow window)
    state("RBL-01f", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) },
      enter: opens(null),
      assert: both(onPage("rblib"), says(".rbl-pane", "rblib.pick"), holds("document.querySelectorAll('.rbl-cat').length === 4 && document.querySelectorAll('.rbl-vals li').length === 6", "My Tag is not drawn in full")) }),

    // ---- the library is not there ----
    state("RBL-02a", CORE, { routes: { "POST /api/rblib": D.failure("rb_db_missing", "no rekordbox database on this computer") }, enter: opens(null),
      assert: both(onPage("rblib"), says(".empty", "rblib.state.missing"), holds("!!document.querySelector('.empty .btn')", "no Try again")) }),
    state("RBL-02b", CORE, { routes: { "POST /api/rblib": D.failure("rb_driver_missing", "the rekordbox database driver is not available in this build") }, enter: opens(null),
      assert: both(onPage("rblib"), says(".empty", "err.rb_driver_missing"), holds("!!document.querySelector('.empty .btn')", "no Try again")) }),
    state("RBL-02c", CORE, { routes: { "POST /api/rblib": D.failure("rb_db_unreadable", "the rekordbox database could not be read") }, enter: opens(null),
      assert: both(onPage("rblib"), says(".empty", "err.rb_db_unreadable"), says(".empty .btn", "common.tryAgain")) }),
    state("RBL-02d", CORE, { routes: { "POST /api/rblib": D.route(D.tree({ nodes: [], tags: [] })) }, enter: opens(null),
      assert: both(onPage("rblib"), says(".empty", "rblib.state.none")) }),
    // Cloud Library Sync traces and a rekordbox that keeps part of its library differently, read from DJ HQ's copy
    state("RBL-02e", CORE, { routes: { "POST /api/rblib": (req) => D.route(() => ({ json: D.tree({ cloud: true, missing: ["djmdMyTag", "djmdSongMyTag"], source: "copy", at: CLOCK.typical - 3 * 60 * 60 * 1000, tags: [] }) }), LISTS)(req) }, enter: opens("p-fav"),
      assert: both(onPage("rblib"), says(".note", "rblib.note.cloud"), says(".note", "rblib.note.partial", { list: "djmdMyTag, djmdSongMyTag" }), holds("/copy|kopii/i.test(document.querySelector('#ph-title .sub').textContent)", "the sub line does not say it is a copy")) }),
    // the read is on its way
    state("RBL-02f", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, hold: ["POST /api/rblib"],
      async enter(win) { await win.js(`go('rblib'); return true;`); await win.idle(); },
      assert: both(onPage("rblib"), holds("RBL === null && !!document.querySelector('#page-body .spin')", "the page is not waiting"), says(".empty", "rblib.loading")) }),
  ],
  missing: [],
};
