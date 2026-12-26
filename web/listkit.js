/* Shared list parts, one copy for every page: the "Show" filter menu (showFilter), the line above a list
   (listCount), sortable headers and the Sort list (listSort), arrow keys and focus (listNav), selection with its
   bottom bar (listPick, selPaint). Loaded after shortcuts.js and before the pages.

   A factory is called once at a page file's top level and reads no strings, no PREFS and no DOM then: all of that
   is read when a method runs. A `label` / `tip` is a string key or a function that returns text; `id` is the page
   id, or `<page>.<list>` for a second list. The markup and the CSS classes are in app.css under "shared list
   parts". app.js calls kitAfterRender / kitSelEmpty from render, and kitLoc / kitRelocate to find the keyboard's
   place again (the names start with `kit`: `lk` is the Likes page's). */

'use strict';

const KIT_SHOWS = new Map();     // button id -> filter
const KIT_HEADS = new Map();     // header button id -> [sort, column]
const KIT_SORTS = new Map();     // select id -> sort
const KIT_NAVS = new Map();      // list id -> nav
const KIT_PICKS = new Map();     // list id -> pick

const kitDom = id => String(id).replace(/\./g, '-');
const kitText = x => typeof x === 'function' ? x() : t(x);
const kitDemo = () => typeof TOUR !== 'undefined' && !!TOUR && !!TOUR.demo;
const kitLower = s => s.replace(/\p{L}/u, c => c.toLocaleLowerCase(I18N.lang));   // the first letter, wherever it is
const kitOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const kitNoFocus = () => !document.activeElement || document.activeElement === document.body;

let KIT_COLL = null, KIT_COLL_LANG = '';
function kitCollator() {
  if (!KIT_COLL || KIT_COLL_LANG !== I18N.lang) {
    KIT_COLL_LANG = I18N.lang;
    KIT_COLL = new Intl.Collator(I18N.lang, { numeric: true, sensitivity: 'base' });
  }
  return KIT_COLL;
}

