/* Keyboard shortcuts: every key the app lets you change, its default, the keys you chose (PREFS.keys,
   only those that differ), matching a keydown, showing a key, and the editor that Settings opens
   (a piano for the note letters, then a list of actions).

   A key is a combo string: 'Mod+Ctrl+Alt+Shift+Meta+KeyL' (the modifiers it has, in that order, then
   the physical key, KeyboardEvent.code), so Alt+L is the same key on every keyboard layout. Mod is
   the primary modifier, Cmd on a Mac and Ctrl on Windows, which makes your keys one set for every
   computer (they are shared between computers): ⌘K on a Mac is Ctrl+K on Windows. Ctrl and Meta are
   the physical keys that are not the primary one there: Control on a Mac, the Windows key on Windows
   (a Mac's Control+K is 'Ctrl+KeyK', which Windows reads as its Ctrl+K).
   A keydown is read as its physical keys (kbCombo: 'Ctrl+Alt+Shift+Meta+KeyL', also what main.ts
   and the SoundCloud page get); kbPrim is the one place that knows which key Mod is, kbPhys turns a
   stored key into the combo it makes on a system and kbNeutral turns a pressed one into a stored
   one. DJ HQ 3.7 and older stored the physical modifiers ('Meta+KeyM' for Cmd+M on a Mac):
   src/shortcuts.ts rewrites such a set once, at start, and marks it ("$v": 2); either form matches
   the same keys on the computer that saved it.

   Any modifier may be in a key, except with the combos the app's menu and text editing need
   (KB_SYSTEM: Mod+Q, Mod+C …). What a key shows is the letter the layout puts on it. A key that a
   system keeps for itself (KB_OS: Alt+F4 on Windows, Control+← on a Mac …), or that is
   another action's key on some system, is marked in the editor and still taken (kbWarnings).

   Hot cues A–H and the memory cue have a delete modifier each (type 'mod', e.g. 'Shift' or
   'Mod+Alt'; any of Mod, Ctrl, Alt, Shift, Meta): held with the cue's key it deletes (hot.0 = 1 and
   Shift: Shift+1 deletes hot cue A). Those delete combos (kbDerived) take part in clashes too.

   Where a key works (ctx): 'all' anywhere, 'dc' on Discover and while its bar is up, 'piano' on
   Track analysis' Key tab, 'cue' on Track analysis (both tabs; on the Key tab the piano's keys come
   first), 'rbl' on the rekordbox page, 'sb' on the Set builder. Two keys clash when their places overlap, unless both have the same `share` (Space plays /
   pauses whichever player has the track). A clash is never kept: a key another action has swaps
   with it, and what can't be swapped is refused. An action added after you could have taken its
   default key is marked `late`: where a key you saved is that default, yours stays and the new action
   has no key ('') until you choose one or free that key. Elsewhere keys are read through kbIs(e, id),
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
  // the sidebar's pages (app.js NAV, pageKey), opened by their keys
  ...[['new', 'Digit1'], ['discover', 'Digit2'], ['likes', 'Digit3'], ['missing', 'Digit4'], ['proposals', 'Digit5'], ['inbox', 'Digit6'], ['all', 'Digit7'], ['have', 'Digit8'],
    ['collection', 'Digit9'], ['keys', 'Digit0'], ['rblib', 'KeyR'], ['setbuilder', 'KeyB'], ['prepare', 'KeyP']]
    .map(([id, code]) => ({ g: 'page', id: 'page.' + id, k: 'Mod+Alt+' + code, ctx: 'all', late: true })),
  { g: 'dc', id: 'dc.toggle', k: 'Space', ctx: 'dc', share: 'toggle' },
  { g: 'dc', id: 'dc.back', k: 'ArrowLeft', ctx: 'dc', share: 'back' },
  { g: 'dc', id: 'dc.fwd', k: 'ArrowRight', ctx: 'dc', share: 'fwd' },
  { g: 'dc', id: 'dc.next', k: 'KeyN', ctx: 'dc' },
  { g: 'dc', id: 'dc.prev', k: 'KeyP', ctx: 'dc' },
  { g: 'dc', id: 'dc.add', k: 'KeyA', ctx: 'dc' },
  { g: 'dc', id: 'dc.remove', k: 'Shift+KeyA', ctx: 'dc', late: true },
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
  // memory cue 1 to 10 (in time order) called at once, like CALL; Mod+Q / W / Y are the system's (kbSystem), so those three sit on Alt+Shift
  { g: 'hot', id: 'cue.mem1', k: 'Alt+Shift+KeyQ', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem2', k: 'Alt+Shift+KeyW', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem3', k: 'Mod+KeyE', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem4', k: 'Mod+KeyR', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem5', k: 'Mod+KeyT', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem6', k: 'Alt+Shift+KeyY', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem7', k: 'Mod+KeyU', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem8', k: 'Mod+KeyI', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem9', k: 'Mod+KeyO', ctx: 'cue', late: true },
  { g: 'hot', id: 'cue.mem10', k: 'Mod+KeyP', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.jumpBack', k: 'Shift+ArrowLeft', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpFwd', k: 'Shift+ArrowRight', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpMore', k: 'Shift+ArrowUp', ctx: 'cue' },
  { g: 'cue', id: 'cue.jumpLess', k: 'Shift+ArrowDown', ctx: 'cue' },
  { g: 'cue', id: 'cue.loop', k: 'Alt+KeyL', ctx: 'cue' },
  // a loop of 4, 8, 16, 32 beats at once (the same key again exits it, another size resizes the loop in play): Control on every system, as stored ('Ctrl', not Mod)
  ...[4, 8, 16, 32].map((n, i) => ({ g: 'cue', id: 'cue.loop' + n, k: 'Ctrl+Digit' + (i + 1), ctx: 'cue', late: true })),
  { g: 'cue', id: 'cue.loopLess', k: 'Alt+BracketLeft', ctx: 'cue' },
  { g: 'cue', id: 'cue.loopMore', k: 'Alt+BracketRight', ctx: 'cue' },
  { g: 'cue', id: 'cue.reloop', k: 'Alt+KeyR', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.cuePoint', k: 'Alt+KeyC', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.callPrev', k: 'Alt+Comma', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.callNext', k: 'Alt+Period', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.quant', k: 'Alt+KeyQ', ctx: 'cue' },
  { g: 'cue', id: 'cue.tap', k: 'Alt+KeyT', ctx: 'cue' },
  { g: 'cue', id: 'cue.metro', k: 'Alt+KeyK', ctx: 'cue' },
  { g: 'cue', id: 'cue.suggest', k: 'Alt+KeyS', ctx: 'cue' },
  { g: 'cue', id: 'cue.save', k: 'Mod+KeyS', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.addAll', k: 'Alt+Shift+KeyS', ctx: 'cue', late: true },
  { g: 'cue', id: 'cue.zoomOut', k: 'Alt+Minus', ctx: 'cue' },
  { g: 'cue', id: 'cue.zoomIn', k: 'Alt+Equal', ctx: 'cue' },
  // the rekordbox page's playlist tracks (pages/rblib.js): the selection into the chosen playlist, and up and down in it
  { g: 'rbl', id: 'rbl.add', k: 'Alt+Shift+ArrowRight', ctx: 'rbl', late: true },
  { g: 'rbl', id: 'rbl.remove', k: 'Alt+Shift+ArrowLeft', ctx: 'rbl', late: true },
  { g: 'rbl', id: 'rbl.up', k: 'Alt+Shift+ArrowUp', ctx: 'rbl', late: true },
  { g: 'rbl', id: 'rbl.down', k: 'Alt+Shift+ArrowDown', ctx: 'rbl', late: true },
  // the Set builder (pages/setbuilder.js sbKeydown): the chosen slot, its hints heard one after another, the decks
  { g: 'sb', id: 'sb.slotPrev', k: 'ArrowUp', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.slotNext', k: 'ArrowDown', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.hintPrev', k: 'Shift+ArrowUp', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.hintNext', k: 'Shift+ArrowDown', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.hintMain', k: 'Enter', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.hintAlt', k: 'Shift+Enter', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.listen', k: 'KeyL', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.preview', k: 'KeyT', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.slotUp', k: 'Alt+Shift+ArrowUp', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.slotDown', k: 'Alt+Shift+ArrowDown', ctx: 'sb', late: true },
  { g: 'sb', id: 'sb.slotRemove', k: 'Backspace', ctx: 'sb', late: true },
  // the piano's notes, C up to the F above it: a key alone, no modifiers
  ...['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon', 'Quote']
    .map((k, i) => ({ g: 'note', id: 'note.' + i, k, ctx: 'piano' })),
];
/* keys that stay as they are, and no shortcut may take: SoundCloud's own previous / next on Discover (Shift+← →) */
const KB_FIXED = [{ k: 'Shift+ArrowLeft', ctx: 'dc', what: 'sc' }, { k: 'Shift+ArrowRight', ctx: 'dc', what: 'sc' }];

