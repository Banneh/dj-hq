// Set builder: the tracks and everything that shows one. A track row (play button, title, facts, marks, the
// waveform of the file in the bottom player), the Bank column with its two tabs (the Bank, and adding tracks from
// the collection or a playlist) and the drag and drop of tracks and slots. The page's state is `SB`
// (pages/setbuilder.js, loaded after this file); nothing here runs when the file loads.

/** rows drawn in one list; a line says when there are more */
const SB_ROWS = 300;
/** the type our drags carry, so a file dragged from outside is never taken */
const SB_DT = 'application/x-djhq-setbuilder';

/** an argument of an inline handler: any text is safe in it */
const sbArg = v => esc(JSON.stringify(v));
const sbFile = p => SB.files.get(p) || null;
const sbBase = p => String(p).split(/[\\/]/).pop();
const sbBpm = v => I18N.num(Math.round(v * 10) / 10);
/** a length in seconds: m:ss, h:mm:ss from an hour on */
function sbLen(s) {
  if (s < 3600) return fmtSecs(s);
  const x = Math.round(s), two = n => String(n).padStart(2, '0');
  return Math.floor(x / 3600) + ':' + two(Math.floor(x / 60) % 60) + ':' + two(x % 60);
}

/** every track of a set: the Bank and what the slots hold, each once */
function sbSetPaths(set) {
  if (!set) return [];
  const all = [...set.bank];
  for (const s of set.slots) { if (s.main) all.push(s.main); all.push(...s.alts); }
  return [...new Set(all)];
}
/** energy 1 to 10 of every measured track of the set */
function sbScale(set) {
  return sbEnergyScale(sbEnergyItems(set), sbEnergyInSet());
}
/** the measured tracks of the set, as sbEnergyScale takes them */
const sbEnergyItems = set => sbSetPaths(set).filter(p => SB.energy[p]).map(p => ({ path: p, ...SB.energy[p] }));
/** energy on the set scale (the preference setBuilderEnergyScale, 'set' at first) or on the fixed one ('fixed') */
const sbEnergyInSet = () => PREFS.setBuilderEnergyScale !== 'fixed';
/** a part's energy as the scale in use shows it */
function sbEnergyShown(set, e) {
  return sbEnergyNum(e, sbEnergyInSet() ? sbEnergyRange(sbEnergyItems(set)) : null);
}
/** one track as the page shows it. `scale` is sbScale()'s answer */
function sbTrack(path, scale) {
  const f = sbFile(path);
  const named = f ? kTrack(f) : { title: sbBase(path).replace(/\.[a-z0-9]{2,5}$/i, ''), artist: '' };
  const shown = f ? kShown(f) : null, k = shown ? kParse(shown.key) : null;
  const cam = k ? kCam(k.pc, k.minor ? 'moll' : 'dur') : null;
  return { path, file: f, gone: !f, title: named.title, artist: named.artist, key: cam, shown: shown ? shown.key : '',
    bpm: f && f.bpm || 0, energy: scale && scale[path] || null, noAn: !!f && (!cam || !(f.bpm > 0)),
    e: SB.energy[path] ? SB.energy[path].e : null, parts: SB.energy[path] ? SB.energy[path].parts : null };
}

/* ---------- a row ---------- */

/** the energy fact of a row: the number, the waiting mark (`waits`: the row expects one) or nothing */
function sbEnergyFact(path, energy, waits) {
  // while the set is still measured, a number on the set scale may still move: shown faint, and said so
  if (energy) return SB.enProg && sbEnergyInSet() ? { text: t('setbuilder.track.energy', { n: energy }), tip: t('setbuilder.track.enProv'), wait: true }
    : { text: t('setbuilder.track.energy', { n: energy }), tip: t('setbuilder.track.energyTip'), wait: false };
  if (waits && !(path in SB.energy)) return { text: '…', tip: t('setbuilder.track.energyWait'), wait: true };
  return { text: '', tip: '', wait: false };
}
/** its element, there even when empty, so that a measurement can be written into it */
function sbEnergyHtml(tr, o) {
  const waits = !!(o.energy && tr.file && !tr.file.cloud_only), x = sbEnergyFact(tr.path, tr.energy, waits);
  return `<span class="sbl-en${x.wait ? ' faint' : ''}" data-en="${esc(tr.path)}"${waits ? ' data-waits="1"' : ''} title="${esc(x.tip)}">${esc(x.text)}</span>`;
}
/** after a measurement: the energy facts on the page are rewritten where they are, and nothing else is redrawn.
 *  The scale is relative to the whole set, so all of them, not only the new one */
