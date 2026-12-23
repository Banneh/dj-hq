/** The background search for links: missing tracks on SoundCloud (scfind.ts) and Bandcamp
 *  (bandcamp.ts), lossy files on Bandcamp, one track after another. The settings `bandcamp` (on or
 *  off) and `bandcamp_days` (when a track not found is tried again) govern both sources.
 *
 *  What Bandcamp is sure of is kept in STATE.bandcamp (core.trackLinks turns it into a link); what
 *  SoundCloud is sure of and every near miss in link-lookups.json (lookups.ts). A source that refuses
 *  is left alone for the rest of the run and for an hour, the other goes on, and nothing is recorded
 *  for a track whose lookup failed. */
import * as core from "./core";
import { TrackId, idIn } from "./trackid";
import * as bandcamp from "./bandcamp";
import * as scfind from "./scfind";
import * as lookups from "./lookups";

type Wanted = bandcamp.Wanted;
type Src = "sc" | "bc";
const NAMES: Record<Src, string> = { sc: "SoundCloud", bc: "Bandcamp" };
/** after a source refused, automatic runs leave it alone this long */
const PAUSE_MS = 60 * 60 * 1000;
/** the longest pause Bandcamp may ask for that a run sits out */
const LIMIT_MAX_MS = 5 * 60 * 1000;

/** now: the track being looked up; pending: the tracks without any link still to come; links: what the
 *  tracks found in this run have now, `checked` and `proposals`: when each answered track was looked up
 *  and its near misses, so the list can show it all without a new view; stopped: the sources that
 *  refused (then `error` says why); log: how each track of this run went (the newest last, at most
 *  LOG_MAX), for the Tasks list */
const LOG_MAX = 500;
export const RUN = {
  running: false, done: 0, total: 0, found: 0, error: "", now: "", now_id: "", paused_until: 0,
  pending: [] as TrackId[], links: {} as Record<string, core.BuyLink[]>,
  log: [] as { id: TrackId; name: string; found: string; err: string }[],
  stopped: [] as string[],
  checked: {} as Record<string, { sc_at: number; bc_at: number }>,
  proposals: {} as Record<string, unknown[]>,
};
const nameOf = (w: Wanted) => [w.artist, w.title].filter(Boolean).join(" - ");
function logged(w: Wanted, found: string, err: string): void {
  RUN.log.push({ id: w.id, name: nameOf(w), found, err });
  if (RUN.log.length > LOG_MAX) RUN.log.splice(0, RUN.log.length - LOG_MAX);
}

const paused: Record<Src, number> = { sc: 0, bc: 0 };
const out = (s: Src) => Date.now() < paused[s];
/** not asked: it refused lately, or SoundCloud is turned off */
const skip = (s: Src) => out(s) || (s === "sc" && !core.scOn());
const pauses = () => { RUN.paused_until = out("sc") && out("bc") ? Math.min(paused.sc, paused.bc) : 0; };
function refuse(s: Src, why: string): void {
  paused[s] = Date.now() + PAUSE_MS;
  if (!RUN.stopped.includes(NAMES[s])) RUN.stopped.push(NAMES[s]);
  RUN.error = why;
  pauses();
}

interface Job { w: Wanted; force: boolean; }
/** a lookup from the menu is going on: the run waits with its next track */
let manual = 0;
let todo: Job[] = [];
let current: Job | null = null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pending = () => { RUN.pending = [...(current ? [current] : []), ...todo].filter((j) => j.w.prio === 0).map((j) => j.w.id); };
const messageOf = (e: any) => String(e?.message || e);

// ---------------- what is due, and what is kept ----------------

const sigOf = (w: Wanted) => `${w.artist}\t${w.title}`;
/** days from Settings are over since `at` (0 days: never) */
const over = (at: number) => { const days = core.getSettings().bandcamp_days; return days > 0 && Date.now() - at > days * 24 * 3600 * 1000; };
/** Does the row show what the SoundCloud search found on `page`? Not when the row has a link of that
 *  kind already, or the link is marked as not working or refused. */
const onRow = (id: TrackId, page: string | undefined) => !!page && core.linksOf(id).some((l) => l.pick === page);
/** SoundCloud, for a missing track: never looked up, or the row shows no link of this search and the
 *  name is another one or the time is over. `force` (Search now): any whose row shows none. */
export function scDue(w: Wanted, force = false): boolean {
  if (w.prio >= 2) return false;
  const r = lookups.looked(w.id);
  return !r || (!(r.link && onRow(w.id, r.page)) && (force || r.sig !== sigOf(w) || over(r.at)));
}
/** Bandcamp: never looked up, or not found and another name or the time over, or not found and
 *  Bandcamp has not answered since the newer queries (no `bc` mark). `force`: any not found. */