/* ---------- Mod: one set of keys for every system ---------- */
/** the systems one set of keys works on (process.platform's names) */
const KB_OSES = ['darwin', 'win32'];
/** the system a browser runs on, from its navigator: 'darwin' or 'win32' (any other system's
 *  keyboard is read as Windows reads it: Ctrl first) */
function kbPlatformOf(nav) {
  const p = String((nav && ((nav.userAgentData && nav.userAgentData.platform) || nav.platform || nav.userAgent)) || '');
  return /mac/i.test(p) ? 'darwin' : 'win32';
}
/** this computer's system */
const KB_PLAT = kbPlatformOf(typeof navigator === 'object' ? navigator : null);
/** the physical modifier Mod is on a system: Cmd (Meta) on a Mac, Ctrl elsewhere. The one place that knows */
const kbPrim = (plat = KB_PLAT) => plat === 'darwin' ? 'Meta' : 'Ctrl';
/** a stored key's modifiers, in this order */
const KB_MOD_ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'];
/** a keydown's modifiers (kbCombo), in this order; also the order a key shows them in */
const KB_PHYS_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
/** PREFS.keys["$v"]: the set's format, 2 = with Mod (src/shortcuts.ts) */
const KB_FORMAT_FIELD = '$v', KB_FORMAT = 2;
/** a key's parts: { mods, code }; code is '' in a delete modifier (modifiers only) */
function kbParse(c) {
  const p = String(c || '').split('+').filter(Boolean);
  const code = p.length && !KB_MOD_ORDER.includes(p[p.length - 1]) ? p.pop() : '';
  return { mods: p, code };
}
/** modifiers in an order (one it doesn't know after them, as it came: such a key never matches), then the key */
function kbJoin(mods, code, order) {
  const have = [...new Set(mods)];
  return [...order.filter(m => have.includes(m)), ...have.filter(m => !order.includes(m)), ...(code ? [code] : [])].join('+');
}
/** the combo a stored key makes on a system: 'Mod+KeyK' is 'Meta+KeyK' on a Mac, 'Ctrl+KeyK' elsewhere */
function kbPhys(c, plat = KB_PLAT) {
  if (!c) return '';
  const { mods, code } = kbParse(c), prim = kbPrim(plat);
  return kbJoin(mods.map(m => m === 'Mod' ? prim : m), code, KB_PHYS_ORDER);
}
/** a combo pressed on a system as it is stored: its primary modifier becomes Mod */
function kbNeutral(c, plat = KB_PLAT) {
  if (!c) return '';
  const { mods, code } = kbParse(c), prim = kbPrim(plat);
  return kbJoin(mods.map(m => m === prim ? 'Mod' : m), code, KB_MOD_ORDER);
}
/** a stored key as that system would have stored it: 'Ctrl+KeyK' from a Mac is 'Mod+KeyK' on Windows */
const kbCanon = (c, plat = KB_PLAT) => kbNeutral(kbPhys(c, plat), plat);

