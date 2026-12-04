/* DJ HQ: Track analysis, rekordbox's phrases (Intro, Up, Down, Chorus, Outro … from its .EXT analysis).
   Shown as a band on the overview and a tint on the close-up; the Phrases part (kcPart 'phr') lists them
   and edits where they start and which merge. Saved straight into rekordbox's file (POST /api/track/phrases,
   rekordbox closed, the old file backed up, Undo). Phrase starts are beats of rekordbox's own grid. */

const KPH = { path: null, edit: null, sel: 0, saving: false };

/** rekordbox's phrases of the open file: {mood, end_beat, list, editable, sha}, or null */
function kphInfo() { return KC.path === KSEL && KC.rb && KC.rb.phrases && KC.rb.grid && KC.rb.grid.length ? KC.rb.phrases : null; }
function kphReset() { KPH.path = KC.path; KPH.edit = null; KPH.sel = 0; }

/** what a phrase is, by rekordbox's mood (1 high, 2 mid, 3 low) and kind: [kind name, verse number] */
function kphKind(mood, kind) {
  if (mood === 1) return [{ 1: 'intro', 2: 'up', 3: 'down', 5: 'chorus', 6: 'outro' }[kind] || 'other', 0];
  if (kind === 1) return ['intro', 0];
  if (kind === 8) return ['bridge', 0];
  if (kind === 9) return ['chorus', 0];
  if (kind === 10) return ['outro', 0];
  if (kind >= 2 && kind <= 7) return ['verse', mood === 3 ? (kind <= 4 ? 1 : 2) : kind - 1];
  return ['other', 0];
}
const KPH_COL = { intro: '#3f7fe0', up: '#e8a317', down: '#8c5ad8', chorus: '#e0453a', outro: '#36a3c9', verse: '#3daa66', bridge: '#d98a1f', other: '#8a8f98' };
function kphName(k) { return t('keys.phr.kind.' + k[0]) + (k[1] ? ' ' + k[1] : ''); }

/** the phrases as edited (or as rekordbox has them): [{beat, from, kind, end}] (end = the next one's beat) */
function kphList() {
  const info = kphInfo(); if (!info) return [];
  if (KPH.path !== KC.path) kphReset();
  const ed = KPH.edit || info.list.map((x, i) => ({ beat: x.beat, from: i + 1 }));
  return ed.map((e, i) => ({ beat: e.beat, from: e.from, kind: kphKind(info.mood, info.list[e.from - 1].kind), end: i + 1 < ed.length ? ed[i + 1].beat : info.end_beat }));
}
function kphDirty() { return !!KPH.edit && kphInfo() && JSON.stringify(KPH.edit) !== JSON.stringify(kphInfo().list.map((x, i) => ({ beat: x.beat, from: i + 1 }))); }

/** a beat of rekordbox's grid (1-based) → ms; past its last beat at its last tempo */
function kphMs(beat) {
  const g = KC.rb.grid, i = beat - 1;
  if (i < g.length) return g[Math.max(0, i)].ms;
  const last = g[g.length - 1];
  return last.ms + (i - g.length + 1) * 60000 / (last.bpm || 120);
}
/** the grid beat nearest a time */
function kphBeatAt(ms) {
  const g = KC.rb.grid;
  let lo = 0, hi = g.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (g[m].ms < ms) lo = m + 1; else hi = m; }
  if (lo > 0 && Math.abs(g[lo - 1].ms - ms) < Math.abs(g[lo].ms - ms)) lo--;
  return lo + 1;
}
/** the bar a grid beat (1-based) is in, counted on rekordbox's grid as the deck counts them (kcBarOf) */
function kphBar(beat) {
  const g = KC.rb.grid, i = Math.min(Math.max(0, beat - 1), g.length - 1);
  if (KPH.bars !== g) { KPH.bars = g; KPH.barN = []; let n = 0; for (const x of g) { if (x.n === 1) n++; KPH.barN.push(Math.max(1, n)); } }
  return KPH.barN[i] + (beat - 1 > i ? Math.floor((beat - 1 - i) / 4) : 0);
}
/** the phrase playing at a time (index into kphList) */
function kphAt(ms, L) { let k = 0; for (let i = 0; i < L.length; i++) if (kphMs(L[i].beat) <= ms + 1) k = i; return k; }

