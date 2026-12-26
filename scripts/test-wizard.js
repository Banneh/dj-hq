/* Offline checks of the first-run wizard's logic (web/pages/welcome.js), the tour's start guard (web/tour.js)
 * and the tour's sample data (web/demo.js), run against the page's own scripts in a node vm with a small fake
 * DOM and a fake server (every request is recorded):
 *
 *   node scripts/test-wizard.js            (the files of web/)
 *   node scripts/test-wizard.js --old DIR  (welcome.js from DIR/pages/, tour.js and demo.js from DIR: the
 *                                           regression proof, the tests named U* must fail on the old files)
 *
 * - U4, U53: a SoundCloud link whose first read failed leaves nothing on the server (the wizard's add sends
 *   drop_failed); a corrected link of either kind is a new add, and No / Back / Finish have nothing to remove;
 * - U6: the automatic tour waits for a playlist whose read failed or never finished;
 * - U7: a restarted wizard shows the saved SoundCloud answer;
 *
 * - U12: a SoundCloud answer a joined sync brought is not asked again, also when the wizard was drawn before the
 *   sync status arrived (the real syncTake of web/sync.js); while no status has arrived (the first poll failed:
 *   the real syncPoll) a saved answer is shown, not asked, and nothing is posted over it;
 * - U66: the tour's closing text names only items the ⋯ menu (libraryMenu) shows in the user's scope;
 * - U79: ? opens the Guide with no saved playlist too (the Guide button's own eligibility), not during the wizard;
 * - U8: with SoundCloud off the tour's sample data and its step texts leave SoundCloud out;
 *
 * Nothing is read but the web folder: no server, no data folder, no music file. Prints one line per test and
 * "N passed, N failed"; exit 1 when a test failed. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const WEB = path.join(__dirname, '..', 'web');
const oldAt = process.argv.indexOf('--old');
const OLD = oldAt > 0 ? path.resolve(process.argv[oldAt + 1]) : null;
const read = rel => fs.readFileSync(path.join(WEB, rel), 'utf8');
const OLD_FILES = ['pages/welcome.js', 'tour.js', 'demo.js', 'guide.js'];
const readFrom = rel => fs.readFileSync(OLD && OLD_FILES.includes(rel) ? path.join(OLD, rel) : path.join(WEB, rel), 'utf8');

const INDEX = read('index.html');
const SRCS = [...INDEX.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const LANG = SRCS.filter(s => s.startsWith('lang/'));
const SCRIPTS = ['i18n.js', ...LANG, 'app.js', 'shortcuts.js', 'pages/welcome.js', 'pages/setup.js', 'demo.js', 'tour.js'];

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

/** a fake element: enough for the scripts at load (nothing is found, nothing is drawn) */
function fakeEl() {
  const attrs = {};
  return {
    attrs, style: {}, dataset: {}, children: [], innerHTML: '', textContent: '', hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: k => (k in attrs ? attrs[k] : null), removeAttribute(k) { delete attrs[k]; },
    hasAttribute: k => k in attrs, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    appendChild(c) { return c; }, remove() {}, contains: () => false, closest: () => null, focus() {},
  };
}

const SC_URL = 'https://soundcloud.com/you/sets/trance-selection';
const LIB1 = { id: 'lib1', name: 'lib1' };
/** the server's view; `over` replaces fields */
const view = (over = {}) => ({
  libraries: [], active: null, ready: false, can_pick: false, settings: { refresh_min: 15 }, collection: { roots: [] },
  tracks: [], have: 0, missing: 0, new_count: 0, device: 'xdj-700', ...over,
});

/** A page: the scripts of the wizard in one context, English, render and toast stubbed. Its fetch answers
 *  /api/state, /api/settings, /api/library and /api/prefs from P.server; P.calls records every request. */
