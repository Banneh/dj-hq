/* Helpers of group syn (sync between computers): the sync mock in the page, a fixture put in place,
 * and the small steps the states share. scripts/lib/sync-mock.js is read as it is and never changes. */
"use strict";
const fs = require("fs");
const path = require("path");
const { closeAll } = require("../../scenario-lib");

const MOCK = fs.readFileSync(path.join(__dirname, "..", "..", "..", "lib", "sync-mock.js"), "utf8");

/** the page's own home: the first collection folder without its Music tail (the mock's paths then
 *  agree with DATA, wherever the sandbox lies) */
const HOME_JS = String.raw`const root0 = ((DATA.collection && DATA.collection.roots) || [])[0];
  if (!root0) throw new Error('no collection folder in the view');
  const home = root0.path.replace(/[\\/]Music([\\/].*)?$/, '');`;

/** the mock's world answers the sync routes inside the page; the view's first two folders carry the
 *  mock's uids (the server's own would not match the mock's availability and folder lists) */
const fixtureJs = (name, page) => `
  document.querySelectorAll('.overlay').forEach(o => o.remove());
  ${HOME_JS}
  const m = SyncMock.create(${JSON.stringify(name)}, { home, version: APP.version });
  SyncMock.install(window, m, { uids: [m.uids.R1, m.uids.R2] });
  const mocked = window.fetch, UIDS = [m.uids.R1, m.uids.R2];
  window.fetch = async (input, init) => {
    const res = await mocked(input, init);
    if (!(res.headers.get('content-type') || '').includes('json')) return res;
    const j = await res.clone().json().catch(() => null);
    if (!j || typeof j !== 'object') return res;
    let changed = false;
    const put = roots => (Array.isArray(roots) ? roots : []).forEach((r, i) => { if (r && UIDS[i] && r.uid !== UIDS[i]) { r.uid = UIDS[i]; changed = true; } });
    if (j.collection && j.collection.roots) put(j.collection.roots);
    if (Array.isArray(j.roots) && j.files) put(j.roots);
    return changed ? new Response(JSON.stringify(j), { status: res.status, headers: { 'Content-Type': 'application/json' } }) : res;
  };
  window.__mock = m;
  clearTimeout(SYNC.timer);
  Object.assign(SYNC, { st: null, none: false, sig: '', mark: undefined, quiet: 0, due: false, viewCheck: false, later: {},
    avail: null, audio: null, extrasAt: 0, det: null, whatOpen: false, wiz: null, rev: null, audDlg: false });
  DATA = await api('/api/state');
  if (${JSON.stringify(page || "")} && PAGE !== ${JSON.stringify(page || "")}) go(${JSON.stringify(page || "")});
  await syncPoll();
  render();
  if (PAGE === 'settings' || PAGE === 'collection') syncPageShown();
  const body = document.getElementById('page-body'); if (body) body.scrollTop = 0;
  return true;`;

/** the sync routes answer from fixture `name` (the sync mock) and the page asks again from scratch,
 *  on `page`; what the mock answers never reaches the route filter */
async function fixture(win, name, page) {
  if ((await win.js(`return typeof SyncMock`)) === "undefined") await win.js(MOCK + "\n;return true;");
  await win.js(fixtureJs(name, page));
  await win.idle();
  if (page === "settings" || page === "collection") await win.waitFor("!!SYNC.avail");
  await win.idle();
}

/** every document of the group: a minute of page time as the other groups have it, then the mock */
async function setupDocument(win) {
  await win.tick(61000);
  await win.js(MOCK + "\n;return true;");
}

/** scroll the page so that `sel` is near the top */
const scrollTo = (win, sel) => win.js(`const el = document.querySelector(${JSON.stringify(sel)}), b = document.getElementById('page-body');
  if (el && b) b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - 16; return true;`);

/** the open dialog's body scrolled to its end */
const dialogEnd = (win) => win.js(`const b = document.querySelector('.dialog .dlg-body'); if (b) b.scrollTop = b.scrollHeight; return true;`);

/** assert: `expr` (page code) holds, else `msg` */
const check = (expr, msg) => async (win) => (await win.js(`try { return !!(${expr}); } catch (e) { return false; }`)) || msg;
/** assert: an element matching `sel` is on screen (and one of them holds the text of key `key`, when given) */
const has = (sel, key, vars) => check(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length)
  .some(e => ${key ? `e.textContent.includes(t(${JSON.stringify(key)}, ${JSON.stringify(vars || {})}))` : "true"})`, `${sel} is not on screen${key ? " with " + key : ""}`);
const both = (...checks) => async (win) => { for (const c of checks) { const r = await c(win); if (r !== true) return r; } return true; };

/** leave the page as it was found: the dialogs closed, the faked answers removed, the toast gone */
async function leave(win) {
  await win.js(`if (SYNC.wiz && SYNC.wiz.done) SYNC.wiz.done(null); if (SYNC.rev && SYNC.rev.done) SYNC.rev.done(null);
    document.querySelectorAll('[data-shot]').forEach(e => e.removeAttribute('data-shot'));
    if (window.__fetchOver) { window.fetch = window.__fetchOver; window.__fetchOver = null; }
    if (window.__data) { DATA = window.__data; window.__data = null; }
    return true;`);
  await closeAll(win);
  await win.js(`render(); return true;`);
  await win.tick(8000);
}

module.exports = { MOCK, fixture, setupDocument, scrollTo, dialogEnd, check, has, both, leave };
