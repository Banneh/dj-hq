/* Track analysis, the cue part (loaded after pages/keys.js): hot cues A–H and memory cues (each may
   be a loop), the beat grid (rekordbox's from its analysis, else DJ HQ's guess or one set by hand),
   quantize, beat loops, beat jump and their keys, drawn on the deck's waveform.
   DJ HQ keeps a file's cues as a draft (POST /api/track/cues) until they are saved into rekordbox's
   database (/api/track/rb-write: rekordbox closed, master.db backed up, Undo) or exported as a
   rekordbox xml (/api/track/xml). The grid DJ HQ guessed or one set by hand goes into the xml as
   TEMPO for files rekordbox has not analysed; rekordbox's own grids are only read. */

const KC_HOT = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const KC_COL = ['#28d24a', '#ff3d8b', '#3b82ff', '#ff9a1f', '#b76bff', '#19d3e6', '#f2d024', '#ff4d4d'];
const KC_MEM = '#e8373c';
const KC_JUMPS = [1, 2, 4, 8, 16, 32];
const KC_LOOPS = [.25, .5, 1, 2, 4, 8, 16, 32];
const KC_QRES = [.25, .5, 1, 4];   // a quarter beat, half a beat, a beat, a bar
/** KC: the open file's cue state. quant / qres / jump / loopBeats are remembered for the session. */
const KC = { path: null, cues: [], rb: null, hand: null, auto: null, loading: false, saved: '[]',
  quant: true, qres: 1, jump: 4, loopBeats: 4, timer: null, grid: false };

/* ---------- the grid ---------- */
/** the grid used: rekordbox's beats, a hand-set one, or DJ HQ's guess; null when none yet */
function kcGrid() {
  if (KC.rb && KC.rb.grid && KC.rb.grid.length > 1) return { src: 'rb', beats: KC.rb.grid, bpm: KC.rb.grid[0].bpm };
  const g = KC.hand || KC.auto;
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
    return { ms: b[lo].ms, len, n: b[lo].n };
  }
  const len = 60000 / g.bpm, k = Math.floor((ms - g.ms) / len);
  return { ms: g.ms + k * len, len, n: ((k % 4) + 4) % 4 + 1 };
}
/** `ms` moved to the nearest step of the quantize grid (res in beats; 4 = the bar) */
function kcSnap(ms, res = KC.qres) {
  const b = kcBeatAt(ms); if (!b) return ms;
  if (res >= 4) {   // the nearest first beat of a bar
    const start = b.ms - (b.n - 1) * b.len, bar = 4 * b.len;
    return Math.max(0, ms - start < bar / 2 ? start : start + bar);
  }
  const step = b.len * res, k = Math.round((ms - b.ms) / step);
  return Math.max(0, b.ms + k * step);
}
const kcQ = ms => KC.quant ? kcSnap(ms) : ms;
/** `beats` beats after `ms` (before when negative), along the grid */
function kcBeatsFrom(ms, beats) { const b = kcBeatAt(ms); return ms + beats * (b ? b.len : 500); }