/* ---------- the "Show" menu ---------- */
function showFilter(def) {
  const bid = 'show-' + kitDom(def.id), pref = 'show.' + def.id;
  const options = def.groups.flatMap(g => g.options), known = new Set(options.map(o => o.id));
  let mem = null, fromRead = false;
  const offered = () => options.filter(o => !o.when || o.when());
  /** what the user chose: ids, or null while nothing was (the defaults) */
  const stored = () => {
    if (!def.keep) return mem;
    let v = PREFS[pref];
    if (Array.isArray(v)) return v;
    v = null;
    if (def.from && !fromRead && !kitDemo()) {   // an older setting, read once
      fromRead = true;
      const old = def.from();
      if (Array.isArray(old)) { v = old.filter(id => known.has(id)); setPref(pref, v); }
    }
    return v;
  };
  const chosen = () => stored() || def.defaults || [];
  const store = v => {
    if (kitDemo()) return;
    if (def.keep) setPref(pref, v); else mem = v;
  };
  const name = o => o.name ? kitText(o.name) : kitLower(kitText(o.label));

  const api = {
    id: def.id, bid, align: '',
    ids() {
      if (kitDemo()) return [];
      const on = new Set(chosen());
      return offered().filter(o => on.has(o.id)).map(o => o.id);
    },
    has: id => api.ids().includes(id),
    on: () => api.ids().length > 0,
    set(v) { store(v == null ? null : [...v].filter(id => known.has(id))); },
    toggle(id) {
      if (!known.has(id)) return;
      const v = chosen().slice(), i = v.indexOf(id);
      if (i >= 0) v.splice(i, 1); else v.push(id);
      // chosen in its own open menu: the menu stays, the focus stays on the item
      const m = typeof MENU !== 'undefined' && MENU && MENU._kitShow === api ? MENU : null;
      const list = m && m.querySelector(':scope > .menu-list'), top = list ? list.scrollTop : 0;
      store(v);
      def.changed();
      if (m) kitShowKeep(api, m, id, top);
    },
    clear() { store([]); def.changed(); },
    apply(rows) {
      const on = new Set(api.ids());
      if (!on.size) return rows;
      const groups = def.groups.map(g => g.options.filter(o => on.has(o.id))).filter(g => g.length);
      const ctx = def.ctx ? def.ctx() : {};
      return rows.filter(r => groups.every(g => g.some(o => o.test(r, ctx))));
    },
    counts() {
      const opts = offered(), ctx = def.ctx ? def.ctx() : {}, n = {};
      for (const o of opts) n[o.id] = 0;
      for (const r of def.rows()) for (const o of opts) if (o.test(r, ctx)) n[o.id]++;
      return n;
    },
    button({ compact = false, align = '' } = {}) {
      api.align = align;
      const ids = api.ids(), on = ids.length > 0;
      const value = on ? options.filter(o => ids.includes(o.id)).map(name).join(', ') : t('common.show.all');
      const full = t('common.show.btn', { names: value });
      const btn = `<button type="button" class="btn show-btn${on ? ' on' : ''}" id="${bid}" aria-haspopup="menu" aria-expanded="false" title="${esc(full)}" aria-label="${esc(full)}">${
        compact ? '' : icon('sliders')}<span class="show-tx">${esc(compact ? value : full)}</span>${icon('chevronDown')}</button>`;
      return compact ? `<div class="show-c"><span class="show-l">${esc(t('common.show.label'))}</span>${btn}</div>` : btn;
    },
    /** the items of the menu */
    items() {
      const on = new Set(api.ids()), n = api.counts();
      return offered().map(o => `<button type="button" class="menu-item show-it${on.has(o.id) ? ' checked' : ''}" role="menuitemcheckbox" aria-checked="${on.has(o.id)}" data-show="${esc(o.id)}" tabindex="-1"${
        o.tip ? ` title="${esc(kitText(o.tip))}"` : ''}><span class="show-ck" aria-hidden="true">${icon('check')}</span><span class="mi-tx">${esc(kitText(o.label))}</span><span class="n">${esc(I18N.num(n[o.id]))}</span></button>`).join('');
    },
  };
  KIT_SHOWS.set(bid, api);
  return api;
}

/** open the menu of a filter under its button; `how` 'first' / 'last': the keyboard asked, that item takes the focus.
 *  A second press of the button closes it (showPopover) */
function kitShowOpen(f, anchor, how) {
  const m = showPopover(anchor, f.items(), { cls: 'show-pop', align: f.align });
  if (!m) return null;
  m._kitShow = f;
  m.setAttribute('role', 'menu');
  m.setAttribute('aria-label', t('common.show.label'));
  m.addEventListener('click', e => {
    const it = e.target.closest('.show-it');
    if (!it) return;
    e.stopPropagation();
    f.toggle(it.dataset.show);
  });
  const its = [...m.querySelectorAll('.menu-item')];
  if (how && its.length) menuFocus(how === 'last' ? its[its.length - 1] : its[0]);
  return m;
}
/** after a choice made in the open menu `m`: open again where the redraw closed it (without the fade, the page
 *  stays where it is), else redraw its items in place. The focus goes back to the chosen item */
function kitShowKeep(f, m, id, top) {
  let layer = m;
  if (MENU === m) {
    m.querySelector(':scope > .menu-list').innerHTML = f.items();
  } else {
    const anchor = document.getElementById(f.bid);
    m.remove();   // the old one must not fade out over the new one
    if (!anchor || MENU || topOverlay()) return;
    layer = kitShowOpen(f, anchor, '');
    if (!layer) return;
    layer.style.transition = 'none';
    layer.classList.add('show');
  }
  const it = [...layer.querySelectorAll('.menu-item')].find(x => x.dataset.show === id);
  if (it) menuFocus(it);
  const list = layer.querySelector(':scope > .menu-list');
  if (list) list.scrollTop = top;
}

