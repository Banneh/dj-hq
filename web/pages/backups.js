/* Restore originals: the originals DJ HQ keeps (POST /api/backups), per playlist and per conversion;
   each file can be undone alone, or a whole conversion at once. Opened from Prepare and Settings. */

/** the open dialog: { dlg, run, view, error, busy, groups, files, open, focus, group } */
let BK = null;

/** `run`: the conversion whose group starts open (else the first one) */
function openBackups(run) {
  if (BK) return;
  const bk = BK = { dlg: null, run: run || '', view: null, error: null, busy: false, groups: [], files: [], open: null, focus: '', group: '' };
  dialog({
    wide: true,
    title: esc(t('backups.title')),
    sub: '<span id="bk-sub"></span>',
    body: '<div id="bk-body"></div>',
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.close'))}</button>`,
    open(dlg) { bk.dlg = dlg; dlg.classList.add('bk'); bkPaint(); bkLoad(); },
  }).then(() => { if (BK === bk) BK = null; });
}

async function bkLoad() {
  const bk = BK;
  if (!bk) return;
  if (bk.error) { bk.error = null; bkPaint(); }
  try { bk.view = await api('/api/backups', {}); } catch (e) { bk.error = e; }
  if (BK === bk) bkPaint();
}

const bkExt = x => x === 'aif' ? 'AIFF' : String(x || '').toUpperCase();
const bkState = { back: 'backups.stBack', folder: 'backups.stFolder', twin: 'backups.stTwin', taken: 'backups.stTaken' };
/** a group of deleted or replaced files: put back as they are, nothing is converted back */
const bkPut = g => g.kind === 'deleted' || g.kind === 'replaced';

function bkTitle(g) {
  if (g.kind === 'player') return t('backups.gPlayer', { player: g.device || '' });
  const key = { rules: 'backups.gRules', move: 'backups.gMove', deleted: 'backups.gDeleted', replaced: 'backups.gReplaced' }[g.kind];
  return t(key || 'backups.gEarlier');
}

function bkFileHtml(f) {
  const i = BK.files.push(f) - 1;
  const from = bkExt(f.from_ext), to = bkExt(f.to_ext);
  const end = f.state === 'can'
    ? `<button class="btn btn-sm bk-undo" data-k="u:${esc(f.id)}" onclick="bkUndo(${i})" aria-label="${esc(t('backups.undo') + ': ' + f.name)}" ${BK.busy ? 'disabled' : ''}>${icon('undo')}${esc(t('backups.undo'))}</button>`
    : `<span class="bk-state">${esc(t(bkState[f.state]))}</span>`;
  return `<li class="bk-file"><div><div class="bk-name"><bdi>${esc(f.name)}</bdi></div>
    <div class="bk-fmt">${esc(from === to ? from : t('backups.now', { from, to }))}</div></div>${end}</li>`;
}

function bkGroupHtml(lib, g) {
  const key = lib.id + '/' + g.run;
  const i = BK.groups.push(g) - 1;
  const can = g.files.filter(f => f.state === 'can').length;
  const meta = [g.at ? `${fmtDate(g.at)} ${fmtTime(g.at)}` : '', tn('backups.files', g.files.length),
    I18N.bytes(g.files.reduce((n, f) => n + f.bytes, 0))].filter(Boolean);
  return `<details class="bk-group" data-g="${esc(key)}"${BK.open.has(key) ? ' open' : ''}>
    <summary data-k="g:${esc(key)}"><span class="bk-gt">${esc(bkTitle(g))}</span> <span class="bk-meta">${meta.map(esc).join(' · ')}</span></summary>
    ${can ? `<div class="bk-all"><button class="btn btn-sm bk-undo" data-k="a:${esc(key)}" onclick="bkUndoAll(${i})" ${BK.busy ? 'disabled' : ''}>${icon('history')}${esc(t('backups.undoAll', { n: I18N.num(can) }))}</button></div>` : ''}
    <ul class="bk-files">${g.files.map(bkFileHtml).join('')}</ul></details>`;
}

