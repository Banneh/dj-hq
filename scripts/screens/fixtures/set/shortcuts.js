/* The shortcut editor (SET-12): the list, a key waiting for its press, a clash, a piano key waiting,
 * the warnings of a key and the swap question. Every key a state sets goes through the editor's own
 * handlers but never ends in a saved set: a press either clashes or is only asked about (the editor
 * saves through `setPref`, which would write the preferences of the run's server). The keys are
 * pressed as keydown events on the window, which is where the editor listens. */
"use strict";
const L = require("./lib");

/** page code: a keydown the editor's capture handler reads (the physical key `code`) */
const key = (code) => `window.dispatchEvent(new KeyboardEvent('keydown', { code: ${JSON.stringify(code)}, key: ${JSON.stringify(code)}, bubbles: true, cancelable: true }));`;
const OPEN = "openShortcuts();";
const click = (id) => `document.querySelector('.kb-dlg [data-id="${id}"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));`;

const editor = (id, covers, script, check, { layers = ["core", "min"], prep = "" } = {}) => ({
  id, kind: "dialog", profile: "typical", layers, covers,
  async enter(win) {
    await L.begin(win, { prep });
    await win.js(OPEN + "\n" + script + "\nreturn true;");
    await win.idle();
  },
  assert: async (win) => (await win.js(`return !!document.querySelector('.kb-dlg .kb-key') || 'the editor is not open'`)) === true ? check(win) : "the editor is not open",
  leave: async (win) => L.finish(win),
});
const has = (expr, why) => async (win) => (await win.js(`return !!(${expr}) || ${JSON.stringify(why)}`));

const states = [
  // Restore all defaults asks first; the changed key is set in the page only and taken back after the state
  {
    id: "SET-12h", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["kbAskResetAll"],
    async enter(win) {
      await L.begin(win);
      await win.js(`kbGet(''); window.__kb = KB.map; KB.map = Object.assign({}, KB.map, { 'app.search': 'KeyK' }); ${OPEN} return true;`);
      await win.idle();
      await win.js(L.press(".kb-dlg [data-reset-all]"));
      await win.idle();
    },
    assert: async (win) => (await win.js(`const a = document.activeElement; if (!a || !a.matches('.dialog [data-close]')) return 'Cancel does not have the focus';
      return document.body.textContent.includes(tn('shortcuts.reset.text', 1)) || 'the question is not asked'`)),
    async leave(win) { await L.finish(win); await win.js(`KB.map = window.__kb; delete window.__kb; return true;`); },
  },
  editor("SET-12a", ["openShortcuts"], "", has("document.querySelector('.kb-piano') && document.querySelectorAll('.kb-key').length > 20", "the list is not drawn"), { layers: ["core", "min", "focus"] }),
  // a key waits for its press
  editor("SET-12b", [], click("app.search"), has("document.querySelector('.kb-key.wait[data-id=\"app.search\"]')", "no key is waiting")),
  // Alt+Left is "previous in the queue"; Left is already "back" and "back" on Discover, and the two cannot swap
  editor("SET-12c", [], click("queue.prev") + key("ArrowLeft"), has("document.querySelector('.kb-msg') && KBE.msg.includes(kbLabel('player.back'))", "no clash is said")),
  // a piano key waits for its letter
  editor("SET-12d", [], click("note.0"), has("document.querySelector('.kb-pk.wait[data-id=\"note.0\"]')", "no piano key is waiting")),
  // a key another system keeps for itself (Alt+F4): the mark in the list, and its words in the foot after a click on it
  editor("SET-12e", [], "document.querySelector('.kb-dlg [data-warn=\"piano.octDown\"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));",
    has("document.querySelector('.kb-msg-warn')", "no warning is said"),
    { prep: "PREFS.keys = { $v: 2, 'piano.octDown': 'Alt+F4' }; KB.map = null; return true;" }),
  // a key that another action has: the question whether the two swap
  editor("SET-12f", [], click("dc.add") + key("KeyL"), has("document.querySelector('.kb-ask')", "no swap question")),
  // a set saved before Remove existed, with Shift+A for Like: Remove has no key, an empty cap to click
  editor("SET-12g", [], "document.querySelector('.kb-dlg [data-id=\"dc.remove\"]').scrollIntoView({ block: 'center' });",
    has(`kbGet('dc.remove') === '' && (() => { const k = document.querySelector('.kb-dlg [data-id="dc.remove"]'); if (!k) return false;
      const r = k.getBoundingClientRect(); let s = k.parentElement; while (s && s.scrollHeight <= s.clientHeight) s = s.parentElement;
      const v = (s || document.documentElement).getBoundingClientRect();
      return r.height > 0 && r.top >= Math.max(v.top, 0) && r.bottom <= Math.min(v.bottom, innerHeight); })()`, "Remove has a key or is not in view"),
    { prep: "PREFS.keys = { $v: 2, 'dc.like': 'Shift+KeyA' }; KB.map = null; return true;" }),
];

module.exports = { states, missing: [] };
