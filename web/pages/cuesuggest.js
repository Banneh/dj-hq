/* Track analysis, suggested cues (loaded after pages/cues.js, which calls the ksug* hooks): "Suggest cues" asks DJ HQ
   for the places the cue template names in the open file (POST /api/track/suggest; the built-in template: intro loop,
   where everything plays, end loop). Each can be listened to, moved by the beat jump's length, added or skipped. Nothing
   is set until it is added, and an added one is an ordinary cue of the draft; the cues the file has are never changed.
   The pad, loop length, memory cue, auto loop, colour and comment of each come from its rule (Settings › Cues, pages/
   cuetpl.js); the built-in template's pads are A, B and C. A pad another cue has is never used or overwritten: its row
   says so. A row that adds a memory loop has an Auto loop switch (the loop turns on by itself, Active Loop in rekordbox):
   it starts as the rule says and can be changed per suggestion before adding; one per track. */

/** cur: the last search, { path, busy, err, list: the suggestions not skipped (each with its `rule`), got: the rule ids
 *  the search returned, template: the template that ruled it ({ id, name, rules, lib }), sel: the id last moved or
 *  listened to }; null while the card is closed. A suggestion with `alt` (the second cue)
 *  has two places: `ms` is the one shown, `alt` the other, `early` whether the shown one is the earlier. A loop's `active`
 *  (set by the row's Auto loop switch; unset = the rule's `auto`) says whether its memory loop turns on by itself. */
const SUG = { cur: null, added: [], again: null, auto: new Set(), soon: false };
/* added: the cues added from suggestions in this page session, as added ({ path, kind, slot, ms, out, comment, beats: a
 *  loop's length in beats }); one the user has not changed since moves to the nearest bar start when the grid is
 *  corrected (ksugGridDone). again: the file whose card was open when its grid changed; asked again once the grid is saved.
 *  auto: the files already asked for by themselves (Settings › Suggest cues by itself), once per file and page session;
 *  soon: that ask is waiting for the redraw that found it to end */
/** the built-in template's rules: id -> [place, loop in beats]; a rule of that shape keeps the built-in texts */
const KSUG_BUILT = { intro: ['intro_loop', 16], in: ['entry', 0], out: ['end_loop', 32] };
/** a cue this close (ms) in both ends is the suggested one already */
const KSUG_SAME = 30;

/** the built-in id of a rule that is a built-in rule's shape (its pad may differ), else null */
function ksugBuilt(rule) {
  const b = KSUG_BUILT[rule.id];
  return b && rule.hot != null && rule.place.at === b[0] && rule.bars === 0 && rule.loop === b[1] ? rule.id : null;
}
/** a rule's place in words: "the 1st Chorus", "2 bars after the end loop" */
function ksugWhere(rule) {
  const p = rule.place;
  const base = p.at === 'phrase' ? t('keys.sug.at.phrase', { n: t('keys.sug.nth.' + (p.nth === -1 ? 'last' : p.nth)), kind: t('keys.phr.kind.' + p.phrase) }) : t('keys.sug.at.' + p.at);
  return rule.bars ? tn(rule.bars > 0 ? 'keys.sug.bars.after' : 'keys.sug.bars.before', Math.abs(rule.bars), { what: base }) : base;
}
/** the comment a cue gets: the rule's, else the page's text for its place */
function ksugNote(s) {
  const r = s.rule, p = r.place;
  if (r.name) return r.name;
  if (p.at !== 'phrase') return t('keys.sug.note.' + (p.at === 'intro_loop' ? 'intro' : p.at === 'entry' ? 'in' : 'out'));
  const kind = t('keys.phr.kind.' + p.phrase);
  return p.nth === -1 ? t('keys.sug.note.last', { kind }) : t('keys.sug.note.phrase', { kind, n: p.nth });
}
/** the name of a row */
const ksugName = s => s.rule.name || (ksugBuilt(s.rule) ? t('keys.sug.name.' + s.rule.id) : t('keys.sug.name.rule', { what: ksugWhere(s.rule) }));
/** what a search that found no place for `rule` says */
const ksugMiss = rule => ksugBuilt(rule) && !rule.name
  ? t('keys.sug.miss.' + rule.id, { l: KC_HOT[rule.hot] }) : t('keys.sug.miss.rule', { name: rule.name || ksugWhere(rule) });

