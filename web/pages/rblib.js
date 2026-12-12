/* Page: rekordbox — the library as rekordbox keeps it, read only. Left: the tree of folders and
   playlists (folders fold; a playlist shows its count, intelligent and special ones a small tag) and
   under it My Tag with its categories, values and counts. Right: what was chosen. A playlist: its
   tracks in rekordbox's order, each with the DJ HQ collection file it is. An intelligent playlist: its
   rules as sentences (rekordbox works out which tracks match, DJ HQ only shows the rules). A folder:
   what is inside it. The server is POST /api/rblib (src/rblibrary.ts); nothing here writes to
   rekordbox, and the page works while rekordbox runs. Drawn also while the SoundCloud playlist was never
   fetched (noData): it has nothing to do with it. */

let RBL = null;          // the last tree answer of /api/rblib; null until one came
let RBL_ERR = null;      // why the first read failed (an error from api()); a later failure keeps RBL and toasts
let RBL_BUSY = false;
let RBL_SEQ = 0;         // the newest tree read: an older answer is dropped
let RBL_SEL = '';        // the chosen node's id, '' = none
let RBL_LIST = null;     // the chosen playlist's tracks: { id, rows } | { id, error } | { id, busy: true }
let RBL_LSEQ = 0;        // the newest list read
const RBL_SHUT = new Set();   // ids of the folders folded; every folder starts open
const RBL_CAP = 1000;    // tracks drawn of one playlist

const rblNode = id => RBL && RBL.nodes.find(n => n.id === id) || null;
/** the node ids as an onclick argument: any text is safe in it */
const rblArg = id => esc(JSON.stringify(String(id)));

async function rblRead() {
  if (RBL_BUSY) return;
  const seq = ++RBL_SEQ;
  RBL_BUSY = true;
  if (PAGE === 'rblib') render();
  try {
    const got = await api('/api/rblib', { op: 'tree' });
    if (seq !== RBL_SEQ) return;
    RBL = got; RBL_ERR = null;
    if (RBL_SEL && !rblNode(RBL_SEL)) { RBL_SEL = ''; RBL_LIST = null; }
  } catch (e) {
    if (seq !== RBL_SEQ) return;
    if (!RBL) RBL_ERR = e; else toast(errText(e), true);
  }
  RBL_BUSY = false;
  if (PAGE === 'rblib') render();
  // the chosen playlist is read again with the tree (rekordbox may have changed it)
  if (RBL && RBL_SEL && rblHasList(rblNode(RBL_SEL))) rblReadList(RBL_SEL, true);
}
const rblHasList = n => !!n && (n.kind === 'playlist' || n.kind === 'other');
async function rblReadList(id, quiet) {
  const seq = ++RBL_LSEQ;
  if (!quiet || !RBL_LIST || RBL_LIST.id !== id) { RBL_LIST = { id, busy: true }; if (PAGE === 'rblib') render(); }
  let got;
  try { got = await api('/api/rblib', { op: 'list', id }); } catch (e) { got = { id, error: e }; }
  if (seq !== RBL_LSEQ) return;   // another playlist was chosen meanwhile: only the newest answer is drawn
  RBL_LIST = got.error ? { id, error: got.error } : { id, rows: got.rows };
  if (PAGE === 'rblib') render();
}
function rblPick(id) {
  RBL_SEL = id;
  const n = rblNode(id);
  if (rblHasList(n)) rblReadList(id); else { RBL_LSEQ++; RBL_LIST = null; render(); }
}
function rblFold(id) {
  if (!RBL_SHUT.delete(id)) RBL_SHUT.add(id);
  render();
}

/* ---------- the tree ---------- */
function rblTree(nodes) {
  const kids = new Map();
  for (const n of nodes) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); }
  for (const list of kids.values()) list.sort((a, b) => a.seq - b.seq);
  const mark = n => (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '')
    + (n.kind === 'other' ? tag(t('rblib.tree.other'), 'outline') : '');
  const sel = n => RBL_SEL === n.id ? ' aria-current="true"' : '';
  const level = parent => {
    const list = kids.get(parent) || [];
    return list.length ? `<ul class="rbl-ul">${list.map(item).join('')}</ul>` : '';
  };
  const item = n => {
    if (n.kind === 'folder') {
      const open = !RBL_SHUT.has(n.id), label = t(open ? 'rblib.tree.fold' : 'rblib.tree.unfold', { name: n.name });
      return `<li><div class="rbl-row"><button class="rbl-tog" aria-expanded="${open}" aria-label="${esc(label)}" title="${esc(label)}" onclick="rblFold(${rblArg(n.id)})">${icon(open ? 'chevronDown' : 'chevronRight')}</button>
        <button class="rbl-node" title="${esc(n.name)}"${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon('folder')}<span class="rbl-nm">${esc(n.name)}</span></button></div>${open ? level(n.id) : ''}</li>`;
    }
    const count = n.n == null ? '' : `<span class="rbl-n">${esc(I18N.num(n.n))}</span>`;
    return `<li><div class="rbl-row"><span class="rbl-tog-pad"></span>
      <button class="rbl-node" title="${esc(n.name)}"${sel(n)} onclick="rblPick(${rblArg(n.id)})">${icon(n.kind === 'smart' ? 'sparkles' : 'listMusic')}<span class="rbl-nm">${esc(n.name)}</span>${mark(n)}${count}</button></div></li>`;
  };
  return level('root');
}
function rblTags(tags) {
  const body = tags.length ? tags.map(c => `<div class="rbl-cat"><h4 class="trunc" title="${esc(c.name)}">${esc(c.name)}</h4>
      <ul class="rbl-vals">${c.values.map(v => `<li><span class="rbl-nm" title="${esc(v.name)}">${esc(v.name)}</span><span class="rbl-n" title="${esc(tn('rblib.tags.values', v.n))}">${esc(I18N.num(v.n))}</span></li>`).join('')}</ul></div>`).join('')
    : `<p class="faint">${esc(t('rblib.tags.none'))}</p>`;
  return `<section class="rbl-tags" aria-label="${esc(t('rblib.tags.title'))}"><h3>${icon('tag')}${esc(t('rblib.tags.title'))}</h3>${body}</section>`;
}

