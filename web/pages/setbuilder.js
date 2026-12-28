/* Page: Set builder (beta) — several sets, each a Bank of tracks and a list of slots with alternatives. Three
   columns: the Bank (or adding tracks to it), the set, and hints for the chosen slot (two columns, with tabs on the left, in
   a narrow window); the Bank and the hints fold to a rail; the two decks sit above them to hear two tracks together and set the transition (pages/setdeck.js). The rows, the Bank column and the drag and drop are in
   pages/setbank.js, the numbers in pages/setmath.js.
   The server is POST /api/sets (the sets and their edits, src/sets.ts), /api/sets/library, /energy, /mix and
   /export (src/setbuilder.ts). Everything the page holds is in `SB`, so render() may run at any time: scroll
   places, the focus, the typed text and a running drag are kept, canvases are drawn again in `after`.
   Sets stay on this computer. Nothing here writes an audio file; only Export writes to rekordbox. */

const SB = {
  sets: null,          // SetRec[] of /api/sets; null until the first answer
  templates: [],       // the saved set plans, {name, plan}, of the same answers
  planSent: new Map(), // set id -> { plan }: the last plan_set sent for it, until its answer is back (sbPlanOf)
  planDrag: null,      // a drag on the set plan's chart (pages/setplan.js sbPlanDown)
  planBase: null,      // the base level the set's column was last drawn with (sbPlanEnergyPaint)
  setId: '',           // the chosen set, kept as the preference setBuilderSet
  err: null,           // why the first read failed
  files: new Map(),    // the collection by path (/api/sets/library)
  energy: {},          // path -> { rms, bass } | null (a file that could not be read)
  checked: new Set(),  // the paths the server has answered for since the last reload
  down: false,         // a press is on: a pointer button, or Space on a button
  hintsAt: 0,          // when the measurement last redrew the hints
  energyHeld: false,   // it wants to write the energy facts, and waits for the press or the drag
  hintsHeld: false,    // it wants to redraw the hints, and waits for the same
  tempoHeld: false,    // a found grid changed the set tempo, and what shows it waits for the same
  tempoStale: false,   // the tempo group was not drawn with it, as the tempo field had the keyboard
  tempoSent: new Map(),   // set id -> { bpm }: the last tempo_set sent for it, until its answer is back (sbTempoNow)
  slot: '',            // the chosen slot
  lim: null,           // how many rows the Bank and Add tracks lists draw, past SB_ROWS (sbLim): { bank, add }
  hintOwn: '',         // the slot whose Show the user has set: another slot starts by the plan again (sbHintList)
  usedOpen: new Map(), // set id -> whether the hints' group Already in the set is open, where its head was clicked
  enProg: null,        // how far the energy of the chosen set is measured: {done, total} (sbEnergyProg); null when it is done
  hintSel: '',         // the hint for it heard last (Listen together, the keys sb.hintPrev / sb.hintNext); marked in the list
  tab: 'bank',         // the Bank column: 'bank' | 'add'
  leftTab: null,       // the left column's tab where Hints, Bank and Add tracks share it: 'hints' | 'bank' | 'add'; null: Hints once a slot is chosen
  fold: { bank: false, hints: false, left: false },   // a column folded to its rail, the preferences setBuilderBank, setBuilderHints and setBuilderLeft ('hidden')
  mq: null,            // the width the three columns need (sbNarrow)
  decksHidden: false,  // the panel is the bar only, the preference setBuilderDecks (setdeck.js); shown unless the user hid it
  decksEmpty: '',      // the set without a main track whose closed panel the user opened (sbDecksMin), not kept
  q: '', addQ: '',     // the two searches
  source: 'all',       // the Add list's source: 'all' | 'lib:<id>' | 'rb:<id>'
  src: null,           // the source's tracks: { key, paths, away } | { key, error }
  srcSeq: 0,
  rbTree: null, rbBusy: false, rbErr: null,   // rekordbox's playlists; rbErr: why they could not be read
  peaks: new Map(),    // path -> { n, dur, d } | { busy } | { failed }
  playing: '',         // the file in the bottom player when the lists were last painted
  drawn: -1, raf: 0,
  drag: null,
  deck: null,          // the pair on the two decks (pages/setdeck.js, as everything down to `planId`)
  cand: null,          // the pair picked by hand: { set, main (the chosen slot's main then), a, b }
  pick: {},            // the alternative a deck plays instead of its slot's main, not saved: { setId: { slotId: path } }
  drafts: new Map(),   // changes of transitions not saved yet, by [set, a, b], until the app is closed (pages/setdeck.js)
  timers: new Map(),   // key of a draft -> the timer that sends it
  queued: new Map(),   // key -> the saves, clicks of Undo change and Clear not done yet, in turn: [{ rev, x }]
  failed: new Map(),   // key -> what could not be saved and no later turn has replaced
  chain: Promise.resolve(), changes: 0,   // the sends, one after another; the number of the last change
  steps: new Map(),    // key -> what Undo change goes back to, the newest last: [{ rec (the pair's record or null), note }]
  transHeld: false,    // a save wants the head and the slot list redrawn, and waits for the press or the drag
  sound: null, snd: null,   // the engine: its promise, and { ac, node } once it is there
  held: new Set(),     // the tracks decoded for the engine since the last reload
  asks: new Map(), askId: 0,   // what was asked of the engine and not answered yet
  grids: new Map(),    // {bpm, round} of the grid found in a file without one of its own (sbGridKey, sbGridFound), null without a grid
  gridAsks: new Map(), // the requests for them under way
  planId: 0,           // the last plan sent to it
  vol: [.8, .8], xfade: .5,   // the decks' volumes and the crossfader (0 A, 1 B)
  dtab: 'together',    // the panel's tab: 'together' | 'trans'
  from: 'lead', lead: SB_LEAD,   // on Transition: Play from a run-up or the play heads, and its bars
  zoom: SB_ZOOM.def, together: true,   // set beats on a close-up; both close-ups scroll together
  scroll: {}, focus: null,
  seq: 0, applied: 0,  // the order of the requests that answer the sets
  eSeq: 0,             // the energy loop that is current
  shown: false, data: null, exporting: false,
};

/** the handle a slot is dragged by: six dots */
const SB_GRIP = '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + [5, 12, 19].map(y => `<circle cx="9" cy="${y}" r="1.6"/><circle cx="15" cy="${y}" r="1.6"/>`).join('') + '</svg>';

const sbSet = () => (SB.sets || []).find(s => s.id === SB.setId) || null;
const sbState = () => !SB.sets ? (SB.err ? 'error' : 'loading') : sbSet() ? 'cols' : 'none';
/** a set with no track in any slot: no slot boxes then, each column says its step of how a set starts */
const sbBlank = set => !sbMains(set) && !set.slots.some(s => s.alts.length);

/* ---------- reading and editing ---------- */
function sbTakeSets(r, seq) {
  if (seq < SB.applied) return;   // a newer answer is already here
  SB.applied = seq;
  SB.sets = r.sets;
  SB.templates = r.templates || [];
}
/** the chosen set and slot still exist, and the preview is of the chosen set */
function sbFix() {
  if (!sbSet() && SB.sets && SB.sets.length) SB.setId = (SB.sets.find(s => s.id === PREFS.setBuilderSet) || SB.sets[0]).id;
  const set = sbSet();
  if (!set || sbBlank(set) || !set.slots.some(s => s.id === SB.slot)) SB.slot = '';
  if (sbMains(set)) SB.decksEmpty = '';
  // a set is opened on its first track: deck A loads it and deck B the next slot's, nothing plays. An empty set chooses nothing
  if (set && !SB.slot) { const first = set.slots.find(s => s.main); if (first) SB.slot = first.id; }
  if (SB.shown) sbDeckSelect();   // the decks follow the set and the chosen slot
  if (SB.shown) sbGridRun();
}
async function sbReload() {
  const seq = ++SB.seq;
  // a file may have been replaced under the same name: its energy is asked about again, its waveform read again
  SB.checked = new Set();
  SB.peaks = new Map();
  SB.held.clear();
  for (const [key, bpm] of SB.grids) if (bpm == null) SB.grids.delete(key);   // a file that gave none is asked again
  try {
    const [s, lib] = await Promise.all([api('/api/sets', { op: 'list' }), api('/api/sets/library', {})]);
    sbTakeSets(s, seq);
    SB.files = new Map(lib.files.map(f => [f.path, f]));
    SB.err = null;
  } catch (e) {
    if (!SB.sets) SB.err = e; else toast(errText(e), true);
  }
  if (!SB.shown) return;
  sbFix();
  sbPaint();
  sbEnergyRun();
  if (SB.tab === 'add') sbSourceRead();
}
/** one edit of the chosen set; the answer's sets become the page's */
async function sbOp(op, data) {
  const set = sbSet(), seq = ++SB.seq;
  const tempo = op === 'tempo_set' ? { bpm: data.bpm } : null;
  if (tempo) SB.tempoSent.set(set.id, tempo);
  // the answer to an older one leaves the newer tempo waiting
  const answered = () => { if (tempo && SB.tempoSent.get(set.id) === tempo) SB.tempoSent.delete(set.id); };
  try {
    const r = await api('/api/sets', { op, ...(set && op !== 'create' ? { id: set.id } : {}), ...data });
    answered();
    sbTakeSets(r, seq);
    if (op === 'create') sbRemember(r.id);
    sbFix();
    sbPaint();
    sbEnergyRun();
    return r;
  } catch (e) {
    answered();
    toast(errText(e), true);
    if (e.code === 'set_gone') sbReload();
    else if (tempo) sbPaint(['tempo']);   // the field goes back to the stored tempo
    return null;
  }
}
const sbUndoAct = (ref, back) => ref ? { label: t('common.undo'), onclick: async () => {
  const d = SB.deck, unsaved = !!d && !!d.b && !sbDeckBase(d).saved;
  await undoRefs([ref]);
  if (back) sbRemember(back);
  await sbReload();
  if (unsaved && SB.deck === d) sbDeckFollow(d);
  sbDeckPaint();   // an open preview shows what is saved for its pair
} } : null;
/** an edit that says what it did: the toast has its Undo (nothing changed: no toast). Answers as sbOp */
async function sbPlace(op, data, text) {
  const r = await sbOp(op, data);
  if (r && r.undo_ref) toast(text, false, 0, sbUndoAct(r.undo_ref));
  return r;
}
/** a removal: no confirmation, a toast with Undo */
const sbRemove = sbPlace;
/** what a toast says of a track put into a slot of the set shown */
function sbPutText(slotId, path, as) {
  const set = sbSet(), n = set.slots.findIndex(s => s.id === slotId) + 1;
  return t(as === 'alt' ? 'setbuilder.slots.setAlt' : 'setbuilder.slots.setMain', { n, name: sbTrack(path, sbScale(set)).title });
}
const sbPut = (slot, path, as) => sbPlace('put', { slot, path, as }, sbPutText(slot, path, as));
/** a slot goes to place `at`, counted from 0 */
const sbMove = (slot, at) => sbPlace('slot_move', { slot, at }, t('setbuilder.slots.moved', { n: at + 1 }));
/** a new slot holding `path`, at `at` (the end of the set without it) */
function sbAddSlot(path, at) {
  const set = sbSet(), end = sbSlotCount(set);
  return sbPlace('slot_add', { path, ...(at != null ? { at } : {}) },
    t('setbuilder.slots.added', { n: Math.min(at != null ? at : end, end) + 1, name: sbTrack(path, sbScale(set)).title }));
}
/** another set is chosen: the pair of the one before goes off the decks */
function sbRemember(id) {
  if (SB.deck && SB.deck.set !== id) sbDeckClose();
  if (SB.setId !== id) { SB.cand = null; SB.decksEmpty = ''; }
  SB.setId = id;
  setPref('setBuilderSet', id);
}

