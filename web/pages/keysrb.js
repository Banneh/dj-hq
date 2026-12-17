/* Track analysis: the rekordbox playlists as a category of the list's filter (loaded after pages/keys.js, which calls
   the hooks below, each guarded by `typeof`). The filter's menu (kStateOpen) ends with a group "rekordbox playlists":
   each playlist of rekordbox's library as a path ("Sets / Warm up") with its track count. Choosing one makes KSTATE
   `pl:<id>` and the SAME list shows that playlist's tracks in its order: a track that is a file of the collection is a
   normal row (kRow); any other is a dimmed row with the reason, not clickable and not counted in "n / N" (KP.order has
   only the files). The group is there only while rekordbox's library can be read (KEYS.rb.on, the page's own sign of
   rekordbox, and POST /api/rblib answers). Read only: POST /api/rblib (src/rblibrary.ts, the same route as the
   rekordbox page): {op: 'tree'} lazily, when the menu opens or a playlist is the filter, kept until the page is shown
   again; {op: 'list', id} for the chosen playlist. The chosen playlist is kept in localStorage (the other filters are
   not: they start at All); one that is gone from rekordbox falls back to All. The group's first entry is not a playlist:
   `pl:*none` ("In no playlist"), the tracks of rekordbox's collection that are in none of its normal playlists
   ({op: 'collection', only: 'orphans'}); it is chosen and remembered like a playlist. */

const KRB_LS = 'djhq.keys.rbpl';
/** the id of the entry "In no playlist" (not a playlist's id: rekordbox's are numbers) */
const KRB_NONE = '*none';
/** why a read means "no library to read here" (the page already says rekordbox is off): no group, no message */
const KRB_ABSENT = ['rb_db_missing', 'rb_driver_missing'];
const krbGet = () => { try { return localStorage.getItem(KRB_LS) || ''; } catch { return ''; } };
const krbPut = id => { try { if (id) localStorage.setItem(KRB_LS, id); else localStorage.removeItem(KRB_LS); } catch { /* not kept */ } };
/** tree: the last answer of {op: 'tree'}; pls: its playlists in tree order with the folders above them;
 *  list: the chosen playlist's tracks ({ id, rows } | { id, busy } | { id, error }); stale: read the tree again */
const KRB = { tree: null, pls: [], err: null, busy: false, stale: true, list: null, lseq: 0, files: null, byPath: null };
{ const id = krbGet(); if (id && KSTATE === 'all') KSTATE = 'pl:' + id; }

/** the playlist the filter is on ('' when it is on another filter) */
const kPl = () => typeof KSTATE === 'string' && KSTATE.startsWith('pl:') ? KSTATE.slice(3) : '';
/** rekordbox can be read here (what the page's own filters ask too) */
const krbOn = () => !!(KEYS && !KEYS.error && KEYS.rb && KEYS.rb.on);
/** a read failed in a way that is worth saying (not just "there is no library") */
const krbBad = () => !KRB.tree && !!KRB.err && !KRB_ABSENT.includes(KRB.err.code);
/** the playlists of a tree in its order, each with the names of the folders above it (an intelligent playlist has no
 *  tracks to list: rekordbox works those out, so they are left out) */
function krbPlaylists(nodes) {
  const kids = new Map();
  for (const n of nodes) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); }
  for (const l of kids.values()) l.sort((a, b) => a.seq - b.seq);
  const out = [];
  const walk = (parent, trail, seen) => {
    for (const n of kids.get(parent) || []) {
      if (seen.has(n.id)) continue;
      if (n.kind === 'folder') walk(n.id, trail.concat(n.name), new Set(seen).add(n.id));
      else if (n.kind === 'playlist' || n.kind === 'other') out.push({ id: n.id, name: n.name, n: n.n, trail });
    }
  };
  walk('root', [], new Set());
  return out;
}
/** a playlist as a path: "Sets / Warm up" */
const krbPath = p => p.trail.concat(p.name).join(' / ');
/** the entry "In no playlist", while the tree says how many tracks are in none ({ id, name, n, trail }) */
const krbNone = () => KRB.tree && KRB.tree.collection ? { id: KRB_NONE, name: t('krb.orphans'), n: KRB.tree.collection.orphans, trail: [] } : null;
const krbFind = id => id === KRB_NONE ? krbNone() : KRB.pls.find(p => p.id === id) || null;
/** the filter's name for a playlist (the button and the screen reader) */
const krbName = id => { const p = krbFind(id); return p ? krbPath(p) : ''; };