function bkPaint() {
  const bk = BK;
  if (!bk || !bk.dlg) return;
  const body = bk.dlg.querySelector('#bk-body'), sub = bk.dlg.querySelector('#bk-sub');
  // what is open and where the focus is, so a redraw keeps both
  const had = [...body.querySelectorAll('details.bk-group')];
  if (had.length) bk.open = new Set(had.filter(d => d.open).map(d => d.dataset.g));
  const at = body.contains(document.activeElement) ? document.activeElement.dataset.k : '';
  if (at) bk.focus = at;
  bk.groups = []; bk.files = [];
  sub.textContent = '';
  if (bk.error) {
    body.innerHTML = emptyHtml({ ico: 'alert', title: esc(t('backups.failed', { msg: errText(bk.error) })),
      acts: `<button class="btn btn-sm" onclick="bkLoad()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
    return;
  }
  if (!bk.view) { body.innerHTML = `<p class="bk-load" role="status">${spin(t('backups.loading'))}</p>`; return; }
  const libs = bk.view.libs || [];
  const all = libs.flatMap(l => l.groups.map(g => ({ key: l.id + '/' + g.run, g })));
  const files = all.flatMap(x => x.g.files), n = files.length;
  if (n) sub.textContent = t('backups.sub', { n: I18N.num(n), size: I18N.bytes(files.reduce((k, f) => k + f.bytes, 0)) });
  if (!bk.open) {
    const asked = all.filter(x => x.g.run === bk.run);
    bk.open = new Set((asked.length ? asked : all.slice(0, 1)).map(x => x.key));
  }
  const other = l => l.other && l.other.files
    ? `<p class="bk-other">${esc(t('backups.other', { n: I18N.num(l.other.files), size: I18N.bytes(l.other.bytes) }))}</p>` : '';
  body.innerHTML = (n ? `<p>${esc(t('backups.lead'))}</p>` : `<p>${esc(t('backups.empty'))}</p>`)
    + libs.map(l => `<section class="bk-lib"><h4>${esc(l.loose ? t('backups.loose') : l.name)}</h4>${l.groups.map(g => bkGroupHtml(l, g)).join('')}${other(l)}</section>`).join('');
  if (bk.focus && !bk.busy) {
    // the button that was pressed, or (it has gone) its group's heading
    const stops = [...body.querySelectorAll('[data-k]')];
    const was = bk.focus;
    const back = stops.find(x => x.dataset.k === was)
      || stops.find(x => x.dataset.k.startsWith('g:') && x.parentElement.dataset.g === bk.group) || stops[0];
    if (back) back.focus({ preventScroll: true });
    else { const h = bk.dlg.querySelector('.dlg-head h3'); h.tabIndex = -1; h.focus({ preventScroll: true }); }
    bk.focus = ''; bk.group = '';
  }
}

/** one restore request; every Undo is off while it runs, then the list is read again */
async function bkRestore(ids, from) {
  const bk = BK;
  if (!bk || bk.busy || !ids.length) return;
  const act = document.activeElement, group = from && from.closest('details.bk-group');
  bk.focus = (act && act.dataset.k) || '';
  bk.group = group ? group.dataset.g : '';
  bk.busy = true;
  bk.dlg.querySelectorAll('.bk-undo').forEach(b => { b.disabled = true; });
  try {
    DATA = await qTask(t('app.queue.restore'), () => api('/api/restore', { ids }));
    render();
    const [msg, err] = fileReport(DATA.restore_report, 'prepare.restoreFailed', 'prepare.restoreDone');
    toast(msg, err);
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  bk.busy = false;
  if (BK === bk) await bkLoad();
}

function bkUndo(i) {
  const f = BK && BK.files[i];
  if (f) bkRestore([f.id], document.activeElement);
}

async function bkUndoAll(i) {
  const bk = BK;
  if (!bk || bk.busy) return;
  const g = bk.groups[i], put = bkPut(g);
  const ids = g.files.filter(f => f.state === 'can').map(f => f.id);
  const from = document.activeElement;
  const ok = await uiConfirm({
    title: tn(put ? 'backups.askPut.title' : 'prepare.restoreAsk.title', ids.length),
    body: put ? `<p>${th('backups.askPut.text')}</p>` : `<p>${th('prepare.restoreAsk.p1')}</p><p>${th('prepare.restoreAsk.p2')}</p>`,
    ok: t('prepare.restoreAsk.ok'), icon: 'history',
  });
  if (ok) await bkRestore(ids, from);
}