/* ---------- the energy ---------- */
/** how often the running measurement may redraw the hints, ms */
const SB_HINTS_MS = 5000;
/** measures the energy of the set's tracks, one file at a time, until none is left or the page or set changes.
 *  After a reload every track is asked about again, as a file may have been replaced; the server answers the
 *  unchanged ones at once, and the old numbers stay until then. An answer to a request from before the reload is
 *  dropped whole: it may come last and hold the replaced file's numbers. Only the energy facts are written, in
 *  place; the hints, whose order and scores change with them, are redrawn at the end and now and then on the way */
async function sbEnergyRun() {
  const seq = ++SB.eSeq;
  let paths = sbSetPaths(sbSet()).filter(p => { const f = sbFile(p); return f && !f.cloud_only && !SB.checked.has(p); });
  sbEnergyProg(paths);
  while (SB.shown && paths.length) {
    const checked = SB.checked;   // a reload while the server answers starts a new one, which this answer is not for
    let r;
    try { r = await api('/api/sets/energy', { paths }); }
    catch {
      if (seq === SB.eSeq) SB.enProg = null;   // nothing more comes this time: no line that waits for it
      if (seq === SB.eSeq && checked === SB.checked && SB.shown) sbHintsRefresh();
      return;
    }
    if (checked !== SB.checked) return;
    Object.assign(SB.energy, r.energy);
    const left = paths.filter(p => !(p in r.energy));
    for (const p of paths) if (p in r.energy) checked.add(p);
    if (seq !== SB.eSeq || !SB.shown) return;
    const last = !left.length || left.length === paths.length;
    paths = last ? [] : left;
    sbEnergyProg(paths);
    sbEnergyRefresh();
    if (last || Date.now() - SB.hintsAt >= SB_HINTS_MS) sbHintsRefresh();
  }
}
/** how far the measurement of the chosen set is: `left` still to be measured of the set's tracks that can be
 *  (SB.enProg {done, total}, null when none is left); the numbers on the set scale may still move meanwhile */
function sbEnergyProg(left) {
  const total = sbSetPaths(sbSet()).filter(p => { const f = sbFile(p); return f && !f.cloud_only; }).length;
  SB.enProg = left.length ? { done: Math.max(0, total - left.length), total } : null;
}
/** the line that says the energy is still being measured, with a bar; empty once it is done */
function sbEnergyProgHtml() {
  return `<div class="sbl-enprog" id="sbl-enprog" role="status" aria-live="polite">${sbEnergyProgInner()}</div>`;
}
function sbEnergyProgInner() {
  const g = SB.enProg;
  return `${g ? `<span>${esc(t('setbuilder.track.enProg', { n: g.done, of: g.total }))}</span><span class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${g.total}" aria-valuenow="${g.done}"><i style="width:${Math.round(100 * g.done / Math.max(1, g.total))}%"></i></span>` : ''}`;
}
/** the two paints of the measurement. Neither happens while a press is on or something is dragged: a node that
 *  is replaced or moves then would lose the click or the drop. Held back, they are done when that is over
 *  (sbPointerUp); the numbers are in SB.energy already */
function sbEnergyRefresh() {
  SB.energyHeld = SB.down || !!SB.drag;
  if (!SB.energyHeld) sbPaintEnergy();
}
function sbHintsRefresh() {
  SB.hintsHeld = SB.down || !!SB.drag;
  if (SB.hintsHeld) return;
  SB.hintsAt = Date.now();
  sbPaint(['hints']);
}
/** the grids the chosen set's tempo from its tracks lacks are asked for, after the decks' own; what shows the tempo is drawn
 *  again with them */
async function sbGridRun() {
  const set = sbSet();
  if (!set || set.bpm > 0 || !sbGridTodo(set).length) return;
  if (SB.deck) await SB.deck.ready;
  await sbGrids(set);
  if (SB.shown) sbTempoRefresh();
}
/** held back as the two paints of the energy are; a tempo being typed keeps its field */
function sbTempoRefresh() {
  SB.tempoHeld = SB.down || !!SB.drag;
  if (SB.tempoHeld) return;
  const typing = !!document.activeElement && document.activeElement.id === 'sbl-tempo';
  sbPaint(typing ? ['bank', 'set', 'hints'] : ['tempo', 'bank', 'set', 'hints']);
  if (typing) SB.tempoStale = true;
  sbDeckSelect();
}
/** the tempo field is left and its group waited for that. A number typed into it has been committed by now (change
 *  comes before blur), and that answer draws the group. The focus is moving while blur runs, so only after it */
function sbTempoBlur() {
  setTimeout(() => { if (SB.tempoStale && SB.shown) sbTempoRefresh(); }, 0);
}
/** a native select keeps the release of its button to itself, and the hints hold no select */
function sbPointerDown(e) { SB.down = !(e.target && e.target.tagName === 'SELECT'); }
/** the end of a press (a release, a cancelled press, Space let go, the window left) or of a drag. The click comes
 *  after the release, so only once it has been dispatched. While a drag still runs, both paints stay held */
function sbPointerUp() {
  setTimeout(() => {
    SB.down = false;
    if (SB.energyHeld) sbEnergyRefresh();
    if (SB.hintsHeld) sbHintsRefresh();
    if (SB.tempoHeld) sbTempoRefresh();
    if (SB.transHeld) sbTransPaint();
  }, 0);
}
/** Space presses a button when it is let go, so until then it is a press like the pointer's. Enter clicks at once,
 *  and a space typed into a field presses nothing */
function sbKeyDown(e) { if (e.key === ' ' && e.target && e.target.closest && e.target.closest('button, [role=button]')) SB.down = true; }
function sbKeyUp(e) { if (e.key === ' ') sbPointerUp(); }
/** what the page watches on the document while it is shown; the window's blur too, as after it the release may
 *  never come */
const SB_PRESS = [['pointerdown', sbPointerDown], ['pointerup', sbPointerUp], ['pointercancel', sbPointerUp], ['keydown', sbKeyDown], ['keyup', sbKeyUp]];

/* ---------- painting ---------- */
/** the controls that go with their row once used: "+" in Add tracks (the row says it is in the Bank then) and a
 *  hint's buttons (the hint leaves the list). Answers all of the same kind, in page order; none for another key */
function sbFocusPeers(key) {
  const kind = key.startsWith('add:one:') ? ['add:one:', ''] : key.startsWith('add:end:') ? ['add:end:', ''] : key.startsWith('hint:') ? ['hint:', key.slice(key.lastIndexOf(':'))] : null;
  return kind ? [...document.querySelectorAll('[data-sbk]')].filter(x => x.dataset.sbk.startsWith(kind[0]) && x.dataset.sbk.endsWith(kind[1])) : [];
}
/** what a redraw keeps: the scroll places and the focused control with its caret */
function sbKeep() {
  document.querySelectorAll('#sbl-root [data-sbscroll]').forEach(el => { SB.scroll[el.dataset.sbscroll] = el.scrollTop; });
  const a = document.activeElement, k = a && a.closest ? a.closest('[data-sbk]') : null;
  SB.focus = k ? { key: k.dataset.sbk, from: a.selectionStart, to: a.selectionEnd, at: sbFocusPeers(k.dataset.sbk).indexOf(k) }
    : a && a.id && a.closest && a.closest('#sbl-root') ? { id: a.id } : null;   // the shared list parts name theirs by id
}
function sbRestore() {
  document.querySelectorAll('#sbl-root [data-sbscroll]').forEach(el => { el.scrollTop = SB.scroll[el.dataset.sbscroll] || 0; });
  const f = SB.focus;
  SB.focus = null;
  if (!f) return;
  if (f.id) { const el = document.getElementById(f.id); if (el) el.focus({ preventScroll: true }); return; }
  const byKey = key => [...document.querySelectorAll('[data-sbk]')].find(x => x.dataset.sbk === key);
  let el = byKey(f.key);
  if (!el && f.at >= 0) {   // its row is gone: the one in its place, else where that list is worked from
    const peers = sbFocusPeers(f.key);
    el = peers[Math.min(f.at, peers.length - 1)] || byKey(f.key.startsWith('hint:') ? 'slot:' + SB.slot : 'addq');
  }
  if (el && !el.matches('button, input, select, textarea, [tabindex]')) el = el.querySelector('button, input, select, [tabindex]');
  if (!el) return;
  el.focus({ preventScroll: true });
  if (typeof f.from === 'number' && el.setSelectionRange) try { el.setSelectionRange(f.from, f.to); } catch { /* a field without a caret */ }
}
/** the width below which the three columns do not fit: the Bank and the hints share a column then (from 1180 px up) */
const SB_NARROW = '(max-width: 1179px)';
const sbNarrow = () => !!SB.mq && SB.mq.matches;
/** the left column holds Hints, Bank and Add tracks as tabs, with the set beside it: in a narrow window */
const sbTabbed = () => sbNarrow();
/** the tab of the left column (tabbed): the one chosen, else Hints once a slot is chosen, else the Bank's own tab */
const sbLeft = () => SB.leftTab || (SB.slot ? 'hints' : SB.tab);
/** a drop or a menu that puts a track into the set keeps the tab it was started from, whatever the chosen slot does to the default */
const sbLeftPin = () => { if (!SB.leftTab) SB.leftTab = sbLeft(); };
const SB_PARTS = { bank: () => SB.fold.bank ? sbRailHtml('bank') : sbBankHtml(), set: () => sbSlotsHtml(), hints: () => SB.fold.hints ? sbRailHtml('hints') : sbHintsHtml() };
/** a column folds to its rail and opens again; kept as the preference of that column. The columns are laid out again */
const SB_FOLD = { bank: ['setBuilderBank', 'setbuilder.bank.title', 'setbuilder.fold.hideBank', 'setbuilder.fold.showBank'],
  hints: ['setBuilderHints', 'setbuilder.hints.title', 'setbuilder.fold.hideHints', 'setbuilder.fold.showHints'],
  left: ['setBuilderLeft', 'setbuilder.fold.left', 'setbuilder.fold.hideLeft', 'setbuilder.fold.showLeft'] };
function sbFold(which) {
  if (!SB_FOLD[which]) return;
  SB.fold[which] = !SB.fold[which];
  setPref(SB_FOLD[which][0], SB.fold[which] ? 'hidden' : 'shown');
  if (SB.shown) render();
  const el = [...document.querySelectorAll('[data-sbk]')].find(x => x.dataset.sbk === 'fold:' + which);
  if (el) el.focus({ preventScroll: true });
}
/** the button in a column's head that folds it, and the one on its rail that opens it again. Left and right chevrons point
 *  where the column goes (the Bank and the left column fold to the left, the hints to the right) */
