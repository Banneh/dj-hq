/* Page: Prepare for player — pick the target player, write tags, convert incompatible
   files (with backup / restore) and export the rekordbox playlist XML.
   The page is one bar of actions (each with the files it takes), the files that still need
   something, and a short list of the other actions under it; More actions holds every action.
   Also owns the global exportXml() used by the sidebar library menu. */

const ppDevice = () => (DATA.devices || []).find(d => d.id === DATA.device) || { label: '' };   // no label: the "…Any" keys
/** a sentence naming the target player: key with {player}, or the "your player" key when none is known */
const ppOn = (key, anyKey, html) => { const p = ppDevice().label, f = html ? th : t; return p ? f(key, { player: p }) : f(anyKey); };

/* ---------- what the page knows beyond the view ---------- */
/** the last look at the files from here (Change, Rescan): state '' | 'checking' | 'failed', err: why it failed */
let PP_CHECK = { state: '', err: null };
/** the conversion while it runs: {done, total, run} from GET /api/tag/progress (done counts a file as it starts), else null */
let PP_CONV = null, PP_CONV_ASKING = false, PP_CONV_SEQ = 0;
/** the last conversion's outcome, shown where Convert files was until closed: {run, report, error, open, last, lastOpen}.
 *  `report` is only ever this attempt's: its answer, or the server's report that carries this attempt's run id.
 *  `last` is an earlier run's report ({report, started}), shown only behind its own button and labelled as such. */
let PP_CONV_OUT = null;
/** an id for one attempt at Convert files: the server keeps it with the run it starts (GET /api/tag/progress `run`) */
const ppConvRunId = () => `conv-${Date.now().toString(36)}-${++PP_CONV_SEQ}-${Math.random().toString(36).slice(2, 8)}`;

/* files in the folder that still need something before they are player-ready */
function ppAttention() {
  const durs = new Map((DATA.local_files || []).map(f => [f.name, f.dur]));
  const rows = [];
  for (const t of DATA.tracks) if (t.file && (t.tagged === false || t.incompat))
    rows.push({ name: t.file, disp: t.file_disp || t.file, path: t.path, title: t.title, artist: t.artist, tagged: t.tagged, incompat: t.incompat, lossy: t.lossy, dur: durs.get(t.file) || '', art: t.art, url: t.url, gone: t.gone,
                cloud_only: !!t.cloud_only, unprobed: !!t.unprobed });
  return rows;
}
function ppIssueTags(r) {
  const p = ppDevice().label;
  return fileIssueTags(r, p ? t('prepare.convertTip', { player: p }) : t('tags.convertTip')).join('');
}
/** a file's row: line 1 the track, line 2 the artist · ▶ the file's name; the reason; the length */
function ppRow(r) {
  const disp = r.disp || r.name, head = r.title || disp.slice(Math.max(disp.lastIndexOf('/'), disp.lastIndexOf('\\')) + 1);   // a file not in the playlist: its name
  // line 2 as in the other lists: artist · ▶ file name, the folder giving way first (fileNameHtml in app.js)
  const who = r.title ? esc(r.artist || '') : `<span class="via">${esc(t('tags.notInPlaylist'))}</span>`;
  return `<div class="tr pp-tr" role="row">
    ${r.art ? artHtml({ art: r.art, url: r.url, gone: r.gone }) : `<span class="pp-fico">${icon('music')}</span>`}
    <div class="t-meta" role="cell">
      <div class="t-title"><span title="${esc(head)}">${esc(head)}</span></div>
      <div class="t-sub has-file">${who ? `<span class="t-artist">${who}</span><span class="t-dot">·</span>` : ''}<span class="t-file">${
        playBtn(filePath(r, r.name), head, r.artist || '') || `<span class="ic">${icon('music')}</span>`}${fileNameHtml(disp, { title: r.path || r.name })}</span></div>
    </div>
    <div class="pp-issues" role="cell">${ppIssueTags(r)}</div>
    <span class="dur tnum" role="cell">${esc(r.dur)}</span>
  </div>`;
}

/** what the running task says and how far its bar is filled, or null when nothing runs */
function ppJobNow() {
  if (!PP_CONV && !PP_ALL) return null;
  const p = PP_CONV || PP_ALL;
  const text = PP_CONV ? (PP_CONV.total ? t('prepare.st.progress', { i: I18N.num(Math.max(1, PP_CONV.done)), n: I18N.num(PP_CONV.total) }) : t('prepare.converting')) : ppAllText();
  const pct = p.total ? Math.min(100, Math.round(100 * (PP_CONV ? Math.max(0, p.done - 1) : p.done) / p.total)) : 0;
  return { text, pct };
}
function ppJobHtml() {
  const s = ppJobNow(); if (!s) return '';
  const det = typeof qToggle === 'function' ? `<button class="btn btn-sm btn-ghost" id="pp-run-det" onclick="qToggle(this)">${esc(t('prepare.ops.details'))}</button>` : '';
  return `<div class="pp-job" id="pp-run" role="status"><span class="pp-job-tx"><span class="spin"></span> <span class="pp-job-t">${esc(s.text)}</span></span>
    <span class="pp-job-bar" aria-hidden="true"><i style="width:${s.pct}%"></i></span>${det}</div>`;
}
/** the task's count changed: its sentence and its bar change where they are, nothing else is drawn again,
 *  so Details (or whatever has the focus) keeps it */
