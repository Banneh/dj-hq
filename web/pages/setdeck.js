// Set builder: the preview of a transition. Deck A leaves its track at the chosen exit, deck B comes in at its
// entry, kept on A's beat. Two <audio> elements of their own, outside the page's markup, so a redraw never
// stops them; the bottom player is never touched except to stop it. Both decks play into one AudioContext, so
// they run on one clock, and a level is a gain node's: an element whose own volume goes to 0 and back is moved
// to another output by the browser and jumps by tens of milliseconds. The panel lies under the page's columns
// (pages/setbuilder.js draws it through sbDeckHtml); the numbers are in pages/setmath.js. The state is
// SB.deck (the open pair), null when the panel is closed, and SB.drafts (what was changed and not saved);
// nothing here runs when the file loads.

/** how often B is compared with where it should be, ms */
const SB_SYNC_MS = 250;
/** the lead of a preview without a beat grid, ms */
const SB_LEAD_MS = 30000;
/** half of the close-up: 8 bars each side of the point, or this without a grid, ms */
const SB_ZOOM_BEATS = 32, SB_ZOOM_MS = 15000;

/** the two audio elements and their way out, made at the first preview */
function sbAudios() {
  if (SB.audio) return SB.audio;
  SB.audio = [new Audio(), new Audio()];
  SB.ctx = new AudioContext();
  SB.gains = SB.audio.map(a => {
    const gain = SB.ctx.createGain();
    SB.ctx.createMediaElementSource(a).connect(gain);
    gain.connect(SB.ctx.destination);
    return gain;
  });
  SB.audio.forEach((a, i) => {
    a.preload = 'auto';
    a.preservesPitch = true;
    a.addEventListener('ended', () => i === 0 ? sbDeckAEnded() : sbDeckStop());
    a.addEventListener('error', () => {
      const d = SB.deck, dk = d && (i === 0 ? d.a : d.b);
      if (!dk || !a.getAttribute('src')) return;
      dk.error = a.error && a.error.message || 'audio';
      sbDeckStop();
      sbDeckPaint();
    });
  });
  return SB.audio;
}
const sbPlay = a => { const p = a.play(); if (p && p.catch) p.catch(() => {}); };
/** how loud deck i is, 0 to 1 */
const sbLevel = (i, v) => { SB.gains[i].gain.value = v; };

/* ---------- opening and closing ---------- */
function sbWaveData(r) {
  const b = atob(r.bands), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return { n: r.n, d: u, step: r.step || 0 };
}
/** one deck's track: the grid and cues, the waveform and its close-zoom version (without one: the coarse) */
async function sbDeckRead(d, dk) {
  try {
    const [mix, peaks, fine] = await Promise.all([api('/api/sets/mix', { path: dk.path }), api('/api/peaks', { path: dk.path }),
      api('/api/peaks/fine', { path: dk.path }).catch(() => null)]);
    if (SB.deck !== d) return;
    dk.mix = mix; dk.wave = sbWaveData(peaks); dk.fine = fine ? sbWaveData(fine) : null;
  } catch (e) { dk.error = errText(e); }
}
/** the preview of a to b: the saved points of the pair, or the defaults */
async function sbDeckOpen(a, b) {
  const set = sbSet();
  if (!set) return;
  if (SB.deck && SB.deck.a.path === a && SB.deck.b.path === b) return sbDeckShow();
  sbDeckClose();
  const saved = sbPair(set, a, b), draft = SB.drafts && SB.drafts.get(JSON.stringify([set.id, a, b]));
  const from = draft || (saved ? { out: saved.out_ms, inn: saved.in_ms, note: saved.note } : { out: null, inn: null, note: '' });
  const d = SB.deck = { set: set.id, a: { path: a }, b: { path: b }, out: from.out, inn: from.inn, note: from.note, def: null,
    playing: false, started: false, bOn: false, aDone: false, timer: 0, gate: 0, since: 0, drawn: '' };
  sbAudios().forEach((el, i) => { el.src = '/api/file?path=' + encodeURIComponent(i ? b : a); el.load(); });
  document.addEventListener('play', sbDeckOther, true);
  document.addEventListener('keydown', sbDeckKey);
  sbDeckPaint();
  sbDeckShow();
  await Promise.all([sbDeckRead(d, d.a), sbDeckRead(d, d.b)]);
  if (SB.deck !== d) return;   // closed, or another pair is open
  if (d.a.mix && d.b.mix) {
    const at = (m, fn) => fn(m.cues, m.grid, m.points, m.dur * 1000);
    d.def = { out: at(d.a.mix, sbDefaultOut), inn: at(d.b.mix, sbDefaultIn) };
    if (d.out == null) d.out = d.def.out;
    if (d.inn == null) d.inn = d.def.inn;
    sbDeckSeek();
  }
  sbDeckPaint();
  if (SB.deck === d) sbDeckShow();   // the panel has its full height only now
}
/** stops and unloads both decks and takes the panel away */
function sbDeckClose() {
  if (!SB.deck) return;
  sbDeckHalt();
  SB.deck = null;
  for (const a of SB.audio || []) { a.removeAttribute('src'); a.load(); }
  document.removeEventListener('play', sbDeckOther, true);
  document.removeEventListener('keydown', sbDeckKey);
  if (SB.ctx) SB.ctx.suspend();
  const el = document.getElementById('sbl-deck');
  if (el) el.remove();
}
function sbDeckShow() {
  const el = document.getElementById('sbl-deck');
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
}

