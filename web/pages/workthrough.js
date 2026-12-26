/* Work-through mode: the missing tracks one at a time — open the link, grab the file in
   the browser, DJ HQ watches the downloads folder and moves the file in when it lands.
   Entry point: openWorkThrough() (the "Work through" button on the Missing page). */

// found: the download matched to this track · pick: a new file it might be, offered with "Use this file"
// base: the unmatched files there when the dialog opened · here: those there when this track was shown
let WT = null;   // { ids, i, dlg, done, timer, found, pick, base, here, moved, opened, busy }

const wtTrack = id => (DATA.tracks || []).find(t => t.id === id);
const wtStillMissing = t => t && !t.have && !t.na;

function openWorkThrough() {
  if (WT) return;
  let rows = (PAGE === 'missing' && Array.isArray(LAST_ROWS) ? LAST_ROWS : []).filter(r => r.links && r.links.length);
  if (!rows.length) rows = (DATA.tracks || []).filter(r => !r.have && !r.na && r.links && r.links.length);
  modal((dlg, done) => {
    WT = { ids: rows.map(r => r.id), i: 0, dlg, done, timer: null, found: null, pick: null, base: null, here: null, moved: 0, opened: false, busy: false };
    WT.onKey = e => {
      // a dialog or a menu over this one has the keys (app.js layerOwns)
      if (!WT || !layerOwns(dlg) || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
      const onControl = /^(BUTTON|A)$/.test((document.activeElement && document.activeElement.tagName) || '') && dlg.contains(document.activeElement);
      if (e.key === 'ArrowRight') { e.preventDefault(); wtNext(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); wtBack(); }
      // once the file has landed, Enter moves it in; before that it opens the link
      // (a file only offered waits for its button)
      else if (e.key === 'Enter' && !onControl) { e.preventDefault(); if (WT.found) wtMove(WT.found); else if (!WT.pick) wtOpenLink(); }
      else if ((e.key === 'n' || e.key === 'N') && !onControl) { e.preventDefault(); wtNotAvailable(); }
    };
    document.addEventListener('keydown', WT.onKey);
    wtRender();
    WT.timer = setInterval(wtPoll, 5000);
    wtPoll();
  }, { wide: true }).then(() => {
    if (WT) { clearInterval(WT.timer); document.removeEventListener('keydown', WT.onKey); }
    WT = null;
    render();
    if (typeof loadInbox === 'function') loadInbox({ quiet: true });
  });
}

/* ---------- navigation ---------- */
function wtCurrent() {
  if (!WT) return null;
  // tracks that were moved in or parked meanwhile drop out of the list
  WT.ids = WT.ids.filter(id => wtStillMissing(wtTrack(id)));
  if (WT.i > WT.ids.length) WT.i = WT.ids.length;
  return WT.i < WT.ids.length ? wtTrack(WT.ids[WT.i]) : null;
}
/** draw the track at WT.i as one just shown, and look for its file */
function wtShow() {
  WT.found = null; WT.pick = null; WT.here = null; WT.opened = false;
  wtRender();
  wtPoll();
}
function wtGoto(i) {
  if (!WT) return;
  WT.i = Math.max(0, Math.min(i, WT.ids.length));
  wtShow();
}
/** Undo took a change back: the track returns to its old place and is shown */
function wtRestore(id, i, moved) {
  if (!WT || !wtStillMissing(wtTrack(id))) return;
  if (!WT.ids.includes(id)) { WT.ids.splice(Math.min(i, WT.ids.length), 0, id); if (moved && WT.moved) WT.moved--; }
  WT.i = WT.ids.indexOf(id);
  wtShow();
}
function wtNext() { if (WT) wtGoto(WT.i + 1); }
function wtBack() { if (WT && WT.i > 0) wtGoto(WT.i - 1); }

function wtOpenLink() {
  const tr = wtCurrent(); if (!tr || !tr.links.length) return;
  const l = tr.links[0];
  if (ownFetch(l)) freeDownload(l.url, null, { id: isDirect(l) ? tr.id : '', track: tr.id, name: [tr.artist, tr.title].filter(Boolean).join(' - ') }).then(r => { if (r === false) window.open(l.url, '_blank', 'noopener'); });
  else window.open(l.url, '_blank', 'noopener');
  WT.opened = true;
  wtStatus();
}

async function wtNotAvailable() {
  const tr = wtCurrent(); if (!tr || WT.busy) return;
  WT.busy = true;
  const i = WT.i;
  try {
    const v = await api('/api/override', { id: tr.id, status: 'na' });
    const ref = v.undo_ref; delete v.undo_ref; delete v.unchanged;
    DATA = v;
    toast(t('workthrough.parked', { title: tr.title }), false, 0, undoThen(ref, () => wtRestore(tr.id, i)));
    inboxChanged();
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  if (!WT) return;
  WT.busy = false;
  wtShow();   // the track dropped out of the list, so the next one is already in place
}

async function wtMove(it) {
  const tr = wtCurrent(); if (!tr || WT.busy) return;
  WT.busy = true;
  const i = WT.i;
  const b = WT.dlg.querySelector(it === WT.pick ? '#wt-use' : '#wt-move'); if (b) { b.disabled = true; b.innerHTML = spin(t('common.moving')); }
  // the send Downloads uses (pages/inbox.js ibSend): Upgrade names the file it replaces, and a move the server
  // would not make without that is asked about first
  const r = await ibSend(it, { id: tr.id, ...(it.action === 'upgrade' && it.cur_file ? { replace: it.cur_file } : {}) });
  if (r === 'failed' && IB_FAIL.has(ibKey(it))) toast(t('common.moveFailed', { msg: errText(IB_FAIL.get(ibKey(it))) }), true);
  if (!WT) return;
  WT.busy = false;
  if (r !== 'moved') return void wtStatus();   // said no, or it failed: the file is offered again
  WT.moved++;
  toast(t('common.movedIn', { name: it.name }), false, 0, undoThen(DATA.move_report && DATA.move_report.undo, () => wtRestore(tr.id, i, true)));
  wtAdvanceAfter(t('tags.movedIn'));
}

/* shows a short confirmation, then moves on to the next track */
function wtAdvanceAfter(text) {
  const st = WT.dlg.querySelector('#wt-status');
  if (st) st.innerHTML = `<div class="wt-ok">${icon('checkCircle')}${esc(text)}</div>`;
  setTimeout(() => { if (WT) wtShow(); }, 1100);
}

/* ---------- watching the downloads folder ---------- */
async function wtPoll() {
  if (!WT || WT.busy) return;
  const tr = wtCurrent(); if (!tr) return;
  let r;
  try { r = await api('/api/inbox', {}); } catch { return; }
  if (!WT || WT.busy || wtCurrent() !== tr) return;
  if (r.moved && r.moved.length) {   // auto-move (Settings) already put files in: is ours among them?
    try { DATA = await api('/api/state'); } catch {}
    if (!WT) return;
    const now = wtTrack(tr.id);
    if (now && now.have) { WT.moved++; wtAdvanceAfter(t('tags.movedIn')); return; }
  }
  const hit = (r.items || []).find(it => it.id === tr.id) || null;
  const unmatched = r.unmatched || [];
  if (!WT.base) WT.base = new Set(unmatched.map(wtKey));
  if (!WT.here) WT.here = new Set(unmatched.map(wtKey));
  const pick = hit ? null : wtPick(tr, unmatched);
  const seen = it => it ? wtKey(it) : '';
  const changed = seen(hit) !== seen(WT.found) || seen(pick) !== seen(WT.pick);
  WT.found = hit; WT.pick = pick;
  if (changed) wtStatus();
}
const wtKey = it => (it.zip || '') + '/' + (it.entry || it.name);
/** a file that came while the dialog was open and may be this track under another name: the closest
 *  in length (2 s at most), else the last one that came while this track was shown */
function wtPick(tr, unmatched) {
  const fresh = unmatched.filter(f => !WT.base.has(wtKey(f)) && (!f.dl_track || f.dl_track === tr.id));
  const want = prpSecs(tr.dur), off = f => Math.abs(prpSecs(f.dur) - want);
  const fits = want ? fresh.filter(f => prpSecs(f.dur) && off(f) <= 2).sort((a, b) => off(a) - off(b)) : [];
  return fits[0] || fresh.filter(f => !WT.here.has(wtKey(f))).pop() || null;
}

/* ---------- rendering ---------- */
function wtRender() {
  if (!WT) return;
  const dlg = WT.dlg, done = WT.done;
  const tr = wtCurrent();
  const n = WT.ids.length;
  const head = `<div class="dlg-head">
      <div class="wt-top">${tr ? `<button class="btn btn-ghost btn-sm btn-icon wt-nav" onclick="wtBack()" ${WT.i ? '' : 'disabled'} aria-label="${esc(t('workthrough.prev'))}" title="${esc(t('workthrough.prev'))} (←)">${icon('arrowLeft')}</button>` : ''}<span class="wt-step">${esc(tr ? t('common.iOfN', { i: I18N.num(WT.i + 1), n: I18N.num(n) }) : t('tags.allDone'))}${WT.moved ? ' · ' + esc(tn('workthrough.moved', WT.moved)) : ''}</span>${
        tr ? `<button class="btn btn-ghost btn-sm btn-icon wt-nav" onclick="wtNext()" aria-label="${esc(t('workthrough.next'))}" title="${esc(t('workthrough.next'))} (→)">${icon('arrowRight')}</button>` : ''}
        <span class="wt-bar"><i style="width:${n ? Math.round(100 * Math.min(WT.i, n) / n) : 100}%"></i></span></div>
      <h3>${th('workthrough.title')}</h3>
      <div class="sub">${th(DATA.settings && DATA.settings.auto_move ? 'workthrough.subAuto' : 'workthrough.sub')}</div>
    </div>`;
  if (!tr) {
    dlg.innerHTML = head + `<div class="dlg-body">${emptyHtml(WT.ids.length
      ? emptyOf('checkCircle', 'tags.endOfList', 'workthrough.endText', 'green')
      : emptyOf('checkCircle', 'workthrough.nothingTitle', 'workthrough.nothingText', 'green'))}</div>
      <div class="dlg-foot">${WT.ids.length ? `<button class="btn" onclick="wtBack()">${icon('chevronRight')}${esc(t('common.back'))}</button>` : ''}<span class="spacer"></span><button class="btn btn-primary" data-a="done">${esc(t('common.done'))}</button></div>`;
    dlg.querySelector('[data-a=done]').onclick = () => done(true);
    return;
  }
  dlg.innerHTML = head + `
    <div class="dlg-body">
      <div class="wt-card">
        <button class="wt-art${tr.art ? '' : ' none'}" onclick="window.open('${esc(tr.url)}','_blank','noopener')" title="${esc(t(extSource(tr) ? extSource(tr).open : 'common.openOnSoundCloud'))}">${
          tr.art ? `<img src="${esc(tr.art)}" alt="" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music')}</button>
        <div class="wt-info">
          <div class="wt-title" title="${esc(tr.title)}">${esc(tr.title)}</div>
          <div class="wt-sub">${esc(tr.artist)}${tr.user && tr.user !== tr.artist ? ` <span class="faint">${esc(t('tags.via', { user: tr.user }))}</span>` : ''} <span class="faint">· ${esc(tr.dur)}</span></div>
          <div class="wt-links">${linkBtn(tr, 'buy')}${linkBtn(tr, 'free')}
            <a class="btn btn-sm btn-ghost" href="${esc(tr.url)}" target="_blank" rel="noopener">${icon('external')}${extSource(tr) ? extSource(tr).tag : 'SoundCloud'}</a></div>
          <div class="wt-status" id="wt-status"></div>
        </div>
      </div>
      <div class="wt-keys" id="wt-keys"></div>
    </div>
    <div class="dlg-foot" id="wt-foot"></div>`;
  wtStatus();
}
/** where the track's link leads, by the name people know */
const WT_SHOPS = { 'bandcamp.com': 'Bandcamp', 'beatport.com': 'Beatport', 'junodownload.com': 'Juno Download', 'traxsource.com': 'Traxsource' };
function wtPlace(l) {
  if (l.kind === 'free') return 'Free DL';
  const shop = Object.keys(WT_SHOPS).find(end => l.host === end || l.host.endsWith('.' + end));
  return shop ? WT_SHOPS[shop] : l.host;
}
/** the footer: Not available, then Done and one lit button, the link, or Move into collection once
 *  the file has landed (the link stays, unlit). With a file only offered nothing is lit */
function wtFoot(tr) {
  const it = WT.found, l = tr.links[0], own = ownFetch(l);
  const open = lit => `<button class="btn${lit ? ' btn-primary' : ''}" onclick="wtOpenLink()" title="${esc(l.host)}">${icon(own ? 'download' : l.kind === 'free' ? 'external' : 'bag')}${
    esc(own ? t('workthrough.downloadFree') : t('workthrough.openPlace', { place: wtPlace(l) }))}</button>`;
  const move = up => `<button class="btn btn-primary" id="wt-move" onclick="wtMove(WT.found)"${it ? '' : ' disabled'}>${icon(up ? 'arrowUp' : 'folderIn')}${esc(t(up ? 'tags.upgrade' : 'tags.moveIn'))}</button>`;
  return `<button class="btn btn-ghost" onclick="wtNotAvailable()" title="${esc(t('workthrough.notAvailableTip'))}">${icon('cloudOff')}${esc(t('workthrough.notAvailable'))}</button>
      <span class="spacer"></span>
      ${it || WT.pick ? open(false) : ''}
      <button class="btn" onclick="WT.done(true)">${esc(t('common.done'))}</button>
      ${it ? move(it.action === 'upgrade') : WT.pick ? move(false) : open(true)}`;
}
/** a new file in Downloads that may be this track under another name: what agrees, and the button that takes it */
function wtPickHtml(tr, f) {
  const want = prpSecs(tr.dur), has = prpSecs(f.dur);
  const why = !want || !has ? t('workthrough.pickName')
    : Math.abs(has - want) <= 2 ? t('workthrough.pickFits', { dur: f.dur })
    : t('workthrough.pickDiffers', { dur: f.dur, want: tr.dur });
  return `<div class="note note-amber wt-found">${icon('inbox')}<div class="txt">${th('workthrough.newFile', { name: f.name })}
    <span class="wt-why">${esc(why)}</span>
    <button class="btn btn-sm" id="wt-use" onclick="wtMove(WT.pick)">${icon('check')}${esc(t('workthrough.useFile'))}</button></div></div>`;
}

function wtStatus() {
  if (!WT) return;
  const st = WT.dlg.querySelector('#wt-status'); if (!st) return;
  const it = WT.found;
  const tr = wtCurrent(), foot = WT.dlg.querySelector('#wt-foot'), keys = WT.dlg.querySelector('#wt-keys');
  if (foot && tr) foot.innerHTML = wtFoot(tr);
  if (keys) keys.innerHTML = th(it ? 'workthrough.keysMove' : WT.pick ? 'workthrough.keysPick' : 'workthrough.keys');
  if (it) {
    // the match label is the very one Downloads shows for this file (ibMatchTag in pages/inbox.js); MP3 and the zip follow as plain text
    const facts = [it.lossy ? 'MP3' : '', it.zip ? t('workthrough.inside', { zip: it.zip }) : ''].filter(Boolean).join(' · ');
    st.innerHTML = `<div class="note note-green wt-found">${icon('inbox')}<div class="txt">${th('workthrough.found', { name: it.name })}
        <span class="wt-meta">${ibMatchTag(it)}${facts ? `<span>${esc(facts)}</span>` : ''}</span></div>
</div>`;
    return;
  }
  if (WT.pick && tr) { st.innerHTML = wtPickHtml(tr, WT.pick); return; }
  st.innerHTML = `<div class="wt-watch"><span class="spin"></span>${th(WT.opened ? 'workthrough.watchingOpened' : 'workthrough.watching')}</div>`;
}
