/* The sidebar and its menus (SHL-01 to SHL-06): the playlist card, the status line, the appearance and
 * playlist menus, the update card. A sidebar state is a `part` cropped to `.sidebar`, because the page
 * behind it is not what the state is about. */
"use strict";
const { RELEASES_APIS } = require("../../routes");
const { clickJs } = require("../../scenario-lib");
const { CM, ST, sidebarShows, ask, home, calm, LONGEST_ROOT, closeAll, shows, both } = require("./lib");

const sidebar = (id, o) => ({ id, kind: "part", profile: "typical", layers: CM, crop: ".sidebar", leave: home, ...o });
const GO_MISSING = `if (PAGE !== 'missing') go('missing');`;

// ---- SHL-02: the status line ----
/** assert: the status line says what the page's own text `expr` says; `err` is its red mark */
const statusIs = (expr, err) => async (win) => {
  const r = await sidebarShows("#sb-status", await ask(win, expr))(win);
  if (r !== true) return r;
  const red = await ask(win, `document.getElementById('sb-status').classList.contains('err')`);
  return red === !!err || `the status line is ${red ? "" : "not "}red`;
};
/** the playlist was checked again: the status line is how the page left it */
const statusBack = `LAST_ERR = ''; DATA.link_missing = false; setCheckedStatus(); return true;`;
async function statusLeave(win) { await calm(win); await win.js(statusBack); await home(win); }

// ---- SHL-03: the playlist card ----
/** the collection roots as the card shows them; `leave` puts the real ones back */
const roots = (set) => async (win) => {
  await win.js(`window.__shlRoots = DATA.collection.roots; DATA.collection = { ...DATA.collection, roots: ${set} }; renderSidebar(); return true;`);
};
async function rootsLeave(win) {
  await win.js(`if (window.__shlRoots) { DATA.collection = { ...DATA.collection, roots: window.__shlRoots }; window.__shlRoots = null; } renderSidebar(); return true;`);
  await home(win);
}
const dirIs = (expr) => async (win) => sidebarShows("#lib-dir", await ask(win, expr))(win);
/** Windows paths are typed strings put into the view (a Mac cannot build them); every one goes to the page as JSON */
const WIN_FIRST = "C:\\Users\\you\\Music\\Trance";
const WIN_ROOTS = JSON.stringify([{ path: WIN_FIRST, subfolders: false }, { path: "D:\\DJ Music\\Bandcamp purchases", subfolders: true }]);
const UNC_FIRST = "\\\\nas-studio\\shares\\dj-library\\" + Array.from({ length: 9 }, (_, i) => `Resident Sets ${2018 + i} (Peak Hour and After Hours)`).join("\\") + "\\Warm Up";
const UNC_ROOTS = JSON.stringify([{ path: UNC_FIRST, subfolders: false }, { path: "E:\\Archive", subfolders: false }]);

// ---- SHL-06: the update card ----
/** the next patch version: always newer than the running one, whatever it is */
const NEXT_VERSION = `const v = APP.version.split('.'); v[2] = String(Number(v[2]) + 1); return v.join('.');`;
/** a release feed answer; assets for every platform, the page picks the one of its own */
const release = (v, assets) => () => ({ json: { tag_name: "v" + v, name: v, html_url: `https://github.com/Banneh/dj-hq/releases/tag/v${v}`, body: "", assets } });
const ASSETS = (v) => ["mac-arm64.dmg", "mac-x64.dmg", "Setup.exe", "AppImage"].map((k) => ({
  name: k === "Setup.exe" ? `DJ-HQ-Setup-${v}.exe` : k === "AppImage" ? `DJ-HQ-${v}.AppImage` : `DJ-HQ-${v}-${k}`,
  browser_download_url: `https://github.com/Banneh/dj-hq/releases/download/v${v}/${k}` }));
const updateLeave = async (win) => {
  await win.js(`if (UPD_POLL) { clearInterval(UPD_POLL); UPD_POLL = null; } UPDATE = null; APP.updater = false; renderUpdate(); return true;`);
  await calm(win);
  await home(win);
};
/** a release the page finds on its own (the update check without the packaged updater) */
const found = (assets) => async (win) => {
  const v = await win.js(NEXT_VERSION);
  win.route("GET " + RELEASES_APIS[0], release(v, assets ? ASSETS(v) : []));
  await win.js(`await checkForUpdates(); return true;`);
};
/** the app's own update (the packaged updater): its state is what `POST /api/update/check` says */
const updater = (state, percent) => async (win) => {
  const v = await win.js(NEXT_VERSION);
  win.route("POST /api/update/check", () => ({ json: { supported: true, state, version: v, percent } }));
  win.route("GET /api/update", () => ({ json: { supported: true, state, version: v, percent } }));
  await win.js(`APP.updater = true; await checkForUpdates(); return true;`);
};
const cardShows = (expr, sel) => async (win) => {
  const r = await sidebarShows("#sb-update", await ask(win, expr))(win);
  if (r !== true || !sel) return r;
  return sidebarShows(`#sb-update ${sel}`)(win);
};

