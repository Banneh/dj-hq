/** YouTube as a playlist source: public playlists by link, read without any key through the npm package
 *  youtubei.js (the official API needs a key an open source app may not embed). Read only: the playlist stays on this
 *  computer (never in sync documents or configuration files). The network is touched in one place, `ytFetch`, which
 *  tests replace (`setFetch`), or they replace the client itself (`setClientFactory`). */
import * as core from "../core";
import type { Playlist, PlTrack } from "../core";
import type { PlaylistRead, PlaylistSource, Recognised } from "./types";

const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"]);
const LIST = /^[A-Za-z0-9_-]{2,64}$/;
const VIDEO = /^[A-Za-z0-9_-]{11}$/;
/** a playlist YouTube makes for a user alone: mixes (RD…), Liked videos, Liked music, Watch later */
const personal = (list: string) => list.startsWith("RD") || list === "LL" || list === "LM" || list === "WL";

const canonical = (list: string) => `https://www.youtube.com/playlist?list=${list}`;
export const watchUrl = (video: string) => `https://www.youtube.com/watch?v=${video}`;

/** the URL of a link of YouTube's own hosts (any path), else null */
function ytUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  return HOSTS.has(u.hostname.toLowerCase()) ? u : null;
}
/** is this a link on one of YouTube's hosts (whatever it points at)? */
export const isYoutubeLink = (raw: string): boolean => ytUrl(raw) !== null;

/** `list=` of a playlist link (/playlist?list=…, /watch?v=…&list=…, youtu.be/…?list=…), else null */
function listOf(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, "");
  if (host !== "youtu.be" && path !== "/playlist" && path !== "/watch") return null;
  const list = u.searchParams.get("list");
  return list && LIST.test(list) ? list : null;
}

function recognise(raw: string): Recognised | null {
  const u = ytUrl(raw);
  const list = u && listOf(u);
  if (!list) return null;
  if (personal(list)) throw core.appError("yt_list_unsupported", "DJ HQ reads playlists someone made; mixes, Liked videos and Watch later can't be read");
  return { key: "youtube:" + list, url: canonical(list) };
}

/** only a video link (https://www.youtube.com/watch?v=<11 characters>) or a canonical playlist link */
function linkOk(raw: string): boolean {
  return /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/.test(raw)
    || /^https:\/\/www\.youtube\.com\/playlist\?list=[A-Za-z0-9_-]{2,64}$/.test(raw);
}

// ---------------- titles ----------------

/** a YouTube title without the marks that say what kind of upload it is: "(Official Video)", "[Lyrics]", a trailing
 *  "| Official …". The existing clean-up (core.cleanTitle) comes after it. */
export function ytTitle(title: string): string {
  return String(title || "")
    .replace(/\s*[\[(]\s*(?:official\s+(?:music\s+)?video|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics|visuali[sz]er|audio|hd|hq|4k)\s*[\])]/gi, "")
    .replace(/\s*\|\s*official\b.*$/i, "")
    .trim();
}

/** the channel name as the artist: " - Topic" and a trailing "VEVO" off; `topic`: the channel is an artist's auto-made one */
export function ytChannel(name: string): { user: string; topic: boolean } {
  const n = String(name || "").trim();
  const topic = /\s-\s*Topic$/i.test(n);
  const user = n.replace(/\s-\s*Topic$/i, "").replace(/\s*VEVO$/i, "").trim();
  return { user: user || n, topic };
}

// ---------------- the network ----------------

let timeoutMs = 30000;
/** tests: how long one request of a read may take, headers and body together */
export function setTimeoutMs(ms: number | null): void { timeoutMs = ms && ms > 0 ? ms : 30000; }
let netFetch: (input: any, init?: any) => Promise<any> = (input, init) => (globalThis as any).fetch(input, init);
/** tests: what the client's requests go through (the default is the global fetch) */
export function setFetch(f: ((input: any, init?: any) => Promise<any>) | null): void {
  netFetch = f || ((input, init) => (globalThis as any).fetch(input, init));
}

