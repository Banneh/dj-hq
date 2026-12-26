/* Sync between computers (group syn): the Settings card in its states, the notes on top of the pages,
 * the Collection card and page, files only in the cloud, the set-up and join dialogs step by step, the
 * differences, Stop syncing, the conflict copies of music files and the keep-offline help.
 *
 * The sync routes are answered inside the page by scripts/lib/sync-mock.js (made-up computers and
 * folders; it never changes), put in place from fixtures/syn/support.js; everything else goes to the
 * run's own server on the sandbox. Ids are SYN- plus the picture's name of the earlier sync screenshots. */
"use strict";
const { until, onPage, tabAroundSummary } = require("../scenario-lib");
const { fixture, setupDocument, scrollTo, dialogEnd, check, has, both, leave } = require("../fixtures/syn/support");

const BASE = ["core", "min"];
/** states that show the profile's own tracks, folders or files also run on the stress data */
const STRESS = ["core", "min", "stress", "stress-min"];
const layers = (o = {}) => [...(o.stress ? STRESS : BASE), ...(o.large ? ["large"] : []), ...(o.palettes ? ["palettes"] : []),
  ...(o.focus ? ["focus"] : []), ...(o.plain ? ["plain-titlebar"] : [])];

const state = (id, kind, o) => ({ id, kind, profile: "typical", layers: layers(o), covers: o.covers || [], crop: o.crop, enter: o.enter, assert: o.assert,
  leave: o.leave || leave, ...(o.routes ? { routes: o.routes } : {}), ...(o.volatile ? { volatile: o.volatile } : {}) });

const CARD = "[data-sync-card]", NOTES = "#page-body > .sync-notes", DIALOG = ".dialog", TOAST = "#toast";
const toastShows = (key, vars) => has("#toast.show", key, vars);
const cardSettings = (fx) => async (win) => { await fixture(win, fx, "settings"); await scrollTo(win, CARD); };

/* ---------- the Settings card ---------- */
/** [fixture, id, the card's state, a part of the card that makes it this one, layers] */
const CARDS = [
  ["off", "card-off", "off", 'button[onclick="syncSetup()"]', {}],
  ["synced", "card-synced", "synced", ".sync-machines li", {}],
  ["alone", "card-alone", "synced", ".sync-alone", {}],
  ["syncing", "card-syncing", "syncing", '.sync-acts button[onclick^="syncNow"][disabled]', {}],
  ["conflicts", "card-conflicts", "conflicts", 'button[onclick^="syncReview"]', { palettes: true }],
  ["private-unset", "card-private-unset", "synced", 'button[onclick="syncPrivateAsk()"]', {}],
  ["error", "card-error", "error", ".sync-pill.sync-red", { palettes: true }],
  ["paused", "card-paused", "paused_update", ".sync-pill.sync-amber", {}],
  ["read-only", "card-read-only", "read_only", ".sync-pill.sync-amber", {}],
  ["waiting", "card-waiting", "waiting_drive", ".sync-pill.sync-amber", {}],
  ["new-computer", "card-new-computer", "new_computer", 'button[onclick="syncNewComputer(true)"]', {}],
].map(([fx, id, st, sel, o]) => state("SYN-" + id, "part", { ...o, crop: CARD, enter: cardSettings(fx),
  assert: both(check(`PAGE === 'settings' && syncState() === ${JSON.stringify(st)}`, `the card is not in state ${st}`),
    check(`document.querySelector('${CARD} .sync-pill').textContent === t('sync.state.${st}')`, "the pill does not name the state"), has(`${CARD} ${sel}`)) }));

/* ---------- the notes on top of the pages ---------- */
/** [fixture, a part of the note that makes it this one, the status that goes with it, a text the note holds] */
const NOTE_FIXTURES = [
  ["new-computer", 'button[onclick^="syncNewComputer(true)"]', "SYNC.st.new_computer", null],
  ["conflicts", 'button[onclick^="syncReview"]', "SYNC.st.state === 'conflicts' && SYNC.st.conflicts > 0", null],
  ["private-unset", 'button[onclick^="syncPrivate(true)"]', "SYNC.st.private_links === 'unset'", null],
  ["locked", ".note-plain", "(SYNC.st.locks || []).some(l => !l.self)", "Studio PC"],
  ["error", 'button[onclick^="syncNow"]', "SYNC.st.state === 'error' && !SYNC.st.new_computer", null],
  ["paused", 'button[onclick^="syncShowCard"]', "SYNC.st.state === 'paused_update'", null],
].map(([fx, sel, status, text]) => state("SYN-notes-" + fx, "part", { crop: NOTES,
  async enter(win) { await fixture(win, fx, "missing"); },
  assert: both(onPage("missing"), has(`${NOTES} ${sel}`), check(status, "the status is not the fixture's"),
    check(`${JSON.stringify(text)} === null || document.querySelector('${NOTES}').textContent.includes(${JSON.stringify(text)})`, `the note does not name ${text}`)) }));

