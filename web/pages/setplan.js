// Set builder: the set plan. A set has a length and phases back to back on a timeline, each with an energy band its
// tracks stay in, against the set's base level or fixed; every slot's band follows from where its track plays. Here:
// the strip over the slot list (the base level, the phases, their bands, the set's tracks on the same time axis), the
// phase headers of the list, the phase's popover, the drags, and the saved templates. The math is pages/setmath.js (sbPlanSlots and the like), the page's state `SB`
// (pages/setbuilder.js, loaded after this file); nothing here runs when the file loads.

/** whether the strip is shown: unless it was closed (the preference setBuilderPlan) */
const sbPlanShown = () => PREFS.setBuilderPlan !== 'closed';
/** a set's plan as the page shows it: a drag's draft, else the one sent and not answered yet, else the stored one */
function sbPlanOf(set) {
  if (SB.planDrag && SB.planDrag.set === set.id) return SB.planDrag.plan;
  const sent = SB.planSent.get(set.id);
  return sent ? sent.plan : set.plan || null;
}
/** the base level guessed for a set: the median energy of its Bank on the scale the page shows */
function sbPlanGuess(set) {
  const scale = sbScale(set);
  return sbGuessBase(set.bank.map(p => scale[p]));
}
/** how the set lies on its plan (sbPlanSlots' answer) with `plan`, `base` (the level its relative bands stand on: the
 *  plan's own, else the guessed one), `times` (per slot [start, end], minutes) and `total`, the minutes its tracks
 *  play; without a plan every slot's phase and band are null */
function sbPlanNow(set) {
  const plan = sbPlanOf(set);
  if (!plan) return { plan: null, base: null, slots: set.slots.map(() => ({ phase: null, band: null })), phases: [], over: 0, times: [], total: 0 };
  const st = sbSlotTimes(set), times = st.spans.map(([a, b]) => [a / 60, b / 60]);
  const base = plan.base ?? sbPlanGuess(set);
  return { plan, base, times, total: st.len / 60, ...sbPlanSlots(plan, times, base) };
}
/** the band slot `i` should have, {lo, hi, phase (its index, or null), name (the phase's, or '')}: its own target (set
 *  by hand in the slot's More: one level), else its phase's; null without either */
function sbTargetOf(set, i) {
  const own = set.slots[i].aim, now = sbPlanOf(set) ? sbPlanNow(set) : null, at = now ? now.slots[i].phase : null;
  const name = at != null ? now.plan.phases[at].name : '';
  if (own != null) return { lo: own, hi: own, phase: at, name };
  return at == null ? null : { lo: now.slots[i].band[0], hi: now.slots[i].band[1], phase: at, name };
}

/* ---------- the words ---------- */
/** a stretch of the set in minutes, "30–50 min" */
const sbPlanRange = (from, to) => `${from}–${to} ${t('setbuilder.plan.min')}`;
/** an energy band as read, "E5–E7", one level as "E7" */
const sbEnRange = (lo, hi) => lo === hi ? t('setbuilder.track.energy', { n: I18N.num(lo) })
  : t('setbuilder.track.energy', { n: I18N.num(lo) }) + '–' + t('setbuilder.track.energy', { n: I18N.num(hi) });
/** a band against the base level as read, "base -2 to -1" */
const sbRelText = ([lo, hi]) => lo === hi ? t('setbuilder.plan.relOne', { n: sbSigned(lo) }) : t('setbuilder.plan.relRange', { lo: sbSigned(lo), hi: sbSigned(hi) });
/** a phase's band alone, to be stored: {rel} or {abs} */
const sbBandOf = p => p.abs ? { abs: [...p.abs] } : { rel: [...p.rel] };
const sbTplName = k => t({ club: 'setbuilder.plan.tplClub', peak: 'setbuilder.plan.tplPeak', closing: 'setbuilder.plan.tplClosing' }[k]);
const sbTplPhase = k => t({ runup: 'setbuilder.plan.ph.runup', warmup: 'setbuilder.plan.ph.warmup', plateau: 'setbuilder.plan.ph.plateau',
  bangers: 'setbuilder.plan.ph.bangers', brake: 'setbuilder.plan.ph.brake', anthems: 'setbuilder.plan.ph.anthems', entry: 'setbuilder.plan.ph.entry',
  breather: 'setbuilder.plan.ph.breather', peak: 'setbuilder.plan.ph.peak', takeover: 'setbuilder.plan.ph.takeover', finale: 'setbuilder.plan.ph.finale' }[k]);
