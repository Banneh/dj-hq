/* Offline checks of the page shell's scope and SoundCloud switch (web/app.js, web/shortcuts.js, web/pages/prepare.js,
 * web/pages/settings.js), run against the page's own scripts in a node vm with a small fake DOM and recording routes:
 *
 *   npm run test:shell-scope
 *
 * - the SoundCloud page is told the keys only when the switch is on and the view is known (nothing leaves the page
 *   with SoundCloud off), once, and again after it was off in between;
 * - the narrow window's menu offers the whole collection (the switcher is hidden there);
 * - the whole collection and a playlist each come back to the page they were left on;
 * - a page's key opens it where the sidebar would, a failed task turns the dot red, a closed toast is out of reach;
 * - Prepare in the whole collection lists the WAV files the AIFF rule covers with check boxes, and sends exactly
 *   the picked ones to /api/aiff with `files`;
 * - the question before a conversion (files, originals, rekordbox), Stop, and the rules' question;
 * - Prepare's rekordbox step: what it says and sends with writing off and on.
 *
 * Nothing is read but the web folder: no server, no data folder, no music file. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const INDEX = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const SRCS = [...INDEX.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const read = rel => fs.readFileSync(path.join(WEB, rel), 'utf8');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
/** a value from the page's realm as a plain one of this realm */
const plain = v => JSON.parse(JSON.stringify(v));

/** a fake element: enough for the scripts at load (nothing is found) */
function fakeEl() {
  const attrs = {};
  return {
    attrs, style: {}, dataset: {}, children: [], innerHTML: '', textContent: '', hidden: false, value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute(k, v) { attrs[k] = String(v); }, getAttribute: k => (k in attrs ? attrs[k] : null), removeAttribute(k) { delete attrs[k]; },
    hasAttribute: k => k in attrs, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    appendChild(c) { return c; }, remove() {}, contains: () => false, closest: () => null, focus() {},
  };
}

const HOME = '/Users/you';
const loose = (name, over = {}) => ({ name, file: name, path: `${HOME}/Music/${name}`, disp: name, file_disp: name, title: name.replace(/\.\w+$/, ''), artist: 'A',
  tagged: true, dur: '3:00', incompat: null, can_convert: false, lossy: false, ...over });
/** the view of the whole collection, with the rule "WAV becomes AIFF" on */
const VIEW_ALL = () => ({
  scope: 'all', active: null, ready: true, libraries: [{ id: 'lib1', name: 'Trance', url: 'https://soundcloud.com/you/sets/trance' }],
  settings: { sc_enabled: true, aiff_auto: true }, tracks: [], have: 0, device: 'xdj-700', devices: [{ id: 'xdj-700', label: 'XDJ-700' }],
  collection: { roots: [{ id: 'r1', path: `${HOME}/Music`, subfolders: true }] }, local_count: 4, local_files: [],
  convert_rules: { wav: 'aiff', aiff: 'keep', flac: 'auto', alac: 'auto', other: 'aiff' },
  // `rule`: what the server says an "always" conversion rule turns the file into (none for the mp3, none for a cloud-only file)
  loose: [loose('one.wav', { rule: 'aiff' }), loose('two.wav', { rule: 'aiff' }), loose('three.mp3'), loose('cloud.wav', { cloud_only: true })],
});
const VIEW_PL = () => ({ ...VIEW_ALL(), scope: 'playlist', active: 'lib1', loose: [loose('one.wav')], tracks: [] });

/** a page: every script of index.html but the start, in one context */
function page(view) {
  const calls = [], menus = [], toasts = [];
  const document = {
    documentElement: fakeEl(), body: fakeEl(), hidden: false, activeElement: null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => fakeEl(), getElementById: () => null,
  };
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const P = { calls, menus, toasts, answers: {} };
  const ctx = {
    document, localStorage: storage, sessionStorage: storage, console, URL,
    navigator: { language: 'en', languages: ['en'], platform: 'MacIntel', userAgent: 'node' },
    location: { search: '', href: 'http://127.0.0.1:1/', hostname: '127.0.0.1', reload() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: f => setTimeout(f, 0),
    addEventListener() {}, removeEventListener() {}, CSS: { escape: s => s },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const J = vm.runInContext('JSON', ctx);
  ctx.fetch = async (url, init = {}) => {
    const p = String(url).split('?')[0], body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: p, body });
    const r = P.answers[p] ? P.answers[p](body) : {};
    const text = JSON.stringify(r);
    return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => J.parse(text), text: async () => text };
  };
  for (const s of SRCS.filter(s => s.endsWith('.js'))) vm.runInContext(read(s), ctx, { filename: 'web/' + s });
  ctx.__view = J.parse(JSON.stringify(view));
  ctx.__P = P;
  vm.runInContext(`
    __toast = toast; __render = render;
    I18N.init('en');
    toast = (msg, isErr) => { __P.toasts.push(String(msg)); };
    render = () => {};
    showMenu = (anchor, items) => { __P.menus.push(items); };
    bandcampRun = () => {}; loadInbox = () => {};
    APP = Object.assign(APP, { version: '4.0.0', platform: 'darwin', sc: true });
    DATA = __view;`, ctx);
  P.run = code => vm.runInContext(code, ctx);
  P.sent = url => calls.filter(c => c.url === url);
  P.setSc = on => P.run(`DATA.settings.sc_enabled = ${on}`);
  return P;
}
const tick = () => new Promise(r => setImmediate(r));

// ---------------- U32: the keys go to the SoundCloud page only when SoundCloud is on ----------------

test('U32: with SoundCloud off no key bindings are sent, by kbTell, kbTellOnce or a changed key', () => {
  const P = page(VIEW_ALL());
  P.setSc(false);
  P.run('kbTell()');
  P.run('kbTellOnce()');
  P.run('kbSave({})');   // a key changed in Settings
  assert.deepStrictEqual(P.sent('/api/sc/keys'), [], 'nothing leaves the page');
});

test('U32: the first kbTellOnce with SoundCloud on sends once, with the keys', () => {
  const P = page(VIEW_ALL());
  P.run('kbTellOnce()'); P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/sc/keys').length, 1, 'once');
  const b = P.sent('/api/sc/keys')[0].body;
  assert.ok(Array.isArray(b.keys), 'Discover keys');
});

test('U32: switched off and on again, the keys are told again (Settings, or a view from another computer)', () => {
  const P = page(VIEW_ALL());
  P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/sc/keys').length, 1);
  P.setSc(false); P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/sc/keys').length, 1, 'off: nothing');
  P.setSc(true); P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/sc/keys').length, 2, 'on again: told again');
});

test('U50: with SoundCloud off the app menu still learns the taken keys', () => {
  const P = page(VIEW_ALL());
  P.setSc(false);
  P.run('kbTellOnce()'); P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/menu/keys').length, 1, 'the menu is told once per page load');
  assert.ok(P.sent('/api/menu/keys')[0].body.taken.includes('Meta+KeyR'), 'Cmd+R (memory cue 4) is taken');
  assert.deepStrictEqual(P.sent('/api/sc/keys'), [], 'nothing leaves for SoundCloud');
  P.run('kbSave({})');   // a key changed in Settings
  assert.strictEqual(P.sent('/api/menu/keys').length, 2);
  assert.deepStrictEqual(P.sent('/api/sc/keys'), []);
});

test("U50: with SoundCloud on, Discover's keys carry no taken list", () => {
  const P = page(VIEW_ALL());
  P.run('kbTellOnce()');
  assert.strictEqual(P.sent('/api/sc/keys').length, 1);
  const b = P.sent('/api/sc/keys')[0].body;
  assert.ok(Array.isArray(b.keys) && !('taken' in b), 'only keys');
  assert.strictEqual(P.sent('/api/menu/keys').length, 1);
  assert.ok(Array.isArray(P.sent('/api/menu/keys')[0].body.taken));
});

