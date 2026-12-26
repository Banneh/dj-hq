/* Check file: the tracks whose file was matched automatically but not with certainty ("Check file"),
   one at a time, like Check names. Each shows the playlist entry, the file with a preview, and why
   DJ HQ is not sure (row.match_why). This is it confirms the match, Not this file keeps the file
   from the track for good (the auto-match may then offer another one, which shows right here),
   Pick another… opens the file list and comes back to the same place afterwards.
   Entry point: openCheckMatch(id) — the "Check file" tag on a row, the Have page's Check file
   chip and the Tags card's ⋯ menu on Prepare for player. Also cfWhy(row), the sentence behind the tag. */

let CF = null;   // { ids, i, dlg, done, busy, onKey }

/** why the match asks for a look, one plain sentence (row.match_why from the server) */
function cfWhy(r) {
  const w = r && r.match_why;
  if (!w || !I18N.has('playlist.check.why.' + w.why)) return '';
  return t('playlist.check.why.' + w.why, { other: w.other ? collShort(w.other) : '', secs: I18N.num(w.secs || 0) });
}
/** a collection key or path as the lists show it: the file name with its last folder */
const collShort = k => String(k).split(/[\\/]/).filter(Boolean).slice(-2).join('/');

/** the queue: every track with Check file, in playlist order */
const cfIds = () => (DATA.tracks || []).filter(r => r.check_match).map(r => r.id);
const cfRow = id => (DATA.tracks || []).find(r => r.id === id);

/** open the queue at track `id` (or at the start); `resume` reopens after Pick another… */
function openCheckMatch(id, resume) {
  if (CF) return;
  const ids = resume ? resume.ids : cfIds();
  if (!ids.length) return void toast(t('playlist.check.noneLeft'));
  modal((dlg, done) => {
    CF = { ids, i: resume ? resume.i : Math.max(0, ids.indexOf(id)), dlg, done, busy: false };
    CF.onKey = e => {
      // a dialog or a menu over this one has the keys (app.js layerOwns)
      if (!CF || CF.busy || e.metaKey || e.ctrlKey || e.altKey || !layerOwns(dlg)) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
      const onControl = /^(BUTTON|A)$/.test((document.activeElement && document.activeElement.tagName) || '') && dlg.contains(document.activeElement);
      const k = e.key.toLowerCase();
      if (e.key === 'ArrowRight') { e.preventDefault(); cfNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); cfBack(); }
      else if (e.key === 'Enter' && !onControl) { e.preventDefault(); cfYes(); }
      else if (k === 'n') { e.preventDefault(); cfNo(); }
      else if (k === 'p') { e.preventDefault(); cfPick(); }
      else if (e.key === ' ' && !onControl) { e.preventDefault(); const b = dlg.querySelector('.cf-file .play-btn'); if (b) b.click(); }
    };
    document.addEventListener('keydown', CF.onKey, true);
    cfRender();
  }, { wide: true }).then(() => {
    if (CF) document.removeEventListener('keydown', CF.onKey, true);
    CF = null;
    render();
  });
}

/* ---------- navigation ---------- */
function cfGoto(i) { if (!CF) return; CF.i = Math.max(0, Math.min(i, CF.ids.length)); cfRender(); }
function cfNext() { if (CF && !CF.busy) cfGoto(CF.i + 1); }
function cfBack() { if (CF && !CF.busy && CF.i > 0) cfGoto(CF.i - 1); }
const cfCurrent = () => CF && CF.i < CF.ids.length ? cfRow(CF.ids[CF.i]) : null;

/* ---------- decisions (through /api/assign; DATA comes back fresh) ---------- */
async function cfSave(body, stayIfNew) {
  const cf = CF, r = cfCurrent(); if (!r || !r.file || cf.busy) return;
  cf.busy = true; cfRender();
  const name = (r.artist ? r.artist + ' - ' : '') + r.title;
  try {
    const v = await api('/api/assign', { id: r.id, ...body });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; inboxChanged();
    // Undo shows the track again while the queue is open; a closed queue stays closed
    if (!same) toast(body.confirm ? t('playlist.check.yesDone') : t('playlist.check.noDone', { name }), false, 0,
      undoThen(ref, () => { if (CF && CF.ids.includes(r.id)) cfGoto(CF.ids.indexOf(r.id)); }));
    if (cf !== CF) { render(); return; }
    cf.busy = false;
    render();
    // Not this file: when the auto-match picked another file that still needs a look, it shows here
    const now = cfRow(r.id);
    if (stayIfNew && now && now.check_match && now.file !== r.file) cfRender(); else cfGoto(cf.i + 1);
  } catch (e) {
    cf.busy = false; cfRender();
    toast(t('common.error', { msg: errText(e) }), true);
  }
}
function cfYes() {
  const r = cfCurrent(); if (!r || !r.file) return;
  if (r.match_ok) return cfNext();   // decided already
  cfSave({ confirm: r.file });
}
function cfNo() { const r = cfCurrent(); if (r && r.file) cfSave({ reject: r.file }, true); }
/** the file list (openAssign); the queue opens again at the same track when it closes */
async function cfPick() {
  const cf = CF, r = cfCurrent(); if (!r || cf.busy) return;
  const resume = { ids: cf.ids, i: cf.i };
  cf.done(null);
  await openAssign(r.id);
  setTimeout(() => openCheckMatch(null, resume), 200);
}