/* what stays the app's and the system's, with Mod (Cmd on a Mac, Ctrl elsewhere): quit, close, undo /
   redo, cut / copy / paste / select all, Cmd+Tab, Cmd+Space, Cmd+`. The menu's other keys (Cmd+M
   minimise, Cmd+H hide, Cmd+R reload, zoom, full screen, developer tools) may be taken: main.ts
   then stops registering that menu item's key (kbTellMenu sends `taken`) */
const KB_SYSTEM = ['KeyQ', 'KeyW', 'KeyZ', 'KeyY', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'Tab', 'Space', 'Backquote'];
/** a key the menu or the system keeps on a system (any key with its primary modifier and one of KB_SYSTEM's) */
function kbSystem(c, plat = KB_PLAT) {
  const { mods, code } = kbParse(kbPhys(c, plat));
  return mods.includes(kbPrim(plat)) && KB_SYSTEM.includes(code);
}
/* keys a system (or its desktops) keeps for itself, so there they may never reach DJ HQ, written as
   that system's keydown makes them; `any`: every key with that modifier (the Windows key's).
   The keys are shared between computers, so the editor marks a key that is one of these on any
   system, with what it does there (kbWarnings), and still takes it. */
const KB_OS = [
  { os: 'darwin', k: ['Ctrl+ArrowLeft', 'Ctrl+ArrowRight'], what: 'spaces' },
  { os: 'darwin', k: ['Ctrl+ArrowUp', 'Ctrl+ArrowDown'], what: 'missionControl' },
  { os: 'darwin', k: ['Ctrl+Space', 'Ctrl+Alt+Space'], what: 'inputSource' },
  { os: 'darwin', k: ['Shift+Meta+Digit3', 'Shift+Meta+Digit4', 'Shift+Meta+Digit5', 'Ctrl+Shift+Meta+Digit3', 'Ctrl+Shift+Meta+Digit4'], what: 'screenshot' },
  { os: 'darwin', k: ['Ctrl+Meta+KeyQ'], what: 'lock' },
  { os: 'darwin', k: ['Shift+Meta+KeyQ', 'Alt+Shift+Meta+KeyQ'], what: 'logout' },
  { os: 'darwin', k: ['Alt+Meta+KeyD'], what: 'dock' },
  { os: 'darwin', k: ['Ctrl+Meta+Space'], what: 'emoji' },
  { os: 'win32', any: 'Meta', what: 'winKey' },
  { os: 'win32', k: ['Alt+Tab', 'Alt+Shift+Tab', 'Ctrl+Alt+Tab'], what: 'switchApp' },
  { os: 'win32', k: ['Alt+F4'], what: 'close' },
  { os: 'win32', k: ['Alt+Space'], what: 'winMenu' },
  { os: 'win32', k: ['Ctrl+Alt+Delete'], what: 'secure' },
  { os: 'win32', k: ['PrintScreen', 'Alt+PrintScreen'], what: 'screenshot' },
];
let KB_OS_IX = null;
/** what a system does with one of its own keydowns' combos (KB_OS), '' when nothing */
function kbOsWhat(p, os) {
  if (!KB_OS_IX) {
    KB_OS_IX = {};
    for (const r of KB_OS) {
      const ix = KB_OS_IX[r.os] || (KB_OS_IX[r.os] = { keys: new Map(), any: [] });
      if (r.any) ix.any.push(r); else for (const k of r.k) ix.keys.set(kbPhys(k, r.os), r.what);
    }
  }
  const ix = KB_OS_IX[os];
  if (!ix || !p) return '';
  if (ix.keys.has(p)) return ix.keys.get(p);
  const mods = kbParse(p).mods, a = ix.any.find(r => mods.includes(r.any));
  return a ? a.what : '';
}

