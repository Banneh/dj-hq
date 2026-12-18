/* Sync between computers: DJ HQ's settings, playlists and file records kept the same on every
   computer through a folder of a cloud drive ("DJ HQ Sync" inside the folder the user picks).
   The engine is the server's (HTTP contract: docs/arch/sync/api.md); this file is everything the
   page shows of it (docs/arch/sync/ui.md is the map, with what it assumes of the server):

   - the status, polled (GET /api/sync/status): every 5 s while sync is on, 2 s while it syncs, once
     a minute while it is off or the window is in the background; any sync action's answer too;
   - the notes on top of every page (app.js safetyNotesHtml → syncNotesHtml): "Is this another
     computer?", differences to review, the private-links question, another computer working on a
     music folder, sync paused or stopped;
   - Settings › Application › Sync between computers (syncSettingsCard): state, folder, last sync,
     the other computers, Sync now, What is synced, private links, Stop syncing…;
   - the Collection card's parts (syncRootTags, syncCollHtml) and, on the Collection page, notes with
     the others (syncCollPageInner): synced folders not on this computer ("Not on this computer:
     choose folder"), files only in the cloud (with "keep it on this computer" help per cloud drive),
     another computer at work in a folder, conflict copies of music files, and (sync off) music
     folders in a cloud drive (availability's unsynced_cloud);
   - files only in the cloud elsewhere (the music side's fields): their label on rows
     (pages/playlist.js fileIssues, extras.js, keys.js), the Prepare note, what previews and run
     reports left out or why a run stopped (fileReportMore), Undo of a file changed since (app.js);
   - the set-up dialog (syncSetup) and the join dialog (syncJoin, also on the welcome screen): the
     cloud folder → the music folders here → what to sync → keep it offline → done;
   - the differences dialog (syncReview), Stop syncing (syncStop), the music conflict copies
     (syncAudioReview), the keep-offline help (syncKeepHelp);
   - data put in place from another computer: the page takes the new view the way it does after a
     configuration import (cfAfterImport) and says so ("Data changed on another computer, so it was reloaded");
   - a file change refused with 423 sync_locked: api() (app.js) calls syncLocked; I18N_ERR_VARS
     (i18n.js) words the computer and its operation in sync_locked / sync_waiting.

   Strings: lang/<en|pl>/sync.js (sync.*); server error codes in lang/<en|pl>/err.js, the sync
   folder's states (a status's error) under sync.folder.*. Nothing shows during the tour's sample data.
   Pure html builders (syncCardInner, syncNotesInner, syncWizHtml, syncRevHtml, syncStopBody,
   syncAudioBody, syncCollInner …) are rendered from fixtures by scripts/test-sync-ui.js. */

/* ---------- state ---------- */
const SYNC = {
  st: null,          // the last GET /api/sync/status (null until known)
  known: false,      // a status, or the 404 of a server without sync, has arrived since the page loaded: a failed poll leaves it false (syncKnown)
  none: false,       // this server has no sync (the status route answers 404): no card, no notes
  booted: false, timer: 0,
  sig: '',           // what the notes, the card and the Collection parts were last drawn from
  mark: undefined,   // status.data_gen as last seen: another value = data put in place from another computer
  quiet: 0,          // until then a new mark is this page's own doing (a configuration import, a join)
  due: false,        // the view must be reloaded (it waits until nothing is in the way)
  viewCheck: false,  // no mark in the status, but last_sync moved: compare the view
  reloading: false, retry: 0,
  later: {},         // notes put off for this session: { conflicts: the count put off }
  avail: null,       // GET /api/collection/availability
  audio: null,       // GET /api/sync/audio-conflicts items
  extrasAt: 0,
  det: null,         // the last POST /api/sync/detect answer (cloud drives on this computer)
  whatOpen: false,   // the card's "What is synced" is open
  wiz: null,         // the open set-up / join dialog
  rev: null,         // the open differences dialog
  audDlg: false,
};

/* ---------- small helpers ---------- */
const syncTour = () => typeof TOUR !== 'undefined' && !!TOUR;
const syncOn = () => !!(SYNC.st && SYNC.st.enabled);
/** whether the sync's state is known: not before the first status arrived (a failed poll tells nothing, so "no status" is not "sync off") */
const syncKnown = () => SYNC.known;
/** a time from the server (ms, seconds or an ISO string) in ms; 0 when there is none */
function syncMs(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return 0;
  const n = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(String(v)) ? Number(v) : Date.parse(v);
  if (!isFinite(n) || n <= 0) return 0;
  return n < 1e11 ? n * 1000 : n;
}
/** "3 minutes ago" in the page's language ('' without a time) */
function syncAgo(v) {
  const ms = syncMs(v); if (!ms) return '';
  const s = Math.min(0, Math.round((ms - Date.now()) / 1000)), a = Math.abs(s);   // a clock a little ahead is "now"
  let rtf;
  try { rtf = new Intl.RelativeTimeFormat(I18N.locale || I18N.lang || 'en', { numeric: 'auto' }); } catch { return I18N.dateTime(ms); }
  if (a < 45) return rtf.format(0, 'second');
  if (a < 3600) return rtf.format(Math.round(s / 60) || -1, 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  return I18N.date(ms);
}
/** this computer's system, for the per-system help */
const syncPlat = () => APP.platform === 'darwin' ? 'mac' : 'win';
const syncPlatName = p => t('sync.platform.' + (p === 'darwin' || p === 'win32' || p === 'linux' ? p : 'other'));
const syncProvName = p => I18N.has('sync.provider.' + p) ? t('sync.provider.' + p) : t('sync.provider.other');
const syncOpName = op => I18N.has('sync.op.' + op) ? t('sync.op.' + op) : t('sync.op.other');
const syncOthers = () => ((SYNC.st && SYNC.st.machines) || []).filter(m => m && !m.self);
const syncSelf = () => ((SYNC.st && SYNC.st.machines) || []).find(m => m && m.self) || (SYNC.st && SYNC.st.machine) || null;
const syncName = m => (m && m.name) || t('sync.someComputer');
/** the other computer, when there is only one (a note can name it) */
const syncOtherName = () => { const o = syncOthers(); return o.length === 1 ? syncName(o[0]) : ''; };
/** "@<root uid>/rel/name.wav" → "rel/name.wav" */
const syncKeyName = k => String(k || '').replace(/^@[^/]+\//, '');
const syncBase = p => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
/** a problem the status or a check names: a state of the sync folder ("offline": sync.folder.*), an
 *  error code ("sync_timeout": err.*), {code, vars}, an Error from api(), or words */
const syncErrObj = e => typeof e === 'string' ? { code: /^[a-z][a-z0-9_]*$/.test(e) ? e : undefined, text: e } : e;
function syncErrText(e) {
  const o = syncErrObj(e), code = o && o.code;
  if (code && I18N.has('sync.folder.' + code)) return t('sync.folder.' + code, o.vars || {});
  return errText(o, 'sync');
}
const syncBtn = (onclick, label, { ico = '', kind = '', hint = '' } = {}) =>
  `<button class="btn btn-sm${kind ? ' btn-' + kind : ''}" onclick="${onclick}"${hint ? ` title="${esc(hint)}"` : ''}>${ico ? icon(ico) : ''}${esc(label)}</button>`;
/** the folder DJ HQ keeps its files in: "DJ HQ Sync" inside the one chosen (unless that is it) */
function syncSubfolder(p) {
  const s = String(p || '').replace(/[\\/]+$/, '');
  if (!s || /(^|[\\/])DJ HQ Sync$/i.test(s)) return s;
  return s + (s.includes('\\') && !s.includes('/') ? '\\' : '/') + 'DJ HQ Sync';
}

/* ---------- the status ---------- */
/** start following the status (boot, once DATA is there) */
function syncBoot() {
  if (SYNC.booted) return;
  SYNC.booted = true;
  syncPoll();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSoon(400); });
}
function syncSoon(ms) { if (SYNC.none) return; clearTimeout(SYNC.timer); SYNC.timer = setTimeout(syncPoll, ms || 0); }
function syncEvery() {
  if (document.hidden) return 60000;
  const st = SYNC.st;
  if (!st || !st.enabled) return 60000;
  return st.state === 'syncing' ? 2000 : 5000;
}
async function syncPoll() {
  clearTimeout(SYNC.timer);
  if (SYNC.none) return;
  let st = null;
  try {
    const r = await fetch('/api/sync/status');
    if (r.status === 404) {   // a DJ HQ without sync: nothing of it shows
      SYNC.none = true; SYNC.st = null; SYNC.known = true;
      if (DATA) render();
      return;
    }
    if (r.ok) st = await r.json();
  } catch { /* the server is busy or restarting: the next poll tells */ }
  if (syncIsStatus(st)) syncTake(st);
  SYNC.timer = setTimeout(syncPoll, syncEvery());
}
/** the mark the server bumps whenever it puts data in place (docs/arch/sync/ui.md) */
function syncMarkOf(st) {
  for (const k of ['data_gen', 'state_gen', 'applied_gen', 'applied_at', 'last_apply']) if (st[k] !== undefined && st[k] !== null) return String(st[k]);
  return undefined;
}
/** a status (its `error` is the reason of a stopped sync), not an error answer ({error: code}) */
const syncIsStatus = st => !!st && typeof st === 'object' && !Array.isArray(st) && (typeof st.enabled === 'boolean' || typeof st.state === 'string');
/** a fresh status (a poll, or the answer of a sync action): keep it, redraw what shows it */
function syncTake(st) {
  if (!syncIsStatus(st)) return;
  const prev = SYNC.st, now = Date.now();
  SYNC.st = st; SYNC.none = false; SYNC.known = true;
  // data put in place from another computer: the server bumps a mark with every replaceState;
  // without one, last_sync moving makes the page compare its view with the server's
  const mark = syncMarkOf(st);
  if (mark !== undefined) {
    if (SYNC.mark !== undefined && mark !== SYNC.mark && now > SYNC.quiet) SYNC.due = true;
    SYNC.mark = mark;
  } else if (prev && prev.enabled && st.enabled && st.last_sync && st.last_sync !== prev.last_sync && now > SYNC.quiet) SYNC.viewCheck = true;
  if (SYNC.later.conflicts !== undefined && SYNC.later.conflicts !== st.conflicts) delete SYNC.later.conflicts;
  syncPaint();
  if (typeof wzSyncTaken === 'function') wzSyncTaken();   // the first-run wizard skips a question the sync answered (pages/welcome.js)
  if (SYNC.due || SYNC.viewCheck) syncReload();
}
/** the page's own state import (a configuration file, a join): a new mark right after it is no news */
function syncRebase() {
  SYNC.mark = undefined; SYNC.quiet = Date.now() + 8000;
  SYNC.due = false; SYNC.viewCheck = false;
}