/* ---------- the sound ---------- */
const sbDeckReady = d => !!d && !!d.a.mix && !!d.b.mix && !d.a.error && !d.b.error && d.out != null && d.inn != null;
/** where B has to be while A is at tA (ms) */
const sbFollowAt = (d, tA) => sbFollow(d.a.mix.grid, d.b.mix.grid, d.out, d.inn, tA);
/** where the preview starts on A: 16 bars before the exit */
function sbDeckFrom(d) {
  const g = d.a.mix.grid;
  return Math.max(0, sbHasGrid(g) ? sbBeatMs(g.beats, sbBeatPos(g.beats, d.out) - SB_LEAD * 4) : d.out - SB_LEAD_MS);
}
/** the place on A at which B's track begins: before it B waits */
function sbDeckZero(d) {
  const f = sbFollowAt(d, d.out), ga = d.a.mix.grid, gb = d.b.mix.grid;
  if (!f.matched) return d.out - d.inn;
  return sbBeatMs(ga.beats, sbBeatPos(ga.beats, d.out) + (sbBeatPos(gb.beats, 0) - sbBeatPos(gb.beats, d.inn)) / f.k);
}
/** both paused, no timer left */
function sbDeckHalt() {
  const d = SB.deck;
  if (!d) return;
  clearInterval(d.timer); clearTimeout(d.gate);
  d.timer = 0; d.gate = 0; d.playing = false;
  for (const a of SB.audio || []) a.pause();
}
/** one thing plays at a time */
function sbDeckYield() {
  if (typeof stopPlayer === 'function') stopPlayer();
  if (typeof scYield === 'function') scYield();
  if (typeof bcpClose === 'function') bcpClose();
}
/** the two places as the preview starts, without playing */
function sbDeckSeek() {
  const d = SB.deck;
  if (!sbDeckReady(d)) return;
  const [A, B] = sbAudios(), from = sbDeckFrom(d), f = sbFollowAt(d, from);
  A.playbackRate = 1; A.currentTime = from / 1000;
  B.playbackRate = f.rate; B.currentTime = Math.max(0, f.t) / 1000;
}
/** from the start of the transition: B runs silently from its place (or starts once it reaches 0) */
function sbDeckStart() {
  const d = SB.deck;
  if (!sbDeckReady(d)) return;
  sbDeckHalt();
  sbDeckYield();
  sbDeckSeek();
  const [A, B] = sbAudios();
  d.started = true; d.aDone = false; d.bOn = sbFollowAt(d, sbDeckFrom(d)).t >= 0;
  sbLevel(0, SB.vol[0]); sbLevel(1, 0);
  sbPlay(A);
  if (d.bOn) sbPlay(B);
  sbDeckRun();
}
function sbDeckRun() {
  const d = SB.deck;
  SB.ctx.resume();   // after Play: a context may only start on the user's own press
  d.playing = true; d.since = Date.now();
  d.timer = setInterval(sbDeckSync, SB_SYNC_MS);
  sbDeckGates();
  sbDeckPaintPlay();
}
/** B starts when its place reaches 0 and is heard from its entry: both fall between two syncs, so they have a
 *  timer of their own */
