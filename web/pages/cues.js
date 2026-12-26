/* Track analysis, the cue part (loaded after pages/keys.js): hot cues A–H and memory cues (each may
   be a loop), the beat grid (rekordbox's from its analysis, else DJ HQ's guess or one set by hand),
   quantize, beat loops, beat jump and their keys, drawn on the deck's waveform.
   DJ HQ keeps a file's cues as a draft (POST /api/track/cues) until they are saved into rekordbox's
   database (/api/track/rb-write: rekordbox closed, master.db backed up, Undo) or exported as a
   rekordbox xml (/api/track/xml). The grid DJ HQ guessed or one set by hand goes into the xml as
   TEMPO for files rekordbox has not analysed; rekordbox's own grids are only read. */

const KC_HOT = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const KC_DEF = ['#ff376f', '#45acdb', '#7dc13d', '#aa72ff', '#30d26e', '#e0641b', '#305aff', '#c3af04'];
/** the colours a cue can take (rekordbox-like: 16) */
// colours from rekordbox's own cue palette, so they land in rekordbox exactly as chosen
const KC_SWATCH = ['#ff376f', '#ff127b', '#e62828', '#e0641b', '#ff8c00', '#e1aa00', '#c3af04', '#a5e116',
  '#7dc13d', '#30d26e', '#20aaa0', '#00e0ff', '#45acdb', '#305aff', '#aa72ff', '#e600ff'];
const KC_MEM = '#e8373c', KC_CLASSIC = { hot: '#28d24a', mem: '#e8373c', loop: '#ff9a1f' };
const kcView = () => (DATA && DATA.settings && DATA.settings.cue_view) || 'color';
const kcSlotCols = () => (DATA && DATA.settings && Array.isArray(DATA.settings.cue_colors) && DATA.settings.cue_colors.length === 8) ? DATA.settings.cue_colors : KC_DEF;
/** the colour a cue is drawn in: classic (hot green, memory red, loops orange, as on older players) or its own */
function kcColor(c) {
  if (kcView() === 'classic') return c.out ? KC_CLASSIC.loop : c.kind === 'hot' ? KC_CLASSIC.hot : KC_CLASSIC.mem;
  return c.color || (c.kind === 'hot' ? kcSlotCols()[c.slot] : KC_MEM);
}
/** beat jump sizes in beats: 1–32 beats, then 16 and 32 bars (4 and 8 bars are 16 and 32 beats) */
const KC_JUMPS = [1, 2, 4, 8, 16, 32, 64, 128];
const KC_LOOPS = [.25, .5, 1, 2, 4, 8, 16, 32];
const KC_QRES = [.25, .5, 1, 4];
/** "loop = jump": one length for both, a quarter beat up to 32 bars (localStorage djhq.keys.loopjump) */
const KC_LINKED = [.25, .5, 1, 2, 4, 8, 16, 32, 64, 128];
const kcLinked = () => { try { return localStorage.getItem('djhq.keys.loopjump') === '1'; } catch { return false; } };
const kcJumps = () => KC.link ? KC_LINKED : KC_JUMPS;
const kcLoops = () => KC.link ? KC_LINKED : KC_LOOPS;   // a quarter beat, half a beat, a beat, a bar
/** KC: the open file's cue state. quant / qres / jump / loopBeats are remembered for the session.
 *  The autosave's timer and sentence (autoT, autoSay) are the open file's; what DJ HQ knows about each file's
 *  draft and its saves into rekordbox is that file's own record (kcF). */
const KC = { path: null, cues: [], rb: null, hand: null, auto: null, loading: false, loadSeq: 0,
  state: 'none', wait: null, prev: false,
  quant: true, qres: 1, jump: (() => { try { const v = +localStorage.getItem('djhq.keys.jump'); return (kcLinked() ? KC_LINKED : KC_JUMPS).includes(v) ? v : 4; } catch { return 4; } })(), link: kcLinked(), loopBeats: 4, grid: false, drag: false, metro: false, taps: [], next: 0,
  last: null, cuePoint: null, hold: null };
/** more of KC (this file's, session only): `last` the loop that was in play last (the object KP.loop was: Reloop enters it again),
 *  `cuePoint` the CUE button's place in ms (a temporary cue point, not saved anywhere), `hold` the CUE key or button while it is held
 *  ({ code, latched }) */
/** each file's draft and saves, by path, so an answer always lands on the file and the edit it was for:
 *  rev counts the edits made here (one more each), cues are the last edit's; okRev is the newest edit DJ HQ confirmed
 *  as the draft (0: the cues as read), has: DJ HQ holds a draft of the file; timer: the draft waiting its 400 ms;
 *  sent / sentRev: the draft request on its way and its edit; err: why the newest draft request failed (errRev: for
 *  which edit); writing: a save into rekordbox asked for, on its way; autoBusy: the autosave of the file, false,
 *  'draft' (it waits for the draft: nothing has gone to rekordbox, it can still be called off) or 'write' (the
 *  write is on its way); say: the last save's result ({ kind: 'done', undo, rev } or { kind: 'fail', code, why, rev });
 *  as the file was last read: inRb (rekordbox has it), seen (rekordbox's cues then: the check of a save and the base of
 *  a new draft), ask (rekordbox's cues changed too: only the user's own Save writes it). The phrases being edited
 *  have the same (phrases.js): pRev, pOk, pEdit (null: as rekordbox has them) on the analysis pSha, pTimer, pSent /
 *  pSentRev, pErr / pErrRev; pSaving, pFail (why the last save failed), pAsk (rekordbox changed the analysis) */
const KC_F = new Map();
function kcF(p = KC.path) {
  if (!p) return null;
  let f = KC_F.get(p);
  if (!f) KC_F.set(p, f = { rev: 0, cues: null, okRev: 0, has: false, timer: null, sent: null, sentRev: -1, err: null, errRev: -1, writing: false, autoBusy: false, say: null, inRb: false, seen: null, ask: false,
    pRev: 0, pOk: 0, pEdit: null, pSha: '', pTimer: null, pSent: null, pSentRev: -1, pErr: null, pErrRev: -1, pSaving: false, pFail: '', pAsk: false });
  return f;
}
/** edits of this file DJ HQ has not confirmed as its draft yet (waiting, on their way, or failed) */
const kcDirty = f => !!f && !!f.cues && f.rev > f.okRev;

/* ---------- the grid ---------- */
/** the grid used: rekordbox's beats, a hand-set one, or DJ HQ's guess; null when none yet */
function kcGrid() {
  if (KC.hand) return { src: 'hand', bpm: KC.hand.bpm, ms: KC.hand.ms };
  if (KC.rb && KC.rb.grid && KC.rb.grid.length > 1) return { src: 'rb', beats: KC.rb.grid, bpm: KC.rb.grid[0].bpm };
  const g = KC.auto;
  return g ? { src: KC.hand ? 'hand' : 'auto', bpm: g.bpm, ms: g.ms } : null;
}
/** the beat at or before `ms`: its time, length and number in the bar (1–4) */
function kcBeatAt(ms) {
  const g = kcGrid(); if (!g) return null;
  if (g.beats) {
    const b = g.beats; let lo = 0, hi = b.length - 1;
    if (ms <= b[0].ms) { const len = b.length > 1 ? b[1].ms - b[0].ms : 60000 / b[0].bpm; const k = Math.ceil((b[0].ms - ms) / len);
      return { ms: b[0].ms - k * len, len, n: ((b[0].n - 1 - k) % 4 + 4) % 4 + 1 }; }
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].ms <= ms) lo = m; else hi = m - 1; }
    const len = lo + 1 < b.length ? b[lo + 1].ms - b[lo].ms : 60000 / b[lo].bpm;
    if (lo === b.length - 1 && ms > b[lo].ms + len) { const k = Math.floor((ms - b[lo].ms) / len); return { ms: b[lo].ms + k * len, len, n: ((b[lo].n - 1 + k) % 4) + 1 }; }
    return { ms: b[lo].ms, len, n: b[lo].n, i: lo };
  }
  const len = 60000 / g.bpm, k = Math.floor((ms - g.ms) / len);
  return { ms: g.ms + k * len, len, n: ((k % 4) + 4) % 4 + 1 };
}
/** the number of the bar a beat is in (1 = the first whole bar of the track), null before it.
 *  rekordbox's grid: counted along its beats (tempo changes included); a flat grid: from its first
 *  "one" at or after the track's start. */
/** a tempo for the page: 2 decimals, with the language's decimal mark */
const kcNum = v => Number(v).toLocaleString(document.documentElement.lang || undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** rekordbox's beats with the number of the bar each is in (`_bars`, counted once per list) */
function kcBeatBars(bs) { if (!bs._bars) { let k = 0; bs._bars = bs.map(x => (x.n === 1 ? ++k : k)); } return bs._bars; }
function kcBarOf(b) {
  const g = kcGrid(); if (!g || !b) return null;
  const one = b.ms - (b.n - 1) * b.len;
  if (g.beats) {
    const bs = g.beats, last = bs[bs.length - 1];
    kcBeatBars(bs);
    if (b.ms > last.ms + 1) {
      // past rekordbox's last beat: bars of the last tempo, from the first "one" after it
      const nextOne = last.ms + ((5 - last.n) % 4) * b.len, base = bs._bars[bs.length - 1] + (last.n === 1 ? 0 : 1);
      return base + Math.round((one - (last.n === 1 ? last.ms : nextOne)) / (4 * b.len));
    }
    // the beat itself is one of rekordbox's: its bar is counted along them
    let lo = 0, hi = bs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bs[m].ms <= b.ms + 1) lo = m; else hi = m - 1; }
    if (b.ms < bs[0].ms - 1) return null;
    return bs._bars[lo] || null;
  }
  const bar = 4 * b.len, first = g.ms - Math.floor(g.ms / bar) * bar;   // the first "one" at or after 0
  const k = Math.round((one - first) / bar);
  return k >= 0 ? k + 1 : null;
}
/** `ms` moved to the nearest step of the quantize grid (res in beats; 4 = the bar) */
function kcSnap(ms, res = KC.qres) {
  const b = kcBeatAt(ms); if (!b) return ms;
  if (res >= 4) {   // the nearest first beat of a bar
    // rekordbox's grid: the bar's own beats (their times differ by a millisecond here and there), else the beat's length times
    const bs = kcGrid().beats, at = bs && b.i != null ? b.i - (b.n - 1) : -1;
    const start = at >= 0 ? bs[at].ms : b.ms - (b.n - 1) * b.len, next = at >= 0 && at + 4 < bs.length ? bs[at + 4].ms : start + 4 * b.len;
    return Math.max(0, ms - start < (next - start) / 2 ? start : next);
  }
  const step = b.len * res, k = Math.round((ms - b.ms) / step);
  return Math.max(0, b.ms + k * step);
}
const kcQ = ms => KC.quant ? kcSnap(ms) : ms;
/** The grid as a line of beats: `kcBeatPos(ms)` is a time's place on it (beat 0 = rekordbox's first beat, or the hand grid's
 *  `ms`; a fraction is between two beats), `kcBeatMs(pos)` the time of a place. Along rekordbox's list the times of its own
 *  beats are used (they are whole ms, so one beat is 468 ms and the next 469 at 128 BPM); before its first beat the first
 *  beat's length goes on, after its last one the last tempo. Null without a grid. */
function kcBeatPos(ms) {
  const g = kcGrid(); if (!g) return null;
  if (!g.beats) return (ms - g.ms) / (60000 / g.bpm);
  const b = g.beats, last = b.length - 1;
  if (ms <= b[0].ms) return (ms - b[0].ms) / (b[1].ms - b[0].ms);
  if (ms >= b[last].ms) return last + (ms - b[last].ms) / (60000 / b[last].bpm);
  let lo = 0, hi = last;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m].ms <= ms) lo = m; else hi = m; }
  return lo + (ms - b[lo].ms) / (b[lo + 1].ms - b[lo].ms);
}
function kcBeatMs(pos) {
  const g = kcGrid(); if (!g) return null;
  if (!g.beats) return g.ms + pos * (60000 / g.bpm);
  const b = g.beats, last = b.length - 1;
  if (pos <= 0) return b[0].ms + pos * (b[1].ms - b[0].ms);
  if (pos >= last) return b[last].ms + (pos - last) * (60000 / b[last].bpm);
  const i = Math.floor(pos);
  return b[i].ms + (pos - i) * (b[i + 1].ms - b[i].ms);
}
/** a time this close (ms) to a beat is on it: a cue is stored in whole ms, so its beat is up to half a ms away */
const KC_ON_BEAT = 1;
/** `beats` beats after `ms` (before when negative), along the grid: counted from the beat itself when `ms` is on one (to
 *  KC_ON_BEAT), so a loop's end is exactly the beat that many beats on, whatever the beats' lengths in between. Not rounded. */
function kcBeatsFrom(ms, beats) {
  let p = kcBeatPos(ms);
  if (p == null) return ms + beats * 500;
  const r = Math.round(p);
  if (Math.abs(kcBeatMs(r) - ms) <= KC_ON_BEAT) p = r;
  return kcBeatMs(p + beats);
}
/** how many beats a loop from `from` to `out` (ms) is: a whole number (or a 32nd of a beat) when its end is that many beats
 *  on to within KC_LOOP_TOL ms, which is what a loop stored in whole ms is, else the length as it is, to 3 decimals; null
 *  without a grid */
const KC_LOOP_TOL = 1.5;
function kcLoopBeats(from, out) {
  if (kcBeatPos(from) == null) return null;
  const f = kcBeatPos(out) - kcBeatPos(from), n = Math.round(f * 32) / 32;
  return n > 0 && Math.abs(kcBeatsFrom(from, n) - out) <= KC_LOOP_TOL ? n : Math.round(f * 1000) / 1000;
}

/* ---------- loading and keeping ---------- */
async function kcLoad(p) {
  if (p !== KSEL) return;
  const det = typeof kq === 'function' && kq('#kp-detail');
  if (det && !det._kcDrag) {
    det._kcDrag = true; kcGridDrag(det);
    det.addEventListener('contextmenu', e => { if (kcPhraseMenu(det, e.clientX, e.clientY)) e.preventDefault(); });
  }
  const f = kcF(p);
  if (KC.path !== p) {
    // another file: what the last one still had to send goes now (it is that file's, whatever opens next). Answers for
    // the last file land in its own record.
    kcLeave();
    KC.state = 'none'; KC.wait = null; KC.prev = false;
    if (!f.writing && !f.autoBusy) f.say = null;   // a file opened anew starts with no old result in its bar
    // the waveform's request brings this file's detected grid; until then no grid of the last file
    KC.cues = []; KC.rb = null; KC.hand = null; KC.cmp = null; KC.phr = 1; KC.plen = null;
    KC.last = null; KC.cuePoint = null; KC.hold = null;   // no loop, no cue point yet on a file opened anew
  }
  KC.path = p;
  if (KP.wavePath !== p || !KP.wave) KC.auto = null;
  const seq = ++KC.loadSeq;
  KC.loading = true; kcRender();
  try {
    const r = await api('/api/track', { path: p });
    if (KC.path !== p || KC.loadSeq !== seq) return;   // another file, or a newer read of this one
    // the list's toggle "Only without cues" counts the cues rekordbox has: what this read found is the newest (the list is drawn again with its next redraw)
    const lf = typeof KEYS === 'object' && KEYS && KEYS.files ? KEYS.files.find(x => x.path === p) : null;
    if (lf && lf.rb && r.rb && r.rb.in_rb && Array.isArray(r.rb.cues)) lf.rb.cues = r.rb.cues.length;
    KC.rb = r.rb; KC.state = r.state || 'none'; KC.wait = r.wait || null; KC.prev = !!r.prev;
    f.inRb = !!(r.rb && r.rb.in_rb && !r.rb.error); f.ask = r.state === 'ask';
    // `seen` is the rekordbox state the cues on screen were edited from: a newer read never becomes the base of an
    // older edit; a file rekordbox doesn't have starts from none, one that can't be read from nothing known
    if (!kcDirty(f)) f.seen = f.inRb ? (r.rb.cues || []).map(c => ({ ...c })) : r.rb && !r.rb.error ? [] : null;
    else if (f.inRb && !f.seen) f.seen = [];
    KC.hand = r.grid; KC.cmp = null; KC.phr = Number.isInteger(r.phrase_bar) ? r.phrase_bar : 1; KC.plen = KC_BAR_PHRASES.includes(r.phrase_len) && r.phrase_len > 0 ? r.phrase_len : null;
    // an edit DJ HQ has not confirmed yet is newer than anything a read brings (the read may even come before the
    // draft request it overtook): the edit stays. Else the draft DJ HQ holds, or rekordbox's cues.
    if (kcDirty(f)) KC.cues = f.cues.map(c => ({ ...c }));
    else { KC.cues = r.cues ? r.cues : (r.rb && r.rb.cues || []).map(c => ({ ...c })); f.has = !!r.cues; f.okRev = f.rev; }
    if (typeof kphLoad === 'function') kphLoad(p, r);
  } catch (e) {
    if (KC.path !== p || KC.loadSeq !== seq) return;
    KC.rb = { error: e.code || 'rb_db_unreadable', cues: [] };
    if (kcDirty(f)) KC.cues = f.cues.map(c => ({ ...c }));
  }
  KC.loading = false; kcCueInit(); kcCompare(); kcRender(); kpDraw();
  kcPollSoon();
}
/** the open file is left (another one opened, or the page): the draft still waiting its 400 ms goes now, and so does a
 *  change autosave has not sent to rekordbox yet */
