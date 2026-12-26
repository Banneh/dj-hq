/* Page: Discover — soundcloud.com inside the app (desktop app only). You sign in there
   as usual and listen to whatever SoundCloud suggests; the track its player is playing
   shows up in the bar above the page with one Add to playlist button, so there is no
   popup to open and close for every track.
   The web page itself is a native view that the Electron side lays over the #dc-frame
   placeholder: this file reports the placeholder's position (POST /api/sc/show|bounds|hide),
   polls POST /api/sc/status while the page is open and renders the bar from it.
   The heart next to Add likes the playing track (a Likes library's Add already is a like).
   Player keys (dc.* in shortcuts.js) work on this page and, forwarded by the Electron side, on the SoundCloud page.
   The view keeps playing when you leave the page, and a cover clicked on any list starts a track
   there without leaving the list (scPlayBg): the player bar at the bottom (#player, shared with files
   from disk, see player.js) shows what SoundCloud is playing on every other page, with a seek line and the same keys.
   SoundCloud's bot check (a captcha, SC.captcha) blocks all of that until it is solved in the view: every other
   page shows a note that leads to Discover (scCaptchaRender), and a track is not started meanwhile.
   A track that is in the playlist already says so where Add stood, in both bars; Remove sits in the ⋯ menu
   next to that (dcMore), and ? at the end of the Discover bar lists the player keys (dcKeysPop).
   The account: only a status that says plainly whether and as whom it is signed in (scStatusOk) changes it;
   scWho names the account, and Your Likes (likes.js) binds its reads to it. What the player has is taken from any
   status that says it (scPlayerOk), so the bars follow SoundCloud while the session can't be read.
   Globals used elsewhere: SC (last status), scWho(), scAddUrl(url), scRemoveUrl(url, meant), dcTarget(), dcOpen(url), dcToast(), dcLike(), dcKey(combo, repeat), dcUndoDrop(), scBarRender(), scCaptchaRender(). */

let SC = { available: false, signed_in: false, me: null, can: null, now: null, url: '', captcha: false };
const DC = { active: false, covered: false, ticker: null, ticks: 0, ro: null, html: '', msg: null, busy: false, pending: null,
             bar: '', barOn: false, dismissed: false, loading: null,   // bottom bar: last html, shown, closed by hand, { url, meta, at } while a track starts
             undo: null, undoSeq: 0, undoBtn: null };   // the last removal, while it can be undone: { id, url, meant, at, who, title,
             // back: the server's id of it (sc_result.undo), which brings the track's file and added time back,
             // until: when the offer ends, going: its add is out } (dcSet, dcUndoOffer, dcUndoRemove; dcUndoTell says it
             // to the SoundCloud page);
             // undoBtn: the global toast's Undo button of it, when it went there; undoTold: dcUndoTell's last message

