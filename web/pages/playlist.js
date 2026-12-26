/* Pages: Missing / Have / All tracks / New — the playlist track list.
   Also owns the track row (used by the New page), the status menu, the row menu,
   inline title editing, the file-match dialog and "copy links". */

let LAST_ROWS = [];   // the rows on screen, in their order: Copy links and Work through go by it

const hasLink = (r, kind) => (r.links || []).some(l => l.kind === kind);
const matchesQ = (r, q) => !q || (r.artist + ' ' + r.title + ' ' + (r.user || '') + ' ' + (r.file || '')).toLowerCase().includes(q);

/** a link DJ HQ downloads as it is; SoundCloud's button needs the session of the Discover page (desktop app) */
const isDirect = l => !!l.direct && (l.direct !== 'soundcloud' || scOn());

/* ---------- the track row ---------- */
/** this track's file that waits in the downloads folder (the Downloads page moves it in), or null */
const waitingFile = r => ((typeof INBOX !== 'undefined' && INBOX && INBOX.items) || []).find(it => it.id === r.id) || null;
/** in place of the links while the file is there: getting it again makes no sense. The button
 *  moves it in right here, as the Downloads page does (inboxMove); a lossless file for a track
 *  you have already is an Upgrade, with its own word and arrow */
function waitingBtn(r) {
  const it = waitingFile(r);
  if (!it) return '';
  const up = it.action === 'upgrade' || (r.have && r.upgrade);
  return `<button class="btn btn-sm btn-get first wait" onclick="inboxMove(${INBOX.items.indexOf(it)}, this)" title="${esc(t('tags.link.waitingTip', { name: it.name }))}">${
    icon(up ? 'arrowUp' : 'folderIn')}${esc(t(up ? 'tags.link.upgradeWaiting' : 'tags.link.waiting'))}</button>`;
}
/** a Free DL of this track just brought a file the downloads folder hasn't been looked at since (FREEDL_GOT) */
function gotBtn(r) {
  const g = typeof FREEDL_GOT !== 'undefined' && FREEDL_GOT.get(String(r.id));
  return g ? `<button class="btn btn-sm btn-get first wait" disabled title="${esc(t('tags.link.gotTip', { name: g.name }))}">${icon('inbox')}${esc(t('tags.link.got'))}</button>` : '';
}
function linkBtn(r, kind, opts = {}) {
  const l = (r.links || []).find(x => x.kind === kind);
  if (!l) return '';
  // soundcloud's own download button and the format word 'lossless' come from the server in english
  const title = l.sc_dl ? t('tags.link.scDownload') : l.title;
  const fmt = l.fmt === 'lossless' ? t('tags.link.fmtLossless') : l.fmt;
  // a Free DL is either downloaded right here or opens a web page: the icon and the tooltip say which
  const page = kind === 'free' && !ownFetch(l);
  const tip = `${title ? title + ' · ' : ''}${l.host}${fmt ? ' · ' + fmt : ''}${isDirect(l) ? ' · ' + t('tags.link.direct') : ''}${l.found ? ' · ' + t('tags.link.found') : ''}${page ? ' · ' + t('tags.link.browser') : ''}`;
  // a direct file or a link an addon claims is fetched in the background (see freeDownload in app.js); the href stays
  // so a middle click or a right click → "open in browser" still works
  const own = kind === 'free' && ownFetch(l);
  const dl = own ? ` data-freedl="${esc(l.url)}"${isDirect(l) ? ` data-direct="${r.id}"` : ''} data-name="${esc([r.artist, r.title].filter(Boolean).join(' - '))}"${opts.withId ? ` data-id="${r.id}"` : ''}` : '';
  // a Free DL the app fetches itself stays blue (information); other Free DLs are the accent-soft
  // "get it" pad; Buy is a neutral button with the bag
  const cls = kind === 'free' ? (own ? 'btn-green btn-own' : 'btn-green btn-get') : '';
  return `<a class="btn btn-sm ${cls}${kind === 'free' && !hasLink(r, 'buy') ? '' : ' first'}" href="${esc(l.url)}" target="_blank" rel="noopener"${dl} title="${esc(tip)}">${
    icon(kind === 'buy' ? 'bag' : page ? 'external' : 'download')}${esc(t(kind === 'free' ? 'tags.link.free' : 'tags.link.buy'))}</a>${   // the server's label is english
    kind === 'free' ? linkBadge(l) : ''}`;
}
/** a track you have as an MP3 whose shop sells it lossless (r.upgrade): one Upgrade button that opens
 *  the shop, as Buy does. Its Free DL (often the same MP3) waits in the ⋯ menu (freeDlItem) */
function upgradeBtn(r) {
  const l = (r.links || []).find(x => x.kind === 'buy');
  if (!l) return '';
  const fmt = l.fmt === 'lossless' ? t('tags.link.fmtLossless') : l.fmt;
  const tip = `${t('tags.link.upgradeTip')} · ${l.host}${fmt ? ' · ' + fmt : ''}${l.found ? ' · ' + t('tags.link.found') : ''}`;
  return `<a class="btn btn-sm first" href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(tip)}">${icon('arrowUp')}${esc(t('tags.link.upgrade'))}</a>`;
}
/** the ⋯ menu item that does what the row's Free DL button does (fetched right here when DJ HQ can) */
function freeDlItem(r) {
  const l = (r.links || []).find(x => x.kind === 'free');
  if (!l) return null;
  const page = !ownFetch(l);
  return { label: t('tags.menu.freeDl', { host: l.host }), icon: page ? 'external' : 'download', hint: t('tags.menu.freeDlHint') + (page ? ' · ' + t('tags.link.browser') : ''), onclick: async () => {
    const own = ownFetch(l) && await freeDownload(l.url, null, { id: isDirect(l) ? r.id : '', track: r.id, name: [r.artist, r.title].filter(Boolean).join(' - ') });
    if (!own) window.open(l.url, '_blank', 'noopener');
  } };
}
/** the label an addon wants next to a Free DL: its own html (addonUI.linkBadge), else the plain
 *  badge it gave the link on the server */
function linkBadge(l) {
  const h = typeof addonLinkBadge === 'function' ? addonLinkBadge(l) : '';
  if (h) return h;
  if (!l.badge) return '';
  const cls = l.tone === 'own' ? ' own' : l.tone === 'warn' ? ' warn' : '';
  return `<span class="link-badge${cls}" title="${esc(l.badge + ' · ' + l.host)}">${esc(l.badge)}</span>`;
}


/** where a missing track without a link stands: 'queued' | 'notFound' | 'dead' | 'none'; null when it is
 *  not one: you have it, it is not available, its file waits in Downloads or has just been downloaded,
 *  or it has a link. The No link chip, the line above its list and the row's mark all go by this */
function noLinkState(r) {
  if (r.have || r.na || waitingFile(r) || gotBtn(r) || (r.links || []).length) return null;
  if (bcPending(r.id)) return 'queued';
  if (r.bc_at || r.sc_at) return 'notFound';
  return (r.dead_links || []).length ? 'dead' : 'none';
}
/** the tracks whose link search, asked for by hand, is running (their rows say so) */
const FINDING = new Set();
/** what such a row offers in place of the link buttons: what is being done, else a button that helps:
 *  the suggestions to look at, or a search. The tooltip says why there is no link */
function noLinkNote(r) {
  const searching = `<span class="bc-row"><span class="spin"></span>${esc(t('tags.link.searching'))}</span>`;
  if (FINDING.has(String(r.id))) return searching;
  const state = noLinkState(r);
  if (!state) return '';
  if (state === 'queued') return BC.now_id === r.id ? searching : `<span class="bc-row" title="${esc(t('tags.link.queuedTip'))}">${esc(t('tags.link.queued'))}</span>`;
  const where = () => I18N.list([['SoundCloud', r.sc_at], ['Bandcamp', r.bc_at]].filter(x => x[1]).map(x => `${x[0]} (${I18N.date(x[1])})`));
  const tip = state === 'notFound' ? t('tags.link.notFoundTip', { where: where() })
    : state === 'dead' ? t('tags.link.findDeadTip', { host: r.dead_links[0].host }) : t('playlist.menu.bandcampHint');
  const n = (r.proposals || []).length;
  return `<button class="btn btn-sm first" onclick="${n ? 'prpShow' : 'bandcampFind'}(${idArg(r.id)})" title="${esc(tip)}">${icon('search')}${
    esc(n ? t('tags.link.suggestions', { n: I18N.num(n) }) : t('tags.link.find'))}</button>`;
}
/** the line above the No link list: its rows by where they stand (the parts add up to the chip's number) */
function noLinkLine(rows) {
  const n = {};
  for (const r of rows) { const s = noLinkState(r); if (s) n[s] = (n[s] || 0) + 1; }
  const parts = ['notFound', 'queued', 'dead', 'none'].filter(s => n[s]).map(s => th('playlist.missing.noLink.' + s, { n: I18N.num(n[s]) }));
  return parts.length ? `<div class="note-line nolink-line"><span>${factsHtml(parts)}</span></div>` : '';
}

