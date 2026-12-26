/* The player bar at the bottom of the main area (#player): one bar for both things the app
   can play. A file from disk plays in an <audio> here (streamed through GET /api/file?path=…,
   library folders and the downloads folder only); a SoundCloud track plays in the Discover
   view and this bar drives it (scBarModel / dcPlayer / scSeekTo in pages/discover.js).
   One thing plays at a time and the bar shows that one: starting a file pauses SoundCloud,
   starting SoundCloud unloads the file. The seek line can be clicked or dragged for both.
   Globals: playFile(path, label, sub), togglePlay(), stopPlayer(), playBtn(path, label, sub), plRender(). */

const PLAYER = { audio: null, path: '', label: '', sub: '', since: 0, drag: null, tick: null, ui: {}, queue: null };

/* ---------- the queue: what previous / next go through for a file ----------
   A page that plays files from a list hands it over: plSetQueue({ paths, info(p) → {label, sub},
   open(p) }). open() plays the file the page's own way (Track analysis selects it). The queue stays
   while what plays is one of its files; a file started from elsewhere ends it. */
function plSetQueue(q) {
  PLAYER.queue = q && Array.isArray(q.paths) && q.paths.length ? q : null;
  plRender();
}
/** the queue, when the file in the bar is one of it */
const plQueue = () => (PLAYER.queue && PLAYER.path && PLAYER.queue.paths.includes(PLAYER.path) ? PLAYER.queue : null);
/** previous / next in the queue (a file) or on SoundCloud */
function plStep(d) {
  // Track analysis: the deck's own ◀ ▶ (with nothing chosen, next is the first)
  if (typeof PAGE !== 'undefined' && PAGE === 'keys' && typeof kpStep === 'function') return kpStep(d);
  if (!PLAYER.path) { if (typeof dcStep === 'function') dcStep(d); return; }
  const q = plQueue(); if (!q) return;
  const i = q.paths.indexOf(PLAYER.path), p = q.paths[i + d];
  if (p) q.open(p);
}
/** the queue as a menu over the bar: every file in order, the one playing marked; a click plays it */
function plQueueMenu() {
  const q = plQueue(), btn = $('#pl-queue'); if (!q || !btn) return;
  const i0 = q.paths.indexOf(PLAYER.path), MAX = 600, from = Math.max(0, Math.min(i0 - 100, q.paths.length - MAX));
  const rows = q.paths.slice(from, from + MAX).map((p, k) => {
    const n = from + k, f = q.info(p) || {};
    return `<button class="menu-item pl-qrow${n === i0 ? ' on' : ''}" data-q="${n}"><span class="pl-qn tnum">${n + 1}</span><span class="pl-qt"><b class="trunc">${esc(f.label || p.split(/[\\/]/).pop())}</b>${f.sub ? `<span class="trunc faint">${esc(f.sub)}</span>` : ''}</span></button>`;
  }).join('');
  const m = showPopover(btn, `<div class="menu-label">${esc(t('player.queue'))} · ${I18N.num(i0 + 1)} / ${I18N.num(q.paths.length)}</div><div class="pl-qlist">${rows}</div>`, { cls: 'pl-qmenu', align: 'right' });
  if (!m) return;
  m.onclick = e => { const b = e.target.closest('[data-q]'); if (!b) return; closeMenu(); q.open(q.paths[+b.dataset.q]); };
  const on = m.querySelector('.pl-qrow.on'); if (on) on.scrollIntoView({ block: 'center' });
}
/** the system's media keys (and the Now Playing widget) go through the same queue */
function plMediaKeys() {
  const ms = navigator.mediaSession; if (!ms) return;
  try {
    ms.setActionHandler('previoustrack', plQueue() ? () => plStep(-1) : null);
    ms.setActionHandler('nexttrack', plQueue() ? () => plStep(1) : null);
  } catch {}
}

const PL_PATHS = {
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  muted: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
};
const plIcon = (name, cls) => PL_PATHS[name]
  ? `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PL_PATHS[name]}</svg>`
  : icon(name, cls);
const plTime = s => isFinite(s) && s >= 0 ? Math.floor(s / 60) + ':' + String(Math.floor(s) % 60).padStart(2, '0') : '0:00';

