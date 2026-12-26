/* Start and first run (group onb): the first-run wizard (welcome, rekordbox, music folders,
 * SoundCloud, the basics), the appearance menu, the load error, the playlist that was not fetched yet,
 * the tour, the "Add playlist" dialog and the first frame before the data arrives.
 *
 * Every profile's prefs hold `tourDone: true`, so the tour never starts by itself: the states start it
 * and always end it in `leave`. The tour swaps in sample data (web/demo.js) and puts the real data back
 * in `endTour`. The page keeps its real data in `window.__data` while a state shows a changed view. */
"use strict";
const { closeAll, clickJs, shows, both, stripMarks } = require("../scenario-lib");

/** the view with no library, as a first run has it (the welcome screen shows by itself) */
const NO_LIBRARIES = `window.__data = DATA; DATA = { ...DATA, libraries: [], active: null, ready: false };`;
/** the view and the app's facts as they were, a fresh wizard and the screen drawn again */
const RESTORE = `if (window.__data) DATA = window.__data; window.__data = null; if (window.__app) APP = window.__app; window.__app = null;
  WZ = wzFresh(); document.getElementById('welcome').scrollTop = 0; render(); return true;`;

/** the wizard's welcome step */
const welcome = () => async (win) => {
  await win.js(`${NO_LIBRARIES} render(); return true;`);
};
const restoreWelcome = async (win) => { await closeAll(win); await win.js(RESTORE); };

/** the wizard at `step` as the desktop app on macOS shows it. `state` goes into WZ (a stand-in detect answer
 *  among it), `view` into the view (`roots`: the collection's folders, `settings`, `can_pick`) */
const wizard = (step, state = {}, view = {}) => async (win) => {
  const { roots, settings, can_pick = true } = view;
  await win.js(`${NO_LIBRARIES} window.__app = APP; APP = { ...APP, platform: 'darwin', sc: true };
    DATA = { ...DATA, can_pick: ${can_pick} };
    const roots = ${JSON.stringify(roots || null)};
    if (roots) DATA.collection = { ...DATA.collection, roots };
    const settings = ${JSON.stringify(settings || null)};
    if (settings) DATA.settings = { ...DATA.settings, ...settings };
    WZ = { ...wzFresh(), step: ${step}, ...${JSON.stringify(state)} }; render(); return true;`);
};
/** the step `n` of the wizard is on screen */
const wizardAt = (n) => async (win) => (await win.js(`const e = document.querySelector('#wz-form .wz-step');
  return WZ.step === ${n} && !!e && e.getClientRects().length > 0 && !document.getElementById('welcome').hidden`)) || `the wizard is not at step ${n}`;
/** the element `sel` holds the text of `key` (with the variables of the page expression `vars`) */
const holds = (sel, key, vars = "{}") => async (win) => {
  const r = await win.js(`const e = document.querySelector(${JSON.stringify(sel)}); return { text: e ? e.textContent : null, want: t(${JSON.stringify(key)}, ${vars}) }`);
  if (r.text == null) return `${sel} is not on the page`;
  return stripMarks(r.text).includes(stripMarks(r.want)) || `${sel} says "${r.text}", not ${key}`;
};
/** a wizard state: it assigns a step and what the step shows, and puts the real view back */
const step = (id, n, enter, checks = [], extra = {}) => ({
  id, kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:welcome"],
  enter, assert: both(wizardAt(n), ...checks), leave: restoreWelcome, ...extra,
});

/** what /api/rekordbox {op: "detect"} answers */
const DB_PATH = "/Users/dj/Library/Pioneer/rekordbox/master.db";
const MOVED_PATH = "/Volumes/DJ SSD/PIONEER/Master/master.db";
const detect = (patch = {}) => ({ supported: true, driver: true, db_found: true, db_path: DB_PATH, db_moved: false, rb5: false, running: false, folders: [], ...patch });
const NO_DB = { db_found: false, db_path: null };
const rekordbox = (id, det, key, vars, checks = [], extra = {}) =>
  step(id, 1, wizard(1, { det }), [holds("#wz-form .lead", key, vars), ...checks], extra);

const PROPOSALS = [{ path: "/Users/dj/Music/House", files: 812 }, { path: "/Users/dj/Music/Vinyl Rips", files: 1 }];
const LONG_PROPOSAL = { path: "/Volumes/media-share/DJ Music/Club Selections/Warm Up And Peak Time Tools/Extended Edits And Remasters 2024", files: 12480 };
const ROOTS = [{ id: "r1", uid: null, path: "/Users/dj/Music/Trance", subfolders: true }, { id: "r2", uid: null, path: "/Users/dj/Music/Warm Up", subfolders: false }];
/** the folders step with rekordbox's proposals; on `stress` a long one among them */
const proposals = () => async (win) => {
  const folders = win.profile === "stress" ? [...PROPOSALS, LONG_PROPOSAL] : PROPOSALS;
  await wizard(2, { det: detect({ folders }) }, { roots: [] })(win);
};
const rows = (n) => async (win) => {
  const r = await win.js(`return document.querySelectorAll('#wz-form .wz-folder').length`);
  return r >= n || `${r} folder rows, not ${n}`;
};

