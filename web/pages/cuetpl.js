/* Settings › Cues: the cue templates Suggest cues follows (loaded after pages/cuesuggest.js, whose ksugWhere words a rule's
   place; drawn at the end of the Cues card by settings.js). A template is an ordered list of rules (src/cuesuggest.ts
   CueRule): a place, an offset in bars, a point or a loop, a pad, a memory cue, auto, a colour and a comment. The built-in
   template (S.cue_template_default) can be read, not changed; "Copy to change" or New makes one of the user's.

   Which template is in use is saved at once (the list's choice, cue_template); a playlist's own template too
   (cue_template_libs). The templates themselves are a draft (CTPL.draft: the user's templates as edited, null while
   there is no edit) until Save sends cue_templates; Discard drops it. Problems show under the rules and keep Save
   disabled. Every control is a native element, reached with Tab. */

/** draft: the templates as edited or null; shown: the id of the template on screen (null: the one in use); rename: its
 *  name field is open; fresh: ids made in this draft and not saved yet */
const CTPL = { draft: null, shown: null, rename: false, fresh: new Set() };
const CTPL_MAX_RULES = 16, CTPL_MAX_TEMPLATES = 20, CTPL_LOOPS = [0, 1, 2, 4, 8, 16, 32, 64, 128];
const CTPL_PLACES = ['intro_loop', 'entry', 'end_loop', 'phrase'];
const CTPL_PHRASES = ['intro', 'up', 'down', 'chorus', 'outro', 'verse', 'bridge'];
const CTPL_PADS = 'ABCDEFGH';

const ctplSaved = S => S.cue_templates || [];
const ctplList = S => CTPL.draft || ctplSaved(S);
const ctplBuiltin = S => S.cue_template_default || { id: 'default', name: '', rules: [] };
const ctplName = (S, tp) => tp.id === 'default' ? t('keys.tpl.builtin') : tp.name;
/** the template on screen: the one picked, else the one in use, else the built-in */
function ctplShownId(S) {
  const ids = ['default', ...ctplList(S).map(x => x.id)];
  return ids.includes(CTPL.shown) ? CTPL.shown : ids.includes(S.cue_template) ? S.cue_template : 'default';
}
const ctplTpl = S => ctplShownId(S) === 'default' ? ctplBuiltin(S) : ctplList(S).find(x => x.id === ctplShownId(S));
const ctplCopy = v => JSON.parse(JSON.stringify(v));
/** the draft as it would be saved: names trimmed */
const ctplClean = list => list.map(x => ({ ...x, name: x.name.trim(), rules: x.rules.map(r => ({ ...r, name: r.name.trim() })) }));
const ctplDirty = S => !!CTPL.draft && JSON.stringify(ctplClean(CTPL.draft)) !== JSON.stringify(ctplSaved(S));
/** make sure there is a draft to edit; answers the shown template in it */
function ctplEdit(S) {
  if (!CTPL.draft) CTPL.draft = ctplCopy(ctplSaved(S));
  return ctplTpl(S);
}

