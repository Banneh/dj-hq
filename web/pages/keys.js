/* The Keys page: find a track's key by ear and write it into the file.
   Left: the collection, each file with its key (the tag's, else rekordbox's) and rekordbox's BPM,
   to go through the tracks rekordbox analysed and check them. Right: a big player for the chosen
   file (its waveform in three bands, as rekordbox colours it, plus a close-up around the play
   head; click or drag to move), the key it has, rekordbox's and the one picked on the piano,
   and the ear piano (from the "Ear Piano" artifact): prima with a drone, dur or moll, the gama,
   the chords, and marking the notes that fit.
   The piano and the player live in one element made once (KP.el): render() only moves it into
   the page, so the notes marked, the sustain and the octave stay while the list changes.
   Note names: Settings › Keys (pl: C D E F G A H, Cis/Des; us: B, C♯/D♭; hybrid: B, Cis/Des/Bes;
   both: Polish with the US names under them). The key goes into the tag in Settings' format. */

let KEYS = null, KEYS_BUSY = false, KSEL = '';
const KP = { root: 9, mode: 'moll', oct: 3, sus: false, marks: new Set(), last: null, el: null,
  wave: null, wavePath: '', waveBusy: '', raf: 0, loop: null, vol: 0.7, scrub: null, step: '1', stepSet: false, deckEl: null, cueEl: null };

/* ---------- names and keys ---------- */
const K_LET = ['C', 'D', 'E', 'F', 'G', 'A', 'H'], K_LPC = [0, 2, 4, 5, 7, 9, 11];
const K_SC = { dur: [0, 2, 4, 5, 7, 9, 11], moll: [0, 2, 3, 5, 7, 8, 10] };
const K_ROOT = { dur: [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]],
  moll: [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0]] };
const K_WH = { pl: ['C', '', 'D', '', 'E', 'F', '', 'G', '', 'A', '', 'H'], us: ['C', '', 'D', '', 'E', 'F', '', 'G', '', 'A', '', 'B'] };
const K_SH = { pl: ['', 'Cis', '', 'Dis', '', '', 'Fis', '', 'Gis', '', 'Ais', ''], us: ['', 'C♯', '', 'D♯', '', '', 'F♯', '', 'G♯', '', 'A♯', ''] };
const K_FL = { pl: ['', 'Des', '', 'Es', '', '', 'Ges', '', 'As', '', 'B', ''], us: ['', 'D♭', '', 'E♭', '', '', 'G♭', '', 'A♭', '', 'B♭', ''],
  hy: ['', 'Des', '', 'Es', '', '', 'Ges', '', 'As', '', 'Bes', ''] };
const K_LO = 36, K_HI = 84;
const kIsB = m => [1, 3, 6, 8, 10].includes(m % 12);

/** the naming chosen in Settings: pl | us | hybrid | both; none chosen: the UI's language */
const kNames = () => (KEYS && KEYS.names) || (DATA && DATA.settings && DATA.settings.key_names) || (I18N.lang === 'pl' ? 'pl' : 'us');
/** the style the main name is in (both: Polish, with the US one beside it) */
const kStyle = () => ({ us: 'us', hybrid: 'hy' })[kNames()] || 'pl';
function kSp(li, acc, style) {
  if (style === 'us') return 'CDEFGAB'[li] + (acc > 0 ? '♯'.repeat(acc) : '♭'.repeat(-acc));
  const L = style === 'hy' ? 'CDEFGAB'[li] : K_LET[li];
  if (!acc) return L;
  if (acc > 0) return L + 'is'.repeat(acc);
  if (style === 'pl' && L === 'H') return acc === -1 ? 'B' : 'Heses';
  if (L === 'E' || L === 'A') return L + 's' + (acc < -1 ? 'es' : '');
  return L + 'es'.repeat(-acc);
}
function kSpell(r, mode, style) {
  const [l] = K_ROOT[mode][r];
  return K_SC[mode].map((s, i) => { const li = (l + i) % 7, acc = (((r + s - K_LPC[li]) % 12) + 18) % 12 - 6; return kSp(li, acc, style); });
}
function kName(r, mode, style = kStyle()) {
  const n = kSpell(r, mode, style)[0];
  if (style === 'us') return n + (mode === 'dur' ? ' major' : ' minor');
  return mode === 'dur' ? n + '-dur' : n.toLowerCase() + '-moll';
}
/** a pitch class's name: a white key's letter, a black key's two names */
function kPc(p, style = kStyle()) {
  const w = (style === 'us' || style === 'hy' ? K_WH.us : K_WH.pl)[p];
  if (w) return w;
  return style === 'us' ? K_SH.us[p] + '/' + K_FL.us[p] : K_SH.pl[p] + '/' + K_FL[style === 'hy' ? 'hy' : 'pl'][p];
}
const kCam = (r, mode) => ((8 + 7 * ((mode === 'dur' ? r : r + 3) % 12)) % 12 || 12) + (mode === 'dur' ? 'B' : 'A');
/** a key in any notation ("8A", "1m", "Am", "F#m", "Bbmaj", "Fis-moll") → { pc, minor } | null (as src/keys.ts) */
function kParse(s) {
  const v = String(s || '').trim();
  let m = /^0?(\d{1,2})\s*([ABab])$/.exec(v);
  if (m) {
    const n = +m[1]; if (n < 1 || n > 12) return null;
    const major = ((7 * (n - 8)) % 12 + 12) % 12;
    return m[2].toUpperCase() === 'B' ? { pc: major, minor: false } : { pc: (major + 9) % 12, minor: true };
  }
  m = /^0?(\d{1,2})\s*([dmDM])$/.exec(v);
  if (m) { const n = +m[1]; if (n < 1 || n > 12) return null; return kParse(`${((n - 1 + 7) % 12) + 1}${m[2].toLowerCase() === 'd' ? 'B' : 'A'}`); }
  m = /^([A-Ha-h])\s*(#|♯|b|♭|is|es|s)?\s*-?\s*(m|min|minor|moll|maj|major|dur)?$/.exec(v);
  if (!m) return null;
  let pc = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 }[m[1].toLowerCase()];
  const acc = m[2] || '';
  if (['#', '♯', 'is'].includes(acc)) pc++; else if (['b', '♭', 'es', 's'].includes(acc)) pc--;
  const q = (m[3] || '').toLowerCase();
  return { pc: (pc + 12) % 12, minor: ['m', 'min', 'minor', 'moll'].includes(q) };
}
/** the key as it would go into the tag (Settings › Keys › format) */
function kFormat(r, mode) {
  const f = (KEYS && KEYS.format) || 'camelot', cam = kCam(r, mode), n = parseInt(cam, 10);
  if (f === 'openkey') return `${((n - 8 + 12) % 12) + 1}${mode === 'moll' ? 'm' : 'd'}`;
  if (f === 'musical') return mode === 'moll' ? ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'][r] : ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][r];
  return cam;
}
/** a key from the tag or rekordbox, as the page shows it: its Camelot code and its name */
function kShow(raw) {
  const k = kParse(raw);
  if (!k) return raw ? esc(raw) : '';
  const mode = k.minor ? 'moll' : 'dur';
  return `<b>${kCam(k.pc, mode)}</b> <span>${esc(kName(k.pc, mode))}</span>`;
}

/* ---------- data ---------- */
async function loadKeys(quiet) {
  if (KEYS_BUSY) return;
  KEYS_BUSY = true;
  if (!quiet && PAGE === 'keys') render();
  try { KEYS = await api('/api/keys', {}); }
  catch (e) { if (!KEYS) KEYS = { error: true, err: e, files: [] }; else toast(errText(e), true); }
  KEYS_BUSY = false;
  if (typeof kcListSoon === 'function' && typeof KCP !== 'undefined' && KCP.data) kcListSoon();   // what it says about drafts is newer than the last look
  if (PAGE === 'keys') render();
}
const kSel = () => KEYS && KEYS.files ? KEYS.files.find(f => f.path === KSEL) || null : null;
/** the key the list and the deck show for a file: its tag's, else the one rekordbox found (`rb`); null when neither has one */
const kShown = f => f.key ? { key: f.cam || f.key, rb: false } : f.rb && f.rb.key ? { key: f.rb.cam || f.rb.key, rb: true } : null;
const kRbOn = () => !!(KEYS && KEYS.rb && KEYS.rb.on);
const kMatches = (f, q) => !q || (f.disp || '').toLowerCase().includes(q);

/* ---------- the page ----------
   One deck (the track, its key and BPM, the waveform and the transport), the list of tracks and the
   tab's editor (Key | Grid & cues in the page head), each made once and moved by render(). Where the
   work area has room (keys.css: a container query on the page body) the list stands on the right of
   the deck and the editor, each scrolling on its own; otherwise all three stack, the list right under
   the transport with its filter and a few rows, foldable once a track is chosen. Only CSS switches
   between the two, so the deck plays on. The bottom player bar steps aside: the deck is the player.
   The list is one stop for Tab (the current row, else the first); ↑ ↓ Home End move in it, Enter and
   Space choose the row (it plays), and focus alone plays nothing. */
/** what a redraw keeps: the focused row (by path), the scroll of the list, of the editor and of the page body (render()
 *  puts that one back before the deck and the editor are in the page again, which cuts it short) */
let K_KEEP = { focus: '', list: null, main: null, body: null };
/** the place to go back to on the direct return to this page (go() in app.js), until the list is drawn */
let K_BACK = null;
/* ---------- what is not saved in rekordbox ---------- */
/** where a file's cue and phrase drafts stand (the server's states, 'wait' while it waits for rekordbox to close):
 *  from the last look at what waits (cues.js KCP, asked again after every change), else from the list as read */
function kDraftOf(f) {
  const data = typeof KCP !== 'undefined' && KCP.data;
  if (!data) return [f.cs || '', f.ps || ''];
  const d = data.files[f.path];
  if (!d) return ['', ''];
  return [d.wait && d.wait.cues ? 'wait' : d.cues, d.wait && d.wait.phr ? 'wait' : d.phr];
}
/** the row's one tag: a choice to make first, then cues, phrases, waiting ('' when nothing is left to save, or where
 *  rekordbox can't be read) */
function kDraftTag(f) {
  if (!kRbOn()) return '';
  const [c, p] = kDraftOf(f);
  return c === 'ask' || p === 'ask' ? 'ask' : c === 'unsaved' ? 'cues' : p === 'unsaved' ? 'phr' : c === 'wait' || p === 'wait' ? 'wait' : '';
}
const kTagHtml = f => { const k = kDraftTag(f); return k ? `<span class="tag tag-warn kp-tag"><span class="tx">${esc(t('keys.rowTag.' + k))}</span></span>` : ''; };
/** which files have a tag: the filter "not saved" draws the list again when it changes */
const kDraftSig = () => KEYS && KEYS.files ? KEYS.files.filter(f => kDraftTag(f)).map(f => f.path).join('\n') : '';
let K_DRAWN = '';
/** the strip over the list: how many tracks of the whole collection are not saved, and what can be done about it */
function kStripHtml() {
  if (!kRbOn() || !KEYS.files.length) return '';
  const rows = KEYS.files.filter(f => kDraftTag(f)).map(kDraftOf);
  const has = (s, ...want) => s.some(x => want.includes(x));
  const off = typeof kcRbOff === 'function' && kcRbOff();
  // switch off: everything counts, it is only kept; else what can be saved, then what asks, then what waits
  let head, act, list = off ? rows : rows.filter(r => has(r, 'unsaved')), of = off ? ['unsaved', 'ask', 'wait'] : ['unsaved'];
  if (list.length) {
    const c = list.some(r => of.includes(r[0])), p = list.some(r => of.includes(r[1]));
    head = c && p ? 'both' : p ? 'phr' : 'cues';
    act = off ? ['kTurnOnRb()', 'keys.save.turnOn'] : ['kSaveAll(this)', 'keys.strip.saveAll'];
  } else if ((list = rows.filter(r => has(r, 'ask'))).length) { head = 'decide'; act = ['kShowUnsaved()', 'keys.strip.show']; }
  else if ((list = rows).length) { head = 'wait'; act = ['kCancelAll()', 'keys.strip.cancel']; }
  else return '';
  return `<div class="note-line ka-strip"><span>${esc(t('keys.strip.' + head))} <button type="button" class="ka-strip-n" onclick="kShowUnsaved()" title="${esc(t('keys.state.unsaved'))}">${esc(tn('keys.list.nTracks', list.length))}</button></span>
    <button type="button" class="btn btn-sm" onclick="${act[0]}">${esc(t(act[1]))}</button></div>`;
}
/** what waits or is not saved changed (cues.js kcPending): the strip and the rows follow without a redraw of the page */
function kPendingPaint() {
  if (PAGE !== 'keys' || !KEYS || !KEYS.files) return;
  if (K_SHOW.has('unsaved') && kDraftSig() !== K_DRAWN) { render(); return; }
  const strip = document.getElementById('ka-strip'); if (strip) strip.innerHTML = kStripHtml();
  const by = new Map(KEYS.files.map(f => [f.path, f]));
  document.querySelectorAll('#kp-list .kp-row[data-path]').forEach(row => {
    const f = by.get(row.dataset.path), slot = row.querySelector('.kp-tagslot'), html = f ? kTagHtml(f) : '';
    if (slot && slot.innerHTML !== html) slot.innerHTML = html;
  });
}
/** the strip's number: exactly the tracks that are not saved, of the whole collection */
function kShowUnsaved() {
  Q = ''; const q = $('#q'); if (q) q.value = '';
  if (typeof kSetSource === 'function') kSetSource('');
  K_SHOW.set(['unsaved']); renderTop();
}
function kTurnOnRb() { if (typeof kcTurnOn === 'function') kcTurnOn(() => { if (typeof kcPending === 'function') kcPending(); loadKeys(true); }); }
/** after Save all or its Undo, Cancel save: the strip, the tags and the open file as they are now */
async function kAfterSave() {
  if (typeof kcPending === 'function') await kcPending();
  if (typeof kcLoad === 'function' && KSEL) await kcLoad(KSEL);
  loadKeys(true);
}
/** Save all: the open file's edit becomes its draft first; then everything that can be saved without losing anything
 *  goes into rekordbox, or waits for it to close */