function kcLeave() {
  const p = KC.path, f = p && KC_F.get(p);
  if (!f) return;
  if (f.timer) kcSend(p);
  if (f.pTimer) kphSend(p);
  if (KC.autoT) { clearTimeout(KC.autoT); KC.autoT = null; KC.autoSay = ''; kcAutoRun(p); }
}
/** rekordbox's grid against the one DJ HQ detected: how far apart they are (tempo, and where the
 *  beats fall in the middle of the track). Which is right is for the ear: no measure here settles it. */
function kcCompare() {
  const rb = KC.rb && KC.rb.grid, a = KC.auto;
  if (!rb || rb.length < 16 || !a) { KC.cmp = null; return; }
  const mid = rb[Math.floor(rb.length / 2)], len = 60000 / a.bpm;
  let d = ((mid.ms - a.ms) % len + len) % len; if (d > len / 2) d -= len;   // rekordbox's beat after DJ HQ's: d > 0
  const db = a.bpm - mid.bpm;
  KC.cmp = Math.abs(d) >= 8 || Math.abs(db) >= .05 ? { auto: { bpm: a.bpm, ms: a.ms }, ms: Math.round(-d), bpm: Math.round(db * 100) / 100 } : null;
}
function kcDiffText(c) {
  const parts = [];
  if (Math.abs(c.bpm) >= .05) parts.push(t('keys.grid.diffBpm', { bpm: kcNum(c.auto.bpm) }));
  if (Math.abs(c.ms) >= 8) parts.push(t(c.ms < 0 ? 'keys.grid.diffEarly' : 'keys.grid.diffLate', { ms: Math.abs(c.ms) }));
  return t('keys.grid.diff', { what: parts.join(', ') });
}
function kcUseAuto() { const c = KC.cmp; if (c && c.auto) kcSetGrid({ ...c.auto }); }
/** an edit of the open file: it becomes the file's newest edit, kept as the draft in DJ HQ 400 ms after the last one
 *  (each file its own timer, so a change of file within that time keeps both) */
function kcKeep(ms = 400) {
  const p = KC.path; if (!p) return;
  const f = kcF(p);
  f.rev++; f.cues = KC.cues.map(c => ({ ...c }));
  clearTimeout(f.timer);
  f.timer = setTimeout(() => kcSend(p), ms);
}
/** send the file's newest edit as its draft now, after the file's draft request still on its way (one at a time, in
 *  the order of the edits, so an older answer never comes after a newer one). The answer confirms that edit (never a
 *  newer one); a failure stays in the bar only while no newer edit is confirmed, the edit stays and Try again sends
 *  it once more. Resolves true when the edit it sent is confirmed. */
function kcSend(p) {
  const f = kcF(p);
  clearTimeout(f.timer); f.timer = null;
  if (!f.cues) return Promise.resolve(true);
  const rev = f.rev, cues = f.cues.map(c => ({ ...c }));
  const sent = (f.sent || Promise.resolve()).then(() => f.wrote).then(() => api('/api/track/cues', { path: p, cues, base: f.seen })).then(() => {
    if (rev > f.okRev) f.okRev = rev;
    f.has = true;
    kcListSoon();
    const was = !!f.err;
    if (f.err && rev >= f.errRev) f.err = null;
    return [true, was];
  }, e => {
    if (rev > f.okRev) { f.err = errText(e); f.errRev = rev; }
    return [false, true];
  }).then(([ok, show]) => {
    if (f.sent === sent) { f.sent = null; f.sentRev = -1; }
    if (KC.path === p && (show || (f.say && f.say.kind === 'fail'))) kcRender();
    return ok;
  });
  f.sent = sent; f.sentRev = rev;
  return sent;
}
/** a write of the file's cues into rekordbox. Until it answers no draft of the file goes: an edit made meanwhile was made
 *  on the cues being written, which are its base once they are in rekordbox */
async function kcWrite(f, body) {
  let done;
  f.wrote = new Promise(r => { done = r; });
  f.writingCues = body.cues;
  try {
    const r = await api('/api/track/rb-write', body);
    if (!(r && r.waiting)) f.seen = body.cues;   // what rekordbox holds now, the check of this file's next save
    return r;
  } finally { f.wrote = null; done(); }
}
/** the file's newest edit confirmed as its draft before anything else needs it (a save into rekordbox, the xml):
 *  a waiting draft goes now, one on its way is waited for; resolves true when the newest edit is confirmed */
function kcFlush(p) {
  const f = kcF(p);
  if (!kcDirty(f)) return Promise.resolve(true);
  if (!f.timer && f.sent && f.sentRev === f.rev) return f.sent;
  return kcSend(p);
}
/** every edit still waiting its moment goes now: the window closes or the app quits, and waits for this (src/main.ts) */
function flushEdits() {
  const sent = [];
  if (KC.autoT) { clearTimeout(KC.autoT); KC.autoT = null; KC.autoSay = ''; sent.push(kcAutoRun(KC.path)); }
  for (const [p, f] of KC_F) {
    const next = kcFlush(p);
    // a save on its way holds the draft back (kcWrite), and may wait long for its turn: the edit goes now as well
    sent.push(f.wrote && kcDirty(f) ? api('/api/track/cues', { path: p, cues: f.cues, base: f.writingCues }).catch(() => {}) : next);
    if (f.pTimer) sent.push(kphSend(p)); else if (f.pSent) sent.push(f.pSent);
  }
  return Promise.all(sent).then(() => true);
}
/** the page goes (a reload): no answer can be waited for, so what DJ HQ has not confirmed is posted as it is, in a
 *  request that outlives the page */
