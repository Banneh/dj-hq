/* Page: Downloads — fresh downloads (in ~/Downloads by default) that match a track in
   this playlist, with one-click "Move to the collection" / "Swap for lossless"; under them the
   other files of tracks you have already (INBOX.spares). Audio that matches nothing is listed
   below that: it can be moved in as it is (also several picked rows at once, IB_PICK), or looked
   up on SoundCloud first and added to the playlist on the way (ibFind). A move that would put a
   file you have into the backups is asked about first (ibAskReplace) and names that file in
   `replace`; a move that fails says why in the file's row (IB_FAIL).
   Globals the shell relies on: loadInbox(), inboxMove(row), inboxMoveAll(), INBOX. */

let IB_BUSY = false;   // a scan is running

async function loadInbox({ quiet = false } = {}) {
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return;   // the tour shows sample data
  IB_BUSY = true;
  if (PAGE === 'inbox' && !quiet) render();   // show the spinner on Rescan while scanning
  const started = Date.now();
  try { INBOX = await api('/api/inbox', {}); if (typeof freeDlSeen === 'function') freeDlSeen(started); }
  catch (e) { INBOX = { error: e.message, err: e, items: [], others: 0, already: 0 }; }   // err: shown in the current language
  IB_BUSY = false;
  if (INBOX && !INBOX.error) {
    const live = new Set([...INBOX.items, ...(INBOX.spares || []), ...ibUnmatched(), ...ibHidden()].map(ibKey));
    for (const k of IB_FAIL.keys()) if (!live.has(k)) IB_FAIL.delete(k);
    IB_PICK.prune(ibUnmatched().map(ibKey));
  }
  const moved = (INBOX && INBOX.moved) || [];
  if (moved.length) {   // auto-move (Settings) put files into the library: counts changed
    try { DATA = await api('/api/state'); } catch {}
    const names = moved.slice(0, 2).join(', ');
    toast((moved.length > 2 ? t('inbox.autoMovedMore', { names, n: I18N.num(moved.length - 2) }) : t('common.movedIn', { name: names })) + ibAiffKept(INBOX.aiff_kept),
      false, 0, undoAction(INBOX.moved_undo));
  }
  render();
}

/** a folder as a line names it: very long paths shrink to "…/last/two" */
const ibShortDir = dir => {
  const p = shortPath(dir);
  return p.length > 40 ? '…/' + p.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : p;
};
const ibDir = () => ibShortDir(INBOX && INBOX.dir ? INBOX.dir : '~/Downloads');   // "~/Downloads"
const ibMatches = (it, q) => !q || (it.artist + ' ' + it.title + ' ' + it.name).toLowerCase().includes(q);
/** what moving many takes: of the rows the search shows, the best file of each track */
function ibBestRows() {
  const q = Q.trim().toLowerCase();
  return INBOX && !INBOX.error ? ibSorted(INBOX.items.filter(it => it.best && ibMatches(it, q))) : [];
}
/** of listed downloads, the one for track `id`: the best where several wait, else the first */
const ibFirstOf = (items, id) => items.find(it => it.id === id && it.best) || items.find(it => it.id === id) || null;
/** a run of several moves is going */
const ibMoving = () => !!(IB_REP.state && IB_REP.state.busy);
const ibUnmatched = () => (INBOX && INBOX.unmatched) || [];
const ibSpares = () => (INBOX && INBOX.spares) || [];
/** the rows of `INBOX.<kind>` by their place, for a row's buttons */
const ibList = kind => (INBOX && INBOX[kind]) || [];
/** a download by itself: its name, or the zip it sits in and its place there */
const ibKey = it => (it.zip || '') + '//' + (it.entry || it.name);
/** what a request names a download by: the file, and for one inside a zip the entry and the archive as it was read */
const ibRef = it => ({ file: it.name, ...(it.zip ? { zip: it.zip, ...(it.entry ? { entry: it.entry, zip_stamp: it.zip_stamp } : {}) } : {}) });
/** what a row showed: the file (of a zip: as it was read), its track and the file it replaces. A button carries
 *  this, never a place in a list: the list may have been read again since the row was drawn */
