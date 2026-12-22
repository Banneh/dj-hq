/* DJ HQ — Notifications: the bell next to Tasks and its panel. src/notices.ts keeps the list (GET / POST
   /api/notices); the view only carries {rev, unread} for the badge.

   Adding a source takes four lines:
     1. server: notices.add({ kind: 'my_kind', tone: 'ok', vars: { n }, items }) where it happens (src/notices.ts)
     2. web/lang/en/notices.js: kind.my_kind: { title, text }   (plural leaves when vars has n)
     3. web/lang/pl/notices.js: the same keys
     4. optionally noticeAct('my_kind', { label: 'notices.show', run: notice => go('have') }) for a button on its rows */
'use strict';

let NT = { rev: -1, unread: 0 };   // what the badge says
let NT_LIST = null;                // the panel's entries; null until a read worked
let NT_FAILED = false;             // the panel's first read failed
let NT_NEW = new Set();            // ids that were unread when the panel opened
const NT_OPEN = new Set();         // ids of the rows whose items are shown
const NT_ACTS = {};                // kind -> the button its rows carry
/** `label`: a string key; `run(notice)` */
function noticeAct(kind, act) { NT_ACTS[kind] = act; }
noticeAct('moved_in', { label: 'notices.show', run: () => go('have') });

const NT_TONE = { ok: 'checkCircle', warn: 'alert', fail: 'xCircle', info: 'info' };
const NT_MARK = { ok: 'check', fail: 'xCircle', miss: 'minusCircle', add: 'plus', remove: 'minusCircle' };
const ntPanel = () => (MENU && MENU.classList.contains('ntpanel')) ? MENU : null;

/* ---------- the server (plain fetch, never api(): a look at the list is no busy request) ---------- */
async function ntFetch(body) {
  const r = await fetch('/api/notices', body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok || !Array.isArray(j.items)) throw new Error(j.error || 'no list');
  return j;
}
/** a change: the answer is the list again. A failure leaves things as they are. */
async function ntSend(body) {
  try {
    const j = await ntFetch(body);
    ntKnow(j);
    const m = ntPanel();
    if (m && (NT_LIST || NT_FAILED)) { NT_LIST = j.items; NT_FAILED = false; ntPaint(m); }
  } catch { /* a notification never breaks the action it belongs to */ }
}

/* ---------- the badge ---------- */
function ntKnow(s) {
  if (s && s.rev >= NT.rev) NT = { rev: s.rev, unread: s.unread };
  ntBadge();
}
/** every render() that shows the header: the view's count when it is newer than the one known */
function ntSync() {
  const s = DATA && DATA.notices;
  if (s && s.rev > NT.rev) NT = { rev: s.rev, unread: s.unread };
  ntBadge();
}
function ntBadge() {
  const b = $('#btn-notices'); if (!b) return;
  const n = NT.unread, badge = b.querySelector('.q-badge');
  badge.textContent = n > 99 ? '99+' : n || '';
  badge.className = 'q-badge' + (n ? ' on' : '');
  const label = n ? tn('notices.btnNew', n) : t('notices.title');
  b.title = label;
  b.setAttribute('aria-label', label);
}