/** a loop's length in words; from a bar (4 beats) with its bars too, as the offset is counted in bars */
const ctplLoopLabel = n => n < 4 ? tn('keys.tpl.loopN', n) : tn('keys.tpl.loopBars', n / 4, { beats: tn('keys.tpl.loopN', n) });
/** a rule in words: "Hot cue D + memory cue: 8-beat loop, 2 bars after the 1st Chorus" */
function ctplPreview(r) {
  const l = r.hot != null ? CTPL_PADS[r.hot] : '';
  const to = r.hot != null ? t(r.memory ? (r.auto ? 'keys.sug.to.bothAuto' : 'keys.sug.to.both') : 'keys.sug.to.hot', { l })
    : t(r.auto ? 'keys.sug.to.memAuto' : 'keys.sug.to.mem');
  const kind = r.loop ? ctplLoopLabel(r.loop) : t('keys.tpl.point');
  return t(r.bars ? 'keys.tpl.preview' : 'keys.tpl.previewAt', { to, kind, where: ksugWhere(r) });
}
/** what is wrong with a template: each problem's text and the indexes of the rules at fault */
function ctplProblems(tp) {
  const out = [], add = (why, rules = []) => out.push({ why, rules });
  const where = fits => tp.rules.map((r, i) => fits(r) ? i : -1).filter(i => i >= 0);
  const named = rules => I18N.list(rules.map(i => I18N.num(i + 1)));
  if (!tp.name.trim() && tp.id !== 'default') add(t('keys.tpl.p.noName'));
  if (!tp.rules.length) add(t('keys.tpl.p.noRules'));
  if (tp.rules.length > CTPL_MAX_RULES) add(t('keys.tpl.p.tooMany', { n: CTPL_MAX_RULES }));
  const pads = tp.rules.map(r => r.hot).filter(h => h != null);
  [...new Set(pads.filter((h, i) => pads.indexOf(h) !== i))].forEach(h => {
    const rules = where(r => r.hot === h);
    add(t('keys.tpl.p.padTwice', { rules: named(rules), l: CTPL_PADS[h] }), rules);
  });
  const autos = where(r => r.auto);
  if (autos.length > 1) add(t('keys.tpl.p.autoTwice', { rules: named(autos) }), autos);
  tp.rules.forEach((r, i) => { if (r.hot == null && !r.memory) add(t('keys.tpl.p.empty', { n: i + 1 }), [i]); });
  return out;
}
/** every problem of the draft: the shown template's as they are, another one's with its name */
function ctplAllProblems(S) {
  if (!CTPL.draft) return [];
  const shown = ctplShownId(S);
  return CTPL.draft.flatMap(tp => ctplProblems(tp).map(({ why }) => tp.id === shown ? why : t('keys.tpl.p.other', { name: tp.name.trim() || tp.id, why })));
}
/** the rules of the template on screen that a problem names (only a draft can have one) */
const ctplBadRules = tp => new Set(CTPL.draft && tp.id !== 'default' ? ctplProblems(tp).flatMap(p => p.rules) : []);

const ctplOpt = (v, label, on) => `<option value="${esc(String(v))}"${on ? ' selected' : ''}>${esc(label)}</option>`;
const ctplSel = (f, label, opts, on, handler, off) => `<label class="ctpl-f"><span>${esc(label)}</span><span class="select-wrap"><select data-f="${f}"${off ? ' disabled' : ''} onchange="${handler}">${
  opts.map(([v, l]) => ctplOpt(v, l, String(v) === String(on))).join('')}</select></span></label>`;
const ctplNth = n => n === -1 ? 'last' : n;

