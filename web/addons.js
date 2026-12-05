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

function accessSettingsCard() {
  const a = APP.access;
  if (!a) return '';   // the headless server: no card
  const note = accessNote(a.note, a);
  let body;
  if (a.on) {
    const line = t('settings.access.unlocked', { n: a.keyNo || '?' }) + ' '
      + (a.checked ? t('settings.access.checked', { ago: accessAgo(a.checked) }) : '');
    // the key's computers, both numbers as the key service gave them
    const d = a.devices && Number.isInteger(a.devices.used) && Number.isInteger(a.devices.max) ? a.devices : null;
    body = `<div>${esc(line.trim())}</div>
       ${d ? `<div class="faint">${esc(tn('settings.access.devices', d.max, { used: I18N.num(d.used), max: I18N.num(d.max) }))}</div>` : ''}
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
         <button class="btn btn-sm" onclick="accessUnlock()">${icon('key')}${esc(t('settings.access.unlock'))}</button>
       </div>
       <div class="faint" id="st-access-msg">${esc(note)}</div>`;
  }
  return `<div class="card st-card">
    <div class="card-icon">${icon('key')}</div>
    <div class="st-body"><h3>${esc(t('settings.access.title'))}</h3>${a.on ? '' : `<p>${esc(t('settings.access.text'))}</p>`}${body}</div>
  </div>`;
}

/** the card again, from a fresh /api/app */
async function accessRefresh() {
  try { APP = await (await fetch('/api/app')).json(); } catch {}
  if (PAGE === 'settings') render();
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
    else if (r.problem === 'revoked' || r.problem === 'released') return location.reload();   // the card says why
    else if (r.result === 'updated') toast(t('settings.access.restartHint'));
    else if (r.ok) toast(t('settings.access.checkedNow'));
  } catch (e) { toast(errText(e), true); }
  await accessRefresh();
}
async function accessRemove() {
  try {
    const r = await api('/api/access/remove', {});
    if (r.released) toast(t('settings.access.removed'));
    else toast(t('settings.access.removedOffline'), true);
  } catch (e) { toast(errText(e), true); }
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
