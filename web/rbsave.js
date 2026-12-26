/* Changes that wait to be written into rekordbox (view.rb, POST /api/rekordbox): the note on top of
   every page while the user has something to decide (app.js safetyNotesHtml → rbNoteHtml), and the
   dialog that saves or drops them (openRbSave). */

/** running: what the last status said (undefined: not asked yet; true, false, null: couldn't tell);
 *  later: the count "Later" was pressed at (0: not pressed); timer: the next status look;
 *  said: what the last djhq:notice carried */
const RBN = { running: undefined, later: 0, timer: 0, said: '' };

/** the note to show, or null: { id, n, tone, html, actions: [{ label, run }] }. Also announced to
 *  whoever listens for "djhq:notice" on the document, each time it changes */
function rbNotice() {
  const r = DATA && DATA.rb;
  // "Later" holds only while the count stays what it was, also when nothing waited in between
  if (r && RBN.later && RBN.later !== r.waiting) RBN.later = 0;
  if (!r || !r.on || !r.waiting || !(r.held || r.ask || r.error)) return null;
  if (RBN.later) return null;
  const why = r.error ? 'failed'
    : RBN.running === undefined ? ''
    : RBN.running === true ? 'open'
    : RBN.running === null ? 'unknown'
    : r.ask ? 'ask' : 'closed';
  return {
    id: 'rekordbox', n: r.waiting, tone: 'amber',
    html: th('rb.note.head', { n: I18N.num(r.waiting) }) + (why ? ' ' + esc(t('rb.note.' + why)) : ''),
    actions: [{ label: t('rb.note.review'), run: openRbSave }, { label: t('rb.note.later'), run: rbLater }],
  };
}
function rbAnnounce() {
  const n = rbNotice(), key = n ? n.html : '';
  if (key === RBN.said) return;
  RBN.said = key;
  document.dispatchEvent(new CustomEvent('djhq:notice', { detail: n }));
}

function rbNoteInner() {
  const n = rbNotice();
  if (!n) return '';
  return noteHtml(n.html,
    `<button class="btn btn-sm" onclick="openRbSave()">${esc(t('rb.note.review'))}</button>`
    + `<button class="btn btn-sm btn-ghost" onclick="rbLater()">${esc(t('rb.note.later'))}</button>`, 'amber', 'disc');
}
/** the note's own box (only while the rekordbox link is on), repainted in place by the status looks */
function rbNoteHtml() {
  rbWatch();
  rbAnnounce();
  return DATA && DATA.rb && DATA.rb.on ? `<div class="rb-notes" data-rb-notes>${rbNoteInner()}</div>` : '';
}
function rbPaint() {
  const html = rbNoteInner();
  document.querySelectorAll('[data-rb-notes]').forEach(el => {
    const a = document.activeElement, was = a && el.contains(a) ? a.getAttribute('onclick') : '';
    el.innerHTML = html;
    if (was) { const b = [...el.querySelectorAll('[onclick]')].find(x => x.getAttribute('onclick') === was); if (b) b.focus(); }
  });
}
function rbLater() {
  RBN.later = (DATA && DATA.rb && DATA.rb.waiting) || 0;
  rbPaint();
  rbAnnounce();
}

/** while something waits: look at rekordbox after 3 s and then every 15 s; no timer otherwise */
function rbWatch() {
  const r = DATA && DATA.rb;
  if (!r || !r.on || !r.waiting) { clearTimeout(RBN.timer); RBN.timer = 0; return; }
  if (!RBN.timer) RBN.timer = setTimeout(rbPoll, 3000);
}
async function rbPoll() {
  let s = null;
  try {   // plain fetch: a look in the background is no request the page waits for
    s = await (await fetch('/api/rekordbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"op":"status"}' })).json();
  } catch { /* the next look */ }
  RBN.timer = 0;
  if (s && !s.error) rbStatus(s);
  const r = DATA && DATA.rb;
  if (r && r.on && r.waiting && !RBN.timer) RBN.timer = setTimeout(rbPoll, 15000);
}
/** take over what a status answer says */
function rbStatus(s) {
  if (!DATA || !s) return;
  const was = RBN.running;
  RBN.running = s.running;
  DATA.rb = { on: !!s.on, waiting: s.waiting || 0, held: !!s.held, ask: !!s.adds && s.analysis === 'ask',
    error: (s.waiting && s.last && s.last.error) || null };
  const closedNow = was === true && s.running === false;
  if (closedNow) RBN.later = 0;
  // the box comes with the next render when the link has just been switched on
  rbPaint();
  rbAnnounce();
  if (closedNow && !document.hasFocus() && rbNotice()) rbDesktop(DATA.rb.waiting);
}
/* ---------- the connection switched off ---------- */
/** ask, then switch the rekordbox connection on: for every place where something is off or was refused because of it.
 *  `then` runs once it is on. Resolves true when it is on now, false after Cancel or a failure (which a toast says) */