/** the card of the open file, null while there is none */
const ksugShown = () => SUG.cur && SUG.cur.path === KC.path ? SUG.cur : null;
function ksugDrop() { SUG.cur = null; }
/** a grid change begins (kcSetGrid): the card's places came from the grid there was, so it closes; if it was open (a
 *  search on its way or an error too), the file's suggestions are asked for again once the new grid is saved */
function ksugGridStart() {
  if (ksugShown()) SUG.again = KC.path;
  ksugDrop();
}
/** the new grid of `p` is saved (the newest change of the open file): the cues added from suggestions and not changed
 *  since go to the nearest bar start of the new grid (a loop keeps its length in beats), as one draft edit; then the
 *  card, if it was open, asks again. Cues that did not come from a suggestion never move. */
function ksugGridDone(p) {
  const again = SUG.again === p; SUG.again = null;
  if (KC.path !== p || !kcReady()) return;
  if (kcGrid()) {
    const dur = KP.wavePath === p && KP.wave && KP.wave.dur ? KP.wave.dur * 1000 : Infinity, used = new Set();
    let moved = 0;
    for (const e of SUG.added) {
      if (e.path !== p) continue;
      // still the cue as it was added: same kind, pad, place, loop end and description
      const c = KC.cues.find(x => !used.has(x) && x.kind === e.kind && (e.kind !== 'hot' || x.slot === e.slot) && x.ms === e.ms
        && (x.out ?? null) === (e.out ?? null) && (x.comment || '') === (e.comment || ''));
      if (!c) continue;
      used.add(c);
      const ms = Math.round(kcSnap(c.ms, 4)), out = e.out == null ? null : Math.round(kcBeatsFrom(ms, e.beats));
      if ((out ?? ms) > dur) continue;
      if (ms !== c.ms || out !== (c.out ?? null)) moved++;
      c.ms = e.ms = ms;
      if (out != null) c.out = e.out = out;
    }
    if (moved) { kcChanged(); toast(tn('keys.sug.moved', moved)); }
  }
  if (again) ksugAsk();
}
/** the card's button that has the focus, as what it does and its row's place (-1: in the header); null: none has */
function ksugFocused() {
  const el = document.activeElement, b = el && el.closest && el.closest('.ksug [data-sa]');
  return b ? { act: b.dataset.sa, at: [...KP.cueEl.querySelectorAll('.ksug-row')].indexOf(b.closest('.ksug-row')) } : null;
}
/** the focus after a redraw that may have taken the button `was` away: the same button of the row now in its place,
 *  else of the last row, else the card's close button, else Suggest cues */
function ksugRefocus(was) {
  if (!was) return;
  const box = KP.cueEl, rows = was.at < 0 ? [] : [...box.querySelectorAll('.ksug-row')];
  const el = [rows[was.at], rows[rows.length - 1]].map(r => r && r.querySelector(`[data-sa="${was.act}"]`))
    .concat(box.querySelector('.ksug [data-sa="close"]'), box.querySelector('#kc-suggest'))
    .find(e => e && !e.disabled && e.getClientRects().length);
  if (el) el.focus({ preventScroll: true });
}
/** the key: ask on the open file's Cues & loops part, also while the card is open (not while a search is on its way) */
function ksugKey() {
  if (typeof kpTabNow === 'function' && kpTabNow() !== 'cue') return;
  if (kcPart() !== 'cue') kcPartSet('cue');
  const cur = ksugShown();
  if (kcReady() && !(cur && cur.busy)) ksugAsk();
}
/** Settings › Suggest cues by itself: the open file is asked for once per file and page session, when it is on Grid & cues,
 *  the Cues & loops part, its cues are read and it has a grid. Never after the card was closed, and a search that
 *  fails (a long file, no grid) leaves no card behind. Called from every redraw of the cue panel (ksugBind) and when the
 *  tab opens; the ask itself waits for that redraw to end */
