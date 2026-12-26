/* Page: rekordbox — the library as rekordbox keeps it, and the place to change its playlists. Left: the tree of
   folders and playlists (folders fold; a playlist shows its count, intelligent and special ones a small tag), above it
   the fixed entry "rekordbox collection", and under it My Tag with its categories, values and counts. Right: what was
   chosen. A playlist: its tracks in rekordbox's order, each with the DJ HQ collection file it is. An intelligent
   playlist: its rules as sentences (rekordbox works out which tracks match, DJ HQ only shows the rules). A folder: what
   is inside it. The collection: every track rekordbox has. The source (or the collection, in One list) is narrowed with
   the Show menu (RBL_SHOW, listkit.js).
   SIDE BY SIDE (the default, kept in localStorage `djhq.rblib.split`): two panes right of the tree, the source (the
   collection or any playlist, picked in the pane) and the target (the playlist chosen in the tree). Tracks are added,
   removed and reordered by drag and drop (pages/rbldrag.js), or with the buttons and keys (rbl.add, rbl.remove, rbl.up, rbl.down; Delete or Backspace on a row of the target does Remove)
   that do the same. ONE LIST shows the chosen node alone, as before. A pane has its own search, and a selection: click,
   Mod+click toggles, Shift+click takes the range. Each pane scrolls inside itself (the page does not); on the rows of the
   pane last used the keys are ArrowUp / ArrowDown (previous / next track, Shift extends the selection), Home / End and Space
   (play / pause the track in DJ HQ's player, when it is matched to a file; while a file plays, the arrows switch it to the
   track they land on). Those are fixed keys of the list, as Track analysis' list has them; Space is the player's key.
   The server is POST /api/rblib (src/rblibrary.ts: tree, list, collection) for reading, which works while rekordbox runs,
   and POST /api/rblib/edit for every change: one action, one write, one Undo, only into a closed rekordbox. The page
   changes nothing before the server answers. Editing is on only where RBL.edit.on, no Cloud Library Sync, the write
   schema is there and rekordbox is closed (rblCan; `/api/rekordbox {op: 'status'}` is read on show and every 10 s while it
   runs); else the rows can't be dragged, the buttons are off and one line says why. Drawn also while the SoundCloud
   playlist was never fetched (noData): it has nothing to do with it. */

let RBL = null;          // the last tree answer of /api/rblib; null until one came
let RBL_ERR = null;      // why the first read failed (an error from api()); a later failure keeps RBL and toasts
let RBL_BUSY = false;
let RBL_SEQ = 0;         // the newest tree read: an older answer is dropped
let RBL_SEL = '';        // the chosen node's id, '' = none; '*all' = the collection (One list)
let RBL_LIST = null;     // the chosen playlist's (or the collection's) tracks: { id, ver, rows } | { id, error } | { id, busy: true }
let RBL_LSEQ = 0;        // the newest list read
const RBL_SHUT = new Set();   // ids of the folders folded; every folder starts open
let RBL_NODE = '';       // the node of the tree last focused: Tab goes back to it
let RBL_MENU_BACK = false;   // the menu of a node was opened from the keys: the focus goes back to the node
const RBL_CAP = 1000;    // tracks drawn of one list, after the search
const RBL_ALL = '*all';  // the id of the collection (as the server names it)
const RBL_SPLIT_LS = 'djhq.rblib.split';
const rblSplitGet = () => { try { return localStorage.getItem(RBL_SPLIT_LS) !== '0'; } catch { return true; } };
let RBL_SPLIT = rblSplitGet();   // side by side (the default) or one list
let RBL_SRC = RBL_ALL;   // side by side: what the source pane shows (the collection, or a playlist's id)
let RBL_SLIST = null;    // the source pane's tracks, like RBL_LIST
let RBL_SSEQ = 0;        // the newest source read
const RBL_Q = { src: '', tgt: '' };                     // each pane's search, lower case
const RBL_PICK = { src: new Set(), tgt: new Set() };    // each pane's selection (content ids in the source, song row ids in the target)
const RBL_ANCHOR = { src: null, tgt: null };            // where Shift+click's range starts
const RBL_CUR = { src: null, tgt: null };               // each pane's row the keys start from (the last clicked or moved to)
let RBL_ACT = 'src';     // the pane the keys of the rows act on: the one last used
let RBL_AUD = 0;         // the timer of an audition while an arrow key repeats
let RBL_RUN = false;     // rekordbox is open: editing waits (read on show, then every 10 s while it runs)
let RBL_TIMER = 0;
let RBL_EDIT = false;    // an edit is on its way: the target pane waits for the answer

/** the two switches the page kept before the Show menu, read once: what they hid is what the menu shows now */
function rblShowFrom() {
  const ids = [];
  try {
    if (localStorage.getItem('djhq.rblib.have') === '0') ids.push('notin');
    if (localStorage.getItem('djhq.rblib.nocue') === '1') ids.push('nocue');
    localStorage.removeItem('djhq.rblib.have'); localStorage.removeItem('djhq.rblib.nocue');
  } catch { /* nothing to read */ }
  return ids.length ? ids : null;
}
/** what the Show menu narrows: the source pane's list, or the collection in One list (else nothing) */
const rblShowList = () => RBL_SPLIT ? rblListOf('src') : RBL_SEL === RBL_ALL ? rblListOf('tgt') : null;
/** the Show menu of the source: not in the playlist being changed, in no playlist (the collection only), without cues */
const RBL_SHOW = showFilter({ id: 'rblib', keep: true, from: rblShowFrom,
  groups: [
    { id: 'notin', options: [{ id: 'notin', label: 'rblib.src.notin', tip: () => t('rblib.src.notinTip', { name: rblTargetNode().name }),
      when: () => RBL_SPLIT && !!rblTargetNode(), test: (r, ctx) => !ctx.have.has(r.content_id) }] },
    { id: 'orphans', options: [{ id: 'orphans', label: 'rblib.src.orphans', tip: 'rblib.src.orphansTip',
      when: () => (RBL_SPLIT ? RBL_SRC : RBL_SEL) === RBL_ALL && !!RBL && !!RBL.collection && RBL.collection.orphans != null, test: r => r.in_pl === 0 }] },
    { id: 'cue', options: [{ id: 'nocue', label: 'rblib.src.cues', tip: 'rblib.src.cuesTip', test: r => !(r.cues > 0) }] },
  ],
  ctx: () => { const L = rblListOf('tgt'); return { have: new Set(L ? L.rows.map(r => r.content_id) : []) }; },
  rows: () => { const L = rblShowList(); return L ? L.rows : []; },
  changed: () => { rblPrune('src'); rblDraw(true); } });

/* sorting by a column (listkit.js listSort). No column: rekordbox's own order, which is the order that can be changed by hand */
/** a row's key as a number for sorting: 8A, 8B, 9A …; null for none */
function rblCamNo(r) {
  const k = kParse(r.key || r.key_show);
  if (!k) return null;
  const c = kCam(k.pc, k.minor ? 'moll' : 'dur');
  return parseInt(c, 10) * 2 + (c.endsWith('B') ? 1 : 0);
}
const rblCols = artist => Object.assign({ title: { label: 'rblib.col.title', get: r => r.title || '' } },
  artist ? { artist: { label: 'rblib.col.artist', get: r => r.artist || '' } } : {}, {
    bpm: { label: 'rblib.col.bpm', type: 'num', cls: 'rbl-num r', get: r => r.bpm > 0 ? r.bpm : null },
    key: { label: 'rblib.col.key', type: 'num', get: rblCamNo },
  });
const rblSorter = (pane, artist) => listSort({ id: 'rblib.' + pane, cols: rblCols(artist), base: { label: 'rblib.sort.base' }, changed: () => rblSortChanged(pane) });
const RBL_SORT = { src: rblSorter('src'), tgt: rblSorter('tgt'), one: rblSorter('one', true) };   // the two panes, and One list
const RBL_SORTED = {};   // each list's rows in the chosen order, kept until the list or the choice changes
const RBL_QUEUE = {};    // the player's queue each pane last handed over
function rblInOrder(pane, rows) {
  const { col, dir } = RBL_SORT[pane];
  if (!col) return rows;
  const c = RBL_SORTED[pane];
  if (c && c.rows === rows && c.col === col && c.dir === dir) return c.out;
  const out = RBL_SORT[pane].apply(rows);
  RBL_SORTED[pane] = { rows, col, dir, out };
  return out;
}
/** the playlist being changed is shown sorted by a column: its order can't be changed by hand */
const rblByColumn = () => !!RBL_SORT.tgt.col;
function rblSortChanged(pane) {
  rblDraw();
  if (typeof PLAYER === 'object' && PLAYER.queue && PLAYER.queue === RBL_QUEUE[pane]) rblSetQueue(pane);   // previous / next follow the screen
}
/** a click on the "#" header: back to the playlist's own order */
const rblSortBase = pane => RBL_SORT[pane].set('');
const rblNoHead = pane => `<th scope="col" class="rbl-no"><button type="button" class="sort-b" id="sort-rblib-${pane}-no" title="${esc(t('rblib.sort.base'))}" onclick="rblSortBase('${pane}')">${esc(t('rblib.col.no'))}</button></th>`;

const rblNode = id => RBL && RBL.nodes.find(n => n.id === id) || null;
/** a node whose tracks the source pane can show: not a folder, and not an intelligent playlist (DJ HQ only has its rules) */
const rblCanSource = id => { const n = rblNode(id); return !!n && n.kind !== 'folder' && n.kind !== 'smart'; };
/** the node ids as an onclick argument: any text is safe in it */
const rblArg = id => esc(JSON.stringify(String(id)));
const rblPaged = () => typeof PAGE !== 'undefined' && PAGE === 'rblib';
/** what scrolls on the page: the two lists, the tree and the page itself */
const RBL_SCROLLS = ['#rbl-b-src', '#rbl-b-tgt', '.rbl-treebox', '#page-body'];
const rblScrollGet = () => typeof document !== 'object' || !document || !document.querySelector ? [] : RBL_SCROLLS.map(s => { const el = document.querySelector(s); return el ? [s, el.scrollTop] : null; }).filter(Boolean);
function rblScrollPut(saved) {
  for (const [s, top] of saved) { const el = document.querySelector(s); if (el && el.scrollTop !== top) el.scrollTop = top; }
}
/** the page drawn again; side by side, a change of the lists only paints the panes (the search boxes keep their focus) */
function rblDraw(whole) {
  if (!rblPaged() || typeof render !== 'function') return;
  if (!whole && RBL_SPLIT && typeof document === 'object' && document && document.getElementById('rbl-b-tgt')) return rblPaint();
  const was = rblPaneFocus(), row = rblRowFocus(), sc = rblScrollGet();
  render();
  rblScrollPut(sc);   // the whole page is drawn again: the lists and the tree stay where they were scrolled to, not at the top
  if (was) rblRefocus(was, row);   // the redraw took the focus from a row or a button of a pane: it goes back, so the keys of the rows go on
}