function page({ sync = false, guide = false } = {}) {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const docListeners = [];   // what the scripts registered on the document: [type, fn]
  const document = {
    documentElement: fakeEl(), body: fakeEl(), hidden: false, activeElement: null,
    addEventListener(type, fn) { docListeners.push([type, fn]); }, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => fakeEl(), getElementById: () => null, hasFocus: () => true,
  };
  const P = { calls: [], toasts: [], acts: [], state: view(), library: null, collection: null };
  const ctx = {
    document, localStorage: storage, sessionStorage: storage, console, URL,
    navigator: { language: 'en', languages: ['en'], platform: 'MacIntel', userAgent: 'node' },
    location: { search: '', href: 'http://127.0.0.1:1/', hostname: '127.0.0.1', reload() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: f => setTimeout(f, 0),
    addEventListener() {}, removeEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const J = vm.runInContext('JSON', ctx);   // answers are made in the page's own realm
  ctx.fetch = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase(), p = String(url).split('?')[0];
    const body = init.body ? JSON.parse(init.body) : undefined;
    P.calls.push({ method, path: p, body });
    let r;
    if (method === 'GET' && p === '/api/state') r = { status: 200, json: P.state };
    else if (method === 'POST' && p === '/api/settings') {
      P.state = { ...P.state, settings: { ...P.state.settings, ...body, sc_choice: true } };
      r = { status: 200, json: P.state };
    } else if (method === 'POST' && p === '/api/library') r = P.library ? await P.library(body) : { status: 200, json: P.state };
    else if (method === 'POST' && p === '/api/collection' && P.collection) r = await P.collection(body);
    else if (method === 'POST' && p === '/api/scan/progress') r = { status: 200, json: { busy: true, found: 4000, probed: 10 } };
    else if (method === 'POST' && p === '/api/prefs') r = { status: 200, json: {} };
    else if (method === 'GET' && p === '/api/sync/status' && P.syncStatus) r = P.syncStatus();
    else r = { status: 404, json: { error: 'not found' } };
    const text = JSON.stringify(r.json);
    return { status: r.status, ok: r.status < 300, json: async () => J.parse(text), text: async () => text, headers: { get: () => 'application/json' } };
  };
  const guideKeys = [];   // the keydown listeners guide.js registered at load
  for (const s of [...SCRIPTS, ...(sync ? ['sync.js'] : []), ...(guide ? ['guide.js'] : [])]) {
    const src = readFrom(s), before = docListeners.length;
    vm.runInContext(src, ctx, { filename: (OLD && OLD_FILES.includes(s) ? OLD : 'web') + '/' + s });
    if (s === 'guide.js') guideKeys.push(...docListeners.slice(before).filter(l => l[0] === 'keydown').map(l => l[1]));
  }
  P.guideKeys = guideKeys;
  ctx.__P = P;
  vm.runInContext(`
    I18N.init('en');
    toast = (msg, isErr, ms, action) => { __P.toasts.push([String(msg), !!isErr]); if (action) __P.acts.push(action.label); };
    render = () => {};
    APP = Object.assign(APP, { platform: 'darwin', sc: true });`, ctx);
  P.run = code => vm.runInContext(code, ctx);
  /** set the page's DATA to the server's view */
  P.sync = () => { ctx.__v = J.parse(JSON.stringify(P.state)); P.run('DATA = __v'); };
  P.set = (name, value) => { ctx.__v = J.parse(JSON.stringify(value)); P.run(`${name} = __v`); };
  P.sent = (op, id) => P.calls.filter(c => c.path === '/api/library' && c.body && c.body.op === op && (id === undefined || c.body.id === id));
  return P;
}

// ---------------- U4, U53: a failed link leaves nothing ----------------

const LIKES_URL = 'https://soundcloud.com/you/likes';
/** the server's answer to the wizard's add: a link in `bad` fails and adds nothing (drop_failed), any other is read */
function failingAdd(P, bad) {
  P.library = body => {
    if (body.op !== 'add') return { status: 200, json: P.state };
    if (body.drop_failed !== true) {   // (the server would keep a playlist whose first read failed)
      P.state = view({ libraries: [LIB1], active: 'lib1', ready: false, settings: P.state.settings });
      return { status: 500, json: { error: 'could not read', code: 'sc_not_found', library: 'lib1' } };
    }
    if (bad.includes(body.url)) return { status: 500, json: { error: 'could not read', code: 'sc_not_found' } };
    P.state = view({ libraries: [{ ...LIB1, name: 'Trance Selection' }], active: 'lib1', ready: true, settings: P.state.settings });
    return { status: 200, json: P.state };
  };
}
/** a wizard at the SoundCloud step with `url` typed, whose first Next failed */
async function afterFailedAdd(url = SC_URL, bad = [url]) {
  const P = page();
  failingAdd(P, bad);
  P.set('PREFS', { setupPending: true });
  P.sync();
  P.run(`WZ = wzFresh(); PAGES.welcome.body(); WZ.step = 3; WZ.sc = true; WZ.url = ${JSON.stringify(url)}`);
  await P.run('wzNext()');
  assert.strictEqual(P.sent('add').length, 1, 'the first Next sends one add');
  assert.strictEqual(P.sent('add')[0].body.drop_failed, true, 'the wizard asks the server to drop a failed first read');
  assert.strictEqual(P.run('WZ.step'), 3, 'a failed read keeps the step');
  assert.strictEqual(P.run('DATA.libraries.length'), 0, 'nothing was left behind');
  return P;
}
const libraryCalls = P => P.calls.filter(c => c.path === '/api/library');

test('U4-a: a failed link, then a corrected one: two adds with drop_failed, no set_url or remove', async () => {
  const P = await afterFailedAdd();
  P.run(`WZ.url = ${JSON.stringify(SC_URL + '-2')}`);
  await P.run('wzNext()');
  const adds = P.sent('add');
  assert.deepStrictEqual(adds.map(c => [c.body.url, c.body.drop_failed]), [[SC_URL, true], [SC_URL + '-2', true]]);
  assert.strictEqual(P.sent('set_url').length + P.sent('remove').length, 0);
  assert.strictEqual(P.run('WZ.step'), 4);
  assert.strictEqual(P.run('DATA.libraries.length'), 1);
});

test('U4-b: a failed link, No, Finish: no library call after the failed add, and the tour starts', async () => {
  const P = await afterFailedAdd();
  P.run('WZ.sc = false');
  await P.run('wzNext()');
  P.run('WZ.step = 4');
  P.run('window.__started = 0; startTour = () => { window.__started++; }; render = () => {};');
  await P.run('wzFinish()');
  assert.strictEqual(libraryCalls(P).length, 1, 'only the failed add: ' + JSON.stringify(libraryCalls(P).map(c => c.body)));
  assert.strictEqual(P.run('DATA.libraries.length'), 0);
  P.run('maybeStartTour()');
  assert.strictEqual(P.run('window.__started'), 1, 'the tour starts');
});

test('U4-c: a failed link, then Back: no library call after the failed add', async () => {
  const P = await afterFailedAdd();
  await P.run('wzBack()');
  assert.strictEqual(libraryCalls(P).length, 1);
  assert.strictEqual(P.run('WZ.step'), 2, 'Back goes to the folders');
});

test('U53-a: a failed playlist link, then a Likes link: a new add with that link, the wizard goes on', async () => {
  const P = await afterFailedAdd(SC_URL, [SC_URL]);
  P.run(`WZ.url = ${JSON.stringify(LIKES_URL)}`);
  await P.run('wzNext()');
  const adds = P.sent('add');
  assert.strictEqual(adds.length, 2);
  assert.deepStrictEqual([adds[1].body.url, adds[1].body.drop_failed], [LIKES_URL, true]);
  assert.strictEqual(P.run('WZ.step'), 4);
});

test('U53-b: a failed Likes link, then a playlist link: a new add with that link, the wizard goes on', async () => {
  const P = await afterFailedAdd(LIKES_URL, [LIKES_URL]);
  P.run(`WZ.url = ${JSON.stringify(SC_URL)}`);
  await P.run('wzNext()');
  const adds = P.sent('add');
  assert.strictEqual(adds.length, 2);
  assert.deepStrictEqual([adds[1].body.url, adds[1].body.drop_failed], [SC_URL, true]);
  assert.strictEqual(P.run('WZ.step'), 4);
});

// ---------------- U6: the tour waits for a playlist that has not been read ----------------

async function tourStarts(data) {
  const P = page();
  P.set('PREFS', { setupDone: true });
  P.set('DATA', data);
  P.run('window.__started = 0; startTour = () => { window.__started++; }; maybeStartTour();');
  return P.run('window.__started');
}
test('U6-a: no automatic tour while the active playlist is not read', async () => {
  assert.strictEqual(await tourStarts(view({ libraries: [LIB1], active: 'lib1', ready: false })), 0);
});
test('U6-b: no playlist at all: the tour starts', async () => {
  assert.strictEqual(await tourStarts(view({ libraries: [], active: null, ready: false })), 1);
});
test('U6-c: the whole collection (scope all): the tour starts', async () => {
  assert.strictEqual(await tourStarts(view({ libraries: [LIB1], active: 'lib1', ready: false, scope: 'all' })), 1);
});
test('U6-d: a read playlist: the tour starts', async () => {
  assert.strictEqual(await tourStarts(view({ libraries: [LIB1], active: 'lib1', ready: true })), 1);
});

// ---------------- U7: the saved SoundCloud answer ----------------

function resumed(prefs, settings) {
  const P = page();
  P.set('PREFS', prefs);
  P.set('DATA', view({ settings }));
  P.run('WZ = wzFresh(); PAGES.welcome.body(); WZ.step = 3;');
  return P;
}
test('U7-a: a restarted wizard shows the saved SoundCloud answer', () => {
  const P = resumed({ setupPending: true }, { sc_choice: true, sc_enabled: false });
  assert.strictEqual(P.run('WZ.sc'), false);
  assert.strictEqual(P.run('wzReady()'), true, 'Next stays disabled although the answer is saved');
});
test('U7-b: without a started wizard nothing is taken over', () => {
  const P = resumed({}, { sc_choice: true, sc_enabled: false });
  assert.strictEqual(P.run('WZ.sc'), null);
});
test('U7-c: no saved choice: the question is still open', () => {
  const P = resumed({ setupPending: true }, { sc_choice: false, sc_enabled: true });
  assert.strictEqual(P.run('WZ.sc'), null);
});

const SYNC_ON = `const syncOn = () => true;`;
test('U12-a: a resumed wizard with sync on does not ask the SoundCloud question again', () => {
  const P = page();
  P.run(SYNC_ON);
  P.set('PREFS', { setupPending: true });
  P.set('DATA', view({ settings: { sc_choice: true, sc_enabled: false } }));
  P.run('WZ = wzFresh(); PAGES.welcome.body(); WZ.step = 2;');
  assert.strictEqual(P.run('WZ.sc'), null);
  assert.strictEqual(P.run('wzSteps().includes(3)'), false);
});
test('U12-b: walking the wizard from step 2 with the synced answer sends no settings', async () => {
  const P = page();
  P.run(SYNC_ON);
  P.set('PREFS', { setupPending: true });
  P.sync();
  P.set('DATA', view({ settings: { sc_choice: true, sc_enabled: false } }));
  P.run('WZ = wzFresh(); PAGES.welcome.body(); WZ.step = 2; WZ_SAVE[2] = async () => true; WZ_SAVE[4] = async () => true;');
  await P.run('wzNext()');
  assert.strictEqual(P.run('WZ.step'), 4, 'step 3 is skipped');
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 0);
});