/** the SoundCloud step */
const SC_URL = "https://soundcloud.com/you/sets/trance-selection";
const soundcloud = (id, state, checks, extra = {}) => step(id, 3, wizard(3, { det: detect(), ...state }, { settings: { sc_choice: false } }), checks, extra);

/** put `dir` and `url` into the fields of the form with the id prefix `p` and run the page's own check */
const validate = (root, p, dir, url, opts) => `const form = document.querySelector('${root}');
  form.querySelector('#${p}-dir').value = ${JSON.stringify(dir)}; form.querySelector('#${p}-url').value = ${JSON.stringify(url)};
  return wlValidate(form, '${p}'${opts ? ", " + JSON.stringify(opts) : ""}) === null;`;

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
/** the playlist's status says what the no-data page shows, never that it was checked (`key`: the expected text) */
const freshIs = (key) => async (win) => {
  const r = await win.js(`return { text: document.getElementById('sb-status').textContent, want: t(${JSON.stringify(key)}), green: document.getElementById('sb-status').classList.contains('tone-green') }`);
  if (r.green) return "the status line is green";
  return r.text.includes(r.want) || `the status line says "${r.text}", not ${key}`;
};
/** the load-error screen: its title, and the focus on Try again */
const loadErrorShown = async (win) => {
  const r = await win.js(`return { title: (document.querySelector('.wl-error h4') || {}).textContent || '', want: t('welcome.loadError.title'), focus: document.activeElement && document.activeElement.id }`);
  if (!r.title.includes(r.want)) return `the title says "${r.title}"`;
  return r.focus === "wl-retry" || `the focus is on "${r.focus}", not on Try again`;
};

/** long Windows paths, as the `stress` layer shows them */
const WIN_INBOX = "\\\\nas01\\media-share\\DJ Music\\Incoming Downloads\\Unsorted From Friends And Labels 2026";