/* ---------- files only in the cloud (the music side's fields, put on this server's rows here) ---------- */
const CLOUD_ROWS = `for (const r of (DATA.tracks || []).filter(r => r.file).slice(0, 3)) Object.assign(r, { cloud_only: true, unprobed: true, tagged: null, incompat: null });
  const first = (DATA.tracks || []).filter(r => r.file && !r.cloud_only)[0]; if (first) Object.assign(first, { cloud_only: true, tagged: false });
  DATA.cloud_only = 4;`;

/* ---------- set up sync ---------- */
const waitWiz = (expr) => (win) => win.waitFor(`!!(SYNC.wiz && ${expr})`);
const wizChecked = waitWiz("SYNC.wiz.check && !SYNC.wiz.check.busy");
async function openSetup(win) {
  await fixture(win, "off-private", "settings");
  await win.js(`syncSetup(); return true;`);
  await waitWiz("SYNC.wiz.det && SYNC.wiz.privNames.length")(win);
  await win.idle();
}
async function setupToFolder(win) {   // the folder step with the drive's own folder chosen and checked
  await openSetup(win);
  await win.js(`syncWizPick(0); return true;`);
  await wizChecked(win); await win.idle();
}
async function setupToWhat(win) { await setupToFolder(win); await win.js(`await syncWizNext(); return true;`); await win.idle(); }
async function setupToOffline(win) { await setupToWhat(win); await win.js(`syncWizPriv('accepted'); await syncWizNext(); return true;`); await win.idle(); }
const wizStep = (step, extra) => both(check(`SYNC.wiz && SYNC.wiz.mode === 'enable' && SYNC.wiz.step === ${JSON.stringify(step)}`, `the set-up dialog is not at ${step}`), has(DIALOG), ...(extra ? [extra] : []));
const otherFolder = (path) => async (win) => {
  await openSetup(win);
  await win.js(`syncWizPick('other'); document.querySelector('.dialog input[data-k=other]').value = ${JSON.stringify(path)}; syncWizCheckOther(); return true;`);
  await wizChecked(win); await win.idle();
};

/* ---------- use a setup from a cloud folder ---------- */
const NO_LIBS = `window.__data = DATA; DATA = Object.assign({}, DATA, { libraries: [] }); render(); return true;`;
async function openJoin(win) {
  await fixture(win, "join", "missing");
  await win.js(NO_LIBS);
  await win.js(`syncJoin(); return true;`);
  await waitWiz("SYNC.wiz.det")(win); await win.idle();
}
async function joinToFolder(win) { await openJoin(win); await win.js(`syncWizPick(0); return true;`); await wizChecked(win); await win.idle(); }
async function joinToRoots(win) {
  await joinToFolder(win);
  await win.js(`syncWizNext(); return true;`);
  await win.waitFor("!!(SYNC.wiz && SYNC.wiz.step === 'roots' && SYNC.wiz.plan)"); await win.idle();
}
async function joinRootsChosen(win) {
  await joinToRoots(win);
  await win.js(`${HOME} await syncRootProbe(1, home + '/Music/Techno'); syncRootAway(2, true); syncAmbPick(0, 1); return true;`);
  await win.idle(); await dialogEnd(win);
}
async function joinToWhat(win) { await joinRootsChosen(win); await win.js(`await syncWizNext(); return true;`); await win.idle(); }
async function joinToOffline(win) {
  await joinToWhat(win);
  await win.js(`syncWizPriv('declined'); syncWizBulk('ask'); syncWizMachine('inbox_dir', true); await syncWizNext(); return true;`); await win.idle();
}
const HOME = String.raw`const root0 = ((DATA.collection && DATA.collection.roots) || [])[0]; const home = root0.path.replace(/[\\/]Music([\\/].*)?$/, '');`;
const joinStep = (step, extra) => both(check(`SYNC.wiz && SYNC.wiz.mode === 'join' && SYNC.wiz.step === ${JSON.stringify(step)}`, `the join dialog is not at ${step}`), has(DIALOG), ...(extra ? [extra] : []));