function ksugAuto() {
  const ok = () => !!(DATA && DATA.settings && DATA.settings.cue_suggest) && PAGE === 'keys' && kcReady() && !!kcGrid()
    && !SUG.auto.has(KC.path) && (typeof kpTabNow !== 'function' || kpTabNow() === 'cue') && kcPart() === 'cue' && !!KP.cueEl && !KP.cueEl.hidden;
  if (SUG.soon || !ok()) return;
  SUG.soon = true;
  setTimeout(() => {
    SUG.soon = false;
    if (!ok()) return;
    SUG.auto.add(KC.path);
    if (!ksugShown()) ksugAsk(true);
  }, 0);
}
async function ksugAsk(auto = false) {
  if (!kcReady()) return;
  const had = !!document.activeElement && document.activeElement.id === 'kc-suggest';
  const cur = SUG.cur = { path: KC.path, busy: true, err: '', list: [], got: new Set(), template: null };
  kcRender(); kpDraw();
  try {
    const r = await api('/api/track/suggest', { path: cur.path });
    if (SUG.cur !== cur) return;   // closed, asked again, or the grid changed meanwhile
    cur.list = r.suggestions || [];
    cur.got = new Set(cur.list.map(x => x.id));
    cur.template = r.template || null;
    if (auto && !ksugPlan().length) SUG.cur = null;   // nobody asked: no card for "nothing found" or "all set"
  } catch (e) {
    if (SUG.cur !== cur) return;
    cur.err = e;
    if (auto) SUG.cur = null;   // nobody asked: no error card
  }
  cur.busy = false;
  kcRender(); kpDraw();
  // the button was off while the search ran: the focus goes back to it, unless it is on something else by now
  if (had && ksugShown() === cur && (!document.activeElement || document.activeElement === document.body)) {
    const b = KP.cueEl.querySelector('#kc-suggest');
    if (b) b.focus({ preventScroll: true });
  }
}
/** what each suggestion would add, in list order: its rule's hot cue on its pad (`slot`; null when another cue has the pad
 *  (`taken`, `pad` is the pad then), the rule has none or nothing is needed) and, when the rule wants one, a memory cue
 *  (`mem`; `auto` while the track has no auto loop and the suggestion's `active`, else its rule's `auto`, says so; `canAuto`:
 *  the row adds a memory loop, so it has the Auto loop switch, `free` whether the track has no auto loop yet). One with
 *  nothing left to add is left out. A taken pad is never used: no other, no overwrite. */
function ksugPlan() {
  const cur = ksugShown(); if (!cur) return [];
  let mems = KC.cues.filter(c => c.kind === 'memory').length;
  const free = !KC.cues.some(c => c.active && c.out);
  let claimed = false;   // one auto loop per track: the first row that wants it
  const rows = [];
  for (const s of cur.list) {
    const has = kind => KC.cues.some(c => c.kind === kind && !!c.out === (s.out != null) && Math.abs(c.ms - s.ms) <= KSUG_SAME
      && (s.out == null || Math.abs(c.out - s.out) <= KSUG_SAME));
    const pad = s.rule.hot, wantHot = pad != null && !has('hot'), wantMem = s.rule.memory && !has('memory');
    if (!wantHot && !wantMem) continue;
    const taken = wantHot && KC.cues.some(c => c.kind === 'hot' && c.slot === pad);
    const slot = wantHot && !taken ? pad : null;
    const mem = wantMem && mems < KC_MEM_MAX;
    if (mem) mems++;
    const canAuto = mem && s.out != null, auto = canAuto && free && !claimed && !!(s.active ?? s.rule.auto);
    if (auto) claimed = true;
    rows.push({ s, slot, pad, taken, mem, auto, canAuto, free });
  }
  return rows;
}
const ksugCan = r => r.slot != null || r.mem;
/** the rule's own colour when it has one and the row adds a cue it goes on, else the pad's colour, the memory cue's when
 *  that is all the row can add; a taken pad with nothing to add shows its own colour */
const ksugColor = r => r.s.rule.color && (r.slot != null || r.pad == null) ? r.s.rule.color
  : kcColor(r.slot != null || !r.mem ? { kind: 'hot', slot: r.pad, out: r.s.out } : { kind: 'memory', out: r.s.out });
