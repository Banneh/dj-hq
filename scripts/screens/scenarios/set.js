/* Settings (group set): the page and its sections, every card, every dialog and toast it opens, the
 * shortcut editor and the export and import of the setup. The states live in modules under
 * scripts/screens/fixtures/set/, one per area; this file only puts them together.
 *
 * Almost every control of Settings saves at once, so a state never toggles one: it sets the view in the
 * page (and gives it back in `leave`) or answers the call itself with a state route. Boots: `default`;
 * `sc` (the desktop app's SoundCloud view is there, so the account and link cards are drawn); `access`
 * (the access key card is drawn); `tidal` (the desktop app has the TIDAL login: its card is drawn). */
"use strict";
const { settled } = require("../scenario-lib");
const L = require("../fixtures/set/lib");

/** the status the page's SoundCloud poll gets: signed in */
const SC_IN = { available: true, signed_in: true, me: { id: 1, username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false,
  url: "https://soundcloud.com/discover", now: null, start: null };
/** the login state the page asks TIDAL's route for at the start: not connected (a state sets its own answer) */
const TD_NONE = { available: true, state: "none", kept: true };
const withApp = (extra) => ({ transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), ...extra } }) });

const modules = ["pages", "cards", "dialogs", "aiff", "shortcuts", "config"].map((m) => require("../fixtures/set/" + m));
const BOOT_RANK = { sc: 1, access: 2, tidal: 3 };   // states of one boot run together: a new boot is a new document
const states = modules.flatMap((m) => m.states).map((s, i) => [s, i]).sort((a, b) => (BOOT_RANK[a[0].boot] || 0) - (BOOT_RANK[b[0].boot] || 0) || a[1] - b[1]).map((x) => x[0]);
const missing = modules.flatMap((m) => m.missing || []);

module.exports = {
  contract: 1,
  group: { id: "set", title: "Settings" },
  boots: {
    sc: { routes: { "GET /api/app": withApp({ sc: true }), "POST /api/sc/status": () => ({ json: SC_IN }), "POST /api/sc/*": () => ({ json: { ok: true } }) } },
    access: { routes: { "GET /api/app": withApp({ access: { on: false } }) } },
    // the desktop app with the TIDAL login machinery: the card and the picker are drawn
    tidal: { routes: { "GET /api/app": withApp({ tidal: true }), "POST /api/tidal/status": () => ({ json: TD_NONE }) } },
  },
  setupDocument: settled,
  async setupRun(run) { L.setRun(run); },
  states,
  missing,
};
