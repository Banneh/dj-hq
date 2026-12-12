/* Page: rekordbox — the library as rekordbox keeps it, and the place to change its playlists. Left: the tree of
   folders and playlists (folders fold; a playlist shows its count, intelligent and special ones a small tag), above it
   the fixed entry "rekordbox collection", and under it My Tag with its categories, values and counts. Right: what was
   chosen. A playlist: its tracks in rekordbox's order, each with the DJ HQ collection file it is. An intelligent
   playlist: its rules as sentences (rekordbox works out which tracks match, DJ HQ only shows the rules). A folder: what
   is inside it. The collection: every track rekordbox has, with the chip "In no playlist".
   SIDE BY SIDE (the default, kept in localStorage `djhq.rblib.split`): two panes right of the tree, the source (the
   collection or any playlist, picked in the pane) and the target (the playlist chosen in the tree). Tracks are added,
   removed and reordered by drag and drop (pages/rbldrag.js), or with the buttons and keys (rbl.add, rbl.remove, rbl.up, rbl.down; Delete or Backspace on a row of the target does Remove)
   that do the same. ONE LIST shows the chosen node alone, as before. A pane has its own search, and a selection: click,
   Mod+click toggles, Shift+click takes the range.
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
const RBL_CAP = 1000;    // tracks drawn of one list, after the search
const RBL_ALL = '*all';  // the id of the collection (as the server names it)
const RBL_SPLIT_LS = 'djhq.rblib.split';
const rblSplitGet = () => { try { return localStorage.getItem(RBL_SPLIT_LS) !== '0'; } catch { return true; } };
let RBL_SPLIT = rblSplitGet();   // side by side (the default) or one list
let RBL_SRC = RBL_ALL;   // side by side: what the source pane shows (the collection, or a playlist's id)
let RBL_SLIST = null;    // the source pane's tracks, like RBL_LIST
let RBL_SSEQ = 0;        // the newest source read
let RBL_ORPH = false;    // the chip "In no playlist" on the collection (both layouts)
const RBL_Q = { src: '', tgt: '' };                     // each pane's search, lower case
const RBL_PICK = { src: new Set(), tgt: new Set() };    // each pane's selection (content ids in the source, song row ids in the target)
const RBL_ANCHOR = { src: null, tgt: null };            // where Shift+click's range starts
let RBL_RUN = false;     // rekordbox is open: editing waits (read on show, then every 10 s while it runs)
let RBL_TIMER = 0;
let RBL_EDIT = false;    // an edit is on its way: the target pane waits for the answer

const rblNode = id => RBL && RBL.nodes.find(n => n.id === id) || null;
/** the node ids as an onclick argument: any text is safe in it */
const rblArg = id => esc(JSON.stringify(String(id)));
const rblPaged = () => typeof PAGE !== 'undefined' && PAGE === 'rblib';
/** the page drawn again; side by side, a change of the lists only paints the panes (the search boxes keep their focus) */
function rblDraw(whole) {
  if (!rblPaged() || typeof render !== 'function') return;
  if (!whole && RBL_SPLIT && typeof document === 'object' && document && document.getElementById('rbl-b-tgt')) return rblPaint();
  render();
}