/* ---------- loading and keeping ---------- */
async function kcLoad(p) {
  KC.path = p; KC.cues = []; KC.rb = null; KC.hand = null; KC.loading = true; kcRender();
  try {
    const r = await api('/api/track', { path: p });
    if (KC.path !== p) return;
    KC.rb = r.rb; KC.hand = r.grid;
    KC.cues = r.cues ? r.cues : (r.rb && r.rb.cues || []).map(c => ({ ...c }));
    KC.saved = JSON.stringify(r.cues || []);
  } catch (e) { if (KC.path === p) KC.rb = { error: e.code || 'rb_db_unreadable', cues: [] }; }
  if (KC.path === p) { KC.loading = false; kcRender(); kpDraw(); }
}
/** keep the draft in DJ HQ (debounced) */
function kcKeep() {
  clearTimeout(KC.timer);
  const p = KC.path, cues = KC.cues.map(c => ({ ...c }));
  KC.timer = setTimeout(() => api('/api/track/cues', { path: p, cues }).then(() => { KC.saved = JSON.stringify(cues); }).catch(e => toast(errText(e), true)), 400);
}
const kcSort = () => KC.cues.sort((a, b) => a.ms - b.ms);
function kcChanged() { kcSort(); kcKeep(); kcRender(); kpDraw(); }
const kcNow = () => { const a = kpAudio(); return a ? a.currentTime * 1000 : 0; };
const kcRbSame = () => !!(KC.rb && KC.rb.in_rb) && JSON.stringify(kcNorm(KC.cues)) === JSON.stringify(kcNorm(KC.rb.cues || []));
const kcNorm = l => l.map(c => [c.kind, c.kind === 'hot' ? c.slot : -1, Math.round(c.ms), c.out ? Math.round(c.out) : 0]).sort((a, b) => a[2] - b[2] || a[1] - b[1]);

/* ---------- actions ---------- */
/** the active loop as a cue's out point (ms), when one plays */
const kcLoopOut = from => KP.loop ? Math.round(from + KP.loop.len * 1000) : null;
function kcHot(i) {
  if (!KSEL || !kpAudio()) { if (KSEL) kpToggle(); return; }
  const c = KC.cues.find(x => x.kind === 'hot' && x.slot === i);
  if (c) { kcGo(c); return; }
  const ms = Math.round(KP.loop ? KP.loop.from * 1000 : kcQ(kcNow()));
  KC.cues.push({ kind: 'hot', slot: i, ms, out: kcLoopOut(ms) });
  kcChanged();
}
function kcGo(c) {
  if (c.out) KP.loop = { from: c.ms / 1000, len: (c.out - c.ms) / 1000, beats: -1 };
  plSeekTo(c.ms / 1000);
  kpDeck(); kpDraw();
}
function kcMemory() {
  if (!KSEL || !kpAudio()) return;
  const ms = Math.round(KP.loop ? KP.loop.from * 1000 : kcQ(kcNow()));
  if (KC.cues.some(c => c.kind === 'memory' && Math.abs(c.ms - ms) < 5)) return;
  KC.cues.push({ kind: 'memory', ms, out: kcLoopOut(ms) });
  kcChanged();
}
function kcDel(i) { KC.cues.splice(i, 1); kcChanged(); }
function kcDelHot(slot) { const i = KC.cues.findIndex(c => c.kind === 'hot' && c.slot === slot); if (i >= 0) kcDel(i); }
function kcJump(dir) {
  const a = kpAudio(); if (!a) return;
  const to = Math.max(0, kcBeatsFrom(kcNow(), dir * KC.jump));
  if (KP.loop) KP.loop.from = Math.max(0, KP.loop.from + (to - kcNow()) / 1000);
  plSeekTo(to / 1000); kpDraw();
}
function kcJumpSize(d) { const i = KC_JUMPS.indexOf(KC.jump); KC.jump = KC_JUMPS[Math.max(0, Math.min(KC_JUMPS.length - 1, i + d))]; kcRender(); }
/** a loop of KC.loopBeats beats from the (quantized) play head; again: off */
function kcLoop() {
  const a = kpAudio(); if (!a) { if (KSEL) kpToggle(); return; }
  if (KP.loop) { KP.loop = null; kpDeck(); kcRender(); kpDraw(); return; }
  const from = kcGrid() ? kcQ(kcNow()) : kcNow(), to = kcGrid() ? kcBeatsFrom(from, KC.loopBeats) : from + 8000;
  KP.loop = { from: from / 1000, len: (to - from) / 1000, beats: kcGrid() ? KC.loopBeats : null };
  kpDeck(); kcRender(); kpDraw();
}
function kcLoopSize(d) {
  const i = KC_LOOPS.indexOf(KC.loopBeats); KC.loopBeats = KC_LOOPS[Math.max(0, Math.min(KC_LOOPS.length - 1, i + d))];
  if (KP.loop && kcGrid()) { const from = KP.loop.from * 1000; KP.loop.len = (kcBeatsFrom(from, KC.loopBeats) - from) / 1000; KP.loop.beats = KC.loopBeats; }
  kcRender(); kpDraw();
}

