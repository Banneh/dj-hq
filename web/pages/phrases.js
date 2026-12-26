/* DJ HQ: Track analysis, rekordbox's phrases (Intro, Up, Down, Chorus, Outro … from its .EXT analysis).
   Shown as a band on the overview and a tint on the close-up; the Phrases part (kcPart 'phr') lists them
   and edits where they start and which merge. Every edit is kept as the file's phrase draft in DJ HQ; Save writes
   it straight into rekordbox's file (POST /api/track/phrases, the old file backed up, Undo), or after rekordbox
   closes while it is open. Phrase starts are beats of rekordbox's own grid.
   The part also offers corrections: starts the waveform contradicts (POST /api/track/suggest), each to take as
   an ordinary edit or to turn down. */

const KPH = { path: null, edit: null, sel: 0 };
/** the corrections asked for, by file and analysis (`kphFixKey`): [{from, beat}], [] while asked; and the ones turned
 *  down, until the app closes */
const KPH_FIX = new Map(), KPH_NO = new Set();

/** rekordbox's phrases of the open file: {mood, end_beat, list, editable, sha}, or null */
function kphInfo() { return KC.path === KSEL && KC.rb && KC.rb.phrases && KC.rb.grid && KC.rb.grid.length ? KC.rb.phrases : null; }
function kphReset() { KPH.path = KC.path; KPH.edit = null; KPH.sel = 0; }
const kphSaving = () => !!(kcF() && kcF().pSaving);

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
  return ed.map((e, i) => { const k = e.kind != null ? e.kind : info.list[e.from - 1].kind;
    return { beat: e.beat, from: e.from, k, kind: kphKind(info.mood, k), end: i + 1 < ed.length ? ed[i + 1].beat : info.end_beat }; });
}
/** the edit as sent: a kind only where it differs from the phrase it continues */
function kphEdits(L) {
  const info = kphInfo();
  return L.map(p => p.k !== info.list[p.from - 1].kind ? { beat: p.beat, from: p.from, kind: p.k } : { beat: p.beat, from: p.from });
}
/** the kinds a phrase can be in this mood: [kind number, name] (low mood: Verse 1 is 2–4, Verse 2 is 5–7 in rekordbox) */
function kphKinds(mood) {
  const ks = mood === 1 ? [1, 2, 3, 5, 6] : mood === 3 ? [1, 2, 5, 8, 9, 10] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  return ks.map(k => [k, kphName(kphKind(mood, k))]);
}
/** the grid beat nearest a time; `fine` false: the nearest "one" of a bar (rekordbox's grid) */
function kphSnap(ms, fine) {
  const b = kphBeatAt(ms); if (fine) return b;
  const g = KC.rb.grid;
  let best = b, d = 1e9;
  for (let i = Math.max(0, b - 4); i < Math.min(g.length, b + 3); i++)
    if (g[i].n === 1 && Math.abs(g[i].ms - ms) < d) { d = Math.abs(g[i].ms - ms); best = i + 1; }
  return best;
}
/** where phrase s may start: after the one before, before the one after */
function kphRoom(L, s) { const info = kphInfo(); return [s > 0 ? L[s - 1].beat + 1 : 1, (s + 1 < L.length ? L[s + 1].beat : info.end_beat) - 1]; }
function kphSet(ed) { KPH.edit = ed; kphKeep(); }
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

/* ---------- the draft ---------- */
/** the open file as just read: the phrases being edited are its newest edit not confirmed yet, else the draft DJ HQ
 *  holds, while rekordbox's analysis is still the one they were made on; else rekordbox's are drawn (the bar asks) */
