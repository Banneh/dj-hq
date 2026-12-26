/** DJ HQ HTTP server: serves web/index.html and the JSON API documented in
 *  README.md ("HTTP API"). Runs inside the Electron main process, or
 *  standalone: `node dist/server.js`. Mutating requests are queued so file
 *  operations never overlap. The saved data is in djhq.db in the data folder (see store.ts). */
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import * as core from "./core";
import * as config from "./config";
import * as beatport from "./beatport";
import * as linksearch from "./linksearch";
import { scNumber, stateOut } from "./trackid";
import * as lookups from "./lookups";   // what the link searches found reaches core's rows through its hook
import * as directdl from "./directdl";
import * as dlstop from "./dlstop";
import { cueFixRoute } from "./cuefix";
import { remapExport } from "./aiff";
import { aifAsWav } from "./aifplay";
import * as watch from "./watch";
import * as rekordbox from "./rekordbox";
import * as rblibrary from "./rblibrary";
import * as setbuilder from "./setbuilder";
import * as addons from "./addons";
import * as sync from "./sync";
import * as syncmusic from "./syncmusic";
import * as syncfiles from "./syncfiles";
import * as notices from "./notices";
import type { ScToken } from "./sctoken";
import type { TidalAuth } from "./tidalauth";
import type { Listed } from "./sources";
import { setTidalAuth, lists as tidalLists } from "./sources/tidal";

export interface ServerOpts {
  dataDir: string;
  port: number;
  pickFolder?: () => Promise<string | null>;
  /** choose one file of a kind (Electron only) */
  pickFile?: (kind: PickKind) => Promise<string | null>;
  /** ask where to save a file (a save dialog) and write `text` there; null when cancelled (Electron only).
   *  kind: a configuration (default) or the raw data (state.json) */
  saveFile?: (defaultName: string, text: string, kind?: "config" | "raw" | "m3u" | "txt") => Promise<string | null>;
  /** show a file in the OS file manager (Electron only) */
  reveal?: (p: string) => void;
  /** move a file to the system's trash (Electron's shell.trashItem); none headless */
  trash?: (p: string) => Promise<void>;
  /** true inside the packaged desktop app (enables the download link in update notices) */
  packaged?: boolean;
  /** the embedded SoundCloud view behind the Discover page (Electron only) */
  sc?: ScView;
  /** the TIDAL login (the desktop app only: src/tidalauth.ts with Electron's window and safeStorage); none headless */
  tidal?: TidalAuth;
  /** the app's own updates (packaged desktop app only, see updater.ts) */
  updater?: Updater;
  /** called after the page saved its prefs (Electron: the menu follows Settings → Language) */
  prefsChanged?: () => void;
  /** the app menu lets go of these keys, every shortcut with Cmd / Ctrl (Electron only) */
  menuKeys?: (taken: string[]) => void;
}

/** the key combos of a request ('Alt+KeyL': letters, digits and +), the first n */
function keyCombos(v: unknown, n: number): string[] {
  return Array.isArray(v) ? v.filter((k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9+]{1,40}$/.test(k)).slice(0, n) : [];
}

/** config: a configuration file to import, rb_export: a collection exported from rekordbox */
export type PickKind = "config" | "rb_export";

/** An error as JSON: the message, plus its stable code (and vars) when it has one; an error that
 *  carries `body` (an object) adds its fields at the top. A file operation another computer's
 *  lease blocks (cloud sync) is {error: "sync_locked", machine_name, op, since} (+ code, vars). */
const errBody = (e: any) => {
  const vars = e?.vars && typeof e.vars === "object" ? e.vars : null;
  const locked = e?.code === "sync_locked";
  return {
    ...(locked ? { machine_name: vars?.machine_name ?? "", op: vars?.op ?? "", since: vars?.since ?? 0 } : {}),
    ...(e?.body && typeof e.body === "object" && !Array.isArray(e.body) ? e.body : {}),
    error: locked ? "sync_locked" : String(e?.message || e),
    ...(typeof e?.code === "string" && /^[a-z][a-z0-9_]*$/.test(e.code) ? { code: e.code }
        : String(e?.message || e) === core.SC_CAPTCHA ? { code: "sc_captcha" } : {}),
    ...(vars ? { vars } : {}) };
};
/** the HTTP status of an error: its own `status` (400–599), else 423 for sync_locked, else 500 */
const errStatus = (e: any): number => Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 ? e.status
  : e?.code === "sync_locked" ? 423 : 500;
/** the sync routes' errors (docs/arch/sync/api.md): {error: <code>, code, vars?, message} */
const syncErrBody = (e: any) => {
  const code = typeof e?.code === "string" && /^[a-z][a-z0-9_]*$/.test(e.code) ? e.code : "sync_failed";
  return { ...(e?.body && typeof e.body === "object" && !Array.isArray(e.body) ? e.body : {}),
           error: code, code, ...(e?.vars && typeof e.vars === "object" ? { vars: e.vars } : {}), message: String(e?.message || e) };
};

/** `files` of a run's request (the whole collection's: what it works on) as strings */
const fileList = (data: any): string[] => Array.isArray(data?.files) ? data.files.map(String) : [];
/** the files a run is cut down to: none when the request names no list (with a playlist open an empty list is no work) */
const namedList = (data: any): string[] | undefined => Array.isArray(data?.files) ? fileList(data) : undefined;

/** where the app's own update is: checking, none (up to date), downloading (percent), ready
 *  (downloaded: installs on restart or quit), error (the page falls back to the release link) */
export interface UpdState {
  supported: boolean;
  state: "idle" | "checking" | "none" | "downloading" | "ready" | "error";
  version?: string;
  percent?: number;
  error?: string;
}
export interface Updater {
  status(): UpdState;
  /** look for a newer release; a newer one starts downloading by itself */
  check(): Promise<UpdState>;
  /** quit and install the downloaded update; false when none is ready */
  install(): boolean;
}

