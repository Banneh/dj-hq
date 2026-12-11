/* Track analysis, suggested cues (loaded after pages/cues.js, which calls the ksug* hooks): "Suggest cues" asks DJ HQ
   for up to three places in the open file (POST /api/track/suggest: intro loop, entry, end loop). Each can be listened
   to, moved by the beat jump's length, added or skipped. Nothing is set until it is added, and an added one is an
   ordinary cue of the draft; the cues the file has are never changed. */

/** cur: the last search, { path, busy, err, list: the suggestions not skipped }; null while the card is closed */
const SUG = { cur: null };
/** the beats of each suggested loop */
const KSUG_BEATS = { intro: 16, out: 128 };
/** a cue this close (ms) in both ends is the suggested one already */
const KSUG_SAME = 30;

/** the card of the open file, null while there is none */
const ksugShown = () => SUG.cur && SUG.cur.path === KC.path ? SUG.cur : null;
function ksugDrop() { SUG.cur = null; }
/** the card's button that has the focus, as what it does and its row's place (-1: in the header); null: none has */
function ksugFocused() {
  const el = document.activeElement, b = el && el.closest && el.closest('.ksug [data-sa]');
  return b ? { act: b.dataset.sa, at: [...KP.cueEl.querySelectorAll('.ksug-row')].indexOf(b.closest('.ksug-row')) } : null;
}
/** the focus after a redraw that may have taken the button `was` away: the same button of the row now in its place,
 *  else of the last row, else the card's close button, else Suggest cues */
function ksugRefocus(was) {
  if (!was) return;
  const box = KP.cueEl, rows = was.at < 0 ? [] : [...box.querySelectorAll('.ksug-row')];
  const el = [rows[was.at], rows[rows.length - 1]].map(r => r && r.querySelector(`[data-sa="${was.act}"]`))
    .concat(box.querySelector('.ksug [data-sa="close"]'), box.querySelector('#kc-suggest'))
    .find(e => e && !e.disabled && e.getClientRects().length);
  if (el) el.focus({ preventScroll: true });
}
async function ksugAsk() {
  if (!kcReady()) return;
  const had = !!document.activeElement && document.activeElement.id === 'kc-suggest';
  const cur = SUG.cur = { path: KC.path, busy: true, err: '', list: [] };
  kcRender(); kpDraw();
  try {
    const r = await api('/api/track/suggest', { path: cur.path });
    if (SUG.cur !== cur) return;   // closed, asked again, or the grid changed meanwhile
    cur.list = r.suggestions || [];
  } catch (e) {
    if (SUG.cur !== cur) return;
    cur.err = e;
  }
  cur.busy = false;
  kcRender(); kpDraw();
  // the button was off while the search ran: the focus goes back to it, unless it is on something else by now
  if (had && ksugShown() === cur && (!document.activeElement || document.activeElement === document.body)) {
    const b = KP.cueEl.querySelector('#kc-suggest');
    if (b) b.focus({ preventScroll: true });
  }
}
/** what each suggestion would add, in list order: its hot cue on the next free pad (`slot`, null: not needed or no pad)
 *  and, for the end loop, a memory loop (`mem`; `auto` while the track has no auto loop). One with nothing left to add
 *  is left out. */