function ctplRuleHtml(tp, r, i, ro) {
  const dis = ro ? ' disabled' : '', p = r.place;
  const canAuto = r.memory && r.loop > 0;
  const fields = [
    ctplSel(`r${i}-place`, t('keys.tpl.place'), CTPL_PLACES.map(a => [a, t('keys.tpl.at.' + a)]), p.at, `ctplSet(${i},'place',this)`, ro),
    p.at === 'phrase' ? ctplSel(`r${i}-phrase`, t('keys.tpl.phrase'), CTPL_PHRASES.map(a => [a, t('keys.phr.kind.' + a)]), p.phrase, `ctplSet(${i},'phrase',this)`, ro) : '',
    p.at === 'phrase' ? ctplSel(`r${i}-nth`, t('keys.tpl.which'), [1, 2, 3, 4, 5, 6, 7, 8, 'last'].map(n => [n, t('keys.sug.nth.' + n)]), ctplNth(p.nth), `ctplSet(${i},'nth',this)`, ro) : '',
    `<label class="ctpl-f"><span>${esc(t('keys.tpl.bars'))}</span><input class="input ctpl-num" type="number" min="-64" max="64" step="1" data-f="r${i}-bars" value="${r.bars}"${dis} onchange="ctplSet(${i},'bars',this)"></label>`,
    ctplSel(`r${i}-loop`, t('keys.tpl.loop'), CTPL_LOOPS.map(n => [n, n ? ctplLoopLabel(n) : t('keys.tpl.point')]), r.loop, `ctplSet(${i},'loop',this)`, ro),
    ctplSel(`r${i}-hot`, t('keys.tpl.pad'), [['', t('keys.tpl.padNone')], ...[...CTPL_PADS].map((l, h) => [h, l])], r.hot == null ? '' : r.hot, `ctplSet(${i},'hot',this)`, ro),
  ].join('');
  const checks = `<label class="ctpl-f ctpl-chk"><input type="checkbox" data-f="r${i}-memory"${r.memory ? ' checked' : ''}${dis} onchange="ctplSet(${i},'memory',this)"><span>${esc(t('keys.tpl.memory'))}</span></label>
    <label class="ctpl-f ctpl-chk" title="${esc(t(canAuto ? 'keys.tpl.autoTip' : 'keys.tpl.autoNeeds'))}"><input type="checkbox" data-f="r${i}-auto"${r.auto ? ' checked' : ''}${ro || !canAuto ? ' disabled' : ''} onchange="ctplSet(${i},'auto',this)"><span>${esc(t('keys.tpl.auto'))}</span></label>
    <label class="ctpl-f ctpl-chk"><input type="checkbox" data-f="r${i}-color-on"${r.color ? ' checked' : ''}${dis} onchange="ctplSet(${i},'colorOn',this)"><span>${esc(t('keys.tpl.color'))}</span></label>
    ${r.color ? `<input class="ctpl-color" type="color" data-f="r${i}-color" value="${esc(r.color)}" aria-label="${esc(t('keys.tpl.color'))}"${dis} onchange="ctplSet(${i},'color',this)">` : ''}`;
  const name = `<label class="ctpl-f ctpl-grow"><span>${esc(t('keys.tpl.comment'))}</span><input class="input" type="text" maxlength="40" data-f="r${i}-name" value="${esc(r.name)}" placeholder="${esc(t('keys.tpl.commentPh'))}"${dis} oninput="ctplText(${i},this)"></label>`;
  const btn = (act, ico, label, off) => `<button class="btn btn-sm btn-icon btn-ghost" type="button" data-f="r${i}-${act}" title="${esc(label)}" aria-label="${esc(label)}"${off ? ' disabled' : ''} onclick="ctpl${act[0].toUpperCase() + act.slice(1)}(${i})">${icon(ico)}</button>`;
  return `<div class="ctpl-rule${ctplBadRules(tp).has(i) ? ' ctpl-bad' : ''}" role="group" aria-label="${esc(t('keys.tpl.rule', { n: i + 1 }))}">
    <div class="ctpl-fields"><b class="ctpl-n">${esc(t('keys.tpl.rule', { n: i + 1 }))}</b>${fields}${checks}${name}
      ${ro ? '' : `<span class="ctpl-acts">${btn('up', 'arrowUp', t('keys.tpl.up'), i === 0)}${btn('down', 'arrowDown', t('keys.tpl.down'), i === tp.rules.length - 1)}${btn('remove', 'trash', t('keys.tpl.remove'), false)}</span>`}</div>
    <div class="ctpl-prev faint" data-prev="${i}">${esc(ctplPreview(r))}</div>
  </div>`;
}
function ctplProblemsHtml(S) {
  const list = ctplAllProblems(S);
  return list.map(x => `<div>${esc(x)}</div>`).join('');
}
function ctplFootHtml(S) {
  const dirty = ctplDirty(S), bad = ctplAllProblems(S).length > 0;
  return `<span class="faint" id="ctpl-state">${esc(t(dirty ? 'keys.tpl.dirty' : 'keys.tpl.clean'))}</span><span class="spacer"></span>
    <button class="btn btn-sm btn-ghost" type="button" id="ctpl-discard" data-f="discard"${dirty ? '' : ' disabled'} onclick="ctplDiscard()">${esc(t('keys.tpl.discard'))}</button>
    <button class="btn btn-sm btn-primary" type="button" id="ctpl-save" data-f="save"${dirty && !bad ? '' : ' disabled'} onclick="ctplSave()">${icon('check')}${esc(t('keys.tpl.save'))}</button>`;
}
/** the card's end: the template list and its rules, then the playlists' own templates */
function ctplHtml(S) {
  const tp = ctplTpl(S), ro = tp.id === 'default', list = ctplList(S);
  const saved = ['default', ...ctplSaved(S).map(x => x.id)];
  const head = `<div class="ctpl-bar">
      <label class="ctpl-f"><span>${esc(t('keys.tpl.pick'))}</span><span class="select-wrap ctpl-pick"><select id="ctpl-sel" data-f="sel" onchange="ctplPick(this.value)">${
        [ctplBuiltin(S), ...list].map(x => ctplOpt(x.id, ctplName(S, x), x.id === tp.id)).join('')}</select></span></label>
      <button class="btn" type="button" data-f="new" title="${esc(t('keys.tpl.newTip'))}"${list.length >= CTPL_MAX_TEMPLATES ? ' disabled' : ''} onclick="ctplNew()">${icon('plus')}${esc(t('keys.tpl.new'))}</button>
      ${ro ? `<button class="btn" type="button" data-f="copy"${list.length >= CTPL_MAX_TEMPLATES ? ' disabled' : ''} onclick="ctplNew()">${icon('copy')}${esc(t('keys.tpl.copyToChange'))}</button>`
        : `<button class="btn" type="button" data-f="rename" onclick="ctplRename()">${icon('pencil')}${esc(t('keys.tpl.rename'))}</button>
           <button class="btn btn-ghost" type="button" data-f="delete" onclick="ctplDelete()">${icon('trash')}${esc(t('keys.tpl.delete'))}</button>`}
    </div>
    ${!ro && CTPL.rename ? `<div class="ctpl-bar"><label class="ctpl-f ctpl-grow"><span>${esc(t('keys.tpl.name'))}</span><input class="input" type="text" id="ctpl-name" data-f="name" maxlength="40" value="${esc(tp.name)}" oninput="ctplNameText(this)" onkeydown="if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();ctplRenameDone();}"></label>
      <button class="btn" type="button" data-f="namedone" onclick="ctplRenameDone()">${icon('check')}${esc(t('keys.tpl.done'))}</button></div>` : ''}
    ${ro ? `<p class="faint ctpl-note">${esc(t('keys.tpl.readOnly'))}</p>` : CTPL.fresh.has(tp.id) ? `<p class="faint ctpl-note">${esc(t('keys.tpl.fresh'))}</p>` : ''}`;
  // the built-in template is read, not filled in: its rules as sentences
  const rules = ro ? `<ol class="ctpl-list">${tp.rules.map(r => `<li>${esc(ctplPreview(r))}</li>`).join('')}</ol>`
    : tp.rules.map((r, i) => ctplRuleHtml(tp, r, i, ro)).join('')
      + `<div class="ctpl-bar"><button class="btn btn-sm" type="button" data-f="add" onclick="ctplAdd()">${icon('plus')}${esc(t('keys.tpl.add'))}</button></div>`;
  // no save row under it, unless another template has changes that wait to be saved
  const end = ro && !ctplDirty(S) ? '' : `<div class="ctpl-problems" id="ctpl-problems" role="alert">${ctplProblemsHtml(S)}</div>
    <div class="ctpl-foot" id="ctpl-foot">${ctplFootHtml(S)}</div>`;
  const libs = (DATA.libraries || []).filter(l => l.uid);
  const libRows = libs.length ? `<div class="ctpl-libs"><b>${esc(t('keys.tpl.libsTitle'))}</b><span class="faint">${esc(t('keys.tpl.libsHint'))}</span>
      ${libs.map(l => { const own = (S.cue_template_libs || {})[l.uid] || '';
        return `<label class="ctpl-f ctpl-lib"><span>${esc(l.name)}</span><span class="select-wrap"><select data-f="lib-${esc(l.uid)}" data-uid="${esc(l.uid)}" aria-label="${esc(t('keys.tpl.libLabel', { name: l.name }))}" onchange="ctplLib(this)">${
          ctplOpt('', t('keys.tpl.libActive'), !own)}${saved.map(id => ctplOpt(id, id === 'default' ? t('keys.tpl.builtin') : ctplSaved(S).find(x => x.id === id).name, own === id)).join('')}</select></span></label>`; }).join('')}
    </div>` : '';
  return `<div class="ctpl" id="ctpl" role="group" aria-label="${esc(t('keys.tpl.title'))}">
    <div class="ctpl-title"><b>${esc(t('keys.tpl.title'))}</b><span class="faint">${esc(t('keys.tpl.hint'))}</span></div>
    ${head}${rules}
    ${end}
    ${libRows}
  </div>`;
}