/* ---------- may it be changed here ---------- */
/** editing is on: the connection switch, no Cloud Library Sync, the write schema, and rekordbox closed */
const rblOn = () => !!(RBL && RBL.edit && RBL.edit.on && !RBL.edit.cloud && RBL.edit.schema && !RBL_RUN);
/** and no edit is on its way (one at a time: the page waits for the answer) */
const rblCan = () => rblOn() && !RBL_EDIT;
/** an error's words as a heading of their own: a capital first, except where they start with the name rekordbox */
const rblTitle = said => said.startsWith('rekordbox') ? said : said.charAt(0).toUpperCase() + said.slice(1);
/** the one line that says why not ('' when it can, or when the page already says so: Cloud Library Sync has its note) */
function rblHint() {
  if (!RBL || !RBL.edit || rblOn() || RBL.edit.cloud) return '';
  if (!RBL.edit.on) return t('rblib.edit.off');
  if (!RBL.edit.schema) return rblTitle(errText({ code: 'rb_schema_changed' }, 'rblib'));
  return t('rblib.edit.running');
}
/** what of the library could not be read, in the page's words (the server names tables and columns) */
function rblParts(missing) {
  const part = m => /^djmd(Song)?MyTag/.test(m) ? 'tags' : m === 'djmdPlaylist.SmartList' ? 'smart' : /^djmdSongPlaylist/.test(m) ? 'tracks' : /^djmdPlaylist/.test(m) ? 'lists' : '';
  const parts = [...new Set(missing.map(part).filter(Boolean))];
  return I18N.list((parts.length ? parts : ['lists']).map(p => t('rblib.note.part.' + p)));
}
/** the playlist tracks go into: the chosen node when it is one of the user's playlists (not intelligent, not rekordbox's own, not a folder) */
function rblTargetNode() {
  const n = rblNode(RBL_SEL);
  return n && n.kind === 'playlist' && !n.special ? n : null;
}
/** its id once its tracks are drawn (the answer to an edit names their order), else '' */
function rblTargetId() {
  const n = rblTargetNode();
  return n && rblCan() && RBL_LIST && RBL_LIST.id === n.id && RBL_LIST.rows ? n.id : '';
}

/* ---------- reading ---------- */
async function rblRead() {
  if (RBL_BUSY) return;
  const seq = ++RBL_SEQ;
  RBL_BUSY = true;
  if (rblPaged()) render();
  try {
    const got = await api('/api/rblib', { op: 'tree' });
    if (seq !== RBL_SEQ) return;
    RBL = got; RBL_ERR = null;
    if (RBL_SEL && RBL_SEL !== RBL_ALL && !rblNode(RBL_SEL)) { RBL_SEL = ''; RBL_LIST = null; }
    if (RBL_SRC !== RBL_ALL && !rblCanSource(RBL_SRC)) RBL_SRC = RBL_ALL;
  } catch (e) {
    if (seq !== RBL_SEQ) return;
    if (!RBL) RBL_ERR = e; else toast(errText(e, 'rblib'), true);
  }
  RBL_BUSY = false;
  rblDraw(true);
  // the chosen playlist is read again with the tree (rekordbox may have changed it)
  if (RBL) rblReadAll();
}
function rblReload() { rblRead(); rblStatus(); }
/** what a read on its way would say is old (the connection was just turned on, a change was just undone): read again over it */
function rblReadAfresh() { RBL_BUSY = false; return rblRead(); }
/** the lists on show, read again */
function rblReadAll() {
  if (RBL_SEL === RBL_ALL || rblHasList(rblNode(RBL_SEL))) rblReadList(RBL_SEL, true);
  if (RBL_SPLIT) rblReadSrc(true);
}
const rblHasList = n => !!n && (n.kind === 'playlist' || n.kind === 'other');
/** what to ask the server for a list: the collection or a playlist */
const rblAsk = id => id === RBL_ALL ? { op: 'collection' } : { op: 'list', id };
const rblSeen = got => got.error ? { id: got.id, error: got.error } : { id: got.id, ver: got.ver || '', rows: got.rows };
async function rblReadList(id, quiet) {
  const seq = ++RBL_LSEQ;
  if (!quiet || !RBL_LIST || RBL_LIST.id !== id) { RBL_LIST = { id, busy: true }; rblDraw(); }
  let got;
  try { got = await api('/api/rblib', rblAsk(id)); got.id = id; } catch (e) { got = { id, error: e }; }
  if (seq !== RBL_LSEQ) return;   // another list was chosen meanwhile: only the newest answer is drawn
  rblHold(() => { RBL_LIST = rblSeen(got); rblPrune('tgt'); rblPrune('src'); });
  rblDraw();
}
/** the source pane's tracks (side by side) */
async function rblReadSrc(quiet) {
  const id = RBL_SRC, seq = ++RBL_SSEQ;
  if (!quiet || !RBL_SLIST || RBL_SLIST.id !== id) { RBL_SLIST = { id, busy: true }; rblDraw(); }
  let got;
  try { got = await api('/api/rblib', rblAsk(id)); got.id = id; } catch (e) { got = { id, error: e }; }
  if (seq !== RBL_SSEQ) return;
  rblHold(() => { RBL_SLIST = rblSeen(got); rblPrune('src'); });
  rblDraw();
}
/** the selection keeps only rows that are still there */
function rblPrune(pane) {
  const L = rblListOf(pane);
  if (!L || !L.rows) return;
  const keys = new Set(rblBase(pane, L).map(r => rblKey(pane, r)));   // a track the source hides is not selected any more
  for (const k of [...RBL_PICK[pane]]) if (!keys.has(k)) RBL_PICK[pane].delete(k);
  if (RBL_ANCHOR[pane] && !keys.has(RBL_ANCHOR[pane])) RBL_ANCHOR[pane] = null;
}
function rblPick(id) {
  RBL_SEL = id;
  RBL_PICK.tgt.clear(); RBL_ANCHOR.tgt = null; RBL_Q.tgt = '';
  if (id !== RBL_ALL && !rblHasList(rblNode(id))) { RBL_LSEQ++; RBL_LIST = null; render(); return; }
  RBL_LIST = { id, busy: true }; RBL_LSEQ++; render();
  rblListView(id);
  return rblReadList(id, true).then(() => rblListView(id));   // again: the list has grown with its rows
}
/** stacked (a narrow window) the lists are under the tree: they are brought into view (side by side both panes, which may
 *  differ in height above their lists) */
function rblListView(id) {
  if (RBL_SEL !== id || !rblPaged() || typeof matchMedia !== 'function' || !matchMedia('(max-width: 900px)').matches) return;
  const el = typeof document === 'object' && document && document.querySelector && document.querySelector(RBL_SPLIT ? '.rbl-panes' : '.rbl-pane');
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
}
/** the entry "rekordbox collection": the source pane's collection side by side, the whole page's list in One list */
function rblPickAll() {
  if (RBL_SPLIT) { rblSetSrc(RBL_ALL); return; }
  RBL_PICK.src.clear(); RBL_ANCHOR.src = null;
  rblPick(RBL_ALL);
}
function rblFold(id) {
  if (!RBL_SHUT.delete(id)) RBL_SHUT.add(id);
  const sc = rblScrollGet();
  render();
  rblScrollPut(sc);
}
function rblSetSplit(on) {
  if (RBL_SPLIT === !!on) return;
  RBL_SPLIT = !!on;
  try { localStorage.setItem(RBL_SPLIT_LS, on ? '1' : '0'); } catch { /* not kept */ }
  RBL_PICK.src.clear(); RBL_PICK.tgt.clear(); RBL_ANCHOR.src = RBL_ANCHOR.tgt = null; RBL_CUR.src = RBL_CUR.tgt = null; RBL_ACT = 'src';
  if (RBL_SPLIT) {
    if (RBL_SEL === RBL_ALL) { RBL_SEL = ''; RBL_LIST = null; RBL_LSEQ++; }
    render();
    if (RBL) rblReadSrc();
  } else { RBL_SSEQ++; render(); }
}
function rblSetSrc(id) {
  RBL_SRC = id || RBL_ALL;
  RBL_PICK.src.clear(); RBL_ANCHOR.src = null; RBL_Q.src = '';
  RBL_SLIST = { id: RBL_SRC, busy: true }; RBL_SSEQ++; render();
  rblReadSrc(true);
}
/* ---------- editing state ---------- */
/** whether rekordbox is open (it is read on show, then every 10 s while it is open or an edit was turned down for it) */
async function rblStatus() {
  clearTimeout(RBL_TIMER);
  try {
    const st = await api('/api/rekordbox', { op: 'status' }), was = RBL_RUN;
    RBL_RUN = !!(st && st.running === true);
    if (was !== RBL_RUN) rblDraw(true);   // the note and the header's buttons too, not only the lists
  } catch { /* the page stays as it is */ }
  if (RBL_RUN && rblPaged()) RBL_TIMER = setTimeout(rblStatus, 10000);
}

/* ---------- the tree ---------- */
const rblIcon = n => n.kind === 'folder' ? 'folder' : n.kind === 'smart' ? 'sparkles' : 'listMusic';
let RBL_REN = null;   // the id of the node being renamed inline

