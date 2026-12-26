/* Page: Settings — library (its folders, subfolder scanning, its SoundCloud link, a new main
   folder), downloads folder + auto-move, AIFF instead of WAV (the setting, converting the WAVs there
   and updating a rekordbox export), refresh interval, appearance, backups,
   moving or backing up the setup (export / import, built in pages/config.js) and about. Reads DATA.settings /
   DATA.backup_bytes, writes through POST /api/settings; folder and link changes go through
   POST /api/library. */

/* refresh intervals in minutes; texts under settings.interval.label.<minutes> / .saved.<minutes> */
const ST_BC_DAYS = [1, 3, 7, 14, 30, 0];
const ST_INTERVALS = [5, 15, 30, 60, 120];

function stBytes(n) { return I18N.bytes(n); }

/* one setting, a row of its group's form: its name, what it does or changes right under it, then its
   controls on the same left edge. No icon: the first two arguments (an icon name and a tone) are kept
   for the callers in other files and draw nothing. stTocSubs gives the card its ids, its name (the
   heading) and its description (the first sentence) for assistive tech */
function stCard(_ico, _tone, title, text, controls) {
  return `<div class="card st-card">
    <div class="st-body"><h4>${title}</h4>${text ? `<p>${text}</p>` : ''}${controls ? `<div class="st-controls">${controls}</div>` : ''}</div>
  </div>`;
}

