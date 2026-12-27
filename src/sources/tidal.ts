/** TIDAL as a playlist source: playlists (and the tracks of the account's collection) read through TIDAL's official
 *  API with the login of src/tidalauth.ts. Read only: the playlist stays on this computer (never in sync documents or
 *  configuration files). Nothing is asked of TIDAL without a login: `ready()` says why a read can't start, and it asks
 *  nobody.
 *
 *  A read is split. `list(url)` asks TIDAL (slow, with pauses; nothing else in DJ HQ waits for it) and gives an
 *  immutable result with the login's epoch it began under. `merge(listed, prev)` is synchronous, asks nothing and
 *  makes the playlist from it: if the login changed since (a disconnect, another account) it throws instead, so rows
 *  of one account never land in a playlist read for another. `read` is both.
 *
 *  A list that can't be proven complete changes nothing (docs/arch/core.md "Track ids and sources"): every page is
 *  checked, the playlist's own record is read before and after the pages and has to be the same, and the count it
 *  states has to be there. TIDAL's id are opaque text; nothing here reads them as numbers.
 *
 *  The network is touched in one place, `send`, which tests replace (`setFetch`), with a clock of their own
 *  (`setClock`). Requests run one after the other, at least 500 ms apart, whatever asks. */
import * as core from "../core";
import type { Playlist, PlTrack } from "../core";
import type { TidalAuth } from "../tidalauth";
import type { Listed, PlaylistRead, PlaylistSource, Recognised } from "./types";
import { withScheme } from "./types";

const BASE = "https://openapi.tidal.com/v2";
const HOSTS = new Set(["tidal.com", "www.tidal.com", "listen.tidal.com"]);
/** TIDAL's ids are opaque; the program keeps any run of these characters (docs/arch/core.md) */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const TIMEOUT_MS = 20000;
const GAP_MS = 500;
const RETRY_AFTER_MAX_MS = 10000;
const WAITS_PER_READ = 3;
const BUSY_FIRST_MS = 60000;
const BUSY_MAX_MS = 15 * 60000;
/** a list of this many pages or more is cut, not complete */
const MAX_PAGES = 1000;
export const COLLECTION_TITLE = "My TIDAL collection";

const fail = (code: string, text: string, vars?: Record<string, unknown>) => core.appError(code, text, vars);

// ---------------- links ----------------

/** the URL of a link of TIDAL's own hosts (any path, no port, no user), else null */
function tdUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(withScheme(raw)); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  return HOSTS.has(u.hostname.toLowerCase()) ? u : null;
}
const isLink = (raw: string): boolean => tdUrl(raw) !== null;

export const playlistUrl = (id: string) => `https://tidal.com/browse/playlist/${id}`;
export const trackUrl = (id: string) => `https://tidal.com/browse/track/${id}`;
export const collectionUrl = (user: string) => `https://tidal.com/my-collection/tracks#${user}`;