export function bcDue(w: Wanted, force = false): boolean {
  if (force) return !core.bandcampFound(w.id);
  const r = core.STATE.bandcamp![String(w.id)];
  return !r || r.v !== core.BANDCAMP_RULES || (!r.url && (r.sig !== sigOf(w) || over(r.at) || !lookups.looked(w.id)?.bc));
}

function keepSc(w: Wanted, r: scfind.ScResult): void {
  const old = lookups.looked(w.id);
  // a link found before stays when this search is sure of none, unless the user refused it
  const stays = !r.link && !!old?.link && !!old.page && lookups.said(w.id, old.page) !== "no";
  lookups.setLooked(w.id, { at: Date.now(), sig: sigOf(w), ...(old?.bc ? { bc: true as const } : {}),
    ...(r.link ? { link: r.link, page: r.page } : stays ? { link: old!.link, page: old!.page } : {}) });
  lookups.setSeen(w.id, "soundcloud", r.proposals.filter((p) => !stays || p.url !== old!.page));
}
function keepBc(w: Wanted, h: bandcamp.Hit | null, maybe: lookups.Proposal[]): void {
  if (h || !core.bandcampFound(w.id)) {
    const map = core.STATE.bandcamp!, k = String(w.id), no = map[k]?.no;
    map[k] = { at: Date.now(), sig: sigOf(w), v: core.BANDCAMP_RULES, ...(h ? { url: h.url, title: h.title, ...(h.free ? { free: true as const } : {}) } : {}), ...(no ? { no } : {}) };
  }
  lookups.setSeen(w.id, "bandcamp", maybe);
  // Bandcamp has answered with these queries (bcDue); no name and no time: SoundCloud has not looked yet
  const rec = lookups.looked(w.id) || { at: 0, sig: "" };
  if (!rec.bc) lookups.setLooked(w.id, { ...rec, bc: true });
}
const proposalsOf = (w: Wanted) => core.rowProposals(w.id, w.prio === 2, !!core.STATE.na[String(w.id)], core.rowLinks(w.id));
/** the tracks of RUN.links that you have (as a lossy file): their rows show no Beatport page */
const had = new Set<TrackId>();
const shown = (id: TrackId) => had.has(id) ? core.linksOf(id) : core.rowLinks(id);

/** Bandcamp's lookup, sitting out the pauses it asks for (twice at most) */
async function onBandcamp(w: Wanted): Promise<{ hit: bandcamp.Hit | null; maybe: lookups.Proposal[] }> {
  for (let waits = 0; ; waits++) {
    const maybe: lookups.Proposal[] = [];
    try { return { hit: await bandcamp.find(w, maybe), maybe }; }
    catch (e) {
      if (!(e instanceof bandcamp.Limited) || e.ms > LIMIT_MAX_MS || waits >= 2) throw e;
      await sleep(e.ms);   // wait as told, then the same track again
    }
  }
}

/** What a track has changed outside the run (a suggestion answered, a found link refused or marked
 *  dead, a lookup from the menu, a Beatport page: beatport.ts): the run's own copy follows, or the page would put the old one back */
export function refresh(id: unknown): void {
  const n = idIn(id);
  if (n === null) return;
  const k = n;
  if (RUN.links[k]) RUN.links[k] = shown(n);
  if (RUN.proposals[k]) RUN.proposals[k] = core.rowProposals(n, false, !!core.STATE.na[k], core.rowLinks(n));
}

// ---------------- the run ----------------

/** Look for the active library's tracks that lack a good link; answers at once, the page follows
 *  GET /api/bandcamp/progress. While a run is going, new tracks join it. `force` (Search now): also
 *  the ones looked up before and not found, and a source that refused is asked again. */