const states = [
  // SHL-01a is ported: the sidebar on a normal day (the one frame of the control layer, the palettes, the focus ring, the Windows layout)
  sidebar("SHL-01a", { layers: ["core", "min", "control", "stress", "stress-min", "palettes", "focus", "plain-titlebar"], covers: ["renderSidebar"],
    async enter(win) { await win.js(`go('missing'); return true;`); },
    async assert(win) { return both(async (w) => (await ask(w, `PAGE === 'missing'`)) || "page missing is not shown", shows(".sidebar #nav"))(win); } }),

  // SHL-02: the status line under the navigation
  sidebar("SHL-02a", { covers: ["setStatus"], leave: statusLeave,
    async enter(win) { await win.js(`${GO_MISSING} setStatus(() => t('app.status.checking')); return true;`); },
    assert: statusIs(`t('app.status.checking')`, false) }),
  sidebar("SHL-02b", { covers: ["setCheckedStatus"], leave: statusLeave,
    async enter(win) { await win.js(`${GO_MISSING} setCheckedStatus({ unreadable: 2 }); return true;`); },
    assert: statusIs(`t('app.status.checked', { time: fmtTime(LAST_OK) }) + ' · ' + tn('app.status.unreadable', 2)`, false) }),
  sidebar("SHL-02c", { covers: ["refreshPlaylist"], leave: statusLeave,
    async enter(win) {
      win.route("POST /api/refresh", () => ({ json: { error: "SoundCloud did not answer (HTTP 503)" } }));
      await win.js(`${GO_MISSING} await refreshPlaylist({ manual: true }); return true;`);
    },
    assert: statusIs(`t('app.status.failedAfter', { time: fmtTime(LAST_OK), msg: errText(LAST_ERR) })`, true) }),
  sidebar("SHL-02d", { covers: ["refreshPlaylist"], leave: statusLeave,
    async enter(win) { await win.js(`${GO_MISSING} DATA.link_missing = true; render(); await refreshPlaylist(); return true;`); },
    assert: statusIs(`t('app.safety.linkMissingStatus')`, false) }),

  // SHL-03: the playlist card, one folder or several
  sidebar("SHL-03a", { layers: ST, covers: ["renderSidebar"], leave: rootsLeave,
    async enter(win) { await win.js(`${GO_MISSING} return true;`); await roots(`[{ path: ${LONGEST_ROOT}, subfolders: false }]`)(win); },
    assert: dirIs(`shortPath(${LONGEST_ROOT})`) }),
  sidebar("SHL-03b", { layers: ST, covers: ["renderSidebar"], leave: rootsLeave,
    async enter(win) { await win.js(`${GO_MISSING} return true;`); },
    async assert(win) {
      const more = await ask(win, `DATA.collection.roots.length > 1 ? t('app.lib.dirMore', { dir: shortPath(DATA.collection.roots[0].path), n: I18N.num(DATA.collection.roots.length - 1) }) : null`);
      return more ? sidebarShows("#lib-dir", more)(win) : "the playlist has one folder only";
    } }),
  sidebar("SHL-03c", { covers: ["renderSidebar"], leave: rootsLeave,
    async enter(win) { await win.js(`${GO_MISSING} return true;`); await roots(WIN_ROOTS)(win); },
    assert: dirIs(`t('app.lib.dirMore', { dir: shortPath(${JSON.stringify(WIN_FIRST)}), n: I18N.num(1) })`) }),
  sidebar("SHL-03d", { covers: ["renderSidebar"], leave: rootsLeave,
    async enter(win) { await win.js(`${GO_MISSING} return true;`); await roots(UNC_ROOTS)(win); },
    assert: dirIs(`t('app.lib.dirMore', { dir: shortPath(${JSON.stringify(UNC_FIRST)}), n: I18N.num(1) })`) }),

  // SHL-04 and SHL-05: the two menus at the foot of the sidebar
  { id: "SHL-04a", kind: "menu", profile: "typical", layers: [...CM, "focus"], covers: ["libraryMenu"],
    async enter(win) { await win.js(`${GO_MISSING} ${clickJs("#btn-libmenu")} return true;`); },
    assert: both(shows(".menu .menu-label", "DJ HQ"), shows(".menu .menu-item.danger")), leave: home },
  { id: "SHL-05a", kind: "menu", profile: "typical", layers: [...CM, "palettes"], covers: ["themeMenu"],
    async enter(win) { await win.js(`${GO_MISSING} ${clickJs("#btn-theme")} return true;`); },
    async assert(win) { return both(shows(".menu .menu-label"), shows(".menu .menu-item.checked"), (w) => shows(".menu", w && "Cue")(w))(win); }, leave: home },

  // SHL-06: the update card
  sidebar("SHL-06a", { layers: [...CM, "palettes"], covers: ["renderUpdate"], leave: updateLeave, enter: found(true),
    assert: cardShows(`t('app.update.download', { version: UPDATE.version })`, "a.btn-primary") }),
  sidebar("SHL-06b", { covers: ["renderUpdate"], leave: updateLeave, enter: found(false),
    assert: cardShows(`t('app.update.openPage')`, "a.btn-primary") }),
  sidebar("SHL-06c", { covers: ["updShow"], leave: updateLeave, enter: updater("downloading", 42),
    assert: cardShows(`t('app.update.downloading', { percent: 42 })`, ".upd-bar") }),
  sidebar("SHL-06d", { covers: ["updShow"], leave: updateLeave, enter: updater("ready", 100),
    assert: cardShows(`t('app.update.restart')`, "button.btn-primary") }),
];

module.exports = { states, closeAll };