/** what a recognised link names: a playlist, or the tracks of one account's collection */
function parse(raw: string): { kind: "playlist" | "collection"; id: string } | null {
  const u = tdUrl(raw);
  if (!u) return null;
  const path = u.pathname;
  const pl = path.match(/^(?:\/browse)?\/playlist\/([^/]+)(?:\/u)?\/?$/);
  if (pl) return ID.test(pl[1]) ? { kind: "playlist", id: pl[1] } : null;
  if (/^(?:\/browse)?\/(?:album|artist|track|mix|video)(?:\/|$)/.test(path)) throw unsupported();
  if (/^(?:\/browse)?\/my-collection(?:\/|$)/.test(path)) {
    const user = u.hash.replace(/^#/, "");
    if (/^(?:\/browse)?\/my-collection\/tracks\/?$/.test(path) && ID.test(user)) return { kind: "collection", id: user };
    throw unsupported();
  }
  return null;
}
const unsupported = () => fail("td_list_unsupported", "DJ HQ reads TIDAL playlists; albums, artists, mixes and single tracks can't be added");

function recognise(raw: string): Recognised | null {
  const p = parse(raw);
  if (!p) return null;
  return p.kind === "playlist" ? { key: "tidal:" + p.id, url: playlistUrl(p.id) } : { key: "tidal:collection:" + p.id, url: collectionUrl(p.id) };
}

/** only a playlist or track link of TIDAL's canonical form, or the collection's */
function linkOk(raw: string): boolean {
  return /^https:\/\/tidal\.com\/browse\/(?:playlist|track)\/[A-Za-z0-9_-]{1,64}$/.test(raw)
    || /^https:\/\/tidal\.com\/my-collection\/tracks#[A-Za-z0-9_-]{1,64}$/.test(raw);
}

// ---------------- the login and the clock ----------------

let auth: TidalAuth | null = null;
/** the login this source reads with (main.ts hands it over through ServerOpts.tidal); null: none (TIDAL works only in the app) */
export function setTidalAuth(a: TidalAuth | null): void {
  auth = a;
  running.clear(); notBefore = 0; busyMs = 0;
}

/** Can anything be read now? Throws why not: no login machinery, no login, a login TIDAL ended. Asks nobody. */
function ready(): void {
  if (!auth) throw fail("td_unavailable", "TIDAL works only in the DJ HQ desktop app");
  if (auth.account()) return;
  throw auth.status().state === "expired" ? fail("td_expired", "TIDAL ended the login") : fail("td_sign_in", "connect your TIDAL account first");
}
/** why a read that began under an earlier login can't go on */
function moved(): Error {
  try { ready(); } catch (e) { return e as Error; }
  return fail("td_changing", "the TIDAL login changed during the read");
}

interface Clock { now(): number; sleep(ms: number): Promise<void>; }
const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => { const t = setTimeout(r, ms); (t as any).unref?.(); }) };
let clock: Clock = realClock;
/** tests: the clock the pauses and the limits go by */
export function setClock(c: Clock | null): void { clock = c || realClock; }
type Fetch = (url: string, init?: any) => Promise<any>;
const realFetch: Fetch = (url, init) => (globalThis as any).fetch(url, init);
let netFetch: Fetch = realFetch;
/** tests: what the requests go through (the default is the global fetch) */
export function setFetch(f: Fetch | null): void { netFetch = f || realFetch; }

// ---------------- the requests ----------------

/** no request goes out before this (a 429 that asked for a long wait, or none: ms since epoch of the clock) */
let notBefore = 0;
/** the wait after a 429 that said none; doubles to the maximum, a good answer resets it */
let busyMs = 0;
let lastStart = 0;
let chain: Promise<unknown> = Promise.resolve();

/** what one read carries: the login's epoch it began under, the account's country, how many 429 waits it has used */
interface Ctx { epoch: number; cc: string; waits: number; }
const newCtx = (): Ctx => ({ epoch: auth!.epoch(), cc: auth!.account()?.country || "", waits: 0 });

/** one request, headers and body, inside the time limit; throws {kind} on a connection error or the limit */
async function send(url: string, token: string): Promise<{ status: number; retryAfter: string | null; text: string }> {
  const ctl = new AbortController();
  let timedOut = false;
  const work = (async () => {
    const res = await netFetch(url, { method: "GET", headers: { accept: "application/vnd.api+json", authorization: "Bearer " + token }, signal: ctl.signal });
    const text = await res.text();
    const ra = res?.headers && typeof res.headers.get === "function" ? res.headers.get("retry-after") : null;
    return { status: Number(res?.status) || 0, retryAfter: ra == null ? null : String(ra), text: String(text ?? "") };
  })();
  work.catch(() => {});
  const timer = clock.sleep(TIMEOUT_MS).then(() => { timedOut = true; ctl.abort(); throw Object.assign(new Error("timeout"), { kind: "timeout" }); });
  timer.catch(() => {});
  try { return await Promise.race([work, timer]); }
  catch (e: any) { throw Object.assign(new Error("net"), { kind: timedOut || e?.kind === "timeout" ? "timeout" : "network" }); }
}
const retryAfterMs = (v: string | null): number | null => {
  if (!v) return null;
  if (/^\s*\d+\s*$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - clock.now()) : null;
};
const busy = () => fail("td_busy", "TIDAL asked DJ HQ to wait");

