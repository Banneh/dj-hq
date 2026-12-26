/* DJ HQ — app shell: state, API, helpers, icons, theme, sidebar and the page router.
   Pages live in pages/*.js and register themselves in PAGES:

     PAGES.<id> = {
       title:   () => 'Missing',           // heading text
       sub:     () => 'html',              // one-line subtitle under the heading
       actions: () => 'html',              // optional buttons shown left of the search box
       tools:   () => 'html',              // optional row under the heading (the Show button, Sort, the page's own controls)
       body:    (q) => 'html',             // page content; q = lowercase search text ('' when empty)
       search:  'placeholder' | false,     // search box placeholder, or false to hide it
       after:   () => {},                  // optional, runs after body is in the DOM
       selbar:  () => 'html',              // optional, the bar of picked rows under the body (listPick in listkit.js);
                                           // '' hides it. selPaint() draws it again without a render
       onShow:  () => {},                  // optional, runs when the page is navigated to
       onHide:  () => {},                  // optional, runs when another page takes over
       place:   () => any,                 // optional, the scrolls inside the page, read when it is left
       placeBack: (place, top) => {},      // optional, every time it is opened: that place (and the page body's
                                           // scroll) on the direct return to it, else null
       onCover: (on) => {},                // optional, a menu or dialog is open (true) / closed again
       toast:   (msg, isErr, ms) => bool,      // optional, show feedback itself (return true to swallow the toast)
       noData:  true,                      // optional, drawn also while the active playlist was never fetched (!DATA.ready)
     };

   Everything here is global on purpose: markup uses inline onclick handlers. */

'use strict';

/* ---------- state ---------- */
let DATA = null;          // last /api/state (or any mutating call: every call returns the fresh view)
let PAGE = 'missing';     // current page id
let Q = '';               // search text
let EDIT_ID = null;       // track id (or 'x<name>' for a Collection file) with the inline edit form open
let PREV = null;          // { page, top, place }: the page before this one, where it was scrolled to and its own place()
let SET_FROM = '';        // the page Settings was opened from (its button back); '' when Settings came first
let INBOX = null;         // last /api/inbox result (pages/inbox.js)
let INFLIGHT = 0;         // API calls in progress
let RETRY = null;         // a background refresh put off while the user was mid-action
let BOOT_ERR = null;      // /api/state failed at launch (the load-error screen)
const refreshMs = () => ((DATA && DATA.settings && DATA.settings.refresh_min) || 15) * 60 * 1000;   // Settings → refresh interval
const PAGES = {};

/* ---------- what there is to show ---------- */
/** the whole collection is chosen (the switcher's first entry), not one playlist */
const scopeAll = () => !!DATA && (DATA.scope ? DATA.scope === 'all' : !DATA.active);
/** SoundCloud features are there: the desktop app, and the switch in Settings not turned off */
const scOn = () => !!APP.sc && !(DATA && DATA.settings && DATA.settings.sc_enabled === false);
/** the user turned SoundCloud off: playlists keep their last snapshot */
const scOff = () => !!(DATA && DATA.settings && DATA.settings.sc_enabled === false);
/** where the open playlist comes from: 'soundcloud', or another source's (a YouTube, TIDAL or Apple Music playlist stays readable with SoundCloud off) */
const libSource = () => (DATA && DATA.source) || 'soundcloud';
/** nothing to fetch for the open playlist: SoundCloud is off and the playlist is SoundCloud's */
const fetchOff = () => scOff() && libSource() === 'soundcloud';
/** the services DJ HQ works with: `available` says this build has one, `on` that it is in use */
const INTEGRATIONS = [{ id: 'soundcloud', available: () => !!APP.sc, on: scOn }];
const integration = id => INTEGRATIONS.find(x => x.id === id);
const PLAYLIST_PAGES = ['new', 'missing', 'proposals', 'all', 'have'];
const SC_PAGES = ['discover', 'likes'];
/** false for a page that has nothing to show here: a playlist page without a playlist, Discover or Likes with
 *  SoundCloud turned off */
const pageOffered = id => !(scopeAll() && PLAYLIST_PAGES.includes(id)) && !(scOff() && SC_PAGES.includes(id));

/* ---------- tiny helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** a track id as an argument of an inline handler: its text, quoted (ids are text: "12345", "youtube:<id>", "tidal:<id>" or "apple:<id>") */
const idArg = id => esc(JSON.stringify(String(id)));
/** the same for a `click` that the receiving builder (issueTag, fileNameHtml) escapes itself */
const idJs = id => JSON.stringify(String(id));
/** the playlist sources outside SoundCloud (src/sources/): their playlists open on the service in the browser, never
 *  in the SoundCloud player. `sfx` ends the text keys that differ per service (settings.link.titleYt, welcome.noData.textTd) */
const EXT_SOURCES = {
  youtube: { id: 'youtube', tag: 'YouTube', sfx: 'Yt', open: 'common.openOnYouTube', copy: 'common.copyYtLink', hint: 'welcome.noData.hintPublicYt', errNot: 'welcome.field.errNotYt' },
  tidal: { id: 'tidal', tag: 'TIDAL', sfx: 'Td', open: 'common.openOnTidal', copy: 'common.copyTidalLink', hint: 'welcome.noData.hintTd', errNot: 'welcome.field.errNotTd' },
  apple: { id: 'apple', tag: 'Apple Music', sfx: 'Am', open: 'common.openOnApple', copy: 'common.copyAppleLink', hint: 'welcome.noData.hintPublicAm', errNot: 'welcome.field.errNotAm' },
};
/** the EXT_SOURCES entry of a track (its id), a track id ("tidal:<id>"), a library (its `source`) or a source id; null for SoundCloud's */
function extSource(x) {
  const v = x && typeof x === 'object' ? (x.source !== undefined ? x.source : x.id) : x;
  const id = String(v == null ? '' : v).split(':')[0];
  return Object.prototype.hasOwnProperty.call(EXT_SOURCES, id) ? EXT_SOURCES[id] : null;
}
/** a library's address for the browser: without the part after `#` (DJ HQ's own mark of a TIDAL collection's account). What is
 *  copied is the whole link: DJ HQ reads that part when the link is pasted back */
const extLink = url => String(url || '').split('#')[0];
/** the text key of a source's own wording: `base` for SoundCloud, `base` + the source's suffix otherwise */
const extKey = (src, base) => base + (src ? src.sfx : '');
const scSearch = q => 'https://soundcloud.com/search?q=' + encodeURIComponent(String(q || '').trim());
const fmtTime = ms => I18N.time(ms);   // in the app's language (i18n.js)
const fmtDate = ms => I18N.date(ms);
const fmtSecs = s => Math.floor(s / 60) + ':' + String(Math.round(s) % 60).padStart(2, '0');
const shortPath = p => String(p || '').replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~').replace(/^C:\\Users\\[^\\]+/i, '~');
const durDiff = d => d === 0 ? t('common.sameLength') : (d > 0 ? '+' : '') + d + ' s';
const spin = (text) => `<span class="spin"></span>${text ? ' ' + esc(text) : ''}`;

