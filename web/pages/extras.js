/* Page: Collection — every audio file of the collection's folders, with what the playlists
   make of each one (matched to a track, found on SoundCloud, or unmatched). A file must be in the
   "In" scope (CIN: everything, one playlist, one collection folder or one of its subfolders), pass the
   "Show" menu (CO_SHOW: in no playlist, SoundCloud results, tags and names, duplicates) and match the
   search; the headers sort (CO_SORT, newest first). Picked files (CO_PICK) get their tags written,
   are renamed, converted or deleted together, and the report above the list (CO_REP) says how it went.
   A file can be looked up on SoundCloud (Find dialog / Find all); once the user adds the track to the
   playlist there, the next refresh matches the file.
   Globals used by other code: COLL, loadCollection(), PAGES.collection, openFind(i),
   saveExtra(), resetExtra() (the file of the open edit form), findBoxHtml, exCandidate (the Downloads page's find). */

let COLL = null;      // last /api/collection/view
let COLL_BUSY = false;
let COLL_SEQ = 0, COLL_READ = null;   // the newest read, the only one that writes COLL
let CIN = '';         // '' | 'lib:<id>' | 'root:<id>' | 'dir:<root id>/<subfolder>'
let CO_KEYS = [], CO_PICKABLE = [];   // the names of the files in the order on screen; without those being deleted

function loadCollection({ quiet = false } = {}) {
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return Promise.resolve();   // the tour shows sample data
  return COLL_READ = readCollection(++COLL_SEQ, quiet);
}
async function readCollection(seq, quiet) {
  COLL_BUSY = true;
  if (!COLL) coWatchScan();
  if (PAGE === 'collection' && !quiet) render();
  let got;
  try { got = await api('/api/collection/view', {}); got.error = null; }
  catch (e) { got = { error: e.message, err: e, files: [], roots: [], total: 0, unmatched: 0, untagged: 0, incompatible: 0 }; }
  if (seq !== COLL_SEQ) return COLL_READ;   // a newer read started meanwhile: its answer counts, and this caller waits for it
  COLL = got;
  COLL_BUSY = false;
  coStopScan();
  if (!got.error) CO_PICK.prune(got.files.map(f => f.name));   // the picks of files that are gone
  if (PAGE === 'collection') render();
  // duplicates are found by the files' audio, fingerprinted in the background: ask again until that is done
  clearTimeout(COLL_DUPS_T);
  if (COLL && COLL.dups_pending && PAGE === 'collection') COLL_DUPS_T = setTimeout(() => { if (PAGE === 'collection' && !COLL_BUSY) loadCollection({ quiet: true }); }, 3000);
}
let COLL_DUPS_T = null;
/* the first read of a large collection takes long: the subtitle counts the files read so far */
let CO_SCAN = 0, CO_SCAN_T = null;
function coWatchScan() {
  if (CO_SCAN_T) return;
  CO_SCAN = 0;
  let asking = false;
  CO_SCAN_T = setInterval(async () => {
    if (asking) return;
    asking = true;
    try {
      const p = await api('/api/scan/progress', {});
      if (CO_SCAN_T && !COLL && p && p.busy) {
        CO_SCAN = p.found || 0;
        const sub = PAGE === 'collection' && document.querySelector('#ph-title .sub');
        if (sub && CO_SCAN) sub.textContent = tn('coll.sub.read', CO_SCAN);
      }
    } catch { /* no count */ }
    asking = false;
  }, 500);
}
function coStopScan() { if (CO_SCAN_T) clearInterval(CO_SCAN_T); CO_SCAN_T = null; CO_SCAN = 0; }

const coMatches = (f, q) => !q || (f.artist + ' ' + f.title + ' ' + f.disp + ' ' + (f.found ? f.found.user + ' ' + f.found.title : '')
  + ' ' + (f.in || []).map(u => u.track + ' ' + u.name).join(' ')).toLowerCase().includes(q);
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
/** the libraries and folders "In" can pick; a pick whose playlist or folder is gone goes back to All */
const coLibs = () => (DATA && DATA.libraries || []).map(l => ({ id: 'lib:' + l.id, name: l.name, ico: 'listMusic' }));
const coRoots = () => (COLL && COLL.roots || []).map(r => ({ id: 'root:' + r.id, name: r.path.split(/[\\/]/).filter(Boolean).pop() || r.path, path: r.path, ico: 'folder' }));
/** the folders "In" lists: each collection folder (when there are several) followed by every subfolder
 *  that holds files, at any depth, named by its path ("Vinyl rips/Deep/2024" with several folders, else "Deep/2024") */
let CO_FOLDERS = null, CO_FOLDERS_OF = null;
function coFolders() {
  if (CO_FOLDERS_OF === COLL) return CO_FOLDERS;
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
  CO_FOLDERS_OF = COLL;
  return CO_FOLDERS = out;
}
function coInCheck() {
  if (CIN && ![...coLibs(), ...coFolders()].some(x => x.id === CIN)) CIN = '';
}
/** the files of the "In" scope */
const coScope = () => !COLL || COLL.error ? [] : CIN ? COLL.files.filter(f => coIn(f)) : COLL.files;
const coScopeName = () => {
  const x = CIN && [...coLibs(), ...coFolders()].find(e => e.id === CIN);
  return x ? x.name : t('coll.in.allLong');
};