/** The parsed document of one GET. All requests of all reads run in one chain, at least GAP_MS between starts. */
function get(path: string, ctx: Ctx): Promise<any> {
  const run = () => exec(path, ctx);
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}
async function exec(path: string, ctx: Ctx): Promise<any> {
  const url = BASE + path;
  let forced = false, repeated = false;
  for (;;) {
    if (auth!.epoch() !== ctx.epoch) throw moved();
    if (clock.now() < notBefore) throw busy();
    const token = await auth!.token();
    if (auth!.epoch() !== ctx.epoch) throw moved();
    const wait = lastStart + GAP_MS - clock.now();
    if (wait > 0) await clock.sleep(wait);
    lastStart = clock.now();
    let a: Awaited<ReturnType<typeof send>> | null = null, netKind = "";
    try { a = await send(url, token); } catch (e: any) { netKind = e.kind === "timeout" ? "timeout" : "network"; }
    if (a && a.status >= 200 && a.status < 300) {
      busyMs = 0;
      let j: any;
      try { j = JSON.parse(a.text); } catch { throw fail("td_unreadable", "TIDAL answered in a way DJ HQ can't read"); }
      if (!j || typeof j !== "object" || Array.isArray(j)) throw fail("td_unreadable", "TIDAL answered in a way DJ HQ can't read");
      return j;
    }
    if (!a || a.status >= 500) {
      if (!repeated) { repeated = true; await clock.sleep(1000); continue; }
      throw fail("td_offline", "couldn't reach TIDAL", { error: netKind || "server" });
    }
    if (a.status === 401) {
      if (forced) throw fail("td_refused", "TIDAL refused the request", { status: 401 });
      forced = true;
      await auth!.token({ force: true });
      continue;
    }
    if (a.status === 429) {
      const ra = retryAfterMs(a.retryAfter);
      if (ra !== null && ra <= RETRY_AFTER_MAX_MS && ctx.waits < WAITS_PER_READ) { ctx.waits++; await clock.sleep(ra); continue; }
      // a wait of more than 10 s is obeyed as it is; none, or too many short ones in this read, make it 60 s doubling to 15 minutes
      const wait429 = ra !== null && ra > RETRY_AFTER_MAX_MS ? Math.min(ra, BUSY_MAX_MS)
        : Math.max(ra ?? 0, busyMs = busyMs ? Math.min(busyMs * 2, BUSY_MAX_MS) : BUSY_FIRST_MS);
      notBefore = clock.now() + wait429;
      throw busy();
    }
    if (a.status === 404) throw fail("td_not_found", "TIDAL doesn't show this playlist to this account");
    throw fail("td_refused", "TIDAL refused the request", { status: a.status });
  }
}

// ---------------- reading the documents ----------------

const isObj = (v: any): boolean => !!v && typeof v === "object" && !Array.isArray(v);
const unreadable = (why = "") => fail("td_unreadable", "TIDAL answered in a way DJ HQ can't read" + (why ? ": " + why : ""));
const q = encodeURIComponent;

/** the query of a path: `countryCode` only when the account's country is known */
function query(ctx: Ctx, extra: [string, string][] = []): string {
  const parts = extra.map(([k, v]) => q(k) + "=" + q(v));
  if (ctx.cc) parts.unshift("countryCode=" + q(ctx.cc));
  return parts.length ? "?" + parts.join("&") : "";
}
/** the cursor `links.next` points at: the `page[cursor]` of its query, else `links.meta.nextCursor` */
function cursorOf(links: any): string {
  let c = "";
  try { c = new URL(String(links.next), "https://tidal.invalid").searchParams.get("page[cursor]") || ""; } catch {}
  if (!c && typeof links?.meta?.nextCursor === "string") c = links.meta.nextCursor;
  if (!c) throw unreadable("next page without a cursor");
  return c;
}

/** every page behind `first` (a path with its query), in order. `visit` gets each page's document and its number;
 *  a page whose `data` is no list of {id, type} ends the read. `capped`: the pages went on to MAX_PAGES. */
