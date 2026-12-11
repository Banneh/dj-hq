/* The dialogs and menus that several pages share: What's new (SHL-14), a track's history (SHL-15), the
 * confirmations and their toasts (SHL-16), renaming files (SHL-17) and the menu of "Needs tags" (SHL-18).
 * Every answer that would be a write (undo, remove, rename) is a state route; nothing reaches the sandbox. */
"use strict";
const { clickJs } = require("../../scenario-lib");
const { CM, ST, ask, showsOwn, VIEW, ago, home, calm, closeAll, shows, both } = require("./lib");

// ---- SHL-14: What's new ----
const newsLeave = async (win) => { await closeAll(win); await home(win); };
const news = (id, enter, assert) => ({ id, kind: "dialog", profile: "typical", layers: CM, covers: ["openNews"], enter, assert, leave: newsLeave });

// ---- SHL-15: a track's history ----
/** the track the history is of: a track with a file, the one with the longest title on the stress data */
const HISTORY_OF = `(() => { const l = DATA.tracks.filter(x => x.file);
  const r = DATA.tracks.length > 100 ? l.reduce((a, b) => (a.title || '').length >= (b.title || '').length ? a : b) : l[0];
  return { id: r.id, file: r.file, artist: r.artist || '', title: r.title || '', name: String(r.file).split(/[\\\\/]/).pop(), label: [r.artist, r.title].filter(Boolean).join(' - ') };
})()`;
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** the lines of a history, newest first: only the newest can be undone */
const entries = (profile, r) => {
  const e = (kind, vars, ms, o = {}) => ({ key: "t:" + r.id, at: ago(profile, ms), kind, vars, undone: o.undone ? 1 : 0, undoable: true, can_undo: !!o.can, original: false });
  return [e("status_have", {}, 4 * MIN, { can: true }), e("pin", { file: r.name }, 2 * HOUR), e("name", { artist: r.artist, title: r.title }, 26 * HOUR, { undone: true }),
    e("tags", { artist: r.artist, title: r.title }, 27 * HOUR), e("move", { file: r.name }, 3 * DAY)];
};
const historyLeave = async (win) => { await closeAll(win); await home(win); };
const history = (id, build, o = {}) => ({ id, kind: "dialog", profile: "typical", layers: ST, covers: ["openHistory#dialog"], leave: historyLeave,
  async enter(win) {
    const r = await win.js(`go('have'); return ${HISTORY_OF};`);
    win.route("POST /api/history", () => ({ json: { entries: build(win.profile, r) } }));
    await win.js(`await openHistory(${JSON.stringify(r.id)}, ${JSON.stringify(r.file)}, ${JSON.stringify(r.label)}); return true;`);
  }, ...o });

// ---- SHL-16: the confirmations ----
const confirmLeave = async (win) => { await closeAll(win); await calm(win); await home(win); };
/** the confirmation's answer is the page's own view again: the toast after it is what the state shows */
const afterConfirm = (id, call, route, toastKey) => ({ id, kind: "toast", profile: "typical", layers: CM, covers: [route.cover], leave: confirmLeave,
  async enter(win) {
    const view = await win.js(`go('missing'); return ${VIEW};`);
    win.route("POST /api/library", () => ({ json: view }));
    await win.js(`${call}; return true;`);
    await win.waitFor(".overlay .dialog [data-a=ok]");
    await win.click(".overlay .dialog [data-a=ok]");
    await win.waitFor("#toast.show");
    await win.tick(300);
  },
  assert: showsOwn("#toast.show", `t(${JSON.stringify(toastKey)})`) });

// ---- SHL-17: rename ----
/** a plan for the files with the longest paths (the awkward ones on the stress data): the old name is the new one in lower case with underscores */
const PLAN = `(() => { const rows = DATA.tracks.filter(x => x.file && x.path).sort((a, b) => b.path.length - a.path.length).slice(0, 4);
  return rows.map((r, i) => { const dir = r.path.replace(/[^\\\\/]*$/, ''), ext = (/\\.[a-z0-9]+$/i.exec(r.path) || [''])[0];
    const to_name = ([r.artist, r.title].filter(Boolean).join(' - ') || 'Untitled').replace(/[\\\\/:]/g, '_') + ext, from_name = to_name.toLowerCase().replace(/ - /g, '-').replace(/ /g, '_');
    return { from: dir + from_name, from_name, to: dir + to_name, to_name, ...(i === 3 ? { conflict: 'exists' } : {}) }; }); })()`;
const renamePlan = (items) => ({ items, skipped: [], patterns: ["at", "ta", "kat"], rb_on: false });
const rename = (id, build, o = {}) => ({ id, kind: "dialog", profile: "typical", layers: CM, covers: ["openRename#dialog"], leave: confirmLeave,
  async enter(win) {
    const items = await win.js(`go('have'); return ${build};`);
    win.route("POST /api/rename", (req) => {
      if (!(req.body && req.body.preview)) throw new Error("the state never renames");
      return { json: renamePlan(items) };
    });
    await win.js(`openRename(); return true;`);   // (it settles only once the dialog is closed)
    await win.waitFor(".overlay .dialog");
  }, ...o });

