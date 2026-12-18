/* Offline checks of the page shell's scope and SoundCloud switch (web/app.js, web/shortcuts.js, web/pages/prepare.js,
 * web/pages/settings.js), run against the page's own scripts in a node vm with a small fake DOM and recording routes:
 *
 *   npm run test:shell-scope
 *
 * - the SoundCloud page is told the keys only when the switch is on and the view is known (nothing leaves the page
 *   with SoundCloud off), once, and again after it was off in between;
 * - the narrow window's menu offers the whole collection (the switcher is hidden there);
 * - Prepare in the whole collection lists the WAV files the AIFF rule covers with check boxes, and sends exactly
 *   the picked ones to /api/aiff with `files`.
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
  loose: [loose('one.wav'), loose('two.wav'), loose('three.mp3'), loose('cloud.wav', { cloud_only: true })],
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

// ---------------- U34: WAV to AIFF in Prepare, whole collection ----------------

test('U34: Prepare lists the WAV files the AIFF rule covers, with check boxes; others are not', () => {
  const P = page(VIEW_ALL());
  const rows = plain(P.run('ppAttention()'));
  const names = rows.map(r => r.name).sort();
  assert.deepStrictEqual(names, ['one.wav', 'two.wav'], 'the cloud-only WAV and the mp3 are not covered');
  assert.ok(rows.every(r => r.aiff));
  const html = P.run('ppRow(ppAttention()[0])');
  assert.ok(/class="pp-ck"/.test(html) && /WAV to AIFF/.test(html), 'a check box and the tag');
});

test('U34: with the rule off, or in a playlist, nothing is listed for AIFF', () => {
  const off = page(VIEW_ALL());
  off.run(`DATA.convert_rules.wav = 'keep'`);
  assert.deepStrictEqual(plain(off.run('ppAttention()')), []);
  assert.ok(!/pp-aiff/.test(off.run('ppStepsHtml(ppAttention(), ppFiles())')));
  const pl = page(VIEW_PL());
  assert.deepStrictEqual(plain(pl.run('ppAttention()')), []);
  assert.ok(!/pp-aiff/.test(pl.run('ppStepsHtml(ppAttention(), ppFiles())')));
});

test('U34: the step has its button, disabled until files are picked', () => {
  const P = page(VIEW_ALL());
  let html = P.run('ppStepsHtml(ppAttention(), ppFiles())');
  const btn = /<button[^>]*id="pp-aiff"[^>]*>/.exec(html);
  assert.ok(btn, 'a Convert to AIFF button');
  assert.ok(/disabled/.test(btn[0]), 'nothing picked: disabled');
  assert.ok(/Covered by your AIFF rule: 2/.test(html), 'the count of files covered');
  P.run(`PP_PICK.add(${JSON.stringify(HOME + '/Music/one.wav')})`);
  html = P.run('ppStepsHtml(ppAttention(), ppFiles())');
  assert.ok(!/disabled/.test(/<button[^>]*id="pp-aiff"[^>]*>/.exec(html)[0]), 'a file picked: enabled');
});

test('U34: the run sends exactly the picked files the rule covers, to /api/aiff with `files`', async () => {
  const P = page(VIEW_ALL());
  const one = HOME + '/Music/one.wav', mp3 = HOME + '/Music/three.mp3';
  P.answers['/api/aiff'] = b => b && b.preview ? { convert: 1, wav: 1, originals: 'keep', bytes: 10, backup_dir: HOME + '/b' } : { ...JSON.parse(JSON.stringify(VIEW_ALL())), aiff_report: { done: 1 } };
  P.run(`uiConfirm = async () => true; qTask = (l, fn) => fn(); followRun = () => () => {}; PP_PICK.add(${JSON.stringify(one)}); PP_PICK.add(${JSON.stringify(mp3)});`);
  await P.run('ppAiff()');
  await tick();
  const sent = plain(P.sent('/api/aiff').map(c => c.body));
  assert.deepStrictEqual(sent, [{ preview: true, files: [one] }, { files: [one] }], 'the mp3 is picked but not covered; the unpicked WAV is not sent');
});

test('U34: with no covered file picked no request is made', async () => {
  const P = page(VIEW_ALL());
  P.run(`PP_PICK.add(${JSON.stringify(HOME + '/Music/three.mp3')})`);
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
  const keys = ['prepare.ops.aiff', 'prepare.ops.aiffTip', 'prepare.step.aiff', 'prepare.step.aiffTodo', 'prepare.list.aiff', 'prepare.list.aiffTip', 'prepare.scope.noneAiff'];
  const P = page(VIEW_ALL());
  for (const lang of ['en', 'pl']) {
    P.run(`I18N.init('${lang}')`);
    for (const k of keys) assert.ok(P.run(`t(${JSON.stringify(k)}, { n: 1 })`) !== k, `${lang}: ${k}`);
  }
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