/** the server's reason a file won't play ("24-bit", "88.2 kHz", "OGG unsupported") in the app's language */
function incompatText(s) {
  let m = /^(\d+)-bit$/.exec(s); if (m) return tn('tags.bits', +m[1]);
  m = /^([\d.]+) kHz$/.exec(s); if (m) return I18N.num(+m[1]) + ' kHz';
  if (s === 'WAV header') return t('tags.wavHeader');
  m = /^(\S+) unsupported$/.exec(s); if (m) return m[1] === 'UNKNOWN' ? t('tags.unknownFormat') : t('tags.unsupported', { codec: m[1] });
  return s;
}

/* ---------- issue labels: a word, never a sentence ----------
   A problem label is one word from a fixed list (Convert, Needs tags, Check name, Lossless) and
   at most a short fact in mono ("24-BIT", "FLAC"); the sentence lives in the tooltip and in the
   +N list. Two sizes: full (word and fact, the To do column and Prepare) and compact (icon and
   fact, file lines). A file line shows at most two labels, most important first, then +N. */
const ISSUE_ICON = { convert: 'sliders', tags: 'tag', name: 'alert', file: 'pencil', lossless: 'arrowUp', match: 'link', cloud: 'cloud' };
/** the short fact for a file's incompat reason ("24-bit" > 24-BIT, "X unsupported" > X) */
function incompatFact(s) {
  let m = /^(\d+)-bit$/.exec(s); if (m) return m[1] + '-BIT';
  m = /^([\d.]+) kHz$/.exec(s); if (m) return I18N.num(+m[1]) + ' KHZ';
  if (s === 'WAV header') return t('tags.issue.wavHeader');
  m = /^(\S+) unsupported$/.exec(s); if (m) return m[1] === 'UNKNOWN' ? '?' : m[1].toUpperCase();
  return String(s || '').toUpperCase();
}
/** one problem label. kind: convert | tags | name | file | lossless; size: 'full' | 'compact';
 *  click: an onclick attribute value (Check name opens its dialog); aria: a full label that has it
 *  is a real button with this name */
function issueTag({ kind, label, fact = '', tip = '', size = 'full', click = '', aria = '' }) {
  const shortFact = fact.length > 12 ? fact.slice(0, 11) + '…' : fact;
  const title = tip ? `${label}: ${tip}${shortFact !== fact ? ` (${fact})` : ''}` : label + (shortFact !== fact ? ` (${fact})` : '');
  const cls = `itag ${size === 'compact' ? 'it-c' : 'it-f'}${kind === 'lossless' ? ' it-info' : ''}${click ? ' link' : ''}`;
  const on = click ? ` onclick="event.stopPropagation();${esc(click)}"` : '';
  const factHtml = fact ? `<span class="fact">${esc(shortFact)}</span>` : '';
  return size === 'compact'
    ? `<span class="${cls}" title="${esc(title)}" aria-label="${esc(label + (fact ? ' ' + fact : ''))}"${on}>${icon(ISSUE_ICON[kind])}${factHtml}</span>`
    : click && aria ? `<button type="button" class="${cls}" title="${esc(title)}" aria-label="${esc(aria)}"${on}><span class="w"><i class="dot"></i>${esc(label)}</span>${factHtml}</button>`
    : `<span class="${cls}" title="${esc(title)}"${on}><span class="w"><i class="dot"></i>${esc(label)}</span>${factHtml}</span>`;
}
/** what a file line says about a file, most important first: problems (kind + word + fact + sentence),
 *  then the labels that already fit (key, % match, MP3, matched by hand) as ready html.
 *  opts: convert (only Prepare: the player is picked there; elsewhere nobody knows what the file
 *  will be played on, maybe a controller), convertTip (Prepare names the player), name (include
 *  Check name, with its onclick) */
function fileIssues(r, opts = {}) {
  const out = [];
  // an uncertain auto-match first: everything else on the line is about a file that may be the wrong one
  if (r.check_match && r.id != null) out.push({ kind: 'match', label: t('tags.issue.match'), tip: cfWhy(r) ? t('tags.checkMatchWhyTip', { why: cfWhy(r) }) : t('tags.checkMatchTip'), click: `openCheckMatch(${idJs(r.id)})` });
  // a file its cloud drive keeps only online: not read (unprobed: its tags and format unknown), left out of every run
  if (r.cloud_only) out.push({ kind: 'cloud', label: t('common.cloud.label'), tip: t(r.unprobed ? 'common.cloud.tipUnread' : 'common.cloud.tip') });
  if (opts.convert && r.incompat) out.push({ kind: 'convert', label: t('tags.issue.convert'), fact: incompatFact(r.incompat),
    tip: r.incompat === 'WAV header' ? t('tags.wavHeaderTip') : `${opts.convertTip || t('tags.convertTip')} (${incompatText(r.incompat)})` });
  // "Needs tags" opens its menu (write them now, or Prepare) where the row knows its file
  if (r.tagged === false) out.push({ kind: 'tags', label: t('tags.issue.tags'), tip: t('tags.needsTagsTip'),
    click: opts.tagClick || (r.id != null && r.file ? `tagMenuRow(this, ${idJs(r.id)})` : '') });
  if (opts.name && r.check_name) out.push({ kind: 'name', label: t('tags.issue.name'), tip: ncTip(r), click: opts.name });
  if (r.upgrade) out.push({ kind: 'lossless', label: t('tags.issue.lossless'), tip: t('tags.losslessTip') });
  if (r.key) out.push({ html: keyTag(r), tip: t('tags.keyTip'), label: r.key });
  if (!r.manual_match && r.score != null && r.score < 0.995) {
    const pct = t('tags.pctMatch', { pct: Math.round(r.score * 100) });
    out.push({ html: tag(pct, 'outline', '', t('tags.pctMatchTip')), tip: t('tags.pctMatchTip'), label: pct });
  }
  if (r.lossy) out.push({ html: tag('MP3', 'mono', '', t('tags.lossyTip')), tip: t('tags.lossyTip'), label: 'MP3' });
  if (r.manual_match) out.push({ html: tag(t('tags.matchedByHand'), '', 'pin', t('tags.matchedByHandTip')), tip: t('tags.matchedByHandTip'), label: t('tags.matchedByHand') });
  return out;
}
const issueHtml = (it, size) => it.kind ? issueTag({ ...it, size }) : it.html;
/** the "Needs tags" menu of a playlist row's file */
function tagMenuRow(anchor, id) {
  const r = DATA.tracks.find(x => x.id === id);
  if (r && r.file) tagMenu(anchor, r.file);
}
/** at most `max` labels, then a +N button that lists every note on the file */
function issueLine(items, size = 'compact', max = 2) {
  if (!items.length) return '';
  const shown = items.length > max ? items.slice(0, max) : items;
  const more = items.length - shown.length;
  return shown.map(it => issueHtml(it, size)).join('')
    + (more ? `<button class="itag-more" onclick="event.stopPropagation();issuePop(this)" data-issues="${esc(JSON.stringify(items))}" aria-haspopup="dialog" title="${esc(tn('tags.issue.notes', items.length))}">+${more}</button>` : '');
}
/** the +N popover: every note in full size next to its sentence; a fix link for Convert / Needs tags */
function issuePop(btn) {
  let items = [];
  try { items = JSON.parse(btn.dataset.issues || '[]'); } catch { /* nothing to show */ }
  const fix = items.some(it => it.kind === 'convert' || it.kind === 'tags');
  showPopover(btn, `<div class="pop-title">${esc(tn('tags.issue.notes', items.length))}</div>
    ${items.map(it => `<div class="pop-note"><span class="pop-tag">${issueHtml(it, 'full')}</span><span class="pop-tx">${esc(it.tip || '')}</span></div>`).join('')}
    ${fix ? `<a class="pop-link" href="#" onclick="event.preventDefault();closeMenu();go('prepare')">${esc(t('tags.issue.fix', { page: t('prepare.title') }))}</a>` : ''}`, { cls: 'pop-notes' });
}
/** Prepare: the full-size labels of a file's problems and MP3, in the order of the page's steps. Check name
 *  is a button that opens Check names at this file (a track id, or the file's name when it is in no playlist) */
function fileIssueTags(r, convertTip) {
  const items = fileIssues({ incompat: r.incompat, tagged: r.tagged, lossy: r.lossy, upgrade: r.upgrade, cloud_only: r.cloud_only, unprobed: r.unprobed }, { convert: true, convertTip });
  const steps = [];
  if (r.check_name) steps.push({ kind: 'name', label: t('tags.issue.name'), tip: ncTip(r), aria: `${t('tags.issue.name')}: ${r.disp || r.name}`,
    click: `openCheckNames('check', ${JSON.stringify(r.id != null ? { id: r.id } : { name: r.name })}, { files: true })` });
  steps.push(...items.filter(it => it.kind === 'tags'));
  if (r.rename) steps.push({ kind: 'file', label: t('tags.issue.file'), tip: t('tags.issueFileTip') });
  steps.push(...items.filter(it => it.kind === 'convert'));
  return [...items.filter(it => it.kind === 'cloud'), ...steps, ...items.filter(it => !['cloud', 'tags', 'convert'].includes(it.kind))].map(it => issueHtml(it, 'full'));
}
const keyTag = r => r.key ? tag(r.key, 'outline', '', t('tags.keyTip')) : '';