export interface ScRect { x: number; y: number; width: number; height: number; }
export interface ScView {
  /** attach the view to the window at these window coordinates (loads SoundCloud the first time);
   *  with a url that page is opened, and with play the track on it is started */
  show(rect: ScRect, url?: string, play?: boolean): Promise<void>;
  hide(): void;
  setBounds(rect: ScRect): void;
  /** the key combos Discover handles ('Alt+KeyL', as this computer presses them: kbLive in web/shortcuts.js, never
   *  'Mod'): forwarded from the SoundCloud page */
  setKeys(keys: string[]): void;
  /** the system's undo key is forwarded from the SoundCloud page too, until this time (Date.now()'s; 0: not at all) */
  setUndoKey(until: number): void;
  navigate(url: string, play?: boolean): void;
  back(): void;
  /** drive the SoundCloud player bar: "toggle" (play/pause), "pause", "next", "prev", "seek" by n seconds or "seekto" second n */
  player(action: string, n?: number): Promise<{ ok: boolean; at?: number; of?: number }>;
  /** the track the SoundCloud player bar is showing, straight from the page; `repaired`: the bar's link was
   *  broken and `url` is the address it was taken to stand for (core.scRepairBarUrl); `unresolved`: the link is broken
   *  and nothing could repair it, so it stands for no known track */
  nowPlaying(): Promise<{ url: string; title: string; artist: string; playing: boolean; at: number; of: number; repaired?: boolean; unresolved?: boolean } | null>;
  /** the track a list asked to play last and whether SoundCloud started it; null when none was asked for */
  starting(): { url: string; state: "starting" | "playing" | "failed" | "gone" } | null;
  /** true while SoundCloud's bot check (a DataDome captcha) is up in the view; false when there is no view */
  captcha(): Promise<boolean>;
  /** the page the view is on ("" before the first load) */
  url(): string;
  /** the session's token (src/sctoken.ts): `token`, `none` only when nobody is signed in for sure, or
   *  `unavailable` with a code when the session could not be read (that is never a sign-out) */
  token(): Promise<ScToken>;
  /** forget the SoundCloud session (cookies + storage) */
  signOut(): Promise<void>;
  /** run an api-v2 request inside the SoundCloud page (see core.ScTransport) */
  api: core.ScTransport;
}

