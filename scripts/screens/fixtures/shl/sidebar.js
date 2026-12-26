/* The sidebar and its menus (SHL-01 to SHL-06): the playlist card, the status line, the appearance and
 * playlist menus, the update card. A sidebar state is a `part` cropped to `.sidebar`, because the page
 * behind it is not what the state is about. */
"use strict";
const { RELEASES_APIS } = require("../../routes");
const { clickJs, WHOLE_COLLECTION, OWN_VIEW } = require("../../scenario-lib");
const { CM, ST, sidebarShows, ask, home, calm, LONGEST_ROOT, closeAll, shows, both } = require("./lib");

const sidebar = (id, o) => ({ id, kind: "part", profile: "typical", layers: CM, crop: ".sidebar", leave: home, ...o });
const GO_MISSING = `if (PAGE !== 'missing') go('missing');`;

// ---- SHL-02: the status line ----
/** assert: the status line says what the page's own text `expr` says, in its tone ('' neutral, 'green',
 *  'amber', 'red'); in the narrow window (no status line) a control for the playlist's status is on screen */
const statusIs = (expr, tone) => async (win) => {
  const r = await sidebarShows("#sb-status", await ask(win, expr))(win);
  if (r !== true) return r;
  const got = await ask(win, `(['green', 'amber', 'red'].find(x => document.getElementById('sb-status').classList.contains('tone-' + x)) || '')`);
  if (got !== (tone || "")) return `the status line's tone is "${got}", not "${tone || ""}"`;
  return (await ask(win, `innerWidth > 1040 || !!shownOf('[data-stat="pl"]')`)) || "the narrow window shows no control for the playlist's status";
};
/** the playlist was checked again: the status line is how the page left it */
const statusBack = `DATA.link_missing = false; Object.assign(freshOf(DATA.active), { ok: Date.now(), err: '', unread: 0 }); paintStatus(); return true;`;
async function statusLeave(win) {
  const h = win.held("POST /api/refresh"); if (h) h.releaseAll();
  await calm(win); await win.js(statusBack); await home(win);
}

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

// ---- the whole collection ----
const wholeShown = async (win) => (await ask(win, `PAGE === 'collection' && document.getElementById('lib').value === '__all'
  && document.querySelector('.lib-progress').hidden && document.getElementById('lib-sub').textContent === tn('app.lib.allSub', DATA.local_count)
  && !document.querySelector('.nav-item[data-page="missing"]') && !document.querySelector('.nav-item[data-page="all"]')`)) || "the sidebar is not in the whole collection";
/** the card's switch has "Whole collection" pressed, and the select row (it would repeat the name) is gone */
const switchOnAll = async (win) => (await ask(win, `document.querySelector('#lib-scope [data-scope="all"]').getAttribute('aria-pressed') === 'true' && document.querySelector('.lib-row').hidden`)) || "the switch does not press Whole collection with the select row hidden";
async function wholeLeave(win) { await win.js(OWN_VIEW); await home(win); }

