/** Apple Music as a playlist source: public playlists by link, read from the playlist's own page on music.apple.com
 *  (no key, no account; the official API needs a signed key an open source app may not embed). Read only: the playlist
 *  stays on this computer (never in sync documents or configuration files).
 *
 *  The page carries its data as JSON (`serialized-server-data`). One request gives the whole read. The page lists at
 *  most PAGE_MAX tracks and never says that there are more: its own count stops there too. So a read of that many is
 *  marked `cut` on the playlist, and the pages of DJ HQ say so. What such a page doesn't list may only have moved past
 *  its end, so those rows stay here (with the files chosen for them); only a read that isn't cut takes rows away.
 *
 *  A page that can't be proven whole changes nothing: it has to be the playlist asked for, and list as many tracks as
 *  it counts. The network is touched in one place, `netFetch`, which tests replace (`setFetch`). */
import * as core from "../core";
import type { Playlist, PlTrack } from "../core";
import type { Listed, PlaylistRead, PlaylistSource, Recognised } from "./types";
import { withScheme } from "./types";

const HOSTS = new Set(["music.apple.com", "geo.music.apple.com", "embed.music.apple.com"]);
const AGENT = "DJ-HQ (https://github.com/Banneh/dj-hq)";
/** the most tracks a playlist's page lists */
export const PAGE_MAX = 300;
const LIST = "pl\\.[A-Za-z0-9-]{2,80}";
const SONG = /^\d{1,20}$/;

const isObj = (v: any): boolean => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: any): string => typeof v === "string" ? v.replace(/[\u200e\u200f]/g, "").trim() : "";
const unreadable = (why: string) => core.appError("ap_unreadable", "Apple Music answered in a way DJ HQ can't read: " + why);

// ---------------- links ----------------

/** the URL of a link of Apple Music's own hosts (any path, no port, no user), else null */
function apUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(withScheme(raw)); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  return HOSTS.has(u.hostname.toLowerCase()) ? u : null;
}

const playlistUrl = (store: string, id: string) => `https://music.apple.com/${store}/playlist/${id}`;
const songUrl = (store: string, id: string) => `https://music.apple.com/${store}/song/${id}`;

/** the shop (a country's two letters, "us" when the link names none) and the playlist of a link; null for a link that is
 *  no page of a kind Apple Music has. A page that is no public playlist throws. */
function parse(raw: string): { store: string; id: string } | null {
  const u = apUrl(raw);
  if (!u) return null;
  const m = new RegExp(`^/(?:([a-z]{2})/)?playlist/(?:[^/]+/)?(${LIST})/?$`, "i").exec(u.pathname);
  if (m) return { store: (m[1] || "us").toLowerCase(), id: m[2] };
  if (/^\/(?:[a-z]{2}\/)?(?:library|album|artist|song|station|music-video|curator|room)(?:\/|$)/i.test(u.pathname))
    throw core.appError("ap_list_unsupported", "DJ HQ reads public Apple Music playlists; albums, artists, songs and the private library can't be added");
  return null;
}

/** the key leaves the shop out: the same playlist linked from two countries is one playlist */
function recognise(raw: string): Recognised | null {
  const p = parse(raw);
  return p && { key: "apple:" + p.id, url: playlistUrl(p.store, p.id) };
}

const LINK = new RegExp(`^https://music\\.apple\\.com/[a-z]{2}/(?:playlist/${LIST}|song/\\d{1,20})$`);
const linkOk = (raw: string): boolean => LINK.test(raw);

// ---------------- the network ----------------

let timeoutMs = 30000;
/** tests: how long the request may take, headers and body together */
export function setTimeoutMs(ms: number | null): void { timeoutMs = ms && ms > 0 ? ms : 30000; }
type Fetch = (input: any, init?: any) => Promise<any>;
const realFetch: Fetch = (input, init) => (globalThis as any).fetch(input, init);
let netFetch: Fetch = realFetch;
/** tests: what the request goes through (the default is the global fetch) */
export function setFetch(f: Fetch | null): void { netFetch = f || realFetch; }

async function page(url: string): Promise<string> {
  const offline = (error: string) => core.appError("ap_offline", "Apple Music could not be reached: " + error, { error });
  let res: any, body: string;
  try {
    res = await netFetch(url, { headers: { "User-Agent": AGENT, Accept: "text/html" }, signal: AbortSignal.timeout(timeoutMs) });
    body = await res.text();
  } catch (e: any) { throw offline(String(e?.cause?.code || e?.message || e)); }
  if (res.status === 404 || res.status === 410) throw core.appError("ap_not_found", "Apple Music has no public playlist at this link");
  if (res.status === 429 || res.status >= 500) throw offline("HTTP " + res.status);
  if (!res.ok) throw unreadable("HTTP " + res.status);
  return body;
}

// ---------------- the page ----------------

type Row = Omit<PlTrack, "added">;
/** an entry of the page: its track id ("" for one that is no song, such as a music video) and its row (null: no song, or
 *  one without a name) */
