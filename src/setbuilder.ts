/** The Set builder's reads of the collection: the tracks it can offer, the energy of the ones in a set and
 *  what the transition preview needs of one track. The sets themselves are sets.ts (core.setsOp). Nothing
 *  here writes an audio file. */
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import * as rekordbox from "./rekordbox";
import { beatLevels } from "./cuesuggest";
import { beatsOf, BeatGrid, firstKick, loudness, MixPoint, phrasePoints } from "./mixpoints";

const gridsByHand = (): Record<string, { bpm: number; ms: number }> => (core.STATE as any).grids || {};

/** POST /api/sets/library {}: every collection file with its key (the tag's and rekordbox's) and `bpm`, the
 *  grid set by hand or else rekordbox's. {lib}: the files of that playlist, in its order. */
export async function library(data: any = {}): Promise<any> {
  if (data.lib) return playlistFiles(data);
  const a = rekordbox.analysis();
  const list = await core.keysList(a.map, a.error);
  const hand = gridsByHand();
  for (const f of list.files) f.bpm = hand[f.path]?.bpm ?? (f.rb?.bpm || null);
  return list;
}
/** the files of one SoundCloud playlist, in its order (a track without a file is left out) */
export async function playlistFiles(data: any): Promise<{ files: string[] }> {
  const lib = core.STATE.libraries.find((l) => l.id === data?.lib);
  if (!lib) throw core.appError("library_not_found", "this playlist is no longer in DJ HQ");
  const view = await core.buildView(lib);
  return { files: (view.tracks || []).map((r: any) => r.file).filter(Boolean) };
}

// ---------------- energy ----------------

export interface Loudness { rms: number; bass: number; }
type EnergyMap = Record<string, { size: number; mtime: number; rms: number; bass: number }>;
/** how many files the energy cache keeps (the newest) */
const ENERGY_KEPT = 5000;
const energyFile = () => path.join(core.dataDir(), "set-energy.json");
let energyRead: { dir: string; map: EnergyMap } | null = null;
/** files that could not be read, by path: "size:mtime", not tried again this session while that holds */
const unreadable = new Map<string, string>();
function energyCache(): EnergyMap {
  if (energyRead && energyRead.dir === core.dataDir()) return energyRead.map;
  let map: EnergyMap = {};
  try {
    const read = JSON.parse(fs.readFileSync(energyFile(), "utf8"));
    if (read && typeof read === "object" && !Array.isArray(read)) map = read;
  } catch { /* none yet, or damaged: empty */ }
  energyRead = { dir: core.dataDir(), map };
  return map;
}
function keepEnergy(p: string, v: EnergyMap[string]): void {
  const map = energyCache();
  delete map[p]; map[p] = v;   // the newest last
  const keys = Object.keys(map);
  for (const k of keys.slice(0, Math.max(0, keys.length - ENERGY_KEPT))) delete map[k];
  try { core.writeFileAtomic(energyFile(), JSON.stringify(map)); } catch { /* measured again another time */ }
}
/** POST /api/sets/energy {paths}: the loudness of those files. Known values come at once, at most one file is
 *  measured per call; `left` = how many are still unknown. A file that can't be read (or isn't in the
 *  collection) is null. */
export async function energy(data: any): Promise<{ energy: Record<string, Loudness | null>; left: number }> {
  const out: Record<string, Loudness | null> = {};
  const todo: { p: string; size: number; mtime: number }[] = [];
  const cache = energyCache();
  for (const raw of Array.isArray(data?.paths) ? data.paths : []) {
    if (typeof raw !== "string" || raw in out) continue;
    let p: string, st: fs.Stats;
    try { p = core.trackFile({ path: raw }); st = fs.statSync(p); } catch { out[raw] = null; continue; }
    if (core.fileAvail(p, st) === "online_only") { out[raw] = null; continue; }   // reading it would download it
    const mtime = Math.floor(st.mtimeMs), hit = Object.prototype.hasOwnProperty.call(cache, p) ? cache[p] : null;
    if (hit && hit.size === st.size && hit.mtime === mtime) out[raw] = { rms: hit.rms, bass: hit.bass };
    else if (unreadable.get(p) === st.size + ":" + mtime) out[raw] = null;
    else todo.push({ p: raw, size: st.size, mtime });
  }
  const next = todo.shift();
  if (next) {
    const p = path.resolve(next.p);
    const pcm = await core.runRaw(["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-t", "1200", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], 180000);
    if (pcm.length < 2) { unreadable.set(p, next.size + ":" + next.mtime); out[next.p] = null; }
    else {
      const l = loudness(pcm, 8000);
      keepEnergy(p, { size: next.size, mtime: next.mtime, ...l });
      out[next.p] = l;
    }
  }
  return { energy: out, left: todo.length };
}

// ---------------- one track of a transition ----------------

export interface MixTrack {
  path: string; dur: number; grid: BeatGrid | null; phrase_bar: number;
  cues: core.TrackCue[]; cues_from: "djhq" | "rb"; points: MixPoint[];
  /** longer than 20 minutes: no places to mix are looked for */
  too_long?: true;
}
/** POST /api/sets/mix {path}: the length, the beat grid (hand, rekordbox, DJ HQ's guess), the cues (DJ HQ's
 *  own draft when there is one, else rekordbox's) and the places where a mix could start or end */
export async function mix(data: any): Promise<MixTrack> {
  const t = core.trackOf(data), p: string = t.path;
  const own = t.cues !== null;
  const st = fs.statSync(p), known = core.STATE.dur_cache[p];
  let dur = known && known[0] === st.size ? Number(known[2]) || 0 : 0;
  let wave: Awaited<ReturnType<typeof core.peaks>> | null = null;
  // a long file (a mix) is not decoded just to learn that it is long
  if (!(dur > core.FINE_MAX_S)) { wave = await core.peaks(p); dur = wave.dur; }
  const long = dur > core.FINE_MAX_S, durMs = dur * 1000;
  const rb = t.rb && !t.rb.error ? t.rb : null;
  const grid = beatsOf({ hand: t.grid, rb: rb ? rb.grid : null, auto: wave ? wave.auto : null, durMs });
  let points: MixPoint[] = [];
  if (grid && !long) {
    const { drums, bass } = beatLevels(await core.rawOf(p), 8000, grid.beats, durMs);
    // a guessed grid knows no bar: the first beat with drums counts as beat 1 of one
    const kick = firstKick(drums);
    if (grid.by === 1 && kick >= 0) grid.first = kick % 4;
    points = phrasePoints({ beats: grid.beats, first: grid.first, drums, bass, phraseBar: t.phrase_bar });
  }
  return { path: p, dur, grid, phrase_bar: t.phrase_bar, cues: own ? t.cues : (rb && rb.cues) || [], cues_from: own ? "djhq" : "rb", points,
           ...(long ? { too_long: true as const } : {}) };
}