function ppJobPaint() {
  const b = $('#pp-run'), s = ppJobNow(); if (!b || !s) return;
  const tx = b.querySelector('.pp-job-t'), bar = b.querySelector('.pp-job-bar i');
  if (tx && tx.textContent !== s.text) tx.textContent = s.text;
  if (bar) bar.style.width = s.pct + '%';
}

/** what one conversion report says: its sentences, tone, failed files, confirmed new extensions and backup folder */
function ppRepSay(r) {
  const items = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
  const parts = [];
  let kind = 'green', ico = 'checkCircle';
  if (r.stopped) { parts.push(esc(t('prepare.rep.stopped')) + ' ' + esc(t('common.runStopped', { msg: errText(r.stopped) }))); kind = 'amber'; ico = 'alert'; }
  if (!items.length && !r.skipped) parts.push(esc(t('prepare.rep.done', { done: I18N.num(r.done || 0) })));
  else {
    parts.push(esc(t('prepare.rep.converted', { done: I18N.num(r.done || 0) })));
    if (r.skipped) parts.push(esc(t('prepare.rep.skipped', { skipped: I18N.num(r.skipped) })));
    if (items.length) { parts.push(esc(t('prepare.rep.errors', { errors: I18N.num(items.length) }))); kind = 'amber'; ico = 'alert'; }
  }
  if (r.cloud_only) parts.push(esc(t('prepare.rep.cloud', { n: I18N.num(r.cloud_only) })));
  // a new extension only when the report confirms it: then the rekordbox export needs updating
  const ext = [r.aiff ? esc(t('prepare.rep.aiff', { n: I18N.num(r.aiff) })) : '', r.wav ? esc(t('prepare.rep.wav', { n: I18N.num(r.wav) })) : ''].filter(Boolean).join(' ');
  const bdir = r.backup_dir && r.done ? `<div class="pp-rep-path"><span>${esc(t('prepare.rep.backup'))}</span> <bdi title="${esc(r.backup_dir)}">${esc(shortPath(r.backup_dir))}</bdi></div>` : '';
  return { parts, kind, ico, items, ext, bdir };
}
/** the conversion's report where its button was. After a failed request only this attempt's own report counts;
 *  an earlier run's report is offered behind "Show the last report", inside a block that says whose it is */
function ppConvOutHtml() {
  const o = PP_CONV_OUT;
  if (!o) return '';
  const r = o.report || null, s = r ? ppRepSay(r) : { parts: [], kind: 'green', ico: 'checkCircle', items: [], ext: '', bdir: '' };
  if (o.error) { s.parts.unshift(esc(t('prepare.rep.failed')) + ' ' + esc(errText(o.error))); s.kind = 'red'; s.ico = 'alert'; }
  const last = !r && o.last && o.last.report ? o.last : null;
  const acts = [
    s.ext ? `<button class="btn btn-sm" onclick="ppOpenRules()">${esc(t('prepare.rep.exportSettings'))}</button>` : '',
    s.items.length ? `<button class="btn btn-sm btn-ghost" aria-expanded="${!!o.open}" aria-controls="pp-rep-list" onclick="ppConvDetails()">${esc(t(o.open ? 'prepare.rep.hide' : 'prepare.rep.details'))}</button>` : '',
    last ? `<button class="btn btn-sm btn-ghost" id="pp-rep-lastb" aria-expanded="${!!o.lastOpen}" aria-controls="pp-rep-last" onclick="ppConvLast()">${esc(t(o.lastOpen ? 'prepare.rep.lastHide' : 'prepare.rep.lastShow'))}</button>` : '',
    `<button class="btn btn-sm btn-ghost btn-icon" onclick="ppConvClose()" title="${esc(t('prepare.rep.close'))}" aria-label="${esc(t('prepare.rep.close'))}">${icon('x')}</button>`,
  ].join('');
  const list = s.items.length && o.open ? `<ul class="pp-rep-list" id="pp-rep-list">${s.items.map(x => `<li>${esc(typeof x === 'string' ? x : errLine(x))}</li>`).join('')}</ul>` : '';
  let lastHtml = '';
  if (last && o.lastOpen) {
    const l = ppRepSay(last.report), when = last.started ? `${fmtDate(last.started)} ${fmtTime(last.started)}` : '';
    lastHtml = `<div class="pp-rep-last" id="pp-rep-last"><p class="pp-rep-last-h">${esc(when ? t('prepare.rep.lastWhen', { when }) : t('prepare.rep.lastAny'))}</p>
      <p>${l.parts.join(' ')}</p>${l.ext ? `<p>${l.ext}</p>` : ''}${l.bdir}</div>`;
  }
  return `<div class="pp-rep" id="pp-conv-out" tabindex="-1">${noteHtml(`<p>${s.parts.join(' ')}</p>${s.ext ? `<p>${s.ext}</p>` : ''}${s.bdir}${list}${lastHtml}`, acts, s.kind, s.ico)}</div>`;
}
function ppConvDetails() { if (!PP_CONV_OUT) return; PP_CONV_OUT.open = !PP_CONV_OUT.open; render(); const b = document.querySelector('#pp-conv-out [aria-controls="pp-rep-list"]'); if (b) b.focus(); }
function ppConvLast() { if (!PP_CONV_OUT) return; PP_CONV_OUT.lastOpen = !PP_CONV_OUT.lastOpen; render(); const b = $('#pp-rep-lastb'); if (b) b.focus(); }
function ppConvClose() { PP_CONV_OUT = null; render(); const b = $('#pp-convert') || $('#pp-more'); if (b) b.focus(); }

