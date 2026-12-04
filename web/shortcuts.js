/* Keyboard shortcuts: every key the app lets you change, its default, the keys you chose (PREFS.keys,
   only those that differ), matching a keydown, showing a key, and the editor that Settings opens
   (a piano for the note letters, then a list of actions).

   A key is a combo string: 'Ctrl+Alt+Shift+Meta+KeyL' (the modifiers it has, in that order, then the
   physical key, KeyboardEvent.code), so Alt+L is the same key on every OS and keyboard layout. Any
   modifier may be in a key, Cmd and Ctrl too, except the combos the app's menu and text editing
   need (KB_SYSTEM: Cmd+Q, Cmd+C …, with Ctrl off a Mac). What a key shows is the letter the
   layout puts on it.

   Hot cues A–H and the memory cue have a delete modifier each (type 'mod', e.g. 'Shift' or
   'Ctrl+Alt'; any of Ctrl, Alt, Shift, Cmd): held with the cue's key it deletes (hot.0 = 1 and
   Shift: Shift+1 deletes hot cue A). Those delete combos (kbDerived) take part in clashes too.

   Where a key works (ctx): 'all' anywhere, 'dc' on Discover and while its bar is up, 'piano' on
   Track analysis' Key tab, 'cue' on Track analysis (both tabs; on the Key tab the piano's keys come
   first). Two keys clash when their places overlap, unless both have the same `share` (Space plays /
   pauses whichever player has the track). A clash is never kept: a key another action has swaps
   with it, and what can't be swapped is refused. Elsewhere keys are read through kbIs(e, id),
   kbFind(e, prefix), kbNote(e), kbHot(e), kbMem(e), kbText(id) and kbKbd(id); a dictionary text
   names one as {k_<group>_<name>}, e.g. {k_cue_loop} (i18n.js fills it in). */

