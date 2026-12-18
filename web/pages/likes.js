/* Page: Your Likes — every track the signed-in SoundCloud account has liked, checked
   against the files in all your libraries: which ones you already have (through the
   playlist, a found file, or by name and length) and which are still to get, with the
   same Free DL / Buy links as Missing and a one-click Add to the playlist or Remove from it.
   Desktop app only (needs the Discover sign-in). Globals: LIKES (last result), loadLikes(), lkForget(), lkChanged().
   The list belongs to one account (LIKES.who, scWho in discover.js): a read is bound to the account it
   was started for, and a list or an answer of another account is never drawn. What it says of the active
   playlist (in_active, likes_lib) holds for the one that was active when it was read (LIKES.lib): only
   that one gets Add and Remove. */

let LIKES = null;        // last POST /api/sc/likes result, of the account in LIKES.who; null = not loaded
let LK_BUSY = null;      // the read on its way: { who, seq } (the account it is for); null = none
let LK_SEQ = 0;
let LKFILTER = 'missing';

/** the list of the account signed in now, null when there is none: a list of another account is never shown */
const lkList = () => LIKES && LIKES.who && LIKES.who === scWho() ? LIKES : null;
/** a read for the account signed in now is on its way */
const lkBusy = () => !!(LK_BUSY && LK_BUSY.who === scWho());
const lkMatches = (r, q) => !q || (r.artist + ' ' + r.title + ' ' + (r.user || '') + ' ' + (r.have ? r.have.file : '')).toLowerCase().includes(q);
const lkRows = () => { const l = lkList(); return (l && l.tracks) || []; };
/** the chip in effect: without an active playlist there is no "Not in the playlist" */
const lkFilter = () => LKFILTER === 'notin' && !DATA.active ? 'missing' : LKFILTER;
function lkFiltered(q) {
  const f = lkFilter();
  return lkRows().filter(r => lkMatches(r, q)).filter(r =>
    f === 'all' ? true : f === 'missing' ? !r.have : f === 'have' ? !!r.have : !r.in_active);
}
/** the list is old (signed out or in as someone else, or a track was removed): it goes, and a read still
 *  on its way writes nothing when it answers (loadLikes keeps its own record of the read) */
function lkForget() { LIKES = null; LK_BUSY = null; }
/** a track was removed from the active playlist (add false) or put back by Undo while Your Likes is open: its row
 *  changes in place, so the list keeps its rows while it is read again; a read still on its way is old and writes
 *  nothing. On a Likes library a removed track is no like any more: its row goes */
function lkChanged(url, add) {
  LK_BUSY = null;
  const L = lkList();
  if (!L) { LIKES = null; return; }
  const row = L.tracks.find(r => dcSameUrl(r.url, url));
  if (!row) return;
  if (L.likes_lib) {
    if (!add) LIKES = { ...L, tracks: L.tracks.filter(r => r !== row), total: L.total - 1,
      ...(row.have ? { have: L.have - 1 } : { missing: L.missing - 1 }) };
    return;
  }
  const name = ((DATA.libraries || []).find(l => l.id === DATA.active) || {}).name;
  row.in_active = add;
  row.in_playlist = row.in_playlist.filter(x => x !== name);
  if (add && name) row.in_playlist.push(name);
}

/** read the likes of the account signed in now (scWho). The read is bound to that account: its answer,
 *  a list or an error, is written only while the same account is signed in and no newer read started,
 *  and a read on its way for another account never holds this one back. The answer names its owner
 *  (user): when that is not the account the page knows, the session changed under the read, and the
 *  status decides what comes next (dcPoll reads the list of the account it finds) */