/** the active library's folder (files in the lists live there) */
function libDir() {
  const l = DATA && (DATA.libraries || []).find(x => x.id === DATA.active);
  return l ? l.dir : '';
}
const joinPath = (dir, name) => dir ? dir.replace(/[\\/]+$/, '') + '/' + name : '';
/** where a listed file lives: the server says; a file key is its absolute path since the
 *  collection model, and an old-style bare name falls back onto the legacy main folder */
const filePath = (row, name) => (row && row.path) || (name && (name.startsWith('/') || /^[A-Za-z]:[\\/]/.test(name)) ? name : joinPath(libDir(), name));
const plIsPlaying = path => !!path && PLAYER.path === path && !!PLAYER.audio && !PLAYER.audio.paused;

/** a small round preview button; a span, so it can sit inside a <button class="opt"> too */
function playBtn(path, label, sub) {
  if (!path) return '';
  const on = plIsPlaying(path);
  return `<span class="btn btn-ghost btn-sm btn-icon play-btn${on ? ' is-playing' : ''}" role="button" tabindex="0" title="${esc(t(on ? 'common.pause' : 'player.preview'))}"
    data-play="${esc(path)}" data-label="${esc(label || '')}" data-sub="${esc(sub || '')}"
    onclick="event.stopPropagation();playFromBtn(this)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();playFromBtn(this)}">${
    on ? plIcon('pause') : icon('play')}</span>`;
}
function playFromBtn(el) { playFile(el.dataset.play, el.dataset.label, el.dataset.sub); }

function plEnsure() {
  if (PLAYER.audio) return PLAYER.audio;
  const box = $('#player');
  // static titles carry data-i18n-*: applyLang() puts them in the new language
  const at = (attr, key) => `${attr}="${esc(t(key))}" data-i18n-${attr}="${key}"`;
  box.innerHTML = `<div class="pl-inner">
      <button class="btn btn-ghost btn-sm btn-icon pl-sc" id="pl-prev" ${at('title', 'player.prev')}>${icon('skipBack')}</button>
      <button class="btn btn-primary btn-icon pl-toggle" id="pl-toggle" title="${esc(t('player.toggle'))}">${icon('play')}</button>
      <button class="btn btn-ghost btn-sm btn-icon pl-sc" id="pl-next" ${at('title', 'player.next')}>${icon('skipFwd')}</button>
      <span class="pl-art" id="pl-art"></span>
      <div class="pl-meta" id="pl-meta">
        <div class="pl-title"><span id="pl-title"></span><span class="dc-eq" id="pl-eq" aria-hidden="true" hidden><i></i><i></i><i></i></span></div>
        <div class="pl-sub trunc" id="pl-sub"></div>
      </div>
      <span class="pl-time tnum" id="pl-cur">0:00</span>
      <div class="pl-bar" id="pl-bar" role="slider" ${at('aria-label', 'player.seek')} aria-valuemin="0" ${at('title', 'player.seekHint')}><div class="pl-track"><i id="pl-fill"></i></div><b id="pl-knob"></b></div>
      <span class="pl-time tnum" id="pl-dur">0:00</span>
      <div class="pl-acts" id="pl-acts"></div>
      <button class="btn btn-ghost btn-sm btn-icon pl-q" id="pl-queue" ${at('title', 'player.queueTip')}>${icon('listMusic')}</button>
      <button class="btn btn-ghost btn-sm btn-icon pl-file" id="pl-mute" title="${esc(t('player.mute'))}">${plIcon('volume')}</button>
      <button class="btn btn-ghost btn-sm btn-icon" id="pl-close" ${at('title', 'common.close')}>${icon('x')}</button>
    </div>`;
  const a = document.createElement('audio');
  a.preload = 'metadata';
  box.appendChild(a);
  PLAYER.audio = a;
  a.addEventListener('timeupdate', plPaint);
  a.addEventListener('durationchange', plPaint);
  a.addEventListener('play', plSync);
  a.addEventListener('pause', plSync);
  a.addEventListener('ended', () => { a.currentTime = 0; plSync(); });
  a.addEventListener('error', () => {
    if (!PLAYER.path) return;
    toast(t('player.cantPreview'), true);
    stopPlayer();
  });
  const isSc = () => !PLAYER.path;
  const blur = fn => e => { e.currentTarget.blur(); fn(); };   // Space stays with the player, not the button
  box.querySelector('#pl-toggle').onclick = blur(() => isSc() ? dcPlayer('toggle') : togglePlay());
  box.querySelector('#pl-prev').onclick = blur(() => plStep(-1));
  box.querySelector('#pl-next').onclick = blur(() => plStep(1));
  box.querySelector('#pl-queue').onclick = () => plQueueMenu();
  // a right click on the bar shows the queue too
  box.addEventListener('contextmenu', e => { if (!plQueue() || e.target.closest('input, textarea')) return; e.preventDefault(); plQueueMenu(); });
  box.querySelector('#pl-close').onclick = () => isSc() ? scBarClose() : stopPlayer();
  box.querySelector('#pl-meta').onclick = () => { if (isSc()) go('discover'); };
  box.querySelector('#pl-mute').onclick = () => { a.muted = !a.muted; plMute(); };
  // the seek line: a click jumps there, a drag follows the pointer and seeks when it is let go
  const bar = box.querySelector('#pl-bar');
  const frac = e => { const r = bar.getBoundingClientRect(); return r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0; };
  bar.addEventListener('pointerdown', e => {
    const m = plModel();
    if (e.button !== 0 || !m || m.loading || !(m.of > 0)) return;
    e.preventDefault();
    try { bar.setPointerCapture(e.pointerId); } catch {}
    PLAYER.drag = { f: frac(e), of: m.of };
    bar.classList.add('dragging');
    plPaint();
  });
  bar.addEventListener('pointermove', e => { if (PLAYER.drag) { PLAYER.drag.f = frac(e); plPaint(); } });
  const drop = seek => e => {
    const d = PLAYER.drag; if (!d) return;
    PLAYER.drag = null; bar.classList.remove('dragging');
    if (seek) plSeekTo(frac(e) * d.of);
    plPaint();
  };
  bar.addEventListener('pointerup', drop(true));
  bar.addEventListener('pointercancel', drop(false));
  return a;
}