const KB_DEF = [
  { g: 'player', id: 'player.toggle', k: 'Space', ctx: 'all', share: 'toggle' },
  { g: 'player', id: 'player.back', k: 'ArrowLeft', ctx: 'all', share: 'back' },
  { g: 'player', id: 'player.fwd', k: 'ArrowRight', ctx: 'all', share: 'fwd' },
  { g: 'player', id: 'queue.prev', k: 'Alt+ArrowLeft', ctx: 'all' },
  { g: 'player', id: 'queue.next', k: 'Alt+ArrowRight', ctx: 'all' },
  { g: 'player', id: 'queue.menu', k: 'Alt+ArrowUp', ctx: 'all' },
  { g: 'app', id: 'app.search', k: 'Slash', ctx: 'all' },
  { g: 'app', id: 'app.guide', k: 'Shift+Slash', ctx: 'all' },
  { g: 'dc', id: 'dc.toggle', k: 'Space', ctx: 'dc', share: 'toggle' },
  { g: 'dc', id: 'dc.back', k: 'ArrowLeft', ctx: 'dc', share: 'back' },
  { g: 'dc', id: 'dc.fwd', k: 'ArrowRight', ctx: 'dc', share: 'fwd' },
  { g: 'dc', id: 'dc.next', k: 'KeyN', ctx: 'dc' },
  { g: 'dc', id: 'dc.prev', k: 'KeyP', ctx: 'dc' },
  { g: 'dc', id: 'dc.add', k: 'KeyA', ctx: 'dc' },
  { g: 'dc', id: 'dc.like', k: 'KeyL', ctx: 'dc' },
  { g: 'piano', id: 'piano.octDown', k: 'KeyZ', ctx: 'piano' },
  { g: 'piano', id: 'piano.octUp', k: 'KeyX', ctx: 'piano' },
  { g: 'piano', id: 'piano.sustain', k: 'Tab', ctx: 'piano' },
  { g: 'piano', id: 'piano.drone', k: 'KeyQ', ctx: 'piano' },
  { g: 'piano', id: 'piano.rootPrev', k: 'BracketLeft', ctx: 'piano' },
  { g: 'piano', id: 'piano.rootNext', k: 'BracketRight', ctx: 'piano' },
  { g: 'piano', id: 'piano.rootLast', k: 'Enter', ctx: 'piano' },
  { g: 'piano', id: 'piano.mark', k: 'KeyM', ctx: 'piano' },
  { g: 'piano', id: 'piano.dur', k: 'Digit1', ctx: 'piano' },
  { g: 'piano', id: 'piano.moll', k: 'Digit2', ctx: 'piano' },
  // hot cues A–H, each its own key, and the modifier that, held with it, deletes it
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n, i) => ({ g: 'hot', id: 'hot.' + i, k: 'Alt+Digit' + n, ctx: 'cue' })),
  { g: 'hot', id: 'mod.hotDel', k: 'Shift', ctx: 'cue', mod: true },
  { g: 'hot', id: 'cue.memory', k: 'Alt+KeyM', ctx: 'cue' },
  { g: 'hot', id: 'mod.memDel', k: 'Shift', ctx: 'cue', mod: true },
  { g: 'cue', id: 'cue.jumpBack', k: 'Shift+ArrowLeft', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpFwd', k: 'Shift+ArrowRight', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpMore', k: 'Shift+ArrowUp', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpLess', k: 'Shift+ArrowDown', ctx: 'cue' },
  { g: 'cue', id: 'cue.loop', k: 'Alt+KeyL', ctx: 'cue' },
  { g: 'cue', id: 'cue.loopLess', k: 'Alt+BracketLeft', ctx: 'cue' },
  { g: 'cue', id: 'cue.loopMore', k: 'Alt+BracketRight', ctx: 'cue' },
  { g: 'cue', id: 'cue.quant', k: 'Alt+KeyQ', ctx: 'cue' },
  { g: 'cue', id: 'cue.tap', k: 'Alt+KeyT', ctx: 'cue' },
  { g: 'cue', id: 'cue.metro', k: 'Alt+KeyK', ctx: 'cue' },
  { g: 'cue', id: 'cue.zoomOut', k: 'Alt+Minus', ctx: 'cue' },
  { g: 'cue', id: 'cue.zoomIn', k: 'Alt+Equal', ctx: 'cue' },
  // the piano's notes, C up to the F above it: a key alone, no modifiers
  ...['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon', 'Quote']
    .map((k, i) => ({ g: 'note', id: 'note.' + i, k, ctx: 'piano' })),
];
/* keys that stay as they are, and no shortcut may take: SoundCloud's own previous / next on Discover (Shift+← →) */
const KB_FIXED = [{ k: 'Shift+ArrowLeft', ctx: 'dc', what: 'sc' }, { k: 'Shift+ArrowRight', ctx: 'dc', what: 'sc' }];
const KB_MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
/* what stays the app's and the system's, with Cmd on a Mac and Ctrl elsewhere: quit, close, undo /
   redo, cut / copy / paste / select all, Cmd+Tab, Cmd+Space, Cmd+`. The menu's other keys (Cmd+M
   minimise, Cmd+H hide, Cmd+R reload, zoom, full screen, developer tools) may be taken: main.ts
   then stops registering that menu item's key (kbTell sends `taken`) */
