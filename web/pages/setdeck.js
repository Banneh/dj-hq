// Set builder: the two decks above the columns. Deck A is the chosen slot's main track, deck B the next slot's or the
// candidate picked with Listen together. Both sound out of one AudioWorklet (pages/setdeck-worklet.js), which reads the
// decoded tracks from one clock, so they stay together; this file decides what it plays (one message for every start,
// seek, pause and loop), draws the waveforms and keeps the saved transition of a pair. The bottom player is never
// touched except to stop it. The numbers are in pages/setmath.js. The panel (sbDeckHtml, below) is the toolbar, the
// waveforms, and one row with each deck's line and the mixer between them; it can be hidden to a bar (SB.decksHidden,
// the preference setBuilderDecks); the state is SB.deck (the pair shown), null without one, SB.cand (the pair picked by hand),
// SB.pick (the alternative a deck plays instead of its slot's main, by set and slot) and SB.drafts (what was changed
// and not saved yet: a transition saves itself); nothing here runs when the file loads. Each deck has a nudge (d.nudge, ms): how much later it
// sounds than the shared clock says, found by ear with the jog strip beside its line and saved with the transition.
// A transition is a stretch, not one moment (sbDeckStretch, sbTransSpan of setmath.js): B comes in d.lap whole bars before
// A's exit (the overlap; a new pair starts at SB_LAP.def), each marker may carry a loop (d.loops = [A's at the exit,
// B's at the entry], {bars, n}), and the preview plays it so: B heard from its entry, A until its loop's last pass ends.

/** a track longer than this is not decoded here, s */
const SB_LONG_S = 1200;
/** the run-ups and the loops on offer, bars, with their words */
const SB_BARS = { 4: 'setbuilder.deck.bars4', 8: 'setbuilder.deck.bars8', 16: 'setbuilder.deck.bars16', 32: 'setbuilder.deck.bars32' };
const SB_LOOPS = [4, 8, 16];
/** a deck's nudge: the most it can be either way, ms; the ms a drag moves it by for every pixel, and with Shift; the ms the
 *  arrow keys move it by (with Shift the fine step); the ribs of the strip, px apart (web/pages/setbuilder.css .sbl-jog-strip) */
const SB_NUDGE = { max: 250, px: .5, fine: .1, key: 1, rib: 6 };
/** the lines of the grid on a close-up, dark in both modes as the waveform itself */
const SB_BEAT_LINE = 'rgba(255,255,255,.16)';   // as Track analysis draws a beat; bars and phrases take the bar markers' tokens (kcMarkCols)

/* ---------- the sound ---------- */
/** the context's buffer, s: a little more than the smallest, so a busy page does not break the sound up; the play
 *  heads take the output's latency off (sbDeckNow) */
const SB_LATENCY = .04;
/** Settings of the decks, kept as preferences: key lock (on: a track keeps its key at any tempo; off: as a
 *  turntable, the key follows the tempo) */
const sbKeyLock = () => !(typeof PREFS === 'object' && PREFS && PREFS.setBuilderKeyLock === false);
/** the context and the engine, made at the first Play: the engine mixes both decks, with their levels, the headroom
 *  and the limiter, into one stereo output. Called from the press itself: a context may only start on one */