function ksugPlan() {
  const cur = ksugShown(); if (!cur) return [];
  const free = KC_HOT.map((_, i) => i).filter(i => !KC.cues.some(c => c.kind === 'hot' && c.slot === i));
  let mems = KC.cues.filter(c => c.kind === 'memory').length;
  const auto = !KC.cues.some(c => c.active && c.out);
  const rows = [];
  for (const s of cur.list) {
    const has = kind => KC.cues.some(c => c.kind === kind && !!c.out === (s.out != null) && Math.abs(c.ms - s.ms) <= KSUG_SAME
      && (s.out == null || Math.abs(c.out - s.out) <= KSUG_SAME));
    const wantHot = !has('hot'), wantMem = s.id === 'out' && !has('memory');
    if (!wantHot && !wantMem) continue;
    const slot = wantHot && free.length ? free.shift() : null;
    const mem = wantMem && mems < KC_MEM_MAX;
    if (mem) mems++;
    rows.push({ s, slot, mem, auto: mem && auto });
  }
  return rows;
}
const ksugCan = r => r.slot != null || r.mem;
const ksugColor = r => kcColor(r.slot != null ? { kind: 'hot', slot: r.slot, out: r.s.out } : { kind: 'memory', out: r.s.out });
/** where a suggestion moved by `beats` would be; null when that leaves the track (or the grid is not there yet) */
function ksugMoved(s, beats) {
  if (!kcGrid()) return null;
  if (kcBeatsFrom(s.ms, beats) < -KSUG_SAME) return null;   // kcSnap would stop at the start, short of the jump
  // on a beat, or on the jump's own step when it is shorter than one
  const res = Math.min(1, KC.jump), ms = Math.round(kcSnap(kcBeatsFrom(s.ms, beats), res));
  const out = s.out == null ? null : Math.round(kcSnap(kcBeatsFrom(ms, KSUG_BEATS[s.id]), res));
  const dur = KP.wavePath === KC.path && KP.wave && KP.wave.dur ? KP.wave.dur * 1000 : null;
  return dur == null || (out ?? ms) > dur ? null : { ms, out };
}
function ksugMove(id, beats) {
  const cur = ksugShown(), s = cur && cur.list.find(x => x.id === id);
  const to = s && ksugMoved(s, beats);
  if (!to) return;
  Object.assign(s, to);
  kcRender(); kpDraw();
}
/** the suggestions of `ids` become cues of the draft, on the pads their rows name; one edit for all of them */
function ksugAdd(ids) {
  if (!ksugShown() || !kcReady()) return;
  const rows = ksugPlan().filter(r => ids.includes(r.s.id) && ksugCan(r));
  if (!rows.length) return;
  const was = ksugFocused();
  for (const { s, slot, mem, auto } of rows) {
    const comment = t('keys.sug.note.' + s.id);
    if (slot != null) KC.cues.push({ kind: 'hot', slot, ms: s.ms, out: s.out, comment });
    if (mem) KC.cues.push({ kind: 'memory', ms: s.ms, out: s.out, comment, ...(auto ? { active: true } : {}) });
  }
  kcChanged();
  ksugRefocus(was);
}
/** Listen: the file plays from the suggestion (a loop plays round). A file the player does not hold, or whose length it
 *  has not read yet, is loaded first and goes there once it has: nothing then if another file was opened meanwhile or
 *  the suggestion is gone */
function ksugListen(id) {
  const cur = ksugShown(), find = () => cur && cur.list.find(x => x.id === id);
  if (!find()) return;
  const go = a => { const s = find(); kcGo({ ms: s.ms, out: s.out }); if (a.paused) togglePlay(); };
  if (!kpAudio()) kpToggle();
  const a = kpAudio(); if (!a) return;
  if (isFinite(a.duration) && a.duration > 0) return go(a);   // plSeekTo needs the length
  const load = PLAYER.since;   // changes with every file the player loads
  a.addEventListener('loadedmetadata', () => {
    if (PLAYER.since === load && KSEL === cur.path && kpAudio() === a && ksugShown() === cur && find()) go(a);
  }, { once: true });
}
function ksugSkip(id) {
  const cur = ksugShown(); if (!cur) return;
  const was = ksugFocused();
  cur.list = cur.list.filter(x => x.id !== id);
  if (!ksugPlan().length) ksugDrop();
  kcRender(); kpDraw();
  ksugRefocus(was);
}
function ksugClose() {
  const was = ksugFocused();
  ksugDrop(); kcRender(); kpDraw();
  ksugRefocus(was);
}