/** a built-in template as a saved one is: {len, phases} with their names in the app's language */
const sbTplOf = k => ({ len: SB_PLAN_TPL[k].len, phases: SB_PLAN_TPL[k].phases.map(([name, min, lo, hi]) => ({ name: sbTplPhase(name), min, rel: [lo, hi] })) });
const sbPhaseId = () => 'ph' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const sbByKey = key => [...document.querySelectorAll('[data-sbk]')].find(x => x.dataset.sbk === key) || null;

/* ---------- the strip ---------- */
/** what stands in the strip: nothing while it is closed; without a plan one row that starts one; else the header
 *  (length, templates, a new phase, remove) over the chart */
function sbPlanHtml(set, scale) {
  if (!sbPlanShown()) return '';
  const plan = sbPlanOf(set);
  const tpl = label => `<button type="button" class="btn btn-sm" data-sbk="plan:tpl" aria-haspopup="menu" onclick="sbPlanTplMenu(this)">${esc(label)}${icon('chevronDown')}</button>`;
  if (!plan) return `<div class="sbl-pl-none"><span class="sbl-lab">${esc(t('setbuilder.plan.none'))}</span><span class="spacer"></span>${tpl(t('setbuilder.plan.fromTpl'))}<button type="button" class="btn btn-sm" data-sbk="plan:new" onclick="sbPlanNew()">${esc(t('setbuilder.plan.newPlan'))}</button></div>`;
  const remove = t('setbuilder.plan.remove');
  return `<div class="sbl-pl-head">
      <label class="sbl-pl-len"><span>${esc(t('setbuilder.plan.len'))}</span><input class="input tnum" type="number" data-sbk="plan:len" min="${SB_PLAN.lenMin}" max="${SB_PLAN.lenMax}" step="5" value="${plan.len}" onchange="sbPlanLen(this)"><span>${esc(t('setbuilder.plan.min'))}</span></label>
      <span class="spacer"></span>
      ${tpl(t('setbuilder.plan.tpl'))}
      <button type="button" class="btn btn-sm" data-sbk="plan:add" title="${esc(t('setbuilder.plan.addTip'))}" onclick="sbPlanAddPhase()"${plan.phases.length >= SB_PLAN.phases ? ' disabled' : ''}>${icon('plus')}${esc(t('setbuilder.plan.add'))}</button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-sbk="plan:remove" title="${esc(remove)}" aria-label="${esc(remove)}" onclick="sbPlanRemove()">${icon('trash')}</button>
    </div>
    <div id="sbl-pl-body">${sbPlanChartHtml(set, scale)}</div>`;
}
/** the base level over the chart: minus, the level, plus; then "(guessed)" while it is the guess, else the way
 *  back to the guess */
function sbPlanBaseHtml(now) {
  const own = now.plan.base != null, base = now.base, back = t('setbuilder.plan.baseBackTip');
  const step = (dir, sign, key, off) => `<button type="button" class="btn btn-icon btn-sm" data-sbk="plan:base:${dir}" title="${esc(t(key))}" aria-label="${esc(t(key))}" onclick="sbPlanBaseStep(${dir})"${off ? ' disabled' : ''}>${sign}</button>`;
  return `<div class="sbl-pl-base"><span class="sbl-pl-base-l" title="${esc(t('setbuilder.plan.baseTip'))}">${esc(t('setbuilder.plan.base'))}</span>
    <span class="kc-seg">${step(-1, '−', 'setbuilder.plan.baseDown', base <= 1)}<output class="sbl-pl-base-n tnum">${esc(t('setbuilder.track.energy', { n: base }))}</output>${step(1, '+', 'setbuilder.plan.baseUp', base >= 10)}</span>
    ${own ? `<button type="button" class="btn btn-ghost btn-sm" data-sbk="plan:base:guess" title="${esc(back)}" onclick="sbPlanBaseGuess()">${icon('undo')}${esc(t('setbuilder.plan.baseBack'))}</button>`
    : `<span class="sbl-pl-guessed">${esc(t('setbuilder.plan.baseGuessed'))}</span>`}</div>`;
}
/** the chart: one time axis for the phases (blocks back to back, each a button that opens it), each phase's energy band
 *  shaded on 1 to 10, the set's tracks at their energy, the time past the set's length shaded, and over it the base
 *  level with what is left or over */
