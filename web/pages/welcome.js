/* Onboarding: the first-run wizard (welcome, rekordbox, music folders, SoundCloud, the basics), the
   "Add a library" dialog, the "no playlist data yet" state and the load-error state.
   Contract (app.js): PAGES.welcome = { body, after, noData, loadError } + globals uiAddLibrary() and
   wzActive() (true while the wizard must show). The sections of the last step are built in setup.js.
   A step's choice is saved when Next is pressed; prefs.setupPending and prefs.setupWz are set from Start to Finish, so a
   quit in between brings the wizard back (a 3.x setupPending alone does not, once a playlist exists). */

/* ---------- shared form pieces (the dialog and the wizard) ---------- */
const wlLooksLikeSoundCloud = u => /^(https?:\/\/)?([a-z0-9-]+\.)?soundcloud\.com\//i.test(String(u || '').trim());
/** the hosts of src/sources/youtube.ts: another address of YouTube (Studio, a channel's own) is no playlist link */
const wlLooksLikeYoutube = u => /^(https?:\/\/)?((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(String(u || '').trim());
const wlYoutubeList = u => wlLooksLikeYoutube(u) && /[?&]list=[A-Za-z0-9_-]/.test(String(u));
/** the hosts of src/sources/tidal.ts (the link's path is checked by the app: an album or a mix answers td_list_unsupported) */
const wlLooksLikeTidal = u => /^(https?:\/\/)?((www|listen)\.)?tidal\.com\//i.test(String(u || '').trim());
/** a playlist of TIDAL, or the tracks of a collection (what the picker hands over) */
const wlTidalList = u => wlLooksLikeTidal(u) && /^(https?:\/\/)?((www|listen)\.)?tidal\.com(\/browse)?\/(playlist\/[A-Za-z0-9_-]|my-collection\/tracks)/i.test(String(u).trim());
/** the hosts of src/sources/apple.ts (an album or a private playlist answers ap_list_unsupported) */
const wlLooksLikeApple = u => /^(https?:\/\/)?((geo|embed)\.)?music\.apple\.com\//i.test(String(u || '').trim());
const wlAppleList = u => wlLooksLikeApple(u) && /\/playlist\/([^/?#]+\/)?pl\.[A-Za-z0-9-]/i.test(String(u));
/** the link of a service other than SoundCloud: YouTube (a playlist), TIDAL or Apple Music */
const wlOtherList = u => wlYoutubeList(u) || wlLooksLikeTidal(u) || wlLooksLikeApple(u);
const wlErrHtml = msg => `${icon('alert')}<span>${esc(msg)}</span>`;

/** `other`: the Add a playlist dialog, where a playlist of YouTube, TIDAL or Apple Music can be linked too (the wizard takes SoundCloud only) */
function wlFieldsHtml(p, { other = false } = {}) {
  const canPick = !!(DATA && DATA.can_pick);
  return `
    <div class="field">
      <label for="${p}-url">${esc(t('welcome.field.url'))}</label>
      <input id="${p}-url" class="input" placeholder="${esc(t('welcome.field.urlExample'))}" spellcheck="false" autocomplete="off" autocapitalize="off">
      <div class="hint">${th(scOff() ? 'welcome.field.urlHintNoSc' : 'welcome.field.urlHintAll')}</div>
      ${other && typeof tdChooseHtml === 'function' ? tdChooseHtml(p) : ''}
      <div class="wl-err" id="${p}-url-err" hidden></div>
    </div>
    <div class="field">
      <label for="${p}-dir">${esc(t('welcome.field.dirOpt'))}</label>
      <div class="fieldrow">
        <input id="${p}-dir" class="input" placeholder="${esc(t('welcome.field.dirExample'))}" spellcheck="false" autocomplete="off" autocapitalize="off">
        ${canPick ? `<button type="button" class="btn" id="${p}-browse">${icon('folder')}${esc(t('common.browse'))}</button>` : ''}
      </div>
      <div class="hint">${th('welcome.field.dirHint')}</div>
      <div class="wl-err" id="${p}-dir-err" hidden></div>
    </div>`;
}

function wlWire(root, p) {
  const dir = root.querySelector(`#${p}-dir`), url = root.querySelector(`#${p}-url`), br = root.querySelector(`#${p}-browse`);
  if (br) br.onclick = async () => {
    br.disabled = true;
    try { const r = await api('/api/pick-folder', {}); if (r.path) { dir.value = r.path; wlClear(root, p, 'dir'); url.focus(); } }
    catch (e) { toast(t('common.pickerFailed', { msg: errText(e) }), true); }
    br.disabled = false;
  };
  dir.oninput = () => wlClear(root, p, 'dir');
  url.oninput = () => wlClear(root, p, 'url');
  return { dir, url };
}
function wlError(root, p, which, msg) {
  const el = root.querySelector(`#${p}-${which}-err`), input = root.querySelector(`#${p}-${which}`);
  el.innerHTML = wlErrHtml(msg); el.hidden = false;
  const hint = input.closest('.field').querySelector('.hint'); if (hint) hint.hidden = true;
  input.classList.add('wl-invalid'); input.focus();
}
function wlClear(root, p, which) {
  const el = root.querySelector(`#${p}-${which}-err`), input = root.querySelector(`#${p}-${which}`);
  if (!el || el.hidden) return;
  el.hidden = true; input.classList.remove('wl-invalid');
  const hint = input.closest('.field').querySelector('.hint'); if (hint) hint.hidden = false;
}
/** returns {dir, url} or null after showing the first problem inline; `other`: the Add a library dialog, which also
 *  takes a public YouTube or Apple Music playlist link or a TIDAL one (only those, with SoundCloud off). A TIDAL link without a login
 *  says so under the field: nothing could be read from it yet. */
function wlValidate(root, p, { other = false } = {}) {
  const dir = root.querySelector(`#${p}-dir`).value.trim(), url = root.querySelector(`#${p}-url`).value.trim();
  if (other) {
    if (!url) { wlError(root, p, 'url', t('welcome.field.errUrlAny')); return null; }
    if (scOff() ? !wlOtherList(url) : !(wlLooksLikeSoundCloud(url) || wlLooksLikeYoutube(url) || wlLooksLikeTidal(url) || wlLooksLikeApple(url))) {
      wlError(root, p, 'url', t(scOff() ? 'welcome.field.errNoSc' : 'welcome.field.errNotLink')); return null;
    }
    const login = typeof tdNeedsLogin === 'function' ? tdNeedsLogin(url) : '';
    if (login) { wlError(root, p, 'url', login); return null; }
    return { dir, url };
  }
  if (!url) { wlError(root, p, 'url', t('welcome.field.errUrl')); return null; }
  if (!wlLooksLikeSoundCloud(url)) { wlError(root, p, 'url', t('welcome.field.errNotSc')); return null; }
  return { dir, url };
}

/* ---------- theme and language button on the welcome screen (no sidebar there) ---------- */
const wlThemeIcon = () => icon(THEME === 'light' ? 'sun' : THEME === 'dark' ? 'moon' : 'monitor');
function wlThemeMenu(anchor) {
  const pick = v => { setTheme(v); const b = $('#wl-theme'); if (b) b.innerHTML = wlThemeIcon(); };
  showMenu(anchor, [
    { label: t('common.theme.title'), header: true },
    { label: t('app.theme.followSystem'), icon: 'monitor', checked: THEME === 'system', onclick: () => pick('system') },
    { label: t('common.theme.light'), icon: 'sun', checked: THEME === 'light', onclick: () => pick('light') },
    { label: t('common.theme.dark'), icon: 'moon', checked: THEME === 'dark', onclick: () => pick('dark') },
    '-',
    { label: t('common.lang.title'), header: true },
    { label: t('common.lang.auto'), icon: 'languages', checked: I18N.pref === 'auto', onclick: () => setLang('auto') },
    { label: t('common.lang.en'), checked: I18N.pref === 'en', onclick: () => setLang('en') },
    { label: t('common.lang.pl'), checked: I18N.pref === 'pl', onclick: () => setLang('pl') },
  ], { align: 'right' });
}

/* keep the welcome theme button in sync when the theme changes elsewhere (e.g. setTheme from outside the menu) */
let WL_THEME_OBS = null;
function wlWatchTheme() {
  if (WL_THEME_OBS || typeof MutationObserver === 'undefined') return;
  WL_THEME_OBS = new MutationObserver(() => { const b = $('#wl-theme'); if (b) b.innerHTML = wlThemeIcon(); });
  WL_THEME_OBS.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

/* ---------- the wizard's state ---------- */
const wzFresh = () => ({
  step: 0,                     // 0 welcome, 1 rekordbox, 2 music folders, 3 SoundCloud, 4 the basics
  det: null, asking: false,    // the answer of /api/rekordbox detect ({error} when the request failed)
  write: false, wrote: false,  // the write switch as it is on screen, and as the app has it
  // the folders step, by wzPathKey: ticks, subfolder switches, folders the user added, the ones added to the
  // collection by this wizard, errors of the last Next, the typed path, the reading progress
  picks: {}, subs: {}, added: [], done: {}, errs: {}, typed: '', scan: null,
  sc: null, url: '', urlErr: null,
  scOwn: false,                // this wizard stored the SoundCloud answer (wzSaveSc): not one a joined sync brought
  scAsked: null,               // how the SoundCloud step applied when the page was drawn last (wzScMode, wzSyncTaken)
  resumed: false,              // what an earlier run of the wizard saved is in (wzResume)
  inboxOpen: false, inboxTyped: '',   // the typed downloads folder (setup.js)
  busy: false,
  focus: '', caret: null, want: '',   // the keyboard's place across redraws; `want`: where the next redraw puts it
});
let WZ = wzFresh();
let WZ_ROWS = [];   // the folder rows as drawn last: the handlers find their row by its index

/** the wizard must show: a new install, or one with no playlist that has not finished it. With a playlist it shows only
 *  for a run of this wizard that was started (`setupWz`: its SoundCloud step added the playlist, Finish is still to
 *  come); never for a 3.x setup left pending (that one set `setupPending` alone) or any other install that has a playlist */
function wzActive() {
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return false;   // the tour shows the app on its sample data
  if (PREFS.setupDone) return false;
  if (!((DATA && DATA.libraries) || []).length) return true;
  return !!PREFS.setupPending && !!PREFS.setupWz;
}
/** rekordbox exists for these systems only */
const wzRbPlatform = () => APP.platform === 'darwin' || APP.platform === 'win32';
const wzRbFound = d => !!d && !d.error && d.driver !== false && !!(d.db_found || d.db_moved);
/** a joined sync brought the SoundCloud answer: the settings hold it, and it is not asked again, whatever `WZ.sc`
 *  holds (the first draw comes before the sync status, so a resume may have filled it) */
const wzSyncedSc = () => !WZ.scOwn && typeof syncOn === 'function' && syncOn() && !!(DATA && DATA.settings && DATA.settings.sc_choice);
/** the sync's state is not known yet (sync.js syncKnown): the first status has not arrived, or its poll failed. A
 *  missing status is not "sync off": a joined sync may already hold the answer. */
const wzSyncUnknown = () => typeof syncKnown === 'function' && !syncKnown();
/** a saved SoundCloud answer that is not shown for change while the sync's state is unknown, so the step cannot
 *  overwrite what a joined sync shares; not the answer this wizard stored itself */
const wzHeldSc = () => !WZ.scOwn && wzSyncUnknown() && !!(DATA && DATA.settings && DATA.settings.sc_choice);
/** how the SoundCloud step applies: 'skip' (not without the SoundCloud view, not when a joined sync brought the
 *  answer), 'held' (a saved answer shown, not asked: wzHeldSc), 'ask' */
const wzScMode = () => !APP.sc || wzSyncedSc() ? 'skip' : wzHeldSc() ? 'held' : 'ask';
const wzScStep = () => wzScMode() !== 'skip';
/** a sync status arrived (sync.js syncTake), after the page was drawn without it: draw again when that changes
 *  the SoundCloud step (in or out of the steps, or from held to asked) */
function wzSyncTaken() {
  if (typeof wzActive === 'function' && wzActive() && WZ.step && WZ.scAsked !== wzScMode()) render();
}
/** the numbered steps this install goes through */
function wzSteps() {
  const steps = [];
  if (wzRbPlatform() && !(WZ.det && WZ.det.supported === false)) steps.push(1);
  steps.push(2);
  if (wzScStep()) steps.push(3);
  steps.push(4);
  return steps;
}
/** the wizard starts again after a quit in the middle: what the earlier run left comes back */
function wzResume() {
  if (WZ.resumed) return;
  WZ.resumed = true;
  if (!PREFS.setupPending) return;
  // the SoundCloud answer was saved when Next was pressed on its step (a synced one is not asked: wzSyncedSc).
  // The others come back by themselves: rekordbox's write switch (wzDetect), the folders (the collection's
  // roots), the basics (DATA.settings)
  if (WZ.sc === null && !wzSyncedSc() && DATA && DATA.settings && DATA.settings.sc_choice) WZ.sc = DATA.settings.sc_enabled !== false;
}
const wzReady = () => !(WZ.step === 1 && !WZ.det) && !(WZ.step === 3 && WZ.sc === null && !wzHeldSc());

/* ---------- the folders ---------- */
const wzPathKey = p => String(p || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
/** the folders of the collection, then rekordbox's and the user's own that are not among them */
function wzFolderRows() {
  const roots = (DATA.collection && DATA.collection.roots) || [];
  const rows = roots.map(r => {
    const key = wzPathKey(r.path);
    return { key, path: r.path, root: r, checked: true, sub: WZ.subs[key] ?? !!r.subfolders };
  });
  const seen = new Set(rows.map(r => r.key));
  const covered = key => roots.some(r => r.subfolders && key.startsWith(wzPathKey(r.path) + '/'));
  const proposals = (WZ.det && WZ.det.folders) || [];
  for (const f of [...proposals.map(p => ({ ...p, rb: true })), ...WZ.added.map(path => ({ path }))]) {
    const key = wzPathKey(f.path);
    if (seen.has(key) || WZ.done[key] || (f.rb && covered(key))) continue;
    seen.add(key);
    rows.push({ key, path: f.path, rb: !!f.rb, files: f.files, checked: WZ.picks[key] ?? true, sub: WZ.subs[key] ?? true });
  }
  return rows;
}
function wzAddFolder(path) {
  const key = wzPathKey(path);
  if (!WZ.added.some(p => wzPathKey(p) === key)) WZ.added.push(path);
  WZ.picks[key] = true; delete WZ.done[key]; delete WZ.errs[key];
}

/* ---------- the screens ---------- */
const wzPrivacyHtml = () => `<p class="wl-privacy">${icon('lock')}${th('welcome.privacy')}</p>`;
const wzWelcomeHtml = () => `
    <div class="wl-topbar"></div>
    <button class="btn btn-ghost btn-sm btn-icon wl-theme" id="wl-theme" title="${esc(t('common.theme.title') + ' · ' + t('common.lang.title'))}" onclick="wlThemeMenu(this)">${wlThemeIcon()}</button>
    <div class="welcome-box">
      <span class="brand-mark welcome-mark">${logoSvg()}</span>
      <h2>${th('welcome.wz.title')}</h2>
      <p class="lead">${th('welcome.wz.lead')}</p>
      <div class="card wl-form">
        <button type="button" class="btn btn-primary btn-lg btn-block" id="wz-start" onclick="wzStart()">${icon('arrowRight')}${esc(t('welcome.wz.start'))}</button>
        <div class="wl-or"><span>${esc(t('welcome.or'))}</span></div>
        <button type="button" class="btn btn-block wl-tour" onclick="startTour()">${icon('help')}${esc(t('welcome.tour'))}</button>
        ${typeof cfWelcomeLink === 'function' ? cfWelcomeLink() : ''}
        ${typeof syncWelcomeLink === 'function' ? syncWelcomeLink() : ''}
      </div>
      ${wzPrivacyHtml()}
    </div>`;

function wzRbHtml() {
  const d = WZ.det, page = { title: th('welcome.rb.title'), lead: '', body: '' };
  if (!d) page.lead = spin(t('settings.rbx.checking'));
  else if (d.error) page.body = noteHtml(errHtml(d.error, 'rekordbox'), '', 'amber');
  else if (d.driver === false) page.lead = th('welcome.rb.noDriver');
  else if (!wzRbFound(d)) page.lead = th(d.rb5 ? 'welcome.rb.rb5' : 'welcome.rb.none');
  else {
    page.lead = th(d.db_moved ? 'welcome.rb.moved' : 'welcome.rb.found', { path: shortPath(d.db_path) });
    const running = d.running === true ? th('welcome.rb.running') : d.running === null ? th('welcome.rb.runningUnknown') : '';
    page.body = `<div class="card su-card">${suSection('', th('welcome.rb.read'), '')}${suSection('', '',
      `<label class="st-switch">
         <input type="checkbox" id="wz-write" ${WZ.write ? 'checked' : ''}>
         <span class="st-track" aria-hidden="true"></span>
         <span class="st-lbl"><b>${esc(t('welcome.rb.write'))}</b>
           <span>${th('welcome.rb.writeHint')}</span></span>
       </label>
       ${noteHtml(th('welcome.rb.writeWarn'), '', 'amber')}
       ${running ? noteHtml(running, '', 'plain') : ''}`)}</div>`;
  }
  return page;
}

const wzScanText = () => WZ.scan ? t('welcome.fold.scanning', { probed: I18N.num(WZ.scan.probed), found: I18N.num(WZ.scan.found) }) : '';
/** how far the folders are read: on the folders step and every one after it */
const wzScanHtml = () => `<p class="wz-note" id="wz-scan" role="status" ${WZ.scan ? '' : 'hidden'}>${esc(wzScanText())}</p>`;
function wzFoldersHtml() {
  WZ_ROWS = wzFolderRows();
  const rows = WZ_ROWS.map((r, i) => `<div class="wz-folder">
      <input type="checkbox" id="wz-pick-${i}" data-wz-pick="${i}" ${r.checked ? 'checked' : ''} ${r.root ? 'disabled' : ''}>
      <div class="wz-folder-main">
        <label class="wz-folder-path" for="wz-pick-${i}" title="${esc(r.path)}">${esc(shortPath(r.path))}</label>
        <div class="wz-folder-meta">
          ${r.root ? tag(t('welcome.fold.added'), 'ok') : ''}
          ${r.rb ? `${tag(t('welcome.fold.fromRb'), 'outline')}<span>${esc(tn('welcome.fold.files', r.files))}</span>` : ''}
          <span class="spacer"></span>
          <label class="st-switch st-switch-sm">
            <input type="checkbox" id="wz-sub-${i}" data-wz-sub="${i}" ${r.sub ? 'checked' : ''}>
            <span class="st-track" aria-hidden="true"></span>
            <span class="st-lbl"><span>${esc(t('common.subfolders'))}</span></span>
          </label>
        </div>
        ${WZ.errs[r.key] ? `<div class="wl-err">${wlErrHtml(errText(WZ.errs[r.key]))}</div>` : ''}
      </div>
    </div>`).join('');
  const addBtn = `<button type="button" class="btn" id="wz-addfolder">${icon('plus')}${esc(t('welcome.fold.add'))}</button>`;
  const add = DATA.can_pick ? addBtn : `<div class="fieldrow wz-typedrow">
      <input class="input" id="wz-typed" value="${esc(WZ.typed)}" placeholder="${esc(t('welcome.field.dirExample'))}" aria-label="${esc(t('welcome.field.dir'))}" spellcheck="false" autocomplete="off" autocapitalize="off">
      ${addBtn}
    </div>`;
  return {
    title: th('welcome.fold.title'), lead: th('welcome.fold.text'),
    body: `<div class="card su-card">${rows ? `<section class="su-sec">${rows}</section>` : ''}<section class="su-sec">${add}</section></div>
      ${wzScanHtml()}
      <p class="wz-note">${esc(t('welcome.fold.later'))}</p>`,
  };
}

function wzScHtml() {
  const held = wzHeldSc();   // the saved answer is shown as it is, not offered for change (the sync's state is unknown)
  const val = held ? DATA.settings.sc_enabled !== false : WZ.sc;
  const choice = (v, yes) => `<label class="tr-opt" for="wz-sc-${v}">
      <input type="radio" name="wz-sc" id="wz-sc-${v}" value="${v}" data-wz-sc="${v}"${val === yes ? ' checked' : ''}${held ? ' disabled' : ''}>
      <span class="tr-opt-main"><b>${esc(t('welcome.sc.' + v))}</b><span>${esc(t('welcome.sc.' + v + 'Sub'))}</span></span>
    </label>`;
  const err = WZ.urlErr ? (WZ.urlErr.key ? t(WZ.urlErr.key) : errText(WZ.urlErr)) : '';
  const more = held ? `<p class="wz-note" id="wz-sc-held" role="status">${th('welcome.sc.held')}</p>`
    : WZ.sc === true ? `<div class="field wz-url">
        <label for="wz-url">${esc(t('welcome.field.urlSc'))}</label>
        <input id="wz-url" class="input${err ? ' wl-invalid' : ''}" value="${esc(WZ.url)}" placeholder="${esc(t('welcome.field.urlExample'))}" spellcheck="false" autocomplete="off" autocapitalize="off">
        ${err ? `<div class="wl-err" id="wz-url-err">${wlErrHtml(err)}</div>` : `<div class="hint">${th('welcome.sc.urlOptional')}</div>`}
      </div>
      <p>${th('welcome.sc.signIn')}</p>`
    : WZ.sc === false ? `<p>${th('welcome.sc.noHint')}</p>` : '';
  return {
    title: th('welcome.sc.title'), lead: th('welcome.sc.text'),
    body: `<div class="card su-card">${suSection('', '',
      `<fieldset class="tr-choice wz-sc-choice"><legend class="tr-legend">${esc(t('welcome.sc.title'))}</legend>${choice('yes', true)}${choice('no', false)}</fieldset>
       <p class="wz-note">${th('welcome.sc.other')}</p>
       ${more}`)}</div>`,
  };
}

const wzBasicsPage = () => ({ title: th('setup.title'), lead: th('setup.lead'), body: `<div class="card su-card">${wzBasicsHtml()}</div>` });

const WZ_PAGES = { 1: wzRbHtml, 2: wzFoldersHtml, 3: wzScHtml, 4: wzBasicsPage };
/** the stepper's label of each step (wzSteps numbers) */
const WZ_STEP_KEYS = { 1: 'welcome.wz.stepRb', 2: 'welcome.wz.stepFolders', 3: 'welcome.wz.stepSc', 4: 'welcome.wz.stepBasics' };
function wzStepHtml(steps) {
  const page = WZ_PAGES[WZ.step](), last = WZ.step === 4;
  const label = t(last ? 'welcome.wz.finish' : 'welcome.wz.next');
  const busy = WZ.step === 3 && WZ.sc && WZ.url.trim() ? t('welcome.connecting') : label;
  const cur = steps.indexOf(WZ.step);
  const stepper = `<ol class="wz-step" aria-label="${esc(t('welcome.wz.step', { n: cur + 1, total: steps.length }))}">${steps.map((s, i) =>
    `<li class="${i < cur ? 'done' : i === cur ? 'on' : ''}"${i === cur ? ' aria-current="step"' : ''}><span class="led" aria-hidden="true"></span>${esc(t(WZ_STEP_KEYS[s]))}</li>`).join('')}</ol>`;
  // Next is the form's only submit button: Enter in a field presses it
  return `
    <div class="wl-topbar"></div>
    <div class="welcome-box su-box">
      <form class="wz card wz-panel" id="wz-form" novalidate>
        <div class="wz-head"><span class="brand-mark wz-mark">${logoSvg()}</span><span class="wz-brand">DJ HQ</span>${stepper}</div>
        <h2 id="wz-title" tabindex="-1">${page.title}</h2>
        ${page.lead ? `<p class="lead">${page.lead}</p>` : ''}
        ${page.body}
        ${WZ.step > 2 ? wzScanHtml() : ''}
        <div class="wz-nav">
          ${WZ.step >= 2 ? `<button type="button" class="btn btn-lg" id="wz-back">${icon('arrowLeft')}${esc(t('welcome.wz.back'))}</button>` : ''}
          <span class="spacer"></span>
          <button type="submit" class="btn btn-primary btn-lg" id="wz-next" ${wzReady() ? '' : 'disabled'}>${WZ.busy ? spin(busy) : esc(label)}</button>
        </div>
      </form>
      ${wzPrivacyHtml()}
    </div>`;
}

/* ---------- the keyboard's place across redraws ---------- */
function wzKeepFocus() {
  const a = document.activeElement, box = $('#welcome');
  if (!a || !a.id || !box || !box.contains(a)) return;
  WZ.focus = a.id;
  WZ.caret = a.tagName === 'INPUT' && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
}
/** where a new step puts the keyboard: its first control, never the footer's Next or Finish (which may be below
 *  the fold of a small window); the heading when the step has no control */
function wzFirstControl(root) {
  const one = sel => root.querySelector(sel);
  if (WZ.step === 0) return one('#wz-start');
  if (WZ.step === 3 && !wzHeldSc()) return one('[data-wz-sc]:checked') || one('#wz-sc-yes');
  const usable = [...root.querySelectorAll('#wz-form .su-card input, #wz-form .su-card select, #wz-form .su-card button')]
    .find(el => !el.disabled && el.getClientRects().length);
  return usable || one('#wz-title');
}
/** the element lies inside the wizard's scrolling box and the window */
function wzInView(el) {
  const box = $('#welcome');
  if (!el || !box) return false;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  // a pixel of slack: a scrolled box lands on whole pixels, the button's edge does not
  return r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
}
function wzFocus(root) {
  if (document.querySelector('.overlay, .menu, .tour:not(.out)')) return;
  const find = id => { const el = id && root.querySelector('#' + id); return el && !el.disabled ? el : null; };
  const kept = find(WZ.focus);
  const el = find(WZ.want) || kept || wzFirstControl(root);
  WZ.want = '';
  if (!el) return;
  el.focus({ preventScroll: true });
  // a redraw keeps the page where it is; a place the keyboard goes to for the first time is brought into view
  if (el !== kept) el.scrollIntoView({ block: 'nearest' });
  if (WZ.caret && el.id === WZ.focus) el.setSelectionRange(...WZ.caret);
}

/* ---------- moving through the steps ---------- */
/** a new step: it starts at its top, with the focus on its first control */
function wzShow(step) {
  if (document.activeElement) document.activeElement.blur();
  WZ.step = step; WZ.focus = ''; WZ.caret = null;
  if (step === 1 && WZ.det && WZ.det.error) WZ.det = null;   // the request failed: ask again
  const box = $('#welcome'); if (box) box.scrollTop = 0;   // before the redraw: the focus it sets is then in view
  render();
}
function wzStart() {
  setPref('setupPending', true); setPref('setupWz', true);
  wzShow(wzSteps()[0]);
}
function wzBack() {
  if (WZ.busy) return;
  wzGo(-1);
}
function wzGo(dir) {
  const steps = wzSteps();
  wzShow(steps[steps.indexOf(WZ.step) + dir] || 0);
}
async function wzNext() {
  const w = WZ;
  if (w.busy || !w.step || !wzReady()) return;
  w.busy = true; render();
  let ok = false;
  try { ok = await WZ_SAVE[w.step](w); }
  catch (e) { toast(t('common.saveFailed', { msg: errText(e) }), true); }
  w.busy = false;
  if (!ok) return render();
  if (w.step === 4) return wzFinish();
  wzGo(1);
}
async function wzFinish() {
  setPref('setupDone', true); setPref('setupPending', false); setPref('setupWz', false);
  WZ = wzFresh();
  render();
  if (typeof loadInbox === 'function') loadInbox({ quiet: true });
  if (typeof maybeStartTour === 'function') setTimeout(maybeStartTour, 400);
}

async function wzDetect() {
  const w = WZ;
  if (w.det || w.asking) return;
  w.asking = true;
  let det = null;
  try {
    det = await api('/api/rekordbox', { op: 'detect' });
    // writing may be on already (turned on before a quit in the middle of the wizard): the switch says so
    if (wzRbFound(det) && (await api('/api/rekordbox', { op: 'status' })).on) w.write = w.wrote = true;
  } catch (e) { det = det || { error: e }; }
  w.det = det; w.asking = false;
  if (WZ === w && w.step === 1) render();
}

/* ---------- what Next saves ---------- */
async function wzSaveRb(w) {
  if (!wzRbFound(w.det) || w.write === w.wrote) return true;
  const s = await api('/api/rekordbox', { op: 'set', on: w.write });
  w.wrote = w.write;
  if (typeof rbStatus === 'function') rbStatus(s);
  return true;
}
/** while folders are read: the progress line, asked every 500 ms. Returns what stops it */
/* The folders are read in the background: Next saves them at once (`later`) and a task reads them, so no later step
   waits. WZ_READ outlives the wizard: Finish does not stop a read, nor the link waiting behind it. */
const WZ_READ = { tasks: new Set(), timer: null, links: new Set() };
/** `task` follows the read: GET-like progress every 500 ms to it (the oldest task is the one that reads) and to
 *  #wz-scan; returns its stop */
function wzWatchScan(task) {
  const paint = () => { const el = $('#wz-scan'); if (el) { el.hidden = !WZ.scan; el.textContent = wzScanText(); } };
  WZ_READ.tasks.add(task);
  if (!WZ_READ.timer) {
    let asking = false;
    WZ_READ.timer = setInterval(async () => {
      if (asking) return;
      asking = true;
      try {
        const p = await api('/api/scan/progress', {});
        const [first] = WZ_READ.tasks;
        if (first) {
          WZ.scan = p && p.busy ? p : null; paint();
          if (WZ.scan) { first.done = p.probed; first.total = p.found; qRender(); }
        }
      } catch { /* no progress line */ }
      asking = false;
    }, 500);
  }
  return () => {
    WZ_READ.tasks.delete(task);
    if (WZ_READ.tasks.size) return;
    clearInterval(WZ_READ.timer); WZ_READ.timer = null; WZ.scan = null; paint();
  };
}
/** one read of the folders, as a task; its answer is the view, drawn once it is there */
function wzReadFolders() {
  qTask(t('app.lib.readingFolders'), async task => {
    const stop = wzWatchScan(task);
    try { DATA = await api('/api/collection', { op: 'rescan' }); }
    finally { stop(); }
    render();
  }).catch(e => toast(errText(e), true));
}
/** a link typed while the folders are read is added behind them, as a task; a failure offers the link again */
function wzAddLater(url) {
  if (WZ_READ.links.has(url)) return;
  WZ_READ.links.add(url);
  qTask(t('app.lib.adding'), async () => {
    DATA = await api('/api/library', { op: 'add', url, drop_failed: true });
    if (!DATA.library_known) freshDone(DATA.active, DATA);
    render();
    const unread = unreadableNote(DATA.fetch_report);
    if (unread) toast(t('app.lib.connected') + unread);
    if (!wzActive()) {
      if (typeof maybeStartTour === 'function') setTimeout(maybeStartTour, 400);
      if (typeof loadInbox === 'function') loadInbox({ quiet: true });
    }
  }).catch(async e => {
    try { DATA = await api('/api/state'); render(); } catch {}
    toast(t('app.lib.notAdded', { msg: errText(e) }), true, 0,
      { label: t('app.lib.fixLink'), icon: 'pencil', onclick: () => uiAddLibrary({ url, error: e }) });
  }).finally(() => WZ_READ.links.delete(url));
}
/** a setting saved by a later step, put into DATA here: its answer is no view */
function wzTake(patch) {
  DATA = { ...DATA, settings: { ...DATA.settings, ...patch } };
}
async function wzSaveFolders(w) {
  if (w.typed.trim()) { wzAddFolder(w.typed.trim()); w.typed = ''; }
  w.errs = {};
  const rows = wzFolderRows();
  let changed = false;
  const save = async body => {
    const r = await api('/api/collection', { ...body, later: true });
    DATA = { ...DATA, collection: { ...DATA.collection, roots: r.roots } };
    changed = true;
  };
  try {
    for (const r of rows) {
      if (r.root && r.sub !== !!r.root.subfolders) await save({ op: 'subfolders', id: r.root.id, on: r.sub });
    }
    // the deepest first: a folder inside another ticked one is added before its parent covers it
    const add = rows.filter(r => !r.root && r.checked).sort((a, b) => b.key.length - a.key.length);
    for (const r of add) {
      try {
        await save({ op: 'add_root', dir: r.path, subfolders: r.sub });
        w.done[r.key] = true;
      } catch (e) {
        if (r.rb && e.code === 'folder_inside') w.done[r.key] = true;   // a proposal covered by a folder added already
        else w.errs[r.key] = e;
      }
    }
  } finally {
    if (changed) wzReadFolders();   // after the last folder, so that one added while another read goes is not missed
  }
  return !Object.keys(w.errs).length;
}
/** The link goes in as a new playlist the server keeps only after a good first read (`drop_failed`): a link
 *  whose read fails leaves nothing behind, so a corrected link of either kind is a new add, and No, Back and
 *  Finish have nothing to clean up. */
async function wzSaveSc(w) {
  // the status came while the question was open (the synced answer stands), or has not come and an answer is saved
  // (a joined sync may hold it): nothing is posted
  if (wzSyncedSc() || wzHeldSc()) return true;
  const url = w.sc ? w.url.trim() : '';
  w.urlErr = null;
  if (url && !wlLooksLikeSoundCloud(url)) { w.urlErr = { key: 'welcome.field.errNotSc' }; w.want = 'wz-url'; return false; }
  await api('/api/settings', { sc_enabled: w.sc, later: true });
  wzTake({ sc_enabled: w.sc, sc_choice: true });
  w.scOwn = true;
  if (!url) return true;
  // while the folders are read the link does not hold the wizard
  if (WZ_READ.tasks.size) { wzAddLater(url); return true; }
  try {
    DATA = await api('/api/library', { op: 'add', url, drop_failed: true });
    if (!DATA.library_known) freshDone(DATA.active, DATA);
    const unread = unreadableNote(DATA.fetch_report);
    if (unread) toast(t('app.lib.connected') + unread);
    return true;
  } catch (e) {
    w.urlErr = e; w.want = 'wz-url';
    try { DATA = await api('/api/state'); } catch {}
    return false;
  }
}
const WZ_SAVE = { 1: wzSaveRb, 2: wzSaveFolders, 3: wzSaveSc, 4: w => wzSaveBasics(w) };

function wzWire(root) {
  const form = root.querySelector('#wz-form'); if (!form) return;
  const on = (sel, ev, fn) => form.querySelectorAll(sel).forEach(el => { el[ev] = fn; });
  form.onsubmit = e => {
    e.preventDefault();
    // Enter in a field of the last step finishes only from Finish or with Finish in view: not blind, from below the fold
    const fin = form.querySelector('#wz-next');
    if (WZ.step === 4 && fin && document.activeElement !== fin && !wzInView(fin)) return fin.scrollIntoView({ block: 'nearest' });
    wzNext();
  };
  on('#wz-back', 'onclick', () => wzBack());
  on('#wz-write', 'onchange', e => { WZ.write = e.target.checked; });
  // the folders
  on('[data-wz-pick]', 'onchange', e => {
    const key = WZ_ROWS[e.target.dataset.wzPick].key;
    WZ.picks[key] = e.target.checked;
    if (WZ.errs[key]) { delete WZ.errs[key]; render(); }
  });
  on('[data-wz-sub]', 'onchange', e => { WZ.subs[WZ_ROWS[e.target.dataset.wzSub].key] = e.target.checked; });
  const addTyped = () => {
    const p = WZ.typed.trim();
    if (!p) return form.querySelector('#wz-typed').focus();
    wzAddFolder(p); WZ.typed = ''; render();
  };
  on('#wz-typed', 'oninput', e => { WZ.typed = e.target.value; });
  on('#wz-typed', 'onkeydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } });
  on('#wz-addfolder', 'onclick', async e => {
    if (!DATA.can_pick) return addTyped();
    const b = e.currentTarget; b.disabled = true;
    try { const r = await api('/api/pick-folder', {}); if (r.path) { wzAddFolder(r.path); render(); } }
    catch (err) { toast(t('common.pickerFailed', { msg: errText(err) }), true); }
    b.disabled = false;
  });
  // SoundCloud
  on('[data-wz-sc]', 'onchange', e => { if (wzHeldSc()) return; WZ.sc = e.target.value === 'yes'; WZ.urlErr = null; render(); });
  on('#wz-url', 'oninput', e => { WZ.url = e.target.value; if (WZ.urlErr) { WZ.urlErr = null; render(); } });
  if (WZ.step === 4) wzBasicsWire(form);
  if (WZ.busy) form.querySelectorAll('input, button, select').forEach(el => { el.disabled = true; });
}

/* ---------- the page ---------- */
PAGES.welcome = {
  body: () => {
    wzResume();
    wzKeepFocus();
    if (!WZ.step) return wzWelcomeHtml();
    const steps = wzSteps();
    WZ.scAsked = wzScMode();
    if (!steps.includes(WZ.step)) WZ.step = steps.find(n => n > WZ.step) || 4;   // a step that turned out not to apply
    return wzStepHtml(steps);
  },

  after: () => {
    const root = $('#welcome'); if (!root) return;
    wzWire(root);
    wzFocus(root);
    wlWatchTheme();
    if (WZ.step === 1) wzDetect();
  },

  /** a library exists but its playlist was never fetched (or the first fetch failed) */
  noData: () => {
    const lib = (DATA.libraries || []).find(l => l.id === DATA.active);
    // until the first fetch the server names a playlist by its id ("lib2"): then the text names none
    const named = !!(lib && lib.name && lib.name !== lib.id);
    // the collection folders, shown as the sidebar card shows them; no line when there are none
    const roots = (DATA.collection && DATA.collection.roots) || [];
    const first = roots.length ? `<span class="wl-path">${esc(shortPath(roots[0].path))}</span>` : '';
    const dirs = roots.length > 1 ? th('app.lib.dirMore', { dir: I18N.raw(first), n: I18N.num(roots.length - 1) }) : first;
    const dirsTip = roots.map(r => r.path + (r.subfolders ? ' ' + t('app.lib.withSubfolders') : '')).join('\n');
    // a fetch in flight (the start's, the timer's or a press): the button says so, a press joins it
    const fetching = plStatus().kind === 'busy';
    const ext = extSource(libSource());
    return `
    <div class="wl-nodata">
      <div class="empty">
        <h4>${esc(t('app.head.noData'))}</h4>
        <p>${named ? th(extKey(ext, 'welcome.noData.textLib'), { name: lib.name }) : th(extKey(ext, 'welcome.noData.text'))}</p>
        <div class="acts">
          <button class="btn btn-primary" data-fetch="welcome.noData.fetch" aria-disabled="${fetching}" onclick="manualRefresh()">${fetching ? spin(t('app.fresh.fetching')) : icon('refresh') + esc(t('welcome.noData.fetch'))}</button>
          ${lib ? `<button class="btn" onclick="stChangeLink()" title="${esc(t(extKey(ext, 'welcome.noData.changeLinkHint')))}">${icon('link')}${esc(t('common.changeLink'))}</button>` : ''}
          ${ext && lib && lib.url ? `<button class="btn" onclick="window.open(${idArg(extLink(lib.url))}, '_blank', 'noopener')">${icon('external')}${esc(t(ext.open))}</button>` : ''}
          ${!ext && DATA.playlist_url ? `<a class="btn" href="${esc(DATA.playlist_url)}" target="_blank" rel="noopener">${icon('external')}${esc(t('common.openOnSoundCloud'))}</a>` : ''}
        </div>
      </div>
      <div class="wl-hints">
        <div class="wl-hint">${icon('check')}<span>${th(ext ? ext.hint : 'welcome.noData.hintPublic')}</span></div>
        <div class="wl-hint">${icon('check')}<span>${th('welcome.noData.hintNet')}</span></div>
        ${roots.length ? `<div class="wl-hint">${icon('folder')}<span>${tnh('welcome.noData.hintFolder', roots.length, { path: I18N.raw(`<span title="${esc(dirsTip)}">${dirs}</span>`) })}</span></div>` : ''}
      </div>
    </div>`;
  },

  /** /api/state itself failed (e: the Error from api(), or a message): the reason in the user's language,
   *  this system's permission hint when it is one, and Try again, which asks for the data once more (bootRetry) */
  loadError: e => {
    const perm = /operation not permitted|EPERM|EACCES|permission denied/i.test(String((e && e.message) || e || ''));
    return `
    <div class="welcome-box">
      <div class="card wl-error">
        <div class="empty">
          <h4>${icon('alert', 'em-err')}<span>${esc(t('welcome.loadError.title'))}</span></h4>
          <p class="wl-errmsg">${errHtml(e)}</p>
          <div class="acts"><button class="btn btn-primary" id="wl-retry" onclick="bootRetry()">${icon('refresh')}${esc(t('common.tryAgain'))}</button></div>
        </div>
        ${perm ? noteHtml(APP.platform === 'darwin' ? th('welcome.loadError.perm')
          : APP.platform === 'win32' ? th('welcome.loadError.permWin') : th('welcome.loadError.permOther'), '', 'amber') : ''}
      </div>
    </div>`;
  },
};

/* ---------- "Add a library" dialog (sidebar + library menu) ---------- */
/** the add errors that are about the folder (userDir and the sync folder's guard) */
const WL_FOLDER_ERRS = ['no_folder', 'folder_not_found', 'root_in_sync_folder'];
/** "Add a playlist": the link, and a folder only when the files are elsewhere. The link is read while the dialog
 *  waits: a wrong one leaves it open with the reason at its field, and a failed add leaves nothing behind.
 *  `pre` {url, error}: a link that failed before, shown with its error */
function uiAddLibrary(pre) {
  let closed = false;
  return dialog({
    title: th('welcome.add.title'),
    sub: th('welcome.add.sub'),
    body: `<div class="wl-form" id="al-form">${wlFieldsHtml('al', { other: true })}</div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" data-a="ok">${icon('plus')}${esc(t('app.lib.add'))}</button>`,
    open(dlg, done) {
      const form = dlg.querySelector('#al-form');
      const { url } = wlWire(form, 'al');
      if (typeof tdChooseWire === 'function') tdChooseWire(form, 'al');
      const ok = dlg.querySelector('[data-a=ok]');
      let busy = false;
      const lock = on => {
        busy = on;
        for (const el of form.querySelectorAll('input, button')) el.disabled = on;
        ok.disabled = on;
        ok.innerHTML = on ? spin(t('welcome.add.checking')) : `${icon('plus')}${esc(t('app.lib.add'))}`;
      };
      const failed = e => wlError(form, 'al', WL_FOLDER_ERRS.includes(e.code) ? 'dir' : 'url', errText(e));
      const submit = async () => {
        if (busy) return;
        const v = wlValidate(form, 'al', { other: true });
        if (!v) return;
        lock(true);
        dlg.querySelector('[data-close]').focus();
        let view;
        try { view = await api('/api/library', { op: 'add', url: v.url, ...(v.dir ? { dir: v.dir } : {}), drop_failed: true }); }
        catch (e) {
          if (closed) return libraryAddFailed(e);
          // a playlist that was here unread stays, and the server names it
          if (e.vars && e.vars.library) try { DATA = await api('/api/state'); render(); } catch {}
          lock(false);
          return failed(e);
        }
        done(true);
        libraryAdded(view);
      };
      ok.onclick = submit;
      dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } });
      url.focus();
      if (pre && pre.url) { url.value = pre.url; if (pre.error) failed(pre.error); }
    },
  }).then(r => { closed = true; return r; });
}