/** where a suggestion moved by `beats` would be; null when that leaves the track (or the grid is not there yet) */
function ksugMoved(s, beats) {
  if (!kcGrid()) return null;
  if (kcBeatsFrom(s.ms, beats) < -KSUG_SAME) return null;   // kcSnap would stop at the start, short of the jump
  // on a beat, or on the jump's own step when it is shorter than one
  const res = Math.min(1, KC.jump), ms = Math.round(kcSnap(kcBeatsFrom(s.ms, beats), res));
  const out = s.out == null ? null : Math.round(kcSnap(kcBeatsFrom(ms, s.rule.loop), res));
  const dur = KP.wavePath === KC.path && KP.wave && KP.wave.dur ? KP.wave.dur * 1000 : null;
  return dur == null || (out ?? ms) > dur ? null : { ms, out };
}
function ksugMove(id, beats) {
  const cur = ksugShown(), s = cur && cur.list.find(x => x.id === id);
  const to = s && ksugMoved(s, beats);
  if (!to) return;
  Object.assign(s, to); cur.sel = id;
  kcRender(); kpDraw();
}
/** the second cue's two places: After (the first place where everything plays after the intro loop, the default) or
 *  Before (the earlier one). The shown place and the other trade; moving afterwards moves the shown one only */
function ksugAlt(id, early) {
  const cur = ksugShown(), s = cur && cur.list.find(x => x.id === id);
  if (!s || s.alt == null || !!s.early === early) return;
  const was = ksugFocused();
  [s.ms, s.alt] = [s.alt, s.ms]; s.early = early; cur.sel = id;
  kcRender(); kpDraw();
  ksugRefocus(was);
}
/** a row's Auto loop switch: its memory loop turns on by itself, or not. One per track, so turning one on turns the others
 *  of the card off (a row's own choice then stays, off, even if its rule says auto) */
function ksugAutoSet(id) {
  const cur = ksugShown(), r = cur && ksugPlan().find(x => x.s.id === id);
  if (!r || !r.canAuto || !r.free) return;
  const was = ksugFocused(), on = !r.auto;
  for (const s of cur.list) s.active = false;
  r.s.active = on; cur.sel = id;
  kcRender(); kpDraw();
  ksugRefocus(was);
}
/** the suggestions of `ids` become cues of the draft, on the pads their rows name; one edit for all of them.
 *  `all` (Add all): a toast with Undo says how many cues came */
function ksugAdd(ids, all) {
  if (!ksugShown() || !kcReady()) return;
  const rows = ksugPlan().filter(r => ids.includes(r.s.id) && ksugCan(r));
  if (!rows.length) return;
  const was = ksugFocused(), before = KC.cues.map(c => ({ ...c }));
  for (const { s, slot, mem, auto } of rows) {
    const comment = ksugNote(s), beats = s.out == null ? null : s.rule.loop, color = s.rule.color ? { color: s.rule.color } : {};
    if (slot != null) { KC.cues.push({ kind: 'hot', slot, ms: s.ms, out: s.out, comment, ...color }); SUG.added.push({ path: KC.path, kind: 'hot', slot, ms: s.ms, out: s.out, comment, beats }); }
    if (mem) { KC.cues.push({ kind: 'memory', ms: s.ms, out: s.out, comment, ...color, ...(auto ? { active: true } : {}) }); SUG.added.push({ path: KC.path, kind: 'memory', ms: s.ms, out: s.out, comment, beats }); }
  }
  kcChanged();
  ksugRefocus(was);
  if (all) kcUndoToast(t('keys.cue.added', { n: I18N.num(KC.cues.length - before.length) }), before);
}
/** `cue.addAll`: Add all, while the suggestions of the open file show */
function ksugAddAll() {
  if (typeof kpTabNow === 'function' && kpTabNow() !== 'cue') return;
  if (kcPart() === 'cue' && ksugShown()) ksugAdd(ksugPlan().map(r => r.s.id), true);
}
/** Listen: the file plays from the suggestion (a loop plays round). A file the player does not hold, or whose length it
 *  has not read yet, is loaded first and goes there once it has: nothing then if another file was opened meanwhile or
 *  the suggestion is gone */