/** what the library needs of YouTube's client: a playlist page with its continuations */
export interface YtPage {
  info?: { title?: string };
  items?: any[];
  memo?: { get(type: string): any[] | undefined };
  has_continuation?: boolean;
  getContinuation(): Promise<YtPage>;
}
export interface YtClient { getPlaylist(id: string): Promise<YtPage>; }
type ClientFactory = (fetch: (input: any, init?: any) => Promise<any>) => Promise<YtClient>;

/** the library is ESM only and loaded when it is first needed (a real dynamic import: TypeScript would turn a plain one into require) */
const importEsm = new Function("s", "return import(s)") as (s: string) => Promise<any>;
/** the node kinds that make a row of a playlist */
const ROW_KINDS = new Set(["PlaylistVideo", "LockupView", "ReelItem", "ShortsLockupView"]);
/** rows the parser could not make of what YouTube sent (it drops them and goes on): a read that lost one is no complete list */
let rowsLost = 0;
const realClient: ClientFactory = async (fetch) => {
  const mod = await importEsm("youtubei.js");
  // the parser tells (and logs) what it can't read: only a lost row matters here
  mod.Parser?.setParserErrorHandler?.((e: any) => { if (ROW_KINDS.has(String(e?.classname)) && (e.error_type === "parse" || e.error_type === "typecheck")) rowsLost++; });
  const Innertube = mod.Innertube || mod.default?.Innertube || mod.default;
  return Innertube.create({ fetch, generate_session_locally: true, retrieve_player: false, enable_session_cache: false, lang: "en" });
};
let makeClient: ClientFactory = realClient;
/** tests: a client of their own (no network at all) */
export function setClientFactory(f: ClientFactory | null): void { makeClient = f || realClient; }

const text = (v: any): string => v == null ? "" : typeof v === "string" ? v : typeof v.text === "string" ? v.text : typeof v.toString === "function" && v.toString !== Object.prototype.toString ? String(v.toString()) : "";

// ---------------- reading ----------------

const MAX_PAGES = 400;

/** what one item of a playlist page comes to, whatever node the parser made of it (a PlaylistVideo, a LockupView,
 *  a ReelItem, a ShortsLockupView) */
interface YtItem { video: string; title: string; author: string; seconds: number; playable: boolean; }
function ytItem(it: any): YtItem {
  const parts = it?.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts;
  return {
    video: String(it?.id ?? it?.content_id ?? it?.on_tap_endpoint?.payload?.videoId ?? ""),
    title: text(it?.title) || text(it?.metadata?.title) || text(it?.overlay_metadata?.primary_text),
    author: text(it?.author?.name) || text(Array.isArray(parts) ? parts[0]?.text : null),
    seconds: Math.max(0, Math.floor(Number(it?.duration?.seconds) || 0)),
    playable: it?.is_playable !== false,   // a node with no such field (a lockup) is shown, so it plays
  };
}

/** The rows of one page in the playlist's own order, and how many of its nodes were no row at all. The parser's `items`
 *  lists its node kinds one after the other (classic rows, then lockups …), so the order is taken from the list node
 *  the rows sit in; a client without such nodes (a test's) gives its items as they are. A node that is neither a row
 *  nor a continuation (a kind the parser doesn't know) is counted: it may have been a track. */
function pageRows(page: YtPage): { rows: any[]; skipped: number } {
  const items = Array.isArray(page.items) ? page.items : [];
  const lists: any[][] = [
    ...(page.memo?.get("PlaylistVideoList") || []).map((n: any) => n.videos),
    ...(page.memo?.get("AppendContinuationItemsAction") || []).map((n: any) => n.contents)].filter(Array.isArray);
  if (!lists.length) return { rows: items, skipped: 0 };
  const want = new Set(items), rows: any[] = [];
  let skipped = 0;
  for (const n of lists.flat()) {
    if (want.has(n)) { rows.push(n); want.delete(n); }
    // (a lockup of a playlist or a channel is a known node that is no track; the parser leaves it out of `items`)
    else if (!/^(ContinuationItem(View)?|LockupView)$/.test(String(n?.type)) && n?.style !== "PLAYLIST_VIDEO_RENDERER_STYLE_RECOMMENDED_VIDEO") skipped++;
  }
  rows.push(...want);   // rows the list nodes don't hold (none known) go last
  return { rows, skipped };
}

