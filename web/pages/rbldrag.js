/* The rekordbox page's drag and drop (loaded right before pages/rblib.js, which calls it and which it calls back).
   Pure helpers first, no DOM at the top level (scripts/test-rbl-drag.js runs them in a sandbox), then the handlers.

   What can be dragged: a selection of tracks of a pane (the unselected row under the pointer alone, when it is not in the
   selection), or a node of the tree. Where tracks can be dropped: between the rows of the TARGET pane (the chosen
   playlist: tracks from the source pane are added there, tracks of the target pane are reordered), or on a playlist of the
   tree (added at its end). A tree node is dropped before, after or (a folder) into another node. Nothing else takes a drop:
   not the source pane, not an intelligent or one of rekordbox's own playlists, nothing while editing is off (rblCan()).
   Nothing changes on the page until the server has answered: a drop only sends the edit.

   The handlers read the element they are on: its `dataset`, its `getBoundingClientRect()` and the rects of the rows inside
   it (`querySelectorAll('[data-key]')`), the pointer's `clientY` and the event's `dataTransfer`. The page side they call:
   rblCan, rblNode, rblPicked(pane, key), rblTargetId(), rblByColumn(), rblRealIndex(at), rblDropTracks(keys, from, at),
   rblDropOnPlaylist(keys, from, id), rblDropNode(id, parent, at); and the marks they draw are rblMark* below. */

/* ---------- pure helpers ---------- */

/** the place the pointer at `y` means among rows whose middles are `mids` (top to bottom): the index of the first row whose
 *  middle is below it, or mids.length (after the last row; 0 for no rows) */
function rblDropIndex(mids, y) {
  for (let i = 0; i < mids.length; i++) if (y < mids[i]) return i;
  return mids.length;
}

/** `order` (keys) with the `picked` ones moved to the gap `at` (0 = before the first row, order.length = after the last):
 *  they keep their order among themselves and land before the first row that is not picked, at or after the gap, or at the end */
function rblReorder(order, picked, at) {
  const pk = new Set(picked), n = order.length;
  const gap = Math.max(0, Math.min(n, Math.trunc(Number(at)) || 0));
  const moved = order.filter(k => pk.has(k)), rest = order.filter(k => !pk.has(k));
  const place = order.findIndex((k, i) => i >= gap && !pk.has(k));
  if (place < 0) return rest.concat(moved);
  const pos = order.slice(0, place).filter(k => !pk.has(k)).length;
  return rest.slice(0, pos).concat(moved, rest.slice(pos));
}

/** every picked row moved one place (`dir` -1 up, +1 down) when the place is free: a picked row never jumps over a picked one,
 *  and one at the edge stays */
function rblNudge(order, picked, dir) {
  const pk = new Set(picked), out = order.slice();
  if (dir < 0) { for (let i = 1; i < out.length; i++) if (pk.has(out[i]) && !pk.has(out[i - 1])) { const x = out[i]; out[i] = out[i - 1]; out[i - 1] = x; } }
  else { for (let i = out.length - 2; i >= 0; i--) if (pk.has(out[i]) && !pk.has(out[i + 1])) { const x = out[i]; out[i] = out[i + 1]; out[i + 1] = x; } }
  return out;
}