function sbSound() {
  if (SB.sound) return SB.sound;
  const ac = new AudioContext({ latencyHint: SB_LATENCY });
  ac.resume();
  // the key-locked stretch (SbPvReader) first: both modules share the worklet's global scope
  SB.sound = ac.audioWorklet.addModule('pages/setdeck-pv.js').then(() => ac.audioWorklet.addModule('pages/setdeck-worklet.js')).then(() => {
    const node = new AudioWorkletNode(ac, 'sb-decks', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    node.connect(ac.destination);
    node.port.onmessage = e => sbDeckHeard(e.data);
    SB.snd = { ac, node };
    node.port.postMessage({ type: 'lock', on: sbKeyLock() });
    sbLevels();
    return SB.snd;
  });
  SB.sound.catch(() => { SB.sound = null; if (ac.close) ac.close(); });
  return SB.sound;
}
const sbSend = m => { if (SB.snd) SB.snd.node.port.postMessage(m); };
/** each deck's level: its volume times the crossfader (the engine glides to it) */
function sbLevels() {
  const x = sbXfade(SB.xfade);
  sbSend({ type: 'levels', gains: [SB.vol[0] * x[0], SB.vol[1] * x[1]] });
}
/** key lock on or off; what plays goes on with it at once */
function sbDeckKeyLock(on) {
  setPref('setBuilderKeyLock', !!on);
  sbSend({ type: 'lock', on: !!on });
}
/** the Key lock button: on or off, and the button says so (written where it is, so that it keeps the focus) */
function sbDeckKeyLockToggle() {
  const on = !sbKeyLock();
  sbDeckKeyLock(on);
  document.querySelectorAll('#sbl-deck [data-sbk="dk:keylock"]').forEach(b => b.setAttribute('aria-pressed', String(on)));
}
/** the track decoded and handed to the engine, unless that was done already; `keep`: the pair's tracks, which the
 *  engine holds on to */
async function sbLoadSound(snd, d, dk, token, keep) {
  if (SB.held.has(dk.path)) return;
  const r = await fetch('/api/file?path=' + encodeURIComponent(dk.path));
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = await snd.ac.decodeAudioData(await r.arrayBuffer());
  if (SB.deck !== d || d.token !== token) return;   // another pair meanwhile, or Pause
  const ch = [0, Math.min(1, buf.numberOfChannels - 1)].map(c => buf.getChannelData(c).slice());
  snd.node.port.postMessage({ type: 'track', path: dk.path, ch, keep }, ch.map(x => x.buffer));
  SB.held.add(dk.path);
}
/** the tracks the engine has now */
function sbAskHeld(snd, paths) {
  return new Promise(resolve => {
    const ask = ++SB.askId;
    SB.asks.set(ask, resolve);
    snd.node.port.postMessage({ type: 'ask', ask, paths });
  });
}
/** both tracks of the pair in the engine. It lets old tracks go, so before a start it is asked what it has, and what
 *  it has not got is decoded and sent again */
async function sbLoadPair(snd, d, token) {
  const decks = [d.a, d.b], keep = decks.map(dk => dk.path);
  const load = () => Promise.all(decks.map(dk => sbLoadSound(snd, d, dk, token, keep)));
  await load();
  if (SB.deck !== d || d.token !== token) return;
  const held = await sbAskHeld(snd, keep);
  for (const path of keep) if (!held.includes(path)) SB.held.delete(path);
  await load();
}
/** one thing plays at a time */
function sbDeckYield() {
  if (typeof stopPlayer === 'function') stopPlayer();
  if (typeof scYield === 'function') scYield();
  if (typeof bcpClose === 'function') bcpClose();
}
/** what the engine says: the tracks it has, where the decks are, that both are over */
function sbDeckHeard(m) {
  if (m.type === 'held') {   // only an answer to sbAskHeld is waited for
    const resolve = SB.asks.get(m.ask);
    if (resolve) { SB.asks.delete(m.ask); resolve(m.paths); }
    return;
  }
  const d = SB.deck;
  if (!d || !d.b || m.id !== d.planId) return;
  if (m.type === 'ended') return sbDeckStop();
  d.pos = m;
  // where a pause really left the decks, told once by the engine
  if (d.settling && !m.playing && m.src[0] != null) {
    d.settling = false;
    d.a.head = m.src[0]; d.b.head = m.src[1];
    d.resume = sbResumeKey(d);
  }
  // SoundCloud was started from the player bar: its player is not on this page's document
  if (d.playing && typeof SC !== 'undefined' && SC.now && SC.now.playing && Date.now() - d.since > 2500) sbDeckPause();
}
/** where both decks are, ms: while they play by the engine's last word and the context's clock (`heard`: what is in
 *  the ears now), else their play heads */
function sbDeckNow(d, heard) {
  const m = d.pos;
  if (!d.playing || !m || m.id !== d.planId || m.src[0] == null) return [d.a.head, d.b ? d.b.head : null];
  const ac = SB.snd.ac, t = heard ? sbHeardTime(ac) : ac.currentTime;
  return m.src.map((ms, k) => ms + (t - m.time) * 1000 * m.rate[k]);
}
/** the context's time, s, of what is in the ears now: currentTime less the output latency, as before, but moving
 *  with every frame. currentTime moves once per audio buffer (10 to 40 ms), so a view drawn from it alone stands
 *  still for a few frames and then jumps a whole buffer. The output timestamp carried on by the page's clock moves
 *  smoothly but runs some tens of ms off currentTime's place, so it is held to it: `off` is the largest
 *  (currentTime - latency) - timestamp time seen, that is the one right after currentTime moved, let down by 1 ms a
 *  second so that it follows a slow change; a jump of more than 50 ms (another device) starts it again. The answer
 *  never goes back by less than 50 ms. Without a running timestamp: currentTime less the output latency */
function sbHeardTime(ac) {
  const old = ac.currentTime - (ac.outputLatency || 0);
  const ts = typeof ac.getOutputTimestamp === 'function' ? ac.getOutputTimestamp() : null;
  if (!ts || !(ts.performanceTime > 0) || ac.state !== 'running') return old;
  const now = performance.now(), raw = ts.contextTime + (now - ts.performanceTime) / 1000;
  const h = SB.heard && SB.heard.ac === ac ? SB.heard : (SB.heard = { ac, off: old - raw, at: now, t: -Infinity });
  const off = Math.max(old - raw, h.off - (now - h.at) / 1e6);
  h.off = Math.abs(off - h.off) > .05 ? old - raw : off;
  h.at = now;
  let t = raw + h.off;
  if (t < h.t && h.t - t < .05) t = h.t;
  return (h.t = t);
}

/* ---------- the pair ---------- */
/** the track of a slot the decks may play instead of its main: the alternative picked for it in the deck panel, or
 *  null. A pick is dropped when that path is no longer one of the slot's alternatives (it became the main, or left) */
function sbPickOf(set, slot) {
  const picks = SB.pick[set.id], p = picks && picks[slot.id];
  if (!p) return null;
  if (!slot.main || !slot.alts.includes(p)) { delete picks[slot.id]; return null; }
  return sbFile(p) ? p : null;
}
/** picks track `p` of a slot for the decks (its main, or one of its alternatives; the main is no pick at all) */
function sbPickSet(set, slot, p) {
  const picks = SB.pick[set.id] || (SB.pick[set.id] = {});
  if (p === slot.main || !slot.alts.includes(p)) delete picks[slot.id]; else picks[slot.id] = p;
}
/** the track the decks play for a slot: the pick, else its main; null for a slot without one */
const sbSlotTrack = (set, slot) => slot && slot.main ? sbPickOf(set, slot) || slot.main : null;
/** the pair the panel shows: the one picked by hand, else the chosen slot's track and the next slot's (each its main,
 *  or the alternative picked for it) */
function sbPairNow() {
  const set = sbSet();
  if (!set) return null;
  const i = set.slots.findIndex(s => s.id === SB.slot), slot = set.slots[i], main = slot && slot.main || null;
  const c = SB.cand;
  if (c && (c.set !== set.id || c.main !== main || !sbFile(c.a) || !sbFile(c.b))) SB.cand = null;
  if (SB.cand) return { a: SB.cand.a, b: SB.cand.b };
  const a = sbSlotTrack(set, slot);
  if (!a || !sbFile(a)) return null;
  const next = sbSlotTrack(set, set.slots[i + 1]);
  return { a, b: next && next !== a && sbFile(next) ? next : null };
}
/** the pair a Listen together next to track `p` of a slot (one of its alternatives, or a hint for it) plays: the
 *  transition INTO it, the track the decks play for the nearest slot before with a main (its pick, else its main; its
 *  slot is `slot`) as deck A and p as deck B (its slot is `bslot`); with none before, p as deck A and the one of the
 *  nearest slot after it; null when there is none */
function sbPairInto(set, slot, p) {
  const i = set.slots.indexOf(slot), j = sbNeighbourAt(set, i, -1), k = sbNeighbourAt(set, i, 1);
  const before = j >= 0 ? sbSlotTrack(set, set.slots[j]) : null, after = k >= 0 ? sbSlotTrack(set, set.slots[k]) : null;
  const ok = (a, b) => sbFile(a) && sbFile(b);
  if (before && before !== p && ok(before, p)) return { a: before, b: p, slot: set.slots[j].id, bslot: slot.id };
  if (after && after !== p && ok(p, after)) return { a: p, b: after, slot: slot.id, bslot: set.slots[k].id };
  return null;
}
/** Listen together next to an alternative or a hint: an alternative is picked for its slot, so the deck shows it, and
 *  the transition into it plays. The chosen slot stays (its hints stay listed), and a hint heard is the one the keys
 *  go on from (sbHintStep) */
function sbListenInto(slotId, p) {
  const set = sbSet(), slot = set && set.slots.find(s => s.id === slotId), pair = slot && sbPairInto(set, slot, p);
  if (!pair) return;
  if (slot.alts.includes(p)) sbPickSet(set, slot, p);
  else if (slot.main !== p) SB.hintSel = p;
  return sbListen(pair.a, pair.b, pair.slot, pair.bslot);
}
/** the slot a deck's track belongs to for the picker: the slots of the pair picked by hand, else the chosen slot for
 *  deck A and the next one for deck B; failing that the first slot whose main it is, else one that has it as an alternative */
function sbDeckSlot(set, side, p) {
  const c = SB.cand, own = c && (side === 'a' ? c.at : c.bt);
  const i = set.slots.findIndex(s => s.id === SB.slot), mine = own ? set.slots.find(s => s.id === own) : set.slots[side === 'a' ? i : i + 1];
  const has = s => !!s && (s.main === p || s.alts.includes(p));
  return has(mine) ? mine : set.slots.find(s => s.main === p && s.alts.length) || set.slots.find(s => s.alts.includes(p)) || null;
}
/** what the two pickers offer, to tell whether a panel that stays on the same pair has to be drawn again (a main
 *  changed, an alternative came or went) */
function sbDeckPickSig(d) {
  const set = sbSet();
  return JSON.stringify(['a', 'b'].map(side => { const dk = d[side], slot = dk && set && sbDeckSlot(set, side, dk.path); return slot ? [slot.main, slot.alts] : null; }));
}
/** a deck's picker: another track of its slot goes onto the deck, for now and not saved in the set */
function sbDeckTrack(side, p) {
  const set = sbSet(), d = SB.deck, dk = d && d[side], slot = dk && set && sbDeckSlot(set, side, dk.path);
  if (!slot || p === dk.path || !(p === slot.main || slot.alts.includes(p)) || !sbFile(p)) return;
  sbDeckShow(true);
  sbPickSet(set, slot, p);
  const c = SB.cand, other = d[side === 'a' ? 'b' : 'a'];
  if (c) { if (other && other.path === p) SB.cand = null; else c[side] = p; }
  sbDeckSelect();
  sbPaint(['set']);   // the rows between slots follow the picks
}
/** the picked alternative becomes the slot's main (the same edit as in the slot's list); the pick goes */
async function sbDeckMakeMain(side) {
  const set = sbSet(), d = SB.deck, dk = d && d[side], slot = dk && set && sbDeckSlot(set, side, dk.path);
  if (!slot || dk.path === slot.main || !slot.alts.includes(dk.path)) return;
  const id = set.id, slotId = slot.id, p = dk.path;
  const r = await sbMakeMain(slotId, p);
  if (!r) return;
  if (SB.pick[id]) delete SB.pick[id][slotId];
  sbDeckPaint();
  const el = document.querySelector(`#sbl-deck [data-sbk="dk:pick:${side}"]`);
  if (el) el.focus({ preventScroll: true });
}
/** picks a pair by hand: `slot` is deck A's slot, `bslot` deck B's. The chosen slot stays when it is one of the two (a
 *  preview never moves the selection); else deck A's slot is chosen. Answers once its waveforms are there */
function sbDeckPick(a, b, slot, bslot) {
  const set = sbSet();
  if (slot && SB.slot !== slot && SB.slot !== bslot) SB.slot = slot;
  const s = set.slots.find(x => x.id === SB.slot);
  SB.cand = { set: set.id, main: s && s.main || null, a, b, at: slot || null, bt: bslot || null };
  const ready = sbDeckSelect();
  sbPaint(['set', 'hints']);
  return ready;
}
/** the panel follows the set and the chosen slot: another pair is loaded and playback stops, the same one stays */
function sbDeckSelect() {
  const want = sbPairNow(), set = sbSet(), d = SB.deck;
  if (d && want && d.set === set.id && d.a.path === want.a && (d.b ? d.b.path : null) === want.b) {
    const bpm = sbDeckSetBpm(d), points = [d.out, d.inn, d.note, ...d.nudge, d.lap, JSON.stringify(d.loops)], round = sbGridRound();
    // a transition saved for the pair from elsewhere takes the place of the default points nobody has touched
    if (d.b && !(SB.drafts && SB.drafts.has(sbDraftKey(d))) && sbDeckBase(d).saved) sbDeckFollow(d);
    if (bpm !== d.bpm) {   // the set tempo changed: what plays goes on at the new one
      d.bpm = bpm;
      if (d.playing && !d.loading) { const at = sbDeckNow(d); sbSendPlan(d, at[0], sbBesideA(d, at[0], at[1]), d.gated, { keep: [true, true] }); }
      sbDeckPaint();
    } else if (d.round !== round || points.some((v, i) => v !== [d.out, d.inn, d.note, ...d.nudge, d.lap, JSON.stringify(d.loops)][i]) || sbDeckPickSig(d) !== d.pickSig) sbDeckPaint();
    d.round = round;   // the setting only changes the BPM shown, never what plays: nothing is loaded again
    return d.ready;
  }
  sbDeckClose();
  if (!want) { sbDeckPaint(); return Promise.resolve(); }
  return sbDeckLoad(set, want.a, want.b);
}
function sbWaveData(r) {
  const b = atob(r.bands), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return { n: r.n, d: u, step: r.step || 0 };
}
/** one deck's track: the grid and cues, the waveform and its close-zoom version (without one: the coarse) */
async function sbDeckRead(d, dk) {
  const key = sbGridKey(dk.path);
  try {
    const [mix, peaks, fine] = await Promise.all([api('/api/sets/mix', { path: dk.path }), api('/api/peaks', { path: dk.path }),
      api('/api/peaks/fine', { path: dk.path }).catch(() => null)]);
    if (SB.deck !== d) return;
    dk.mix = mix; dk.wave = sbWaveData(peaks); dk.fine = fine ? sbWaveData(fine) : null;
    if (sbFile(dk.path) && !sbFile(dk.path).bpm) SB.grids.set(key, sbGridFound(mix.grid));
  } catch (e) { dk.error = errText(e); }
}
/** a to b (b may be missing) as the panel's pair: the saved points of the pair, or the defaults */
function sbDeckLoad(set, a, b) {
  const saved = b && sbPair(set, a, b), draft = b && SB.drafts.get(JSON.stringify([set.id, a, b]));
  const from = draft || (saved ? sbTransValues(saved) : sbTransDefaults(null));
  const d = SB.deck = { set: set.id, a: { path: a }, b: b ? { path: b } : null, out: from.out, inn: from.inn, note: from.note, nudge: [...from.nudge],
    lap: from.lap, loops: [...from.loops], touched: !!(draft && draft.touched), legs: null, jog: { a: 0, b: 0 }, def: null,
    playing: false, loading: false, started: false, resume: '', settling: false, gated: false, pos: null, planId: 0, token: 0,
    loop: 0, span: null, free: false, drag: null, dragged: false, since: 0, drawn: '', bpm: null, round: sbGridRound(), ready: null };
  if (b) {
    document.addEventListener('play', sbDeckOther, true);
    document.addEventListener('keydown', sbDeckKey, true);   // before the bottom player's Space
    document.addEventListener('lostpointercapture', sbDeckGrabLost, true);   // also when the canvas is gone: the event then comes to the document
  }
  sbDeckPaint();
  d.ready = (async () => {
    const decks = [d.a, d.b].filter(Boolean);
    await Promise.all(decks.map(dk => sbDeckRead(d, dk)));
    if (SB.deck !== d) return;   // closed, or another pair is open
    for (const dk of decks) if (dk.mix) dk.head = dk.center = sbGrooveAt(dk.mix);
    if (d.b && d.a.mix && d.b.mix) {
      const at = (m, fn) => fn(m.cues, m.grid, m.points, m.dur * 1000);
      d.def = { out: at(d.a.mix, sbDefaultOut), inn: at(d.b.mix, sbDefaultIn) };
      if (d.out == null) d.out = d.def.out;
      if (d.inn == null) d.inn = d.def.inn;
    }
    d.bpm = sbDeckSetBpm(d);
    sbDeckLook(d);
    sbDeckPaint();
    // a change that waited for its points goes now that they are there
    const waiting = d.b && SB.drafts.get(sbDraftKey(d));
    if (waiting && !waiting.remove && (waiting.out == null || waiting.inn == null)) sbDeckKeep(d);
  })();
  return d.ready;
}
/** stops the pair and lets it go; the panel stays (sbDeckPaint) */
function sbDeckClose() {
  const d = SB.deck;
  if (!d) return;
  if (sbDeckGrabDrop(d)) sbDeckKeep(d);   // a marker still held: the point is saved, the pair is going anyway
  sbTransFlush();
  d.token++;
  if (d.started) sbSend({ type: 'pause' });
  SB.deck = null;
  document.removeEventListener('play', sbDeckOther, true);
  document.removeEventListener('keydown', sbDeckKey, true);
  document.removeEventListener('lostpointercapture', sbDeckGrabLost, true);
}
/** the page is left: the engine lets the tracks go and the context rests */
function sbDeckOff() {
  sbDeckClose();
  sbSend({ type: 'drop' });
  if (SB.held) SB.held.clear();
  if (SB.snd) SB.snd.ac.suspend();
}
/** the panel is brought into view */
function sbDeckReveal() {
  const el = document.getElementById('sbl-deck');
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
}
/** whether the panel is drawn closed: in a set with a main track as the user left it (SB.decksHidden), in one without
 *  until Show decks (SB.decksEmpty) */
function sbDecksMin() {
  const set = sbSet();
  return sbMains(set) ? SB.decksHidden : !set || SB.decksEmpty !== set.id;
}
/** the panel shown (`on`) or closed; with a main track in the set the choice is kept as the preference setBuilderDecks,
 *  without one it holds for that set alone. Nothing stops playing: the hidden panel's bar has Play too. Listen together,
 *  Preview transition and a pick on a deck show it */
function sbDeckShow(on) {
  on = on !== false;
  const set = sbSet();
  if (!set || sbDecksMin() === !on) return;
  if (sbMains(set)) {
    SB.decksHidden = !on;
    setPref('setBuilderDecks', on ? 'shown' : 'hidden');
  } else SB.decksEmpty = on ? set.id : '';
  sbDeckPaint();
}
/** "Preview transition": the pair on the Transition tab */
async function sbDeckOpen(a, b, slot, bslot) {
  if (!sbSet()) return;
  sbDeckShow(true);
  SB.dtab = 'trans';
  const ready = sbDeckPick(a, b, slot, bslot), d = SB.deck;
  if (d && !d.playing) sbDeckLook(d);
  sbDeckPaint();
  sbDeckReveal();
  await ready;
  if (d && SB.deck === d) sbDeckReveal();   // the panel has its full height only now
}
/** "Listen together": the pair is picked and plays at once; pressed again while it plays, it pauses */
async function sbListen(a, b, slot, bslot) {
  const was = SB.deck, same = !!was && was.a.path === a && !!was.b && was.b.path === b;
  if (same && was.playing && SB.dtab === 'together') return sbDeckPause();
  sbSound();
  sbDeckShow(true);
  if (same && was.playing) sbDeckPause();
  if (!same) { SB.xfade = .5; sbLevels(); }
  SB.dtab = 'together';
  const ready = sbDeckPick(a, b, slot, bslot), d = SB.deck;
  sbDeckPaint();
  sbDeckReveal();
  await ready;
  if (!d || SB.deck !== d || d.playing) return;
  sbDeckReveal();
  return sbDeckToggle();
}

/* ---------- the tempo ---------- */
/** Settings, "round the tempo": the BPM of a found grid is its whole BPM where one is near. That is the BPM shown and
 *  the one the Auto set tempo counts (`sbMainBpm`, so the header is what it was); what plays, snaps and is drawn
 *  (the beats, `sbTempoOf`) is the grid as found, since half a BPM off moves a beat ~94 ms in 16 bars and two decks
 *  would drift apart */
const sbGridRound = () => DATA?.settings?.grid_round !== false;
/** the BPM of a grid to show: a found grid's whole BPM under the setting, else its own */
const sbGridShown = g => sbGridRound() && g.round > 0 ? g.round : g.bpm;
/** what a found grid is remembered by: the file and its length, so a replaced one is asked about again. The grid
 *  does not depend on the rounding setting (it is read under it), so turning it off or on asks nothing again */
const sbGridKey = path => path + '\n' + sbFile(path)?.dur;
/** what is kept of a found grid: its BPM as found and the whole BPM near it; null without a grid */
const sbGridFound = g => g && g.bpm ? { bpm: g.bpm, round: g.round || 0 } : null;
/** a main track's BPM: the grid set by hand or rekordbox's, else that of the grid DJ HQ found in it, at its whole BPM
 *  under the setting (sbGridShown) */
const sbMainBpm = path => {
  const g = sbFile(path)?.bpm ? null : SB.grids.get(sbGridKey(path));
  return sbFile(path)?.bpm || (g ? sbGridShown(g) : null) || null;
};
/** the chosen set's tempo, or null */
function sbSetBpm() {
  const set = sbSet();
  return set ? sbSetTempo(set, sbMainBpm) : null;
}
/** the main tracks of a set whose grid is still to be asked for (a file only in the cloud is not downloaded) */
function sbGridTodo(set) {
  const mains = new Set(set.slots.map(s => s.main).filter(Boolean));
  return [...mains].filter(p => { const f = sbFile(p); return !!f && !f.bpm && !f.cloud_only && !SB.grids.has(sbGridKey(p)); });
}
/** one request per file, whoever waits for it */
function sbGridAsk(path) {
  const key = sbGridKey(path);
  let ask = SB.gridAsks.get(key);
  if (!ask) SB.gridAsks.set(key, ask = api('/api/sets/mix', { path }).then(m => sbGridFound(m.grid), () => null)
    .then(found => { SB.gridAsks.delete(key); SB.grids.set(key, found); }));
  return ask;
}
/** the grids an Auto set tempo needs, one file at a time */
async function sbGrids(set) {
  if (!set || set.bpm > 0) return;
  for (const path of sbGridTodo(set)) {
    if (!SB.shown) return;
    await sbGridAsk(path);
  }
}
/** the set the panel was opened from, whichever is chosen now */
function sbDeckSet(d) {
  const chosen = sbSet();
  return (SB.sets || []).find(s => s.id === d.set) || (chosen && chosen.id === d.set ? chosen : null);
}
/** the tempo both decks play at: the set's; only when no main track has a BPM, that of deck A's grid */
function sbDeckSetBpm(d) {
  const set = sbDeckSet(d);
  return (set && sbSetTempo(set, sbMainBpm)) || d.a.mix?.grid?.bpm || d.b?.mix?.grid?.bpm || null;
}
/** how a deck's track plays (sbDeckTempo); null without a beat grid: it then plays as it is */
function sbTempoOf(d, dk) {
  const g = dk.mix && dk.mix.grid;
  return sbHasGrid(g) ? sbDeckTempo(g.bpm, sbDeckSetBpm(d)) : null;
}

/* ---------- playing ---------- */
const sbLong = dk => !!dk && !!dk.mix && dk.mix.dur > SB_LONG_S;
const sbDeckPlayable = d => !!d && !!d.b && !!d.a.mix && !!d.b.mix && !d.a.error && !d.b.error && !sbLong(d.a) && !sbLong(d.b);
/** a deck's place in its track now (`ms`, where it is heard) as the place it would be at without its nudge, and back: a
 *  deck nudged `n` ms later is where its plan said `n` ms ago */
function sbDeckNom(d, k, ms) {
  const dk = k ? d.b : d.a, n = d.nudge[k];
  return n ? sbSrcAt(dk.mix.grid, sbTempoOf(d, dk), ms, n) : ms;
}
function sbDeckHeardAt(d, k, ms) {
  const dk = k ? d.b : d.a, n = d.nudge[k];
  return n ? sbSrcAt(dk.mix.grid, sbTempoOf(d, dk), ms, -n) : ms;
}
/** where B goes when A is at `msA` (both as heard): on Together into A's place of the bar, the nudges kept, on Transition
 *  where it was put */
const sbBesideA = (d, msA, msB) => SB.dtab === 'trans' ? msB
  : sbDeckHeardAt(d, 1, sbAlign(d.b.mix.grid, sbTempoOf(d, d.b), sbDeckNom(d, 1, msB), d.a.mix.grid, sbTempoOf(d, d.a), sbDeckNom(d, 0, msA)));
/** a deck as the stretch counts it: its grid and the tempo it plays at */
const sbDeckClk = (d, dk) => ({ grid: dk.mix.grid, tempo: sbTempoOf(d, dk) });
/** the transition on the decks as a stretch of the clock (sbTransSpan): the overlap and the loops of the panel */
function sbDeckStretch(d) {
  return sbTransSpan({ out_ms: d.out, in_ms: d.inn, lap: d.lap, loop_a: d.loops[0], loop_b: d.loops[1] }, sbDeckClk(d, d.a), sbDeckClk(d, d.b), sbDeckSetBpm(d));
}
/** where both decks start, as they are heard at the first frame (a nudged deck starts earlier in its track): with `run` a run-up
 *  of SB.lead bars before B comes in (A no earlier than its start), also the ms of the clock each deck then is from its
 *  marker (A's exit, B's entry), else the play heads (sbBesideA) */
function sbStartAt(d, run) {
  if (!run) return [d.a.head, sbBesideA(d, d.a.head, d.b.head)];
  const s = sbDeckStretch(d), A = sbDeckClk(d, d.a), B = sbDeckClk(d, d.b);
  // B runs as long before its entry as A does before B comes in; before its beginning a deck is silent
  const T = Math.max(-SB.lead * s.bar, sbClockBetween(A.grid, A.tempo, s.enter, 0));
  const v = [T - s.lap, T];
  return [sbDeckHeardAt(d, 0, Math.max(0, sbTransPos(s, 0, A, v[0]))), sbDeckHeardAt(d, 1, sbTransPos(s, 1, B, v[1])), v];
}
/** a deck as the engine reads it, from `ms` (where it is heard first, its nudge in it): by its beats at the set tempo,
 *  without a grid as it is */
function sbPlanDeck(d, dk, ms) {
  const sr = SB.snd.ac.sampleRate, tempo = sbTempoOf(d, dk), deck = { path: dk.path, src0: ms * sr / 1000, nudge: d.nudge[dk === d.a ? 0 : 1] };
  return tempo ? { ...deck, beats: Float64Array.from(dk.mix.grid.beats, v => v * sr / 1000), tbpf: tempo.to / 60 / sr }
    : { ...deck, beats: null, rate: 1 };
}
/** the loop that is on: the one there is while deck A has not passed it, else one at the bar of `msA` */
function sbLoopAt(d, msA) {
  const g = d.a.mix.grid, tempo = sbTempoOf(d, d.a), bpm = sbDeckSetBpm(d), s = d.span;
  if (s && s.bars === d.loop && s.bpm === bpm && msA < sbSrcAt(g, tempo, s.from, s.len)) return s;
  return d.span = { ...sbLoopSpan(g, tempo, msA, d.loop, bpm), bars: d.loop, bpm };
}
/** ms of the clock the plan playing now has gone, as the engine last told it (and the time since, while it plays) */
function sbDeckGone(d) {
  const m = d.pos;
  if (!m || m.id !== d.planId || !SB.snd) return 0;
  return m.clock / SB.snd.ac.sampleRate * 1000 + (d.playing ? (SB.snd.ac.currentTime - m.time) * 1000 : 0);
}
/** what each deck of a transition plan does from `msA` and `msB`: its loop and A's end, from the ms of the clock it is from
 *  its marker (`v`, A's exit or B's entry; before it negative). `how`: {v} given (a run-up), {keep: [a, b]} a deck that
 *  goes on where it plays carries on from the plan before (its loop's passes so far; at a new tempo the same beats),
 *  else a deck counts from its place, and one past its loop's stretch has the passes behind it. {v, bar, loops, close, s} */
function sbDeckLegs(d, msA, msB, how) {
  const s = sbDeckStretch(d), decks = [sbDeckClk(d, d.a), sbDeckClk(d, d.b)], ms = [msA, msB], sr = SB.snd.ac.sampleRate;
  const was = d.legs && d.pos && d.pos.id === d.planId ? d.legs : null, gone = was ? sbDeckGone(d) : 0;
  const v = [0, 1].map(k => {
    if (how && how.v) return how.v[k];
    if (how && how.keep && how.keep[k] && was) return (was.v[k] + gone) * s.bar / was.bar;
    const l = k ? s.b : s.a, x = sbClockBetween(decks[k].grid, decks[k].tempo, k ? s.inn : s.out, sbDeckNom(d, k, ms[k]));
    return l && x >= l.len ? x + (l.n - 1) * l.len : x;
  });
  const f = x => x * sr / 1000, loops = [];
  [s.a, s.b].forEach((l, k) => { const left = sbLoopLeft(l, v[k]).left; if (left) loops.push({ deck: k, at: f(left.at), len: f(l.len), n: left.n }); });
  return { v, bar: s.bar, loops, close: s.closes ? { deck: 0, at: f((s.a ? s.a.n * s.a.len : 0) - v[0]) } : null, s };
}
/** the engine plays both decks from here, at one frame; on Transition (`gated`) B is heard from where it comes in, each
 *  marker's loop plays its passes and A stops at the end of the stretch (sbDeckLegs, `how`) */
function sbSendPlan(d, msA, msB, gated, how) {
  const sr = SB.snd.ac.sampleRate, legs = gated && d.out != null && d.inn != null ? sbDeckLegs(d, msA, msB, how) : null;
  d.a.head = msA; d.b.head = msB;
  d.planId = ++SB.planId;
  d.pos = null; d.started = true; d.playing = true; d.gated = gated; d.settling = false;
  d.legs = legs ? { v: legs.v, bar: legs.bar } : null;
  const span = d.loop ? sbLoopAt(d, msA) : null;
  sbSend({ type: 'plan', id: d.planId, play: true, decks: [sbPlanDeck(d, d.a, msA), sbPlanDeck(d, d.b, msB)],
    gate: gated ? { deck: 1, from: (legs ? legs.s.enter : d.out) * sr / 1000 } : null,
    loop: span ? { from: span.from * sr / 1000, len: span.len * sr / 1000 } : null,
    loops: legs ? legs.loops : [], close: legs ? legs.close : null });
}
/** plays from a new place. `kind`: 'tab' what Play means on the tab shown, 'run' the run-up before the transition,
 *  'heads' from the play heads (on Transition B is heard from the exit on), 'free' from the play heads, both heard */
async function sbDeckStart(kind = 'tab') {
  const d = SB.deck;
  if (!sbDeckPlayable(d)) return;
  const trans = SB.dtab === 'trans', run = kind === 'run' || (kind === 'tab' && trans && SB.from === 'lead'), token = ++d.token;
  if (d.playing && !d.loading) [d.a.head, d.b.head] = sbDeckNow(d);   // while they play, the play heads are where they are
  const sound = sbSound();
  sbDeckYield();
  d.playing = true; d.loading = true; d.since = Date.now();
  sbDeckPaintPlay();
  try {
    const snd = await sound;
    snd.ac.resume();
    await sbLoadPair(snd, d, token);
    if (SB.deck === d && d.token === token) await sbGrids(sbDeckSet(d));   // the set tempo is final before the start
  } catch (e) {
    if (SB.deck !== d || d.token !== token) return;
    d.playing = false; d.loading = false;
    toast(t('setbuilder.mix.failed', { msg: errText(e) }), true);
    return sbDeckPaintPlay();
  }
  if (SB.deck !== d || d.token !== token) return;
  d.loading = false; sbDeckRecentre(d);
  const [a, b, v] = sbStartAt(d, run);
  sbSendPlan(d, a, b, trans && kind !== 'free', v ? { v } : null);
  sbDeckPaintPlay();
}
/** what has to stay the same for Play after Pause to go on where it was */
function sbResumeKey(d) {
  return JSON.stringify([SB.dtab, Math.round(d.a.head), Math.round(d.b.head), d.out, d.inn, d.lap, d.loops, d.loop, sbDeckSetBpm(d), SB.held.has(d.a.path) && SB.held.has(d.b.path), ...d.nudge]);
}
function sbDeckPause() {
  const d = SB.deck;
  if (!d || !d.playing) return;
  if (d.loading) {   // nothing new was sent yet: what an earlier start still plays stops too
    if (d.started) sbSend({ type: 'pause' });
    d.loading = false; d.started = false;
  } else {
    [d.a.head, d.b.head] = sbDeckNow(d);
    if (!d.free) for (const dk of [d.a, d.b]) dk.center = sbDeckFollowed(d, dk, dk.head);
    sbSend({ type: 'pause' });
    d.settling = true;
    d.resume = sbResumeKey(d);
  }
  d.token++; d.playing = false;
  sbDeckPaintPlay();
}
/** both are over: the next Play starts afresh */
function sbDeckStop() {
  const d = SB.deck;
  if (!d) return;
  d.token++; d.playing = false; d.loading = false; d.started = false; d.pos = null;
  for (const dk of [d.a, d.b]) if (dk && dk.mix) dk.head = dk.center = sbGrooveAt(dk.mix);
  sbDeckPaint();
}
function sbDeckToggle() {
  const d = SB.deck;
  if (!d) return;
  if (d.playing) return sbDeckPause();
  if (!d.started) return sbDeckStart('tab');
  if (d.resume !== sbResumeKey(d)) return sbDeckStart('heads');
  sbDeckYield();
  SB.snd.ac.resume();
  sbSend({ type: 'play' });
  sbDeckRecentre(d);
  d.playing = true; d.settling = false; d.since = Date.now();
  sbDeckPaintPlay();
}
/** any other sound that starts in the page stops the decks */
function sbDeckOther() { sbDeckPause(); }
/** whether the focused element uses Space itself: a button, a link, a field or a checkbox */
const sbTakesKey = el => !!el && (/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(el.tagName) && !(el.tagName === 'INPUT' && el.type === 'range')   // Space does nothing on a slider
  || !!el.isContentEditable || (!!el.getAttribute && el.getAttribute('role') === 'button'));
/** Space plays and pauses the decks while the focus is in the panel, or elsewhere while the bottom player has nothing;
 *  never when the focused element uses it itself */
function sbDeckKey(e) {
  if (e.key === 'Escape' && SB.deck && sbDeckGrabCancel(SB.deck)) { e.preventDefault(); e.stopPropagation(); return; }
  if (!SB.deck || !SB.deck.b || e.defaultPrevented || e.isComposing || kbFind(e, 'player.') !== 'player.toggle') return;
  const el = document.activeElement, inPanel = !!(el && el.closest && el.closest('#sbl-deck'));
  if (!inPanel && (PLAYER.path || (typeof scBarModel === 'function' && scBarModel()))) return;
  if (sbTakesKey(el) || document.querySelector('.overlay, .menu')) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat) sbDeckToggle();
}
/** whether a key pressed in the panel is the panel's own, so that SoundCloud's keys leave it (pages/discover.js):
 *  Space anywhere in it, on a close-up Left, Right, + and - (sbDeckWaveKey), on a jog strip Left, Right and Home
 *  (sbDeckJogKey). Every other key goes on as anywhere */
