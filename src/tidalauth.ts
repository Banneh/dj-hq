/** The TIDAL login: Authorization Code with PKCE (S256), as a public client (no client secret exists in this
 *  program). The login happens in a window of DJ HQ's own (src/tidallogin.ts hands the caught redirect to
 *  `deps.openLogin`); this file knows nothing of Electron, so tests run it with stand-ins for everything it
 *  touches: `fetch`, the clock, the store, the window.
 *
 *  - `connect()` runs one login at a time (a second call joins the first), checks `state` before anything is
 *    asked of TIDAL, and counts the login only after the token, its scopes and the account all came.
 *  - `token()` gives an access token, refreshing it one request at a time 60 s before it ends. Only an answer
 *    that says the refresh token is dead ends the login; trouble with the connection keeps it.
 *  - `epoch()` grows whenever the login changes (connect, disconnect, end). A read that began under another
 *    epoch is dropped (src/sources/tidal.ts), and so is an answer that arrives after the epoch moved.
 *  - Nothing secret leaves this file: errors carry a fixed text and a short `error` code of letters and
 *    underscores, never a response body or a URL; `status()` has the state and the account's name only.
 *  TIDAL documents no revoke call, so a disconnect makes no request. */
import * as crypto from "crypto";

/** the public client id of DJ HQ at TIDAL (a public client has no secret) */
export const TIDAL_CLIENT_ID = "64M0DIuhRw7SzSeu";
/** exactly this, no port, path or slash: what TIDAL has on file */
export const TIDAL_REDIRECT_URI = "http://127.0.0.1";
export const TIDAL_SCOPES = ["playlists.read", "collection.read", "user.read"];
const AUTHORIZE_URL = "https://login.tidal.com/authorize";
const TOKEN_URL = "https://auth.tidal.com/v1/oauth2/token";
const ME_URL = "https://openapi.tidal.com/v2/users/me";

const TIMEOUT_MS = 20000;
/** a token is refreshed this long before it ends; a failed refresh is not repeated for as long */
const MARGIN_MS = 60000;
const RETRY_MS = 60000;
const RETRY_MAX_MS = 15 * 60000;
/** how long an access token lives when TIDAL's answer does not say */
const DEFAULT_LIFE_S = 3600;

export type TidalState = "none" | "connecting" | "connected" | "expired" | "unreadable";
export interface TidalStatus { state: TidalState; name?: string; /** false: the login lives in memory until DJ HQ quits */ kept: boolean; }
export interface TidalAccount { id: string; name: string; country: string; }

/** what is kept of a login (the store encrypts it) */
export interface StoredLogin {
  access: string;
  refresh?: string;
  /** when the access token ends (ms) */
  exp: number;
  scope: string;
  user: { id: string; name?: string; country?: string };
}

export interface TidalStore {
  /** the saved login; null: none; "unreadable": a file is there that can't be read on this computer (left as it is) */
  load(): StoredLogin | null | "unreadable";
  /** true: written to disk; false: nowhere safe to write, so nothing was (the login lives until quit) */
  save(login: StoredLogin): boolean;
  clear(): void;
}

export interface TidalAuthDeps {
  fetch(url: string, init?: any): Promise<any>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  store: TidalStore;
  /** show the login page; gives the URL the page was sent to (the caught redirect), or null when the window was closed */
  openLogin(url: string): Promise<string | null>;
  closeLogin(): void;
}

export interface TidalAuth {
  status(): TidalStatus;
  connect(): Promise<TidalStatus>;
  /** ends a login the window is waiting for (as closing the window does) */
  cancel(): void;
  disconnect(): TidalStatus;
  token(opts?: { force?: boolean }): Promise<string>;
  account(): TidalAccount | null;
  epoch(): number;
}

/** an error the UI shows in the user's language (core.appError's shape; this file stays free of core) */
const fail = (code: string, text: string, vars?: Record<string, unknown>) =>
  Object.assign(new Error(text), { code, ...(vars ? { vars } : {}) });
const CODE = /^[a-z_]{1,40}$/;
const codeOf = (v: unknown, otherwise = "unknown"): string => typeof v === "string" && CODE.test(v) ? v : otherwise;
/** the id of a TIDAL user or track in the program's own rule (docs/arch/core.md "Track ids and sources") */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

class NetError extends Error { constructor(public kind: "timeout" | "network") { super(kind); } }

const b64url = (b: Buffer) => b.toString("base64url");