/** draw the editor again; the focus goes to the control `f` (a data-f), else the one that had it, falling back to `alt` */
function ctplPaint(f, alt) {
  const box = document.getElementById('ctpl'); if (!box) return;
  const had = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.f : '';
  box.outerHTML = ctplHtml(DATA.settings || {});
  for (const want of [f || had, alt]) {
    const el = want && document.querySelector(`#ctpl [data-f="${want}"]`);
    if (el && !el.disabled) { el.focus({ preventScroll: true }); return; }
  }
}
/** a typed change: the previews, the problems and the buttons are drawn again, nothing else (the field keeps its focus) */
function ctplSoft() {
  const S = DATA.settings || {}, tp = ctplTpl(S);
  const pr = document.getElementById('ctpl-problems'), ft = document.getElementById('ctpl-foot');
  if (pr) pr.innerHTML = ctplProblemsHtml(S);
  if (ft) ft.innerHTML = ctplFootHtml(S);
  const bad = ctplBadRules(tp);
  document.querySelectorAll('#ctpl .ctpl-rule').forEach((e, i) => e.classList.toggle('ctpl-bad', bad.has(i)));
  document.querySelectorAll('#ctpl [data-prev]').forEach(e => { const r = tp.rules[+e.dataset.prev]; if (r) e.textContent = ctplPreview(r); });
  const sel = document.getElementById('ctpl-sel');
  if (sel && sel.selectedOptions[0]) sel.selectedOptions[0].textContent = ctplName(S, tp);
}