async function loadLikes({ force = false, quiet = false } = {}) {
  if (!scOn()) return;
  if (typeof TOUR !== 'undefined' && TOUR && TOUR.demo) return;
  const who = scWho(), lib = DATA.active;
  if (!who || lkBusy()) return;   // signed out: nothing to read; this account's read is on its way already
  const read = LK_BUSY = { who, seq: ++LK_SEQ };
  if (PAGE === 'likes' && !quiet) render();
  let res = null, err = null;
  try { res = await api('/api/sc/likes', { force }); } catch (e) { err = e; }
  if (LK_BUSY !== read) return;   // a newer read, or the account changed meanwhile (lkForget)
  LK_BUSY = null;
  if (scWho() !== who) { if (PAGE === 'likes') render(); return; }
  const owner = res && res.user ? scWho({ signed_in: true, me: res.user }) : who;
  if (res && (res.signed_in === false || owner !== who)) {
    await dcPoll();
    // the status still names this account: the read did not give its list, which is said as a failed read
    if (scWho() === who && !LK_BUSY && !lkList()) { LIKES = { error: 'session', err: null, tracks: [], who, lib }; if (PAGE === 'likes') render(); }
    return;
  }
  if (res) LIKES = { ...res, who, lib };
  else {
    // a refresh that fails keeps the list of the same account, with a line above it; else the error alone
    const had = lkList();
    LIKES = had && !had.error && had.tracks && had.tracks.length
      ? { ...had, refresh_err: err } : { error: err.message, err, tracks: [], who, lib };
  }
  render();
}
/** why the likes couldn't be read, when the app has words for it; an HTTP code or a raw answer is
 *  no help to the user, the title and Try again say enough */
const lkWhy = e => e && e.code && e.code !== 'sc_status' && e.code !== 'sc_status_detail' && typeof I18N.lookup('err.' + e.code) === 'string' ? errHtml(e) : '';

/* ---------- rows ---------- */
function lkHaveLine(r) {
  const h = r.have;
  if (!h) return '';
  const tags = [tag(t('likes.inLib', { lib: h.lib }), 'ok', 'check', t('likes.inLibTip'))];
  if (h.score !== null && h.score < 0.995) tags.push(tag(t('tags.pctMatch', { pct: Math.round(h.score * 100) }), 'outline', '', t('likes.matchTip')));
  if (h.lossy) tags.push(tag('MP3', 'mono', '', t('tags.lossyTip')));
  return `<div class="t-file">${playBtn(h.path, r.title, r.artist) || `<span class="ic">${icon('music')}</span>`}${fileNameHtml(h.file, { title: h.file, tail: `<span class="tags">${tags.join('')}</span>` })}</div>`;
}
/** a row of list L (the list of the account signed in now, lkList) */
function lkRow(r, L) {
  const inPl = r.in_playlist.length ? tag(r.in_active ? t('likes.inPlaylist') : t('likes.inOther', { name: r.in_playlist[0] }), 'accent', 'listMusic',
    t('likes.inPlaylistTip', { list: r.in_playlist.join(', ') })) : '';
  // Add, or Remove where it stood once the track is in
  const act = !scCan() || !DATA.active || L.lib !== DATA.active ? ''
    : r.in_active || L.likes_lib
      ? `<button class="btn btn-sm btn-ghost" onclick="lkRemove('${esc(r.url)}', event)" title="${esc(t(dcLikes() ? 'discover.bar.removeHintLikes' : 'discover.bar.removeHintPlaylist'))}">${icon('xCircle')}${esc(t('common.remove'))}</button>`
      : `<button class="btn btn-sm btn-ghost" onclick="lkAdd('${esc(r.url)}')" title="${esc(t('likes.addTip'))}">${icon('plus')}${esc(t('likes.add'))}</button>`;
  return `
    <div class="tr lk-tr${r.have ? '' : ' lk-miss'}">
      <span class="num">${r.n}</span>
      ${artHtml(r)}
      <div class="t-meta">
        <div class="t-title"><span title="${esc(r.title)}">${esc(r.title)}</span>${titleLink(r.url)}${inPl}</div>
        <div class="t-sub">${esc(r.artist)}${viaHtml(r)}</div>
        ${lkHaveLine(r)}
      </div>
      <span class="dur">${esc(r.dur)}</span>
      <div class="cell">${r.have ? `<span class="pill pill-have">${esc(t('common.have'))}</span>` : `<span class="pill pill-miss">${esc(t('common.missing'))}</span>`}</div>
      <div class="get">${!r.have ? waitingBtn(r) || linkBtn(r, 'buy', { withId: true }) + linkBtn(r, 'free', { withId: true }) : ''}</div>
      <div class="lk-add">${act}</div>
    </div>`;
}
const lkHead = () => `<div class="thead lk-tr"><span class="num">#</span><span></span><span>${esc(t('likes.head'))}</span><span class="r">${esc(t('common.length'))}</span><span>${
  esc(t('common.status'))}</span><span class="c">${esc(t('tags.head.getIt'))}</span><span></span></div>`;

