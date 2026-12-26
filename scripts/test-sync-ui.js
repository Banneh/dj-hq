/* Offline checks of the sync UI (web/sync.js, its strings and its hooks in app.js), run against the
 * page's own scripts in a node vm with a small fake DOM and the sync routes answered by
 * scripts/lib/sync-mock.js (the HTTP contract, docs/arch/sync/ui.md):
 *
 *   npm run test:sync-ui
 *
 * - every lang/en file and its lang/pl twin have the same keys, the same {placeholders} and the
 *   plural forms each language needs; the sync strings use only the tags th() lets through;
 * - the notes, the Settings card, the Collection parts, the set-up / join dialog at every step, the
 *   differences dialog, Stop syncing and the music conflict copies render from every fixture in both
 *   languages: balanced html, no missing key, no "undefined", no empty quotes or brackets;
 * - api() reads the sync's {error: code, …} answers (423 sync_locked names the computer at work);
 * - the status poll, data put in place from another computer (the page reloads its view, once), and
 *   the set-up / join / differences flows against the mock.
 *
 * Nothing is read but the web folder: no server, no data folder, no music file. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SyncMock = require('./lib/sync-mock');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const HOME = '/Users/you';
const MOCK = SyncMock.create('off', { home: HOME });
const { R1, R2 } = MOCK.uids;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
/** a value from the page's realm as a plain one of this realm (deepStrictEqual compares prototypes) */
const plain = v => JSON.parse(JSON.stringify(v));
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// the page's scripts, in the order index.html loads them
const INDEX = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const SRCS = [...INDEX.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const LANG = SRCS.filter(s => s.startsWith('lang/'));
const read = rel => fs.readFileSync(path.join(WEB, rel), 'utf8');

// ---------------- a page in a vm ----------------

/** a fake element: enough for app.js at load and for sync.js's in-place painting (nothing is found) */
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
/** The view the page holds: a playlist and the sample home's two music folders, with uids. */
const VIEW = () => ({
  libraries: [{ id: 'lib1', name: 'Trance Selection', url: 'https://soundcloud.com/you/sets/trance-selection' }], active: 'lib1', ready: true,
  can_pick: false, can_reveal: true, settings: { refresh_min: 15 }, tracks: [], have: 0, missing: 0, new_count: 0, device: 'xdj-700',
  collection: { roots: [{ id: 'r1', uid: R1, path: HOME + '/Music/Trance', subfolders: true }, { id: 'r2', uid: R2, path: HOME + '/Music/Bandcamp purchases' }] },
});

/** A page: i18n, every dictionary, app.js and sync.js in one context, in `lang`. Its fetch answers the
 *  sync routes from page.mock (null: the server has no sync, 404) and a few others from `server`. */
function page(lang, { platform = 'darwin' } = {}) {
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const document = {
    documentElement: fakeEl(), body: fakeEl(), hidden: false, activeElement: null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => fakeEl(), getElementById: () => null,
  };
  const P = {
    mock: null, toasts: [], renders: 0, calls: [], view: VIEW(), prefs: {},
    server: {
      'GET /api/state': () => ({ status: 200, json: P.view }),
      'GET /api/prefs': () => ({ status: 200, json: P.prefs }),
      'POST /api/config/export-info': () => ({ status: 200, json: { libraries: [{ name: 'Trance Selection', private_link: false }] } }),
      'POST /api/pick-folder': () => ({ status: 200, json: { path: null, unsupported: true } }),
      'POST /api/old-error': () => ({ status: 500, json: { error: 'folder not found: /x/y', code: 'folder_not_found', vars: { dir: '/x/y' } } }),
    },
  };
  const ctx = {
    document, localStorage: storage, sessionStorage: storage, console, URL,
    navigator: { language: lang, languages: [lang], platform: platform === 'win32' ? 'Win32' : 'MacIntel', userAgent: 'node' },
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
    P.calls.push([method, p, body]);
    let r;
    if (P.mock && P.mock.handles(method, p, body)) r = P.mock.handle(method, p, body);
    else if (P.server[method + ' ' + p]) r = P.server[method + ' ' + p](body);
    else r = { status: 404, json: null, text: 'not found' };
    const text = r.json === null ? (r.text || '') : JSON.stringify(r.json);
    return {
      status: r.status, ok: r.status >= 200 && r.status < 300,
      headers: { get: k => (String(k).toLowerCase() === 'content-type' ? (r.json === null ? 'text/plain' : 'application/json') : null) },
      json: async () => J.parse(text), text: async () => text,
    };
  };
  for (const s of ['i18n.js', ...LANG, 'app.js', 'shortcuts.js', 'sync.js']) vm.runInContext(read(s), ctx, { filename: 'web/' + s });
  ctx.__P = P;
  vm.runInContext(`
    I18N.init(${JSON.stringify(lang)});
    toast = (msg, isErr) => { __P.toasts.push([String(msg), !!isErr]); };
    render = () => { __P.renders++; };
    APP = Object.assign(APP, { version: '3.6.0', platform: ${JSON.stringify(platform)} });
    DATA = __P.view;`, ctx);
  P.run = code => vm.runInContext(code, ctx);
  P.ctx = ctx;
  /** the status of fixture `name` taken as if polled */
  P.fixture = (name, o = {}) => {
    P.mock = SyncMock.create(name, { home: HOME, ...o });
    const st = P.mock.handle('GET', '/api/sync/status').json;
    P.mock.S.calls.length = 0;
    ctx.__st = J.parse(JSON.stringify(st));
    ctx.__av = J.parse(JSON.stringify(P.mock.S.availability));
    ctx.__au = J.parse(JSON.stringify(P.mock.S.audio));
    P.run(`Object.assign(SYNC, { st: null, none: false, sig: '', mark: undefined, quiet: 0, due: false, viewCheck: false, later: {}, avail: __av, audio: __au, wiz: null, rev: null });
           syncTake(__st);`);
    return st;
  };
  return P;
}

// ---------------- html checks ----------------

const TAG_RE = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>"'/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>/g;
const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse']);
const KEY_RE = /\b(?:sync|common|err|app|settings|config|welcome|coll)\.[a-zA-Z_]\w*(?:\.\w+)*/;
const PL_RE = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
/** the words a user sees: the text and the title, placeholder and aria-label attributes */
function seen(html) {
  const attrs = [];
  for (const m of html.matchAll(TAG_RE))
    for (const a of m[3].matchAll(/\b(title|placeholder|aria-label)\s*=\s*"([^"]*)"/g)) attrs.push(a[2]);
  // inline elements join their words; the others part them
  const text = html.replace(TAG_RE, (m, c, tg) => (/^(b|i|kbd|span|a|svg|path|circle|rect|line|polygon|polyline)$/i.test(tg) ? '' : ' '));
  const un = x => x.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return { text: un(text).replace(/\s+/g, ' ').trim(), attrs: attrs.map(un) };
}
function checkHtml(html, where, lang) {
  assert.strictEqual(typeof html, 'string', where + ': html');
  const stack = [];
  for (const m of html.matchAll(TAG_RE)) {
    const close = m[1], tg = m[2].toLowerCase(), self = m[4];
    if (self || VOID.has(tg)) continue;
    if (!close) { stack.push(tg); continue; }
    const top = stack.pop();
    assert.strictEqual(top, tg, `${where}: </${tg}> closes <${top}>`);
  }
  assert.deepStrictEqual(stack, [], `${where}: not closed: ${stack.join(', ')}`);
  assert.ok(!/<(?!\/?[a-zA-Z])/.test(html.replace(TAG_RE, '')), `${where}: a stray "<"`);
  const { text, attrs } = seen(html);
  for (const s of [text, ...attrs]) {
    assert.ok(!/\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/.test(s), `${where}: "${s.slice(0, 160)}"`);
    const k = KEY_RE.exec(s);
    assert.ok(!k, `${where}: a key shown as text: ${k && k[0]}`);
    assert.ok(!/\{[a-zA-Z_]\w*\}/.test(s), `${where}: a placeholder left: "${s.slice(0, 160)}"`);
    const ev = /\(\s*\)|“\s*”|„\s*”|\s[,;]|:\s*\.|^\s*[,.;:]/.exec(s);
    assert.ok(!ev, ev && `${where}: an empty value: "…${s.slice(Math.max(0, ev.index - 80), ev.index + 40)}…"`);
  }
  if (lang === 'en') assert.ok(!PL_RE.test(text), `${where}: Polish in English: "${text.slice(0, 160)}"`);
  if (lang === 'pl' && text.length > 80) assert.ok(PL_RE.test(text), `${where}: no Polish letters in "${text.slice(0, 160)}"`);
  return text;
}

// ---------------- the dictionaries ----------------

const FORMS = ['one', 'few', 'many', 'other'];
const isPlural = v => !!v && typeof v === 'object' && Object.keys(v).length > 0 && Object.keys(v).every(k => FORMS.includes(k));
function dictionaries() {
  const out = { en: {}, pl: {} };
  const ctx = { I18N: { add(lang, area, obj) { (out[lang][area] = out[lang][area] || []).push(obj); }, raw: h => ({ html: h }) } };
  vm.createContext(ctx);
  for (const s of LANG) vm.runInContext(read(s), ctx, { filename: s });
  const flat = (o, p, acc) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object' && !isPlural(v) && !(v && v.html !== undefined && Object.keys(v).length === 1)) flat(v, p + k + '.', acc);
      else acc[p + k] = v;
    }
    return acc;
  };
  const res = {};
  for (const lang of ['en', 'pl']) {
    res[lang] = {};
    for (const [area, objs] of Object.entries(out[lang])) res[lang][area] = objs.reduce((acc, o) => flat(o, '', acc), {});
  }
  return res;
}
const varsOf = v => new Set((typeof v === 'string' ? [v] : isPlural(v) ? Object.values(v) : v && v.html ? [v.html] : [])
  .flatMap(s => [...String(s).matchAll(/\{(\w+)\}/g)].map(m => m[1])));

test('a playlist added again after a failed read: its page says why this attempt failed', async () => {
  const P = page('en');
  P.view = { ...VIEW(), ready: false };
  const refuse = (json) => { P.server['POST /api/library'] = () => ({ status: 500, json }); };
  const add = () => P.run(`addLibrary('', 'https://soundcloud.com/you/sets/trance-selection')`);
  P.run(`freshOf('lib1').err = Object.assign(new Error('offline'), { code: 'sc_offline' });`);
  refuse({ error: 'SoundCloud did not answer', code: 'sc_unreachable', library: 'lib1' });
  await add();
  assert.strictEqual(P.run(`freshOf('lib1').err.code`), 'sc_unreachable');
  // a refusal that read no playlist says nothing about this one
  refuse({ error: 'please give a full link', code: 'url_not_full' });
  await add();
  assert.strictEqual(P.run(`freshOf('lib1').err.code`), 'sc_unreachable');
});

test('index.html loads sync.css, sync.js and both dictionaries', () => {
  assert.ok(/<link rel="stylesheet" href="sync\.css">/.test(INDEX));
  assert.ok(LANG.includes('lang/en/sync.js') && LANG.includes('lang/pl/sync.js'));
  assert.ok(SRCS.indexOf('sync.js') > SRCS.indexOf('app.js') && SRCS.indexOf('sync.js') > SRCS.indexOf('pages/config.js'));
  // every English dictionary has its Polish twin, loaded in the Polish block
  const en = LANG.filter(s => s.startsWith('lang/en/')).map(s => s.slice(8)), pl = LANG.filter(s => s.startsWith('lang/pl/')).map(s => s.slice(8));
  assert.deepStrictEqual([...pl].sort(), [...en].sort());
});

test('en and pl have the same keys, placeholders and plural forms', () => {
  const D = dictionaries();
  assert.deepStrictEqual(Object.keys(D.pl).sort(), Object.keys(D.en).sort(), 'the same areas');
  const problems = [];
  for (const area of Object.keys(D.en)) {
    const en = D.en[area], pl = D.pl[area];
    for (const k of Object.keys(en)) if (!(k in pl)) problems.push(`${area}.${k}: no Polish`);
    for (const k of Object.keys(pl)) if (!(k in en)) problems.push(`${area}.${k}: no English`);
    for (const k of Object.keys(en)) {
      if (!(k in pl)) continue;
      const a = varsOf(en[k]), b = varsOf(pl[k]);
      a.delete('n'); b.delete('n');   // a plural's {n} may be spelled out ("Jeden utwór")
      if ([...a].sort().join() !== [...b].sort().join()) problems.push(`${area}.${k}: {${[...a]}} in English, {${[...b]}} in Polish`);
      if (isPlural(en[k]) !== isPlural(pl[k])) problems.push(`${area}.${k}: plural in one language only`);
    }
  }
  assert.deepStrictEqual(problems, []);
});