/** how long a removal's Undo is offered, in ms: its button and the system's undo key alike */
const DC_UNDO_MS = 7000;
const scPost = (action, body) => fetch('/api/sc/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then(r => r.json());
const scCan = () => !!(scOn() && SC.signed_in && SC.can && SC.can.ok);
/** who a status (SC by default) says is signed in: the account's id as text, '' when nobody is */
const scWho = (s = SC) => s && s.signed_in === true && s.me ? String(s.me.id != null ? s.me.id : s.me.permalink || s.me.username || '') : '';
/** a status the page can go by: the SoundCloud side is there (available) and says plainly whether it is
 *  signed in, and as whom. {}, {available: false}, a half answer or a session the server could not identify
 *  (session 'unavailable', signed_in null: there is a session but its user could not be read) say nothing
 *  about the session */
const scStatusOk = s => !!s && typeof s === 'object' && s.available === true && s.session !== 'unavailable'
  && typeof s.signed_in === 'boolean' && (!s.signed_in || !!scWho(s));
/** a status that says what SoundCloud's player has (now: null when it has no track), whatever it says of the session */
const scPlayerOk = s => !!s && typeof s === 'object' && s.available === true && !s.error && 'now' in s;
const scRelated = url => String(url || '').replace(/[?#].*$/, '').replace(/\/+$/, '') + '/recommended';
/** why the signed-in account can't add here (SC.can), in the user's language */
const scCanWhy = () => SC.can ? errText({ code: SC.can.why_code, vars: SC.can.why_vars, text: SC.can.why || '' }) : '';
/** a toast that names the track when its title is known: key with {title}, or keyTrack without */
const dcTitled = (r, key, keyTrack, vars) => r && r.title ? t(key, { ...vars, title: r.title }) : t(keyTrack, vars);

PAGES.discover = {
  title: () => 'Discover',   // the page's name, the same in every language
  sub: () => !scOn() ? th('discover.sub.noApp')
    : SC.signed_in && SC.me ? th(DATA.active ? 'discover.sub.signedIn' : 'discover.sub.allSignedIn', { user: SC.me.username })
    : th(DATA.active ? 'discover.sub.signedOut' : 'discover.sub.allSignedOut'),
  search: false,
  body: () => !scOn()
    ? emptyHtml({ ico: 'cloud', title: th('discover.noApp.title'), text: th('discover.noApp.text') })
    : `<div class="dc-bar card" id="dc-bar">${dcBarHtml()}</div><div class="dc-frame" id="dc-frame"><span class="spin"></span></div>`,
  after: () => { if (scOn()) dcMount(); },
  onHide: () => dcUnmount(),
  onCover: on => { DC.covered = on; on ? dcHide() : dcShow(); },
  toast: (msg, isErr) => dcToast(msg, isErr),
};

/* ---------- the bar ---------- */
const dcLikes = () => !!DATA.active && (SC.can ? SC.can.likes : /\/likes\/?$/.test(DATA.playlist_url || ''));
/** the quiet state of a track that is in: "In playlist ✓", the words first and the check after them */
const dcInTag = likes => `<span class="tag tag-ok"><span class="tx">${esc(t(likes ? 'discover.bar.inLikes' : 'discover.bar.inPlaylist'))}</span>${icon('check')}</span>`;
const dcSignin = () => `<button class="btn btn-sm btn-primary" onclick="dcOpen('https://soundcloud.com/signin')"${DATA.active ? ` title="${esc(t('discover.bar.signInHint'))}"` : ''}>${icon('cloud')}${esc(t(DATA.active ? 'discover.bar.signIn' : 'likes.signIn'))}</button>`;
/** the playing track is in, as far as the page can tell. On a Likes library DJ HQ's list may be behind the account:
 *  when the status says for certain it is not liked (liked false), Add is offered again, and the server looks once more */
const dcIn = (n, likes) => !!n.in_playlist && !(likes && n.liked === false);
/** the account can add to the playlist: the bar's buttons then hold Add, or the state of a track that is in */
const dcCanSet = () => SC.signed_in && !(SC.can && !SC.can.ok);
/** without a playlist, what the Discover bar offers for the playing track n instead of Add: its Free DL and Buy, and
 *  whether the collection has it already */
function dcGetHtml(n) {
  const tr = n.track;
  const row = { id: n.id, links: n.links || [], have: !!n.have, artist: tr ? tr.user : n.artist, title: tr ? tr.title : n.title };
  return linkBtn(row, 'free', { withId: true }) + linkBtn(row, 'buy', { withId: true });
}
/** the heart and Add for the playing track n. A track that is in says so where Add stood, at the
 *  width Add had (an unseen copy of the button holds it), so nothing moves under a second click there;
 *  Remove is in the ⋯ menu at the end of that place. compact (the bottom bar) leaves out Related tracks,
 *  the sign-in button, the key on Add and the Keys button, which belong on the Discover page */
function dcActsHtml(n, compact) {
  const tr = n && n.track, likes = dcLikes();
  // Keys: the whole list in a popover, also with nothing playing (the bar's own key line is cut in a narrow
  // window). Its face is a ? key cap, so it does not look like the page's Guide button (?) beside it
  const keys = compact ? '' : `<button class="btn btn-ghost btn-sm btn-icon" id="dc-keys" onclick="dcKeysPop(this, event)" aria-haspopup="dialog" aria-label="${esc(t('discover.bar.keysTitle'))}" title="${esc(t('discover.bar.keysTitle'))}"><kbd aria-hidden="true">?</kbd></button>`;
  if (!n) return (!SC.signed_in && !compact ? dcSignin() : '') + keys;
  const related = compact ? '' : `<button class="btn btn-sm dc-related" onclick="scPost('nav',{url:scRelated('${esc(n.url)}')})" title="${esc(t('discover.bar.relatedHint'))}" aria-label="${esc(t('discover.bar.related'))}">${icon('listMusic')}<span>${esc(t('discover.bar.related'))}</span></button>`;
  // the heart: like / unlike the playing track (not for a Likes library, where Add is the like)
  const heart = SC.signed_in && tr && !likes
    ? `<button class="btn btn-sm btn-icon dc-heart${n.liked ? ' on' : ''}" ${DC.busy ? 'disabled' : ''} onclick="this.blur();dcLike('${esc(n.url)}',${n.liked ? 'false' : 'true'})" title="${esc(t(n.liked ? 'discover.bar.likedHint' : 'discover.bar.likeHint'))}" aria-label="${esc(t(n.liked ? 'discover.bar.unlike' : 'discover.bar.like'))}" aria-keyshortcuts="${esc(kbText('dc.like'))}">${icon('heart')}</button>`
    : '';
  // the whole collection: nothing to add to
  if (!DATA.active) return `${related}${heart}${compact ? '' : dcGetHtml(n)}${compact || SC.signed_in ? '' : dcSignin()}${keys}`;
  if (!SC.signed_in) return `${related}${compact ? '' : dcSignin()}${keys}`;
  if (!dcCanSet()) return `${related}${heart}${keys}`;
  // Add's face; on the Discover page it ends in its key, from 1100 px up (discover.css)
  const addLabel = t(likes ? 'discover.bar.addLikes' : 'discover.bar.addPlaylist');
  const addFace = `${icon('plus')}${esc(addLabel)}${compact ? '' : kbKbd('dc.add')}`;
  // a track on the list you do not have yet: where to get it, before its state (the Discover page only)
  if (dcIn(n, likes)) return `${related}${heart}${compact || n.have ? '' : dcGetHtml(n)}<span class="dc-in"><span class="btn btn-sm btn-primary dc-ghost" aria-hidden="true">${addFace}</span>${
    dcInTag(likes)
    }<button class="btn btn-ghost btn-sm btn-icon" id="${compact ? 'pl-more' : 'dc-more'}" data-url="${esc(n.url)}" ${DC.busy ? 'disabled' : ''} onclick="dcMore(this, event)" aria-haspopup="menu" aria-label="${esc(t('common.more'))}" title="${esc(t('common.more'))}">${icon('more')}</button></span>${keys}`;
  const addHint = likes ? 'discover.bar.addHintLikes' : DATA.settings && DATA.settings.like_on_add ? 'discover.bar.addHintPlaylistLike' : 'discover.bar.addHintPlaylist';
  return `${related}${heart}<button class="btn btn-sm btn-primary" ${DC.busy || !tr ? 'disabled' : ''} onclick="this.blur();dcSet('${esc(n.url)}',true)" title="${esc(t(addHint))}" aria-label="${esc(addLabel)}" aria-keyshortcuts="A">${addFace}</button>${keys}`;
}
function dcBarHtml() {
  const likes = dcLikes();
  const nav = `<div class="dc-nav">
    <button class="btn btn-ghost btn-sm btn-icon" onclick="scPost('nav',{action:'back'})" title="${esc(t('common.back'))}">${icon('arrowLeft')}</button>
    <button class="btn btn-ghost btn-sm" onclick="scPost('nav',{action:'home'})" title="${esc(t('discover.bar.homeHint'))}">${icon('cloud')}${esc(t('discover.bar.home'))}</button>
    ${DATA.active && libSource() === 'soundcloud' ? `<button class="btn btn-ghost btn-sm" onclick="scPost('nav',{action:'playlist'})" title="${esc(t(likes ? 'common.openLikesSc' : 'discover.bar.openPlaylistHint'))}">${icon('listMusic')}${esc(t(likes ? 'discover.bar.navLikes' : 'discover.bar.navPlaylist'))}</button>` : ''}
  </div>`;
  const n = SC.now, tr = n && n.track;
  let now;
  if (!n) {
    now = `<div class="dc-text"><div class="dc-title muted">${esc(t('discover.bar.nothing'))}</div>${
      dcMsgHtml() || `<div class="dc-sub dc-keys">${th('discover.bar.pressPlay', { space: I18N.raw(kbKbd('dc.toggle')), keys: I18N.raw(dcKeysHtml()) })}</div>`}</div>`;
  } else {
    const title = tr ? tr.title : n.title, user = tr ? tr.user : n.artist;
    now = `<img class="dc-art" src="${esc(tr && tr.art ? tr.art.replace('-large', '-t120x120') : '')}" alt="" onerror="this.style.visibility='hidden'">
      <div class="dc-text">
        <div class="dc-title"><span title="${esc(title)}">${esc(title)}</span>${n.playing ? '<span class="dc-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : ''}</div>
        ${dcMsgHtml() || `<div class="dc-sub"><span class="dc-artist" title="${esc(user)}">${esc(user)}</span>${tr ? `<span>· ${fmtSecs(tr.dur)}</span>` : ''}${
          // said here only when the buttons don't say it (signed out, or a playlist the account can't change)
          n.in_playlist && !dcCanSet() ? dcInTag(likes) : ''}${n.have ? tag(t('discover.bar.have'), 'ok', 'check') : ''}</div>`}
      </div>`;
  }
  const acts = dcActsHtml(n, false);
  // the bar holds Free DL and Buy too (no playlist, or a track on the list you lack): Related tracks gives way
  const full = !DATA.active || !!(n && !n.have && dcCanSet() && dcIn(n, likes));
  const note = SC.captcha ? `<div class="dc-note">${icon('alert')}<span>${th('discover.bar.captcha')}</span></div>`
    : DATA.active && SC.signed_in && SC.can && !SC.can.ok ? `<div class="dc-note">${icon('alert')}<span>${esc(scCanWhy())}</span></div>` : '';
  return `<div class="dc-row${full ? ' dc-loose' : ''}">${nav}<div class="dc-now">${now}</div><div class="dc-acts">${acts}</div></div>${note}`;
}
/** what an action answered (dcToast), where the line under the title was: one line, whole in its tooltip,
 *  with its action (a removal's Undo) as a text button */
const dcMsgHtml = () => !DC.msg ? '' : `<div class="dc-sub dc-msgline${DC.msg.err ? ' err' : ''}" role="status">${icon(DC.msg.err ? 'alert' : 'checkCircle')}<span class="dc-msg-tx" title="${esc(DC.msg.text)}">${esc(DC.msg.text)}</span>${
  DC.msg.action ? `<button class="dc-msg-act" onclick="dcMsgAct()">${icon(DC.msg.action.icon || 'undo')}${esc(DC.msg.action.label)}</button>` : ''}</div>`;
/** the message's button: the message goes, then its action runs */
function dcMsgAct() {
  const a = DC.msg && DC.msg.action;
  clearTimeout(DC.msgTimer); DC.msg = null; dcRenderBar();
  if (a) a.onclick();
}
function dcRenderBar() {
  scBarRender();
  scCaptchaRender();
  const bar = $('#dc-bar'); if (!bar) return;
  const html = dcBarHtml();
  if (html === DC.html) return;   // nothing changed: keep hover / focus
  DC.html = html; dcKeep(() => { bar.innerHTML = html; });
}
const DC_POP_IDS = /^(dc-more|dc-keys|pl-more)$/;   // ⋯ and ? of the Discover bar, ⋯ of the bottom bar
/** redraw part of a bar (draw) without dropping what its ⋯ and ? buttons hold: the keyboard's focus and an
 *  open menu or popover, which goes on with the new button, or closes when that is gone or is another track's */
function dcKeep(draw) {
  const was = document.activeElement, id = was && DC_POP_IDS.test(was.id) ? was.id : '';
  draw();
  const now = id && !was.isConnected ? document.getElementById(id) : null;
  if (now) now.focus();
  const a = MENU && MENU._anchor;
  if (!a || !DC_POP_IDS.test(a.id)) return;
  if (a.isConnected) { if (!a.getClientRects().length) closeMenu(); return; }   // still there, unless its bar went away
  const b = document.getElementById(a.id);
  if (!b || b.dataset.url !== a.dataset.url) return closeMenu();
  MENU._anchor = b; b.setAttribute('aria-expanded', 'true');
}
/** ⋯ next to the state of a track that is in: Remove is here, and nowhere a click on Add could land */
function dcMore(anchor, ev) {
  if (ev && ev.detail > 1) return;   // the second click of a double click on Add, when the track is in by then
  const url = anchor.dataset.url;
  dcPopSetup(showMenu(anchor, [{ label: t(dcLikes() ? 'discover.bar.removeHintLikes' : 'discover.bar.removeHintPlaylist'), icon: 'xCircle', danger: true, onclick: () => dcSet(url, false) }],
    { align: 'right' }), ev, 'menu', t('common.more'));
}
/** ? at the end of the bar: every player key, one a line; they go on working while the list is open (dcOnPage) */
function dcKeysPop(anchor, ev) {
  const k = 'discover.bar.keysList.', title = t('discover.bar.keysTitle');
  const rows = [[['dc.toggle'], t(k + 'toggle')], [['dc.back', 'dc.fwd'], t(k + 'seek')], [['dc.next', 'dc.prev'], t(k + 'step')],
    // a Likes link: Add is the like, so both keys add
    ...(!DATA.active ? [[['dc.like'], t(k + 'like')]]
      : dcLikes() ? [[['dc.add', 'dc.like'], t('discover.bar.addLikes')], [['dc.remove'], t('discover.bar.removeHintLikes')]]
      : [[['dc.add'], t('discover.bar.addPlaylist')], [['dc.remove'], t('discover.bar.removeHintPlaylist')], [['dc.like'], t(k + 'like')]])];
  dcPopSetup(showPopover(anchor, `<div class="pop-title">${esc(title)}</div><dl class="dc-keys dc-keylist">${
    rows.filter(([ks]) => ks.some(kbGet)).map(([ks, what]) => `<dt>${ks.map(kbKbd).join('')}</dt><dd>${esc(what)}</dd>`).join('')}</dl>
    <button class="btn btn-sm btn-ghost dc-keys-edit" onclick="closeMenu();openShortcuts()">${icon('keyboard')}${esc(t('shortcuts.open'))}</button>`, { align: 'right', cls: 'dc-keys-pop' }), ev, 'dialog', title);
}
/** what a menu or popover of the bar (m, null when the click closed it) gets on top of showMenu / showPopover:
 *  its role and name, and a way in for the keyboard. A click blurs the button, so Space stays with the player;
 *  opened from the keyboard, the focus goes into it (Tab or ↓ reach its items) and back to the button on the way out */
function dcPopSetup(m, ev, role, label) {
  if (!m) return;
  m.setAttribute('role', role); m.setAttribute('aria-label', label);
  // opened with the mouse: the focus stays off the button, also when the menu closes (Space is the player's)
  if (ev && ev.detail) { m._mouse = true; return void m._anchor.blur(); }
  if (role === 'menu') return;   // a menu has the app's menu keys (app.js showMenu): its first item has the focus
  m.tabIndex = -1; m.focus();
  m.addEventListener('keydown', e => {
    const its = [...m.querySelectorAll('button:not(:disabled)')], i = its.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (its.length) its[e.key === 'ArrowDown' ? (i + 1) % its.length : (Math.max(i, 0) + its.length - 1) % its.length].focus();
    } else if (e.key === 'Escape' || (e.key === 'Tab' && (e.shiftKey ? i <= 0 : i === its.length - 1))) {
      e.preventDefault();
      const a = m._anchor;
      closeMenu();
      if (a.isConnected) a.focus();
    }
  });
}

/* ---------- the bottom bar: SoundCloud's player on every other page ----------
   The app's one player bar (#player, player.js) shows SoundCloud while it has a track (playing or
   paused) or one is starting and no file from disk is in the bar; not on Discover itself, where the
   big bar and SoundCloud's own player are. Close pauses it and hides the bar until the next play. */
const dcSameUrl = (a, b) => String(a || '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase() === String(b || '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
/** where SoundCloud's player is, in seconds: the last polled position, moved on while it plays */
function scPos() {
  const n = SC.now; if (!n) return { at: 0, of: 0 };
  const of = n.of > 0 ? n.of : (n.track && n.track.dur) || 0;
  let at = n.at > 0 ? n.at : 0;
  if (n.playing && DC.posAt) at += (Date.now() - DC.posAt) / 1000;
  return { at: of > 0 ? Math.min(at, of) : at, of };
}
/** what the player bar (player.js) shows for SoundCloud, null when it has nothing to show */
function scBarModel() {
  const n = SC.now;
  if (DC.loading) {
    // the app side says how the start went (SC.start); the track showing in SoundCloud's player is proof too.
    // A track whose link changed plays under another URL, so the URL alone must not keep the spinner up
    const st = SC.start && dcSameUrl(SC.start.url, DC.loading.url) ? SC.start.state : '';
    if (st === 'playing' || (n && dcSameUrl(n.url, DC.loading.url))) DC.loading = null;
    else if (SC.captcha) { DC.loading = null; toast(scCaptchaMsg(), true); }   // the start itself ran into the bot check
    else if (st === 'gone') { DC.loading = null; toast(t('discover.toast.gone'), true); }
    else if (st === 'failed' || Date.now() - DC.loading.at > 25000) { DC.loading = null; toast(t('discover.toast.notStarted'), true); }
  }
  if (n && n.playing) DC.dismissed = false;
  const file = typeof PLAYER !== 'undefined' && !!PLAYER.path;
  const show = scOn() && !file && !(PAGE === 'discover' && DC.active) && !document.body.classList.contains('onboarding') && !!(DC.loading || (n && !DC.dismissed));
  DC.barOn = show;
  if (!show) return null;
  const tr = n && n.track, ld = DC.loading;
  const meta = ld && !(n && dcSameUrl(n.url, ld.url)) ? (ld.meta || {}) : null;   // what the list knew while SoundCloud loads the track
  const artist = meta ? meta.artist || '' : tr ? tr.user : n.artist;
  const pos = meta ? { at: 0, of: 0 } : scPos();
  return {
    src: 'sc', loading: !!meta, playing: !meta && !!n.playing, at: pos.at, of: pos.of,
    title: meta ? meta.title || t('common.starting') : tr ? tr.title : n.title,
    art: meta ? meta.art || '' : tr && tr.art ? tr.art.replace('-large', '-t120x120') : '',
    // "in the playlist" stands among the buttons, where Add was; only an account that has no Add reads it here
    sub: meta ? th('discover.bottom.startingOn') : `${esc(artist)}${n.in_playlist && !dcCanSet() ? ' · ' + esc(t(dcLikes() ? 'discover.bar.inLikes' : 'discover.bar.inPlaylist')) : ''}`,
    acts: dcActsHtml(meta ? null : n, true)
      + `<button class="btn btn-ghost btn-sm btn-icon" onclick="go('discover')" title="${esc(t('discover.bottom.openHint'))}" aria-label="${esc(t('common.openOnDiscover'))}">${icon('cloud')}</button>`,
  };
}
function scBarRender() {
  if (typeof plRender === 'function') dcKeep(plRender);
  scMarkRows();
  clearTimeout(DC.markSoon); DC.markSoon = setTimeout(scMarkRows, 0);   // a list drawn right after this (render()) gets its mark too
}

/* ---------- the list a track was started from ----------
   A track started from a cover belongs to the list on screen: its row is marked, and next /
   previous (N, P, the bar's buttons) go to the row below / above it, as the list shows them now.
   When that track is no longer on the page, the keys are SoundCloud's own next / previous again. */
const scRowArts = () => [...document.querySelectorAll('#page-body .art[data-url]')].filter(a => a.dataset.url && a.offsetParent !== null);
/** the SoundCloud track the bar has now: the one starting, else the one playing or paused there */
const scBarUrl = () => DC.loading ? DC.loading.url : SC.now && !DC.dismissed ? SC.now.url : '';
/** the bottom bar is really on screen: Track analysis hides it (keys.css), and a key that changes the playlist must not act there unseen */
const scBarSeen = () => { const el = document.querySelector('#player'); return !!el && el.getClientRects().length > 0; };
function scMarkRows() {
  const cur = scOn() && !(typeof PLAYER !== 'undefined' && PLAYER.path) ? scBarUrl() : '';
  document.querySelectorAll('.art[data-url]').forEach(a => {
    const row = a.closest('.tr'); if (!row) return;
    row.classList.toggle('sc-now', !!cur && dcSameUrl(a.dataset.url, cur));
  });
}
/** next (1) or previous (-1) track of the list on screen; false when the list has no say */
function scListStep(dir) {
  if (!scOn() || (PAGE === 'discover' && DC.active) || (typeof PLAYER !== 'undefined' && PLAYER.path)) return false;
  const arts = scRowArts(); if (!arts.length) return false;
  const at = url => url ? arts.findIndex(a => dcSameUrl(a.dataset.url, url)) : -1;
  let i = at(scBarUrl());
  if (i < 0) i = at(DC.listLast);   // SoundCloud moved on by itself: the list goes on from the last track it started
  if (i < 0) return false;
  let j = i + dir;
  while (arts[j] && dcSameUrl(arts[j].dataset.url, arts[i].dataset.url)) j += dir;
  const a = arts[j];
  if (!a) { toast(t(dir > 0 ? 'discover.toast.listEnd' : 'discover.toast.listStart')); return true; }
  scPlayBg(a.dataset.url, { title: a.dataset.title, artist: a.dataset.artist, art: a.dataset.art });
  (a.closest('.tr') || a).scrollIntoView({ block: 'nearest' });
  return true;
}
/** next / previous, from a key or the bar: the list on screen first, SoundCloud's own queue otherwise */
function dcStep(dir) { if (!scListStep(dir)) dcPlayer(dir > 0 ? 'next' : 'prev'); }
/** a file from disk starts playing: SoundCloud pauses (a track still starting is called off) and
 *  leaves the bar to the file, until it is played again */
function scYield() {
  if (!scOn()) return;
  const had = !!(SC.now || DC.loading);
  DC.loading = null; DC.dismissed = true;
  DC.barOn = false;   // the bar is the file's now: Discover's keys (Remove, Add, Like) must not act on the SoundCloud track behind it
  DC.epoch = (DC.epoch || 0) + 1;   // a status asked for before this says nothing about now
  if (SC.now) SC.now = { ...SC.now, playing: false };
  if (had) scPost('player', { action: 'pause' }).catch(() => {});
}
/** jump to a position (seconds) in the track SoundCloud is playing: the seek line of the bar */
function scSeekTo(secs) {
  if (!SC.now) return;
  const of = scPos().of, to = Math.max(0, of > 0 ? Math.min(of, secs) : secs);
  DC.epoch = (DC.epoch || 0) + 1;   // a status on its way still has the old position
  SC.now = { ...SC.now, at: to }; DC.posAt = Date.now();
  scPost('player', { action: 'seekto', n: to }).catch(() => {});
  clearTimeout(DC.pollSoon); DC.pollSoon = setTimeout(dcPoll, 700);
}
function scBarClose() {
  DC.dismissed = true; DC.loading = null;
  DC.epoch = (DC.epoch || 0) + 1;   // a Remove being checked must not go through once the bar is closed (dcRemoveLive)
  if (SC.now && SC.now.playing) dcPlayer('toggle');
  scBarRender();
}
/** start a track on SoundCloud without leaving the page you are on (the cover, Play in a row menu) */
function scPlayBg(url, meta) {
  if (typeof bcpClose === 'function') bcpClose();   // Bandcamp's player goes (pages/proposals.js)
  if (SC.captcha) return toast(scCaptchaMsg(), true);   // it would never start: the check comes first
  DC.dismissed = false;
  DC.loading = { url, meta: meta || null, at: Date.now() };
  DC.listLast = url;
  DC.epoch = (DC.epoch || 0) + 1; SC.start = null;   // a status asked for before this click says nothing about this track
  if (typeof PLAYER !== 'undefined' && PLAYER.path) stopPlayer();   // one thing plays at a time, in one bar
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // Space goes to the player, not the cover
  scPost('nav', { url, play: true }).then(r => {
    if (r && r.error) { DC.loading = null; toast(errText(r), true); scBarRender(); }   // the bot check came up meanwhile
    dcPoll();
  }, e => toast(t('discover.toast.unreachable', { msg: errText(e) }), true));
  scBarRender();
  dcTicker();
  clearTimeout(DC.pollSoon); DC.pollSoon = setTimeout(dcPoll, 600);
}

/* ---------- keys ----------
   One layout for both places the focus can be: the app's page (listener below) and the SoundCloud
   page, where a listener the Electron side injects reports the same keys to dcKey() (SC_KEYS_JS in
   src/main.ts lists them too). Space and the arrows here yield to a file from disk when that is what the bar is playing. */
const kbd = k => `<kbd>${k}</kbd>`;
const dcKeysHtml = () => th(DATA.active ? 'discover.bar.keys' : 'discover.bar.keysNoAdd');
/** the action of a key combo (shortcuts.js: dc.toggle … dc.like), '' when none */
const dcKeyAction = combo => kbFindCombo(combo, 'dc.').slice(3);
// a menu or dialog over the page takes the keys away; the Keys popover does not, so a key can be tried from its list
const dcOnPage = () => PAGE === 'discover' && DC.active && (!DC.covered || !!(MENU && MENU.classList.contains('dc-keys-pop')));
/** a player key, wherever it was pressed (the Discover page, the SoundCloud page, or any page
 *  while the bottom bar is up); true when it was one of ours */
function dcKey(combo, repeat = false) {
  if (combo === kbPhys('Mod+KeyZ')) return dcUndoKey(repeat);   // this computer's undo key, forwarded from the SoundCloud page
  if (!dcOnPage() && !DC.barOn) return false;
  const act = dcKeyAction(combo); if (!act) return false;
  if ((act === 'add' || act === 'remove') && !DATA.active) return false;   // no playlist to add to or remove from
  if (act === 'remove' && !dcOnPage() && !scBarSeen()) return false;   // the bar is hidden (Track analysis): the key is not ours there
  // a held key is one press, and the key is still ours: releasing Shift while A is held must not run Add
  if (repeat && /^(add|remove|like)$/.test(act)) return true;
  const n = SC.now, tr = n && n.track;
  const likes = !!(DATA.active && SC.can && SC.can.likes);
  const needTrack = () => {
    // a clicked cover is still starting: the bar shows that track (and no buttons), so the key must not act on the one still
    // playing; said on any page (toast hands it to the Discover bar there)
    if (DC.loading && !(n && dcSameUrl(n.url, DC.loading.url))) return toast(t('discover.toast.lookingUp'), true), false;
    if (!n) return dcSay(t('discover.toast.nothingPlaying'), true), false;
    if (!SC.signed_in) return dcSay(t(act === 'add' ? 'discover.toast.signInToAdd'
      : act === 'remove' ? 'discover.toast.signInToRemove' : 'discover.toast.signInToLike'), true), false;
    if (!tr) return dcSay(t('discover.toast.lookingUp'), true), false;
    return true;
  };
  switch (act) {
    case 'toggle': dcPlayer('toggle'); break;
    case 'next': dcStep(1); break;
    case 'prev': dcStep(-1); break;
    case 'back': dcPlayer('seek', -10); break;
    case 'fwd': dcPlayer('seek', 10); break;
    case 'add':
      if (!needTrack()) break;
      if (SC.can && !SC.can.ok) { dcSay(scCanWhy() || t('discover.toast.cantAdd'), true); break; }
      if (dcIn(n, likes)) { dcSay(t(likes ? 'discover.toast.alreadyLikes' : 'discover.toast.alreadyPlaylist')); break; }
      dcSet(n.url, true);
      break;
    case 'remove':
      if (!needTrack()) break;
      if (SC.can && !SC.can.ok) { toast(scCanWhy() || t('discover.toast.cantRemove'), true); break; }
      // on a Likes library DJ HQ's list may be behind the account: the server says whether the track is liked
      if (!n.in_playlist && !likes) { toast(t('discover.toast.notInPlaylist')); break; }
      dcRemoveLive(n.url);
      break;
    case 'like':
      if (!needTrack()) break;
      if (likes) { if (dcIn(n, likes)) dcSay(t('discover.toast.alreadyLikes')); else dcSet(n.url, true); break; }   // a Likes library: Add is the like
      dcLike(n.url, !n.liked);
      break;
  }
  return true;
}
/** drive SoundCloud's player bar (toggle | next | prev | seek n); one request at a time, held keys repeat */
async function dcPlayer(action, n) {
  if (DC.keyBusy) return;
  DC.keyBusy = true;
  // next, previous and a seek past the end change the track: a Remove being checked must not go through (dcRemoveLive)
  if (action !== 'toggle') { DC.stepping = true; DC.epoch = (DC.epoch || 0) + 1; }
  try {
    const r = await scPost('player', { action, n });
    if (r && r.ok && r.at != null && SC.now) { SC.now = { ...SC.now, at: r.at }; DC.posAt = Date.now(); scBarRender(); }   // a jump shows on the seek line at once
    if (r && r.ok === false) dcSay(t(action === 'toggle' ? 'discover.toast.nothingToPlay' : 'discover.toast.nothingPlaying'), true);
  } catch {}
  DC.keyBusy = false; DC.stepping = false;
  clearTimeout(DC.pollSoon); DC.pollSoon = setTimeout(dcPoll, 400);   // the bar follows the change without waiting for the next poll
}
document.addEventListener('keydown', e => {
  if ((!dcOnPage() && !DC.barOn) || (typeof TOUR !== 'undefined' && TOUR)) return;
  if (e.isComposing || document.querySelector('.overlay')) return;
  const el = document.activeElement, tag = el ? el.tagName : '';
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (el && el.isContentEditable)) return;
  if (typeof sbDeckOwnsKey === 'function' && sbDeckOwnsKey(e)) return;   // the keys the Set builder's two decks use (pages/setdeck.js)
  if (typeof rblTreeOwnsKey === 'function' && rblTreeOwnsKey(e)) return;   // the keys the rekordbox page's tree uses (pages/rblib.js)
  if (kbWaveArrow(e)) return;   // a focused transition waveform's own arrows (shortcuts.js)
  let combo = kbCombo(e);   // this computer's keys, as kbKey makes an action's (shortcuts.js)
  // SoundCloud's own previous / next (Shift+← →, fixed), for the same hands
  if (!dcKeyAction(combo) && (combo === 'Shift+ArrowLeft' || combo === 'Shift+ArrowRight')) combo = kbKey(combo === 'Shift+ArrowLeft' ? 'dc.prev' : 'dc.next');
  const act = dcKeyAction(combo);
  if (!act) return;
  // the bar is hidden (Track analysis): Remove leaves the key to that page, unstopped
  if (act === 'remove' && !dcOnPage() && !scBarSeen()) return;
  // a file in the bar at the bottom keeps the keys the two players share (Space, ← →) while SoundCloud is not the one playing (player.js)
  if (/^(toggle|back|fwd)$/.test(act) && combo === kbKey('player.' + act) && typeof PLAYER !== 'undefined' && PLAYER.path && !(SC.now && SC.now.playing)) return;
  e.preventDefault(); e.stopPropagation();   // ahead of the file player's keys (player.js) and the page scroll
  dcKey(combo, e.repeat);
}, true);
// the system's undo key (kbUndo: Cmd+Z on a Mac, Ctrl+Z elsewhere; reserved, never a shortcut of its own) undoes the last
// removal; with nothing to undo, typed in a field, or taken by a shortcut above (another layout's Z), it is left alone
document.addEventListener('keydown', e => {
  if (!kbUndo(e) || e.defaultPrevented || (typeof TOUR !== 'undefined' && TOUR)) return;
  if (e.isComposing || document.querySelector('.overlay')) return;
  const el = document.activeElement, tag = el ? el.tagName : '';
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (el && el.isContentEditable)) return;
  if (dcUndoKey(e.repeat)) { e.preventDefault(); e.stopPropagation(); }
}, true);

/* ---------- the native view ---------- */
function dcRect() {
  const f = $('#dc-frame'); if (!f) return null;
  const r = f.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}
function dcShow() {
  if (!scOn() || !DC.active || DC.covered || (typeof TOUR !== 'undefined' && TOUR) || PAGE !== 'discover') return;
  const r = dcRect(); if (!r || r.width < 50 || r.height < 50) return;
  const p = DC.pending; DC.pending = null;   // a page another part of the app asked for (dcOpen)
  scPost('show', p ? { ...r, url: p.url, play: p.play } : r).catch(() => {});
}
/** (with SoundCloud turned off, as another computer's setting can do under an open page, nothing is sent: no view is up) */
function dcHide() { if (scOn()) scPost('hide').catch(() => {}); }
function dcMount() {
  const body = $('#page-body'); if (body) body.classList.add('dc-host');
  DC.active = true; DC.html = '';
  dcRenderBar();
  if (DC.ro) DC.ro.disconnect();
  const f = $('#dc-frame');
  if (f && typeof ResizeObserver !== 'undefined') { DC.ro = new ResizeObserver(() => dcShow()); DC.ro.observe(f); }
  dcTicker(); dcPoll();
  // covered is what really lies over the view now: a menu closed after the page was left (go() closes it on the
  // new page) must not keep the SoundCloud page hidden when Discover comes back
  DC.covered = !!(MENU || (typeof GUIDE !== 'undefined' && GUIDE) || document.querySelector('.overlay'));
  dcShow();
}
function dcUnmount() {
  DC.active = false;
  if (DC.ro) { DC.ro.disconnect(); DC.ro = null; }
  const body = $('#page-body'); if (body) body.classList.remove('dc-host');
  dcHide();
  scBarRender();   // the track keeps playing: the bottom bar takes over
}
/** one timer for the whole app: polls SoundCloud's status every 1.5 s on Discover and while a
 *  track starts, every 3 s while the bottom bar is up, and not at all when nothing is playing */
function dcTicker() {
  if (DC.ticker || !scOn()) return;
  DC.ticker = setInterval(() => {
    DC.ticks++;
    if (DC.active || DC.loading) return dcPoll();
    if ((SC.captcha || (SC.now && (SC.now.playing || !DC.dismissed))) && DC.ticks % 2 === 0) return dcPoll();
    // the view exists (a track was played, Discover was open): a bot check that comes up there while
    // nothing plays is noticed too, every 15 s; without a view there is nothing to look at
    if (SC.url && DC.ticks % 10 === 0) dcPoll();
  }, 1500);
}

/* ---------- SoundCloud's bot check ----------
   While a captcha is up in the view, nothing that goes through it works (playing from a list,
   Add, the heart): a note on top of every page but Discover, where the check itself shows, sends
   you there first. It goes away by itself with the next status once the check is solved. */
const scCaptchaMsg = () => t('err.sc_captcha');
function scCaptchaRender() {
  const body = $('#page-body'); if (!body) return;
  let el = document.getElementById('sc-captcha');
  const want = !!(scOn() && SC.captcha) && PAGE !== 'discover' && !!(DATA && DATA.ready) && !(typeof TOUR !== 'undefined' && TOUR);
  if (!want) { if (el) el.remove(); return; }
  if (el && body.firstElementChild === el && el.lang === I18N.lang) return;
  if (el) el.remove();
  const box = document.createElement('div');
  box.innerHTML = noteHtml(th('discover.captcha.note'),
    `<button class="btn btn-sm btn-primary" onclick="go('discover')" title="${esc(t('discover.captcha.openHint'))}">${icon('cloud')}${esc(t('discover.captcha.open'))}</button>`, 'amber', 'alert');
  el = box.firstElementChild; el.id = 'sc-captcha'; el.lang = I18N.lang;
  body.prepend(el);
}
window.addEventListener('resize', () => dcShow());

/* ---------- status + actions ---------- */
async function dcPoll() {
  if (!scOn()) return;
  dcTicker();
  const epoch = DC.epoch || 0, out = DC.outGen || 0, seq = DC.pollSeq = (DC.pollSeq || 0) + 1;
  try {
    // the app's start (no status taken, nothing waiting for one on screen) waits for the account: a session renewal
    // can take longer than a poll does
    const s = await scPost('status', !SC.available && !DC.active && !DC.loading ? { wait: true } : undefined);
    // answers can overtake each other: only the newest one asked for counts, none from before the last play,
    // and none asked for before a confirmed sign-out (it would bring the account back); a status that says
    // nothing clear about the session changes only what the player has
    if (epoch === (DC.epoch || 0) && out === (DC.outGen || 0)) {
      if (scStatusOk(s)) scTake(s, seq);
      else if (scPlayerOk(s)) scTakePlayer(s, seq);
    }
  } catch {}
  dcRenderBar();
}
/** the player's part of status number seq goes into SC, unless a newer one was taken already; the account
 *  (available, signed_in, me, can) stays as it was */
function scTakePlayer(s, seq) {
  if (seq < (DC.pollDone || 0)) return;
  DC.pollDone = seq; DC.posAt = Date.now();
  SC = { ...SC, now: s.now, url: s.url, start: s.start, captcha: s.captcha };
}
/** a status read as number seq becomes SC, unless a newer one was taken already; true when it was taken.
 *  Signed in or out, or as someone else: the likes of the other account go, and the pages that show the
 *  account draw again (Discover only its heading, so the SoundCloud view under it is not reset) */
function scTake(s, seq) {
  if (seq < (DC.pollDone || 0)) return false;
  const changed = scWho(SC) !== scWho(s);
  DC.pollDone = seq; SC = s; DC.posAt = Date.now();
  if (!changed) return true;
  if (DC.undo) dcUndoDrop();   // a removal made as the account before is not undone as this one
  if (typeof lkForget === 'function') lkForget();
  if (!s.signed_in && SC_OUT) SC_OUT = null;   // the sign-out did happen
  if (PAGE === 'discover') { const sub = document.querySelector('#ph-title .sub'); if (sub) sub.innerHTML = PAGES.discover.sub(); }
  else { render(); if (PAGE === 'likes' && typeof loadLikes === 'function') loadLikes(); }
  return true;
}
/** the playlist an action means: the active one's id and its SoundCloud link */
const dcTarget = () => ({ lib: DATA.active, link: ((DATA.libraries || []).find(l => l.id === DATA.active) || {}).url || '' });
/** add (true) or remove (false) a track by URL from the Discover bar. meant (dcTarget): the playlist the action
 *  was meant for; the server refuses the write when another one is active or its link changed by then.
 *  o.playing: the track the key was pressed on (the server writes nothing once SoundCloud's player has another);
 *  o.undo: this add puts back a removal (DC.undo), at its old place and without a like.
 *  A removal offers Undo in its toast and on the system's undo key (dcUndoRemove), and so does an Undo that failed;
 *  any other write drops that offer */
async function dcSet(url, add, meant, o = {}) {
  if (DC.busy || !DATA.active) return;
  const undo = o.undo || null, target = meant || dcTarget();
  const likesLib = () => !!(SC.can && SC.can.likes);
  const body = { url, ...meant };
  if (o.playing) body.playing = o.playing;
  if (undo) { body.like = false; if (typeof undo.at === 'number') body.at = undo.at; if (typeof undo.back === 'number') body.undo = undo.back; }
  DC.busy = true; dcRenderBar();
  try {
    DATA = await api('/api/sc/' + (add ? 'add' : 'remove'), body);
    const r = DATA.sc_result || {};
    // only the last removal can be undone, and only while nothing else was written since (a no-op writes nothing)
    if (undo || !r.unchanged) dcUndoDrop();
    DC.epoch = (DC.epoch || 0) + 1;   // a status asked for before this still has the old membership
    if (SC.now && SC.now.url === url) { SC.now.in_playlist = add; if (likesLib()) SC.now.liked = add; else if (r.liked) SC.now.liked = true; }
    DC.busy = false;
    if (typeof inboxChanged === 'function') inboxChanged();   // Downloads: a track in the playlist or not is matched or not (app.js)
    const redraw = !add || !!undo;   // the list changed under a page that shows it
    // the Your Likes page reloads when shown; after a removal or its undo a likes read still out is old too and writes
    // nothing. On the page itself the row changes in place meanwhile (an add too), so the list keeps its rows and its place
    const onLikes = PAGE === 'likes' && typeof lkChanged === 'function';
    if (onLikes) lkChanged(url, add);
    else if (redraw && typeof lkForget === 'function') lkForget();
    else if (typeof LIKES !== 'undefined' && LIKES) LIKES = null;
    // counts changed: Discover keeps its page so the view keeps playing; after a removal, its undo or an add on Your
    // Likes the page redraws from the returned view
    if ((redraw || onLikes) && PAGE !== 'discover') {
      render();
      // it draws from its own snapshot, not from the view
      if (PAGE === 'likes' && typeof loadLikes === 'function') loadLikes({ quiet: typeof lkList === 'function' && !!lkList() });
    } else renderSidebar();
    // so does Collection: read it again when it is shown, or when a read from before the removal is still out
    if (redraw && typeof loadCollection === 'function' && (PAGE === 'collection' || COLL_BUSY)) loadCollection({ quiet: true });
    if (undo && r.unchanged) toast(t(likesLib() ? 'discover.toast.alreadyLikes' : 'discover.toast.alreadyPlaylist'));   // put back meanwhile, where it is
    else if (undo) toast(dcTitled(r, 'discover.toast.restored', 'discover.toast.restoredTrack'));
    else if (add && r.like_error) dcSay(dcTitled(r, 'discover.toast.likeFailed', 'discover.toast.likeFailedTrack', { msg: errText({ code: r.like_error_code, vars: r.like_error_vars, text: r.like_error }) }), true, 0,
      onLikes && !r.unchanged ? dcAddedUndo(url, target) : undefined);
    else if (add && onLikes && !r.unchanged) toast(dcAddedText(r, target), false, 0, dcAddedUndo(url, target));
    else if (add && r.liked) dcSay(dcTitled(r, 'discover.toast.addedLiked', 'discover.toast.addedLikedTrack'));
    else if (add && r.unchanged) dcSay(t(likesLib() ? 'discover.toast.alreadyLikes' : 'discover.toast.alreadyPlaylist'));
    else if (add) dcSay(dcTitled(r, 'discover.toast.added', 'discover.toast.addedTrack'));
    else if (r.unchanged) toast(t(likesLib() ? 'discover.toast.notInLikes' : 'discover.toast.notInPlaylist'));   // nothing was there to remove: no Undo
    else if (r.unsure) toast(dcTitled(r, 'discover.toast.removed', 'discover.toast.removedTrack'));   // an Undo could like a track that never was
    else dcUndoOffer({ id: ++DC.undoSeq, url, meant: target, at: r.at, back: r.undo, who: scWho(), title: r.title },
      dcTitled(r, 'discover.toast.removed', 'discover.toast.removedTrack'));
  } catch (e) {
    DC.busy = false;
    // the playlist was switched or relinked before the write: nothing was written; SoundCloud's player has another
    // track by now: nothing was removed, a new press says what is meant
    const text = e.code === 'library_changed' ? t(undo ? 'discover.toast.undoPlaylistChanged' : !add ? 'discover.toast.removePlaylistChanged' : 'discover.toast.removeRecheck')
      : e.code === 'track_changed' ? t('discover.toast.removeRecheck')
      : undo ? t('common.undoFailed', { msg: errText(e) })
      : t(add ? 'discover.toast.addFailed' : 'discover.toast.removeFailed', { msg: errText(e) });
    // an Undo that failed is offered again (the server kept what it puts back), unless a write or another account
    // ended it meanwhile, or the playlist it was meant for is not the active one
    if (undo && DC.undo === undo && undo.who === scWho() && e.code !== 'library_changed') dcUndoOffer(undo, text, true);
    else {
      if (undo && DC.undo === undo) dcUndoDrop();
      dcSay(text, true);
    }
    dcPoll();   // a bot check behind it shows at once
  }
  dcRenderBar();
}
/** remove a track from the active playlist (or Likes) from a list: Your Likes' button and a row's ⋯ menu. meant
 *  (dcTarget): the playlist the button or menu was shown for. An account that can't change it gets the track's page */
function scRemoveUrl(url, meant = dcTarget()) {
  if (!scCan()) return dcOpen(url);
  if (DC.busy || DC.removeCheck) return void toast(t('discover.toast.busy'), true);
  dcSet(url, false, meant);
}
/** offer to undo the removal u for DC_UNDO_MS from now, with text as its message. The button undoes this removal only,
 *  never a later one; on Discover the native view would cover the toast and its button: the bar's line says it, Undo
 *  included */
function dcUndoOffer(u, text, isErr) {
  u.going = false; u.until = Date.now() + DC_UNDO_MS;
  DC.undo = u;
  dcUndoTell();
  const act = { label: t('common.undo'), onclick: () => dcUndoRemove(u.id), undoId: u.id };
  if (!dcToast(text, !!isErr, DC_UNDO_MS, act)) {
    toast(text, !!isErr, DC_UNDO_MS, act);
    const btn = typeof document !== 'undefined' && document.querySelector ? document.querySelector('#toast .toast-act') : null;
    DC.undoBtn = btn ? { id: u.id, btn, err: !!isErr } : null;
  }
}
/** put the last removal back (its toast's or bar line's Undo, the system's undo key): at its old place, not liked.
 *  True when the offer was taken (or kept because a write is still under way). A removal made as another account,
 *  or longer than DC_UNDO_MS ago, is not undone, and no longer offered */
function dcUndoRemove(id) {
  if (!DC.undo || (id !== undefined && DC.undo.id !== id)) return false;   // a button of an earlier removal undoes nothing
  if (DC.undo.going) { toast(t('discover.toast.busy'), true); return true; }
  if (Date.now() >= DC.undo.until || DC.undo.who !== scWho()) { dcUndoDrop(); return false; }
  if (DC.busy || DC.removeCheck) { toast(t('discover.toast.busy'), true); return true; }   // the offer stays for a new try
  const u = DC.undo;
  u.going = true; dcUndoHide();   // the offer stays until the answer: a failure offers it again
  dcSet(u.url, true, u.meant, { undo: u });
  return true;
}
/** the system's undo key, on the app's page or forwarded from the SoundCloud page: true when it was ours.
 *  A held key does nothing */
function dcUndoKey(repeat) {
  if (repeat || !DC.undo) return false;
  return dcUndoRemove();
}
/** the SoundCloud page takes the system's undo key only while a removal can be undone: it is told until when (0: no
 *  longer). One message at a time, each with what holds when it goes, so the last one heard is always right */
function dcUndoTell() {
  DC.undoTold = (DC.undoTold || Promise.resolve()).then(() => scPost('undokey', { until: DC.undo ? DC.undo.until : 0 })).catch(() => {});
}
/** the removal can no longer be undone (undone, another SoundCloud write, another account): the offer goes, and its
 *  button with it */
function dcUndoDrop() {
  if (DC.undo) { DC.undo = null; dcUndoTell(); }
  dcUndoHide();
}
/** the offer's button goes, in the bar's line and in the global toast (that one still shows only while nothing
 *  replaced it). A toast that says why an Undo failed stays without its button; the removal's own goes whole */
function dcUndoHide() {
  if (DC.msg && DC.msg.action && DC.msg.action.undoId) { DC.msg = { ...DC.msg, action: null }; dcRenderBar(); }
  const b = DC.undoBtn; DC.undoBtn = null;
  if (!b || !b.btn || !b.btn.isConnected) return;
  if (b.err) { b.btn.remove(); return; }
  const el = b.btn.closest('#toast'); if (el) toastHide(el);
}
/** the remove key: SoundCloud's player is asked which track it has now; only when that is still the one the bar
 *  shows does it go (after Next the bar can be a poll behind), otherwise the bar catches up and the key waits for a new press.
 *  The answer takes a moment, so the playlist and the bar must also still be those of the key press */
async function dcRemoveLive(url) {
  if (DC.busy || DC.removeCheck) { toast(t('discover.toast.busy'), true); return; }
  DC.removeCheck = true;
  // a file, another track or a player step moves the epoch on; a step still on its way may not show in the answer
  const meant = dcTarget(), epoch = DC.epoch || 0, stepping = DC.stepping;
  let s = null;
  try { s = await scPost('status'); } catch {}
  DC.removeCheck = false;
  const live = scStatusOk(s) && s.now && s.now.url;
  const now = dcTarget();
  // another playlist picked, or its link changed, meanwhile: a new press would act on that one, so say so
  if (now.lib !== meant.lib || now.link !== meant.link) { toast(t('discover.toast.removePlaylistChanged'), true); dcPoll(); return; }
  // another write (a Like, an Add) started while SoundCloud was asked: the removal can't go now, and says so
  if (DC.busy) { toast(t('discover.toast.busy'), true); return; }
  // the fresh answer must have the track resolved (a repaired link whose badge names another track has none)
  if (live && s.now.track && dcSameUrl(live, url) && SC.now && dcSameUrl(SC.now.url, url) && !stepping && (DC.epoch || 0) === epoch
      && (dcOnPage() || (DC.barOn && scBarSeen()))) {
    // the fresh status says it is not in the playlist (any more): nothing to remove, and no Removed. Not so on a Likes
    // library, where that is DJ HQ's list only (see dcKey)
    if (s.now.in_playlist === false && !(SC.can && SC.can.likes)) { toast(t('discover.toast.notInPlaylist')); return; }
    return dcSet(url, false, meant, { playing: url });
  }
  toast(t('discover.toast.removeRecheck'), true);
  dcPoll();
}
/** like (true) or unlike (false) the track in the Discover bar */
async function dcLike(url, on) {
  if (DC.busy) return;
  DC.busy = true; dcRenderBar();
  try {
    DATA = await api('/api/sc/like', { url, on });
    dcUndoDrop();   // another write: the last removal can no longer be undone
    DC.epoch = (DC.epoch || 0) + 1;   // as in dcSet
    const r = DATA.sc_like || {};
    if (SC.now && SC.now.url === url) { SC.now.liked = on; if (r.id && SC.can && SC.can.likes) SC.now.in_playlist = on; }
    DC.busy = false;
    // on Your Likes the list stays and is read again behind it (a read still out is older than this like)
    if (PAGE === 'likes' && typeof lkList === 'function' && lkList()) { LK_BUSY = null; loadLikes({ quiet: true }); }
    else if (typeof LIKES !== 'undefined' && LIKES) LIKES = null;
    renderSidebar();
    dcSay(on ? dcTitled(r, 'discover.toast.liked', 'discover.toast.likedTrack') : dcTitled(r, 'discover.toast.unliked', 'discover.toast.unlikedTrack'));
  } catch (e) {
    DC.busy = false;
    dcSay(t(on ? 'discover.toast.likeErr' : 'discover.toast.unlikeErr', { msg: errText(e) }), true);
    dcPoll();
  }
  dcRenderBar();
}
/** one-click add from other pages (Not in playlist); falls back to opening SoundCloud */
async function scAddUrl(url) {
  if (!scCan()) { dcOpen(url); return { ok: false }; }
  const meant = dcTarget();
  try {
    DATA = await api('/api/sc/add', { url });
    const r = DATA.sc_result || {};
    if (!r.unchanged) dcUndoDrop();   // as in dcLike; an add that changed nothing leaves the last removal undoable
    render();
    if (r.unchanged) toast(t(SC.can && SC.can.likes ? 'discover.toast.alreadyLikes' : 'discover.toast.alreadyPlaylist'));
    else if (PAGE === 'likes') toast(dcAddedText(r, meant), false, 0, dcAddedUndo(url, meant));
    else toast(dcTitled(r, 'discover.toast.addedTo', 'discover.toast.addedToTrack'));
    return { ok: true, unchanged: !!r.unchanged };
  } catch (e) { toast(t('discover.toast.addFailed', { msg: errText(e) }), true); dcPoll(); return { ok: false }; }
}
/** an Add made on Your Likes is said with the playlist's name and can be taken back */
const dcAddedText = (r, meant) => dcTitled(r, 'likes.added', 'likes.addedTrack', { playlist: ((DATA.libraries || []).find(l => l.id === meant.lib) || {}).name || '' });
const dcAddedUndo = (url, meant) => ({ label: t('common.undo'), onclick: () => scRemoveUrl(url, meant) });
/** open a SoundCloud URL on Discover; with play, the track on it starts playing right where you
 *  are (the bottom bar shows it; meta = {title, artist, art} from the list, for the bar while it loads) */
function dcOpen(url, play, meta) {
  if (!scOn()) return window.open(url, '_blank', 'noopener');
  if (PAGE === 'discover' && DC.active) return void scPost('nav', { url, play: !!play }).catch(() => {});
  if (play) return scPlayBg(url, meta);
  DC.pending = { url, play: false };   // the view is (re)attached by dcShow, which passes the page along
  go('discover');
}
/** Settings → "Open SoundCloud links": on Discover (the default in the desktop app) or in the browser */
const scInApp = () => scOn() && !(DATA && DATA.settings && DATA.settings.sc_open === 'browser');
/** the small button next to a title that does the opposite of the cover: open in the browser
 *  when covers play on Discover, play on Discover when covers go to the browser (desktop app only) */
function titleLink(url) {
  if (!scOn()) return '';
  return scInApp()
    ? `<button class="tl" onclick="window.open('${esc(url)}','_blank','noopener')" title="${esc(t('common.openInBrowser'))}" aria-label="${esc(t('common.openInBrowser'))}">${icon('external')}</button>`
    : `<button class="tl" onclick="dcOpen('${esc(url)}', true)" title="${esc(t('discover.playInApp'))}" aria-label="${esc(t('discover.playInApp'))}">${icon('play')}</button>`;
}
/** open a SoundCloud link where the user wants them: Discover (playing the track when asked) or the browser */
function scOpen(url, play, meta) {
  if (scInApp()) return dcOpen(url, play, meta);
  window.open(url, '_blank', 'noopener');
}
/** a cover button: data-url / -title / -artist / -art (see artHtml in pages/playlist.js) */
function scOpenArt(el) {
  scOpen(el.dataset.url, true, { title: el.dataset.title, artist: el.dataset.artist, art: el.dataset.art });
}

/* ---------- the Guide: the two Discover pages, and what the artwork does here ----------
   Texts under discover.guide.<page>: title, lead, s<i>.h, s<i>.i<j>.name / .text (items), s<i>.t<j> (tips).
   They are looked up each time the guide reads them, so the guide follows a language change. */
/** a tip's key: the one that names the remove key has a form without it, for a set where that action has none */
const dcTipKey = key => key === 'discover.guide.discover.s2.t2' && !kbGet('dc.remove') ? key + 'NoRemove' : key;
/** a guide entry: shape lists each section, as the icons of its items or the number of its tips */
function dcGuide(page, ico, shape) {
  const k = 'discover.guide.' + page + '.';
  return {
    icon: ico,
    get title() { return t(k + 'title'); },
    get lead() { return th(k + 'lead'); },
    get sections() {
      return shape.map((sec, i) => {
        const p = k + 's' + (i + 1) + '.';
        return Array.isArray(sec)
          ? { h: t(p + 'h'), items: sec.map((ic, j) => [ic, t(p + 'i' + (j + 1) + '.name'), th(p + 'i' + (j + 1) + '.text')]) }
          : { h: t(p + 'h'), tips: Array.from({ length: sec }, (_, j) => th(dcTipKey(p + 't' + (j + 1)))) };
      });
    },
  };
}
/** an item or tip list entry that reads its text when the guide is drawn */
function dcGuideItem(ico, nameKey, textKey) {
  const it = [ico];
  Object.defineProperty(it, 1, { get: () => t(nameKey), enumerable: true });
  Object.defineProperty(it, 2, { get: () => th(textKey), enumerable: true });
  return it;
}
if (typeof GUIDES !== 'undefined') {
  GUIDES.discover = dcGuide('discover', 'cloud', [['play', 'plus', 'heart', 'listMusic', 'arrowLeft'], 3, 3, 3]);
  GUIDES.likes = dcGuide('likes', 'heart', [['download', 'checkCircle', 'listMusic'], 2]);
  // the artwork item of All tracks and a tip on Missing say what a cover does in the desktop app
  const s0 = GUIDES.all && GUIDES.all.sections && GUIDES.all.sections[0];
  if (s0 && Array.isArray(s0.items) && Array.isArray(s0.items[0]) && s0.items[0][0] === 'music') s0.items[0] = dcGuideItem('music', 'discover.guide.artwork.name', 'discover.guide.artwork.text');
  const s2 = GUIDES.missing && GUIDES.missing.sections && GUIDES.missing.sections[2];
  if (s2 && Array.isArray(s2.tips) && s2.tips.length > 2) Object.defineProperty(s2.tips, 2, { get: () => th('discover.guide.missingTip'), enumerable: true, configurable: true });
}
/** toasts can't be seen under the native view: the bar shows them instead (action: {label, onclick, icon?}, a
 *  button in the line, as toast() has one) */
function dcToast(msg, isErr, ms, action) {
  if (PAGE !== 'discover' || !DC.active) return false;
  DC.msg = { text: msg, err: !!isErr, action: action || null };
  clearTimeout(DC.msgTimer);
  DC.msgTimer = setTimeout(() => { DC.msg = null; dcRenderBar(); }, ms || (action ? 7000 : isErr ? 6000 : 3200));
  dcRenderBar();
  return true;
}
/** say what an action did or why it did not: in the Discover bar, on any other page as a toast */
function dcSay(msg, isErr, ms, action) {
  if (!dcToast(msg, isErr, ms, action)) toast(msg, isErr, ms, action);
}
/** a call to the SoundCloud side that counts only a real answer: an HTTP error, a body that is no JSON
 *  or one with {error} throws. e.reached: the server answered (its words, not a guess, say what happened) */
async function scCall(action, body) {
  let r;
  try { r = await fetch('/api/sc/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  catch (e) { e.reached = false; throw e; }
  let j = null;
  try { j = await r.json(); } catch { /* an HTML error page, a cut answer */ }
  if (!r.ok || !j || j.error) {
    const e = new Error((j && j.error) || 'HTTP ' + r.status);
    e.reached = !!j; if (j && j.code) e.code = j.code;
    throw e;
  }
  return j;
}
/** where Sign out stands while it isn't settled: null, 'busy', 'unconfirmed' (no answer: nothing is
 *  guessed about the session) or 'still' (the session was checked and is still there). Settings shows it
 *  next to the account (scSignOutHtml); a confirmed sign-out ends it */
let SC_OUT = null;
const scSignOutHtml = () => !SC_OUT ? ''
  : SC_OUT === 'busy' ? `<div class="sc-out" role="status">${spin(t('discover.signOut.busy'))}</div>`
  : `<div class="sc-out sc-out-err" role="alert">${icon('alert')}<span>${esc(t(SC_OUT === 'still' ? 'discover.signOut.still' : 'discover.signOut.unconfirmed'))}</span>
      <button class="btn btn-sm" id="sc-out-act" onclick="${SC_OUT === 'still' ? 'scSignOut(true)' : 'scCheckSession()'}">${
        esc(t(SC_OUT === 'still' ? 'discover.signOut.retry' : 'discover.signOut.check'))}</button></div>`;
/** draw the state, and after a failure put the focus on its next step */
function scOutShow(focus) {
  render();
  if (focus) { const b = document.getElementById('sc-out-act'); if (b) b.focus(); }
}
/** the sign-out is confirmed: by {ok: true} from the sign-out itself, or by a valid status that says nobody
 *  is signed in. A status poll asked for before this moment says nothing about now (DC.outGen moves on, so
 *  its late answer cannot bring the old account back), and that account's likes go */
function scSignedOut() {
  DC.outGen = (DC.outGen || 0) + 1;
  SC = { ...SC, signed_in: false, me: null, can: null };
  SC_OUT = null;
  if (typeof lkForget === 'function') lkForget();   // another account's likes never stay on screen
  render();
  toast(t('discover.toast.signedOut'));
}
/** Sign out: a confirmation (again: false when the user asks for it once more after a failure), then
 *  the call. Only {ok: true} counts as signed out; any other answer is followed by a look at the
 *  session; no answer at all leaves the session unknown, with a button that checks it */
async function scSignOut(again) {
  if (!again && !await uiConfirm({ title: t('discover.signOut.title'), body: `<p>${th('discover.signOut.body')}</p>`, ok: t('discover.signOut.ok'), icon: 'cloudOff' })) return;
  SC_OUT = 'busy'; scOutShow();
  try {
    const j = await scCall('signout');
    if (j.ok === true) return scSignedOut();
    await scCheckSession();
  } catch (e) {
    if (e.reached) return scCheckSession();
    if (!scWho()) return scSignedOut();   // a valid status taken meanwhile (dcPoll) said nobody is signed in
    SC_OUT = 'unconfirmed'; scOutShow(true);
  }
}
/** the session as the SoundCloud side has it now: a valid status that says signed out ends Sign out, one
 *  that names an account says it is still signed in. No answer, an error, or a status that says nothing
 *  clear ({}, {available: false}, a half answer, a session whose user could not be read) leaves the session
 *  unknown, with Check account status */
async function scCheckSession() {
  SC_OUT = 'busy'; scOutShow();
  const out = DC.outGen || 0, seq = DC.pollSeq = (DC.pollSeq || 0) + 1;
  let s = null;
  try { s = await scCall('status', { wait: true }); } catch {}
  if (out !== (DC.outGen || 0)) return;   // the sign-out was confirmed meanwhile: that settled it
  if (!scStatusOk(s)) { SC_OUT = 'unconfirmed'; return scOutShow(true); }
  scTake(s, seq);   // a newer poll that was taken already is as good: SC says what the session is now
  if (!SC.signed_in) return scSignedOut();
  SC_OUT = 'still';
  scOutShow(true);
}