/** the file part of a row: play · name · labels. It sits on the artist's line (subLine), so every
 *  row is 60 px. Labels come twice, full (word and fact) and compact (icon and fact): the css
 *  shows the full ones from 1100 px up, the compact ones below. */
function fileLine(r) {
  if (!r.file) {
    if (r.manual_match) return `<span class="t-file link" onclick="openAssign(${idArg(r.id)})" title="${esc(t('tags.noFileByHandTip'))}">${icon('pin')}<span class="fn">${esc(t('tags.noFileByHand'))}</span></span>`;
    // a fresh download waiting in the inbox already matches this track: its name, the sentence in the tooltip
    if (r.in_inbox) {
      const it = waitingFile(r), fit = it && !ibExact(it) ? `<span class="tags">${ibMatchTag(it)}</span>` : '';   // the label Downloads gives it
      return `<span class="t-file ib-pending link" onclick="go('inbox')" title="${esc(t('tags.inInbox', { name: r.in_inbox.name }) + ' · ' + t('tags.inInboxTip'))}">${icon('inbox')}${fileNameHtml(r.in_inbox.name, { tail: fit })}</span>`;
    }
    return '';
  }
  const items = fileIssues(r);
  const full = issueLine(items, 'full'), compact = issueLine(items, 'compact');
  // the name in parts (fileNameHtml in app.js), the labels right behind it
  return `<span class="t-file">${playBtn(filePath(r, r.file), r.title, r.artist) || `<span class="ic">${icon('music')}</span>`}${
    fileNameHtml(r.file_disp || r.file, { click: `openAssign(${idJs(r.id)})`, title: t('tags.fileTip', { file: r.file }),
      tail: full ? `<span class="tags tags-full">${full}</span><span class="tags tags-compact">${compact}</span>` : '' })}</span>`;
}
/** line 2 of a row: the artist (whole, up to half the line), then the file, which gives way */
function subLine(r) {
  const file = fileLine(r);
  return `<div class="t-sub${file ? ' has-file' : ''}"><span class="t-artist" title="${esc(r.artist)}">${esc(r.artist)}${viaHtml(r)}</span>${file ? `<span class="t-dot">·</span>${file}` : ''}</div>`;
}

function statusPill(r) {
  const cls = r.na ? 'pill-na' : r.have ? 'pill-have' : 'pill-miss';
  const label = t(r.na ? 'tags.status.na' : r.have ? 'common.have' : 'common.missing');
  const manual = !!r.override || r.na;
  return `<button class="pill ${cls}${manual ? ' pill-manual' : ''}" onclick="statusMenu(this, ${idArg(r.id)})" aria-haspopup="menu" aria-expanded="false" title="${
    esc(t(r.na ? 'tags.status.tipNa' : manual ? 'tags.status.tipManual' : 'tags.status.tip'))}">${
    manual ? icon('pin', 'pin') : ''}${esc(label)}${icon('chevronDown')}</button>`;
}

/** the inline artist / title form (also used by the Not in playlist rows) */
function editFormHtml(r, save, reset, resetTip) {
  return `<div class="editform">
        <input id="e-artist" value="${esc(r.artist)}" placeholder="${esc(t('common.artist'))}" aria-label="${esc(t('common.artist'))}">
        <input id="e-title" value="${esc(r.title)}" placeholder="${esc(t('common.title'))}" aria-label="${esc(t('common.title'))}" onkeydown="if(event.key==='Enter')${save}">
        <div class="acts">
          <button class="btn btn-sm btn-primary" onclick="${save}">${icon('check')}${esc(t('common.save'))}</button>
          ${r.edited ? `<button class="btn btn-sm" onclick="${reset}" title="${esc(resetTip)}">${icon('undo')}${esc(t('tags.reset'))}</button>` : ''}
          <button class="btn btn-sm btn-ghost" onclick="EDIT_ID=null;render()">${esc(t('common.cancel'))}</button>
        </div>
      </div>`;
}
const viaHtml = r => r.user && r.user !== r.artist ? ` <span class="via">${esc(t('tags.via', { user: r.user }))}</span>` : '';

/** opts.status: the Status column (New, All tracks); without it a status set by hand (or N/A)
 *  shows as a pill in the title line and the ⋯ menu changes it (Missing, Have).
 *  opts.get === false: no Get it cell (trackTable decides); opts.nav: the arrow keys of its list */