/** the mute button shows the state of the file player */
function plMute() {
  const b = $('#pl-mute'), a = PLAYER.audio; if (!b || !a) return;
  b.innerHTML = plIcon(a.muted ? 'muted' : 'volume');
  b.title = t(a.muted ? 'player.unmute' : 'player.mute');
}
/** where the loaded file is, in seconds: what is heard while a loop of it plays (pages/deckloop.js) */
const plAt = a => typeof dlOn === 'function' && dlOn() ? dlAt() : a.currentTime;
/** what the bar shows: the file that is loaded, else SoundCloud's track (null: no bar).
 *  { src: 'file' | 'sc', title, tip, sub (html), art, playing, loading, at, of (seconds), acts (html) } */
function plModel() {
  const a = PLAYER.audio;
  // SoundCloud started playing (on Discover) while a file was in the bar: the file makes way, and so
  // does Bandcamp's card (pages/proposals.js).
  // Not in the first moments after either started, when SoundCloud is still being paused for it
  if (typeof SC !== 'undefined' && SC.now && SC.now.playing) {
    if (PLAYER.path && Date.now() - PLAYER.since > 2500) stopPlayer();
    if (typeof bcpClose === 'function' && Date.now() - BCP.since > 2500) bcpClose();
  }
  if (PLAYER.path && a) {
    return { src: 'file', title: PLAYER.label, tip: PLAYER.path, sub: esc(PLAYER.sub), art: '', playing: !a.paused, loading: false,
             at: plAt(a) || 0, of: isFinite(a.duration) && a.duration > 0 ? a.duration : 0, acts: '' };
  }
  return typeof scBarModel === 'function' ? scBarModel() : null;
}
/** jump to a position in seconds, in whichever player the bar is showing */
function plSeekTo(secs) {
  const a = PLAYER.audio;
  if (PLAYER.path && a) {
    if (!(isFinite(a.duration) && a.duration > 0)) return;
    const to = Math.max(0, Math.min(a.duration, secs));
    if (typeof dlSeek === 'function') dlSeek(to);
    a.currentTime = to;
  }
  else if (typeof scSeekTo === 'function') scSeekTo(secs);
}
/** draw the bar for what plays now; only the parts that changed are touched, so hover, focus
 *  and a drag on the seek line survive the SoundCloud status polls */
