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
const readFrom = rel => fs.readFileSync(OLD && ['pages/welcome.js', 'tour.js', 'demo.js'].includes(rel) ? path.join(OLD, rel) : path.join(WEB, rel), 'utf8');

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
function page({ sync = false, noShell = false } = {}) {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const document = {
    documentElement: fakeEl(), body: fakeEl(), hidden: false, activeElement: null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => fakeEl(), getElementById: () => null,
  };
  const P = { calls: [], toasts: [], state: view(), library: null };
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
    } else if (method === 'POST' && p === '/api/library') r = P.library ? P.library(body) : { status: 200, json: P.state };
    else if (method === 'POST' && p === '/api/prefs') r = { status: 200, json: {} };
    else if (method === 'GET' && p === '/api/sync/status' && P.syncStatus) r = P.syncStatus();
    else r = { status: 404, json: { error: 'not found' } };
    const text = JSON.stringify(r.json);
    return { status: r.status, ok: r.status < 300, json: async () => J.parse(text), text: async () => text, headers: { get: () => 'application/json' } };
  };
  for (const s of sync ? [...SCRIPTS, 'sync.js'] : SCRIPTS) {
    let src = readFrom(s);
    // a page without the shell: the shell's scOn (app.js, when the page shell is part of this tree) is left out, so the
    // tour and the sample data run their own rule; the same tests then hold with or without the shell's files
    if (noShell && s === 'app.js') src = src.replace(/^const scOn = /m, 'var scOn; const shellScOn = ');
    vm.runInContext(src, ctx, { filename: (OLD && ['pages/welcome.js', 'tour.js', 'demo.js'].includes(s) ? OLD : 'web') + '/' + s });
  }
  ctx.__P = P;
  vm.runInContext(`
    I18N.init('en');
    toast = (msg, isErr) => { __P.toasts.push([String(msg), !!isErr]); };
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
  assert.ok(/id="wz-sc-no"[^>]*aria-checked="true"[^>]*disabled/.test(html), 'the saved No is shown, not offered for change');
  assert.ok(/id="wz-sc-yes"[^>]*aria-checked="false"[^>]*disabled/.test(html));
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

// the shell's scOn, or its rule where this tree has no shell
const SC_ON = `if (typeof scOn === 'undefined') globalThis.scOn = () => !!APP.sc && !(DATA && DATA.settings && DATA.settings.sc_enabled === false);`;
test('U8-a: the sample view keeps SoundCloud off when the user turned it off', () => {
  const P = page();
  P.run(SC_ON);
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  P.run('APP.sc = true; DATA = demoView();');
  assert.strictEqual(P.run('scOn()'), false);
  assert.strictEqual(P.run('DATA.settings.sc_choice'), true);
});
test('U8-b: the sample view has SoundCloud on when the user did not turn it off', () => {
  const P = page();
  P.run(SC_ON);
  P.set('DATA', view({ settings: { refresh_min: 15 } }));
  P.run('APP.sc = true; DATA = demoView();');
  assert.strictEqual(P.run('scOn()'), true);
  assert.strictEqual(P.run('DATA.settings.sc_choice'), false);
});

test('U8-c: without the shell, the tour has no SoundCloud steps when the user turned SoundCloud off', () => {
  const P = page({ noShell: true });
  P.run('APP.sc = true;');
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  assert.strictEqual(P.run(`typeof scOn`), 'undefined', 'this page has no shell');
  assert.deepStrictEqual(Array.from(P.run(`TOUR_STEPS().map(s => s.id)`)), ['extras', 'prepare', 'inbox', 'guide', 'end']);
});
test('U8-d: without the shell, the tour has the SoundCloud steps when SoundCloud is on', () => {
  const P = page({ noShell: true });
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
  P.set('DATA', view({ settings: { sc_enabled: false, sc_choice: true } }));
  const steps = P.run('TOUR_STEPS().map(s => [s.id, s.key || s.id])');
  assert.deepStrictEqual(Array.from(steps, s => Array.from(s)), [['extras', 'extrasOff'], ['prepare', 'prepare'], ['inbox', 'inboxOff'], ['guide', 'guide'], ['end', 'endOff']]);
  for (const [, key] of steps) {
    const text = P.run(`t('tour.s.${key}.title') + ' ' + t('tour.s.${key}.text')`);
    assert.ok(!/tour\.s\./.test(text), `tour.s.${key} has no text in ${lang}`);
    assert.ok(!DEMO_SC_WORDS.test(text), `tour.s.${key} (${lang}) says: ${text}`);
  }
});
test('U8-h: with SoundCloud on the steps keep their own texts', () => {
  const P = page();
  P.run('APP.sc = true;');
  P.set('DATA', view({ settings: { sc_enabled: true, sc_choice: true } }));
  assert.ok(!P.run('TOUR_STEPS().some(s => s.key)'));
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