const KB_SYSTEM = ['KeyQ', 'KeyW', 'KeyZ', 'KeyY', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'Tab', 'Space', 'Backquote'];
/** a key the menu or the system keeps (any key with the primary modifier and only Shift / Alt more) */
function kbSystem(c) {
  const p = c.split('+'), code = p.pop(), prim = /Mac/i.test(navigator.platform || '') ? 'Meta' : 'Ctrl';
  return p.includes(prim) && KB_SYSTEM.includes(code);
}
const KB_BY_ID = Object.fromEntries(KB_DEF.map(d => [d.id, d]));
const KB_MODS = new Set(['ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'Fn', 'OSLeft', 'OSRight']);
const KB = { map: null, layout: null };

/** the key of an action: yours or the default */
function kbGet(id) {
  if (!KB.map) {
    const mine = (typeof PREFS === 'object' && PREFS && PREFS.keys) || {};
    KB.map = Object.fromEntries(KB_DEF.map(d => [d.id, typeof mine[d.id] === 'string' && mine[d.id] ? mine[d.id] : d.k]));
  }
  return KB.map[id] || '';
}
/** the combo a keydown makes, or '' (a modifier on its own) */
function kbCombo(e) {
  if (!e.code || KB_MODS.has(e.code)) return '';
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.metaKey ? 'Meta+' : '') + e.code;
}
/** a combo with more modifiers held: 'Alt+Digit1' with 'Shift' → 'Alt+Shift+Digit1' */
function kbWithMods(c, mods) {
  const p = c.split('+'), code = p.pop(), have = new Set([...p, ...String(mods || '').split('+').filter(Boolean)]);
  return [...KB_MOD_ORDER.filter(m => have.has(m)), code].join('+');
}
/** the delete combos: each hot cue's key and the memory cue's key with their delete modifier */
function kbDerived(map) {
  const g = id => (map || KB.map || (kbGet(''), KB.map))[id];
  return [...[...Array(8).keys()].map(i => ({ id: 'hotDel.' + i, c: kbWithMods(g('hot.' + i), g('mod.hotDel')), ctx: 'cue', of: 'hot.' + i })),
    { id: 'memDel', c: kbWithMods(g('cue.memory'), g('mod.memDel')), ctx: 'cue', of: 'cue.memory' }];
}
/** a hot cue key: { slot, del } or null */
function kbHot(e) {
  const c = kbCombo(e); if (!c) return null;
  for (let i = 0; i < 8; i++) if (kbGet('hot.' + i) === c) return { slot: i, del: false };
  const d = kbDerived().find(x => x.id.startsWith('hotDel.') && x.c === c);
  return d ? { slot: +d.id.slice(7), del: true } : null;
}
/** the memory cue key: 'set', 'del' or '' */
function kbMem(e) {
  const c = kbCombo(e); if (!c) return '';
  if (c === kbGet('cue.memory')) return 'set';
  return kbDerived().find(x => x.id === 'memDel').c === c ? 'del' : '';
}
const kbIs = (e, id) => { const c = kbCombo(e); return !!c && c === kbGet(id); };
/** the action of a keydown among those whose id starts with `pre` ('dc.', 'cue.', …), or '' */
function kbFind(e, pre) { return kbFindCombo(kbCombo(e), pre); }
function kbFindCombo(c, pre) {
  if (!c) return '';
  const d = KB_DEF.find(x => x.id.startsWith(pre) && kbGet(x.id) === c);
  return d ? d.id : '';
}
/** the piano note (0 = C … 17 = the F above) a keydown plays, or -1 */
function kbNote(e) {
  const c = kbCombo(e); if (!c) return -1;
  for (let i = 0; i < 18; i++) if (kbGet('note.' + i) === c) return i;
  return -1;
}
/** the combos Discover's keys use, for the SoundCloud page (main.ts forwards them from there) */
const kbDiscoverCombos = () => KB_DEF.filter(d => d.g === 'dc').map(d => kbGet(d.id));

/* ---------- showing a key ---------- */
const KB_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Minus: '−', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`', IntlBackslash: '§', Tab: 'Tab', Enter: 'Enter',
  Backspace: '⌫', Delete: 'Del', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', Insert: 'Ins' };
/** the keyboard layout's letters (Chromium knows them): the key under Z shows as Y on a German keyboard */
function kbLoadLayout() {
  try {
    if (navigator.keyboard && navigator.keyboard.getLayoutMap)
      navigator.keyboard.getLayoutMap().then(m => { KB.layout = m; }).catch(() => {});
  } catch {}
}
function kbKeyName(code) {
  if (code === 'Space') return t('shortcuts.space');
  if (/^(Arrow\w+|Minus|Equal|Tab|Enter|Backspace|Delete|Home|End|PageUp|PageDown|Insert)$/.test(code)) return KB_NAMES[code];
  const l = KB.layout && KB.layout.get(code);
  if (l && l.trim()) return l.toUpperCase();
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
  if ((m = /^Digit(\d)$/.exec(code))) return m[1];
  if ((m = /^Numpad(.+)$/.exec(code))) return 'Num ' + m[1];
  return KB_NAMES[code] || code;
}
/** a modifier as this computer's keyboard names it (Option and Cmd on a Mac) */
const KB_MAC = /Mac/i.test(navigator.platform || navigator.userAgent || ''), KB_WIN = /Win/i.test(navigator.platform || '');
const kbModName = m => m === 'Meta' ? (KB_MAC ? 'Cmd' : KB_WIN ? 'Win' : 'Super') : m === 'Alt' ? (KB_MAC ? 'Option' : 'Alt') : m;
/** 'Alt+L' */
function kbComboText(c) {
  if (!c) return '';
  const p = c.split('+'), code = p.pop();
  return [...p.map(kbModName), kbKeyName(code)].join('+');
}
const kbText = id => KB_BY_ID[id] && KB_BY_ID[id].mod ? kbGet(id).split('+').map(kbModName).join('+') : kbComboText(kbGet(id));
/** <kbd>Alt</kbd>+<kbd>L</kbd>: each part on its own key cap, a plus between (reads "Alt+L" as plain text) */
const KB_PLUS = '<span class="kb-plus">+</span>';
const kbComboKbd = c => c ? `<span class="kb-combo">${c.split('+').map((x, i, a) => `<kbd>${esc(i === a.length - 1 ? kbKeyName(x) : kbModName(x))}</kbd>`).join(KB_PLUS)}</span>` : '';
/** a delete modifier's caps: <kbd>Shift</kbd> */
const kbModKbd = mods => String(mods || '').split('+').filter(Boolean).map(m => `<kbd>${esc(kbModName(m))}</kbd>`).join(KB_PLUS);
const kbKbd = id => kbComboKbd(kbGet(id));

/* ---------- changing a key ---------- */
const kbOverlap = (a, b) => a === 'all' || b === 'all' || a === b;
/** every combo the keys make with this map: each action's own (not the modifiers) and the delete combos */
const kbCombos = map => [...KB_DEF.filter(d => !d.mod).map(d => ({ id: d.id, c: map[d.id], ctx: d.ctx, share: d.share })), ...kbDerived(map)];
/** the first two that clash with this map ([a, b], a involving `id` when one does), or null */
function kbConflict(map, id) {
  const all = kbCombos(map), hit = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.c === b.c && kbOverlap(a.ctx, b.ctx) && !(a.share && a.share === b.share)) hit.push([a, b]);
  }
  const mine = x => x.id === id || x.of === id || (id && id.startsWith('mod.') && x.id.startsWith(id === 'mod.hotDel' ? 'hotDel.' : 'memDel'));
  const p = hit.find(([a, b]) => mine(a) || mine(b)) || hit[0];
  if (!p) return null;
  return mine(p[1]) && !mine(p[0]) ? [p[1], p[0]] : p;
}
/** why a combo can't be this action's key ('none': not a key at all), '' when it can */
function kbRefuse(d, c) {
  if (!c || c === 'Escape' || /\+Escape$/.test(c)) return 'none';
  // a note: a letter, digit or punctuation key, on its own
  if (kbSystem(c)) return 'system';
  if (d.g === 'note' && !/^(Key[A-Z]|Digit\d|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote|BracketLeft|BracketRight|Minus|Equal|IntlBackslash)$/.test(c)) return 'noteKey';
  const f = KB_FIXED.find(x => x.k === c && kbOverlap(x.ctx, d.ctx));
  return f ? 'fixed.' + f.what : '';
}
/** set an action's key (or a delete modifier). A key another action has swaps with it when that one
 *  can take the old key and nothing else clashes then. Returns { swapped: id } or { clash: [a, b] };
 *  with `ask`, a swap is not made but returned as { ask: { map, other, key, old } } to be confirmed */
function kbSet(id, c, ask) {
  const d = KB_BY_ID[id], old = kbGet(id);
  if (!d || c === old) return {};
  const map = Object.assign({}, KB.map, { [id]: c });
  // a delete modifier the key already holds deletes nothing (Shift+1 with Shift)
  const self = m => kbDerived(m).find(x => KB_BY_ID[x.of] && x.c === m[x.of]);
  const sys = kbDerived(map).find(x => kbSystem(x.c));
  if (sys) return { system: sys };
  const clash = kbConflict(map, id);
  if (!clash) { const s = self(map); if (s) return { same: s }; kbSave(map); return {}; }
  const [a, b] = clash;
  if (a.id === id && KB_BY_ID[b.id] && !KB_BY_ID[b.id].mod && !kbRefuse(KB_BY_ID[b.id], old)) {
    const swap = Object.assign({}, map, { [b.id]: old });
    if (!kbConflict(swap, id) && !self(swap)) {
      if (ask) return { ask: { map: swap, other: b.id, key: c, old } };   // the editor asks first
      kbSave(swap); return { swapped: b.id };
    }
  }
  return { clash };
}
function kbSave(map) {
  KB.map = map;
  const mine = {};
  for (const d of KB_DEF) if (map[d.id] && map[d.id] !== d.k) mine[d.id] = map[d.id];
  setPref('keys', mine);
  kbTell();
}
/** back to the defaults; whatever clashes with them then goes back too */
function kbReset(ids) {
  kbGet('');
  const map = Object.assign({}, KB.map);
  for (const id of ids) map[id] = KB_BY_ID[id].k;
  for (let n = 0, p; n < 200 && (p = kbConflict(map)); n++) {
    const back = [p[0], p[1]].map(x => x.of || x.id).find(id => map[id] !== KB_BY_ID[id].k);
    if (!back) break;
    map[back] = KB_BY_ID[back].k;
  }
  if (kbConflict(map)) for (const d of KB_DEF) map[d.id] = d.k;
  kbSave(map);
}
const kbChanged = () => KB_DEF.filter(d => kbGet(d.id) !== d.k);
/** the SoundCloud page learns Discover's keys (at start and after a change) */
function kbTell() {
  if (typeof APP === 'object' && APP && APP.sc)
    fetch('/api/sc/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: kbDiscoverCombos(), taken: kbCombos(KB.map || (kbGet(''), KB.map)).map(x => x.c).filter(c => /(^|\+)(Ctrl|Meta)\+/.test(c)) }) }).catch(() => {});
}

/* ---------- the editor (Settings › Keyboard shortcuts) ---------- */
const KB_GROUPS = ['player', 'app', 'dc', 'hot', 'piano', 'cue'];
let KBE = null;   // the open editor: { dlg, done, wait: the action waiting for its key, msg }

function kbSettingsCard() {
  const n = kbChanged().length;
  return stCard('keyboard', 'blue', esc(t('shortcuts.title')), th('shortcuts.text'),
    `<button class="btn btn-sm" onclick="openShortcuts()">${icon('keyboard')}${esc(t('shortcuts.open'))}</button>
     ${n ? `<span class="faint">${esc(tn('shortcuts.nChanged', n))}</span>` : ''}`);
}
function openShortcuts() {
  if (KBE) return;
  kbLoadLayout();
  modal((dlg, done) => {
    KBE = { dlg, done, wait: '', msg: '' };
    dlg.classList.add('kb-dlg');
    window.addEventListener('keydown', kbCapture, true);
    kbRender();
  }, { wide: true }).then(() => {
    window.removeEventListener('keydown', kbCapture, true);
    KBE = null;
    render();
  });
}
/** while a key is awaited, the next one is the answer: nothing else in the app sees it */
function kbCapture(e) {
  if (KBE && KBE.ask) {   // the swap question: Enter swaps, Esc cancels it (not the editor)
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); kbAnswer(e.key === 'Enter'); }
    return;
  }
  if (!KBE || !KBE.wait) return;
  if (KB_MODS.has(e.code)) return;   // Alt or Shift held down: the key still comes
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (e.key === 'Escape') { KBE.wait = ''; KBE.msg = ''; return kbRender(); }
  const id = KBE.wait, c = kbCombo(e), why = kbRefuse(KB_BY_ID[id], c);
  if (why) { KBE.msg = why === 'none' ? '' : t('shortcuts.why.' + why, { key: kbComboText(c) }); return kbRender(); }
  kbApply(id, c);
}
/** set a key or a modifier from the editor and say what happened */
function kbApply(id, c) {
  const r = kbSet(id, c, true);
  if (r.ask) { KBE.ask = Object.assign({ id }, r.ask); KBE.msg = ''; return kbRender(); }
  if (r.system) { KBE.msg = t('shortcuts.why.systemDel', { key: kbComboText(r.system.c), what: kbLabel(r.system.id) }); return kbRender(); }
  if (r.same) { KBE.msg = t('shortcuts.why.same', { key: kbComboText(r.same.c), what: kbLabel(r.same.id) }); return kbRender(); }
  if (r.clash) {
    const [a, b] = r.clash;
    KBE.msg = t('shortcuts.why.clash', { key: kbComboText(a.c), a: kbLabel(a.id), b: kbLabel(b.id) });
    return kbRender();
  }
  KBE.wait = '';
  KBE.msg = r.swapped ? t('shortcuts.swapped', { a: kbLabel(id), b: kbLabel(r.swapped), key: kbText(r.swapped) }) : '';
  kbRender(id);
}
/** the swap question answered: yes saves the swapped keys */
function kbAnswer(yes) {
  const a = KBE.ask; KBE.ask = null; KBE.wait = '';
  if (yes) { kbSave(a.map); KBE.msg = t('shortcuts.swapped', { a: kbLabel(a.id), b: kbLabel(a.other), key: kbText(a.other) }); }
  else KBE.msg = '';
  kbRender(yes ? a.id : '');
}
/** a delete modifier's chip clicked: that modifier on or off (one at least stays) */
function kbToggleMod(id, m) {
  const have = new Set(kbGet(id).split('+').filter(Boolean));
  have.has(m) ? have.delete(m) : have.add(m);
  if (!have.size) { KBE.msg = t('shortcuts.why.modEmpty'); return kbRender(); }
  kbApply(id, KB_MOD_ORDER.filter(x => have.has(x)).join('+'));
}
const KB_NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const kbNoteName = i => KB_NOTE[i % 12] + (i >= 12 ? '′' : '');
const KB_HOT = 'ABCDEFGH';
function kbLabel(id) {
  if (id.startsWith('note.')) return t('shortcuts.note', { note: kbNoteName(+id.slice(5)) });
  if (id.startsWith('hot.')) return t('shortcuts.act.hot', { l: KB_HOT[+id.slice(4)] });
  if (id.startsWith('hotDel.')) return t('shortcuts.act.hotDel', { l: KB_HOT[+id.slice(7)] });
  if (id === 'memDel') return t('shortcuts.act.memDel');
  return t('shortcuts.act.' + id);
}
const kbIsChanged = id => kbGet(id) !== KB_BY_ID[id].k;
function kbKeyBtn(id) {
  const on = KBE && KBE.wait === id;
  return `<button class="kb-key${on ? ' wait' : ''}${kbIsChanged(id) ? ' changed' : ''}" data-id="${id}" aria-label="${esc(kbLabel(id) + ': ' + kbText(id))}" title="${esc(t('shortcuts.clickTip'))}">${
    on ? `<span class="kb-press">${esc(t('shortcuts.press'))}</span>` : kbKbd(id)}</button>`;
}
/** the piano's 18 keys (C … the F above), each with its letter: click one, then press its new letter */
function kbPianoHtml() {
  const black = [1, 3, 6, 8, 10, 13, 15], whites = [...Array(18).keys()].filter(i => !black.includes(i));
  const w = 100 / whites.length;
  const key = (i, cls, style) => {
    const id = 'note.' + i, on = KBE && KBE.wait === id;
    return `<button class="kb-pk ${cls}${on ? ' wait' : ''}${kbIsChanged(id) ? ' changed' : ''}" style="${style}" data-id="${id}" title="${esc(t('shortcuts.clickTip'))}" aria-label="${esc(kbLabel(id) + ': ' + kbText(id))}">`
      + `<b>${on ? '?' : esc(kbText(id))}</b><small>${esc(kbNoteName(i))}</small></button>`;
  };
  return `<div class="kb-piano">${whites.map((i, n) => key(i, 'w', `left:${n * w}%;width:${w}%`)).join('')}${
    black.map(i => key(i, 'b', `left:${(whites.indexOf(i - 1) + 1) * w - w * 0.32}%;width:${w * 0.64}%`)).join('')}</div>`;
}
/** a delete modifier: four chips (Ctrl, Alt / Option, Shift, Cmd), and what it makes with the first key */
function kbModRow(d, reset) {
  const have = new Set(kbGet(d.id).split('+')), first = d.id === 'mod.hotDel' ? 'hotDel.0' : 'memDel';
  const ex = kbDerived().find(x => x.id === first);
  const what = kbLabel(ex.of);
  return `<dt class="kb-modrow">${esc(t('shortcuts.mod.' + d.id.slice(4)))}<small class="kb-ex">${th('shortcuts.modEx', { key: I18N.raw(kbComboKbd(ex.c)), what: what.charAt(0).toLowerCase() + what.slice(1) })}</small></dt>
    <dd class="kb-modrow"><span class="kb-mods" role="group" aria-label="${esc(t('shortcuts.mod.' + d.id.slice(4)))}">${KB_MOD_ORDER.map(m =>
      `<button class="kb-mod${have.has(m) ? ' on' : ''}" data-mod="${d.id}" data-m="${m}" aria-pressed="${have.has(m)}">${esc(kbModName(m))}</button>`).join('')}</span>${reset(d.id)}</dd>`;
}
/** the swap question, over the editor: what the key does now, and what that action gets instead */
function kbAskHtml(a) {
  const mod = KB_BY_ID[a.id].mod, key = mod ? kbModKbd(a.key) : kbComboKbd(a.key);
  return `<div class="kb-ask-ov"><div class="kb-ask" role="alertdialog" aria-modal="true" aria-labelledby="kb-ask-h">
    <h4 id="kb-ask-h">${esc(t('shortcuts.ask.title'))}</h4>
    <p>${th('shortcuts.ask.now', { key: I18N.raw(key), b: kbLabel(a.other) })}</p>
    <p>${th('shortcuts.ask.then', { a: kbLabel(a.id), key: I18N.raw(key), b: kbLabel(a.other), old: I18N.raw(kbComboKbd(a.old)) })}</p>
    <div class="kb-ask-foot"><button class="btn" data-ask="0">${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-ask="1">${esc(t('shortcuts.ask.swap'))}</button></div>
  </div></div>`;
}
function kbRender(flash) {
  if (!KBE) return;
  const dlg = KBE.dlg, old = dlg.querySelector('.dlg-body'), scroll = old ? old.scrollTop : 0;
  const reset = id => kbIsChanged(id)
    ? `<button class="btn btn-sm btn-ghost btn-icon kb-undo" data-reset="${id}" title="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}" aria-label="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}">${icon('undo')}</button>` : '';
  const groups = KB_GROUPS.map(g => `<section class="kb-group"><h4>${esc(t('shortcuts.group.' + g))}</h4><dl>${
    KB_DEF.filter(d => d.g === g).map(d => d.mod ? kbModRow(d, reset) : `<dt>${esc(kbLabel(d.id))}</dt><dd>${kbKeyBtn(d.id)}${reset(d.id)}</dd>`).join('')}</dl>${
    g === 'dc' ? `<p class="faint kb-fixed">${th('shortcuts.fixed.' + g)}</p>` : g === 'hot' ? `<p class="faint kb-fixed">${esc(t('shortcuts.modHint'))}</p>` : ''}</section>`).join('');
  const notesChanged = KB_DEF.some(d => d.g === 'note' && kbIsChanged(d.id));
  dlg.innerHTML = `<div class="dlg-head"><h3>${esc(t('shortcuts.title'))}</h3><div class="sub">${th('shortcuts.sub')}</div></div>
    <div class="dlg-body kb-body">
      <section class="kb-group kb-notes"><div class="kb-notes-head"><h4>${esc(t('shortcuts.group.note'))}</h4>${
        notesChanged ? `<button class="btn btn-sm btn-ghost" data-reset-notes="1">${icon('undo')}${esc(t('shortcuts.resetNotes'))}</button>` : ''}</div>
        <p class="faint">${esc(t('shortcuts.noteHint'))}</p>${kbPianoHtml()}</section>
      <div class="kb-cols">${groups}</div>
    </div>
    <div class="dlg-foot">${KBE.msg ? `<div class="kb-msg" role="status">${icon('info')}<span>${esc(KBE.msg)}</span></div>` : ''}<span class="spacer"></span>
      <button class="btn" data-reset-all="1"${kbChanged().length ? '' : ' disabled'}>${icon('undo')}${esc(t('shortcuts.resetAll'))}</button>
      <button class="btn btn-primary" data-close="1">${esc(t('common.done'))}</button></div>${KBE.ask ? kbAskHtml(KBE.ask) : ''}`;
  const body = dlg.querySelector('.dlg-body'); if (body) body.scrollTop = scroll;
  dlg.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { KBE.wait = KBE.wait === b.dataset.id ? '' : b.dataset.id; KBE.msg = ''; kbRender(); });
  dlg.querySelectorAll('[data-mod]').forEach(b => b.onclick = () => { KBE.wait = ''; KBE.msg = ''; kbToggleMod(b.dataset.mod, b.dataset.m); });
  dlg.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => { kbReset([b.dataset.reset]); KBE.msg = ''; kbRender(); });
  const rn = dlg.querySelector('[data-reset-notes]');
  if (rn) rn.onclick = () => { kbReset(KB_DEF.filter(d => d.g === 'note').map(d => d.id)); KBE.msg = ''; kbRender(); };
  dlg.querySelector('[data-reset-all]').onclick = () => { kbReset(KB_DEF.map(d => d.id)); KBE.msg = ''; kbRender(); };
  dlg.querySelector('[data-close]').onclick = () => KBE.done(null);
  dlg.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => kbAnswer(b.dataset.ask === '1'));
  if (KBE.ask) { const y = dlg.querySelector('[data-ask="1"]'); if (y) y.focus({ preventScroll: true }); return; }
  const w = KBE.wait && dlg.querySelector(`[data-id="${KBE.wait}"]`);
  if (w) w.focus({ preventScroll: true });
  else if (flash) { const f = dlg.querySelector(`[data-id="${flash}"]`); if (f) { f.focus({ preventScroll: true }); f.classList.add('flash'); } }
}