function sbDeckGates() {
  const d = SB.deck;
  if (!d || !d.playing || d.aDone) return;
  clearTimeout(d.gate);
  const [A, B] = SB.audio, tA = A.currentTime * 1000;
  if (!d.bOn) {
    const f = sbFollowAt(d, tA);
    if (f.t >= 0) { d.bOn = true; B.currentTime = f.t / 1000; B.playbackRate = f.rate; sbPlay(B); }
  }
  const heard = tA >= d.out;
  sbLevel(1, heard ? SB.vol[1] : 0);
  let wait = heard ? Infinity : d.out - tA;
  if (!d.bOn) wait = Math.min(wait, sbDeckZero(d) - tA);
  if (wait < Infinity) d.gate = setTimeout(sbDeckGates, Math.max(5, wait));
}
function sbDeckSync() {
  const d = SB.deck;
  if (!d || !d.playing) return;
  // SoundCloud was started from the player bar: its player is not on this page's document
  if (typeof SC !== 'undefined' && SC.now && SC.now.playing && Date.now() - d.since > 2500) return sbDeckPause();
  sbDeckGates();
  const [A, B] = SB.audio;
  if (d.aDone || !d.bOn || A.paused || B.paused || A.seeking || B.seeking) return;
  const f = sbFollowAt(d, A.currentTime * 1000), n = sbNudge(B.currentTime * 1000 - f.t);
  if (n && n.seek) { B.currentTime = f.t / 1000; B.playbackRate = f.rate; }
  else B.playbackRate = f.rate * (n ? n.factor : 1);
}
/** A is over: B plays on alone at its last rate */
function sbDeckAEnded() {
  const d = SB.deck;
  if (!d || !d.playing) return;
  d.aDone = true;
  clearTimeout(d.gate);
  const B = SB.audio[1];
  sbLevel(1, SB.vol[1]);
  if (!d.bOn) { d.bOn = true; B.currentTime = d.inn / 1000; sbPlay(B); }
}
/** both stop; the next Play starts from the start */
function sbDeckStop() {
  const d = SB.deck;
  if (!d) return;
  sbDeckHalt();
  d.started = false;
  sbDeckPaintPlay();
}
function sbDeckPause() {
  sbDeckHalt();
  sbDeckPaintPlay();
}
function sbDeckToggle() {
  const d = SB.deck;
  if (!d) return;
  if (d.playing) return sbDeckPause();
  if (!d.started) return sbDeckStart();
  sbDeckYield();
  const [A, B] = SB.audio;
  if (!d.aDone) {
    sbPlay(A);
    if (d.bOn) { B.currentTime = sbFollowAt(d, A.currentTime * 1000).t / 1000; sbPlay(B); }
  } else sbPlay(B);
  sbDeckRun();
}
function sbDeckVol(i, value) {
  SB.vol[i] = Math.max(0, Math.min(1, Number(value) / 100));
  const d = SB.deck;
  if (!d || !SB.audio) return;
  if (i === 0) sbLevel(0, SB.vol[0]);
  else if (!d.playing || d.aDone || SB.audio[0].currentTime * 1000 >= d.out) sbLevel(1, SB.vol[1]);
}
/** any other sound that starts in the page stops the decks */
function sbDeckOther(e) {
  if (SB.deck && SB.deck.playing && !SB.audio.includes(e.target)) sbDeckPause();
}
/** Space, while the bottom player has nothing and nothing that takes Space has the focus */
function sbDeckKey(e) {
  if (!SB.deck || e.defaultPrevented || e.isComposing || kbFind(e, 'player.') !== 'player.toggle') return;
  if (PLAYER.path || (typeof scBarModel === 'function' && scBarModel())) return;
  const el = document.activeElement;
  if (el && (/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(el.tagName) || el.isContentEditable || (el.getAttribute && el.getAttribute('role') === 'button'))) return;
  if (document.querySelector('.overlay, .menu')) return;
  e.preventDefault();
  if (!e.repeat) sbDeckToggle();
}

/* ---------- the points ---------- */
/** the place a click means: a cue or a suggestion within `reach` ms of it, else the nearest bar (with Shift the
 *  nearest 16-bar phrase); without a grid the place itself */