/* ---------- may it be changed here ---------- */
/** editing is on: the connection switch, no Cloud Library Sync, the write schema, and rekordbox closed */
const rblOn = () => !!(RBL && RBL.edit && RBL.edit.on && !RBL.edit.cloud && RBL.edit.schema && !RBL_RUN);
/** and no edit is on its way (one at a time: the page waits for the answer) */
const rblCan = () => rblOn() && !RBL_EDIT;
/** the one line that says why not ('' when it can, or when the page already says so: Cloud Library Sync has its note) */
function rblHint() {
  if (!RBL || !RBL.edit || rblOn() || RBL.edit.cloud) return '';
  if (!RBL.edit.on) return t('rblib.edit.off');
  if (!RBL.edit.schema) return errText({ code: 'rb_schema_changed' }, 'rblib');
  return t('rblib.edit.running');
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
    if (RBL_SRC !== RBL_ALL && !rblNode(RBL_SRC)) RBL_SRC = RBL_ALL;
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
/** the lists on show, read again */
function rblReadAll() {
  if (RBL_SEL === RBL_ALL || rblHasList(rblNode(RBL_SEL))) rblReadList(RBL_SEL, true);
  if (RBL_SPLIT) rblReadSrc(true);
}
const rblHasList = n => !!n && (n.kind === 'playlist' || n.kind === 'other');
/** what to ask the server for a list: the collection (with the chip) or a playlist */
const rblAsk = id => id === RBL_ALL ? (RBL_ORPH ? { op: 'collection', only: 'orphans' } : { op: 'collection' }) : { op: 'list', id };
const rblSeen = got => got.error ? { id: got.id, error: got.error } : { id: got.id, ver: got.ver || '', rows: got.rows };
async function rblReadList(id, quiet) {
  const seq = ++RBL_LSEQ;
  if (!quiet || !RBL_LIST || RBL_LIST.id !== id) { RBL_LIST = { id, busy: true }; rblDraw(); }
  let got;
  try { got = await api('/api/rblib', rblAsk(id)); got.id = id; } catch (e) { got = { id, error: e }; }
  if (seq !== RBL_LSEQ) return;   // another list was chosen meanwhile: only the newest answer is drawn
  RBL_LIST = rblSeen(got);
  rblPrune('tgt'); rblPrune('src');
  rblDraw();
}
/** the source pane's tracks (side by side) */
async function rblReadSrc(quiet) {
  const id = RBL_SRC, seq = ++RBL_SSEQ;
  if (!quiet || !RBL_SLIST || RBL_SLIST.id !== id) { RBL_SLIST = { id, busy: true }; rblDraw(); }
  let got;
  try { got = await api('/api/rblib', rblAsk(id)); got.id = id; } catch (e) { got = { id, error: e }; }
  if (seq !== RBL_SSEQ) return;
  RBL_SLIST = rblSeen(got);
  rblPrune('src');
  rblDraw();
}
/** the selection keeps only rows that are still there */
function rblPrune(pane) {
  const L = rblListOf(pane);
  if (!L || !L.rows) return;
  const keys = new Set(L.rows.map(r => rblKey(pane, r)));
  for (const k of [...RBL_PICK[pane]]) if (!keys.has(k)) RBL_PICK[pane].delete(k);
  if (RBL_ANCHOR[pane] && !keys.has(RBL_ANCHOR[pane])) RBL_ANCHOR[pane] = null;
}
function rblPick(id) {
  RBL_SEL = id;
  RBL_PICK.tgt.clear(); RBL_ANCHOR.tgt = null;
  if (id !== RBL_ALL && !rblHasList(rblNode(id))) { RBL_LSEQ++; RBL_LIST = null; render(); return; }
  RBL_LIST = { id, busy: true }; RBL_LSEQ++; render();
  rblReadList(id, true);
}
/** the entry "rekordbox collection": the source pane's collection side by side, the whole page's list in One list */
function rblPickAll() {
  if (RBL_SPLIT) { rblSetSrc(RBL_ALL); return; }
  RBL_PICK.src.clear(); RBL_ANCHOR.src = null;
  rblPick(RBL_ALL);
}
function rblFold(id) {
  if (!RBL_SHUT.delete(id)) RBL_SHUT.add(id);
  render();
}
function rblSetSplit(on) {
  if (RBL_SPLIT === !!on) return;
  RBL_SPLIT = !!on;
  try { localStorage.setItem(RBL_SPLIT_LS, on ? '1' : '0'); } catch { /* not kept */ }
  RBL_PICK.src.clear(); RBL_PICK.tgt.clear(); RBL_ANCHOR.src = RBL_ANCHOR.tgt = null;
  if (RBL_SPLIT) {
    if (RBL_SEL === RBL_ALL) { RBL_SEL = ''; RBL_LIST = null; RBL_LSEQ++; }
    render();
    if (RBL) rblReadSrc();
  } else { RBL_SSEQ++; render(); }
}
function rblSetSrc(id) {
  RBL_SRC = id || RBL_ALL;
  RBL_PICK.src.clear(); RBL_ANCHOR.src = null;
  RBL_SLIST = { id: RBL_SRC, busy: true }; RBL_SSEQ++; render();
  rblReadSrc(true);
}
/** the chip "In no playlist" on the collection */
function rblSetOrph(on) {
  RBL_ORPH = !!on;
  RBL_PICK.src.clear(); RBL_ANCHOR.src = null;
  render();
  if (RBL_SPLIT && RBL_SRC === RBL_ALL) rblReadSrc(); else if (RBL_SEL === RBL_ALL) rblReadList(RBL_ALL);
}

/* ---------- editing state ---------- */
/** whether rekordbox is open (it is read on show, then every 10 s while it is open or an edit was turned down for it) */
async function rblStatus() {
  clearTimeout(RBL_TIMER);
  try {
    const st = await api('/api/rekordbox', { op: 'status' }), was = RBL_RUN;
    RBL_RUN = !!(st && st.running === true);
    if (was !== RBL_RUN) rblDraw();
  } catch { /* the page stays as it is */ }
  if (RBL_RUN && rblPaged()) RBL_TIMER = setTimeout(rblStatus, 10000);
}

/* ---------- the tree ---------- */
const rblIcon = n => n.kind === 'folder' ? 'folder' : n.kind === 'smart' ? 'sparkles' : 'listMusic';
let RBL_REN = null;   // the id of the node being renamed inline

/** the fixed first entry: rekordbox's whole collection (the source pane's, side by side) */
function rblAllEntry() {
  const on = RBL_SPLIT ? RBL_SRC === RBL_ALL : RBL_SEL === RBL_ALL, n = RBL.collection && RBL.collection.n;
  return `<div class="rbl-row rbl-all"><span class="rbl-tog-pad"></span><button class="rbl-node" title="${esc(t('rblib.src.collection'))}"${on ? ' aria-current="true"' : ''} onclick="rblPickAll()">${icon('disc')}<span class="rbl-nm">${esc(t('rblib.src.collection'))}</span>${n == null ? '' : `<span class="rbl-n">${esc(I18N.num(n))}</span>`}</button></div>`;
}
/** New playlist / New folder, above the tree */
function rblTreeBar() {
  const off = rblCan() ? '' : ' disabled';
  return `<div class="rbl-bar"><button class="btn btn-sm" type="button" onclick="rblCreate(false)"${off}>${icon('plus')}${esc(t('rblib.act.newPl'))}</button>
    <button class="btn btn-sm" type="button" onclick="rblCreate(true)"${off}>${icon('folder')}${esc(t('rblib.act.newFolder'))}</button></div>`;
}
function rblTree(nodes) {
  const kids = new Map();
  for (const n of nodes) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); }
  for (const list of kids.values()) list.sort((a, b) => a.seq - b.seq);
  const mark = n => (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '')
    + (n.kind === 'other' ? tag(t('rblib.tree.other'), 'outline') : '');
  const sel = n => RBL_SEL === n.id ? ' aria-current="true"' : '';
  const level = parent => {
    const list = kids.get(parent) || [];
    return list.length ? `<ul class="rbl-ul">${list.map(item).join('')}</ul>` : '';
  };
  const more = n => `<button class="btn btn-sm btn-ghost btn-icon rbl-more" type="button" aria-label="${esc(t('rblib.act.more') + ': ' + n.name)}" title="${esc(t('rblib.act.more'))}" onclick="rblNodeMenu(this, ${rblArg(n.id)})">${icon('more')}</button>`;
  const rename = n => `<input class="input rbl-ren" id="rbl-ren" type="text" maxlength="255" value="${esc(n.name)}" aria-label="${esc(t('rblib.act.rename'))}" onkeydown="rblRenKey(event)" onblur="rblRenDone(this.value)">`;
  const item = n => {
    const drag = rblCan() && !n.special && (n.kind === 'playlist' || n.kind === 'folder');
    const row = `class="rbl-row" data-node="${esc(n.id)}" data-kind="${n.kind}"${drag ? ' draggable="true" ondragstart="rblDragStart(event)" ondragend="rblDragEnd()"' : ''} ondragenter="rblTreeOver(event)" ondragover="rblTreeOver(event)" ondrop="rblTreeDrop(event)" oncontextmenu="rblMenuAt(event, ${rblArg(n.id)})"`;
    const body = RBL_REN === n.id ? rename(n) : null;
    if (n.kind === 'folder') {
      const open = !RBL_SHUT.has(n.id), label = t(open ? 'rblib.tree.fold' : 'rblib.tree.unfold', { name: n.name });
      return `<li><div ${row}><button class="rbl-tog" aria-expanded="${open}" aria-label="${esc(label)}" title="${esc(label)}" onclick="rblFold(${rblArg(n.id)})">${icon(open ? 'chevronDown' : 'chevronRight')}</button>
        ${body || `<button class="rbl-node" title="${esc(n.name)}"${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon('folder')}<span class="rbl-nm">${esc(n.name)}</span></button>`}${more(n)}</div>${open ? level(n.id) : ''}</li>`;
    }
    const count = n.n == null ? '' : `<span class="rbl-n">${esc(I18N.num(n.n))}</span>`;
    return `<li><div ${row}><span class="rbl-tog-pad"></span>
      ${body || `<button class="rbl-node" title="${esc(n.name)}"${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon(rblIcon(n))}<span class="rbl-nm">${esc(n.name)}</span>${mark(n)}${count}</button>`}${more(n)}</div></li>`;
  };
  return level('root');
}
function rblTags(tags) {
  const body = tags.length ? tags.map(c => `<div class="rbl-cat"><h4 class="trunc" title="${esc(c.name)}">${esc(c.name)}</h4>
      <ul class="rbl-vals">${c.values.map(v => `<li><span class="rbl-nm" title="${esc(v.name)}">${esc(v.name)}</span><span class="rbl-n" title="${esc(tn('rblib.tags.values', v.n))}">${esc(I18N.num(v.n))}</span></li>`).join('')}</ul></div>`).join('')
    : `<p class="faint">${esc(t('rblib.tags.none'))}</p>`;
  return `<section class="rbl-tags" aria-label="${esc(t('rblib.tags.title'))}"><h3>${icon('tag')}${esc(t('rblib.tags.title'))}</h3>${body}</section>`;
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
  if (!s) return noteHtml(esc(t('rblib.rules.unreadable')), '', 'amber', 'alert');
  return `<p class="rbl-lead">${esc(t(s.match === 'any' ? 'rblib.rules.any' : 'rblib.rules.all'))}</p>
    ${s.rules.length ? `<ul class="rbl-rules">${s.rules.map(rblRule).join('')}</ul>` : `<p class="faint">${esc(t('rblib.rules.none'))}</p>`}
    <p class="faint rbl-foot">${esc(t('rblib.rules.note'))}</p>`;
}