const ibRowId = it => JSON.stringify([ibKey(it), it.zip_stamp || '', String(it.id ?? ''), it.cur_file || '', it.cur_stamp || '']);
const ibData = it => `data-row="${esc(ibRowId(it))}"`;
/** the row a button was drawn for, as `list` has it now; when it hasn't, the page says so and shows the list */
function ibAt(list, row) {
  const it = (list || []).find(x => ibRowId(x) === row) || null;
  if (!it) { toast(t('inbox.changed')); render(); }
  return it;
}
/** the name a row shows: with its folder in the zip when the zip holds that name twice */
const ibShownName = it => it.dup ? it.entry : it.name;
/** the moves that failed and why, by ibKey: the line in the row, gone after a move that worked */
const IB_FAIL = new Map();
/** the keys of the two lists in the order on screen (the matched and spare rows, then Not in the playlist) */
let IB_KEYS_M = [], IB_KEYS_O = [];
const IB_PICK = listPick({ id: 'inbox.other', unit: 'files', keys: () => IB_KEYS_O });
const IB_NAV = listNav({ id: 'inbox', root: '#ib-matched', keys: () => IB_KEYS_M });
const IB_NAV_O = listNav({ id: 'inbox.other', root: '#ib-other', keys: () => IB_KEYS_O, pick: IB_PICK });
/** the report of a run of several moves, above the lists */
const IB_REP = runReport({ id: 'inbox' });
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
    const box = row.classList.contains('ib-pick') ? 28 + gap : 0;
    const free = inner - 40 - w - box - acts.scrollWidth - 3 * gap;   // the text's room with the actions beside it
    const ch = parseFloat(getComputedStyle(meta).fontSize) * 0.6;
    row.classList.toggle('ib-wrap', free < 20 * ch);
  });
  fpFit(body);
}
window.addEventListener('resize', () => { if (PAGE === 'inbox') ibFit(); });
const ibPlay = (it, title) => (!it.zip && INBOX.dir ? playBtn(joinPath(INBOX.dir, it.name), title, it.artist || '') : '') || icon('inbox');
const ibCurName = it => String(it.cur_file || '').split(/[\\/]/).pop();
/** the artwork of the track a row is for, else a note */
const ibTrackArt = it => { const tr = DATA.tracks.find(x => x.id === it.id); return tr ? artHtml(tr) : '<span class="art none">' + icon('music') + '</span>'; };
const ibMeta = (it, title, tags, more = '') => `
      <div class="t-meta" role="gridcell">
        <div class="t-title"><span title="${esc(title)}">${esc(title)}</span></div>
        <div class="t-sub">${esc([it.artist, whenText(it.added)].filter(Boolean).join(' · '))}</div>
        ${ibFileLine(ibShownName(it), ibPlay(it, title), tags ? `<span class="tags">${tags}</span>` : '')}${more}
      </div>`;
/** why the last move of this file failed: the answer to a move made here, else what the scan remembers */
const ibFailOf = it => IB_FAIL.get(ibKey(it)) || it.move_error || null;
/** the failure's line in its row; a folder that cannot take the file gets the way to another one.
 *  It is read out at once only for a move the user made */