/* ---------- the line above a list ---------- */
/** '' when the whole list is on screen. `cap` > 0 and below `shown`: the list is cut to its first `cap` rows */
function listCount({ shown, total, unit = 'tracks', filter = null, pick = null, cap = 0, always = false }) {
  const on = !!filter && filter.on(), capped = cap > 0 && cap < shown, files = unit === 'files';
  if (!capped && !on && !always && shown === total) return '';
  const head = capped ? th(files ? 'common.count.firstFiles' : 'common.count.firstTracks', { cap: I18N.num(cap), n: I18N.num(shown) })
    : tnh(files ? 'common.count.files' : 'common.count.tracks', total, { shown: I18N.num(shown) });
  const n = pick ? pick.size : 0;
  const words = n ? ' · ' + esc(t('common.count.picked', { n: I18N.num(n) })) : '';
  // a listPick's number is filled in again by its paint(), so its place is there also while nothing is picked
  const picked = pick && pick.id ? `<span data-pick-n="${esc(pick.id)}">${words}</span>` : words;
  const clear = on ? ` <button type="button" class="btn btn-ghost btn-sm" id="${filter.bid}-clear">${esc(t('common.show.clear'))}</button>` : '';
  return `<p class="list-n" role="status">${head}${picked}${clear}</p>`;
}

/* ---------- sortable headers and the Sort list ---------- */
function listSort(def) {
  const sid = 'sort-' + kitDom(def.id), pref = 'sort.' + def.id, cols = def.cols;
  const has = c => !!c && kitOwn(cols, c);
  const first = c => cols[c].first || 'asc';
  const flip = d => d === 'asc' ? 'desc' : 'asc';
  /** the page's own order is a column of the table */
  const base = () => def.base && has(def.base.col) ? { col: def.base.col, dir: def.base.dir || first(def.base.col) } : null;
  const saved = () => {
    const v = PREFS[pref];
    return v && has(v.col) && (v.dir === 'asc' || v.dir === 'desc') ? v : null;
  };
  const state = () => saved() || base() || { col: '', dir: '' };
  const empty = v => v === null || v === undefined || v === '' || Number.isNaN(v);

  const api = {
    id: def.id,
    get col() { return state().col; },
    get dir() { return state().dir; },
    set(col, dir) {
      let v = null;
      if (has(col)) {
        v = { col, dir: dir === 'asc' || dir === 'desc' ? dir : first(col) };
        const b = base();
        if (b && b.col === v.col && b.dir === v.dir) v = null;
      }
      setPref(pref, v);
      def.changed();
    },
    /** first direction, the other one, the base. Where the base is this column: the base, the other one, the base */
    click(col) {
      if (!has(col)) return;
      const s = state(), b = base();
      if (s.col !== col) return api.set(col, first(col));
      if (b && b.col === col) return api.set(col, s.dir === b.dir ? flip(b.dir) : b.dir);
      if (s.dir === first(col)) return api.set(col, flip(s.dir));
      api.set('');
    },
    apply(rows) {
      const { col, dir } = state();
      if (!col) return rows;
      const c = cols[col], num = c.type === 'num';
      const some = [], none = [];
      for (let i = 0; i < rows.length; i++) {
        let v = c.get(rows[i]);
        if (num && !empty(v)) v = Number(v);
        if (empty(v)) none.push(rows[i]); else some.push({ v: num ? v : String(v), i });
      }
      const cmp = num ? (a, b) => (a < b ? -1 : a > b ? 1 : 0) : kitCollator().compare;
      const sign = dir === 'desc' ? -1 : 1;
      some.sort((a, b) => sign * cmp(a.v, b.v) || a.i - b.i);
      return some.map(x => rows[x.i]).concat(none);
    },
    head(col, { tag = '' } = {}) {
      const c = cols[col], s = state(), on = s.col === col, bid = `${sid}-${col}`;
      KIT_HEADS.set(bid, [api, col]);
      const cls = [c.cls, on ? 'sorted' : ''].filter(Boolean).join(' ');
      const attrs = (cls ? ` class="${cls}"` : '') + (on ? ` aria-sort="${s.dir === 'asc' ? 'ascending' : 'descending'}"` : '');
      const btn = `<button type="button" class="sort-b" id="${bid}">${esc(kitText(c.label))}${icon((on ? s.dir : first(col)) === 'asc' ? 'arrowUp' : 'arrowDown')}</button>`;
      return tag === 'th' ? `<th scope="col"${attrs}>${btn}</th>` : `<span role="columnheader"${attrs}>${btn}</span>`;
    },
    select() {
      const s = state(), label = def.base && def.base.label;
      const cur = label && !saved() ? '' : s.col ? s.col + ':' + s.dir : '';
      const opts = label ? [['', kitText(label)]] : [];
      for (const c of Object.keys(cols)) for (const d of ['asc', 'desc']) opts.push([`${c}:${d}`, t('common.sort.' + d, { name: kitText(cols[c].label) })]);
      return `<label class="sort-sel"><span>${esc(t('common.sort.label'))}</span><span class="select-wrap"><select id="${sid}">${
        opts.map(([v, text]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></span></label>`;
    },
  };
  KIT_SORTS.set(sid, api);
  return api;
}