async function kSaveAll(btn) {
  if (btn) btn.disabled = true;
  try {
    const p = typeof KC !== 'undefined' && KC.path;
    if (p) {
      const f = kcF(p);
      clearTimeout(KC.autoT); KC.autoT = null; KC.autoSay = '';
      await kcFlush(p);
      if (f.pTimer) await kphSend(p); else await f.pSent;
    }
    const r = await api('/api/track/pending', { op: 'save' });
    const first = (r.failed || [])[0];
    const said = [
      r.saved ? tn('keys.strip.saved', r.saved) : '',
      r.waiting ? t('keys.strip.later') : '',
      r.ask ? t('keys.strip.toDecide', { n: I18N.num(r.ask) }) : '',
      first ? first.name + ': ' + errText({ code: first.code, message: first.message, vars: { name: first.name } }) : '',
    ].filter(Boolean).join(' ');
    const undo = r.undo && r.undo.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(r.undo); await kAfterSave(); } } : null;
    if (said) toast(said, !!first, 0, undo);
  } catch (e) { toast(errText(e), true); }
  await kAfterSave();
}
async function kCancelAll() {
  try { await api('/api/track/pending', { op: 'cancel' }); } catch (e) { toast(errText(e), true); }
  await kAfterSave();
}

/* ---------- the list's source, filter and order ---------- */
const kPlNow = () => typeof kPl === 'function' ? kPl() : '';
/** what the source holds and a search keeps: { f } a file of the collection, { r } a track of the rekordbox playlist
 *  that is not one (pages/keysrb.js) */
const kSource = q => kPlNow() ? krbEntries(q) : KEYS.files.filter(f => kMatches(f, q)).map(f => ({ f }));
/** what the list draws: the source, filtered (a track that is not a file of the collection has nothing to go by, so a
 *  filter leaves it out), then sorted */
function kEntries(q) {
  let ents = kSource(q);
  if (K_SHOW.on()) {
    const keep = new Set(K_SHOW.apply(ents.filter(e => e.f).map(e => e.f)));
    ents = ents.filter(e => e.f && keep.has(e.f));
  }
  return K_SORT.apply(ents);
}
const K_SHOW = showFilter({
  id: 'keys', keep: true,
  // the old toggle "Only without cues" is now one of the filters: read once
  from: () => {
    try {
      const on = localStorage.getItem('djhq.keys.nocue') === '1';
      localStorage.removeItem('djhq.keys.nocue');
      return on ? ['nocue'] : null;
    } catch { return null; }
  },
  groups: [
    { options: [
      { id: 'nokey', label: 'keys.state.nokey', tip: 'keys.state.nokeyTip', test: f => !kShown(f) },
      { id: 'differ', label: 'keys.state.differ', tip: 'keys.state.differTip', when: kRbOn, test: f => !!f.differ },
      { id: 'rb', label: 'keys.state.rb', tip: 'keys.state.rbTip', when: kRbOn, test: f => !!(f.rb && f.rb.key) },
      { id: 'norb', label: 'keys.state.norb', tip: 'keys.state.norbTip', when: kRbOn, test: f => !(f.rb && f.rb.key) },
    ] },
    { options: [{ id: 'nocue', label: 'keys.state.nocueOnly', tip: 'keys.state.nocueTip', when: kRbOn, test: f => !(f.rb && f.rb.cues > 0) }] },
    { options: [{ id: 'unsaved', label: 'keys.state.unsaved', when: kRbOn, test: f => !!kDraftTag(f) }] },
  ],
  rows: () => KEYS && KEYS.files ? kSource(Q.trim().toLowerCase()).filter(e => e.f).map(e => e.f) : [],
  changed: () => { if (PAGE === 'keys') render(); },
});
const kEntTrack = e => e.f ? kTrack(e.f) : { title: e.r.title || '', artist: e.r.artist || '' };
/** a key's place on the wheel for sorting: 1A, 1B, 2A … 12B (the file's key, else rekordbox's) */
function kEntKey(e) {
  const k = kParse(e.f ? e.f.key || (e.f.rb && e.f.rb.key) : e.r.key);
  if (!k) return null;
  const mode = k.minor ? 'moll' : 'dur';
  return parseInt(kCam(k.pc, mode), 10) * 2 + (k.minor ? 0 : 1);
}
const K_SORT = listSort({
  id: 'keys', base: { label: 'keys.sort.list' },
  cols: {
    title: { label: 'keys.sort.title', get: e => kEntTrack(e).title },
    artist: { label: 'keys.sort.artist', get: e => kEntTrack(e).artist },
    key: { label: 'keys.sort.key', type: 'num', get: kEntKey },
    bpm: { label: 'keys.sort.bpm', type: 'num', get: e => (e.f ? e.f.rb && e.f.rb.bpm : e.r.bpm) || null },
  },
  changed: () => { if (PAGE === 'keys') render(); },
});
/* ---------- the list's drawn rows ---------- */
// A row is 44 px (keys.css). Only the rows in view and K_OVER above and below are in the page, between two empty blocks
// that keep the list's height, so the scroll bar and End reach the last file of any library.
const K_ROW = 44, K_OVER = 20, K_VIEW = 40;   // K_VIEW: the most rows counted as in view (80 in the page at most)
/** what the list holds: its entries (`kEntries`), the keys of those that can be chosen (`K_NAV`) and where each is,
 *  the list's height as last seen; `sig` and `src` tell a new order and a new search or source */
const K_WIN = { ents: [], keys: [], keyOf: [], at: new Map(), h: 600, sig: '', src: '', reveal: false };
/** a row's key: the file's path, and its turn when a rekordbox playlist holds it more than once */
const kKeyPath = key => String(key).split('\n')[0];
function kWinSet(ents) {
  const seen = new Map();
  K_WIN.ents = ents; K_WIN.keys = []; K_WIN.keyOf = []; K_WIN.at = new Map();
  ents.forEach((e, i) => {
    if (!e.f) return;
    const n = (seen.get(e.f.path) || 0) + 1, key = n > 1 ? e.f.path + '\n' + n : e.f.path;
    seen.set(e.f.path, n);
    K_WIN.keys.push(key); K_WIN.keyOf[i] = key; K_WIN.at.set(key, i);
  });
}
/** the rows to have in the page, [from, to), for a list scrolled to `top` that is `h` high */
function kWinRange(n, top, h) {
  const at = Math.max(0, Math.min(n - 1, Math.floor(top / K_ROW))), view = Math.min(K_VIEW, Math.ceil(h / K_ROW) + 1);
  return [Math.max(0, at - K_OVER), Math.min(n, at + view + K_OVER)];
}
/** a row's place in the whole list: what a screen reader is told, what the drawing and `K_NAV` go by */
const kPlaceAttrs = w => !w ? '' : `${w.key === undefined ? '' : ` data-key="${esc(w.key)}"`} data-i="${w.i}" aria-setsize="${w.n}" aria-posinset="${w.i + 1}"`;
function kWinRows(from, to, tab) {
  const n = K_WIN.ents.length;
  return K_WIN.ents.slice(from, to).map((e, j) => {
    const i = from + j, w = { key: K_WIN.keyOf[i], i, n };
    return e.f ? kRow(e.f, w.key === tab, w) : krbRow(e.r, w);
  }).join('');
}
const kGap = (which, rows) => `<div class="kp-gap kp-gap-${which}" style="height:${rows * K_ROW}px" aria-hidden="true"></div>`;
/** after a scroll or a resize: the rows now in view come, the far ones go; a row that stays keeps its element */
function kWinPaint() {
  const list = document.querySelector('#kp-list');
  const n = K_WIN.ents.length;
  if (!list || !n) return;
  const head = list.querySelector('.kp-gap-top'), end = list.querySelector('.kp-gap-end');
  if (!head || !end) return;
  if (list.clientHeight) K_WIN.h = list.clientHeight;
  const [from, to] = kWinRange(n, list.scrollTop, K_WIN.h);
  let rows = [...list.querySelectorAll('.kp-row')];
  if (rows.length === to - from && rows.length && +rows[0].dataset.i === from) return;
  const held = K_NAV.loc(document.activeElement);
  for (const r of rows) {
    const i = +r.dataset.i;
    if (i >= from && i < to) continue;
    if (r === document.activeElement) K_NAV.held = held;   // the arrows go on from it, and it gets the focus back
    r.remove();
  }
  rows = [...list.querySelectorAll('.kp-row')];
  const a = rows.length ? +rows[0].dataset.i : to, b = rows.length ? +rows[rows.length - 1].dataset.i + 1 : to;
  if (from < a) (rows[0] || end).insertAdjacentHTML('beforebegin', kWinRows(from, a));
  if (to > b) end.insertAdjacentHTML('beforebegin', kWinRows(b, to));
  head.style.height = from * K_ROW + 'px';
  end.style.height = (n - to) * K_ROW + 'px';
  K_NAV.sync();
}
let K_FRAME = 0;
function kWinSchedule() { if (!K_FRAME) K_FRAME = requestAnimationFrame(() => { K_FRAME = 0; kWinPaint(); }); }
window.addEventListener('resize', () => { if (PAGE === 'keys') kWinSchedule(); });
/** the entry at `i` into the list's view: only the list scrolls, never the page */
function kRevealAt(i) {
  const list = document.querySelector('#kp-list');
  if (!list || i === undefined || i < 0) return;
  const top = i * K_ROW, h = list.clientHeight;
  if (h && top < list.scrollTop) list.scrollTop = top;
  else if (h && top + K_ROW > list.scrollTop + h) list.scrollTop = top + K_ROW - h;
  kWinPaint();
}
// ↑ ↓ Page Up, Page Down, Home and End move the focus over the files (nothing plays), Enter chooses (web/listkit.js)
const K_NAV = listNav({
  id: 'keys', root: '#kp-list', keys: () => K_WIN.keys, reveal: key => kRevealAt(K_WIN.at.get(key)),
  enter: key => { kpSelect(kKeyPath(key)); kpRowInView(kKeyPath(key)); },
});

/** the open track's place in the last order that had it: Next and Previous go on from there once a filter drops it */
let K_PLACE = null;
function kPlaceKeep() { if (KSEL && (KP.order || []).includes(KSEL)) K_PLACE = { path: KSEL, order: KP.order }; }
/** the track Next (d = 1) or Previous (d = -1) opens, '' when there is none */
function kpNeighbour(d) {
  const o = KP.order || [], i = o.indexOf(KSEL);
  if (i >= 0) return o[i + d] || '';
  if (K_PLACE && K_PLACE.path === KSEL) {
    const was = K_PLACE.order, now = new Set(o);
    for (let j = was.indexOf(KSEL) + d; j >= 0 && j < was.length; j += d) if (now.has(was[j])) return was[j];
    return '';
  }
  // nothing chosen yet (or never in this list): next starts at the first, previous at the last
  return o[d > 0 ? 0 : o.length - 1] || '';
}

/** the way out of a list that came up empty: the filters off, else back to the whole collection */
function kShowAll() { if (K_SHOW.on()) K_SHOW.clear(); else kShowCollection(); }
function kShowCollection() { if (typeof kSetSource === 'function') kSetSource(''); render(); }