export async function start(opts: { force?: boolean } = {}): Promise<typeof RUN> {
  if (!core.getSettings().bandcamp) return RUN;
  const force = !!opts.force;
  if (force) { paused.sc = paused.bc = 0; pauses(); }
  if (skip("sc") && skip("bc")) return RUN;
  const wanted = await core.bandcampWanted();
  // from here on nothing waits: two calls at once can't both begin, and a run can't end in between
  const begin = !RUN.running;
  if (begin) {
    Object.assign(RUN, { done: 0, total: 0, found: 0, error: "", now: "", now_id: "", pending: [], links: {}, log: [], stopped: [], checked: {}, proposals: {} });
    todo = []; current = null;
  }
  const known = new Set([...todo.map((j) => j.w.id), ...(current ? [current.w.id] : [])]);
  const more = wanted.filter((w) => !known.has(w.id) && ((!skip("sc") && scDue(w, force)) || (!out("bc") && bcDue(w, force))))
    .map((w): Job => ({ w, force }));
  todo = [...todo, ...more].sort((x, y) => x.w.prio - y.w.prio);   // stable: newest first within each
  RUN.total += more.length;
  pending();
  if (begin && todo.length) {
    RUN.running = true;
    void run().finally(() => { bandcamp.forget(); scfind.forget(); current = null; todo = []; pending(); RUN.now = ""; RUN.now_id = ""; RUN.running = false; });
  }
  return RUN;
}

async function run(): Promise<void> {
  let failed = 0;
  for (;;) {
    while (manual) await sleep(300);
    if (!core.getSettings().bandcamp) break;   // switched off meanwhile
    if (skip("sc") && skip("bc")) break;
    const job = todo.shift();
    if (!job) break;
    current = job;
    const { w, force } = job;
    RUN.now = nameOf(w); RUN.now_id = w.id;
    pending();
    // both asked before either runs: a SoundCloud answer must not change what is due on Bandcamp
    const sc = scDue(w, force), bc = bcDue(w, force);
    const errors: string[] = [];
    let found = "", answered = false;
    if (!skip("sc")) try {
      await scfind.hints([w, ...todo.map((j) => j.w)]);
      if (sc) {
        const r = await scfind.find(w);
        keepSc(w, r);
        answered = true;
        if (r.link && onRow(w.id, r.page)) found = r.title || r.page!;   // else a miss
      }
    } catch (e) { errors.push(messageOf(e)); refuse("sc", messageOf(e)); }
    if (bc && !out("bc") && !core.linksOf(w.id).some(core.goodBuy)) try {
      const { hit, maybe } = await onBandcamp(w);
      keepBc(w, hit, maybe);
      answered = true;
      failed = 0;
      if (hit) found = hit.title || hit.url;
    } catch (e) {
      errors.push(messageOf(e));
      if (e instanceof bandcamp.Refused || ++failed >= 3) refuse("bc", messageOf(e));
    }
    if (answered) {
      const k = String(w.id), rec = core.STATE.bandcamp![k];
      RUN.checked[k] = { sc_at: lookups.looked(w.id)?.at || 0, bc_at: rec?.v === core.BANDCAMP_RULES ? rec.at : 0 };
      if (w.prio < 2) RUN.proposals[k] = proposalsOf(w);
    }
    if (w.prio === 2) had.add(w.id); else had.delete(w.id);
    if (found) { RUN.found++; RUN.links[String(w.id)] = shown(w.id); core.saveState(); }
    if (answered || errors.length) logged(w, found, answered ? "" : errors.join("; "));
    current = null;
    RUN.done++;
    if (RUN.done % 10 === 0) core.saveState();
  }
  core.saveState();
}

/** Look one track up now (the row's menu) on both, whatever is recorded for it. A lossy file you
 *  have is looked up on Bandcamp only. */
export async function findOne(id: unknown): Promise<{ found: boolean; title?: string; proposals: number }> {
  const w = (await core.bandcampWanted(String(id)))[0];
  if (!w) throw core.appError("bad_request", "that track isn't in this playlist");
  manual++;
  try {
    const errors: string[] = [];
    let sc: scfind.ScResult | null = null, bc: { hit: bandcamp.Hit | null } | null = null;
    if (w.prio < 2 && core.scOn()) try {
      await scfind.hints([w]);
      sc = await scfind.find(w);
      keepSc(w, sc);
    } catch (e) { errors.push(messageOf(e)); }
    try {
      const maybe: lookups.Proposal[] = [];
      const hit = await bandcamp.find(w, maybe);
      keepBc(w, hit, maybe);
      bc = { hit };
    } catch (e) { errors.push(messageOf(e)); }
    if (!sc && !bc) throw core.appError("bandcamp_failed", "The link search failed: " + errors.join("; "), { error: errors.join("; ") });
    core.saveState();
    refresh(w.id);
    const onSc = !!sc?.link && onRow(w.id, sc.page);
    const title = bc?.hit ? bc.hit.title : onSc ? sc!.title : undefined;
    return { found: !!bc?.hit || onSc, ...(title ? { title } : {}), proposals: proposalsOf(w).length };
  } finally { manual--; if (!RUN.running) { bandcamp.forget(); scfind.forget(); } }
}