/** the page is drawn (as the shell does) before the sync status exists, then the real syncTake delivers it */
function drawnBeforeSync() {
  const P = page({ sync: true });
  P.set('PREFS', { setupPending: true });
  P.set('DATA', view({ settings: { sc_choice: true, sc_enabled: false } }));
  P.run(`__P.draws = 0; render = () => { __P.draws++; PAGES.welcome.body(); };
         WZ = wzFresh(); render(); WZ.step = 2; render();`);
  return P;
}
test('U12-c: drawn before the sync status: the resume filled the answer, then the status skips the step', () => {
  const P = drawnBeforeSync();
  assert.strictEqual(P.run('wzSteps().includes(3)'), true, 'before the status the question is open');
  assert.strictEqual(P.run('WZ.sc'), false, 'the resume filled the answer');
  const draws = P.run('__P.draws');
  P.run(`syncTake({ enabled: true, state: 'idle' })`);
  assert.strictEqual(P.run('wzSteps().includes(3)'), false, 'the question is not asked');
  assert.strictEqual(P.run('__P.draws'), draws + 1, 'the page is drawn again');
});
test('U12-d: drawn before the sync status: Next from step 2 goes to step 4 and sends no settings', async () => {
  const P = drawnBeforeSync();
  P.run(`syncTake({ enabled: true, state: 'idle' }); WZ_SAVE[2] = async () => true; WZ_SAVE[4] = async () => true;`);
  await P.run('wzNext()');
  assert.strictEqual(P.run('WZ.step'), 4);
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 0);
});
test('U12-e: the status arrives while the question is open: the page moves on and Yes posts nothing', async () => {
  const P = drawnBeforeSync();
  P.run(`WZ.step = 3; render(); WZ.sc = true; syncTake({ enabled: true, state: 'idle' });`);
  assert.strictEqual(P.run('WZ.step'), 4, 'the question is gone from the page');
  assert.strictEqual(await P.run('WZ_SAVE[3](WZ)'), true);
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 0, 'the synced answer is not overwritten');
});
test('U12-f: the wizard stored its own answer with sync on: the question stays in the steps', async () => {
  const P = page({ sync: true });
  P.set('PREFS', { setupPending: true });
  P.set('DATA', view());
  P.run(`render = () => {}; syncTake({ enabled: true, state: 'idle' }); WZ = wzFresh(); PAGES.welcome.body(); WZ.step = 3; WZ.sc = true;`);
  assert.strictEqual(await P.run('WZ_SAVE[3](WZ)'), true);
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 1, 'the wizard asked and stored the answer');
  P.sync();
  assert.strictEqual(P.run('wzSteps().includes(3)'), true, 'its own answer is not a synced one');
});

