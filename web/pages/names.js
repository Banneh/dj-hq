/* Check names: artist and title one at a time, as DJ HQ read them from the SoundCloud
   title (or a file name). Keep them, swap the two, type the right ones, or take the name the
   file already has (shown when it says something else); every choice is stored with
   /api/edit, so it survives a refresh and the tags use it.
   Two lists: the names worth a look (the "Check name" tag) or every name in the library, each
   with the files in no playlist (DATA.loose).
   Entry point: openCheckNames(scope, start, opts) — Prepare and the "Check name" tag on a row
   (start: `{ id }` of a track, or `{ name }` of a file in no playlist; opts.files: only the playlist's
   tracks that have a file; opts.only: a Set of file keys, both lists hold just those). Also ncWhy(row), the sentence behind that tag, and ncTip(row), its tooltip. */

let NC = null;   // { scope, files, only, keys, i, dlg, done, editing, busy, full (names shown whole), focusTo (an id, or 'head'), onKey }

/** why the artist / title came out the way they did (row.name_why), one sentence each: names.why.<code> */
const ncWhy = r => r.name_why && I18N.has('names.why.' + r.name_why) ? t('names.why.' + r.name_why) : '';
/** the tooltip of a clickable "Check name" tag */
const ncTip = r => ncWhy(r) ? t('names.tip', { why: ncWhy(r) }) : t('names.tipPlain');

/* ---------- the list ---------- */
const ncTracks = () => DATA.tracks || [];
/** the playlist's tracks the lists go through (files: only those with a file) */
const ncListed = files => ncTracks().filter(r => !files || r.file);
/** the files in no playlist */
const ncExtras = () => DATA.loose || [];
/** items are { k: 't', id } for a playlist track and { k: 'x', name } for a file not in it. `only` (a Set of
 *  file keys): just those files */
function ncList(scope, files, only) {
  const pick = r => scope === 'all' || r.check_name;
  return [...ncListed(files).filter(r => pick(r) && (!only || only.has(r.file))).map(t => ({ k: 't', id: t.id })),
          ...ncExtras().filter(f => pick(f) && (!only || only.has(f.name))).map(f => ({ k: 'x', name: f.name }))];
}
const ncRow = it => it && (it.k === 't' ? ncTracks().find(t => t.id === it.id) : ncExtras().find(f => f.name === it.name));
const ncTarget = it => it.k === 't' ? { id: it.id } : { file: it.name };

function openCheckNames(scope, start, opts = {}) {
  if (NC) return;
  scope = scope || 'check';
  const files = !!opts.files, only = opts.only || null;
  let keys = ncList(scope, files, only), i = 0;
  if (start != null) {
    const at = () => keys.findIndex(it => start.name !== undefined ? it.k === 'x' && it.name === start.name : it.k === 't' && it.id === start.id);
    i = at();
    // not among the names to check: among all of them. Not there either: another playlist's file (never another name instead)
    if (i < 0) { scope = 'all'; keys = ncList(scope, files, only); i = at(); }
    if (i < 0) return void toast(t('names.elsewhere'), false, 0, null, 'info');
  }
  return modal((dlg, done) => {
    NC = { scope, files, only, keys, i, dlg, done, editing: false, busy: false, full: false, focusTo: '' };
    NC.onKey = e => {
      // a confirmation or a menu over this dialog has the keys: Enter on its Cancel is its Cancel, never Keep
      if (!NC || !layerOwns(dlg)) return;
      // Esc in the edit form closes the form, not the dialog (this listener captures, so it runs before modal's)
      if (NC.editing && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return ncCancelEdit(); }
      if (NC.editing || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
      const onControl = /^(BUTTON|A)$/.test((document.activeElement && document.activeElement.tagName) || '') && dlg.contains(document.activeElement);
      if (e.key === 'ArrowRight') { e.preventDefault(); ncNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); ncBack(); }
      else if (e.key === 'Enter' && !onControl) { e.preventDefault(); ncKeep(); }
      else if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ncSwap(); }
      else if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ncEdit(); }
      else if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ncUseFile(); }
    };
    document.addEventListener('keydown', NC.onKey, true);
    ncRender();
  }, { wide: true }).then(() => {
    if (NC) document.removeEventListener('keydown', NC.onKey, true);
    NC = null;
    render();
    if (PAGE === 'collection' && typeof loadCollection === 'function') loadCollection({ quiet: true });
  });
}

