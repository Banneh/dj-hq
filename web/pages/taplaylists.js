/* Track analysis: the rekordbox playlists panel (loaded after pages/keys.js, which calls the hooks below).
   Beside the deck: a playlist to choose from the rekordbox library, its tracks in rekordbox's order, and a
   click on a track that is a file of the collection opens it in the deck, as a row of the list does (kpSelect).
   A track that is not a collection file stays in the list, dimmed, with the reason, and cannot be opened.
   The panel is there only while rekordbox's library can be read (KEYS.rb.on, the page's own sign of it) and
   draws nothing, not even an empty column, otherwise. Read only: POST /api/rblib (src/rblibrary.ts, the same
   route as the rekordbox page), nothing is written. The panel folds (a button; the choice and the playlist
   are kept in localStorage): beside the deck it leaves a thin rail, under the narrow layouts a bar. */

const TAP_PANEL = 'djhq.keys.rbpanel', TAP_PL = 'djhq.keys.rbpl';
const TAP_WIDE = 836;    // the work area's width (px) from which the panel is open until folded (below it a bar, in one column)
const TAP_CAP = 600;     // tracks drawn of one playlist
/** why a read can't show a panel at all: there is no library to read (the page already says rekordbox is off) */
const TAP_ABSENT = ['rb_db_missing', 'rb_driver_missing'];
const tapGet = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const tapPut = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* not kept */ } };
/** tree: the last answer of {op: 'tree'}; pls: its playlists in tree order, each with the folders above it;
 *  list: the chosen playlist's tracks ({ id, rows } | { id, busy } | { id, error }); stale: read the tree again */
const TAP = { tree: null, pls: [], err: null, busy: false, stale: true, sel: tapGet(TAP_PL), list: null, lseq: 0, keep: null, paths: null, pathsOf: null };

const taOn = () => !!(KEYS && !KEYS.error && KEYS.rb && KEYS.rb.on);
/** the panel is drawn: rekordbox can be read here and the library answered (or failed in a way worth showing) */
const taShown = () => taOn() && (!!TAP.tree || (!!TAP.err && !TAP_ABSENT.includes(TAP.err.code)));
/** open: what the user chose last; without a choice, open where the work area has room for a third column */
function taOpen() {
  const v = tapGet(TAP_PANEL);
  if (v) return v === 'open';
  const b = document.getElementById('page-body');
  if (!b) return false;
  const cs = getComputedStyle(b);   // the container query measures the content box, as this does
  return b.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) >= TAP_WIDE;
}
/** the classes of the page's work area (`.ka`): the panel is there, open or folded */
const taCls = () => taShown() ? ' has-rb ' + (taOpen() ? 'rb-open' : 'rb-shut') : '';
/** the collection files the page lists, by path */
function taPaths() {
  if (TAP.pathsOf !== KEYS.files) { TAP.pathsOf = KEYS.files; TAP.paths = new Set(KEYS.files.map(f => f.path)); }
  return TAP.paths;
}
/** the playlists of a tree in its order, each with the names of the folders above it (an intelligent playlist has no
 *  tracks to list: rekordbox works those out, so they are left out) */