// ---- SHL-06: the update card ----
/** the next patch version: always newer than the running one, whatever it is */
const NEXT_VERSION = `const v = APP.version.split('.'); v[2] = String(Number(v[2]) + 1); return v.join('.');`;
/** a release feed answer; assets for every platform, the page picks the one of its own */
const release = (v, assets) => () => ({ json: { tag_name: "v" + v, name: v, html_url: `https://github.com/Banneh/dj-hq/releases/tag/v${v}`, body: "", assets } });
const ASSETS = (v) => ["mac-arm64.dmg", "mac-x64.dmg", "Setup.exe"].map((k) => ({
  name: k === "Setup.exe" ? `DJ-HQ-Setup-${v}.exe` : `DJ-HQ-${v}-${k}`,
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
/** assert: the card is the one row of an action and the x, and the action's tooltip holds `expr` */
const oneRow = (expr) => async (win) => (await ask(win, `(() => { const box = document.getElementById('sb-update'); if (!box.getClientRects().length) return true;   // the narrow window: the strip's button
  const row = box.firstElementChild, act = box.querySelector('[data-stat="upd"]');
  return box.children.length === 1 && row.classList.contains('row1') && row.children.length === 2 && act.scrollWidth <= act.clientWidth && act.getBoundingClientRect().height <= 46 && act.title.includes(${expr}); })()`)) || "the card is not one row with its texts in the tooltip, or its label is cut";
/** assert: the foot's icon buttons keep their 28 px and all lie inside the sidebar */
const footFits = async (win) => (await ask(win, `(() => { if (innerWidth <= 1040) return true; const right = document.querySelector('.sb-foot').getBoundingClientRect().right;
  return [...document.querySelectorAll('.sb-row .btn-icon')].every((b) => { const r = b.getBoundingClientRect(); return r.width === 28 && r.right <= right + .5; }); })()`)) || "a button at the foot of the sidebar shrank or is cut off";
const cardShows = (expr, sel) => async (win) => {
  const r = await sidebarShows("#sb-update", await ask(win, expr))(win);
  if (r !== true || !sel) return r;
  return sidebarShows(`#sb-update ${sel}`)(win);
};

const states = [
  // SHL-01a is ported: the sidebar on a normal day (the one frame of the control layer, the palettes, the focus ring, the Windows layout)
  sidebar("SHL-01a", { layers: ["core", "min", "control", "stress", "stress-min", "palettes", "focus", "plain-titlebar"], covers: ["renderSidebar"],
    async enter(win) { await win.js(`go('missing'); return true;`); },
    async assert(win) { return both(async (w) => (await ask(w, `PAGE === 'missing'`)) || "page missing is not shown", shows(".sidebar #nav"),
      async (w) => (await ask(w, `document.querySelector('#lib-scope [data-scope="pl"]').getAttribute('aria-pressed') === 'true'`)) || "the switch does not press Playlist")(win); } }),

  // the whole collection: the switcher's first entry, a folder for the artwork, no bar, no playlist pages
  sidebar("SHL-03e", { covers: [], leave: wholeLeave,
    async enter(win) { await win.js(`${GO_MISSING} ${WHOLE_COLLECTION} render(); return true;`); },
    assert: both(wholeShown, switchOnAll) }),
  // no playlist at all, after a first run finished without one (before that the wizard shows): the app shows its
  // usual shell, on Collection
  { id: "SHL-03f", kind: "page", profile: "typical", layers: CM, covers: [],
    async leave(win) { await win.js(`if ('__shlDone' in window) { PREFS.setupDone = window.__shlDone; delete window.__shlDone; } return true;`); await wholeLeave(win); },
    async enter(win) { await win.js(`${GO_MISSING} ${WHOLE_COLLECTION} window.__shlDone = PREFS.setupDone; PREFS.setupDone = true; DATA.libraries = []; render(); return true;`); },
    assert: both(wholeShown, async (win) => (await ask(win, `!document.getElementById('app').hidden && document.getElementById('welcome').hidden`)) || "the welcome screen is shown",
      async (win) => (await ask(win, `document.getElementById('lib-scope').hidden`)) || "the switch is shown with no playlist to switch to") },

  // SHL-02: the status line under the navigation
  // the fetch in flight (its answer held): "Fetching playlist…", neutral; a second press sends no second request
  sidebar("SHL-02a", { covers: ["paintStatus"], leave: statusLeave,
    async enter(win) {
      const h = win.hold("POST /api/refresh");
      await win.js(`${GO_MISSING} refreshPlaylist({ manual: true }); manualRefresh(); return true;`);
      await h.waitFor(1);
    },
    assert: both(statusIs(`t('app.fresh.fetching')`, ""),
      async (win) => win.held("POST /api/refresh").total === 1 || `${win.held("POST /api/refresh").total} refresh requests, not one`) }),
  // checked, with tracks SoundCloud didn't answer for: amber, the time and how many
  sidebar("SHL-02b", { covers: ["plStatus"], leave: statusLeave,
    async enter(win) { await win.js(`${GO_MISSING} Object.assign(freshOf(DATA.active), { ok: Date.now(), err: '', unread: 2 }); paintStatus(); return true;`); },
    assert: statusIs(`t('app.fresh.partial', { time: fmtTime(freshOf(DATA.active).ok), n: I18N.num(2) })`, "amber") }),
  // a refresh failed over saved data: red, the saved data stays
  sidebar("SHL-02c", { covers: ["refreshPlaylist"], leave: statusLeave,
    async enter(win) {
      win.route("POST /api/refresh", () => ({ json: { error: "SoundCloud did not answer (HTTP 503)" } }));
      await win.js(`${GO_MISSING} await refreshPlaylist({ manual: true }); return true;`);
    },
    assert: statusIs(`t('app.fresh.stale')`, "red") }),
  // a manual refresh answered with a view that is not ready: the toast says what the status line says (not
  // checked), never "refreshed", with a neutral mark, not the success check. The whole window, so the toast and
  // the line are in one picture
  { id: "SHL-02g", kind: "toast", profile: "typical", layers: CM, covers: ["refreshPlaylist"],
    routes: { "POST /api/refresh": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), ready: false } }) } },
    async enter(win) {
      await win.js(`${GO_MISSING} window.__shlData = DATA; await refreshPlaylist({ manual: true }); return true;`);
    },
    async assert(win) {
      const r = await ask(win, `(() => { const el = document.getElementById('toast'), s = plStatus(), ic = el.querySelector('.ic');
        return { show: el.classList.contains('show'), text: el.textContent, want: s.text, kind: s.kind, refreshed: t('app.status.refreshed'),
          info: el.classList.contains('info') && !el.classList.contains('err'), mark: ic ? ic.outerHTML : '', check: icon('checkCircle') }; })()`);
      if (!r.show) return "no toast";
      if (r.kind === "ok" || r.kind === "partial") return `the status line says the playlist was checked (${r.kind})`;
      if (r.text.includes(r.refreshed)) return `the toast says "${r.text}" over a playlist that was not checked`;
      if (!r.info || r.mark === r.check) return "the toast has the success mark over a playlist that was not checked";
      return r.text.includes(r.want) || `the toast says "${r.text}", the status line "${r.want}"`;
    },
    async leave(win) {
      await win.js(`if (window.__shlData) { DATA = window.__shlData; window.__shlData = null; render(); } return true;`);
      await win.tick(8000);
      await statusLeave(win);
    } },
  sidebar("SHL-02d", { covers: ["refreshPlaylist"], leave: statusLeave,
    async enter(win) { await win.js(`${GO_MISSING} DATA.link_missing = true; render(); await refreshPlaylist(); return true;`); },
    assert: statusIs(`t('app.fresh.linkMissing')`, "amber") }),
  // the whole window with a failed refresh and an update at once: the sidebar's line and card, or in the
  // narrow window the strip under the page head with both buttons on one line
  { id: "SHL-02e", kind: "page", profile: "typical", layers: [...CM, "zoom"], covers: ["paintStatus"], leave: async (win) => { await updateLeave(win); await statusLeave(win); },
    async enter(win) {
      win.route("POST /api/refresh", () => ({ json: { error: "SoundCloud did not answer (HTTP 503)" } }));
      await win.js(`${GO_MISSING} await refreshPlaylist(); return true;`);
      await found(true)(win);
      await calm(win);
    },
    async assert(win) {
      const r = await ask(win, `(() => { const pl = shownOf('[data-stat="pl"]'), up = shownOf('[data-stat="upd"]'), strip = document.getElementById('ph-strip');
        return { wide: innerWidth > 1040, pl: pl ? pl.textContent : null, up: !!up, stale: t('app.fresh.stale'), short: t('app.fresh.shortFailed'),
          oneLine: !strip.getClientRects().length || strip.getBoundingClientRect().height <= 40 }; })()`);
      if (r.pl == null) return "no control for the playlist's status is on screen";
      if (!r.pl.includes(r.wide ? r.stale : r.short)) return `the playlist's control says "${r.pl}"`;
      if (!r.up) return "no control for the update is on screen";
      return r.oneLine || "the strip takes more than one line";
    } },
  // "Playlist status" after the failed refresh: the reason and Try again; the focus is inside
  { id: "SHL-02f", kind: "popover", profile: "typical", layers: [...CM, "zoom", "focus"], covers: ["plStatusPop"], leave: statusLeave,
    async enter(win) {
      win.route("POST /api/refresh", () => ({ json: { error: "SoundCloud did not answer (HTTP 503)" } }));
      await win.js(`${GO_MISSING} await refreshPlaylist(); return true;`);
      await calm(win);
      await win.js(`shownOf('[data-stat="pl"]').click(); return true;`);
    },
    assert: both(shows(".pls-pop .pls-h"), shows(".pls-pop [data-a=fetch]"), shows(".pls-pop .pls-why", "HTTP 503"),
      async (win) => (await ask(win, `!!document.activeElement && !!document.activeElement.closest('.pls-pop')`)) || "the focus is not in the popover") },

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
    // the icon rail hides the switcher: the menu is where a playlist's page goes to the whole collection
    assert: both(shows(".menu .menu-label", "DJ HQ"), shows(".menu .menu-item.danger"),
      async (win) => (await win.js(`return [...document.querySelectorAll('.menu .menu-item')].some(b => b.textContent.trim() === t('app.lib.all'))`)) || "the menu has no Whole collection entry"), leave: home },
  { id: "SHL-05a", kind: "menu", profile: "typical", layers: [...CM, "palettes"], covers: ["themeMenu"],
    async enter(win) { await win.js(`${GO_MISSING} ${clickJs("#btn-theme")} return true;`); },
    async assert(win) { return both(shows(".menu .menu-label"), shows(".menu .menu-item.checked"), (w) => shows(".menu", w && "Cue")(w))(win); }, leave: home },

  // SHL-06: the update card
  sidebar("SHL-06a", { layers: [...CM, "palettes"], covers: ["renderUpdate"], leave: updateLeave, enter: found(true),
    assert: both(cardShows(`t('app.update.get', { version: UPDATE.version })`, "a.btn-primary"), oneRow(`t('app.update.directText')`)) }),
  sidebar("SHL-06b", { covers: ["renderUpdate"], leave: updateLeave, enter: found(false),
    assert: both(cardShows(`t('app.update.see', { version: UPDATE.version })`, "a.btn-primary"), oneRow(`t('app.update.pageText')`)) }),
  sidebar("SHL-06c", { covers: ["updShow"], leave: updateLeave, enter: updater("downloading", 42),
    assert: cardShows(`t('app.update.downloading', { percent: 42 })`, ".upd-bar") }),
  sidebar("SHL-06d", { covers: ["updShow"], leave: updateLeave, enter: updater("ready", 100),
    assert: both(cardShows(`t('app.update.install', { version: UPDATE.version })`, "button.btn-primary"), oneRow(`t('app.update.restart')`)) }),
  // the narrow window: the strip's update button opens "DJ HQ update", with the card's action and Not now
  { id: "SHL-06e", kind: "popover", profile: "typical", layers: ["zoom"], covers: ["updPop"], leave: updateLeave,
    async enter(win) { await win.js(`${GO_MISSING} return true;`); await found(true)(win); await calm(win); await win.js(`shownOf('[data-stat="upd"]').click(); return true;`); },
    assert: both(shows(".pls-pop .upd-body a.btn-primary"), shows(".pls-pop [data-a=later]"),
      async (win) => (await ask(win, `!!document.activeElement && !!document.activeElement.closest('.pls-pop')`)) || "the focus is not in the popover") },
  // a check asked for that failed: the card (the strip's button in the narrow window) says so and offers to try again
  { id: "SHL-06f", kind: "page", profile: "typical", layers: [...CM, "zoom"], covers: ["renderUpdate"], leave: updateLeave,
    async enter(win) {
      win.route("GET " + RELEASES_APIS[0], () => ({ status: 503, json: { message: "Service Unavailable" } }));
      if (RELEASES_APIS[1]) win.route("GET " + RELEASES_APIS[1], () => ({ status: 503, json: { message: "Service Unavailable" } }));
      await win.js(`${GO_MISSING} await checkForUpdates({ manual: true }); return true;`);
      await calm(win);
    },
    async assert(win) {
      const r = await ask(win, `({ wide: innerWidth > 1040, card: document.getElementById('sb-update').textContent, want: t('app.update.checkFailed'), up: !!shownOf('[data-stat="upd"]') })`);
      if (!r.up) return "no control for the update is on screen";
      return !r.wide || r.card.includes(r.want) || `the card says "${r.card.slice(0, 120)}"`;
    } },
  // the sidebar scrolled to its end with the update row shown: its middle fades at the top only
  sidebar("SHL-06g", { boot: "sc", layers: [...CM, "zoom"], covers: ["renderSidebar"], leave: async (win) => { await win.js(`document.getElementById('sb-scroll').scrollTop = 0; return true;`); await updateLeave(win); },
    async enter(win) {
      await win.js(`${GO_MISSING} return true;`);
      await found(true)(win);
      await calm(win);
      await win.js(`const el = document.getElementById('sb-scroll'); el.scrollTop = el.scrollHeight; return true;`);
      await win.tick(100);
    },
    assert: both(async (win) => (await ask(win, `(() => { const el = document.getElementById('sb-scroll'); return el.scrollTop > 0 && el.classList.contains('more-up') && !el.classList.contains('more-down'); })()`)) || "the sidebar is not scrolled to its end with the fade at the top", footFits) }),
];

module.exports = { states, closeAll };