/* ---------- the "Show" menu and the sort ---------- */
/** a file whose tags or name ask for something */
const coTags = f => f.tagged === false || !!f.no_name || !!f.check_name;
const CO_SHOW = showFilter({
  id: 'collection',
  groups: [{ id: 'state', options: [
    { id: 'unmatched', label: 'coll.state.unmatched', test: f => !!f.unmatched },
    { id: 'decide', label: 'coll.state.decide', name: 'coll.state.decide', test: f => coDecide(f) },
    { id: 'tags', label: 'coll.state.tags', test: coTags },
    { id: 'dups', label: 'coll.state.dups', test: f => !!f.dup },
  ] }],
  rows: () => coScope(),
  changed: () => renderTop(),
});
/** a key's place around the Camelot wheel: 1A, 1B, 2A … 12B */
function coCamelot(f) {
  const k = f.key && kParse(f.key);
  if (!k) return null;
  const c = kCam(k.pc, k.minor ? 'moll' : 'dur');
  return parseInt(c, 10) * 2 + (c.endsWith('B') ? 1 : 0);
}
const CO_SORT = listSort({
  id: 'collection',
  cols: {
    title: { label: 'coll.head.track', get: f => f.title },
    added: { label: 'coll.head.added', get: f => f.added || null, type: 'num', first: 'desc', cls: 'co-added' },
    key: { label: 'coll.head.key', get: coCamelot, type: 'num', cls: 'co-key' },
    length: { label: 'common.length', get: f => f.secs || null, type: 'num', cls: 'r' },
    playlists: { label: 'coll.head.playlists', get: f => (f.in || []).length, type: 'num', first: 'desc' },
  },
  base: { col: 'added', dir: 'desc' },
  changed: () => renderTop(),
});
/** the files the list shows for the search `q`, in its order */
function coRows(q) {
  let rows = CO_SORT.apply(CO_SHOW.apply(coScope()).filter(f => coMatches(f, q)));
  if (CO_SHOW.has('dups')) {
    // the copies of one recording next to each other, the groups in the order the sort meets them, the ones that stay first
    const first = new Map();
    rows.forEach((f, k) => { const g = f.dup ? f.dup.group : ' ' + k; if (!first.has(g)) first.set(g, k); });
    rows = rows.map((f, k) => ({ f, k, at: first.get(f.dup ? f.dup.group : ' ' + k) }))
      .sort((a, b) => a.at - b.at || Number(!!(b.f.dup && b.f.dup.keep)) - Number(!!(a.f.dup && a.f.dup.keep)) || a.k - b.k).map(x => x.f);
  }
  return rows;
}

/* ---------- selection and keys ---------- */
const CO_PICK = listPick({ id: 'collection', unit: 'files', keys: () => CO_PICKABLE });
const CO_NAV = listNav({ id: 'collection', root: '#co-list', keys: () => CO_KEYS, reveal: (key, i) => coReveal(i), pick: CO_PICK });
let CO_NAMES = null, CO_NAMES_OF = null;
function coByName(name) {
  if (CO_NAMES_OF !== COLL) { CO_NAMES = new Map((COLL && COLL.files || []).map(f => [f.name, f])); CO_NAMES_OF = COLL; }
  return CO_NAMES.get(name) || null;
}
const coPicked = () => CO_PICK.list().map(coByName).filter(Boolean);

/* ---------- row: 60 px, one fact per column ----------
   cover (play on hover) · title + artist · file · key · length · to do · playlists · more.
   Narrow windows fold key and to do into the second line as compact labels. */
const coIssues = (f, i) => fileIssues({ incompat: f.incompat, tagged: f.tagged, cloud_only: f.cloud_only, unprobed: f.unprobed }, { tagClick: `tagMenuColl(this, ${i})` });
/** Check names at this file: its track when a playlist has it (the active one's first), else the file */
async function coCheckName(i) {
  let f = COLL && COLL.files[i]; if (!f) return;
  if (!coOwn(f)) {
    const note = coOpened(f);
    f = await coOpenFor(f);
    if (!f) return;
    coNote(note);
  }
  const used = f.in || [], u = used.find(x => x.lib === DATA.active) || used[0];
  // Check names goes by the page's view, and Collection reads the folders on its own: a file that came or
  // changed since that view was made is not in it as the row shows it, so the view is read again first
  const known = (u ? DATA.tracks || [] : DATA.loose || []).some(r => r.check_name && (u ? r.id === u.id : r.name === f.name));
  if (!known && (!u || u.lib === DATA.active)) {
    try { DATA = await api('/api/rescan', {}); render(); }
    catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
  }
  openCheckNames('check', u ? { id: u.id } : { name: f.name });
}
/** the "Needs tags" menu of a collection file */
function tagMenuColl(anchor, i) {
  const f = COLL && COLL.files[i]; if (!f) return;
  const items = coTagItems(f);
  if (items.length) showMenu(anchor, items, { align: 'left' });
}
/** a file of the active playlist, or of none: what it needs is done right here */
const coOwn = f => !(f.in || []).length || (f.in || []).some(u => u.lib === DATA.active);
const coOpened = f => t('coll.opened', { name: (f.in || [{}])[0].name });
const coNote = note => { if (note) toast(note); };
/** the file once its playlist is open: itself when nothing has to be opened, else its first playlist is opened
 *  on this page, the collection read and the file found again (null: it is gone, or the switch failed) */
async function coOpenFor(f) {
  if (coOwn(f)) return f;
  if (!await selectLibrary(f.in[0].lib, { page: 'collection' })) return null;
  await loadCollection({ quiet: true });
  return coByName(f.name);
}
/** `act(file, note)` for the file `name`, with its playlist opened first when the open one doesn't have it;
 *  `note` names the playlist that was opened ('' when none was) */