function sbPaintEnergy() {
  const scale = sbScale(sbSet());
  document.querySelectorAll('#sbl-root [data-en]').forEach(el => {
    const x = sbEnergyFact(el.dataset.en, scale[el.dataset.en], !!el.dataset.waits);
    el.textContent = x.text;
    el.title = x.tip;
    el.classList.toggle('faint', x.wait);
  });
  const prog = document.getElementById('sbl-enprog');
  if (prog) prog.innerHTML = sbEnergyProgInner();
  sbPlanEnergyPaint();   // the tracks on the plan's chart stand at their energies
}
/** how far a track's tempo is from the set's: the change in percent, marked when it is more than 8 % */
function sbPctHtml(bpm) {
  const to = sbSetBpm(), tempo = to && sbDeckTempo(bpm, to);
  if (!tempo) return '';
  return `<span class="sbl-pct tnum${tempo.far ? ' warn' : ''}" title="${esc(tempo.far ? t('setbuilder.track.pctFar') : t('setbuilder.track.pct', { bpm: sbBpm(to) }))}">${esc(sbPct(tempo.pct))}%</span>`;
}
/** the facts of a track: BPM and its change to the set tempo, key, length, energy. In a set's row (`cols`) each is a cell of
 *  a column of its own, so they read down the set; elsewhere they follow the artist on the second line */
function sbFactsHtml(tr, o, cols) {
  const f = tr.file;
  // an alternative leaves out the change to the set tempo and the energy: its slot's main track says them, the title gets the room
  const bits = [
    tr.bpm ? `<span class="tnum" title="${esc(t('setbuilder.mix.bpm', { bpm: sbBpm(tr.bpm) }))}">${esc(sbBpm(tr.bpm))}</span>` : cols ? '<span></span>' : '',
    o.alt ? '' : tr.bpm ? sbPctHtml(tr.bpm) || (cols ? '<span></span>' : '') : cols ? '<span></span>' : '',
    tr.shown ? `<span class="sbl-key">${kShow(tr.shown)}</span>` : cols ? '<span></span>' : '',
    f ? `<span class="tnum">${fmtSecs(f.dur)}</span>` : cols ? '<span></span>' : '',
    o.alt ? '' : sbEnergyHtml(tr, o),
  ];
  return `<div class="sbl-facts${cols ? ' cols' : ''}">${bits.join('')}</div>`;
}
/** which deck a file is on, A or B; the empty text of the badges that are painted in place when the decks change */
const sbDeckLetter = path => SB.deck ? (SB.deck.a && SB.deck.a.path === path ? 'A' : SB.deck.b && SB.deck.b.path === path ? 'B' : '') : '';
const sbBadgeHtml = path => `<span class="tag tag-outline sbl-badge" data-badge="${esc(path)}" title="${esc(t('setbuilder.deck.onDeck'))}">${sbDeckLetter(path)}</span>`;
/** the letters on the tracks that are on the decks, written where they are */
function sbBadgesPaint() {
  document.querySelectorAll('#sbl-root [data-badge]').forEach(el => { const l = sbDeckLetter(el.dataset.badge); if (el.textContent !== l) el.textContent = l; });
}
/** o: { col (the column, for the focus), acts (buttons at the end), drag ({from, slot}), mark, energy, extra,
 *  layout ('set': the facts in columns on the right; else on the second line), lead (in a set's row, what stands before
 *  the artist), badge (the deck's letter), alt } */