/* ---------- arrow keys and focus ---------- */
/** the row (the outermost element with data-key) of `el` inside `root`, else null */
function kitRowOf(el, root) {
  let row = null;
  for (let x = el; x && x !== root; x = x.parentElement) if (x.getAttribute && x.getAttribute('data-key') !== null) row = x;
  return row;
}
/** the rows drawn inside `root`, in document order */
function kitRows(root) {
  return [...root.querySelectorAll('[data-key]')].filter(r => kitRowOf(r, root) === r);
}
const kitControls = row => [...row.querySelectorAll(FOCUSABLE)];
/** the current row (on) is the one in the Tab order, with its controls; in the others they are taken out */
function kitTabs(row, on) {
  for (const c of kitControls(row)) {
    if (!on) {
      if (c.getAttribute('data-kit-tab') === null) c.setAttribute('data-kit-tab', c.getAttribute('tabindex') || '');
      c.setAttribute('tabindex', '-1');
    } else if (c.getAttribute('data-kit-tab') !== null) {
      const was = c.getAttribute('data-kit-tab');
      if (was) c.setAttribute('tabindex', was); else c.removeAttribute('tabindex');
      c.removeAttribute('data-kit-tab');
    }
  }
  row.setAttribute('tabindex', on ? '0' : '-1');
}
/** what scrolls around a row */
function kitScroller(el) {
  for (let x = el.parentElement; x; x = x.parentElement) {
    if (typeof getComputedStyle === 'function' && /(auto|scroll)/.test(getComputedStyle(x).overflowY)) return x;
  }
  return null;
}
/** the row is on screen, at least in part */
function kitSeen(row) {
  if (!row.getBoundingClientRect) return true;
  const box = kitScroller(row), r = row.getBoundingClientRect();
  const v = box && box.getBoundingClientRect ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  return r.bottom > v.top && r.top < v.bottom;
}

