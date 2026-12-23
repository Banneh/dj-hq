/* TIDAL, the page side: the login state, Settings > Integrations > TIDAL account, and "Choose from TIDAL…" in the
   Add a playlist dialog. The login itself lives in the app (src/tidalauth.ts, src/tidallogin.ts); this file asks it
   through /api/tidal/* and never sees a token. Nothing here shows unless APP.tidal (the desktop app).
   Contract: tdLoad() (boot), tdExpired() (a read said the login ended), tdSettingsCard() and tdPageShown()
   (pages/settings.js), tdChooseHtml(p) / tdChooseWire(root, p) / tdNeedsLogin(url) (pages/welcome.js). */

/** st: the last answer of /api/tidal/status ({state: none | connecting | connected | expired | unreadable, name?, kept});
 *  wait: a sign-in is open (one at a time); run: counts the sign-ins, so a Cancelled one is not waited for */
const TD = { st: null, wait: false, run: 0 };
const tdOn = () => !!APP.tidal;
const tdState = () => TD.wait ? 'connecting' : (TD.st && TD.st.state) || 'none';
const tdConnected = () => tdState() === 'connected';

/** the Settings page shows the card's state: draw it again */
const tdRedraw = () => { if (typeof PAGE !== 'undefined' && PAGE === 'settings') keepFocus(render); };

/** ask what the login is now (at the start, when Settings opens, after a read said it ended) */
async function tdLoad() {
  if (!tdOn()) return;
  try {
    const st = await api('/api/tidal/status', {});
    if (st && st.available === false) return;
    TD.st = st;
  } catch { return; }
  tdRedraw();
}
const tdPageShown = () => { tdLoad(); };
const tdExpired = () => { tdLoad(); };

/** the sign-in window; true when the account is connected after it. Errors are told in a toast. */
async function tdConnect() {
  if (!tdOn() || TD.wait) return false;
  const mine = ++TD.run;
  TD.wait = true; tdRedraw();
  let st = null, err = null;
  try { st = await api('/api/tidal/connect', {}); }
  catch (e) { err = e; }
  if (mine !== TD.run) return false;   // Cancel ended this one: the card was drawn then, nothing more to say
  if (err) toast(t('common.error', { msg: errText(err) }), true);
  TD.wait = false;
  if (st && st.available !== false) TD.st = st; else await tdLoad();
  tdRedraw();
  if (!tdConnected()) return false;
  toast(t('settings.tidal.on'));
  // a playlist whose last try failed for want of a login tries again now, not at the next interval
  if (DATA && DATA.active && libSource() === 'tidal') { const f = freshOf(DATA.active); if (f.err) { f.tried = 0; refreshPlaylist(); } }
  return true;
}
/** Cancel: the sign-in ends wherever it is (the window, or TIDAL's answers after it) and the card is as it was */
async function tdCancel() {
  TD.run++; TD.wait = false;   // the sign-in's own answer, when it comes, is no longer waited for
  try { const st = await api('/api/tidal/cancel', {}); if (st && st.available !== false) TD.st = st; } catch { /* the window is gone either way */ }
  tdRedraw();
}
async function tdDisconnect() {
  const ok = await uiConfirm({
    title: t('settings.tidal.ask.title'), body: `<p>${th('settings.tidal.ask.body')}</p>`,
    ok: t('settings.tidal.ask.ok'), icon: 'cloudOff',
  });
  if (!ok) return;
  try { TD.st = await api('/api/tidal/disconnect', {}); }
  catch (e) { return toast(t('common.error', { msg: errText(e) }), true); }
  tdRedraw();
  toast(t('settings.tidal.off'));
}

/* ---------- Settings: the TIDAL account card (no accent button: the page's one accent may be SoundCloud's) ---------- */
function tdSettingsCard() {
  if (!tdOn() || !TD.st) return '';
  const state = tdState(), kept = TD.st.kept !== false;
  const connect = `<button class="btn btn-sm" onclick="tdConnect()">${icon('listMusic')}${esc(t('settings.tidal.connect'))}</button>`;
  let text, controls;
  if (state === 'connected') {
    text = th('settings.tidal.textOn');
    controls = `<div class="st-account">${TD.st.name ? `<b>${esc(TD.st.name)}</b>` : ''}${tag(t('settings.account.connected'), 'ok', 'check')}</div>
      ${kept ? '' : `<div class="st-account faint">${esc(t('settings.tidal.session'))}</div>`}
      <button class="btn btn-sm" onclick="tdDisconnect()">${icon('cloudOff')}${esc(t('settings.tidal.disconnect'))}</button>`;
  } else if (state === 'connecting') {
    text = th('settings.tidal.text');
    controls = `<div class="st-account">${spin(t('settings.tidal.connecting'))}</div>
      <button class="btn btn-sm" onclick="tdCancel()">${esc(t('common.cancel'))}</button>`;
  } else {
    text = th(state === 'expired' ? 'settings.tidal.expired' : state === 'unreadable' ? 'settings.tidal.unreadable' : 'settings.tidal.text');
    controls = connect;
  }
  return stCard('listMusic', 'blue', esc(t('settings.tidal.title')), text, controls);
}