/* ---------- drawing in place ---------- */
/** what the notes, the card and the Collection parts show (relative times included: they age) */
function syncSig() {
  const st = SYNC.st;
  return JSON.stringify([SYNC.none, I18N.lang, st && [st.enabled, st.state, st.error, st.folder, st.provider, st.new_computer, st.new_computer_names, st.conflicts,
    st.private_links, st.private_links_count, st.scope, st.dormant, st.locks, st.cloud_only, st.machine, syncAgo(st.last_sync),
    (st.machines || []).map(m => m && [m.id, m.name, m.platform, m.app_version, m.self, syncAgo(m.last_seen)])],
    SYNC.later, SYNC.avail, SYNC.audio, SYNC.whatOpen, (DATA && DATA.collection && DATA.collection.roots || []).map(r => r.uid),
    typeof PREFS === 'object' && PREFS ? PREFS.syncUnsyncedSeen || '' : '']);
}
function syncPaint() {
  const sig = syncSig();
  if (sig === SYNC.sig) return;
  SYNC.sig = sig;
  syncPut('[data-sync-notes]', syncNotesInner);
  syncPut('[data-sync-card]', syncCardInner);
  syncPut('[data-sync-coll]', syncCollInner);
  document.querySelectorAll('[data-sync-root]').forEach(el => syncPutEl(el, syncRootTagsInner(el.getAttribute('data-sync-root'))));
}
/** everything drawn again, also what a click changed by hand (a spinner in a button) */
function syncRepaint() {
  SYNC.sig = '';
  document.querySelectorAll('[data-sync-notes],[data-sync-card],[data-sync-coll],[data-sync-root]').forEach(el => { el._sync = null; });
  syncPaint();
}
function syncPut(sel, fn) { document.querySelectorAll(sel).forEach(el => syncPutEl(el, fn())); }
/** an element's content replaced, unless the user is typing in it */
function syncPutEl(el, html) {
  if (el._sync === html) return;
  const a = document.activeElement;
  if (a && el.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  // a button that had the focus has it again in the new content (the same action), so a poll does not drop it
  const was = a && el.contains(a) ? (a.getAttribute('onclick') || '') : '';
  el.innerHTML = html; el._sync = html;
  if (was) { const b = [...el.querySelectorAll('[onclick]')].find(x => x.getAttribute('onclick') === was); if (b) b.focus(); }
}

/* ---------- the notes on top of every page ---------- */
function syncNotesHtml() {
  if (SYNC.none) return '';
  return `<div class="sync-notes" data-sync-notes>${syncNotesInner()}</div>`;
}
function syncNotesInner() {
  const st = SYNC.st;
  if (!st || !DATA || syncTour()) return '';
  const out = [];
  if (!st.enabled) {   // sync off: on the Collection page, files only in the cloud and music folders in a cloud drive
    if (PAGE === 'collection') out.push(syncCollPageInner());
    return out.join('');
  }
  if (st.new_computer)
    out.push(noteHtml(syncNewText(), syncBtn('syncNewComputer(true)', t('sync.note.newYes'), { ico: 'monitor', kind: 'primary' })
      + syncBtn('syncNewComputer(false)', t('sync.note.newNo')), 'amber', 'monitor'));
  const card = syncBtn('syncShowCard()', t('sync.note.open'), { ico: 'settings' });
  if (st.state === 'paused_update') out.push(noteHtml(th('sync.note.paused'), card, 'amber', 'alert'));
  else if (st.state === 'read_only') out.push(noteHtml(th('sync.note.readOnly'), card, 'amber', 'alert'));
  else if (st.state === 'error' && !st.new_computer)   // a new computer's question is the note above
    out.push(noteHtml(st.error ? th('sync.note.error', { error: syncErrText(st.error).replace(/[.\s]+$/, '') }) : th('sync.note.errorAny'),
      syncBtn('syncNow(this)', t('sync.card.retryNow'), { ico: 'refresh' }) + card, 'red', 'alert'));
  const n = Number(st.conflicts) || 0;
  if (n > 0 && SYNC.later.conflicts !== n) {
    const who = syncOtherName();
    out.push(noteHtml(who ? tnh('sync.note.conflicts', n, { machine: who }) : tnh('sync.note.conflictsAny', n),
      syncBtn('syncReview()', t('sync.note.review'), { ico: 'swap', kind: 'primary' }) + syncBtn('syncLater()', t('sync.note.later')), 'amber', 'swap'));
  }
  if (syncPrivAsk(st))
    out.push(noteHtml(th('sync.note.private'), syncBtn('syncPrivate(true)', t('sync.note.privateShare'), { ico: 'link' })
      + syncBtn('syncPrivate(false)', t('sync.note.privateKeep'), { ico: 'lock' }), 'amber', 'lock'));
  for (const l of st.locks || []) {
    if (!l || l.self) continue;
    out.push(noteHtml(th(l.label ? 'sync.note.locked' : 'sync.note.lockedAny', { machine: l.machine_name || t('sync.anotherComputer'), op: syncOpName(l.op), folder: l.label || '' }), '', 'plain', 'lock'));
  }
  if (PAGE === 'collection') out.push(syncCollPageInner());   // files only in the cloud, folders not here, conflict copies
  return out.join('');
}
/** "Is this a different computer?" (the note and the card), naming both computers when the server does */
function syncNewText() {
  const { was, now } = (SYNC.st && SYNC.st.new_computer_names) || {};
  if (!was || !now) return th('sync.note.newComputer');
  return was.toLowerCase() === now.toLowerCase() ? th('sync.note.newComputerSame', { now }) : th('sync.note.newComputerNamed', { was, now });
}
/** "Later" on the differences note: back when their number changes */
function syncLater() { if (SYNC.st) { SYNC.later.conflicts = SYNC.st.conflicts; syncPaint(); } }
/** Settings, at the sync card */
function syncShowCard() {
  if (PAGE !== 'settings') go('settings');
  setTimeout(() => {
    const c = document.querySelector('[data-sync-card]');
    if (c && c.id && typeof stJumpCard === 'function') stJumpCard(c.id, 'app');
    else if (typeof stJump === 'function') stJump('app');
  }, 0);
}

/* ---------- Settings › Application › Sync between computers ---------- */
const SYNC_TONE = { off: '', synced: 'green', syncing: 'blue', waiting_drive: 'amber', not_downloaded: 'amber', paused_update: 'amber', read_only: 'amber', conflicts: 'amber', error: 'red', new_computer: 'amber', other: '' };
/** the state the card shows: off, one of the contract's, new_computer (sync waits for the answer to
 *  "Is this a different computer?": no failure, whatever the state says), or other (a newer server's) */
function syncState() {
  const st = SYNC.st;
  if (!st || !st.enabled) return 'off';
  if (st.new_computer) return 'new_computer';
  return SYNC_TONE[st.state] !== undefined && st.state !== 'new_computer' ? st.state : 'other';
}
/** private links to ask about: the server's count when it sends one (none: nothing to ask) */
const syncPrivAsk = st => !!st && st.private_links === 'unset' && (!st.scope || st.scope.playlists !== false) && st.private_links_count !== 0;
const syncPill = state => `<span class="sync-pill${SYNC_TONE[state] ? ' sync-' + SYNC_TONE[state] : ''}">${esc(t('sync.state.' + state))}</span>`;

function syncSettingsCard() {
  if (SYNC.none) return '';
  return `<div class="card st-card sync-card" data-sync-card>${syncCardInner()}</div>`;
}
function syncCardInner() {
  const st = SYNC.st, state = syncState();
  const head = `<div class="sync-head"><h4>${esc(t('sync.card.title'))}</h4>${syncPill(state)}</div>`;   // the state is the pill: no icon tile
  if (state === 'off')
    return `<div class="st-body">${head}<p>${th('sync.card.textOff')}</p><div class="st-controls">
      <button class="btn btn-sm btn-primary" onclick="syncSetup()">${icon('cloud')}${esc(t('sync.card.setUp'))}</button>
      ${syncWhatHtml(null)}</div></div>`;

  const text = state === 'error' ? (st.error ? th('sync.stateText.error', { error: syncErrText(st.error).replace(/[.\s]+$/, '') }) : th('sync.stateText.errorAny'))
    : state === 'syncing' && st.detail === 'sync_deferred' ? th('sync.stateText.deferred')   // applying waits for a tag run here
    : state === 'new_computer' ? syncNewText()
    : th('sync.stateText.' + state);
  const folder = `<div class="st-path-row"><div class="path" title="${esc(st.folder || '')}">${icon('cloud')}<span>${esc(shortPath(st.folder || ''))}</span>${
      st.provider ? tag(syncProvName(st.provider), 'outline') : ''}</div>
    ${DATA && DATA.can_reveal && st.folder ? `<button class="btn btn-sm" onclick="syncReveal()">${icon('folder')}${esc(t('common.showInFolder'))}</button>` : ''}</div>`;
  const self = syncSelf();
  const meta = `<div class="sync-meta"><span>${st.last_sync ? th('sync.card.lastSync', { ago: syncAgo(st.last_sync) }) : esc(t('sync.card.never'))}</span>${
    self && self.name ? `<span>${th('sync.card.thisComputer', { name: self.name })}</span>` : ''}</div>`;
  const others = syncOthers();
  const machines = others.length
    ? `<div class="sync-others"><div class="sync-others-h">${esc(t('sync.card.others'))}</div><ul class="sync-machines">${others.map(m => `<li title="${esc(syncMachineTitle(m))}">${icon('monitor')}<b>${esc(syncName(m))}</b><span class="faint">${
        esc([m.platform ? syncPlatName(m.platform) : '', syncAgo(m.last_seen) || t('sync.card.agoUnknown')].filter(Boolean).join(' · '))}</span>${
        m.app_version && APP.version && m.app_version !== APP.version ? tag('DJ HQ ' + m.app_version, 'outline') : ''}</li>`).join('')}</ul></div>`
    : `<p class="sync-alone">${th('sync.card.alone')}</p>`;
  const playlists = !st.scope || st.scope.playlists !== false;
  const pl = st.private_links;
  const priv = playlists && (pl !== 'unset' || syncPrivAsk(st)) ? `<div class="sync-line">${icon(pl === 'accepted' ? 'link' : 'lock')}<span>${esc(t(pl === 'accepted' ? 'sync.card.privateOn' : pl === 'declined' ? 'sync.card.privateOff' : 'sync.card.privateUnset'))}</span>${
    pl === 'accepted' ? syncBtn('syncPrivateStop()', t('sync.card.privateStop'), { kind: 'ghost' }) : syncBtn('syncPrivateAsk()', t('sync.card.privateShare'), { kind: 'ghost' })}</div>` : '';
  const dorm = ((st.dormant && st.dormant.roots) || []).length;
  const away = dorm ? `<div class="sync-line">${icon('cloudOff')}<span>${esc(tn('sync.card.dormant', dorm))}</span>${syncBtn("stJump('collection')", t('sync.card.dormantGo'), { kind: 'ghost' })}</div>` : '';
  const n = Number(st.conflicts) || 0, running = st.state === 'syncing';
  const acts = `<div class="st-path-row sync-acts">${state === 'new_computer'
      ? `<button class="btn btn-sm btn-primary" onclick="syncNewComputer(true)">${icon('monitor')}${esc(t('sync.note.newYes'))}</button>
         <button class="btn btn-sm" onclick="syncNewComputer(false)">${esc(t('sync.note.newNo'))}</button>`
      : `<button class="btn btn-sm" onclick="syncNow(this)" ${running || SYNC.nowBusy ? 'disabled' : ''}>${running || SYNC.nowBusy ? spin() : icon('refresh')}${
          esc(t(running || SYNC.nowBusy ? 'sync.card.syncing' : state === 'error' ? 'sync.card.retryNow' : 'sync.card.syncNow'))}</button>
      ${n ? `<button class="btn btn-sm btn-primary" onclick="syncReview()">${icon('swap')}${esc(tn('sync.card.review', n))}</button>` : ''}`}
      <span class="spacer"></span>
      <button class="btn btn-sm btn-ghost" onclick="syncStop()">${icon('cloudOff')}${esc(t('sync.card.stop'))}</button></div>`;
  const res = SYNC.nowRes ? `<p class="sync-now-res${SYNC.nowRes.err ? ' err' : ''}" role="status">${icon(SYNC.nowRes.err ? 'alert' : 'checkCircle')}<span>${esc(SYNC.nowRes.text)}</span></p>` : '';
  return `<div class="st-body">${head}<p>${text}</p>${res}<div class="st-controls">${folder}${meta}${machines}${priv}${away}${acts}${syncWhatHtml(st.scope || null)}</div></div>`;
}
function syncMachineTitle(m) {
  const at = syncMs(m.last_seen);
  return [syncName(m), m.platform ? syncPlatName(m.platform) : '', m.app_version ? 'DJ HQ ' + m.app_version : '', at ? I18N.dateTime(at) : ''].filter(Boolean).join(' · ');
}
/** "What is synced": the three parts (with the ones turned off), what stays on each computer, the music */
function syncWhatHtml(scope) {
  const on = k => !scope || scope[k] !== false;
  const item = k => `<li class="${on(k) ? '' : 'off'}">${icon(on(k) ? 'check' : 'minusCircle')}<span><b>${esc(t('sync.what.' + k + '.title'))}</b> · ${th('sync.what.' + k + '.text')}</span>${on(k) ? '' : tag(t('sync.what.offTag'), 'outline')}</li>`;
  return `<details class="sync-what" ${SYNC.whatOpen ? 'open' : ''} ontoggle="SYNC.whatOpen = this.open"><summary>${icon('chevronRight')}${esc(t('sync.what.title'))}</summary>
    <div class="sync-what-body"><h4>${esc(t('sync.what.shared'))}</h4><ul>${['settings', 'playlists', 'files'].map(item).join('')}</ul>
      <h4>${esc(t('sync.what.localTitle'))}</h4><p>${th('sync.what.local')}</p><p class="faint">${th('sync.what.music')}</p></div></details>`;
}

/* ---------- the card's actions ---------- */
/** Sync now / Retry now: one attempt at a time (the button stays busy until it answers); its result is
 *  said in the card, where the cause was (a toast when the card isn't on the page). A failed attempt
 *  leaves the last successful sync as it was: the status only moves it on a success. */
async function syncNow(btn) {
  if (SYNC.nowBusy) return;
  SYNC.nowBusy = true; SYNC.nowRes = null; clearTimeout(SYNC.nowResT);
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t('sync.card.syncing')); }
  let res;
  try {
    const st = await api('/api/sync/now', {}); SYNC.sig = ''; syncTake(st);
    res = st && st.state === 'error' ? { err: true, text: st.error ? t('sync.card.nowCause', { error: syncErrText(st.error).replace(/[.\s]+$/, '') }) : t('sync.stateText.errorAny') }
      : st && st.state === 'conflicts' ? { text: tn('sync.card.nowLeft', Number(st.conflicts) || 0) }
      : st && st.state === 'synced' ? { text: t('sync.card.nowDone') } : null;
  } catch (e) { res = { err: true, text: t('sync.card.nowFailed', { msg: errText(e, 'sync') }) }; }
  SYNC.nowBusy = false;
  if (res && document.querySelector('[data-sync-card]')) {
    SYNC.nowRes = res;
    SYNC.nowResT = setTimeout(() => { SYNC.nowRes = null; syncRepaint(); }, 8000);
  } else if (res && res.err) toast(res.text, true);
  syncRepaint();
  syncSoon(1500);
}
function syncReveal() {
  const p = SYNC.st && SYNC.st.folder;
  if (p) api('/api/reveal', { path: p }).catch(e => toast(t('common.error', { msg: errText(e) }), true));
}
async function syncNewComputer(isNew) {
  try { syncTake(await api('/api/sync/new-computer', { is_new: !!isNew })); toast(t(isNew ? 'sync.note.newDone' : 'sync.note.sameDone')); }
  catch (e) { toast(t('common.error', { msg: errText(e, 'sync') }), true); }
}
async function syncPrivate(accept) {
  try { syncTake(await api('/api/sync/private-links', { accept: !!accept })); toast(t(accept ? 'sync.priv.shared' : 'sync.priv.kept')); }
  catch (e) { toast(t('common.error', { msg: errText(e, 'sync') }), true); }
}
/** "Stop sharing" on the card: what leaves the folder, and what the other computers keep */
async function syncPrivateStop() {
  const ok = await uiConfirm({ title: t('sync.priv.stopTitle'), body: `<p>${th('sync.priv.stopText')}</p>`, ok: t('sync.priv.stop'), icon: 'lock' });
  if (!ok) return;
  try { syncTake(await api('/api/sync/private-links', { accept: false })); toast(t('sync.priv.stopped')); }
  catch (e) { toast(t('common.error', { msg: errText(e, 'sync') }), true); }
}
/** "Share them…" on the card: the warning first; nothing private leaves this computer without a yes */
async function syncPrivateAsk() {
  const ok = await uiConfirm({ title: t('sync.priv.title'), body: `<p>${th('sync.priv.text')}</p>`, ok: t('sync.priv.share'), icon: 'link' });
  if (ok) syncPrivate(true);
}