test('U32: boot does not tell the keys before the view is read; render does it once the switch is known', () => {
  const P = page(VIEW_ALL());
  assert.ok(!/kbTell\s*\(/.test(P.run('boot.toString()')), 'boot() must not call kbTell');
  // render() is stubbed in this page; the page's own source is checked: the call comes right after the no-view guard
  const src = read('app.js'), at = src.indexOf('function render() {');
  assert.ok(/if \(!DATA\)[^\n]*\n\s*if \(typeof kbTellOnce === 'function'\) kbTellOnce\(\)/.test(src.slice(at, at + 400)), 'render() tells the keys once the view is there');
});

test('U32: Discover hides and shows its native view only with SoundCloud on', () => {
  const P = page(VIEW_ALL());
  P.setSc(false);
  P.run('dcHide()');
  P.run('DC.active = true; PAGE = "discover"; dcShow()');
  assert.deepStrictEqual(P.calls.filter(c => c.url.startsWith('/api/sc/')), []);
  P.setSc(true);
  P.run('dcHide()');
  assert.strictEqual(P.sent('/api/sc/hide').length, 1);
});

// ---------------- U33: the whole collection from the narrow window ----------------

test('U33: the library menu (the only switcher on the icon rail) offers the whole collection from a playlist', async () => {
  const P = page(VIEW_PL());
  P.answers['/api/library'] = () => ({ ...JSON.parse(JSON.stringify(VIEW_ALL())) });
  P.run('libraryMenu(null)');
  const items = P.menus[0];
  const all = items.find(i => i && i.label === 'Whole collection');
  assert.ok(all, 'a Whole collection entry: ' + items.map(i => i && i.label).join(' | '));
  all.onclick();
  await tick(); await tick();
  assert.deepStrictEqual(plain(P.sent('/api/library').map(c => c.body)), [{ op: 'select', id: '_all' }]);
});

test('U33: in the whole collection the menu has no such entry (nothing to switch to)', () => {
  const P = page(VIEW_ALL());
  P.run('libraryMenu(null)');
  assert.ok(!P.menus[0].some(i => i && i.label === 'Whole collection'));
});

test('U33: the icon rail hides the switcher (#lib sits in .lib-row), so the menu is what the rail has', () => {
  const css = read('app.css');
  const rail = css.slice(css.indexOf('@media (max-width: 1040px) {'));
  assert.ok(/\.lib-row[^{]*\{[^}]*display: none/.test(rail.slice(0, 1500)), 'the rail hides .lib-row');
  assert.ok(/<div class="lib-row">[\s\S]*?id="lib"/.test(INDEX), '#lib is in .lib-row');
  assert.ok(/id="btn-libmenu"/.test(INDEX), 'the menu button is on the rail');
});

// ---------------- U-105: each scope comes back to the page it was left on ----------------

/** a page whose select answers the other view; pages have no hooks of their own, the page body is a fake, and
 *  Track analysis' place is recorded */
function scopes(view = VIEW_ALL()) {
  const P = page(view);
  P.answers['/api/library'] = b => (b.id === '_all' ? VIEW_ALL() : { ...VIEW_PL(), active: b.id });
  P.run(`for (const p of Object.values(PAGES)) { delete p.onShow; delete p.onHide; delete p.place; delete p.placeBack; }
    __body = { scrollTop: 0 }; document.querySelector = s => (s === '#page-body' ? __body : null);
    __placed = []; __place = null; PAGES.keys.place = () => __place; PAGES.keys.placeBack = (place, top) => { __placed.push([place, top]); };`);
  P.select = async (id, opts) => { await P.run(`selectLibrary(${JSON.stringify(id)}, ${JSON.stringify(opts)})`); };
  P.where = () => P.run('PAGE');
  return P;
}

test('U-105: the collection comes back to Track analysis at the place it was left, a playlist to its own page', async () => {
  const P = scopes();
  P.run(`PAGE = 'keys'; __body.scrollTop = 300; __place = { list: 40 }`);
  await P.select('lib1');
  assert.strictEqual(P.where(), 'keys', 'nothing remembered for the playlist: the page stays');
  P.run(`go('missing'); __body.scrollTop = 120; __place = null; __placed.length = 0`);
  await P.select('_all');
  assert.strictEqual(P.where(), 'keys');
  assert.strictEqual(P.run('__body.scrollTop'), 300);
  assert.deepStrictEqual(plain(P.run('__placed')), [[{ list: 40 }, 300]]);
  assert.deepStrictEqual(plain(P.run('PREFS.scopePages')), { all: 'keys', pl: 'missing' });
  await P.select('lib1');
  assert.strictEqual(P.where(), 'missing');
  assert.strictEqual(P.run('__body.scrollTop'), 120);
});

test('U-105: the same page in both scopes still gets the place of the scope', async () => {
  const P = scopes();
  P.run(`PAGE = 'keys'; __body.scrollTop = 300`);
  await P.select('lib1');
  P.run(`__body.scrollTop = 20`);
  await P.select('_all');
  assert.strictEqual(P.where(), 'keys');
  assert.strictEqual(P.run('__body.scrollTop'), 300);
  await P.select('lib1');
  assert.strictEqual(P.run('__body.scrollTop'), 20);
});

test('U-105: after a restart the page names are still known, at their top; a page not offered is not opened', async () => {
  const P = scopes();
  P.run(`PREFS = { scopePages: { pl: 'have' } }; PAGE = 'keys'; __body.scrollTop = 50`);
  await P.select('lib1');
  assert.strictEqual(P.where(), 'have');
  assert.strictEqual(P.run('__body.scrollTop'), 0);
  const Q = scopes();
  Q.answers['/api/library'] = () => ({ ...VIEW_PL(), settings: { sc_enabled: false } });
  Q.run(`PREFS = { scopePages: { pl: 'likes' } }; PAGE = 'keys'`);
  await Q.select('lib1');
  assert.strictEqual(Q.where(), 'keys', 'Your Likes is off with SoundCloud: today\'s behaviour');
});

test('U-105: from Settings the user stays, and a playlist to another keeps the page', async () => {
  const P = scopes();
  P.run(`PREFS = { scopePages: { pl: 'have', all: 'keys' } }; PAGE = 'settings'`);
  await P.select('lib1');
  assert.strictEqual(P.where(), 'settings');
  assert.deepStrictEqual(plain(P.run('PREFS.scopePages')), { pl: 'have', all: 'keys' }, 'Settings is not remembered');
  P.run(`go('missing')`);
  await P.select('lib2');
  assert.strictEqual(P.where(), 'missing');
});

test('U-105: opening a playlist from the Playlists screen goes to All tracks, from either scope', async () => {
  for (const view of [VIEW_ALL(), VIEW_PL()]) {
    const P = scopes(view);
    P.run(`PREFS = { scopePages: { pl: 'have' } }; PAGE = 'playlists'`);
    await P.run(`plmOpen('lib1')`);
    assert.strictEqual(P.where(), 'all', view.scope);
  }
});

// ---------------- U-104: the pages' keys ----------------

const press = (code, mods = { metaKey: true, altKey: true }) => `pageKey({ code: '${code}', preventDefault() {}, ${Object.keys(mods).map(k => k + ': true').join(', ')} })`;

test('U-104: a page\'s key opens it, but not from a field, under a dialog, the guide, the tour or the wizard', () => {
  const P = scopes(VIEW_PL());
  const at = () => P.run('PAGE');
  P.run(`PAGE = 'settings'`);
  P.run(press('Digit4'));
  assert.strictEqual(at(), 'missing');
  assert.strictEqual(P.run(`kbLabel('page.missing')`), 'Missing', 'the action is named as the sidebar names it');
  const held = (set, undo, why) => { P.run(`PAGE = 'settings'; ${set}`); P.run(press('Digit4')); assert.strictEqual(at(), 'settings', why); P.run(undo); };
  held(`document.activeElement = { tagName: 'INPUT' }`, `document.activeElement = null`, 'a text field');
  held(`__qs = document.querySelector; document.querySelector = s => (s.includes('.overlay') ? {} : __qs(s))`, `document.querySelector = __qs`, 'a dialog or the guide');
  held(`TOUR = {}`, `TOUR = null`, 'the tour');
  held(`__wz = wzActive; wzActive = () => true`, `wzActive = __wz`, 'the first-run wizard');
});

test('U-104: a page that is not offered has no key: a playlist page in the collection, Likes without SoundCloud', () => {
  const P = scopes();
  P.run(`PAGE = 'settings'`);
  P.run(press('Digit4'));
  assert.strictEqual(P.run('PAGE'), 'settings', 'Missing is a playlist\'s');
  P.setSc(false);
  P.run(press('Digit3'));
  assert.strictEqual(P.run('PAGE'), 'settings');
  P.run(press('Digit9'));
  assert.strictEqual(P.run('PAGE'), 'collection');
});

// ---------------- U-106: a failed task turns the dot red; U-108: the toast ----------------

/** a fake element with a class list, its listeners and, for the toast, a button */
function live(extra = {}) {
  const el = fakeEl(), classes = new Set(), on = {};
  el.classList = { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, v) => (v ? classes.add(c) : classes.delete(c)), contains: c => classes.has(c) };
  el.addEventListener = (type, fn) => { on[type] = fn; };
  return Object.assign(el, { classes, on }, extra);
}

test('U-106: a failed task, or one with a failed track, turns the dot red until the panel is opened', async () => {
  const P = page(VIEW_PL());
  const badge = fakeEl(), btn = live({ querySelector: () => badge });
  P.run('document').querySelector = s => (s === '#btn-queue' ? btn : null);
  const task = (body, opts = '{}') => P.run(`qTask('x', async task => { ${body} }, ${opts}).catch(() => {})`);
  await task('return 1');
  assert.strictEqual(badge.className, 'q-badge dot');
  await task('throw new Error(\'no\')', '{ quiet: true }');
  assert.strictEqual(badge.className, 'q-badge dot', 'a quiet task counts for nothing');
  await task('throw new Error(\'no\')');
  assert.strictEqual(badge.className, 'q-badge dot bad');
  assert.strictEqual(btn.getAttribute('title'), 'A task failed. Click to see which');
  assert.strictEqual(btn.getAttribute('aria-label'), 'A task failed. Click to see which');
  await task('return 1');
  assert.strictEqual(badge.className, 'q-badge dot bad', 'a failure wins over what finished after it');
  P.run(`qTask('long', () => new Promise(() => {}))`);
  assert.strictEqual(badge.textContent, 1, 'a running task still shows its number');
  P.run(`placeLayer = () => {}; coverNative = () => {}; layerLoc = () => null`);
  P.run('qToggle')(live());
  P.run(`MENU = null; QUEUE = []; qRender()`);
  assert.strictEqual(badge.className, 'q-badge');
  assert.strictEqual(btn.getAttribute('title'), 'Tasks');
  // a bulk action that worked but for one track
  await task(`await qTask('t', async () => { throw new Error('no'); }, { parent: task }).catch(() => {})`);
  assert.strictEqual(badge.className, 'q-badge dot bad');
  // its tracks run again from their rows: the result line counts too
  P.run(`Q_BAD = false; QUEUE = []`);
  P.run(`qBulkResult({ items: [{ dl: {}, status: 'done' }, { dl: {}, status: 'failed' }] })`);
  assert.strictEqual(P.run('Q_BAD'), true);
});

/** a page with the real toast on a fake #toast: `on.button`, `on.hover`, `on.focus` say what is in it */
function toaster() {
  const P = page(VIEW_PL()), state = { button: null, hover: false, focus: false };
  const el = live({ inert: true, offsetWidth: 200, matches: () => state.hover, contains: x => !x && state.focus });
  el.querySelector = () => state.button;
  P.run('document').querySelector = s => (s === '#toast' ? el : null);
  const button = () => { state.button = { removed: false, remove() { this.removed = true; state.button = null; } }; return state.button; };
  P.say = (ms, action) => { const b = action ? button() : (state.button = null); P.run(`__toast('hello', false, ${ms}, ${action ? '{ label: \'Undo\', onclick() {} }' : 'undefined'})`); return b; };
  return Object.assign(P, { el, state });
}
const wait = ms => new Promise(r => setTimeout(r, ms));

test('U-108: a closed toast is inert and has no button; a new one is reachable again', async () => {
  const P = toaster();
  const b = P.say(10, true);
  assert.strictEqual(P.el.inert, false);
  assert.ok(P.el.classes.has('show'));
  await wait(40);
  assert.ok(!P.el.classes.has('show'));
  assert.strictEqual(P.el.inert, true);
  assert.strictEqual(b.removed, true);
  P.say(10);
  assert.strictEqual(P.el.inert, false);
});

test('U-108: the time waits while the pointer or the focus is in the toast, and the focus goes back on close', async () => {
  const P = toaster();
  P.say(10, true);
  P.state.hover = true; P.el.on.mouseenter();
  await wait(40);
  assert.ok(P.el.classes.has('show'), 'the pointer is on it');
  let back = 0;
  P.state.hover = false; P.state.focus = true;
  P.el.on.focusin({ relatedTarget: { isConnected: true, focus: () => { back++; } } });
  P.el.on.mouseleave();
  await wait(40);
  assert.ok(P.el.classes.has('show'), 'the focus is in it');
  P.run('toastHide()');
  assert.strictEqual(back, 1, 'the focus is where it was');
  assert.ok(!P.el.classes.has('show'));
});

// ---------------- U34: WAV to AIFF in Prepare, whole collection ----------------

/** the steps as the page draws them: the rows on screen read first, as body() does */
const steps = P => P.run('ppVisible(); ppStepsHtml(PP_ROWS, ppFiles())');
/** pick those files, as their check boxes do */
const pick = (P, ...paths) => P.run(`ppVisible(); PP_PICK.set(${JSON.stringify(paths)})`);
const aiffButton = html => /<button[^>]*id="pp-aiff"[^>]*>/.exec(html);

test('U34: Prepare lists the WAV files the AIFF rule covers, with check boxes; others are not', () => {
  const P = page(VIEW_ALL());
  const rows = plain(P.run('ppAttention()'));
  const names = rows.map(r => r.name).sort();
  assert.deepStrictEqual(names, ['one.wav', 'two.wav'], 'the cloud-only WAV and the mp3 are not covered');
  assert.ok(rows.every(r => r.aiff));
  const html = P.run('ppRow(ppAttention()[0])');
  assert.ok(/class="pick-ck"/.test(html) && /Conversion rule/.test(html) && /data-key="/.test(html), 'a check box, the tag and the row\'s key');
});

test('Prepare, whole collection: the box in the list head picks every row shown, and again none', () => {
  const P = page(VIEW_ALL());
  const paths = plain(P.run('ppAttention()')).map(r => r.path);
  assert.ok(paths.length >= 2);
  const body = () => P.run('PAGES.prepare.body()');
  assert.ok(/role="columnheader"><input type="checkbox" class="pick-ck" id="pick-prepare-all"/.test(body()), 'the box is in the head');
  assert.ok(!/id="pick-prepare-all"[^>]* checked/.test(body()), 'nothing picked: empty');
  P.run('PP_PICK.all()');
  assert.deepStrictEqual(plain(P.run('PP_PICK.list()')).sort(), [...paths].sort(), 'all picked');
  assert.ok(/id="pick-prepare-all"[^>]* checked/.test(body()));
  P.run('PP_PICK.all()');
  assert.deepStrictEqual(plain(P.run('PP_PICK.list()')), [], 'all picked: the box clears them');
});

test('Prepare: the bar of the picks carries a button per step with files to do, and counts only rows on screen', () => {
  const P = page(VIEW_ALL());
  P.run('PAGES.prepare.body()');
  assert.strictEqual(P.run('PAGES.prepare.selbar()'), '', 'nothing picked: no bar');
  pick(P, HOME + '/Music/one.wav', HOME + '/Music/two.wav');
  let bar = P.run('PAGES.prepare.selbar()');
  assert.ok(/Apply rules \(2\)/.test(bar) && !/Write tags|Rename \(|Convert \(/.test(bar), bar);
  assert.strictEqual((bar.match(/btn-primary/g) || []).length, 1);
  assert.ok(!/btn-primary/.test(steps(P)), 'no step button is the main one while the bar shows');
  P.run(`ppSearch('two')`);
  bar = P.run('PAGES.prepare.selbar()');
  assert.ok(/Apply rules \(1\)/.test(bar), 'the hidden pick is not taken: ' + bar);
  P.run(`ppSearch('')`);
  assert.ok(/Apply rules \(2\)/.test(P.run('PAGES.prepare.selbar()')), 'it is picked still');
});

test('Prepare: the Show menu and the search narrow the list; in a playlist the steps take what is shown', async () => {
  const view = VIEW_PL();
  view.loose = [loose('a.wav', { tagged: false }), loose('b.wav', { tagged: false }), loose('c.wav', { rename: 'C.wav' })];
  const P = page(view);
  let body = P.run('PAGES.prepare.body()');
  assert.ok(/id="show-prepare"/.test(body) && /id="pp-q"/.test(body) && !/class="pick-ck"/.test(body), 'a Show button and a search; no selection in a playlist');
  P.run(`ppSearch('a.wav')`);
  body = P.run('PAGES.prepare.body()');
  assert.ok(/Shown: 1 of 2/.test(body) && /class="list-n"/.test(body), body);
  P.run(`qTask = (l, fn) => fn(); ppRun = () => {}; writeTagsAsking = async (all, progress, loose, files) => { __P.wrote = files; return null; }`);
  await P.run('ppTag()');
  assert.deepStrictEqual(plain(P.wrote), ['a.wav'], 'the files shown');
  P.run(`ppSearch('no such file')`);
  assert.ok(/No file matches\./.test(P.run('PAGES.prepare.body()')));
  P.run(`ppSearch(''); PP_SHOW.set(['rename'])`);
  body = P.run('PAGES.prepare.body()');
  assert.ok(/data-key="[^"]*c\.wav"/.test(body) && !/data-key="[^"]*a\.wav"/.test(body), body);
  P.run('PP_SHOW.set([])');
});

test('Prepare: a file only your rules leave gets a plain tag, comes last and is not counted', () => {
  const view = VIEW_PL();
  view.loose = [loose('kept.flac', { incompat: 'FLAC', can_convert: false }), loose('a.wav', { tagged: false })];
  const P = page(view);
  assert.deepStrictEqual(plain(P.run('ppAttention()')).map(r => [r.name, r.kept]), [['a.wav', false], ['kept.flac', true]]);
  assert.strictEqual(P.run('prepareCount()'), 1);
  const body = P.run('PAGES.prepare.body()');
  assert.ok(/Left by your rules/.test(body) && /class="badge[^"]*">1</.test(body), body);
});

test('U34: with the rule off, or in a playlist, nothing is listed for AIFF', () => {
  const off = page(VIEW_ALL());
  off.run(`DATA.convert_rules.wav = 'keep'; DATA.loose.forEach(r => { delete r.rule; })`);   // (the server names no rule for a file no rule covers)
  assert.deepStrictEqual(plain(off.run('ppAttention()')), []);
  assert.ok(!/pp-aiff/.test(steps(off)));
  const pl = page(VIEW_PL());
  assert.deepStrictEqual(plain(pl.run('ppAttention()')), []);
  assert.ok(!/pp-aiff/.test(steps(pl)));
});

test('U34: the step has its button, disabled until files are picked', () => {
  const P = page(VIEW_ALL());
  let html = steps(P);
  assert.ok(aiffButton(html), 'a Convert to AIFF button');
  assert.ok(/disabled/.test(aiffButton(html)[0]), 'nothing picked: disabled');
  assert.ok(/Selected: 0 of 2/.test(html), 'none of the two files covered');
  pick(P, HOME + '/Music/one.wav');
  html = steps(P);
  assert.ok(!/disabled/.test(aiffButton(html)[0]), 'a file picked: enabled');
  assert.ok(/Selected: 1 of 2/.test(html));
});

test('U34: the run sends exactly the picked files the rule covers, to /api/aiff with `files`', async () => {
  const P = page(VIEW_ALL());
  const one = HOME + '/Music/one.wav', mp3 = HOME + '/Music/three.mp3';
  P.answers['/api/aiff'] = b => b && b.preview ? { convert: 1, wav: 1, originals: 'keep', bytes: 10, backup_dir: HOME + '/b' } : { ...JSON.parse(JSON.stringify(VIEW_ALL())), aiff_report: { done: 1 } };
  P.run(`uiConfirm = async () => true; qTask = (l, fn) => fn(); followRun = () => () => {};`);
  pick(P, one, mp3);
  await P.run('ppAiff()');
  await tick();
  const sent = plain(P.sent('/api/aiff').map(c => c.body));
  assert.deepStrictEqual(sent, [{ preview: true, files: [one] }, { files: [one] }], 'the mp3 is picked but not covered; the unpicked WAV is not sent');
});

test('U34: AIFF to WAV (no WAV rule) is offered too: the step lists the AIFF files, the run sends the picked one', async () => {
  const view = VIEW_ALL();
  view.settings.aiff_auto = false;
  view.convert_rules = { wav: 'keep', aiff: 'wav', flac: 'auto', alac: 'auto', other: 'aiff' };
  view.loose = [loose('one.aif', { rule: 'wav' }), loose('plain.wav'), loose('cloud.aif', { cloud_only: true })];
  const P = page(view);
  assert.deepStrictEqual(plain(P.run('ppAttention()')).map(r => r.name), ['one.aif']);
  const html = steps(P);
  assert.ok(/id="pp-aiff"/.test(html) && /Selected: 0 of 1/.test(html), 'the rules step is there without a WAV rule');
  const one = HOME + '/Music/one.aif';
  P.answers['/api/aiff'] = b => b && b.preview ? { convert: 1, wav: 1, originals: 'keep', bytes: 10, backup_dir: HOME + '/b' } : { ...JSON.parse(JSON.stringify(view)), aiff_report: { done: 1 } };
  P.run(`uiConfirm = async () => true; qTask = (l, fn) => fn(); followRun = () => () => {};`);
  pick(P, one, HOME + '/Music/plain.wav');
  await P.run('ppAiff()');
  await tick();
  assert.deepStrictEqual(plain(P.sent('/api/aiff').map(c => c.body)), [{ preview: true, files: [one] }, { files: [one] }]);
});

test('U34: a FLAC or ALAC rule ("always AIFF") shows the step as well', () => {
  const view = VIEW_ALL();
  view.settings.aiff_auto = false;
  view.convert_rules = { wav: 'keep', aiff: 'keep', flac: 'aiff', alac: 'auto', other: 'aiff' };
  view.loose = [loose('a.flac', { rule: 'aiff' })];
  const P = page(view);
  assert.ok(/id="pp-aiff"/.test(steps(P)));
  P.run(`DATA.convert_rules.flac = 'auto'; DATA.loose.forEach(r => { delete r.rule; })`);
  assert.ok(!/pp-aiff/.test(steps(P)), '"auto" and "keep" are no rule to apply');
});

test('U34: with no covered file picked no request is made', async () => {
  const P = page(VIEW_ALL());
  pick(P, HOME + '/Music/three.mp3');
  await P.run('ppAiff()');
  assert.deepStrictEqual(P.sent('/api/aiff'), []);
  assert.strictEqual(P.toasts.length, 1);
});

test('U34: Settings still sends the every-file run without `files`', async () => {
  const P = page(VIEW_PL());
  P.answers['/api/aiff'] = b => b && b.preview ? { convert: 1, wav: 1, originals: 'keep', bytes: 10, backup_dir: HOME + '/b' } : { ...JSON.parse(JSON.stringify(VIEW_PL())), aiff_report: { done: 1 } };
  P.run(`uiConfirm = async () => true; qTask = (l, fn) => fn(); followRun = () => () => {};`);
  await P.run('stAiffConvert()');
  assert.deepStrictEqual(plain(P.sent('/api/aiff').map(c => c.body)), [{ preview: true }, {}]);
});

test('U34: every new string exists in both languages', () => {
  const keys = ['prepare.ops.aiff', 'prepare.ops.aiffTip', 'prepare.step.aiff', 'prepare.step.selected', 'prepare.step.shown', 'prepare.sel.aiff', 'prepare.list.aiff', 'prepare.list.aiffTip', 'prepare.scope.noneAiff',
    'prepare.show.name', 'prepare.show.noTags', 'prepare.show.rename', 'prepare.show.incompat', 'prepare.show.rule', 'prepare.show.failed', 'prepare.show.kept', 'prepare.search.ph', 'prepare.sort.base', 'prepare.list.noMatch', 'prepare.list.kept', 'prepare.list.failed', 'prepare.others', 'prepare.othersPick'];
  const P = page(VIEW_ALL());
  for (const lang of ['en', 'pl']) {
    P.run(`I18N.init('${lang}')`);
    for (const k of keys) assert.ok(P.run(`t(${JSON.stringify(k)}, { n: 1 })`) !== k, `${lang}: ${k}`);
  }
});

// ---------------- the conversion's question, Stop, and the rules' question ----------------

/** dialogs recorded instead of drawn: what was asked and which button had the focus */
const DIALOGS = `dialog = o => { const el = n => ({ focus() { __P.focused = n; } });
  const els = { '[data-a=ok]': el('ok'), '[data-close]': el('cancel'), '[data-a=undo]': el('undo') };
  __P.dlg = o; __P.focused = '';
  if (o.open) o.open({ querySelector: s => els[s] || null, classList: { add() {} }, setAttribute() {}, addEventListener() {} }, () => {});
  return Promise.resolve(null); };`;
const PREVIEW = (over = {}) => ({ total: 5, same: 2, renamed: [{ from: 'FLAC', to: 'AIFF', n: 3 }], blocked: 0, kept_rules: 0, cloud_only: 0, loose: 0,
  bytes: 1.4e9, loose_bytes: 0, free_bytes: 44.7e9, backup_dir: HOME + '/b', loose_backup_dir: HOME + '/l', rb_lost: 3, ...over });
/** the whole text of the question a preview gets */
const convAsk = (P, over) => { P.run(`ppConvertAsk(${JSON.stringify(PREVIEW(over))})`); return { ...P.dlg, text: P.dlg.title + P.dlg.body + P.dlg.foot }; };
const convPage = (rbOn = false) => { const P = page(VIEW_PL()); P.run(DIALOGS); P.run(`DATA.rb = { on: ${rbOn}, waiting: 0 }`); return P; };

test('conversion dialog: a line for what stays and for each pair of formats, the originals, and the warning with writing off', () => {
  const P = convPage(false);
  const d = convAsk(P);
  assert.ok(/<b>2 files<\/b> change in the same place/.test(d.body), d.body);
  assert.ok(/<b>3 FLAC files<\/b> get new AIFF files with new names/.test(d.body), d.body);
  assert.ok(!/Left as they are/.test(d.body), 'nothing blocked: no line');
  assert.ok(/keeps the originals: .*free space: /.test(d.body), d.body);
  assert.ok(/Writing to rekordbox is off\.<\/b> rekordbox will lose 3 files with new names/.test(d.body) && /Turn on writing in Settings/.test(d.body) && /note-amber/.test(d.body), d.body);
  assert.ok(/Convert 5 files</.test(d.foot) && !/disabled/.test(d.foot), d.foot);
  assert.strictEqual(P.focused, 'cancel');
  assert.ok(/Left as they are, because the new name is taken or the format can’t be read: 2\./.test(convAsk(P, { blocked: 2 }).body));
});

test('conversion dialog: the rekordbox part with writing on, with nothing rekordbox has, unreadable, and with no new names', () => {
  const on = convAsk(convPage(true), {});
  assert.ok(/follows the new files/.test(on.body) && !/note-amber/.test(on.body), on.body);
  const P = convPage(false);
  assert.ok(!/pp-conv-h3/.test(convAsk(P, { rb_lost: 0 }).body), 'rekordbox has none of them: no section');
  assert.ok(/can’t read the rekordbox database/.test(convAsk(P, { rb_lost: null }).body));
  assert.ok(!/pp-conv-h3/.test(convAsk(P, { renamed: [], same: 5 }).body), 'no new name: no section');
});

test('conversion dialog: no room for the originals disables Convert and says so', () => {
  const d = convAsk(convPage(true), { free_bytes: 1e9 });
  assert.ok(/note-red/.test(d.body) && /Not enough free space/.test(d.body), d.body);
  assert.ok(/data-a="ok" disabled/.test(d.foot), d.foot);
});

test('Convert files: a preview of nothing is a toast, no dialog and no run', async () => {
  const P = convPage(false);
  P.answers['/api/convert'] = () => PREVIEW({ total: 0, same: 0, renamed: [], blocked: 2 });
  P.run('DATA.incompatible = 2; render = () => {}');
  await P.run('ppConvert()');
  assert.deepStrictEqual(plain(P.sent('/api/convert').map(c => c.body)), [{ preview: true }]);
  assert.ok(!P.dlg && P.toasts.length === 1 && /can’t be read: 2/.test(P.toasts[0]), P.toasts.join());
});

test('convertOne: converts at once unless rekordbox would lose the file or the original has no room', async () => {
  for (const [rbOn, over, asks] of [[false, { rb_lost: 0 }, false], [true, { rb_lost: 1 }, false], [false, { rb_lost: 1 }, true], [false, { rb_lost: null }, true], [true, { free_bytes: 1 }, true]]) {
    const P = convPage(rbOn);
    P.answers['/api/convert'] = b => b.preview ? PREVIEW({ total: 1, ...over }) : { ...JSON.parse(JSON.stringify(VIEW_PL())), convert_report: { done: 1 } };
    P.run(`qTask = (l, fn) => fn(); undoAction = () => null;`);
    await P.run(`convertOne('one.wav')`);
    assert.strictEqual(!!P.dlg, asks, JSON.stringify([rbOn, over]));
    assert.strictEqual(P.sent('/api/convert').length, asks ? 1 : 2, 'the dialog was cancelled, or the file went at once');
  }
});

test('the rules question: Cancel has the focus whatever happens to the originals; delete names it on a red button', async () => {
  for (const originals of ['keep', 'trash', 'delete']) {
    const P = convPage(false);
    P.answers['/api/aiff'] = () => ({ convert: 3, wav: 3, originals, bytes: 10, free_bytes: 1e9, backup_dir: HOME + '/b', rb_lost: 3 });
    await P.run('stAiffAsk()');
    assert.strictEqual(P.focused, 'cancel', originals);
    assert.ok(/rekordbox will lose 3 files/.test(P.dlg.body), P.dlg.body);
    assert.strictEqual(/btn-danger-solid/.test(P.dlg.foot), originals === 'delete', originals);
    assert.strictEqual(/Convert and delete originals/.test(P.dlg.foot), originals === 'delete', originals);
  }
});

test('dangerous questions of Settings: Cancel has the focus, so Enter changes nothing', async () => {
  const P = convPage(false);
  P.run(`render = () => {}; DATA.backup_bytes = 10; kbGet('');`);
  const asks = [
    ['backups', `stCleanBackups()`, 'btn-danger-solid'],
    ['loose backups', `stCleanBackups(true)`, 'btn-danger-solid'],
    ['folder', `stRemoveRoot('r1', '/Music/A')`],
    ['cue template', `DATA.settings = { ...DATA.settings, cue_templates: [{ id: 'x', name: 'X', rules: [] }] }; CTPL.draft = null; CTPL.shown = 'x'; ctplDelete()`],
    ['playlist', `removeLibrary(DATA.active)`],
    ['shortcuts', `KB.map = { ...KB.map, 'app.search': 'KeyK' }; KBE = { wait: '' }; kbRender = () => {}; kbSay = () => {}; kbAskResetAll()`],
  ];
  for (const [name, call, cls] of asks) {
    P.run(`__P.dlg = null`);
    await P.run(call);
    assert.ok(P.dlg, name + ': no question');
    assert.strictEqual(P.focused, 'cancel', name);
    if (cls) assert.ok(P.dlg.foot.includes(cls) && P.dlg.foot.includes('Delete for good'), name + ': ' + P.dlg.foot);
  }
  P.answers['/api/library'] = () => ({ confirm: { had: 14, same: 6, of: 9, unreadable: 1 } });
  P.run(`__P.dlg = null`);
  await P.run(`stSetLink('https://soundcloud.com/you/sets/other', false, DATA.active)`);
  assert.ok(P.dlg && P.focused === 'cancel', 'the link question');
  assert.deepStrictEqual(P.sent('/api/clean-backups'), [], 'cancelled: nothing was cleaned');
});

test('Stop sends the id of the run that goes, once, and the bar says it is stopping', async () => {
  const P = convPage(false);
  P.answers['/api/tag/stop'] = () => ({ stopping: true });
  P.run(`PP_CONV = { done: 2, total: 5, run: 'conv-1' }`);
  assert.ok(/id="pp-run-stop" onclick="ppStop\(\)">Stop</.test(P.run('ppJobHtml()')));
  await P.run('ppStop()');
  await P.run('ppStop()');
  assert.deepStrictEqual(plain(P.sent('/api/tag/stop').map(c => c.body)), [{ run: 'conv-1' }]);
  const html = P.run('ppJobHtml()');
  assert.ok(/Stopping after the current file…/.test(html) && /id="pp-run-stop"[^>]* disabled/.test(html), html);
  // a rules run has the same bar and button
  P.run(`PP_CONV = null; ST_AIFF = { done: 1, total: 3, run: 'run-2' }`);
  assert.ok(/id="pp-run-stop"/.test(P.run('ppJobHtml()')));
});

test('a stopped run says how many were not started, in both reports', () => {
  const P = convPage(false);
  const s = 'Stopped. Converted: 1, not started: 3.';
  assert.ok(P.run(`ppRepSay({ done: 1, cancelled: true, left: 3 }).parts.join(' ')`).includes(s));
  assert.strictEqual(P.run(`ppConvSummary({ report: { done: 1, cancelled: true, left: 3 } })[0]`), s);
  P.run(`stAiffToast({ done: 1, cancelled: true, left: 3, run: 'run-2' })`);
  assert.ok(P.dlg.body.includes(s) && /data-a="undo"/.test(P.dlg.foot), 'the originals are kept: Undo conversion');
  P.run(`__P.dlg = null; DATA.settings.originals = 'delete'; stAiffToast({ done: 1, cancelled: true, left: 3, run: 'run-2' })`);
  assert.ok(!P.dlg && P.toasts.includes(s), 'nothing to put back: a toast');
});

// ---------------- Find all and the SoundCloud switch on the Collection page ----------------

const COLL_FILE = (over = {}) => ({ name: 'a.wav', path: HOME + '/Music/a.wav', disp: 'a.wav', base: 'a.wav', title: 'A', artist: 'X', dur: '3:00', unmatched: true, found: null, no_sc: false,
  look: null, in: [], tagged: true, ...over });
const collPage = (on) => {
  const P = page(VIEW_ALL());
  P.setSc(on);
  P.run(`COLL = { files: [${JSON.stringify(COLL_FILE())}], roots: [{ id: 'r1', path: '${HOME}/Music' }], total: 1, unmatched: 1, error: null }; COLL_BUSY = false;`);
  return P;
};
test('Find all: offered in the whole collection with SoundCloud on, the server takes it without a playlist', () => {
  const P = collPage(true);
  assert.ok(/id="btn-findall"/.test(P.run('PAGES.collection.actions()')), 'the button');
  assert.ok(/co-nopl" onclick="openFind\(0\)" title="Search SoundCloud for this file"/.test(P.run('coPlaylists(COLL.files[0], 0)')), 'and the row search');
  const core = fs.readFileSync(path.join(ROOT, 'src', 'core.ts'), 'utf8');
  const body = core.slice(core.indexOf('export async function findAll('), core.indexOf('export async function findAll(') + 2000);
  assert.ok(/const lib = workLib\(\);/.test(body), 'findAll works on the open playlist or the whole collection (test:find runs it)');
});
test('Find all: with SoundCloud off the page offers no SoundCloud search', () => {
  const P = collPage(false);
  assert.ok(!/btn-findall/.test(P.run('PAGES.collection.actions()')), 'no Find all');
  assert.ok(!/Find on SoundCloud|openFind/.test(P.run('coPlaylists(COLL.files[0], 0)')), 'no row search');
  P.run('exMenu(null, 0)');
  const labels = P.menus[0].filter(i => i && i.label).map(i => i.label);
  assert.ok(!labels.some(l => /Find|SoundCloud|Search/i.test(l)), 'no menu item that searches SoundCloud: ' + labels.join(' | '));
  assert.ok(labels.includes('Edit') || labels.length > 0, 'the rest of the menu stays');
});

// ---------------- Your Likes: the account status follows the scope ----------------

test('Likes: choosing another playlist (or the whole collection) reads the account status before Your Likes', async () => {
  const P = page(VIEW_PL());
  const order = [];
  P.answers['/api/library'] = () => { order.push('select'); return JSON.parse(JSON.stringify(VIEW_ALL())); };
  P.answers['/api/sc/status'] = () => { order.push('status'); return { available: true, signed_in: true, me: { id: 7 }, can: { ok: false } }; };
  P.answers['/api/sc/likes'] = () => { order.push('likes'); return { user: { id: 7 }, tracks: [], total: 0, have: 0, missing: 0 }; };
  P.run(`PAGE = 'likes'; SC = { available: true, signed_in: true, me: { id: 7 }, can: { ok: true } }; render = () => {};`);
  await P.run(`selectLibrary('_all')`);
  await tick(); await tick(); await tick();
  assert.deepStrictEqual(order.slice(0, 3), ['select', 'status', 'likes'], order.join());
  assert.strictEqual(P.run('SC.can.ok'), false, 'Add is not offered with no playlist open');
});

test('Likes: SoundCloud turned on by a sync is read at once (account status), and the old list goes', async () => {
  const P = page(VIEW_ALL());
  P.setSc(false);
  P.answers['/api/sc/status'] = () => ({ available: true, signed_in: true, me: { id: 7 }, can: { ok: false } });
  P.answers['/api/sc/likes'] = () => ({ user: { id: 7 }, tracks: [], total: 0, have: 0, missing: 0 });
  P.run(`PAGE = 'likes'; render = () => {}; cfAfterImport = async () => {}; LIKES = { who: '7', tracks: [], total: 0 };`);
  const v = JSON.parse(JSON.stringify(VIEW_ALL())); v.settings.sc_enabled = true;
  await P.run(`syncApplyView(${JSON.stringify(v)}, { notice: false })`);
  await tick(); await tick(); await tick();
  assert.strictEqual(P.sent('/api/sc/status').length, 1, 'the status is read');
  assert.strictEqual(P.sent('/api/sc/likes').length, 1, 'and the list');
});

// ---------------- the wizard and sync ----------------

test('wizard: a 3.x setup left pending shows no wizard over a playlist; its own run does, and no playlist does', () => {
  const P = page(VIEW_ALL());
  P.run(`PREFS = { setupPending: true }`);
  assert.strictEqual(P.run('wzActive()'), false, '3.x set setupPending alone');
  P.run(`PREFS = { setupPending: true, setupWz: true }`);
  assert.strictEqual(P.run('wzActive()'), true, 'this wizard was started: its SoundCloud step added the playlist');
  P.run(`PREFS = { setupPending: true, setupWz: true, setupDone: true }`);
  assert.strictEqual(P.run('wzActive()'), false);
  P.run(`PREFS = {}; DATA = Object.assign({}, DATA, { libraries: [] })`);
  assert.strictEqual(P.run('wzActive()'), true, 'no playlist: the wizard');
});

test('sync: no redraw under the wizard; the view signature knows the SoundCloud switch', () => {
  const P = page(VIEW_ALL());
  P.run(`PREFS = {}; DATA = Object.assign({}, DATA, { libraries: [] })`);
  assert.strictEqual(P.run('syncBlocked()'), true, 'the wizard is on screen');
  P.run(`DATA = Object.assign({}, DATA, { libraries: [{ id: 'lib1', name: 'x', url: 'u' }] })`);
  assert.strictEqual(P.run('syncBlocked()'), false);
  const a = P.run(`syncViewSig({ settings: { sc_enabled: true }, libraries: [] }, {})`), b = P.run(`syncViewSig({ settings: { sc_enabled: false }, libraries: [] }, {})`);
  assert.notStrictEqual(a, b);
});

test('Free DL: a link the app no longer knows opens in the browser', async () => {
  const P = page(VIEW_ALL());
  P.answers['/api/fetch-link'] = () => ({ unsupported: true });
  P.run(`__opened = []; window.open = u => { __opened.push(u); }; qTask = (l, fn) => fn({});`);
  const r = await P.run(`freeDownload('https://drive.example.net/f', null, { id: '5' })`);
  assert.strictEqual(r, false, 'nothing here can fetch it');
  const src = read('app.js');
  assert.ok(/freeDownload\(a\.dataset\.freedl[^\n]*r === false\) window\.open\(a\.dataset\.freedl/.test(src), 'the click handler opens the link then');
});

// ---------------- Settings' rekordbox card ----------------
test('rekordbox card: with the switch off the backup cannot be restored and the card says why', () => {
  const P = page(VIEW_PL());
  const card = on => P.run(`ST_RBX = { driver: true, db_found: true, on: ${on}, backup: 'master.db.djhq-backup', waiting: 0 }; stRbxCard()`);
  const off = card(false);
  assert.ok(/<button class="btn btn-sm" onclick="stRbxRestore\(\)" disabled aria-describedby="st-rbx-restoreoff">/.test(off) && /Turn the switch on to restore a backup\./.test(off), off);
  assert.ok(/writes nothing to rekordbox, including cues, phrases and playlists/.test(off), off);
  const on = card(true);
  assert.ok(!/disabled aria-describedby/.test(on) && !/Turn the switch on to restore/.test(on), on);
});

// ---------------- Prepare's rekordbox step ----------------
const PL_FILES = ['a.wav', 'b.wav', 'c.wav'].map((f, i) => ({ id: i + 1, file: f, path: `${HOME}/Music/${f}`, title: f, artist: 'A', tagged: true }));
/** a playlist of three files; rekordbox lacks a and b */
function rbPage(on, waiting = 0, lacks = [PL_FILES[0].path, PL_FILES[1].path]) {
  const P = page(VIEW_PL());
  P.run(`DATA.tracks = ${JSON.stringify(PL_FILES)}; DATA.have = 3; DATA.local_count = 3; DATA.loose = []; DATA.rb = { on: ${on}, waiting: ${waiting} };
    PAGE = 'prepare'; ppVisible(); openRbSave = () => { __P.saveOpened = (__P.saveOpened || 0) + 1; }; rbStatus = () => {};`);
  P.answers['/api/rekordbox'] = b => b.op === 'new_files' ? { paths: lacks, unreadable: false } : { on: true, waiting: lacks.length };
  return P;
}
const rbStep = P => plain(P.run('ppRbStep()'));

test('rekordbox step, writing off: says so, offers the export and the way to the switch, and asks the server nothing', () => {
  const P = rbPage(false);
  P.run('ppRbLook()');
  const s = rbStep(P);
  assert.strictEqual(s.text, 'Writing to rekordbox is off');
  assert.ok(/exportXml\(\)/.test(s.btns) && /ppRbTurnOn\(\)[^>]*>Turn on writing</.test(s.btns) && !/ppRbSave/.test(s.btns), s.btns);
  assert.strictEqual(P.sent('/api/rekordbox').length, 0);
  P.run('var rbTurnOn = () => { __P.went = "asked"; }; ppRbTurnOn()');
  assert.strictEqual(P.went, 'asked');
});

test('rekordbox step, writing on: counts the new files and queues exactly those before the Save window', async () => {
  const P = rbPage(true);
  P.run('ppRbLook(); ppRbLook()');
  await tick(); await tick(); await tick();
  const s = rbStep(P);
  assert.strictEqual(s.text, 'Connected, writing is on · New files: 2');
  assert.ok(/ppRbSave\(\)[^>]*>.*Save new files to rekordbox</.test(s.btns) && !/exportXml/.test(s.btns), s.btns);
  assert.deepStrictEqual(plain(P.sent('/api/rekordbox').map(c => c.body)), [{ op: 'new_files', paths: PL_FILES.map(f => f.path) }], 'asked once');
  await P.run('ppRbSave()');
  assert.deepStrictEqual(plain(P.sent('/api/rekordbox')[1].body), { op: 'queue_new', paths: [PL_FILES[0].path, PL_FILES[1].path] });
  assert.strictEqual(P.saveOpened, 1);
});

test('rekordbox step, writing on with nothing new: says so, or offers what waits', async () => {
  for (const waiting of [0, 2]) {
    const P = rbPage(true, waiting, []);
    await P.run('ppRbAsk(ppRbFiles())');
    const s = rbStep(P);
    assert.strictEqual(s.text, waiting ? 'Connected, writing is on' : 'rekordbox has these files');
    assert.strictEqual(/openRbSave\(\)[^>]*>.*Review what is waiting</.test(s.btns), !!waiting, s.btns);
    if (!waiting) assert.strictEqual(s.btns, '');
  }
});

test('Prepare, whole collection: Check names opens only the picked files on screen, every name without a pick', async () => {
  const view = VIEW_ALL();
  view.loose = [loose('a.wav', { check_name: true }), loose('b.wav', { check_name: true }), loose('c.wav', { tagged: false })];
  const P = page(view);
  P.run(`var NAMES = []; openCheckNames = async (scope, start, opts) => { NAMES.push(opts); }; ppFocusStep = () => {}`);
  const button = () => /<button[^>]*id="pp-names"[^>]*>/.exec(steps(P))[0];
  const opened = async () => { P.run('NAMES.length = 0'); await P.run('ppNames()'); return P.run('NAMES.map(o => o.only ? [...o.only] : null)'); };
  const only = async () => plain(await opened());
  steps(P);
  assert.deepStrictEqual(await only(), [null], 'nothing picked: every name');
  assert.ok(!/disabled/.test(button()));
  pick(P, HOME + '/Music/b.wav', HOME + '/Music/c.wav');
  assert.ok(/Selected: 1 of 2/.test(steps(P)));
  assert.deepStrictEqual(await only(), [['b.wav', 'c.wav']]);
  // a pick the search hides is not taken; with no name to check among the rest the button is off
  P.run(`ppSearch('c.wav')`);
  assert.ok(/disabled/.test(button()), button());
  assert.deepStrictEqual(await only(), [], 'no dialog');
  P.run(`ppSearch('b.wav')`);
  assert.deepStrictEqual(await only(), [['b.wav']]);
  P.run(`ppSearch('')`);
});

test('Prepare, a narrowed playlist: Check names and More’s name pattern take only the files on screen', async () => {
  const view = VIEW_PL();
  view.loose = [loose('a.wav', { check_name: true }), loose('b.wav', { check_name: true }), loose('c.wav', { tagged: false })];
  const P = page(view);
  P.run(`var NAMES = [], SENT = []; openCheckNames = async (scope, start, opts) => { NAMES.push(opts); }; openRename = async (keys, opts) => { SENT.push([keys, opts]); }; ppFocusStep = () => {}; PAGE = 'prepare'`);
  const names = async () => { P.run('NAMES.length = 0'); await P.run('ppNames()'); return plain(P.run('NAMES.map(o => o.only ? [...o.only] : null)')); };
  const pattern = async () => { P.run('SENT.length = 0'); await P.run('ppRename()'); return plain(P.run('SENT')); };
  const button = () => /<button[^>]*id="pp-names"[^>]*>/.exec(steps(P))[0];
  // the whole list: everything, as before
  steps(P);
  assert.deepStrictEqual(await names(), [null]);
  assert.deepStrictEqual(await pattern(), [[null, { loose: true }]]);
  P.run(`ppSearch('b.wav')`);
  assert.deepStrictEqual(await names(), [['b.wav']]);
  assert.deepStrictEqual(await pattern(), [[['b.wav'], {}]]);
  // a file on screen with no name to check: the step's button is off, the pattern still goes to it
  P.run(`ppSearch('c.wav')`);
  assert.ok(/disabled/.test(button()), button());
  assert.deepStrictEqual(await names(), []);
  assert.deepStrictEqual(await pattern(), [[['c.wav'], {}]]);
  P.run(`ppSearch('nothing at all')`);
  assert.deepStrictEqual(await pattern(), [], 'no file on screen: no dialog');
  P.run(`ppSearch('')`);
});

test('Check names: opened for some files, both lists and their counts hold just those', () => {
  const view = VIEW_ALL();
  view.loose = [loose('a.wav', { check_name: true }), loose('b.wav', { check_name: true }), loose('c.wav')];
  const P = page(view);
  P.run(`modal = build => { build({}, () => {}); return new Promise(() => {}); }; ncRender = () => {};
    openCheckNames('check', null, { files: true, only: new Set(['b.wav', 'c.wav']) })`);
  const keys = () => plain(P.run('NC.keys.map(k => k.name)'));
  assert.deepStrictEqual(keys(), ['b.wav']);
  P.run(`ncScope('all')`);
  assert.deepStrictEqual(keys(), ['b.wav', 'c.wav']);
});

test('Prepare: a step button that is off says why: the filter, nothing picked, or nothing picked needing it', () => {
  const tip = (P, id) => (new RegExp(`<button[^>]*id="${id}"[^>]* disabled title="([^"]*)"`).exec(steps(P)) || [])[1];
  const FILTERED = 'The filter or the search shows no file for this step';
  const pl = VIEW_PL();
  pl.loose = [loose('a.wav', { tagged: false }), loose('c.wav', { rename: 'C.wav' })];
  let P = page(pl);
  assert.strictEqual(tip(P, 'pp-tag'), undefined, 'on');
  P.run(`ppSearch('c.wav')`);
  assert.strictEqual(tip(P, 'pp-tag'), FILTERED);
  P.run(`ppSearch('')`);
  const all = VIEW_ALL();
  all.loose = [loose('a.wav', { tagged: false }), loose('c.wav', { rename: 'C.wav' })];
  P = page(all);
  assert.strictEqual(tip(P, 'pp-tag'), 'Pick files or a folder first');
  pick(P, HOME + '/Music/c.wav');
  assert.strictEqual(tip(P, 'pp-tag'), 'None of the selected files needs this step');
  P.run(`ppSearch('c.wav')`);
  assert.strictEqual(tip(P, 'pp-tag'), FILTERED);
  P.run(`ppSearch(''); I18N.init('pl')`);
  assert.strictEqual(tip(P, 'pp-tag'), 'Żaden z zaznaczonych plików nie wymaga tego kroku');
});

test('rekordbox step, whole collection without a pick: the button is off and says why', () => {
  const P = page(VIEW_ALL());
  P.run(`DATA.rb = { on: true, waiting: 0 }; PAGE = 'prepare'; ppVisible()`);
  const s = rbStep(P);
  assert.ok(/id="pp-rb-save"[^>]* disabled title="/.test(s.btns), s.btns);
  assert.ok(!/exportXml/.test(s.btns), s.btns);
  P.run('DATA.rb.on = false');
  assert.ok(/exportXml/.test(rbStep(P).btns), 'the export takes every playlist');
});

/** the page's own render() over a redraw that replaces the focused field with a new one of the same id, holding
 *  `next`; the new one has the caret a browser gives it, at the start. `after`: the page's own after() */
function redraw(was, { next = was.value, after, as } = {}) {
  const P = page(VIEW_PL()), document = P.run('document');
  const field = over => ({ ...fakeEl(), id: 'f', tagName: 'INPUT', type: 'search', isConnected: true, selectionStart: 0, selectionEnd: 0, selectionDirection: 'none',
    focus() { document.activeElement = this; }, setSelectionRange(a, b, d) { Object.assign(this, { selectionStart: a, selectionEnd: b, selectionDirection: d }); }, ...over });
  const old = field(was), fresh = field({ tagName: old.tagName, type: old.type, value: next, ...as });
  const els = new Map(), el = sel => els.get(sel) || els.set(sel, { ...fakeEl(), parentElement: fakeEl() }).get(sel);
  let shown = old;
  Object.defineProperty(el('#page-body'), 'innerHTML', { set() { shown = fresh; old.isConnected = false; document.activeElement = document.body; } });
  document.querySelector = el;
  document.getElementById = id => (id === 'f' ? shown : el('#' + id));
  document.activeElement = old;
  if (after) P.run('window').__after = () => after(fresh);
  P.run(`renderSidebar = () => {}; ntSync = () => {}; PAGE = 'prepare'; PAGES.prepare = { title: () => 'Prepare', body: () => '', after: window.__after }; __render();`);
  return { fresh, focused: document.activeElement === fresh, caret: [fresh.selectionStart, fresh.selectionEnd, fresh.selectionDirection] };
}
const TYPED = { value: 'glass', selectionStart: 2, selectionEnd: 4, selectionDirection: 'backward' };

test('a redraw keeps the caret of the field being typed in: search, text and textarea', () => {
  for (const kind of [{ type: 'search' }, { type: 'text' }, { tagName: 'TEXTAREA', type: 'textarea' }]) {
    const r = redraw({ ...TYPED, ...kind });
    assert.ok(r.focused, 'the focus is back');
    assert.deepStrictEqual(r.caret, [2, 4, 'backward'], kind.tagName || kind.type);
  }
});

test('a redraw leaves the caret alone when the value changed, on other controls, and where the page restores its own', () => {
  assert.deepStrictEqual(redraw(TYPED, { next: 'other' }).caret, [0, 0, 'none'], 'another value');
  assert.deepStrictEqual(redraw({ ...TYPED, type: 'checkbox' }).caret, [0, 0, 'none'], 'no caret to keep');
  const own = redraw(TYPED, { after: f => { f.focus(); f.setSelectionRange(5, 5, 'forward'); } });
  assert.deepStrictEqual(own.caret, [5, 5, 'forward'], 'the page placed it');
  // the field is gone and a control with no caret stands in its place (an empty field and a button both say '')
  assert.ok(redraw({ value: '' }, { as: { tagName: 'BUTTON', type: 'submit', setSelectionRange: undefined } }).focused);
});

(async () => {
  let passed = 0, failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.stack || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