function validLogin(v: any): v is StoredLogin {
  return !!v && typeof v === "object" && typeof v.access === "string" && v.access.length > 0
    && (v.refresh === undefined || (typeof v.refresh === "string" && v.refresh.length > 0))
    && typeof v.exp === "number" && Number.isFinite(v.exp) && typeof v.scope === "string"
    && !!v.user && typeof v.user === "object" && typeof v.user.id === "string" && ID.test(v.user.id)
    && (v.user.name === undefined || typeof v.user.name === "string") && (v.user.country === undefined || typeof v.user.country === "string");
}

/** the redirect of the login, as the window sees a request: `take`: this is the redirect (hand its URL over, never
 *  load it); `block`: another address on this computer (never load it: nothing of the login may reach a local
 *  server); `pass`: any other address */
export function tidalRedirect(raw: string): "take" | "block" | "pass" {
  let u: URL;
  try { u = new URL(String(raw)); } catch { return "pass"; }
  if (u.protocol === "http:" && u.hostname === "127.0.0.1" && !u.port && !u.username && !u.password && u.pathname === "/") return "take";
  const h = u.hostname.toLowerCase();
  const loopback = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === "0.0.0.0" || h === "localhost" || h.endsWith(".localhost")
    || h === "[::1]" || h === "[::]" || h.startsWith("[::ffff:") || /^\[::[0-9a-f]{1,4}:[0-9a-f]{1,4}\]$/.test(h);
  return loopback ? "block" : "pass";
}