/* ---------- Stop syncing ---------- */
/** the dialog's body: what to leave in the folder; "everything" names the computers it stops */
function syncStopBody(others) {
  const opt = (v, on) => `<label class="sync-opt${on ? ' on' : ''}"><input type="radio" name="sync-stop" value="${v}" ${on ? 'checked' : ''}>${icon(v === 'all' ? 'trash' : v === 'machine' ? 'monitor' : 'cloud')}<span class="sync-opt-main"><b>${
    esc(t('sync.stop.' + v + '.title'))}</b><span>${th('sync.stop.' + v + '.text')}</span></span></label>`;
  const warn = others.length ? tnh('sync.stop.allWarn', others.length, { names: I18N.list(others.map(n => t('sync.quoted', { name: n }))) }) : th('sync.stop.allAlone');
  return `<div class="sync-opts">${opt('none', true)}${opt('machine')}${opt('all')}</div>
    <div class="sync-stop-all" hidden>${noteHtml(warn, '', 'red', 'alert')}
      <label class="da-check"><input type="checkbox" data-k="sure"><span>${esc(t(others.length ? 'sync.stop.allSure' : 'sync.stop.allSureAlone'))}</span></label></div>`;
}
function syncStop() {
  if (!syncOn()) return;
  const others = syncOthers().map(syncName);
  return dialog({
    title: esc(t('sync.stop.title')), sub: th('sync.stop.sub'),
    body: syncStopBody(others),
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-danger" data-a="ok">${icon('cloudOff')}${esc(t('sync.stop.go'))}</button>`,
    open(dlg, done) {
      const ok = dlg.querySelector('[data-a=ok]'), all = dlg.querySelector('.sync-stop-all'), sure = dlg.querySelector('[data-k=sure]');
      const pick = () => (dlg.querySelector('input[name=sync-stop]:checked') || {}).value || 'none';
      const upd = () => {
        const v = pick();
        dlg.querySelectorAll('.sync-opt').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
        all.hidden = v !== 'all';
        ok.disabled = v === 'all' && !sure.checked;
        ok.innerHTML = icon(v === 'all' ? 'trash' : 'cloudOff') + esc(t(v === 'all' ? 'sync.stop.goAll' : 'sync.stop.go'));
      };
      dlg.querySelectorAll('input[name=sync-stop]').forEach(r => { r.onchange = upd; });
      sure.onchange = upd;
      ok.onclick = () => done(pick());
      dlg.querySelector('[data-close]').focus();   // Enter stops nothing
      upd();
    },
  }).then(async remove => {
    if (!remove) return;
    try {
      const r = await api('/api/sync/disable', { remove });
      syncTake(r);
      // "everything": DJ HQ's files go; a folder that holds other files too stays (and says so)
      toast(remove === 'all' && r.removed && !r.removed.gone ? t('sync.stop.doneAllKept', { folder: r.removed.folder }) : t(remove === 'all' ? 'sync.stop.doneAll' : 'sync.stop.done'));
    }
    catch (e) { toast(t('sync.stop.failed', { msg: errText(e, 'sync') }), true); }
  });
}

/* ---------- the differences between computers (decision: always ask; nothing is overwritten without a choice) ---------- */
function syncReview() {
  if (SYNC.rev || syncTour()) return;
  return modal((dlg, done) => {
    SYNC.rev = { dlg, done, items: null, picks: {}, busy: false, err: '', html: '' };
    syncRevPaint();
    syncRevLoad();
  }, { wide: true }).then(() => { SYNC.rev = null; syncSoon(0); });
}
async function syncRevLoad() {
  const R = SYNC.rev; if (!R) return;
  try {
    const r = await api('/api/sync/conflicts');
    if (SYNC.rev !== R) return;
    R.items = Array.isArray(r && r.items) ? r.items : [];
    const ids = new Set(R.items.map(x => String(x.id)));
    for (const id of Object.keys(R.picks)) if (!ids.has(id)) delete R.picks[id];
  } catch (e) {
    if (SYNC.rev !== R) return;
    R.items = []; R.err = esc(t('sync.cf.loadFailed') + ' ' + errText(e, 'sync'));
  }
  // after a partial apply: the focus on the first difference still left
  if (R.focusFirst && R.items && R.items.length) { R.focusFirst = false; R.focus = { id: String(R.items[0].id), side: 'local' }; }
  syncRevPaint();
}
/** the dialog drawn again: the list keeps its place, the focus stays on the same side of the same
 *  difference (by id, not by position) or on the same button */
function syncRevPaint() {
  const R = SYNC.rev; if (!R || !R.dlg) return;
  const html = syncRevHtml(R);
  if (html === R.html) return;
  const a = document.activeElement, inside = a && R.dlg.contains(a);
  const want = R.focus || (inside && a.dataset.cf ? { id: a.dataset.cf, side: a.dataset.side } : inside && a.dataset.k ? { k: a.dataset.k } : null);
  R.focus = null;
  const body = R.dlg.querySelector('.dlg-body'), top = body ? body.scrollTop : 0;
  const wasOpen = !!R.dlg.querySelector('.sync-cf-bulk[open]');
  R.html = html; R.dlg.innerHTML = html;
  R.dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => R.done(null); });
  const bulk = R.dlg.querySelector('.sync-cf-bulk'); if (bulk && wasOpen) bulk.open = true;
  const nb = R.dlg.querySelector('.dlg-body'); if (nb) nb.scrollTop = top;
  const el = !want ? null : want.k ? R.dlg.querySelector(`[data-k="${want.k}"]`)
    : [...R.dlg.querySelectorAll('input[data-cf]')].find(x => x.dataset.cf === want.id && x.dataset.side === want.side);
  if (el && !el.disabled) el.focus({ preventScroll: !R.focusScroll });
  R.focusScroll = false;
}
function syncRevRetry() { const R = SYNC.rev; if (!R) return; R.err = ''; R.items = null; syncRevPaint(); syncRevLoad(); }
/** a document id → the group its differences are listed under */
function syncDocGroup(doc) {
  const d = String(doc || '');
  const m = /^shared\/(settings|collection|tracks|files|moves)$/.exec(d);
  if (m) return m[1] === 'moves' ? 'files' : m[1];
  if (/^shared\/playlists\//.test(d)) return 'playlist';
  return ['settings', 'collection', 'tracks', 'files', 'playlist'].includes(d) ? d : 'other';
}
/** the differences first, each with both values; under them, closed, a choice for all of them (it only
 *  selects: every pick can still be changed, and nothing is written before Apply selected) */
function syncRevHtml(R) {
  const items = R.items;
  const head = `<div class="dlg-head"><h3>${esc(t('sync.cf.title'))}</h3><div class="sub">${th('sync.cf.sub')}</div></div>`;
  let body;
  if (!items) body = `<div class="da-wait" role="status">${spin()}<span>${esc(t('sync.cf.loading'))}</span></div>`;
  else if (!items.length) body = R.err ? '' : noteHtml(th('sync.cf.none'), '', 'green');
  else {
    const other = syncCfOther(items);
    const groups = new Map();
    items.forEach((x, i) => { const g = syncDocGroup(x.doc); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(syncCfItemHtml(R, x, i)); });
    const bulk = `<details class="sync-cf-bulk"><summary data-k="bulk">${icon('chevronRight')}${esc(t('sync.cf.bulk'))}</summary><div class="sync-cf-bulk-acts">
      <button class="btn btn-sm" data-k="all-local" onclick="syncRevAll('local')">${icon('monitor')}${esc(t('sync.cf.allLocal'))}</button>
      <button class="btn btn-sm" data-k="all-remote" onclick="syncRevAll('remote')">${icon('cloud')}${esc(other ? t('sync.cf.allRemote', { machine: other }) : t('sync.cf.allRemoteAny'))}</button></div></details>`;
    body = `<div class="sync-cf-list">${[...groups].map(([g, list]) => `<div class="sync-cf-group"><h4>${esc(t('sync.doc.' + g))}</h4>${list.join('')}</div>`).join('')}</div>` + bulk;
  }
  const n = Object.keys(R.picks).length, has = !!(items && items.length);
  // a failed load offers another try in its note; a failed apply keeps the picks and Apply selected tries again
  const err = R.err ? noteHtml(R.err, !has ? `<button class="btn btn-sm" data-k="retry" onclick="syncRevRetry()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` : '', 'red', 'alert') : '';
  const foot = `<div class="dlg-foot">${has ? `<span class="faint sync-count" role="status">${esc(t('sync.cf.chosen', { n: I18N.num(n), total: I18N.num(items.length) }))}</span>` : ''}<span class="spacer"></span>
    <button class="btn" data-close>${esc(t(has ? 'common.cancel' : 'common.close'))}</button>
    ${has ? `<button class="btn btn-primary" data-k="apply" onclick="syncRevApply()" ${n && !R.busy ? '' : 'disabled'}>${R.busy ? spin() : icon('check')}${esc(t(R.busy ? 'sync.cf.applying' : 'sync.cf.apply'))}</button>` : ''}</div>`;
  return head + `<div class="dlg-body sync-body">${err}${body}</div>` + foot;
}
/** what a difference is about, in words ('' for none: other, an add-on's): the contract's kinds
 *  (pin, cues …) and the engine's (track_pin, file_cues, playlist_url, folder_label …) */
const SYNC_KIND_ALIAS = { playlist_url: 'url', playlist_seen: 'seen_mark', playlist_target: 'target', playlist_snapshot: 'snapshot', folder_label: 'label' };
function syncKindName(k) {
  if (typeof k !== 'string' || !k) return '';
  const key = SYNC_KIND_ALIAS[k] || k.replace(/^(track|file)_/, '');
  return /^[a-z_]+$/.test(key) && I18N.has('sync.kind.' + key) ? t('sync.kind.' + key) : '';
}
/** the other computer's name when every difference is with the same one */
function syncCfOther(items) {
  const names = new Set(items.map(x => x && x.remote && x.remote.machine_name).filter(Boolean));
  return names.size === 1 ? [...names][0] : '';
}
function syncCfItemHtml(R, x, i) {
  const pick = R.picks[x.id];
  const side = which => {
    const s = x[which] || {}, at = syncMs(s.at);
    const who = which === 'local' ? t('sync.cf.here') : (s.machine_name || t('sync.someComputer'));
    const own = typeof s.text === 'string' && s.text;   // a server's own words for the value, when it sends them
    const full = own ? '' : syncValFull(x, s);
    return `<div class="sync-side${pick === which ? ' on' : ''}"${which === 'local' && s.machine_name ? ` title="${esc(s.machine_name)}"` : ''}><label class="sync-side-pick">
      <input type="radio" name="sync-cf-${i}" data-cf="${esc(String(x.id))}" data-side="${which}" ${pick === which ? 'checked' : ''} onchange="syncRevPick(${i}, '${which}')">
      <span class="sync-side-head">${icon(which === 'local' ? 'monitor' : 'cloud')}<b>${esc(who)}</b>${at ? `<span class="faint" title="${esc(I18N.dateTime(at))}">${esc(syncAgo(at))}</span>` : ''}</span>
      <span class="sync-val">${own ? esc(s.text) : syncCfValHtml(x, s)}</span></label>${
      full ? `<details class="sync-val-more"><summary>${esc(t('sync.cf.showValue'))}</summary><div class="sync-val">${full}</div></details>` : ''}</div>`;
  };
  const kn = syncKindName(x.kind), kind = kn ? tag(kn, 'outline') : '';
  return `<div class="sync-cf-item${pick ? ' picked' : ''}"><div class="sync-cf-head"><span class="sync-cf-label" title="${esc(x.key || '')}">${esc(syncCfLabel(x))}</span>${kind}</div>
    <div class="sync-sides">${side('local')}${side('remote')}</div></div>`;
}
/** a difference's name: a setting, a preference or a shortcut as this page names it (the engine's
 *  label_key: device, move_target, setting.<id>, pref.<id>, shortcut.<id>), else the engine's label */
function syncCfLabel(x) {
  const lk = typeof x.label_key === 'string' ? x.label_key : '';
  if (lk.startsWith('shortcut.')) {
    const id = lk.slice(9);
    if (typeof KB_BY_ID === 'object' && Object.prototype.hasOwnProperty.call(KB_BY_ID, id)) return kbLabel(id);
  } else if (/^[a-z_]+(\.[A-Za-z_]+)?$/.test(lk) && I18N.has('sync.label.' + lk)) return t('sync.label.' + lk);
  return x.label || syncKeyName(x.key) || '';
}
/** a setting's value as Settings names it ('' when this page has no words for it) */
const SYNC_SET_WORDS = {
  'setting.key_format': 'settings.keys.formats.', 'setting.key_names': 'settings.keys.nameOpts.', 'setting.wave_style': 'keys.wstyle.',
  'setting.cue_view': 'keys.cue.view.', 'setting.refresh_min': 'settings.interval.label.', 'setting.bandcamp_days': 'settings.bandcamp.days.',
  'setting.sc_open': 'settings.links.', 'setting.originals': 'settings.conv.orig.', 'pref.lang': 'common.lang.', 'pref.theme': 'common.theme.',
  'pref.updateEvery': 'settings.about.everyOpts.h',
};
function syncSettingWord(lk, v) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  if (lk === 'device') { const d = ((typeof DATA === 'object' && DATA && DATA.devices) || []).find(x => x && x.id === v); return d ? String(d.label || '') : ''; }
  if (lk === 'pref.palette') { const p = typeof PAL_INFO !== 'undefined' ? PAL_INFO.find(x => x[0] === v) : null; return p ? p[1] : ''; }
  const pre = SYNC_SET_WORDS[lk], k = pre ? pre + String(v) : '';
  if (!k || !/^[A-Za-z0-9_.-]+$/.test(k) || !I18N.has(k)) return '';
  const w = t(k);
  return w.charAt(0).toUpperCase() + w.slice(1);
}
/** one side of a difference: a shortcut as its keys (none: the default key), a setting's choice in
 *  the Settings page's words (none: the default), pad colours as swatches, else syncValHtml */