function sbDeckOwnsKey(e) {
  const el = document.activeElement;
  if (!el || !el.closest || !el.closest('#sbl-deck')) return false;
  if ((el.tagName === 'INPUT' && el.type !== 'range') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return false;   // a field keeps its keys: the tempo and the note
  if (kbFind(e, 'player.') === 'player.toggle') return true;
  if (el.closest('[data-sbk^="dk:jog:"]')) return !e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key);   // the jog strip's own keys (sbDeckJogKey)
  return !!el.closest('[data-sbk^="wave:"]') && !e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight', '+', '=', '-'].includes(e.key);
}

/* ---------- the controls ---------- */
function sbDeckTab(tab) {
  if (SB.dtab === tab) return;
  SB.dtab = tab;
  const d = SB.deck;
  if (d && tab !== 'trans') {   // Together has no loop, and both are heard at once
    const change = d.playing && !d.loading && (d.loop || d.gated);
    d.loop = 0; d.span = null;
    if (change) { const at = sbDeckNow(d); sbSendPlan(d, at[0], at[1], false); }
  }
  if (d && !d.playing) sbDeckLook(d);
  sbDeckPaint();
}
/** where a still close-up of each deck stands on Transition: the middle of the overlap on A, and B's place that many ms of
 *  the clock after its entry, so that B's entry lies under the place on A where it comes in (without an overlap: the exit
 *  and the entry); null on Together or before the points are there */
function sbDeckLookAt(d) {
  if (SB.dtab !== 'trans' || !d.b || d.out == null || d.inn == null || !d.a.mix || !d.b.mix) return null;
  if (!d.lap) return [d.out, d.inn];
  // the middle of the overlap when it fits the close-up with room to spare, else B's entry a fifth from the left
  const s = sbDeckStretch(d), B = sbDeckClk(d, d.b), wide = sbDeckZoomNow(d) * s.bar / 4;
  const x = s.lap <= .7 * wide ? s.lap / 2 : .3 * wide;
  return [sbTransPos(s, 0, sbDeckClk(d, d.a), x - s.lap), sbSrcAt(B.grid, B.tempo, d.inn, x)];
}
/** what a still close-up shows: on Transition the stretch (sbDeckLookAt), else the play heads */
function sbDeckLook(d) {
  const look = sbDeckLookAt(d);
  if (d.a.mix) d.a.center = look ? look[0] : d.a.head;
  if (d.b && d.b.mix) d.b.center = look ? look[1] : d.b.head;
}
const sbVolText = k => t('setbuilder.deck.volVal', { n: Math.round(SB.vol[k] * 100) });
function sbDeckVol(k, value) {
  SB.vol[k] = Math.max(0, Math.min(1, Number(value) / 100));
  sbLevels();
  const el = document.getElementById('sbl-vol-' + k);
  if (el) el.textContent = sbVolText(k);
}
const sbXfadeText = () => { const [a, b] = sbXfade(SB.xfade); return t('setbuilder.deck.xfadeVal', { a: Math.round(a * 100), b: Math.round(b * 100) }); };
function sbDeckXfade(value) {
  SB.xfade = Math.max(0, Math.min(1, Number(value) / 100));
  sbLevels();
  const el = document.getElementById('sbl-xfade');
  if (el) { el.value = Math.round(SB.xfade * 100); el.setAttribute('aria-valuetext', sbXfadeText()); }
}
/** where "Play from" starts: the run-up or the play heads */
function sbDeckStartFrom(from) {
  SB.from = from;
  if (SB.deck && !SB.deck.playing) SB.deck.started = false;
  sbDeckPaint();
}
function sbDeckLead(bars) {
  SB.lead = Number(bars);
  if (SB.deck && !SB.deck.playing) SB.deck.started = false;
}
/** a loop of `bars` bars from the bar deck A is in, until the same button is pressed again */
function sbDeckLoop(bars) {
  const d = SB.deck;
  if (!sbDeckPlayable(d)) return;
  d.loop = d.loop === bars ? 0 : bars;
  d.span = null;
  if (d.playing && !d.loading) {
    const at = sbDeckNow(d);
    sbSendPlan(d, at[0], at[1], d.gated, { keep: [true, true] });
  } else if (d.loop) sbLoopAt(d, d.a.head);
  sbDeckPaint();
}
/** a deck's play head; while the decks play only this one moves, into the other's place of the bar, and with `dir`
 *  (an arrow: 1 on, -1 back) never the other way */
function sbDeckHead(side, ms, dir) {
  const d = SB.deck, dk = d && d[side];
  if (!dk || !dk.mix) return;
  const to = Math.max(0, Math.min(dk.mix.dur * 1000, ms));
  sbDeckRecentre(d); d.settling = false;
  if (side === 'a') d.span = null;   // the loop follows the play head that was put down
  if (d.playing && !d.loading) {
    const at = sbDeckNow(d), k = side === 'a' ? 0 : 1, other = side === 'a' ? d.b : d.a, was = at[k];
    at[k] = sbDeckHeardAt(d, k, sbAlign(dk.mix.grid, sbTempoOf(d, dk), sbDeckNom(d, k, to), other.mix.grid, sbTempoOf(d, other), sbDeckNom(d, 1 - k, at[1 - k])));
    if (dir && sbHasGrid(dk.mix.grid)) at[k] = sbPastBar(dk.mix.grid, sbTempoOf(d, dk), at[k], was, dir, dk.mix.dur * 1000);
    sbSendPlan(d, at[0], at[1], d.gated, { keep: k ? [true, false] : [false, true] });
  } else dk.head = dk.center = to;   // paused: the close-up goes there too, as it follows a played head
  sbDeckPaint();
}
/** both decks a 16-bar phrase on or back */
function sbDeckPart(dir) {
  const d = SB.deck;
  if (!d) return;
  const at = sbDeckNow(d), to = [d.a, d.b].map((dk, k) => dk && dk.mix ? sbPhraseStep(dk.mix.grid, sbTempoOf(d, dk), at[k], dir, dk.mix.dur * 1000) : null);
  sbDeckRecentre(d); d.settling = false; d.span = null;
  if (d.playing && !d.loading) sbSendPlan(d, to[0], to[1], d.gated);
  else for (const [k, dk] of [d.a, d.b].entries()) if (dk && dk.mix) dk.head = dk.center = to[k];
  sbDeckPaint();
}

/* ---------- the close-ups ---------- */
/** how far `to` lies after `from` in a deck's track, in set beats */
function sbDeckBeats(d, dk, from, to) {
  const g = dk.mix.grid, tempo = sbTempoOf(d, dk);
  return sbHasGrid(g) ? (sbBeatPos(g.beats, to) - sbBeatPos(g.beats, from)) * (tempo ? tempo.mult : 1)
    : (to - from) * (sbDeckSetBpm(d) || 120) / 60000;
}
/** `ms` of a deck moved by `beats` set beats */
function sbDeckShift(d, dk, ms, beats) {
  const g = dk.mix.grid, tempo = sbTempoOf(d, dk);
  return sbHasGrid(g) ? sbBeatMs(g.beats, sbBeatPos(g.beats, ms) + beats / (tempo ? tempo.mult : 1))
    : ms + beats * 60000 / (sbDeckSetBpm(d) || 120);
}
/** the middle of a close-up that follows the play head at `head`: the head itself, or `off` set beats from it where a
 *  zoom at the pointer left the view */
function sbDeckFollowed(d, dk, head) {
  const at = Math.max(0, Math.min(dk.mix.dur * 1000, head));
  return dk.off ? sbDeckShift(d, dk, at, dk.off) : at;
}
/** the most set beats the close-ups can show: no more than either deck's track can fill its share of (sbViewMost) */
const sbDeckMost = d => Math.min(SB_ZOOM.max, ...['a', 'b'].filter(s => d && d[s] && d[s].mix)
  .map(s => sbViewMost(sbDeckSetBpm(d), sbTempoOf(d, d[s]), d[s].mix.grid, d[s].mix.dur * 1000)));
/** the set beats the close-ups show now: SB.zoom, held to sbDeckMost. One number for both decks, so that a beat is as
 *  wide on A as on B */
const sbDeckZoomNow = d => Math.min(SB.zoom, sbDeckMost(d));
/** the middle of a close-up: following the play head while the decks play and nobody has scrolled away, else where it
 *  was put; past an end of the track only as far as the view still reaches it (sbViewCentre) */
function sbDeckCenter(d, side) {
  const dk = d[side], held = !!(d.drag && d.drag.head && d.drag.moved);   // a play head being dragged: the view stands
  const mid = d.playing && !d.free && !held ? sbDeckFollowed(d, dk, sbDeckNow(d, true)[side === 'a' ? 0 : 1]) : dk.center;
  return sbViewCentre(mid, sbDeckZoomNow(d), sbDeckSetBpm(d), sbTempoOf(d, dk), dk.mix.grid, dk.mix.dur * 1000);
}
/** the close-ups follow the play heads again, each head in its middle */
function sbDeckRecentre(d) {
  d.free = false;
  d.a.off = 0;
  if (d.b) d.b.off = 0;
}
/** the stretch of a track a canvas shows, ms */
function sbDeckSpan(d, side, view) {
  const dk = d[side], end = dk.mix.dur * 1000;
  if (view === 'over') return [0, end];
  return sbViewSpan(sbDeckCenter(d, side), sbDeckZoomNow(d), sbDeckSetBpm(d), sbTempoOf(d, dk), dk.mix.grid, end);
}
/** a close-up scrolled by `beats` set beats (with Scroll together both); it no longer follows the play head. A view in
 *  the margin past an end of the track is not snapped back and goes no further out */
function sbDeckPan(side, beats) {
  const d = SB.deck;
  if (!d) return;
  for (const s of ['a', 'b']) {
    const dk = d[s];
    if (!dk || !dk.mix) continue;
    const from = dk.center = sbDeckCenter(d, s);
    if (s === side || SB.together) dk.center = Math.max(Math.min(0, from), Math.min(Math.max(dk.mix.dur * 1000, from), sbDeckShift(d, dk, from, beats)));
  }
  d.free = true;
  sbDeckFrame();
}
/** `factor` times as many beats on a close-up; with a pointer at `at` (0 to 1) what is under it stays there. Zooming
 *  is not scrolling: close-ups that follow the play heads go on following, as far from the heads as the zoom left
 *  them, and at the least or the most zoom nothing changes at all */
function sbDeckZoom(factor, side, at) {
  const d = SB.deck, was = sbDeckZoomNow(d), zoom = Math.max(SB_ZOOM.min, Math.min(sbDeckMost(d), was * factor));
  if (zoom === was) return;
  const decks = d ? ['a', 'b'].filter(s => d[s] && d[s].mix) : [];
  // still close-ups on the stretch go on showing it, framed for the new zoom
  const look = !side && d && !d.playing && sbDeckLookAt(d) && sbDeckFollows(d, 'a') && sbDeckFollows(d, 'b');
  // the times under the pointer, read before the zoom changes
  const under = new Map(decks.filter(s => side && (s === side || SB.together)).map(s => [s, sbViewMs(at, sbDeckSpan(d, s, 'zoom'), 1)]));
  SB.zoom = zoom;
  if (!d) return;
  const following = d.playing && !d.free;
  for (const s of decks) {
    const dk = d[s];
    if (!under.has(s)) {   // zoomed about its middle; a followed head stays where it is on the screen
      if (following && dk.off) dk.off *= zoom / was;
      continue;
    }
    const bpm = sbDeckSetBpm(d), tempo = sbTempoOf(d, dk), g = dk.mix.grid;
    const mid = sbViewCentre(sbViewAnchor(under.get(s), at, zoom, bpm, tempo, g), zoom, bpm, tempo, g, dk.mix.dur * 1000);
    if (following) dk.off = sbDeckBeats(d, dk, Math.max(0, Math.min(dk.mix.dur * 1000, sbDeckNow(d, true)[s === 'a' ? 0 : 1])), mid);
    else dk.center = mid;
  }
  if (look) sbDeckLook(d);
  sbDeckFrame();
}
/** Scroll together on or off. Turning it on lines the close-ups up first, so they move in step from there: close-ups that
 *  both follow their play heads follow them again, each head in its middle; else deck B's view goes to the place of
 *  the bar that deck A's is at (sbAlign, as the heads are lined up on Together), and both stay where they are */