/** the fixed first entry: rekordbox's whole collection (the source pane's, side by side) */
function rblAllEntry() {
  const on = !RBL_SPLIT && RBL_SEL === RBL_ALL, from = RBL_SPLIT && RBL_SRC === RBL_ALL, n = RBL.collection && RBL.collection.n;
  const name = t('rblib.src.collection');
  return `<div class="rbl-row rbl-all" data-node="${RBL_ALL}"><span class="rbl-tog-pad"></span><button class="rbl-node${from ? ' rbl-from' : ''}"${rblItem(RBL_ALL, 1, on)}${rblNames(name, from, n)}${on ? ' aria-current="true"' : ''} onclick="rblPickAll()">${icon('disc')}<span class="rbl-nm">${esc(name)}</span>${n == null ? '' : `<span class="rbl-n">${esc(I18N.num(n))}</span>`}</button></div>`;
}
/** a tree button's title and, where the title says more than the text inside, its accessible name (with the track count) */
function rblNames(title, from, n) {
  if (!from) return ` title="${esc(title)}"`;
  const full = t('rblib.src.mark', { name: title });
  return ` title="${esc(full)}" aria-label="${esc(full + (n == null ? '' : ', ' + tn('rblib.list.tracks', n)))}"`;
}
/** New playlist / New folder, above the tree */
function rblTreeBar() {
  const off = rblCan() ? '' : ' disabled';
  return `<div class="rbl-bar"><button class="btn btn-sm" type="button" onclick="rblCreate(false)"${off}>${icon('plus')}${esc(t('rblib.act.newPl'))}</button>
    <button class="btn btn-sm" type="button" onclick="rblCreate(true)"${off}>${icon('folder')}${esc(t('rblib.act.newFolder'))}</button></div>`;
}
/** the node of the tree Tab stops on: the last focused one, else the chosen one, else the first (the collection's entry) */
function rblTreeStopId() {
  const seen = id => {
    if (id === RBL_ALL) return true;
    let n = rblNode(id);
    for (let i = 0; n && n.parent !== 'root' && i < 50; i++) { if (RBL_SHUT.has(n.parent)) return false; n = rblNode(n.parent); }
    return !!n;
  };
  return [RBL_NODE, RBL_SEL].find(id => id && seen(id)) || RBL_ALL;
}
/** what makes a node's button an item of the tree (the arrows move among them, rblTreeKey) */
const rblItem = (id, level, chosen, stop = rblTreeStopId()) => ` role="treeitem" aria-level="${level}" aria-selected="${chosen}" tabindex="${id === stop ? 0 : -1}"`;
function rblTree(nodes) {
  const stop = rblTreeStopId(), kids = new Map();
  for (const n of nodes) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); }
  for (const list of kids.values()) list.sort((a, b) => a.seq - b.seq);
  const mark = n => (n.special ? tag(t('rblib.tree.special'), 'outline') : '') + (n.kind === 'other' ? tag(t('rblib.tree.other'), 'outline') : '');
  const sel = n => RBL_SEL === n.id ? ' aria-current="true"' : '';
  // side by side, the playlist the tracks are taken from has a quiet mark; the one being changed keeps the accent, also when it is both
  const src = n => RBL_SPLIT && RBL_SRC === n.id && RBL_SEL !== n.id;
  // an intelligent playlist has its own icon: what it is stands in its title and its accessible name, not in a tag
  const names = n => {
    const smart = n.kind === 'smart' ? t('rblib.tree.smart') : '', path = rblPath(n);   // a cut name is read whole, with where it is
    const title = smart ? `${path} (${smart})` : path;
    if (src(n)) return rblNames(title, true, n.n);
    return smart ? ` title="${esc(title)}" aria-label="${esc(`${n.name}, ${smart}`)}"` : ` title="${esc(path)}"`;
  };
  const level = (parent, depth) => {
    const list = kids.get(parent) || [];
    return list.length ? `<ul class="rbl-ul" role="${depth > 1 ? 'group' : 'none'}">${list.map(n => item(n, depth)).join('')}</ul>` : '';
  };
  const more = n => `<button class="btn btn-sm btn-ghost btn-icon rbl-more" type="button" tabindex="-1" aria-label="${esc(t('rblib.act.more') + ': ' + n.name)}" title="${esc(t('rblib.act.more'))}" onclick="rblNodeMenu(this, ${rblArg(n.id)})">${icon('more')}</button>`;
  const rename = n => `<input class="input rbl-ren" id="rbl-ren" type="text" maxlength="255" value="${esc(n.name)}" aria-label="${esc(t('rblib.act.rename'))}" onkeydown="rblRenKey(event)" onblur="rblRenDone(this.value)">`;
  const item = (n, depth) => {
    const drag = rblCan() && !n.special && (n.kind === 'playlist' || n.kind === 'folder');
    const row = `class="rbl-row" data-node="${esc(n.id)}" data-kind="${n.kind}"${drag ? ' draggable="true" ondragstart="rblDragStart(event)" ondragend="rblDragEnd()"' : ''} ondragenter="rblTreeOver(event)" ondragover="rblTreeOver(event)" ondrop="rblTreeDrop(event)" oncontextmenu="rblMenuAt(event, ${rblArg(n.id)})"`;
    const body = RBL_REN === n.id ? rename(n) : null;
    if (n.kind === 'folder') {
      const open = !RBL_SHUT.has(n.id), label = t(open ? 'rblib.tree.fold' : 'rblib.tree.unfold', { name: n.name });
      return `<li role="none"><div ${row}><button class="rbl-tog" type="button" tabindex="-1" aria-expanded="${open}" aria-label="${esc(label)}" title="${esc(label)}" onclick="rblFold(${rblArg(n.id)})">${icon(open ? 'chevronDown' : 'chevronRight')}</button>
        ${body || `<button class="rbl-node"${rblItem(n.id, depth, RBL_SEL === n.id, stop)} aria-expanded="${open}" title="${esc(rblPath(n))}"${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon('folder')}<span class="rbl-nm">${esc(n.name)}</span></button>`}${more(n)}</div>${open ? level(n.id, depth + 1) : ''}</li>`;
    }
    const count = n.n == null ? '' : `<span class="rbl-n">${esc(I18N.num(n.n))}</span>`;
    return `<li role="none"><div ${row}><span class="rbl-tog-pad"></span>
      ${body || `<button class="rbl-node${src(n) ? ' rbl-from' : ''}"${rblItem(n.id, depth, RBL_SEL === n.id, stop)}${names(n)}${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon(rblIcon(n))}<span class="rbl-nm">${esc(n.name)}</span>${mark(n)}${count}</button>`}${more(n)}</div></li>`;
  };
  return level('root', 1);
}
function rblTags(tags) {
  const body = tags.length ? tags.map(c => `<div class="rbl-cat"><h4 class="trunc" title="${esc(c.name)}">${esc(c.name)}</h4>
      <ul class="rbl-vals">${c.values.map(v => `<li><span class="rbl-nm" title="${esc(v.name)}">${esc(v.name)}</span><span class="rbl-n" title="${esc(tn('rblib.tags.values', v.n))}">${esc(I18N.num(v.n))}</span></li>`).join('')}</ul></div>`).join('')
    : `<p class="faint">${esc(t('rblib.tags.none'))}</p>`;
  return `<section class="rbl-tags" aria-label="${esc(t('rblib.tags.title'))}"><h3>${icon('tag')}${esc(t('rblib.tags.title'))}</h3>${body}</section>`;
}

/* ---------- the tree by keyboard: one Tab stop, the arrows move among the items without choosing (choosing reads a list) ---------- */
const rblTreeItems = () => typeof document === 'object' && document && document.querySelectorAll ? [...document.querySelectorAll('.rbl-treebox [role="treeitem"]')] : [];
/** the id of the node an element of the tree belongs to */
const rblNodeOf = el => { const row = el && el.closest ? el.closest('.rbl-row') : null; return row ? row.dataset.node : ''; };
/** the item Tab stops on from now */
function rblTreeStop(item) {
  RBL_NODE = rblNodeOf(item);
  for (const x of rblTreeItems()) x.tabIndex = rblNodeOf(x) === RBL_NODE ? 0 : -1;
}
function rblTreeGo(item) { if (item) { rblTreeStop(item); item.focus(); } }
/** where the keyboard is in the tree: the node and its place among the items, null when it is elsewhere */
function rblTreeAt() {
  const ae = typeof document === 'object' && document ? document.activeElement : null;
  if (!ae || !ae.closest || !ae.closest('.rbl-treebox')) return null;
  const id = rblNodeOf(ae);
  return { id, i: rblTreeItems().findIndex(x => rblNodeOf(x) === id) };
}
/** after a redraw that lost the focus: the same node, or with the node gone the one now at its place */
function rblTreeBack(at) {
  if (!at) return;
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae !== document.documentElement && ae.isConnected !== false && !(ae.closest && ae.closest('.rbl-treebox'))) return;
  const items = rblTreeItems();
  rblTreeGo(items.find(x => rblNodeOf(x) === at.id) || items[Math.min(Math.max(at.i, 0), items.length - 1)]);
}
function rblTreeIn(e) {
  const el = e.target;
  if (!el || !el.getAttribute) return;
  if (el.getAttribute('role') === 'treeitem') { RBL_MENU_BACK = false; rblTreeStop(el); }
  // a menu opened from the keys hands the focus back to the node, not to the "More" button it hung from
  else if (RBL_MENU_BACK && !(typeof MENU !== 'undefined' && MENU) && el.classList.contains('rbl-more')) {
    RBL_MENU_BACK = false;
    const item = el.closest('.rbl-row').querySelector('[role="treeitem"]');
    if (item) item.focus();
  }
}
/** whether a key pressed in the tree is the tree's own, so that the players' keys leave it (their listeners are captured, so they hear it
 *  first: pages/discover.js, player.js): the arrows, Space and a letter, without a modifier */
function rblTreeOwnsKey(e) {
  const el = document.activeElement;
  if (!el || !el.closest || !el.closest('.rbl-treebox') || el.tagName === 'INPUT' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  return /^Arrow(Left|Right|Up|Down)$/.test(e.key) || /^[ \p{L}\p{N}]$/u.test(e.key);
}
/** ↑ ↓ previous / next node, Home / End, → opens a folder or goes into it, ← closes it or goes to the parent, a letter the next node
 *  that starts with it, F2 renames, the menu key and Shift+F10 open "More". Enter and Space press the item. A used key goes no
 *  further, so neither the player nor the lists take it */
function rblTreeKey(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing || (e.target && e.target.tagName === 'INPUT') || rblCovered()) return;
  const id = rblNodeOf(e.target), items = rblTreeItems(), i = items.findIndex(x => rblNodeOf(x) === id);
  if (i < 0) return;
  const item = items[i], level = x => +x.getAttribute('aria-level'), open = item.getAttribute('aria-expanded');
  const used = () => { e.preventDefault(); e.stopPropagation(); };
  if (e.key === 'Enter' || e.key === ' ') { if (e.target === item) e.stopPropagation(); return; }   // the button presses itself
  if (e.key === 'F2') { used(); return rblRenameStart(id); }
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    const more = item.closest('.rbl-row').querySelector('.rbl-more');
    if (more) { used(); RBL_MENU_BACK = true; rblNodeMenu(more, id); }
    return;
  }
  if (e.shiftKey) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { used(); return rblTreeGo(items[i + (e.key === 'ArrowDown' ? 1 : -1)]); }
  if (e.key === 'Home' || e.key === 'End') { used(); return rblTreeGo(items[e.key === 'Home' ? 0 : items.length - 1]); }
  if (e.key === 'ArrowRight') {
    used();
    if (open === 'false') { rblFold(id); return rblTreeGo(rblTreeItems()[i]); }
    if (open === 'true' && items[i + 1] && level(items[i + 1]) > level(item)) rblTreeGo(items[i + 1]);
    return;
  }
  if (e.key === 'ArrowLeft') {
    used();
    if (open === 'true') { rblFold(id); return rblTreeGo(rblTreeItems()[i]); }
    for (let k = i - 1; k >= 0; k--) if (level(items[k]) < level(item)) return rblTreeGo(items[k]);
    return;
  }
  if (e.key.length !== 1 || !/[\p{L}\p{N}]/u.test(e.key)) return;
  used();
  const letter = e.key.toLocaleLowerCase(), name = x => x.querySelector('.rbl-nm').textContent.trim().toLocaleLowerCase();
  rblTreeGo(items.slice(i + 1).concat(items.slice(0, i + 1)).find(x => name(x).startsWith(letter)));
}