function listNav(def) {
  let cur = '', curAt = 0, tabRow = null;
  const rootEl = () => document.querySelector(def.root);
  const find = (root, key) => kitRows(root).find(r => r.getAttribute('data-key') === key) || null;
  /** `row` is the current one now */
  const current = row => {
    const key = row.getAttribute('data-key');
    if (key !== cur) { cur = key; curAt = Math.max(0, def.keys().indexOf(key)); }
    if (tabRow === row && row.getAttribute('tabindex') === '0') return;
    if (tabRow && tabRow !== row && tabRow.isConnected) kitTabs(tabRow, false);
    kitTabs(row, true);
    tabRow = row;
  };

  const api = {
    id: def.id, page: String(def.id).split('.')[0], def,
    held: null,   // where the keyboard is in this list, while it is: what a repaint of the rows gives it back
    get cur() { return cur; },
    attrs: key => `data-key="${esc(key)}" tabindex="${String(key) === cur ? 0 : -1}"`,
    root: rootEl,
    current,
    /** where `el` is in the list: its row's key and place, and which of the row's controls it is */
    loc(el) {
      const root = rootEl();
      if (!root || !el || el === root || !root.contains(el)) return null;
      const row = kitRowOf(el, root);
      if (!row) return null;
      const key = row.getAttribute('data-key');
      return { list: def.id, key, index: def.keys().indexOf(key), control: el === row ? -1 : kitControls(row).indexOf(el), seen: kitSeen(row) };
    },
    /** the element now at `loc`: the same row and control, or those of the row now at its place. `reveal`: draw the row first */
    restore(loc, reveal) {
      let root = rootEl();
      const keys = def.keys();
      if (!root || !keys.length) return null;
      let i = keys.indexOf(loc.key);
      if (i < 0) i = Math.max(0, Math.min(loc.index, keys.length - 1));
      const key = keys[i];
      let row = find(root, key);
      if (!row && reveal && def.reveal) { def.reveal(key, i); root = rootEl(); row = root && find(root, key); }
      if (!row) return null;
      current(row);
      curAt = i;
      return loc.control >= 0 ? kitControls(row)[loc.control] || row : row;
    },
    sync() {
      const root = rootEl();
      if (!root) return;
      const keys = def.keys();
      let at = keys.indexOf(cur);
      if (at < 0) { at = Math.max(0, Math.min(curAt, keys.length - 1)); cur = keys.length ? keys[at] : ''; }
      curAt = at;
      const rows = kitRows(root), tab = rows.find(r => r.getAttribute('data-key') === cur) || rows[0];
      for (const r of rows) kitTabs(r, r === tab);
      tabRow = tab || null;
      if (def.pick) def.pick.paint();
      if (api.held && kitNoFocus() && !topOverlay()) {
        const x = api.restore(api.held, false);
        if (x) x.focus({ preventScroll: true });
      }
    },
    keep(paint) {
      api.held = api.loc(document.activeElement) || api.held;   // before the paint: the page changes its keys there
      paint();
      api.sync();
    },
    focus(key) {
      const keys = def.keys(), i = keys.indexOf(key);
      let root = rootEl();
      if (i < 0 || !root) return false;
      let row = find(root, key);
      if (!row && def.reveal) { def.reveal(key, i); root = rootEl(); row = root && find(root, key); }
      if (!row) return false;
      current(row);
      curAt = i;
      row.focus({ preventScroll: true });
      if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
      return true;
    },
  };
  KIT_NAVS.set(def.id, api);
  return api;
}

/** the current page's list `el` is in and its row, else null. Lists of other pages share a root (#page-body):
 *  one of them must not take the rows drawn there now, which have their own keys */
function kitNavAt(el) {
  for (const nav of KIT_NAVS.values()) {
    if (typeof PAGE !== 'undefined' && nav.page !== PAGE) continue;
    const root = nav.root();
    if (!root || root === el || !root.contains(el)) continue;
    const row = kitRowOf(el, root);
    if (row) return { nav, row };
  }
  return null;
}
/** for app.js: the keyboard's place inside a list (layerLoc) and the element there after a redraw (relocate) */
function kitLoc(el) {
  if (!el || !KIT_NAVS.size) return null;
  const hit = kitNavAt(el);
  return hit ? hit.nav.loc(el) : null;
}
/** the element, document.body when the row is out of view and not drawn (the list must not jump to it), null when unknown */
function kitRelocate(loc) {
  const nav = loc && KIT_NAVS.get(loc.list);
  if (!nav) return null;
  const x = nav.restore(loc, loc.seen);
  if (x) return x;
  if (loc.seen || !nav.def.keys().length) return null;
  nav.held = loc;
  return document.body;
}