/* ---------- icons (lucide, 16px) ---------- */
const PATHS = {
  headphones: '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  tasks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderIn: '<path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"/><path d="M2 13h10"/><path d="m9 16 3-3-3-3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  undo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checkCircle: '<path d="M21.801 10A10 10 0 1 1 17 3.335"/><path d="m9 11 3 3L22 4"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  xCircle: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  minusCircle: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  folderSearch: '<path d="M10.7 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v4.1"/><path d="m21 21-1.9-1.9"/><circle cx="17" cy="17" r="3"/>',
  arrowUpCircle: '<circle cx="12" cy="12" r="10"/><path d="m16 12-4-4-4 4"/><path d="M12 16V8"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  listMusic: '<path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/>',
  disc: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="2"/>',
  library: '<path d="m16 6 4 14"/><path d="M12 6v14"/><path d="M8 8v12"/><path d="M4 4v16"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  cloudOff: '<path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  skipBack: '<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" x2="5" y1="19" y2="5"/>',
  skipFwd: '<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  keyboard: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M8 12h.01M12 12h.01M16 12h.01M7 16h10"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  wand: '<path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8 19 13"/><path d="M15 9h.01"/><path d="M17.8 6.2 19 5"/><path d="m3 21 9-9"/><path d="M12.2 6.2 11 5"/>',
  languages: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
};
/** icon('download') → inline SVG; icon('download', 'ic-sm') adds classes */
const icon = (name, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
const I = new Proxy({}, { get: (_, k) => icon(k) });

/* ---------- small html builders ---------- */
const tag = (text, kind, ico, title) =>
  `<span class="tag${kind ? ' tag-' + kind : ''}"${title ? ` title="${esc(title)}"` : ''}>${ico ? icon(ico) : ''}<span class="tx">${esc(text)}</span></span>`;
/** a page subtitle made of facts: each one a span that wraps whole, so a line breaks between facts. The dot
 *  stays with the fact before it: a line that wraps starts with a word, never with the dot */
const factsHtml = parts => parts.filter(Boolean).map((p, i, all) => `<span class="fact">${p}${i < all.length - 1 ? '&nbsp;·' : ''}</span>`).join(' ');
/** where the file name starts in a path: after its last separator, \ or /, whichever system wrote it (for showing
 *  it only: an operation keeps the original value) */
const pathCut = s => Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1;
/** a file name's extension ('.wav'), '' when it has none: no dot is made up, and a hidden name such as '.demo'
 *  is a name, not an extension */
const fileExt = base => { const m = /\.[a-z0-9]{1,5}$/i.exec(base); return m && m.index > 0 ? m[0] : ''; };
/** A known file value with the room it needs, wherever a dialog names a file: line 1 the name with its
 *  extension (the stem gives way, the extension stays), line 2 the folder it is in, dimmed (its middle
 *  folders give way first: "D:\…\Set 02", "/Volumes/…/Set 02", "\\NAS\…\Set 02"; no folder, no line).
 *  When either is cut, a text button shows the value whole under it (selectable, copyable, as it is);
 *  fpFit hides the buttons of values that fit. No value: "Path unavailable" as plain text */
function fullPathHtml(value) {
  const s = String(value == null ? '' : value);
  if (!s) return `<div class="fp fp-none">${esc(t('common.path.none'))}</div>`;
  const cut = pathCut(s), base = s.slice(cut), head = s.slice(0, cut), trimmed = head.replace(/[\\/]+$/, '');
  // a file right in a root keeps the root's separator ("/", "D:\"): without it the folder would read as a
  // relative one ("D:") or not show at all ("/mix.wav")
  const rootOnly = !!head && (!trimmed || /^[A-Za-z]:$/.test(trimmed));
  const dir = rootOnly ? trimmed + head.charAt(trimmed.length) : trimmed;
  // the folder in three parts: the root (a drive, a share, a volume's parent), the middle, the folder it is in
  const lead = rootOnly ? dir : (/^(\\\\[^\\/]+|[A-Za-z]:|[\\/]*[^\\/]+)/.exec(dir) || [''])[0], rest = dir.slice(lead.length);
  const k = Math.max(rest.lastIndexOf('/'), rest.lastIndexOf('\\'));
  const mid = k > 0 ? rest.slice(0, k) : '', last = k >= 0 ? rest.slice(k) : rest;
  const dirHtml = dir ? `<div class="fp-dir" dir="ltr"><span class="fp-root"><bdi>${esc(lead)}</bdi></span>${
    mid ? `<span class="fp-mid"><bdi>${esc(mid)}</bdi></span>` : ''}${last ? `<span class="fp-last"><bdi>${esc(last)}</bdi></span>` : ''}</div>` : '';
  const which = dir ? 'path' : 'name';
  return `<div class="fp" data-which="${which}">${fileNameHtml(base, { cls: 'fp-name' })}${dirHtml}
    <button type="button" class="fp-tog" onclick="fpToggle(this)" aria-expanded="false" hidden>${esc(t('common.' + which + '.show'))}</button>
    <div class="fp-full" dir="ltr" hidden><bdi>${esc(s)}</bdi></div></div>`;
}
/** Show / Collapse the whole value of one file (the focus stays on the button) */
function fpToggle(b) {
  const box = b.closest('.fp'), full = box && box.querySelector('.fp-full'); if (!full) return;
  const open = b.getAttribute('aria-expanded') !== 'true', which = box.dataset.which;
  full.hidden = !open; b.setAttribute('aria-expanded', String(open));
  b.textContent = t('common.' + which + (open ? '.collapse' : '.show'));
}
/** after a layout change: a value's button shows only while its name or folder is cut (or it is open) */
function fpFit(root) {
  (root || document).querySelectorAll('.fp').forEach(box => {
    const b = box.querySelector('.fp-tog'); if (!b) return;
    // middle folders that do not fit go as a whole: "D:\…\Set 02" (measured again from the whole text each time)
    const mid = box.querySelector('.fp-mid > bdi');
    let gone = false;
    if (mid) {
      const p = mid.parentNode;
      if (p.dataset.full) mid.textContent = p.dataset.full;
      if (p.scrollWidth > p.clientWidth + 1) { p.dataset.full = mid.textContent; mid.textContent = mid.textContent[0] + '…'; gone = true; }
    }
    const cut = gone || [...box.querySelectorAll('.fn-stem, .fp-mid, .fp-last, .fp-root')].some(e => e.scrollWidth > e.clientWidth + 1);
    b.hidden = !cut && b.getAttribute('aria-expanded') !== 'true';
  });
}
/** A file name for a line that may be too short for it, in three elements: the folder (all up to the last
 *  slash), the stem and the extension. The css (.fn-line) lets them go in that order: the folder first and
 *  whole, then the stem takes the ellipsis; the extension stays ("Glasshou….wav").
 *  opts: title (the tooltip: the full path), click (an onclick attribute value; the name becomes a link),
 *  tail (html that stays right behind the name: the labels), cls (classes of the whole element) */
function fileNameHtml(name, { title = '', click = '', tail = '', cls = '' } = {}) {
  const s = String(name == null ? '' : name), cut = pathCut(s);
  const ext = fileExt(s.slice(cut));
  // the folder and the name are two elements of one link: both carry the click and the tooltip
  const link = click ? ' link' : '', attrs = (click ? ` onclick="${esc(click)}"` : '') + (title ? ` title="${esc(title)}"` : '');
  return `<span class="fn-line${cls ? ' ' + cls : ''}">${cut ? `<span class="fn-dir${link}"${attrs}>${esc(s.slice(0, cut))}</span>` : ''}<span class="fn-keep"><span class="fn${link}"${attrs}><span class="fn-stem">${
    esc(s.slice(cut, s.length - ext.length))}</span>${ext ? `<span class="fn-ext">${esc(ext)}</span>` : ''}</span>${tail}</span></span>`;
}
const badge = (n, kind) => `<span class="badge${kind ? ' badge-' + kind : ''}">${n}</span>`;
/** a callout bar: noteHtml('text html', 'buttons html', 'green'|'amber'|'red'|'plain') */
const noteHtml = (text, acts, kind, ico) =>
  `<div class="note${kind ? ' note-' + kind : ''}">${icon(ico || (kind === 'amber' ? 'alert' : kind === 'green' ? 'checkCircle' : 'info'))}<div class="txt">${text}</div>${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
/** empty state block: emptyHtml({ico, kind, title, text, acts}). One sentence that says what the list holds
 *  (title), the next step or a short hint under it (text, acts), on the rows' left edge. No icon tile: a mark
 *  stands in the title's line only for a real state, a check for kind 'green' (checked and ready) and a
 *  warning for ico 'alert' (an error); any other icon is not drawn. Never 'green' for a first load, an
 *  error or a filter that matched nothing. */
const emptyHtml = ({ ico = '', kind = '', title = '', text = '', acts = '' }) => {
  const mark = kind === 'green' ? icon('checkCircle', 'em-ok') : ico === 'alert' ? icon('alert', 'em-err') : '';
  return `<div class="empty">${title ? `<h4>${mark}<span>${title}</span></h4>` : mark}${text ? `<p>${text}</p>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
};

/* ---------- toast ---------- */
/** ms: how long it stays (default 2.6 s, an error 5 s) */
/** action: { label, onclick } puts a button in the toast (Undo); the toast then stays a little longer */
/** tone 'info': a state, not a success nor an error (a neutral mark instead of the green check) */
function toast(msg, isErr, ms, action, tone) {
  const pg = PAGES[PAGE];
  if (!action && pg && pg.toast && pg.toast(msg, isErr, ms)) return;
  const el = $('#toast'), info = !isErr && tone === 'info';
  if (!el._wired) toastWire(el);
  if (el.contains(document.activeElement)) toastBack(el);   // its button is about to be replaced
  el.inert = false;   // before the text changes, so a screen reader hears it
  el.style.width = '';
  el.innerHTML = `${icon(isErr ? 'alert' : info ? 'info' : 'checkCircle')}<span>${esc(msg)}</span>`
    + (action ? `<button class="btn btn-sm btn-ghost toast-act">${icon(action.icon || 'undo')}${esc(action.label)}</button>` : '');
  el.classList.toggle('err', !!isErr); el.classList.toggle('info', info); el.classList.toggle('act', !!action); el.classList.add('show');
  const btn = el.querySelector('.toast-act');
  if (btn) btn.onclick = () => { toastHide(el); action.onclick(); };
  el._ms = ms || (action ? 7000 : isErr ? 5000 : 2600);
  toastWait(el);
}
/** the toast's time runs while neither the pointer nor the focus is in it */
function toastWait(el) {
  clearTimeout(el._h);
  if (el.inert || (el.matches && el.matches(':hover')) || el.contains(document.activeElement)) return;
  el._h = setTimeout(() => toastHide(el), el._ms);
}
/** the focus that went into the toast goes back to where it was */
function toastBack(el) { const b = el._back; if (b && b.isConnected) b.focus({ preventScroll: true }); }
/** close the toast: hidden it is out of reach (inert) and holds no button */
function toastHide(el = $('#toast')) {
  clearTimeout(el._h);
  const had = !!el.contains && el.contains(document.activeElement);
  const btn = el.querySelector && el.querySelector('.toast-act');
  if (btn) { el.style.width = el.offsetWidth + 'px'; btn.remove(); }   // it fades out at the width it had
  el.classList.remove('show');
  el.inert = true;
  if (had) toastBack(el);
}
function toastWire(el) {
  el._wired = true;
  el.addEventListener('mouseenter', () => clearTimeout(el._h));
  el.addEventListener('mouseleave', () => toastWait(el));
  el.addEventListener('focusin', e => { if (!el.contains(e.relatedTarget)) el._back = e.relatedTarget; clearTimeout(el._h); });
  el.addEventListener('focusout', e => { if (!el.contains(e.relatedTarget)) toastWait(el); });
}

/* ---------- API ---------- */
async function api(path, body) {
  INFLIGHT++;
  try {
    const r = await fetch(path, body !== undefined
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {});
    const j = await r.json();
    if (j.error) {   // the server's English text, plus its stable code (and vars) when it has one
      // the sync's answers are {error: "<code>", code?, vars?, message?, …details} (docs/arch/sync/ui.md):
      // the code, its English words in message, and details beside vars count as vars (423: machine_name, op, since)
      const { error, code, vars, message, ...rest } = j;
      const isCode = typeof error === 'string' && /^[a-z][a-z0-9_]*$/.test(error);
      const err = new Error(isCode && typeof message === 'string' && message ? message : error);
      if (code) err.code = code;
      else if (isCode) err.code = error;
      const all = Object.assign({}, rest, vars && typeof vars === 'object' ? vars : {});
      if (Object.keys(all).length) err.vars = all;
      err.status = r.status;
      // 423: another computer is changing files in that music folder (the message names it)
      if (err.code === 'sync_locked' && typeof syncLocked === 'function') syncLocked(err);
      throw err;
    }
    if (j.reavailable && j.reavailable.length) {
      const names = j.reavailable;
      setTimeout(() => toast(names.length > 2
        ? t('app.status.reavailableMore', { names: names.slice(0, 2).join(', '), n: I18N.num(names.length - 2) })
        : t('app.status.reavailable', { names: names.join(', ') })), 2400);
    }
    return j;
  } finally { INFLIGHT--; }
}
const busy = () => INFLIGHT > 0 || EDIT_ID !== null || !!document.querySelector('.overlay') || (typeof TOUR !== 'undefined' && !!TOUR);

/* ---------- the Queue: running and recent tasks (the head's tasks icon) ----------
   qTask(label, fn, {run}) runs fn(task) and lists it as In progress, then Done or Failed; a task
   finished while the window is in the background also raises a system notification. {run: true}
   marks an every-file run, whose done/total comes from followRun (pages/playlist.js). fn may set
   task.status = 'failed' and task.msg itself (a run that worked but has nothing to show).
   A task of a bulk action (opts.parent) is no row of its own: it goes into parent.items, which the
   parent's row opens with its arrow, one line per track with how it went. */
let QUEUE = [], Q_SEQ = 0, Q_RUN = null, Q_UNSEEN = 0;
let Q_BAD = false;   // a task, or a track of one, failed and the panel was not opened since: the dot is red
const qFailed = task => task.status === 'failed' || (task.items || []).some(i => i.status === 'failed');
const Q_OPEN = new Set();   // ids of the rows whose items are shown
/* opts.quiet: a background task nobody pressed a button for: no notification, no dot.
   opts.task: a row already on the list that runs again where it is (Retry), not as a new row */
async function qTask(label, fn, opts = {}) {
  const parent = opts.parent || null;
  const again = opts.task || null;
  const task = again
    ? Object.assign(again, { label, status: 'running', started: Date.now(), ended: 0, done: 0, total: 0, msg: '' })
    : { id: ++Q_SEQ, label, status: 'running', started: Date.now(), done: 0, total: 0, msg: '', quiet: !!opts.quiet };
  if (again) { /* it keeps its place */ }
  else if (parent) (parent.items ||= []).push(task);
  else {
    QUEUE.unshift(task);
    // only finished tasks make way: a long run stays on the list however much happens after it
    const fin = QUEUE.filter(q => q.status !== 'running');
    if (fin.length > 40) { const drop = new Set(fin.slice(40)); QUEUE = QUEUE.filter(q => !drop.has(q)); }
  }
  if (opts.run) Q_RUN = task;
  qRender();
  try {
    const r = await fn(task);
    if (task.status === 'running') task.status = 'done';
    return r;
  } catch (e) {
    task.status = 'failed'; task.msg = errText(e);
    throw e;
  } finally {
    task.ended = Date.now();
    if (Q_RUN === task) Q_RUN = null;
    if (!qPanel() && !opts.quiet && !parent) { Q_UNSEEN++; if (qFailed(task)) Q_BAD = true; }
    qRender();
    if (!opts.quiet && !parent) { qNotify(task); if (typeof ntTask === 'function') ntTask(task); }
  }
}
/** a run's progress from GET /api/tag/progress (followRun) */
function qProgress(p) { if (Q_RUN && p && p.total) { Q_RUN.done = p.done; Q_RUN.total = p.total; qRender(); } }
/** the active library's name, for task labels */
const qLib = () => ((DATA && DATA.libraries || []).find(l => l.id === DATA.active) || {}).name || t('app.queue.lib');
const qPanel = () => (MENU && MENU.classList.contains('qpanel')) ? MENU : null;
function qNotify(task) {
  if (document.hasFocus() || typeof Notification === 'undefined') return;
  try {
    new Notification(task.label, { body: task.status === 'failed' ? t('app.queue.failed', { msg: task.msg }) : t('app.queue.done'), silent: false });
  } catch { /* no notifications here */ }
}
/** a ring that fills with `p` (0..1), or turns as a spinner when p is null */
function qRing(p) {
  const C = 50.27;   // 2 * pi * 8
  return `<svg class="q-ring${p === null ? ' turn' : ''}" viewBox="0 0 20 20" aria-hidden="true"><circle class="bg" cx="10" cy="10" r="8"/>`
    + `<circle class="fg" cx="10" cy="10" r="8" stroke-dasharray="${p === null ? '14 ' + C : C}" stroke-dashoffset="${p === null ? 0 : (C * (1 - p)).toFixed(2)}"/></svg>`;
}
function qRowHtml(q) {
  const when = I18N.time ? I18N.time(q.ended || q.started) : new Date(q.ended || q.started).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const st = q.status === 'running'
    ? t('app.queue.running') + (q.total ? ` · ${q.done} / ${q.total}` : '')
    : q.status === 'failed' ? t('app.queue.failed', { msg: q.msg }) : t('app.queue.done') + (q.msg ? ' · ' + q.msg : '');
  const bar = q.status === 'running' && q.total ? `<div class="q-bar"><i style="width:${Math.round(100 * q.done / q.total)}%"></i></div>` : '';
  // the mark says how the task went; a finished task has an X at the end of its row that takes it off the list
  const ic = `<span class="q-ic">${q.status === 'running'
    ? (q.total ? qRing(Math.min(1, q.done / q.total)) : qRing(null))
    : icon(q.status === 'failed' ? 'xCircle' : 'checkCircle')}</span>`;
  const drop = q.status === 'running' ? ''
    : `<button type="button" class="q-drop" onclick="qDrop(${Number(q.id)})" title="${esc(t('app.queue.dismiss'))}" aria-label="${esc(t('app.queue.dismiss') + ': ' + q.label)}">${icon('x')}</button>`;
  const items = q.items || [];
  const open = items.length && Q_OPEN.has(q.id);
  const arrow = items.length
    ? `<button class="q-more" onclick="qOpen(${Number(q.id)})" aria-expanded="${open ? 'true' : 'false'}" title="${esc(t(open ? 'app.queue.hideItems' : 'app.queue.showItems'))}">${icon(open ? 'chevronDown' : 'chevronRight')}<span>${esc(qCounts(items))}</span></button>`
    : '';
  // a bulk download with tracks that brought no file: one button tries them all again
  const again = items.some(i => i.dl && i.status === 'failed')
    ? `<div class="q-acts"><button class="btn btn-ghost btn-sm" onclick="qRetryAll(${Number(q.id)})" title="${esc(t('app.queue.retryAllTip'))}">${icon('refresh')}${esc(t('app.queue.retryAll'))}</button></div>`
    : '';
  return `<div class="q-row ${q.status}" data-q="${q.id}">${ic}<div class="q-main"><div class="q-label" title="${esc(q.label)}">${esc(q.label)}</div>
    <div class="q-st"><span>${esc(st)}</span><span class="q-when">${esc(when)}</span></div>${bar}${qDlActs(q)}${arrow}${again}${
    open ? `<div class="q-items" data-q="${q.id}">${items.slice().reverse().map(qItemHtml).join('')}</div>` : ''}</div>${drop}</div>`;
}
/** "3 done · 1 failed" for the arrow of a bulk action */
function qCounts(items) {
  const c = { done: 0, miss: 0, failed: 0, running: 0 };
  for (const i of items) if (i.status in c) c[i.status]++;
  return [[c.done, 'app.queue.nDone'], [c.miss, 'app.queue.nMiss'], [c.failed, 'app.queue.nFailed'], [c.running, 'app.queue.nRunning']]
    .filter(([c]) => c).map(([c, k]) => t(k, { n: c })).join(' · ');
}
/** one track of a bulk action, on one line: the track, then how it went. A download says Saved or
 *  No file (the file name, or why, in the tooltip); others (Bandcamp) say what was found. The line
 *  never wraps (a long name is cut with an ellipsis, whole in its tooltip); a failed download's
 *  buttons go on a line of their own below it */
function qItemHtml(i) {
  const ic = i.status === 'running' ? qRing(null) : icon(i.status === 'failed' ? 'xCircle' : i.status === 'miss' ? 'minusCircle' : 'checkCircle');
  const res = i.dl && i.status === 'done' ? t('app.queue.saved') : i.dl && i.status === 'failed' ? t('app.queue.noFileShort') : i.msg;
  return `<div class="q-item ${i.status}"><div class="q-iline"><span class="q-ic">${ic}</span><span class="q-iname" title="${esc(i.label)}">${esc(i.label)}</span>${
    res ? `<span class="q-imsg${i.dl ? ' q-res' : ''}" title="${esc(i.msg || res)}">${esc(res)}</span>` : ''}</div>${qDlActs(i)}</div>`;
}
/** a download that brought no file: open its Free DL in the browser, or try again (freeDownload) */
function qDlActs(q) {
  if (!q.dl || q.status !== 'failed') return '';
  return `<span class="q-acts"><button class="btn btn-ghost btn-sm" onclick="qOpenLink(${Number(q.id)})" title="${esc(t('app.queue.openBrowserTip'))}">${icon('external')}${esc(t('app.queue.openBrowser'))}</button><button class="btn btn-ghost btn-sm" onclick="qRetry(${Number(q.id)})" title="${esc(t('app.queue.retryTip'))}">${icon('refresh')}${esc(t('app.queue.retry'))}</button></span>`;
}
/** a task or a bulk action's track, by id */
const qFind = id => { for (const q of QUEUE) { if (q.id === id) return q; const i = (q.items || []).find(x => x.id === id); if (i) return i; } return null; };
function qOpenLink(id) { const q = qFind(id); if (q && q.dl) window.open(q.dl.url, '_blank', 'noopener'); }
/** Retry runs the download again in its own row: a track of a bulk action stays in its group, and
 *  the group's count and result are worked out again when it is through */
function qRetry(id) {
  const q = qFind(id); if (!q || !q.dl || q.status === 'running') return;
  const parent = QUEUE.find(p => (p.items || []).includes(q)) || null;
  freeDownload(q.dl.url, null, { id: q.dl.id, name: q.dl.name, task: q, parent, bulk: !!parent })
    .then(ok => {
      if (ok === false) window.open(q.dl.url, '_blank', 'noopener');   // not one the app can get here now
      if (parent && parent.status !== 'running') qBulkResult(parent);
    });
}
/** Retry all failed: every track of a bulk download that brought no file runs again in its row, as
 *  many at a time as the bulk action ran (task.width, set by whoever started it; one by default).
 *  The waiting ones show a spinner at once, so their own Retry cannot start them twice. */
async function qRetryAll(id) {
  const p = QUEUE.find(x => x.id === id);
  const todo = ((p && p.items) || []).filter(i => i.dl && i.status === 'failed');
  if (!todo.length) return;
  const was = new Map(todo.map(i => [i, i.msg]));
  for (const i of todo) { i.status = 'running'; i.msg = ''; }
  qRender();
  let next = 0;
  const worker = async () => {
    for (let i; (i = todo[next++]);) {
      let ok;
      try { ok = await freeDownload(i.dl.url, null, { id: i.dl.id, name: i.dl.name, task: i, parent: p, bulk: true }); }
      catch { /* the row shows it */ }
      // not one the app can get here now (it left the page with the link): it stays failed
      if (ok === false) { i.status = 'failed'; i.msg = was.get(i); qRender(); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, Math.min(25, Number(p.width) || 1)), todo.length) }, worker));
  if (p.status !== 'running') qBulkResult(p);
}
/** a finished Download all: its result line and mark from how its tracks stand now */
function qBulkResult(p) {
  const items = (p.items || []).filter(i => i.dl);
  if (!items.length || items.some(i => i.status === 'running')) return;
  const ok = items.filter(i => i.status === 'done').length, bad = items.length - ok;
  p.msg = t('playlist.missing.dlAllResult', { ok, bad });
  p.status = !ok && bad ? 'failed' : 'done';
  if (!qPanel() && !p.quiet && bad) Q_BAD = true;
  qRender();
}
function qOpen(id) { if (Q_OPEN.has(id)) Q_OPEN.delete(id); else Q_OPEN.add(id); qRender(); }
/** removed with the keyboard on its X: the focus goes to the X of the row that takes its place, else to the panel */
function qDrop(id) {
  const m = qPanel(), at = document.activeElement;
  const marks = m && m.contains(at) && at.classList.contains('q-drop') ? [...m.querySelectorAll('.q-drop')] : [];
  const i = marks.indexOf(at), next = marks[i + 1] || marks[i - 1];
  const nextId = next && next.closest('.q-row').dataset.q;
  QUEUE = QUEUE.filter(q => q.id !== id); Q_OPEN.delete(id); qRender();
  if (i < 0) return;
  qPaint(m);   // at once, so the focus has somewhere to go
  (m.querySelector(`.q-row[data-q="${nextId}"] > .q-drop`) || m).focus();
}
function qPanelHtml() {
  const fin = QUEUE.some(q => q.status !== 'running');
  // running tasks on top, the newest first among each
  const rows = [...QUEUE.filter(q => q.status === 'running'), ...QUEUE.filter(q => q.status !== 'running')];
  return `<div class="q-head"><b>${esc(t('app.queue.title'))}</b><span class="spacer"></span>${
    fin ? `<button class="btn btn-ghost btn-sm" onclick="qClear()">${esc(t('app.queue.clear'))}</button>` : ''}</div>
    <div class="q-list">${rows.length ? rows.map(qRowHtml).join('') : `<div class="q-empty">${esc(t('app.queue.empty'))}</div>`}</div>`;
}
function qRender() {
  const b = $('#btn-queue');
  if (b) {
    const run = QUEUE.filter(q => q.status === 'running').length;
    const badge = b.querySelector('.q-badge');
    badge.textContent = run || '';
    badge.className = 'q-badge' + (run ? ' on' : Q_BAD ? ' dot bad' : Q_UNSEEN ? ' dot' : '');
    b.classList.toggle('busy-q', !!run);
    const key = Q_BAD ? 'app.queue.someFailed' : 'app.queue.title';
    for (const [attr, from] of [['title', 'data-i18n-title'], ['aria-label', 'data-i18n-aria-label']]) { b.setAttribute(from, key); b.setAttribute(attr, t(key)); }
  }
  // the panel is drawn at most once a frame: a bulk download calls this several times per track
  if (qPanel() && !Q_PAINT) {
    Q_PAINT = true;
    const go = () => { if (!Q_PAINT) return; Q_PAINT = false; const m = qPanel(); if (m) qPaint(m); };
    requestAnimationFrame(go);
    setTimeout(go, 100);   // no frames come while the window is hidden
  }
}
let Q_PAINT = false;
/** Draw the panel again in place: only the rows that changed are replaced, and the list's scroll
 *  (and an open bulk action's track list's) stays where it was, so a click on Retry deep in a long
 *  list does not jump back to the top. */
function qPaint(m) {
  const html = qPanelHtml();
  if (m._html === html) return;
  m._html = html;
  const was = m.querySelector('.q-list');
  const top = was ? was.scrollTop : 0;
  const inner = new Map([...m.querySelectorAll('.q-items[data-q]')].map(e => [e.dataset.q, e.scrollTop]));
  const keep = root => root.querySelectorAll('.q-items[data-q]').forEach(e => { if (inner.has(e.dataset.q)) e.scrollTop = inner.get(e.dataset.q); });
  const tpl = document.createElement('div');
  tpl.innerHTML = html;
  const now = tpl.querySelector('.q-list');
  const ids = l => [...l.children].map(e => e.dataset.q || '').join(',');
  if (was && now && ids(was) === ids(now)) {
    const head = m.querySelector('.q-head'), head2 = tpl.querySelector('.q-head');
    if (head && head2 && head.outerHTML !== head2.outerHTML) head.replaceWith(head2);
    const olds = [...was.children], news = [...now.children];
    news.forEach((n, k) => { if (olds[k].outerHTML !== n.outerHTML) { olds[k].replaceWith(n); keep(n); } });
    return;
  }
  m.innerHTML = html;
  const list = m.querySelector('.q-list');
  if (list) list.scrollTop = top;
  keep(m);
}
function qClear() { QUEUE = QUEUE.filter(q => q.status === 'running'); qRender(); }
function qToggle(anchor) {
  if (qPanel()) return closeMenu();
  closeMenu();
  const m = document.createElement('div'); m.className = 'menu qpanel'; m._anchor = anchor; m._loc = layerLoc(anchor);
  m.tabIndex = -1;   // takes the focus when the last row is removed with the keyboard
  m.innerHTML = qPanelHtml();
  document.body.appendChild(m);
  placeLayer(m, anchor, { align: 'right' });   // its own list scrolls; the head and the actions stay
  anchor.setAttribute('aria-expanded', 'true');
  MENU = m;
  coverNative(true);
  Q_UNSEEN = 0; Q_BAD = false; qRender();
  requestAnimationFrame(() => m.classList.add('show'));
}

/* ---------- the green Free DL button: a link the app can fetch itself ---------- */
/** the link object for a url, from the current view */
function linkOf(url) {
  for (const r of (DATA.tracks || [])) for (const l of (r.links || [])) if (l.url === url) return l;
  return null;
}
/** true for a link the app can fetch itself: a direct file, or one an addon claims; everything
 *  else opens in the browser */
const ownFetch = (l) => !!l && (isDirect(l) || !!l.via);

/** Free DLs that brought a file the downloads folder hasn't been looked at since: track id -> {name, at}.
 *  Their rows say Downloaded instead of offering the links again until the next look (loadInbox) has
 *  the file as Move in, or auto-move has made the track one you have. */
const FREEDL_GOT = new Map();
/** a look at the downloads folder that began at `started` has seen every file saved before then */
function freeDlSeen(started) {
  for (const [id, g] of FREEDL_GOT) if (g.at < started) FREEDL_GOT.delete(id);
}
/** Look at the downloads folder again shortly, quietly: once for a run of saved files. */
let INBOX_SOON = 0;
function inboxSoon() {
  clearTimeout(INBOX_SOON);
  INBOX_SOON = setTimeout(() => { if (typeof loadInbox === 'function') loadInbox({ quiet: true }); }, 1500);
}
/** Download a free link into the downloads folder without a browser. opts.bulk (Download all): no
 *  toast and no browser fallback per link, and the outcome comes back as 'ok', 'nofile' or 'failed'. A direct link (Drive, Dropbox,
 *  an audio file, SoundCloud's download button; opts.id is its track) is fetched as it is; a link an
 *  add-on claims (l.via) goes to that add-on. The button shows a spinner while it runs. Returns false when the link is not
 *  one the app can get itself. opts.parent: the bulk action's task, which lists this one. */
/* ---------- history and Undo ----------
   The server writes a history line for every change of a track or a file (core.ts logAction) and
   answers with its reference: undo_ref (one change), move_report.undo / inbox_report.undo /
   moved_undo (moves). undoAction(refs) is the toast's Undo button for those. */
function undoAction(refs, done) {
  refs = (Array.isArray(refs) ? refs : [refs]).filter(Boolean);
  return refs.length ? { label: t('common.undo'), onclick: () => undoRefs(refs, false, done) } : null;
}
/** `done`: what to say when it worked, instead of "Undone" (the refs are only a part of what was done).
 *  Answers whether everything was undone. */
async function undoRefs(refs, confirmChanged, done) {
  try {
    const v = await api('/api/undo', confirmChanged ? { refs, confirm_changed: true } : { refs });
    const rep = v.undo_report || {}; delete v.undo_report;
    DATA = v;
    // the collection page lists files from its own load: read it again so it shows the undone state
    if (typeof COLL !== 'undefined' && COLL && typeof loadCollection === 'function') try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
    render(); inboxChanged();
    if ((rep.error_items || []).length) { undoFailed(rep.error_items[0]); return false; }
    // a file in a cloud music folder changed since (maybe on another computer): its line waits for a yes
    const changed = confirmChanged ? [] : (Array.isArray(rep.changed) ? rep.changed : []).filter(c => c && c.key);
    if (changed.length) {
      const names = [...new Set(changed.map(c => String(c.name || '')).filter(Boolean))];
      const yes = await uiConfirm({
        title: t('common.undoChanged.title'),
        body: `<p>${tnh('common.undoChanged.text', changed.length, { name: names[0] || '', names: I18N.list(names.slice(0, 5)) + (names.length > 5 ? ' …' : '') })}</p>`,
        ok: t('common.undoChanged.ok'), icon: 'undo', safe: true,
      });
      if (yes) return undoRefs(changed.map(c => ({ key: c.key, at: c.at })), true, done);
      if (!Number(rep.done)) return false;   // nothing else was undone
    }
    // cues changed in DJ HQ since the change that was undone stay there, not saved
    const kept = Array.isArray(rep.kept) ? rep.kept : [];
    if (kept.length) toast(tn('common.undoneCuesKept', kept.length, { names: I18N.list(kept) }));
    else toast(done || t('common.undone'));
    return !changed.length;
  } catch (e) { undoFailed(e); return false; }
}
/** an undo that could not be done, said; one refused because the rekordbox connection is off comes with the way to turn it on */
function undoFailed(e) {
  toast(t('common.undoFailed', { msg: errText(e) }), true, 0, e && e.code === 'rb_off' && typeof rbOffAct === 'function' ? rbOffAct() : null);
}
/** a track's history (with its file's), or a file's: the last changes, Undo on the newest one */
async function openHistory(id, file, title) {
  let h;
  try { h = await api('/api/history', { id: id == null ? '' : id, file: file || '' }); }
  catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
  const line = e => {
    const what = t('common.history.kind.' + e.kind, e.vars || {});
    const when = new Date(e.at).toLocaleString(I18N.lang === 'pl' ? 'pl-PL' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const btn = e.can_undo ? `<button class="btn btn-sm" data-k="${esc(e.key)}" data-at="${e.at}">${icon('undo')}${esc(t(e.original ? 'common.history.original' : 'common.undo'))}</button>` : '';
    return `<div class="opt" style="cursor:default${e.undone ? ';opacity:.55' : ''}">${icon(e.undone ? 'undo' : 'history', 'lead')}
      <span class="opt-main"><span class="fn">${esc(what)}</span><span class="fi">${esc(when)}${e.undone ? ' · ' + esc(t('common.history.undone')) : ''}</span></span>${btn}</div>`;
  };
  dialog({
    title: th('common.history.title'),
    sub: title ? esc(title) : '',
    body: `<div class="optlist">${h.entries.length ? h.entries.map(line).join('') : emptyHtml({ ico: 'history', title: th('common.history.empty'), text: th('common.history.emptyText') })}</div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.close'))}</button>`,
    open(dlg, done) { dlg.querySelectorAll('[data-k]').forEach(b => b.onclick = () => done({ key: b.dataset.k, at: Number(b.dataset.at) })); },
  }).then(async r => { if (r && r.key) { await undoRefs([r]); openHistory(id, file, title); } });
}
/** a row's own Undo: the last change of this track or file (last_undo from the server), in the title line;
 *  its label names the kind of change (Undo rename), the tooltip the change itself */