PAGES.prepare = {
  title: () => t('prepare.title'),
  // the player the files are checked for: one line under the title, Change opens the list
  sub: () => {
    const p = ppDevice().label;
    return factsHtml([p ? th('prepare.player', { player: p }) : esc(t('prepare.playerAny')),
      `<a href="#" class="pp-change" onclick="event.preventDefault();ppDevicePop(this)" aria-haspopup="dialog">${esc(t('prepare.change'))}</a>`]);
  },
  search: false,
  body: () => {
    const n = DATA.untagged || 0, c = DATA.incompatible || 0;
    const rows = ppAttention();
    ppAllResume();   // once: a run started before a reload
    const busy = !!(PP_ALL || PP_CONV);
    const busyTip = busy ? esc(PP_CONV ? errText({ code: 'convert_running' }) : errText({ code: ppRunCode() })) : '';
    // the bar: an action shows only with files to take, each with their number; one accent, tags first, then convert
    const acts = [];
    if (n) acts.push(`<button class="btn btn-primary" id="pp-tag" onclick="ppTag()" ${busy ? 'disabled' : ''} title="${busyTip || esc(t('prepare.ops.tagsTip'))}">${icon('tag')}${esc(t('tags.writeTags'))} ${badge(I18N.num(n))}</button>`);
    if (c || PP_CONV) acts.push(`<button class="btn${n ? '' : ' btn-primary'}" id="pp-convert" onclick="ppConvert()" ${busy ? 'disabled' : ''} title="${busyTip || esc(t('prepare.ops.convertTip'))}">${
      PP_CONV ? spin(t('prepare.converting')) : `${icon('sliders')}${esc(t('prepare.ops.convert'))} ${badge(I18N.num(c))}`}</button>`);
    acts.push(`<button class="btn pp-more" id="pp-more" onclick="ppMore(this)" aria-haspopup="menu">${icon('more')}${esc(t('prepare.more'))}</button>`);
    // this playlist's files a cloud drive keeps only online: every run here leaves them out (how to keep them: sync.js)
    const co = Number(DATA.cloud_only) || 0;
    const cloud = co ? `<span class="pp-skip" title="${esc(tn('prepare.cloudOnly', co).replace(/<[^>]+>/g, ''))}">${icon('cloud')}<span>${esc(t('prepare.st.cloud', { n: I18N.num(co) }))}</span>${
      typeof syncKeepHelp === 'function' ? `<button class="btn btn-sm btn-ghost" onclick="syncKeepHelp(syncMainProvider())">${esc(t('prepare.st.cloudHow'))}</button>` : ''}</span>` : '';
    const bar = `<div class="pp-ops" aria-label="${esc(t('prepare.ops.label'))}">${acts.join('')}${cloud}</div>`;
    // Do everything (pages/doall.js; nothing while it is switched off): over the list while it runs, under it at rest
    const doAll = typeof daCardHtml === 'function' ? daCardHtml() : '';
    const daNow = !!doAll && typeof daKind === 'function' && daKind() === 'running';
    // the list, or one sentence for what it would hold
    const stale = PP_CHECK.state === 'failed' && rows.length ? `<span class="pp-stale">${esc(t('prepare.list.stale'))}</span>` : '';
    const check = PP_CHECK.state === 'checking' ? `<div class="pp-check" role="status">${spin(t('prepare.st.checking'))}</div>`
      : PP_CHECK.state === 'failed' ? noteHtml(`<p>${esc(t('prepare.st.failed'))}${PP_CHECK.err ? ' ' + esc(errText(PP_CHECK.err)) : ''}</p>`,
        `<button class="btn btn-sm" onclick="ppRescan()">${icon('refresh')}${esc(t('prepare.st.rescan'))}</button>`, 'red', 'alert') : '';
    const head = `<div class="section pp-head"><span>${esc(t('prepare.attention'))}</span>${rows.length ? ' ' + badge(I18N.num(rows.length)) : ''}${stale}</div>`;
    const list = rows.length ? `
      <div class="table pp-table" role="table" aria-label="${esc(t('prepare.attention'))}">
        <div class="thead pp-tr" role="row"><span></span><span role="columnheader">${esc(t('prepare.list.track'))}</span><span role="columnheader">${esc(t('prepare.needed'))}</span><span class="r" role="columnheader">${esc(t('common.length'))}</span></div>
        ${rows.map(ppRow).join('')}
      </div>` : `<div class="table pp-state">${ppStateHtml()}</div>`;
    // the other actions, short: file names, rekordbox (its settings: the state of the link is read there), the conversion rules
    const rn = DATA.renames || 0;
    const aux = `<div class="pp-aux" aria-label="${esc(t('prepare.aux.label'))}">
      <div class="pp-aux-row"><span class="pp-aux-h">${esc(t('prepare.rename.title'))}</span>
        <span class="pp-aux-v">${esc(rn ? tn('prepare.rename.differ', rn).replace(/<[^>]+>/g, '') : t('prepare.rename.allNamed'))}</span>
        <span class="pp-aux-acts">${DATA.have ? `<button class="btn btn-sm" id="pp-rename" onclick="openRename()" ${busy ? 'disabled' : ''}>${icon('pencil')}${esc(t('prepare.rename.button'))}</button>` : ''}</span></div>
      <div class="pp-aux-row"><span class="pp-aux-h">rekordbox</span><span class="pp-aux-v"></span>
        <span class="pp-aux-acts"><button class="btn btn-sm" onclick="ppRbSettings()">${icon('settings')}${esc(t('prepare.aux.rbSettings'))}</button>${
          DATA.have ? `<button class="btn btn-sm" id="pp-export" onclick="exportXml()">${icon('upload')}${esc(t('prepare.aux.export'))}</button>` : ''}</span></div>
      <div class="pp-aux-row"><span class="pp-aux-h">${esc(t('prepare.rules.title'))}</span><span class="pp-aux-v"></span>
        <span class="pp-aux-acts"><button class="btn btn-sm" onclick="ppOpenRules()" aria-label="${esc(t('prepare.aux.rulesLabel'))}">${icon('swap')}${esc(t('prepare.aux.rulesEdit'))}</button></span></div>
    </div>`;
    return bar + ppConvOutHtml() + ppJobHtml() + (daNow ? doAll : '') + head + check + list + aux + (daNow ? '' : doAll);
  },
};
/** the list is empty: why, in one sentence. Ready only for files read here, with nothing running and nothing left unread */
function ppStateHtml() {
  const have = (DATA.tracks || []).some(x => x.file);
  if (!have || !(DATA.local_count || 0)) return emptyHtml({ ico: 'folder', title: esc(t('prepare.st.empty')),
    acts: `<button class="btn btn-sm" onclick="go('collection')">${icon('folder')}${esc(t('prepare.st.openColl'))}</button>` });
  if (PP_CHECK.state || PP_ALL || PP_CONV) return '';   // the line over the list says what goes on
  const unread = (DATA.tracks || []).filter(x => x.file && (x.unprobed || x.cloud_only)).length;
  const local = (DATA.tracks || []).some(x => x.file && !x.unprobed && !x.cloud_only);
  if (unread && !local) return emptyHtml({ ico: 'cloud', title: esc(t('prepare.st.cloud', { n: I18N.num(unread) })) });
  return emptyHtml({ ico: 'checkCircle', kind: 'green', title: esc(t(unread ? 'prepare.st.readyLocal' : 'prepare.st.ready')) });
}
/** Settings, at the file conversion rules (the card that holds their controls) */
function ppOpenRules() {
  go('settings');
  setTimeout(() => { const c = document.getElementById('st-aiff-convert'); const box = c && (c.closest('.card, .st-card, section') || c); if (box) box.scrollIntoView({ block: 'start' }); }, 50);
}
/** Settings, at rekordbox: the state of the link is read there */
function ppRbSettings() { go('settings'); setTimeout(() => { if (typeof stJump === 'function') stJump('integrations'); }, 300); }
/** Change next to the player's name: the list of players in a small popover */
function ppDevicePop(anchor) {
  const m = showPopover(anchor, `<div class="pop-title">${esc(t('prepare.device.title'))}</div>
    <div class="pp-dev-pop"><div class="select-wrap pp-select"><select id="pp-device" aria-label="${esc(t('prepare.device.title'))}" onchange="ppSetDevice(this.value)">${
      (DATA.devices || []).map(d => `<option value="${esc(d.id)}"${d.id === DATA.device ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select></div>
    <p class="pop-tx">${th('prepare.device.text')}</p></div>`, { cls: 'pp-dev' });
  const sel = m && m.querySelector('select'); if (sel) sel.focus();
}
/** More actions: every action of the page, those with nothing to do left out (the bar shows the first ones too) */
function ppMore(anchor) {
  const files = DATA.local_count || 0, nc = DATA.name_checks || 0, na = (DATA.art && DATA.art.add) || 0, b = DATA.backups || 0;
  const free = !PP_ALL && !PP_ALL_ASKING && !PP_CONV;
  const cm = (DATA.tracks || []).filter(r => r.check_match).length;   // Check file, one at a time (pages/checkfile.js)
  const items = [
    { label: t('names.title') + (nc ? ` (${I18N.num(nc)})` : ''), icon: 'listMusic', hint: t(nc ? 'prepare.tags.checkTip' : 'prepare.tags.checkAllTip'), onclick: () => openCheckNames(nc ? 'check' : 'all') },
    ...(cm ? [{ label: t('playlist.check.menu') + ` (${I18N.num(cm)})`, icon: 'link', hint: t('playlist.check.menuTip'), onclick: () => openCheckMatch() }] : []),
    ...(files && free ? [{ label: t('prepare.tags.all'), icon: 'refresh', hint: t('prepare.tags.allTip'), onclick: ppTagAll }] : []),
    ...(na && free ? [{ label: t('prepare.tags.art') + ` (${I18N.num(na)})`, icon: 'image', hint: t('prepare.tags.artTip'), onclick: ppArt }] : []),
    '-',
    // the backups can be restored whether anything is left to convert or not
    ...(b && free ? [{ label: t('prepare.compat.restore') + ` (${I18N.num(b)})`, icon: 'history', hint: t('prepare.compat.restoreTip'), onclick: ppRestore }] : []),
    ...(DATA.have && free ? [{ label: t('prepare.rename.button'), icon: 'pencil', onclick: () => openRename() }] : []),
    { label: t('prepare.rulesOpen'), icon: 'swap', onclick: ppOpenRules },
    '-',
    ...(DATA.have ? [{ label: t('prepare.aux.export'), icon: 'upload', onclick: exportXml }] : []),
    { label: t('prepare.cues.button'), icon: 'sliders', hint: t('prepare.cues.tip'), onclick: ppCueFix },
    { label: t('prepare.aux.rbSettings'), icon: 'settings', onclick: ppRbSettings },
  ].filter((x, i, all) => x !== '-' || (i > 0 && all[i - 1] !== '-'));
  showMenu(anchor, items, { align: 'right' });
}

/* ---------- actions ---------- */
/** a model chosen in Change: the list is checked again for it; it changes when the answer is in, and the focus goes back to Change */
async function ppSetDevice(id) {
  PP_CHECK = { state: 'checking', err: null };
  render();
  const back = () => { const a = document.querySelector('.pp-change'); if (a) a.focus(); };
  back();
  try {
    DATA = await api('/api/device', { device: id });
    PP_CHECK = { state: '', err: null };
    render();
    toast(ppOn('prepare.checking', 'prepare.checkingAny'));
  } catch (e) { PP_CHECK = { state: 'failed', err: e }; render(); toast(t('common.error', { msg: errText(e) }), true); }
  back();
}
/** Rescan after a check that failed: the folder is read again */
async function ppRescan() {
  PP_CHECK = { state: 'checking', err: null };
  render();
  try { DATA = await api('/api/rescan', {}); PP_CHECK = { state: '', err: null }; }
  catch (e) { PP_CHECK = { state: 'failed', err: e }; }
  render();
}
function ppBusy(id, text) {
  const b = $(id); if (!b) return;
  b.disabled = true; b.innerHTML = spin(text);
}
async function ppTag() {
  ppBusy('#pp-tag', t('tags.writingTags'));
  await writeTagsAsking();   // pages/playlist.js: asks before a file's own name is replaced
  render();
}
/** The every-file run (Write tags in every file, or Add cover art: `kind` 'tags' / 'art'): null, or
    {kind, done, total} while it runs (kept here so a re-render keeps the count). One at a time, as on the server. */
let PP_ALL = null, PP_ALL_ASKING = false, PP_ALL_LOOKED = false;
const ppAllText = () => {
  const art = PP_ALL && PP_ALL.kind === 'art';
  return PP_ALL && PP_ALL.total ? t(art ? 'tags.art.progress' : 'tags.all.progress', { done: I18N.num(PP_ALL.done), total: I18N.num(PP_ALL.total) })
    : t(art ? 'tags.art.adding' : 'tags.writingTags');
};
const ppRunCode = () => PP_ALL && PP_ALL.kind === 'art' ? 'art_running' : 'tag_running';
const ppAllShow = p => { PP_ALL = { ...p, kind: PP_ALL ? PP_ALL.kind : p.kind }; ppJobPaint(); };
/** one every-file run from a click: `ask(progress)` previews, confirms and runs it (pages/playlist.js) */
async function ppRun(kind, ask) {
  if (PP_ALL || PP_ALL_ASKING || PP_CONV) return;   // a double click: one preview, one dialog, one run
  PP_ALL_ASKING = true;
  try {
    await ask(p => { if (!PP_ALL) { PP_ALL = { ...p, kind }; render(); } else ppAllShow(p); });
  } finally { PP_ALL_ASKING = false; PP_ALL = null; render(); }
}
const ppTagAll = () => ppRun('tags', progress => writeTagsAsking(true, progress));
const ppArt = () => ppRun('art', addArtAsking);
/** The page was reloaded (or opened anew) while a run goes on the server: follow its count,
    and when it ends show its report from GET /api/tag/progress and the fresh view. A conversion
    comes back as the bar over the list and its report where Convert files was. */
function ppAllResume() {
  if (PP_ALL_LOOKED) return;
  PP_ALL_LOOKED = true;
  const get = () => fetch('/api/tag/progress').then(r => r.json());
  get().then(async p => {
    if (!p.running || p.kind === 'aiff' || PP_ALL || PP_ALL_ASKING || PP_CONV) return;   // a WAV to AIFF run is followed in Settings
    const conv = p.kind === 'convert', run = p.run;
    if (conv) PP_CONV = { done: p.done, total: p.total, run }; else PP_ALL = p;
    render();
    while (p.running) {
      await new Promise(r => setTimeout(r, 700)); p = await get().catch(() => p);
      if (!p.running) break;
      if (conv) { PP_CONV = { done: p.done, total: p.total, run }; ppJobPaint(); } else ppAllShow(p);
    }
    PP_ALL = null; PP_CONV = null;
    try { DATA = await api('/api/rescan', {}); } catch {}   // POST: queued behind the run, so the counts are fresh
    if (conv && p.report && p.run === run) PP_CONV_OUT = { report: p.report, run };   // the report of the run that was followed, no other
    render();
    if (p.report && !conv) (p.kind === 'art' ? artToast : tagToast)(p.report);
  }, () => {});
}

/* ---------- Convert files: one confirmation that names what happens to the originals, then the run and its report ---------- */
/** the confirmation: the files, what becomes of the originals (Settings › Originals after conversion, as the server applies it), rekordbox */
function ppConvertAsk(n) {
  const pol = (DATA.settings && DATA.settings.originals) || 'keep', del = pol === 'delete', dev = ppDevice().label;
  const bdir = DATA.backup_dir || '';
  const orig = pol === 'trash' ? `<p>${esc(t('prepare.conv.trash'))}</p>`
    : del ? `<p class="pp-conv-del">${icon('alert')}<span>${esc(t('prepare.conv.delete'))}</span></p>`
    : `<p>${esc(t('prepare.conv.keep'))}</p>${bdir ? `<div class="path">${icon('folder')}<span class="pp-conv-lbl">${esc(t('prepare.conv.backupDir'))}</span> <bdi title="${esc(bdir)}">${esc(shortPath(bdir))}</bdi></div>` : ''}`;
  return dialog({
    wide: true,
    title: `${esc(t('prepare.conv.title'))} <span class="pp-conv-n">· ${esc(t('prepare.conv.count', { n: I18N.num(n) }))}</span>`,
    sub: dev ? esc(dev) : '',
    body: `<section class="pp-conv-sec" aria-labelledby="pp-conv-h1"><h4 id="pp-conv-h1">${esc(t('prepare.conv.filesH'))}</h4><p>${esc(t('prepare.conv.files'))}</p></section>
      <section class="pp-conv-sec" aria-labelledby="pp-conv-h2"><h4 id="pp-conv-h2">${esc(t('prepare.conv.origH'))}</h4>${orig}</section>
      <section class="pp-conv-sec" aria-labelledby="pp-conv-h3"><h4 id="pp-conv-h3">${esc(t('prepare.conv.rbH'))}</h4><p>${esc(t('prepare.conv.rb'))}</p></section>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn ${del ? 'btn-danger' : 'btn-primary'}" data-a="ok">${icon(del ? 'trash' : 'sliders')}${esc(t(del ? 'prepare.conv.okDelete' : 'prepare.conv.ok'))}</button>`,
    open(dlg, done) {
      dlg.classList.add('pp-conv');
      dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
      dlg.querySelector('[data-a=ok]').onclick = () => done(true);
      dlg.querySelector('[data-close]').focus();   // Cancel first, also when Enter opened the dialog
    },
  }).then(v => !!v);
}
/** the report's first sentence, for the toast */
function ppConvSummary(o) {
  const r = o && o.report, items = r ? (r.error_items && r.error_items.length ? r.error_items : (r.errors || [])) : [];
  if (!r) return [t('prepare.rep.failed') + (o && o.error ? ' ' + errText(o.error) : ''), true];
  if (!items.length && !r.skipped && !r.stopped && !(o && o.error)) return [t('prepare.rep.done', { done: I18N.num(r.done || 0) }), false];
  return [[t('prepare.rep.converted', { done: I18N.num(r.done || 0) }), r.skipped ? t('prepare.rep.skipped', { skipped: I18N.num(r.skipped) }) : '',
    items.length ? t('prepare.rep.errors', { errors: I18N.num(items.length) }) : ''].filter(Boolean).join(' '), !!items.length || !!r.stopped || !!(o && o.error)];
}
/** after a failed Convert files: the server's run (GET /api/tag/progress), or null when it can't be read. While the
 *  run of this very attempt still goes (it was taken and only its answer was lost), its count is followed to its end. */