/** the source as a button of its own: the whole collection, or a rekordbox playlist by its path */
const kSrcName = () => { const pl = kPlNow(); return pl ? krbName(pl) || t('krb.group') : t('keys.list.whole'); };
/** its menu: the whole collection, then the group of rekordbox's playlists (pages/keysrb.js) */
function kSrcHtml() {
  const on = !kPlNow();
  return `<button class="menu-item co-opt krb-all${on ? ' checked' : ''}" role="option" aria-selected="${on}" data-src=""><i class="led"></i><span class="nm">${esc(t('keys.list.allTracks'))}</span><span class="n">${I18N.num(KEYS.files.length)}</span></button>${krbGroupHtml()}`;
}
function kSrcBind(m) {
  m.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { closeMenu(); kSetSource(b.dataset.src); render(); });
  m.querySelectorAll('[data-retry]').forEach(b => b.onclick = () => krbRead(true));
}
function kSrcOpen(anchor) {
  const m = showPopover(anchor, `<div class="co-opts" role="listbox" aria-label="${esc(t('keys.list.source'))}">${kSrcHtml()}</div>`, { cls: 'co-inpop ka-showpop' });
  if (!m) return;
  kSrcBind(m);
  m.onkeydown = e => {   // a listbox: Up, Down, Home and End go through its options
    const opts = [...m.querySelectorAll('.co-opt:not(:disabled)')], at = opts.indexOf(document.activeElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : null;
    if (to === null || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !opts.length) return;
    e.preventDefault(); e.stopPropagation();
    opts[(to + opts.length) % opts.length].focus();
  };
  const on = m.querySelector('.checked') || m.querySelector('[data-src]'); if (on) on.focus();
  krbEnsure();
}
/** a file's track: the tag's title and artist, else "Artist - Title" from its name, else the name */
function kTrack(f) {
  if (f.title) return { title: f.title, artist: f.artist || '' };
  const b = (f.base || '').replace(/\.[a-z0-9]{2,5}$/i, ''), m = /^(.+?) - (.+)$/.exec(b);
  return m ? { title: m[2], artist: m[1] } : { title: b, artist: f.artist || '' };
}
/** the key a file comes with: rekordbox's, else the tag's */
const k0 = f => kParse(f.rb && f.rb.key) || kParse(f.key);
PAGES.keys = {
  title: () => t('app.nav.keys'),
  onShow: () => { document.body.classList.add('pg-keys'); if (typeof krbShow === 'function') krbShow(); if (!KEYS || KEYS.error) loadKeys(); else loadKeys(true); kpLoop(); kRbWatch(true); if (typeof kcPending === 'function') kcPending(); },
  onHide: () => { if (typeof kcLeave === 'function') kcLeave(); kRbWatch(false); document.body.classList.remove('pg-keys'); cancelAnimationFrame(KP.raf); KP.raf = 0; if (typeof dlHide === 'function') dlHide(); kpDroneOff(); KP.chordKey = null; kpChordUp(); },
  place: () => K_BACK || { list: kTop('#kp-list'), main: kTop('#kp-mount') },
  placeBack: (place, top) => { K_BACK = place ? { body: top, ...place } : null; kBackApply(); },
  // the tabs sit under the page title: they switch the whole work area
  sub: () => `<div class="seg ka-tabs" role="tablist" aria-label="${esc(t('app.nav.keys'))}" id="ka-tabs">${['key', 'cue'].map(v =>
    `<button role="tab" data-tab="${v}" class="${kpTabNow() === v ? 'on' : ''}" aria-selected="${kpTabNow() === v}" onclick="kpTab('${v}')">${esc(t('keys.tabs.' + v))}</button>`).join('')}</div>`,
  actions: () => `<button class="btn" onclick="loadKeys()" ${KEYS_BUSY ? 'disabled' : ''} title="${esc(t('keys.reloadTip'))}">${KEYS_BUSY ? '<span class="spin ib-scanning"></span>' : icon('refresh')}${esc(t('common.rescan'))}</button>`,
  get search() { return t('keys.search'); },
  body: q => {
    kKeepNow();
    if (!KEYS) return `<div class="table"><div class="empty" role="status"><span class="spin ib-spin"></span><p>${esc(t('keys.st.loading'))}</p></div></div>`;
    if (KEYS.error) return `<div class="table">${emptyHtml({ ico: 'alert', title: esc(t('keys.st.failed')), text: errHtml(KEYS.err),
      acts: `<button class="btn" onclick="loadKeys()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` })}</div>`;
    if (typeof krbFix === 'function') krbFix();   // a playlist that is gone is not the source any more
    const pl = kPlNow();
    // the source filtered and sorted; a rekordbox playlist in its order, its files as rows and the others dimmed in
    // their place (not in the deck's order)
    const ents = kEntries(q);
    const xs = ents.filter(e => e.f).map(e => e.f);
    KP.order = [...new Set(xs.map(f => f.path))];
    // the player goes through the same list: the deck's ◀ ▶, Alt+← / Alt+→ and the queue menu (Alt+↑)
    const byPath = new Map(xs.map(f => [f.path, f]));
    plSetQueue({ paths: KP.order, info: p => { const f = byPath.get(p); if (!f) return null; const k = kTrack(f); return { label: k.title, sub: k.artist }; },
      open: p => { kpSelect(p); kpRowInView(p); } });
    // a new search or source forgets the open track's old place; a new order brings it into view again
    const src = JSON.stringify([q, pl]), sig = JSON.stringify([src, K_SORT.col, K_SORT.dir, K_SHOW.ids()]);
    if (src !== K_WIN.src) { K_WIN.src = src; K_PLACE = null; }
    K_WIN.reveal = sig !== K_WIN.sig;
    K_WIN.sig = sig;
    kPlaceKeep();
    kWinSet(ents);
    const [from, to] = kWinRange(ents.length, K_KEEP.list || 0, K_WIN.h);
    // one stop for Tab: the current row when it is drawn, else the first one that can be chosen
    const drawn = ents.slice(from, to);
    const tab = drawn.some(e => e.f && e.f.path === KSEL) ? KSEL : ((drawn.find(e => e.f) || {}).f || {}).path || '';
    const rows = ents.length ? kGap('top', from) + kWinRows(from, to, tab) + kGap('end', ents.length - to) : '';
    const srcBtn = kRbOn() && typeof kPl === 'function'
      ? `<button type="button" class="btn btn-sm ka-src${pl ? ' on' : ''}" id="ka-src" onclick="kSrcOpen(this)" aria-haspopup="listbox" title="${esc(kSrcName())}">${icon('disc')}<span class="tx">${esc(kSrcName())}</span>${icon('chevronDown')}</button>` : '';
    // rekordbox off on this computer (no database): its filters are off; a database that could not be read: read it again
    const rbErr = KEYS.rb && !KEYS.rb.on && KEYS.rb.error && KEYS.rb.error !== 'rb_db_missing';
    const note = kRbOn() ? '' : rbErr
      ? `<p class="ka-note ka-note-err">${icon('alert')}<span>${esc(t('keys.st.rbFailed'))}</span><a href="#" onclick="loadKeys();return false">${esc(t('keys.st.readAgain'))}</a></p>`
      : `<p class="ka-note faint">${icon('info')}<span>${esc(t('keys.list.rbOff'))}</span></p>`;
    // no files at all, before any search or filter; then a search or a filter that leaves nothing, with the way back
    const plState = pl && typeof krbState === 'function' ? krbState() : '';
    const count = plState || !KEYS.files.length ? '' : listCount({ shown: ents.length, total: pl ? kSource('').length : KEYS.files.length, filter: K_SHOW });
    const empty = plState || (!KEYS.files.length
      ? emptyHtml({ ico: 'folder', title: esc(t('keys.st.noFiles')), acts: `<button class="btn btn-sm" onclick="go('collection')">${icon('folder')}${esc(t('keys.st.openColl'))}</button>` })
      : emptyHtml({ ico: 'search', title: esc(t('keys.st.noMatch')), acts: [
        q ? `<button class="btn btn-sm" onclick="kClearSearch()">${icon('x')}${esc(t('keys.st.clearSearch'))}</button>` : '',
        K_SHOW.on() || pl ? `<button class="btn btn-sm" onclick="kShowAll()">${esc(t('keys.st.showAll'))}</button>` : ''].join('') }));
    const label = esc(t('keys.listLabel'));
    const fold = KP.listFolded && !!KSEL;
    K_DRAWN = K_SHOW.has('unsaved') ? kDraftSig() : '';
    return `<div class="ka${KSEL ? ' has-sel' : ''}${fold ? ' folded' : ''}" id="ka">
      <div class="kp-deck-slot" id="kp-mount-deck"></div>
      <aside class="ka-list" aria-label="${label}">
        <button class="btn btn-sm ka-unfold" onclick="kListFold(false)" aria-expanded="false" aria-controls="kp-list">${icon('chevronDown')}${esc(t('keys.st.unfold'))}</button>
        <div class="ka-list-h"><div class="ka-list-top">${K_SHOW.button({ compact: true })}<button class="btn btn-sm btn-ghost ka-fold" onclick="kListFold(true)" aria-expanded="true" aria-controls="kp-list">${esc(t('keys.st.fold'))}</button></div>
          <div class="ka-list-src">${srcBtn}${K_SORT.select()}</div>
          <div id="ka-sync">${kSyncHtml()}</div>${note}${count}</div>
        <div id="ka-strip">${kStripHtml()}</div>
        <div class="kp-list" id="kp-list"${rows ? ` role="listbox" aria-label="${label}"` : ''}>${rows || empty}</div>
      </aside>
      <div class="kp-main" id="kp-mount"></div>
    </div>`;
  },
  after: () => {
    const mount = $('#kp-mount'), slot = $('#kp-mount-deck');
    if (!mount || !slot) return;
    kpBuild();
    slot.appendChild(KP.deckEl);
    mount.appendChild(KP.el); mount.appendChild(KP.cueEl);
    kpTab(); kpDeck(); kpPaint(); kpWaveFit();
    if (typeof kcRender === 'function') kcRender();
    const list = $('#kp-list');
    if (list) kListWire(list);
    kKeepApply();
    if (typeof krbAfter === 'function') krbAfter();   // the reads a rekordbox playlist as the filter waits for (pages/keysrb.js)
  },
};
function kListWire(list) {
  list.onkeydown = kListKey;
  list.onfocusin = e => { const r = e.target.closest && e.target.closest('.kp-row'); if (r) kRowEntry(r); };   // the row with the focus is the one Tab comes back to
  list.onscroll = kWinSchedule;
}
const kTop = sel => { const e = document.querySelector(sel); return e ? e.scrollTop : null; };
const kPutTop = (sel, v) => { const e = document.querySelector(sel); if (e && v != null) e.scrollTop = v; };
/** before a redraw: what the page had (the focused row, the scroll of the list, the editor and the page body) */
function kKeepNow() {
  const fe = document.activeElement, row = fe && fe.closest && fe.closest('.kp-list .kp-row'), list = kTop('#kp-list');
  K_KEEP = { focus: row ? row.dataset.key : '', list, main: kTop('#kp-mount'), body: list == null ? null : kTop('#page-body') };
}
/** after it: the same scrolls, the focus on the same file while it is still in the list; the chosen row in the list's view
 *  when the page is opened and when the list's order changed */
function kKeepApply() {
  const k = K_KEEP;
  kPutTop('#kp-mount', k.main);
  kPutTop('#page-body', k.body);
  if (k.list != null) kPutTop('#kp-list', k.list);
  if (KSEL && !K_BACK && (k.list == null || K_WIN.reveal)) kpRowInView(KSEL);
  K_WIN.reveal = false;
  kWinPaint();
  if (k.focus && K_WIN.at.has(k.focus)) {
    const row = [...document.querySelectorAll('#kp-list .kp-row')].find(el => el.dataset.key === k.focus);
    if (row) { kRowEntry(row); row.focus({ preventScroll: true }); } else K_NAV.focus(k.focus);
  }
  if (K_WIN.ents.length) K_NAV.sync();
  K_KEEP = { focus: '', list: null, main: null, body: null };
  kBackApply();
}
/** back on the page it was left from: the list, the editor and the page body where they were (once the list is drawn) */
function kBackApply() {
  if (!K_BACK || !document.querySelector('#kp-list')) return;
  const b = K_BACK; K_BACK = null;
  kPutTop('#page-body', b.body); kPutTop('#kp-mount', b.main); kPutTop('#kp-list', b.list);
  kWinPaint();
}
const kRowEl = p => [...document.querySelectorAll('#kp-list .kp-row')].find(el => el.dataset.path === p) || null;
/** the row is the list's one stop for Tab */
function kRowEntry(row) { K_NAV.current(row); K_NAV.sync(); }
/** a file's row into the list's view, drawn first when it was not; it is the Tab stop when the focus is elsewhere */
function kpRowInView(p) {
  const i = K_WIN.ents.findIndex(e => e.f && e.f.path === p);
  if (i < 0) return;
  kRevealAt(i);
  const row = kRowEl(p), list = row && row.closest('.kp-list');
  if (row && p === KSEL && !list.contains(document.activeElement)) kRowEntry(row);
}
/** Space chooses the row with the focus (Enter and the arrows are `K_NAV`'s; Shift with the arrows stays the beat jump) */
function kListKey(e) {
  const row = e.target.closest && e.target.closest('.kp-row');
  if (!row || e.key !== ' ' || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  e.preventDefault(); e.stopPropagation();
  // a button presses itself when Space comes up: once is enough (a second press would pause what just started)
  row.addEventListener('keyup', u => { if (u.key === ' ') { u.preventDefault(); u.stopPropagation(); } }, { once: true });
  if (!e.repeat) { kpSelect(row.dataset.path); kpRowInView(row.dataset.path); }
}
/** fold the list (a narrow window, once a track is chosen): Show track list stays under the transport; the track plays on */
function kListFold(on) {
  KP.listFolded = !!on;
  const ka = $('#ka'); if (ka) ka.classList.toggle('folded', KP.listFolded && !!KSEL);
  if (on) { const b = document.querySelector('.ka-unfold'); if (b) b.focus(); return; }
  if (KSEL) kpRowInView(KSEL);
  kWinPaint();
  const row = (KSEL && kRowEl(KSEL)) || document.querySelector('#kp-list .kp-row:not(.off)');
  if (row) { kRowEntry(row); row.focus({ preventScroll: true }); }
}
/** No matching tracks › Clear search */
function kClearSearch() { Q = ''; const q = $('#q'); if (q) q.value = ''; renderTop(); }

/** while the page is shown: a new copy of rekordbox's database (periodic sync) reloads the list quietly */
let K_RBW = { timer: 0, n: null, s: null };
/** the list's line about rekordbox sync: when the copy was made and Sync now, or that it is off */
function kSyncHtml() {
  const s = K_RBW.s;
  if (!s || !s.db_found || !s.driver) return '';
  const y = s.sync || { min: 0 };
  if (!y.min) return `<p class="ka-sync faint">${icon('disc')}<span>${esc(t('keys.sync.off'))}</span><a href="#" onclick="kSyncSettings();return false">${esc(t('keys.sync.turnOn'))}</a></p>`;
  const when = y.at ? t('keys.sync.at', { time: I18N.time(new Date(y.at)) }) : t('keys.sync.none');
  const err = y.error ? ' · ' + errText({ code: y.error, message: y.error }) : '';
  return `<p class="ka-sync faint${y.error ? ' bad' : ''}" title="${esc(tn('settings.rbx.syncEvery', y.min))}">${icon('disc')}<span>${esc(when + err)}</span><a href="#" onclick="kSyncNow(this);return false">${esc(t('keys.sync.now'))}</a></p>`;
}
function kSyncPaint() { const el = document.getElementById('ka-sync'); if (el) el.innerHTML = kSyncHtml(); }
/** Settings, scrolled to the rekordbox card */
function kSyncSettings() { go('settings'); setTimeout(() => { if (typeof stJump === 'function') stJump('integrations'); }, 300); }
async function kSyncNow(a) {
  a.classList.add('busy');
  try {
    const s = await api('/api/rekordbox', { op: 'sync' });
    K_RBW.s = s; K_RBW.n = s.sync ? s.sync.n : K_RBW.n;
    if (s.sync && s.sync.error) toast(errText({ code: s.sync.error, message: s.sync.error }), true);
    else { toast(t('settings.rbx.synced')); loadKeys(true); }
  } catch (e) { toast(errText(e), true); }
  kSyncPaint();
}
function kRbWatch(on) {
  clearInterval(K_RBW.timer); K_RBW.timer = 0;
  if (!on) return;
  const tick = async () => {
    try {
      const s = await api('/api/rekordbox', { op: 'status' }), n = s && s.sync && s.sync.min ? s.sync.n : null;
      if (K_RBW.n != null && n != null && n !== K_RBW.n && PAGE === 'keys' && !KEYS_BUSY) loadKeys(true);
      K_RBW.n = n; K_RBW.s = s; kSyncPaint();
    } catch { /* headless or no rekordbox: nothing to watch */ }
  };
  tick();
  K_RBW.timer = setInterval(tick, 30000);
}
/** a row of the list: the track (title, artist), its key (`kShown`: the tag's, else rekordbox's with a disc)
 *  and BPM; amber where rekordbox's key differs from the tag's, or where neither has a key; before them a tag while
 *  cues or phrases are not saved in rekordbox (`kDraftTag`).
 *  `tab`: the list's one stop for Tab; `w`: its place in the list (`kPlaceAttrs`); the current track is the selected option */
function kRow(f, tab, w) {
  // the title has the whole first line; the artist, the key and the BPM share the second
  const k = kTrack(f), bpm = f.rb && f.rb.bpm ? `<span class="kp-k kp-bpm tnum" title="${esc(t('keys.list.bpmLbl'))}">${esc(String(Math.round(f.rb.bpm)))}</span>` : '';
  const rbTip = f.rb && f.rb.key ? ' · ' + t('keys.list.rbKey', { key: f.rb.cam || f.rb.key }) : '';
  const shown = kShown(f);
  const key = f.key ? `<span class="kp-k${f.differ ? ' warn' : ''}" title="${esc(t('keys.list.keyLbl') + ' · ' + t('keys.tagTip') + rbTip)}">${esc(f.cam || f.key)}${f.differ ? '<i class="kp-dot"></i>' : ''}</span>`
    : shown ? `<span class="kp-k kp-rbkey" title="${esc(t('keys.list.rbKey', { key: shown.key }) + ' · ' + t('keys.noTagTip'))}">${icon('disc')}${esc(shown.key)}</span>`
    : `<span class="kp-k none" title="${esc(t('keys.noTagTip') + rbTip)}">${esc(t('keys.cmp.none'))}</span>`;
  // a file its cloud drive keeps only online: its key is as of its last read here
  const cloud = f.cloud_only ? `<span class="kp-k kp-cloud" title="${esc(t('common.cloud.label') + ' · ' + t('common.cloud.tip'))}" aria-label="${esc(t('common.cloud.label'))}">${icon('cloud')}</span>` : '';
  const on = f.path === KSEL;
  return `<button class="kp-row${on ? ' on' : ''}" role="option" aria-selected="${on}" tabindex="${tab ? 0 : -1}" data-path="${esc(f.path)}"${kPlaceAttrs(w)} onclick="kpSelect(this.dataset.path)" title="${esc(f.disp || f.base)}">
    ${artTile(f.path, f.pic)}<b class="kp-rt trunc">${esc(k.title)}</b>
    <span class="kp-rs"><span class="trunc">${esc(k.artist || (f.disp || '').split('/').slice(0, -1).join('/'))}</span><span class="kp-tagslot">${kTagHtml(f)}</span><span class="kp-keys">${cloud}${key}${bpm}</span></span></button>`;
}

/** choose a file: it plays, its waveform loads, and the piano goes to its key (rekordbox's, else the tag's) */
function kpSelect(p) {
  const f = KEYS && KEYS.files.find(x => x.path === p);
  if (!f) return;
  const changed = KSEL !== p;
  KSEL = p;
  kPlaceKeep();
  document.querySelectorAll('.kp-row').forEach(el => { const on = el.dataset.path === p; el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); });
  const row = kRowEl(p); if (row && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#kp-list'))) kRowEntry(row);
  const ka = $('#ka'); if (ka) ka.classList.add('has-sel');   // a track is chosen: the list can fold now
  if (changed) {
    const k = kParse(f.rb && f.rb.key) || kParse(f.key);
    if (k) { KP.root = k.pc; KP.mode = k.minor ? 'moll' : 'dur'; kpReDrone(); }
    KP.loop = null;
    kpWaveLoad(p);
    if (typeof kcLoad === 'function') kcLoad(p);
  }
  const tr = kTrack(f);
  playFile(p, tr.title, tr.artist || (f.disp || '').split('/').slice(0, -1).join('/'));
  // a key known from the file: step 2 (happy or sad?) is next; none: start with the home note
  if (changed && !KP.stepSet) KP.step = k0(f) ? '2' : '1';
  kpDeck(); kpPaint(); kpLoop();
}

/* ---------- the deck: what plays, its waveform and its key ---------- */
/** the deck (KP.deckEl), the Key tab (KP.el: the three keys, the piano and the steps) and the
 *  Grid & cues tab (KP.cueEl, filled by cues.js): built once and kept, so the player and the piano
 *  live on while the page redraws; again only when the language changed, so their labels follow. */
function kpBuild() {
  if (KP.el && KP.elLang === I18N.lang) return KP.el;
  if (KP.el) { for (const k of ['el', 'deckEl', 'cueEl']) { if (KP[k]) KP[k].remove(); KP[k] = null; } }
  KP.elLang = I18N.lang;
  const deck = document.createElement('section');
  deck.className = 'card kp-deck'; deck.setAttribute('aria-label', t('keys.deck'));
  deck.innerHTML = `
    <div class="kp-head" id="kp-head"></div>
    <div class="kp-wave" id="kp-wave-box">
      <div class="kp-dwrap"><canvas id="kp-detail" class="kp-detail" aria-hidden="true"></canvas></div>
      <canvas id="kp-over" class="kp-over" role="slider" aria-label="${esc(t('player.seek'))}"></canvas>
      <div class="kp-wave-msg faint" id="kp-wave-msg"></div>
    </div>
    <div class="kp-transport">
      <button class="btn btn-ghost btn-icon" id="kp-back" title="${esc(t('keys.back'))}" aria-label="${esc(t('keys.back'))}">${icon('skipBack')}</button>
      <button class="btn kp-cuebtn" id="kp-cue" aria-pressed="false" title="${esc(t('keys.cue.cueTip'))}">${esc(t('keys.cue.cueBtn'))}</button>
      <button class="btn btn-primary btn-icon kp-play" id="kp-play"></button>
      <button class="btn btn-ghost btn-icon" id="kp-fwd" title="${esc(t('keys.fwd'))}" aria-label="${esc(t('keys.fwd'))}">${icon('skipFwd')}</button>
      <span class="kp-readout tnum" title="${esc(t('keys.readoutTip'))}"><b id="kp-bar"></b><span id="kp-time">0:00 / 0:00</span></span>
      <span class="spacer"></span>
      <span class="kp-thint faint" title="${esc(t('keys.waveHintTip'))}">${esc(t('keys.waveHint'))}</span>
      <span class="kp-wtools">
        <button class="kp-wbtn" id="kp-view" aria-haspopup="menu" title="${esc(t('keys.view.tip'))}">${icon('sliders')}${esc(t('keys.view.label'))}</button>
        <span class="kp-wbtn kp-zoom" title="${esc(t('keys.zoomTip'))}"><button id="kp-zout" aria-label="${esc(t('keys.zoomOut'))}">−</button><span class="tnum" id="kp-zv">12 s</span><button id="kp-zin" aria-label="${esc(t('keys.zoomIn'))}">+</button></span>
      </span>
    </div>
    <div class="kp-cuebar" id="kp-cuebar"></div>`;
  const el = document.createElement('div');
  el.className = 'kp-keytab card';
  el.innerHTML = `
    <section class="kp-compare" id="kp-compare" aria-label="${esc(t('keys.cmp.label'))}"></section>
    <section class="card kp-case" aria-label="${esc(t('keys.piano.label'))}">
      <div class="kp-bar">
        <span class="kp-pill">${esc(t('keys.piano.octave'))}<span class="kp-stepper"><button id="kp-od" title="${esc(t('keys.piano.octDown'))}" aria-label="${esc(t('keys.piano.octDown'))}">−</button><b id="kp-oct" class="tnum">C3</b><button id="kp-ou" title="${esc(t('keys.piano.octUp'))}" aria-label="${esc(t('keys.piano.octUp'))}">+</button></span></span>
        <button class="btn btn-sm" id="kp-sus" aria-pressed="false" title="${esc(t('keys.piano.sustainTip'))} (Tab)">${esc(t('keys.piano.sustain'))}</button>
        <button class="btn btn-sm kp-dronebtn" id="kp-drone" aria-pressed="false" title="${esc(t('keys.piano.droneTip'))} (Q)"><i class="kp-led"></i><span id="kp-drone-l">${esc(t('keys.piano.drone'))}</span></button>
        <label class="kp-pill">${esc(t('keys.piano.volume'))}<input id="kp-vol" type="range" min="0" max="1" step="0.01" value="${KP.vol}"></label>
        <span class="spacer"></span>
        <span class="kp-legend"><span><i class="lg-root"></i>${esc(t('keys.legend.prima'))}</span><span><i class="lg-tri"></i>${esc(t('keys.legend.triad'))}</span><span><i class="lg-mk"></i>${esc(t('keys.legend.marked'))}</span></span>
        <button class="btn btn-sm btn-icon btn-ghost" id="kp-ninfo-b" title="${esc(t('keys.ninfo.btn'))}" aria-label="${esc(t('keys.ninfo.btn'))}" aria-haspopup="dialog">${icon('help')}</button>
      </div>
      <div class="kp-kbs" id="kp-kbs"><div class="kp-kb" id="kp-kb" title="${esc(t('keys.piano.kbTip', kpLetters()))}"><div class="kp-win" id="kp-win"></div></div></div>
    </section>
    <section class="card kp-steps" aria-label="${esc(t('keys.steps.label'))}">
      <div class="kp-stabs" role="tablist" id="kp-stabs"></div>
      <div class="kp-sp" data-step="1" role="tabpanel"><p class="faint">${esc(t('keys.step1.hint'))}</p><div class="kp-roots" id="kp-roots"></div></div>
      <div class="kp-sp" data-step="2" role="tabpanel"><div class="kp-s2"><div class="kp-tri"><button id="kp-dur"></button><button id="kp-moll"></button></div>
        <div class="kp-s2side"><button class="btn btn-sm" id="kp-cmp">${esc(t('keys.step2.compare'))}</button><p class="faint">${esc(t('keys.step2.hint'))}</p></div></div></div>
      <div class="kp-sp" data-step="3" role="tabpanel"><p class="faint" id="kp-pat"></p><div class="kp-gama" id="kp-gama"></div>
        <div class="kp-row2"><button class="btn btn-sm" id="kp-scale">${esc(t('keys.step3.play'))}</button><button class="btn btn-sm" id="kp-cad">${esc(t('keys.step3.cadence'))}</button></div>
        <div class="kp-chords" id="kp-chords"></div></div>
      <div class="kp-sp" data-step="m" role="tabpanel"><div class="kp-helper"><div><p class="faint">${esc(t('keys.marks.hint'))}</p>
        <div class="kp-roots kp-marks" id="kp-marks"></div>
        <div class="kp-row2"><button class="btn btn-sm" id="kp-clr">${esc(t('keys.marks.clear'))}</button></div></div>
        <ul class="kp-fit" id="kp-fit"></ul></div></div>
    </section>`;
  const cue = document.createElement('div');
  cue.className = 'kc'; cue.id = 'kc';
  KP.el = el; KP.deckEl = deck; KP.cueEl = cue;
  // the keyboard
  const kb = el.querySelector('#kp-kb'), whites = [];
  for (let m = K_LO; m <= K_HI; m++) if (!kIsB(m)) whites.push(m);
  KP.whites = whites; KP.keys = {};
  const wp = 100 / whites.length;
  for (let m = K_LO; m <= K_HI; m++) {
    const k = document.createElement('div');
    k.className = kIsB(m) ? 'b' : 'w'; k.dataset.m = m;
    k.innerHTML = '<span class="l"></span><span class="k"></span>';
    if (kIsB(m)) { const wi = whites.indexOf(m - 1) + 1; k.style.left = `calc(${wi * wp}% - ${wp * .33}%)`; k.style.width = wp * .66 + '%'; }
    kb.appendChild(k); KP.keys[m] = k;
  }
  const ptr = {};
  // on the "Not sure?" step a click on a key also marks its note (the computer keys: M)
  const press = m => { kpDown(m); if (KP.step === 'm') { const pc = m % 12; KP.marks.has(pc) ? KP.marks.delete(pc) : KP.marks.add(pc); kpPaint(); } };
  kb.addEventListener('pointerdown', e => { const k = e.target.closest('[data-m]'); if (!k) return; try { kb.setPointerCapture(e.pointerId); } catch {} ptr[e.pointerId] = +k.dataset.m; press(+k.dataset.m); });
  kb.addEventListener('pointermove', e => { if (!(e.pointerId in ptr)) return; const k = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-m]'); if (!k) return; const m = +k.dataset.m; if (m !== ptr[e.pointerId]) { kpUp(ptr[e.pointerId]); ptr[e.pointerId] = m; kpDown(m); } });
  const endP = e => { if (e.pointerId in ptr) { kpUp(ptr[e.pointerId]); delete ptr[e.pointerId]; } };
  kb.addEventListener('pointerup', endP); kb.addEventListener('pointercancel', endP);
  // the piano's controls
  const q = s => el.querySelector(s);
  q('#kp-od').onclick = () => kpOct(KP.oct - 1); q('#kp-ou').onclick = () => kpOct(KP.oct + 1);
  q('#kp-sus').onclick = () => kpSus(!KP.sus);
  q('#kp-drone').onclick = kpDrone;
  q('#kp-vol').oninput = e => { KP.vol = +e.target.value; if (KP.master) KP.master.gain.value = KP.vol; };
  q('#kp-ninfo-b').onclick = e => kpNamesInfo(e.currentTarget);
  q('#kp-stabs').onclick = e => { const b = e.target.closest('[data-step]'); if (b) kpStepTo(b.dataset.step); };
  q('#kp-roots').onclick = e => { const b = e.target.closest('button'); if (b) kpSetRoot([...b.parentNode.children].indexOf(b)); };
  q('#kp-marks').onclick = e => { const b = e.target.closest('button'); if (!b) return; const i = [...b.parentNode.children].indexOf(b); KP.marks.has(i) ? KP.marks.delete(i) : KP.marks.add(i); kpPaint(); };
  q('#kp-fit').onclick = e => { const b = e.target.closest('button[data-r]'); if (!b) return; KP.mode = b.dataset.mode; kpSetRoot(+b.dataset.r); };
  // dur / moll: the whole chord at once, as long as the button is held
  for (const mode of ['dur', 'moll']) {
    const b = q('#kp-' + mode);
    b.addEventListener('pointerdown', e => { if (e.button) return; try { b.setPointerCapture(e.pointerId); } catch {} kpChordDown(mode); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, kpChordUp);
    b.onclick = e => { if (e.detail === 0) kpChordTap(mode); };   // the keyboard's Enter / Space on the button
  }
  q('#kp-cmp').onclick = () => kpSeq([kpTriad(0, 'dur'), kpTriad(0, 'moll')], 1.2);
  q('#kp-clr').onclick = () => { KP.marks.clear(); kpPaint(); };
  q('#kp-scale').onclick = () => { const b = kpBase(); kpSeq([...K_SC[KP.mode], 12].map(i => [b + i]), .32); };
  q('#kp-cad').onclick = () => kpSeq([kpTriad(0), kpTriad(3), kpTriad(4), kpTriad(0)].map(c => [c[0] - 12, ...c]), .7);
  q('#kp-chords').onclick = e => { const b = e.target.closest('button'); if (b) kpSeq([kpTriad(+b.dataset.d)], 1.2); };
  // the deck
  const d = s => deck.querySelector(s);
  d('#kp-play').onclick = e => { e.currentTarget.blur(); kpToggle(); };
  // CUE: held on the pointer it plays as long as it is held (kcCueDown / kcCueUp); the keyboard's Enter / Space on it is a tap
  const cb = d('#kp-cue');
  cb.addEventListener('pointerdown', e => { if (e.button) return; try { cb.setPointerCapture(e.pointerId); } catch {} if (typeof kcCueDown === 'function') kcCueDown(); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cb.addEventListener(ev, () => { if (typeof kcCueUp === 'function') kcCueUp(); });
  cb.onclick = e => { if (e.detail === 0 && typeof kcCueDown === 'function') { kcCueDown(); kcCueUp(); } };
  d('#kp-view').onclick = e => kpViewMenu(e.currentTarget);
  d('#kp-zout').onclick = () => kpZoom(1); d('#kp-zin').onclick = () => kpZoom(-1);
  // the wheel zooms one step per notch; a trackpad's many small events add up to a step
  let wheelSum = 0;
  d('#kp-detail').addEventListener('wheel', e => {
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    e.preventDefault();
    wheelSum += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (Math.abs(wheelSum) >= 80) { kpZoom(wheelSum > 0 ? 1 : -1); wheelSum = 0; }
  }, { passive: false });
  d('#kp-back').onclick = () => kpSeekBy(-10); d('#kp-fwd').onclick = () => kpSeekBy(10);
  kpWaveEvents(d('#kp-over'), d('#kp-detail'));
  new ResizeObserver(() => kpWaveFit()).observe(d('#kp-wave-box'));
  requestAnimationFrame(() => kpOct(KP.oct, true));
  return el;
}

/** the tab shown: Key (the piano) or Grid & cues; the deck and the list stay for both */
const kpTabNow = () => { if (!KP.tab) { try { KP.tab = localStorage.getItem('djhq.keys.tab'); } catch {} } return KP.tab === 'cue' ? 'cue' : 'key'; };
function kpTab(v) {
  if (v) { KP.tab = v; try { localStorage.setItem('djhq.keys.tab', v); } catch {} }
  const now = kpTabNow(), cue = now === 'cue';
  document.querySelectorAll('#ka-tabs [data-tab]').forEach(b => { const on = b.dataset.tab === now; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  if (KP.deckEl) KP.deckEl.classList.toggle('tab-cue', cue);
  if (KP.el) KP.el.hidden = cue;
  if (KP.cueEl) KP.cueEl.hidden = !cue;
  if (cue && typeof ksugAuto === 'function') ksugAuto();
  if (cue && KP.drone) kpDroneOff();   // Q can't stop it on the Cues tab
  kpWaveFit();
}
/** the waveform's look and the cue colours: once-chosen settings, in a menu on the waveform */
/** the Key tab's waveform shows the cues (on by default; the Cues tab always does) */
const kpKeyCues = () => { try { return localStorage.getItem('djhq.keys.keyCues') !== '0'; } catch { return true; } };
function kpKeyCuesSet(on) {
  try { localStorage.setItem('djhq.keys.keyCues', on ? '1' : '0'); } catch {}
  kpDraw();
}
function kpViewMenu(anchor) {
  const ws = kWave(), cv = typeof kcView === 'function' ? kcView() : 'color';
  const setW = async v => { KP.wstyle = v; kpDraw(); if (typeof kcCheckDraw === 'function') kcCheckDraw(true);
    try { DATA = await api('/api/settings', { wave_style: v }); } catch (err) { toast(errText(err), true); } };
  showMenu(anchor, [
    { header: true, label: t('keys.wstyle.label') },
    ...['3band', 'rgb', 'blue'].map(v => ({ label: t('keys.wstyle.' + v), checked: ws === v, onclick: () => setW(v) })),
    '-',
    { header: true, label: t('keys.view.cues') },
    ...['color', 'classic'].map(v => ({ label: t('keys.cue.view.' + v), hint: t('keys.cue.viewTip'), checked: cv === v, onclick: () => kcSetView(v) })),
    '-',
    // an option of its own (on or off), not one of the choices above it
    { label: t('keys.view.keyCues'), hint: t('keys.view.keyCuesTip'), checked: kpKeyCues(), toggle: true, onclick: () => kpKeyCuesSet(!kpKeyCues()) },
  ]);
}
/** the keys of the page, both tabs, in a popover from the deck's ? */
/** the piano's letters as they are set now: the white keys' and the black keys' */
function kpLetters() {
  const black = [1, 3, 6, 8, 10, 13, 15], all = [...Array(18).keys()];
  return { white: all.filter(i => !black.includes(i)).map(i => kbText('note.' + i)).join(' '), black: black.map(i => kbText('note.' + i)).join(' ') };
}
/** the ? list: every key of the page as set now (shortcuts.js), in three groups, each key on its own cap */
function kpHelpHtml() {
  const black = [1, 3, 6, 8, 10, 13, 15], all = [...Array(18).keys()];
  const caps = ids => ids.map(kbKbd).join('');
  const row = (keys, what) => `<dt>${keys}</dt><dd>${what}</dd>`;
  const act = id => row(kbKbd(id), esc(t('shortcuts.act.' + id)));
  const group = (title, rows) => `<section><h5>${esc(title)}</h5><dl>${rows.join('')}</dl></section>`;
  const piano = group(t('shortcuts.help.piano'), [
    `<div class="kp-notes-row">${esc(t('keys.helpWhite'))}<span>${caps(all.filter(i => !black.includes(i)).map(i => 'note.' + i))}</span></div>`,
    `<div class="kp-notes-row">${esc(t('keys.helpBlack'))}<span>${caps(black.map(i => 'note.' + i))}</span></div>`,
    ...['piano.octDown', 'piano.octUp', 'piano.sustain', 'piano.drone', 'piano.rootPrev', 'piano.rootNext', 'piano.rootLast', 'piano.mark', 'piano.dur', 'piano.moll'].map(act)]);
  const player = group(t('shortcuts.help.player'), ['player.toggle', 'player.back', 'player.fwd', 'queue.prev', 'queue.next', 'queue.menu'].map(act));
  const hots = [...Array(8).keys()];
  const cue = group(t('shortcuts.help.cue'), [
    `<div class="kp-notes-row">${esc(t('shortcuts.help.hot'))}<span>${hots.map(i => `<span class="kp-hk"><em>${'ABCDEFGH'[i]}</em>${kbKbd('hot.' + i)}</span>`).join('')}</span></div>`,
    row(kbModKbd(kbGet('mod.hotDel')) + KB_PLUS + '<kbd>…</kbd>', esc(t('shortcuts.help.hotDel'))),
    act('cue.memory'),
    `<div class="kp-notes-row">${esc(t('shortcuts.help.memCall'))}<span>${[...Array(10).keys()].map(i => `<span class="kp-hk"><em>${i + 1}</em>${kbKbd('cue.mem' + (i + 1))}</span>`).join('')}</span></div>`,
    row(kbComboKbd(kbDerived().find(x => x.id === 'memDel').c), esc(t('shortcuts.help.memDel'))),
    ...['cue.cuePoint', 'cue.callPrev', 'cue.callNext', 'cue.loop', 'cue.reloop', 'cue.loop4', 'cue.loop8', 'cue.loop16', 'cue.loop32', 'cue.loopLess', 'cue.loopMore', 'cue.jumpBack', 'cue.jumpFwd', 'cue.jumpLess', 'cue.jumpMore', 'cue.quant', 'cue.tap', 'cue.metro', 'cue.suggest', 'cue.addAll', 'cue.save', 'cue.zoomOut', 'cue.zoomIn'].map(act)]);
  return `<div class="kp-help-cols"><div>${piano}${player}</div><div>${cue}</div></div>`
    + `<button class="btn btn-sm kp-help-edit" onclick="closeMenu();openShortcuts()">${icon('keyboard')}${esc(t('shortcuts.open'))}</button>`;
}
function kpHelp(anchor) {
  showPopover(anchor, `<div class="kp-help"><b class="kp-help-h">${esc(t('keys.helpTitle'))}</b><div class="kp-keys-help">${kpHelpHtml()}</div></div>`, { align: 'right', cls: 'kp-helppop' });
}
/** why notes have different names, and where to choose them (Settings › Keys) */
function kpNamesInfo(anchor) {
  showPopover(anchor, `<div class="kp-ninfo">${th('keys.ninfo.text')}<p><a href="#" onclick="closeMenu();go('settings');return false">${esc(t('keys.ninfo.settings'))}</a></p></div>`, { align: 'right', cls: 'kp-ninfopop' });
}
/** the close-up's width in seconds: 3 … 48 */
const KP_ZOOMS = [0.1, 0.25, 0.5, 1, 2, 3, 6, 12, 24, 48];
/** close zoom (≤ 6 s) draws the fine waveform: one value per millisecond, fetched when first needed */
const KP_FINE_AT = 6;
const kpZoomText = z => (z < 1 ? String(z).replace('.', I18N.lang === 'pl' ? ',' : '.') : String(z)) + ' s';
function kpZoom(d) {
  const i = KP_ZOOMS.indexOf(KP.zoom || 12);
  KP.zoom = KP_ZOOMS[Math.max(0, Math.min(KP_ZOOMS.length - 1, i + d))];
  const v = kq('#kp-zv'); if (v) v.textContent = kpZoomText(KP.zoom);
  if (KP.zoom <= KP_FINE_AT) kpFineLoad();
  kpDraw();
  if (typeof kcRender === 'function' && typeof KC !== 'undefined' && KC.grid) kcRender();
}
async function kpFineLoad() {
  const p = KP.wavePath;
  if (!p || (KP.fine && KP.fine.path === p) || KP.fineBusy === p) return;
  KP.fineBusy = p;
  try {
    const r = await api('/api/peaks/fine', { path: p });
    if (KP.wavePath !== p) return;
    const b = atob(r.bands), u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    KP.fine = { path: p, n: r.n, d: u, step: r.step || 1 };
    if (typeof kcCheckDraw === 'function') kcCheckDraw(true);
    kpDraw();
  } catch (e) {
    // not made (a file over 20 minutes, or unreadable): the normal waveform is drawn, and not asked again
    if (KP.wavePath === p) { KP.fine = { path: p, n: 0, d: null, step: 1, none: e.code || 'error' }; if (typeof kcCheckDraw === 'function') kcCheckDraw(true); }
  } finally { if (KP.fineBusy === p) KP.fineBusy = ''; }
}
/** an element of the deck, the Key tab or the Grid & cues tab (each mounted apart) */
const kq = sel => (KP.deckEl && KP.deckEl.querySelector(sel)) || (KP.el && KP.el.querySelector(sel)) || (KP.cueEl && KP.cueEl.querySelector(sel));
/** the previous / next file of the list as it is shown */
function kpStep(d) {
  const p = kpNeighbour(d);
  if (!p) return;
  kpSelect(p);
  kpRowInView(p);
}

/** the audio element while it plays the chosen file (else null) */
const kpAudio = () => typeof PLAYER !== 'undefined' && PLAYER.audio && PLAYER.path && PLAYER.path === KSEL ? PLAYER.audio : null;
/** the deck's play head, in seconds: what is heard while a loop plays from the decoded file (pages/deckloop.js) */
const kpAt = () => { const a = kpAudio(); return !a ? 0 : typeof dlOn === 'function' && dlOn() ? dlAt() : a.currentTime; };
function kpToggle() { if (!KSEL) return; if (kpAudio()) togglePlay(); else kpSelect(KSEL); }
function kpSeekBy(s) { if (kpAudio()) plSeekTo(kpAt() + s); }
function kpSeek(secs) {
  if (!KSEL) return;
  if (!kpAudio()) { kpSelect(KSEL); const a = PLAYER.audio; a && a.addEventListener('loadedmetadata', () => plSeekTo(secs), { once: true }); return; }
  if (KP.loop && !KP.loop.beats) KP.loop.from = secs;
  else if (typeof kcLeaveLoop === 'function') kcLeaveLoop(secs);
  plSeekTo(secs);
}

/** the track's tempo: rekordbox's, else the grid the Grid & cues tab uses (DJ HQ's or one by hand) */
function kpBpm(f) {
  if (f && f.rb && f.rb.bpm) return f.rb.bpm;
  const g = typeof kcGrid === 'function' && typeof KC !== 'undefined' && KC.path === KSEL ? kcGrid() : null;
  return g ? g.bpm : null;
}
/** the key chip of the deck's head: the tag's key, else rekordbox's with a disc (`kShown`), else "No key" */
function kpKeyChip(f) {
  const shown = kShown(f);
  return f.key ? `<span class="kp-chip${f.differ ? ' warn' : ''}" title="${esc(t('keys.tagTip'))}"><small>${esc(t('keys.list.keyLbl'))}</small>${esc(f.cam || f.key)}</span>`
    : shown ? `<span class="kp-chip kp-rbkey" title="${esc(t('keys.list.rbKey', { key: shown.key }) + ' · ' + t('keys.noTagTip'))}"><small>${esc(t('keys.list.keyLbl'))}</small>${icon('disc')}${esc(shown.key)}</span>`
    : `<span class="kp-chip none" title="${esc(t('keys.noTagTip'))}"><i></i>${esc(t('keys.cmp.none'))}</span>`;
}
/** the deck's head (the track, its key and tempo, its place in the list) and the Key tab's three keys */
function kpDeck() {
  if (!KP.el) return;
  const f = kSel(), head = kq('#kp-head'), cmp = kq('#kp-compare');
  const o = KP.order || [], i = f ? o.indexOf(f.path) : -1;
  const nav = `<span class="kp-nav"><button class="btn btn-sm btn-icon" onclick="kpStep(-1)" title="${esc(t('keys.prevTrack'))} (Alt+←)" aria-label="${esc(t('keys.prevTrack'))}"${kpNeighbour(-1) ? '' : ' disabled'}>${icon('arrowLeft')}</button>`
    + `<span class="kp-pos tnum">${i >= 0 ? `${i + 1} / ${o.length}` : `– / ${o.length}`}</span>`
    + `<button class="btn btn-sm btn-icon" onclick="kpStep(1)" title="${esc(t('keys.nextTrack'))} (Alt+→)" aria-label="${esc(t('keys.nextTrack'))}"${kpNeighbour(1) ? '' : ' disabled'}>${icon('arrowRight')}</button>`
    + `<button class="btn btn-sm btn-icon" onclick="kpHelp(this)" title="${esc(t('keys.helpTitle'))}" aria-label="${esc(t('keys.helpTitle'))}" aria-haspopup="dialog">?</button></span>`;
  if (!f) {
    head.innerHTML = `<div class="kp-title"><b>${KEYS && KEYS.files && KEYS.files.length ? esc(t('keys.st.pick')) : ''}</b></div>${nav}`;
    cmp.innerHTML = '';
    kpPlayBtn();
    return;
  }
  const k = kTrack(f), ini = ((k.artist || k.title).split(/[\s&,.-]+/).filter(Boolean).map(w => w[0]).join('') || '♪').slice(0, 2).toUpperCase();
  const bpm = kpBpm(f);
  head.innerHTML = `<span class="kp-art" aria-hidden="true"><span>${esc(ini)}</span><img src="/api/cover?path=${encodeURIComponent(f.path)}" alt="" onerror="this.remove()"></span>
    <div class="kp-title"><b class="trunc" title="${esc(f.path)}">${esc(k.title)}</b>${k.artist ? `<span class="trunc">${esc(k.artist)}</span>` : ''}${fileNameHtml(shortPath(f.path), { title: f.path, cls: 'kp-path' })}</div>
    <span class="kp-chips">${kpKeyChip(f)}<span class="kp-chip tnum" id="kp-bpmchip"${bpm ? '' : ' hidden'}>${bpm ? `<small>${esc(t('keys.list.bpmLbl'))}</small>` + esc(typeof kcNum === 'function' ? kcNum(bpm) : String(bpm)) : ''}</span></span>${nav}`;
  // the three keys: in the tag, rekordbox's, and the answer found on the piano (with the button that writes it)
  const pick = kFormat(KP.root, KP.mode), pickK = { pc: KP.root, minor: KP.mode === 'moll' };
  const tagK = kParse(f.key), rbK = f.rb ? kParse(f.rb.key) : null;
  const same = (a, b) => !!a && !!b && a.pc === b.pc && a.minor === b.minor;
  const cell = (cls, label, body, extra = '') => `<div class="kp-cell ${cls}"><div class="kp-cbody"><span class="kp-cl">${esc(label)}</span><div class="kp-cv" title="${esc(t('keys.cmp.camelotTip'))}">${body}</div></div>${extra}</div>`;
  const canW = f.can_write, rbOn = KEYS.rb && KEYS.rb.on;
  cmp.innerHTML =
    cell('kp-c-tag', t('keys.cmp.tag'), f.key ? kShow(f.key) + (f.key !== f.cam ? `<small class="faint">${esc(f.key)}</small>` : '') : `<b class="faint">—</b> <span>${esc(t('keys.cmp.noneLong'))}</span>`)
    + cell('kp-c-rb' + (f.differ ? ' warn' : '') + (rbOn ? '' : ' off'), t('keys.cmp.rb'), f.rb && f.rb.key ? kShow(f.rb.key) : `<span class="kp-cnote">${esc(t(rbOn ? 'keys.cmp.rbNone' : 'keys.cmp.rbOffLong'))}</span>`,
      rbK && !same(rbK, tagK) && canW ? `<button class="btn btn-sm" onclick="kpWrite('${esc(f.rb.cam || f.rb.key)}')">${icon('check')}${esc(t('keys.cmp.useRb'))}</button>` : '')
    + cell('kp-c-ear', t('keys.cmp.ear'), `<b>${kCam(KP.root, KP.mode)}</b> <span>${esc(kName(KP.root, KP.mode))}</span>`,
      canW ? (same(pickK, tagK) ? `<span class="kp-same faint">${icon('check')}${esc(t('keys.cmp.inTag'))}</span>`
        : `<button class="btn btn-primary" data-save${kbAria('cue.save')} onclick="kpWrite('${pick}')" title="${esc(t('keys.cmp.writeTip', { key: pick }))}">${icon('tag')}${esc(t('keys.cmp.write', { key: pick }))}${kbKbd('cue.save')}</button>`)
        : `<span class="faint kp-cnote">${esc(t('keys.cmp.cantWrite', { ext: (f.ext || '').toUpperCase() }))}</span>`);
  kpPlayBtn();
  if (typeof kcRender === 'function') kcRender();
}
function kpPlayBtn() {
  if (!KP.el) return;
  const a = kpAudio(), b = kq('#kp-play');
  const on = !!a && !a.paused, v = on ? 'pause' : 'play';
  if (b.dataset.v !== v) { b.dataset.v = v; b.innerHTML = v === 'pause' ? plIcon('pause') : icon('play'); b.title = t(on ? 'common.pause' : 'player.preview') + ' (Space)'; }
  b.disabled = !KSEL;
  const cb = kq('#kp-cue'); if (cb) cb.disabled = !KSEL;
}
async function kpWrite(key) {
  const f = kSel(); if (!f) return;
  try {
    const r = await api('/api/keys/set', { file: f.path, key });
    if (r.unchanged) { toast(t('keys.same', { key: r.key || '' })); return; }
    f.key = r.key; f.cam = r.cam;
    const rk = f.rb && kParse(f.rb.key), k = kParse(r.key);
    f.differ = !!rk && !!k && !(rk.pc === k.pc && rk.minor === k.minor);
    render();
    const refs = r.undo;
    toast(t('keys.saved', { key: r.key, file: f.base }), false, 0, refs && refs.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(refs); loadKeys(true); } } : null);
  } catch (e) { toast(errText(e), true); }
}

/* ---------- the waveform ---------- */
async function kpWaveLoad(p) {
  KP.wave = null; KP.wavePath = p; KP.waveBusy = p; kpWaveFit();
  if ((KP.zoom || 12) <= KP_FINE_AT) kpFineLoad();
  try {
    const r = await api('/api/peaks', { path: p });
    if (KP.wavePath !== p) return;
    const b = atob(r.bands), u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    KP.wave = { n: r.n, dur: r.dur, d: u };
    if (typeof KC !== 'undefined' && KC.path === p) { KC.auto = r.auto || null; kcCompare(); kcRender(); }
  } catch (e) { if (KP.wavePath === p) KP.wave = { error: errText(e) }; }
  if (KP.waveBusy === p) KP.waveBusy = '';
  kpWaveFit();
}
function kpWaveFit() {
  if (!KP.el) return;
  for (const id of ['#kp-over', '#kp-detail']) {
    const c = kq(id), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (r.width && (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr))) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
  }
  KP.overImg = null;
  const msg = kq('#kp-wave-msg');
  msg.textContent = !KSEL ? '' : KP.waveBusy ? t('keys.wave.loading') : KP.wave && KP.wave.error ? t('keys.wave.failed', { msg: KP.wave.error }) : '';
  kpDraw();
}
const KP_COL = { low: '#2f6bff', mid: '#ffa31a', high: '#f4f1ea' };
/** columns [from, to) of the waveform into the rectangle; each a bar up and down from the middle */
/** the waveform style: 3band (low blue, mid orange, high white, like rekordbox's 3Band),
    rgb (one bar coloured by its sound: red bass, green mids, blue highs) or blue (one colour, brighter where it is sharp) */
const kWave = () => KP.wstyle || (DATA && DATA.settings && DATA.settings.wave_style) || '3band';
function kpBars(ctx, w, from, to, x0, x1, H, dim, up) {
  const cols = Math.max(1, Math.round(x1 - x0));
  if (to - from > cols * 1.5) {
    // more bins than pixels: one column per pixel, each the loudest of its bins
    const d = new Uint8Array(cols * 3), per = (to - from) / cols, n = w.n;
    for (let c = 0; c < cols; c++) {
      const i0 = Math.max(0, Math.floor(from + c * per)), i1 = Math.min(n, Math.ceil(from + (c + 1) * per));
      let a = 0, b = 0, h = 0;
      for (let i = i0; i < i1; i++) { const k = i * 3; if (w.d[k] > a) a = w.d[k]; if (w.d[k + 1] > b) b = w.d[k + 1]; if (w.d[k + 2] > h) h = w.d[k + 2]; }
      d[c * 3] = a; d[c * 3 + 1] = b; d[c * 3 + 2] = h;
    }
    w = { n: cols, d }; from = 0; to = cols;
  } else if (to - from < cols / 1.5) {
    // zoomed in, fewer bins than pixels: one column per pixel, eased between neighbouring bins,
    // so the shape flows instead of standing in wide blocks
    const d = new Uint8Array(cols * 3), span = to - from, n = w.n, s = w.d;
    for (let c = 0; c < cols; c++) {
      const p = from + (c + .5) / cols * span - .5, i = Math.floor(p), t = p - i;
      const a = Math.min(n - 1, Math.max(0, i)), b = Math.min(n - 1, Math.max(0, i + 1));
      if (i + 1 < 0 || i >= n) continue;   // before the start / after the end: silence
      const e = t * t * (3 - 2 * t);
      for (let k = 0; k < 3; k++) d[c * 3 + k] = s[a * 3 + k] + (s[b * 3 + k] - s[a * 3 + k]) * e;
    }
    w = { n: cols, d }; from = 0; to = cols;
  }
  // up: bars stand on the bottom edge (the overview); else they grow both ways from the middle
  const d = w.d, span = to - from, cw = (x1 - x0) / span, mid = up ? H : H / 2, style = kWave(), k2 = up ? 1 : 2;
  if (style !== '3band') {
    ctx.globalAlpha = dim ? .38 : 1;
    for (let i = Math.max(0, Math.floor(from)); i < Math.min(w.n, Math.ceil(to)); i++) {
      const lo = d[i * 3], mi = d[i * 3 + 1], hi = d[i * 3 + 2], top = Math.max(lo, mi * .82, hi * .55) / 255;
      const h = Math.max(1, top * mid * .96), x = x0 + (i - from) * cw, bw = Math.max(1, cw - (cw > 3 ? 1 : 0));
      if (style === 'rgb') {
        const m = Math.max(1, lo, mi, hi), k = 255 / m;
        ctx.fillStyle = `rgb(${Math.round(lo * k)},${Math.round(mi * k * .9)},${Math.round(hi * k)})`;
        ctx.fillRect(x, mid - h, bw, h * k2);
      } else {
        ctx.fillStyle = '#1f6fe0'; ctx.fillRect(x, mid - h, bw, h * k2);
        const hh = Math.max(0, h * Math.min(1, hi / 255 * 1.4));
        if (hh > 1) { ctx.fillStyle = '#bfe0ff'; ctx.fillRect(x, up ? mid - hh : mid - hh * .5, bw, up ? hh : hh); }
      }
    }
    ctx.globalAlpha = 1;
    return;
  }
  for (const [band, col, k] of [[0, KP_COL.low, 1], [1, KP_COL.mid, .82], [2, KP_COL.high, .55]]) {
    ctx.fillStyle = col; ctx.globalAlpha = dim ? .38 : 1;
    for (let i = Math.max(0, Math.floor(from)); i < Math.min(w.n, Math.ceil(to)); i++) {
      const v = d[i * 3 + band] / 255 * k, h = Math.max(1, v * mid * .96), x = x0 + (i - from) * cw;
      ctx.fillRect(x, mid - h, Math.max(1, cw - (cw > 3 ? 1 : 0)), h * k2);
    }
  }
  ctx.globalAlpha = 1;
}
/** a loop on a waveform: a light tint, solid edges and a bar along the top (the beat tags keep the bottom), so it shows
 *  on the bright orange bars as well as on the dark background */
function kpLoopBox(ctx, x, w, h, col, dpr, thin) {
  const e = Math.max(1, Math.round((thin ? 1 : 2) * dpr)), bar = Math.round((thin ? 3 : 5) * dpr);
  ctx.fillStyle = col + '30'; ctx.fillRect(x, 0, w, h);
  ctx.fillStyle = col; ctx.fillRect(x, 0, w, bar);
  ctx.fillRect(Math.round(x), 0, e, h); ctx.fillRect(Math.round(x + w) - e, 0, e, h);
}
/** the overview's breathing room, in CSS pixels: the track sits inside it, not on the edges */
const KP_OVER_PAD = { x: 12, top: 8, bottom: 6 };
function kpDraw() {
  if (!KP.el) return;
  const over = kq('#kp-over'), det = kq('#kp-detail'), dpr = window.devicePixelRatio || 1;
  const oc = over.getContext('2d'), dc = det.getContext('2d');
  oc.setTransform(1, 0, 0, 1, 0, 0);
  oc.clearRect(0, 0, over.width, over.height); dc.clearRect(0, 0, det.width, det.height);
  // everything on the overview is drawn into its inner box
  const PX = Math.round(KP_OVER_PAD.x * dpr), PT = Math.round(KP_OVER_PAD.top * dpr), PB = Math.round(KP_OVER_PAD.bottom * dpr);
  const W = Math.max(1, over.width - 2 * PX), H = Math.max(1, over.height - PT - PB);
  oc.translate(PX, PT);
  const w = KP.wave;
  if (!w || !w.n) return;
  const a = kpAudio(), dur = a && isFinite(a.duration) && a.duration > 0 ? a.duration : w.dur;
  const at = KP.scrub != null ? KP.scrub : kpAt();
  const px = W * at / dur, col = at / dur * w.n;
  // overview: played part dimmed, the play head, the loop
  kpBars(oc, w, 0, w.n, 0, W, H, false, true);
  oc.fillStyle = 'rgba(0,0,0,.45)'; oc.fillRect(0, 0, px, H);
  if (KP.loop) kpLoopBox(oc, W * KP.loop.from / dur, Math.max(2, W * KP.loop.len / dur), H, '#ffc21a', window.devicePixelRatio || 1, true);
  oc.fillStyle = '#ff7314'; oc.fillRect(Math.round(px) - 1, 0, 2, H);
  // close-up: 12 s around the play head
  const Z = KP.zoom || 12, DW = det.width, DH = det.height, win = Z / dur * w.n;
  const fine = Z <= KP_FINE_AT && KP.fine && KP.fine.d && KP.fine.path === KP.wavePath ? KP.fine : null;
  // the bars keep clear of the edges: a little room on top, and with the grid shown a band at the
  // bottom for the beat tags (kcDraw draws them DH - tag - 2), so the tags never sit on the waveform
  const tags = typeof kcGrid === 'function' && KC.path === KSEL && !!kcGrid();
  const tagH = Math.max(11, Math.min(15, DH * .1)) * 1.35 + 2;
  const DT = Math.round(6 * dpr), DB = tags ? Math.round(tagH + 4 * dpr) : Math.round(6 * dpr), BH = Math.max(1, DH - DT - DB);
  dc.save(); dc.translate(0, DT);
  if (fine) kpBars(dc, fine, (at * 1000 - Z * 500) / fine.step, (at * 1000 + Z * 500) / fine.step, 0, DW, BH, false);
  else kpBars(dc, w, col - win / 2, col + win / 2, 0, DW, BH, false);
  dc.restore();
  if (typeof kcDraw === 'function') kcDraw(oc, W, H, dc, DW, DH, at * 1000, Z * 1000, dur * 1000);
  oc.setTransform(1, 0, 0, 1, 0, 0);
  if (KP.loop) kpLoopBox(dc, DW / 2 + (KP.loop.from - at) / Z * DW, KP.loop.len / Z * DW, DH, '#ffc21a', dpr);
  dc.fillStyle = 'rgba(0,0,0,.35)'; dc.fillRect(0, 0, DW / 2, DH);
  dc.fillStyle = '#ff7314'; dc.fillRect(Math.round(DW / 2) - 1, 0, 2, DH);
  const s = kq('#kp-time');
  if (s) s.textContent = `${plTime(at)} / ${plTime(dur)}`;
  // where the play head is on the grid, as a player shows it: BAR 64.2
  const bEl = kq('#kp-bar');
  if (bEl) {
    const here = typeof kcGrid === 'function' && KC.path === KSEL && kcGrid() ? kcBeatAt(at * 1000) : null, bar = here && kcBarOf(here);
    const txt = bar ? t('keys.readout', { bar, n: here.n }) : '';
    if (bEl.textContent !== txt) bEl.textContent = txt;
  }
}
function kpWaveEvents(over, det) {
  // the overview's track starts KP_OVER_PAD.x in from each edge
  const frac = (e, c) => { const r = c.getBoundingClientRect(), p = c === over ? KP_OVER_PAD.x : 0; return Math.max(0, Math.min(1, (e.clientX - r.left - p) / Math.max(1, r.width - 2 * p))); };
  const dur = () => { const a = kpAudio(); return a && isFinite(a.duration) && a.duration > 0 ? a.duration : KP.wave && KP.wave.dur || 0; };
  over.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !dur()) return;
    try { over.setPointerCapture(e.pointerId); } catch {}
    KP.scrub = frac(e, over) * dur(); kpDraw();
    const file = KSEL;   // another track opened ends the drag: its play head stays
    const move = ev => { if (KSEL !== file) return up(ev); KP.scrub = frac(ev, over) * dur(); kpDraw(); };
    const up = ev => { over.removeEventListener('pointermove', move); over.removeEventListener('pointerup', up); const s = frac(ev, over) * dur(); KP.scrub = null; if (KSEL === file) kpSeek(s); kpDraw(); };
    over.addEventListener('pointermove', move); over.addEventListener('pointerup', up);
  });
  // the close-up drags like a record: to the left goes forward
  det.addEventListener('pointerdown', e => {
    const a = kpAudio(); if (e.button !== 0 || !a || !dur()) return;
    try { det.setPointerCapture(e.pointerId); } catch {}
    const x0 = e.clientX, t0 = kpAt(), wpx = det.getBoundingClientRect().width, file = KSEL;
    KP.scrub = t0;
    const move = ev => { if (KSEL !== file) return up(); KP.scrub = Math.max(0, Math.min(dur(), t0 - (ev.clientX - x0) / wpx * (KP.zoom || 12))); kpDraw(); };
    const up = () => { det.removeEventListener('pointermove', move); det.removeEventListener('pointerup', up); const s = KP.scrub; KP.scrub = null; if (s != null && KSEL === file) kpSeek(s); };
    det.addEventListener('pointermove', move); det.addEventListener('pointerup', up);
  });
}
/** while the page is shown: the waveform follows the play head, and a loop plays round (pages/deckloop.js; the element
 *  jumps back itself for a file that can't be decoded) */
function kpLoop() {
  if (KP.raf) return;
  const tick = () => {
    if (PAGE !== 'keys') { KP.raf = 0; return; }
    if (typeof dlTick === 'function') dlTick();
    const a = kpAudio();
    if (a && KP.loop && typeof dlOn === 'function' && dlOn()) KP.loop.lastCt = kpAt();
    else if (a && KP.loop) {
      const L = KP.loop, end = L.from + L.len, ct = a.currentTime;
      // a jump (the play head moved far between two frames) that lands outside the loop ends it, except a cue's loop
      // (beats -1) still waiting ahead when the jump stays before it;
      // played into the end (or a shorter loop now behind the play head): back inside the loop
      const jumped = L.lastCt != null && Math.abs(ct - L.lastCt) > .3;
      const ahead = L.beats === -1 && L.lastCt < L.from - .05 && ct < L.from - .05;
      if (jumped && !ahead && (ct < L.from - .05 || ct >= end + .05)) { KP.loop = null; kpDeck(); if (typeof kcRender === 'function') kcRender(); }
      else if (ct >= end) {
        a.currentTime = ct < end + .25 ? L.from : L.from + ((ct - L.from) % L.len);
        if (typeof KC !== 'undefined') KC.next = 0;   // the metronome clicks the loop's first beat again
      }
      if (KP.loop) L.lastCt = a.currentTime;
    }
    if (typeof kcTick === 'function') kcTick();
    kpDraw(); kpPlayBtn();
    KP.raf = requestAnimationFrame(tick);
  };
  KP.raf = requestAnimationFrame(tick);
}

/* ---------- the piano's sound (Web Audio; the track plays in the player's own element) ---------- */
function kpAC() {
  if (!KP.ac) {
    KP.ac = new (window.AudioContext || window.webkitAudioContext)();
    const c = KP.ac.createDynamicsCompressor();
    KP.master = KP.ac.createGain(); KP.master.gain.value = KP.vol;
    KP.master.connect(c); c.connect(KP.ac.destination);
    KP.voices = {}; KP.held = [];
  }
  if (KP.ac.state === 'suspended') KP.ac.resume();
  return KP.ac;
}
const kpHz = m => 440 * 2 ** ((m - 69) / 12);
function kpTone(m, t0, len, hold) {
  const a = kpAC(); t0 = t0 ?? a.currentTime;
  const f = kpHz(m), g = a.createGain(), lp = a.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(Math.min(9000, f * 10), t0); lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 2), t0 + 1.5);
  // hold: sounds until released (a chord held down), settling at a quiet level instead of dying away
  const dec = hold ? Infinity : Math.max(1.2, 5 - (m - 40) * .06);
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(.32, t0 + .006); g.gain.exponentialRampToValueAtTime(.12, t0 + .25);
  if (hold) g.gain.setTargetAtTime(.07, t0 + .25, 1.2); else g.gain.exponentialRampToValueAtTime(.0008, t0 + dec);
  const os = [[1, 1, 'triangle'], [2, .45, 'sine'], [3, .18, 'sine'], [4, .08, 'sine']].map(([h, amp, ty]) => {
    const o = a.createOscillator(), og = a.createGain(); o.type = ty; o.frequency.value = f * h * (1 + .0004 * h * h); og.gain.value = amp;
    o.connect(og); og.connect(lp); o.start(t0); if (!hold) o.stop(t0 + dec + .1); return o;
  });
  lp.connect(g); g.connect(KP.master);
  const v = { g, os, end: t0 + dec };
  if (len) kpRel(v, t0 + len);
  return v;
}
function kpRel(v, t0) { t0 = t0 ?? KP.ac.currentTime; if (t0 >= v.end) return; v.g.gain.cancelScheduledValues(t0); v.g.gain.setTargetAtTime(0, t0, .08); v.os.forEach(o => { try { o.stop(t0 + .6); } catch {} }); }
function kpDown(m) { if (m < K_LO || m > K_HI) return; kpAC(); if (KP.voices[m]) kpRel(KP.voices[m]); KP.voices[m] = kpTone(m); KP.last = m % 12; kpLight(m, true); }
function kpUp(m) { kpLight(m, false); const v = KP.voices && KP.voices[m]; if (!v) return; delete KP.voices[m]; if (KP.sus) KP.held.push(v); else kpRel(v); }
/** a toggle button's look and state */
function kpPress(id, on) { const b = KP.el && kq(id); if (b) { b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); } }
/** Hold note names the note it holds: Hold note A */
function kpDroneLabel() { const l = KP.el && kq('#kp-drone-l'); if (l) l.textContent = KP.drone ? t('keys.piano.droneOn', { note: kPc(KP.root).split('/')[0] }) : t('keys.piano.drone'); }
function kpSus(on) { KP.sus = on; kpPress('#kp-sus', on); if (!on && KP.held) { KP.held.forEach(v => kpRel(v)); KP.held = []; } }
function kpDroneOff() {
  if (!KP.drone) return;
  const d = KP.drone; KP.drone = null;
  d.g.gain.setTargetAtTime(0, KP.ac.currentTime, .15); d.os.forEach(o => o.stop(KP.ac.currentTime + 1));
  if (d.m != null) kpLight(d.m, false);
  kpPress('#kp-drone', false); kpDroneLabel();
}
/** the drone: the home note as the piano plays it (same sound, same height as its key), held until turned off */
function kpDrone() {
  if (KP.drone) return kpDroneOff();
  const a = kpAC(), m = kpBase(), f = kpHz(m), g = a.createGain(), lp = a.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = Math.max(300, f * 4);
  g.gain.setValueAtTime(0, a.currentTime); g.gain.linearRampToValueAtTime(.2, a.currentTime + .08);
  const os = [[1, 1, 'triangle'], [2, .45, 'sine'], [3, .18, 'sine'], [4, .08, 'sine']].map(([h, amp, ty]) => {
    const o = a.createOscillator(), og = a.createGain(); o.type = ty; o.frequency.value = f * h * (1 + .0004 * h * h); og.gain.value = amp;
    o.connect(og); og.connect(lp); o.start(); return o;
  });
  lp.connect(g); g.connect(KP.master);
  KP.drone = { g, os, m };
  kpLight(m, true);
  kpPress('#kp-drone', true); kpDroneLabel();
}
function kpReDrone() { if (KP.drone) { kpDroneOff(); kpDrone(); } }
function kpSeq(chs, step, t0) {
  const a = kpAC(); let at = a.currentTime + .05 + (t0 || 0);
  chs.forEach(c => { c.forEach(m => kpTone(m, at, step * .95)); const ms = (at - a.currentTime) * 1000;
    setTimeout(() => c.forEach(m => kpLight(m, true)), ms); setTimeout(() => c.forEach(m => kpLight(m, false)), ms + step * 900); at += step; });
  return at - a.currentTime;
}
const kpBase = () => 48 + KP.root - (KP.root > 7 ? 12 : 0);
function kpTriad(d, mode = KP.mode) { const s = K_SC[mode], b = kpBase(); return [0, 2, 4].map(i => b + s[(d + i) % 7] + 12 * Math.floor((d + i) / 7)); }
/** the home chord (dur or moll) all at once, held while its button or key is down; with sustain on it rings on like a note */
function kpChordDown(mode) {
  kpChordUp();
  KP.mode = mode; kpPaint();
  const tr = kpTriad(0, mode);
  KP.chord = tr.map(m => ({ m, v: kpTone(m, undefined, undefined, true) }));
  tr.forEach(m => kpLight(m, true));
}
function kpChordUp() {
  const c = KP.chord; if (!c) return;
  KP.chord = null;
  const now = KP.ac.currentTime;
  c.forEach(({ m, v }) => {
    kpLight(m, false);
    if (!KP.sus) return kpRel(v);
    // sustain: it rings on and dies away like a struck chord (a held tone alone would never end)
    v.g.gain.cancelScheduledValues(now); v.g.gain.setTargetAtTime(0, now, 1.4);
    v.os.forEach(o => { try { o.stop(now + 8); } catch {} });
    v.end = now + 8; KP.held.push(v);
  });
}
/** a chord for a moment (Enter or Space on a focused button) */
const kpChordTap = mode => { KP.mode = mode; kpPaint(); kpSeq([kpTriad(0, mode)], 1.2); };
function kpLight(m, on) { KP.keys && KP.keys[m] && KP.keys[m].classList.toggle('on', on); }