function kcPagehide() {
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  for (const [p, f] of KC_F) {
    if (kcDirty(f)) post('/api/track/cues', { path: p, cues: f.cues, base: f.wrote ? f.writingCues : f.seen });
    if (f.pRev > f.pOk) post('/api/track/phrase-draft', { path: p, edits: f.pEdit, sha: f.pSha });
  }
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', kcPagehide);
const kcSort = () => KC.cues.sort((a, b) => a.ms - b.ms);
function kcChanged() { kcSort(); const f = kcF(); if (f) f.say = null; KC.prev = false; kcKeep(); kcRender(); kpDraw(); kcAutoSoon(); }
/* autosave (Settings › Save cues into rekordbox by themselves): a moment after the last change, or as soon as the file
   is left, the file's cues go into rekordbox as Save does, without a toast; Undo stays in the history. rekordbox open:
   they wait on the server and are written after it closes. Only files rekordbox has, never one whose cues changed in
   rekordbox too, and never the removal of every cue: those two are the user's to choose. */
const kcAutoOn = () => !!(DATA && DATA.settings && DATA.settings.cue_autosave);
/** the rekordbox connection is off: nothing is written, drafts stay */
const kcRbOff = () => !!(DATA && DATA.rb && DATA.rb.on === false);
/** what autosave must leave alone: nothing to do, or `cues` would remove all rekordbox has */
const kcAutoSkip = (cues, seen) => kcSameCues(cues, seen || []) || (!cues.length && !!(seen && seen.length));
function kcAutoSoon(ms = 1500) {
  clearTimeout(KC.autoT); KC.autoT = null;
  const f = kcF();
  if (!kcAutoOn() || kcRbOff() || !f || KC.loading || f.writing) return;
  const rb = KC.rb || {};
  if (rb.error || !rb.in_rb || KC.state === 'ask' || kcAutoSkip(KC.cues, rb.cues)) { if (KC.autoSay) { KC.autoSay = ''; kcRender(); } return; }
  const p = KC.path;
  KC.autoSay = 'soon';
  KC.autoT = setTimeout(() => kcAutoRun(p), ms);
}
/** the autosave of a file, open or just left (then its newest edit and what rekordbox held are in its record). Its own
 *  record says whether a save of this file is on its way: another file's save never holds it up. Edits made while it
 *  saves are kept and saved once more when it answers. The draft goes first; turned off meanwhile: called off. */
async function kcAutoRun(p) {
  const open = () => p === KC.path;
  if (open()) KC.autoT = null;
  const f = kcF(p);
  const quiet = () => { if (open() && KC.autoSay) { KC.autoSay = ''; kcRender(); } };
  if (f.autoBusy || f.writing) return;   // its answer starts the next one when edits came meanwhile
  if (open() && KC.loading) { quiet(); return; }
  const list = open() ? KC.cues : f.cues;
  if (!kcAutoOn() || kcRbOff() || !f.inRb || f.ask || !list || kcAutoSkip(list, f.seen)) { quiet(); return; }
  const rev = f.rev, cues = list.map(c => ({ ...c })), seen = f.seen;
  f.autoBusy = 'draft'; f.say = null;
  if (open()) { KC.autoSay = 'saving'; kcRender(); }
  try {
    await kcFlush(p);   // the draft first: rekordbox and DJ HQ get the same edit
    // asked again now, right before anything goes to rekordbox: the consent and the edit
    if (!kcAutoOn() || f.rev !== rev) {
      f.autoBusy = false;
      if (open()) { KC.autoSay = ''; if (kcAutoOn()) kcAutoSoon(); else kcRender(); } else if (kcAutoOn()) kcAutoRun(p);
      return;
    }
    f.autoBusy = 'write';
    const r = await kcWrite(f, { path: p, cues, seen, wait: true });
    f.autoBusy = false;
    f.say = r && (r.unchanged || r.waiting) ? null : { kind: 'done', undo: r && r.undo && r.undo.length ? r.undo : null, rev };
    await kcSaved(p, rev);
  } catch (e) {
    f.autoBusy = false;
    if (e.code === 'rb_cues_changed') { f.ask = true; f.say = null; } else f.say = { kind: 'fail', code: e.code || '', why: errText(e), rev };
    if (!open()) return;
    KC.autoSay = '';
    if (e.code === 'rb_cues_changed') await kcLoad(p); else kcRender();
  }
}
/** after a write (or a wait) of edit `rev`: the open file is read again (edits newer than the save stay, kcLoad); one
 *  that was edited meanwhile is saved once more */
async function kcSaved(p, rev) {
  const f = kcF(p);
  kcListSoon();
  if (p === KC.path) {
    KC.autoSay = '';
    await kcLoad(p);
    if (KC.path !== p) return;
    kcRender();
    if (f.rev !== rev) kcAutoSoon();
  } else if (f.rev !== rev && kcAutoOn()) {
    // only whether it asks: the newer edit's base stays the cues just written
    try { const r = await api('/api/track', { path: p }); f.ask = r.state === 'ask'; } catch { return; }
    kcAutoRun(p);
  }
  kcPollSoon();
}
/** a file's cues and grid can be changed once they have loaded (else the loaded ones would be lost) */
const kcReady = () => !!(KSEL && KC.path === KSEL && !KC.loading);
const kcNow = () => kpAt() * 1000;
const kcSameCues = (a, b) => JSON.stringify(kcNorm(a)) === JSON.stringify(kcNorm(b));
const kcRbSame = () => !!(KC.rb && KC.rb.in_rb) && kcSameCues(KC.cues, KC.rb.cues || []);
/** what makes a cue the same as rekordbox's (the server's `cueSig`): pad, place, loop, comment and palette colour */
const kcNorm = l => l.map(c => [c.kind, c.kind === 'hot' ? c.slot : -1, Math.round(c.ms), c.out ? Math.round(c.out) : 0, c.active && c.out ? 1 : 0, (c.comment || '').trim(), kcColIdx(c)])
  .sort((a, b) => a[2] - b[2] || a[1] - b[1]);
/** the place in rekordbox's palette (/api/keys `palette`) nearest a #rrggbb colour (the server's `rbColorIndex`) */
function kcPalIdx(hex) {
  const pal = typeof KEYS === 'object' && KEYS && KEYS.palette;
  if (!pal) return String(hex).toLowerCase();
  const rgb = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = 1, bd = Infinity;
  for (const [i, h] of Object.entries(pal)) { const [x, y, z] = rgb(h), d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2; if (d < bd) { bd = d; best = Number(i); } }
  return best;
}
/** a cue's colour as rekordbox would hold it: a hot cue without any colour has its pad's */
const kcColIdx = c => c.color ? kcPalIdx(c.color) : c.rb_color ? c.rb_color[1] : c.kind === 'hot' ? kcPalIdx(kcSlotCols()[c.slot ?? 0]) : 0;
/** what differs from rekordbox's cues, for the save bar: "New: H Changed: A Deleted: memory cue 1:02.0" (a hot cue is
 *  its letter; after four names, how many more) */
function kcDiffCues() {
  const mine = KC.cues, theirs = (KC.rb && KC.rb.cues) || [];
  const key = c => c.kind === 'hot' ? 'h' + c.slot : 'm' + Math.round(c.ms);
  const name = c => c.kind === 'hot' ? KC_HOT[c.slot] : t('keys.save.memName', { time: kcTime(c.ms) });
  const left = new Map();
  for (const c of theirs) left.set(key(c), [...(left.get(key(c)) || []), c]);
  const added = [], changed = [];
  for (const c of [...mine].sort((a, b) => (a.kind === 'hot' ? 0 : 1) - (b.kind === 'hot' ? 0 : 1) || (a.slot ?? 0) - (b.slot ?? 0) || a.ms - b.ms)) {
    const old = (left.get(key(c)) || []).shift();
    if (!old) added.push(c); else if (!kcSameCues([c], [old])) changed.push(c);
  }
  const gone = [...left.values()].flat();
  const list = l => l.slice(0, 4).map(name).join(', ') + (l.length > 4 ? ' ' + t('keys.save.more', { n: I18N.num(l.length - 4) }) : '');
  return [
    added.length ? t(added.length === 1 && added[0].kind === 'hot' ? 'keys.save.newOne' : 'keys.save.new', { list: list(added) }) : '',
    changed.length ? t('keys.save.changed', { list: list(changed) }) : '',
    gone.length ? t('keys.save.deleted', { list: list(gone) }) : '',
  ].filter(Boolean).join(' ');
}

/* ---------- what changes without this page ---------- */
/* A save that waited is written after rekordbox closes, and rekordbox itself changes cues. While anything waits or is
   not saved, the page asks every 15 s and when the window gets the focus; `data` is the last answer of
   /api/track/pending, which the list's strip and tags read too (keys.js). */
const KCP = { timer: 0, soon: 0, data: null };
const kcPollWanted = () => !!((KCP.data && (KCP.data.wait || KCP.data.unsaved || KCP.data.ask)) || (KC.path && (KC.wait || (KC.rb && KC.rb.in_rb && !kcRbSame()) || (typeof kphDirty === 'function' && kphDirty()))));
function kcPollSoon() {
  clearTimeout(KCP.timer); KCP.timer = 0;
  if (kcPollWanted()) KCP.timer = setTimeout(kcPending, 15000);
}
/** the list's strip and tags right after a change made here (the open file is not read again) */
function kcListSoon() {
  clearTimeout(KCP.soon);
  KCP.soon = setTimeout(async () => {
    if (typeof PAGE !== 'string' || PAGE !== 'keys') return;
    let r = null;
    try { r = await api('/api/track/pending', { op: 'state' }); } catch { /* the next look */ }
    if (r && r.files) { KCP.data = r; if (typeof kPendingPaint === 'function') kPendingPaint(); }
    kcPollSoon();
  }, 100);
}
/** look again: what the list shows follows, and the open file is read again when it no longer is as shown */
async function kcPending() {
  clearTimeout(KCP.timer); KCP.timer = 0;
  if (typeof PAGE !== 'string' || PAGE !== 'keys') return;
  let r = null;
  try { r = await api('/api/track/pending', { op: 'state' }); } catch { /* the next look */ }
  if (r && r.files) {
    const before = KCP.data && KC.path ? KCP.data.files[KC.path] : null;
    KCP.data = r;
    if (typeof kPendingPaint === 'function') kPendingPaint();
    const p = KC.path, f = p && KC_F.get(p);
    if (f && KSEL === p && !KC.loading && !f.writing && !f.autoBusy) {
      const e = r.files[p] || null, w = e && e.wait;
      const moved = !!(KC.wait && (KC.wait.cues || KC.wait.phr)) !== !!(w && (w.cues || w.phr));
      // rekordbox changed under what is shown: it asks now, or what was not saved at the last look no longer is
      const changed = !kcDirty(f) && !(f.pRev > f.pOk) && ((!!e && ((e.cues === 'ask' && KC.state !== 'ask') || (e.phr === 'ask' && !f.pAsk))) || (!!before && !e));
      if (moved || changed) await kcLoad(p);
    }
  }
  kcPollSoon();
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('focus', () => { if (typeof PAGE === 'string' && PAGE === 'keys') kcPending(); });

/* ---------- actions ---------- */
/** the loop new cues, beat jumps and the loop length go by. A cue's loop (beats -1: one chosen from a cue) counts only while the play head is in it */
function kcLoopHere() {
  const L = KP.loop; if (!L) return null;
  const s = kcNow() / 1000;
  return L.beats === -1 && (s < L.from - .05 || s >= L.from + L.len + .05) ? null : L;
}
/** the loop a new cue takes its place and out point from: one made with the Loop button (or by hand), not a cue's own
 *  loop (beats -1, a pad or Listen engaged it): that one is a cue already, and the play head inside it, or just before its
 *  start, is where a new cue goes, quantized or not, never the start of the loop that happens to be playing */
function kcMadeLoop() { const L = kcLoopHere(); return L && L.beats !== -1 ? L : null; }
/** that loop's length as a cue's out point (ms), when there is one */
const kcLoopOut = from => {
  const L = kcMadeLoop();
  return !L ? null : Math.round(L.beats > 0 && kcGrid() ? kcBeatsFrom(from, L.beats) : from + L.len * 1000);   // on the grid, not from + a length
};
/** where a new cue goes (ms): the start of a loop made with the Loop button, else the play head; either one on the
 *  quantize grid (the resolution chosen now) while Quantize is on, also a loop made while it was off or at another step */
const kcCueAt = () => { const L = kcMadeLoop(); return Math.round(kcQ(L ? L.from * 1000 : kcNow())); };
function kcHot(i) {
  if (!KSEL || !kpAudio()) { if (KSEL) kpToggle(); return; }
  if (!kcReady()) return;
  const c = KC.cues.find(x => x.kind === 'hot' && x.slot === i);
  if (c) { kcGo(c); return; }
  const ms = kcCueAt();
  KC.cues.push({ kind: 'hot', slot: i, ms, out: kcLoopOut(ms) });
  kcChanged();
}
/** a jump to `s` (seconds) outside the loop ends it */
function kcLeaveLoop(s) {
  const L = KP.loop;
  if (L && (s < L.from - .05 || s >= L.from + L.len + .05)) { KP.loop = null; kcRender(); }
}
function kcGo(c) {
  if (c.out) KC.last = KP.loop = { from: c.ms / 1000, len: (c.out - c.ms) / 1000, beats: -1 };
  else kcLeaveLoop(c.ms / 1000);
  plSeekTo(c.ms / 1000);
  kpDeck(); kpDraw();
}
/** a click on a memory cue's row: the play head goes there (a loop of the cue is engaged, as with a pad) and it is
 *  the cue point; a paused player stays paused at it, a playing one plays on from it */
function kcGoMemory(c) {
  if (!c) return;
  KC.cuePoint = Math.round(c.ms);
  kcGo(c); kcRender();
}
/** memory cues a track can have from DJ HQ (as the players show them) */
const KC_MEM_MAX = 10;
function kcMemory() {
  if (!KSEL || !kpAudio() || !kcReady()) return;
  // a loop in play is stored as the memory cue's loop: one of the Loop button (also entered again by Reloop) from its start
  // on the grid as any new cue, a cue's own loop (pad, memory cue, CALL, Listen) exactly as it is, start and length
  const own = kcLoopHere(), cue = own && own.beats === -1 ? own : null;
  const ms = cue ? Math.round(cue.from * 1000) : kcCueAt(), out = cue ? Math.round(cue.from * 1000 + cue.len * 1000) : kcLoopOut(ms);
  const dup = KC.cues.find(c => c.kind === 'memory' && Math.abs(c.ms - ms) < 5);
  if (dup) { if (out && !dup.out) { dup.out = out; kcChanged(); } return; }   // there already: a point there becomes the loop
  if (KC.cues.filter(c => c.kind === 'memory').length >= KC_MEM_MAX) { toast(t('keys.cue.memFull', { n: KC_MEM_MAX }), true); return; }
  KC.cues.push({ kind: 'memory', ms, out });
  kcChanged();
}
/** a memory loop that turns on by itself in rekordbox and on the players (ActiveLoop), not in DJ HQ's player: one per track, a second click turns it off */
function kcAuto(i) {
  const c = KC.cues[i]; if (!c || !c.out || !kcReady()) return;
  const on = !c.active;
  for (const x of KC.cues) delete x.active;
  if (on) c.active = true;
  kcChanged();
}
function kcDel(i) {
  if (!kcReady() || !KC.cues[i]) return;
  const before = KC.cues.map(c => ({ ...c })), [gone] = KC.cues.splice(i, 1);
  kcChanged();
  kcDelToast(gone, before);
}
const kcDelToast = (c, before) => kcUndoToast(c.kind === 'hot' ? t('keys.cue.delHot', { what: KC_HOT[c.slot] }) : t('keys.cue.delMem', { time: kcTime(c.ms) }), before);
/** cues of the open file were removed or added: a toast whose Undo puts them back as they were `before` */
function kcUndoToast(say, before) {
  const p = KC.path, after = KC.cues.map(c => ({ ...c }));
  toast(say, false, 0, { label: t('common.undo'), onclick: () => kcUndoCues(p, before, after) });
}
/** the file's cues as they were `before`, also when another file is open by now; changed since (`after` is no longer
 *  what the file holds), they stay */
async function kcUndoCues(p, before, after) {
  const f = kcF(p), copy = l => l.map(c => ({ ...c }));
  const open = () => KC.path === p && !KC.loading;
  let now = open() ? KC.cues : kcDirty(f) ? f.cues : null;
  if (!now) {
    let r;
    try { r = await api('/api/track', { path: p }); } catch (e) { toast(errText(e), true); return; }
    f.inRb = !!(r.rb && r.rb.in_rb && !r.rb.error); f.ask = r.state === 'ask';
    // the read's cues are the base only while they are not changed against the list's (else the list's base stays)
    if (!f.ask && r.rb && !r.rb.error) f.seen = f.inRb ? copy(r.rb.cues || []) : [];
    now = open() ? KC.cues : kcDirty(f) ? f.cues : r.cues || (r.rb && r.rb.cues) || [];
  }
  if (!kcSameCues(now, after)) { toast(t('keys.cue.changedSince'), false, 0, null, 'info'); return; }
  if (open()) { KC.cues = copy(before); kcChanged(); return; }
  f.rev++; f.cues = copy(before); f.say = null;
  await kcSend(p);
  if (KC.path === p) await kcLoad(p);
  else if (kcAutoOn()) kcAutoRun(p);
}
/** delete the memory cue at the play head, or the nearest one before it */
function kcDelMemory() {
  if (!KSEL || !kpAudio() || !kcReady()) return;
  const now = kcNow() + 50;
  let at = -1;
  KC.cues.forEach((c, i) => { if (c.kind === 'memory' && c.ms <= now && (at < 0 || c.ms > KC.cues[at].ms)) at = i; });
  if (at < 0) return void toast(t('keys.cue.memNoneBefore'), true);
  kcDel(at);
}
function kcDelHot(slot) { const i = KC.cues.findIndex(c => c.kind === 'hot' && c.slot === slot); if (i >= 0) kcDel(i); }
function kcJump(dir) {
  const a = kpAudio(); if (!a) return;
  const to = Math.max(0, kcBeatsFrom(kcNow(), dir * KC.jump)), L = kcLoopHere();
  if (L) L.from = Math.max(0, L.from + (to - kcNow()) / 1000);
  plSeekTo(to / 1000); kpDraw();
}
function kcJumpSize(d) {
  const L = kcJumps(), i = L.indexOf(KC.jump);
  kcSetJump(L[Math.max(0, Math.min(L.length - 1, (i < 0 ? L.indexOf(4) : i) + d))]);
  if (KC.link) KC.loopBeats = KC.jump;   // the next loop's length only: a loop in play keeps its own
  kcRender();
}
function kcSetJump(n) { KC.jump = n; try { localStorage.setItem('djhq.keys.jump', String(n)); } catch {} }
/** "loop = jump" on or off: on, the next loop's length (KC.loopBeats) becomes the jump's, a loop in play is not resized;
 *  off, each goes back to its own steps (a loop in play still keeps its length) */
function kcLinkSet(on) {
  KC.link = on;
  try { localStorage.setItem('djhq.keys.loopjump', on ? '1' : '0'); } catch {}
  if (on) { KC.loopBeats = KC.jump; return kcRender(); }
  const near = (L, v) => L.reduce((a, b) => Math.abs(Math.log2(b / v)) < Math.abs(Math.log2(a / v)) ? b : a);
  kcSetJump(near(KC_JUMPS, KC.jump));
  if (!KC_LOOPS.includes(KC.loopBeats)) KC.loopBeats = near(KC_LOOPS, KC.loopBeats);   // the next loop's length; a loop in play keeps its own
  kcRender();
}
/** a jump size in words: beats, from 4 beats on bars */
const kcJumpText = n => n < 1 ? t('keys.cue.jfrac', { n: kcLen(n) }) : n < 4 ? tn('keys.cue.jbeats', n) : tn('keys.cue.jbars', n / 4);
/** a loop of KC.loopBeats beats from the (quantized) play head; again: off */
function kcLoop() {
  const a = kpAudio(); if (!a) { if (KSEL) kpToggle(); return; }
  if (KP.loop) { KC.last = KP.loop; KP.loop = null; kpDeck(); kcRender(); kpDraw(); return; }
  const from = kcGrid() ? kcQ(kcNow()) : kcNow(), to = kcGrid() ? kcBeatsFrom(from, KC.loopBeats) : from + 8000;
  KC.last = KP.loop = { from: from / 1000, len: (to - from) / 1000, beats: kcGrid() ? KC.loopBeats : null };
  kpDeck(); kcRender(); kpDraw();
}
/** the shortest and the longest loop in beats that − / + take a loop in play to */
const KC_LOOP_MIN = 1 / 32, KC_LOOP_MAX = 512;
/** a loop's length in beats along the grid (a loop of the Loop button has it; a cue's loop is counted), null without a grid */
function kcBeatsOf(L) {
  if (L.beats > 0) return L.beats;
  return kcLoopBeats(L.from * 1000, (L.from + L.len) * 1000);
}
/** the loop in play halved (f = .5) or doubled (f = 2) from its start: its new length and beats, null at the shortest,
 *  the longest (KC_LOOP_MAX beats) or where it would run past the end of the track */
function kcLoopScaled(L, f) {
  const a = kpAudio(); if (!L || !a) return null;
  const beats = kcBeatsOf(L), nb = beats == null ? null : beats * f;
  if (nb != null && (nb < KC_LOOP_MIN - 1e-9 || nb > KC_LOOP_MAX)) return null;
  const from = L.from * 1000, len = nb != null && kcGrid() ? (kcBeatsFrom(from, nb) - from) / 1000 : L.len * f;
  if (nb == null && len < .02) return null;
  if (isFinite(a.duration) && L.from + len > a.duration) return null;
  return { len, beats: L.beats > 0 ? nb : L.beats, shown: nb };
}
/** the loop in play resized to n beats from its start, exact on the grid: its new length and beats, null off the grid, at the
 *  limits or where it would run past the end of the track */
function kcLoopResized(L, n) {
  const a = kpAudio(); if (!L || !a || !kcGrid() || n < KC_LOOP_MIN - 1e-9 || n > KC_LOOP_MAX) return null;
  const from = L.from * 1000, len = (kcBeatsFrom(from, n) - from) / 1000;
  if (isFinite(a.duration) && L.from + len > a.duration) return null;
  return { len, beats: L.beats > 0 ? n : L.beats, shown: n };
}
/** a loop of n beats by key (cue.loop4 / 8 / 16 / 32): none in play, one of n beats from the (quantized) play head; the same
 *  size while it plays exits it; another size resizes it from its start. Needs the grid: a beat count means nothing without it */
function kcLoopKey(n) {
  const a = kpAudio(); if (!a) { if (KSEL) kpToggle(); return; }
  if (!kcGrid()) return;
  const L = kcLoopHere();
  if (!L) {
    KP.loop = null;   // a cue's loop the play head is not in is not a loop in play
    KC.loopBeats = n; if (KC.link && KC_LINKED.includes(n)) kcSetJump(n);
    return kcLoop();
  }
  const have = kcBeatsOf(L);
  if (have != null && Math.abs(have - n) < 1e-6) return kcLoop();   // the loop of this size plays: off
  const r = kcLoopResized(L, n); if (!r) return;
  kcLoopApply(L, r);
}
/** a loop in play takes a new length (kcLoopScaled, kcLoopResized) */
function kcLoopApply(L, r) {
  L.len = r.len; L.beats = r.beats;   // a cue's loop (beats -1) stays one and the cue itself is not touched
  if (r.shown != null && kcLoops().includes(r.shown)) KC.loopBeats = r.shown;
  if (r.shown != null && KC.link && KC_LINKED.includes(r.shown)) kcSetJump(r.shown);
  kcLoopFit(L); kcRender(); kpDraw();
}
/** − / +: with a loop in play it halves / doubles it from its start (like a player's loop ½X / 2X), whatever length it was
 *  made with; the length of the next loop then follows when it is one of the steps. With none in play they set the length
 *  of the next loop. */
function kcLoopSize(d) {
  const here = kcLoopHere();
  if (here && kpAudio()) return kcLoopScale(d > 0 ? 2 : .5);
  const L = kcLoops(), i = L.indexOf(KC.loopBeats);
  const n = L[Math.max(0, Math.min(L.length - 1, (i < 0 ? L.indexOf(4) : i) + d))];
  if (KC.link) kcSetJump(n);
  kcSetLoop(n);
}
function kcLoopScale(f) {
  const L = kcLoopHere(), r = kcLoopScaled(L, f); if (!r) return false;
  kcLoopApply(L, r);
  return true;
}
/** the loop's length in beats; the loop in play (kcLoopHere) takes it at once, a cue's loop that only waits keeps its own */
function kcSetLoop(n) {
  KC.loopBeats = n;
  const L = kcLoopHere();
  if (L && kcGrid()) {
    const from = L.from * 1000; L.len = (kcBeatsFrom(from, KC.loopBeats) - from) / 1000; L.beats = KC.loopBeats;
    kcLoopFit(L);
  }
  kcRender(); kpDraw();
}
/** a shorter loop now behind the play head: the play head goes to the same place in the new loop (a loop playing
 *  from the decoded file does that itself, in the next frame) */
function kcLoopFit(L) {
  const a = kpAudio();
  if (typeof dlOn === 'function' && dlOn()) L.lastCt = kpAt();
  else if (a && kpAt() >= L.from + L.len) { a.currentTime = L.from + ((kpAt() - L.from) % L.len); L.lastCt = a.currentTime; }
}
/** Reloop / Exit, as on a player: in a loop in play it ends it (the track plays on past its end); else it goes to the
 *  start of the loop that was in play last (also a cue's, also one a CALL armed) and plays that loop again. */
function kcReloop() {
  const a = kpAudio(); if (!a) return;
  if (kcLoopHere()) { KC.last = KP.loop; KP.loop = null; kpDeck(); kcRender(); kpDraw(); return; }
  const T = KP.loop || KC.last; if (!T) return;
  KC.last = KP.loop = { from: T.from, len: T.len, beats: T.beats };
  plSeekTo(T.from);
  kpDeck(); kcRender(); kpDraw();
}
/** the loop part of the deck as it is now: whether a loop is in play, its length in beats, what Reloop / Exit and − / + can do */
function kcLoopInfo() {
  const L = kcLoopHere(), inLoop = !!(L && kpAudio()), beats = inLoop ? kcBeatsOf(L) : null;
  const ls = kcLoops();
  return { inLoop, can: !!(KP.loop || KC.last), shown: beats != null ? beats : KC.loopBeats,
    less: inLoop ? !!kcLoopScaled(L, .5) : KC.loopBeats !== ls[0], more: inLoop ? !!kcLoopScaled(L, 2) : KC.loopBeats !== ls[ls.length - 1] };
}
/** a loop length as the selector shows it: 1/4, 1/32, 8, 15.5 */
const kcLenShow = b => b < 1 ? (Math.abs(1 / b - Math.round(1 / b)) < .01 ? '1/' + Math.round(1 / b) : String(Math.round(b * 100) / 100)) : String(Math.round(b * 100) / 100);
/** the loop buttons' state, patched in place while the deck runs (a loop the play head runs into or out of changes
 *  Reloop to Exit and back with no redraw of the panel); `KC.loopSig` is what was drawn last */
function kcLoopPatch() {
  if (!KSEL || typeof kq !== 'function') return;
  const i = kcLoopInfo(), sig = [i.inLoop, i.can, i.shown, i.less, i.more, !!KP.loop].join();
  if (sig === KC.loopSig) return;
  const rl = kq('#kc-reloop'); if (!rl) return;
  KC.loopSig = sig;
  const set = (el, f) => { if (el) f(el); };
  set(rl, e => { e.classList.toggle('on', i.inLoop); e.disabled = !i.inLoop && !i.can; e.setAttribute('aria-pressed', String(i.inLoop)); e.title = kcReloopTip(i); const s = e.querySelector('span'); if (s) s.textContent = t(i.inLoop ? 'keys.cue.exit' : 'keys.cue.reloop'); });
  set(kq('#kc-loop'), e => { e.classList.toggle('on', !!KP.loop); e.setAttribute('aria-pressed', String(!!KP.loop)); });
  set(kq('#kc-lh'), e => { e.disabled = !i.less; e.title = t(i.inLoop ? 'keys.cue.loopHalve' : 'keys.cue.loopLess'); });
  set(kq('#kc-ld'), e => { e.disabled = !i.more; e.title = t(i.inLoop ? 'keys.cue.loopDouble' : 'keys.cue.loopMore'); });
  set(kq('#kc-lv'), e => { e.textContent = kcLenShow(i.shown); });
}
const kcReloopTip = i => t(i.inLoop ? 'keys.cue.exitTip' : i.can ? 'keys.cue.reloopTip' : 'keys.cue.reloopNone');

/* ---------- the CUE button (a player's: one cue point, session only, not a cue of the track) ---------- */
/** the cue point a file opens with: its first memory cue, else its start */
function kcCueInit() {
  if (KC.cuePoint != null) return;
  const m = KC.cues.filter(c => c.kind === 'memory').sort((a, b) => a.ms - b.ms)[0];
  KC.cuePoint = m ? Math.round(m.ms) : 0;
}
const kcCueMs = () => KC.cuePoint == null ? 0 : KC.cuePoint;
/** the play head is on the cue point (to a few ms) */
const kcAtCue = () => Math.abs(kcNow() - kcCueMs()) < 20;
/** the play head to `ms`; a jump out of the loop in play ends it */
function kcJumpTo(ms) { kcLeaveLoop(ms / 1000); plSeekTo(ms / 1000); kpDraw(); }
/** CUE pressed. Playing: back to the cue point and paused. Paused away from it: the cue point is set here (on the
 *  Quantize grid while Quantize is on). Paused on it: the track plays for as long as CUE is held (`KC.hold`). */
function kcCueDown(code = '') {
  if (!KSEL) return;
  const a = kpAudio(); if (!a) { kpToggle(); return; }
  kcCueInit();
  if (KC.hold) return;
  if (!a.paused) { kcJumpTo(kcCueMs()); a.pause(); kcCueUi(); return; }
  if (!kcAtCue()) {
    KC.cuePoint = Math.max(0, Math.round(kcQ(kcNow())));
    plSeekTo(KC.cuePoint / 1000); kpDraw(); kcCueUi();
    return;
  }
  KC.hold = { code, latched: false };
  a.play().catch(() => {});
  kcCueUi();
}
/** CUE let go: a preview that was not kept by Play stops and goes back to the cue point, paused */
function kcCueUp() {
  const h = KC.hold; if (!h) return;
  KC.hold = null;
  const a = kpAudio();
  if (a && !h.latched) { a.pause(); kcJumpTo(kcCueMs()); }
  kcCueUi();
}
/** Play pressed while CUE is held: the track plays on after CUE is let go (called by togglePlay; true: the press is used) */
function kcHoldPlay() {
  const h = KC.hold; if (!h) return false;
  h.latched = true; kcCueUi();
  return true;
}
function kcCueUi() {
  const b = typeof kq === 'function' && kq('#kp-cue'); if (!b) return;
  b.classList.toggle('on', !!KC.hold); b.setAttribute('aria-pressed', String(!!KC.hold));
}

/* ---------- CALL: memory cues one by one ---------- */
/** the memory cue before / after the play head (dir -1 / 1): the play head goes there paused, it becomes the cue point, and a
 *  loop it has is armed for Reloop, not engaged */
function kcCall(dir) {
  if (!KSEL || !kcReady()) return;
  const a = kpAudio(); if (!a) return;
  const now = kcNow(), list = KC.cues.filter(c => c.kind === 'memory').sort((x, y) => x.ms - y.ms);
  const c = dir < 0 ? [...list].reverse().find(x => x.ms < now - 5) : list.find(x => x.ms > now + 5);
  if (c) kcCallCue(c, a);
}
/** memory cue number n (1 to 10, in time order), called as CALL does */
function kcCallN(n) {
  if (!KSEL || !kcReady()) return;
  const a = kpAudio(); if (!a) return;
  const c = KC.cues.filter(x => x.kind === 'memory').sort((x, y) => x.ms - y.ms)[n - 1];
  if (c) kcCallCue(c, a);
}
function kcCallCue(c, a) {
  KC.cuePoint = Math.round(c.ms);
  if (c.out) KC.last = { from: c.ms / 1000, len: (c.out - c.ms) / 1000, beats: -1 };
  kcJumpTo(c.ms);
  if (!a.paused) a.pause();
  kcRender();
}

/* the grid by hand (files rekordbox has no grid of) */
async function kcSetGrid(g) {
  const p = KC.path; if (!p || !kcReady()) return false;
  const seq = KC.gridSeq = (KC.gridSeq || 0) + 1;
  if (typeof ksugGridStart === 'function') ksugGridStart();   // suggested places came from the grid there was
  KC.hand = g; kcRender(); kpDraw();
  try { await api('/api/track/grid', { path: p, grid: g }); } catch (e) { toast(errText(e), true); return false; }
  // once the newest change of the open file is saved, the suggested cues follow it (one go for a run of nudges)
  if (KC.path === p && KC.gridSeq === seq && typeof ksugGridDone === 'function') ksugGridDone(p);
  return true;
}
/** a grid of one tempo to edit: the current one; rekordbox's from its first bar */
function kcFlat() {
  const g = kcGrid(); if (!g) return null;
  if (!g.beats) return { bpm: g.bpm, ms: g.ms };
  const one = g.beats.find(b => b.n === 1) || g.beats[0];
  return { bpm: one.bpm, ms: one.ms };
}
function kcGridEdit(op) {
  const base = kcFlat(); if (!base) return;
  if (op === 'edit') { kcSetGrid(base); return; }
  if (op === 'x2') base.bpm = Math.min(300, base.bpm * 2);
  else if (op === 'half') base.bpm = Math.max(40, base.bpm / 2);
  else if (op === 'one') base.ms = Math.round(kcNow());
  else if (op === 'left') base.ms -= kcNudge();
  else if (op === 'right') base.ms += kcNudge();
  else if (op === 'reset') { kcSetGrid(null); return; }
  kcSetGrid({ bpm: Math.round(base.bpm * 100) / 100, ms: base.ms });
}
/** how far ← → move the grid: finer the closer the zoom (1 ms at a second or less) */
const kcNudge = () => { const z = KP.zoom || 12; return z <= 1 ? 1 : z <= 3 ? 2 : 5; };
/** widen / narrow the grid around where the track plays: the beat there stays put, the others
 *  move apart (lower tempo) or together; 0.01 BPM a click, 0.1 with Shift */
function kcGridStretch(dir, big) {
  const g = kcGrid(); if (!g) return;
  const now = kcNow(); let b = kcBeatAt(now); if (!b) return;
  if (now - b.ms > b.len / 2) b = kcBeatAt(b.ms + b.len + 1);
  const bpm = Math.round((60000 / b.len - dir * (big ? .1 : .01)) * 100) / 100;
  if (!(bpm >= 40 && bpm <= 300)) return;
  const len = 60000 / bpm;
  kcSetGrid({ bpm, ms: Math.round((b.ms - (b.n - 1) * len) * 10) / 10 });
}
/** detect the grid from where the track plays (about 40 s of it) */
async function kcDetect() {
  const p = KC.path; if (!p) return;
  KC.detecting = true; kcRender();
  try {
    const r = await api('/api/track/grid-detect', { path: p, from: kcNow() });
    if (KC.path !== p) return;
    if (!r.grid) toast(t('keys.grid.detectNone'), true);
    else if (await kcSetGrid(r.grid)) toast(t('keys.grid.detected', { bpm: kcNum(r.grid.bpm) }));
  } catch (e) { if (KC.path === p) toast(errText(e), true); }
  finally { KC.detecting = false; kcRender(); }
}
function kcGridBpm(v) {
  const bpm = parseFloat(String(v).replace(',', '.')), g = kcFlat();
  if (!(bpm >= 40 && bpm <= 300) || !g) { kcRender(); return; }
  kcSetGrid({ bpm: Math.round(bpm * 100) / 100, ms: g.ms });
}
/** tap tempo: the mean of the last taps (a pause of 2 s starts over); the grid's "one" goes to the first tap */
function kcTap() {
  const now = performance.now(), pos = kcNow();
  if (KC.taps.length && now - KC.taps[KC.taps.length - 1].t > 2000) KC.taps = [];
  KC.taps.push({ t: now, pos });
  if (KC.taps.length > 12) KC.taps.shift();
  const n = KC.taps.length;
  if (n >= 4) {
    const bpm = 60000 * (n - 1) / (KC.taps[n - 1].t - KC.taps[0].t);
    if (bpm >= 40 && bpm <= 300) kcSetGrid({ bpm: Math.round(bpm * 100) / 100, ms: Math.round(KC.taps[0].pos) });
  }
  const v = $('#kc-tapn'); if (v) v.textContent = n >= 4 ? '' : String(4 - n);
}
/** the metronome: a click on every beat of the grid (the bar's first louder), a little ahead of time */
function kcTick() {
  kcLoopPatch();
  const a = kpAudio();
  if (!KC.metro || !a || a.paused || !kcGrid()) { KC.next = 0; return; }
  // a loop playing from the decoded file: its own clock, and the click after its end is the one on its start
  const ac = kpAC(), on = typeof dlOn === 'function' && dlOn(), now = (on ? dlPos(DL.on, ac.currentTime) : a.currentTime) * 1000;
  let b = kcBeatAt(now); if (!b) return;
  if (b.ms < now - 5) b = kcBeatAt(b.ms + b.len + 1);
  if (!b) return;
  let wait = b.ms - now;
  const round = on && DL.on.loop;
  if (round && b.ms >= round.to * 1000 - 1) {
    wait = round.to * 1000 - now;
    b = kcBeatAt(round.from * 1000 + 5);
    if (Math.abs(b.ms - round.from * 1000) > 5) return;   // the loop does not start on a beat
  }
  if (wait > 120 || (!on && b.ms === KC.next)) return;
  if (!on && KP.loop && b.ms >= (KP.loop.from + KP.loop.len) * 1000 - 1) return;
  const at = ac.currentTime + Math.max(0, wait / 1000);
  if (on && Math.abs(at - KC.clickAt) < .03) return;   // this click is on its way
  KC.next = b.ms; KC.clickAt = at;
  const o = ac.createOscillator(), g = ac.createGain();
  o.frequency.value = b.n === 1 ? 1760 : 1175; o.type = 'square';
  g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(b.n === 1 ? .35 : .2, at + .002); g.gain.exponentialRampToValueAtTime(.0001, at + .05);
  o.connect(g); g.connect(KP.master || ac.destination); o.start(at); o.stop(at + .06);
}
/** drag the grid on the close-up (while "Drag the grid" is on): it moves with the mouse */
function kcGridDrag(det) {
  det.addEventListener('pointerdown', e => {
    if (!KC.drag || e.button !== 0) return;
    const base = kcFlat(); if (!base) return;
    e.stopImmediatePropagation(); e.preventDefault();
    try { det.setPointerCapture(e.pointerId); } catch {}
    const x0 = e.clientX, wpx = det.getBoundingClientRect().width, span = (KP.zoom || 12) * 1000;
    // the drag belongs to the track it started on: another one opened ends it, and no grid is kept
    const p = KC.path, held = () => KSEL === p && KC.path === p;
    const move = ev => { if (!held()) return up(); KC.hand = { bpm: base.bpm, ms: Math.round(base.ms + (ev.clientX - x0) / wpx * span) }; kpDraw(); };
    const up = () => { det.removeEventListener('pointermove', move); det.removeEventListener('pointerup', up); if (held() && KC.hand) kcSetGrid(KC.hand); };
    det.addEventListener('pointermove', move); det.addEventListener('pointerup', up);
  }, true);
}

/* saving */
/** the file into rekordbox's collection (rekordbox closed); then its cues can be written there */
/** turn the rekordbox connection on (asked there), then `then` */
function kcTurnOn(then) {
  return rbTurnOn(then);
}
async function kcRbAdd() {
  const p = KC.path; if (!p) return;
  if (kcRbOff()) { kcTurnOn(kcRbAdd); return; }
  const btn = $('#kc-rbadd'); if (btn) btn.disabled = true;
  try {
    const r = await api('/api/rekordbox', { op: 'add', path: p });
    toast(t(r.added ? 'keys.cue.rbAdded' : 'keys.cue.rbAddedAlready', { name: p.split(/[\\/]/).pop() }));
    if (KSEL === p) await kcLoad(p);
    if (typeof loadKeys === 'function') loadKeys(true);
  } catch (e) { toast(errText(e), true); if (btn) btn.disabled = false; }
}
/** save this file's cues into rekordbox (the bar's Save, Save my cues, Retry save or Remove): one request of a file at a
 *  time, also against its autosave; the draft goes first, so DJ HQ and rekordbox get the same edit. rekordbox's cues as
 *  shown go along as the check: changed there since, nothing is written and the bar asks. rekordbox open: the file waits
 *  for it to close. The result is this file's (Undo with it when the write returns its refs); edits made while it saves
 *  stay and are this file's newest. */
async function kcToRb() {
  const p = KC.path; if (!p || KC.loading) return;
  const f = kcF(p); if (f.writing || f.autoBusy) return;
  clearTimeout(KC.autoT); KC.autoT = null; KC.autoSay = '';
  const rev = f.rev, cues = KC.cues.map(c => ({ ...c })), seen = f.seen;
  f.writing = true; f.say = null; kcRender();
  try {
    await kcFlush(p);
    const r = await kcWrite(f, { path: p, cues, seen, wait: true });
    f.writing = false;
    f.say = r.unchanged || r.waiting ? null : { kind: 'done', undo: r.undo && r.undo.length ? r.undo : null, rev };
    if (KC.path === p && r.backup) toast(t('keys.cue.rbBackup'));
    await kcSaved(p, rev);
  } catch (e) {
    f.writing = false;
    // changed in rekordbox meanwhile: read again, and the bar asks with what is there now
    f.say = e.code === 'rb_cues_changed' ? null : { kind: 'fail', code: e.code || '', why: errText(e), rev };
    kcListSoon();
    if (KC.path !== p) return;
    if (e.code === 'rb_cues_changed') await kcLoad(p); else kcRender();
  }
}
/** Cancel save: the file's cues (or phrases, `part`) no longer wait for rekordbox to close; they stay as a draft */
async function kcCancelWait(part = 'cues') {
  const p = KC.path; if (!p) return;
  try { await api('/api/track/pending', { op: 'cancel', path: p, part }); } catch (e) { toast(errText(e), true); return; }
  if (KC.path === p) await kcLoad(p);
  kcSaved(p, kcF(p).rev);
}
/** no cues here, some in rekordbox: saving removes them there; asked first, with how many */
async function kcRbClearAsk() {
  const m = ((KC.rb && KC.rb.cues) || []).length, p = KC.path;
  if (!p || !m || kcF(p).writing) return;
  const ok = await uiConfirm({
    title: tn('keys.save.removeTitle', m), body: `<p>${tnh('keys.save.removeBody', m)}</p>`,
    ok: t('keys.save.remove'), danger: true, icon: 'trash', safe: true,
  });
  if (ok && KC.path === p && !KC.cues.length) kcToRb();
}
/** Undo of the last save into rekordbox, from the bar */
async function kcUndoSave() {
  const p = KC.path, f = kcF(p), s = f && f.say;
  if (!s || !s.undo || !p) return;
  f.say = null;
  await undoRefs(s.undo);
  if (KSEL === p) kcLoad(p);
}
/** the open file's draft is replaced on the server (`body`), where what was there is kept for one Undo, and read again */
async function kcReplace(body) {
  const p = KC.path; if (!p || !kcReady()) return false;
  clearTimeout(KC.autoT); KC.autoT = null; KC.autoSay = '';
  const f = kcF(p);
  if (!(await kcFlush(p))) { toast(f.err || t('keys.save.draftFailed'), true); return false; }
  try { await api('/api/track/cues', { path: p, ...body }); } catch (e) { toast(errText(e), true); return false; }
  f.cues = null; f.say = null; f.okRev = f.rev;
  kcListSoon();
  if (KC.path === p) await kcLoad(p);
  return true;
}
/** the cues rekordbox keeps for the same recording at another path become this file's draft */
async function kcFromOther(i) {
  const o = KC.rb && (KC.rb.others || [])[i]; if (!o) return;
  const cues = (o.cues || []).map(c => ({ ...c }));
  if (await kcReplace({ cues, base: kcF().seen, keep_prev: true })) toast(t('keys.other.taken', { n: cues.length }));
}
/** Use cues from rekordbox: the draft is set aside (Undo: bring my cues back) */
const kcFromRb = () => KC.rb && KC.rb.in_rb ? kcReplace({ take: 'rb' }) : Promise.resolve(false);
async function kcBack() { if (await kcReplace({ take: 'back' })) kcAutoSoon(); }
async function kcXml(all) {
  try {
    // the xml is written from DJ HQ's drafts: the open file's cues become its draft first (as they are when it has
    // none yet, else its newest edit)
    const p = KC.path, f = kcF(p);
    if (f && !f.has && !kcDirty(f) && !KC.loading) { f.rev++; f.cues = KC.cues.map(c => ({ ...c })); }
    if (p && !(await kcFlush(p))) { toast(f.err || t('keys.save.draftFailed'), true); return; }
    const g = kcGrid(), grids = g && g.src !== 'rb' && KC.path ? { [KC.path]: { bpm: g.bpm, ms: g.ms } } : {};
    const r = await api('/api/track/xml', { paths: all ? [] : [KC.path], grids });
    const show = revealItem(r.path);
    toast(tn('keys.cue.xmlSaved', r.tracks), false, 0, show);
  } catch (e) { toast(errText(e), true); }
}

/* ---------- the panel under the transport ---------- */
const kcTime = ms => { const s = ms / 1000, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };
const kcLen = beats => beats < 1 ? '1/' + (1 / beats) : String(beats);
/** which part of the Grid & cues tab shows: 'cue' (hot cues, memory cues, loop / jump) or 'grid' */
function kcPart() { const v = localStorage.getItem('djhq.keys.part'); return v === 'grid' || v === 'phr' ? v : 'cue'; }
function kcPartSet(v) {
  localStorage.setItem('djhq.keys.part', v === 'grid' || v === 'phr' ? v : 'cue');
  kcRender(); kpDraw();
  if (kcPart() === 'grid' && KC.grid && typeof kcCheckDraw === 'function') kcCheckDraw(true);
}
/** the save bar: what DJ HQ knows about this file's cues against rekordbox: a sentence (`say`, and for what is not
 *  saved a second one, `more`), its tone ('' neutral, amber waiting or not saved, red failed, green matching or saved)
 *  and the actions it allows: the one to press first, then Export XML, then Use cues from rekordbox.
 *  One save at a time: while one runs there is no Save button. */
function kcSaveState() {
  const f = kcF() || { rev: 0, okRev: 0, has: false, err: null, writing: false, autoBusy: false, say: null };
  const rb = KC.rb || {}, n = KC.cues.length, m = (rb.cues || []).length, s = f.say;
  const same = !!rb.in_rb && kcRbSame();
  const fromRb = rb.in_rb && !same && m ? 'fromRb' : null;
  const wait = KC.wait || {};
  const why = wait.error && !same ? errText({ code: wait.error, message: wait.error, vars: { name: String(KC.path || '').split(/[\\/]/).pop() } }) : '';
  let r;
  if (KC.loading) r = { tone: '', say: t('keys.save.loading'), acts: [] };
  else if (rb.error) {
    const missing = rb.error === 'rb_db_missing';
    r = { tone: missing ? '' : 'red', say: t(missing ? 'keys.save.dbMissing' : 'keys.save.dbUnreadable'),
      title: missing ? '' : t('keys.save.dbUnreadable') + ' ' + errText({ code: rb.error, message: rb.error }), acts: ['read', 'xml'], howto: true };
  } else if (f.writing || f.autoBusy) r = { tone: 'amber', say: t('keys.save.saving'), acts: f.writing ? ['busy', 'xml'] : ['xml'] };
  // a waiting file rekordbox does not have: renamed or converted, and rekordbox not told yet. It waits; adding it would
  // make a second copy
  else if (!rb.in_rb && !wait.cues) r = { tone: '', say: t('keys.save.notIn'), acts: [KC.prev ? 'back' : null, 'rbadd', 'xml'] };
  else if (KC.prev && same) r = { tone: '', say: t('keys.save.same'), more: t('keys.save.replaced'), acts: ['back', 'xml'] };
  else if ((s && s.kind === 'fail' && !same) || why) {
    // the draft of this very revision is in DJ HQ: the bar says so first
    const kept = f.has && f.okRev === f.rev && !f.err;
    const because = s && s.kind === 'fail' ? s.why : why;
    r = { tone: 'red', say: (kept ? t('keys.save.draftKept') : t('keys.save.failed')) + (because ? ' ' + because : ''), acts: ['retry', 'xml', fromRb] };
  } else if (same) r = { tone: 'green', say: t(s && s.kind === 'done' ? 'keys.save.saved' : 'keys.save.same'), acts: [s && s.kind === 'done' && s.undo ? 'undo' : null, 'xml'] };
  else if (wait.cues) r = { tone: 'amber', say: t('keys.save.waiting'), more: t('keys.save.waitingMore'), acts: ['cancel', 'xml', fromRb] };
  // zero cues here against some in rekordbox is a deletion on purpose: the button says so and asks first
  else if (!n && m) r = { tone: '', say: t('keys.save.differ', { n: I18N.num(n), m: I18N.num(m) }), acts: ['rbclear', 'xml', fromRb] };
  else if (kcRbOff()) r = { tone: 'amber', say: t('keys.save.off'), more: t('keys.save.offMore'), acts: ['turnon', 'xml', fromRb] };
  else if (KC.state === 'ask') r = { tone: 'amber', say: t('keys.save.ask'), more: t('keys.save.askMore'), acts: ['mine', 'xml', fromRb] };
  else if (kcAutoOn() && (KC.autoT || KC.autoSay === 'soon')) r = { tone: 'amber', say: t('keys.save.autoSoon'), acts: ['xml', fromRb] };
  else r = { tone: 'amber', say: t('keys.save.notYet'), more: kcDiffCues(), acts: ['rb', 'xml', fromRb] };
  r.acts = r.acts.filter(Boolean);
  if (f.err) r = { tone: 'red', say: t('keys.save.draftFailed'), title: t('keys.save.draftFailed') + ' ' + f.err, acts: ['draft', ...r.acts.filter(a => a !== 'busy')] };
  return r;
}
/** one action of the save bar; the first one of the list is lit (Save, Retry save, Add, Turn on, Try again) */
function kcActHtml(a, i) {
  const lit = i === 0 && ['rb', 'retry', 'rbadd', 'draft', 'turnon', 'phrSave', 'phrRetry', 'phrDraft'].includes(a) ? ' btn-primary' : '';
  switch (a) {
    case 'rb': return `<button class="btn btn-sm${lit}" id="kc-rb" data-act="rb" data-save${kbAria('cue.save')} title="${esc(t('keys.cue.rbTip'))}">${icon('check')}${esc(t('keys.save.save'))}${kbKbd('cue.save')}</button>`;
    case 'mine': return `<button class="btn btn-sm" id="kc-rb" data-act="mine" title="${esc(t('keys.cue.rbTip'))}">${icon('check')}${esc(t('keys.save.mine'))}</button>`;
    case 'retry': return `<button class="btn btn-sm${lit}" id="kc-rb" data-act="retry" data-save${kbAria('cue.save')} title="${esc(t('keys.cue.rbTip'))}">${icon('refresh')}${esc(t('keys.save.retry'))}${kbKbd('cue.save')}</button>`;
    case 'busy': return `<button class="btn btn-sm" id="kc-rb" data-act="busy" aria-disabled="true">${spin(t('keys.save.save'))}</button>`;
    case 'rbclear': return `<button class="btn btn-sm btn-danger" id="kc-rb" data-act="rbclear" data-save title="${esc(t('keys.cue.rbTip'))}">${icon('trash')}${esc(t('keys.save.remove'))}</button>`;
    case 'rbadd': return `<button class="btn btn-sm${lit}" id="kc-rbadd" title="${esc(t('keys.cue.rbAddTip'))}">${icon('plus')}${esc(t('keys.cue.rbAdd'))}</button>`;
    case 'turnon': return `<button class="btn btn-sm${lit}" id="kc-turnon">${icon('disc')}${esc(t('keys.save.turnOn'))}</button>`;
    case 'cancel': return `<button class="btn btn-sm" id="kc-cancel">${esc(t('keys.save.cancel'))}</button>`;
    case 'read': return `<button class="btn btn-sm" id="kc-read">${icon('refresh')}${esc(t('keys.save.readAgain'))}</button>`;
    case 'undo': return `<button class="btn btn-sm" id="kc-undo">${icon('undo')}${esc(t('common.undo'))}</button>`;
    case 'back': return `<button class="btn btn-sm" id="kc-back">${icon('undo')}${esc(t('keys.save.back'))}</button>`;
    case 'draft': return `<button class="btn btn-sm${lit}" id="kc-draft">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
    case 'fromRb': return `<button class="btn btn-sm btn-ghost kc-fromrb" id="kc-fromrb" title="${esc(t('keys.cue.fromRbTip'))}">${esc(t('keys.cue.fromRb'))}</button>`;
    case 'xml': return `<button class="btn btn-sm" id="kc-xml" title="${esc(t('keys.cue.xmlTip'))}">${icon('download')}${esc(t('keys.cue.xml'))}</button>`;
    // the Phrases part (phrases.js kphSaveState)
    case 'phrSave': return `<button class="btn btn-sm${lit}" id="kph-save" data-save${kbAria('cue.save')} title="${esc(t('keys.phr.saveTip'))}">${icon('check')}${esc(t('keys.phr.save'))}${kbKbd('cue.save')}</button>`;
    case 'phrRetry': return `<button class="btn btn-sm${lit}" id="kph-save" data-save${kbAria('cue.save')} title="${esc(t('keys.phr.saveTip'))}">${icon('refresh')}${esc(t('keys.save.retry'))}${kbKbd('cue.save')}</button>`;
    case 'phrBusy': return `<button class="btn btn-sm" id="kph-save" aria-disabled="true">${spin(t('keys.phr.save'))}</button>`;
    case 'phrDraft': return `<button class="btn btn-sm${lit}" id="kph-draft">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
    case 'phrCancel': return `<button class="btn btn-sm" id="kph-cancel">${esc(t('keys.save.cancel'))}</button>`;
    case 'phrDiscard': return `<button class="btn btn-sm" id="kph-discard">${esc(t('keys.phr.discard'))}</button>`;
    case 'phrRevert': return `<button class="btn btn-sm btn-ghost kc-fromrb" id="kph-revert">${esc(t('keys.phr.revert'))}</button>`;
  }
  return '';
}
/** the bar's sentence, the state in bold and the details after it */
const kcSayHtml = r => r.more != null ? `<b>${esc(r.say)}</b> <span>${esc(r.more)}</span>` : esc(r.say);
/* the focus across a redraw: the panel is drawn anew on every change (an answer in the background too), so the
   control that had the focus is found again by what it is, not by its node */
const KC_FOC = 'button, input, select, a[href], [tabindex]';
/** a memory cue as its row keeps it (data-cue): its time and loop end. The row's data-go is an index into KC.cues,
 *  which an edit has already changed by the time the panel is drawn anew */
const kcCueKey = c => Math.round(c.ms) + ':' + (c.out ? Math.round(c.out) : '');
/** the focused control of the panel or of the deck's loop / jump bar: a memory cue's row, or an action on it, by the
 *  cue's time (the row's place in the list when the cue is gone), the save bar's controls as such, anything else by its
 *  id or its data attributes; a text field with what is typed in it and the selection. null when the focus is elsewhere. */
function kcFocusGet(box, bar) {
  const el = document.activeElement;
  const root = !el || el === document.body ? null : box.contains(el) ? box : bar && bar.contains(el) ? bar : null;
  if (!root) return null;
  const k = { bar: root === bar, save: !!el.closest('.kc-save') };
  const row = el.closest('.kc-mrow');
  if (row) {
    k.mem = row.dataset.cue || null; k.pos = [...box.querySelectorAll('.kc-mrow')].indexOf(row);
    if (el !== row) k.act = [...el.attributes].map(a => a.name).find(n => n.startsWith('data-'));
  } else {
    const tag = el.tagName.toLowerCase(), data = [...el.attributes].filter(a => a.name.startsWith('data-'));
    k.sel = el.id ? `[id="${CSS.escape(el.id)}"]` : data.length ? tag + data.map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('')
      : tag + (el.classList.length ? '.' + CSS.escape(el.classList[0]) : '');
    k.idx = [...root.querySelectorAll(k.sel)].indexOf(el);
  }
  if (el.tagName === 'INPUT' && /^(text|search|)$/.test(el.getAttribute('type') || '')) { k.val = el.value; k.a = el.selectionStart; k.b = el.selectionEnd; }
  return k;
}
/** the focus back on the same control after a redraw; one that is gone or disabled: the next one of its group (a
 *  control of the save bar: the bar's sentence) */
function kcFocusSet(k, box, bar) {
  if (!k) return;
  const root = k.bar && bar ? bar : box, ok = e => !!e && e.isConnected && !e.disabled && e.getClientRects().length > 0;
  let el = null;
  if (k.sel) { const all = root.querySelectorAll(k.sel); el = all[k.idx] || all[0] || null; }
  else {
    const rows = [...box.querySelectorAll('.kc-mrow')];
    if (k.mem != null) el = rows.find(r => r.dataset.cue === k.mem) || null;
    if (el && k.act) el = el.querySelector(`[${k.act}]`) || el;   // an action that is gone: its row
    if (!el && rows.length) el = rows[Math.min(Math.max(0, k.pos), rows.length - 1)];
  }
  if (!ok(el) && k.save) el = box.querySelector('.kc-state');
  if (!ok(el) && el) { const grp = el.closest('.kc-seg, .kc-grp, .kc-h, section'); el = grp ? [...grp.querySelectorAll(KC_FOC)].find(ok) || null : null; }
  if (!ok(el)) return;
  el.focus({ preventScroll: true });
  if (k.val != null && el.tagName === 'INPUT' && el.value !== k.val) { el.value = k.val; try { el.setSelectionRange(k.a, k.b); } catch {} }
}
function kcRender() {
  const box = KP.cueEl;
  if (!box) return;
  const cbar = typeof kq === 'function' && kq('#kp-cuebar');
  const focus = kcFocusGet(box, cbar);
  if (!KSEL) { box.innerHTML = ''; const cb = typeof kq === 'function' && kq('#kp-cuebar'); if (cb) cb.replaceChildren(); return; }
  const g = kcGrid(), rb = KC.rb || {}, hot = i => KC.cues.find(c => c.kind === 'hot' && c.slot === i);
  // hot cues: eight pads, each its colour bar, the time and the name; an empty one says its key
  const pads = KC_HOT.map((L, i) => { const c = hot(i), col = c ? kcColor(c) : kcView() === 'classic' ? KC_CLASSIC.hot : kcSlotCols()[i];
    return `<button class="kc-pad${c ? ' set' : ''}" style="--c:${col}" data-hot="${i}" title="${esc(t(c ? 'keys.cue.padSet' : 'keys.cue.padEmpty', { l: L, key: kbText('hot.' + i), del: kbComboText(kbDerived().find(x => x.id === 'hotDel.' + i).c) }))}">
      <b>${L}</b><span class="kc-pt">${c ? `<span class="tnum">${kcTime(c.ms)}${c.out ? ' ⟲' : ''}</span>${c.comment ? `<span class="kc-pnote">${esc(c.comment)}</span>` : ''}` : `<span class="kc-pkey">${esc(kbText('hot.' + i))}</span>`}</span>${c ? `<i data-delhot="${i}" title="${esc(t('keys.cue.del'))}">×</i>` : ''}</button>`; }).join('');
  // memory cues: the ones set, in time order, and a button that adds one at the play head
  const memIdx = KC.cues.map((c, i) => c.kind === 'memory' ? i : -1).filter(i => i >= 0).sort((a, b) => KC.cues[a].ms - KC.cues[b].ms);
  const mems = memIdx.map((i, k) => { const c = KC.cues[i];
    return `<div class="kc-mrow${c.active ? ' auto' : ''}" role="button" tabindex="0" data-go="${i}" data-cue="${kcCueKey(c)}" style="--c:${kcColor(c)}" title="${esc(k < 10 ? t('keys.cue.memGo', { key: kbText('cue.mem' + (k + 1)) || '–' }) : t('keys.cue.memGoPlain'))}">
      <i class="kc-sq"></i><b class="tnum">${k + 1}</b><span class="tnum kc-mt">${kcTime(c.ms)}${c.out ? ' → ' + kcTime(c.out) : ''}</span>
      <span class="kc-mname"${c.comment ? ` title="${esc(c.comment)}"` : ''}>${esc(c.comment || '')}</span>
      ${c.out ? `<em class="kc-auto${c.active ? ' on' : ''}" data-auto="${i}" role="switch" tabindex="0" aria-checked="${!!c.active}" title="${esc(t('keys.cue.autoTip'))}">${esc(t('keys.cue.auto'))}</em>` : ''}
      <em class="kc-noteb" role="button" tabindex="0" data-note="${i}" title="${esc(t('keys.cue.noteTip'))}" aria-label="${esc(t('keys.cue.note'))}">${icon('pencil')}</em>
      <em class="kc-mdel" role="button" tabindex="0" data-del="${i}" title="${esc(t('keys.cue.del'))}" aria-label="${esc(t('keys.cue.del'))}">×</em></div>`; }).join('')
    // empty slots up to ten, so the list keeps its size; a click adds one at the play head
    + Array.from({ length: Math.max(0, KC_MEM_MAX - memIdx.length) }, (_, k) =>
      `<div class="kc-mrow kc-mempty" role="button" tabindex="0" data-mslot="1" title="${esc(t('keys.cue.memTip', { n: KC_MEM_MAX }))}"><b class="tnum">${memIdx.length + k + 1}</b><span class="kc-mname faint">—</span></div>`).join('');
  const hotN = KC.cues.filter(c => c.kind === 'hot').length, memFull = memIdx.length >= KC_MEM_MAX;
  const loopOn = !!KP.loop, li = kcLoopInfo();
  // the grid: its tempo, where it comes from, and the corrections behind a disclosure
  const gridWhy = !g ? t('keys.grid.wait') : g.src === 'rb' ? t('keys.grid.why.rb') : g.src === 'hand' ? t('keys.grid.why.hand')
    : t(rb.in_rb ? 'keys.grid.why.autoIn' : 'keys.grid.why.auto');
  const part = kcPart();
  // the save bar: one sentence in the tone of what it says, and the actions it allows (the first one lit); on the
  // Phrases part it speaks of the phrases, and there is none where there is nothing to save
  const sbar = part === 'phr' && typeof kphSaveState === 'function' ? kphSaveState() : kcSaveState();
  box.dataset.part = part;
  // not in rekordbox under this path, but the same recording is there under another one
  const others = !rb.in_rb && !rb.error ? (rb.others || []) : [];
  const otherHtml = others.length ? `<section class="card kc-card kc-other">
      <div class="kc-h"><b>${esc(t('keys.other.title'))}</b><span class="faint kc-hint">${esc(t('keys.other.hint'))}</span></div>
      ${others.map((o, i) => `<div class="kc-orow"><span class="kc-opath${o.exists ? '' : ' gone'}" title="${esc(o.path)}">${esc(shortPath(o.path))}</span>
        <span class="faint tnum">${esc(tn('keys.other.cues', o.cues.length))}${o.exists ? '' : ' · ' + esc(t('keys.other.gone'))}</span><span class="spacer"></span>
        ${o.cues.length ? `<button class="btn btn-sm" data-other="${i}" title="${esc(t('keys.other.takeTip'))}">${esc(t('keys.other.take'))}</button>` : ''}</div>`).join('')}
    </section>` : '';
  box.innerHTML = `
    <div class="card kc-box">
    <div class="kc-part" role="tablist" aria-label="${esc(t('app.nav.keys'))}">${['cue', 'grid', 'phr'].map(v =>
      `<button role="tab" data-part="${v}" class="${part === v ? 'on' : ''}" aria-selected="${part === v}">${esc(t('keys.parts.' + v))}</button>`).join('')}</div>
    ${otherHtml}
    <section class="card kc-card kc-p-cue">
      <div class="kc-h"><b>${esc(t('keys.cue.bankHot'))}</b><span class="faint tnum">${hotN} / 8</span><span class="faint kc-hint">${esc(t('keys.cue.hotHint'))}</span>${typeof ksugBtn === 'function' ? ksugBtn() : ''}</div>
      <div class="kc-pads">${pads}</div>
    </section>
    ${typeof ksugCard === 'function' ? ksugCard() : ''}
    <section class="card kc-card kc-p-cue">
      <div class="kc-h"><b>${esc(t('keys.cue.bankMem'))}</b><span class="faint tnum">${memIdx.length} / ${KC_MEM_MAX}</span><span class="spacer"></span>
        <span class="kc-grp" title="${esc(t('keys.cue.callTip'))}"><span class="kc-gl">${esc(t('keys.cue.call'))}</span><span class="kc-seg"><button class="btn btn-sm btn-icon" id="kc-callp" title="${esc(t('keys.cue.callPrev'))}" aria-label="${esc(t('keys.cue.callPrev'))}"${memIdx.length ? '' : ' disabled'}>${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" id="kc-calln" title="${esc(t('keys.cue.callNext'))}" aria-label="${esc(t('keys.cue.callNext'))}"${memIdx.length ? '' : ' disabled'}>${icon('arrowRight')}</button></span></span>
        <button class="btn btn-sm" data-mnew="1" title="${esc(t(memFull ? 'keys.cue.memFull' : 'keys.cue.memTip', { n: KC_MEM_MAX }))}"${memFull ? ' disabled' : ''}>${icon('plus')}${esc(t('keys.cue.mem'))} ${kbKbd('cue.memory')}</button></div>
      <div class="kc-mlist">${mems}</div>
    </section>
    <section class="card kc-card kc-ctl kc-p-cue">
      <div class="kc-grp" title="${esc(t('keys.cue.loopTip'))}"><span class="kc-gl">${esc(t('keys.cue.gLoop'))}</span>
        <button class="btn btn-sm${loopOn ? ' on' : ''}" id="kc-loop" aria-pressed="${loopOn}">${icon('refresh')}${esc(t('keys.cue.loop'))}</button><button class="btn btn-sm${li.inLoop ? ' on' : ''}" id="kc-reloop" aria-pressed="${li.inLoop}" title="${esc(kcReloopTip(li))}"${!li.inLoop && !li.can ? ' disabled' : ''}><span>${esc(t(li.inLoop ? 'keys.cue.exit' : 'keys.cue.reloop'))}</span></button><span class="kc-seg"><button class="btn btn-sm btn-icon" id="kc-lh" aria-label="${esc(t('keys.cue.loopLess'))}" title="${esc(t(li.inLoop ? 'keys.cue.loopHalve' : 'keys.cue.loopLess'))}"${li.less ? '' : ' disabled'}>−</button><span class="kc-v tnum" id="kc-lv" title="${esc(t('keys.cue.loopKeys'))}">${kcLenShow(li.shown)}</span><button class="btn btn-sm btn-icon" id="kc-ld" aria-label="${esc(t('keys.cue.loopMore'))}" title="${esc(t(li.inLoop ? 'keys.cue.loopDouble' : 'keys.cue.loopMore'))}"${li.more ? '' : ' disabled'}>+</button></span></div>
      <label class="kc-link" title="${esc(t('keys.cue.linkTip'))}"><input type="checkbox" id="kc-link"${KC.link ? ' checked' : ''}>${icon('link')}<span>${esc(t('keys.cue.link'))}</span></label>
      <div class="kc-grp" title="${esc(t('keys.cue.jumpTip'))}"><span class="kc-gl">${esc(t('keys.cue.gJumpSize'))}</span>
        <span class="kc-seg"><button class="btn btn-sm btn-icon" id="kc-js-" title="${esc(t('keys.cue.jumpLess'))}" aria-label="${esc(t('keys.cue.jumpLess'))}"${KC.jump === kcJumps()[0] ? ' disabled' : ''}>−</button><span class="kc-v kc-jv tnum">${esc(kcJumpText(KC.jump))}</span><button class="btn btn-sm btn-icon" id="kc-js+" title="${esc(t('keys.cue.jumpMore'))}" aria-label="${esc(t('keys.cue.jumpMore'))}"${KC.jump === kcJumps()[kcJumps().length - 1] ? ' disabled' : ''}>+</button></span></div>
      <div class="kc-grp" title="${esc(t('keys.cue.jumpTip'))}"><span class="kc-gl">${esc(t('keys.cue.gJump'))}</span>
        <span class="kc-seg"><button class="btn btn-sm btn-icon" id="kc-jb" aria-label="${esc(t('keys.cue.jumpBack'))}">${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" id="kc-jf" aria-label="${esc(t('keys.cue.jumpFwd'))}">${icon('arrowRight')}</button></span></div>
      <div class="kc-grp" title="${esc(t('keys.cue.quantTip'))}"><span class="kc-gl">${esc(t('keys.cue.gQuant'))}</span>
        <span class="kc-seg"><button class="btn btn-sm${KC.quant ? ' on' : ''}" id="kc-q" aria-pressed="${!!KC.quant}">${esc(t(KC.quant ? 'keys.cue.on' : 'keys.cue.off'))}</button><div class="select-wrap kc-sel"><select id="kc-qres" aria-label="${esc(t('keys.cue.quantRes'))}">${KC_QRES.map(r => `<option value="${r}"${r === KC.qres ? ' selected' : ''}>${esc(t('keys.cue.res.' + String(r).replace('.', '_')))}</option>`).join('')}</select></div></span></div>
    </section>
    <section class="card kc-card kc-gridcard kc-p-grid">
      <div class="kc-gridhead">
        <span class="kc-gl">${esc(t('keys.grid.label'))}</span>
        <b class="kc-bpmv tnum">${g ? kcNum(g.bpm) + ' BPM' : '—'}</b>
        <span class="faint kc-gwhy">${esc(gridWhy)}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm${KC.metro ? ' on' : ''}" id="kc-metro" aria-pressed="${!!KC.metro}" title="${esc(t('keys.grid.metroTip'))}">${esc(t('keys.grid.metro'))}</button>
        <button class="btn btn-sm${KC.grid ? ' on' : ''}" id="kc-gridb" aria-expanded="${!!KC.grid}" title="${esc(t('keys.grid.tip'))}">${esc(t('keys.grid.correct'))}${icon(KC.grid ? 'chevronDown' : 'chevronRight')}</button>
      </div>
      ${g && kcBarMarks() ? kcPhraseHtml() : ''}
      ${KC.grid ? '' : `<p class="faint kc-ghint">${esc(t('keys.grid.inside'))}</p>`}
      ${KC.grid ? `<div class="kc-gridrow">
      <button class="btn btn-sm" id="kc-detect" title="${esc(t('keys.grid.detectTip'))}"${KC.detecting ? ' disabled' : ''}>${esc(t(KC.detecting ? 'keys.grid.detecting' : 'keys.grid.detect'))}</button>
      <button class="btn btn-sm" data-z="max" title="${esc(t('keys.grid.closeTip'))}">${esc(t('keys.grid.close'))}</button>
      ${KC.cmp && g && g.src === 'rb' ? `<div class="kc-better">${icon('info')}<span>${esc(kcDiffText(KC.cmp))}</span>
        <button class="btn btn-sm" id="kc-useauto">${esc(t('keys.grid.useAuto'))}</button></div>` : ''}
      ${g && g.src === 'rb' ? `<button class="btn btn-sm" data-g="edit">${esc(t('keys.grid.edit'))}</button><span class="faint kc-ghint">${esc(t('keys.grid.rbHint'))}</span>` : g ? `
      <label class="kc-bpm">BPM <input id="kc-bpm" class="input tnum" value="${g.bpm.toFixed(2)}" inputmode="decimal"></label>
      <button class="btn btn-sm" id="kc-tap" title="${esc(t('keys.grid.tapTip'))}">${esc(t('keys.grid.tap'))} <span class="faint" id="kc-tapn"></span></button>
      <button class="btn btn-sm" data-g="half">÷2</button><button class="btn btn-sm" data-g="x2">×2</button>
      <button class="btn btn-sm" data-g="one" title="${esc(t('keys.grid.oneTip'))}">${esc(t('keys.grid.one'))}</button>
      <button class="btn btn-sm btn-icon" data-g="left" title="${esc(t('keys.grid.nudge', { ms: kcNudge() }))}">${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" data-g="right" title="${esc(t('keys.grid.nudge', { ms: kcNudge() }))}">${icon('arrowRight')}</button>
      <button class="btn btn-sm" data-st="-1" title="${esc(t('keys.grid.shrinkTip'))}">${esc(t('keys.grid.shrink'))}</button><button class="btn btn-sm" data-st="1" title="${esc(t('keys.grid.widenTip'))}">${esc(t('keys.grid.widen'))}</button>
      <button class="btn btn-sm${KC.drag ? ' on' : ''}" id="kc-drag" title="${esc(t('keys.grid.dragTip'))}">${esc(t('keys.grid.drag'))}</button>
      ${g.src === 'hand' ? `<button class="btn btn-sm btn-ghost" data-g="reset">${esc(t(KC.rb && KC.rb.grid ? 'keys.grid.resetRb' : 'keys.grid.reset'))}</button>` : ''}
      <span class="faint kc-ghint">${esc(t(KC.rb && KC.rb.grid ? 'keys.grid.handRbHint' : 'keys.grid.handHint'))}</span>` : ''}
      ${g ? `<div class="kc-check"><div class="kc-check-h"><b>${esc(t('keys.grid.check'))}</b> <span class="faint">${esc(t('keys.grid.checkHint'))}</span></div>
        <canvas id="kc-check" title="${esc(t('keys.grid.checkTip'))}"></canvas></div>` : ''}</div>` : ''}
    </section>
    ${typeof kphCard === 'function' ? kphCard() : ''}
    ${sbar ? `<div class="kc-save${sbar.tone ? ' tone-' + sbar.tone : ''}${sbar.more != null ? ' two' : ''}${sbar.tone === 'amber' || sbar.tone === 'red' ? ' dirty' : ''}">
      <i class="kc-dot" aria-hidden="true"></i><span class="kc-state" role="status" tabindex="-1" title="${esc(sbar.title || [sbar.say, sbar.more].filter(Boolean).join(' '))}">${kcSayHtml(sbar)}</span>${sbar.howto ? `<a href="#" class="kc-howto" id="kc-howto">${esc(t('keys.save.howTo'))}</a>` : ''}
      ${sbar.acts.length ? `<span class="kc-acts">${sbar.acts.map(kcActHtml).join('')}</span>` : ''}
    </div>` : ''}
    </div>`;
  const q = s => box.querySelector(s);
  q('.kc-pads').onclick = e => {
    const d = e.target.closest('[data-delhot]'); if (d) { e.stopPropagation(); kcDelHot(+d.dataset.delhot); return; }
    const b = e.target.closest('[data-hot]'); if (b) { b.blur(); kcHot(+b.dataset.hot); }
  };
  q('.kc-pads').oncontextmenu = e => { const b = e.target.closest('[data-hot]'); if (!b) return; e.preventDefault();
    const c = hot(+b.dataset.hot); if (c) kcCueMenu(b, c); };
  q('[data-mnew]').onclick = e => { e.currentTarget.blur(); kcMemory(); };
  box.querySelectorAll('[data-part]').forEach(b => { b.onclick = () => kcPartSet(b.dataset.part); });
  if (typeof kphBind === 'function') kphBind(box);
  if (typeof ksugBind === 'function') ksugBind(box);
  box.querySelectorAll('[data-other]').forEach(b => { b.onclick = () => kcFromOther(+b.dataset.other); });
  const mm = q('.kc-mlist'); if (mm) {
    mm.onclick = e => {
      const d = e.target.closest('[data-del]'); if (d) { kcDel(+d.dataset.del); return; }
      const au = e.target.closest('[data-auto]'); if (au) { kcAuto(+au.dataset.auto); return; }
      const nb = e.target.closest('[data-note]'); if (nb) { kcCueMenu(nb.closest('.kc-mrow'), KC.cues[+nb.dataset.note], true); return; }
      const g2 = e.target.closest('[data-go]'); if (g2) { kcGoMemory(KC.cues[+g2.dataset.go]); return; }
      if (e.target.closest('[data-mslot]')) kcMemory();
    };
    mm.ondblclick = e => { const g2 = e.target.closest('[data-go]'); if (g2 && !e.target.closest('[data-del],[data-auto]')) kcCueMenu(g2, KC.cues[+g2.dataset.go], true); };
    mm.oncontextmenu = e => { const g2 = e.target.closest('[data-go]'); if (g2) { e.preventDefault(); kcCueMenu(g2, KC.cues[+g2.dataset.go]); } };
    mm.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-go],[data-mslot],[data-auto],[data-note],[data-del]')) { e.preventDefault(); e.stopPropagation(); e.target.click(); } };
  }
  q('#kc-loop').onclick = e => { e.currentTarget.blur(); kcLoop(); };
  q('#kc-reloop').onclick = e => { e.currentTarget.blur(); kcReloop(); };
  q('#kc-callp').onclick = e => { e.currentTarget.blur(); kcCall(-1); };
  q('#kc-calln').onclick = e => { e.currentTarget.blur(); kcCall(1); };
  q('#kc-lh').onclick = () => kcLoopSize(-1); q('#kc-ld').onclick = () => kcLoopSize(1);
  q('#kc-jb').onclick = () => kcJump(-1); q('#kc-jf').onclick = () => kcJump(1);
  q('[id="kc-js-"]').onclick = () => kcJumpSize(-1); q('[id="kc-js+"]').onclick = () => kcJumpSize(1);
  q('#kc-link').onchange = e => { e.target.blur(); kcLinkSet(e.target.checked); };
  q('#kc-q').onclick = () => { KC.quant = !KC.quant; kcRender(); };
  q('#kc-qres').onchange = e => { KC.qres = +e.target.value; e.target.blur(); };
  q('#kc-gridb').onclick = () => { KC.grid = !KC.grid; kcRender(); };
  const ph = q('.kc-phrow'); if (ph) {
    ph.onclick = e => { const b = e.target.closest('button[data-ph]'); if (b) kcPhraseEdit(b.dataset.ph); };
    const pl = q('#kc-phlen'); if (pl) pl.onchange = e => { const v = e.target.value; e.target.blur(); kcPhraseLenSet(v === '' ? null : +v); };
  }
  q('#kc-metro').onclick = () => { KC.metro = !KC.metro; kcRender(); };
  const dg = q('#kc-drag'); if (dg) dg.onclick = () => { KC.drag = !KC.drag; kcRender(); };
  const tp = q('#kc-tap'); if (tp) tp.onclick = e => { e.currentTarget.blur(); kcTap(); };
  const gr = q('.kc-gridrow'); if (gr) gr.onclick = e => {
    const b = e.target.closest('[data-g]'); if (b) kcGridEdit(b.dataset.g);
    const s = e.target.closest('[data-st]'); if (s) kcGridStretch(+s.dataset.st, e.shiftKey);
    const z = e.target.closest('[data-z]'); if (z) { KP.zoom = 0.5; kpZoom(0); }
  };
  const dt = q('#kc-detect'); if (dt) dt.onclick = kcDetect;
  const ua = q('#kc-useauto'); if (ua) ua.onclick = kcUseAuto;
  const ck = q('#kc-check');
  if (ck) {
    ck.onclick = e => { const r = ck.getBoundingClientRect(), i = Math.floor((e.clientX - r.left) / r.width * KC_CHECK), b = (KC.checkBeats || [])[i];
      if (b != null) kpSeek(b / 1000); };   // only moves the play head: the deck's zoom stays as it is
    if (typeof kpFineLoad === 'function') kpFineLoad();
    kcCheckDraw(true);
  }
  const bpm = q('#kc-bpm'); if (bpm) { bpm.onchange = () => kcGridBpm(bpm.value); bpm.onkeydown = e => { if (e.key === 'Enter') bpm.blur(); }; }
  const fr = q('#kc-fromrb'); if (fr) fr.onclick = kcFromRb;
  const ra = q('#kc-rbadd'); if (ra) ra.onclick = kcRbAdd;
  const rd = q('#kc-read'); if (rd) rd.onclick = () => { if (KC.path && !KC.loading) kcLoad(KC.path); };
  const ud = q('#kc-undo'); if (ud) ud.onclick = kcUndoSave;
  const bk = q('#kc-back'); if (bk) bk.onclick = kcBack;
  const cn = q('#kc-cancel'); if (cn) cn.onclick = () => kcCancelWait();
  const on = q('#kc-turnon'); if (on) on.onclick = () => kcTurnOn(() => { if (KC.path) kcLoad(KC.path); });
  const dr = q('#kc-draft'); if (dr) dr.onclick = () => { if (KC.path) kcSend(KC.path); };
  const ps = q('#kph-save'); if (ps) ps.onclick = () => kphSave();
  const pd = q('#kph-draft'); if (pd) pd.onclick = () => { if (KC.path) kphSend(KC.path); };
  const pc = q('#kph-cancel'); if (pc) pc.onclick = () => kcCancelWait('phr');
  const pr = q('#kph-revert') || q('#kph-discard'); if (pr) pr.onclick = () => kphAct('revert');
  const hw = q('#kc-howto'); if (hw) hw.onclick = e => { e.preventDefault(); showPopover(hw, `<div class="kp-ninfo">${th('keys.save.howToText')}</div>`, { cls: 'kp-ninfopop' }); };
  const xb = q('#kc-xml'); if (xb) xb.onclick = e => showMenu(e.currentTarget, [
    { label: t('keys.cue.xmlOne'), onclick: () => kcXml(false) },
    { label: t('keys.cue.xmlAll'), onclick: () => kcXml(true) },
  ]);
  const rbb = q('#kc-rb'); if (rbb) rbb.onclick = () => {
    if (rbb.getAttribute('aria-disabled') === 'true') return;   // a save in flight: the button waits for its answer
    if (rbb.dataset.act === 'rbclear') kcRbClearAsk(); else kcToRb();
  };
  // loop / jump / quantize live in the deck, under the transport: always at hand next to the waveform
  const ctl = q('.kc-ctl');
  if (cbar && ctl) { ctl.classList.remove('card', 'kc-card', 'kc-p-cue'); cbar.replaceChildren(ctl); }
  // drawn anew: the focus goes back to the same control (a save bar's action that is gone: to the bar's sentence)
  kcFocusSet(focus, box, cbar);
  KC.loopSig = null;
  // the tempo in the deck's head follows the grid
  const chip = typeof kq === 'function' && kq('#kp-bpmchip'), f = kSel();
  if (chip && g && !(f && f.rb && f.rb.bpm)) { chip.innerHTML = `<small>${esc(t('keys.list.bpmLbl'))}</small>${esc(kcNum(g.bpm))}`; chip.hidden = false; }
}
/** right-click on a cue: its colour (16, or the default) and delete */
/** a cue's menu: its description (shown in rekordbox and on the players), colour, delete; `note`: the text field first */
function kcCueMenu(anchor, c0, note) {
  if (!c0 || !kcReady()) return;
  closeMenu && closeMenu();
  // the cue as the file holds it now: a read of the file in the background (after a save) brings new objects
  const p0 = KC.path, live = () => KC.path !== p0 ? null : KC.cues.includes(c0) ? c0
    : KC.cues.find(x => x.kind === c0.kind && (x.slot ?? -1) === (c0.slot ?? -1) && Math.round(x.ms) === Math.round(c0.ms)) || null;
  const c = c0;
  const m = document.createElement('div'); m.className = 'menu kc-colmenu';
  m.innerHTML = `<div class="menu-label">${esc(t('keys.cue.note'))}</div>
    <div class="kc-note-row"><input class="input kc-note-in" maxlength="255" placeholder="${esc(t('keys.cue.notePh'))}" value="${esc(c.comment || '')}" aria-label="${esc(t('keys.cue.note'))}"></div>
    <div class="menu-label">${esc(t('keys.cue.color'))}</div><div class="kc-sw">${KC_SWATCH.map(x => `<button style="--c:${x}" data-c="${x}" class="${c.color === x ? 'on' : ''}"></button>`).join('')}</div>
    <button class="menu-item" data-a="def"><span class="ic"></span><span>${esc(t('keys.cue.colorDef'))}</span></button>
    <button class="menu-item danger" data-a="del"><span class="ic"></span><span>${esc(t('keys.cue.del'))}</span></button>`;
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.min(window.innerWidth - m.offsetWidth - 8, r.left) + 'px'; m.style.top = (r.bottom + 6 + m.offsetHeight > window.innerHeight ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
  requestAnimationFrame(() => m.classList.add('show'));
  const inp = m.querySelector('.kc-note-in');
  // the description is kept when it changes: Enter, leaving the field, or closing the menu
  const keepNote = () => { const v = inp.value.trim(), x = live(); if (x && v !== (x.comment || '')) { if (v) x.comment = v; else delete x.comment; kcChanged(); } };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); close(); } else if (e.key === 'Escape') { inp.value = (live() || c).comment || ''; close(); } e.stopPropagation(); };
  if (note) setTimeout(() => { inp.focus(); inp.select(); });
  const close = () => { keepNote(); m.remove(); document.removeEventListener('pointerdown', away, true); };
  const away = e => { if (!m.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', away, true));
  m.onclick = e => {
    if (e.target === inp) return;
    const s = e.target.closest('[data-c]'), a = e.target.closest('[data-a]'), x = live();
    if (!s && !a) return;
    if (!x) { m.remove(); document.removeEventListener('pointerdown', away, true); return; }   // the cue is gone meanwhile
    const before = KC.cues.map(y => ({ ...y }));
    if (s) x.color = s.dataset.c;   // a colour chosen here wins over the one read from rekordbox (kcColIdx)
    else if (a.dataset.a === 'def') { delete x.rb_color; if (x.kind === 'hot') x.color = kcSlotCols()[x.slot]; else delete x.color; }
    else if (a.dataset.a === 'del') { inp.value = x.comment || ''; KC.cues.splice(KC.cues.indexOf(x), 1); }
    else return;
    close(); kcChanged();
    if (a && a.dataset.a === 'del') kcDelToast(x, before);
  };
}
async function kcSetView(v) {
  if (DATA && DATA.settings) DATA.settings.cue_view = v;
  kcRender(); kpDraw();
  try { DATA = await api('/api/settings', { cue_view: v }); } catch (e) { toast(errText(e), true); }
}

/* ---------- on the waveform ---------- */
/** grid lines, the loop and the cues on the close-up (centre = play head, `span` ms wide) and on the overview */
/** the beat check: the "one" of 12 bars spread over the track, each a close-up (−40 … +80 ms)
 *  with the grid line in the middle. When every kick starts on its line, the grid holds all through. */
const KC_CHECK = 12, KC_CHECK_PRE = 40, KC_CHECK_POST = 80;
function kcCheckDraw(force) {
  const cv = $('#kc-check'); if (!cv || !KC.path || KC.path !== KSEL) return;
  const g = kcGrid(), f = KP.fine && KP.fine.d && KP.fine.path === KC.path ? KP.fine : null, a = kpAudio();
  const none = KP.fine && KP.fine.path === KC.path && KP.fine.none;
  const durMs = (a && isFinite(a.duration) && a.duration > 0 ? a.duration : KP.wave && KP.wave.dur || 0) * 1000;
  const sig = JSON.stringify([g && g.src, g && g.bpm, g && (g.ms ?? (g.beats && g.beats[0].ms)), !!f, none, durMs, kWave(), cv.clientWidth]);
  if (!force && sig === KC.checkSig) return;
  KC.checkSig = sig;
  const dpr = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
  const c = cv.getContext('2d'); c.clearRect(0, 0, W, H);
  c.fillStyle = '#0d0e11'; c.fillRect(0, 0, W, H);
  KC.checkBeats = [];
  if (!g || !durMs) return;
  const cw = W / KC_CHECK;
  for (let i = 0; i < KC_CHECK; i++) {
    let b = kcBeatAt(durMs * (i + .5) / KC_CHECK); if (!b) continue;
    const one = b.ms - (b.n - 1) * b.len;              // the bar's "one"
    KC.checkBeats.push(one);
    const x0 = i * cw, x1 = x0 + cw - 2 * dpr;
    if (f) {
      // each box stretched to its own quiet … loud, so the kick's attack stands out over a steady bass
      const i0 = Math.max(0, Math.floor((one - KC_CHECK_PRE) / f.step)), i1 = Math.min(f.n, Math.ceil((one + KC_CHECK_POST) / f.step));
      if (i1 > i0) {
        const m = i1 - i0, d = new Uint8Array(m * 3);
        for (let band = 0; band < 3; band++) {
          let lo = 255, hi = 0;
          for (let k = i0; k < i1; k++) { const v = f.d[k * 3 + band]; if (v < lo) lo = v; if (v > hi) hi = v; }
          const r = Math.max(8, hi - lo);
          for (let k = 0; k < m; k++) d[k * 3 + band] = Math.round(255 * Math.pow((f.d[(i0 + k) * 3 + band] - lo) / r, 1.5));
        }
        kpBars(c, { n: m, d }, 0, m, x0, x1, H, false);
      }
    }
    const lx = x0 + (x1 - x0) * KC_CHECK_PRE / (KC_CHECK_PRE + KC_CHECK_POST);
    c.fillStyle = 'rgba(255,115,20,.95)'; c.fillRect(Math.round(lx), 0, Math.max(1, dpr), H);
    c.fillStyle = 'rgba(255,255,255,.75)'; c.font = `600 ${Math.round(9.5 * dpr)}px system-ui, sans-serif`; c.textBaseline = 'top';
    c.fillText(plTime(one / 1000), x0 + 3 * dpr, 3 * dpr);
    c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(x1, 0, 2 * dpr, H);
  }
  if (!f) { c.fillStyle = 'rgba(255,255,255,.6)'; c.font = `${Math.round(11 * dpr)}px system-ui, sans-serif`; c.textBaseline = 'middle'; c.fillText(t(none ? 'keys.grid.checkNone' : 'keys.grid.checkWait'), 10 * dpr, H / 2); }
}
/* ---------- bar markers (Settings: Bar markers, Highlight every N bars) ---------- */
const KC_BAR_PHRASES = [0, 4, 8, 16, 32];
/** a bar start is drawn on the overview only when the bars are at least this many CSS pixels apart (else only the highlighted ones) */
const KC_BAR_MIN_PX = 3;
/** the markers are on unless Settings turned them off */
const kcBarMarks = () => !(DATA && DATA.settings && DATA.settings.bar_marks === false);
/** every Nth bar is highlighted: 0 (none), 4, 8, 16 or 32; 8 until Settings says otherwise */
const kcBarPhrase = () => { const v = DATA && DATA.settings && DATA.settings.bar_phrase; return KC_BAR_PHRASES.includes(v) ? v : 8; };
/** the marker colours, from the tokens `--wave-bar` and `--wave-phrase` (read once: a canvas can't use a var()) */
let KC_COLS = null;
function kcMarkCols() {
  if (KC_COLS) return KC_COLS;
  let bar = '', phrase = '', cue = '';
  try { const cs = getComputedStyle(document.documentElement); bar = cs.getPropertyValue('--wave-bar').trim(); phrase = cs.getPropertyValue('--wave-phrase').trim(); cue = cs.getPropertyValue('--blue').trim(); } catch {}
  if (!bar || !phrase || !cue) return { bar: bar || 'rgba(255, 255, 255, .55)', phrase: phrase || '#2fd5c4', cue: cue || '#1863c4' };   // tokens not there (yet): not kept
  return (KC_COLS = { bar, phrase, cue });
}
/** how long a phrase is for this file: its own choice (`KC.plen`: 4, 8, 16 or 32), else Settings' (0 = no highlight) */
const kcPhraseLen = () => (KC.plen > 0 ? KC.plen : kcBarPhrase());
/** the earliest phrase start: 0 and below count back from a virtual start before the track, up to a phrase's length (-7 for 8 bars) */
const kcPhraseMin = () => 1 - (kcPhraseLen() || 32);
/** the bar the highlighted bars start at (this file's "phrases start at bar", 1 until set; KC.phr; 0 and below = before the track) */
const kcPhraseBar = () => {
  const a = KC.phr == null ? 1 : Math.round(Number(KC.phr));
  if (!Number.isFinite(a) || a === 1) return 1;
  if (a < 1) { const m = kcPhraseMin(), n = 1 - m; return a < m ? a + n * Math.ceil((m - a) / n) : a;   // too early for this length: the same bars, one phrase or more later
  }
  const L = KC.barList;   // the bars of the grid in use (kept by the overview): an anchor past the last one stands at the last
  return L && L.no.length ? Math.max(1, Math.min(KC.phr, L.no[L.no.length - 1])) : KC.phr;
};
/** a highlighted bar: the anchor and every Nth after it, so bar 1, 9, 17 for 8 (where rekordbox's phrases start), or 3, 11, 19 from
 *  bar 3; bars before an anchor after the first are not highlighted. An anchor of 1 or below counts on from a start before the
 *  track: from 0 every 8th is bar 8, 16, 24 (bars start at 1, so nothing before it). */
const kcBarIsPhrase = (barNo, n) => { const a = kcPhraseBar(); return !!n && barNo >= (a > 1 ? a : 1) && (barNo - a) % n === 0; };
/** the first highlighted bar for an anchor (the anchor itself from bar 1 on, else the first bar the count back from it reaches) */
const kcPhraseFirst = (a, n) => a >= 1 || !n ? a : a + n * Math.ceil((1 - a) / n);
/** the number of the last bar that starts inside the track (the anchor can't go past it), 1 while no grid or length is known */
function kcBarLast() {
  // the length the overview draws with (the audio's, else the waveform's), so the list is the one in use
  const au = typeof kpAudio === 'function' && kpAudio(), w = KP.wave, dur = au && isFinite(au.duration) && au.duration > 0 ? au.duration : w && w.dur;
  const L = kcBarList(dur ? dur * 1000 : 0); return L && L.no.length ? L.no[L.no.length - 1] : 9999;
}
/** the bar under the play head (1 before the grid's first bar) */
function kcBarHere() { const b = kcBeatAt(kcNow()); return (b && kcBarOf(b)) || 1; }
/** this file's phrase start bar: clamped to the track's bars, shown at once, kept by the server (none when it is the one kept) */
async function kcPhraseSet(bar) {
  const p = KC.path; if (!p || !kcReady()) return false;
  const v = Math.round(Number(bar));
  bar = Math.max(kcPhraseMin(), Math.min(kcBarLast(), Number.isFinite(v) ? v : 1));
  if (bar === kcPhraseBar()) return false;
  KC.phr = bar; kcRender(); kpDraw();
  try { await api('/api/track/phrase-bar', { path: p, bar }); } catch (e) { toast(errText(e), true); return false; }
  return true;
}
/** the "Phrases start at bar" row of the grid card: − / + one bar (below 1 to 0, -1 … : before the track), Here, and back to bar 1 */
function kcPhraseHtml() {
  const a = kcPhraseBar(), n = kcPhraseLen(), last = kcBarLast(), f = kcPhraseFirst(a, n), g = kcBarPhrase();
  return `<div class="kc-phrow" title="${esc(t('keys.phrase.tip', { n }))}"><span class="kc-gl">${esc(t('keys.phrase.label'))}</span>
    <span class="kc-seg"><button class="btn btn-sm btn-icon" data-ph="less" aria-label="${esc(t('keys.phrase.less'))}"${a <= kcPhraseMin() ? ' disabled' : ''}>−</button><span class="kc-v tnum" id="kc-phbar" role="status">${a}</span><button class="btn btn-sm btn-icon" data-ph="more" aria-label="${esc(t('keys.phrase.more'))}"${a >= last ? ' disabled' : ''}>+</button></span>
    <button class="btn btn-sm" data-ph="here" title="${esc(t('keys.phrase.hereTip'))}">${esc(t('keys.phrase.here'))}</button>
    <button class="btn btn-sm btn-ghost" data-ph="reset"${a === 1 ? ' disabled' : ''}>${esc(t('keys.phrase.reset'))}</button>
    <span class="kc-gl">${esc(t('keys.phrase.len'))}</span>
    <div class="select-wrap kc-sel"><select id="kc-phlen" aria-label="${esc(t('keys.phrase.len'))}" title="${esc(t('keys.phrase.lenTip'))}"><option value=""${KC.plen > 0 ? '' : ' selected'}>${esc(g ? t('keys.phrase.lenDefault', { n: g }) : t('keys.phrase.lenOff'))}</option>${KC_BAR_PHRASES.filter(v => v > 0).map(v => `<option value="${v}"${KC.plen === v ? ' selected' : ''}>${esc(t('keys.phrase.lenBars', { n: v }))}</option>`).join('')}</select></div>
    ${n ? `<span class="faint kc-ghint">${esc(t('keys.phrase.hint', { a: f, b: f + n, c: f + 2 * n }))}</span>` : ''}
    ${n && a <= 0 ? `<span class="faint kc-ghint" id="kc-phpre">${esc(t('keys.phrase.before'))}</span>` : ''}</div>`;
}
/** right-click on the close-up: start the phrases at the bar under the pointer (the bar the pointer is in, as the grid counts them) */
function kcPhraseMenu(det, x, y) {
  if (!kcReady() || !kcGrid() || !kcBarMarks() || !kcPhraseLen()) return false;
  const r = det.getBoundingClientRect(), at = (KP.scrub != null ? KP.scrub : kpAt()) * 1000, Z = (KP.zoom || 12) * 1000;
  const b = kcBeatAt(at + (x - r.left - r.width / 2) / r.width * Z), bar = b && kcBarOf(b);
  if (!bar) return false;
  const anchor = { getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }), setAttribute() {}, removeAttribute() {} };
  showMenu(anchor, [{ label: t('keys.phrase.menu', { bar }), disabled: bar === kcPhraseBar(), onclick: () => kcPhraseSet(bar) }]);
  return true;
}
/** this file's phrase length (4, 8, 16, 32; null = Settings'): shown at once and kept by the server. A start that is too early for
 *  the new length moves by whole phrases (the same bars stay highlighted), and goes with it in the same request. */