/* the grid by hand (files rekordbox has no grid of) */
async function kcSetGrid(g) {
  const p = KC.path; if (!p) return;
  KC.hand = g; kcRender(); kpDraw();
  try { await api('/api/track/grid', { path: p, grid: g }); } catch (e) { toast(errText(e), true); }
}
function kcGridEdit(op) {
  const g = kcGrid(); if (!g || g.src === 'rb') return;
  const base = { bpm: g.bpm, ms: g.ms };
  if (op === 'x2') base.bpm = Math.min(300, base.bpm * 2);
  else if (op === 'half') base.bpm = Math.max(40, base.bpm / 2);
  else if (op === 'one') base.ms = Math.round(kcNow());
  else if (op === 'left') base.ms -= 5;
  else if (op === 'right') base.ms += 5;
  else if (op === 'reset') { kcSetGrid(null); return; }
  kcSetGrid({ bpm: Math.round(base.bpm * 100) / 100, ms: base.ms });
}
function kcGridBpm(v) {
  const bpm = parseFloat(String(v).replace(',', '.')), g = kcGrid();
  if (!(bpm >= 40 && bpm <= 300) || !g || g.src === 'rb') { kcRender(); return; }
  kcSetGrid({ bpm: Math.round(bpm * 100) / 100, ms: g.ms });
}

/* saving */
async function kcToRb() {
  const p = KC.path; if (!p) return;
  const btn = $('#kc-rb'); if (btn) btn.disabled = true;
  try {
    const r = await api('/api/track/rb-write', { path: p, cues: KC.cues });
    if (r.unchanged) toast(t('keys.cue.rbSame'));
    else {
      const refs = r.undo;
      toast(t('keys.cue.rbSaved', { n: r.written }) + (r.backup ? ' ' + t('keys.cue.rbBackup') : ''), false, 0,
        refs && refs.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(refs); kcLoad(p); } } : null);
    }
    await kcLoad(p);
  } catch (e) { toast(errText(e), true); if (btn) btn.disabled = false; }
}
function kcFromRb() { if (!KC.rb || !KC.rb.in_rb) return; KC.cues = (KC.rb.cues || []).map(c => ({ ...c })); kcChanged(); }
async function kcXml(all) {
  try {
    clearTimeout(KC.timer);
    if (KC.path) await api('/api/track/cues', { path: KC.path, cues: KC.cues });
    const g = kcGrid(), grids = g && g.src !== 'rb' && KC.path ? { [KC.path]: { bpm: g.bpm, ms: g.ms } } : {};
    const r = await api('/api/track/xml', { paths: all ? [] : [KC.path], grids });
    const show = revealItem(r.path);
    toast(t('keys.cue.xmlSaved', { n: r.tracks }), false, 0, show);
  } catch (e) { toast(errText(e), true); }
}