function syncCfValHtml(x, s) {
  const lk = typeof x.label_key === 'string' ? x.label_key : '', faint = k => `<span class="faint">${esc(t(k))}</span>`;
  const gone = s.absent === true || s.value === null || s.value === undefined;
  if (lk.startsWith('shortcut.') && typeof kbComboKbd === 'function') {
    const d = typeof KB_BY_ID === 'object' && Object.prototype.hasOwnProperty.call(KB_BY_ID, lk.slice(9)) ? KB_BY_ID[lk.slice(9)] : null;
    if (gone) return d && d.k ? `${kbComboKbd(d.k)} ${faint('sync.cf.defaultKey')}` : faint('sync.cf.defaultValue');
    if (typeof s.value === 'string' && /^[A-Za-z0-9+]{1,80}$/.test(s.value)) return kbComboKbd(s.value);
  }
  if (lk && gone) return faint(lk === 'move_target' ? 'sync.cf.unset' : 'sync.cf.defaultValue');
  if (lk === 'setting.cue_colors' && Array.isArray(s.value) && s.value.every(c => /^#[0-9a-f]{6}$/i.test(String(c))))
    return `<span class="sync-sw">${s.value.map(c => `<span style="background:${c}"></span>`).join('')}</span>`;
  const w = lk ? syncSettingWord(lk, s.value) : '';
  if (w) return esc(w);
  if (s.absent === true) return faint('sync.cf.deleted');   // deleted on that side
  if (/^(file_)?cues$/.test(x.kind) && Array.isArray(s.value) && s.value.every(c => c && typeof c === 'object' && typeof c.ms === 'number'))
    return syncCuesHtml(s.value);
  if (/^(file_)?grid$/.test(x.kind) && s.value && typeof s.value === 'object' && Number(s.value.bpm) > 0 && typeof s.value.ms === 'number')
    return esc(t('sync.cf.grid', { bpm: I18N.num(s.value.bpm, { maximumFractionDigits: 2 }), at: syncCueTime(s.value.ms) }));
  return syncValHtml(s.value);
}
/** cue points, so the two sides can be told apart: the pad letter (or memory cue, loop), where, the
 *  description; the hot cues first */
function syncCuesHtml(v) {
  const list = v.slice().sort((a, b) => (a.kind === 'hot' ? 0 : 1) - (b.kind === 'hot' ? 0 : 1) || (a.kind === 'hot' ? (a.slot | 0) - (b.slot | 0) : a.ms - b.ms));
  if (!list.length) return `<span class="faint">${esc(t('sync.cf.empty'))}</span>`;
  const MAX = 5;
  const one = c => {
    const loop = typeof c.out === 'number' && c.out > c.ms;
    const name = c.kind === 'hot' ? 'ABCDEFGH'.charAt(c.slot | 0) || '?' : t(loop ? 'sync.cf.cueLoop' : 'sync.cf.cueMem');
    return `<span class="sync-cue"><b>${esc(name)}</b> ${esc(syncCueTime(c.ms) + (loop ? '–' + syncCueTime(c.out) : ''))}${
      c.comment ? ` <span class="faint">${esc(String(c.comment).slice(0, 60))}</span>` : ''}</span>`;
  };
  return `<span class="sync-cues">${list.slice(0, MAX).map(one).join('')}${list.length > MAX ? `<span class="faint">${esc(t('sync.cf.more', { n: I18N.num(list.length - MAX) }))}</span>` : ''}</span>`;
}
const syncCueTime = ms => { const s = Math.max(0, ms) / 1000, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };
/** the whole value behind Show value: '' when the short form already holds all of it. Never for a link
 *  (a private link is shown no wider than before), a setting in words, cues or a grid */
function syncValFull(x, s) {
  const v = s.value, lk = typeof x.label_key === 'string' ? x.label_key : '';
  if (v === undefined || v === null || s.absent === true || lk.startsWith('shortcut.') || (lk && syncSettingWord(lk, v))) return '';
  if (/^(file_)?(cues|grid)$/.test(x.kind || '')) return '';
  const cut = (w, depth = 0) => {
    if (typeof w === 'string') return !/^https?:/i.test(w) && (w.length > 160 || (/^(\/|[A-Za-z]:\\)/.test(w) && shortPath(w) !== w));
    if (Array.isArray(w)) return !w.some(y => y && typeof y === 'object') && (w.length > 6 || w.some(y => cut(y, depth + 1)));
    if (w && typeof w === 'object') { const ks = Object.keys(w); return ks.length > 8 || ks.some(k => depth >= 1 ? w[k] && typeof w[k] === 'object' : cut(w[k], depth + 1)); }
    return false;
  };
  if (!cut(v)) return '';
  const all = w => {
    if (w === undefined || w === null || w === '') return `<span class="faint">${esc(t('sync.cf.unset'))}</span>`;
    if (typeof w === 'string') return /^https?:/i.test(w) ? esc(w.length > 160 ? w.slice(0, 157) + '…' : w) : esc(/^@[^/]+\//.test(w) ? syncKeyName(w) : w);
    if (typeof w !== 'object') return syncValHtml(w);
    if (Array.isArray(w)) return w.map(all).join(', ');
    return `<span class="sync-kv">${Object.keys(w).map(k => `<span><span class="faint">${esc(k)}:</span> ${all(w[k])}</span>`).join('')}</span>`;
  };
  return all(v);
}
/** a record's value, readable: on/off, a number, a file, a path, a few fields of an object */
function syncValHtml(v, depth = 0) {
  const faint = k => `<span class="faint">${esc(t(k))}</span>`;
  if (v === undefined || v === null || v === '') return faint('sync.cf.unset');
  if (typeof v === 'boolean') return esc(t(v ? 'sync.cf.on' : 'sync.cf.off'));
  if (typeof v === 'number') return esc(I18N.num(v));
  if (typeof v === 'string') {
    if (/^@[^/]+\//.test(v)) return esc(syncKeyName(v));
    if (/^(\/|[A-Za-z]:\\)/.test(v)) return esc(shortPath(v));
    return esc(v.length > 160 ? v.slice(0, 157) + '…' : v);
  }
  if (Array.isArray(v)) {
    if (!v.length) return faint('sync.cf.empty');
    if (v.some(x => x && typeof x === 'object')) return esc(tn('sync.cf.entries', v.length));   // cue points, a grid: how many
    return v.slice(0, 6).map(x => syncValHtml(x, depth + 1)).join(', ') + (v.length > 6 ? ' …' : '');
  }
  if (typeof v === 'object') {
    if (depth > 1) return '…';
    const ks = Object.keys(v);
    // a matched file (pin): {file, by_hand?}
    if (typeof v.file === 'string' && ks.every(k => k === 'file' || k === 'by_hand'))
      return v.file ? esc(syncKeyName(v.file)) + (v.by_hand ? ' ' + faint('sync.cf.byHand') : '') : faint('sync.cf.noFile');
    if (!ks.length) return faint('sync.cf.empty');
    return `<span class="sync-kv">${ks.slice(0, 8).map(k => `<span><span class="faint">${esc(k)}:</span> ${syncValHtml(v[k], depth + 1)}</span>`).join('')}${ks.length > 8 ? '<span>…</span>' : ''}</span>`;
  }
  return esc(String(v));
}
function syncRevPick(i, side) {
  const R = SYNC.rev; if (!R || !R.items || !R.items[i]) return;
  R.picks[R.items[i].id] = side === 'remote' ? 'remote' : 'local';
  syncRevPaint();
}
function syncRevAll(side) {
  const R = SYNC.rev; if (!R || !R.items) return;
  R.items.forEach(x => { R.picks[x.id] = side === 'remote' ? 'remote' : 'local'; });
  syncRevPaint();
}
/** Apply selected: one call. All settled: the dialog closes. Some left: the list is read again and the
 *  focus goes to the first one left. A failure keeps the picks (of the ids still there) and the place. */
async function syncRevApply() {
  const R = SYNC.rev; if (!R || R.busy || !R.items) return;
  const items = R.items.filter(x => R.picks[x.id]).map(x => ({ id: x.id, pick: R.picks[x.id] }));
  if (!items.length) return;
  R.busy = true; R.err = ''; syncRevPaint();
  try {
    const r = await api('/api/sync/conflicts/resolve', { items });
    syncSoon(0);
    if (SYNC.rev !== R) return;
    R.busy = false; R.picks = {};
    const left = Number(r && r.left) || 0;
    toast(left ? t('sync.cf.done') + ' ' + t('sync.cf.left', { left: I18N.num(left) }) : t('sync.cf.done'));
    if (!left) return R.done(true);
    R.items = null; R.focusFirst = true; R.focusScroll = true; syncRevPaint(); syncRevLoad();
  } catch (e) {
    if (SYNC.rev !== R) return;
    R.busy = false; R.err = esc(t('sync.cf.applyFailed') + ' ' + errText(e, 'sync')); R.focus = { k: 'apply' }; syncRevPaint();
  }
}

/* ---------- set up sync / use a setup from a cloud folder ---------- */
/** Settings card: a new sync (a folder that already has a setup turns it into a join) */
function syncSetup() { return syncWizard('enable'); }
/** the welcome screen of a new DJ HQ (and a folder with a setup): use the setup of the other computers */
function syncJoin() { return syncWizard('join'); }
function syncWelcomeLink() {
  if (SYNC.none || syncOn()) return '';
  return `<button type="button" class="btn btn-block wl-import sync-welcome" onclick="syncJoin()" title="${esc(t('sync.join.welcomeHint'))}">${icon('cloud')}${esc(t('sync.join.welcome'))}</button>`;
}
/** a fresh dialog state (also the test script's fixtures start from it) */
function syncWizState(mode) {
  return { mode, startMode: mode, step: 'folder', dlg: null, done: null, html: '', busy: false, err: '', seq: 0,
    det: null, pick: -1, other: '', check: null, folder: '',
    scope: { settings: true, playlists: true, files: true }, priv: '', privAsk: mode === 'join', privNames: [], privTracks: 0,
    plan: null, dirs: {}, away: {}, probes: {}, files: {}, bulk: 'ask', machine: {}, result: null, view: null, thenReview: false };
}
function syncWizard(mode) {
  if (SYNC.wiz || syncTour()) return;
  return modal((dlg, done) => {
    const W = SYNC.wiz = syncWizState(mode);
    W.dlg = dlg; W.done = done;
    syncWizPaint();
    syncWizDetect();
    syncWizPrivate(W);
  }, { wide: true }).then(() => {
    const W = SYNC.wiz; SYNC.wiz = null;
    if (W && W.result) syncAfterWizard(W);
  });
}
const syncWizSteps = W => W.mode === 'enable' || (W.plan && !(W.plan.roots || []).length && !(W.plan.files_ambiguous || []).length)
  ? ['folder', 'what', 'offline', 'done'] : ['folder', 'roots', 'what', 'offline', 'done'];
const syncWizFolder = W => W.pick === 'other' ? String(W.other || '').trim() : W.det && W.det.candidates && W.det.candidates[W.pick] ? W.det.candidates[W.pick].path : '';
/** the cloud drive of the chosen folder: the candidate's, or the one whose folder holds a typed path */
function syncWizProvider(W) {
  const cands = (W.det && W.det.candidates) || [];
  if (W.pick !== 'other' && cands[W.pick]) return cands[W.pick].provider || 'other';
  const f = syncWizFolder(W).replace(/\\/g, '/').toLowerCase();
  const c = cands.filter(x => x.path && f.startsWith(x.path.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '') + '/') || (x.path && f === x.path.replace(/\\/g, '/').toLowerCase()))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return c ? c.provider || 'other' : 'other';
}

function syncWizHtml(W) {
  const steps = syncWizSteps(W), i = Math.max(0, steps.indexOf(W.step)), n = steps.length;
  const head = `<div class="dlg-head"><div class="wt-top"><span class="wt-step">${th('common.stepOf', { i: i + 1, n })}</span><span class="wt-bar"><i style="width:${Math.round(100 * (i + 1) / n)}%"></i></span></div>
    <h3>${esc(t(W.mode === 'join' ? 'sync.join.title' : 'sync.setup.title'))}</h3><div class="sub">${esc(t('sync.steps.' + W.step))}</div></div>`;
  const body = W.step === 'folder' ? syncFolderStepHtml(W) : W.step === 'roots' ? syncRootsStepHtml(W) : W.step === 'what' ? syncWhatStepHtml(W)
    : W.step === 'offline' ? syncOfflineStepHtml(W) : syncDoneStepHtml(W);
  const err = W.err ? noteHtml(W.err, '', 'red', 'alert') : '';
  let acts;
  if (W.step === 'done') {
    const c = Number(W.result && W.result.conflicts) || 0;
    acts = `<span class="spacer"></span>${c ? `<button class="btn" onclick="syncWizReview()">${icon('swap')}${esc(tn('sync.card.review', c))}</button>` : ''}<button class="btn btn-primary" data-k="primary" data-close>${esc(t('common.close'))}</button>`;
  } else {
    const back = i > 0 ? `<button class="btn" onclick="syncWizBack()" ${W.busy ? 'disabled' : ''}>${esc(t('common.back'))}</button>` : '';
    const primary = W.step === 'offline'
      ? `<button class="btn btn-primary" data-k="primary" onclick="syncWizApply()" ${W.busy ? 'disabled' : ''}>${W.busy ? spin() : icon('cloud')}${esc(t(W.busy ? 'sync.setup.working' : W.mode === 'join' ? 'sync.join.go' : 'sync.setup.go'))}</button>`
      : `<button class="btn btn-primary" data-k="primary" onclick="syncWizNext()" ${W.busy || !syncStepReady(W) ? 'disabled' : ''}>${W.busy ? spin() : ''}${esc(t(W.step === 'what' ? 'sync.what.next' : 'common.next'))}</button>`;
    acts = `${back}<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>${primary}`;
  }
  return head + `<div class="dlg-body cf-body sync-body">${err}${body}</div><div class="dlg-foot">${acts}</div>`;
}
function syncStepReady(W) {
  if (W.step === 'folder') return syncFolderReady(W);
  if (W.step === 'roots') return syncRootsReady(W);
  if (W.step === 'what') return syncWhatReady(W);
  return true;
}
/** the dialog drawn from SYNC.wiz (what is typed goes into it as it is typed); the focus is kept */
function syncWizPaint() {
  const W = SYNC.wiz; if (!W || !W.dlg) return;
  const html = syncWizHtml(W);
  if (html === W.html) return;
  const a = document.activeElement;
  const key = a && W.dlg.contains(a) ? (a.hasAttribute('data-root') ? 'r' + a.getAttribute('data-root') : a.getAttribute('data-k')) : null;
  const body = W.dlg.querySelector('.dlg-body'), top = body && W.drawn === W.step ? body.scrollTop : 0;   // a new step starts at its top
  W.html = html; W.dlg.innerHTML = html; W.drawn = W.step;
  const nb = W.dlg.querySelector('.dlg-body'); if (nb) nb.scrollTop = top;
  W.dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => W.done(null); });
  const oi = W.dlg.querySelector('input[data-k=other]');
  if (oi) {
    oi.oninput = () => { W.other = oi.value; syncWizPrimary(W); };
    oi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); syncWizCheckOther(); } };
    oi.onchange = () => syncWizCheckOther();
  }
  W.dlg.querySelectorAll('input[data-root]').forEach(el => {
    const i = Number(el.getAttribute('data-root')), r = W.plan && (W.plan.roots || [])[i];
    el.oninput = () => { if (r) W.dirs[r.uid] = el.value; syncWizPrimary(W); };
    el.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); syncRootProbe(i, el.value); } };
    el.onchange = () => syncRootProbe(i, el.value);
    el.scrollLeft = el.scrollWidth;   // a long path shows its end: the folder's own name
  });
  const again = key && (/^r\d+$/.test(key) ? W.dlg.querySelector(`[data-root="${key.slice(1)}"]`) : W.dlg.querySelector(`[data-k="${key}"]`));
  if (again) again.focus();
  else { const p = W.dlg.querySelector('[data-k=primary]'); if (p && !p.disabled) p.focus(); }
}
/** while typing: Next follows the field (a path not checked yet holds it back) */
function syncWizPrimary(W) {
  const p = W.dlg && W.dlg.querySelector('[data-k=primary][onclick^="syncWizNext"]');
  if (p) p.disabled = W.busy || !syncStepReady(W);
}
/** what the fields hold now (a button next to them was pressed) */
function syncWizRead(W) {
  if (!W.dlg || !W.dlg.querySelector) return;
  const o = W.dlg.querySelector('input[data-k=other]');
  if (o) W.other = o.value;
  W.dlg.querySelectorAll('input[data-root]').forEach(el => {
    const r = W.plan && (W.plan.roots || [])[Number(el.getAttribute('data-root'))];
    if (r) W.dirs[r.uid] = el.value;
  });
}
function syncWizGo(step) { const W = SYNC.wiz; if (!W) return; W.err = ''; W.step = step; syncWizPaint(); }
function syncWizBack() {
  const W = SYNC.wiz; if (!W || W.busy) return;
  const steps = syncWizSteps(W), i = steps.indexOf(W.step);
  if (i <= 0) return;
  W.err = ''; W.step = steps[i - 1];
  if (W.step === 'folder') { W.mode = W.startMode; W.plan = null; }   // another folder may be chosen
  syncWizPaint();
}
async function syncWizNext() {
  const W = SYNC.wiz; if (!W || W.busy) return;
  if (!syncStepReady(W)) return syncWizPaint();
  if (W.step === 'folder') {
    W.folder = W.check.folder;
    if (W.check.profile) { W.mode = 'join'; return syncWizPlan(); }   // the folder has a setup already: join it, never write over it
    return syncWizGo('what');
  }
  if (W.step === 'roots') return syncWizGo('what');
  if (W.step === 'what') return syncWizGo('offline');
}
function syncWizReview() { const W = SYNC.wiz; if (W) { W.thenReview = true; W.done(true); } }

