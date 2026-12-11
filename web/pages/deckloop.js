/* Track analysis, the gapless loop (loaded after pages/phrases.js). An <audio> element can't repeat a part of a file
   without a gap, so while a loop plays the sound comes from the decoded file through Web Audio, where a buffer source
   repeats it to the sample. The element runs along silently (volume 0) and stays what says whether the file plays;
   it takes the sound back on pause, on a jump out of the loop, on another file and on leaving the page.
   A file longer than 20 minutes (or one that can't be decoded) loops the old way, by seeking the element (kpLoop). */

/** path / buf: the one file kept decoded; busy: the path being read; none: a path that loops the old way;
 *  on: the segment that sounds (dlSeg's, with its file, loop and length), null while the element sounds;
 *  out: the gain every segment goes through; seen: the file open on Grid & cues and since when */
const DL = { path: '', buf: null, busy: '', none: '', on: null, out: null, seen: null };
/** seconds: the longest file decoded, a segment's fade, how far ahead a segment starts (the first one, later ones),
 *  when the element goes silent after the first, and how far it may stray before it is put back */
const DL_MAX_S = 20 * 60, DL_FADE = .008, DL_AHEAD = .03, DL_LEAD = .01, DL_HUSH = .04, DL_STRAY = .25;
/** ms a file is open on Grid & cues before it is decoded (a loop set sooner decodes it at once) */
const DL_WAIT = 1000;

async function dlLoad(path) {
  if (!path || DL.busy === path || DL.none === path || (DL.buf && DL.path === path)) return;
  DL.busy = path; DL.buf = null; DL.path = '';
  try {
    const a = kpAudio();
    if (a && a.duration > DL_MAX_S) throw new Error('too long');   // not even read
    const r = await fetch('/api/file?path=' + encodeURIComponent(path));
    if (!r.ok) throw new Error('not read');
    const buf = await kpAC().decodeAudioData(await r.arrayBuffer());
    if (DL.busy !== path) return;   // another file meanwhile, or the page is left
    if (buf.duration > DL_MAX_S) throw new Error('too long');
    DL.buf = buf; DL.path = path;
  } catch {
    if (DL.busy !== path) return;
    DL.none = path;
  }
  DL.busy = '';
}

/* ---------- one segment: these take any context (the tests render them offline) ---------- */
/** `sec` at a whole frame of `sr` */
const dlFrame = (sec, sr) => Math.round(sec * sr) / sr;
/** `buf` from `off` seconds, started at the context's time `T` with a short fade in; with a `loop` {from, to} that
 *  `off` has not passed, it repeats that part to the sample */
function dlSeg(ctx, out, buf, off, loop, T) {
  const sr = buf.sampleRate, src = ctx.createBufferSource(), gain = ctx.createGain();
  off = dlFrame(off, sr);
  src.buffer = buf;
  let round = null;
  if (loop && off < loop.to) {
    round = { from: dlFrame(loop.from, sr), to: Math.min(dlFrame(loop.to, sr), buf.length / sr) };
    src.loop = true; src.loopStart = round.from; src.loopEnd = round.to;
  }
  gain.gain.setValueAtTime(0, T); gain.gain.linearRampToValueAtTime(1, T + DL_FADE);
  src.connect(gain); gain.connect(out);
  src.start(T, off);
  return { src, gain, t0: T, off, loop: round };
}
/** fade a segment out from `T` and stop it */
function dlEnd(seg, T) {
  const g = seg.gain.gain, level = Math.max(0, Math.min(1, (T - seg.t0) / DL_FADE));   // still fading in: from there
  g.cancelScheduledValues(T); g.setValueAtTime(level, T); g.linearRampToValueAtTime(0, T + DL_FADE);
  seg.src.stop(T + .02);
}
/** where in the file a segment is at the context's time `t` (seconds) */
function dlPos(seg, t) {
  const p = seg.off + Math.max(0, t - seg.t0), L = seg.loop;
  return L && p >= L.to ? L.from + (p - L.from) % (L.to - L.from) : p;
}

/* ---------- the deck ---------- */
const dlOn = () => !!DL.on && DL.on.path === PLAYER.path;
/** the position heard now, seconds (only while dlOn) */
const dlAt = () => Math.min(DL.on.dur, dlPos(DL.on, KP.ac.currentTime - (KP.ac.outputLatency || 0)));
/** KP.loop as dlSeg takes it */
const dlSpan = L => L ? { from: L.from, to: L.from + L.len } : null;
/** a loop's place in whole frames: when it changes, a new segment starts */
const dlKey = (L, sr) => L ? Math.round(L.from * sr) + ':' + Math.round(L.len * sr) : '';