function sbFoldBtn(which, folded) {
  const [, , hide, show] = SB_FOLD[which], label = t(folded ? show : hide), toRight = (which === 'hints') !== folded;
  const id = which === 'left' ? 'sbl-left' : 'sbl-' + which;
  return `<button class="btn btn-ghost btn-icon btn-sm sbl-fold" data-sbk="fold:${which}" title="${esc(label)}" aria-label="${esc(label)}" aria-expanded="${!folded}" aria-controls="${id}" onclick="sbFold('${which}')">${icon(toRight ? 'chevronRight' : 'chevronLeft')}</button>`;
}
/** a folded column: its button at the top and its name written along the rail */
function sbRailHtml(which) {
  return `${sbFoldBtn(which, true)}<span class="sbl-rail-name">${esc(t(SB_FOLD[which][1]))}</span>`;
}
/** one part drawn again. In tabbed columns the Bank and the hints are one column, drawn when the tab shown is theirs */
function sbPaintPart(p) {
  // with the Show menu open only the hint list is drawn: the menu hangs from the button above it
  const list = p === 'hints' && typeof MENU !== 'undefined' && MENU && MENU.classList.contains('show-pop') && document.getElementById('sbl-hint-list');
  if (list) { list.innerHTML = sbHintListHtml(); return; }
  if (p === 'set' || !sbTabbed()) { const el = document.getElementById('sbl-' + p); if (el) el.innerHTML = SB_PARTS[p](); return; }
  const el = document.getElementById('sbl-left');
  if (el && (p === 'hints') === (sbLeft() === 'hints')) el.innerHTML = SB.fold.left ? sbRailHtml('left') : sbLeftHtml();
}
/** the named parts drawn again, the rest (and an open menu) left alone */
function sbPaint(parts = ['head', 'tempo', 'bank', 'set', 'hints']) {
  if (PAGE !== 'setbuilder' || !SB.shown) return;
  const root = document.getElementById('sbl-root');
  if (!root || root.dataset.state !== sbState() || (root.dataset.state === 'cols' && root.dataset.cols !== sbColsKey())) return render();
  if (root.dataset.state !== 'cols') return;
  sbKeep();
  for (const p of parts) {
    if (p === 'head') {
      $('#ph-actions').innerHTML = PAGES.setbuilder.actions();
      const sub = $('#ph-title .sub');
      if (sub) sub.innerHTML = PAGES.setbuilder.sub();
    } else if (p === 'tempo') sbTempoPaint();
    else sbPaintPart(p);
  }
  sbRestore();
  sbDraw();
}
/** the window crossed the width of the three columns: the columns are laid out again */
function sbNarrowChange() {
  const root = document.getElementById('sbl-root');
  if (SB.shown && root && root.dataset.state === 'cols' && root.dataset.cols !== sbColsKey()) render();
}
/** the play head and the waveform of the file in the bottom player */
function sbLoop() {
  cancelAnimationFrame(SB.raf);
  const step = () => {
    if (!SB.shown) return;
    const path = PLAYER.path || '';
    if (path !== SB.playing) { SB.playing = path; SB.drawn = -1; sbPaint(['bank', 'set', 'hints']); }
    const at = path && PLAYER.audio ? Math.round(PLAYER.audio.currentTime * 30) : 0;
    if (at !== SB.drawn) { SB.drawn = at; sbDraw(); }
    sbDeckFrame();
    SB.raf = requestAnimationFrame(step);
  };
  step();
}

/* ---------- the sets ---------- */
function sbAskName(title, ok, value) {
  return dialog({
    title: esc(title),
    body: `<div class="field"><label for="sbl-name">${esc(t('setbuilder.set.name'))}</label><input id="sbl-name" type="text" maxlength="100" value="${esc(value)}" autocomplete="off"></div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${esc(ok)}</button>`,
    open(dlg, done) {
      const input = dlg.querySelector('#sbl-name');
      const take = () => { const v = input.value.trim(); if (v) done(v); else input.focus(); };
      dlg.querySelector('[data-a=ok]').onclick = take;
      input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); take(); } };
      input.focus(); input.select();
    },
  });
}
async function sbNewSet() {
  const have = new Set((SB.sets || []).map(s => s.name)), base = t('setbuilder.set.defName');
  let free = base;
  for (let i = 2; have.has(free); i++) free = base + ' ' + i;
  const name = await sbAskName(t('setbuilder.set.newTitle'), t('setbuilder.set.create'), free);
  if (name) await sbOp('create', { name });
}
async function sbRenameSet() {
  const set = sbSet();
  if (!set) return;
  const name = await sbAskName(t('setbuilder.set.renameTitle'), t('setbuilder.set.save'), set.name);
  if (name) await sbOp('rename', { id: set.id, name });
}
async function sbDeleteSet() {
  const set = sbSet();
  if (!set) return;
  await sbTransFlush();
  const r = await sbOp('delete', { id: set.id });
  if (r && r.undo_ref) toast(t('setbuilder.set.deleted', { name: set.name }), false, 0, sbUndoAct(r.undo_ref, set.id));
}
/** the set as an M3U8 playlist file (a save dialog), which rekordbox imports with File, Import, Import Playlist: in
 *  the order Export to rekordbox last used (the preference setBuilderExport) */
async function sbSaveM3u() {
  const set = sbSet();
  if (!set) return;
  const mode = ['alts', 'main', 'end'].includes(PREFS.setBuilderExport) ? PREFS.setBuilderExport : 'alts';
  try {
    await sbTransFlush();
    const r = await api('/api/sets/m3u', { id: set.id, mode });
    if (r.path) toast(tn('setbuilder.m3u.done', r.n, { path: shortPath(r.path) }));
  } catch (e) { toast(errText(e), true); }
}
/** the set as text, one tab-separated row per track: slot, role (main or alternative), artist, title, BPM, key,
 *  energy, the slot's target (its own, else its phase's band, "5–7" or "7"), length, the saved transition out of a main track into the next one (out, in,
 *  note) and the file */
function sbSetText(set) {
  const scale = sbScale(set), T = k => t('setbuilder.txt.' + k), cell = x => String(x ?? '').replace(/[\t\r\n]+/g, ' ');
  const st = sbSetTime(set), now = sbPlanNow(set);
  const aim = i => {
    const own = set.slots[i].aim, band = own != null ? [own, own] : now.slots[i].band;
    return !band ? '' : band[0] === band[1] ? band[0] : band[0] + '–' + band[1];
  };
  const out = [set.name, [tn('setbuilder.sub.slots', sbSlotCount(set)), st.len ? t('setbuilder.sub.len', { len: sbLen(st.len) }) : '',
    st.saved ? t('setbuilder.sub.trans', { n: st.saved, of: st.pairs }) : ''].filter(Boolean).join(' · '), '',
    ['slot', 'role', 'artist', 'title', 'bpm', 'key', 'energy', 'aim', 'len', 'out', 'in', 'note', 'file'].map(T).join('\t')];
  const ms = v => v == null ? '' : sbLen(v / 1000);
  set.slots.forEach((s, i) => {
    if (!s.main) return;
    const nx = set.slots.slice(i + 1).find(x => x.main), tr = nx ? sbPair(set, s.main, nx.main) : null;
    for (const p of [s.main, ...s.alts]) {
      const x = sbTrack(p, scale), main = p === s.main, f = sbFile(p);
      out.push([i + 1, T(main ? 'main' : 'alt'), x.artist, x.title, x.bpm ? sbBpm(x.bpm) : '', x.key || x.shown || '', x.energy || '', aim(i),
        f && f.dur ? sbLen(f.dur) : '', main && tr ? ms(tr.out_ms) : '', main && tr ? ms(tr.in_ms) : '', main && tr ? tr.note : '', p].map(cell).join('\t'));
    }
  });
  return out.join('\n') + '\n';
}
async function sbSaveTxt() {
  await sbTransFlush();
  const set = sbSet();
  if (!set) return;
  try {
    const r = await api('/api/sets/txt', { id: set.id, text: sbSetText(set) });
    if (r.path) toast(t('setbuilder.txt.done', { path: shortPath(r.path) }));
  } catch (e) { toast(errText(e), true); }
}
/** the energy scale: the set's (stretched over its tracks) or the fixed one; every number is drawn again */
function sbEnergyScaleSet(v) {
  setPref('setBuilderEnergyScale', v);
  sbPaint();
  if (typeof sbDeckPaint === 'function') sbDeckPaint();
}
/** the hint ranking in use (the preference setBuilderHintAlgo, a beta choice): one of SB_ALGOS, 'weighted' at first */
const sbAlgo = () => SB_ALGOS.includes(PREFS.setBuilderHintAlgo) ? PREFS.setBuilderHintAlgo : 'weighted';
function sbAlgoSet(v) {
  setPref('setBuilderHintAlgo', v);
  sbPaint();
}
/** what the rankings need besides the tracks: the algorithm, the set scale's range, the saved transitions and the
 *  energies (scale in use) of up to 3 main tracks beyond the slot's neighbours and the slot's band, for the set's
 *  arc */
function sbAlgoCtx(set, i, scale) {
  const mains = (_i, dir) => {
    const out = [];
    for (let j = sbNeighbourAt(set, i, dir), k = j; k >= 0 && out.length < 3;) {
      k = sbNeighbourAt(set, k, dir);
      if (k < 0) break;
      out.push(scale[set.slots[k].main] || null);
    }
    return out;
  };
  const before = mains(i, -1).reverse(), after = mains(i, 1);
  return { algo: sbAlgo(), range: sbEnergyInSet() ? sbEnergyRange(sbEnergyItems(set)) : null,
    trans: (a, b) => sbPair(set, a, b), arc: { before, after }, want: sbHintWant(), aim: sbTargetOf(set, i), setBpm: sbTempoNow() };
}
function sbSetMenu(anchor) {
  showMenu(anchor, [
    ...(DATA && DATA.can_pick ? [{ label: t('setbuilder.m3u.menu'), icon: 'download', onclick: sbSaveM3u },
      { label: t('setbuilder.txt.menu'), icon: 'file', onclick: sbSaveTxt }, '-'] : []),
    { header: true, label: t('setbuilder.enScale.title') },
    { label: t('setbuilder.enScale.set'), checked: sbEnergyInSet(), hint: t('setbuilder.enScale.setTip'), onclick: () => sbEnergyScaleSet('set') },
    { label: t('setbuilder.enScale.fixed'), checked: !sbEnergyInSet(), hint: t('setbuilder.enScale.fixedTip'), onclick: () => sbEnergyScaleSet('fixed') },
    '-',
    { header: true, label: t('setbuilder.algo.title') },
    { label: t('setbuilder.algo.weighted'), checked: sbAlgo() === 'weighted', hint: t('setbuilder.algo.weightedTip'), onclick: () => sbAlgoSet('weighted') },
    { label: t('setbuilder.algo.strict'), checked: sbAlgo() === 'strict', hint: t('setbuilder.algo.strictTip'), onclick: () => sbAlgoSet('strict') },
    { label: t('setbuilder.algo.mix'), checked: sbAlgo() === 'mix', hint: t('setbuilder.algo.mixTip'), onclick: () => sbAlgoSet('mix') },
    { label: t('setbuilder.algo.arc'), checked: sbAlgo() === 'arc', hint: t('setbuilder.algo.arcTip'), onclick: () => sbAlgoSet('arc') },
    '-',
    { label: t('setbuilder.set.rename'), icon: 'pencil', onclick: sbRenameSet },
    { label: t('setbuilder.set.delete'), icon: 'trash', danger: true, onclick: sbDeleteSet },
  ]);
}
/* ---------- a slot's own target ---------- */
/** one slot's own target (null: none, the set plan's then); the toast's Undo gives back what it had */
async function sbAimSet(slotId, v) {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === slotId) : -1;
  if (i < 0) return;
  const was = set.slots[i].aim ?? null;
  if (was === v) return;
  const r = await sbOp('aim_set', { aims: { [slotId]: v } });
  if (r && !r.unchanged) toast(t(v == null ? 'setbuilder.plan.unset' : 'setbuilder.plan.set', { n: i + 1, e: v }), false, 0,
    { label: t('common.undo'), onclick: () => sbOp('aim_set', { id: set.id, aims: { [slotId]: was } }) });
}
/** the choice of a slot's own target, from its More */
function sbAimMenu(anchor, slotId) {
  const set = sbSet(), slot = set && set.slots.find(s => s.id === slotId);
  if (!slot) return;
  const item = (v, label) => ({ label, checked: (slot.aim ?? null) === v, onclick: () => sbAimSet(slotId, v) });
  showMenu(anchor, [
    { header: true, label: t('setbuilder.plan.aim') },
    ...Array.from({ length: 10 }, (_, k) => item(k + 1, t('setbuilder.track.energy', { n: k + 1 }))),
    '-',
    item(null, t('setbuilder.plan.noAim')),
  ]);
}
/** the tag of a slot with a target of its own */
const sbAimTag = s => s.aim ? `<span class="sbl-aim">${tag(t('setbuilder.plan.tag', { n: s.aim }), 'outline', '', t('setbuilder.plan.tagTip'))}</span>` : '';
function sbPick(id) {
  if (id === SB.setId) return;
  sbRemember(id);
  SB.slot = ''; SB.hintSel = ''; SB.hintOwn = ''; SB.scroll = {}; SB.lim = null;
  sbFix();
  sbPaint();
  sbEnergyRun();
}
/* ---------- the slots ---------- */
const sbPair = (set, a, b) => set.trans.find(x => x.a === a && x.b === b) || null;
/** between two slots, one line under the slot's gutter rule: "Listen together", "Preview transition" and, when the pair is saved,
 *  its mark */