async function lkAdd(url) {
  await scAddUrl(url);
  loadLikes({ quiet: true });
}
function lkRemove(url, ev) {
  if (ev && ev.detail > 1) return;   // the second click of a double click on Add, when the track is in by then
  scRemoveUrl(url);
}

/* ---------- page ---------- */
PAGES.likes = {
  title: () => t('app.nav.likes'),
  sub: () => {
    if (!scOn()) return th('likes.sub.web');
    if (!SC.signed_in) return th('likes.sub.signedOut');
    const L = lkList();
    if (!L || !L.tracks) return th(lkBusy() ? 'likes.sub.reading' : 'likes.sub.idle');
    if (L.error) return th('likes.sub.failed');
    const parts = [tnh('likes.sub.total', L.total), th('likes.sub.have', { n: I18N.num(L.have) }), th('likes.sub.missing', { n: I18N.num(L.missing) })];
    if (L.likes_lib) parts.push(th('likes.sub.likesLib'));
    return factsHtml(parts);
  },
  actions: () => scOn() && SC.signed_in
    ? `<button class="btn" onclick="loadLikes({force:true})" ${lkBusy() ? 'disabled' : ''} title="${esc(t('likes.refreshTip'))}">${lkBusy() ? spin(t('likes.readingShort')) : icon('refresh') + esc(t('common.refresh'))}</button>` : '',
  get search() { return t('likes.search'); },
  tools: () => {
    const L = lkList();
    if (!L || !L.tracks || !L.tracks.length) return '';
    const q = Q.trim().toLowerCase();
    const rows = lkRows().filter(r => lkMatches(r, q));
    return chipsHtml('LKFILTER', lkFilter(), [['missing', 'likes.chip.missing', rows.filter(r => !r.have).length, 'download'], ['have', 'likes.chip.have', rows.filter(r => !!r.have).length, 'checkCircle'],
      ...(DATA.active ? [['notin', 'likes.chip.notIn', rows.filter(r => !r.in_active).length, 'listMusic']] : []), ['all', 'tags.chip.all', rows.length]]);
  },
  // read again when there is no list, or it was read while another playlist was active
  onShow: () => { const l = lkList(); if (!l || l.lib !== DATA.active) loadLikes(); },
  body: q => {
    if (!scOn()) return emptyHtml(emptyOf('heart', 'likes.empty.appTitle', 'likes.empty.appText'));
    if (!SC.signed_in) return emptyHtml({ ...emptyOf('cloud', 'likes.empty.signInTitle', 'likes.empty.signInText'),
      acts: `<button class="btn btn-primary" onclick="dcOpen('https://soundcloud.com/signin')">${icon('cloud')}${esc(t('likes.signIn'))}</button>` });
    const L = lkList();   // the list of the account signed in now, never one of another account
    if (lkBusy() && !(L && L.tracks && L.tracks.length)) return emptyHtml(emptyOf('heart', 'likes.sub.reading', 'likes.empty.readingText'));
    if (!L) return '';
    if (L.error) return emptyHtml({ ico: 'alert', title: th('likes.sub.failed'), text: lkWhy(L.err),
      acts: `<button class="btn" onclick="loadLikes({force:true})">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
    if (!L.tracks.length) return emptyHtml(emptyOf('heart', 'likes.empty.noneTitle', 'likes.empty.noneText'));
    const rows = lkFiltered(q);
    const empty = q || lkFilter() !== 'missing'
      ? emptyOf('search', 'tags.empty.noTracks', q ? 'common.tryOtherSearch' : 'tags.empty.filter')
      : emptyOf('checkCircle', 'likes.empty.allTitle', 'likes.empty.allText', 'green');
    const stale = L.refresh_err ? noteHtml(esc(t('likes.refreshFailed')),
      `<button class="btn btn-sm" onclick="loadLikes({force:true})" ${lkBusy() ? 'disabled' : ''}>${icon('refresh')}${esc(t('common.tryAgain'))}</button>`, 'amber', 'alert') : '';
    return `${stale}<div class="table">${lkHead()}${rows.length ? rows.map(r => lkRow(r, L)).join('') : emptyHtml(empty)}</div>`;
  },
};