async function walk(first: string, ctx: Ctx, visit: (doc: any, n: number) => void): Promise<{ pages: number; capped: boolean }> {
  const cursors = new Set<string>();
  let path = first, n = 0;
  for (;;) {
    const doc = await get(path, ctx);
    n++;
    if (!Array.isArray(doc.data) || !doc.data.every((x: any) => isObj(x) && typeof x.id === "string" && typeof x.type === "string")) throw unreadable(`page ${n}`);
    visit(doc, n);
    // the pagination of a page is part of the proof: no `links` or `links.self`, a `next` that is no text, or a page that names a next cursor but
    // has no `next` is a bad document, never "the end of the list"
    // `links.self` is required by TIDAL's schema: a page without it (an empty pagination object included) is no proof of an end
    if (!isObj(doc.links)) throw unreadable(`page ${n} has no links`);
    if (typeof doc.links.self !== "string" || !doc.links.self) throw unreadable(`page ${n} has no links.self`);
    if (doc.links.next != null && typeof doc.links.next !== "string") throw unreadable(`page ${n} has a malformed next`);
    if (doc.links.meta != null && !isObj(doc.links.meta)) throw unreadable(`page ${n} has malformed links meta`);
    if (doc.links.next == null) {
      const nc = doc.links.meta?.nextCursor;
      if (nc != null && (typeof nc !== "string" || nc !== "")) throw unreadable(`page ${n} names a next cursor but has no next`);
      return { pages: n, capped: n >= MAX_PAGES };
    }
    const c = cursorOf(doc.links);
    if (cursors.has(c)) throw unreadable("a cursor twice");
    cursors.add(c);
    if (n >= MAX_PAGES) return { pages: n, capped: true };
    path = first + (first.includes("?") ? "&" : "?") + q("page[cursor]") + "=" + q(c);
  }
}

// ---------------- list ----------------

interface Entry { id: string; type: string; itemId?: string; }
/** what `list` gives: everything TIDAL said, as it is (frozen) */
export interface TidalListed extends Listed {
  readonly source: "tidal";
  readonly key: string;
  readonly epoch: number;
  readonly title: string;
  readonly entries: readonly Entry[];
  /** the resources of `included`, by "<type>:<id>" */
  readonly resources: Readonly<Record<string, any>>;
  /** how many items the playlist says it has (absent: it doesn't say) */
  readonly total: number | undefined;
}

type Attempt = { ok: true; listed: Omit<TidalListed, "source" | "url" | "key" | "epoch"> } | { ok: false; why: "changing" | "incomplete"; n: number; total: number; sig: string };

const count = (v: any): number | undefined => typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
const recordOf = (doc: any): { name: string; total: number | undefined; modified: string } => {
  const a = isObj(doc?.data) && isObj(doc.data.attributes) ? doc.data.attributes : null;
  if (!isObj(doc?.data) || typeof doc.data.id !== "string") throw unreadable("no record");
  return { name: a && typeof a.name === "string" ? a.name : "", total: count(a?.numberOfItems), modified: a && typeof a.lastModifiedAt === "string" ? a.lastModifiedAt : "" };
};

/** one try: the record, every page, the record again. A document that is no document throws; a list that isn't proven
 *  complete is a failed attempt (the caller tries once more). */
async function attempt(p: { kind: "playlist" | "collection"; id: string }, ctx: Ctx): Promise<Attempt> {
  const collection = p.kind === "collection";
  const recordPath = (collection ? "/userCollectionTracks/me" : "/playlists/" + p.id) + query(ctx);
  const itemsPath = (collection ? "/userCollectionTracks/me/relationships/items" : "/playlists/" + p.id + "/relationships/items")
    + query(ctx, [["include", collection ? "items.artists,items.albums.coverArt" : "items.tracks:artists,items.tracks:albums.coverArt"]]);
  const before = recordOf(await get(recordPath, ctx));
  const entries: Entry[] = [], resources: Record<string, any> = Object.create(null);
  const itemIds = new Set<string>(), trackIds = new Set<string>();
  let revision: unknown, overlap = false, revisionDiffers = false;
  const { capped } = await walk(itemsPath, ctx, (doc, n) => {
    const rev = isObj(doc.meta) ? doc.meta.revision : undefined;
    if (rev !== undefined) { if (revision === undefined) revision = rev; else if (rev !== revision) revisionDiffers = true; }
    for (const x of doc.data) {
      const itemId = isObj(x.meta) && (typeof x.meta.itemId === "string" || typeof x.meta.itemId === "number") ? String(x.meta.itemId) : undefined;
      if (itemId !== undefined) { if (itemIds.has(itemId)) overlap = true; itemIds.add(itemId); }
      if (collection) { if (trackIds.has(x.id)) overlap = true; trackIds.add(x.id); }
      entries.push({ id: x.id, type: x.type, ...(itemId !== undefined ? { itemId } : {}) });
    }
    if (Array.isArray(doc.included))
      for (const r of doc.included) if (isObj(r) && typeof r.id === "string" && typeof r.type === "string" && !((r.type + ":" + r.id) in resources)) resources[r.type + ":" + r.id] = r;
  });
  if (auth!.epoch() !== ctx.epoch) throw moved();
  const after = recordOf(await get(recordPath, ctx));
  const total = before.total;
  const sig = JSON.stringify([before.modified, before.total, entries.map((e) => e.type + ":" + e.id + ":" + (e.itemId ?? ""))]);
  const stopped = (why: "changing" | "incomplete"): Attempt => ({ ok: false, why, n: entries.length, total: total ?? 0, sig });
  if (before.modified !== after.modified || before.total !== after.total) return stopped("changing");
  if (revisionDiffers || overlap) return stopped("changing");
  if (capped) return stopped("incomplete");
  if (total !== undefined && entries.length < total) return stopped("incomplete");
  return { ok: true, listed: { title: collection ? COLLECTION_TITLE : before.name, entries: Object.freeze(entries), resources: Object.freeze(resources), total } };
}

