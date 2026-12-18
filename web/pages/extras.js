/* Page: Collection — every audio file of the collection's folders, with what the playlists
   make of each one (matched to a track, found on SoundCloud, or unmatched). Two filters a file
   must pass both of: the state rail (CSTATE: all, in no playlist, needs tags; converting is
   Prepare's business, where the player is picked)
   and "In" (CIN: everything, one playlist, one collection folder or one of its subfolders). A file can be looked up on SoundCloud
   (Find dialog / Find all); once the user adds the track to the playlist there, the next
   refresh matches the file.
   Globals used by other code: COLL, loadCollection(), PAGES.collection, openFind(i),
   saveExtra(), resetExtra() (the file of the open edit form), findBoxHtml, exCandidate (the Downloads page's find). */

let COLL = null;      // last /api/collection/view
let COLL_BUSY = false;
let COLL_SEQ = 0, COLL_READ = null;   // the newest read, the only one that writes COLL
let CSTATE = 'all';   // 'all' | 'unmatched' | 'decide' | 'tags' | 'dups'
let CIN = '';         // '' | 'lib:<id>' | 'root:<id>' | 'dir:<root id>/<subfolder>'

function loadCollection({ quiet = false } = {}) {
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return Promise.resolve();   // the tour shows sample data
  return COLL_READ = readCollection(++COLL_SEQ, quiet);
}
async function readCollection(seq, quiet) {
  COLL_BUSY = true;
  if (PAGE === 'collection' && !quiet) render();
  let got;
  try { got = await api('/api/collection/view', {}); got.error = null; }
  catch (e) { got = { error: e.message, err: e, files: [], roots: [], total: 0, unmatched: 0, untagged: 0, incompatible: 0 }; }
  if (seq !== COLL_SEQ) return COLL_READ;   // a newer read started meanwhile: its answer counts, and this caller waits for it
  COLL = got;
  COLL_BUSY = false;
  if (PAGE === 'collection') render();
  // duplicates are found by the files' audio, fingerprinted in the background: ask again until that is done
  clearTimeout(COLL_DUPS_T);
  if (COLL && COLL.dups_pending && PAGE === 'collection') COLL_DUPS_T = setTimeout(() => { if (PAGE === 'collection' && !COLL_BUSY) loadCollection({ quiet: true }); }, 3000);
}
let COLL_DUPS_T = null;

const coMatches = (f, q) => !q || (f.artist + ' ' + f.title + ' ' + f.disp + ' ' + (f.found ? f.found.user + ' ' + f.found.title : '')
  + ' ' + (f.in || []).map(u => u.track + ' ' + u.name).join(' ')).toLowerCase().includes(q);
const coState = (f, st = CSTATE) => st === 'all' ? true
  : st === 'unmatched' ? f.unmatched
  : st === 'decide' ? coDecide(f)
  : st === 'dups' ? !!f.dup
  : f.tagged === false || !!f.no_name;   // no_name: it needs its artist before it can have tags
/** a file in no playlist that Find all leaves to the user: a found track waiting to be added, or something to pick or confirm */
const coDecide = f => !!f.unmatched && (!!f.found || (!!f.look && f.look.kind !== 'none'));
/** a file in no playlist that nothing has settled: no found track, not marked as not on SoundCloud (what Find all looks up) */
const coOpen = f => !!f.unmatched && !f.found && !f.no_sc;
/** a copy of a recording that a delete of the unmatched copies takes: no playlist uses it, another copy stays */
const coSpare = f => !!f.dup && !f.dup.keep && !(f.in || []).length;
/** a file's path inside its collection folder ("Deep/Artist - Title.wav"); disp has the folder's name in front when there are several */
const coRel = f => { const d = f.disp || f.base || ''; return COLL && COLL.roots.length > 1 ? d.slice(d.indexOf('/') + 1) : d; };
/** the subfolder a file sits in inside its collection folder ("Deep/2024"), '' at the top */
const coSub = f => { const r = coRel(f), k = r.lastIndexOf('/'); return k < 0 ? '' : r.slice(0, k); };
/** "dir:<root id>/<subfolder>": the files of that subfolder and the folders inside it */
const coInDir = (f, v) => { const k = v.indexOf('/'), sub = coSub(f), want = v.slice(k + 1);
  return f.root === v.slice(0, k) && (sub === want || sub.startsWith(want + '/')); };
const coIn = (f, cin = CIN) => !cin ? true
  : cin.startsWith('lib:') ? (f.in || []).some(u => u.lib === cin.slice(4))
  : cin.startsWith('dir:') ? coInDir(f, cin.slice(4))
  : f.root === cin.slice(5);
const coFilter = f => coState(f) && coIn(f);
/** the libraries and folders "In" can pick; a pick whose playlist or folder is gone goes back to All */
const coLibs = () => (DATA && DATA.libraries || []).map(l => ({ id: 'lib:' + l.id, name: l.name, ico: 'listMusic' }));
const coRoots = () => (COLL && COLL.roots || []).map(r => ({ id: 'root:' + r.id, name: r.path.split(/[\\/]/).filter(Boolean).pop() || r.path, path: r.path, ico: 'folder' }));
/** the folders "In" lists: each collection folder (when there are several) followed by every subfolder
 *  that holds files, at any depth, named by its path ("Vinyl rips/Deep/2024" with several folders, else "Deep/2024") */
function coFolders() {
  const out = [], many = COLL.roots.length > 1;
  for (const r of coRoots()) {
    const rid = r.id.slice(5), subs = new Set();
    for (const f of COLL.files) if (f.root === rid) {
      const s = coSub(f).split('/').filter(Boolean);
      for (let k = 1; k <= s.length; k++) subs.add(s.slice(0, k).join('/'));
    }
    if (many) out.push(r);
    for (const s of [...subs].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })))
      out.push({ id: 'dir:' + rid + '/' + s, name: (many ? r.name + '/' : '') + s, path: r.path + '/' + s, ico: 'folder', sub: true });
  }
  return out;
}
function coInCheck() {
  if (CIN && ![...coLibs(), ...coFolders()].some(x => x.id === CIN)) CIN = '';
}

/* ---------- row: 60 px, one fact per column ----------
   cover (play on hover) · title + artist · file · key · length · to do · playlists · more.
   Narrow windows fold key and to do into the second line as compact labels. */