function kphLoad(p, r) {
  const f = kcF(p), now = r.rb && r.rb.phrases, d = r.phr_draft || null;
  if (KPH.path !== p) { KPH.path = p; KPH.sel = 0; f.pFail = ''; }
  if (f.pRev === f.pOk) { f.pEdit = d ? d.edits : null; f.pSha = d ? d.sha : ''; f.pAsk = r.phr_state === 'ask'; }
  else f.pAsk = !!f.pEdit && !!now && now.sha !== f.pSha;
  KPH.edit = f.pEdit && !f.pAsk && now && now.sha === f.pSha ? f.pEdit.map(x => ({ ...x })) : null;
}
/** an edit of the open file's phrases: kept as its phrase draft 400 ms after the last one (each file its own timer);
 *  phrases as rekordbox has them are no draft */
function kphKeep() {
  const p = KC.path, info = kphInfo(), f = kcF(p); if (!f || !info) return;
  f.pRev++; f.pEdit = kphDirty() ? KPH.edit.map(x => ({ ...x })) : null; f.pSha = info.sha; f.pFail = ''; f.pAsk = false;
  clearTimeout(f.pTimer);
  f.pTimer = setTimeout(() => kphSend(p), 400);
}
/** send the file's newest phrase edit as its draft now, after the one still on its way, as kcSend does for cues */
function kphSend(p) {
  const f = kcF(p);
  clearTimeout(f.pTimer); f.pTimer = null;
  const rev = f.pRev, edits = f.pEdit, sha = f.pSha;
  const sent = (f.pSent || Promise.resolve()).then(() => api('/api/track/phrase-draft', { path: p, edits, sha })).then(r => {
    if (rev > f.pOk) f.pOk = rev;
    if (rev >= f.pErrRev) f.pErr = null;
    if (KC.path === p && r && r.wait !== undefined) KC.wait = r.wait;
    kcListSoon();
    return true;
  }, e => {
    if (rev > f.pOk) { f.pErr = errText(e); f.pErrRev = rev; }
    return false;
  }).then(ok => {
    if (f.pSent === sent) { f.pSent = null; f.pSentRev = -1; }
    if (KC.path === p) { kcRender(); kcPollSoon(); }
    return ok;
  });
  f.pSent = sent; f.pSentRev = rev;
  return sent;
}
/** the phrase bar (as kcSaveState for cues): null where there is nothing to save */
function kphSaveState() {
  const info = kphInfo(), f = kcF(); if (!info || !f || KC.loading) return null;
  const wait = KC.wait || {}, dirty = !!kphDirty();
  const why = wait.error && dirty ? errText({ code: wait.error, message: wait.error, vars: { name: String(KC.path || '').split(/[\\/]/).pop() } }) : '';
  let r;
  if (f.pSaving) r = { tone: 'amber', say: t('keys.phr.saving'), acts: ['phrBusy'] };
  else if (f.pAsk) r = { tone: 'amber', say: t('keys.phr.ask'), more: t('keys.phr.askMore'), acts: ['phrDiscard'] };
  else if (!dirty) r = { tone: '', say: t('keys.phr.clean'), acts: [] };
  else if (f.pFail || why) r = { tone: 'red', say: t('keys.phr.failed') + ' ' + (f.pFail || why), acts: ['phrRetry', 'phrRevert'] };
  else if (wait.phr) r = { tone: 'amber', say: t('keys.save.waiting'), more: t('keys.phr.waitingMore'), acts: ['phrCancel', 'phrRevert'] };
  else if (kcRbOff()) r = { tone: 'amber', say: t('keys.save.off'), more: t('keys.phr.offMore'), acts: ['turnon', 'phrRevert'] };
  else r = { tone: 'amber', say: t('keys.phr.notYet'), more: '', acts: ['phrSave', 'phrRevert'] };
  if (f.pErr) r = { tone: 'red', say: t('keys.save.draftFailed'), title: t('keys.save.draftFailed') + ' ' + f.pErr, acts: ['phrDraft', 'phrRevert'] };
  return r;
}

