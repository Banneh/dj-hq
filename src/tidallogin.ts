/** The Electron side of the TIDAL login (src/tidalauth.ts does the rest): the window where the user signs in, and the
 *  file where the login is kept.
 *
 *  The window has a session of its own that lives in memory only (TIDAL_PARTITION) and is emptied when the attempt ends.
 *  It never loads the redirect: the address the login ends at (`http://127.0.0.1/`, src/tidalauth.ts `tidalRedirect`) is
 *  caught before any request leaves, by every route a page has to reach it (a navigation, a redirect, a script, a
 *  popup, a subresource), and handed over once. Any other address on this computer is cancelled too, so nothing of the
 *  login can reach a server on it. Pages are only TIDAL's and the sign-in providers it offers; another link opens in
 *  the browser; every permission is refused.
 *
 *  The file `tidal-login.json` holds `{v: 1, data: <base64 of safeStorage.encryptString(login)>}`, mode 0600. Nothing
 *  is written where the system has no safe place for it (no encryption, or Linux's plain-text store): the login then
 *  lives in memory until DJ HQ quits. safeStorage is touched only when the file exists or a login has just succeeded,
 *  because on macOS it can raise a Keychain question. */
import { BrowserWindow, session } from "electron";
import * as fs from "fs";
import { writeFileAtomic } from "./core";
import { TIDAL_PARTITION } from "./partitions";
import { tidalRedirect } from "./tidalauth";
import type { StoredLogin, TidalStore } from "./tidalauth";

/** pages of the window: TIDAL's, and the sign-in providers it offers (Google's sign-in passes through youtube.com), with their subdomains */
const HOSTS = /(^|\.)(tidal\.com|google\.com|youtube\.com|apple\.com|facebook\.com)$/i;
/** Google's sign-in ends by setting its cookies on the country domain too (accounts.google.pl/accounts/SetSID): sent to the
 *  browser, that step answers 400 and the login stops. Only the accounts host, and only the domains Google lists as its own
 *  (www.google.com/supported_domains): another country's google.xx may belong to anyone */
const GOOGLE_ACCOUNTS = new RegExp("^accounts\\.google\\.(?:"
  + "com\\.(?:af|ag|ar|au|bd|bh|bn|bo|br|bz|co|cu|cy|do|ec|eg|et|fj|gh|gi|gt|hk|jm|kh|kw|lb|ly|mm|mt|mx|my|na|ng|ni|np|om|pa|pe|pg|ph|pk|pr|py|qa|sa|sb|sg|sl|sv|tj|tr|tw|ua|uy|vc|vn)"
  + "|co\\.(?:ao|bw|ck|cr|id|il|in|jp|ke|kr|ls|ma|mz|nz|th|tz|ug|uk|uz|ve|vi|za|zm|zw)"
  + "|ad|ae|al|am|as|at|az|ba|be|bf|bg|bi|bj|bs|bt|by|ca|cat|cd|cf|cg|ch|ci|cl|cm|cn|cv|cz|de|dj|dk|dm|dz|ee|es|fi|fm|fr|ga|ge|gg|gl|gm|gr|gy|hn|hr|ht|hu|ie|im|iq|is|it|je|jo|kg|ki|kz|la|li|lk|lt|lu|lv|md|me|mg|mk|ml|mn|mu|mv|mw|ne|nl|no|nr|nu|pl|pn|ps|pt|ro|rs|ru|rw|sc|se|sh|si|sk|sm|sn|so|sr|st|td|tg|tl|tm|tn|to|tt|vu|ws)$", "i");
export const loginHostOk = (url: string): boolean => {
  try { const u = new URL(url); return u.protocol === "https:" && (HOSTS.test(u.hostname) || GOOGLE_ACCOUNTS.test(u.hostname)); } catch { return false; }
};

export interface TidalWindowDeps {
  /** the window the sign-in window belongs to (it closes with it and ends the attempt) */
  parent: () => BrowserWindow | null;
  title: () => string;
  /** a line for DJHQ_NET_LOG: origin and path of a request, nothing more */
  netLog?: (line: string) => void;
  /** open a link in the user's browser */
  openExternal: (url: string) => void;
  /** false: no window is shown (tests) */
  show?: boolean;
}

/** the origin and path of a request: its query holds the login's code and state */
const originPath = (url: string): string => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return ""; } };