async function read(rawUrl: string, prev: Playlist | null): Promise<PlaylistRead> {
  const rec = recognise(rawUrl);
  if (!rec) throw core.appError("url_not_full", "please give a full YouTube playlist link");
  const list = rec.key.slice("youtube:".length);
  // a request that failed (no connection, no answer in time) is told apart from an answer that can't be read
  let netError: unknown = null;
  // one deadline per request that runs until the body is read too (the client reads it after the headers came);
  // the requests are one after the other, so the next one (or the end of the read) ends the last one's
  let timer: ReturnType<typeof setTimeout> | null = null;
  const endDeadline = () => { if (timer) clearTimeout(timer); timer = null; };
  const fetch = async (input: any, init?: any) => {
    endDeadline();
    const ctl = new AbortController();
    timer = setTimeout(() => { netError = netError || new Error("no answer in time"); ctl.abort(); }, timeoutMs);
    const caller: AbortSignal | undefined = init?.signal;
    if (caller) { if (caller.aborted) ctl.abort(); else caller.addEventListener("abort", () => ctl.abort(), { once: true }); }
    try { return await netFetch(input, { ...(init || {}), signal: ctl.signal }); }
    catch (e) { netError = netError || e; throw e; }
  };
  const offline = () => core.appError("yt_offline", String((netError as any)?.message || netError), { error: String((netError as any)?.cause?.code || (netError as any)?.message || netError) });
  const items: any[] = [];
  let title = "", skipped = 0;
  rowsLost = 0;
  try {
    const client = await makeClient(fetch);
    let page = await client.getPlaylist(list);
    title = text(page.info?.title);
    for (let n = 0; ; n++) {
      const got = pageRows(page);
      items.push(...got.rows);
      skipped += got.skipped;
      if (!page.has_continuation || n >= MAX_PAGES) break;
      page = await page.getContinuation();
    }
  } catch (e: any) {
    endDeadline();
    if (e?.code && /^yt_/.test(String(e.code))) throw e;
    if (netError) throw offline();
    if (/does not exist|not exist|not found|unavailable|private|no longer|couldn.t find/i.test(String(e?.message || e))) throw core.appError("yt_not_found", "YouTube doesn't show this playlist to everyone");
    throw core.appError("yt_unreadable", "YouTube answered in a way DJ HQ can't read: " + String(e?.message || e));
  }
  endDeadline();
  // a playlist read with a row missing would replace the list and take the file assigned to that row with it: not read at all
  if (rowsLost || skipped) throw core.appError("yt_unreadable", `YouTube answered in a way DJ HQ can't read: ${rowsLost + skipped} rows`);
  if (!title && !items.length) throw core.appError("yt_not_found", "YouTube doesn't show this playlist to everyone");

  const prevRows = new Map<string, PlTrack>();
  for (const p of prev?.tracks || []) prevRows.set(p.id, p);
  const now = Date.now();
  const tracks: PlTrack[] = [], seen = new Set<string>(), ids: string[] = [];
  let unreadable = 0;
  for (const it of items) {
    const { video, title: name, author, seconds, playable } = ytItem(it);
    if (!VIDEO.test(video)) { unreadable++; continue; }   // a node that isn't a video (a "show more" card)
    const id = "youtube:" + video;
    if (seen.has(id)) continue;   // one row per video: its first place
    seen.add(id);
    ids.push(id);
    const old = prevRows.get(id);
    if (!playable) {   // private, deleted or blocked: counted, and the row it had stays
      unreadable++;
      if (old) tracks.push(old);
      continue;
    }
    const ch = ytChannel(author);
    const dur = seconds;
    tracks.push({
      id, title: name, user: ch.user, pub_artist: ch.topic ? ch.user : null, dur, url: watchUrl(video),
      art: `https://i.ytimg.com/vi/${video}/mqdefault.jpg`, added: !prev ? 0 : old ? old.added || 0 : now,
    });
  }
  return { playlist: { title: title || "Playlist", url: rec.url, tracks }, unreadable, ids };
}

export const youtube: PlaylistSource = { id: "youtube", recognise, linkOk, read };