function sbRowHtml(tr, o) {
  const drag = o.drag && !tr.gone ? ` draggable="true" data-path="${esc(tr.path)}" data-from="${o.drag.from}" data-slot="${esc(o.drag.slot || '')}" ondragstart="sbDragStart(event)" ondragend="sbDragEnd()"` : '';
  const wave = PLAYER.path && PLAYER.path === tr.path
    ? `<div class="sbl-wave"><canvas data-wave="${esc(tr.path)}" title="${esc(t('setbuilder.track.wave'))}" onclick="sbWaveClick(event)"></canvas></div>` : '';
  const cols = o.layout === 'set';
  const tags = (o.badge ? sbBadgeHtml(tr.path) : '') + (o.mark || '')
    + (tr.noAn ? tag(t('setbuilder.track.noAn'), 'warn', '', t('setbuilder.track.noAnTip')) : '')
    + (tr.gone ? tag(t('setbuilder.track.gone'), 'bad', '', t('setbuilder.track.goneTip')) : '');
  const facts = sbFactsHtml(tr, o, cols);
  return `<div class="sbl-row${tr.gone ? ' gone' : ''}${o.alt ? ' alt' : ''}${o.heard ? ' heard' : ''}"${o.heard ? ' aria-current="true"' : ''}${drag}>
    <div class="sbl-play" data-sbk="${esc(o.col + ':play:' + tr.path)}">${tr.gone ? ''
      : coArt({ path: tr.path, pic: !!(tr.file && tr.file.pic), title: tr.title, artist: tr.artist, base: sbBase(tr.path) })}</div>
    <div class="sbl-tx">
      <div class="sbl-title"><span class="trunc" title="${esc(tr.file ? tr.file.disp : tr.path)}">${esc(tr.title)}</span>${tags}</div>
      ${cols ? (o.lead ? `<div class="sbl-subline">${o.lead}<div class="sbl-artist trunc" title="${esc(tr.artist)}">${esc(tr.artist)}</div></div>`
        : `<div class="sbl-artist trunc" title="${esc(tr.artist)}">${esc(tr.artist)}</div>`)
        : `<div class="sbl-sub"><span class="sbl-artist trunc" title="${esc(tr.artist)}">${esc(tr.artist)}</span>${facts}</div>`}${o.extra || ''}
    </div>
    ${cols ? facts : ''}<div class="sbl-acts">${o.acts || ''}</div>${wave}
  </div>`;
}
/** an icon button of a row; `tip` is a tooltip that says more than the name */
const sbIconBtn = (ico, label, onclick, key, more, tip) => `<button class="btn btn-ghost btn-sm btn-icon" title="${esc(tip || label)}" aria-label="${esc(label)}" data-sbk="${esc(key)}" onclick="${onclick}"${more || ''}>${icon(ico)}</button>`;

/* ---------- the Bank column ---------- */
function sbBankHtml() {
  const tabs = ['bank', 'add'].map(v => `<button role="tab" data-sbk="tab:${v}" class="${SB.tab === v ? 'on' : ''}" aria-selected="${SB.tab === v}" onclick="sbTab('${v}')">${esc(t(v === 'bank' ? 'setbuilder.bank.title' : 'setbuilder.bank.add'))}</button>`).join('');
  return `<div class="sbl-head"><div class="seg" role="tablist">${tabs}</div><span class="spacer"></span>${sbFoldBtn('bank', false)}</div>${SB.tab === 'bank' ? sbBankTabHtml() : sbAddTabHtml()}`;
}
const sbMatch = (tr, q) => !q || (tr.title + ' ' + tr.artist + ' ' + (tr.file ? tr.file.disp : tr.path)).toLowerCase().includes(q);
/** how many rows a list draws (SB.lim, SB_ROWS at first): Show more adds SB_ROWS, Show all takes every one. A new search,
 *  source or set starts again at SB_ROWS */
const sbLim = which => (SB.lim && SB.lim[which]) || SB_ROWS;
function sbLimReset(which) { if (SB.lim) delete SB.lim[which]; }
/** under a list cut short: how many it shows of how many, Show more and Show all */
function sbMoreLine(n, which) {
  const lim = sbLim(which);
  if (n <= lim) return '';
  const next = Math.min(SB_ROWS, n - lim);
  return `<div class="sbl-line sbl-more"><span class="faint">${esc(t('setbuilder.add.more', { shown: I18N.num(lim), n: I18N.num(n) }))}</span>
    <button class="btn btn-sm" data-sbk="more:${which}" onclick="sbMore('${which}')">${esc(t('setbuilder.add.moreNext', { n: I18N.num(next) }))}</button>
    <button class="btn btn-sm btn-ghost" data-sbk="moreall:${which}" onclick="sbMore('${which}', true)">${esc(t('setbuilder.add.moreAll', { n: I18N.num(n) }))}</button></div>`;
}
/** Show more (all: Show all) under a list: the list is drawn again with its scroll place, and the focus goes to the
 *  first row that came in */