function sbDeckSnap(mix, ms, reach, shift) {
  const near = [...mix.cues, ...mix.points].map(x => x.ms).filter(x => Math.abs(x - ms) <= reach);
  if (near.length) return near.reduce((a, b) => Math.abs(b - ms) < Math.abs(a - ms) ? b : a);
  const at = shift ? sbSnapPhrase(mix.grid, ms, mix.phrase_bar) : sbSnapBar(mix.grid, ms);
  return Math.max(0, Math.min(mix.dur * 1000, at));
}
/** the points changed: while the decks play the preview starts again */
function sbDeckMoved(d) {
  if (d.playing) sbDeckStart();
  else { d.started = false; sbDeckSeek(); }
}
/** a new exit (side 'a') or entry ('b') */
function sbDeckPoint(side, ms) {
  const d = SB.deck;
  if (!d || !d.a.mix || !d.b.mix) return;
  if (side === 'a') d.out = ms; else d.inn = ms;
  sbDeckMoved(d);
  sbDeckKeep(d);
  sbDeckPaint();
}
/** on a waveform that has the keyboard, Left and Right move its point a bar (with Shift a 16-bar phrase);
 *  without a beat grid a second (with Shift ten). The point never goes against the arrow: past the grid's ends the
 *  nearest bar can lie behind it, so the next one the arrow's way is taken, or else the track's end */
function sbDeckWaveKey(e) {
  const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault(); e.stopPropagation();   // the arrows of the bottom player are not meant
  const d = SB.deck, side = e.currentTarget.dataset.side, dk = d && (side === 'a' ? d.a : d.b);
  if (!dk || !dk.mix || d.out == null || d.inn == null) return;
  const point = side === 'a' ? d.out : d.inn, g = dk.mix.grid, at = Math.round(point), end = dk.mix.dur * 1000;
  const ms = sbHasGrid(g) ? sbBeatMs(g.beats, sbBeatPos(g.beats, point) + dir * 4 * (e.shiftKey ? SB_PHRASE : 1))
    : point + dir * (e.shiftKey ? 10000 : 1000);
  let to = Math.round(sbDeckSnap(dk.mix, ms, -1, e.shiftKey));   // no cue pulls it: only bar or phrase
  if ((to - at) * dir <= 0) {
    const next = sbNextBar(e.shiftKey ? sbPhrases(g, dk.mix.phrase_bar) : sbBars(g), at, dir);
    to = next != null ? next : dir > 0 ? end : 0;
  }
  to = Math.max(0, Math.min(end, to));
  if ((Math.round(to) - at) * dir <= 0) return;   // at the end already: nothing is drawn or started again
  sbDeckPoint(side, to);
}
/** the stretch of a track a canvas shows, ms */
function sbDeckSpan(d, side, view) {
  const m = (side === 'a' ? d.a : d.b).mix, point = side === 'a' ? d.out : d.inn;
  if (view === 'over') return [0, m.dur * 1000];
  if (!sbHasGrid(m.grid)) return [point - SB_ZOOM_MS, point + SB_ZOOM_MS];
  const pos = sbBeatPos(m.grid.beats, point);
  return [sbBeatMs(m.grid.beats, pos - SB_ZOOM_BEATS), sbBeatMs(m.grid.beats, pos + SB_ZOOM_BEATS)];
}
function sbDeckTap(e) {
  const d = SB.deck, c = e.currentTarget, side = c.dataset.side, dk = d && (side === 'a' ? d.a : d.b);
  if (!dk || !dk.mix || d.out == null || d.inn == null) return;
  const r = c.getBoundingClientRect(), [from, to] = sbDeckSpan(d, side, c.dataset.view);
  if (!r.width) return;
  const ms = from + (e.clientX - r.left) / r.width * (to - from);
  sbDeckPoint(side, Math.round(sbDeckSnap(dk.mix, ms, (to - from) / r.width * 6, e.shiftKey)));
}

/* ---------- drafts ----------
   What differs from the saved transition (or, without one, from the default points) is kept per set and pair in
   SB.drafts until the app is closed, so closing the panel loses nothing. */