function undoChip(lu) {
  if (!lu) return '';
  const what = t('common.history.kind.' + lu.kind, lu.vars || {});
  return `<button class="row-undo" data-k="${esc(lu.key)}" data-at="${lu.at}" onclick="event.stopPropagation();undoRefs([{ key: this.dataset.k, at: Number(this.dataset.at) }])" title="${esc(t('common.undoWhat', { what }))}">${icon('undo')}<span>${esc(I18N.has('common.undoShort.' + lu.kind) ? t('common.undoShort.' + lu.kind) : t('common.undo'))}</span></button>`;
}
/** how a one-file run names its file: by its key in a playlist, by its path in the whole collection */
const oneFile = key => scopeAll() ? { files: [((DATA.loose || []).find(r => r.name === key) || {}).path || key] } : { only: key };
/** Write tags in one file, from its row: a file whose own name would be replaced goes to Prepare,
 *  where that is decided; a file with nothing to write says so. `note`: said after the result (the
 *  playlist that was opened for it) */
async function tagOne(key, { note = '' } = {}) {
  const said = msg => note ? msg + ' · ' + note : msg;
  try {
    const one = oneFile(key), p = await api('/api/tag', { preview: true, ...one });
    // only in the cloud: writing would download it (the row's label said so)
    if (!p.writes && p.cloud_only) return void toast(tn('common.cloud.none', p.cloud_only), true);
    if (!p.writes) {
      // the Needs tags label was out of date (tags written since, by DJ HQ or another app): show the files as they are now
      try { DATA = await api('/api/rescan', {}); } catch { /* the toast still says why */ }
      if (typeof COLL !== 'undefined' && COLL && typeof loadCollection === 'function') try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
      render();
      return void toast(t('common.tagOne.nothing'));
    }
    if ((p.replaces || []).length) { toast(said(t('common.tagOne.ask'))); return void go('prepare'); }
    const v = await api('/api/tag', one);
    const rep = v.tag_report || {};
    DATA = v;
    if (typeof COLL !== 'undefined' && COLL && typeof loadCollection === 'function') try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
    render();
    if ((rep.error_items || []).length) toast(t('common.error', { msg: errText(rep.error_items[0]) }), true);
    else toast(said(t('common.tagOne.done')), false, 0, undoAction(rep.undo));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** Convert one file for the target player (Collection's row menu, Prepare's rows for files in no playlist): the
 *  original is kept, the toast offers Undo. The server decides what happens by the conversion rules. */
async function convertOne(key, { note = '' } = {}) {
  if (typeof ppConvertOneAsk === 'function' && !(await ppConvertOneAsk(key, note))) return;   // pages/prepare.js
  if (typeof ppTrying === 'function') ppTrying([key]);   // Prepare marks a failed file until the next attempt
  const said = msg => note ? msg + ' · ' + note : msg;
  try {
    DATA = await qTask(t('app.queue.convert'), () => api('/api/convert', oneFile(key)));
    const rep = DATA.convert_report || {};
    if (typeof ppNoteFails === 'function') ppNoteFails(rep);
    if (typeof COLL !== 'undefined' && COLL && typeof loadCollection === 'function') try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
    render();
    if ((rep.error_items || []).length) toast(t('common.error', { msg: errText(rep.error_items[0]) }), true);
    else if (rep.done) toast(said(t('common.convertOne.done')), false, 0, undoAction(rep.undo));
    else toast(said(t(rep.skipped ? 'common.convertOne.skipped' : 'common.convertOne.nothing')));
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** the sentence under a file's Convert item: the target player's name when it is known */
function convertOneHint() {
  const p = ((DATA.devices || []).find(d => d.id === DATA.device) || {}).label;
  return p ? t('common.convertOne.hint', { player: p }) : t('common.convertOne.hintAny');
}
/** Show in folder for a row's file (Finder or Explorer; the desktop app only): a menu item, or none */
function revealItem(p) {
  if (!p || !DATA || !DATA.can_reveal) return null;
  return { label: t('common.showInFolder'), icon: 'folder', onclick: () => api('/api/reveal', { path: p }).catch(e => toast(t('common.error', { msg: errText(e) }), true)) };
}
/** the menu under a "Needs tags" label: write them now, or go to Prepare */
function tagMenu(anchor, key) {
  showMenu(anchor, [
    { label: t('common.tagOne.now'), icon: 'tag', onclick: () => tagOne(key) },
    { label: t('common.tagOne.prepare'), icon: 'sliders', hint: t('common.tagOne.prepareHint'), onclick: () => go('prepare') },
  ], { align: 'left' });
}

/** Rename files: the playlist's files (or `keys`, one row's file) under one name pattern; `opts.loose`:
 *  the files in no playlist too (Prepare). The list shows each old name over its new one; a name another
 *  file has already is shown and left alone. rekordbox keeps cues and playlists when its connection is on
 *  (its rows follow the new names). `opts.picked`: exactly these files, in any scope (Collection's
 *  selection); `opts.done(report)` then says the result instead of the toast; `opts.note`: said after it. */
async function openRename(keys, opts = {}) {
  let pattern = DATA.rename_pattern || 'at', plan = null;
  const what = () => ({ pattern, keys: keys || [], ...(opts.loose ? { loose: true } : {}), ...(opts.picked ? { picked: true } : {}) });
  const said = msg => opts.note ? msg + ' · ' + opts.note : msg;
  const load = async () => { plan = await api('/api/rename', { preview: true, ...what() }); };
  try { await load(); } catch (e) { return void toast(t('common.error', { msg: errText(e) }), true); }
  const ok = () => plan.items.filter(x => !x.conflict).length;
  const listHtml = () => {
    if (!plan.items.length) return emptyHtml({ ico: 'checkCircle', kind: 'green', title: th('common.rename.noneTitle'),
      text: plan.skipped.length ? tnh('common.rename.skippedText', plan.skipped.length) : th('common.rename.noneText') });
    return plan.items.map(x => `<div class="opt" style="cursor:default${x.conflict ? ';opacity:.6' : ''}">${icon(x.conflict ? 'alert' : 'pencil', 'lead')}
      <span class="opt-main"><span class="fi" title="${esc(x.from)}" style="text-decoration:line-through">${esc(x.from_name)}</span>
      <span class="fn" title="${esc(x.to)}">${esc(x.to_name)}</span>${x.loose && !scopeAll() ? `<span class="fi">${esc(t('prepare.list.noPl'))}</span>` : ''}${x.conflict ? `<span class="fi">${esc(t('common.rename.conflict.' + x.conflict))}</span>` : ''}</span></div>`).join('');
  };
  const rbHtml = () => `<p class="hint" style="margin:10px 0 0">${icon(plan.rb_on ? 'checkCircle' : 'alert')} ${esc(t(plan.rb_on ? 'common.rename.rbOn' : 'common.rename.rbOff'))}</p>`;
  const patterns = () => (plan.patterns || ['at', 'ta', 'kat']).map(p => `<option value="${p}"${p === pattern ? ' selected' : ''}>${esc(t('common.rename.pattern.' + p))}</option>`).join('');
  return dialog({
    title: th('common.rename.title'),
    sub: keys && keys.length === 1 ? esc(t('common.rename.subOne')) : th('common.rename.sub'),
    body: `<div class="select-wrap" style="width:100%"><select id="rn-pat" aria-label="${esc(t('common.rename.patternLabel'))}">${patterns()}</select></div>
           <div id="rn-rb">${rbHtml()}</div>
           <div class="optlist" id="rn-list" style="margin-top:10px">${listHtml()}</div>`,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" data-a="go"${ok() ? '' : ' disabled'}>${icon('pencil')}<span id="rn-go">${esc(tn('common.rename.go', ok()))}</span></button>`,
    open(dlg, done) {
      const go = dlg.querySelector('[data-a=go]');
      const paint = () => {
        dlg.querySelector('#rn-list').innerHTML = listHtml();
        dlg.querySelector('#rn-rb').innerHTML = rbHtml();
        dlg.querySelector('#rn-go').textContent = tn('common.rename.go', ok());
        go.disabled = !ok();
      };
      dlg.querySelector('#rn-pat').onchange = async e => {
        pattern = e.target.value;
        try { await load(); paint(); } catch (err) { toast(t('common.error', { msg: errText(err) }), true); }
      };
      go.onclick = () => done({ go: true });
    },
  }).then(async r => {
    if (!r || !r.go) return;
    try {
      const v = await api('/api/rename', what());
      const rep = v.rename_report || {}; delete v.rename_report;
      DATA = v;
      if (typeof COLL !== 'undefined' && COLL && typeof loadCollection === 'function') try { await loadCollection({ quiet: true }); } catch { /* the view is enough */ }
      render();
      if (opts.done) return void opts.done(rep);
      if ((rep.error_items || []).length) toast(t('common.error', { msg: errText(rep.error_items[0]) }), true);
      // another computer took the music folder over meanwhile: the files done so far, and why it stopped
      else if (rep.stopped) toast(tn('common.rename.done', rep.done || 0) + ' ' + t('common.runStopped', { msg: errText(rep.stopped) }), true, 0, undoAction(rep.undo));
      else toast(said(tn('common.rename.done', rep.done || 0) + (rep.rb_on && rep.done ? ' · ' + t('common.rename.rbQueued') : '')), false, 0, undoAction(rep.undo));
    } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
  });
}

/** "Free DL doesn't work now" on a track's link (dead: false takes the mark off) */
async function markDlDead(id, url, dead = true) {
  try {
    const v = await api('/api/dl-dead', { id, url, dead });
    const ref = v.undo_ref, same = v.unchanged; delete v.undo_ref; delete v.unchanged;
    DATA = v; render();
    if (!same) toast(t(dead ? 'common.dlDead.done' : 'common.dlDead.alive'), false, 0, undoAction(ref));
    if (dead) buyLookupRun();   // the page's "Free Download" banner may hold the link that works
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}

/** the playlist track that has this link, '' when none or more than one has it */
function trackOfLink(url) {
  const ts = ((typeof DATA !== 'undefined' && DATA && DATA.tracks) || []).filter(r => (r.links || []).some(l => l.url === url));
  return ts.length === 1 ? ts[0].id : '';
}
async function freeDownload(url, btn, opts = {}) {
  const id = opts.id || (btn && btn.dataset.direct) || '';
  const direct = btn && btn.dataset.id ? btn.dataset.direct : id;   // a button with data-id names its track also when the link is no direct file
  if (!id && !ownFetch(linkOf(url))) return false;
  if (btn && btn.classList.contains('busy')) return true;
  if (btn) { btn.classList.add('busy'); btn.dataset.was = btn.innerHTML; btn.innerHTML = '<span class="spin"></span>'; }
  let name = opts.name || (btn && btn.dataset.name);
  if (!name) try { name = decodeURIComponent(url.split(/[?#]/)[0].split('/').filter(Boolean).pop() || url); } catch { name = url; }
  let out = 'failed', tid = '';
  try {
    const r = await qTask(opts.parent ? name : t('app.queue.download', { name }), async (task) => {
      task.dl = { url, id, name };   // Open in browser and Retry on a failed row
      // the link goes with its track: the file that comes is bound to that track in the inbox
      tid = id || opts.track || trackOfLink(url);
      const r = await api('/api/fetch-link', { id: tid, url });
      if (r.file) task.msg = r.file.split(/[\\/]/).pop();
      else if (!r.unsupported) { task.status = 'failed'; task.msg = t(opts.parent ? 'app.queue.noFileBulk' : 'app.queue.noFile'); }
      return r;
    }, { parent: opts.parent, task: opts.task });
    if (r.unsupported) return opts.bulk ? 'failed' : false;   // no Electron window (headless): let the browser have it
    out = r.file ? 'ok' : 'nofile';
    if (r.file) {
      inboxSoon();   // the Downloaded count goes up now, not when that page is opened
      // the row stops offering the link while the file is looked at (an auto-move with a conversion takes a while)
      if (tid !== '') { FREEDL_GOT.set(String(tid), { name: r.file.split(/[\\/]/).pop(), at: Date.now() }); render(); }
    }
    if (opts.bulk) return out;
    if (r.file) toast(t('app.freedl.saved', { name: r.file.split(/[\\/]/).pop() }), false, 8000);
    else {
      // no file came: the link may be dead; one click marks it so (the browser shows the page meanwhile).
      // A link a search found (l.pick) can't be marked: it is taken away instead, as the row menu's "Wrong link" does
      const tid = opts.track || id || trackOfLink(url);
      const row = ((DATA && DATA.tracks) || []).find(x => String(x.id) === String(tid));
      const l = row && (row.links || []).find(x => x.url === url);
      toast(t(direct ? 'app.freedl.noFileDirect' : 'app.freedl.noFile'), false, 9000,
        !tid ? null : l && l.pick ? { label: t('playlist.menu.linkNo'), icon: 'x', onclick: () => prpSay(row.id, l.pick, 'no') }
          : { label: t('common.dlDead.mark'), icon: 'xCircle', onclick: () => markDlDead(tid, url) });
      window.open(url, '_blank', 'noopener');
    }
  } catch (e) {
    if (opts.bulk) return 'failed';
    if (e && e.code === 'dl_stopped') return true;   // Stop was pressed: no page opens for it
    toast(t('app.freedl.failed', { msg: errText(e) }), true);
    window.open(url, '_blank', 'noopener');   // it did not work out: let the user have the page
  } finally {
    if (btn) { btn.classList.remove('busy'); if (btn.dataset.was) btn.innerHTML = btn.dataset.was; }
  }
  return opts.bulk ? out : true;
}
/** End every free download in flight: each one gives up and its task says Stopped. Plain fetch: a Stop must not wait for the busy count. */
function dlStopAll() {
  fetch('/api/free-download/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
}

// one listener for every Free DL button that carries data-freedl (the playlist rows)
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[data-freedl]');
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  // false: nothing here can fetch it (no desktop app, or a link the app no longer knows): the link opens in the browser
  freeDownload(a.dataset.freedl, a, a.dataset.id ? { id: a.dataset.id } : {}).then(r => { if (r === false) window.open(a.dataset.freedl, '_blank', 'noopener'); });
});

/* ---------- the release card: SoundCloud's "Free Download" banner of Missing tracks without a working free link ----------
   The server looks the cards up a few at a time (core.scBuyLookup: throttled, each track at most once a week) and
   answers a fresh view when a link turned up. Plain fetch, not api(): a background lookup must not count as busy. */
let BUY_ON = false;
async function buyLookupRun() {
  if (BUY_ON || !DATA || !DATA.ready) return;
  // the server picks the ones without a working free link or with only the purchase button's gate
  const ids = DATA.tracks.filter(r => !r.have && !r.na && !(r.links || []).some(l => l.kind === 'free' && (l.direct || l.sc_dl))).map(r => r.id);
  if (!ids.length) return;
  BUY_ON = true;
  try {
    const r = await fetch('/api/buy-lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) }).then(x => x.json());
    // mid-action the view stays (that action answers its own); the next refresh shows the link
    if (r && r.changed && r.view && r.view.ready && r.view.active === DATA.active && !busy() && !MENU) { DATA = r.view; render(); }
  } catch { /* offline or closing: the next refresh tries again */ }
  finally { BUY_ON = false; }
}

/* ---------- the link search: tracks without a good link are looked up in the background ----------
   The server does the work (src/linksearch.ts: SoundCloud and Bandcamp), tracks without any link first.
   Here: a card in the corner while it runs (hidden with its x until the next run), a "Searching" mark on
   the rows, and every link and suggestion in its row as soon as it is found. Plain fetch, not api(): a
   background run must not count as busy. */
let BC = null, BC_ON = false, BC_HIDE = false;   // the last progress; followed right now; card closed for this run
const bcPending = id => !!(BC && BC.running && BC.pending.includes(id));
async function bandcampRun({ force = false } = {}) {
  if (!DATA || !DATA.ready || (DATA.settings && !DATA.settings.bandcamp)) return null;
  try {
    const run = await fetch('/api/bandcamp/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }) }).then(r => r.json());
    if (!run.running || BC_ON) return run;   // nothing to do, or it joined the run followed already
    BC_ON = true; BC_HIDE = false;
    qTask(t('app.queue.bandcamp'), bcFollow, { quiet: true }).catch(() => {}).finally(() => { BC_ON = false; });
    return run;
  } catch { return null; }   // the server is closing, or offline: the next refresh tries again
}
/** the Tasks list's lines for a link search: each track looked up, then the one being looked up */
function bcItems(p) {
  const items = (p.log || []).map(x => x.err
    ? { label: x.name, status: 'failed', msg: x.err }
    : x.found ? { label: x.name, status: 'done', msg: x.found } : { label: x.name, status: 'miss', msg: t('app.queue.linkMiss') });
  if (p.running && p.now) items.push({ label: p.now, status: 'running', msg: '' });
  return items;
}
async function bcFollow(task) {
  const get = () => fetch('/api/bandcamp/progress').then(r => r.json());
  let miss = 0;
  try {
    for (;;) {
      let p;
      try { p = await get(); miss = 0; } catch (e) { if (++miss > 5) throw e; await new Promise(r => setTimeout(r, 2000)); continue; }
      const was = BC; BC = p;
      task.done = p.done; task.total = p.total; task.items = bcItems(p); qRender(); bcCard();
      bcRows(was);
      if (!p.running) break;
      await new Promise(r => setTimeout(r, 1500));
    }
    task.msg = tn('app.queue.bandcampFound', BC.found);
    const stopped = BC.error ? t('app.queue.bandcampStopped', { name: I18N.list(BC.stopped) }) : '';
    if (stopped) { task.status = 'failed'; task.msg = stopped + ' ' + task.msg; }
    if (!BC_HIDE) toast(stopped || t('app.bc.end', { found: task.msg }), false, 6000);
  } finally {
    if (BC) BC.running = false;
    bcCard();
    bcRows(null);
  }
}
/** put what the run found into the rows (links, when each source was asked, suggestions); redraw when
 *  something on them changed and the user is not mid-action */
let BC_DIRTY = false;
function bcRows(was) {
  if (!DATA || !DATA.tracks || !BC) return;
  const rows = new Map(DATA.tracks.map(r => [String(r.id), r]));
  const put = (id, key, value) => {
    const r = rows.get(String(id));
    if (r && JSON.stringify(r[key]) !== JSON.stringify(value)) { r[key] = value; BC_DIRTY = true; }
  };
  for (const [id, links] of Object.entries(BC.links || {})) put(id, 'links', links);
  // only an answered track gets a date: one whose lookup failed keeps what it had
  for (const [id, at] of Object.entries(BC.checked || {})) { put(id, 'sc_at', at.sc_at); put(id, 'bc_at', at.bc_at); }
  for (const [id, list] of Object.entries(BC.proposals || {})) put(id, 'proposals', list);
  if (!was || was.running !== BC.running || was.pending.join() !== BC.pending.join() || was.now_id !== BC.now_id && (bcPending(BC.now_id) || was.pending.includes(was.now_id))) BC_DIRTY = true;
  bcFlush();
}
function bcFlush() {
  if (!BC_DIRTY) return;
  if (!busy() && !MENU) { BC_DIRTY = false; return render(); }
  if (!BC.running) setTimeout(bcFlush, 3000);   // the run is over: no further tick brings it
}
function bcCard() {
  let el = $('#bc-card');
  if (!BC || !BC.running || BC_HIDE) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'bc-card'; el.setAttribute('role', 'status');
    el.innerHTML = `<span class="spin"></span><div class="bc-main"><b></b><div class="bc-now"></div><div class="q-bar"><i></i></div></div>
      <button class="btn btn-ghost btn-sm btn-icon">${icon('x')}</button>`;
    el.querySelector('button').onclick = () => { BC_HIDE = true; bcCard(); };
    document.body.appendChild(el);
  }
  el.querySelector('button').title = t('app.bc.hide');
  el.querySelector('b').textContent = t('app.bc.title', { n: I18N.num(BC.done), total: I18N.num(BC.total) }) + ' · ' + tn('app.queue.bandcampFound', BC.found);
  el.querySelector('.bc-now').textContent = BC.now;
  el.querySelector('i').style.width = Math.round(100 * BC.done / Math.max(1, BC.total)) + '%';
}

/* ---------- playlist refresh: on launch, every 15 min while visible, on demand ----------
   What DJ HQ knows about a playlist's freshness is kept per library (FRESH[id]). The wide sidebar's status
   line, the rail's button, the narrow window's strip and the "Playlist status" popover all draw from
   plStatus(). Only a fetch confirmed for the same library id with a ready view counts as checked: reading
   the saved snapshot, switching playlists or rescanning the folders does not. */
const FRESH = {};
/** one library's freshness: ok (when a fetch for it last succeeded, this session only), tried (the last
 *  attempt), err (that attempt's error, '' after a success), unread (tracks SoundCloud didn't answer for),
 *  busy (the request in flight: one per library), manual (someone asked for this one) */
const freshOf = id => FRESH[id] || (FRESH[id] = { ok: 0, tried: 0, err: '', unread: 0, busy: null, manual: false });
/** the active playlist's status, resolved in this order: no library, no link, fetching, failed with no data,
 *  failed with saved data, never fetched, the saved snapshot, checked, checked with unread tracks.
 *  { kind, tone ('' | 'amber' | 'red' | 'green'), text, short (the narrow strip's label; urgent ones only), err, at } */
function plStatus() {
  if (!DATA || !DATA.active || !(DATA.libraries || []).length) return { kind: 'none', tone: '', text: '' };
  const f = freshOf(DATA.active);
  if (DATA.link_missing) return { kind: 'link', tone: 'amber', text: t('app.fresh.linkMissing') };
  if (fetchOff()) return { kind: 'saved', tone: '', text: t(DATA.ready ? 'app.fresh.saved' : 'app.fresh.never') };   // no fetch to offer
  if (f.busy) return { kind: 'busy', tone: '', text: t('app.fresh.fetching') };
  if (f.err) return DATA.ready
    ? { kind: 'stale', tone: 'red', text: t('app.fresh.stale'), short: t('app.fresh.shortFailed'), err: f.err, at: f.ok }
    : { kind: 'failed', tone: 'red', text: t('app.fresh.failed'), short: t('app.fresh.shortFailed'), err: f.err };
  if (!DATA.ready) return { kind: 'never', tone: '', text: t('app.fresh.never') };
  if (!f.ok) return { kind: 'saved', tone: '', text: t('app.fresh.saved') };
  if (f.unread > 0) return { kind: 'partial', tone: 'amber', text: t('app.fresh.partial', { time: fmtTime(f.ok), n: I18N.num(f.unread) }),
    short: t('app.fresh.shortUnread', { n: I18N.num(f.unread) }) };
  return { kind: 'ok', tone: 'green', text: t('app.fresh.checked', { time: fmtTime(f.ok) }) };
}
/** a fetch for library `id` answered `view` (refresh, a new library, a new link): checked only when the view is
 *  that library's and ready; returns whether it was */
function freshDone(id, view) {
  if (!view || view.active !== id) return false;
  const f = freshOf(id);
  f.err = '';
  if (!view.ready) return false;
  f.ok = Date.now(); f.unread = (view.fetch_report && view.fetch_report.unreadable) || 0;
  return true;
}
/** " · 3 tracks could not be read" after a fetch that SoundCloud didn't fully answer (view.fetch_report), for toasts */
function unreadableNote(r) {
  const n = r && r.unreadable || 0;
  return (n ? ' · ' + tn('app.status.unreadable', n) : '') + (r && cutText() ? ' · ' + cutText() : '');
}
/** "Apple Music shows only the first 300 tracks" for a playlist its service cuts there (`cut`; the open one by default), else "" */
function cutText(lib = (DATA && DATA.libraries || []).find(l => l.id === DATA.active)) {
  const src = lib && lib.cut ? extSource(lib) : null;
  return src ? tn('app.status.cut', lib.cut, { service: src.tag }) : '';
}
/** the first element of `sel` that is on screen (one control per width: the others are display: none) */
const shownOf = sel => [...document.querySelectorAll(sel)].find(el => el.getClientRects().length > 0) || null;
/** a selector that finds the same control again after a redraw, or null */
function focusKey(el) {
  if (!el || el === document.body || !el.getAttribute) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  for (const at of ['data-stat', 'data-fetch', 'data-page', 'data-id'])
    if (el.hasAttribute(at)) return `[${at}="${CSS.escape(el.getAttribute(at))}"]`;
  return null;
}
/** run a redraw and give the focus back to the same control when the redraw replaced it (a refresh in the
 *  background never takes the focus; render() keeps the list where it was). The focus inside a popover the
 *  redraw closed goes back to the popover's button. */
function keepFocus(fn) {
  const a = document.activeElement;
  const key = focusKey(MENU && a && MENU.contains(a) ? MENU._anchor : a);
  fn();
  if (!key || (a && document.contains(a) && a.getClientRects().length && document.activeElement === a)) return;
  const b = shownOf(key);
  if (b && document.activeElement !== b) b.focus({ preventScroll: true });
}

/** the status in every place that shows it: the wide sidebar's line, the rail's button and the narrow
 *  window's strip (an error or a partial read first, the update next to it). CSS shows one copy per width. */
function paintStatus() {
  const s = plStatus();
  const tone = s.tone ? ' tone-' + s.tone : '';
  const line = $('#sb-status');
  if (line) {
    line.hidden = s.kind === 'none';
    line.className = 'sb-status' + tone + (s.tone === 'red' ? ' err' : '');
    line.title = s.text;
    line.innerHTML = `<span class="dot" aria-hidden="true"></span><span class="trunc">${esc(s.text)}</span>`;
  }
  const strip = $('#ph-strip'), urgent = !!s.short, upd = !!UPD_SHOWN && !!UPDATE;
  if (strip) {
    const a = document.activeElement, had = strip.contains(a) ? a.getAttribute('data-stat') : null;
    strip.innerHTML = (urgent ? `<button type="button" class="btn btn-sm strip-btn${tone}" data-stat="pl" aria-haspopup="dialog" onclick="plStatusPop(this)" title="${esc(s.text)}"><span class="dot" aria-hidden="true"></span><span class="trunc">${esc(s.short)}</span></button>` : '')
      + (upd ? `<button type="button" class="btn btn-sm strip-btn" data-stat="upd" aria-haspopup="dialog" onclick="updPop(this)">${icon(updIcon())}<span class="trunc">${esc(updShort())}</span></button>` : '');
    strip.hidden = !urgent && !upd;
    if (had) { const b = shownOf(`[data-stat="${had}"]`); if (b) b.focus({ preventScroll: true }); }
  }
  const rail = $('#btn-plstatus');
  if (rail) {
    rail.hidden = s.kind === 'none' || urgent;   // the strip carries an urgent status: one control for it
    rail.className = 'btn btn-ghost btn-icon sb-plinfo' + tone;
    rail.title = t('app.fresh.title') + ': ' + s.text;
  }
  // the no-data page's fetch button says it is fetching; a second press joins the same request
  document.querySelectorAll('[data-fetch]').forEach(b => {
    const on = s.kind === 'busy';
    b.setAttribute('aria-disabled', String(on));
    b.innerHTML = on ? spin(t('app.fresh.fetching')) : icon('refresh') + esc(t(b.getAttribute('data-fetch')));
  });
}

/** give the focus back to a status popover's button, or to the control that shows the same thing at this width */
function popBack(anchor) {
  const key = anchor && anchor.getAttribute ? anchor.getAttribute('data-stat') : null;
  const b = anchor && document.contains(anchor) && anchor.getClientRects().length ? anchor
    : key ? shownOf(`[data-stat="${key}"]`) : null;
  if (b) b.focus({ preventScroll: true });
}
/** a status popover is a small dialog: the focus goes to its first control, Escape closes it and gives the
 *  focus back to its button */
function popWire(m, anchor, label) {
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', label); m.tabIndex = -1;
  m._stat = anchor.getAttribute('data-stat');
  m.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); popBack(anchor); } });
  const first = m.querySelector('button:not([disabled]), summary, a[href]');
  (first || m).focus({ preventScroll: true });
}
/** "Playlist status": the playlist's name, what DJ HQ knows, the reason of a failure and the one action
 *  it needs; on request the collection's folders with their full paths */
function plStatusPop(anchor) {
  if (!DATA) return;
  const s = plStatus(), lib = (DATA.libraries || []).find(l => l.id === DATA.active);
  const roots = (DATA.collection && DATA.collection.roots) || [];
  const act = s.kind === 'link' ? (typeof stChangeLink === 'function' ? `<button type="button" class="btn btn-sm btn-primary" data-a="link">${icon('link')}${esc(t('common.changeLink'))}</button>` : '')
    : s.kind === 'failed' || s.kind === 'stale' ? `<button type="button" class="btn btn-sm btn-primary" data-a="fetch">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`
    : s.kind === 'never' ? `<button type="button" class="btn btn-sm btn-primary" data-a="fetch">${icon('refresh')}${esc(t('app.fresh.fetch'))}</button>` : '';
  const m = showPopover(anchor, `<div class="pls">
      <div class="pls-h">${esc(t('app.fresh.title'))}</div>
      ${lib ? `<div class="pls-name">${esc(lib.name)}</div>` : ''}
      <p class="pls-text${s.tone ? ' tone-' + s.tone : ''}"><span class="dot" aria-hidden="true"></span><span>${esc(s.text)}</span></p>
      ${s.err ? `<p class="pls-why">${errHtml(s.err)}</p>` : ''}
      ${s.kind === 'stale' && s.at ? `<p class="pls-last">${esc(t('app.fresh.lastChecked', { time: fmtTime(s.at) }))}</p>` : ''}
      ${act ? `<div class="pls-acts">${act}</div>` : ''}
      ${roots.length ? `<details class="pls-dirs"><summary>${esc(tn('app.fresh.folders', roots.length))}</summary><ul>${roots.map(r =>
        `<li><span class="pls-path">${esc(r.path)}</span>${r.subfolders ? ` <span class="faint">${esc(t('app.lib.withSubfolders'))}</span>` : ''}</li>`).join('')}</ul></details>` : ''}
    </div>`, { cls: 'pls-pop' });
  if (!m) return;   // the same button again: closed
  popWire(m, anchor, t('app.fresh.title'));
  const fb = m.querySelector('[data-a=fetch]'); if (fb) fb.onclick = () => { closeMenu(); popBack(anchor); manualRefresh(); };
  const lb = m.querySelector('[data-a=link]'); if (lb) lb.onclick = () => { closeMenu(); stChangeLink(); };
}
/** a width change closes an open popover (resize): the focus goes to the control that shows the same thing
 *  at the new width (the rail and the strip below 1040 px, the sidebar's line and card above) */
const NARROW_MQ = typeof matchMedia === 'function' ? matchMedia('(max-width: 1040px)') : null;
if (NARROW_MQ && NARROW_MQ.addEventListener) NARROW_MQ.addEventListener('change', () => {
  const a = document.activeElement;
  const stat = MENU && MENU._stat ? MENU._stat : a && a.closest && a.closest('[data-stat]') ? a.closest('[data-stat]').getAttribute('data-stat') : null;
  if (!stat) return;
  setTimeout(() => { const b = shownOf(`[data-stat="${stat}"]`); if (b) b.focus({ preventScroll: true }); }, 0);
});

async function refreshPlaylist({ manual = false } = {}) {
  if (!DATA) return;
  // nothing to fetch (the whole collection, SoundCloud turned off, a playlist imported without its link):
  // a manual refresh still rescans the folders
  if (scopeAll() || fetchOff() || DATA.link_missing) {
    paintStatus();
    if (manual) {
      try {
        DATA = await api('/api/rescan', {}); render(); toast(t(DATA.link_missing ? 'app.safety.rescanned' : 'app.lib.rescanned'));
        if (PAGE === 'collection' && typeof loadCollection === 'function') loadCollection({ quiet: true });
      } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
    }
    return;
  }
  if (!DATA.active || !(DATA.libraries || []).length) return;
  const id = DATA.active, f = freshOf(id);
  if (f.busy) { if (manual) f.manual = true; return f.busy; }   // one request per library: a second ask joins it
  if (!manual) {
    if (document.hidden) return;
    if (busy()) {   // user is mid-action: try again in a minute
      if (!RETRY) RETRY = setTimeout(() => { RETRY = null; refreshPlaylist(); }, 60 * 1000);
      return;
    }
  }
  f.manual = manual; f.tried = Date.now();
  f.busy = refreshRun(id, f);
  paintStatus();   // "Fetching playlist…" (busy is set only now: refreshRun runs up to its first await before)
  return f.busy;
}
/** one fetch of library `id`; an answer that comes after the user switched to another playlist never
 *  replaces that one's view or status */
async function refreshRun(id, f) {
  const before = DATA.ready ? new Set(DATA.tracks.map(tr => tr.id)) : null;
  let fresh = null, err = null;
  try { fresh = await api('/api/refresh', {}); } catch (e) { err = e; }
  if (fresh && typeof ntKnow === 'function') ntKnow(fresh.notices);   // also when nothing below redraws the page
  const manual = f.manual;
  f.busy = null; f.manual = false;
  const here = !!DATA && DATA.active === id;
  if (err) {
    f.err = err;
    if (err.code === 'td_expired' && typeof tdExpired === 'function') tdExpired();   // the login ended: ask what it is now, redraw its card
    if (!here) return;
    if (manual) toast(t('app.status.fetchFailed', { msg: errText(err) }), true);
    if (!DATA.ready) keepFocus(render);   // the no-data state shows the reason
    else paintStatus();
    return;
  }
  if (!here || fresh.active !== id) { paintStatus(); return; }
  DATA = fresh;
  const checked = freshDone(id, fresh);
  if (manual || !busy()) keepFocus(render); else paintStatus();
  bandcampRun();
  if (typeof beatportRun === 'function') beatportRun();
  buyLookupRun();
  if (typeof loadInbox === 'function') loadInbox();     // new downloads may have landed meanwhile
  const unread = unreadableNote(fresh.fetch_report);
  let diff = '';
  if (before && fresh.ready) {
    const now = new Set(fresh.tracks.map(tr => tr.id));
    const added = fresh.tracks.filter(tr => !before.has(tr.id)).length;
    const removed = [...before].filter(x => !now.has(x)).length;
    if (added || removed) diff = t('app.status.diff', { added: I18N.num(added), removed: I18N.num(removed) });
  }
  // the toast says what the status line says: "refreshed" only for a fetch that counts as a check (a view
  // that is not ready leaves the playlist unchecked, and the toast says so in the status line's words)
  // tracks gone from SoundCloud are the one thing to say then
  const gone = fresh.fetch_report && fresh.fetch_report.gone || 0;
  if (gone) toast(tn('notices.kind.sc_gone.title', gone), false, 9000, typeof ntShow === 'function' ? { label: t('notices.show'), icon: 'bell', onclick: () => ntShow() } : null, 'info');
  else if (manual) {
    if (checked) toast((diff ? t('app.status.refreshedDiff', { diff }) : t('app.status.refreshed')) + unread);
    else toast(plStatus().text, false, 0, null, 'info');   // not a confirmed check: no success mark either
  }
  else if (checked && diff) toast(t('app.status.updated', { diff }));
}

/* ---------- popover menu ----------
   showMenu(anchorEl, [{ label, icon, onclick, danger, checked, toggle, disabled, hint, detail, aria }, '-', { label, header: true }])
   checked: one of a set of choices (menuitemradio); with toggle: true an option of its own, on or off
   (menuitemcheckbox).
   detail: plain-text lines under a bold label (each two lines at most until the item has the pointer or the
   focus, then whole); aria: the item's full name for a screen reader.
   Menus, popovers and the queue panel share one placement (placeLayer): inside the window with 8 px to
   spare, 4 px from the control, below when everything fits, else on the side with more room, and one
   scroll area with a strip at the edge that has more. A menu is driven by the keyboard as a menu (arrows,
   Home / End, Tab out, Esc back to its button); a popover keeps the plain Tab order of what it holds. */
let MENU = null;
let MENU_FOCUS = '';   // 'first' | 'last': ↓ / ↑ on a menu button opens the next menu with that item focused
/** pages with a native view over them (Discover) hide it while a menu or dialog is open */
function coverNative(on) { const pg = PAGES[PAGE]; pg && pg.onCover && pg.onCover(on); }
/** where an element is, so it can be found again after a redraw replaced it: its id, its onclick, its row */
function layerLoc(el) {
  if (!el || !el.getAttribute || !el.closest) return null;
  const tr = el.closest('.tr'), rows = tr ? [...document.querySelectorAll('#page-body .tr')] : [];
  return { id: el.id, click: el.getAttribute('onclick'), row: tr ? rows.indexOf(tr) : -1,
    list: typeof kitLoc === 'function' ? kitLoc(el) : null };   // in a listNav list: its row's key and place
}
/** the element itself while it is on the page; else the one a redraw put in its place (same id; in a listNav
 *  list the same row and control; same onclick); else the button of the row now at its place in the list, or
 *  of the last row; null when none */
function relocate(el, loc) {
  if (el && el.isConnected) return el;
  if (!loc) return null;
  if (loc.id) { const x = document.getElementById(loc.id); if (x) return x; }
  if (loc.list) { const x = kitRelocate(loc.list); if (x) return x; }
  if (loc.click) { const x = [...document.querySelectorAll('[onclick]')].find(e => e.getAttribute('onclick') === loc.click); if (x) return x; }
  if (loc.row >= 0) {
    const rows = [...document.querySelectorAll('#page-body .tr')], tr = rows[Math.min(loc.row, rows.length - 1)];
    if (tr) return tr.querySelector('.more') || tr.querySelector('button:not(:disabled)');
  }
  return null;
}
/** what Tab can reach; a <details> is reached by its summary, open or closed */
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), details > summary:first-of-type, [tabindex]';
/** the focusable elements the Tab key goes through, inside the top dialog while one is open. What a closed
 *  <details> holds besides its summary is out, and so is what is invisible: such an element may still have
 *  boxes, but it cannot take the focus */
function tabStops() {
  const ov = topOverlay();
  return [...(ov || document).querySelectorAll(FOCUSABLE)].filter(x => x.tabIndex >= 0 && x.getClientRects().length
    && !x.closest('.menu, [inert], [hidden], details:not([open]) > :not(summary:first-of-type)')
    && (!x.checkVisibility || x.checkVisibility({ visibilityProperty: true })));
}
/** the radios of one group (same name, same form) */
const radioGroup = (all, x) => all.filter(y => y.type === 'radio' && y.name === x.name && y.form === x.form);
/** the stops in the order Tab takes them: a group of radios is one stop, its checked radio (else its first).
 *  One pass picks each group's stop (groups by form, then name), a second keeps the order: linear, so a
 *  dialog with a thousand groups still answers Tab at once */
function tabOrder(all) {
  const pick = new Map();   // form (null: none) -> name -> the group's stop
  for (const x of all) {
    if (x.type !== 'radio' || !x.name) continue;
    let byName = pick.get(x.form);
    if (!byName) pick.set(x.form, byName = new Map());
    const was = byName.get(x.name);
    if (!was || (!was.checked && x.checked)) byName.set(x.name, x);
  }
  return all.filter(x => x.type !== 'radio' || !x.name || pick.get(x.form).get(x.name) === x);
}
/** the stop of `stops` after (dir 1) or before (-1) `el` in document order, null past either end. `el` need not
 *  be a stop itself (a heading with tabindex -1, a radio of a group, an element a redraw left out) */
function tabNext(stops, el, dir) {
  const i = stops.indexOf(el);
  if (i >= 0) return stops[i + dir] || null;
  if (!el || !el.compareDocumentPosition) return null;
  // a radio stands for its whole group: going on means leaving the group
  const skip = el.type === 'radio' && el.name ? new Set(radioGroup([...(el.form || document).querySelectorAll('input[type=radio]')], el)) : new Set([el]);
  const after = x => !!(el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
  const pool = stops.filter(x => !skip.has(x) && !x.contains(el) && !el.contains(x));
  return dir > 0 ? pool.find(after) || null : pool.filter(x => !after(x)).pop() || null;
}
/** Tab / Shift+Tab out of a menu: the control after (dir 1) or before (-1) its button */
function focusFrom(el, dir) {
  if (!el) return;
  (tabNext(tabOrder(tabStops()), el, dir) || el).focus();
}
/** whether keys belong to the layer of `el` (a dialog or an element in it): only the top dialog's do, and
 *  none while a menu is open. A dialog's own key handler on the document asks this first, so a
 *  confirmation over that dialog gets its Enter and Esc alone */
function layerOwns(el) {
  const ov = el && el.closest ? el.closest('.overlay') : null;
  return !!ov && topOverlay() === ov && !MENU;
}
/** close the open menu or popover; focus: back to its button (also when the keyboard was in it) */
function closeMenu(focus) {
  if (!MENU) return;
  const m = MENU; MENU = null;
  coverNative(false);
  const had = m.contains(document.activeElement);
  if (m._anchor) m._anchor.setAttribute('aria-expanded', 'false');
  m.classList.remove('show');
  setTimeout(() => m.remove(), 120);
  if ((focus === true || had) && !m._mouse) {
    if (m._stat) popBack(m._anchor);   // a status popover: its button, or the control that shows the same status at this width
    else { const a = relocate(m._anchor, m._loc); if (a) a.focus(); }
  }
}
/** the frame of a menu or popover: one scroll list between two edge strips (each shown while more is that way) */
function layerShell(anchor, cls, inner) {
  const m = document.createElement('div'); m.className = cls; m._anchor = anchor; m._loc = layerLoc(anchor);
  m.innerHTML = `<span class="menu-more up" aria-hidden="true">${icon('chevronUp')}</span><div class="menu-list">${inner}</div><span class="menu-more down" aria-hidden="true">${icon('chevronDown')}</span>`;
  return m;
}
/** the strips at the edges of a scrolling list: each shows while there is more that way */
function layerEdges(m) {
  const list = m.querySelector(':scope > .menu-list'); if (!list) return;
  const up = m.querySelector(':scope > .menu-more.up'), down = m.querySelector(':scope > .menu-more.down');
  const paint = () => {
    if (list.scrollHeight > list.clientHeight + 1) m.classList.add('scrolls');   // grown since it was placed
    up.classList.toggle('on', list.scrollTop > 1);
    down.classList.toggle('on', list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  };
  if (!list._edges) {
    list._edges = true;
    list.addEventListener('scroll', paint, { passive: true });
    list.addEventListener('mouseover', e => { if (e.target.closest && e.target.closest('.mi-rich')) paint(); });   // an item shown whole under the pointer
    m._paint = paint;
  }
  paint();
}
/** the keyboard's way to a menu item: the focus, the item whole when it has more to show (.open), in view */
function menuFocus(it) {
  const m = it.closest('.menu');
  if (m) m.querySelectorAll('.mi-rich.open').forEach(x => { if (x !== it) x.classList.remove('open'); });
  if (it.classList.contains('mi-rich')) it.classList.add('open');
  it.focus({ preventScroll: true });
  // in view by layout, not by what is drawn: the menu may still be scaling in when it opens on its last item
  const list = it.closest('.menu-list');
  if (list && it.offsetParent === list) {
    const pad = 6, top = it.offsetTop, bottom = top + it.offsetHeight;
    if (top - pad < list.scrollTop) list.scrollTop = Math.max(0, top - pad);
    else if (bottom + pad > list.scrollTop + list.clientHeight) list.scrollTop = bottom + pad - list.clientHeight;
  } else it.scrollIntoView({ block: 'nearest' });
  if (m && m._paint) m._paint();
}
/** put an open menu, popover or panel next to its anchor, all of it inside the window (8 px to spare):
 *  measured at the width its labels wrap to; below when everything fits, else on the side with more room
 *  (its height cut to that room, the list scrolls); with less than three commands' room on both sides, over
 *  the anchor within the window. opts.align 'right' lines its right edge up with the anchor's */
function placeLayer(m, anchor, opts = {}) {
  const E = 8, GAP = 4, de = document.documentElement;
  const W = de.clientWidth || window.innerWidth, H = de.clientHeight || window.innerHeight;
  m.classList.remove('scrolls'); m.style.maxHeight = ''; m.style.left = '0px'; m.style.top = '0px';
  const r = anchor.getBoundingClientRect();
  const mw = Math.min(m.offsetWidth, W - 2 * E), need = m.offsetHeight;
  const below = H - E - (r.bottom + GAP), above = r.top - GAP - E;
  const min = 3 * 34 + 36;   // three commands, the padding and the two strips
  let y, room = null;
  if (need <= below) y = r.bottom + GAP;
  else if (below < min && above < min) { room = H - 2 * E; y = Math.max(E, Math.min(r.bottom + GAP, H - E - Math.min(need, room))); }
  else if (below >= above) { room = below; y = r.bottom + GAP; }
  else { room = above; y = r.top - GAP - Math.min(need, room); }
  let x = opts.align === 'right' ? r.right - mw : r.left;
  x = Math.max(E, Math.min(x, W - E - mw));
  if (room != null && need > room) m.classList.add('scrolls');
  // never past the window's bottom edge, also when an item grows later (an unmatch target shown whole)
  m.style.maxHeight = Math.floor(Math.min(room != null ? room : below, H - E - y)) + 'px';
  m.style.left = Math.round(x) + 'px'; m.style.top = Math.round(y) + 'px';
  m.style.transformOrigin = (y + 1 < r.top ? 'bottom ' : 'top ') + (opts.align === 'right' ? 'right' : 'left');
  layerEdges(m);
}
/** a menu or popover is open over `anchor` now: placed, marked, its keyboard focus set */
function layerOpen(m, anchor, opts, how) {
  document.body.appendChild(m);
  placeLayer(m, anchor, opts);
  anchor.setAttribute('aria-expanded', 'true');
  MENU = m;
  coverNative(true);
  requestAnimationFrame(() => m.classList.add('show'));
  if (how) {
    const its = [...m.querySelectorAll('.menu-item:not(:disabled)')];
    const it = how === 'last' ? its[its.length - 1] : its[0];
    if (it) menuFocus(it); else { m.tabIndex = -1; m.focus(); }
  }
  return m;
}
/** how the menu being opened was asked for: 'first' / 'last' by the keyboard (Enter, Space, ↓ / ↑), '' by the mouse */
function layerHow() {
  if (MENU_FOCUS) { const f = MENU_FOCUS; MENU_FOCUS = ''; return f; }
  const ev = window.event;
  return ev && ((ev.type === 'click' && ev.detail === 0) || ev.type === 'keydown') ? 'first' : '';
}
function showMenu(anchor, items, opts = {}) {
  if (MENU && MENU._anchor === anchor) return closeMenu();
  const how = layerHow();
  closeMenu();
  const wide = items.some(it => it && it.detail);
  const m = layerShell(anchor, 'menu' + (wide ? ' menu-wide' : ''), items.map((it, i) => it === '-' ? '<div class="menu-sep" role="separator"></div>'
    : it.header ? `<div class="menu-label" role="presentation">${esc(it.label)}</div>`
    // a checkable item (one with a `checked` key) carries a LED on the left, lit when chosen
    : `<button class="menu-item${it.danger ? ' danger' : ''}${it.checked ? ' checked' : ''}${it.detail ? ' mi-rich' : ''}" data-i="${i}" tabindex="-1" role="${'checked' in it ? (it.toggle ? 'menuitemcheckbox' : 'menuitemradio') : 'menuitem'}"${
        'checked' in it ? ` aria-checked="${!!it.checked}"` : ''}${it.aria ? ` aria-label="${esc(it.aria)}"` : ''}${it.disabled ? ' disabled' : ''}${it.hint ? ` title="${esc(it.hint)}"` : ''}>${
        'checked' in it ? '<span class="led"></span>' : ''}${it.icon ? icon(it.icon) : 'checked' in it ? '' : '<span class="ic"></span>'}<span class="mi-tx">${
        it.detail ? `<b class="mi-cmd">${esc(it.label)}</b>${it.detail.map(d => `<span class="mi-val"><bdi>${esc(d)}</bdi></span>`).join('')}` : esc(it.label)}</span></button>`).join(''));
  m.setAttribute('role', 'menu');
  const name = anchor.getAttribute ? anchor.getAttribute('aria-label') || anchor.getAttribute('title') : '';   // a point (a right-click) has none
  if (name) m.setAttribute('aria-label', name);
  anchor.setAttribute('aria-haspopup', 'menu');
  m.querySelectorAll('.menu-item').forEach(b => b.onclick = e => {
    e.stopPropagation(); const it = items[+b.dataset.i];
    closeMenu(true);   // the focus goes back to the button; a dialog the command opens takes it from there
    it.onclick && it.onclick();
  });
  return layerOpen(m, anchor, opts, how);
}
/** a small popover under `anchor` with any html inside; it closes like a menu (outside click, Esc, resize) */
function showPopover(anchor, html, opts = {}) {
  if (MENU && MENU._anchor === anchor) return closeMenu();
  closeMenu();
  const m = layerShell(anchor, 'menu popover' + (opts.cls ? ' ' + opts.cls : ''), html);
  return layerOpen(m, anchor, opts, '');
}
document.addEventListener('mousedown', e => { if (MENU && !MENU.contains(e.target) && e.target !== MENU._anchor && !(MENU._anchor.contains && MENU._anchor.contains(e.target))) closeMenu(); });
/* the keyboard of an open menu, captured first: a key a menu uses goes no further, so neither the dialog
   under it nor a page shortcut acts on it. And ↓ / ↑ on a menu button opens its menu */
document.addEventListener('keydown', e => {
  const m = MENU;
  if (!m) {
    const b = e.target;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.metaKey && !e.ctrlKey && b && b.getAttribute && b.getAttribute('aria-haspopup') === 'menu' && !b.disabled) {
      e.preventDefault(); e.stopImmediatePropagation();
      MENU_FOCUS = e.key === 'ArrowDown' ? 'first' : 'last';
      b.click();
      MENU_FOCUS = '';
    }
    return;
  }
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.key === 'Escape') { stop(); return closeMenu(true); }   // only the top layer; the focus goes back to its button
  if (m.getAttribute('role') !== 'menu') return;
  const onAnchor = document.activeElement === m._anchor, inMenu = m.contains(document.activeElement);
  if (!inMenu && !onAnchor) return;
  const its = [...m.querySelectorAll('.menu-item:not(:disabled)')], i = its.indexOf(document.activeElement);
  const to = k => { stop(); if (its.length) menuFocus(its[(k + its.length) % its.length]); };
  if (e.key === 'ArrowDown') to(i + 1);
  else if (e.key === 'ArrowUp') to(i < 0 ? its.length - 1 : i - 1);
  else if (!inMenu) return;
  else if (e.key === 'Home') to(0);
  else if (e.key === 'End') to(its.length - 1);
  else if (e.key === 'Tab') {
    stop();
    const loc = m._loc, a = m._anchor;
    closeMenu(true);
    focusFrom(relocate(a, loc), e.shiftKey ? -1 : 1);
  } else if (e.key === 'Enter' || e.key === ' ' || (e.key.length === 1 && !e.metaKey && !e.ctrlKey)) e.stopImmediatePropagation();   // the item acts on Enter / Space itself
}, true);
window.addEventListener('resize', () => closeMenu());

/* ---------- modal dialogs ----------
   modal(build, opts): build(dlg, done) fills the .dialog element; done(value) resolves the promise.
   dialog({title, sub, body, foot, wide, open}): structured head / body / foot (the body is the one part
   that scrolls). A dialog is modal: named by its heading, Tab stays in the top one, Esc closes only the
   top one, and on closing the focus goes back to what opened it. */
const MODALS = [];   // the open overlays, the top one last
const topOverlay = () => MODALS[MODALS.length - 1] || null;
/** a dialog's name is its visible heading (called again by a dialog that draws a new head) */
function dlgName(dlg) {
  const h = dlg.querySelector('.dlg-head h3');
  if (!h) return;
  if (!h.id) h.id = 'dlg-h-' + (++dlgName.n);
  dlg.setAttribute('aria-labelledby', h.id);
}
dlgName.n = 0;
function modal(build, opts = {}) {
  return new Promise(resolve => {
    // the opener: the control in focus, or the button of the menu the command came from
    const from = (MENU && MENU._anchor) || document.activeElement, fromLoc = layerLoc(from);
    closeMenu();
    const ov = document.createElement('div'); ov.className = 'overlay';
    const dlg = document.createElement('div'); dlg.className = 'dialog' + (opts.wide ? ' wide' : '');
    dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true');
    ov.appendChild(dlg); document.body.appendChild(ov);
    MODALS.push(ov);
    coverNative(true);
    let closed = false;
    const done = v => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      const k = MODALS.indexOf(ov); if (k >= 0) MODALS.splice(k, 1);
      if (!MODALS.length) coverNative(false);
      ov.classList.remove('show');
      setTimeout(() => ov.remove(), 180);
      // back to the opener (or what a redraw put in its place), unless the focus already went on elsewhere
      const act = document.activeElement;
      if (!act || act === document.body || ov.contains(act)) {
        const back = relocate(from, fromLoc), under = topOverlay();
        if (back && back !== document.body && (!under || under.contains(back))) back.focus();
        else if (under) { const f = tabStops()[0]; if (f) f.focus(); }
      }
      resolve(v);
      // a caller that redraws the page when the dialog resolves replaces the opener: find it again then
      setTimeout(() => {
        const a = document.activeElement;
        if ((!a || a === document.body) && !topOverlay()) { const b = relocate(from, fromLoc); if (b && b !== document.body) b.focus(); }
      }, 0);
    };
    const onKey = e => {
      if (topOverlay() !== ov) return;   // a dialog over this one has the keys
      if (e.key === 'Escape') { e.preventDefault(); return done(null); }
      if (e.key === 'Tab') {   // the focus stays in the top dialog and goes on from where it is, both ways
        const stops = tabOrder(tabStops());
        e.preventDefault();
        if (!stops.length) return;
        const dir = e.shiftKey ? -1 : 1, act = document.activeElement;
        const next = ov.contains(act) ? tabNext(stops, act, dir) : null;
        (next || (dir > 0 ? stops[0] : stops[stops.length - 1])).focus();
      }
    };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('mousedown', e => { if (e.target === ov) done(null); });
    build(dlg, done);
    dlgName(dlg);
    // a dialog that put the focus nowhere starts on its heading (read out with the dialog's name)
    if (!closed && !dlg.contains(document.activeElement)) {
      const h = dlg.querySelector('.dlg-head h3');
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else { dlg.tabIndex = -1; dlg.focus({ preventScroll: true }); }
    }
    requestAnimationFrame(() => ov.classList.add('show'));
  });
}
function dialog({ title, sub, body = '', foot = '', wide = false, open }) {
  return modal((dlg, done) => {
    dlg.innerHTML = `<div class="dlg-head"><h3>${title}</h3>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
      ${body ? `<div class="dlg-body">${body}</div>` : ''}
      ${foot ? `<div class="dlg-foot">${foot}</div>` : ''}`;
    dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => done(null));
    open && open(dlg, done);
  }, { wide });
}
/** `safe`: Cancel has the focus and Enter is no OK (a long action that touches many files).
 *  Enter on a button is that button's (Enter on Cancel cancels); elsewhere in the dialog it is OK.
 *  `danger: 'solid'`: an effect nothing can undo (OK filled red, named on the button); pair it with `safe` */
function uiConfirm({ title, body, ok = t('common.ok'), danger = false, icon: ico, safe = false }) {
  return dialog({
    title: esc(title), body,
    foot: `<span class="spacer"></span><button class="btn" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn ${danger ? 'btn-danger' + (danger === 'solid' ? ' btn-danger-solid' : '') : 'btn-primary'}" data-a="ok">${ico ? icon(ico) : ''}${esc(ok)}</button>`,
    open(dlg, done) {
      const okb = dlg.querySelector('[data-a=ok]');
      okb.onclick = () => done(true);
      if (safe) return void dlg.querySelector('[data-close]').focus();
      okb.focus();
      dlg.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !(e.target.closest && e.target.closest('button, a, input, select, textarea'))) { e.preventDefault(); done(true); }
      });
    },
  }).then(v => !!v);
}

