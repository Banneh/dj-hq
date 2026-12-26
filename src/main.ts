/** DJ HQ — Electron entry point. Starts the local server on an ephemeral port
 *  and opens the UI in a window. External links open in the default browser.
 *  The Discover page embeds soundcloud.com in a WebContentsView that keeps its
 *  own session (persist:soundcloud), so the user signs in once and stays in. */
import { app, BrowserWindow, dialog, Menu, nativeTheme, safeStorage, screen, session, shell, WebContentsView } from "electron";
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import * as addons from "./addons";
import * as access from "./access";
import * as sync from "./sync";
import { sharedStore } from "./syncaddon";
import { net } from "electron";
import * as dlstop from "./dlstop";
import * as directdl from "./directdl";
import { SC_PARTITION } from "./partitions";
import { scTokens } from "./sctoken";
import { tidalAuth } from "./tidalauth";
import { tidalStore, tidalWindow } from "./tidallogin";
import { IN_USE_TEXT, PickKind, ScRect, ScView, startServer } from "./server";
import { Lang, mainLang, mt } from "./lang";
import { menuRolesFreed, freeMenuItems, MenuTplItem } from "./shortcuts";
import { createUpdater } from "./updater";
import { fitBounds, windowSize } from "./winsize";

// Packaged app keeps its data (djhq.db) in the OS user-data dir; running from source uses
// the project folder (same place the Python version kept state.json). Keep it on a local
// disk: a cloud sync client copying the database and its journal apart can damage it.
const dataDir =
  process.env.DJHQ_DATA_DIR ||
  (app.isPackaged ? app.getPath("userData") : path.resolve(__dirname, ".."));

// The packaged app opened a second time (a double click on Windows) brings the first window
// forward instead of failing on the data folder that window holds.
const singleLock = app.isPackaged && !process.env.DJHQ_DATA_DIR;
if (singleLock && !app.requestSingleInstanceLock()) app.exit(0);
else if (singleLock) app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

let win: BrowserWindow | null = null;

/** the system language, as the page gets it too (navigator.language may only be the app's locale) */
const sysLocale = () => app.getPreferredSystemLanguages()[0] || app.getLocale();
/** the language for a dialog opened now: Settings → Language, or the system's (asked each time,
 *  so a change in Settings needs no restart) */
function uiLang(): Lang {
  let pref: unknown;
  try { pref = core.getPrefs().lang; } catch { pref = undefined; }
  return mainLang(pref, sysLocale());
}

/** The application menu in the app's language (Electron's default one is English only):
 *  role items with our own labels, rebuilt when Settings → Language changes. */
let menuLang: Lang | null = null, menuFreed = "";
/** menu items whose key a shortcut of the user's took (web/shortcuts.js: Cmd+M for a cue, say), so the
 *  key reaches the page: on Windows and Linux the accelerator is not registered; on macOS, where
 *  registerAccelerator does nothing, the item keeps its role with an empty accelerator, so the role
 *  still acts on the focused view (Discover's page, not the window's own) */
let freedRoles = new Set<string>();
function freeMenuKeys(combos: string[]) {
  freedRoles = new Set(menuRolesFreed(combos, process.platform));
  buildMenu();
}
function buildMenu() {
  const lang = uiLang(), freed = [...freedRoles].sort().join(",");
  if (lang === menuLang && freed === menuFreed) return;
  menuLang = lang; menuFreed = freed;
  const m = (key: Parameters<typeof mt>[1]) => mt(lang, key);
  const mac = process.platform === "darwin";
  const tpl: Electron.MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: "DJ HQ", submenu: [
      { role: "about", label: m("menu.about") }, { type: "separator" },
      { role: "hide", label: m("menu.hide") }, { role: "hideOthers", label: m("menu.hideOthers") }, { role: "unhide", label: m("menu.unhide") },
      { type: "separator" }, { role: "quit", label: m("menu.quit") },
    ] } as Electron.MenuItemConstructorOptions] : []),
    { label: m("menu.file"), submenu: [mac ? { role: "close", label: m("menu.close") } : { role: "quit", label: m("menu.quit") }] },
    { label: m("menu.edit"), submenu: [
      { role: "undo", label: m("menu.undo") }, { role: "redo", label: m("menu.redo") }, { type: "separator" },
      { role: "cut", label: m("menu.cut") }, { role: "copy", label: m("menu.copy") }, { role: "paste", label: m("menu.paste") },
      { role: "selectAll", label: m("menu.selectAll") },
    ] },
    { label: m("menu.view"), submenu: [
      { role: "reload", label: m("menu.reload") }, { role: "toggleDevTools", label: m("menu.devTools") }, { type: "separator" },
      { role: "resetZoom", label: m("menu.resetZoom") }, { role: "zoomIn", label: m("menu.zoomIn") }, { role: "zoomOut", label: m("menu.zoomOut") },
      { type: "separator" }, { role: "togglefullscreen", label: m("menu.fullScreen") },
    ] },
    { label: m("menu.window"), submenu: [
      { role: "minimize", label: m("menu.minimize") },
      ...(mac ? [{ role: "zoom", label: m("menu.zoom") }, { type: "separator" }, { role: "front", label: m("menu.front") }] as Electron.MenuItemConstructorOptions[]
              : [{ role: "close", label: m("menu.close") }] as Electron.MenuItemConstructorOptions[]),
    ] },
  ];
  freeMenuItems(tpl as MenuTplItem[], freedRoles, process.platform);
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// ---------------- what goes out ----------------
/** Tests (DJHQ_NET_LOG, never in the packaged app): every request the app sends is appended to this file,
 *  one URL per line; "blocked <url>" for one that was stopped before it left. */
const NET_LOG = (!__dirname.includes("app.asar") && process.env.DJHQ_NET_LOG) || "";
function netLog(line: string): void {
  if (!NET_LOG) return;
  try { fs.appendFileSync(NET_LOG, line + "\n"); } catch (e) { console.error("[net log]", e); }
}
/** The pages' own requests (artwork, the embedded view): with SoundCloud turned off none reaches its hosts. */
function watchNet(): void {
  for (const ses of [session.defaultSession, session.fromPartition(SC_PARTITION)])
    ses.webRequest.onBeforeRequest((d, done) => {
      const cancel = !core.scOn() && core.isScHost(d.url);
      netLog(cancel ? "blocked " + d.url : d.url);
      done(cancel ? { cancel: true } : {});
    });
  if (!NET_LOG) return;
  const real = globalThis.fetch;   // the main process's own requests don't pass a session
  globalThis.fetch = (input, init) => {
    netLog(input instanceof Request ? input.url : String(input));
    return real(input, init);
  };
}