PAGES.settings = {
  title: () => t('settings.title'),
  sub: () => th('settings.sub'),
  search: false,
  tools: () => stTocHtml(' st-toc-row'),   // the segments under the heading, below 1100 px (css)
  body: () => {
    const S = DATA.settings || {};
    const lib = (DATA.libraries || []).find(l => l.id === DATA.active) || {};
    const libName = esc(lib.name || DATA.playlist || t('settings.lib.fallbackName'));
    const isLikes = /\/likes\/?$/.test(DATA.playlist_url || '');

    const collection = stCollectionCard();
    const playlist = stCard('listMusic', '', th('settings.pl.title', { name: I18N.raw(`<span class="st-name">${libName}</span>`) }),
      th(isLikes ? 'settings.pl.textLikes' : 'settings.pl.text'),
      stPlaylistControls(lib, isLikes));

    const inboxShown = esc(shortPath(S.inbox_dir || S.inbox_default || '~/Downloads'));
    const downloads = stCard('inbox', 'blue', esc(t('settings.inbox.title')),
      th('settings.inbox.text'),
      `<div class="st-path-row">
         <div class="path" title="${esc(S.inbox_dir || '')}">${icon('folder')}<span>${inboxShown}</span>${S.inbox_custom ? '' : tag(t('common.defaultTag'), 'outline')}</div>
         ${S.inbox_custom ? `<button class="btn btn-sm" onclick="stResetInbox()" title="${esc(t('settings.inbox.resetHint', { dir: shortPath(S.inbox_default || '~/Downloads') }))}">${icon('undo')}${esc(t('settings.inbox.reset'))}</button>` : ''}
       </div>
       <div class="fieldrow st-inboxrow">
         <input class="input" id="st-inbox" placeholder="${esc(t('settings.inbox.folderPh'))}" spellcheck="false" autocomplete="off" onkeydown="if(event.key==='Enter')stSaveInbox()">
         ${DATA.can_pick ? `<button class="btn" onclick="stBrowseInbox()">${icon('folder')}${esc(t('common.browse'))}</button>` : ''}
         <button class="btn" onclick="stSaveInbox()">${icon('check')}${esc(t('common.save'))}</button>
       </div>
       <label class="st-switch">
         <input type="checkbox" id="st-auto" ${S.auto_move ? 'checked' : ''} onchange="stToggleAuto(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('common.autoMove'))}</b>
           <span>${th('settings.inbox.autoMoveHint')}</span></span>
       </label>`);

    // the addon's own cards, in the groups it asks for
    const addonCollection = typeof addonCards === 'function' ? addonCards('collection') : '';
    const addonIntegrations = typeof addonCards === 'function' ? addonCards('integrations') : '';
    // the Access key: the last card of all, under About (web/addons.js)
    const accessCard = typeof accessSettingsCard === 'function' ? accessSettingsCard() : '';

    const A = DATA.aiff || { on: !!S.aiff_auto, wav: 0, todo: 0 };
    const aiff = stCard('swap', 'green', esc(t('settings.conv.title')), th('settings.conv.text'),
      `<div class="st-rules">${stRuleRows(S)}</div>
       <div class="st-path-row st-wide st-rule st-rule-orig"><span>${esc(t('settings.conv.originals'))}</span>
         <div class="select-wrap st-select"><select id="st-originals" aria-label="${esc(t('settings.conv.originals'))}" onchange="stOriginals(this)" ${ST_AIFF ? 'disabled' : ''}>${
           ['keep', 'trash', 'delete'].filter(v => v !== 'trash' || S.can_trash || S.originals === 'trash').map(v => `<option value="${v}"${(S.originals || 'keep') === v ? ' selected' : ''}>${esc(t('settings.conv.orig.' + v))}</option>`).join('')}</select></div>
         <span class="faint" id="st-orig-status" role="status"></span></div>${DATA.sync ? `
       <div class="st-path-row st-wide"><span class="faint" id="st-orig-local">${esc(t('settings.conv.origLocal'))}</span></div>` : ''}
       <div class="st-path-row st-wide"><span class="faint">${esc(t('settings.conv.origHint'))}</span></div>
       ${scopeAll() && !ST_AIFF ? `<div class="st-path-row st-wide"><span class="faint">${esc(t('settings.aiff.pickOnPrepare'))}</span></div>`
         : `<div class="st-path-row st-wide"><span class="faint" id="st-aiff-count">${esc(A.todo ? tn('settings.conv.todo', A.todo) : t('settings.conv.todoNone'))}</span></div>
       <button class="btn btn-sm" id="st-aiff-convert" onclick="stAiffConvert()" ${A.todo && !ST_AIFF && !ST_AIFF_ASKING ? '' : 'disabled'}>${ST_AIFF ? spin(stAiffText()) : icon('swap') + esc(t('settings.conv.apply'))}</button>${
         ST_AIFF ? `<button class="btn btn-sm" id="st-aiff-stop" onclick="ppStop()" ${stAiffStopping() || !ST_AIFF.run ? 'disabled' : ''}>${esc(t('prepare.ops.stop'))}</button>` : ''}`}
       <button class="btn btn-sm" id="st-aiff-rb" onclick="stAiffRekordbox()" title="${esc(t('settings.aiff.rekordboxHint'))}" ${ST_RB_BUSY ? 'disabled' : ''}>${ST_RB_BUSY === 'working' ? spin(t('settings.aiff.rb.working')) : icon('upload') + esc(t('settings.aiff.rekordbox'))}</button>`);

    const keys = stCard('key', '', esc(t('settings.keys.title')),
      th('settings.keys.text'),
      `<div class="st-path-row st-wide"><span>${esc(t('settings.keys.format'))}</span>
         <div class="select-wrap st-select"><select id="st-keyfmt" aria-label="${esc(t('settings.keys.format'))}" onchange="stSave({ key_format: this.value }, t('settings.keys.saved'))">${
           ['camelot', 'musical', 'openkey'].map(v => `<option value="${v}"${(S.key_format || 'camelot') === v ? ' selected' : ''}>${esc(t('settings.keys.formats.' + v))}</option>`).join('')}</select></div></div>
       <div class="st-path-row st-wide"><span>${esc(t('settings.keys.names'))}</span>
         <div class="select-wrap st-select"><select id="st-keynames" aria-label="${esc(t('settings.keys.names'))}" onchange="stSave({ key_names: this.value }, t('settings.keys.saved')).then(() => { if (typeof KEYS !== 'undefined' && KEYS) KEYS.names = this.value; })">${
           ['pl', 'us', 'hybrid', 'both'].map(v => `<option value="${v}"${(S.key_names || (I18N.lang === 'pl' ? 'pl' : 'us')) === v ? ' selected' : ''}>${esc(t('settings.keys.nameOpts.' + v))}</option>`).join('')}</select></div></div>
       <div class="st-path-row st-wide"><span>${esc(t('keys.wstyle.label'))}</span>
         <div class="select-wrap st-select"><select id="st-wstyle" aria-label="${esc(t('keys.wstyle.label'))}" onchange="stSave({ wave_style: this.value }, t('settings.keys.saved')).then(() => { if (typeof KP !== 'undefined') KP.wstyle = this.value; })">${
           ['3band', 'rgb', 'blue'].map(v => `<option value="${v}"${(S.wave_style || '3band') === v ? ' selected' : ''}>${esc(t('keys.wstyle.' + v))}</option>`).join('')}</select></div></div>
       <label class="st-switch">
         <input type="checkbox" id="st-barmarks" ${S.bar_marks !== false ? 'checked' : ''} onchange="stSave({ bar_marks: this.checked }, t('settings.keys.saved'))">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.keys.barMarks'))}</b><span>${esc(t('settings.keys.barMarksHint'))}</span></span>
       </label>
       <div class="st-path-row st-wide"><span>${esc(t('settings.keys.barPhrase'))}</span>
         <div class="select-wrap st-select"><select id="st-barphrase" aria-label="${esc(t('settings.keys.barPhrase'))}"${S.bar_marks === false ? ' disabled' : ''} onchange="stSave({ bar_phrase: Number(this.value) }, t('settings.keys.saved'))">${
           [0, 4, 8, 16, 32].map(v => `<option value="${v}"${(S.bar_phrase ?? 8) === v ? ' selected' : ''}>${esc(t('settings.keys.barPhraseOpts.' + v))}</option>`).join('')}</select></div></div>
       <label class="st-switch">
         <input type="checkbox" id="st-ground" ${S.grid_round !== false ? 'checked' : ''} onchange="stToggleRound(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.keys.round'))}</b><span>${esc(t('settings.keys.roundHint'))}</span></span>
       </label>`);
    const cueCard = stCard('pin', 'amber', esc(t('settings.keys.cuesTitle')), th('settings.keys.cuesText'),
      `<label class="st-switch">
         <input type="checkbox" id="st-cueauto" ${S.cue_autosave ? 'checked' : ''} onchange="stCueAuto(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.keys.autosave'))}</b><span>${esc(t('settings.keys.autosaveHint'))}</span></span>
       </label>
       <label class="st-switch">
         <input type="checkbox" id="st-cuesuggest" ${S.cue_suggest ? 'checked' : ''} onchange="stCueSuggest(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.keys.suggest'))}</b><span>${esc(t('settings.keys.suggestHint'))}</span></span>
       </label>
       <div class="st-path-row st-wide"><span>${esc(t('settings.keys.cueView'))}</span>
         <div class="select-wrap st-select"><select id="st-cueview" aria-label="${esc(t('settings.keys.cueView'))}" onchange="stSave({ cue_view: this.value }, t('settings.keys.saved'))">${
           ['color', 'classic'].map(v => `<option value="${v}"${(S.cue_view || 'color') === v ? ' selected' : ''}>${esc(t('keys.cue.view.' + v))}</option>`).join('')}</select></div></div>
       <div class="st-path-row st-wide"><span>${esc(t('settings.keys.cueColors'))}</span>
         <span class="st-cuecols">${(S.cue_colors || ['#ff376f', '#45acdb', '#7dc13d', '#aa72ff', '#30d26e', '#e0641b', '#305aff', '#c3af04']).map((c, i) =>
           `<label title="${'ABCDEFGH'[i]}"><input type="color" value="${esc(c)}" data-i="${i}" onchange="stCueColor()"><b>${'ABCDEFGH'[i]}</b></label>`).join('')}
           <button class="btn btn-sm btn-ghost" onclick="stCueColor(true)">${esc(t('settings.keys.cueColorsReset'))}</button></span></div>
       ${typeof ctplHtml === 'function' ? ctplHtml(S) : ''}`);

    const refresh = stCard('refresh', '', esc(t('settings.refresh.title')),
      th('settings.refresh.text'),
      `<div class="select-wrap st-select"><select id="st-interval" aria-label="${esc(t('settings.refresh.label'))}" onchange="stSetInterval(this.value)">${
        ST_INTERVALS.map(v => `<option value="${v}"${(S.refresh_min || 15) === v ? ' selected' : ''}>${esc(t('settings.interval.label.' + v))}</option>`).join('')}</select></div>`);

    const appearance = stCard('sun', 'amber', esc(t('common.theme.title')), th('common.theme.text'),
      `${paletteCardsHtml()}
       <div class="seg" role="radiogroup" aria-label="${esc(t('common.theme.title'))}">
         <button class="${THEME === 'system' ? 'on' : ''}" onclick="stTheme('system')">${icon('monitor')}${esc(t('common.theme.system'))}</button>
         <button class="${THEME === 'light' ? 'on' : ''}" onclick="stTheme('light')">${icon('sun')}${esc(t('common.theme.light'))}</button>
         <button class="${THEME === 'dark' ? 'on' : ''}" onclick="stTheme('dark')">${icon('moon')}${esc(t('common.theme.dark'))}</button>
       </div>`);

    /* ---- language (core i18n block: keep it as it is) ---- */
    const langBtn = (v, label) => `<button role="radio" aria-checked="${I18N.pref === v}" class="${I18N.pref === v ? 'on' : ''}" onclick="stLang('${v}')">${esc(label)}</button>`;
    const language = stCard('languages', 'blue', esc(t('common.lang.title')), th('settings.lang.text'),
      `<div class="seg" role="radiogroup" aria-label="${esc(t('common.lang.title'))}">
         ${langBtn('auto', t('common.lang.auto'))}${langBtn('en', t('common.lang.en'))}${langBtn('pl', t('common.lang.pl'))}
       </div>${I18N.pref === 'auto' ? `<span class="faint">${esc(t('settings.lang.autoNow', { lang: t('settings.lang.name.' + I18N.lang) }))}</span>` : ''}`);
    /* ---- end of the language block ---- */

    // the switch for everything that talks to SoundCloud (the desktop app only)
    const sc = integration('soundcloud');
    const soundcloud = !sc.available() ? '' : stCard('cloud', 'blue', esc(t('settings.sc.title')), th('settings.sc.text'),
      `<label class="st-switch">
         <input type="checkbox" id="st-sc" ${sc.on() ? 'checked' : ''} onchange="stToggleSc(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.sc.on'))}</b>${DATA.sync ? `<span>${esc(t('settings.sc.synced'))}</span>` : ''}</span>
       </label>`);

    const account = !sc.on() ? '' : stCard('cloud', 'blue', esc(t('settings.account.title')),
      SC.signed_in && SC.me
        ? th(SC.can && SC.can.likes ? 'settings.account.textLikes' : 'settings.account.textPlaylist')
        : th('settings.account.textSignedOut'),
      SC.signed_in && SC.me
        ? `<div class="st-account">${SC.me.avatar ? `<img class="st-avatar" src="${esc(SC.me.avatar)}" alt="">` : `<span class="st-avatar ph">${icon('cloud')}</span>`}<b>${esc(SC.me.username)}</b>${SC.can && !SC.can.ok ? tag(t('settings.account.cantAdd'), 'warn', 'alert', scCanWhy()) : tag(t('settings.account.connected'), 'ok', 'check')}</div>
           <button class="btn btn-sm" onclick="scSignOut()" ${SC_OUT === 'busy' ? 'disabled' : ''}>${icon('cloudOff')}${esc(t('settings.account.signOut'))}</button>
           <button class="btn btn-sm" onclick="go('likes')">${icon('heart')}${esc(t('settings.account.likes'))}</button>
           ${scSignOutHtml()}
           ${SC.can && SC.can.likes ? '' : `<label class="st-switch">
             <input type="checkbox" id="st-likeadd" ${S.like_on_add ? 'checked' : ''} onchange="stToggleLikeOnAdd(this)">
             <span class="st-track" aria-hidden="true"></span>
             <span class="st-lbl"><b>${esc(t('settings.account.likeOnAdd'))}</b>
               <span>${th('settings.account.likeOnAddHint')}</span></span>
           </label>`}`
        : `<button class="btn btn-sm btn-primary" onclick="dcOpen('https://soundcloud.com/signin')">${icon('cloud')}${esc(t('common.signInDiscover'))}</button>`);

    const tidal = typeof tdSettingsCard === 'function' ? tdSettingsCard() : '';   // web/tidal.js: only in the desktop app

    const bandcamp = stCard('bag', 'amber', esc(t('settings.bandcamp.title')), th('settings.bandcamp.text'),
      `<label class="st-switch">
         <input type="checkbox" id="st-bandcamp" ${S.bandcamp ? 'checked' : ''} onchange="stToggleBandcamp(this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('settings.bandcamp.on'))}</b>
           <span>${th('settings.bandcamp.hint')}</span></span>
       </label>
       <div class="st-path-row st-wide"><span>${esc(t('settings.bandcamp.again'))}</span>
         <div class="select-wrap st-select"><select id="st-bcdays" aria-label="${esc(t('settings.bandcamp.again'))}" ${S.bandcamp ? '' : 'disabled'} onchange="stBandcampDays(this.value)">${
           ST_BC_DAYS.map(v => `<option value="${v}"${S.bandcamp_days === v ? ' selected' : ''}>${esc(t('settings.bandcamp.days.' + v))}</option>`).join('')}</select></div>
         <button class="btn btn-sm" ${S.bandcamp ? '' : 'disabled'} onclick="stBandcampNow()" title="${esc(t('settings.bandcamp.nowHint'))}">${icon('search')}${esc(t('settings.bandcamp.now'))}</button></div>
       <p class="faint">${th('beatport.setting')}</p>`);

    const links = !sc.on() ? '' : stCard('play', '', esc(t('settings.links.title')),
      th('settings.links.text'),
      `<div class="seg" role="radiogroup" aria-label="${esc(t('settings.links.label'))}">
         <button class="${S.sc_open !== 'browser' ? 'on' : ''}" onclick="stScOpen('discover')">${icon('cloud')}${esc(t('settings.links.discover'))}</button>
         <button class="${S.sc_open === 'browser' ? 'on' : ''}" onclick="stScOpen('browser')">${icon('external')}${esc(t('settings.links.browser'))}</button>
       </div>`);

    const bytes = DATA.backup_bytes || 0;
    const backups = stCard('history', 'green', esc(t('settings.backups.title')),
      th('settings.backups.text'),
      `<div class="st-size">${stBytes(bytes)}</div>
       <button class="btn btn-sm" onclick="openBackups()">${icon('history')}${esc(t('backups.open'))}</button>
       <button class="btn btn-sm" onclick="stCleanBackups()" ${bytes ? '' : 'disabled'} title="${esc(t(bytes ? 'settings.backups.cleanHint' : 'settings.backups.nothingHint'))}">${icon('trash')}${esc(t('settings.backups.clean'))}</button>
       ${DATA.loose_backup_bytes ? `<button class="btn btn-sm" onclick="stCleanBackups(true)" title="${esc(t('settings.backups.looseHint'))}">${icon('trash')}${esc(t('settings.backups.cleanLoose', { size: stBytes(DATA.loose_backup_bytes) }))}</button>` : ''}`);

    const about = stCard('info', '', esc(t('settings.about.title')),
      th('settings.about.versionText', { v: APP.version || '' }) + ' ' + th('settings.about.text'),
      `<button class="btn btn-sm" onclick="checkForUpdates({ manual: true })">${icon('refresh')}${esc(t('settings.about.checkUpdates'))}</button>
       <div class="st-path-row st-wide"><span>${esc(t('settings.about.every'))}</span>
         <div class="select-wrap st-select"><select id="st-updevery" aria-label="${esc(t('settings.about.every'))}" onchange="stUpdEvery(this.value)">${
           UPD_EVERY.map(h => `<option value="${h}"${updEvery() === h ? ' selected' : ''}>${esc(t('settings.about.everyOpts.h' + h))}</option>`).join('')}</select></div>
         <span class="faint">${esc(t('settings.about.everyHint'))}</span></div>
       <button class="btn btn-sm" onclick="openNews()">${icon('history')}${esc(t('news.menu'))}</button>
       <button class="btn btn-sm" onclick="startTour()" title="${esc(t('common.showMeAroundHint'))}">${icon('help')}${esc(t('common.showMeAround'))}</button>
       <div class="st-path-row st-wide"><span class="faint">${esc(t('settings.about.dataFolder'))}</span><div class="path" title="${esc(S.data_dir || '')}">${icon('folder')}<span>${esc(shortPath(S.data_dir || ''))}</span></div></div>
       <div class="st-path-row st-wide"><button class="btn btn-sm" onclick="stRawExport()" title="${esc(t('settings.about.rawHint'))}">${icon('download')}${esc(t('settings.about.rawExport'))}</button><span class="faint" style="flex-shrink: 1; min-width: 0">${th('settings.about.rawHint')}</span></div>`);

    const config = typeof cfSettingsCard === 'function' ? cfSettingsCard() : '';  // pages/config.js: export / import
    const rekordbox = stRbxCard();

    // a group: one box, its name on top, its cards under it, divided by lines
    const group = (key, ...cards) => `<div class="st-box"><h3 class="st-group" id="st-sec-${key}">${esc(t('settings.group.' + key))}</h3>${cards.join('')}</div>`;
    // the sections' index: sticky on the left from 1100 px, a row of segments above the cards below that
    const toc = stTocHtml('');
    return `<div class="st-layout">${toc}<div class="st-list">
      ${group('collection', collection, downloads, addonCollection)}
      ${scopeAll() ? '' : group('playlist', playlist, refresh)}
      ${group('files', aiff, backups)}
      ${group('analysis', keys, cueCard)}
      ${group('integrations', soundcloud, addonIntegrations, rekordbox, account, tidal, links, bandcamp)}
      ${group('app', appearance, language, typeof kbSettingsCard === 'function' ? kbSettingsCard() : '', typeof syncSettingsCard === 'function' ? syncSettingsCard() : '', config, about, accessCard)}</div></div>`;
  },
  onShow: () => { ST_SEC = 'collection'; ST_CARD = ''; stSavesShown(); if (typeof tdPageShown === 'function') tdPageShown(); stRbxLoad(); if (typeof syncPageShown === 'function') syncPageShown(); if (typeof accessDevicesLoad === 'function') accessDevicesLoad(); },
  after: () => { stAiffResume(); stTocSubs(); stTocWatch(); stSavePaint(); },
};