function sbDeckTogether(on) {
  SB.together = !!on;
  const d = SB.deck;
  if (!on || !d || !d.b || !d.a.mix || !d.b.mix) return;
  if (sbDeckFollows(d, 'a') && sbDeckFollows(d, 'b')) return sbDeckResume();
  for (const s of ['a', 'b']) d[s].center = sbDeckCenter(d, s);
  d.free = true;
  d.b.center = sbAlign(d.b.mix.grid, sbTempoOf(d, d.b), d.b.center, d.a.mix.grid, sbTempoOf(d, d.a), d.a.center);
  sbDeckFrame();
}
/** the Scroll together button: on or off, and the button says so (written where it is, so that it keeps the focus) */
function sbDeckTogetherToggle() {
  sbDeckTogether(!SB.together);
  document.querySelectorAll('#sbl-deck [data-sbk="dk:together"]').forEach(b => b.setAttribute('aria-pressed', String(SB.together)));
}
/** whether a close-up follows its play head: while the decks play, until somebody scrolls; paused, while its middle is
 *  where the head is, or on Transition where the tab put it, at its exit or entry */
function sbDeckFollows(d, side) {
  const dk = d && d[side];
  if (!dk || !dk.mix || (side === 'b' && !d.b)) return true;
  if (d.free) return false;
  if (d.playing) return true;
  const head = sbDeckNow(d, true)[side === 'a' ? 0 : 1], look = sbDeckLookAt(d);
  const point = look ? look[side === 'a' ? 0 : 1] : null;
  return head == null || [sbDeckFollowed(d, dk, head), point].some(v => v != null && Math.abs(dk.center - v) < 1);
}
/** the Follow button: the close-ups go back to their play heads and follow them (both, as one scroll moves a view
 *  that is not its own: a scrolled deck stops following with the other); paused, each is put on its head */
function sbDeckResume(side) {
  const d = SB.deck;
  if (!d) return;
  const el = document.activeElement, hadFocus = !!(el && el.closest && el.closest('.sbl-follow'));
  sbDeckRecentre(d);
  if (!d.playing) {
    const at = sbDeckNow(d, true);
    for (const [k, dk] of [d.a, d.b].entries()) if (dk && dk.mix && at[k] != null) dk.center = Math.max(0, Math.min(dk.mix.dur * 1000, at[k]));
  }
  sbDeckFrame();
  if (hadFocus) {   // the button turns itself off: the focus goes to the close-up it sat on
    const wave = document.querySelector(`[data-sbk="wave:${side || 'a'}"]`);
    if (wave) wave.focus({ preventScroll: true });
  }
}
/** the place a click means on a deck: the nearest beat, with Shift the nearest bar */
function sbSnapBeat(grid, ms, bar) {
  if (!sbHasGrid(grid)) return ms;
  return bar ? sbSnapBar(grid, ms) : sbBeatMs(grid.beats, Math.round(sbBeatPos(grid.beats, ms)));
}
/** the place a point means: a cue or a suggestion within `reach` ms of it, else the nearest bar (with Shift the
 *  nearest 16-bar phrase); without a grid the place itself */
function sbDeckSnap(mix, ms, reach, shift) {
  const near = [...mix.cues, ...mix.points].map(x => x.ms).filter(x => Math.abs(x - ms) <= reach);
  if (near.length) return near.reduce((a, b) => Math.abs(b - ms) < Math.abs(a - ms) ? b : a);
  const at = shift ? sbSnapPhrase(mix.grid, ms, mix.phrase_bar) : sbSnapBar(mix.grid, ms);
  return Math.max(0, Math.min(mix.dur * 1000, at));
}
/** a click on a waveform moves the play head there, on the nearest beat (with Shift the nearest bar), and the close-up
 *  follows it; on the close-up with Alt, on Transition, it sets the exit or the entry */
function sbDeckTap(e) {
  const d = SB.deck, c = e.currentTarget, side = c.dataset.side, dk = d && d[side];
  if (!dk || !dk.mix) return;
  if (d.dragged) { d.dragged = false; return; }   // the end of a scroll, not a click
  const r = c.getBoundingClientRect();
  if (!r.width) return;
  const span = sbDeckSpan(d, side, c.dataset.view), ms = sbViewMs(e.clientX - r.left, span, r.width);
  if (e.altKey && SB.dtab === 'trans' && c.dataset.view !== 'over') return sbDeckPoint(side, Math.round(sbDeckSnap(dk.mix, ms, (span[1] - span[0]) / r.width * 6, e.shiftKey)));
  sbDeckHead(side, Math.round(sbSnapBeat(dk.mix.grid, ms, e.shiftKey)));
}
/** how near (CSS px) a press has to be to an exit or entry marker to take it */
const SB_GRAB = 6;
/** the marker of a close-up (the exit of A, the entry of B, and on A with an overlap the place B comes in) when the
 *  Transition tab shows it and `x` (CSS px in the canvas) is within SB_GRAB of it, the nearest: {point, off, lap} (the
 *  point's ms, how far to its right the press is, and whether it is the place B comes in); else null */
function sbDeckMarkAt(d, c, x) {
  const side = c.dataset.side, dk = d && d[side], point = side === 'a' ? d && d.out : d && d.inn;
  if (!dk || !dk.mix || !d.b || c.dataset.view !== 'zoom' || SB.dtab !== 'trans' || point == null || !d.a.mix || !d.b.mix) return null;
  const width = c.getBoundingClientRect().width;
  if (!width) return null;
  const span = sbDeckSpan(d, side, 'zoom'), marks = [{ point, lap: false }];
  if (side === 'a' && d.lap && d.inn != null) marks.push({ point: sbDeckStretch(d).enter, lap: true });
  let best = null;
  for (const m of marks) {
    const at = sbViewX(m.point, span, width);
    if (Math.abs(x - at) <= SB_GRAB && (!best || Math.abs(x - at) < Math.abs(best.off))) best = { point: m.point, off: x - at, lap: m.lap };
  }
  return best;
}
/** a press that took a marker or the play head (not the scroll) */
const sbGrabbed = g => !!g && !!(g.mark || g.head);
/** the play head of a deck when `x` (CSS px in the canvas, close-up or whole track) is within SB_GRAB of it:
 *  {at, off} (its ms and how far to its right the press is); else null */
function sbDeckHeadAt(d, c, x) {
  const side = c.dataset.side, dk = d && d[side], k = side === 'a' ? 0 : 1;
  if (!dk || !dk.mix || (k && !d.b)) return null;
  const at = sbDeckNow(d, true)[k], width = c.getBoundingClientRect().width;
  if (at == null || !width) return null;
  const px = sbViewX(at, sbDeckSpan(d, side, c.dataset.view), width);
  return Math.abs(x - px) <= SB_GRAB ? { at, off: x - px } : null;
}
function sbDeckDown(e) {
  const d = SB.deck;
  if (!d || e.button) return;
  const c = e.currentTarget;
  if (sbGrabbed(d.drag)) {   // a drag that never ended (no release came): it ends first, where it was left
    sbDeckGrabSettle(d);
    if (c.isConnected === false) return;   // ending it drew the panel again: this press was on a canvas that is gone
  }
  const x = e.clientX - c.getBoundingClientRect().left;
  const mark = sbDeckMarkAt(d, c, x), head = !mark && sbDeckHeadAt(d, c, x);   // a marker wins over the play head where they meet
  if (c.dataset.view === 'over' && !head) return;   // on the whole track only the play head is taken; a click there is a click
  d.drag = { x: e.clientX };
  if (mark) Object.assign(d.drag, { mark: c.dataset.side, lap: mark.lap, was: mark.lap ? d.lap : mark.point, off: mark.off, el: c, id: e.pointerId });
  else if (head) Object.assign(d.drag, { head: c.dataset.side, was: head.at, at: head.at, off: head.off, el: c, id: e.pointerId });
  d.dragged = false;
  if (c.setPointerCapture) c.setPointerCapture(e.pointerId);
}
/** a grabbed marker follows the pointer, snapped like Alt-click (Shift: to the 16-bar phrase); only drawn, the sound
 *  and the draft wait for the release. Like the scroll, it starts only after 4 px, so a press with a shaking hand
 *  moves nothing */
function sbDeckMarkMove(d, e) {
  const g = d.drag, c = e.currentTarget, side = g.mark, dk = d[side], r = c.getBoundingClientRect();
  if (!r.width || !dk || !dk.mix) return;
  if (!g.moved && Math.abs(e.clientX - g.x) < 4) return;
  g.moved = true;
  const span = sbDeckSpan(d, side, 'zoom'), ms = sbViewMs(e.clientX - r.left - g.off, span, r.width);
  d.dragged = true;
  if (g.lap) {   // the place B comes in: whole bars before the exit, with Shift a 16-bar phrase
    const lap = sbDeckLapAt(d, ms, e.shiftKey);
    if (lap !== d.lap) { d.lap = lap; sbDeckDraw(); }
    return;
  }
  const at = Math.round(sbDeckSnap(dk.mix, ms, (span[1] - span[0]) / r.width * SB_GRAB, e.shiftKey));
  if ((side === 'a' ? d.out : d.inn) === at) return;
  if (side === 'a') d.out = at; else d.inn = at;
  sbDeckDraw();
}
/** a grabbed play head follows the pointer, on the nearest beat (with Shift the nearest bar, as a click); only drawn,
 *  the sound seeks once at the release. It starts after 4 px; from then on the close-ups stand still, so what is under
 *  the pointer does not slide away while the decks play */
function sbDeckHeadMove(d, e) {
  const g = d.drag, c = e.currentTarget, side = g.head, dk = d[side], r = c.getBoundingClientRect();
  if (!r.width || !dk || !dk.mix) return;
  if (!g.moved) {
    if (Math.abs(e.clientX - g.x) < 4) return;
    for (const s of ['a', 'b']) if (d[s] && d[s].mix) d[s].center = sbDeckCenter(d, s);
    g.moved = true;
  }
  const ms = sbViewMs(e.clientX - r.left - g.off, sbDeckSpan(d, side, c.dataset.view), r.width);
  g.at = Math.max(0, Math.min(dk.mix.dur * 1000, sbSnapBeat(dk.mix.grid, ms, e.shiftKey)));
  d.dragged = true;
  sbDeckDraw();
}
function sbDeckMove(e) {
  const d = SB.deck;
  if (!d) return;
  if (!d.drag) {   // the cursor says where a marker can be taken
    const c = e.currentTarget;
    const x = e.clientX - c.getBoundingClientRect().left;
    c.style.cursor = sbDeckMarkAt(d, c, x) || sbDeckHeadAt(d, c, x) ? 'ew-resize' : '';   // elsewhere the pointer: a click moves the play head
    return;
  }
  if (!e.buttons) return sbDeckUp();
  if (d.drag.mark) return sbDeckMarkMove(d, e);
  if (d.drag.head) return sbDeckHeadMove(d, e);
  const dx = e.clientX - d.drag.x, width = e.currentTarget.getBoundingClientRect().width;
  if (!width || (!d.dragged && Math.abs(dx) < 4)) return;
  d.dragged = true;
  d.drag.x = e.clientX;
  sbDeckPan(e.currentTarget.dataset.side, -dx / width * sbDeckZoomNow(d));
}
/** the end of a press; a moved marker is set now: the sound starts again and the change is kept, once; a moved play head
 *  seeks, once. `e` is the pointercancel event when the system took the pointer away: it goes back */
function sbDeckUp(e) {
  const d = SB.deck, g = d && d.drag;
  if (!g) return;
  if (!sbGrabbed(g)) { d.drag = null; return; }
  if (e && e.type === 'pointercancel') return sbDeckGrabCancel(d, false);
  sbDeckGrabDrop(d);
  if (sbDeckGrabCommit(d, g)) sbDeckPaint();
}
/** takes a drag of a marker or the play head apart: `d.drag` is empty and the pointer capture let go (its
 *  lostpointercapture finds nothing to do). Returns the drag, or null when none was held */
function sbDeckGrabDrop(d) {
  const g = d && d.drag;
  if (!sbGrabbed(g)) return null;
  d.drag = null;
  if (g.el && g.el.releasePointerCapture) try { g.el.releasePointerCapture(g.id); } catch (_) { /* already gone */ }
  return g;
}
/** the grabbed thing stays where the drag left it. A marker that is not where it was: the transition starts again and
 *  the draft is kept, once. A play head that moved: the decks seek there, once, and the close-ups follow again (which
 *  draws the panel). A drawn-again canvas gets no click, so none is waited for. Returns whether the caller has to
 *  draw the panel */
function sbDeckGrabCommit(d, g) {
  if (g.head) {
    if (!g.moved) return false;
    d.dragged = false;
    sbDeckHead(g.head, g.at);
    return false;
  }
  if ((g.lap ? d.lap : g.mark === 'a' ? d.out : d.inn) === g.was) return false;
  d.dragged = false;
  sbDeckMoved(d);
  sbDeckKeep(d);
  return true;
}
/** a drag that ends without its release, because the panel is about to be drawn again (its canvases go, and the one
 *  holding the pointer with them) or no release came: it ends like one. The last place the person saw the marker or
 *  the head wins, since it is already drawn there; going back would undo what was on the screen, and this is no cancel
 *  (a cancel is Escape or a cancelled pointer). Nothing is waited for after it: no click comes to a canvas that is gone */
function sbDeckGrabSettle(d) {
  const g = sbDeckGrabDrop(d);
  if (!g) return false;
  sbDeckGrabCommit(d, g);
  d.dragged = false;
  return true;
}
/** the canvas lost the pointer without a release or a cancel (it was taken out of the page, or the system took the
 *  capture): the drag ends as a release at the last place */
function sbDeckGrabLost(e) {
  const d = SB.deck, g = d && d.drag;
  if (!sbGrabbed(g) || (e && e.pointerId != null && g.id != null && e.pointerId !== g.id)) return;
  sbDeckGrabSettle(d);
  sbDeckPaint();
}
/** Escape or a cancelled pointer: the marker goes back to where it was, the play head is not moved. After Escape the
 *  release is still to come and its click is not one (`clickFollows`); a cancelled pointer has no release, so no click
 *  follows */
function sbDeckGrabCancel(d, clickFollows = true) {
  const g = d.drag;
  if (!sbGrabbed(g)) return false;
  if (g.mark) { if (g.lap) d.lap = g.was; else if (g.mark === 'a') d.out = g.was; else d.inn = g.was; }
  sbDeckGrabDrop(d);
  d.dragged = clickFollows;
  sbDeckDraw();
  return true;
}
/** the wheel scrolls; with Cmd or Ctrl (a pinch arrives as Ctrl) it zooms at the pointer */
function sbDeckWheel(e) {
  const d = SB.deck, c = e.currentTarget, side = c.dataset.side;
  if (!d || !d[side] || !d[side].mix) return;
  e.preventDefault();
  const r = c.getBoundingClientRect();
  if (!r.width) return;
  if (e.ctrlKey || e.metaKey) return sbDeckZoom(Math.exp(e.deltaY * .007), side, (e.clientX - r.left) / r.width);
  const px = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
  sbDeckPan(side, px / r.width * sbDeckZoomNow(SB.deck));
}
/** on a close-up that has the keyboard, Left and Right move its play head a bar (with Shift a 16-bar phrase), without a
 *  beat grid a second (with Shift ten); + and - zoom. The head never goes against the arrow: past the grid's ends the
 *  nearest bar can lie behind it, so the next one the arrow's way is taken, or else the track's end */
function sbDeckWaveKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  const zoom = e.key === '+' || e.key === '=' ? .5 : e.key === '-' ? 2 : 0;
  if (!dir && !zoom) return;
  e.preventDefault(); e.stopPropagation();   // the arrows of the bottom player are not meant
  if (zoom) return sbDeckZoom(zoom);
  const d = SB.deck, side = e.currentTarget.dataset.side, dk = d && d[side];
  if (!dk || !dk.mix) return;
  const head = sbDeckNow(d)[side === 'a' ? 0 : 1], g = dk.mix.grid, at = Math.round(head), end = dk.mix.dur * 1000;
  const ms = sbHasGrid(g) ? sbBeatMs(g.beats, sbBeatPos(g.beats, head) + dir * 4 * (e.shiftKey ? SB_PHRASE : 1))
    : head + dir * (e.shiftKey ? 10000 : 1000);
  let to = Math.round(sbDeckSnap(dk.mix, ms, -1, e.shiftKey));   // no cue pulls it: only bar or phrase
  if ((to - at) * dir <= 0) {
    const next = sbNextBar(e.shiftKey ? sbPhrases(g, dk.mix.phrase_bar) : sbBars(g), at, dir);
    to = next != null ? next : dir > 0 ? end : 0;
  }
  to = Math.max(0, Math.min(end, to));
  if ((Math.round(to) - at) * dir <= 0) return;   // at the end already: nothing is drawn or started again
  if (!d.playing) dk.center = to;
  sbDeckHead(side, to, dir);
}