/* ---------- drawing (from kcDraw) ---------- */
function kphDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  const L = kphList(); if (!L.length) return;
  const dpr = window.devicePixelRatio || 1, bandH = Math.max(Math.round(7 * dpr), Math.round(H * .2));
  const x = ms => DW / 2 + (ms - atMs) / span * DW;
  oc.save();
  L.forEach((p, i) => {
    const a = kphMs(p.beat), b = kphMs(p.end), col = KPH_COL[p.kind[0]];
    // overview: a band along the bottom, the selected phrase outlined
    const x0 = W * a / durMs, x1 = W * b / durMs;
    oc.globalAlpha = .78; oc.fillStyle = col; oc.fillRect(x0, H - bandH, Math.max(1, x1 - x0 - dpr), bandH);
    oc.globalAlpha = 1;
    if (kcPart() === 'phr' && i === KPH.sel) { oc.strokeStyle = '#fff'; oc.lineWidth = dpr; oc.strokeRect(x0 + dpr / 2, H - bandH + dpr / 2, Math.max(1, x1 - x0 - dpr * 2), bandH - dpr); }
    const lab = kphName(p.kind);
    oc.font = `700 ${Math.round(bandH * .72)}px system-ui, sans-serif`; oc.textBaseline = 'middle';
    if (oc.measureText(lab).width + 6 * dpr < x1 - x0) { oc.fillStyle = 'rgba(0,0,0,.85)'; oc.fillText(lab, x0 + 3 * dpr, H - bandH / 2 + dpr * .5); }
    // close-up: the phrase's colour behind the waveform, its start a coloured line and its name
    const d0 = x(a), d1 = x(b);
    if (d1 < 0 || d0 > DW) return;
    dc.globalAlpha = .1; dc.fillStyle = col; dc.fillRect(d0, 0, d1 - d0, DH); dc.globalAlpha = 1;
    if (d0 >= -2 && d0 <= DW) {
      dc.fillStyle = col; dc.fillRect(Math.round(d0) - 1, 0, Math.round(2 * dpr), DH);
      const fs = Math.round(Math.max(11, Math.min(15, DH * .1))), bh = fs * 1.35, y = 2 + bh + 3;
      dc.font = `800 ${fs}px system-ui, sans-serif`; dc.textBaseline = 'middle';
      const bw = dc.measureText(lab).width + fs * .7;
      dc.fillStyle = col; dc.fillRect(Math.round(d0), y, bw, bh);
      dc.fillStyle = '#fff'; dc.fillText(lab, Math.round(d0) + fs * .35, y + bh / 2 + 1);
    }
  });
  oc.restore();
}

