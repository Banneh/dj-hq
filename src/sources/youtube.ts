/** YouTube as a playlist source: public playlists by link, read without any key through the npm package
 *  youtubei.js (the official API needs a key an open source app may not embed). Read only: the playlist stays on this
 *  computer (never in sync documents or configuration files). The network is touched in one place, the fetch the
 *  client gets, which tests replace (`setFetch`). A read takes its rows from YouTube's raw answers, never from the
 *  library's parser, so nothing depends on which nodes the parser knows. */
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
/** tests (and the hand-run probe): what the client's requests go through (the default is the global fetch) */
export function setFetch(f: ((input: any, init?: any) => Promise<any>) | null): void {
  netFetch = f || ((input, init) => (globalThis as any).fetch(input, init));
}

/** what the read needs of YouTube's client: one request to an endpoint, answered with its raw JSON */
interface YtClient { actions: { execute(endpoint: string, args: Record<string, unknown>): Promise<{ data?: any }> }; }

/** the library is ESM only and loaded when it is first needed (a real dynamic import: TypeScript would turn a plain one into require) */
const importEsm = new Function("s", "return import(s)") as (s: string) => Promise<any>;
async function makeClient(fetch: (input: any, init?: any) => Promise<any>): Promise<YtClient> {
  const mod = await importEsm("youtubei.js");
  const Innertube = mod.Innertube || mod.default?.Innertube || mod.default;
  return Innertube.create({ fetch, generate_session_locally: true, retrieve_player: false, enable_session_cache: false, lang: "en" });
}

// ---------------- reading the raw answers ----------------

const MAX_PAGES = 400;
/** `params` of a playlist's first page that make YouTube list every entry, hidden (unavailable) videos too */
const SHOW_UNAVAILABLE = "wgYCCAA=";

const isObj = (v: any): boolean => !!v && typeof v === "object" && !Array.isArray(v);
const unreadablePage = (n: number, why: string) => core.appError("yt_unreadable", `YouTube answered in a way DJ HQ can't read: page ${n}: ${why}`);
/** the text of a raw text node: a string, `{content}`, `{simpleText}` or `{runs: [{text}]}` */
function rawText(v: any): string {
  if (typeof v === "string") return v;
  if (!isObj(v)) return "";
  if (typeof v.content === "string") return v.content;
  if (typeof v.simpleText === "string") return v.simpleText;
  if (Array.isArray(v.runs)) return v.runs.map((r: any) => (typeof r?.text === "string" ? r.text : "")).join("");
  return "";
}
const hasKey = (v: any, keys: Set<string>): boolean => Array.isArray(v) ? v.some((x) => hasKey(x, keys))
  : isObj(v) && Object.entries(v).some(([k, x]) => keys.has(k) || hasKey(x, keys));

/** the entries of a playlist's list: rows (a video lockup of today's layout, a classic row of the older one, a Short in
 *  either of its two forms) and the continuation that ends a page when there is more */
const ROW_KEYS = ["lockupViewModel", "playlistVideoRenderer", "reelItemRenderer", "shortsLockupViewModel"];
const MORE_KEYS = ["continuationItemViewModel", "continuationItemRenderer"];
/** raw keys that say a part of a list holds a video or more to read: a playlist with any of them is no empty one */
const VIDEO_KEYS = new Set([...ROW_KEYS, ...MORE_KEYS, "videoId", "contentId", "videoRenderer", "gridVideoRenderer"]);
/** the lockups that are known to be no video: no track, counted as unreadable. A lockup of any other type, or of none,
 *  fails the read. */
const OTHER_LOCKUPS = new Set(["LOCKUP_CONTENT_TYPE_PLAYLIST", "LOCKUP_CONTENT_TYPE_CHANNEL", "LOCKUP_CONTENT_TYPE_ALBUM", "LOCKUP_CONTENT_TYPE_PODCAST"]);

/** "3:47", "1:02:03" in seconds, else null */
function clock(s: string): number | null {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})\s*$/.exec(s);
  return m ? (Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3]) : null;
}

/** what one entry of a list comes to: a video row, a known entry that is no track (a lockup of a playlist or a channel,
 *  a recommended video), or the continuation to the next page */
type Entry =
  | { kind: "row"; video: string; title: string; author: string; seconds: number; playable: boolean }
  | { kind: "other" }
  | { kind: "more"; token: string };

/** every `continuationCommand.token` inside a continuation entry */
function tokens(v: any, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) tokens(x, out);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) {
    if (k === "continuationCommand" && isObj(x) && typeof (x as any).token === "string" && (x as any).token) out.add((x as any).token);
    tokens(x, out);
  }
  return out;
}

