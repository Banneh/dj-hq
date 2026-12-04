/* Keyboard shortcuts: every key the app lets you change, its default, the keys you chose (PREFS.keys,
   only those that differ), matching a keydown, showing a key, and the editor that Settings opens
   (a piano for the note letters, then a list of actions).

   A key is a combo string: 'Alt+Shift+KeyL'. Modifiers are Alt (Option) and Shift only, then the
   physical key (KeyboardEvent.code), so Alt+L is the same key on every OS and keyboard layout and
   no shortcut takes Cmd / Ctrl from the system. What a key shows is the letter the layout puts on it.

   Where a key works (ctx): 'all' anywhere, 'dc' on Discover and while its bar is up, 'keys' on
   Track analysis. Two keys clash when their places overlap, unless both have the same `share`
   (Space plays / pauses whichever player has the track). A clash is never kept: the new key swaps
   with the action that had it. Elsewhere keys are read through kbIs(e, id), kbFind(e, prefix),
   kbNote(e), kbText(id) and kbKbd(id); a dictionary text names one as {k_<group>_<name>}, e.g.
   {k_cue_loop} (i18n.js fills it in). */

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
  { g: 'piano', id: 'piano.octDown', k: 'KeyZ', ctx: 'keys' },
  { g: 'piano', id: 'piano.octUp', k: 'KeyX', ctx: 'keys' },
  { g: 'piano', id: 'piano.sustain', k: 'Tab', ctx: 'keys' },
  { g: 'piano', id: 'piano.drone', k: 'KeyQ', ctx: 'keys' },
  { g: 'piano', id: 'piano.rootPrev', k: 'BracketLeft', ctx: 'keys' },
  { g: 'piano', id: 'piano.rootNext', k: 'BracketRight', ctx: 'keys' },
  { g: 'piano', id: 'piano.rootLast', k: 'Enter', ctx: 'keys' },
  { g: 'piano', id: 'piano.mark', k: 'KeyM', ctx: 'keys' },
  { g: 'piano', id: 'piano.dur', k: 'Digit1', ctx: 'keys' },
  { g: 'piano', id: 'piano.moll', k: 'Digit2', ctx: 'keys' },
  { g: 'cue', id: 'cue.jumpBack', k: 'Shift+ArrowLeft', ctx: 'keys' },
  { g: 'cue', id: 'cue.jumpFwd', k: 'Shift+ArrowRight', ctx: 'keys' },
  { g: 'cue', id: 'cue.jumpMore', k: 'Shift+ArrowUp', ctx: 'keys' },
  { g: 'cue', id: 'cue.jumpLess', k: 'Shift+ArrowDown', ctx: 'keys' },
  { g: 'cue', id: 'cue.memory', k: 'Alt+KeyM', ctx: 'keys' },
  { g: 'cue', id: 'cue.loop', k: 'Alt+KeyL', ctx: 'keys' },
  { g: 'cue', id: 'cue.loopLess', k: 'Alt+BracketLeft', ctx: 'keys' },
  { g: 'cue', id: 'cue.loopMore', k: 'Alt+BracketRight', ctx: 'keys' },
  { g: 'cue', id: 'cue.quant', k: 'Alt+KeyQ', ctx: 'keys' },
  { g: 'cue', id: 'cue.tap', k: 'Alt+KeyT', ctx: 'keys' },
  { g: 'cue', id: 'cue.metro', k: 'Alt+KeyK', ctx: 'keys' },
  { g: 'cue', id: 'cue.zoomOut', k: 'Alt+Minus', ctx: 'keys' },
  { g: 'cue', id: 'cue.zoomIn', k: 'Alt+Equal', ctx: 'keys' },
  // the piano's notes, C up to the F above it: a key alone, no modifiers
  ...['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon', 'Quote']
    .map((k, i) => ({ g: 'note', id: 'note.' + i, k, ctx: 'keys' })),
];
/* keys that stay as they are, and no shortcut may take: hot cues A–H (Alt+1…8, with Shift
   delete) and SoundCloud's own previous / next on Discover (Shift+← →) */
