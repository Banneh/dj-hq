/** The SoundCloud session token of the embedded view, as its cookies hold it (src/main.ts wires the
 *  Electron cookie store in; tests hand in a stand-in store and clock). Testable without Electron.
 *
 *  Three answers, never collapsed into one another:
 *  - `token`: a token to call SoundCloud with (SoundCloud may still refuse it: a 401 is a sign-out);
 *  - `none`: nobody is signed in, known for sure: neither an access token nor a refresh token cookie;
 *  - `unavailable`: nothing is known about the session (`code` says why: the cookie store could not be
 *    read, a refresh token is there but no new access token came in time, or the renewal failed).
 *    That is no sign-out, and nothing is cleared for it: the session may well come back. */

export type ScToken =
  | { state: "token"; token: string }
  | { state: "none" }
  | { state: "unavailable"; code: ScTokenTrouble; error?: string };
/** why a session could not be read: `sc_cookies_unreadable` (the cookie store failed), `sc_renew_timeout`
 *  (a refresh token, but no new access token within the limit), `sc_renew_failed` (the page that renews it
 *  could not be loaded) */
export type ScTokenTrouble = "sc_cookies_unreadable" | "sc_renew_timeout" | "sc_renew_failed";

export interface ScTokenDeps {
  /** the values of the soundcloud.com cookies of this name (`oauth_token`, `oauth_refresh_token`);
   *  rejects when the store cannot be read */
  cookies(name: string): Promise<string[]>;
  /** make the hidden view load a soundcloud.com page, which trades the refresh token for a new access
   *  token (only when it has no page: one it shows is left alone, it may be playing). May throw, or
   *  return a promise that rejects when the page fails to load. */
  renew(): void | Promise<unknown>;
  /** the clock (ms) and a wait; real time when not given */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** how long one renewal waits for the new token (ms) */
  renewMs?: number;
}

/** how long a renewal waits, how often it looks, how long a failed one is not repeated, and how close to
 *  its expiry a token is renewed before use */
export const SC_RENEW_MS = 20000;
const POLL_MS = 500;
const RETRY_MS = 60000;
const MARGIN_S = 60;

/** A token's expiry (unix seconds) from its JWT; 0 when it is not one. */
export function scTokenExp(v: string): number {
  try { return Number(JSON.parse(Buffer.from(v.split(".")[1], "base64url").toString("utf8")).exp) || 0; } catch { return 0; }
}

const errText = (e: unknown) => String((e as any)?.message || e || "").slice(0, 200);
class Unreadable extends Error {}

/** SoundCloud's token lives a day, its cookie a year, and SoundCloud may drop the cookie altogether,
 *  keeping only the refresh token (half a year): after a day without a soundcloud.com page there is a
 *  dead token or none, until a page has loaded and renewed it. So an expired or missing token (with a
 *  refresh token left) makes the view load a page and waits for the new one. One wait at a time; a wait
 *  that got nothing is not repeated for a minute (its outcome is read from the cookies again meanwhile). */
export function scTokens(d: ScTokenDeps): { token(): Promise<ScToken> } {
  const now = d.now || Date.now;
  const sleep = d.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const renewMs = d.renewMs ?? SC_RENEW_MS;
  let renewing: Promise<ScToken> | null = null;
  let failed: { at: number; code: ScTokenTrouble; error?: string } | null = null;

  const read = async (name: string): Promise<string[]> => {
    let v: string[];
    try { v = await d.cookies(name); } catch (e) { throw new Unreadable(errText(e)); }
    return (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && !!x);
  };
  /** the session's token: the one that lives longest when there are several; null when there is none */
  const cookieToken = async (): Promise<string | null> => {
    const live = await read("oauth_token");
    return live.length ? live.sort((a, b) => scTokenExp(b) - scTokenExp(a))[0] : null;
  };
  const canRenew = async () => (await read("oauth_refresh_token")).length > 0;
  const fresh = (t: string) => { const exp = scTokenExp(t); return !exp || exp > now() / 1000 + MARGIN_S; };
  const alive = (t: string) => { const exp = scTokenExp(t); return !exp || exp > now() / 1000; };
  const has = (token: string): ScToken => ({ state: "token", token });

  /** what is left after a renewal brought no fresh token: a token still alive is used; a refresh token
   *  means the session is there but could not be renewed (unavailable); a dead token with nothing to
   *  renew it goes to SoundCloud, whose 401 says it is gone; nothing at all is no session */
  async function settle(code: ScTokenTrouble, error?: string): Promise<ScToken> {
    const tok = await cookieToken();
    if (tok && alive(tok)) return has(tok);
    if (await canRenew()) return { state: "unavailable", code, ...(error ? { error } : {}) };
    return tok ? has(tok) : { state: "none" };
  }

  async function renew(): Promise<ScToken> {
    let loadErr = "";
    try {
      const p = d.renew();
      if (p && typeof (p as Promise<unknown>).then === "function") (p as Promise<unknown>).then(() => {}, (e) => { loadErr = errText(e) || "load failed"; });
    } catch (e) {
      failed = { at: now(), code: "sc_renew_failed", error: errText(e) };
      return settle(failed.code, failed.error);
    }
    const until = now() + renewMs;
    while (now() < until) {
      await sleep(POLL_MS);
      let t: string | null = null;
      try { t = await cookieToken(); } catch { continue; }   // one look that failed: the next may work, and settle() reads again
      if (t && fresh(t)) { failed = null; return has(t); }
    }
    failed = loadErr ? { at: now(), code: "sc_renew_failed", error: loadErr } : { at: now(), code: "sc_renew_timeout" };
    return settle(failed.code, failed.error);
  }

  async function token(): Promise<ScToken> {
    try {
      const tok = await cookieToken();
      if (tok && fresh(tok)) return has(tok);
      if (!tok && !(await canRenew())) return { state: "none" };   // signed out: nothing to renew
      if (failed && now() - failed.at < RETRY_MS) return await settle(failed.code, failed.error);
      return await (renewing ||= renew().finally(() => { renewing = null; }));
    } catch (e) {
      if (e instanceof Unreadable) return { state: "unavailable", code: "sc_cookies_unreadable", error: e.message };
      return { state: "unavailable", code: "sc_renew_failed", error: errText(e) };
    }
  }
  return { token };
}