async function coAct(name, act) {
  const f = coByName(name); if (!f) return;
  const note = coOwn(f) ? '' : coOpened(f), now = await coOpenFor(f);
  if (now) act(now, note);
}
/** every file that needs tags gets Write tags and Prepare, whichever playlist has it */
function coTagItems(f) {
  if (f.tagged !== false) return [];
  return [
    { label: t('common.tagOne.now'), icon: 'tag', onclick: () => coAct(f.name, (x, note) => tagOne(x.name, { note })) },
    { label: t('common.tagOne.prepare'), icon: 'sliders', hint: t('common.tagOne.prepareHint'), onclick: () => coAct(f.name, (x, note) => { go('prepare'); coNote(note); }) }];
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
  if (scOff()) return f.no_sc ? tag(t('extras.noSc.tag'), '', 'cloudOff', t('extras.noSc.tagTip')) : '';   // SoundCloud is off: no search, no add
  if (fd) {
    // the button is named after what it does: add, or open the page there
    const add = typeof scCan === 'function' && scCan()
      ? `<button class="btn btn-sm" onclick="scAddUrl('${esc(fd.url)}')" title="${esc(t('extras.addTip'))}">${icon('plus')}${esc(t('extras.addToPlaylist'))}</button>`
      : `<button class="btn btn-sm" onclick="scOpen('${esc(fd.url)}')" title="${esc(t('extras.addOpenTip'))}">${icon('external')}${esc(t('extras.openOnSc'))}</button>`;
    return `${add}<span class="co-found link" onclick="openFind(${i})" title="${esc(t('extras.foundTip'))}">${esc(t('coll.found', { name: fd.user + ' - ' + fd.title }))}</span>`;
  }
  if (f.no_sc) return tag(t('extras.noSc.tag'), '', 'cloudOff', t('extras.noSc.tagTip'));   // marked: no Find; ⋯ takes the mark off
  const lk = f.look;   // what Find all saw: something to pick, a playlist track to confirm, or nothing
  if (lk && lk.kind === 'pick') return `<button class="btn btn-sm" onclick="openFind(${i})" title="${esc(tn('extras.look.pickTip', lk.n, { best: lk.best }))}">${esc(t('extras.look.pick', { n: I18N.num(lk.n) }))}</button>`
    + `<span class="co-found link" onclick="openFind(${i})" title="${esc(lk.best)}">${esc(lk.best)}</span>`;
  if (lk && lk.kind === 'playlist') return `<button class="btn btn-sm" onclick="openFind(${i})" title="${esc(t('extras.look.confirmTip', { best: lk.best }))}">${esc(t('extras.look.confirm'))}</button>`
    + `<span class="co-found link" onclick="openFind(${i})" title="${esc(t('extras.look.inPlaylist', { name: lk.best }))}">${esc(t('extras.look.inPlaylist', { name: lk.best }))}</span>`;
  if (lk) return `<button class="btn btn-sm" onclick="openFind(${i})" title="${esc(t('extras.look.againTip'))}">${icon('search')}${esc(t('extras.look.again'))}</button>`
    + `<button class="co-link" onclick="markNoSc(${i}, true)" title="${esc(t('extras.noSc.markHint'))}">${esc(t('extras.look.notOnSc'))}</button>`;
  return `<button class="btn btn-sm btn-ghost co-nopl" onclick="openFind(${i})" title="${esc(t('extras.findTip'))}">${icon('search')}${esc(t('coll.state.unmatched'))}</button>`;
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
/** the row of COLL.files[i], `k` its place in the list */
function exRow(f, i, k) {
  const going = CO_DELETING.has(f.name);   // a busy row that takes no click or key, never an edit form
  const at = `${CO_NAV.attrs(f.name)} role="row" aria-rowindex="${k + 2}"`;
  if (!going && 'x' + f.name === EDIT_ID) return `
    <div class="tr tr-edit ex-row" data-name="${esc(f.name)}" ${at} style="grid-template-columns:28px 40px minmax(0,1fr);height:auto">
      <span></span><span></span><!-- no art cell: the edit form takes the width -->
      ${editFormHtml({ ...f, ...(EX_DRAFT && EX_DRAFT.id === EDIT_ID ? EX_DRAFT.typed : {}) }, 'saveExtra()', 'resetExtra()', t('extras.resetTip'))}
    </div>`;
  // the file with its subfolders; the collection folder's name in front too while "In" isn't one folder and there are several
  const shown = CIN.startsWith('root:') || CIN.startsWith('dir:') ? coRel(f) : (f.disp || f.base);
  const narrow = issueLine([...coIssues(f, i), ...(f.key ? [{ html: keyTag(f), tip: t('tags.keyTip'), label: f.key }] : [])], 'compact');
  return `
    <div class="tr ex-row${CO_PICK.has(f.name) ? ' picked' : ''}" ${at} aria-selected="${CO_PICK.has(f.name)}"${going ? ' aria-busy="true" inert' : ''}>
      <span role="gridcell">${CO_PICK.box(f.name, f.title || f.base)}</span>
      <span role="gridcell">${coArt(f)}</span>
      <div class="t-meta" role="gridcell">
        <div class="t-title"><span title="${esc(f.title)}">${esc(f.title)}</span>${
          f.edited ? `<span class="co-edited" title="${esc(t('tags.editedTip'))}">${esc(t('tags.edited'))}</span>` : ''}${
          f.dup ? tag(t(f.dup.keep ? 'coll.dup.stays' : 'coll.dup.extra'), f.dup.keep ? 'outline' : 'warn', 'copy',
            t(f.dup.keep ? 'coll.dup.tipKeep' : 'coll.dup.tip', { list: f.dup.others.join(' · ') })) : ''}${
          f.check_name ? issueTag({ kind: 'name', label: t('tags.issue.name'), tip: ncTip(f), click: `coCheckName(${i})` }) : ''}${
          undoChip(f.last_undo)}</div>
        <div class="t-sub co-sub">${f.artist ? `<span class="co-artist" title="${esc(f.artist)}">${esc(f.artist)}</span>`
          : `<span class="ex-noartist" onclick="exEdit(${i})" title="${esc(t('extras.noArtistTip'))}">${icon('pencil')}${esc(t('extras.noArtist'))}</span>`}<span class="co-sep">·</span>${
          fileNameHtml(shown, { cls: 'co-fn', title: f.path })}${narrow ? `<span class="co-narrow">${narrow}</span>` : ''}</div>
      </div>
      <span class="co-added" role="gridcell"${f.added ? ` title="${esc(I18N.dateTime(f.added))}"` : ''}>${esc(whenText(f.added))}</span>
      <span class="co-key" role="gridcell">${f.key ? keyTag(f) : ''}</span>
      <span class="dur r" role="gridcell">${esc(f.dur)}</span>
      <div class="co-todo" role="gridcell">${coTodo(f, i)}</div>
      <div class="co-pls" role="gridcell">${coPlaylists(f, i)}</div>
      <span role="gridcell"><button class="btn btn-ghost btn-sm btn-icon more" onclick="exMenu(this, ${i})" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('common.more'))}" title="${esc(t('common.more'))}">${icon('more')}</button></span>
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
    ...(scOff() ? [] : [{ label: t(f.found ? 'extras.menu.pickOther' : 'extras.menu.find'), icon: 'search', onclick: () => openFind(i) }]),
    ...coTagItems(f),
    ...(f.can_convert ? [{ label: t('common.convertOne.menu'), icon: 'sliders', hint: convertOneHint(), onclick: () => coAct(f.name, (x, note) => convertOne(x.name, { note })) }] : []),
    { label: t('common.rename.menu'), icon: 'pencil', hint: t('common.rename.menuHint'), disabled: !!f.no_name,
      onclick: () => coAct(f.name, (x, note) => { coNote(note); openRename([x.name], { note }); }) },
  ];
  if (scOff()) { /* SoundCloud is off: nothing to find or open there */ }
  else if (f.found) items.push('-',
    ...scMenuItems(f.found.url, { title: f.found.title, artist: f.found.user }, false),
    { label: t('extras.menu.forget'), icon: 'xCircle', onclick: () => clearFound(i) });
  else items.push('-', { label: t('extras.menu.searchSite'), icon: typeof scInApp === 'function' && scInApp() ? 'cloud' : 'external', onclick: () => scOpen(scSearch(f.artist + ' ' + f.title)) });
  // in no playlist: mark it as not on SoundCloud (Find all skips it), or take the mark off
  if (!(f.in || []).length && !scOff()) items.push(f.no_sc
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
  // the Downloads page's find: picking a track you have a file of would replace that file (asked before the move)
  const have = c.cur_file ? `<span class="fi ib-have">${icon('arrowUp')}<span>${esc(t('inbox.have', { file: c.cur_file }))}</span></span>` : '';
  return `<button class="opt" data-k="${k}">${icon('cloud', 'lead')}
    <span class="opt-main"><span class="fn">${esc(c.user)} - ${esc(c.title)}</span>
    <span class="fi"><span>${esc(fmtSecs(c.dur))} · ${esc(durDiff(c.dur_diff))} · ${esc(t('tags.pctMatch', { pct: Math.round(c.score * 100) }))}</span>${tags.join('')}</span>${have}</span>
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
/** the question lists this many files by name, then how many more */
const CO_DEL_SHOWN = 200;
/** the dialog's list: each file with its length and, for a copy, which copies of the recording stay
 *  (the members of its group this delete leaves), else that none does */
function coDelList(fs) {
  const going = new Set(fs.map(f => f.name));
  const stays = new Map();   // group -> the files that stay
  for (const f of COLL.files) {
    if (!f.dup || going.has(f.name) || CO_DELETING.has(f.name)) continue;
    const l = stays.get(f.dup.group);
    if (l) l.push(f.disp); else stays.set(f.dup.group, [f.disp]);
  }
  const note = f => {
    if (!f.dup) return '';
    const left = stays.get(f.dup.group);
    return left ? `<span class="fi">${esc(t('coll.del.keeps', { list: left.join(' · ') }))}</span>`
      : `<span class="fi co-none">${icon('alert')}${esc(t('coll.del.none'))}</span>`;
  };
  const rows = fs.slice(0, CO_DEL_SHOWN).map(f => `<div class="opt">${icon('music', 'lead')}<span class="opt-main"><span class="fn" title="${esc(f.path)}">${esc(f.disp)}</span>${note(f)}</span><span class="dur">${esc(f.dur)}</span></div>`).join('');
  const more = fs.length - CO_DEL_SHOWN;
  return `<div class="optlist co-del-list">${rows}</div>${more > 0 ? `<p class="co-del-note">${esc(t('coll.del.more', { n: I18N.num(more) }))}</p>` : ''}`;
}
/** Delete files no playlist uses (they go to DJ HQ's backups; Undo and Restore originals bring them back).
 *  A file a playlist uses is left out and counted. Cancel has the focus; Delete closes the dialog at once,
 *  the run shows its count on the page and in Tasks, and the report says how it went. `spares`: these are
 *  the extra copies, so the app keeps one of each recording whatever happens meanwhile */
async function coDelete(fs, { spares = false } = {}) {
  const used = fs.filter(f => f && (f.in || []).length).length;
  fs = fs.filter(f => f && !(f.in || []).length && !CO_DELETING.has(f.name));
  if (!fs.length) return;
  const sure = await dialog({
    title: esc(tn('coll.del.title', fs.length)),
    sub: th('coll.del.sub'),
    body: (used ? `<p class="co-del-note">${esc(t('coll.del.used', { n: I18N.num(used) }))}</p>` : '') + coDelList(fs),
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-danger" data-a="go">${icon('trash')}${esc(tn('coll.del.go', fs.length))}</button>`,
    open(dlg, done) {
      dlg.querySelector('[data-close]').focus();
      dlg.querySelector('[data-a=go]').onclick = () => done(true);
    },
  });
  if (!sure) return;   // Cancel, Esc or a click outside
  const names = fs.map(f => f.name);
  for (const n of names) { CO_DELETING.add(n); if (CO_PICK.has(n)) CO_PICK.toggle(n); }
  if (names.some(n => 'x' + n === EDIT_ID)) EDIT_ID = null;
  const text = t('coll.del.run');
  const stop = () => api('/api/collection/delete/stop', {}).catch(e => toast(t('common.error', { msg: errText(e) }), true));
  CO_REP.busy({ text, total: names.length, stop });
  render();
  let rep = null, failed = null, follow = null;
  try {
    const v = await qTask(text, async task => {
      follow = runFollow('files', p => {
        task.done = p.done; task.total = p.total; qRender();
        CO_REP.busy({ text, done: p.done, total: p.total, stop });
      });
      const got = await api('/api/collection/delete', spares ? { files: names, keep_copy: true } : { files: names });
      const r = got.delete_report || {};
      if (!r.done && (r.error_items || []).length) { task.status = 'failed'; task.msg = errLine(r.error_items[0]); }
      return got;
    }, { run: true });
    rep = v.delete_report || {}; delete v.delete_report;
    DATA = v;
  } catch (e) { failed = e; }
  if (follow) follow();
  try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
  for (const n of names) CO_DELETING.delete(n);
  if (failed) CO_REP.show({ text: t('coll.del.failed') + ' ' + errText(failed), tone: 'red' });
  else {
    const errs = rep.error_items || [], n = rep.done || 0;
    CO_REP.show({ text: rep.stopped ? t('coll.del.stopped', { done: I18N.num(n) }) : !errs.length ? t('coll.del.done', { done: I18N.num(n) })
      : n ? t('coll.del.partial', { done: I18N.num(n), n: I18N.num(errs.length) }) : t('coll.del.failed'),
      tone: rep.stopped ? 'amber' : !errs.length ? 'green' : n ? 'amber' : 'red', undo: rep.undo, backups: n ? rep.run : '', items: errs });
  }
  render(); inboxChanged();
}
/** the unmatched copies of the duplicates the list shows now ("Show", the search and "In" apply), without those being deleted */
const coSpares = () => CO_SHOW.apply(coScope()).filter(f => coSpare(f) && !CO_DELETING.has(f.name) && coMatches(f, Q.trim().toLowerCase()));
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
    else toastHide();   // nothing changed: no Undo and no news
  } catch (e) {
    if (btn && btn.isConnected) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    toast(t('extras.unpinFailed'), true, 0, { label: t('common.tryAgain'), icon: 'refresh', onclick: () => {
      const k = COLL && COLL.files ? COLL.files.findIndex(x => x.name === name) : -1;
      if (k >= 0) exUnpin(k, u, relocate(btn, loc));
    } });
  }
}
/* ---------- Find all ---------- */
const CO_FIND_REP = runReport({ id: 'find' });
const CO_FIND_ASK = 300;   // more files than this are asked about first
let CO_FINDING = false, CO_FIND_SEEN = false;
/** a file Find all can look up: one of the open ones the list shows now ("In", Show and the search), in its order */
const coFindable = f => coOpen(f) && !CO_DELETING.has(f.name);
const coFindCount = () => COLL && !COLL.error ? CO_SHOW.apply(coScope()).filter(f => coFindable(f) && coMatches(f, Q.trim().toLowerCase())).length : 0;
const coFindBusy = (done, total) => CO_FIND_REP.busy({ text: t('extras.findAll.run'), done, total,
  stop: () => api('/api/find-all/stop', {}).catch(e => toast(t('common.error', { msg: errText(e) }), true)) });