/* ---------- the panel ---------- */
/** a row's title and second line: the kind's strings, else what the entry itself says (a finished task) */
function ntWords(n) {
  const vars = n.vars || {};
  const say = part => {
    const key = 'notices.kind.' + n.kind + '.' + part;
    if (!I18N.has(key)) return null;
    return typeof vars.n === 'number' ? tn(key, vars.n, Object.assign({}, vars, { n: undefined })) : t(key, vars);
  };
  const title = say('title');
  return title === null ? { title: String(vars.label || ''), text: String(vars.result || '') } : { title, text: say('text') || '' };
}
const ntWhen = at => new Date(at).toDateString() === new Date().toDateString() ? fmtTime(at) : fmtDate(at);
function ntItemHtml(n, item, k, marks) {
  const mark = NT_MARK[item.mark] ? item.mark : '';
  const inner = `${marks ? `<span class="q-ic">${mark ? icon(NT_MARK[mark]) : ''}</span>` : ''}<span class="q-iname" title="${esc(item.text)}">${esc(item.text)}</span>${
    item.note ? `<span class="q-imsg" title="${esc(item.note)}">${esc(item.note)}</span>` : ''}`;
  const line = item.lib && item.find
    ? `<button type="button" class="q-iline" data-f="item-${n.id}-${k}" onclick="ntGo(${Number(n.id)}, ${k})" aria-label="${esc(t('notices.openItem') + ': ' + item.text)}">${inner}</button>`
    : `<div class="q-iline">${inner}</div>`;
  return `<div class="q-item${mark ? ' nt-' + mark : ''}">${line}</div>`;
}
function ntRowHtml(n) {
  const tone = NT_TONE[n.tone] ? n.tone : 'info';
  const { title, text } = ntWords(n);
  const items = n.items || [], open = items.length > 0 && NT_OPEN.has(n.id), marks = items.some(i => i.mark);
  const act = Object.prototype.hasOwnProperty.call(NT_ACTS, n.kind) ? NT_ACTS[n.kind] : null;
  const remove = t('notices.drop');
  return `<div class="q-row nt-${tone}" data-nt="${n.id}">
    <span class="q-ic">${icon(NT_TONE[tone])}</span>
    <div class="q-main">
      <div class="q-label">${esc(title)}${NT_NEW.has(n.id) ? ` <span class="tag tag-accent nt-new">${esc(t('notices.isNew'))}</span>` : ''}</div>
      <div class="q-st"><span>${esc(text)}</span><span class="q-when">${esc(ntWhen(n.at))}</span></div>
      ${act ? `<div class="q-acts"><button type="button" class="btn btn-ghost btn-sm" data-f="act-${n.id}" onclick="ntAct(${Number(n.id)})">${esc(t(act.label))}</button></div>` : ''}
      ${items.length ? `<button type="button" class="q-more" data-f="open-${n.id}" onclick="ntOpen(${Number(n.id)})" aria-expanded="${open}" title="${esc(t(open ? 'notices.hideItems' : 'notices.showItems'))}">${
        icon(open ? 'chevronDown' : 'chevronRight')}<span>${esc(tn('notices.nItems', items.length + (n.more || 0)))}</span></button>` : ''}
      ${open ? `<div class="q-items" data-nt="${n.id}">${items.map((item, k) => ntItemHtml(n, item, k, marks)).join('')}${
        n.more ? `<div class="q-item nt-rest">${esc(t('notices.more', { n: I18N.num(n.more) }))}</div>` : ''}</div>` : ''}
    </div>
    <button type="button" class="q-drop" data-f="drop-${n.id}" onclick="ntDrop(${Number(n.id)})" title="${esc(remove)}" aria-label="${esc(remove + ': ' + title)}">${icon('x')}</button>
  </div>`;
}
/** the list, or what stands in its place: nothing here yet (only after a read that worked), a failed
 *  read with Try again, or the first read still running */
function ntListHtml() {
  if (NT_LIST) return NT_LIST.length ? NT_LIST.map(ntRowHtml).join('') : `<div class="q-empty">${esc(t('notices.empty'))}</div>`;
  return NT_FAILED
    ? `<div class="q-empty">${esc(t('notices.failed'))}<button type="button" class="btn btn-sm" data-f="retry" onclick="ntRetry()">${esc(t('common.tryAgain'))}</button></div>`
    : `<div class="q-empty" role="status">${spin(t('notices.loading'))}</div>`;
}
function ntPanelHtml() {
  return `<div class="q-head"><b>${esc(t('notices.title'))}</b><span class="spacer"></span>${
    NT_LIST && NT_LIST.length ? `<button type="button" class="btn btn-ghost btn-sm" data-f="clear" onclick="ntClear()">${esc(t('notices.clear'))}</button>` : ''}</div>
    <div class="q-list">${ntListHtml()}</div>`;
}
/** draw the panel again where it is: the lists' scroll and the keyboard's place stay */
function ntPaint(m) {
  const html = ntPanelHtml();
  if (m._html === html) return;
  m._html = html;
  const was = m.querySelector('.q-list'), top = was ? was.scrollTop : 0;
  const inner = new Map([...m.querySelectorAll('.q-items[data-nt]')].map(e => [e.dataset.nt, e.scrollTop]));
  const had = m.contains(document.activeElement), at = had ? document.activeElement.getAttribute('data-f') : null;
  m.innerHTML = html;
  placeLayer(m, m._anchor, { align: 'right' });   // its height changed
  const list = m.querySelector('.q-list');
  if (list) list.scrollTop = top;
  m.querySelectorAll('.q-items[data-nt]').forEach(e => { if (inner.has(e.dataset.nt)) e.scrollTop = inner.get(e.dataset.nt); });
  if (had) ((at && m.querySelector(`[data-f="${at}"]`)) || m).focus({ preventScroll: true });
}
async function ntLoad(m) {
  NT_FAILED = false;
  ntPaint(m);
  let j = null;
  try { j = await ntFetch(); } catch { /* the panel says it */ }
  if (ntPanel() !== m) return;   // closed meanwhile: nothing was seen
  if (!j) {   // rows already shown stay
    NT_FAILED = !NT_LIST;
    ntPaint(m);
    return;
  }
  NT_LIST = j.items;
  NT_NEW = new Set(NT_LIST.filter(n => !n.read).map(n => n.id));
  ntPaint(m);
  ntKnow(j);
  if (NT_NEW.size) await ntSend({ op: 'read' });
}
function ntToggle(anchor) {
  if (ntPanel()) return closeMenu();
  closeMenu();
  const m = document.createElement('div'); m.className = 'menu ntpanel'; m._anchor = anchor; m._loc = layerLoc(anchor);
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', t('notices.title')); m.tabIndex = -1;
  NT_LIST = null; NT_FAILED = false; NT_NEW = new Set();
  m.innerHTML = m._html = ntPanelHtml();
  document.body.appendChild(m);
  placeLayer(m, anchor, { align: 'right' });
  anchor.setAttribute('aria-expanded', 'true');
  MENU = m;
  coverNative(true);
  m.focus({ preventScroll: true });
  requestAnimationFrame(() => m.classList.add('show'));
  // a click outside closes it (app.js); where that click takes no focus of its own, the bell gets it back
  const outside = e => {
    if (MENU === m && (m.contains(e.target) || anchor.contains(e.target))) return;
    document.removeEventListener('mousedown', outside, true);
    if (MENU === m) setTimeout(() => { if (!MENU && (!document.activeElement || document.activeElement === document.body)) anchor.focus({ preventScroll: true }); }, 0);
  };
  document.addEventListener('mousedown', outside, true);
  ntLoad(m);
}
/** open it (a toast's Show) */
function ntShow() {
  const b = $('#btn-notices');
  if (b && !ntPanel()) ntToggle(b);
}