/* ---------- rendering ---------- */
function cfState(r) {
  if (!r.file) return tag(t('playlist.check.noFile'), 'outline', 'minusCircle');
  if (r.match_ok) return tag(t('playlist.check.confirmed'), 'ok', 'check');
  if (r.check_match) return tag(t('tags.issue.match'), 'warn', 'alert');
  return tag(t('playlist.check.matched'), 'outline', 'link');
}
function cfRender() {
  if (!CF) return;
  const dlg = CF.dlg, done = CF.done;
  CF.ids = CF.ids.filter(id => cfRow(id));   // a track that left the playlist meanwhile
  if (CF.i > CF.ids.length) CF.i = CF.ids.length;
  const r = cfCurrent(), n = CF.ids.length;
  const decided = CF.ids.filter(id => { const x = cfRow(id); return x && !x.check_match; }).length;
  const head = `<div class="dlg-head">
      <div class="wt-top"><span class="wt-step">${esc(r ? t('common.iOfN', { i: I18N.num(CF.i + 1), n: I18N.num(n) }) : t('tags.allDone'))}${decided ? ' · ' + esc(tn('playlist.check.decided', decided)) : ''}</span>
        <span class="wt-bar"><i style="width:${n ? Math.round(100 * Math.min(CF.i, n) / n) : 100}%"></i></span>
        ${r ? `<button class="btn btn-ghost btn-sm btn-icon cf-close" data-a="done" title="${esc(t('common.done'))}" aria-label="${esc(t('common.done'))}">${icon('x')}</button>` : ''}</div>
      <h3>${th('playlist.check.title')}</h3>
      <div class="sub">${th('playlist.check.sub')}</div>
    </div>`;
  if (!r) {
    dlg.innerHTML = head + `<div class="dlg-body">${emptyHtml(emptyOf('checkCircle', 'tags.endOfList', 'playlist.check.endText', 'green'))}</div>
      <div class="dlg-foot"><button class="btn" onclick="cfBack()">${esc(t('common.back'))}</button><span class="spacer"></span><button class="btn btn-primary" data-a="done">${esc(t('common.done'))}</button></div>`;
    dlg.querySelector('[data-a=done]').onclick = () => done(true);
    return;
  }
  const name = (r.artist ? r.artist + ' - ' : '') + r.title;
  const f = r.file ? (DATA.local_files || []).find(x => x.name === r.file) || { name: r.file, dur: '' } : null;
  // the name whole, the folder under it
  const shown = String((f && (r.file_disp || f.name)) || ''), cut = pathCut(shown);
  const pct = r.score != null ? Math.round(r.score * 100) : null;
  const art = `<button class="wt-art nc-art${r.art ? '' : ' none'}" onclick="window.open('${esc(r.url)}','_blank','noopener')" title="${esc(t(extSource(r) ? extSource(r).open : 'common.openOnSoundCloud'))}">${
    r.art ? `<img src="${esc(r.art)}" alt="" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music')}</button>`;
  const why = r.match_ok ? t('playlist.check.confirmedText') : r.check_match ? cfWhy(r) : r.file ? t('playlist.check.matchedText') : t('playlist.check.noFileText');
  const busy = CF.busy ? 'disabled' : '';
  dlg.innerHTML = head + `
    <div class="dlg-body">
      <div class="wt-card">
        ${art}
        <div class="wt-info">
          <div class="cf-line"><span class="nc-lbl">${esc(t('playlist.check.track'))}</span><span class="cf-val">${esc(name)}</span><span class="dur">${esc(r.dur)}</span></div>
          <div class="cf-line cf-file"><span class="nc-lbl">${esc(t('playlist.check.file'))}</span>${f ? `${playBtn(filePath(f, f.name), name, '') || icon('music')}
            <span class="cf-val"><span class="cf-name">${esc(shown.slice(cut))}</span>${cut > 1 ? `<span class="cf-dir">${esc(shown.slice(0, cut - 1))}</span>` : ''}</span><span class="dur">${esc(f.dur || '')}</span>`
            : `<span class="cf-val faint">${esc(t('playlist.check.noFile'))}</span>`}</div>
          <div class="nc-why cf-why">${cfState(r)}${r.file && pct != null ? tag(t('tags.pctMatch', { pct }), 'outline') : ''}<span class="cf-reason">${esc(why)}</span></div>
        </div>
      </div>
      <div class="wt-keys">${th('playlist.check.keys')}</div>
    </div>
    <div class="dlg-foot">
      <button class="btn" onclick="cfBack()" ${CF.i && !CF.busy ? '' : 'disabled'}>${esc(t('common.back'))}</button>
      <button class="btn btn-ghost" onclick="cfNext()" ${busy}>${esc(t('common.skip'))}</button>
      <span class="spacer"></span>
      <button class="btn" onclick="cfPick()" ${busy} title="${esc(t('playlist.check.otherTip'))}">${icon('link')}${esc(t('playlist.check.other'))}</button>
      <button class="btn" onclick="cfNo()" ${busy || (!r.file ? 'disabled' : '')} title="${esc(t('playlist.check.noTip'))}">${icon('xCircle')}${esc(t('playlist.check.no'))}</button>
      <button class="btn btn-primary" onclick="cfYes()" ${busy || (!r.file ? 'disabled' : '')} title="${esc(t('playlist.check.yesTip'))}">${CF.busy ? spin('') : icon('check')}${esc(t('playlist.check.yes'))}</button>
    </div>`;
  dlg.querySelector('[data-a=done]').onclick = () => done(true);
}
