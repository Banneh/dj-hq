/* Start and first run (group onb): the welcome screen and its field errors, the appearance menu, the
 * load error, the playlist that was not fetched yet, "Before we start", the tour, the "Add playlist"
 * dialog and the first frame before the data arrives.
 *
 * Every profile's prefs hold `tourDone: true`, so the tour never starts by itself: the states start it
 * and always end it in `leave`. The tour swaps in sample data (web/demo.js) and puts the real data back
 * in `endTour`. The page keeps its real data in `window.__data` while a state shows a changed view. */
"use strict";
const { closeAll, clickJs, shows, both } = require("../scenario-lib");

/** the view with no library, as a first run has it (the welcome screen shows by itself) */
const NO_LIBRARIES = `window.__data = DATA; DATA = { ...DATA, libraries: [], active: null, ready: false };`;
/** the view as it was, the app's own initial draft and the screen drawn again */
const RESTORE = `if (window.__data) DATA = window.__data; window.__data = null; WL_DRAFT = { dir: '', url: '' }; render(); return true;`;

/** the welcome screen, with the two fields filled in */
const welcome = (dir, url) => async (win) => {
  await win.js(`${NO_LIBRARIES} WL_DRAFT = { dir: ${JSON.stringify(dir)}, url: ${JSON.stringify(url)} }; render(); return true;`);
};
const restoreWelcome = async (win) => { await closeAll(win); await win.js(RESTORE); };

/** put `dir` and `url` into the fields of the form with the id prefix `p` and run the page's own check */
const validate = (root, p, dir, url) => `const form = document.querySelector('${root}');
  form.querySelector('#${p}-dir').value = ${JSON.stringify(dir)}; form.querySelector('#${p}-url').value = ${JSON.stringify(url)};
  return wlValidate(form, '${p}') === null;`;

/** a field error is on screen: its text is shown and the field is marked */
const fieldError = (id, key) => async (win) => {
  const r = await win.js(`const e = document.getElementById(${JSON.stringify(id + "-err")}); const f = document.getElementById(${JSON.stringify(id)});
    return { shown: !!e && !e.hidden && e.getClientRects().length > 0, text: e ? e.textContent.trim() : '', invalid: !!f && f.classList.contains('wl-invalid'), want: t(${JSON.stringify(key)}) }`);
  if (!r.shown) return `#${id}-err is not shown`;
  if (!r.invalid) return `#${id} is not marked invalid`;
  return r.text === r.want || `#${id}-err says "${r.text}", not ${key}`;
};

/** the library whose playlist was never fetched: the data is not ready (what `noData` is drawn for) */
const NOT_READY = `window.__data = DATA; DATA = { ...DATA, ready: false };`;
const noDataShown = async (win) => (await win.js(`return !!document.querySelector('#page-body .wl-nodata .empty') && DATA.ready === false`)) || "the no-data state is not shown";

/** a state of a profile with a long list of folders, as the `stress` layer shows it */
const WIN_INBOX = "\\\\nas01\\media-share\\DJ Music\\Incoming Downloads\\Unsorted From Friends And Labels 2026";
const WIN_ROOT = "C:\\Users\\dj\\Music\\DJ Collection\\Club Selections\\Warm Up And Peak Time Tools\\Extended Edits And Remasters 2024\\Vinyl Rips";

/** the setup screen ("Before we start"); on `stress` the folders are long Windows paths put into the view */
const setup = (bottom) => async (win) => {
  await win.js(`window.__data = DATA; SETUP = true;
    if (${JSON.stringify(win.profile === "stress")}) {
      const roots = ((DATA.collection && DATA.collection.roots) || []).map((r, i) => i === 0 ? { ...r, path: ${JSON.stringify(WIN_ROOT)} } : r);
      DATA = { ...DATA, settings: { ...(DATA.settings || {}), inbox_dir: ${JSON.stringify(WIN_INBOX)}, inbox_custom: true }, collection: { ...(DATA.collection || {}), roots } };
    }
    render(); return true;`);
  if (bottom) {
    await win.js(`const w = document.getElementById('welcome'); w.scrollTop = w.scrollHeight; return true;`);
    await win.tick(300);
  }
};
const leaveSetup = async (win) => {
  await win.js(`document.getElementById('welcome').scrollTop = 0; SETUP = false; if (window.__data) DATA = window.__data; window.__data = null; render(); return true;`);
};

/** the tour, started the way the welcome screen and the sidebar menu start it, at step `i` (0 based) */
const tourAt = (i) => async (win) => {
  await win.js(`go('missing'); startTour(); for (let k = 0; k < ${i}; k++) tourNext(); return true;`);
  await win.tick(600);
};
/** the card of step `id` at position `i` is on screen, with the sample data in place */
const tourStep = (id, i) => async (win) => {
  const r = await win.js(`return TOUR ? { i: TOUR.i, id: TOUR.steps[TOUR.i] && TOUR.steps[TOUR.i].id, demo: TOUR.demo, title: (document.querySelector('.tour-card h4') || {}).textContent || '' } : null`);
  if (!r) return "the tour is not running";
  if (r.i !== i || r.id !== id) return `the tour is at step ${r.i} (${r.id}), not ${i} (${id})`;
  if (!r.demo) return "the sample data is not in place";
  if (!r.title.trim()) return "the tour card has no title";
  return shows(".tour-card .tour-step")(win);
};
/** end the tour, let its overlay go, put the real data back */
const endTour = async (win) => {
  await win.js(`if (typeof endTour === 'function') endTour(); return true;`);
  await win.tick(500);
  await closeAll(win);
};