function sbBetweenHtml(set, s, next) {
  const a = sbSlotTrack(set, s), b = sbSlotTrack(set, next), saved = sbPair(set, a, b), tip = saved ? saved.note || t('setbuilder.mix.saved') : '';
  const args = `${sbArg(a)}, ${sbArg(b)}, ${sbArg(s.id)}, ${sbArg(next.id)}`;
  return `<div class="sbl-between">
    <button class="btn btn-ghost btn-sm" data-sbk="${esc('listen:' + s.id)}" title="${esc(sbTip(t('setbuilder.listen.btn'), 'sb.listen'))}" onclick="sbListen(${args})">${icon('headphones')}${esc(t('setbuilder.listen.btn'))}</button>
    <button class="btn btn-ghost btn-sm" data-sbk="${esc('between:' + s.id)}" onclick="sbDeckOpen(${args})" title="${esc(sbTip(tip || t('setbuilder.mix.preview'), 'sb.preview'))}">${icon(saved ? 'pin' : 'sliders')}${esc(t('setbuilder.mix.preview'))}${saved ? tag(t('setbuilder.mix.tagSaved'), 'ok') : ''}</button>
  </div>`;
}
/** a tooltip with the keys that do the same: the label, then the keys as they are set now (an action without one is left out) */
function sbTip(label, ...ids) {
  const keys = ids.map(kbText).filter(Boolean).join(' / ');
  return keys ? label + ' · ' + keys : label;
}
/** the "Listen together" of an alternative or a hint `p` of a slot: the transition into it, marked when that pair is saved;
 *  `ids` are the keys its tooltip names */
function sbListenBtn(set, slot, p, key, ...ids) {
  const pair = sbPairInto(set, slot, p);
  if (!pair) return '';
  const saved = sbPair(set, pair.a, pair.b);
  const label = saved ? t('setbuilder.listen.saved') + (saved.note ? ': ' + saved.note : '') : t('setbuilder.listen.btn');
  return sbIconBtn(saved ? 'pin' : 'headphones', label, `sbListenInto(${sbArg(slot.id)}, ${sbArg(p)})`, key, '', sbTip(label, ...ids));
}
/** the index of the nearest slot before `i` (dir -1) or after it (dir 1) that has a main track, -1 when none */
function sbNeighbourAt(set, i, dir) {
  for (let j = i + dir; j >= 0 && j < set.slots.length; j += dir) if (set.slots[j].main) return j;
  return -1;
}
/** the main track of the nearest slot before `i` (dir -1) or after it (dir 1) that has one */
function sbNeighbour(set, i, dir) {
  const j = sbNeighbourAt(set, i, dir);
  return j < 0 ? null : set.slots[j].main;
}
function sbSlotHtml(set, s, i, scale) {
  const n = i + 1, key = 'slot:' + s.id, zone = z => `data-zone="${z}" data-slot="${esc(s.id)}" ondragover="sbZoneOver(event)" ondrop="sbZoneDrop(event)" ondragleave="sbDragLeave(event)"`;
  const trail = sbIsTrail(set, s);   // the empty slot at the end: nothing to move or remove, the server keeps it there
  const more = trail ? '' : sbIconBtn('more', t('setbuilder.slots.more', { n }), `sbSlotMenu(this, ${sbArg(s.id)})`, key + ':more', ' aria-haspopup="menu"');
  const fits = SB.slot === s.id ? sbSlotFits(set, i, scale) : null;
  const aim = sbAimTag(s);
  const main = s.main
    ? sbRowHtml(sbTrack(s.main, scale), { col: key, energy: true, layout: 'set', badge: true, lead: aim, acts: more }) + (fits ? sbFitHtml(fits, s.main) : '')
    : `<div class="sbl-row sbl-row-empty">${aim}<p class="sbl-drop">${esc(t('setbuilder.slots.drop'))}</p><div class="sbl-acts">${more}</div></div>`;
  const pick = sbPickOf(set, s);
  const alts = s.alts.map(p => sbRowHtml(sbTrack(p, scale), {
    col: key + ':alt', energy: true, layout: 'set', badge: true, alt: true, drag: { from: 'alt', slot: s.id },
    mark: pick === p ? tag(t('setbuilder.slots.inTrans'), 'info', '', t('setbuilder.slots.inTransTip')) : '',
    acts: sbIconBtn('sliders', t(pick === p ? 'setbuilder.slots.transMain' : 'setbuilder.slots.transAlt'), `sbAltTrans(${sbArg(s.id)}, ${sbArg(p)})`, key + ':tr:' + p, (sbFile(p) ? '' : ' disabled') + ` aria-pressed="${pick === p}"`)
      + sbListenBtn(set, s, p, key + ':pre:' + p, 'sb.listen')
      + sbIconBtn('more', t('setbuilder.slots.altMore'), `sbAltMenu(this, ${sbArg(s.id)}, ${sbArg(p)})`, key + ':more:' + p, ' aria-haspopup="menu"'),
  }) + (fits ? sbFitHtml(fits, p) : '')).join('');
  const label = t('setbuilder.slots.slot', { n });
  return `<div class="sbl-slot${SB.slot === s.id ? ' on' : ''}" data-slotid="${esc(s.id)}" onclick="sbSlotClick(event, ${sbArg(s.id)})">
    <div class="sbl-gut">
      <button class="sbl-slot-name tnum" data-sbk="${esc(key)}" aria-pressed="${SB.slot === s.id}" title="${esc(sbTip(label, 'sb.slotPrev', 'sb.slotNext'))}" aria-label="${esc(label)}" onclick="sbChoose(${sbArg(s.id)})">${n}</button>
      ${trail ? '' : `<span class="sbl-handle" draggable="true" data-from="handle" data-slot="${esc(s.id)}" title="${esc(t('setbuilder.slots.drag', { n }))}" ondragstart="sbDragStart(event)" ondragend="sbDragEnd()" aria-hidden="true">${SB_GRIP}</span>`}
    </div>
    <div class="sbl-slot-body">
      <div class="sbl-main" ${zone('main')}>${main}</div>
      <div class="sbl-alts" ${zone('alt')}>
        ${alts ? `<div class="sbl-lab">${esc(t('setbuilder.slots.alts'))}</div>${alts}` : ''}
        <p class="sbl-drop sbl-drop-alt">${esc(t('setbuilder.slots.dropAlt'))}</p>
      </div>
    </div>
  </div>`;
}
/** how the main track and each alternative of slot `i` fit the main tracks before and after it, by the ranking in use:
 *  { prev, next, by: {path → score answer}, main } (a track without a key or a BPM has none) */
function sbSlotFits(set, i, scale) {
  const s = set.slots[i], b = sbNeighbour(set, i, -1), a = sbNeighbour(set, i, 1);
  const prev = b ? sbTrack(b, scale) : null, next = a ? sbTrack(a, scale) : null;
  if (!prev && !next) return null;
  // the hints' energy filter only narrows the hint list: the tracks in the slot are judged by the plan or the guess
  const ctx = { ...sbAlgoCtx(set, i, scale), want: null }, by = {};
  for (const p of [s.main, ...s.alts].filter(Boolean)) {
    const tr = sbTrack(p, scale);
    if (!tr.noAn && tr.key) { const r = sbScoreBy(tr, prev, next, ctx); if (r.score != null) by[p] = r; }
  }
  return { prev, next, by, main: s.main };
}
/** a slot track's lines: its score, against the main track for an alternative, and how it follows the track before and
 *  leads into the one after (the hints' marks) */
function sbFitHtml(fits, p) {
  const r = fits.by[p];
  if (!r) return '';
  const m = fits.main !== p && fits.by[fits.main] ? r.score - fits.by[fits.main].score : null;
  const vs = m == null ? '' : tag(t(m === 0 ? 'setbuilder.fit.vsSame' : 'setbuilder.fit.vsMain', { d: sbSigned(m) }), m > 0 ? 'ok' : m < 0 ? 'warn' : '', '', t('setbuilder.fit.vsTip'));
  const line = (label, fit, isAfter) => fit ? `<div class="sbl-why"><span class="sbl-why-l trunc" title="${esc(label)}">${esc(label)}</span>${sbWhyHtml(fit, isAfter)}</div>` : '';
  return `<div class="sbl-fitbox"><div class="sbl-fit"><b class="sbl-score tnum" title="${esc(t('setbuilder.hints.score', { n: r.score }))}">${r.score}</b><span class="faint">${esc(t('setbuilder.fit.label'))}</span>${vs}</div>`
    + line(fits.prev ? t('setbuilder.hints.after', { name: fits.prev.title }) : '', r.prev, true)
    + line(fits.next ? t('setbuilder.hints.before', { name: fits.next.title }) : '', r.next, false) + '</div>';
}
/** an alternative becomes the slot's main: the toast says how the slot's score moves, with Undo (the old main back) */
async function sbMakeMain(slotId, p) {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === slotId) : -1;
  if (i < 0) return null;
  const was = set.slots[i].main, fits = sbSlotFits(set, i, sbScale(set));
  const a = fits && was && fits.by[was], b = fits && fits.by[p];
  return sbPlace('put', { slot: slotId, path: p, as: 'main' }, !was ? sbPutText(slotId, p, 'main')
    : a && b ? t('setbuilder.fit.swapped', { n: i + 1, a: a.score, b: b.score }) : t('setbuilder.fit.swappedPlain', { n: i + 1 }));
}
/** an alternative used in the transitions of its slot, or the main again when it already is: the rows between this
 *  slot and its neighbours (Preview transition, saved, cleared) and the decks then take it in the main's place */
function sbAltTrans(slotId, p) {
  const set = sbSet(), slot = set && set.slots.find(s => s.id === slotId);
  if (!slot || !slot.alts.includes(p) || !sbFile(p)) return;
  sbPickSet(set, slot, sbPickOf(set, slot) === p ? slot.main : p);
  sbPaint(['set']);
}
/** the empty slot that ends every set (src/sets.ts trailSlot): the place the next track goes */
const sbIsTrail = (set, s) => !!s && set.slots[set.slots.length - 1] === s && !s.main && !s.alts.length;
/** how many slots the set has, the empty one at the end left out */
const sbSlotCount = set => set.slots.length - (sbIsTrail(set, set.slots[set.slots.length - 1]) ? 1 : 0);
/** where each slot's main track plays in the set, at the tracks' own speed: from where the saved transition into
 *  it enters it (else its start, and its entry loop's passes after the first) to where the next track comes in (the
 *  saved transition's exit less its overlap; else its end), back to back. { spans: per slot [start, end] s (both
 *  the same, where the next one would start, for a slot without a track that is there), len (s), saved, pairs (of
 *  its transitions) } */
