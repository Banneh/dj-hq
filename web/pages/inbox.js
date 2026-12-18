/* Page: Downloads — fresh downloads (in ~/Downloads by default) that match a track in
   this playlist, with one-click "Move into library" / "Upgrade". Audio that matches nothing
   is listed below that: it can be moved in as it is, or looked up on SoundCloud first and
   added to the playlist on the way (ibFind).
   Globals the shell relies on: loadInbox(), inboxMove(i), inboxMoveAll(), INBOX. */

let IB_BUSY = false;   // a scan is running

async function loadInbox({ quiet = false } = {}) {
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return;   // the tour shows sample data
  IB_BUSY = true;
  if (PAGE === 'inbox' && !quiet) render();   // show the spinner on Rescan while scanning
  const started = Date.now();
  try { INBOX = await api('/api/inbox', {}); if (typeof freeDlSeen === 'function') freeDlSeen(started); }
  catch (e) { INBOX = { error: e.message, err: e, items: [], others: 0, already: 0 }; }   // err: shown in the current language
  IB_BUSY = false;
  const moved = (INBOX && INBOX.moved) || [];
  if (moved.length) {   // auto-move (Settings) put files into the library: counts changed
    try { DATA = await api('/api/state'); } catch {}
    const names = moved.slice(0, 2).join(', ');
    toast((moved.length > 2 ? t('inbox.autoMovedMore', { names, n: I18N.num(moved.length - 2) }) : t('common.movedIn', { name: names })) + ibAiffKept(INBOX.aiff_kept),
      false, 0, undoAction(INBOX.moved_undo));
  }
  render();
}

const ibDir = () => {   // "~/Downloads"; very long paths shrink to "…/last/two"
  const p = shortPath(INBOX && INBOX.dir ? INBOX.dir : '~/Downloads');
  return p.length > 40 ? '…/' + p.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : p;
};
const ibMatches = (it, q) => !q || (it.artist + ' ' + it.title + ' ' + it.name).toLowerCase().includes(q);
const ibUnmatched = () => (INBOX && INBOX.unmatched) || [];
/** the downloads that match nothing and were hidden with Don't show (the Hidden group under Not in the playlist) */
const ibHidden = () => (INBOX && INBOX.hidden) || [];
/** the Hidden group is open (remembered with the app's other preferences); folded by default */
const IB_HID_KEY = 'inboxHiddenOpen';

/* ---------- row ---------- */
/** the downloaded file's own line: play, the name with its extension (the stem gives way), the labels; when the
 *  name is cut, "Show full name" under it opens the whole name (ibFit shows that button only then) */
const ibFileLine = (name, lead, tail) => `<div class="fp ib-fp" data-which="name"><div class="t-file">${lead}${fileNameHtml(name, { title: name, tail })}</div>
  <button type="button" class="fp-tog" onclick="fpToggle(this)" aria-expanded="false" hidden>${esc(t('common.name.show'))}</button>
  <div class="fp-full" dir="ltr" hidden><bdi>${esc(name)}</bdi></div></div>`;
/** after a draw or a resize: one width for the Length column of every group (the longest time shown, as wide as it
 *  is drawn, never cut), and the actions of a row under its text when the text would have less than 20
 *  characters' room beside them */