/* ---------- the sections' index ---------- */
const ST_SECTIONS = ['collection', 'playlist', 'files', 'analysis', 'integrations', 'app'];
const stTocHtml = cls => `<nav class="st-toc${cls}" aria-label="${esc(t('settings.toc'))}">${ST_SECTIONS.filter(k => k !== 'playlist' || !scopeAll()).map(k =>
  `<button class="${ST_SEC === k ? 'on' : ''}" data-sec="${k}" onclick="stJump('${k}')">${esc(t('settings.group.' + k))}</button>`).join('')}</nav>`;
let ST_SEC = 'collection', ST_TOC_ON = false;
/** the index's subsections: each card of a group, by its heading, under the group's name (left column).
 *  Built from the page after each render, so every card is in it, also the ones from addons and other pages.
 *  Each card gets its id here (st-card-<group>-<heading>, stable across redraws) and becomes a named group: its heading is its
 *  name (an h4 under the group's h3), the sentence right under it its description. One flat label per entry. */
let ST_CARD = '';
function stTocSubs() {
  const nav = $('.st-layout > .st-toc'), list = $('.st-list');
  if (!nav || !list) return;
  let grp = null;
  const subs = {}, used = new Set();
  const els = [...list.children].flatMap(el => el.matches('.st-box') ? [...el.children] : [el]);
  for (const el of els) {
    if (el.matches('.st-group')) { grp = el.id.replace('st-sec-', ''); subs[grp] = []; continue; }
    const h = el.matches('.card') && el.querySelector('h4, h3');
    if (!grp || !h) continue;
    // the heading is the one source of the entry's name; the id comes from it, so a section that comes
    // or goes (an addon, a state) does not move the reader to another card when the page draws again
    const label = h.textContent.trim();
    let id = 'st-card-' + grp + '-' + (label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'x');
    while (used.has(id)) id += '-';
    used.add(id);
    el.id = id; el.classList.add('st-anchor');
    h.id = el.id + '-h';
    if (h.tagName === 'H3') h.setAttribute('aria-level', '4');   // a card drawn elsewhere with an h3: still one level under its group
    el.setAttribute('role', 'group'); el.setAttribute('aria-labelledby', h.id);
    const d = el.querySelector('.st-body > p');
    if (d) { d.id = el.id + '-d'; el.setAttribute('aria-describedby', d.id); } else el.removeAttribute('aria-describedby');
    subs[grp].push({ id: el.id, label });
  }
  stTocRoom();
  if (window.ResizeObserver && !list._ro) { list._ro = new ResizeObserver(() => stTocRoom()); list._ro.observe(list); }
  // a click must not leave focus on the entry: a later key (Shift) would draw the focus ring
  nav.onmousedown = e => { if (e.target.closest('button')) e.preventDefault(); };
  for (const k of ST_SECTIONS) {
    const b = nav.querySelector(`button[data-sec="${k}"]`); if (!b || !(subs[k] || []).length) continue;
    const box = document.createElement('div');
    box.className = 'st-sub';
    box.innerHTML = subs[k].map(s => `<button class="${ST_CARD === s.id ? 'on' : ''}" data-card="${s.id}"><span>${esc(s.label)}</span></button>`).join('');
    box.onclick = e => { const c = e.target.closest('[data-card]'); if (c) stJumpCard(c.dataset.card, k); };
    b.after(box);
  }
  if (!ST_CARD || !document.getElementById(ST_CARD)) { const first = list.querySelector('.st-anchor'); if (first) stTocMark(ST_SEC, first.id); }
  stTocFade(nav);
  if (!nav._fade) { nav._fade = true; nav.addEventListener('scroll', () => stTocFade(nav), { passive: true }); }
}
/** the index fades out at an edge it can still scroll past */
function stTocFade(nav) {
  nav.classList.toggle('st-more-up', nav.scrollTop > 2);
  nav.classList.toggle('st-more-down', nav.scrollTop + nav.clientHeight < nav.scrollHeight - 2);
}
/** Empty room under the list, just enough for the last card to reach the top of the page: every card
 *  can be scrolled to the top, by a click in the index or by hand, and the one at the top is the one lit. */
function stTocRoom() {
  const body = $('#page-body'), list = $('.st-list');
  const all = document.querySelectorAll('.st-list .st-anchor'), last = all[all.length - 1];
  if (!body || !list || !last || PAGE !== 'settings') return;
  const pad = parseFloat(list.style.paddingBottom) || 0;
  const lastTop = last.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
  const need = Math.max(0, Math.ceil(lastTop - 8 + body.clientHeight - (body.scrollHeight - pad)));
  if (Math.abs(need - pad) > 1) list.style.paddingBottom = need + 'px';
}
function stScrollTo(el, gap) {
  const body = $('#page-body');
  if (!el || !body) return;
  stTocRoom();
  body.scrollTo({ top: el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - gap, behavior: 'smooth' });
}
/** to a card from the index: its heading scrolled into full view and given the focus, so the next Tab
 *  is the card's first control (the focus stays put on a mouse click: no ring is drawn for it) */
function stJumpCard(id, k) {
  stTocLock();
  const card = document.getElementById(id);
  stScrollTo(card, 8);
  stTocMark(k, id);
  const h = card && card.querySelector('h4, h3');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}
/** a click in the index says what is read: the scroll it starts does not light another entry */
let ST_TOC_LOCK = 0;
function stTocLock() { clearTimeout(ST_TOC_LOCK); ST_TOC_LOCK = setTimeout(() => { ST_TOC_LOCK = 0; }, 1200); }
function stJump(k) {
  const h = $('#st-sec-' + k);
  if (!h) return;
  stTocLock();
  stScrollTo(h.closest('.st-box') || h, 8);
  const first = document.querySelector(`.st-sub button[data-card]`) && h.nextElementSibling && h.nextElementSibling.id;
  stTocMark(k, first || '');
}
function stTocMark(k, card) {
  ST_SEC = k;
  if (card !== undefined) ST_CARD = card;
  document.querySelectorAll('.st-toc button[data-sec]').forEach(b => b.classList.toggle('on', b.dataset.sec === k));
  document.querySelectorAll('.st-sub button').forEach(b => b.classList.toggle('on', b.dataset.card === ST_CARD));
  // the index follows the page: the lit entry is kept in view inside it (the index scrolls, the page does not)
  const nav = $('.st-layout > .st-toc'), lit = nav && (nav.querySelector('.st-sub button.on') || nav.querySelector('button[data-sec].on'));
  if (lit) {
    // the lit entry in the middle: at the top of the page the index is at its start, at the bottom at its end
    const nr = nav.getBoundingClientRect(), r = lit.getBoundingClientRect();
    nav.scrollTop += (r.top + r.height / 2) - (nr.top + nr.height / 2);
    stTocFade(nav);
  }
}
/** light the section being read while the page scrolls (one listener, for good) */
function stTocWatch() {
  if (ST_TOC_ON) return;
  const body = $('#page-body'); if (!body) return;
  ST_TOC_ON = true;
  window.addEventListener('resize', () => stTocRoom());
  body.addEventListener('scroll', () => {
    if (PAGE !== 'settings' || ST_TOC_LOCK) return;
    const top = body.getBoundingClientRect().top + 90;
    let cur = ST_SECTIONS[0];
    for (const k of ST_SECTIONS) { const h = $('#st-sec-' + k); if (h && h.getBoundingClientRect().top <= top) cur = k; }
    const anchors = document.querySelectorAll('.st-list .st-anchor');
    let card = anchors.length ? anchors[0].id : '';   // at the very top the first card is the one read
    for (const c of anchors) { if (c.getBoundingClientRect().top <= top) card = c.id; }
    if (cur !== ST_SEC || card !== ST_CARD) stTocMark(cur, card);
  }, { passive: true });
}