/* ---------- navigation ---------- */
const ncCurrent = () => NC && NC.i < NC.keys.length ? ncRow(NC.keys[NC.i]) : null;
function ncGoto(i) {
  if (!NC) return;
  NC.i = Math.max(0, Math.min(i, NC.keys.length));
  NC.editing = false; NC.full = false;   // the next track starts with its names cut again
  NC.focusTo = NC.focusTo || 'head';     // and the focus on the heading, which reads out where you are
  ncRender();
}
function ncNext() { if (NC && !NC.busy) ncGoto(NC.i + 1); }
function ncBack() { if (NC && !NC.busy && NC.i > 0) ncGoto(NC.i - 1); }
function ncScope(scope) {
  if (!NC || NC.busy || NC.scope === scope) return;
  NC.scope = scope; NC.keys = ncList(scope, NC.files, NC.only); NC.i = 0; NC.editing = false; NC.full = false;
  ncRender();
}

/* ---------- decisions (all through /api/edit; DATA comes back fresh) ---------- */
/** the buttons that decide the current name: off while a decision is being saved (no second one for it) */
function ncBusy(on, msg, err) {
  if (!NC) return;
  NC.busy = on;
  NC.dlg.querySelectorAll('.nc-decide').forEach(b => { b.disabled = on || b.dataset.off === '1'; });
  const st = NC.dlg.querySelector('#nc-status');
  if (st) { st.textContent = msg || ''; st.classList.toggle('err', !!err); st.hidden = !msg; st.setAttribute('role', err ? 'alert' : 'status'); }
}
async function ncSave(body, advance = true) {
  const nc = NC, it = nc && nc.keys[nc.i]; if (!it || nc.busy) return;
  ncBusy(true, t('names.saving'));
  try {
    DATA = await api('/api/edit', { ...ncTarget(it), ...body });
    if (nc !== NC) { render(); return; }   // closed meanwhile: the lists still get the change
    nc.busy = false;
    if (advance) ncGoto(nc.i + 1);
    else { const was = nc.editing; nc.editing = false; nc.focusTo = was ? 'nc-edit' : ''; ncRender(); }
  } catch (e) {
    if (nc !== NC) return;
    // the error stays under the values; the choice, the typed text and every decision stay as they were
    ncBusy(false, t('names.saveFailed'), true);
  }
}
/** Keep: confirm the derived name as it is (stored as a confirmation, not a hand edit) */
function ncKeep() {
  const r = ncCurrent(); if (!r || NC.busy) return;
  // already decided; a kept name the file now contradicts is kept again with that difference seen
  if (r.edited || (r.name_ok && !r.check_name)) return ncNext();
  ncSave({ artist: r.artist, title: r.title, confirm: true });
}
function ncSwap() {
  const r = ncCurrent(); if (!r || NC.busy || NC.editing || !r.artist) return;
  ncSave({ artist: r.title, title: r.artist });
}
/** the file's own name (row.file_artist / file_title, only there when it differs), stored as a hand edit */
const ncHasFile = r => !!r && r.file_artist !== undefined && !!(r.file_artist || r.file_title);
function ncUseFile() {
  const r = ncCurrent(); if (!r || NC.busy || NC.editing || !ncHasFile(r)) return;
  ncSave({ artist: r.file_artist, title: r.file_title });
}
function ncEdit() {
  const r = ncCurrent(); if (!r || NC.busy) return;
  NC.editing = NC.keys[NC.i];   // the item whose form is open: its typed text survives a redraw of the same item
  ncRender();
}
function ncSaveEdit() {
  const a = NC && NC.dlg.querySelector('#nc-artist'), ti = NC && NC.dlg.querySelector('#nc-title');
  if (!a || !ti) return;
  const artist = a.value.trim(), title = ti.value.trim();
  if (!artist && !title) return ncReset();
  ncSave({ artist, title });
}
/** out of the edit form: nothing saved, the focus back on Edit */
function ncCancelEdit() { if (NC) { NC.editing = false; NC.focusTo = 'nc-edit'; ncRender(); } }
/** back to what DJ HQ reads from SoundCloud / the file name */
function ncReset() { ncSave({ artist: '', title: '' }, false); }
/** Show full names / Collapse names: every text of the current track whole (wrapping, selectable), or cut again.
 *  Only the view changes, in place: the edit form keeps both typed values and their carets, the focus stays on
 *  the button */
