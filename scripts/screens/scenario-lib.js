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

/** Tab and Shift+Tab around the summary of the <details> `sel` in the top dialog, with real key presses, each
 *  step checked on its own (a failed step throws): closed, Tab goes on to a control after the whole element and
 *  Shift+Tab comes back to the summary; Shift+Tab from the summary goes to a control before it (or, when the
 *  summary is the first stop, round to the dialog's end) and Tab comes back; Enter opens it, Tab goes to the
 *  first control inside it (when it holds one) and Shift+Tab comes back. Ends open, the focus on the summary */
async function tabAroundSummary(win, sel) {
  const step = async (what, expr) => {
    const r = await win.js(`let ok = false; try { ok = !!(${expr}); } catch (e) { ok = false; }
      const a = document.activeElement; return { ok, at: a ? a.tagName.toLowerCase() + (a.id ? '#' + a.id : '') + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\\s+/).join('.') : '') + ' "' + (a.textContent || '').trim().slice(0, 40) + '"' : 'none' };`);
    if (!r.ok) throw new Error(`${sel}: ${what} (the focus is on ${r.at})`);
  };
  const S = `document.querySelector(${JSON.stringify(sel)} + ' > summary')`, D = `document.querySelector(${JSON.stringify(sel)})`;
  const A = "document.activeElement", OV = "topOverlay()";
  // what the browser itself could focus in the dialog, in document order (an independent list: not the app's tabStops)
  const CAN = `[...${OV}.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')].filter((x) => !x.disabled && x.tabIndex >= 0 && x.getClientRects().length && !x.closest('[inert], [hidden], details:not([open]) > :not(summary)'))`;
  const BEFORE = (a, b) => `!!(${a}.compareDocumentPosition(${b}) & Node.DOCUMENT_POSITION_FOLLOWING)`;
  await win.js(`const d = ${D}; if (!d) throw new Error('no ${sel.replace(/'/g, "\\'")} in the dialog'); d.open = false; ${S}.focus(); return true;`);
  await step("the summary did not take the focus", `${A} === ${S}`);
  await win.press("Tab");
  await step("Tab from the closed summary did not go on to a control after it, in the dialog",
    `${OV}.contains(${A}) && ${A} !== ${S} && (${BEFORE(D, A)} && !${D}.contains(${A}) || ${CAN}.pop() === ${S} && ${A} === ${CAN}[0])`);
  await win.press("Shift+Tab");
  await step("Shift+Tab did not come back to the closed summary", `${A} === ${S}`);
  await win.press("Shift+Tab");
  await step("Shift+Tab from the summary did not go to a control before it, in the dialog",
    `${OV}.contains(${A}) && ${A} !== ${S} && (${BEFORE(A, S)} || ${CAN}[0] === ${S} && ${A} === ${CAN}.pop())`);
  await win.press("Tab");
  await step("Tab did not come back to the summary", `${A} === ${S}`);
  await win.press("Enter");
  await step("Enter on the summary did not open it", `${D}.open`);
  await win.idle();
  await win.press("Tab");
  await step("Tab from the open summary did not go to the first control inside it (or on after it)",
    `(() => { const inner = ${CAN}.filter((x) => ${D}.contains(x) && x !== ${S}); return inner.length ? ${A} === inner[0] : ${OV}.contains(${A}) && ${BEFORE(D, A)}; })()`);
  await win.press("Shift+Tab");
  await step("Shift+Tab did not come back to the open summary", `${A} === ${S}`);
}

module.exports = { closeAll, clickJs, onPage, shows, both, until, settled, page, tabAroundSummary, MARKS, stripMarks, NO_MARKS_JS };