/** the basics step; on `stress` a long downloads folder is put into the view */
const basics = (bottom) => async (win) => {
  await wizard(4, { det: detect() }, win.profile === "stress" ? { settings: { inbox_dir: WIN_INBOX, inbox_custom: true } } : {})(win);
  if (bottom) {
    await win.js(`const w = document.getElementById('welcome'); w.scrollTop = w.scrollHeight; return true;`);
    await win.tick(300);
  }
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

const STEPS = ["extras", "prepare", "inbox", "library", "missing", "status", "have", "discover", "new", "refresh", "keys", "rblib", "guide", "end"];
/** without SoundCloud: no playlist step */
const STEPS_NO_SC = ["extras", "prepare", "inbox", "keys", "rblib", "guide", "end"];
const stepsAre = (n) => async (win) => (await win.js(`return TOUR.steps.length === ${n}`)) || `the tour has not ${n} steps`;
const tourState = (id, i) => ({
  id, kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: i === 0 ? ["startTour", "tourNext"] : [],
  enter: tourAt(i), assert: both(tourStep(STEPS[i], i), stepsAre(STEPS.length)), leave: endTour,
});

/** the boot of Discover's app: the tour has its playlist steps only with SoundCloud */
const SC_BOOT = {
  routes: {
    "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), sc: true } }) },
    "POST /api/sc/status": () => ({ json: { available: true, signed_in: true, me: { username: "djyou", avatar: "" }, can: { ok: true, likes: false }, captcha: false, url: "https://soundcloud.com/discover", now: null, start: null } }),
    "POST /api/sc/*": () => ({ json: { ok: true } }),
  },
};
/** the desktop app with the TIDAL login: the Add a playlist dialog offers Choose from TIDAL…; nobody is signed in */
const TIDAL_BOOT = {
  routes: {
    "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), tidal: true } }) },
    "POST /api/tidal/status": () => ({ json: { available: true, state: "none", kept: true } }),
  },
};
/** the page's own record of a connected account (the picker opens at once, no sign-in first), and what it forgets after */
const TD_IN = `TD.st = { available: true, state: 'connected', name: 'DJ Sample', kept: true };`;
const TD_OUT = `TD.st = null; TD.wait = false; return true;`;
const TD_LIST = "https://tidal.com/browse/playlist/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
/** what POST /api/tidal/lists answers: the collection, three playlists of the account (one already in DJ HQ, one with a very
 *  long name) and one saved from another */
const TD_LISTS = {
  available: true, collection: { url: "https://tidal.com/my-collection/tracks#1", count: 312, known: false },
  playlists: [
    { url: "https://tidal.com/browse/playlist/aaaaaaaa-0001", name: "Peak time", count: 64, own: true, known: true },
    { url: "https://tidal.com/browse/playlist/aaaaaaaa-0002", name: "Warm up", count: 41, own: true, known: false },
    { url: "https://tidal.com/browse/playlist/aaaaaaaa-0003", name: "A playlist with a very long name that goes on past the width of the list, with every edit, dub and instrumental of the whole night", count: 1288, own: true, known: false },
    { url: "https://tidal.com/browse/playlist/bbbbbbbb-0001", name: "Deep house essentials", count: 90, own: false, known: false },
  ],
};
/** the picker over the Add dialog, opened as a user does: the button under the link field */
const openPicker = async (win, lists) => {
  win.route("POST /api/tidal/lists", lists);
  await win.js(`${TD_IN} uiAddLibrary(); return true;`); await win.waitFor("#al-form");
  await win.js(`${clickJs("#al-td")} return true;`);
  await win.waitFor("#td-list .opt, #td-list .wl-err");
};
/** the boots whose first request for the data fails, as when the saved data cannot be read */
const failedState = (text) => ({ routes: { "GET /api/state": () => ({ status: 500, json: { error: text } }) } });

module.exports = {
  contract: 1,
  group: { id: "onb", title: "Start and first run" },
  boots: {
    sc: SC_BOOT,
    tidal: TIDAL_BOOT,
    loadError: failedState("The saved data could not be read: unexpected end of JSON input"),
    loadErrorPerm: failedState("EACCES: permission denied, open 'data/state.json'"),
  },
  // the tour and the theme menu save a preference: the answer is made here, the sandbox is not written; the first draw
  // with SoundCloud on tells its page Discover's keys (web/shortcuts.js kbTellOnce): never sent to SoundCloud
  routes: { "POST /api/prefs": () => ({ json: {} }), "POST /api/sc/keys": () => ({ json: { ok: true } }) },
  async setupDocument(win) { await win.tick(61000); },
  states: [
    // ---- the wizard's welcome step (ONB-01) and its appearance menu (ONB-04)
    { id: "ONB-01a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar", "palettes", "focus"], covers: ["page:welcome"],
      async enter(win) { await welcome()(win); },
      assert: both(shows("#welcome .welcome-box"), shows("#wz-start"), async (win) => (await win.js(`return document.activeElement && document.activeElement.id === 'wz-start'`)) || "the focus is not on the start button"),
      leave: restoreWelcome },
    { id: "ONB-04a", kind: "menu", profile: "typical", layers: ["core", "min", "focus"], covers: ["wlThemeMenu"],
      async enter(win) { await welcome()(win); await win.js(clickJs("#wl-theme") + " return true;"); },
      assert: both(shows("#welcome .welcome-box"), shows(".menu")), leave: restoreWelcome },

    // ---- the rekordbox step (ONB-02): found, found and open, moved, rekordbox 5, none, no driver
    rekordbox("ONB-02a", detect(), "welcome.rb.found", "{ path: shortPath(WZ.det.db_path) }", [shows("#wz-write + .st-track"), shows("#wz-form .note-amber")], { layers: ["core", "min", "large", "plain-titlebar", "focus"] }),
    rekordbox("ONB-02b", detect({ running: true }), "welcome.rb.found", "{ path: shortPath(WZ.det.db_path) }", [holds("#wz-form .note-plain", "welcome.rb.running")]),
    rekordbox("ONB-02c", detect({ db_moved: true, db_path: MOVED_PATH, running: null }), "welcome.rb.moved", "{ path: shortPath(WZ.det.db_path) }", [holds("#wz-form .note-plain", "welcome.rb.runningUnknown")]),
    rekordbox("ONB-02d", detect({ ...NO_DB, rb5: true }), "welcome.rb.rb5"),
    rekordbox("ONB-02e", detect(NO_DB), "welcome.rb.none"),
    rekordbox("ONB-02f", detect({ ...NO_DB, driver: false }), "welcome.rb.noDriver"),

    // ---- the music folders step (ONB-03): rekordbox's proposals, folders already added, a folder being read,
    // the text field of a page with no folder picker
    step("ONB-03a", 2, proposals(), [rows(2)], { layers: ["core", "min", "large", "focus", "stress", "stress-min"] }),
    step("ONB-03b", 2, wizard(2, { det: detect({ folders: PROPOSALS }) }, { roots: ROOTS }), [rows(4), holds("#wz-form .wz-folder", "welcome.fold.added")]),
    step("ONB-03c", 2, wizard(2, { det: detect({ folders: PROPOSALS }), busy: true, scan: { busy: true, found: 1240, probed: 312 } }, { roots: [] }),
      [holds("#wz-scan", "welcome.fold.scanning", "{ probed: I18N.num(312), found: I18N.num(1240) }")]),
    step("ONB-03d", 2, wizard(2, { det: detect(NO_DB) }, { roots: [], can_pick: false }), [shows("#wz-typed")]),

    // ---- the SoundCloud step (ONB-12): the question, yes with the link, no, a link that is not SoundCloud's, and (e)
    // the saved answer shown read-only while the sync state is unknown (a failed status poll leaves it unknown)
    soundcloud("ONB-12a", {}, [async (win) => (await win.js(`return document.getElementById('wz-next').disabled && !document.getElementById('wz-url')`)) || "Next is enabled before an answer"],
      { layers: ["core", "min", "large", "focus"] }),
    soundcloud("ONB-12b", { sc: true }, [shows("#wz-url"), holds("#wz-form .su-controls", "welcome.sc.signIn")]),
    soundcloud("ONB-12c", { sc: false }, [holds("#wz-form .su-controls", "welcome.sc.noHint")]),
    // the folders are still read on a later step
    soundcloud("ONB-12f", { sc: true, scan: { busy: true, found: 1240, probed: 312 } },
      [shows("#wz-url"), holds("#wz-scan", "welcome.fold.scanning", "{ probed: I18N.num(312), found: I18N.num(1240) }")]),
    step("ONB-12d", 3, async (win) => {
      await wizard(3, { det: detect(), sc: true, url: "https://example.com/trance-selection" }, { settings: { sc_choice: false } })(win);
      await win.js(`await wzNext(); return true;`);
    }, [holds("#wz-url-err", "welcome.field.errNotSc")]),
    // the saved "No" is held: shown ticked and greyed with its note, no link field, Next enabled. The status poll
    // answers an error during the capture, so it cannot make the sync state known
    step("ONB-12e", 3, async (win) => {
      await wizard(3, { det: detect() }, { settings: { sc_choice: true, sc_enabled: false } })(win);
      await win.js(`window.__syncKnown = SYNC.known; SYNC.known = false; render(); return true;`);
    }, [
      async (win) => (await win.js(`return wzScMode() === 'held'`)) || "the SoundCloud step is not holding the saved answer",
      holds("#wz-sc-held", "welcome.sc.held"),
      async (win) => (await win.js(`const y = document.getElementById('wz-sc-yes'), n = document.getElementById('wz-sc-no');
        return !!y && !!n && y.disabled && n.disabled && n.checked && !y.checked`)) || "the saved No is not shown ticked on two disabled choices",
      async (win) => (await win.js(`const b = document.getElementById('wz-next'); return !!b && !b.disabled`)) || "Next is disabled while the saved answer is held",
      async (win) => (await win.js(`return !document.getElementById('wz-url')`)) || "the link field is shown while the saved answer is held",
    ], {
      layers: ["core", "min", "focus"],
      routes: { "GET /api/sync/status": () => ({ status: 500, json: { error: "busy" } }) },
      async leave(win) {
        await win.js(`SYNC.known = window.__syncKnown; delete window.__syncKnown; return true;`);
        await restoreWelcome(win);
      },
    }),

    // ---- the app could not load its data (ONB-05): the title, the reason, Try again with the focus
    { id: "ONB-05a", kind: "page", profile: "typical", layers: ["core", "min", "large"], boot: "loadError", covers: ["page:welcome"],
      async enter() {},
      assert: both(shows(".wl-error"), loadErrorShown, async (win) => (await win.js(`return BOOT_ERR !== null && !document.querySelector('.wl-error .note')`)) || "the permission note is shown or BOOT_ERR is not set"),
      async leave() {} },
    { id: "ONB-05b", kind: "page", profile: "typical", layers: ["core", "min"], boot: "loadErrorPerm", covers: ["page:welcome"],
      async enter() {},
      assert: both(shows(".wl-error"), loadErrorShown, async (win) => (await win.js(`return BOOT_ERR !== null && /permission denied/i.test(BOOT_ERR.message) && !!document.querySelector('.wl-error .note')`)) || "the permission note is not shown"),
      async leave() {} },
    // the same refusal on Windows: its own advice (05b is the Mac's)
    { id: "ONB-05e", kind: "page", profile: "typical", layers: ["core", "min"], boot: "loadErrorPerm", covers: [],
      async enter(win) { await win.js(`window.__platform = APP.platform; APP.platform = 'win32'; document.getElementById('welcome').innerHTML = PAGES.welcome.loadError(BOOT_ERR); return true;`); },
      assert: both(shows(".wl-error"), async (win) => (await win.js(`const n = document.querySelector('.wl-error .note'); return !!n && n.textContent.includes('Windows')`)) || "no advice for Windows"),
      async leave(win) { await win.js(`APP.platform = window.__platform; return true;`); } },
    // Try again pressed twice (Enter, and once more by the page's own handler) while the answer is held: one
    // request, the loading line in place of the error
    { id: "ONB-05c", kind: "page", profile: "typical", layers: ["core", "min"], boot: "loadError", covers: ["bootRetry"],
      async enter(win) {
        win.route("GET /api/state", { forward: {} });
        const h = win.hold("GET /api/state");
        await win.press("Enter"); await win.press("Enter");
        await win.js(`bootRetry(); return true;`);
        await h.waitFor(1);
      },
      assert: both(shows("#boot .boot-row"), async (win) => {
        const r = await win.js(`return { text: document.getElementById('boot').textContent, want: t('app.boot.loading'), welcome: document.getElementById('welcome').hidden }`);
        if (!r.text.includes(r.want)) return `the loading line says "${r.text}"`;
        if (!r.welcome) return "the error screen is still shown";
        const n = win.held("GET /api/state").total;
        return n === 1 || `${n} requests for the data after Try again, not one`;
      }),
      async leave() {} },
    // Try again answered: the app starts once, with the playlist
    { id: "ONB-05d", kind: "page", profile: "typical", layers: ["core", "min"], boot: "loadError", covers: ["bootRetry"],
      async enter(win) {
        win.route("GET /api/state", { forward: {} });
        await win.press("Enter");
        await win.js(`bootRetry(); return true;`);
        await win.waitFor("BOOTED && !document.getElementById('app').hidden");
        await win.tick(61000);
      },
      assert: both(shows("#app #nav"), async (win) => {
        const n = win.requests().filter((r) => r.method === "GET" && r.path === "/api/state").length;
        const boot = await win.js(`return document.getElementById('boot').hidden && BOOT_ERR === null`);
        if (!boot) return "the loading line or the error is still there";
        return n === 2 || `${n} requests for the data, not two (the first that failed and one Try again)`;
      }),
      async leave() {} },

    // ---- the playlist was not fetched yet (ONB-06)
    { id: "ONB-06a", kind: "page", profile: "typical", layers: ["core", "min", "large", "plain-titlebar", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) { await win.js(`${NOT_READY} render(); return true;`); },
      assert: both(noDataShown, freshIs("app.fresh.never")),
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
        await win.js(`${NOT_READY} freshOf(DATA.active).err = new Error('Could not reach soundcloud.com'); render(); return true;`);
      },
      assert: both(noDataShown, shows("#ph-title .sub", "Could not reach soundcloud.com"), freshIs("app.fresh.failed")),
      async leave(win) { await win.js(`freshOf(DATA.active).err = ''; DATA = window.__data; window.__data = null; render(); return true;`); } },

    { id: "ONB-06d", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) {
        // a YouTube playlist that was never read: the text, the hint and the button name YouTube
        await win.js(`${NOT_READY} DATA = { ...DATA, source: 'youtube', libraries: DATA.libraries.map(l => l.id === DATA.active ? { ...l, source: 'youtube', url: 'https://www.youtube.com/playlist?list=PLsample' } : l) }; render(); return true;`);
      },
      assert: both(noDataShown, async (win) => (await win.js(`const d = document.createElement('div'); d.innerHTML = th('welcome.noData.hintPublicYt'); const want = d.textContent.trim();
          return [...document.querySelectorAll('#page-body .wl-hint')].some((e) => e.textContent.includes(want))`)) || "the hint does not name YouTube", async (win) => (await win.js(`return !!document.querySelector('#page-body .wl-nodata .acts .btn[onclick^="window.open"]')`)) || "there is no Open on YouTube button"),
      async leave(win) { await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },

    // a TIDAL playlist that was never read: the text, the hint and the button name TIDAL
    { id: "ONB-06e", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["page:welcome"],
      async enter(win) {
        await win.js(`${NOT_READY} DATA = { ...DATA, source: 'tidal', libraries: DATA.libraries.map(l => l.id === DATA.active ? { ...l, source: 'tidal', url: '${TD_LIST}' } : l) }; render(); return true;`);
      },
      assert: both(noDataShown, async (win) => (await win.js(`const d = document.createElement('div'); d.innerHTML = th('welcome.noData.hintTd'); const want = d.textContent.trim();
          return [...document.querySelectorAll('#page-body .wl-hint')].some((e) => e.textContent.includes(want))`)) || "the hint does not name TIDAL",
        async (win) => (await win.js(`const b = document.querySelector('#page-body .wl-nodata .acts .btn[onclick^="window.open"]'); return !!b && b.textContent.includes(t('common.openOnTidal'))`)) || "there is no Open on TIDAL button"),
      async leave(win) { await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },

    // ---- the basics, the wizard's last step (ONB-07): its top and its bottom
    step("ONB-07a", 4, basics(false), [async (win) => (await win.js(`const w = document.getElementById('welcome'); return !!w.querySelector('.su-card #su-device') && w.scrollTop === 0`)) || "the basics are not shown from their top"],
      { layers: ["core", "min", "large", "plain-titlebar", "palettes", "stress", "stress-min"] }),
    step("ONB-07b", 4, basics(true), [async (win) => (await win.js(`const b = document.getElementById('wz-next'); const r = b && b.getBoundingClientRect(); const w = document.getElementById('welcome');
      return !!r && r.bottom <= innerHeight && (w.scrollHeight <= w.clientHeight || w.scrollTop > 0)`)) || "the bottom of the basics is not in view"],
      { layers: ["core", "min", "stress", "stress-min"] }),
    // the focus of a new step is on a control in view, never on Finish below the fold
    step("ONB-07c", 4, async (win) => {
      await wizard(2, { det: detect() }, {})(win);
      await win.js(`wzShow(4); return true;`);
      await win.tick(300);
    }, [async (win) => (await win.js(`const a = document.activeElement, w = document.getElementById('welcome');
      if (!a || !w.contains(a)) return 'the focus is not inside the wizard';
      if (a.id === 'wz-next') return 'the focus is on Finish';
      const r = a.getBoundingClientRect(), b = w.getBoundingClientRect();
      return r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.bottom <= innerHeight + 1 && r.top >= -1 || 'the focused control is out of view'`)) === true || "the focus is not on a control in view"]),
    // Enter in a field of the last step does not finish while Finish is out of view; it scrolls Finish into view
    step("ONB-07d", 4, async (win) => {
      await wizard(4, { det: detect() })(win);
      await win.js(`window.__wzFinish = wzFinish; window.__fin = 0; wzFinish = () => { window.__fin++; };
        const w = document.getElementById('welcome'); w.scrollTop = 0;
        const r = document.getElementById('wz-next').getBoundingClientRect(), b = w.getBoundingClientRect();
        window.__off = !(r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.bottom <= innerHeight + 1);
        document.getElementById('su-device').focus({ preventScroll: true });
        document.getElementById('wz-form').requestSubmit(); return true;`);
      await win.tick(300);
    }, [async (win) => {
      const r = await win.js(`const r = document.getElementById('wz-next').getBoundingClientRect(), b = document.getElementById('welcome').getBoundingClientRect();
        return { off: window.__off, fin: window.__fin, step: WZ.step, inView: r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.bottom <= innerHeight + 1 }`);
      if (!r.off) return "Finish is in view, the state tests nothing";
      if (r.fin !== 0) return `Enter finished the wizard (${r.fin} times)`;
      if (r.step !== 4) return `the wizard is at step ${r.step}, not 4`;
      return r.inView || "Finish was not scrolled into view";
    }], { layers: ["min"], async leave(win) { await win.js(`if (window.__wzFinish) wzFinish = window.__wzFinish; window.__wzFinish = null; return true;`); await restoreWelcome(win); } }),

    // ---- the tour (ONB-08, ONB-09)
    { id: "ONB-08a", kind: "popover", profile: "typical", layers: ["core", "min", "palettes"], covers: ["startTour"],
      async enter(win) { await win.js(`startTour({ intro: true }); return true;`); await win.tick(600); },
      assert: both(shows(".tour-card.intro"), async (win) => (await win.js(`return TOUR && TOUR.i === -1 && !TOUR.demo && (DATA.libraries || []).length > 0`)) || "the intro card is not shown over a library"),
      leave: endTour },
    { id: "ONB-08b", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["startTour"],
      async enter(win) { await win.js(`${NO_LIBRARIES} render(); startTour({ intro: true }); return true;`); await win.tick(600); },
      assert: both(shows(".tour-card.intro"), async (win) => (await win.js(`return TOUR && TOUR.i === -1 && (DATA.libraries || []).length === 0 && !document.getElementById('welcome').hidden`)) || "the intro card is not shown over the welcome screen"),
      async leave(win) { await endTour(win); await win.js(RESTORE); } },
    // the letters stay with their steps; keys and rblib took the two after 09m and 09n
    ...STEPS.map((_, i) => tourState("ONB-09" + "abcdefghijopkl"[i], i)),
    // the Guide step without SoundCloud: the sixth of seven
    { id: "ONB-09m", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["startTour", "tourNext"],
      enter: tourAt(5), assert: both(tourStep(STEPS_NO_SC[5], 5), stepsAre(STEPS_NO_SC.length)), leave: endTour },
    // the tour over a user who turned SoundCloud off: the sample data carries that switch
    { id: "ONB-09n", kind: "popover", profile: "typical", layers: ["core", "min"], boot: "sc", covers: [],
      async enter(win) {
        await win.js(`window.__data = DATA; DATA = { ...DATA, settings: { ...DATA.settings, sc_enabled: false, sc_choice: true } }; return true;`);
        await tourAt(0)(win);
      },
      assert: both(tourStep("extras", 0), stepsAre(STEPS_NO_SC.length),
        async (win) => (await win.js(`return DATA.settings.sc_enabled === false && DATA.settings.sc_choice === true`)) || "the sample data lost the SoundCloud switch",
        async (win) => (await win.js(`return !TOUR.steps.some((s) => ['library', 'missing', 'status', 'have', 'discover', 'new', 'refresh'].includes(s.id))`)) || "the tour has a SoundCloud step",
        // the Collection step: its card and the sample rows under it leave SoundCloud out
        async (win) => {
          const r = await win.js(`const body = document.querySelector('#page-body');
            return { card: (document.querySelector('.tour-card') || {}).textContent || '', rows: body ? body.querySelectorAll('.tr').length : 0,
              acts: body ? [...body.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((x) => x.includes(t('tags.findOnSc')) || x.includes(t('extras.addToPlaylist'))) : [],
              words: body ? body.textContent.includes('SoundCloud') : false }`);
          if (/soundcloud/i.test(r.card)) return `the card speaks of SoundCloud: ${r.card}`;
          if (!r.rows) return "the sample Collection has no rows";
          if (r.acts.length) return `the sample rows offer ${r.acts.join(", ")}`;
          return !r.words || "the sample Collection page names SoundCloud";
        }),
      async leave(win) { await endTour(win); await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },

    // ---- the "Add playlist" dialog (ONB-10)
    { id: "ONB-10a", kind: "dialog", profile: "typical", layers: ["core", "min", "focus"], covers: ["uiAddLibrary"],
      async enter(win) { await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form"); },
      assert: both(shows(".overlay #al-form"), async (win) => (await win.js(`return document.getElementById('al-dir').value === '' && document.getElementById('al-url').value === ''`)) || "the fields are not empty",
        async (win) => (await win.js(`const h = document.querySelector('#al-form #al-url').closest('.field').querySelector('.hint'); return h.textContent.trim() === t('welcome.field.urlHintAll')`)) || "the hint does not name SoundCloud, YouTube and TIDAL",
        async (win) => (await win.js(`return !document.getElementById('al-td')`)) || "the dialog offers TIDAL without the login machinery"),
      leave: closeAll },
    { id: "ONB-10b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(validate("#al-form", "al", "~/Music/House", "https://example.com/house", { other: true }));
      },
      assert: both(shows(".overlay #al-form"), fieldError("al-url", "welcome.field.errNotLink")),
      leave: closeAll },
    // with SoundCloud off only a YouTube or TIDAL playlist link passes
    { id: "ONB-10c", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`window.__data = DATA; DATA = { ...DATA, settings: { ...DATA.settings, sc_enabled: false, sc_choice: true } }; uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(validate("#al-form", "al", "~/Music/House", "https://soundcloud.com/you/sets/house", { other: true }));
      },
      assert: both(shows(".overlay #al-form"), fieldError("al-url", "welcome.field.errNoSc")),
      async leave(win) { await closeAll(win); await win.js(`DATA = window.__data; window.__data = null; render(); return true;`); } },

    // with the TIDAL login: the button under the link field
    { id: "ONB-10d", kind: "dialog", profile: "typical", layers: ["core", "min", "focus"], boot: "tidal", covers: ["uiAddLibrary"],
      async enter(win) { await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form"); },
      assert: both(shows(".overlay #al-form"), shows(".overlay #al-td"),
        async (win) => (await win.js(`const b = document.getElementById('al-td'); return !!b && b.textContent.includes(t('welcome.tidal.choose')) && b.classList.contains('btn-sm') && !b.classList.contains('btn-primary') && document.getElementById('al-td-picked').hidden`)) || "the TIDAL button is not there, or it has the accent, or a name is shown"),
      leave: closeAll },
    // the picker over the dialog: the collection first, then the account's own, then the saved; one is already in DJ HQ; one has a long name
    { id: "ONB-10e", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "focus"], boot: "tidal", covers: ["tdPicker"],
      async enter(win) { await openPicker(win, () => ({ json: TD_LISTS })); },
      assert: both(shows(".overlay #td-list .opt"), async (win) => {
        const r = await win.js(`const rows = [...document.querySelectorAll('#td-list .opt')];
          return { n: rows.length, first: rows[0] && rows[0].querySelector('.fn').textContent, want: t('welcome.tidal.collection'), taken: rows.filter((r) => r.classList.contains('taken')).length,
            known: rows.filter((r) => r.textContent.includes(t('welcome.tidal.known'))).length, saved: rows.filter((r) => r.textContent.includes(t('welcome.tidal.saved'))).length,
            last: rows[rows.length - 1].querySelector('.fn').textContent, overlays: document.querySelectorAll('.overlay').length, foot: [...document.querySelectorAll('.overlay:last-child .dlg-foot .btn')].length }`);
        if (r.n !== 5) return `${r.n} rows, not 5`;
        if (r.first !== r.want) return `the first row is "${r.first}", not the collection`;
        if (r.taken !== 1 || r.known !== 1) return `${r.taken} rows are taken, ${r.known} say they are already in DJ HQ`;
        if (r.saved !== 1 || !/Deep house/.test(r.last)) return "the saved playlist is not last";
        if (r.overlays !== 2) return `${r.overlays} dialogs, not the picker over the Add dialog`;
        return r.foot === 1 || `${r.foot} buttons in the foot, not Cancel only`;
      }),
      async leave(win) { await closeAll(win); await win.js(TD_OUT); } },
    // choosing one fills the link field and names it under it; the folder field keeps what it had
    { id: "ONB-10h", kind: "dialog", profile: "typical", layers: ["core", "min"], boot: "tidal", covers: ["tdPicker"],
      async enter(win) {
        win.route("POST /api/tidal/lists", () => ({ json: TD_LISTS }));
        await win.js(`${TD_IN} uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(`document.getElementById('al-dir').value = '~/Music/House'; ${clickJs("#al-td")} return true;`);
        await win.waitFor("#td-list .opt");
        await win.js(`${clickJs('#td-list .opt[data-i="2"]')} return true;`);
        await win.idle(); await win.tick(300);
      },
      assert: both(shows(".overlay #al-form"), async (win) => {
        const r = await win.js(`return { url: document.getElementById('al-url').value, dir: document.getElementById('al-dir').value, said: document.getElementById('al-td-picked').textContent,
          shown: !document.getElementById('al-td-picked').hidden, overlays: document.querySelectorAll('.overlay').length, want: t('welcome.tidal.picked', { name: 'Warm up' }) }`);
        if (r.url !== "https://tidal.com/browse/playlist/aaaaaaaa-0002") return `the link field holds "${r.url}"`;
        if (r.dir !== "~/Music/House") return `the folder field holds "${r.dir}"`;
        if (!r.shown || r.said !== r.want) return `the line under the field says "${r.said}", not "${r.want}"`;
        return r.overlays === 1 || `${r.overlays} dialogs are open`;
      }),
      async leave(win) { await closeAll(win); await win.js(TD_OUT); } },
    // the account's playlists could not be read: the reason in the picker, the dialog under it untouched
    { id: "ONB-10f", kind: "dialog", profile: "typical", layers: ["core", "min"], boot: "tidal", covers: ["tdPicker"],
      async enter(win) { await openPicker(win, () => ({ status: 502, json: { error: "could not reach TIDAL (timeout)", code: "td_offline", vars: { error: "timeout" } } })); },
      assert: both(shows(".overlay #td-list .wl-err"), async (win) => {
        // typing a name changes nothing of the failure's message
        await win.js(`const q = document.getElementById('td-q'); q.value = 'warm'; q.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
        await win.idle();
        const r = await win.js(`return { said: document.querySelector('#td-list .wl-err').textContent.trim(), want: errText({ code: 'td_offline', vars: { error: 'timeout' } }), rows: document.querySelectorAll('#td-list .opt').length }`);
        if (r.rows) return "rows are shown beside the failure";
        return r.said === r.want || `the picker says "${r.said}", not "${r.want}"`;
      }),
      async leave(win) { await closeAll(win); await win.js(TD_OUT); } },
    // Esc in the picker gives the keyboard back to the button that opened it, enabled, with the Add dialog still open
    { id: "ONB-10i", kind: "dialog", profile: "typical", layers: ["core", "min"], boot: "tidal", covers: ["tdPicker"],
      async enter(win) {
        win.route("POST /api/tidal/lists", () => ({ json: TD_LISTS }));
        await win.js(`${TD_IN} uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(`document.getElementById('al-td').focus(); return true;`);
        await win.press("Enter");
        await win.waitFor("#td-list .opt");
        await win.press("Escape");
        await win.idle(); await win.tick(300);
      },
      assert: both(shows(".overlay #al-form"), async (win) => {
        const r = await win.js(`const b = document.getElementById('al-td'); return { focus: document.activeElement && document.activeElement.id, disabled: !!b && b.disabled, overlays: document.querySelectorAll('.overlay').length }`);
        if (r.overlays !== 1) return `${r.overlays} dialogs are open, not the Add dialog alone`;
        if (r.disabled) return "the TIDAL button is still disabled";
        return r.focus === "al-td" || `the focus is on "${r.focus}", not on the TIDAL button`;
      }),
      async leave(win) { await closeAll(win); await win.js(TD_OUT); } },
    // a TIDAL link with no login: said under the field, not in a toast
    { id: "ONB-10g", kind: "dialog", profile: "typical", layers: ["core", "min"], boot: "tidal", covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        await win.js(validate("#al-form", "al", "~/Music/House", TD_LIST, { other: true }));
      },
      assert: both(shows(".overlay #al-form"), fieldError("al-url", "err.td_sign_in"),
        async (win) => (await win.js(`return !document.getElementById('toast').classList.contains('show')`)) || "a toast says it too"),
      leave: closeAll },

    // the link is being read: the dialog stays, its fields and its button wait, Cancel does not
    { id: "ONB-10j", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        const h = win.hold("POST /api/library");
        await win.js(`document.getElementById('al-url').value = ${JSON.stringify(SC_URL)}; document.querySelector('.dialog [data-a=ok]').click(); return true;`);
        await h.waitFor(1);
        await win.idle();
      },
      assert: both(shows(".overlay #al-form"), async (win) => (await win.js(`const d = document.querySelector('.dialog'), ok = d.querySelector('[data-a=ok]');
        return ok.disabled && ok.textContent.includes(t('welcome.add.checking')) && document.getElementById('al-url').disabled && !d.querySelector('[data-close]').disabled || 'the dialog does not wait'`))),
      async leave(win) {
        const h = win.held("POST /api/library");
        if (h) h.releaseAll({ status: 400, json: { error: "private", code: "sc_playlist_private" } });
        await win.idle();
        await closeAll(win);
      } },
    // the server could not read it: the reason under the link, the link kept
    { id: "ONB-10k", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["uiAddLibrary"],
      async enter(win) {
        await win.js(`uiAddLibrary(); return true;`); await win.waitFor("#al-form");
        win.route("POST /api/library", () => ({ status: 400, json: { error: "private", code: "sc_playlist_private" } }));
        await win.js(`document.getElementById('al-url').value = ${JSON.stringify(SC_URL)}; document.querySelector('.dialog [data-a=ok]').click(); return true;`);
        await win.waitFor("#al-url.wl-invalid");
      },
      assert: both(shows(".overlay #al-form"), async (win) => (await win.js(`const f = document.getElementById('al-url'), e = document.getElementById('al-url-err');
        return document.activeElement === f && f.value === ${JSON.stringify(SC_URL)} && !f.disabled && !e.hidden && e.textContent.includes(t('err.sc_playlist_private')) || 'the reason is not at the link'`))),
      leave: closeAll },

    // ---- the first frame before the data arrives (ONB-11): one line says the library is loading
    { id: "ONB-11a", kind: "page", profile: "typical", layers: ["core", "min", "large"], fresh: true, hold: ["GET /api/state"], covers: [],
      async enter(win) { await win.held("GET /api/state").waitFor(1); },
      assert: both(shows("#boot .boot-row"), async (win) => {
        const r = await win.js(`return { none: (typeof DATA === 'undefined' || DATA === null) && document.getElementById('app').hidden && document.getElementById('welcome').hidden,
          text: document.getElementById('boot').textContent, want: t('app.boot.loading'), role: document.getElementById('boot').getAttribute('role'),
          tab: [...document.querySelectorAll('#boot *')].some(e => e.tabIndex >= 0) }`);
        if (!r.none) return "the data arrived or a screen is shown";
        if (!r.text.includes(r.want)) return `the loading line says "${r.text}"`;
        if (r.role !== "status") return "the loading line is no status";
        return !r.tab || "the loading line has a stop of the Tab key";
      }),
      async leave() {} },
  ],
  missing: [],
};