function ibFailLine(it, kind) {
  const e = ibFailOf(it);
  if (!e) return '';
  const other = e.code === 'move_denied' || e.code === 'name_taken';
  return `<div class="ib-fail"${IB_FAIL.has(ibKey(it)) ? ' role="alert"' : ''}>${icon('alert')}<span>${esc(errText(e))}</span>${
    other ? `<button type="button" class="btn btn-sm" ${ibData(it)} onclick="ibMoveTo(ibAt(ibList('${kind}'), this.dataset.row), this)">${icon('folder')}${esc(t('inbox.pickOther'))}</button>` : ''}</div>`;
}
const ibMoreBtn = (fn, it) => `<button class="btn btn-sm btn-ghost btn-icon" ${ibData(it)} onclick="${fn}(this.dataset.row, this)" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('inbox.moreTip'))}" title="${esc(t('inbox.moreTip'))}">${icon('chevronDown')}</button>`;
const ibRowAttrs = (nav, it) => `${nav.attrs(ibKey(it))} role="row"`;
function ibRow(it) {
  const tags = [ibMatchTag(it), ...ibFileTags(it),
    it.rivals > 1 ? tag(tn('inbox.rivals', it.rivals), 'outline', '', t('inbox.rivalsTip')) : ''].filter(Boolean).join('');
  const up = it.action === 'upgrade';
  const replaces = up ? `<div class="t-file ib-up" title="${esc(it.cur_file + ' · ' + t('inbox.oldKeptTip'))}">${icon('arrowUp')}<span class="ib-up-tx">${
    th('inbox.replaces', { file: I18N.raw(fileNameHtml(ibCurName(it), { cls: 'ib-cur' })) })}</span></div>` : '';
  return `
    <div class="tr ib-row" ${ibRowAttrs(IB_NAV, it)}>
      <span role="gridcell">${ibTrackArt(it)}</span>${ibMeta(it, it.title, tags, replaces + ibFailLine(it, 'items'))}
      <span class="dur" role="gridcell">${esc(it.dur)}</span>
      <div class="cell r ib-acts" role="gridcell"><button class="btn btn-sm btn-get ib-act" ${ibData(it)} onclick="inboxMove(this.dataset.row, this)" title="${
        esc(t(up ? 'inbox.upgradeTip' : 'inbox.moveTip'))}">${
        up ? icon('arrowUp') + esc(t('inbox.swap')) : icon('folderIn') + esc(t('inbox.moveInto'))}</button>${ibMoreBtn('ibRowMenu', it)}</div>
    </div>`;
}
/** another file of a track you have a file of: it only replaces that file, from its menu */
function ibSpareRow(it) {
  const tags = [tag(t('inbox.spare'), 'outline', ''), ...ibFileTags(it)].filter(Boolean).join('');
  return `
    <div class="tr ib-row" ${ibRowAttrs(IB_NAV, it)}>
      <span role="gridcell">${ibTrackArt(it)}</span>${ibMeta(it, it.title, tags, ibFailLine(it, 'spares'))}
      <span class="dur" role="gridcell">${esc(it.dur)}</span>
      <div class="cell r ib-acts" role="gridcell">${ibMoreBtn('ibSpareMenu', it)}</div>
    </div>`;
}
/** the chevron of a matched download */
function ibRowMenu(row, anchor) {
  const it = ibAt(ibList('items'), row);
  if (!it) return;
  showMenu(anchor, [
    { label: t('inbox.moveToMenu'), icon: 'folder', onclick: () => ibMoveTo(it, anchor) },
    { label: t('inbox.notThis'), icon: 'x', onclick: () => ibNot(it, it.id, true) },
    { label: t('inbox.hide'), icon: 'eye', hint: scopeAll() ? '' : t('inbox.hideTip'), onclick: () => ibHideMatched(it) },
  ], { align: 'right' });
}
function ibSpareMenu(row, anchor) {
  const it = ibAt(ibList('spares'), row);
  if (it) showMenu(anchor, [{ label: t('inbox.useThis'), icon: 'arrowUp', onclick: () => ibUseSpare(it, anchor) }], { align: 'right' });
}
/** "Not this track" (on) and "Match with {name} again" (off): the app keeps the pair and reads the list again */
async function ibNot(it, id, on) {
  try {
    const v = await api('/api/inbox/not', { ...ibRef(it), id, on });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v;
    if (on && !same) toast(t('inbox.notDone', { name: it.name }), false, 0, undoAction(ref));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  await loadInbox({ quiet: true });
  render();
}
/** Don't show of a matched download: hidden with the track it was for, so Show again brings both back */
async function ibHideMatched(it) {
  const body = { ...ibRef(it), id: it.id };
  const set = async hidden => {
    try { await api('/api/inbox/hide', { ...body, hidden }); }
    catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
    await loadInbox({ quiet: true });
    render();
  };
  await set(true);
  toast(t('inbox.hiddenDone', { name: it.name }), false, 0, { label: t('common.undo'), onclick: () => set(false) });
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

/** Move to a chosen folder: the picker, and its confirmation is the one move (any row) */
async function ibMoveTo(it, btn) {
  if (!it) return;
  await ibPickDest({ act: async dest => {
    if (btn) btn.disabled = true;
    // no yes goes with it: a move that would replace a file shows which one and asks (ibSend)
    const r = await ibSend(it, { ...(it.action ? { id: it.id } : {}), dest });
    if (r === 'moved') toast(t('inbox.dest.moved', { file: it.name, dest: shortPath(dest) }), false, 0, ibUndo());
    await loadInbox();
  } });
}

/** the same length: within the 2 s auto-move allows (core.ts inboxView). SoundCloud's length is cut to whole seconds
 *  and the file's is rounded, so a file exactly as long as the track often reads +1 s */
const ibSameLength = it => Math.abs(it.dur_diff) <= 2;
/** the app's own word for surely the same recording: what auto-move and "Move exact" take (core.ts inboxExact) */
const ibExact = it => !!it.exact;
/** how well a download fits its track, as a label: Exact match, or Close match with what differs (the length, or the
 *  name when the length agrees); the track's own Free DL says so, and the length too when it is another one.
 *  Work through shows this same label on the file it finds (pages/workthrough.js) */
function ibMatchTag(it) {
  // the track's own Free DL brought it: no guess about the name
  const own = it.from_dl ? tag(t('inbox.fromDl'), 'ok', 'download', t('inbox.fromDlTip')) : '';
  if (ibExact(it)) return own || tag(t('tags.exactMatch'), 'ok', 'check', t('inbox.exactTip'));
  if (own && ibSameLength(it)) return own;
  const pct = Math.round(it.score * 100);
  const diff = ibSameLength(it) ? t('inbox.nameDiffers') : (it.dur_diff > 0 ? '+' : '−') + Math.abs(it.dur_diff) + ' s';
  return own + tag(t('inbox.closeMatch', { diff }), Math.abs(it.dur_diff) > 10 ? 'warn' : '', '', t('inbox.closeMatchTip', { pct }));
}
/** the list's order: the newest first, the exact ones first of those that came at the same time */
function ibSorted(items) {
  return items.map((it, k) => [it, k])
    .sort(([a, i], [b, j]) => ((b.added || 0) - (a.added || 0)) || (ibExact(b) - ibExact(a)) || (i - j)).map(([it]) => it);
}

/* ---------- a download that matches nothing in the playlist ---------- */
/** MP3 · zip (its name in the tooltip, so the file name keeps its room) */
const ibFileTags = it => [
  it.lossy ? tag('MP3', 'mono', '', t('tags.lossyTip')) : '',
  it.zip ? tag(t('inbox.zip'), 'info', 'folder', t('inbox.fromZip', { zip: it.zip }) + ' · ' + t('inbox.fromZipTip')) : '',
];
function ibOtherRow(it) {
  const tags = ibFileTags(it).filter(Boolean).join('');
  const picked = IB_PICK.has(ibKey(it));
  return `
    <div class="tr ib-row ib-other ib-pick${picked ? ' picked' : ''}" ${ibRowAttrs(IB_NAV_O, it)} aria-selected="${picked}">
      <span role="gridcell">${IB_PICK.box(ibKey(it), it.title || it.name)}</span>
      <span class="art none" role="gridcell">${icon('music')}</span>${ibMeta(it, it.title || it.name, tags, ibFailLine(it, 'unmatched'))}
      <span class="dur" role="gridcell">${esc(it.dur)}</span>
      <div class="cell r ib-acts" role="gridcell">
        ${scopeAll() || scOff() ? '' : `<button class="btn btn-sm btn-accent" ${ibData(it)} onclick="ibFind(this.dataset.row)" title="${esc(t('inbox.findTip'))}">${icon('search')}${esc(t('tags.findOnSc'))}</button>`}
        <button class="btn btn-sm btn-ghost" ${ibData(it)} onclick="ibMoveOther(this.dataset.row, this)"${scopeAll() ? '' : ` title="${esc(t('inbox.moveOtherTip'))}"`}>${icon('folderIn')}${esc(t('inbox.move'))}</button>
        ${ibMoreBtn('ibOtherMenu', it)}
      </div>
    </div>`;
}
/** the chevron of a download that matches nothing: move it to a folder of your choice, take back a "Not this
 *  track", or hide it */
function ibOtherMenu(row, anchor) {
  const it = ibAt(ibUnmatched(), row);
  if (!it) return;
  showMenu(anchor, [
    { label: t('inbox.moveToMenu'), icon: 'folder', hint: t('inbox.moveToTip'), onclick: () => ibMoveTo(it, anchor) },
    ...(it.not || []).map(n => ({ label: t('inbox.matchAgain', { name: n.name }), icon: 'refresh', onclick: () => ibNot(it, n.id, false) })),
    '-',
    { label: t('inbox.hide'), icon: 'eye', hint: scopeAll() ? '' : t('inbox.hideTip'), onclick: () => ibSetHidden(it, true) },
  ], { align: 'right' });
}
/** a hidden download: the same row without its actions, and Show again */
function ibHiddenRow(it) {
  const tags = ibFileTags(it).filter(Boolean).join('');
  return `
    <div class="tr ib-row ib-other ib-hidden">
      <span class="art none">${icon('music')}</span>
      <div class="t-meta">
        <div class="t-title"><span title="${esc(it.title || it.name)}">${esc(it.title || it.name)}</span></div>
        <div class="t-sub">${esc([it.artist, whenText(it.added)].filter(Boolean).join(' · '))}</div>
        ${ibFileLine(ibShownName(it), ibPlay(it, it.title || it.name), tags ? `<span class="tags">${tags}</span>` : '')}
      </div>
      <span class="dur">${esc(it.dur)}</span>
      <div class="cell r ib-acts">
        <button class="btn btn-sm btn-ghost" ${ibData(it)} onclick="ibSetHidden(ibAt(ibHidden(), this.dataset.row), false, this)"${scopeAll() ? '' : ` title="${esc(t('inbox.unhideTip'))}"`}>${icon('eye')}${esc(t('inbox.unhide'))}</button>
      </div>
    </div>`;
}
/** Don't show (hidden: true) / Show again: the row changes lists at once, the app remembers it */
async function ibSetHidden(it, hidden, btn) {
  if (!it || !INBOX) return;
  if (btn) btn.disabled = true;
  const from = hidden ? INBOX.unmatched : INBOX.hidden, to = hidden ? (INBOX.hidden || (INBOX.hidden = [])) : INBOX.unmatched;
  // one hidden with its track comes back to the matched rows: that only a new read can place
  const k = it.id ? -1 : (from || []).findIndex(x => ibKey(x) === ibKey(it));
  if (k >= 0) { to.push(from.splice(k, 1)[0]); INBOX.others = INBOX.unmatched.length; render(); }
  try { await api('/api/inbox/hide', { ...ibRef(it), ...(it.id ? { id: it.id } : {}), hidden }); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); await loadInbox({ quiet: true }); return; }
  if (k < 0) { await loadInbox({ quiet: true }); render(); }   // the list was read again meanwhile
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
async function ibMoveOther(row, btn) {
  const it = ibAt(ibUnmatched(), row);
  if (!it) return;
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t('common.moving')); }
  if (await ibSend(it, {}) === 'moved') toast(t('inbox.movedOther', { name: it.name }), false, 0, ibUndo());
  await loadInbox();
}
/** look an unmatched download up on SoundCloud; picking a track moves the file in, remembers
 *  the track for it (or matches it when the track is in the playlist already) and, when the
 *  box is ticked, adds the track to the playlist on SoundCloud right away */