/* ---------- the panel under the transport ---------- */
const kcTime = ms => { const s = ms / 1000, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };
const kcLen = beats => beats < 1 ? '1/' + (1 / beats) : String(beats);
function kcRender() {
  const box = typeof kq === 'function' && kq('#kc');
  if (!box) return;
  if (!KSEL) { box.innerHTML = ''; return; }
  const g = kcGrid(), rb = KC.rb || {}, hot = i => KC.cues.find(c => c.kind === 'hot' && c.slot === i);
  const pads = KC_HOT.map((L, i) => { const c = hot(i);
    return `<button class="kc-pad${c ? ' set' : ''}" style="--c:${KC_COL[i]}" data-hot="${i}" title="${esc(t(c ? 'keys.cue.padSet' : 'keys.cue.padEmpty', { l: L, n: i + 1 }))}">
      <b>${L}</b><span class="tnum">${c ? kcTime(c.ms) + (c.out ? ' ⟲' : '') : '—'}</span>${c ? `<i data-delhot="${i}" title="${esc(t('keys.cue.del'))}">×</i>` : ''}</button>`; }).join('');
  const mems = KC.cues.map((c, i) => c.kind !== 'memory' ? '' :
    `<span class="kc-mem" data-go="${i}" title="${esc(t('keys.cue.memGo'))}"><i></i><span class="tnum">${kcTime(c.ms)}${c.out ? ' ⟲ ' + kcTime(c.out) : ''}</span><b data-del="${i}" title="${esc(t('keys.cue.del'))}">×</b></span>`).join('');
  const src = g ? t('keys.grid.src.' + g.src) : t('keys.grid.none');
  const loopOn = !!KP.loop;
  const rbState = KC.loading ? t('keys.cue.loading') : rb.error ? errText({ code: rb.error, message: rb.error })
    : !rb.in_rb ? t('keys.cue.notInRb') : kcRbSame() ? t('keys.cue.rbIs') : t('keys.cue.rbDiff', { n: (rb.cues || []).length });
  box.innerHTML = `
    <div class="kc-pads">${pads}</div>
    <div class="kc-row">
      <button class="btn btn-sm" id="kc-mem" title="${esc(t('keys.cue.memTip'))}">${icon('plus')}${esc(t('keys.cue.mem'))}</button>
      <span class="kc-grp" title="${esc(t('keys.cue.loopTip'))}"><button class="btn btn-sm${loopOn ? ' on' : ''}" id="kc-loop">${icon('refresh')}${esc(t('keys.cue.loop'))}</button><button class="btn btn-sm btn-icon" id="kc-lh">−</button><span class="kc-v tnum">${kcLen(KC.loopBeats)}</span><button class="btn btn-sm btn-icon" id="kc-ld">+</button></span>
      <span class="kc-grp" title="${esc(t('keys.cue.jumpTip'))}"><button class="btn btn-sm btn-icon" id="kc-jb">${icon('arrowLeft')}</button><span class="kc-v tnum">${KC.jump}</span><button class="btn btn-sm btn-icon" id="kc-jf">${icon('arrowRight')}</button></span>
      <span class="kc-grp" title="${esc(t('keys.cue.quantTip'))}"><button class="btn btn-sm${KC.quant ? ' on' : ''}" id="kc-q">${esc(t('keys.cue.quant'))}</button><div class="select-wrap kc-sel"><select id="kc-qres" aria-label="${esc(t('keys.cue.quantRes'))}">${KC_QRES.map(r => `<option value="${r}"${r === KC.qres ? ' selected' : ''}>${esc(t('keys.cue.res.' + String(r).replace('.', '_')))}</option>`).join('')}</select></div></span>
      <span class="spacer"></span>
      <button class="btn btn-sm${KC.grid ? ' on' : ''}" id="kc-gridb" title="${esc(t('keys.grid.tip'))}">${esc(t('keys.grid.label'))}: <b class="tnum">${g ? g.bpm.toFixed(2) : '—'}</b> <span class="faint">${esc(src)}</span></button>
    </div>
    ${KC.grid ? `<div class="kc-row kc-gridrow">${g && g.src === 'rb' ? `<span class="faint">${esc(t('keys.grid.rbHint'))}</span>` : g ? `
      <label class="kc-bpm">BPM <input id="kc-bpm" class="input tnum" value="${g.bpm.toFixed(2)}" inputmode="decimal"></label>
      <button class="btn btn-sm" data-g="half">÷2</button><button class="btn btn-sm" data-g="x2">×2</button>
      <button class="btn btn-sm" data-g="one" title="${esc(t('keys.grid.oneTip'))}">${esc(t('keys.grid.one'))}</button>
      <button class="btn btn-sm btn-icon" data-g="left" title="${esc(t('keys.grid.nudge'))}">${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" data-g="right" title="${esc(t('keys.grid.nudge'))}">${icon('arrowRight')}</button>
      ${g.src === 'hand' ? `<button class="btn btn-sm btn-ghost" data-g="reset">${esc(t('keys.grid.reset'))}</button>` : ''}
      <span class="faint kc-ghint">${esc(t('keys.grid.handHint'))}</span>` : `<span class="faint">${esc(t('keys.grid.wait'))}</span>`}</div>` : ''}
    ${mems ? `<div class="kc-mems">${mems}</div>` : ''}
    <div class="kc-row kc-save">
      <span class="faint kc-state">${esc(rbState)}</span>
      <span class="spacer"></span>
      ${rb.in_rb && !kcRbSame() && (rb.cues || []).length ? `<button class="btn btn-sm btn-ghost" id="kc-fromrb" title="${esc(t('keys.cue.fromRbTip'))}">${esc(t('keys.cue.fromRb'))}</button>` : ''}
      <button class="btn btn-sm" id="kc-xml" title="${esc(t('keys.cue.xmlTip'))}">${icon('download')}${esc(t('keys.cue.xml'))}</button>
      ${rb.in_rb ? `<button class="btn btn-sm btn-primary" id="kc-rb" title="${esc(t('keys.cue.rbTip'))}"${kcRbSame() ? ' disabled' : ''}>${icon('check')}${esc(t('keys.cue.rb'))}</button>` : ''}
    </div>`;
  const q = s => box.querySelector(s);
  box.querySelector('.kc-pads').onclick = e => {
    const d = e.target.closest('[data-delhot]'); if (d) { e.stopPropagation(); kcDelHot(+d.dataset.delhot); return; }
    const b = e.target.closest('[data-hot]'); if (b) { b.blur(); kcHot(+b.dataset.hot); }
  };
  box.querySelector('.kc-pads').oncontextmenu = e => { const b = e.target.closest('[data-hot]'); if (b) { e.preventDefault(); kcDelHot(+b.dataset.hot); } };
  const mm = q('.kc-mems'); if (mm) mm.onclick = e => {
    const d = e.target.closest('[data-del]'); if (d) { kcDel(+d.dataset.del); return; }
    const g2 = e.target.closest('[data-go]'); if (g2) kcGo(KC.cues[+g2.dataset.go]);
  };
  q('#kc-mem').onclick = e => { e.currentTarget.blur(); kcMemory(); };
  q('#kc-loop').onclick = e => { e.currentTarget.blur(); kcLoop(); };
  q('#kc-lh').onclick = () => kcLoopSize(-1); q('#kc-ld').onclick = () => kcLoopSize(1);
  q('#kc-jb').onclick = () => kcJump(-1); q('#kc-jf').onclick = () => kcJump(1);
  q('#kc-q').onclick = () => { KC.quant = !KC.quant; kcRender(); };
  q('#kc-qres').onchange = e => { KC.qres = +e.target.value; e.target.blur(); };
  q('#kc-gridb').onclick = () => { KC.grid = !KC.grid; kcRender(); };
  const gr = q('.kc-gridrow'); if (gr) gr.onclick = e => { const b = e.target.closest('[data-g]'); if (b) kcGridEdit(b.dataset.g); };
  const bpm = q('#kc-bpm'); if (bpm) { bpm.onchange = () => kcGridBpm(bpm.value); bpm.onkeydown = e => { if (e.key === 'Enter') bpm.blur(); }; }
  const fr = q('#kc-fromrb'); if (fr) fr.onclick = kcFromRb;
  q('#kc-xml').onclick = e => showMenu(e.currentTarget, [
    { label: t('keys.cue.xmlOne'), onclick: () => kcXml(false) },
    { label: t('keys.cue.xmlAll'), onclick: () => kcXml(true) },
  ]);
  const rbb = q('#kc-rb'); if (rbb) rbb.onclick = kcToRb;
}