/* ---------- an intelligent playlist's rules, as sentences ---------- */
const rblNum = x => { const n = Number(x); return String(x) !== '' && isFinite(n) ? n : null; };
/** one value of a rule (by the property): text, not yet escaped */
function rblOne(r, pk, x) {
  const n = rblNum(x);
  if (pk === 'mytag') return r.tag != null ? r.tag : t('rblib.rules.tagGone');
  if (pk === 'grouping') return x === '' || x === '0' ? t('rblib.rules.noColor') : (r.color || x);
  if (pk === 'bpm' && n !== null) return I18N.num(parseFloat((n / 100).toFixed(2)));
  if (pk === 'rating' && n !== null) return tn('rblib.rules.stars', n > 5 ? Math.round(n / 51) : n);
  if ((pk === 'duration' || pk === 'time') && n !== null) return fmtSecs(n);
  return x;
}
function rblValue(r) {
  const pk = String(r.prop || '').toLowerCase();
  if (r.op === 6 || r.op === 7) {
    const n = rblNum(r.left);
    if (n !== null && r.unit === 'day') return tn('rblib.rules.lastDays', n);
    if (n !== null && r.unit === 'month') return tn('rblib.rules.lastMonths', n);
    return [r.left, r.unit].filter(Boolean).join(' ');
  }
  return r.op === 5 ? rblOne(r, pk, r.left) + ' ' + t('rblib.rules.and') + ' ' + rblOne(r, pk, r.right) : rblOne(r, pk, r.left);
}
function rblRule(r) {
  const pk = String(r.prop || '').toLowerCase();
  const prop = I18N.has('rblib.prop.' + pk) ? t('rblib.prop.' + pk) : String(r.prop || '');   // an unknown property shows as rekordbox names it
  const op = I18N.has('rblib.op.' + r.op) ? t('rblib.op.' + r.op) : t('rblib.rules.unknownOp', { n: r.op });
  return `<li><span class="rbl-prop">${esc(prop)}</span> <span class="rbl-op">${esc(op)}</span> <span class="rbl-val">${esc(rblValue(r))}</span></li>`;
}
function rblSmart(n) {
  const s = n.smart;
  if (!s) return noteHtml(esc(t('rblib.rules.unreadable')), '', 'amber', 'alert');
  return `<p class="rbl-lead">${esc(t(s.match === 'any' ? 'rblib.rules.any' : 'rblib.rules.all'))}</p>
    ${s.rules.length ? `<ul class="rbl-rules">${s.rules.map(rblRule).join('')}</ul>` : `<p class="faint">${esc(t('rblib.rules.none'))}</p>`}
    <p class="faint rbl-foot">${esc(t('rblib.rules.note'))}</p>`;
}