/* step: the cloud folder */
async function syncWizDetect() {
  const W = SYNC.wiz; if (!W) return;
  let det;
  try { det = await api('/api/sync/detect', {}); }
  catch (e) { det = { candidates: [], error: esc(t('sync.setup.detectFailed', { msg: errText(e, 'sync') })) }; }
  if (SYNC.wiz !== W) return;
  W.det = det; SYNC.det = det;
  const cands = det.candidates || [];
  if (W.pick === -1) W.pick = cands.length === 1 ? 0 : cands.length ? -1 : 'other';
  syncWizPaint();
  if (W.pick === 0) syncWizCheck();
}
/** which playlists have private links (the what-to-sync step asks about them) */
async function syncWizPrivate(W) {
  try {
    const info = await api('/api/config/export-info', {});
    const libs = (info && info.libraries) || [];
    W.privNames = libs.filter(l => l.private_link).map(l => l.name);
    W.privTracks = libs.reduce((n, l) => n + (Number(l.private_tracks) || 0), 0);
  } catch { W.privNames = []; W.privTracks = 0; }
  // a new sync asks when there is something private; a join always (its playlists come from elsewhere)
  if (W.startMode === 'enable') W.privAsk = W.privNames.length > 0 || W.privTracks > 0;
  if (SYNC.wiz === W) syncWizPaint();
}
function syncWizPick(v) {
  const W = SYNC.wiz; if (!W || W.busy) return;
  W.pick = v === 'other' ? 'other' : Number(v); W.err = '';
  syncWizPaint();
  if (W.pick === 'other') { const el = W.dlg.querySelector('input[data-k=other]'); if (el) el.focus(); if (W.other.trim()) syncWizCheck(); }
  else syncWizCheck();
}
function syncWizCheckOther() {
  const W = SYNC.wiz; if (!W) return;
  syncWizRead(W);
  W.pick = 'other';
  const c = W.check;
  if (c && c.folder === syncWizFolder(W) && (c.busy || c.ok !== undefined)) return syncWizPaint();   // checked already
  syncWizCheck();
}
async function syncWizBrowse() {
  const W = SYNC.wiz; if (!W) return;
  try {
    const r = await api('/api/pick-folder', {});
    if (SYNC.wiz !== W || !r || !r.path) return;
    W.other = r.path; W.pick = 'other';
    const el = W.dlg.querySelector('input[data-k=other]'); if (el) el.value = r.path;
    syncWizCheck();
  } catch (e) { if (SYNC.wiz === W) { W.err = esc(t('common.pickerFailed', { msg: errText(e) })); syncWizPaint(); } }
}
/** may the folder hold DJ HQ's sync files, and does it have a setup already (reads only) */
async function syncWizCheck() {
  const W = SYNC.wiz; if (!W) return;
  const folder = syncWizFolder(W);
  if (!folder) { W.check = null; return syncWizPaint(); }
  const seq = ++W.seq;
  W.check = { busy: true, folder };
  syncWizPaint();
  let r;
  try { r = await api('/api/sync/check', { folder }); }
  catch (e) { r = { ok: false, error: e }; }
  if (SYNC.wiz !== W || W.seq !== seq) return;
  // the folder asked about stays `folder`; the server's sync folder ("…/DJ HQ Sync") is `sync_folder`
  W.check = Object.assign({}, r, { folder, sync_folder: r && typeof r.folder === 'string' ? r.folder : '', busy: false });
  syncWizPaint();
}
const syncFolderReady = W => {
  const c = W.check;
  return !!c && !c.busy && !!c.ok && c.folder === syncWizFolder(W) && !(c.profile && c.profile.readable === false) && (W.mode === 'enable' || !!c.profile);
};
function syncFolderStepHtml(W) {
  const intro = `<p class="cf-p">${th(W.startMode === 'join' ? 'sync.join.folderSub' : 'sync.setup.folderSub')}</p>`;
  const d = W.det;
  if (!d) return intro + `<div class="da-wait">${spin()}<span>${esc(t('sync.setup.detecting'))}</span></div>`;
  const warn = (d.error ? noteHtml(d.error, '', 'red', 'alert') : '') + (d.data_dir_in_cloud ? noteHtml(th('sync.setup.dataDirInCloud'), '', 'amber', 'alert') : '');
  const cands = d.candidates || [];
  const opt = (v, on, main, sub, ico, prov, isPath, more = '') => `<label class="sync-opt${on ? ' on' : ''}"><input type="radio" name="sync-folder" ${on ? 'checked' : ''} onchange="syncWizPick('${v}')">${icon(ico)}<span class="sync-opt-main"><b>${main}${prov ? ' ' + tag(prov, 'outline') : ''}${more}</b>${sub ? `<span${isPath ? ' class="sync-path"' : ''}>${sub}</span>` : ''}</span></label>`;
  // the drive's name as a tag when the folder's label doesn't say it already ("My Drive" → Google Drive)
  const provTag = c => { const p = syncProvName(c.provider); return c.label && !String(c.label).toLowerCase().includes(p.toLowerCase()) ? p : ''; };
  const list = cands.map((c, i) => opt(i, W.pick === i, esc(c.label || syncProvName(c.provider)), esc(shortPath(c.path)), 'cloud', provTag(c), true,
      c.has_profile ? ' ' + tag(t('sync.setup.hasSetup'), 'ok', 'checkCircle') : '')).join('')
    + opt('other', W.pick === 'other', esc(t('sync.setup.other')), W.pick === 'other' ? '' : esc(t('sync.setup.otherHint')), 'folder', '', false);
  const other = W.pick === 'other' ? `<div class="fieldrow sync-other">
      <input class="input" data-k="other" value="${esc(W.other)}" placeholder="${esc(t('sync.setup.otherPh'))}" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${esc(t('sync.setup.other'))}">
      ${DATA && DATA.can_pick ? `<button class="btn" onclick="syncWizBrowse()">${icon('folder')}${esc(t('common.browse'))}</button>` : ''}
      <button class="btn" onclick="syncWizCheckOther()">${esc(t('sync.setup.check'))}</button></div>` : '';
  const found = cands.length ? `<h4 class="sync-h4">${esc(t('sync.setup.found'))}</h4>` : `<p class="cf-p faint">${th('sync.setup.none')}</p>`;
  const roots = (d.roots_in_cloud || []).length ? `<p class="da-small">${esc(tn('sync.setup.rootsInCloud', d.roots_in_cloud.length))}</p>` : '';
  return intro + warn + found + `<div class="sync-opts">${list}</div>` + other + syncCheckHtml(W) + roots;
}
function syncCheckHtml(W) {
  const c = W.check;
  if (!c || c.folder !== syncWizFolder(W)) return '';
  if (c.busy) return `<p class="cf-count">${spin(t('sync.setup.checking'))}</p>`;
  if (!c.ok) return `<p class="cf-count cf-bad">${icon('alert')}<span>${c.error ? th('sync.setup.checkFailed', { error: syncErrText(c.error) }) : esc(t('sync.setup.checkFailedAny'))}</span></p>`;
  const p = c.profile;
  if (p) {
    if (p.readable === false) return noteHtml(th('sync.setup.profileNewer'), '', 'red', 'alert');
    const names = (p.machines || []).map(m => m && m.name).filter(Boolean);
    return noteHtml(names.length ? tnh('sync.setup.hasProfile', names.length, { names: I18N.list(names) }) : th('sync.setup.hasProfileAny'), '', 'green', 'checkCircle')
      + (p.writable === false ? noteHtml(th('sync.setup.profileReadOnly'), '', 'amber', 'alert') : '');
  }
  if (W.mode === 'join') return noteHtml(th('sync.join.noProfile'), '', 'amber', 'info');
  // a folder picked by hand outside the drives DJ HQ knows: fine, when something keeps it in sync
  const notCloud = Array.isArray(c.warnings) && c.warnings.includes('not_cloud') ? noteHtml(th('sync.setup.notCloud'), '', 'amber', 'info') : '';
  return `<p class="cf-count cf-good">${icon('checkCircle')}<span>${th('sync.setup.folderOk', { dir: shortPath(c.sync_folder || syncSubfolder(c.folder)) })}</span></p>` + notCloud;
}