/** rows a page of the keyboard moves by */
function kitScreenful(row) {
  const box = kitScroller(row), h = (box && box.clientHeight) || window.innerHeight || 600;
  return Math.max(1, Math.floor((h - 34) / (row.offsetHeight || 60)));
}
const KIT_MOVES = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'];
/** the one key handler of every listNav. ← → stay the player's, Space too (and a button's own) */
function kitNavKey(e) {
  if (!KIT_NAVS.size || (!KIT_MOVES.includes(e.key) && e.key !== 'Enter')) return;
  if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
  if (topOverlay() || MENU || (typeof TOUR !== 'undefined' && TOUR) || (typeof GUIDE !== 'undefined' && GUIDE)) return;
  const el = e.target, tag = el && el.tagName;
  if (!el || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable || (tag === 'INPUT' && !/^(checkbox|button|submit)$/.test(el.type))) return;
  let hit = kitNavAt(el), from = hit && hit.row.getAttribute('data-key');
  if (!hit && (el === document.body || el === document.documentElement) && e.key !== 'Enter') {
    // the focused row was scrolled out of the drawn part of a windowed list: the keys go on from it
    const nav = [...KIT_NAVS.values()].find(n => n.held && n.page === PAGE && n.root());
    if (nav) { hit = { nav, row: null }; from = nav.held.key; }
  }
  if (!hit) return;
  const { nav, row } = hit, def = nav.def;
  if (e.key === 'Enter') {
    if (el !== row || e.shiftKey || !def.enter) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) def.enter(from);   // a held Enter enters once
    return;
  }
  const arrow = e.key === 'ArrowUp' || e.key === 'ArrowDown';
  if (e.shiftKey && !(arrow && def.pick)) return;
  if (arrow && el.getAttribute && el.getAttribute('aria-haspopup') === 'menu') return;   // the button opens its menu
  const keys = def.keys(), i = keys.indexOf(from);
  if (!keys.length) return;
  e.preventDefault(); e.stopPropagation();
  const step = e.key === 'PageUp' || e.key === 'PageDown' ? (row ? kitScreenful(row) : 10) : 1;
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1
    : i < 0 ? Math.max(0, Math.min(nav.held ? nav.held.index : 0, keys.length - 1))
    : Math.max(0, Math.min(keys.length - 1, i + (e.key === 'ArrowUp' || e.key === 'PageUp' ? -step : step)));
  if (e.shiftKey) def.pick.extend(i < 0 ? keys[to] : from, keys[to]);
  nav.focus(keys[to]);
}