/* ---------- an intelligent playlist's rules, as sentences ---------- */
const rblNum = x => { const n = Number(x); return String(x) !== '' && isFinite(n) ? n : null; };
/** one value of a rule (by the property): text, not yet escaped */
function rblOne(r, pk, x) {
  const n = rblNum(x);
  if (pk === 'mytag') return r.tag != null ? r.tag : t('rblib.rules.tagGone');
  if (pk === 'grouping') return x === '' || x === '0' ? t('rblib.rules.noColor') : (r.color || x);
  if (pk === 'bpm' && n !== null) return I18N.num(parseFloat((n / 100).toFixed(2)));
  if (pk === 'rating' && n !== null) return tn('rblib.rules.stars', n > 5 ? Math.round(n / 51) : n);
  if ((pk === 'duration' || pk === 'time') && n !== null) return fmtSecs(n);
  return x;
}
function rblValue(r) {
  const pk = String(r.prop || '').toLowerCase();
  if (r.op === 6 || r.op === 7) {
    const n = rblNum(r.left);
    if (n !== null && r.unit === 'day') return tn('rblib.rules.lastDays', n);
    if (n !== null && r.unit === 'month') return tn('rblib.rules.lastMonths', n);
    return [r.left, r.unit].filter(Boolean).join(' ');
  }
  return r.op === 5 ? rblOne(r, pk, r.left) + ' ' + t('rblib.rules.and') + ' ' + rblOne(r, pk, r.right) : rblOne(r, pk, r.left);
}
function rblRule(r) {
  const pk = String(r.prop || '').toLowerCase();
  const prop = I18N.has('rblib.prop.' + pk) ? t('rblib.prop.' + pk) : String(r.prop || '');   // an unknown property shows as rekordbox names it
  const op = I18N.has('rblib.op.' + r.op) ? t('rblib.op.' + r.op) : t('rblib.rules.unknownOp', { n: r.op });
  return `<li><span class="rbl-prop">${esc(prop)}</span> <span class="rbl-op">${esc(op)}</span> <span class="rbl-val">${esc(rblValue(r))}</span></li>`;
}
function rblSmart(n) {
  const s = n.smart;
  if (!s) return emptyHtml({ ico: 'alert', title: esc(t('rblib.rules.unreadable')) });
  return `<p class="rbl-lead">${esc(t(s.match === 'any' ? 'rblib.rules.any' : 'rblib.rules.all'))}</p>
    ${s.rules.length ? `<ul class="rbl-rules">${s.rules.map(rblRule).join('')}</ul>` : `<p class="faint">${esc(t('rblib.rules.none'))}</p>`}
    <p class="faint rbl-foot">${esc(t('rblib.rules.note'))}</p>`;
}

