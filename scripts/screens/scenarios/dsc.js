/* Discover (group dsc). The soundcloud.com view is native and needs a sign-in: the frames show the
 * app's bar over a stand-in, and /api/sc/* is answered here as a signed-in account. The boot `sc`
 * answers GET /api/app as the desktop app would (a SoundCloud view is there). */
"use strict";
const { closeAll, shows, both, settled } = require("../scenario-lib");
const { art } = require("../profiles");

/** a track from outside the sample playlist, and one of it */
const OUTSIDE = { id: 900101, url: "https://soundcloud.com/rook-finch/velvet-hours", title: "Velvet Hours", user: "Rook & Finch", dur: 363, art: art("RF", 232) };
const OWN = { id: 900003, url: "https://soundcloud.com/velour-static/sirens-over-lisbon-club-edit", title: "Sirens Over Lisbon (Club Edit)", user: "Velour Static", dur: 425, art: art("VS", 198) };
const now = (t, inPl) => ({ playing: true, url: t.url, title: t.title, artist: t.user, in_playlist: inPl, liked: false, pos: 84, track: { ...t } });
const status = (t, inPl) => ({ available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false,
  url: "https://soundcloud.com/discover", now: now(t, inPl), start: null });

/** the frame under the native view: a stand-in (the app takes the view away while a menu is open) */
const STAND_IN = `const f = document.getElementById('dc-frame');
  if (f) f.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-3);font-size:15px"><b>soundcloud.com</b></div>';
  return true;`;
const press = (id) => `document.getElementById('${id}').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); return true;`;

const discover = (t, inPl) => async (win) => {
  win.route("POST /api/sc/status", () => ({ json: status(t, inPl) }));
  await win.js(`go('discover'); return true;`);
  await win.tick(3000);
  await win.js(STAND_IN);
};

module.exports = {
  contract: 1,
  group: { id: "dsc", title: "Discover and Likes" },
  boots: {
    sc: {
      routes: {
        "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
        "POST /api/sc/status": () => ({ json: { available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false, url: "https://soundcloud.com/discover", now: null, start: null } }),
        "POST /api/sc/*": () => ({ json: { ok: true } }),
      },
    },
  },
  setupDocument: settled,
  states: [
    { id: "DSC-03a", kind: "page", profile: "typical", layers: ["core", "min"], boot: "sc", covers: ["page:discover", "dcRenderBar"],
      enter: discover(OUTSIDE, false), assert: shows("#dc-bar", "Velvet Hours"), leave: closeAll },
    { id: "DSC-04a", kind: "menu", profile: "typical", layers: ["core", "min"], boot: "sc", covers: ["dcMore"],
      async enter(win) { await discover(OWN, true)(win); await win.js(press("dc-more")); await win.js(STAND_IN); },
      assert: both(shows("#dc-bar", "Sirens Over Lisbon"), shows(".menu")), leave: closeAll },
    { id: "DSC-05a", kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: ["dcKeysPop"],
      async enter(win) { await discover(OUTSIDE, false)(win); await win.js(press("dc-keys")); },
      assert: shows(".menu, .popover, .pop"), leave: closeAll },
  ],
  missing: [],
};