function sbSlotTimes(set) {
  const at = [];
  set.slots.forEach((s, i) => { if (s.main && sbFile(s.main)) at.push(i); });
  const mains = at.map(i => set.slots[i].main);
  const bpm = p => (typeof sbMainBpm === 'function' ? sbMainBpm(p) : sbFile(p).bpm) || null;
  const spans = new Array(set.slots.length);
  let ms = 0, saved = 0, done = 0;
  const gaps = to => { while (done < to) spans[done++] = [ms / 1000, ms / 1000]; };
  mains.forEach((p, i) => {
    const into = i > 0 ? sbPair(set, mains[i - 1], p) : null, out = i < mains.length - 1 ? sbPair(set, p, mains[i + 1]) : null;
    if (out) saved++;
    const leave = out ? sbTransOwn(out, bpm(p), bpm(mains[i + 1])).enter : (sbFile(p).dur || 0) * 1000;
    const own = Math.max(0, leave - (into ? into.in_ms : 0)) + (into ? sbTransOwn(into, bpm(mains[i - 1]), bpm(p)).hold : 0);
    gaps(at[i]);
    spans[done++] = [ms / 1000, (ms + own) / 1000];
    ms += own;
  });
  gaps(set.slots.length);
  return { spans, len: ms / 1000, saved, pairs: Math.max(0, mains.length - 1) };
}
/** how long the set plays, s, and how many of its transitions are saved: { len, saved, pairs } */
function sbSetTime(set) {
  const { len, saved, pairs } = sbSlotTimes(set);
  return { len, saved, pairs };
}
/** the facts of a set's length: the time, and how many transitions it counts when some are saved */
function sbLenFacts(set, text) {
  const st = sbSetTime(set);
  if (!st.len) return [];
  return [esc(text(sbLen(st.len))), st.saved ? esc(t('setbuilder.sub.trans', { n: st.saved, of: st.pairs })) : ''];
}
function sbSlotsHtml() {
  const set = sbSet(), scale = sbScale(set), now = sbPlanNow(set), open = sbPlanShown();
  SB.planBase = now.base;
  let phase = null;
  const list = sbBlank(set) ? '' : set.slots.map((s, i) => {
    const next = set.slots[i + 1];
    const between = s.main && next && next.main && sbFile(sbSlotTrack(set, s)) && sbFile(sbSlotTrack(set, next)) ? sbBetweenHtml(set, s, next) : '';
    const k = now.slots[i].phase, head = k != null && k !== phase ? sbPhaseHeadHtml(now, k) : '';
    phase = k;
    return head + sbSlotHtml(set, s, i, scale) + between;
  }).join('');
  return `<div class="sbl-head"><h3>${esc(t('setbuilder.slots.title'))}</h3><span class="sbl-meta sbl-set-meta">${factsHtml([esc(tn('setbuilder.sub.slots', sbSlotCount(set))), ...sbLenFacts(set, x => x)])}</span>
      <button type="button" class="btn btn-ghost btn-sm sbl-pl-toggle" data-sbk="plan:toggle" aria-expanded="${open}" aria-controls="sbl-plan" onclick="sbPlanToggle()">${icon(open ? 'chevronDown' : 'chevronRight')}${esc(t('setbuilder.plan.title'))}</button></div>
    <div class="sbl-plan" id="sbl-plan">${sbPlanHtml(set, scale)}</div>
    <div class="sbl-scroll" data-sbscroll="set" id="sbl-slots" ondragover="sbListOver(event)" ondrop="sbListDrop(event)" ondragleave="sbDragLeave(event)">
      ${list || `<p class="sbl-line faint">${esc(t('setbuilder.empty.set'))}</p>`}
    </div>`;
}
function sbSlotClick(e, id) {
  if (e.target.closest('button, [role=button], canvas, input')) return;
  sbChoose(id);
}
/** another slot: the pair picked by hand goes, and playback stops; only Listen together starts sound. The slot is
 *  brought into view in the list (whichever way it was chosen: a click, a hint, the deck's picker) */
function sbChoose(id) {
  // what was chosen in Show holds for one slot's hints: another slot's energy goes by the set plan again
  if (id !== SB.slot) { SB.cand = null; SB.hintSel = ''; SB.hintOwn = ''; sbDeckPause(); }
  SB.slot = id;
  sbPaint(['set', 'hints']);
  sbDeckSelect();
  sbSlotReveal(id);
}
function sbSlotReveal(id) {
  const box = document.querySelector('#sbl-slots'), el = [...document.querySelectorAll('#sbl-slots .sbl-slot')].find(x => x.dataset.slotid === id);
  if (box && el) sbScrollIn(box, el);
}
/** scrolls `box` alone, by the least that shows `el` whole (its top when it is the taller one); scrollIntoView
 *  would scroll the page too */
function sbScrollIn(box, el) {
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), top = b.top + (box.clientTop || 0);
  const under = r.bottom - (top + (box.clientHeight || b.height));
  if (r.top < top) box.scrollTop -= top - r.top;
  else if (under > 0) box.scrollTop += Math.min(under, r.top - top);
}
/** a new slot, at `at` (the end without it), holding `path` when given; it becomes the chosen one */
async function sbNewSlot(path, at) {
  if (path) sbLeftPin();
  const r = path ? await sbAddSlot(path, at) : await sbOp('slot_add', at != null ? { at } : {});
  if (r && r.id) sbChoose(r.id);
}
/** the track goes into a new slot at the end of the set; the chosen slot, the hints and what plays stay */
function sbToEnd(path) {
  sbLeftPin();
  return sbAddSlot(path);
}
/** an alternative's More: Make main (its file must be there) and Remove */
function sbAltMenu(anchor, slotId, p) {
  showMenu(anchor, [
    { label: t('setbuilder.slots.makeMain'), icon: 'swap', disabled: !sbFile(p), onclick: () => sbMakeMain(slotId, p) },
    '-',
    { label: t('setbuilder.slots.removeAlt'), icon: 'x', danger: true, onclick: () => sbRemove('alt_remove', { slot: slotId, path: p }, t('setbuilder.slots.altRemoved')) },
  ]);
}
function sbSlotMenu(anchor, id) {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === id) : -1;
  if (i < 0) return;
  showMenu(anchor, [
    { label: t('setbuilder.slots.up'), hint: sbTip(t('setbuilder.slots.up'), 'sb.slotUp'), icon: 'arrowUp', disabled: i === 0, onclick: () => sbMove(id, i - 1) },
    { label: t('setbuilder.slots.down'), hint: sbTip(t('setbuilder.slots.down'), 'sb.slotDown'), icon: 'arrowDown', disabled: i >= sbSlotCount(set) - 1, onclick: () => sbMove(id, i + 1) },
    '-',
    { label: t('setbuilder.plan.aim'), icon: 'sliders', onclick: () => sbAimMenu(anchor, id) },
    '-',
    { label: t('setbuilder.slots.remove'), hint: sbTip(t('setbuilder.slots.remove'), 'sb.slotRemove'), icon: 'trash', danger: true, onclick: () => sbRemove('slot_remove', { slot: id }, t('setbuilder.slots.removed')) },
  ]);
}

/* ---------- the keys ---------- */
/** a step to the slot before (dir -1) or after it (dir 1); the focus on a slot's number goes along */
function sbSlotStep(dir) {
  const set = sbSet(), i = set.slots.findIndex(s => s.id === SB.slot);
  const j = i < 0 ? 0 : Math.max(0, Math.min(set.slots.length - 1, i + dir));
  const to = set.slots[j];
  if (!to || to.id === SB.slot) return;
  const a = document.activeElement, onNumber = !!(a && a.closest && a.closest('[data-sbk^="slot:"].sbl-slot-name'));
  sbChoose(to.id);
  if (onNumber) { const el = [...document.querySelectorAll('.sbl-slot-name')].find(x => x.dataset.sbk === 'slot:' + to.id); if (el) el.focus({ preventScroll: true }); }
}
/** the hint before (dir -1) or after (dir 1) the one heard last is heard: the transition into it plays, the chosen slot stays */
function sbHintStep(dir) {
  const h = sbHintList();
  if (h.why || !h.ranked.length) return;
  if (sbTabbed() && sbLeft() !== 'hints') sbLeftTab('hints');
  const at = h.ranked.findIndex(x => x.track.path === SB.hintSel);
  const j = at < 0 ? (dir > 0 ? 0 : h.ranked.length - 1) : Math.max(0, Math.min(h.ranked.length - 1, at + dir));
  const p = h.ranked[j].track.path;
  if (p === SB.hintSel && at >= 0) return;
  SB.hintSel = p;
  sbListenInto(h.slot.id, p);
  sbPaint(['hints']);
  const row = document.querySelector('.sbl-row.heard'), box = row && row.closest('.sbl-scroll');
  if (box) sbScrollIn(box, row);
}
/** the hint heard last goes into the chosen slot, as its track or as an alternative */
function sbHintPut(as) {
  const h = sbHintList();
  if (h.why || !h.ranked.some(x => x.track.path === SB.hintSel)) return;
  return sbPut(h.slot.id, SB.hintSel, as);
}
/** the pair the keys sb.listen and sb.preview play: the hint heard last into the chosen slot, else the chosen slot's
 *  track and the next slot's, else the slot before's and the chosen one's. Calls `fn(a, b, slot, bslot)` */
function sbKeyPair(fn) {
  const set = sbSet(), i = set.slots.findIndex(s => s.id === SB.slot), slot = set.slots[i];
  if (!slot) return;
  if (SB.hintSel) {
    const pair = sbPairInto(set, slot, SB.hintSel);
    if (pair) return fn(pair.a, pair.b, pair.slot, pair.bslot);
  }
  const me = sbSlotTrack(set, slot), k = sbNeighbourAt(set, i, 1), j = sbNeighbourAt(set, i, -1);
  if (me && k >= 0 && sbFile(me) && sbFile(sbSlotTrack(set, set.slots[k]))) return fn(me, sbSlotTrack(set, set.slots[k]), slot.id, set.slots[k].id);
  if (me && j >= 0 && sbFile(me) && sbFile(sbSlotTrack(set, set.slots[j]))) return fn(sbSlotTrack(set, set.slots[j]), me, set.slots[j].id, slot.id);
}
/** the chosen slot one place up or down; the empty slot at the end stays last */
function sbSlotShift(dir) {
  const set = sbSet(), i = set.slots.findIndex(s => s.id === SB.slot), at = i + dir;
  if (i < 0 || sbIsTrail(set, set.slots[i]) || at < 0 || at >= sbSlotCount(set)) return;
  return sbMove(SB.slot, at);
}
/** the chosen slot is removed (a toast with Undo, as from its menu) and the one after it is chosen */
async function sbSlotDrop() {
  const set = sbSet(), i = set.slots.findIndex(s => s.id === SB.slot), slot = set.slots[i];
  if (!slot || sbIsTrail(set, slot)) return;
  const then = (set.slots[i + 1] || set.slots[i - 1] || {}).id;
  await sbRemove('slot_remove', { slot: slot.id }, t('setbuilder.slots.removed'));
  const now = sbSet();
  if (then && now && now.slots.some(s => s.id === then)) sbChoose(then);
}
const SB_KEYS = {
  'sb.slotPrev': () => sbSlotStep(-1), 'sb.slotNext': () => sbSlotStep(1),
  'sb.hintPrev': () => sbHintStep(-1), 'sb.hintNext': () => sbHintStep(1),
  'sb.hintMain': () => sbHintPut('main'), 'sb.hintAlt': () => sbHintPut('alt'),
  'sb.listen': () => sbKeyPair(sbListen), 'sb.preview': () => sbKeyPair(sbDeckOpen),
  'sb.slotUp': () => sbSlotShift(-1), 'sb.slotDown': () => sbSlotShift(1), 'sb.slotRemove': sbSlotDrop,
};
/** the keys that may repeat while held: the steps through slots and hints */
const SB_KEYS_REPEAT = new Set(['sb.slotPrev', 'sb.slotNext', 'sb.hintPrev', 'sb.hintNext']);
/** the page's keys (KB_DEF group 'sb'): not while a field has the keyboard or a menu or dialog is open, nor while a drag
 *  runs; Enter on a focused button clicks it as ever */
function sbKeydown(e) {
  if (!SB.shown || e.defaultPrevented || e.isComposing || SB.drag || !sbSet() || sbBlank(sbSet())) return;
  const el = e.target, tag = el && el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return;
  if (document.querySelector('.overlay, .menu')) return;
  const id = kbFind(e, 'sb.'), fn = id && SB_KEYS[id];
  if (!fn) return;
  if ((e.key === 'Enter' || e.key === ' ') && el && el.closest && el.closest('button, a, [role=button], [role=tab]')) return;
  e.preventDefault();
  if (e.repeat && !SB_KEYS_REPEAT.has(id)) return;
  fn();
}

/* ---------- the hints ---------- */
const sbSigned = v => (v > 0 ? '+' : '') + I18N.num(v);
/** the three marks of one step (from the neighbour to the candidate, or on to the next). `after`: the
 *  candidate follows the neighbour, which decides whether a tempo match is the candidate's half or double */