interface Entry { id: string; row: Row | null; }
interface AppleListed extends Listed {
  readonly title: string;
  readonly rows: readonly Entry[];
}

/** the cover at 400 px; "" for anything but a picture on Apple's picture hosts */
function coverOf(artwork: any): string {
  const url = text(artwork?.dictionary?.url).replace(/\{w\}/g, "400").replace(/\{h\}/g, "400").replace(/\{c\}/g, "bb").replace(/\{f\}/g, "jpg");
  return /^https:\/\/[a-z0-9-]+\.mzstatic\.com\/[A-Za-z0-9._~%/-]+$/.test(url) ? url : "";
}

function entryOf(it: any, store: string): Entry {
  const of = it?.contentDescriptor, song = String(of?.identifiers?.storeAdamID ?? "");
  if (of?.kind !== "song" || !SONG.test(song)) return { id: "", row: null };
  const id = "apple:" + song, title = text(it.title), credit = text(it.artistName);
  if (!title || !credit) return { id, row: null };
  // the credit reads "A, B & C": the artists' own links name each, so a "&" inside one name splits nothing
  const names = (Array.isArray(it.subtitleLinks) ? it.subtitleLinks : []).map((l: any) => text(l?.title)).filter(Boolean);
  const all = names.length > 1 && names.every((n: string) => credit.includes(n)) ? names : [credit];
  const ms = Number(it.duration) || 0;
  return { id, row: { id, title, user: all[0], pub_artist: all.join(", "), dur: Math.round(ms / 1000), ...(ms > 0 ? { dur_ms: ms } : {}),
    url: songUrl(store, song), art: coverOf(it.artwork) } };
}

/** what a playlist's page lists; throws unless it is that playlist's page and lists every track it counts */
export function parsePage(html: string, want: { store: string; id: string }): { title: string; rows: Entry[] } {
  const m = /<script\b[^>]*\bid="?serialized-server-data"?[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) throw unreadable("no data on the page");
  let doc: any;
  try { doc = JSON.parse(m[1]); } catch { throw unreadable("the data does not parse"); }
  const sections = (Array.isArray(doc) ? doc : doc?.data)?.[0]?.data?.sections;
  if (!Array.isArray(sections)) throw unreadable("no sections");
  const of = (kind: string) => sections.filter((s: any) => isObj(s) && s.itemKind === kind && Array.isArray(s.items)).flatMap((s: any) => s.items);
  const head = of("containerDetailHeaderLockup")[0];
  const title = text(head?.title), count = head?.trackCount;
  if (!title) throw unreadable("no title");
  if (head.contentDescriptor?.identifiers?.storeAdamID !== want.id) throw unreadable("another playlist's page");
  const items = of("trackLockup");
  if (!Number.isInteger(count) || items.length !== count) throw unreadable(`${items.length} of ${count} tracks`);
  return { title, rows: items.map((x: any) => entryOf(x, want.store)) };
}

async function list(url: string): Promise<AppleListed> {
  const want = parse(url);
  if (!want) throw core.appError("url_not_full", "please give a full Apple Music playlist link");
  const own = playlistUrl(want.store, want.id);
  return { source: "apple", url: own, ...parsePage(await page(own), want) };
}

function merge(l: Listed, prev: Playlist | null): PlaylistRead {
  const { title, rows, url } = l as AppleListed;
  // an empty list over a playlist that has rows here is not believed: it would take the files assigned to them with it
  if (!rows.length && prev?.tracks.length) throw unreadable("an empty list for a playlist that has tracks here");
  if (rows.length && !rows.some((x) => x.row)) throw unreadable("no track could be read");
  const before = new Map((prev?.tracks || []).map((p) => [p.id, p]));
  const tracks: PlTrack[] = [], ids: string[] = [], seen = new Set<string>(), now = Date.now();
  let unread = 0;
  for (const { id, row } of rows) {
    if (id && seen.has(id)) continue;   // a song listed twice is one row, at its first place
    const old = before.get(id);
    if (!row) unread++;
    if (!row && !old) continue;
    seen.add(id); ids.push(id);
    tracks.push(row ? { ...row, added: !prev ? 0 : old ? old.added || 0 : now } : old!);   // listed without a name: the row it had stays
  }
  const cut = rows.length >= PAGE_MAX;
  // a new link may name another playlist: then nothing of the old one is carried over
  if (cut && prev && recognise(prev.url)?.key === recognise(url)!.key) for (const p of prev.tracks) if (!seen.has(p.id)) tracks.push(p);
  return { playlist: { title, url, tracks, ...(cut ? { cut: PAGE_MAX } : {}) }, unreadable: unread, ids };
}

export const apple: PlaylistSource = { id: "apple", recognise, isLink: (u) => apUrl(u) !== null, linkOk, list, merge,
  read: async (url, prev) => merge(await list(url), prev) };