async function kcPhraseLenSet(len) {
  const p = KC.path; if (!p || !kcReady()) return false;
  len = KC_BAR_PHRASES.includes(len) && len > 0 ? len : null;
  if (len === (KC.plen > 0 ? KC.plen : null)) return false;
  const bar0 = kcPhraseBar(); KC.plen = len;
  const bar = kcPhraseBar(), body = { path: p, len };   // the same bar number for a longer phrase, a later one when it was too early for a shorter
  if (bar !== bar0 || KC.phr !== bar) { KC.phr = bar; body.bar = bar; }
  kcRender(); kpDraw();
  try { await api('/api/track/phrase-bar', body); } catch (e) { toast(errText(e), true); return false; }
  return true;
}
/** the controls' "Phrases start at bar": − / + one bar, Here (the bar under the play head), the first bar again */
function kcPhraseEdit(op) {
  const a = kcPhraseBar();
  kcPhraseSet(op === 'less' ? a - 1 : op === 'more' ? a + 1 : op === 'here' ? kcBarHere() : 1);
}
/** the start of every bar of the grid in use up to `durMs`: `ms[i]` and the bar's number `no[i]` (as the deck counts them,
 *  kcBarOf). Kept until the grid or the length changes, so the overview draws it each frame without making a list. */
function kcBarList(durMs) {
  const g = kcGrid(); if (!g || !(durMs > 0)) return null;
  const L = KC.barList, beats = g.beats || null;
  if (L && L.beats === beats && L.bpm === g.bpm && L.start === g.ms && L.dur === durMs) return L;
  const ms = [], no = [], MAX = 6000;
  if (beats) {
    const bars = kcBeatBars(beats), last = beats[beats.length - 1], len = 60000 / last.bpm;
    for (let i = 0; i < beats.length && ms.length < MAX; i++) if (beats[i].n === 1 && beats[i].ms <= durMs) { ms.push(beats[i].ms); no.push(bars[i]); }
    // past rekordbox's last beat: bars of the last tempo, from the first "one" after it
    let t = last.n === 1 ? last.ms + 4 * len : last.ms + (5 - last.n) * len, k = bars[beats.length - 1] + 1;
    for (; t <= durMs && ms.length < MAX; t += 4 * len, k++) { ms.push(t); no.push(k); }
  } else {
    const bar = 240000 / g.bpm, first = g.ms - Math.floor(g.ms / bar) * bar;   // the first "one" at or after 0
    for (let k = 0, t = first; t <= durMs && k < MAX; k++, t = first + k * bar) { ms.push(t); no.push(k + 1); }
  }
  return (KC.barList = { beats, bpm: g.bpm, start: g.ms, dur: durMs, ms, no });
}
/** the bar starts on the overview: a short tick at the top for each bar, a line over the whole height for each highlighted bar.
 *  Bars closer than KC_BAR_MIN_PX are left out; so are the highlighted ones when even those are that close. */