const KB_BY_ID = Object.fromEntries(KB_DEF.map(d => [d.id, d]));
const KB_MODS = new Set(['ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'MetaLeft', 'MetaRight', 'CapsLock', 'Fn', 'OSLeft', 'OSRight']);
const KB = { map: null, layout: null };

/** PREFS.keys as it was saved (a set of another kind counts as none) */
const kbStored = () => { const k = typeof PREFS === 'object' && PREFS && PREFS.keys; return k && typeof k === 'object' && !Array.isArray(k) ? k : {}; };
/** a saved key of an action in a set, '' when it has none there */
const kbOwn = (mine, id) => typeof mine[id] === 'string' ? mine[id] : '';
/** whether a key saved in this set, in an overlapping place, is the default of d on this computer: an action's own key,
 *  or a delete combo that a saved cue key or delete modifier makes */
function kbTaken(d, mine) {
  const p = kbPhys(d.k);
  if (KB_DEF.some(x => x !== d && !x.mod && kbOverlap(x.ctx, d.ctx) && kbPhys(kbOwn(mine, x.id)) === p)) return true;
  const cues = Object.fromEntries(KB_DEF.filter(x => x.g === 'hot').map(x => [x.id, kbOwn(mine, x.id) || x.k]));
  return kbDerived(cues).some(x => kbOverlap(x.ctx, d.ctx) && kbPhys(x.c) === p);
}
/** the key of an action: yours or the default, as stored ('Mod+KeyK'); '' for a `late` action whose
 *  default is a key you saved for something else */
function kbGet(id) {
  if (!KB.map) {
    const mine = kbStored();
    KB.map = Object.fromEntries(KB_DEF.map(d => [d.id, kbOwn(mine, d.id) || (d.late && kbTaken(d, mine) ? '' : d.k)]));
  }
  return KB.map[id] || '';
}
/** the combo a keydown makes (its physical keys: 'Ctrl+Alt+Shift+Meta+KeyL'), or '' (a modifier on its own) */
function kbCombo(e) {
  if (!e.code || KB_MODS.has(e.code)) return '';
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.metaKey ? 'Meta+' : '') + e.code;
}
/** the system's undo key (Cmd+Z on a Mac, Ctrl+Z elsewhere), which follows the letter the layout puts on a key and not
 *  its place: on QWERTZ Z is where a US keyboard has Y. A layout without Latin letters (Cyrillic, Greek) goes by the place.
 *  src/main.ts reads it the same way for the SoundCloud page (SC_KEYS_JS, scEnsure) */
function kbUndo(e) {
  const k = String(e.key || '').toLowerCase(), z = k.length === 1 && k.charCodeAt(0) < 0x250 ? k === 'z' : e.code === 'KeyZ';
  return z && kbCombo({ code: 'KeyZ', ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey }) === kbPhys('Mod+KeyZ');
}
/** the combo a stored key makes on this computer, '' when the menu or the system keeps it here (a
 *  key from another computer that is Ctrl+C on this one, say): what keydowns are matched with */
function kbLive(c) { const p = kbPhys(c); return p && !kbSystem(p) ? p : ''; }
/** the combo an action's key makes on this computer (kbLive) */
const kbKey = id => kbLive(kbGet(id));
/** a combo with more modifiers held: 'Alt+Digit1' with 'Shift' → 'Alt+Shift+Digit1' */
function kbWithMods(c, mods) {
  const k = kbParse(c);
  return kbJoin([...k.mods, ...kbParse(mods).mods], k.code, KB_MOD_ORDER);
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
  for (let i = 0; i < 8; i++) if (kbKey('hot.' + i) === c) return { slot: i, del: false };
  const d = kbDerived().find(x => x.id.startsWith('hotDel.') && kbLive(x.c) === c);
  return d ? { slot: +d.id.slice(7), del: true } : null;
}
/** the memory cue key: 'set', 'del' or '' */
function kbMem(e) {
  const c = kbCombo(e); if (!c) return '';
  if (c === kbKey('cue.memory')) return 'set';
  return kbLive(kbDerived().find(x => x.id === 'memDel').c) === c ? 'del' : '';
}
const kbIs = (e, id) => { const c = kbCombo(e); return !!c && c === kbKey(id); };
/** Left, Right or their Shift forms while a Set builder transition waveform or a deck's jog strip has the focus: they move
 *  its point or nudge the deck (pages/setdeck.js sbDeckWaveKey, sbDeckJogKey), so a capturing listener of a player leaves
 *  them to it */
function kbWaveArrow(e) {
  const el = document.activeElement;
  return /^Arrow(Left|Right)$/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey && !!(el && el.closest && el.closest('[data-sbk^="wave:"], [data-sbk^="dk:jog:"]'));
}
/** the action of a keydown among those whose id starts with `pre` ('dc.', 'cue.', …), or '' */
function kbFind(e, pre) { return kbFindCombo(kbCombo(e), pre); }
/** the same for a keydown's combo (kbCombo; the SoundCloud page sends one) */
function kbFindCombo(c, pre) {
  if (!c) return '';
  const d = KB_DEF.find(x => x.id.startsWith(pre) && kbKey(x.id) === c);
  return d ? d.id : '';
}
/** the piano note (0 = C … 17 = the F above) a keydown plays, or -1 */
function kbNote(e) {
  const c = kbCombo(e); if (!c) return -1;
  for (let i = 0; i < 18; i++) if (kbKey('note.' + i) === c) return i;
  return -1;
}
/** the combos Discover's keys make, for the SoundCloud page (main.ts forwards them from there) */
const kbDiscoverCombos = () => KB_DEF.filter(d => d.g === 'dc').map(d => kbKey(d.id)).filter(Boolean);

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
/** a modifier as a system's keyboard names it: Mod is ⌘ on a Mac and Ctrl elsewhere, Alt is Option
 *  on a Mac, Meta the Windows key */
function kbModName(m, plat = KB_PLAT) {
  const p = m === 'Mod' ? kbPrim(plat) : m;
  if (p === 'Meta') return plat === 'darwin' ? '⌘' : 'Win';
  return p === 'Alt' && plat === 'darwin' ? 'Option' : p;
}
/** a key's names on a system, its modifiers in that system's order: ['Ctrl', 'Shift', 'L'] */
function kbParts(c, plat = KB_PLAT) {
  const { mods, code } = kbParse(kbPhys(c, plat));
  return [...mods.map(m => kbModName(m, plat)), ...(code ? [kbKeyName(code)] : [])];
}
/** 'Alt+L' (on a system's keyboard: ⌘+K on a Mac is Ctrl+K on Windows) */
const kbComboText = (c, plat = KB_PLAT) => kbParts(c, plat).join('+');
/** an action's key as text (a delete modifier: its modifiers) */
const kbText = id => kbComboText(kbGet(id));
/** <kbd>Alt</kbd>+<kbd>L</kbd>: each part on its own key cap, a plus between (reads "Alt+L" as plain text) */
const KB_PLUS = '<span class="kb-plus">+</span>';
const kbComboKbd = c => c ? `<span class="kb-combo">${kbParts(c).map(x => `<kbd>${esc(x)}</kbd>`).join(KB_PLUS)}</span>` : '';
/** a delete modifier's caps: <kbd>Shift</kbd> */
const kbModKbd = mods => kbParts(mods).map(m => `<kbd>${esc(m)}</kbd>`).join(KB_PLUS);
const kbKbd = id => kbComboKbd(kbGet(id));
/** ` aria-keyshortcuts="…"` for the button of an action, with the key it has on this computer; '' when it has none */
function kbAria(id) {
  const c = kbKey(id); if (!c) return '';
  const { mods, code } = kbParse(c);
  return ` aria-keyshortcuts="${esc([...mods.map(m => m === 'Ctrl' ? 'Control' : m), kbKeyName(code)].join('+'))}"`;
}

/* ---------- changing a key ---------- */
const kbOverlap = (a, b) => a === 'all' || b === 'all' || a === b;
/** every combo the keys make with this map: each action's own (not the modifiers) and the delete combos */
const kbCombos = map => [...KB_DEF.filter(d => !d.mod).map(d => ({ id: d.id, c: map[d.id], ctx: d.ctx, share: d.share })), ...kbDerived(map)];
/** the first two that clash on this computer with this map ([a, b], a involving `id` when one does), or null */
function kbConflict(map, id) {
  const all = kbCombos(map).map(x => Object.assign(x, { p: kbPhys(x.c) })), hit = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.p && a.p === b.p && kbOverlap(a.ctx, b.ctx) && !(a.share && a.share === b.share)) hit.push([a, b]);
  }
  const mine = x => x.id === id || x.of === id || (id && id.startsWith('mod.') && x.id.startsWith(id === 'mod.hotDel' ? 'hotDel.' : 'memDel'));
  const p = hit.find(([a, b]) => mine(a) || mine(b)) || hit[0];
  if (!p) return null;
  return mine(p[1]) && !mine(p[0]) ? [p[1], p[0]] : p;
}
/** why a combo can't be this action's key ('none': not a key at all), '' when it can */
function kbRefuse(d, c) {
  if (!c || c === 'Escape' || /\+Escape$/.test(c)) return 'none';
  if (kbSystem(c)) return 'system';
  // a note: a letter, digit or punctuation key, on its own
  if (d.g === 'note' && !/^(Key[A-Z]|Digit\d|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote|BracketLeft|BracketRight|Minus|Equal|IntlBackslash)$/.test(c)) return 'noteKey';
  const f = KB_FIXED.find(x => kbPhys(x.k) === kbPhys(c) && kbOverlap(x.ctx, d.ctx));
  return f ? 'fixed.' + f.what : '';
}
/** set an action's key (or a delete modifier) as stored (kbNeutral). A key another action has swaps
 *  with it when that one can take the old key and nothing else clashes then. Returns { swapped: id }
 *  or { clash: [a, b] }; with `ask`, a swap is not made but returned as { ask: { map, other, key, old } }
 *  to be confirmed. The same keys as now on this computer change nothing (a key from another
 *  computer keeps what it means there). */
