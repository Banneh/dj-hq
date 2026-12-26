/** Checks for documents that come from outside the app and are not trusted: configuration files
 *  (config.ts) and sync documents from a cloud folder (syncdocs.ts). Moved here from config.ts
 *  unchanged, so both read the same rules: a key never climbs out of its folder, a link that a
 *  page puts into a click handler is a SoundCloud https link, every playlist track is rebuilt
 *  from checked fields. A failed check throws config_invalid with the field's place (`what`);
 *  sync re-throws it under its own code.
 *
 *  Also here: the share-link secrets of private SoundCloud links (isPrivateLink, scrubSecrets),
 *  which both an export and sync can leave out. */
import * as core from "./core";
import type { Playlist, PlTrack } from "./core";
import { idIn, sourceOfId } from "./trackid";

export const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
export const isStr = (v: any) => typeof v === "string";
export const isNum = (v: any) => typeof v === "number" && Number.isFinite(v);

/** a damaged or foreign document: `what` names the field */
export const invalid = (what: string) => core.appError("config_invalid", `this configuration file is damaged or not one DJ HQ wrote (${what})`, { what });

/** A library-relative key: "/"-separated, never absolute or climbing out of the folder. */
export function relKeyOk(k: unknown): boolean {
  if (typeof k !== "string" || !k || k.length > 4096 || k.includes("\0")) return false;
  if (/^[\/\\]/.test(k) || /^[A-Za-z]:/.test(k)) return false;
  return !k.split(/[\/\\]/).some((seg) => seg === "..");
}
/** a SoundCloud track id as a map key */
export const TID = /^\d{1,16}$/;

/** Per track of a library, as a configuration file stores it. */
export interface TrackRec {
  /** pinned file: a library-relative key, "" = forced "no file" */
  file?: string; by_hand?: true;
  override?: "have" | "missing";
  edit?: { artist: string; title: string; ok?: string; file?: string };
  na?: { sig: string; at: number };
  /** ms when a file for the track first turned up (0 = before tracking) */
  acquired?: number;
}

export function checkEdit(v: any, what: string) {
  if (!isObj(v) || !isStr(v.artist) || !isStr(v.title) || (v.ok !== undefined && !isStr(v.ok)) || (v.file !== undefined && !isStr(v.file))) throw invalid(what);
  return { artist: v.artist, title: v.title, ...(v.ok !== undefined ? { ok: v.ok } : {}), ...(v.file !== undefined ? { file: v.file } : {}) };
}
/** A SoundCloud track's link as DJ HQ stores it ("" when there is none). The pages put these
 *  links into click handlers, so nothing else gets in: no other scheme or site, no quote,
 *  space or control character. */
