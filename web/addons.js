/* Addons: the page side of the addon loader.
   The app itself names nothing. An addon that is loaded (see src/addons.ts) brings its own ui.js,
   which registers here: Settings cards, a tool on a page, a label next to a Free DL button. The
   server hands the files out under /addons/<id>/ui.js and ui.css, from memory, never cached. */

window.addonUI = {
  /** a Settings card in group 'collection' or 'integrations'; `onShow` runs after it is drawn */
  settingsCard(group, html, onShow) {
    CARDS.push({ group, html, onShow });
  },
  /** extra controls in the tools row of a page ('missing') */
  pageTool(page, html) {
    TOOLS.push({ page, html });
  },
  /** a label next to a Free DL button: fn(link) → html or null */
  linkBadge(fn) {
    BADGES.push(fn);
  },
};
const CARDS = [], TOOLS = [], BADGES = [];

/** the cards of one group, as html; their onShow callbacks run once the page is drawn */
function addonCards(group) {
  const mine = CARDS.filter(c => c.group === group);
  if (!mine.length) return '';
  setTimeout(() => { for (const c of mine) { try { c.onShow && c.onShow(); } catch (e) { console.error(e); } } }, 0);
  return mine.map(c => c.html).join('');
}
/** the tools of a page, appended to the row the page already drew */
function addonPageTool(page) {
  const el = document.getElementById('ph-tools');
  if (!el) return;
  const html = TOOLS.filter(t => t.page === page).map(t => t.html).join('');
  if (!html) return;
  el.insertAdjacentHTML('beforeend', html);
  el.hidden = false;
}
/** the label an addon wants next to this link, or '' */
function addonLinkBadge(l) {
  for (const fn of BADGES) { try { const h = fn(l); if (h) return h; } catch (e) { console.error(e); } }
  return '';
}

/* ---------- the Access key card (the last card of Settings, under About) ---------- */