const running = new Map<string, Promise<TidalListed>>();

async function listNow(rec: Recognised, p: { kind: "playlist" | "collection"; id: string }, ctx: Ctx): Promise<TidalListed> {
  if (p.kind === "collection" && auth!.account()?.id !== p.id) throw fail("td_other_account", "this collection belongs to another TIDAL account");
  let a = await attempt(p, ctx);
  if (!a.ok) {
    const first = a;
    a = await attempt(p, ctx);
    if (!a.ok) {
      if (a.why === "changing" || first.sig !== a.sig) throw fail("td_changing", "the playlist was changing on TIDAL during the read");
      throw fail("td_incomplete", "TIDAL sent only a part of the playlist", { n: a.n, total: a.total });
    }
  }
  if (auth!.epoch() !== ctx.epoch) throw moved();
  return Object.freeze({ source: "tidal" as const, url: rec.url, key: rec.key, epoch: ctx.epoch, ...a.listed });
}

/** Ask TIDAL for a playlist. Two calls for one link (under one login) share one run. */
async function list(rawUrl: string): Promise<TidalListed> {
  const rec = recognise(rawUrl);
  if (!rec) throw fail("url_not_full", "please give a full TIDAL playlist link");
  ready();
  const key = auth!.epoch() + "|" + rec.key;
  const have = running.get(key);
  if (have) return have;
  const ctx = newCtx();
  const run = listNow(rec, parse(rawUrl)!, ctx).finally(() => { if (running.get(key) === run) running.delete(key); });
  running.set(key, run);
  return run;
}

// ---------------- merge ----------------

/** "PT1H2M3S" in seconds, a fraction kept; 0 when it is none */
export function isoSeconds(v: unknown): number {
  const m = String(v ?? "").match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m) return 0;
  return (Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0);
}

/** the smallest cover file at least 300 px wide, else the largest; https only; "" when there is none */
function coverOf(files: any): string {
  const ok = (Array.isArray(files) ? files : []).map((f: any) => ({ href: typeof f?.href === "string" ? f.href : "", w: Number(f?.meta?.width) || 0 }))
    .filter((f) => { try { return new URL(f.href).protocol === "https:"; } catch { return false; } });
  if (!ok.length) return "";
  const big = ok.filter((f) => f.w >= 300).sort((a, b) => a.w - b.w);
  return (big[0] || ok.sort((a, b) => b.w - a.w)[0]).href;
}
const refs = (res: any, rel: string): any[] => Array.isArray(res?.relationships?.[rel]?.data) ? res.relationships[rel].data.filter((x: any) => isObj(x) && typeof x.id === "string" && typeof x.type === "string") : [];

/** a track's row from what TIDAL listed; null when the track, its title or any of its artists is missing */
function trackRow(id: string, resources: Record<string, any>): Omit<PlTrack, "added"> | null {
  const t = resources["tracks:" + id];
  const a = isObj(t) && isObj(t.attributes) ? t.attributes : null;
  const title = a && typeof a.title === "string" ? a.title.trim() : "";
  if (!title) return null;
  const artists = refs(t, "artists");
  const names = artists.map((r) => { const n = resources[r.type + ":" + r.id]?.attributes?.name; return typeof n === "string" ? n.trim() : ""; });
  if (!names.length || names.some((n) => !n)) return null;
  const version = typeof a!.version === "string" ? a!.version.trim() : "";
  const album = refs(t, "albums").map((r) => resources[r.type + ":" + r.id]).find(isObj);
  const art = refs(album, "coverArt").map((r) => resources[r.type + ":" + r.id]).find(isObj);
  const secs = isoSeconds(a!.duration);
  return {
    id: "tidal:" + id,
    title: version && !title.toLowerCase().includes(version.toLowerCase()) ? `${title} (${version})` : title,
    user: names[0], pub_artist: names.join(", "), dur: Math.round(secs), ...(secs % 1 ? { dur_ms: Math.round(secs * 1000) } : {}), url: trackUrl(id),
    art: coverOf(art?.attributes?.files),
  };
}

