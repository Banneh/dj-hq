/* fixture: a sample page with 60 made-up rows that uses every shared list part of web/listkit.js. Nothing of it
   ships: the screens tool serves it in place of an extension's script. */
for (const lang of ['en', 'pl']) {
  const pl = lang === 'pl';
  I18N.add(lang, 'zl', {
    title: pl ? 'Części list' : 'List parts',
    sub: pl ? 'Strona próbna: 60 zmyślonych wierszy' : 'A sample page: 60 made-up rows',
    colTitle: pl ? 'Tytuł' : 'Title',
    colArtist: pl ? 'Wykonawca' : 'Artist',
    colBpm: 'BPM',
    missing: pl ? 'Brakujące' : 'Missing',
    have: pl ? 'W kolekcji' : 'In the collection',
    fresh: pl ? 'Dodane niedawno' : 'Added recently',
    long: pl ? 'Bez żadnego punktu cue w rekordboxie ani na odtwarzaczu' : 'Without a single cue point in rekordbox or on the player',
    move: pl ? 'Przenieś' : 'Move',
    copy: pl ? 'Kopiuj' : 'Copy',
    del: pl ? 'Usuń' : 'Delete',
    more: pl ? 'Więcej' : 'More',
    pane: pl ? 'Panel' : 'Panel',
  });
}

const ZL_ROWS = Array.from({ length: 60 }, (_, i) => {
  const a = ['Night', 'Paper', 'Blue', 'Slow', 'Glass', 'Low'][i % 6], b = ['Drive', 'Moon', 'Hour', 'Fire', 'Tide', 'Hours'][(i * 7 + 2) % 6];
  return { id: 'z' + i, title: `${a} ${b} ${i + 1}`, artist: ['Nova Pulse', 'Mara Vale', 'Juno Reyes', 'Kite & Wire'][i % 4],
    bpm: i % 11 === 5 ? null : 118 + ((i * 13) % 19), have: i % 3 !== 0, fresh: i % 5 === 0 };
});
let ZL_Q = '', ZL_KEYS = [], ZL_PANE = false;

const ZL_SHOW = showFilter({ id: 'zlist', groups: [
  { id: 'state', options: [{ id: 'missing', label: 'zl.missing', test: r => !r.have }, { id: 'have', label: 'zl.have', test: r => r.have }] },
  { id: 'fresh', options: [{ id: 'fresh', label: 'zl.fresh', test: r => r.fresh }] },
], rows: () => ZL_ROWS, changed: () => renderTop() });
const ZL_PANEF = showFilter({ id: 'zlist.pane', groups: [{ id: 'cue', options: [{ id: 'nocue', label: 'zl.long', test: r => !r.fresh }] }],
  defaults: ['nocue'], rows: () => ZL_ROWS, changed: () => renderTop() });
const ZL_SORT = listSort({ id: 'zlist', cols: {
  title: { label: 'zl.colTitle', get: r => r.title },
  bpm: { label: 'zl.colBpm', get: r => r.bpm, type: 'num', cls: 'r' },
}, base: { label: 'common.sort.playlist' }, changed: () => render() });
const ZL_PICK = listPick({ id: 'zlist', unit: 'files', keys: () => ZL_KEYS });
const ZL_NAV = listNav({ id: 'zlist', root: '#zl-list', keys: () => ZL_KEYS, pick: ZL_PICK, enter: k => toast(k) });

const zlRow = r => `<div class="tr zl-tr" role="row" ${ZL_NAV.attrs(r.id)}>
  <span role="gridcell">${ZL_PICK.box(r.id, r.title)}</span>
  <span role="gridcell" class="trunc">${esc(r.title)}</span>
  <span role="gridcell" class="trunc faint">${esc(r.artist)}</span>
  <span role="gridcell" class="r tnum">${r.bpm || ''}</span>
  <span role="gridcell"><button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label="${esc(t('zl.more'))}">${icon('more')}</button></span></div>`;

PAGES.zlist = {
  title: () => t('zl.title'),
  sub: () => esc(t('zl.sub')),
  noData: true,
  search: false,
  actions: () => '',
  tools: () => ZL_SHOW.button() + ZL_SORT.select(),
  body() {
    const found = ZL_ROWS.filter(r => !ZL_Q || r.title.toLowerCase().includes(ZL_Q));
    const rows = ZL_SORT.apply(ZL_SHOW.apply(found));
    ZL_KEYS = rows.map(r => r.id);
    const pane = ZL_PANE ? `<div class="card" style="width:280px;margin-bottom:12px">${ZL_PANEF.button({ compact: true, align: 'right' })}</div>` : '';
    return pane + listCount({ shown: rows.length, total: ZL_ROWS.length, unit: 'files', filter: ZL_SHOW, pick: ZL_PICK }) +
      `<div class="table" id="zl-list" role="grid" aria-multiselectable="true" aria-label="${esc(t('zl.title'))}">
      <div class="thead zl-tr" role="row"><span role="columnheader">${ZL_PICK.head()}</span>${ZL_SORT.head('title')}<span role="columnheader">${esc(t('zl.colArtist'))}</span>${ZL_SORT.head('bpm')}<span role="columnheader"></span></div>
      ${rows.map(zlRow).join('')}</div>`;
  },
  after() { ZL_NAV.sync(); },
  selbar: () => ZL_PICK.bar(`<button type="button" class="btn btn-primary btn-sm">${esc(t('zl.move'))}</button><button type="button" class="btn btn-sm">${esc(t('zl.copy'))}</button><button type="button" class="btn btn-danger btn-sm">${esc(t('zl.del'))}</button>`),
};

/** the sample page from a clean start */
function zlOpen(o = {}) {
  ZL_Q = ''; ZL_PANE = !!o.pane; ZL_SHOW.set([]); ZL_PANEF.set(null);
  delete PREFS['sort.zlist'];
  ZL_PICK.clear();
  go('zlist');
}