/* ---------- the differences, Stop syncing, the conflict copies ---------- */
async function openReview(win) {
  await fixture(win, "conflicts", "settings");
  await win.js(`syncReview(); return true;`);
  await win.waitFor("!!(SYNC.rev && SYNC.rev.items)"); await win.idle();
}
async function openStop(win) {
  await fixture(win, "synced", "settings");
  await win.js(`syncStop(); return true;`);
  await win.waitFor(".dialog input[name=sync-stop]"); await win.idle();
}
const pickStopAll = `const r = document.querySelector('.dialog input[name=sync-stop][value=all]'); r.checked = true; r.dispatchEvent(new Event('change')); return true;`;
/** a faked answer of one route in the page (the sync mock answers the rest), until the state ends */
const overRoute = (route, answerJs) => `window.__fetchOver = window.__fetchOver || window.fetch; const before = window.fetch;
  window.fetch = async (u, i) => { if (String(u).startsWith(${JSON.stringify(route)})) { ${answerJs} } return before(u, i); }; return true;`;
const json = (status, body) => `return new Response(JSON.stringify(${body}), { status: ${status}, headers: { 'Content-Type': 'application/json' } });`;

/* ---------- a long list of differences (SYN-review-many) ---------- */
/** the median Tab must stay within one look at the dialog's controls (tabStops, which the shell did before the radio
 *  groups too) times MANY_SCAN plus 1 ms, and under MANY_TAB_MS on any computer. The bound follows the computer's
 *  speed; a rule that works on each radio against the whole list takes 30 times the look or more with 1000 */
const MANY = 1000, MANY_TAB_MS = 16, MANY_SCAN = 1.5;
const MANY_KEYS = new WeakMap(), MANY_RUN = new WeakMap();   // per window: what the keys did, what was measured
/** the differences the page reads: `n` settings of made-up names, each with its two values */
const manyConflicts = (n) => overRoute("/api/sync/conflicts", `const now = Date.now(), items = [];
  for (let i = 0; i < ${n}; i++) items.push({ id: 'm' + i, doc: 'shared/settings', key: '["prefs","p' + i + '"]', kind: 'pref', label: 'Setting ' + (i + 1),
    local: { value: 'one ' + i, at: now - 60000, machine_name: 'This computer' }, remote: { value: 'two ' + i, at: now - 120000, machine_name: 'Studio PC' } });
  ${json(200, "{ items }")}`);
/** page code: the app's Tab stops against the rule worked out radio by radio (each against its whole group, slow but
 *  independent of tabOrder), and the time of 21 Tab presses handled by the dialog, Tab and Shift+Tab in turn from the
 *  middle of the list (the real clock: the page clock stands) */
const manyMeasure = (n) => `const all = tabStops(), stops = tabOrder(all);
  const slow = all.filter(x => { if (x.type !== 'radio' || !x.name) return true;
    const g = all.filter(y => y.type === 'radio' && y.name === x.name && y.form === x.form); return x === (g.find(y => y.checked) || g[0]); });
  const same = stops.length === slow.length && stops.every((x, i) => x === slow[i]);
  const radios = stops.filter(x => x.type === 'radio');
  const perItem = radios.length === ${n} && radios.every((r, i) => r.dataset.cf === 'm' + i && r.dataset.side === (i === 3 ? 'remote' : 'local'));
  const clock = () => Performance.prototype.now.call(performance);
  const from = document.querySelector('.dialog input[data-cf="m${n / 2}"][data-side="local"]'), next = document.querySelector('.dialog input[data-cf="m${n / 2 + 1}"][data-side="local"]');
  from.focus();
  const times = []; let moved = true;
  for (let i = 0; i < 21; i++) {
    const a = document.activeElement, t0 = clock();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: i % 2 === 1, bubbles: true, cancelable: true }));
    times.push(clock() - t0);
    if (document.activeElement !== (i % 2 ? from : next)) moved = false;
  }
  const scans = [];
  for (let i = 0; i < 21; i++) { const t0 = clock(); tabStops(); scans.push(clock() - t0); }
  const mid = l => l.slice().sort((x, y) => x - y)[10];
  return { same, stops: stops.length, slow: slow.length, perItem, radios: radios.length, moved, times, median: mid(times), scan: mid(scans) };`;