/** the template picked is the one Suggest cues follows (saved at once when it is saved); one only in the draft is shown */
function ctplPick(id) {
  const S = DATA.settings || {};
  CTPL.shown = id; CTPL.rename = false;
  const saved = id === 'default' || ctplSaved(S).some(x => x.id === id);
  if (saved && S.cue_template !== id) stSave({ cue_template: id }, t('keys.tpl.picked'));
  else ctplPaint('sel');
}
/** a new template: a copy of the one shown (the built-in one gets "My template") */
function ctplNew() {
  const S = DATA.settings || {}, from = ctplTpl(S);
  ctplEdit(S);
  let id;
  do id = 't' + Math.random().toString(36).slice(2, 9); while (id === 'default' || CTPL.draft.some(x => x.id === id));
  const base = from.id === 'default' ? t('keys.tpl.myName') : from.name.trim();
  let name = base.slice(0, 40), n = 1;
  while (CTPL.draft.some(x => x.name === name)) name = base.slice(0, 40 - String(++n).length - 1) + ' ' + n;
  CTPL.draft.push({ id, name, rules: ctplCopy(from.rules) });
  CTPL.fresh.add(id);
  CTPL.shown = id; CTPL.rename = false;
  ctplPaint('sel');
}
function ctplRename() { CTPL.rename = true; ctplEdit(DATA.settings || {}); ctplPaint('name'); }
function ctplRenameDone() { CTPL.rename = false; ctplPaint('rename'); }
function ctplNameText(el) { ctplEdit(DATA.settings || {}).name = el.value; ctplSoft(); }
/** Delete asks first; the template leaves the draft, it is gone for good with Save */
async function ctplDelete() {
  const S = DATA.settings || {}, tp = ctplTpl(S);
  if (tp.id === 'default') return;
  const ok = await uiConfirm({ title: t('keys.tpl.deleteTitle'), body: `<p>${esc(t('keys.tpl.deleteAsk', { name: tp.name }))}</p>`, ok: t('keys.tpl.deleteOk'), danger: true, icon: 'trash', safe: true });
  if (!ok) return;
  ctplEdit(S);
  CTPL.draft = CTPL.draft.filter(x => x.id !== tp.id);
  CTPL.fresh.delete(tp.id);
  CTPL.shown = 'default'; CTPL.rename = false;
  ctplPaint('sel');
}
function ctplDiscard() { CTPL.draft = null; CTPL.fresh.clear(); CTPL.rename = false; CTPL.shown = null; ctplPaint('sel'); }
/** Save: the templates; a template made in this draft and shown is used from now on */
async function ctplSave() {
  const S = DATA.settings || {};
  if (!ctplDirty(S) || ctplAllProblems(S).length) return;
  const patch = { cue_templates: ctplClean(CTPL.draft) }, shown = ctplShownId(S);
  if (CTPL.fresh.has(shown)) patch.cue_template = shown;
  if (await stSave(patch, t('keys.tpl.saved'))) { CTPL.draft = null; CTPL.fresh.clear(); CTPL.rename = false; CTPL.shown = shown; ctplPaint('save'); }
}
/** a playlist's own template: '' = the active one */
function ctplLib(el) {
  const S = DATA.settings || {}, own = { ...(S.cue_template_libs || {}) };
  if (el.value) own[el.dataset.uid] = el.value; else delete own[el.dataset.uid];
  stSave({ cue_template_libs: own }, t('keys.tpl.libSaved'));
}

