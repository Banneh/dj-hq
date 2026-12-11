/* Helpers of the Settings states (group set): the snapshot of the page's view that every state takes
 * before it changes anything and gives back in `leave`, the card finder, the answers of the routes
 * a state fakes, and small assertions. Nothing here writes: a state answers every writing call itself. */
"use strict";
const path = require("path");
const { closeAll, shows, both } = require("../../scenario-lib");

/** the run of this worker (its profile's sandbox and the app's server), kept by `setupRun` */
let RUN = null;
const setRun = (r) => { RUN = r; };
const run = () => { if (!RUN) throw new Error("the set group has no run yet"); return RUN; };

/** the app's fresh view, read from the run's own server (nothing is written), with `patch` on top: the
 *  answer a faked writing call gives, so the page's `DATA = view` keeps working */
async function view(patch) { return { ...(await run().api("/api/rescan", {})), ...(patch || {}) }; }
/** a path inside the profile's sandbox, from the run's own folders */
const home = (...p) => path.join(run().sandbox.home, ...p);
const music = (...p) => path.join(run().sandbox.music, ...p);
const data = (...p) => path.join(run().sandbox.data, ...p);

const SAVE = `window.__set = { DATA: structuredClone(DATA), SC: structuredClone(SC), APP: structuredClone(APP), PREFS: structuredClone(PREFS),
    RBX: structuredClone(ST_RBX), AIFF: ST_AIFF, FRESH: Object.fromEntries(Object.entries(FRESH).map(([k, v]) => [k, { ...v, busy: null }])), click: HTMLAnchorElement.prototype.click };
  return true;`;
const RESTORE = `const s = window.__set; if (!s) return true;
  DATA = s.DATA; SC = s.SC; APP = s.APP; PREFS = s.PREFS; ST_RBX = s.RBX; ST_AIFF = s.AIFF; for (const k of Object.keys(FRESH)) delete FRESH[k]; Object.assign(FRESH, s.FRESH);
  ST_AIFF_ASKING = false; ST_RB_BUSY = false; KB.map = null; HTMLAnchorElement.prototype.click = s.click;
  CFG.imp = null; window.__set = null; render(); return true;`;

/** the start of a state: save the view, answer the state's routes, show Settings at the top, run `prep`
 *  (page code that sets the view) */
async function begin(win, { routes = {}, prep = "" } = {}) {
  await win.js(SAVE);
  for (const [k, h] of Object.entries(routes)) win.route(k, h);
  await win.js(`go('settings'); document.getElementById('page-body').scrollTop = 0; return true;`);
  await win.idle();
  if (prep) { await win.js(prep); await win.idle(); }
}
/** the end of a state: close what is open, let the dialogs leave (180 ms of page time), clear toasts
 *  (`toast`), give the view back */
async function finish(win, { toast = false } = {}) {
  await closeAll(win);
  await win.tick(300);
  if (toast) await win.tick(8000);
  await win.js(RESTORE);
  await win.idle();
}

/** page code: mark the card holding `has` (a selector) or titled `title` (a text key) with data-shot and
 *  put it at the top of the page body, for a `part` with crop "[data-shot]" */
const showCard = ({ has, title }) => `const want = ${title ? `t(${JSON.stringify(title)})` : "null"};
  const c = [...document.querySelectorAll('.st-card')].find(c => ${has ? `c.querySelector(${JSON.stringify(has)})` : `c.querySelector('h4, h3') && c.querySelector('h4, h3').textContent.trim() === want`});
  if (!c) throw new Error('no Settings card: ' + ${JSON.stringify(has || title)});
  document.querySelectorAll('[data-shot]').forEach(x => x.removeAttribute('data-shot'));
  c.setAttribute('data-shot', '1');
  const b = document.getElementById('page-body'); stTocLock();
  b.scrollTo({ top: b.scrollTop + c.getBoundingClientRect().top - b.getBoundingClientRect().top - 16, behavior: 'instant' });
  return true;`;
/** a card state's enter: begin, prep, show the card, let the index's lock (1.2 s of page time) run out */
const cardEnter = (card, opts) => async (win) => {
  await begin(win, opts);
  // the scroll event arrives with the next frame, while the index's lock holds (idle waits for two frames)
  await win.js(showCard(card));
  await win.idle();
  await win.tick(1300);
  // a poll that answered during that time may have drawn the page anew (the mark is gone): mark again
  if (!(await win.js(`return !!document.querySelector('[data-shot]')`))) { await win.js(showCard(card)); await win.idle(); await win.tick(1300); }
};
/** assert for a card: the marked card holds `has` (a selector) and, when given, the text a page expression gives */
const cardIs = (has, keyExpr) => async (win) => (await win.js(`const c = document.querySelector('[data-shot]'); if (!c) return 'no card is marked';
  if (!c.querySelector(${JSON.stringify(has)})) return 'the card has no ${has.replace(/'/g, "\\'")}';
  ${keyExpr ? `if (!c.textContent.replace(/\\s+/g, ' ').includes(String(${keyExpr}).replace(/<[^>]+>/g, ''))) return 'the card does not say ' + ${keyExpr};` : ""} return true;`));
const cardEnd = async (win) => finish(win);

/** the visible text of `sel` includes the text a page expression gives (`expr`, e.g. "t('settings.link.notChanged')") */
const says = (sel, expr) => async (win) => (await win.js(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length).pop();
  if (!e) return ${JSON.stringify(sel + " is not on screen")}; const want = String(${expr}).replace(/<[^>]+>/g, '');
  return e.textContent.replace(/\\s+/g, ' ').includes(want.replace(/\\s+/g, ' ')) || ${JSON.stringify(sel)} + ' does not say "' + want + '" but "' + e.textContent.replace(/\\s+/g, ' ').slice(0, 120) + '"';`));
const dialogSays = (expr) => says(".dialog", expr);
const toastSays = (expr) => says("#toast.show", expr);

/** click an element of the page (as the mouse does) */
const press = (sel) => `const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('nothing matches ${sel.replace(/'/g, "\\'")}');
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`;

/** the rekordbox card's status as the app answers `POST /api/rekordbox` with op "status" */
const rbx = (o) => ({ on: false, driver: true, db_found: true, db_path: "", running: false, pending: 0, renames: 0, waiting: 0, adds: 0, held: false, analysis: "ask", backup: null, last: null,
  sync: { min: 0, at: null, n: 0, error: null, copy: false }, ...o });
const rbxRoute = (o) => (req) => ((req.body && req.body.op) === "status" ? { json: rbx(o) } : { json: { error: "unexpected rekordbox call " + (req.body && req.body.op) } });

module.exports = { setRun, run, view, home, music, data, begin, finish, showCard, cardEnter, cardIs, cardEnd, says, dialogSays, toastSays, press, rbx, rbxRoute, closeAll, shows, both };