/** the keys from `anchor` to `id` in `order`, both included (just `id` when there is no anchor in the list) */
function rblRange(order, anchor, id) {
  const a = order.indexOf(anchor), b = order.indexOf(id);
  if (b < 0) return [];
  if (a < 0) return [id];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** which part of a tree row the pointer at `y` is on: 'before' (the upper third), 'after' (the lower third) and, on a
 *  folder, 'into' (the middle); a row that is no folder is split in halves */
function rblTreeZone(top, height, y, isFolder) {
  const f = height > 0 ? (y - top) / height : 0.5;
  if (isFolder) return f < 1 / 3 ? 'before' : f > 2 / 3 ? 'after' : 'into';
  return f < 0.5 ? 'before' : 'after';
}

/** whether the tree node `id` may go under `parent` ('root' or a folder's id): only a playlist or a folder of the user's, only
 *  into a folder that is no list of rekordbox's, and a folder never into itself or below itself. nodes: [{id, parent, kind, special}] */
function rblCanMove(nodes, id, parent) {
  const by = new Map(nodes.map(n => [n.id, n]));
  const n = by.get(id);
  if (!n || n.special || (n.kind !== 'playlist' && n.kind !== 'folder')) return false;
  if (parent === 'root') return true;
  const p = by.get(parent);
  if (!p || p.kind !== 'folder' || p.special) return false;
  if (n.kind === 'folder') {
    for (let at = p, seen = 0; at && seen <= nodes.length; at = at.parent === 'root' ? null : by.get(at.parent), seen++) if (at.id === id) return false;
  }
  return true;
}

/** where a node dropped on `node` in `zone` goes, as the server's move wants it: { parent, at } (`at` undefined = the end of the
 *  folder). The place counts the level without the moved node. null for a drop on the node itself */
function rblNodeSpot(nodes, id, node, zone) {
  if (node.id === id) return null;
  if (zone === 'into') return { parent: node.id, at: undefined };
  const sibs = nodes.filter(n => n.parent === node.parent && n.id !== id).sort((a, b) => a.seq - b.seq);
  const i = sibs.findIndex(n => n.id === node.id);
  return { parent: node.parent, at: zone === 'before' ? i : i + 1 };
}

/** the places "Move to" offers for the node `id`: the top level and every folder it can go into, as paths, the folder it is in
 *  left out (nothing to do there) and a folder's own subtree too. nodes: [{id, parent, kind, special, name, seq}] */
function rblMoveTargets(nodes, id) {
  const by = new Map(nodes.map(n => [n.id, n]));
  const n = by.get(id);
  if (!n) return [];
  const path = f => { const out = []; for (let x = f, i = 0; x && i <= nodes.length; i++, x = x.parent === 'root' ? null : by.get(x.parent)) out.unshift(x.name); return out.join(' / '); };
  const out = [];
  if (n.parent !== 'root' && rblCanMove(nodes, id, 'root')) out.push({ id: 'root', path: '' });
  const folders = nodes.filter(f => f.kind === 'folder' && f.id !== n.parent && rblCanMove(nodes, id, f.id)).map(f => ({ id: f.id, path: path(f) }));
  folders.sort((a, b) => a.path.localeCompare(b.path));
  return out.concat(folders);
}

/** how many nodes are inside the folder `id`, at any depth */
function rblCountInside(nodes, id) {
  let n = 0;
  const walk = p => { for (const x of nodes) if (x.parent === p) { n++; if (x.kind === 'folder') walk(x.id); } };
  walk(id);
  return n;
}

/** a name for a new node on the level `parent`: `base`, else `base 2`, `base 3` … the first the level does not have */
function rblFreeName(nodes, parent, base) {
  const have = new Set(nodes.filter(n => n.parent === parent).map(n => String(n.name).toLowerCase()));
  if (!have.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!have.has((base + ' ' + i).toLowerCase())) return base + ' ' + i;
}

/* ---------- the drag ---------- */

/** the drag going on: { kind: 'tracks', pane, keys, n } or { kind: 'node', id, n }, plus `over` (where a drop would go) and
 *  `scroll` (the element being scrolled by the pointer's nearness to its edge); null when nothing is dragged */
let RBL_DRAG = null;

const rblDoc = () => typeof document === 'object' && document ? document : null;
/** the marks of a drag (the insertion line, the highlighted node) */
const RBL_MARKS = ['rbl-ins-before', 'rbl-ins-after', 'rbl-ins-empty', 'rbl-z-before', 'rbl-z-after', 'rbl-z-into'];
function rblMarkClear() {
  const d = rblDoc();
  if (!d || !d.querySelectorAll) return;
  d.querySelectorAll('.rbl-marked').forEach(el => { el.classList.remove('rbl-marked', ...RBL_MARKS); });
}
function rblMark(el, cls) {
  if (!el || !el.classList) return;
  el.classList.add('rbl-marked', cls);
}
/** the insertion line of a pane: before the row at `index`, or after the last row; an empty pane is marked as a whole */
function rblMarkLine(box, rows, index) {
  rblMarkClear();
  if (!rows.length) return rblMark(box, 'rbl-ins-empty');
  if (index >= rows.length) rblMark(rows[rows.length - 1], 'rbl-ins-after');
  else rblMark(rows[index], 'rbl-ins-before');
}

function rblScrollStop() {
  if (RBL_DRAG && RBL_DRAG.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(RBL_DRAG.raf);
  if (RBL_DRAG) { RBL_DRAG.raf = 0; RBL_DRAG.scroll = null; }
}
function rblScrollTick() {
  const D = RBL_DRAG;
  if (!D || !D.scroll || !D.scroll.dir) { if (D) D.raf = 0; return; }
  D.scroll.el.scrollTop += D.scroll.dir * 14;
  D.raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(rblScrollTick) : 0;
}
/** the pointer within two row heights of the top or bottom edge of `el` scrolls it (a loop on animation frames that dragend,
 *  drop and leaving stop) */
function rblScrollEdge(el, y, rowH) {
  const D = RBL_DRAG;
  if (!D) return;
  const r = el.getBoundingClientRect(), edge = 2 * (rowH || 32);
  const dir = y < r.top + edge ? -1 : y > r.top + r.height - edge ? 1 : 0;
  if (!dir) { D.scroll = null; return; }
  D.scroll = { el, dir };
  if (!D.raf) D.raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(rblScrollTick) : 0;
}
/** every mark and loop of the drag gone (dragend, drop, Esc, leaving) */
function rblDragClear() {
  rblScrollStop();
  rblMarkClear();
  RBL_DRAG = null;
  const d = rblDoc();
  if (d && d.querySelectorAll) d.querySelectorAll('.rbl-dragging').forEach(el => el.classList.remove('rbl-dragging'));
}

/** the small picture that follows the pointer: "3 tracks" */
function rblDragImage(e, n) {
  const d = rblDoc(), dt = e.dataTransfer;
  if (!d || !d.body || !dt || typeof dt.setDragImage !== 'function') return;
  const el = d.createElement('div');
  el.className = 'rbl-dragimg';
  el.textContent = tn('rblib.drag.n', n);
  d.body.appendChild(el);
  dt.setDragImage(el, 12, 12);
  setTimeout(() => el.remove(), 0);
}

/** dragstart on a row of a pane (data-pane, data-key) or on a node of the tree (data-node) */
function rblDragStart(e) {
  const d = e.currentTarget.dataset;
  const stop = () => { if (e.preventDefault) e.preventDefault(); };
  if (!rblCan()) return stop();
  let n = 0;
  if (d.node) {
    const node = rblNode(d.node);
    if (!node || node.special || (node.kind !== 'playlist' && node.kind !== 'folder')) return stop();
    RBL_DRAG = { kind: 'node', id: d.node, n: 1, over: null, scroll: null, raf: 0 };
    n = 1;
  } else {
    const keys = rblPicked(d.pane, d.key);
    if (!keys.length) return stop();
    RBL_DRAG = { kind: 'tracks', pane: d.pane, keys, n: keys.length, over: null, scroll: null, raf: 0 };
    n = keys.length;
  }
  const dt = e.dataTransfer;
  if (dt) {
    dt.effectAllowed = 'copyMove';
    if (typeof dt.setData === 'function') dt.setData('text/plain', String(n));
    if (!d.node) rblDragImage(e, n);
  }
  if (e.currentTarget.classList) e.currentTarget.classList.add('rbl-dragging');
}

/** whether the target pane takes this drag now: tracks only, only into the chosen playlist */
const rblTakes = () => !!RBL_DRAG && RBL_DRAG.kind === 'tracks' && !!rblTargetId();
/** the playlist is shown sorted by a column: a drop has no place between its rows, so its own tracks can't move and new
 *  ones go to the end of the list */
const rblWholeList = () => rblByColumn();
/** the place a drop at the pointer means in a pane's rows (its filtered rows, top to bottom) */
function rblSpot(box, y) {
  const rows = [...box.querySelectorAll('[data-key]')];
  const mids = rows.map(r => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
  return { rows, index: rblDropIndex(mids, y), rowH: rows.length ? rows[0].getBoundingClientRect().height : 32 };
}
/** dragover / dragenter on the rows' box of the target pane (data-pane="tgt") */
function rblDragOver(e) {
  const box = e.currentTarget;
  if (!rblTakes() || box.dataset.pane !== 'tgt' || (rblWholeList() && RBL_DRAG.pane === 'tgt')) { rblMarkClear(); return; }   // no preventDefault: not a place to drop
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = RBL_DRAG.pane === 'tgt' ? 'move' : 'copy';
  if (rblWholeList()) { RBL_DRAG.over = { pane: 'tgt' }; rblMarkClear(); rblMark(box, 'rbl-ins-empty'); return; }
  const s = rblSpot(box, e.clientY);
  RBL_DRAG.over = { pane: 'tgt', index: s.index };
  rblMarkLine(box, s.rows, s.index);
  rblScrollEdge(box, e.clientY, s.rowH);
}
/** drop on the target pane: tracks from the source are added at the place, tracks of the target moved to it */
function rblDragDrop(e) {
  const box = e.currentTarget;
  if (!rblTakes() || box.dataset.pane !== 'tgt') return rblDragClear();
  e.preventDefault();
  const D = RBL_DRAG, at = rblWholeList() ? undefined : rblRealIndex(rblSpot(box, e.clientY).index);
  rblDragClear();
  rblDropTracks(D.keys, D.pane, at);
}
/** dragleave from a box or a tree: the line and the scrolling stop when the pointer left it for good */
function rblDragLeave(e) {
  const into = e.relatedTarget, el = e.currentTarget;
  if (into && el.contains && el.contains(into)) return;
  rblScrollStop();
  rblMarkClear();
  if (RBL_DRAG) RBL_DRAG.over = null;
}
/** dragend (the drop happened, or Esc, or it was let go where nothing takes it): nothing stays marked, nothing scrolls */
function rblDragEnd() { rblDragClear(); }

/** where a drag over the tree row `row` (data-node, data-kind) would go: for tracks a playlist's end, for a node a zone of the row */
function rblTreeAim(e) {
  const d = e.currentTarget.dataset, D = RBL_DRAG;
  if (!D || !rblCan()) return null;
  const node = rblNode(d.node);
  if (!node) return null;
  if (D.kind === 'tracks') return node.kind === 'playlist' && !node.special ? { node, zone: 'into' } : null;
  const r = e.currentTarget.getBoundingClientRect();
  const zone = rblTreeZone(r.top, r.height, e.clientY, node.kind === 'folder');
  const spot = rblNodeSpot(RBL.nodes, D.id, node, zone);
  if (!spot || !rblCanMove(RBL.nodes, D.id, spot.parent)) return null;
  // a node that is where the drop would put it: no mark
  return { node, zone, spot };
}
/** dragover / dragenter on a row of the tree */
function rblTreeOver(e) {
  const aim = rblTreeAim(e);
  rblMarkClear();
  if (!aim) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = RBL_DRAG.kind === 'tracks' ? 'copy' : 'move';
  RBL_DRAG.over = { node: aim.node.id, zone: aim.zone };
  rblMark(e.currentTarget, 'rbl-z-' + aim.zone);
}
/** drop on a row of the tree */
function rblTreeDrop(e) {
  const aim = rblTreeAim(e);
  if (!aim) return rblDragClear();
  e.preventDefault();
  const D = RBL_DRAG;
  rblDragClear();
  if (D.kind === 'tracks') rblDropOnPlaylist(D.keys, D.pane, aim.node.id);
  else rblDropNode(D.id, aim.spot.parent, aim.spot.at);
}
/** dragover on the tree's box (rows bubble to it): the tree scrolls when the pointer is near its edge */
function rblTreeScroll(e) {
  if (!RBL_DRAG) return;
  rblScrollEdge(e.currentTarget, e.clientY, 32);
}