/* ---------- preferences ----------
   Stored by the app (in its database in the data folder), not by the browser: the window's origin
   includes the port, which changes on every launch, so localStorage forgets everything. */
let PREFS = {};
async function loadPrefs() {
  try { PREFS = (await (await fetch('/api/prefs')).json()) || {}; } catch { PREFS = {}; }
}
function setPref(key, value) {
  PREFS[key] = value;
  fetch('/api/prefs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: value }) }).catch(() => {});
}

/* ---------- appearance: palette + mode ----------
   Three palettes (cue, wave, uv), each in light and dark. JS resolves the mode and puts
   data-palette / data-mode on <html>; the CSS tokens select on those attributes, so the
   same rules also paint the palette preview cards. */
const THEME_KEY = 'djhq-theme', PAL_KEY = 'djhq-palette';
const PALETTES = ['cue', 'wave', 'uv'];
let THEME = 'system', PALETTE = 'cue';
try {   // instant, before prefs arrive
  THEME = localStorage.getItem(THEME_KEY) || 'system';
  PALETTE = localStorage.getItem(PAL_KEY) || 'cue';
} catch {}
const MODE_MQ = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const resolvedMode = () => THEME === 'light' || THEME === 'dark' ? THEME : (MODE_MQ && MODE_MQ.matches ? 'dark' : 'light');
function applyTheme() {
  const root = document.documentElement;
  root.setAttribute('data-palette', PALETTES.includes(PALETTE) ? PALETTE : 'cue');
  root.setAttribute('data-mode', resolvedMode());
  root.removeAttribute('data-theme');
  // preview cards show each palette in the mode on screen right now
  document.querySelectorAll('.pal-prev[data-mode]').forEach(p => p.setAttribute('data-mode', resolvedMode()));
}
if (MODE_MQ && MODE_MQ.addEventListener) MODE_MQ.addEventListener('change', () => { if (THEME === 'system') applyTheme(); });
function setTheme(v) {
  THEME = v; try { localStorage.setItem(THEME_KEY, v); } catch {}
  setPref('theme', v);
  applyTheme(); renderSidebarFoot();
}
function setPalette(v) {
  if (!PALETTES.includes(v)) v = 'cue';
  PALETTE = v; try { localStorage.setItem(PAL_KEY, v); } catch {}
  setPref('palette', v);
  applyTheme();
  if (DATA) render();
  renderSidebarFoot();
}

/* the Cue mark: a waveform split by the playhead, with a cue marker, on a rounded pad */
function logoSvg(cls) {
  return `<svg class="logo${cls ? ' ' + cls : ''}" viewBox="0 0 64 64" role="img" aria-label="DJ HQ">
  <rect class="logo-pad" width="64" height="64" rx="14"/>
  <g class="logo-ink">
    <rect x="9.75" y="26" width="4.5" height="12" rx="2.25"/>
    <rect x="17.75" y="20" width="4.5" height="24" rx="2.25"/>
    <rect x="25.75" y="14" width="4.5" height="36" rx="2.25"/>
    <rect x="35.25" y="18" width="4.5" height="28" rx="2.25" fill-opacity=".38"/>
    <rect x="42.75" y="23" width="4.5" height="18" rx="2.25" fill-opacity=".38"/>
    <rect x="50.25" y="27" width="4.5" height="10" rx="2.25" fill-opacity=".38"/>
    <rect x="31.6" y="12" width="2.4" height="43" rx="1.2"/>
    <path d="M27 8.5 H38.6 L32.8 15 Z"/>
  </g>
</svg>`;
}

/* the palette picker, shared by the setup screen and Settings > Appearance */
const PAL_INFO = [['cue', 'Cue', 'app.pal.cueDesc'], ['wave', 'Waveform', 'app.pal.waveDesc'], ['uv', 'Afterhours', 'app.pal.uvDesc']];
function paletteCardsHtml() {
  const mode = resolvedMode();
  return `<div class="pal-grid" role="radiogroup" aria-label="${esc(t('app.pal.title'))}">` + PAL_INFO.map(([id, name, desc]) => `
    <button class="pal-card" role="radio" aria-checked="${PALETTE === id}" data-pal="${id}" onclick="setPalette('${id}')">
      <span class="pal-prev" data-palette="${id}" data-mode="${mode}" aria-hidden="true">
        <span class="pv-sb">${logoSvg('pv-logo')}<span class="pv-nav on"></span><span class="pv-nav"></span></span>
        <span class="pv-main">
          <span class="pv-row"><span class="pv-art"></span><span class="pv-lines"><span class="pv-t"></span><span class="pv-s"></span></span><span class="pv-led"></span><span class="pv-get"></span></span>
          <span class="pv-cta"></span>
        </span>
      </span>
      <span class="pal-name"><span class="led"></span>${esc(name)}</span>
      <span class="pal-desc">${esc(t(desc))}</span>
    </button>`).join('') + '</div>';
}
applyTheme();   // as early as the script runs; boot() syncs with the saved prefs after

/* ---------- language ----------
   PREFS.lang: 'auto' (the computer's language; also when absent) | 'en' | 'pl'. See i18n.js. */
function setLang(v) {
  setPref('lang', v);
  I18N.set(v);
  applyLang(true);
}
/** put the current language on the page: <html lang>, the static texts, and with redraw everything drawn by code */
function applyLang(redraw) {
  document.documentElement.lang = I18N.lang;
  I18N.applyDom();
  if (!redraw) return;
  closeMenu();
  if (typeof closeGuide === 'function') closeGuide(true);
  render();
  renderSidebarFoot();
  renderUpdate(UPD_SHOWN);   // a box shown on purpose (Check for updates) stays
  paintStatus();
  if (typeof plRender === 'function') { if (typeof PLAYER !== 'undefined') PLAYER.ui = {}; plRender(); }   // the bar redraws only what changed: forget it all
}

/* ---------- navigation: in the order a track travels (Dig, Get, Crate, Ready) ---------- */
/* A filled (accent) count waits for you: New, Missing, Downloads, Prepare. A plain count is a
   total: All tracks, Have, Collection. In the narrow rail only the waiting ones keep a dot. */
/** the files Prepare lists (pages/prepare.js), for its count in the sidebar */
const prepareCount = () => typeof ppAttention === 'function' && DATA.tracks ? ppAttention().filter(r => !r.kept).length : 0;
const NAV = [   // labels are keys (app.nav.*), looked up when the sidebar is drawn
  { id: 'new', label: 'app.nav.new', icon: 'listMusic', count: () => DATA.new_count, kind: () => DATA.new_count ? 'accent' : '', when: () => !scopeAll() },
  { sec: 'app.nav.secDig', n: 1, when: () => integration('soundcloud').on() },
  { id: 'discover', label: 'app.nav.discover', icon: 'cloud', count: () => '', when: () => integration('soundcloud').on() },
  { id: 'likes', label: 'app.nav.likes', icon: 'heart', count: () => typeof LIKES !== 'undefined' && LIKES && LIKES.tracks ? LIKES.missing : '', hideZero: true, when: () => integration('soundcloud').on() },
  { sec: 'app.nav.secGet', n: 2 },
  { id: 'missing', label: 'app.nav.missing', icon: 'download', count: () => DATA.missing, kind: () => DATA.missing ? 'accent' : '', when: () => !scopeAll() },
  { id: 'proposals', label: 'app.nav.proposals', icon: 'search', count: () => proposalRows().length, hideZero: true, when: () => !scopeAll() },
  { id: 'inbox', label: 'app.nav.inbox', icon: 'inbox', count: () => INBOX ? INBOX.items.length : '', kind: () => INBOX && INBOX.items.length ? 'accent' : '', hideZero: true },
  { sec: 'app.nav.secCrate', n: 3 },
  { id: 'all', label: 'app.nav.all', icon: 'listMusic', count: () => DATA.tracks.length, when: () => !scopeAll() },
  { id: 'have', label: 'app.nav.have', icon: 'checkCircle', count: () => DATA.have, when: () => !scopeAll() },
  { id: 'collection', label: 'app.nav.collection', icon: 'folder', count: () => DATA.local_count || 0 },
  { id: 'keys', label: 'app.nav.keys', icon: 'key', count: () => '' },
  { id: 'rblib', label: 'app.nav.rblib', icon: 'library', count: () => '' },
  { id: 'setbuilder', label: 'app.nav.setbuilder', icon: 'sliders', beta: true, count: () => '' },
  { sec: 'app.nav.secReady', n: 4 },
  { id: 'prepare', label: 'app.nav.prepare', icon: 'disc', count: () => prepareCount(), kind: () => prepareCount() ? 'accent' : '', hideZero: true },
];
/** open a page; `at` ({ top, place }): where it was left, when the scope brings it back */
function go(page, at) {
  if (!PAGES[page]) return;
  if (DATA && !pageOffered(page)) page = 'collection';
  const body = $('#page-body');
  // Coming straight back to the page you left (Missing → Discover → Missing) lands where you
  // were; opening any page another way starts at the top.
  const back = at || (PREV && PREV.page === page ? PREV : null), top = back ? back.top : 0;
  if (page !== PAGE) {
    if (page === 'settings') SET_FROM = PAGE;
    const left = PAGES[PAGE];
    PREV = { page: PAGE, top: body ? body.scrollTop : 0, place: left && left.place ? left.place() : null };
    left && left.onHide && left.onHide();
  }
  PAGE = page; EDIT_ID = null; closeMenu();
  render();
  const p = PAGES[page];
  p.onShow && p.onShow();
  if (body) body.scrollTop = top;
  p.placeBack && p.placeBack(back && back.place, top);
  sbShowCurrent();
}

/* ---------- data safety notices ----------
   A library folder that isn't there right now (view.folders_away) and saved data that
   couldn't be used at launch (view.state_problem). Shown on top of every page, the welcome
   screen included: a state file moved aside leaves the app with no libraries. */
/** view.state_problem.code -> its key under app.safety */
const STATE_PROBLEM_TEXT = {
  state_unreadable: 'stateMoved', state_unreadable_kept: 'stateKept', state_newer: 'stateNewer',
  state_import_failed: 'stateImportFailed', state_store_failed: 'stateStoreFailed', state_db_replaced: 'stateDbReplaced',
  state_json_ignored: 'stateJsonIgnored',
};
/** an app.safety text as html (the values are escaped; the dictionary shows them in bold) */
const safetyText = (key, vals = {}) => th('app.safety.' + key, vals);
function safetyNotesHtml() {
  if (!DATA) return '';
  let out = '';
  const sp = DATA.state_problem;
  // a state.json that isn't used loses nothing by itself: amber, not red
  if (sp) out += noteHtml(safetyText(STATE_PROBLEM_TEXT[sp.code] || 'stateMoved', { file: sp.file, from: sp.from }), '', sp.code === 'state_json_ignored' ? 'amber' : 'red', 'alert');
  if (DATA.link_missing && (DATA.libraries || []).length)
    out += noteHtml(safetyText('linkMissing'), typeof stChangeLink === 'function' ? `<button class="btn btn-sm" onclick="stChangeLink()">${icon('link')}${esc(t('common.changeLink'))}</button>` : '', 'amber', 'link');
  for (const a of DATA.folders_away || []) {
    const key = a.why === 'unreadable' ? 'folderUnreadable' : a.why === 'empty' ? 'folderEmpty' : a.why === 'waiting' ? 'folderWaiting' : 'folderMissing';
    out += noteHtml(safetyText(key, { dir: shortPath(a.dir) }),
      `<button class="btn btn-sm" onclick="rescanFolder()" title="${esc(t('app.safety.lookAgainHint'))}">${icon('refresh')}${esc(t('app.safety.lookAgain'))}</button>`
      + (a.why === 'waiting' ? `<button class="btn btn-sm" onclick="filesReady()" title="${esc(t('app.safety.filesReadyHint'))}">${icon('check')}${esc(t('app.safety.filesReady'))}</button>` : '')
      // the folder is gone (not an unplugged drive): its row in Settings is where it can be fixed
      + (folderGone(a) ? `<button class="btn btn-sm" onclick="go('settings')" title="${esc(t('app.safety.folderMovedHint'))}">${icon('folder')}${esc(t('app.safety.folderMoved'))}</button>` : ''), 'amber', 'alert');
  }
  // changes waiting for rekordbox (rbsave.js) and sync between computers (sync.js): a box of their
  // own each, updated in place by their polls
  return (out ? `<div class="safety-notes">${out}</div>` : '') + (typeof rbNoteHtml === 'function' ? rbNoteHtml() : '')
    + (typeof syncNotesHtml === 'function' ? syncNotesHtml() : '');
}

/** a collection folder that is gone (deleted, renamed, moved), not merely away (an unplugged drive,
    an unreadable or empty folder, an imported library waiting for its music) */
const folderGone = a => !!a && a.why === 'missing' && !a.drive
  && !((DATA && DATA.folders_away) || []).some(x => x.why === 'waiting');   // a library waiting for its music has no folder yet
/** the libraries already asked about this session: the popup comes once, "Leave it for later" stays left.
    Kept in sessionStorage, so a reload of the window (View > Reload) doesn't ask again. */
const AWAY_ASKED = {
  key: 'djhq.awayAsked',
  all() { try { return JSON.parse(sessionStorage.getItem(this.key) || '[]'); } catch { return this.mem; } },
  mem: [],
  has(id) { return this.mem.includes(id) || this.all().includes(id); },
  add(id) { this.mem.push(id); try { sessionStorage.setItem(this.key, JSON.stringify([...new Set([...this.all(), id])])); } catch { /* memory only */ } },
};
function askFolderGone() {
  if (!DATA || (!DATA.active && !scopeAll()) || document.querySelector('.overlay')) return;
  const id = DATA.active || '_all';
  if (AWAY_ASKED.has(id)) return;
  if ((typeof wzActive === 'function' && wzActive()) || (typeof TOUR !== 'undefined' && TOUR)) return;
  const a = (DATA.folders_away || []).find(folderGone);
  if (!a) return;
  AWAY_ASKED.add(id);
  const lib = (DATA.libraries || []).find(l => l.id === id) || {};
  dialog({
    title: th('app.safety.folderGoneTitle', { name: lib.name || '' }),
    body: `<p>${th('app.safety.folderGoneBody', { dir: shortPath(a.dir) })}</p>`,
    foot: `<span class="spacer"></span><button class="btn btn-primary" data-close>${esc(t('app.safety.folderGoneLater'))}</button>
           <button class="btn" data-a="find">${icon('folder')}${esc(t('app.safety.folderGoneFind'))}</button>`,
    open(dlg, done) { dlg.querySelector('[data-a=find]').onclick = () => done('find'); dlg.querySelector('[data-close]').focus(); },
  }).then(v => { if (v === 'find' && (DATA.active || '_all') === id) go('settings'); });
}

/** a playlist page while the user has SoundCloud turned off: it shows the last saved state, nothing more */
const snapshotPage = id => fetchOff() && PLAYLIST_PAGES.includes(id);
/** Settings, at Integrations */
function openIntegrations() { go('settings'); setTimeout(() => { if (typeof stJump === 'function') stJump('integrations'); }, 300); }
/** the notes on top of a page's body */
function pageNotesHtml() {
  let out = '';
  if (snapshotPage(PAGE))
    out += noteHtml(esc(t('app.scOff.note')), `<button class="btn btn-sm" onclick="openIntegrations()">${icon('settings')}${esc(t('app.scOff.open'))}</button>`, 'amber', 'cloudOff');
  if (scopeAll() && PAGE !== 'settings' && !((DATA.collection && DATA.collection.roots) || []).length)
    out += noteHtml(esc(t('app.empty.noRoots')), `<button class="btn btn-sm" onclick="go('settings')">${icon('folder')}${esc(t('app.empty.addRoot'))}</button>`, '', 'folder');
  return out + safetyNotesHtml();
}

/* ---------- render ---------- */
/** Settings opened from another page: the button back to it, before the title */
function backHtml() {
  const from = PAGE === 'settings' && pageOffered(SET_FROM) && PAGES[SET_FROM];
  return from ? `<button class="btn btn-ghost btn-sm" id="ph-back" onclick="go('${SET_FROM}')">${icon('arrowLeft')}${esc(t('app.head.backTo', { page: from.title() }))}</button>` : '';
}
function render() {
  if (!DATA) { if (BOOT_ERR) $('#welcome').innerHTML = PAGES.welcome.loadError(BOOT_ERR); return; }
  if (typeof kbTellOnce === 'function') kbTellOnce();   // SoundCloud's page learns the keys once the switch is known to be on (shortcuts.js)
  // the keyboard's place (a menu's button, or the control in focus): found again in the new markup below
  const act = document.activeElement, keep = !act || act === document.body ? null
    : MENU && MENU.contains(act) ? { el: MENU._anchor, loc: MENU._loc } : { el: act, loc: layerLoc(act) };
  // and the caret of a field being typed in: focus() on the new one would put it at the start of the text
  const caret = act && (act.tagName === 'TEXTAREA' || act.tagName === 'INPUT' && (act.type === 'text' || act.type === 'search'))
    ? { value: act.value, sel: [act.selectionStart, act.selectionEnd, act.selectionDirection] } : null;
  closeMenu();
  const wizard = typeof wzActive === 'function' && wzActive();   // the first-run wizard
  document.body.classList.toggle('onboarding', wizard);
  if (typeof scBarRender === 'function') scBarRender();   // the player bar: SoundCloud's track shows on every page but Discover and onboarding
  $('#app').hidden = wizard; $('#welcome').hidden = !wizard;
  if (wizard) {
    if (typeof kitSelEmpty === 'function') kitSelEmpty();
    PAGES[PAGE] && PAGES[PAGE].onHide && PAGES[PAGE].onHide();   // the Discover view must not stay over the screen
    $('#welcome').innerHTML = safetyNotesHtml() + PAGES.welcome.body(); PAGES.welcome.after && PAGES.welcome.after();
    return;
  }
  // the page on screen has nothing to show any more (the whole collection chosen, SoundCloud turned off)
  const moved = !pageOffered(PAGE);
  if (moved) { PAGES[PAGE] && PAGES[PAGE].onHide && PAGES[PAGE].onHide(); PAGE = 'collection'; EDIT_ID = null; }

  renderSidebar();
  if (typeof ntSync === 'function') ntSync();   // the bell's badge: the header shows from here on, with a playlist read or not
  const page = PAGES[PAGE] || PAGES.collection;
  const q = Q.trim().toLowerCase();
  const search = $('#q');
  search.hidden = page.search === false || !DATA.ready;
  search.parentElement.hidden = search.hidden;   // the wrapper carries the icon and the "/" hint
  search.placeholder = typeof page.search === 'string' ? page.search : t('app.head.search');
  const guideBtn = $('#btn-guide');
  if (guideBtn) guideBtn.hidden = !DATA.ready || typeof GUIDES === 'undefined' || !GUIDES[PAGE];
  if (!DATA.ready && !scopeAll() && !page.noData) {   // library exists, playlist never fetched (or fetch failed on first run)
    const ferr = freshOf(DATA.active).err;
    $('#ph-title').innerHTML = `${backHtml()}<h2>${esc(page.title())}</h2><div class="sub">${ferr ? th('app.head.fetchFailed', { msg: errText(ferr) }) : esc(t('app.head.noData'))}</div>`;
    $('#ph-actions').innerHTML = ''; $('#ph-tools').hidden = true; $('#ph-tools').innerHTML = '';
    $('#page-body').innerHTML = pageNotesHtml() + PAGES.welcome.noData();
    if (typeof kitSelEmpty === 'function') kitSelEmpty();
    page.onHide && page.onHide();
    return;
  }
  $('#ph-title').innerHTML = `${backHtml()}<h2>${esc(page.title())}</h2>${page.sub ? `<div class="sub">${page.sub()}</div>` : ''}`;
  $('#ph-actions').innerHTML = page.actions ? page.actions() : '';
  const tools = page.tools ? page.tools() : '';
  $('#ph-tools').innerHTML = tools; $('#ph-tools').hidden = !tools;
  if (typeof addonPageTool === 'function' && !snapshotPage(PAGE)) addonPageTool(PAGE);
  // Redrawing the page (a background refresh, the Downloads scan, an inline edit …) keeps the
  // list where it was; go() and the search decide for themselves where the page should start.
  const body = $('#page-body'), top = moved ? 0 : body.scrollTop;
  body.innerHTML = pageNotesHtml() + page.body(q);
  document.body.classList.toggle('link-badges', !!body.querySelector('.link-badge'));   // room for the labels
  if (typeof scCaptchaRender === 'function') scCaptchaRender();   // SoundCloud's bot check, on top of every page but Discover
  body.scrollTop = top;
  page.after && page.after();
  if (typeof kitAfterRender === 'function') kitAfterRender();   // picked rows and the selection bar
  if (keep && (!document.activeElement || document.activeElement === document.body) && !topOverlay()) {
    const b = relocate(keep.el, keep.loc);
    if (b && b !== document.body) {
      b.focus({ preventScroll: true });
      if (caret && b.setSelectionRange && b.value === caret.value) b.setSelectionRange(...caret.sel);
    }
  }
  if (moved) setTimeout(() => { if (PAGE === 'collection' && page.onShow) page.onShow(); }, 0);   // it reads its list when shown
  setTimeout(askFolderGone, 0);   // a main folder that is gone: asked once per library and session
  if (typeof stAiffResume === 'function') setTimeout(stAiffResume, 0);   // a WAV to AIFF run that goes on after a reload, on any page
}
/** redraw the page and start at the top (a new search, another chip) */
function renderTop() { render(); const b = $('#page-body'); if (b) b.scrollTop = 0; }

/** the switcher's value for what is on screen */
const libValue = () => scopeAll() ? '__all' : (DATA && DATA.active) || '';
function renderSidebar() {
  const libs = DATA.libraries || [], all = scopeAll();
  // the switch between the whole collection and a playlist, at the top of the card (only with a playlist to switch to)
  const scope = $('#lib-scope'), hasLibs = libs.length > 0;
  if (scope) {
    scope.hidden = !hasLibs;
    scope.innerHTML = hasLibs ? [['all', 'app.lib.all', all], ['pl', 'app.lib.scopePl', !all]].map(([v, key, on]) =>
      `<button type="button" class="${on ? 'on' : ''}" aria-pressed="${on}" data-scope="${v}" onclick="libScope('${v}')">${esc(t(key))}</button>`).join('') : '';
  }
  const row = document.querySelector('.lib-row'); if (row) row.hidden = hasLibs && all;
  const sel = $('#lib');
  // the switcher: the whole collection, then each playlist; also this playlist's settings and "Add a playlist"
  const acts = (libs.length && !all ? `<option value="__settings">${esc(t('app.lib.plSettingsOption'))}</option>` : '')
    + (libs.length ? `<option value="__manage">${esc(t('playlists.manage'))}</option>` : '')
    + (scOn() ? `<option value="__add">${esc(t('app.lib.addOption'))}</option>` : '');
  sel.innerHTML = `<option value="__all">${esc(t('app.lib.all'))}</option>`
    + libs.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')
    + (acts ? `<option disabled>──────────</option>` + acts : '');
  sel.value = libValue();
  const cur = all ? null : libs.find(l => l.id === DATA.active);
  sel.title = cur ? cur.name : t('app.lib.switch');   // the full name, when the line cuts it
  const arts = DATA.ready && !all ? [...new Set(DATA.tracks.map(tr => tr.art).filter(Boolean))].slice(0, 4) : [];
  $('#mosaic').className = 'mosaic' + (arts.length < 4 ? ' one' : '');
  $('#mosaic').innerHTML = arts.length >= 4 ? arts.map(a => `<img src="${esc(a)}" alt="">`).join('')
    : arts.length ? `<img src="${esc(arts[0])}" alt="">` : `<span class="ph">${icon(all ? 'folder' : 'music')}</span>`;
  const n = DATA.ready ? DATA.tracks.length : 0, have = DATA.ready ? DATA.have : 0;
  const pct = Math.round(100 * have / (n || 1));
  $('#lib-sub').textContent = all ? tn('app.lib.allSub', DATA.local_count || 0)
    : DATA.ready ? t('app.lib.haveOf', { have: I18N.num(have), n: I18N.num(n) }) : t('app.lib.notFetched');
  $('.lib-progress').hidden = all;   // nothing to be a share of
  $('#lib-bar').style.width = pct + '%';
  $('#lib-pct').textContent = DATA.ready ? pct + '%' : '';
  $('#btn-addlib').hidden = false;   // a playlist of another service can be added with SoundCloud turned off too
  // without a playlist to fetch the header's refresh button rescans the folders
  const refresh = $('#btn-refresh'), hint = all || fetchOff() ? 'app.libMenu.rescan' : 'app.head.refreshHint';
  refresh.setAttribute('data-i18n-title', hint); refresh.title = t(hint);
  const roots = (DATA.collection && DATA.collection.roots) || [];
  $('#lib-dir').textContent = !roots.length ? t('app.lib.noRoots')
    : roots.length > 1 ? t('app.lib.dirMore', { dir: shortPath(roots[0].path), n: I18N.num(roots.length - 1) }) : shortPath(roots[0].path);
  $('#lib-dir').title = roots.map(r => r.path + (r.subfolders ? ' (' + t('common.subfolders').toLowerCase() + ')' : '')).join('\n');

  $('#nav').innerHTML = NAV.map(it => {
    if (it.sec) return it.when && !it.when() ? '' : `<div class="nav-sec"><span class="lbl-sec">${esc(t(it.sec))}</span></div>`;
    if (it.when && !it.when()) return '';
    const c = DATA.ready ? it.count() : '';
    const show = c !== '' && c !== undefined && !(it.hideZero && !c);
    const label = t(it.label), key = kbText('page.' + it.id);
    // the wide sidebar shows a LED per row (lit on the current page or an accent count);
    // the narrow rail keeps the icon (its label in the tooltip and the accessible name).
    const lit = PAGE === it.id || (it.kind && it.kind() === 'accent');
    return `<button class="nav-item${PAGE === it.id ? ' on' : ''}" data-page="${it.id}" onclick="go('${it.id}')" title="${esc(label)}${show ? ' · ' + c : ''}${key ? ' · ' + esc(key) : ''}">${
      icon(it.icon)}<span class="led${lit ? ' lit' : ''}"></span><span class="lbl">${esc(label)}</span>${it.beta ? '<span class="nav-beta">BETA</span>' : ''}${
      show ? badge(c, it.kind ? it.kind() : '') : ''}</button>`;
  }).join('');
  renderSidebarFoot();
  paintStatus();   // the active playlist's own status: switching playlists redraws it at once
  sbFade();
}
/** the sidebar's middle fades where more of it is hidden */
function sbFade() {
  const el = $('#sb-scroll'); if (!el) return;
  el.classList.toggle('more-up', el.scrollTop > 0);
  el.classList.toggle('more-down', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
}
/** the open page's item into view: after a page opens, and when the update row takes or gives back room. Never on a
 *  plain redraw, which leaves a sidebar the user scrolled where it is */
function sbShowCurrent() {
  const on = $('#nav .nav-item.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  sbFade();
}
/** a page's key (page.<id>) opens it, where the sidebar would: not from a text field, under a dialog, the guide, the
 *  tour or the first-run wizard, and not a page that is not offered */
function pageKey(e) {
  const action = kbFind(e, 'page.'); if (!action || !DATA) return;
  const a = document.activeElement;
  if ((a && (/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) || a.isContentEditable)) || document.querySelector('.overlay, .guide-ov')
    || (typeof TOUR !== 'undefined' && TOUR) || (typeof wzActive === 'function' && wzActive())) return;
  const id = action.slice(5), it = NAV.find(n => n.id === id);
  if (!it || (it.when && !it.when()) || !pageOffered(id)) return;
  e.preventDefault(); go(id);
}
function renderSidebarFoot() {
  const b = $('#btn-theme'); if (!b) return;
  b.innerHTML = icon(THEME === 'light' ? 'sun' : THEME === 'dark' ? 'moon' : 'monitor');
  b.title = t(THEME === 'light' ? 'app.theme.btnLight' : THEME === 'dark' ? 'app.theme.btnDark' : 'app.theme.btnSystem');
}
function themeMenu(anchor) {
  showMenu(anchor, [
    { label: t('app.pal.title'), header: true },
    ...PAL_INFO.map(([id, name]) => ({ label: name, checked: PALETTE === id, onclick: () => setPalette(id) })),
    '-',
    { label: t('common.theme.title'), header: true },
    { label: t('app.theme.followSystem'), icon: 'monitor', checked: THEME === 'system', onclick: () => setTheme('system') },
    { label: t('common.theme.light'), icon: 'sun', checked: THEME === 'light', onclick: () => setTheme('light') },
    { label: t('common.theme.dark'), icon: 'moon', checked: THEME === 'dark', onclick: () => setTheme('dark') },
  ]);
}

/* ---------- library actions (shared by sidebar + onboarding) ---------- */
/** what follows a playlist added, or found here already (`view`): it opens on Missing */
function libraryAdded(view) {
  DATA = view;
  const known = !!DATA.library_known;   // here already: that playlist is opened, nothing was read
  if (!known) freshDone(DATA.active, DATA);
  PAGE = 'missing';
  render();
  const unread = unreadableNote(DATA.fetch_report);
  if (typeof maybeStartTour === 'function') setTimeout(maybeStartTour, 400);
  if (typeof loadInbox === 'function') loadInbox();
  toast(known ? t('app.lib.known') : t('app.lib.added') + unread);
}
/** what follows a failed add: the reason in a toast, the view read again */
async function libraryAddFailed(e) {
  toast(t('app.lib.addFailed', { msg: errText(e) }), true);
  try {
    DATA = await api('/api/state');
    // the server keeps a library whose read failed, new or tried again, and names it: its status says why
    if (e.vars && e.vars.library === DATA.active && !DATA.ready) freshOf(DATA.active).err = e;
  } catch {}
  render();
}
async function addLibrary(dir, url) {
  toast(t('app.lib.adding'));
  try {
    libraryAdded(await api('/api/library', { op: 'add', dir, url }));
    return true;
  } catch (e) {
    await libraryAddFailed(e);
    return false;
  }
}
/* The whole collection and the playlists each come back to the page they were left on: per scope the page, where it was
   scrolled to and its own place(), until the app closes; the page names are also kept (PREFS.scopePages). Only the
   sidebar's pages count: from Settings or the Playlists screen the user stays where he is. */
const SCOPE_AT = {};
const scopeKey = () => scopeAll() ? 'all' : 'pl';
/** draw the view that came with another playlist: `was` and `left` are the scope and the page before it, `page` a page the caller wants */
function scopeShow(was, left, page) {
  const now = scopeKey(), moved = now !== was && NAV.some(n => n.id === left.page);
  let at = null;
  if (moved) {
    SCOPE_AT[was] = left;
    setPref('scopePages', { ...PREFS.scopePages, [was]: left.page });
    if (!page) {
      const kept = SCOPE_AT[now] ? SCOPE_AT[now].page : (PREFS.scopePages || {})[now];
      if (kept && PAGES[kept] && pageOffered(kept)) { page = kept; at = SCOPE_AT[now] || { top: 0, place: null }; }
    }
  }
  if (!page) return render();
  if (page !== PAGE) return go(page, at);
  render();
  if (at) {
    const body = $('#page-body');
    if (body) body.scrollTop = at.top;
    PAGES[page].placeBack && PAGES[page].placeBack(at.place, at.top);
  }
  sbShowCurrent();
}
/** make `id` the active playlist (the switcher, Open on the Playlists screen); `page`: the page to open with it.
 *  False when it failed */
async function selectLibrary(id, { page } = {}) {
  try {
    const view = await api('/api/library', { op: 'select', id });
    // what is on screen, read before the new view replaces it
    const was = scopeKey(), body = $('#page-body'), shown = PAGES[PAGE];
    const left = { page: PAGE, top: body ? body.scrollTop : 0, place: shown && shown.place ? shown.place() : null };
    // the status line follows at once (the render): the other playlist's own freshness, never this one's
    DATA = view; EDIT_ID = null; scopeShow(was, left, page); bandcampRun();
    if (typeof loadInbox === 'function') loadInbox();
    // what the account may do depends on the active playlist (SC.can): the status is read again, and Your Likes only after it,
    // so its Add and Remove are the other playlist's (or none, in the whole collection)
    const polled = scOn() && typeof dcPoll === 'function' ? dcPoll() : null;
    if (PAGE === 'likes' && typeof loadLikes === 'function') { if (polled) await polled; loadLikes({ quiet: true }); }
    return true;
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); return false; }
}
/** the card's switch: the whole collection, or back to the playlist that was open last */
function libScope(v) {
  const libs = DATA.libraries || [];
  if (v === 'all' && !scopeAll()) { if (DATA.active && DATA.active !== '_all') setPref('lastPlaylist', DATA.active); return selectLibrary('_all'); }
  if (v === 'pl' && scopeAll() && libs.length) return selectLibrary((libs.find(l => l.id === PREFS.lastPlaylist) || libs[0]).id);
}
/** remove a playlist from DJ HQ, the active one unless `id` names another, after a confirmation that says what goes.
 *  Never pass it bare as a click handler: the event would arrive as the id */
async function removeLibrary(id = DATA.active) {
  const lib = (DATA.libraries || []).find(l => l.id === id);
  const link = lib ? plLinkText(lib.url).text : '';
  const body = [th('app.lib.removeBody'), link ? th('app.lib.removeLink', { link }) : '', th('app.lib.removeMatches'),
    DATA.sync ? th('app.lib.removeSync') : ''];
  const ok = await uiConfirm({
    title: lib ? t('app.lib.removeTitle', { name: lib.name }) : t('app.lib.removeTitleAnon'),
    body: body.filter(Boolean).map(p => `<p>${p}</p>`).join(''),
    ok: t('common.remove'), danger: true, icon: 'trash', safe: true,
  });
  if (!ok) return;
  try {
    const wasActive = id === DATA.active;
    DATA = await api('/api/library', { op: 'remove', id });
    if (wasActive) EDIT_ID = null;
    // Collection and Your Likes say which playlists have a track: their lists are read again
    if (PAGE !== 'collection' && typeof COLL !== 'undefined') COLL = null;
    if (typeof lkForget === 'function') lkForget();
    render(); toast(t('app.lib.removed'));
    if (wasActive) { bandcampRun(); if (typeof loadInbox === 'function') loadInbox(); }
    if (PAGE === 'collection' && typeof loadCollection === 'function') loadCollection({ quiet: true });
    if (PAGE === 'likes' && typeof loadLikes === 'function') loadLikes();
  } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
/** The Downloads list depends on which tracks you have: after a match, a status change
 *  or a found file, look at the downloads folder again (quietly, in the background). */
function inboxChanged() {
  if (INBOX && typeof loadInbox === 'function') loadInbox({ quiet: true });
}
/** an imported library that waited for its music: the user says the copy is complete */
async function filesReady() {
  const ok = await uiConfirm({ title: t('app.safety.filesReadyTitle'), body: `<p>${th('app.safety.filesReadyBody')}</p>`, ok: t('app.safety.filesReadyOk'), icon: 'check' });
  if (!ok) return;
  try { DATA = await api('/api/library', { op: 'files_ready' }); render(); toast(t('app.safety.filesReadyDone')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
async function rescanFolder() {
  try { DATA = await api('/api/rescan', {}); render(); toast(t('app.lib.rescanned')); }
  catch (e) { toast(t('common.error', { msg: errText(e) }), true); }
}
function libraryMenu(anchor) {
  showMenu(anchor, [
    { label: APP.version ? 'DJ HQ ' + APP.version : 'DJ HQ', header: true },
    // the icon rail hides the switcher (#lib): this is the only way there to the whole collection from a playlist
    ...(scopeAll() ? [] : [{ label: t('app.lib.all'), icon: 'folder', onclick: () => selectLibrary('_all') }, '-']),
    ...(scopeAll() ? [] : extSource(libSource())
      ? [{ label: t(extSource(libSource()).open), icon: 'external', disabled: !DATA.playlist_url, onclick: () => window.open(extLink(DATA.playlist_url), '_blank', 'noopener') },
         { label: t(extSource(libSource()).copy), icon: 'copy', disabled: !DATA.playlist_url, onclick: () => copyText(DATA.playlist_url, t('common.linkCopied')) }]
      : [{ label: t('common.openPlaylistSc'), icon: typeof scInApp === 'function' && scInApp() ? 'cloud' : 'external', disabled: !DATA.playlist_url, onclick: () => scOpen(DATA.playlist_url) }]),
    ...(scOn() ? [{ label: t('app.libMenu.discover'), icon: 'cloud', onclick: () => go('discover') }] : []),
    { label: t('app.libMenu.rescan'), icon: 'folder', onclick: rescanFolder },
    ...(scopeAll() ? [] : [{ label: t('app.libMenu.exportXml'), icon: 'upload', onclick: () => typeof exportXml === 'function' ? exportXml() : go('prepare') }]),
    '-',
    { label: t('common.showMeAround'), icon: 'help', hint: t('common.showMeAroundHint'), onclick: () => typeof startTour === 'function' && startTour() },
    { label: t('news.menu'), icon: 'history', onclick: () => typeof openNews === 'function' && openNews() },
    { label: t('app.libMenu.checkUpdates'), icon: 'refresh', hint: APP.version ? t('app.libMenu.thisVersion', { version: APP.version }) : '', onclick: () => checkForUpdates({ manual: true }) },
    { label: t('app.libMenu.settings'), icon: 'settings', onclick: () => go('settings') },
    '-',
    { label: t('playlists.manage'), icon: 'listMusic', onclick: () => go('playlists') },
    { label: t('common.addAnotherLibrary'), icon: 'plus', onclick: () => typeof uiAddLibrary === 'function' && uiAddLibrary() },
    ...(scopeAll() ? [] : [{ label: t('common.removeThisLibrary'), icon: 'trash', danger: true, onclick: () => removeLibrary() }]),
  ]);
}

/* ---------- updates: a daily look at the latest GitHub release ----------
   The packaged app (APP.updater) updates itself: the main process downloads a newer release in the
   background (/api/update/check, progress on GET /api/update) and installs it on "Restart and update"
   or when the app quits. Without it, or when that fails, the notice links to the release instead. */
let APP = { version: '', platform: '', arch: '', packaged: false, updater: false, dev_mode: false, addons: [] };
let UPDATE = null;   // { version, url, page, asset } once a newer release is known; { version, auto: state } for the app's own update
let UPD_POLL = null;
let UPD_LAST = 0;   // when the last check started (ms)
const UPD_EVERY = [0, 1, 6, 24, 168];   // hours between checks (PREFS.updateEvery); 0 = only when DJ HQ starts
/** hours between update checks; always one at start-up too */
function updEvery() { const h = Number(PREFS.updateEvery); return UPD_EVERY.includes(h) ? h : 24; }
const UPD_KEY = 'updateDismissed';
/* DJ HQ moved from Banneh/playlist-app to Banneh/dj-hq; while releases go to both, the old repo is the
   fallback (the same order as src/updatefeed.ts). Drop the second line to end the fallback. */
const RELEASES_APIS = [
  'https://api.github.com/repos/Banneh/dj-hq/releases/latest',
  'https://api.github.com/repos/Banneh/playlist-app/releases/latest',
];
/** the newest release from the first repo that answers with one; throws the last repo's error */
async function latestRelease() {
  let last = null;
  for (const url of RELEASES_APIS) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error(t('app.update.ghStatus', { status: r.status }));
      const rel = await r.json();
      if (!String(rel.tag_name || '').replace(/^v/, '')) throw new Error(t('app.update.noRelease'));
      return rel;
    } catch (e) { last = e; }
  }
  throw last;
}
/** a is a newer version than b (semver order: 3.7.7 is newer than 3.7.7-beta.3, so a beta hears about
 *  its own release; 3.8.0-beta.1 is newer than 3.7.7, so a beta of the next version hears nothing) */
function verNewer(a, b) {
  const parse = (v) => {
    const [core, ...rest] = String(v || '').trim().replace(/^v/, '').split('+')[0].split('-');
    return { n: core.split('.').map(n => parseInt(n, 10) || 0), pre: rest.length ? rest.join('-').split('.') : null };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) { if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) > (y.n[i] || 0); }
  if (!x.pre || !y.pre) return !x.pre && !!y.pre;   // a release is newer than its own pre-releases
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return false;
    if (q === undefined) return true;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p > +q; }
    else if (pn !== qn) return qn;   // numbers sort before words
    else if (p !== q) return p > q;
  }
  return false;
}
function assetPattern() {
  if (APP.platform === 'darwin') return new RegExp('-mac-' + (APP.arch === 'arm64' ? 'arm64' : 'x64') + '\\.dmg$');
  if (APP.platform === 'win32') return /Setup.*\.exe$/;
  return null;
}
async function checkForUpdates({ manual = false } = {}) {
  UPD_LAST = Date.now();
  if (APP.updater) {
    let s = null;
    try { s = await api('/api/update/check', {}); } catch {}
    if (s && s.supported && s.state !== 'error') return void updShow(s, manual);
  }
  return checkGithub(manual);
}
/** the app's own update: none (up to date), downloading, ready */
function updShow(s, manual) {
  if (s.state === 'downloading' || s.state === 'ready') {
    const fresh = !UPDATE || UPDATE.version !== s.version;
    UPDATE = { version: s.version, auto: s.state, percent: s.percent || 0 };
    renderUpdate(manual || (fresh && s.state === 'ready'));
    if (manual) toast(t('app.update.available', { version: s.version }));
    if (s.state === 'downloading') updPoll();
    return;
  }
  UPDATE = null; renderUpdate();
  if (manual) toast(t('app.update.upToDate', { version: APP.version }));
}
function updPoll() {
  if (UPD_POLL) return;
  UPD_POLL = setInterval(async () => {
    let s = null;
    try { s = await (await fetch('/api/update')).json(); } catch { return; }
    if (s.state === 'downloading' || s.state === 'ready') updShow(s, false);
    if (s.state !== 'downloading') { clearInterval(UPD_POLL); UPD_POLL = null; }
    if (s.state === 'error') checkGithub(false);   // the download failed: offer the release instead
  }, 1500);
}
async function updInstall() {
  let r = null;
  try { r = await api('/api/update/install', {}); } catch (e) { return toast(t('app.update.failed', { msg: errText(e) }), true); }
  if (r && r.ok) toast(t('app.update.restarting'), false, 10000);
  else checkForUpdates({ manual: true });
}
async function checkGithub(manual) {
  try {
    const rel = await latestRelease();
    const latest = String(rel.tag_name || '').replace(/^v/, '');
    if (!APP.version || !verNewer(latest, APP.version)) {
      UPDATE = null; renderUpdate();
      if (manual) toast(t('app.update.upToDate', { version: APP.version || latest }));
      return;
    }
    const want = assetPattern();
    const asset = want && (rel.assets || []).find(a => want.test(a.name));
    UPDATE = { version: latest, url: asset ? asset.browser_download_url : rel.html_url, page: rel.html_url, asset: asset ? asset.name : '' };
    renderUpdate(manual);
    if (manual) toast(t('app.update.available', { version: latest }));
  } catch (e) {
    // asked for: the card (or the narrow window's strip) says the check failed and offers to try again
    if (manual) { UPDATE = { error: true, msg: errText(e) }; renderUpdate(true); }
  }
}
/* The update shows as a card at the foot of the wide sidebar; in the narrow window as a button of the strip
   under the page head, which opens the same content in a popover ("DJ HQ update"). */