function ibFind(row) {
  const it = ibAt(ibUnmatched(), row); if (!it) return;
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
          const r = await api('/api/inbox-find', { ...ibRef(it), q: qin.value });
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
    // the track has a file already: asked first, and Cancel moves nothing and adds nothing
    if (c.cur_file && !await ibAskReplace(it.name, c.cur_file)) return;
    const sent = await ibSend(it, { track: c, ...(c.cur_file ? { replace: c.cur_key, replace_stamp: c.cur_stamp } : {}) });
    if (sent === 'failed') await loadInbox();
    if (sent !== 'moved') return;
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
/** the question before a file you have goes to the backups for `name`: both files and their formats; Cancel has
 *  the focus */
function ibAskReplace(name, cur) {
  const curName = String(cur || '').split(/[\\/]/).pop();
  const file = f => `<div class="opt">${icon('music', 'lead')}<span class="opt-main"><span class="fn">${esc(f)}</span></span>${
    tag(((/\.([^.]+)$/.exec(f) || ['', ''])[1]).toUpperCase(), 'mono', '')}</div>`;
  return uiConfirm({ title: t('inbox.askReplace.title'),
    body: `<p>${th('inbox.askReplace.text', { name, cur: curName })}</p><div class="optlist">${file(name)}${file(curName)}</div>`,
    ok: t('inbox.askReplace.ok'), icon: 'arrowUp', safe: true });
}
/** what a yes to replacing a listed file sends: the file as the row named it, and what it was then */
const ibYes = it => ({ replace: it.cur_file, replace_stamp: it.cur_stamp });
/** one move and its answer: `body` adds to the file in the request. A file that would be replaced without
 *  `replace` naming it as it is now is asked about and sent again. Answers 'moved', 'kept' (the user said no) or
 *  'failed' (the row says why) */
async function ibSend(it, body) {
  const send = more => api('/api/inbox-move', { ...ibRef(it), ...body, ...more });
  try {
    let yes = {};
    for (;;) {
      try { DATA = await send(yes); break; }
      catch (e) {
        if (e.code !== 'would_replace' || !(e.vars && e.vars.key)) throw e;
        if (!await ibAskReplace(it.name, e.vars.cur)) return 'kept';
        yes = { replace: e.vars.key, replace_stamp: e.vars.stamp };
      }
    }
  } catch (e) {
    // a file that is gone leaves no row to say it on
    if (e.code === 'download_gone') { IB_FAIL.delete(ibKey(it)); toast(t('common.moveFailed', { msg: errText(e) }), true); }
    else IB_FAIL.set(ibKey(it), e);
    return 'failed';
  }
  IB_FAIL.delete(ibKey(it));
  return 'moved';
}
async function inboxMove(row, btn) {
  const it = ibAt((INBOX && INBOX.items) || [], row);
  if (!it) return;
  const up = it.action === 'upgrade';
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t(up ? 'inbox.upgrading' : 'common.moving')); }
  // on Downloads the row names the file it replaces; elsewhere the question does (ibSend)
  const r = await ibSend(it, { id: it.id, ...(up && PAGE === 'inbox' ? ibYes(it) : {}) });
  if (r === 'moved') {
    // the moved file's name (move_report.key is its whole new path; an AIFF made on the way in keeps its .aiff name)
    const movedName = String((DATA.move_report && DATA.move_report.key) || it.name).split(/[\\/]/).pop();
    toast(t(up ? 'inbox.upgraded' : 'common.movedIn', { name: movedName }) + ibAiffKept(DATA.move_report && DATA.move_report.aiff_kept), false, 0, ibUndo());
  } else if (r === 'failed' && PAGE !== 'inbox' && IB_FAIL.has(ibKey(it))) {
    // pressed on another page (a track's waiting file): no row there shows why
    toast(t('common.moveFailed', { msg: errText(IB_FAIL.get(ibKey(it))) }), true);
  }
  await loadInbox();
}
/** "Use this file instead…": the file you have goes to the backups for this one, after a yes */
async function ibUseSpare(it, btn) {
  if (!await ibAskReplace(it.name, it.cur_file)) return;
  if (btn) btn.disabled = true;
  if (await ibSend(it, { id: it.id, ...ibYes(it) }) === 'moved') toast(t('inbox.upgraded', { name: it.name }), false, 0, ibUndo());
  await loadInbox();
}
/** several files in one run (/api/inbox-move-many): the count above the lists and in Tasks, then the report
 *  with Undo, and Restore originals when a file was replaced */