const STEPS = ["library", "missing", "status", "have", "new", "inbox", "extras", "prepare", "refresh", "guide", "end"];
const tourState = (id, i, extra = {}) => ({
  id, kind: "popover", profile: "typical", layers: ["core", "min"], covers: i === 0 ? ["startTour", "tourNext"] : [],
  enter: tourAt(i), assert: tourStep(STEPS[i], i), leave: endTour, ...extra,
});

/** the boot of Discover's app: the tour has a twelfth step only while the app has the SoundCloud view */
const SC_BOOT = {
  routes: {
    "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
    "POST /api/sc/status": () => ({ json: { available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false, url: "https://soundcloud.com/discover", now: null, start: null } }),
    "POST /api/sc/*": () => ({ json: { ok: true } }),
  },
};
/** the boots whose first request for the data fails, as when the saved data cannot be read */
const failedState = (text) => ({ routes: { "GET /api/state": () => ({ status: 500, json: { error: text } }) } });

module.exports = {
  contract: 1,
  group: { id: "onb", title: "Start and first run" },
  boots: {
    sc: SC_BOOT,
    loadError: failedState("The saved data could not be read: unexpected end of JSON input"),
    loadErrorPerm: failedState("EACCES: permission denied, open 'data/state.json'"),
  },
  // the tour and the theme menu save a preference: the answer is made here, the sandbox is not written
  routes: { "POST /api/prefs": () => ({ json: {} }) },
  async setupDocument(win) { await win.tick(61000); },
  states: [
    // ---- the welcome screen (ONB-01 to ONB-04)
    { id: "ONB-01a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar"], covers: ["page:welcome"],
      async enter(win) { await welcome("", "")(win); },
      assert: both(shows("#welcome .welcome-box"), async (win) => (await win.js(`return document.getElementById('wl-dir').value === '' && document.getElementById('wl-url').value === ''`)) || "the fields are not empty"),
      leave: restoreWelcome },
    { id: "ONB-02a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar", "palettes", "focus"], covers: ["page:welcome"],
      async enter(win) { await welcome("~/Music/Trance", "https://soundcloud.com/you/sets/trance-selection")(win); },
      assert: both(shows("#welcome .welcome-box"), async (win) => (await win.js(`return document.getElementById('wl-dir').value !== '' && document.getElementById('wl-url').value !== ''`)) || "the fields are not filled in"),
      leave: restoreWelcome },
    { id: "ONB-03a", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: ["page:welcome"],
      async enter(win) { await welcome("", "https://soundcloud.com/you/sets/trance-selection")(win); await win.js(validate("#wl-form", "wl", "", "https://soundcloud.com/you/sets/trance-selection")); },
      assert: fieldError("wl-dir", "welcome.field.errDir"), leave: restoreWelcome },
    { id: "ONB-03b", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: ["page:welcome"],
      async enter(win) { await welcome("~/Music/Trance", "https://example.com/trance-selection")(win); await win.js(validate("#wl-form", "wl", "~/Music/Trance", "https://example.com/trance-selection")); },
      assert: fieldError("wl-url", "welcome.field.errNotSc"), leave: restoreWelcome },
    { id: "ONB-03c", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: ["page:welcome"],
      async enter(win) { await welcome("~/Music/Trance", "")(win); await win.js(validate("#wl-form", "wl", "~/Music/Trance", "")); },
      assert: fieldError("wl-url", "welcome.field.errUrl"), leave: restoreWelcome },
    { id: "ONB-04a", kind: "menu", profile: "typical", layers: ["core", "min", "focus"], covers: ["wlThemeMenu"],
      async enter(win) { await welcome("", "")(win); await win.js(clickJs("#wl-theme") + " return true;"); },
      assert: both(shows("#welcome .welcome-box"), shows(".menu")), leave: restoreWelcome },

    // ---- the app could not load its data (ONB-05)
    { id: "ONB-05a", kind: "page", profile: "typical", layers: ["core", "min", "large"], boot: "loadError", covers: ["page:welcome"],
      async enter() {},
      assert: both(shows(".wl-error"), async (win) => (await win.js(`return BOOT_ERR !== null && !document.querySelector('.wl-error .note')`)) || "the permission note is shown or BOOT_ERR is not set"),
      async leave() {} },
    { id: "ONB-05b", kind: "page", profile: "typical", layers: ["core", "min"], boot: "loadErrorPerm", covers: ["page:welcome"],
      async enter() {},
      assert: both(shows(".wl-error"), async (win) => (await win.js(`return BOOT_ERR !== null && /permission denied/i.test(BOOT_ERR.message) && !!document.querySelector('.wl-error .note')`)) || "the permission note is not shown"),
      async leave() {} },

    // ---- the playlist was not fetched yet (ONB-06)
    { id: "ONB-06a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) { await win.js(`${NOT_READY} render(); return true;`); },
      assert: noDataShown,
      async leave(win) { await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },
    { id: "ONB-06b", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) {
        // the server names a playlist by its id until the first fetch: the text then names none
        await win.js(`${NOT_READY} DATA = { ...DATA, libraries: DATA.libraries.map(l => ({ ...l, name: l.id })) }; render(); return true;`);
      },
      assert: both(noDataShown, async (win) => (await win.js(`const l = DATA.libraries.find(x => x.id === DATA.active); return l.name === l.id`)) || "the playlist has a name"),
      async leave(win) { await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },
    { id: "ONB-06c", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) {
        // the first fetch failed: the header says so
        await win.js(`${NOT_READY} LAST_ERR = new Error('Could not reach soundcloud.com'); render(); return true;`);
      },
      assert: both(noDataShown, shows("#ph-title .sub", "Could not reach soundcloud.com")),
      async leave(win) { await win.js(`LAST_ERR = ''; DATA = window.__data; window.__data = null; render(); return true;`); } },

    // ---- "Before we start" (ONB-07)
    { id: "ONB-07a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar", "palettes", "stress", "stress-min"], covers: ["page:setup"],
      enter: setup(false),
      assert: both(async (win) => (await win.js(`return SETUP === true && !document.getElementById('welcome').hidden && !!document.querySelector('#welcome .su-card')`)) || "the setup screen is not shown",
        async (win) => (await win.js(`const w = document.getElementById('welcome'); return w.scrollTop === 0`)) || "the setup screen is not at its top"),
      leave: leaveSetup },
    { id: "ONB-07b", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:setup"],
      enter: setup(true),
      assert: both(async (win) => (await win.js(`return SETUP === true && !document.getElementById('welcome').hidden`)) || "the setup screen is not shown",
        async (win) => (await win.js(`const b = document.getElementById('su-go'); const r = b && b.getBoundingClientRect(); const w = document.getElementById('welcome');
          return !!r && r.bottom <= innerHeight && (w.scrollHeight <= w.clientHeight || w.scrollTop > 0)`)) || "the bottom of the setup screen is not in view"),
      leave: leaveSetup },

    // ---- the tour (ONB-08, ONB-09)
    { id: "ONB-08a", kind: "popover", profile: "typical", layers: ["core", "min", "palettes"], covers: ["startTour"],
      async enter(win) { await win.js(`startTour({ intro: true }); return true;`); await win.tick(600); },
      assert: both(shows(".tour-card.intro"), async (win) => (await win.js(`return TOUR && TOUR.i === -1 && !TOUR.demo && (DATA.libraries || []).length > 0`)) || "the intro card is not shown over a library"),
      leave: endTour },
    { id: "ONB-08b", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["startTour"],
      async enter(win) { await win.js(`${NO_LIBRARIES} WL_DRAFT = { dir: '', url: '' }; render(); startTour({ intro: true }); return true;`); await win.tick(600); },
      assert: both(shows(".tour-card.intro"), async (win) => (await win.js(`return TOUR && TOUR.i === -1 && (DATA.libraries || []).length === 0 && !document.getElementById('welcome').hidden`)) || "the intro card is not shown over the welcome screen"),
      async leave(win) { await endTour(win); await win.js(RESTORE); } },
    ...STEPS.map((_, i) => tourState("ONB-09" + "abcdefghijk"[i], i)),
    { id: "ONB-09l", kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: ["startTour", "tourNext"],
      enter: tourAt(4), assert: both(tourStep("discover", 4), async (win) => (await win.js(`return TOUR.steps.length === 12`)) || "the tour has not twelve steps"),
      leave: endTour },

    // ---- the "Add playlist" dialog (ONB-10)
    { id: "ONB-10a", kind: "dialog", profile: "typical", layers: ["core", "min", "focus"], covers: ["uiAddLibrary"],
      async enter(win) { await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form"); },
      assert: both(shows(".overlay #al-form"), async (win) => (await win.js(`return document.getElementById('al-dir').value === '' && document.getElementById('al-url').value === ''`)) || "the fields are not empty"),
      leave: closeAll },
    { id: "ONB-10b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(validate("#al-form", "al", "~/Music/House", "https://example.com/house"));
      },
      assert: both(shows(".overlay #al-form"), fieldError("al-url", "welcome.field.errNotSc")),
      leave: closeAll },

    // ---- the first frame before the data arrives (ONB-11)
    { id: "ONB-11a", kind: "page", profile: "typical", layers: ["core", "min", "large"], fresh: true, hold: ["GET /api/state"], covers: [],
      async enter(win) { await win.held("GET /api/state").waitFor(1); },
      // the app has no loading indicator: nothing is drawn until the data is there
      assert: async (win) => (await win.js(`return (typeof DATA === 'undefined' || DATA === null) && document.getElementById('app').hidden && document.getElementById('welcome').hidden`)) || "the data arrived or a screen is shown",
      async leave() {} },
  ],
  missing: [],
};