function kcBarsDraw(oc, W, H, durMs) {
  if (!kcBarMarks()) return;
  const L = kcBarList(durMs); if (!L) return;
  const dpr = window.devicePixelRatio || 1, n = kcPhraseLen(), cols = kcMarkCols(), c = L.ms.length;
  const gap = c > 1 ? W * (L.ms[c - 1] - L.ms[0]) / (c - 1) / durMs : W, min = KC_BAR_MIN_PX * dpr;
  const bars = gap >= min, phr = n > 0 && gap * n >= min;
  if (!bars && !phr) return;
  const w = Math.max(1, Math.round(dpr)), tick = Math.round(H * .3);
  for (let i = 0; i < c; i++) {
    const hi = kcBarIsPhrase(L.no[i], n);
    if (hi ? !phr : !bars) continue;
    const x = Math.round(W * L.ms[i] / durMs);
    if (hi) { oc.fillStyle = cols.phrase; oc.fillRect(x, 0, Math.max(2, Math.round(1.5 * dpr)), H); }
    else { oc.fillStyle = cols.bar; oc.fillRect(x, 0, w, tick); }
  }
}
function kcDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  if (!KSEL || KC.path !== KSEL) return;
  if (KC.grid) kcCheckDraw(false);
  // rekordbox's phrases under everything else (Grid & cues tab)
  if (typeof kphDraw === 'function' && (typeof kpTabNow !== 'function' || kpTabNow() === 'cue')) kphDraw(oc, W, H, dc, DW, DH, atMs, span, durMs);
  kcBarsDraw(oc, W, H, durMs);   // the overview's bar markers, under the cues
  const x = ms => DW / 2 + (ms - atMs) / span * DW;
  // grid: a thin line each beat, a bright one each bar, a coloured one each Nth bar (Settings)
  if (kcGrid()) {
    let b = kcBeatAt(atMs - span / 2);
    const cols = kcMarkCols(), N = kcBarMarks() ? kcPhraseLen() : 0;
    for (let i = 0; b && i < 400; i++) {
      const px = x(b.ms);
      if (px > DW) break;
      if (px >= 0) {
        const one = b.n === 1, barNo = one ? kcBarOf(b) : 0, hi = one && kcBarIsPhrase(barNo, N);
        dc.fillStyle = hi ? cols.phrase : one ? cols.bar : 'rgba(255,255,255,.16)'; dc.fillRect(Math.round(px), 0, hi ? 3 : one ? 2 : 1, DH);
        // the bar's number at the top on the "one" (orange, the highlighted bars' colour for those); at the bottom each beat's place in the bar, 1 2 3 4, the 1 red
        const room = b.len / span * DW;
        const fs = Math.round(Math.max(11, Math.min(15, DH * .1))), bh = fs * 1.35, bx = Math.round(px);
        const chip = (label, by, bg, fg, weight) => {
          dc.font = `${weight} ${fs}px system-ui, sans-serif`; dc.textBaseline = 'middle';
          const bw = dc.measureText(label).width + fs * .7;
          dc.fillStyle = bg; dc.fillRect(bx, by, bw, bh);
          dc.fillStyle = fg; dc.fillText(label, bx + fs * .35, by + bh / 2 + 1);
        };
        if (barNo && room * 4 > 34) chip(String(barNo), 2, hi ? cols.phrase : '#ff7314', '#000', 800);
        if (b.n && room > 22) chip(String(b.n), DH - bh - 2, one ? '#e5262d' : 'rgba(255,255,255,.22)', one ? '#fff' : 'rgba(255,255,255,.92)', one ? 800 : 650);
      }
      b = kcBeatAt(b.ms + b.len + 1);
    }
  }
  const dpr = window.devicePixelRatio || 1;
  // size: the letter's square in CSS pixels (a hot cue), else a small triangle (a memory cue)
  const mark = (ctx, px, h, col, label, size, lx = px) => {
    const lw = Math.max(1, Math.round((size < 14 ? 1 : 2) * dpr));
    ctx.fillStyle = col; ctx.fillRect(Math.round(px), 0, lw, h);
    if (label) { const s = Math.round(size * dpr); ctx.fillRect(Math.round(lx), 0, s, s);
      ctx.fillStyle = '#000'; ctx.font = `800 ${Math.round(s * .7)}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillText(label, Math.round(lx) + s / 2, s / 2 + dpr * .5); ctx.textAlign = 'start'; }
    else { const t = (size < 14 ? 4 : 6) * dpr; ctx.beginPath(); ctx.moveTo(px - t, 0); ctx.lineTo(px + t + lw, 0); ctx.lineTo(px + lw / 2, t * 1.3); ctx.fill(); }
  };
  // the cue point of the CUE button (session only, not a cue of the track): a line with a flag at its foot, in the --blue token
  if (KC.cuePoint != null) {
    const col = kcMarkCols().cue, cm = (ctx, px, h, big) => {
      const lw = Math.max(1, Math.round((big ? 2 : 1) * dpr)), tr = (big ? 7 : 4) * dpr;
      ctx.fillStyle = col; ctx.fillRect(Math.round(px), 0, lw, h);
      ctx.beginPath(); ctx.moveTo(px - tr, h); ctx.lineTo(px + tr + lw, h); ctx.lineTo(px + lw / 2, h - tr * 1.3); ctx.fill();
    };
    const px = x(KC.cuePoint); if (px >= -20 && px <= DW + 20) cm(dc, px, DH, true);
    cm(oc, W * KC.cuePoint / durMs, H, false);
  }
  if (typeof kpTabNow === 'function' && kpTabNow() !== 'cue' && !kpKeyCues()) return;
  for (const c of KC.cues) {
    const col = kcColor(c), lab = c.kind === 'hot' ? KC_HOT[c.slot] : '';
    if (c.out) {
      kpLoopBox(dc, x(c.ms), (c.out - c.ms) / span * DW, DH, col, dpr);
      kpLoopBox(oc, W * c.ms / durMs, Math.max(2, W * (c.out - c.ms) / durMs), H, col, dpr, true);
    }
    const px = x(c.ms); if (px >= -40 && px <= DW + 40) mark(dc, px, DH, col, lab, 17);
  }
  // the overview: a whole track in a few hundred pixels, so cues close together would hide each
  // other's letter: the line stays at the cue, the letter moves right until it is clear
  let end = -1e9;
  for (const c of [...KC.cues].sort((a, b) => a.ms - b.ms)) {
    const col = kcColor(c), lab = c.kind === 'hot' ? KC_HOT[c.slot] : '', px = W * c.ms / durMs;
    const lx = lab ? Math.min(W - Math.round(11 * dpr), Math.max(px, end + dpr)) : px;
    mark(oc, px, H, col, lab, 11, lx);
    if (lab) end = lx + Math.round(11 * dpr);
  }
  // suggested cues lie on top of the set ones
  if (typeof ksugDraw === 'function') ksugDraw(oc, W, H, dc, DW, DH, atMs, span, durMs);
  if (typeof kphFixDraw === 'function' && (typeof kpTabNow !== 'function' || kpTabNow() === 'cue')) kphFixDraw(oc, W, H, dc, DW, DH, atMs, span, durMs);
}

/* CUE held on the keyboard: the key (or a modifier of its combo) let go, or the window left, ends the preview */
document.addEventListener('keyup', e => {
  if (KC.hold && KC.hold.code && (e.code === KC.hold.code || /^(Alt|Shift|Control|Meta)(Left|Right)$/.test(e.code))) kcCueUp();
}, true);
window.addEventListener('blur', () => kcCueUp());

/** `cue.save`: what the Save button of the open part does (on the Key tab the key, else the phrases or the cues of the
 *  save bar), the buttons marked `data-save`. "Save my cues" is not one: it stays a click. Removing every cue asks, as
 *  the button does */
function kcSaveByKey() {
  const b = kq(kpTabNow() !== 'cue' ? '#kp-compare [data-save]' : '.kc-save [data-save]');
  if (b && !b.disabled) b.click();
}

/* ---------- keys (shortcuts.js, cue.*; by default with Shift / Alt (Option), so the piano keeps the letters) ---------- */
document.addEventListener('keydown', e => {
  if (PAGE !== 'keys' || e.isComposing) return;
  if ((e.metaKey || e.ctrlKey) && kbIs(e, 'cue.save')) e.preventDefault();   // the key is ours here: never the browser's own save
  if (!KSEL) return;
  const el = document.activeElement, tg = (el && el.tagName) || '';
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tg) && el.type !== 'range' || (el && el.isContentEditable)) return;
  if (document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && TOUR)) return;
  // on the Key tab the piano's letters come first
  if (kpTabNow() !== 'cue' && (kbNote(e) >= 0 || kbFind(e, 'piano.'))) return;
  const hot = kbHot(e), mem = hot ? '' : kbMem(e), id = hot || mem ? '' : kbFind(e, 'cue.');
  if (!hot && !mem && !id) return;
  e.preventDefault(); e.stopPropagation();
  // with the beat check open, the hot cue keys go to its boxes: 1–8, with the delete modifier 9–12
  if (hot && kcPart() === 'grid' && KC.grid && kq('#kc-check')) {
    const b = (KC.checkBeats || [])[hot.slot + (hot.del ? 8 : 0)];
    if (b != null && !e.repeat) kpSeek(b / 1000);
    return;
  }
  if (hot) { if (!e.repeat) hot.del ? kcDelHot(hot.slot) : kcHot(hot.slot); return; }
  if (mem) { if (!e.repeat) mem === 'del' ? kcDelMemory() : kcMemory(); return; }
  switch (id) {
    case 'cue.jumpBack': kcJump(-1); break;
    case 'cue.jumpFwd': kcJump(1); break;
    case 'cue.jumpMore': kcJumpSize(1); break;
    case 'cue.jumpLess': kcJumpSize(-1); break;
    case 'cue.loop': if (!e.repeat) kcLoop(); break;
    case 'cue.reloop': if (!e.repeat) kcReloop(); break;
    case 'cue.cuePoint': if (!e.repeat) kcCueDown(e.code); break;
    case 'cue.callPrev': if (!e.repeat) kcCall(-1); break;
    case 'cue.callNext': if (!e.repeat) kcCall(1); break;
    case 'cue.loop4': case 'cue.loop8': case 'cue.loop16': case 'cue.loop32': if (!e.repeat) kcLoopKey(+id.slice(8)); break;
    case 'cue.loopLess': kcLoopSize(-1); break;
    case 'cue.loopMore': kcLoopSize(1); break;
    case 'cue.quant': KC.quant = !KC.quant; kcRender(); break;
    case 'cue.tap': if (!e.repeat) kcTap(); break;
    case 'cue.metro': KC.metro = !KC.metro; kcRender(); break;
    case 'cue.suggest': if (!e.repeat && typeof ksugKey === 'function') ksugKey(); break;
    case 'cue.save': if (!e.repeat) kcSaveByKey(); break;
    case 'cue.addAll': if (!e.repeat && typeof ksugAddAll === 'function') ksugAddAll(); break;
    case 'cue.zoomOut': kpZoom(1); break;
    case 'cue.zoomIn': kpZoom(-1); break;
    default: if (!e.repeat && /^cue\.mem\d+$/.test(id)) kcCallN(+id.slice(7));
  }
}, true);