// ---- SHL-18: the menu of "Needs tags" ----
const states = [
  // SHL-14a and b: the whole list, from the top and scrolled (the version after an update is SHL-14c, on its own boot)
  news("SHL-14a", async (win) => { await win.js(`openNews(); return true;`); },
    showsOwn(".dialog .dlg-head", `t('news.title')`)),
  news("SHL-14b", async (win) => { await win.js(`openNews(); const b = document.querySelector('.dialog .dlg-body'); b.scrollTop = Math.round(b.scrollHeight * 0.55); return true;`); },
    async (win) => both(showsOwn(".dialog .dlg-head", `t('news.title')`), async (w) => (await ask(w, `document.querySelector('.dialog .dlg-body').scrollTop > 0`)) || "the list is not scrolled")(win)),

  // SHL-15: a track's history, with Undo on the newest line, and with nothing yet
  history("SHL-15a", (profile, r) => entries(profile, r), { layers: [...ST, "focus"],
    assert: both(showsOwn(".dialog .dlg-head", `t('common.history.title')`), shows(".dialog .optlist .opt .btn"), async (win) => (await ask(win, `document.querySelectorAll('.dialog .optlist .opt').length >= 5`)) || "the history has fewer than five lines") }),
  history("SHL-15b", () => [], { assert: both(showsOwn(".dialog .dlg-head", `t('common.history.title')`), showsOwn(".dialog .empty", `t('common.history.empty')`)) }),
  { id: "SHL-15c", kind: "dialog", profile: "typical", layers: ST, covers: ["undoRefs#uiConfirm"], leave: confirmLeave,
    async enter(win) {
      const r = await win.js(`go('have'); return ${HISTORY_OF};`);
      const view = await win.js(`return ${VIEW};`);
      // a file changed since the line was written (maybe on another computer): the server lists it and the page asks
      win.route("POST /api/undo", () => ({ json: { ...view, undo_report: { done: 0, errors: [], error_items: [], changed: [{ key: "f:" + r.file, at: 1, name: r.name }] } } }));
      await win.js(`undoRefs([{ key: ${JSON.stringify("f:" + r.file)}, at: 1 }]); return true;`);
      await win.waitFor(".overlay .dialog");
    },
    assert: both(showsOwn(".dialog .dlg-head", `t('common.undoChanged.title')`), showsOwn(".dialog [data-a=ok]", `t('common.undoChanged.ok')`)) },

  // SHL-16: remove a playlist, the music copy is complete: the question, then the toast after yes
  { id: "SHL-16a", kind: "dialog", profile: "typical", layers: CM, covers: ["removeLibrary#uiConfirm"], leave: confirmLeave,
    async enter(win) { await win.js(`go('missing'); removeLibrary(); return true;`); await win.waitFor(".overlay .dialog"); },
    assert: both(showsOwn(".dialog .dlg-head", `t('app.lib.removeTitle', { name: DATA.libraries.find(l => l.id === DATA.active).name })`), shows(".dialog .btn-danger")) },
  { id: "SHL-16b", kind: "dialog", profile: "typical", layers: CM, covers: ["filesReady#uiConfirm"], leave: confirmLeave,
    async enter(win) { await win.js(`go('missing'); filesReady(); return true;`); await win.waitFor(".overlay .dialog"); },
    assert: both(showsOwn(".dialog .dlg-head", `t('app.safety.filesReadyTitle')`), showsOwn(".dialog [data-a=ok]", `t('app.safety.filesReadyOk')`)) },
  afterConfirm("SHL-16c", `removeLibrary()`, { cover: "removeLibrary#removed" }, "app.lib.removed"),
  afterConfirm("SHL-16d", `filesReady()`, { cover: "filesReady#filesReadyDone" }, "app.safety.filesReadyDone"),

  // SHL-17: rename files, the plan and nothing to change
  rename("SHL-17a", PLAN, { layers: ST, assert: both(shows(".dialog #rn-list .opt"), showsOwn(".dialog #rn-go", `tn('common.rename.go', 3)`)) }),
  rename("SHL-17b", `[]`, { assert: both(showsOwn(".dialog .empty", `t('common.rename.noneTitle')`), async (win) => (await ask(win, `document.querySelector('.dialog [data-a=go]').disabled`)) || "the rename button is not disabled") }),

  // SHL-18: the menu under a "Needs tags" label
  { id: "SHL-18a", kind: "menu", profile: "typical", layers: ST, covers: ["tagMenu"], leave: home,
    async enter(win) {
      await win.js(`go('have'); const e = document.querySelector('[onclick*="tagMenuRow"]'); if (!e) throw new Error('no row has a Needs tags label'); e.scrollIntoView({ block: 'center' });
        e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`);
    },
    assert: both(showsOwn(".menu", `t('common.tagOne.now')`), showsOwn(".menu", `t('common.tagOne.prepare')`)) },
];

module.exports = { states, news, clickJs };