module.exports = {
  contract: 1,
  group: { id: "syn", title: "Sync between computers" },
  setupDocument,
  states: [
    ...CARDS,
    state("SYN-card-what", "part", { crop: CARD,
      async enter(win) { await cardSettings("synced")(win); await win.js(`const d = document.querySelector('.sync-what'); d.open = true; SYNC.whatOpen = true; return true;`); await scrollTo(win, CARD); },
      assert: both(check(`syncState() === 'synced' && SYNC.whatOpen`, "What is synced is not open"), has(".sync-what[open] .sync-what-body")) }),
    state("SYN-settings-page", "page", { stress: true, large: true, focus: true, plain: true, covers: ["page:settings"],
      async enter(win) {
        await cardSettings("synced")(win);
        await win.js(`const d = document.querySelector('.sync-what'); d.open = true; SYNC.whatOpen = true; return true;`);
        await scrollTo(win, CARD);
      },
      assert: both(onPage("settings"), check(`syncState() === 'synced'`, "the card is not synced"), has(CARD)) }),

    /* the Collection card (Settings) and the Collection page */
    ...["dormant", "locked"].map((fx) => state("SYN-collection-settings-" + fx, "part", { stress: true, crop: "[data-shot]",
      async enter(win) {
        await fixture(win, fx, "settings");
        await win.js(`const c = document.querySelector('[data-sync-coll]:not(:empty)') || document.querySelector('.sync-root-tags:not(:empty)');
          const card = c && c.closest('.card'); if (card) card.setAttribute('data-shot', '1'); return true;`);
        await scrollTo(win, "[data-shot]");
      },
      assert: both(onPage("settings"), has("[data-shot]"),
        fx === "dormant" ? has("[data-shot] button.sync-map") : has("[data-shot] .sync-tag, [data-shot] .tag", "sync.coll.locked", { machine: "Studio PC" }))
    })),
    state("SYN-collection-page", "page", { stress: true, large: true, plain: true, covers: ["page:collection"],
      async enter(win) {
        await fixture(win, "dormant", "collection");
        await until(win, "COLL && COLL.files && document.querySelectorAll('#page-body .tr').length > 0");
      },
      assert: both(onPage("collection"), has(NOTES), has(`${NOTES} button[onclick^="syncAudioReview"]`)) }),
    state("SYN-collection-unsynced", "part", { crop: NOTES,
      async enter(win) { await fixture(win, "unsynced", "collection"); },
      assert: both(onPage("collection"), has(`${NOTES} button[onclick="syncSetup()"]`), check(`syncUnsynced().length > 0`, "no folder in a cloud drive is named")) }),

    /* files only in the cloud */
    state("SYN-cloud-prepare", "page", { stress: true, large: true, plain: true, covers: ["page:prepare"],
      async enter(win) { await fixture(win, "synced", "prepare"); await win.js(CLOUD_ROWS + ` render(); return true;`); },
      assert: both(onPage("prepare"), has('#page-body button[onclick^="syncKeepHelp"]'), check(`DATA.cloud_only === 4`, "no file is only in the cloud")) }),
    state("SYN-cloud-have", "page", { stress: true, large: true, covers: ["page:have"],
      async enter(win) {
        await fixture(win, "synced", "have");
        await win.js(`HFILTER = 'all'; ` + CLOUD_ROWS + ` go('have'); render(); return true;`);
      },
      assert: both(onPage("have"), has("#page-body .tr", "common.cloud.label")) }),
    state("SYN-cloud-collection", "page", { stress: true, large: true, covers: ["page:collection"],
      async enter(win) {
        await fixture(win, "synced", "collection");
        await until(win, "COLL && COLL.files && document.querySelectorAll('#page-body .tr').length > 0");
        await win.js(`if (COLL && COLL.files) { COLL.files.filter(f => f.file !== false).slice(0, 3).forEach(f => Object.assign(f, { cloud_only: true, unprobed: true, tagged: null, incompat: null })); COLL.cloud_only = 3; } render(); return true;`);
      },
      assert: both(onPage("collection"), has("#page-body .tr", "common.cloud.label")) }),
    // Track analysis: its deck redraws every animation frame, so the loop is stopped the moment the page
    // opens (as group key does); no file is opened, so nothing plays
    state("SYN-cloud-keys", "page", { stress: true, large: true, covers: ["page:keys"],
      async enter(win) {
        await fixture(win, "synced", null);
        await win.js(`go('keys'); cancelAnimationFrame(KP.raf); KP.raf = -1; return true;`);
        await until(win, "KEYS && !KEYS.error && !KEYS_BUSY && document.querySelectorAll('#page-body .kp-row').length > 0");
        await win.js(`cancelAnimationFrame(KP.raf); KP.raf = -1; KEYS.files.slice(0, 3).forEach(f => { f.cloud_only = true; }); render(); return true;`);
      },
      assert: both(onPage("keys"), has("#page-body .kp-cloud"), check(`document.querySelectorAll('#page-body .kp-cloud').length === 3`, "the cloud label is not on three rows")) }),
    state("SYN-cloud-report-toast", "part", { crop: TOAST,
      async enter(win) {
        await fixture(win, "synced", "prepare");
        await win.js(`toast(fileReport({ done: 3, errors: [], error_items: [], cloud_only: 2, stopped: { code: 'sync_locked', text: 'x', vars: { machine_name: 'Studio PC', op: 'tags', since: Date.now() } } }, 'tags.tagFailed', 'tags.tagDone')[0], true); return true;`);
      },
      assert: both(has("#toast.show.err"), check(`document.querySelector('#toast').textContent.includes('Studio PC')`, "the toast does not name the computer")) }),
    state("SYN-undo-changed", "part", { crop: DIALOG,
      async enter(win) {
        await fixture(win, "synced", "prepare");
        await win.js(overRoute("/api/undo", json(200, `Object.assign({}, DATA, { undo_report: { done: 0, errors: [], error_items: [],
          changed: [{ key: 'f:x', at: 1, name: 'Ida Lennox - Second Sun (Extended Mix).wav' }] } })`)));
        await win.js(`undoRefs([{ key: 'f:x', at: 1 }]); return true;`);
        await win.waitFor(".dialog"); await win.idle();
      },
      assert: has(DIALOG, "common.undoChanged.title") }),

    /* the notes on top of the pages */
    ...NOTE_FIXTURES,

    /* set up sync, step by step */
    state("SYN-setup-1-folder", "part", { crop: DIALOG, focus: true, covers: ["syncWizard"], enter: openSetup,
      assert: wizStep("folder", check(`SYNC.wiz.det && SYNC.wiz.det.candidates.length === 2`, "the drives were not found")) }),
    state("SYN-setup-1-refused", "part", { crop: DIALOG, enter: otherFolder("/"),
      assert: wizStep("folder", check(`SYNC.wiz.check && SYNC.wiz.check.ok === false && !!SYNC.wiz.check.error`, "the folder was not refused")) }),
    state("SYN-setup-1-not-cloud", "part", { crop: DIALOG, enter: otherFolder("/Volumes/NAS/sync"),
      assert: wizStep("folder", check(`SYNC.wiz.check && SYNC.wiz.check.ok === true && (SYNC.wiz.check.warnings || []).includes('not_cloud')`, "no warning that it is not a cloud folder")) }),
    state("SYN-setup-1-ok", "part", { crop: DIALOG, enter: setupToFolder,
      assert: wizStep("folder", check(`SYNC.wiz.check && SYNC.wiz.check.ok === true && !(SYNC.wiz.check.warnings || []).length`, "the folder is not checked ok")) }),
    state("SYN-setup-2-what", "part", { crop: DIALOG, enter: setupToWhat,
      assert: wizStep("what", check(`SYNC.wiz.privAsk && !SYNC.wiz.priv`, "the private links are not asked about")) }),
    state("SYN-setup-2-what-chosen", "part", { crop: DIALOG,
      async enter(win) { await setupToWhat(win); await win.js(`syncWizPriv('accepted'); return true;`); },
      assert: wizStep("what", check(`SYNC.wiz.priv === 'accepted'`, "the private links are not chosen")) }),
    state("SYN-setup-3-offline", "part", { crop: DIALOG, enter: setupToOffline, assert: wizStep("offline", has(".sync-keep")) }),
    state("SYN-setup-4-done", "part", { crop: DIALOG,
      async enter(win) { await setupToOffline(win); await win.js(`syncWizApply(); return true;`); await win.waitFor("!!(SYNC.wiz && SYNC.wiz.step === 'done')"); await win.idle(); },
      assert: wizStep("done", check(`SYNC.st && SYNC.st.enabled`, "sync is not on")) }),

    /* use a setup from a cloud folder */
    state("SYN-welcome-join", "page", { large: true, plain: true,
      async enter(win) { await fixture(win, "join", "missing"); await win.js(NO_LIBS); },
      assert: check(`!document.getElementById('welcome').hidden && !!document.querySelector('#welcome .sync-welcome')`, "the welcome screen has no join button") }),
    state("SYN-join-1-folder", "part", { crop: DIALOG, covers: ["syncWizard"], enter: joinToFolder,
      assert: joinStep("folder", check(`SYNC.wiz.check && SYNC.wiz.check.ok && SYNC.wiz.check.profile`, "the folder has no setup")) }),
    state("SYN-join-2-roots", "part", { crop: DIALOG, enter: joinToRoots,
      assert: joinStep("roots", check(`SYNC.wiz.plan && SYNC.wiz.plan.roots.length === 3`, "the setup's folders are not listed")) }),
    state("SYN-join-2-roots-chosen", "part", { crop: DIALOG, enter: joinRootsChosen,
      assert: joinStep("roots", check(`SYNC.wiz.away[SYNC.wiz.plan.roots[2].uid] && SYNC.wiz.files[SYNC.wiz.plan.files_ambiguous[0].key]`, "the folders are not chosen")) }),
    state("SYN-join-3-what", "part", { crop: DIALOG, enter: joinToWhat,
      assert: joinStep("what", has(".sync-block")) }),
    state("SYN-join-3-what-bottom", "part", { crop: DIALOG,
      async enter(win) {
        await joinToWhat(win);
        await win.js(`syncWizPriv('declined'); syncWizBulk('ask'); syncWizMachine('inbox_dir', true); return true;`);
        await win.idle(); await dialogEnd(win);
      },
      assert: joinStep("what", check(`SYNC.wiz.priv === 'declined' && SYNC.wiz.bulk === 'ask'`, "the choices are not made")) }),
    // Other local data from the keyboard: Tab and Shift+Tab around its summary, closed and open, each step checked
    // on its own (scenario-lib tabAroundSummary); the picture: open, the focus on its summary
    state("SYN-join-3-what-keys", "part", { crop: DIALOG,
      async enter(win) { await joinToWhat(win); await tabAroundSummary(win, ".dialog .sync-local-more"); },
      assert: joinStep("what", check(`document.querySelector('.dialog .sync-local-more').open && document.activeElement === document.querySelector('.dialog .sync-local-more > summary')`,
        "Other local data is not open with the focus on its summary")) }),
    state("SYN-join-4-offline", "part", { crop: DIALOG, enter: joinToOffline, assert: joinStep("offline", has(".sync-keep")) }),
    state("SYN-join-5-done", "part", { crop: DIALOG,
      async enter(win) { await joinToOffline(win); await win.js(`syncWizApply(); return true;`); await win.waitFor("!!(SYNC.wiz && SYNC.wiz.step === 'done')"); await win.idle(); },
      assert: joinStep("done", check(`SYNC.st && SYNC.st.enabled && SYNC.wiz.result`, "sync is not on")) }),

    /* the differences, Stop syncing, the conflict copies, the keep-offline help */
    state("SYN-review", "part", { crop: DIALOG, palettes: true, covers: ["syncReview"], enter: openReview,
      assert: both(check(`SYNC.rev && SYNC.rev.items.length === 5`, "the differences are not listed"), has(DIALOG, "sync.cf.chosen", { n: "0", total: "5" })) }),
    state("SYN-review-picked", "part", { crop: DIALOG,
      async enter(win) { await openReview(win); await win.js(`syncRevPick(0, 'remote'); syncRevPick(2, 'local'); return true;`); await win.idle(); await dialogEnd(win); },
      assert: check(`SYNC.rev && Object.keys(SYNC.rev.picks).length === 2`, "two choices were not made") }),
    // the menu of the choice for every difference, open over the foot of the dialog
    state("SYN-review-bulk", "part", { crop: "body", covers: ["syncRevBulk"],
      async enter(win) { await openReview(win); await win.js(`document.querySelector('.dialog [data-k="bulk"]').click(); return true;`); await win.idle(); },
      assert: check(`!!document.querySelector('.menu.show') && document.querySelectorAll('.menu .menu-item').length === 2`, "the menu is not open") }),
    // from the keyboard: the menu opens and closes, the focus is back on its button; nothing is chosen
    state("SYN-review-keys", "part", { crop: DIALOG,
      async enter(win) {
        await openReview(win);
        await win.js(`document.querySelector('.dialog [data-k="bulk"]').focus(); return true;`);
        await win.press("Down"); await win.idle();
        await win.press("Escape"); await win.idle();
      },
      // (a closed menu fades out: it is no longer .show)
      assert: both(check(`!document.querySelector('.menu.show') && document.activeElement === document.querySelector('.dialog [data-k="bulk"]')`,
        "the focus is not back on the choice for every difference"), check(`SYNC.rev && !Object.keys(SYNC.rev.picks).length`, "a key chose a value")) }),
    // a thousand differences (two radios each), the remote value of the fourth picked: one Tab stop per difference
    // (the picked radio, else the first), in the list's order, the same as the rule worked out radio by radio;
    // Tab and Shift+Tab go from one difference to the next and back, the last one on to the choice for every
    // difference; the median Tab in the dialog takes about one look at its controls (MANY_SCAN, MANY_TAB_MS)
    state("SYN-review-many", "part", { stress: true, crop: DIALOG,
      async enter(win) {
        await fixture(win, "conflicts", "settings");
        await win.js(manyConflicts(MANY));
        await win.js(`syncReview(); return true;`);
        await win.waitFor(`!!(SYNC.rev && SYNC.rev.items && SYNC.rev.items.length === ${MANY})`); await win.idle();
        await win.js(`document.querySelector('.dialog input[data-cf="m3"][data-side="remote"]').click(); return true;`); await win.idle();
        const keys = [];
        const at = (cf, side) => `document.activeElement === document.querySelector('.dialog input[data-cf="${cf}"][data-side="${side}"]')`;
        const step = async (what, expr) => keys.push((await win.js(`return !!(${expr})`)) ? null : what);
        await win.js(`document.querySelector('.dialog input[data-cf="m3"][data-side="remote"]').focus(); return true;`);
        await win.press("Tab"); await step("Tab from the fourth difference did not go to the fifth", at("m4", "local"));
        await win.press("Shift+Tab"); await step("Shift+Tab did not come back to the fourth difference's picked value", at("m3", "remote"));
        await win.press("Shift+Tab"); await step("Shift+Tab did not go to the third difference", at("m2", "local"));
        await win.js(`document.querySelector('.dialog input[data-cf="m${MANY - 1}"][data-side="local"]').focus(); return true;`);
        await win.press("Tab"); await step("Tab from the last difference did not go on to the choice for every difference", `document.activeElement === document.querySelector('.dialog [data-k="bulk"]')`);
        MANY_KEYS.set(win, keys.filter(Boolean));
        MANY_RUN.set(win, await win.js(manyMeasure(MANY)));
      },
      assert: async (win) => {
        const keys = MANY_KEYS.get(win) || ["the keys were not tried"], m = MANY_RUN.get(win);
        if (keys.length) return keys.join("; ");
        if (!m || !m.same) return `the Tab stops differ from the rule worked out radio by radio (${m ? m.stops + " against " + m.slow : "not measured"})`;
        if (!m.perItem) return `the radios among the stops are not one per difference in order, the picked one for the fourth (${m.radios} radio stops)`;
        if (!m.moved) return "the measured presses did not move between two differences";
        const bound = Math.min(MANY_TAB_MS, m.scan * MANY_SCAN + 1);
        return m.median < bound || `the median Tab took ${m.median.toFixed(1)} ms with ${MANY} differences (want under ${bound.toFixed(1)} ms: ` +
          `a look at the dialog's controls takes ${m.scan.toFixed(1)} ms; times ${m.times.map((x) => x.toFixed(1)).join(", ")})`;
      } }),
    state("SYN-stop", "part", { crop: DIALOG, focus: true, covers: ["syncStop#dialog"], enter: openStop,
      assert: both(has(DIALOG, "sync.stop.title"), check(`document.querySelector('.dialog input[name=sync-stop]:checked').value === 'none'`, "the first choice is not on")) }),
    state("SYN-stop-all", "part", { crop: DIALOG,
      async enter(win) { await openStop(win); await win.js(pickStopAll); await win.idle(); },
      assert: both(has(DIALOG, "sync.stop.title"), check(`!document.querySelector('.sync-stop-all').hidden && document.querySelector('.dialog [data-a=ok]').disabled`, "the warning is not shown")) }),
    state("SYN-audio", "part", { crop: DIALOG, covers: ["syncAudioReview#dialog"],
      async enter(win) {
        await fixture(win, "dormant", "collection");
        await win.js(`syncAudioReview(); return true;`);
        await win.waitFor(".dialog [data-act]"); await win.idle();
      },
      assert: both(has(DIALOG, "sync.audio.title"), check(`SYNC.audDlg && SYNC.audio.length === 3`, "the conflict copies are not listed")) }),
    state("SYN-keep-help", "part", { crop: DIALOG, covers: ["syncKeepHelp"],
      async enter(win) { await fixture(win, "dormant", "collection"); await win.js(`syncKeepHelp('gdrive'); return true;`); await win.waitFor(".dialog .sync-keep"); await win.idle(); },
      assert: has(DIALOG, "sync.keep.title") }),

    /* 423: another computer is at work in the folder */
    state("SYN-locked-toast", "part", { crop: TOAST,
      async enter(win) {
        await fixture(win, "locked", "missing");
        await win.js(`try { await api('/api/tag', { all: true }); } catch (e) { toast(errText(e), true); } return true;`);
      },
      assert: both(has("#toast.show.err"), check(`document.querySelector('#toast').textContent.includes('Studio PC')`, "the toast does not name the computer")) }),

    /* the confirmations and the branches that the pictures above never reach */
    state("SYN-private-stop", "dialog", { covers: ["syncPrivateStop#uiConfirm"],
      async enter(win) { await fixture(win, "synced", "settings"); await scrollTo(win, CARD); await win.click(`${CARD} button[onclick="syncPrivateStop()"]`); await win.waitFor(".dialog"); },
      assert: has(DIALOG, "sync.priv.stopTitle") }),
    state("SYN-private-stopped", "toast", { covers: ["syncPrivateStop#stopped"],
      async enter(win) {
        await fixture(win, "synced", "settings");
        await win.click(`${CARD} button[onclick="syncPrivateStop()"]`); await win.waitFor(".dialog [data-a=ok]");
        await win.click(".dialog [data-a=ok]"); await win.waitFor("!!document.querySelector('#toast.show')");
      },
      assert: both(toastShows("sync.priv.stopped"), check(`SYNC.st.private_links === 'declined'`, "private links were not stopped")) }),
    state("SYN-private-ask", "dialog", { covers: ["syncPrivateAsk"],
      async enter(win) { await fixture(win, "private-unset", "settings"); await scrollTo(win, CARD); await win.click(`${CARD} button[onclick="syncPrivateAsk()"]`); await win.waitFor(".dialog"); },
      assert: has(DIALOG, "sync.priv.title") }),
    state("SYN-stop-done-all-kept", "toast", { covers: ["syncStop#doneAllKept"],
      async enter(win) {
        await openStop(win);
        await win.js(overRoute("/api/sync/disable", `const folder = SYNC.st.folder, res = await before(u, i), j = await res.json(); window.__kept = folder;
          return new Response(JSON.stringify(Object.assign(j, { removed: { gone: false, folder } })), { status: 200, headers: { 'Content-Type': 'application/json' } });`));
        await win.js(pickStopAll); await win.js(`const s = document.querySelector('.dialog [data-k=sure]'); s.checked = true; s.dispatchEvent(new Event('change')); return true;`); await win.idle();
        await win.click(".dialog [data-a=ok]"); await win.waitFor("!!document.querySelector('#toast.show')");
      },
      assert: both(has("#toast.show"), check(`!!window.__kept && document.querySelector('#toast').textContent.includes(t('sync.stop.doneAllKept', { folder: window.__kept }))`, "the toast does not name the folder that stays")) }),
    state("SYN-stop-failed", "toast", { covers: ["syncStop#failed"],
      async enter(win) {
        await openStop(win);
        await win.js(overRoute("/api/sync/disable", json(500, `{ error: 'sync_timeout', code: 'sync_timeout', message: 'sync: sync_timeout' }`)));
        await win.click(".dialog [data-a=ok]"); await win.waitFor("!!document.querySelector('#toast.show')");
      },
      assert: both(has("#toast.show.err"), check(`SYNC.st.enabled`, "sync was stopped")) }),
    state("SYN-audio-none", "toast", { covers: ["syncAudioReview#none"],
      async enter(win) {
        await fixture(win, "dormant", "collection");
        await win.js(`window.__mock.S.audio = []; await syncAudioReview(); return true;`); await win.waitFor("!!document.querySelector('#toast.show')");
      },
      assert: toastShows("sync.audio.none") }),
    state("SYN-map-root", "dialog", { covers: ["syncMapRoot"],
      routes: { "POST /api/pick-folder": () => ({ json: { unsupported: true } }) },
      async enter(win) {
        await fixture(win, "dormant", "settings");
        await scrollTo(win, "button.sync-map");
        await win.click("button.sync-map"); await win.waitFor("#tp-path");
      },
      assert: both(has(DIALOG, "sync.coll.mapTitle", { label: "Techno" }), has("#tp-path")) }),
  ],
  missing: [],
};