export function startServer(opts: ServerOpts): Promise<http.Server> {
  core.init(opts.dataDir, !!opts.pickFolder, !!opts.reveal);
  syncmusic.init({ dataDir: opts.dataDir, packaged: !!opts.packaged });
  core.setTrash(opts.trash || null);
  core.setScTransport(opts.sc ? opts.sc.api : null);
  setTidalAuth(opts.tidal || null);
  watch.start();
  rekordbox.init();

  // file-mutating actions run one at a time
  let queue: Promise<any> = Promise.resolve();
  function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const r = queue.then(() => fn());
    queue = r.catch(() => {});
    return r;
  }

  // the cloud-folder sync: its apply step runs in the queue
  sync.init({ dataDir: opts.dataDir, packaged: !!opts.packaged, enqueue,
              rekordbox: { here: () => fs.existsSync(rekordbox.masterDbPath()), set: (on) => rekordbox.op({ op: "set", on }) } });
  // music folders in a cloud drive: leases, remote moves, files only in the cloud (syncmusic.ts)
  sync.setMusicHooks(syncmusic, syncfiles);
  // the Undo of a move the app was killed in goes on, before anything else touches the files
  enqueue(() => core.finishUndos()).catch((e) => console.error("DJ HQ could not finish an Undo it was stopped in: " + String(e?.message || e)));

  // UI preferences (theme, "tour seen", dismissed update) are kept in the database with the
  // rest: the window's origin changes with the port, so browser storage would forget them.
  const readPrefs = (): Record<string, unknown> => core.getPrefs();
  // the configuration file saved last (Show in folder may reveal it, nothing else the request names)
  let savedConfig = "";
  // and the copies of the data that the last import saved
  let importBackups: string[] = [];
  // the export can carry a private playlist link: only this computer's own pages may download it
  // this server's own address, with its port (opts.port may be 0: the port is known once it listens)
  let ownPort = 0;
  const ownHost = (h: string) => { const m = /^(127\.0\.0\.1|localhost):(\d+)$/i.exec(h); return !!m && Number(m[2]) === ownPort; };
  const localHost = (req: http.IncomingMessage) => ownHost(String(req.headers.host || ""));
  const webDir = path.join(__dirname, "..", "web");
  const indexPath = path.join(webDir, "index.html");
  const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
    ".woff2": "font/woff2", ".json": "application/json; charset=utf-8",
  };

  // Discover page: the embedded SoundCloud view and the signed-in user's actions.
  // Status calls are not queued (they poll); add/remove touch the saved data, so they are.
  const rect = (d: any): ScRect => ({ x: Math.round(+d.x || 0), y: Math.round(+d.y || 0), width: Math.max(0, Math.round(+d.width || 0)), height: Math.max(0, Math.round(+d.height || 0)) });
  // The status poll reads the session and the player side by side, and the player's part never waits long for the
  // rest: the bar follows the player also while the session is slow or can't be read.
  /** how long a poll waits for the session and what the account can do, unless it asks for them ({wait: true});
   *  how long for the lookup of a new track; when a lookup that failed is tried again; how old a session read
   *  under way may be for a poll to join it */
  const SC_STATUS_MS = 2500, SC_LOOKUP_MS = 1000, SC_LOOKUP_RETRY_MS = 3000, SC_SESSION_JOIN_MS = 30000;
  /** p's value, or late() when it is not there by `until` (Date.now()'s; 0: no limit). p goes on either way,
   *  and what it does later, an error too, is no one's concern here */
  const inTime = <T>(p: Promise<T>, until: number, late: () => T): Promise<T> => !until ? p : new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(late()), Math.max(0, until - Date.now()));
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
  /** the session read under way, which polls share: a renewal takes longer than a poll waits */
  type ScRead = { token: string | null; who: core.ScSession };
  let sessionRead: { at: number; p: Promise<ScRead> } | null = null;
  const readSession = (sc: ScView): Promise<ScRead> => {
    if (sessionRead && Date.now() - sessionRead.at < SC_SESSION_JOIN_MS) return sessionRead.p;
    const read = { at: Date.now(), p: (async (): Promise<ScRead> => {
      const tok = await sc.token();
      return { token: tok && tok.state === "token" ? tok.token : null, who: await core.scSession(tok) };
    })() };
    sessionRead = read;
    const done = () => { if (sessionRead === read) sessionRead = null; };
    read.p.then(done, done);
    return read.p;
  };
  /** what the account could do the last time it was read, for a poll that can't wait for it again */
  let canKnown: { user: number; lib: string; link: string; can: core.ScCan } | null = null;
  const readCan = (token: string, me: core.ScUser, until: number): Promise<core.ScCan | null> => {
    const lib = core.activeLib();
    const read = core.scCanWrite(token).then((can) => {
      if (lib) canKnown = { user: me.id, lib: lib.id, link: lib.url, can };
      return can;
    }, (e: any): core.ScCan => { const it = core.errItem("", e); return { ok: false, why: it.text, why_code: it.code, why_vars: it.vars, likes: false }; });
    return inTime<core.ScCan | null>(read, until, () =>
      canKnown && lib && canKnown.user === me.id && canKnown.lib === lib.id && canKnown.link === lib.url ? canKnown.can : null);
  };
  /** the track behind the player's link: looked up once, kept for the polls after, tried again after a failure */
  let nowCache: { url: string; now: core.ScNow | null; done: boolean; run: Promise<void> | null; failedAt: number } =
    { url: "", now: null, done: false, run: null, failedAt: 0 };
  async function lookUp(url: string): Promise<core.ScNow | null> {
    if (url !== nowCache.url) nowCache = { url, now: null, done: false, run: null, failedAt: 0 };
    if (!nowCache.done && !nowCache.run && Date.now() - nowCache.failedAt >= SC_LOOKUP_RETRY_MS)
      nowCache.run = core.scNow(url).then(
        (r) => { if (nowCache.url === url) Object.assign(nowCache, { now: r, done: true, run: null }); },
        () => { if (nowCache.url === url) Object.assign(nowCache, { run: null, failedAt: Date.now() }); });
    if (nowCache.run) await inTime(nowCache.run, Date.now() + SC_LOOKUP_MS, () => undefined);
    return nowCache.url === url ? nowCache.now : null;
  }
  /** the player's part of the status: what its bar shows, with the track it stands for (null while it is not known) */
  async function readPlayer(sc: ScView): Promise<{ now: any; track: core.ScNow | null }> {
    let now: Awaited<ReturnType<ScView["nowPlaying"]>> = null;
    try { now = await sc.nowPlaying(); } catch {}
    if (!now || !now.url) return { now, track: null };
    const url = now.url.split(/[?#]/)[0];
    const found = await lookUp(url);
    // a repaired link stands for the badge only when the track it resolves to has the badge's title and artist
    const track = found && !now.unresolved && (!now.repaired || core.scBadgeMatches(found, now)) ? found : null;
    return { now: { ...now, url }, track };
  }
  async function scRoute(action: string, data: any): Promise<any> {
    const sc = opts.sc;
    // turned off: the poll is answered without a look at the view; only hiding it still works
    if (!core.scOn() && action !== "hide") {
      if (action === "status") return { available: false, disabled: true };
      core.assertScOn();
    }
    if (!sc) return { available: false };
    switch (action) {
      case "show":   await sc.show(rect(data), data.url ? String(data.url) : undefined, !!data.play); return { ok: true };
      case "hide":   sc.hide(); return { ok: true };
      case "bounds": sc.setBounds(rect(data)); return { ok: true };
      case "keys": {
        sc.setKeys(keyCombos(data.keys, 20)); return { ok: true };
      }
      case "undokey": sc.setUndoKey(Number(data.until) || 0); return { ok: true };   // {until}
      case "nav": {
        if (data.action === "back") sc.back();
        else if (data.action === "signin") sc.navigate("https://soundcloud.com/signin");
        else if (data.action === "home") sc.navigate("https://soundcloud.com/discover");
        else if (data.action === "playlist") { const l = core.activeLib(); if (l) sc.navigate(l.url); }
        else if (typeof data.url === "string" && /^https:\/\/(www\.|m\.)?soundcloud\.com\//.test(data.url)) {
          if (data.play && await sc.captcha()) throw core.scCaptchaError();   // the track would never start: say why at once
          sc.navigate(data.url, !!data.play);
        }
        return { ok: true };
      }
      case "player": {   // {action: toggle|pause|next|prev|seek|seekto, n?}: the player keys and the bar's seek line
        const a = String(data.action || "");
        if (!/^(toggle|pause|next|prev|seek|seekto)$/.test(a)) throw core.appError("bad_request", "unknown player action");
        const n = Number(data.n) || 0;
        return sc.player(a, a === "seekto" ? Math.max(0, Math.min(86400, n)) : Math.max(-600, Math.min(600, n)));
      }
      case "signout": {
        // a read begun before, or while it ran, still has the old account: no later poll gets it
        sessionRead = null;
        try { await sc.signOut(); } finally { sessionRead = null; }
        return { ok: true };
      }
      case "status": {   // {wait?}: true waits for the session however long it takes
        // reads sc.token() and core.scSession() (readSession), core.scCanWrite() (readCan) and the player (readPlayer)
        // signed in, out (no session for sure, or SoundCloud refused the token), or unavailable: a session that
        // could not be read (the cookie store, a renewal), a token whose user could not be (offline, an error) or
        // one not read in time (sc_slow) says nothing about the session, so signed_in is null then, never false
        const until = data.wait === true ? 0 : Date.now() + SC_STATUS_MS;
        const account = async () => {
          const { token, who } = await inTime<ScRead>(readSession(sc), until,
            () => ({ token: null, who: { session: "unavailable", code: "sc_slow" } }));
          const me: core.ScUser | null = who.session === "in" ? who.me : null;
          return { who, me, can: token && me ? await readCan(token, me, until) : null };
        };
        const [{ who, me, can }, player] = await Promise.all([account(), readPlayer(sc)]);
        const t = player.track;
        let now: any = player.now;
        if (now && now.url) {
          const inList = t ? (core.activeLib()?.playlist?.tracks || []).some((x) => x.id === t.id) : false;
          const likes = me && t ? core.likedIdsCached(me) : null;   // null until the likes list is known
          // liked null: not known; id, links, have: the track's own Free DL and Buy links and the collection's file of it
          now = { ...now, track: t, in_playlist: inList, liked: t ? core.likesSay(likes, t.id) : null, ...core.scPlaying(t) };
        }
        // one look at the page, cheap enough for the poll; last, since the calls above may be what made the view
        const captcha = await sc.captcha();
        return { available: true, url: sc.url(), session: who.session, signed_in: who.session === "unavailable" ? null : who.session === "in",
                 ...(who.session === "unavailable" ? { session_error: who.code } : {}), me, can, now, start: sc.starting(), captcha };
      }
      case "add": case "remove":   // {url, like?, lib?, link?, at?, undo?, playing?}
        return enqueue(async () => {   // the token is read right before the write, so a sign-out in the view is respected
          const token = core.scTokenUse(await sc.token());
          if (await sc.captcha()) throw core.scCaptchaError();
          // playing: the track the key was pressed on; SoundCloud's own page may have moved on to another since.
          // Looked at now, and again right before the write with the track resolved (t): a link the view repaired
          // stands for it only when the badge names that track (core.scBadgeMatches) and has an artist: without one it
          // could be another artist's track of the same name
          // playing given at all: it must name the track being removed, and the player must still have it
          const playing = action === "remove" && "playing" in data ? (typeof data.playing === "string" ? data.playing : "") : null;
          const same = (u: string) => u.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
          const changed = () => core.appError("track_changed", "the track playing is not the one the removal was meant for");
          const stillPlaying = async (t?: { title: string; user: string }) => {
            let np: { url: string; title: string; artist: string; repaired?: boolean; unresolved?: boolean } | null = null;
            try { np = await sc.nowPlaying(); } catch {}
            if (!np || !np.url || np.unresolved || same(np.url) !== same(playing!) || (t && np.repaired && (!String(np.artist || "").trim() || !core.scBadgeMatches(t, np)))) throw changed();
          };
          if (playing !== null) {
            if (!playing || same(playing) !== same(String(data.url || ""))) throw changed();
            await stillPlaying();
          }
          const like = action === "add" && ("like" in data ? !!data.like : !!core.getSettings().like_on_add);
          return core.scSetInPlaylist(token, String(data.url || ""), action === "add", like,
            { lib: String(data.lib || ""), link: String(data.link || ""), at: Number.isInteger(data.at) ? data.at : undefined,
              undo: Number.isInteger(data.undo) ? data.undo : undefined,
              check: playing !== null ? stillPlaying : undefined });
        });
      case "like":   // {url, on}
        return enqueue(async () => {
          const token = core.scTokenUse(await sc.token());
          if (await sc.captcha()) throw core.scCaptchaError();
          return core.scSetLiked(token, String(data.url || ""), !!data.on);
        });
      case "likes": {   // {force?}: the Your Likes page (not a view)
        const tok = await sc.token();
        if (tok.state === "none") return { signed_in: false };
        const token = core.scTokenUse(tok);   // a session that could not be read is an error, not a sign-out
        return enqueue(() => core.scLikesCheck(token, !!data.force));
      }
      default: throw core.appError("bad_request", "unknown SoundCloud action");
    }
  }

  const server = http.createServer((req, res) => {
    const send = (code: number, type: string, body: Buffer | string, extra: Record<string, string> = {}) => {
      res.writeHead(code, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), ...extra });
      res.end(body);
    };
    const json = (obj: any, code = 200) =>
      send(code, "application/json; charset=utf-8", JSON.stringify(obj));

    // only this computer: any page in a browser can reach the port, and a page using DNS rebinding
    // can read the answers, so every route (GET included) wants our own Host back
    if (!localHost(req)) return send(403, "text/plain", "forbidden");

    if (req.method === "GET") {
      if (req.url === "/" || req.url === "/index.html" || (req.url || "").startsWith("/?"))
        return send(200, "text/html; charset=utf-8", fs.readFileSync(indexPath));
      if (req.url === "/api/state")
        return void core.buildView().then(json, (e) => json(errBody(e), 500));
      // the Playlists screen: it builds every library's view, so it waits its turn behind file operations
      if (req.url === "/api/libraries") return void enqueue(() => core.librariesInfo()).then((r) => json(r), (e) => json(errBody(e), 500));
      if (req.url === "/api/prefs") return json(readPrefs());
      if (req.url === "/api/notices") return json(notices.list());
      if (req.url === "/api/update") return json(opts.updater ? opts.updater.status() : { supported: false, state: "idle" });
      // the running addon's page side, from memory, never cached
      {
        const m = /^\/addons\/([A-Za-z0-9_-]+)\/(ui\.js|ui\.css)$/.exec(req.url || "");
        const body = m ? addons.uiFile(m[1], m[2] as "ui.js" | "ui.css") : null;
        if (m && body !== null) return send(200, m[2] === "ui.js" ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
          body, { "Cache-Control": "no-store" });
        if (m) return send(404, "text/plain", "not found");
      }
      if (req.url === "/api/sync/status") return void sync.status().then(json, (e) => json(syncErrBody(e), errStatus(e)));
      if (req.url === "/api/sync/conflicts") return json(sync.conflicts());
      // music folders in a cloud drive (syncmusic.ts): files only in the cloud, conflict copies
      if (req.url === "/api/collection/availability") return json(syncmusic.availability());
      if (req.url === "/api/sync/audio-conflicts") return void syncmusic.audioConflicts().then(json, (e) => json(errBody(e), errStatus(e)));
      // not queued: polled while the run holds the queue; `stopping`: a Stop waits for the current file
      if (req.url === "/api/tag/progress") return json({ ...core.TAG_RUN, stopping: core.TAG_RUN.running && core.TAG_RUN.stop });
      if (req.url === "/api/bandcamp/progress") return json(linksearch.RUN);
      if (req.url === "/api/beatport/progress") return json(beatport.RUN);
      // a delete, a bulk move and Find all: not queued, polled while they run
      if (req.url === "/api/run/progress") return json({ files: core.FILE_RUN, find: core.FIND_RUN });
      if (req.url === "/api/state/raw") {   // the saved data as state.json of DJ HQ 1.7 and older (support, going back)
        if (!localHost(req)) return send(403, "text/plain", "forbidden");   // it carries private links and paths
        return void enqueue(async () => JSON.stringify(stateOut(core.STATE))).then((text) => {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text),
            "Content-Disposition": 'attachment; filename="state.json"', "Cache-Control": "no-store" });
          res.end(text);
        }, (e) => json(errBody(e), 500));
      }
      if ((req.url || "").startsWith("/api/config/export?") || req.url === "/api/config/export") {   // headless: the file as a download
        if (!localHost(req)) return send(403, "text/plain", "forbidden");
        const q = new URL(req.url || "", "http://x").searchParams;
        return void enqueue(async () => JSON.stringify(config.buildExport({ leaveLinksOut: q.get("leave_links_out") === "1", theme: readPrefs().theme }), null, 2))
          .then((text) => {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text),
              "Content-Disposition": `attachment; filename="${config.exportFileName()}"`, "Cache-Control": "no-store" });
            res.end(text);
          }, (e) => json(errBody(e), 500));
      }
      if ((req.url || "").startsWith("/api/cover?")) {   // the cover embedded in a local file (Collection page)
        const q = new URL(req.url || "", "http://x").searchParams;
        const p = path.resolve(String(q.get("path") || ""));
        const ok = core.allowedDirs().some((d) => p.startsWith(d + path.sep));
        if (!ok || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(404, "text/plain", "not found");
        return void core.coverFile(p).then((img) => {
          if (!img) return send(404, "text/plain", "no cover");
          const buf = fs.readFileSync(img);
          const type = buf[0] === 0x89 ? "image/png" : "image/jpeg";
          res.writeHead(200, { "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "max-age=86400" });
          res.end(buf);
        }, () => send(404, "text/plain", "no cover"));
      }
      if ((req.url || "").startsWith("/api/file?")) {   // stream a local audio file for the in-app preview
        const q = new URL(req.url || "", "http://x").searchParams;
        const p = path.resolve(String(q.get("path") || ""));
        const ok = core.allowedDirs().some((d) => p.startsWith(d + path.sep));
        if (!ok || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(404, "text/plain", "not found");
        // the app's player has no ALAC decoder: an ALAC file plays from a WAV decoded once (core.previewAs)
        if (path.extname(p).toLowerCase() === ".m4a")
          return void core.previewAs(p).then((wav) => serveFile(wav || p), () => serveFile(p));
        return serveFile(p);
      }
      function serveFile(p: string): void {
        const types: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".flac": "audio/flac", ".aiff": "audio/aiff", ".aif": "audio/aiff", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg" };
        const ext = path.extname(p).toLowerCase();
        // the app's player has no AIFF reader: an AIFF goes out as WAV (same samples, nothing written)
        const aif = ext === ".aif" || ext === ".aiff" ? aifAsWav(p) : null;
        const type = aif ? "audio/wav" : types[ext] || "application/octet-stream";
        const size = aif ? aif.size : fs.statSync(p).size;
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
        let start = 0, end = size - 1;
        if (range) { if (range[1]) start = Number(range[1]); if (range[2]) end = Number(range[2]); if (!range[1] && range[2]) { start = Math.max(0, size - Number(range[2])); end = size - 1; } }
        if (start > end || end >= size) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); return void res.end(); }
        res.writeHead(range ? 206 : 200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": end - start + 1,
          ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}) });
        const body = aif ? aif.stream(start, end) : fs.createReadStream(p, { start, end });
        body.on("error", () => res.destroy());
        res.on("close", () => body.destroy());
        return void body.pipe(res);
      }
      if (req.url === "/api/app") {
        let version = "";
        try { version = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version || ""; } catch {}
        return json({ version, platform: process.platform, arch: process.arch, packaged: !!opts.packaged, sc: !!opts.sc, tidal: !!opts.tidal, updater: !!opts.updater, dev_mode: core.DEV_MODE, addons: addons.list(), access: addons.accessState() });
      }
      // the addon's routes take a JSON POST only
      if (/^\/api\/addon\//.test(req.url || "")) return send(405, "text/plain", "method not allowed");
      // static UI assets (web/app.css, web/app.js, web/pages/*.js)
      const rel = decodeURIComponent((req.url || "/").split("?")[0]);
      const file = path.normalize(path.join(webDir, rel));
      const ext = path.extname(file).toLowerCase();
      if (file.startsWith(webDir + path.sep) && MIME[ext] && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { "Content-Type": MIME[ext], "Cache-Control": "no-cache" });
        return res.end(fs.readFileSync(file));
      }
      return send(404, "text/plain", "not found");
    }

    if (req.method === "POST") {
      // a page may POST here too; only our own page may, and only as JSON (which forces a preflight)
      const origin = String(req.headers.origin || "");
      if (origin && !(/^http:\/\//i.test(origin) && ownHost(origin.slice(7)))) return send(403, "text/plain", "forbidden");
      if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return send(415, "text/plain", "unsupported media type");
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      // as asked for now: a rekordbox write of this request, whenever its turn comes, is refused after a switch-off
      req.on("end", () => core.rbAskedNow(() => {
        let data: any = {};
        try { data = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
        const route = (fn: () => Promise<any>) =>
          enqueue(fn).then(json, (e) => json(errBody(e), errStatus(e)));
        const direct = (fn: () => Promise<any>) => void fn().then(json, (e) => json(errBody(e), errStatus(e)));
        // the sync's routes: never queued (a round queues its own apply step)
        const syncRoute = (fn: () => Promise<any>) => void fn().then(json, (e) => json(syncErrBody(e), errStatus(e)));
        // an addon route: /api/addon/<id>/<name> (not queued; an error is that request's answer)
        const addonRoute = /^\/api\/addon\/([^/?#]+)\/([^/?#]+)$/.exec(req.url || "");
        if (addonRoute) {
          const fn = addons.route(addonRoute[1], addonRoute[2]);
          return fn ? direct(() => fn(data)) : json({ unsupported: true });
        }
        const idle = (fn: () => Promise<any>) => { try { core.tagIdle(); } catch (e) { return json(errBody(e), errStatus(e)); } return route(fn); };
        // a delete or a bulk move: claimed before it is queued, so a second one is refused at once
        const fileRun = (kind: "delete" | "move", fn: (run: string) => Promise<any>) => {
          let run: string;
          try { core.tagIdle(); run = core.claimFileRun(kind); } catch (e) { return json(errBody(e), errStatus(e)); }
          return route(async () => { try { return await fn(run); } finally { core.releaseFileRun(); } });
        };
        if (req.url === "/api/prefs") {   // not queued: must not wait behind a long tag/convert run
          let saved: any;
          try { saved = core.setPrefs(data && typeof data === "object" && !Array.isArray(data) ? data : {}); }
          catch (e: any) { return json(errBody(e), 500); }
          try { opts.prefsChanged?.(); } catch {}
          return json(saved);
        }
        if (req.url === "/api/menu/keys") {   // not queued, and not a SoundCloud route: no SoundCloud switch applies
          if (!opts.menuKeys) return json({ unsupported: true });
          try { opts.menuKeys(keyCombos(data && data.taken, 200)); } catch (e: any) { return json(errBody(e), 500); }
          return json({ ok: true });
        }
        if ((req.url || "").startsWith("/api/sc/")) return void scRoute(req.url!.slice(8), data).then(json, (e) => json(errBody(e), 500));
        if ((req.url || "").startsWith("/api/sync/")) switch (req.url) {
          case "/api/sync/status":           return syncRoute(() => sync.status());
          case "/api/sync/detect":           return syncRoute(() => sync.detect());
          case "/api/sync/check":            return syncRoute(() => sync.check(data));
          case "/api/sync/enable":           return syncRoute(() => sync.enable(data));
          case "/api/sync/join/plan":        return syncRoute(() => sync.joinPlan(data));
          case "/api/sync/join/probe":       return syncRoute(() => sync.joinProbe(data));
          case "/api/sync/join/apply":       return syncRoute(async () => { const r = await sync.joinApply(data); watch.sync(); return r; });
          case "/api/sync/now":              return syncRoute(() => sync.now());
          case "/api/sync/disable":          return syncRoute(() => sync.disable(data));
          case "/api/sync/conflicts":        return syncRoute(async () => sync.conflicts());
          case "/api/sync/conflicts/resolve": return syncRoute(async () => sync.resolve(data));
          case "/api/sync/private-links":    return syncRoute(() => sync.privateLinks(data));
          case "/api/sync/new-computer":     return syncRoute(() => sync.newComputer(data));
          case "/api/sync/roots/map":        return syncRoute(async () => { const r = await sync.rootsMap(data); watch.sync(); return r; });
        }
        switch (req.url) {
          // the TIDAL login and the lists of the picker; a headless server has no login, so none of it is there
          case "/api/tidal/status":     return direct(async () => opts.tidal ? { available: true, ...opts.tidal.status() } : { available: false });
          case "/api/tidal/connect":    return direct(async () => opts.tidal ? { available: true, ...await opts.tidal.connect() } : { available: false });
          case "/api/tidal/cancel":     return direct(async () => { opts.tidal?.cancel(); return opts.tidal ? { available: true, ...opts.tidal.status() } : { available: false }; });
          case "/api/tidal/disconnect": return direct(async () => opts.tidal ? { available: true, ...opts.tidal.disconnect() } : { available: false });
          case "/api/tidal/lists":      return direct(async () => {
            if (!opts.tidal) return { available: false };
            const r = await tidalLists();
            const have = new Set(core.STATE.libraries.map((l) => core.libraryKey(l)).filter(Boolean));
            const known = (url: string) => have.has(core.playlistKey(url));
            return { available: true, collection: { ...r.collection, known: known(r.collection.url) }, playlists: r.playlists.map((p) => ({ ...p, known: known(p.url) })) };
          });
          case "/api/refresh": {
            // a source whose read is slow (TIDAL's) asks the service outside the queue, so the file actions don't wait for
            // it; only the merge into the playlist takes its turn
            const ahead = core.refreshAhead();
            if (!ahead) return route(() => core.refresh());
            return direct(async () => {
              const listed = await ahead.list();
              return enqueue(() => core.refresh({ id: ahead.id, url: ahead.url, listed }));
            });
          }
          case "/api/rescan":   return route(() => core.buildView());
          case "/api/tag": {   // refused, not queued, while Write tags in every file runs (its progress: GET /api/tag/progress)
            try {
              core.tagIdle();
              if (data.all && !data.preview && !data.picked) core.claimTagRun();
            } catch (e) { return json(errBody(e), 500); }
            return route(() => core.tagAll({ preview: !!data.preview, replace: !!data.replace, keep_file: !!data.keep_file, all: !!data.all, picked: !!data.picked,
                                             seen: Array.isArray(data.seen) ? data.seen.map(String) : [], only: data.only ? String(data.only) : undefined, loose: !!data.loose, files: namedList(data) }));
          }
          case "/api/art": {   // Add cover art: the other every-file run (same progress, same refusals)
            try {
              core.tagIdle();
              if (!data.preview) core.claimTagRun("art");
            } catch (e) { return json(errBody(e), 500); }
            return route(() => core.addArt({ preview: !!data.preview }));
          }
          // the file actions are refused while Write tags in every file runs, not queued for minutes
          case "/api/convert": {   // {preview} or the run (an every-file run: GET /api/tag/progress)
            try { core.tagIdle(); if (!data.preview) core.claimTagRun("convert", data && data.run); }
            catch (e) { return json(errBody(e), 500); }
            return route(() => core.convertAll({ preview: !!data.preview, picked: !!(data && data.picked), ...(data && data.only ? { only: String(data.only) } : {}), files: namedList(data) }));
          }
          // Stop for a conversion that goes: not queued (the run holds the queue)
          case "/api/tag/stop": return direct(async () => core.stopRun(data && data.run));
          case "/api/backups":  return route(() => core.backupsView());
          case "/api/restore":  return idle(() => core.restoreAll(data.ids));
          case "/api/clean-backups": return idle(() => core.cleanBackups({ loose: !!(data && data.loose) }));
          case "/api/library": {   // set_dir: refused while a run works on the files (it would follow the old folder)
            if (data && data.op === "set_dir") {
              try { core.tagIdle(); }
              catch (e) { return json(errBody(e), 500); }
            }
            const apply = async (listed?: Listed) => { const v = await core.libraryOp(data, listed); if (data?.op === "add") watch.sync(); return v; };
            // a source with a slow read (TIDAL's) asks the service outside the queue, as /api/refresh does; only the check
            // and the saving take their turn
            // the recognising can refuse a link (a TIDAL album) before any wrapper runs: answer it as the wrappers answer an error
            let ahead: ReturnType<typeof core.libraryAhead>;
            try { ahead = core.libraryAhead(data); }
            catch (e) { return json(errBody(e), errStatus(e)); }
            if (!ahead) return route(() => apply());
            return direct(async () => { const listed = await ahead(); return enqueue(() => apply(listed)); });
          }
          case "/api/aiff": {   // Convert WAV files to AIFF: {preview} or the run (an every-file run: GET /api/tag/progress)
            try {
              core.tagIdle();
              if (!data.preview) core.claimTagRun("aiff");
            } catch (e) { return json(errBody(e), 500); }
            return route(() => core.aiffAll({ preview: !!data.preview, files: fileList(data), only: data.only ? String(data.only) : undefined }));
          }
          case "/api/aiff/rekordbox": {   // {pick: true} (a file dialog) or {path} (headless): a remapped copy next to the export
            const go = (p: string) => route(async () => remapExport(p, core.STATE.libraries));
            if (data.pick) {
              if (!opts.pickFile) return json({ unsupported: true });
              return void opts.pickFile("rb_export").then((p) => p ? go(p) : json({ canceled: true }), (e) => json(errBody(e), 500));
            }
            const p = core.typedPath(data.path);
            if (!p) return json(errBody(core.appError("rb_xml_not_found", "no file given")), 500);
            return go(p);
          }
          // `later` on the next two and on /api/collection (the first-run wizard, while its folders are read): saved at
          // once, outside the queue, and answered without a view
          case "/api/device":
            if (data.later === true) return direct(async () => { core.saveDevice(data.device); return { ok: true }; });
            return route(() => core.setDevice(data.device));
          case "/api/settings":
            if (data.later === true) return direct(async () => { core.saveSettings(data); return { ok: true }; });
            return route(async () => core.setSettings(data));
          case "/api/update/check": {
            const up = opts.updater;
            return up ? direct(() => up.check()) : json({ supported: false, state: "idle" });
          }
          case "/api/update/install": return json({ ok: !!opts.updater?.install() });
          case "/api/collection":
            if (data.later === true) return direct(async () => { const r = core.saveRoots(data); watch.sync(); return r; });
            return route(async () => { const v = await core.collectionOp(data); watch.sync(); return v; });
          case "/api/collection/view": return route(() => core.collectionView());
          // the notification list (notices.ts): not queued, it never waits behind a run over the files
          case "/api/notices":         return direct(async () => notices.op(data));
          case "/api/move-targets":    return direct(async () => ({ targets: core.moveTargets(data.under ? String(data.under) : undefined) }));
          // the rekordbox connection: status polls are cheap, the writes guard themselves (closed rekordbox, backup, additive only)
          case "/api/rekordbox":       return direct(() => rekordbox.op(data));
          case "/api/override": return route(() => core.setOverride(data));
          case "/api/edit":     return route(() => core.setEdit(data));
          case "/api/assign":   return route(() => core.setAssign(data));
          // "Not on SoundCloud" on a collection file: {file, on}
          case "/api/no-sc":    return route(() => core.setNoSc(data));
          // the rekordbox page: the library as rekordbox keeps it, read only (works while rekordbox runs)
          case "/api/rblib":    return direct(() => rblibrary.op(data));
          // the same page's edits of the playlists: one action, one write, one Undo (closed rekordbox only; not a view)
          case "/api/rblib/edit": return idle(() => rblibrary.edit(data, { page: true }));
          case "/api/keys":     return direct(async () => { const a = rekordbox.analysis(); return core.keysList(a.map, a.error); });
          case "/api/keys/set": return idle(() => core.setFileKey(data));
          // Set builder: the sets (each edit is one synchronous change in memory, so it never waits behind a tag run)
          case "/api/sets": return direct(async () => core.setsOp(data));
          // what it offers, the energy of a set's tracks (one file measured per call), one track of a transition
          case "/api/sets/library": return direct(() => setbuilder.library(data));
          case "/api/sets/energy": return direct(() => setbuilder.energy(data));
          case "/api/sets/mix": return direct(() => setbuilder.mix(data));
          // a set's main tracks as a new rekordbox playlist (closed rekordbox only; the answer carries its Undo)
          case "/api/sets/export": return idle(() => setbuilder.exportSet(data));
          case "/api/sets/cues": return idle(() => core.setMemoryCues(data));
          case "/api/sets/txt": {   // {id, text}: the set as a text file the page wrote (its rows), through a save dialog; headless answers {unsupported}
            if (!opts.saveFile) return json({ unsupported: true });
            const save = opts.saveFile;
            return void enqueue(async () => ({ name: setbuilder.setFileName(setbuilder.setOf(data.id), "txt"), text: String(data.text || "").slice(0, 4e6) }))
              .then((f) => save(f.name, f.text, "txt").then((p) => json(p ? { path: p } : { canceled: true })), (e) => json(errBody(e), 400));
          }
          case "/api/sets/m3u": {   // {id, mode}: the set as an M3U8 playlist file, through a save dialog; headless answers {unsupported}
            if (!opts.saveFile) return json({ unsupported: true });
            const save = opts.saveFile;
            return void enqueue(async () => setbuilder.setM3u(data))
              .then((f) => save(f.name, f.text, "m3u").then((p) => json(p ? { path: p, n: f.n } : { canceled: true })), (e) => json(errBody(e), 400));
          }
          // Track analysis: one file's cues and grids (DJ HQ's and rekordbox's), keep cues / grid,
          // write the cues into rekordbox's database (closed rekordbox, backup first), export xml
          case "/api/track": return direct(async () => core.trackOf(data));
          // edits are not queued: they are on disk at once, also while a long job holds the queue (a quit waits for them
          // only a few seconds). A write that waits its turn leaves one that came after it was asked for (core.ts)
          case "/api/track/cues": return direct(async () => core.setTrackCues(data));
          case "/api/track/phrase-draft": return direct(async () => core.setPhraseDraft(data));
          case "/api/track/pending":   // {op: "state" | "save" | "cancel"}; the state is not queued: the page asks it while other work runs
            return data.op === "save" ? idle(() => core.rbSaveAll())
              : data.op === "cancel" ? route(async () => core.rbCancelWait(data)) : direct(() => core.rbPending());
          case "/api/track/grid": return direct(async () => core.setTrackGrid(data));
          case "/api/track/phrase-bar": return direct(async () => core.setTrackPhraseBar(data));
          case "/api/track/suggest": return direct(async () => core.suggestCues(data));
          case "/api/track/rb-write": return idle(() => core.rbWriteCues(data));
          case "/api/track/phrases": return idle(() => core.rbWritePhrases(data));
          case "/api/track/xml": return route(() => core.exportCuesXml(data));
          // the waveform (whole file), its close-zoom version (1 ms), the grid detected from a place
          case "/api/peaks": case "/api/peaks/fine": case "/api/track/grid-detect": return direct(async () => {
            const p = path.resolve(String(data.path || ""));
            if (!core.allowedDirs().some((d) => p.startsWith(d + path.sep)) || !fs.existsSync(p)) throw core.appError("key_file_gone", "that file is not in the collection any more", { name: path.basename(p) });
            if (req.url === "/api/peaks/fine") return core.peaksFine(p);
            if (req.url === "/api/track/grid-detect") return { grid: await core.detectGrid(p, Number(data.from) || 0) };
            const { guess: _found, ...wave } = await core.peaks(p);   // `guess` is for the Set builder's grid (setbuilder.mix), not the page
            return wave;
          });
          // delete files no playlist uses (to the backups, with Undo): {files: [name]}
          case "/api/collection/delete": return fileRun("delete", (run) => core.deleteFiles(data, run));
          // the history of a track (and its file) or a file, and Undo of its lines
          case "/api/history":  return route(async () => core.historyOf(data));
          case "/api/undo":     return route(() => core.historyUndo(data));
          // a conflict copy of a music file (cloud sync): keep both, the original or the copy
          case "/api/sync/audio-conflicts/resolve": return idle(() => syncmusic.resolveAudioConflicts(data));
          // Rename files: {preview, pattern, keys?, loose?} the plan; {pattern, keys?, loose?} the renames (not during a run over the files)
          case "/api/rename":   return data.preview ? route(() => core.renameFiles(data)) : idle(() => core.renameFiles(data));
          // "Free DL doesn't work now" (dead: false takes it off); the link search looks for another
          case "/api/dl-dead":  return route(async () => {
            const v = await core.setDlDead(data);
            linksearch.refresh(data.id);
            if (data.dead !== false) void linksearch.start().catch(() => { /* the search has its own errors */ });
            return v;
          });
          case "/api/seen":     return route(() => core.markSeen(data));
          // "Forget this track" on a row of a track that vanished from SoundCloud: {id, lib?}
          case "/api/gone/forget": return route(() => core.goneForget(data));
          case "/api/find":     return route(() => core.findTrack(data));
          case "/api/found":    return route(() => core.setFound(data));
          // not queued: it takes a turn in the queue for its plan and for each result, not while SoundCloud answers
          case "/api/find-all": return direct(() => core.findAll(Array.isArray(data.files) ? { files: fileList(data) } : {}, enqueue));
          case "/api/find-all/stop": return direct(async () => core.stopFindAll());
          case "/api/collection/delete/stop": return direct(async () => core.stopFileRun());
          // the Access key card: paste a key, check now, remove from this computer, the key's computers
          case "/api/access/unlock": return direct(() => addons.unlock(String(data.key || "")));
          case "/api/access/check": return direct(() => addons.check());
          case "/api/access/remove": return direct(async () => addons.remove());
          case "/api/access/restart": return json(addons.relaunch());
          case "/api/access/devices": return direct(() => addons.devices());
          case "/api/access/deactivate": return direct(() => addons.deactivate(String(data.id || "")));
          // not queued: a download can take a minute and touches no library file
          // `id`: whose link this is; the file that comes is remembered as that track's (core.noteDownload)
          case "/api/fetch-link": return direct(async () => {
            const url = String(data.url || "");
            const known = core.knownLink(String(data.id || ""), url);
            if (!known) return { unsupported: true };
            // SoundCloud turned off: nothing from its hosts, nor a link that needs a signed-in session
            if (core.isScHost(url) || known.link.via) core.assertScOn();
            // a direct file (Drive, Dropbox, an audio file, SoundCloud's own download button)
            if (known.link.direct) {
              const r = await directdl.download(known, async () => opts.sc ? core.scTokenUse(await opts.sc.token()) : null);
              core.noteDownload(known, r);
              return r;
            }
            if (!known.link.via) return { unsupported: true };
            const r = await addons.download(known.link.via, url, { id: scNumber(known.id) ?? 0, name: known.name });
            core.noteDownload(known, r);
            return r;
          });
          // the Stop of Download all: every download and file transfer in flight ends now
          case "/api/free-download/stop": dlstop.stopAll(); return json({ ok: true });
          // the link search (SoundCloud and Bandcamp) only reads names; it writes its findings to the saved data
          case "/api/bandcamp/start":  return direct(() => linksearch.start({ force: !!data.force }));
          case "/api/bandcamp/find":   return direct(() => linksearch.findOne(data.id));
          case "/api/bandcamp/reject": return route(async () => { const v = await core.bandcampReject(data); linksearch.refresh(data.id); return v; });
          // a suggestion taken, refused, or the answer taken back: {id, url, say}
          case "/api/proposals":       return route(async () => { const v = await lookups.answer(data); linksearch.refresh(data.id); return v; });
          // Beatport pages through MusicBrainz (beatport.ts keeps them in its own file)
          case "/api/beatport/start":  return direct(() => beatport.start());
          case "/api/beatport/reject": return route(() => beatport.reject(data.id));
          // the release cards (SoundCloud's "Free Download" banner) of Missing tracks without a working free link: {ids}
          case "/api/buy-lookup":      return direct(() => core.scBuyLookup(data));
          // how far the scan running now is: {busy, found, probed}; never queued (it is asked while one runs)
          case "/api/scan/progress":  return direct(async () => core.scanProgress());
          case "/api/inbox":          return route(() => core.inboxView());
          case "/api/inbox-move":     return route(() => core.inboxMove(data));
          case "/api/inbox-find":     return route(() => core.inboxFind(data));
          // Don't show / Show again on a download that matches nothing: {file, zip?, hidden}
          case "/api/inbox/hide":     return route(() => core.setInboxHidden(data));
          case "/api/inbox-move-all": return route(() => core.inboxMoveAll());
          case "/api/inbox-move-many": return fileRun("move", (run) => core.inboxMoveMany(data, run));
          case "/api/inbox/not":      return route(() => core.setInboxNot(data));
          case "/api/export-xml":     return route(() => core.exportRekordboxXml());
          case "/api/cue-fix":        return route(() => cueFixRoute(!!data.apply));
          // configuration export / import (see config.ts)
          case "/api/config/export-info": return route(async () => ({ ...config.exportInfo(), can_save: !!opts.saveFile }));
          case "/api/config/export": {   // {leave_links_out}: a save dialog; headless answers {unsupported} and the page downloads GET /api/config/export
            if (!opts.saveFile) return json({ unsupported: true });
            const save = opts.saveFile;
            return void enqueue(async () => JSON.stringify(config.buildExport({ leaveLinksOut: !!data.leave_links_out, theme: readPrefs().theme }), null, 2))
              .then((text) => save(config.exportFileName(), text))
              .then((p) => { if (p) savedConfig = path.resolve(p); json(p ? { path: p } : { canceled: true }); }, (e) => json(errBody(e), 500));
          }
          case "/api/state/raw": {   // a save dialog for the raw data; headless answers {unsupported} and the page downloads GET /api/state/raw
            if (!opts.saveFile) return json({ unsupported: true });
            const save = opts.saveFile;
            return void enqueue(async () => JSON.stringify(stateOut(core.STATE)))
              .then((text) => save("state.json", text, "raw"))
              .then((p) => json(p ? { path: p } : { canceled: true }), (e) => json(errBody(e), 500));
          }
          case "/api/config/import/plan": {   // {text} (headless: the file's contents) or {pick: true} (a file dialog); nothing is written
            if (data.pick) {
              if (!opts.pickFile) return json({ unsupported: true });
              return void opts.pickFile("config").then((p) => {
                if (!p) return json({ canceled: true });
                const st = fs.statSync(p);
                if (st.size > 64 * 1024 * 1024) throw core.appError("config_too_big", "this file is far too big to be a DJ HQ configuration");
                return json({ ...config.plan(fs.readFileSync(p, "utf8")), file_name: path.basename(p) });
              }).catch((e) => json(errBody(e), 500));
            }
            return direct(async () => config.plan(String(data.text ?? "")));
          }
          case "/api/config/import/probe": return direct(async () => config.probe(data));
          case "/api/config/import/apply": return route(async () => {
            const v = await config.apply(data);
            importBackups = (v.import_report?.backups || []).map((p: string) => path.resolve(p));
            watch.sync();
            return v;
          });
          case "/api/reveal": {
            if (!opts.reveal) return json({ unsupported: true });
            const p = path.resolve(String(data.path || ""));
            const exported = p === core.rekordboxXmlPath() || p === core.cuesXmlPath() || !!(savedConfig && p === savedConfig)
              || (importBackups.includes(p) && fs.existsSync(p));
            // Show in folder on a row: a file that is there, inside one of the collection's folders; nothing else
            let inCollection = false;
            try { inCollection = !!core.rootOf(p) && fs.statSync(p).isFile(); } catch { /* gone: refused below */ }
            if (!exported && !inCollection) return json({ error: "can only reveal the exported file or a file of the collection", code: "reveal_not_exported" }, 400);
            opts.reveal(p);
            return json({ ok: true });
          }
          case "/api/pick-folder":
            if (!opts.pickFolder) return json({ path: null, unsupported: true });
            return void opts.pickFolder()
              .then((p) => json({ path: p }), (e) => json(errBody(e), 500));
          default:
            return send(404, "text/plain", "not found");
        }
      }));
      return;
    }
    send(405, "text/plain", "method not allowed");
  });

  // what waits for rekordbox to close is written once it has: looked at soon after the start, then every 15 s while
  // something waits and the switch is on; queued like any write, and left for the next time during a long run
  let saving = false;
  const saveWaiting = () => {
    if (saving || !core.rbWaiting()) return;
    try { core.tagIdle(); } catch { return; }
    saving = true;
    void enqueue(() => core.rbWaitRun()).catch((e) => console.error("[rekordbox waiting]", e)).finally(() => { saving = false; });
  };
  const first = setTimeout(saveWaiting, 2000), every = setInterval(saveWaiting, 15000);
  first.unref(); every.unref();
  server.on("close", () => { clearTimeout(first); clearInterval(every); });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(opts.port, "127.0.0.1", () => { ownPort = (server.address() as any).port; resolve(server); });
  });
}

/** what a second DJ HQ on the same data folder says before it gives up */
export const IN_USE_TEXT = (dir: string) =>
  `Another DJ HQ window, or the headless server, is using this data folder:\n${dir}\nClose it first.`;

if (require.main === module) {
  const dataDir = process.env.DJHQ_DATA_DIR || path.resolve(__dirname, "..");
  let started: Promise<http.Server>;
  try { started = startServer({ dataDir, port: Number(process.env.DJHQ_PORT || 8765) }); }
  catch (e: any) { started = Promise.reject(e); }
  started.then((s) => {
    const addr = s.address() as any;
    console.log(`DJ HQ (headless) on http://localhost:${addr.port}  data: ${dataDir}`);
    // Ctrl+C / kill: what changed goes to the sync folder (a few seconds at most), the database
    // closes (releases the lock), then go
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      s.close();
      void sync.flush(3000).finally(() => { core.shutdown(); process.exit(0); });
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  }, (e) => {
    if (e?.code === "db_in_use") console.error("DJ HQ is already open. " + IN_USE_TEXT(dataDir));
    else console.error("failed to start:", e.message);
    core.shutdown();
    process.exit(1);
  });
}
