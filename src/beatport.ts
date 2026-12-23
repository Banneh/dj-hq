/** Beatport pages of missing tracks, from MusicBrainz (an open music database with a public,
 *  documented web service). DJ HQ never asks Beatport itself, in any form.
 *
 *  A search for the recording by title and artist, then the web addresses MusicBrainz keeps for the
 *  matching recordings and their releases: a "purchase for download" one on beatport.com is the hit.
 *  Title, artist and length have to fit, as for Bandcamp (bandcamp.ts).
 *
 *  MusicBrainz asks for at most one request a second and a User-Agent that names the app. It is often
 *  busy for some seconds (503, 504): a 429, a 5xx, a timeout, a lost connection or an answer that is
 *  not JSON is asked again after a wait, three times. When that brings nothing the run ends, nothing
 *  is recorded for that track, and a run ten minutes later or more goes on. A 403 is a refusal: it is
 *  not asked again, and the pause is an hour.
 *
 *  What was found is a cache, <DATA_DIR>/beatport-lookups.json; core.buildView shows it as a Buy
 *  link on a missing track that has none. The switch and the interval are Bandcamp's. */
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import { artistOk, sameTitle, Wanted } from "./bandcamp";
import { refresh } from "./linksearch";

const API = "https://musicbrainz.org/ws/2/";
const AGENT = "DJ-HQ (https://github.com/Banneh/dj-hq)";
const TIMEOUT_MS = 20000;
/** the pause after a run that MusicBrainz's trouble ended, and after a refusal */
const PAUSE_MS = 10 * 60 * 1000, REFUSED_MS = 60 * 60 * 1000;
/** the waits before a request is sent again; Retry-After makes one longer, up to RETRY_AFTER_MAX */
const RETRIES = [3000, 10000, 30000], RETRY_AFTER_MAX = 60000;
/** tracks per run; the rest wait for the next refresh */
const MAX_RUN = 100;
/** recordings of a search that are opened, and releases of each */
const MAX_RECORDINGS = 2, MAX_RELEASES = 3;
/** rejected pages kept per track */
const MAX_NO = 20;

/** between two requests */
let gap = 1100;
/** when the last request was sent, by performance.now() (a clock that does not jump) */
let last = -Infinity;
/** the waits before a request is sent again */
let retries = RETRIES;
/** tests: the pause between requests and the waits before one is sent again (no argument: the real ones) */
export function setBeatportGap(ms = 1100, again = RETRIES): void { gap = ms; retries = again; last = -Infinity; }

/** The canonical address of a Beatport track or release page; "" for anything else */
export function beatportUrl(s: unknown): string {
  let u: URL;
  try { u = new URL(String(s || "")); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol) || !/^(www\.)?beatport\.com$/i.test(u.hostname)) return "";
  const m = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(track|release)\/([\w%.-]+)\/(\d+)\/?$/i.exec(u.pathname);
  return m ? `https://www.beatport.com/${m[1].toLowerCase()}/${m[2]}/${m[3]}` : "";
}

/** MusicBrainz said no (403): asking again would not help */
class Refused extends Error {}

/** A request to MusicBrainz, sent again after a wait while it is in trouble. null: it has nothing at that
 *  address; throws when it refuses, or is still down or sending something else than data at the end. */