function merge(l: Listed, prev: Playlist | null): PlaylistRead {
  const listed = l as TidalListed;
  if (!auth || auth.epoch() !== listed.epoch) throw moved();
  // an empty answer that doesn't say how many items there should be is no proof over a playlist that has rows
  if (listed.total === undefined && !listed.entries.length && prev?.tracks.length) throw fail("td_incomplete", "TIDAL sent only a part of the playlist", { n: 0, total: prev.tracks.length });
  const prevRows = new Map<string, PlTrack>();
  for (const p of prev?.tracks || []) prevRows.set(p.id, p);
  const now = clock.now();
  const tracks: PlTrack[] = [], ids: string[] = [], seen = new Set<string>();
  let unread = 0, wanted = 0, got = 0;
  for (const e of listed.entries) {
    if (!ID.test(e.id)) { unread++; continue; }
    const id = "tidal:" + e.id;
    if (seen.has(id)) continue;   // a track listed twice is one row, at its first place
    seen.add(id); ids.push(id);
    if (e.type !== "tracks") { unread++; continue; }   // a video or a kind this version doesn't know
    wanted++;
    const row = trackRow(e.id, listed.resources as Record<string, any>);
    const old = prevRows.get(id);
    if (!row) { unread++; if (old) tracks.push(old); continue; }   // listed but not readable: the row it had stays
    got++;
    tracks.push({ ...row, added: !prev ? 0 : old ? old.added || 0 : now });
  }
  if (wanted && !got) throw unreadable("no track could be read");
  return { playlist: { title: listed.title || "Playlist", url: listed.url, tracks }, unreadable: unread, ids };
}

async function read(url: string, prev: Playlist | null): Promise<PlaylistRead> {
  return merge(await list(url), prev);
}

// ---------------- the picker's lists ----------------

export interface TidalLists {
  collection: { url: string; count: number };
  playlists: { url: string; name: string; count: number; own: boolean }[];
}

/** The account's collection and playlists for the picker: own first, then saved ones, no playlist twice. */
export async function lists(): Promise<TidalLists> {
  ready();
  const ctx = newCtx();
  const me = auth!.account()!;
  const playlists = new Map<string, { url: string; name: string; count: number; own: boolean }>();
  const add = (r: any, own: boolean) => {
    if (!isObj(r) || r.type !== "playlists" || typeof r.id !== "string" || !ID.test(r.id) || playlists.has(r.id)) return;
    const at = isObj(r.attributes) ? r.attributes : {};
    const name = typeof at.name === "string" ? at.name.trim() : "";
    if (!name) return;
    playlists.set(r.id, { url: playlistUrl(r.id), name, count: count(at.numberOfItems) ?? 0, own });
  };
  await walk("/playlists" + query(ctx, [["filter[owners.id]", "me"]]), ctx, (doc) => { for (const r of doc.data) add(r, true); });
  const saved = "/userCollectionPlaylists/me/relationships/items" + query(ctx, [["collectionView", "FLAT"], ["include", "items"]]);
  const resources: Record<string, any> = Object.create(null);
  const order: any[] = [];
  await walk(saved, ctx, (doc) => {
    for (const r of Array.isArray(doc.included) ? doc.included : []) if (isObj(r)) resources[r.type + ":" + r.id] = r;
    order.push(...doc.data);
  });
  for (const x of order) add(resources[x.type + ":" + x.id], false);
  const rec = await get("/userCollectionTracks/me" + query(ctx), ctx);
  const total = count(rec?.data?.attributes?.numberOfItems) ?? count(rec?.meta?.total) ?? 0;
  if (auth!.epoch() !== ctx.epoch) throw moved();
  return { collection: { url: collectionUrl(me.id), count: total }, playlists: [...playlists.values()] };
}

export const tidal: PlaylistSource & { lists(): Promise<TidalLists> } = { id: "tidal", recognise, isLink, ready, linkOk, read, list, merge, lists };