function sbMore(which, all) {
  const before = sbLim(which);
  SB.lim = { ...(SB.lim || {}), [which]: all ? Infinity : before + SB_ROWS };
  const box = document.getElementById(which === 'bank' ? 'sbl-bank-list' : 'sbl-add-list');
  if (!box) return;
  const top = box.scrollTop;
  box.innerHTML = which === 'bank' ? sbBankListHtml() : sbAddListHtml();
  box.scrollTop = top;
  sbDraw();
  const row = box.querySelectorAll('.sbl-row')[before], el = row && row.querySelector('button, [tabindex]');
  if (el) el.focus({ preventScroll: true });
}

function sbBankTabHtml() {
  return `<input type="search" class="input" id="sbl-q" data-sbk="q" value="${esc(SB.q)}" placeholder="${esc(t('setbuilder.bank.search'))}" aria-label="${esc(t('setbuilder.bank.search'))}" spellcheck="false" autocomplete="off" oninput="sbSearch('bank', this.value)">
    <div class="sbl-scroll" data-sbscroll="bank" id="sbl-bank-list">${sbBankListHtml()}</div>`;
}
/** the tracks some slot holds, as its main track or an alternative */
function sbUsed(set) {
  const used = new Set();
  for (const s of set.slots) { if (s.main) used.add(s.main); s.alts.forEach(p => used.add(p)); }
  return used;
}
const sbUsedTag = (used, path) => used.has(path) ? tag(t('setbuilder.bank.used'), 'info') : '';
function sbBankListHtml() {
  const set = sbSet();
  // the first step of a set: the accent is here until a main track gives it to Export
  if (!set.bank.length) return `<p class="sbl-line faint">${esc(t('setbuilder.empty.bank'))}</p>
    <button type="button" class="btn btn-sm${sbMains(set) ? '' : ' btn-primary'} sbl-addmore" data-sbk="bank:add" onclick="sbAddMore()">${icon('plus')}${esc(t('setbuilder.bank.add'))}</button>`;
  const scale = sbScale(set), q = SB.q.trim().toLowerCase(), used = sbUsed(set);
  const rows = set.bank.map(p => sbTrack(p, scale)).filter(tr => sbMatch(tr, q));
  if (!rows.length) return `<p class="sbl-line faint">${esc(t('setbuilder.bank.noMatch'))}</p>`;
  return rows.slice(0, sbLim('bank')).map(tr => sbRowHtml(tr, {
    col: 'bank', energy: true, drag: { from: 'bank' },
    mark: sbUsedTag(used, tr.path),
    acts: sbIconBtn('more', t('setbuilder.bank.more', { name: tr.title }), `sbBankMenu(this, ${sbArg(tr.path)})`, 'bank:more:' + tr.path, ' aria-haspopup="menu"'),
  })).join('') + sbMoreLine(rows.length, 'bank');
}
/** a drag has no keyboard, so a track's menu does what a drop does; the chosen slot's entries come first */
function sbBankMenu(anchor, path) {
  const set = sbSet();
  if (!set) return;
  const items = [];
  if (sbFile(path)) {
    const into = (s, i) => [
      { label: t('setbuilder.bank.asMain', { n: i + 1 }), onclick: () => sbPut(s.id, path, 'main') },
      { label: t('setbuilder.bank.asAlt', { n: i + 1 }), onclick: () => sbPut(s.id, path, 'alt') }];
    const chosen = set.slots.findIndex(s => s.id === SB.slot);
    if (chosen >= 0) items.push(...into(set.slots[chosen], chosen), '-');
    items.push({ label: t('setbuilder.bank.newSlot'), icon: 'listMusic', onclick: () => sbToEnd(path) }, '-');
  }
  items.push({ label: t('setbuilder.bank.remove'), icon: 'trash', danger: true, onclick: () => sbRemove('bank_remove', { paths: [path] }, tn('setbuilder.bank.removed', 1)) });
  showMenu(anchor, items);
}