function sbWhyHtml(fit, after) {
  const out = [], n = v => I18N.num(Math.abs(Math.round(v * 10) / 10));
  if (fit.key) {
    const kind = fit.key.kind;
    out.push(tag(t('setbuilder.hints.key.' + kind, { n: fit.key.step }), { fit: 'ok', joker: 'warn', far: 'bad' }[SB_KEY_LIGHT[kind]], '',
      t('setbuilder.explain.key.' + kind)));
  }
  if (fit.bpm) {
    const pct = sbSigned(Math.round(fit.bpm.pct * 10) / 10), half = fit.bpm.mult === (after ? 2 : .5);
    out.push(tag(t(fit.bpm.mult === 1 ? 'setbuilder.hints.bpm' : half ? 'setbuilder.hints.bpmHalf' : 'setbuilder.hints.bpmDouble', { pct }),
      fit.bpm.score >= SB_BPM.atGood ? 'ok' : fit.bpm.score > 0 ? '' : 'warn', '',
      t(fit.bpm.mult === 1 ? 'setbuilder.explain.bpm' : 'setbuilder.explain.bpmMult', { pct })));
  }
  if (fit.energy) {
    const d = fit.energy.diff;
    out.push(tag(d === 0 ? t('setbuilder.hints.energySame') : t('setbuilder.hints.energy', { diff: sbSigned(d) }), fit.energy.score === 1 ? 'ok' : '', '',
      t(d === 0 ? 'setbuilder.explain.energySame' : d > 0 ? 'setbuilder.explain.energyUp' : 'setbuilder.explain.energyDown', { n: n(d) })));
  }
  if (fit.mix) {
    const d = fit.mix.diff;
    out.push(tag(t('setbuilder.algo.mixTag', { diff: sbSigned(d) }), Math.abs(d) <= 1.5 ? 'ok' : Math.abs(d) >= 3 ? 'warn' : '', '',
      t(Math.abs(d) < .5 ? 'setbuilder.explain.mixSame' : d > 0 ? 'setbuilder.explain.mixUp' : 'setbuilder.explain.mixDown', { n: n(d) })));
  }
  if (fit.aim) {
    const a = fit.aim, aim = sbEnRange(a.lo, a.hi);
    // a range names its phase, one level only where it comes from
    const word = a.name && a.lo !== a.hi ? 'setbuilder.algo.aimTag_phase'
      : { plan: 'setbuilder.algo.aimTag_plan', filter: 'setbuilder.algo.aimTag_filter', guess: 'setbuilder.algo.aimTag_guess' }[a.from];
    out.push(tag(t(word, { aim, name: a.name }), a.light, '',
      t({ plan: 'setbuilder.explain.aimPlan', filter: 'setbuilder.explain.aimFilter', guess: 'setbuilder.explain.aimGuess' }[a.from], { aim })));
  }
  return out.join('');
}
/** a hint's energy against the track before the slot (without one: the track after it): 1 higher, 0 the same, -1
 *  lower, null when either is not measured yet. The same sign as its energy tag */
function sbHintEnergy(x) {
  const d = x.prev ? (x.prev.energy ? x.prev.energy.diff : null) : x.next && x.next.energy ? -x.next.energy.diff : null;
  return d == null ? null : Math.sign(d);
}
const SB_HINT_EN = { up: 1, same: 0, down: -1 };
/** the key choices: the traffic lights each lets through */
const SB_HINT_KEY = { fit: ['fit'], joker: ['joker'] };
/** a hint's traffic light against its neighbours: the worse of the two key changes (into it, out of it); 'none'
 *  when no key is known, which no key choice lets through */
function sbHintKey(x) {
  const lights = [x.prev && x.prev.key, x.next && x.next.key].filter(Boolean).map(k => SB_KEY_LIGHT[k.kind]);
  return !lights.length ? 'none' : lights.includes('far') ? 'far' : lights.includes('joker') ? 'joker' : 'fit';
}
/** the band "Energy in the phase" stands for: the chosen slot's, with a set plan; else null */
function sbHintBand() {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === SB.slot) : -1;
  return i >= 0 && sbPlanOf(set) ? sbTargetOf(set, i) : null;
}
const sbInBand = (x, band) => !!band && !!x.track.energy && sbBandDist(x.track.energy, band.lo, band.hi) === 0;
/** the key choices kept from before: the preference, else what an earlier version kept (Matching, or with the jokers) */
function sbHintKeys() {
  const v = PREFS.setBuilderHintKeys;
  if (Array.isArray(v)) return v;
  return { fit: ['fit'], joker: ['fit', 'joker'] }[PREFS.setBuilderHintKey] || [];
}
/** what the set arc takes from Show: the direction, when exactly one of Higher, Same or Lower is chosen for this slot */
function sbHintWant() {
  if (SB.hintOwn !== SB.slot) return undefined;
  const on = Object.keys(SB_HINT_EN).filter(k => SB_SHOW.has(k));
  return on.length === 1 ? SB_HINT_EN[on[0]] : undefined;
}
const sbHintOption = (id, test, more) => ({ id, label: 'setbuilder.hints.show.' + id, test, ...more });
const sbHintEnOption = k => sbHintOption(k, x => sbHintEnergy(x) === SB_HINT_EN[k], { tip: 'setbuilder.hints.show.' + k + 'Tip' });
/** the Show menu of the hints: any of the energy choices and any of the key choices */
const SB_SHOW = showFilter({
  id: 'setbuilder.hints', keep: false,
  groups: [
    { id: 'energy', options: [
      sbHintOption('phase', (x, c) => sbInBand(x, c.band), { tip: 'setbuilder.hints.show.phaseTip', when: () => !!sbHintBand() }),
      sbHintEnOption('up'), sbHintEnOption('same'), sbHintEnOption('down')] },
    { id: 'key', options: ['fit', 'joker'].map(k => sbHintOption(k, x => SB_HINT_KEY[k].includes(sbHintKey(x)), { tip: 'setbuilder.hints.show.' + k + 'Tip' })) },
  ],
  ctx: () => ({ band: sbHintBand() }),
  rows: () => sbHintAll().all || [],
  changed: () => {
    SB.hintOwn = SB.slot;
    setPref('setBuilderHintKeys', Object.keys(SB_HINT_KEY).filter(k => SB_SHOW.has(k)));
    SB.scroll.hints = 0;
    closeMenu();   // first: the shared part then opens the menu again on the new button
    sbPaint(['hints']);
  },
});
/** every hint for the chosen slot, best first: { set, slot, prev, next, all }, or { why } (the dictionary key of the
 *  line shown instead) */
function sbHintAll() {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === SB.slot) : -1;
  if (set && sbBlank(set)) return { why: 'setbuilder.empty.hints' };
  if (i < 0) return { why: 'setbuilder.hints.pick' };
  const before = sbNeighbour(set, i, -1), after = sbNeighbour(set, i, 1);
  if (!before && !after) return { why: 'setbuilder.hints.noNeighbour' };
  // not the slot's own tracks, nor the ones playing right before and after it
  const scale = sbScale(set), slot = set.slots[i], here = new Set([slot.main, ...slot.alts, before, after]);
  const prev = before ? sbTrack(before, scale) : null, next = after ? sbTrack(after, scale) : null;
  const list = set.bank.filter(p => !here.has(p) && sbFile(p)).map(p => sbTrack(p, scale));
  const all = sbRank(list, prev, next, sbAlgoCtx(set, i, scale));
  return all.length ? { set, slot, prev, next, all } : { why: 'setbuilder.hints.none' };
}
/** the hints as the list shows them: what Show lets through, the tracks no slot holds first (`free`, at most
 *  SB_ROWS), then the ones already in the set (`held`, a group that opens and closes); `ranked` is the rows on screen */
function sbHintList() {
  const h = sbHintAll();
  if (h.why) return h;
  const { set, all } = h, used = sbUsed(set);
  // until the menu is used for this slot, Show starts by the plan, with the key choices kept from before; the plan's
  // choice gives way when only tracks already in the set would be left
  if (SB.hintOwn !== SB.slot) {
    const band = sbHintBand(), free = all.filter(x => !used.has(x.track.path));
    SB_SHOW.set([...((free.length ? free : all).some(x => sbInBand(x, band)) ? ['phase'] : []), ...sbHintKeys()]);
  }
  const shown = SB_SHOW.apply(all);
  const free = shown.filter(x => !used.has(x.track.path)), held = shown.filter(x => used.has(x.track.path));
  const allUsed = all.every(x => used.has(x.track.path));
  const open = SB.usedOpen.has(set.id) ? SB.usedOpen.get(set.id) : allUsed;
  const rows = free.slice(0, SB_ROWS);
  return { ...h, shown: shown.length, cap: free.length > SB_ROWS ? SB_ROWS : 0, free: rows, held, open, allUsed, ranked: open ? [...rows, ...held] : rows };
}
/** the head of the group Already in the set */
function sbHintUsed() {
  const h = sbHintList();
  if (h.why) return;
  SB.usedOpen.set(h.set.id, !h.open);
  sbPaint(['hints']);
}
/** Add tracks, from the hints: its column or tab opens, also out of a folded rail */
function sbAddMore() {
  const rail = sbTabbed() ? 'left' : 'bank';
  if (SB.fold[rail]) sbFold(rail);
  sbTab('add');
}
/** one hint's row */
function sbHintRow(h, used, x) {
  const { set, slot, prev, next } = h, tr = x.track, key = 'hint:' + tr.path;
  const why = (label, fit, isAfter) => fit ? `<div class="sbl-why"><span class="sbl-why-l trunc" title="${esc(label)}">${esc(label)}</span>${sbWhyHtml(fit, isAfter)}</div>` : '';
  const put = as => `sbPut(${sbArg(slot.id)}, ${sbArg(tr.path)}, '${as}')`;
  const extra = why(prev ? t('setbuilder.hints.after', { name: prev.title }) : '', x.prev, true)
    + why(next ? t('setbuilder.hints.before', { name: next.title }) : '', x.next, false)
    + `<div class="sbl-hbtns">
      <button class="btn btn-sm" data-sbk="${esc(key + ':main')}" title="${esc(sbTip(t('setbuilder.hints.main'), 'sb.hintMain'))}" onclick="${put('main')}">${esc(t('setbuilder.hints.main'))}</button>
      <button class="btn btn-sm" data-sbk="${esc(key + ':alt')}" title="${esc(sbTip(t('setbuilder.hints.alt'), 'sb.hintAlt'))}" onclick="${put('alt')}">${esc(t('setbuilder.hints.alt'))}</button>
      ${sbListenBtn(set, slot, tr.path, key + ':pre', 'sb.hintPrev', 'sb.hintNext')}
    </div>`;
  return sbRowHtml(tr, { col: 'hint', energy: true, extra, heard: SB.hintSel === tr.path, mark: sbUsedTag(used, tr.path), acts: `<b class="sbl-score tnum" title="${esc(t('setbuilder.hints.score', { n: x.score }))}" aria-label="${esc(t('setbuilder.hints.score', { n: x.score }))}">${x.score}</b>` });
}
/** the hint list (#sbl-hint-list): how many of the hints it shows, then the rows in their own scroll, the group of the
 *  tracks already in the set at its end (the column's head or the tab says which slot they are for) */