/** the first /api/sync/status answers 503 (the real syncPoll swallows it): the wizard resumed at the SoundCloud step
 *  with a saved No, drawn as the shell draws it */
async function statusFailed(syncStatus) {
  const P = page({ sync: true });
  P.syncStatus = () => syncStatus.next();
  P.set('PREFS', { setupPending: true });
  P.set('DATA', view({ settings: { sc_choice: true, sc_enabled: false } }));
  P.run(`__P.draws = 0; render = () => { __P.draws++; PAGES.welcome.body(); };
         WZ = wzFresh(); render(); WZ.step = 3; render();`);
  await P.run('syncPoll()');
  P.run('clearTimeout(SYNC.timer)');
  return P;
}
const answers = (...list) => ({ next: () => (list.length > 1 ? list.shift() : list[0]) });
const BUSY = { status: 503, json: { error: 'busy' } };
const STATUS = on => ({ status: 200, json: { enabled: on, state: 'idle' } });
test('U12-g: the first sync status fails with a saved No: the question is shown held and Yes posts nothing', async () => {
  const P = await statusFailed(answers(BUSY));
  P.run('WZ.sc = true;');   // as a click on Yes would set it, if the page took it
  assert.strictEqual(await P.run('WZ_SAVE[3](WZ)'), true);
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 0, 'the saved answer is not overwritten');
  assert.strictEqual(P.run('syncKnown()'), false, 'a failed poll leaves the status unknown');
  assert.strictEqual(P.run('wzHeldSc()'), true);
  assert.strictEqual(P.run('wzSteps().includes(3)'), true, 'the step is there, showing the saved answer');
  P.run('WZ.sc = null;');
  assert.strictEqual(P.run('wzReady()'), true);
  const html = P.run('wzScHtml().body');
  const tag = id => (html.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>')) || [''])[0];
  assert.ok(/type="radio"/.test(tag('wz-sc-no')) && /\schecked(\s|>)/.test(tag('wz-sc-no')) && /\sdisabled(\s|>)/.test(tag('wz-sc-no')), 'the saved No is shown, not offered for change');
  assert.ok(/type="radio"/.test(tag('wz-sc-yes')) && !/\schecked(\s|>)/.test(tag('wz-sc-yes')) && /\sdisabled(\s|>)/.test(tag('wz-sc-yes')));
});
test('U12-h: the status arrives later with sync off: the page is drawn again and the question works as before', async () => {
  const P = await statusFailed(answers(BUSY, STATUS(false)));
  const draws = P.run('__P.draws');
  await P.run('syncPoll()');
  P.run('clearTimeout(SYNC.timer)');
  assert.strictEqual(P.run('syncKnown()'), true);
  assert.strictEqual(P.run('wzHeldSc()'), false);
  assert.strictEqual(P.run('__P.draws'), draws + 1, 'the page is drawn again, the question is open');
  assert.ok(!/disabled/.test(P.run('wzScHtml().body')));
  P.run('WZ.sc = true;');
  assert.strictEqual(await P.run('WZ_SAVE[3](WZ)'), true);
  const posts = P.calls.filter(c => c.path === '/api/settings');
  assert.strictEqual(posts.length, 1, 'with sync off the wizard asks and stores the answer');
  assert.strictEqual(posts[0].body.sc_enabled, true);
});
test('U12-i: the status arrives later with sync on: the step is skipped and nothing is posted', async () => {
  const P = await statusFailed(answers(BUSY, STATUS(true)));
  const draws = P.run('__P.draws');
  await P.run('syncPoll()');
  P.run('clearTimeout(SYNC.timer)');
  assert.strictEqual(P.run('wzSteps().includes(3)'), false);
  assert.strictEqual(P.run('__P.draws'), draws + 1);
  P.run('WZ.sc = true;');
  assert.strictEqual(await P.run('WZ_SAVE[3](WZ)'), true);
  assert.strictEqual(P.calls.filter(c => c.path === '/api/settings').length, 0);
});
test('U12-j: a server without sync (404) is a known answer: the question is open as before', async () => {
  const P = await statusFailed(answers({ status: 404, json: { error: 'not found' } }));
  assert.strictEqual(P.run('syncKnown()'), true);
  assert.strictEqual(P.run('wzHeldSc()'), false);
  assert.ok(!/disabled/.test(P.run('wzScHtml().body')));
});
test('U12-k: the wizard stored its own answer while the status is unknown: it stays editable', async () => {
  const P = await statusFailed(answers(BUSY));
  P.run('WZ.scOwn = true;');
  assert.strictEqual(P.run('wzHeldSc()'), false, 'an answer this wizard stored is not a synced one');
  assert.ok(!/disabled/.test(P.run('wzScHtml().body')));
});