/* ---------- the points ---------- */
/** the points changed: what plays the transition starts it again */
function sbDeckMoved(d) {
  if (d.playing && SB.dtab === 'trans') sbDeckStart('tab');
  else if (!d.playing) d.started = false;
}
/** a new exit (side 'a') or entry ('b'), kept inside the track: a deck in the silence of a run-up is before its start */
function sbDeckPoint(side, ms) {
  const d = SB.deck;
  if (!d || !d.b || !d.a.mix || !d.b.mix) return;
  const at = Math.max(0, Math.min(d[side].mix.dur * 1000, ms));
  if (side === 'a') d.out = at; else d.inn = at;
  d.touched = true;   // a point set on purpose is saved, also where it is the default one
  if (!d.playing) { d[side].center = at; if (d.lap) sbDeckLook(d); }
  sbDeckMoved(d);
  sbDeckKeep(d);
  sbDeckPaint();
}
/** the overlap a place `ms` on A means for the place B comes in: the whole bars of the clock from it to the exit (with
 *  `phrase` a multiple of 16), 0 to SB_LAP.max */
function sbDeckLapAt(d, ms, phrase) {
  const s = sbDeckStretch(d), A = sbDeckClk(d, d.a), bars = sbClockBetween(A.grid, A.tempo, ms, d.out) / s.bar;
  const n = phrase ? Math.round(bars / SB_PHRASE) * SB_PHRASE : Math.round(bars);
  return Math.max(0, Math.min(SB_LAP.max, n));
}
/** the overlap: B comes in `bars` whole bars before A's exit (the buttons 0 to 64) */
function sbDeckLap(bars) {
  const d = SB.deck;
  if (!d || !d.b) return;
  const n = Math.max(0, Math.min(SB_LAP.max, Math.round(Number(bars) || 0)));
  if (n === d.lap) return;
  d.lap = n;
  if (!d.playing) sbDeckLook(d);
  sbDeckMoved(d);
  sbDeckKeep(d);
  sbDeckPaint();
}
/** the loop at a marker (side 'a' A's exit, 'b' B's entry): `bars` of SB_LOOP.bars, keeping how many times it plays,
 *  or 0 for none */
function sbDeckMarkLoop(side, bars) {
  const d = SB.deck, k = side === 'a' ? 0 : 1;
  if (!d || !d.b) return;
  const was = d.loops[k], n = Number(bars), to = SB_LOOP.bars.includes(n) ? { bars: n, n: was ? was.n : SB_LOOP.n } : null;
  if (JSON.stringify(to) === JSON.stringify(was)) return;
  d.loops[k] = to;
  sbDeckMoved(d);
  sbDeckKeep(d);
  sbDeckPaint();
}
/** how many times the loop at a marker plays, 1 to SB_LOOP.most */
function sbDeckMarkLoopN(side, n) {
  const d = SB.deck, k = side === 'a' ? 0 : 1, l = d && d.loops[k];
  n = Math.round(Number(n));
  if (!l || !(n >= 1 && n <= SB_LOOP.most) || n === l.n) return;
  d.loops[k] = { bars: l.bars, n };
  sbDeckMoved(d);
  sbDeckKeep(d);
  sbDeckPaint();
}
/** "Use as loop" next to a cue with a length (a rekordbox loop): the marker of that deck goes to the cue's start and its
 *  loop takes the cue's length, rounded to the nearest of SB_LOOP.bars (in bars of the clock) */
function sbDeckCueLoop(side, i) {
  const d = SB.deck, dk = d && d[side], cue = dk && dk.mix && dk.mix.cues.filter(c => c.out > c.ms)[i];
  if (!cue || !d.b || !d.a.mix || !d.b.mix) return;
  const k = side === 'a' ? 0 : 1, C = sbDeckClk(d, dk), bars = sbClockBetween(C.grid, C.tempo, cue.ms, cue.out) / sbDeckStretch(d).bar;
  const want = Math.log2(Math.max(1e-6, bars)), len = SB_LOOP.bars.reduce((a, b) => Math.abs(Math.log2(b) - want) < Math.abs(Math.log2(a) - want) ? b : a);
  const was = d.loops[k];
  d.loops[k] = { bars: len, n: was ? was.n : SB_LOOP.n };
  sbDeckPoint(side, Math.round(cue.ms));   // moves the marker, keeps the draft and draws the panel
}
/** "Set exit here" and "Set entry here": the point is where the deck is */
function sbDeckSetHere(side) {
  const d = SB.deck;
  if (!d || !d.b || !d.a.mix || !d.b.mix) return;
  sbDeckPoint(side, Math.round(sbDeckNow(d, true)[side === 'a' ? 0 : 1]));
}

/* ---------- drafts and saving ----------
   A transition saves itself: SB_SAVE_MS after the last change of a pair, at once when the pair is left. Until it is
   sent, or when it can't be, the change is kept per set and pair in SB.drafts until the app is closed. Each save adds
   one step to SB.steps, which Undo change goes back through. Saves, clicks of Undo change and Clear take their turns
   one at a time, in the order made (SB.queued); a save sends what the pair held when it was queued, so a change made
   later goes after it. What a turn could not save is kept in SB.failed for the click that follows. */
const SB_SAVE_MS = 600, SB_STEPS = 50;
const sbDraftKey = d => JSON.stringify([d.set, d.a.path, d.b.path]);
/** the nudges of a saved transition, [A, B] ms: a record saved before there were any reads as 0 */
const sbSavedNudge = tr => [sbNudgeRound(Number(tr.nudge_a) || 0), sbNudgeRound(Number(tr.nudge_b) || 0)];
/** the overlap and the loops of a saved transition: a record saved before there were any has no overlap and no loops */
const sbSavedStretch = tr => { const x = sbTransOf(tr); return { lap: x.lap, loops: [x.loopA, x.loopB] }; };
/** a saved transition as the panel holds it */
const sbTransValues = r => ({ out: r.out_ms, inn: r.in_ms, note: r.note || '', nudge: sbSavedNudge(r), ...sbSavedStretch(r) });
/** what the panel shows for a pair with nothing saved; `def`: the default points, null while they are not known */
const sbTransDefaults = def => ({ out: def ? def.out : null, inn: def ? def.inn : null, note: '', nudge: [0, 0], lap: SB_LAP.def, loops: [null, null] });
/** whether two saved transitions say the same; null: none */
const sbSameTrans = (p, q) => !p || !q ? !p && !q : JSON.stringify([p.out_ms, p.in_ms, p.note || '', ...sbSavedNudge(p), sbSavedStretch(p)])
  === JSON.stringify([q.out_ms, q.in_ms, q.note || '', ...sbSavedNudge(q), sbSavedStretch(q)]);
/** the transition saved for a pair of set `id`, or null */
function sbSavedPair(id, a, b) {
  const set = (SB.sets || []).find(s => s.id === id);
  return set ? sbPair(set, a, b) : null;
}
/** what the panel is compared with */
function sbDeckBase(d) {
  const set = sbDeckSet(d), pair = set && d.b && sbPair(set, d.a.path, d.b.path);
  return pair ? { saved: true, ...sbTransValues(pair) } : { saved: false, ...sbTransDefaults(d.def) };
}
function sbDeckDirty(d) {
  const base = sbDeckBase(d);
  // a point set on purpose makes a transition of a pair without one
  if (!base.saved && d.touched) return true;
  // a point not worked out yet is the base's own; one there is nothing to compare with yet is a change
  const moved = (v, was) => v != null && (was == null || Math.round(v) !== Math.round(was));
  return d.note !== base.note || moved(d.out, base.out) || moved(d.inn, base.inn) || d.nudge.some((v, k) => v !== base.nudge[k])
    || d.lap !== base.lap || JSON.stringify(d.loops) !== JSON.stringify(base.loops);
}
/** a change of the pair: kept in SB.drafts and sent a moment later. Back at what is saved, with nothing on its way,
 *  there is nothing to send */
function sbDeckKeep(d) {
  if (!d.b) return;
  const key = sbDraftKey(d);
  if (sbDeckDirty(d) || SB.queued.has(key)) {
    SB.drafts.set(key, { out: d.out, inn: d.inn, note: d.note, nudge: [...d.nudge], lap: d.lap, loops: [...d.loops], touched: !!d.touched, rev: ++SB.changes });
    sbTransSoon(key);
  } else {
    sbTransDrop(key);
    SB.failed.delete(key);
  }
  sbDeckPaintState();
}
function sbTransSoon(key) {
  clearTimeout(SB.timers.get(key));
  SB.timers.set(key, setTimeout(() => sbTransSend(key), SB_SAVE_MS));
}
/** the waiting change of a pair is forgotten */
function sbTransDrop(key) {
  clearTimeout(SB.timers.get(key));
  SB.timers.delete(key);
  SB.drafts.delete(key);
}
/** `run` after everything sent before it: the server gets the changes of the transitions one at a time, in order. Until
 *  it is done, `turn` stands in SB.queued for the pair: { rev, x: the change it sends, null for a click of Undo change
 *  whose turn has not come } */
function sbTransQueue(key, turn, run) {
  SB.queued.set(key, [...(SB.queued.get(key) || []), turn]);
  const done = () => {
    const rest = SB.queued.get(key).filter(o => o !== turn);
    if (rest.length) SB.queued.set(key, rest); else SB.queued.delete(key);
  };
  const go = () => run().finally(done);
  return SB.chain = SB.chain.then(go, go);
}
/** the pair's waiting change goes now, as it is now */
function sbTransSend(key) {
  clearTimeout(SB.timers.get(key));
  SB.timers.delete(key);
  const x = SB.drafts.get(key);
  return x ? sbTransQueue(key, { rev: x.rev, x }, () => sbTransPost(key, x)) : SB.chain;
}
/** every waiting change goes now; answers once all that was sent is answered */
function sbTransFlush() {
  for (const key of [...SB.timers.keys()]) sbTransSend(key);
  return SB.chain;
}
/** the request of a waiting change, for the set and pair in its key; null while its points are not known. `remove`:
 *  the Undo of the first save of a pair */
