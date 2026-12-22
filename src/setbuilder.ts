/** The Set builder's reads of the collection (the tracks it can offer, the energy of the ones in a set, what
 *  the transition preview needs of one track) and the export of a set to a rekordbox playlist. The sets
 *  themselves are sets.ts (core.setsOp). Nothing here writes an audio file; only the export writes, into
 *  rekordbox. */
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import * as rekordbox from "./rekordbox";
import * as rblibrary from "./rblibrary";
import { beatLevels } from "./cuesuggest";
import { beatsOf, BeatGrid, firstKick, grooveBar, MixPoint, phrasePoints } from "./mixpoints";
import { energyOf, ENERGY_SR, EnergyResult } from "./energy";
import type { SetRec } from "./sets";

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
export async function playlistFiles(data: any): Promise<{ files: string[]; away: number }> {
  const lib = core.STATE.libraries.find((l) => l.id === data?.lib);
  if (!lib) throw core.appError("library_not_found", "this playlist is no longer in DJ HQ");
  const view = await core.buildView(lib);
  const rows: any[] = view.tracks || [], files: string[] = rows.map((r) => r.file).filter(Boolean);
  return { files, away: rows.length - files.length };
}

// ---------------- energy ----------------

/** a track's energy as the page gets it (energy.ts): the track's, 1 to 10, and each part's */
export type Loudness = EnergyResult;
/** the cache's records; one without `v` (the loudness of DJ HQ 4.0) is measured again */
type EnergyMap = Record<string, { size: number; mtime: number; v?: number } & Partial<EnergyResult>>;
const ENERGY_V = 3;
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
    if (hit && hit.v === ENERGY_V && hit.size === st.size && hit.mtime === mtime && hit.parts) out[raw] = { e: hit.e ?? null, parts: hit.parts };
    else if (unreadable.get(p) === st.size + ":" + mtime) out[raw] = null;
    else todo.push({ p: raw, size: st.size, mtime });
  }
  const next = todo.shift();
  if (next) {
    const p = path.resolve(next.p);
    // waits while a run holds the file, and measures it as it is then (the read's own size and time)
    let read: Awaited<ReturnType<typeof core.readWhenFree>>;
    try { read = await core.readWhenFree(p, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-t", "1200", "-ac", "1", "-ar", String(ENERGY_SR), "-f", "s16le", "-"], 180000); }
    catch { out[next.p] = null; return { energy: out, left: todo.length }; }   // the file is gone
    const { raw: pcm, size, mtime } = read;
    if (pcm.length < 2) { unreadable.set(p, size + ":" + mtime); out[next.p] = null; }
    else {
      const l = energyOf(pcm, ENERGY_SR);
      keepEnergy(p, { size, mtime, v: ENERGY_V, ...l });
      out[next.p] = l;
    }
  }
  return { energy: out, left: todo.length };
}

// ---------------- one track of a transition ----------------

export interface MixTrack {
  path: string; dur: number; grid: BeatGrid | null; phrase_bar: number;
  cues: core.TrackCue[]; cues_from: "djhq" | "rb"; points: MixPoint[];
  /** the first 16-bar phrase heard in full, ms (mixpoints.grooveBar); null without one, a grid or for a long file */
  groove: number | null;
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
  // DJ HQ's guess as found, not at the whole BPM of "round the tempo": the rounded grid's beats drift off the
  // audio (half a BPM is ~94 ms after 16 bars), so two decks would not stay together. The setting only changes
  // the tempo shown (`grid.round`).
  const guess = wave ? wave.guess : null;
  const grid = beatsOf({ hand: t.grid, rb: rb ? rb.grid : null, auto: guess ? { bpm: guess.bpm, ms: guess.ms } : null, durMs });
  if (grid && grid.src === "auto" && guess && guess.round) grid.round = guess.round.bpm;
  let points: MixPoint[] = [], groove: number | null = null;
  if (grid && !long) {
    const { drums, bass } = beatLevels(await core.rawOf(p), 8000, grid.beats, durMs);
    // a guessed grid knows no bar: the first beat with drums counts as beat 1 of one
    const kick = firstKick(drums);
    if (grid.by === 1 && kick >= 0) grid.first = kick % 4;
    const levels = { beats: grid.beats, first: grid.first, drums, bass, phraseBar: t.phrase_bar };
    points = phrasePoints(levels);
    groove = grooveBar(levels);
  }
  return { path: p, dur, grid, phrase_bar: t.phrase_bar, cues: own ? t.cues : (rb && rb.cues) || [], cues_from: own ? "djhq" : "rb", points, groove,
           ...(long ? { too_long: true as const } : {}) };
}

// ---------------- export to rekordbox ----------------

/** the longest name rekordbox keeps */
const RB_NAME_MAX = 255;
/** `base`, or "base 2", "base 3" and so on, the first that no list on the top level has (case ignored, as
 *  rblFreeName in web/pages/rbldrag.js); the base is cut so that the name stays within 255 characters */
function freeName(nodes: { parent: string; name: string }[], base: string): string {
  const have = new Set(nodes.filter((n) => n.parent === "root").map((n) => String(n.name).toLowerCase()));
  for (let i = 1; ; i++) {
    const tail = i === 1 ? "" : " " + i;
    const name = base.slice(0, RB_NAME_MAX - tail.length).trim() + tail;
    if (!have.has(name.toLowerCase())) return name;
  }
}
/** the new empty playlist on the top level: its id and the Undo of making it */
async function createList(base: string): Promise<{ id: string; name: string; undo: core.HistRef[] }> {
  const make = async () => {
    const tree = await rblibrary.op({ op: "tree" });
    const name = freeName(tree.nodes, base);
    const before = new Set(tree.nodes.map((n: any) => n.id));
    const r = await rblibrary.edit({ op: "create", parent: "root", name, folder: false, ver: tree.ver });
    return { id: String(r.nodes.find((n: any) => !before.has(n.id)).id), name, undo: r.undo as core.HistRef[] };
  };
  try { return await make(); }
  catch (e: any) {
    if (e?.code !== "rb_pl_changed") throw e;
    return make();   // the playlists changed meanwhile: read again, once
  }
}

/** what goes on the playlist: the main tracks alone, each followed by its slot's alternatives, or all of them first
 *  and the alternatives after, slot by slot */
export type ExportMode = "main" | "alts" | "end";
/** The files of an export in order, each once at its first place; a file left out for having one is named in
 *  `repeated`, as is an alternative that is the main track of any slot (it keeps its place as one). `empty`: the
 *  slots with no main track, the empty one at the end left out. */
export function exportOrder(set: SetRec, mode: ExportMode): { paths: string[]; repeated: string[]; empty: number } {
  const paths: string[] = [], seen = new Set<string>(), repeated = new Set<string>();
  const mains = new Set(set.slots.filter((s) => s.main).map((s) => core.rbPathKey(s.main!)));
  const put = (p: string, alt = false) => {
    const k = core.rbPathKey(p);
    if (seen.has(k) || (alt && mains.has(k))) repeated.add(path.basename(p));
    else { seen.add(k); paths.push(p); }
  };
  for (const s of set.slots) {
    if (s.main) put(s.main);
    if (mode === "alts") for (const p of s.alts) put(p, true);
  }
  if (mode === "end") for (const s of set.slots) for (const p of s.alts) put(p, true);
  // the empty slot that always ends a set (sets.trailSlot) is no gap in it
  const last = set.slots[set.slots.length - 1], trail = !!last && !last.main && !last.alts.length ? 1 : 0;
  return { paths, repeated: [...repeated], empty: set.slots.filter((s) => !s.main).length - trail };
}

/** POST /api/sets/export {id, mode}: the tracks of a set (exportOrder; `mode` "alts", "end", else the main ones
 *  only) as a new rekordbox playlist on the top level named as the set. Only their order says which is which:
 *  nothing about a track is changed. Tracks rekordbox doesn't have are left out and named, as are the repeats.
 *  Answers {name, added, missing, repeated, empty, undo, also_skipped?}; `undo` takes the playlist away again.
 *  When the tracks can't be added, the empty playlist is taken back. */
/** A set as an M3U8 playlist file, which rekordbox imports (File, Import, Import Playlist) and other players read:
 *  the files of `exportOrder` in that order, each by its absolute path. Nothing is read from rekordbox, so it needs no
 *  connection. Answers the file's name (the set's, made safe for any system) and its text. */
export function setM3u(data: any): { name: string; text: string; n: number } {
  const sets = core.STATE.sets || {}, id = String(data?.id || "");
  const set = Object.prototype.hasOwnProperty.call(sets, id) ? sets[id] : null;
  if (!set) throw core.appError("set_gone", "this set is not there any more");
  const mode: ExportMode = data?.mode === "alts" || data?.mode === "end" ? data.mode : "main";
  const { paths } = exportOrder(set, mode);
  if (!paths.length) throw core.appError("set_m3u_none", "the set has no main track yet");
  const lines = ["#EXTM3U", `#PLAYLIST:${set.name}`];
  for (const p of paths) lines.push(`#EXTINF:-1,${path.basename(p, path.extname(p))}`, p);
  return { name: setFileName(set, "m3u8"), text: lines.join("\n") + "\n", n: paths.length };
}
/** a set's name as a file name any system takes, with `ext` */
export function setFileName(set: SetRec, ext: string): string {
  return (set.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "") || "set") + "." + ext;
}
/** the set of `id`, or set_gone */
export function setOf(id: unknown): SetRec {
  const sets = core.STATE.sets || {}, k = String(id || "");
  if (!Object.prototype.hasOwnProperty.call(sets, k)) throw core.appError("set_gone", "this set is not there any more");
  return sets[k];
}

