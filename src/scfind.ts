/** Find a missing track on SoundCloud: another upload of it that says where to get it (the label's,
 *  the artist's own, a free download).
 *
 *  Searched without signing in, one request at a time and at most one per 1500 ms. Sure of a link
 *  only for the same recording (the same ISRC, or the same title and artist and a near length): with
 *  a Buy link from anybody, with a Free DL only from the artist's or the uploader's own page. The
 *  other close results are suggestions. Any failure is thrown: the run (linksearch.ts) then leaves
 *  SoundCloud alone for a while. */
import * as core from "./core";
import { scNumber, TrackId } from "./trackid";
import { Wanted, queries, sameTitle, artistOk, ownPage, near, dashArtist, scoreOf, whyOf, MIN_SCORE } from "./bandcamp";
import type { FoundAt, Proposal } from "./lookups";

const MAX_QUERIES = 3, MAX_NEAR = 3, INFO_MAX = 40;
let gap = 1500;
/** tests: the pause between two requests */
export function setGap(ms: number): void { gap = ms; }
let last = 0;
/** one request at a time: the slot is taken before the wait, so a lookup from the menu keeps the pace too */
async function pace(): Promise<void> {
  const at = Math.max(Date.now(), last + gap);
  last = at;
  if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
}

/** what SoundCloud says about a wanted track itself, kept for the length of a run */
let known = new Map<TrackId, { label?: string; isrc?: string }>();
export const forget = () => { known = new Map(); };

/** Ask about the missing tracks of `list` not asked about yet (40 at a time); a label SoundCloud
 *  names joins the track's labels. */
export async function hints(list: Wanted[]): Promise<void> {
  const ids = list.filter((w) => w.prio < 2 && scNumber(w.id) !== null && !known.has(w.id)).map((w) => w.id).slice(0, INFO_MAX);
  if (ids.length) {
    await pace();
    const got = await core.scTracksInfo(ids);
    for (const id of ids) known.set(id, {});
    for (const t of got) {
      const label = String(t?.label_name || "").trim(), isrc = String(t?.publisher_metadata?.isrc || "").trim();
      known.set(String(t?.id), { ...(label ? { label } : {}), ...(isrc ? { isrc } : {}) });
    }
  }
  for (const w of list) {
    const label = known.get(w.id)?.label;
    if (label && !w.labels.some((x) => x.toLowerCase() === label.toLowerCase())) w.labels.push(label);
  }
}

const isrcOf = (s: unknown) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

interface Candidate { url: string; name: string; by: string; pub: string; dur: number; art: string; link: FoundAt | null;
  same: boolean; fits: boolean; own: boolean; strict: boolean; }

function judge(w: Wanted, t: any, isrc: string): Candidate {
  const name = String(t.title || ""), by = String(t.user?.username || ""), pub = String(t.publisher_metadata?.artist || "");
  const dur = Math.floor((Number(t.full_duration) || Number(t.duration) || 0) / 1000);
  const fits = artistOk(w, by, pub, dashArtist(name)), same = sameTitle(w, name, ...[by, pub].filter(Boolean));
  const strict = (!!isrc && isrcOf(t.publisher_metadata?.isrc) === isrc) || (same && fits && near(w.dur, dur));
  return { url: String(t.permalink_url), name, by, pub, dur, art: String(t.artwork_url || t.user?.avatar_url || ""),
    link: core.uploadLink(t), same, fits, own: ownPage(w, by), strict };
}

/** a link's place among sure ones: a shop's release, then any other Buy, then Free */
const tier = (l: FoundAt) => l.kind !== "buy" ? 2 : core.goodBuy(core.foundLink(l.url, l.kind, l.title)) ? 0 : 1;
/** the upload DJ HQ is sure of: the best placed link (tier), then the nearest length */
const sure = (w: Wanted, list: Candidate[]): Candidate | undefined => list
  .filter((c) => c.strict && !!c.link && (c.link.kind === "buy" || c.own))
  .sort((a, b) => tier(a.link!) - tier(b.link!) || Math.abs(a.dur - w.dur) - Math.abs(b.dur - w.dur))[0];

/** `link` and its `page` (with the upload's `title`) when DJ HQ is sure of one; `proposals`: the near misses that have a link to use */
export interface ScResult { link?: FoundAt; page?: string; title?: string; proposals: Proposal[]; }

export async function find(w: Wanted): Promise<ScResult> {
  const isrc = isrcOf(known.get(w.id)?.isrc);
  const seen = new Map<number, Candidate>();   // SoundCloud's own track numbers
  for (const q of queries(w).slice(0, MAX_QUERIES)) {
    await pace();
    for (const t of await core.scSearchTracks(q)) {
      const id = Number(t.id), url = String(t.permalink_url || "");
      if (!id || String(id) === w.id || seen.has(id) || !/^https:\/\//i.test(url) || core.bandcampNo(w.id, url)) continue;
      seen.set(id, judge(w, t, isrc));
    }
    if (sure(w, [...seen.values()])) break;
  }
  const best = sure(w, [...seen.values()]);
  const proposals = [...seen.values()]
    .filter((c) => c !== best)
    .map((c) => ({ c, score: scoreOf(w, c.by, c.name, c.fits) }))
    .filter(({ c, score }) => score >= MIN_SCORE && !!c.link)   // a page with nothing to get gives the user nothing to act on
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_NEAR)
    .map(({ c, score }): Proposal => ({ src: "soundcloud", url: c.url, title: c.name, by: c.by, dur: c.dur,
      ...(c.art ? { art: c.art } : {}), ...(c.link ? { link: c.link } : {}),
      why: whyOf(w, c.name, [c.by, c.pub].filter(Boolean), { title: c.same, page: c.own, artist: c.fits, dur: c.dur }), score }));
  return { ...(best ? { link: best.link!, page: best.url, title: best.name } : {}), proposals };
}