let UPD_SHOWN = false;   // the card (or the strip's button) is shown
let UPD_RETRYING = false;
const updIcon = () => UPDATE && UPDATE.error ? 'alert' : UPDATE && UPDATE.auto === 'downloading' ? 'download' : 'arrowUpCircle';
/** the strip's label: "Update 3.9.0" */
const updShort = () => UPDATE && UPDATE.version ? t('app.update.short', { version: UPDATE.version }) : t('app.update.title');
/** what the update says and offers in full: the popover, and the sidebar's card after a failed check; `pop` adds "Not now" */
function updBodyHtml(pop) {
  const u = UPDATE, block = pop ? '' : ' btn-block', mark = pop ? '' : ' data-stat="upd"';
  const acts = main => `<div class="upd-acts">${main}${pop ? `<button type="button" class="btn btn-sm" data-a="later">${esc(t('app.update.later'))}</button>` : ''}</div>`;
  if (u.error) return `<div class="sub">${esc(t('app.update.checkFailed'))}</div>${u.msg ? `<div class="sub upd-why">${esc(u.msg)}</div>` : ''}
    ${acts(`<button type="button" class="btn btn-primary btn-sm${block}"${mark} onclick="updRetry()">${icon('refresh')}${esc(t('common.tryAgain'))}</button>`)}`;
  if (u.auto === 'downloading') return `<div class="sub" role="status">${esc(t('app.update.downloading', { percent: u.percent }))}</div>
    ${updBarHtml()}${acts('')}`;
  if (u.auto === 'ready') return `<div class="sub">${th('app.update.readyText')}</div>
    ${acts(`<button type="button" class="btn btn-primary btn-sm" onclick="updInstall()">${icon('refresh')}${esc(t('app.update.restart'))}</button>`)}`;
  const direct = APP.packaged && u.asset;
  return `<div class="sub">${th(direct ? 'app.update.directText' : 'app.update.pageText')}</div>
    ${acts(`<a class="btn btn-primary btn-sm" href="${esc(u.url)}" target="_blank" rel="noopener" title="${esc(u.asset || u.page)}">${icon('download')}${direct ? esc(t('app.update.download', { version: u.version })) : esc(t('app.update.openPage'))}</a>`)}`;
}
const updBarHtml = () => `<div class="upd-bar"><i style="width:${Math.max(2, UPDATE.percent)}%"></i></div>`;
/** the sidebar's card: one row, the action and the x, with the card's texts in the action's tooltip; a download shows
 *  its percent and bar, a failed check says why */