/* ---------- reading ---------- */
/** the tree (and, when a playlist is the filter, its tracks); `manual`: Try again, so a failure is said */
async function krbRead(manual) {
  if (KRB.busy || !krbOn()) return;
  KRB.busy = true; KRB.stale = false;
  if (manual) krbRepaint();
  try {
    const got = await api('/api/rblib', { op: 'tree' });
    KRB.tree = got; KRB.err = null; KRB.pls = krbPlaylists(got.nodes);
  } catch (e) {
    if (!KRB.tree) KRB.err = e; else if (manual) toast(errText(e), true);
  }
  KRB.busy = false;
  const id = kPl();
  if (KRB.tree && id && krbFind(id)) { krbRepaint(); await krbReadList(id, true); return; }
  krbRepaint();
}
async function krbReadList(id, quiet) {
  const seq = ++KRB.lseq;
  if (!quiet || !KRB.list || KRB.list.id !== id) { KRB.list = { id, busy: true }; krbRepaint(); }
  let got;
  try { got = await api('/api/rblib', id === KRB_NONE ? { op: 'collection', only: 'orphans' } : { op: 'list', id }); } catch (e) { got = { id, error: e }; }
  if (seq !== KRB.lseq) return;   // another playlist was chosen meanwhile: only the newest answer is drawn
  KRB.list = got.error ? { id, error: got.error } : { id, rows: got.rows };   // a collection answer is named by its own id: the list is the one asked for
  krbRepaint();
}
/** whatever came (the tree, a list, a failure): the open filter menu and the page are drawn again */
function krbRepaint() {
  krbMenuRefresh();
  // the page only where the list shows a playlist (a redraw would replace the filter's button, which the open menu hangs from)
  if (kPl() && typeof PAGE !== 'undefined' && PAGE === 'keys' && typeof render === 'function') render();
}
/** the page is shown (again): the library is read again, quietly, when it is next needed */
function krbShow() { KRB.stale = true; }
/** after the page's body is in: the reads the filter waits for (a playlist remembered from last time, a page shown again) */
function krbAfter() {
  const id = kPl();
  if (!id || !krbOn() || KRB.busy) return;
  if (KRB.stale || (!KRB.tree && !KRB.err)) krbRead();
  else if (KRB.tree && krbFind(id) && (!KRB.list || KRB.list.id !== id)) krbReadList(id, true);
}
/** the filter chose `k`: a playlist is kept (and its tracks read), any other filter forgets it */
function kSetState(k) {
  KSTATE = k;
  const id = kPl();
  krbPut(id);
  if (id) { if (krbFind(id)) krbReadList(id, true); else krbRead(); }
  else KRB.lseq++;
}
/** a playlist that is gone (or can't be read here) is not the filter any more: back to All */
function krbFix() {
  const id = kPl();
  if (!id) return;
  if (!krbOn() || (KRB.tree && !krbFind(id)) || (!KRB.tree && KRB.err && KRB_ABSENT.includes(KRB.err.code))) { KSTATE = 'all'; krbPut(''); }
}

/* ---------- the filter's menu ---------- */
/** the menu's last group: the heading and the playlists (or what stands in their place); '' where there is nothing to choose */
function krbGroupHtml() {
  if (!krbOn()) return '';
  const head = n => `<div class="co-grp" role="presentation" title="${esc(t('krb.groupTip'))}"><span>${esc(t('krb.group'))}</span>${n == null ? '' : `<span class="n">${n}</span>`}<i></i></div>`;
  if (KRB.tree) {
    const none = krbNone();
    if (!KRB.pls.length && !none) return '';
    const noneItem = !none ? '' : `<button class="menu-item co-opt krb-none${kPl() === KRB_NONE ? ' checked' : ''}" role="option" aria-selected="${kPl() === KRB_NONE}" data-k="pl:${KRB_NONE}" title="${esc(t('krb.orphansTip'))}"><i class="led"></i><span class="nm">${esc(none.name)}</span><span class="n">${none.n == null ? '' : I18N.num(none.n)}</span></button>`;
    return head(KRB.pls.length) + noneItem + KRB.pls.map(p => {
      const on = kPl() === p.id, path = krbPath(p);
      return `<button class="menu-item co-opt krb-pl${on ? ' checked' : ''}" role="option" aria-selected="${on}" data-k="pl:${esc(p.id)}" title="${esc(t('krb.plTip', { path, n: I18N.num(p.n || 0) }))}"><i class="led"></i><span class="nm">${esc(path)}</span><span class="n">${p.n == null ? '' : I18N.num(p.n)}</span></button>`;
    }).join('');
  }
  if (krbBad()) {
    return head() + `<button class="menu-item co-opt co-err" role="option" aria-selected="false" data-retry title="${esc(errText(KRB.err))}">${icon('alert')}<span class="nm">${esc(t('krb.failed'))}</span><span class="co-retry">${esc(t('common.tryAgain'))}</span></button>`;
  }
  if (KRB.err) return '';   // no library here
  return head() + `<button class="menu-item co-opt co-wait" role="option" aria-selected="false" disabled><span class="spin"></span><span class="nm">${esc(t('krb.reading'))}</span></button>`;
}
/** the menu opened: read the tree if it is not here (or old) */
function krbEnsure() {
  if (krbOn() && !KRB.busy && (KRB.stale || !KRB.tree)) krbRead();
}
/** the open filter menu drawn again with what the library answered (the focus stays on the same entry) */
function krbMenuRefresh() {
  const m = typeof MENU !== 'undefined' ? MENU : null;
  if (!m || !m._anchor || m._anchor.id !== 'ka-show' || typeof kStateMenuHtml !== 'function') return;
  const box = m.querySelector('.co-opts');
  if (!box) return;
  const id = b => b.dataset.k || (b.hasAttribute('data-nocue') ? 'nocue' : b.hasAttribute('data-retry') ? 'retry' : '');
  const fe = document.activeElement, was = fe && box.contains(fe) ? id(fe) : null;
  box.innerHTML = kStateMenuHtml();
  kStateBind(m);
  if (was !== null) {
    const its = [...box.querySelectorAll('.menu-item:not(:disabled)')], again = its.find(b => id(b) === was) || its[0];
    if (again) again.focus({ preventScroll: true });
  }
  if (typeof layerEdges === 'function') layerEdges(m);
}