function entryOf(e: any, fail: (why: string) => Error): Entry {
  const known = isObj(e) ? Object.keys(e).filter((k) => ROW_KEYS.includes(k) || MORE_KEYS.includes(k)) : [];
  if (known.length !== 1 || !isObj(e[known[0]])) throw fail(`unknown entry ${isObj(e) ? Object.keys(e)[0] ?? "{}" : String(e)}`);
  const key = known[0], x = e[key];
  if (MORE_KEYS.includes(key)) {
    const t = [...tokens(x)];
    if (t.length !== 1) throw fail("a continuation without one token");
    return { kind: "more", token: t[0] };
  }
  if (key === "lockupViewModel") {
    if (OTHER_LOCKUPS.has(x.contentType)) return { kind: "other" };   // a playlist, a channel …
    if (x.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") throw fail(`a lockup of an unknown type ${String(x.contentType ?? "(none)")}`);
    const video = String(x.contentId ?? "");
    if (!VIDEO.test(video)) throw fail("a video row without its id");
    const meta = isObj(x.metadata?.lockupMetadataViewModel) ? x.metadata.lockupMetadataViewModel : {};
    const rows = meta.metadata?.contentMetadataViewModel?.metadataRows;
    const firstRow = Array.isArray(rows) && Array.isArray(rows[0]?.metadataParts) ? rows[0].metadataParts : [];
    const title = rawText(meta.title).trim();
    if (!title) {
      // a private or deleted video: no title, no length, and "No views" where the channel would be
      if (firstRow.map((p: any) => rawText(p?.text)).join(" ").trim() === "No views") return { kind: "row", video, title: "", author: "", seconds: 0, playable: false };
      throw fail("a video row without its title");
    }
    let seconds = 0;
    const overlays = x.contentImage?.thumbnailViewModel?.overlays;
    for (const o of Array.isArray(overlays) ? overlays : []) {
      const badges = o?.thumbnailBottomOverlayViewModel?.badges;
      for (const b of Array.isArray(badges) ? badges : []) {
        const s = clock(rawText(b?.thumbnailBadgeViewModel?.text));
        if (s !== null && !seconds) seconds = s;
      }
    }
    return { kind: "row", video, title, author: rawText(firstRow[0]?.text).trim(), seconds, playable: true };
  }
  // a Short: no channel and no length in the row
  if (key === "reelItemRenderer" || key === "shortsLockupViewModel") {
    const video = String(key === "reelItemRenderer" ? x.videoId ?? ""
      : x.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ?? /^shorts-shelf-item-(.+)$/.exec(String(x.entityId ?? ""))?.[1] ?? "");
    if (!VIDEO.test(video)) throw fail("a video row without its id");
    const title = rawText(key === "reelItemRenderer" ? x.headline : x.overlayMetadata?.primaryText).trim();
    if (!title) throw fail("a video row without its title");
    return { kind: "row", video, title, author: "", seconds: 0, playable: true };
  }
  // the classic row of the older layout
  if (x.style === "PLAYLIST_VIDEO_RENDERER_STYLE_RECOMMENDED_VIDEO") return { kind: "other" };
  const video = String(x.videoId ?? "");
  if (!VIDEO.test(video)) throw fail("a video row without its id");
  if (x.isPlayable === false) return { kind: "row", video, title: "", author: "", seconds: 0, playable: false };
  const title = rawText(x.title).trim();
  if (!title) throw fail("a video row without its title");
  return { kind: "row", video, title, author: rawText(x.shortBylineText).trim(),
    seconds: Math.max(0, Math.floor(Number(x.lengthSeconds) || 0)), playable: true };
}

/** the entries of page 1: the one list of the playlist's tab (today: the item section's own entries; the older layout:
 *  a `playlistVideoListRenderer` in it). The section list's own continuation ends the section list, also when every row
 *  is listed: it is no page of rows and not followed. */
function firstEntries(data: any, fail: (why: string) => Error): any[] {
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const shown = Array.isArray(tabs) ? tabs.filter((t: any) => isObj(t?.tabRenderer?.content)) : [];
  if (shown.length !== 1) throw fail("no list");
  const sections = shown[0].tabRenderer.content.sectionListRenderer?.contents;
  if (!Array.isArray(sections)) throw fail("no list");
  const lists: any[][] = [];
  for (const s of sections) {
    if (isObj(s) && isObj(s.itemSectionRenderer)) {
      if (!Array.isArray(s.itemSectionRenderer.contents)) throw fail("no list");
      lists.push(s.itemSectionRenderer.contents);
    } else if (!(isObj(s) && MORE_KEYS.some((k) => isObj(s[k])))) throw fail(`unknown section ${isObj(s) ? Object.keys(s)[0] ?? "{}" : String(s)}`);
  }
  if (lists.length !== 1) throw fail(lists.length ? "more than one list" : "no list");
  const list = lists[0];
  const old = list.filter((x: any) => isObj(x) && "playlistVideoListRenderer" in x);
  if (!old.length) return list;
  if (list.length !== 1 || !Array.isArray(old[0].playlistVideoListRenderer?.contents)) throw fail("no list");
  return old[0].playlistVideoListRenderer.contents;
}

/** the entries of a later page: its one append (or reload) action */
function nextEntries(data: any, fail: (why: string) => Error): any[] {
  const acts = (Array.isArray(data?.onResponseReceivedActions) ? data.onResponseReceivedActions : [])
    .filter((x: any) => isObj(x?.appendContinuationItemsAction) || isObj(x?.reloadContinuationItemsCommand));
  if (acts.length !== 1) throw fail("no list");
  const items = (acts[0].appendContinuationItemsAction || acts[0].reloadContinuationItemsCommand).continuationItems;
  if (!Array.isArray(items)) throw fail("no list");
  return items;
}

const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
/** the number of videos the playlist states ("62 videos", "1,560 videos", "No videos"; a playlist of a podcast says
 *  "87 episodes"), read only from the count fields: the header's metadata rows (the older header's video count and
 *  stats) and the side bar's stats, never a title. The largest one when more than one is stated, else null. */
function statedTotal(data: any): number | null {
  let total: number | null = null;
  const take = (v: any) => {
    const s = rawText(v);
    const m = /^\s*(\d[\d,.\u00a0\u202f ]*)\s+(?:videos?|episodes?)\s*$/i.exec(s);
    const n = m ? Number(m[1].replace(/[^\d]/g, "")) : /^\s*no (?:videos|episodes)\s*$/i.test(s) ? 0 : null;
    if (n !== null && Number.isFinite(n) && (total === null || n > total)) total = n;
  };
  const head = data?.header;
  for (const row of arr(head?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata?.contentMetadataViewModel?.metadataRows))
    for (const part of arr(row?.metadataParts)) take(part?.text);
  take(head?.playlistHeaderRenderer?.numVideosText);
  for (const st of arr(head?.playlistHeaderRenderer?.stats)) take(st);
  for (const it of arr(data?.sidebar?.playlistSidebarRenderer?.items))
    for (const st of arr(it?.playlistSidebarPrimaryInfoRenderer?.stats)) take(st);
  return total;
}

/** An empty playlist says so itself: a stated zero, nothing of a video or of a continuation in its list (the section
 *  list's own trailing continuation aside), and no notice that videos are hidden. */
function emptyPlaylist(data: any, total: number | null): boolean {
  if (total !== 0) return false;
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const sections = Array.isArray(tabs) && tabs.length === 1 ? tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents : null;
  const inner = Array.isArray(sections) ? sections.filter((s: any) => !(isObj(s) && MORE_KEYS.some((k) => k in s))) : data?.contents;
  if (hasKey(inner, VIDEO_KEYS)) return false;
  let hidden = false;
  const walk = (v: any) => {
    if (typeof v === "string") { if (/\bhidden\b|\bunavailable\b/i.test(v)) hidden = true; }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) { if (Array.isArray(v.runs)) walk(rawText(v)); Object.values(v).forEach(walk); }
  };
  walk([data?.contents, data?.alerts]);
  return !hidden;
}