const sbDraftKey = d => JSON.stringify([d.set, d.a.path, d.b.path]);
/** the set the panel was opened from, whichever is chosen now */
function sbDeckSet(d) {
  const chosen = sbSet();
  return (SB.sets || []).find(s => s.id === d.set) || (chosen && chosen.id === d.set ? chosen : null);
}
/** what the panel is compared with */
function sbDeckBase(d) {
  const set = sbDeckSet(d), pair = set && sbPair(set, d.a.path, d.b.path);
  if (pair) return { saved: true, out: pair.out_ms, inn: pair.in_ms, note: pair.note || '' };
  return { saved: false, out: d.def ? d.def.out : null, inn: d.def ? d.def.inn : null, note: '' };
}
function sbDeckDirty(d) {
  const base = sbDeckBase(d);
  // a point not worked out yet is the base's own; one there is nothing to compare with yet is a change
  const moved = (v, was) => v != null && (was == null || Math.round(v) !== Math.round(was));
  return d.note !== base.note || moved(d.out, base.out) || moved(d.inn, base.inn);
}
/** stores what differs as the pair's draft, or drops the draft when nothing does */
function sbDeckKeep(d) {
  const drafts = SB.drafts || (SB.drafts = new Map());
  if (sbDeckDirty(d)) drafts.set(sbDraftKey(d), { out: d.out, inn: d.inn, note: d.note });
  else drafts.delete(sbDraftKey(d));
  sbDeckPaintState();
}
function sbDeckNote(value) {
  const d = SB.deck;
  if (!d) return;
  d.note = value;
  sbDeckKeep(d);
}
/** the words next to Save, and which of Save and Discard changes can be pressed */
function sbDeckState(d) {
  const saved = sbDeckBase(d).saved, dirty = sbDeckDirty(d);
  return { key: !saved ? 'stNew' : dirty ? 'stDirty' : 'stSaved', save: sbDeckReady(d) && (!saved || dirty), discard: dirty };
}
/** written where they are: redrawing would take the note field from under the keyboard */
function sbDeckPaintState() {
  const d = SB.deck, el = d && document.getElementById('sbl-dk-state');
  if (!el) return;
  const s = sbDeckState(d), save = document.getElementById('sbl-dk-save'), discard = document.getElementById('sbl-dk-discard');
  el.textContent = t('setbuilder.mix.' + s.key);
  if (save) save.disabled = !s.save;
  if (discard) discard.disabled = !s.discard;
}
/** a button that turned itself off let the focus fall: it goes to Play */
function sbDeckRefocus() {
  const a = document.activeElement, play = document.getElementById('sbl-dk-play');
  if (play && (!a || a === document.body || a.disabled)) play.focus({ preventScroll: true });
}

/* ---------- saving ---------- */
async function sbDeckSave() {
  const d = SB.deck;
  if (!sbDeckReady(d)) return;
  const r = await sbOp('trans_set', { id: d.set, a: d.a.path, b: d.b.path, out_ms: Math.round(d.out), in_ms: Math.round(d.inn), note: d.note });
  if (!r) return;
  sbDeckKeep(d);   // what was typed while Save was on its way stays a draft
  sbDeckPaint();
  sbDeckRefocus();
  toast(t('setbuilder.mix.savedNow'));
}
async function sbDeckClear() {
  const d = SB.deck;
  if (!d) return;
  await sbRemove('trans_remove', { id: d.set, a: d.a.path, b: d.b.path }, t('setbuilder.mix.cleared'));
  // nothing is saved for the pair now (a refused Clear leaves it): the panel goes back as Discard changes does
  if (!sbDeckBase(d).saved) {
    if (SB.deck === d) return sbDeckDiscard();
    if (SB.drafts) SB.drafts.delete(sbDraftKey(d));
  }
  sbDeckPaint();
  sbDeckRefocus();
}
/** back to the saved transition, or to the default points and no note */
function sbDeckDiscard() {
  const d = SB.deck;
  if (!d) return;
  const base = sbDeckBase(d), moved = d.out !== base.out || d.inn !== base.inn;
  d.out = base.out; d.inn = base.inn; d.note = base.note;
  if (moved) sbDeckMoved(d);
  if (SB.drafts) SB.drafts.delete(sbDraftKey(d));
  sbDeckPaint();
  sbDeckRefocus();
}

/** an Undo gave the pair back to a panel that had nothing saved (after Clear): what it showed for want of a saved
 *  transition, the default points (none while a waveform is not there) and an empty note, gives way to the saved
 *  one; what was changed since stays */
function sbDeckFollow(d) {
  const base = sbDeckBase(d);
  if (!base.saved) return;
  const def = d.def || { out: null, inn: null };
  const out = d.out === def.out ? base.out : d.out, inn = d.inn === def.inn ? base.inn : d.inn;
  if (!d.note) d.note = base.note;
  if (out !== d.out || inn !== d.inn) { d.out = out; d.inn = inn; sbDeckMoved(d); }
  sbDeckKeep(d);
}

