/* What the Collection and Downloads pages share: when a file came (whenText), following a delete, a move or
   a search of many files (runFollow), and the report of a bulk action above the list (runReport). Loaded
   after listkit.js and before the pages; reads no strings and no DOM until a function runs. */

'use strict';

let FK_DAY_FMT = null, FK_DAY_LANG = '';
/** "today 14:02", "yesterday", "12 Dec", the year too when it is another one; '' without a time */
function whenText(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms), n = new Date(now);
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(n) - day(d)) / 86400000);
  if (days === 0) return t('fk.today', { time: fmtTime(ms) });
  if (days === 1) return t('fk.yesterday');
  if (d.getFullYear() === n.getFullYear()) return fmtDate(ms);
  if (!FK_DAY_FMT || FK_DAY_LANG !== I18N.lang) {
    FK_DAY_LANG = I18N.lang;
    FK_DAY_FMT = new Intl.DateTimeFormat(I18N.locale, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  return FK_DAY_FMT.format(d);
}

/** polls GET /api/run/progress every 700 ms and hands `cb` the run `which` ('files' | 'find') while it goes;
 *  `ended` gets its state once when it no longer does (for a run nothing here waits for). Returns what stops
 *  the polling */
function runFollow(which, cb, ended = null) {
  let on = true, asking = false;
  const timer = setInterval(async () => {
    if (asking || !on) return;
    asking = true;
    try {
      const r = await (await fetch('/api/run/progress')).json();
      const s = on && r && r[which];
      if (s && s.running) cb(s);
      else if (s && ended) { on = false; clearInterval(timer); ended(s); }
    } catch { /* asked again next time */ }
    asking = false;
  }, 700);
  return () => { on = false; clearInterval(timer); };
}

const FK_REPS = new Map();   // id -> report
/** a press on a button of the report `id` (its onclick) */
function fkRepAct(id, what) { const r = FK_REPS.get(id); if (r) r.act(what); }

/** The report of a bulk action on the page `id`: one block above the list, with the look and the words of
 *  Prepare's report. It stays while other pages are open, until it is closed or the next run starts.
 *  busy({ text, done, total, stop }) is the run going (it repaints only itself), show({ text, tone, undo,
 *  backups, items, action }) its end: `text` a sentence or a list of them, `tone` 'green' | 'amber' | 'red',
 *  `undo` the refs for Undo, `backups` the run Restore originals opens at, `items` every error line,
 *  `action` one more button ({ label, icon, run }). */
function runReport({ id }) {
  const dom = 'fk-rep-' + id;
  let s = null;
  const box = () => typeof document === 'undefined' || !document.getElementById ? null : document.getElementById(dom);
  const paint = () => {
    const el = box();
    if (!el) return;
    const act = document.activeElement;
    const at = act && el.contains(act) ? act.getAttribute('data-a') : null;
    el.outerHTML = api.html();
    if (at) { const b = box() && box().querySelector(`[data-a="${at}"]`); if (b) b.focus({ preventScroll: true }); }
  };
  const btn = (a, cls, inner, attrs = '') => `<button type="button" class="btn btn-sm${cls}" data-a="${a}" onclick="fkRepAct('${id}', '${a}')"${attrs}>${inner}</button>`;

  const api = {
    busy({ text, done = 0, total = 0, stop = null }) {
      s = { busy: true, text, done, total, stop, stopping: !!(s && s.busy && s.stopping) };
      paint();
    },
    show({ text, tone = 'green', undo = [], backups = '', items = [], action = null }) {
      s = { busy: false, text: [].concat(text).filter(Boolean).join(' '), tone,
        undo: (Array.isArray(undo) ? undo : [undo]).filter(Boolean), backups, items, action, open: false, undoing: false };
      paint();
    },
    close() { s = null; paint(); },
    get state() { return s; },
    async act(what) {
      if (!s) return;
      if (what === 'stop' && s.busy && s.stop && !s.stopping) { s.stopping = true; paint(); return void s.stop(); }
      if (what === 'close') return api.close();
      if (what === 'details') { s.open = !s.open; return paint(); }
      if (what === 'backups') return void openBackups(s.backups);
      if (what === 'action') return void (s.action && s.action.run());
      if (what === 'undo' && s.undo.length && !s.undoing) {
        const mine = s;
        mine.undoing = true; paint();
        const all = await undoRefs(mine.undo);
        mine.undoing = false;
        if (all && s === mine) { mine.undo = []; mine.text = t('fk.undone'); mine.tone = 'green'; }
        paint();
      }
    },
    html() {
      if (!s) return `<div class="pp-rep fk-rep" id="${dom}" hidden></div>`;
      if (s.busy) {
        const count = s.total ? ` <span class="fk-n">${esc(t('fk.of', { done: I18N.num(s.done), total: I18N.num(s.total) }))}</span>` : '';
        const bar = s.total ? `<div class="fk-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.round(100 * s.done / s.total))}%"></i></div>` : '';
        const stop = s.stop ? btn('stop', '', esc(t(s.stopping ? 'fk.stopping' : 'fk.stop')), s.stopping ? ' disabled' : '') : '';
        return `<div class="pp-rep fk-rep" id="${dom}"><div class="note"><span class="spin" aria-hidden="true"></span><div class="txt"><p>${esc(s.text)}${count}</p>${bar}</div>${
          stop ? `<div class="acts">${stop}</div>` : ''}</div></div>`;
      }
      const acts = [
        s.action ? btn('action', '', icon(s.action.icon) + esc(s.action.label)) : '',
        s.undo.length ? btn('undo', '', icon('undo') + esc(t('common.undo')), s.undoing ? ' disabled' : '') : '',
        s.backups ? btn('backups', '', icon('history') + esc(t('backups.open'))) : '',
        s.items.length ? btn('details', ' btn-ghost', esc(t(s.open ? 'prepare.rep.hide' : 'prepare.rep.details')), ` aria-expanded="${s.open}"`) : '',
        btn('close', ' btn-ghost btn-icon', icon('x'), ` title="${esc(t('prepare.rep.close'))}" aria-label="${esc(t('prepare.rep.close'))}"`),
      ].join('');
      const list = s.items.length && s.open ? `<ul class="pp-rep-list">${s.items.map(x => `<li>${esc(errLine(x))}</li>`).join('')}</ul>` : '';
      return `<div class="pp-rep fk-rep" id="${dom}" role="status">${noteHtml(`<p>${esc(s.text)}</p>${list}`, acts, s.tone, s.tone === 'green' ? 'checkCircle' : 'alert')}</div>`;
    },
  };
  FK_REPS.set(id, api);
  return api;
}