async function call(url: string): Promise<any> {
  for (let n = 0; ; n++) {
    try { return await ask(url); }
    catch (e: any) {
      if (e instanceof Refused || n >= retries.length || !core.getSettings().bandcamp) throw e;
      await new Promise((r) => setTimeout(r, Math.max(retries[n], Math.min(RETRY_AFTER_MAX, Number(e?.after) || 0))));
      if (!core.getSettings().bandcamp) throw e;   // switched off meanwhile
    }
  }
}
/** one request, one at a time at MusicBrainz's pace */
async function ask(url: string): Promise<any> {
  // The gap counts from when a request is really sent: a timer fires late while the app is busy. No
  // await between the last check and the assignment, so two callers at once keep the gap too.
  for (let wait = last + gap - performance.now(); wait > 0; wait = last + gap - performance.now())
    await new Promise((r) => setTimeout(r, wait));
  last = performance.now();
  const r = await fetch(url, { headers: { "User-Agent": AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (r.status === 403) throw new Refused("MusicBrainz answered 403");
  if (r.status === 429 || r.status >= 500)
    throw Object.assign(new Error("MusicBrainz answered " + r.status), { after: Number(r.headers.get("retry-after")) * 1000 });
  if (!r.ok) return null;
  return JSON.parse(await r.text());
}

export interface Hit { url: string; title: string; }

/** a quoted value of MusicBrainz's search syntax */
const quoted = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

/** The track's Beatport page as MusicBrainz knows it, leaving out the ones the user rejected */
export async function find(w: Wanted): Promise<Hit | null> {
  const title = w.title.replace(/[\[(][^\])]*[\])]/g, " ").replace(/\b(?:feat|ft|featuring)\b\.?.*$/i, " ").replace(/\s+/g, " ").trim();
  const artist = core.nameParts(w.artist)[0] || "";
  if (!title || !artist) return null;
  const query = `recording:${quoted(title)} AND artist:${quoted(artist)}`;
  const found = await call(`${API}recording?query=${encodeURIComponent(query)}&fmt=json&limit=5`);
  const fits = (x: any) => {
    const credits: string[] = (x?.["artist-credit"] || []).map((c: any) => String(c?.name || ""));
    const len = (Number(x?.length) || 0) / 1000;
    return sameTitle(w, String(x?.title || ""), ...credits) && artistOk(w, ...credits)
      && (!len || !w.dur || Math.abs(len - w.dur) <= Math.max(10, w.dur * 0.05));
  };
  const no = cache()[String(w.id)]?.no || [];
  const asked = new Set<string>();
  for (const rec of (found?.recordings || []).filter(fits).slice(0, MAX_RECORDINGS)) {
    const pages = [{ type: "recording", id: rec.id, title: rec.title },
      ...(rec.releases || []).slice(0, MAX_RELEASES).map((x: any) => ({ type: "release", id: x?.id, title: x?.title }))];
    for (const p of pages) {
      if (!p.id || asked.has(p.id)) continue;
      asked.add(p.id);
      const d = await call(`${API}${p.type}/${encodeURIComponent(p.id)}?inc=url-rels&fmt=json`);
      for (const rel of d?.relations || []) {
        const url = rel?.type === "purchase for download" ? beatportUrl(rel.url?.resource) : "";
        if (url && !no.includes(url)) return { url, title: String(p.title || "") };
      }
    }
  }
  return null;
}

// ---------------- what was looked up ----------------

interface Looked { at: number; sig: string; url?: string; title?: string; no?: string[]; }
let looked: { dir: string; map: Record<string, Looked> } | null = null;
const file = () => path.join(core.dataDir(), "beatport-lookups.json");
function cache(): Record<string, Looked> {
  if (looked?.dir !== core.dataDir()) {
    let data: any = null;
    try { data = JSON.parse(fs.readFileSync(file(), "utf8")); } catch { /* none yet */ }
    const t = data?.v === 1 ? data.t : null;
    looked = { dir: core.dataDir(), map: t && typeof t === "object" && !Array.isArray(t) ? t : {} };
  }
  return looked.map;
}
const save = () => core.writeFileAtomic(file(), JSON.stringify({ v: 1, t: cache() }));

core.setBeatportLinks((id) => {
  const r = cache()[String(id)];
  return r?.url ? { url: r.url, title: r.title || "" } : null;
});

/** "Wrong Beatport link": the page goes and is never offered for this track again */
export async function reject(id: unknown): Promise<any> {
  const k = String(id), r = cache()[k];
  if (r?.url) {
    cache()[k] = { at: Date.now(), sig: r.sig, no: [...(r.no || []), r.url].slice(-MAX_NO) };
    save();
    refresh(k);
  }
  return core.buildView();
}

// ---------------- the background run ----------------

/** found: the tracks of this run whose row has a Beatport link now */
export const RUN = { running: false, done: 0, total: 0, found: 0, error: "", paused_until: 0 };

const sigOf = (w: Wanted) => `${w.artist}\t${w.title}`;
/** never looked up, or not found and then under another name or the time from Settings is over */
const due = (w: Wanted) => {
  const r = cache()[String(w.id)], days = core.getSettings().bandcamp_days;
  return !r || (!r.url && (r.sig !== sigOf(w) || (days > 0 && Date.now() - r.at > days * 24 * 3600 * 1000)));
};

/** Look for the active playlist's missing tracks; answers at once, the page follows
 *  GET /api/beatport/progress. */
export async function start(): Promise<typeof RUN> {
  const idle = () => !RUN.running && Date.now() >= RUN.paused_until && core.getSettings().bandcamp;
  if (!idle()) return RUN;
  const wanted = await core.bandcampWanted();
  if (!idle()) return RUN;   // another call began meanwhile
  const todo = wanted.filter((w) => w.prio < 2 && due(w)).slice(0, MAX_RUN);
  Object.assign(RUN, { done: 0, total: todo.length, found: 0, error: "" });
  if (todo.length) {
    RUN.running = true;
    void run(todo).finally(() => { RUN.running = false; });
  }
  return RUN;
}
async function run(todo: Wanted[]): Promise<void> {
  for (const w of todo) {
    if (!core.getSettings().bandcamp) return;   // switched off meanwhile
    try {
      const h = await find(w);
      const k = String(w.id), no = cache()[k]?.no;
      cache()[k] = { at: Date.now(), sig: sigOf(w), ...h, ...(no ? { no } : {}) };
      save();
      refresh(k);   // the link search's copy of the row follows
      // a track with a Buy link of its own keeps that one: nothing new to show
      if (h && !core.linksOf(w.id).some((l) => l.kind === "buy")) RUN.found++;
    } catch (e: any) {
      if (!core.getSettings().bandcamp) return;   // switched off while a request waited
      console.error("[beatport]", e?.message || e);
      RUN.error = String(e?.message || e);
      RUN.paused_until = Date.now() + (e instanceof Refused ? REFUSED_MS : PAUSE_MS);
      return;
    }
    RUN.done++;
  }
}