function sbPlanChartHtml(set, scale) {
  const now = sbPlanNow(set), plan = now.plan, drag = SB.planDrag && SB.planDrag.set === set.id ? SB.planDrag : null;
  const sum = plan.phases.reduce((a, p) => a + p.min, 0);
  const span = drag ? drag.span : Math.max(plan.len, now.total, sum);
  const pct = v => Math.round(v / span * 10000) / 100 + '%';
  // a level is a tenth of the height, 10 on top: a track stands in the middle of its level, a band fills its levels
  const vy = v => Math.round(v * 1000) / 100 + '%', y = e => vy(10.5 - e);
  let blocks = '', bands = '', dots = '', edges = '';
  plan.phases.forEach((p, i) => {
    const at = now.phases[i], over = Math.round(at.over), box = `left:${pct(at.start)};width:${pct(p.min)}`;
    const [lo, hi] = at.band, en = sbEnRange(lo, hi);
    const tracks = tn('setbuilder.plan.tracks', at.n), late = over >= 1 ? t('setbuilder.plan.over', { n: over }) : '';
    const tip = [p.name, sbPlanRange(at.start, at.end), en, tracks, late].filter(Boolean).join(' · ');
    blocks += `<button type="button" class="sbl-ph${i % 2 ? ' odd' : ''}${late ? ' late' : ''}" style="${box}" data-sbk="${esc('plan:ph:' + p.id)}" title="${esc(tip)}" aria-label="${esc(tip + '. ' + t('setbuilder.plan.edit'))}" aria-haspopup="dialog" onclick="sbPhasePop(this, ${sbArg(p.id)})">
      <span class="sbl-ph-top"><span class="sbl-ph-name">${esc(p.name)}</span><span class="sbl-ph-min tnum">${esc(t('setbuilder.plan.mins', { n: p.min }))}</span><span class="sbl-ph-en tnum">${esc(en)}</span></span>
      <span class="sbl-ph-foot tnum"><span class="sbl-ph-n"><span class="sbl-ph-full">${esc(tracks)}</span><span class="sbl-ph-short">${at.n}</span></span>${late ? `<span class="sbl-pl-over"><span class="sbl-ph-full">${esc(late)}</span><span class="sbl-ph-short">+${over}</span></span>` : ''}</span>
    </button>`;
    bands += `<span class="sbl-pl-band" style="${box};top:${vy(10 - hi)};height:${vy(hi - lo + 1)}" data-lo="${lo}" data-hi="${hi}" aria-hidden="true"></span>`;
    const dot = (side, v, key) => `<span class="sbl-pl-dot ${side}" style="top:${vy(v)}" title="${esc(t(key, { name: p.name }))}" onpointerdown="sbPlanDown(event, '${side}', ${i})"></span>`;
    dots += `<div class="sbl-pl-ends" style="${box}" aria-hidden="true">${dot('hi', 10 - hi, 'setbuilder.plan.dragHi')}${dot('lo', 11 - lo, 'setbuilder.plan.dragLo')}</div>`;
    edges += `<span class="sbl-pl-edge" style="left:${pct(at.end)}" aria-hidden="true" title="${esc(t('setbuilder.plan.dragLen', { name: p.name }))}" onpointerdown="sbPlanDown(event, 'edge', ${i})"></span>`;
  });
  let tracks = '';
  set.slots.forEach((s, i) => {
    const [from, to] = now.times[i], e = s.main ? scale[s.main] : null;
    if (!(to > from) || !e) return;
    const k = now.slots[i].phase, band = s.aim != null ? [s.aim, s.aim] : now.slots[i].band;
    const target = band ? { lo: band[0], hi: band[1] } : null;
    const tip = [sbTrack(s.main, scale).title, sbPlanRange(Math.round(from), Math.round(to)), t('setbuilder.track.energy', { n: e }),
      target ? t('setbuilder.plan.segTarget', { e: sbEnRange(target.lo, target.hi) }) : '', k != null ? plan.phases[k].name : ''].filter(Boolean).join(' · ');
    tracks += `<button type="button" class="sbl-pl-tr${sbAimFar(e, target) ? ' far' : ''}${SB.slot === s.id ? ' on' : ''}" style="left:${pct(from)};width:${pct(to - from)};top:${y(e)}" tabindex="-1" data-slot="${esc(s.id)}" title="${esc(tip)}" aria-label="${esc(tip)}" onclick="sbChoose(${sbArg(s.id)})"></button>`;
  });
  const step = [10, 20, 30, 60, 120].find(v => span / v <= 12) || 120;
  let axis = '';
  for (let m = 0; m <= span; m += 10) {
    const label = m % step === 0;
    axis += `<span class="sbl-pl-tick${m === 0 ? ' first' : m > span * .94 ? ' last' : ''}" style="left:${pct(m)}">${label ? `<span class="tnum">${m}</span>` : ''}</span>`;
  }
  const status = [], left = Math.round(plan.len - now.total), past = Math.round(now.over);
  if (!plan.phases.length) status.push(`<span class="sbl-pl-hint">${esc(t('setbuilder.plan.noPhases'))}</span>`);
  else if (sum !== plan.len) status.push(`<span class="${sum > plan.len ? 'sbl-pl-over' : ''}">${esc(t('setbuilder.plan.sum', { n: sum }))}</span>`);
  if (past >= 1) status.push(`<span class="sbl-pl-over sbl-pl-past-n">${esc(t('setbuilder.plan.over', { n: past }))}</span>`);
  else if (left >= 1) status.push(`<span class="sbl-pl-left">${esc(t('setbuilder.plan.left', { n: left }))}</span>`);
  return `<div class="sbl-pl-sub">${sbPlanBaseHtml(now)}${status.length ? `<div class="sbl-pl-status tnum">${status.join('<span aria-hidden="true">·</span>')}</div>` : ''}</div>
    <div class="sbl-pl-chart" id="sbl-pl-chart" role="group" aria-label="${esc(t('setbuilder.plan.chart'))}">
      ${blocks}
      ${span > plan.len ? `<span class="sbl-pl-past" style="left:${pct(plan.len)}" aria-hidden="true"></span>` : ''}
      <div class="sbl-pl-plot"><div class="sbl-pl-scale">
        ${bands}
        ${dots}
        ${tracks}
      </div></div>
      ${edges}
      <div class="sbl-pl-axis" aria-hidden="true">${axis}</div>
    </div>`;
}
/** the chart alone again (a measurement, a drag); a focused block keeps the focus */
function sbPlanChartPaint() {
  const el = document.getElementById('sbl-pl-body'), set = sbSet();
  if (!el || !set || !sbPlanOf(set)) return;
  const a = document.activeElement, key = a && el.contains(a) ? a.dataset.sbk : '';
  el.innerHTML = sbPlanChartHtml(set, sbScale(set));
  const back = key && sbByKey(key);
  if (back) back.focus({ preventScroll: true });
}
/** after a measurement: the tracks on the chart stand at their energies. A guessed base level that moved with them
 *  moves the bands too, so the set's column is drawn again (SB.planBase: the level it was drawn with) */