/* step: the music folders on this computer (a join) */
async function syncWizPlan() {
  const W = SYNC.wiz; if (!W) return;
  W.busy = true; W.err = ''; W.plan = null; W.step = 'roots'; syncWizPaint();
  try {
    const P = await api('/api/sync/join/plan', { folder: W.folder });
    if (SYNC.wiz !== W) return;
    W.plan = P || {};
    W.dirs = {}; W.away = {}; W.probes = {}; W.files = {};
    for (const r of W.plan.roots || []) {
      W.dirs[r.uid] = r.proposed_path || '';
      W.probes[r.uid] = r.proposed_path ? { n: Number(r.match_count) || 0, asked: r.proposed_path, dir: r.proposed_path } : null;
    }
    for (const f of W.plan.files_ambiguous || []) W.files[f.key] = null;
    W.busy = false;
    W.step = syncWizSteps(W).includes('roots') ? 'roots' : 'what';
  } catch (e) {
    if (SYNC.wiz !== W) return;
    W.busy = false; W.step = 'folder'; W.mode = W.startMode;
    W.err = esc(t('sync.join.planFailed', { msg: errText(e, 'sync') }));
  }
  syncWizPaint();
}
function syncRootsReady(W) {
  if (!W.plan) return false;
  return (W.plan.roots || []).every(r => {
    if (W.away[r.uid]) return true;
    const dir = String(W.dirs[r.uid] || '').trim(), p = W.probes[r.uid];
    return !!dir && !!p && !p.busy && !p.error && (p.asked === dir || p.dir === dir);
  });
}
function syncRootsStepHtml(W) {
  const P = W.plan;
  if (!P) return `<div class="da-wait">${spin()}<span>${esc(t('sync.join.planning'))}</span></div>`;
  const roots = (P.roots || []).map((r, i) => syncRootRow(W, r, i)).join('');
  return `<p class="cf-p">${th('sync.join.rootsSub')}</p>${roots ? `<div class="cf-lib">${roots}</div>` : ''}${(P.files_ambiguous || []).length ? syncAmbHtml(W) : ''}`;
}
function syncRootRow(W, r, i) {
  const away = !!W.away[r.uid];
  const hints = (r.others || []).map(o => `<div class="faint cf-was" title="${esc(o.path || '')}">${th(o.cloud ? 'sync.join.onCloud' : 'sync.join.on',
    { machine: o.machine_name || t('sync.someComputer'), path: shortPath(o.path || ''), provider: o.cloud ? syncProvName(o.cloud.provider) : '' })}</div>`).join('');
  const notHere = `<label class="da-check cf-check"><input type="checkbox" ${away ? 'checked' : ''} onchange="syncRootAway(${i}, this.checked)"><span>${esc(t('sync.join.notHere'))}<span class="faint cf-hint">${esc(t('sync.join.notHereHint'))}</span></span></label>`;
  const name = `<div class="cf-fhead"><b>${esc(r.label || r.uid)}</b></div>`;
  if (away) return `<div class="cf-folder">${name}${hints}${notHere}</div>`;
  const dir = W.dirs[r.uid] || '';
  const proposed = r.proposed_path && dir === r.proposed_path && (r.others || []).some(o => o.cloud)
    ? `<p class="cf-count">${icon('cloud')}<span>${esc(t('sync.join.proposed'))}</span></p>` : '';
  return `<div class="cf-folder">${name}${hints}
    <div class="fieldrow">
      <input class="input" data-root="${i}" value="${esc(dir)}" placeholder="${esc(t('sync.join.folderPh'))}" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${esc(r.label || '')}">
      ${DATA && DATA.can_pick ? `<button class="btn" onclick="syncRootBrowse(${i})">${icon('folder')}${esc(t('common.browse'))}</button>` : ''}
      <button class="btn" onclick="syncRootProbeInput(${i})">${esc(t('sync.setup.check'))}</button>
    </div>${proposed}${syncProbeHtml(syncProbeOf(W, r.uid))}${notHere}</div>`;
}
/** the count for the folder in the field now (a count of another path says nothing about it) */
function syncProbeOf(W, uid) {
  const p = W.probes[uid], dir = String(W.dirs[uid] || '').trim();
  return p && (p.asked === dir || p.dir === dir) ? p : null;
}
function syncProbeHtml(p) {
  if (!p) return '';
  if (p.busy) return `<p class="cf-count">${spin(t('sync.join.counting'))}</p>`;
  if (p.error) return `<p class="cf-count cf-bad">${icon('alert')}<span>${th('sync.join.probeFailed', { error: p.error })}</span></p>`;
  if (!p.n) return `<p class="cf-count cf-warn">${icon('info')}<span>${esc(t('sync.join.noMatches'))}</span></p>`;
  return `<p class="cf-count cf-good">${icon('checkCircle')}<span>${esc(tn('sync.join.matches', p.n))}</span></p>`;
}
function syncRootAway(i, on) {
  const W = SYNC.wiz, r = W && W.plan && (W.plan.roots || [])[i]; if (!r) return;
  W.away[r.uid] = !!on; syncWizPaint();
}
function syncRootProbeInput(i) {
  const W = SYNC.wiz; if (!W) return;
  const el = W.dlg.querySelector(`[data-root="${i}"]`), r = W.plan && (W.plan.roots || [])[i];
  syncRootProbe(i, el ? el.value : r ? W.dirs[r.uid] : '');
}
async function syncRootBrowse(i) {
  const W = SYNC.wiz; if (!W) return;
  try {
    const p = await api('/api/pick-folder', {});
    if (SYNC.wiz === W && p && p.path) syncRootProbe(i, p.path);
  } catch (e) { if (SYNC.wiz === W) { W.err = esc(t('common.pickerFailed', { msg: errText(e) })); syncWizPaint(); } }
}
/** count the setup's files this folder holds (reads only) */
async function syncRootProbe(i, dir) {
  const W = SYNC.wiz, r = W && W.plan && (W.plan.roots || [])[i]; if (!r) return;
  dir = String(dir || '').trim();
  W.dirs[r.uid] = dir;
  if (!dir) { W.probes[r.uid] = null; return syncWizPaint(); }
  const old = W.probes[r.uid];
  if (old && !old.error && (old.busy ? old.asked === dir : old.asked === dir || old.dir === dir)) return syncWizPaint();   // counted already
  const seq = ++W.seq;
  W.probes[r.uid] = { busy: true, seq, asked: dir };
  syncWizPaint();
  let p;
  try { const a = await api('/api/sync/join/probe', { uid: r.uid, path: dir }); p = { n: Number(a && a.match_count) || 0, dir: (a && a.path) || dir }; }
  catch (e) { p = { error: errText(e, 'sync') }; }
  if (SYNC.wiz !== W || !W.probes[r.uid] || W.probes[r.uid].seq !== seq) return;
  p.asked = dir;
  W.probes[r.uid] = p;
  syncWizPaint();
}
/** files that match more than one place here: which one is meant (or none: the record waits) */
function syncAmbHtml(W) {
  const list = W.plan.files_ambiguous;
  const rootOf = k => { const m = /^@([^/]+)\//.exec(k || ''), r = m && (W.plan.roots || []).find(x => x.uid === m[1]); return r && r.label ? r.label + ' › ' : ''; };
  return `<div class="cf-lib sync-amb"><h4>${icon('file')}${esc(tn('sync.join.ambTitle', list.length))}</h4><p class="cf-p">${esc(t('sync.join.ambSub'))}</p>${
    list.map((f, i) => `<div class="sync-amb-item"><div class="sync-amb-name">${esc(rootOf(f.key) + syncKeyName(f.key))}</div>${
      (f.candidates || []).map((c, j) => `<label class="da-check sync-radio"><input type="radio" name="sync-amb-${i}" ${W.files[f.key] === c ? 'checked' : ''} onchange="syncAmbPick(${i}, ${j})"><span class="sync-path" title="${esc(c)}">${esc(shortPath(c))}</span></label>`).join('')}
      <label class="da-check sync-radio"><input type="radio" name="sync-amb-${i}" ${W.files[f.key] ? '' : 'checked'} onchange="syncAmbPick(${i}, -1)"><span>${esc(t('sync.join.ambNone'))}</span></label></div>`).join('')}</div>`;
}
function syncAmbPick(i, j) {
  const W = SYNC.wiz, f = W && W.plan && (W.plan.files_ambiguous || [])[i]; if (!f) return;
  W.files[f.key] = j >= 0 ? (f.candidates || [])[j] || null : null;
  syncWizPaint();
}

/* step: what to sync (+ private links, the first sync's differences, this computer's own things) */
const syncWhatReady = W => (W.scope.settings || W.scope.playlists || W.scope.files) && (!(W.privAsk && W.scope.playlists) || !!W.priv);
/** the step in reading order: what syncs (the groups), what never leaves this computer (one line, the
 *  rest behind Other local data), the private links when they must be decided, then the join's own
 *  choices. Every control has a data-k, so the focus stays on it when a change draws the step again;
 *  nothing is saved here (the wizard's last step does it) */
function syncWhatStepHtml(W) {
  const sw = k => `<label class="st-switch"><input type="checkbox" data-k="scope-${k}" ${W.scope[k] ? 'checked' : ''} onchange="syncWizScope('${k}', this.checked)"><span class="st-track" aria-hidden="true"></span>
      <span class="st-lbl"><b>${esc(t('sync.what.' + k + '.title'))}</b><span>${th('sync.what.' + k + '.text')}</span></span></label>`;
  const none = !W.scope.settings && !W.scope.playlists && !W.scope.files;
  return `<p class="cf-p">${th('sync.what.sub')}</p><div class="sync-scope" role="group" aria-label="${esc(t('sync.steps.what'))}">${['settings', 'playlists', 'files'].map(sw).join('')}</div>`
    + (none ? `<p class="cf-count cf-bad" role="alert">${icon('alert')}<span>${esc(t('sync.what.needOne'))}</span></p>` : '')
    + `<p class="sync-local">${icon('monitor')}<span>${esc(t('sync.what.localLine'))}</span></p>
      <details class="sync-local-more" ${W.localOpen ? 'open' : ''} ontoggle="if (SYNC.wiz) SYNC.wiz.localOpen = this.open"><summary data-k="local-more">${icon('chevronRight')}${esc(t('sync.what.localMore'))}</summary>
        <p class="da-small">${th('sync.what.localMoreText')}</p><p class="da-small">${th('sync.what.music')}</p></details>`
    + (W.privAsk && W.scope.playlists ? syncPrivStepHtml(W) : '')
    + (W.mode === 'join' && W.plan ? syncBulkHtml(W) + syncMachineHtml(W) : '');
}
/** the private links: what the choice exposes, before the two answers; Next waits for one */
function syncPrivStepHtml(W) {
  const opt = v => `<label class="sync-opt${W.priv === v ? ' on' : ''}"><input type="radio" name="sync-priv" data-k="priv-${v}" ${W.priv === v ? 'checked' : ''} onchange="syncWizPriv('${v}')">${icon(v === 'accepted' ? 'link' : 'lock')}<span class="sync-opt-main"><b>${
    esc(t('sync.priv.' + v + '.title'))}</b><span>${th('sync.priv.' + v + '.text')}</span></span></label>`;
  const names = W.privNames || [];
  const what = names.length ? tnh('sync.priv.names', names.length, { names: I18N.list(names.map(n => t('sync.quoted', { name: n }))) })
    : W.privTracks ? tnh('sync.priv.tracks', W.privTracks) : th('sync.priv.maybe');
  return `<div class="sync-block" role="radiogroup" aria-labelledby="sync-priv-h"><h4 class="sync-h4" id="sync-priv-h">${icon('lock')}${esc(t('sync.priv.title'))}</h4>
    <p class="cf-p">${what} ${th('sync.priv.text')}</p><div class="sync-opts">${opt('accepted')}${opt('declined')}</div>
    ${W.priv ? '' : `<p class="cf-count cf-bad">${icon('alert')}<span>${esc(t('sync.priv.choose'))}</span></p>`}</div>`;
}
/** the other computer of a join: the folder's computers, when there is one */
function syncWizOther(W) {
  const ms = (W.check && W.check.profile && W.check.profile.machines) || [];
  const names = ms.map(m => m && m.name).filter(Boolean);
  return names.length === 1 ? names[0] : '';
}
function syncBulkHtml(W) {
  const n = Number(W.plan.conflicts_preview) || 0; if (!n) return '';
  const other = syncWizOther(W);
  const opt = v => `<label class="sync-opt${W.bulk === v ? ' on' : ''}"><input type="radio" name="sync-bulk" data-k="bulk-${v}" ${W.bulk === v ? 'checked' : ''} onchange="syncWizBulk('${v}')">${icon(v === 'ask' ? 'help' : v === 'keep_local' ? 'monitor' : 'cloud')}<span class="sync-opt-main"><b>${
    esc(v === 'keep_remote' ? (other ? t('sync.join.bulk.keep_remote.title', { machine: other }) : t('sync.join.bulk.keep_remote.titleAny')) : t('sync.join.bulk.' + v + '.title'))}</b><span>${th('sync.join.bulk.' + v + '.text')}</span></span></label>`;
  return `<div class="sync-block"><h4 class="sync-h4">${icon('swap')}${esc(t('sync.join.bulkTitle'))}</h4><p class="cf-p">${esc(tn('sync.join.bulkText', n))}</p>
    <div class="sync-opts">${['ask', 'keep_local', 'keep_remote'].map(opt).join('')}</div></div>`;
}
/** this computer's own things the other computer has (an additive part of the plan: docs/arch/sync/ui.md); off unless ticked */
function syncMachineHtml(W) {
  const m = W.plan.machine; if (!m || typeof m !== 'object') return '';
  const who = m.machine_name || syncWizOther(W);
  const items = [];
  // a downloads folder only when its path can be one here (a Windows path means nothing on a Mac, and back)
  const pathHere = p => APP.platform === 'win32' ? /^([A-Za-z]:[\\/]|\\\\)/.test(p) : String(p).startsWith('/');
  if (m.inbox_dir && pathHere(m.inbox_dir)) items.push(['inbox_dir', th('sync.join.mInbox', { path: shortPath(m.inbox_dir) })]);
  if (m.rekordbox) items.push(['rekordbox', th('sync.join.mRekordbox')]);
  if (!items.length) return '';
  return `<div class="sync-block"><h4 class="sync-h4">${icon('monitor')}${esc(who ? t('sync.join.mTitle', { machine: who }) : t('sync.join.mTitleAny'))}</h4><p class="cf-p">${esc(t('sync.join.mHint'))}</p>${
    items.map(([k, label]) => `<label class="da-check sync-radio"><input type="checkbox" data-k="machine-${k}" ${W.machine[k] ? 'checked' : ''} onchange="syncWizMachine('${k}', this.checked)"><span>${label}</span></label>`).join('')}</div>`;
}
function syncWizScope(k, on) { const W = SYNC.wiz; if (W && k in W.scope) { W.scope[k] = !!on; syncWizPaint(); } }
function syncWizPriv(v) { const W = SYNC.wiz; if (W) { W.priv = v === 'accepted' ? 'accepted' : 'declined'; syncWizPaint(); } }
function syncWizBulk(v) { const W = SYNC.wiz; if (W && ['ask', 'keep_local', 'keep_remote'].includes(v)) { W.bulk = v; syncWizPaint(); } }
function syncWizMachine(k, on) { const W = SYNC.wiz; if (W) { W.machine[k] = !!on; syncWizPaint(); } }

/* step: keep the folder on this computer */
function syncOfflineStepHtml(W) {
  return `<p class="cf-p">${th('sync.offline.text')}</p><div class="sync-keep">${syncKeepSteps(syncWizProvider(W))}</div><p class="da-small">${esc(t('sync.offline.later'))}</p>`;
}
/** how to keep a cloud drive's folder downloaded, for the drive (all the usual ones when it isn't known) */
function syncKeepSteps(prov) {
  const plat = syncPlat(), p = prov === 'gdrive-shared' ? 'gdrive' : prov;
  const key = q => I18N.has(`sync.keep.${q}.${plat}`) ? `sync.keep.${q}.${plat}` : `sync.keep.${q}.any`;
  const row = q => `<div class="sync-keep-row"><b>${esc(syncProvName(q))}</b><p>${th(key(q))}</p></div>`;
  if (['gdrive', 'dropbox', 'icloud', 'onedrive', 'box'].includes(p)) return row(p);
  return ['gdrive', 'dropbox', 'icloud', 'onedrive'].map(row).join('') + `<p>${th('sync.keep.other')}</p>`;
}
function syncKeepHelp(prov) {
  return dialog({
    title: esc(t('sync.keep.title')),
    body: `<p>${th('sync.keep.intro')}</p><div class="sync-keep">${syncKeepSteps(prov || '')}</div>`,
    foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
  });
}

/* step: done */
function syncDoneStepHtml(W) {
  const st = W.result || {};
  if (W.mode === 'join') {
    const dorm = ((st.dormant && st.dormant.roots) || []).length, c = Number(st.conflicts) || 0;
    const lines = [dorm ? esc(tn('sync.done.dormant', dorm)) : '', c ? esc(tn('sync.done.conflicts', c)) : ''].filter(Boolean);
    return noteHtml(`<b>${esc(t('sync.done.joined'))}</b>${lines.length ? `<ul class="da-ul">${lines.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}`, '', 'green')
      + `<p class="cf-p">${th('sync.done.joinedNext')}</p>`;
  }
  return noteHtml(`<b>${esc(t('sync.done.on'))}</b>`, '', 'green') + `<p class="cf-p">${th('sync.done.next')}</p>`;
}

/* apply */
async function syncWizApply() {
  const W = SYNC.wiz; if (!W || W.busy) return;
  W.busy = true; W.err = ''; syncWizPaint();
  const priv = W.scope.playlists && W.privAsk ? W.priv || 'declined' : 'declined';   // nothing private leaves without a yes
  syncRebase();   // the data put in place now is this page's own doing
  try {
    let st;
    if (W.mode === 'enable') st = await api('/api/sync/enable', { folder: W.folder, scope: W.scope, private_links: priv });
    else {
      const roots = {}, files = {};
      for (const r of W.plan.roots || []) roots[r.uid] = W.away[r.uid] ? null : String(W.dirs[r.uid] || '').trim() || null;
      for (const f of W.plan.files_ambiguous || []) files[f.key] = W.files[f.key] || null;
      const body = { folder: W.folder, roots, files, scope: W.scope, private_links: priv, bulk: W.bulk };
      if (W.plan.machine) body.machine = Object.assign({ inbox_dir: false, rekordbox: false }, W.machine);
      st = await api('/api/sync/join/apply', body);
      try { W.view = await api('/api/state'); } catch { W.view = null; }
    }
    syncRebase();
    if (SYNC.wiz !== W) {   // closed meanwhile: it is done all the same
      syncTake(st);
      if (W.mode === 'join') { W.result = st || {}; syncAfterWizard(W); }
      return toast(t(W.mode === 'join' ? 'sync.done.joined' : 'sync.done.on'));
    }
    W.result = st || {};
    syncTake(st);
    W.busy = false; W.step = 'done';
    syncWizPaint();
  } catch (e) {
    if (SYNC.wiz !== W) return toast(t('sync.setup.failed', { msg: errText(e, 'sync') }), true);
    W.busy = false;
    if (e.code === 'sync_has_profile' && W.mode === 'enable') { W.mode = 'join'; return syncWizPlan(); }   // a setup appeared there meanwhile: join it
    W.err = esc(t('sync.setup.failed', { msg: errText(e, 'sync') }));
    syncWizPaint();
  }
}
/** the dialog closed after a set-up or a join: the page shows the new state */
async function syncAfterWizard(W) {
  if (W.mode === 'join') {
    let v = W.view;
    if (!v) { try { v = await api('/api/state'); } catch { v = null; } }
    if (v) await syncApplyView(v, { notice: false });
  } else if (DATA) render();
  syncSoon(800);
  if (W.thenReview) setTimeout(syncReview, 250);
}

/* ---------- data put in place from another computer ---------- */
/** something the page must not pull away from under the user: a dialog, an edit, a field being typed in */
function syncBlocked() {
  if (busy()) return true;
  if (typeof wzActive === 'function' && wzActive()) return true;   // the first-run wizard is on screen (pages/welcome.js)
  const a = document.activeElement;
  return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !!a.value && !!a.closest && !!a.closest('#page-body, #welcome');
}
/** what another computer can change that the page shows: playlists, shared settings, prefs, counts */
function syncViewSig(v, prefs) {
  if (!v) return '';
  const s = v.settings || {}, p = prefs || {};
  const shared = ['auto_move', 'refresh_min', 'like_on_add', 'sc_enabled', 'sc_open', 'aiff_auto', 'convert_rules', 'originals', 'bandcamp', 'bandcamp_days',
    'key_format', 'key_names', 'wave_style', 'cue_view', 'cue_colors', 'grid_round'];
  return JSON.stringify([(v.libraries || []).map(l => [l.id, l.name, l.url, l.target]), v.device, shared.map(k => s[k]),
    ['theme', 'palette', 'lang', 'updateEvery', 'keys'].map(k => p[k]), v.tracks ? v.tracks.length : 0, v.have, v.missing, v.new_count]);
}
async function syncReload() {
  clearTimeout(SYNC.retry);
  if (SYNC.reloading || !DATA) return;
  if (syncTour() || syncBlocked()) { SYNC.retry = setTimeout(syncReload, 2000); return; }   // later, when it is out of the way
  SYNC.reloading = true;
  try {
    const [v, prefs] = await Promise.all([api('/api/state'), fetch('/api/prefs').then(r => r.json()).catch(() => null)]);
    if (!SYNC.due) {   // no mark from the server: only when something another computer changes is different
      SYNC.viewCheck = false;
      if (syncViewSig(v, prefs) === syncViewSig(DATA, PREFS)) return;
    }
    SYNC.due = false; SYNC.viewCheck = false;
    await syncApplyView(v, { notice: true });
  } catch { /* the next status tries again */ }
  finally { SYNC.reloading = false; }
}
/** a whole new view, the way the page takes a configuration import: prefs (theme, language, palette,
 *  keys), the page, Downloads, the collection; with a word that it happened */
async function syncApplyView(v, { notice = true } = {}) {
  const before = { lang: PREFS.lang || 'auto', keys: JSON.stringify(PREFS.keys || {}) };
  const scWas = typeof scOn === 'function' && scOn();
  DATA = v;
  if (typeof cfAfterImport === 'function') await cfAfterImport(); else render();
  // SoundCloud came on through the sync: the account status was never read (or is old), and so is what Your Likes knows
  if (!scWas && typeof scOn === 'function' && scOn()) {
    if (typeof lkForget === 'function') lkForget();
    if (typeof dcPoll === 'function') dcPoll().then(() => { if (PAGE === 'likes' && typeof loadLikes === 'function') loadLikes({ quiet: true }); });
  }
  if ((PREFS.lang || 'auto') !== before.lang) { I18N.set(PREFS.lang); applyLang(true); }
  if (PREFS.palette && PALETTES.includes(PREFS.palette) && PREFS.palette !== PALETTE) {
    PALETTE = PREFS.palette; try { localStorage.setItem(PAL_KEY, PALETTE); } catch {}
    applyTheme(); render();
  }
  if (JSON.stringify(PREFS.keys || {}) !== before.keys && typeof KB !== 'undefined') { KB.map = null; if (typeof kbTell === 'function') kbTell(); }
  if (typeof COLL !== 'undefined' && COLL) { if (PAGE === 'collection') loadCollection({ quiet: true }); else COLL = null; }
  if (PAGE === 'keys' && typeof loadKeys === 'function') loadKeys(true);
  if (notice) toast(t('sync.note.reloaded'), false, 6000);
}

/* ---------- a music folder another computer is changing (423) ---------- */
/** api() met {error: "sync_locked", machine_name, op, since}: the message names the computer and what it does */
function syncLocked(err) {
  syncSoon(150);   // the note on top tells who works where (the error's own words: I18N_ERR_VARS below)
}
/* another computer's lease on a music folder, in an error's sentence (api()):
   its name (never empty) and what it does in words */
if (typeof I18N_ERR_VARS === 'object')
  I18N_ERR_VARS.sync_locked = I18N_ERR_VARS.sync_waiting = v => ({
    machine_name: (typeof v.machine_name === 'string' && v.machine_name.trim()) || t('sync.anotherComputer'),
    op: syncOpName(v.op),
  });

/* ---------- the collection: folders not here, files only in the cloud, conflict copies ---------- */
/** the files of a folder its cloud drive keeps only online */
function syncCloudOnly(uid) {
  const a = SYNC.avail && SYNC.avail.roots && SYNC.avail.roots[uid];
  if (a && typeof a.online_only === 'number') return a.online_only;
  return Number(((SYNC.st && SYNC.st.cloud_only) || {})[uid]) || 0;
}
function syncCloudOnlyTotal() {
  const uids = new Set([...Object.keys((SYNC.st && SYNC.st.cloud_only) || {}), ...Object.keys((SYNC.avail && SYNC.avail.roots) || {})]);
  let n = 0; for (const u of uids) n += syncCloudOnly(u);
  return n;
}
/** music folders in a cloud drive while sync is off (availability's unsynced_cloud): their names, none
 *  once "Got it" was said to this set of folders (a preference: it outlives the window) */
function syncUnsynced() {
  const av = SYNC.avail, ids = av && Array.isArray(av.unsynced_cloud) ? av.unsynced_cloud.filter(u => typeof u === 'string') : [];
  if (!ids.length || (SYNC.st && SYNC.st.enabled)) return [];
  if (typeof PREFS === 'object' && PREFS && PREFS.syncUnsyncedSeen === [...ids].sort().join(',')) return [];
  return ids.map(u => String((av.roots && av.roots[u] && av.roots[u].label) || '')).filter(Boolean);
}
function syncUnsyncedOk() {
  const av = SYNC.avail, ids = av && Array.isArray(av.unsynced_cloud) ? av.unsynced_cloud.filter(u => typeof u === 'string') : [];
  if (typeof setPref === 'function') setPref('syncUnsyncedSeen', [...ids].sort().join(','));
  syncPaint();
}
/** the cloud drive a collection folder is on: availability says it; else the cloud drives found on this computer; '' unknown */
function syncRootProvider(uid) {
  const a = SYNC.avail && SYNC.avail.roots && SYNC.avail.roots[uid];
  if (a && a.cloud && typeof a.cloud.provider === 'string' && a.cloud.provider) return a.cloud.provider;
  const r = ((DATA && DATA.collection && DATA.collection.roots) || []).find(x => x.uid === uid);
  const cands = (SYNC.det && SYNC.det.candidates) || [];
  if (!r) return '';
  const p = r.path.replace(/\\/g, '/').toLowerCase();
  const c = cands.filter(x => x.path && (p + '/').startsWith(x.path.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '') + '/')).sort((a, b) => b.path.length - a.path.length)[0];
  return c ? c.provider : '';
}
/** the drive of the folders with files only in the cloud, when they share one */
function syncMainProvider() {
  const uids = new Set(((DATA && DATA.collection && DATA.collection.roots) || []).map(r => r.uid).filter(Boolean));
  for (const u of Object.keys((SYNC.avail && SYNC.avail.roots) || {})) uids.add(u);   // the view's roots may come without uids
  const ps = new Set([...uids].filter(u => syncCloudOnly(u)).map(syncRootProvider));
  return ps.size === 1 ? [...ps][0] : '';
}
/** in a collection folder's row (Settings): files only in the cloud, another computer at work there */
function syncRootTags(r) {
  if (!r || !r.uid || SYNC.none) return '';
  return `<span class="sync-root-tags" data-sync-root="${esc(r.uid)}">${syncRootTagsInner(r.uid)}</span>`;
}
function syncRootTagsInner(uid) {
  const st = SYNC.st; if (!st || syncTour()) return '';
  let out = '';
  const n = syncCloudOnly(uid), u = String(uid).replace(/[^0-9A-Za-z_-]/g, '');   // a uid is hex: safe in the handler
  if (n) out += `<button type="button" class="tag tag-warn sync-tag" onclick="syncKeepHelp(syncRootProvider('${u}'))" title="${esc(t('sync.coll.cloudOnlyHint'))}">${icon('cloud')}<span class="tx">${esc(tn('sync.coll.cloudOnly', n))}</span></button>`;
  const l = (st.locks || []).find(x => x && x.root_uid === uid && !x.self);
  if (l) out += tag(t('sync.coll.locked', { machine: l.machine_name || t('sync.anotherComputer') }), 'info', 'lock', t('sync.coll.lockedHint', { machine: l.machine_name || t('sync.anotherComputer'), op: syncOpName(l.op) }));
  return out;
}
/** under the folders of the Collection card (Settings): synced folders not here, conflict copies */
function syncCollHtml() {
  if (SYNC.none) return '';
  return `<div class="sync-coll" data-sync-coll>${syncCollInner()}</div>`;
}
function syncCollInner() {
  const st = SYNC.st; if (!st || syncTour()) return '';
  const out = [];
  ((st.dormant && st.dormant.roots) || []).forEach((r, i) => {
    const h = r.hint || {};
    out.push(`<div class="st-path-row st-root-row sync-dormant">
        <div class="path" title="${esc(h.path || '')}">${icon('cloudOff')}<span>${esc(r.label || r.uid)}</span></div>
        <button type="button" class="btn btn-sm sync-map" onclick="syncMapRoot(${i})" title="${esc(t('sync.coll.chooseHint'))}">${icon('folder')}${esc(t('sync.coll.dormant'))}</button></div>`
      + (h.path ? `<p class="faint sync-hint">${th(h.cloud ? 'sync.coll.dormantCloud' : 'sync.coll.dormantHint', { machine: h.machine || t('sync.someComputer'), path: shortPath(h.path), provider: h.cloud ? syncProvName(h.cloud.provider) : '' })}</p>` : ''));
  });
  const files = Number(st.dormant && st.dormant.files) || 0;
  if (files) out.push(`<p class="faint sync-hint">${esc(tn('sync.coll.dormantFiles', files))}</p>`);
  // files only in the cloud for a view whose folder rows can't carry them (no root uids in it)
  const roots = (DATA && DATA.collection && DATA.collection.roots) || [];
  const cloud = roots.some(r => r.uid) ? 0 : syncCloudOnlyTotal();
  if (cloud) out.push(`<div class="sync-line">${icon('cloud')}<span>${esc(tn('sync.coll.cloudOnlyAll', cloud))}</span>${syncBtn('syncKeepHelp(syncMainProvider())', t('sync.coll.how'), { kind: 'ghost', ico: 'help' })}</div>`);
  const a = SYNC.audio || [];
  if (a.length) out.push(`<div class="sync-line">${icon('copy')}<span>${esc(tn('sync.coll.audio', a.length))}</span>${syncBtn('syncAudioReview()', t('sync.coll.audioReview'), { kind: 'ghost' })}</div>`);
  return out.join('');
}
/** "Not on this computer: choose folder": where a synced music folder is here */
async function syncMapRoot(i) {
  const r = ((SYNC.st && SYNC.st.dormant && SYNC.st.dormant.roots) || [])[i]; if (!r) return;
  const typed = () => typeof stTypePath === 'function' ? stTypePath({ title: t('sync.coll.mapTitle', { label: r.label || '' }), ph: t('sync.coll.mapPh'), next: t('sync.coll.mapGo') }) : null;
  let dir = null;
  if (DATA && DATA.can_pick) {
    try { const p = await api('/api/pick-folder', {}); dir = p && p.unsupported ? await typed() : p && p.path; }
    catch (e) { return toast(t('common.pickerFailed', { msg: errText(e) }), true); }
  } else dir = await typed();
  if (!dir) return;
  try {
    syncTake(await api('/api/sync/roots/map', { uid: r.uid, path: dir }));
    DATA = await api('/api/state');
    if (typeof COLL !== 'undefined') COLL = null;
    render();
    toast(t('sync.coll.mapped', { label: r.label || '', dir: shortPath(dir) }));
  } catch (e) { toast(t('sync.coll.mapFailed', { msg: errText(e, 'sync') }), true); }
}
/** on top of the Collection page (with the other sync notes): files only in the cloud, synced folders
 *  not here, conflict copies */
function syncCollPageInner() {
  const st = SYNC.st; if (!st || syncTour()) return '';
  const out = [];
  const un = syncUnsynced();
  if (un.length) out.push(noteHtml(tnh('sync.coll.unsynced', un.length, { name: un[0], names: I18N.list(un) }),
    syncBtn('syncSetup()', t('sync.coll.unsyncedSetUp'), { ico: 'cloud', kind: 'primary' }) + syncBtn('syncUnsyncedOk()', t('sync.coll.unsyncedOk')), 'amber', 'alert'));
  const n = syncCloudOnlyTotal();
  if (n) out.push(noteHtml(tnh('sync.coll.cloudOnlyNote', n), syncBtn('syncKeepHelp(syncMainProvider())', t('sync.coll.how'), { ico: 'help' }), 'amber', 'cloud'));
  const dorm = ((st.dormant && st.dormant.roots) || []).length;
  if (dorm) out.push(noteHtml(tnh('sync.coll.dormantNote', dorm), syncBtn("go('settings');setTimeout(()=>stJump('collection'),0)", t('sync.coll.toSettings'), { ico: 'settings' }), 'plain', 'cloudOff'));
  const a = SYNC.audio || [];
  if (a.length) out.push(noteHtml(tnh('sync.coll.audioNote', a.length), syncBtn('syncAudioReview()', t('sync.coll.audioReview'), { ico: 'copy' }), 'amber', 'copy'));
  return out.join('');
}
/** Settings or the Collection page came up: the status now, and how the collection's files are */
function syncPageShown() {
  if (SYNC.none || syncTour()) return;
  syncSoon(0);
  syncLoadExtras();
}
async function syncLoadExtras() {
  const now = Date.now();
  if (now - SYNC.extrasAt < 3000) return;
  SYNC.extrasAt = now;
  const get = p => fetch(p).then(r => r.ok ? r.json() : null).catch(() => null);
  const [av, au] = await Promise.all([get('/api/collection/availability'), get('/api/sync/audio-conflicts')]);
  if (av && av.roots && typeof av.roots === 'object') SYNC.avail = av;
  if (au && Array.isArray(au.items)) SYNC.audio = au.items;
  // the drives found here tell which one a folder with files only in the cloud is on (its help)
  if (!SYNC.det && syncCloudOnlyTotal()) { try { SYNC.det = await api('/api/sync/detect', {}); } catch {} }
  syncPaint();
  if (av && av.scanning) setTimeout(() => { if (PAGE === 'settings' || PAGE === 'collection') { SYNC.extrasAt = 0; syncLoadExtras(); } }, 3000);
}

/* ---------- conflict copies of music files (a cloud drive's, never deleted by DJ HQ on its own) ---------- */
/** a per-file error ({name, code?, vars?, text}) in the user's words, its file named once */
function syncFileErr(it) {
  if (!it || typeof it !== 'object') return errText(it, 'sync');
  const s = errText(it, 'sync');
  return it.name && !s.includes(it.name) ? t('err.fileLine', { name: it.name, msg: s }) : s;
}
/** the choices for a copy: with its original gone, it stays as it is or takes the original's name */
const syncAudioActs = x => x && x.original_exists === false ? ['keep_both', 'keep_copy'] : ['keep_both', 'keep_original', 'keep_copy'];
/** a file's size and time, "8.1 MB · 3 Dec 2026, 09:02" ('' when neither is known) */
const syncAudioFacts = (size, mtime) => [Number(size) > 0 ? I18N.bytes(size) : '', syncMs(mtime) ? I18N.dateTime(syncMs(mtime)) : ''].filter(Boolean).join(' · ');
function syncAudioBody(items, acts) {
  return `<div class="sync-audio">${items.map((x, i) => {
    const alone = x.original_exists === false, of = alone ? '' : syncAudioFacts(x.original_size, x.original_mtime), cf = syncAudioFacts(x.size, x.mtime);
    // why it counts as a conflict copy (its name), and whose it may be
    const why = [x.pattern && I18N.has('sync.audio.pattern.' + x.pattern) ? t('sync.audio.pattern.' + x.pattern) : '',
                 x.machine_hint ? t('sync.audio.from', { machine: x.machine_hint }) : ''].filter(Boolean).join(' · ');
    return `<div class="sync-audio-item">
      <div class="sync-audio-files">
        <div title="${esc(x.original || '')}">${icon('music')}<span class="faint">${esc(t('sync.audio.original'))}</span> <span class="${alone ? 'sync-audio-gone' : ''}">${esc(syncBase(x.original))}</span>${
          alone ? ` <span class="faint">(${esc(t('sync.audio.gone'))})</span>` : of ? ` <span class="faint sync-audio-facts">${esc(of)}</span>` : ''}</div>
        <div title="${esc(x.path || '')}">${icon('copy')}<span class="faint">${esc(t('sync.audio.copy'))}</span> ${esc(syncBase(x.path))}${cf ? ` <span class="faint sync-audio-facts">${esc(cf)}</span>` : ''}</div>
        ${why ? `<div class="faint sync-audio-why">${esc(why)}</div>` : ''}
      </div>
      <div class="seg" role="radiogroup" aria-label="${esc(syncBase(x.original || x.path))}">${syncAudioActs(x).map(a =>
        `<button type="button" role="radio" aria-checked="${acts[x.path] === a}" class="${acts[x.path] === a ? 'on' : ''}" data-i="${i}" data-act="${a}">${esc(t((alone ? 'sync.audio.alone.' : 'sync.audio.act.') + a))}</button>`).join('')}</div>
    </div>`;
  }).join('')}</div>`;
}
async function syncAudioReview() {
  if (SYNC.audDlg || syncTour()) return;
  let items;
  try { const r = await api('/api/sync/audio-conflicts'); items = Array.isArray(r && r.items) ? r.items : []; }
  catch (e) { return toast(t('common.error', { msg: errText(e, 'sync') }), true); }
  SYNC.audio = items; syncPaint();
  if (!items.length) return toast(t('sync.audio.none'));
  const acts = {};
  SYNC.audDlg = true;
  const ok = await dialog({
    title: esc(t('sync.audio.title')), sub: th('sync.audio.sub'), wide: true,
    body: syncAudioBody(items, acts),
    foot: `<span class="faint sync-count" data-k="count"></span><span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn-primary" data-a="ok" disabled>${icon('check')}${esc(t('sync.audio.apply'))}</button>`,
    open(dlg, done) {
      const okb = dlg.querySelector('[data-a=ok]'), count = dlg.querySelector('[data-k=count]');
      const upd = () => { const n = Object.keys(acts).length; okb.disabled = !n; count.textContent = t('sync.cf.chosen', { n: I18N.num(n), total: I18N.num(items.length) }); };
      dlg.querySelectorAll('[data-act]').forEach(b => {
        b.onclick = () => {
          const i = Number(b.getAttribute('data-i')); acts[items[i].path] = b.getAttribute('data-act');
          dlg.querySelectorAll(`[data-i="${i}"][data-act]`).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
          upd();
        };
      });
      okb.onclick = () => done(true);
      upd();
    },
  });
  SYNC.audDlg = false;
  if (!ok) return;
  await syncAudioApply(items.filter(x => acts[x.path]).map(x => ({ path: x.path, action: acts[x.path] })));
}
/** the choices on the conflict copies, applied: a word on what happened (with Undo), the lists read again */
async function syncAudioApply(list) {
  try {
    // {items: the copies left, report: {done, errors, error_items, undo}}: each choice is in the history, with Undo
    const r = await api('/api/sync/audio-conflicts/resolve', { items: list });
    if (r && Array.isArray(r.tracks)) DATA = r;   // an answer with the view in it
    if (r && Array.isArray(r.items)) SYNC.audio = r.items;
    const rep = (r && r.report) || {}, errs = Array.isArray(rep.error_items) ? rep.error_items : [];
    const done = Array.isArray(rep.done) ? rep.done.length : errs.length ? 0 : list.length;
    const undo = typeof undoAction === 'function' ? undoAction(rep.undo || []) : null;
    // Undo puts the files back as they were: the copies are listed again
    if (undo) { const run = undo.onclick; undo.onclick = async () => { await run(); SYNC.extrasAt = 0; await syncLoadExtras(); }; }
    if (errs.length) toast((done ? tn('sync.audio.done', done) + '. ' : '') + tn('sync.audio.someFailed', errs.length, { err: syncFileErr(errs[0]) }), true, 0, undo);
    else toast(tn('sync.audio.done', done), false, 0, undo);
  } catch (e) { toast(t('sync.audio.failed', { msg: errText(e, 'sync') }), true); }
  SYNC.extrasAt = 0;
  await syncLoadExtras();
  if (typeof COLL !== 'undefined' && COLL) { if (PAGE === 'collection') loadCollection({ quiet: true }); else COLL = null; }
  if (DATA) render();
}