function trackRow(r, opts = {}) {
  const status = opts.status !== false;
  const num = opts.num ? `<span class="num" role="cell">${r.n}</span>` : '';
  const cell = html => `<div class="cell" role="cell">${html}</div>`;
  const nav = opts.nav ? ' ' + opts.nav.attrs(r.id) : '';
  if (r.id === EDIT_ID) return `
    <div class="tr tr-edit" role="row"${nav} style="grid-template-columns:${opts.num ? '30px ' : ''}40px minmax(0,1fr)">
      ${num}
      ${cell(artHtml(r))}
      <div role="cell">${editFormHtml(r, `saveEdit(${idArg(r.id)})`, `resetEdit(${idArg(r.id)})`, t('playlist.resetTip'))}</div>
    </div>`;
  return `
    <div class="tr${r.na ? ' dim' : ''}" role="row"${nav}>
      ${num}
      ${cell(artHtml(r))}
      <div class="t-meta" role="cell">
        <div class="t-title"><span title="${esc(r.title)}">${esc(r.title)}</span>${r.gone ? tag(t('tags.gone'), 'warn', 'cloudOff', t('tags.goneTip', { date: fmtDate(r.gone) }))
          : typeof titleLink === 'function' && !extSource(r) ? titleLink(r.url) : ''}${
          r.is_new ? tag(t('tags.isNew'), 'new', '', t('tags.isNewTip', { date: fmtDate(r.added) })) : ''}${
          r.is_new_file ? tag(t('tags.newFile'), 'newfile', '', t('tags.newFileTip', { date: fmtDate(r.acquired) })) : ''}${
          r.edited ? tag(t('tags.edited'), 'outline', 'pencil', t('tags.editedTip')) : ''}${
          r.check_name ? issueTag({ kind: 'name', label: t('tags.issue.name'), tip: ncTip(r), click: `openCheckNames('check', { id: ${idJs(r.id)} })` }) : ''}${
          !status && (r.override || r.na) ? statusPill(r) : ''}${undoChip(r.last_undo)}</div>
        ${subLine(r)}
      </div>
      <span class="dur" role="cell">${esc(r.dur)}</span>
      ${status ? cell(statusPill(r)) : ''}
      ${opts.get === false ? '' : `<div class="get" role="cell">${r.have && r.upgrade ? waitingBtn(r) || upgradeBtn(r) : !r.have ? waitingBtn(r) || gotBtn(r) || (linkBtn(r, 'buy') + linkBtn(r, 'free')) || noLinkNote(r) : ''}</div>`}
      ${cell(`<button class="btn btn-ghost btn-sm btn-icon more" onclick="rowMenu(this, ${idArg(r.id)}${status ? '' : ', true'})" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(t('common.more'))}" title="${esc(t('common.more'))}">${icon('more')}</button>`)}
    </div>`;
}
function artHtml(r) {
  const pic = () => r.art ? `<img src="${esc(r.art)}" loading="lazy" alt="" onerror="this.parentNode.classList.add('none');this.remove()">` : icon('music');
  if (r.gone) return `<span class="art${r.art ? '' : ' none'}">${pic()}</span>`;   // nothing on SoundCloud to open
  const ext = extSource(r);
  if (ext) return `<button class="art${r.art ? '' : ' none'}" onclick="window.open(${idArg(r.url)}, '_blank', 'noopener')" title="${esc(t(ext.open))}">${
    pic()}<span class="ov">${icon('external')}</span></button>`;
  const inApp = typeof scInApp === 'function' && scInApp();   // plays on SoundCloud inside DJ HQ, here on the list; otherwise the browser
  return `<button class="art${r.art ? '' : ' none'}" data-url="${esc(r.url)}" data-title="${esc(r.title)}" data-artist="${esc(r.artist)}" data-art="${esc(r.art || '')}" onclick="scOpenArt(this)" title="${esc(t(inApp ? 'common.play' : 'common.openOnSoundCloud'))}">${
    pic()}<span class="ov">${icon(inApp ? 'play' : 'external')}</span></button>`;
}
/** the ⋯ menu items that open a SoundCloud track (shared with the Not in playlist rows) */
function scMenuItems(url, meta, related) {
  return [
    ...(scOn() ? [{ label: t('common.play'), icon: 'play', hint: t('tags.menu.playHint'), onclick: () => dcOpen(url, true, meta) },
                  { label: t('common.openOnDiscover'), icon: 'cloud', hint: t('tags.menu.discoverHint'), onclick: () => dcOpen(url) },
                  ...(related ? [{ label: t('tags.menu.related'), icon: 'listMusic', hint: t('tags.menu.relatedHint'), onclick: () => dcOpen(scRelated(url)) }] : [])] : []),
    { label: t(scOn() ? 'common.openInBrowser' : 'common.openOnSoundCloud'), icon: 'external', onclick: () => window.open(url, '_blank', 'noopener') },
    { label: t('common.copyScLink'), icon: 'copy', onclick: () => copyText(url, t('common.linkCopied')) },
  ];
}

/* ---------- row menus ---------- */
/** Have · Missing · Not available · Back to automatic: the status menu, and the top of the ⋯ menu on the pages without a Status column */
function statusItems(r) {
  const cur = r.na ? 'na' : r.have ? 'have' : 'missing';
  const set = status => applyStatus(r.id, status);
  return [
    { label: t('common.status'), header: true },
    { label: t('playlist.status.have'), icon: 'checkCircle', checked: cur === 'have', onclick: () => set('have') },
    { label: t('playlist.status.missing'), icon: 'download', checked: cur === 'missing', onclick: () => set('missing') },
    { label: t('playlist.status.na'), icon: 'cloudOff', checked: cur === 'na', hint: t('playlist.status.naHint'), onclick: () => set('na') },
    '-',
    { label: t('tags.backToAuto'), icon: 'undo', disabled: !r.override && !r.na, hint: t('playlist.status.autoHint'), onclick: () => set(null) },
  ];
}
function statusMenu(anchor, id) {
  const r = DATA.tracks.find(x => x.id === id); if (!r) return;
  showMenu(anchor, statusItems(r));
}
/** an Undo button for a toast whose click also runs `after` once the change is taken back; null without refs */
function undoThen(refs, after) {
  const a = undoAction(refs);
  return a && { ...a, onclick: async () => { await a.onclick(); after(); } };
}
async function applyStatus(id, status) {
  try {
    const v = await api('/api/override', { id, status });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; render(); inboxChanged();
    if (!same) toast(t('common.history.statusDone'), false, 0, undoAction(ref));   // the status it had already: nothing to say
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** take a track that is gone from SoundCloud off the playlist (a track that is still there never offers this) */
async function forgetGone(id) {
  try {
    const v = await api('/api/gone/forget', { id, lib: DATA.active });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; render(); inboxChanged();
    if (!same) toast(t('playlist.forgotten'), false, 0, undoAction(ref));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
function rowMenu(anchor, id, withStatus) {
  const r = DATA.tracks.find(x => x.id === id); if (!r) return;
  // an Upgrade row shows only the shop: its Free DL is here
  const free = r.have && r.upgrade ? freeDlItem(r) : null;
  const searches = [
    { label: t('playlist.menu.bandcamp'), icon: 'search', hint: t('playlist.menu.bandcampHint'), onclick: () => bandcampFind(id) },
    { label: t('beatport.menu'), icon: 'search', hint: t('beatport.menuHint'),
      onclick: () => window.open('https://www.beatport.com/search?q=' + encodeURIComponent([r.artist, r.title].filter(Boolean).join(' ')), '_blank', 'noopener') },
  ];
  const links = r.links || [];
  const items = [
    // a track without a file is here to be found: the searches come first
    ...(r.file ? [] : [...searches, '-']),
    ...(withStatus ? [...statusItems(r), '-'] : []),
    ...(free ? [free, '-'] : []),
    { label: t('playlist.menu.match'), icon: 'link', onclick: () => openAssign(id) },
    ...(r.file ? [{ label: t('playlist.assign.reject'), icon: 'x', hint: t('playlist.assign.rejectTip'), onclick: () => rejectFile(id, r.file) }] : []),
    ...(r.file && r.tagged === false ? [{ label: t('common.tagOne.now'), icon: 'tag', onclick: () => tagOne(r.file) }] : []),
    ...(r.file ? [{ label: t('common.rename.menu'), icon: 'pencil', hint: t('common.rename.menuHint'), onclick: () => openRename([r.file]) }] : []),
    ...(r.file && (r.tagged === false || r.incompat) ? [{ label: t('common.tagOne.prepare'), icon: 'sliders', hint: t('common.tagOne.prepareHint'), onclick: () => go('prepare') }] : []),
    { label: t('tags.menu.edit'), icon: 'pencil', onclick: () => { EDIT_ID = id; render(); const a = $('#e-artist'); a && a.focus(); } },
    { label: t('tags.menu.swap'), icon: 'swap', disabled: !r.artist, hint: t('tags.menu.swapHintUpload'), onclick: () => swapName(id) },
    '-',
    // a track gone from SoundCloud: its link to keep, and the way off the list
    ...(r.gone ? [{ label: t('common.copyScLink'), icon: 'copy', onclick: () => copyText(r.url, t('common.linkCopied')) },
                  { label: t('playlist.menu.forget'), icon: 'x', hint: t('playlist.menu.forgetHint'), onclick: () => forgetGone(id) }]
      : extSource(r) ? [{ label: t(extSource(r).open), icon: 'external', onclick: () => window.open(r.url, '_blank', 'noopener') },
                        { label: t(extSource(r).copy), icon: 'copy', onclick: () => copyText(r.url, t('common.linkCopied')) }]
      : scMenuItems(r.url, { title: r.title, artist: r.artist, art: r.art }, true)),
    ...(links.length ? [copyLinksItem(links)] : []),
    ...(r.file ? searches : []),
  ];
  // a link the search or you added (l.pick) is not marked as not working: "Wrong link" takes it away
  for (const l of links.filter(x => x.kind === 'free' && !x.pick))
    items.push({ label: t('common.dlDead.menu', { host: l.host }), icon: 'xCircle', hint: t('common.dlDead.menuHint'), onclick: () => markDlDead(id, l.url) });
  for (const l of r.dead_links || [])
    items.push({ label: t('common.dlDead.menuAlive', { host: l.host }), icon: 'download', onclick: () => markDlDead(id, l.url, false) });
  if (links.some(l => l.found && !l.src)) items.push({ label: t('playlist.menu.bandcampNo'), icon: 'x', hint: t('playlist.menu.bandcampNoHint'), onclick: () => bandcampReject(id) });
  for (const l of links.filter(x => x.pick))
    items.push({ label: t('playlist.menu.linkNo'), icon: 'x', hint: t('playlist.menu.linkNoHint'), onclick: () => prpSay(id, l.pick, 'no') });
  if (links.some(l => l.src === 'beatport')) items.push({ label: t('beatport.menuNo'), icon: 'x', hint: t('beatport.menuNoHint'), onclick: () => beatportReject(id) });
  const rv = r.file && revealItem(r.path);
  if (rv) items.push('-', rv);
  items.push('-', { label: t('common.history.menu'), icon: 'history', onclick: () => openHistory(id, r.file, [r.artist, r.title].filter(Boolean).join(' - ')) });
  if (scCan() && r.url && r.gone === undefined && !extSource(r)) {   // (SoundCloud knows nothing of a gone one: Forget this track takes it off)
    const meant = dcTarget();   // the playlist this menu was opened on
    items.push('-', { label: t(dcLikes() ? 'discover.bar.removeHintLikes' : 'discover.bar.removeHintPlaylist'), icon: 'xCircle', danger: true, onclick: () => scRemoveUrl(r.url, meant) });
  }
  showMenu(anchor, items, { align: 'right' });
}
/** every link of a track, one address a line (the row menu, and the ⋯ menu of Your Likes) */
function copyLinksItem(links) {
  return { label: tn('playlist.missing.copy', links.length), icon: 'copy', onclick: () => copyText(links.map(l => l.url).join('\n'), tn('playlist.copiedLinks', links.length)) };
}

async function bandcampFind(id) {
  const r = DATA.tracks.find(x => x.id === id), key = String(id); if (!r || FINDING.has(key)) return;
  FINDING.add(key); render();
  toast(t('playlist.bandcamp.looking'));
  try {
    const f = await qTask(t('playlist.bandcamp.task', { name: [r.artist, r.title].filter(Boolean).join(' - ') }), async (task) => {
      const f = await api('/api/bandcamp/find', { id });
      task.msg = f.found ? f.title : t(f.proposals ? 'playlist.bandcamp.maybe' : 'playlist.bandcamp.none');
      return f;
    }, { quiet: true });
    DATA = await api('/api/rescan', {});   // the link, the suggestions or the date of the miss
    toast(f.found ? t('playlist.bandcamp.found', { title: f.title }) : t(f.proposals ? 'playlist.bandcamp.maybe' : 'playlist.bandcamp.none'));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  finally { FINDING.delete(key); render(); }
}
async function bandcampReject(id) {
  try { DATA = await api('/api/bandcamp/reject', { id }); render(); toast(t('playlist.bandcamp.rejected')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}

/* ---------- inline edit ---------- */
async function editWithUndo(body, msg) {
  const v = await api('/api/edit', body);
  const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
  DATA = v; render(); if (!same) toast(msg, false, 0, undoAction(ref));   // the same name saved: nothing changed
}
async function saveEdit(id) {
  const artist = $('#e-artist').value.trim(), title = $('#e-title').value.trim();
  EDIT_ID = null;
  try { await editWithUndo({ id, artist, title }, t('tags.saved')); }
  catch (e) { render(); toast(t('common.error', { msg: errText(e) }), true); }
}
async function swapName(id) {
  const r = DATA.tracks.find(x => x.id === id); if (!r) return;
  try { await editWithUndo({ id, artist: r.title, title: r.artist }, t('tags.swapped')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
async function resetEdit(id) {
  EDIT_ID = null;
  try { await editWithUndo({ id, artist: '', title: '' }, t('playlist.resetDone')); }
  catch (e) { render(); toast(t('common.error', { msg: errText(e) }), true); }
}

/* ---------- match a track to a local file ---------- */
/** body: { file } | { reject } | { confirm }; the toast offers Undo, which puts every touched track back */
async function applyAssign(id, body, msg) {
  try {
    const v = await api('/api/assign', { id, ...body });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; render(); inboxChanged();
    // changed nothing: no toast, no Undo. An open Check file shows what Undo brought back
    if (!same) toast(msg, false, 0, undoThen(ref, () => { if (typeof CF !== 'undefined' && CF) cfRender(); }));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
const rejectFile = (id, file) => applyAssign(id, { reject: file }, t('playlist.assign.rejectDone'));
/* "Check file" (openCheckMatch) lives in pages/checkfile.js: the uncertain matches one at a time */
const normName = s => String(s || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
function nameScore(a, b) {
  const A = new Set(normName(a).split(' ').filter(Boolean)), B = new Set(normName(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
}
/** the file list for a track; resolves once the dialog is closed and its choice applied */
function openAssign(id) {
  const tr = DATA.tracks.find(x => x.id === id); if (!tr) return Promise.resolve();
  const fileTo = {};   // file name -> track currently holding it
  DATA.tracks.forEach(x => { if (x.file) fileTo[x.file] = x; });
  const want = `${tr.artist} ${tr.title}`;
  const files = (DATA.local_files || []).map(f => ({ ...f, disp: f.disp || f.name, s: nameScore(f.disp || f.name, want) + (tr.file === f.name ? 2 : 0) }))
    .sort((a, b) => b.s - a.s || (a.disp).localeCompare(b.disp));
  return dialog({
    title: th('playlist.assign.title'),
    sub: th('playlist.assign.sub', { name: (tr.artist ? tr.artist + ' - ' : '') + tr.title, dur: tr.dur }),
    body: `<div class="search" style="width:100%"><span>${icon('search')}</span><input id="af-q" type="search" placeholder="${esc(t('playlist.assign.filter'))}" spellcheck="false"></div>
           <div class="optlist" id="af-list" style="margin-top:10px"></div>`,
    foot: `${tr.pinned || tr.manual_match ? `<button class="btn btn-ghost" data-a="auto" title="${esc(t('playlist.assign.autoTip'))}">${icon('undo')}${esc(t('playlist.assign.auto'))}</button>` : ''}
           ${tr.file ? `<button class="btn btn-ghost" data-a="reject" title="${esc(t('playlist.assign.rejectTip'))}">${icon('x')}${esc(t('playlist.assign.reject'))}</button>` : ''}
           ${tr.file || tr.manual_match ? `<button class="btn btn-ghost" data-a="none" title="${esc(t('playlist.assign.noneTip'))}">${icon('xCircle')}${esc(t('playlist.assign.none'))}</button>` : ''}
           <span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>`,
    open(dlg, done) {
      const list = dlg.querySelector('#af-list');
      const paint = q => {
        q = (q || '').toLowerCase();
        list.innerHTML = files.filter(f => !q || f.disp.toLowerCase().includes(q)).map(f => {
          const cur = tr.file === f.name, other = !cur && fileTo[f.name];
          return `<button class="opt${cur ? ' cur' : other ? ' taken' : ''}" data-f="${esc(f.name)}">${playBtn(filePath(f, f.name), f.disp, '').replace('play-btn', 'play-btn lead') || icon('music', 'lead')}
            <span class="opt-main"><span class="fn" title="${esc(f.name)}">${esc(f.disp)}</span>
            <span class="fi">${cur ? tag(t('playlist.assign.current'), 'accent', 'check') : other ? tag(t('playlist.assign.matchedTo', { num: other.n, title: other.title }), 'warn', 'link') : tag(t('playlist.assign.unmatched'), '')}${
              (tr.rejected_files || []).includes(f.name) ? tag(t('playlist.assign.wasRejected'), 'outline', 'x', t('playlist.assign.wasRejectedTip')) : ''}</span></span>
            <span class="dur">${esc(f.dur)}</span></button>`;
        }).join('') || emptyHtml({ ico: 'search', title: th('tags.empty.noFiles'), text: th('playlist.assign.shorter') });
        list.querySelectorAll('.opt').forEach(b => b.onclick = () => done({ file: b.dataset.f }));
      };
      paint('');
      const q = dlg.querySelector('#af-q'); q.oninput = e => paint(e.target.value); q.focus();
      const auto = dlg.querySelector('[data-a=auto]'); if (auto) auto.onclick = () => done({ auto: true });
      const none = dlg.querySelector('[data-a=none]'); if (none) none.onclick = () => done({ none: true });
      const rej = dlg.querySelector('[data-a=reject]'); if (rej) rej.onclick = () => done({ reject: true });
    },
  }).then(r => {
    if (!r) return;
    if (r.auto) return applyAssign(id, { file: null }, t('playlist.assign.autoDone'));
    if (r.none) return applyAssign(id, { file: '' }, t('playlist.assign.noneDone'));
    if (r.reject) return rejectFile(id, tr.file);
    if (r.file === tr.file) return;   // the current match picked again: nothing changes, so no save, toast or Undo
    applyAssign(id, { file: r.file }, t('playlist.assign.fileDone'));
  });
}

/* ---------- Download all: the addon's own tool on the Missing page ----------
   The button and the run live in the addon's UI (web/addons.js); the page only leaves room for it. */

/* ---------- copy links ---------- */
function copyLinks() {
  const rows = LAST_ROWS.filter(r => r.links.length);
  copyText(rows.map(r => `${r.artist} - ${r.title}\t${r.links[0].url}`).join('\n'), tn('playlist.copiedLinks', rows.length));
}

/* ---------- "files still need tags" notice + one-click tagging from the playlist pages ---------- */
function tagNote() {
  const n = DATA.untagged || 0;
  if (!n) return '';
  return noteHtml(tnh('playlist.tagNote', n),
    `<button class="btn btn-sm" onclick="tagFromList(this)" title="${esc(t('playlist.tagNoteTip'))}">${icon('tag')}${esc(t('tags.writeTags'))} ${badge(n)}</button>
     <button class="btn btn-sm btn-ghost" onclick="haveShow(['tags'])" title="${esc(t('playlist.showThemTip'))}">${esc(t('playlist.showThem'))}</button>`,
    'amber', 'tag');
}
/** a per-file report ({done, errors, error_items}) as [toast text, isError]: failed / done keys of one area */
function fileReport(r, failedKey, doneKey) {
  r = r || {};
  const items = r.error_items && r.error_items.length ? r.error_items : (r.errors || []);
  const [msg, err] = items.length ? [tn(failedKey, items.length, { done: I18N.num(r.done || 0), err: errLine(items[0]) }), true]
                                  : [tn(doneKey, r.done || 0), false];
  const more = fileReportMore(r);
  return [more ? msg.replace(/[.!]?$/, '.') + ' ' + more : msg, err || !!r.stopped];
}
/** what a run over files on a cloud drive adds to its report: the files only in the cloud it left
 *  out (cloud_only), and why it stopped before its end (stopped: another computer took the folder) */
function fileReportMore(r) {
  return [r && r.cloud_only ? tn('common.cloud.left', r.cloud_only) : '',
          r && r.stopped ? t('common.runStopped', { msg: errText(r.stopped) }) : ''].filter(Boolean).join(' ');
}
async function tagFromList(btn) {
  if (btn) { btn.disabled = true; btn.innerHTML = spin(t('tags.writingTags')); }
  await writeTagsAsking();
  render();
}
/** Write tags (every caller of /api/tag goes through here): a preview first, and when files
   already carry a different name of their own, the user picks which names stay. The server
   never writes over such a name without {replace} or {keep_file}, and only over the ones
   listed here ({seen}). Names the user chose are shown too, though they need no answer.
   `all`: every file of the library again, tagged or not (Prepare: the repair after another
   app damaged tags), after one confirmation that also stands in for the names-you-chose
   question; `progress({done, total})` follows the run, which can take minutes.
   `loose`: the files in no playlist are written too (Prepare; `all` sends it too). */
async function writeTagsAsking(all, progress, loose, files) {
  // `files`: the whole collection takes only the paths named
  const base = files ? { files } : all ? { all: true, loose: true } : loose ? { loose: true } : {};
  let stop = null;
  try {
    const pv = await api('/api/tag', { ...base, preview: true });
    const list = pv.replaces || [], ask = list.filter(x => !x.hand);
    // files only in the cloud are left out (writing them would download them)
    if (!pv.writes && pv.cloud_only && !pv.left) return void toast(tn('common.cloud.none', pv.cloud_only), true);
    if (all && !pv.writes) return void toast(pv.left ? tn('tags.all.left', pv.left) : t('tags.all.none'));
    if (all && !await tagAllAsk(pv.writes, ask.length, list.length - ask.length, pv.left || 0, pv.cloud_only || 0)) return;
    let body = base;
    if (ask.length || (!all && list.length)) {
      const how = await tagReplaceAsk(list);
      if (!how) return;
      const seen = ask.map(x => x.sig);
      body = { ...base, ...(how === 'keep' ? { keep_file: true, seen } : { replace: true, seen }) };
    }
    if (all && progress) stop = followRun(progress);
    DATA = await qTask(t('app.queue.tags', { lib: qLib() }), () => api('/api/tag', body), { run: !!all });
    tagToast(DATA.tag_report);
  } catch (e) { toast(t('tags.writeFailed') + ' ' + errText(e), true); }
  finally { if (stop) stop(); }
}
/** follows an every-file run (Write tags in every file, Add cover art) through GET /api/tag/progress:
    progress({done, total}) at once (busy from the click on) and then while the run goes; returns stop() */
function followRun(progress) {
  let on = true;
  progress({ done: 0, total: 0 });
  const poll = setInterval(() => fetch('/api/tag/progress').then(r => r.json())
    .then(p => { if (p.running && on) { progress(p); qProgress(p); } }, () => {}), 700);
  return () => { on = false; clearInterval(poll); };
}
/** Add cover art (Prepare): a preview, one confirmation, then the run with `progress` and one toast */
async function addArtAsking(progress) {
  let stop = null;
  try {
    const pv = await api('/api/art', { preview: true });
    if (!pv.writes) return void toast(pv.cloud_only ? tn('common.cloud.none', pv.cloud_only) : t('tags.art.none'), !!pv.cloud_only);
    if (!await artAsk(pv)) return;
    if (progress) stop = followRun(progress);
    DATA = await qTask(t('app.queue.art', { lib: qLib() }), () => api('/api/art', {}), { run: true });
    artToast(DATA.art_report);
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  finally { if (stop) stop(); }
}
const ART_LEFT_KEYS = { has_pic: 'tags.art.left.has_pic', untagged: 'tags.art.left.untagged', format: 'tags.art.left.format',
  no_art: 'tags.art.left.no_art', extra: 'tags.art.left.extra' };
/** the one confirmation before Add cover art: how many, where the pictures come from, what isn't
    touched, the WAV caveat, what is left and why, and Reload Tag. Cancel is the default. */
function artAsk(pv) {
  const left = Object.keys(ART_LEFT_KEYS).filter(k => pv.left && pv.left[k]);
  return uiConfirm({
    title: tn('tags.art.title', pv.writes),
    body: `<p>${th('tags.art.p1')}</p>
           ${pv.wav ? `<p>${tnh('tags.art.wav', pv.wav)}</p>` : ''}
           ${left.length ? `<p class="art-left-head">${th('tags.art.leftHead')}</p>
           <ul class="art-left">${left.map(k => `<li>${esc(tn(ART_LEFT_KEYS[k], pv.left[k]))}</li>`).join('')}</ul>` : ''}
           ${pv.cloud_only ? `<p>${tnh('common.cloud.leaves', pv.cloud_only)}</p>` : ''}
           <p>${th('tags.art.p3')}</p>`,
    ok: t('prepare.tags.art'), icon: 'image', safe: true,
  });
}
/** the toast after Add cover art (r: art_report; also the one a reloaded Prepare page picks up) */
function artToast(r) {
  r = r || {};
  let [msg, err] = fileReport(r, 'tags.art.failed', 'tags.art.done');
  // the downloads stopped (no network): one message with the reason, not a file name per error
  if (r.offline) {
    const items = r.error_items || [];
    msg = (r.done ? tn('tags.art.done', r.done) + ' ' : '')
      + tn('tags.art.offline', r.offline + items.length, { err: items.length ? errText(items[items.length - 1]) : '' });
    const more = fileReportMore(r);
    if (more) msg += ' ' + more;
    err = true;
  }
  const changed = (r.changed || []).length;
  if (changed) msg += ' ' + tn('tags.all.changed', changed);
  toast(msg, err || !!changed);
}
/** the toast after Write tags (r: tag_report; also the one a reloaded Prepare page picks up
    from GET /api/tag/progress when Write tags in every file ends) */
function tagToast(r) {
  r = r || {};
  let [msg, err] = fileReport(r, 'tags.tagFailed', r.all ? 'tags.all.done' : 'tags.tagDone');
  // nothing written because every file kept its own name: say that, not "Tagged 0 files"
  if (r.kept_own && !r.done && !err) msg = [tn('tags.keptOwn', r.kept_own), fileReportMore(r)].filter(Boolean).join(' ');
  else if (r.kept_own) msg += ' ' + tn('tags.keptOwn', r.kept_own);
  const kept = (r.kept || []).length, changed = (r.changed || []).length;
  if (kept) msg += ' ' + tn('tags.keptNames', kept);
  if (r.left) msg += ' ' + tn('tags.all.left', r.left);
  if (changed) msg += ' ' + tn('tags.all.changed', changed);
  // one toast: a second would cover the first. Its Undo: the names kept from the files with the tags written into
  // those files, and the tags of files in no playlist; any other playlist file's tags only go back with Restore original,
  // which its history offers by that name. With such lines left out, Undo says that those tags stayed
  const all = r.undo || [], back = all.filter(x => !x.original);
  toast(msg, err || !!kept || !!changed, 0, undoAction(back, back.length < all.length ? t('tags.undoneSome') : ''));
}
/** the one confirmation before Write tags in every file: how many, what stays (names the user
    set count here: they get no list of their own), what is left, and Reload Tag in rekordbox.
    Cancel is the default: Enter alone must not start minutes of rewriting. */
function tagAllAsk(n, differ, hand, left, cloud) {
  return uiConfirm({
    title: tn('tags.all.title', n),
    body: `<p>${th('tags.all.p1')}</p>
           <p>${th('tags.all.p2')} ${hand ? tnh('tags.all.hand', hand) : th('tags.all.keep')}${differ ? ' ' + tnh('tags.all.differ', differ) : ''}${left ? ' ' + tnh('tags.all.leftAsk', left) : ''}${cloud ? ' ' + tnh('common.cloud.leaves', cloud) : ''}</p>
           <p>${th('tags.all.p3')}</p>`,
    ok: t('tags.writeTags'), icon: 'tag', safe: true,
  });
}
/** Which names go into the tags of files whose own artist or title differs: one choice for the whole
   group, made with two radios before the confirmation (Keep names from files is the default), so the
   effect is read before Write tags. Changing the radio sends nothing; Write tags resolves 'keep' or
   'replace', Cancel null. Names the user chose earlier (hand) are listed apart: they need no choice.
   With only those there is nothing to decide: Write tags or Cancel. Only tags change: no file is renamed. */
function tagReplaceAsk(list) {
  const ask = list.filter(x => !x.hand), hand = list.filter(x => x.hand);
  const nm = (a, ti) => `${a ? esc(a) : `<span class="faint">${esc(t('names.noArtist'))}</span>`}<span class="faint"> · </span>${esc(ti || '')}`;
  // each file: its name with the extension, its folder under it, the whole value on demand (app.js fullPathHtml)
  const rows = xs => `<div class="tr-list">${xs.map(x => `<div class="tr-row">
      <div class="tr-file">${icon('file')}${fullPathHtml(x.key)}</div>
      <div class="tr-names"><span class="tr-lbl">${esc(t('tags.replaceAsk.inFile'))}</span><span class="tr-val">${nm(x.file_artist, x.file_title)}</span>
        <span class="tr-lbl">${esc(t('tags.replaceAsk.willWrite'))}</span><span class="tr-val tr-new">${nm(x.artist, x.title)}</span></div>
    </div>`).join('')}</div>`;
  const opt = (v, on) => `<label class="tr-opt"><input type="radio" name="tr-how" value="${v}"${on ? ' checked' : ''} aria-describedby="tr-how-${v}">
      <span class="tr-opt-main"><b>${esc(t('tags.replaceAsk.' + v))}</b><span id="tr-how-${v}">${esc(t('tags.replaceAsk.' + v + 'Help'))}</span></span></label>`;
  const choice = ask.length ? `<fieldset class="tr-choice"><legend class="tr-legend">${esc(t('tags.replaceAsk.question'))}</legend>
      ${opt('keep', true)}${opt('replace', false)}</fieldset>
      <p class="tr-all">${esc(t('tags.replaceAsk.scope'))}</p>` : '';
  const handPart = hand.length ? `${ask.length ? `<h4 class="tr-head">${esc(t('tags.replaceAsk.handHead'))}</h4>` : ''}${rows(hand)}` : '';
  return dialog({
    title: esc(ask.length ? t('tags.replaceAsk.question') : t('tags.replaceAsk.handTitle')),
    sub: ask.length ? esc(tn('tags.replaceAsk.title', ask.length)) : esc(t('tags.replaceAsk.handText')), wide: true,
    // one scroll area, the dialog body (A2): the choice first, then the files; the foot names the chosen effect
    body: `${choice}<div class="tr-lists">${ask.length ? rows(ask) : ''}${handPart}</div>`,
    foot: `<button class="btn" data-close>${esc(t('common.cancel'))}</button><span class="spacer"></span>
           ${ask.length ? `<span class="tr-chosen faint" aria-hidden="true"></span>` : ''}
           <button class="btn btn-primary" data-a="write">${icon('tag')}${esc(t('tags.writeTags'))}</button>`,
    open(dlg, done) {
      fpFit(dlg);   // Show full path only where a name or a folder is cut
      const how = () => { const r = dlg.querySelector('input[name=tr-how]:checked'); return r ? r.value : 'replace'; };
      const chosen = dlg.querySelector('.tr-chosen');
      // the chosen effect stays readable next to Write tags when the body scrolls (small windows)
      const show = () => { if (chosen) chosen.textContent = t('tags.replaceAsk.' + how()); };
      dlg.querySelectorAll('input[name=tr-how]').forEach(r => r.onchange = show);
      show();
      dlg.querySelector('[data-a=write]').onclick = () => done(how());
      const first = dlg.querySelector('input[name=tr-how]:checked');
      (first || dlg.querySelector('[data-close]')).focus();
    },
  });
}

/* ---------- list helpers ---------- */
/** opts.sort: the list's listSort (Track, Length and Status are its buttons); opts.upgrade: a page of tracks you
 *  have (Have), where the column only ever offers the better version */
const theadHtml = (opts) => {
  const col = (text, attrs = '') => `<span role="columnheader"${attrs}>${esc(text)}</span>`;
  const unnamed = key => col('', ` aria-label="${esc(t(key))}"`);
  return `<div class="thead" role="row">${opts.num ? col('#', ' class="num"') : ''}${unnamed('tags.head.art')}${opts.sort.head('title')}${opts.sort.head('dur')}${
    opts.status !== false ? opts.sort.head('status') : ''}${opts.get === false ? '' : col(t(opts.upgrade ? 'tags.head.upgrade' : 'tags.head.getIt'))}${unnamed('common.more')}</div>`;
};
/** the class of a track table: no-num (positions only on All tracks), no-status (Missing, Have), and what
 *  Get it holds: get-1 (one button), get-2 (Buy next to Free DL) or no-get (the column is not drawn) */
const tableCls = (opts = {}) => `table${opts.num ? '' : ' no-num'}${opts.status === false ? ' no-status' : ''}${opts.get === false ? ' no-get' : opts.pair ? ' get-2' : ' get-1'}`;
/** a row whose Get it cell holds Buy next to Free DL: the widest the cell gets */
const getsPair = r => !r.have && !waitingFile(r) && hasLink(r, 'buy') && hasLink(r, 'free');
/** opts: {num, status, nav} (see trackRow), {sort, upgrade} (see theadHtml), {label}: the table's name, and
 *  {page}: every row of the page, before the search and the filters. Get it follows those rows, not the ones
 *  shown: its width (and, on Have, whether it is there at all) stays put while a search or a filter narrows the list.
 *  head: false for a table under a section heading */
function trackTable(rows, emptyOpts, opts, head = true) {
  const page = opts.page || rows;
  const o = { ...opts, pair: page.some(getsPair), get: !opts.upgrade || page.some(r => r.upgrade) };
  const body = rows.length ? rows.map(r => trackRow(r, o)).join('') : `<div role="row"><div role="cell">${emptyHtml(emptyOpts)}</div></div>`;
  return `<div class="${tableCls(o)}" role="table" aria-label="${esc(o.label)}">${head ? theadHtml(o) : ''}${body}</div>`;
}
/** the filter rail: single-select chips drawn as one segmented control; items are [value, label key, count, icon] */
function chipsHtml(varName, cur, items) {
  return `<div class="chips" role="radiogroup">` + items.map(([k, label, n, ico]) =>
    `<button class="chip${cur === k ? ' on' : ''}" role="radio" aria-checked="${cur === k}" onclick="${varName}='${k}';renderTop()">${ico ? icon(ico) : ''}${esc(t(label))}<span class="n">${n}</span></button>`).join('') + '</div>';
}
/** empty-state options; title and text are keys */
const emptyOf = (ico, title, text, kind) => ({ ico, kind: kind || '', title: th(title), text: th(text) });

/* ---------- the lists: what to show, their order, the arrow keys ---------- */
/** each page's rows before the search and the filters */
const mvRows = () => DATA.tracks.filter(r => !r.have && !r.na);
const hvRows = () => DATA.tracks.filter(r => r.have);
const nwRows = () => DATA.tracks.filter(r => r.is_new || r.is_new_file);
/** exactly this one filter is on: it keeps its own line and empty text */
const showOnly = (show, id) => show.ids().join() === id;

const MV_SHOW = showFilter({
  id: 'missing',
  groups: [
    { id: 'link', options: [
      { id: 'free', label: 'playlist.missing.chip.free', test: r => hasLink(r, 'free') },
      { id: 'buy', label: 'playlist.missing.chip.buy', test: r => hasLink(r, 'buy') },
      { id: 'none', label: 'playlist.missing.chip.none', test: r => noLinkState(r) !== null },
    ] },
    { id: 'check', options: [{ id: 'names', label: 'playlist.missing.chip.names', test: r => !!r.check_name }] },
  ],
  rows: mvRows,
  changed: () => renderTop(),
});
const HV_SHOW = showFilter({
  id: 'have',
  groups: [{ id: 'work', options: [
    { id: 'upgrade', label: 'tags.lossless', test: r => !!r.upgrade },
    { id: 'tags', label: 'tags.needsTags', test: r => r.tagged === false },
    { id: 'convert', label: 'playlist.have.chip.convert', test: r => !!r.incompat },
    { id: 'names', label: 'playlist.missing.chip.names', test: r => !!r.check_name },
    { id: 'match', label: 'playlist.have.chip.match', test: r => !!r.check_match },
  ] }],
  rows: hvRows,
  changed: () => renderTop(),
});
/** Have, narrowed to these filters (a link from elsewhere) */
function haveShow(ids) { HV_SHOW.set(ids); go('have'); }

/** one list's order. `added`: the date its "Date added" goes by */
function trackSort(id, added, more) {
  return listSort({
    id,
    cols: {
      title: { label: 'tags.head.track', get: r => r.title },
      artist: { label: 'common.artist', get: r => r.artist },
      dur: { label: 'common.length', get: r => r.dur ? prpSecs(r.dur) : null, type: 'num', cls: 'r' },
      added: { label: 'tags.sort.added', get: r => added(r) || null, type: 'num', first: 'desc' },
      ...more,
    },
    base: { label: 'common.sort.playlist' },
    changed: () => renderTop(),
  });
}
const STATUS_COL = { status: { label: 'common.status', get: r => r.na ? 2 : r.have ? 1 : 0, type: 'num' } };
const MV_SORT = trackSort('missing', r => r.added);
const HV_SORT = trackSort('have', r => r.acquired);
const AL_SORT = trackSort('all', r => r.added, STATUS_COL);
const NW_SORT = trackSort('new', r => Math.max(r.added || 0, r.acquired || 0), STATUS_COL);

/** the arrow keys of one list; `keys`: its rows' ids in the order they are drawn (set by the page's body) */
function trackList(id) {
  const list = { keys: [] };
  list.nav = listNav({ id, root: '#page-body', keys: () => list.keys });
  list.drawn = rows => { list.keys = rows.map(r => String(r.id)); };
  return list;
}
const MV_LIST = trackList('missing'), HV_LIST = trackList('have'), AL_LIST = trackList('all'), NW_LIST = trackList('new');

/* ---------- pages ---------- */
PAGES.missing = {
  title: () => t('app.nav.missing'),
  actions: () => DATA.missing ? `<button class="btn btn-primary" onclick="openWorkThrough()" title="${esc(t('playlist.missing.workThroughTip'))}">${icon('play')}${esc(t('playlist.missing.workThrough'))}</button>` : '',
  sub: () => {
    const withLink = DATA.tracks.filter(r => !r.have && !r.na && r.links.length).length;
    // "not available" is left to the section under the list
    return DATA.missing
      ? factsHtml([tnh('playlist.missing.toGet', DATA.missing), withLink ? th('playlist.missing.withLink', { n: I18N.num(withLink) }) : '',
         DATA.in_inbox ? tnh('playlist.missing.inInbox', DATA.in_inbox) : ''])
      : th('playlist.missing.allHere');
  },
  tools: () => {
    const q = Q.trim().toLowerCase();
    const withLink = MV_SHOW.apply(mvRows()).filter(r => matchesQ(r, q) && r.links.length).length;
    return (DATA.tracks.length ? MV_SHOW.button() + MV_SORT.select() : '')
      + `<button class="btn btn-ghost btn-sm" onclick="copyLinks()" ${withLink ? '' : 'disabled'} title="${esc(t('playlist.missing.copyTip'))}">${icon('copy')}${esc(tn('playlist.missing.copy', withLink))}</button>`;
  },
  body: q => {
    const all = mvRows();
    const rows = MV_SORT.apply(MV_SHOW.apply(all).filter(r => matchesQ(r, q)));
    const na = MV_SORT.apply(DATA.tracks.filter(r => r.na && matchesQ(r, q)));
    LAST_ROWS = rows;
    MV_LIST.drawn(rows.concat(na));
    const empty = q || MV_SHOW.on()
      ? emptyOf('search', 'tags.empty.noTracks', q ? 'common.tryOtherSearch' : showOnly(MV_SHOW, 'names') ? 'playlist.missing.noNamesLeft' : 'tags.empty.filter')
      : emptyOf('checkCircle', 'playlist.missing.nothingTitle', 'playlist.missing.nothingText', 'green');
    const opts = { status: false, sort: MV_SORT, nav: MV_LIST.nav, page: DATA.tracks.filter(r => !r.have || r.na) };   // the list and the section under it: the same columns
    return (showOnly(MV_SHOW, 'none') ? noLinkLine(rows) : '') + listCount({ shown: rows.length, total: all.length, filter: MV_SHOW })
      + trackTable(rows, empty, { ...opts, label: t('app.nav.missing') }) + (na.length ? `
      <div class="section">${esc(t('playlist.missing.naSection'))} ${badge(na.length)}<span class="hint">${esc(t('playlist.missing.naHint'))}</span></div>
      ${trackTable(na, null, { ...opts, label: t('playlist.missing.naSection') }, false)}` : '');
  },
  after: () => MV_LIST.nav.sync(),
};

PAGES.have = {
  title: () => t('app.nav.have'),
  sub: () => {
    return factsHtml([tnh('playlist.have.matched', DATA.have), DATA.upgrades ? th('playlist.have.upgrades', { n: I18N.num(DATA.upgrades) }) : '']);
  },
  tools: () => DATA.tracks.length ? HV_SHOW.button() + HV_SORT.select() : '',
  body: q => {
    const all = hvRows();
    const rows = HV_SORT.apply(HV_SHOW.apply(all).filter(r => matchesQ(r, q)));
    LAST_ROWS = rows;
    HV_LIST.drawn(rows);
    const strayLine = '';   // files outside the playlist live in the collection browser now
    // tracks without a file have names to check too: the review covers them all
    const nameLine = HV_SHOW.has('names') && DATA.name_checks ? `<div class="note-line"><span>${
      tnh('playlist.have.names', DATA.name_checks)}</span><button class="btn btn-sm btn-ghost" onclick="openCheckNames('check')">${icon('alert')}${esc(t('names.title'))}</button></div>` : '';
    const nMatch = DATA.tracks.filter(r => r.check_match).length;
    const matchLine = HV_SHOW.has('match') && nMatch ? `<div class="note-line"><span>${
      tnh('playlist.have.matches', nMatch)}</span><button class="btn btn-sm btn-ghost" onclick="openCheckMatch()">${icon('link')}${esc(t('playlist.check.oneByOne'))}</button></div>` : '';
    const empty = q ? emptyOf('search', 'tags.empty.noTracks', 'common.tryOtherSearch')
      : showOnly(HV_SHOW, 'match') ? emptyOf('checkCircle', 'playlist.check.noneLeft', 'playlist.check.noneText', 'green')
      : showOnly(HV_SHOW, 'tags') ? emptyOf('checkCircle', 'playlist.have.taggedTitle', 'playlist.have.taggedText', 'green')
      : showOnly(HV_SHOW, 'convert') ? emptyOf('checkCircle', 'playlist.have.playsTitle', 'playlist.have.playsText', 'green')
      : showOnly(HV_SHOW, 'upgrade') ? emptyOf('checkCircle', 'playlist.have.noUpgradesTitle', 'playlist.have.noUpgradesText', 'green')
      : showOnly(HV_SHOW, 'names') ? emptyOf('checkCircle', 'names.none', 'playlist.have.noNamesText', 'green')
      : HV_SHOW.on() ? emptyOf('search', 'tags.empty.noTracks', 'tags.empty.filter')
      : emptyOf('folder', 'playlist.have.noneTitle', 'playlist.have.noneText');
    return tagNote() + matchLine + listCount({ shown: rows.length, total: all.length, filter: HV_SHOW })
      + trackTable(rows, empty, { status: false, upgrade: true, sort: HV_SORT, nav: HV_LIST.nav, label: t('app.nav.have'), page: all }) + strayLine + nameLine;
  },
  after: () => HV_LIST.nav.sync(),
};

PAGES.all = {
  title: () => t('app.nav.all'),
  sub: () => factsHtml([DATA.playlist ? tnh('playlist.all.sub', DATA.tracks.length, { playlist: DATA.playlist }) : tnh('playlist.all.subNoName', DATA.tracks.length),
    th('playlist.all.have', { n: I18N.num(DATA.have) }), th('playlist.all.missing', { n: I18N.num(DATA.missing) }),
    DATA.na_count ? th('playlist.all.na', { n: I18N.num(DATA.na_count) }) : '']),
  actions: () => DATA.tracks.length ? AL_SORT.select() : '',   // no Show menu: Sort stands in the head, not on a row of its own
  body: q => {
    const rows = AL_SORT.apply(DATA.tracks.filter(r => matchesQ(r, q)));
    LAST_ROWS = rows;
    AL_LIST.drawn(rows);
    return listCount({ shown: rows.length, total: DATA.tracks.length })
      + trackTable(rows, emptyOf('search', 'tags.empty.noTracks', 'common.tryOtherSearch'), { num: true, sort: AL_SORT, nav: AL_LIST.nav, label: t('app.nav.all'), page: DATA.tracks });
  },
  after: () => AL_LIST.nav.sync(),
};

PAGES.new = {
  title: () => t('app.nav.new'),
  sub: () => {
    if (!DATA.new_count) return th('playlist.new.nothing');
    const what = I18N.list([DATA.new_tracks ? tn('playlist.new.tracksAdded', DATA.new_tracks) : '',
                            DATA.new_files ? tn('playlist.new.filesArrived', DATA.new_files) : ''].filter(Boolean));
    return DATA.seen_mark ? th('playlist.new.since', { what, date: fmtDate(DATA.seen_mark) }) : th('playlist.new.sinceStart', { what });
  },
  actions: () => DATA.new_count ? `<button class="btn" onclick="markSeen()" title="${esc(t('playlist.new.markSeenTip'))}">${icon('eye')}${esc(t('playlist.new.markSeen'))}</button>` : '',
  tools: () => nwRows().length ? NW_SORT.select() : '',
  body: q => {
    const all = nwRows();
    const rows = NW_SORT.apply(all.filter(r => matchesQ(r, q)));
    LAST_ROWS = rows;
    NW_LIST.drawn(rows);
    return listCount({ shown: rows.length, total: all.length }) + trackTable(rows, q
      ? emptyOf('search', 'tags.empty.noTracks', 'common.tryOtherSearch')
      : emptyOf('listMusic', 'playlist.new.upToDate', 'playlist.new.upToDateText'), { sort: NW_SORT, nav: NW_LIST.nav, label: t('app.nav.new'), page: all });
  },
  after: () => NW_LIST.nav.sync(),
};
async function markSeen() {
  const n = nwRows().length;
  try {
    const v = await api('/api/seen', {});
    const was = v.seen_was; delete v.seen_was;
    DATA = v; render();
    toast(tn('playlist.new.markedSeen', n), false, 0, was && { label: t('common.undo'), onclick: () => undoSeen(was) });
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** the mark back to where it was; `unchanged`: the list was marked again meanwhile, or its playlist is gone */
async function undoSeen(was) {
  try {
    const v = await api('/api/seen', { undo: was });
    const same = v.unchanged; delete v.unchanged;
    DATA = v; render();
    if (!same) toast(t('common.undone'));
  } catch (e) { toast(t('common.undoFailed', { msg: errText(e) }), true); }
}