/* ---------- the chosen node (One list) ---------- */
function rblRow(r) {
  const file = r.file ? `<td class="rbl-file" title="${esc(r.file.disp)}">${esc(r.file.disp)}</td>`
    : `<td class="rbl-file ${r.exists ? 'faint' : 'rbl-warn'}">${esc(t(r.exists ? 'rblib.file.none' : 'rblib.file.gone'))}</td>`;
  const key = r.key_show || r.key || '';
  return `<tr><td class="rbl-no">${esc(I18N.num(r.no))}</td><td title="${esc(r.title)}">${esc(r.title)}</td><td title="${esc(r.artist)}">${esc(r.artist)}</td>
    <td class="rbl-num">${r.bpm > 0 ? esc(I18N.num(r.bpm)) : ''}</td><td>${esc(key)}</td>${file}</tr>`;
}
function rblTracks(n) {
  const L = RBL_LIST && RBL_LIST.id === n.id ? RBL_LIST : null;
  if (!L || L.busy) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.list.reading'))}</p></div>`;
  if (L.error) return emptyHtml({ ico: 'alert', title: esc(errText(L.error)), acts: `<button class="btn btn-sm" onclick="rblPick(${rblArg(n.id)})">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
  if (!L.rows.length) return emptyHtml({ title: esc(t(n.id === RBL_ALL && RBL_ORPH ? 'krb.emptyNone' : 'rblib.list.empty')) });
  const cols = ['no', 'title', 'artist', 'bpm', 'key', 'file'];
  const more = L.rows.length > RBL_CAP ? `<p class="faint rbl-foot">${esc(t('rblib.list.more', { n: I18N.num(RBL_CAP) }))}</p>` : '';
  return `<div class="rbl-tbl"><table><colgroup><col class="c-no"><col class="c-title"><col class="c-artist"><col class="c-bpm"><col class="c-key"><col></colgroup>
    <thead><tr>${cols.map(c => `<th scope="col"${c === 'bpm' ? ' class="rbl-num"' : ''}>${esc(t('rblib.col.' + c))}</th>`).join('')}</tr></thead>
    <tbody>${L.rows.slice(0, RBL_CAP).map(rblRow).join('')}</tbody></table></div>${more}`;
}
function rblFolder(n) {
  const list = RBL.nodes.filter(x => x.parent === n.id).sort((a, b) => a.seq - b.seq);
  if (!list.length) return emptyHtml({ title: esc(t('rblib.folder.empty')) });
  const inner = x => x.kind === 'folder' ? tn('rblib.folder.items', RBL.nodes.filter(y => y.parent === x.id).length)
    : x.n == null ? '' : tn('rblib.list.tracks', x.n);
  return `<p class="rbl-lead">${esc(t('rblib.folder.inside'))}</p><ul class="rbl-kids">${list.map(x => `<li><button class="rbl-node" title="${esc(t('rblib.folder.open', { name: x.name }))}" onclick="rblPick(${rblArg(x.id)})">${icon(rblIcon(x))}<span class="rbl-nm">${esc(x.name)}</span><span class="rbl-n">${esc(inner(x))}</span></button></li>`).join('')}</ul>`;
}
/** the chip "In no playlist" (with the collection's count of them); '' where the library has no playlist tables to tell by */
function rblChip() {
  const o = RBL && RBL.collection ? RBL.collection.orphans : null;
  if (o == null) return '';
  return `<button class="chip${RBL_ORPH ? ' on' : ''}" type="button" aria-pressed="${RBL_ORPH}" title="${esc(t('rblib.src.orphansTip'))}" onclick="rblSetOrph(${!RBL_ORPH})">${esc(t('rblib.src.orphans'))}<span class="n">${esc(I18N.num(o))}</span></button>`;
}
function rblDetail() {
  const all = RBL_SEL === RBL_ALL;
  const n = all ? { id: RBL_ALL, kind: 'collection', name: t('rblib.src.collection'), n: RBL.collection ? RBL.collection.n : null } : rblNode(RBL_SEL);
  if (!n) return `<div class="rbl-pane"><p class="faint">${esc(t('rblib.pick'))}</p></div>`;
  const marks = (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '') + (all ? rblChip() : '');
  const count = all ? (RBL_LIST && RBL_LIST.rows ? `<span class="faint">${esc(tn('rblib.list.tracks', RBL_LIST.rows.length))}</span>` : '')
    : n.kind === 'playlist' || n.kind === 'other' ? (n.n == null ? '' : `<span class="faint">${esc(tn('rblib.list.tracks', n.n))}</span>`) : '';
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
const rblMatch = (r, q) => [r.title, r.artist, r.file ? r.file.disp : String(r.path || '').split(/[\\/]/).pop()].some(x => String(x || '').toLowerCase().includes(q));
/** the rows of a pane the search keeps (all) and the ones drawn of them (rows, RBL_CAP of them) */
function rblShown(pane) {
  const L = rblListOf(pane);
  if (!L) return { all: [], rows: [] };
  const q = RBL_Q[pane], all = q ? L.rows.filter(r => rblMatch(r, q)) : L.rows;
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
/** the keys a drag or a button means: the selection when `key` is in it (or there is no key), in the list's order; else just `key` */
function rblPicked(pane, key) {
  const S = RBL_PICK[pane], L = rblListOf(pane);
  if (key && !S.has(key)) return L && L.rows.some(r => rblKey(pane, r) === key) ? [key] : [];
  return L ? L.rows.map(r => rblKey(pane, r)).filter(k => S.has(k)) : [];
}
/** the content ids of the rows with these keys of a pane, in the list's order, each once */
function rblContentIds(pane, keys) {
  const L = rblListOf(pane), K = new Set(keys), seen = new Set(), out = [];
  if (L) for (const r of L.rows) if (K.has(rblKey(pane, r)) && !seen.has(r.content_id)) { seen.add(r.content_id); out.push(r.content_id); }
  return out;
}
const rblMod = e => kbPrim() === 'Meta' ? !!e.metaKey : !!e.ctrlKey;
function rblRowClick(e, pane) {
  const key = e.currentTarget.dataset.key, S = RBL_PICK[pane];
  const order = rblShown(pane).rows.map(r => rblKey(pane, r));
  if (e.shiftKey && RBL_ANCHOR[pane]) { S.clear(); rblRange(order, RBL_ANCHOR[pane], key).forEach(k => S.add(k)); }
  else if (rblMod(e)) { if (!S.delete(key)) S.add(key); RBL_ANCHOR[pane] = key; }
  else { S.clear(); S.add(key); RBL_ANCHOR[pane] = key; }
  rblPaint();
}
/** Space on a focused row picks it like Mod+click */
function rblRowKey(e, pane) {
  // Delete / Backspace on a row of the playlist (a fixed key, not in the table): the selection leaves it, as with the button
  if ((e.key === 'Delete' || e.key === 'Backspace') && pane === 'tgt') { if (RBL_PICK.tgt.size && rblCan()) { e.preventDefault(); rblRemoveSel(); } return; }
  if (e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  const key = e.currentTarget.dataset.key, S = RBL_PICK[pane];
  if (e.key === ' ') { if (!S.delete(key)) S.add(key); RBL_ANCHOR[pane] = key; } else { S.clear(); S.add(key); RBL_ANCHOR[pane] = key; }
  rblPaint();
  const d = document.querySelector(`#rbl-b-${pane} tr[data-key="${CSS.escape(key)}"]`); if (d) d.focus({ preventScroll: true });
}
function rblSearch(pane, v) {
  RBL_Q[pane] = String(v || '').trim().toLowerCase();
  rblPaint();
}

function rblPRow(pane, r, have) {
  const key = rblKey(pane, r), on = RBL_PICK[pane].has(key), drag = rblCan() && (pane === 'src' || !!rblTargetId());
  const tg = rblTargetNode(), already = pane === 'src' && tg && have && have.has(r.content_id);
  const name = r.title || '', k = r.key_show || r.key || '';
  const file = r.file ? r.file.disp : r.exists ? t('rblib.file.none') : t('rblib.file.gone');
  return `<tr data-pane="${pane}" data-key="${esc(key)}"${on ? ' class="rbl-sel"' : ''} aria-selected="${on}" tabindex="0" title="${esc(file)}"${drag ? ' draggable="true" ondragstart="rblDragStart(event)" ondragend="rblDragEnd()"' : ''} onclick="rblRowClick(event, '${pane}')" onkeydown="rblRowKey(event, '${pane}')">
    <td class="rbl-no">${esc(I18N.num(r.no))}</td>${pane === 'src' ? `<td class="rbl-have">${already ? `<span class="rbl-have-ic" role="img" title="${esc(t('rblib.already', { name: tg.name }))}" aria-label="${esc(t('rblib.already', { name: tg.name }))}">${icon('checkCircle')}</span>` : ''}</td>` : ''}<td title="${esc(name)}">${esc(name)}</td>
    <td title="${esc(r.artist)}">${esc(r.artist)}</td><td class="rbl-num">${r.bpm > 0 ? esc(I18N.num(r.bpm)) : ''}</td><td>${esc(k)}</td></tr>`;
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
  if (raw.error) return emptyHtml({ ico: 'alert', title: esc(errText(raw.error)), acts: `<button class="btn btn-sm" onclick="${tgt ? `rblReadList(${rblArg(want)})` : 'rblReadSrc()'}">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
  if (!raw.rows.length) return emptyHtml({ title: esc(t(!tgt && want === RBL_ALL && RBL_ORPH ? 'krb.emptyNone' : 'rblib.list.empty')) });
  const { all, rows } = rblShown(pane);
  if (!all.length) return emptyHtml({ title: esc(t('rblib.list.noMatch')) });
  const L = rblListOf('tgt'), have = !tgt && L ? new Set(L.rows.map(r => r.content_id)) : null;
  const more = all.length > RBL_CAP ? `<p class="faint rbl-foot rbl-padd">${esc(t('rblib.list.more', { n: I18N.num(RBL_CAP) }))}</p>` : '';
  const cols = tgt ? ['no', 'title', 'artist', 'bpm', 'key'] : ['no', 'have', 'title', 'artist', 'bpm', 'key'];
  return `<div class="rbl-tbl"><table><colgroup>${cols.map(c => `<col class="c-${c}">`).join('')}</colgroup>
    <thead><tr>${cols.map(c => c === 'have' ? `<th scope="col" class="rbl-have" aria-label="${esc(t('rblib.already', { name: rblTargetNode() ? rblTargetNode().name : '' }))}"></th>` : `<th scope="col"${c === 'bpm' ? ' class="rbl-num"' : ''}>${esc(t('rblib.col.' + c))}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => rblPRow(pane, r, have)).join('')}</tbody></table></div>${more}`;
}
/** the count line of a pane: its tracks (after the search) and how many are selected */
function rblPaneCount(pane) {
  const L = rblListOf(pane);
  if (!L) return '';
  const n = RBL_PICK[pane].size, k = rblShown(pane).all.length;
  return esc(tn('rblib.list.tracks', k)) + (n ? ` · ${esc(t('rblib.sel.n', { n: I18N.num(n) }))}` : '');
}
/** the buttons of the target pane */
function rblTools() {
  const tg = rblTargetNode(), ok = !!rblTargetId(), off = !ok;
  const tip = id => kbText(id) ? ' (' + kbText(id) + ')' : '';
  const btn = (cls, fn, ico, label, dis, key, extra) => `<button class="btn btn-sm${cls}" type="button" onclick="${fn}"${dis ? ' disabled' : ''} title="${esc(label + tip(key) + (extra ? '; ' + extra : ''))}">${icon(ico)}<span class="rbl-bt">${esc(label)}</span></button>`;
  return btn('', 'rblAddSel()', 'plus', t('rblib.act.add', { name: tg ? tg.name : '' }), off || !RBL_PICK.src.size, 'rbl.add')
    + btn(' btn-ghost', 'rblRemoveSel()', 'x', t('rblib.act.remove'), off || !RBL_PICK.tgt.size, 'rbl.remove', t('rblib.act.removeKeys'))
    + btn(' btn-ghost', 'rblNudgeSel(-1)', 'arrowUp', t('rblib.act.up'), off || !RBL_PICK.tgt.size, 'rbl.up')
    + btn(' btn-ghost', 'rblNudgeSel(1)', 'arrowDown', t('rblib.act.down'), off || !RBL_PICK.tgt.size, 'rbl.down');
}
/** every flat playlist of the tree in the tree's order, for the source's picker */
function rblFlat(parent, out = []) {
  for (const n of RBL.nodes.filter(x => x.parent === parent).sort((a, b) => a.seq - b.seq)) { if (n.kind === 'folder') rblFlat(n.id, out); else out.push(n); }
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
    head = `<div class="rbl-ph"><label class="rbl-lab" for="rbl-src">${esc(t('rblib.src.from'))}</label><div class="select-wrap rbl-sel-w"><select id="rbl-src" onchange="rblSetSrc(this.value)">${opts.join('')}</select></div>${RBL_SRC === RBL_ALL ? rblChip() : ''}</div>`;
  }
  const searchable = !tgt || (n && (n.kind === 'playlist' || n.kind === 'other'));
  const q = searchable ? `<div class="rbl-pq"><input class="input" type="text" id="rbl-q-${pane}" value="${esc(RBL_Q[pane])}" placeholder="${esc(t('rblib.search'))}" aria-label="${esc(t('rblib.search'))}" oninput="rblSearch('${pane}', this.value)"><span class="faint rbl-pc" id="rbl-c-${pane}">${rblPaneCount(pane)}</span></div>` : '';
  const drop = tgt ? ' ondragenter="rblDragOver(event)" ondragover="rblDragOver(event)" ondrop="rblDragDrop(event)" ondragleave="rblDragLeave(event)"' : '';
  const wait = tgt && RBL_EDIT ? ' rbl-wait' : '';
  return `<section class="rbl-p rbl-p-${pane}" aria-label="${esc(t(tgt ? 'rblib.tgt.title' : 'rblib.src.from'))}">${head}${q}
    ${tgt ? `<div class="rbl-tools" id="rbl-t-tgt">${rblTools()}</div>` : ''}
    <div class="rbl-rows${wait}" id="rbl-b-${pane}" data-pane="${pane}"${drop}>${rblPaneBody(pane)}</div></section>`;
}
/** the panes drawn again where they are (the search boxes stay as they are, with their focus; the rows keep their scroll) */
function rblPaint() {
  if (typeof document !== 'object' || !document || RBL_DRAG) return;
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
}

/* ---------- changing things ---------- */
/** one edit to the server: its answer replaces the tree and the lists, a toast says what was done (with Undo); a refusal says why */
async function rblEdit(body, ctx = {}) {
  if (RBL_EDIT || !rblOn()) return false;
  RBL_EDIT = true; rblDraw(true);
  const before = RBL ? RBL.nodes.map(n => n.id) : [];
  let ok = false;
  try {
    const r = await api('/api/rblib/edit', body);
    const { list, added, skipped, undo, unchanged, ...tree } = r;
    RBL = tree; RBL_ERR = null;
    if (list) { const L = rblSeen(list); if (RBL_LIST && RBL_LIST.id === L.id) RBL_LIST = L; if (RBL_SLIST && RBL_SLIST.id === L.id) RBL_SLIST = L; }
    if (RBL_SEL !== RBL_ALL && !rblNode(RBL_SEL)) { RBL_SEL = ''; RBL_LIST = null; }
    if (RBL_SRC !== RBL_ALL && !rblNode(RBL_SRC)) RBL_SRC = RBL_ALL;
    rblPrune('tgt'); rblPrune('src');
    ok = true;
    const name = ctx.name != null ? ctx.name : body.name != null ? body.name : '';
    const words = [];
    if (!unchanged) {
      const key = { add: 'done.add', remove: 'done.remove', reorder: 'done.reorder', create: 'done.create', rename: 'done.rename', move: 'done.move', delete: 'done.delete' }[body.op];
      words.push(t('rblib.' + key, { name, n: I18N.num(body.op === 'add' ? added : ctx.n || 0) }));
    }
    if (skipped) words.push(t('rblib.done.skipped', { n: I18N.num(skipped) }));
    if (words.length) {
      const refs = undo || [];
      toast(words.join(' '), false, 0, !unchanged && refs.length ? { label: t('common.undo'), onclick: async () => { await undoRefs(refs); rblRead(); } } : null);
    }
    if (body.op === 'create') { const fresh = RBL.nodes.find(n => !before.includes(n.id)); if (fresh) { RBL_REN = fresh.id; RBL_SHUT.delete(fresh.parent); } }
    if (RBL_SPLIT && RBL_SRC === RBL_ALL && RBL_ORPH && (body.op === 'add' || body.op === 'remove')) rblReadSrc(true);
  } catch (e) {
    if (e && e.code === 'rb_pl_changed') { RBL_EDIT = false; rblRead(); }
    if (e && e.code === 'rb_running') { RBL_RUN = true; rblStatus(); }
    toast(errText(e, 'rblib'), true);
  }
  RBL_EDIT = false;
  rblDraw(true);
  if (RBL_REN && ok) rblRenFocus();
  return ok;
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
function rblRemoveSel() {
  const tid = rblTargetId(), L = rblListOf('tgt'), keys = rblPicked('tgt');
  if (!tid || !L || !keys.length) return;
  RBL_PICK.tgt.clear(); RBL_ANCHOR.tgt = null;
  return rblEdit({ op: 'remove', id: tid, ver: L.ver, sids: keys }, { name: rblTargetNode().name, n: keys.length });
}
function rblNudgeSel(dir) {
  const tid = rblTargetId(), L = rblListOf('tgt'), keys = rblPicked('tgt');
  if (!tid || !L || !keys.length) return;
  const order = L.rows.map(r => r.sid), next = rblNudge(order, keys, dir);
  if (next.join('\n') === order.join('\n')) return;
  return rblEdit({ op: 'reorder', id: tid, ver: L.ver, order: next }, { name: rblTargetNode().name });
}
/** Remove from the keyboard: what the button does, and only when it could (rekordbox closed, writes on) */
function rblRemoveKey() { if (rblCan() && RBL_PICK.tgt.size) return rblRemoveSel(); }
/** the keys of the page (rbl.add, rbl.remove, rbl.up, rbl.down): not while a field has the keyboard */
function rblKeydown(e) {
  if (!rblPaged() || e.defaultPrevented) return;
  const el = e.target, tag = el && el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return;
  const fn = kbIs(e, 'rbl.add') ? rblAddSel : kbIs(e, 'rbl.remove') ? rblRemoveKey : kbIs(e, 'rbl.up') ? () => rblNudgeSel(-1) : kbIs(e, 'rbl.down') ? () => rblNudgeSel(1) : null;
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
  if (e.key === 'Enter') { e.preventDefault(); rblRenDone(e.currentTarget.value); }
  else if (e.key === 'Escape') { e.preventDefault(); RBL_REN = null; render(); }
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
    ok: t('rblib.act.delete'), danger: true, icon: 'trash',
  });
  if (!ok) return;
  if (RBL_SEL === id) { RBL_SEL = ''; RBL_LIST = null; }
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
  rblNodeMenu(b, id);
}

/* ---------- the page ---------- */
function rblHtml() {
  const notes = (RBL.cloud ? noteHtml(esc(t('rblib.note.cloud')), '', 'plain') : '')
    + (RBL.missing.length ? noteHtml(esc(t('rblib.note.partial', { list: RBL.missing.join(', ') })), '', 'amber', 'alert') : '')
    + (rblHint() ? noteHtml(esc(rblHint()), '', 'plain') : '');
  if (!RBL.nodes.length && !(RBL.collection && RBL.collection.n)) return notes + emptyHtml({ title: esc(t('rblib.state.none')), text: esc(t('rblib.state.noneText')) }) + (RBL.tags.length ? rblTags(RBL.tags) : '');
  const side = `<div class="rbl-side"><div class="rbl-treebox-w">${rblTreeBar()}<nav class="rbl-treebox" aria-label="${esc(t('rblib.tree.label'))}" ondragover="rblTreeScroll(event)" ondragleave="rblDragLeave(event)">${rblAllEntry()}${rblTree(RBL.nodes)}</nav></div>${rblTags(RBL.tags)}</div>`;
  return `${notes}<div class="rbl${RBL_SPLIT ? ' rbl-split' : ''}">${side}${RBL_SPLIT ? `<div class="rbl-panes">${rblPaneHtml('src')}${rblPaneHtml('tgt')}</div>` : rblDetail()}</div>`;
}

PAGES.rblib = {
  title: () => t('app.nav.rblib'),
  sub: () => RBL ? factsHtml([
    RBL.source === 'copy' ? esc(t('rblib.sub.copy', { when: fmtDate(RBL.at) + ' ' + fmtTime(RBL.at) })) : esc(t('rblib.sub.live')),
    tnh('rblib.sub.playlists', RBL.nodes.filter(n => n.kind !== 'folder').length),
  ]) : '',
  actions: () => `<div class="seg" role="radiogroup" aria-label="${esc(t('rblib.split.label'))}">
      <button type="button" role="radio" aria-checked="${RBL_SPLIT}" class="${RBL_SPLIT ? 'on' : ''}" onclick="rblSetSplit(true)">${esc(t('rblib.split.on'))}</button>
      <button type="button" role="radio" aria-checked="${!RBL_SPLIT}" class="${RBL_SPLIT ? '' : 'on'}" onclick="rblSetSplit(false)">${esc(t('rblib.split.off'))}</button></div>
    <button class="btn" onclick="rblReload()" ${RBL_BUSY ? 'disabled' : ''} title="${esc(t('rblib.readAgainTip'))}">${RBL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('refresh')}${esc(t('rblib.readAgain'))}</button>`,
  search: false,
  noData: true,
  body: () => {
    if (!RBL && !RBL_ERR) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.loading'))}</p></div>`;
    const again = `<button class="btn btn-sm" onclick="rblRead()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
    if (!RBL) return RBL_ERR.code === 'rb_db_missing'
      ? emptyHtml({ title: esc(t('rblib.state.missing')), text: esc(t('rblib.state.missingText')), acts: again })
      : emptyHtml({ ico: 'alert', title: esc(errText(RBL_ERR)), acts: again });
    return rblHtml();
  },
  onShow: () => {
    if (typeof document === 'object' && document) document.addEventListener('keydown', rblKeydown);
    rblRead(); rblStatus();
  },
  onHide: () => {
    if (typeof document === 'object' && document) document.removeEventListener('keydown', rblKeydown);
    clearTimeout(RBL_TIMER);
  },
};
