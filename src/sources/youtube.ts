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
  /** every video node the parser found on the page, wherever it sits */
  videos?: any[];
  memo?: { get(type: string): any[] | undefined };
  /** the parser's result of the answer (`on_response_received_actions` on a continuation) */
  page?: any;
  has_continuation?: boolean;
  getContinuation(): Promise<YtPage>;
}
export interface YtClient { getPlaylist(id: string): Promise<YtPage>; }
type ClientFactory = (fetch: (input: any, init?: any) => Promise<any>) => Promise<YtClient>;

/** the library is ESM only and loaded when it is first needed (a real dynamic import: TypeScript would turn a plain one into require) */
const importEsm = new Function("s", "return import(s)") as (s: string) => Promise<any>;
const realClient: ClientFactory = async (fetch) => {
  const mod = await importEsm("youtubei.js");
  // the parser would log what it can't read; a page is proven complete against its raw answer instead (pageRows)
  mod.Parser?.setParserErrorHandler?.(() => {});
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

/** the raw keys an entry of a playlist's list may have, and the node kind the parser makes of each */
const ENTRY_KINDS: Record<string, string> = {
  playlistVideoRenderer: "PlaylistVideo", lockupViewModel: "LockupView", reelItemRenderer: "ReelItem",
  shortsLockupViewModel: "ShortsLockupView", continuationItemRenderer: "ContinuationItem", continuationItemViewModel: "ContinuationItemView",
};
const isObj = (v: any): boolean => !!v && typeof v === "object" && !Array.isArray(v);
const unreadablePage = (n: number, why: string) => core.appError("yt_unreadable", `YouTube answered in a way DJ HQ can't read: page ${n}: ${why}`);

/** every `playlistVideoListRenderer` in a raw answer (not looked into: a list holds no other list) */
function rawLists(v: any, out: any[] = []): any[] {
  if (Array.isArray(v)) for (const x of v) rawLists(x, out);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (k === "playlistVideoListRenderer") out.push(x); else rawLists(x, out); }
  return out;
}
const hasKey = (v: any, key: string | Set<string>): boolean => Array.isArray(v) ? v.some((x) => hasKey(x, key))
  : isObj(v) && Object.entries(v).some(([k, x]) => (typeof key === "string" ? k === key : key.has(k)) || hasKey(x, key));
/** raw keys that say a part of an answer holds a video or more to read: a page with any of them is no empty playlist */
const TRACK_KEYS = new Set(["videoId", "contentId", "continuationCommand", "nextContinuationData", ...Object.keys(ENTRY_KINDS)]);

/** The rows of one page in the playlist's own order. The parser drops an entry it can't make a node of and goes on,
 *  and its `items` lists its node kinds one after the other (classic rows, then lockups …), so a page is proven
 *  complete against its raw answer (`raw`, captured in the read's own fetch): one list container, every entry of it a
 *  known kind, parsed, in its place; the rows are the container's entries that are rows, in the container's order.
 *  Anything else fails the read. A stand-in client (a test's, `raw` undefined) gives its items as they are. */