function sbTransBody(key, x) {
  const [id, a, b] = JSON.parse(key);
  if (x.remove) return { op: 'trans_remove', id, a, b };
  if (x.out == null || x.inn == null) return null;
  return { op: 'trans_set', id, a, b, out_ms: Math.round(x.out), in_ms: Math.round(x.inn), note: x.note, nudge_a: x.nudge[0], nudge_b: x.nudge[1],
    lap: x.lap, loop_a: x.loops[0], loop_b: x.loops[1] };
}
async function sbTransPost(key, x) {
  const body = sbTransBody(key, x);
  if (!body) return SB.failed.set(key, x);   // its points never came: not saved
  const [id, a, b] = JSON.parse(key), was = sbSavedPair(id, a, b), seq = ++SB.seq;
  let r = null, err = null;
  try {
    r = await api('/api/sets', body);
    sbTakeSets(r, seq);
  } catch (e) { err = e; }
  const set = r && r.sets.find(s => s.id === id), now = set ? sbPair(set, a, b) : null, y = SB.drafts.get(key);
  const same = !!y && y.rev === x.rev;   // nothing was changed since this was queued
  // an answer without the pair: one of its files is gone
  if (r && set && (x.remove ? !now : now)) {
    if (!x.undo) sbStepAdd(key, was, now);
    SB.failed.delete(key);
    if (same) SB.drafts.delete(key);
  } else if (err && err.code === 'set_gone') {
    SB.drafts.delete(key);
    SB.failed.delete(key);
    SB.steps.delete(key);
  } else {
    SB.failed.set(key, x);
    if (same) y.err = err ? errText(err) : t('setbuilder.track.goneTip');
  }
  sbDeckPaintState();
  if (r && SB.setId === id) sbTransPaint();
}
/** the head and the slot list show the transitions saved; held back like the hints while a press or a drag is on */
function sbTransPaint() {
  SB.transHeld = SB.down || !!SB.drag;
  if (!SB.transHeld) sbPaint(['head', 'set']);
}
/** the window is left or hidden, or goes: what waits is sent */
function sbTransHidden() { if (document.hidden) sbTransFlush(); }
function sbTransUnload() {
  for (const key of new Set([...SB.drafts.keys(), ...SB.queued.keys()])) {
    const x = sbTransAtClose(key), body = x && sbTransBody(key, x);
    if (body) fetch('/api/sets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  }
}
/** what is left to send of the pair when the page goes: its waiting change, or, with turns still waiting that are not
 *  older than it, where they lead if every save goes through */
function sbTransAtClose(key) {
  const x = SB.drafts.get(key), queue = SB.queued.get(key);
  if (!queue || (x && queue.every(o => o.rev < x.rev))) return x;
  const [id, a, b] = JSON.parse(key), list = (SB.steps.get(key) || []).map(s => ({ ...s }));
  let saved = sbSavedPair(id, a, b), failed = SB.failed.get(key), out = x && x.err ? x : null;
  for (const turn of queue) {
    const next = turn.x || sbStepBack(key, turn.rev, failed, list, saved, null);
    if (next === undefined) continue;
    failed = null;
    if (next === null) { out = null; continue; }
    const body = sbTransBody(key, next);
    if (!body) { failed = next; continue; }
    const now = next.remove ? null : body;
    if (!next.undo) sbStepPush(list, saved, now);
    saved = now; out = next;
  }
  return out;
}
/** the changes that could not be saved are sent again */
function sbTransAgain() {
  for (const [key, x] of SB.drafts) if (x.err) { delete x.err; sbTransSend(key); }
}
/** Try again, beside Not saved */
function sbDeckRetry() {
  const d = SB.deck, x = d && d.b && SB.drafts.get(sbDraftKey(d));
  if (!x) return;
  delete x.err;
  sbTransSend(sbDraftKey(d));
  sbDeckPaintState();
  sbDeckRefocus();
}
/** a save that changed `was` into `now`: one step for Undo change; saves in a row that change only the note are one */
function sbStepAdd(key, was, now) {
  const list = SB.steps.get(key) || [];
  sbStepPush(list, was, now);
  if (list.length) SB.steps.set(key, list);
}
function sbStepPush(list, was, now) {
  if (sbSameTrans(was, now)) return;
  const note = !!was && !!now && sbSameTrans(was, { ...now, note: was.note });
  if (!(note && list.length && list[list.length - 1].note)) list.push({ rec: was || null, note });
  if (list.length > SB_STEPS) list.shift();
}
/** one click of Undo change, numbered `rev` among the changes. `failed`: what the turn before it could not save, `list`:
 *  the pair's steps (the one used is taken off), `saved`: what is saved, `def`: the default points. Answers the change to
 *  send, null when the unsaved one is all there is to take back, undefined when there is nothing further back. After a
 *  click whose save failed, the next one goes on from where that one led */
function sbStepBack(key, rev, failed, list, saved, def) {
  if (failed && !failed.undo) return null;
  const from = !failed ? saved : failed.remove ? null : sbTransBody(key, failed);
  let step;
  do { step = list.pop(); } while (step && sbSameTrans(step.rec, from));
  if (!step) return;
  if (list.length) list[list.length - 1].note = false;
  return { ...(step.rec ? sbTransValues(step.rec) : sbTransDefaults(def)), undo: true, remove: !step.rec, rev };
}
/** the panel shows `v` for its pair */
function sbDeckShowValues(d, v) {
  const moved = d.out !== v.out || d.inn !== v.inn || d.lap !== v.lap || JSON.stringify(d.loops) !== JSON.stringify(v.loops);
  d.out = v.out; d.inn = v.inn; d.note = v.note; d.lap = v.lap; d.loops = [...v.loops]; d.touched = false;
  for (const k of [0, 1]) sbDeckNudgeTo(d, k, v.nudge[k]);
  if (moved) sbDeckMoved(d);
  sbDeckPaint();
  sbDeckRefocus();
}
/** Undo change: what waits is sent, then the pair goes back to how it was before the last save, one step for each
 *  click. A change that could not be sent is dropped instead, which shows what is saved */
function sbDeckUndo() {
  const d = SB.deck;
  if (!d || !d.b) return;
  const key = sbDraftKey(d);
  if (SB.timers.has(key)) sbTransSend(key);
  const turn = { rev: ++SB.changes, x: null };
  return sbTransQueue(key, turn, () => sbTransBack(key, turn, d));
}
/** the turn of one click: the pair's steps, what is saved and what failed now include everything made before it */
async function sbTransBack(key, turn, d) {
  const [id, a, b] = JSON.parse(key), here = () => SB.deck && SB.deck.b && sbDraftKey(SB.deck) === key ? SB.deck : null;
  const y = SB.drafts.get(key), newer = !!y && y.rev > turn.rev;   // changed since the click: the panel keeps that
  const back = sbStepBack(key, turn.rev, SB.failed.get(key), SB.steps.get(key) || [], sbSavedPair(id, a, b), (here() || d).def);
  if (back === null) {
    SB.failed.delete(key);
    if (!newer) {
      sbTransDrop(key);
      if (here()) sbDeckShowValues(here(), sbDeckBase(here()));
    }
  } else if (back) {
    turn.x = back;
    if (!newer) {
      SB.drafts.set(key, back);
      if (here()) sbDeckShowValues(here(), back);
    }
    await sbTransPost(key, back);
  }
  sbDeckPaintState();
  sbDeckRefocus();
}
function sbDeckNote(value) {
  const d = SB.deck;
  if (!d) return;
  d.note = value;
  sbDeckKeep(d);
}
const sbDeckReady = d => !!d && !!d.b && !!d.a.mix && !!d.b.mix && !d.a.error && !d.b.error && d.out != null && d.inn != null;
/** what the bar says of saving, and which of its buttons can be pressed */
function sbTransState(d) {
  const key = sbDraftKey(d), x = SB.drafts.get(key), err = x && x.err;
  return { failed: !!err, tip: err || t('setbuilder.mix.stAutoTip'), html: `${icon(err ? 'alert' : 'check')}<span>${esc(t(err ? 'setbuilder.mix.stFailed' : 'setbuilder.mix.stAuto'))}</span>`,
    undo: !!x || !!(SB.steps.get(key) || []).length, clear: !!sbSavedPair(d.set, d.a.path, d.b.path) };
}
/** written where they are: redrawing would take the note field from under the keyboard */
function sbDeckPaintState() {
  const d = SB.deck, el = d && d.b && document.getElementById('sbl-dk-state');
  if (!el) return;
  const s = sbTransState(d), retry = document.getElementById('sbl-dk-retry'), undo = document.getElementById('sbl-dk-undo'), clear = document.getElementById('sbl-dk-clear');
  el.classList.toggle('bad', s.failed);
  el.setAttribute('title', s.tip);
  if (el.getAttribute('data-failed') !== String(s.failed)) { el.innerHTML = s.html; el.setAttribute('data-failed', s.failed); }   // told once, not at every change
  if (retry) retry.hidden = !s.failed;
  if (undo) undo.disabled = !s.undo;
  if (clear) clear.disabled = !s.clear;
}
/** a button that turned itself off let the focus fall: it goes to Play */
function sbDeckRefocus() {
  const a = document.activeElement, play = document.getElementById('sbl-dk-play');
  if (play && (!a || a === document.body || a.disabled || a.hidden)) play.focus({ preventScroll: true });
}

/** a memory cue at the out point of A and at the in point of B (POST /api/sets/cues), each a loop cue when the marker has
 *  a loop, and with an overlap one on A where B comes in: written into rekordbox (closed) with one Undo, or kept as DJ
 *  HQ's draft of a file rekordbox does not have */
async function sbDeckCues() {
  const d = SB.deck;
  if (!sbDeckReady(d)) return;
  const s = sbDeckStretch(d), extra = {};
  if (s.bars) Object.assign(extra, { enter_ms: Math.max(0, Math.round(s.enter)), enter_comment: t('setbuilder.lap.cueEnter') });
  if (s.a) extra.out_loop_ms = Math.round(s.a.to);
  if (s.b) extra.in_loop_ms = Math.round(s.b.to);
  let r;
  try {
    r = await api('/api/sets/cues', { a: d.a.path, b: d.b.path, out_ms: Math.round(d.out), in_ms: Math.round(d.inn),
      out_comment: t('setbuilder.mix.cueOut'), in_comment: t('setbuilder.mix.cueIn'), ...extra });
  } catch (e) { return toast(errText(e), true); }
  const parts = [r.written ? tn('setbuilder.mix.cuesRb', r.written) : '', r.off ? t('setbuilder.mix.cuesOff') : r.drafts ? tn('setbuilder.mix.cuesDraft', r.drafts) : '',
    r.had ? tn('setbuilder.mix.cuesHad', r.had) : '', r.failed ? errText({ code: r.failed, message: r.failed }) : ''].filter(Boolean);
  toast(parts.join(' '), !!r.failed, 0, r.off ? rbOffAct() : undoAction(r.undo || []));
}
async function sbDeckClear() {
  const d = SB.deck;
  if (!d || !d.b) return;
  const key = sbDraftKey(d), [id, a, b] = JSON.parse(key);
  sbTransDrop(key);
  const rev = ++SB.changes;
  await sbTransQueue(key, { rev, x: { remove: true, rev } }, async () => {
    const was = sbSavedPair(id, a, b);
    await sbRemove('trans_remove', { id, a, b }, t('setbuilder.mix.cleared'));
    if (!sbSavedPair(id, a, b)) SB.failed.delete(key);
    if (was && !sbSavedPair(id, a, b)) sbStepAdd(key, was, null);
  });
  // nothing is saved for the pair now (a refused Clear leaves it): the panel shows the default points again
  if (SB.deck === d && !SB.drafts.has(key) && !sbDeckBase(d).saved) return sbDeckShowValues(d, sbTransDefaults(d.def));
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
  for (const k of [0, 1]) if (!d.nudge[k]) sbDeckNudgeTo(d, k, base.nudge[k]);
  // the overlap and the loops of a new pair (the default overlap, no loops) give way to the saved ones too
  const lap = d.lap === SB_LAP.def ? base.lap : d.lap, loops = d.loops.some(Boolean) ? d.loops : [...base.loops];
  if (out !== d.out || inn !== d.inn || lap !== d.lap || JSON.stringify(loops) !== JSON.stringify(d.loops)) { d.out = out; d.inn = inn; d.lap = lap; d.loops = loops; sbDeckMoved(d); }
  sbDeckKeep(d);
}

/* ---------- the jog strips ----------
   Beside each deck's line a strip nudges that deck against the other, very slowly: a drag moves it SB_NUDGE.px ms for every
   pixel (Shift SB_NUDGE.fine), the arrow keys SB_NUDGE.key ms (Shift SB_NUDGE.fine), Home and a double click reset it. Right
   makes the deck sound later. The nudge belongs to the pair and is saved with its transition (d.nudge, a draft until then). */
/** a nudge as kept: ms, held to its limits, to a tenth of a ms */
function sbNudgeRound(v) { return Math.round(Math.max(-SB_NUDGE.max, Math.min(SB_NUDGE.max, Number(v) || 0)) * 10) / 10 + 0; }
const sbNudgeNum = v => I18N.num(Math.abs(v), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** what the readout says: the nudge with its sign and one decimal, or 0 */
const sbNudgeText = ms => t('setbuilder.deck.jogVal', { ms: ms ? (ms > 0 ? '+' : '-') + sbNudgeNum(ms) : '0' });
/** what a screen reader says */
const sbNudgeSpoken = (side, ms) => { const deck = side.toUpperCase(); return ms ? t(ms > 0 ? 'setbuilder.deck.jogLater' : 'setbuilder.deck.jogEarlier', { deck, ms: sbNudgeNum(ms) }) : t('setbuilder.deck.jogNone', { deck }); };
/** deck `k`'s nudge becomes `ms`. While the decks play the engine bends the deck to it, never a jump; otherwise the deck's play
 *  head moves by the change (a deck that sounds later is earlier in its track), the engine is told all the same, and the next
 *  start has it in it. Nothing is kept or drawn here. Whether it changed */
function sbDeckNudgeTo(d, k, ms) {
  ms = sbNudgeRound(ms);
  const was = d.nudge[k];
  if (ms === was) return false;
  d.nudge[k] = ms;
  sbSend({ type: 'nudge', k, ms });
  const dk = k ? d.b : d.a;
  if ((d.playing && !d.loading) || !dk || !dk.mix || dk.head == null) return true;
  const from = dk.head, to = Math.max(0, Math.min(dk.mix.dur * 1000, sbSrcAt(dk.mix.grid, sbTempoOf(d, dk), from, was - ms)));
  dk.head = to;
  if (dk.center != null && Math.abs(dk.center - from) < 1) dk.center = to;   // a close-up on its play head stays on it
  d.settling = false;   // where the pause left the head is no longer where it is
  return true;
}
/** the strips' readouts, sliders and reset buttons written where they are (the focus stays), and the ribs drawn */
function sbDeckJogPaint() {
  const d = SB.deck;
  if (!d) return;
  for (const [k, side] of [[0, 'a'], [1, 'b']]) {
    const ms = d.nudge[k], strip = document.querySelector(`#sbl-deck [data-sbk="dk:jog:${side}"]`), ro = document.getElementById('sbl-jog-ms-' + side), reset = document.getElementById('sbl-jog-reset-' + side);
    if (strip) { strip.setAttribute('aria-valuenow', ms); strip.setAttribute('aria-valuetext', sbNudgeSpoken(side, ms)); }
    if (ro) ro.textContent = sbNudgeText(ms);
    if (reset) reset.disabled = !sbDeckPlayable(d) || !ms;
  }
  sbDeckJogDraw();
}
/** the ribs of the strips: thin vertical lines every SB_NUDGE.rib px that move with the finger (d.jog, px) */
function sbDeckJogDraw() {
  const d = SB.deck;
  const line = getComputedStyle(document.documentElement).getPropertyValue('--line-2').trim() || '#808080';
  for (const c of document.querySelectorAll('#sbl-deck canvas[data-jog]')) {
    const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (!r.width || !r.height) continue;
    const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const ctx = c.getContext('2d'), gap = SB_NUDGE.rib * dpr, shift = (((d ? d.jog[c.dataset.jog] : 0) * dpr) % gap + gap) % gap, inset = Math.round(4 * dpr);
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = line;
    for (let x = shift; x < cw; x += gap) ctx.fillRect(Math.round(x), inset, Math.max(1, Math.round(dpr)), ch - 2 * inset);
  }
}
/** the nudge changed by a person: kept as a draft, shown, heard. `px`: how far the ribs move for it */
function sbDeckJogSet(d, side, ms, px) {
  const k = side === 'a' ? 0 : 1, was = d.nudge[k];
  if (!sbDeckNudgeTo(d, k, ms)) return;
  if (px) d.jog[side] += (d.nudge[k] - was) / px;
  sbDeckKeep(d);
  sbDeckJogPaint();
  sbDeckFrame();
}
function sbDeckJogDown(e) {
  const d = SB.deck, c = e.currentTarget, side = c.dataset.side;
  if (!sbDeckPlayable(d) || e.button) return;
  d.jogDrag = { side, x: e.clientX, acc: d.nudge[side === 'a' ? 0 : 1], id: e.pointerId, el: c };
  if (c.setPointerCapture) c.setPointerCapture(e.pointerId);
}
function sbDeckJogMove(e) {
  const d = SB.deck, g = d && d.jogDrag;
  if (!g) return;
  if (!e.buttons) return sbDeckJogUp(e);
  const dx = e.clientX - g.x, step = e.shiftKey ? SB_NUDGE.fine : SB_NUDGE.px;
  g.x = e.clientX;
  if (!dx) return;
  g.acc = Math.max(-SB_NUDGE.max, Math.min(SB_NUDGE.max, g.acc + dx * step));
  sbDeckJogSet(d, g.side, g.acc, step);
}
function sbDeckJogUp() {
  const d = SB.deck, g = d && d.jogDrag;
  if (!g) return;
  d.jogDrag = null;
  if (g.el && g.el.releasePointerCapture) try { g.el.releasePointerCapture(g.id); } catch (_) { /* already gone */ }
}
/** on a focused strip: Left and Right nudge by SB_NUDGE.key ms (Shift: SB_NUDGE.fine), Home resets */
function sbDeckJogKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const d = SB.deck, side = e.currentTarget.dataset.side, dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  if (!dir && e.key !== 'Home') return;
  e.preventDefault(); e.stopPropagation();   // the arrows of the bottom player are not meant
  if (!sbDeckPlayable(d)) return;
  if (!dir) return sbDeckJogReset(side);
  const step = e.shiftKey ? SB_NUDGE.fine : SB_NUDGE.key;
  sbDeckJogSet(d, side, d.nudge[side === 'a' ? 0 : 1] + dir * step, SB_NUDGE.px);
}
/** the reset button, Home and a double click: no nudge on that deck */
function sbDeckJogReset(side) {
  const d = SB.deck;
  if (!sbDeckPlayable(d)) return;
  sbDeckJogSet(d, side, 0, 0);
  sbDeckRefocus();
}
/** one deck's strip with its readout and reset button, in the deck row under the mixer: A's at its left end with the strip
 *  toward the middle, B's at its right end. Without a pair it is there, off, at 0 ms, so that nothing moves when a track
 *  loads */
function sbDeckJogHtml(d, side) {
  const k = side === 'a' ? 0 : 1, deck = side.toUpperCase(), on = sbDeckPlayable(d), ms = d ? d.nudge[k] : 0;
  const reset = t('setbuilder.deck.jogReset', { deck });
  const strip = `<span class="sbl-jog-strip${on ? '' : ' off'}" role="slider" tabindex="${on ? 0 : -1}" data-sbk="dk:jog:${side}" data-side="${side}" aria-label="${esc(t('setbuilder.deck.jog', { deck }))}" title="${esc(t('setbuilder.deck.jogTip', { deck }))}" aria-valuemin="${-SB_NUDGE.max}" aria-valuemax="${SB_NUDGE.max}" aria-valuenow="${ms}" aria-valuetext="${esc(sbNudgeSpoken(side, ms))}"${on ? '' : ' aria-disabled="true"'} onpointerdown="sbDeckJogDown(event)" onpointermove="sbDeckJogMove(event)" onpointerup="sbDeckJogUp(event)" onpointercancel="sbDeckJogUp(event)" onlostpointercapture="sbDeckJogUp(event)" onkeydown="sbDeckJogKey(event)" ondblclick="sbDeckJogReset('${side}')"><canvas data-jog="${side}" aria-hidden="true"></canvas></span>`;
  const readout = `<span class="sbl-jog-ms tnum" id="sbl-jog-ms-${side}">${esc(sbNudgeText(ms))}</span>`;
  const btn = `<button class="btn btn-sm btn-icon sbl-jog-reset" id="sbl-jog-reset-${side}" data-sbk="dk:jogreset:${side}" title="${esc(reset)}" aria-label="${esc(reset)}" onclick="sbDeckJogReset('${side}')"${on && ms ? '' : ' disabled'}>${icon('refresh')}</button>`;
  return `<span class="sbl-jog ${side}">${side === 'a' ? btn + readout + strip : strip + readout + btn}</span>`;
}

/* ---------- the panel ---------- */
/** a time in a track: m:ss, whole seconds gone */
const sbAt = ms => fmtSecs(Math.floor(Math.max(0, ms) / 1000));
/** a change in percent with its sign and one decimal */
const sbPct = v => { const x = Math.round(v * 10) / 10; return (x > 0 ? '+' : '') + I18N.num(x, { minimumFractionDigits: 1, maximumFractionDigits: 1 }); };
/** the bar a place is in, counted from the first one */
const sbBarText = (grid, ms) => sbHasGrid(grid) ? ', ' + t('setbuilder.mix.bar', { n: Math.round((sbBeatPos(grid.beats, ms) - grid.first) / 4) + 1 }) : '';
/** what a deck's line says of its track: the tempo it plays at and its change (the whole sentence in the tooltip), a mark when
 *  the change is large, and the key */
/** the energy of the part a deck leaves (A, at the exit) or comes in at (B, at the entry), with the track's own in the tooltip */
function sbDeckEnergyHtml(d, dk) {
  const m = SB.energy[dk.path], side = dk === d.a ? 'a' : 'b', set = sbSet(), raw = m ? sbEnergyAt(m.parts, side === 'a' ? d.out : d.inn) : null;
  const at = raw == null ? null : sbEnergyShown(set, raw);
  if (at == null) return '';
  const whole = sbEnergyShown(set, m.e);
  const tip = t(side === 'a' ? 'setbuilder.deck.energyOut' : 'setbuilder.deck.energyIn', { n: at }) + (whole != null ? ' · ' + t('setbuilder.deck.energyWhole', { n: whole }) : '');
  return `<span class="sbl-dkf sbl-dk-en tnum" title="${esc(tip)}" aria-label="${esc(tip)}">${esc(t('setbuilder.track.energy', { n: at }))}</span>`;
}
function sbDeckFactsHtml(d, dk, tr) {
  const key = (tr.shown ? `<span class="sbl-key">${kShow(tr.shown)}</span>` : '') + sbDeckEnergyHtml(d, dk);
  const tempo = sbTempoOf(d, dk), g = dk.mix.grid;
  if (!tempo) {
    const bpm = sbFile(dk.path)?.bpm;
    return `<span class="sbl-dkf tnum" title="${esc(t('setbuilder.mix.noGrid'))}">${bpm ? esc(t('setbuilder.mix.bpm', { bpm: sbBpm(bpm) })) + ' · ' : ''}${esc(t('setbuilder.deck.noGridShort'))}</span>${key}`;
  }
  const tip = t('setbuilder.mix.tempo', { from: sbBpm(sbGridShown(g)), to: sbBpm(tempo.to), pct: sbPct(tempo.pct) });
  return `<span class="sbl-dkf tnum" title="${esc(tip)}">${esc(sbBpm(tempo.to))} · ${esc(sbPct(tempo.pct))}%</span>${tempo.far ? tag(t('setbuilder.deck.far'), 'warn') : ''}${key}`;
}
/** the cues and suggestions of a track as buttons: the names are readable and the keyboard reaches them */
/** a marker's loop: its length (none, or one of SB_LOOP.bars) and how many times it plays, two compact selects */
function sbDeckMarkLoopHtml(d, side) {
  const l = d.loops[side === 'a' ? 0 : 1], label = t(side === 'a' ? 'setbuilder.lap.loopOut' : 'setbuilder.lap.loopIn');
  const lens = [0, ...SB_LOOP.bars].map(n => `<option value="${n}"${(l ? l.bars : 0) === n ? ' selected' : ''}>${esc(n ? tn('setbuilder.lap.loopBars', n) : t('setbuilder.lap.loopNone'))}</option>`).join('');
  const times = Array.from({ length: SB_LOOP.most }, (_, i) => i + 1).map(n => `<option value="${n}"${l && l.n === n ? ' selected' : ''}>${esc(t('setbuilder.lap.times', { n }))}</option>`).join('');
  return `<span class="kc-seg sbl-mloop" role="group" aria-label="${esc(label)}"><span class="select-wrap kc-sel"><select data-sbk="mloop:${side}" aria-label="${esc(label)}" title="${esc(label)}" onchange="sbDeckMarkLoop('${side}', this.value)">${lens}</select></span>`
    + `<span class="select-wrap kc-sel"><select data-sbk="mloopn:${side}" aria-label="${esc(t('setbuilder.lap.timesTip'))}" title="${esc(t('setbuilder.lap.timesTip'))}" onchange="sbDeckMarkLoopN('${side}', this.value)"${l ? '' : ' disabled'}>${times}</select></span></span>`;
}
function sbDeckMarksHtml(d, side) {
  const m = d[side].mix, cur = side === 'a' ? d.out : d.inn, loops = m.cues.filter(c => c.out > c.ms);
  const items = [...m.cues.map(c => ({ ms: c.ms, color: kcColor(c), loop: c.out > c.ms ? loops.indexOf(c) : -1, label: (c.kind === 'hot' ? KC_HOT[c.slot] : t('setbuilder.mix.mem')) + (c.comment ? ' ' + c.comment : '') })),
    ...m.points.map(p => ({ ms: p.ms, sug: true, label: t('setbuilder.mix.' + p.kind) }))].sort((a, b) => a.ms - b.ms);
  const here = `<button class="btn btn-sm" data-sbk="here:${side}" onclick="sbDeckSetHere('${side}')">${icon('pin')}${esc(t(side === 'a' ? 'setbuilder.trans.setOut' : 'setbuilder.trans.setIn'))}</button>${sbDeckMarkLoopHtml(d, side)}`;
  const use = x => x.loop >= 0 ? `<button class="btn btn-sm btn-ghost" data-sbk="cueloop:${side}:${x.loop}" title="${esc(t(side === 'a' ? 'setbuilder.lap.useLoopOut' : 'setbuilder.lap.useLoopIn'))}" onclick="sbDeckCueLoop('${side}', ${x.loop})">${esc(t('setbuilder.lap.useLoop'))}</button>` : '';
  const notes = (m.cues.length ? '' : `<span class="faint">${esc(t('setbuilder.mix.noCues'))}</span>`)
    + (m.too_long ? `<span class="faint">${esc(t('setbuilder.mix.tooLong'))}</span>` : '');
  // the text of the exit or entry stands first in a cell of its own width, so that the chips begin in the same place on both rows
  const at = `<span class="tnum sbl-at">${d.b && cur != null ? esc(t(side === 'a' ? 'setbuilder.mix.outAt' : 'setbuilder.mix.inAt', { time: sbAt(cur) }) + sbBarText(m.grid, cur)) : ''}</span>`;
  return `<div class="sbl-marks">${at}${here}<div class="sbl-chips">${items.map((x, i) => `<button class="btn btn-sm sbl-mark${x.sug ? ' sug' : ''}" data-sbk="mark:${side}:${i}" aria-pressed="${Math.abs(x.ms - cur) < 1}"${x.color ? ` style="border-left-color:${esc(x.color)}"` : ''} onclick="sbDeckPoint('${side}', ${Number(x.ms)})">${esc(x.label)} <span class="faint tnum">${sbAt(x.ms)}</span></button>${use(x)}`).join('')}${notes}</div></div>`;
}
/** a track's name for a list: artist, title */
const sbTrackName = tr => tr.artist ? tr.title + ' · ' + tr.artist : tr.title;
/** the picker in a deck's head when its slot has alternatives: the slot's main (marked) and each alternative; with
 *  an alternative on the deck, the button that makes it the main track */
function sbDeckPickHtml(d, side) {
  const set = sbSet(), dk = d[side], slot = set && sbDeckSlot(set, side, dk.path), deck = side.toUpperCase();
  const paths = slot ? [slot.main, ...slot.alts].filter(p => p && sbFile(p)) : [];
  if (!slot || paths.length < 2 || !paths.includes(dk.path)) return '';
  const opts = paths.map(p => { const n = sbTrackName(sbTrack(p, null)); return `<option value="${esc(p)}"${p === dk.path ? ' selected' : ''}>${esc(p === slot.main ? t('setbuilder.deck.pickMain', { name: n }) : n)}</option>`; }).join('');
  const make = dk.path !== slot.main ? `<button class="btn btn-sm sbl-ib" data-sbk="dk:main:${side}" title="${esc(t('setbuilder.deck.makeMain'))}" aria-label="${esc(t('setbuilder.deck.makeMain'))}" onclick="sbDeckMakeMain('${side}')">${icon('swap')}<span class="sbl-lbl">${esc(t('setbuilder.deck.makeMain'))}</span></button>` : '';
  return `<span class="select-wrap sbl-dk-pick"><select data-sbk="dk:pick:${side}" aria-label="${esc(t('setbuilder.deck.pick', { deck }))}" onchange="sbDeckTrack('${side}', this.value)">${opts}</select></span>${make}`;
}
/** a deck's letter */
const sbDkBadge = side => `<span class="tag tag-outline sbl-badge">${side.toUpperCase()}</span>`;
/** one deck's cells of the waveform grid: its letter, then A's overview over its close-up, B's close-up over its overview, so that
 *  the close-ups touch. A deck without a track, one that could not be read or is not read yet, and one too long to be
 *  previewed say so in the place of both */
function sbDeckWaveCells(d, side) {
  const dk = d && d[side], deck = side.toUpperCase(), gut = `<div class="sbl-wg">${sbDkBadge(side)}</div>`;
  const note = (text, cls, role) => `${gut}<p class="sbl-line sbl-wnote${cls || ''}"${role ? ' role="status"' : ''}>${text}</p>`;
  if (!dk) return note(esc(t(!d && side === 'a' ? 'setbuilder.deck.noTrack' : 'setbuilder.deck.noNext')), ' faint');
  if (dk.error) return note(esc(t('setbuilder.mix.failed', { msg: dk.error })));
  if (!dk.mix) return note(`<span class="spin"></span> ${esc(t('setbuilder.mix.loading'))}`, ' faint', true);
  if (sbLong(dk)) return note(esc(t('setbuilder.deck.long')), ' faint');
  const over = `<div class="sbl-wave sbl-wave-over"><canvas data-side="${side}" data-view="over" role="img" aria-label="${esc(t('setbuilder.mix.wave', { deck }))}" onclick="sbDeckTap(event)" onpointerdown="sbDeckDown(event)" onpointermove="sbDeckMove(event)" onpointerup="sbDeckUp(event)" onpointercancel="sbDeckUp(event)"></canvas></div>`;
  // the close-up is the play head's slider
  const follow = `<button class="btn btn-sm sbl-follow" data-sbk="follow:${side}" data-side="${side}"${sbDeckFollows(d, side) ? ' hidden' : ''} onclick="sbDeckResume('${side}')">${esc(t('setbuilder.deck.follow'))}</button>`;
  const zoom = `<div class="sbl-wave sbl-wave-zoom"><canvas data-side="${side}" data-view="zoom" role="slider" tabindex="0" data-sbk="wave:${side}" aria-label="${esc(t('setbuilder.deck.head', { deck }))}" aria-valuemin="0" aria-valuemax="${Math.floor(dk.mix.dur)}" aria-valuenow="${Math.floor(Math.max(0, dk.head) / 1000)}" aria-valuetext="${esc(sbAt(dk.head) + sbBarText(dk.mix.grid, dk.head))}" onkeydown="sbDeckWaveKey(event)" onclick="sbDeckTap(event)" onpointerdown="sbDeckDown(event)" onpointermove="sbDeckMove(event)" onpointerup="sbDeckUp(event)" onpointercancel="sbDeckUp(event)" onwheel="sbDeckWheel(event)"></canvas>${follow}</div>`;
  return side === 'a' ? gut + over + zoom : gut + zoom + over;
}
const sbDeckWavesHtml = d => `<div class="sbl-waves">${sbDeckWaveCells(d, 'a')}${sbDeckWaveCells(d, 'b')}</div>`;
/** on Transition: under the waveforms, each deck's marks (set the exit or entry, the cues and suggestions) */
function sbDeckMarksRowsHtml(d) {
  const row = side => { const dk = d[side]; return dk && dk.mix && !dk.error && !sbLong(dk) ? `<div class="sbl-wg">${sbDkBadge(side)}</div>${sbDeckMarksHtml(d, side)}` : ''; };
  return `<div class="sbl-waves sbl-mk">${row('a')}${row('b')}</div>`;
}
/** a deck's line: its letter, the track (the picker when its slot has alternatives; the artist after a dot when there is room),
 *  its tempo and change and key, and a mark when the grid is a guess. Deck B's is set from the right */
function sbDeckLineHtml(d, side) {
  const dk = d && d[side], badge = sbDkBadge(side);
  if (!dk) return `<div class="sbl-dkline ${side}" data-side="${side}">${badge}<span class="sbl-dk-title faint">–</span></div>`;
  const tr = sbTrack(dk.path, null), pick = sbDeckPickHtml(d, side);
  const name = pick || `<span class="sbl-dk-title trunc" title="${esc(tr.path)}"><b>${esc(tr.title)}</b>${tr.artist ? `<span class="sbl-dk-art"> · ${esc(tr.artist)}</span>` : ''}</span>`;
  const known = !!dk.mix && !dk.error;
  const guess = known && dk.mix.grid && dk.mix.grid.src === 'auto' ? tag(t('setbuilder.deck.guessTag'), 'warn', '', t('setbuilder.mix.guess')) : '';
  return `<div class="sbl-dkline ${side}${guess ? ' guess' : ''}" data-side="${side}">${badge}${name}${known ? sbDeckFactsHtml(d, dk, tr) : ''}${guess}</div>`;
}
/** the play button's name: Play both decks, Pause, or the sound loading */
const sbDeckPlayText = d => d && d.loading ? t('setbuilder.listen.loading') : t(d && d.playing ? 'setbuilder.mix.pause' : 'setbuilder.mix.play');
/** a round icon button, as the Track analysis deck's Play; its name is written for a screen reader and the tooltip */
const sbDeckPlayLabel = d => (d && d.loading ? '<span class="spin"></span>' : d && d.playing ? plIcon('pause') : icon('play')) + `<span class="sbl-vh">${esc(sbDeckPlayText(d))}</span>`;
function sbDeckPlayHtml(d) {
  return `<button class="btn btn-primary btn-icon sbl-playbtn" id="sbl-dk-play" data-sbk="dk:play" title="${esc(sbDeckPlayText(d))}" onclick="sbDeckToggle()"${sbDeckPlayable(d) ? '' : ' disabled'}>${sbDeckPlayLabel(d)}</button>`;
}
/** Play or Pause written into the button that is there: a new one would lose the focus */
function sbDeckPaintPlay() {
  const el = document.getElementById('sbl-dk-play');
  if (!el || !SB.deck) return;
  el.innerHTML = sbDeckPlayLabel(SB.deck);
  el.title = sbDeckPlayText(SB.deck);
  el.disabled = !sbDeckPlayable(SB.deck);
  sbDeckPaintLive(SB.deck, sbDeckNow(SB.deck, true));
}
/** Hide decks, or Show decks on the bar: one control with one key. When the panel is narrower than 1040 px the label is only the tooltip */
function sbDeckHideBtn() {
  const hidden = sbDecksMin(), label = t(hidden ? 'setbuilder.deck.show' : 'setbuilder.deck.hide');
  return `<button class="btn btn-ghost sbl-ib" data-sbk="dk:hide" title="${esc(label)}" aria-label="${esc(label)}" aria-expanded="${!hidden}" aria-controls="sbl-deck" onclick="sbDeckShow(${hidden})">${icon(hidden ? 'chevronUp' : 'chevronDown')}<span class="sbl-lbl">${esc(label)}</span></button>`;
}
/** the help: what the mouse and the keys do on the waveforms, in a popover (and on Transition how the points are set) */
function sbDeckHelp(anchor) {
  if (typeof showPopover !== 'function') return;
  showPopover(anchor, `<p>${esc(t('setbuilder.deck.waveHint'))}</p><p>${esc(t('setbuilder.deck.jogHint'))}</p>${SB.dtab === 'trans' ? `<p>${esc(t('setbuilder.mix.hint'))}</p><p>${esc(t('setbuilder.lap.hint'))}</p>` : ''}`, { cls: 'sbl-helppop' });
}
/** the set tempo's group for a bar (nothing while the page has no set: it is being drawn anew) */
const sbTempoOnBar = () => { const set = sbSet(); return set ? sbTempoHtml(set) : ''; };
/** the toolbar, built as the Track analysis deck's cue bar: the tabs, Play, then groups divided by thin lines, each a joined
 *  segment (what is on is filled with the accent): the parts, the zoom and Scroll together, the set tempo; then the help and Hide decks */
function sbDeckBarHtml(d) {
  const trans = SB.dtab === 'trans', off = d && d.a.mix ? '' : ' disabled';
  const tabs = [['together', 'setbuilder.deck.tabTogether'], ['trans', 'setbuilder.mix.title']].map(([v, key]) => `<button role="tab" data-sbk="dk:tab:${v}" class="${SB.dtab === v ? 'on' : ''}" aria-selected="${SB.dtab === v}" onclick="sbDeckTab('${v}')">${esc(t(key))}</button>`).join('');
  const ib = (key, inner, label, onclick, extra) => `<button class="btn btn-icon" data-sbk="${key}" title="${esc(label)}" aria-label="${esc(extra && extra.aria || label)}" onclick="${onclick}"${extra && extra.off || ''}>${inner}</button>`;
  const part = (dir, ico, key) => ib('dk:part:' + dir, icon(ico), t(key) + '. ' + t('setbuilder.deck.partTip'), `sbDeckPart(${dir})`, { aria: t(key), off });
  const zoom = (factor, sign, key) => ib('dk:zoom:' + sign, sign, t(key), `sbDeckZoom(${factor})`);
  const grp = inner => `<span class="kc-grp"><span class="kc-seg">${inner}</span></span>`;
  const mid = sbDeckPlayHtml(d)
    + (trans && d ? `<button class="btn btn-icon" data-sbk="dk:restart" title="${esc(t('setbuilder.mix.restart'))}" aria-label="${esc(t('setbuilder.mix.restart'))}" onclick="sbDeckStart('run')"${sbDeckPlayable(d) ? '' : ' disabled'}>${icon('skipBack')}</button>` : '')
    + grp(part(-1, 'arrowLeft', 'setbuilder.deck.prev') + part(1, 'arrowRight', 'setbuilder.deck.next'))
    + grp(zoom(2, '−', 'setbuilder.deck.zoomOut') + zoom(.5, '+', 'setbuilder.deck.zoomIn')
      + `<button class="btn sbl-tog sbl-ib" data-sbk="dk:together" aria-pressed="${SB.together}" title="${esc(t('setbuilder.deck.together'))}" aria-label="${esc(t('setbuilder.deck.together'))}" onclick="sbDeckTogetherToggle()">${icon('link')}<span class="sbl-lbl">${esc(t('setbuilder.deck.together'))}</span></button>`)
    + sbTempoOnBar();
  const help = `<button class="btn btn-ghost btn-icon" data-sbk="dk:help" title="${esc(t('setbuilder.deck.help'))}" aria-label="${esc(t('setbuilder.deck.help'))}" aria-haspopup="dialog" onclick="sbDeckHelp(this)">${icon('help')}</button>`;
  return `<div class="sbl-bar kp-cuebar"><div class="seg" role="tablist">${tabs}</div>${mid}<span class="spacer"></span>${help}${sbDeckHideBtn()}</div>`;
}
/** the mixer, in one row: A's volume with its value, the crossfader with a mark at its centre, B's volume with its value,
 *  Key lock, and the drift (its place is kept, so that nothing moves when it shows) */
function sbDeckMixerHtml(d) {
  const x = Math.round(SB.xfade * 100);
  const vol = k => `<span class="sbl-ml">${k ? 'B' : 'A'}</span>`;
  const val = k => `<span class="sbl-vv tnum" id="sbl-vol-${k}">${esc(sbVolText(k))}</span>`;
  const fader = k => `<input type="range" class="sbl-fader h vol" min="0" max="100" value="${Math.round(SB.vol[k] * 100)}" data-sbk="vol:${k}" aria-label="${esc(t('setbuilder.mix.volume', { deck: k ? 'B' : 'A' }))}" oninput="sbDeckVol(${k}, this.value)">`;
  const xfade = d && d.b ? `<span class="sbl-sep"></span><span class="sbl-xf"><input type="range" class="sbl-fader h xf" min="0" max="100" value="${x}" id="sbl-xfade" data-sbk="dk:xfade" aria-label="${esc(t('setbuilder.deck.xfade'))}" aria-valuetext="${esc(sbXfadeText())}" title="${esc(t('setbuilder.deck.xfadeTip'))}" oninput="sbDeckXfade(this.value)" ondblclick="sbDeckXfade(50)"></span>` : '';
  return `<div class="sbl-mixer" role="group" aria-label="${esc(t('setbuilder.deck.mixer'))}">${vol(0)}${val(0)}${fader(0)}${xfade}<span class="sbl-sep"></span>${fader(1)}${val(1)}${vol(1)}<span class="sbl-sep"></span>`
    + `<span class="kc-seg"><button class="btn btn-sm sbl-tog sbl-ib" data-sbk="dk:keylock" aria-pressed="${sbKeyLock()}" title="${esc(t('setbuilder.deck.keyLockTip'))}" aria-label="${esc(t('setbuilder.deck.keyLock'))}" onclick="sbDeckKeyLockToggle()">${icon('lock')}<span class="sbl-lbl">${esc(t('setbuilder.deck.keyLock'))}</span></button></span>`
    + `<span class="sbl-drift tnum" id="sbl-drift" title="${esc(t('setbuilder.deck.driftTip'))}"></span></div>`;
}
/** what only the Transition tab has: where Play starts, the run-up, the loop; groups of the cue bar's kind */
function sbDeckTransHtml(d) {
  const off = sbDeckPlayable(d) ? '' : ' disabled';
  const from = (v, key) => `<button class="btn btn-sm${SB.from === v ? ' on' : ''}" data-sbk="dk:from:${v}" aria-pressed="${SB.from === v}" onclick="sbDeckStartFrom('${v}')">${esc(t(key))}</button>`;
  const leads = Object.entries(SB_BARS).map(([n, key]) => `<option value="${n}"${SB.lead === Number(n) ? ' selected' : ''}>${esc(t(key))}</option>`).join('');
  const loops = SB_LOOPS.map(n => `<button class="btn btn-sm sbl-loop" data-sbk="dk:loop:${n}" aria-pressed="${d.loop === n}" onclick="sbDeckLoop(${n})"${off}>${esc(t(SB_BARS[n]))}</button>`).join('');
  // the overlap: B comes in this many bars before A's exit (the marker on A sets any whole number of bars)
  const laps = SB_LAP.presets.map(n => `<button class="btn btn-sm tnum" data-sbk="dk:lap:${n}" aria-pressed="${d.lap === n}" aria-label="${esc(n ? tn('setbuilder.lap.preset', n) : t('setbuilder.lap.none'))}" title="${esc(n ? tn('setbuilder.lap.preset', n) : t('setbuilder.lap.none'))}" onclick="sbDeckLap(${n})"${sbDeckReady(d) ? '' : ' disabled'}>${n}</button>`).join('');
  return `<div class="sbl-transport kp-cuebar"><div class="kc-ctl">
    <div class="kc-grp"><span class="kc-gl">${esc(t('setbuilder.trans.startFrom'))}</span><span class="kc-seg">${from('lead', 'setbuilder.trans.fromLead')}${from('heads', 'setbuilder.trans.fromHead')}</span></div>
    <div class="kc-grp"><label class="kc-gl" for="sbl-lead">${esc(t('setbuilder.trans.lead'))}</label><span class="kc-seg"><div class="select-wrap kc-sel"><select id="sbl-lead" data-sbk="dk:lead" onchange="sbDeckLead(this.value)">${leads}</select></div></span></div>
    <div class="kc-grp"><span class="kc-gl tnum" id="sbl-lap">${esc(tn('setbuilder.lap.now', d.lap))}</span><span class="kc-seg">${laps}</span></div>
    <div class="kc-grp"><span class="kc-gl">${esc(t('setbuilder.deck.loop'))}</span><span class="kc-seg">${loops}</span></div>
    <div class="kc-grp"><button class="btn btn-sm" data-sbk="dk:free" onclick="sbDeckStart('free')"${off}>${icon('play')}${esc(t('setbuilder.trans.together'))}</button></div>
  </div></div>`;
}
/** the note of the transition, that it saves itself, Undo change and Clear, and apart from them the memory cues */
function sbTransRowHtml(d) {
  const s = sbTransState(d);
  return `<div class="sbl-save">
      <label for="sbl-note">${esc(t('setbuilder.mix.note'))}</label>
      <input class="input" id="sbl-note" data-sbk="note" type="text" maxlength="500" value="${esc(d.note)}" placeholder="${esc(t('setbuilder.mix.notePh'))}" autocomplete="off" oninput="sbDeckNote(this.value)">
      <span class="sbl-state${s.failed ? ' bad' : ''}" id="sbl-dk-state" role="status" title="${esc(s.tip)}" data-failed="${s.failed}">${s.html}</span>
      <button class="btn btn-sm" id="sbl-dk-retry" data-sbk="dk:retry" onclick="sbDeckRetry()"${s.failed ? '' : ' hidden'}>${esc(t('common.tryAgain'))}</button>
      <button class="btn btn-ghost" id="sbl-dk-undo" data-sbk="dk:undo" title="${esc(t('setbuilder.mix.undoChangeTip'))}" onclick="sbDeckUndo()"${s.undo ? '' : ' disabled'}>${icon('undo')}${esc(t('setbuilder.mix.undoChange'))}</button>
      <button class="btn btn-ghost" id="sbl-dk-clear" data-sbk="dk:clear" onclick="sbDeckClear()"${s.clear ? '' : ' disabled'}>${esc(t('setbuilder.mix.clear'))}</button>
      <span class="sbl-cuesave"><span class="sbl-sep" aria-hidden="true"></span><button class="btn" data-sbk="dk:cues" onclick="sbDeckCues()"${sbDeckReady(d) ? '' : ' disabled'} title="${esc(t('setbuilder.mix.cuesTip'))}">${icon('disc')}${esc(t('setbuilder.mix.cues'))}</button></span>
    </div>`;
}
/** hidden: one bar with Play, the set tempo, the two tracks (title, key, BPM) and Show decks. Playing goes on, and Play there still works */
function sbDeckMiniHtml(d) {
  const one = side => {
    const dk = d && d[side];
    if (!dk) return '';
    const tr = sbTrack(dk.path, null), bpm = tr.bpm ? sbBpm(tr.bpm) : '';
    return `<span class="sbl-mini">${sbDkBadge(side)}<b class="trunc" title="${esc(sbTrackName(tr))}">${esc(tr.title)}</b><span class="sbl-mini-f tnum">${[tr.shown ? kShow(tr.shown) : '', esc(bpm)].filter(Boolean).join(' · ')}</span></span>`;
  };
  return `<div class="sbl-bar sbl-bar-min kp-cuebar">${sbDeckPlayHtml(d)}${sbTempoOnBar()}${one('a')}${one('b')}<span class="spacer"></span>${sbDeckHideBtn()}</div>`;
}
/** the panel always has its whole layout: without a track on a deck the lanes are empty and say so, the lines hold a dash */
function sbDeckInner() {
  const d = SB.deck, trans = SB.dtab === 'trans' && !!d && !!d.b;
  if (d) d.pickSig = sbDeckPickSig(d);
  // closed: the mini bar of a set with tracks; without one the toolbar alone, as there is nothing to name on the decks
  if (sbDecksMin()) return sbMains(sbSet()) ? sbDeckMiniHtml(d) : sbDeckBarHtml(d);
  return `${sbDeckBarHtml(d)}
    ${trans ? sbDeckTransHtml(d) : ''}
    ${sbDeckWavesHtml(d)}
    ${trans ? sbDeckMarksRowsHtml(d) : ''}
    <div class="sbl-dkrow">${sbDeckLineHtml(d, 'a')}${sbDeckMixerHtml(d)}${sbDeckLineHtml(d, 'b')}<div class="sbl-jogs">${sbDeckJogHtml(d, 'a')}${sbDeckJogHtml(d, 'b')}</div></div>
    ${trans ? sbTransRowHtml(d) : ''}`;
}
/** the class of the panel drawn as the mini bar */
const sbDeckMinClass = () => sbDecksMin() && !!sbMains(sbSet());
function sbDeckHtml() {
  return `<section class="sbl-deck${sbDeckMinClass() ? ' min' : ''}" id="sbl-deck" aria-label="${esc(t('setbuilder.deck.title'))}">${sbDeckInner()}</section>`;
}
/** the panel drawn again in its place (added above the columns when it is not there yet) */
function sbDeckPaint() {
  if (SB.deck) sbDeckGrabSettle(SB.deck);   // the canvas that holds a dragged marker is about to go
  const root = document.getElementById('sbl-root');
  if (!SB.shown || !root || root.dataset.state !== 'cols') return;
  sbKeep();
  const field = document.activeElement && document.activeElement.id === 'sbl-tempo' ? document.activeElement : null, typed = field && field.value;
  const el = document.getElementById('sbl-deck');
  if (el) { el.classList.toggle('min', sbDeckMinClass()); el.innerHTML = sbDeckInner(); }
  else root.insertAdjacentHTML('afterbegin', sbDeckHtml());
  sbRestore();
  if (field) { const now = document.getElementById('sbl-tempo'); if (now) now.value = typed; }   // a number being typed stays
  sbDeckDraw();
  sbBadgesPaint();   // the letters of the tracks that are on the decks
}

/* ---------- the waveforms ---------- */
/** the accent colour as #rrggbb (a loop's frame and the overlap's band add their own alpha to it) */
function sbAccent() {
  const c = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return /^#[0-9a-f]{6}$/i.test(c) ? c : '#ff7314';
}
function sbDeckDrawWave(c, d, side, view) {
  const dk = d[side], r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (!r.width || !dk || !dk.wave) return;
  // a new size clears the canvas and makes it anew: only when the element's size changed, else it is cleared
  const cw = Math.round(r.width * dpr), ch = Math.round(r.height * dpr);
  if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; } else c.getContext('2d').clearRect(0, 0, cw, ch);
  const ctx = c.getContext('2d'), W = c.width, H = c.height, zoom = view === 'zoom';
  const span = sbDeckSpan(d, side, view), [from, to] = span, X = ms => sbViewX(ms, span, W);
  const w = zoom && dk.fine ? dk.fine : dk.wave, per = w === dk.fine ? w.step : dk.mix.dur * 1000 / w.n;
  kpBars(ctx, w, from / per, to / per, 0, W, H, false, !zoom);
  const line = (ms, color, width) => { ctx.fillStyle = color; ctx.fillRect(Math.round(X(ms)), 0, Math.max(1, Math.round(width * dpr)), H); };
  const text = (s, x, y, color) => { ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(x, y - 10 * dpr, ctx.measureText(s).width + 6 * dpr, 13 * dpr); ctx.fillStyle = color; ctx.fillText(s, x + 3 * dpr, y); };
  ctx.font = `${Math.round(11 * dpr)}px system-ui, sans-serif`;
  if (zoom) {
    const cols = kcMarkCols();
    for (const l of sbGridLines(dk.mix.grid, sbTempoOf(d, dk), span, r.width, dk.mix.phrase_bar)) line(l.ms, l.kind === 'beat' ? SB_BEAT_LINE : cols[l.kind], l.kind === 'phrase' ? 2 : 1);
  } else {   // the part the close-up shows
    const [a, b] = sbDeckSpan(d, side, 'zoom');
    ctx.fillStyle = 'rgba(255,255,255,.16)';
    ctx.fillRect(Math.round(X(a)), 0, Math.max(2, Math.round(X(b) - X(a))), H);
  }
  for (const cue of dk.mix.cues) {
    if (cue.ms > to || (cue.out || cue.ms) < from) continue;
    const color = kcColor(cue);
    if (cue.out) kpLoopBox(ctx, X(cue.ms), X(cue.out) - X(cue.ms), H, color, dpr, !zoom);
    line(cue.ms, color, zoom ? 2 : 1);
    const pad = cue.kind === 'hot' ? KC_HOT[cue.slot] : 'M';
    text(zoom && cue.comment ? pad + ' ' + cue.comment : pad, Math.round(X(cue.ms)) + 2 * dpr, 11 * dpr, color);
  }
  const point = side === 'a' ? d.out : d.inn;
  if (SB.dtab === 'trans' && d.b && point != null && d.out != null && d.inn != null && d.a.mix && d.b.mix) {
    const accent = sbAccent(), st = sbDeckStretch(d), loop = side === 'a' ? st.a : st.b;
    // the stretch both are heard: on A from where B comes in to the exit, on B from its entry as far as it gets while A sounds
    const band = side === 'a' ? [st.enter, st.out] : [st.inn, sbTransHeard(st, sbDeckClk(d, d.b))];
    if (band[1] > band[0] && band[1] > from && band[0] < to) { ctx.fillStyle = accent + '24'; ctx.fillRect(Math.round(X(band[0])), 0, Math.max(1, Math.round(X(band[1]) - X(band[0]))), H); }
    if (loop) {   // the marker's loop, framed as a cue loop, with how many times it plays
      kpLoopBox(ctx, X(loop.from), X(loop.to) - X(loop.from), H, accent, dpr, !zoom);
      if (zoom) text(t('setbuilder.lap.times', { n: loop.n }), Math.round(X(loop.from)) + 4 * dpr, 41 * dpr, accent);
    }
    if (side === 'a' && st.bars) {   // the place B comes in: a marker of its own, dragged like the others
      line(st.enter, accent, 2);
      if (zoom) {
        const gw = 8 * dpr, gh = 18 * dpr, gx = Math.round(X(st.enter) + dpr - gw / 2), gy = Math.round(H / 2 - gh / 2);
        ctx.fillStyle = accent; ctx.fillRect(gx, gy, gw, gh);
        ctx.fillStyle = 'rgba(13,13,16,.8)';
        ctx.fillRect(gx + Math.round(gw / 2), gy + Math.round(4 * dpr), Math.max(1, Math.round(dpr)), Math.round(gh - 8 * dpr));
        const word = t('setbuilder.lap.mark');
        text(word, Math.round(X(st.enter)) - Math.round(ctx.measureText(word).width) - 10 * dpr, 27 * dpr, accent);
      }
    }
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(1, dpr); ctx.setLineDash([4 * dpr, 3 * dpr]);
    for (const p of dk.mix.points) {
      if (p.ms < from || p.ms > to) continue;
      ctx.beginPath(); ctx.moveTo(X(p.ms), 0); ctx.lineTo(X(p.ms), H); ctx.stroke();
      if (zoom) text(t('setbuilder.mix.' + p.kind), Math.round(X(p.ms)) + 2 * dpr, H - 10 * dpr, 'rgba(255,255,255,.75)');
    }
    ctx.setLineDash([]);
    line(point, accent, 3);
    if (zoom) {   // the handle that says the marker can be dragged: a grip in the middle of the line
      const gw = 10 * dpr, gh = 24 * dpr, gx = Math.round(X(point) + 1.5 * dpr - gw / 2), gy = Math.round(H / 2 - gh / 2);
      ctx.fillStyle = accent; ctx.fillRect(gx, gy, gw, gh);
      ctx.fillStyle = 'rgba(13,13,16,.8)';
      for (const k of [-2, 1]) ctx.fillRect(gx + Math.round(gw / 2 + k * dpr), gy + Math.round(5 * dpr), Math.max(1, Math.round(dpr)), Math.round(gh - 10 * dpr));
    }
    text(t(side === 'a' ? 'setbuilder.mix.out' : 'setbuilder.mix.in'), Math.round(X(point)) + 4 * dpr, (zoom ? 27 : 13) * dpr, accent);
  }
  const g = d.drag, head = g && g.head === side && g.moved ? g.at : sbDeckNow(d, true)[side === 'a' ? 0 : 1];
  if (head != null) {
    line(head, '#ffffff', 1.5);
    // the handle of the play head: a white flag at the top (the markers' is a grip in the accent colour in the middle)
    const hx = Math.round(X(head) + .75 * dpr), hw = (zoom ? 6 : 5) * dpr, hh = (zoom ? 8 : 6) * dpr;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(hx - hw, 0); ctx.lineTo(hx + hw, 0); ctx.lineTo(hx, hh); ctx.closePath(); ctx.fill();
  }
}
function sbDeckDraw() {
  const d = SB.deck;
  if (!d) return;
  for (const c of document.querySelectorAll('#sbl-deck canvas[data-side]')) sbDeckDrawWave(c, d, c.dataset.side, c.dataset.view);
  for (const b of document.querySelectorAll('#sbl-deck .sbl-follow')) b.hidden = sbDeckFollows(d, b.dataset.side);
  sbDeckJogDraw();
}
/** the drift and the sliders' places, written where they are */
function sbDeckPaintLive(d, at) {
  const el = document.getElementById('sbl-drift');
  const drift = d.playing && d.pos ? d.pos.drift : null;
  if (el) el.textContent = drift == null ? '' : t('setbuilder.deck.drift', { ms: I18N.num(Math.abs(drift), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
  for (const c of document.querySelectorAll('#sbl-deck canvas[role=slider]')) {
    const side = c.dataset.side, ms = at[side === 'a' ? 0 : 1], dk = d[side];
    if (ms == null || !dk.mix) continue;
    c.setAttribute('aria-valuenow', Math.floor(Math.max(0, ms) / 1000));
    c.setAttribute('aria-valuetext', sbAt(ms) + sbBarText(dk.mix.grid, ms));
  }
}
/** called on every frame of the page: draws only when a play head (to a quarter of a ms, so that no frame of a 120 Hz
 *  screen is left out), a view or the width has moved */
function sbDeckFrame() {
  const d = SB.deck;
  if (!d || !d.a.mix) return;
  const el = document.getElementById('sbl-deck'), at = sbDeckNow(d, true);
  const key = [el ? el.clientWidth : 0, el ? el.clientHeight : 0, ...at.map(v => v == null ? '' : Math.round(v * 4)), SB.zoom, d.a.center, d.b && d.b.center, d.free].join(':');
  if (key === d.drawn) return;
  d.drawn = key;
  sbDeckDraw();
  if (d.playing) sbDeckPaintLive(d, at);
}