function kbSet(id, c, ask) {
  const d = KB_BY_ID[id], old = kbGet(id);
  if (!d || kbPhys(c) === kbPhys(old)) return {};
  const map = Object.assign({}, KB.map, { [id]: c });
  // a delete modifier the key already holds deletes nothing (Shift+1 with Shift)
  const self = m => kbDerived(m).find(x => KB_BY_ID[x.of] && kbPhys(x.c) === kbPhys(m[x.of]));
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
/** save a map: the keys that differ from the defaults, the set's format, and what this version
 *  doesn't know (an action of a newer DJ HQ on another computer) as it was. A set saved before Mod
 *  that the start didn't rewrite is rewritten here as src/shortcuts.ts would: this computer's
 *  primary modifier becomes Mod (the keys just set already have it; kbNeutral leaves them so) */
function kbSave(map) {
  const was = kbStored(), old = !Object.prototype.hasOwnProperty.call(was, KB_FORMAT_FIELD);
  const up = c => old && typeof c === 'string' && c ? kbNeutral(c) : c;
  KB.map = Object.fromEntries(Object.entries(map).map(([id, c]) => [id, up(c)]));
  const mine = { [KB_FORMAT_FIELD]: KB_FORMAT };
  for (const k of Object.keys(was)) if (k !== KB_FORMAT_FIELD && k !== '__proto__' && !KB_BY_ID[k]) mine[k] = up(was[k]);
  // (a default with the physical Ctrl, as the loop keys have, is Mod on Windows once an old set is rewritten: still the default)
  for (const d of KB_DEF) if (KB.map[d.id] && KB.map[d.id] !== d.k && KB.map[d.id] !== up(d.k)) mine[d.id] = KB.map[d.id];
  setPref('keys', mine);
  KB.map = null;   // read again from the set: a `late` action gets its default back once that key is free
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
/** SoundCloud is in use: the desktop app, and its switch in Settings not off (`scOn` of app.js; a page
 *  without the shell asks the app alone) */
const kbSc = () => typeof scOn === 'function' ? scOn() : typeof APP === 'object' && !!APP && !!APP.sc;
/** the SoundCloud page has been told this computer's keys (and not told again until it was off in between) */
let KB_TOLD = false;
/** the app menu has been told the taken keys on this page load */
let KB_MENU_TOLD = false;
/** every key with Cmd / Ctrl / the Windows key, as this computer's keydowns make them: the app menu lets go of those */
function kbMenuTaken() {
  return kbCombos(KB.map || (kbGet(''), KB.map)).map(x => kbLive(x.c)).filter(c => /(^|\+)(Ctrl|Meta)\+/.test(c));
}
/** the app menu learns the taken keys (at start and after a change), whatever the SoundCloud switch says:
 *  it is a local route, not SoundCloud's (POST /api/menu/keys) */
function kbTellMenu() {
  KB_MENU_TOLD = true;
  fetch('/api/menu/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taken: kbMenuTaken() }) }).catch(() => {});
}
/** the SoundCloud page learns Discover's keys (only while SoundCloud is on: the caller checks) */
function kbTellSc() {
  KB_TOLD = true;
  fetch('/api/sc/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: kbDiscoverCombos() }) }).catch(() => {});
}
/** the app menu learns the taken keys, the SoundCloud page Discover's keys (at start and after a change), as this
 *  computer's keydowns make them. With SoundCloud off nothing leaves for SoundCloud: the server would refuse it,
 *  and the switch promises no connection */
function kbTell() {
  kbTellMenu();
  if (kbSc()) kbTellSc();
}
/** called by every render: the first one tells the app menu the taken keys (once per page load); the first one with
 *  SoundCloud on tells its page Discover's keys (the start, once the view is read; Settings turning SoundCloud on; a
 *  view that came from another computer); one with it off rearms that */
function kbTellOnce() {
  if (!KB_MENU_TOLD) kbTellMenu();
  if (!kbSc()) KB_TOLD = false;
  else if (!KB_TOLD) kbTellSc();
}

/* ---------- a key on the other systems ---------- */
/** every combo of a map as each system makes it, for kbWarnings: { all, <os>: Map(combo → [entries]) } */
function kbWarnIndex(map) {
  const ix = { all: kbCombos(map || KB.map || (kbGet(''), KB.map)) };
  for (const os of KB_OSES) {
    const m = ix[os] = new Map();
    for (const x of ix.all) { const p = kbPhys(x.c, os); if (p) m.set(p, [...(m.get(p) || []), x]); }
  }
  return ix;
}
/** the delete modifier a delete combo is made with */
const kbDelMod = id => id.startsWith('hotDel.') ? 'mod.hotDel' : id === 'memDel' ? 'mod.memDel' : '';
/** where an action's key (a delete modifier: the keys it makes) may not work, one line per system,
 *  those that read the same joined: the system keeps it (KB_SYSTEM, KB_OS), or it is another
 *  action's key there too (a Mac's Control+K and ⌘K are both Ctrl+K on Windows). [] when none */
function kbWarnings(id, ix) {
  const d = KB_BY_ID[id];
  if (!d) return [];
  ix = ix || kbWarnIndex();
  const own = ix.all.filter(x => d.mod ? kbDelMod(x.id) === id : x.id === id), lines = [];
  for (const os of KB_OSES) for (const x of own) {
    const p = kbPhys(x.c, os); if (!p) continue;
    const key = kbComboText(x.c, os), what = kbSystem(p, os) ? 'app' : kbOsWhat(p, os);
    const o = what ? null : (ix[os].get(p) || []).find(y => y !== x && kbOverlap(x.ctx, y.ctx) && !(x.share && x.share === y.share));
    if (!what && !o) continue;
    const text = o ? t('shortcuts.os.what.clash', { key, b: kbLabel(o.id) }) : t('shortcuts.os.what.' + what, { key });
    const l = lines.find(l => l.text === text);
    if (!l) lines.push({ text, os: [os] }); else if (!l.os.includes(os)) l.os.push(os);
    if (d.mod) break;   // a delete modifier: the first of its keys stands for the others
  }
  return lines.map(l => t('shortcuts.os.line', { os: I18N.list(l.os.map(o => t('shortcuts.os.name.' + o))), what: l.text }));
}

/* ---------- the editor (Settings › Keyboard shortcuts) ---------- */
const KB_GROUPS = ['player', 'app', 'page', 'dc', 'hot', 'piano', 'cue', 'rbl', 'sb'];
let KBE = null;   // the open editor: { dlg, done, wait: the action waiting for its key, msg, note: a key's warnings }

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
    KBE = { dlg, done, wait: '', msg: '', note: '' };
    dlg.classList.add('kb-dlg');
    window.addEventListener('keydown', kbCapture, true);
    kbRender();
  }, { wide: true }).then(() => {
    window.removeEventListener('keydown', kbCapture, true);
    KBE = null;
    render();
  });
}
/** what the editor's foot says: a message, and the warnings of the key just set */
function kbSay(msg, note) { KBE.msg = msg || ''; KBE.note = note || ''; }
/** while a key is awaited, the next one is the answer: nothing else in the app sees it */
function kbCapture(e) {
  if (KBE && KBE.ask) {   // the swap question: Enter swaps, Esc cancels it (not the editor)
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); kbAnswer(e.key === 'Enter'); }
    return;
  }
  if (!KBE || !KBE.wait) return;
  if (KB_MODS.has(e.code)) return;   // Alt or Shift held down: the key still comes
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (e.key === 'Escape') { KBE.wait = ''; kbSay(); return kbRender(); }
  const id = KBE.wait, c = kbNeutral(kbCombo(e)), why = kbRefuse(KB_BY_ID[id], c);
  if (why) { kbSay(why === 'none' ? '' : t('shortcuts.why.' + why, { key: kbComboText(c) })); return kbRender(); }
  kbApply(id, c);
}
/** the warnings of a key just set, as the editor's foot says them ('' when none) */
const kbWarnText = id => { const w = kbWarnings(id); return w.length ? t('shortcuts.os.note', { lines: w.join(' ') }) : ''; };
/** set a key or a modifier from the editor and say what happened */
function kbApply(id, c) {
  const r = kbSet(id, c, true);
  if (r.ask) { KBE.ask = Object.assign({ id }, r.ask); kbSay(); return kbRender(); }
  if (r.system) { kbSay(t('shortcuts.why.systemDel', { key: kbComboText(r.system.c), what: kbLabel(r.system.id) })); return kbRender(); }
  if (r.same) { kbSay(t('shortcuts.why.same', { key: kbComboText(r.same.c), what: kbLabel(r.same.id) })); return kbRender(); }
  if (r.clash) {
    const [a, b] = r.clash;
    kbSay(t('shortcuts.why.clash', { key: kbComboText(a.c), a: kbLabel(a.id), b: kbLabel(b.id) }));
    return kbRender();
  }
  KBE.wait = '';
  kbSay(r.swapped ? t('shortcuts.swapped', { a: kbLabel(id), b: kbLabel(r.swapped), key: kbText(r.swapped) }) : '', kbWarnText(id));
  kbRender(id);
}
/** the swap question answered: yes saves the swapped keys */
function kbAnswer(yes) {
  const a = KBE.ask; KBE.ask = null; KBE.wait = '';
  if (yes) { kbSave(a.map); kbSay(t('shortcuts.swapped', { a: kbLabel(a.id), b: kbLabel(a.other), key: kbText(a.other) }), kbWarnText(a.id)); }
  else kbSay();
  kbRender(yes ? a.id : '');
}
/** the modifiers a delete modifier's chips offer on this computer, as stored: the physical ones in
 *  their order (Ctrl, Option, Shift, ⌘ on a Mac; Ctrl, Alt, Shift, Win elsewhere), the primary one as Mod */