/* ---------- the list ---------- */
/** the collection files the page lists, by path */
function krbPaths() {
  if (KRB.files !== KEYS.files) { KRB.files = KEYS.files; KRB.byPath = new Map(KEYS.files.map(f => [f.path, f])); }
  return KRB.byPath;
}
/** the chosen playlist's entries in its order: { f } a file of the collection, { r } a track that is not one; a search
 *  keeps the files whose name has it and the other tracks whose title or artist has it */
function krbEntries(q) {
  const L = KRB.list;
  if (!L || !L.rows || L.id !== kPl()) return [];
  const by = krbPaths(), out = [];
  for (const r of L.rows) {
    const f = r.file && by.get(r.file.path);
    if (f) { if (kMatches(f, q) && kCueOk(f)) out.push({ f }); }
    else if (kNocue()) continue;   // the toggle "Only without cues": a track that is not a file of the collection has no cue count to go by
    else if (!q || ((r.title || '') + ' ' + (r.artist || '')).toLowerCase().includes(q)) out.push({ r });
  }
  return out;
}
/** a track of the playlist that is not a file of the list: dimmed, in its place, with the reason; no button, no tab stop */
function krbRow(r) {
  const known = !!(r.file || r.exists);   // rekordbox has a file the collection doesn't list: not in the collection; a path that is gone: missing
  const name = r.title || (r.file && r.file.disp) || '', sub = r.artist || '';
  const why = t(known ? 'krb.notIn' : 'krb.gone'), tip = t(known ? 'krb.notInTip' : 'krb.goneTip');
  return `<div class="kp-row off" role="option" aria-selected="false" aria-disabled="true" title="${esc(name + (sub ? ' - ' + sub : '') + '\n' + tip)}">
    ${artTile('', false)}<b class="kp-rt trunc">${esc(name)}</b>
    <span class="kp-rs"><span class="trunc">${esc(sub)}</span><span class="kp-why">${esc(why)}</span></span></div>`;
}
const krbMsg = (text, retry) => `<div class="kp-state kp-state-err">${icon('alert')}<span>${esc(text)}</span><button class="btn btn-sm" onclick="${esc(retry)}">${icon('refresh')}${esc(t('common.tryAgain'))}</button></div>`;
/** what the list says while the chosen playlist has no rows to draw: reading, or failed (Try again); '' once it has them */
function krbState() {
  const id = kPl(), L = KRB.list;
  if (!id) return '';
  if (L && L.id === id && L.error) return krbMsg(errText(L.error), 'krbReadList(' + JSON.stringify(id) + ')');
  if (krbBad() && !KRB.busy) return krbMsg(errText(KRB.err), 'krbRead(true)');
  if (!L || L.id !== id || L.busy || !KRB.tree) return `<div class="kp-state" role="status"><span class="spin"></span><span>${esc(t('krb.readingList'))}</span></div>`;
  if (!L.rows.length && !Q.trim()) return emptyHtml({ ico: 'disc', title: esc(t(id === KRB_NONE ? 'krb.emptyNone' : 'krb.empty')), acts: `<button class="btn btn-sm" onclick="kShowAll()">${esc(t('keys.st.showAll'))}</button>` });
  return '';
}