/* ---------- on the waveform ---------- */
/** grid lines, the loop and the cues on the close-up (centre = play head, `span` ms wide) and on the overview */
function kcDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  if (!KSEL || KC.path !== KSEL) return;
  const x = ms => DW / 2 + (ms - atMs) / span * DW;
  // grid: a thin line each beat, a bright one each bar
  if (kcGrid()) {
    let b = kcBeatAt(atMs - span / 2);
    for (let i = 0; b && i < 400; i++) {
      const px = x(b.ms);
      if (px > DW) break;
      if (px >= 0) { dc.fillStyle = b.n === 1 ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.16)'; dc.fillRect(Math.round(px), 0, b.n === 1 ? 2 : 1, DH); }
      b = kcBeatAt(b.ms + b.len + 1);
    }
  }
  const mark = (ctx, px, h, col, label, top) => {
    ctx.fillStyle = col; ctx.fillRect(Math.round(px), 0, 2, h);
    if (label) { const s = Math.max(12, h * .16); ctx.fillRect(Math.round(px), top ? 0 : h - s, s, s);
      ctx.fillStyle = '#000'; ctx.font = `700 ${Math.round(s * .72)}px system-ui, sans-serif`; ctx.textBaseline = 'middle'; ctx.fillText(label, Math.round(px) + s * .22, (top ? 0 : h - s) + s / 2 + 1); }
    else { ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 7, 0); ctx.lineTo(px + 1, 8); ctx.fill(); }
  };
  for (const c of KC.cues) {
    const col = c.kind === 'hot' ? KC_COL[c.slot] : KC_MEM, lab = c.kind === 'hot' ? KC_HOT[c.slot] : '';
    if (c.out) {
      dc.fillStyle = col + '33'; dc.fillRect(x(c.ms), 0, (c.out - c.ms) / span * DW, DH);
      oc.fillStyle = col + '44'; oc.fillRect(W * c.ms / durMs, 0, Math.max(1, W * (c.out - c.ms) / durMs), H);
    }
    const px = x(c.ms); if (px >= -20 && px <= DW + 20) mark(dc, px, DH, col, lab, true);
    mark(oc, W * c.ms / durMs, H, col, lab ? '' : '', false);
  }
}