function sbPlanEnergyPaint() {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (plan && plan.base == null && sbPlanShown() && sbPlanGuess(set) !== SB.planBase) return sbPaint(['set']);
  sbPlanChartPaint();
}
/** the header over the first slot of a phase in the list: name, its stretch, its energy, its tracks, and the minutes
 *  they run past it */
function sbPhaseHeadHtml(now, k) {
  const p = now.plan.phases[k], at = now.phases[k], over = Math.round(at.over);
  const text = [p.name, sbPlanRange(at.start, at.end), sbEnRange(at.band[0], at.band[1]), tn('setbuilder.plan.tracks', at.n)].join(' · ');
  return `<div class="sbl-phase" data-phase="${esc(p.id)}"><span class="sbl-lab">${esc(text)}</span>${over >= 1 ? `<span class="sbl-lab sbl-pl-over tnum">${esc(t('setbuilder.plan.over', { n: over }))}</span>` : ''}</div>`;
}
function sbPlanToggle() {
  setPref('setBuilderPlan', sbPlanShown() ? 'closed' : 'open');
  sbPaint(['set']);
}

/* ---------- editing ---------- */
/** the plan written whole (null takes it away); the page shows it at once (SB.planSent) */
async function sbPlanPut(plan, setId = SB.setId) {
  const sent = { plan };
  SB.planSent.set(setId, sent);
  const r = await sbOp('plan_set', { id: setId, plan });
  if (SB.planSent.get(setId) === sent) SB.planSent.delete(setId);
  if (!r) sbPaint(['set', 'hints']);   // refused: what is stored is shown again
  return r;
}
const sbPlanUndo = onclick => ({ label: t('common.undo'), onclick });
function sbPlanNew() {
  setPref('setBuilderPlan', 'open');
  return sbPlanPut({ len: SB_PLAN.len, phases: [] });
}
async function sbPlanRemove() {
  const set = sbSet(), was = set && sbPlanOf(set), setId = set && set.id;
  if (!was) return;
  const r = await sbPlanPut(null, setId);
  if (r && !r.unchanged) toast(t('setbuilder.plan.removed'), false, 0, sbPlanUndo(() => sbPlanPut(was, setId)));
}
function sbPlanLen(el) {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!plan) return;
  const v = String(el.value).trim() === '' ? NaN : Math.round(Number(el.value));
  const len = Number.isFinite(v) ? sbClamp(v, SB_PLAN.lenMin, SB_PLAN.lenMax) : plan.len;
  el.value = String(len);
  if (len !== plan.len) return sbPlanPut({ ...plan, len });
}
/** the base level one step up or down from the one in use; it is the plan's own from then on */
function sbPlanBaseStep(dir) {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!plan) return;
  const was = sbPlanNow(set).base, base = sbClamp(was + dir, 1, 10);
  if (base !== was) return sbPlanPut({ ...plan, base });
}
/** back to the guessed base level: the plan holds none */
function sbPlanBaseGuess() {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!plan || plan.base == null) return;
  const { base: _base, ...rest } = plan;
  return sbPlanPut(rest);
}
/** a new phase at the end, as long as what the set has left (10 minutes at most), and its popover */
async function sbPlanAddPhase() {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!plan || plan.phases.length >= SB_PLAN.phases) return;
  const last = plan.phases[plan.phases.length - 1], left = plan.len - plan.phases.reduce((a, p) => a + p.min, 0);
  // the band of the phase before it, else the base level
  const phase = { id: sbPhaseId(), name: t('setbuilder.plan.phaseN', { n: plan.phases.length + 1 }), min: left > 0 ? Math.min(10, left) : 10, ...(last ? sbBandOf(last) : { rel: [0, 0] }) };
  const r = await sbPlanPut({ ...plan, phases: [...plan.phases, phase] });
  const block = r && sbByKey('plan:ph:' + phase.id);
  if (block) sbPhasePop(block, phase.id);
}
/** a phase's name, minutes, its band (against the base level or fixed; its low and high level) and Delete; each field
 *  is written as it is committed */
