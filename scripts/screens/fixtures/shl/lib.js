/* Helpers of the shl group (sidebar, header, shared parts): layer lists, asserts that read the page's own
 * texts, and the pieces several of its files share. Nothing here is part of the scenario contract. */
"use strict";
const { closeAll, shows, both } = require("../../scenario-lib");
const { CLOCK } = require("../../profiles");

/** every state: the two base layers; a state that shows tracks, files or paths adds the stress pair */
const CM = ["core", "min"];
const ST = ["core", "min", "stress", "stress-min"];

/** the sidebar is a narrow rail up to 1040 px (no status line, no update card, no folder line): there the
 *  element must exist and say it, on a wide window it must also be on screen */
const sidebarShows = (sel, text) => async (win) => {
  const r = await win.js(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return { none: true };
    return { text: e.textContent, wide: innerWidth > 1040, shown: e.getClientRects().length > 0 };`);
  if (r.none) return `${sel} is not in the page`;
  if (text && !String(r.text).includes(text)) return `${sel} does not hold "${text}" (it holds "${String(r.text).slice(0, 120)}")`;
  if (r.wide && !r.shown) return `${sel} is not on screen`;
  return true;
};

/** a value the page works out (a text of its own dictionary, a name from its data) */
const ask = (win, expr) => win.js(`return ${expr};`);

/** assert: an element on screen holds the text the page itself makes from `expr` */
const showsOwn = (sel, expr) => async (win) => shows(sel, await ask(win, expr))(win);

/** the page's current view, copied: a fake answer that has to look like the server's */
const VIEW = `JSON.parse(JSON.stringify(DATA))`;

/** a state's time: a moment of the profile's clock (the page clock starts there) minus `ms` */
const ago = (profile, ms) => CLOCK[profile] - ms;

/** close the page's own transient things and go back to the page the next state starts from */
async function home(win) {
  await closeAll(win);
  await win.js(`if (typeof closeGuide === 'function') closeGuide(true); if (PAGE !== 'missing') go('missing'); return true;`);
  return win.idle();
}

/** let the toasts of the state run out on the page clock, so the next state starts without one */
const calm = (win) => win.tick(8000);

/** the home folder the page shows its paths under, from the page's own collection roots (never typed) */
const HOME_OF = `(() => {
  const p = ((DATA.collection && DATA.collection.roots) || []).map(r => r.path).find(Boolean) || '';
  const m = /^(.*?)[\\\\/](?:Music|Library|Downloads)(?:[\\\\/]|$)/.exec(p);
  return m ? m[1] : p.replace(/[\\\\/][^\\\\/]*$/, '');
})()`;

/** the collection root with the longest path (the awkward one on the stress data, any on the others) */
const LONGEST_ROOT = `(((DATA.collection && DATA.collection.roots) || []).map(r => r.path).sort((a, b) => b.length - a.length)[0] || '')`;

module.exports = { CM, ST, sidebarShows, ask, showsOwn, VIEW, ago, home, calm, HOME_OF, LONGEST_ROOT, closeAll, shows, both };
