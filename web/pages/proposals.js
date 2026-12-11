/* Page: Suggestions. The link search's near misses (src/lookups.ts): pages on SoundCloud and Bandcamp that
   look close to a missing track without surely being it. Each can be played, opened, taken as the track's
   link ("Use this link") or refused ("Not this track"). Also Bandcamp's player card. */

/** the missing tracks with something to look at */
const proposalRows = () => ((DATA && DATA.tracks) || []).filter(r => !r.have && !r.na && r.proposals && r.proposals.length);
/** only https pages are ever opened or played */
const prpWeb = url => /^https:\/\//i.test(String(url || ''));
const PRP_WHY = ['version', 'length', 'uploader', 'name'];
/** a track's length in seconds, from the list's "4:05" */
const prpSecs = dur => String(dur || '').split(':').reduce((n, x) => n * 60 + Number(x), 0);
/** Bandcamp's player needs the track's number there; without one the page is opened instead */
const prpEmbed = p => Number.isInteger(p.embed) && p.embed > 0;

function prpItem(r, p) {
  const bc = p.src === 'bandcamp';
  const len = p.dur > 0 ? `${fmtSecs(p.dur)} (${durDiff(p.dur - prpSecs(r.dur))})` : '';
  const facts = [p.by, len, bc ? 'Bandcamp' : 'SoundCloud'].filter(Boolean).join(' · ');
  const openLabel = t(bc ? 'proposals.openBc' : 'common.openOnSoundCloud');
  const plays = bc ? prpEmbed(p) : typeof scInApp === 'function' && scInApp();
  const playLabel = esc(plays ? t('common.play') : openLabel);
  const url = ` data-url="${esc(p.url)}"`;
  return `<div class="prp-item">
    <button class="btn btn-sm btn-icon prp-play"${url} onclick="prpPlay(this, ${r.id})" title="${playLabel}" aria-label="${playLabel}">${icon(plays ? 'play' : 'external')}</button>
    <div class="prp-meta"><div class="prp-title" title="${esc(p.title)}">${esc(p.title)}</div><div class="prp-sub" title="${esc(facts)}">${esc(facts)}</div></div>
    ${PRP_WHY.includes(p.why) ? tag(t('proposals.why.' + p.why), 'outline') : ''}
    <div class="prp-acts">
      <button class="btn btn-sm btn-ghost"${url} onclick="prpOpen(this)">${icon('external')}${esc(openLabel)}</button>
      ${p.link ? `<button class="btn btn-sm"${url} onclick="prpSay(${r.id}, this.dataset.url, 'yes')" title="${esc(t('proposals.useTip'))}">${icon('check')}${esc(t('proposals.use'))}</button>` : ''}
      <button class="btn btn-sm btn-ghost"${url} onclick="prpSay(${r.id}, this.dataset.url, 'no')">${icon('x')}${esc(t('proposals.no'))}</button>
    </div>
  </div>`;
}
const prpTrack = r => `<div class="prp-track">
  <div class="prp-head">${artHtml(r)}<div class="t-meta"><div class="t-title"><span title="${esc(r.title)}">${esc(r.title)}</span></div><div class="t-sub">${esc(r.artist)}</div></div><span class="dur">${esc(r.dur)}</span></div>
  ${r.proposals.map(p => prpItem(r, p)).join('')}
</div>`;

PAGES.proposals = {
  title: () => t('proposals.title'),
  sub: () => { const n = proposalRows().length; return n ? esc(tn('proposals.sub', n)) : ''; },
  actions: () => DATA.settings && !DATA.settings.bandcamp ? ''
    : `<button class="btn" onclick="stBandcampNow()" title="${esc(t('settings.bandcamp.nowHint'))}">${icon('search')}${esc(t('proposals.searchNow'))}</button>`,
  body: q => {
    const all = proposalRows();
    if (!all.length) return emptyHtml(emptyOf('search', 'proposals.emptyTitle', 'proposals.emptyText'));
    const rows = all.filter(r => matchesQ(r, q) || r.proposals.some(p => (p.by + ' ' + p.title).toLowerCase().includes(q)));
    if (!rows.length) return emptyHtml(emptyOf('search', 'tags.empty.noTracks', 'common.tryOtherSearch'));
    return `<div class="note-line prp-lead"><span>${esc(t('proposals.lead'))}</span></div><div class="table">${rows.map(prpTrack).join('')}</div>`;
  },
};

function prpPlay(btn, id) {
  const r = DATA.tracks.find(x => x.id === id);
  const p = r && (r.proposals || []).find(x => x.url === btn.dataset.url);
  if (!p || !prpWeb(p.url)) return;
  if (p.src !== 'bandcamp') return scOpen(p.url, true, { title: p.title, artist: p.by, art: p.art || '' });   // as a cover click does
  if (prpEmbed(p)) return bcpOpen(p);
  window.open(p.url, '_blank', 'noopener');
}
function prpOpen(btn) {
  if (prpWeb(btn.dataset.url)) window.open(btn.dataset.url, '_blank', 'noopener');
}

/** say: 'yes' (use the page's link for the track) or 'no' (not this track). The toast's Undo sends
 *  back the answer it replaced. Also "Wrong link" on a link the row has (the row menu, and the toast
 *  of a download that brought no file): then the toast says the link went, not a suggestion. */
async function prpSay(id, url, say) {
  const row = ((DATA && DATA.tracks) || []).find(r => r.id === id);
  const had = !!row && (row.links || []).some(l => l.pick === url);
  try {
    const v = await api('/api/proposals', { id, url, say });
    const was = v.proposal_was, same = v.unchanged; delete v.proposal_was; delete v.unchanged;
    DATA = v; render();
    if (!same) toast(t(say === 'yes' ? 'proposals.used' : had ? 'proposals.linkRemoved' : 'proposals.removed'), false, 0, { label: t('common.undo'), onclick: () => prpUndo(id, url, was) });
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
async function prpUndo(id, url, say) {
  try {
    const v = await api('/api/proposals', { id, url, say });
    delete v.proposal_was; delete v.unchanged;
    DATA = v; render(); toast(t('common.undone'));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}

/* ---------- Bandcamp's player ----------
   One card on the page's body: a redraw of the list, or another page, leaves it playing. Playing a file or
   a SoundCloud track takes it away (playFile in player.js, scPlayBg in pages/discover.js), and so does
   SoundCloud playing on by another way: its own page on Discover, the player bar (plModel in player.js). */
/** when the card was last opened: SoundCloud is still being paused for it in the first moments */
const BCP = { since: 0 };
function bcpClose() {
  const el = $('#bcp-card');
  if (el) el.remove();
}
function bcpOpen(p) {
  bcpClose();
  BCP.since = Date.now();
  if (typeof stopPlayer === 'function') stopPlayer();   // one thing plays at a time
  if (typeof scYield === 'function') scYield();
  const el = document.createElement('div'); el.id = 'bcp-card';
  const close = esc(t('common.close'));
  el.innerHTML = `<div class="bcp-head"><b title="${esc(p.title)}">${esc(p.title)}</b><button class="btn btn-ghost btn-sm btn-icon" onclick="bcpClose()" title="${close}" aria-label="${close}">${icon('x')}</button></div>
    <iframe sandbox="allow-scripts allow-same-origin allow-popups" title="${esc(p.title)}" src="https://bandcamp.com/EmbeddedPlayer/size=large/bgcol=ffffff/linkcol=333333/tracklist=false/artwork=small/transparent=true/track=${Math.trunc(p.embed)}/"></iframe>`;
  document.body.appendChild(el);
}