/* ---------- corrections ---------- */
/** the open file and its analysis, when its phrases can be edited; else null */
function kphFixKey() { const info = kphInfo(); return info && info.editable ? JSON.stringify([KC.path, info.sha]) : null; }
/** ask once per file and analysis which starts the waveform contradicts; an error: none */
async function kphFixAsk() {
  const key = kphFixKey(); if (!key || KPH_FIX.has(key)) return;
  KPH_FIX.set(key, []);
  let fixes = [];
  try { fixes = (await api('/api/track/suggest', { path: KC.path })).fixes || []; } catch { /* no corrections then */ }
  // another file or analysis by now: the answer is dropped, and asked for again when this one is back
  if (kphFixKey() !== key) { KPH_FIX.delete(key); return; }
  KPH_FIX.set(key, fixes);
  kcRender(); kpDraw();
}
/** the corrections still open, [{from, i: its phrase in kphList, beat: its new start}]: the phrase is where rekordbox
 *  has it, the new start fits between its neighbours and it was not turned down */
function kphFixes() {
  const key = kphFixKey(); if (!key) return [];
  const info = kphInfo(), L = kphList();
  return (KPH_FIX.get(key) || []).flatMap(f => {
    const i = L.findIndex(p => p.from === f.from);
    if (i < 0 || L[i].beat !== info.list[f.from - 1].beat || KPH_NO.has(key + f.from)) return [];
    const [lo, hi] = kphRoom(L, i);
    return f.beat >= lo && f.beat <= hi ? [{ from: f.from, i, beat: f.beat }] : [];
  });
}
/** Listen to a correction's new start, take it (an edit like any other, sent only by Save) or turn it down */
function kphFixAct(a, from) {
  const f = kphFixes().find(x => x.from === from); if (!f) return;
  if (a === 'Go') return void kpSeek(kphMs(f.beat) / 1000);
  if (a === 'No') KPH_NO.add(kphFixKey() + from);
  else { const L = kphList(); L[f.i].beat = f.beat; kphSet(kphEdits(L)); }
  kcRender(); kpDraw();
}
/** the block under the list while a correction is open */
function kphFixHtml() {
  const fixes = kphFixes(); if (!fixes.length) return '';
  const L = kphList();
  const btn = (a, from, ico, cls = '') => `<button class="btn btn-sm${cls}" data-fx="${a}" data-from="${from}"${a === 'Yes' && kphSaving() ? ' disabled' : ''}>${icon(ico)}${esc(t('keys.phr.fix' + a))}</button>`;
  return `<div class="kph-fixes">
    <b>${esc(t('keys.phr.fixTitle'))}</b><p class="faint kc-ghint">${esc(t('keys.phr.fixHint'))}</p>
    ${fixes.map(f => `<div class="kph-fix">
      <span class="kph-fix-what">${esc(t('keys.phr.fixRow', { kind: kphName(L[f.i].kind), from: kphBar(L[f.i].beat), to: kphBar(f.beat) }))}</span>
      <span class="kph-fix-acts">${btn('Go', f.from, 'play')}${btn('Yes', f.from, 'check')}${btn('No', f.from, 'x', ' btn-ghost')}</span>
    </div>`).join('')}
  </div>`;
}
/** each open correction's new start, a white line with dark edges on both waveforms (from kcDraw, over the grid) */
function kphFixDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  if (kcPart() !== 'phr') return;
  const dpr = window.devicePixelRatio || 1;
  for (const f of kphFixes()) {
    const ms = kphMs(f.beat);
    for (const [ctx, px, h] of [[oc, W * ms / durMs, H], [dc, DW / 2 + (ms - atMs) / span * DW, DH]]) {
      ctx.fillStyle = 'rgba(0,0,0,.85)'; ctx.fillRect(Math.round(px - 2 * dpr), 0, Math.round(4 * dpr), h);
      ctx.fillStyle = '#fff'; ctx.fillRect(Math.round(px - dpr), 0, Math.round(2 * dpr), h);
    }
  }
}