function updCardHtml() {
  const u = UPDATE;
  const x = `<button type="button" class="btn btn-ghost btn-sm btn-icon" title="${esc(t('app.update.later'))}" aria-label="${esc(t('app.update.later'))}" onclick="dismissUpdate()">${icon('x')}</button>`;
  if (u.error) return `<div class="row1">${icon(updIcon())}<b>${esc(t('app.update.title'))}</b>${x}</div>${updBodyHtml(false)}`;
  if (u.auto === 'downloading') return `<div class="row1">${icon(updIcon())}<span class="upd-line" role="status">${esc(t('app.update.downloading', { percent: u.percent }))}</span>${x}</div>${updBarHtml()}`;
  const label = (key, name) => `${icon(name)}<span>${esc(t(key, { version: u.version }))}</span>`;
  if (u.auto === 'ready') return `<div class="row1"><button type="button" class="btn btn-primary btn-sm" data-stat="upd" onclick="updInstall()" title="${esc(t('app.update.restart') + '\n' + t('app.update.readyText'))}">${label('app.update.install', 'refresh')}</button>${x}</div>`;
  const direct = APP.packaged && u.asset;
  return `<div class="row1"><a class="btn btn-primary btn-sm" data-stat="upd" href="${esc(u.url)}" target="_blank" rel="noopener" title="${esc(t(direct ? 'app.update.directText' : 'app.update.pageText') + '\n' + (u.asset || u.page))}">${label(direct ? 'app.update.get' : 'app.update.see', 'download')}</a>${x}</div>`;
}
function renderUpdate(force) {
  const box = $('#sb-update'); if (!box) return;
  const dismissed = PREFS[UPD_KEY] || '', was = UPD_SHOWN;
  UPD_SHOWN = !!UPDATE && (!!force || !!UPDATE.error || dismissed !== UPDATE.version);
  box.hidden = !UPD_SHOWN;
  if (UPD_SHOWN) {
    const a = document.activeElement, had = box.contains(a) ? focusKey(a) || '[data-stat="upd"]' : null;
    box.innerHTML = updCardHtml();
    if (had) { const b = box.querySelector(had) || box.querySelector('button, a[href]'); if (b) b.focus({ preventScroll: true }); }
  } else box.innerHTML = '';
  // an open "DJ HQ update" popover follows: its new content, or closed when there is nothing to show
  if (MENU && MENU._stat === 'upd') {
    if (!UPD_SHOWN) closeMenu();
    else { const body = MENU.querySelector('.upd-body'); if (body) { body.innerHTML = updBodyHtml(true); updWirePop(MENU); } }
  }
  paintStatus();
  if (was !== UPD_SHOWN) sbShowCurrent();
}
/** "DJ HQ update": the card's content for the narrow window, opened from the strip */
function updPop(anchor) {
  if (!UPDATE) return;
  const m = showPopover(anchor, `<div class="pls upd-pop">
      <div class="pls-h">${esc(t('app.update.title'))}</div>
      ${UPDATE.version ? `<div class="pls-name">${th('app.update.isOut', { version: UPDATE.version })}</div>` : ''}
      <div class="upd-body">${updBodyHtml(true)}</div>
    </div>`, { cls: 'pls-pop' });
  if (!m) return;   // the same button again: closed
  popWire(m, anchor, t('app.update.title'));
  updWirePop(m);
}
function updWirePop(m) {
  const later = m.querySelector('[data-a=later]');
  if (later) later.onclick = () => { const a = m._anchor; closeMenu(); dismissUpdate(); popBack(a); };
}
/** the check again after it failed: one at a time; the card stays until it answers */
function updRetry() {
  if (UPD_RETRYING) return;
  UPD_RETRYING = true;
  checkForUpdates({ manual: true }).finally(() => { UPD_RETRYING = false; });
}
function dismissUpdate() {
  if (UPDATE && UPDATE.version) setPref(UPD_KEY, UPDATE.version);
  if (UPDATE && UPDATE.error) UPDATE = null;
  UPD_SHOWN = false;
  const box = $('#sb-update'); if (box) { box.hidden = true; box.innerHTML = ''; }
  if (MENU && MENU._stat === 'upd') closeMenu();
  paintStatus();
  sbShowCurrent();
}