/* ---------- the rekordbox connection (Integrations) ---------- */
let ST_RBX = null;   // last /api/rekordbox status; null until the page asked
async function stRbxLoad() {
  try { ST_RBX = await api('/api/rekordbox', { op: 'status' }); } catch (e) { ST_RBX = { error: errText(e) }; }
  if (PAGE === 'settings') render();
}
function stRbxCard() {
  const s = ST_RBX;
  const lines = [];
  let controls = '';
  if (!s) lines.push(esc(t('settings.rbx.checking')));
  else if (s.error) lines.push(esc(s.error));
  else {
    if (!s.driver) lines.push(esc(t('settings.rbx.noDriver')));
    else if (s.db_away) lines.push(esc(t('settings.rbx.dbAway', { path: s.db_path })));
    else if (!s.db_found) lines.push(esc(t('settings.rbx.noDb')));
    else lines.push(esc(t(s.running ? 'settings.rbx.dbRunning' : s.running === null ? 'settings.rbx.dbUnknown' : 'settings.rbx.dbFound')));
    if (s.on && s.waiting) lines.push(esc(tn('settings.rbx.pending', s.waiting)));
    if (s.on && s.last) lines.push(esc(s.last.error ? t('settings.rbx.lastFailed', { msg: s.last.error }) : tn('settings.rbx.lastAdded', s.last.added)));
    // not in this build: the note alone, no switch that can't be switched
    if (s.driver) controls = `<label class="st-switch">
        <input type="checkbox" id="st-rbx-on" ${s.on ? 'checked' : ''} ${s.db_found ? '' : 'disabled'} onchange="stRbxToggle(this)">
        <span class="st-track" aria-hidden="true"></span>
        <span class="st-lbl"><b>${esc(t('settings.rbx.on'))}</b>
          <span>${th('settings.rbx.onHint')}</span></span>
      </label>
      <div class="st-path-row st-wide"><span class="faint">${esc(t('settings.rbx.offHint'))}</span></div>
      ${s.on ? stRbxAutoRow(s.analysis || 'ask') : ''}
      ${s.on && s.waiting ? `<button class="btn btn-sm" onclick="openRbSave()">${icon('folderIn')}${esc(t('settings.rbx.flush'))} ${badge(s.waiting)}</button>` : ''}
      ${s.backup ? `<button class="btn btn-sm" onclick="stRbxRestore()" ${s.on ? `title="${esc(t('settings.rbx.restoreHint', { file: s.backup }))}"` : 'disabled aria-describedby="st-rbx-restoreoff"'}>${icon('undo')}${esc(t('settings.rbx.restore'))}</button>` : ''}
      ${s.backup && !s.on ? `<div class="st-path-row st-wide"><span class="faint" id="st-rbx-restoreoff">${esc(t('settings.rbx.restoreOff'))}</span></div>` : ''}
      ${s.db_found ? stRbxSyncRow(s.sync || { min: 0 }) : ''}`;
  }
  return stCard('disc', 'blue', esc(t('settings.rbx.title')), th('settings.rbx.text'),
    `<div class="st-path-row st-wide" id="st-rbx"><span class="faint">${lines.join(' · ')}</span></div>${controls}`);
}
/** periodic sync: how often DJ HQ refreshes its copy of rekordbox's database, when it last did */
/** what happens to new tracks, which rekordbox's auto analysis may take over */
function stRbxAutoRow(value) {
  const opts = ['ask', 'add', 'skip'].map(v => `<option value="${v}"${value === v ? ' selected' : ''}>${esc(t('settings.rbx.autoOpt.' + v))}</option>`).join('');
  return `<div class="st-path-row st-wide"><span>${esc(t('settings.rbx.auto'))}</span>
    <div class="select-wrap st-select"><select id="st-rbauto" onchange="stRbxAuto(this.value)" aria-label="${esc(t('settings.rbx.auto'))}">${opts}</select></div></div>`;
}
async function stRbxAuto(value) {
  try { ST_RBX = await api('/api/rekordbox', { op: 'analysis', value }); rbStatus(ST_RBX); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  render();
}
function stRbxSyncRow(y) {
  const opts = [0, 1, 5, 15, 30].map(m => `<option value="${m}"${y.min === m ? ' selected' : ''}>${esc(m ? tn('settings.rbx.syncEvery', m) : t('settings.rbx.syncOff'))}</option>`).join('');
  const when = y.min && y.at ? t('settings.rbx.syncAt', { time: I18N.time(new Date(y.at)) }) : '';
  const err = y.min && y.error ? errText({ code: y.error, message: y.error }) : '';
  return `<div class="st-rbsync"><span class="st-rbsync-l"><b>${esc(t('settings.rbx.sync'))}</b><span class="faint">${esc(t('settings.rbx.syncHint'))}</span></span>
    <span class="st-rbsync-c"><div class="select-wrap"><select onchange="stRbxSync(+this.value)" aria-label="${esc(t('settings.rbx.sync'))}">${opts}</select></div>
    ${y.min ? `<button class="btn btn-sm" onclick="stRbxSyncNow(this)">${icon('refresh')}${esc(t('settings.rbx.syncNow'))}</button>` : ''}</span>
    ${when || err ? `<span class="faint st-rbsync-s${err ? ' bad' : ''}">${esc(err || when)}</span>` : ''}</div>`;
}
async function stRbxSync(min) {
  try { ST_RBX = await api('/api/rekordbox', { op: 'sync_set', min }); render(); toast(min ? tn('settings.rbx.syncToast', min) : t('settings.rbx.syncOffToast')); }
  catch (e) { toast(t('common.saveFailed', { msg: errText(e) }), true); }
}
async function stRbxSyncNow(btn) {
  btn.disabled = true;
  try { ST_RBX = await api('/api/rekordbox', { op: 'sync' }); render(); if (ST_RBX.sync && ST_RBX.sync.error) toast(errText({ code: ST_RBX.sync.error, message: ST_RBX.sync.error }), true); else toast(t('settings.rbx.synced')); }
  catch (e) { btn.disabled = false; toast(errText(e), true); }
}
async function stRbxToggle(el) {
  const on = !!el.checked;
  try {
    ST_RBX = await api('/api/rekordbox', { op: 'set', on });
    rbStatus(ST_RBX);
    render();
    toast(t(on ? 'settings.rbx.toastOn' : 'settings.rbx.toastOff'));
  } catch (e) { el.checked = !on; toast(t('common.saveFailed', { msg: errText(e) }), true); }
}
async function stRbxRestore() {
  // the backup and the database the card shows now: Restore puts back exactly these, or nothing
  const shown = { backup: ST_RBX && ST_RBX.backup, db_path: ST_RBX && ST_RBX.db_path };
  const ok = await uiConfirm({
    title: t('settings.rbx.restoreTitle'),
    body: `<p>${th('settings.rbx.restoreBody', { path: shown.db_path })}</p>`,
    ok: t('settings.rbx.restore'), danger: true, icon: 'undo', safe: true,
  });
  if (!ok) return;
  try {
    ST_RBX = await api('/api/rekordbox', { op: 'restore', ...shown });
    render();
    toast(t('settings.rbx.restored', { file: ST_RBX.restored || '' }));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); stRbxLoad(); }
}

/* ---------- the Collection card (roots, default move target, rescan) ---------- */
function stCollectionCard() {
  const coll = DATA.collection || { roots: [] };
  // one row per folder: path · Include subfolders · ×
  const rootRows = coll.roots.map(r => `<div class="st-path-row st-root-row">
       <div class="path" title="${esc(r.path)}">${icon('folder')}<span class="st-root-path">&lrm;${esc(shortPath(r.path))}&lrm;</span>${typeof syncRootTags === 'function' ? syncRootTags(r) : ''}</div>
       <label class="st-switch st-switch-sm" title="${esc(t('settings.coll.subHint'))}">
         <input type="checkbox" ${r.subfolders ? 'checked' : ''} onchange="stRootSub('${esc(r.id)}', this)">
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><span>${esc(t('common.subfolders'))}</span></span>
       </label>
       <button class="btn btn-sm btn-ghost btn-icon" onclick="stRemoveRoot('${esc(r.id)}', ${JSON.stringify(r.path).replace(/"/g, '&quot;')})" title="${esc(t('settings.coll.removeHint'))}" aria-label="${esc(t('settings.coll.removeAria', { dir: shortPath(r.path) }))}">${icon('x')}</button>
     </div>`).join('');
  const target = coll.move_target || '';
  // where a new track really lands when its playlist has no folder of its own (ibDestOf): the folder chosen here,
  // else the one picked last or the first one, and then the field says in brackets which of the two it is
  const dest = ibDestOf(null);
  const destSrc = dest.src === 'last' || dest.src === 'first' ? ` <span class="faint st-src">${esc(t('settings.coll.src.' + dest.src))}</span>` : '';
  return stCard('folder', 'green', esc(t('settings.coll.title')), th('settings.coll.text'),
    `${rootRows || `<p class="faint">${th('settings.coll.none')}</p>`}
     ${typeof syncCollHtml === 'function' ? syncCollHtml() : ''}
     <div class="fieldrow st-inboxrow">
       <input class="input" id="st-root" placeholder="${esc(t('settings.coll.addPh'))}" spellcheck="false" autocomplete="off" onkeydown="if(event.key==='Enter')stAddRoot()">
       ${DATA.can_pick ? `<button class="btn" onclick="stBrowseRoot()">${icon('folder')}${esc(t('common.browse'))}</button>` : ''}
       <button class="btn" onclick="stAddRoot()">${icon('plus')}${esc(t('settings.coll.add'))}</button>
     </div>
     <div class="st-path-row st-wide"><span class="faint">${esc(t('settings.coll.target'))}</span>
       <div class="path" title="${esc(dest.dir)}">${icon('folderIn')}<span>${dest.dir ? esc(shortPath(dest.dir)) + destSrc : `<span class="faint st-src">${esc(t('settings.pl.destNone'))}</span>`}</span></div>
       <button class="btn btn-sm" onclick="stPickMoveTarget()" title="${esc(t('settings.coll.targetHint'))}">${icon('folder')}${esc(t('common.change'))}</button>
       ${target ? `<button class="btn btn-sm btn-ghost" onclick="stClearMoveTarget()">${icon('undo')}${esc(t('settings.coll.targetClear'))}</button>` : ''}
     </div>
     ${scopeAll() ? '' : `<a href="#" class="st-link st-wide" onclick="event.preventDefault();stJump('playlist')">${esc(t('settings.coll.toPlaylist'))}</a>`}
     <button class="btn btn-sm" onclick="rescanFolder()">${icon('refresh')}${esc(t('app.libMenu.rescan'))}</button>`);
}

/* ---------- the playlist's link as it is shown ---------- */
/** a SoundCloud link without its scheme, www., m., query or hash. A share link's secret is never shown: its last
 *  segment reads s-… (`private`). Buttons go on using the whole link */