const KB_FIXED = [
  ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap(n => [{ k: 'Alt+Digit' + n, ctx: 'keys', what: 'hot' }, { k: 'Alt+Shift+Digit' + n, ctx: 'keys', what: 'hot' }]),
  { k: 'Shift+ArrowLeft', ctx: 'dc', what: 'sc' }, { k: 'Shift+ArrowRight', ctx: 'dc', what: 'sc' },
];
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
/** the combo a keydown makes, or '' (a modifier alone, or with Cmd / Ctrl: those are the system's) */
function kbCombo(e) {
  if (!e.code || KB_MODS.has(e.code) || e.metaKey || e.ctrlKey) return '';
  return (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + e.code;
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
/** 'Alt+L' */
function kbComboText(c) {
  if (!c) return '';
  const p = c.split('+'), code = p.pop();
  return [...p, kbKeyName(code)].join('+');
}
const kbText = id => kbComboText(kbGet(id));
/** <kbd>Alt</kbd><kbd>L</kbd>: each part on its own key cap */
const kbComboKbd = c => c ? c.split('+').map((x, i, a) => `<kbd>${esc(i === a.length - 1 ? kbKeyName(x) : x)}</kbd>`).join('') : '';
const kbKbd = id => kbComboKbd(kbGet(id));

/* ---------- changing a key ---------- */
const kbOverlap = (a, b) => a === 'all' || b === 'all' || a === b;
/** why a combo can't be this action's key ('none': not a key at all), '' when it can */
function kbRefuse(d, c) {
  if (!c || c === 'Escape' || /\+Escape$/.test(c)) return 'none';
  // a note: a letter, digit or punctuation key, on its own
  if (d.g === 'note' && !/^(Key[A-Z]|Digit\d|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote|BracketLeft|BracketRight|Minus|Equal|IntlBackslash)$/.test(c)) return 'noteKey';
  const f = KB_FIXED.find(x => x.k === c && kbOverlap(x.ctx, d.ctx));
  return f ? 'fixed.' + f.what : '';
}
const kbClash = (a, b) => a.id !== b.id && kbOverlap(a.ctx, b.ctx) && !(a.share && a.share === b.share);
/** the action that has this key where `d` works too, if any */
const kbHolder = (d, c) => KB_DEF.find(x => kbGet(x.id) === c && kbClash(x, d));
/** set an action's key; the action that had it (where both work) gets the old one. Returns the
 *  other action's id when they swapped */
function kbSet(id, c) {
  const d = KB_BY_ID[id], old = kbGet(id);
  if (!d || c === old) return '';
  const other = kbHolder(d, c);
  const map = Object.assign({}, KB.map);
  map[id] = c;
  if (other) map[other.id] = old;
  kbSave(map);
  return other ? other.id : '';
}
function kbSave(map) {
  KB.map = map;
  const mine = {};
  for (const d of KB_DEF) if (map[d.id] && map[d.id] !== d.k) mine[d.id] = map[d.id];
  setPref('keys', mine);
  kbTell();
}
/** back to the defaults; an action that holds one of those defaults meanwhile goes back too */
function kbReset(ids) {
  kbGet('');
  const map = Object.assign({}, KB.map);
  const todo = [...ids];
  while (todo.length) {
    const d = KB_BY_ID[todo.pop()];
    map[d.id] = d.k;
    for (const x of KB_DEF) if (map[x.id] === d.k && kbClash(x, d) && map[x.id] !== x.k) todo.push(x.id);
  }
  kbSave(map);
}
const kbChanged = () => KB_DEF.filter(d => kbGet(d.id) !== d.k);
/** the SoundCloud page learns Discover's keys (at start and after a change) */
function kbTell() {
  if (typeof APP === 'object' && APP && APP.sc)
    fetch('/api/sc/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: kbDiscoverCombos() }) }).catch(() => {});
}

/* ---------- the editor (Settings › Keyboard shortcuts) ---------- */
const KB_GROUPS = ['player', 'app', 'dc', 'piano', 'cue'];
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
  if (!KBE || !KBE.wait) return;
  if (KB_MODS.has(e.code)) return;   // Alt or Shift held down: the key still comes
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (e.key === 'Escape') { KBE.wait = ''; KBE.msg = ''; return kbRender(); }
  if (e.metaKey || e.ctrlKey) { KBE.msg = t('shortcuts.why.cmd'); return kbRender(); }
  const id = KBE.wait, c = kbCombo(e), why = kbRefuse(KB_BY_ID[id], c);
  if (why) { KBE.msg = why === 'none' ? '' : t('shortcuts.why.' + why, { key: kbComboText(c) }); return kbRender(); }
  // a swap only when the one that has the key can take the old one (a note can't take Space or Alt+L)
  const holder = kbHolder(KB_BY_ID[id], c);
  if (holder && kbRefuse(holder, kbGet(id))) { KBE.msg = t('shortcuts.why.taken', { key: kbComboText(c), b: kbLabel(holder.id), old: kbText(id) }); return kbRender(); }
  const other = kbSet(id, c);
  KBE.wait = '';
  KBE.msg = other ? t('shortcuts.swapped', { a: kbLabel(id), b: kbLabel(other), key: kbText(other) }) : '';
  kbRender(id);
}
const KB_NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const kbNoteName = i => KB_NOTE[i % 12] + (i >= 12 ? '′' : '');
const kbLabel = id => id.startsWith('note.') ? t('shortcuts.note', { note: kbNoteName(+id.slice(5)) }) : t('shortcuts.act.' + id);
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
function kbRender(flash) {
  if (!KBE) return;
  const dlg = KBE.dlg, old = dlg.querySelector('.dlg-body'), scroll = old ? old.scrollTop : 0;
  const reset = id => kbIsChanged(id)
    ? `<button class="btn btn-sm btn-ghost btn-icon kb-undo" data-reset="${id}" title="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}" aria-label="${esc(t('shortcuts.resetOne', { key: kbComboText(KB_BY_ID[id].k) }))}">${icon('undo')}</button>` : '';
  const groups = KB_GROUPS.map(g => `<section class="kb-group"><h4>${esc(t('shortcuts.group.' + g))}</h4><dl>${
    KB_DEF.filter(d => d.g === g).map(d => `<dt>${esc(kbLabel(d.id))}</dt><dd>${kbKeyBtn(d.id)}${reset(d.id)}</dd>`).join('')}</dl>${
    g === 'cue' || g === 'dc' ? `<p class="faint kb-fixed">${th('shortcuts.fixed.' + g)}</p>` : ''}</section>`).join('');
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
      <button class="btn btn-primary" data-close="1">${esc(t('common.done'))}</button></div>`;
  const body = dlg.querySelector('.dlg-body'); if (body) body.scrollTop = scroll;
  dlg.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { KBE.wait = KBE.wait === b.dataset.id ? '' : b.dataset.id; KBE.msg = ''; kbRender(); });
  dlg.querySelectorAll('[data-reset]').forEach(b => b.onclick = () => { kbReset([b.dataset.reset]); KBE.msg = ''; kbRender(); });
  const rn = dlg.querySelector('[data-reset-notes]');
  if (rn) rn.onclick = () => { kbReset(KB_DEF.filter(d => d.g === 'note').map(d => d.id)); KBE.msg = ''; kbRender(); };
  dlg.querySelector('[data-reset-all]').onclick = () => { kbReset(KB_DEF.map(d => d.id)); KBE.msg = ''; kbRender(); };
  dlg.querySelector('[data-close]').onclick = () => KBE.done(null);
  const w = KBE.wait && dlg.querySelector(`[data-id="${KBE.wait}"]`);
  if (w) w.focus({ preventScroll: true });
  else if (flash) { const f = dlg.querySelector(`[data-id="${flash}"]`); if (f) { f.focus({ preventScroll: true }); f.classList.add('flash'); } }
}