const coIssues = (f, i) => fileIssues({ incompat: f.incompat, tagged: f.tagged, cloud_only: f.cloud_only, unprobed: f.unprobed }, { tagClick: `tagMenuColl(this, ${i})` });
/** Check names at this file: its track when a playlist has it (the active one's first), else the file */
async function coCheckName(i) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const used = f.in || [], u = used.find(x => x.lib === DATA.active) || used[0];
  // Check names goes by the page's view, and Collection reads the folders on its own: a file that came or
  // changed since that view was made is not in it as the row shows it, so the view is read again first
  const known = (u ? DATA.tracks || [] : DATA.loose || []).some(r => r.check_name && (u ? r.id === u.id : r.name === f.name));
  if (!known && (!u || u.lib === DATA.active)) {
    try { DATA = await api('/api/rescan', {}); render(); }
    catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
  }
  openCheckNames('check', u ? u.id : f.name);
}
/** the "Needs tags" menu of a collection file */
function tagMenuColl(anchor, i) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const items = coTagItems(f);
  if (items.length) showMenu(anchor, items, { align: 'left' });
}
/** a file of the active playlist, or of none: Write tags and Rename file work on it from here (a file of
 *  another playlist takes its names there) */
const coOwn = f => !(f.in || []).length || (f.in || []).some(u => u.lib === DATA.active);
/** tags are written for the active playlist's files and the files in no playlist: such a file gets Write
 *  tags and Prepare; a file of another playlist opens that one */