function plLinkText(url) {
  const segs = String(url || '').trim().replace(/[?#].*$/, '').replace(/^[a-z]+:\/\//i, '').replace(/^(www|m)\./i, '').replace(/\/+$/, '').split('/');
  // <host>/<user>/sets/<name>/s-<secret>
  const secret = segs.length === 5 && segs[2].toLowerCase() === 'sets' && /^s-[A-Za-z0-9]+$/.test(segs[4]);
  if (secret) segs[4] = 's-…';
  return { text: segs.join('/'), private: secret };
}
const plLinkHtml = url => `<div class="path st-link-box">${icon('link')}<span>${esc(plLinkText(url).text || t('playlists.noLink'))}</span></div>`;

/* ---------- the Playlist card's controls (also the gear dialog next to the playlist switcher) ---------- */
function stPlaylistControls(lib, isLikes) {
  const target = lib.target || '';
  // where a download moved for this playlist really lands, and which setting says so (ibDest)
  const d = ibDestOf(lib);
  const ext = extSource(lib);   // a playlist of another service opens there in the browser, never through SoundCloud
  return `${plLinkHtml(lib.url)}
     ${cutText(lib) ? `<div class="plm-same st-wide">${icon('alert')}<span>${esc(t('playlists.cut', { text: cutText(lib) }))}</span></div>` : ''}
     ${ext ? (DATA.playlist_url ? `<button class="btn btn-sm" onclick="window.open(${idArg(extLink(DATA.playlist_url))}, '_blank', 'noopener')">${icon('external')}${esc(t(ext.open))}</button>
     <button class="btn btn-sm" onclick="copyText(${idArg(DATA.playlist_url)}, t('common.linkCopied'))">${icon('copy')}${esc(t(ext.copy))}</button>` : '')
     : DATA.playlist_url ? `<button class="btn btn-sm" onclick="scOpen(DATA.playlist_url)">${icon(scInApp() ? 'cloud' : 'external')}${esc(t(isLikes ? 'common.openLikesSc' : 'common.openPlaylistSc'))}</button>` : ''}
     <button class="btn btn-sm" onclick="stChangeLink()" title="${esc(t(ext ? extKey(ext, 'welcome.noData.changeLinkHint') : 'settings.lib.changeLinkHint'))}">${icon('link')}${esc(t('common.changeLink'))}</button>
     <button class="btn btn-sm" onclick="uiAddLibrary()">${icon('plus')}${esc(t('common.addAnotherLibrary'))}</button>
     <button class="btn btn-sm" data-a="manage" onclick="go('playlists')">${icon('listMusic')}${esc(t('playlists.manage'))}</button>
     <div class="st-path-row st-wide st-dest" title="${esc(d.dir)}"><span class="st-dest-tx">${d.dir
         ? th('settings.pl.dest', { dir: shortPath(d.dir) }) + ` <span class="faint">${esc(t('settings.pl.src.' + d.src))}</span>` : esc(t('settings.pl.destNone'))}</span>
       <button class="btn btn-sm" onclick="stPickPlTarget()" title="${esc(t('settings.pl.targetHint'))}">${icon('folder')}${esc(t('common.change'))}</button>
       ${target ? `<button class="btn btn-sm btn-ghost" onclick="stClearPlTarget()">${icon('undo')}${esc(t('settings.pl.targetClear'))}</button>` : ''}
     </div>
     <div class="st-danger-row"><button class="btn btn-sm btn-danger" onclick="removeLibrary()">${icon('trash')}${esc(t('common.removeThisLibrary'))}</button></div>`;
}
/** the gear next to the playlist switcher: the playlist's own settings in one dialog */
function plSettingsDialog() {
  const lib = (DATA.libraries || []).find(l => l.id === DATA.active) || {};
  const isLikes = /\/likes\/?$/.test(DATA.playlist_url || '');
  return dialog({
    title: th('settings.pl.title', { name: I18N.raw(`<span class="st-name">${esc(lib.name || '')}</span>`) }),
    sub: th(isLikes ? 'settings.pl.textLikes' : 'settings.pl.text'),
    body: `<div class="st-controls pl-dlg">${stPlaylistControls(lib, isLikes)}</div>`,
    foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
    // the Playlists screen takes the dialog's place
    open(dlg, done) { dlg.querySelector('[data-a=manage]').onclick = () => { done(null); go('playlists'); }; },
  });
}

/* ---------- actions ---------- */
async function stLibrary(body, msg) {
  return stTracked(async inCard => {
    try {
      DATA = await api('/api/library', body);
      render();
      if (msg) toast(msg);
      return { ok: true };
    } catch (e) {
      if (!inCard) toast(t('common.libraryChangeFailed', { msg: errText(e) }), true);
      return { ok: false, err: errText(e) };
    }
  }, () => stLibrary(body, msg), { key: 'library:' + body.op });
}
/* ---------- collection actions ---------- */
/** field: the id of the text field the value was typed into, typed: its draft this change is for (that draft goes once
 *  the change is saved; one typed after it stays) */
async function stCollection(body, msg, field = '', typed = field ? stDraftOf(field) : undefined) {
  return stTracked(async inCard => {
    try {
      DATA = await api('/api/collection', body);
      if (typeof COLL !== 'undefined') COLL = null;   // the collection browser reloads next time
      render();
      if (msg) toast(msg);
      return { ok: true };
    } catch (e) {
      if (!inCard) toast(t('common.libraryChangeFailed', { msg: errText(e) }), true);
      return { ok: false, err: errText(e) };
    }
  }, () => stCollection(body, msg, field, typed), { key: 'collection:' + body.op + (body.id != null ? ':' + body.id : ''), field, typed });
}
async function stAddRoot() {
  const el = $('#st-root');
  const p = (el && el.value || '').trim();
  if (!p) { if (el) el.focus(); return; }
  await stCollection({ op: 'add_root', dir: p }, t('settings.toast.scanningToo', { dir: shortPath(p) }), 'st-root');
}
async function stBrowseRoot() {
  try {
    const r = await api('/api/pick-folder', {});
    if (r.path) await stCollection({ op: 'add_root', dir: r.path }, t('settings.toast.scanningToo', { dir: shortPath(r.path) }));
  } catch (e) { toast(t('common.pickerFailed', { msg: errText(e) }), true); }
}
async function stRemoveRoot(id, dir) {
  const ok = await uiConfirm({
    title: t('settings.removeFolder.title', { dir: shortPath(dir) }),
    body: `<p>${th('settings.removeFolder.body')}</p>`,
    ok: t('settings.removeFolder.ok'), danger: true, icon: 'x', safe: true,
  });
  if (!ok) return;
  if (!await stCollection({ op: 'remove_root', id })) return;
  const r = DATA.remove_report || {};
  toast(r.lost_count ? tn('settings.toast.folderRemovedLost', r.lost_count) : t('settings.toast.folderRemoved'));
}
async function stRootSub(id, el) {
  const on = !!el.checked;
  const ok = await stCollection({ op: 'subfolders', id, on }, on ? t('settings.toast.subfoldersOn') : '');
  if (!ok) { el.checked = !on; return render(); }
  if (on) return;
  // the tracks that lost their file are said, and Undo brings the subfolders back with them
  const n = (DATA.subfolders_report || {}).lost_count || 0;
  toast(n ? tn('settings.toast.subfoldersLost', n) : t('settings.toast.subfoldersOff'), false, 0,
    { label: t('common.undo'), icon: 'undo', onclick: () => stCollection({ op: 'subfolders', id, on: true }, t('settings.toast.subfoldersOn')) });
}
async function stPickMoveTarget() {
  const dest = await ibPickDest({ title: 'inbox.dest.setTitle', pick: 'inbox.dest.setPick' });
  if (dest) await stCollection({ op: 'set_move_target', dir: dest }, t('settings.coll.targetSet', { dir: shortPath(dest) }));
}
async function stClearMoveTarget() {
  if (!await stCollection({ op: 'set_move_target', dir: '' })) return;
  const dir = ibDestOf(null).dir;   // the folder picked last or the first one again: the toast names it, as the field does
  if (dir) toast(t('settings.coll.targetCleared', { dir: shortPath(dir) }));
}
async function stPickPlTarget() {
  const dest = await ibPickDest({ title: 'inbox.dest.setPlTitle', pick: 'inbox.dest.setPick' });
  if (dest) await stLibrary({ op: 'set_target', dir: dest }, t('settings.pl.targetSet', { dir: shortPath(dest) }));
}
async function stClearPlTarget() {
  await stLibrary({ op: 'set_target', dir: '' }, t('settings.pl.targetCleared'));
}
/* the library's SoundCloud link: the new one is fetched first, the old one stays if that fails */
function stChangeLink(id = DATA.active) {
  const lib = (DATA.libraries || []).find(l => l.id === id) || {};
  const ext = extSource(lib);
  return dialog({
    title: th(extKey(ext, 'settings.link.title')),
    sub: th(extKey(ext, 'settings.link.sub')),
    body: `<div class="wl-form" id="cl-form"><div class="field">
        <label for="cl-url">${th(extKey(ext, 'settings.link.label'))}</label>
        <input id="cl-url" class="input" value="${esc(lib.url || '')}" spellcheck="false" autocomplete="off" autocapitalize="off">
        <div class="hint">${th(extKey(ext, 'settings.link.hint'))}</div>
        <div class="wl-err" id="cl-url-err" hidden></div>
      </div></div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${icon('link')}${esc(t('settings.link.use'))}</button>`,
    open(dlg, done) {
      const form = dlg.querySelector('#cl-form'), input = form.querySelector('#cl-url');
      input.oninput = () => wlClear(form, 'cl', 'url');
      const submit = () => {
        const v = input.value.trim();
        if (ext) {
          if (!v) return wlError(form, 'cl', 'url', t('welcome.field.errUrlAny'));
          if (!{ tidal: wlTidalList, youtube: wlYoutubeList, apple: wlAppleList }[ext.id](v)) return wlError(form, 'cl', 'url', t(ext.errNot));
          const login = ext.id === 'tidal' && typeof tdNeedsLogin === 'function' ? tdNeedsLogin(v) : '';
          if (login) return wlError(form, 'cl', 'url', login);
          return done(v);
        }
        if (!v) return wlError(form, 'cl', 'url', t('settings.link.empty'));
        if (!wlLooksLikeSoundCloud(v)) return wlError(form, 'cl', 'url', t('settings.link.notSoundCloud'));
        done(v);
      };
      dlg.querySelector('[data-a=ok]').onclick = submit;
      input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
      input.focus(); input.select();
    },
  }).then(url => { if (url) stSetLink(url, false, id); });
}
async function stSetLink(url, confirm, id = DATA.active) {
  toast(t('settings.link.fetching'));
  try {
    const res = await api('/api/library', { op: 'set_url', url, confirm: !!confirm, id });
    if (res.confirm) {   // the new link misses tracks the library had: nothing changed yet
      const c = res.confirm, gone = c.had - c.same;
      const ok = await uiConfirm({
        title: tn('settings.link.confirm.title', gone, { had: I18N.num(c.had) }),
        body: `<p>${tnh('settings.link.confirm.shows', c.of, { same: I18N.num(c.same) })}`
          + `${c.unreadable ? ' ' + tnh('settings.link.confirm.unreadable', c.unreadable) : ''}`
          + ` ${c.same < c.had / 2 ? th('settings.link.confirm.different') + ' ' : ''}${tnh('settings.link.confirm.leave', gone)}</p>`,
        ok: t('settings.link.confirm.ok'), danger: true, icon: 'link', safe: true,
      });
      return ok ? stSetLink(url, true, id) : toast(t('settings.link.notChanged'));
    }
    DATA = res;
    freshDone(id, DATA);   // the new link was read: the playlist is checked (when it is the active one)
    render();
    const r = DATA.fetch_report || {};
    const unread = unreadableNote(r);
    if (!r.had) return toast(t('settings.link.changed', { unread }));
    toast(tn('settings.link.changedCount', r.of, { same: I18N.num(r.same), unread }));
  } catch (e) {
    toast(t('settings.link.failed', { msg: errText(e) }), true);
  }
}
/** save `patch` through POST /api/settings; field: the id of the text field the value was typed into, typed: the
 *  draft of that field the save is for (the field's draft when the save first started; Try again keeps it) */
async function stSave(patch, msg, field = '', typed = field ? stDraftOf(field) : undefined) {
  return stTracked(async inCard => {
    try {
      DATA = await api('/api/settings', patch);
      render();
      if (msg) toast(msg);
      return { ok: true };
    } catch (e) {
      if (!inCard) toast(t('common.saveFailed', { msg: errText(e) }), true);
      render();
      return { ok: false, err: errText(e) };
    }
  }, () => stSave(patch, msg, field, typed), { key: stPatchKey(patch), field, typed, value: field ? Object.values(patch)[0] : undefined });
}
/** which setting a patch changes: the path of each value in it (convert_rules.flac) */
function stPatchKey(patch) {
  const paths = (o, pre) => Object.entries(o).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? paths(v, pre + k + '.') : [pre + k]);
  return 'settings:' + paths(patch, '').sort().join(',');
}

/* ---------- each setting's own save line ----------
   A save started from a control in a Settings card says how it went in that card, under its controls:
   Saving… at once, then Saved (for a few seconds) or the error with Try again. Every setting has its own
   line (ST_SAVES, by the setting it changes): saving another setting, in the same card or another one,
   leaves a failed line, its Try again and what was typed for it until that setting is saved or the
   page is opened anew with nothing failed. A card with more than one line names the setting in each.
   What is typed into a field of a card is kept as a draft (ST_DRAFT) through every redraw of the page,
   also one that comes from elsewhere (loadInbox({quiet: true}), a poll), until that value is saved; the
   field then differs from the saved value until it is. A save settles only the text it was for: what is
   typed while it saves, or after a failure before Try again, stays as the next draft, and the Saved line then names
   the value that was saved (Saved: ~/Downloads/B while C waits in the field). The render an answer brings puts the focus back
   on the same control. Opening Settings shows no Saved line. Outside a card (the playlist dialog) the
   toasts say it; a success there still settles the card's failed line of the same setting. */
const ST_SAVES = new Map();   // setting key -> { key, card, where, field, value, retry, state: 'saving'|'saved'|'failed', err, newer, timer }
const ST_DRAFT = {};          // field id -> the text typed into it and not saved yet
const ST_FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
document.addEventListener('input', e => {
  const x = e.target;
  if (x && x.id && x.matches && x.matches('.st-list input.input')) ST_DRAFT[x.id] = x.value;
});
/** what is typed into field `id` now: its draft, else the field's own text (undefined: no such field) */
function stDraftOf(id) {
  if (id in ST_DRAFT) return ST_DRAFT[id];
  const x = document.getElementById(id);
  return x ? x.value : undefined;
}
/** the save of the draft `typed` of field `id` is confirmed: that draft goes and the field is free again. A newer
 *  text typed while it saved (or before Try again sent the older one) is still to be saved: it stays, in the
 *  field and in ST_DRAFT, and the answer is true (the Saved line then names the value it saved) */
function stDraftSaved(id, typed) {
  if (!id) return false;
  const now = stDraftOf(id);
  if (now !== undefined && now !== typed) return true;
  delete ST_DRAFT[id];
  const x = document.getElementById(id); if (x) x.value = '';
  return false;
}
/** run(inCard) does the request and the render and answers { ok, err }; retry runs the whole save again.
 *  key names the setting (one line each); field is the text field its value was typed into, typed the draft of
 *  that field the save is for, value the value it sends */
async function stTracked(run, retry, { key, field = '', typed, value }) {
  const from = document.activeElement;
  const card = from && from.closest ? from.closest('.st-list .st-card') : null;
  const prev = ST_SAVES.get(key);
  if (!card || !card.id) {
    const ok = (await run(false)).ok;
    if (ok) { stDraftSaved(field, typed); if (prev && prev.state !== 'saving') { clearTimeout(prev.timer); ST_SAVES.delete(key); stSavePaint(); } }
    return ok;
  }
  // Try again goes back to the control the first try came from
  const where = prev && from.closest('.st-save') ? prev.where
    : { card: card.id, id: from.id || '', i: [...card.querySelectorAll(ST_FOCUSABLE)].indexOf(from) };
  if (prev) clearTimeout(prev.timer);
  const s = { key, card: card.id, where, field, value, retry, state: 'saving', err: '', newer: false, timer: 0 };
  ST_SAVES.set(key, s);
  stSavePaint();
  const r = await run(true);
  if (ST_SAVES.get(key) !== s) return r.ok;   // a newer save of the same setting owns its line now
  s.state = r.ok ? 'saved' : 'failed'; s.err = r.ok ? '' : r.err || '';
  if (r.ok) s.newer = stDraftSaved(field, typed);   // saved: that draft goes, a newer one stays
  stSavePaint();
  stFocusBack(where);
  if (r.ok) s.timer = setTimeout(() => { if (ST_SAVES.get(key) === s) { ST_SAVES.delete(key); stSavePaint(); } }, 4000);
  return r.ok;
}
/** Settings opened anew: no Saved line; a failed setting keeps its line, its Try again and its draft */
function stSavesShown() {
  for (const [k, s] of ST_SAVES) if (s.state === 'saved') { clearTimeout(s.timer); ST_SAVES.delete(k); }
  const kept = new Set([...ST_SAVES.values()].map(s => s.field).filter(Boolean));
  for (const id of Object.keys(ST_DRAFT)) if (!kept.has(id)) delete ST_DRAFT[id];
}
/** the control a save started from (where), in the page as it is drawn now */
function stControl({ card, id, i }) {
  const c = document.getElementById(card);
  return (id && document.getElementById(id)) || (c && i >= 0 ? c.querySelectorAll(ST_FOCUSABLE)[i] : null);
}
/** the focus back where it was before the page was drawn anew: the same control of the same card */
function stFocusBack(where) {
  if (PAGE !== 'settings' || (document.activeElement && document.activeElement !== document.body)) return;
  const el = stControl(where);
  if (el) el.focus({ preventScroll: true });
}
/** the name of the setting a control changes, as its card shows it: a switch's label, the control's own
 *  label, the label of its row, else the card's heading */
function stSettingName(el, card) {
  const sw = el && el.closest('.st-switch'), b = sw && sw.querySelector('.st-lbl b');
  if (b) return b.textContent.trim();
  const own = el && el.getAttribute('aria-label');
  if (own) return own;
  const row = el && el.closest('.st-path-row'), lbl = row && row.querySelector(':scope > span');
  if (lbl && lbl.textContent.trim()) return lbl.textContent.trim();
  const h = card && card.querySelector('h4, h3');
  return h ? h.textContent.trim() : '';
}
/** draw every save line into its card and put each draft back in its field (after every render of the page too) */
function stSavePaint() {
  document.querySelectorAll('.st-list .st-save').forEach(x => x.remove());
  for (const [id, v] of Object.entries(ST_DRAFT)) { const x = document.getElementById(id); if (x && x.value !== v) x.value = v; }
  const perCard = {};
  for (const s of ST_SAVES.values()) (perCard[s.card] = perCard[s.card] || []).push(s);
  for (const [cid, list] of Object.entries(perCard)) {
    const c = document.getElementById(cid), body = c && c.querySelector('.st-body');
    if (!body) continue;
    for (const s of list) {
      const name = list.length > 1 ? stSettingName(stControl(s.where), c) : '';
      const line = document.createElement('div');
      line.className = 'st-save st-save-' + s.state;
      line.dataset.key = s.key;
      line.setAttribute('role', s.state === 'failed' ? 'alert' : 'status');
      const say = (k, vars) => name ? t('settings.status.' + k + 'Named', { name, ...vars }) : t('settings.status.' + k, vars);
      // a newer text waits in the field: the line says which value this save was
      const value = s.state === 'saved' && s.newer && typeof s.value === 'string' && s.value.trim() ? shortPath(s.value.trim()) : '';
      line.innerHTML = s.state === 'saving' ? spin(say('saving'))
        : s.state === 'saved' ? icon('check') + `<span>${esc(value ? say('savedValue', { value }) : say('saved'))}</span>`
        : icon('alert') + `<span>${esc(say('failed'))}${s.err ? ` <span class="st-save-why">${esc(s.err)}</span>` : ''}</span>
           <button class="btn btn-sm">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
      const again = line.querySelector('button');
      if (again) again.onclick = () => { again.focus(); s.retry(); };
      body.appendChild(line);
    }
  }
}
async function stSaveInbox() {
  const el = $('#st-inbox');
  const p = (el && el.value || '').trim();
  if (!p) { if (el) el.focus(); return; }
  if (await stSave({ inbox_dir: p }, t('common.watchingDownloads', { dir: shortPath(p) }), 'st-inbox') && typeof loadInbox === 'function') loadInbox({ quiet: true });
}
async function stToggleBandcamp(el) {
  await stSave({ bandcamp: el.checked }, t(el.checked ? 'settings.bandcamp.toastOn' : 'settings.bandcamp.toastOff'));
  bandcampRun();
}
async function stBandcampDays(v) {
  await stSave({ bandcamp_days: Number(v) }, t('settings.bandcamp.daysSaved', { when: t('settings.bandcamp.days.' + v) }));
  bandcampRun();   // a shorter time can make some due at once
}
async function stBandcampNow() {
  const p = await bandcampRun({ force: true });
  if (!p || !p.running) toast(t('settings.bandcamp.nothing'));
}
async function stBrowseInbox() {
  try {
    const r = await api('/api/pick-folder', {});
    // the same setting as the typed path: a folder saved this way settles it (and its draft)
    if (r.path && await stSave({ inbox_dir: r.path }, t('common.watchingDownloads', { dir: shortPath(r.path) }), 'st-inbox') && typeof loadInbox === 'function') loadInbox({ quiet: true });
  } catch (e) { toast(t('common.pickerFailed', { msg: errText(e) }), true); }
}
async function stResetInbox() {
  if (await stSave({ inbox_dir: '' }, t('settings.toast.inboxReset'), 'st-inbox') && typeof loadInbox === 'function') loadInbox({ quiet: true });
}
/** SoundCloud on or off. Off: its player stops and its view goes before the setting is saved, then what was
 *  read of it is forgotten and the status timer stops. On: the status is read again */
async function stToggleSc(el) {
  const on = !!el.checked;
  if (!on) {
    if (typeof scYield === 'function') scYield();
    if (PAGES.discover) PAGES.discover.onHide();
  }
  const ok = await stSave({ sc_enabled: on });
  if (!ok) { el.checked = !on; return void render(); }
  if (on) { if (typeof dcPoll === 'function') dcPoll(); return; }
  if (typeof DC !== 'undefined') { clearInterval(DC.ticker); DC.ticker = null; }
  if (typeof lkForget === 'function') lkForget();
}
function stScOpen(v) {
  stSave({ sc_open: v }, t(v === 'browser' ? 'settings.toast.openBrowser' : 'settings.toast.openDiscover'));
}
async function stToggleLikeOnAdd(el) {
  const on = !!el.checked;
  const ok = await stSave({ like_on_add: on }, t(on ? 'settings.toast.likeOnAddOn' : 'settings.toast.likeOnAddOff'));
  if (!ok) { el.checked = !on; render(); }
}
async function stToggleAuto(el) {
  const on = !!el.checked;
  const ok = await stSave({ auto_move: on }, t(on ? 'settings.toast.autoMoveOn' : 'settings.toast.autoMoveOff'));
  if (ok && on && typeof loadInbox === 'function') loadInbox({ quiet: true });
}
function stSetInterval(v) {
  const n = Number(v);
  stSave({ refresh_min: n }, ST_INTERVALS.includes(n) ? t('settings.interval.saved.' + n) : t('common.saved'));
}
function stTheme(v) { setTheme(v); render(); }
/** Settings → Language: 'auto' | 'en' | 'pl' (core i18n block) */
function stLang(v) { setLang(v); }
/** Export raw data (JSON): the saved data (not the preferences), as the state.json of DJ HQ 1.7 and older.
   The desktop app asks where to save it; headless, the server sends it as a download. */
async function stRawExport() {
  try {
    const r = await api('/api/state/raw', {});
    if (r.canceled) return;
    if (r.unsupported) {
      const a = document.createElement('a');
      a.href = '/api/state/raw'; a.download = 'state.json';
      document.body.appendChild(a); a.click(); a.remove();
      return toast(t('settings.toast.rawDownloading'));
    }
    toast(t('settings.toast.rawSaved', { path: shortPath(r.path) }));
  } catch (e) { toast(t('settings.toast.rawFailed', { msg: errText(e) }), true); }
}
/** Now and then (at most every 14 days, while the backups hold 1 GB or more) a toast offers to clean them up. */
function stBackupNag() {
  const bytes = (DATA && DATA.backup_bytes) || 0;
  if (bytes < 1e9) return;
  let last = 0;
  try { last = Number(localStorage.getItem('djhq.backupNag')) || 0; } catch { /* no storage: every start */ }
  if (Date.now() - last < 14 * 864e5) return;
  try { localStorage.setItem('djhq.backupNag', String(Date.now())); } catch { /* ignore */ }
  toast(t('settings.backups.nag', { size: stBytes(bytes) }), false, 15000, { label: t('settings.backups.clean'), icon: 'trash', onclick: () => stCleanBackups() });
}
/** `loose`: the originals of the files in no playlist, kept apart from every playlist's backups */
async function stCleanBackups(loose) {
  const bytes = (loose ? DATA.loose_backup_bytes : DATA.backup_bytes) || 0;
  const k = loose ? 'settings.cleanLoose' : 'settings.cleanBackups';
  // the playlist the question names; another one opened meanwhile is not cleaned up
  const id = DATA.active, lib = (DATA.libraries || []).find(l => l.id === id);
  const ok = await uiConfirm({
    title: t(k + '.title', loose ? {} : { name: lib ? lib.name : '' }),
    body: `<p>${th(k + '.body1', { size: stBytes(bytes) })}</p>
           <p>${th(k + '.body2')}</p>`,
    ok: t(k + '.ok'), danger: 'solid', icon: 'trash', safe: true,
  });
  if (!ok || (!loose && DATA.active !== id)) return;
  try {
    DATA = await api('/api/clean-backups', loose ? { loose: true } : {});
    const r = DATA.clean_report || {};
    render();
    toast(t('settings.toast.freed', { size: stBytes(r.freed_bytes || bytes) }));
  } catch (e) { toast(t('settings.toast.cleanFailed', { msg: errText(e) }), true); }
}

/* ---------- a new main folder (Change… on the Library card; also the missing-folder popup in app.js) ---------- */
/** a folder or file path typed in a dialog (no picker: the headless page); null when cancelled */
function stTypePath({ title, ph, next, value = '' }) {
  return dialog({
    title: esc(title),
    body: `<div class="wl-form" id="tp-form"><div class="field">
        <input id="tp-path" class="input" value="${esc(value)}" placeholder="${esc(ph)}" spellcheck="false" autocomplete="off" autocapitalize="off">
      </div></div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${esc(next)}</button>`,
    open(dlg, done) {
      const input = dlg.querySelector('#tp-path');
      const submit = () => { const v = input.value.trim(); if (v) done(v); else input.focus(); };
      dlg.querySelector('[data-a=ok]').onclick = submit;
      input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
      input.focus();
    },
  });
}
/* ---------- AIFF instead of WAV ---------- */
/** the conversion run while it goes: null, or {done, total} (kept here so a redraw keeps the count) */
let ST_AIFF = null, ST_AIFF_LOOKED = false, ST_AIFF_ASKING = false;
/** Update a rekordbox export is going: true while its dialogs are open, 'working' while the file is written */
let ST_RB_BUSY = false;
const stAiffStopping = () => typeof ppStopping === 'function' && ppStopping(ST_AIFF);
const stAiffText = () => stAiffStopping() ? t('prepare.st.stopping')
  : ST_AIFF && ST_AIFF.total ? t('settings.aiff.progress', { done: I18N.num(ST_AIFF.done), total: I18N.num(ST_AIFF.total) }) : t('settings.aiff.converting');
const stAiffShow = p => {
  ST_AIFF = p;
  const b = $('#st-aiff-convert'); if (b) { b.disabled = true; b.innerHTML = spin(stAiffText()); }
  const c = $('#st-aiff'); if (c) { c.disabled = true; c.title = t('settings.aiff.busy'); }
  const a = $('#pp-aiff'); if (a) { a.disabled = true; a.innerHTML = spin(stAiffText()); }   // Prepare's button of the same run
  const s = $('#st-aiff-stop'); if (s) s.disabled = stAiffStopping() || !p.run;
  if (typeof ppJobPaint === 'function') ppJobPaint();
};
/* ---------- file conversion rules ---------- */
/** the options of each format's rule: [value, label key] */
const ST_RULES = {
  wav: [['keep', 'keep'], ['aiff', 'alwaysAiff']],
  aiff: [['keep', 'keep'], ['wav', 'alwaysWav']],
  flac: [['auto', 'autoAiff'], ['aiff', 'alwaysAiff'], ['wav', 'alwaysWav'], ['keep', 'keep']],
  alac: [['auto', 'autoAiff'], ['aiff', 'alwaysAiff'], ['wav', 'alwaysWav'], ['keep', 'keep']],
  other: [['aiff', 'autoAiff'], ['wav', 'autoWav'], ['keep', 'keep']],
};
function stRuleRows(S) {
  const R = { ...(S.convert_rules || {}), wav: S.aiff_auto ? 'aiff' : 'keep' };
  return Object.entries(ST_RULES).map(([k, opts]) => `<div class="st-path-row st-wide st-rule"><span>${esc(t('settings.conv.fmt.' + k))}</span>
    <div class="select-wrap st-select"><select aria-label="${esc(t('settings.conv.fmt.' + k))}" onchange="stRule('${k}', this)" ${ST_AIFF ? 'disabled' : ''}>${
      opts.map(([v, l]) => `<option value="${v}"${(R[k] || opts[0][0]) === v ? ' selected' : ''}>${esc(t('settings.conv.opt.' + l))}</option>`).join('')}</select></div></div>`).join('');
}
async function stRule(k, el) {
  if (ST_AIFF) { render(); return toast(t('settings.aiff.busy')); }   // the setting would wait behind the run
  await stSave({ convert_rules: { [k]: el.value } }, t('settings.conv.saved'));
}
/** what conversions do with the originals from now on. The choice only sets the rule: no file is
 *  touched here. Delete asks first (Cancel has the focus; Esc or Cancel puts the old value back);
 *  a failed save reads the current rule again before it says so, and the select gets the focus back. */
async function stOriginals(el) {
  const v = el.value;
  if (v === 'delete' && !(await uiConfirm({ title: t('settings.conv.delAsk.title'),
    body: `<p>${th('settings.conv.delAsk.when')}</p><p>${th('settings.conv.delAsk.noUndo')}</p>`,
    ok: t('settings.conv.delAsk.ok'), icon: 'trash', danger: 'solid', safe: true }))) return stOriginalsBack();
  await stOriginalsSave(v);
}
/** the select drawn from the rule as it is, with the focus on it */
function stOriginalsBack() { render(); const s = $('#st-originals'); if (s) s.focus(); }
/** one request for the rule; nothing is converted or deleted here */
async function stOriginalsSave(v) {
  const sel = $('#st-originals'), st = $('#st-orig-status');
  if (sel) sel.disabled = true;
  if (st) st.innerHTML = spin(t('settings.conv.origSaving'));
  try {
    DATA = await api('/api/settings', { originals: v });
    render();
    toast(t('settings.conv.origSaved.' + v));
  } catch (e) {
    try { DATA = await api('/api/state'); } catch { /* the view we have */ }
    stOriginalsBack();
    toast(t('settings.conv.origFailed') + ' ' + errText(e), true);
  }
}
/** a list of files for a dialog: each with its reason (error items) or its name, at most 50 */
function stFileList(arr) {
  const line = x => typeof x === 'string' ? x : errLine(x);
  return `<ul class="art-left">${arr.slice(0, 50).map(x => `<li>${esc(line(x))}</li>`).join('')}${arr.length > 50 ? `<li>${esc(tn('settings.main.more', arr.length - 50))}</li>` : ''}</ul>`;
}
/** the report of a conversion run (r: aiff_report; also the one a reloaded page picks up): a toast
    when every file was converted, otherwise a dialog that names each file left as WAV and why */
function stAiffToast(r) {
  r = r || {};
  const items = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
  const kept = r.kept || [], changed = r.changed || [];
  const more = typeof fileReportMore === 'function' ? fileReportMore(r) : '';   // files only in the cloud left out; a stop (pages/playlist.js)
  const cancelled = r.cancelled ? ppCancelled(r) : '';
  const undo = !!r.run && !!r.done && ((DATA.settings || {}).originals || 'keep') === 'keep';   // the originals are there to put back
  if (!items.length && !kept.length && !changed.length && !r.stopped && !(cancelled && undo)) return toast(cancelled || tn('settings.conv.done', r.done || 0) + (more ? '. ' + more : ''));
  const part = (key, arr) => arr.length ? `<p class="art-left-head">${tnh(key, arr.length)}</p>${stFileList(arr)}` : '';
  return dialog({
    title: esc(t('settings.aiff.report.title')), wide: true,
    body: `<p>${cancelled ? esc(cancelled) : tnh('settings.conv.done', r.done || 0) + '.'}${more ? ' ' + esc(more) : ''}</p>${part('settings.conv.report.failedHead', items)}${part('settings.conv.report.keptHead', kept)}${part('settings.aiff.report.changedHead', changed)}`,
    foot: `${undo ? `<button class="btn" data-a="undo">${icon('history')}${esc(t('backups.undoRun'))}</button>` : ''}<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
    open(dlg, done) {
      const u = dlg.querySelector('[data-a=undo]'); if (u) u.onclick = () => { done(); openBackups(r.run); };
      dlg.querySelector('[data-close]').focus();
    },
  });
}
/** The WAV to AIFF run. `files` (absolute paths): only these, as in the whole collection where nothing is
 *  converted that was not picked (Prepare sends them); without it, every file the rule covers */
async function stAiffConvert(files) {
  if (ST_AIFF || ST_AIFF_ASKING) return;   // a second click while the preview or its dialog is open
  ST_AIFF_ASKING = true;
  const b0 = $('#st-aiff-convert'); if (b0) b0.disabled = true;
  const b1 = $('#pp-aiff'); if (b1) b1.disabled = true;
  let ok = false;
  try { ok = await stAiffAsk(files); }
  finally { ST_AIFF_ASKING = false; if (!ok) render(); }
  if (!ok) return;
  stAiffShow({ done: 0, total: 0 });
  render();   // the Stop button, and Prepare's bar over the list
  if (typeof ppTrying === 'function') ppTrying(files);
  stAiffFollow(true);
  const stop = followRun(p => stAiffShow(p));   // pages/playlist.js: GET /api/tag/progress
  try {
    DATA = await qTask(t('app.queue.aiff'), () => api('/api/aiff', files ? { files } : {}), { run: true });
    stAiffFollow(false);
    if (typeof ppNoteFails === 'function') ppNoteFails(DATA.aiff_report);
    stAiffToast(DATA.aiff_report);
  } catch (e) { stAiffFollow(false); toast(t('settings.aiff.failed', { msg: errText(e) }), true); }
  finally { stop(); ST_AIFF = null; render(); }
}
/** a run this window started and whose report it has not shown yet (sessionStorage: a reload keeps it) */
function stAiffFollow(on) {
  try { if (on) sessionStorage.setItem('djhq.aiffFollow', '1'); else sessionStorage.removeItem('djhq.aiffFollow'); } catch { /* memory only */ }
}
const stAiffFollowing = () => { try { return sessionStorage.getItem('djhq.aiffFollow') === '1'; } catch { return false; } };
/** the preview and the confirmation: true when the user said Convert */
async function stAiffAsk(files) {
  let pv;
  try { pv = await api('/api/aiff', files ? { preview: true, files } : { preview: true }); }
  catch (e) { toast(t('settings.aiff.failed', { msg: errText(e) }), true); return false; }
  const keptList = (pv.kept || []).length ? stFileList(pv.kept) : '';
  if (!pv.convert) {
    if (!pv.wav && pv.cloud_only) { toast(tn('common.cloud.none', pv.cloud_only), true); return false; }
    if (!pv.wav) { toast(t('settings.conv.none')); return false; }
    await dialog({
      title: esc(t('settings.conv.title')), wide: true,
      body: `<p>${tnh('settings.conv.ask.skip', pv.wav)}</p>${keptList}`,
      foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
      open(dlg) { dlg.querySelector('[data-close]').focus(); },
    });
    return false;
  }
  const skip = (pv.skip && (pv.skip.format + pv.skip.exists)) || 0;
  const keep = !pv.originals || pv.originals === 'keep', del = pv.originals === 'delete';
  const short = keep && pv.free_bytes != null && pv.bytes > pv.free_bytes;
  const asked = uiConfirm({
    title: tn('settings.conv.ask.title', pv.convert),
    body: `<p>${th('settings.conv.ask.p1')}</p>
           ${!keep ? `<p>${th('settings.conv.ask.' + pv.originals)}</p>` : `<p>${th('settings.conv.ask.keep', { size: stBytes(pv.bytes || 0) })}${pv.free_bytes != null ? ' ' + th('settings.aiff.ask.free', { size: stBytes(pv.free_bytes) }) : ''}</p>
           <div class="path">${icon('folder')}<span title="${esc(pv.backup_dir || '')}">${esc(shortPath(pv.backup_dir || ''))}</span></div>`}
           ${skip ? `<p>${tnh('settings.conv.ask.skip', skip)}</p>${keptList}` : ''}
           ${short ? ppConvNoSpace() : ''}
           ${pv.cloud_only ? `<p>${tnh('common.cloud.leaves', pv.cloud_only)}</p>` : ''}
           ${ppConvRbHtml(pv.convert, pv.rb_lost)}`,
    ok: t(del ? 'settings.conv.ask.okDelete' : 'settings.conv.ask.ok'), icon: 'swap', safe: true, danger: del && 'solid',
  });
  // no room for the originals: the dialog is there to say so
  if (short) { const top = topOverlay(), ok = top && top.querySelector('[data-a=ok]'); if (ok) ok.disabled = true; }
  return !!(await asked);
}
/** the page was reloaded while a conversion goes on the server (called by app.js on every page,
    once per page load): follow it, and when it ends refresh the view and show its report */
function stAiffResume() {
  if (ST_AIFF_LOOKED) return;
  ST_AIFF_LOOKED = true;
  const get = () => fetch('/api/tag/progress').then(r => r.json());
  get().then(async p => {
    if (p.kind !== 'aiff' || ST_AIFF) return;
    if (!p.running) {   // it ended while the page reloaded: its report, once
      if (!stAiffFollowing() || !p.report) return;
      stAiffFollow(false);
      try { DATA = await api('/api/rescan', {}); } catch {}
      render();
      return stAiffToast(p.report);
    }
    stAiffFollow(true);
    if (PAGE !== 'settings') toast(t('settings.aiff.resumed'));
    stAiffShow(p);
    render();
    while (p.running) { await new Promise(r => setTimeout(r, 700)); p = await get().catch(() => p); if (p.running) stAiffShow(p); }
    ST_AIFF = null;
    stAiffFollow(false);
    try { DATA = await api('/api/rescan', {}); } catch {}
    if (typeof ppNoteFails === 'function') ppNoteFails(p.report);
    render();
    if (p.report) stAiffToast(p.report);
  }, () => {});
}
/** Update a rekordbox export: what to do in rekordbox first, the file (picker or typed), then the result and the steps */
async function stAiffRekordbox() {
  if (ST_RB_BUSY) return;   // a second click while its dialogs are open
  ST_RB_BUSY = true;
  const b = $('#st-aiff-rb'); if (b) b.disabled = true;
  try { await stAiffRekordboxGo(); }
  finally { ST_RB_BUSY = false; render(); }
}
async function stAiffRekordboxGo() {
  const go = await dialog({
    title: esc(t('settings.aiff.rekordbox')),
    body: `<p>${th('settings.aiff.rb.before')}</p><p class="faint">${th('settings.aiff.rekordboxHint')}</p>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${icon('upload')}${esc(t('settings.aiff.rb.pick'))}</button>`,
    open(dlg, done) { const b = dlg.querySelector('[data-a=ok]'); b.onclick = () => done(true); dlg.querySelector('[data-close]').focus(); },
  });
  if (!go) return;
  let body;
  if (DATA.can_pick) body = { pick: true };
  else {
    const p = await stTypePath({ title: t('settings.aiff.rb.typeTitle'), ph: t('settings.aiff.rb.typePh'), next: t('settings.aiff.rb.typeNext') });
    if (!p) return;
    body = { path: p };
  }
  ST_RB_BUSY = 'working'; render();
  let r;
  try { r = await api('/api/aiff/rekordbox', body); }
  catch (e) { toast(t('settings.aiff.rb.failed', { msg: errText(e) }), true); }
  finally { ST_RB_BUSY = true; render(); }
  if (!r || r.canceled) return;
  if (r.unsupported) return stAiffRekordboxTyped();
  await stRbResult(r);
}
async function stAiffRekordboxTyped() {
  const p = await stTypePath({ title: t('settings.aiff.rb.typeTitle'), ph: t('settings.aiff.rb.typePh'), next: t('settings.aiff.rb.typeNext') });
  if (!p) return;
  let r;
  try { r = await api('/api/aiff/rekordbox', { path: p }); }
  catch (e) { return toast(t('settings.aiff.rb.failed', { msg: errText(e) }), true); }
  await stRbResult(r);
}
/** the result: what the new file holds, and the steps in rekordbox for exactly what it holds
    (the playlists it renamed by name; the tracks no playlist lists through All Tracks) */
function stRbResult(r) {
  const name = r.out ? r.out.split(/[\\/]/).pop() : '';
  const pls = (r.playlists || []).filter(p => p.moved);
  const counts = [r.remapped ? tnh('settings.aiff.rb.counts', r.remapped, { cues: I18N.num(r.cues || 0) }) : '',
    r.own_cues ? tnh('settings.aiff.rb.own', r.own_cues) : '',
    r.missing ? tnh('settings.aiff.rb.missing', r.missing) : '', r.dropped ? tnh('settings.aiff.rb.dropped', r.dropped) : ''].filter(Boolean).join(' ');
  const steps = [th('settings.aiff.rb.s1'), th('settings.aiff.rb.s2'),
    pls.length ? `${th('settings.aiff.rb.s3')}<ul>${pls.slice(0, 20).map(p => `<li><b>${esc(p.name)}</b></li>`).join('')}${pls.length > 20 ? `<li>${esc(tn('settings.main.more', pls.length - 20))}</li>` : ''}</ul>` : '',
    r.loose ? tnh('settings.aiff.rb.s3loose', r.loose) : '', th('settings.aiff.rb.s4')].filter(Boolean);
  const body = !r.out ? `<p>${th(r.own_cues_only ? 'settings.aiff.rb.ownOnly' : 'settings.aiff.rb.none')}</p>${r.missing ? `<p>${tnh('settings.aiff.rb.missing', r.missing)}</p>` : ''}`
    : `<p>${th('settings.aiff.rb.wrote', { file: name })}</p>
       <p>${counts}</p>
       <p class="art-left-head"><b>${th('settings.aiff.rb.stepsHead')}</b></p>
       <ol class="art-left">${steps.map(x => `<li>${x}</li>`).join('')}</ol>`;
  return dialog({
    title: esc(r.out ? t('settings.aiff.rb.title') : t('settings.aiff.rekordbox')), body, wide: !!r.out,
    foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
    open(dlg) { dlg.querySelector('[data-close]').focus(); },
  });
}

/** the eight pad colours from Settings > Keys (reset: the defaults) */
async function stCueColor(reset) {
  const def = ['#ff376f', '#45acdb', '#7dc13d', '#aa72ff', '#30d26e', '#e0641b', '#305aff', '#c3af04'];
  const cols = reset ? def : [...document.querySelectorAll('.st-cuecols input[type=color]')].map(x => x.value.toLowerCase());
  await stSave({ cue_colors: cols }, t('settings.keys.saved'));
  if (reset) document.querySelectorAll('.st-cuecols input[type=color]').forEach((x, i) => { x.value = def[i]; });
}

/** Settings › save cues into rekordbox by themselves: an open file with changes is saved at once */
async function stCueAuto(el) {
  const ok = await stSave({ cue_autosave: !!el.checked }, t('settings.keys.saved'));
  if (ok && el.checked && typeof kcAutoSoon === 'function') kcAutoSoon(0);
}

/** Settings › suggest cues by themselves: the cue card asks when a file is opened on Grid & cues (cuesuggest.js) */
async function stCueSuggest(el) {
  await stSave({ cue_suggest: !!el.checked }, t('settings.keys.saved'));
}

/** Settings › round the tempo: the detected grids of the open file are asked for again */
async function stToggleRound(el) {
  const ok = await stSave({ grid_round: !!el.checked }, t('settings.keys.saved'));
  if (ok && typeof KP !== 'undefined' && KP.wavePath && typeof KC !== 'undefined') { KC.cmp = null; kpWaveLoad(KP.wavePath); }
}

/** Settings → About: how often to look for a new version (hours; 0 = only at start-up) */
function stUpdEvery(v) {
  setPref('updateEvery', Number(v));
  toast(t('settings.about.everySaved'));
}