/* ---------- adding tracks ---------- */
/** the rekordbox playlists with their folders in the name, by name */
function sbRbLists() {
  const nodes = SB.rbTree || [], by = new Map(nodes.map(n => [n.id, n]));
  const name = n => { const out = []; for (let x = n, i = 0; x && i <= nodes.length; i++, x = by.get(x.parent)) out.unshift(x.name); return out.join(' / '); };
  return nodes.filter(n => n.kind === 'playlist').map(n => ({ id: n.id, name: name(n) })).sort((a, b) => a.name.localeCompare(b.name));
}
function sbSourceOptions() {
  const opt = (v, label) => `<option value="${esc(v)}"${SB.source === v ? ' selected' : ''}>${esc(label)}</option>`;
  const group = (label, opts) => opts.length ? `<optgroup label="${esc(label)}">${opts.join('')}</optgroup>` : '';
  // no rekordbox on this computer is nothing to say; a read that failed is named where its playlists would be
  const failed = SB.rbErr && SB.rbErr.code !== 'rb_db_missing' ? [`<option disabled>${esc(t('setbuilder.add.rbFailed'))}</option>`] : [];
  return opt('all', t('setbuilder.add.all'))
    + group(t('setbuilder.add.sc'), (DATA.libraries || []).map(l => opt('lib:' + l.id, l.name)))
    + group(t('setbuilder.add.rb'), sbRbLists().map(n => opt('rb:' + n.id, n.name)).concat(failed));
}
function sbAddTabHtml() {
  return `<label class="sbl-src"><span>${esc(t('setbuilder.add.source'))}</span><span class="select-wrap"><select id="sbl-src" data-sbk="src" onchange="sbSource(this.value)">${sbSourceOptions()}</select></span></label>
    <input type="search" class="input" id="sbl-addq" data-sbk="addq" value="${esc(SB.addQ)}" placeholder="${esc(t('setbuilder.add.search'))}" aria-label="${esc(t('setbuilder.add.search'))}" spellcheck="false" autocomplete="off" oninput="sbSearch('add', this.value)">
    <div class="sbl-scroll" data-sbscroll="add" id="sbl-add-list">${sbAddListHtml()}</div>`;
}
/** the source's tracks: { paths, away } or { busy } or { error } */
function sbSourcePaths() {
  if (SB.source === 'all') return { paths: [...SB.files.keys()], away: 0 };
  const s = SB.src;
  return s && s.key === SB.source ? s : { busy: true };
}
/** the tracks of the source that the search lets through */
function sbAddRows() {
  const s = sbSourcePaths(), q = SB.addQ.trim().toLowerCase(), scale = sbScale(sbSet());
  return (s.paths || []).filter(p => SB.files.has(p)).map(p => sbTrack(p, scale)).filter(tr => sbMatch(tr, q));
}
function sbAddListHtml() {
  const s = sbSourcePaths();
  if (s.error) return `<p class="sbl-line faint">${esc(errText(s.error, 'rblib'))}</p>`;
  if (s.busy) return `<p class="sbl-line faint" role="status"><span class="spin"></span> ${esc(t('setbuilder.add.loading'))}</p>`;
  const set = sbSet(), bank = new Set(set.bank), rows = sbAddRows(), shown = rows.slice(0, sbLim('add'));
  const fresh = shown.filter(tr => !bank.has(tr.path)).length;
  const away = s.away ? `<p class="sbl-line faint">${esc(tn('setbuilder.add.away', s.away))}</p>` : '';
  if (!rows.length) return away + `<p class="sbl-line faint">${esc(t((s.paths || []).length ? 'setbuilder.bank.noMatch' : 'setbuilder.add.empty'))}</p>`;
  return away + `<div class="sbl-line"><button class="btn btn-sm" data-sbk="addall" onclick="sbAddShown()"${fresh ? '' : ' disabled'}>${icon('plus')}${esc(t('setbuilder.add.shown', { n: fresh }))}</button></div>`
    + shown.map(tr => sbRowHtml(tr, {
      col: 'add', drag: { from: 'add' },
      acts: (bank.has(tr.path) ? tag(t('setbuilder.add.inBank'), 'ok') : sbIconBtn('plus', t('setbuilder.add.one'), `sbOp('bank_add', { paths: [${sbArg(tr.path)}] })`, 'add:one:' + tr.path))
        + sbIconBtn('listMusic', t('setbuilder.bank.newSlot'), `sbToEnd(${sbArg(tr.path)})`, 'add:end:' + tr.path),
    })).join('') + sbMoreLine(rows.length, 'add');
}
async function sbAddShown() {
  const set = sbSet(), before = set.bank.length;
  const paths = sbAddRows().slice(0, sbLim('add')).map(tr => tr.path);
  const r = await sbOp('bank_add', { paths });
  const n = r && sbSet() ? sbSet().bank.length - before : 0;
  if (n > 0) toast(tn('setbuilder.add.done', n));
}
function sbSearch(which, value) {
  if (which === 'bank') SB.q = value; else SB.addQ = value;
  sbLimReset(which);
  const box = document.getElementById(which === 'bank' ? 'sbl-bank-list' : 'sbl-add-list');
  if (!box) return;
  box.innerHTML = which === 'bank' ? sbBankListHtml() : sbAddListHtml();
  box.scrollTop = 0;
  sbDraw();
}
function sbTab(v) {
  SB.tab = v;
  if (sbTabbed()) SB.leftTab = v;
  sbPaint(['bank']);
  if (v === 'add') sbSourceRead();
}
function sbSource(v) {
  SB.source = v; SB.src = null; SB.scroll.add = 0;
  sbLimReset('add');
  const list = document.getElementById('sbl-add-list');
  if (list) list.scrollTop = 0;
  sbPaint(['bank']);
  sbSourceRead();
}
/** rekordbox's tree (once per visit; a failed read is tried again at the next change of tab or source) and the
 *  chosen playlist's tracks */