function ksugListen(id) {
  const cur = ksugShown(), find = () => cur && cur.list.find(x => x.id === id);
  if (!find()) return;
  cur.sel = id; kpDraw();
  const go = a => { const s = find(); kcGo({ ms: s.ms, out: s.out }); if (a.paused) togglePlay(); };
  if (!kpAudio()) kpToggle();
  const a = kpAudio(); if (!a) return;
  if (isFinite(a.duration) && a.duration > 0) return go(a);   // plSeekTo needs the length
  const load = PLAYER.since;   // changes with every file the player loads
  a.addEventListener('loadedmetadata', () => {
    if (PLAYER.since === load && KSEL === cur.path && kpAudio() === a && ksugShown() === cur && find()) go(a);
  }, { once: true });
}
function ksugSkip(id) {
  const cur = ksugShown(); if (!cur) return;
  const was = ksugFocused();
  cur.list = cur.list.filter(x => x.id !== id);
  if (!ksugPlan().length) ksugDrop();
  kcRender(); kpDraw();
  ksugRefocus(was);
}
function ksugClose() {
  const was = ksugFocused();
  ksugDrop(); kcRender(); kpDraw();
  ksugRefocus(was);
}

/** the end of the hot cue card's header */
function ksugBtn() {
  const cur = ksugShown();
  return `<span class="spacer"></span><button class="btn btn-sm" id="kc-suggest" title="${esc(t('keys.sug.btnTip'))}"${KC.loading || (cur && cur.busy) ? ' disabled' : ''}>${icon('wand')}${esc(t('keys.sug.btn'))}</button>`;
}
/** where a row's cues go, in words */
function ksugTo(r) {
  const l = KC_HOT[r.pad];   // undefined for a rule with no pad: then only memory texts are used
  if (r.taken) return t(r.mem ? (r.auto ? 'keys.sug.to.takenMemAuto' : 'keys.sug.to.takenMem') : 'keys.sug.to.taken', { l });
  if (!ksugCan(r)) return t('keys.sug.memFull');
  if (!r.mem) return t('keys.sug.to.hot', { l });
  if (r.slot == null) return t(r.auto ? 'keys.sug.to.memAuto' : 'keys.sug.to.mem');
  return t(r.auto ? 'keys.sug.to.bothAuto' : 'keys.sug.to.both', { l });
}
/** the second cue's After / Before switch (two buttons, the shown place pressed) */
function ksugAltHtml(s) {
  // After / Before the intro loop, named by its pad when the template gives that loop one
  const cur = ksugShown(), loop = cur && cur.template && cur.template.rules.find(x => x.place.at === 'intro_loop' && x.hot != null);
  const word = act => loop ? t('keys.sug.' + act, { l: KC_HOT[loop.hot] }) : t('keys.sug.' + act + 'Loop');
  const pos = (act, on) => `<button class="btn btn-sm${on ? ' on' : ''}" data-sa="${act}" data-sid="${s.id}" aria-pressed="${on}">${esc(word(act))}</button>`;
  const label = s.rule.hot != null ? t('keys.sug.altLabel', { l: KC_HOT[s.rule.hot] }) : t('keys.sug.altLabelMem');
  return `<span class="kc-seg ksug-alt" role="group" aria-label="${esc(label)}">${pos('after', !s.early)}${pos('before', !!s.early)}</span>`;
}
function ksugRow(r) {
  const s = r.s, id = s.id;
  const btn = (act, label, body, off, cls = '', iconOnly = false) => `<button class="btn btn-sm${cls}" data-sa="${act}" data-sid="${id}"`
    + `${iconOnly ? ` title="${esc(label)}" aria-label="${esc(label)}"` : ''}${off ? ' disabled' : ''}>${body}</button>`;
  const time = s.out == null ? kcTime(s.ms) : t('keys.sug.range', { from: kcTime(s.ms), to: kcTime(s.out) });
  const len = kcJumpText(KC.jump);
  // Auto loop: a switch (pressed = on) on a row that adds a memory loop; off while the track has one already
  const auto = r.canAuto ? `<button class="btn btn-sm${r.auto ? ' on' : ''}" data-sa="auto" data-sid="${id}" aria-pressed="${r.auto}"${r.free ? '' : ' disabled'}`
    + ` title="${esc(t(r.free ? 'keys.sug.autoTip' : 'keys.sug.autoHave'))}">${esc(t('keys.sug.auto'))}</button>` : '';
  return `<div class="ksug-row">
    <span class="ksug-what"><i class="kc-sq" style="--c:${ksugColor(r)}"></i><b>${esc(ksugName(s))}</b><span class="tnum ksug-time">${esc(time)}</span><span class="faint">${esc(ksugTo(r))}</span></span>
    <span class="ksug-acts">${s.alt != null ? ksugAltHtml(s) : ''}${auto}<span class="kc-seg">${btn('earlier', t('keys.sug.earlier', { len }), icon('arrowLeft'), !ksugMoved(s, -KC.jump), ' btn-icon', true)}${btn('later', t('keys.sug.later', { len }), icon('arrowRight'), !ksugMoved(s, KC.jump), ' btn-icon', true)}</span>
      ${btn('listen', '', icon('play') + esc(t('keys.sug.listen')), false)}
      ${btn('add', '', icon('plus') + esc(t('keys.sug.add')), !ksugCan(r))}
      ${btn('skip', t('keys.sug.skip'), icon('x'), false, ' btn-icon btn-ghost', true)}</span>
  </div>`;
}
/** the header's note on the template when it is not the built-in one (or a playlist chose even that one) */
function ksugTplNote(cur) {
  const tp = cur.template;
  if (!tp || (tp.id === 'default' && !tp.lib)) return '';
  const name = tp.id === 'default' ? t('keys.tpl.builtin') : tp.name;
  return tp.lib ? t('keys.sug.tplLib', { name, lib: tp.lib.name }) : t('keys.sug.tpl', { name });
}
/** the rules of the search, in the template's order */
const ksugRules = cur => cur.template ? cur.template.rules : cur.list.map(s => s.rule);
function ksugCard() {
  const cur = ksugShown(); if (!cur) return '';
  const rows = cur.busy || cur.err ? [] : ksugPlan();
  const say = cur.busy ? spin(t('keys.sug.busy')) : cur.err ? esc(errText(cur.err)) : !cur.list.length ? esc(t('keys.sug.none')) : !rows.length ? esc(t('keys.sug.have')) : '';
  return `<section class="card kc-card kc-p-cue ksug">
    <div class="kc-h"><b>${esc(t('keys.sug.title'))}</b><span class="faint kc-hint">${esc(t('keys.sug.hint'))}${ksugTplNote(cur) ? ' ' + esc(ksugTplNote(cur)) : ''}</span><span class="spacer"></span>
      ${rows.filter(ksugCan).length > 1 ? `<button class="btn btn-sm" data-sa="all" data-sid=""${kbAria('cue.addAll')}>${icon('plus')}${esc(t('keys.sug.all'))}${kbKbd('cue.addAll')}</button>` : ''}
      <button class="btn btn-sm btn-icon btn-ghost" data-sa="close" data-sid="" title="${esc(t('keys.sug.close'))}" aria-label="${esc(t('keys.sug.close'))}">${icon('x')}</button></div>
    ${say ? `<div class="ksug-state${cur.err ? ' err' : ''}" role="status">${say}</div>` : ksugRules(cur).map(rule => {
      const r = rows.find(x => x.s.id === rule.id);
      // a place the search found none for says so, where its row would be (not a row: nothing to do with it)
      return r ? ksugRow(r) : cur.got.has(rule.id) ? '' : `<div class="ksug-miss faint">${esc(ksugMiss(rule))}</div>`;
    }).join('')}
  </section>`;
}
function ksugBind(box) {
  const ask = box.querySelector('#kc-suggest'); if (ask) ask.onclick = () => ksugAsk();
  ksugAuto();
  box.querySelectorAll('.ksug [data-sa]').forEach(b => { b.onclick = () => {
    const act = b.dataset.sa, id = b.dataset.sid;
    if (act === 'close') ksugClose();
    else if (act === 'all') ksugAdd(ksugPlan().map(r => r.s.id), true);
    else if (act === 'add') ksugAdd([id]);
    else if (act === 'listen') ksugListen(id);
    else if (act === 'skip') ksugSkip(id);
    else if (act === 'after' || act === 'before') ksugAlt(id, act === 'before');
    else if (act === 'auto') ksugAutoSet(id);
    else ksugMove(id, act === 'earlier' ? -KC.jump : KC.jump);
  }; });
}
/** the suggestions on both waveforms, over the cues (the end of kcDraw): white with dark edges, which no cue has. A
 *  point is a line, a loop two lines and hatching; each has a named strip on the close-up and a bar or a flag above the
 *  track on the overview. The one last moved or listened to (`SUG.cur.sel`) has thicker lines, a light fill and a white
 *  strip */