/** "3 hours ago" in the page's language */
function accessAgo(ms) {
  const s = Math.round((ms - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(I18N.locale || I18N.lang || 'en', { numeric: 'auto' });
  const a = Math.abs(s);
  if (a < 60) return rtf.format(0, 'second');
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
/** the card's message for a state code; '' when there is none */
function accessNote(code, a) {
  if (!code) return '';
  const k = { bad_format: 'badFormat', not_accepted: 'notAccepted', device_limit: 'deviceLimit', in_use: 'inUse', too_many: 'tooMany', refused: 'refused', offline: 'offline',
              lapsed: 'lapsed', revoked: 'revoked', released: 'released', update_app: 'updateApp', bad_build: 'badBuild',
              crashed: 'crashed', unavailable: 'unavailable' }[code] || 'notAccepted';
  return t('settings.access.' + k, { since: a && a.checked ? I18N.date(a.checked) : '' });
}

/* the key's computers on the card: asked for when Settings shows, filled into one element of the
   card (a render() would clear what is being typed into other Settings fields) */
let ACCESS_DEVICES = null;       // the last answer of /api/access/devices; null before the first
let ACCESS_DEVICES_SEQ = 0;      // the newest request: an older answer is dropped
let ACCESS_DEACTIVATING = '';    // the id of the computer being deactivated
/** what a computer is called by: the first characters of its id */
const accessCode = id => String(id).slice(0, 6);

/** the count, both numbers as the key service gave them, then the list or why there is none */
function accessDevicesHtml(a) {
  const d = a.devices && Number.isInteger(a.devices.used) && Number.isInteger(a.devices.max) ? a.devices : null;
  const count = d ? `<div class="faint">${esc(tn('settings.access.devices', d.max, { used: I18N.num(d.used), max: I18N.num(d.max) }))}</div>` : '';
  const r = ACCESS_DEVICES;
  if (!r) return count + `<div class="faint">${esc(t('settings.access.devLoading'))}</div>`;
  if (r.ok) return count + accessDevicesList(r.computers);
  if (r.problem === 'unsupported' || r.problem === 'unavailable') return count;
  return count + `<div class="faint">${esc(t('settings.access.devFailed'))}</div>`;
}
function accessDevicesList(list) {
  const rows = list.map(c => {
    const code = accessCode(c.id);
    const facts = [
      t('settings.access.devAdded', { date: I18N.dateTime(c.boundAt * 1000) }),
      // never in the future, whatever the two clocks say
      c.lastSeen != null ? t('settings.access.devSeen', { ago: accessAgo(Math.min(c.lastSeen * 1000, Date.now())) }) : '',
      c.app ? t('settings.access.devApp', { version: c.app }) : '',
      c.stale ? t('settings.access.devStale') : '',
    ].filter(Boolean).join(' ');
    return `<li class="st-dev">
      <div><b>${esc(t(c.current ? 'settings.access.devThis' : 'settings.access.devOther'))}</b> <span class="tag-mono">${esc(code)}</span>
        <div class="faint">${esc(facts)}</div></div>
      ${c.current ? '' : `<button class="btn btn-sm" aria-label="${esc(t('settings.access.deactivateLabel', { code }))}" onclick="accessDeactivate('${esc(c.id)}')"${ACCESS_DEACTIVATING ? ' disabled' : ''}>${esc(t('settings.access.deactivate'))}</button>`}
    </li>`;
  }).join('');
  return `<ul class="st-devs" aria-label="${esc(t('settings.access.devList'))}">${rows}</ul>`
    + (list.length > 1 ? `<div class="faint">${esc(t('settings.access.devHint'))}</div>` : '');
}
function accessDevicesPaint() {
  const el = document.getElementById('st-access-devices');
  if (!el || !(APP.access && APP.access.on)) return;
  const act = document.activeElement, loc = el.contains(act) ? layerLoc(act) : null;
  el.innerHTML = accessDevicesHtml(APP.access);
  if (loc) { const b = relocate(act, loc); if (b) b.focus({ preventScroll: true }); }
}
async function accessDevicesLoad() {
  if (!(APP.access && APP.access.on)) return;   // no key here: nothing goes to the key service
  const seq = ++ACCESS_DEVICES_SEQ;
  let r;
  try { r = await api('/api/access/devices', {}); } catch { r = { ok: false, problem: 'offline' }; }
  if (seq !== ACCESS_DEVICES_SEQ) return;
  if (r.problem === 'revoked' || r.problem === 'released') return accessTurnedOff();
  if (r.problem === 'unavailable') {
    // no key to ask with: the check after the start may have deleted a key turned off elsewhere
    // since the page read /api/app. A key the user removed leaves no such note.
    let a = null;
    try { a = (await (await fetch('/api/app')).json()).access; } catch {}
    if (seq !== ACCESS_DEVICES_SEQ) return;
    if (a && !a.on && (a.note === 'revoked' || a.note === 'released')) return accessTurnedOff();
  }
  ACCESS_DEVICES = r;
  if (r.devices && APP.access) APP.access.devices = r.devices;
  accessDevicesPaint();
}
/** Free the place of another computer of the key; asked first, nothing can undo it. */
async function accessDeactivate(id) {
  if (ACCESS_DEACTIVATING) return;
  const code = accessCode(id);
  if (!await uiConfirm({ title: t('settings.access.deactivateAsk', { code }), body: '<p>' + th('settings.access.deactivateText') + '</p>',
    ok: t('settings.access.deactivate'), danger: 'solid', safe: true })) return;
  ACCESS_DEACTIVATING = id;
  accessDevicesPaint();
  let r;
  try { r = await api('/api/access/deactivate', { id }); }
  catch { r = { ok: false, problem: 'offline' }; }
  finally { ACCESS_DEACTIVATING = ''; }
  if (r.ok) toast(t('settings.access.deactivated', { code }));
  else if (r.problem === 'offline') toast(t('settings.access.offline'), true);
  else if (r.problem === 'revoked' || r.problem === 'released') return accessTurnedOff();
  else toast(t('settings.access.refused'), true);
  await accessDevicesLoad();
  // the pressed button was drawn anew while disabled, or its row is gone: the keyboard goes on from the card
  if (PAGE === 'settings' && !topOverlay() && document.activeElement === document.body) {
    const check = document.querySelector('[onclick^="accessCheckNow"]');
    if (check) check.focus({ preventScroll: true });
  }
}

function accessSettingsCard() {
  const a = APP.access;
  if (!a) return '';   // the headless server: no card
  const note = accessNote(a.note, a);
  let body;
  if (a.on) {
    const line = t('settings.access.unlocked', { n: a.keyNo || '?' }) + ' '
      + (a.checked ? t('settings.access.checked', { ago: accessAgo(a.checked) }) : '');
    body = `<div>${esc(line.trim())}</div>
       <div id="st-access-devices">${accessDevicesHtml(a)}</div>
       ${a.build ? `<div class="faint">${esc(t('settings.access.build', { n: a.build }))}</div>` : ''}
       ${note ? `<div class="faint">${esc(note)}</div>` : ''}
       ${a.restart ? `<div class="faint">${esc(t('settings.access.restartHint'))}</div>` : ''}
       <div class="faint">${esc(t('settings.access.removeHint'))}</div>
       <div class="st-controls">
         ${a.restart ? `<button class="btn btn-sm" onclick="accessRestart()">${icon('refresh')}${esc(t('settings.access.restart'))}</button>` : ''}
         <button class="btn btn-sm" onclick="accessCheckNow(this)">${icon('refresh')}${esc(t('settings.access.check'))}</button>
         <button class="btn btn-sm" onclick="accessRemove()">${icon('trash')}${esc(t('settings.access.remove'))}</button>
       </div>`;
  } else {
    body = `<div class="fieldrow">
         <input class="input" id="st-access" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" spellcheck="false" autocomplete="off" onkeydown="if(event.key==='Enter')accessUnlock()">
         <button class="btn" onclick="accessUnlock()">${icon('key')}${esc(t('settings.access.unlock'))}</button>
       </div>
       <div class="faint" id="st-access-msg">${esc(note)}</div>`;
  }
  return `<div class="card st-card">
    <div class="st-body"><h4>${esc(t('settings.access.title'))}</h4>${a.on ? '' : `<p>${esc(t('settings.access.text'))}</p>`}${body}</div>
  </div>`;
}

/** set before the reload of accessTurnedOff, read once by the start after it */
const ACCESS_OFF_FLAG = 'djhq.accessOff';
/** set by accessRemove before its reload: what its toast still has to say */
const ACCESS_SAID = 'djhq.accessSaid';
/** The key service turned the key off here, and what the key loaded is stopped by now. On Settings a
 *  reload drops its page side too and the start after it says why (accessOffShow). On any other page
 *  nothing jumps and a playing track goes on: what the key registered is forgotten, so nothing draws
 *  it again, and /api/app is read again. */
async function accessTurnedOff() {
  if (PAGE !== 'settings') {
    CARDS.length = TOOLS.length = BADGES.length = 0;
    return accessRefresh();
  }
  try { sessionStorage.setItem(ACCESS_OFF_FLAG, '1'); } catch { /* no toast then; the card still says why */ }
  location.reload();
}
/** The start after that reload, or after Remove's: Settings again, with what happened. */
function accessOffShow() {
  let off, said;
  try {
    off = sessionStorage.getItem(ACCESS_OFF_FLAG);
    said = JSON.parse(sessionStorage.getItem(ACCESS_SAID));
    sessionStorage.removeItem(ACCESS_OFF_FLAG);
    sessionStorage.removeItem(ACCESS_SAID);
  } catch { return; }
  if (said) { go('settings'); return toast(said.msg, said.err); }
  if (!off) return;
  const a = APP.access;
  if (!a || a.on || !a.note) return;
  go('settings');
  toast(accessNote(a.note, a), true);
}

/** the card again, from a fresh /api/app; on Settings the key's computers are asked for again */
async function accessRefresh() {
  try { APP = await (await fetch('/api/app')).json(); } catch {}
  if (PAGE === 'settings') { render(); accessDevicesLoad(); }
}
/** Paste a key: the main process checks it and loads the build; then the page reloads for its UI. */
async function accessUnlock() {
  const el = $('#st-access'), msg = $('#st-access-msg');
  const key = (el && el.value || '').trim();
  if (!key) return;
  if (msg) msg.textContent = t('settings.access.checking');
  try {
    const r = await api('/api/access/unlock', { key });
    if (r.ok || r.kept) return location.reload();
    await accessRefresh();
    const m = $('#st-access-msg');
    if (m) m.textContent = accessNote(r.problem || 'not_accepted');
    const f = $('#st-access'); if (f) f.value = key;
  } catch (e) {
    if (msg) msg.textContent = errText(e);
  }
}
async function accessCheckNow(btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/access/check', {});
    if (r.problem === 'offline') toast(t('settings.access.offline'), true);
    else if (r.problem === 'revoked' || r.problem === 'released') return accessTurnedOff();
    else if (r.result === 'updated') toast(t('settings.access.restartHint'));
    else if (r.ok) toast(t('settings.access.checkedNow'));
  } catch (e) { toast(errText(e), true); }
  await accessRefresh();
}
async function accessRemove() {
  if (!await uiConfirm({ title: t('settings.access.removeAsk'), body: `<p>${esc(t('settings.access.removeText'))}</p>`,
    ok: t('settings.access.remove'), danger: 'solid', safe: true, icon: 'trash' })) return;
  let said;
  try {
    const r = await api('/api/access/remove', {});
    said = r.released ? { msg: t('settings.access.removed') } : { msg: t('settings.access.removedOffline'), err: true };
  } catch (e) { said = { msg: errText(e), err: true }; }
  try { sessionStorage.setItem(ACCESS_SAID, JSON.stringify(said)); } catch { /* no toast after the reload */ }
  // the addon is gone: a reload drops its page side too
  location.reload();
}
async function accessRestart() {
  try { await api('/api/access/restart', {}); } catch (e) { toast(errText(e), true); }
}

/** Load the ui of every addon the main process has running: its css, then its script. */
async function loadAddonUI() {
  const ids = APP.addons || [];
  if (!ids.length) return;
  for (const id of ids) {
    await new Promise(done => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `/addons/${encodeURIComponent(id)}/ui.css`;
      link.onload = link.onerror = done;
      document.head.appendChild(link);
    });
    await new Promise(done => {
      const s = document.createElement('script');
      s.src = `/addons/${encodeURIComponent(id)}/ui.js`;
      s.onload = s.onerror = done;
      document.head.appendChild(s);
    });
  }
}