async function sbSourceRead() {
  if (SB.rbTree === null && !SB.rbBusy) {
    SB.rbBusy = true;
    api('/api/rblib', { op: 'tree' }).then(r => { SB.rbTree = r.nodes || []; SB.rbErr = null; }).catch(e => { SB.rbErr = e; })
      .finally(() => { SB.rbBusy = false; if (SB.tab === 'add') sbPaint(['bank']); });
  }
  const key = SB.source;
  if (key === 'all') return;
  const seq = ++SB.srcSeq, i = key.indexOf(':'), id = key.slice(i + 1);
  let got;
  try {
    if (key.startsWith('lib:')) {
      const r = await api('/api/sets/library', { lib: id });
      got = { key, paths: [...new Set(r.files)], away: r.away || 0 };
    } else {
      const r = await api('/api/rblib', { op: 'list', id });
      got = { key, paths: [...new Set(r.rows.filter(x => x.file).map(x => x.file.path))], away: r.rows.filter(x => !x.file).length };
    }
  } catch (e) { got = { key, error: e }; }
  if (seq !== SB.srcSeq || SB.source !== key) return;
  SB.src = got;
  if (SB.tab === 'add') sbPaint(['bank']);
}

/* ---------- the waveform of the file in the bottom player ---------- */
function sbPeaks(path) {
  let w = SB.peaks.get(path);
  if (w) return w;
  if (SB.peaks.size >= 12) SB.peaks.clear();
  w = { busy: true };
  const peaks = SB.peaks;   // an answer that comes after a reload stays with what was read before it
  peaks.set(path, w);
  api('/api/peaks', { path }).then(r => {
    const b = atob(r.bands), u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    peaks.set(path, { n: r.n, dur: r.dur, d: u });
    sbDraw();
  }).catch(() => peaks.set(path, { failed: true }));
  return w;
}
function sbDraw() {
  const all = document.querySelectorAll('#sbl-root canvas[data-wave]');
  if (!all.length) return;
  const a = PLAYER.audio, dpr = window.devicePixelRatio || 1;
  for (const c of all) {
    const w = sbPeaks(c.dataset.wave), r = c.getBoundingClientRect();
    if (!w.n || !r.width) continue;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const ctx = c.getContext('2d');
    kpBars(ctx, w, 0, w.n, 0, c.width, c.height, false, true);
    const dur = a && isFinite(a.duration) && a.duration > 0 ? a.duration : w.dur;
    if (a && PLAYER.path === c.dataset.wave && dur > 0) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(a.currentTime / dur * c.width), 0, Math.max(1, Math.round(dpr)), c.height);
    }
  }
}
function sbWaveClick(e) {
  const c = e.currentTarget, w = SB.peaks.get(c.dataset.wave), r = c.getBoundingClientRect();
  if (!w || !w.n || PLAYER.path !== c.dataset.wave || !r.width) return;
  plSeekTo((e.clientX - r.left) / r.width * w.dur);
}

/* ---------- drag and drop ----------
   A track from the Bank or the Add list: onto a slot's main place, its alternatives, or between slots (a new
   slot). A slot by its handle: to another place. An alternative: onto its own slot's main place. */