function sbHintListHtml() {
  const h = sbHintList();
  const line = key => `<p class="sbl-line faint">${esc(t(key))}</p>`;
  const scroll = inner => `<div class="sbl-scroll" data-sbscroll="hints">${inner}</div>`;
  if (h.why) return scroll(line(h.why));
  const used = sbUsed(h.set), rows = list => list.map(x => sbHintRow(h, used, x)).join('');
  const none = !h.shown || (!h.allUsed && !h.free.length) ? line('setbuilder.hints.noneFilter') : '';
  const full = h.allUsed ? `${line('setbuilder.hints.allUsed')}<button type="button" class="btn btn-sm sbl-addmore" data-sbk="hints:add" onclick="sbAddMore()">${icon('plus')}${esc(t('setbuilder.hints.addMore'))}</button>` : '';
  const group = h.held.length ? `<button type="button" class="btn btn-ghost btn-sm sbl-used" data-sbk="hints:used" aria-expanded="${h.open}" onclick="sbHintUsed()">${icon(h.open ? 'chevronDown' : 'chevronRight')}<span>${esc(t('setbuilder.hints.used'))}</span>${tag(I18N.num(h.held.length))}</button>${h.open ? rows(h.held) : ''}` : '';
  return listCount({ shown: h.shown, total: h.all.length, unit: 'tracks', filter: SB_SHOW, cap: h.cap })
    + scroll(none + rows(h.free) + full + group);
}
/** what stands over the hint list (#sbl-hint-ctl): the energy measurement, the ranking, Show and what the set asks for */
function sbHintCtlHtml() {
  if (sbBlank(sbSet())) return sbRankHtml();   // an empty set: the ranking and the step under it
  return `${sbEnergyProgHtml()}${sbRankHtml()}${sbHintList().why ? '' : SB_SHOW.button({ compact: true, align: 'right' })}${sbAimLineHtml()}`;
}
/** the hints' controls and list, in their column or their tab */
const sbHintPaneHtml = () => `<div id="sbl-hint-ctl">${sbHintCtlHtml()}</div><div id="sbl-hint-list">${sbHintListHtml()}</div>`;
/** the hints column: its title, which slot they are for, the controls and the rows */
function sbHintsHtml() {
  const i = sbSet().slots.findIndex(s => s.id === SB.slot);
  return `<div class="sbl-head"><h3>${esc(t('setbuilder.hints.title'))}</h3>${i >= 0 ? `<span class="sbl-meta">${esc(t('setbuilder.hints.forSlot', { n: i + 1 }))}</span>` : ''}<span class="spacer"></span>${sbFoldBtn('hints', false)}</div>
    ${sbHintPaneHtml()}`;
}
/** what the set asks for at the slot, under Show: its own target or its phase's band, with the phase; in
 *  the set arc without either also the filter's or a guess */
function sbAimLineHtml() {
  const set = sbSet(), i = set ? set.slots.findIndex(s => s.id === SB.slot) : -1;
  let aim = '';
  if (i >= 0) {
    const own = set.slots[i].aim, planned = sbTargetOf(set, i);
    if (own != null) aim = t('setbuilder.explain.lineSlot', { aim: sbEnRange(own, own) });
    else if (planned) aim = t('setbuilder.explain.linePlan', { aim: sbEnRange(planned.lo, planned.hi), name: planned.name });
    else if (sbAlgo() === 'arc') {
      const scale = sbScale(set), b = sbNeighbour(set, i, -1), a = sbNeighbour(set, i, 1);
      const target = sbArcAim(b ? sbTrack(b, scale) : null, a ? sbTrack(a, scale) : null, sbAlgoCtx(set, i, scale));
      const words = { filter: 'setbuilder.explain.lineFilter', guess: 'setbuilder.explain.lineGuess' };
      if (target) aim = t(words[target.from], { aim: sbEnRange(Math.round(target.lo * 10) / 10, Math.round(target.hi * 10) / 10) });
    }
  }
  return aim ? `<p class="sbl-algo">${esc(aim)}</p>` : '';
}
/** the first row over the hints: the ranking in use, chosen from a menu, and the legend of every mark */
function sbRankHtml() {
  const label = t('setbuilder.algo.row'), value = t('setbuilder.algo.' + sbAlgo()), legend = esc(t('setbuilder.explain.legend'));
  return `<div class="sbl-rank"><span class="sbl-rank-l">${esc(label)}</span><button type="button" class="btn" data-sbk="hints:algo" aria-haspopup="menu" aria-label="${esc(label + ': ' + value)}" onclick="sbAlgoMenu(this)"><span class="trunc">${esc(value)}</span>${icon('chevronDown')}</button>
    <button class="btn btn-icon btn-sm btn-ghost" data-sbk="hints:legend" title="${legend}" aria-label="${legend}" aria-haspopup="dialog" onclick="sbLegend(this)">${icon('info')}</button></div>`;
}
/** the rankings, each with what it goes by */
function sbAlgoMenu(anchor) {
  showMenu(anchor, SB_ALGOS.map(id => ({ label: t('setbuilder.algo.' + id), checked: sbAlgo() === id, detail: [t('setbuilder.algo.' + id + 'Sub')], onclick: () => sbAlgoSet(id) })));
}
/** the legend: the ranking in use, then what every mark of a hint means */
function sbLegend(anchor) {
  if (typeof showPopover !== 'function') return;
  const p = key => `<p>${esc(t(key))}</p>`;
  showPopover(anchor, `<p><b>${esc(t('setbuilder.algo.' + sbAlgo()))}</b>: ${esc(t('setbuilder.algo.' + sbAlgo() + 'Tip'))}</p>`
    + ['legendScore', 'legendKey', 'legendBpm', 'legendEnergy', 'legendMix', 'legendAim', 'legendSlot'].map(k => p('setbuilder.explain.' + k)).join(''), { cls: 'sbl-helppop' });
}
/** the left column of tabbed columns: Hints for the chosen slot, the Bank and Add tracks as tabs, and the one shown */
function sbLeftHtml() {
  const left = sbLeft(), i = sbSet().slots.findIndex(s => s.id === SB.slot);
  const tab = (v, label) => `<button role="tab" data-sbk="left:tab:${v}" class="${left === v ? 'on' : ''}" aria-selected="${left === v}" onclick="sbLeftTab('${v}')">${esc(label)}</button>`;
  const tabs = tab('hints', i >= 0 ? t('setbuilder.hints.tab', { n: i + 1 }) : t('setbuilder.hints.title')) + tab('bank', t('setbuilder.bank.title')) + tab('add', t('setbuilder.bank.add'));
  const body = left === 'hints' ? `<div class="sbl-pane" id="sbl-hints">${sbHintPaneHtml()}</div>`
    : `<div class="sbl-pane" id="sbl-bank">${left === 'bank' ? sbBankTabHtml() : sbAddTabHtml()}</div>`;
  return `<div class="sbl-head"><div class="seg" role="tablist">${tabs}</div><span class="spacer"></span>${sbFoldBtn('left', false)}</div>${body}`;
}
/** a tab of the left column; Bank and Add tracks are also the Bank column's own tab */
function sbLeftTab(v) {
  SB.leftTab = v;
  if (v !== 'hints') SB.tab = v;
  sbKeep();
  sbPaintPart(v === 'hints' ? 'hints' : 'bank');
  sbRestore();
  sbDraw();
  if (v === 'add') sbSourceRead();
}

/* ---------- the set tempo ---------- */
/** the chosen set's tempo as the field shows it and as the next step goes on from it: the one sent last until its
 *  answer is back (an answer to an earlier one still has an older tempo), else sbSetBpm() */
function sbTempoNow() {
  const set = sbSet(), sent = set && SB.tempoSent.get(set.id);
  if (!sent) return sbSetBpm();
  return sent.bpm ?? sbSetTempo({ ...set, bpm: null }, sbMainBpm);
}
/** the set tempo in the deck panel's toolbar: its label, minus, the field, plus, and "From tracks" (pressed while the decks play at
 *  the tempo counted from the tracks; pressed while a number is fixed, it goes back to that) */
function sbTempoHtml(set) {
  return `<div class="kc-grp sbl-tempo" id="sbl-tempo-grp">${sbTempoInner(set)}</div>`;
}
function sbTempoInner(set) {
  SB.tempoStale = false;   // the group is being drawn with the tempo there is
  const bpm = sbTempoNow(), stored = set.bpm > 0;
  const step = (dir, sign, key) => `<button class="btn btn-icon" data-sbk="tempo:${dir}" title="${esc(t(key))}" aria-label="${esc(t(key))}" onclick="sbTempoStep(${dir})"${bpm ? '' : ' disabled'}>${sign}</button>`;
  return `<label class="kc-gl" for="sbl-tempo">${esc(t('setbuilder.tempo.label'))}</label>
    <span class="kc-seg">${step(-1, '−', 'setbuilder.tempo.down')}<input class="input tnum" id="sbl-tempo" data-sbk="tempo" type="text" inputmode="decimal" placeholder="${esc(t('setbuilder.tempo.ph'))}" value="${bpm ? I18N.num(bpm) : ''}" onkeydown="sbTempoKey(event)" onchange="sbTempoSet(this.value)" onblur="sbTempoBlur()">${step(1, '+', 'setbuilder.tempo.up')}</span>
    <span class="kc-seg"><button class="btn btn-sm" data-sbk="tempo:auto" aria-pressed="${!stored}" title="${esc(t('setbuilder.tempo.fromTracksTip'))}" onclick="sbTempoAuto()">${esc(t('setbuilder.tempo.fromTracks'))}</button></span>`;
}
/** the tempo group drawn again where it is (the panel's bar or its collapsed bar); sbPaint keeps the focus around it */
function sbTempoPaint() {
  const el = document.getElementById('sbl-tempo-grp'), set = sbSet();
  if (el && set) el.innerHTML = sbTempoInner(set);
}
/** "From tracks": back to the tempo counted from the tracks; nothing happens while that is the tempo already */
function sbTempoAuto() {
  const set = sbSet(), sent = set && SB.tempoSent.get(set.id);
  if (set && (sent ? sent.bpm != null : set.bpm > 0)) return sbTempoSet(null);
}
/** stores the set tempo (null: back to the tempo from the tracks); a number out of range keeps the old one */
function sbTempoSet(value) {
  if (!sbSet()) return;
  SB.tempoStale = false;   // what the field shows now is what was typed; the answer draws the group
  if (value === null) return sbOp('tempo_set', { bpm: null });
  const bpm = Number(String(value).replace(',', '.'));
  if (!String(value).trim() || !(bpm >= SB_TEMPO.min && bpm <= SB_TEMPO.max)) {
    toast(t('setbuilder.tempo.bad'), true);
    return sbPaint(['tempo']);
  }
  return sbOp('tempo_set', { bpm });
}
/** the set tempo `by` BPM away from `from`, within its range. The field shows it at once, and the next step goes
 *  on from there before the answer is back */
function sbTempoStep(by, from = sbTempoNow()) {
  if (!from) return;
  const bpm = Math.max(SB_TEMPO.min, Math.min(SB_TEMPO.max, from + by)), field = document.getElementById('sbl-tempo');
  if (field) field.value = I18N.num(bpm);
  return sbTempoSet(bpm);
}
/** Up and Down in the tempo field (a text field, for the decimal comma): a step of SB_TEMPO.step from the number in
 *  the field, else from the set tempo. With neither, both start at the least tempo (the buttons are off then) */