/* ---------- keys: with Shift / Alt (Option), so the piano keeps the letters ---------- */
document.addEventListener('keydown', e => {
  if (PAGE !== 'keys' || !KSEL || e.metaKey || e.ctrlKey || e.isComposing || !(e.altKey || e.shiftKey)) return;
  const el = document.activeElement, tg = (el && el.tagName) || '';
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tg) && el.type !== 'range' || (el && el.isContentEditable)) return;
  if (document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && TOUR)) return;
  const c = e.code, digit = /^Digit([1-8])$/.exec(c);
  let done = true;
  if (e.shiftKey && !e.altKey && c === 'ArrowLeft') kcJump(-1);
  else if (e.shiftKey && !e.altKey && c === 'ArrowRight') kcJump(1);
  else if (e.shiftKey && !e.altKey && c === 'ArrowUp') kcJumpSize(1);
  else if (e.shiftKey && !e.altKey && c === 'ArrowDown') kcJumpSize(-1);
  else if (e.altKey && digit) { if (e.repeat) return; e.shiftKey ? kcDelHot(+digit[1] - 1) : kcHot(+digit[1] - 1); }
  else if (e.altKey && !e.shiftKey && c === 'KeyM') kcMemory();
  else if (e.altKey && !e.shiftKey && c === 'KeyL') { if (!e.repeat) kcLoop(); }
  else if (e.altKey && !e.shiftKey && c === 'BracketLeft') kcLoopSize(-1);
  else if (e.altKey && !e.shiftKey && c === 'BracketRight') kcLoopSize(1);
  else if (e.altKey && !e.shiftKey && c === 'KeyQ') { KC.quant = !KC.quant; kcRender(); }
  else done = false;
  if (done) { e.preventDefault(); e.stopPropagation(); }
}, true);