// ---------------- U8: the sample data keeps the SoundCloud switch ----------------

test('U8-a: the sample view keeps SoundCloud off when the user turned it off', () => {
  const P = page();
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  P.run('APP.sc = true; DATA = demoView();');
  assert.strictEqual(P.run('scOn()'), false);
  assert.strictEqual(P.run('DATA.settings.sc_choice'), true);
});
test('U8-b: the sample view has SoundCloud on when the user did not turn it off', () => {
  const P = page();
  P.set('DATA', view({ settings: { refresh_min: 15 } }));
  P.run('APP.sc = true; DATA = demoView();');
  assert.strictEqual(P.run('scOn()'), true);
  assert.strictEqual(P.run('DATA.settings.sc_choice'), false);
});

test('U8-c: the tour has no SoundCloud steps when the user turned SoundCloud off', () => {
  const P = page();
  P.run('APP.sc = true;');
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  assert.deepStrictEqual(Array.from(P.run(`TOUR_STEPS().map(s => s.id)`)), ['extras', 'prepare', 'inbox', 'keys', 'rblib', 'guide', 'end']);
});
test('U8-d: the tour has the SoundCloud steps when SoundCloud is on', () => {
  const P = page();
  P.run('APP.sc = true;');
  P.set('DATA', view({ settings: { sc_enabled: true, sc_choice: true } }));
  const ids = P.run(`TOUR_STEPS().map(s => s.id)`);
  assert.ok(ids.includes('library') && ids.includes('discover'), JSON.stringify(ids));
});