function sbPhasePop(anchor, id) {
  const set = sbSet(), plan = set && sbPlanOf(set), p = plan && plan.phases.find(x => x.id === id);
  if (!p || typeof showPopover !== 'function') return;
  const field = (f, label, attrs, value) => `<div class="field"><label for="sbl-ph-${f}">${esc(label)}</label><input class="input${f === 'name' ? '' : ' tnum'}" id="sbl-ph-${f}" ${attrs} value="${esc(value)}" onchange="sbPhaseEdit(${sbArg(id)}, this.closest('.sbl-phf'))"></div>`;
  const [min, max] = sbBandLimits(p), band = p.abs || p.rel;
  const energy = `type="number" min="${min}" max="${max}" step="1"`;
  const mode = (v, key, on) => `<button type="button" id="sbl-ph-${v}" class="${on ? 'on' : ''}" aria-pressed="${on}" onclick="sbPhaseMode(${sbArg(id)}, this.closest('.sbl-phf'), '${v}')">${esc(t(key))}</button>`;
  showPopover(anchor, `<div class="sbl-phf">
      ${field('name', t('setbuilder.plan.name'), `type="text" maxlength="${SB_PLAN.nameMax}" autocomplete="off"`, p.name)}
      <div class="seg" role="group" aria-label="${esc(t('setbuilder.plan.band'))}">${mode('rel', 'setbuilder.plan.bandRel', !p.abs)}${mode('abs', 'setbuilder.plan.bandAbs', !!p.abs)}</div>
      <div class="sbl-phf-row">
        ${field('min', t('setbuilder.plan.minutes'), `type="number" min="1" max="${SB_PLAN.minMax}" step="1"`, p.min)}
        ${field('lo', sbBandLabels(p)[0], energy, band[0])}
        ${field('hi', sbBandLabels(p)[1], energy, band[1])}
      </div>
      <p class="sbl-phf-en tnum" id="sbl-ph-en">${esc(sbPhaseEnText(p, sbPlanNow(set)))}</p>
      <button type="button" class="btn btn-sm btn-danger" id="sbl-ph-del" onclick="sbPhaseDelete(${sbArg(id)})">${icon('trash')}${esc(t('setbuilder.plan.delPhase'))}</button>
    </div>`, { cls: 'sbl-phpop' });
  // the last one: a popover just closed stays in the page for a moment more
  const forms = document.querySelectorAll('.sbl-phf'), form = forms[forms.length - 1];
  const name = form && form.querySelector('#sbl-ph-name');
  if (name) { name.focus({ preventScroll: true }); if (name.select) name.select(); }
}
/** what the two level fields of a phase may hold: a fixed energy, or a step from the base level */
const sbBandLimits = p => p.abs ? [1, 10] : [-SB_PLAN.rel, SB_PLAN.rel];
/** the names of the two level fields: energies for a fixed band, steps from the base level otherwise */
const sbBandLabels = p => p.abs ? [t('setbuilder.plan.from'), t('setbuilder.plan.to')] : [t('setbuilder.plan.fromRel'), t('setbuilder.plan.toRel')];
/** the line under a phase's fields: the energies its band comes to, and for a relative one how it stands on the base */
function sbPhaseEnText(p, now) {
  const [lo, hi] = sbPlanBand(now.plan, p, now.base);
  return [sbEnRange(lo, hi), p.abs ? '' : sbRelText(p.rel)].filter(Boolean).join(' · ');
}
/** the popover `form` shows the phase as it was just written */
function sbPhaseFormPaint(form, p) {
  const band = p.abs || p.rel, [min, max] = sbBandLimits(p);
  ['lo', 'hi'].forEach((f, i) => {
    const el = form.querySelector('#sbl-ph-' + f);
    if (!el) return;
    el.min = String(min); el.max = String(max); el.value = String(band[i]);
    const label = form.querySelector(`label[for="sbl-ph-${f}"]`);
    if (label) label.textContent = sbBandLabels(p)[i];
  });
  for (const [v, on] of [['rel', !p.abs], ['abs', !!p.abs]]) {
    const b = form.querySelector('#sbl-ph-' + v);
    if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  }
  const line = form.querySelector('#sbl-ph-en');
  if (line) line.textContent = sbPhaseEnText(p, sbPlanNow(sbSet()));
}
/** a phase's band against the base level or fixed: it keeps the energies it comes to now */
function sbPhaseMode(id, form, mode) {
  const set = sbSet(), plan = set && sbPlanOf(set), p = plan && plan.phases.find(x => x.id === id);
  if (!p || !form || (mode === 'abs') === !!p.abs) return;
  const base = sbPlanNow(set).base, band = sbPlanBand(plan, p, base);
  const next = { id, name: p.name, min: p.min, ...(mode === 'abs' ? { abs: band } : { rel: [band[0] - base, band[1] - base] }) };
  const sent = sbPlanPut({ ...plan, phases: plan.phases.map(x => x.id === id ? next : x) });
  sbPhaseFormPaint(form, next);
  return sent;
}
/** the fields of the popover `form` written into the phase; a field that holds no usable value takes the phase's back,
 *  and a level moved past the other one takes it along */
