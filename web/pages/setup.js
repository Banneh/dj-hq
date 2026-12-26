/* The last step of the first-run wizard, the basics (welcome.js draws the wizard around them): the
   downloads folder and auto-move, the target player, WAV or AIFF. Every control saves straight away
   through the same API calls Settings uses; Finish only adds a typed folder that was not saved yet. */

/* one row of a wizard card, laid out as a Settings row: name, what it does, controls, on one left edge.
   An empty name or text is left out */
function suSection(title, text, controls) {
  return `<section class="su-sec">
    <div class="su-main">${title ? `<h3>${title}</h3>` : ''}${text ? `<p>${text}</p>` : ''}${controls ? `<div class="su-controls">${controls}</div>` : ''}</div>
  </section>`;
}

function wzBasicsHtml() {
  const S = DATA.settings || {};
  const canPick = !!DATA.can_pick;
  const inbox = S.inbox_dir || S.inbox_default || '~/Downloads';

  const downloads = suSection(th('setup.downloads.title'), th('setup.downloads.text'),
    `<div class="st-path-row">
       <div class="path" title="${esc(inbox)}">${icon('folder')}<span>${esc(shortPath(inbox))}</span>${S.inbox_custom ? '' : tag(t('common.defaultTag'), 'outline')}</div>
       ${canPick ? `<button type="button" class="btn btn-sm" id="su-inbox-browse">${icon('folder')}${esc(t('setup.downloads.change'))}</button>`
                 : `<button type="button" class="btn btn-sm" id="su-inbox-type">${icon('pencil')}${esc(t('setup.downloads.change'))}</button>`}
     </div>
     <div class="fieldrow su-inboxrow" id="su-inboxrow" ${WZ.inboxOpen ? '' : 'hidden'}>
       <input class="input" id="su-inbox" value="${esc(WZ.inboxTyped)}" placeholder="${esc(t('setup.downloads.placeholder'))}" spellcheck="false" autocomplete="off">
       <button type="button" class="btn" id="su-inbox-save">${icon('check')}${esc(t('setup.downloads.use'))}</button>
     </div>
     <label class="st-switch">
       <input type="checkbox" id="su-auto" ${S.auto_move ? 'checked' : ''}>
       <span class="st-track" aria-hidden="true"></span>
       <span class="st-lbl"><b>${esc(t('common.autoMove'))}</b>
         <span>${th('setup.downloads.autoText')}</span></span>
     </label>`);

  const player = suSection(th('setup.player.title'), th('setup.player.text'),
    `<div class="select-wrap st-select"><select id="su-device" aria-label="${esc(t('setup.player.label'))}">${
      (DATA.devices || []).map(d => `<option value="${esc(d.id)}"${d.id === DATA.device ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select></div>`);

  // WAV or AIFF: off unless the user turns it on here (or later in Settings)
  const aiff = suSection(th('setup.aiff.title'), th('setup.aiff.text'),
    `<label class="st-switch">
       <input type="checkbox" id="su-aiff" ${S.aiff_auto ? 'checked' : ''}>
       <span class="st-track" aria-hidden="true"></span>
       <span class="st-lbl"><b>${esc(t('setup.aiff.switch'))}</b>
         <span>${th('setup.aiff.switchText')}</span></span>
     </label>`);

  return downloads + player + aiff;
}

function wzBasicsWire(root) {
  const on = (id, ev, fn) => { const el = root.querySelector(id); if (el) el[ev] = fn; };
  on('#su-inbox-browse', 'onclick', async e => {
    const b = e.currentTarget; b.disabled = true;
    try { const r = await api('/api/pick-folder', {}); if (r.path) await suSave({ inbox_dir: r.path }, t('common.watchingDownloads', { dir: shortPath(r.path) })); }
    catch (err) { toast(t('common.pickerFailed', { msg: errText(err) }), true); }
    b.disabled = false;
  });
  on('#su-inbox-type', 'onclick', () => {
    WZ.inboxOpen = true;
    const row = root.querySelector('#su-inboxrow'); row.hidden = false; row.querySelector('input').focus();
  });
  const saveTyped = async () => {
    const p = WZ.inboxTyped.trim(); if (!p) return;
    const w = WZ;
    if (await suSave({ inbox_dir: p }, t('common.watchingDownloads', { dir: shortPath(p) }))) { w.inboxOpen = false; w.inboxTyped = ''; render(); }
  };
  on('#su-inbox-save', 'onclick', saveTyped);
  on('#su-inbox', 'oninput', e => { WZ.inboxTyped = e.target.value; });
  on('#su-inbox', 'onkeydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveTyped(); } });
  on('#su-auto', 'onchange', e => suSave({ auto_move: !!e.target.checked }, t(e.target.checked ? 'setup.downloads.autoOn' : 'setup.downloads.autoOff')));
  on('#su-aiff', 'onchange', e => suSave({ aiff_auto: !!e.target.checked }, t(e.target.checked ? 'setup.aiff.on' : 'setup.aiff.off')));
  on('#su-device', 'onchange', async e => {
    const device = e.target.value;
    try { await api('/api/device', { device, later: true }); DATA = { ...DATA, device }; render(); }
    catch (err) { toast(t('common.saveFailed', { msg: errText(err) }), true); render(); }
  });
}

/** true when saved */
async function suSave(patch, msg) {
  try { await suPost(patch); render(); if (msg) toast(msg); return true; }
  catch (e) { toast(t('common.saveFailed', { msg: errText(e) }), true); render(); return false; }
}
/** saved at once, also while the folders are read; DATA.settings follows here, the answer being no view */
async function suPost(patch) {
  await api('/api/settings', { ...patch, later: true });
  wzTake('inbox_dir' in patch ? { ...patch, inbox_custom: !!patch.inbox_dir } : patch);
}

/** Finish: a folder typed but not yet put to use is saved too (a failure keeps the step) */
async function wzSaveBasics(w) {
  const dir = w.inboxOpen ? w.inboxTyped.trim() : '';
  if (dir) await suPost({ inbox_dir: dir });
  return true;
}