// ---------------- embedded SoundCloud ----------------
const SC_HOME = "https://soundcloud.com/discover";
/** hosts that may load inside the view: SoundCloud itself, the sign-in providers it offers and
 *  its bot check (DataDome's captcha-delivery.com): a check that ever opens on its own must stay in
 *  this session, or the cookie it hands out on success lands in the wrong browser */
const SC_HOSTS = /(^|\.)(soundcloud\.com|sndcdn\.com|google\.com|googleapis\.com|gstatic\.com|apple\.com|facebook\.com|fbcdn\.net|recaptcha\.net|captcha-delivery\.com)$/i;
const inView = (url: string) => { try { return SC_HOSTS.test(new URL(url).hostname); } catch { return false; } };

let scView: WebContentsView | null = null;
/** SoundCloud's own pages loop — "you were logged out", reload, same — when an `oauth_token`
 *  cookie is present but expired: the page trusts the cookie, the API rejects it, and the reload
 *  starts over. Dropping the dead token makes the page render as signed out instead, which is a
 *  state the user can act on. */
async function scHeal(): Promise<void> {
  const ses = session.fromPartition(SC_PARTITION);
  const now = Math.floor(Date.now() / 1000);
  for (const c of await ses.cookies.get({ name: "oauth_token" }).catch(() => [])) {
    let exp = 0;
    try { exp = Number(JSON.parse(Buffer.from(c.value.split(".")[1], "base64url").toString("utf8")).exp) || 0; } catch {}
    if (exp && exp < now) {
      await ses.cookies.remove(`https://${(c.domain || "").replace(/^\./, "")}${c.path || "/"}`, c.name).catch(() => {});
    }
  }
}

/** A token refreshed by the page itself lands as a host-only `soundcloud.com` cookie, which
 *  `api-v2.soundcloud.com` never receives — every API call then answers 401 while the page looks
 *  signed in. Mirror it onto `.soundcloud.com`, the form the login flow writes. */
async function scTokenDomain(): Promise<void> {
  const ses = session.fromPartition(SC_PARTITION);
  for (const c of await ses.cookies.get({ name: "oauth_token" }).catch(() => [])) {
    if (!c.hostOnly || c.domain !== "soundcloud.com") continue;
    await ses.cookies.set({ url: "https://soundcloud.com/", name: c.name, value: c.value, domain: ".soundcloud.com", path: "/",
      secure: true, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate }).catch(() => {});
    await ses.cookies.remove("https://soundcloud.com/", c.name).catch(() => {});
  }
}

let scShown = false;

/** The session's token for SoundCloud calls (src/sctoken.ts): a token, no session, or unavailable with a
 *  reason. A renewal loads a soundcloud.com page in the hidden view (only when it has none: a page it
 *  already shows is left alone, it may be playing). A cookie store that cannot be read, or a renewal
 *  that brought nothing, is said as such and never as no session; no cookie is cleared for it. */
const scSessionToken = scTokens({
  cookies: async (name) => (await session.fromPartition(SC_PARTITION).cookies.get({ name, domain: "soundcloud.com" })).map((c) => c.value),
  renew: () => { const wc = scEnsure().webContents; if (!wc.getURL()) return wc.loadURL(SC_HOME); },
});

