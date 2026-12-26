/* Page: Prepare for player — pick the target player, write tags, convert incompatible
   files (with backup / restore) and export the rekordbox playlist XML.
   The page is five steps in order (artist and title, tags, file names, format, rekordbox), each with
   what it has left, then the files that still need something: this playlist's and those in no
   playlist (DATA.loose). More actions, in the page's header, holds what is not a step.
   Also owns the global exportXml() used by the sidebar library menu. */

const ppDevice = () => (DATA.devices || []).find(d => d.id === DATA.device) || { label: '' };   // no label: the "…Any" keys
/** a sentence naming the target player: key with {player}, or the "your player" key when none is known */
const ppOn = (key, anyKey, html) => { const p = ppDevice().label, f = html ? th : t; return p ? f(key, { player: p }) : f(anyKey); };

/* ---------- what the page knows beyond the view ---------- */
/** the last look at the files from here (Change, Rescan): state '' | 'checking' | 'failed', err: why it failed,
 *  retry: this look follows one that failed */
let PP_CHECK = { state: '', err: null };
/** the last look failed and none has worked since, a retry that still runs included: nothing counts as checked */
const ppUnchecked = () => PP_CHECK.state === 'failed' || !!PP_CHECK.retry;
/** a look starts */
const ppChecking = () => { PP_CHECK = { state: 'checking', err: null, retry: ppUnchecked() }; };
/** the conversion while it runs: {done, total, run} from GET /api/tag/progress (done counts a file as it starts), else null */
let PP_CONV = null, PP_CONV_ASKING = false, PP_CONV_SEQ = 0;
/** the last conversion's outcome, shown under the steps until closed: {run, report, error, open, last, lastOpen}.
 *  `report` is only ever this attempt's: its answer, or the server's report that carries this attempt's run id.
 *  `last` is an earlier run's report ({report, started}), shown only behind its own button and labelled as such. */
let PP_CONV_OUT = null;
/** an id for one attempt at Convert files: the server keeps it with the run it starts (GET /api/tag/progress `run`) */
const ppConvRunId = () => `conv-${Date.now().toString(36)}-${++PP_CONV_SEQ}-${Math.random().toString(36).slice(2, 8)}`;

/* ---------- the list: what it holds, what is shown, what is picked ---------- */
/** the whole list (ppAttention), the keys of the rows on screen (their paths, filtered, searched and sorted),
 *  the search field's text, and the DATA the picks were last pruned for */
let PP_ROWS = [], PP_KEYS = [], PP_Q = '', PP_SEEN = null;
/** files the last attempt on could not convert, by key: the reason, shown on the row until it is tried again */
const PP_FAILED = new Map();
function ppNoteFails(report) { for (const x of (report && report.error_items) || []) if (x && x.name) PP_FAILED.set(x.name, errText(x)); }
/** a new attempt starts on these files (none named: on every one) */
function ppTrying(keys) { if (!keys) PP_FAILED.clear(); else for (const k of keys) PP_FAILED.delete(k); }
/** `path` lies in the folder `dir`, at any depth */
const ppUnder = (path, dir) => path.startsWith(dir) && /[\\/]/.test(path.charAt(dir.length));
/** a conversion rule (Settings, Files: WAV to AIFF, AIFF to WAV, FLAC or ALAC to either) covers this file of the whole
 *  collection: the server's `rule` is the format it turns the file into. Only on this computer, and only there: a
 *  playlist's files are converted by Settings' own button */
const ppAiffRule = r => scopeAll() && !!r && !r.cloud_only && !r.unprobed && !!r.rule;
/** some "always" rule is set (a rule of the view that names a format; "auto" and "keep" are not) */
const ppRulesSet = () => { const c = DATA.convert_rules || {}; return c.wav === 'aiff' || c.aiff === 'wav' || ['flac', 'alac'].some(k => c[k] === 'aiff' || c[k] === 'wav'); };
/** a WAV to AIFF run goes (it is Settings' run: ST_AIFF, pages/settings.js) */
const ppAiffBusy = () => typeof ST_AIFF !== 'undefined' && !!(ST_AIFF || ST_AIFF_ASKING);

/** what each step works on: the same test counts the step, the filter and what an action takes */
const PP_STEPS = {
  names: r => !!r.check_name,
  tags: r => r.tagged === false,
  files: r => !!r.rename,
  // in a playlist: its own files and the files in no playlist in their folders (Convert takes those)
  format: r => !!r.can_convert && (!r.loose || scopeAll() || !!r.near),
  aiff: r => !!r.aiff,
};
const PP_SHOW = showFilter({ id: 'prepare', keep: false,
  groups: [{ id: 'state', options: [
    { id: 'name', label: 'prepare.show.name', test: r => PP_STEPS.names(r) },
    { id: 'tags', label: 'prepare.show.noTags', test: r => PP_STEPS.tags(r) },
    { id: 'rename', label: 'prepare.show.rename', test: r => PP_STEPS.files(r) },
    { id: 'incompat', label: 'prepare.show.incompat', test: r => !!r.incompat },   // also one your rules leave
    { id: 'rule', label: 'prepare.show.rule', test: r => PP_STEPS.aiff(r), when: () => PP_ROWS.some(PP_STEPS.aiff) },
    { id: 'failed', label: 'prepare.show.failed', test: r => PP_FAILED.has(r.name), when: () => PP_ROWS.some(r => PP_FAILED.has(r.name)) },
    { id: 'kept', label: 'prepare.show.kept', test: r => r.kept },
  ] }],
  rows: () => PP_ROWS,
  changed: () => render() });