function ksugDraw(oc, W, H, dc, DW, DH, atMs, span, durMs) {
  const cur = ksugShown();
  if (!cur || (typeof kpTabNow === 'function' && kpTabNow() !== 'cue') || kcPart() !== 'cue') return;
  const dpr = window.devicePixelRatio || 1, px = n => Math.round(n * dpr), DARK = 'rgba(0,0,0,.85)';
  const x = ms => DW / 2 + (ms - atMs) / span * DW;
  // the selected one last, so it lies on top
  const list = ksugPlan().map(r => ({ s: r.s, sel: r.s.id === cur.sel })).sort((a, b) => a.sel - b.sel);
  const views = [[dc, x, DW, DH], [oc, ms => W * ms / durMs, W, H]];
  const hatch = (ctx, x0, x1, w, h, sel) => {
    const a = Math.max(0, x0), b = Math.min(w, x1), step = px(6);
    if (b <= a) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(a, 0, b - a, h); ctx.clip();
    if (sel) { ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(a, 0, b - a, h); }
    ctx.strokeStyle = kcMarkCols().bar; ctx.lineWidth = px(1);
    ctx.beginPath();
    // counted from the loop's start, so the lines move with the waveform
    for (let d = x0 + Math.floor((a - h - x0) / step) * step; d < b; d += step) { ctx.moveTo(d, h); ctx.lineTo(d + h, 0); }
    ctx.stroke();
    ctx.restore();
  };
  const line = (ctx, at, h, wide) => {
    const w = px(wide), a = Math.round(at - w / 2);
    ctx.fillStyle = DARK; ctx.fillRect(a - px(1), 0, w + 2 * px(1), h);
    ctx.fillStyle = '#fff'; ctx.fillRect(a, 0, w, h);
  };
  for (const { s, sel } of list) {
    for (const [ctx, at, w, h] of views) {
      if (s.out != null) hatch(ctx, at(s.ms), at(s.out), w, h, sel);
      for (const ms of s.out != null ? [s.ms, s.out] : [s.ms]) line(ctx, at(ms), h, sel ? 3 : 2);
    }
  }
  // the close-up's strip, just above the beat tags (their height as kpDraw leaves room for them)
  const tagH = Math.max(11, Math.min(15, DH * .1)) * 1.35 + 2, sh = px(16), sy = Math.round(DH - tagH - sh);
  dc.save();
  dc.font = `700 ${px(11)}px system-ui, sans-serif`; dc.textBaseline = 'middle';
  for (const { s, sel } of list) {
    const text = ksugNote(s), x0 = Math.round(x(s.ms));
    // a loop: a bar from its start to its end; a point: a flag right of its line
    const w = s.out != null ? Math.round(x(s.out)) - x0 : Math.ceil(dc.measureText(text).width) + 2 * px(5);
    if (x0 + w < 0 || x0 > DW) continue;
    dc.fillStyle = DARK; dc.fillRect(x0 - px(1), sy - px(1), w + 2 * px(1), sh + 2 * px(1));
    dc.fillStyle = '#fff'; dc.fillRect(x0, sy, w, sh);
    if (!sel) { dc.fillStyle = '#000'; dc.fillRect(x0 + px(1), sy + px(1), w - 2 * px(1), sh - 2 * px(1)); }
    dc.save();
    dc.beginPath(); dc.rect(x0, sy, w, sh); dc.clip();
    dc.fillStyle = sel ? '#000' : '#fff';
    dc.fillText(text, Math.max(0, x0) + px(5), sy + sh / 2 + px(.5));   // a loop's name stays at its visible left edge
    dc.restore();
  }
  dc.restore();
  // the overview: in the room above the track (KP_OVER_PAD.top), no name
  const oy = -px(8), oh = px(7);
  oc.save();
  oc.fillStyle = '#fff';
  for (const { s } of list) {
    const x0 = W * s.ms / durMs;
    if (s.out != null) { oc.fillRect(x0, oy, Math.max(px(2), W * (s.out - s.ms) / durMs), oh); continue; }
    oc.fillRect(x0 - px(1), oy, px(2), oh);
    oc.beginPath(); oc.moveTo(x0, oy); oc.lineTo(x0 + px(8), oy + oh / 2); oc.lineTo(x0, oy + oh); oc.fill();
  }
  oc.restore();
}