function ibFit() {
  const body = $('#page-body'); if (!body || PAGE !== 'inbox') return;
  const durs = [...body.querySelectorAll('.tr.ib-row .dur')];
  const w = Math.max(48, ...durs.map(d => Math.ceil(d.scrollWidth) + 2));
  body.style.setProperty('--ib-dur', w + 'px');
  body.querySelectorAll('.tr.ib-row').forEach(row => {
    const meta = row.querySelector('.t-meta'), acts = row.querySelector('.ib-acts'); if (!meta || !acts) return;
    const cs = getComputedStyle(row), gap = parseFloat(cs.columnGap) || 12;
    const inner = row.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const free = inner - 40 - w - acts.scrollWidth - 3 * gap;   // the text's room with the actions beside it
    const ch = parseFloat(getComputedStyle(meta).fontSize) * 0.6;
    row.classList.toggle('ib-wrap', free < 20 * ch);
  });
  fpFit(body);
}
window.addEventListener('resize', () => { if (PAGE === 'inbox') ibFit(); });
function ibRow(it) {
  const i = INBOX.items.indexOf(it);
  const tags = [ibMatchTag(it), ...ibFileTags(it)].filter(Boolean).join('');
  const up = it.action === 'upgrade';
  const curName = String(it.cur_file || '').split(/[\\/]/).pop();
  return `
    <div class="tr ib-row">
      ${(() => { const tr = DATA.tracks.find(x => x.id === it.id); return tr ? artHtml(tr) : '<span class="art none">' + icon('music') + '</span>'; })()}
      <div class="t-meta">
        <div class="t-title"><span title="${esc(it.title)}">${esc(it.title)}</span></div>
        <div class="t-sub">${esc(it.artist)}</div>
        ${ibFileLine(it.name, (!it.zip && INBOX.dir ? playBtn(joinPath(INBOX.dir, it.name), it.title, it.artist) : '') || icon('inbox'), `<span class="tags">${tags}</span>`)}
        ${up ? `<div class="t-file ib-up" title="${esc(it.cur_file + ' · ' + t('inbox.oldKeptTip'))}">${icon('arrowUp')}<span class="ib-up-tx">${
          th('inbox.replaces', { file: I18N.raw(fileNameHtml(curName, { cls: 'ib-cur' })) })}</span></div>` : ''}
      </div>
      <span class="dur">${esc(it.dur)}</span>
      <div class="cell r ib-acts"><button class="btn btn-sm btn-get ib-act" onclick="inboxMove(${i}, this)" title="${
        esc(t(up ? 'inbox.upgradeTip' : 'inbox.moveTip', { dir: ibDestShort() }))}">${
        up ? icon('arrowUp') + esc(t('tags.upgrade')) : icon('folderIn') + esc(t('tags.moveIn'))}</button><button class="btn btn-sm btn-ghost btn-icon" onclick="ibMoveTo(${i}, false, this)" title="${esc(t('inbox.moveToTip'))}">${icon('chevronDown')}</button></div>
    </div>`;
}

/** where a plain Move lands right now: the server's own answer (view dest, core.ts moveDest), which skips a stored
 *  folder that is gone from disk; src says which setting it is: the playlist's own folder, the collection's
 *  default, the folder picked last, the first root; {dir, src}. lib && lib.id: Settings passes {} when it has none */
function ibDestOf(lib) {
  const c = DATA.collection || { roots: [] };
  const dir = (lib && lib.id ? lib.dest : c.dest) || '';
  if (!dir) return { dir: '', src: '' };
  const is = p => !!p && p.replace(/[\\/]+$/, '') === dir.replace(/[\\/]+$/, '');
  return { dir, src: lib && is(lib.target) ? 'own' : is(c.move_target) ? 'default' : is(c.last_target) ? 'last' : 'first' };
}
function ibDest() { return ibDestOf((DATA.libraries || []).find(l => l.id === DATA.active)).dir; }
const ibDestShort = () => shortPath(ibDest());

/** pick a destination folder of the collection: a radio per folder (the roots, their subfolders one
    level at a time behind a separate expand button), the chosen path always shown under the list, and
    the footer button confirms; nothing happens on a click on a row but the choice. Resolves the path or
    null. Settings sets where new tracks go with it (nothing moves), so it passes its own heading and
    button (text keys). `act(dest)`: the work the confirmation starts (Downloads: the move); the dialog
    stays open, its button busy, until it ends. A late answer for a branch lands only in that branch. */