async function ibRunMany(items, dest) {
  if (!items.length || ibMoving()) return;
  const text = t('inbox.moveAll.run');
  IB_REP.busy({ text, total: items.length });
  if (PAGE === 'inbox') render();
  let rep = null, failed = null, follow = null;
  try {
    const v = await qTask(text, task => {
      follow = runFollow('files', p => {
        task.done = p.done; task.total = p.total; qRender();
        IB_REP.busy({ text, done: p.done, total: p.total });
      });
      return api('/api/inbox-move-many', { items, ...(dest ? { dest } : {}) });
    }, { run: true });
    rep = v.inbox_report || {}; delete v.inbox_report;
    DATA = v;
  } catch (e) { failed = e; }
  if (follow) follow();
  if (failed) IB_REP.show({ text: t('common.error', { msg: errText(failed) }), tone: 'red' });
  else {
    const errs = rep.error_items || [], n = rep.done || 0;
    for (const x of items) IB_FAIL.delete(ibKey({ name: x.file, zip: x.zip, entry: x.entry }));
    for (const e of errs) IB_FAIL.set(ibKey({ name: e.file, zip: e.zip, entry: e.entry }), e);
    const aiff = ibAiffKept(rep.aiff_kept).replace(/^ · /, '');
    IB_REP.show({ text: [t('inbox.moveAll.rep', { n: I18N.num(n) }), rep.replaced ? t('inbox.moveAll.repReplaced', { n: I18N.num(rep.replaced) }) : '',
      errs.length ? t('inbox.moveAll.repFailed', { n: I18N.num(errs.length) }) : '', aiff ? aiff + '.' : ''],
      tone: !errs.length ? 'green' : n ? 'amber' : 'red', undo: rep.undo, backups: rep.replaced ? rep.run : '', items: errs });
  }
  await loadInbox();
  render();
}
/** the picked rows of Not in the playlist */
const ibPicked = () => IB_PICK.list().map(k => ibUnmatched().find(x => ibKey(x) === k)).filter(Boolean);
async function ibMovePicked(dest) {
  const items = ibPicked().map(ibRef);
  IB_PICK.clear();
  await ibRunMany(items, dest);
}
async function ibMovePickedTo() {
  const dest = await ibPickDest({});
  if (dest) await ibMovePicked(dest);
}