async function findAll() {
  if (CO_FINDING) return;
  const files = coRows(Q.trim().toLowerCase()).filter(coFindable).map(f => f.name);
  if (!files.length) return;
  if (files.length > CO_FIND_ASK && !await uiConfirm({ title: t('extras.findAll.ask', { n: I18N.num(files.length) }),
    body: `<p>${th('extras.findAll.askText')}</p>`, ok: t('extras.findAll.button'), icon: 'search', safe: true })) return;
  if (CO_FINDING) return;
  CO_FINDING = true;
  coFindBusy(0, files.length);
  render();
  const stop = runFollow('find', p => coFindBusy(p.done, p.total || files.length));
  let report = null, failed = null;
  try {
    const v = await api('/api/find-all', { files });
    report = v.find_report || {}; delete v.find_report;
    DATA = v;
  } catch (e) { failed = e; }
  stop();
  await coFindEnd(report, failed);
}
/** the run is over: the list read anew and the report in place of the count */
async function coFindEnd(report, failed) {
  try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
  CO_FINDING = false;
  if (failed) CO_FIND_REP.show({ text: t('common.error', { msg: errText(failed) }), tone: 'red' });
  else if (report) CO_FIND_REP.show(coFindReport(report));
  else CO_FIND_REP.close();
  if (PAGE === 'collection' || (!busy() && !MENU)) render();
}
function coFindReport(r) {
  const errs = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
  const parts = [];
  parts.push(r.found ? tn('extras.findAll.found', r.found) : t('extras.findAll.none'));
  if (r.in_playlist) parts.push(tn('extras.findAll.inPlaylist', r.in_playlist));
  if (r.unsure) parts.push(tn('extras.findAll.unsure', r.unsure));
  if (r.none) parts.push(t('extras.findAll.notOnSc', { n: I18N.num(r.none) }));
  if (r.left) parts.push(tn('coll.findAllLeft', r.left));
  if (errs.length) parts.push(t('extras.findAll.failed', { n: I18N.num(errs.length), err: errLine(errs[0]) }));
  const how = r.stopped ? t(r.stopped === 'offline' ? 'extras.findAll.offline' : 'extras.findAll.stopped',
    { done: I18N.num(r.looked || 0), total: I18N.num(r.total || 0) }) : '';
  return { text: [how, parts.join(' · ')], tone: errs.length || r.stopped === 'offline' ? 'amber' : 'green', items: errs,
    action: (r.found || 0) + (r.unsure || 0) + (r.in_playlist || 0) > 0 ? { label: t('extras.findAll.show'), icon: 'chevronRight', run: coShowDecide } : null };
}
/** a search started before the window was loaded again goes on in the app: shown again, with its end */
async function coResumeFind() {
  CO_FIND_SEEN = true;
  let p = null;
  try { p = await api('/api/run/progress'); } catch { return; }
  if (!p || !p.find || !p.find.running || CO_FINDING) return;
  CO_FINDING = true;
  coFindBusy(p.find.done, p.find.total);
  if (PAGE === 'collection') render();
  const stop = runFollow('find', x => coFindBusy(x.done, x.total), x => { stop(); coFindEnd(x.report, null); });
}
/** the report's Show: the files Find all left to decide, on the collection page (any "In" and search cleared) */
function coShowDecide() {
  CIN = ''; CO_SHOW.set(['decide']); Q = '';
  const q = $('#q'); if (q) q.value = '';
  if (PAGE !== 'collection') go('collection'); else renderTop();
}