const DEMO_SC_WORDS = /soundcloud|find on|add to playlist/i;
test('U8-e: with SoundCloud off the sample files and downloads offer no SoundCloud action', () => {
  const P = page();
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  P.run('DATA = demoView(); __coll = demoCollection(); __inbox = demoInbox();');
  assert.strictEqual(P.run('DATA.loose.length'), 0);
  assert.strictEqual(P.run('__coll.files.filter(f => f.unmatched || f.found).length'), 0, 'no file waits for a SoundCloud match');
  assert.strictEqual(P.run('__inbox.unmatched.length'), 0, 'no download offers Find on SoundCloud');
  assert.ok(P.run('__coll.files.length') > 0 && P.run('__inbox.items.length') > 0, 'the samples are not empty');
});
test('U8-f: with SoundCloud on the sample files and downloads keep their SoundCloud rows', () => {
  const P = page();
  P.set('DATA', view({ settings: { refresh_min: 15 } }));
  P.run('DATA = demoView(); __coll = demoCollection(); __inbox = demoInbox();');
  assert.ok(P.run('__coll.files.some(f => f.unmatched)') && P.run('__coll.files.some(f => f.found)'));
  assert.strictEqual(P.run('__inbox.unmatched.length'), 1);
});
for (const lang of ['en', 'pl']) test(`U8-g: the tour's text of a SoundCloud-off step does not speak of SoundCloud (${lang})`, () => {
  const P = page();
  P.run(`I18N.init('${lang}'); APP.sc = true;`);
  P.set('DATA', view({ libraries: [LIB1], active: 'lib1', scope: 'playlist', ready: true, settings: { sc_enabled: false, sc_choice: true } }));
  const steps = P.run('TOUR_STEPS().map(s => [s.id, s.key || s.id])');
  assert.deepStrictEqual(Array.from(steps, s => Array.from(s)), [['extras', 'extrasOff'], ['prepare', 'prepare'], ['inbox', 'inboxOff'], ['keys', 'keys'], ['rblib', 'rblib'], ['guide', 'guide'], ['end', 'endOff']]);
  for (const [, key] of steps) {
    const text = P.run(`t('tour.s.${key}.title') + ' ' + t('tour.s.${key}.text')`);
    assert.ok(!/tour\.s\./.test(text), `tour.s.${key} has no text in ${lang}`);
    assert.ok(!DEMO_SC_WORDS.test(text), `tour.s.${key} (${lang}) says: ${text}`);
  }
});
test('U8-h: with SoundCloud on the steps keep their own texts', () => {
  const P = page();
  P.run('APP.sc = true;');
  P.set('DATA', view({ libraries: [LIB1], active: 'lib1', scope: 'playlist', ready: true, settings: { sc_enabled: true, sc_choice: true } }));
  assert.ok(!P.run('TOUR_STEPS().some(s => s.key)'));
});

// ---------------- U66: the tour's closing text names only what the ⋯ menu shows ----------------

/** the menu items (labels) libraryMenu offers for `v` */
function menuLabels(P, v) {
  P.set('DATA', v);
  P.run(`__menu = []; showMenu = (a, items) => { __menu = items; }; libraryMenu(null);`);
  return Array.from(P.run(`__menu.filter(i => i && i.label).map(i => i.label)`));
}
/** the menu items an end text names: its phrase → the label key of the item */
const NAMED = {
  en: [[/SoundCloud/, 'common.openPlaylistSc'], [/XML/, 'app.libMenu.exportXml'], [/Discover/, 'app.libMenu.discover'], [/rescan/i, 'app.libMenu.rescan'], [/this tour/, 'common.showMeAround']],
  pl: [[/SoundCloud/, 'common.openPlaylistSc'], [/XML/, 'app.libMenu.exportXml'], [/Discover/, 'app.libMenu.discover'], [/przeskan/i, 'app.libMenu.rescan'], [/oprowadzanie/, 'common.showMeAround']],
};
for (const lang of ['en', 'pl']) for (const scope of ['playlist', 'all']) for (const sc of [true, false]) {
  test(`U66: the closing step names only menu items that exist (${lang}, scope ${scope}, SoundCloud ${sc ? 'on' : 'off'})`, () => {
    const P = page();
    P.run(`I18N.init('${lang}'); APP.sc = true;`);
    const v = scope === 'all'
      ? view({ scope: 'all', libraries: [], active: null, settings: { sc_enabled: sc, sc_choice: true } })
      : view({ scope: 'playlist', libraries: [LIB1], active: 'lib1', ready: true, playlist_url: SC_URL, settings: { sc_enabled: sc, sc_choice: true } });
    P.set('DATA', v);
    const key = P.run(`(() => { const s = TOUR_STEPS().find(s => s.id === 'end'); return s.key || s.id; })()`);
    const text = P.run(`t('tour.s.${key}.text')`);
    assert.ok(!/tour\.s\./.test(text), `tour.s.${key} has no text in ${lang}`);
    const labels = menuLabels(P, v);
    const named = NAMED[lang].filter(([re]) => re.test(text));
    assert.ok(named.some(([, k]) => k === 'common.showMeAround'), `the text names the tour item: ${text}`);
    for (const [, k] of named) assert.ok(labels.includes(P.run(`t('${k}')`)), `${key} (${lang}) names ${k}, which the menu lacks in scope ${scope}: ${text}`);
    if (scope === 'all') assert.ok(!/playlist|playlistę|XML/.test(text), text);
  });
}

