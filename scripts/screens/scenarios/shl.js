/* Sidebar, header and shared parts (group shl). The states live in scripts/screens/fixtures/shl/:
 *   sidebar.js  the playlist card, the status line, the two menus, the update card   (SHL-01 to SHL-06)
 *   panels.js   Tasks, the guide, search, the player, the toasts                     (SHL-07 to SHL-11)
 *               and the Notifications panel                                         (SHL-19)
 *   notes.js    the data notes above a page, "Folder is gone"                        (SHL-12, SHL-13)
 *   dialogs.js  What's new, history, confirmations, rename, the tag menu             (SHL-14 to SHL-18)
 * Nothing here writes: the writes a page makes by itself (preferences) are answered here, the ones a state
 * triggers (undo, remove, rename) by the state. Two boots: `sc` (the desktop app with a SoundCloud view,
 * which adds Discover and Likes to the sidebar) and `news` (the last seen version is the one before). */
"use strict";
const { closeAll, settled } = require("../scenario-lib");
const sidebar = require("../fixtures/shl/sidebar");
const panels = require("../fixtures/shl/panels");
const notes = require("../fixtures/shl/notes");
const dialogs = require("../fixtures/shl/dialogs");
const { CM } = require("../fixtures/shl/lib");

/** the version before the running one: the dialog after an update lists the running one only */
function lastSeen() {
  const [a, b, c] = require("../../../package.json").version.split(".").map((n) => parseInt(n, 10) || 0);
  return c > 0 ? `${a}.${b}.${c - 1}` : b > 0 ? `${a}.${b - 1}.0` : `${a - 1}.0.0`;
}

/** the account of the Discover view, signed in, with nothing playing */
const SC_IDLE = { available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false, url: "https://soundcloud.com/discover", now: null, start: null };

module.exports = {
  contract: 1,
  group: { id: "shl", title: "Sidebar, header, shared parts" },
  boots: {
    sc: {
      routes: {
        "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
        "POST /api/sc/status": () => ({ json: SC_IDLE }),
        "POST /api/sc/likes": () => ({ json: { tracks: [], total: 0, have: 0, missing: 0 } }),
        "POST /api/sc/*": () => ({ json: { ok: true } }),
      },
    },
    news: {
      routes: { "GET /api/prefs": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), newsSeen: lastSeen() } }) } },
    },
  },
  // the page saves a preference now and then (the version whose news was seen, a dismissed update): never to the sandbox
  routes: { "POST /api/prefs": () => ({ json: {} }) },
  async setupDocument(win) {
    await settled(win);
    // on the broken data the dialog of a folder that is gone opens by itself on the first document: the states ask for it themselves
    if (win.profile === "broken") await closeAll(win);
  },
  states: [
    ...sidebar.states,
    ...panels.states,
    ...notes.states,
    ...dialogs.states,
    ...notes.brokenStates,
    ...panels.scStates,
    // the list after an update (SHL-14c): a boot whose preferences say an older version was seen last; the dialog opens by itself
    { id: "SHL-14c", kind: "dialog", profile: "typical", layers: CM, covers: ["maybeShowNews"], boot: "news",
      async enter(win) { await win.waitFor(".overlay .dialog .nw"); },
      async assert(win) {
        const r = await win.js(`const h = document.querySelector('.overlay .dialog .dlg-head'); return { title: h && h.textContent, want: t('news.titleAfter', { version: APP.version }), n: document.querySelectorAll('.overlay .dialog .nw-ver').length };`);
        return (r.title && r.title.includes(r.want) && r.n > 0) || `the list after the update is not open (${JSON.stringify(r)})`;
      },
      async leave(win) { await closeAll(win); } },
  ],
  missing: [],
};