function pageRows(page: YtPage, raw: any, first: boolean, n: number): any[] {
  const items = Array.isArray(page.items) ? page.items : [];
  if (raw === undefined) return items;
  const fail = (why: string) => unreadablePage(n, why);
  if (!isObj(raw)) throw fail("answer missing");
  // the containers: pairs of the raw entries and the parser's nodes of them
  const pairs: [any[], any[]][] = [];
  if (first) {
    const lists = rawLists(raw.contents);
    const parsed = page.memo?.get("PlaylistVideoList") || [];
    if (lists.length === 1 && parsed.length === 1 && Array.isArray(lists[0]?.contents) && Array.isArray(parsed[0]?.videos))
      pairs.push([lists[0].contents, parsed[0].videos]);
    // an empty playlist says so: a message and nothing of a video anywhere, raw or parsed (a notice beside videos in
    // another layout is no empty playlist: the read fails below)
    else if (lists.length === 0 && hasKey(raw.contents, "messageRenderer")
      && !hasKey([raw.contents, raw.onResponseReceivedActions], TRACK_KEYS)
      && !items.length && !(Array.isArray(page.videos) && page.videos.length) && !page.has_continuation) return [];
    else throw fail("no list");
  } else {
    const KINDS = ["reloadContinuationItemsCommand", "AppendContinuationItemsAction"];
    const acts = (Array.isArray(raw.onResponseReceivedActions) ? raw.onResponseReceivedActions : [])
      .filter((x: any) => isObj(x) && (isObj(x.reloadContinuationItemsCommand) || isObj(x.appendContinuationItemsAction)))
      .map((x: any) => x.reloadContinuationItemsCommand || x.appendContinuationItemsAction);   // the parser's order of the two
    const parsed = (Array.isArray(page.page?.on_response_received_actions) ? page.page.on_response_received_actions : [])
      .filter((x: any) => KINDS.includes(String(x?.type)));
    if (!acts.length || acts.length !== parsed.length) throw fail("no list");
    acts.forEach((x: any, i: number) => {
      if (!Array.isArray(x.continuationItems) || !Array.isArray(parsed[i]?.contents)) throw fail("no list");
      pairs.push([x.continuationItems, parsed[i].contents]);
    });
  }
  const want = new Set(items), rows: any[] = [];
  for (const [entries, nodes] of pairs) {
    const kinds = entries.map((e: any) => {
      const key = isObj(e) ? Object.keys(e)[0] ?? "" : String(e);   // the parser takes an entry's first key
      if (!Object.prototype.hasOwnProperty.call(ENTRY_KINDS, key)) throw fail(`unknown node ${key}`);
      return ENTRY_KINDS[key];
    });
    if (kinds.length !== nodes.length) throw fail("lost row");
    nodes.forEach((node: any, i: number) => {
      if (String(node?.type) !== kinds[i]) throw fail("lost row");
      if (want.has(node)) rows.push(node);
      // known nodes that are no track: a continuation, a lockup of a playlist or a channel, a recommended video
      else if (!/^(ContinuationItem(View)?|LockupView)$/.test(kinds[i])
        && !(kinds[i] === "PlaylistVideo" && node?.style === "PLAYLIST_VIDEO_RENDERER_STYLE_RECOMMENDED_VIDEO")) throw fail("lost row");
    });
  }
  return rows;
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
  // the raw body of every page's answer, in the order of the requests: what each page is proven complete against
  const raws: Promise<any>[] = [];
  const isBrowse = (input: any) => {
    try { return new URL(String(typeof input === "string" ? input : input?.url)).pathname.endsWith("/youtubei/v1/browse"); }
    catch { return false; }
  };
  const fetch = async (input: any, init?: any) => {
    endDeadline();
    const ctl = new AbortController();
    timer = setTimeout(() => { netError = netError || new Error("no answer in time"); ctl.abort(); }, timeoutMs);
    const caller: AbortSignal | undefined = init?.signal;
    if (caller) { if (caller.aborted) ctl.abort(); else caller.addEventListener("abort", () => ctl.abort(), { once: true }); }
    let res: any;
    try { res = await netFetch(input, { ...(init || {}), signal: ctl.signal }); }
    catch (e) { netError = netError || e; throw e; }
    if (isBrowse(input)) raws.push(typeof res?.clone === "function" ? res.clone().json().catch(() => null) : Promise.resolve(null));
    return res;
  };
  const offline = () => core.appError("yt_offline", String((netError as any)?.message || netError), { error: String((netError as any)?.cause?.code || (netError as any)?.message || netError) });
  const items: any[] = [];
  let title = "";
  // a stand-in client (a test's) has no raw answers: its pages are taken as they are
  const real = makeClient === realClient;
  try {
    const client = await makeClient(fetch);
    // each page is exactly one answer of its own
    const answer = async (n: number, k: number) => {
      if (!real) return undefined;
      if (raws.length !== k + 1) throw unreadablePage(n, "answer missing");
      return raws[k];
    };
    if (real && raws.length !== 0) throw unreadablePage(1, "answer missing");
    let page = await client.getPlaylist(list);
    title = text(page.info?.title);
    let raw = await answer(1, 0);
    for (let n = 1; ; n++) {
      items.push(...pageRows(page, raw, n === 1, n));
      if (!page.has_continuation) break;
      // a list cut at the page limit is no complete list
      if (n >= MAX_PAGES) throw unreadablePage(n, "too many pages");
      const k = raws.length;
      page = await page.getContinuation();
      raw = await answer(n + 1, k);
    }
  } catch (e: any) {
    endDeadline();
    if (e?.code && /^yt_/.test(String(e.code))) throw e;
    if (netError) throw offline();
    if (/does not exist|not exist|not found|unavailable|private|no longer|couldn.t find/i.test(String(e?.message || e))) throw core.appError("yt_not_found", "YouTube doesn't show this playlist to everyone");
    throw core.appError("yt_unreadable", "YouTube answered in a way DJ HQ can't read: " + String(e?.message || e));
  }
  endDeadline();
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

export const youtube: PlaylistSource = { id: "youtube", recognise, isLink: isYoutubeLink, linkOk, read };