/** an answer for a playlist YouTube doesn't have (or doesn't show): no contents and an error alert */
function notShown(data: any): boolean {
  return isObj(data) && !data.contents && Array.isArray(data.alerts)
    && data.alerts.some((a: any) => String(a?.alertRenderer?.type || a?.alertWithButtonRenderer?.type) === "ERROR");
}
const notFound = () => core.appError("yt_not_found", "YouTube doesn't show this playlist to everyone");

function playlistTitle(data: any): string {
  return rawText(data?.metadata?.playlistMetadataRenderer?.title) || rawText(data?.header?.pageHeaderRenderer?.pageTitle)
    || rawText(data?.microformat?.microformatDataRenderer?.title) || "";
}

async function read(rawUrl: string, prev: Playlist | null): Promise<PlaylistRead> {
  const rec = recognise(rawUrl);
  if (!rec) throw core.appError("url_not_full", "please give a full YouTube playlist link");
  const list = rec.key.slice("youtube:".length);
  // everything below belongs to this read alone: two reads at the same time share nothing
  // a request that failed (no connection, no answer in time) is told apart from an answer that can't be read
  let netError: unknown = null;
  // one deadline per request, headers and body together: the body is read here, so a connection that stalls or drops
  // half way through an answer is a failed request too, never an answer that can't be read
  const fetch = async (input: any, init?: any) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => { netError = netError || new Error("no answer in time"); ctl.abort(); }, timeoutMs);
    const caller: AbortSignal | undefined = init?.signal;
    if (caller) { if (caller.aborted) ctl.abort(); else caller.addEventListener("abort", () => ctl.abort(), { once: true }); }
    try {
      const res = await netFetch(input, { ...(init || {}), signal: ctl.signal });
      const body = await res.arrayBuffer();
      return new Response([101, 204, 205, 304].includes(res.status) ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) { netError = netError || e; throw e; }
    finally { clearTimeout(timer); }
  };
  const offline = () => core.appError("yt_offline", String((netError as any)?.message || netError), { error: String((netError as any)?.cause?.code || (netError as any)?.message || netError) });

  const entries: Entry[] = [];
  let title = "", empty = false;
  try {
    const client = await makeClient(fetch);
    const browse = async (args: Record<string, unknown>) => (await client.actions.execute("/browse", args))?.data;
    const first = await browse({ browseId: "VL" + list, params: SHOW_UNAVAILABLE });
    if (notShown(first)) throw notFound();
    if (!isObj(first)) throw unreadablePage(1, "answer missing");
    title = playlistTitle(first);
    const total = statedTotal(first);
    if (emptyPlaylist(first, total)) empty = true;
    else {
      const seenTokens = new Set<string>();
      let rowsListed = 0;
      let data = first;
      for (let n = 1; ; n++) {
        const fail = (why: string) => unreadablePage(n, why);
        if (!isObj(data)) throw fail("answer missing");
        const raw = n === 1 ? firstEntries(data, fail) : nextEntries(data, fail);
        let token: string | null = null, rowsHere = 0;
        raw.forEach((e: any, i: number) => {
          const x = entryOf(e, fail);
          if (x.kind === "more") {
            if (i !== raw.length - 1) throw fail("a continuation before the end of the list");
            token = x.token;
          } else {
            rowsHere++;
            entries.push(x);
          }
        });
        rowsListed += rowsHere;
        // a page with nothing on it is no end of a list: only an empty playlist (above) lists no rows
        if (!rowsHere && token === null) throw fail("no rows");
        if (token === null) {
          if (total !== null && rowsListed < total) throw fail(`${rowsListed} of ${total} rows`);
          if (!rowsListed) throw fail("no rows");
          break;
        }
        if (seenTokens.has(token)) throw fail("a continuation seen before");
        seenTokens.add(token);
        // a list cut at the page limit is no complete list
        if (n >= MAX_PAGES) throw fail("too many pages");
        data = await browse({ continuation: token });
      }
    }
  } catch (e: any) {
    if (e?.code && /^yt_/.test(String(e.code))) throw e;
    if (netError) throw offline();
    // an answer that wasn't 2xx: the client throws with the body as `info`
    let body: any = null;
    try { body = typeof e?.info === "string" ? JSON.parse(e.info) : e?.info; } catch { /* not JSON */ }
    if (notShown(body) || /does not exist|not exist|not found|no longer|couldn.t find/i.test(String(e?.message || e))) throw notFound();
    throw core.appError("yt_unreadable", "YouTube answered in a way DJ HQ can't read: " + String(e?.message || e));
  }
  if (!title && !entries.length && !empty) throw notFound();

  const prevRows = new Map<string, PlTrack>();
  for (const p of prev?.tracks || []) prevRows.set(p.id, p);
  const now = Date.now();
  const tracks: PlTrack[] = [], seen = new Set<string>(), ids: string[] = [];
  let unreadable = 0;
  for (const it of entries) {
    if (it.kind !== "row") { unreadable++; continue; }   // a lockup of a playlist or a channel: no track
    const id = "youtube:" + it.video;
    if (seen.has(id)) continue;   // one row per video: its first place
    seen.add(id);
    ids.push(id);
    const old = prevRows.get(id);
    if (!it.playable) {   // private or deleted: counted, and the row it had stays
      unreadable++;
      if (old) tracks.push(old);
      continue;
    }
    const ch = ytChannel(it.author);
    tracks.push({
      id, title: it.title, user: ch.user, pub_artist: ch.topic ? ch.user : null, dur: it.seconds, url: watchUrl(it.video),
      art: `https://i.ytimg.com/vi/${it.video}/mqdefault.jpg`, added: !prev ? 0 : old ? old.added || 0 : now,
    });
  }
  return { playlist: { title: title || "Playlist", url: rec.url, tracks }, unreadable, ids };
}

export const youtube: PlaylistSource = { id: "youtube", recognise, linkOk, read };