test('the sync strings: plural forms, allowed tags, typography', () => {
  const D = dictionaries();
  for (const area of ['sync', 'err']) {
    for (const [k, v] of Object.entries(D.en[area])) {
      if (isPlural(v)) assert.ok(v.one && v.other, `en ${area}.${k}: one and other`);
      for (const s of isPlural(v) ? Object.values(v) : [v]) {
        assert.ok(!/<(?!\/?(?:b|i|kbd|br)\b)[a-zA-Z/]/.test(s), `en ${area}.${k}: only <b> <i> <kbd> <br>: ${s}`);
        if (area === 'sync') assert.ok(!/(^|[^\w])'|'(?!\w)|"/.test(s.replace(/\w'\w/g, '')), `en ${area}.${k}: curly quotes: ${s}`);
      }
    }
    for (const [k, v] of Object.entries(D.pl[area])) {
      if (isPlural(v) && area === 'sync') assert.ok(v.one && v.few && v.many, `pl ${area}.${k}: one, few and many`);
      for (const s of isPlural(v) ? Object.values(v) : [v]) {
        assert.ok(!/<(?!\/?(?:b|i|kbd|br)\b)[a-zA-Z/]/.test(s), `pl ${area}.${k}: only <b> <i> <kbd> <br>: ${s}`);
        if (area === 'sync') assert.ok(!/"|“(?![^”]*”)/.test(s), `pl ${area}.${k}: Polish quotes „…”: ${s}`);
      }
    }
  }
  // every error code the sync can answer has words in both languages (engine: src/sync*.ts, cloudroots.ts, store.ts)
  const codes = ['sync_invalid', 'sync_timeout', 'sync_folder_none', 'sync_folder_root', 'sync_folder_data_dir',
    'sync_folder_in_collection', 'sync_folder_has_profile', 'sync_has_profile', 'sync_write_check', 'sync_move_out_missing',
    'sync_move_out_not_downloaded', 'sync_move_out_partial', 'sync_move_out_newer', 'sync_move_out_foreign', 'sync_move_out_error',
    'sync_locked', 'store_closed',
    // the engine's (origin/feature/cloud-sync-engine: src/sync.ts fail / ERROR) and the music side's (cloud-sync-music)
    'sync_failed', 'sync_already_on', 'sync_backup_failed', 'sync_folder_error', 'sync_folder_not_found', 'sync_folder_not_ready',
    'sync_folder_offline', 'sync_folder_missing', 'sync_manifest_missing', 'sync_new_computer', 'sync_no_profile', 'sync_other_profile',
    'sync_root_taken', 'sync_update_needed', 'sync_write_failed', 'sync_waiting', 'store_blocked', 'undo_file_changed', 'conflict_gone',
    'conflict_cloud_only', 'conflict_changed', 'conflict_original_back', 'root_in_sync_folder'];
  for (const c of codes) for (const lang of ['en', 'pl']) assert.ok(D[lang].err[c], `${lang} err.${c}`);
  // what a lease says another computer does
  for (const lang of ['en', 'pl']) {
    for (const op of ['tags', 'art', 'convert', 'aiff', 'rename', 'move', 'delete', 'restore', 'undo', 'key', 'conflicts', 'other'])
      assert.ok(D[lang].sync['op.' + op], `${lang} sync.op.${op}`);
    for (const k of ['conflict_keep_original', 'conflict_keep_copy']) {
      assert.ok(/\{file\}/.test(D[lang].common['history.kind.' + k]), `${lang} common.history.kind.${k}`);
      assert.ok(D[lang].common['undoShort.' + k], `${lang} common.undoShort.${k}`);
    }
    for (const p of ['conflicted_copy', 'sync_conflict', 'owncloud', 'gdrive_conflict', 'machine_suffix', 'number_suffix', 'numbered'])
      assert.ok(D[lang].sync['audio.pattern.' + p], `${lang} sync.audio.pattern.${p}`);
  }
  // the sync folder's states a status may name
  for (const s of ['offline', 'no_folder', 'manifest_missing', 'not_downloaded', 'partial', 'other_profile', 'update_needed', 'read_only', 'error'])
    for (const lang of ['en', 'pl']) assert.ok(D[lang].sync['folder.' + s], `${lang} sync.folder.${s}`);
});

// ---------------- rendering every fixture ----------------

for (const lang of ['en', 'pl']) {
  test(`every fixture renders in ${lang}: notes, card, collection parts`, () => {
    const P = page(lang);
    for (const name of SyncMock.FIXTURES) {
      P.fixture(name);
      for (const pg of ['missing', 'collection']) {
        P.run(`PAGE = ${JSON.stringify(pg)};`);
        checkHtml(P.run('syncNotesHtml()'), `${name} notes on ${pg}`, lang);
      }
      checkHtml(P.run('syncSettingsCard()'), `${name} card`, lang);
      checkHtml(P.run('syncCollHtml()'), `${name} collection card`, lang);
      for (const r of [R1, R2]) checkHtml(P.run(`syncRootTags({ uid: '${r}' })`), `${name} root tags`, lang);
      checkHtml(P.run('syncWelcomeLink()'), `${name} welcome`, lang);
    }
  });
}

test('the card: off, on with other computers, alone, each state', () => {
  const P = page('en');
  P.fixture('off');
  let h = P.run('syncCardInner()');
  assert.ok(/syncSetup\(\)/.test(h) && /Set up sync/.test(h) && /What is synced/.test(h) && !/syncStop/.test(h));
  P.fixture('synced');
  h = checkHtml(P.run('syncCardInner()'), 'synced', 'en');
  assert.ok(/Up to date/.test(h) && /Last successful sync: 2 minutes ago/.test(h) && /This computer: MacBook Air/.test(h), h);
  assert.ok(/Also used on/.test(h) && /Studio PC/.test(h) && /Windows · 3 minutes ago/.test(h) && /Laptop/.test(h) && /macOS · 2 days ago/.test(h), h);
  assert.ok(/DJ HQ 3\.5\.2/.test(h) && !/DJ HQ 3\.6\.0/.test(h), 'only an older or newer app version is shown');
  assert.ok(/Private playlist links are shared/.test(h) && /Sync now/.test(h) && /Stop syncing…/.test(h) && /Show in folder/.test(h));
  assert.ok(/~\/Library\/CloudStorage\/GoogleDrive-you@example\.com\/My Drive\/DJ HQ Sync/.test(h) && /Google Drive/.test(h));
  P.run('DATA.can_reveal = false;');
  assert.ok(!/Show in folder/.test(P.run('syncCardInner()')), 'headless: no reveal');
  P.run('DATA.can_reveal = true;');
  P.fixture('alone');
  assert.ok(/No other computer syncs through this folder yet/.test(P.run('syncCardInner()')));
  P.fixture('syncing');
  h = P.run('syncCardInner()');
  assert.ok(/Syncing…/.test(h) && /disabled/.test(h) && /sync-blue/.test(h));
  P.fixture('conflicts');
  assert.ok(/Review 5 differences/.test(P.run('syncCardInner()')) && /sync-amber/.test(P.run('syncCardInner()')));
  P.fixture('error');
  h = seen(P.run('syncCardInner()')).text;
  // a failed attempt with retries going: no "stopped", the cause, the retry, and Retry now
  assert.ok(/Last attempt failed · the sync folder didn’t answer in time; the cloud drive may be busy or offline\. DJ HQ will retry automatically\./.test(h), h);
  assert.ok(!/Stopped/.test(h) && /Retry now/.test(h), h);
  P.fixture('paused');
  assert.ok(/Paused/.test(P.run('syncCardInner()')) && /newer DJ HQ/.test(P.run('syncCardInner()')));
  P.fixture('dormant');
  assert.ok(/2 synced music folders aren’t on this computer yet/.test(P.run('syncCardInner()')));
  // a state of a newer server: "On", no crash
  P.run(`syncTake(Object.assign({}, SYNC.st, { state: 'something_new' }));`);
  assert.ok(/>On</.test(P.run('syncCardInner()')));
});

test('the card in Polish: plurals and relative times', () => {
  const P = page('pl');
  P.fixture('synced');
  const h = seen(P.run('syncCardInner()')).text;
  assert.ok(/Ostatnia udana synchronizacja: 2 minuty temu/.test(h) && /Windows · 3 minuty temu/.test(h) && /macOS · (2 dni temu|przedwczoraj)/.test(h), h);
  P.fixture('conflicts');
  assert.ok(/Przejrzyj 5 różnic/.test(P.run('syncCardInner()')));
  P.fixture('dormant');
  assert.ok(/2 synchronizowane foldery z muzyką nie są jeszcze ustawione/.test(P.run('syncCardInner()')));
});

test('the new computer question names both computers, in the note and the card, and only while sync is on', () => {
  for (const [lang, same, plainText] of [
    ['en', /also named <b>MacBook Air<\/b>/, /looks copied from a computer that already syncs/],
    ['pl', /też nazywa się <b>MacBook Air<\/b>/, /skopiowane z komputera, który już synchronizuje/],
  ]) {
    const P = page(lang);
    P.run(`PAGE = 'missing';`);
    P.fixture('new-computer');
    // the note, and the card's own text (the card says this computer's name again further down)
    const both = () => [P.run('syncNotesInner()'), /<p>(.*?)<\/p>/.exec(P.run('syncCardInner()'))[1]];
    for (const h of both()) assert.ok(h.includes('<b>Old MacBook</b>') && h.includes('<b>MacBook Air</b>'), h);
    P.run(`syncTake(Object.assign({}, SYNC.st, { new_computer_names: { was: 'macbook air', now: 'MacBook Air' } }));`);
    for (const h of both()) assert.ok(same.test(h) && !h.includes('macbook air'), h);
    P.run(`syncTake(Object.assign({}, SYNC.st, { new_computer_names: undefined }));`);
    for (const h of both()) assert.ok(plainText.test(h) && !h.includes('MacBook Air'), h);
    // sync off: never asked, whatever the status says
    P.run('syncTake(Object.assign({}, SYNC.st, { enabled: false }));');
    assert.strictEqual(P.run('SYNC.st.new_computer'), true);
    assert.ok(!/syncNewComputer/.test(P.run('syncNotesInner()')));
  }
});

test('a long computer name wraps inside the question, clear of the note’s buttons and the card’s edge', () => {
  // the page here has no layout: the rule that breaks a long word, and the question drawn where it applies
  const wraps = [...read('sync.css').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(m => /overflow-wrap:\s*anywhere/.test(m[2])).flatMap(m => m[1].split(',').map(s => s.trim()));
  for (const sel of ['.sync-notes .note .txt', '.sync-card .st-body > p']) assert.ok(wraps.includes(sel), sel + ' does not wrap a long name');
  const P = page('en');
  P.run(`PAGE = 'missing';`);
  P.fixture('new-computer');
  assert.ok(/^<div class="sync-notes"[^>]*><div class="note [^"]*">.*?<div class="txt"><b>Is this a different computer/s.test(P.run('syncNotesHtml()')));
  assert.ok(/class="card st-card sync-card"[^>]*><div class="st-body">.*?<\/div><p><b>Is this a different computer/s.test(P.run('syncSettingsCard()')));
});

test('the notes: new computer, differences (Later), private links, another computer at work, states', () => {
  const P = page('en');
  P.run(`PAGE = 'missing';`);
  P.fixture('new-computer');
  let h = P.run('syncNotesInner()');
  assert.ok(/Is this a different computer\?/.test(h) && /syncNewComputer\(true\)/.test(h) && /syncNewComputer\(false\)/.test(h));
  assert.ok(!/attempt failed/.test(h), 'the engine says error sync_new_computer: the question shows, no failure');
  const card = P.run('syncCardInner()');
  assert.ok(/Waiting for you/.test(card) && /syncNewComputer\(true\)/.test(card) && !/syncNow\(this\)/.test(card) && /sync-amber/.test(card), card);
  P.fixture('conflicts');
  h = P.run('syncNotesInner()');
  assert.ok(/5 changes differ<\/b> between this computer and another one/.test(h) === false, 'two other computers: no single name');
  assert.ok(/5 changes differ<\/b> between this computer and your other ones/.test(h), h);
  P.run('syncLater();');
  assert.ok(!/changes differ/.test(P.run('syncNotesInner()')), 'Later puts it off');
  P.run('syncTake(Object.assign({}, SYNC.st, { conflicts: 6 }));');
  assert.ok(/6 changes differ/.test(P.run('syncNotesInner()')), 'back when their number changes');
  // one other computer: the note names it
  P.run(`syncTake(Object.assign({}, SYNC.st, { machines: SYNC.st.machines.slice(0, 2) }));`);
  assert.ok(/between this computer and Studio PC/.test(P.run('syncNotesInner()')));
  P.fixture('private-unset');
  assert.ok(/syncPrivate\(true\)/.test(P.run('syncNotesInner()')));
  P.run(`syncTake(Object.assign({}, SYNC.st, { scope: { settings: true, playlists: false, files: true } }));`);
  assert.ok(!/syncPrivate/.test(P.run('syncNotesInner()')), 'no playlists synced: no question');
  P.fixture('private-unset');
  P.run(`syncTake(Object.assign({}, SYNC.st, { private_links_count: 0 }));`);
  assert.ok(!/syncPrivate/.test(P.run('syncNotesInner()')) && !/syncPrivateAsk/.test(P.run('syncCardInner()')), 'no private links here: nothing to ask');
  P.fixture('locked');
  h = seen(P.run('syncNotesInner()')).text;
  assert.ok(/In “Trance”, Studio PC is writing tags\./.test(h), h);
  checkHtml(P.run(`syncRootTags({ uid: '${R1}' })`), 'lock tag', 'en');
  assert.ok(/Busy: Studio PC/.test(P.run(`syncRootTagsInner('${R1}')`)) && !P.run(`syncRootTagsInner('${R2}')`));
  for (const [fx, re] of [['paused', /Sync is paused/], ['read-only', /Sync only reads here/], ['error', /Last sync attempt failed:<\/b> the sync folder didn’t answer in time/], ['waiting', /^$/]]) {
    P.fixture(fx);
    assert.ok(re.test(P.run('syncNotesInner()')), fx + ': ' + P.run('syncNotesInner()'));
  }
  // the tour's sample data: nothing
  P.fixture('conflicts');
  P.run('var TOUR = { step: 1 };');
  assert.strictEqual(P.run('syncNotesInner()'), '');
  P.run('TOUR = null;');
});

test('the Collection parts: folders not here, files only in the cloud, conflict copies', () => {
  const P = page('en');
  P.fixture('dormant');
  let h = P.run('syncCollInner()');
  assert.ok((h.match(/Not on this computer: choose folder/g) || []).length === 2 && /syncMapRoot\(0\)/.test(h) && /syncMapRoot\(1\)/.test(h));
  assert.ok(/Studio PC: D:\\Music\\Techno/.test(seen(h).text) && /Studio PC: G:\\My Drive\\Vinyl rips \(Google Drive\)/.test(seen(h).text), seen(h).text);
  assert.ok(/37 file records wait for their files on this computer/.test(h) && /3 conflict copies of music files/.test(h));
  assert.ok(/12 only in the cloud/.test(P.run(`syncRootTagsInner('${R1}')`)));
  P.run(`PAGE = 'collection';`);
  h = P.run('syncNotesInner()');
  assert.ok(/12 files are only in the cloud/.test(h) && /2 synced music folders aren’t on this computer/.test(h) && /made 3 conflict copies/.test(h), h);
  P.run(`PAGE = 'missing';`);
  assert.ok(!/only in the cloud/.test(P.run('syncNotesInner()')), 'only on the Collection page');
  // a view without root uids (an older server): the cloud-only count goes under the folders
  P.run(`DATA = Object.assign({}, DATA, { collection: { roots: DATA.collection.roots.map(r => ({ id: r.id, path: r.path })) } });`);
  assert.ok(/12 files of your collection are only in the cloud/.test(P.run('syncCollInner()')));
  P.run('DATA = __P.view;');
});

test('the keep-offline help: every drive on every system', () => {
  for (const lang of ['en', 'pl']) for (const platform of ['darwin', 'win32']) {
    const P = page(lang, { platform });
    for (const prov of ['gdrive', 'gdrive-shared', 'dropbox', 'icloud', 'onedrive', 'box', 'nextcloud', '']) {
      const h = checkHtml(P.run(`syncKeepSteps(${JSON.stringify(prov)})`), `keep ${prov} ${platform}`, lang);
      assert.ok(h.length > 30);
    }
    const mac = P.run(`syncKeepSteps('icloud')`);
    if (platform === 'darwin') assert.ok(lang === 'en' ? /Keep Downloaded/.test(mac) : /Zachowaj pobrane/.test(mac));
    if (platform === 'win32') assert.ok(/File Explorer|Eksploratorze/.test(P.run(`syncKeepSteps('onedrive')`)));
  }
});

test('Stop syncing: three choices; everything names the other computers', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    let h = checkHtml(P.run(`syncStopBody(['Studio PC', 'Laptop'])`), 'stop 2', lang);
    assert.ok(lang === 'en' ? /stops sync on “Studio PC” and “Laptop”/.test(h) : /na komputerach „Studio PC” i „Laptop”/.test(h), h);
    h = checkHtml(P.run(`syncStopBody(['Studio PC'])`), 'stop 1', lang);
    assert.ok(lang === 'en' ? /on “Studio PC”\. Its data/.test(h) : /na komputerze „Studio PC”\. Jego dane/.test(h), h);
    checkHtml(P.run('syncStopBody([])'), 'stop alone', lang);
    assert.ok(/value="none" checked/.test(P.run('syncStopBody([])')), 'Keep the sync folder is the default');
  }
});

test('the differences dialog: loading, side by side, picks, nothing chosen for you', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('conflicts');
    checkHtml(P.run(`syncRevHtml({ items: null, picks: {} })`), 'review loading', lang);
    checkHtml(P.run(`syncRevHtml({ items: [], picks: {} })`), 'review none', lang);
    checkHtml(P.run(`syncRevHtml({ items: [], picks: {}, err: esc(t('sync.cf.loadFailed') + ' boom') })`), 'review error', lang);
    assert.ok(/syncRevRetry\(\)/.test(P.run(`syncRevHtml({ items: [], picks: {}, err: 'x' })`)), 'a failed load offers Try again');
    ctxItems(P);
    let h = P.run(`syncRevHtml({ items: __items, picks: {} })`);
    checkHtml(h, 'review', lang);
    assert.strictEqual((h.match(/type="radio"/g) || []).length, 10, 'two sides per difference');
    assert.ok(!/checked/.test(P.run(`syncRevHtml({ items: __items, picks: {} })`)), 'nothing preselected');
    assert.ok(/syncRevApply\(\)" disabled/.test(P.run(`syncRevHtml({ items: __items, picks: {} })`)), 'Apply waits for a choice');
    h = P.run(`syncRevHtml({ items: __items, picks: { c1: 'remote', c3: 'local' } })`);
    checkHtml(h, 'review picked', lang);
    assert.ok((h.match(/checked/g) || []).length === 2 && !/syncRevApply\(\)" disabled/.test(h));
    if (lang === 'en') {
      const tx = seen(h).text;
      assert.ok(/Selected 2 of 5\./.test(tx) && /Apply selected/.test(tx) && /Choose for all…/.test(tx), tx);
      // the choice for all of them stands in the foot, after the count, and is not part of the list
      assert.ok(!h.includes('<details class="sync-cf-bulk"'));
      const foot = h.slice(h.indexOf('class="dlg-foot"'));
      assert.ok(foot.indexOf('sync-count') < foot.indexOf('data-k="bulk"') && foot.indexOf('data-k="bulk"') < foot.indexOf('data-close'), foot);
      assert.ok(/data-k="bulk" aria-haspopup="menu" onclick="syncRevBulk\(this\)" >/.test(foot), foot);
      assert.ok(/Settings/.test(tx) && /Tracks/.test(tx) && /Files/.test(tx), 'grouped by document');
      assert.ok(/Kessler & Monroe - Half Light \(2\)\.wav \(matched by hand\)/.test(tx) && /B 1:04\.5/.test(tx) && /B 1:05\.0/.test(tx) && /Memory 1:36\.2 break/.test(tx), tx);
      // the engine's kinds (track_pin, file_cues, track_edit) tagged in words
      assert.ok(/Matched file/.test(tx) && /Cue points/.test(tx) && /Name/.test(tx) && !/track_|file_/.test(tx.replace(/\S+\.wav/g, '')), tx);
      // settings in the Settings page's words (label_key), never the engine's internal names
      assert.ok(/Appearance/.test(tx) && /Dark/.test(tx) && /Light/.test(tx) && /Key format in tags/.test(tx) && /Camelot \(8A\)/.test(tx) && /Open Key \(1m\)/.test(tx), tx);
      assert.ok(!/>key_format</.test(h) && !/>theme</.test(h), 'no internal name as a label');
    } else {
      const tx = seen(h).text;
      assert.ok(/Wybrano 2 z 5\./.test(tx) && /Zastosuj wybrane/.test(tx) && /Punkty cue/.test(tx));
      assert.ok(/Wygląd/.test(tx) && /Format klucza w tagach/.test(tx) && !/key_format/.test(tx), tx);
    }
  }
});
test('the differences: a shortcut as its keys (none: the default key), a setting deleted is the default, pad colours, unknown names as they are', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang, { platform: 'win32' });
    const item = (o) => P.run(`syncCfItemHtml({ picks: {} }, ${JSON.stringify(Object.assign({ id: 'x', doc: 'shared/settings', kind: 'shortcut' }, o))}, 0)`);
    let h = item({ key: '["prefs","keys","cue.loop"]', label: 'keys.cue.loop', label_key: 'shortcut.cue.loop',
                   local: { value: 'Mod+Shift+KeyL', machine_name: 'Here' }, remote: { value: null, absent: true, machine_name: 'Studio PC' } });
    checkHtml(h, 'shortcut difference', lang);
    let tx = seen(h).text;
    assert.ok(/<kbd>Ctrl<\/kbd>/.test(h) && /<kbd>Shift<\/kbd>/.test(h), 'Mod is Ctrl on Windows: ' + h);
    assert.ok(new RegExp(P.run(`t('sync.cf.defaultKey')`).replace(/[()]/g, '\\$&')).test(tx), 'the other side: the default key');
    assert.ok(!/keys\.cue\.loop/.test(tx) && tx.includes(P.run(`kbLabel('cue.loop')`)), tx);
    h = item({ key: '["settings","cue_colors"]', kind: 'setting', label: 'cue_colors', label_key: 'setting.cue_colors',
               local: { value: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff', '#000000'] },
               remote: { value: ['#ff0000', 'red;background:url(x)', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff', '#000000'] } });
    checkHtml(h, 'colours difference', lang);
    assert.strictEqual((h.match(/style="background:#/g) || []).length, 8, 'only the side that is all colours gets swatches');
    assert.ok(!/url\(x\)"/.test(h), 'nothing from the folder in a style');
    h = item({ key: '["settings","refresh_min"]', kind: 'setting', label: 'refresh_min', label_key: 'setting.refresh_min',
               local: { value: 15 }, remote: { value: null, absent: true } });
    tx = seen(h).text;
    assert.ok(tx.includes(P.run(`t('sync.label.setting.refresh_min')`)) && tx.includes(P.run(`t('sync.cf.defaultValue')`)), tx);
    h = item({ key: '["settings","a_newer_one"]', kind: 'setting', label: 'a_newer_one', label_key: 'setting.a_newer_one', local: { value: 3 }, remote: { value: 4 } });
    assert.ok(/a_newer_one/.test(seen(h).text), 'a setting this page has no words for: the engine\'s label');
    // cue points and a grid: what they are, so the two sides can be told apart (not "1 entry" twice)
    const cues = (v) => ({ key: '["f","@r/Kick.wav","cues"]', doc: 'shared/files', kind: 'file_cues', label: 'Kick.wav', label_key: null, local: { value: v[0] }, remote: { value: v[1] } });
    h = item(cues([[{ kind: 'hot', slot: 1, ms: 2000 }],
                   [{ kind: 'memory', ms: 64500, out: 66500 }, { kind: 'hot', slot: 1, ms: 3000, comment: 'drop <b>' }, { kind: 'memory', ms: 500 }]]));
    checkHtml(h, 'cues difference', lang);
    tx = seen(h).text;
    assert.ok(/B 0:02\.0/.test(tx) && /B 0:03\.0 drop <b>/.test(tx), tx);
    assert.ok(tx.includes(P.run(`t('sync.cf.cueMem')`) + ' 0:00.5') && tx.includes(P.run(`t('sync.cf.cueLoop')`) + ' 1:04.5–1:06.5'), tx);
    assert.ok(tx.indexOf('B 0:03.0') < tx.indexOf('0:00.5'), 'the hot cues first: ' + tx);
    assert.ok(!/&lt;b&gt;<\/span>/.test(h) || !/<b>drop/.test(h), 'a description is text');
    h = item(cues([Array.from({ length: 7 }, (_, i) => ({ kind: 'memory', ms: i * 1000 })), []]));
    tx = seen(h).text;
    assert.ok(tx.includes(P.run(`t('sync.cf.more', { n: 2 })`)) && tx.includes(P.run(`t('sync.cf.empty')`)), tx);
    h = item({ key: '["f","@r/Kick.wav","grid"]', doc: 'shared/files', kind: 'file_grid', label: 'Kick.wav', label_key: null,
               local: { value: { bpm: 128, ms: 120 } }, remote: { value: { bpm: 127.5, ms: 0 } } });
    tx = seen(h).text;
    assert.ok(tx.includes(P.run(`t('sync.cf.grid', { bpm: I18N.num(128), at: '0:00.1' })`)) && tx.includes(P.run(`t('sync.cf.grid', { bpm: I18N.num(127.5), at: '0:00.0' })`)), tx);
  }
});
/** the mock's differences, in the page's realm */
function ctxItems(P) { P.ctx.__items = P.run('JSON').parse(JSON.stringify(P.mock.S.conflicts)); }

test('the music conflict copies: three choices each (two without the original), none preselected, why and when', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('dormant');
    const h = P.run('syncAudioBody(SYNC.audio, {})');
    const tx = checkHtml(h, 'audio', lang);
    assert.strictEqual((h.match(/data-act=/g) || []).length, 3 + 3 + 2, 'the third copy has no original');
    assert.ok(!/data-i="2" data-act="keep_original"/.test(h), 'no original to keep');
    assert.ok(!/aria-checked="true"/.test(h));
    assert.ok(/aria-checked="true"/.test(P.run(`syncAudioBody(SYNC.audio, { [SYNC.audio[0].path]: 'keep_both' })`)));
    if (lang === 'en') {
      assert.ok(/named as a conflicted copy · probably from Studio PC/.test(tx) && /a computer’s name added to its name · probably from Laptop/.test(tx), tx);
      assert.ok(/a number added to its name/.test(tx) && /\(not there any more\)/.test(tx) && /Give it the original’s name/.test(tx) && /Leave it as it is/.test(tx), tx);
      assert.ok(/59 MB · \S.*2026/.test(tx) && /46 MB · /.test(tx) && /Tidewater\.wav \(not there any more\) Copy/.test(tx), tx);
    } else assert.ok(/nazwana jak kopia konfliktowa · pewnie z komputera Studio PC/.test(tx) && /\(już go nie ma\)/.test(tx) && /Nadaj jej nazwę oryginału/.test(tx), tx);
  }
});

test('the music conflict copies: applied, the copies left, a gone one named once, Undo in the toast', async () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('dormant');
    P.run(`toast = (msg, isErr, ms, act) => { __P.toasts.push([String(msg), !!isErr, act ? act.label : '']); __P.act = act; };`);
    // keep the original of the first copy, keep both of a copy that is gone meanwhile (the dialog's buttons give such a list)
    P.ctx.__first = P.mock.S.audio[0].path;
    await P.run(`syncAudioApply([{ path: __first, action: 'keep_original' }, { path: '/Users/you/Music/Trance/Gone (1).wav', action: 'keep_both' }])`);
    const sent = P.calls.filter(([m, p]) => m === 'POST' && p === '/api/sync/audio-conflicts/resolve');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(P.run('SYNC.audio.length'), 2, 'the copies left');
    const [msg, err, act] = P.toasts.pop();
    assert.ok(err && act === (lang === 'en' ? 'Undo' : 'Cofnij'), msg);
    // Undo in the toast: the history's refs, then the copies listed again
    let undone = null;
    P.server['POST /api/undo'] = b => { undone = b; return { status: 200, json: Object.assign({}, P.view, { undo_report: { done: 1, errors: [], error_items: [] } }) }; };
    const lists = () => P.calls.filter(([m, p]) => m === 'GET' && p === '/api/sync/audio-conflicts').length;
    const before = lists();
    await P.act.onclick();
    assert.ok(undone && Array.isArray(undone.refs) && undone.refs.length, 'the history refs sent: ' + JSON.stringify(undone));
    assert.strictEqual(lists(), before + 1, 'the copies read again after Undo');
    assert.strictEqual((msg.match(/Gone \(1\)\.wav/g) || []).length, 1, 'the file named once: ' + msg);
    assert.ok(lang === 'en' ? /^1 copy dealt with\. 1 copy couldn’t be dealt with: Gone \(1\)\.wav is no longer a conflict copy in the collection$/.test(msg)
                            : /^Gotowe: 1 kopia\. Nie udało się obsłużyć 1 kopii: Gone \(1\)\.wav: to już nie jest kopia konfliktowa w kolekcji$/.test(msg), msg);
  }
});

test('Undo: a file changed since (maybe on another computer) is undone only after a yes', async () => {
  for (const lang of ['en', 'pl']) for (const yes of [true, false]) {
    const P = page(lang);
    const bodies = [];
    P.server['POST /api/undo'] = b => {
      bodies.push(b);
      const rep = b.confirm_changed ? { done: 1, errors: [], error_items: [] }
        : { done: 0, errors: [], error_items: [], changed: [{ key: 'f:/m/Ida Lennox - Second Sun.wav', at: 5, name: 'Ida Lennox - Second Sun.wav' }] };
      return { status: 200, json: Object.assign({}, P.view, { undo_report: rep }) };
    };
    P.run(`uiConfirm = o => { __P.asked = o; return Promise.resolve(${yes}); };`);
    await P.run(`undoRefs([{ key: 'f:/m/Ida Lennox - Second Sun.wav', at: 5 }])`);
    assert.ok(P.asked, 'asked first');
    const body = checkHtml(P.asked.body, 'undo changed', lang);
    assert.ok(/Ida Lennox - Second Sun\.wav/.test(body) && (lang === 'en' ? /maybe on another computer/.test(body) : /może na innym komputerze/.test(body)), body);
    assert.strictEqual(P.asked.safe, true, 'Cancel is the default');
    assert.strictEqual(bodies.length, yes ? 2 : 1);
    assert.ok(!bodies[0].confirm_changed);
    if (yes) {
      assert.deepStrictEqual(JSON.parse(JSON.stringify(bodies[1])), { refs: [{ key: 'f:/m/Ida Lennox - Second Sun.wav', at: 5 }], confirm_changed: true });
      assert.deepStrictEqual(plain(P.toasts.pop()), [lang === 'en' ? 'Undone' : 'Cofnięto', false]);
    } else assert.strictEqual(P.toasts.length, 0, 'nothing undone, nothing said');
  }
});

test('a cover tile asks for a picture only of a file that has one', () => {
  const P = withPages(page('en'));
  const bare = P.run("artTile('/m/a b.wav', false)"), shown = P.run("artTile('/m/a b.wav', true)");
  assert.ok(bare.includes('art art-tile none') && !bare.includes('<img'), bare);
  assert.ok(shown.includes('src="/api/cover?path=%2Fm%2Fa%20b.wav"') && shown.includes('loading="lazy"') && !shown.includes(' none"'), shown);
});

/** a page with the page scripts the cloud-only labels and reports live in */
function withPages(P) {
  for (const f of ['listkit.js', 'pages/filekit.js', 'pages/playlist.js', 'pages/extras.js', 'pages/prepare.js', 'pages/keys.js', 'pages/settings.js']) P.run(read(f));
  return P;
}

test('Originals after conversion: Settings says it is for this computer only while sync is on', () => {
  for (const lang of ['en', 'pl']) {
    const P = withPages(page(lang));
    P.run(read('pages/inbox.js'));
    const body = (sync) => { P.run(`DATA = Object.assign({}, __P.view, { sync: ${JSON.stringify(sync)}, settings: { originals: 'keep' }, devices: [] })`); return P.run(`PAGES.settings.body()`); };
    const line = lang === 'en' ? 'Only for this computer.' : 'Tylko na tym komputerze.';
    assert.ok(body({ enabled: true, state: 'synced', conflicts: 0 }).includes(line));
    assert.ok(!body(null).includes('st-orig-local'), 'nothing to say with sync off');
  }
});

test('files only in the cloud: a label on rows, reports and previews say what was left out, a stopped run says why', async () => {
  for (const lang of ['en', 'pl']) {
    const P = withPages(page(lang));
    // the labels: a cloud-only file, one not read yet (tagged / incompat null: no other label)
    let items = P.run(`fileIssues({ cloud_only: true, unprobed: true, tagged: null, incompat: null }, { convert: true })`);
    assert.deepStrictEqual(plain(items.map(i => i.kind)), ['cloud']);
    assert.strictEqual(items[0].label, lang === 'en' ? 'Only in the cloud' : 'Tylko w chmurze');
    assert.ok(lang === 'en' ? /hasn’t read it yet/.test(items[0].tip) : /jeszcze nie odczytał/.test(items[0].tip));
    items = P.run(`fileIssues({ cloud_only: true, tagged: false, incompat: 'FLAC' }, { convert: true })`);
    assert.deepStrictEqual(plain(items.map(i => i.kind)), ['cloud', 'convert', 'tags']);
    checkHtml(P.run(`issueLine(fileIssues({ cloud_only: true, tagged: false }), 'compact')`), 'cloud row', lang);
    checkHtml(P.run(`fileIssueTags({ cloud_only: true, unprobed: true }).join('')`), 'cloud prepare row', lang);
    checkHtml(P.run(`kRow({ path: '/m/a.wav', base: 'a', disp: 'a.wav', key: '8A', cam: '8A', cloud_only: true, rb: null })`), 'cloud key row', lang);
    assert.ok(/kp-cloud/.test(P.run(`kRow({ path: '/m/a.wav', base: 'a', disp: 'a.wav', key: null, cloud_only: true, rb: null })`)));
    // a report: done, the cloud-only files left out, a stop by another computer (its words, its op)
    const [msg, err] = P.run(`fileReport({ done: 3, errors: [], error_items: [], cloud_only: 2,
      stopped: { code: 'sync_locked', text: 'Studio PC is working on this music folder (tags)', vars: { machine_name: 'Studio PC', op: 'tags', since: 1 } } }, 'tags.tagFailed', 'tags.tagDone')`);
    assert.ok(err, 'a stop is shown as a problem');
    assert.ok(lang === 'en'
      ? /^Tagged 3 files\b.*\. 2 files are only in the cloud and were left out\. It stopped early: Studio PC is changing files in this music folder right now \(writing tags\); try again when it is done\.$/.test(msg)
      : /2 pliki są tylko w chmurze i zostały pominięte\. Przerwano przed końcem: Studio PC zmienia teraz pliki w tym folderze z muzyką \(zapisywanie tagów\); spróbuj ponownie, gdy skończy\.$/.test(msg), msg);
    assert.deepStrictEqual(plain(P.run(`fileReport({ done: 2 }, 'tags.tagFailed', 'tags.tagDone')`)), [P.run(`tn('tags.tagDone', 2)`), false], 'nothing added without them');
    // Prepare: this playlist's files only in the cloud
    P.run(`DATA = Object.assign({}, __P.view, { cloud_only: 4, untagged: 0, incompatible: 0, local_count: 9, backups: 0, art: { add: 0 }, renames: 0, name_checks: 0, devices: [] });`);
    // the bar over the list says it short; the whole sentence is the line's tooltip
    const prepHtml = P.run(`PAGES.prepare.body()`);
    const prep = checkHtml(prepHtml, 'prepare', lang);
    assert.ok(lang === 'en' ? /Online-only files: 4\./.test(prep) : /Pliki dostępne tylko w chmurze: 4\./.test(prep), prep);
    assert.ok(lang === 'en' ? /title="4 files of this playlist are only in the cloud\./.test(prepHtml) : /title="4 pliki tej playlisty są tylko w chmurze\./.test(prepHtml), prepHtml);
    P.run(`DATA = Object.assign({}, DATA, { cloud_only: 0 });`);
    assert.ok(!/only in the cloud|tylko w chmurze/.test(P.run(`PAGES.prepare.body()`)));
    P.run('DATA = __P.view;');
    // Write tags in one file only in the cloud: said so, nothing rescanned
    P.server['POST /api/tag'] = () => ({ status: 200, json: { writes: 0, cloud_only: 1, replaces: [] } });
    await P.run(`tagOne('a.wav')`);
    assert.deepStrictEqual(plain(P.toasts.pop()), [P.run(`tn('common.cloud.none', 1)`), true]);
    assert.ok(!P.calls.some(c => c[1] === '/api/rescan'));
  }
});

test('Track analysis: a file with no key in its tag shows rekordbox’s; "No key" is for files neither has one for', () => {
  const rbKey = (key, cam, bpm = 128) => ({ key, cam, bpm });
  // [what, the file's fields, the key shown (null: "No key"), whether it is rekordbox's]
  const cases = [
    ['tag only', { key: '5B', cam: '5B', rb: null }, '5B', false],
    ['rekordbox only', { key: null, cam: null, rb: rbKey('Am', '8A') }, '8A', true],
    ['rekordbox only, not a key', { key: null, cam: null, rb: rbKey('<x>', null, 0) }, '&lt;x&gt;', true],
    ['both alike', { key: '2B', cam: '2B', rb: rbKey('2B', '2B') }, '2B', false],
    ['both different', { key: '11A', cam: '11A', rb: rbKey('12A', '12A'), differ: true }, '11A', false],
    ['neither', { key: null, cam: null, rb: null }, null, false],
    ['a rekordbox row with no key', { key: null, cam: null, rb: rbKey(null, null) }, null, false],
    ['rekordbox only, only in the cloud', { key: null, cam: null, rb: rbKey('Am', '8A'), cloud_only: true }, '8A', true],
  ];
  for (const lang of ['en', 'pl']) {
    const P = withPages(page(lang));
    const none = P.run(`esc(t('keys.cmp.none'))`);
    for (const [what, fields, key, fromRb] of cases) {
      const f = JSON.stringify({ path: '/m/a.wav', base: 'a.wav', disp: 'a.wav', ...fields });
      for (const [where, html] of [['row', P.run(`kRow(${f})`)], ['chip', P.run(`kpKeyChip(${f})`)]]) {
        const at = `${what}, ${where} (${lang})`;
        checkHtml(html, at, lang);
        assert.strictEqual(html.includes('kp-rbkey'), fromRb, `${at}: marked as rekordbox's: ${html}`);
        const keyed = html.replace(/<span class="art art-tile[\s\S]*?<\/span>/, '');   // the row's cover has a `none` of its own
        assert.strictEqual(keyed.includes(' none"'), key === null, `${at}: shown as no key: ${html}`);
        const shown = key === null ? none : key;
        assert.ok([`>${shown}</span>`, `>${shown}<i class="kp-dot">`].some(x => html.includes(x)), `${at}: not ${shown}: ${html}`);
        assert.ok(!html.includes('<x>'), `${at}: not escaped: ${html}`);
        if (fromRb) {
          const title = (/kp-rbkey" title="([^"]*)"/.exec(html) || [])[1] || '';
          for (const want of [P.run(`esc(t('keys.list.rbKey', { key: kShown(${f}).key }))`), P.run(`esc(t('keys.noTagTip'))`)])
            assert.ok(title.includes(want), `${at}: the title "${title}" lacks "${want}"`);
        }
      }
      const passes = id => P.run(`KEYS = { rb: { on: true }, files: [] }; K_SHOW.set(['${id}']); K_SHOW.apply([${f}]).length === 1`);
      assert.strictEqual(passes('nokey'), key === null, `${what}: in the filter "No key" (${lang})`);
      assert.strictEqual(passes('rb'), !!(fields.rb && fields.rb.key), `${what}: in the filter "Analysed" (${lang})`);
      P.run('KEYS = null; K_SHOW.set([])');
    }
  }
});

test('back on Track analysis the list and the editor stand where they were; opened any other way it starts anew', () => {
  const P = withPages(page('en'));
  P.run(`
    var EL = {}, SHOWN = [];
    document.querySelector = s => EL[s] || null;
    EL['#page-body'] = { scrollTop: 0 };
    PAGES.settings = { title: () => 'Settings' }; PAGES.missing = { title: () => 'Missing' };
    loadKeys = quiet => { SHOWN.push(!!quiet); }; kpLoop = kRbWatch = kpDroneOff = kpChordUp = () => {};
    kpRowInView = () => { if (EL['#kp-list']) EL['#kp-list'].scrollTop = 900; };
    cancelAnimationFrame = () => {};
    // a redraw as render() makes it: Track analysis gets a new list and editor, any other page has none
    render = () => {
      const keys = PAGE === 'keys';
      if (keys) kKeepNow();
      EL['#kp-list'] = keys && KEYS ? { scrollTop: 0 } : null;
      EL['#kp-mount'] = keys && KEYS ? { scrollTop: 0 } : null;
      if (keys && KEYS) kKeepApply();
    };
    var place = () => [EL['#kp-list'].scrollTop, EL['#kp-mount'].scrollTop, EL['#page-body'].scrollTop].join();
    KEYS = { files: [] };`);
  for (const sel of ['', '/m/a.wav']) {
    P.run(`KSEL = ${JSON.stringify(sel)}; PREV = null; PAGE = 'missing'; go('keys');
      EL['#kp-list'].scrollTop = 500; EL['#kp-mount'].scrollTop = 120; EL['#page-body'].scrollTop = 60; go('settings');`);
    P.run(`EL['#page-body'].scrollTop = 333; go('keys')`);
    assert.strictEqual(P.run('place()'), '500,120,60', 'back from Settings, selected: ' + sel);
    P.run('render()');   // the quiet reload
    assert.strictEqual(P.run('place()'), '500,120,60', 'the quiet reload keeps the place, selected: ' + sel);
    // the list is still to be read: the place waits for its rows
    P.run(`go('settings'); var kept = KEYS; KEYS = null; go('keys'); EL['#page-body'].scrollTop = 0; KEYS = kept; render();`);
    assert.strictEqual(P.run('place()'), '500,120,60', 'the rows came later, selected: ' + sel);
    // by way of another page: as on any first look, the chosen row in view
    P.run(`go('settings'); go('missing'); go('keys');`);
    assert.strictEqual(P.run('place()'), sel ? '900,0,0' : '0,0,0', 'opened another way, selected: ' + sel);
  }
});

test('the edit form of a Collection file stays on its file, with what is typed, as other files come and go', async () => {
  const P = withPages(page('en'));
  const file = n => ({ name: '/m/' + n + '.wav', path: '/m/' + n + '.wav', base: n + '.wav', disp: n + '.wav', artist: n, title: 'Song', dur: '3:00', in: [], unmatched: true });
  P.server['POST /api/collection/view'] = () => ({ status: 200, json: P.coll });
  P.server['POST /api/collection/delete'] = () => ({ status: 200, json: { ...P.view, delete_report: { done: 1, error_items: [], undo: [] } } });
  P.server['POST /api/edit'] = () => ({ status: 200, json: P.view });
  P.ctx.__coll = P.run('JSON').parse(JSON.stringify({ files: ['First', 'Second', 'Third'].map(file), roots: [{ id: 'r1', path: '/m' }] }));
  P.coll = { files: ['Second', 'Third'].map(file), roots: [{ id: 'r1', path: '/m' }] };
  // the page body in this vm: the edit form as it was drawn last, read back by exKeepDraft
  P.run(`
    var HTML = '', TYPED = null;
    const formName = () => { const m = /tr-edit ex-row" data-name="([^"]*)"/.exec(HTML); return m && m[1]; };
    document.querySelector = s => !formName() ? null : s === '#page-body .tr-edit' ? { dataset: { name: formName() } }
      : s === '#e-artist' || s === '#e-title' ? { focus() {}, value: TYPED && TYPED[s] != null ? TYPED[s] : new RegExp('id="' + s.slice(1) + '" value="([^"]*)"').exec(HTML)[1] } : null;
    render = () => { const h = PAGES.collection.body(''); HTML = h; TYPED = null; };
    dialog = async () => true; inboxChanged = () => {};
    COLL = __coll; PAGE = 'collection'; CO_SHOW.set([]); CIN = '';
    exEdit(1); TYPED = { '#e-artist': 'Typed, not saved' };`);
  assert.strictEqual(P.run('formName()'), '/m/Second.wav');
  await P.run('coDelete([COLL.files[0]])');
  assert.deepStrictEqual(plain(P.run('COLL.files.map(f => f.artist)')), ['Second', 'Third']);
  assert.strictEqual(P.run('formName()'), '/m/Second.wav', 'the form is on another file');
  assert.strictEqual(P.run(`$('#e-artist').value`), 'Typed, not saved');
  const edits = () => P.calls.filter(c => c[1] === '/api/edit').map(c => plain(c[2]));
  await P.run('saveExtra()');
  assert.deepStrictEqual(edits(), [{ file: '/m/Second.wav', artist: 'Typed, not saved', title: 'Song' }]);
  assert.strictEqual(P.run('formName()'), null);
  // a form opened again starts from the file's own names
  P.run('exEdit(0)');
  assert.strictEqual(P.run(`$('#e-artist').value`), 'Second');
  // its file being deleted: the form closes
  await P.run('coDelete([COLL.files[0]])');
  assert.strictEqual(P.run('EDIT_ID'), null);
  // its file gone from the disk: the form closes with the list read anew, and a Save that comes first saves nothing
  for (const act of ['saveExtra()', 'resetExtra()', 'loadCollection({ quiet: true })']) {
    P.run('exEdit(0)');
    assert.strictEqual(P.run('formName()'), '/m/Second.wav');
    P.coll = { files: [file('Third')], roots: [{ id: 'r1', path: '/m' }] };
    if (act.startsWith('load')) await P.run(act);
    else { P.run('COLL = Object.assign({}, COLL, { files: COLL.files.slice(1) })'); await P.run(act); }
    assert.strictEqual(P.run('EDIT_ID'), null, act);
    assert.strictEqual(edits().length, 1, act + ' saved something');
    P.coll = { files: ['Second', 'Third'].map(file), roots: [{ id: 'r1', path: '/m' }] };
    await P.run('loadCollection({ quiet: true })');
  }
});

/** the Collection page with these files (no.dir, one root) and every dialog noted and answered `yes` */
function collectionPage(files, yes = true) {
  const P = withPages(page('en'));
  const coll = { files, roots: [{ id: 'r1', path: '/m' }] };
  P.server['POST /api/collection/view'] = () => ({ status: 200, json: coll });
  P.server['POST /api/collection/delete'] = () => ({ status: 200, json: { ...P.view, delete_report: { done: 1, error_items: [], undo: [] } } });
  P.ctx.__coll = P.run('JSON').parse(JSON.stringify(coll));
  P.ctx.__yes = yes;
  P.run(`var ASKED = []; dialog = async o => { ASKED.push(o); return __yes; }; uiConfirm = async o => { ASKED.push(o); return __yes; };
    inboxChanged = () => {}; COLL = __coll; PAGE = 'collection'; CO_SHOW.set([]); CIN = ''; Q = '';`);
  P.sent = url => P.calls.filter(c => c[1] === url).map(c => plain(c[2]));
  return P;
}
const collFile = (n, more = {}) => ({ name: '/m/' + n + '.wav', path: '/m/' + n + '.wav', base: n + '.wav', disp: n + '.wav', artist: n, title: 'Song', dur: '3:00', in: [], unmatched: true, ...more });

test('the delete question names what stays of each recording, and never a file that goes', async () => {
  const dup = keep => ({ dup: { group: 1, n: 3, keep, others: [] } });
  const P = collectionPage([collFile('Stays', { ...dup(true), in: [{ lib: 'l', name: 'P' }], unmatched: false }), collFile('CopyB', dup(false)), collFile('CopyC', dup(false))], false);
  await P.run('coDelete(COLL.files.slice())');
  const body = P.run('ASKED[0].body');
  assert.ok(/Left out because a playlist uses them: 1\./.test(body), 'the used file is not counted: ' + body);
  assert.strictEqual(body.split('Stays: Stays.wav<').length, 3, 'each copy does not name the one that stays: ' + body);
  assert.ok(!/Stays: [^<]*Copy[BC]\.wav/.test(body), 'a file that goes is named as staying');
  assert.strictEqual(P.sent('/api/collection/delete').length, 0, 'Cancel sent the delete');
  // all of a recording going: said so, under each
  P.run('COLL.files[0].in = []; ASKED = []');
  await P.run('coDelete(COLL.files.slice())');
  assert.strictEqual(P.run('ASKED[0].body').split('No copy of this recording stays').length, 4);
});

test('Delete unmatched copies asks to keep a copy; a delete of picked files does not', async () => {
  const dup = keep => ({ dup: { group: 1, n: 2, keep, others: [] } });
  const P = collectionPage([collFile('A', dup(true)), collFile('B', dup(false))]);
  await P.run('coDelete(coSpares(), { spares: true })');
  await P.run('coDelete([COLL.files[0]])');
  assert.deepStrictEqual(P.sent('/api/collection/delete'), [{ files: ['/m/B.wav'], keep_copy: true }, { files: ['/m/A.wav'] }]);
});

test('Find all takes the open files the list shows, in its order, and asks first above 300', async () => {
  const files = [collFile('Alpha', { added: 1 }), collFile('Beta', { added: 3 }), collFile('Gamma', { added: 2 }),
    collFile('Used', { unmatched: false, in: [{ lib: 'l', name: 'P' }] }), collFile('Found', { found: { id: 1 } })];
  const P = collectionPage(files);
  P.server['POST /api/find-all'] = () => ({ status: 200, json: { ...P.view, find_report: { found: 0, error_items: [], total: 3, looked: 3, stopped: null } } });
  await P.run('findAll()');
  P.run(`Q = 'mm'`);
  assert.strictEqual(P.run('coFindCount()'), 1, 'the badge is not the number of files it would take');
  await P.run('findAll()');
  assert.deepStrictEqual(P.sent('/api/find-all'), [{ files: ['/m/Beta.wav', '/m/Gamma.wav', '/m/Alpha.wav'] }, { files: ['/m/Gamma.wav'] }]);
  assert.strictEqual(P.run('ASKED.length'), 0, 'a few files were asked about');
  P.run(`Q = ''; for (let k = 0; k < 301; k++) COLL.files.push({ ...COLL.files[0], name: '/m/x' + k + '.wav' }); __yes = false;`);
  await P.run('findAll()');
  assert.strictEqual(P.run('ASKED.length'), 1);
  assert.strictEqual(P.sent('/api/find-all').length, 2, 'searched without a yes');
});

test('the toast after Write tags offers Undo for names kept from the files, also when no file was written', () => {
  const P = withPages(page('en'));
  P.run(`toast = (msg, isErr, ms, action) => { __P.toasts.push([String(msg), !!isErr, action ? 'undo' : '']); };`);
  const said = r => { P.run(`tagToast(${JSON.stringify(r)})`); return plain(P.toasts.pop()); };
  assert.deepStrictEqual(said({ done: 0, kept_own: 2, kept: [], undo: [{ key: 'f:/m/a.wav', at: 1 }] }).slice(1), [false, 'undo']);
  assert.deepStrictEqual(said({ done: 1, kept_own: 1, kept: [], undo: [{ key: 't:1', at: 1 }, { key: 'f:/m/a.wav', at: 2, original: true }] }).slice(1), [false, 'undo']);
  // the tags of a playlist's file alone, or the every-file run: no Undo here
  assert.deepStrictEqual(said({ done: 1, kept: [], undo: [{ key: 'f:/m/a.wav', at: 2, original: true }] }).slice(1), [false, '']);
  assert.deepStrictEqual(said({ done: 1, kept_own: 1, kept: [], all: true }).slice(1), [false, '']);
});

test('the toast\'s Undo after Write tags says when tags in the playlist\'s files stayed', async () => {
  for (const lang of ['en', 'pl']) {
    const P = withPages(page(lang));
    P.run(`toast = (msg, isErr, ms, action) => { __P.toasts.push([String(msg), !!isErr]); __P.action = action || __P.action; };`);
    P.server['POST /api/undo'] = () => ({ status: 200, json: { ...P.view, undo_report: { done: 1, error_items: [], changed: [] } } });
    const undone = async undo => {
      P.action = null; P.calls.length = 0;
      P.run(`tagToast(${JSON.stringify({ done: undo.length, kept: [], undo })})`);
      await P.action.onclick();
      assert.deepStrictEqual(P.calls.filter(c => c[1] === '/api/undo').map(c => plain(c[2].refs.map(r => r.key))), [['f:/m/loose.wav']]);
      assert.ok(!P.calls.some(c => c[1] === '/api/restore'));
      return P.toasts.pop()[0];
    };
    const loose = { key: 'f:/m/loose.wav', at: 1 }, mine = { key: 'f:/m/mine.wav', at: 2, original: true };
    assert.strictEqual(await undone([loose, mine]), lang === 'en'
      ? 'Undone, but tags in some of the playlist’s files stayed as written.'
      : 'Cofnięto, ale w części plików z playlisty tagi zostały tak, jak je zapisano.');
    assert.strictEqual(await undone([loose]), lang === 'en' ? 'Undone' : 'Cofnięto');
  }
});

test('Prepare with nothing listed says nothing about checked files after a check that failed, until one works', async () => {
  for (const lang of ['en', 'pl']) {
    const P = withPages(page(lang));
    P.run(`PAGE = 'prepare'; DATA = Object.assign({}, __P.view, { untagged: 0, incompatible: 0, local_count: 1, backups: 0, art: { add: 0 }, renames: 0,
      devices: [{ id: 'xdj-700', label: 'XDJ-700' }], loose: [], tracks: [{ id: 1, file: '/m/a.wav', tagged: true, check_name: false, incompat: false }] });`);
    const body = () => P.run('PAGES.prepare.body()');
    const ready = () => body().includes(P.run(`t('prepare.st.ready')`));
    const noPanel = why => { assert.ok(!ready() && !body().includes('pp-state'), why + ': ' + body()); };
    assert.ok(ready());
    // the page as it was while a retry ran: asserted afterwards, a throw inside the request would read as its failure
    let fail = true, during = '';
    const answer = () => fail ? { status: 500, json: { error: 'no', code: 'rb_write_full' } } : { status: 200, json: P.run('DATA') };
    P.server['POST /api/device'] = answer;
    P.server['POST /api/rescan'] = () => { during = body(); return answer(); };
    const unknown = (html, why) => {
      assert.strictEqual(html.split(P.run(`t('prepare.step.unknown')`)).length - 1, 4, why + ': ' + html);
      assert.ok(!html.includes('pp-step-n ok') && !html.includes('pp-state') && !html.includes(P.run(`t('prepare.st.ready')`)), why + ': ' + html);
    };
    await P.run(`ppSetDevice('xdj-700')`);
    noPanel('after a failed change of player');
    unknown(body(), 'after a failed change of player');
    const failed = checkHtml(body(), 'prepare failed', lang);
    assert.ok(failed.includes(P.run(`t('prepare.st.rescan')`)), failed);
    // a collection with no files keeps its own screen
    P.run('DATA.local_count = 0;');
    assert.ok(body().includes(P.run(`t('prepare.st.empty')`)));
    P.run('DATA.local_count = 1;');
    await P.run('ppRescan()');
    unknown(during, 'while the retry runs');
    unknown(body(), 'after a retry that failed too');
    // files listed: they stay marked as the previous check's until one works
    const stale = () => P.run(`t('prepare.list.stale')`);
    P.run(`ppRow = () => ''; DATA.tracks[0].tagged = false; DATA.untagged = 1;`);   // a row's own markup needs the shell
    during = '';
    await P.run('ppRescan()');
    assert.ok(body().includes(stale()), 'a list after a check that failed: ' + body());
    assert.ok(during.includes(stale()), 'a list while the retry runs: ' + during);
    P.run('DATA.tracks[0].tagged = true; DATA.untagged = 0;');
    fail = false;
    await P.run('ppRescan()');
    assert.ok(ready() && body().includes('pp-step-n ok') && !body().includes(stale()), 'back after a check that works');
  }
});

test('the reason behind a number kept in the artist is one sentence in both languages', () => {
  for (const lang of ['en', 'pl']) {
    const said = page(lang).run(`t('names.why.lead-number')`);
    assert.strictEqual((said.match(/[.!?](\s|$)/g) || []).length, 1, said);
  }
});

test('sync off, a music folder in a cloud drive: a word on the Collection page until "Got it"', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('unsynced');
    P.run(`PAGE = 'collection'; PREFS = {}; setPref = (k, v) => { PREFS[k] = v; };`);
    let h = checkHtml(P.run('syncNotesInner()'), 'unsynced', lang);
    assert.ok(lang === 'en' ? /Your music folder “Trance” is in a cloud drive\./.test(h) && /3 files are only in the cloud/.test(h)
                            : /Twój folder z muzyką „Trance” jest na dysku w chmurze\./.test(h) && /3 pliki są tylko w chmurze/.test(h), h);
    assert.ok(/syncSetup\(\)/.test(P.run('syncNotesInner()')));
    assert.strictEqual(P.run(`syncRootProvider('${R1}')`), 'dropbox', 'the drive from availability');
    P.run('syncUnsyncedOk()');
    h = P.run('syncNotesInner()');
    assert.ok(!/syncUnsyncedOk/.test(h) && /syncKeepHelp/.test(h), 'gone after Got it; the files only in the cloud stay');
    // another folder joins the cloud: said again
    P.run(`SYNC.avail = Object.assign({}, SYNC.avail, { unsynced_cloud: ['${R1}', '${R2}'] });`);
    assert.ok(/syncUnsyncedOk/.test(P.run('syncNotesInner()')));
    // sync on: never
    P.fixture('dormant');
    P.run(`SYNC.avail = Object.assign({}, SYNC.avail, { unsynced_cloud: ['${R1}'] });`);
    assert.ok(!/syncUnsyncedOk/.test(P.run('syncNotesInner()')));
  }
});


// ---------------- the set-up / join dialog, step by step ----------------

/** the dialog's html for a state built by `code` (W = a fresh state of `mode`) */
const wiz = (P, mode, code) => P.run(`(() => { const W = syncWizState('${mode}'); ${code}; return syncWizHtml(W); })()`);
const DET = () => JSON.stringify(MOCK.S.w.det);
const PLAN = () => JSON.stringify(MOCK.S.w.plan);

test('the set-up dialog renders every step in both languages', () => {
  for (const lang of ['en', 'pl']) for (const platform of ['darwin', 'win32']) {
    const P = page(lang, { platform });
    P.fixture('off');
    const steps = {
      detecting: '',
      found: `W.det = ${DET()};`,
      none: `W.det = { candidates: [], data_dir_in_cloud: true, roots_in_cloud: ['${R1}'] }; W.pick = 'other'; W.other = '/Volumes/Cloud';`,
      detectFailed: `W.det = { candidates: [], error: esc(t('sync.setup.detectFailed', { msg: 'boom' })) }; W.pick = 'other';`,
      checking: `W.det = ${DET()}; W.pick = 0; W.check = { busy: true, folder: W.det.candidates[0].path };`,
      ok: `W.det = ${DET()}; W.pick = 0; W.check = { ok: true, folder: W.det.candidates[0].path };`,
      refused: `W.det = ${DET()}; W.pick = 'other'; W.other = '/'; W.check = { ok: false, error: 'sync_folder_root', folder: '/' };`,
      profile: `W.det = ${DET()}; W.pick = 0; W.check = { ok: true, folder: W.det.candidates[0].path, profile: { machines: [{ name: 'Studio PC' }, { name: 'Laptop' }], readable: true, writable: false } };`,
      newer: `W.det = ${DET()}; W.pick = 0; W.check = { ok: true, folder: W.det.candidates[0].path, profile: { machines: [], readable: false } };`,
      what: `W.step = 'what';`,
      whatPrivate: `W.step = 'what'; W.privAsk = true; W.privNames = ['Trance Selection', 'Warm-up'];`,
      whatPrivateChosen: `W.step = 'what'; W.privAsk = true; W.privNames = ['Trance Selection']; W.priv = 'declined';`,
      whatNone: `W.step = 'what'; W.scope = { settings: false, playlists: false, files: false };`,
      offline: `W.step = 'offline'; W.det = ${DET()}; W.pick = 1;`,
      offlineOther: `W.step = 'offline'; W.det = ${DET()}; W.pick = 'other'; W.other = '/Volumes/NAS/sync';`,
      working: `W.step = 'offline'; W.busy = true;`,
      failed: `W.step = 'offline'; W.err = esc(t('sync.setup.failed', { msg: errText({ code: 'sync_write_check' }) }));`,
      done: `W.step = 'done'; W.result = { enabled: true };`,
    };
    for (const [k, code] of Object.entries(steps)) checkHtml(wiz(P, 'enable', code), `setup ${k} (${platform})`, lang);
    // the primary button follows the step's state
    const primary = h => (/data-k="primary"[^>]*>/.exec(h) || [''])[0];
    assert.ok(/disabled/.test(primary(wiz(P, 'enable', steps.found))), 'no folder picked yet');
    assert.ok(!/disabled/.test(primary(wiz(P, 'enable', steps.ok))), 'a checked folder');
    assert.ok(/disabled/.test(primary(wiz(P, 'enable', steps.refused))) && /disabled/.test(primary(wiz(P, 'enable', steps.newer))));
    assert.ok(/disabled/.test(primary(wiz(P, 'enable', steps.whatPrivate))), 'private links: a choice first');
    assert.ok(!/disabled/.test(primary(wiz(P, 'enable', steps.whatPrivateChosen))));
    assert.ok(/disabled/.test(primary(wiz(P, 'enable', steps.whatNone))), 'something must be synced');
    if (lang === 'en') {
      const t = seen(wiz(P, 'enable', steps.ok)).text;
      assert.ok(/Step 1 of 4/.test(t) && /This folder works\. DJ HQ will keep its files in ~\/Library\/CloudStorage\/GoogleDrive-you@example\.com\/My Drive\/DJ HQ Sync\./.test(t), t);
      assert.ok(/DJ HQ can’t use this folder: a whole disk can’t be the sync folder/.test(seen(wiz(P, 'enable', steps.refused)).text));
      assert.ok(/from “Studio PC” and “Laptop”|from Studio PC and Laptop/.test(seen(wiz(P, 'enable', steps.profile)).text));
      assert.ok(/Your playlists “Trance Selection” and “Warm-up” have private links\./.test(seen(wiz(P, 'enable', steps.whatPrivate)).text));
      const off = seen(wiz(P, 'enable', steps.offline)).text;
      assert.ok(platform === 'darwin' ? /In Finder, right-click the folder and choose Make available offline/.test(off) : /In File Explorer/.test(off), off);
      assert.ok(/Google Drive/.test(seen(wiz(P, 'enable', steps.offlineOther)).text) && /OneDrive/.test(seen(wiz(P, 'enable', steps.offlineOther)).text), 'an unknown drive: the usual ones');
      assert.ok(!/Do everything/.test(seen(wiz(P, 'enable', steps.what)).text), 'never shown');
    }
  }
});

test('the join dialog renders every step in both languages', () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('join');
    const base = `W.det = ${DET()}; W.pick = 0; W.folder = W.det.candidates[0].path; W.check = { ok: true, folder: W.folder, profile: { machines: [{ name: 'Studio PC' }], readable: true, writable: true } };`;
    const planned = `${base} W.plan = ${PLAN()}; for (const r of W.plan.roots) { W.dirs[r.uid] = r.proposed_path || ''; W.probes[r.uid] = r.proposed_path ? { n: r.match_count, asked: r.proposed_path, dir: r.proposed_path } : null; }`;
    const steps = {
      folder: base,
      folderNoProfile: `W.det = ${DET()}; W.pick = 1; W.check = { ok: true, folder: W.det.candidates[1].path };`,
      planning: `${base} W.step = 'roots'; W.busy = true;`,
      roots: `${planned} W.step = 'roots';`,
      rootsProbing: `${planned} W.step = 'roots'; W.dirs['c3c3c3c3c3c3c3c3'] = '/x/Techno'; W.probes['c3c3c3c3c3c3c3c3'] = { busy: true, asked: '/x/Techno' };`,
      rootsNone: `${planned} W.step = 'roots'; W.dirs['c3c3c3c3c3c3c3c3'] = '/x/Other'; W.probes['c3c3c3c3c3c3c3c3'] = { n: 0, asked: '/x/Other', dir: '/x/Other' };`,
      rootsError: `${planned} W.step = 'roots'; W.dirs['c3c3c3c3c3c3c3c3'] = '/x'; W.probes['c3c3c3c3c3c3c3c3'] = { error: 'boom', asked: '/x' };`,
      rootsAway: `${planned} W.step = 'roots'; W.away['c3c3c3c3c3c3c3c3'] = true; W.files[W.plan.files_ambiguous[0].key] = W.plan.files_ambiguous[0].candidates[1];`,
      what: `${planned} W.step = 'what';`,
      whatChosen: `${planned} W.step = 'what'; W.priv = 'accepted'; W.bulk = 'keep_remote'; W.machine.inbox_dir = true;`,
      offline: `${planned} W.step = 'offline';`,
      done: `${planned} W.step = 'done'; W.result = { enabled: true, conflicts: 12, dormant: { roots: [{ uid: 'c3c3c3c3c3c3c3c3' }], files: 3 } };`,
    };
    for (const [k, code] of Object.entries(steps)) checkHtml(wiz(P, 'join', code), `join ${k}`, lang);
    const primary = h => (/data-k="primary"[^>]*>/.exec(h) || [''])[0];
    assert.ok(/disabled/.test(primary(wiz(P, 'join', steps.folderNoProfile))), 'a folder without a setup can’t be joined');
    assert.ok(/disabled/.test(primary(wiz(P, 'join', steps.roots))), 'Techno: a folder or Not on this computer first');
    assert.ok(!/disabled/.test(primary(wiz(P, 'join', steps.rootsNone))), 'a counted folder (even with no match) may go on');
    assert.ok(!/disabled/.test(primary(wiz(P, 'join', steps.rootsAway))));
    assert.ok(/disabled/.test(primary(wiz(P, 'join', steps.rootsProbing))) && /disabled/.test(primary(wiz(P, 'join', steps.rootsError))));
    assert.ok(/disabled/.test(primary(wiz(P, 'join', steps.what))), 'a join always asks about private links');
    assert.ok(!/disabled/.test(primary(wiz(P, 'join', steps.whatChosen))));
    const roots = seen(wiz(P, 'join', steps.roots)).text, what = wiz(P, 'join', steps.what);
    if (lang === 'en') {
      assert.ok(/Step 2 of 5/.test(roots) && /Studio PC: D:\\Music\\Techno/.test(roots) && /Laptop: ~\/Music\/Techno/.test(roots), roots);
      assert.ok(/9 files of your setup are here/.test(roots) && /41 files of your setup are here/.test(roots) && /DJ HQ found this folder on your cloud drive/.test(roots), roots);
      assert.ok(/1 file to confirm/.test(roots) && /None of these/.test(roots));
      assert.ok(/12 records differ between this computer and the setup/.test(what) && /Use Studio PC’s/.test(what) && /Ask me about each/.test(what), seen(what).text);
      assert.ok(/Also like on Studio PC/.test(what));
      assert.ok(!/Do everything/.test(what), 'never shown');
      assert.ok(!/The same downloads folder/.test(what), 'a Windows downloads folder is no choice on a Mac');
      const W = page('en', { platform: 'win32' });
      W.fixture('join');
      assert.ok(/The same downloads folder: D:\\Downloads/.test(wiz(W, 'join', steps.what)), 'on Windows it is');
      assert.ok(/value="ask"|name="sync-bulk" data-k="bulk-ask" checked/.test(what), 'Ask me about each is the default');
      assert.ok(!/onchange="syncWizMachine\('inbox_dir', this\.checked\)" checked|checked[^>]*syncWizMachine/.test(what), 'this computer’s own things are off');
      const done = seen(wiz(P, 'join', steps.done)).text;
      assert.ok(/This computer now uses your setup/.test(done) && /1 music folder isn’t on this computer yet/.test(done) && /12 differences wait for your choice/.test(done), done);
      assert.ok(/Review 12 differences/.test(done));
    } else {
      assert.ok(/Jest tu 9 plików z twojej konfiguracji|Jest tu 41 plików/.test(roots) && /Krok 2 z 5/.test(roots), roots);
      assert.ok(/12 zapisów różni się/.test(what) && /Weź wersje z komputera Studio PC/.test(what), seen(what).text);
    }
    // a setup without folders or doubtful files skips the folders step
    assert.ok(/Step 2 of 4|Krok 2 z 4/.test(wiz(P, 'join', `${base} W.plan = { roots: [], files_ambiguous: [], conflicts_preview: 0 }; W.step = 'what';`)));
  }
});

// ---------------- api() and the sync's answers ----------------

test('api(): the sync’s error answers, 423 names the computer at work', async () => {
  const said = {
    en: 'Studio PC is changing files in this music folder right now (writing tags); try again when it is done',
    pl: 'Studio PC zmienia teraz pliki w tym folderze z muzyką (zapisywanie tagów); spróbuj ponownie, gdy skończy',
  };
  for (const lang of ['en', 'pl']) for (const shape of ['music', 'contract']) {
    // music: {error: words, code, vars: {machine_name, machine (an id), op, …}}; contract: {error: code, machine_name, op, since}
    const P = page(lang);
    P.mock = SyncMock.create('locked', { home: HOME });
    P.mock.S.locked.shape = shape;
    P.ctx.__e = null;
    await P.run(`api('/api/tag', { all: true }).then(() => { __e = 'no error'; }, e => { __e = e; })`);
    const e = P.ctx.__e;
    assert.ok(e && e.code === 'sync_locked' && e.status === 423, String(e));
    assert.strictEqual(e.vars.machine_name, 'Studio PC', shape);
    assert.strictEqual(P.run('errText(__e)'), said[lang], `${lang} ${shape}`);
    assert.ok(P.run('!!SYNC.timer'), 'the status is asked again (the note names the folder)');
    P.run('clearTimeout(SYNC.timer);');
    // the words of a wait on another computer's lease, with the server's vars as they are: no name → "another computer"
    assert.strictEqual(P.run(`errText({ code: 'sync_waiting', vars: { machine_name: '', machine: 'x-y', op: 'convert' } })`), lang === 'en'
      ? 'another computer is changing files in this music folder right now (converting files); this goes on when it is done'
      : 'inny komputer zmienia teraz pliki w tym folderze z muzyką (konwersja plików); to ruszy dalej, gdy skończy');
  }
  const P = page('en');
  P.ctx.__e = null;
  await P.run(`api('/api/old-error', {}).catch(e => { __e = e; })`);
  assert.ok(P.ctx.__e.code === 'folder_not_found' && P.ctx.__e.vars.dir === '/x/y' && P.ctx.__e.status === 500, 'the old shape is kept');
  assert.strictEqual(P.ctx.__e.message, 'folder not found: /x/y');
  P.mock = SyncMock.create('race', { home: HOME });
  await P.run(`api('/api/sync/enable', { folder: '/Users/you/Dropbox', scope: {}, private_links: 'declined' }).catch(e => { __e = e; })`);
  assert.ok(P.ctx.__e.code === 'sync_has_profile' && P.ctx.__e.status === 409);
  assert.strictEqual(P.ctx.__e.message, 'sync: sync_has_profile', 'the English words from message, the code apart');
  assert.ok(/already holds a DJ HQ setup/.test(P.run('errText(__e, "sync")')));
  // a code no dictionary knows: the server's words
  P.server['POST /api/new-error'] = () => ({ status: 409, json: { error: 'sync_something_new', code: 'sync_something_new', message: 'Something new went wrong' } });
  await P.run(`api('/api/new-error', {}).catch(e => { __e = e; })`);
  assert.strictEqual(P.run('errText(__e)'), 'Something new went wrong');
});

// ---------------- the status, and data from another computer ----------------

test('the status poll: a server without sync shows nothing', async () => {
  const P = page('en');
  P.mock = null;   // GET /api/sync/status → 404
  await P.run('syncPoll()');
  assert.strictEqual(P.run('SYNC.none'), true);
  assert.strictEqual(P.run('syncNotesHtml() + syncSettingsCard() + syncCollHtml() + syncWelcomeLink() + syncRootTags({ uid: "x" })'), '');
  assert.ok(P.renders >= 1, 'the page drew itself again without the card');
  // and a server with sync: the status arrives, the next poll is planned
  const Q = page('en');
  Q.mock = SyncMock.create('synced', { home: HOME });
  await Q.run('syncPoll()');
  assert.ok(Q.run('SYNC.st.enabled === true && SYNC.timer') && Q.run('syncEvery()') === 5000);
  Q.run(`syncTake(Object.assign({}, SYNC.st, { state: 'syncing' }));`);
  assert.strictEqual(Q.run('syncEvery()'), 2000);
  Q.run('clearTimeout(SYNC.timer);');
});

test('data put in place from another computer: the view is reloaded once, with a word', async () => {
  const P = page('en');
  P.fixture('synced');
  assert.strictEqual(P.run('SYNC.mark'), '1');
  // the page's own import: no news
  P.run('syncRebase(); syncTake(Object.assign({}, SYNC.st, { data_gen: 2 }));');
  assert.strictEqual(P.run('SYNC.due'), false);
  // another computer's: the view and the prefs are fetched, the page says so
  P.run('SYNC.quiet = 0; syncTake(Object.assign({}, SYNC.st, { data_gen: 3 }));');
  await tick(20);
  assert.ok(P.toasts.some(([m]) => m === 'Data changed on another computer, so it was reloaded'), JSON.stringify(P.toasts));
  assert.ok(P.calls.some(([m, p]) => m === 'GET' && p === '/api/state') && P.run('SYNC.due') === false);
  // the same mark again: nothing
  const n = P.toasts.length;
  P.run('syncTake(Object.assign({}, SYNC.st, { data_gen: 3 }));');
  await tick(20);
  assert.strictEqual(P.toasts.length, n);
  // while the user is busy (a call in flight, a dialog, typing) it waits
  P.run('INFLIGHT = 1; syncTake(Object.assign({}, SYNC.st, { data_gen: 4 }));');
  await tick(20);
  assert.ok(P.toasts.length === n && P.run('SYNC.due') === true && P.run('!!SYNC.retry'));
  P.run('INFLIGHT = 0; clearTimeout(SYNC.retry);');
  await P.run('syncReload()');
  assert.strictEqual(P.toasts.length, n + 1);
});

test('a status without a mark: last_sync moving makes the page compare its view', async () => {
  const P = page('en');
  P.fixture('synced');
  P.run('delete SYNC.st.data_gen; SYNC.mark = undefined; SYNC.quiet = 0;');
  const st = P.run('Object.assign({}, SYNC.st)');
  delete st.data_gen;
  P.ctx.__s = st;
  P.run('syncTake(Object.assign({}, __s, { last_sync: __s.last_sync + 1000 }));');
  await tick(20);
  assert.ok(!P.toasts.some(([m]) => /reloaded/.test(m)), 'the same view: nothing to say');
  P.view = Object.assign(VIEW(), { libraries: [{ id: 'lib1', name: 'Trance Selection (renamed)', url: 'https://soundcloud.com/you/sets/trance-selection' }] });
  P.run('syncTake(Object.assign({}, __s, { last_sync: __s.last_sync + 2000 }));');
  await tick(20);
  assert.ok(P.toasts.some(([m]) => /reloaded/.test(m)), 'a playlist renamed elsewhere');
  assert.strictEqual(P.run('DATA.libraries[0].name'), 'Trance Selection (renamed)');
});

// ---------------- the flows against the mock ----------------

test('set up: detect, pick, check, what, apply', async () => {
  const P = page('en');
  P.fixture('off');
  P.run(`SYNC.wiz = syncWizState('enable');`);
  await P.run('syncWizDetect()');
  assert.strictEqual(P.run('SYNC.wiz.det.candidates.length'), 2);
  assert.strictEqual(P.run('SYNC.wiz.pick'), -1, 'two drives: the user picks');
  P.run('syncWizPick(0)');
  await tick(10);
  assert.ok(P.run('syncFolderReady(SYNC.wiz)'));
  await P.run('syncWizPrivate(SYNC.wiz)');
  assert.strictEqual(P.run('SYNC.wiz.privAsk'), false, 'no private links here: no question');
  await P.run('syncWizNext()');
  assert.strictEqual(P.run('SYNC.wiz.step'), 'what');
  P.run(`syncWizScope('files', false);`);
  await P.run('syncWizNext()');
  assert.strictEqual(P.run('SYNC.wiz.step'), 'offline');
  await P.run('syncWizApply()');
  assert.strictEqual(P.run('SYNC.wiz.step'), 'done');
  const [, , body] = P.mock.S.calls.find(c => c[1] === '/api/sync/enable');
  assert.deepStrictEqual(body, { folder: MOCK.S.w.gdrive, scope: { settings: true, playlists: true, files: false }, private_links: 'declined' });
  assert.ok(P.run('SYNC.st.enabled') && /DJ HQ Sync$/.test(P.run('SYNC.st.folder')));
});

test('set up with private links: asked, and nothing private goes without a yes', async () => {
  const P = page('en');
  P.fixture('off-private');
  P.run(`SYNC.wiz = syncWizState('enable');`);
  await P.run('syncWizPrivate(SYNC.wiz)');
  assert.ok(P.run('SYNC.wiz.privAsk') && P.run('SYNC.wiz.privNames.join()') === 'Trance Selection');
  await P.run('syncWizDetect()');
  P.run('syncWizPick(1)');
  await tick(10);
  await P.run('syncWizNext()');
  assert.strictEqual(P.run('syncStepReady(SYNC.wiz)'), false, 'a choice first');
  P.run(`syncWizPriv('accepted');`);
  assert.strictEqual(P.run('syncStepReady(SYNC.wiz)'), true);
  await P.run('syncWizNext()');
  await P.run('syncWizApply()');
  const [, , body] = P.mock.S.calls.find(c => c[1] === '/api/sync/enable');
  assert.strictEqual(body.private_links, 'accepted');
  assert.strictEqual(P.run('SYNC.st.provider'), 'dropbox');
});

test('set up on a folder that has a setup: it becomes a join (also on a 409)', async () => {
  const P = page('en');
  P.fixture('join');
  P.run(`SYNC.wiz = syncWizState('enable');`);
  await P.run('syncWizDetect()');
  P.run('syncWizPick(0)');
  await tick(10);
  assert.ok(P.run('!!SYNC.wiz.check.profile'));
  await P.run('syncWizNext()');
  assert.ok(P.run(`SYNC.wiz.mode === 'join' && SYNC.wiz.step === 'roots' && SYNC.wiz.plan.roots.length === 3`));
  // the race: no setup at the check, one at enable
  const Q = page('en');
  Q.fixture('race');
  Q.run(`SYNC.wiz = syncWizState('enable');`);
  await Q.run('syncWizDetect()');
  Q.run('syncWizPick(1)');
  await tick(10);
  Q.mock.S.w.gdrive = MOCK.S.w.dropbox;   // the folder's setup appears where the user picked
  await Q.run('syncWizNext()');
  await Q.run('syncWizNext()');
  await Q.run('syncWizApply()');
  assert.ok(Q.run(`SYNC.wiz.mode === 'join'`), 'a 409 turns it into a join');
  assert.ok(Q.mock.S.calls.some(c => c[1] === '/api/sync/join/plan'));
});

test('the engine’s additions: the sync folder and warnings of a check, a drive with a setup, a record deleted, a sync that waits', async () => {
  for (const lang of ['en', 'pl']) {
    const P = page(lang);
    P.fixture('off');
    P.run(`SYNC.wiz = syncWizState('enable');`);
    await P.run('syncWizDetect()');
    assert.ok(!/Has a DJ HQ setup|Ma konfigurację DJ HQ/.test(P.run('syncFolderStepHtml(SYNC.wiz)')), 'no drive holds a setup');
    // a drive DJ HQ knows: the server's sync folder, no warning
    P.run('syncWizPick(0)');
    await tick(10);
    assert.ok(/DJ HQ Sync$/.test(P.run('SYNC.wiz.check.sync_folder')) && P.run('SYNC.wiz.check.folder') === MOCK.S.w.gdrive);
    let h = checkHtml(P.run('syncCheckHtml(SYNC.wiz)'), 'check ok', lang);
    assert.ok(!/Syncthing/.test(h), h);
    // a folder typed by hand that no known drive holds: fine, with a word
    P.run(`SYNC.wiz.pick = 'other'; SYNC.wiz.other = '/Volumes/NAS/sync';`);
    await P.run('syncWizCheck()');
    h = checkHtml(P.run('syncCheckHtml(SYNC.wiz)'), 'check not cloud', lang);
    const tx = seen(h).text;
    assert.ok(/\/Volumes\/NAS\/sync\/DJ HQ Sync/.test(tx) && /Syncthing/.test(tx), tx);
    if (lang === 'en') assert.ok(/This folder isn’t in a cloud drive DJ HQ knows\./.test(tx), tx);
    assert.ok(P.run('syncFolderReady(SYNC.wiz)'), 'a warning, not a refusal');
    // join: the drive whose sync folder holds a setup says so
    const Q = page(lang);
    Q.fixture('join');
    Q.run(`SYNC.wiz = syncWizState('join');`);
    await Q.run('syncWizDetect()');
    assert.strictEqual(Q.run('SYNC.wiz.det.candidates.map(c => c.has_profile).join()'), 'true,false');
    h = checkHtml(Q.run('syncFolderStepHtml(SYNC.wiz)'), 'detect has setup', lang);
    assert.strictEqual((seen(h).text.match(lang === 'en' ? /Has a DJ HQ setup/g : /Ma konfigurację DJ HQ/g) || []).length, 1, seen(h).text);
    // a difference whose record was deleted on one side
    Q.ctx.__it = Q.run('JSON').parse(JSON.stringify({ id: 'd1', doc: 'shared/playlists/abc', key: '["url"]', kind: 'playlist_url', label: 'Warm-up',
      local: { value: null, at: null, machine_name: 'MacBook Air', absent: true }, remote: { value: 'https://soundcloud.com/x/sets/warm-up', at: 5, machine_name: 'Studio PC', absent: false } }));
    h = checkHtml(Q.run(`syncCfItemHtml({ picks: {} }, __it, 0)`), 'difference deleted', lang);
    assert.ok((lang === 'en' ? /deleted/ : /usunięte/).test(seen(h).text) && /soundcloud\.com/.test(seen(h).text) && (lang === 'en' ? /Playlist link/ : /Link do playlisty/).test(seen(h).text), seen(h).text);
    // syncing that waits for a tag run here
    P.fixture('syncing');
    P.mock.S.st.detail = 'sync_deferred';
    await P.run('syncPoll()');
    h = checkHtml(P.run('syncCardInner()'), 'card deferred', lang);
    assert.ok((lang === 'en' ? /wait until what runs here now is done/ : /czekają, aż skończy się to, co właśnie tu działa/).test(seen(h).text), seen(h).text);
  }
});

test('join: folders here, counts, not here, a doubtful file, the first sync’s differences, this computer’s things', async () => {
  const P = page('en');
  P.fixture('join');
  P.run(`SYNC.wiz = syncWizState('join');`);
  await P.run('syncWizDetect()');
  P.run('syncWizPick(0)');
  await tick(10);
  await P.run('syncWizNext()');
  assert.strictEqual(P.run('SYNC.wiz.step'), 'roots');
  assert.strictEqual(P.run('syncRootsReady(SYNC.wiz)'), false, 'Techno has no folder yet');
  await P.run(`syncRootProbe(1, '${HOME}/Music/Techno')`);
  assert.strictEqual(P.run(`SYNC.wiz.probes['c3c3c3c3c3c3c3c3'].n`), 23);
  assert.strictEqual(P.run('syncRootsReady(SYNC.wiz)'), true);
  P.run('syncRootAway(2, true)');   // Vinyl rips: not on this computer
  P.run('syncAmbPick(0, 1)');
  await P.run('syncWizNext()');
  P.run(`syncWizPriv('declined'); syncWizBulk('keep_remote'); syncWizMachine('rekordbox', true);`);
  await P.run('syncWizNext()');
  await P.run('syncWizApply()');
  const [, , body] = P.mock.S.calls.find(c => c[1] === '/api/sync/join/apply');
  assert.deepStrictEqual(body.roots, { [R1]: `${HOME}/Music/Trance`, c3c3c3c3c3c3c3c3: `${HOME}/Music/Techno`, d4d4d4d4d4d4d4d4: null });
  assert.deepStrictEqual(body.files, { [`@${R1}/Nova Pulse - Daybreak.wav`]: `${HOME}/Music/Trance/old/Nova Pulse - Daybreak.wav` });
  assert.ok(body.bulk === 'keep_remote' && body.private_links === 'declined');
  assert.deepStrictEqual(body.machine, { inbox_dir: false, rekordbox: true });
  assert.ok(P.run(`SYNC.wiz.step === 'done' && SYNC.st.dormant.roots.length === 1`));
  assert.ok(P.calls.some(([m, p]) => m === 'GET' && p === '/api/state'), 'the view after the join');
});

test('the join keeps a folder set by Browse or a count, whatever its field showed before', async () => {
  const P = page('en');
  P.fixture('join');
  P.run(`SYNC.wiz = syncWizState('join');`);
  await P.run('syncWizDetect()');
  P.run('syncWizPick(0)');
  await tick(10);
  await P.run('syncWizNext()');
  // the dialog as drawn before: the Techno field still empty
  P.run(`(() => {
    const field = (i, value) => ({ value, getAttribute: k => (k === 'data-root' ? String(i) : null), hasAttribute: k => k === 'data-root', focus() {} });
    const fields = [field(0, SYNC.wiz.dirs['${R1}'] || ''), field(1, ''), field(2, SYNC.wiz.dirs['d4d4d4d4d4d4d4d4'] || '')];
    SYNC.wiz.dlg = { innerHTML: '', contains: () => false, querySelector: () => null, querySelectorAll: s => (/data-root/.test(s) ? fields : []) };
    SYNC.wiz.__fields = fields;
  })()`);
  await P.run(`syncRootProbe(1, '${HOME}/Music/Techno')`);
  assert.strictEqual(P.run(`SYNC.wiz.dirs['c3c3c3c3c3c3c3c3']`), `${HOME}/Music/Techno`, 'the stale field does not win');
  assert.strictEqual(P.run('syncRootsReady(SYNC.wiz)'), true);
  // typing goes into the state as it is typed; a path not counted yet holds Next back
  P.run(`SYNC.wiz.__fields[1].value = '/elsewhere'; SYNC.wiz.__fields[1].oninput();`);
  assert.strictEqual(P.run(`SYNC.wiz.dirs['c3c3c3c3c3c3c3c3']`), '/elsewhere');
  assert.strictEqual(P.run('syncRootsReady(SYNC.wiz)'), false);
  assert.strictEqual(P.run(`syncProbeOf(SYNC.wiz, 'c3c3c3c3c3c3c3c3')`), null, 'the old count is not shown for the new path');
  P.run(`SYNC.wiz.dlg = null;`);
});

test('the differences: Choose for all… marks every one, sends nothing, each can still be changed', async () => {
  for (const [lang, local, remote] of [['en', 'Select versions from this computer', 'Select versions from Studio PC'],
    ['pl', 'Wybierz wersje z tego komputera', 'Wybierz wersje z komputera Studio PC']]) {
    const P = page(lang);
    P.fixture('conflicts');
    P.run(`SYNC.rev = { dlg: null, done: () => {}, items: null, picks: {}, busy: false, err: '', html: '' };
      var MENUS = []; showMenu = (el, items) => MENUS.push(items);`);
    await P.run('syncRevLoad()');
    // 200 differences: the button is in the foot, which does not scroll
    P.run(`SYNC.rev.items = Array.from({ length: 200 }, (_, i) => ({ ...SYNC.rev.items[0], id: 'm' + i }));`);
    const html = P.run('syncRevHtml(SYNC.rev)');
    assert.ok(html.indexOf('data-k="bulk"') > html.lastIndexOf('</div></div></div><div class="dlg-foot"'), 'in the foot');
    const calls = P.mock.S.calls.length;
    P.run(`syncRevPick(3, 'remote'); syncRevBulk({});`);
    assert.deepStrictEqual(plain(P.run('MENUS[0].map(x => x.label)')), [local, remote]);
    P.run('MENUS[0][0].onclick()');
    assert.deepStrictEqual(plain(P.run('[Object.keys(SYNC.rev.picks).length, SYNC.rev.picks.m3]')), [200, 'local'], 'a picked one too');
    P.run(`syncRevPick(3, 'remote');`);
    assert.deepStrictEqual(plain(P.run('[SYNC.rev.picks.m2, SYNC.rev.picks.m3]')), ['local', 'remote']);
    assert.strictEqual(P.mock.S.calls.length, calls, 'nothing is sent before Apply selected');
    P.run('SYNC.rev.busy = true');
    assert.ok(/data-k="bulk" aria-haspopup="menu" onclick="syncRevBulk\(this\)" disabled>/.test(P.run('syncRevHtml(SYNC.rev)')), 'disabled while applying');
  }
});

test('the differences: load, pick, apply what was chosen, the rest stays', async () => {
  const P = page('en');
  P.fixture('conflicts');
  P.run(`SYNC.rev = { dlg: null, done: v => { SYNC.rev.closed = v; }, items: null, picks: {}, busy: false, err: '', html: '' };`);
  await P.run('syncRevLoad()');
  assert.strictEqual(P.run('SYNC.rev.items.length'), 5);
  P.run(`syncRevPick(0, 'remote'); syncRevPick(2, 'local');`);
  await P.run('syncRevApply()');
  const [, , body] = P.mock.S.calls.find(c => c[1] === '/api/sync/conflicts/resolve');
  assert.deepStrictEqual(body.items, [{ id: 'c1', pick: 'remote' }, { id: 'c3', pick: 'local' }]);
  assert.ok(P.toasts.some(([m]) => m === 'Selected versions applied. Remaining differences: 3.'), JSON.stringify(P.toasts));
  await tick(10);
  assert.strictEqual(P.run('SYNC.rev.items.length'), 3, 'reloaded');
  P.run(`syncRevAll('local');`);
  await P.run('syncRevApply()');
  assert.strictEqual(P.run('SYNC.rev.closed'), true, 'all settled: the dialog closes');
  P.run('clearTimeout(SYNC.timer);');
});

// ---------------- small parts ----------------

test('helpers: times, folders, groups, values', () => {
  const P = page('en');
  assert.strictEqual(P.run(`syncSubfolder('/a/b')`), '/a/b/DJ HQ Sync');
  assert.strictEqual(P.run(`syncSubfolder('/a/DJ HQ Sync/')`), '/a/DJ HQ Sync');
  assert.strictEqual(P.run(`syncSubfolder('G:\\\\My Drive')`), 'G:\\My Drive\\DJ HQ Sync');
  assert.strictEqual(P.run(`syncMs(1700000000)`), 1700000000000, 'seconds');
  assert.strictEqual(P.run(`syncMs('2026-12-05T10:00:00Z')`), Date.parse('2026-12-05T10:00:00Z'));
  assert.strictEqual(P.run(`syncMs(null) + syncMs('') + syncMs('x')`), 0);
  assert.strictEqual(P.run(`syncAgo(Date.now() + 60000)`), 'now', 'a clock a little ahead');
  assert.strictEqual(P.run(`[syncDocGroup('shared/settings'), syncDocGroup('shared/playlists/0123456789abcdef'), syncDocGroup('shared/moves'), syncDocGroup('shared/addon-x')].join()`),
    'settings,playlist,files,other');
  assert.strictEqual(P.run(`syncValHtml({ file: '@${R1}/a.wav', by_hand: true })`), 'a.wav <span class="faint">(matched by hand)</span>');
  assert.strictEqual(P.run(`syncValHtml(true) + '|' + syncValHtml(1234.5) + '|' + syncValHtml('<x>')`), 'On|1,234.5|&lt;x&gt;');
  assert.strictEqual(P.run(`syncErrText('offline')`), 'the sync folder isn’t there right now');
  assert.strictEqual(P.run(`syncErrText('sync_timeout')`), 'the sync folder didn’t answer in time; the cloud drive may be busy or offline');
  assert.strictEqual(P.run(`syncErrText({ code: 'sync_invalid', vars: { doc: 'shared/files', what: 'f.x' } })`),
    'a document in the sync folder is damaged or wasn’t written by DJ HQ (shared/files: f.x)');
  assert.strictEqual(P.run(`syncErrText('Something odd happened')`), 'Something odd happened');
  // the kinds of a difference: the contract's and the engine's names, none for an add-on's or other
  assert.strictEqual(P.run(`[syncKindName('pin'), syncKindName('track_pin'), syncKindName('file_cues'), syncKindName('playlist_url'), syncKindName('folder_label'), syncKindName('shortcut')].join('|')`),
    'Matched file|Matched file|Cue points|Playlist link|Folder name|Keyboard shortcut');
  assert.strictEqual(P.run(`[syncKindName('addon'), syncKindName('other'), syncKindName(''), syncKindName(null), syncKindName('track_')].join('|')`), '||||');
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