/** the end of the hot cue card's header */
function ksugBtn() {
  const cur = ksugShown();
  return `<span class="spacer"></span><button class="btn btn-sm" id="kc-suggest" title="${esc(t('keys.sug.btnTip'))}"${KC.loading || (cur && cur.busy) ? ' disabled' : ''}>${icon('wand')}${esc(t('keys.sug.btn'))}</button>`;
}
/** where a row's cues go, in words */
function ksugTo(r) {
  if (!ksugCan(r)) return t('keys.sug.full');
  const l = r.slot != null ? KC_HOT[r.slot] : '';
  if (!r.mem) return t('keys.sug.to.hot', { l });
  if (r.slot == null) return t(r.auto ? 'keys.sug.to.memAuto' : 'keys.sug.to.mem');
  return t(r.auto ? 'keys.sug.to.bothAuto' : 'keys.sug.to.both', { l });
}
function ksugRow(r) {
  const s = r.s, id = s.id;
  const btn = (act, label, body, off, cls = '', iconOnly = false) => `<button class="btn btn-sm${cls}" data-sa="${act}" data-sid="${id}"`
    + `${iconOnly ? ` title="${esc(label)}" aria-label="${esc(label)}"` : ''}${off ? ' disabled' : ''}>${body}</button>`;
  const time = s.out == null ? kcTime(s.ms) : t('keys.sug.range', { from: kcTime(s.ms), to: kcTime(s.out) });
  const len = kcJumpText(KC.jump);
  return `<div class="ksug-row">
    <span class="ksug-what"><i class="kc-sq" style="--c:${ksugColor(r)}"></i><b>${esc(t('keys.sug.name.' + id))}</b><span class="tnum ksug-time">${esc(time)}</span><span class="faint">${esc(ksugTo(r))}</span></span>
    <span class="ksug-acts"><span class="kc-seg">${btn('earlier', t('keys.sug.earlier', { len }), icon('arrowLeft'), !ksugMoved(s, -KC.jump), ' btn-icon', true)}${btn('later', t('keys.sug.later', { len }), icon('arrowRight'), !ksugMoved(s, KC.jump), ' btn-icon', true)}</span>
      ${btn('listen', '', icon('play') + esc(t('keys.sug.listen')), false)}
      ${btn('add', '', icon('plus') + esc(t('keys.sug.add')), !ksugCan(r))}
      ${btn('skip', t('keys.sug.skip'), icon('x'), false, ' btn-icon btn-ghost', true)}</span>
  </div>`;
}
function ksugCard() {
  const cur = ksugShown(); if (!cur) return '';
  const rows = cur.busy || cur.err ? [] : ksugPlan();
  const say = cur.busy ? spin(t('keys.sug.busy')) : cur.err ? esc(errText(cur.err)) : !cur.list.length ? esc(t('keys.sug.none')) : !rows.length ? esc(t('keys.sug.have')) : '';
  return `<section class="card kc-card kc-p-cue ksug">
    <div class="kc-h"><b>${esc(t('keys.sug.title'))}</b><span class="faint kc-hint">${esc(t('keys.sug.hint'))}</span><span class="spacer"></span>
      ${rows.filter(ksugCan).length > 1 ? `<button class="btn btn-sm" data-sa="all" data-sid="">${icon('plus')}${esc(t('keys.sug.all'))}</button>` : ''}
      <button class="btn btn-sm btn-icon btn-ghost" data-sa="close" data-sid="" title="${esc(t('keys.sug.close'))}" aria-label="${esc(t('keys.sug.close'))}">${icon('x')}</button></div>
    ${say ? `<div class="ksug-state${cur.err ? ' err' : ''}" role="status">${say}</div>` : rows.map(ksugRow).join('')}
  </section>`;
}
function ksugBind(box) {
  const ask = box.querySelector('#kc-suggest'); if (ask) ask.onclick = ksugAsk;
  box.querySelectorAll('.ksug [data-sa]').forEach(b => { b.onclick = () => {
    const act = b.dataset.sa, id = b.dataset.sid;
    if (act === 'close') ksugClose();
    else if (act === 'all') ksugAdd(ksugPlan().map(r => r.s.id));
    else if (act === 'add') ksugAdd([id]);
    else if (act === 'listen') ksugListen(id);
    else if (act === 'skip') ksugSkip(id);
    else ksugMove(id, act === 'earlier' ? -KC.jump : KC.jump);
  }; });
}
/** the suggestions on both waveforms, half as strong as the cues: loops as loops, a point as a dashed line */
function ksugDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  if (!ksugShown() || (typeof kpTabNow === 'function' && kpTabNow() !== 'cue') || kcPart() !== 'cue') return;
  const dpr = window.devicePixelRatio || 1, x = ms => DW / 2 + (ms - atMs) / span * DW;
  oc.save(); dc.save();
  oc.globalAlpha = dc.globalAlpha = .5;
  for (const r of ksugPlan()) {
    const s = r.s, col = ksugColor(r);
    if (s.out != null) {
      kpLoopBox(dc, x(s.ms), (s.out - s.ms) / span * DW, DH, col, dpr);
      kpLoopBox(oc, W * s.ms / durMs, Math.max(2, W * (s.out - s.ms) / durMs), H, col, dpr, true);
      continue;
    }
    for (const [ctx, px, h, lw] of [[dc, x(s.ms), DH, 2], [oc, W * s.ms / durMs, H, 1]]) {
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, Math.round(lw * dpr)); ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
  }
  oc.restore(); dc.restore();
}