/* ---------- the picked files ---------- */
const CO_REP = runReport({ id: 'collection' });
const coCanTag = f => f.tagged === false && !f.cloud_only;
/** after an action on many files: the list read anew, the rest of the app told */
async function coReload() {
  try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
  if (PAGE !== 'collection') render();
  inboxChanged();
}
const coErrParts = (errs, stopped) => [
  errs.length ? t('coll.rep.errors', { n: I18N.num(errs.length) }) : '',
  stopped ? t('common.runStopped', { msg: errText(stopped) }) : ''];
/** Write tags in the picked files that have none: one question with the exact number (a file whose own name
 *  says something else is left for Prepare), then the report */
async function coBulkTags() {
  const files = coPicked().filter(coCanTag).map(f => f.name);
  if (!files.length) return;
  let p;
  try { p = await api('/api/tag', { preview: true, picked: true, files }); }
  catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
  const kept = (p.replaces || []).filter(x => !x.hand).length, n = p.writes - kept;
  if (n <= 0) {
    if (kept) return void CO_REP.show({ text: t('coll.ask.kept', { n: I18N.num(kept) }), tone: 'amber' });
    if (p.cloud_only) return void toast(tn('common.cloud.none', p.cloud_only), true);
    await coReload();
    return void toast(t('common.tagOne.nothing'));
  }
  if (!await uiConfirm({ title: tn('coll.ask.tags', n), body: kept ? `<p>${th('coll.ask.kept', { n: I18N.num(kept) })}</p>` : '',
    ok: t('coll.bar.tags', { n: I18N.num(n) }), icon: 'tag' })) return;
  CO_REP.busy({ text: t('tags.writingTags') });
  let rep = null, failed = null;
  try {
    const v = await qTask(t('tags.writingTags'), () => api('/api/tag', { picked: true, files }));
    rep = v.tag_report || {}; delete v.tag_report;
    DATA = v;
  } catch (e) { failed = e; }
  await coReload();
  if (failed) return void CO_REP.show({ text: t('common.error', { msg: errText(failed) }), tone: 'red' });
  const errs = rep.error_items || [], left = (rep.kept || []).length;
  CO_REP.show({ text: [t('coll.rep.tags', { n: I18N.num(rep.done || 0) }), left ? t('coll.rep.kept', { n: I18N.num(left) }) : '', ...coErrParts(errs, rep.stopped)],
    tone: errs.length || rep.stopped ? 'amber' : 'green', undo: rep.undo, items: errs });
}
/** Rename the picked files under one name pattern; the dialog's preview shows them */
function coBulkRename() {
  const keys = coPicked().map(f => f.name);
  if (!keys.length) return;
  openRename(keys, { picked: true, done: rep => {
    const errs = rep.error_items || [], left = (rep.conflicts || 0) + (rep.skipped || 0);
    CO_REP.show({ text: [t('coll.rep.rename', { n: I18N.num(rep.done || 0) }), left ? t('coll.rep.kept', { n: I18N.num(left) }) : '',
      rep.rb_on && rep.done ? t('common.rename.rbQueued') : '', ...coErrParts(errs, rep.stopped)],
      tone: errs.length || rep.stopped ? 'amber' : 'green', undo: rep.undo, items: errs });
  } });
}
/** Convert the picked files the player can't play, after one question */
async function coBulkConvert() {
  const files = coPicked().filter(f => f.can_convert).map(f => f.name);
  if (!files.length) return;
  const player = ((DATA.devices || []).find(d => d.id === DATA.device) || {}).label || '';
  if (!await uiConfirm({ title: tn('coll.ask.convert', files.length, { player }), body: `<p>${th('coll.ask.convertText')}</p>`,
    ok: t('coll.bar.convert'), icon: 'sliders' })) return;
  const text = t('app.queue.convert');
  CO_REP.busy({ text });
  const stop = followRun(p => CO_REP.busy({ text, done: p.done, total: p.total }));
  let rep = null, failed = null;
  try {
    const v = await qTask(text, () => api('/api/convert', { picked: true, files }), { run: true });
    rep = v.convert_report || {}; delete v.convert_report;
    DATA = v;
  } catch (e) { failed = e; }
  stop();
  await coReload();
  if (failed) return void CO_REP.show({ text: t('common.error', { msg: errText(failed) }), tone: 'red' });
  const errs = rep.error_items || [];
  CO_REP.show({ text: [t('coll.rep.convert', { n: I18N.num(rep.done || 0) }), rep.skipped ? t('coll.rep.kept', { n: I18N.num(rep.skipped) }) : '', ...coErrParts(errs, rep.stopped)],
    tone: errs.length || rep.stopped ? 'amber' : 'green', undo: rep.undo, backups: rep.done ? rep.run : '', items: errs });
}

