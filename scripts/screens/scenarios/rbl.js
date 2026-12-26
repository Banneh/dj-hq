/* The rekordbox page (group rbl): rekordbox's library as it is, and the place to change its playlists. The tree of
 * folders and playlists, the tracks of a playlist matched to the collection, an intelligent playlist's rules as
 * sentences, a folder, My Tag, and every way the library can fail to be there (RBL-01, RBL-02: the One list layout);
 * then side by side, the collection next to the playlist to change, a drag, the tree's menus and the reasons editing
 * is off (RBL-03). The screens tool refuses any rekordbox open, so every state answers POST /api/rblib itself with
 * made-up JSON (fixtures/rbl/data.js); a change is never sent: a state shows the page before it. */
"use strict";
const { closeAll, onPage, both, until, settled } = require("../scenario-lib");
const { CLOCK } = require("../profiles");
const D = require("../fixtures/rbl/data");
const { cover } = require("../fixtures/covers");

const base = { profile: "typical", fresh: true };
const CORE = ["core", "min"];
const holds = (expr, why) => async (win) => (await win.js(`try { return !!(${expr}); } catch (e) { return false; }`)) || why;
/** assert: an element on the page holds the text of a dictionary key (the page's own `t`) */
const says = (sel, key, vars) => async (win) => {
  const r = await win.js(`const want = t(${JSON.stringify(key)}, ${JSON.stringify(vars || {})}); const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length);
    return { want, got: e.map((x) => x.textContent).join(' | ') }`);
  return r.got.includes(r.want) || `${sel} does not say "${r.want}" (it holds "${r.got.slice(0, 120)}")`;
};
/** assert: the heading is the error's words with a capital first, except the name rekordbox */
const errHeading = (key) => holds(`(() => { const said = t(${JSON.stringify(key)}), h = document.querySelector('.empty h4');
  return !!h && h.textContent.trim() === (said.startsWith('rekordbox') ? said : said.charAt(0).toUpperCase() + said.slice(1)); })()`, `the heading is not ${key} as a sentence`);
/** assert: both lists lie inside the part of the page one sees, and nothing scrolls sideways */
const listsSeen = holds(`(() => { const pb = document.getElementById('page-body').getBoundingClientRect();
  const inside = ['rbl-b-src', 'rbl-b-tgt'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= pb.top - 1 && r.bottom <= Math.min(pb.bottom, innerHeight) + 1; });
  return inside && [...document.querySelectorAll('#page-body, .rbl, .rbl-panes, .rbl-rows')].every(e => e.scrollWidth <= e.clientWidth + 1); })()`, "a list is out of view, or something scrolls sideways");
