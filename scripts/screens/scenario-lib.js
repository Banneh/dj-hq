/* Small helpers for this repo's scenario files (scripts/screens/scenarios/*.js). Nothing here is part
 * of the scenario contract: an extra scenario file uses the `win` object alone. */
"use strict";

/** close menus, popovers and dialogs the way the user would (Escape), and leave no overlay behind */
async function closeAll(win) {
  await win.js(`for (let i = 0; i < 4 && document.querySelector('.overlay, .menu, .popover'); i++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (typeof closeMenu === 'function') closeMenu();
    }
    if (typeof endTour === 'function' && document.querySelector('.tour')) endTour();
    return true;`);
  return win.idle();
}

/** a click as the mouse makes it on the first element matching `sel` (its last one with last=true) */
const clickJs = (sel, last) => `const els = [...document.querySelectorAll(${JSON.stringify(sel)})]; const e = ${last ? "els.pop()" : "els[0]"};
  if (!e) throw new Error('nothing matches ${sel.replace(/'/g, "\\'")}'); e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window }));`;

/** the marks of no width the attribution render puts around each looked-up text (U+2060 to U+2064):
 *  a text compared with what the page shows drops them first, or the attribution render's assert fails */
const MARKS = /[\u2060-\u2064]/g;
const stripMarks = (s) => String(s == null ? "" : s).replace(MARKS, "");
/** the same in page code: `${NO_MARKS_JS} … noMarks(el.textContent)` */
const NO_MARKS_JS = "const noMarks = (s) => String(s == null ? '' : s).replace(/[\\u2060-\\u2064]/g, '');";

/** assert: a page is shown and its body has content */
const onPage = (name) => async (win) => (await win.js(`return PAGE === ${JSON.stringify(name)} && !!document.querySelector('#page-body') && document.querySelector('#page-body').textContent.trim().length > 0`)) || `page ${name} is not shown`;
/** assert: an element is on screen (and optionally holds a text) */
const shows = (sel, text) => async (win) => {
  const r = await win.js(`const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter(x => x.getClientRects().length).pop(); return e ? e.textContent : null`);
  if (r == null) return `${sel} is not on screen`;
  if (text && !stripMarks(r).includes(stripMarks(text))) return `${sel} does not hold "${text}"`;
  return true;
};
const both = (...checks) => async (win) => { for (const c of checks) { const r = await c(win); if (r !== true) return r; } return true; };

/** move the page clock in steps until `expr` holds in the page (work that polls on timers) */
async function until(win, expr, { step = 250, max = 30000 } = {}) {
  for (let t = 0; t <= max; t += step) {
    if (await win.js(`try { return !!(${expr}); } catch { return false; }`)) return true;
    await win.tick(step);
  }
  throw new Error(`until(${expr}) did not hold within ${max} ms of page time`);
}

/** every document of this repo's groups: a minute of page time, so the start-up refresh (which waits
 *  while the first Downloads scan is in flight) has run and the sidebar says the playlist was checked */
async function settled(win) { await win.tick(61000); }

/** a page state: go to `name`, assert it is shown */
const page = (id, name, extra = {}) => ({ id, kind: "page", profile: "typical", layers: ["core", "min"], covers: [`page:${name}`],
  async enter(win) { await win.js(`go(${JSON.stringify(name)}); return true;`); }, assert: onPage(name), leave: closeAll, ...extra });

module.exports = { closeAll, clickJs, onPage, shows, both, until, settled, page, MARKS, stripMarks, NO_MARKS_JS };