function sbPhaseEdit(id, form) {
  const set = sbSet(), plan = set && sbPlanOf(set), p = plan && plan.phases.find(x => x.id === id);
  if (!p || !form) return;
  const num = (f, lo, hi, was) => {
    const el = form.querySelector('#sbl-ph-' + f), raw = el ? String(el.value).trim() : '';
    const v = raw === '' ? NaN : Math.round(Number(raw)), out = Number.isFinite(v) ? sbClamp(v, lo, hi) : was;
    if (el) el.value = String(out);
    return out;
  };
  const el = form.querySelector('#sbl-ph-name');
  const name = (el ? String(el.value).trim().slice(0, SB_PLAN.nameMax).trim() : '') || p.name;
  if (el) el.value = name;
  const key = p.abs ? 'abs' : 'rel', [min, max] = sbBandLimits(p), was = p[key];
  let lo = num('lo', min, max, was[0]), hi = num('hi', min, max, was[1]);
  if (lo > hi) { if (lo !== was[0]) hi = lo; else lo = hi; }
  const next = { id, name, min: num('min', 1, SB_PLAN.minMax, p.min), [key]: [lo, hi] };
  const sent = sbPlanPut({ ...plan, phases: plan.phases.map(x => x.id === id ? next : x) });
  sbPhaseFormPaint(form, next);
  return sent;
}
async function sbPhaseDelete(id) {
  const set = sbSet(), plan = set && sbPlanOf(set), at = plan ? plan.phases.findIndex(x => x.id === id) : -1;
  if (at < 0) return;
  const gone = plan.phases[at], setId = set.id;
  closeMenu(true);
  const r = await sbPlanPut({ ...plan, phases: plan.phases.filter(x => x.id !== id) }, setId);
  if (r && !r.unchanged) toast(t('setbuilder.plan.phaseDeleted', { name: gone.name }), false, 0, sbPlanUndo(() => sbPhaseBack(setId, gone, at)));
}
/** Undo of Delete phase: it goes back at its place, what was changed since stays */
function sbPhaseBack(setId, phase, at) {
  const set = SB.sets.find(s => s.id === setId), plan = set && sbPlanOf(set);
  if (!plan || plan.phases.length >= SB_PLAN.phases || plan.phases.some(p => p.id === phase.id)) return;
  const phases = plan.phases.slice();
  phases.splice(Math.min(at, phases.length), 0, phase);
  return sbPlanPut({ ...plan, phases }, setId);
}