/* ---------- selection ---------- */
function listPick(def) {
  const picked = new Set();
  let anchor = null, ext = null;   // where a Shift click starts from; the running Shift+arrow selection
  const visible = () => def.keys().filter(k => picked.has(k));
  const changed = () => { api.paint(); if (def.changed) def.changed(); };

  const api = {
    id: def.id, unit: def.unit,
    list: visible,
    get size() { return picked.size ? visible().length : 0; },
    get hidden() { return picked.size - api.size; },
    has: k => picked.has(k),
    toggle(k) { if (!picked.delete(k)) picked.add(k); anchor = k; ext = null; changed(); },
    set(keys) { picked.clear(); for (const k of keys) picked.add(k); anchor = null; ext = null; changed(); },
    clear() { picked.clear(); anchor = null; ext = null; changed(); },
    click(k, on, shift) {
      let range = [k];
      if (shift && anchor !== null) {
        const keys = def.keys(), a = keys.indexOf(anchor), b = keys.indexOf(k);
        if (a >= 0 && b >= 0) range = keys.slice(Math.min(a, b), Math.max(a, b) + 1);
      }
      for (const x of range) if (on) picked.add(x); else picked.delete(x);
      anchor = k; ext = null;
      changed();
    },
    /** Shift+arrows from the row `from` to the row `to`: what was picked before, and every row from the start of the run to `to` */
    extend(from, to) {
      if (!ext || ext.at !== from) ext = { start: from, before: new Set(picked), at: from };
      const keys = def.keys(), a = keys.indexOf(ext.start), b = keys.indexOf(to);
      if (a < 0 || b < 0) return;
      picked.clear();
      for (const k of ext.before) picked.add(k);
      for (const k of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) picked.add(k);
      ext.at = to; anchor = ext.start;
      changed();
    },
    all() {
      const keys = def.keys(), every = keys.length > 0 && keys.every(k => picked.has(k));
      for (const k of keys) if (every) picked.delete(k); else picked.add(k);
      anchor = null; ext = null;
      changed();
    },
    prune(live) {
      const has = live instanceof Set ? live : new Set(live);
      let gone = 0;
      for (const k of picked) if (!has.has(k)) { picked.delete(k); gone++; }
      if (gone) api.paint();
    },
    head() {
      const keys = def.keys(), every = keys.length > 0 && keys.every(k => picked.has(k));
      return `<input type="checkbox" class="pick-ck" id="pick-${kitDom(def.id)}-all" data-pick="${esc(def.id)}" aria-label="${esc(t('common.sel.all'))}"${every ? ' checked' : ''}>`;
    },
    box(key, name) {
      return `<input type="checkbox" class="pick-ck" data-pick="${esc(def.id)}" data-pick-key="${esc(key)}" aria-label="${esc(t('common.sel.one', { name }))}"${picked.has(key) ? ' checked' : ''}>`;
    },
    bar(actionsHtml) {
      if (!picked.size) return '';
      const files = def.unit === 'files', n = api.size, hidden = picked.size - n;
      return `<div class="sel-bar" role="region" aria-label="${esc(t(files ? 'common.sel.regionFiles' : 'common.sel.regionTracks'))}"><b role="status">${
        esc(tn(files ? 'common.sel.files' : 'common.sel.tracks', n))}</b>${hidden ? `<span class="faint">${esc(t('common.sel.hidden', { n: I18N.num(hidden) }))}</span>` : ''}${
        n ? actionsHtml : ''}<button type="button" class="btn btn-ghost btn-sm" data-pick-clear="${esc(def.id)}">${esc(t('common.show.clear'))}</button></div>`;
    },
    paint() {
      if (typeof document === 'undefined') return;
      const boxes = document.querySelectorAll(`.pick-ck[data-pick="${def.id}"]`);
      for (const b of boxes) {
        const key = b.getAttribute('data-pick-key');
        if (key === null) {
          const keys = def.keys();
          let n = 0;
          for (const k of keys) if (picked.has(k)) n++;
          b.checked = n > 0 && n === keys.length;
          b.indeterminate = n > 0 && n < keys.length;
          continue;
        }
        const on = picked.has(key), row = b.closest('[data-key], .tr, tr');
        b.checked = on;
        if (row) { row.classList.toggle('picked', on); row.setAttribute('aria-selected', String(on)); }
      }
      const lines = document.querySelectorAll(`[data-pick-n="${def.id}"]`);
      if (lines.length) {
        const n = api.size;
        for (const x of lines) x.textContent = n ? ' · ' + t('common.count.picked', { n: I18N.num(n) }) : '';
      }
      selPaint();
    },
  };
  KIT_PICKS.set(def.id, api);
  return api;
}