core.onUndo("rbcomment", (u) => rekordbox.undoComments(u));
/** what is put in front of the rekordbox comment of an exported alternative */
export const ALT_MARK = "ALT";

export async function exportSet(data: any): Promise<any> {
  const sets = core.STATE.sets || {}, id = String(data?.id || "");
  const set = Object.prototype.hasOwnProperty.call(sets, id) ? sets[id] : null;
  if (!set) throw core.appError("set_gone", "this set is not there any more");
  const mode: ExportMode = data?.mode === "alts" || data?.mode === "end" ? data.mode : "main";
  const { paths: wanted, repeated, empty } = exportOrder(set, mode);
  const nothing = () => core.appError("set_export_none", "none of the main tracks is in rekordbox's collection, so nothing was written");
  if (!wanted.length) throw nothing();
  if (!rekordbox.isOn()) throw core.appError("rb_off", "the rekordbox connection is off in Settings");
  // the ids are written to master.db, so they are read from it: DJ HQ's periodic copy may be minutes old
  const { rows, error } = rekordbox.readCollection(undefined, rekordbox.masterDbPath());
  if (!rows) throw core.appError(error || "rb_db_unreadable", "the rekordbox database could not be read");
  const ids = new Map(rows.filter((r) => r.path).map((r) => [core.rbPathKey(r.path), r.content_id]));
  const content: string[] = [], missing: string[] = [];
  for (const p of wanted) {
    const cid = ids.get(core.rbPathKey(p));
    if (cid === undefined) missing.push(path.basename(p)); else content.push(cid);
  }
  if (!content.length) throw nothing();
  // (rekordbox takes no control characters in a name)
  const list = await createList(set.name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() || "Set");
  let added: any;
  try {
    const { ver } = await rblibrary.op({ op: "list", id: list.id });
    added = await rblibrary.edit({ op: "add", id: list.id, ver, content_ids: content });
  } catch (first) {
    let undone = false;
    try { undone = !(await core.historyUndo({ refs: list.undo })).undo_report.errors.length; }
    catch { /* told below */ }
    if (undone) throw first;
    throw core.appError("set_export_left", `an empty playlist ${list.name} was left in rekordbox`, { name: list.name });
  }
  const undo = [...list.undo, ...(added.undo || [])];
  // the alternatives marked in their rekordbox comment (asked for): after the playlist, so a refused mark leaves it whole
  let marked = 0, markFailed: string | null = null;
  if (data?.mark_alts && mode !== "main") {
    // a track that is a main track somewhere in the set is no alternative
    const mains = new Set(set.slots.map((s) => s.main).filter(Boolean));
    const alts = [...new Set(set.slots.flatMap((s) => s.alts))].filter((p) => !mains.has(p) && wanted.includes(p) && ids.has(core.rbPathKey(p)));
    try {
      const u = await rekordbox.markComments(alts, ALT_MARK);
      marked = u.rows.length;
      if (marked) undo.push(core.historyLog("rb:lib", "rb_alt_mark", { n: marked }, { type: "rbcomment", ...u }));
    } catch (e: any) { markFailed = String(e?.code || e?.message || e); }
  }
  return { name: list.name, added: added.added || 0, missing, repeated, empty, marked, ...(markFailed ? { mark_failed: markFailed } : {}),
           undo, ...(added.skipped ? { also_skipped: added.skipped } : {}) };
}