/* ---------- the drags ---------- */
/** a press on a block's right edge ('edge': its minutes) or on an edge of its band ('hi' the top, 'lo' the bottom).
 *  The time axis stays as it is while the drag runs; the release writes the plan once. The popover has all of these */
function sbPlanDown(e, kind, i) {
  if (e.button || SB.planDrag) return;
  const set = sbSet(), plan = set && sbPlanOf(set), chart = document.getElementById('sbl-pl-chart'), box = chart && chart.querySelector('.sbl-pl-scale');
  if (!plan || !plan.phases[i] || !box) return;
  e.preventDefault();
  const c = chart.getBoundingClientRect(), r = box.getBoundingClientRect();
  const span = Math.max(plan.len, sbPlanNow(set).total, plan.phases.reduce((a, p) => a + p.min, 0));
  SB.planDrag = { set: set.id, kind, i, was: plan, plan: { ...plan, phases: plan.phases.map(p => ({ ...p })) }, base: sbPlanNow(set).base,
    x: e.clientX, span, width: c.width || 1, top: r.top, height: r.height || 1 };
  window.addEventListener('pointermove', sbPlanMove);
  window.addEventListener('pointerup', sbPlanUp);
  window.addEventListener('pointercancel', sbPlanCancel);
  document.addEventListener('keydown', sbPlanKey, true);
}
/** minutes and energy in whole steps. An edge of the band moved past the other one takes it along; a relative band
 *  stays relative */