/* ---------- the piano's picture ---------- */
/** a key's one name (the style chosen in Settings), the octave on each C; every other name goes into its tooltip */
function kpKeyLabel(m) {
  const pc = m % 12, o = Math.floor(m / 12) - 1, st = kStyle();
  let s = kIsB(m) ? (st === 'us' ? K_SH.us[pc] : K_SH.pl[pc]) : (st === 'pl' ? K_WH.pl : K_WH.us)[pc];
  if (pc === 0) s += '<small>' + o + '</small>';
  return s;
}
function kpKeyTip(m) {
  const pc = m % 12;
  const all = kIsB(m) ? [K_SH.us[pc], K_FL.us[pc], K_SH.pl[pc], K_FL.pl[pc], K_FL.hy[pc]] : [K_WH.us[pc], K_WH.pl[pc]];
  return [...new Set(all)].join(' · ');
}
/** the steps of finding a key: one panel at a time */
const KP_STEPS = ['1', '2', '3', 'm'];
function kpStepTo(s) { KP.step = s; KP.stepSet = true; kpSteps(); }
function kpSteps() {
  const tabs = kq('#kp-stabs');
  if (!tabs) return;
  const now = KP_STEPS.includes(KP.step) ? KP.step : '1', f = kSel(), known = f && k0(f);
  tabs.innerHTML = KP_STEPS.map(s => {
    const done = s === '1' && (known || now !== '1') && now !== '1';
    const n = s === 'm' ? '?' : done ? icon('check') : s;
    return `<button role="tab" data-step="${s}" class="${s === now ? 'on' : ''}${s === 'm' ? ' kp-st-m' : ''}" aria-selected="${s === now}"><i>${n}</i>${esc(t(s === 'm' ? 'keys.steps.mark' : 'keys.steps.s' + s))}</button>`;
  }).join('');
  KP.el.querySelectorAll('.kp-sp').forEach(p => { p.hidden = p.dataset.step !== now; });
  KP.el.classList.toggle('marking', now === 'm');
}
function kpPaint() {
  if (!KP.el) return;
  const q = s => kq(s), n = kNames(), st = kStyle();
  const sc = K_SC[KP.mode].map(i => (i + KP.root) % 12), tri = [sc[2], sc[4]];
  const pcBtn = p => kPc(p) + (n === 'both' && kPc(p, 'pl') !== kPc(p, 'us') ? `<small class="us">${kPc(p, 'us')}</small>` : '');
  q('#kp-roots').innerHTML = [...Array(12).keys()].map(p => `<button class="${p === KP.root ? 'sel' : ''}${sc.includes(p) ? ' in' : ''}">${pcBtn(p)}</button>`).join('');
  q('#kp-marks').innerHTML = [...Array(12).keys()].map(p => `<button class="${KP.marks.has(p) ? 'mk' : ''}">${pcBtn(p)}</button>`).join('');
  for (let m = K_LO; m <= K_HI; m++) {
    const e = KP.keys[m], pc = m % 12;
    e.querySelector('.k').innerHTML = kpKeyLabel(m);
    e.title = kpKeyTip(m);
    e.classList.toggle('in', sc.includes(pc)); e.classList.toggle('root', pc === KP.root); e.classList.toggle('tri', tri.includes(pc)); e.classList.toggle('mk', KP.marks.has(pc));
    const off = m - 12 * (KP.oct + 1);
    e.querySelector('.l').textContent = off >= 0 && off < 18 ? kbText('note.' + off) : '';   // the computer key that plays it (shortcuts.js)
  }
  const wp = 100 / KP.whites.length, lo = 12 * (KP.oct + 1), wi = KP.whites.indexOf(lo), wj = KP.whites.indexOf(Math.min(K_HI, lo + 17));
  const win = q('#kp-win'); win.style.left = wi * wp + '%'; win.style.width = (wj - wi + 1) * wp + '%';
  q('#kp-oct').textContent = 'C' + KP.oct;
  const two = m => n === 'both' ? `${esc(kName(KP.root, m, 'pl'))} <em>· ${esc(kName(KP.root, m, 'us'))}</em>` : esc(kName(KP.root, m));
  // each with its mood, its Camelot code and the three notes of its chord
  const triNotes = m => { const x = kSpell(KP.root, m, st); return `${x[0]} – ${x[2]} – ${x[4]}`; };
  q('#kp-dur').innerHTML = `<b>${two('dur')}</b><span class="f">${esc(t('keys.mood.dur'))} · ${kCam(KP.root, 'dur')} · <em>${esc(triNotes('dur'))}</em></span>${kbKbd('piano.dur')}`;
  q('#kp-moll').innerHTML = `<b>${two('moll')}</b><span class="f">${esc(t('keys.mood.moll'))} · ${kCam(KP.root, 'moll')} · <em>${esc(triNotes('moll'))}</em></span>${kbKbd('piano.moll')}`;
  q('#kp-dur').classList.toggle('sel', KP.mode === 'dur'); q('#kp-moll').classList.toggle('sel', KP.mode === 'moll');
  const g = kSpell(KP.root, KP.mode, st), gu = kSpell(KP.root, KP.mode, 'us'), steps = KP.mode === 'dur' ? [2, 2, 1, 2, 2, 2, 1] : [2, 1, 2, 2, 1, 2, 2];
  q('#kp-pat').textContent = t('keys.step3.pattern', { key: kName(KP.root, KP.mode), steps: steps.join(' ') });
  q('#kp-gama').innerHTML = g.concat(g[0]).map((x, i) => esc(x) + (i < 7 ? `<span>+${steps[i]}</span>` : '')).join('') + (n === 'both' ? `<div class="gus">US: ${esc(gu.concat(gu[0]).join(' '))}</div>` : '');
  // the key's seven chords: the chord's note and its mood (happy, sad, tense)
  q('#kp-chords').innerHTML = g.map((nm, d) => { const tr = kpTriad(d), maj = tr[1] - tr[0] === 4, dim = tr[2] - tr[0] === 6;
    return `<button data-d="${d}" title="${esc(t('keys.step3.chordTip'))}">${esc(nm)}<small>${esc(t('keys.mood.' + (dim ? 'dim' : maj ? 'dur' : 'moll')))}</small></button>`; }).join('');
  kpDroneLabel();
  kpSteps();
  kpFit();
  kpDeck();
}
function kpFit() {
  const fit = kq('#kp-fit');
  if (!KP.marks.size) { fit.innerHTML = `<li class="faint">${esc(t('keys.marks.none'))}</li>`; return; }
  const rows = [];
  for (const mode of ['dur', 'moll']) for (let r = 0; r < 12; r++) { const s = K_SC[mode].map(i => (i + r) % 12); rows.push({ r, mode, hit: [...KP.marks].filter(p => s.includes(p)).length }); }
  rows.sort((a, b) => b.hit - a.hit);
  const best = rows[0].hit, top = rows.filter(x => x.hit === best).slice(0, 10);
  fit.innerHTML = (best < KP.marks.size ? `<li class="faint kp-fit-all">${esc(t('keys.marks.closest', { n: KP.marks.size }))}</li>` : '')
    + top.map(x => `<li><button data-r="${x.r}" data-mode="${x.mode}">${esc(kName(x.r, x.mode))}<span>${kNames() === 'both' ? esc(kName(x.r, x.mode, 'us')) + ' · ' : ''}${kCam(x.r, x.mode)}</span></button></li>`).join('');
}
function kpSetRoot(r) { KP.root = (r + 12) % 12; kpReDrone(); kpPaint(); if (!KP.drone) kpTone(kpBase(), undefined, 1.2); }
function kpOct(o, quiet) {
  KP.oct = Math.max(2, Math.min(4, o)); kpPaint();
  const el = KP.keys[12 * (KP.oct + 1)], kbs = kq('#kp-kbs');
  if (el && kbs) kbs.scrollTo({ left: el.offsetLeft - 40, behavior: quiet ? 'auto' : 'smooth' });
}
/** the computer's letters on the keys are drawn stronger while the piano is played from the keyboard */
function kpTyping() {
  const kb = KP.el && kq('#kp-kb');
  if (!kb) return;
  kb.classList.add('typing');
  clearTimeout(KP.typeT); KP.typeT = setTimeout(() => kb.classList.remove('typing'), 4000);
}