function sbDragStart(e) {
  const d = e.currentTarget.dataset;
  SB.drag = d.from === 'handle' ? { kind: 'slot', slot: d.slot } : { kind: 'track', path: d.path, from: d.from, slot: d.slot || '' };
  if (e.dataTransfer) { e.dataTransfer.setData(SB_DT, '1'); e.dataTransfer.effectAllowed = 'copyMove'; }
  e.stopPropagation();
  // the places a drop may go to show once the drag has begun (a change of the page in dragstart itself may end the drag)
  setTimeout(() => { if (SB.drag) document.getElementById('sbl-root')?.classList.add('sbl-dragging'); }, 0);
}
const sbDragging = e => !!SB.drag && !!e.dataTransfer && [...e.dataTransfer.types].includes(SB_DT);
const SB_MARKS = ['sbl-drop-on', 'sbl-ins-before', 'sbl-ins-after', 'sbl-ins-empty'];
function sbDropMarks() {
  document.querySelectorAll(SB_MARKS.map(c => '.' + c).join(',')).forEach(el => el.classList.remove(...SB_MARKS));
}
function sbDragEnd() {
  SB.drag = null; sbDropMarks(); sbPointerUp();
  document.getElementById('sbl-root')?.classList.remove('sbl-dragging');
}
/** the slot list scrolls when the pointer is near its top or bottom */
function sbDragScroll(y) {
  const box = document.getElementById('sbl-slots');
  if (!box) return;
  const r = box.getBoundingClientRect();
  if (y < r.top + 48) box.scrollTop -= 14;
  else if (y > r.bottom - 48) box.scrollTop += 14;
}
/** whether a slot's place takes this drag */
function sbZoneTakes(zone, slot) {
  const D = SB.drag;
  if (!D || D.kind !== 'track') return false;
  return D.from !== 'alt' || (zone === 'main' && slot === D.slot);
}
function sbZoneOver(e) {
  const d = e.currentTarget.dataset;
  if (!sbDragging(e) || !sbZoneTakes(d.zone, d.slot)) return;
  e.preventDefault(); e.stopPropagation();
  sbDropMarks();
  e.currentTarget.classList.add('sbl-drop-on');
  sbDragScroll(e.clientY);
}
function sbZoneDrop(e) {
  const d = e.currentTarget.dataset;
  if (!sbDragging(e) || !sbZoneTakes(d.zone, d.slot)) return;
  e.preventDefault(); e.stopPropagation();
  const path = SB.drag.path;
  sbDragEnd();
  sbLeftPin();
  SB.slot = d.slot;
  sbPut(d.slot, path, d.zone);
}
/** between the slots: where the pointer is among their middles */
function sbGap(box, y) {
  const els = [...box.querySelectorAll('.sbl-slot')];
  return { els, at: rblDropIndex(els.map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }), y) };
}
const sbListTakes = () => !!SB.drag && SB.drag.from !== 'alt';
function sbListOver(e) {
  if (!sbDragging(e) || !sbListTakes()) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = SB.drag.kind === 'slot' ? 'move' : 'copy';
  const g = sbGap(e.currentTarget, e.clientY);
  sbDropMarks();
  if (!g.els.length) e.currentTarget.classList.add('sbl-ins-empty');
  else if (g.at >= g.els.length) g.els[g.els.length - 1].classList.add('sbl-ins-after');
  else g.els[g.at].classList.add('sbl-ins-before');
  sbDragScroll(e.clientY);
}
function sbListDrop(e) {
  if (!sbDragging(e) || !sbListTakes()) return;
  e.preventDefault();
  const D = SB.drag, set = sbSet();
  sbLeftPin();
  let at = sbGap(e.currentTarget, e.clientY).at;
  sbDragEnd();
  if (!set) return;
  // no slot is drawn (an empty set): the track goes to the end, as To the end of the set does
  if (D.kind === 'track') return sbNewSlot(D.path, sbBlank(set) ? undefined : at);
  const from = set.slots.findIndex(s => s.id === D.slot);
  if (from < 0) return;
  if (at > from) at--;   // the server counts the place in the list without the moved slot
  if (!sbIsTrail(set, set.slots[from])) at = Math.min(at, sbSlotCount(set) - 1);   // the empty slot at the end stays last
  if (at !== from) sbMove(D.slot, at);
}
function sbDragLeave(e) {
  const into = e.relatedTarget;
  if (into && e.currentTarget.contains(into)) return;
  sbDropMarks();
}