function dlMute() { if (DL.out && PLAYER.audio) DL.out.gain.value = PLAYER.audio.muted ? 0 : 1; }
/** the one gain to the speakers (not the piano's compressor); the element's events are heard from the first time on,
 *  since the deck's frames stop while the window is hidden */
function dlOut(ctx) {
  if (!DL.out) {
    DL.out = ctx.createGain(); DL.out.connect(ctx.destination);
    const a = PLAYER.audio;
    a.addEventListener('volumechange', dlMute);
    a.addEventListener('pause', () => { if (a.paused) dlStop(true); });
    a.addEventListener('emptied', () => dlStop());
    a.addEventListener('timeupdate', dlSync);
  }
  dlMute();
  return DL.out;
}
/** the next segment: from `off` in the open file with `loop` {from, to} (null: straight on), at the context's time `T` */
function dlPlay(off, loop, T) {
  const ctx = kpAC(), at = dlFrame(T, ctx.sampleRate);
  if (DL.on) dlEnd(DL.on, at);
  DL.on = { ...dlSeg(ctx, dlOut(ctx), DL.buf, off, loop, at), path: DL.path, dur: DL.buf.duration, key: dlKey(KP.loop, DL.buf.sampleRate) };
}
/** the sound goes back to the element; `sync` (pause, leaving the page) puts it where the loop was heard */
function dlStop(sync) {
  const on = DL.on, a = PLAYER.audio; if (!on) return;
  const at = dlAt();
  DL.on = null;
  dlEnd(on, KP.ac.currentTime);
  if (!a) return;
  if (sync && on.path === PLAYER.path && Math.abs(a.currentTime - at) < 1) a.currentTime = at;
  a.volume = 1;
}
/** the silent element runs along: put back when it has strayed (it plays on past the loop's end). Not while it still
 *  sounds, in the moment after the first segment is asked for */
function dlSync() {
  const a = PLAYER.audio;
  if (!dlOn() || a.volume > 0 || a.paused || a.seeking) return;
  const at = dlAt();
  if (Math.abs(a.currentTime - at) > DL_STRAY) a.currentTime = at;
}
/** first in every frame of the deck: decode the open file in time, take over when a loop plays, follow its changes */
function dlTick() {
  const a = kpAudio();
  if (DL.on) {
    if (!a || !dlOn()) return dlStop();
    if (a.paused) return dlStop(true);
    if (KP.ac.state !== 'running') return dlStop();
    const L = KP.loop;
    if (dlKey(L, DL.buf.sampleRate) !== DL.on.key) {
      const T = KP.ac.currentTime + DL_LEAD;
      let p = dlPos(DL.on, T);
      if (L && p >= L.from + L.len) p = L.from + (p - L.from) % L.len;   // a shorter loop: the same place in it
      dlPlay(p, dlSpan(L), T);
    }
    return dlSync();
  }
  if (!a) { DL.seen = null; return; }
  const now = performance.now(), cue = kpTabNow() === 'cue';
  if (!cue || !DL.seen || DL.seen.path !== KSEL) DL.seen = { path: KSEL, at: now };
  const L = KP.loop;
  if (L || (cue && now - DL.seen.at >= DL_WAIT)) dlLoad(KSEL);
  if (!L || a.paused || a.seeking || !DL.buf || DL.path !== KSEL) return;
  const ct = a.currentTime;
  if (ct < L.from || ct >= L.from + L.len) return;
  const ctx = kpAC(); if (ctx.state !== 'running') return;
  // where the element will be when the new sound is heard
  let off = ct + DL_AHEAD + (ctx.outputLatency || 0);
  if (off >= L.from + L.len) off = L.from + (off - L.from) % L.len;
  dlPlay(off, dlSpan(L), ctx.currentTime + DL_AHEAD);
  setTimeout(() => { if (DL.on) a.volume = 0; }, DL_HUSH * 1000);
}
/** a jump of the play head, before the element's own: into the playing loop the sound goes there at once, anywhere
 *  else the element takes it */
function dlSeek(secs) {
  const a = kpAudio(), L = KP.loop;
  if (a && L && !a.paused && DL.buf && DL.path === KSEL && secs >= L.from - .001 && secs < L.from + L.len && kpAC().state === 'running') {
    dlPlay(secs, dlSpan(L), KP.ac.currentTime + DL_LEAD);
    a.volume = 0;
  } else dlStop();
}
/** leaving the page: the element plays on, and the decoded file is let go */
function dlHide() {
  dlStop(true);
  DL.buf = null; DL.path = ''; DL.busy = ''; DL.seen = null;
}