/* ---------- drawing (from kcDraw) ---------- */
function kphDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  kphHook(oc.canvas); kphHook(dc.canvas);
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
      dc.fillStyle = kcPart() === 'phr' && i === KPH.sel && i > 0 ? '#fff' : col; dc.fillRect(Math.round(d0) - 1, 0, Math.round(2 * dpr), DH);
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
    const L = kphList(), now = kphAt(kpAt() * 1000, L);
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
    const dis = c => c || ro || kphSaving() ? ' disabled' : '';
    if (kcPart() === 'phr') kphFixAsk();
    body = `${ro ? `<p class="faint kc-ghint">${esc(t('keys.phr.masked'))}</p>` : ''}
      <div class="kph-list">${rows}</div>
      ${kphFixHtml()}
      <div class="kc-gridrow kph-tools">
        <span class="kc-gl">${esc(t('keys.phr.start'))}</span>
        <span class="kc-seg"><button class="btn btn-sm btn-icon" data-pa="earlier" title="${esc(t('keys.phr.earlierTip'))}"${dis(first)}>${icon('arrowLeft')}</button><button class="btn btn-sm btn-icon" data-pa="later" title="${esc(t('keys.phr.laterTip'))}"${dis(first)}>${icon('arrowRight')}</button></span>
        <button class="btn btn-sm" data-pa="here" title="${esc(t('keys.phr.hereTip'))}"${dis(first)}>${esc(t('keys.phr.here'))}</button>
        <button class="btn btn-sm" data-pa="mprev" title="${esc(t('keys.phr.mergePrevTip'))}"${dis(first)}>${esc(t('keys.phr.mergePrev'))}</button>
        <button class="btn btn-sm" data-pa="mnext" title="${esc(t('keys.phr.mergeNextTip'))}"${dis(last)}>${esc(t('keys.phr.mergeNext'))}</button>
      </div>
      <div class="kc-gridrow kph-tools">
        <span class="kc-gl">${esc(t('keys.phr.kindL'))}</span>
        <div class="select-wrap kc-sel"><select id="kph-kind" aria-label="${esc(t('keys.phr.kindL'))}"${dis(false)}>${kphKinds(info.mood).map(([k, name]) =>
          `<option value="${k}"${k === L[s].k ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></div>
        <button class="btn btn-sm" data-pa="split" title="${esc(t('keys.phr.splitTip'))}"${dis(false)}>${esc(t('keys.phr.split'))}</button>
      </div>
      <p class="faint kc-ghint">${esc(t('keys.phr.hint'))} ${esc(t('keys.phr.dragHint'))}</p>`;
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
    const fx = e.target.closest('[data-fx]');
    if (fx) { if (!fx.disabled) { fx.blur(); kphFixAct(fx.dataset.fx, +fx.dataset.from); } return; }
    const b = e.target.closest('[data-pa]'); if (!b || b.disabled) return;
    b.blur();
    kphAct(b.dataset.pa, e.shiftKey);
  };
  const ks = card.querySelector('#kph-kind'); if (ks) ks.onchange = () => { ks.blur(); kphAct('kind', false, +ks.value); };
}
/** an edit of the selected phrase; `fine`: by one beat instead of one bar */
/** an edit of the selected phrase; `fine`: by one beat instead of one bar; `arg`: the kind (kind),
 *  the beat to split at (split; default the play head) */
function kphAct(a, fine, arg) {
  const info = kphInfo(); if (!info) return;
  if (a === 'save') return kphSave();
  if (kphSaving()) return;
  // Revert, and Discard of changes that no longer fit: the draft goes at once
  if (a === 'revert') { KPH.edit = null; kphKeep(); kphSend(KC.path); kcRender(); kpDraw(); return; }
  if (!info.editable) return;
  const L = kphList(), s = KPH.sel, head = kphBeatAt(kpAt() * 1000);
  const [lo, hi] = kphRoom(L, s);
  let say = '';
  if (a === 'earlier' || a === 'later' || a === 'here') {
    if (s === 0) return;
    const nb = a === 'here' ? head : L[s].beat + (a === 'earlier' ? -1 : 1) * (fine ? 1 : 4);
    if (nb < lo || nb > hi) { toast(t('keys.phr.noRoom'), true); return; }
    L[s].beat = nb;
    if (a === 'here') say = t('keys.phr.movedHere');
  } else if (a === 'mprev' && s > 0) { L.splice(s, 1); KPH.sel = s - 1; }
  else if (a === 'mnext' && s + 1 < L.length) L.splice(s + 1, 1);
  else if (a === 'kind') { L[s].k = +arg; }
  else if (a === 'split') {
    const b = arg != null ? arg : head;
    if (!(b > L[s].beat && b < L[s].end)) { toast(t('keys.phr.splitOut'), true); return; }
    L.splice(s + 1, 0, { ...L[s], beat: b });
    KPH.sel = s + 1; say = t('keys.phr.splitDone');
  } else return;
  kphSet(kphEdits(L));
  if (say) toast(say);
  kcRender(); kpDraw();
}

/* ---------- on the waveform: drag a phrase's start, right-click for a menu (Phrases part only) ---------- */
/** the canvases' geometry in CSS pixels: the time at x, the x of a time */
function kphGeo(c) {
  const r = c.getBoundingClientRect(), a = kpAudio(), dur = (a && isFinite(a.duration) && a.duration > 0 ? a.duration : KP.wave && KP.wave.dur || 0) * 1000;
  if (c.id === 'kp-over') {
    const p = KP_OVER_PAD.x, w = Math.max(1, r.width - 2 * p);
    return { r, dur, ms: x => (x - r.left - p) / w * dur, x: ms => r.left + p + ms / dur * w };
  }
  const at = (KP.scrub != null ? KP.scrub : kpAt()) * 1000, Z = (KP.zoom || 12) * 1000;
  return { r, dur, ms: x => at + (x - r.left - r.width / 2) / r.width * Z, x: ms => r.left + r.width / 2 + (ms - at) / Z * r.width };
}
/** the phrase start (index ≥ 1) within 6 px of x, else -1 */
function kphEdgeAt(c, x) {
  const L = kphList(), g = kphGeo(c);
  let best = -1, d = 7;
  for (let i = 1; i < L.length; i++) { const dx = Math.abs(g.x(kphMs(L[i].beat)) - x); if (dx < d) { d = dx; best = i; } }
  return best;
}
/** on the overview only its band along the bottom takes phrase clicks */
function kphInBand(c, y) {
  if (c.id !== 'kp-over') return true;
  const r = c.getBoundingClientRect(), H = r.height - KP_OVER_PAD.top - KP_OVER_PAD.bottom, band = Math.max(7, H * .2);
  return y >= r.top + KP_OVER_PAD.top + H - band - 3;
}
function kphOn() { return kcPart() === 'phr' && kpTabNow() === 'cue' && !!kphInfo(); }
function kphHook(c) {
  if (!c || c._kph) return; c._kph = true;
  c.addEventListener('pointermove', e => {
    if (e.buttons || !kphOn() || !kphInfo().editable) { if (c._kphCur) { c.style.cursor = ''; c._kphCur = false; } return; }
    const on = kphInBand(c, e.clientY) && kphEdgeAt(c, e.clientX) > 0;
    if (on !== !!c._kphCur) { c.style.cursor = on ? 'ew-resize' : ''; c._kphCur = on; }
  });
  c.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !kphOn() || !kphInBand(c, e.clientY)) return;
    const i = kphInfo().editable && !kphSaving() ? kphEdgeAt(c, e.clientX) : -1;
    if (i < 0) {
      // the overview's band: a click picks the phrase and goes there
      if (c.id !== 'kp-over') return;
      e.preventDefault(); e.stopImmediatePropagation();
      const L = kphList(), ms = kphGeo(c).ms(e.clientX); KPH.sel = kphAt(ms, L);
      kpSeek(kphMs(L[KPH.sel].beat) / 1000); kcRender(); kpDraw(); return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    try { c.setPointerCapture(e.pointerId); } catch {}
    KPH.sel = i; KPH.drag = true;
    // the drag belongs to the track and list it started on: another track (or another list) ends it
    const p = KC.path, sha = kphInfo().sha, count = kphList().length;
    const held = () => KSEL === p && KC.path === p && kphOn() && !kphSaving() && kphInfo().sha === sha && kphList().length === count;
    const move = ev => {
      if (!held()) return up();
      const L = kphList(), [lo, hi] = kphRoom(L, i);
      const b = Math.max(lo, Math.min(hi, kphSnap(kphGeo(c).ms(ev.clientX), ev.shiftKey)));
      if (b !== L[i].beat) { L[i].beat = b; kphSet(kphEdits(L)); kpDraw(); }
    };
    const up = () => { c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', up); KPH.drag = false; kcRender(); kpDraw(); };
    c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  }, true);
  c.addEventListener('contextmenu', e => {
    if (!kphOn() || !kphInBand(c, e.clientY)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    kphMenu(c, e.clientX, e.clientY);
  }, true);
}
/** the menu of the phrase under the pointer: its kind, split it here, merge */
function kphMenu(c, x, y) {
  const info = kphInfo(), L = kphList(), ms = kphGeo(c).ms(x), s = kphAt(ms, L), p = L[s];
  KPH.sel = s; kcRender(); kpDraw();
  const ro = !info.editable, at = kphSnap(ms, false);
  const items = [{ header: true, label: kphName(p.kind) + ' · ' + t('keys.phr.bars', { from: kphBar(p.beat), to: kphBar(p.end - 1) }) },
    ...kphKinds(info.mood).map(([k, name]) => ({ label: name, checked: k === p.k, disabled: ro, onclick: () => kphAct('kind', false, k) })),
    '-',
    { label: t('keys.phr.splitHere', { bar: kphBar(at) }), icon: 'plus', disabled: ro || !(at > p.beat && at < p.end), onclick: () => kphAct('split', false, at) },
    { label: t('keys.phr.mergePrev'), disabled: ro || s === 0, onclick: () => kphAct('mprev') },
    { label: t('keys.phr.mergeNext'), disabled: ro || s === L.length - 1, onclick: () => kphAct('mnext') }];
  const anchor = { getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }), setAttribute() {}, removeAttribute() {} };
  showMenu(anchor, items);
}
/** Save, pressed by hand only: the draft goes first, so it cannot come after the write and bring it back. rekordbox
 *  open: the phrases wait for it to close */
async function kphSave() {
  const info = kphInfo(), p = KC.path, f = kcF(p); if (!info || !f || !KPH.edit || f.pSaving) return;
  const phrases = KPH.edit.map(x => ({ ...x }));
  f.pSaving = true; f.pFail = ''; kcRender();
  try {
    if (f.pTimer) kphSend(p);
    await f.pSent;
    const r = await api('/api/track/phrases', { path: p, phrases, sha: info.sha, wait: true });
    f.pSaving = false;
    if (!r.waiting) { f.pEdit = null; f.pOk = f.pRev; }
    if (r.unchanged) toast(t('keys.phr.same'));
    else if (!r.waiting) {
      const refs = r.undo;
      toast(t('keys.phr.saved', { n: r.written }), false, 0,
        refs && refs.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(refs); if (KSEL === p) kcLoad(p); } } : null);
    }
  } catch (e) {
    f.pSaving = false;
    // the analysis changed in rekordbox meanwhile: read again, and the bar asks
    if (e.code !== 'rb_phrases_changed') f.pFail = errText(e);
  }
  kcListSoon();
  if (KC.path === p) await kcLoad(p);
  kpDraw();
}