const kbChips = () => KB_PHYS_ORDER.map(m => kbNeutral(m));
/** their names, for a text: 'Ctrl, Option, Shift and ⌘' */
const kbModsText = () => I18N.list(kbChips().map(m => kbModName(m)));
/** a delete modifier's chip clicked: that modifier on or off (one at least stays) */
function kbToggleMod(id, m) {
  const have = new Set(kbParse(kbCanon(kbGet(id))).mods);
  have.has(m) ? have.delete(m) : have.add(m);
  if (!have.size) { kbSay(t('shortcuts.why.modEmpty', { mods: kbModsText() })); return kbRender(); }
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
  if (id.startsWith('page.')) return t('app.nav.' + id.slice(5));   // a page goes by its name in the sidebar
  const mc = /^cue\.mem(\d+)$/.exec(id); if (mc) return t('shortcuts.act.memCall', { n: mc[1] });
  return t('shortcuts.act.' + id);
}
const kbIsChanged = id => kbGet(id) !== KB_BY_ID[id].k;
function kbKeyBtn(id) {
  const on = KBE && KBE.wait === id;
  return `<button class="kb-key${on ? ' wait' : ''}${kbIsChanged(id) ? ' changed' : ''}" data-id="${id}" aria-label="${esc(kbLabel(id) + ': ' + (kbText(id) || t('shortcuts.noKey')))}" title="${esc(t('shortcuts.clickTip'))}">${
    on ? `<span class="kb-press">${esc(t('shortcuts.press'))}</span>` : kbKbd(id) || '<kbd>&nbsp;</kbd>'}</button>`;   // no key: an empty cap to click
}
/** the mark of a key that may not work on some system (kbWarnings): its words in the tip, and in the foot when clicked */
function kbWarnBtn(id, ix) {
  const w = kbWarnings(id, ix);
  if (!w.length) return '';
  const tip = [t('shortcuts.os.intro'), ...w].join('\n');
  return `<button class="btn btn-sm btn-ghost btn-icon kb-warn" data-warn="${id}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon('alert')}</button>`;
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
/** a delete modifier: four chips (Ctrl, Option / Alt, Shift, ⌘ / Win), and what it makes with the first key */
function kbModRow(d, reset, ix) {
  const have = new Set(kbParse(kbCanon(kbGet(d.id))).mods), first = d.id === 'mod.hotDel' ? 'hotDel.0' : 'memDel';
  const ex = kbDerived().find(x => x.id === first);
  const what = kbLabel(ex.of);
  return `<dt class="kb-modrow">${esc(t('shortcuts.mod.' + d.id.slice(4)))}<small class="kb-ex">${th('shortcuts.modEx', { key: I18N.raw(kbComboKbd(ex.c)), what: what.charAt(0).toLowerCase() + what.slice(1) })}</small></dt>
    <dd class="kb-modrow">${kbWarnBtn(d.id, ix)}<span class="kb-mods" role="group" aria-label="${esc(t('shortcuts.mod.' + d.id.slice(4)))}">${kbChips().map(m =>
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
  const ix = kbWarnIndex();
  const reset = id => kbIsChanged(id)
    ? `<button class="btn btn-sm btn-ghost btn-icon kb-undo" data-reset="${id}" title="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}" aria-label="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}">${icon('undo')}</button>` : '';
  const groups = KB_GROUPS.map(g => `<section class="kb-group"><h4>${esc(t('shortcuts.group.' + g))}</h4><dl>${
    KB_DEF.filter(d => d.g === g).map(d => d.mod ? kbModRow(d, reset, ix) : `<dt>${esc(kbLabel(d.id))}</dt><dd>${kbWarnBtn(d.id, ix)}${kbKeyBtn(d.id)}${reset(d.id)}</dd>`).join('')}</dl>${
    g === 'dc' ? `<p class="faint kb-fixed">${th('shortcuts.fixed.' + g)}</p>` : g === 'hot' ? `<p class="faint kb-fixed">${esc(t('shortcuts.modHint', { mods: kbModsText() }))}</p>` : ''}</section>`).join('');
  const notesChanged = KB_DEF.some(d => d.g === 'note' && kbIsChanged(d.id));
  const say = KBE.note ? `<div class="kb-msg kb-msg-warn" role="status">${icon('alert')}<span>${esc([KBE.msg, KBE.note].filter(Boolean).join(' '))}</span></div>`
    : KBE.msg ? `<div class="kb-msg" role="status">${icon('info')}<span>${esc(KBE.msg)}</span></div>` : '';
  dlg.innerHTML = `<div class="dlg-head"><h3>${esc(t('shortcuts.title'))}</h3><div class="sub">${th('shortcuts.sub', { mods: I18N.raw(I18N.list(kbChips().map(m => `<b>${esc(kbModName(m))}</b>`))) })}</div></div>
    <div class="dlg-body kb-body">
      <section class="kb-group kb-notes"><div class="kb-notes-head"><h4>${esc(t('shortcuts.group.note'))}</h4>${
        notesChanged ? `<button class="btn btn-sm btn-ghost" data-reset-notes="1">${icon('undo')}${esc(t('shortcuts.resetNotes'))}</button>` : ''}</div>
        <p class="faint">${esc(t('shortcuts.noteHint'))}</p>${kbPianoHtml()}</section>
      <div class="kb-cols">${groups}</div>
    </div>
    <div class="dlg-foot">${say}<span class="spacer"></span>
      <button class="btn" data-reset-all="1"${kbChanged().length ? '' : ' disabled'}>${icon('undo')}${esc(t('shortcuts.resetAll'))}</button>
      <button class="btn btn-primary" data-close="1">${esc(t('common.done'))}</button></div>${KBE.ask ? kbAskHtml(KBE.ask) : ''}`;
  const body = dlg.querySelector('.dlg-body'); if (body) body.scrollTop = scroll;
  dlg.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { KBE.wait = KBE.wait === b.dataset.id ? '' : b.dataset.id; kbSay(); kbRender(); });
  dlg.querySelectorAll('[data-mod]').forEach(b => b.onclick = () => { KBE.wait = ''; kbSay(); kbToggleMod(b.dataset.mod, b.dataset.m); });
  dlg.querySelectorAll('[data-warn]').forEach(b => b.onclick = () => { KBE.wait = ''; kbSay('', kbWarnText(b.dataset.warn)); kbRender(); });
  dlg.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => { kbReset([b.dataset.reset]); kbSay(); kbRender(); });
  const rn = dlg.querySelector('[data-reset-notes]');
  if (rn) rn.onclick = () => { kbReset(KB_DEF.filter(d => d.g === 'note').map(d => d.id)); kbSay(); kbRender(); };
  dlg.querySelector('[data-reset-all]').onclick = kbAskResetAll;
  dlg.querySelector('[data-close]').onclick = () => KBE.done(null);
  dlg.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => kbAnswer(b.dataset.ask === '1'));
  if (KBE.ask) { const y = dlg.querySelector('[data-ask="1"]'); if (y) y.focus({ preventScroll: true }); return; }
  const w = KBE.wait && dlg.querySelector(`[data-id="${KBE.wait}"]`);
  if (w) w.focus({ preventScroll: true });
  else if (flash) { const f = dlg.querySelector(`[data-id="${flash}"]`); if (f) { f.focus({ preventScroll: true }); f.classList.add('flash'); } }
}
/** Restore all defaults asks first: it names how many keys the user set himself */
async function kbAskResetAll() {
  const n = kbChanged().length;
  if (!n) return;
  KBE.wait = ''; kbSay(); kbRender();
  const ok = await uiConfirm({ title: t('shortcuts.reset.title'), body: `<p>${esc(tn('shortcuts.reset.text', n))}</p>`,
    ok: t('shortcuts.reset.ok'), danger: true, safe: true });
  if (!ok || !KBE) return;   // Cancel: the focus is back on the button by itself
  kbReset(KB_DEF.map(d => d.id)); kbSay(); kbRender();
  KBE.dlg.querySelector('[data-close]').focus();   // the button it came from is off now
}