async function rbTurnOn(then) {
  const ok = await uiConfirm({ title: t('rekordbox.off.title'), body: `<p>${esc(t('rekordbox.off.body'))}</p>`, ok: t('rekordbox.off.turnOn'), icon: 'disc' });
  if (!ok) return false;
  let s;
  try { s = await api('/api/rekordbox', { op: 'set', on: true }); }
  catch (e) { toast(t('common.error', { msg: errText(e, 'rb') }), true); return false; }
  if (typeof ST_RBX !== 'undefined') ST_RBX = s;   // the card in Settings shows what is true now
  rbStatus(s);
  render();
  if (typeof rblPaged === 'function' && rblPaged()) { rblReadAfresh(); rblStatus(); }   // that page reads the switch with its tree
  if (then) await then();
  return true;
}
/** the action of a toast that says something was refused because the connection is off */
function rbOffAct(then) {
  return { label: t('rekordbox.off.turnOn'), icon: 'disc', onclick: () => rbTurnOn(then) };
}

function rbDesktop(n) {
  if (typeof Notification === 'undefined') return;
  try { new Notification(t('rb.note.desk'), { body: t('rb.note.deskBody', { n: I18N.num(n) }), silent: false }); }
  catch { /* no notifications here */ }
}

/* ---------- Save changes in rekordbox ---------- */
function openRbSave() {
  if (document.querySelector('.dialog.rb-save')) return;
  const box = { dlg: null, done: null, view: null, error: null, busy: false, said: '', adds: true, remember: false };
  dialog({
    wide: true,
    title: esc(t('rb.dlg.title')),
    body: '<div id="rb-body"></div>',
    foot: `<button class="btn btn-danger" data-a="drop">${esc(t('rb.dlg.drop'))}</button><span class="spacer"></span>
      <button class="btn" data-close>${esc(t('rb.note.later'))}</button>
      <button class="btn btn-primary" data-a="ok">${icon('check')}${esc(t('rb.dlg.ok'))}</button>`,
    open(dlg, done) {
      box.dlg = dlg; box.done = done;
      dlg.classList.add('rb-save');
      dlg.querySelector('[data-a=ok]').onclick = () => rbSave(box);
      dlg.querySelector('[data-a=drop]').onclick = () => rbDrop(box);
      rbLoad(box);
    },
  });
}
async function rbLoad(box) {
  box.view = null; box.error = null;
  rbBody(box);
  try { box.view = await api('/api/rekordbox', { op: 'plan' }); rbStatus(box.view); }
  catch (e) { box.error = e; }
  rbBody(box);
}
/** new tracks that would go in (or can't be told), also past the end of the shown list: the choice
 *  about rekordbox's auto analysis comes with them */
const rbAsksAbout = view => !!view.plan.new_tracks;