/** "5:18" as seconds, null without a length */
const ppSecs = d => { const m = /^(?:(\d+):)?(\d+):(\d\d)$/.exec(d || ''); return m ? (Number(m[1]) || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null; };
const PP_SORT = listSort({ id: 'prepare',
  cols: { track: { label: 'prepare.list.track', get: r => r.title || r.disp },
    length: { label: 'common.length', get: r => ppSecs(r.dur), type: 'num', cls: 'r' } },
  base: { label: 'prepare.sort.base' },
  changed: () => render() });
/** the whole collection only (a playlist's steps take what is shown) */
const PP_PICK = listPick({ id: 'prepare', unit: 'files', keys: () => PP_KEYS, changed: () => ppPaintSteps() });
const PP_NAV = listNav({ id: 'prepare', root: '#pp-list', keys: () => PP_KEYS, get pick() { return scopeAll() ? PP_PICK : null; } });
const ppMatches = (r, q) => !q || (r.artist + ' ' + r.title + ' ' + r.disp).toLowerCase().includes(q);
/** the filter or the search narrows the list */
const ppNarrowed = () => PP_SHOW.on() || !!PP_Q.trim();
/** the whole list read again and the rows on screen (PP_KEYS) */
function ppVisible() {
  PP_ROWS = ppAttention();
  const q = PP_Q.trim().toLowerCase();
  const rows = PP_SORT.apply(PP_SHOW.apply(PP_ROWS).filter(r => ppMatches(r, q)));
  PP_KEYS = rows.map(r => r.path);
  return rows;
}
/** the rows on screen */
const ppShown = () => { const on = new Set(PP_KEYS); return PP_ROWS.filter(r => on.has(r.path)); };
/** the picked rows on screen: all that an action of the whole collection uses */
const ppPicked = () => { const by = new Map(PP_ROWS.map(r => [r.path, r])); return PP_PICK.list().map(k => by.get(k)).filter(Boolean); };
/** what a run is told a row is: its path in the whole collection, the collection's key in a playlist */
const ppFileKey = r => scopeAll() ? r.path : r.name;
/** the rows a step acts on: in the whole collection the picked ones on screen, in a playlist those on screen */
function ppStepRows(id) {
  const on = new Set(scopeAll() ? PP_PICK.list() : PP_KEYS);
  return PP_ROWS.filter(r => PP_STEPS[id](r) && on.has(r.path));
}
/** in a playlist: files the player can't play that lie in no folder of this playlist's files. Its steps never take them */
const ppOthers = () => scopeAll() ? [] : PP_ROWS.filter(r => r.loose && !r.near && r.can_convert);

/* ---------- the whole collection: what a run takes ---------- */
/** the folders below the collection folders that hold files, as {dir, label}; a collection folder itself is never one */
function ppFolders() {
  const roots = ((DATA.collection && DATA.collection.roots) || []).map(r => r.path.replace(/[\\/]+$/, ''));
  const out = new Map();
  for (const f of DATA.loose || []) for (const root of roots) {
    if (!ppUnder(f.path, root)) continue;
    const sep = f.path.charAt(root.length), parts = f.path.slice(root.length + 1).split(sep).slice(0, -1);
    parts.forEach((_, i) => {
      const names = parts.slice(0, i + 1), dir = root + sep + names.join(sep);
      // more than one collection folder: the folder's name says which one it is below
      if (!roots.includes(dir)) out.set(dir, (roots.length > 1 ? [root.slice(pathCut(root)), ...names] : names).join('/'));
    });
  }
  return [...out].map(([dir, label]) => ({ dir, label })).sort((a, b) => a.label.localeCompare(b.label));
}
/** a folder chosen in the list: the rows on the list that lie in it are added to the picks */
function ppPickFolder(sel) {
  const dir = sel.value;
  if (!dir) return;
  sel.value = '';
  PP_PICK.set([...PP_ROWS.map(r => r.path).filter(p => PP_PICK.has(p)), ...PP_KEYS.filter(p => ppUnder(p, dir))]);
}
/** above the steps: what the runs take and the folder list */
function ppPickBarHtml() {
  const folders = ppFolders();
  return `<div class="pp-pick"><span class="pp-pick-hint">${esc(t('prepare.scope.pick'))}</span>
    ${folders.length ? `<label class="pp-pick-folder"><span>${esc(t('prepare.scope.folder'))}</span><span class="select-wrap"><select id="pp-folder" onchange="ppPickFolder(this)"><option value="">${esc(t('prepare.scope.folderNone'))}</option>${
      folders.map(f => `<option value="${esc(f.dir)}">${esc(f.label)}</option>`).join('')}</select></span></label>` : ''}</div>`;
}

/** the files that still need something, one row each, sorted by the first step open on them: this playlist's
 *  files and the files in no playlist (Convert files converts those too, and a loose row has its own Convert).
 *  `kept`: nothing is open but a format your conversion rules leave; those come last and are not counted.
 *  The sidebar's Prepare count is this list's length without them. */
function ppAttention() {
  const durs = new Map((DATA.local_files || []).map(f => [f.name, f.dur]));
  const step = r => r.check_name ? 0 : r.tagged === false ? 1 : r.rename ? 2 : r.kept ? 5 : r.incompat ? 3 : r.aiff ? 4 : -1;
  const row = (r, more) => {
    const x = { disp: r.file_disp || more.name, path: r.path, title: r.title, artist: r.artist, tagged: r.tagged, rename: r.rename || '',
      check_name: !!r.check_name, name_why: r.name_why || '', lossy: r.lossy, cloud_only: !!r.cloud_only, unprobed: !!r.unprobed,
      can_convert: !!r.can_convert, ...more };
    x.kept = !!x.incompat && !x.can_convert && !x.cloud_only && !x.unprobed && !x.check_name && x.tagged !== false && !x.rename && !x.aiff;
    return x;
  };
  return [
    ...(DATA.tracks || []).filter(r => r.file).map(r => row(r, { name: r.file, id: r.id, incompat: r.incompat, dur: durs.get(r.file) || '', art: r.art, url: r.url, gone: r.gone })),
    ...(DATA.loose || []).map(r => row(r, { name: r.file, id: null, loose: true, near: !!r.near, incompat: r.incompat, aiff: ppAiffRule(r), dur: r.dur || '' })),
  ].filter(r => step(r) >= 0).sort((a, b) => step(a) - step(b));
}
function ppIssueTags(r) {
  const p = ppDevice().label;
  const tags = fileIssueTags(r.kept ? { ...r, incompat: null } : r, p ? t('prepare.convertTip', { player: p }) : t('tags.convertTip')).join('');
  const why = PP_FAILED.get(r.name);
  return tags + (r.kept ? tag(t('prepare.list.kept'), '', '', t('prepare.list.keptTip')) : '')
    + (why === undefined ? '' : `<span class="tag tag-bad" role="img" aria-label="${esc(t('prepare.list.failed') + ': ' + why)}" title="${esc(why)}">${icon('alert')}<span class="tx">${esc(t('prepare.list.failed'))}</span></span>`);
}
/** a file's row: line 1 the track, line 2 the artist · ▶ the file's name; the reason; the length */
function ppRow(r) {
  const all = scopeAll(), cell = all ? 'gridcell' : 'cell';
  const disp = r.disp || r.name, head = r.title || disp.slice(Math.max(disp.lastIndexOf('/'), disp.lastIndexOf('\\')) + 1);   // no title: the file's name
  const picked = all && PP_PICK.has(r.path);
  // line 2 as in the other lists: artist · ▶ file name, the folder giving way first (fileNameHtml in app.js);
  // a file in no playlist says so after its artist
  const who = [r.artist ? `<span class="t-artist" title="${esc(r.artist)}">${esc(r.artist)}</span>` : '',
    r.loose && !all ? `<span class="t-artist"><span class="via">${esc(t('prepare.list.noPl'))}</span></span>` : ''].filter(Boolean);
  return `<div class="tr pp-tr${picked ? ' picked' : ''}" role="row"${all ? ` aria-selected="${picked}"` : ''} ${PP_NAV.attrs(r.path)}>
    ${all ? `<span class="pp-ck-c" role="gridcell">${PP_PICK.box(r.path, disp)}</span>` : ''}
    ${r.art ? artHtml({ art: r.art, url: r.url, gone: r.gone }) : `<span class="pp-fico">${icon('music')}</span>`}
    <div class="t-meta" role="${cell}">
      <div class="t-title"><span title="${esc(head)}">${esc(head)}</span></div>
      <div class="t-sub has-file">${who.map(w => `${w}<span class="t-dot">·</span>`).join('')}<span class="t-file">${
        playBtn(filePath(r, r.name), head, r.artist || '') || `<span class="ic">${icon('music')}</span>`}${fileNameHtml(disp, { title: r.path || r.name })}</span></div>
    </div>
    <div class="pp-issues" role="${cell}">${ppIssueTags(r)}${r.aiff ? tag(t('prepare.list.aiff'), 'outline', 'swap', t('prepare.list.aiffTip')) : ''}${r.loose && r.can_convert && !r.cloud_only ? `<button class="btn btn-sm btn-ghost" data-file="${esc(r.name)}" onclick="convertOne(this.dataset.file)" title="${esc(ppOn('prepare.list.convertTip', 'prepare.list.convertTipAny'))}">${icon('sliders')}${esc(t('prepare.list.convert'))}</button>` : ''}</div>
    <span class="dur tnum" role="${cell}">${esc(r.dur)}</span>
  </div>`;
}
/** the line above the list and the list itself, or the one sentence for a filter or search that leaves nothing */
function ppListHtml(rows) {
  const all = scopeAll();
  const count = listCount({ shown: rows.length, total: PP_ROWS.length, unit: 'files', filter: PP_SHOW, pick: all ? PP_PICK : null });
  if (!rows.length) return count + `<div class="table pp-state">${emptyHtml({ title: esc(t('prepare.list.noMatch')) })}</div>`;
  return count + `<div class="table pp-table${all ? ' pp-picks' : ''}" id="pp-list" role="${all ? 'grid' : 'table'}"${all ? ' aria-multiselectable="true"' : ''} aria-label="${esc(t('prepare.attention'))}">
    <div class="thead pp-tr" role="row">${all ? `<span class="pp-ck-c" role="columnheader">${PP_PICK.head()}</span>` : ''}<span></span>${PP_SORT.head('track')}<span role="columnheader">${esc(t('prepare.needed'))}</span>${PP_SORT.head('length')}</div>
    ${rows.map(ppRow).join('')}
  </div>`;
}
/** the Show button at the left, the search at the right */
const ppControlsHtml = () => `<div class="pp-controls">${PP_SHOW.button()}<span class="search pp-search">${icon('search')}<input type="search" id="pp-q" data-page-search value="${esc(PP_Q)}" placeholder="${esc(t('prepare.search.ph'))}" aria-label="${esc(t('prepare.search.ph'))}" autocomplete="off" spellcheck="false" oninput="ppSearch(this.value)" onkeydown="ppSearchKey(event)"></span></div>`;
/** typing: the steps and the list are drawn again, the field keeps its caret */
function ppSearch(text) {
  PP_Q = text;
  PP_NAV.keep(() => {
    const rows = ppVisible(), box = $('#pp-list-box');
    if (box) box.innerHTML = ppListHtml(rows);
    ppPaintSteps();
  });
  if (scopeAll()) PP_PICK.paint();
}
/** Esc empties the field (an empty one lets the key go on) */
function ppSearchKey(e) {
  if (e.key !== 'Escape' || !e.target.value) return;
  e.preventDefault(); e.stopPropagation();
  e.target.value = '';
  ppSearch('');
}
/** what the running task says and how far its bar is filled, or null when nothing runs. A conversion, for the
 *  player or by the rules (Settings' run, ST_AIFF), can be stopped: `stop` */
function ppJobNow() {
  const rules = !PP_CONV && !PP_ALL && typeof ST_AIFF !== 'undefined' ? ST_AIFF : null;
  const p = PP_CONV || PP_ALL || rules;
  if (!p) return null;
  const conv = PP_CONV || rules, stopping = ppStopping(conv);
  const text = stopping ? t('prepare.st.stopping')
    : PP_CONV ? (PP_CONV.total ? t('prepare.st.progress', { i: I18N.num(Math.max(1, PP_CONV.done)), n: I18N.num(PP_CONV.total) }) : t('prepare.converting'))
    : PP_ALL ? ppAllText() : stAiffText();
  const pct = p.total ? Math.min(100, Math.round(100 * (conv ? Math.max(0, p.done - 1) : p.done) / p.total)) : 0;
  return { text, pct, stop: conv ? { off: stopping || !conv.run } : null };
}
function ppJobHtml() {
  const s = ppJobNow(); if (!s) return '';
  const det = typeof qToggle === 'function' ? `<button class="btn btn-sm btn-ghost" id="pp-run-det" onclick="qToggle(this)">${esc(t('prepare.ops.details'))}</button>` : '';
  const stop = s.stop ? `<button class="btn btn-sm" id="pp-run-stop" onclick="ppStop()"${s.stop.off ? ' disabled' : ''}>${esc(t('prepare.ops.stop'))}</button>` : '';
  return `<div class="pp-job" id="pp-run" role="status"><span class="pp-job-tx"><span class="spin"></span> <span class="pp-job-t">${esc(s.text)}</span></span>
    <span class="pp-job-bar" aria-hidden="true"><i style="width:${s.pct}%"></i></span>${stop}${det}</div>`;
}
/** the task's count changed: its sentence and its bar change where they are, nothing else is drawn again,
 *  so Details (or whatever has the focus) keeps it */
function ppJobPaint() {
  const b = $('#pp-run'), s = ppJobNow(); if (!b || !s) return;
  const tx = b.querySelector('.pp-job-t'), bar = b.querySelector('.pp-job-bar i');
  if (tx && tx.textContent !== s.text) tx.textContent = s.text;
  if (bar) bar.style.width = s.pct + '%';
  const stop = $('#pp-run-stop'); if (stop && s.stop) stop.disabled = s.stop.off;
}
/** the run Stop was pressed for, until the server's answer is in its progress */
let PP_STOP = '';
const ppStopping = job => !!job && (!!job.stopping || (!!job.run && PP_STOP === job.run));
/** Stop, on the job bar and beside Apply now in Settings: the conversion ends before its next file */
async function ppStop() {
  const job = PP_CONV || (typeof ST_AIFF !== 'undefined' ? ST_AIFF : null);
  if (!job || !job.run || ppStopping(job)) return;
  const show = () => { ppJobPaint(); if (typeof ST_AIFF !== 'undefined' && ST_AIFF) stAiffShow(ST_AIFF); };
  PP_STOP = job.run;
  show();
  try { if (!(await api('/api/tag/stop', { run: job.run })).stopping) PP_STOP = ''; }
  catch (e) { PP_STOP = ''; toast(t('common.error', { msg: errText(e) }), true); }
  show();
}

/** the sentence of a run Stop ended */
const ppCancelled = r => t('prepare.rep.cancelled', { done: I18N.num(r.done || 0), left: I18N.num(r.left || 0) });
/** what one conversion report says: its sentences, tone, failed files, confirmed new extensions and backup folder */
function ppRepSay(r) {
  const items = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
  const parts = [];
  let kind = 'green', ico = 'checkCircle';
  if (r.stopped) { parts.push(esc(t('prepare.rep.stopped')) + ' ' + esc(t('common.runStopped', { msg: errText(r.stopped) }))); kind = 'amber'; ico = 'alert'; }
  if (r.cancelled) { parts.push(esc(ppCancelled(r))); kind = 'amber'; ico = 'alert'; }
  if (!items.length && !r.skipped) { if (!r.cancelled) parts.push(esc(t('prepare.rep.done', { done: I18N.num(r.done || 0) }))); }
  else {
    if (!r.cancelled) parts.push(esc(t('prepare.rep.converted', { done: I18N.num(r.done || 0) })));
    if (r.skipped) parts.push(esc(t('prepare.rep.skipped', { skipped: I18N.num(r.skipped) })));
    if (items.length) { parts.push(esc(t('prepare.rep.errors', { errors: I18N.num(items.length) }))); kind = 'amber'; ico = 'alert'; }
  }
  if (r.cloud_only) parts.push(esc(t('prepare.rep.cloud', { n: I18N.num(r.cloud_only) })));
  // a new extension only when the report confirms it: then the rekordbox export needs updating
  const ext = [r.aiff ? esc(t('prepare.rep.aiff', { n: I18N.num(r.aiff) })) : '', r.wav ? esc(t('prepare.rep.wav', { n: I18N.num(r.wav) })) : ''].filter(Boolean).join(' ');
  // the originals of files in no playlist are kept apart from the playlist's
  const all = scopeAll();   // there no file is "in no playlist"
  const lone = r.loose && !all ? ` ${esc(t('prepare.rep.loose', { n: I18N.num(r.loose) }))}` : '';
  if (lone) parts.push(lone.trim());
  const bdir = r.backup_dir && r.done > (r.loose || 0) ? `<div class="pp-rep-path"><span>${esc(t('prepare.rep.backup'))}</span> <bdi title="${esc(r.backup_dir)}">${esc(shortPath(r.backup_dir))}</bdi></div>` : '';
  const ldir = r.loose && r.loose_backup_dir ? `<div class="pp-rep-path"><span>${esc(t(all ? 'prepare.rep.backup' : 'prepare.rep.backupLoose'))}</span> <bdi title="${esc(r.loose_backup_dir)}">${esc(shortPath(r.loose_backup_dir))}</bdi></div>` : '';
  return { parts, kind, ico, items, ext, bdir: bdir + ldir };
}
/** the conversion's report, under the steps. After a failed request only this attempt's own report counts;
 *  an earlier run's report is offered behind "Show the last report", inside a block that says whose it is */
function ppConvOutHtml() {
  const o = PP_CONV_OUT;
  if (!o) return '';
  const r = o.report || null, s = r ? ppRepSay(r) : { parts: [], kind: 'green', ico: 'checkCircle', items: [], ext: '', bdir: '' };
  if (o.error) { s.parts.unshift(esc(t('prepare.rep.failed')) + ' ' + esc(errText(o.error))); s.kind = 'red'; s.ico = 'alert'; }
  const last = !r && o.last && o.last.report ? o.last : null;
  const acts = [
    r && r.run && r.done ? `<button class="btn btn-sm" onclick="openBackups(PP_CONV_OUT.report.run)">${icon('history')}${esc(t('backups.undoRun'))}</button>` : '',
    s.ext && !(DATA.rb && DATA.rb.on) ? `<button class="btn btn-sm" onclick="ppOpenRules()">${esc(t('prepare.rep.exportSettings'))}</button>` : '',   // writing on: rekordbox follows the new names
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
function ppConvClose() { PP_CONV_OUT = null; render(); const b = $('#pp-convert:not(:disabled)'); if (b) b.focus(); else ppFocusStep('format'); }

/* ---------- the five steps ---------- */
/** what was read and what was not: this playlist's files and the files in no playlist */
function ppFiles() {
  const mine = (DATA.tracks || []).filter(r => r.file), loose = DATA.loose || [];
  const unread = r => !!(r.unprobed || r.cloud_only);
  return { mine, loose, mineUnread: mine.filter(unread).length, unread: mine.filter(unread).length + loose.filter(unread).length };
}
/** the collection has no file at all: no steps, one sentence (files of other playlists keep the steps) */
const ppNoFiles = () => !(DATA.local_count || 0);
/* ---------- the rekordbox step: write the new files, or export ---------- */
/** what rekordbox lacks of the files the step is about, asked once for each DATA, set of files and queue */
let PP_RB = { data: null, key: '', n: null, paths: [], unreadable: false, asking: null };
/** there is a rekordbox for this system */
const ppRbHere = () => typeof wzRbPlatform === 'function' && wzRbPlatform();
/** the files the step is about: in a playlist its own (those on screen while the list is narrowed), in the whole
 *  collection the picked ones on screen */
function ppRbFiles() {
  if (scopeAll()) return PP_PICK.list();
  const mine = [...new Set((DATA.tracks || []).filter(r => r.file && r.path).map(r => r.path))];
  if (!ppNarrowed()) return mine;
  const on = new Set(PP_KEYS);
  return mine.filter(p => on.has(p));
}
const ppRbKey = files => `${(DATA.rb && DATA.rb.waiting) || 0}\n${files.join('\n')}`;
/** the answer for those files, asked for when it isn't known; the step is painted again when it comes */
function ppRbAsk(files) {
  const key = ppRbKey(files);
  if (PP_RB.data === DATA && PP_RB.key === key) return PP_RB.asking;
  const q = PP_RB = { data: DATA, key, n: null, paths: [], unreadable: false, asking: null };
  q.asking = (files.length ? api('/api/rekordbox', { op: 'new_files', paths: files }) : Promise.resolve({ paths: [] }))
    .then(r => { q.paths = r.paths || []; q.unreadable = !!r.unreadable; q.n = q.unreadable ? null : q.paths.length; },
      () => { q.unreadable = true; })
    .then(() => { if (PP_RB === q) ppRbPaint(); return q; });
  return q.asking;
}
/** after a paint: what rekordbox lacks is asked for while writing to it is on */
function ppRbLook() { if (PAGE === 'prepare' && ppRbHere() && DATA.rb && DATA.rb.on && !ppNoFiles()) ppRbAsk(ppRbFiles()); }
/** the step's text and buttons; null when it has nothing to offer (the whole collection without a rekordbox) */
function ppRbStep() {
  const all = scopeAll();
  const button = (id, ico, label, run, more = '') => `<button class="btn btn-sm${ico ? '' : ' btn-ghost'}" id="${id}" onclick="${run}" aria-describedby="pp-step-rekordbox"${more}>${ico ? icon(ico) : ''}${esc(t(label))}</button>`;
  // the export takes every playlist
  const xml = (all ? (DATA.libraries || []).length : DATA.have) ? button('pp-export', 'upload', 'prepare.aux.export', 'exportXml()') : '';
  if (!ppRbHere()) return all ? null : { text: t('prepare.step.rb'), btns: xml };
  if (!(DATA.rb && DATA.rb.on)) return { text: t('prepare.rb.off'), btns: xml + button('pp-rb-on', '', 'prepare.rb.turnOn', 'ppRbTurnOn()') };
  const files = ppRbFiles(), known = PP_RB.data === DATA && PP_RB.key === ppRbKey(files) ? PP_RB : null;
  const waiting = DATA.rb.waiting > 0;
  const review = waiting ? button('pp-rb-review', 'disc', 'prepare.rb.review', 'openRbSave()') : '';
  const save = more => button('pp-rb-save', 'disc', 'prepare.rb.save', 'ppRbSave()', more);
  const on = t('prepare.rb.on');
  if (!files.length) return { text: on, btns: review || (all ? save(` disabled title="${esc(t('prepare.scope.none'))}"`) : '') };
  if (known && known.unreadable) return { text: on, btns: review };
  if (known && known.n === 0) return waiting ? { text: on, btns: review } : { text: t('prepare.rb.has'), btns: '' };
  return { text: known && known.n ? `${on} · ${t('prepare.rb.new', { n: I18N.num(known.n) })}` : on, btns: save('') };
}
/** the step's text and buttons drawn again where they are, the focus kept on its button */
function ppRbPaint() {
  const li = PAGE === 'prepare' && $('#pp-steps-box [data-step="rekordbox"]');
  const s = li && ppRbStep();
  if (!s) return;
  const held = li.contains(document.activeElement);
  li.querySelector('.pp-step-v').textContent = s.text;
  li.querySelector('.pp-step-acts').innerHTML = s.btns;
  const next = held && (li.querySelector('button:not(:disabled)') || $('#pp-more'));
  if (next) next.focus();
}
/** the counted files into the queue, then the window that writes them */
async function ppRbSave() {
  const q = await ppRbAsk(ppRbFiles());
  if (!q.paths.length) return;
  try { rbStatus(await api('/api/rekordbox', { op: 'queue_new', paths: q.paths })); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); return; }
  ppPaintSteps();
  openRbSave();
}
/** asks, then turns writing to rekordbox on (rbsave.js) */
function ppRbTurnOn() { rbTurnOn(); }

/** the steps in order, each with what it has left. A green check stands only for files that were read, and
 *  none after a look at them that failed, until one works (ppUnchecked); rekordbox is never checked.
 *  `rows`: the whole list (ppAttention) */
function ppStepsHtml(rows, f) {
  const aiffRun = ppAiffBusy(), busy = !!(PP_ALL || PP_CONV || aiffRun), failed = ppUnchecked();
  const busyTip = busy ? esc(errText({ code: PP_CONV ? 'convert_running' : PP_ALL ? ppRunCode() : 'aiff_running' })) : '';
  const num = k => I18N.num(k);
  const all = scopeAll(), narrowed = !all && ppNarrowed();
  const of = id => rows.filter(PP_STEPS[id]).length;
  /** what the step's button takes: the picked rows on screen, or in a playlist the rows on screen */
  const taken = id => ppStepRows(id).length;
  /** a step's state: count > 0 what is left; 0 done, or done as far as the files could be read */
  const say = (id, count, todo, unread, done = 'prepare.step.done', vars = { n: num(count) }) => failed ? { text: t('prepare.step.unknown') }
    : count && all ? { text: t('prepare.step.selected', { n: num(taken(id)), m: num(count) }) }
    : count && narrowed ? { text: t('prepare.step.shown', { n: num(taken(id)), m: num(count) }) }
    : count ? { text: t(todo, vars) }
    : unread ? { text: t('prepare.step.doneSome') } : { text: t(done), ok: true };
  const names = of('names'), tags = of('tags'), renames = of('files');
  // the playlist's files, and the files in no playlist that Convert takes too (named apart)
  const fmt = rows.filter(PP_STEPS.format);
  const cMine = all ? 0 : fmt.filter(r => !r.loose).length, cLoose = fmt.length - cMine, convert = fmt.length;
  const kept = rows.filter(r => r.kept).length;   // listed, and your rules leave them as they are
  const format = !failed && !all && !f.mine.length && !cLoose ? { text: t('prepare.step.noFiles') }
    : !failed && !convert && kept ? { text: t('prepare.step.formatKept', { n: num(kept) }) }
    : all ? say('format', convert, 'prepare.step.formatTodo', f.unread)
    : say('format', convert, cLoose ? (cMine ? 'prepare.step.formatTodoPlus' : 'prepare.step.formatTodoLoose') : 'prepare.step.formatTodo', f.mineUnread, 'prepare.step.formatDone',
        { n: num(cMine), m: num(cLoose) });
  // the whole collection, a rule that converts a format: the files it covers are picked here and sent to the same run as Settings'
  const aiffN = all && ppRulesSet() ? of('aiff') : -1;
  const steps = [
    { id: 'names', name: t('prepare.step.names'), ...say('names', names, 'prepare.step.namesTodo', f.unread),
      btn: names && { id: 'pp-names', icon: 'listMusic', label: t('names.title'), run: "ppNames()" } },
    { id: 'tags', name: t('prepare.step.tags'), ...say('tags', tags, 'prepare.step.tagsTodo', f.unread),
      btn: tags && { id: 'pp-tag', icon: 'tag', label: t('tags.writeTags'), run: 'ppTag()', tip: t('prepare.ops.tagsTip') } },
    { id: 'files', name: t('prepare.rename.title'), ...say('files', renames, 'prepare.step.filesTodo', f.unread),
      btn: renames && { id: 'pp-rename', icon: 'pencil', label: t('prepare.rename.button'), run: 'ppRename(true)' } },
    { id: 'format', name: t('prepare.step.format'), ...format,
      btn: (convert || PP_CONV) && { id: 'pp-convert', icon: 'sliders', label: t('prepare.ops.convert'), run: 'ppConvert()', tip: t('prepare.ops.convertTip'),
        html: PP_CONV ? spin(t('prepare.converting')) : '' } },
    ...(aiffN < 0 ? [] : [{ id: 'aiff', name: t('prepare.step.aiff'), ...say('aiff', aiffN, 'prepare.step.done', f.unread),
      btn: (aiffN || aiffRun) && { id: 'pp-aiff', icon: 'swap', label: t('prepare.ops.aiff'), run: 'ppAiff()', tip: t('prepare.ops.aiffTip'),
        html: aiffRun ? spin(typeof stAiffText === 'function' ? stAiffText() : t('settings.aiff.converting')) : '' } }]),
  ];
  // nothing picked, or nothing of it on screen: no run to start. Check names goes file by file, so in the whole
  // collection with nothing picked it opens every name
  const nothing = s => (s.id !== 'names' || ppPicking() || !all) && (all || narrowed) && !taken(s.id);
  // while the selection bar shows, its button is the one main action
  const bar = all && (PP_PICK.size || PP_PICK.hidden);
  /** why a step's button is off: the filter or the search shows no file of it, nothing is picked, or nothing
   *  picked needs it */
  const why = id => t(!all || (ppNarrowed() && !rows.some(r => PP_STEPS[id](r) && PP_KEYS.includes(r.path))) ? 'prepare.scope.filtered'
    : PP_PICK.size ? 'prepare.scope.notNeeded' : 'prepare.scope.none');
  const first = busy || bar ? null : steps.find(s => s.btn && !nothing(s));
  const li = (s, i, button) => `<li class="pp-step" data-step="${s.id}">
    <span class="pp-step-n${s.ok ? ' ok' : ''}" aria-hidden="true">${s.ok ? icon('check') : num(i + 1)}</span>
    <span class="pp-step-h">${esc(s.name)}</span>
    <span class="pp-step-v" id="pp-step-${s.id}">${esc(s.text)}</span>
    <span class="pp-step-acts">${button}</span></li>`;
  const button = s => !s.btn ? '' : `<button class="btn btn-sm${s === first ? ' btn-primary' : ''}" id="${s.btn.id}" onclick="${s.btn.run}" aria-describedby="pp-step-${s.id}" ${
    busy ? `disabled title="${busyTip}"` : nothing(s) ? `disabled title="${esc(why(s.id))}"` : s.btn.tip ? `title="${esc(s.btn.tip)}"` : ''}>${s.btn.html || `${icon(s.btn.icon)}${esc(s.btn.label)}`}</button>`;
  const rb = ppRbStep();
  return `<ol class="pp-steps" aria-label="${esc(t('prepare.step.label'))}">${steps.map((s, i) => li(s, i, button(s))).join('')}${
    rb ? li({ id: 'rekordbox', name: 'rekordbox', text: rb.text }, steps.length, rb.btns) : ''}</ol>`;
}
/** under the steps, in a playlist: the files in other folders the player can't play, and the way to them */
function ppOthersHtml() {
  const n = ppOthers().length;
  return n ? `<p class="note-line pp-others"><span>${esc(tn('prepare.others', n))}</span><button class="btn btn-sm" onclick="ppPickOthers()">${esc(t('prepare.othersPick'))}</button></p>` : '';
}
const ppStepsBoxHtml = () => (ppNoFiles() ? '' : ppStepsHtml(PP_ROWS, ppFiles()) + ppOthersHtml());
/** the steps' counts and buttons drawn again where they are (a pick or a search changed them) */
function ppPaintSteps() { const box = $('#pp-steps-box'); if (box) box.innerHTML = ppStepsBoxHtml(); ppRbLook(); }
/** the whole collection, with those files picked and nothing narrowing the list */
async function ppPickOthers() {
  const paths = ppOthers().map(r => r.path);
  if (!paths.length || !await selectLibrary('_all', { page: 'prepare' })) return;
  PP_SHOW.set([]); PP_Q = '';
  ppVisible();
  PP_PICK.set(paths);
  render();
}
/** after a step's action: the focus stays on its button while it has something left; once it is done, the
 *  next enabled step button takes it, else More actions. A focus that went elsewhere stays there */
function ppFocusStep(step) {
  setTimeout(() => {   // after a closing dialog has given the focus back
    const act = document.activeElement;
    if (PAGE !== 'prepare' || topOverlay() || (act && act !== document.body && act.isConnected)) return;
    const steps = [...document.querySelectorAll('.pp-steps > li')];
    const from = steps.findIndex(li => li.dataset.step === step);
    if (from < 0) return;
    const next = steps.slice(from).map(li => li.querySelector('button:not(:disabled)')).find(Boolean) || $('#pp-more');
    if (next) next.focus();
  }, 20);
}

PAGES.prepare = {
  title: () => t('prepare.title'),
  // the player the files are checked for: one line under the title, Change opens the list
  sub: () => {
    const p = ppDevice().label;
    return factsHtml([p ? th('prepare.player', { player: p }) : esc(t('prepare.playerAny')),
      `<a href="#" class="pp-change" onclick="event.preventDefault();ppDevicePop(this)" aria-haspopup="dialog">${esc(t('prepare.change'))}</a>`]);
  },
  actions: () => `<button class="btn pp-more" id="pp-more" onclick="ppMore(this)" aria-haspopup="menu">${icon('more')}${esc(t('prepare.more'))}</button>`,
  search: false,
  after: () => { PP_NAV.sync(); ppRbLook(); },
  // the bar of the picks (whole collection): the steps' actions over the picked rows on screen
  selbar: () => {
    if (!scopeAll()) return '';
    const off = PP_ALL || PP_CONV || ppAiffBusy() ? ' disabled' : '';
    const acts = [['tags', 'tag', 'prepare.sel.tags', 'ppTag()'], ['files', 'pencil', 'prepare.sel.rename', 'ppRename(true)'],
      ['format', 'sliders', 'prepare.sel.convert', 'ppConvert()'], ['aiff', 'swap', 'prepare.sel.aiff', 'ppAiff()']]
      .map(a => [...a, ppStepRows(a[0]).length]).filter(a => a[4] > 0);
    return PP_PICK.bar(acts.map(([, ico, key, run, n], i) => `<button class="btn btn-sm${i ? '' : ' btn-primary'}" onclick="${run}"${off}>${icon(ico)}${esc(t(key, { n: I18N.num(n) }))}</button>`).join(''));
  },
  body: () => {
    const shown = ppVisible(), rows = PP_ROWS, f = ppFiles();
    ppAllResume();   // once: a run started before a reload
    const all = scopeAll();
    if (DATA !== PP_SEEN) {   // new data: picks and failures of files that are gone go with it
      PP_SEEN = DATA;
      if (all) PP_PICK.prune(rows.map(r => r.path));
      const have = new Set([...(DATA.tracks || []).map(r => r.file), ...(DATA.loose || []).map(r => r.file)]);
      for (const k of PP_FAILED.keys()) if (!have.has(k)) PP_FAILED.delete(k);
    }
    const pick = all && !ppNoFiles() ? ppPickBarHtml() : '';
    const steps = `<div id="pp-steps-box">${ppStepsBoxHtml()}</div>`;
    // this playlist's files a cloud drive keeps only online: every run here leaves them out (how to keep them: sync.js)
    const co = Number(DATA.cloud_only) || 0;
    const cloud = co ? `<div class="pp-skip" title="${esc(tn('prepare.cloudOnly', co).replace(/<[^>]+>/g, ''))}">${icon('cloud')}<span>${esc(t('prepare.st.cloud', { n: I18N.num(co) }))}</span>${
      typeof syncKeepHelp === 'function' ? `<button class="btn btn-sm btn-ghost" onclick="syncKeepHelp(syncMainProvider())">${esc(t('prepare.st.cloudHow'))}</button>` : ''}</div>` : '';
    // the list, or one sentence for what it would hold (none after a look that failed, ppStateHtml)
    const stale = ppUnchecked() && rows.length ? `<span class="pp-stale">${esc(t('prepare.list.stale'))}</span>` : '';
    const check = PP_CHECK.state === 'checking' ? `<div class="pp-check" role="status">${spin(t('prepare.st.checking'))}</div>`
      : PP_CHECK.state === 'failed' ? noteHtml(`<p>${esc(PP_CHECK.err ? t('prepare.st.failedWhy', { msg: errText(PP_CHECK.err) }) : t('prepare.st.failed'))}</p>`,
        `<button class="btn btn-sm" onclick="ppRescan()">${icon('refresh')}${esc(t('prepare.st.rescan'))}</button>`, 'red', 'alert') : '';
    const lib = (DATA.libraries || []).find(l => l.id === DATA.active);
    const open = rows.filter(r => !r.kept).length;
    const list = rows.length ? `
      <div class="section pp-head"><span>${esc(t('prepare.attention'))}</span> ${open ? badge(I18N.num(open)) : ''}${all ? '' : `<span class="pp-scope">${esc(t('prepare.list.scope', { playlist: lib ? lib.name : '' }))}</span>`}${stale}</div>
      ${ppControlsHtml()}
      <div id="pp-list-box">${ppListHtml(shown)}</div>` : ppStateHtml(f);
    return pick + steps + cloud + ppJobHtml() + ppConvOutHtml() + check + list;
  },
};
/** the list is empty: what was checked, and no more. The green check only when every file was read and nothing
 *  runs or is being looked at. After a look that failed nothing at all, until one works: the note about it (or the
 *  retry's spinner) and the steps' "Not checked" say enough. A collection with no files keeps its own screen */
function ppStateHtml(f) {
  const box = o => `<div class="table pp-state">${emptyHtml(o)}</div>`;
  if (ppNoFiles()) return box({ ico: 'folder', title: esc(t('prepare.st.empty')),
    acts: `<button class="btn btn-sm" onclick="go('collection')">${icon('folder')}${esc(t('prepare.st.openColl'))}</button>` });
  if (ppUnchecked()) return '';
  const read = r => !r.unprobed && !r.cloud_only;
  const mine = f.mine.filter(read).length, all = mine + f.loose.filter(read).length;
  const player = ppDevice().label, n = I18N.num(mine);
  const lines = [
    t('prepare.st.okNames', { n: I18N.num(all) }),
    scopeAll() ? '' : player ? t('prepare.st.okFormat', { player, n }) : t('prepare.st.okFormatAny', { n }),
    f.unread ? t('prepare.st.notRead', { n: I18N.num(f.unread) }) : '',
    !scopeAll() && (DATA.libraries || []).length > 1 ? t('prepare.st.others') : '',
  ].filter(Boolean);
  const green = !f.unread && !PP_ALL && !PP_CONV && !PP_CHECK.state;
  return box({ ...(green ? { kind: 'green' } : {}), title: esc(t('prepare.st.ready')), text: lines.map(esc).join('<br>') });
}
/** Settings, at the file conversion rules (the card that holds their controls) */
function ppOpenRules() {
  go('settings');
  setTimeout(() => { const c = document.getElementById('st-aiff-convert') || document.getElementById('st-originals'); const box = c && (c.closest('.card, .st-card, section') || c); if (box) box.scrollIntoView({ block: 'start' }); }, 50);
}
/** Settings, at the rekordbox card, the focus on its switch (on its heading when it has none). Turns nothing on */
function ppRbSettings() {
  go('settings');
  let tries = 0;
  const at = () => {
    if (PAGE !== 'settings') return;
    const row = $('#st-rbx'), card = row && row.closest('.card');
    // the card's switch comes with the status the page asks for, its id with the section index
    if ((typeof ST_RBX === 'undefined' || !ST_RBX || !card || !card.id) && ++tries < 30) { setTimeout(at, 100); return; }
    if (!card || !card.id) return;
    stJumpCard(card.id, 'integrations');
    const sw = $('#st-rbx-on');
    if (sw && !sw.disabled) sw.focus({ preventScroll: true });
  };
  setTimeout(at, 300);
}
/** Change next to the player's name: the list of players in a small popover */
function ppDevicePop(anchor) {
  const m = showPopover(anchor, `<div class="pop-title">${esc(t('prepare.device.title'))}</div>
    <div class="pp-dev-pop"><div class="select-wrap pp-select"><select id="pp-device" aria-label="${esc(t('prepare.device.title'))}" onchange="ppSetDevice(this.value)">${
      (DATA.devices || []).map(d => `<option value="${esc(d.id)}"${d.id === DATA.device ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select></div>
    <p class="pop-tx">${th('prepare.device.text')}</p></div>`, { cls: 'pp-dev' });
  const sel = m && m.querySelector('select'); if (sel) sel.focus();
}
/** More actions: what is not a step, those with nothing to do left out */
function ppMore(anchor) {
  const files = DATA.local_count || 0, na = (DATA.art && DATA.art.add) || 0, b = DATA.backups || 0;
  const kept = b || DATA.backup_bytes;
  const free = !PP_ALL && !PP_ALL_ASKING && !PP_CONV;
  const all = scopeAll();   // there: no run over every file, no cover art; the pattern goes to the picked files
  const cm = (DATA.tracks || []).filter(r => r.check_match).length;   // Check file, one at a time (pages/checkfile.js)
  const items = [
    { label: t('prepare.tags.every'), icon: 'listMusic', hint: t('prepare.tags.checkAllTip'), onclick: () => openCheckNames('all') },
    ...(cm ? [{ label: t('playlist.check.menu') + ` (${I18N.num(cm)})`, icon: 'link', hint: t('playlist.check.menuTip'), onclick: () => openCheckMatch() }] : []),
    ...(files && free && !all ? [{ label: t('prepare.tags.all'), icon: 'refresh', hint: t('prepare.tags.allTip'), onclick: ppTagAll }] : []),
    ...(na && free && !all ? [{ label: t('prepare.tags.art') + ` (${I18N.num(na)})`, icon: 'image', hint: t('prepare.tags.artTip'), onclick: ppArt }] : []),
    '-',
    ...((DATA.have || (DATA.loose || []).length) && free ? [{ label: t('prepare.rename.pattern'), icon: 'pencil', onclick: () => ppRename(),
      ...(all && !PP_PICK.size ? { disabled: true, hint: t('prepare.scope.none') }
        : !all && ppNarrowed() && !ppShown().length ? { disabled: true, hint: t('prepare.scope.filtered') } : {}) }] : []),
    // the backups can be restored whether anything is left to convert or not
    ...(kept && free ? [{ label: t('prepare.compat.restore') + (b ? ` (${I18N.num(b)})` : ''), icon: 'history', hint: t('prepare.compat.restoreTip'), onclick: () => openBackups() }] : []),
    { label: t('prepare.rulesOpen'), icon: 'swap', onclick: ppOpenRules },
    '-',
    { label: t('prepare.cues.button'), icon: 'sliders', hint: t('prepare.cues.tip'), onclick: ppCueFix },
    // with writing on, the step saves to rekordbox: the export is here
    ...(!all && DATA.have && DATA.rb && DATA.rb.on && ppRbHere() ? [{ label: t('prepare.aux.export'), icon: 'upload', onclick: exportXml }] : []),
    { label: t('prepare.aux.rbSettings'), icon: 'settings', onclick: ppRbSettings },
  ].filter((x, i, all) => x !== '-' || (i > 0 && all[i - 1] !== '-'));
  showMenu(anchor, items, { align: 'right' });
}

/* ---------- actions ---------- */
/** a model chosen in Change: the list is checked again for it; it changes when the answer is in, and the focus goes back to Change */
async function ppSetDevice(id) {
  ppChecking();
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
  ppChecking();
  render();
  try { DATA = await api('/api/rescan', {}); PP_CHECK = { state: '', err: null }; }
  catch (e) { PP_CHECK = { state: 'failed', err: e }; }
  render();
}
function ppBusy(id, text) {
  const b = $(id); if (!b) return;
  b.disabled = true; b.innerHTML = spin(text);
}
/** the whole collection with files picked, on screen or not */
const ppPicking = () => scopeAll() && !!(PP_PICK.size || PP_PICK.hidden);
/** step 1: the names worth a look, this playlist's files and those in no playlist. The whole collection with
 *  files picked: only the picked ones on screen; a narrowed playlist: the files on screen */
async function ppNames() {
  const only = ppPicking() ? new Set(ppPicked().map(r => r.name)) : !scopeAll() && ppNarrowed() ? new Set(ppShown().map(r => r.name)) : null;
  if (only && !ppStepRows('names').length) return;
  await openCheckNames('check', null, { files: true, ...(only ? { only } : {}) });
  ppFocusStep('names');
}
/** step 2: tags into this playlist's files and those in no playlist that miss them */
async function ppTag() {
  // the whole collection: the picked files; a narrowed playlist: the files on screen
  const files = scopeAll() || ppNarrowed() ? ppStepRows('tags').map(ppFileKey) : null;
  if (files && !files.length) return;
  ppBusy('#pp-tag', t('tags.writingTags'));
  await writeTagsAsking(false, null, true, files);   // pages/playlist.js: asks before a file's own name is replaced
  render();
  ppFocusStep('tags');
}
/** step 3: the preview of the new names, the files in no playlist included. `step`: only the files that have a new
 *  name (More actions changes the pattern, which may give one to any of them). The whole collection: the picked
 *  files; a narrowed playlist: the files on screen */
async function ppRename(step) {
  const all = scopeAll(), narrowed = !all && ppNarrowed();
  const keys = step && (all || narrowed) ? ppStepRows('files').map(r => r.name) : all ? ppPicked().map(r => r.name)
    : narrowed ? ppShown().map(r => r.name) : null;
  if (keys && !keys.length) return;
  await openRename(keys, keys ? {} : { loose: true });   // app.js: settles once the files are renamed or the dialog is closed
  ppFocusStep('files');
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
    comes back as the bar over the list and its report under the steps. */
function ppAllResume() {
  if (PP_ALL_LOOKED) return;
  PP_ALL_LOOKED = true;
  const get = () => fetch('/api/tag/progress').then(r => r.json());
  get().then(async p => {
    if (!p.running || p.kind === 'aiff' || PP_ALL || PP_ALL_ASKING || PP_CONV) return;   // a WAV to AIFF run is followed in Settings
    const conv = p.kind === 'convert', run = p.run;
    if (conv) PP_CONV = { done: p.done, total: p.total, run, stopping: p.stopping }; else PP_ALL = p;
    render();
    while (p.running) {
      await new Promise(r => setTimeout(r, 700)); p = await get().catch(() => p);
      if (!p.running) break;
      if (conv) { PP_CONV = { done: p.done, total: p.total, run, stopping: p.stopping }; ppJobPaint(); } else ppAllShow(p);
    }
    PP_ALL = null; PP_CONV = null;
    try { DATA = await api('/api/rescan', {}); } catch {}   // POST: queued behind the run, so the counts are fresh
    if (conv && p.report && p.run === run) { PP_CONV_OUT = { report: p.report, run, open: true }; ppNoteFails(p.report); }   // the report of the run that was followed, no other
    render();
    if (p.report && !conv) (p.kind === 'art' ? artToast : tagToast)(p.report);
  }, () => {});
}

/* ---------- Convert files: one confirmation that names what happens to the originals, then the run and its report ---------- */
/** the files part of the confirmation: a line for each thing the run does, those at 0 left out */
function ppConvFilesHtml(pv) {
  const lines = [
    ...(pv.same ? [tnh('prepare.conv.same', pv.same)] : []),
    ...(pv.renamed || []).map(r => tnh('prepare.conv.renamed', r.n, { from: r.from, to: r.to })),
    ...(pv.blocked ? [th('prepare.conv.blocked', { n: I18N.num(pv.blocked) })] : []),
  ];
  return lines.map(l => `<p>${l}</p>`).join('');
}
/** the rekordbox part of a conversion's question (also Settings' rules run): only when a file gets a new name
 *  (`renames` files). `lost`: how many of those rekordbox has, null when its database can't be read */
function ppConvRbHtml(renames, lost) {
  if (!renames) return '';
  if (DATA.rb && DATA.rb.on) return `<p>${esc(t('prepare.conv.rbOn'))}</p>`;
  if (lost === 0 || lost === undefined) return '';
  const text = lost === null ? esc(t('prepare.conv.rbUnread')) : tnh('prepare.conv.rbLost', lost);
  return ppConvNote(`<p>${text} <a href="#" class="pp-conv-link" onclick="event.preventDefault();ppConvRbGo(this)">${esc(t('prepare.conv.rbTurnOn'))}</a></p>`, 'amber');
}
const ppConvNote = (html, kind) => `<div class="pp-conv-note">${noteHtml(html, '', kind, 'alert')}</div>`;
/** the originals do not fit into the free space */
const ppConvNoSpace = () => ppConvNote(`<p>${esc(t('prepare.conv.noSpace'))}</p>`, 'red');
/** the warning's link: the dialog closes as Cancel does, then Settings at rekordbox */
function ppConvRbGo(el) {
  const no = el.closest('.dialog').querySelector('[data-close]');
  if (no) no.click();
  ppRbSettings();
}
/** the confirmation of a conversion for the player, from its preview (POST /api/convert {preview}): the files,
 *  the originals (always kept), rekordbox. True when the user said Convert */
function ppConvertAsk(pv) {
  const dev = ppDevice().label;
  const short = pv.free_bytes != null && pv.bytes > pv.free_bytes;
  const dir = d => d ? `<div class="path">${icon('folder')}<span class="pp-conv-lbl">${esc(t('prepare.conv.backupDir'))}</span> <bdi title="${esc(d)}">${esc(shortPath(d))}</bdi></div>` : '';
  const orig = `<p>${esc(t(pv.free_bytes == null ? 'prepare.conv.origNoFree' : 'prepare.conv.orig', { size: I18N.bytes(pv.bytes || 0), free: I18N.bytes(pv.free_bytes || 0) }))}</p>`
    + (pv.total > pv.loose ? dir(pv.backup_dir) : '')
    // files in no playlist keep their originals apart; in the whole collection every file is one of them
    + (pv.loose ? (scopeAll() ? '' : `<p>${esc(t('prepare.conv.loose', { n: I18N.num(pv.loose) }))}</p>`) + dir(pv.loose_backup_dir) : '')
    + (short ? ppConvNoSpace() : '');
  const rb = ppConvRbHtml((pv.renamed || []).reduce((a, r) => a + r.n, 0), pv.rb_lost);
  const part = (n, head, body) => `<section class="pp-conv-sec" aria-labelledby="pp-conv-h${n}"><h4 id="pp-conv-h${n}">${esc(t(head))}</h4>${body}</section>`;
  return dialog({
    wide: true,
    title: `${esc(t('prepare.conv.title'))} <span class="pp-conv-n">· ${esc(t('prepare.conv.count', { n: I18N.num(pv.total) }))}</span>`,
    sub: dev ? esc(dev) : '',
    body: part(1, 'prepare.conv.filesH', ppConvFilesHtml(pv)) + part(2, 'prepare.conv.origH', orig) + (rb ? part(3, 'prepare.conv.rbH', rb) : ''),
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" data-a="ok"${short ? ' disabled' : ''}>${icon('sliders')}${esc(tn('prepare.conv.ok', pv.total))}</button>`,
    open(dlg, done) {
      dlg.classList.add('pp-conv');
      dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
      dlg.querySelector('[data-a=ok]').onclick = () => done(true);
      dlg.querySelector('[data-close]').focus();   // Cancel first, also when Enter opened the dialog
    },
  }).then(v => !!v);
}
/** Convert one file (a row's button, Collection's menu; app.js convertOne): it goes at once, as before, unless
 *  rekordbox would lose it with writing off or its original has no room. Then this dialog asks first */
async function ppConvertOneAsk(key, note = '') {
  if (PP_CONV_ASKING) return false;
  PP_CONV_ASKING = true;
  const said = msg => note ? msg + ' · ' + note : msg;   // `note`: the playlist that was opened for this file
  try {
    const pv = await api('/api/convert', { ...oneFile(key), preview: true });
    if (!pv.total) {
      toast(said(pv.blocked ? t('prepare.conv.blocked', { n: I18N.num(pv.blocked) }) : t(pv.kept_rules ? 'common.convertOne.skipped' : 'common.convertOne.nothing')));
      return false;
    }
    const lost = !(DATA.rb && DATA.rb.on) && pv.rb_lost !== 0, short = pv.free_bytes != null && pv.bytes > pv.free_bytes;
    const ok = lost || short ? await ppConvertAsk(pv) : true;
    if (!ok && note) toast(note);
    return ok;
  } catch (e) { toast(said(t('common.error', { msg: errText(e) })), true); return false; }
  finally { PP_CONV_ASKING = false; }
}
/** the report's first sentence, for the toast */
function ppConvSummary(o) {
  const r = o && o.report, items = r ? (r.error_items && r.error_items.length ? r.error_items : (r.errors || [])) : [];
  if (!r) return [t('prepare.rep.failed') + (o && o.error ? ' ' + errText(o.error) : ''), true];
  if (r.cancelled) return [[ppCancelled(r), items.length ? t('prepare.rep.errors', { errors: I18N.num(items.length) }) : ''].filter(Boolean).join(' '), !!items.length];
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
    if (p.total) { PP_CONV = { done: p.done, total: p.total, run, stopping: p.stopping }; ppJobPaint(); }
    await new Promise(r => setTimeout(r, 700));
    p = await get();
  }
  return p;
}
async function ppConvert() {
  if (PP_CONV || PP_CONV_ASKING || PP_ALL || PP_ALL_ASKING) return;   // a second click starts no second run
  // the whole collection: the picked files are sent; a narrowed playlist: those on screen
  const rows = scopeAll() || ppNarrowed() ? ppStepRows('format') : null, files = rows && rows.map(ppFileKey);
  if (rows && !rows.length) return void toast(t('prepare.step.done'));
  if (!rows && !((DATA.incompatible || 0) + (DATA.incompatible_loose || 0))) return;
  PP_CONV_ASKING = true;
  ppBusy('#pp-convert', t('prepare.ops.convert'));
  const back = () => { render(); const b = $('#pp-convert'); if (b && (!document.activeElement || document.activeElement === document.body)) b.focus(); };
  let pv = null, ok = false;
  try {
    pv = await api('/api/convert', files ? { preview: true, files } : { preview: true });
    back();
    if (pv.total) ok = await ppConvertAsk(pv);
    else toast([t('prepare.step.done'), pv.blocked ? t('prepare.conv.blocked', { n: I18N.num(pv.blocked) }) : ''].filter(Boolean).join(' '));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); back(); }
  finally { PP_CONV_ASKING = false; }
  if (!ok) return;
  const run = ppConvRunId();
  PP_CONV = { done: 0, total: pv.total, run }; PP_CONV_OUT = null;
  ppTrying(files);
  render();
  // the count of this attempt's run only (also the Tasks ring)
  const stop = followRun(p => { if (PP_CONV && p.total && p.run === run) { PP_CONV = { done: p.done, total: p.total, run, stopping: p.stopping }; ppJobPaint(); } });
  try {
    DATA = await qTask(t('app.queue.convert'), () => api('/api/convert', files ? { run, files } : { run }), { run: true });
    PP_CONV_OUT = { run, report: DATA.convert_report || { done: 0 }, open: true };
  } catch (e) {
    // a refused or unanswered request does not mean nothing changed: read the folder again. A report counts as this
    // attempt's only when the server's run carries this attempt's id; any other is an earlier run's, offered apart
    PP_CONV_OUT = { run, error: e, report: null, last: null };
    const p = await ppConvAfter(run);
    if (p && p.kind === 'convert' && p.report && !p.running) {
      // this attempt's run ended with its report (only a finished run has one): the request's failure was its answer's
      // alone, the report says what happened
      if (p.run === run) PP_CONV_OUT = { run, report: p.report, open: true };
      else PP_CONV_OUT.last = { report: p.report, started: Number(p.started) || 0 };
    }
    try { DATA = await api('/api/rescan', {}); } catch {}
  } finally { stop(); PP_CONV = null; }
  ppNoteFails(PP_CONV_OUT.report);
  render();
  const [msg, err] = ppConvSummary(PP_CONV_OUT);
  toast(msg, err);
  // the last file converted: on to the next step, the report stays over the list. Else the report is read first
  const rep = $('#pp-conv-out');
  if (!err && !DATA.incompatible && !DATA.incompatible_loose) ppFocusStep('format'); else if (rep) rep.focus({ preventScroll: false });
}
/** step: WAV to AIFF for the picked files the rule covers (whole collection): Settings' preview, confirmation and run,
 *  sent with `files`; with none of them picked nothing is sent */
async function ppAiff() {
  if (PP_CONV || PP_CONV_ASKING || PP_ALL || PP_ALL_ASKING || ppAiffBusy()) return;
  const files = ppStepRows('aiff').map(r => r.path);
  if (!files.length) return void toast(t('prepare.scope.noneAiff'));
  await stAiffConvert(files);   // pages/settings.js: the run is followed there (the Tasks ring, a reload) and its report shown
  ppFocusStep('aiff');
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
const ppCueErr = e => errText(e);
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