/* ---------- global actions: refresh button, search, keyboard ---------- */
async function manualRefresh() {
  const b = $('#btn-refresh');
  if (b.classList.contains('busy')) return refreshPlaylist({ manual: true });   // joins the fetch in flight
  const old = b.innerHTML;
  b.classList.add('busy'); b.disabled = true; b.innerHTML = spin();   // icon-only: the spinner alone
  try { await refreshPlaylist({ manual: true }); }
  finally {
    b.classList.remove('busy'); b.disabled = false; b.innerHTML = old;
    I18N.applyDom(b);   // the language may have changed while it ran
  }
}

function copyText(text, msg) {
  if (!text) return toast(t('app.copy.nothing'));
  if (typeof navigator === 'undefined' || !navigator.clipboard) return toast(t('app.copy.noClipboard'), true);
  navigator.clipboard.writeText(text).then(() => toast(msg || t('common.copied')), e => toast(t('app.copy.failed', { msg: errText(e) }), true));
}

/* ---------- boot ----------
   From the first paint the window says it is loading (#boot, a static line in index.html): in the language
   the computer asks for until the preferences arrive, then in the app's own. /api/state is asked once; when
   it fails the load-error screen offers Try again, which asks once more (a second press while it runs does
   nothing), and the rest of the start runs once, after the first answer that worked. */