function ncFull() {
  if (!NC) return;
  NC.full = !NC.full;
  const body = NC.dlg.querySelector('.dlg-body'), fb = NC.dlg.querySelector('#nc-full');
  if (!body || !fb) return;
  body.classList.toggle('nc-full', NC.full);
  ncFullPaint(fb);
  if (!fb.hidden) { if (document.activeElement !== fb) fb.focus({ preventScroll: true }); }
  else { const h = NC.dlg.querySelector('.dlg-head h3'); if (h) h.focus({ preventScroll: true }); }   // nothing is cut any more
}
/** the button's label, icon and state, and whether it shows: only while a value is cut, or while they are whole */
function ncFullPaint(fb) {
  fb.setAttribute('aria-expanded', String(!!NC.full));
  fb.innerHTML = icon(NC.full ? 'chevronUp' : 'chevronDown') + esc(t(NC.full ? 'names.collapse' : 'names.showFull'));
  fb.hidden = !NC.full && ![...NC.dlg.querySelectorAll('.nc-clip')].some(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1);
}

/* ---------- rendering ---------- */
function ncState(r) {
  if (r.edited) return tag(t('tags.edited'), 'outline', 'pencil', t('names.editedTip'));
  if (r.check_name) return tag(t('tags.checkName'), 'warn', 'alert');
  if (r.name_ok) return tag(t('names.kept'), 'ok', 'check', t('names.keptTip'));
  return tag(t('names.looksRight'), 'outline', 'check');
}
/** the keys of the footer, only those that act right now: "Enter · Keep" one pair each, a pair never split */
function ncLegend(r) {
  const k = (key, label) => `<span class="nc-key"><kbd>${esc(key)}</kbd><span class="faint" aria-hidden="true"> · </span>${esc(t('names.legend.' + label))}</span>`;
  if (NC.editing) return k('Esc', 'cancelEdit');
  return [k('Enter', 'keep'), r.artist ? k('S', 'swap') : '', k('E', 'edit'), ncHasFile(r) ? k('F', 'useFile') : '',
    NC.i ? k('←', 'back') : '', k('→', 'skip'), k('Esc', 'close')].filter(Boolean).join('');
}
function ncRender() {
  if (!NC) return;
  const dlg = NC.dlg, done = NC.done;
  // a file that got matched meanwhile is no longer where it was: drop what's gone
  NC.keys = NC.keys.filter(it => ncRow(it));
  if (NC.i > NC.keys.length) NC.i = NC.keys.length;
  const r = ncCurrent();
  const n = NC.keys.length;
  const nCheck = ncList('check', NC.files, NC.only).length, nAll = ncList('all', NC.files, NC.only).length;
  const decided = NC.keys.filter(it => { const x = ncRow(it); return x.edited || x.name_ok; }).length;
  // the focus goes back where it was (the same control, drawn again), unless the step says where
  const act = document.activeElement, was = act && dlg.contains(act) ? (act.id || (act.dataset && act.dataset.scope ? 'scope-' + act.dataset.scope : '')) : '';
  const focusTo = NC.focusTo || was; NC.focusTo = '';
  // the open form of this same item drawn again: what was typed stays, in both fields, with each field's selection
  const fa = dlg.querySelector('#nc-artist'), ft = dlg.querySelector('#nc-title');
  const draft = r && NC.editing && NC.editing === NC.keys[NC.i] && fa && ft
    ? { artist: fa.value, title: ft.value, sel: [fa, ft].map(x => [x.selectionStart, x.selectionEnd, x.selectionDirection]) } : null;
  // the step: where you are; at the end how many names were decided (all of them: all done), never "done" for a skip
  const step = r ? t('common.iOfN', { i: I18N.num(NC.i + 1), n: I18N.num(n) }) + (decided ? ' · ' + tn('names.decided', decided) : '')
    : n && decided === n ? t('tags.allDone') + ' · ' + tn('names.decided', decided)
    : n ? t('names.decidedOf', { n: I18N.num(decided), total: I18N.num(n) }) : '';
  const head = `<div class="dlg-head">
      <div class="wt-top"><span class="wt-step">${esc(step)}</span>
        ${n ? `<span class="wt-bar"><i style="width:${Math.round(100 * Math.min(NC.i, n) / n)}%"></i></span>` : ''}</div>
      <div class="nc-headrow"><h3>${th('names.title')}</h3>
        <div class="seg" role="radiogroup" aria-label="${esc(t('names.which'))}">
          <button role="radio" id="scope-check" aria-checked="${NC.scope === 'check'}" class="${NC.scope === 'check' ? 'on' : ''}" data-scope="check">${esc(t('names.scopeCheck'))} <span class="n">${nCheck}</span></button>
          <button role="radio" id="scope-all" aria-checked="${NC.scope === 'all'}" class="${NC.scope === 'all' ? 'on' : ''}" data-scope="all">${esc(t('names.scopeAll'))} <span class="n">${nAll}</span></button>
        </div></div>
    </div>`;
  const wire = () => {
    dlg.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { NC.focusTo = 'scope-' + b.dataset.scope; ncScope(b.dataset.scope); });
    dlg.querySelector('[data-a=done]').onclick = () => done(true);
    dlgName(dlg);
    const h = dlg.querySelector('.dlg-head h3'); if (h) h.tabIndex = -1;
  };
  // the body keeps where it was scrolled while the same track is drawn again; another track starts at its top
  const oldBody = dlg.querySelector('.dlg-body'), top = focusTo === 'head' || !oldBody ? 0 : oldBody.scrollTop;
  const focus = () => {
    const b = dlg.querySelector('.dlg-body'); if (b) b.scrollTop = top;
    const el = focusTo && focusTo !== 'head' ? dlg.querySelector('#' + focusTo) : null;
    if (el && !el.disabled && el.getClientRects().length) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); }
    else { const h = dlg.querySelector('.dlg-head h3'); if (h) h.focus({ preventScroll: true }); }
  };
  if (!r) {
    // every name of the list decided: say so (the one green end); skipped ones left: the end of the list, plain,
    // with how many were decided; an empty list: plain too (nothing was checked here)
    const all = n && decided === n;
    dlg.innerHTML = head + `<div class="dlg-body">${emptyHtml(all ? emptyOf('checkCircle', 'names.allChecked', 'names.endText', 'green')
      : n ? { title: th('tags.endOfList'), text: esc(t('names.endCount', { n: I18N.num(decided), total: I18N.num(n) })) + ' ' + th('names.endText') }
      : emptyOf('', 'names.none', 'names.noneText'))}</div>
      <div class="dlg-foot">${n ? `<button class="btn" id="nc-back" onclick="ncBack()">${esc(t('common.back'))}</button>` : ''}<span class="spacer"></span><button class="btn btn-primary" id="nc-done" data-a="done">${esc(t('common.done'))}</button></div>`;
    wire(); focus();
    return;
  }
  const isTrack = NC.keys[NC.i].k === 't';
  // each value a cut line (.nc-clip) until Show full names: then whole, wrapping and selectable
  const src = isTrack
    ? `<div class="nc-src"><span class="nc-lbl">${esc(t('tags.onSoundCloud'))}</span><span class="nc-val nc-clip"><bdi>${esc(r.sc_title)}</bdi></span></div>
       <div class="nc-src"><span class="nc-lbl">${esc(t('names.uploadedBy'))}</span><span class="nc-val nc-clip"><bdi>${esc(r.user)}</bdi></span></div>`
    : `<div class="nc-src"><span class="nc-lbl">${esc(t('common.file'))}</span><span class="nc-val nc-clip"><bdi>${esc(r.name)}</bdi></span></div>`;
  const lArtist = esc(t('common.artist')), lTitle = esc(t('common.title'));
  const name = NC.editing
    ? `<div class="editform nc-edit">
         <input id="nc-artist" value="${esc(r.artist)}" placeholder="${lArtist}" aria-label="${lArtist}">
         <input id="nc-title" value="${esc(r.title)}" placeholder="${lTitle}" aria-label="${lTitle}">
         <div class="acts"><button class="btn btn-sm btn-primary" id="nc-save">${icon('check')}${esc(t('common.save'))}</button>
           <button class="btn btn-sm btn-ghost" id="nc-cancel">${esc(t('common.cancel'))}</button></div>
       </div>`
    : `<div class="nc-name">
         <div class="nc-row"><span class="nc-lbl">${lArtist}</span><span class="nc-big nc-clip">${r.artist ? `<bdi>${esc(r.artist)}</bdi>` : `<span class="faint">${esc(t('names.noArtist'))}</span>`}</span></div>
         <div class="nc-row"><span class="nc-lbl">${lTitle}</span><span class="nc-big nc-clip"><bdi>${esc(r.title)}</bdi></span></div>
       </div>`;
  const art = isTrack ? `<button class="wt-art nc-art${r.art ? '' : ' none'}" onclick="window.open('${esc(r.url)}','_blank','noopener')" title="${esc(t(extSource(r) ? extSource(r).open : 'common.openOnSoundCloud'))}">${
      r.art ? `<img src="${esc(r.art)}" alt="" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music')}</button>` : '';
  const why = r.edited ? t('names.byHand') : ncWhy(r);
  const sep = '<span class="faint"> · </span>';
  const off = c => c ? ' disabled data-off="1"' : '';
  const inFile = ncHasFile(r)
    ? `<div class="nc-src nc-file"><span class="nc-lbl">${esc(t('names.inFile'))}</span><span class="nc-val nc-clip">${
        r.file_artist ? `<bdi>${esc(r.file_artist)}</bdi>` : `<span class="faint">${esc(t('names.noArtist'))}</span>`}${sep}<bdi>${esc(r.file_title)}</bdi></span>
        <button class="btn btn-sm nc-usefile nc-decide" id="nc-usefile" onclick="ncUseFile()"${off(NC.editing)} title="${esc(t('names.useFileTip'))}">${icon('file')}${esc(t('names.useFile'))}</button></div>` : '';
  dlg.innerHTML = head + `
    <div class="dlg-body${NC.full ? ' nc-full' : ''}">
      <div class="wt-card">
        ${art}
        <div class="wt-info">
          ${src}
          ${name}
          ${inFile}
          <button class="btn btn-sm btn-ghost nc-fullbtn" id="nc-full" onclick="ncFull()" hidden></button>
          <div class="nc-status" id="nc-status" role="status" hidden></div>
          <div class="nc-why">${ncState(r)}<span>${esc(why)}</span></div>
          ${r.edited || r.name_ok ? `<button class="btn btn-sm btn-ghost nc-reset nc-decide" id="nc-reset" onclick="ncReset()" title="${esc(t('names.resetTip'))}">${icon('undo')}${esc(t('tags.backToAuto'))}</button>` : ''}
        </div>
      </div>
      <p class="nc-help">${th('names.sub')}</p>
    </div>
    <div class="dlg-foot nc-foot">
      <div class="nc-keys">${ncLegend(r)}</div>
      <div class="nc-btns">
        <button class="btn" id="nc-back" onclick="ncBack()" ${NC.i ? '' : 'disabled'}>${esc(t('common.back'))}</button>
        <button class="btn btn-ghost" id="nc-skip" onclick="ncNext()">${esc(t('common.skip'))}</button>
        <span class="spacer"></span>
        <button class="btn nc-decide" id="nc-edit" onclick="ncEdit()"${off(NC.editing)}>${icon('pencil')}${esc(t('common.edit'))}</button>
        <button class="btn nc-decide" id="nc-swap" onclick="ncSwap()"${off(NC.editing || !r.artist)} title="${esc(t('names.swapTip'))}">${icon('swap')}${esc(t('names.swap'))}</button>
        <button class="btn btn-primary nc-decide" id="nc-keep" onclick="ncKeep()"${off(NC.editing)} title="${esc(t('names.keepTip'))}">${icon('check')}${esc(t('names.keep'))}</button>
        <button class="btn" id="nc-done" data-a="done">${esc(t('common.done'))}</button>
      </div>
    </div>`;
  wire();
  // Show full names only when a value is cut (or while they are shown whole)
  ncFullPaint(dlg.querySelector('#nc-full'));
  if (NC.editing) {
    const a = dlg.querySelector('#nc-artist'), ti = dlg.querySelector('#nc-title');
    const onKey = e => { if (e.key === 'Enter') { e.preventDefault(); ncSaveEdit(); } };
    a.onkeydown = onKey; ti.onkeydown = onKey;
    dlg.querySelector('#nc-save').onclick = ncSaveEdit;
    dlg.querySelector('#nc-cancel').onclick = ncCancelEdit;
    if (!draft) { a.focus(); a.select(); return; }   // the form just opened: the artist, all of it selected
    // drawn again: the typed values and each field's selection back, the focus where it was (else the heading)
    const sel = () => [a, ti].forEach((x, k) => { try { x.setSelectionRange(...draft.sel[k]); } catch { /* not a text field */ } });
    a.value = draft.artist; ti.value = draft.title; sel();
    focus(); sel();
  } else focus();
}