/* ---------- the chosen node (One list) ---------- */
const rblArt = r => artTile(r.file ? r.file.path : '', !!(r.file && r.file.pic));
/** the title, after it the mark of a file that is gone, and in the panes the artist under them: every row as high as the next */
function rblTitleCell(r, artist) {
  const name = r.title || '';
  return `<td class="rbl-tc"><span class="rbl-tl"><span class="rbl-ti" title="${esc(name)}">${esc(name)}</span>${!r.file && !r.exists ? tag(t('rblib.file.gone'), 'warn', 'alert') : ''}</span>${artist ? `<span class="rbl-ar" title="${esc(r.artist)}">${esc(r.artist)}</span>` : ''}</td>`;
}
/** a count of tracks; past the limit of a list, how many of them are drawn */
const rblCountText = k => k > RBL_CAP ? th('common.count.firstTracks', { cap: I18N.num(RBL_CAP), n: I18N.num(k) }) : esc(tn('rblib.list.tracks', k));
function rblRow(r) {
  const file = r.file ? `<td class="rbl-file" title="${esc(r.file.disp)}">${esc(r.file.disp)}</td>`
    : `<td class="rbl-file faint">${r.exists ? esc(t('rblib.file.none')) : ''}</td>`;   // gone is said by the tag after the title
  const key = r.key_show || r.key || '';
  return `<tr><td class="rbl-no">${esc(I18N.num(r.no))}</td><td class="rbl-art">${rblArt(r)}</td>${rblTitleCell(r)}<td title="${esc(r.artist)}">${esc(r.artist)}</td>
    <td class="rbl-num">${r.bpm > 0 ? esc(I18N.num(r.bpm)) : ''}</td><td class="rbl-key">${esc(key)}</td>${file}</tr>`;
}
function rblTracks(n) {
  const L = RBL_LIST && RBL_LIST.id === n.id ? RBL_LIST : null;
  if (!L || L.busy) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.list.reading'))}</p></div>`;
  if (L.error) return emptyHtml({ ico: 'alert', title: esc(rblTitle(errText(L.error))), acts: `<button class="btn btn-sm" onclick="rblPick(${rblArg(n.id)})">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
  if (!L.rows.length) return emptyHtml({ title: esc(t('rblib.list.empty')) });
  const ordered = rblInOrder('one', L.rows), all = n.id === RBL_ALL ? RBL_SHOW.apply(ordered) : ordered;
  if (!all.length) return emptyHtml({ title: esc(rblNoneLeft('')) });
  const head = c => c === 'no' ? rblNoHead('one') : c === 'art' ? '<th scope="col" class="rbl-art"></th>'
    : c === 'file' ? `<th scope="col">${esc(t('rblib.col.file'))}</th>` : RBL_SORT.one.head(c, { tag: 'th' });
  return `<div class="rbl-tbl"><table><colgroup><col class="c-no"><col class="c-art"><col class="c-title"><col class="c-artist"><col class="c-bpm"><col class="c-key"><col></colgroup>
    <thead><tr>${['no', 'art', 'title', 'artist', 'bpm', 'key', 'file'].map(head).join('')}</tr></thead>
    <tbody>${all.slice(0, RBL_CAP).map(rblRow).join('')}</tbody></table></div>`;
}
function rblFolder(n) {
  const list = RBL.nodes.filter(x => x.parent === n.id).sort((a, b) => a.seq - b.seq);
  if (!list.length) return emptyHtml({ title: esc(t('rblib.folder.empty')) });
  const inner = x => x.kind === 'folder' ? tn('rblib.folder.items', RBL.nodes.filter(y => y.parent === x.id).length)
    : x.n == null ? '' : tn('rblib.list.tracks', x.n);
  return `<p class="rbl-lead">${esc(t('rblib.folder.inside'))}</p><ul class="rbl-kids">${list.map(x => `<li><button class="rbl-node" title="${esc(t('rblib.folder.open', { name: x.name }))}" onclick="rblPick(${rblArg(x.id)})">${icon(rblIcon(x))}<span class="rbl-nm">${esc(x.name)}</span><span class="rbl-n">${esc(inner(x))}</span></button></li>`).join('')}</ul>`;
}
/** why the Show menu or the search left no track: with one filter on, its own sentence */
function rblNoneLeft(q) {
  const ids = q ? [] : RBL_SHOW.ids();
  if (ids.length !== 1) return t('rblib.list.noMatch');
  if (ids[0] === 'notin') return t('rblib.list.allIn', { name: rblTargetNode().name });
  return t(ids[0] === 'nocue' ? 'rblib.list.allCued' : 'krb.emptyNone');
}
function rblDetail() {
  const all = RBL_SEL === RBL_ALL;
  const n = all ? { id: RBL_ALL, kind: 'collection', name: t('rblib.src.collection'), n: RBL.collection ? RBL.collection.n : null } : rblNode(RBL_SEL);
  if (!n) return `<div class="rbl-pane"><p class="faint">${esc(t('rblib.pick'))}</p></div>`;
  const marks = (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '') + (all ? RBL_SHOW.button() : '');
  const rows = all && RBL_LIST && RBL_LIST.rows;
  const count = all ? (!rows ? '' : RBL_SHOW.on() || rows.length > RBL_CAP ? listCount({ shown: RBL_SHOW.apply(rows).length, total: rows.length, filter: RBL_SHOW, cap: RBL_CAP })
      : `<span class="faint">${rblCountText(rows.length)}</span>`)
    : n.kind === 'playlist' || n.kind === 'other' ? (n.n == null ? '' : `<span class="faint">${rblCountText(n.n)}</span>`) : '';
  const body = n.kind === 'folder' ? rblFolder(n) : n.kind === 'smart' ? rblSmart(n) : rblTracks(n);
  return `<div class="rbl-pane"><div class="rbl-head"><h3 title="${esc(n.name)}">${esc(n.name)}</h3>${marks}${count}</div>${body}</div>`;
}

/* ---------- side by side: the two panes ---------- */
/** a row's key in its pane: the playlist row's own id in the target (the same track may be there twice), the collection's content id in the source */
const rblKey = (pane, r) => pane === 'tgt' ? r.sid : (r.sid || r.content_id);
/** a pane's list as the server sent it, if it is the one the pane asks for */
function rblListOf(pane) {
  const L = pane === 'src' ? RBL_SLIST : RBL_LIST;
  return L && L.rows && L.id === (pane === 'src' ? RBL_SRC : RBL_SEL) ? L : null;
}
/** the search: title, artist and file name; a number of 2 or 3 digits (with decimals if wanted) also the BPM, whole ones rounded;
 *  2 characters or more that read as a key in any notation also that key */
function rblMatcher(q) {
  const bpm = /^(\d{2,3})(?:[.,](\d{1,2}))?$/.exec(q), key = q.length > 1 ? kParse(q) : null;
  const sameBpm = r => !!bpm && r.bpm > 0 && (bpm[2] ? Number(r.bpm).toFixed(bpm[2].length) === `${bpm[1]}.${bpm[2]}` : Math.round(r.bpm) === Number(bpm[1]));
  const sameKey = r => { const k = key && kParse(r.key || r.key_show); return !!k && k.pc === key.pc && k.minor === key.minor; };
  return r => [r.title, r.artist, r.file ? r.file.disp : String(r.path || '').split(/[\\/]/).pop()].some(x => String(x || '').toLowerCase().includes(q))
    || sameBpm(r) || sameKey(r);
}
/** a pane's rows before the search, in the chosen order: the source as the Show menu narrows it; the target has them all */
const rblBase = (pane, L) => pane === 'src' ? RBL_SHOW.apply(rblInOrder(pane, L.rows)) : rblInOrder(pane, L.rows);
/** the rows of a pane the search keeps (all) and the ones drawn of them (rows, RBL_CAP of them): filtered, then sorted, then cut */
function rblShown(pane) {
  const L = rblListOf(pane);
  if (!L) return { all: [], rows: [] };
  const base = rblBase(pane, L);
  const q = RBL_Q[pane], all = q ? base.filter(rblMatcher(q)) : base;
  return { all, rows: all.length > RBL_CAP ? all.slice(0, RBL_CAP) : all };
}
/** the place among the target's whole list of a gap among the rows drawn (a search or the cap hides some) */
function rblRealIndex(at) {
  const L = rblListOf('tgt');
  if (!L) return 0;
  const { rows } = rblShown('tgt');
  if (!rows.length) return L.rows.length;
  if (at >= rows.length) return L.rows.indexOf(rows[rows.length - 1]) + 1;
  return L.rows.indexOf(rows[Math.max(0, at)]);
}
const rblShownKeys = pane => rblShown(pane).rows.map(r => rblKey(pane, r));
/** the keys a drag or a button means: the selection when `key` is in it (or there is no key), else just `key`. Only rows on
 *  screen, in their order there: a picked row the search hides stays picked and waits */
function rblPicked(pane, key) {
  const S = RBL_PICK[pane], keys = rblShownKeys(pane);
  if (key && !S.has(key)) return keys.includes(key) ? [key] : [];
  return keys.filter(k => S.has(k));
}
/** the content ids of the rows with these keys of a pane, in the order of the keys, each once */
function rblContentIds(pane, keys) {
  const L = rblListOf(pane), by = new Map(L ? L.rows.map(r => [rblKey(pane, r), r.content_id]) : []);
  return [...new Set(keys.map(k => by.get(k)).filter(id => id !== undefined))];
}
const rblMod = e => kbPrim() === 'Meta' ? !!e.metaKey : !!e.ctrlKey;
function rblRowClick(e, pane) {
  const key = e.currentTarget.dataset.key, S = RBL_PICK[pane];
  const order = rblShown(pane).rows.map(r => rblKey(pane, r));
  if (e.shiftKey && RBL_ANCHOR[pane]) { S.clear(); rblRange(order, RBL_ANCHOR[pane], key).forEach(k => S.add(k)); }
  else if (rblMod(e)) { if (!S.delete(key)) S.add(key); RBL_ANCHOR[pane] = key; }
  else { S.clear(); S.add(key); RBL_ANCHOR[pane] = key; }
  RBL_ACT = pane; RBL_CUR[pane] = key;
  rblPaint();
  rblRefocus(pane);
}
/** Enter on a focused row picks only it (with Mod: toggles it, like Mod+click); Space plays it (rblNavKey) */
function rblRowKey(e, pane) {
  // Delete / Backspace on a row of the playlist (a fixed key, not in the table): the selection leaves it, as with the button
  if ((e.key === 'Delete' || e.key === 'Backspace') && pane === 'tgt') { if (rblPicked('tgt').length && rblCan()) { e.preventDefault(); rblRemoveSel(); } return; }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const key = e.currentTarget.dataset.key, S = RBL_PICK[pane];
  if (rblMod(e)) { if (!S.delete(key)) S.add(key); } else { S.clear(); S.add(key); }
  RBL_ANCHOR[pane] = key; RBL_ACT = pane; RBL_CUR[pane] = key;
  rblPaint();   // the row that had the focus has it again
}
function rblSearch(pane, v) {
  RBL_Q[pane] = String(v || '').trim().toLowerCase();
  rblPaint();
}

/** the one row of a pane Tab stops on: where the keys are (rblCursor), else the first drawn */
function rblStop(pane) {
  const c = rblCursor(pane), rows = rblShown(pane).rows;
  return c ? c.key : rows.length ? rblKey(pane, rows[0]) : null;
}
/** the stop set again on the rows that are there */
function rblStopPaint(pane, b) {
  const stop = rblStop(pane);
  b.querySelectorAll('tr[data-key]').forEach(tr => { tr.tabIndex = tr.dataset.key === stop ? 0 : -1; });
}
function rblPRow(pane, r, have, stop = rblStop(pane)) {
  const key = rblKey(pane, r), on = RBL_PICK[pane].has(key), drag = rblCan() && (pane === 'src' || !!rblTargetId());
  const tg = rblTargetNode(), already = pane === 'src' && tg && have && have.has(r.content_id);
  const k = r.key_show || r.key || '';
  const file = r.file ? r.file.disp : r.exists ? t('rblib.file.none') : t('rblib.file.gone');
  const st = rblPlaySt(r.file && r.file.path), cls = (on ? ['rbl-sel'] : []).concat(st ? ['rbl-play'] : []).join(' ');
  return `<tr data-pane="${pane}" data-key="${esc(key)}"${r.file ? ` data-path="${esc(r.file.path)}" data-no="${esc(I18N.num(r.no))}"${st ? ` data-rbl-st="${st}"` : ''}` : ''}${cls ? ` class="${cls}"` : ''} aria-selected="${on}" tabindex="${key === stop ? 0 : -1}" title="${esc(file)}"${drag ? ' draggable="true" ondragstart="rblDragStart(event)" ondragend="rblDragEnd()"' : ''} onclick="rblRowClick(event, '${pane}')" onkeydown="rblRowKey(event, '${pane}')">
    <td class="rbl-no">${st ? rblPlayIcon(st) : esc(I18N.num(r.no))}</td>${pane === 'src' ? `<td class="rbl-have">${already ? `<span class="rbl-have-ic" role="img" title="${esc(t('rblib.already', { name: tg.name }))}" aria-label="${esc(t('rblib.already', { name: tg.name }))}">${icon('checkCircle')}</span>` : ''}</td>` : ''}<td class="rbl-art">${rblArt(r)}</td>${rblTitleCell(r, true)}<td class="rbl-num">${r.bpm > 0 ? esc(I18N.num(r.bpm)) : ''}</td><td class="rbl-key">${esc(k)}</td></tr>`;
}
/** what is inside a pane under its head: the rows, or why there are none */
function rblPaneBody(pane) {
  const tgt = pane === 'tgt', n = tgt ? rblNode(RBL_SEL) : null;
  if (tgt) {
    if (!n) return `<p class="faint rbl-padd">${esc(t('rblib.tgt.pick'))}</p>`;
    if (n.kind === 'folder') return `<div class="rbl-padd">${rblFolder(n)}</div>`;
    if (n.kind === 'smart') return `<div class="rbl-padd">${rblSmart(n)}</div>`;
  }
  const raw = tgt ? RBL_LIST : RBL_SLIST, want = tgt ? RBL_SEL : RBL_SRC;
  if (!raw || raw.id !== want || raw.busy) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.list.reading'))}</p></div>`;
  if (raw.error) return emptyHtml({ ico: 'alert', title: esc(rblTitle(errText(raw.error))), acts: `<button class="btn btn-sm" onclick="${tgt ? `rblReadList(${rblArg(want)})` : 'rblReadSrc()'}">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
  if (!raw.rows.length) return emptyHtml({ title: esc(t('rblib.list.empty')) });
  const { all, rows } = rblShown(pane);
  if (!all.length) return emptyHtml({ title: esc(tgt ? t('rblib.list.noMatch') : rblNoneLeft(RBL_Q.src)) });
  const L = rblListOf('tgt'), have = !tgt && L ? new Set(L.rows.map(r => r.content_id)) : null;
  const cols = tgt ? ['no', 'art', 'title', 'bpm', 'key'] : ['no', 'have', 'art', 'title', 'bpm', 'key'];
  const head = c => c === 'no' ? rblNoHead(pane) : c === 'art' ? '<th scope="col" class="rbl-art"></th>'
    : c === 'have' ? `<th scope="col" class="rbl-have" aria-label="${esc(t('rblib.already', { name: rblTargetNode() ? rblTargetNode().name : '' }))}"></th>`
      : RBL_SORT[pane].head(c, { tag: 'th' });
  const stop = rblStop(pane);
  return `<div class="rbl-tbl"><table><colgroup>${cols.map(c => `<col class="c-${c}">`).join('')}</colgroup>
    <thead><tr>${cols.map(head).join('')}</tr></thead>
    <tbody>${rows.map(r => rblPRow(pane, r, have, stop)).join('')}</tbody></table></div>`;
}
/** the count of a pane: its tracks (after the search) and how many are selected; the source says of how many, with Clear while the Show menu narrows it */
function rblPaneCount(pane) {
  const L = rblListOf(pane);
  if (!L) return '';
  const n = rblPicked(pane).length, k = rblShown(pane).all.length;
  if (pane === 'src') return listCount({ shown: k, total: L.rows.length, filter: RBL_SHOW, pick: { size: n }, cap: RBL_CAP, always: true });
  return rblCountText(k) + (n ? ` · ${esc(t('rblib.sel.n', { n: I18N.num(n) }))}` : '');
}
/** the buttons of the target pane; none until a playlist is there for them to act on */
function rblTools() {
  const tg = rblTargetNode(), ok = !!rblTargetId(), off = !ok;
  if (!tg) return '';
  const tip = id => kbText(id) ? ' (' + kbText(id) + ')' : '';
  const src = rblPicked('src').length, own = rblPicked('tgt').length;   // the visible selection of each pane
  const sorted = rblByColumn();
  const move = (dir, ico, label, key) => sorted   // the list is not in the playlist's order: the button says why it is off
    ? `<button class="btn btn-sm btn-ghost rbl-nomove" type="button" onclick="rblNudgeSel(${dir})" disabled title="${esc(t('rblib.sort.noMove'))}">${icon(ico)}<span class="rbl-bt">${esc(label)}</span></button>`
    : btn(' btn-ghost', `rblNudgeSel(${dir})`, ico, label, off || !own, key);
  const btn = (cls, fn, ico, label, dis, key, extra) => `<button class="btn btn-sm${cls}" type="button" onclick="${fn}"${dis ? ' disabled' : ''} title="${esc(label + tip(key) + (extra ? '; ' + extra : ''))}">${icon(ico)}<span class="rbl-bt">${esc(label)}</span></button>`;
  return btn('', 'rblAddSel()', 'plus', t('rblib.act.add', { name: tg.name }), off || !src, 'rbl.add')
    + btn(' btn-ghost', 'rblRemoveSel()', 'x', t('rblib.act.remove'), off || !own, 'rbl.remove', t('rblib.act.removeKeys'))
    + move(-1, 'arrowUp', t('rblib.act.up'), 'rbl.up')
    + move(1, 'arrowDown', t('rblib.act.down'), 'rbl.down');
}
/** every playlist of the tree the source can show (no intelligent one), in the tree's order, for its picker */
function rblFlat(parent, out = []) {
  for (const n of RBL.nodes.filter(x => x.parent === parent).sort((a, b) => a.seq - b.seq)) { if (n.kind === 'folder') rblFlat(n.id, out); else if (n.kind !== 'smart') out.push(n); }
  return out;
}
const rblPath = n => { const out = []; for (let x = n, i = 0; x && i < 50; i++, x = x.parent === 'root' ? null : rblNode(x.parent)) out.unshift(x.name); return out.join(' / '); };
function rblPaneHtml(pane) {
  const tgt = pane === 'tgt', n = tgt ? rblNode(RBL_SEL) : null;
  let head;
  if (tgt) {
    const marks = n ? (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '') : '';
    head = `<div class="rbl-ph"><h3 class="rbl-pt" title="${esc(n ? n.name : '')}">${esc(n ? n.name : t('rblib.tgt.title'))}</h3>${marks}</div>`;
  } else {
    const opts = [`<option value="${RBL_ALL}"${RBL_SRC === RBL_ALL ? ' selected' : ''}>${esc(t('rblib.src.collection'))}</option>`]
      .concat(rblFlat('root').map(x => `<option value="${esc(x.id)}"${x.id === RBL_SRC ? ' selected' : ''}>${esc(rblPath(x))}</option>`));
    head = `<div class="rbl-ph"><label class="rbl-lab" for="rbl-src">${esc(t('rblib.src.from'))}</label><div class="select-wrap rbl-sel-w"><select id="rbl-src" onchange="rblSetSrc(this.value)">${opts.join('')}</select></div></div>`;
  }
  const searchable = !tgt || (n && (n.kind === 'playlist' || n.kind === 'other'));
  const find = `<input class="input" type="text" id="rbl-q-${pane}" value="${esc(RBL_Q[pane])}" placeholder="${esc(t('rblib.search2'))}" aria-label="${esc(t('rblib.search2'))}" title="${esc(t('rblib.search2'))}" oninput="rblSearch('${pane}', this.value)">`;
  const q = !searchable ? '' : tgt ? `<div class="rbl-pq">${find}<span class="faint rbl-pc" id="rbl-c-tgt">${rblPaneCount(pane)}</span></div>`
    : `<div class="rbl-pq">${find}${RBL_SHOW.button()}</div><div class="rbl-pn" id="rbl-c-src">${rblPaneCount(pane)}</div>`;
  const drop = tgt ? ' ondragenter="rblDragOver(event)" ondragover="rblDragOver(event)" ondrop="rblDragDrop(event)" ondragleave="rblDragLeave(event)"' : '';
  const wait = tgt && RBL_EDIT ? ' rbl-wait' : '';
  return `<section class="rbl-p rbl-p-${pane}" aria-label="${esc(t(tgt ? 'rblib.tgt.title' : 'rblib.src.from'))}" data-rbl-pane="${pane}" onpointerdown="RBL_ACT = '${pane}'" onfocusin="RBL_ACT = '${pane}'">${head}${q}
    ${tgt ? `<div class="rbl-tools" id="rbl-t-tgt">${rblTools()}</div>` : ''}
    <div class="rbl-rows${wait}" id="rbl-b-${pane}" data-pane="${pane}" tabindex="-1"${drop}>${rblPaneBody(pane)}</div></section>`;
}
/** the panes drawn again where they are (the search boxes stay as they are, with their focus; the rows keep their scroll) */
function rblPaint() {
  if (typeof document !== 'object' || !document || RBL_DRAG) return;
  // the focus stays in its pane (the keys of the rows go on): on its row, or with the row gone on the cursor's
  const was = rblPaneFocus(), row = rblRowFocus(), ae = document.activeElement;
  const header = ae && ae.id && ae.id.startsWith('sort-rblib-') ? ae.id : '';   // a column header that was pressed
  for (const pane of ['src', 'tgt']) {
    const b = document.getElementById('rbl-b-' + pane);
    if (!b) continue;
    const top = b.scrollTop;
    b.innerHTML = rblPaneBody(pane);
    b.classList.toggle('rbl-wait', pane === 'tgt' && RBL_EDIT);
    b.scrollTop = top;
    const c = document.getElementById('rbl-c-' + pane); if (c) c.innerHTML = rblPaneCount(pane);
  }
  const tb = document.getElementById('rbl-t-tgt'); if (tb) tb.innerHTML = rblTools();
  const again = header && document.getElementById(header);
  if (again) again.focus({ preventScroll: true }); else if (was) rblRefocus(was, row);
}
/** the selection drawn again on the rows that are there, and the counts and buttons (a key moved it: no row is redrawn, so the focus and the scroll stay) */
function rblSelPaint() {
  if (typeof document !== 'object' || !document) return;
  for (const pane of ['src', 'tgt']) {
    const b = document.getElementById('rbl-b-' + pane);
    if (!b) continue;
    const S = RBL_PICK[pane];
    b.querySelectorAll('tr[data-key]').forEach(tr => { const on = S.has(tr.dataset.key); tr.classList.toggle('rbl-sel', on); tr.setAttribute('aria-selected', String(on)); });
    rblStopPaint(pane, b);
    const c = document.getElementById('rbl-c-' + pane); if (c) c.innerHTML = rblPaneCount(pane);
  }
  const tb = document.getElementById('rbl-t-tgt'); if (tb) tb.innerHTML = rblTools();
}

/* ---------- the rows' keys: previous / next track, Home / End, Space plays ---------- */
/** a row of a pane by its key, with the pane's drawn rows */
function rblRowAt(pane, key) {
  const rows = rblShown(pane).rows, keys = rows.map(r => rblKey(pane, r)), i = keys.indexOf(key);
  return { rows, keys, i, row: i < 0 ? null : rows[i] };
}
/** the row the keys start from in a pane: the one last clicked or moved to, else the first selected; null when there is none */
function rblCursor(pane) {
  const { rows, keys } = rblRowAt(pane, null);
  const key = keys.includes(RBL_CUR[pane]) ? RBL_CUR[pane] : keys.find(k => RBL_PICK[pane].has(k));
  return key == null ? null : { key, row: rows[keys.indexOf(key)] };
}
/** the cursor to the previous (-1) / next (1) row, the first ('home') or the last ('end'); `extend` (Shift) takes the range from the anchor, else only that row is picked.
 *  Returns the row it landed on (null: the pane has none) */
function rblStep(pane, how, extend) {
  const { rows, keys } = rblRowAt(pane, null);
  if (!rows.length) return null;
  const cur = rblCursor(pane), at = cur ? keys.indexOf(cur.key) : -1;
  const to = how === 'home' ? 0 : how === 'end' ? keys.length - 1 : at < 0 ? (how > 0 ? 0 : keys.length - 1) : Math.max(0, Math.min(keys.length - 1, at + how));
  const key = keys[to], S = RBL_PICK[pane];
  if (extend) {
    const from = RBL_ANCHOR[pane] && keys.includes(RBL_ANCHOR[pane]) ? RBL_ANCHOR[pane] : cur ? cur.key : key;
    S.clear(); rblRange(keys, from, key).forEach(k => S.add(k)); RBL_ANCHOR[pane] = from;
  } else { S.clear(); S.add(key); RBL_ANCHOR[pane] = key; }
  RBL_CUR[pane] = key; RBL_ACT = pane;
  rblSelPaint(); rblRowView(pane, key);
  return rows[to];
}
/** the row's element focused and in view (only its pane scrolls) */
function rblRowView(pane, key) {
  if (typeof document !== 'object' || !document) return;
  const d = document.querySelector(`#rbl-b-${pane} tr[data-key="${CSS.escape(key)}"]`);
  if (!d) return;
  rblStopPaint(pane, d.closest('.rbl-rows'));
  d.focus({ preventScroll: true }); d.scrollIntoView({ block: 'nearest' });
}
/** the file of a row is loaded in the bar: 'play', 'pause' or '' */
const rblPlaySt = p => !p || typeof PLAYER !== 'object' || PLAYER.path !== p ? '' : PLAYER.audio && !PLAYER.audio.paused ? 'play' : 'pause';
const rblPlaying = () => typeof PLAYER === 'object' && !!PLAYER.path && !!PLAYER.audio && !PLAYER.audio.paused;
const rblPlayIcon = st => (typeof plIcon === 'function' ? plIcon : icon)(st === 'play' ? 'play' : 'pause', 'rbl-pi');
/** the player's state changed (plSync): the rows of the file in the bar are marked, the others are not */
function rblPlayMark() {
  if (typeof document !== 'object' || !document || !rblPaged()) return;
  document.querySelectorAll('.rbl-rows tr[data-path]').forEach(tr => {
    const st = rblPlaySt(tr.dataset.path);
    if (st === (tr.dataset.rblSt || '')) return;
    if (st) tr.dataset.rblSt = st; else delete tr.dataset.rblSt;
    tr.classList.toggle('rbl-play', !!st);
    const no = tr.querySelector('.rbl-no'); if (no) no.innerHTML = st ? rblPlayIcon(st) : esc(tr.dataset.no || '');
  });
}
/** the pane's tracks that have a file, as the player's queue (the bar's previous / next go through them) */
function rblSetQueue(pane) {
  if (typeof plSetQueue !== 'function') return;
  const by = new Map();
  for (const r of rblShown(pane).rows) if (r.file && r.file.path && !by.has(r.file.path)) by.set(r.file.path, r);
  plSetQueue(RBL_QUEUE[pane] = { paths: [...by.keys()], info: p => { const r = by.get(p); return r ? { label: r.title || r.file.disp, sub: r.artist || '' } : null; },
    open: p => {
      const r = by.get(p); if (!r) return;
      const k = rblKey(pane, r);
      RBL_PICK[pane].clear(); RBL_PICK[pane].add(k); RBL_ANCHOR[pane] = RBL_CUR[pane] = k; RBL_ACT = pane;
      rblSelPaint(); rblRowView(pane, k);
      playFile(p, r.title || r.file.disp, r.artist || '');
    } });
}
/** Space: the row's file plays, or pauses when it is the one in the bar; a track with no file says so */
function rblPlayRow(pane, row) {
  if (!row || !row.file || !row.file.path) { toast(t('rblib.file.none')); return false; }
  if (typeof playFile !== 'function') return false;
  rblSetQueue(pane);
  playFile(row.file.path, row.title || row.file.disp, row.artist || '');
  return true;
}
/** an arrow landed on a row while a file plays: the file of that row plays instead (not while paused; a track with no file leaves the playing one; a held key waits for the last row) */
function rblAudition(pane, row, held) {
  clearTimeout(RBL_AUD);
  if (!rblPlaying() || !row || !row.file || !row.file.path || row.file.path === PLAYER.path) return;
  const go = () => { if (rblPlaying() && row.file.path !== PLAYER.path) { rblSetQueue(pane); playFile(row.file.path, row.title || row.file.disp, row.artist || ''); } };
  if (held) RBL_AUD = setTimeout(go, 150); else go();
}
/** the pane the keyboard focus is in (a row, the rows' box, or a button of the pane), else '' */
function rblPaneFocus() {
  if (typeof document !== 'object' || !document) return '';
  const ae = document.activeElement, s = ae && ae.closest ? ae.closest('[data-rbl-pane]') : null;
  return s ? s.dataset.rblPane : '';
}
/** the key of the row that has the focus, else null */
function rblRowFocus() {
  const ae = typeof document === 'object' && document ? document.activeElement : null;
  return ae && ae.tagName === 'TR' && ae.dataset && ae.dataset.key != null ? ae.dataset.key : null;
}
/** focus back in a pane after a redraw. `row`: the key of the row that had it; it goes back to that row, or with the row gone to the
 *  cursor's (a redraw may have put it on the first row, which has the same handler). Without `row` only when the focus is nowhere (a
 *  redraw or an edit took it from the button that had it): the cursor's row, else the rows' box, which has the keys too */
function rblRefocus(pane, row = null) {
  if (typeof document !== 'object' || !document || !RBL_SPLIT || !rblPaged()) return;
  const ae = document.activeElement;
  if (row === null && ae && ae !== document.body && ae !== document.documentElement && ae.isConnected !== false) return;
  const at = key => key == null ? null : document.querySelector(`#rbl-b-${pane} tr[data-key="${CSS.escape(key)}"]`);
  const c = rblCursor(pane), el = at(row) || at(c && c.key) || document.getElementById('rbl-b-' + pane);
  if (el) el.focus({ preventScroll: true });
}
/** `change` brings new lists (an edit's answer, a read). Each pane's cursor stays on its row; its row gone (removed, hidden by a
 *  filter, undone), it goes to the first row after that place which is still there, else to the last one. Nothing gets picked by this */
function rblHold(change) {
  const was = ['src', 'tgt'].map(pane => ({ pane, keys: rblShownKeys(pane), cur: rblCursor(pane) }));
  change();
  for (const { pane, keys, cur } of was) {
    if (!cur || !rblListOf(pane)) continue;
    const now = rblShownKeys(pane), there = new Set(now);
    RBL_CUR[pane] = there.has(cur.key) ? cur.key : keys.slice(keys.indexOf(cur.key) + 1).find(k => there.has(k)) ?? now[now.length - 1] ?? null;
  }
}
/** a dialog, a menu or the tour is over the page */
const rblCovered = () => (typeof TOUR !== 'undefined' && !!TOUR) || (typeof document === 'object' && !!document && !!document.querySelector('.overlay, .menu'));
/** where the keys of the rows do not act: a field has the keyboard (a button of a pane only for the arrows, which a button does not use), a dialog, a menu or the tour is open */
function rblKeysOff(e, arrows) {
  const el = e.target, tag = el && el.tagName, attr = a => (el && el.getAttribute ? el.getAttribute(a) : null);
  const btn = tag === 'BUTTON' || attr('role') === 'button';
  const own = arrows && btn && !attr('aria-haspopup') && !!(el.closest && el.closest('.rbl-p'));
  if (!own && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(tag || '') || btn || (el && el.isContentEditable))) return true;
  return rblCovered();
}
/** ArrowUp / ArrowDown / Home / End move through the tracks of the pane last used, Space plays or pauses the one it is on.
 *  Captured, before the player's own Space (which would toggle whatever was loaded, and a row is no button) */
function rblNavKey(e) {
  if (!rblPaged() || !RBL_SPLIT || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  const move = { ArrowDown: 1, ArrowUp: -1, Home: 'home', End: 'end' }[e.key];
  if (rblKeysOff(e, move !== undefined)) return;
  // the pane the focus is in (a row, the rows' box, a button of the pane), else the one last used
  const own = e.target && e.target.closest ? e.target.closest('[data-rbl-pane]') : null;
  if (move !== undefined) {
    const pane = own ? own.dataset.rblPane : RBL_ACT;
    if (!rblShown(pane).rows.length) return;
    e.preventDefault(); e.stopPropagation();
    rblAudition(pane, rblStep(pane, move, e.shiftKey), e.repeat);
    return;
  }
  const rowEl = e.target && e.target.closest ? e.target.closest('.rbl-rows') : null;
  if (!rowEl || !kbIs(e, 'player.toggle')) return;
  // on a row: that one; on the rows' box: where the keys were
  const tr = e.target.closest('tr[data-key]'), pane = tr ? tr.dataset.pane : own ? own.dataset.rblPane : RBL_ACT;
  const c = tr ? { key: tr.dataset.key, row: rblRowAt(pane, tr.dataset.key).row } : rblCursor(pane);
  if (!c || !c.row) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat) return;
  RBL_CUR[pane] = c.key; RBL_ACT = pane;
  rblPlayRow(pane, c.row);
}

/* ---------- changing things ---------- */
/* ---------- the header's Undo: one step, the last change made on this page (the tree's `last_undo`) ---------- */
/** the words of the button: what it would take back */
function rblUndoText(u) {
  const v = u.vars || {}, op = String(u.kind).replace('rb_pl_', '');
  const one = (op === 'add' || op === 'remove') && Number(v.n) === 1 && !!v.title;
  return t('rblib.undo.' + (one ? op + '1' : op), { title: v.title, name: v.name, n: I18N.num(v.n || 0) });
}
function rblUndoBtn() {
  const u = RBL && RBL.last_undo;
  if (!u) return '';
  const said = rblUndoText(u), why = rblHint() || (RBL.edit && RBL.edit.cloud ? t('rblib.note.cloud') : '');
  const key = typeof kbComboText === 'function' ? kbComboText('Mod+KeyZ') : '';
  const title = why ? said + '. ' + why : key ? `${said} (${key})` : said;
  return `<button class="btn rbl-undo" type="button" id="rbl-undo" onclick="rblUndo()"${rblCan() ? '' : ' disabled'} title="${esc(title)}">${icon('undo')}<span class="rbl-undo-t">${esc(said)}</span></button>`;
}
async function rblUndo() {
  const u = RBL && RBL.last_undo;
  if (!u || !rblCan()) return;
  RBL_EDIT = true; rblDraw(true);
  await undoRefs([{ key: u.key, at: u.at }]);   // says itself whether it worked
  await rblReadAfresh();   // the tree names what can be undone now, and the lists are read with it
  rblStatus();
  RBL_EDIT = false;
  rblDraw(true);
  rblRefocus(RBL_ACT);   // the button is gone: the keyboard goes back to the list last used
}

/** one edit to the server: its answer replaces the tree and the lists, a toast says what was done (the header offers the Undo); a refusal says why */
async function rblEdit(body, ctx = {}) {
  if (RBL_EDIT || !rblOn()) return false;
  const inTree = rblTreeAt();
  RBL_EDIT = true; rblDraw(true);
  const before = RBL ? RBL.nodes.map(n => n.id) : [];
  const had = new Set(RBL_LIST && RBL_LIST.rows ? RBL_LIST.rows.map(r => r.sid) : []);   // the playlist's rows before an add
  const orphans = () => RBL && RBL.collection ? RBL.collection.orphans : null, orphansWere = orphans();
  let ok = false, made = null;
  try {
    const r = await api('/api/rblib/edit', body);
    const { list, added, skipped, undo, unchanged, ...tree } = r;   // `undo` (the line's ref) is not used here: the tree has `last_undo`
    rblHold(() => {
      RBL = tree; RBL_ERR = null;
      if (list) { const L = rblSeen(list); if (RBL_LIST && RBL_LIST.id === L.id) RBL_LIST = L; if (RBL_SLIST && RBL_SLIST.id === L.id) RBL_SLIST = L; }
      if (RBL_SEL !== RBL_ALL && !rblNode(RBL_SEL)) { RBL_SEL = ''; RBL_LIST = null; }
      if (RBL_SRC !== RBL_ALL && !rblCanSource(RBL_SRC)) RBL_SRC = RBL_ALL;
      rblPrune('tgt'); rblPrune('src');
    });
    ok = true;
    const name = ctx.name != null ? ctx.name : body.name != null ? body.name : '';
    const words = [];
    if (!unchanged) {
      const key = { add: 'done.add', remove: 'done.remove', reorder: 'done.reorder', create: 'done.create', rename: 'done.rename', move: 'done.move', delete: 'done.delete' }[body.op];
      words.push(t('rblib.' + key, { name, n: I18N.num(body.op === 'add' ? added : ctx.n || 0) }));
    }
    if (skipped) words.push(t('rblib.done.skipped', { n: I18N.num(skipped) }));
    if (words.length) toast(words.join(' '));
    if (body.op === 'create') { made = RBL.nodes.find(n => !before.includes(n.id)); if (made) RBL_SHUT.delete(made.parent); }
    // the rows' `in_pl` (how many playlists a track is in) ages with an edit of a playlist: the collection is read again
    if (orphans() !== orphansWere || (RBL_SHOW.has('orphans') && /^(add|remove|delete)$/.test(body.op))) {
      if (RBL_SPLIT && RBL_SRC === RBL_ALL) rblReadSrc(true); else if (!RBL_SPLIT && RBL_SEL === RBL_ALL) rblReadList(RBL_ALL, true);
    }
  } catch (e) {
    if (e && e.code === 'rb_pl_changed') { RBL_EDIT = false; rblRead(); }
    if (e && e.code === 'rb_running') { RBL_RUN = true; rblStatus(); }
    toast(errText(e, 'rblib'), true);
  }
  RBL_EDIT = false;
  rblDraw(true);
  if (made) {
    // a new playlist is the one being changed from here on; then its name (and a new folder's) is open for editing. Its tracks
    // are read first: in One list that draws the whole page, which would end the editing
    const sc = rblScrollGet();
    if (!body.folder) await rblPick(made.id);
    RBL_REN = made.id; render(); rblScrollPut(sc); rblRenFocus();
  } else { rblTreeBack(inTree); rblRefocus(RBL_ACT); }
  if (ok && body.op === 'add') rblShowNew(body.id, had);
  if (ok && ctx.view) rblShowRow('tgt', ctx.view);
  return ok;
}
/** a row of a pane scrolled the least that shows it */
function rblShowRow(pane, key) {
  if (typeof document !== 'object' || !document) return;
  const d = document.querySelector(`#rbl-b-${pane} tr[data-key="${CSS.escape(key)}"]`);
  if (d && d.scrollIntoView) d.scrollIntoView({ block: 'nearest' });
}
/** after an add the playlist shows the rows that came in: scrolled the least that brings the last of them into view (not at all when it is), never to the top */
function rblShowNew(id, had) {
  if (typeof document !== 'object' || !document || !RBL_LIST || RBL_LIST.id !== id || !RBL_LIST.rows) return;
  const fresh = RBL_LIST.rows.filter(r => !had.has(r.sid));
  if (fresh.length) rblShowRow('tgt', rblKey('tgt', fresh[fresh.length - 1]));
}
function rblRenFocus() {
  const el = typeof document === 'object' && document && document.getElementById('rbl-ren');
  if (el) { el.focus(); el.select(); }
}

/** tracks dropped (or added by the button) into the chosen playlist: from the source they are added at `at` (the end without it), from the target moved there */
function rblDropTracks(keys, from, at) {
  const tid = rblTargetId(), L = rblListOf('tgt');
  if (!tid || !L || !keys.length) return;
  if (from === 'tgt') {
    if (rblByColumn()) return;
    const order = L.rows.map(r => r.sid), next = rblReorder(order, keys, at);
    if (next.join('\n') === order.join('\n')) return;
    return rblEdit({ op: 'reorder', id: tid, ver: L.ver, order: next }, { name: rblTargetNode().name });
  }
  const ids = rblContentIds('src', keys);
  if (!ids.length) return;
  const body = { op: 'add', id: tid, ver: L.ver, content_ids: ids };
  if (at != null) body.at = at;
  return rblEdit(body, { name: rblTargetNode().name });
}
/** tracks dropped on a playlist of the tree: added at its end */
async function rblDropOnPlaylist(keys, from, id) {
  const n = rblNode(id);
  if (!n || n.kind !== 'playlist' || n.special || !rblCan()) return;
  if (from === 'tgt' && id === RBL_SEL) return;   // they are in it
  const ids = rblContentIds(from, keys);
  if (!ids.length) return;
  let ver = RBL_LIST && RBL_LIST.id === id ? RBL_LIST.ver : RBL_SLIST && RBL_SLIST.id === id ? RBL_SLIST.ver : null;
  try { if (ver == null) ver = (await api('/api/rblib', { op: 'list', id })).ver; } catch (e) { return void toast(errText(e, 'rblib'), true); }
  return rblEdit({ op: 'add', id, ver, content_ids: ids }, { name: n.name });
}
/** a node dropped at `at` of the folder `parent` ('root' = the top level) */
function rblDropNode(id, parent, at) {
  const n = rblNode(id);
  if (!n || !RBL || !rblCan() || !rblCanMove(RBL.nodes, id, parent)) return;
  const body = { op: 'move', id, parent, ver: RBL.ver };
  if (at != null) body.at = at;
  return rblEdit(body, { name: n.name });
}
function rblAddSel() { return rblDropTracks(rblPicked('src'), 'src'); }
/** Add from the keyboard: the selection, else (nothing picked yet, as right after opening) the row the keys are on */
function rblAddKey() {
  if (!rblPicked('src').length) {
    const c = rblCursor('src');
    if (!c) return;
    RBL_PICK.src.add(c.key); RBL_ANCHOR.src = c.key;
  }
  return rblAddSel();
}
function rblRemoveSel() {
  const tid = rblTargetId(), L = rblListOf('tgt'), keys = rblPicked('tgt');
  if (!tid || !L || !keys.length) return;
  return rblEdit({ op: 'remove', id: tid, ver: L.ver, sids: keys }, { name: rblTargetNode().name, n: keys.length });
}
function rblNudgeSel(dir) {
  const tid = rblTargetId(), L = rblListOf('tgt'), keys = rblPicked('tgt');
  if (!tid || !L || !keys.length || rblByColumn()) return;
  const order = L.rows.map(r => r.sid), next = rblNudge(order, keys, dir);
  if (next.join('\n') === order.join('\n')) return;
  return rblEdit({ op: 'reorder', id: tid, ver: L.ver, order: next }, { name: rblTargetNode().name, view: keys[dir < 0 ? 0 : keys.length - 1] });
}
/** Remove from the keyboard: what the button does, and only when it could (rekordbox closed, writes on) */
function rblRemoveKey() { if (rblCan()) return rblRemoveSel(); }
/** the keys of the page (rbl.add, rbl.remove, rbl.up, rbl.down, the system's undo key): not while a field has the keyboard */
function rblKeydown(e) {
  if (!rblPaged() || e.defaultPrevented) return;
  const el = e.target, tag = el && el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return;
  if (kbUndo(e)) {   // what the header's button does; with nothing to undo, or covered, the key is left alone
    if (RBL && RBL.last_undo && rblCan() && !e.isComposing && !rblCovered()) { e.preventDefault(); if (!e.repeat) rblUndo(); }
    return;
  }
  const fn = kbIs(e, 'rbl.add') ? rblAddKey : kbIs(e, 'rbl.remove') ? rblRemoveKey : kbIs(e, 'rbl.up') ? () => rblNudgeSel(-1) : kbIs(e, 'rbl.down') ? () => rblNudgeSel(1) : null;
  if (!fn) return;
  e.preventDefault();
  fn();
}

/* ---------- the tree: new, rename, move, delete ---------- */
function rblCreate(folder) {
  if (!rblCan()) return;
  const sel = rblNode(RBL_SEL), parent = sel && sel.kind === 'folder' && !sel.special ? sel.id : 'root';
  const name = rblFreeName(RBL.nodes, parent, t(folder ? 'rblib.new.folder' : 'rblib.new.playlist'));
  return rblEdit({ op: 'create', parent, name, folder: !!folder, ver: RBL.ver }, { name });
}
function rblRenameStart(id) {
  const n = rblNode(id);
  if (!n || !rblCan() || n.special || (n.kind !== 'playlist' && n.kind !== 'folder')) return;
  RBL_REN = id; render(); rblRenFocus();
}
function rblRenKey(e) {
  const id = RBL_REN, back = () => rblTreeGo(rblTreeItems().find(x => rblNodeOf(x) === id));   // the field is gone: its node has the keyboard
  if (e.key === 'Enter') { e.preventDefault(); rblRenDone(e.currentTarget.value); back(); }
  else if (e.key === 'Escape') { e.preventDefault(); RBL_REN = null; render(); back(); }
}
/** Enter or leaving the field saves; an unchanged or empty name is no edit */
function rblRenDone(value) {
  const id = RBL_REN;
  if (!id) return;
  RBL_REN = null;
  const n = rblNode(id), name = String(value || '').trim();
  if (!n || !name || name === n.name) { render(); return; }
  render();
  return rblEdit({ op: 'rename', id, name, ver: RBL.ver }, { name });
}
function rblMoveTo(id, parent) {
  const n = rblNode(id);
  return n && rblEdit({ op: 'move', id, parent, ver: RBL.ver }, { name: n.name });
}
async function rblDelete(id) {
  const n = rblNode(id);
  if (!n || !rblCan() || n.special || (n.kind !== 'playlist' && n.kind !== 'folder')) return;
  const inside = n.kind === 'folder' ? rblCountInside(RBL.nodes, id) : 0;
  const ok = await uiConfirm({
    title: t(n.kind === 'folder' ? 'rblib.del.folderTitle' : 'rblib.del.plTitle', { name: n.name }),
    body: `${n.kind === 'folder' ? `<p>${esc(t('rblib.del.inside', { n: I18N.num(inside) }))}</p>` : ''}<p>${esc(t('rblib.del.text'))}</p>`,
    ok: t('rblib.act.delete'), danger: true, safe: true, icon: 'trash',
  });
  if (!ok) return;
  return rblEdit({ op: 'delete', id, ver: RBL.ver }, { name: n.name });
}
/** the menu of a node: Rename, Move to, Delete; an intelligent or special one says why it has none */
function rblNodeMenu(anchor, id) {
  const n = rblNode(id);
  if (!n) return;
  const ok = rblCan(), items = [];
  if (n.special || n.kind === 'other') items.push({ header: true, label: t('rblib.edit.special') });
  else if (n.kind === 'smart') items.push({ header: true, label: t('rblib.edit.smart') });
  else {
    const hint = rblHint();
    if (hint) items.push({ header: true, label: hint }, '-');
    items.push({ label: t('rblib.act.rename'), icon: 'pencil', disabled: !ok, onclick: () => rblRenameStart(id) },
      { label: t('rblib.act.moveTo'), icon: 'folderIn', disabled: !ok || !rblMoveTargets(RBL.nodes, id).length, onclick: () => rblMoveMenu(anchor, id) },
      '-', { label: t('rblib.act.delete'), icon: 'trash', danger: true, disabled: !ok, onclick: () => rblDelete(id) });
  }
  return showMenu(anchor, items);
}
/** "Move to": the top level and the folders the node can go into, as paths */
function rblMoveMenu(anchor, id) {
  const items = rblMoveTargets(RBL.nodes, id).map(x => ({ label: x.id === 'root' ? t('rblib.act.top') : x.path, icon: x.id === 'root' ? 'arrowUp' : 'folder', onclick: () => rblMoveTo(id, x.id) }));
  showMenu(anchor, [{ header: true, label: t('rblib.act.moveTo') }, ...items]);
}
/** a right click on a node opens its menu at its "More" button */
function rblMenuAt(e, id) {
  const b = e.currentTarget.querySelector('.rbl-more');
  if (!b) return;
  e.preventDefault();
  if (typeof MENU !== 'undefined' && MENU && MENU._anchor === b) return;
  rblNodeMenu(b, id);
}

/* ---------- the page ---------- */
/** rekordbox has something to show: a playlist, a folder or a track */
const rblHasLibrary = () => !!RBL && (RBL.nodes.length > 0 || !!(RBL.collection && RBL.collection.n));
function rblHtml() {
  // the connection switch is the one reason the user can change from here
  const off = RBL.edit && !RBL.edit.on && !RBL.edit.cloud;
  const turnOn = off ? `<button class="btn btn-sm btn-primary" type="button" onclick="rbTurnOn()">${esc(t('rekordbox.off.turnOn'))}</button>` : '';
  const notes = (RBL.cloud ? noteHtml(esc(t('rblib.note.cloud')), '', 'plain') : '')
    + (RBL.missing.length ? noteHtml(esc(t('rblib.note.partial', { list: rblParts(RBL.missing) })), '', 'amber', 'alert') : '')
    + (rblHint() ? noteHtml(esc(rblHint()), turnOn, 'plain') : '');
  // My Tag that could not be read is named in the note above: no section that would say there are none
  const tags = RBL.missing.some(m => m === 'djmdMyTag' || m.startsWith('djmdMyTag.')) ? '' : rblTags(RBL.tags);
  if (!rblHasLibrary()) return notes + rblTreeBar() + emptyHtml({ title: esc(t('rblib.state.none')), text: esc(t(rblOn() ? 'rblib.state.noneEdit' : 'rblib.state.noneText')) }) + (RBL.tags.length ? tags : '');
  const side = `<div class="rbl-side"><div class="rbl-treebox-w">${rblTreeBar()}<div class="rbl-treebox" role="tree" aria-label="${esc(t('rblib.tree.label'))}" onkeydown="rblTreeKey(event)" onfocusin="rblTreeIn(event)" ondragover="rblTreeScroll(event)" ondragleave="rblDragLeave(event)">${rblAllEntry()}${rblTree(RBL.nodes)}</div></div>${tags}</div>`;
  return `${notes}<div class="rbl${RBL_SPLIT ? ' rbl-split' : ''}">${side}${RBL_SPLIT ? `<div class="rbl-panes">${rblPaneHtml('src')}${rblPaneHtml('tgt')}</div>` : rblDetail()}</div>`;
}

PAGES.rblib = {
  title: () => t('app.nav.rblib'),
  sub: () => RBL ? factsHtml([
    RBL.source === 'copy' ? esc(t('rblib.sub.copy', { when: fmtDate(RBL.at) + ' ' + fmtTime(RBL.at) })) : esc(t('rblib.sub.live')),
    tnh('rblib.sub.playlists', RBL.nodes.filter(n => n.kind !== 'folder').length),
    rblOn() ? esc(t('rblib.sub.live2')) : '',
  ].filter(Boolean)) : '',
  actions: () => `${rblUndoBtn()}${rblHasLibrary() ? `<div class="seg" role="radiogroup" aria-label="${esc(t('rblib.split.label'))}">
      <button type="button" role="radio" aria-checked="${RBL_SPLIT}" class="${RBL_SPLIT ? 'on' : ''}" onclick="rblSetSplit(true)">${esc(t('rblib.split.on'))}</button>
      <button type="button" role="radio" aria-checked="${!RBL_SPLIT}" class="${RBL_SPLIT ? '' : 'on'}" onclick="rblSetSplit(false)">${esc(t('rblib.split.off'))}</button></div>` : ''}
    <button class="btn" onclick="rblReload()" ${RBL_BUSY ? 'disabled' : ''} title="${esc(t('rblib.readAgainTip'))}">${RBL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('refresh')}${esc(t('rblib.readAgain'))}</button>`,
  search: false,
  noData: true,
  body: () => {
    if (!RBL && !RBL_ERR) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.loading'))}</p></div>`;
    const again = `<button class="btn btn-sm" onclick="rblRead()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
    if (!RBL) return RBL_ERR.code === 'rb_db_missing'
      ? emptyHtml({ title: esc(t('rblib.state.missing')), text: esc(t('rblib.state.missingText')), acts: again })
      : emptyHtml({ ico: 'alert', title: esc(rblTitle(errText(RBL_ERR))), acts: again });
    return rblHtml();
  },
  onShow: () => {
    if (typeof document === 'object' && document) { document.addEventListener('keydown', rblKeydown); document.addEventListener('keydown', rblNavKey, true); document.body.classList.add('pg-rblib'); }
    rblRead(); rblStatus();
  },
  onHide: () => {
    if (typeof document === 'object' && document) { document.removeEventListener('keydown', rblKeydown); document.removeEventListener('keydown', rblNavKey, true); document.body.classList.remove('pg-rblib'); }
    clearTimeout(RBL_TIMER); clearTimeout(RBL_AUD);
  },
};