function sbTempoKey(e) {
  const dir = { ArrowUp: 1, ArrowDown: -1 }[e.key];
  if (!dir || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const typed = Number(String(e.target.value).replace(',', '.'));
  const from = typed >= SB_TEMPO.min && typed <= SB_TEMPO.max ? typed : sbTempoNow();
  return from ? sbTempoStep(dir * SB_TEMPO.step, from) : sbTempoStep(0, SB_TEMPO.min);
}

/* ---------- export ---------- */
/** how many tracks an export would write: the main ones, each once */
const sbMains = set => set ? new Set(set.slots.map(s => s.main).filter(Boolean)).size : 0;
/** how many alternatives an export puts on the playlist besides the main tracks (core's exportOrder) */
function sbAltCount(set, mode) {
  if (mode === 'main') return 0;
  const mains = new Set(set.slots.map(s => s.main).filter(Boolean));
  return new Set(set.slots.flatMap(s => s.alts).filter(p => !mains.has(p))).size;
}
/** what the export changes in the tracks, by what goes on the playlist and the ALT box */
const sbMarkNote = (mode, mark) => 'setbuilder.export.' + (mode === 'main' ? 'mainSafe' : mark ? 'altsMark' : 'altsSafe');
/** the export dialog: what goes on the playlist; answers the mode, or nothing when cancelled */
function sbExportAsk(set, n) {
  let mode = ['alts', 'main', 'end'].includes(PREFS.setBuilderExport) ? PREFS.setBuilderExport : 'alts';
  const radio = (v, key) => `<label class="sbl-mode"><input type="radio" name="sbl-mode" value="${v}"${mode === v ? ' checked' : ''}><span>${esc(t(key))}</span></label>`;
  return dialog({
    title: esc(t('setbuilder.export.title')),
    body: `<p>${tnh('setbuilder.export.body', n, { name: set.name })}</p>
      <fieldset class="sbl-modes"><legend>${esc(t('setbuilder.export.mode'))}</legend>${radio('alts', 'setbuilder.export.modeAlts')}${radio('main', 'setbuilder.export.modeMain')}${radio('end', 'setbuilder.export.modeEnd')}</fieldset>
      <p class="tnum" id="sbl-alt-n">${esc(t('setbuilder.export.alts', { n: sbAltCount(set, mode) }))}</p>
      <label class="sbl-mode"><input type="checkbox" id="sbl-mark"${PREFS.setBuilderMarkAlts ? ' checked' : ''}${mode === 'main' ? ' disabled' : ''}><span>${esc(t('setbuilder.export.mark'))}</span></label>
      <p id="sbl-mark-note" aria-live="polite">${esc(t(sbMarkNote(mode, !!PREFS.setBuilderMarkAlts)))}</p>
      <p>${esc(t('setbuilder.export.staysHere'))}</p><p>${esc(t('setbuilder.export.safe'))}</p>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${esc(t('setbuilder.export.ok'))}</button>`,
    open(dlg, done) {
      const mark = dlg.querySelector('#sbl-mark');
      const note = () => { dlg.querySelector('#sbl-mark-note').textContent = t(sbMarkNote(mode, mark.checked)); };
      mark.onchange = note;
      dlg.querySelectorAll('input[name=sbl-mode]').forEach(input => {
        input.onchange = () => { mode = input.value; dlg.querySelector('#sbl-alt-n').textContent = t('setbuilder.export.alts', { n: sbAltCount(set, mode) }); mark.disabled = mode === 'main'; note(); };
      });
      const ok = dlg.querySelector('[data-a=ok]');
      ok.onclick = () => done({ mode, mark: mark.checked });
      ok.focus();
    },
  });
}
async function sbExport() {
  const set = sbSet(), n = sbMains(set);
  if (!n || SB.exporting) return;
  const got = await sbExportAsk(set, n);
  if (!got) return;
  // (an answer of the mode alone: no marks)
  const mode = typeof got === 'string' ? got : got.mode, mark = typeof got === 'object' && !!got.mark;
  setPref('setBuilderExport', mode);
  if (typeof got === 'object') setPref('setBuilderMarkAlts', mark);
  SB.exporting = true;
  sbPaint(['head']);
  try { await sbTransFlush(); sbExported(await api('/api/sets/export', { id: set.id, mode, mark_alts: mark && mode !== 'main' })); }
  catch (e) {
    toast(errText(e, 'rblib'), true, 0, e.code === 'rb_off' ? rbOffAct() : null);
  } finally {
    SB.exporting = false;
    sbPaint(['head']);
  }
}
/** all written: a toast with Undo; something left out: a dialog that names it */
function sbExported(r) {
  const done = tn('setbuilder.export.done', r.added, { name: r.name })
    + (r.marked ? ' ' + tn('setbuilder.export.marked', r.marked) : '') + (r.mark_failed ? ' ' + t('setbuilder.export.markFailed') : '');
  if (!r.missing.length && !r.repeated.length && !r.empty && !r.also_skipped) return toast(done, false, 0, undoAction(r.undo));
  const names = (label, list) => list.length ? `<p>${esc(label)}</p><ul class="sbl-names">${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  dialog({
    title: esc(t('setbuilder.export.partTitle')),
    body: `<p>${esc(done)}</p>${names(t('setbuilder.export.missing'), r.missing)}${names(t('setbuilder.export.repeated'), r.repeated)}`
      + (r.empty ? `<p>${esc(tn('setbuilder.export.empty', r.empty))}</p>` : ''),
    foot: `<button class="btn" data-a="undo">${icon('undo')}${esc(t('common.undo'))}</button><span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('setbuilder.export.close'))}</button>`,
    open(dlg, close) {
      dlg.querySelector('[data-a=undo]').onclick = () => { close(null); undoRefs(r.undo); };
      dlg.querySelector('.dlg-foot [data-close]').focus();
    },
  });
}

/* ---------- the page ---------- */
/** which columns are drawn: 'tabs' (the left column with tabs, the set) or 'cols' (the Bank, the set, the hints), with which of them are folded */
const sbColsKey = () => sbTabbed() ? 'tabs' + (SB.fold.left ? ':fold' : '') : 'cols' + (SB.fold.bank ? ':bank' : '') + (SB.fold.hints ? ':hints' : '');
function sbColsHtml() {
  const set = `<section class="sbl-col sbl-set" id="sbl-set" aria-label="${esc(t('setbuilder.slots.title'))}">${sbSlotsHtml()}</section>`;
  const f = SB.fold, fold = on => on ? ' sbl-folded' : '';
  if (sbTabbed()) return `<div class="sbl-cols sbl-tabs${f.left ? ' sbl-lfold' : ''}"><section class="sbl-col sbl-left${fold(f.left)}" id="sbl-left" aria-label="${esc(t('setbuilder.hints.title') + ', ' + t('setbuilder.bank.title'))}">${f.left ? sbRailHtml('left') : sbLeftHtml()}</section>${set}</div>`;
  return `<div class="sbl-cols${f.bank ? ' fb' : ''}${f.hints ? ' fh' : ''}">
    <section class="sbl-col sbl-bank${fold(f.bank)}" id="sbl-bank" aria-label="${esc(t('setbuilder.bank.title'))}">${SB_PARTS.bank()}</section>
    ${set}
    <section class="sbl-col sbl-hints${fold(f.hints)}" id="sbl-hints" aria-label="${esc(t('setbuilder.hints.title'))}">${SB_PARTS.hints()}</section>
  </div>`;
}
PAGES.setbuilder = {
  title: () => t('app.nav.setbuilder'),
  search: false,
  noData: true,
  sub: () => {
    const set = sbState() === 'cols' ? sbSet() : null;
    return '<span class="nav-beta">BETA</span> ' + (sbState() === 'loading' ? esc(t('setbuilder.loading'))
      : set ? factsHtml([esc(tn('setbuilder.sub.slots', sbSlotCount(set))), ...sbLenFacts(set, len => t('setbuilder.sub.len', { len }))]) : '');
  },
  actions: () => {
    const set = sbState() === 'cols' ? sbSet() : null;
    if (!set) return '';
    const opts = SB.sets.map(s => `<option value="${esc(s.id)}"${s.id === set.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    // without a main track there is nothing to export: the button says why, on the wrapper for the pointer
    // (a disabled button takes none) and in its name for a screen reader
    const why = sbMains(set) ? '' : t('setbuilder.export.noMain');
    const exportBtn = `<button class="btn${why ? '' : ' btn-primary'}" id="sbl-export" data-sbk="export" onclick="sbExport()"${SB.exporting || why ? ' disabled' : ''}${why ? ` aria-label="${esc(t('setbuilder.export.btn') + '. ' + why)}"` : ''}>${SB.exporting ? '<span class="spin"></span>' : icon('disc')}${SB.exporting ? esc(t('setbuilder.export.busy'))
      : `<span class="sbl-lg">${esc(t('setbuilder.export.btn'))}</span><span class="sbl-sm">${esc(t('setbuilder.exportShort'))}</span>`}</button>`;
    // under 1180 px the labels of New set and More go (the name stays in the tooltip and for a screen reader)
    const ib = (id, key, ico, label, more) => `<button class="btn sbl-ib" id="${id}" data-sbk="${key}" title="${esc(label)}" aria-label="${esc(label)}"${more}>${icon(ico)}<span class="sbl-lbl">${esc(label)}</span></button>`;
    return `<span class="select-wrap sbl-pick"><select id="sbl-pick" data-sbk="pick" aria-label="${esc(t('setbuilder.set.pick'))}" title="${esc(set.name)}" onchange="sbPick(this.value)">${opts}</select></span>
      ${ib('sbl-new', 'new', 'plus', t('setbuilder.set.new'), ' onclick="sbNewSet()"')}
      ${ib('sbl-more', 'more', 'more', t('setbuilder.set.more'), ' aria-haspopup="menu" onclick="sbSetMenu(this)"')}
      ${why ? `<span class="sbl-why-off" title="${esc(why)}">${exportBtn}</span>` : exportBtn}`;
  },
  body: () => {
    sbKeep();
    const state = sbState();
    const inner = state === 'loading' ? `<div class="empty" role="status"><p><span class="spin"></span> ${esc(t('setbuilder.loading'))}</p></div>`
      : state === 'error' ? emptyHtml({ ico: 'alert', title: esc(t('setbuilder.loadFailed')), text: errHtml(SB.err), acts: `<button class="btn" onclick="sbReload()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` })
      : state === 'none' ? emptyHtml({ title: esc(t('setbuilder.none.title')), text: esc(t('setbuilder.none.text')),
        acts: `<button class="btn btn-primary" data-sbk="new" onclick="sbNewSet()">${icon('plus')}${esc(t('setbuilder.set.new'))}</button>` })
      : sbDeckHtml() + sbColsHtml();   // the decks on top, as in a DJ app; the set and its tracks under them
    return `<div class="sbl" id="sbl-root" data-state="${state}" data-cols="${sbColsKey()}">${inner}</div>`;
  },
  after: () => {
    sbRestore();
    sbDraw();
    sbDeckDraw();
    // the app's data changed (a rescan, an Undo made elsewhere): the sets and the collection are read again
    if (SB.shown && SB.data !== DATA) { SB.data = DATA; sbReload(); }
  },
  onShow: () => {
    document.body.classList.add('pg-setbuilder');
    SB.shown = true; SB.data = DATA; SB.rbTree = null; SB.rbErr = null; SB.src = null; SB.down = false;
    SB.fold = { bank: PREFS.setBuilderBank === 'hidden', hints: PREFS.setBuilderHints === 'hidden', left: PREFS.setBuilderLeft === 'hidden' };
    SB.decksHidden = PREFS.setBuilderDecks === 'hidden';
    SB.mq = typeof matchMedia === 'function' ? matchMedia(SB_NARROW) : null;
    if (SB.mq) SB.mq.addEventListener('change', sbNarrowChange);
    SB_PRESS.forEach(([name, fn]) => document.addEventListener(name, fn, true));
    window.addEventListener('blur', sbPointerUp);   // not captured: a control that loses the focus is no release
    window.addEventListener('blur', sbTransFlush);
    window.addEventListener('pagehide', sbTransUnload);
    document.addEventListener('visibilitychange', sbTransHidden);
    document.addEventListener('keydown', sbKeydown);
    sbTransAgain();
    sbReload();
    sbLoop();
  },
  onHide: () => {
    if (SB.shown) sbKeep();
    sbPlanDragEnd();
    SB.shown = false; SB.eSeq++; SB.drag = null; SB.down = false; SB.energyHeld = false; SB.hintsHeld = false; SB.tempoHeld = false; SB.transHeld = false;
    SB_PRESS.forEach(([name, fn]) => document.removeEventListener(name, fn, true));
    window.removeEventListener('blur', sbPointerUp);
    window.removeEventListener('blur', sbTransFlush);
    window.removeEventListener('pagehide', sbTransUnload);
    document.removeEventListener('visibilitychange', sbTransHidden);
    document.removeEventListener('keydown', sbKeydown);
    if (SB.mq) SB.mq.removeEventListener('change', sbNarrowChange);
    SB.mq = null;
    cancelAnimationFrame(SB.raf);
    sbDeckOff();
    document.body.classList.remove('pg-setbuilder');
  },
};