export function tidalAuth(d: TidalAuthDeps): TidalAuth {
  const now = d.now || Date.now;
  const realSleep = (ms: number) => { let cancel = () => {}; const p = new Promise<void>((r) => { const t = setTimeout(r, ms); (t as any).unref?.(); cancel = () => clearTimeout(t); }); return { p, cancel }; };

  let loaded = false;
  let login: StoredLogin | null = null;
  let unreadable = false, ended = false, kept = true;
  let epoch = 0;
  let connecting: Promise<TidalStatus> | null = null;
  let refreshing: Promise<string> | null = null;
  /** a failed refresh is not repeated before `until`; the same error answers meanwhile */
  let backoff: { until: number; error: Error } | null = null;

  const load = () => {
    if (loaded) return;
    loaded = true;
    let v: ReturnType<TidalStore["load"]>;
    try { v = d.store.load(); } catch { v = "unreadable"; }
    if (v === "unreadable") unreadable = true;
    else if (v) { if (validLogin(v)) login = v; else unreadable = true; }
  };

  /** one request: the answer's status, Retry-After and body text, all inside the time limit (through the end of the body) */
  async function call(url: string, init: any): Promise<{ status: number; retryAfter: string | null; text: string }> {
    const ctl = new AbortController();
    let timedOut = false;
    const work = (async () => {
      const res = await d.fetch(url, { ...init, signal: ctl.signal });
      const text = await res.text();
      const ra = res?.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : null;
      return { status: Number(res?.status) || 0, retryAfter: ra == null ? null : String(ra), text: String(text ?? "") };
    })();
    work.catch(() => {});
    let cancel = () => {};
    const timer = (d.sleep ? d.sleep(TIMEOUT_MS) : (() => { const s = realSleep(TIMEOUT_MS); cancel = s.cancel; return s.p; })())
      .then(() => { timedOut = true; ctl.abort(); throw new NetError("timeout"); });
    timer.catch(() => {});
    try { return await Promise.race([work, timer]); }
    catch (e) { throw e instanceof NetError ? e : new NetError(timedOut ? "timeout" : "network"); }
    finally { cancel(); }
  }
  const jsonOf = (text: string): any => { try { return JSON.parse(text); } catch { return undefined; } };
  const form = (o: Record<string, string>) => ({
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(o).toString(),
  });
  /** seconds or a date of a Retry-After header, in ms; null when it says nothing usable */
  const retryMs = (v: string | null): number | null => {
    if (!v) return null;
    if (/^\d+$/.test(v.trim())) return Number(v.trim()) * 1000;
    const t = Date.parse(v);
    return Number.isFinite(t) ? Math.max(0, t - now()) : null;
  };

  /** the login ends: its tokens go (the file too), calls throw td_expired */
  function endLogin(): void {
    epoch++;
    login = null; unreadable = false; ended = true; backoff = null;
    try { d.store.clear(); } catch {}
  }
  const needLogin = (): never => {
    throw ended ? fail("td_expired", "TIDAL ended the login") : fail("td_sign_in", "no TIDAL account is connected");
  };

  /** the state of the login itself, whatever attempt is running */
  const stateOf = (): TidalState => unreadable ? "unreadable" : login ? "connected" : ended ? "expired" : "none";
  const shown = (state: TidalState): TidalStatus => ({ state, ...(state === "connected" && login!.user.name ? { name: login!.user.name } : {}), kept });
  function status(): TidalStatus {
    load();
    return shown(connecting ? "connecting" : stateOf());
  }

  // ---------------- the access token ----------------

  async function refreshNow(force: boolean): Promise<string> {
    const cur = login!;
    if (!cur.refresh) {
      // nothing to refresh with: the token is good until it ends (and a token that was refused is no good)
      if (!force && cur.exp > now()) return cur.access;
      endLogin();
      throw fail("td_expired", "TIDAL ended the login");
    }
    if (backoff && now() < backoff.until) throw backoff.error;
    const mine = epoch;
    const stop = (error: Error, ms: number) => { backoff = { until: now() + ms, error }; return error; };
    let a: Awaited<ReturnType<typeof call>>;
    try {
      a = await call(TOKEN_URL, form({ grant_type: "refresh_token", client_id: TIDAL_CLIENT_ID, refresh_token: cur.refresh, scope: TIDAL_SCOPES.join(" ") }));
    } catch (e) {
      if (mine !== epoch) throw fail("td_changing", "the TIDAL login changed");
      throw stop(fail("td_offline", "couldn't reach TIDAL", { error: (e as NetError).kind === "timeout" ? "timeout" : "network" }), RETRY_MS);
    }
    if (mine !== epoch) throw fail("td_changing", "the TIDAL login changed");   // an answer after a disconnect or a new login is dropped
    const j = jsonOf(a.text);
    if (a.status >= 200 && a.status < 300) {
      if (!j || typeof j.access_token !== "string" || !j.access_token)
        throw stop(fail("td_unreadable", "TIDAL answered in a way DJ HQ can't read"), RETRY_MS);
      const life = Number(j.expires_in);
      const next: StoredLogin = {
        ...cur, access: j.access_token,
        refresh: typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : cur.refresh,
        exp: now() + (Number.isFinite(life) && life > 0 ? life : DEFAULT_LIFE_S) * 1000,
      };
      backoff = null;
      login = next;
      try { kept = d.store.save(next) !== false; } catch { kept = false; }   // saved before the token is handed out
      return next.access;
    }
    const why = codeOf(j?.error, "");
    if ((a.status === 400 && (why === "unauthorized_client" || why === "invalid_grant" || why === "invalid_request"))
      || (a.status === 401 && (why === "access_denied" || why === "invalid_client"))) {
      endLogin();
      throw fail("td_expired", "TIDAL ended the login");
    }
    if (a.status === 429) {
      const ms = Math.min(RETRY_MAX_MS, Math.max(RETRY_MS, retryMs(a.retryAfter) ?? 0));
      throw stop(fail("td_busy", "TIDAL asked DJ HQ to wait"), ms);
    }
    if (a.status >= 500) throw stop(fail("td_offline", "TIDAL has trouble", { error: "server" }), RETRY_MS);
    throw stop(fail("td_refused", "TIDAL refused the request", { status: a.status }), RETRY_MS);
  }

  async function token(opts?: { force?: boolean }): Promise<string> {
    load();
    if (!login) return needLogin();
    const force = !!opts?.force;
    if (!force && login.exp - MARGIN_MS > now()) return login.access;
    return refreshing ||= refreshNow(force).finally(() => { refreshing = null; });
  }

  // ---------------- the login ----------------

  /** the attempt a Cancel ended: whatever it still gets from TIDAL is dropped, as if its window had been closed */
  let cancelledRun = 0, runs = 0;
  async function run(): Promise<TidalStatus> {
    const mine = ++epoch, me = ++runs;
    const over = () => mine !== epoch || me === cancelledRun;
    const verifier = b64url(crypto.randomBytes(32));
    const state = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
    const q: [string, string][] = [["response_type", "code"], ["client_id", TIDAL_CLIENT_ID], ["redirect_uri", TIDAL_REDIRECT_URI],
      ["scope", TIDAL_SCOPES.join(" ")], ["code_challenge_method", "S256"], ["code_challenge", challenge], ["state", state]];
    const url = AUTHORIZE_URL + "?" + q.map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
    try {
      let back: string | null;
      try { back = await d.openLogin(url); } catch { back = null; }
      if (back === null || over()) return shown(stateOf());
      let params: URLSearchParams;
      try { params = new URL(back).searchParams; } catch { throw fail("td_login_mismatch", "the answer from TIDAL doesn't belong to this login"); }
      const states = params.getAll("state");
      if (states.length !== 1 || states[0] !== state) throw fail("td_login_mismatch", "the answer from TIDAL doesn't belong to this login");
      if (params.has("error")) {
        const e = params.getAll("error");
        if (e.length === 1 && e[0] === "access_denied") return shown(stateOf());   // the user said no: like a closed window
        throw fail("td_login_failed", "TIDAL did not connect", { error: e.length === 1 ? codeOf(e[0]) : "unknown" });
      }
      const codes = params.getAll("code");
      if (codes.length !== 1 || !codes[0]) throw fail("td_login_failed", "TIDAL did not connect", { error: "no_code" });
      let a: Awaited<ReturnType<typeof call>>;
      try {
        a = await call(TOKEN_URL, form({ grant_type: "authorization_code", client_id: TIDAL_CLIENT_ID, code: codes[0], redirect_uri: TIDAL_REDIRECT_URI, code_verifier: verifier }));
      } catch (e) { if (over()) return shown(stateOf()); throw fail("td_offline", "couldn't reach TIDAL", { error: (e as NetError).kind === "timeout" ? "timeout" : "network" }); }
      if (over()) return shown(stateOf());
      const j = jsonOf(a.text);
      if (a.status === 429) throw fail("td_busy", "TIDAL asked DJ HQ to wait");
      if (a.status < 200 || a.status >= 300) throw fail("td_login_failed", "TIDAL did not connect", { error: a.status >= 500 ? "server" : codeOf(j?.error, "refused") });
      if (!j || typeof j.access_token !== "string" || !j.access_token) throw fail("td_login_failed", "TIDAL did not connect", { error: "no_token" });
      let scope = TIDAL_SCOPES.join(" ");
      if (j.scope !== undefined) {
        const got = Array.isArray(j.scope) ? j.scope.map(String) : String(j.scope).split(/[\s,]+/).filter(Boolean);
        if (!TIDAL_SCOPES.every((s) => got.includes(s))) throw fail("td_login_failed", "TIDAL did not connect", { error: "scope" });
        scope = got.join(" ");
      }
      const life = Number(j.expires_in);
      const access = j.access_token;
      const refresh = typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : undefined;
      const exp = now() + (Number.isFinite(life) && life > 0 ? life : DEFAULT_LIFE_S) * 1000;
      // who this is: the account's id (its collection), name and country
      let me: { status: number; text: string } | null = null;
      try { me = await call(ME_URL, { method: "GET", headers: { accept: "application/vnd.api+json", authorization: "Bearer " + access } }); }
      catch (e) { if (over()) return shown(stateOf()); throw fail("td_offline", "couldn't reach TIDAL", { error: (e as NetError).kind === "timeout" ? "timeout" : "network" }); }
      if (over()) return shown(stateOf());
      const m = jsonOf(me.text)?.data;
      const id = m && typeof m.id === "string" ? m.id : typeof m?.id === "number" ? String(m.id) : "";
      if (me.status < 200 || me.status >= 300 || !ID.test(id)) throw fail("td_login_failed", "TIDAL did not connect", { error: "account" });
      const at = m.attributes || {};
      const user: StoredLogin["user"] = { id };
      if (typeof at.username === "string" && at.username.trim()) user.name = at.username.trim().slice(0, 100);
      if (typeof at.country === "string" && /^[A-Za-z]{2}$/.test(at.country)) user.country = at.country.toUpperCase();
      const next: StoredLogin = { access, ...(refresh ? { refresh } : {}), exp, scope, user };
      // counted only now: a read that began under the old login is dropped
      epoch++;
      login = next; ended = false; unreadable = false; backoff = null;
      try { kept = d.store.save(next) !== false; } catch { kept = false; }
      return shown(stateOf());
    } finally {
      // the window of the newest attempt only: a cancelled attempt's late answer must not close the window of a newer Connect
      // (Cancel and Disconnect closed this attempt's own window already)
      if (me === runs) { try { d.closeLogin(); } catch {} }
    }
  }
  function connect(): Promise<TidalStatus> {
    load();
    if (connecting) return connecting;
    const p: Promise<TidalStatus> = run().finally(() => { if (connecting === p) connecting = null; });
    return connecting = p;
  }

  function disconnect(): TidalStatus {
    load();
    epoch++;
    login = null; unreadable = false; ended = false; backoff = null; kept = true; connecting = null;
    try { d.closeLogin(); } catch {}
    try { d.store.clear(); } catch {}
    return status();
  }

  return {
    status, connect, disconnect, token, epoch: () => epoch,
    // Cancel ends the attempt wherever it is (the window, the token, the account): its late answers are dropped and a new
    // Connect starts at once. It does not touch a login that is there.
    cancel: () => {
      if (connecting) { cancelledRun = runs; connecting = null; }
      try { d.closeLogin(); } catch {}
    },
    account: () => { load(); return login ? { id: login.user.id, name: login.user.name || "", country: login.user.country || "" } : null; },
  };
}