/** a rule of the shown template changed through one of its controls */
function ctplSet(i, field, el) {
  const S = DATA.settings || {}, tp = ctplEdit(S), r = tp.rules[i];
  if (!r) return;
  if (field === 'place') r.place = el.value === 'phrase' ? { at: 'phrase', phrase: r.place.phrase || 'chorus', nth: r.place.nth || 1 } : { at: el.value };
  else if (field === 'phrase') r.place.phrase = el.value;
  else if (field === 'nth') r.place.nth = el.value === 'last' ? -1 : +el.value;
  else if (field === 'bars') { const n = Math.round(Number(el.value)); r.bars = isFinite(n) ? Math.max(-64, Math.min(64, n)) : 0; }
  else if (field === 'loop') { r.loop = +el.value; if (!r.loop) r.auto = false; }
  else if (field === 'hot') r.hot = el.value === '' ? null : +el.value;
  else if (field === 'memory') { r.memory = el.checked; if (!r.memory) r.auto = false; }
  else if (field === 'auto') r.auto = el.checked;
  else if (field === 'colorOn') r.color = el.checked ? (r.hot != null && S.cue_colors ? S.cue_colors[r.hot] : '#e0453a') : null;
  else if (field === 'color') r.color = el.value.toLowerCase();
  ctplPaint(`r${i}-${field === 'colorOn' ? 'color-on' : field}`);
}
/** a comment typed */
function ctplText(i, el) { const r = ctplEdit(DATA.settings || {}).rules[i]; if (r) { r.name = el.value; ctplSoft(); } }
/** a rule moved: the focus stays on the same button of the rule now in its place (or the other arrow, at an end) */
function ctplMove(i, by) {
  const tp = ctplEdit(DATA.settings || {}), j = i + by;
  if (j < 0 || j >= tp.rules.length) return;
  [tp.rules[i], tp.rules[j]] = [tp.rules[j], tp.rules[i]];
  const act = by < 0 ? 'up' : 'down';
  ctplPaint(`r${j}-${act}`, `r${j}-${by < 0 ? 'down' : 'up'}`);
}
const ctplUp = i => ctplMove(i, -1), ctplDown = i => ctplMove(i, 1);
function ctplRemove(i) {
  const tp = ctplEdit(DATA.settings || {});
  tp.rules.splice(i, 1);
  ctplPaint(`r${Math.min(i, tp.rules.length - 1)}-remove`, 'add');
}
function ctplAdd() {
  const tp = ctplEdit(DATA.settings || {});
  let n = tp.rules.length + 1;
  while (tp.rules.some(r => r.id === 'r' + n)) n++;
  const free = [...Array(8).keys()].find(h => !tp.rules.some(r => r.hot === h));
  tp.rules.push({ id: 'r' + n, place: { at: 'entry' }, bars: 0, loop: 0, hot: free ?? null, memory: free == null, auto: false, color: null, name: '' });
  ctplPaint(`r${tp.rules.length - 1}-place`);
}