function taPlaylists(nodes) {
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

/* ---------- reading ---------- */
async function taRead(manual) {
  if (TAP.busy || !taOn()) return;
  TAP.busy = true; TAP.stale = false;
  try {
    const got = await api('/api/rblib', { op: 'tree' });
    TAP.tree = got; TAP.err = null; TAP.pls = taPlaylists(got.nodes);
    if (TAP.sel && !TAP.pls.some(p => p.id === TAP.sel)) { TAP.sel = ''; TAP.list = null; tapPut(TAP_PL, ''); }
  } catch (e) {
    if (!TAP.tree) TAP.err = e; else if (manual) toast(errText(e), true);
  }
  TAP.busy = false;
  taPaint();
  if (TAP.tree && TAP.sel) await taReadList(TAP.sel, true);
}
async function taReadList(id, quiet) {
  const seq = ++TAP.lseq;
  if (!quiet || !TAP.list || TAP.list.id !== id) { TAP.list = { id, busy: true }; taPaint(); }
  let got;
  try { got = await api('/api/rblib', { op: 'list', id }); } catch (e) { got = { id, error: e }; }
  if (seq !== TAP.lseq) return;   // another playlist was chosen meanwhile: only the newest answer is drawn
  TAP.list = got.error ? { id, error: got.error } : { id, rows: got.rows };
  taPaint();
}
function taPick(id) {
  TAP.sel = id; tapPut(TAP_PL, id);
  if (id) return taReadList(id);
  TAP.lseq++; TAP.list = null; taPaint();
}
function taToggle() {
  tapPut(TAP_PANEL, taOpen() ? 'shut' : 'open');
  taPaint('ka-rb-tog');
}

/* ---------- drawing ---------- */
function taRow(r, entry) {
  const name = r.title || (r.file && r.file.disp) || '';
  const ok = !!(r.file && taPaths().has(r.file.path));
  const sub = r.artist || '';
  if (!ok) {
    const why = t(r.file || r.exists ? 'tapl.notIn' : 'tapl.gone'), tip = t(r.file || r.exists ? 'tapl.notInTip' : 'tapl.goneTip');
    return `<div class="ta-row off" role="option" aria-selected="false" aria-disabled="true" title="${esc(name + (sub ? ' - ' + sub : '') + '\n' + tip)}">
      <b class="ta-rt trunc">${esc(name)}</b>
      <span class="ta-rs"><span class="trunc">${esc(sub)}</span><span class="ta-why">${esc(why)}</span></span></div>`;
  }
  const on = r.file.path === KSEL, key = r.key_show || r.key || '';
  const meta = (r.bpm > 0 ? `<span class="ta-k tnum">${esc(I18N.num(r.bpm))}</span>` : '') + (key ? `<span class="ta-k">${esc(key)}</span>` : '');
  return `<button class="ta-row${on ? ' on' : ''}" role="option" aria-selected="${on}" tabindex="${entry ? 0 : -1}" data-path="${esc(r.file.path)}" onclick="taPlay(this.dataset.path)" title="${esc(name + (sub ? ' - ' + sub : '') + '\n' + t(on ? 'tapl.loaded' : 'tapl.openTip'))}">
    <b class="ta-rt trunc">${esc(name)}</b>
    <span class="ta-rs"><span class="trunc">${esc(sub)}</span><span class="ta-keys">${meta}</span></span></button>`;
}
function taTracks() {
  const L = TAP.list;
  if (!TAP.sel) return `<p class="ta-hint faint">${esc(t('tapl.pick'))}</p>`;
  if (!L || L.busy) return `<div class="ta-state" role="status"><span class="spin"></span><span>${esc(t('tapl.reading'))}</span></div>`;
  if (L.error) return `<div class="ta-state ta-err">${icon('alert')}<span>${esc(errText(L.error))}</span><button class="btn btn-sm" onclick="taReadList(${esc(JSON.stringify(TAP.sel))})">${icon('refresh')}${esc(t('common.tryAgain'))}</button></div>`;
  if (!L.rows.length) return `<p class="ta-hint faint">${esc(t('tapl.empty'))}</p>`;
  const shown = L.rows.slice(0, TAP_CAP);
  const first = shown.find(r => r.file && taPaths().has(r.file.path) && r.file.path === KSEL) || shown.find(r => r.file && taPaths().has(r.file.path));
  const rows = shown.map(r => taRow(r, !!first && r.file === first.file)).join('');
  const more = L.rows.length > TAP_CAP ? `<p class="ta-hint faint">${esc(t('tapl.more', { n: I18N.num(TAP_CAP) }))}</p>` : '';
  return `<div class="ta-list" id="ka-rb-list" role="listbox" aria-label="${esc(t('tapl.tracks'))}">${rows}</div>${more}`;
}
function taSummary() {
  const L = TAP.list;
  if (!TAP.sel || !L || !L.rows) return '';
  const have = L.rows.filter(r => r.file && taPaths().has(r.file.path)).length;
  return `<p class="ta-sum faint">${esc(tn('tapl.summary', L.rows.length, { m: I18N.num(have) }))}</p>`;
}
function taSelect() {
  const opts = TAP.pls.map(p => {
    const label = (p.trail.length ? p.trail.join(' / ') + ' / ' : '') + p.name + (p.n == null ? '' : ' (' + I18N.num(p.n) + ')');
    return `<option value="${esc(p.id)}"${p.id === TAP.sel ? ' selected' : ''}>${esc(label)}</option>`;
  }).join('');
  return `<div class="select-wrap ta-sel"><select id="ka-rb-sel" aria-label="${esc(t('tapl.choose'))}" onchange="taPick(this.value)">
    <option value=""${TAP.sel ? '' : ' selected'}>${esc(t('tapl.none'))}</option>${opts}</select></div>`;
}
function taBody() {
  if (!TAP.tree) {
    return `<div class="ta-state ta-err">${icon('alert')}<span>${esc(errText(TAP.err))}</span><button class="btn btn-sm" onclick="taRead(true)">${icon('refresh')}${esc(t('common.tryAgain'))}</button></div>`;
  }
  if (!TAP.pls.length) return `<p class="ta-hint faint">${esc(t('tapl.noPlaylists'))}</p>`;
  return taSelect() + taSummary() + taTracks();
}
/** the panel's markup: the page's body() puts it in the work area beside the list; '' when it has no place */
function taHtml() {
  const el = document.getElementById('ka-rb-list');
  if (el) TAP.keep = { list: el.scrollTop, path: document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.path || '' : '', sel: TAP.sel };
  if (!taShown()) return '';
  const open = taOpen(), label = t(open ? 'tapl.hide' : 'tapl.show');
  return `<aside class="ka-rb ${open ? 'rb-open' : 'rb-shut'}" id="ka-rb" aria-label="${esc(t('tapl.title'))}">
    <div class="ka-rb-h">
      <button class="btn btn-sm btn-ghost btn-icon ka-rb-tog" id="ka-rb-tog" onclick="taToggle()" aria-expanded="${open}" aria-controls="ka-rb-body" title="${esc(label)}" aria-label="${esc(label)}">${icon('chevronDown')}</button>
      <span class="ka-rb-ttl">${icon('disc')}<span class="trunc">${esc(t('tapl.title'))}</span></span>
      <button class="btn btn-sm btn-ghost btn-icon ka-rb-re" onclick="taRead(true)" ${TAP.busy ? 'disabled' : ''} title="${esc(t('tapl.readAgain'))}" aria-label="${esc(t('tapl.readAgain'))}">${TAP.busy ? '<span class="spin ib-scanning"></span>' : icon('refresh')}</button>
    </div>
    <div class="ka-rb-body" id="ka-rb-body">${taBody()}</div></aside>`;
}
/** after the page's body is in: what a redraw keeps (the list's scroll and the focused track), the read the panel waits for */
function taAfter() {
  taKeep();
  const l = document.getElementById('ka-rb-list');
  if (l) l.onkeydown = taKey;
  if (taOn() && !TAP.busy && (TAP.stale || (!TAP.tree && !TAP.err))) taRead();
}
function taKeep() {
  const k = TAP.keep; TAP.keep = null;
  const l = document.getElementById('ka-rb-list');
  if (!k || !l) return;
  if (k.sel === TAP.sel) l.scrollTop = k.list;
  else { const on = l.querySelector('.ta-row.on'); if (on) taInView(on); }
  if (k.path) { const r = [...l.querySelectorAll('button.ta-row')].find(x => x.dataset.path === k.path); if (r) { taEntry(r); r.focus({ preventScroll: true }); } }
}
/** the panel alone drawn again (a list came, the fold was pressed); focus goes back to `focus` (an id) or the track it was on */
function taPaint(focus) {
  if (PAGE !== 'keys') return;
  const el = document.getElementById('ka-rb');
  if (!!el !== taShown() || !document.getElementById('ka')) { render(); return; }
  if (!el) return;
  const fe = document.activeElement, was = fe && el.contains(fe) ? (fe.id || '') : '';
  const tmp = document.createElement('div');
  tmp.innerHTML = taHtml();
  const next = tmp.firstElementChild;
  el.replaceWith(next);
  const ka = document.getElementById('ka');
  ka.classList.toggle('rb-open', taOpen()); ka.classList.toggle('rb-shut', !taOpen());
  taAfter();   // puts back the list's scroll and focus that taHtml kept
  const f = document.getElementById(focus || was);
  if (f) f.focus({ preventScroll: true });
}

/* ---------- the tracks ---------- */
/** open a track of the playlist in the deck, as a row of the page's own list does */
function taPlay(p) {
  if (!KEYS || !KEYS.files.some(f => f.path === p)) return;
  kpSelect(p);
}
/** the loaded track marked in the panel (kpSelect calls it for every file chosen, whatever it was chosen from) */
function taMark() {
  const l = document.getElementById('ka-rb-list');
  if (!l) return;
  l.querySelectorAll('button.ta-row').forEach(el => { const on = el.dataset.path === KSEL; el.classList.toggle('on', on); el.setAttribute('aria-selected', String(on)); });
}
const taEntry = row => document.querySelectorAll('#ka-rb-list button.ta-row').forEach(el => el.tabIndex = el === row ? 0 : -1);
/** a track into the list's view: only the list scrolls, never the page */
function taInView(row) {
  const list = row.closest('.ta-list'), r = row.getBoundingClientRect(), l = list.getBoundingClientRect();
  if (r.top < l.top) list.scrollTop -= l.top - r.top; else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
}
/** the list's keys: up and down, Home and End move the focus over the tracks that can be opened, Enter and Space open one */
function taKey(e) {
  const row = e.target.closest && e.target.closest('button.ta-row');
  if (!row || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  const rows = [...this.querySelectorAll('button.ta-row')], i = rows.indexOf(row);
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation();
    // a button presses itself when Space comes up: once is enough (a second press would pause what just started)
    if (e.key === ' ') row.addEventListener('keyup', u => { if (u.key === ' ') { u.preventDefault(); u.stopPropagation(); } }, { once: true });
    if (!e.repeat) taPlay(row.dataset.path);
    return;
  }
  if (e.shiftKey) return;   // Shift with the arrows: the cue keys
  const to = e.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : e.key === 'ArrowUp' ? Math.max(0, i - 1)
    : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1;
  if (to < 0) return;
  e.preventDefault(); e.stopPropagation();
  const r = rows[to]; taEntry(r); r.focus({ preventScroll: true }); taInView(r);
}
/** the page is shown (again): the library is read again, quietly */
function taShow() { TAP.stale = true; }