/* ---------- what a row does ---------- */
function ntOpen(id) {
  if (NT_OPEN.has(id)) NT_OPEN.delete(id); else NT_OPEN.add(id);
  const m = ntPanel(); if (m) ntPaint(m);
}
/** removed with the keyboard on its X: the focus goes to the X of the row that takes its place (ntPaint puts
 *  it on the panel, where it stays when the list is empty) */
async function ntDrop(id) {
  const m = ntPanel(), list = NT_LIST || [], i = list.findIndex(n => n.id === id);
  const next = list[i + 1] || list[i - 1];
  const keyed = m && document.activeElement && document.activeElement.getAttribute('data-f') === 'drop-' + id;
  NT_OPEN.delete(id);
  await ntSend({ op: 'drop', id });
  if (!keyed || !next || ntPanel() !== m || document.activeElement !== m) return;
  const b = m.querySelector(`[data-f="drop-${next.id}"]`);
  if (b) b.focus();
}
function ntRetry() { const m = ntPanel(); if (m) ntLoad(m); }
function ntClear() { NT_OPEN.clear(); ntSend({ op: 'clear' }); }
function ntAct(id) {
  const n = (NT_LIST || []).find(x => x.id === id), act = n && NT_ACTS[n.kind];
  if (!act) return;
  closeMenu();
  act.run(n);
}
/** an item that names a track: its playlist, then All tracks searched for it */
async function ntGo(id, k) {
  const n = (NT_LIST || []).find(x => x.id === id), item = n && n.items && n.items[k];
  if (!item || !item.lib || !item.find) return;
  closeMenu();
  const gone = () => toast(t('notices.plGone'), false, 0, null, 'info');
  // by its uid: the id of a removed playlist may be another one's by now
  const lib = (DATA.libraries || []).find(l => l.uid === item.lib);
  if (!lib) return gone();
  if (DATA.active !== lib.id) {
    try { DATA = await api('/api/library', { op: 'select', id: lib.id }); }
    catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
    EDIT_ID = null; render(); bandcampRun();
    if (typeof loadInbox === 'function') loadInbox();
    if (DATA.active !== lib.id) return gone();
  }
  // the row's title as it is now (Check names may have changed it); what was stored when the row is not there
  const row = item.track && (DATA.tracks || []).find(r => String(r.id) === item.track);
  Q = (row && row.title) || item.find;
  $('#q').value = Q;
  go('all');
}

/* ---------- finished tasks (qTask in app.js): listed as read, they never raise the badge ---------- */
function ntTask(task) {
  if (typeof TOUR !== 'undefined' && TOUR) return;
  const failed = task.status === 'failed', marks = { done: 'ok', failed: 'fail', miss: 'miss' };
  ntSend({ op: 'add', kind: 'task', tone: failed ? 'fail' : 'ok',
    vars: { label: String(task.label || ''), result: failed ? t('app.queue.failed', { msg: task.msg }) : String(task.msg || '') },
    items: (task.items || []).map(i => Object.assign({ text: String(i.label || '') },
      i.msg ? { note: String(i.msg) } : {}, marks[i.status] ? { mark: marks[i.status] } : {})) });
}