/* ---------- the chosen node ---------- */
function rblRow(r) {
  const file = r.file ? `<td class="rbl-file" title="${esc(r.file.disp)}">${esc(r.file.disp)}</td>`
    : `<td class="rbl-file ${r.exists ? 'faint' : 'rbl-warn'}">${esc(t(r.exists ? 'rblib.file.none' : 'rblib.file.gone'))}</td>`;
  const key = r.key_show || r.key || '';
  return `<tr><td class="rbl-no">${esc(I18N.num(r.no))}</td><td title="${esc(r.title)}">${esc(r.title)}</td><td title="${esc(r.artist)}">${esc(r.artist)}</td>
    <td class="rbl-num">${r.bpm > 0 ? esc(I18N.num(r.bpm)) : ''}</td><td>${esc(key)}</td>${file}</tr>`;
}
function rblTracks(n) {
  const L = RBL_LIST && RBL_LIST.id === n.id ? RBL_LIST : null;
  if (!L || L.busy) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.list.reading'))}</p></div>`;
  if (L.error) return emptyHtml({ ico: 'alert', title: esc(errText(L.error)), acts: `<button class="btn btn-sm" onclick="rblPick(${rblArg(n.id)})">${icon('refresh')}${esc(t('common.tryAgain'))}</button>` });
  if (!L.rows.length) return emptyHtml({ title: esc(t('rblib.list.empty')) });
  const cols = ['no', 'title', 'artist', 'bpm', 'key', 'file'];
  const more = L.rows.length > RBL_CAP ? `<p class="faint rbl-foot">${esc(t('rblib.list.more', { n: I18N.num(RBL_CAP) }))}</p>` : '';
  return `<div class="rbl-tbl"><table><colgroup><col class="c-no"><col class="c-title"><col class="c-artist"><col class="c-bpm"><col class="c-key"><col></colgroup>
    <thead><tr>${cols.map(c => `<th scope="col"${c === 'bpm' ? ' class="rbl-num"' : ''}>${esc(t('rblib.col.' + c))}</th>`).join('')}</tr></thead>
    <tbody>${L.rows.slice(0, RBL_CAP).map(rblRow).join('')}</tbody></table></div>${more}`;
}
function rblFolder(n) {
  const list = RBL.nodes.filter(x => x.parent === n.id).sort((a, b) => a.seq - b.seq);
  if (!list.length) return emptyHtml({ title: esc(t('rblib.folder.empty')) });
  const inner = x => x.kind === 'folder' ? tn('rblib.folder.items', RBL.nodes.filter(y => y.parent === x.id).length)
    : x.n == null ? '' : tn('rblib.list.tracks', x.n);
  return `<p class="rbl-lead">${esc(t('rblib.folder.inside'))}</p><ul class="rbl-kids">${list.map(x => `<li><button class="rbl-node" title="${esc(t('rblib.folder.open', { name: x.name }))}" onclick="rblPick(${rblArg(x.id)})">${icon(x.kind === 'folder' ? 'folder' : x.kind === 'smart' ? 'sparkles' : 'listMusic')}<span class="rbl-nm">${esc(x.name)}</span><span class="rbl-n">${esc(inner(x))}</span></button></li>`).join('')}</ul>`;
}
function rblDetail() {
  const n = rblNode(RBL_SEL);
  if (!n) return `<div class="rbl-pane"><p class="faint">${esc(t('rblib.pick'))}</p></div>`;
  const marks = (n.kind === 'smart' ? tag(t('rblib.tree.smart'), 'outline') : '') + (n.special ? tag(t('rblib.tree.special'), 'outline') : '');
  const count = n.kind === 'playlist' || n.kind === 'other' ? (n.n == null ? '' : `<span class="faint">${esc(tn('rblib.list.tracks', n.n))}</span>`) : '';
  const body = n.kind === 'folder' ? rblFolder(n) : n.kind === 'smart' ? rblSmart(n) : rblTracks(n);
  return `<div class="rbl-pane"><div class="rbl-head"><h3 title="${esc(n.name)}">${esc(n.name)}</h3>${marks}${count}</div>${body}</div>`;
}

PAGES.rblib = {
  title: () => t('app.nav.rblib'),
  sub: () => RBL ? factsHtml([
    RBL.source === 'copy' ? esc(t('rblib.sub.copy', { when: fmtDate(RBL.at) + ' ' + fmtTime(RBL.at) })) : esc(t('rblib.sub.live')),
    tnh('rblib.sub.playlists', RBL.nodes.filter(n => n.kind !== 'folder').length),
  ]) : '',
  actions: () => `<button class="btn" onclick="rblRead()" ${RBL_BUSY ? 'disabled' : ''} title="${esc(t('rblib.readAgainTip'))}">${RBL_BUSY ? '<span class="spin ib-scanning"></span>' : icon('refresh')}${esc(t('rblib.readAgain'))}</button>`,
  search: false,
  noData: true,
  body: () => {
    if (!RBL && !RBL_ERR) return `<div class="empty" role="status"><span class="spin"></span><p>${esc(t('rblib.loading'))}</p></div>`;
    const again = `<button class="btn btn-sm" onclick="rblRead()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`;
    if (!RBL) return RBL_ERR.code === 'rb_db_missing'
      ? emptyHtml({ title: esc(t('rblib.state.missing')), text: esc(t('rblib.state.missingText')), acts: again })
      : emptyHtml({ ico: 'alert', title: esc(errText(RBL_ERR)), acts: again });
    const notes = (RBL.cloud ? noteHtml(esc(t('rblib.note.cloud')), '', 'plain') : '')
      + (RBL.missing.length ? noteHtml(esc(t('rblib.note.partial', { list: RBL.missing.join(', ') })), '', 'amber', 'alert') : '');
    if (!RBL.nodes.length) return notes + emptyHtml({ title: esc(t('rblib.state.none')), text: esc(t('rblib.state.noneText')) }) + (RBL.tags.length ? rblTags(RBL.tags) : '');
    return `${notes}<div class="rbl"><div class="rbl-side"><nav class="rbl-treebox" aria-label="${esc(t('rblib.tree.label'))}">${rblTree(RBL.nodes)}</nav>${rblTags(RBL.tags)}</div>${rblDetail()}</div>`;
  },
  onShow: () => { rblRead(); },
};