/** what a close match differs in: the length, the name, or both */
const ibReasons = it => [
  ibSameLength(it) ? '' : t(it.dur_diff > 0 ? 'inbox.moveAll.longer' : 'inbox.moveAll.shorter', { n: I18N.num(Math.abs(it.dur_diff)) }),
  it.same_name === false ? t('inbox.moveAll.name') : '',
];
/** one file in the question of moving many: its name, what to check, what it replaces */
function ibMoveLine(it, reasons) {
  const why = [...reasons, it.action === 'upgrade' ? t('inbox.moveAll.replaces', { file: ibCurName(it) }) : ''].filter(Boolean).join(' ');
  return `<div class="opt ib-mv">${icon('music', 'lead')}<span class="opt-main"><span class="fn" title="${esc(it.name)}">${esc(it.name)}</span><span class="fi">${esc(why)}</span></span><span class="dur">${esc(it.dur)}</span></div>`;
}
/** Move exact / Check and move: the folder, how many exact matches (and which of them replace a file), every close
 *  match with why it is one. Cancel has the focus. Exactly the files listed for the choice are sent, each
 *  replacement naming the file the dialog named */
async function inboxMoveAll() {
  const rows = ibBestRows();
  if (!rows.length || ibMoving()) return;
  const exact = rows.filter(ibExact), close = rows.filter(it => !ibExact(it));
  const dest = ibDest();
  const list = lines => lines.length ? `<div class="optlist">${lines.join('')}</div>` : '';
  const choice = await dialog({
    title: esc(t('inbox.moveAll.title', { dir: dest ? ibShortDir(dest) : t('inbox.moveAll.yourCollection') })),
    body: (exact.length ? `<p>${tnh('inbox.moveAll.exact', exact.length)}</p>${list(exact.filter(it => it.action === 'upgrade').map(it => ibMoveLine(it, [])))}` : '')
      + (close.length ? `<p>${tnh('inbox.moveAll.close', close.length)}</p>${list(close.map(it => ibMoveLine(it, ibReasons(it))))}` : ''),
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>${
      exact.length && close.length ? `<button class="btn" data-a="all">${esc(t('inbox.moveAll.all', { n: I18N.num(rows.length) }))}</button>` : ''}
      <button class="btn btn-primary" data-a="${exact.length ? 'exact' : 'all'}">${icon('folderIn')}${
      esc(exact.length ? t('inbox.moveAll.button', { n: I18N.num(exact.length) }) : t('inbox.moveAll.all', { n: I18N.num(rows.length) }))}</button>`,
    open(dlg, done) {
      dlg.querySelectorAll('.dlg-foot [data-a]').forEach(b => b.onclick = () => done(b.getAttribute('data-a')));
      dlg.querySelector('[data-close]:not([data-a])').focus();
    },
  });
  if (!choice) return;
  await ibRunMany((choice === 'exact' ? exact : rows).map(it => ({ ...ibRef(it), id: it.id,
    ...(it.action === 'upgrade' ? ibYes(it) : {}) })));
}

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
    const dest = ibDest();
    if (dest) {
      parts.push(th('inbox.sub.dest', { dir: ibShortDir(dest) }));
      parts.push(`<button type="button" class="btn btn-sm btn-ghost ib-change" onclick="${all ? 'stPickMoveTarget()' : 'stPickPlTarget()'}">${esc(t('inbox.sub.change'))}</button>`);
    }
    if (INBOX.already) parts.push(th('inbox.sub.already', { n: I18N.num(INBOX.already) }));
    const o = ibUnmatched().length;
    if (o && !all && !dest) parts.push(tnh('inbox.sub.others', o));   // with the folder named, the list's own heading counts them
    const zipErrs = INBOX.zip_error_items && INBOX.zip_error_items.length ? INBOX.zip_error_items : (INBOX.zip_errors || []);
    if (zipErrs.length) parts.push(`<span title="${esc(zipErrs.map(it => errLine(it)).join('\n'))}">${tnh('inbox.sub.zipErrors', zipErrs.length)}</span>`);
    return factsHtml(parts);
  },
  actions: () => {
    const rows = ibBestRows(), n = rows.filter(ibExact).length, off = ibMoving() ? ' disabled' : '';
    // while it scans, the spinner stands in for the icon and the label stays ("Scanning…" is only read out): a button that grew pushed the actions under the title for as long as the scan ran
    return `<button class="btn" onclick="loadInbox()" ${IB_BUSY ? `disabled aria-label="${esc(t('inbox.scanningShort'))}"` : ''} title="${esc(t('inbox.rescanTip'))}">${IB_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>${
      !rows.length ? '' : `<button class="btn${n ? ' btn-primary' : ''}" id="ib-moveall" onclick="inboxMoveAll()"${off}>${icon('folderIn')}${
        esc(n ? t('inbox.moveAll.button', { n: I18N.num(n) }) : t('inbox.moveAll.check', { n: I18N.num(rows.length) }))}</button>`}`;
  },
  body: q => ibBody(q),
  after: () => { ibFit(); IB_NAV.sync(); IB_NAV_O.sync(); },
  selbar: () => {
    if (!INBOX || INBOX.error || !IB_PICK.size) return IB_PICK.bar('');
    const dest = ibDest();
    const main = !document.querySelector('#ib-moveall.btn-primary');   // one filled button in the view: the header's comes first
    return IB_PICK.bar(`<button type="button" class="btn btn-sm${main ? ' btn-primary' : ''}" id="ib-movepick" onclick="ibMovePicked()"${ibMoving() ? ' disabled' : ''}>${icon('folderIn')}${
      esc(dest ? t('inbox.bar.move', { dir: ibShortDir(dest) }) : t('inbox.moveInto'))}</button><button type="button" class="btn btn-ghost btn-sm" onclick="ibMovePickedTo()">${esc(t('inbox.bar.other'))}</button>`);
  },
};
/** the Downloads list (the page body) */
function ibBody(q) {
  const cols = extra => `<div class="thead ib-row${extra}" role="row">`;
  const head = `${cols('')}<span></span><span role="columnheader">${esc(t('inbox.head'))}</span><span class="r" role="columnheader">${esc(t('common.length'))}</span><span></span></div>`;
  const frame = inner => `<div class="table">${head}${inner}</div>`;
  const rep = IB_REP.html();
  IB_KEYS_M = []; IB_KEYS_O = [];
  if (!INBOX) return rep + `<div class="table"><div class="empty"><span class="spin ib-spin"></span><p>${th('inbox.scanningDir', { dir: ibDir() })}</p></div></div>`;
  if (INBOX.error) return rep + frame(emptyHtml({ ico: 'alert', title: th('inbox.failedTitle'), text: errHtml(INBOX.err || INBOX.error),
    acts: `<button class="btn" onclick="loadInbox()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` }));
  if (INBOX.exists === false) return rep + frame(emptyHtml({ ico: 'folder', title: th('inbox.noFolderTitle'), text: th('inbox.noFolderText', { dir: ibDir() }) }));
  const items = ibSorted(INBOX.items.filter(it => ibMatches(it, q)));
  const spares = ibSpares().filter(it => ibMatches(it, q));
  const others = ibUnmatched().filter(it => ibMatches(it, q));
  IB_KEYS_M = [...items, ...spares].map(ibKey);
  IB_KEYS_O = others.map(ibKey);
  // audio that matches nothing in the playlist, under its own heading; in the whole collection, every new download
  const all = scopeAll();
  const otherSec = others.length ? `
    <div class="section">${esc(t(all ? 'inbox.allTitle' : 'inbox.others'))} ${badge(others.length)}${all || scOff() ? '' : `<span class="hint">${esc(t('inbox.othersHint'))}</span>`}</div>
    <div class="table" id="ib-other" role="grid" aria-multiselectable="true" aria-label="${esc(t(all ? 'inbox.allTitle' : 'inbox.others'))}">${
      cols(' ib-pick')}<span role="columnheader">${IB_PICK.head()}</span><span></span><span role="columnheader">${esc(t('inbox.head'))}</span><span class="r" role="columnheader">${esc(t('common.length'))}</span><span></span></div>${
      others.map(ibOtherRow).join('')}</div>` : '';
  const hidSec = ibHiddenSec(ibHidden().filter(it => ibMatches(it, q)));
  if (!INBOX.items.length && !ibSpares().length && !ibUnmatched().length) return rep + frame(emptyHtml({ ico: 'inbox', kind: 'accent', title: th('inbox.emptyTitle'),
    text: (all ? '' : th('inbox.emptyText')) + (INBOX.already ? `<br><span class="faint">${tnh('inbox.emptyAlready', INBOX.already, { dir: ibDir() })}</span>` : '') })) + hidSec;
  if (!items.length && !spares.length && !others.length) return rep + frame(emptyHtml(emptyOf('search', 'inbox.noMatchTitle', 'common.tryOtherSearch'))) + hidSec;
  if (!items.length && !spares.length) return rep + (q || all ? '' : frame(emptyHtml(emptyOf('inbox', 'inbox.nothingTitle', 'inbox.nothingText')))) + otherSec + hidSec;
  return rep + `<div class="table" id="ib-matched" role="grid" aria-label="${esc(t('app.nav.inbox'))}">${head}${items.map(ibRow).join('')}${spares.map(ibSpareRow).join('')}</div>` + otherSec + hidSec;
}