/* ---------- the Phrases part ---------- */
function kphCard() {
  const info = kphInfo(), rb = KC.rb || {};
  let body;
  if (!info) {
    const why = rb.error ? 'error' : !rb.in_rb ? 'notInRb' : !rb.grid ? 'noGrid' : 'none';
    body = `<p class="faint kc-ghint">${esc(t('keys.phr.empty.' + why))}</p>`;
  } else {
    const L = kphList(), at = (kpAudio() ? kpAudio().currentTime : 0) * 1000, now = kphAt(at, L);
    if (KPH.sel >= L.length) KPH.sel = L.length - 1;
    const bar = kphBar;
    const rows = L.map((p, i) => {
      const bars = (p.end - p.beat) / 4;
      return `<div class="kph-row${i === KPH.sel ? ' sel' : ''}${i === now ? ' now' : ''}" data-ph="${i}">
        <i class="kph-sw" style="background:${KPH_COL[p.kind[0]]}"></i><b>${esc(kphName(p.kind))}</b>
        <span class="faint tnum">${esc(t('keys.phr.bars', { from: bar(p.beat), to: bar(p.end - 1) }))}</span><span class="spacer"></span>
        <span class="faint tnum">${esc(tn('keys.phr.len', Number.isInteger(bars) ? bars : +bars.toFixed(2)))}</span></div>`;
    }).join('');
    const s = KPH.sel, first = s === 0, last = s === L.length - 1, ro = !info.editable;
    const dis = c => c || ro || KPH.saving ? ' disabled' : '';
    body = `${ro ? `<p class="faint kc-ghint">${esc(t('keys.phr.masked'))}</p>` : ''}
      <div class="kph-list">${rows}</div>
      <div class="kc-gridrow kph-tools">
        <span class="kc-gl">${esc(t('keys.phr.start'))}</span>
        <span class="kc-seg"><button class="btn btn-sm btn-icon" data-pa="earlier" title="${esc(t('keys.phr.earlierTip'))}"${dis(first)}>${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" data-pa="later" title="${esc(t('keys.phr.laterTip'))}"${dis(first)}>${icon('arrowRight')}</button></span>
        <button class="btn btn-sm" data-pa="here" title="${esc(t('keys.phr.hereTip'))}"${dis(first)}>${esc(t('keys.phr.here'))}</button>
        <button class="btn btn-sm" data-pa="mprev" title="${esc(t('keys.phr.mergePrevTip'))}"${dis(first)}>${esc(t('keys.phr.mergePrev'))}</button>
        <button class="btn btn-sm" data-pa="mnext" title="${esc(t('keys.phr.mergeNextTip'))}"${dis(last)}>${esc(t('keys.phr.mergeNext'))}</button>
      </div>
      <p class="faint kc-ghint">${esc(t('keys.phr.hint'))}</p>
      <div class="kph-save">
        <span class="faint">${esc(t(kphDirty() ? 'keys.phr.dirty' : 'keys.phr.clean'))}</span><span class="spacer"></span>
        <button class="btn btn-sm btn-ghost" data-pa="revert"${kphDirty() && !KPH.saving ? '' : ' disabled'}>${esc(t('keys.phr.revert'))}</button>
        <button class="btn btn-sm btn-primary" data-pa="save" title="${esc(t('keys.phr.saveTip'))}"${kphDirty() && !KPH.saving ? '' : ' disabled'}>${icon('check')}${esc(t(KPH.saving ? 'keys.phr.saving' : 'keys.phr.save'))}</button>
      </div>`;
  }
  const mood = info ? `<span class="faint tnum">${esc(t('keys.phr.mood.' + info.mood))}</span>` : '';
  return `<section class="card kc-card kph kc-p-phr">
    <div class="kc-h"><b>${esc(t('keys.phr.title'))}</b>${mood}<span class="faint kc-hint">${esc(t('keys.phr.sub'))}</span></div>
    ${body}
  </section>`;
}
function kphBind(box) {
  const card = box.querySelector('.kph'); if (!card) return;
  card.onclick = e => {
    const r = e.target.closest('[data-ph]');
    if (r) { KPH.sel = +r.dataset.ph; const L = kphList(); if (L[KPH.sel]) kpSeek(kphMs(L[KPH.sel].beat) / 1000); kcRender(); kpDraw(); return; }
    const b = e.target.closest('[data-pa]'); if (!b || b.disabled) return;
    b.blur();
    kphAct(b.dataset.pa, e.shiftKey);
  };
}
/** an edit of the selected phrase; `fine`: by one beat instead of one bar */
function kphAct(a, fine) {
  const info = kphInfo(); if (!info) return;
  if (a === 'save') return kphSave();
  if (a === 'revert') { KPH.edit = null; kcRender(); kpDraw(); return; }
  if (!info.editable) return;
  const L = kphList(), s = KPH.sel;
  const ed = L.map(p => ({ beat: p.beat, from: p.from }));
  const lo = s > 0 ? ed[s - 1].beat + 1 : 1, hi = (s + 1 < ed.length ? ed[s + 1].beat : info.end_beat) - 1;
  let say = '';
  if (a === 'earlier' || a === 'later' || a === 'here') {
    if (s === 0) return;
    const nb = a === 'here' ? kphBeatAt((kpAudio() ? kpAudio().currentTime : 0) * 1000) : ed[s].beat + (a === 'earlier' ? -1 : 1) * (fine ? 1 : 4);
    if (nb < lo || nb > hi) { toast(t('keys.phr.noRoom'), true); return; }
    ed[s].beat = nb;
    if (a === 'here') say = t('keys.phr.movedHere');
  } else if (a === 'mprev' && s > 0) { ed.splice(s, 1); KPH.sel = s - 1; }
  else if (a === 'mnext' && s + 1 < ed.length) ed.splice(s + 1, 1);
  else return;
  KPH.edit = ed;
  if (say) toast(say);
  kcRender(); kpDraw();
}
async function kphSave() {
  const info = kphInfo(), p = KC.path; if (!info || !KPH.edit || KPH.saving) return;
  KPH.saving = true; kcRender();
  try {
    const r = await api('/api/track/phrases', { path: p, phrases: KPH.edit, sha: info.sha });
    KPH.saving = false;
    if (KC.path === p && KC.rb) { KC.rb.phrases = r.phrases; KPH.edit = null; }
    if (r.unchanged) toast(t('keys.phr.same'));
    else {
      const refs = r.undo;
      toast(t('keys.phr.saved', { n: r.written }), false, 0,
        refs && refs.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(refs); if (KSEL === p) kcLoad(p); } } : null);
    }
  } catch (e) { KPH.saving = false; toast(errText(e), true); }
  kcRender(); kpDraw();
}