/* ---------- a long list draws only the rows in view ----------
   From COLL_WINDOW_FROM rows the list holds the rows in view, COLL_OVER more above and below, and gaps
   as tall as the rows left out, drawn again on scroll. Drawn wherever they are: the row of the open edit
   form, of the focused control and of the open menu or popover, each with its neighbours, so Tab goes on
   to the next file. A row that stays keeps its element (the focus, the cover). Rows are as tall as each
   other, the edit form aside: both heights are measured on screen. */
const COLL_WINDOW_FROM = 1000, COLL_OVER = 30;
let COLL_WIN = null;   // the windowed list: { xs, edit (index of the edit row, -1), rows: Map index -> element }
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
const coGap = h => `<div class="ex-gap" style="height:${h}px"></div>`;
/** the list's place in the page: as tall as all its rows; coPaint fills it once it is on the page */
function coWindowHtml(xs) {
  const edit = xs.findIndex(x => 'x' + x.f.name === EDIT_ID && !CO_DELETING.has(x.f.name));
  COLL_WIN = { xs, edit, rows: new Map() };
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
  // the edit form, the row the keyboard is on and the one with the open menu stay drawn wherever they are
  for (const k of [w.edit, coRowOf(w, document.activeElement), coRowOf(w, MENU && MENU._anchor)])
    if (k >= 0) for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < n) want.add(j);
  for (const [k, row] of w.rows) if (!want.has(k)) { row.remove(); w.rows.delete(k); }
  box.querySelectorAll(':scope > .ex-gap').forEach(g => g.remove());
  const order = [...want].sort((a, b) => a - b);
  let prev = null;
  for (const k of order) {
    let row = w.rows.get(k);
    if (!row) {
      const t = document.createElement('template');
      t.innerHTML = exRow(w.xs[k].f, w.xs[k].i, k).trim();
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
  CO_NAV.sync();   // one row in the Tab order; the picked state of the rows drawn now
}
/** scroll so that row `k` of a windowed list is drawn, under the sticky header */
function coReveal(k) {
  const w = COLL_WIN, box = $('#ex-win'), body = $('#page-body');
  if (!w || !box) return;
  const head = body.querySelector('.thead'), under = head ? head.offsetHeight : 0;
  const top = box.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + coTop(w, k);
  if (top - under < body.scrollTop) body.scrollTop = top - under;
  else if (top + COLL_ROW_H > body.scrollTop + body.clientHeight) body.scrollTop = top + COLL_ROW_H - body.clientHeight;
  coPaint();
}
let COLL_FRAME = 0;
function coSchedule() {
  if (COLL_WIN && !COLL_FRAME) COLL_FRAME = requestAnimationFrame(() => { COLL_FRAME = 0; coPaint(); });
}

/* ---------- page ---------- */
const coHead = () => `<div class="thead ex-head" role="row" aria-rowindex="1"><span role="columnheader">${CO_PICK.head()}</span><span></span>${
  CO_SORT.head('title')}${CO_SORT.head('added')}${CO_SORT.head('key')}${CO_SORT.head('length')}<span class="co-todo" role="columnheader">${
  esc(t('coll.head.todo'))}</span>${CO_SORT.head('playlists')}<span role="columnheader"></span></div>`;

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
    if (!CO_FIND_SEEN) coResumeFind();
    if (typeof syncPageShown === 'function') syncPageShown();   // sync.js: files only in the cloud, folders not here (its notes on top)
  },
  sub: () => {
    if (!COLL) return CO_SCAN ? esc(tn('coll.sub.read', CO_SCAN)) : th('coll.sub.scanning');
    if (COLL.error) return th('coll.sub.failed');
    coInCheck();
    const fs = coScope(), unmatched = fs.filter(f => f.unmatched).length;
    const parts = [esc(coScopeName()), tnh('coll.sub.files', fs.length)];
    if (unmatched) parts.push(th('coll.sub.unmatched', { n: I18N.num(unmatched) }));
    if (COLL.dups_pending) parts.push(th('coll.sub.dupsPending', { n: I18N.num(COLL.dups_pending) }));
    return factsHtml(parts);
  },
  actions: () => {
    const open = coFindCount();   // what Find all would look up: its badge, and no button for none
    // on Duplicates: delete the copies no playlist uses, keeping one of each recording
    const spares = COLL && !COLL.error && CO_SHOW.has('dups') ? coSpares().length : 0;
    if (spares) return `<button class="btn" onclick="loadCollection()" ${COLL_BUSY ? 'disabled' : ''} title="${esc(t('coll.rescanTip'))}">${COLL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>`
      + `<button class="btn btn-danger" onclick="coDelete(coSpares(), { spares: true })" title="${esc(t('coll.del.sparesTip'))}">${icon('trash')}${esc(t('coll.del.spares'))}${badge(spares)}</button>`;
    // Find all is the main button only while the list shows what it works on; Rescan keeps its label and width while it scans, as on Downloads
    const main = CO_SHOW.has('unmatched') || CO_SHOW.has('decide');
    return `<button class="btn" onclick="loadCollection()" ${COLL_BUSY ? `disabled aria-label="${esc(t('inbox.scanningShort'))}"` : ''} title="${esc(t('coll.rescanTip'))}">${COLL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('folderSearch')}${esc(t('common.rescan'))}</button>`
      + (open && !scOff() ? `<button class="btn${main ? ' btn-primary' : ''}" id="btn-findall" onclick="findAll()"${CO_FINDING ? ' disabled' : ''} title="${esc(t('extras.findAll.tip'))}">${icon('search')}${esc(t('extras.findAll.button'))}${badge(open)}</button>` : '');
  },
  tools: () => {
    if (!COLL || COLL.error) return '';
    coInCheck();
    return CO_SHOW.button() + coInButton(Q.trim().toLowerCase());
  },
  get search() { return t('coll.search'); },
  body: q => {
    const coReports = () => CO_FIND_REP.html() + CO_REP.html();
    exKeepDraft();
    COLL_WIN = null;
    CO_KEYS = CO_PICKABLE = [];
    const table = (inner, count = 1) => `<div class="table" id="co-list" role="grid" aria-label="${esc(t('app.nav.collection'))}" aria-multiselectable="true" aria-rowcount="${count}">${inner}</div>`;
    if (!COLL) return coReports() + `<div class="table"><div class="empty"><span class="spin ib-spin"></span><p>${th('coll.sub.scanning')}</p></div></div>`;
    if (COLL.error) return coReports() + `<div class="table">${coHead()}${emptyHtml({ ico: 'alert', title: th('coll.failedTitle'), text: errHtml(COLL.err || COLL.error),
      acts: `<button class="btn" onclick="loadCollection()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` })}</div>`;
    if (!COLL.roots.length) return coReports() + `<div class="table">${emptyHtml({ ico: 'folder', title: th('coll.noRootsTitle'), text: th('coll.noRootsText'),
      acts: `<button class="btn btn-primary" onclick="go('settings')">${icon('settings')}${esc(t('app.libMenu.settings'))}</button>` })}</div>`;
    const files = coRows(q);
    CO_KEYS = files.map(f => f.name);
    CO_PICKABLE = CO_DELETING.size ? CO_KEYS.filter(n => !CO_DELETING.has(n)) : CO_KEYS;
    const index = new Map(COLL.files.map((f, i) => [f, i]));
    const xs = files.map(f => ({ f, i: index.get(f) }));
    const rows = xs.length >= COLL_WINDOW_FROM ? coWindowHtml(xs) : xs.map(({ f, i }, k) => exRow(f, i, k)).join('');
    const empty = COLL.files.length
      ? emptyHtml(emptyOf('search', 'tags.empty.noFiles', q ? 'common.tryOtherSearch' : 'tags.empty.filter'))
      : emptyHtml(emptyOf('folder', 'coll.emptyTitle', 'coll.emptyText'));
    return coReports() + listCount({ shown: files.length, total: coScope().length, unit: 'files', filter: CO_SHOW, pick: CO_PICK })
      + table(`${coHead()}${rows || empty}`, files.length + 1);
  },
  after: () => { coPaint(); if (!COLL_WIN && $('#co-list')) CO_NAV.sync(); },
  selbar: () => {
    if (!COLL || COLL.error || !CO_PICK.size) return CO_PICK.bar('');
    const fs = coPicked(), tags = fs.filter(coCanTag).length, convert = fs.filter(f => f.can_convert).length;
    const del = fs.filter(f => !(f.in || []).length && !CO_DELETING.has(f.name)).length;
    return CO_PICK.bar(
      (tags ? `<button type="button" class="btn btn-primary btn-sm" onclick="coBulkTags()">${icon('tag')}${esc(t('coll.bar.tags', { n: I18N.num(tags) }))}</button>` : '')
      + `<button type="button" class="btn btn-sm" onclick="coBulkRename()">${icon('pencil')}${esc(t('coll.bar.rename'))}</button>`
      + (convert ? `<button type="button" class="btn btn-sm" onclick="coBulkConvert()">${icon('sliders')}${esc(t('coll.bar.convert'))}</button>` : '')
      + (del ? `<button type="button" class="btn btn-sm btn-danger" onclick="coDelete(coPicked())">${icon('trash')}${esc(t('coll.bar.del'))}</button>` : ''));
  },
};