function rbButtons(box) {
  const v = box.view, ready = !!v && !box.busy && v.plan.items.length > 0;
  box.dlg.querySelector('[data-a=ok]').disabled = !ready || v.running === true;
  box.dlg.querySelector('[data-a=drop]').disabled = !ready;
}
function rbListHtml(items, kind) {
  const list = items.filter(i => i.kind === kind);
  if (!list.length) return '';
  return `<section class="rb-list"><h4>${esc(t('rb.dlg.' + kind))}</h4><ul>${list.map(i =>
    `<li><bdi>${esc(i.name)}</bdi>${i.what && i.what !== 'write' ? `<span class="rb-why">${esc(t('rb.dlg.' + i.what))}</span>` : ''}</li>`).join('')}</ul></section>`;
}
function rbAutoHtml(box) {
  const radio = (v, label) => `<label><input type="radio" name="rb-auto" value="${v}" ${(v === 'add') === box.adds ? 'checked' : ''}> <span>${esc(label)}</span></label>`;
  return `<fieldset class="rb-auto"><legend>${esc(t('rb.auto.title'))}</legend>
    <p>${esc(t('rb.auto.text'))}</p><p>${esc(t('rb.auto.how'))}</p>
    ${radio('add', t('rb.auto.add'))}${radio('skip', t('rb.auto.skip'))}
    <label class="rb-remember"><input type="checkbox" id="rb-remember" ${box.remember ? 'checked' : ''}> <span>${esc(t('rb.auto.remember'))}</span></label></fieldset>`;
}
function rbBody(box) {
  if (!box.dlg || !box.dlg.isConnected) return;
  const body = box.dlg.querySelector('#rb-body'), v = box.view;
  rbButtons(box);
  const again = `<button class="btn btn-sm" data-a="again">${icon('refresh')}${esc(t('rb.dlg.again'))}</button>`;
  if (box.error) {
    body.innerHTML = noteHtml(esc(t('common.error', { msg: errText(box.error, 'rb') })), again, 'red', 'alert');
  } else if (!v) {
    body.innerHTML = `<p role="status">${spin(t('rb.dlg.loading'))}</p>`;
  } else {
    const p = v.plan, said = box.said;
    body.innerHTML = [
      said ? `<div role="alert">${noteHtml(esc(said.charAt(0).toUpperCase() + said.slice(1)), '', 'amber')}</div>` : '',
      v.running === true ? noteHtml(esc(t('rb.dlg.open')), again, 'amber') : '',
      v.running === null ? noteHtml(esc(t('rb.note.unknown')), again, 'amber') : '',
      p.error ? noteHtml(esc(t('rb.dlg.unread')), '', 'amber') : '',
      p.items.length ? `<p>${esc(t('rb.dlg.lead'))}</p>` : `<p>${esc(t('rb.dlg.none'))}</p>`,
      rbListHtml(p.items, 'add'), rbListHtml(p.items, 'path'), rbListHtml(p.items, 'file'),
      p.more ? `<p>${esc(t('rb.dlg.more', { n: I18N.num(p.more) }))}</p>` : '',
      rbAsksAbout(v) ? rbAutoHtml(box) : '',
    ].join('');
    body.querySelectorAll('[name=rb-auto]').forEach(r => { r.onchange = () => { box.adds = r.value === 'add'; }; });
    const keep = body.querySelector('#rb-remember');
    if (keep) keep.onchange = () => { box.remember = keep.checked; };
  }
  const check = body.querySelector('[data-a=again]');
  if (check) check.onclick = () => { box.said = ''; rbLoad(box); };
}
/** a refused save or drop: the list is read again, and the dialog says why */
async function rbRefused(box, e) {
  box.busy = false;
  if (e.code === 'rb_plan_changed' || e.code === 'rb_running' || e.code === 'rb_check_failed') {
    box.said = e.code === 'rb_plan_changed' ? errText(e, 'rb') : '';
    await rbLoad(box);
    if (e.code !== 'rb_plan_changed') toast(t('common.error', { msg: errText(e, 'rb') }), true);
    return;
  }
  toast(t('common.error', { msg: errText(e, 'rb') }), true);
  rbButtons(box);
}
/** the dialog goes, the page shows what rekordbox waits for now */
function rbDone(box, s) {
  box.done(null);
  if (typeof ST_RBX !== 'undefined') ST_RBX = s;
  rbStatus(s);
  render();
}
async function rbSave(box) {
  if (box.busy || !box.view) return;
  box.busy = true; box.said = '';
  rbButtons(box);
  try {
    const s = await api('/api/rekordbox', { op: 'flush', stamp: box.view.plan.stamp,
      ...(rbAsksAbout(box.view) ? { adds: box.adds, remember: box.remember } : {}) });
    const r = s.result || {};
    rbDone(box, s);
    toast(t('rb.dlg.done', { n: I18N.num(r.saved || 0) }) + (r.failed ? ' ' + t('rb.dlg.errors', { n: I18N.num(r.failed) }) : ''), !!r.failed);
  } catch (e) { await rbRefused(box, e); }
}
async function rbDrop(box) {
  if (box.busy || !box.view) return;
  const stamp = box.view.plan.stamp;
  const ok = await uiConfirm({ title: t('rb.dlg.dropTitle'), body: `<p>${th('rb.dlg.dropText')}</p>`, ok: t('rb.dlg.dropOk'), danger: true, safe: true });
  if (!ok) return;
  box.busy = true; box.said = '';
  rbButtons(box);
  try {
    const s = await api('/api/rekordbox', { op: 'discard', stamp });
    rbDone(box, s);
    toast(t('rb.dlg.dropped'));
  } catch (e) { await rbRefused(box, e); }
}