// ---------------- U79: ? opens the Guide with or without a saved playlist, and not during the wizard ----------------

/** a page with guide.js, `opens` counting what ? opens; `press()` sends the key and says how many times the Guide opened */
function guidePage(v, prefs = {}) {
  const P = page({ guide: true });
  P.set('PREFS', prefs);
  P.set('DATA', v);
  P.run(`__opens = 0; openGuide = () => { __opens++; }; document.activeElement = { tagName: 'BODY' }; PAGE = 'collection'; GUIDES.collection = GUIDES.collection || {};`);
  P.press = () => {
    P.run('__opens = 0');
    for (const fn of P.guideKeys) fn({ key: '?', code: 'Slash', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false, preventDefault() {}, target: {} });
    return P.run('__opens');
  };
  return P;
}
test('U79-a: after the wizard with no saved playlist, ? opens the Guide once', () => {
  const P = guidePage(view({ scope: 'all', ready: true, libraries: [], active: null }), { setupDone: true });
  assert.strictEqual(P.run('wzActive()'), false);
  assert.strictEqual(P.press(), 1);
});
test('U79-b: with a saved playlist, ? opens the Guide once', () => {
  const P = guidePage(view({ scope: 'playlist', ready: true, libraries: [LIB1], active: 'lib1' }), { setupDone: true });
  assert.strictEqual(P.press(), 1);
});
test('U79-c: while the wizard is up, ? does nothing', () => {
  const P = guidePage(view({ scope: 'all', ready: true, libraries: [], active: null }), { setupPending: true });
  assert.strictEqual(P.run('wzActive()'), true);
  assert.strictEqual(P.press(), 0);
});
test('U79-d: the shortcut is held where the button is hidden (no data, no guide for the page)', () => {
  const P = guidePage(view({ scope: 'all', ready: false, libraries: [], active: null }), { setupDone: true });
  assert.strictEqual(P.press(), 0);
  const Q = guidePage(view({ scope: 'all', ready: true, libraries: [], active: null }), { setupDone: true });
  Q.run(`PAGE = 'nowhere'`);
  assert.strictEqual(Q.press(), 0);
});

// ---------------- the switch's words and the advice by system ----------------
test('the load error gives the advice of the system it runs on, and only for a refused folder', () => {
  const P = page();
  const note = platform => { P.run(`APP.platform = '${platform}'`); return P.run(`PAGES.welcome.loadError('EACCES: permission denied')`); };
  assert.ok(/macOS is blocking access/.test(note('darwin')) && !/Windows/.test(note('darwin')));
  assert.ok(/Windows is blocking access/.test(note('win32')) && /Controlled folder access/.test(note('win32')) && !/macOS/.test(note('win32')));
  assert.ok(/The system is blocking access/.test(note('linux')) && !/macOS|Windows/.test(note('linux')));
  assert.ok(!/blocking access/.test(P.run(`PAGES.welcome.loadError('unexpected end of JSON input')`)));
});

test('the first run and Settings say the same words about the switch, in both languages', () => {
  const P = page();
  for (const lang of ['en', 'pl']) {
    P.run(`I18N.init('${lang}')`);
    const t = key => P.run(`t('${key}')`);
    assert.strictEqual(t('settings.rbx.on'), t('welcome.rb.write'), lang);
    assert.strictEqual(t('settings.rbx.offHint'), t('welcome.rb.writeWarn'), lang);
    assert.strictEqual(t('settings.rbx.text'), t('welcome.rb.read'), lang);
    assert.ok(t('welcome.rb.writeHint').startsWith(t('settings.rbx.onHint') + ' '), lang);
    P.set('WZ.det', { driver: true, db_found: true, db_path: '/Users/you/master.db', supported: true, running: false, folders: [] });
    const first = P.run('wzRbHtml().body');
    for (const key of ['welcome.rb.write', 'welcome.rb.writeHint', 'welcome.rb.writeWarn', 'welcome.rb.read']) assert.ok(first.includes(t(key)), lang + ' ' + key);
  }
});

