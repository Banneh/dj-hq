/* Page: Playlists — every playlist DJ HQ has, with its SoundCloud link and its data, apart from Settings.
   Reached from the playlist switcher, the button on the sidebar's playlist card, the ⋯ library menu and the
   playlist's settings; it has no entry in the sidebar's list of pages. Names and links come with the view
   (DATA.libraries), so the cards are drawn at once; counts and duplicates are read from GET /api/libraries.
   It is drawn also while the active playlist was never fetched (noData), so any playlist can still be removed. */

let PLM = null;        // the last read: { libraries } of GET /api/libraries, or { error }; null = not read
let PLM_SIG = '';      // the playlists (plmSig) the last read was asked for
let PLM_BUSY = '';     // the playlists of the read on its way, '' = none
let PLM_SEQ = 0;
const PLM_OPEN = new Set();   // ids of the open cards, kept through redraws

/** the ids and links of the playlists: a change of either makes the counts and duplicates old */
const plmSig = () => JSON.stringify((DATA.libraries || []).map(l => [l.id, l.url]));
const plmLib = id => (DATA.libraries || []).find(l => l.id === id);

async function plmRead() {
  const seq = ++PLM_SEQ;
  PLM_SIG = PLM_BUSY = plmSig();
  let got;
  try { got = await api('/api/libraries'); } catch (e) { got = { error: e }; }
  if (seq !== PLM_SEQ) return;   // a newer read started meanwhile: its answer counts
  PLM = got; PLM_BUSY = '';
  if (PAGE === 'playlists') render();
}
function plmRetry() { PLM = null; render(); plmRead(); }

function plmToggle(id) {
  if (!PLM_OPEN.delete(id)) PLM_OPEN.add(id);
  render();
}
async function plmOpen(id) { await selectLibrary(id, { page: 'all' }); }
function plmSc(id) { const l = plmLib(id); if (l) scOpen(l.url); }
function plmCopy(id) { const l = plmLib(id); if (l) copyText(l.url, t('common.linkCopied')); }

/** what an open card says about its playlist; info: its record of the read, null while there is none */
function plmDetails(l, info, likes) {
  const row = (name, value) => `<dt>${esc(t(name))}</dt><dd>${value}</dd>`;
  const counts = PLM && PLM.error ? '' : row('playlists.tracks', !info ? spin()
    : info.tracks === null ? esc(t('playlists.never'))
    : esc(t('playlists.tracksVal', { n: I18N.num(info.tracks), have: I18N.num(info.have), missing: I18N.num(info.missing) })));
  const changed = info && info.snap_at ? row('playlists.changed', esc(I18N.date(info.snap_at))) : '';
  const dest = ibDestOf(l).dir;
  const ext = extSource(l);
  const links = ext && l.url
    ? `<button class="btn btn-sm" onclick="window.open(${idArg(extLink(l.url))}, '_blank', 'noopener')">${icon('external')}${esc(t(ext.open))}</button>
       <button class="btn btn-sm" onclick="plmCopy('${esc(l.id)}')">${icon('copy')}${esc(t(ext.copy))}</button>`
    : l.url
    ? `<button class="btn btn-sm" onclick="plmSc('${esc(l.id)}')">${icon(scInApp() ? 'cloud' : 'external')}${esc(t(likes ? 'common.openLikesSc' : 'common.openPlaylistSc'))}</button>
       <button class="btn btn-sm" onclick="plmCopy('${esc(l.id)}')">${icon('copy')}${esc(t('common.copyScLink'))}</button>` : '';
  return `<div class="plm-more">
      <dl>${counts}${changed}${row('playlists.dest', dest ? esc(shortPath(dest)) : esc(t('settings.pl.destNone')))}</dl>
      <div class="plm-btns">${links}
        <button class="btn btn-sm" onclick="stChangeLink('${esc(l.id)}')" title="${esc(t('settings.lib.changeLinkHint'))}">${icon('link')}${esc(t('common.changeLink'))}</button>
      </div>
    </div>`;
}
function plmCard(l) {
  const info = (PLM && PLM.libraries || []).find(x => x.id === l.id) || null;
  const active = l.id === DATA.active, open = PLM_OPEN.has(l.id), only = (DATA.libraries || []).length <= 1;
  const link = plLinkText(l.url), likes = /\/likes$/i.test(link.text);
  const ext = extSource(l);
  const tags = (active ? tag(t('playlists.current'), 'accent') : '') + (likes ? tag(t('playlists.likes'), 'info') : '')
    + (ext ? tag(ext.tag, 'outline') : '')
    + (link.private ? tag(t('playlists.private'), 'outline', 'lock') : '');
  const same = (info ? info.same : []).map(s => {
    const other = plmLib(s.id);
    return other ? `<div class="plm-same">${icon('alert')}<span>${esc(t(s.how === 'link' ? 'playlists.sameLink' : 'playlists.sameTracks', { name: other.name }))}</span></div>` : '';
  }).join('');
  // quiet at rest, red when pointed at or focused; the question it asks has the red button
  const remove = `<button class="btn btn-sm btn-ghost plm-rm" onclick="removeLibrary('${esc(l.id)}')"${only ? ` disabled title="${esc(t('playlists.lastTip'))}"` : ''}>${icon('trash')}${esc(t('common.remove'))}</button>`;
  return `<div class="card plm-card" data-id="${esc(l.id)}">
      <div class="plm-head">
        <div class="plm-main">
          <div class="plm-title">
            <button class="plm-name" aria-expanded="${open}" aria-label="${esc(t('playlists.details', { name: l.name }))}" title="${esc(t('playlists.details', { name: l.name }))}" onclick="plmToggle('${esc(l.id)}')">${icon(open ? 'chevronDown' : 'chevronRight')}<span>${esc(l.name)}</span></button>
            ${tags}
          </div>
          <div class="plm-link">${esc(link.text || t('playlists.noLink'))}</div>
          ${ext ? `<div class="plm-link">${esc(t('playlists.localOnly'))}</div>` : ''}
          ${cutText(l) ? `<div class="plm-same">${icon('alert')}<span>${esc(t('playlists.cut', { text: cutText(l) }))}</span></div>` : ''}
          ${same}
        </div>
        <div class="plm-acts">
          ${active ? '' : `<button class="btn btn-sm" onclick="plmOpen('${esc(l.id)}')" title="${esc(t('playlists.openTip'))}">${esc(t('playlists.open'))}</button>`}
          ${only ? `<span title="${esc(t('playlists.lastTip'))}">${remove}</span>` : remove}
        </div>
      </div>
      ${open ? plmDetails(l, info, likes) : ''}
    </div>`;
}

PAGES.playlists = {
  title: () => t('playlists.title'),
  sub: () => tnh('playlists.sub', (DATA.libraries || []).length),
  actions: () => `<button class="btn" onclick="uiAddLibrary()">${icon('plus')}${esc(t('app.lib.add'))}</button>`,
  search: false,
  noData: true,
  body: () => {
    const failed = PLM && PLM.error ? noteHtml(esc(t('playlists.loadFailed')),
      `<button class="btn btn-sm" onclick="plmRetry()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`, 'amber', 'alert') : '';
    return `${failed}<div class="plm-list">${(DATA.libraries || []).map(plmCard).join('')}</div>`;
  },
  // a playlist added, removed or relinked while the page is open: read again (a failed read counts as read)
  after: () => { if (plmSig() !== PLM_SIG) plmRead(); },
  onShow: () => { if (PLM_BUSY !== plmSig()) plmRead(); },
};