function coTagItems(f) {
  if (f.tagged !== false) return [];
  const used = f.in || [];
  if (coOwn(f)) return [
    { label: t('common.tagOne.now'), icon: 'tag', onclick: () => tagOne(f.name) },
    { label: t('common.tagOne.prepare'), icon: 'sliders', hint: t('common.tagOne.prepareHint'), onclick: () => go('prepare') }];
  return used.slice(0, 3).map(u => ({ label: t('common.tagOne.openLib', { name: u.name }), icon: 'chevronRight', onclick: () => coOpenLib(u.lib) }));
}
function coTodo(f, i) {
  const xs = coIssues(f, i);
  if (!xs.length) return '';
  return issueTag({ ...xs[0], size: 'full' }) + (xs.length > 1
    ? `<button class="itag-more" onclick="event.stopPropagation();issuePop(this)" data-issues="${esc(JSON.stringify(xs))}" aria-haspopup="dialog" title="${esc(tn('tags.issue.notes', xs.length))}">+${xs.length - 1}</button>` : '');
}
/** the Playlists cell: where the file is used, or the action that puts it in a playlist */
function coPlaylists(f, i) {
  const used = f.in || [], fd = f.found;
  if (used.length) {
    const tip = used.length === 1 ? t('coll.openLibTip', { name: used[0].name }) : tn('coll.inN', used.length);
    return `<button class="co-pl" onclick="coPlPop(this, ${i})" title="${esc(tip)}"${used.length > 1 ? ' aria-haspopup="dialog"' : ''}><i class="dot"></i><span class="nm">${esc(used[0].name)}</span>${
      used.length > 1 ? `<span class="n">+${used.length - 1}</span>` : ''}</button>`;
  }
  if (fd) {
    const add = typeof scCan === 'function' && scCan()
      ? `<button class="btn btn-sm btn-accent" onclick="scAddUrl('${esc(fd.url)}')" title="${esc(t('extras.addTip'))}">${icon('plus')}${esc(t('extras.addToPlaylist'))}</button>`
      : `<button class="btn btn-sm btn-accent" onclick="scOpen('${esc(fd.url)}')" title="${esc(t('extras.addOpenTip'))}">${icon('external')}${esc(t('extras.addToPlaylist'))}</button>`;
    return `${add}<span class="co-found link" onclick="openFind(${i})" title="${esc(t('extras.foundTip'))}">${esc(t('coll.found', { name: fd.user + ' - ' + fd.title }))}</span>`;
  }
  if (f.no_sc) return tag(t('extras.noSc.tag'), '', 'cloudOff', t('extras.noSc.tagTip'));   // marked: no Find; ⋯ takes the mark off
  const lk = f.look;   // what Find all saw: something to pick, a playlist track to confirm, or nothing
  if (lk && lk.kind === 'pick') return `<button class="btn btn-sm btn-accent" onclick="openFind(${i})" title="${esc(tn('extras.look.pickTip', lk.n, { best: lk.best }))}">${esc(t('extras.look.pick', { n: I18N.num(lk.n) }))}</button>`
    + `<span class="co-found link" onclick="openFind(${i})" title="${esc(lk.best)}">${esc(lk.best)}</span>`;
  if (lk && lk.kind === 'playlist') return `<button class="btn btn-sm btn-accent" onclick="openFind(${i})" title="${esc(t('extras.look.confirmTip', { best: lk.best }))}">${esc(t('extras.look.confirm'))}</button>`
    + `<span class="co-found link" onclick="openFind(${i})" title="${esc(t('extras.look.inPlaylist', { name: lk.best }))}">${esc(t('extras.look.inPlaylist', { name: lk.best }))}</span>`;
  if (lk) return `<button class="btn btn-sm" onclick="openFind(${i})" title="${esc(t('extras.look.againTip'))}">${icon('search')}${esc(t('extras.look.again'))}</button>`
    + `<button class="co-link" onclick="markNoSc(${i}, true)" title="${esc(t('extras.noSc.markHint'))}">${esc(t('extras.look.notOnSc'))}</button>`;
  return `<button class="btn btn-sm" onclick="openFind(${i})" title="${esc(t('extras.findTip'))}">${icon('search')}${esc(t('tags.findOnSc'))}</button>`;
}
/** one playlist: open it; several: list them, each opens its playlist */
function coPlPop(btn, i) {
  const used = (COLL && COLL.files[i] && COLL.files[i].in) || [];
  if (used.length === 1) return coOpenLib(used[0].lib);
  showPopover(btn, `<div class="pop-title">${esc(tn('coll.inN', used.length))}</div>${used.map(u =>
    `<button class="menu-item co-pl-item" onclick="closeMenu();coOpenLib('${esc(u.lib)}')" title="${esc(t('coll.usedTip', { track: u.track }))}"><i class="dot"></i><span>${esc(u.name)}</span>${icon('chevronRight')}</button>`).join('')}`, { align: 'right' });
}
async function coOpenLib(id) {
  try {
    if (DATA.active !== id) { DATA = await api('/api/library', { op: 'select', id }); EDIT_ID = null; bandcampRun(); if (typeof loadInbox === 'function') loadInbox(); }
    go('all');
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** the cover: the matched track's artwork, else the file's own picture, else a note; play on hover */
function coArt(f) {
  const src = f.art || (f.pic ? '/api/cover?path=' + encodeURIComponent(f.path) : '');
  const on = typeof plIsPlaying === 'function' && plIsPlaying(f.path);
  return `<button class="art co-art${src ? '' : ' none'}${on ? ' is-playing' : ''}" data-play="${esc(f.path)}" data-label="${esc(f.title || f.base)}" data-sub="${esc(f.artist || '')}" onclick="playFromBtn(this)" title="${esc(t(on ? 'common.pause' : 'player.preview'))}">${
    src ? `<img src="${esc(src)}" loading="lazy" alt="" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music')}<span class="ov">${on ? plIcon('pause') : icon('play')}</span></button>`;
}
/** a cover that only shows: the file's own picture (`pic`), else a note; lists and deck heads, sized by their CSS */
function artTile(path, pic) {
  const src = pic ? '/api/cover?path=' + encodeURIComponent(path) : '';
  return `<span class="art art-tile${src ? '' : ' none'}" aria-hidden="true">${
    src ? `<img src="${esc(src)}" loading="lazy" alt="" draggable="false" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music')}</span>`;
}
function exRow(f, i) {
  const going = CO_DELETING.has(f.name);   // a busy row that takes no click or key, never an edit form
  if (!going && 'x' + f.name === EDIT_ID) return `
    <div class="tr tr-edit ex-row" data-name="${esc(f.name)}" style="grid-template-columns:40px minmax(0,1fr);height:auto">
      <span></span><!-- no art cell: the edit form takes the width -->
      ${editFormHtml({ ...f, ...(EX_DRAFT && EX_DRAFT.id === EDIT_ID ? EX_DRAFT.typed : {}) }, 'saveExtra()', 'resetExtra()', t('extras.resetTip'))}
    </div>`;
  // the file with its subfolders; the collection folder's name in front too while "In" isn't one folder and there are several
  const shown = CIN.startsWith('root:') || CIN.startsWith('dir:') ? coRel(f) : (f.disp || f.base);
  const narrow = issueLine([...coIssues(f, i), ...(f.key ? [{ html: keyTag(f), tip: t('tags.keyTip'), label: f.key }] : [])], 'compact');
  return `
    <div class="tr ex-row"${going ? ' aria-busy="true" inert' : ''}>
      ${coArt(f)}
      <div class="t-meta">
        <div class="t-title"><span title="${esc(f.title)}">${esc(f.title)}</span>${
          f.edited ? `<span class="co-edited" title="${esc(t('tags.editedTip'))}">${esc(t('tags.edited'))}</span>` : ''}${
          f.dup ? tag(tn('coll.dup.tag', f.dup.n), f.dup.keep ? 'outline' : 'warn', 'copy',
            t(f.dup.keep ? 'coll.dup.tipKeep' : 'coll.dup.tip', { list: f.dup.others.join(' · ') })) : ''}${
          f.check_name ? issueTag({ kind: 'name', label: t('tags.issue.name'), tip: ncTip(f), click: `coCheckName(${i})` }) : ''}${
          undoChip(f.last_undo)}</div>
        <div class="t-sub co-sub">${f.artist ? `<span class="co-artist" title="${esc(f.artist)}">${esc(f.artist)}</span>`
          : `<span class="ex-noartist" onclick="exEdit(${i})" title="${esc(t('extras.noArtistTip'))}">${icon('pencil')}${esc(t('extras.noArtist'))}</span>`}<span class="co-sep">·</span>${
          fileNameHtml(shown, { cls: 'co-fn', title: f.path })}${narrow ? `<span class="co-narrow">${narrow}</span>` : ''}</div>
      </div>
      <span class="co-key">${f.key ? keyTag(f) : ''}</span>
      <span class="dur">${esc(f.dur)}</span>
      <div class="co-todo">${coTodo(f, i)}</div>
      <div class="co-pls">${coPlaylists(f, i)}</div>
      <button class="btn btn-ghost btn-sm btn-icon more" onclick="exMenu(this, ${i})" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('common.more'))}" title="${esc(t('common.more'))}">${icon('more')}</button>
    </div>`;
}
/** the edit form belongs to a file (EDIT_ID 'x<name>'), not to a row: the rows move as files come and go */
const exEditing = id => typeof id === 'string' && id[0] === 'x';
const exEditFile = () => exEditing(EDIT_ID) && COLL && COLL.files.find(f => 'x' + f.name === EDIT_ID) || null;
/** before a redraw: what is typed in the open form and not saved yet, for the same file's form in the new one;
 *  the form of a file that is gone closes */
let EX_DRAFT = null;   // { id: the form's EDIT_ID, typed: { artist, title } }
function exKeepDraft() {
  if (exEditing(EDIT_ID) && COLL && !COLL.error && !exEditFile()) EDIT_ID = null;
  if (EX_DRAFT && EX_DRAFT.id !== EDIT_ID) EX_DRAFT = null;
  const row = exEditing(EDIT_ID) && document.querySelector('#page-body .tr-edit');
  if (row && 'x' + row.dataset.name === EDIT_ID) EX_DRAFT = { id: EDIT_ID, typed: { artist: $('#e-artist').value, title: $('#e-title').value } };
}
function exEdit(i) {
  EDIT_ID = 'x' + COLL.files[i].name; render();
  const a = $('#e-artist'); if (a) a.focus();
}
function exMenu(anchor, i) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const items = [
    { label: t('tags.menu.edit'), icon: 'pencil', onclick: () => exEdit(i) },
    { label: t('tags.menu.swap'), icon: 'swap', disabled: !f.artist, hint: t('tags.menu.swapHintFile'), onclick: () => exSwap(i) },
    { label: t(f.found ? 'extras.menu.pickOther' : 'extras.menu.find'), icon: 'search', onclick: () => openFind(i) },
    ...coTagItems(f),
    ...(f.can_convert ? [{ label: t('common.convertOne.menu'), icon: 'sliders', hint: convertOneHint(), onclick: () => convertOne(f.name) }] : []),
    ...(coOwn(f) ? [{ label: t('common.rename.menu'), icon: 'pencil', hint: t('common.rename.menuHint'), disabled: !!f.no_name, onclick: () => openRename([f.name]) }] : []),
  ];
  if (f.found) items.push('-',
    ...scMenuItems(f.found.url, { title: f.found.title, artist: f.found.user }, false),
    { label: t('extras.menu.forget'), icon: 'xCircle', onclick: () => clearFound(i) });
  else items.push('-', { label: t('extras.menu.searchSite'), icon: typeof scInApp === 'function' && scInApp() ? 'cloud' : 'external', onclick: () => scOpen(scSearch(f.artist + ' ' + f.title)) });
  // in no playlist: mark it as not on SoundCloud (Find all skips it), or take the mark off
  if (!(f.in || []).length) items.push(f.no_sc
    ? { label: t('extras.noSc.unmark'), icon: 'cloud', onclick: () => markNoSc(i, false) }
    : { label: t('extras.noSc.mark'), icon: 'cloudOff', hint: t('extras.noSc.markHint'), onclick: () => markNoSc(i, true) });
  // matched to a playlist track wrongly (and the right one isn't on SoundCloud): just take it off. One item per
  // track it is matched to: the command, then the track and the playlist in full (two lines each until the item has
  // the pointer or the focus), so two targets that differ in their last word can be told apart
  for (const u of f.in || []) if (u.id != null)
    items.push('-', { label: t('extras.menu.unpin'), detail: [u.track, t('extras.menu.unpinList', { name: u.name })],
      aria: t('extras.menu.unpinAria', { track: u.track, name: u.name }), icon: 'x', hint: t('extras.menu.unpinHint'), onclick: () => exUnpin(i, u, anchor) });
  const rv = revealItem(f.path);
  if (rv) items.push('-', rv);
  // a file no playlist uses can go (to the backups, with Undo)
  if (!(f.in || []).length) items.push('-', { label: t('coll.del.menu'), icon: 'trash', hint: t('coll.del.menuHint'), onclick: () => coDelete([f]) });
  items.push('-', { label: t('common.history.menu'), icon: 'history', onclick: () => openHistory(null, f.name, [f.artist, f.title].filter(Boolean).join(' - ') || f.name) });
  showMenu(anchor, items, { align: 'right' });
}

/* ---------- inline edit ---------- */
/** what /api/edit takes for a file: a playlist reads its names by the track, not by the file; `lib` says
 *  which playlist's row is on screen, so a save of the name as it is changes nothing */
const exTarget = f => (f.in || []).length ? { id: f.in[0].id, lib: f.in[0].lib } : { file: f.name };
async function saveExtra() {
  const f = exEditFile();
  if (!f) { EDIT_ID = null; return render(); }   // the file is gone: nothing to save
  const target = exTarget(f);
  const artist = $('#e-artist').value.trim(), title = $('#e-title').value.trim();
  EDIT_ID = null;
  try { const v = await api('/api/edit', { ...target, artist, title }), same = v.unchanged; delete v.unchanged; DATA = v; await loadCollection({ quiet: true }); render(); if (!same) toast(t('tags.saved')); }
  catch (e) { render(); toast(t('common.error', { msg: errText(e) }), true); }
}
async function exSwap(i) {
  const f = COLL.files[i]; if (!f) return;
  try { const v = await api('/api/edit', { ...exTarget(f), artist: f.title, title: f.artist }), same = v.unchanged; delete v.unchanged; DATA = v; await loadCollection({ quiet: true }); render(); if (!same) toast(t('tags.swapped')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
async function resetExtra() {
  const f = exEditFile();
  if (!f) { EDIT_ID = null; return render(); }
  const target = exTarget(f);
  EDIT_ID = null;
  try { const v = await api('/api/edit', { ...target, artist: '', title: '' }), same = v.unchanged; delete v.unchanged; DATA = v; await loadCollection({ quiet: true }); render(); if (!same) toast(t('extras.resetDone')); }
  catch (e) { render(); toast(t('common.error', { msg: errText(e) }), true); }
}

/* ---------- find on SoundCloud ---------- */
function exCandidate(c, k) {
  const tags = [];
  if (k === 0 && c.score >= 0.75) tags.push(tag(t('tags.find.bestMatch'), 'accent', 'check'));
  if (c.in_playlist) tags.push(tag(t('tags.find.inPlaylist', { num: c.in_playlist }), 'warn', 'listMusic', t('tags.find.inPlaylistTip')));
  return `<button class="opt" data-k="${k}">${icon('cloud', 'lead')}
    <span class="opt-main"><span class="fn">${esc(c.user)} - ${esc(c.title)}</span>
    <span class="fi"><span>${esc(fmtSecs(c.dur))} · ${esc(durDiff(c.dur_diff))} · ${esc(t('tags.pctMatch', { pct: Math.round(c.score * 100) }))}</span>${tags.join('')}</span></span>
  </button>`;
}
/** the search field + list of the find dialogs (also the Downloads page's) */
const findBoxHtml = q0 => `<div class="fieldrow ex-find">
             <div class="search">${icon('search')}<input id="fq" type="search" value="${esc(q0)}" spellcheck="false" placeholder="${esc(t('tags.find.placeholder'))}"></div>
             <button class="btn" id="fgo">${esc(t('common.search'))}</button>
           </div>
           <div class="optlist" id="flist"></div>`;
function openFind(i) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const q0 = (f.artist + ' ' + f.title).trim();
  dialog({
    title: th('tags.findOnSc'),
    sub: th('extras.find.sub', { name: f.disp, dur: f.dur }),
    body: findBoxHtml(q0),
    foot: `<a class="btn btn-sm btn-ghost" href="${scSearch(q0)}" target="_blank" rel="noopener" title="${esc(t('extras.find.browserTip'))}">${icon('external')}${esc(t('extras.menu.searchSite'))}</a>
           ${!(f.in || []).length && !f.no_sc ? `<button class="btn btn-sm btn-ghost" data-nosc title="${esc(t('extras.noSc.markHint'))}">${icon('cloudOff')}${esc(t('extras.noSc.mark'))}</button>` : ''}
           <span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>`,
    open(dlg, done) {
      const list = dlg.querySelector('#flist'), qin = dlg.querySelector('#fq'), go = dlg.querySelector('#fgo');
      const ns = dlg.querySelector('[data-nosc]'); if (ns) ns.onclick = () => done({ noSc: true });
      // the first look checks the active playlist, and SoundCloud only when nothing there is sure;
      // Search (and "Search SoundCloud too") always asks SoundCloud as well
      const search = async (broad = true) => {
        go.disabled = true;
        list.innerHTML = `<div class="empty ex-wait">${spin(t('common.searching'))}</div>`;
        try {
          const r = await api('/api/find', { file: f.name, q: qin.value, broad });
          list.innerHTML = (r.candidates.length ? r.candidates.map(exCandidate).join('') : emptyHtml(emptyOf('search', 'common.noResults', 'tags.find.shorter')))
            + (r.sc_searched === false ? `<div class="ex-more"><span class="hint">${esc(t('extras.find.playlistOnly'))}</span><button class="btn btn-sm btn-ghost" data-broad>${icon('cloud')}${esc(t('extras.find.scToo'))}</button></div>`
              : r.saved ? `<div class="ex-more"><span class="hint">${esc(t('extras.find.saved'))}</span></div>` : '');
          list.querySelectorAll('.opt').forEach(b => b.onclick = () => done(r.candidates[+b.dataset.k]));
          const more = list.querySelector('[data-broad]'); if (more) more.onclick = () => search(true);
        } catch (e) {
          list.innerHTML = emptyHtml({ ico: 'alert', title: th('tags.find.failed'), text: errHtml(e) });
        }
        go.disabled = false;
      };
      go.onclick = () => search(true);
      qin.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); search(true); } };
      search(false);
    },
  }).then(async c => {
    if (!c) return;
    if (c.noSc) return markNoSc(COLL.files.findIndex(x => x.name === f.name), true);   // the list may have been read anew meanwhile
    try {
      const v = await api('/api/found', { file: f.name, track: c }), same = v.unchanged; delete v.unchanged; delete v.undo_ref;
      DATA = v;
      await loadCollection({ quiet: true });
      render(); inboxChanged();
      if (!same) toast(c.in_playlist ? t('extras.find.matched', { num: c.in_playlist }) : t('extras.find.found'));
    } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  });
}
/** "Not on SoundCloud" (on) / look for it again (off): Find all skips a marked file, its row shows the mark */
async function markNoSc(i, on) {
  const f = COLL && COLL.files[i]; if (!f) return;
  try {
    const v = await api('/api/no-sc', { file: f.name, on });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; await loadCollection({ quiet: true }); render(); inboxChanged();
    if (!same) toast(on ? t('extras.noSc.done', { name: f.title || f.base }) : t('extras.noSc.undone'), false, 0, undoAction(ref));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** the files being deleted (their names): their rows are dimmed and inert, an edit form open on one closes,
 *  and they are not offered again, until the answer is in and the list is read anew */
const CO_DELETING = new Set();
/** Delete files no playlist uses (they go to DJ HQ's backups; Undo brings back what the report lists).
 *  Cancel has the focus; Delete closes the dialog at once, a toast says the files are being deleted. */
async function coDelete(fs) {
  fs = fs.filter(f => f && !(f.in || []).length && !CO_DELETING.has(f.name));
  if (!fs.length) return;
  const sure = await dialog({
    title: esc(tn('coll.del.title', fs.length)),
    sub: th('coll.del.sub'),
    body: `<div class="optlist co-del-list">${fs.map(f => `<div class="opt">${icon('music', 'lead')}<span class="opt-main"><span class="fn" title="${esc(f.path)}">${esc(f.disp)}</span>${
      f.dup ? `<span class="fi">${esc(t('coll.del.keeps', { list: f.dup.others.join(' · ') }))}</span>` : ''}</span><span class="dur">${esc(f.dur)}</span></div>`).join('')}</div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-danger" data-a="go">${icon('trash')}${esc(tn('coll.del.go', fs.length))}</button>`,
    open(dlg, done) {
      dlg.querySelector('[data-close]').focus();
      dlg.querySelector('[data-a=go]').onclick = () => done(true);
    },
  });
  if (!sure) return;   // Cancel, Esc or a click outside
  const names = fs.map(f => f.name);
  for (const n of names) CO_DELETING.add(n);
  if (names.some(n => 'x' + n === EDIT_ID)) EDIT_ID = null;
  render();
  toast(t('coll.del.deleting'), false, 20000, null, 'info');
  let rep = null, failed = null;
  try {
    const v = await api('/api/collection/delete', { files: names });
    rep = v.delete_report || {}; delete v.delete_report;
    DATA = v;
  } catch (e) { failed = e; }
  try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
  for (const n of names) CO_DELETING.delete(n);
  render(); inboxChanged();
  if (failed) return void toast(t('coll.del.failed') + ' ' + errText(failed), true);
  const errs = rep.error_items || [], n = rep.done || 0;
  if (!errs.length) return void toast(t('coll.del.done', { done: I18N.num(n) }), false, 0, undoAction(rep.undo));
  // every failure, one line each after the counts (the toast holds no list of its own)
  const lines = errs.map(x => errLine(x)).join(' · ');
  toast((n ? t('coll.del.partial', { done: I18N.num(n), n: I18N.num(errs.length) }) : t('coll.del.failed')) + ' ' + lines,
    true, 0, undoAction(rep.undo));
}
/** the unmatched copies of the duplicates the list shows now (the search and "In" apply), without those being deleted */
const coSpares = () => COLL.files.filter(f => coSpare(f) && !CO_DELETING.has(f.name) && coMatches(f, Q.trim().toLowerCase()) && coIn(f));
async function clearFound(i) {
  try {
    const v = await api('/api/found', { file: COLL.files[i].name, track: null });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; await loadCollection({ quiet: true }); render(); if (!same) toast(t('extras.forgotten'), false, 0, undoAction(ref)); inboxChanged();
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** take a file off one playlist track it was matched to ("Not this file" for that track; u: one entry of f.in):
 *  the file stays in the collection on its own, the track looks for another file or is missing, the file's other
 *  matches stay. The row's ⋯ button is busy meanwhile; a failure offers the same target again */
async function exUnpin(i, u, anchor) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const name = f.name, loc = layerLoc(anchor);
  const btn = anchor && anchor.isConnected ? anchor : null;
  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  toast(t('extras.unpinning'), false, 20000);
  try {
    const v = await api('/api/assign', { id: u.id, reject: name });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; await loadCollection({ quiet: true }); render(); inboxChanged();
    if (!same) toast(t('extras.unpinned', { track: u.track }), false, 0, undoAction(ref));
    else $('#toast').classList.remove('show');   // nothing changed: no Undo and no news
  } catch (e) {
    if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    toast(t('extras.unpinFailed'), true, 0, { label: t('common.tryAgain'), icon: 'refresh', onclick: () => {
      const k = COLL && COLL.files ? COLL.files.findIndex(x => x.name === name) : -1;
      if (k >= 0) exUnpin(k, u, relocate(btn, loc));
    } });
  }
}
// the whole collection (the shell's scope switch), where /api/find-all answers scope_playlist; never a global named scopeAll here (app.js declares it)
const coScopeAll = () => typeof scopeAll === 'function' ? scopeAll() : !!(DATA && DATA.scope === 'all');
async function findAll() {
  if (coScopeAll()) return;
  const b = $('#btn-findall');
  // the spinner takes the icon's place and the label and count stay, so the button keeps its width (as Rescan does);
  // "Searching SoundCloud…" is read out
  let report = null;
  if (b) { b.disabled = true; b.setAttribute('aria-label', t('common.searching')); const ic = b.querySelector('svg.ic'); if (ic) ic.outerHTML = '<span class="spin ib-scanning"></span>'; }
  try {
    DATA = await api('/api/find-all', {});
    const r = DATA.find_report || {};
    const errs = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
    const parts = [];
    parts.push(r.found ? tn('extras.findAll.found', r.found) : t('extras.findAll.none'));
    if (r.in_playlist) parts.push(tn('extras.findAll.inPlaylist', r.in_playlist));
    if (r.unsure) parts.push(tn('extras.findAll.unsure', r.unsure));
    if (r.none) parts.push(t('extras.findAll.notOnSc', { n: I18N.num(r.none) }));
    if (r.left) parts.push(tn('coll.findAllLeft', r.left));
    if (errs.length) parts.push(t('extras.findAll.failed', { n: I18N.num(errs.length), err: errLine(errs[0]) }));
    report = { msg: parts.join(' · '), err: !!errs.length, decide: (r.found || 0) + (r.unsure || 0) + (r.in_playlist || 0) > 0 };
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  await loadCollection({ quiet: true });
  render();   // the new rows show at once, the toast after them
  if (report) toast(report.msg, report.err, report.decide ? 8000 : 0,
    report.decide ? { label: t('extras.findAll.show'), icon: 'chevronRight', onclick: coShowDecide } : undefined);
}
/** the toast's Show: the files Find all left to decide, on the collection page (any "In" and search cleared) */
function coShowDecide() {
  CIN = ''; CSTATE = 'decide'; Q = '';
  const q = $('#q'); if (q) q.value = '';
  if (PAGE !== 'collection') go('collection'); else renderTop();
}

/* ---------- a long list draws only the rows in view ----------
   From COLL_WINDOW_FROM rows the list holds the rows in view, COLL_OVER more above and below, and gaps
   as tall as the rows left out, drawn again on scroll. Drawn wherever they are: the row of the open edit
   form, of the focused control and of the open menu or popover, each with its neighbours, so Tab goes on
   to the next file. A row that stays keeps its element (the focus, the cover). Rows are as tall as each
   other, the edit form aside: both heights are measured on screen. */
const COLL_WINDOW_FROM = 1000, COLL_OVER = 30;
let COLL_WIN = null;   // the windowed list: { xs, edit (index of the edit row, -1), rows: Map index -> element, focus }
let COLL_ROW_H = 60, COLL_EDIT_H = 60;
/** where row k begins inside the list (k = the number of rows: the list's height) */
const coTop = (w, k) => k * COLL_ROW_H + (w.edit >= 0 && k > w.edit ? COLL_EDIT_H - COLL_ROW_H : 0);
/** the row at y pixels from the list's top */
function coAt(w, y) {
  let k = Math.floor(y / COLL_ROW_H);
  if (w.edit >= 0 && y >= coTop(w, w.edit)) k = y < coTop(w, w.edit + 1) ? w.edit : Math.floor((y - COLL_EDIT_H + COLL_ROW_H) / COLL_ROW_H);
  return Math.max(0, Math.min(w.xs.length - 1, k));
}
const coRowOf = (w, el) => { if (el) for (const [k, row] of w.rows) if (row.contains(el)) return k; return -1; };
/** what a control of a row is, the file's index aside */
const coControl = el => el.id + ' ' + (el.getAttribute('onclick') || '').replace(/\d+/g, '');
/** the focused control of a windowed row, to focus it again in the list drawn anew */
function coFocused() {
  const a = COLL_WIN && document.activeElement, k = a ? coRowOf(COLL_WIN, a) : -1;
  return k < 0 ? null : { name: COLL_WIN.xs[k].f.name, n: [...COLL_WIN.rows.get(k).querySelectorAll(FOCUSABLE)].indexOf(a), is: coControl(a) };
}
const coGap = h => `<div class="ex-gap" style="height:${h}px"></div>`;
/** the list's place in the page: as tall as all its rows; coPaint fills it once it is on the page */
function coWindowHtml(xs, focus) {
  const edit = xs.findIndex(x => 'x' + x.f.name === EDIT_ID && !CO_DELETING.has(x.f.name));
  COLL_WIN = { xs, edit, rows: new Map(), focus };
  return `<div class="ex-win" id="ex-win">${coGap(coTop(COLL_WIN, xs.length))}</div>`;
}
function coPaint() {
  const w = COLL_WIN;
  if (!w || PAGE !== 'collection') return;
  const box = $('#ex-win'), body = $('#page-body');
  if (!box) return;
  if (!body.coListens) {   // from the first long list on
    body.coListens = true;
    body.addEventListener('scroll', coSchedule, { passive: true });
    window.addEventListener('resize', coSchedule);
  }
  const n = w.xs.length, seen = body.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const want = new Set();
  for (let k = Math.max(0, coAt(w, seen) - COLL_OVER), end = Math.min(n - 1, coAt(w, seen + body.clientHeight) + COLL_OVER); k <= end; k++) want.add(k);
  const back = w.focus ? w.xs.findIndex(x => x.f.name === w.focus.name) : -1;
  for (const k of [w.edit, back, coRowOf(w, document.activeElement), coRowOf(w, MENU && MENU._anchor)])
    if (k >= 0) for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < n) want.add(j);
  for (const [k, row] of w.rows) if (!want.has(k)) { row.remove(); w.rows.delete(k); }
  box.querySelectorAll(':scope > .ex-gap').forEach(g => g.remove());
  const order = [...want].sort((a, b) => a - b);
  let prev = null;
  for (const k of order) {
    let row = w.rows.get(k);
    if (!row) {
      const t = document.createElement('template');
      t.innerHTML = exRow(w.xs[k].f, w.xs[k].i).trim();
      row = t.content.firstElementChild;
      box.insertBefore(row, prev ? prev.nextSibling : box.firstChild);
      w.rows.set(k, row);
    }
    prev = row;
  }
  let end = 0;
  for (const k of order) {
    const gap = coTop(w, k) - end;
    if (gap > 0) w.rows.get(k).insertAdjacentHTML('beforebegin', coGap(gap));
    end = coTop(w, k + 1);
  }
  if (coTop(w, n) > end) box.insertAdjacentHTML('beforeend', coGap(coTop(w, n) - end));
  // the heights as they are on screen; when one differs from what the gaps were made with, once more
  const plain = order.find(k => k !== w.edit);
  const rowH = plain === undefined ? 0 : w.rows.get(plain).getBoundingClientRect().height;
  const editH = w.edit >= 0 ? w.rows.get(w.edit).getBoundingClientRect().height : 0;
  if ((rowH && Math.abs(rowH - COLL_ROW_H) > .1) || (editH && Math.abs(editH - COLL_EDIT_H) > .1)) {
    COLL_ROW_H = rowH || COLL_ROW_H; COLL_EDIT_H = editH || COLL_EDIT_H;
    return coPaint();
  }
  if (back >= 0 && !topOverlay()) {
    const row = w.rows.get(back), same = row.querySelectorAll(FOCUSABLE)[w.focus.n];
    const el = same && coControl(same) === w.focus.is ? same : row.querySelector('.more');   // the control is gone (a saved edit form): the row's ⋯
    if (el) el.focus({ preventScroll: true });
  }
  w.focus = null;
}
let COLL_FRAME = 0;
function coSchedule() {
  if (COLL_WIN && !COLL_FRAME) COLL_FRAME = requestAnimationFrame(() => { COLL_FRAME = 0; coPaint(); });
}

/* ---------- page ---------- */
const coHead = () => `<div class="thead ex-head"><span></span><span>${esc(t('coll.head.track'))}</span><span class="co-key">${esc(t('coll.head.key'))}</span><span class="r">${
  esc(t('common.length'))}</span><span class="co-todo">${esc(t('coll.head.todo'))}</span><span>${esc(t('coll.head.playlists'))}</span><span></span></div>`;

/* ---------- the "In" picker: a searchable list of playlists and folders ---------- */
/** files that match the search, per "In" entry (the list's counts ignore the state rail) */
function coInCounts(q) {
  const fs = COLL.files.filter(f => coMatches(f, q));
  const n = { '': fs.length };
  for (const x of [...coLibs(), ...coFolders()]) n[x.id] = fs.filter(f => coIn(f, x.id)).length;
  return n;
}
function coInButton(q) {
  const x = [...coLibs(), ...coFolders()].find(e => e.id === CIN);
  if (!x) return `<button class="co-in" id="co-in" onclick="coInOpen(this)" aria-haspopup="listbox"><span class="lbl">${esc(t('coll.in.label'))}</span>${esc(t('coll.in.all'))}${icon('chevronDown')}</button>`;
  const n = COLL.files.filter(f => coMatches(f, q) && coIn(f)).length;
  return `<span class="co-in on"><button onclick="coInOpen(this)" aria-haspopup="listbox" title="${esc(x.path || x.name)}">${icon(x.ico)}<span class="nm">${esc(x.name)}</span><span class="n">${n}</span></button><button class="x" onclick="CIN='';renderTop()" aria-label="${esc(t('coll.in.clear'))}" title="${esc(t('coll.in.clear'))}">${icon('x')}</button></span>`;
}
function coInOpen(anchor) {
  const q = Q.trim().toLowerCase(), counts = coInCounts(q);
  const libs = coLibs(), roots = coFolders();
  const opt = (x, cls = '') => `<button class="menu-item co-opt${CIN === x.id ? ' checked' : ''}${counts[x.id] ? '' : ' co-none'}${x.sub ? ' co-sub' : ''}${cls}" role="option" aria-selected="${CIN === x.id}" data-id="${esc(x.id)}" data-q="${esc((x.name || '').toLowerCase())}" title="${esc(x.path || x.name)}">${
    x.ico ? icon(x.ico) : '<i class="led"></i>'}<span class="nm">${esc(x.name)}</span><span class="n">${counts[x.id] ? counts[x.id] : esc(t('coll.in.empty'))}</span></button>`;
  const group = (label, xs) => xs.length ? `<div class="co-grp" data-grp><span>${esc(label)}</span><span class="n">${xs.length}</span><i></i></div>${xs.map(x => opt(x)).join('')}` : '';
  const m = showPopover(anchor.closest('.co-in') || anchor, `<div class="co-find search">${icon('search')}<input type="search" placeholder="${esc(t('coll.in.find'))}" aria-label="${esc(t('coll.in.find'))}" spellcheck="false"></div>
    <div class="co-opts" role="listbox">${opt({ id: '', name: t('coll.in.allLong') }, ' co-all')}${group(t('coll.in.playlists'), libs)}${group(t('coll.in.folders'), roots)}</div>`, { cls: 'co-inpop' });
  if (!m) return;
  const inp = m.querySelector('input');
  const items = () => [...m.querySelectorAll('.co-opt')].filter(b => !b.hidden);
  let cur = Math.max(0, items().findIndex(b => b.classList.contains('checked')));
  const mark = () => items().forEach((b, k) => b.classList.toggle('kb', k === cur));
  const pick = b => { CIN = b.dataset.id; closeMenu(); renderTop(); };
  m.querySelectorAll('.co-opt').forEach(b => b.onclick = () => pick(b));
  inp.oninput = () => {
    const v = inp.value.trim().toLowerCase();
    m.querySelectorAll('.co-opt').forEach(b => { b.hidden = !!v && !b.classList.contains('co-all') && !b.dataset.q.includes(v); });
    m.querySelectorAll('[data-grp]').forEach(g => {   // a group heading goes with its last visible entry
      let n = g.nextElementSibling, any = false;
      while (n && n.classList.contains('co-opt')) { if (!n.hidden) any = true; n = n.nextElementSibling; }
      g.hidden = !any;
    });
    cur = 0; mark();
  };
  inp.onkeydown = e => {
    const xs = items();
    if (e.key === 'ArrowDown') { e.preventDefault(); cur = Math.min(xs.length - 1, cur + 1); mark(); xs[cur] && xs[cur].scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur = Math.max(0, cur - 1); mark(); xs[cur] && xs[cur].scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (xs[cur]) pick(xs[cur]); }
  };
  mark();
  setTimeout(() => inp.focus(), 0);
}
PAGES.collection = {
  title: () => t('app.nav.collection'),
  // the first visit scans; later ones show the last list at once and refresh it quietly (tags, matches and
  // files may have changed on other pages or in other apps meanwhile)
  onShow: () => {
    if (!COLL || COLL.error) loadCollection(); else if (!COLL_BUSY) loadCollection({ quiet: true });
    if (typeof syncPageShown === 'function') syncPageShown();   // sync.js: files only in the cloud, folders not here (its notes on top)
  },
  sub: () => {
    if (!COLL) return th('coll.sub.scanning');
    if (COLL.error) return th('coll.sub.failed');
    const parts = [tnh('coll.sub.files', COLL.total)];
    if (COLL.unmatched) parts.push(th('coll.sub.unmatched', { n: I18N.num(COLL.unmatched) }));
    if (COLL.dups_pending) parts.push(th('coll.sub.dupsPending', { n: I18N.num(COLL.dups_pending) }));
    return factsHtml(parts);
  },
  actions: () => {
    const open = COLL && !COLL.error ? COLL.files.filter(coOpen) : [];
    const todo = open.filter(f => !f.look).length;   // never looked up (or renamed since)
    // on Duplicates: delete the copies no playlist uses, keeping one of each recording
    const spares = COLL && !COLL.error && CSTATE === 'dups' ? coSpares().length : 0;
    if (spares) return `<button class="btn" onclick="loadCollection()" ${COLL_BUSY ? 'disabled' : ''} title="${esc(t('coll.rescanTip'))}">${COLL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>`
      + `<button class="btn btn-danger" onclick="coDelete(coSpares())" title="${esc(t('coll.del.sparesTip'))}">${icon('trash')}${esc(t('coll.del.spares'))}${badge(spares)}</button>`;
    // with files to look up, Find all is the main button and Rescan an ordinary one (it keeps its label and its width while it scans, as on Downloads)
    return `<button class="btn" onclick="loadCollection()" ${COLL_BUSY ? `disabled aria-label="${esc(t('inbox.scanningShort'))}"` : ''} title="${esc(t('coll.rescanTip'))}">${COLL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>`
      + (open.length && !coScopeAll() ? `<button class="btn${todo ? ' btn-primary' : ''}" id="btn-findall" onclick="findAll()" title="${esc(t(todo ? 'extras.findAll.tip' : 'extras.findAll.tipAgain'))}">${icon('search')}${esc(t('extras.findAll.button'))}${todo ? badge(todo) : ''}</button>` : '');
  },
  tools: () => {
    if (!COLL || COLL.error) return '';
    coInCheck();
    const q = Q.trim().toLowerCase();
    // the rail's counts follow "In" and the search
    const fs = COLL.files.filter(f => coMatches(f, q) && coIn(f));
    const rail = ['all', 'unmatched', 'decide', 'tags', 'dups'];
    if (!rail.includes(CSTATE)) CSTATE = 'all';
    const st = rail.map(k => [k, fs.filter(f => coState(f, k)).length]);
    return '<div class="chips co-rail" role="radiogroup">' + st.map(([k, n]) =>
      `<button class="chip${CSTATE === k ? ' on' : ''}" role="radio" aria-checked="${CSTATE === k}" ${n || CSTATE === k ? '' : 'disabled'} onclick="CSTATE='${k}';renderTop()">${esc(t('coll.state.' + k))}<span class="n">${n}</span></button>`).join('')
      + '</div>' + coInButton(q);
  },
  get search() { return t('coll.search'); },
  body: q => {
    exKeepDraft();
    const focus = coFocused();   // before the old rows go
    COLL_WIN = null;
    if (!COLL) return `<div class="table"><div class="empty"><span class="spin ib-spin"></span><p>${th('coll.sub.scanning')}</p></div></div>`;
    if (COLL.error) return `<div class="table">${coHead()}${emptyHtml({ ico: 'alert', title: th('coll.failedTitle'), text: errHtml(COLL.err || COLL.error),
      acts: `<button class="btn" onclick="loadCollection()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` })}</div>`;
    if (!COLL.roots.length) return `<div class="table">${emptyHtml({ ico: 'folder', title: th('coll.noRootsTitle'), text: th('coll.noRootsText'),
      acts: `<button class="btn btn-primary" onclick="go('settings')">${icon('settings')}${esc(t('app.libMenu.settings'))}</button>` })}</div>`;
    const xs = COLL.files.map((f, i) => ({ f, i })).filter(({ f }) => coMatches(f, q) && coFilter(f));
    // Duplicates: the copies of one recording next to each other, the one that stays first
    if (CSTATE === 'dups') xs.sort((a, b) => a.f.dup.group - b.f.dup.group || (b.f.dup.keep - a.f.dup.keep));
    const rows = xs.length >= COLL_WINDOW_FROM ? coWindowHtml(xs, focus) : xs.map(({ f, i }) => exRow(f, i)).join('');
    const empty = COLL.files.length
      ? emptyHtml(emptyOf('search', 'tags.empty.noFiles', q ? 'common.tryOtherSearch' : 'tags.empty.filter'))
      : emptyHtml(emptyOf('folder', 'coll.emptyTitle', 'coll.emptyText'));
    return `<div class="table">${coHead()}${rows || empty}</div>`;
  },
  after: () => coPaint(),
};