function plRender() {
  const box = $('#player'); if (!box) return;
  const m = plModel();
  if (!m) {
    if (!box.hidden) { box.hidden = true; document.body.classList.remove('has-player'); }
    clearInterval(PLAYER.tick); PLAYER.tick = null; PLAYER.drag = null;
    return;
  }
  plEnsure();
  const put = (k, v, fn) => { if (PLAYER.ui[k] !== v) { PLAYER.ui[k] = v; fn(v); } };
  put('src', m.src, v => { box.dataset.src = v; });
  const q = m.src === 'file' ? plQueue() : null, qi = q ? q.paths.indexOf(PLAYER.path) : -1;
  put('queue', q ? `${qi}/${q.paths.length}` : '', v => {
    box.dataset.queue = v ? '1' : '';
    $('#pl-prev').disabled = !!q && qi <= 0; $('#pl-next').disabled = !!q && qi >= q.paths.length - 1;
    if (!q) { $('#pl-prev').disabled = $('#pl-next').disabled = false; }
    plMediaKeys();
  });
  put('toggle', m.loading ? 'load' : m.playing ? 'pause' : 'play', v => {
    const b = $('#pl-toggle');
    b.innerHTML = v === 'load' ? '<span class="spin"></span>' : v === 'pause' ? plIcon('pause') : icon('play');
    b.title = t(v === 'load' ? 'common.starting' : v === 'pause' ? 'player.pauseSpace' : 'player.playSpace');
  });
  put('mute', I18N.lang, plMute);   // PLAYER.ui is cleared on a language change
  put('title', m.title, v => { $('#pl-title').textContent = v; });
  put('tip', m.src === 'sc' ? t('common.openOnDiscover') : m.tip || '', v => { $('#pl-meta').title = v; });
  put('eq', m.src === 'sc' && m.playing, v => { $('#pl-eq').hidden = !v; });
  put('sub', m.sub, v => { $('#pl-sub').innerHTML = v; });
  put('art', m.src + '|' + m.art, () => {
    $('#pl-art').innerHTML = m.art ? `<img src="${esc(m.art)}" alt="" onerror="this.remove()">` : icon(m.src === 'sc' ? 'cloud' : 'music');
  });
  put('acts', m.acts, v => { $('#pl-acts').innerHTML = v; });
  if (box.hidden) { box.hidden = false; document.body.classList.add('has-player'); }
  // SoundCloud's position comes from a poll every few seconds: the line moves on its own in between
  const run = m.src === 'sc' && m.playing;
  if (run && !PLAYER.tick) PLAYER.tick = setInterval(plPaint, 500);
  else if (!run && PLAYER.tick) { clearInterval(PLAYER.tick); PLAYER.tick = null; }
  plPaint(m);
}