/** assert: each list has one row Tab stops on */
const oneStop = holds("['rbl-b-src', 'rbl-b-tgt'].every(id => document.querySelectorAll('#' + id + ' tr[tabindex=\"0\"]').length === 1)", "a list has not exactly one Tab stop");
/** leave: nothing open, the page's memory gone (every state starts a document of its own, this keeps a reused one clean) */
async function leave(win) {
  await closeAll(win);
  await win.js(`if (RBL_DRAG) rblDragEnd(); clearTimeout(RBL_TIMER);
    RBL = null; RBL_ERR = null; RBL_BUSY = false; RBL_SEL = ''; RBL_LIST = null; RBL_SHUT.clear(); RBL_SPLIT = true; RBL_SRC = '*all'; RBL_SLIST = null;
    RBL_RUN = false; RBL_EDIT = false; RBL_REN = null; RBL_Q.src = RBL_Q.tgt = ''; RBL_PICK.src.clear(); RBL_PICK.tgt.clear(); RBL_ANCHOR.src = RBL_ANCHOR.tgt = null; RBL_CUR.src = RBL_CUR.tgt = null; RBL_ACT = 'src';
    RBL_SHOW.set([]); setPref('sort.rblib.src', null); setPref('sort.rblib.tgt', null); setPref('sort.rblib.one', null); return true;`);
}
/** open the page in the One list layout, wait for the tree (or the failure), then `pick` a node and wait for its tracks */
const opens = (pick, code) => async (win) => {
  await win.js(`RBL_SPLIT = false; go('rblib'); return true;`);
  await until(win, "(RBL || RBL_ERR) && !RBL_BUSY");
  if (code) { await win.js(code + " return true;"); await until(win, "RBL_LIST && !RBL_LIST.busy"); }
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

/** the routes of the side by side states: the library, its rows, the status of rekordbox (closed unless `more` says so), an edit that would succeed */
function R3(treeOpts = {}, more = {}, lists = LISTS) {
  const tree = D.tree(treeOpts);
  return { "POST /api/rblib": D.route(tree, lists), "POST /api/rblib/edit": D.edit(tree, lists), "POST /api/rekordbox": D.status(false), ...more };
}
/** open the page side by side with `pick` as the playlist to change, run `code` in the page, wait until both panes hold their rows (or until `ready`) */
const split = (pick, code, ready) => async (win) => {
  await win.js(`go('rblib'); return true;`);
  await until(win, "(RBL || RBL_ERR) && !RBL_BUSY");
  await win.js(`rblPick(${JSON.stringify(pick)}); return true;`);
  await until(win, "RBL_LIST && !RBL_LIST.busy && RBL_SLIST && !RBL_SLIST.busy && (typeof RBL_RUN !== 'undefined')");
  if (ready === "RBL_RUN") await until(win, "RBL_RUN");
  if (code) await win.js(code + " return true;");
  if (ready && ready !== "RBL_RUN") await until(win, ready);
  await win.idle();
};

module.exports = {
  contract: 1,
  group: { id: "rbl", title: "rekordbox library" },
  routes: { "GET /api/cover": cover },
  setupDocument: settled,
  states: [
    // a playlist chosen: matched, not in the collection, file missing, no BPM, no key
    state("RBL-01a", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, enter: opens("p-warm"),
      assert: both(onPage("rblib"), tableOf(12), says(".rbl-tbl td.rbl-file", "rblib.file.none"), says(".rbl-tbl td.rbl-tc .tag-warn", "rblib.file.gone"),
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
      assert: both(onPage("rblib"), says(".rbl-pane .empty", "rblib.rules.unreadable"), holds("!document.querySelector('.rbl-rules')", "rules are drawn for an unreadable list")) }),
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
      assert: both(onPage("rblib"), errHeading("err.rb_driver_missing"), holds("!!document.querySelector('.empty .btn')", "no Try again")) }),
    state("RBL-02c", CORE, { routes: { "POST /api/rblib": D.failure("rb_db_unreadable", "the rekordbox database could not be read") }, enter: opens(null),
      assert: both(onPage("rblib"), errHeading("err.rb_db_unreadable"), says(".empty .btn", "common.tryAgain")) }),
    state("RBL-02d", CORE, { routes: { "POST /api/rblib": D.route(D.tree({ nodes: [], tags: [], collection: { n: 0, orphans: 0 } })) }, enter: opens(null),
      assert: both(onPage("rblib"), says(".empty", "rblib.state.none"), says(".empty", "rblib.state.noneEdit"), holds("document.querySelectorAll('.rbl-bar button:not([disabled])').length === 2 && !document.querySelector('#ph-actions .seg')", "no New playlist and New folder, or a layout switch")) }),
    // Cloud Library Sync traces and a rekordbox that keeps part of its library differently, read from DJ HQ's copy
    state("RBL-02e", CORE, { routes: { "POST /api/rblib": (req) => D.route(() => ({ json: D.tree({ cloud: true, missing: ["djmdMyTag", "djmdSongMyTag"], source: "copy", at: CLOCK.typical - 3 * 60 * 60 * 1000, tags: [] }) }), LISTS)(req) }, enter: opens("p-fav"),
      assert: both(onPage("rblib"), says(".note", "rblib.note.cloud"), says(".note", "rblib.note.partial", { list: "My Tag" }), holds("!document.querySelector('.rbl-tags')", "a My Tag section for tags that were not read"), holds("/copy|kopii/i.test(document.querySelector('#ph-title .sub').textContent)", "the sub line does not say it is a copy")) }),
    // the read is on its way
    state("RBL-02f", CORE, { routes: { "POST /api/rblib": D.route(D.tree(), LISTS) }, hold: ["POST /api/rblib"],
      async enter(win) { await win.js(`RBL_SPLIT = false; go('rblib'); return true;`); await win.idle(); },
      assert: both(onPage("rblib"), holds("RBL === null && !!document.querySelector('#page-body .spin')", "the page is not waiting"), says(".empty", "rblib.loading")) }),

    // ---- side by side: the collection next to the playlist to change ----
    // the collection (40 tracks) on the left, Warm up (12) on the right: rows already in Warm up are marked, two source rows and one target row are selected
    state("RBL-03a", [...CORE, "palettes", "focus"], { routes: R3(), enter: split("p-warm", `RBL_PICK.src.add('1013'); RBL_PICK.src.add('1014'); RBL_PICK.tgt.add('s-p-warm-2'); rblPaint();`),
      assert: both(onPage("rblib"), holds("document.querySelectorAll('#rbl-b-src tbody tr').length === 40 && document.querySelectorAll('#rbl-b-tgt tbody tr').length === 12", "the panes do not hold 40 and 12 rows"),
        holds("document.querySelectorAll('#rbl-b-src .rbl-have-ic').length === 12", "the 12 tracks already in the playlist are not marked"),
        holds("document.querySelectorAll('.rbl-sel').length === 3", "three rows are not selected"),
        holds("[...document.querySelectorAll('#rbl-t-tgt button')].map(b => b.disabled).join() === 'false,false,false,false'", "the buttons are not on"),
        holds("!!document.querySelector('.rbl-all .rbl-node.rbl-from') && !document.querySelector('.rbl-all .rbl-node').hasAttribute('aria-current')", "the collection entry is not marked as the source, or is accented"),
        holds("[...document.querySelectorAll('.rbl-node[aria-current=\"true\"]')].length === 1", "not exactly one playlist is accented"),
        listsSeen, oneStop,
        // each list scrolls inside its pane: with room for the side by side layout, the panes end inside the window, the page itself does not scroll, and the last row can be reached
        holds(`innerWidth <= 900 || (() => { const b = document.getElementById('rbl-b-src'), pb = document.getElementById('page-body'), r = b.getBoundingClientRect();
          return r.bottom <= innerHeight && b.scrollHeight > b.clientHeight && pb.scrollHeight <= pb.clientHeight + 1 && b.clientHeight > 300; })()`, "the source list does not scroll inside a pane that fits the window"),
        holds("!!document.getElementById('show-rblib') && !document.getElementById('show-rblib').classList.contains('on')", "the source has no Show button, or something is chosen in it"),
        holds("document.querySelector('#rbl-c-src .list-n b').textContent === '40' && !document.getElementById('show-rblib-clear')", "the source does not say 40 of 40")) }),
    // the keys of the rows: a click, then the arrows move the selection (and the pane scrolls, never the page), End and Home go to the ends, Shift extends
    state("RBL-03l", CORE, { routes: R3(), enter: async (win) => {
        await split("p-warm")(win);
        await win.click('#rbl-b-src tr[data-key="1003"]');
        await win.press("ArrowDown"); await win.press("ArrowDown");
        await win.press("Shift+ArrowDown");
        await win.press("End");
      },
      assert: both(onPage("rblib"),
        holds("document.activeElement && document.activeElement.matches('#rbl-b-src tr[data-key=\"1039\"]')", "the focus is not on the last row of the source"),
        holds("[...RBL_PICK.src].join() === '1039' && RBL_ACT === 'src'", "the last row is not the selection"),
        holds(`(() => { const b = document.getElementById('rbl-b-src'), l = b.querySelector('tr[data-key="1039"]').getBoundingClientRect(), r = b.getBoundingClientRect();
          return b.scrollTop > 0 && l.bottom <= r.bottom + 1 && (innerWidth <= 900 || document.getElementById('page-body').scrollTop === 0); })()`, "the pane did not scroll to its last row, or the page scrolled"),
        async (win) => {
          await win.press("Home"); await win.press("ArrowDown"); await win.press("Shift+ArrowDown");
          const r = await win.js(`const b = document.getElementById('rbl-b-src'); return { sel: [...RBL_PICK.src].join(), top: b.scrollTop, page: innerWidth <= 900 ? 0 : document.getElementById('page-body').scrollTop };`);
          await win.press("End");
          return (r.sel === "1001,1002" && r.top <= 2 && r.page === 0) || "Home, Down, Shift+Down: " + JSON.stringify(r);
        }) }),
    // after a change: the header's button says what it would take back, and stays until the next change
    state("RBL-03r", CORE, { routes: R3({ lastUndo: D.UNDO }), enter: split("p-warm"),
      assert: both(onPage("rblib"), says("#rbl-undo", "rblib.undo.add1", { title: "Low Tide" }), says("#ph-title .sub", "rblib.sub.live2"),
        holds("(() => { const b = document.getElementById('rbl-undo'); return !b.disabled && b.title.startsWith(b.textContent) && b === document.querySelector('#ph-actions button'); })()", "the button is off, has no full text in its title, or is not first")) }),
    // Show: not in this playlist. The 12 tracks of Warm up leave the collection, the count says 28 of 40, the button says what is chosen
    state("RBL-03m", CORE, { routes: R3(), enter: split("p-warm", `RBL_SHOW.toggle('notin');`, "RBL_SHOW.has('notin')"),
      assert: both(onPage("rblib"), holds("document.querySelectorAll('#rbl-b-src tbody tr').length === 28 && document.querySelectorAll('#rbl-b-src .rbl-have-ic').length === 0", "the source does not hold the 28 tracks that are not in the playlist"),
        holds("document.querySelector('#rbl-c-src .list-n b').textContent === '28' && !!document.getElementById('show-rblib-clear')", "the count does not follow, or has no Clear"),
        holds("document.getElementById('show-rblib').classList.contains('on') && (PREFS['show.rblib'] || []).join() === 'notin'", "the button is not marked, or the choice is not kept")) }),
    // Show: without cues. Only the tracks with no hot cue and no memory cue stay in the source, the count follows, the choice is kept
    state("RBL-03n", CORE, { routes: R3(), enter: split("p-warm", `RBL_SHOW.toggle('nocue');`, "RBL_SHOW.has('nocue')"),
      assert: both(onPage("rblib"), holds("(() => { const n = RBL_SLIST.rows.filter(r => !(r.cues > 0)).length; return n > 0 && n < 40 && document.querySelectorAll('#rbl-b-src tbody tr').length === n && document.querySelector('#rbl-c-src .list-n b').textContent === String(n); })()", "the source does not hold only the tracks without cues, or the count does not follow"),
        holds("(PREFS['show.rblib'] || []).join() === 'nocue' && document.querySelectorAll('#rbl-b-tgt tbody tr').length === 12", "the choice is not kept, or the playlist changed")) }),
    // the Show menu with two filters on: the second was chosen in the open menu, which stays
    state("RBL-03o", CORE, { kind: "menu", covers: ["kitShowOpen"], routes: R3(), async enter(win) {
        await split("p-warm", `RBL_SHOW.set(['notin']); render(); document.getElementById('show-rblib').click();`, "!!MENU")(win);
        await win.click('.show-pop [data-show="orphans"]');
      },
      assert: both(onPage("rblib"), holds("!!document.querySelector('.menu.show-pop[role=\"menu\"]') && document.querySelectorAll('.show-pop .show-it').length === 3 && document.querySelectorAll('.show-pop .show-it.checked').length === 2", "the menu does not hold three filters with two on"),
        holds("(() => { const has = new Set(RBL_LIST.rows.map(r => r.content_id)), n = RBL_SLIST.rows.filter(r => r.in_pl === 0 && !has.has(r.content_id)).length; return n > 0 && document.querySelectorAll('#rbl-b-src tbody tr').length === n; })()", "the source does not hold the tracks that pass both filters"),
        holds("document.getElementById('show-rblib').getAttribute('aria-expanded') === 'true'", "the button does not say its menu is open")) }),
    // a drag from the collection in progress: its row carried, the insertion line between two rows of the playlist
    state("RBL-03b", CORE, { routes: R3(), enter: split("p-warm", `rblPaint(); const row = document.querySelector('#rbl-b-src tr[data-key="1020"]');
        const ev = (el, y) => ({ currentTarget: el, clientY: y, preventDefault() {}, relatedTarget: null, dataTransfer: { setData() {}, setDragImage() {}, effectAllowed: '', dropEffect: '' } });
        rblDragStart(ev(row, 0));
        const box = document.getElementById('rbl-b-tgt'), r4 = box.querySelectorAll('tbody tr')[3].getBoundingClientRect();
        rblDragOver(ev(box, r4.top + 2));`),
      async leave(win) { await win.js(`if (RBL_DRAG) rblDragEnd(); return true;`); await leave(win); },
      assert: both(onPage("rblib"), holds("!!RBL_DRAG && RBL_DRAG.over && RBL_DRAG.over.index === 3", "the drag is not over the fourth gap"), holds("document.querySelectorAll('.rbl-ins-before').length === 1", "no insertion line"),
        holds("document.querySelectorAll('.rbl-dragging').length === 1", "the carried row is not marked")) }),
    // the collection narrowed to the tracks in no playlist
    state("RBL-03c", CORE, { routes: R3(), enter: split("p-warm", `RBL_SHOW.toggle('orphans');`, "RBL_SHOW.has('orphans')"),
      assert: both(onPage("rblib"), holds("document.querySelectorAll('#rbl-b-src tbody tr').length === 6", "the source does not hold the 6 tracks in no playlist"),
        holds("document.getElementById('show-rblib').classList.contains('on') && document.querySelector('#rbl-c-src .list-n b').textContent === '6'", "the button is not marked, or the count does not follow")) }),
    // the collection sorted by BPM (slowest first, the track without one last); the playlist in its own order, with the mark of a gone file
    state("RBL-03s", CORE, { routes: R3({ lastUndo: D.UNDO }), enter: split("p-warm", `RBL_SHOW.toggle('notin'); RBL_SORT.src.click('bpm'); RBL_PICK.src.add('1013'); RBL_PICK.src.add('1014'); RBL_PICK.tgt.add('s-p-warm-2'); rblPaint();`),
      assert: both(onPage("rblib"), holds("document.querySelector('#rbl-b-src th[aria-sort=\"ascending\"] #sort-rblib-src-bpm') && !document.querySelector('#rbl-b-tgt th[aria-sort]')", "the source is not sorted by BPM, or the playlist is sorted"),
        holds("(() => { const b = RBL_SLIST && rblShown('src').rows.map(r => r.bpm); return b.length === 28 && b.every((x, i, a) => !i || a[i - 1] <= x); })()", "the source is not in BPM order"),
        says("#rbl-b-tgt .rbl-tc .tag-warn", "rblib.file.gone"),
        holds("new Set([...document.querySelectorAll('#rbl-b-tgt tbody tr')].map(r => r.offsetHeight)).size === 1", "the rows are not all the same height"), listsSeen, oneStop) }),
    // more tracks than a list draws: the line above says how many of how many, nothing under the list
    state("RBL-03t", CORE, { routes: R3({}, {}, { ...LISTS, "*all": D.rows(1200) }), enter: split("p-warm"),
      assert: both(onPage("rblib"), holds("document.querySelectorAll('#rbl-b-src tbody tr').length === 1000", "the source does not draw 1000 rows"),
        holds("document.querySelector('#rbl-c-src .list-n').textContent.trim() === t('common.count.firstTracks', { cap: I18N.num(1000), n: I18N.num(1200) }).replace(/<[^>]+>/g, '')", "the count does not say the first 1000 of 1200"),
        holds("!document.querySelector('#rbl-b-src .rbl-foot')", "a line is left under the list")) }),
    // the tree by keyboard: from the chosen playlist one step down to the next node of the third level, which is not chosen by that
    state("RBL-03u", [...CORE, "large"], { routes: R3(), enter: async (win) => {
        await split("p-warm")(win);
        await win.js(`document.querySelector('.rbl-row[data-node="p-warm"] [role="treeitem"]').focus(); return true;`);
        // a hidden window's page is never focused, so the ring would not be drawn: the focus is emulated, until leave
        const dbg = win.wc.debugger;
        if (!dbg.isAttached()) dbg.attach("1.3");
        await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
        await win.press("ArrowDown");
        await win.idle();
      },
      async leave(win) {
        const dbg = win.wc.debugger;
        if (dbg.isAttached()) { await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false }); dbg.detach(); }
        await leave(win);
      },
      assert: both(onPage("rblib"),
        holds("(() => { const a = document.activeElement; return a.getAttribute('role') === 'treeitem' && a.closest('.rbl-row').dataset.node === 'p-peak' && a.getAttribute('aria-level') === '3' && a.tabIndex === 0 && RBL_SEL === 'p-warm' && a.matches(':focus-visible') && getComputedStyle(a).outlineStyle === 'solid' && parseFloat(getComputedStyle(a).outlineOffset) < 0; })()", "the focus is not on the third-level node below the chosen one"),
        holds("document.querySelectorAll('.rbl-treebox [tabindex=\"0\"]').length === 1 && document.querySelectorAll('.rbl-treebox button:not([tabindex])').length === 0", "the tree is not one Tab stop"),
        holds("innerWidth < 1600 || [...document.querySelectorAll('[role=\"treeitem\"][aria-level=\"3\"] .rbl-nm')].every(n => n.scrollWidth <= n.clientWidth)", "a third-level name is cut in a wide window")) }),
    // the connection switch is off: nothing can be dragged, the buttons are off, one line says why
    state("RBL-03d", CORE, { routes: R3({ edit: { on: false, cloud: false, schema: true } }), enter: split("p-warm"),
      assert: both(onPage("rblib"), says(".note", "rblib.edit.off"), says(".note .btn-primary", "rekordbox.off.turnOn"), holds("document.querySelectorAll('[draggable=\"true\"]').length === 0", "something can be dragged"),
        holds("[...document.querySelectorAll('#rbl-t-tgt button, .rbl-bar button')].every(b => b.disabled)", "a button is on")) }),
    // Turn on, from the note above the lists: what DJ HQ may change once the connection is on, asked before it is
    state("RBL-03p", CORE, { kind: "dialog", covers: ["page:rblib", "rbTurnOn"], routes: R3({ edit: { on: false, cloud: false, schema: true } }),
      async enter(win) {
        await split("p-warm")(win);
        await win.click(".note .btn-primary");
        await until(win, "!!document.querySelector('.dialog')");
        await win.idle();
      },
      async leave(win) { await closeAll(win); await leave(win); },
      assert: both(onPage("rblib"), says(".dialog", "rekordbox.off.title"), says(".dialog", "rekordbox.off.body"), says(".dialog .btn-primary", "rekordbox.off.turnOn"), says(".dialog", "common.cancel")) }),
    // rekordbox is open: the same, with the other reason
    state("RBL-03e", CORE, { routes: R3({}, { "POST /api/rekordbox": D.status(true) }), enter: split("p-warm", "", "RBL_RUN"),
      assert: both(onPage("rblib"), says(".note", "rblib.edit.running"), holds("document.querySelectorAll('[draggable=\"true\"]').length === 0", "something can be dragged")) }),
    // Delete on a folder: the confirm names what is inside it
    state("RBL-03f", CORE, { covers: ["page:rblib", "rblDelete"], routes: R3(), enter: split("p-warm", `rblDelete('f1'); `),
      async leave(win) { await closeAll(win); await leave(win); },
      assert: both(onPage("rblib"), holds("!!document.querySelector('.dialog')", "no dialog"), says(".dialog", "rblib.del.folderTitle", { name: "Sets" }), says(".dialog", "rblib.del.inside", { n: "4" }),
        says(".dialog .btn-danger, .dialog .btn-red, .dialog .danger", "rblib.act.delete")) }),
    // Rename: the name is a field in the tree, all of it selected
    state("RBL-03g", CORE, { routes: R3(), enter: split("p-warm", `rblRenameStart('p-peak');`),
      assert: both(onPage("rblib"), holds("document.activeElement && document.activeElement.id === 'rbl-ren' && document.activeElement.value === 'Peak time'", "the name field has no focus")) }),
    // the menu of a node, and its Move to: the top level and the folders it can go into
    state("RBL-03h", CORE, { covers: ["page:rblib", "rblMoveMenu"], routes: R3(), enter: split("p-warm", `rblMoveMenu(document.querySelector('.rbl-row[data-node="p-peak"] .rbl-more'), 'p-peak');`),
      assert: both(onPage("rblib"), holds("[...document.querySelectorAll('.menu .menu-item')].map(b => b.textContent.trim()).join('|') === t('rblib.act.top') + '|Sets'", "Move to does not list the top level and Sets")) }),
    // the menu of a node: Rename, Move to, Delete
    state("RBL-03k", CORE, { covers: ["page:rblib", "rblNodeMenu"], routes: R3(), enter: split("p-warm", `rblNodeMenu(document.querySelector('.rbl-row[data-node="p-peak"] .rbl-more'), 'p-peak');`),
      assert: both(onPage("rblib"), holds("[...document.querySelectorAll('.menu .menu-item')].map(b => b.textContent.trim()).join('|') === [t('rblib.act.rename'), t('rblib.act.moveTo'), t('rblib.act.delete')].join('|')", "the menu does not hold Rename, Move to and Delete")) }),
    // 400 tracks on each side, long names, three levels of folders
    state("RBL-03i", ["stress", "stress-min"], { routes: R3({ nodes: D.deepNodes() }, {}, { big: D.rows(400, { long: true }), "*all": D.rows(400, { long: true }) }), enter: split("big", `RBL_PICK.src.add('1002'); RBL_PICK.src.add('1003'); rblPaint();`),
      assert: both(onPage("rblib"), holds("document.querySelectorAll('#rbl-b-src tbody tr').length === 400 && document.querySelectorAll('#rbl-b-tgt tbody tr').length === 400", "the panes do not hold 400 rows each"), listsSeen, oneStop) }),
    // One list, the collection chosen: the Show button in its head, all tracks of rekordbox
    state("RBL-03j", CORE, { routes: R3(), enter: opens(null, `rblPickAll();`),
      assert: both(onPage("rblib"), tableOf(40), holds("!!document.querySelector('.rbl-head #show-rblib') && !!document.querySelector('.rbl-all .rbl-node[aria-current=\"true\"]')", "the Show button or the collection entry is not there")) }),
  ],
  missing: [],
};