/* ---------- the panel ---------- */
/** a time in a track: m:ss, whole seconds gone */
const sbAt = ms => fmtSecs(Math.floor(ms / 1000));
function sbDeckTempoHtml(d, side) {
  const m = (side === 'a' ? d.a : d.b).mix, bpm = m.grid && m.grid.bpm;
  if (side === 'a') return bpm ? esc(t('setbuilder.mix.bpm', { bpm: sbBpm(bpm) })) : '';
  const f = sbDeckReady(d) ? sbFollowAt(d, d.out) : null;
  if (!f) return '';
  if (!f.matched) return (bpm ? esc(t('setbuilder.mix.bpm', { bpm: sbBpm(bpm) })) + ' · ' : '') + esc(t('setbuilder.mix.noGrid'));
  const pct = Math.round((f.rate - 1) * 1000) / 10;
  return esc(t('setbuilder.mix.tempo', { from: sbBpm(bpm), to: sbBpm(bpm * f.rate), pct: (pct > 0 ? '+' : '') + I18N.num(pct) }));
}
/** the cues and suggestions of a track as buttons: the names are readable and the keyboard reaches them */
function sbDeckMarksHtml(d, side) {
  const m = (side === 'a' ? d.a : d.b).mix, cur = side === 'a' ? d.out : d.inn;
  const items = [...m.cues.map(c => ({ ms: c.ms, color: kcColor(c), label: (c.kind === 'hot' ? KC_HOT[c.slot] : t('setbuilder.mix.mem')) + (c.comment ? ' ' + c.comment : '') })),
    ...m.points.map(p => ({ ms: p.ms, sug: true, label: t('setbuilder.mix.' + p.kind) }))].sort((a, b) => a.ms - b.ms);
  const notes = (m.cues.length ? '' : `<span class="faint">${esc(t('setbuilder.mix.noCues'))}</span>`)
    + (m.too_long ? `<span class="faint">${esc(t('setbuilder.mix.tooLong'))}</span>` : '');
  return `<div class="sbl-marks">${items.map((x, i) => `<button class="btn btn-sm sbl-mark${x.sug ? ' sug' : ''}" data-sbk="mark:${side}:${i}" aria-pressed="${Math.abs(x.ms - cur) < 1}"${x.color ? ` style="border-left-color:${esc(x.color)}"` : ''} onclick="sbDeckPoint('${side}', ${Number(x.ms)})">${esc(x.label)} <span class="faint tnum">${sbAt(x.ms)}</span></button>`).join('')}${notes}</div>`;
}
function sbDeckSideHtml(d, side) {
  const dk = side === 'a' ? d.a : d.b, tr = sbTrack(dk.path, null), name = t(side === 'a' ? 'setbuilder.mix.deckA' : 'setbuilder.mix.deckB');
  const head = extra => `<div class="sbl-dk-head"><b>${esc(name)}</b><span class="trunc" title="${esc(tr.path)}">${esc(tr.artist ? tr.artist + ', ' + tr.title : tr.title)}</span>${extra}</div>`;
  if (dk.error) return `<div class="sbl-dk">${head('')}<p class="sbl-line">${esc(t('setbuilder.mix.failed', { msg: dk.error }))}</p></div>`;
  if (!dk.mix || d.out == null || d.inn == null) return `<div class="sbl-dk">${head('')}<p class="sbl-line faint" role="status"><span class="spin"></span> ${esc(t('setbuilder.mix.loading'))}</p></div>`;
  const point = side === 'a' ? d.out : d.inn, g = dk.mix.grid;
  const bar = sbHasGrid(g) ? ', ' + t('setbuilder.mix.bar', { n: Math.round((sbBeatPos(g.beats, point) - g.first) / 4) + 1 }) : '';
  const at = t(side === 'a' ? 'setbuilder.mix.outAt' : 'setbuilder.mix.inAt', { time: sbAt(point) }) + bar;
  const extra = `<span class="tnum">${sbDeckTempoHtml(d, side)}</span><span class="tnum">${esc(at)}</span>`;
  // the close-up is the point's slider; the whole track stays a picture
  const role = view => view !== 'zoom' ? `role="img" aria-label="${esc(t('setbuilder.mix.wave', { deck: side.toUpperCase() }))}"`
    : `role="slider" tabindex="0" data-sbk="wave:${side}" aria-label="${esc(t(side === 'a' ? 'setbuilder.mix.pointA' : 'setbuilder.mix.pointB'))}" aria-valuemin="0" aria-valuemax="${Math.floor(dk.mix.dur)}" aria-valuenow="${Math.floor(point / 1000)}" aria-valuetext="${esc(at)}" onkeydown="sbDeckWaveKey(event)"`;
  const canvas = view => `<div class="sbl-wave sbl-wave-${view}"><canvas data-side="${side}" data-view="${view}" ${role(view)} onclick="sbDeckTap(event)"></canvas></div>`;
  return `<div class="sbl-dk">${head(extra)}${canvas('over')}${canvas('zoom')}${sbDeckMarksHtml(d, side)}</div>`;
}
const sbDeckPlayLabel = d => (d.playing ? plIcon('pause') : icon('play')) + esc(t(d.playing ? 'setbuilder.mix.pause' : 'setbuilder.mix.play'));
function sbDeckPlayHtml(d) {
  return `<button class="btn btn-primary" id="sbl-dk-play" data-sbk="dk:play" onclick="sbDeckToggle()"${sbDeckReady(d) ? '' : ' disabled'}>${sbDeckPlayLabel(d)}</button>`;
}
/** Play or Pause written into the button that is there: a new one would lose the focus */
function sbDeckPaintPlay() {
  const el = document.getElementById('sbl-dk-play');
  if (!el || !SB.deck) return;
  el.innerHTML = sbDeckPlayLabel(SB.deck);
  el.disabled = !sbDeckReady(SB.deck);
}
function sbDeckInner(d) {
  const set = sbSet(), ready = sbDeckReady(d), state = sbDeckState(d);
  const guess = ready && [d.a, d.b].some(dk => dk.mix.grid && dk.mix.grid.src === 'auto');
  const vol = (i, deck) => `<label class="sbl-vol"><span>${esc(deck)}</span><input type="range" min="0" max="100" value="${Math.round(SB.vol[i] * 100)}" data-sbk="vol:${i}" aria-label="${esc(t('setbuilder.mix.volume', { deck }))}" oninput="sbDeckVol(${i}, this.value)"></label>`;
  return `<div class="sbl-head"><h3>${esc(t('setbuilder.mix.title'))}</h3><span class="spacer"></span>${sbIconBtn('x', t('setbuilder.mix.close'), 'sbDeckClose()', 'dk:close')}</div>
    <div class="sbl-transport">
      ${sbDeckPlayHtml(d)}
      <button class="btn" data-sbk="dk:restart" onclick="sbDeckStart()"${ready ? '' : ' disabled'}>${icon('skipBack')}${esc(t('setbuilder.mix.restart'))}</button>
      ${vol(0, 'A')}${vol(1, 'B')}
    </div>
    <div class="sbl-decks">${sbDeckSideHtml(d, 'a')}${sbDeckSideHtml(d, 'b')}</div>
    <p class="sbl-line faint">${esc(t('setbuilder.mix.hint'))}${guess ? ' ' + esc(t('setbuilder.mix.guess')) + '.' : ''}</p>
    <div class="sbl-save">
      <label for="sbl-note">${esc(t('setbuilder.mix.note'))}</label>
      <input class="input" id="sbl-note" data-sbk="note" type="text" maxlength="500" value="${esc(d.note)}" placeholder="${esc(t('setbuilder.mix.notePh'))}" autocomplete="off" oninput="sbDeckNote(this.value)">
      <button class="btn" id="sbl-dk-save" data-sbk="dk:save" onclick="sbDeckSave()"${state.save ? '' : ' disabled'}>${icon('pin')}${esc(t('setbuilder.mix.save'))}</button>
      <span class="sbl-state" id="sbl-dk-state" role="status">${esc(t('setbuilder.mix.' + state.key))}</span>
      <button class="btn btn-ghost" id="sbl-dk-discard" data-sbk="dk:discard" onclick="sbDeckDiscard()"${state.discard ? '' : ' disabled'}>${esc(t('setbuilder.mix.discard'))}</button>
      <button class="btn btn-ghost" data-sbk="dk:clear" onclick="sbDeckClear()"${set && sbPair(set, d.a.path, d.b.path) ? '' : ' disabled'}>${esc(t('setbuilder.mix.clear'))}</button>
    </div>`;
}
function sbDeckHtml() {
  return SB.deck ? `<section class="sbl-deck" id="sbl-deck" aria-label="${esc(t('setbuilder.mix.title'))}">${sbDeckInner(SB.deck)}</section>` : '';
}
/** the panel drawn again in its place (added under the columns when it is not there yet) */
function sbDeckPaint() {
  const root = document.getElementById('sbl-root');
  if (!SB.deck || !SB.shown || !root || root.dataset.state !== 'cols') return;
  sbKeep();
  const el = document.getElementById('sbl-deck');
  if (el) el.innerHTML = sbDeckInner(SB.deck);
  else root.insertAdjacentHTML('beforeend', sbDeckHtml());
  sbRestore();
  sbDeckDraw();
}