/* keys while the page is shown (shortcuts.js; by default): the piano (A … ', W E T Y U O P), Z / X octave,
   Tab sustain, Q drone, [ ] prima, Enter: the last note is the prima, M marks it, 1 / 2 dur / moll.
   Space and ← → stay the player's (player.js). A held note is known by its physical key (e.code). */
const KP_DOWN = new Map();
document.addEventListener('keydown', e => {
  if (PAGE !== 'keys' || !KP.el || KP.tab === 'cue' || e.isComposing) return;
  const el = document.activeElement, tg = (el && el.tagName) || '';
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tg) && el.type !== 'range' || (el && el.isContentEditable)) return;
  if (document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && TOUR)) return;
  const n = kbNote(e);
  if (n >= 0) { e.preventDefault(); if (KP_DOWN.has(e.code)) return; const m = 12 * (KP.oct + 1) + n; KP_DOWN.set(e.code, m); kpDown(m); kpTyping(); return; }
  const id = kbFind(e, 'piano.');
  if (!id || e.repeat) return;
  if (id === 'piano.sustain' && el && el.closest && el.closest('.kp-deck, .ka-list')) return;   // there Tab goes on to the list and the editor
  if (id === 'piano.rootLast' && (tg === 'BUTTON' || KP.last == null)) return;   // Enter on a button presses the button
  if (id === 'piano.mark' && KP.last == null) return;
  e.preventDefault();
  switch (id) {
    case 'piano.octDown': kpOct(KP.oct - 1); kpTyping(); break;
    case 'piano.octUp': kpOct(KP.oct + 1); kpTyping(); break;
    case 'piano.sustain': kpSus(!KP.sus); break;
    case 'piano.drone': kpDrone(); break;
    case 'piano.rootNext': kpSetRoot(KP.root + 1); break;
    case 'piano.rootPrev': kpSetRoot(KP.root - 1); break;
    case 'piano.rootLast': kpSetRoot(KP.last); break;
    case 'piano.mark': KP.marks.add(KP.last); kpPaint(); break;
    case 'piano.dur': KP.chordKey = e.code; kpChordDown('dur'); break;
    case 'piano.moll': KP.chordKey = e.code; kpChordDown('moll'); break;
  }
});
document.addEventListener('keyup', e => { if (KP.chordKey && e.code === KP.chordKey) { KP.chordKey = null; kpChordUp(); } if (KP_DOWN.has(e.code)) { kpUp(KP_DOWN.get(e.code)); KP_DOWN.delete(e.code); } });
window.addEventListener('blur', () => { KP_DOWN.forEach(m => kpUp(m)); KP_DOWN.clear(); });