test('the streaming step says where other services are added, whatever is answered', () => {
  const P = page();
  P.set('DATA', view());
  for (const sc of ['null', 'true', 'false']) {
    P.run(`WZ.sc = ${sc}`);
    assert.ok(P.run('wzScHtml().body').includes('You can add playlists from YouTube, TIDAL and Apple Music later with Add a playlist.'), sc);
  }
});

// ---------------- Add a playlist: the link first, the folder optional ----------------
test('Add a playlist asks for the link first and takes an empty folder', () => {
  const P = page();
  P.set('DATA', view());
  const html = P.run(`wlFieldsHtml('al', { other: true })`);
  assert.ok(html.indexOf('id="al-url"') < html.indexOf('id="al-dir"'), 'the link is first');
  assert.ok(html.includes('Music folder (optional)') && html.includes('Only when the playlist’s files are in a folder that isn’t in the collection yet.'), html);
  const got = P.run(`(() => { const field = value => ({ value });
    return wlValidate({ querySelector: s => field(s.endsWith('-dir') ? '' : '${SC_URL}') }, 'al', { other: true }); })()`);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(got)), { dir: '', url: SC_URL });
});

// ---------------- U114: the folders are read in the background ----------------
test('U114: Next leaves the folders step while they are read; later steps save at once and the link waits behind', async () => {
  const P = page();
  P.sync();
  let readDone, addDone;
  const read = new Promise(r => { readDone = r; }), add = new Promise(r => { addDone = r; });
  const roots = [];
  P.collection = async body => {
    if (body.op === 'rescan') { await read; return { status: 200, json: view({ collection: { roots } }) }; }
    if (body.dir === '/Music/Gone') return { status: 400, json: { error: 'folder not found', code: 'folder_not_found', vars: { dir: body.dir } } };
    roots.push({ id: 'r' + (roots.length + 1), path: body.dir, subfolders: body.subfolders });
    return { status: 200, json: { ok: true, roots: [...roots] } };
  };
  P.library = async () => { await add; return { status: 400, json: { error: 'private', code: 'sc_playlist_private' } }; };
  const ops = () => P.calls.filter(c => c.path === '/api/collection').map(c => c.body);
  P.run(`WZ = { ...wzFresh(), step: 2, det: { supported: true, folders: [] }, added: ['/Music/A', '/Music/Gone'] }`);

  await P.run('wzNext()');
  assert.strictEqual(P.run('WZ.step'), 2, 'a refused folder keeps the step');
  assert.strictEqual(P.run(`WZ.errs['/Music/Gone'].code`), 'folder_not_found', 'its row has the reason');
  assert.strictEqual(P.run('DATA.collection.roots.length'), 1);
  P.run(`WZ.picks['/Music/Gone'] = false`);
  await P.run('wzNext()');
  assert.strictEqual(P.run('WZ.step'), 3, 'Next does not wait for the read');
  assert.strictEqual(ops().filter(b => b.op === 'rescan').length, 1, 'one read for one folder');
  assert.ok(ops().filter(b => b.op !== 'rescan').every(b => b.later === true), 'folders are saved at once');
  await tick(700);
  assert.strictEqual(P.run('WZ.scan && WZ.scan.probed'), 10);
  assert.deepStrictEqual(P.run('[QUEUE[0].label, QUEUE[0].done, QUEUE[0].total].join()'), 'Reading music folders,10,4000');

  P.run(`WZ.sc = true; WZ.url = '${SC_URL}'`);
  await P.run('wzNext()');
  assert.strictEqual(P.run('WZ.step'), 4, 'the link does not hold the wizard');
  assert.ok(P.calls.filter(c => c.path === '/api/settings').every(c => c.body.later === true), 'settings are saved at once');
  assert.strictEqual(P.run('DATA.settings.sc_enabled && DATA.settings.sc_choice'), true);
  assert.strictEqual(P.sent('add').length, 1);
  assert.strictEqual(P.sent('add')[0].body.drop_failed, true);
  await P.run('wzNext()');   // Finish
  assert.strictEqual(P.run('WZ.step'), 0, 'the wizard can be finished');

  readDone(); addDone(); await tick(30);
  assert.strictEqual(P.run('WZ_READ.timer'), null, 'the progress poll stopped');
  assert.ok(P.toasts.some(([m, err]) => err && m.startsWith('The playlist was not added: ')), JSON.stringify(P.toasts));
  assert.deepStrictEqual(P.acts, ['Fix the link']);
});

(async () => {
  let ok = 0, bad = 0;
  for (const [name, fn] of tests) {
    try { await fn(); ok++; console.log('  ok    ' + name); }
    catch (e) { bad++; console.log('  FAIL  ' + name + '\n        ' + String(e.message).split('\n').join('\n        ')); }
  }
  console.log(`${ok} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