/* ---------- the waveforms ---------- */
function sbDeckDrawWave(c, d, side, view) {
  const dk = side === 'a' ? d.a : d.b, r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (!r.width || !dk.wave) return;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const ctx = c.getContext('2d'), W = c.width, H = c.height, zoom = view === 'zoom';
  const [from, to] = sbDeckSpan(d, side, view), X = ms => (ms - from) / (to - from) * W;
  const w = zoom && dk.fine ? dk.fine : dk.wave, per = w === dk.fine ? w.step : dk.mix.dur * 1000 / w.n;
  kpBars(ctx, w, from / per, to / per, 0, W, H, false, !zoom);
  const line = (ms, color, width) => { ctx.fillStyle = color; ctx.fillRect(Math.round(X(ms)), 0, Math.max(1, Math.round(width * dpr)), H); };
  const text = (s, x, y, color) => { ctx.fillStyle = 'rgba(13,13,16,.8)'; ctx.fillRect(x, y - 10 * dpr, ctx.measureText(s).width + 6 * dpr, 13 * dpr); ctx.fillStyle = color; ctx.fillText(s, x + 3 * dpr, y); };
  ctx.font = `${Math.round(11 * dpr)}px sans-serif`;
  if (zoom) for (const b of sbBars(dk.mix.grid)) if (b.ms >= from && b.ms <= to) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fillRect(Math.round(X(b.ms)), H - Math.round(6 * dpr), Math.max(1, Math.round(dpr)), Math.round(6 * dpr)); }
  for (const cue of dk.mix.cues) {
    if (cue.ms > to || (cue.out || cue.ms) < from) continue;
    const color = kcColor(cue);
    if (cue.out) kpLoopBox(ctx, X(cue.ms), X(cue.out) - X(cue.ms), H, color, dpr, !zoom);
    line(cue.ms, color, zoom ? 2 : 1);
    const pad = cue.kind === 'hot' ? KC_HOT[cue.slot] : 'M';
    text(zoom && cue.comment ? pad + ' ' + cue.comment : pad, Math.round(X(cue.ms)) + 2 * dpr, 11 * dpr, color);
  }
  ctx.strokeStyle = '#c8ccd4'; ctx.lineWidth = Math.max(1, dpr); ctx.setLineDash([4 * dpr, 3 * dpr]);
  for (const p of dk.mix.points) {
    if (p.ms < from || p.ms > to) continue;
    ctx.beginPath(); ctx.moveTo(X(p.ms), 0); ctx.lineTo(X(p.ms), H); ctx.stroke();
    if (zoom) text(t('setbuilder.mix.' + p.kind), Math.round(X(p.ms)) + 2 * dpr, H - 10 * dpr, '#c8ccd4');
  }
  ctx.setLineDash([]);
  const point = side === 'a' ? d.out : d.inn;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff7a1a';
  line(point, accent, 3);
  text(t(side === 'a' ? 'setbuilder.mix.out' : 'setbuilder.mix.in'), Math.round(X(point)) + 4 * dpr, (zoom ? 27 : 13) * dpr, accent);
  const a = SB.audio && SB.audio[side === 'a' ? 0 : 1];
  if (a && d.started && (side === 'a' || d.bOn)) line(a.currentTime * 1000, '#ffffff', 1.5);
}
function sbDeckDraw() {
  const d = SB.deck;
  if (!d || d.out == null || d.inn == null) return;
  for (const c of document.querySelectorAll('#sbl-deck canvas[data-side]')) sbDeckDrawWave(c, d, c.dataset.side, c.dataset.view);
}
/** called on every frame of the page: draws only when a play head or the width has moved */
function sbDeckFrame() {
  const d = SB.deck;
  if (!d || !SB.audio) return;
  const el = document.getElementById('sbl-deck');
  const key = (el ? el.clientWidth : 0) + ':' + Math.round(SB.audio[0].currentTime * 30) + ':' + Math.round(SB.audio[1].currentTime * 30);
  if (key !== d.drawn) { d.drawn = key; sbDeckDraw(); }
}