function scEnsure(): WebContentsView {
  core.assertScOn();
  if (scView) return scView;
  const ses = session.fromPartition(SC_PARTITION);
  // a plain Chrome user agent: Google's sign-in refuses browsers that announce Electron
  ses.setUserAgent(ses.getUserAgent().replace(/ ?(Electron|dj-hq|DJ HQ)\/\S+/gi, ""));
  // backgroundThrottling off: the view plays on with the window on another page, and a track
  // can be started while it is detached (a cover clicked on a list); throttled, SoundCloud's
  // player ignores the press until the view is shown
  const v = new WebContentsView({ webPreferences: { partition: SC_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  v.setBackgroundColor("#ffffff");
  // a track can start from any list before Discover was ever opened: the view then lives
  // detached from the window, and the page needs a real size to lay itself out and play
  v.setBounds({ x: 0, y: 0, width: SC_LAYOUT_WIDTH, height: 800 });
  const wc = v.webContents;
  // sign-in buttons (Google, Apple, Facebook) open a popup window that must really open,
  // in the same session; links out of SoundCloud (shops, download gates) go to the default browser
  wc.setWindowOpenHandler(({ url }) => {
    if (!url || url === "about:blank" || inView(url))
      return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, title: mt(uiLang(), "signIn"),
               webPreferences: { partition: SC_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => { if (!inView(url)) { e.preventDefault(); shell.openExternal(url); } });
  wc.on("did-finish-load", () => { if (scView && scShown) scFit(scView, scView.getBounds().width); void scCookies(); });
  // player keys pressed while the SoundCloud page has the focus: a small listener in the page
  // reports them through the console (the view is sandboxed, with no preload), and they are
  // handed to the UI's dcKey(), the same place that handles keys pressed on the app's own page
  wc.on("dom-ready", () => { scEval(SC_KEYS_JS()); });
  wc.on("did-frame-finish-load", () => { scEval(SC_KEYS_JS()); });   // a frame of the page, such as the track's
  // a track page opened (in the frame of the new page too): its release card may hold a link
  wc.on("did-navigate", scCardWatch);
  wc.on("did-navigate-in-page", scCardWatch);
  wc.on("did-frame-navigate", scCardWatch);
  // a forwarded key counts only right after its native keydown in this view: native input is the
  // only thing a page script cannot fake; the page's console line only says the focus was not in a
  // text field. The held-key flag comes from the native input too
  let keyIn: { combo: string; held: boolean; at: number } | null = null;
  wc.on("before-input-event", (_e, i) => {
    if (i.type !== "keyDown") return;
    const mods = (i.control ? "Ctrl+" : "") + (i.alt ? "Alt+" : "") + (i.shift ? "Shift+" : "") + (i.meta ? "Meta+" : "");
    // the undo key is the one the layout calls Z (kbUndo in web/shortcuts.js), reported as SC_UNDO, as the page does
    const k = String(i.key || "").toLowerCase(), z = k.length === 1 && k.charCodeAt(0) < 0x250 ? k === "z" : i.code === "KeyZ";
    const combo = !i.code ? "" : scKeys.includes(mods + i.code) ? mods + i.code : z && mods + "KeyZ" === SC_UNDO ? SC_UNDO : "";
    keyIn = combo ? { combo, held: !!i.isAutoRepeat, at: Date.now() } : null;
  });
  wc.on("console-message", (e) => {
    const m = /^djhq:key:(.+)$/.exec(e.message || ""), k = keyIn, f = e.frame;
    if (!m || !win || !k || k.combo !== m[1] || Date.now() - k.at > 1000) return;
    if (!f || f.parent || !/^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\//i.test(f.url)) return;
    keyIn = null;   // one native press, at most one key
    win.webContents.executeJavaScript(`typeof dcKey === "function" && dcKey(${JSON.stringify(k.combo)}, ${k.held})`, true).catch(() => {});
  });
  scView = v;
  return v;
}

/** soundcloud.com lays itself out for a ~1200px desktop page and piles up below that;
 *  in a narrower area the page is zoomed out so it keeps its real layout (like browser zoom) */
const SC_LAYOUT_WIDTH = 1200;
function scFit(v: WebContentsView, width: number) {
  const z = Math.max(0.6, Math.min(1, width / SC_LAYOUT_WIDTH));
  if (Math.abs(v.webContents.getZoomFactor() - z) > 0.01) v.webContents.setZoomFactor(z);
}

/** a press on a SoundCloud control, as the mouse would do it: the page's buttons (<a role="button">
 *  these days) listen for the pointer and mouse events, and ignore a bare .click() */
const SC_PRESS_JS = `const press = (el, x, y) => {
  const r = el.getBoundingClientRect();
  if (x === undefined) { x = r.left + r.width / 2; y = r.top + r.height / 2; }
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
};`;
/** Run a script in the SoundCloud page as it is right now. webContents.executeJavaScript holds a
 *  script back until the page's load event, and soundcloud.com is usable (and playing) long before
 *  that: a slow ad or tracker script kept the status poll and the play press waiting for seconds,
 *  with the bar stuck on its spinner. The main frame runs it at once; null when there is no page. */
function scEval<T = unknown>(code: string): Promise<T | null> {
  const wc = scView?.webContents;
  if (!wc || wc.isDestroyed() || !wc.getURL()) return Promise.resolve(null);
  try { return wc.mainFrame.executeJavaScript(code, true).then((r) => r as T, () => null); }
  catch { return Promise.resolve(null); }
}

const scPath = (url: string) => { try { return decodeURI(new URL(url).pathname).replace(/\/+$/, "").toLowerCase(); } catch { return ""; } };
const scSamePage = (a: string, b: string) => { try { const x = new URL(a), y = new URL(b); return x.host === y.host && scPath(a) === scPath(b) && x.search === y.search; } catch { return false; } };
const scOnSite = (url: string) => /^https:\/\/(www\.)?soundcloud\.com\//.test(url);

/** Open another soundcloud.com page through the site's own router (a press on a link, which it
 *  turns into an in-page navigation): no reload, so it takes a fraction of a second and whatever
 *  is playing plays on. The play buttons of the page being left are marked for a few seconds, so
 *  the track starter below never presses one of them while the new page is still being drawn.
 *  The new track page (in its frame, see scStartJs) keeps its elements and only fills them anew,
 *  so there the title of the page being left is what is remembered. */
const scRouteJs = (url: string) => `(() => {
  ${SC_PRESS_JS}
  if (!document.body || document.readyState === 'loading') return null;
  document.querySelectorAll('.sc-button-play, .blockedTrack, .missingListenHero').forEach((x) => { x.__djhqStale = Date.now(); });
  const left = [];
  for (const f of document.querySelectorAll('iframe.webiIframe')) {
    try { const h = f.contentDocument.querySelector('h1'); if (h) left.push(h.textContent); } catch {}
  }
  window.__djhqLeft = { at: Date.now(), h1: left };
  const u = new URL(${JSON.stringify(url)});
  const a = document.createElement('a');
  a.href = u.pathname + u.search + u.hash;
  a.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(a);
  press(a, 0, 0);
  a.remove();
  return 'routed';
})()`;
/** One step of starting the track whose page is open: press its big play button and say what
 *  happened. "playing": the button shows pause, so SoundCloud is playing this track; "gone": the
 *  page says the track is not there; "wait": the page is not drawn yet, or a press was made a moment
 *  ago and gets time to take (a second press would pause it again).
 *  SoundCloud has two track pages. The old one is part of the page itself (.sc-button-play). The
 *  new one (signed-in accounts, late 2026) is drawn in a frame of the same site, iframe.webiIframe
 *  at /n/<path>, with generated class names: there the button is the only one next to the title
 *  (an h1 that is no link), and the page of a track that is not there has the artist's name as a
 *  linked h1 above a list of other tracks, whose play buttons must never be pressed instead. */
const scStartJs = (url: string, ms: number) => `(() => {
  ${SC_PRESS_JS}
  const fresh = (x) => !(x.__djhqStale && Date.now() - x.__djhqStale < 3000);
  if ([...document.querySelectorAll('.blockedTrack, .missingListenHero')].some(fresh)) return 'gone';
  const norm = (p) => decodeURI(p).replace(/\\/+$/, '').toLowerCase();
  const want = ${JSON.stringify(scPath(url))};
  // the page of this track (after 4 s also the page SoundCloud redirected a renamed track to)
  if (norm(location.pathname) !== want && ${ms} < 4000) return 'wait';
  const now = Date.now();
  const b = [...document.querySelectorAll('.soundTitle__playButtonHero .sc-button-play, .fullHero .sc-button-play, .l-listen-hero .sc-button-play, .sc-button-play.playButton')]
    .find((x) => fresh(x) && !x.closest('.playControls') && !x.classList.contains('sc-button-disabled'));
  if (b) {
    if (b.classList.contains('sc-button-pause')) return 'playing';
    if (window.__djhqPressed && now - window.__djhqPressed < 2500) return 'wait';
    window.__djhqPressed = now;
    press(b);
    return 'pressed';
  }
  // the new track page, in its frame
  let hero = null, gone = false;
  for (const f of document.querySelectorAll('iframe.webiIframe')) {
    let d = null;
    try { d = f.contentDocument; } catch {}
    if (!d || !d.body || !f.getBoundingClientRect().width) continue;
    if (norm(d.location.pathname.replace(/^\\/n(?=\\/)/, '')) !== want && ${ms} < 4000) continue;
    // while it loads a page the frame shows the title and button of another one, its own address
    // already changed; the document's title is empty until the page asked for is drawn
    if (!d.title) continue;
    const h = d.querySelector('h1');
    if (!h) continue;
    // still the page that was left (its address changes before it is drawn anew)
    const left = window.__djhqLeft;
    if (left && now - left.at < 8000 && left.h1.includes(h.textContent)) continue;
    if (h.closest('a')) { gone = true; continue; }
    for (let e = h.parentElement, i = 0; e && i < 4 && !hero; e = e.parentElement, i++) {
      const bs = e.querySelectorAll('button');
      if (!bs.length) continue;
      if (bs.length === 1 && bs[0].querySelector('svg') && !bs[0].textContent.trim() && !bs[0].disabled) hero = bs[0];
      break;
    }
    if (hero) break;
  }
  if (!hero) {
    // "not there" has to hold for a second: the frame may still show the page it is leaving
    if (!gone) { window.__djhqGone = 0; return 'wait'; }
    if (!window.__djhqGone) window.__djhqGone = now;
    return now - window.__djhqGone > 1000 ? 'gone' : 'wait';
  }
  window.__djhqGone = 0;
  // its label is in the user's language, so what tells play from pause is SoundCloud's player bar:
  // playing, with this track in it (the bar's link may lack the artist, so the track's own part counts)
  const slug = (p) => norm(p).split('/').pop();
  const t = document.querySelector('.playbackSoundBadge__titleLink');
  const p = document.querySelector('.playControls__play');
  const inBar = !!t && slug(new URL(t.href, location.href).pathname) === slug(want);
  if (inBar && p && p.classList.contains('playing')) return 'playing';
  // a press made a moment ago gets time to take; longer when the track is in the bar and loading.
  // One that did not take (the page was still wiring itself up) is made again
  const since = now - (window.__djhqPressed || 0);
  if (since < 2500 || (inBar && hero.__djhqFor === want && since < 8000)) return 'wait';
  window.__djhqPressed = now;
  hero.__djhqFor = want;
  press(hero);
  return 'pressed';
})()`;

/** the track a list asked for last and how far it got; the status poll hands it to the UI, whose
 *  bottom bar shows its spinner until this says the track plays (or could not be started) */
let scStart: { url: string; state: "starting" | "playing" | "failed" | "gone" } | null = null;
let scGoSeq = 0;
/** the bar's broken link of the track playing now, the badge it was seen with, and the address it stands for
 *  (see nowPlaying, core.scRepairBarUrl) */
let scBarFix: core.ScBarFix | null = null;
const SC_START_MS = 20000;

/** open a page in the view and, when asked, start the track on it */
async function scGo(v: WebContentsView, url: string, play?: boolean) {
  const wc = v.webContents;
  const seq = ++scGoSeq;   // a newer request takes over from this one
  scStart = play ? { url, state: "starting" } : null;
  const cur = wc.getURL();
  // a track to start is on its page whatever the query says (?in=… of a set it was opened from)
  let there = !wc.isLoadingMainFrame() && (play ? scOnSite(cur) && scOnSite(url) && scPath(cur) === scPath(url) : scSamePage(cur, url));
  if (!there && scOnSite(cur) && scOnSite(url) && !wc.isLoadingMainFrame()) {
    there = (await scEval<string>(scRouteJs(url))) === "routed";
    if (seq !== scGoSeq) return;
    // the router did not take it (or SoundCloud changed how links work): load the page the plain way
    if (there) setTimeout(() => { if (seq === scGoSeq && scView === v && scPath(wc.getURL()) !== scPath(url) && !wc.isLoadingMainFrame()) wc.loadURL(url); }, 1500);
  }
  if (!there) wc.loadURL(url);
  if (!play) return;
  const t0 = Date.now();
  const step = async () => {
    if (seq !== scGoSeq || scView !== v) return;
    const r = await scEval<string>(scStartJs(url, Date.now() - t0));
    if (seq !== scGoSeq) return;
    if (r === "playing" || r === "gone") { scStart = { url, state: r }; return; }
    if (Date.now() - t0 > SC_START_MS) { scStart = { url, state: "failed" }; return; }
    setTimeout(step, 250);
  };
  step();
}

/** The release card of SoundCloud's new track page ("LA MENTE · Digital · FREE DL"): its button is
 *  the only place some uploaders put their free download, api-v2 does not have it. The new page is
 *  in its frame (iframe.webiIframe at /n/<path>, generated class names, see scStartJs), so what is
 *  read is every outside link there with a short label of words: the card's button, and the profile
 *  links beside it, which core.scCardSeen sorts out. Links whose text is an address (the
 *  description's, the comments') are left out. The page's h1 goes along: while it loads, the frame
 *  shows another page under the new address, and core checks the title against the track's. */
const SC_CARD_JS = `(() => {
  const out = [];
  for (const f of document.querySelectorAll('iframe.webiIframe')) {
    let d = null;
    try { d = f.contentDocument; } catch {}
    if (!d || !d.body || !d.title || !f.getBoundingClientRect().width) continue;
    const m = /^\\/n(\\/[^\\/]+\\/[^\\/]+)\\/?$/.exec(d.location.pathname);
    const h = d.querySelector('h1');
    if (!m || !h || h.closest('a')) continue;   // not a track page, or a track that is not there
    const links = [];
    for (const a of d.querySelectorAll('a[href]')) {
      // the storefront keeps its link without a scheme ("gaterush.me/a2kHFL"): as an href the page
      // resolves it against soundcloud.com, so the attribute itself is read and made https
      const raw = (a.getAttribute('href') || '').trim();
      const href = !/^([a-z][a-z0-9+.-]*:|\\/|#|\\?|\\.)/i.test(raw) && /^(www\\.)?[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,}([\\/?#]|$)/i.test(raw) ? 'https://' + raw : a.href;
      let u;
      try { u = new URL(href); } catch { continue; }
      if (!/^https?:$/.test(u.protocol) || /(^|\\.)(soundcloud\\.com|sndcdn\\.com)$/i.test(u.hostname)) continue;
      const text = (a.textContent || '').replace(/\\s+/g, ' ').trim() || a.getAttribute('aria-label') || '';
      if (!text || text.length > 80 || /https?:|www\\.|[a-z0-9-]\\.[a-z]{2,}(\\/|$)/i.test(text)) continue;
      links.push([href, text]);
      if (links.length >= 40) break;
    }
    if (links.length) out.push({ path: decodeURI(m[1]), h1: h.textContent.trim(), links });
  }
  return out;
})()`;
/** After a page opened in the view: look at it for a while (the new page draws its card late),
 *  and hand what a release card links to over to core. A newer page starts its own look. */
let scCardSeq = 0;
const scCardDone = new Set<string>();
function scCardWatch() {
  const seq = ++scCardSeq, t0 = Date.now();
  const step = async () => {
    if (seq !== scCardSeq || !scView) return;
    const found = await scEval<{ path: string; h1: string; links: [string, string][] }[]>(SC_CARD_JS);
    for (const c of Array.isArray(found) ? found : []) {
      const key = JSON.stringify(c);
      if (scCardDone.has(key)) continue;
      scCardDone.add(key);
      if (scCardDone.size > 200) scCardDone.delete(scCardDone.values().next().value!);
      core.scCardSeen(c.path, c.h1, c.links).catch((e) => console.error("[sc-card]", e));
    }
    if (Date.now() - t0 < 15000) setTimeout(step, 1500);
  };
  setTimeout(step, 1000);
}

/** keys the Discover page handles (dc.* in web/shortcuts.js, sent through setKeys): forwarded from
 *  the SoundCloud page when the focus is there and nothing is being typed; everything else stays with
 *  the page. A key is a combo as this computer presses it (kbCombo in shortcuts.js): 'Alt+Shift+KeyL' =
 *  Ctrl, Alt, Shift, Meta, then e.code; never the stored 'Mod' */
let scKeys: string[] = ["Space", "ArrowLeft", "ArrowRight", "KeyN", "KeyP", "KeyA", "Shift+KeyA", "KeyL"];
/** this computer's undo key (Cmd+Z / Ctrl+Z), reserved by the system and never a shortcut of its own: forwarded
 *  too, so the Discover page can undo its last removal (dcUndoKey in web/pages/discover.js), but only until
 *  scUndoUntil (setUndoKey; Date.now() time, 0: nothing to undo): otherwise the key is the SoundCloud page's own.
 *  The name it is reported by: which key it is goes by the layout's Z (kbUndo in web/shortcuts.js) */
const SC_UNDO = process.platform === "darwin" ? "Meta+KeyZ" : "Ctrl+KeyZ";
let scUndoUntil = 0;
const scKeysSetJs = () => `window.__djhqKeySet = new Set(${JSON.stringify(scKeys)}); window.__djhqUndo = ${JSON.stringify({ key: SC_UNDO, until: scUndoUntil })};`;
/** the listener goes on the page's document and on each frame's it can reach (the new track page puts the track
 *  in a frame of the same site, and a click there moves the focus into it); each document once. The listener and
 *  its console line are the main window's, so the frame check of the console line in scEnsure holds */
const SC_KEYS_JS = () => `(() => {
  ${scKeysSetJs()}
  const hook = (doc) => {
    if (!doc || doc.__djhqKeys) return;
    doc.__djhqKeys = true;
    doc.addEventListener('keydown', (e) => {
      if (e.isComposing || !e.code) return;
      const mods = (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.metaKey ? 'Meta+' : '');
      const k = String(e.key || '').toLowerCase(), z = k.length === 1 && k.charCodeAt(0) < 0x250 ? k === 'z' : e.code === 'KeyZ';
      const undo = window.__djhqUndo, isUndo = z && mods + 'KeyZ' === undo.key && Date.now() < undo.until;
      const combo = window.__djhqKeySet.has(mods + e.code) ? mods + e.code : isUndo ? undo.key : '';
      if (!combo) return;
      const el = doc.activeElement, tag = el ? el.tagName : '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (el && el.isContentEditable)) return;
      e.preventDefault(); e.stopPropagation();
      console.log('djhq:key:' + combo);
    }, true);
  };
  hook(document);
  for (const f of document.querySelectorAll('iframe')) { try { hook(f.contentDocument); } catch (err) {} }
})()`;
/** the player bar at the bottom of soundcloud.com, driven from outside: play/pause, the
 *  previous or next track of SoundCloud's queue, a jump of n seconds or to second n (class names are SoundCloud's) */
const scPlayerJs = (action: string, n: number) => `(() => {
  ${SC_PRESS_JS}
  const live = (sel) => { const b = document.querySelector(sel); return b && !b.disabled && !b.classList.contains('disabled') && !b.classList.contains('sc-button-disabled') ? b : null; };
  const hit = (sel) => { const b = live(sel); if (b) press(b); return !!b; };
  switch (${JSON.stringify(action)}) {
    case 'toggle': {
      if (hit('.playControls__play')) return { ok: true };
      // nothing queued yet: the first play button on the page (a track page's big one or the first in a list)
      const b = [...document.querySelectorAll('.sc-button-play')].find((x) => !x.closest('.playControls') && !x.classList.contains('sc-button-disabled'));
      if (b) press(b);
      return { ok: !!b };
    }
    case 'pause': {   // only when it plays: a file from disk takes over
      const b = live('.playControls__play');
      if (b && b.classList.contains('playing')) press(b);
      return { ok: true };
    }
    case 'next': return { ok: hit('.playControls__next') };
    case 'prev': return { ok: hit('.playControls__prev') };
    case 'seek': case 'seekto': {   // a jump of n seconds, or to second n (the seek line of the app's bar)
      const rel = ${JSON.stringify(action)} === 'seek';
      const w = document.querySelector('.playbackTimeline__progressWrapper');
      const max = w ? +w.getAttribute('aria-valuemax') : 0, now = w ? +w.getAttribute('aria-valuenow') : 0;
      if (!w || !(max > 0) || !live('.playControls__play')) return { ok: false };
      // a press on the timeline where the new position is, so SoundCloud's own player does the seek
      const to = Math.max(0, Math.min(max, (rel ? now : 0) + ${JSON.stringify(n)}));
      const r = w.getBoundingClientRect();
      press(w, r.left + r.width * (to / max), r.top + r.height / 2);
      return { ok: true, at: to, of: max };
    }
  }
  return { ok: false };
})()`;

/** SoundCloud's bot check. soundcloud.com runs DataDome's tag: a request it refuses (a whole page,
 *  or a fetch to one of the api-v2 paths the tag watches, likes and playlists among them) comes back
 *  403 with a challenge from captcha-delivery.com, which the tag shows in an iframe laid over the
 *  page, the same one a refused page load gets (with a `dd` object, rt 'c', in the page). While it
 *  is up, playing and every write through the view fail. /captcha/ is the check a person solves;
 *  /interstitial/ is the device check that passes by itself, so it does not count. */
const SC_CAPTCHA_URL = /^https:\/\/([^\/]+\.)?captcha-delivery\.com\/captcha/i;
const SC_CAPTCHA_JS = `(() => {
  const dd = (u) => { try { const x = new URL(u, location.href); return /(^|\\.)captcha-delivery\\.com$/i.test(x.hostname) && /^\\/captcha/i.test(x.pathname); } catch { return false; } };
  for (const f of document.querySelectorAll('iframe')) {
    if (!dd(f.src)) continue;
    const r = f.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return true;   // a frame the tag left behind, hidden, is no check
  }
  const c = window.dd;   // a page that is only the check, before its script has drawn the frame
  return !!(c && typeof c === 'object' && c.rt === 'c' && /captcha-delivery\\.com/i.test(String(c.host || '')));
})()`;
/** when a write through the view last came back refused by the bot check: the tag may take a
 *  moment to draw the check, and the notice should not wait for it */
let scCaptchaAt = 0;
async function scCaptcha(): Promise<boolean> {
  const wc = scView?.webContents;
  if (!wc || wc.isDestroyed() || !wc.getURL()) return false;   // no view yet: nothing to look at, and none is made for it
  if (Date.now() - scCaptchaAt < 15000 || SC_CAPTCHA_URL.test(wc.getURL())) return true;   // or the view is on the check itself
  const r = await scEval<boolean>(SC_CAPTCHA_JS);
  if (r !== null) return !!r;
  // the page did not answer (busy loading): the frames the view has loaded say it too
  try { return wc.mainFrame.framesInSubtree.some((f) => SC_CAPTCHA_URL.test(f.url)); } catch { return false; }
}

/** SoundCloud was turned off: the view goes, and whatever it plays or loads with it. The sign-in stays. */
function scDrop(): void {
  scGoSeq++; scStart = null;
  const v = scView;
  if (!v) return;
  if (win && scShown) win.contentView.removeChildView(v);
  scShown = false; scView = null;
  v.webContents.close();
}
/** the session's cookies put right (scHeal, scTokenDomain); no request goes out */
const scCookies = () => scHeal().then(scTokenDomain).catch(() => {});

const sc: ScView = {
  async show(rect: ScRect, url?: string, play?: boolean) {
    if (!win) return;
    const v = scEnsure();
    if (!scShown) { win.contentView.addChildView(v); scShown = true; }
    v.setBounds(rect);
    scFit(v, rect.width);
    const cur = v.webContents.getURL();
    if (url) scGo(v, url, play);
    else if (!cur) v.webContents.loadURL(SC_HOME);
  },
  hide() {
    if (win && scView && scShown) { win.contentView.removeChildView(scView); scShown = false; }
  },
  setBounds(rect: ScRect) { if (scView && scShown) { scView.setBounds(rect); scFit(scView, rect.width); } },
  setKeys(keys: string[]) { scKeys = keys; if (scView) scEval(scKeysSetJs()); },
  setUndoKey(until: number) { scUndoUntil = until; if (scView) scEval(scKeysSetJs()); },
  navigate(url: string, play?: boolean) { scGo(scEnsure(), url, play); },
  back() { const h = scView?.webContents.navigationHistory; if (h && h.canGoBack()) h.goBack(); },
  async player(action: string, n?: number) {
    if (action === "pause") { scGoSeq++; scStart = null; }   // a track that is still being started is called off too
    return (await scEval<{ ok: boolean; at?: number; of?: number }>(scPlayerJs(action, Number(n) || 0))) || { ok: false };
  },
  url() { return scView ? scView.webContents.getURL() : ""; },
  async nowPlaying() {
    // the player bar at the bottom of soundcloud.com; class names are SoundCloud's and may change
    const now = await scEval<{ url: string; title: string; artist: string; playing: boolean; at: number; of: number; repaired?: boolean; unresolved?: boolean }>(`(() => {
      const badge = document.querySelector('.playbackSoundBadge');
      const t = badge && (badge.querySelector('.playbackSoundBadge__titleLink') || badge.querySelector('a[href][title]:not(.playbackSoundBadge__avatar)'));
      if (!t) return null;
      const a = badge.querySelector('a.playbackSoundBadge__lightLink') || badge.querySelector('.playbackSoundBadge__lightLink a');
      const p = document.querySelector('.playControls__play');
      // position and length in seconds, from the timeline (0 when it is not there)
      const w = document.querySelector('.playbackTimeline__progressWrapper');
      const num = (k) => { const v = w ? +w.getAttribute(k) : 0; return v > 0 ? v : 0; };
      return { at: num('aria-valuenow'), of: num('aria-valuemax'),
               url: t.href, title: t.getAttribute('title') || t.textContent.trim(), artist: a ? (a.getAttribute('title') || a.textContent.trim()) : '',
               playing: !!(p && p.classList.contains('playing')) };
    })()`);
    // a track started from SoundCloud's new track page can sit in the bar with a link that has
    // "undefined" for the artist: the page it was started from has the real address
    if (now) {
      const r = core.scRepairBarUrl(now, [scStart?.url, scView?.webContents.getURL()], scBarFix);
      scBarFix = r.fix;
      now.url = r.url;
      if (r.repaired) now.repaired = true;
      if (r.unresolved) now.unresolved = true;   // a broken link nothing could repair: no known track
    }
    return now;
  },
  starting() { return scStart; },
  captcha: scCaptcha,
  token: async () => { core.assertScOn(); return scSessionToken.token(); },
  async api(method, url, headers, body, before) {
    const wc = scEnsure().webContents;
    if (SC_CAPTCHA_URL.test(wc.getURL())) throw core.scCaptchaError();   // on the check itself: don't navigate away from it
    // the page must be a loaded soundcloud.com page (the user may add from Not in playlist before ever opening Discover)
    // (the page's document is enough for a fetch: its load event can be many seconds later, see scEval)
    const onSc = /^https:\/\/(www\.|m\.)?soundcloud\.com\//.test(wc.getURL());
    if (!onSc || wc.isLoadingMainFrame()) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(t); wc.removeListener("dom-ready", done); resolve(); };
        const t = setTimeout(done, 20000);
        wc.on("dom-ready", done);
        if (!onSc) wc.loadURL(SC_HOME);
      });
    }
    // the bot check is up: the request would only be refused again (or wait for the check)
    if (await scCaptcha()) throw core.scCaptchaError();
    // the wait above can take many seconds and the player may move on: the caller's last check
    if (before) await before();
    core.assertScOn();   // after every wait above: the switch may have been turned off meanwhile
    const code = `(async () => {
      try {
        const r = await fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, headers: ${JSON.stringify(headers)},
          body: ${body === undefined ? "undefined" : JSON.stringify(body)}, credentials: "include" });
        return { status: r.status, body: await r.text() };
      } catch (e) { return { status: 0, body: String(e && e.message || e) }; }
    })()`;
    const r = await (wc.mainFrame.executeJavaScript(code, true) as Promise<{ status: number; body: string }>);
    // refused by the bot check: its answer is {"url":"https://geo.captcha-delivery.com/captcha/?…"}
    if (r && r.status === 403 && core.scCaptchaBody(r.body)) scCaptchaAt = Date.now();
    return r;
  },
  async signOut() {
    const ses = session.fromPartition(SC_PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    // the addon keeps its own copy of the session; leaving it behind would keep a dead token around
    await addons.onSignOut();
    if (scView) scView.webContents.loadURL(SC_HOME);
  },
};

/** The file dialogs: a configuration to import, or a collection exported from rekordbox. */
const PICK_TEXT = { config: "pick.config", rb_export: "pick.rb_export" } as const satisfies Record<PickKind, string>;
async function pickFile(kind: PickKind): Promise<string | null> {
  const lang = uiLang();
  const opt: Electron.OpenDialogOptions = { title: mt(lang, PICK_TEXT[kind]), properties: ["openFile"] };
  if (kind === "config") {
    opt.filters = [{ name: mt(lang, "filter.config"), extensions: ["json"] }, { name: mt(lang, "filter.allFiles"), extensions: ["*"] }];
    opt.defaultPath = app.getPath("documents");
  } else {
    opt.filters = [{ name: mt(lang, "filter.rbXml"), extensions: ["xml"] }];
    opt.defaultPath = path.join(app.getPath("home"), "Documents");
  }
  const r = win ? await dialog.showOpenDialog(win, opt) : await dialog.showOpenDialog(opt);
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

/** Export configuration (or the raw data): a save dialog (Documents by default), then the file written whole. */
async function saveFile(defaultName: string, text: string, kind: "config" | "raw" | "m3u" | "txt" = "config"): Promise<string | null> {
  const lang = uiLang();
  const opt: Electron.SaveDialogOptions = { title: mt(lang, kind === "m3u" ? "save.m3u" : kind === "txt" ? "save.txt" : kind === "raw" ? "save.raw" : "save.config"),
    defaultPath: path.join(app.getPath("documents"), defaultName),
    filters: [kind === "m3u" ? { name: mt(lang, "filter.m3u"), extensions: ["m3u8"] } : kind === "txt" ? { name: mt(lang, "filter.txt"), extensions: ["txt"] }
      : { name: mt(lang, kind === "raw" ? "filter.raw" : "filter.config"), extensions: ["json"] }] };
  const r = win ? await dialog.showSaveDialog(win, opt) : await dialog.showSaveDialog(opt);
  if (r.canceled || !r.filePath) return null;
  core.writeFileAtomic(r.filePath, text);
  return r.filePath;
}

// ---------------- the addon ----------------

/** Where the addon keeps its data. A packaged app: <userData>/addons/<id>/. An unpackaged run
 *  never touches <userData>/addons (it shares that folder with the installed app) and never the
 *  app's own folder: <DJHQ_DATA_DIR>/addons-dev/<id>/, or else dev-data/<id>/ next to the folder
 *  in DJHQ_ADDON_DIR. Null when there is nowhere safe. */
function addonDataDir(id: string): string | null {
  if (app.isPackaged) return path.join(app.getPath("userData"), "addons", id);
  if (process.env.DJHQ_DATA_DIR) return path.join(process.env.DJHQ_DATA_DIR, "addons-dev", id);
  if (process.env.DJHQ_ADDON_DIR) return path.join(path.resolve(process.env.DJHQ_ADDON_DIR), "..", "dev-data", id);
  return null;
}

/** The host the addon gets: everything it may use from the app, and nothing else. */
function addonHost(id: string, dir: string, keys: access.Store | null): addons.AddonHost {
  const file = path.join(dir, "settings.json");
  let cache: Record<string, unknown> | null = null;
  const read = (): Record<string, unknown> => {
    if (cache) return cache;
    try { cache = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { cache = {}; }
    return cache!;
  };
  return {
    api: addons.HOST_API,
    appVersion: app.getVersion(),
    devMode: core.DEV_MODE,
    electron: require("electron"),
    dataDir: dir,
    scPartition: SC_PARTITION,
    downloadsDir: () => core.inboxDir(),
    directKind: (url) => core.directKind(url),
    fileUrl: (url) => directdl.fileUrl(url),
    stop: {
      signal: () => dlstop.signal(),
      onStop: (fn) => dlstop.onStop(fn),
      until: (p, s) => dlstop.until(p, s),
      fetchSignal: (ms) => dlstop.fetchSignal(ms),
      stopped: () => dlstop.stopped(),
      timedOut: () => dlstop.timedOut(),
      isStop: (e) => dlstop.isStop(e),
    },
    legacySettings: () => core.legacySettings(),
    store: {
      get: read,
      set: (patch) => {
        cache = { ...read(), ...patch };
        fs.mkdirSync(dir, { recursive: true });
        core.writeFileAtomic(file, JSON.stringify(cache, null, 2), 0o600);
      },
    },
    // its own file: nothing else of the addon's folder (keys, grants) is ever synced
    shared: sharedStore(id, path.join(dir, "shared.json")),
    freeLinks: () => core.freeLinks(),
    error: (code, text, vars) => core.appError(code, text, vars),
    reveal: (p) => shell.showItemInFolder(p),
    log: (m) => console.log(`[addon:${id}] ${m}`),
    // only with a key on this computer; nothing is sent unless the addon asks
    service: keys && keys.hasKey() ? { post: (p, body) => keys.addonPost(p, body) } : undefined,
  };
}

/** The packaged app's key and build store in <userData>/addons/ (src/access.ts). */
function accessStore(): access.Store | null {
  if (!app.isPackaged) return null;
  return accessStoreAt(path.join(app.getPath("userData"), "addons"));
}

/** The key store in `dir`. Reading it never touches the network. */
function accessStoreAt(dir: string): access.Store {
  return access.store({
    dir,
    base: access.serviceUrl(process.env),
    channel: access.channelOf(process.env),
    signers: addons.SIGNERS,
    api: addons.HOST_API,
    appVersion: app.getVersion(),
    // the key service only, through the system's proxy and certificates; a POST never follows a redirect
    request: async (url, init) => {
      const r = await net.fetch(url, {
        method: init.method, headers: init.headers, body: init.body as any, signal: init.signal,
        cache: "no-store", redirect: init.method === "GET" ? "follow" : "error",
      });
      return { status: r.status, bytes: async () => Buffer.from(await r.arrayBuffer()) };
    },
    writeAtomic: (p, data, mode) => core.writeFileAtomic(p, data, mode),
  });
}


/** the minimum and the size follow the display the window is on (moved to another one, displays changed); returns the undo of its listeners */
function keepOnDisplay(w: BrowserWindow): () => void {
  let timer: NodeJS.Timeout | null = null;
  const fit = () => {
    if (w.isDestroyed() || w.isFullScreen() || w.isMaximized() || w.isMinimized()) return;
    const bounds = w.getBounds();
    const work = screen.getDisplayMatching(bounds).workArea;
    const { minWidth, minHeight } = windowSize(work);
    w.setMinimumSize(minWidth, minHeight);
    if (bounds.width > work.width || bounds.height > work.height) w.setBounds(fitBounds(bounds, work));
  };
  w.on("move", () => { if (timer) clearTimeout(timer); timer = setTimeout(fit, 300); });
  screen.on("display-metrics-changed", fit);
  screen.on("display-added", fit);
  screen.on("display-removed", fit);
  return () => {
    if (timer) clearTimeout(timer);
    screen.removeListener("display-metrics-changed", fit);
    screen.removeListener("display-added", fit);
    screen.removeListener("display-removed", fit);
  };
}

app.whenReady().then(async () => {
  watchNet();
  let server: Awaited<ReturnType<typeof startServer>>;
  // the addon loads before the server starts and never waits for the network; a failure here
  // never keeps the app from starting
  const keys = accessStore();
  await addons.init({
    hostFor: (id) => {
      const dir = addonDataDir(id);
      if (!dir) throw new Error("no data folder for the addon: set DJHQ_DATA_DIR or DJHQ_ADDON_DIR");
      fs.mkdirSync(dir, { recursive: true });
      // an unpackaged run uses a key and device key only when they are in its own dev data
      let svc = keys;
      if (!app.isPackaged) {
        const dev = accessStoreAt(path.dirname(dir));
        svc = dev.hasKey() && dev.hasDevice() ? dev : null;
      }
      return addonHost(id, dir, svc);
    },
    store: keys,
    relaunch: () => { app.relaunch(); app.quit(); },
  }, !app.isPackaged).catch((e) => console.error("[addon] not loaded:", e));
  // the TIDAL login: its window and its file (src/tidallogin.ts), the rest in src/tidalauth.ts. Nothing is asked of TIDAL,
  // and no key is touched, until the user presses Connect (the file is read only when it exists)
  const tidalWin = tidalWindow({ parent: () => win, title: () => mt(uiLang(), "tidalSignIn"), netLog, openExternal: (u) => { shell.openExternal(u).catch(() => {}); } });
  const tidal = tidalAuth({
    fetch: (url, init) => globalThis.fetch(url, init),   // looked up at each call: DJHQ_NET_LOG wraps it (watchNet)
    store: tidalStore(path.join(dataDir, "tidal-login.json"), safeStorage),
    openLogin: tidalWin.open, closeLogin: tidalWin.close,
  });
  try {
    server = await startServer({
      dataDir,
      tidal,
      port: Number(process.env.DJHQ_PORT || 0),
      pickFolder: async () => {
        const r = await dialog.showOpenDialog(win!, {
          title: mt(uiLang(), "pick.musicFolder"),
          properties: ["openDirectory"],
        });
        return r.canceled ? null : r.filePaths[0];
      },
      pickFile,
      saveFile,
      reveal: (p) => shell.showItemInFolder(p),
      trash: (p) => shell.trashItem(p),
      packaged: app.isPackaged,
      sc,
      prefsChanged: buildMenu,
      menuKeys: freeMenuKeys,
      updater: createUpdater(flushForUpdate) || undefined,
    });
  } catch (e: any) {
    if (e?.code !== "db_in_use") throw e;
    console.error("DJ HQ is already open. " + IN_USE_TEXT(dataDir));
    // the database is held by the other window, so its Settings → Language can't be read here
    const lang = mainLang(undefined, sysLocale());
    dialog.showErrorBox(mt(lang, "inUse.title"), mt(lang, "inUse.body", { dir: dataDir }));
    app.exit(1);
    return;
  }
  const port = (server.address() as any).port;
  if (core.scOn()) await scCookies();
  core.setScSwitchHook((on) => { if (on) void scCookies(); else scDrop(); });
  buildMenu();

  const mac = process.platform === "darwin";
  const work = screen.getPrimaryDisplay().workArea;
  const size = windowSize(work);
  win = new BrowserWindow({
    ...size,
    x: work.x + Math.floor((work.width - size.width) / 2),
    y: work.y + Math.floor((work.height - size.height) / 2),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0c0c0e" : "#f2f2ef",   // Cue, so no flash of other colors
    title: "DJ HQ",
    icon: path.join(__dirname, "..", "web", "icon.png"),   // Windows; macOS uses build/icon.png
    // macOS: the window chrome blends into the sidebar (traffic lights over it)
    ...(mac ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 18 } } : {}),
  });
  // the window also frames another site's player, so what it asks to open is not all the app's own
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (core.isWebUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  // the page follows the system language (Settings → Language: Automatic); navigator.language may only be the app's locale
  const q = new URLSearchParams({ ...(mac ? { titlebar: "inset" } : {}), syslang: sysLocale() });
  win.loadURL(`http://127.0.0.1:${port}/?${q}`);
  const unfit = keepOnDisplay(win);
  win.on("close", (e) => {
    if (pageFlushed) return;
    e.preventDefault();
    void flushPage().finally(() => win?.close());
  });
  win.on("closed", () => { unfit(); win = null; scShown = false; scView = null; });
  // back to DJ HQ: what another computer changed meanwhile comes in
  win.on("focus", () => sync.pull("focus"));
});

app.on("window-all-closed", () => {
  // work the addon has in flight keeps the app up for a while, then the addon is let go and the app quits
  void addons.whenIdle(120000).then(() => { addons.dispose(); app.quit(); });
});
// what the page still holds back (an edit waiting its moment, web/pages/cues.js flushEdits) goes before the window does,
// a few seconds at most
let pageFlushed = false;
async function flushPage(): Promise<void> {
  if (pageFlushed || !win || win.isDestroyed()) return;
  pageFlushed = true;
  const late = new Promise((r) => setTimeout(r, 3000).unref());
  await Promise.race([win.webContents.executeJavaScript("typeof flushEdits === 'function' && flushEdits()"), late]).catch(() => {});
}
// an update closes the windows itself, so the edits go before it; one that did not start leaves the app as it was
const flushForUpdate = (): Promise<void> => flushPage().finally(() => { setTimeout(() => { pageFlushed = false; }, 10000).unref(); });
// those edits first, then the last changes (and "last seen") to the sync folder, a few seconds at most
let quitFlushed = false;
app.on("before-quit", (e) => {
  if (quitFlushed || (!win && !sync.syncFolder())) return;
  quitFlushed = true;
  e.preventDefault();
  void flushPage().then(() => sync.syncFolder() ? sync.flush(3000) : undefined).finally(() => app.quit());
});
// every save is on disk already; closing releases the database's lock and journal file
app.on("will-quit", () => core.shutdown());
process.on("SIGINT", () => app.quit());
process.on("SIGTERM", () => app.quit());
// a throw from the addon switches it off for this run and counts against its build; anything else
// keeps Electron's own error box, so the app without an addon behaves exactly as before
process.on("uncaughtException", (e) => {
  if (addons.crashed(e)) return;
  dialog.showErrorBox("DJ HQ", String((e && e.stack) || e));
});
process.on("unhandledRejection", (e) => {
  if (addons.crashed(e)) return;
  console.error("Unhandled promise rejection:", e);
});