function ibPickDest({ title = 'inbox.dest.title', pick = 'inbox.dest.pick', act = null } = {}) {
  return dialog({
    title: th(title),
    sub: th('inbox.dest.sub'),
    body: `<div class="optlist dest-tree" id="dest-list" role="radiogroup" aria-label="${esc(t(title))}"><div class="empty ex-wait">${spin(t('inbox.dest.loading'))}</div></div>`,
    foot: `<span class="dest-sel" id="dest-sel" role="status"></span>
           <button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" data-a="pick" disabled>${icon(act ? 'folderIn' : 'check')}${esc(t(pick))}</button>`,
    open(dlg, done) {
      const list = dlg.querySelector('#dest-list'), selEl = dlg.querySelector('#dest-sel'), ok = dlg.querySelector('[data-a=pick]');
      let rows = [];   // { path, name, depth, has_dirs, expanded, loading, failed }
      let sel = '';    // the chosen path: it stays when its parent folds
      const indent = d => Math.min(d * 12, 48);
      const showSel = () => {
        selEl.innerHTML = sel ? `${esc(t('inbox.dest.dest'))} <span class="dest-path" title="${esc(sel)}">${esc(shortPath(sel))}</span>`
                              : `<span class="faint">${esc(t('inbox.dest.noneSel'))}</span>`;
        ok.disabled = !sel;
      };
      const paint = () => {
        // the focus comes back to the same control of the same folder after the list is drawn again
        const a = document.activeElement, row = a && list.contains(a) ? a.closest('.dest-row, .dest-err') : null;
        const keep = row ? { path: rows[+row.dataset.i] && rows[+row.dataset.i].path, what: a.matches('.dest-x') ? 'x' : a.matches('[data-retry]') ? 'retry' : 'pick' } : null;
        if (!rows.length) {
          list.innerHTML = emptyHtml({ ico: 'folder', title: th('inbox.dest.none') });
          return showSel();
        }
        list.innerHTML = rows.map((r, i) => `<div class="dest-row${r.path === sel ? ' on' : ''}" data-i="${i}" style="padding-left:${8 + indent(r.depth)}px">
            ${r.has_dirs ? `<button type="button" class="btn btn-ghost btn-sm btn-icon dest-x" data-x="${i}" aria-expanded="${r.expanded}"
                 aria-label="${esc(t(r.expanded ? 'inbox.dest.collapse' : 'inbox.dest.expand', { name: r.name }))}" title="${esc(t(r.expanded ? 'inbox.dest.collapse' : 'inbox.dest.expand', { name: r.name }))}">${
                 r.loading ? '<span class="spin"></span>' : icon(r.expanded ? 'chevronDown' : 'chevronRight')}</button>` : '<span class="dest-x-gap"></span>'}
            <label class="dest-lbl"><input type="radio" name="dest-pick" value="${i}"${r.path === sel ? ' checked' : ''}>${icon('folder')}<span class="fn" title="${esc(r.path)}">${esc(r.name)}</span></label>
          </div>${r.failed ? `<div class="dest-err" data-i="${i}" role="alert" style="padding-left:${8 + indent(r.depth + 1)}px">${icon('alert')}<span>${esc(t('inbox.dest.failedSub'))}</span>
            <button type="button" class="btn btn-sm" data-retry="${i}">${esc(t('common.tryAgain'))}</button></div>` : ''}`).join('');
        list.querySelectorAll('input[name=dest-pick]').forEach(el => el.onchange = () => { sel = rows[+el.value].path; paint(); });
        list.querySelectorAll('.dest-x').forEach(el => el.onclick = () => expand(rows[+el.dataset.x]));
        list.querySelectorAll('[data-retry]').forEach(el => el.onclick = () => expand(rows[+el.dataset.retry]));
        showSel();
        if (keep && keep.path) {
          const k = rows.findIndex(r => r.path === keep.path);
          const el = k < 0 ? null : keep.what === 'x' ? list.querySelector(`[data-x="${k}"]`)
            : keep.what === 'retry' ? (list.querySelector(`[data-retry="${k}"]`) || list.querySelector(`[data-x="${k}"]`))
            : list.querySelector(`input[name=dest-pick][value="${k}"]`);
          if (el) el.focus();
        }
      };
      const expand = async r => {
        if (!r || r.loading) return;
        if (r.expanded) {   // fold: drop the deeper rows under it (the choice stays, the footer names it)
          const i = rows.indexOf(r);
          let j = i + 1;
          while (j < rows.length && rows[j].depth > r.depth) j++;
          rows.splice(i + 1, j - i - 1);
          r.expanded = false;
          return paint();
        }
        r.loading = true; r.failed = false; paint();
        let kids = null;
        try {
          const res = await api('/api/move-targets', { under: r.path });
          kids = ((res.targets && res.targets[0] && res.targets[0].dirs) || []).map(d => ({ path: d.path, name: d.name, depth: r.depth + 1, has_dirs: d.has_dirs, expanded: false }));
        } catch { /* this branch only: the rest stays usable */ }
        r.loading = false;
        const i = rows.indexOf(r);
        if (i < 0) return;   // the list was read again meanwhile
        if (kids) { rows.splice(i + 1, 0, ...kids); r.expanded = true; } else r.failed = true;
        paint();
      };
      const load = () => {
        list.innerHTML = `<div class="empty ex-wait">${spin(t('inbox.dest.loading'))}</div>`;
        api('/api/move-targets', {}).then(res => {
          rows = (res.targets || []).map(tr => ({ path: tr.path, name: tr.name, depth: 0, has_dirs: (tr.dirs || []).length > 0, expanded: false }));
          paint();
          const first = list.querySelector('input[name=dest-pick]');
          if (first) first.focus();
        }, e => {
          list.innerHTML = emptyHtml({ ico: 'alert', title: th('inbox.dest.failed'), text: errHtml(e),
            acts: `<button type="button" class="btn btn-sm" data-reload>${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
          const b = list.querySelector('[data-reload]');
          if (b) { b.onclick = load; b.focus(); }
          showSel();
        });
      };
      ok.onclick = async () => {
        if (!sel) return;
        if (!act) return done(sel);
        ok.disabled = true; dlg.querySelector('[data-close]').disabled = true;
        ok.innerHTML = spin(t('inbox.dest.moving'));
        try { await act(sel); } finally { done(sel); }
      };
      showSel();
      load();
    },
  });
}

/** Move to a chosen folder: the picker, and its confirmation is the one move (matched rows and unmatched ones) */
async function ibMoveTo(i, other, btn) {
  const it = other ? ibUnmatched()[i] : (INBOX && INBOX.items[i]);
  if (!it) return;
  await ibPickDest({ act: async dest => {
    if (btn) btn.disabled = true;
    try {
      DATA = await api('/api/inbox-move', { file: it.name, zip: it.zip || undefined, ...(other ? {} : { id: it.id }), dest });
      toast(t('inbox.dest.moved', { file: it.name, dest: shortPath(dest) }), false, 0, ibUndo());
    } catch (e) { toast(t('inbox.dest.moveFailed') + ' ' + errText(e), true); }
    await loadInbox();
  } });
}

/** the same length: within the 2 s auto-move allows (core.ts inboxView). SoundCloud's length is cut to whole seconds
 *  and the file's is rounded, so a file exactly as long as the track often reads +1 s */
const ibSameLength = it => Math.abs(it.dur_diff) <= 2;
/** the same name and the same length: what auto-move would move */
const ibExact = it => Math.round(it.score * 100) >= 100 && ibSameLength(it);
/** how well a download fits its track, as one label: Exact match, or Close match with what differs (the length, or the
 *  name when the length agrees). Work through shows this same label on the file it finds (pages/workthrough.js) */
function ibMatchTag(it) {
  // the track's own Free DL brought it: no guess about the name
  if (it.from_dl) return tag(t('inbox.fromDl'), 'ok', 'download', t('inbox.fromDlTip'));
  if (ibExact(it)) return tag(t('tags.exactMatch'), 'ok', 'check', t('inbox.exactTip'));
  const pct = Math.round(it.score * 100);
  const diff = ibSameLength(it) ? t('inbox.nameDiffers') : (it.dur_diff > 0 ? '+' : '−') + Math.abs(it.dur_diff) + ' s';
  return tag(t('inbox.closeMatch', { diff }), Math.abs(it.dur_diff) > 10 ? 'warn' : '', '', t('inbox.closeMatchTip', { pct }));
}
/** the list's order: exact matches first, then the newest (when the scan says when a file came;
 *  otherwise the server's order). INBOX.items keeps its order: the buttons move by its index */
function ibSorted(items) {
  const when = it => it.mtime || it.added || 0;
  return items.map((it, k) => [it, k]).sort(([a, i], [b, j]) => (ibExact(b) - ibExact(a)) || (when(b) - when(a)) || (i - j)).map(([it]) => it);
}

/* ---------- a download that matches nothing in the playlist ---------- */
/** MP3 · zip (its name in the tooltip, so the file name keeps its room) */
const ibFileTags = it => [
  it.lossy ? tag('MP3', 'mono', '', t('tags.lossyTip')) : '',
  it.zip ? tag(t('inbox.zip'), 'info', 'folder', t('inbox.fromZip', { zip: it.zip }) + ' · ' + t('inbox.fromZipTip')) : '',
];
function ibOtherRow(it) {
  const i = ibUnmatched().indexOf(it);
  const tags = ibFileTags(it).filter(Boolean).join('');
  return `
    <div class="tr ib-row ib-other">
      <span class="art none">${icon('music')}</span>
      <div class="t-meta">
        <div class="t-title"><span title="${esc(it.title || it.name)}">${esc(it.title || it.name)}</span></div>
        <div class="t-sub">${esc(it.artist || '')}</div>
        ${ibFileLine(it.name, (!it.zip && INBOX.dir ? playBtn(joinPath(INBOX.dir, it.name), it.title || it.name, it.artist || '') : '') || icon('inbox'), tags ? `<span class="tags">${tags}</span>` : '')}
      </div>
      <span class="dur">${esc(it.dur)}</span>
      <div class="cell r ib-acts">
        ${scopeAll() || scOff() ? '' : `<button class="btn btn-sm btn-accent" onclick="ibFind(${i})" title="${esc(t('inbox.findTip'))}">${icon('search')}${esc(t('tags.findOnSc'))}</button>`}
        <button class="btn btn-sm btn-ghost" onclick="ibMoveOther(${i}, this)"${scopeAll() ? '' : ` title="${esc(t('inbox.moveOtherTip', { dir: ibDestShort() }))}"`}>${icon('folderIn')}${esc(t('inbox.move'))}</button>
        <button class="btn btn-sm btn-ghost btn-icon" onclick="ibOtherMenu(${i}, this)" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('inbox.moreTip'))}" title="${esc(t('inbox.moreTip'))}">${icon('chevronDown')}</button>
      </div>
    </div>`;
}
/** the chevron of a download that matches nothing: move it to a folder of your choice, or hide it */
function ibOtherMenu(i, anchor) {
  showMenu(anchor, [
    { label: t('inbox.moveToMenu'), icon: 'folder', hint: t('inbox.moveToTip'), onclick: () => ibMoveTo(i, true, anchor) },
    '-',
    { label: t('inbox.hide'), icon: 'minusCircle', hint: scopeAll() ? '' : t('inbox.hideTip'), onclick: () => ibSetHidden(ibUnmatched()[i], true) },
  ], { align: 'right' });
}
/** a hidden download: the same row without its actions, and Show again */
function ibHiddenRow(it) {
  const i = ibHidden().indexOf(it);
  const tags = ibFileTags(it).filter(Boolean).join('');
  return `
    <div class="tr ib-row ib-other ib-hidden">
      <span class="art none">${icon('music')}</span>
      <div class="t-meta">
        <div class="t-title"><span title="${esc(it.title || it.name)}">${esc(it.title || it.name)}</span></div>
        <div class="t-sub">${esc(it.artist || '')}</div>
        ${ibFileLine(it.name, (!it.zip && INBOX.dir ? playBtn(joinPath(INBOX.dir, it.name), it.title || it.name, it.artist || '') : '') || icon('inbox'), tags ? `<span class="tags">${tags}</span>` : '')}
      </div>
      <span class="dur">${esc(it.dur)}</span>
      <div class="cell r ib-acts">
        <button class="btn btn-sm btn-ghost" onclick="ibSetHidden(ibHidden()[${i}], false, this)"${scopeAll() ? '' : ` title="${esc(t('inbox.unhideTip'))}"`}>${icon('eye')}${esc(t('inbox.unhide'))}</button>
      </div>
    </div>`;
}
/** Don't show (hidden: true) / Show again: the row changes lists at once, the app remembers it */
async function ibSetHidden(it, hidden, btn) {
  if (!it || !INBOX) return;
  if (btn) btn.disabled = true;
  const from = hidden ? INBOX.unmatched : INBOX.hidden, to = hidden ? (INBOX.hidden || (INBOX.hidden = [])) : INBOX.unmatched;
  const k = (from || []).findIndex(x => x.name === it.name && (x.zip || '') === (it.zip || ''));
  if (k >= 0) { to.push(from.splice(k, 1)[0]); INBOX.others = INBOX.unmatched.length; render(); }
  try { await api('/api/inbox/hide', { file: it.name, zip: it.zip || undefined, hidden }); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); await loadInbox({ quiet: true }); return; }
  if (k < 0) await loadInbox({ quiet: true });   // the list was read again meanwhile
  if (hidden) toast(t('inbox.hiddenDone', { name: it.name }), false, 0, { label: t('common.undo'), onclick: () => ibSetHidden(it, false) });
}
/** the Hidden group: a heading that folds and unfolds, the rows under it when open */
function ibHiddenSec(list) {
  if (!list.length) return '';
  const open = !!PREFS[IB_HID_KEY];
  return `
    <button class="section ib-hid-head" onclick="setPref(IB_HID_KEY, ${open ? 'false' : 'true'}); render()" aria-expanded="${open ? 'true' : 'false'}" title="${esc(t(open ? 'inbox.hiddenFold' : 'inbox.hiddenUnfold'))}">${
      icon(open ? 'chevronDown' : 'chevronRight')}${esc(t('inbox.hiddenHead'))} ${badge(list.length)}<span class="hint">${esc(t('inbox.hiddenHint'))}</span></button>
    ${open ? `<div class="table">${list.map(ibHiddenRow).join('')}</div>` : ''}`;
}
/** move an unmatched download in as it is (it lands on Not in playlist) */
async function ibMoveOther(i, btn) {
  const it = ibUnmatched()[i];
  if (!it) return;
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t('common.moving')); }
  try {
    DATA = await api('/api/inbox-move', { file: it.name, zip: it.zip || undefined });
    toast(t('inbox.movedOther', { name: it.name }), false, 0, ibUndo());
  } catch (e) { toast(t('common.moveFailed', { msg: errText(e) }), true); }
  await loadInbox();
}
/** look an unmatched download up on SoundCloud; picking a track moves the file in, remembers
 *  the track for it (or matches it when the track is in the playlist already) and, when the
 *  box is ticked, adds the track to the playlist on SoundCloud right away */
function ibFind(i) {
  const it = ibUnmatched()[i]; if (!it) return;
  const q0 = ((it.artist || '') + ' ' + (it.title || '')).trim() || it.name.replace(/\.[^.]+$/, '');
  const canAdd = typeof scCan === 'function' && scCan();
  dialog({
    title: th('inbox.find.title'),
    sub: th(canAdd ? 'inbox.find.subAdd' : 'inbox.find.sub', { name: it.name, dur: it.dur }),
    body: findBoxHtml(q0),
    foot: `${canAdd ? `<label class="ib-addopt"><input type="checkbox" id="ib-add" checked> ${esc(t('inbox.find.alsoAdd'))}</label>`
                    : `<span class="faint ib-addopt">${esc(t(scOn() ? 'inbox.find.laterSignIn' : 'inbox.find.later'))}</span>`}
           <span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>`,
    open(dlg, done) {
      const list = dlg.querySelector('#flist'), qin = dlg.querySelector('#fq'), go = dlg.querySelector('#fgo');
      const search = async () => {
        go.disabled = true;
        list.innerHTML = `<div class="empty ex-wait">${spin(t('common.searching'))}</div>`;
        try {
          const r = await api('/api/inbox-find', { file: it.name, zip: it.zip || undefined, q: qin.value });
          list.innerHTML = r.candidates.length ? r.candidates.map(exCandidate).join('') : emptyHtml(emptyOf('search', 'common.noResults', 'tags.find.shorter'));
          list.querySelectorAll('.opt').forEach(b => b.onclick = () => {
            const add = dlg.querySelector('#ib-add');
            done({ track: r.candidates[+b.dataset.k], add: !!(add && add.checked) });
          });
        } catch (e) {
          list.innerHTML = emptyHtml({ ico: 'alert', title: th('tags.find.failed'), text: errHtml(e) });
        }
        go.disabled = false;
      };
      go.onclick = search;
      qin.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); search(); } };
      search();
    },
  }).then(async r => {
    if (!r) return;
    const c = r.track, what = `${c.user} - ${c.title}`;
    try {
      DATA = await api('/api/inbox-move', { file: it.name, zip: it.zip || undefined, track: c });
    } catch (e) { toast(t('common.moveFailed', { msg: errText(e) }), true); await loadInbox(); return; }
    if (c.in_playlist) toast(t('inbox.find.matched', { num: c.in_playlist }), false, 0, ibUndo());
    else if (r.add && typeof scCan === 'function' && scCan()) {
      try {
        DATA = await api('/api/sc/add', { url: c.url });
        // another SoundCloud write: Discover's last removal can no longer be undone (an add that changed nothing is none)
        if (typeof dcUndoDrop === 'function' && !(DATA.sc_result && DATA.sc_result.unchanged)) dcUndoDrop();
        if (typeof LIKES !== 'undefined' && LIKES) LIKES = null;
        toast(t('inbox.find.added', { what }));
      } catch (e) { toast(t('inbox.find.addFailed', { what, msg: errText(e) }), true); }
    } else toast(t('inbox.find.movedAs', { what }), false, 0, ibUndo());
    await loadInbox();
  });
}

/* ---------- actions ---------- */
/** the Undo of the move just made (the file goes back to the downloads folder) */
const ibUndo = () => undoAction(DATA && DATA.move_report && DATA.move_report.undo);
/** " · 1 file was kept as WAV: <why>" after a move with AIFF instead of WAV on, when a WAV couldn't be converted */
const ibAiffKept = items => items && items.length ? ' · ' + tn('inbox.aiffKept', items.length) + ': ' + errLine(items[0]) : '';
async function inboxMove(i, btn) {
  const it = INBOX && INBOX.items[i];
  if (!it) return;
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t(it.action === 'upgrade' ? 'inbox.upgrading' : 'common.moving')); }
  try {
    DATA = await api('/api/inbox-move', { file: it.name, id: it.id, zip: it.zip || undefined });
    // the moved file's name (move_report.key is its whole new path; an AIFF made on the way in keeps its .aiff name)
    const movedName = String((DATA.move_report && DATA.move_report.key) || it.name).split(/[\\/]/).pop();
    toast(t(it.action === 'upgrade' ? 'inbox.upgraded' : 'common.movedIn', { name: movedName }) + ibAiffKept(DATA.move_report && DATA.move_report.aiff_kept), false, 0, ibUndo());
  } catch (e) { toast(t('common.moveFailed', { msg: errText(e) }), true); }
  await loadInbox();
}

async function inboxMoveAll() {
  const items = INBOX ? INBOX.items : [];
  if (!items.length) return;
  const ups = items.filter(it => it.action === 'upgrade').length;
  const ok = await uiConfirm({
    title: tn('inbox.moveAll.title', items.length),
    body: `<p>${th('inbox.moveAll.body', { dir: ibDir() })}</p>${ups ? `<p>${tnh('inbox.moveAll.ups', ups)}</p>` : ''}`,
    ok: t('inbox.moveAll.ok'), icon: 'folderIn',
  });
  if (!ok) return;
  const b = $('#ib-moveall');
  if (b) { b.disabled = true; b.innerHTML = spin(t('common.moving')); }
  try {
    DATA = await qTask(t('app.queue.moveAll', { lib: qLib() }), () => api('/api/inbox-move-all', {}));
    const [msg, err] = fileReport(DATA.inbox_report, 'inbox.moveAll.failed', 'inbox.moveAll.done');
    toast(msg + ibAiffKept(DATA.inbox_report && DATA.inbox_report.aiff_kept), err, 0, undoAction(DATA.inbox_report && DATA.inbox_report.undo));
  } catch (e) { toast(t('inbox.moveAll.error', { msg: errText(e) }), true); }
  await loadInbox();
}

/* ---------- page ---------- */
PAGES.inbox = {
  title: () => t('app.nav.inbox'),
  get search() { return t('inbox.search'); },
  onShow: loadInbox,
  sub: () => {
    if (!INBOX) return th('inbox.sub.scanning');
    const dir = I18N.raw(`<b title="${esc(INBOX.dir || '')}">${esc(ibDir())}</b>`);
    if (INBOX.error) return th('inbox.sub.failed', { dir });
    if (INBOX.exists === false) return th('inbox.sub.noFolder', { dir });
    const n = INBOX.items.length, all = scopeAll();
    // without a playlist there is nothing to match against: the list's own heading counts the new files
    const parts = all ? [] : [n ? tnh('inbox.sub.matches', n, { dir }) : th('inbox.sub.noMatches', { dir })];   // facts that wrap whole
    if (INBOX.already) parts.push(th('inbox.sub.already', { n: I18N.num(INBOX.already) }));
    const o = ibUnmatched().length;
    if (o && !all) parts.push(tnh('inbox.sub.others', o));
    const zipErrs = INBOX.zip_error_items && INBOX.zip_error_items.length ? INBOX.zip_error_items : (INBOX.zip_errors || []);
    if (zipErrs.length) parts.push(`<span title="${esc(zipErrs.map(it => errLine(it)).join('\n'))}">${tnh('inbox.sub.zipErrors', zipErrs.length)}</span>`);
    return factsHtml(parts);
  },
  actions: () => {
    const n = INBOX && !INBOX.error ? INBOX.items.length : 0;
    // while it scans, the spinner stands in for the icon and the label stays ("Scanning…" is only read out): a button that grew pushed the actions under the title for as long as the scan ran
    return `<button class="btn" onclick="loadInbox()" ${IB_BUSY ? `disabled aria-label="${esc(t('inbox.scanningShort'))}"` : ''} title="${esc(t('inbox.rescanTip'))}">${IB_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>${
      n > 1 ? `<button class="btn btn-primary" id="ib-moveall" onclick="inboxMoveAll()" title="${esc(t('inbox.moveAll.tip'))}">${icon('folderIn')}${esc(t('inbox.moveAll.button', { n: I18N.num(n) }))}</button>` : ''}`;
  },
  body: q => ibBody(q),
  after: ibFit,
};
/** the Downloads list (the page body) */
function ibBody(q) {
  const head = `<div class="thead ib-row"><span></span><span>${esc(t('inbox.head'))}</span><span class="r">${esc(t('common.length'))}</span><span></span></div>`;
  const frame = inner => `<div class="table">${head}${inner}</div>`;
  if (!INBOX) return `<div class="table"><div class="empty"><span class="spin ib-spin"></span><p>${th('inbox.scanningDir', { dir: ibDir() })}</p></div></div>`;
  if (INBOX.error) return frame(emptyHtml({ ico: 'alert', title: th('inbox.failedTitle'), text: errHtml(INBOX.err || INBOX.error),
    acts: `<button class="btn" onclick="loadInbox()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` }));
  if (INBOX.exists === false) return frame(emptyHtml({ ico: 'folder', title: th('inbox.noFolderTitle'), text: th('inbox.noFolderText', { dir: ibDir() }) }));
  const items = INBOX.items.filter(it => ibMatches(it, q));
  const others = ibUnmatched().filter(it => ibMatches(it, q));
  // audio that matches nothing in the playlist, under its own heading; in the whole collection, every new download
  const all = scopeAll();
  const otherSec = others.length ? `
    <div class="section">${esc(t(all ? 'inbox.allTitle' : 'inbox.others'))} ${badge(others.length)}${all || scOff() ? '' : `<span class="hint">${esc(t('inbox.othersHint'))}</span>`}</div>
    <div class="table">${others.map(ibOtherRow).join('')}</div>` : '';
  const hidSec = ibHiddenSec(ibHidden().filter(it => ibMatches(it, q)));
  if (!INBOX.items.length && !ibUnmatched().length) return frame(emptyHtml({ ico: 'inbox', kind: 'accent', title: th('inbox.emptyTitle'),
    text: (all ? '' : th('inbox.emptyText')) + (INBOX.already ? `<br><span class="faint">${tnh('inbox.emptyAlready', INBOX.already, { dir: ibDir() })}</span>` : '') })) + hidSec;
  if (!items.length && !others.length) return frame(emptyHtml(emptyOf('search', 'inbox.noMatchTitle', 'common.tryOtherSearch'))) + hidSec;
  if (!items.length) return (q || all ? '' : frame(emptyHtml(emptyOf('inbox', 'inbox.nothingTitle', 'inbox.nothingText')))) + otherSec + hidSec;
  return frame(ibSorted(items).map(ibRow).join('')) + otherSec + hidSec;
}
