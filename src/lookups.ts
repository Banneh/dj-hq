/** What the link searches found and what the user said about it: <data folder>/link-lookups.json.
 *
 *  looked  the SoundCloud search of a track: when, under which name, and the link it is sure of;
 *          also whether Bandcamp has answered for it (`bc`)
 *  seen    the near misses of each search (Suggestions page), at most three per source
 *  said    the pages the user took ("yes") or refused ("no") for a track
 *
 *  The file is of this computer: it is not synced and no saved STATE field depends on it. core cannot
 *  import this module (the cycle), so the module hands itself in on import (core.setFoundLinks). */
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import { TrackId, idIn } from "./trackid";

export type Source = "soundcloud" | "bandcamp";
export interface FoundAt { url: string; kind: "buy" | "free"; title: string; }
export interface Proposal {
  src: Source;
  /** the page of the near miss */
  url: string; title: string; by: string; dur: number;
  art?: string;
  /** Bandcamp's track id, for its embedded player */
  embed?: number;
  /** what "Use this link" adds to the track. A suggestion without one is not offered (a page with nothing
   *  to get gives the user nothing to act on): the searches make none, the view drops a stored one */
  link?: FoundAt;
  why: "version" | "length" | "uploader" | "name";
  score: number;
}
/** at 0 and no sig: only Bandcamp has answered. `bc`: it has, with the queries of this version */
export interface Looked { at: number; sig: string; link?: FoundAt; page?: string; bc?: true; }
export type Answer = "yes" | "no";
interface Said { what: Answer; src: Source; link?: FoundAt; }
interface LookupFile {
  v: 1;
  looked: Record<string, Looked>;
  seen: Record<string, { soundcloud?: Proposal[]; bandcamp?: Proposal[] }>;
  said: Record<string, Record<string, Said>>;
}

const KEEP = 3;
const SOURCES: Source[] = ["soundcloud", "bandcamp"];
const isHttps = (u: unknown): u is string => typeof u === "string" && /^https:\/\/[^\s'"`<>\\]+$/i.test(u);

let cache: { dir: string; data: LookupFile } | null = null;
const file = () => path.join(core.dataDir(), "link-lookups.json");
const plain = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
function data(): LookupFile {
  if (cache?.dir !== core.dataDir()) {
    let raw: any = null;
    try { raw = JSON.parse(fs.readFileSync(file(), "utf8")); } catch { /* none yet, or it can't be read: empty */ }
    const part = (k: string) => (plain(raw) && plain(raw[k]) ? raw[k] : {});
    cache = { dir: core.dataDir(), data: { v: 1, looked: part("looked"), seen: part("seen"), said: part("said") } };
  }
  return cache.data;
}
function write(): void { core.writeFileAtomic(file(), JSON.stringify(data())); }
/** a search's own findings: a failed write must not count as a failed lookup */
function keep(): void { try { write(); } catch (e) { console.error("[lookups]", e); } }

export const looked = (id: TrackId): Looked | undefined => {
  const r = data().looked[String(id)];
  return plain(r) ? r as Looked : undefined;
};
export function setLooked(id: TrackId, rec: Looked): void {
  data().looked[String(id)] = rec;
  keep();
}

const listOf = (id: TrackId, src: Source): Proposal[] => {
  const l = data().seen[String(id)]?.[src];
  return Array.isArray(l) ? l.filter((p) => plain(p) && isHttps(p.url)) : [];
};
/** the near misses one source has for a track now: the best three by score, in the order given */
export function setSeen(id: TrackId, src: Source, list: Proposal[]): void {
  const ok = list.filter((p) => isHttps(p.url)).map((p) => {
    const { link, art, ...rest } = p;
    return { ...rest, ...(art && isHttps(art) ? { art } : {}), ...(link && isHttps(link.url) ? { link } : {}) };
  });
  const best = new Set([...ok].sort((a, b) => b.score - a.score).slice(0, KEEP));
  const k = String(id), cur = data().seen[k] || {};
  if (best.size) cur[src] = ok.filter((p) => best.has(p));
  else delete cur[src];
  if (cur.soundcloud || cur.bandcamp) data().seen[k] = cur; else delete data().seen[k];
  keep();
}

const saidOf = (id: TrackId): Record<string, Said> => {
  const r = data().said[String(id)];
  return plain(r) ? r as Record<string, Said> : {};
};
/** what the user said about a page for a track, null when nothing */
export const said = (id: TrackId, url: string): Answer | null => saidOf(id)[url]?.what ?? null;
/** "Use this link" ("yes"), "Not this track" ("no") or taking either back (null); answers what it replaced */
export function say(id: TrackId, url: string, what: Answer | null): Answer | null {
  const k = String(id), was = said(id, url);
  if (was === what) return was;
  const all = data().said;
  if (what === null) {
    delete all[k][url];
    if (!Object.keys(all[k]).length) delete all[k];
  } else {
    const p = SOURCES.flatMap((s) => listOf(id, s)).find((x) => x.url === url), old = saidOf(id)[url];
    const link = p?.link || old?.link;
    if (what === "yes" && !link) throw core.appError("bad_request", "that page has no link to use for this track");
    const src: Source = p?.src || old?.src || (/(^|\.)bandcamp\.com$/i.test(core.hostOf(url)) ? "bandcamp" : "soundcloud");
    all[k] = { ...saidOf(id), [url]: { what, src, ...(link ? { link } : {}) } };
  }
  write();
  return was;
}

/** POST /api/proposals {id, url, say: "yes" | "no" | null}: the view, with what the answer replaced
 *  (`proposal_was`, what the page's Undo sends back), `unchanged` when it replaced nothing new */
export async function answer(body: any): Promise<any> {
  const id = idIn(body?.id), url = body?.url, what = body?.say;
  if (!id || !isHttps(url) || ![null, "yes", "no"].includes(what)) throw core.appError("bad_request", "that is not an answer to a suggestion");
  const was = say(id, url, what);
  return { ...(await core.buildView()), proposal_was: was, ...(was === what ? { unchanged: true } : {}) };
}

/** the links the searches add to a track: what the user took first, then the SoundCloud search's own */
export function links(id: TrackId): core.BuyLink[] {
  const out: core.BuyLink[] = [];
  for (const [page, s] of Object.entries(saidOf(id)))
    if (s?.what === "yes" && s.link && isHttps(s.link.url)) out.push(core.foundLink(s.link.url, s.link.kind, s.link.title, s.src, page));
  const r = looked(id);
  if (r?.link && r.page && isHttps(r.link.url) && said(id, r.page) !== "no")
    out.push(core.foundLink(r.link.url, r.link.kind, r.link.title, "soundcloud", r.page));
  return out;
}
/** the near misses of both searches that the user has not answered yet */
export const proposals = (id: TrackId): Proposal[] => SOURCES.flatMap((s) => listOf(id, s)).filter((p) => !said(id, p.url));

core.setFoundLinks({ links, proposals, at: (id) => looked(id)?.at || 0, no: (id, url) => said(id, url) === "no" });