function sbPlanMove(e) {
  const d = SB.planDrag;
  if (!d) return;
  const p = d.plan.phases[d.i], was = d.was.phases[d.i];
  if (d.kind === 'edge') {
    const min = sbClamp(was.min + Math.round((e.clientX - d.x) / d.width * d.span), 1, SB_PLAN.minMax);
    if (p.min === min) return;
    p.min = min;
  } else {
    // the top edge of level n is (10 - n) tenths down, its bottom edge one tenth further
    const top = d.kind === 'hi', at = (e.clientY - d.top) / d.height * 10;
    const level = sbClamp(Math.round((top ? 10 : 11) - at), 1, 10);
    const key = was.abs ? 'abs' : 'rel', v = was.abs ? level : level - d.base, [lo, hi] = was[key];
    // back on the level it came from, the band is the one it was (a relative one may reach past 1 or 10)
    const back = level === sbPlanBand(d.was, was, d.base)[top ? 1 : 0];
    const band = back ? [lo, hi] : top ? [Math.min(lo, v), v] : [v, Math.max(hi, v)];
    if (p[key][0] === band[0] && p[key][1] === band[1]) return;
    p[key] = band;
  }
  sbPlanChartPaint();
}
/** the drag's listeners go; answers the drag there was */
function sbPlanDragEnd() {
  const d = SB.planDrag;
  SB.planDrag = null;
  window.removeEventListener('pointermove', sbPlanMove);
  window.removeEventListener('pointerup', sbPlanUp);
  window.removeEventListener('pointercancel', sbPlanCancel);
  document.removeEventListener('keydown', sbPlanKey, true);
  return d;
}
function sbPlanUp() {
  const d = sbPlanDragEnd();
  if (!d) return;
  if (JSON.stringify(d.plan) !== JSON.stringify(d.was)) return sbPlanPut(d.plan, d.set);
  sbPlanChartPaint();
}
function sbPlanCancel() {
  if (sbPlanDragEnd()) sbPlanChartPaint();
}
function sbPlanKey(e) {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  e.stopPropagation();
  sbPlanCancel();
}

/* ---------- the templates ---------- */
/** apply a built-in or a saved plan, save this one, delete a saved one */
function sbPlanTplMenu(anchor) {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!set) return;
  showMenu(anchor, [
    { header: true, label: t('setbuilder.plan.builtIn') },
    ...Object.keys(SB_PLAN_TPL).map(k => ({ label: sbTplName(k), onclick: () => sbPlanApply(sbTplName(k), sbTplOf(k)) })),
    ...(SB.templates.length ? [{ header: true, label: t('setbuilder.plan.saved') },
      ...SB.templates.map(x => ({ label: x.name, onclick: () => sbPlanApply(x.name, x.plan) }))] : []),
    '-',
    { label: t('setbuilder.plan.saveTpl'), icon: 'plus', disabled: !plan || !plan.phases.length, onclick: sbPlanSaveTpl },
    { label: t('setbuilder.plan.delTpl'), icon: 'trash', disabled: !SB.templates.length, onclick: () => sbPlanTplDelMenu(anchor) },
  ]);
}
/** a template on the chosen set: its phases scaled to the set's length (without a plan: the template's own) */
async function sbPlanApply(name, tpl) {
  const set = sbSet();
  if (!set) return;
  const was = sbPlanOf(set), len = was ? was.len : tpl.len, setId = set.id;
  const phases = sbPlanFit(tpl.phases, len).map(p => ({ id: sbPhaseId(), name: p.name, min: p.min, ...sbBandOf(p) }));
  setPref('setBuilderPlan', 'open');
  // the set keeps its base level
  const r = await sbPlanPut({ len, ...(was && was.base != null ? { base: was.base } : {}), phases }, setId);
  if (r && !r.unchanged) toast(t('setbuilder.plan.applied', { name }), false, 0, sbPlanUndo(() => sbPlanPut(was, setId)));
}
async function sbPlanSaveTpl() {
  const set = sbSet(), plan = set && sbPlanOf(set);
  if (!plan) return;
  const name = await sbAskName(t('setbuilder.plan.saveTitle'), t('setbuilder.plan.saveOk'), set.name);
  if (!name) return;
  const r = await sbOp('tpl_save', { name, plan: { len: plan.len, phases: plan.phases } });
  if (r) toast(t('setbuilder.plan.savedTpl', { name }));
}
function sbPlanTplDelMenu(anchor) {
  showMenu(anchor, [
    { header: true, label: t('setbuilder.plan.delTitle') },
    ...SB.templates.map(x => ({ label: x.name, icon: 'trash', danger: true, onclick: () => sbPlanTplDelete(x.name) })),
  ]);
}
async function sbPlanTplDelete(name) {
  const was = SB.templates.find(x => x.name === name);
  if (!was) return;
  const r = await sbOp('tpl_delete', { name });
  if (r && !r.unchanged) toast(t('setbuilder.plan.deletedTpl', { name }), false, 0, sbPlanUndo(() => sbOp('tpl_save', { name, plan: was.plan })));
}