/** start a file, or pause/resume it when it is the one already loaded */
function playFile(filePath, label, sub) {
  if (!filePath) return;
  if (typeof bcpClose === 'function') bcpClose();   // one thing plays at a time: Bandcamp's player goes (pages/proposals.js)
  const a = plEnsure();
  if (PLAYER.path === filePath) return togglePlay();
  if (typeof scYield === 'function') scYield();   // one thing plays at a time: SoundCloud pauses and hands the bar over
  if (PLAYER.queue && !PLAYER.queue.paths.includes(filePath)) PLAYER.queue = null;   // started from elsewhere
  PLAYER.path = filePath; PLAYER.label = label || filePath.split(/[\\/]/).pop(); PLAYER.sub = sub || '';
  PLAYER.since = Date.now();
  a.src = '/api/file?path=' + encodeURIComponent(filePath);
  a.play().catch(() => { /* the error event reports formats we can't decode */ });
  plSync();
}
function togglePlay() {
  const a = PLAYER.audio;
  if (!a || !PLAYER.path) return;
  if (typeof kcHoldPlay === 'function' && kcHoldPlay()) return;   // Play pressed while CUE is held: playing goes on after CUE is let go
  if (a.paused) a.play().catch(() => {}); else a.pause();
}
/** unload the file; the bar goes away unless SoundCloud has something to show in it */
function stopPlayer() {
  const a = PLAYER.audio;
  if (a) { a.pause(); a.removeAttribute('src'); a.load(); }
  PLAYER.path = ''; PLAYER.label = ''; PLAYER.sub = '';
  plSync();
}
/** the seek line and the two times; while the line is dragged it shows where the pointer is */
function plPaint(model) {
  if (!PLAYER.audio) return;
  const m = model && model.src ? model : plModel(); if (!m) return;
  const d = PLAYER.drag, of = d ? d.of : m.of;
  const at = d ? d.f * d.of : Math.min(m.at, of || m.at);
  const pct = of > 0 ? Math.max(0, Math.min(100, 100 * at / of)) : 0;
  $('#pl-cur').textContent = plTime(at);
  $('#pl-dur').textContent = plTime(of);
  $('#pl-fill').style.width = pct + '%';
  $('#pl-knob').style.left = pct + '%';
  const bar = $('#pl-bar');
  bar.classList.toggle('off', !(of > 0) || !!m.loading);
  bar.setAttribute('aria-valuemax', Math.round(of)); bar.setAttribute('aria-valuenow', Math.round(at));
  bar.setAttribute('aria-valuetext', t('player.valueText', { at: plTime(at), of: plTime(of) }));
}
/** keep the bar and every play button in step with what plays */
function plSync() {
  plRender();
  if (typeof rblPlayMark === 'function') rblPlayMark();   // the rekordbox page marks the row of the file in the bar (pages/rblib.js)
  const a = PLAYER.audio, playing = !!a && !!PLAYER.path && !a.paused;
  document.querySelectorAll('[data-play]').forEach(el => {
    const on = playing && el.dataset.play === PLAYER.path;
    el.classList.toggle('is-playing', on);
    // a cover that plays (Collection) keeps its picture: only the overlay's icon changes
    (el.querySelector(':scope > .ov') || el).innerHTML = on ? plIcon('pause') : icon('play');
    el.title = t(on ? 'common.pause' : 'player.preview');
  });
}
/* the queue's keys, on every page (shortcuts.js; Alt+← / Alt+→ previous / next track, Alt+↑ the queue) */
document.addEventListener('keydown', e => {
  const id = kbFind(e, 'queue.');
  if (!id || e.isComposing) return;
  const el = document.activeElement, tag = (el && el.tagName) || '';
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(tag) || (el && el.isContentEditable)) return;
  if (document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && TOUR)) return;
  if (kbWaveArrow(e)) return;   // a focused transition waveform's own arrows, also when previous / next are remapped to them (shortcuts.js)
  if (typeof rblTreeOwnsKey === 'function' && rblTreeOwnsKey(e)) return;   // and the rekordbox tree's (pages/rblib.js)
  // Track analysis: the deck plays (the bar stays hidden), and previous / next work before anything is chosen
  if (PAGE === 'keys' && id !== 'queue.menu' && typeof kpStep === 'function') { e.preventDefault(); e.stopPropagation(); kpStep(id === 'queue.prev' ? -1 : 1); return; }
  if ($('#player').hidden) return;
  if (id === 'queue.menu') { if (!plQueue()) return; e.preventDefault(); plQueueMenu(); return; }
  if (PLAYER.path && !plQueue()) return;
  e.preventDefault(); e.stopPropagation(); plStep(id === 'queue.prev' ? -1 : 1);
}, true);
/* keys for a file in the bar: Space plays / pauses, ← → jump 10 s (shortcuts.js; SoundCloud's keys are in pages/discover.js) */
document.addEventListener('keydown', e => {
  const id = kbFind(e, 'player.'), seek = id === 'player.back' ? -10 : id === 'player.fwd' ? 10 : 0;
  // Track analysis hides the bar (its deck plays the file) and is all buttons and switches: there
  // Space plays / pauses whatever has the focus, except a field you type in
  const deck = PAGE === 'keys';
  if (!id || !PLAYER.path || ($('#player').hidden && !deck) || e.isComposing) return;
  const el = document.activeElement, tag = (el && el.tagName) || '';
  const typing = /^(SELECT|TEXTAREA)$/.test(tag) || (tag === 'INPUT' && !/^(checkbox|radio|range|button|submit)$/i.test(el.type)) || (el && el.isContentEditable);
  if (typing || (!deck && tag === 'INPUT')) return;
  if (seek) {
    // dialogs and the tour use the arrows themselves
    if (document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && TOUR)) return;
    e.preventDefault(); plSeekTo(plAt(PLAYER.audio) + seek); plPaint();
    return;
  }
  if (!deck && (tag === 'BUTTON' || (el && el.classList && el.classList.contains('play-btn')))) return;
  if (deck && el && el !== document.body && typeof el.blur === 'function') el.blur();   // so the button does not press itself on keyup
  e.preventDefault(); togglePlay();
});