async function ppConvAfter(run) {
  const get = () => fetch('/api/tag/progress').then(r => r.json()).catch(() => null);
  let p = await get();
  while (p && p.run === run && p.running) {
    if (p.total) { PP_CONV = { done: p.done, total: p.total, run }; ppJobPaint(); }
    await new Promise(r => setTimeout(r, 700));
    p = await get();
  }
  return p;
}
async function ppConvert() {
  if (PP_CONV || PP_CONV_ASKING || PP_ALL || PP_ALL_ASKING) return;   // a second click starts no second run
  const c = DATA.incompatible || 0;
  if (!c) return;
  PP_CONV_ASKING = true;
  let ok = false;
  try { ok = await ppConvertAsk(c); } finally { PP_CONV_ASKING = false; }
  if (!ok) { const b = $('#pp-convert'); if (b) b.focus(); return; }
  const run = ppConvRunId();
  PP_CONV = { done: 0, total: c, run }; PP_CONV_OUT = null;
  render();
  // the count of this attempt's run only (also the Tasks ring)
  const stop = followRun(p => { if (PP_CONV && p.total && p.run === run) { PP_CONV = { done: p.done, total: p.total, run }; ppJobPaint(); } });
  try {
    DATA = await qTask(t('app.queue.convert'), () => api('/api/convert', { run }), { run: true });
    PP_CONV_OUT = { run, report: DATA.convert_report || { done: 0 } };
  } catch (e) {
    // a refused or unanswered request does not mean nothing changed: read the folder again. A report counts as this
    // attempt's only when the server's run carries this attempt's id; any other is an earlier run's, offered apart
    PP_CONV_OUT = { run, error: e, report: null, last: null };
    const p = await ppConvAfter(run);
    if (p && p.kind === 'convert' && p.report && !p.running) {
      // this attempt's run ended with its report (only a finished run has one): the request's failure was its answer's
      // alone, the report says what happened
      if (p.run === run) PP_CONV_OUT = { run, report: p.report };
      else PP_CONV_OUT.last = { report: p.report, started: Number(p.started) || 0 };
    }
    try { DATA = await api('/api/rescan', {}); } catch {}
  } finally { stop(); PP_CONV = null; }
  render();
  const [msg, err] = ppConvSummary(PP_CONV_OUT);
  toast(msg, err);
  const rep = $('#pp-conv-out'); if (rep) rep.focus({ preventScroll: false });
}
async function ppRestore() {
  const b = DATA.backups || 0;
  const ok = await uiConfirm({
    title: tn('prepare.restoreAsk.title', b),
    body: `<p>${th('prepare.restoreAsk.p1')}</p>
           <p>${th('prepare.restoreAsk.p2')}</p>`,
    ok: t('prepare.restoreAsk.ok'), icon: 'history',
  });
  if (!ok) return;
  ppBusy('#pp-more', t('prepare.restoring'));
  try {
    DATA = await qTask(t('app.queue.restore'), () => api('/api/restore', {}));
    const [msg, err] = fileReport(DATA.restore_report, 'prepare.restoreFailed', 'prepare.restoreDone');
    toast(msg, err);
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  render();
}

/* ---------- rekordbox XML export (also called from the sidebar menu) ---------- */
async function exportXml() {
  const b = $('#pp-export'), old = b ? b.innerHTML : '';
  if (b) ppBusy('#pp-export', t('prepare.exporting'));
  let r;
  try { r = await api('/api/export-xml', {}); }
  catch (e) { toast(t('prepare.xml.failed', { msg: errText(e) }), true); if (b) { b.disabled = false; b.innerHTML = old; } return; }
  if (b) { b.disabled = false; b.innerHTML = old; }
  const lists = (r.playlists || []);
  await dialog({
    title: th('prepare.xml.title'),
    sub: lists.length
      ? lists.map(p => `<b>${esc(p.playlist)}</b> · ${esc(tn('common.nTracks', p.tracks))}`).join(' &nbsp;·&nbsp; ')
      : th('prepare.xml.none'),
    body: `
      <div class="path">${icon('file')}<span title="${esc(r.path)}">${esc(shortPath(r.path))}</span></div>
      <p class="pp-steps-lead">${th('prepare.xml.lead')}</p>
      <ol class="steps">
        <li>${th('prepare.xml.s1')}</li>
        <li>${th('prepare.xml.s2')}</li>
        <li>${th('prepare.xml.s3')}</li>
      </ol>
      <p>${th('prepare.xml.after')}</p>`,
    foot: `${DATA.can_reveal ? `<button class="btn" data-a="reveal">${icon('folder')}${esc(t('common.showInFolder'))}</button>` : ''}
           <span class="spacer"></span><button class="btn btn-primary" data-a="ok">${esc(t('common.done'))}</button>`,
    open(dlg, done) {
      const rv = dlg.querySelector('[data-a=reveal]');
      if (rv) rv.onclick = () => api('/api/reveal', { path: r.path }).catch(e => toast(t('common.error', { msg: errText(e) }), true));
      const okb = dlg.querySelector('[data-a=ok]'); okb.onclick = () => done(true); okb.focus();
    },
  });
}

/* ---------- cue points one beat late (Mixed In Key's cues against rekordbox's beatgrid) ---------- */
const ppCueErr = e => errText(e, 'doall');
async function ppCueFix() {
  const b = $('#pp-cues'), old = b ? b.innerHTML : '';
  const busy = on => { if (!b) return; if (on) ppBusy('#pp-cues', t('prepare.cues.checking')); else { b.disabled = false; b.innerHTML = old; } };
  busy(true);
  let r;
  try { r = await api('/api/cue-fix', {}); }
  catch (e) { busy(false); toast(t('prepare.cues.failed', { msg: ppCueErr(e) }), true); return; }
  busy(false);
  const pathHtml = `<div class="path">${icon('file')}<span title="${esc(r.file)}">${esc(shortPath(r.file))}</span></div>`;
  const seen = `<p class="pp-cue-seen">${tnh('prepare.cues.seen', r.with_cues, { analysed: r.analysed })}${r.unclear ? ' ' + tnh('prepare.cues.unclear', r.unclear) : ''}</p>`;
  if (!r.moved) {
    await dialog({ title: th('prepare.cues.noneTitle'), body: `${pathHtml}<p>${th('prepare.cues.noneText')}</p>${seen}`,
      foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('common.done'))}</button>` });
    return;
  }
  const rows = r.tracks.map(x => `<li><span class="pp-cue-name" title="${esc(x.artist + ' - ' + x.name)}"><b>${esc(x.name)}</b>${x.artist ? ' · ' + esc(x.artist) : ''}</span><span class="pp-cue-n">${esc(t('prepare.cues.row', { moved: I18N.num(x.moved), cues: I18N.num(x.cues) }))}</span></li>`).join('');
  const go = await dialog({
    title: th('prepare.cues.title'),
    sub: tnh('prepare.cues.sub', r.moved, { tracks: I18N.num(r.tracks.length) }),
    body: `${pathHtml}<p>${th('prepare.cues.lead')}</p><ul class="pp-cue-list">${rows}</ul>${seen}`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" data-a="ok">${icon('check')}${esc(tn('prepare.cues.apply', r.moved))}</button>`,
    open(dlg, done) { dlg.querySelector('[data-a=ok]').onclick = () => done(true); },
  });
  if (!go) return;
  busy(true);
  let w;
  try { w = await api('/api/cue-fix', { apply: true }); }
  catch (e) { busy(false); toast(t('prepare.cues.failed', { msg: ppCueErr(e) }), true); return; }
  busy(false);
  await dialog({
    title: tnh('prepare.cues.doneTitle', w.moved),
    body: `${pathHtml}
      ${w.backup ? `<p>${th('prepare.cues.backup', { file: I18N.raw('<b>' + esc(shortPath(w.backup).split(/[\\/]/).pop()) + '</b>') })}</p>` : ''}
      <p class="pp-steps-lead">${th('prepare.xml.lead')}</p>
      <ol class="steps">
        <li>${th('prepare.cues.s1')}</li>
        <li>${th('prepare.cues.s2')}</li>
        <li>${th('prepare.cues.s3')}</li>
      </ol>
      <p>${th('prepare.cues.after')}</p>`,
    foot: `${DATA.can_reveal ? `<button class="btn" data-a="reveal">${icon('folder')}${esc(t('common.showInFolder'))}</button>` : ''}
           <span class="spacer"></span><button class="btn btn-primary" data-a="ok">${esc(t('common.done'))}</button>`,
    open(dlg, done) {
      const rv = dlg.querySelector('[data-a=reveal]');
      if (rv) rv.onclick = () => api('/api/reveal', { path: w.file }).catch(e => toast(t('common.error', { msg: errText(e) }), true));
      const okb = dlg.querySelector('[data-a=ok]'); okb.onclick = () => done(true); okb.focus();
    },
  });
}