/* ---------- the selection bar's place, under the page body ---------- */
/** nothing there (the pages render leaves early for) */
function kitSelEmpty() {
  const host = document.getElementById('sel-host');
  if (!host) return;
  host.innerHTML = ''; host._html = ''; host.hidden = true;
  document.body.classList.remove('has-selbar');
}
/** the current page's selbar() drawn again, without a render */
function selPaint() {
  const host = document.getElementById('sel-host');
  if (!host) return;
  const page = typeof PAGES !== 'undefined' ? PAGES[PAGE] : null;
  const html = (page && page.selbar && page.selbar()) || '';
  if ((host._html || '') !== html) {
    const act = document.activeElement;
    const at = act && host.contains(act) ? kitControls(host).indexOf(act) : -1;
    host.innerHTML = html; host._html = html;
    if (at >= 0) { const x = kitControls(host)[at]; if (x) x.focus({ preventScroll: true }); }
  }
  host.hidden = !html;
  document.body.classList.toggle('has-selbar', !!html);
}
/** for app.js, after a page's after(): the picked rows of the new markup, and the bar */
function kitAfterRender() {
  for (const p of KIT_PICKS.values()) if (document.querySelector(`.pick-ck[data-pick="${p.id}"]`)) p.paint();
  selPaint();
}

/* ---------- one listener of each kind for every list ---------- */
function kitClick(e) {
  const el = e.target;
  if (!el || !el.closest) return;
  const nav = KIT_NAVS.size ? kitNavAt(el) : null;
  if (nav) nav.nav.current(nav.row);
  const box = el.closest('.pick-ck');
  if (box) {
    const pick = KIT_PICKS.get(box.getAttribute('data-pick'));
    if (!pick) return;
    const key = box.getAttribute('data-pick-key');
    if (key === null) pick.all(); else pick.click(key, box.checked, e.shiftKey);
    return;
  }
  const b = el.closest('button');
  if (!b) return;
  const show = KIT_SHOWS.get(b.id);
  if (show) return void kitShowOpen(show, b, layerHow());
  if (b.id && b.id.endsWith('-clear')) {
    const f = KIT_SHOWS.get(b.id.slice(0, -'-clear'.length));
    if (f) {
      f.clear();   // the line, and this button with it, is gone now
      const next = kitNoFocus() && document.getElementById(f.bid);
      if (next) next.focus({ preventScroll: true });
      return;
    }
  }
  const head = KIT_HEADS.get(b.id);
  if (head) return void head[0].click(head[1]);
  const clear = b.getAttribute('data-pick-clear');
  const pick = clear !== null ? KIT_PICKS.get(clear) : null;
  if (pick) {
    pick.clear();
    if (!kitNoFocus()) return;
    const all = document.querySelector(`#pick-${kitDom(pick.id)}-all`), list = [...KIT_NAVS.values()].find(n => n.def.pick === pick);
    if (all) all.focus({ preventScroll: true }); else if (list) list.focus(list.cur);
  }
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('click', kitClick);
  document.addEventListener('change', e => {
    const sort = e.target && KIT_SORTS.get(e.target.id);
    if (!sort) return;
    const [col, dir] = e.target.value.split(':');
    sort.set(col, dir);
  });
  document.addEventListener('keydown', kitNavKey, true);
  // where the keyboard is: a list keeps it while the focus is in it, and forgets it when it goes elsewhere
  const moved = e => {
    if (!KIT_NAVS.size) return;
    const hit = e.target && e.target.closest ? kitNavAt(e.target) : null;
    for (const nav of KIT_NAVS.values()) if (!hit || nav !== hit.nav) nav.held = null;
    if (hit) { hit.nav.current(hit.row); hit.nav.held = hit.nav.loc(e.target); }
  };
  document.addEventListener('focusin', moved);
  document.addEventListener('mousedown', moved, true);
}

/* the player's and the selection bar's heights, for what has to stay above them (app.css, player.css) */
if (typeof ResizeObserver !== 'undefined' && typeof document !== 'undefined') {
  const sizes = new ResizeObserver(entries => {
    for (const x of entries) {
      const h = x.target.offsetHeight;
      // the player's height stays while it is hidden: nothing uses it then
      if (h) document.documentElement.style.setProperty(x.target.id === 'player' ? '--player-h' : '--sel-h', h + 'px');
    }
  });
  for (const id of ['player', 'sel-host']) { const el = document.getElementById(id); if (el) sizes.observe(el); }
}