let BOOT_LOAD = null;     // the /api/state request of the start (or of Try again) while it runs
let BOOTED = false;       // the start after the data arrived has run
function bootStatus(on) { const b = $('#boot'); if (b) b.hidden = !on; }
/** the data for the start: one request at a time */
function bootLoad() {
  if (BOOT_LOAD) return BOOT_LOAD;
  bootStatus(true);
  BOOT_LOAD = (async () => {
    try { DATA = await api('/api/state'); }
    catch (e) {
      BOOT_ERR = e; BOOT_LOAD = null;
      bootStatus(false);
      $('#app').hidden = true; $('#welcome').hidden = false;
      $('#welcome').innerHTML = PAGES.welcome.loadError(e);
      const again = $('#wl-retry'); if (again) again.focus({ preventScroll: true });
      return;
    }
    BOOT_ERR = null; BOOT_LOAD = null;
    if (!BOOTED) { BOOTED = true; await bootStart(); }
  })();
  return BOOT_LOAD;
}
/** Try again on the load-error screen: the loading line in its place until the answer */
function bootRetry() {
  if (BOOT_LOAD || BOOTED) return;
  $('#welcome').hidden = true; $('#welcome').innerHTML = '';
  bootLoad();
}
async function boot() {
  applyTheme();
  if (/[?&]titlebar=inset/.test(location.search)) document.documentElement.classList.add('mac-inset');
  // the loading line, in the computer's language (or ?lang=) before the preferences say otherwise
  I18N.init('auto'); document.documentElement.lang = I18N.lang; I18N.applyDom($('#boot'));
  bootStatus(true);
  await loadPrefs();
  I18N.init(PREFS.lang); applyLang(false);
  if (PREFS.theme && PREFS.theme !== THEME) { THEME = PREFS.theme; try { localStorage.setItem(THEME_KEY, THEME); } catch {} applyTheme(); }
  if (PREFS.palette && PALETTES.includes(PREFS.palette) && PREFS.palette !== PALETTE) { PALETTE = PREFS.palette; try { localStorage.setItem(PAL_KEY, PALETTE); } catch {} applyTheme(); }
  $('#q').oninput = e => { Q = e.target.value; renderTop(); };
  $('#btn-refresh').onclick = manualRefresh;
  $('#lib').onchange = async e => {
    if (e.target.value === '__add') {   // the last entry of the dropdown: a new playlist
      e.target.value = libValue();
      return void (typeof uiAddLibrary === 'function' && uiAddLibrary());
    }
    if (e.target.value === '__settings') {   // this playlist's own settings, in one dialog
      e.target.value = libValue();
      return void (typeof plSettingsDialog === 'function' && plSettingsDialog());
    }
    if (e.target.value === '__manage') {   // the Playlists screen
      e.target.value = libValue();
      return void go('playlists');
    }
    const id = e.target.value === '__all' ? '_all' : e.target.value;
    if (!await selectLibrary(id)) e.target.value = libValue();
  };
  const side = $('#sb-scroll');
  side.addEventListener('scroll', sbFade, { passive: true });
  new ResizeObserver(sbFade).observe(side);
  $('#btn-playlists').onclick = () => go('playlists');
  $('#btn-libmenu').onclick = e => { e.stopPropagation(); libraryMenu(e.currentTarget); };
  $('#btn-queue').onclick = e => { e.stopPropagation(); qToggle(e.currentTarget); };
  $('#btn-addlib').onclick = () => typeof uiAddLibrary === 'function' && uiAddLibrary();
  $('#btn-theme').onclick = e => { e.stopPropagation(); themeMenu(e.currentTarget); };
  $('#btn-settings').onclick = () => go('settings');
  $('#btn-guide').onclick = () => typeof openGuide === 'function' && openGuide();
  $('#sb-status').onclick = e => plStatusPop(e.currentTarget);
  $('#btn-plstatus').onclick = e => plStatusPop(e.currentTarget);
  renderSidebarFoot();
  document.addEventListener('keydown', e => {
    if (kbIs(e, 'app.search') && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && !document.querySelector('.overlay')) {
      // the header's search, else the field a page marks as its own
      e.preventDefault(); const q = $('#q'), own = q.hidden ? $('#page-body [data-page-search]') : q; if (own) own.focus();
    }
    pageKey(e);
  });
  try { APP = await (await fetch('/api/app')).json(); } catch {}
  KB.map = null; kbLoadLayout();   // your keys (PREFS.keys); Discover's go to the SoundCloud page with the first render, once the switch is known
  // the addon's own UI (its Settings cards, its page tools) before the first render
  if (typeof loadAddonUI === 'function') await loadAddonUI();
  await bootLoad();
}
/** a refresh is due: the active playlist was not checked for the interval of Settings (or never, this session) */
/** a playlist is due when its last good check is older than the interval; a TIDAL or Apple Music one whose last try failed waits the interval
 *  from that try too (a failed try never records a check, so it would be tried again every minute) */
const refreshDue = () => {
  if (!DATA || !DATA.active) return false;
  const f = freshOf(DATA.active), now = Date.now();
  if (f.err && ['tidal', 'apple'].includes(libSource()) && now - f.tried < refreshMs()) return false;
  return now - f.ok >= refreshMs();
};
/** the rest of the start, once the data is there */
async function bootStart() {
  render();
  bootStatus(false);
  if (typeof accessOffShow === 'function') accessOffShow();   // after a reload because the access key was turned off (addons.js)
  if (typeof syncBoot === 'function') syncBoot();   // sync between computers: its status, polled (sync.js)
  if (typeof loadInbox === 'function' && ((DATA.libraries || []).length || scopeAll())) loadInbox();
  if (scOn() && typeof dcPoll === 'function') dcPoll();
  if (typeof tdLoad === 'function') tdLoad();   // TIDAL's login state (web/tidal.js)
  if (typeof maybeStartTour === 'function') setTimeout(maybeStartTour, 600);
  if (typeof maybeShowNews === 'function') setTimeout(maybeShowNews, 900);   // after an update; waits for the tour
  setTimeout(() => checkForUpdates(), 4000);   // always once at start-up
  setTimeout(() => { if (typeof stBackupNag === 'function') stBackupNag(); }, 12000);   // pages/settings.js
  // then as often as Settings → About says (a computer that slept catches up on waking)
  setInterval(() => { const h = updEvery(); if (h && UPD_LAST && Date.now() - UPD_LAST >= h * 3600000) checkForUpdates(); }, 5 * 60 * 1000);
  await refreshPlaylist({ manual: !DATA.ready && !scopeAll() });   // first run with no snapshot: report errors loudly
  setInterval(() => { if (refreshDue()) refreshPlaylist(); }, 60 * 1000);
  // auto-move: while it is on, look at the downloads folder every minute (the server moves exact matches)
  setInterval(() => {
    if (DATA && DATA.ready && DATA.settings && DATA.settings.auto_move && !busy() && typeof loadInbox === 'function') loadInbox({ quiet: true });
  }, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && refreshDue()) refreshPlaylist();
  });
}