export const scLinkOk = (u: unknown) => u === "" || (isStr(u) && /^https:\/\/([a-z0-9-]+\.)*soundcloud\.com\/[^\s'"`<>\\]*$/i.test(u as string));
/** a link as the sync folder carries it: SoundCloud's own over https (a bare "soundcloud.com/…"
 *  or http:// made https), anything else "" (another computer's app must never be sent to fetch
 *  a link of another site, nor one on its own network) */
export function scLinkOut(u: unknown): string {
  let s = isStr(u) ? (u as string).trim() : "";
  if (!s) return "";
  if (/^(?:[a-z0-9-]+\.)*soundcloud\.com\//i.test(s)) s = "https://" + s;
  else if (/^http:\/\//i.test(s)) s = "https://" + s.slice(7);
  return scLinkOk(s) ? s : "";
}
/** a cover image: https, nothing that could end the attribute it sits in */
export const artOk = (u: unknown) => u === "" || (isStr(u) && /^https:\/\/[^\s'"`<>\\]*$/i.test(u as string));
export const strOrNull = (v: any) => v === null || isStr(v);
/** a SoundCloud track id as a document has it (a number; text that is a digit string passes too), as the code works on it */
const scIdIn = (v: unknown): string | null => { const id = idIn(v); return id !== null && sourceOfId(id) === "soundcloud" ? id : null; };
/** the link to an old upload (`was`) as it always was: a number only */
const scNumIn = (v: unknown): string | null => typeof v === "number" ? scIdIn(v) : null;
export function checkFound(v: any, what: string): core.Found {
  if (!isObj(v) || scIdIn(v.id) === null || !scLinkOk(v.url) || !isStr(v.title) || !isStr(v.user) || !isNum(v.dur)) throw invalid(what);
  return { id: scIdIn(v.id)!, url: v.url, title: v.title, user: v.user, dur: v.dur };
}
export function checkTrack(v: any, what: string): TrackRec {
  if (!isObj(v)) throw invalid(what);
  const r: TrackRec = {};
  if (v.file !== undefined) { if (!(v.file === "" || relKeyOk(v.file))) throw invalid(what + ".file"); r.file = v.file; }
  if (v.by_hand !== undefined) { if (typeof v.by_hand !== "boolean") throw invalid(what + ".by_hand"); if (v.by_hand) r.by_hand = true; }
  if (v.override !== undefined) { if (v.override !== "have" && v.override !== "missing") throw invalid(what + ".override"); r.override = v.override; }
  if (v.edit !== undefined) r.edit = checkEdit(v.edit, what + ".edit");
  if (v.na !== undefined) { if (!isObj(v.na) || !isStr(v.na.sig) || !isNum(v.na.at)) throw invalid(what + ".na"); r.na = { sig: v.na.sig, at: v.na.at }; }
  if (v.acquired !== undefined) { if (!isNum(v.acquired) || v.acquired < 0) throw invalid(what + ".acquired"); r.acquired = v.acquired; }
  return r;
}
export function checkPlaylist(v: any, what: string): Playlist | null {
  if (v === null || v === undefined) return null;
  if (!isObj(v) || !isStr(v.title) || !isStr(v.url) || !linkOk(v.url) || !Array.isArray(v.tracks) || v.tracks.length > 100000) throw invalid(what);
  // each track rebuilt from checked fields only: the views trust their types
  const tracks = v.tracks.map((t: any, i: number): PlTrack => {
    const w = `${what}.tracks[${i}]`;
    if (!isObj(t) || scIdIn(t.id) === null || !isStr(t.title) || !isStr(t.user) || !isNum(t.dur) || !scLinkOk(t.url)) throw invalid(w);
    if (t.art !== undefined && t.art !== null && !artOk(t.art)) throw invalid(w + ".art");
    if (t.pub_artist !== undefined && !strOrNull(t.pub_artist)) throw invalid(w + ".pub_artist");
    if (t.buy_url !== undefined && !strOrNull(t.buy_url)) throw invalid(w + ".buy_url");
    if (t.buy_title !== undefined && !strOrNull(t.buy_title)) throw invalid(w + ".buy_title");
    if (t.sc_dl !== undefined && typeof t.sc_dl !== "boolean") throw invalid(w + ".sc_dl");
    if (t.added !== undefined && !isNum(t.added)) throw invalid(w + ".added");
    if (t.dur_ms !== undefined && !isNum(t.dur_ms)) throw invalid(w + ".dur_ms");
    if (t.gone !== undefined && !isNum(t.gone)) throw invalid(w + ".gone");
    if (t.priv !== undefined && typeof t.priv !== "boolean") throw invalid(w + ".priv");
    if (t.desc_links !== undefined && !(Array.isArray(t.desc_links) && t.desc_links.length <= 1000
        && t.desc_links.every((x: any) => Array.isArray(x) && x.length === 3 && x.every(isStr)))) throw invalid(w + ".desc_links");
    if (t.was !== undefined && !(Array.isArray(t.was) && t.was.length <= 100 && t.was.every((x: any) => isObj(x) && scNumIn(x.id) !== null && isNum(x.at)
        && Array.isArray(x.names) && x.names.length <= 10 && x.names.every(isStr) && (x.free === undefined || typeof x.free === "boolean")))) throw invalid(w + ".was");
    const r: PlTrack = { id: scIdIn(t.id)!, title: t.title, user: t.user, pub_artist: t.pub_artist ?? null, dur: t.dur, url: t.url, art: t.art || "" };
    if (t.buy_url !== undefined) { r.buy_url = t.buy_url; r.buy_title = t.buy_title ?? null; }
    if (t.sc_dl !== undefined) r.sc_dl = t.sc_dl;
    if (t.desc_links !== undefined) r.desc_links = t.desc_links.map((x: string[]) => [x[0], x[1], x[2]] as [string, string, string]);
    if (t.added !== undefined) r.added = t.added;
    if (t.dur_ms !== undefined) r.dur_ms = t.dur_ms;
    if (t.gone !== undefined) r.gone = t.gone;
    if (t.priv !== undefined) r.priv = t.priv;
    if (t.was !== undefined) r.was = t.was.map((x: any) => ({ id: scNumIn(x.id)!, at: x.at, names: [...x.names], ...(x.free ? { free: true } : {}) }));
    return r;
  });
  return { title: v.title, url: v.url, tracks };
}
export const linkOk = (u: string) => u === "" || /^https?:\/\//i.test(u);

// ---------------- private links ----------------

/** a SoundCloud share link with its secret (or a phone app short link, which may hide one) */
export const isPrivateLink = (u: string) => !!core.scSecret(u) || /^(https?:\/\/)?on\.soundcloud\.com\//i.test(String(u || "").trim());
/** a share link without its secret (what a private track's page is without access) */
export const withoutSecret = (u: string) => { const s = core.scSecret(u); return s ? u.split(/[?#]/)[0].replace(new RegExp("/" + s + "/?$"), "") : u; };

/** Every string inside v with share-link secrets taken out: the /s-… segment of a SoundCloud
 *  link and any secret_token parameter (a track link, a buy link or a link in a description
 *  can carry the playlist's secret too). */
export function scrubSecrets<T>(v: T): T {
  const one = (s: string) => s
    .replace(/([?&])secret_token=[^&#\s"'<>]*&?/gi, "$1")
    .replace(/[?&](?=#|$)/g, "")
    .replace(/(soundcloud\.com\/[^\/\s?#"'<>]+\/[^\s?#"'<>]+?)\/s-[A-Za-z0-9]+(?=[\/?#\s"'<>]|$)/gi, "$1");
  const walk = (x: any): any => typeof x === "string" ? one(x)
    : Array.isArray(x) ? x.map(walk)
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]))
    : x;
  return walk(v);
}