/* ---------- the Add a playlist dialog: Choose from TIDAL… ---------- */
/** the button and the line "Chosen: …" under the link field (inside its .field) */
function tdChooseHtml(p) {
  if (!tdOn()) return '';
  return `<div><button type="button" class="btn btn-sm" id="${p}-td">${icon('listMusic')}${esc(t('welcome.tidal.choose'))}</button></div>
      <div class="hint" id="${p}-td-picked" hidden></div>`;
}
function tdChooseWire(root, p) {
  const b = root.querySelector(`#${p}-td`), url = root.querySelector(`#${p}-url`), picked = root.querySelector(`#${p}-td-picked`);
  if (!b) return;
  // typing in the field is a new choice: the name of the earlier one no longer stands
  url.addEventListener('input', () => { picked.hidden = true; });
  let busy = false;
  b.onclick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (!tdConnected()) {   // sign in first, then go on; the button waits, disabled, only while the sign-in window is open
        b.disabled = true;
        const ok = await tdConnect();
        b.disabled = false;
        if (!ok) { if (b.isConnected) b.focus(); return; }
      }
      // the picker is opened from an enabled, focused button: the dialog gives the focus back to it when it is cancelled
      b.focus();
      const r = await tdPicker();
      if (!r) return;
      url.value = r.url; wlClear(root, p, 'url');
      picked.textContent = t('welcome.tidal.picked', { name: r.name }); picked.hidden = false;
      url.focus();
    } finally { busy = false; b.disabled = false; }
  };
}
/** a TIDAL link can't be read without a login: the text for under the field, or '' when it can (or isn't TIDAL's) */
function tdNeedsLogin(url) {
  if (!tdOn() || !wlLooksLikeTidal(url) || tdConnected()) return '';
  return errText({ code: tdState() === 'expired' ? 'td_expired' : 'td_sign_in' });
}

/** the playlists of the connected account in a dialog over the Add dialog; {url, name} of the one chosen, or null */
function tdPicker() {
  return dialog({
    title: th('welcome.tidal.title'),
    body: `<div class="search" style="width:100%"><span>${icon('search')}</span><input id="td-q" type="search" placeholder="${esc(t('welcome.tidal.filter'))}" aria-label="${esc(t('welcome.tidal.filter'))}" spellcheck="false" autocomplete="off"></div>
           <div class="optlist" id="td-list" style="margin-top: var(--sp-3)"><div class="empty ex-wait">${spin(t('welcome.tidal.loading'))}</div></div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>`,
    open(dlg, done) {
      const list = dlg.querySelector('#td-list'), q = dlg.querySelector('#td-q');
      let rows = [];
      let ready = false;   // the list is there: only then does typing filter it (while it loads or after it failed, the message stays)
      const paint = () => {
        if (!ready) return;
        const f = q.value.trim().toLowerCase();
        const shown = rows.filter(r => !f || r.name.toLowerCase().includes(f));
        list.innerHTML = shown.map(r => `<button type="button" class="opt${r.known ? ' taken' : ''}" data-i="${r.i}">${icon('listMusic', 'lead')}
            <span class="opt-main"><span class="fn" title="${esc(r.name)}">${esc(r.name)}</span>
            <span class="fi">${r.kind ? tag(t('welcome.tidal.' + r.kind), '') : ''}${r.known ? tag(t('welcome.tidal.known'), 'warn', 'link') : ''}</span></span>
            <span class="dur">${esc(I18N.num(r.count))}</span></button>`).join('')
          || emptyHtml({ ico: 'search', title: th('welcome.tidal.none') });
        list.querySelectorAll('.opt').forEach(b => b.onclick = () => { const r = rows[+b.dataset.i]; done({ url: r.url, name: r.name }); });
      };
      q.oninput = paint;
      q.onkeydown = e => { if (e.key === 'Enter') { const b = list.querySelector('.opt'); if (b) { e.preventDefault(); b.click(); } } };
      q.focus();
      api('/api/tidal/lists', {}).then(r => {
        if (r && r.available === false) throw { code: 'td_unavailable' };
        const own = (r.playlists || []).filter(x => x.own), saved = (r.playlists || []).filter(x => !x.own);
        rows = [
          { name: t('welcome.tidal.collection'), url: r.collection.url, count: r.collection.count, known: r.collection.known, kind: '' },
          ...own.map(x => ({ ...x, kind: 'own' })), ...saved.map(x => ({ ...x, kind: 'saved' })),
        ].map((x, i) => ({ ...x, i }));
        ready = true;
        paint();
      }).catch(e => {
        list.innerHTML = `<div class="wl-err">${wlErrHtml(errText(e))}</div>`;
        if (e && (e.code === 'td_expired' || e.code === 'td_sign_in')) tdLoad();   // the login is not what the card says
      });
    },
  });
}