export function tidalWindow(d: TidalWindowDeps): { open(url: string): Promise<string | null>; close(): void } {
  let guarded = false;
  let cur: { take(url: string): void; end(result: string | null): void } | null = null;
  const ses = () => session.fromPartition(TIDAL_PARTITION);

  /** once per run of the app: what the session answers by itself */
  function guard(): void {
    if (guarded) return;
    guarded = true;
    const s = ses();
    // a plain Chrome user agent: Google's sign-in refuses browsers that announce Electron
    s.setUserAgent(s.getUserAgent().replace(/ ?(Electron|dj-hq|DJ HQ)\/\S+/gi, ""));
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    s.setPermissionCheckHandler(() => false);
    s.webRequest.onBeforeRequest((det, cb) => {
      const r = tidalRedirect(det.url);
      if (r === "take") { cur?.take(det.url); return cb({ cancel: true }); }
      if (r === "block") return cb({ cancel: true });
      if (d.netLog) d.netLog(originPath(det.url));
      cb({});
    });
  }
  /** nothing of the login stays in the session */
  async function wipe(): Promise<void> {
    const s = ses();
    try { await s.clearStorageData(); } catch {}
    try { await s.clearCache(); } catch {}
  }

  function open(url: string): Promise<string | null> {
    guard();
    cur?.end(null);
    return new Promise((resolve) => {
      const parent = d.parent();
      const win = new BrowserWindow({
        width: 520, height: 720, ...(parent && !parent.isDestroyed() ? { parent } : {}), show: d.show !== false, autoHideMenuBar: true, title: d.title(),
        webPreferences: { partition: TIDAL_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      const wins = new Set<BrowserWindow>([win]);
      let finished = false, taken = false;
      const onParent = () => end(null);
      function end(result: string | null): void {
        if (finished) return;
        finished = true;
        if (cur === me) cur = null;
        parent?.removeListener("closed", onParent);
        for (const w of wins) { try { if (!w.isDestroyed()) w.destroy(); } catch {} }
        void wipe().then(() => resolve(result));
      }
      const me = {
        // the redirect: handed over once, and the window goes (not inside the request that is being cancelled)
        take(u: string) { if (finished || taken) return; taken = true; setImmediate(() => end(u)); },
        end,
      };
      cur = me;
      parent?.once("closed", onParent);
      const watch = (w: BrowserWindow) => {
        const wc = w.webContents;
        wc.setAudioMuted(true);
        const nav = (e: any, u?: string) => {
          if (e?.isMainFrame === false) return;
          const to = String(e?.url ?? u ?? "");
          const r = tidalRedirect(to);
          if (r === "take") { e.preventDefault(); me.take(to); return; }
          if (r === "block") { e.preventDefault(); return; }
          if (loginHostOk(to) || to === "about:blank") return;
          e.preventDefault();
          if (/^https:\/\//i.test(to)) d.openExternal(to);
        };
        wc.on("will-navigate", nav);
        wc.on("will-redirect", nav);
        // sign-in buttons (Google, Apple, Facebook) open a popup: it opens in this session and under the same rules
        wc.setWindowOpenHandler(({ url: u }) => {
          const r = tidalRedirect(u);
          if (r === "take") { me.take(u); return { action: "deny" }; }
          if (r === "block") return { action: "deny" };
          if (u === "about:blank" || loginHostOk(u))
            return { action: "allow", overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true, show: d.show !== false,
              webPreferences: { partition: TIDAL_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true } } };
          if (/^https:\/\//i.test(u)) d.openExternal(u);
          return { action: "deny" };
        });
        wc.on("did-create-window", (child) => { wins.add(child); child.on("closed", () => wins.delete(child)); watch(child); });
      };
      watch(win);
      win.on("closed", () => end(null));
      win.loadURL(url).catch(() => {});   // a load that fails (offline) leaves the browser's error page; the user closes the window
    });
  }

  return { open, close: () => { cur?.end(null); } };
}

// ---------------- the file ----------------

/** what the store needs of Electron's safeStorage (tests hand in a stand-in) */
export interface SafeStore {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
  getSelectedStorageBackend?(): string;
}

export function tidalStore(file: string, safe: SafeStore): TidalStore {
  /** where a login may be kept: encryption works, and on Linux it is not the plain-text store */
  const usable = (): boolean => {
    try {
      if (!safe.isEncryptionAvailable()) return false;
      return !(process.platform === "linux" && typeof safe.getSelectedStorageBackend === "function" && safe.getSelectedStorageBackend() === "basic_text");
    } catch { return false; }
  };
  return {
    load() {
      if (!fs.existsSync(file)) return null;
      try {
        const doc = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!doc || doc.v !== 1 || typeof doc.data !== "string" || !usable()) return "unreadable";
        return JSON.parse(safe.decryptString(Buffer.from(doc.data, "base64")));
      } catch { return "unreadable"; }
    },
    save(login: StoredLogin) {
      // nowhere safe to write: the login lives in memory, and an older file (another login's tokens) must not outlive it
      const drop = () => { try { fs.rmSync(file, { force: true }); } catch {} return false; };
      if (!usable()) return drop();
      try {
        writeFileAtomic(file, JSON.stringify({ v: 1, data: safe.encryptString(JSON.stringify(login)).toString("base64") }), 0o600);
        return true;
      } catch { return drop(); }
    },
    clear() { try { fs.rmSync(file, { force: true }); } catch {} },
  };
}
