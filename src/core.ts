/** DJ HQ core: state, SoundCloud (playlist fetch, track search), file scan +
 *  fuzzy matching, where-to-get-it links, rekordbox tagging, player-compat
 *  conversion, the Downloads inbox and the rekordbox XML export. All file
 *  rewrites go through ffmpeg with an audio-MD5 (tags) or duration (converts)
 *  verification, converts back up the untouched original first, and every
 *  action returns the full view (buildView) the UI renders. */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFile, spawn, ChildProcess } from "child_process";
import { AsyncLocalStorage } from "async_hooks";
import { buildId3v23, carriedFrames, carriedChunks, appendChunks, prependTag, copyAfterTag, readKeyInfo, id3Version, infoFields, id3Names, rewriteLosses,
         pictureTag, replaceTagChunk, rawTagFrames, apicFrame, otherChunks, infoAsFrames, plainPcmCopy, Frame } from "./id3";
import { listEntries, extractEntry, ZipEntry } from "./zip";
import { parseKey, formatKey, sameKey, KEY_FORMATS, KeyFormat } from "./keys";
import { applyTemplate, beatLevels, CueTemplate, DEFAULT_TEMPLATE, nearestBeat, phraseFixes, RuleSuggestion, templateProblem, TEMPLATES_MAX } from "./cuesuggest";
import { applySetOp, applyTemplateOp, PlanTemplate, remapSets, SetRec, TRANS_MAX, trailSlot, UNDOABLE, upgradePlans } from "./sets";
import { migrateKeys } from "./shortcuts";
import * as store from "./store";
import * as notices from "./notices";
import { newUid, isUid } from "./uid";
import { sourceOf, recogniseOther, otherLinkSource } from "./sources";
import type { SourceId, Listed, PlaylistSource, PlaylistRead as SourceRead } from "./sources";
import { ytTitle } from "./sources/youtube";
import { TrackId, isTrackId, idIn, idOut, sourceOfId, scNumber, stateIn, syncsLibrary } from "./trackid";
import type { ScToken } from "./sctoken";
import { statAvailability, placeholderTarget, followUndos, FileAvail, MoveKind } from "./syncfiles";

const AUDIO_EXT = [".wav", ".mp3", ".aiff", ".aif", ".flac", ".m4a", ".ogg"];
export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

/** What a player reads, from Pioneer's manuals: WAV and AIFF (and FLAC and ALAC where it has them,
 *  with the same limits) up to `wavBits` at the rates in `srs`; MP3 and AAC at 32, 44.1 or 48 kHz.
 *  `wext`: it often refuses a WAV with a WAVE_FORMAT_EXTENSIBLE header (every player up to the CDJ-3000). */
export interface Device { label: string; wavBits: number; srs: number[]; flac: boolean; alac: boolean; wext?: boolean; }
const HI = [44100, 48000, 88200, 96000], STD = [44100, 48000];
export const DEVICES: Record<string, Device> = {
  // 16-bit WAV and AIFF only: the owner's XDJ-700 refused 24-bit files, although the manual lists 24-bit
  "xdj-700":     { label: "XDJ-700 / XDJ-1000 / CDJ-2000NXS", wavBits: 16, srs: STD, flac: false, alac: false, wext: true },
  "xdj-xz":      { label: "XDJ-XZ / XDJ-RX3", wavBits: 24, srs: STD, flac: true, alac: false, wext: true },
  "xdj-1000mk2": { label: "XDJ-1000MK2", wavBits: 24, srs: STD, flac: true, alac: true, wext: true },
  "nxs2":        { label: "CDJ-2000NXS2", wavBits: 24, srs: HI, flac: true, alac: true, wext: true },
  "cdj-3000":    { label: "CDJ-3000 / OPUS-QUAD", wavBits: 24, srs: HI, flac: true, alac: true, wext: true },
  // 32-bit WAV and AIFF (integer and float) play on the 3000X: seen on the owner's player, not in a spec sheet.
  // ffmpeg writes every such WAV with a WAVE_FORMAT_EXTENSIBLE header, so the 3000X reads that header too.
  "cdj-3000x":   { label: "CDJ-3000X", wavBits: 32, srs: HI, flac: true, alac: true },
};

// ---------------- ffmpeg binaries ----------------

function tryRequire(mod: string): any {
  try { return require(mod); } catch { return null; }
}
function resolveBin(mod: string, fallback: string): string {
  let p = tryRequire(mod);
  if (p && typeof p === "object") p = p.path;
  if (typeof p === "string") {
    p = p.replace("app.asar", "app.asar.unpacked"); // electron-builder unpacks binaries
    if (fs.existsSync(p)) return p;
  }
  return fallback; // rely on PATH
}
export const FFMPEG = resolveBin("ffmpeg-static", "ffmpeg");
export const FFPROBE = resolveBin("ffprobe-static", "ffprobe");

/** The child processes running now (ffmpeg, ffprobe, xattr): shutdown() ends them, so none
 *  goes on writing a temp file after the app is gone. */
const CHILDREN = new Set<ChildProcess>();
/** Temp files being written right now (a tag or picture write, a convert, a WAV to AIFF copy,
 *  a zip entry staged): shutdown() removes them, the stale-temp sweep leaves them alone. */
const LIVE_TMP = new Set<string>();
function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      CHILDREN.delete(child);
      let code = 0;
      if (err) code = typeof (err as any).code === "number" ? (err as any).code : 1;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
    CHILDREN.add(child);
  });
}
/** a temp file next to a library file; `p` is its path (removed by shutdown() while it is listed) */
const liveTmp = (p: string) => { LIVE_TMP.add(p); return p; };
/** liveTmp, after removing a temp file of that name that a write cut off earlier left behind */
const staleGone = (p: string) => { if (!LIVE_TMP.has(p)) try { fs.unlinkSync(p); } catch { /* none */ } return liveTmp(p); };
const doneTmp = (p: string) => { LIVE_TMP.delete(p); try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { /* ignore */ } };

// ---------------- state ----------------

export interface PlTrack {
  /** text: a SoundCloud track's bare digits, another source's "<source>:<id>" (src/trackid.ts) */
  id: TrackId; title: string; user: string; pub_artist: string | null;
  dur: number; url: string; art: string;
  /** SoundCloud's own length in ms (`dur` is whole seconds, cut down); absent on rows saved by older versions and
   *  of other sources */
  dur_ms?: number;
  /** SoundCloud "Buy"/"Free DL" link set by the uploader; undefined on snapshots
   *  fetched by older versions, null when the track has none */
  buy_url?: string | null; buy_title?: string | null;
  /** official SoundCloud download button is available and has downloads left */
  sc_dl?: boolean;
  /** candidate links found in the description: [url, its line, the line above] */
  desc_links?: [string, string, string][];
  /** ms when this app first saw the track in the playlist; 0 = predates tracking */
  added?: number;
  /** ms when DJ HQ noticed the track is gone from SoundCloud (it answers 404 or 410 for it): the row stays, with
   *  everything SoundCloud said about it, until SoundCloud hands it out again or the user forgets it */
  gone?: number;
  /** SoundCloud called the track private (absent otherwise): its link may come without the secret, which is
   *  never kept apart from it */
  priv?: boolean;
  /** the old uploads this row stands in for (withFormer): kept so the link outlives their rows and a new title */
  was?: Former[];
}
/** An old upload of a row's recording: its id (its file choices stay under it), when DJ HQ found it gone, the names
 *  its files are matched with, and `free`: the DJ sent the new row back to automatic, so it leaves the old pin alone */
export interface Former { id: TrackId; at: number; names: string[]; free?: boolean; }
export interface Playlist {
  title: string; url: string; tracks: PlTrack[];
  /** the service shows only this many tracks of a playlist and doesn't say whether it has more (Apple Music's page) */
  cut?: number;
}

/** One watched folder of the collection. `id` ("r1", "r2", …) stays with the root for its
 *  lifetime and keys the backups of files under it, so paths can change without losing them.
 *  `uid` (uid.ts) is the root's identity on every computer (sync documents, configuration
 *  files): `id` is this computer's and an import renumbers it. Every root has one (ensureUids). */
export interface CollectionRoot {
  id: string; path: string; uid?: string;
  /** also scan the folders inside this root (on for roots that came from a library that scanned them) */
  subfolders?: boolean;
}
/** The music collection: every playlist matches against the files of these folders. The
 *  folder layout belongs to the user; DJ HQ never derives meaning from it. */
export interface Collection {
  roots: CollectionRoot[];
  /** where "Move" puts a file when the playlist has no folder of its own: the folder picked last */
  last_target?: string;
  /** the default move target (Settings > Collection); first root when unset */
  move_target?: string;
}

export interface Library {
  /** `dir`, `dirs` and `subfolders` are the pre-collection shape (one library owned its
   *  folders). They are kept as written for rollback and for resolving old backups, and are
   *  no longer read anywhere else: the collection's roots say what is scanned. */
  id: string; dir: string; url: string; playlist: Playlist | null;
  /** where the playlist comes from; absent: SoundCloud (identifier rule: docs/arch/core.md). Another source's
   *  playlist stays on this computer: never in sync documents nor configuration files */
  source?: SourceId;
  /** the playlist's own move target (opt-in): downloads moved in this playlist's context go here */
  target?: string;
  /** legacy: further folders that belonged to this library before the collection */
  dirs?: string[];
  /** legacy: whether this library's folders were scanned with their subfolders */
  subfolders?: boolean;
  /** tracks added after this (ms) are NEW; set by "Mark all as seen" */
  seen_mark?: number;
  /** file-arrival tracking has been initialised for this library (files present then aren't "new") */
  acq_init?: boolean;
  /** imported from a configuration file before the music was copied here: the folder counts as
   *  "not available" (nothing is pruned) and pins follow the files' spelling on disk as they
   *  turn up, until the user says the copy is complete */
  files_pending?: boolean;
  /** the library's identity on every computer (uid.ts): sync documents and configuration files
   *  name it by this (`id` is this computer's, an import renumbers it). Every library has one
   *  (ensureUids); older states held the exporting computer's local id ("lib1") here */
  uid?: string;
  /** ms when the snapshot last changed by a read from SoundCloud (a fetch that brought something
   *  different, a new link, a track added or removed in Discover): of two snapshots of one
   *  playlist, the one read later is the one to keep */
  snap_at?: number;
  /** earlier main folders of this library (set_dir), newest last, at most 5: the rekordbox
   *  export update (aiff.ts) points tracks that are still listed there at the new folder */
  moved_from?: string[];
  /** earlier main folders that are extra folders of this library now (set_dir to one of its extra
   *  folders swaps the two): removing one from the library adds it to moved_from then */
  former_main?: string[];
  /** backups that Convert WAV files to AIFF made: the WAV's key -> the AIFF's key it became, so
   *  Restore originals can undo that (the WAV back, the AIFF to replaced/, the records back) */
  aiff_from?: Record<string, string>;
  /** ids of libraries joined into this one (the same SoundCloud playlist added twice, syncdocs.joinSame)
   *  or of a removed copy of it (rememberRemoved): their backed-up originals stay under originals/<id>/,
   *  so Restore still reaches them there, and no new library takes such an id (nextLibId) */
  former_ids?: string[];
  /** this computer's: tracks a refresh asked SoundCloud about one by one and still knows nothing certain of,
   *  the longest-waiting turn first. The next refresh asks the ones not listed here before them (lostRows) */
  gone_asked?: TrackId[];
}
/** a new library's id: past every "lib<number>" a library has or had (former_ids), and past the ids
 *  of joined libraries (`retired`: AppState.retired_ids) */
export function nextLibId(libs: Library[], retired: string[] = []): string {
  const n = [...retired, ...libs.flatMap((l) => [l.id, ...(l.former_ids || [])])].filter((id) => /^lib\d+$/.test(id)).map((id) => parseInt(id.slice(3), 10));
  return "lib" + (1 + Math.max(0, ...n));
}
/** where the backups kept under a library id are */
const originalsDir = (id: string): string => path.join(DATA_DIR, "originals", id);
/** are there backups under a library id (whoever's: one removed by an older DJ HQ left its folder too)? */
const hasOriginals = (id: string): boolean => !!DATA_DIR && fs.existsSync(originalsDir(id));
/** size and modification time of a file, "" without one: whether it is still the one seen before
 *  (kept apart from fileStamp, whose whole seconds can't tell a file from one put in its place) */
const exactStamp = (p: string): string => { try { const st = fs.statSync(p); return st.size + ":" + st.mtimeMs; } catch { return ""; } };
/** `lib` gives its id away (it is removed, or joined into another): the folders that the old relative
 *  keys of its backups mean stay known for that id (AppState.backups_of) */
export function keepFolders(st: AppState, lib: Library): void {
  if (!lib.dir || !hasOriginals(lib.id)) return;
  st.backups_of = { ...st.backups_of, [lib.id]: { ...st.backups_of?.[lib.id], dir: lib.dir, dirs: lib.dirs, subfolders: lib.subfolders } };
}
/** AppState.backups_of `files` of a library id: `p` is the file its backups are of, as it was at
 *  `stamp` (exactStamp); "": no record of `p` */
function setStamp(id: string, p: string, stamp: string): void {
  const had = STATE.backups_of?.[id], { [p]: was, ...files } = had?.files || {};
  if ((was || "") === stamp) return;
  if (stamp) files[p] = stamp;
  STATE.backups_of = { ...STATE.backups_of, [id]: { ...had, files } };
}
/** the ids whose record says that `p`, as it is now, is the file their backups are of: asked before
 *  DJ HQ rewrites or converts it (restamp, convertedStamp) */
function stampedIds(p: string): string[] {
  const stamp = exactStamp(p);
  return stamp ? Object.entries(STATE.backups_of || {}).filter(([, b]) => b.files?.[p] === stamp).map(([id]) => id) : [];
}
/** what is known of `p` as it is now, asked before DJ HQ rewrites or converts it (restamp, convertedStamp):
 *  the ids whose backups it is the file of, and the Undo lines of the moves that brought it */
function stamped(p: string): { ids: string[]; moves: any[] } {
  const now = fileStamp(p);
  const moves = now ? Object.values(STATE.history || {}).flat().map((e) => e.undo as any)
    .filter((u) => u?.type === "move" && u.at === p && (u.stamp === now || u.own === now)) : [];
  return { ids: stampedIds(p), moves };
}
/** DJ HQ's own write made `p`: a move that brought the file still knows it (checkMovedFile) */
const ownWrite = (moves: any[], p: string) => { for (const u of moves) u.own = fileStamp(p); };
/** DJ HQ's own rewrite replaced `p`: to the backups of `was` (stamped(p), asked before)
 *  it is still the same file (renameParked). Only once it did: a replace that fails changes nothing */
function restamp(p: string, was: ReturnType<typeof stamped>, made: string[] = []): void {
  for (const id of [...was.ids, ...made]) setStamp(id, p, exactStamp(p));
  ownWrite(was.moves, p);
}
/** a conversion made the file `dst` of `src`: the records of `was` (stamped(src), asked before)
 *  say so of `dst` now, and so do the ids this conversion made a backup of `src` under (`made`) */
function convertedStamp(src: string, dst: string, was: ReturnType<typeof stamped>, made: string[]): void {
  for (const id of was.ids) setStamp(id, src, "");
  for (const id of [...was.ids, ...made]) setStamp(id, dst, exactStamp(dst));
  ownWrite(was.moves, dst);
}
/** `from` was renamed to `to`: the record of an id goes with the file when that is still the one the
 *  record is of (answered true), else it goes */
function followStamp(id: string, from: string, to: string): boolean {
  const had = STATE.backups_of?.[id]?.files?.[from], same = !!had && had === exactStamp(to);   // (a rename keeps size and time)
  if (had) setStamp(id, from, "");
  if (same) setStamp(id, to, had!);
  return same;
}
/** `lib` takes over the backups kept under `ids` (a removed copy of its playlist): they count as
 *  those of a library joined into it (former_ids), and `aiff_from` adds to its own, which wins */
function takeBackups(st: AppState, lib: Library, ids: string[], aiff?: Record<string, string>): void {
  if (!ids.length) return;
  const former = ids.filter((id) => id !== lib.id);
  if (former.length) {   // new arrays: the ones before may be the live state's (sync.stateCopy)
    lib.former_ids = [...new Set([...(lib.former_ids || []), ...former])];
    st.retired_ids = [...new Set([...(st.retired_ids || []), ...former])];
  }
  if (aiff) lib.aiff_from = { ...aiff, ...lib.aiff_from };
}
/** `lib` is here while backups are still remembered for its link (`key`) as a removed playlist's
 *  (AppState.removed_libs, a copy removed by an earlier DJ HQ): it takes over those no other
 *  library has, and the entry goes */
function reclaimRemoved(st: AppState, lib: Library, key: string): void {
  const removed = st.removed_libs || {};
  if (!Object.prototype.hasOwnProperty.call(removed, key)) return;
  const { [key]: had, ...rest } = removed;
  const taken = new Set(st.libraries.filter((l) => l !== lib).flatMap((l) => [l.id, ...(l.former_ids || [])]));
  takeBackups(st, lib, had.ids.filter((id) => !taken.has(id) && hasOriginals(id)), had.aiff_from);
  st.removed_libs = Object.keys(rest).length ? rest : undefined;   // (there, and empty: replaceState)
}
/** a playlist is being removed: the ids its backups are under are remembered for its link
 *  (AppState.removed_libs), next to those remembered for it already (a second copy of the same
 *  playlist removed before), and no other removed playlist claims them any more. While another
 *  copy of the playlist is here, that one takes them over instead (takeBackups). An id another
 *  library has by now (an entry can stay after the playlist was added again) goes to neither:
 *  those backups are that library's */
export function rememberRemoved(st: AppState, lib: Library): void {
  const key = libraryKey(lib);
  if (!key) return;   // it can't be recognised when it is added again
  keepFolders(st, lib);
  const ids = [lib.id, ...(lib.former_ids || [])];
  const out: NonNullable<AppState["removed_libs"]> = {};   // a new object: the one before may be the live state's (sync.stateCopy)
  const theirs = new Set(st.libraries.filter((l) => l !== lib).flatMap((l) => [l.id, ...(l.former_ids || [])]));
  const kept = ids.filter((id) => !theirs.has(id) && hasOriginals(id));
  let aiff = lib.aiff_from;
  for (const [k, e] of Object.entries(st.removed_libs || {})) {
    const left = e.ids.filter((id) => !ids.includes(id) && (k !== key || (!theirs.has(id) && hasOriginals(id))));
    if (!left.length) continue;
    if (k !== key) { out[k] = { ...e, ids: left }; continue; }
    kept.push(...left);
    if (e.aiff_from) aiff = { ...e.aiff_from, ...aiff };
  }
  const stays = st.libraries.find((l) => l !== lib && libraryKey(l) === key);
  if (stays) takeBackups(st, stays, kept, aiff);
  else if (kept.length) out[key] = { ids: kept, ...(aiff ? { aiff_from: aiff } : {}) };
  st.removed_libs = Object.keys(out).length ? out : undefined;   // (there, and empty: replaceState)
}
/** the ids of a playlist that is being added (`key`: its libraryKey): the ones it had when it was
 *  removed, with the backups under them, where no other library has them; else a new id, never one
 *  that has backups on disk (Clean up in the new playlist would delete another one's originals) */
export function newLibIds(st: AppState, key: string | null): Pick<Library, "id" | "former_ids" | "aiff_from"> {
  const removed = st.removed_libs || {}, retired = st.retired_ids || [];
  const had = key && Object.prototype.hasOwnProperty.call(removed, key) ? removed[key] : null;
  const taken = new Set(st.libraries.flatMap((l) => [l.id, ...(l.former_ids || [])]));
  const free = (had?.ids || []).filter((id) => !taken.has(id));
  let id = free.find((x) => !retired.includes(x));
  if (!id) {
    const reserved = [...retired, ...Object.values(removed).flatMap((e) => e.ids)];
    while (hasOriginals(id = nextLibId(st.libraries, reserved))) reserved.push(id);
  }
  const former = free.filter((x) => x !== id);
  return { id, ...(former.length ? { former_ids: former } : {}), ...(free.length && had?.aiff_from ? { aiff_from: { ...had.aiff_from } } : {}) };
}

// dur_cache entry: [size, mtime, duration, [codec, sr, bits], [artist, title, genre], [key, pn, info, id3, pic, ver]]
// info: a WAV's LIST/INFO [artist, title], null without one (and for other formats);
// id3: a WAV's ID3 chunk [artist, title] (ffprobe doesn't show them next to INFO);
// pic: the ID3 tag holds a picture; ver: that tag's version (0 = none), for Add cover art.
// (entries written before the key was read have five elements, and older ones lack the
// later fields: scanFolder adds those from the file's tags alone, without a new ffprobe run)
type CacheEntry = [number, number, number, [string, number, number], [string, string, string],
  [string | null, boolean | null, ([string, string] | null)?, ([string, string] | null)?, boolean?, number?, boolean?]?];

/** a removed playlist's entry of AppState.removed_libs */
type RemovedLib = { ids: string[]; aiff_from?: Record<string, string> };
/** One kept original (AppState.conversions): the run that made it (`run`; a file converted on its
 *  way into the collection: "move-<day>"), when, what asked for it (Prepare's Convert for a player,
 *  the conversion rules, a move), the player it was for, and the file's path before (`from`: where
 *  the original goes back to) and after (`to`). `pending`: see PutAway */
export interface Conversion { run: string; at: number; kind: "player" | "rules" | "move"; device?: string; from: string; to: string; root?: string; pending?: string; }

/** A file DJ HQ put away into originals/<lib>/replaced/ (AppState.put_away): one a delete took out of the collection,
 *  or one a file from the downloads folder replaced. `run`: the request that did it (Restore originals groups by it),
 *  `lib`: whose originals folder holds it, `from`: where it was. `snap`: what DJ HQ remembered of a deleted file.
 *  `pending`: set while a file is being moved into or out of this backup, to the move's other file (settlePending) */
export interface PutAway { kind: "deleted" | "replaced"; at: number; run: string; lib: string; from: string; snap?: Snap; pending?: string; }

export interface InboxMark { size: number; at: number; not?: TrackId[]; spare?: TrackId; }

export interface AppState {
  libraries: Library[];
  active: string | null;
  /** ids of libraries that were joined into another (Library.former_ids), kept when that one is
   *  removed too: their backups are still in originals/<id>/, so no new library takes such an id */
  retired_ids?: string[];
  /** removed playlists whose backups are still under originals/<id>/: the link key (libraryKey) -> those
   *  ids (and Library.aiff_from), so the same playlist added again finds its originals and no other
   *  one gets them (rememberRemoved, newLibIds); none while a copy of the playlist is here, which has
   *  them as its own. A rename reaches them (renameOne). Assigned whole, never changed in place */
  removed_libs?: Record<string, RemovedLib>;
  /** the uids of never-read playlists the first-run wizard took out as the last one: this computer's own
   *  choice, never exported or synced. Sync keeps such a playlist in the folder's index (reconcileDoc) even
   *  when another playlist is added before the next sync; it ends once the playlist is back or the folder no
   *  longer names it. Assigned whole, never changed in place */
  setup_removed?: string[];
  /** what is known of the backups under a library id. `dir`, `dirs`, `subfolders`, once the id
   *  changed hands (a playlist removed, joined into another): as in the Library that had it, which
   *  its old relative backup keys are read with (foldersOf). `files`: the files its backups are of
   *  -> their exactStamp, taken when DJ HQ made the backup (or Restore put it back) and kept through
   *  DJ HQ's own rewrites, conversions and renames; a rename of a removed playlist's file asks it
   *  (renameParked). This computer's only. Assigned whole, never changed in place */
  backups_of?: Record<string, Partial<OldFolders> & { files?: Record<string, string> }>;
  /** which conversion left each kept original (noteConversion), by the backup's path under
   *  originals/ with "/" (backupId); Restore originals lists them by conversion. Of this computer
   *  only, never synced. Assigned whole, never changed in place */
  conversions?: Record<string, Conversion>;
  /** the files deletes and replacements put away, by the backup's path under originals/ with "/" (backupId), until
   *  Restore originals puts them back or the backups are emptied; no limit of the history applies to them. Of this
   *  computer only, never synced or exported. Assigned whole, never changed in place */
  put_away?: Record<string, PutAway>;
  /** the WAV-to-AIFF records (Library.aiff_from) of the files in no playlist, whose originals are kept under
   *  originals/_loose/ (looseLib). Of this computer only. Assigned whole, never changed in place */
  loose_aiff_from?: Record<string, string>;
  /** the music collection (see Collection); absent only in a pre-collection state, filled by migration */
  collection?: Collection;
  dur_cache: Record<string, any[]>;
  overrides: Record<string, string>;
  /** artist / title typed in or swapped by hand, keyed by track id or "x:" + path; win
   *  over the derived ones. `ok` (artist and title empty) records a derived name the user
   *  kept as it is in Check names: nameSig of the values confirmed, so it lapses by
   *  itself if the derivation ever changes. `file`: nameSig of the different name the
   *  file had when the user kept DJ HQ's (that difference was seen, so it no longer asks
   *  for a look; a new one does). */
  edits: Record<string, { artist: string; title: string; ok?: string; file?: string }>;
  /** manual file assignment: track id -> file name ("" = forced no file) */
  assigned: Record<string, string>;
  /** track ids whose assigned entry the user picked in the match dialog (the others come from
   *  a download moved in or a found file): only these show "Matched by hand" */
  by_hand: Record<string, true>;
  /** "Not this file": track id -> the file names the auto-match never gives that track again */
  rejected: Record<string, string[]>;
  /** "This is it" on an uncertain auto-match: track id -> the file name the user confirmed.
   *  It counts only while the auto-match still picks that file. */
  match_ok: Record<string, string>;
  /** files a Free DL saved into the downloads folder: absolute path (the file, or the zip) ->
   *  the track whose link it came from. The inbox gives the file to that track instead of
   *  guessing by its name, and the move into the collection pins it there. The move keeps the
   *  record under the file's collection path (dropped when that file is gone): the auto-match
   *  never asks about the length of a file its track's own Free DL brought (MATCH_DOUBT). */
  dl_origin?: Record<string, DlOrigin>;
  /** "Don't show" on a download that matches nothing (setInboxHidden): its key in the downloads folder
   *  (inboxKey) -> its size then (the zip's, for audio inside a zip). It stays off Not in the playlist
   *  and shows under Hidden; the entry goes when the file leaves the folder or changes size. */
  inbox_hidden?: Record<string, { size: number; at: number; id?: TrackId }>;
  /** what was said of downloads, by their key in the folder (inboxKey): the tracks a file is not (`not`), and the
   *  track another file was moved in for while this one stayed (`spare`); forgotten like inbox_hidden. Of this
   *  computer only, never synced */
  inbox_marks?: Record<string, InboxMark>;
  /** by path: when a file came, where a rewrite of DJ HQ couldn't keep its creation date. Of this computer only */
  file_added?: Record<string, number>;
  /** "Free DL doesn't work now": track id -> the free links hidden for it (setDlDead) */
  dl_dead?: Record<string, { urls: string[]; at: number }>;
  /** "Not on SoundCloud" on a collection file in no playlist (setNoSc): "x:" + its path -> when.
   *  Find all skips it and its row stops offering Find; finding a track for it takes the mark off. */
  no_sc?: Record<string, { at: number }>;
  /** What Find all (and no other search) saw for a collection file in no playlist: "x:" + its path -> when it
   *  looked (`at`), the query it used (`q`, extraQuery) and the best candidates, best score first, at most
   *  LOOK_KEEP (none, or none that scores 0.5, = nothing plausible on SoundCloud). The row shows what is left to
   *  decide from it and Find opens with it; it counts only while `q` is the file's current query (the name was
   *  not edited since). On this computer only: never synced, never exported. Follows renames and moves, goes
   *  with a deleted file (Undo brings it back). `in_playlist` is not kept: it is worked out when the record is read. */
  sc_look?: Record<string, ScLook>;
  /** the last actions per track ("t:" + id) and per file ("f:" + key), with their Undo (logAction) */
  history?: Record<string, HistEntry[]>;
  /** the sets of the Set builder page, by id (src/sets.ts), their tracks by absolute path: this computer only,
   *  never synced or exported (replaceState keeps them, an import or a sync brings none) */
  sets?: Record<string, SetRec>;
  /** the saved set plans of the Set builder page, not bound to a set: this computer only, as the sets are */
  set_plans?: PlanTemplate[];
  /** SoundCloud track picked for a local file that isn't in the playlist, keyed "x:" + path */
  found: Record<string, Found>;
  /** "not available now": track id -> the links it had when marked; cleared when they change */
  na: Record<string, { sig: string; at: number }>;
  /** what Bandcamp has for a track (see bandcamp.ts), by track id; without a url: looked up at `at`
   *  under the name `sig` and not found. `free`: a free download there. `no`: pages the user said
   *  are not this track */
  bandcamp?: Record<string, { at: number; sig: string; v?: number; url?: string; title?: string; free?: true; no?: string[] }>;
  /** the link on the release card of a track's new SoundCloud page ("LA MENTE · Digital · FREE DL"),
   *  by track id: read from the page while it is open in Discover (see scCardSeen), since api-v2
   *  does not have it (SoundCloud serves it only through its GraphQL API, Track.buyModule.item:
   *  {type, title, link, linkTitle, price, ...}). `title`: the words on the card's button */
  sc_card?: Record<string, { url: string; title: string; at: number }>;
  /** folder watched for fresh downloads; default ~/Downloads */
  inbox_dir?: string;
  /** user settings (see getSettings) */
  settings?: { auto_move?: boolean; refresh_min?: number; like_on_add?: boolean; sc_open?: "discover" | "browser";
               /** WAV files DJ HQ moves into a library become AIFF files (wavToAiff); off by default */
               aiff_auto?: boolean;
               /** false: SoundCloud is turned off (scOn); nothing stored: on */
               sc_enabled?: boolean;
               /** the Keys page: how a key is written into a file's tag, and how notes are named */
               key_format?: "camelot" | "musical" | "openkey"; key_names?: "pl" | "us" | "hybrid" | "both";
               wave_style?: "3band" | "rgb" | "blue";
               cue_view?: "color" | "classic"; cue_colors?: string[]; grid_round?: boolean;
               /** Track analysis, waveforms: a marker at each bar start (default on) and a second colour every Nth bar
                *  (0 = none, 4, 8, 16 or 32; default 8); shared like the other waveform settings */
               bar_marks?: boolean; bar_phrase?: number;
               /** Track analysis: cue changes go into rekordbox by themselves (rekordbox closed) */ cue_autosave?: boolean;
               /** Track analysis: suggested cues are asked for when a file is opened on Grid & cues (this computer only) */ cue_suggest?: boolean;
               /** Track analysis, Suggest cues: the user's cue templates, the active one's id (none or unknown: the built-in
                *  "default") and a template per playlist (library uid -> template id); shared between computers */
               cue_templates?: CueTemplate[]; cue_template?: string; cue_template_libs?: Record<string, string>;
               /** the file conversion rules (convertRules): flac / alac "auto" | "aiff" | "wav" | "keep",
                *  other (lossy, only when the player can't read it) "aiff" | "wav" | "keep", aiff "keep" | "wav";
                *  v: 2 once saved by the rules card (older values meant "only when the player can't read it") */
               convert_rules?: { flac?: string; alac?: string; other?: string; aiff?: string; v?: number };
               /** what happens to the original a conversion by the "always" rules replaced (Prepare's
                *  Convert for a player always keeps it): "keep" (the backups; the default), "trash"
                *  (the system's trash) or "delete" */
               originals?: string;
               /** `originals` was chosen or checked on this computer (it is never shared or exported) */
               originals_local?: boolean;
               /** look for missing tracks on Bandcamp in the background; on unless false */
               bandcamp?: boolean;
               /** days until a track not found there is looked up again; 0 = never (default 14) */
               bandcamp_days?: number;
               /** the rekordbox collection connection (src/rekordbox.ts): the switch and what still
                *  waits to be written into rekordbox's database (new files, renames, changed files),
                *  whether it waits for the user (`held`) and what to do with new tracks (`analysis`;
                *  absent: ask) */
               rekordbox?: { on?: boolean; pending?: string[]; renames?: { from: string; to: string }[]; changed?: string[];
                             held?: boolean; analysis?: "add" | "skip"; sync_min?: number } };
  /** probe results for audio inside zips in the downloads folder: "<zip path>|<entry>|<size>" -> [dur, fmt, tags] */
  zip_cache?: Record<string, [number, [string, number, number], [string, string, string]]>;
  /** "<lib id>:<track id>" -> ms when a file for the track first turned up (0 = predates tracking) */
  acquired: Record<string, number>;
  client_id: string | null;
  device: string;
}

/** An error the UI can show in the user's language: a short stable code plus English text. */
export const appError = (code: string, text: string, vars?: Record<string, unknown>) =>
  Object.assign(new Error(text), { code, ...(vars ? { vars } : {}) });

/** One entry of a per-file error list (view.*.error_items, next to the plain `errors` strings):
 *  the file, the error's code and vars when it has them, its English text, and `named` when the
 *  text names the file itself (the UI then shows it alone, else "name: text"). */
export interface ErrorItem { name: string; code?: string; vars?: Record<string, unknown>; text: string; named?: boolean; }
export const errItem = (name: string, e: any): ErrorItem => {
  const text = String(e?.message || e);
  return { name, text, ...(typeof e?.code === "string" && /^[a-z][a-z0-9_]*$/.test(e.code) ? { code: e.code } : {}),
           ...(e?.vars && typeof e.vars === "object" ? { vars: e.vars } : {}), ...(text.startsWith(name + ":") ? { named: true } : {}) };
};

let DATA_DIR = "";
let CAN_PICK = false;
let CAN_REVEAL = false;
export let STATE: AppState;

export function init(dataDir: string, canPick: boolean, canReveal = false): void {
  DATA_DIR = dataDir;
  CAN_PICK = canPick;
  CAN_REVEAL = canReveal;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  notices.init(DATA_DIR, writeFileAtomic);
  // throws {code: "db_in_use"} when another DJ HQ has this data folder open
  const r = store.open(DATA_DIR, (st) => stateIn(withDefaults(st)));
  STATE = r.state;
  STATE_PROBLEM = r.problem;
  SAVE_BLOCKED = r.blocked;
  try { migrateToCollection(); }
  catch (e: any) { console.error("DJ HQ could not migrate to the collection model: " + String(e?.message || e)); }
  try { if (buildPutAway()) saveState(); }
  catch (e: any) { console.error("DJ HQ could not list the files it put away: " + String(e?.message || e)); }
  try { if (canSave() && settlePending()) saveState(); }
  catch (e: any) { console.error("DJ HQ could not finish a move it was stopped in: " + String(e?.message || e)); }
  // roots and libraries saved before they had uids get theirs now (no schema change: both
  // live in JSON rows). While nothing may be saved they exist in memory only, so nothing that
  // needs them to last (sync) may run then.
  try { if (ensureUids(STATE) && !SAVE_BLOCKED) saveState(); }
  catch (e: any) { console.error("DJ HQ could not save the new folder and playlist uids: " + String(e?.message || e)); }
  try { migrateKeyPrefs(); }
  catch (e: any) { console.error("DJ HQ could not update its keyboard shortcuts: " + String(e?.message || e)); }
  if (!exitHooked) { exitHooked = true; process.on("exit", shutdown); }
}
let exitHooked = false;

/** One-time: keyboard shortcuts saved by DJ HQ 3.7 and older name this computer's own primary
 *  modifier (Cmd on a Mac, Ctrl elsewhere); it becomes Mod, so the set means the same on every
 *  computer (src/shortcuts.ts). A set already marked with its format is left as it is, so this
 *  runs once per set, also when the set came from a computer of another kind. While nothing may be
 *  saved the change is only in memory and is made again at the next start. True when it changed. */
export function migrateKeyPrefs(platform: string = process.platform): boolean {
  const r = migrateKeys(getPrefs().keys, platform);
  if (r.changed) setPrefs({ keys: r.keys });
  return r.changed;
}

/** One-time move to the collection model: the libraries' folders become the collection's
 *  roots, every file key (pins, aiff_from) becomes the file's absolute path, and each
 *  library keeps its old main folder as its move target, so moves behave as before. The
 *  database is snapshotted to backups/ first; the migration itself is idempotent (it only
 *  runs while the state has no collection) and all-or-nothing in memory before one save. */
export function migrateToCollection(): void {
  if (STATE.collection) return;
  if (!STATE.libraries.length) { STATE.collection = { roots: [] }; if (!SAVE_BLOCKED) saveState(); return; }
  if (SAVE_BLOCKED) return;   // nothing may be written this session; try again next launch
  try {
    const bdir = path.join(DATA_DIR, "backups");
    fs.mkdirSync(bdir, { recursive: true });
    backupDb(path.join(bdir, new Date().toISOString().replace(/[:.]/g, "-") + "-before-collection.djhq.db"));
  } catch (e: any) { console.error("DJ HQ could not back up its database before the collection migration: " + String(e?.message || e)); return; }
  // the roots: every folder of every library, deduplicated; a folder inside another root
  // that scans its subfolders is covered by it and dropped
  let nextId = 1;
  const roots: CollectionRoot[] = [];
  for (const lib of STATE.libraries)
    for (const d of legacyDirs(lib)) {
      if (roots.some((r) => sameDir(r.path, d))) continue;
      roots.push({ id: "r" + nextId++, uid: newUid(), path: path.resolve(d), ...(lib.subfolders ? { subfolders: true } : {}) });
    }
  const covered = (r: CollectionRoot) => roots.some((o) => o !== r && o.subfolders && insideDir(r.path, o.path));
  const kept = roots.filter((r) => !covered(r));
  // pins and aiff_from move from library-relative keys to absolute paths; the owning library
  // of a pin is the one whose playlist holds the track (the first, if ever two do)
  const owner = new Map<TrackId, Library>();
  for (const lib of STATE.libraries)
    for (const t of lib.playlist?.tracks || [])
      if (!owner.has(t.id)) owner.set(t.id, lib);
  let pins = 0, moved = 0;
  for (const [tid, key] of Object.entries(STATE.assigned)) {
    if (!key || path.isAbsolute(key)) continue;
    pins++;
    const lib = owner.get(tid);
    if (!lib) continue;
    STATE.assigned[tid] = legacyLibPath(lib, key);
    moved++;
  }
  for (const lib of STATE.libraries) {
    if (lib.aiff_from) {
      const af: Record<string, string> = {};
      for (const [a, b] of Object.entries(lib.aiff_from))
        af[path.isAbsolute(a) ? a : legacyLibPath(lib, a)] = path.isAbsolute(b) ? b : legacyLibPath(lib, b);
      lib.aiff_from = af;
    }
    lib.target = lib.dir;   // moves keep landing where they always did
  }
  STATE.collection = { roots: kept };
  saveState();
  console.log(`DJ HQ moved to the collection model: ${kept.length} root folder(s), ${moved} of ${pins} pins rekeyed`);
}

/** Set when the saved data could not be used at launch; the view carries it (state_problem)
 *  so the UI can say so. "state_unreadable": the file (state.json of an older version, or the
 *  database) was moved aside to `file` and the app started fresh; "state_unreadable_kept": it
 *  could not be moved either, so it stays where it is and nothing is saved this session;
 *  "state_newer": the database was saved by a newer version (shown, never written);
 *  "state_import_failed": state.json couldn't be moved into the database (it is used as it is,
 *  nothing is saved, the next launch tries again); "state_store_failed": the database can't be
 *  opened, created or written at `file` (nothing is saved); "state_db_replaced": the database
 *  was moved aside to `file` and the state.json next to it loaded instead (now at `from`);
 *  "state_json_ignored": a state.json written after the database took over is left unused at
 *  `file` (saving goes on). */
let STATE_PROBLEM: { code: string; file: string; from?: string } | null = null;
let SAVE_BLOCKED = false;
export const stateProblem = () => STATE_PROBLEM;

/** Every key the code reads without a check, filled in (older state files, an imported one). */
export function withDefaults(st: any): AppState {
  st.libraries = st.libraries || [];
  st.active = st.active ?? null;
  st.dur_cache = st.dur_cache || {};
  st.overrides = st.overrides || {};
  st.edits = st.edits || {};
  st.assigned = st.assigned || {}; // older state files predate manual matching
  st.by_hand = st.by_hand || {};
  st.rejected = st.rejected || {};
  st.match_ok = st.match_ok || {};
  st.found = st.found || {};
  st.na = st.na || {};
  st.bandcamp = st.bandcamp || {};
  st.acquired = st.acquired || {};
  st.settings = st.settings || {};
  st.zip_cache = st.zip_cache || {};
  st.client_id = st.client_id ?? null;
  st.device = st.device || "xdj-700";
  return st;
}
/** Give every collection root and every library its uid (uid.ts), once: a missing one, one that
 *  isn't a uid (an older configuration file put the exporting computer's "lib1" there) or one
 *  that an earlier root (library) of the state has already gets a new one. The identities sync
 *  documents and configuration files use; the local ids ("r1", "lib1") stay as they are.
 *  Returns whether anything changed (the caller saves). */
export function ensureUids(st: AppState): boolean {
  let changed = false;
  const fix = (list: { uid?: string }[]) => {
    const seen = new Set<string>();
    for (const o of list) {
      if (!o || typeof o !== "object") continue;
      if (!isUid(o.uid) || seen.has(o.uid)) {
        let u = newUid();
        while (seen.has(u)) u = newUid();
        o.uid = u;
        changed = true;
      }
      seen.add(o.uid!);
    }
  };
  fix(Array.isArray(st.collection?.roots) ? st.collection!.roots : []);
  fix(Array.isArray(st.libraries) ? st.libraries : []);
  return changed;
}
/** Told after a save of the state that wrote something, and after every save of the preferences
 *  (src/sync.ts pushes what is shared to the sync folder, debounced). Never throws into the save. */
let SAVE_HOOK: (() => void) | null = null;
export function setSaveHook(fn: (() => void) | null): void { SAVE_HOOK = fn; }
/** Asked before a folder becomes a collection root (src/sync.ts: never in or around the sync
 *  folder while sync is on); throws an appError to refuse it. */
let ROOT_GUARD: ((dir: string) => void) | null = null;
export function setRootGuard(fn: ((dir: string) => void) | null): void { ROOT_GUARD = fn; }
function saved(): void { if (SAVE_HOOK) try { SAVE_HOOK(); } catch { /* never the save's problem */ } }
/** told when SoundCloud is switched off or on (Settings, sync, an import): the app closes Discover then */
let SC_HOOK: ((on: boolean) => void) | null = null;
let scSeen = true;
export function setScSwitchHook(fn: ((on: boolean) => void) | null): void { SC_HOOK = fn; scSeen = scOn(); }
function noteScSwitch(): void {
  if (scOn() === scSeen) return;
  scSeen = scOn();
  try { SC_HOOK?.(scSeen); } catch (e) { console.error("[sc switch]", e); }
}

/** Write the changes since the last save to the database (only the rows that changed). The save
 *  hook hears of it only when a row changed: every scan ends with a save, and where nothing
 *  watches the collection every view scans, so a hook told of saves that changed nothing
 *  kept sync "syncing" (a change pending) after each view, for nothing to push. */
export function saveState(): void {
  noteScSwitch();
  if (SAVE_BLOCKED) return;
  if (store.save(STATE) > 0) saved();
}
/** false while nothing may be saved (see STATE_PROBLEM) */
export const canSave = () => !SAVE_BLOCKED && store.canSave();
/** UI preferences (theme, "tour seen", dismissed update): kept in the database next to the state */
export const getPrefs = () => store.getPrefs();
export const setPrefs = (patch: Record<string, unknown>) => { const r = store.setPrefs(patch); saved(); return r; };
/** a consistent copy of the database (state and preferences) at `dst` */
export const backupDb = (dst: string) => store.snapshot(dst);
/** close the database (quit); every save is already on disk, this releases the lock */
export function shutdown(): void {
  // a quit in the middle of a file write: no catch block runs, so the child processes are
  // ended and the temp files removed here (synchronously: the process is on its way out)
  for (const c of CHILDREN) { try { c.kill("SIGKILL"); } catch { /* ignore */ } }
  CHILDREN.clear();
  for (const p of LIVE_TMP) { try { fs.unlinkSync(p); } catch { /* ignore */ } }
  LIVE_TMP.clear();
  store.close();
}

/** Bumped whenever STATE is replaced as a whole (an import): a view that was being built
 *  from the old state starts over instead of pruning the new one with the old folders. */
let STATE_GEN = 0;
/** Put a whole new state in place (configuration import): written first (one transaction),
 *  then swapped in one synchronous step, so no request ever sees half of it. Refused while
 *  nothing may be saved: an import must not write over data that couldn't be read. Returns
 *  the way back: the previous state written and in place again. `ownSets`: `next.sets` is the one to keep
 *  (a copy of the old ones with their files moved to other folders), not the old state's. */
export function replaceState(next: AppState, ownSets = false): () => void {
  if (SAVE_BLOCKED) throw appError("store_blocked", "DJ HQ can't save right now, so nothing was imported");
  const prev = STATE;
  ensureUids(next);   // whatever built it (an import, sync), every root and library has its uid
  if (prev.retired_ids) next.retired_ids = [...new Set([...(next.retired_ids || []), ...prev.retired_ids])];
  // (a sync that emptied it leaves it there, undefined: only a state that never had it takes the old one's)
  if (!("removed_libs" in next) && prev.removed_libs) next.removed_libs = prev.removed_libs;
  if (!("setup_removed" in next) && prev.setup_removed) next.setup_removed = prev.setup_removed;
  if (!next.backups_of && prev.backups_of) next.backups_of = prev.backups_of;
  if (!next.conversions && prev.conversions) next.conversions = prev.conversions;   // the originals stay on this computer
  if (!next.put_away && prev.put_away) next.put_away = prev.put_away;   // as do the files put away
  if (!next.inbox_marks && prev.inbox_marks) next.inbox_marks = prev.inbox_marks;   // and what was said of downloads
  if (!next.file_added && prev.file_added) next.file_added = prev.file_added;
  if (!next.loose_aiff_from && prev.loose_aiff_from) next.loose_aiff_from = prev.loose_aiff_from;
  if (!next.sc_look && prev.sc_look) next.sc_look = prev.sc_look;   // what Find all saw is this computer's (pruned by the next view where a file is gone)
  if (prev.sets && !ownSets) next.sets = prev.sets;   // neither an import nor a sync brings sets (an import that moved folders brings them remapped: ownSets)
  if (prev.set_plans) next.set_plans = prev.set_plans;   // the saved set plans hold no path and always stay
  store.save(next);
  STATE = next;
  STATE_GEN++;
  // the roots may be others now: the index of the collection (kept while a watcher runs) is from the old
  // ones, and rule E would pull a pin on a file of the new folder back to the old folder's copy
  collDirty();
  saved();
  noteScSwitch();
  return () => {
    store.save(prev);
    STATE = prev;
    STATE_GEN++;
    collDirty();
    saved();
    noteScSwitch();
  };
}
export const dataDir = () => DATA_DIR;

/** Write a whole file so that a crash or power cut leaves either the old or the new
 *  version, never half of one: write a temp file next to it, flush it, rename it over. */
export function writeFileAtomic(p: string, text: string | Buffer, mode = 0o644): void {
  const tmp = p + ".tmp";
  const fd = fs.openSync(tmp, "w", mode);
  try {
    if (mode !== 0o644) try { fs.fchmodSync(fd, mode); } catch {}   // a leftover temp file keeps its old mode
    fs.writeFileSync(fd, text);
    try { fs.fsyncSync(fd); } catch {}
  } finally { fs.closeSync(fd); }
  try { fs.renameSync(tmp, p); }
  catch (e: any) {
    // Windows replaces the target too, but fails while something (a virus scanner, a
    // backup or sync client) holds it open: wait a moment and try once more.
    const busy = e?.code === "EPERM" || e?.code === "EBUSY" || e?.code === "EACCES";
    try {
      if (!busy) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      fs.renameSync(tmp, p);
    } catch (e2) {
      try { fs.unlinkSync(tmp); } catch {}
      throw e2;
    }
  }
}

/** Settings > Bandcamp: how often a track that was not found is looked up again (days, 0 = never) */
export const BANDCAMP_DAYS = [1, 3, 7, 14, 30, 0];
export const REFRESH_CHOICES = [5, 15, 30, 60, 120];
/** the user's cue templates as saved: the valid ones, at most TEMPLATES_MAX, none called "default", ids once */
export function cueTemplates(): CueTemplate[] {
  const l = STATE.settings?.cue_templates, seen = new Set<string>();
  if (!Array.isArray(l)) return [];
  return l.filter((t) => !templateProblem(t) && t.id !== DEFAULT_TEMPLATE.id && !seen.has(t.id) && !!seen.add(t.id)).slice(0, TEMPLATES_MAX);
}
/** the ids a cue template can have now, the built-in first */
const templateIds = (): string[] => [DEFAULT_TEMPLATE.id, ...cueTemplates().map((t) => t.id)];
/** the active cue template's id: the saved one when it exists, else "default" */
export function cueTemplateId(): string {
  const id = STATE.settings?.cue_template;
  return typeof id === "string" && templateIds().includes(id) ? id : DEFAULT_TEMPLATE.id;
}
/** each playlist's own cue template (library uid -> template id), the ones that exist */
export function cueTemplateLibs(): Record<string, string> {
  const m = STATE.settings?.cue_template_libs, ids = templateIds(), out: Record<string, string> = {};
  if (m && typeof m === "object" && !Array.isArray(m)) for (const [k, v] of Object.entries(m)) if (/^[a-z0-9-]{1,64}$/i.test(k) && typeof v === "string" && ids.includes(v)) out[k] = v;
  return out;
}
const cueTemplateById = (id: string): CueTemplate => cueTemplates().find((t) => t.id === id) || DEFAULT_TEMPLATE;
/** What the Settings page shows and edits. inbox_dir is kept top-level for older state files. */
/** how often (in bars) the waveforms colour a bar marker differently: 0 = never */
export const BAR_PHRASES = [0, 4, 8, 16, 32];
export function getSettings(): any {
  const s = STATE.settings || (STATE.settings = {});
  return {
    inbox_dir: inboxDir(), inbox_default: path.join(os.homedir(), "Downloads"), inbox_custom: !!STATE.inbox_dir,
    auto_move: !!s.auto_move, refresh_min: REFRESH_CHOICES.includes(s.refresh_min || 0) ? s.refresh_min : 15,
    like_on_add: !!s.like_on_add,
    sc_open: s.sc_open === "browser" ? "browser" : "discover",
    aiff_auto: !!s.aiff_auto,
    sc_enabled: s.sc_enabled !== false,
    /** the user (or the wizard) has chosen it */
    sc_choice: typeof s.sc_enabled === "boolean",
    convert_rules: convertRules(), originals: originalsPolicy(), can_trash: !!TRASH,
    key_format: keyFormat(), key_names: keyNames(),
    wave_style: (["3band", "rgb", "blue"] as const).find((x) => x === s.wave_style) || "3band",
    cue_view: s.cue_view === "classic" ? "classic" : "color", cue_colors: cueColors(), grid_round: s.grid_round !== false, cue_autosave: !!s.cue_autosave, cue_suggest: !!s.cue_suggest,
    bar_marks: s.bar_marks !== false, bar_phrase: BAR_PHRASES.includes(s.bar_phrase as number) ? (s.bar_phrase as number) : 8,
    cue_templates: cueTemplates(), cue_template: cueTemplateId(), cue_template_libs: cueTemplateLibs(), cue_template_default: DEFAULT_TEMPLATE,
    bandcamp: s.bandcamp !== false,
    bandcamp_days: BANDCAMP_DAYS.includes(s.bandcamp_days ?? -1) ? s.bandcamp_days : 14,
    data_dir: DATA_DIR,
  };
}

/** The raw saved settings, untyped, for an addon's one-time migration of keys the app no longer
 *  reads. The addon loads before the state does, so this may be empty. */
export function legacySettings(): Readonly<Record<string, unknown>> {
  return (STATE && STATE.settings) || {};
}

/** Every free-download link in the library, with the track it belongs to. */
export function freeLinks(): Array<{ url: string; trackId: number }> {
  const out: Array<{ url: string; trackId: number }> = [];
  for (const lib of (STATE && STATE.libraries) || []) for (const t of lib.playlist?.tracks || []) {
    const trackId = scNumber(t.id);   // the host API speaks SoundCloud's numbers; another source's track has no free links
    if (trackId === null) continue;
    if (t.buy_url) out.push({ url: t.buy_url, trackId });
    for (const [url] of t.desc_links || []) out.push({ url, trackId });
    const card = STATE.sc_card?.[String(t.id)];
    if (card) out.push({ url: card.url, trackId });
  }
  return out;
}

/** The feature switch for developer mode, handed to an addon (AddonHost.devMode). Only when the
 *  environment has DJ_HQ_DEVELOPER_MODE=true (also 1 / yes / on; the lower-case name works too).
 *  Read once at start: changing it needs a restart. */
export const DEV_MODE = /^(1|true|yes|on)$/i.test(
  String(process.env.DJ_HQ_DEVELOPER_MODE ?? process.env.dj_hq_developer_mode ?? "").trim());

/** A path as the user typed or pasted it: trimmed, one pair of surrounding quotes off
 *  (Windows' "Copy as path" adds them), a Terminal-escaped one ("My\ Music")
 *  unescaped, ~ and file:// URLs expanded, made absolute. "" when empty. */
export function typedPath(v: unknown): string {
  let s = String(v ?? "").trim();
  if (s.length > 1 && /^(["']).*\1$/.test(s)) s = s.slice(1, -1).trim();
  if (process.platform !== "win32" && /\\ /.test(s)) s = s.replace(/\\(.)/g, "$1");
  if (/^file:/i.test(s)) {
    s = s.replace(/^file:(\/\/localhost|\/\/)?/i, "");
    try { s = decodeURIComponent(s); } catch { /* keep as is */ }
    if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
  }
  if (!s) return "";
  return path.resolve(s.replace(/^~(?=$|[\/\\])/, os.homedir()));
}

/** POST /api/settings {inbox_dir?: string|null ("" or null = back to ~/Downloads), auto_move?: boolean, refresh_min?: number,
 *  like_on_add?: boolean (Discover: also like a track when adding it to the playlist),
 *  sc_open?: "discover" | "browser" (where SoundCloud links open; the desktop app defaults to Discover),
 *  aiff_auto?: boolean (WAV files moved into the library become AIFF files)} */
export async function setSettings(data: any): Promise<any> {
  saveSettings(data);
  return buildView();
}
/** the saving half of setSettings: checked, changed and saved, with no view built (`later` of POST /api/settings) */
export function saveSettings(data: any): void {
  const s = STATE.settings || (STATE.settings = {});
  if ("inbox_dir" in data) {
    const d = String(data.inbox_dir || "").trim();
    if (!d) delete STATE.inbox_dir;
    else {
      if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw appError("folder_not_found", "that folder doesn't exist", { dir: d });
      STATE.inbox_dir = path.resolve(d);
    }
  }
  if ("auto_move" in data) s.auto_move = !!data.auto_move;
  if ("like_on_add" in data) s.like_on_add = !!data.like_on_add;
  if ("aiff_auto" in data) s.aiff_auto = !!data.aiff_auto;
  if ("sc_enabled" in data) s.sc_enabled = !!data.sc_enabled;
  if ("convert_rules" in data) {
    // the rules card sends every rule; a value it doesn't know keeps the rule as it is
    const src = data.convert_rules && typeof data.convert_rules === "object" ? data.convert_rules : {};
    const cur = convertRules();
    const out: any = { flac: cur.flac, alac: cur.alac, other: cur.other, aiff: cur.aiff, v: 2 };
    for (const k of ["flac", "alac"] as const) if (["auto", "aiff", "wav", "keep"].includes(src[k])) out[k] = src[k];
    if (["aiff", "wav", "keep", "skip"].includes(src.other)) out.other = src.other === "skip" ? "keep" : src.other;
    if (["keep", "wav"].includes(src.aiff)) out.aiff = src.aiff;
    if (["keep", "aiff"].includes(src.wav)) s.aiff_auto = src.wav === "aiff";
    s.convert_rules = out;
  }
  // WAV to AIFF and AIFF to WAV together would turn the files back and forth: the one set last wins
  if (s.convert_rules?.aiff === "wav" && s.aiff_auto) {
    if (data.convert_rules?.aiff === "wav") s.aiff_auto = false; else s.convert_rules.aiff = "keep";
  }
  if ("originals" in data && ["keep", "trash", "delete"].includes(data.originals)) { s.originals = data.originals; s.originals_local = true; }
  if ("bandcamp_days" in data) {
    const n = Number(data.bandcamp_days);
    if (!BANDCAMP_DAYS.includes(n)) throw appError("bad_request", "the Bandcamp interval must be one of " + BANDCAMP_DAYS.join(", ") + " days");
    s.bandcamp_days = n;
  }
  if ("bandcamp" in data) { if (data.bandcamp) delete s.bandcamp; else s.bandcamp = false; }
  if ("sc_open" in data) s.sc_open = data.sc_open === "browser" ? "browser" : "discover";
  if ("key_format" in data) {
    if (!KEY_FORMATS.includes(data.key_format)) throw appError("bad_request", "the key format must be one of " + KEY_FORMATS.join(", "));
    s.key_format = data.key_format;
  }
  if ("key_names" in data) {
    if (!["pl", "us", "hybrid", "both"].includes(data.key_names)) throw appError("bad_request", "note names must be pl, us, hybrid or both");
    s.key_names = data.key_names;
  }
  if ("cue_view" in data) s.cue_view = data.cue_view === "classic" ? "classic" : "color";
  if ("grid_round" in data) s.grid_round = !!data.grid_round;
  if ("cue_autosave" in data) s.cue_autosave = !!data.cue_autosave;
  if ("cue_suggest" in data) s.cue_suggest = !!data.cue_suggest;
  if ("bar_marks" in data) s.bar_marks = !!data.bar_marks;
  if ("bar_phrase" in data) {
    if (!BAR_PHRASES.includes(data.bar_phrase)) throw appError("bad_request", "the bar highlight must be 0, 4, 8, 16 or 32");
    s.bar_phrase = data.bar_phrase;
  }
  if ("cue_colors" in data) {
    if (!Array.isArray(data.cue_colors) || data.cue_colors.length !== 8 || !data.cue_colors.every((c: any) => /^#[0-9a-f]{6}$/i.test(String(c))))
      throw appError("bad_request", "cue colours must be 8 colours like #28d24a");
    s.cue_colors = data.cue_colors.map((c: string) => c.toLowerCase());
  }
  if ("cue_templates" in data) {
    const list = data.cue_templates;
    if (!Array.isArray(list) || list.length > TEMPLATES_MAX) throw appError("bad_request", `there can be at most ${TEMPLATES_MAX} cue templates`);
    const ids = new Set<string>();
    for (const t of list) {
      const why = templateProblem(t);
      if (why) throw appError("bad_request", why);
      if (t.id === DEFAULT_TEMPLATE.id) throw appError("bad_request", "the built-in cue template can't be replaced");
      if (ids.has(t.id)) throw appError("bad_request", "two cue templates have the id " + t.id);
      ids.add(t.id);
    }
    s.cue_templates = JSON.parse(JSON.stringify(list));
  }
  if ("cue_template" in data) {
    if (typeof data.cue_template !== "string" || !templateIds().includes(data.cue_template)) throw appError("bad_request", "that cue template doesn't exist");
    s.cue_template = data.cue_template;
  }
  if ("cue_template_libs" in data) {
    const m = data.cue_template_libs, ids = templateIds();
    if (!m || typeof m !== "object" || Array.isArray(m)) throw appError("bad_request", "cue_template_libs must be an object");
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m)) {
      if (!/^[a-z0-9-]{1,64}$/i.test(k) || typeof v !== "string" || !ids.includes(v)) throw appError("bad_request", "a playlist's cue template doesn't exist");
      out[k] = v;
    }
    s.cue_template_libs = out;
  }
  // a template that is gone leaves no reference behind: the active one falls back to the built-in, a playlist to the active one
  if ("cue_templates" in data) {
    const ids = templateIds();
    if (s.cue_template && !ids.includes(s.cue_template)) s.cue_template = DEFAULT_TEMPLATE.id;
    if (s.cue_template_libs) for (const k of Object.keys(s.cue_template_libs)) if (!ids.includes(s.cue_template_libs[k])) delete s.cue_template_libs[k];
  }
  if ("wave_style" in data) {
    if (!["3band", "rgb", "blue"].includes(data.wave_style)) throw appError("bad_request", "the waveform must be 3band, rgb or blue");
    s.wave_style = data.wave_style;
  }
  if ("refresh_min" in data) {
    const n = Number(data.refresh_min);
    if (!REFRESH_CHOICES.includes(n)) throw appError("bad_request", "refresh interval must be one of " + REFRESH_CHOICES.join(", ") + " minutes");
    s.refresh_min = n;
  }
  saveState();
}
/** Folders the UI may stream audio from (preview): every collection root and the downloads folder. */
export function allowedDirs(): string[] {
  return [...collRoots().map((r) => path.resolve(r.path)), path.resolve(inboxDir())];
}
/** Total bytes of what Clean up deletes: the files under originals/<lib>/ (backups of converted
 *  files + replaced MP3s) and under the folders of its former ids, but for those in unplaced. */
export function backupBytes(lib: Library | null): number {
  if (!lib) return 0;
  const stays = unplaced(lib);
  const walk = (d: string): number => {
    let n = 0;
    try {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        n += e.isDirectory() ? walk(p) : stays.has(p) ? 0 : fs.statSync(p).size;
      }
    } catch {}
    return n;
  };
  return backupDirs(lib).reduce((n, d) => n + walk(d), 0);
}

/** `AppState.active` while the whole collection is open instead of a playlist. */
export const ALL_ID = "_all";
/** Collection scope: no playlist at all, or the whole collection chosen in the sidebar. */
export const collectionScope = (): boolean => !STATE.libraries.length || STATE.active === ALL_ID;
/** the open playlist; null in collection scope */
export function activeLib(): Library | null {
  if (collectionScope()) return null;
  const libs = STATE.libraries;
  return libs.find((l) => l.id === STATE.active) || libs[0];
}

export function libName(lib: Library): string {
  return lib.playlist?.title || path.basename((lib.dir || "").replace(/\/+$/, "")) || lib.id;
}

// ---------------- the collection ----------------

/** The collection (filled by migrateToCollection / withDefaults' caller: init). */
export function collection(): Collection {
  return STATE.collection || (STATE.collection = { roots: [] });
}
export const collRoots = (): CollectionRoot[] => collection().roots;
/** The root a path lies under (the deepest, if ever roots nest), else null. */
export function rootOf(p: string): CollectionRoot | null {
  let best: CollectionRoot | null = null;
  for (const r of collRoots())
    if (insideDir(p, r.path) && (!best || r.path.length > best.path.length)) best = r;
  return best;
}
/** "<root id>/<relative path>" of a path under the collection, else null: the stable key
 *  backups are stored under (the root's path may change, its id does not). */
export function rootRelKey(p: string): string | null {
  const r = rootOf(p);
  if (!r) return null;
  return "@" + r.id + "/" + path.relative(r.path, p).split(path.sep).join("/");
}
/** the folders old relative keys of the backups under a library id mean: the library's that has the
 *  id, else those remembered for it (AppState.backups_of) */
function foldersOf(id: string, st: AppState): OldFolders | null {
  const l = st.libraries.find((x) => x.id === id), f = l?.dir ? l : st.backups_of?.[id];
  return f?.dir ? { dir: f.dir, dirs: f.dirs, subfolders: f.subfolders } : null;
}
/** The absolute path a key of the backups under a library id names: "@<root id>/<rel>" under that
 *  root (null when the root is gone), an old relative one in that id's own folders (null when they
 *  aren't known: never another library's, never the folder the app happens to run in). */
function backupKeyPath(id: string, key: string, st: AppState = STATE): string | null {
  if (key.startsWith("@@/")) return null;   // backed up from outside the roots: left for recovery by hand
  const m = /^@(r\d+)\/(.+)$/.exec(key);
  if (!m) {
    const f = foldersOf(id, st), p = f && legacyLibPath(f, key);
    return p && path.isAbsolute(p) ? p : null;
  }
  const r = (st.collection?.roots || []).find((x) => x.id === m[1]);
  return r ? path.join(r.path, ...m[2].split("/")) : null;
}
/** A short display name for a file of the collection: its path relative to its root
 *  (prefixed with the root's folder name when there are several roots), else the base name. */
export function collDisplay(p: string): string {
  const r = rootOf(p);
  if (!r) return path.basename(p);
  const rel = path.relative(r.path, p).split(path.sep).join("/");
  return collRoots().length > 1 ? path.basename(r.path) + "/" + rel : rel;
}

/** The folders of a library before the collection model (kept for old backups and rollback). */
type OldFolders = Pick<Library, "dir" | "dirs" | "subfolders">;
function legacyDirs(lib: OldFolders): string[] {
  return [lib.dir, ...(lib.dirs || [])].filter(Boolean);
}
/** The pre-collection key prefixes of a library's folders (see the old scanLocal keys). */
function legacyPrefixes(lib: OldFolders): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  if (lib.subfolders && lib.dir) {
    try {
      for (const e of fs.readdirSync(lib.dir, { withFileTypes: true }))
        if (e.isDirectory() && !e.name.startsWith(".")) used.add(e.name);
    } catch {}
  }
  legacyDirs(lib).forEach((d, i) => {
    if (i === 0) { out.set(d, ""); return; }
    const base = path.basename(d.replace(/[\/\\]+$/, "")) || "folder";
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
    used.add(name);
    out.set(d, name + "/");
  });
  return out;
}
/** Absolute path of a pre-collection library file key. */
function legacyLibPath(lib: OldFolders, key: string): string {
  for (const [d, prefix] of legacyPrefixes(lib))
    if (prefix && key.startsWith(prefix)) return path.join(d, ...key.slice(prefix.length).split("/"));
  return path.join(lib.dir || "", ...key.split("/"));
}
/** Absolute path of a file key: keys are absolute paths since the collection model; an old
 *  relative key (from a state saved mid-change) still resolves through the legacy layout. */
function libPath(lib: Library, key: string): string {
  return path.isAbsolute(key) ? key : legacyLibPath(lib, key);
}

/** for what works on a playlist only */
function requireLib(): Library {
  const lib = activeLib();
  if (!lib) throw appError("scope_playlist", "this works on a playlist: pick one in the sidebar");
  return lib;
}
/** For what works in both scopes: the open playlist, else the stand-in of the files in no playlist (looseLib),
 *  whose originals folder a run over the whole collection writes to. */
const workLib = (): Library => activeLib() || looseLib();
/** A run over the whole collection works only on the files the request names (`only`: one file): those of
 *  them the collection holds now. */
async function namedFiles(named: unknown, only?: string): Promise<LocalFile[]> {
  const want = new Set<string>(only !== undefined ? [only] : Array.isArray(named) ? named.map(String) : []);
  const hit = want.size ? (await scanCollection()).filter((f) => want.has(f.name)) : [];
  if (!hit.length) throw appError("scope_files", "pick files or a folder first");
  return hit;
}

// ---------------- soundcloud ----------------

/** SoundCloud is on unless Settings turned it off (nothing stored: on). Off: nothing connects to it. */
export const scOn = (): boolean => STATE?.settings?.sc_enabled !== false;
/** the guard of every SoundCloud request, right where it would go out */
export function assertScOn(): void { if (!scOn()) throw appError("sc_disabled", "SoundCloud is turned off in Settings"); }
/** one of SoundCloud's own hosts (the site, its API, its media). A final dot names the same host
 *  ("cf-media.sndcdn.com."), and `new URL` keeps it: it is stripped before the test. */
export const isScHost = (url: string): boolean => {
  try { return /(^|\.)(soundcloud\.com|sndcdn\.com|soundcloud\.cloud)$/.test(new URL(url).hostname.toLowerCase().replace(/\.$/, "")); } catch { return false; }
};

/** fetch redirects, as many as `fetch` itself follows */
const SC_MAX_HOPS = 20;
/** One request to SoundCloud with its redirects followed by hand, so the switch is checked right before
 *  every hop goes out (a redirect that leaves after the switch went off sends nothing): `fetch` with
 *  `redirect: "manual"` and the rules of the fetch standard: 303, and 301 / 302 of a POST, go on as a GET
 *  without a body; `Authorization` is dropped when the origin changes; a 3xx without a Location is
 *  the answer; a non-http(s) address or a 21st redirect is a TypeError, as `fetch` throws it.
 *  `url` is the address of the last hop (what `Response.url` says after a followed redirect). */
async function scHops(url: string, init: RequestInit = {}): Promise<{ res: Response; url: string }> {
  let hop = url, method = (init.method || "GET").toUpperCase(), body = init.body;
  const headers = new Headers(init.headers);
  for (let redirects = 0; ; redirects++) {
    assertScOn();   // no await between this and the fetch
    const res = await fetch(hop, { ...init, method, headers, body, redirect: "manual" });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) return { res, url: hop };
    await res.body?.cancel().catch(() => {});
    if (redirects >= SC_MAX_HOPS) throw new TypeError("redirect count exceeded");
    let next: URL;
    try { next = new URL(to, hop); } catch { throw new TypeError("invalid redirect address"); }
    if (!/^https?:$/.test(next.protocol)) throw new TypeError("unsupported redirect protocol");
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET"; body = undefined;
      for (const h of ["content-type", "content-length", "content-encoding", "content-language", "content-location"]) headers.delete(h);
    }
    if (next.origin !== new URL(hop).origin) headers.delete("authorization");
    hop = next.toString();
  }
}

async function httpGet(url: string): Promise<string> {
  assertScOn();
  let r: Response;
  try { r = (await scHops(url, { headers: { "User-Agent": UA } })).res; }
  catch (e: any) {
    if (e?.code === "sc_disabled") throw e;
    throw appError("sc_offline", String(e?.message || e), { error: String(e?.cause?.code || e?.message || e) });   // no connection
  }
  if (!r.ok) {
    const e: any = appError("http_status", `HTTP ${r.status} fetching ${noSecret(url.split("?")[0])}`, { status: r.status, url: noSecret(url.split("?")[0]) });
    e.status = r.status;
    throw e;
  }
  return r.text();
}

async function scrapeClientId(html: string): Promise<string> {
  for (const u of html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g) || []) {
    const m = (await httpGet(u)).match(/client_id[=:]"([A-Za-z0-9]{20,})"/);
    if (m) return m[1];
  }
  throw appError("sc_unreachable", "could not scrape a SoundCloud client_id");
}

/** A pasted SoundCloud link as the library keeps it: https://soundcloud.com/<path>, no query
 *  or fragment (Share adds si= and utm_* tracking), no trailing slash. A private playlist's
 *  share link carries its secret as the last path segment (/s-AbC123); the
 *  ?secret_token=s-AbC123 form is turned into that. Other hosts come back trimmed only. */
export function normScUrl(raw: string): string {
  let s = String(raw || "").trim();
  if (/^(?:www\.|m\.|on\.)?soundcloud\.com\//i.test(s)) s = "https://" + s;
  let u: URL;
  try { u = new URL(s); } catch { return s; }
  if (!/^(?:www\.|m\.)?soundcloud\.com$/i.test(u.hostname)) return s;
  let p = u.pathname.replace(/\/+$/, "");
  const tok = u.searchParams.get("secret_token");
  if (tok && /^s-[A-Za-z0-9]+$/.test(tok) && !scSecret(p)) p += "/" + tok;
  return "https://soundcloud.com" + p;
}
/** normScUrl, after following a short link from the phone app's Share (on.soundcloud.com/…) */
async function expandScUrl(raw: string): Promise<string> {
  const url = normScUrl(raw);
  if (!/^https?:\/\/on\.soundcloud\.com\//i.test(url)) return url;
  const hit = await scHops(url, { headers: { "User-Agent": UA } });
  await hit.res.body?.cancel().catch(() => {});
  return normScUrl(hit.url);
}
/** the secret of a share link ("s-AbC123"), else null */
export function scSecret(url: string): string | null {
  // /<user>/sets/<name>/s-… or /<user>/<track>/s-… (a playlist merely named "s-club" is no secret)
  const segs = String(url || "").split(/[?#]/)[0].replace(/^https?:\/\/[^\/]+/i, "").split("/").filter(Boolean);
  const last = segs[segs.length - 1] || "";
  if (!/^s-[A-Za-z0-9]+$/.test(last)) return null;
  return (segs.length === 4 && segs[1] === "sets") || (segs.length === 3 && segs[1] !== "sets") ? last : null;
}
/** What names a playlist or a likes page whatever the spelling of its link: "<user>/sets/<name>" or
 *  "<user>/likes", lower case, without a share link's secret. null for anything else (a short link,
 *  another site, "you", a link cut to "/<user>/sets"): such a link says nothing about which one it is. */
export function scPlaylistKey(url: string | null | undefined): string | null {
  const u = normScUrl(url || "");
  if (!u.startsWith("https://soundcloud.com/")) return null;
  const segs = u.slice("https://soundcloud.com/".length).split("/").filter(Boolean);
  if (scSecret(u)) segs.pop();
  if (!segs.length || segs[0].toLowerCase() === "you") return null;
  const ok = (segs.length === 3 && segs[1].toLowerCase() === "sets") || (segs.length === 2 && segs[1].toLowerCase() === "likes");
  return ok ? segs.join("/").toLowerCase() : null;
}
/** playlistKey of any source: SoundCloud's "<user>/sets/<name>" or "<user>/likes", YouTube's "youtube:<list id>" (case kept) */
export function playlistKey(url: string | null | undefined): string | null {
  const sc = scPlaylistKey(url);
  if (sc) return sc;
  try { return recogniseOther(String(url || ""))?.key ?? null; } catch { return null; }   // (a mix or Liked videos is nobody's playlist)
}
/** playlistKey of a library (or a playlist document's {url, playlist}): its link's, else its snapshot's */
export const libraryKey = (l: { url?: string; playlist?: { url?: string } | null }) => playlistKey(l.url) ?? playlistKey(l.playlist?.url);
/** a URL with its share-link secret blanked, for error messages */
const noSecret = (url: string) => { const s = scSecret(url); return s ? url.split(s).join("s-…") : url; };

/** "https://soundcloud.com/<user>/likes" -> "<user>", else null */
export function likesUser(url: string): string | null {
  const m = String(url || "").trim().match(/^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([^\/?#]+)\/likes\/?(?:[?#].*)?$/i);
  return m ? m[1] : null;
}

/** api-v2 call that rescrapes the client_id once when it has gone stale. `page` is a
 *  soundcloud.com page's HTML, or a way to load one when it is needed. */
async function withClientId<T>(page: string | (() => Promise<string>), fn: () => Promise<T>): Promise<T> {
  const html = async () => typeof page === "string" ? page : page();
  if (!STATE.client_id) STATE.client_id = await scrapeClientId(await html());
  try { return await fn(); }
  catch (e: any) {
    if (e.status !== 401 && e.status !== 403) throw e;
    STATE.client_id = await scrapeClientId(await html());
    return fn();
  }
}

/** Track ids a user has liked, newest first (public likes only; capped at 1000). complete: this is all of them,
 *  so an id not in it is not liked (an empty list proves nothing: the likes may be private). */
async function fetchLikeIds(userId: number): Promise<{ ids: TrackId[]; complete: boolean }> {
  const ids: TrackId[] = [];
  const seen = new Set<TrackId>();
  let next: string | null = `https://api-v2.soundcloud.com/users/${userId}/likes?client_id=${STATE.client_id}&limit=200&offset=0&linked_partitioning=1`;
  while (next && ids.length < 1000) {
    const j = JSON.parse(await httpGet(next));
    for (const it of j.collection || []) {
      const t = it.track;   // playlist likes have .playlist instead
      if (t && typeof t.id === "number" && !seen.has(String(t.id))) { seen.add(String(t.id)); ids.push(String(t.id)); }
    }
    next = j.next_href ? (j.next_href.includes("client_id=") ? j.next_href : `${j.next_href}&client_id=${STATE.client_id}`) : null;
  }
  return { ids: ids.slice(0, 1000), complete: !next && ids.length > 0 && ids.length <= 1000 };
}

/** Fetch the library's playlist (or likes) into its snapshot. A track that vanished from SoundCloud keeps
 *  its row, marked `gone` (lostRows). `unreadable`: how many other tracks SoundCloud would not hand out
 *  (blocked, or private and not shared with the link); `gone`: how many vanished since the last read. */
export async function fetchPlaylist(lib: Library, listed?: Listed): Promise<{ unreadable: number; gone: number }> {
  if (!lib.url) throw linkMissing();
  if (lib.source && lib.source !== "soundcloud") return fetchOther(lib, listed);
  await healLibUrl(lib).catch(() => {});   // the read below follows a short link on its own
  const r = await readPlaylist(lib.url, lib.playlist);
  const prev = lib.playlist;
  const { keep, vanished, asked } = prev ? await lostRows(prev.tracks, r, lib.gone_asked || []) : { keep: [], vanished: [], asked: [] };
  if (asked.length) lib.gone_asked = asked; else delete lib.gone_asked;
  if (prev) {
    keepRows(r.playlist.tracks, keep, prev.tracks);
    r.playlist.tracks = withFormer(r.playlist.tracks, prev.tracks);
  }
  // the time of the read that changed something: an unchanged snapshot keeps its time, so two
  // computers reading the same playlist don't keep replacing each other's copy (sync)
  if (JSON.stringify(r.playlist) !== JSON.stringify(lib.playlist)) lib.snap_at = Date.now();
  lib.playlist = r.playlist;
  saveState();
  if (prev) noteRead(lib, prev.tracks, vanished);
  return { unreadable: r.unreadable - listedGone(r.ids, keep), gone: vanished.length };
}

/** A refresh of a playlist of another source than SoundCloud: read, and the snapshot replaced. Such a playlist has no
 *  rows that vanish (the source keeps what it can't read itself) and no secret links. */
async function fetchOther(lib: Library, listed?: Listed): Promise<{ unreadable: number; gone: number }> {
  const src = sourceOf(lib);
  if (!src) throw appError("bad_request", "this playlist can't be read by this version of DJ HQ");   // a source a newer DJ HQ knows
  const r = await readOf(src, lib.url, lib.playlist, listed);
  if (JSON.stringify(r.playlist) !== JSON.stringify(lib.playlist)) lib.snap_at = Date.now();
  lib.playlist = r.playlist;
  saveState();
  return { unreadable: r.unreadable, gone: 0 };
}

/** how many tracks one refresh asks SoundCloud about one by one */
const GONE_ASKS = 20;
/** The rows of the last snapshot that a read did not return. `keep`: they stay in the list (gone already,
 *  newly found gone, or nothing certain is known and the next read asks again); the others were taken out
 *  of the playlist. `vanished`: the newly gone ones, marked: SoundCloud answers 404 or 410 for the track.
 *  `before` / `asked`: Library.gone_asked as it was and as it is now: with more tracks than one read may
 *  ask about, the ones left waiting go first next time. */
async function lostRows(prev: PlTrack[], read: PlaylistRead, before: TrackId[]): Promise<{ keep: PlTrack[]; vanished: PlTrack[]; asked: TrackId[] }> {
  const got = new Set(read.playlist.tracks.map((t) => t.id)), listed = new Set(read.ids);
  const keep: PlTrack[] = [], vanished: PlTrack[] = [], ask: PlTrack[] = [];
  // a snapshot may hold a share link with its secret in the path or as ?secret_token=: normScUrl reads both
  const secretOf = (row: PlTrack) => scSecret(normScUrl(row.url));
  for (const row of prev) {
    if (got.has(row.id)) continue;
    const secret = secretOf(row);
    if (row.gone !== undefined) keep.push(row);
    // a private track taken out of the playlist can't be told from a deleted one: it was removed
    else if (!listed.has(row.id) && (row.priv || secret)) continue;
    // private, and no secret to ask with: SoundCloud's 404 for the bare id would say nothing
    else if (row.priv && !secret) keep.push(row);
    else ask.push(row);
  }
  // never asked first (in the playlist's order), then the one asked longest ago
  const turn = new Map(before.map((id, i) => [id, i]));
  ask.sort((a, b) => (turn.get(a.id) ?? -1) - (turn.get(b.id) ?? -1));
  const alive = (row: PlTrack) => { if (listed.has(row.id)) keep.push(row); };
  const now: TrackId[] = [];
  for (let i = 0; i < ask.length; i += 40) {
    const batch = ask.slice(i, i + 40);
    let back: Set<TrackId>;
    try {
      back = await withClientId(() => httpGet(SC_DISCOVER), async () => new Set<TrackId>(JSON.parse(await httpGet(
        `https://api-v2.soundcloud.com/tracks?ids=${batch.map((t) => t.id).join(",")}&client_id=${STATE.client_id}${read.via}`)).map((t: any) => String(t.id))));
    } catch { keep.push(...batch); continue; }
    for (const row of batch) {
      if (back.has(row.id)) { alive(row); continue; }
      if (now.length >= GONE_ASKS) { keep.push(row); continue; }
      now.push(row.id);
      const secret = secretOf(row);
      try {
        const t = JSON.parse(await httpGet(`https://api-v2.soundcloud.com/tracks/${row.id}?client_id=${STATE.client_id}${secret ? "&secret_token=" + secret : ""}`));
        // only the track itself says it is alive: an error page or another answer says nothing about it
        if (String(t?.id) === row.id) alive(row); else keep.push(row);
      } catch (e: any) {
        if (e.status !== 404 && e.status !== 410) { keep.push(row); continue; }
        const marked = { ...row, gone: Date.now() };
        keep.push(marked); vanished.push(marked);
      }
    }
  }
  // the turns are taken in a new order each time; the notice lists the vanished ones as the playlist had them
  const place = new Map(prev.map((t, i) => [t.id, i]));
  vanished.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  const waiting = new Set(keep.filter((t) => t.gone === undefined).map((t) => t.id));
  const asked = [...before.filter((id) => !now.includes(id)), ...now].filter((id) => waiting.has(id));
  return { keep, vanished, asked };
}
/** `rows` (of the earlier snapshot `prev`) back among the read ones, where the earlier order puts them */
function keepRows(tracks: PlTrack[], rows: PlTrack[], prev: PlTrack[]): void {
  const order = prev.map((t) => t.id), back = new Map(rows.map((t) => [t.id, t]));
  for (const id of order) {
    const row = back.get(id);
    if (!row) continue;
    back.delete(id);
    tracks.splice(placeIn(tracks.map((t) => t.id), order, id), 0, row);
  }
}
/** how many of the listed ids have a kept row that is gone: those are not "could not be read" */
function listedGone(ids: TrackId[], kept: PlTrack[]): number {
  const gone = new Set(kept.filter((t) => t.gone !== undefined).map((t) => t.id));
  return ids.filter((id) => gone.has(id)).length;
}
/** what a read of the playlist is worth telling (notices.ts), against the snapshot it replaced: tracks
 *  that vanished from SoundCloud, and (already read: the New page counts them) rows added and removed */
function noteRead(lib: Library, prev: PlTrack[], vanished: PlTrack[]): void {
  try {
    const rows = lib.playlist!.tracks, had = new Set(prev.map((t) => t.id)), has = new Set(rows.map((t) => t.id));
    const added = rows.filter((t) => !had.has(t.id)), removed = prev.filter((t) => !has.has(t.id));
    if (!vanished.length && !added.length && !removed.length) return;
    const nowNames = libraryNames(rows), wasNames = libraryNames(prev), playlist = libName(lib);
    // "Artist - Title" as the row shows it; `find`: what the click searches the playlist for when the row,
    // looked up by `track`, is not there
    const item = (names: Map<TrackId, Named>, t: PlTrack) => {
      const { artist, title } = shownName(names.get(t.id)!, STATE.edits[String(t.id)]);
      return { text: `${artist} - ${title}`, find: title };
    };
    if (vanished.length)
      notices.add({ kind: "sc_gone", tone: "warn", vars: { n: vanished.length, playlist }, items: vanished.map((t) => ({ ...item(nowNames, t), lib: lib.uid, track: String(t.id) })) });
    if (added.length || removed.length)
      notices.add({ kind: "pl_changed", tone: "info", read: true, vars: { playlist, added: added.length, removed: removed.length },
        items: [...added.map((t) => ({ ...item(nowNames, t), lib: lib.uid, track: String(t.id), mark: "add" as const })),
                ...removed.map((t) => ({ ...item(wasNames, t), mark: "remove" as const }))] });
  } catch (e: any) { console.error("DJ HQ could not note the playlist's changes: " + String(e?.message || e)); }
}

/** A library may still carry the phone app's short link (on.soundcloud.com/…) from an older
 *  version or an imported configuration. api-v2's resolve does not know those, so the link is
 *  replaced by the page it leads to, once. */
async function healLibUrl(lib: Library): Promise<void> {
  if (!/^https?:\/\/on\.soundcloud\.com\//i.test(normScUrl(lib.url))) return;
  const url = await expandScUrl(lib.url);
  if (/^https?:\/\/on\.soundcloud\.com\//i.test(url) || !/^https?:\/\/(www\.|m\.)?soundcloud\.com\/./i.test(url)) return;
  lib.url = url;
  if (lib.playlist && /^https?:\/\/on\.soundcloud\.com\//i.test(lib.playlist.url || "")) lib.playlist.url = url;
  saveState();
}

/** A library imported from a configuration file whose link was left out has url "": it keeps
 *  its snapshot and everything else, and only fetching waits for Change link…. */
const linkMissing = () => appError("link_missing", "this playlist has no SoundCloud link yet; set it with Change link… in Settings");

/** Read a playlist or likes link from SoundCloud without touching the state. `prev` is the
 *  snapshot it replaces: its first-seen times are kept (none at all = a first fetch). */
export interface PlaylistRead {
  playlist: Playlist; unreadable: number;
  /** the track ids the link lists, handed out or not */
  ids: TrackId[];
  /** the query that makes a private playlist's tracks come with a batch ("" for any other) */
  via: string;
}
export async function readPlaylist(rawUrl: string, prev: Playlist | null): Promise<PlaylistRead> {
  const url = normScUrl(rawUrl);
  const likes = likesUser(url);
  let html = "", pageErr: any = null;
  try { html = await httpGet(url); }
  catch (e) { if (likes) throw e; pageErr = e; }   // a playlist gets a second chance through resolve below
  const m = html.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);<\/script>/);
  const hyd = m ? JSON.parse(m[1]) : [];
  // the client_id comes from the page's scripts; without the page, any other page will do
  const page = html || (() => httpGet(SC_DISCOVER));
  let ids: TrackId[], title: string, plId = 0, secret: string | null = null;
  if (likes) {
    if (!m) throw appError("likes_unreadable", "could not read the likes page (is the profile public?)");
    const user = hyd.find((i: any) => i.hydratable === "user")?.data;
    if (!user || typeof user.id !== "number") throw appError("sc_no_user", "no SoundCloud user found at this URL");
    ids = (await withClientId(html, () => fetchLikeIds(user.id))).ids;
    if (!ids.length) throw appError("likes_none_public", "no public likes found (are your likes public?)");
    title = `${user.username || likes}'s likes`;
  } else {
    let pl = hyd.find((i: any) => i.hydratable === "playlist")?.data;
    if (!pl || !Array.isArray(pl.tracks)) {
      // the page didn't carry it (a private playlist's share link may not): ask api-v2 what the link is
      pl = await withClientId(page, async () =>
        JSON.parse(await httpGet(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(url)}&client_id=${STATE.client_id}`)))
        .catch((e: any) => { if (![401, 403, 404].includes(e.status)) throw e; return null; });   // offline, 429, 5xx: say so
      if (pl && pl.kind !== "playlist") throw appError("sc_no_playlist", "no playlist found at this URL");
      if (!pl || !Array.isArray(pl.tracks)) {
        if (pageErr && pageErr.status !== 404) throw pageErr;   // SoundCloud trouble (a 503, a bot block), not a private playlist
        throw scSecret(url)
          ? appError("sc_share_link_unreadable", "could not read the playlist from this share link (was the link reset on SoundCloud?)")
          : appError("sc_playlist_private", "could not read the playlist. It may be private: on SoundCloud, open Share on the playlist and paste that link here");
      }
    }
    ids = pl.tracks.map((t: any) => String(t.id));
    title = pl.title || "Playlist";
    plId = Number(pl.id) || 0;
    secret = pl.secret_token || scSecret(url);
  }
  // a private playlist hands out its private tracks only when the batch names it and its secret
  const via = secret && plId ? `&playlistId=${plId}&playlistSecretToken=${encodeURIComponent(secret)}` : "";
  const tracks: Record<string, any> = await withClientId(page, async () => {
    const got: Record<string, any> = {};
    for (let i = 0; i < ids.length; i += 40) {
      const batch = ids.slice(i, i + 40).join(",");
      const url = `https://api-v2.soundcloud.com/tracks?ids=${batch}&client_id=${STATE.client_id}${via}`;
      for (const t of JSON.parse(await httpGet(url))) got[String(t.id)] = t;
    }
    return got;
  });
  // first-seen time per track: kept across fetches; tracks already in the
  // snapshot (or in a library's very first fetch) are not "new"
  const prevAdded = new Map<TrackId, number>();
  for (const p of prev?.tracks || []) prevAdded.set(p.id, p.added || 0);
  const now = Date.now();
  const out: PlTrack[] = [];
  for (const tid of ids) {
    const t = tracks[tid];
    if (!t) continue;   // counted below: the UI says how many could not be read
    out.push(trackFromApi(t, !prev ? 0 : prevAdded.has(tid) ? prevAdded.get(tid)! : now));
  }
  return { playlist: { title, url, tracks: out }, unreadable: ids.length - out.length, ids, via };
}

/** a track id out of a request body: the text of a valid id (src/trackid.ts), else a bad_request */
export function reqTrackId(v: unknown): TrackId {
  const id = idIn(v);
  if (id === null) throw appError("bad_request", "that is not a track id");
  return id;
}

/** One snapshot row from an api-v2 track object. */
export function trackFromApi(t: any, added: number): PlTrack {
  return {
    id: String(t.id),
    title: t.title || "",
    user: t.user?.username || "",
    pub_artist: t.publisher_metadata?.artist || null,
    dur: Math.floor((t.full_duration || t.duration || 0) / 1000),
    ...(t.full_duration || t.duration ? { dur_ms: t.full_duration || t.duration } : {}),
    url: t.permalink_url || "",
    art: t.artwork_url || t.user?.avatar_url || "",
    buy_url: t.purchase_url || null,
    buy_title: t.purchase_title || null,
    sc_dl: !!(t.downloadable && t.has_downloads_left),
    desc_links: extractLinks(t.description || ""),
    added,
    ...(t.sharing === "private" || t.secret_token ? { priv: true } : {}),
  };
}

// ---------------- soundcloud account (the Discover page) ----------------
// The desktop app shows soundcloud.com in an embedded view where the user signs in
// normally; the session's oauth_token cookie is handed to these functions per call and
// is never written to the saved data. Writes go through the same api-v2 the web player uses.

export interface ScUser { id: number; username: string; permalink: string; avatar: string; }
/** a track the embedded player reports, resolved against SoundCloud */
export interface ScNow { url: string; id: TrackId; title: string; user: string; dur: number; art: string; }

const SC_ORIGIN = { Origin: "https://soundcloud.com", Referer: "https://soundcloud.com/" };
const SC_DISCOVER = "https://soundcloud.com/discover";

/** Signed-in calls go through the embedded SoundCloud page when one is available: SoundCloud's
 *  bot protection (DataDome) only accepts writes that carry a real browser's fingerprint and
 *  cookies. The transport runs fetch() inside that page and returns status + body text.
 *  before: called once the page is ready, right before the request; a throw sends nothing. */
export type ScTransport = (method: string, url: string, headers: Record<string, string>, body?: string, before?: () => Promise<void>) => Promise<{ status: number; body: string }>;
let scTransport: ScTransport | null = null;
/** what every SoundCloud action says while the bot check is up in the view (see main.ts) */
export const SC_CAPTCHA = "SoundCloud wants to check you are human. Open Discover and solve the check there first";
export const scCaptchaError = () => appError("sc_captcha", SC_CAPTCHA);
/** a 403's body is DataDome's challenge: {"url":"https://geo.captcha-delivery.com/captcha/?…"} */
export const scCaptchaBody = (txt: string) => /captcha-delivery\.com/i.test(String(txt || ""));
export function setScTransport(t: ScTransport | null): void { scTransport = t; }

async function ensureClientId(): Promise<string> {
  if (!STATE.client_id) {
    const page = activeLib()?.url || SC_DISCOVER;
    // any soundcloud.com page carries the scripts; the library's own may be gone or unreadable
    STATE.client_id = await scrapeClientId(await httpGet(page).catch(() => httpGet(SC_DISCOVER)));
    saveState();
  }
  return STATE.client_id;
}

/** api-v2 request, optionally as the signed-in user; rescrapes the client_id once when
 *  SoundCloud rejects it (a 401 *with* a token means the session is gone, not the id).
 *  before: called right before the request goes out; a throw sends nothing. */
async function scFetch(method: string, pathAndQuery: string, token?: string | null, body?: any, before?: () => Promise<void>, signal?: AbortSignal): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    assertScOn();
    const cid = await ensureClientId();
    assertScOn();   // the client id can take a while: the switch may have been turned off meanwhile
    const sep = pathAndQuery.includes("?") ? "&" : "?";
    const url = `https://api-v2.soundcloud.com/${pathAndQuery}${sep}client_id=${cid}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = "OAuth " + token;
    if (payload !== undefined) headers["Content-Type"] = "application/json";
    let status: number, txt: string;
    if (token && scTransport) {
      // the transport checks the switch again after its own waits (src/main.ts)
      ({ status, body: txt } = await scTransport(method, url, headers, payload, before));
      if (status === 0) throw appError("sc_page_failed", "SoundCloud page could not send the request: " + txt, { error: txt });
    } else {
      if (before) await before();
      assertScOn();
      let r: Response;
      try { r = (await scHops(url, { method, headers: { ...headers, "User-Agent": UA, ...SC_ORIGIN }, body: payload, signal })).res; }
      catch (e: any) {
        if (e?.code === "sc_disabled") throw e;
        throw appError("sc_offline", String(e?.message || e), { error: String(e?.cause?.code || e?.message || e) });
      }
      status = r.status; txt = await r.text();
    }
    if (status >= 200 && status < 300) return txt ? JSON.parse(txt) : {};
    if ((status === 401 || status === 403) && attempt === 0 && !token) { STATE.client_id = null; continue; }
    const where = `${method} ${pathAndQuery.split("?")[0]}`;
    const detail = txt.replace(/\s+/g, " ").trim().slice(0, 160);
    console.error(`soundcloud ${status} on ${where}: ${txt.slice(0, 600)}`);
    if (status === 401) throw appError("sc_signed_out", "SoundCloud signed you out. Sign in again on the Discover page");
    if (status === 403 && token && scTransport && scCaptchaBody(txt)) throw scCaptchaError();   // refused in the view: solvable there
    if (status === 403) throw appError(detail ? "sc_refused_detail" : "sc_refused", `SoundCloud refused this (403 on ${where})${detail ? ": " + detail : ""}`, { where, detail });
    if (status === 404) throw appError("sc_not_found", `SoundCloud could not find that (${where})`, { where });
    throw appError(detail ? "sc_status_detail" : "sc_status", `SoundCloud answered ${status} on ${where}${detail ? ": " + detail : ""}`, { status, where, detail });
  }
}

/** a read for the link search (src/scfind.ts), without the user's session, given up after 20 s */
async function scLookup(pathAndQuery: string): Promise<any> {
  const signal = AbortSignal.timeout(20000);
  const late = new Promise<never>((_, no) => signal.addEventListener("abort",
    () => no(appError("sc_offline", "SoundCloud did not answer in time", { error: "timeout" })), { once: true }));
  return Promise.race([scFetch("GET", pathAndQuery, null, undefined, undefined, signal), late]);
}
const noData = () => appError("sc_unreachable", "SoundCloud sent no list of tracks");
export async function scSearchTracks(q: string, limit = 20): Promise<any[]> {
  const j = await scLookup(`search/tracks?q=${encodeURIComponent(q)}&limit=${limit}`);
  if (!Array.isArray(j?.collection)) throw noData();
  return j.collection.filter((t: any) => t?.kind === "track");
}
/** what SoundCloud says about these tracks (at most 40) */
export async function scTracksInfo(ids: TrackId[]): Promise<any[]> {
  const j = await scLookup(`tracks?ids=${ids.slice(0, 40).join(",")}`);
  if (!Array.isArray(j)) throw noData();
  return j;
}

const meCache = new Map<string, ScUser>();
/** The signed-in user behind a session token (cached per token). */
export async function scMe(token: string): Promise<ScUser> {
  const hit = meCache.get(token);
  if (hit) return hit;
  const u = await scFetch("GET", "me", token);
  if (!u || typeof u.id !== "number") throw appError("not_signed_in", "not signed in");
  const me: ScUser = { id: u.id, username: u.username || u.permalink || "", permalink: u.permalink || "", avatar: u.avatar_url || "" };
  meCache.clear(); meCache.set(token, me);
  return me;
}
/** Whether the session (the token provider's answer, src/sctoken.ts) is signed in, and as whom, as far as
 *  it is known: "in" with the user; "out" only when the provider established that there is no session at
 *  all, or when SoundCloud refuses the token (401: the session is gone); "unavailable" when the session
 *  could not be read (the cookie store failed, a renewal brought no token in time or failed) or its user
 *  could not be (offline, the page could not send the request, a refusal or status of another kind, an
 *  answer without a user). That is no sign-out: nothing is known about the session, and the page must not
 *  say it signed out (code: why the read failed). */
export type ScSession = { session: "in"; me: ScUser } | { session: "out" } | { session: "unavailable"; code: string };
export async function scSession(t: ScToken): Promise<ScSession> {
  if (!t || typeof t !== "object") return { session: "unavailable", code: "sc_offline" };   // no answer says nothing
  if (t.state === "none") return { session: "out" };
  if (t.state !== "token") return { session: "unavailable", code: String(t.code || "sc_offline") };
  const token = t.token;
  try { return { session: "in", me: await scMe(token) }; }
  catch (e: any) {
    if (e && e.code === "sc_signed_out") return { session: "out" };
    return { session: "unavailable", code: String((e && e.code) || "sc_offline") };
  }
}
/** The token of a provider's answer for a signed-in call: with no session, "sign in first"; a session
 *  that could not be read is said as that (its own code), never as signed out. */
export function scTokenUse(t: ScToken): string {
  if (t && t.state === "token") return t.token;
  if (t && t.state === "none") throw appError("sc_sign_in_first", "sign in to SoundCloud on the Discover page first");
  const code = (t && t.state === "unavailable" && t.code) || "sc_cookies_unreadable";
  const error = (t && t.state === "unavailable" && t.error) || "";
  throw appError(code, code === "sc_renew_timeout" ? "SoundCloud did not renew the session in time. Try again in a moment"
    : code === "sc_renew_failed" ? "SoundCloud could not be opened to renew the session: " + error
    : "The SoundCloud session on this computer could not be read: " + error, { error });
}

const resolveCache = new Map<string, any>();
/** resolve a soundcloud.com URL to its api-v2 object (track / playlist / user); cached */
const resolveKey = (url: string) => normScUrl(url).split(/[?#]/)[0].replace(/\/+$/, "");   // keeps a share link's /s-… secret
async function scResolve(url: string): Promise<any> {
  const key = resolveKey(url);
  const hit = resolveCache.get(key);
  if (hit) return hit;
  const obj = await scFetch("GET", `resolve?url=${encodeURIComponent(key)}`);
  if (resolveCache.size > 500) resolveCache.clear();
  resolveCache.set(key, obj);
  return obj;
}

/** What the Discover bar shows for the track the embedded player reports. */
/** the whole track behind a ScNow (its links come from it) */
const NOW_FACTS = new WeakMap<ScNow, PlTrack>();
/** the track Discover's player showed last: its links can be fetched as a list's (knownLink) */
let playingTrack: PlTrack | null = null;
/** For the Discover bar: the playing track's id, its links and the collection's file of it (from the last scan:
 *  a status poll never starts one, builds no view and, with no scan yet, matches nothing). A track a playlist lists
 *  has the file that playlist's match gives it when that match is sure (rowFiles: a pin, one the user confirmed, or
 *  one the matcher has no doubt about: the playlist does not say "Check file"; the first playlist that lists it),
 *  else, unless set to missing by hand (setMissingByHand), the collection's (collectionHave, files other rows of
 *  those playlists have and the doubted file of this one excluded); one no playlist lists is matched against the
 *  collection alone (collectionHave), likewise not when set to missing by hand. */
export function scPlaying(t: ScNow | null): { id: TrackId | null; links: BuyLink[]; have: { file: string; path: string; lossy: boolean } | null } {
  const track = t && NOW_FACTS.get(t);
  if (!track) return { id: null, links: [], have: null };
  playingTrack = track;
  const files = lastScan();
  let h: CollHave | undefined;
  if (files) {
    const pins = pinsByFile();
    const fmap = new Map(files.map((f) => [f.name, f]));
    const lists = STATE.libraries.filter((l) => l.playlist?.tracks.some((x) => x.id === track.id));
    // The rule of Your Likes (scLikesCheck): a file another playlist's row has is that row's, whatever this track is
    // called, so the bar and Likes agree on what is owned. (The playlists that list this track are handled below.)
    const others = (): Set<string> => {
      const out = new Set<string>();
      for (const lib of STATE.libraries) {
        if (!lib.playlist || lists.includes(lib)) continue;
        for (const { file, tie } of rowFiles(lib, files, fmap, pins).values()) { out.add(file); if (tie) out.add(tie); }
      }
      return out;
    };
    if (lists.length) {
      const used = new Set<string>();
      for (const lib of lists) {
        for (const [id, row] of rowFiles(lib, files, fmap, pins)) {
          if (id !== track.id) used.add(row.file);
          // only a sure playlist match is the bar's: a pin, one the user confirmed, or one without a doubt (a length
          // or a name that is off, a near tie). A doubted file is the playlist's row's: the collection does not hand
          // it to the track again
          else if (row.check) { used.add(row.file); if (row.tie) used.add(row.tie); }
          else if (!h) h = fileHave(fmap.get(row.file)!);
        }
      }
      // the playlists left it without a file: the collection may still have it (not when set to missing by hand)
      if (!h && !setMissingByHand(track.id)) {
        const have = new Map<TrackId, CollHave>();
        for (const f of others()) used.add(f);
        collectionHave([track], files, used, have, pins, MATCH_DOUBT.score, heirRejects(lists));
        h = have.get(track.id);
      }
    } else if (!setMissingByHand(track.id)) {
      // one track alone has no other to lose a file to: only a sure fit counts (no "Check file" bar here)
      const have = new Map<TrackId, CollHave>();
      collectionHave([track], files, others(), have, pins, MATCH_DOUBT.score);
      h = have.get(track.id);
    }
  }
  return { id: track.id, links: withFound(track.id, trackLinks(track, deadOf(track.id))),
           have: h ? { file: h.file, path: h.path, lossy: h.lossy } : null };
}

export async function scNow(url: string): Promise<ScNow | null> {
  if (!/^https?:\/\/(www\.|m\.)?soundcloud\.com\/[^\/]+\/[^\/]+/.test(url)) return null;
  const t = await scResolve(url);
  if (!t || t.kind !== "track") return null;
  const now: ScNow = { url: t.permalink_url || url, id: String(t.id), title: t.title || "", user: t.user?.username || "",
                       dur: Math.floor((t.full_duration || t.duration || 0) / 1000), art: t.artwork_url || t.user?.avatar_url || "" };
  NOW_FACTS.set(now, trackFromApi(t, 0));
  return now;
}

/** The bar's broken link of a track (artist "undefined") and the address it was repaired to, with the
 *  badge's title and artist at the time: a cached repair stands only for that same badge. */
export interface ScBarFix { bad: string; title: string; artist: string; good: string; }
/** What the player bar's link stands for. A track started from SoundCloud's new track page can sit in the bar
 *  with "undefined" for the artist; candidates are the pages it may have been started from (the list's start, the
 *  view's page). Exactly one soundcloud.com candidate with the same last path segment repairs it; two or more
 *  (two artists with the same track slug) repair nothing; none: the last repair only when it was made for this very
 *  badge (link, title and artist), else nothing. `fix`: the repair to keep for the next call. `unresolved`: the link is
 *  broken and was not repaired, so it stands for no known track (status gives no track for it, a removal refuses it). */
export function scRepairBarUrl(badge: { url: string; title: string; artist: string }, candidates: (string | null | undefined)[], last: ScBarFix | null): { url: string; repaired: boolean; fix: ScBarFix | null; unresolved?: boolean } {
  const url = String(badge.url || "");
  if (!/\/\/[^/]+\/undefined\//.test(url)) return { url, repaired: false, fix: last };
  const slug = (u: string) => {
    const seg = u.split(/[?#]/)[0].replace(/\/+$/, "").split("/").pop() || "";
    try { return decodeURIComponent(seg).toLowerCase(); } catch { return seg.toLowerCase(); }
  };
  const want = slug(url);
  const seen = new Set<string>(), found: string[] = [];
  for (const c of candidates) {
    if (typeof c !== "string" || !/^https:\/\/(www\.)?soundcloud\.com\//i.test(c)) continue;
    const u = c.split(/[?#]/)[0];
    if (slug(u) !== want || seen.has(u.toLowerCase())) continue;
    seen.add(u.toLowerCase()); found.push(u);
  }
  if (found.length === 1) return { url: found[0], repaired: true, fix: { bad: url, title: badge.title, artist: badge.artist, good: found[0] } };
  if (found.length === 0 && last && last.bad === url && last.title === badge.title && last.artist === badge.artist)
    return { url: last.good, repaired: true, fix: last };
  return { url, repaired: false, fix: null, unresolved: true };
}
/** Whether a resolved track is the one the bar's badge names: same title, and the same artist when the badge
 *  has one (trimmed, inner spaces collapsed, case dropped). */
export function scBadgeMatches(t: { title: string; user: string }, badge: { title: string; artist: string }): boolean {
  const norm = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (norm(t.title) !== norm(badge.title)) return false;
  return !norm(badge.artist) || norm(t.user) === norm(badge.artist);
}

/** Whether the signed-in user may add to the active library's playlist / likes:
 *  { ok: true } or { ok: false, why }. */
export interface ScCan { ok: boolean; likes: boolean; why?: string; why_code?: string; why_vars?: Record<string, unknown>; }
/** the reason as the UI translates it: why (English), why_code and why_vars */
const cannot = (likes: boolean, code: string, why: string, vars?: Record<string, unknown>): ScCan =>
  ({ ok: false, likes, why, why_code: code, ...(vars ? { why_vars: vars } : {}) });
export async function scCanWrite(token: string): Promise<ScCan> {
  const lib = activeLib();
  if (!lib) return cannot(false, "no_library", "no playlist");
  if (lib.source && lib.source !== "soundcloud") return cannot(false, "can_other_source", "This playlist isn't on SoundCloud; tracks can only be added to SoundCloud playlists.");
  const me = await scMe(token);
  await healLibUrl(lib);
  if (!lib.url) return cannot(false, "can_no_link", "This playlist has no SoundCloud link yet; set it with Change link… in Settings.");
  const likes = likesUser(lib.url);
  if (likes) {
    if (likes.toLowerCase() !== me.permalink.toLowerCase())
      return cannot(true, "can_other_likes", `This playlist follows ${likes}'s likes, but you are signed in as ${me.username}.`, { likes, me: me.username });
    return { ok: true, likes: true };
  }
  const pl = await scResolve(lib.url);
  if (!pl || pl.kind !== "playlist") return cannot(false, "can_playlist_gone", "This playlist could not be found on SoundCloud.");
  if (pl.user_id !== me.id)
    return pl.user?.username
      ? cannot(false, "can_not_owner", `This playlist belongs to ${pl.user.username}; you can only add to your own playlists.`, { owner: pl.user.username })
      : cannot(false, "can_not_owner_anon", "This playlist belongs to someone else; you can only add to your own playlists.");
  return { ok: true, likes: false };
}

/** the records buildView prunes for a track that is in no playlist any more */
const PRUNED_MAPS = ["assigned", "by_hand", "rejected", "match_ok"];
/** one track's records of those, as they are */
const prunedRecords = (tid: TrackId): { tid: TrackId; snap: Snap } => ({ tid, snap: snapOf(PRUNED_MAPS.map((m) => [m, String(tid)])) });
/** the last track scSetInPlaylist removed, as it was: what its Undo puts back (this session only); `was` and `former`:
 *  the old uploads its row stood in for, and their records */
let scRemoved: { id: number; gen: number; lib: string; tid: TrackId; added: number | null; snap: Snap;
                 was?: Former[]; former: { tid: TrackId; snap: Snap }[] } | null = null;   // added null: DJ HQ's list had no row
let scRemovedSeq = 0;
/** put the removed track's records back: only those that are gone now; a file pinned to another track since, in any
 *  playlist, stays there (assignFile: a file belongs to at most one track) */
function putRemoved(r: { tid: TrackId; snap: Snap }): void {
  const tid = String(r.tid), file = r.snap.find(([m]) => m === "assigned")?.[2];
  const noPin = tid in STATE.assigned || (!!file && Object.keys(STATE.assigned).some((k) => k !== tid && STATE.assigned[k] === file));
  putSnap(r.snap.filter(([m, k, v]) => v !== null && !(k in ((STATE as any)[m] || {})) && !(noPin && (m === "assigned" || m === "by_hand"))));
}

/** where tid goes in the local list: next to its neighbours in SoundCloud's order (the local list may lack tracks) */
function placeIn(have: TrackId[], order: TrackId[], tid: TrackId): number {
  const i = order.indexOf(tid);
  for (let k = i - 1; k >= 0; k--) { const h = have.indexOf(order[k]); if (h >= 0) return h + 1; }
  for (let k = i + 1; k < order.length; k++) { const h = have.indexOf(order[k]); if (h >= 0) return h; }
  return have.length;
}

/** Add (or remove) a track to the active library's playlist or likes as the signed-in
 *  user, then patch the snapshot so the UI shows it right away; the next refresh
 *  reconciles with SoundCloud. meant: the library and the link the caller saw; with another library active, or
 *  another link on it, nothing is written. meant.at (add to a playlist): the place to put the track back at, as a
 *  removal answered it (sc_result.at, its index in SoundCloud's list); else it goes to the end (likes: on top).
 *  sc_result.unchanged: nothing was written (already there, or not there to remove, and no like either).
 *  sc_result.unsure (a removal on Likes): the unlike was sent, but nothing says the track was liked: no Undo.
 *  meant.check: called with the track (title, artist) after the reads, and again when the write goes out; a throw
 *  writes nothing (the route's check that SoundCloud's player still has the track a removal was meant for).
 *  meant.undo (add): the sc_result.undo of the removal this add undoes; the track then gets back its added time
 *  and the records pruned since (putRemoved). */
export async function scSetInPlaylist(token: string, url: string, add: boolean, alsoLike = false,
  meant: { lib?: string; link?: string; at?: number; undo?: number; check?: (t: { title: string; user: string }) => Promise<void> } = {}): Promise<any> {
  const lib = requireLib();
  if (lib.source && lib.source !== "soundcloud") throw appError("bad_request", "this playlist is not on SoundCloud, so nothing can be added to it there");
  if ((meant.lib && meant.lib !== lib.id)
      || (meant.link && meant.link !== lib.url && await expandScUrl(meant.link) !== lib.url))   // healLibUrl may have expanded a short link since
    throw appError("library_changed", "the active playlist is not the one this was meant for");
  if (!lib.playlist) throw appError("playlist_not_fetched", "fetch the playlist first");
  const can = await scCanWrite(token);
  if (!can.ok) throw appError(can.why_code || "bad_request", can.why || "cannot write to this playlist", can.why_vars);
  const t = await scResolve(url);
  if (!t || t.kind !== "track") throw appError("not_a_track", "that is not a SoundCloud track");
  const tid = String(t.id);
  const me = await scMe(token);
  const at = Number.isInteger(meant.at) && (meant.at as number) >= 0 ? meant.at as number : undefined;
  let unchanged = false, unsure = false, removedAt: number | undefined, order: TrackId[] | null = null;
  let newThere = false;   // an add: SoundCloud's list showed the track was not there
  const check = async () => { if (meant.check) await meant.check({ title: t.title || "", user: t.user?.username || "" }); };
  const before = meant.check ? check : undefined;   // once more when the request really goes out: the page may have to load first
  if (can.likes) {
    // the account's likes list, read just now, says whether the write is needed: a cached one may be behind a like or
    // unlike made on SoundCloud itself. No write only when it says so for certain (a cut one lacks the older likes).
    // Unknown (also while another read is under way, which is not waited for) sends the write, and a refusal throws
    // before the local row or its records are touched
    const read = likesLoading ? null : await likedIds(me, true).catch(() => null);
    const on = likesSay(read, tid);
    if (add && on) order = read!.ids;   // liked already: its row goes where the account has it, not on top
    if (add) newThere = on === false;
    // SoundCloud takes the unlike of a track that is not liked, and the Undo offered after it would like the track: an
    // unlike on "unknown" gets an Undo only when something says the track was liked: the list read just now (else the
    // last one read) has it; or that list is cut off, or none was ever read, and DJ HQ's list has it. An empty list
    // says nothing for either (the last like may be gone)
    if (!add && on === null) {
      const known = likesSnap && likesSnap.userId === me.id ? likesSnap : null;
      const listed = lib.playlist.tracks.some((x) => x.id === tid);
      unsure = !(known ? known.ids.includes(tid) || (listed && !known.complete && known.ids.length > 0) : listed);
    }
    await check();
    if (add !== on) await setLiked(token, me, tid, add, before);   // the cached likes follow (Your Likes reads them)
    else unchanged = true;
  } else {
    // the playlist update takes the whole track list: take SoundCloud's current one, not our snapshot,
    // and as the signed-in owner sees it (an anonymous read may leave out their private tracks)
    const pl = await scFetch("GET", `resolve?url=${encodeURIComponent(resolveKey(lib.url))}`, token);
    const ids: TrackId[] = (pl.tracks || []).map((x: any) => String(x.id)).filter((n: string) => Number(n) > 0);
    // tracks the read can't see (private ones) would be missing from the list we send, and
    // SoundCloud would drop them from the playlist: rather not write at all
    if (typeof pl.track_count === "number" && ids.length < pl.track_count)
      throw appError("sc_partial_playlist", `SoundCloud showed DJ HQ only ${ids.length} of the playlist's ${pl.track_count} tracks, so it was left unchanged `
        + "(saving would remove the ones it can't see). Add or remove the track on SoundCloud instead.", { seen: ids.length, total: pl.track_count, n: pl.track_count });
    await check();   // the read above takes a moment: the player may have moved on meanwhile
    if (!add && ids.indexOf(tid) >= 0) removedAt = ids.indexOf(tid);
    const next = add ? (ids.includes(tid) ? ids : at !== undefined ? [...ids.slice(0, at), tid, ...ids.slice(at)] : [...ids, tid])
      : ids.filter((n) => n !== tid);
    if (next.length !== ids.length)   // the web player's own shape: plain ids, whole list
      await scFetch("PUT", `playlists/${pl.id}`, token, { playlist: { tracks: next.map(Number) } }, before);
    else unchanged = true;
    if (add) newThere = !unchanged;
    // where it now is in SoundCloud's list: the place asked for, or the one it already had there
    if (add && (at !== undefined || unchanged)) order = next;
    resolveCache.delete(resolveKey(lib.url));
  }
  // a removal keeps what its Undo puts back; an add that undoes it (the last one, of this track here) takes it
  const was = lib.playlist.tracks.find((x) => x.id === tid);
  let undo: number | undefined;
  if (!add && !unchanged && !unsure) {   // also without a row here: SoundCloud had the track, so there is something to undo
    undo = ++scRemovedSeq;
    scRemoved = { id: undo, gen: STATE_GEN, lib: lib.id, added: was ? was.added || 0 : null, ...prunedRecords(tid),
                  was: was?.was, former: (was?.was || []).map((w) => prunedRecords(w.id)) };
  }
  const back = add && scRemoved && meant.undo === scRemoved.id && scRemoved.gen === STATE_GEN
    && scRemoved.lib === lib.id && scRemoved.tid === tid ? scRemoved : null;
  // patch the snapshot: likes list newest first, playlists in order of adding
  lib.playlist.tracks = lib.playlist.tracks.filter((x) => x.id !== tid);
  lib.snap_at = Date.now();
  if (add) {
    // a row that is here already keeps its added time unless the track is new on SoundCloud; also for an Undo sent
    // again after its answer was lost (back is gone by then)
    const added = back ? back.added : was && (!newThere || meant.undo !== undefined) ? was.added || 0 : null;
    const row = trackFromApi(t, added ?? Date.now());
    const former = back ? back.was : was?.was;
    if (former) row.was = former;
    if (order) lib.playlist.tracks.splice(placeIn(lib.playlist.tracks.map((x) => x.id), order, tid), 0, row);
    else if (can.likes) lib.playlist.tracks.unshift(row);
    else lib.playlist.tracks.push(row);
    // a local file previously "found" as this track is now a real match
    for (const k of Object.keys(STATE.found)) if (STATE.found[k].id === tid) delete STATE.found[k];
    if (back) { for (const r of [back, ...back.former]) putRemoved(r); scRemoved = null; }
  }
  saveState();
  const view = await buildView();
  view.sc_result = { id: tid, added: add, title: t.title || "", user: t.user?.username || "",
                     ...(unchanged ? { unchanged: true } : {}), ...(unsure ? { unsure: true } : {}), ...(removedAt !== undefined ? { at: removedAt } : {}),
                     ...(undo !== undefined ? { undo } : {}) };
  if (add && alsoLike && !can.likes) {   // "also like what I add": a failure here must not undo the add
    try { await setLiked(token, me, tid, true); view.sc_result.liked = true; }
    catch (e: any) { const it = errItem("", e); view.sc_result.liked = false; view.sc_result.like_error = e.message; view.sc_result.like_error_code = it.code; view.sc_result.like_error_vars = it.vars; }
    if (view.sc_result.liked) delete view.sc_result.unchanged;   // the like was a write
  }
  return view;
}

// ---------------- likes (the Discover bar's heart, the Your Likes page) ----------------

/** `tracks`: the data of the liked tracks that is known, in the order of `ids` (null: none). `fresh`: that data was
 *  fetched for this read of the list. A read of the list keeps the data of the ids still liked from the one before
 *  (`fresh: false`), for lookups only (knownLink): the Likes page shows it only once likedTracks has fetched the
 *  data of every id again, so a title or a Free DL link SoundCloud changed meanwhile shows. */
interface LikesSnap { userId: number; at: number; ids: TrackId[]; complete: boolean; tracks: PlTrack[] | null; fresh: boolean; }
let likesSnap: LikesSnap | null = null;
let likesLoading: Promise<LikesSnap> | null = null;
/** likes and unlikes made while that read is under way: it may have seen the list from before them */
let likesLate: { userId: number; tid: TrackId; on: boolean }[] = [];
const likedWith = (ids: TrackId[], tid: TrackId, on: boolean) => { const rest = ids.filter((x) => x !== tid); return on ? [tid, ...rest] : rest; };
const LIKES_TTL = 5 * 60 * 1000;

/** The signed-in user's liked track ids, newest first, cached for a few minutes
 *  (fetchLikeIds reads the public likes list, so this needs no token). */
async function likedIds(me: ScUser, force = false): Promise<LikesSnap> {
  if (!force && likesSnap && likesSnap.userId === me.id && Date.now() - likesSnap.at < LIKES_TTL) return likesSnap;
  if (likesLoading) return likesLoading;
  likesLoading = (async () => {
    likesLate = [];
    try {
      await ensureClientId();
      let read: { ids: TrackId[]; complete: boolean };
      try { read = await fetchLikeIds(me.id); }
      catch (e: any) {
        if (e.status !== 401 && e.status !== 403) throw e;
        STATE.client_id = null; await ensureClientId();   // stale client id: scrape it again, once
        read = await fetchLikeIds(me.id);
      }
      let { ids } = read;
      for (const w of likesLate) if (w.userId === me.id) ids = likedWith(ids, w.tid, w.on);
      // the same account: what is known of the tracks still liked stays for lookups (knownLink keeps working
      // until the data is fetched again, once per read of the list: likedTracks); another account starts without any
      const had = new Map((likesSnap && likesSnap.userId === me.id ? likesSnap.tracks || [] : []).map((t) => [t.id, t]));
      const kept = ids.filter((id) => had.has(id)).map((id) => had.get(id)!);
      likesSnap = { userId: me.id, at: Date.now(), ids, complete: read.complete, tracks: kept.length ? kept : null, fresh: false };
      return likesSnap;
    } finally { likesLoading = null; }
  })();
  return likesLoading;
}
/** Whether a likes list says the track is liked. null: it can't tell (no list, or one that lacks it but is cut at
 *  1,000 or empty, which a private profile's is too). */
export function likesSay(list: LikesSnap | null, tid: TrackId): boolean | null {
  return !list ? null : list.ids.includes(tid) ? true : list.complete ? false : null;
}
/** What the Discover bar may already know: the likes list as read last, else null; when it is not fresh,
 *  a refresh starts in the background, so a later poll has it. */
export function likedIdsCached(me: ScUser): LikesSnap | null {
  const fresh = likesSnap && likesSnap.userId === me.id && Date.now() - likesSnap.at < LIKES_TTL;
  if (!fresh) likedIds(me).catch(() => {});
  return likesSnap && likesSnap.userId === me.id ? likesSnap : null;
}
/** The liked tracks as snapshot rows: the data of every liked id is fetched once per read of the list (a quiet one
 *  too), so what SoundCloud changed since the last read shows; the data kept from the earlier read is for lookups. */
async function likedTracks(me: ScUser, force = false): Promise<PlTrack[]> {
  const snap = await likedIds(me, force);
  if (snap.tracks && snap.fresh) return snap.tracks;
  const got: Record<string, any> = {};
  for (let i = 0; i < snap.ids.length; i += 40) {
    const arr = await scFetch("GET", `tracks?ids=${snap.ids.slice(i, i + 40).join(",")}`);
    for (const t of arr || []) got[String(t.id)] = t;
  }
  snap.tracks = snap.ids.map((id) => got[id] ? trackFromApi(got[id], 0) : null).filter((t): t is PlTrack => !!t);
  snap.fresh = true;
  return snap.tracks;
}

async function setLiked(token: string, me: ScUser, tid: TrackId, on: boolean, before?: () => Promise<void>): Promise<void> {
  await scFetch(on ? "PUT" : "DELETE", `users/${me.id}/track_likes/${tid}`, token, undefined, before);
  if (likesLoading) likesLate.push({ userId: me.id, tid, on });
  if (likesSnap && likesSnap.userId === me.id) {   // keep the cache in step
    likesSnap.ids = likedWith(likesSnap.ids, tid, on);
    if (likesSnap.tracks) {
      likesSnap.tracks = likesSnap.tracks.filter((x) => x.id !== tid);
      if (on) { try { likesSnap.tracks.unshift(trackFromApi(await scFetch("GET", `tracks/${tid}`), 0)); } catch { likesSnap.tracks = null; } }
    }
  }
}

/** Like (or unlike) a track as the signed-in user. When the active library follows
 *  this user's likes, that is the same as adding it there, so the snapshot is patched too. */
export async function scSetLiked(token: string, url: string, on: boolean): Promise<any> {
  const me = await scMe(token);
  const lib = activeLib();
  const mine = lib && likesUser(lib.url)?.toLowerCase() === me.permalink.toLowerCase();
  if (mine && lib?.playlist) {
    const view = await scSetInPlaylist(token, url, on);
    view.sc_like = { id: view.sc_result.id, liked: on, title: view.sc_result.title };
    return view;
  }
  const t = await scResolve(url);
  if (!t || t.kind !== "track") throw appError("not_a_track", "that is not a SoundCloud track");
  await setLiked(token, me, String(t.id), on);
  const view = await buildView();
  view.sc_like = { id: String(t.id), liked: on, title: t.title || "", user: t.user?.username || "" };
  return view;
}

/** The Your Likes page: every track the signed-in user liked, with the file that
 *  covers it in any library (matched through the playlist, a "found" file, or by
 *  name and length like the Downloads inbox does) and the playlists it is in. */
/** a collection file that is a SoundCloud track (`lib`: the playlist that has it, "" for none) */
type CollHave = { lib: string; file: string; path: string; lossy: boolean; score: number | null };
const fileHave = (f: LocalFile, score: number | null = null): CollHave =>
  ({ lib: "", file: collDisplay(f.path), path: f.path, lossy: LOSSY.test(f.fmt[0]), score });
/** file path (as NFC) -> the ids of the tracks `STATE.assigned` pins it to (any entry: by hand or not, as
 *  buildView turns a found record into a pin). Built once per Likes check or Discover bar. */
function pinsByFile(): Map<string, TrackId[]> {
  const out = new Map<string, TrackId[]>();
  for (const [tid, file] of Object.entries(STATE.assigned)) {
    if (!file || !isTrackId(tid)) continue;
    const k = file.normalize("NFC");
    out.set(k, [...(out.get(k) || []), tid]);
  }
  return out;
}
/** The tracks a collection file's own records name, in this order: the track it is pinned to (`pins`, from
 *  pinsByFile: a pin wins in every playlist and in the whole collection), else its found record, else the Free DL
 *  record of the download it came in as (kept while the file is in the collection; one from 3.x has no found
 *  record); none: []. */
function recordedTracks(p: string, pins: Map<string, TrackId[]>): TrackId[] {
  const pinned = pins.get(p.normalize("NFC"));
  if (pinned?.length) return pinned;
  const fnd = STATE.found["x:" + p];
  if (fnd) return [fnd.id];
  const origin = STATE.dl_origin || {};
  const k = dlOriginKey(origin, p);
  return k === undefined ? [] : [origin[k].track];
}
/** a playlist row's file as Likes and the Discover bar read it (rowFiles) */
interface RowFile { file: string; score: number; check: boolean;
  /** a doubted match's other half of a near tie (a file): the row's own match may be either, so neither goes to a track the playlist leaves without */
  tie?: string; }
/** The user set a track to "no file": Missing (`overrides`) or No file (`assigned` holds ""): the playlist shows none,
 *  and neither Likes nor the Discover bar find one in the collection for it. The one test rowFiles, scPlaying and
 *  scLikesCheck share. */
const setMissingByHand = (id: number | string): boolean => STATE.overrides[String(id)] === "missing" || STATE.assigned[String(id)] === "";
/** A playlist row's automatic match the user is asked to look at ("Check file"): matchFiles doubts it (a near tie, a
 *  length or a name that is off) and the user has neither confirmed that file (`match_ok`) nor set the track to have it.
 *  A pin is never one. The view's `check_match` and rowFiles use this one test, so the playlist, Likes and the bar
 *  cannot disagree. */
const matchDoubted = (id: TrackId, file: string, score: number, doubt: Map<TrackId, MatchDoubt>): boolean =>
  score >= 0 && doubt.has(id) && STATE.match_ok[String(id)] !== file && STATE.overrides[String(id)] !== "have";
/** whether a recorded track names this row: it is the row, or the old upload the row stands in for (`heir`) */
const namesRow = (recorded: TrackId, id: TrackId, heir: Map<TrackId, TrackId>): boolean => recorded === id || heir.get(recorded) === id;
/** The files of a playlist's rows as Likes and the Discover bar read them (`fmap`: the collection's files by key,
 *  `pins`: pinsByFile): row id -> its file key, matchLib's score (negative for a pin) and whether it is one to check. A row has only the file its playlist's match gives it, so every pin as the
 *  view settles it (settledPins), the row that stands in for an old upload (standIns), "Not this file" and the Free DL
 *  records have already decided. No file for a row set to missing by hand. An automatic match (not a pin) whose
 *  file's own records (recordedTracks) name another track than the row or the old upload it stands in for is not the
 *  row's: the file is free for the track its records name. `check`: the row's match is one to look at, as the view
 *  says ("Check file", matchDoubted): a length or a name that is off, a near tie, not yet confirmed; such a file is
 *  the row's in the playlist but neither Likes nor the bar call it owned. Reads the state only. */
function rowFiles(lib: Library, files: LocalFile[], fmap: Map<string, LocalFile>, pins: Map<string, TrackId[]>): Map<TrackId, RowFile> {
  const tracks = lib.playlist!.tracks;
  const settled = settledPins(lib, libTrackIds(lib), fmap, true, () => false);
  const { manual, rejected } = matchInput(tracks, settled);
  const { matched, doubt } = matchLib(lib, files, tracks, manual, rejected);
  const { heir } = standIns(tracks);
  const out = new Map<TrackId, RowFile>();
  for (const [id, [file, score]] of matched) {
    if (!fmap.has(file) || setMissingByHand(id)) continue;
    if (score >= 0) {
      const rec = recordedTracks(file, pins);
      if (rec.length && !rec.some((x) => namesRow(x, id, heir))) continue;
    }
    const check = matchDoubted(id, file, score, doubt), d = doubt.get(id);
    out.set(id, { file, score, check, ...(check && d?.why === "file" && d.other ? { tie: d.other } : {}) });
  }
  return out;
}
/** The files a row's old upload said "Not this file" to, by the row's id (`matchLib` gives a reupload row those too,
 *  standIns): what collectionHave must keep from a listed track as well. Reads the state only. */
function heirRejects(libs: Library[]): Map<TrackId, Set<string>> {
  const out = new Map<TrackId, Set<string>>();
  for (const lib of libs) {
    if (!lib.playlist) continue;
    for (const [old, id] of standIns(lib.playlist.tracks).heir) {
      const rej = STATE.rejected[String(old)];
      if (!rej?.length) continue;
      let set = out.get(id);
      if (!set) out.set(id, (set = new Set()));
      for (const f of rej) set.add(f);
    }
  }
  return out;
}
/** Which of `tracks` (liked or playing tracks no playlist's match gave a file: the ones no playlist lists, and the
 *  listed ones whose playlist left them without) the collection's files are, added to
 *  `have` for those it lacks: the file's recorded track first, then name and length (`min`: how well they must fit),
 *  with a cheap shared-word filter (the collection can be large). A file's recorded identity wins (recordedTracks: its
 *  pin, its found record, its Free DL record; the exact id, no stand-in); a record naming no track of `tracks` leaves
 *  the file out of the guessing. A file a track said "Not this file" to (`STATE.rejected`) is never given to it, by a
 *  record or by name, and a recorded file whose track said no is out of the guessing too. `used`: files that
 *  playlists' rows have already. `extraNo`: files a track is also refused (heirRejects: the old upload a reupload
 *  stands in for said no). */
function collectionHave(tracks: PlTrack[], files: LocalFile[], used: Set<string>, have: Map<TrackId, CollHave>,
                        pins: Map<string, TrackId[]>, min = MATCH_MIN, extraNo: Map<TrackId, Set<string>> = new Map()): void {
  const ids = new Set(tracks.map((t) => t.id));
  const no = (id: TrackId, f: LocalFile): boolean => !!STATE.rejected[String(id)]?.includes(f.name) || !!extraNo.get(id)?.has(f.name);
  const loose: LocalFile[] = [];
  for (const f of files) {
    if (used.has(f.path)) continue;
    // a file's recorded identity decides (recordedTracks), else its name and length. A record naming no track
    // of the list means the file is no track of it: it is not guessed at by name either
    const rec = recordedTracks(f.path, pins);
    if (!rec.length) { loose.push(f); continue; }
    const at = rec.find((x) => ids.has(x) && !no(x, f));
    if (at !== undefined && !have.has(at)) have.set(at, fileHave(f));
  }
  const tnames = trackMatchNames(tracks);
  const toks = tracks.map((t) => nameToks(tnames.get(t.id)!));
  const fits: { score: number; id: TrackId; f: LocalFile }[] = [];
  for (const f of loose) {
    const ft = norm(f.base).split(" ").filter(Boolean);
    for (const [i, t] of tracks.entries()) {
      if (have.has(t.id) || no(t.id, f) || !ft.some((w) => toks[i].has(w))) continue;
      const [, score] = bestTrackNames([f.base], f.dur, [t], tnames);
      if (score >= min) fits.push({ score, id: t.id, f });
    }
  }
  // the closest fits first: a track gets its best file, a file is one track's
  const taken = new Set<string>();
  for (const { score, id, f } of fits.sort((a, b) => b.score - a.score)) {
    if (have.has(id) || taken.has(f.path)) continue;
    have.set(id, fileHave(f, Math.min(1, score)));
    taken.add(f.path);
  }
}

export async function scLikesCheck(token: string, force = false): Promise<any> {
  const me = await scMe(token);
  const tracks = await likedTracks(me, force);
  const ids = new Set(tracks.map((t) => t.id));
  const have = new Map<TrackId, CollHave>();
  const inPl = new Map<TrackId, string[]>();
  const usedPaths = new Set<string>();
  const libs = STATE.libraries.filter((l) => l.playlist);
  for (const lib of libs) await buildView(lib);   // settles each playlist's pins first (found records, files that moved)
  const pins = pinsByFile();
  const files = await scanCollection();
  const fmap = new Map(files.map((f) => [f.name, f]));
  for (const lib of libs) {
    const mine = rowFiles(lib, files, fmap, pins);
    for (const { file, tie } of mine.values()) { usedPaths.add(file); if (tie) usedPaths.add(tie); }
    for (const r of lib.playlist!.tracks) {
      if (!ids.has(r.id)) continue;
      inPl.set(r.id, [...(inPl.get(r.id) || []), libName(lib)]);
      // a doubted match is the playlist row's file, but not one Likes call owned (the bar says the same)
      const row = mine.get(r.id);
      if (row && !row.check && !have.has(r.id)) have.set(r.id, { ...fileHave(fmap.get(row.file)!), lib: libName(lib) });
    }
  }
  // the rest of the collection: tracks no playlist lists, and listed ones their playlists left without a file or
  // doubted (not the ones set to missing by hand)
  collectionHave(tracks.filter((t) => !have.has(t.id) && !setMissingByHand(t.id)),
                 files, usedPaths, have, pins, MATCH_MIN, heirRejects(libs));
  const active = activeLib();
  const rows = tracks.map((t, i) => {
    const { artist, title } = artistTitle(t);
    return { n: i + 1, id: t.id, title, artist, user: t.user, dur: fmtDur(t.dur), url: t.url, art: t.art,
             links: trackLinks(t, deadOf(t.id)), have: have.get(t.id) || null, in_playlist: inPl.get(t.id) || [],
             in_active: !!active?.playlist?.tracks.some((x) => x.id === t.id) };
  });
  return { user: me, fetched_at: likesSnap?.at || Date.now(), total: rows.length,
           have: rows.filter((r) => r.have).length, missing: rows.filter((r) => !r.have).length,
           likes_lib: !!(active && likesUser(active.url)?.toLowerCase() === me.permalink.toLowerCase()),
           // how many of the newest likes were read, when there are more than the 1000 a list is cut at; else 0
           capped: likesSnap && !likesSnap.complete && likesSnap.ids.length >= 1000 ? likesSnap.ids.length : 0,
           tracks: rows };
}

// ---------------- music folders in a cloud drive (sync: syncmusic.ts) ----------------

/** A lease on the music folders an operation changes (another computer's DJ HQ leaves them alone
 *  meanwhile): check() before each file (throws sync_locked once another computer took the folder
 *  over), release() once at the end. Without sync: one that holds nothing. */
export interface FileLease { release(): void; check(): void; }
export interface LeaseOptions { wait?: boolean; maxWaitMs?: number; onWait?: (holder: any) => void; abort?: () => boolean; }
/** What sync adds to the file operations (syncmusic.ts sets them; none by default, and then
 *  every operation works as without sync). */
export interface SyncHooks {
  /** the leases of the cloud music folders these paths lie in (throws sync_locked: another computer has one) */
  guard?: (paths: string[], op: string, o?: LeaseOptions) => Promise<FileLease>;
  /** files of the collection that moved or got another name (the other computers' records follow) */
  moved?: (pairs: { from: string; to: string; kind: MoveKind }[]) => void;
  /** the file lies in a music folder another computer may change (a cloud folder) */
  shared?: (p: string) => boolean;
  /** Undo of a sync action (history undo type "sync") */
  undo?: (u: any) => Promise<void>;
  /** convert a download before it goes into this folder, so only the finished file enters it */
  finishFirst?: (dir: string) => boolean;
  /** a file's availability from its stat (tests; default statAvailability) */
  avail?: (p: string, st: fs.Stats) => FileAvail;
  /** list iCloud stubs (".X.mp3.icloud") as their files, only in the cloud (default: on macOS) */
  stubs?: boolean;
  /** a file gone from a music folder another computer may change: how long (ms) what DJ HQ knows
   *  of it waits before it is forgotten (0: at once). Another computer's rename or move of it is
   *  on its way (the moves journal takes the records along once the file is here), or a cloud
   *  client took it away for a moment; forgetting it now would delete it on every computer. */
  holdGone?: (p: string) => number;
}
let SYNC: SyncHooks = {};
/** files gone from a folder another computer may change, and since when (buildView, holdGone) */
const GONE_SINCE = new Map<string, number>();
export function setSyncHooks(h: SyncHooks): void { SYNC = { ...SYNC, ...h }; }
const NO_LEASE: FileLease = { release() {}, check() {} };
/** the leases for a file operation on these paths (syncmusic.ts; one that holds nothing without sync), and
 *  the files held from the background reads (holdFiles) until the lease is released */
export async function fileLease(paths: (string | null | undefined)[], op: string, o?: LeaseOptions): Promise<FileLease> {
  const list = paths.filter((p): p is string => typeof p === "string" && !!p);
  const letGo = await holdFiles(list);
  try {
    const l = SYNC.guard && list.length ? await SYNC.guard(list, op, o) : NO_LEASE;
    return { check: () => l.check(), release: () => { try { l.release(); } finally { letGo(); } } };
  } catch (e) { letGo(); throw e; }
}
/** the files DJ HQ just moved or renamed inside the collection, for the other computers (never throws) */
function movedFiles(pairs: { from: string; to: string; kind: MoveKind }[]): void {
  if (SYNC.moved && pairs.length) try { SYNC.moved(pairs); } catch { /* never the move's problem */ }
}
const isOnline = (f: { avail?: string }) => f.avail === "online_only";
/** a file's availability now: on this disk, only in the cloud (reading it downloads it), or
 *  unknown (no such file either) */
export function fileAvail(p: string, st?: fs.Stats): FileAvail {
  try { st = st || fs.statSync(p); } catch { return "unknown"; }
  return SYNC.avail ? SYNC.avail(p, st) : statAvailability(st);
}
/** a run over many files checks its lease before each one: null while it holds, else why it
 *  stops (another computer took the folder over: the files done so far stay done) */
function leaseLost(l: FileLease): { code: string; text: string; vars?: Record<string, unknown> } | null {
  try { l.check(); return null; }
  catch (e: any) { return { code: String(e?.code || "sync_locked"), text: String(e?.message || e), ...(e?.vars ? { vars: e.vars } : {}) }; }
}

// ---------------- local scan ----------------

function lookupTag(tags: Record<string, string>, key: string): string {
  for (const k of Object.keys(tags)) if (k.toLowerCase() === key) return String(tags[k]);
  return "";
}

/** One ffprobe call per file: duration + stream format + current tags. */
async function probe(p: string): Promise<{ dur: number; fmt: [string, number, number]; tags: [string, string, string] }> {
  const empty = { dur: 0, fmt: ["", 0, 0] as [string, number, number], tags: ["", "", ""] as [string, string, string] };
  try {
    const r = await run(FFPROBE, ["-v", "error", "-select_streams", "a:0",
      "-show_entries",
      "stream=codec_name,sample_rate,bits_per_sample,bits_per_raw_sample:stream_tags=artist,title,genre:format=duration:format_tags=artist,title,genre",
      "-of", "json", p], 30000);
    const j = JSON.parse(r.stdout);
    const s = j.streams?.[0] || {};
    const tags = { ...(j.format?.tags || {}), ...(s.tags || {}) };
    return {
      dur: parseFloat(j.format?.duration || "0") || 0,
      // FLAC and ALAC give their depth only as bits_per_raw_sample
      fmt: [s.codec_name || "", parseInt(s.sample_rate || "0", 10) || 0, Number(s.bits_per_sample) || Number(s.bits_per_raw_sample) || 0],
      tags: [lookupTag(tags, "artist"), lookupTag(tags, "title"), lookupTag(tags, "genre")],
    };
  } catch {
    return empty;
  }
}

/** Why a file won't play on the player (null: it plays): "24-bit", "96 kHz", "FLAC unsupported",
 *  or "WAV header" for a WAV that is fine apart from its WAVE_FORMAT_EXTENSIBLE header (`wext`). */
export function compatReason(fmt: [string, number, number], devKey: string, wext = false): string | null {
  const [codec, sr, bits] = fmt;
  const d = DEVICES[devKey] || DEVICES["xdj-700"];
  if ((codec === "flac" && !d.flac) || (codec === "alac" && !d.alac)) return codec.toUpperCase() + " unsupported";
  if (codec.startsWith("pcm") || codec === "flac" || codec === "alac") {
    if (bits && bits > d.wavBits) return `${bits}-bit`;
    if (sr && !d.srs.includes(sr)) return `${sr / 1000} kHz`;
    return wext && d.wext ? "WAV header" : null;
  }
  if (codec === "mp3" || codec === "aac")
    return !sr || [32000, 44100, 48000].includes(sr) ? null : `${sr / 1000} kHz`;
  return (codec || "unknown").toUpperCase() + " unsupported";
}

/** name: the key the UI and state use (relative to its library folder, "/"-separated,
 *  prefixed with the folder name for extra folders); base: the file name alone. */
interface LocalFile { name: string; base: string; path: string; dur: number; fmt: [string, number, number]; tags: [string, string, string];
  /** when the file came (ms): its creation date, else its change date; the date `file_added` kept for it wins */
  added?: number;
  /** musical key from the file's tags */
  key?: string | null;
  /** a WAV's LIST/INFO [artist, title] (null: it has none, so rekordbox shows no names even
   *  when its ID3 chunk has them); undefined for other formats */
  info?: [string, string] | null;
  /** a WAV's ID3 chunk [artist, title] ("" each when absent); undefined for other formats */
  id3?: [string, string] | null;
  /** the ID3 tag holds a picture, and that tag's version (0: none) */
  pic?: boolean; tagv?: number;
  /** a WAV with a WAVE_FORMAT_EXTENSIBLE header (readKeyInfo's ext) */
  wext?: boolean;
  /** only in the cloud ("online_only": never read, a read would download it), or not to be told
   *  ("unknown": read as any file); absent: on this disk */
  avail?: "online_only" | "unknown";
  /** only in the cloud and never probed here: duration, format, tags and key are not known */
  unprobed?: true; }

const keyEntry = (k: ReturnType<typeof readKeyInfo>): [string | null, boolean | null, [string, string] | null, [string, string] | null, boolean, number, boolean] =>
  [k.key, k.pn, k.info ? [k.info.artist, k.info.title] : null, k.id3 ? [k.id3.artist, k.id3.title] : null, !!k.pic, k.ver || 0, !!k.ext];

async function refreshCache(p: string): Promise<void> {
  const st = fs.statSync(p);
  const pr = await probe(p);
  STATE.dur_cache[p] = [st.size, Math.floor(st.mtimeMs / 1000), pr.dur, pr.fmt, pr.tags, keyEntry(readKeyInfo(p))];
  COLL_DIRTY = true;   // the file changed under DJ HQ's own hands: the index rereads it
}

/** A library folder that can't be listed right now: "missing" (not there: an unmounted
 *  drive, a renamed folder, a cloud folder not synced yet), "unreadable" (no permission),
 *  or "empty" (readable, but no audio files in it). */
interface FolderAway { dir: string; why: "missing" | "unreadable" | "empty" | "waiting";
  /** it is the library's main folder */
  main?: true;
  /** it is on a drive that is not mounted (an unplugged disk): away, not moved or deleted */
  drive?: true; }
/** The folder is on a volume that isn't mounted right now: macOS /Volumes/<name> or a Windows
 *  drive letter. */
export function driveMissing(d: string): boolean {
  const there = (p: string) => { try { return fs.existsSync(p); } catch { return true; } };
  const abs = path.resolve(d);
  if (process.platform === "win32") { const root = path.parse(abs).root; return !!root && !there(root); }
  const seg = abs.split("/").filter(Boolean);
  return process.platform === "darwin" && seg[0] === "Volumes" && seg.length >= 2 && !there("/" + seg.slice(0, 2).join("/"));
}
export function folderTrouble(d: string): "missing" | "unreadable" | null {
  try { if (!fs.statSync(d).isDirectory()) return "missing"; }
  catch (e: any) { return e?.code === "ENOENT" || e?.code === "ENOTDIR" ? "missing" : "unreadable"; }
  try { fs.readdirSync(d); return null; } catch { return "unreadable"; }
}

/** The in-memory index of the collection: every audio file of every root, keyed by absolute
 *  path (LocalFile.name is the path). Built by scanCollection and kept between views while
 *  the watcher confirms nothing changed; any mutation or watcher event marks it dirty. */
let COLL_CACHE: { files: LocalFile[]; away: FolderAway[] } | null = null;
let COLL_DIRTY = true;
/** bumped whenever a scan found the collection changed (memoised matches key off it) */
export let COLL_VERSION = 0;
/** true while a watcher keeps the index fresh (set by watch.ts); without one every view rescans */
let WATCHING = false;
export function setWatching(on: boolean): void { WATCHING = on; if (!on) COLL_DIRTY = true; }
/** something changed under the roots (a file op of DJ HQ's, a watcher event): rescan next time */
export function collDirty(): void { COLL_DIRTY = true; }

/** Every audio file of the collection: all roots, with their subfolders where the root asks
 *  for that. With `away`, the roots that could not be listed (or came back empty) are
 *  reported there. A path reachable twice (nested roots) is listed once. */
async function scanCollection(away?: FolderAway[], sweep = true): Promise<LocalFile[]> {
  if (WATCHING && !COLL_DIRTY && COLL_CACHE) {
    away?.push(...COLL_CACHE.away);
    return COLL_CACHE.files;
  }
  const out: LocalFile[] = [];
  const got: FolderAway[] = [];
  const seenPath = new Set<string>();
  if (!SCAN_BUSY++) SCANNED = { found: 0, probed: 0 };
  try {
    for (const r of collRoots()) {
      const d = r.path;
      const why = folderTrouble(d);
      if (why) { got.push({ dir: d, why, ...(why === "missing" && driveMissing(d) ? { drive: true as const } : {}) }); continue; }
      const list = await scanFolder(d, !!r.subfolders, sweep, SCANNED);
      if (!list.length) got.push({ dir: d, why: "empty" });
      for (const f of list) {
        if (seenPath.has(f.path)) continue;
        seenPath.add(f.path);
        out.push({ ...f, name: f.path });
      }
    }
  } finally { SCAN_BUSY--; }
  const changed = !COLL_CACHE
    || COLL_CACHE.files.length !== out.length
    || COLL_CACHE.files.some((f, i) => f.path !== out[i].path || f.dur !== out[i].dur
         || f.fmt.join() !== out[i].fmt.join() || f.tags.join("\u0000") !== out[i].tags.join("\u0000") || f.key !== out[i].key
         || f.avail !== out[i].avail || f.unprobed !== out[i].unprobed)
    || JSON.stringify(COLL_CACHE.away) !== JSON.stringify(got);
  if (changed) COLL_VERSION++;
  COLL_CACHE = { files: out, away: got };
  COLL_DIRTY = false;
  away?.push(...got);
  return out;
}
/** scans of the collection going on now (GET /api/collection/availability says so) */
let SCAN_BUSY = 0;
export const scanBusy = () => SCAN_BUSY > 0;
/** audio files seen and files probed by the collection scan running now, else by the last one */
let SCANNED = { found: 0, probed: 0 };
export const scanProgress = (): { busy: boolean; found: number; probed: number } => ({ busy: scanBusy(), ...SCANNED });
/** Every file of the collection (a scan, or the index while the watcher keeps it fresh). */
export const collectionFiles = (): Promise<LocalFile[]> => scanCollection();
/** The files the last scan found (null: none yet), without scanning. */
export const lastScan = (): LocalFile[] | null => COLL_CACHE?.files || null;
export type { LocalFile };

/** The collection's files for a library view (the library argument is historic: every
 *  playlist sees the whole collection). */
async function scanLocal(_lib?: Library | null, away?: FolderAway[], sweep = true): Promise<LocalFile[]> {
  return scanCollection(away, sweep);
}

/** Audio files inside a folder (and, with `recursive`, its subfolders), probed once
 *  and cached by size+mtime. Names are relative to the folder, "/"-separated. */
/** A temp file DJ HQ wrote next to a library file ("<name>.<ext>.tmp.<same ext>", see writeTags)
 *  that nothing writes any more: older than 15 minutes and not being written now. */
const STALE_TMP = /^.+\.([A-Za-z0-9]+)\.tmp\.\1$/i;
const STALE_TMP_AGE = 15 * 60 * 1000;
function staleTmp(p: string, name: string): boolean {
  if (!STALE_TMP.test(name) || LIVE_TMP.has(p)) return false;
  try { return Date.now() - fs.statSync(p).mtimeMs > STALE_TMP_AGE; } catch { return false; }
}
/** the error says the file isn't there (any more) */
const goneNow = (e: unknown): boolean => { const c = (e as { code?: unknown } | null)?.code; return c === "ENOENT" || c === "ENOTDIR"; };
/** `sweep` (library folders only, never the downloads folder): a stale temp file of DJ HQ's
 *  (staleTmp) is removed, best effort. A quit in the middle of a write can leave one. */
async function scanFolder(d: string, recursive = false, sweep = false, count?: { found: number; probed: number }): Promise<LocalFile[]> {
  const cache = STATE.dur_cache;
  const files: LocalFile[] = [];
  const seen = new Set<string>();
  const availOf = SYNC.avail || ((_p: string, st: fs.Stats) => statAvailability(st));
  const stubs = SYNC.stubs ?? process.platform === "darwin";
  const listed = (rel: string, f: string, p: string, en: CacheEntry | undefined, avail?: "online_only" | "unknown", st?: fs.Stats) => {
    const added = STATE.file_added?.[p] || (st ? Math.round(st.birthtimeMs || st.mtimeMs) : 0);
    const wav = path.extname(f).toLowerCase() === ".wav";
    if (!en) {   // only in the cloud, never probed: nothing known but its name
      files.push({ name: rel + f, base: f, path: p, added, dur: 0, fmt: ["", 0, 0], tags: ["", "", ""], key: null, pic: false, tagv: 0,
                   ...(wav ? { info: null, id3: null, wext: false } : {}), avail: "online_only", unprobed: true });
      return;
    }
    files.push({ name: rel + f, base: f, path: p, added, dur: en[2], fmt: en[3], tags: en[4],
                 key: en[5]?.[0] ?? null, pic: !!en[5]?.[4], tagv: en[5]?.[5] ?? 0,
                 ...(wav ? { info: en[5]?.[2] ?? null, id3: en[5]?.[3] ?? null, wext: !!en[5]?.[6] } : {}), ...(avail ? { avail } : {}) });
  };
  const walk = async (dir: string, rel: string): Promise<void> => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const names = new Set(entries.map((e) => e.name));
    for (const e of entries) {
      const f = e.name;
      // a cloud placeholder (".X.mp3.icloud" on macOS, "X.mp3.nextcloud"): the file is only in the
      // cloud; listed under its own name (its pins and names stay), never read
      const stand = e.isFile() ? placeholderTarget(f, { icloud: stubs }) : null;
      if (stand && !names.has(stand) && AUDIO_EXT.includes(path.extname(stand).toLowerCase()) && !/\.tmp\.[^.]+$/i.test(stand)) {
        const p = path.join(dir, stand);
        seen.add(p);
        if (count) count.found++;
        listed(rel, stand, p, cache[p] as CacheEntry | undefined, "online_only");
        continue;
      }
      if (f.startsWith(".")) continue;
      const p = path.join(dir, f);
      if (e.isDirectory()) { if (recursive) await walk(p, rel + f + "/"); continue; }
      if (!e.isFile() || !AUDIO_EXT.includes(path.extname(f).toLowerCase())) continue;
      if (/\.tmp\.[^.]+$/i.test(f)) {   // in-flight rewrite by writeTags/convertAll
        if (sweep && staleTmp(p, f)) try { fs.unlinkSync(p); } catch { /* ignore */ }
        continue;
      }
      // a file gone since the folder was listed (a cloud client deleted or renamed it meanwhile) is
      // not listed; any other trouble still fails the scan (a file left out would lose its pins)
      let st: fs.Stats;
      try { st = fs.statSync(p); } catch (err) { if (goneNow(err)) continue; throw err; }
      seen.add(p);
      if (count) count.found++;
      const c = cache[p] as CacheEntry | undefined;
      const same = !!c && c[0] === st.size && c[1] === Math.floor(st.mtimeMs / 1000) && c.length >= 5;
      const avail = availOf(p, st);
      if (avail === "online_only") {   // never read: what the cache knows of this very file, else its name
        listed(rel, f, p, same ? c : undefined, "online_only", st);
        continue;
      }
      // a FLAC or ALAC probed before its depth was read (bits_per_raw_sample) is probed once more
      if (!same || (!c![3][2] && /^(flac|alac)$/.test(c![3][0]))) {
        try { await refreshCache(p); } catch (err) { if (goneNow(err)) { seen.delete(p); continue; } throw err; }
        if (count) count.probed++;
      } else if (c!.length < 6 || (c![5]?.length ?? 0) < 7) c![5] = keyEntry(readKeyInfo(p));   // once per older entry
      listed(rel, f, p, cache[p] as CacheEntry, avail === "unknown" ? "unknown" : undefined, st);
    }
  };
  const away = folderTrouble(d);
  if (!away) await walk(d, "");
  // A folder that is gone or lists nothing (unmounted drive, cloud folder not synced) keeps
  // its cache: dropping it would mean probing (on a cloud folder: downloading) every file again.
  if (!away && files.length) {
    const under = (k: string) => recursive ? k.startsWith(d + path.sep) : path.dirname(k) === d;
    for (const k of Object.keys(cache))
      if (under(k) && !seen.has(k)) delete cache[k];
    for (const k of Object.keys(STATE.file_added || {}))
      if (under(k) && !seen.has(k)) delete STATE.file_added![k];
  }
  saveState();
  return files;
}

// ---------------- matching ----------------

function norm(s: string): string {
  s = s.toLowerCase().normalize("NFKD");
  s = s.replace(/\.(wav|mp3|aiff?|flac|m4a|ogg)$/, "");
  s = s.replace(/[^a-z0-9 ]+/g, " ");
  s = s.replace(/\b(master|extended|original mix|edit|remix|mix|feat|ft|x|the|a|free|dl|download)\b/g, " ");
  return s.split(/\s+/).filter(Boolean).join(" ");
}

/** difflib.SequenceMatcher.ratio() port (no junk heuristics — inputs are short). */
function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 1;
  let matches = 0;
  const stack: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (stack.length) {
    const [alo, ahi, blo, bhi] = stack.pop()!;
    const b2j = new Map<string, number[]>();
    for (let j = blo; j < bhi; j++) {
      const arr = b2j.get(b[j]);
      if (arr) arr.push(j); else b2j.set(b[j], [j]);
    }
    let besti = alo, bestj = blo, bestsize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      for (const j of b2j.get(a[i]) || []) {
        const k = (j2len.get(j - 1) || 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
      }
      j2len = newj2len;
    }
    if (bestsize) {
      matches += bestsize;
      stack.push([alo, besti, blo, bestj]);
      stack.push([besti + bestsize, ahi, bestj + bestsize, bhi]);
    }
  }
  return (2 * matches) / (a.length + b.length);
}

/** a name as sim() reads it: normalised, and its words */
interface SimName { text: string; words: Set<string>; }
function simName(s: string): SimName {
  const text = norm(s);
  return { text, words: new Set(text.split(" ").filter(Boolean)) };
}
/** the word part of sim (Jaccard), -1 when one of the names has no word (sim is 0 then) */
function sharedWords(a: SimName, b: SimName): number {
  if (!a.words.size || !b.words.size) return -1;
  let inter = 0;
  for (const w of a.words) if (b.words.has(w)) inter++;
  return inter / (a.words.size + b.words.size - inter);
}
const simOf = (words: number, letters: number): number => 0.6 * words + 0.4 * letters;

export function nameSim(a: string, b: string): number { return sim(a, b); }
function sim(a: string, b: string): number {
  const x = simName(a), y = simName(b), words = sharedWords(x, y);
  return words < 0 ? 0 : simOf(words, ratio(x.text, y.text));
}

/** Free-download and follower-special junk: any bracket that says "free dl/download"
 *  ("[LIMITED FREE DL]", "( FREE DL )", "[FREE-DL]", "(Free DL <3)"), only those words
 *  when the bracket also credits a remix ("(KLOUD Edit FREE DL)"), a bare one at the
 *  end ("… FREE DL", "… - Free Download"), "[CRS123]". Catalogue codes elsewhere stay. */
export function cleanTitle(s: string): string {
  return s
    .replace(/\s*([\[\(])([^\]\)]*\bfree[\s_-]*(?:dl|download)\b[^\]\)]*)([\]\)])/gi, (_, o, x, c) => {
      const rest = x.replace(/\s*[-|:]?\s*\bfree[\s_-]*(dl|download)\b\s*!*/gi, " ").trim();
      return REMIX_WORD.test(rest) ? ` ${o}${rest}${c}` : " ";
    })
    .replace(/\s*[\[\(](crs\d+|[^\]\)]*follower special[^\]\)]*)[\]\)]/gi, " ")
    .replace(/\s*[-|:]?\s*\bfree[\s_-]*(dl|download)\s*!*\s*$/i, "")
    .replace(/\s+/g, " ").trim();
}

/** What stands in front of the real "Artist - Title": "Premiere:", "EE PREMIERE:",
 *  "Premiere |", "[PREMIERE]", a catalogue bracket "[DIRW11]", a vinyl side "A1.",
 *  and a catalogue number used as a first dash part when the title repeats it in
 *  brackets ("STICKYHITSVA01 - GI.O - … [STICKYHITSVA01]"; "PRADA2000 - …" is an artist). */
function stripPrefix(s: string): string {
  return s
    .replace(/^\[\s*premiere\s*\]\s*/i, "")
    .replace(/^(?:[^:|\[\]()]{1,25}?\s)?premiere\s*[:|]\s*/i, "")
    .replace(/^\[[a-z]{2,}\s?-?\d+[a-z]?\]\s*/i, "")
    .replace(/^[a-d][1-9]\s*[.)]\s+/i, "")
    .replace(/^([A-Z]{3,}[A-Z0-9]*\d{2,})\s+-\s+(?=.*\s-\s.*[\[(]\1[\])])/, "")
    .trim();
}

/** How sure the resolver is of an artist/title pair, and why (a short code the UI
 *  turns into a sentence):
 *  name-left  the uploader / SoundCloud artist is on the left of the dash (high)
 *  name-right … only on the right, so the two were swapped (high)
 *  remixer    … only named in the remix brackets: the order is kept (medium)
 *  known-left the left side is an artist confirmed elsewhere in the library (medium)
 *  known-right the right side is such an artist, order kept anyway (low)
 *  no-signal  nothing says which side is the artist (low)
 *  pipe / loose-dash  split at " | " or "x- y" with nothing to confirm it (medium)
 *  fragment   one side of the dash was empty, brackets only, or ended in a dash (low)
 *  remix-only the right side is the uploader's remix ("Title - NAME REMIX"), no artist (low)
 *  mix-only   the right side is only remix words ("Title - TRANCE REMIX"), no artist (low)
 *  pub / uploader  no dash: SoundCloud's artist field / the uploader's name
 *  file-name / no-dash  a local file's name, with / without a dash */
type NameConf = "high" | "medium" | "low";
interface Named { artist: string; title: string; conf: NameConf; why: string; }

/** lowercase letters and digits only, accents dropped ("TØM" -> "tøm", "E.T." -> "et") */
export const nameTokens = (s: string): string[] =>
  s.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const compact = (s: string) => nameTokens(s).join("");
/** "A, B & C x D vs E aka F feat. G" -> its names */
export const nameParts = (s: string): string[] =>
  s.split(/\s*(?:,|&|(?<=\s)x(?=\s)|\bvs\.?(?=\s)|\baka\b|\band\b|\bfeat\.?(?=\s)|\bft\.?(?=\s)|\bfeaturing\b)\s*/i)
    .map((p) => p.trim()).filter(Boolean);

/** Does the text start with the name (token runs, as nameIn)? */
function nameAtStart(name: string, text: string): boolean {
  const c = compact(name);
  let run = "";
  for (const t of nameTokens(text)) {
    run += t;
    if (run === c) return true;
    if (run.length >= c.length) return false;
  }
  return false;
}

/** Is the text the name itself, or one of the names in it ("A & B", "A x B")? */
const wholeName = (name: string, text: string) =>
  !!compact(name) && [text, ...nameParts(text)].some((p) => compact(p) === compact(name));

/** A side made of nothing but remix and style words ("TRANCE REMIX", "Extended Mix") */
const MIX_WORDS = new Set(["remix", "edit", "bootleg", "rework", "flip", "tool", "refix", "mashup", "vip", "version",
  "dub", "mix", "extended", "original", "club", "radio", "trance", "techno", "house", "hard", "hardstyle", "rave",
  "intro", "outro", "short", "instrumental", "acapella", "vocal", "sped", "speed", "up", "slowed", "the"]);
const genericMix = (s: string) => REMIX_WORD.test(s) && nameTokens(s).every((t) => MIX_WORDS.has(t));

/** A side split into what it names plainly and what it names in brackets or after
 *  "feat." (a remixer or a guest, not the artist of the track). */
function sideText(s: string): { plain: string; aside: string } {
  const aside: string[] = [];
  let plain = s.replace(/[\[(]([^\])]*)[\])]/g, (_, x) => { aside.push(x); return " "; });
  plain = plain.replace(/\b(?:feat|ft|featuring)\b\.?(.*)$/i, (_, x) => { aside.push(x); return " "; });
  return { plain, aside: aside.join(" ") };
}

/** Does the name occur in the text as whole words? Token runs, never substrings, so
 *  "E.T." doesn't match inside "Sweet"; one- and two-letter names must also appear
 *  as written, set off by spaces or punctuation. */
function nameIn(name: string, text: string): boolean {
  const c = compact(name);
  if (!c) return false;
  if (c.length <= 2) {
    const raw = name.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${raw}(?=$|[^\\p{L}\\p{N}])`, "iu").test(text.toLowerCase());
  }
  const tk = nameTokens(text);
  for (let i = 0; i < tk.length; i++) {
    let run = "";
    for (let j = i; j < tk.length && run.length < c.length; j++) {
      run += tk[j];
      if (run === c) return true;
    }
  }
  return false;
}

/** The uploader's names: display name, the profile slug in the URL, each artist in
 *  SoundCloud's artist field. */
function uploaderNames(t: PlTrack): string[] {
  const out = [t.user || ""];
  const slug = /soundcloud\.com\/([^/?#]+)/i.exec(t.url || "")?.[1] || "";
  if (slug && !/^user-?\d+$/i.test(slug)) out.push(slug.replace(/[-_]+/g, " "));
  if (t.pub_artist) out.push(t.pub_artist, ...nameParts(t.pub_artist));
  for (const n of [...out]) { const m = /^dj\.?\s+(.+)$/i.exec(n.trim()); if (m) out.push(m[1]); } // "DJ Discostoff" is "Discostoff's Edit"
  return [...new Set(out.map((n) => n.trim()).filter((n) => compact(n).length > 0))];
}

/** Split "Artist - Title" at the first separator: a spaced dash, en or em dash (high),
 *  else " | " or "word- word" (medium; one example each in real data, so shown for
 *  a look). The left side is the artist, as before; null when there is no separator. */
function splitName(s: string): { l: string; r: string; sep: "dash" | "pipe" | "loose-dash" } | null {
  let m = /\s+[-–—]+\s+|\s[–—]|[–—]\s/.exec(s);
  if (m) return { l: s.slice(0, m.index).trim(), r: s.slice(m.index + m[0].length).trim(), sep: "dash" };
  m = /\s\|\s/.exec(s);
  if (m) return { l: s.slice(0, m.index).trim(), r: s.slice(m.index + m[0].length).trim(), sep: "pipe" };
  m = /(?<=\S)-\s+/.exec(s);
  if (m && /[\p{L}\p{N})\]]$/u.test(s.slice(0, m.index)))
    return { l: s.slice(0, m.index).trim(), r: s.slice(m.index + m[0].length).trim(), sep: "loose-dash" };
  return null;
}

/** Common clean-up and split for a SoundCloud title or a file name: junk and prefixes
 *  off, a dangling dash noted, then the split. */
function prepName(raw: string) {
  let s = stripPrefix(cleanTitle(raw));
  const dangling = /(^|\s)[-–—|]$|^[-–—|](\s|$)/.test(s);
  s = s.replace(/^[-–—|](\s+|$)|(^|\s+)[-–—|]$/g, "").trim();
  return { s, dangling, sp: splitName(s) };
}
const REMIX_WORD = /\b(remix|edit|bootleg|rework|flip|tool|refix|mashup|vip|version|dub|mix)\b/i;
const bracketOnly = (s: string) => /^[\[(][^\])]*[\])]$/.test(s);

/** Artist and title of a playlist track from what SoundCloud stores: the title, the
 *  uploader, its profile slug and the artist field. Remixes keep the convention:
 *  the artist is the left side of the dash. `known` holds names (compact) that
 *  other tracks of the same library confirmed as artists; see knownArtists. */
function artistTitle(t: PlTrack, known?: Set<string>): Named {
  // TIDAL and Apple Music name the artists and the title themselves: no dash is split, nothing is cleaned up ("Kick It - Reprise" is one title)
  if (["tidal", "apple"].includes(sourceOfId(t.id)!)) return { artist: (t.pub_artist || t.user || "").trim(), title: t.title, conf: "high", why: "pub" };
  const { s, dangling, sp } = prepName(sourceOfId(t.id) === "youtube" ? ytTitle(t.title) : t.title);
  const fallback = (t.pub_artist || t.user || "").trim();
  if (!sp) return { artist: fallback, title: s, conf: t.pub_artist ? "high" : "medium", why: t.pub_artist ? "pub" : "uploader" };
  let { l, r } = sp;
  // "Operation Blade - (SMITHERS Edit)", "- Title": put it back together, artist as without a dash
  if (!l || !r || bracketOnly(r) || bracketOnly(l))
    return { artist: fallback, title: [l, r].filter(Boolean).join(" "), conf: "low", why: "fragment" };
  const L = sideText(l), R = sideText(r);
  const names = uploaderNames(t);
  const onLeft = names.some((n) => nameIn(n, L.plain));
  const onRight = names.filter((n) => nameIn(n, R.plain));
  const aside = names.some((n) => nameIn(n, L.aside) || nameIn(n, R.aside));
  let res: Named;
  if (onLeft) res = { artist: l, title: r, conf: "high", why: "name-left" };
  // "BOOM BOOM POW - PUK REMIX": the right side is the uploader's remix, not the artist;
  // put it back together like a dash-less remix upload. "Artist - Title NAME Edit" is
  // a remixer, below.
  else if (onRight.some((n) => nameAtStart(n, R.plain)) && REMIX_WORD.test(R.plain))
    return { artist: fallback, title: `${l} (${r})`, conf: "low", why: "remix-only" };
  // the right side is the name, or one of the names in it ("Title - A & UPLOADER"), and
  // not because the left is "(X edit)" by that same person
  else if (onRight.some((n) => wholeName(n, R.plain)) && !onRight.some((n) => nameIn(n, L.aside)))
    res = { artist: r, title: l, conf: "high", why: "name-right" };
  else if (aside || onRight.length) res = { artist: l, title: r, conf: "medium", why: "remixer" };
  else if (known && nameParts(L.plain).some((p) => known.has(compact(p)))) res = { artist: l, title: r, conf: "medium", why: "known-left" };
  else if (known && nameParts(R.plain).some((p) => known.has(compact(p)))) res = { artist: l, title: r, conf: "low", why: "known-right" };
  // "Title - TRANCE REMIX": no name anywhere, the right side is only remix words
  else if (genericMix(R.plain)) return { artist: fallback, title: `${l} (${r})`, conf: "low", why: "mix-only" };
  else if (sp.sep !== "dash") res = { artist: l, title: r, conf: "medium", why: sp.sep };
  else res = { artist: l, title: r, conf: "low", why: "no-signal" };
  if (dangling) { res.conf = "low"; res.why = "fragment"; }
  return res;
}

/** Artists the library itself vouches for: the artist side of every track whose order
 *  a name confirmed, and every artist typed in by hand. Built once per view. */
function knownArtists(tracks: PlTrack[], first: Map<TrackId, Named>): Set<string> {
  const out = new Set<string>();
  const add = (a: string) => { for (const p of nameParts(sideText(a).plain)) { const c = compact(p); if (c.length > 2) out.add(c); } };
  for (const t of tracks) {
    const n = first.get(t.id);
    if (n && (n.why === "name-left" || n.why === "name-right" || n.why === "remixer")) add(n.artist);
  }
  for (const ed of Object.values(STATE.edits)) if (ed.artist) add(ed.artist);
  return out;
}

/** Every track's name, the known-artist pass included. */
function libraryNames(tracks: PlTrack[]): Map<TrackId, Named> {
  const first = new Map(tracks.map((t) => [t.id, artistTitle(t)] as [TrackId, Named]));
  const known = knownArtists(tracks, first);
  for (const t of tracks) {
    const n = first.get(t.id)!;
    if (n.why === "no-signal" || n.why === "pipe" || n.why === "loose-dash" || n.why === "mix-only") first.set(t.id, artistTitle(t, known));
  }
  return first;
}

/** Worth a look in Check names: nothing confirms the order, or a risky split. */
const nameNeedsLook = (n: Named) => n.conf === "low" || n.why === "pipe" || n.why === "loose-dash" || n.why === "lead-number";
/** A row's Check names flag and the reason shown for it: the derivation's doubts, or the
 *  file already carrying a different name (unless the user typed the name, or kept DJ
 *  HQ's having seen that very difference). */
function nameLook(nm: Named, ed: AppState["edits"][string] | undefined, hand: boolean, confirmed: boolean,
                  differs: { file_artist: string; file_title: string } | null): { check: boolean; why: string } {
  if (hand) return { check: false, why: nm.why };
  if (differs && !keptOver(ed, confirmed, differs)) return { check: true, why: "file-differs" };
  return { check: !confirmed && nameNeedsLook(nm), why: nm.why };
}
/** The key a confirmed (kept as is) name is stored under in edits[].ok */
const nameSig = (artist: string, title: string) => `${artist}\t${title}`;
/** A hand edit: values typed in or swapped (an entry with only `ok` is a confirmation) */
const handEdit = (ed: AppState["edits"][string] | undefined) => !!ed && !!(ed.artist || ed.title);
/** The artist and title a playlist row shows: its derived name (libraryNames) with the fields
 *  the user typed or swapped in Check names over it. The matcher compares files with it too. */
function shownName(nm: Named, ed: AppState["edits"][string] | undefined): { artist: string; title: string } {
  return handEdit(ed) ? { artist: ed!.artist || nm.artist, title: ed!.title || nm.title } : { artist: nm.artist, title: nm.title };
}

/** the same name apart from case, punctuation and junk words; a name made only of what
 *  norm() strips (non-Latin script, "The Edit") is compared as written, case aside, so it
 *  never equals an empty field */
const looseEq = (a: string, b: string) => {
  const x = norm(a), y = norm(b);
  return x || y ? x === y : a.trim().toLowerCase() === b.trim().toLowerCase();
};
/** exact, apart from runs of spaces: for names the user typed or swapped, which should
 *  end up in the file as they are, junk words included */
const sameName = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
/** the whole artist credit, apart from case, runs of spaces and Unicode form: unlike looseEq it keeps every
 *  letter of every alphabet, so a performer credited only in the file never passes as the same */
const sameCredit = (a: string, b: string) => sameName(a.normalize("NFKC").toLowerCase(), b.normalize("NFKC").toLowerCase());
/** which of artist / title the user typed or swapped (only those are compared and written exactly) */
const handFields = (ed: AppState["edits"][string] | undefined): [boolean, boolean] => [!!ed?.artist, !!ed?.title];
/** the file's own artist / title when it says something else than the row's (both
 *  shown then, so the user sees the whole name the file has); null when it agrees */
function fileDiffers(f: LocalFile, artist: string, title: string): { file_artist: string; file_title: string } | null {
  const da = differingName(f, 0, artist), dt = differingName(f, 1, title);
  return da || dt ? { file_artist: da || ownNames(f, 0)[0] || "", file_title: dt || ownNames(f, 1)[0] || "" } : null;
}
/** the file's own artist (0) or title (1), non-empty ones only: ffprobe's (a WAV's INFO
 *  when it has one) first, then a WAV's ID3 chunk, which ffprobe hides next to INFO */
const ownNames = (f: LocalFile, i: 0 | 1) => [(f.tags?.[i] || "").trim(), (f.id3?.[i] || "").trim()].filter(Boolean);
/** one of those that says something else than `want` (an empty `want` writes nothing over) */
const differingName = (f: LocalFile, i: 0 | 1, want: string) => want ? ownNames(f, i).find((v) => !looseEq(v, want)) : undefined;

/** What tagging a file writes, decided in one place.
 *  A derived (or kept) name that only differs from the file's in spelling (case,
 *  punctuation, junk words) leaves the file's spelling: the file is usually the better
 *  source of capitals. A hand-typed field is written exactly. An empty name writes the
 *  file's own. `replaces`: a non-empty artist or title in the file would give way to a
 *  different name; `hand`: the user chose every such name (typed the field, or kept DJ HQ's
 *  name having seen the file's: `decided`), so it is written without asking. */
export interface TagPlan { artist: string; title: string; replaces: boolean; hand: boolean; }
function tagPlan(f: LocalFile, artist: string, title: string, hand: [boolean, boolean], decided = false): TagPlan {
  const pick = (i: 0 | 1, want: string, h: boolean) => {
    const cur = ownNames(f, i)[0] || "";
    return !want ? cur : !h && cur && looseEq(cur, want) ? cur : want;
  };
  const a = pick(0, artist, hand[0]), t = pick(1, title, hand[1]);
  const differs = [!!differingName(f, 0, a), !!differingName(f, 1, t)];
  const replaces = differs[0] || differs[1];
  return { artist: a, title: t, replaces, hand: replaces && (decided || ((!differs[0] || hand[0]) && (!differs[1] || hand[1]))) };
}
/** Keep in Check names with the file's different name on screen: DJ HQ's name was chosen over it */
const keptOver = (ed: AppState["edits"][string] | undefined, confirmed: boolean, differs: ReturnType<typeof fileDiffers>) =>
  confirmed && !!differs && ed?.file === nameSig(differs.file_artist, differs.file_title);

/** a track number ("07 - ", "7. ", "07_") or a Camelot key ("8A - ") in front of a file name. A number that may
 *  belong to the artist is none: without a leading zero and right before another digit ("24-7 Crew", "3.14 Crew"),
 *  or joined to a word by a hyphen ("8-Bit Crew", "10-FEET"). */
const LEAD_MARK = /^(?:\s*(?:0\d\s*[.)_-]|(?!\d{1,2}-\p{L})[0-9]\d?\s*[.)_-](?!\d))\s*|\d{1,2}[AB]\s+-\s+)/u;
/** a number joined to a word at the start of a file name: kept in the artist, yet it may be a track number
 *  written without a space ("12-Artist"), so Check names asks about it */
const JOINED_NUMBER = /^\s*[1-9]\d?-\p{L}/u;

/** Artist/title for a local file that isn't in the playlist, from "Artist - Title.ext" (no uploader
 *  to check against, so a clean dash split is trusted; a number or key in front is left out when a
 *  dash split is still there; a number kept in the artist asks for a look until the file's own artist
 *  tags say the same whole credit). A file name with no artist takes the file's own tags, else the SoundCloud track
 *  found for the file. Also called with downloads and with a bare { base }. */
function extraName(f: LocalFile): Named {
  let stem = f.base.replace(/\.[^.]+$/, "");
  const cut = stem.replace(LEAD_MARK, "");
  const left = cut !== stem ? prepName(cut).sp : null;
  if (left && left.sep !== "pipe") stem = cut;
  const { s, dangling, sp } = prepName(stem);
  let res: Named;
  if (!sp) res = { artist: "", title: s, conf: "medium", why: "no-dash" };
  else if (dangling || !sp.l || !sp.r || bracketOnly(sp.r) || bracketOnly(sp.l))
    res = { artist: "", title: [sp.l, sp.r].filter(Boolean).join(" "), conf: "low", why: "fragment" };
  else res = { artist: sp.l, title: sp.r, conf: sp.sep === "dash" ? "high" : "medium", why: sp.sep === "dash" ? "file-name" : sp.sep };
  if (res.why === "file-name" && JOINED_NUMBER.test(f.base)) {
    const own = ownNames(f, 0);
    if (!own.length || !own.every((a) => sameCredit(a, res.artist))) res = { ...res, conf: "medium", why: "lead-number" };
  }
  if (res.artist) return res;
  const artist = ownNames(f, 0)[0], title = ownNames(f, 1)[0];
  if (artist && title) return { artist, title, conf: "medium", why: "file-tags" };
  const found = f.path ? STATE.found["x:" + f.path] : undefined;
  const sc = found ? artistTitle({ ...found, pub_artist: null, art: "" } as PlTrack) : null;
  if (sc?.artist) return { ...sc, conf: "low", why: "found-sc" };
  return { ...res, conf: "low" };
}

/** extraName overridden by an inline edit */
function extraArtistTitle(f: LocalFile): [string, string] {
  let { artist: a, title: t } = extraName(f);
  const ed = STATE.edits["x:" + f.path];
  if (ed) { a = ed.artist || a; t = ed.title || t; }
  return [a, t];
}

// ---------------- purchase / free-download links ----------------

/** Download gates and file hosts: a link there is a free download whatever it's called. */
const FREE_HOSTS = /(^|\.)(hypeddit\.com|droploud\.com|downloadgater\.com|gaterush\.me|gatekit\.pro|toneden\.io|fangate\.eu|powergate\.me|pumpyoursound\.com|drive\.google\.com|dropbox\.com|wetransfer\.com|we\.tl|mega\.nz|mediafire\.com|1drv\.ms)$/i;
/** Shops, and smart links that fan out to shops/streaming. */
const SHOP_HOSTS = /(^|\.)(bandcamp\.com|beatport\.com|junodownload\.com|traxsource\.com|lnk\.to|ffm\.to|fanlink\.to|bfan\.link|hyperfollow\.com|push\.fm|smarturl\.it|lnk\.site|ditto\.fm|orcd\.co|found\.ee|li\.sten\.to|songwhip\.com|song\.link|album\.link|linkfire\.com|lnkfi\.re)$/i;
/** Socials, streaming, profile hubs: never where you get the file. */
const NOISE_HOSTS = /(^|\.)(instagram\.com|facebook\.com|fb\.com|twitter\.com|x\.com|tiktok\.com|youtube\.com|youtu\.be|spotify\.com|spotify\.link|paypal\.com|paypal\.me|ko-fi\.com|buymeacoffee\.com|gofundme\.com|komi\.io|apple\.com|deezer\.com|tidal\.com|soundcloud\.com|snd\.sc|linktr\.ee|linksr\.io|lnk\.bio|beacons\.ai|ra\.co|discord\.gg|discord\.com|t\.me|telegram\.me|patreon\.com|mixcloud\.com|twitch\.tv|threads\.net|managerone\.io|amazon\.com|shazam\.com)$/i;
const FREE_WORDS = /\bfree\b|\bdl\b|download|gratis/i;
const BUY_WORDS = /\bbuy|purchase|pre-?order|out now|available|support|shop|stream/i;

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

/** Candidate "get the track here" links in a description: [url, its line, the
 *  line before it]. Socials/streaming are dropped; scheme-less URLs only count
 *  for known hosts (descriptions are full of "www.instagram.com/..."). */
export function extractLinks(desc: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  let prev = "";
  for (const raw of (desc || "").split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const re = /(https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/[^\s<>"'\)\]]*)?/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      let url = m[0].replace(/[.,;:!?]+$/, "");
      let host = m[2].toLowerCase();
      // SoundCloud's redirect around a link, copied into a description
      if (/^(gate\.sc|exit\.sc)$/.test(host)) {
        let to = "";
        try { to = new URL(m[1] ? url : "https://" + url).searchParams.get("url") || ""; } catch { /* not a link */ }
        if (!/^https?:\/\//i.test(to)) continue;
        url = to; host = hostOf(to); m[1] = "https://";
      }
      if (NOISE_HOSTS.test(host) || /^https?:\/\/docs\.google\.com\/forms\//i.test(url)) continue;
      if (!m[1]) {
        if (!FREE_HOSTS.test(host) && !SHOP_HOSTS.test(host)) continue;
        url = "https://" + url;
      }
      if (!out.some((o) => o[0] === url)) out.push([url, line, prev]);
      if (out.length >= 6) return out;
    }
    prev = line;
  }
  return out;
}

function wordKind(s: string): "free" | "buy" | null {
  const f = FREE_WORDS.test(s), b = BUY_WORDS.test(s);
  if (f && b) return /\bfree\b/i.test(s) ? "free" : "buy"; // "free dl" beats "support"; "stream/download" is a shop
  return f ? "free" : b ? "buy" : null;
}
/** On a shop, "Download" or "DL" alone is just SoundCloud's stock button label, not a price:
 *  the link is only free when it says so ("free", "gratis"). "Feel free to buy" is no price either. */
const freeOnShop = (s: string) => /\bfree\b|gratis/i.test(s.replace(/\bfeel free\b|\bfree to\b/gi, " "));
/** A pre-save campaign (Hypeddit's /presave/, presave.io and the like): it saves a release to a
 *  streaming library, there is no file behind it, so it is neither Free DL nor Buy. */
const PRESAVE_WORDS = /\bpre-?save/i;
export function isPresave(url: string): boolean {
  try {
    const u = new URL(url);
    return /(^|\.)presave\.io$/i.test(u.hostname) || /(^|\/)pre-?saves?(\/|$)/i.test(u.pathname);
  } catch { return false; }
}
/** a line that holds a link of its own: its words are about that link */
const hasLink = (s: string) => /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|me|io|to|eu|co|pro|nz|link|net|org)\//i.test(s);

/** Host is decisive for gates/file hosts; otherwise the words on the link's own
 *  line, then the line above ("FREE DOWNLOAD:\nhttps://..."), then shop hosts.
 *  On a shop the own line wins ("Support:", "BUY THE WAV", "High quality DL here:"), the line
 *  above only counts when it is a heading without a link of its own ("Free DL: hypeddit.com/x"
 *  above "Bandcamp: x.bandcamp.com/track/y" is the gate's word, not the shop's), and an artist's
 *  Bandcamp page is never the free file itself. */
function classify(host: string, line: string, prev: string, url = ""): "free" | "buy" | null {
  if (isPresave(url) || (PRESAVE_WORDS.test(line) && !freeOnShop(line))) return null;
  if (FREE_HOSTS.test(host)) return "free";
  if (SHOP_HOSTS.test(host)) {
    if (BANDCAMP.test(host) && bandcampRoot(url)) return "buy";
    if (freeOnShop(line)) return "free";
    if (FREE_WORDS.test(line) || BUY_WORDS.test(line)) return "buy";
    return !hasLink(prev) && freeOnShop(prev) ? "free" : "buy";
  }
  return wordKind(line) || wordKind(prev) || null;
}

export interface BuyLink {
  url: string; kind: "free" | "buy"; label: string; title: string; host: string;
  /** format the link text or shop makes certain: "WAV", "AIFF", "FLAC", "lossless", "MP3" */
  fmt: string | null;
  /** SoundCloud's own download button (its title is the english "Download on SoundCloud"; the ui says it in its language) */
  sc_dl?: boolean;
  /** the file can be downloaded without a page (see directdl.ts) */
  direct?: DirectKind;
  /** found by a link search, not given by the uploader */
  found?: boolean;
  /** which search found it, when not Bandcamp's */
  src?: string;
  /** the page a search found it on: what "Wrong link" refuses (src/lookups.ts) */
  pick?: string;
  /** an addon handles this link: what it calls the link (passed back to its download), the label
   *  it wants next to the button and how that label should look */
  via?: string;
  badge?: string;
  tone?: "own" | "warn";
}

/** The addon hooks. `core` cannot import the addon module (the cycle), so the module hands them in. */
let claimFn: ((url: string, direct?: string) => { via: string; badge?: string; tone?: "own" | "warn" } | null) | null = null;
/** addonId -> what the addon adds to the view */
let viewsFn: (() => Record<string, unknown> | null) | null = null;
export function setLinkClaim(fn: typeof claimFn): void { claimFn = fn; }
/** What the link searches add to a track (src/lookups.ts hands itself in, like the addon hooks):
 *  `links` to get it, `proposals` (near misses), `at` the last SoundCloud search (0: none), `no`
 *  whether the user refused a page for it. */
let foundHook: { links(id: TrackId): BuyLink[]; proposals(id: TrackId): unknown[]; at(id: TrackId): number; no(id: TrackId, url: string): boolean } | null = null;
export function setFoundLinks(h: typeof foundHook): void { foundHook = h; }
export function setAddonViews(fn: typeof viewsFn): void { viewsFn = fn; }
/** what the cloud-folder sync adds to the view (src/sync.ts: its state and data_gen) */
let syncViewFn: (() => Record<string, unknown> | null) | null = null;
export function setSyncView(fn: typeof syncViewFn): void { syncViewFn = fn; }
/** a track's Beatport page found on MusicBrainz (src/beatport.ts). It is only on the row a page gets:
 *  not one of the track's links, so no part of a "not available" mark's signature (those marks sync,
 *  and another computer doesn't know the link). */
let beatportFn: ((id: TrackId) => { url: string; title: string } | null) | null = null;
export function setBeatportLinks(fn: typeof beatportFn): void { beatportFn = fn; }

/** Which addon handles a free link, if any (the button, and the label the addon wants). */
function freeProvider(url: string, direct?: DirectKind): { via: string; badge?: string; tone?: "own" | "warn" } | null {
  return claimFn ? claimFn(url, direct) : null;
}

export type DirectKind = "drive" | "dropbox" | "file" | "soundcloud";
/** The id of a file shared on Google Drive ("" for a folder or anything else) */
export function driveFileId(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ""; }
  if (!/^(drive|docs)\.google\.com$/i.test(u.hostname)) return "";
  const id = /^\/(?:a\/[^/]+\/)?(?:u\/\d+\/)?file\/(?:u\/\d+\/)?d\/([\w-]{10,})/.exec(u.pathname)?.[1]
    || (/^\/(?:u\/\d+\/)?(?:open|uc)$/.test(u.pathname) ? u.searchParams.get("id") || "" : "");
  return /^[\w-]{10,}$/.test(id) ? id : "";
}
/** What DJ HQ downloads itself: one file on Drive or Dropbox, or an https link straight to audio or a zip */
export function directKind(url: string): Exclude<DirectKind, "soundcloud"> | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (driveFileId(url)) return "drive";
  if (/(^|\.)dropbox\.com$/i.test(u.hostname)) return /^\/(s|scl\/fi)\//i.test(u.pathname) ? "dropbox" : null;
  // a name with a dot that is no IP address: never something on this computer or its network
  return u.protocol === "https:" && !u.port && /\.(wav|mp3|aiff?|flac|zip)$/i.test(u.pathname)
    && /\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|localhost|internal|lan|home)$/i.test(u.hostname) ? "file" : null;
}

const FMT_WORDS: [RegExp, string][] = [
  [/\bwavs?\b/i, "WAV"], [/\baiff?\b/i, "AIFF"], [/\bflac\b/i, "FLAC"],
  [/lossless|hi-?res|24[ -]?bit/i, "lossless"], [/\bmp3s?\b|\b320\b/i, "MP3"],
];
const BANDCAMP = /(^|\.)bandcamp\.com$/i;
function fmtHint(words: string, host: string): string | null {
  for (const [re, label] of FMT_WORDS) if (re.test(words)) return label;
  return BANDCAMP.test(host) ? "lossless" : null; // Bandcamp buyers pick WAV / FLAC / AIFF
}

/** an artist's Bandcamp page, not a release on it */
const bandcampRoot = (url: string) => { try { return !/^\/(track|album)\//i.test(new URL(url).pathname); } catch { return true; } };
/** Preference within a kind: a Bandcamp release over other shops over smart links over a bare
 *  Bandcamp page; a free download known to be lossless over unknown over known MP3, and one
 *  without a gate over one behind a gate (unless only the gate is known to be lossless). */
function linkRank(l: BuyLink): number {
  if (l.kind === "buy")
    return BANDCAMP.test(l.host) ? (bandcampRoot(l.url) ? 0 : 3) : /(^|\.)(beatport|junodownload|traxsource)\.com$/i.test(l.host) ? 2 : 1;
  return l.direct ? (l.fmt === "MP3" ? 1.5 : l.fmt ? 4 : 3) : l.fmt === "MP3" ? 0 : l.fmt ? 2 : 1;
}

function buildLink(url: string, kind: "free" | "buy", title: string, host: string, scDl = false, found = false): BuyLink {
  // Bandcamp is always Buy: a paid release is, and a name-your-price one is too (pay the artist
  // what you can, even if 0 is allowed), so DJ HQ never offers it as a free download
  if (BANDCAMP.test(host)) kind = "buy";
  const l: BuyLink = { url, kind, label: kind === "free" ? "Free DL" : "Buy", title, host, fmt: fmtHint(title, host) };
  if (scDl) l.sc_dl = true;
  if (found) l.found = true;
  const direct = scDl ? "soundcloud" : kind === "free" ? directKind(url) : null;
  if (direct) l.direct = direct;
  if (kind === "free") {
    const claim = freeProvider(url, l.direct);
    if (claim) { l.via = claim.via; if (claim.badge) l.badge = claim.badge; if (claim.tone) l.tone = claim.tone; }
  }
  return l;
}
/** A link a search found, or the user took from a suggestion: `src` the search, `page` where it was. */
export function foundLink(url: string, kind: "buy" | "free", title: string, src?: string, page?: string): BuyLink {
  const l = buildLink(url, kind, title, hostOf(url), false, true);
  if (src) l.src = src;
  if (page) l.pick = page;
  return l;
}

/** Every link a track offers, best first within a kind is NOT decided here (see trackLinks): the
 *  uploader's purchase button, links found in the description, the release card of the track's
 *  page (the "Free Download · Digital · FREE" storefront banner, STATE.sc_card), SoundCloud's own
 *  download button, then what the Bandcamp search found. One entry per address. `card`: the
 *  card's free link, which the uploader set up as the track's free download on purpose. */
function linkCandidates(t: PlTrack): { l: BuyLink; card: boolean }[] {
  const out: { l: BuyLink; card: boolean }[] = [];
  const add = (url: string, kind: "free" | "buy", title: string, host: string, scDl = false, found = false, card = false) => {
    if (out.some((o) => o.l.url === url)) return;
    const l = buildLink(url, kind, title, host, scDl, found);
    out.push({ l, card: card && l.kind === "free" });
  };
  if (t.buy_url && /^https?:\/\//i.test(t.buy_url) && !isPresave(t.buy_url) && !PRESAVE_WORDS.test(t.buy_title || "")) {
    const host = hostOf(t.buy_url);
    if (host) {
      const title = (t.buy_title || "").trim();
      const free = FREE_HOSTS.test(host) || (SHOP_HOSTS.test(host) ? freeOnShop(title) : FREE_WORDS.test(title));
      add(t.buy_url, free ? "free" : "buy", title, host);
    }
  }
  for (const [url, line, prev] of t.desc_links || []) {
    const host = hostOf(url);
    const kind = host ? classify(host, line, prev, url) : null;
    if (!kind) continue;
    // tooltip: the words around the link; never a bare URL (e.g. the Instagram line above it)
    const words = (s: string) => s.replace(/(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?/gi, "")
      .replace(/^[\s\-:>⬇→\[\]()]+|[\s\-:>⬇→\[\]()]+$/g, "").trim();
    const ctx = words(line) || words(prev);
    add(url, kind, ctx.slice(0, 80), host);
  }
  const card = STATE.sc_card?.[String(t.id)];
  if (card) {
    const host = hostOf(card.url), kind = host ? cardKind(card.url, card.title) : null;
    if (kind) add(card.url, kind, card.title, host, false, false, true);
  }
  // a gone track's download button is gone with it: it must not hide another free link
  if (t.sc_dl && t.url && t.gone === undefined) add(t.url, "free", "Download on SoundCloud", "soundcloud.com", true);
  const bc = bandcampFound(t.id);
  if (bc?.url) add(bc.url, bc.free ? "free" : "buy", bc.title || "", hostOf(bc.url), false, true);
  return out;
}

/** Every free-download address a track has, the ones that lost to a better link included: what a
 *  "Free DL doesn't work now" mark may name and keeps naming. */
export const trackFreeUrls = (t: PlTrack): string[] => linkCandidates(t).filter((c) => c.l.kind === "free").map((c) => c.l.url);

/** Where to get the track, at most one buy and one free link (see linkCandidates); within a kind
 *  the better-ranked link wins, the first one on a tie. Free links in three tiers: a real file
 *  first (SoundCloud's own download button, a link straight to the file on Drive / Dropbox / a
 *  server), then the release card's link (the page's "Free Download" banner: an uploader whose old
 *  purchase button went dead often leaves it and puts the working link there), then the other gates
 *  (the purchase button, the description's). `skip`: free links marked "doesn't work now" (dl_dead);
 *  they make way for the next free link instead of leaving the track with none. Buy sorts first:
 *  shops sell lossless files, free downloads are often MP3. */
export function trackLinks(t: PlTrack, skip: readonly string[] = []): BuyLink[] {
  const out: BuyLink[] = [];
  const rank = (c: { l: BuyLink; card: boolean }) => (c.l.kind === "free" && c.l.direct ? 20 : c.card ? 10 : 0) + linkRank(c.l);
  const best: Record<string, { l: BuyLink; card: boolean }> = {};
  for (const c of linkCandidates(t)) {
    if (c.l.kind === "free" && skip.includes(c.l.url)) continue;
    const cur = best[c.l.kind];
    if (!cur || rank(c) > rank(cur)) best[c.l.kind] = c;
  }
  if (best.buy) out.push(best.buy.l);
  if (best.free) out.push(best.free.l);
  return out;
}
/** a Buy link good enough that no search is needed: a shop's release, not a smart link or a bare page */
export const goodBuy = (l: BuyLink): boolean => l.kind === "buy" && linkRank(l) >= 2;
/** Where another upload of a track says to get it (src/scfind.ts): its Buy link, else its Free one.
 *  SoundCloud's own button opens the upload's page. Never another SoundCloud address, an artist's
 *  Bandcamp page or a purchase button to a social or streaming site (NOISE_HOSTS: a "Follow" or
 *  "Stream" button is not where to get the track). */
export function uploadLink(apiTrack: any): { url: string; kind: "buy" | "free"; title: string } | null {
  const t = trackFromApi(apiTrack, 0);
  // dropped before trackLinks picks: on a tie the button would push out the description's link
  if (t.buy_url && NOISE_HOSTS.test(hostOf(t.buy_url))) t.buy_url = null;
  for (const l of trackLinks(t)) {
    const url = l.sc_dl ? t.url : l.url;
    if (!/^https:\/\//i.test(url) || (/(^|\.)soundcloud\.com$/i.test(hostOf(url)) && url !== t.url) || (BANDCAMP.test(l.host) && bandcampRoot(url))) continue;
    return { url, kind: l.kind, title: l.sc_dl ? "Download on SoundCloud" : l.title };
  }
  return null;
}
/** the free links marked "doesn't work now" for a track */
const deadOf = (id: TrackId): string[] => STATE.dl_dead?.[String(id)]?.urls || [];

/** A track's links with what the searches found: a found link only fills a gap (no link of that kind
 *  yet) and is never one marked as not working. Buy sorts first. Only for what is shown and fetched:
 *  trackLinks, trackFreeUrls and the signature of a "not available" mark leave them out, since those
 *  marks sync and another computer does not know the link. */
function withFound(id: TrackId, links: BuyLink[]): BuyLink[] {
  if (!foundHook) return links;
  const out = [...links], dead = deadOf(id);
  for (const l of foundHook.links(id))
    if (!out.some((x) => x.kind === l.kind) && !dead.includes(l.url)) out.push(l);
  return out.sort((a, b) => Number(a.kind !== "buy") - Number(b.kind !== "buy"));
}
/** A missing track's links with its Beatport page first, when none of them is a Buy link */
function withBeatport(id: TrackId, links: BuyLink[]): BuyLink[] {
  const bp = links.some((l) => l.kind === "buy") ? null : beatportFn?.(id);
  return bp ? [{ url: bp.url, kind: "buy", label: "Buy", title: bp.title, host: "beatport.com", fmt: null, found: true, src: "beatport" }, ...links] : links;
}
/** The near misses a row shows: only a missing track that is not marked not available and has no Buy
 *  link. Only a near miss with a link to use: one whose kind of link the track already has would add
 *  nothing, and one stored without a link (an older search) gives nothing to act on. This is the one
 *  place that decides: the page, its counts and the run's progress all read what it returns. */
export function rowProposals(id: TrackId, have: boolean, na: boolean, links: BuyLink[]): unknown[] {
  if (!foundHook || have || na || links.some((l) => l.kind === "buy")) return [];
  return foundHook.proposals(id).filter((p: any) => p.link && !links.some((l) => l.kind === p.link.kind));
}

/** An outside link as SoundCloud's storefront keeps it: often without a scheme ("gaterush.me/a2kHFL"),
 *  which a page would resolve against soundcloud.com. Such a host/path gets https://; "" when it is
 *  no web address at all. */
export function bareHttps(raw: string): string {
  const s = String(raw || "").trim();
  if (!s || /\s/.test(s)) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\//.test(s)) return "https:" + s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "";   // mailto:, javascript: …
  return /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?([\/?#]|$)/i.test(s) ? "https://" + s : "";
}
/** May this address be handed to the system to open? Only a web address: any other protocol could
 *  start another program. For what the app's window is asked to open, framed pages included. */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch { return false; }
}
/** SoundCloud's redirect around an outside link (gate.sc / exit.sc ?url=): the link itself */
function unwrapSc(url: string): string {
  try {
    const full = bareHttps(url), u = new URL(full);
    if (!/^(gate\.sc|exit\.sc)$/i.test(u.hostname.replace(/^www\./, ""))) return full;
    return bareHttps(u.searchParams.get("url") || "");
  } catch { return ""; }
}
/** What a link on a release card is: like the uploader's purchase button, a gate or file host is
 *  a free download whatever the button says; anywhere else the button's words must say free or
 *  buy (the page around the card has other short links too, the uploader's profile links among
 *  them). Socials, an artist's Bandcamp page and pre-saves are never the card's link. */
function cardKind(url: string, words: string): "free" | "buy" | null {
  const host = hostOf(url);
  if (!host || NOISE_HOSTS.test(host) || isPresave(url) || PRESAVE_WORDS.test(words)) return null;
  if (FREE_HOSTS.test(host)) return "free";
  if (SHOP_HOSTS.test(host)) {
    if (BANDCAMP.test(host) && bandcampRoot(url)) return null;
    return freeOnShop(words) ? "free" : FREE_WORDS.test(words) || BUY_WORDS.test(words) ? "buy" : null;
  }
  return wordKind(words);
}

/** The links Discover read off the release card of a track's new SoundCloud page (main.ts):
 *  `path` is the track's address on soundcloud.com, `h1` the title the page shows, `links` the
 *  short labelled outside links on it ([address as the page has it, its words]). The card's link
 *  (a free one before a buy one) is kept for the track, by id, so a playlist refresh keeps it; the
 *  title must match the track's, or the frame was still showing the page it left. Resolves true
 *  when a track's links changed. */
export async function scCardSeen(path: string, h1: string, links: [string, string][]): Promise<boolean> {
  if (!/^\/[^\/]+\/[^\/]+$/.test(path)) return false;
  let best: { url: string; title: string; kind: "free" | "buy" } | null = null;
  for (const [href, text] of links.slice(0, 40)) {
    const url = unwrapSc(String(href || "")), title = String(text || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const kind = url ? cardKind(url, title) : null;
    if (kind && (!best || (best.kind === "buy" && kind === "free"))) best = { url, title, kind };
  }
  if (!best) return false;
  const pageUrl = "https://soundcloud.com" + path;
  const same = (t: { title: string }) => compact(t.title) === compact(h1);
  const byPath = (u: string) => { try { return decodeURI(new URL(u).pathname).replace(/\/+$/, "").toLowerCase() === decodeURI(path).toLowerCase(); } catch { return false; } };
  const ids = new Set<TrackId>();
  for (const t of [...STATE.libraries.flatMap((l) => l.playlist?.tracks || []), ...(likesSnap?.tracks || [])])
    if (byPath(t.url) && same(t)) ids.add(t.id);
  if (!ids.size) {
    // a track in no list yet: kept too, for when it is added
    const t = await scNow(pageUrl).catch(() => null);
    if (t && same(t)) ids.add(t.id);
  }
  let changed = false;
  for (const id of ids) if (keepCard(id, best)) changed = true;
  if (changed) saveState();
  return changed;
}
/** a release card's link kept for a track (sc_card); true when it is new or another (saving is the caller's) */
function keepCard(id: TrackId, card: { url: string; title: string }): boolean {
  const cur = STATE.sc_card?.[String(id)];
  if (cur && cur.url === card.url && cur.title === card.title) return false;
  (STATE.sc_card ||= {})[String(id)] = { url: card.url, title: card.title, at: Date.now() };
  return true;
}

// The release card read from SoundCloud itself: the new track page draws its "Free Download" banner
// from GraphQL (graph.soundcloud.com, operation TrackBuyModuleByPermalink, the track's buyModule),
// which api-v2 does not have. Looked up only for tracks the Missing list shows without a free link
// that works (none, or every one marked dead) or with only the purchase button's gate, one at a time with a pause between, and each at most
// once a week (or again once another link of it is marked dead): <DATA_DIR>/sc-buy-lookups.json.
// Any failure (refused, offline, an answer of another shape) stops the run quietly for an hour; the
// track keeps the links it had.
const SC_GRAPH = "https://graph.soundcloud.com/graphql";
const BUY_QUERY = "query TrackBuyModuleByPermalink($permalink: String!) { resolvePermalink(input: {permalink: $permalink}) { __typename ... on Track { buyModule { item { type title link description linkTitle imageUrl price } } } } }";
const BUY_TTL = 7 * 24 * 3600e3, BUY_MAX = 20, BUY_PAUSE = 3600e3;
let BUY_GAP_MS = 1500;

/** "user/track" of a public track page; "" for a share link (its secret) or any other address */
export function scPermalink(url: string): string {
  if (scSecret(url)) return "";
  const m = /^https:\/\/(?:www\.|m\.)?soundcloud\.com\/([^\/?#]+)\/([^\/?#]+)\/?$/i.exec(String(url || ""));
  return m && m[2] !== "sets" ? m[1] + "/" + m[2] : "";
}

/** The card's link in a TrackBuyModuleByPermalink answer, null when there is no card or no usable
 *  link on it. The link often comes without a scheme ("gaterush.me/a2kHFL"); only https links are
 *  kept (what sync carries). The title keeps the price's "FREE" when the button's words don't say it. */
export function buyModuleCard(ans: any): { url: string; title: string; kind: "free" | "buy" } | null {
  const it = ans?.data?.resolvePermalink?.buyModule?.item;
  if (!it || typeof it !== "object") return null;
  const url = unwrapSc(String(it.link || ""));
  if (!/^https:\/\/[^\s'"`<>\\]+$/i.test(url) || url.length > 4096) return null;
  const str = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  let title = (str(it.linkTitle) || str(it.title)).slice(0, 70);
  if (/\bfree\b/i.test(str(it.price)) && !freeOnShop(title)) title = (title ? title + " · " : "") + "FREE";
  const kind = cardKind(url, title);
  return kind ? { url, title, kind } : null;
}

/** POST to SoundCloud's GraphQL with the app's client_id (scraped again once when refused), then,
 *  still refused, through the signed-in Discover page when there is one. Throws on any failure. */
async function scGraph(body: string): Promise<any> {
  assertScOn();
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  let status = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = `${SC_GRAPH}?client_id=${await ensureClientId()}`;
    assertScOn();
    const r = (await scHops(url, { method: "POST", headers: { ...headers, "User-Agent": UA, ...SC_ORIGIN }, body, signal: AbortSignal.timeout(15000) })).res;
    status = r.status;
    if (r.ok) return JSON.parse(await r.text());
    if (status !== 401 && status !== 403) break;
    if (attempt === 0) STATE.client_id = null;
  }
  if (scTransport && (status === 401 || status === 403)) {
    const gurl = `${SC_GRAPH}?client_id=${await ensureClientId()}`;
    assertScOn();
    const r = await scTransport("POST", gurl, headers, body);
    if (r.status >= 200 && r.status < 300) return JSON.parse(r.body);
    status = r.status;
  }
  throw new Error("graph.soundcloud.com answered " + status);
}
let graphFetch: (body: string) => Promise<any> = scGraph;
/** tests: a stand-in for the GraphQL request (null = the real one) and the pause between lookups */
export function setScGraphFetch(fn: ((body: string) => Promise<any>) | null, gapMs = 1500): void { graphFetch = fn || scGraph; BUY_GAP_MS = gapMs; }

let buyLooked: { dir: string; map: Record<string, { at: number; sig: string }> } | null = null;
let buyRunning = false, buyOffUntil = 0;
const buyFile = () => path.join(DATA_DIR, "sc-buy-lookups.json");
function buyCache(): Record<string, { at: number; sig: string }> {
  if (buyLooked?.dir !== DATA_DIR) {
    let map: any = {};
    try { map = JSON.parse(fs.readFileSync(buyFile(), "utf8")); } catch { /* none yet */ }
    buyLooked = { dir: DATA_DIR, map: map && typeof map === "object" && !Array.isArray(map) ? map : {} };
  }
  return buyLooked.map;
}

/** A track worth asking for its card: no free link that works (none, or every one marked dead), or
 *  its only one is the purchase button's gate (not marked yet, but often the old, dead one: the
 *  card, when it has another link, wins over it, see trackLinks). */
function buyLookupWanted(t: PlTrack): boolean {
  const dead = deadOf(t.id);
  const free = linkCandidates(t).filter((c) => c.l.kind === "free" && !dead.includes(c.l.url));
  return free.every((c) => c.l.url === t.buy_url && !c.l.direct && !c.card);
}
/** POST /api/buy-lookup {ids}: the release cards of these Missing tracks of the active playlist, for
 *  the ones buyLookupWanted picks. Answers how many were looked up and changed,
 *  with the fresh view when a link changed. */
export async function scBuyLookup(data: any): Promise<{ looked: number; changed: number; view?: any }> {
  assertScOn();
  const lib = activeLib();
  if (!lib?.playlist || buyRunning || Date.now() < buyOffUntil) return { looked: 0, changed: 0 };
  const want = new Set((Array.isArray(data?.ids) ? data.ids : []).slice(0, 2000).map(String));
  const cache = buyCache(), now = Date.now();
  const sig = (id: TrackId) => deadOf(id).join("\n");
  const todo = lib.playlist.tracks.filter((t) => {
    if (t.gone !== undefined || !want.has(String(t.id)) || !scPermalink(t.url)) return false;
    if (!buyLookupWanted(t)) return false;
    const c = cache[String(t.id)];
    return !c || now - c.at > BUY_TTL || c.sig !== sig(t.id);
  }).slice(0, BUY_MAX);
  if (!todo.length) return { looked: 0, changed: 0 };
  buyRunning = true;
  const gen = STATE_GEN;
  let looked = 0, changed = 0;
  try {
    for (const t of todo) {
      if (looked) await new Promise((r) => setTimeout(r, BUY_GAP_MS));
      if (gen !== STATE_GEN) break;   // the state was replaced meanwhile
      let card;
      try {
        const ans = await graphFetch(JSON.stringify({ operationName: "TrackBuyModuleByPermalink", variables: { permalink: scPermalink(t.url) }, query: BUY_QUERY }));
        if (!ans || typeof ans !== "object" || (Array.isArray(ans.errors) && ans.errors.length && !ans.data)) throw new Error("an answer without data");
        card = buyModuleCard(ans);
      } catch (e: any) {
        console.error("[sc-buy]", e?.message || e);
        buyOffUntil = Date.now() + BUY_PAUSE;
        break;
      }
      looked++;
      cache[String(t.id)] = { at: Date.now(), sig: sig(t.id) };
      if (card && keepCard(t.id, card)) changed++;
    }
  } finally {
    buyRunning = false;
    for (const [id, c] of Object.entries(cache)) if (!c || Date.now() - c.at > BUY_TTL) delete cache[id];
    if (looked) try { writeFileAtomic(buyFile(), JSON.stringify(cache)); } catch (e) { console.error("[sc-buy]", e); }
  }
  if (!changed) return { looked, changed };
  saveState();
  return { looked, changed, view: await buildView() };
}

/** a track as a found record keeps it */
const trackFacts = (t: PlTrack): Found => ({ id: t.id, url: t.url, title: t.title, user: t.user, dur: t.dur });
/** One of a track's links, by its address: the only thing a download request may name. The track
 *  is one of a library's, of the likes list, or the one playing in Discover. `name`: a file name for a
 *  server that gives none. */
export type KnownLink = { id: TrackId; url: string; name: string; link: BuyLink; track: Found };
export function knownLink(id: string, url: string): KnownLink | null {
  const all = [...STATE.libraries.flatMap((l) => l.playlist?.tracks || []), ...(likesSnap?.tracks || []), ...(playingTrack ? [playingTrack] : [])];
  // without an id (a link from Work through) the track is the one that carries the link
  const linksFor = (x: PlTrack) => withFound(x.id, trackLinks(x, deadOf(x.id)));
  // a track may be listed more than once with another link (a saved playlist keeps the link it had, Discover shows the
  // current one): the first copy that carries this link is the track
  const t = all.find((x) => (!id || String(x.id) === id) && linksFor(x).some((l) => l.url === url));
  const link = t && linksFor(t).find((l) => l.url === url);
  if (!t || !link) return null;
  const nm = artistTitle(t);
  return { id: t.id, url: t.url, name: [nm.artist, nm.title].filter(Boolean).join(" - "), link, track: trackFacts(t) };
}
/** Where SoundCloud's download button gets the file (signed in; a short-lived address) */
export async function scDownloadUrl(token: string, id: TrackId, trackUrl: string): Promise<string> {
  const secret = scSecret(trackUrl);
  const r = await scFetch("GET", `tracks/${id}/download${secret ? "?secret_token=" + encodeURIComponent(secret) : ""}`, token);
  const u = String(r?.redirectUri || "");
  if (!/^https:\/\//i.test(u)) throw appError("sc_no_download", "SoundCloud gave no file for this track");
  return u;
}
/** The links on an uploader's SoundCloud profile */
export async function scProfileLinks(profile: string): Promise<string[]> {
  if (!profile) return [];
  const u = await scFetch("GET", "resolve?url=" + encodeURIComponent(profile));
  if (u?.kind !== "user" || typeof u.id !== "number") return [];
  const list = await scFetch("GET", `users/soundcloud:users:${u.id}/web-profiles`);
  return Array.isArray(list) ? list.map((x: any) => String(x?.url || "")).filter(Boolean) : [];
}

/** words of a title that say nothing about which version it is, and the ones that make it a remix
 *  (the link searches' name rules, src/bandcamp.ts) */
export const PLAIN_WORDS = new Set(["extended", "original", "mix", "version", "radio", "club", "short", "full", "free", "dl", "download",
  "premiere", "out", "now", "the", "a", "master", "unreleased", "preview", "snippet", "clip", "teaser", "exclusive", "forthcoming",
  "unmastered", "wip"]);
export const REMIX_WORDS = new Set(["remix", "edit", "bootleg", "rework", "flip", "refix", "mashup", "vip", "dub", "tool"]);
/** the label a title brackets last ("Title [Some Label]"): no catalogue number, remix or filler word */
function bracketLabel(title: string): string[] {
  const x = [...String(title || "").matchAll(/\[([^\]]*)\]/g)].pop()?.[1].trim() || "";
  const w = nameTokens(x);
  return w.length && !/\d/.test(x) && !w.some((t) => REMIX_WORDS.has(t)) && !w.every((t) => PLAIN_WORDS.has(t)) ? [x] : [];
}

/** The active library's tracks worth a link search: missing ones (not found links that are
 *  good already) and lossy files, newest first; with an id that track alone, whatever it has. */
export async function bandcampWanted(id?: string): Promise<{ id: TrackId; artist: string; title: string; names: string[]; dur: number; prio: number; profile: string; hosts: string[]; raw: string; sure: boolean; labels: string[] }[]> {
  const lib = activeLib();
  if (!lib) return [];
  const view = await buildView(lib);
  const rows = new Map<TrackId, any>((view.tracks || []).map((r: any) => [r.id, r]));
  const out = [];
  for (const t of lib.playlist?.tracks || []) {
    const r = rows.get(t.id);
    if (!r || (id !== undefined && String(t.id) !== id)) continue;
    // a Beatport page on the row (withBeatport) changes nothing for this search
    const links = (r.links as BuyLink[]).filter((l) => l.src !== "beatport");
    // (a Free DL the SoundCloud search found does not count: Bandcamp may still sell the track)
    const good = links.some((l) => goodBuy(l) || (l.found && !l.src && l.kind === "free"));
    if (id === undefined && (good || (r.have && !r.lossy))) continue;
    const slug = /soundcloud\.com\/([^/?#]+)/i.exec(t.url || "")?.[1] || "";
    const names = [...new Set([...nameParts(r.artist), r.artist, ...uploaderNames(t)].map((n: string) => n.trim()).filter((n) => compact(n)))];
    const hosts = [...new Set([t.buy_url || "", STATE.sc_card?.[String(t.id)]?.url || "", ...(t.desc_links || []).map((d) => d[0])].map(hostOf).filter((h) => /\.bandcamp\.com$/i.test(h)))];
    out.push({ row: r, w: { id: t.id, artist: r.artist, title: r.title, names, dur: t.dur, prio: r.have ? 2 : links.length ? 1 : 0, profile: slug ? "https://soundcloud.com/" + slug : "", hosts,
      raw: t.title, sure: r.name_conf === "high" || !!r.name_ok || !!r.edited, labels: bracketLabel(t.title) } });
  }
  return out.sort((a, b) => Number(a.row.have) - Number(b.row.have) || (b.row.added || 0) - (a.row.added || 0)).map((x) => x.w);
}
/** the rules a Bandcamp page has to pass (bandcamp.ts): findings made under older ones don't count and are looked up again */
export const BANDCAMP_RULES = 2;
export function bandcampFound(id: TrackId) {
  const r = STATE.bandcamp?.[String(id)];
  return r?.url && r.v === BANDCAMP_RULES ? r : null;
}
/** the links a track of any library has now */
export function linksOf(id: TrackId): BuyLink[] {
  const dead = STATE.dl_dead?.[String(id)]?.urls || [];
  for (const l of STATE.libraries) {
    const t = l.playlist?.tracks.find((x) => x.id === id);
    if (t) return withFound(id, trackLinks(t, dead));
  }
  return [];
}
/** the same of a missing track, as its row shows them */
export const rowLinks = (id: TrackId): BuyLink[] => withBeatport(id, linksOf(id));
/** a page the user said is not this track: on a Bandcamp link, or on a suggestion or a found link */
export const bandcampNo = (id: TrackId, url: string) => !!STATE.bandcamp?.[String(id)]?.no?.includes(url) || !!foundHook?.no(id, url);
/** "Not this track" on a link the Bandcamp search found: that page is never offered for it again */
export async function bandcampReject(data: any): Promise<any> {
  const tid = reqTrackId(data.id), rec = STATE.bandcamp?.[tid];
  if (rec?.url) {
    const t = activeLib()?.playlist?.tracks.find((x) => String(x.id) === tid);
    STATE.bandcamp![tid] = { at: Date.now(), sig: rec.sig, v: BANDCAMP_RULES, no: [...(rec.no || []), rec.url].slice(-20) };
    // a track marked not available stays so: the link went away because the user said so
    if (STATE.na[tid] && t) STATE.na[tid].sig = linksSig(trackLinks(t));
    saveState();
  }
  return buildView();
}

const linksSig = (ls: BuyLink[]) => ls.map((l) => l.url).sort().join("|");
const LOSSY = /^(mp3|aac|vorbis|opus|wma)/;

/** The file's tags match the names here: loosely (tagPlan keeps the file's spelling),
 *  exactly for a field the user typed (`hand`). An empty name is never written (the
 *  file's own stays), so it isn't compared either. A WAV also needs its LIST/INFO chunk
 *  to carry them: rekordbox reads nothing else there, and Platinum Notes' rewrite drops
 *  it while leaving the ID3 chunk, which ffprobe (and so f.tags) still reads. */
function isTagged(f: LocalFile, artist: string, title: string, genre: string, hand: [boolean, boolean] = [false, false]): boolean {
  const eq = (h: boolean) => h ? sameName : looseEq;
  const info = f.info === undefined || (!!f.info && (!artist || looseEq(f.info[0], artist)) && (!title || looseEq(f.info[1], title)));
  return info && (!artist || eq(hand[0])(f.tags[0], artist)) && (!title || eq(hand[1])(f.tags[1], title))
    && (!genre || looseEq(f.tags[2], genre));
}

// ---------------- tagging & conversion ----------------

/** MD5 of the stored audio packets (the compressed frames, or the PCM for WAV/AIFF).
 *  Deliberately not the decoded audio: decoding depends on container details that a
 *  rewrite legitimately normalises (a missing Xing header, a wrong ID3 size, junk
 *  before the first frame), which made bit-identical rewrites look "changed". */
async function audioMd5(p: string): Promise<string> {
  const r = await run(FFMPEG, ["-v", "error", "-i", p, "-map", "0:a", "-c", "copy", "-f", "md5", "-"], 120000);
  return r.stdout.trim();
}

async function probeDuration(p: string): Promise<number> {
  const r = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration",
    "-of", "default=nw=1:nk=1", p], 30000);
  return parseFloat(r.stdout.trim()) || 0;
}

function metaArgs(artist: string, title: string, genre: string): string[] {
  const out: string[] = [];
  for (const [k, v] of [["title", title], ["artist", artist], ["genre", genre]] as const)
    if (v) out.push("-metadata", `${k}=${v}`);
  return out;
}

/** The file's ID3 tag with title, artist and genre replaced (the given ones) and
 *  every other frame kept: Mixed In Key's key and energy, comments, cover art,
 *  Serato data, Platinum Notes' marker. ID3v2.3/UTF-16, which rekordbox reads. */
function mergedTag(p: string, artist: string, title: string, genre: string, key?: string | null): Buffer {
  const set = ([["TPE1", artist], ["TIT2", title], ["TCON", genre]] as const).filter(([, v]) => v).map(([id]) => id);
  if (key === undefined) return buildId3v23(artist, title, genre, carriedFrames(p, set));
  // a new key (or none): the old TKEY goes, the new one is a plain Latin-1 text frame
  const keep = carriedFrames(p, [...set, "TKEY"]);
  if (key) keep.push({ id: "TKEY", data: Buffer.concat([Buffer.from([0]), Buffer.from(key, "latin1")]) });
  return buildId3v23(artist, title, genre, keep);
}

const ID3_EXT = [".wav", ".mp3", ".aiff", ".aif"];

/** Rewrite the file with new tags, bit-perfect audio (MD5-verified). WAV gets a
 *  RIFF INFO chunk (from ffmpeg) plus an `id3 ` chunk (rekordbox ignores anything
 *  else), aiff an `ID3 ` chunk, mp3 a leading tag: in all three DJ HQ writes the
 *  ID3 tag itself (mergedTag), because ffmpeg would drop frames it doesn't know
 *  (GEOB) and turn COMM into TXXX. The WAV/AIFF chunks ffmpeg doesn't write
 *  (Platinum Notes' PLTN, cues, bext) are carried over. flac/m4a/ogg: native tags.
 *  An mp3/aiff with no ID3v2.3/2.4 tag (none at all, ID3v2.2, ID3v1 only, AIFF text
 *  chunks only) has nothing to carry frame by frame: ffmpeg copies what it can read.
 *  `same(v, i)`: the file's own artist (0) / title (1) `v` already says the name, so that
 *  INFO field or ID3 frame stays as it is (its spelling, every value of a multi-value
 *  frame): Write tags in every file. The file keeps its mode, birth date and extended
 *  attributes (Finder tags), since the new copy replaces it by rename. */
async function writeTags(p: string, artist: string, title: string, genre: string,
                         same?: (v: string, i: 0 | 1) => boolean, newKey?: string | null): Promise<void> {
  const ext = path.extname(p).toLowerCase();
  const own = ext === ".wav" || (ID3_EXT.includes(ext) && id3Version(p) >= 3); // DJ HQ writes the ID3 tag
  const md5 = await audioMd5(p);
  if (!md5) throw appError("checksum_failed", "could not checksum audio");
  const tmp = staleGone(p + ".tmp" + ext);
  const args = ["-y", "-v", "error", "-i", p];
  if (ext === ".wav") {
    // the file's metadata is mapped through, so the INFO fields DJ HQ doesn't set (album,
    // date, comment, track) stay; ffmpeg writes only INFO ids, never the ID3 frames. The
    // INFO chunk's own values are handed back by id: mapped, the ID3 chunk's would win.
    const info = infoFields(p) || [], iv = (id: string) => info.find(([k]) => k === id)?.[1].trim() || "";
    const a = same && same(iv("IART"), 0) ? "" : artist, t = same && same(iv("INAM"), 1) ? "" : title;
    const set = [a && "IART", t && "INAM", genre && "IGNR"];
    args.push("-map", "0:a", "-c", "copy", ...metaArgs(a, t, genre));
    for (const [k, v] of info) if (v && !set.includes(k)) args.push("-metadata", `${k}=${v}`);
    args.push("-fflags", "+bitexact", "-flags:a", "+bitexact");
  } else if (own) {
    args.push("-map", "0:a", "-c", "copy", "-map_metadata", "-1");
    if (ext === ".mp3") args.push("-id3v2_version", "0");
  } else {
    args.push("-map", "0", "-c", "copy", ...metaArgs(artist, title, genre));
    if (ext === ".mp3") args.push("-id3v2_version", "3");
    if (ext === ".aiff" || ext === ".aif") args.push("-write_id3v2", "1", "-id3v2_version", "3");
    // ffmpeg would keep a v2.2 key only as TXXX "TKE", which readKeyInfo doesn't read
    const key = newKey !== undefined ? newKey : ID3_EXT.includes(ext) ? readKeyInfo(p).key : null;
    if (key) args.push("-metadata", `TKEY=${key}`);
    else if (newKey === null) args.push("-metadata", "TKEY=");
  }
  args.push(tmp);
  // a field whose own ID3 frame says the name already is carried (mergedTag gets "")
  const ids = own && same ? id3Names(p) : null;
  const ia = ids && same!(ids[0], 0) ? "" : artist, it = ids && same!(ids[1], 1) ? "" : title;
  // an mp3 with a tag of its own: the audio bytes are copied as they are (see copyAfterTag)
  const raw = own && ext === ".mp3";
  const r = raw ? { code: 0, stderr: "" } : await run(FFMPEG, args, 300000);
  try {
    if (raw) copyAfterTag(p, tmp);
    if (r.code !== 0) throw appError("ffmpeg_failed", "ffmpeg: " + r.stderr.slice(0, 200), { error: r.stderr.slice(0, 200) });
    if (own && ext === ".mp3") prependTag(tmp, mergedTag(p, ia, it, genre, newKey));
    else if (own)
      appendChunks(tmp, [{ id: ext === ".wav" ? "id3 " : "ID3 ", data: mergedTag(p, ia, it, genre, newKey) },
                         ...carriedChunks(p, true, true)]);
    if (ext === ".wav") plainWav(tmp);
    if ((await audioMd5(tmp)) !== md5) throw appError("audio_would_change", "audio data would change, left untouched");
    if (newKey !== undefined && (readKeyInfo(tmp).key || null) !== (newKey || null))
      throw appError("key_not_written", "the key did not come out in the file's tag, so the file was left as it was");
    await keepFileMeta(p, tmp);
    const was = stamped(p);
    fs.renameSync(tmp, p);   // in here: a rename that fails (a locked file) leaves no copy behind
    restamp(p, was);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw e;
  } finally { LIVE_TMP.delete(tmp); }
  await refreshCache(p);
}

/** What the rename of a rewritten copy over `p` would lose: its mode, its birth date (an
 *  earlier mtime pulls the birth time back on APFS/HFS+; then mtime becomes now) and, on
 *  macOS, its extended attributes (Finder tags, "where from"). Best effort: never fails a write.
 *  `at`: where the copy goes. Where the system didn't keep the date, `file_added` remembers it, so a rewritten
 *  old file is never "new" in Collection. */
async function keepFileMeta(p: string, tmp: string, at = p): Promise<void> {
  let old = 0;
  try {
    const st = fs.statSync(p);
    fs.chmodSync(tmp, st.mode & 0o7777);
    const now = new Date();
    old = STATE.file_added?.[p] || Math.round(st.birthtimeMs || st.mtimeMs);
    if (st.birthtimeMs > 0) { fs.utimesSync(tmp, st.atime, st.birthtime); fs.utimesSync(tmp, st.atime, now); }
  } catch { /* ignore */ }
  try {
    if (old && Math.abs((fs.statSync(tmp).birthtimeMs || 0) - old) > 1000)
      STATE.file_added = { ...(STATE.file_added || {}), [at]: old };
  } catch { /* ignore */ }
  if (process.platform !== "darwin") return;
  const names = (await run("/usr/bin/xattr", [p], 10000).catch(() => null))?.stdout.split("\n").filter(Boolean) || [];
  for (const n of names) {
    const v = await run("/usr/bin/xattr", ["-px", n, p], 10000).catch(() => null);
    if (v && v.code === 0) await run("/usr/bin/xattr", ["-wx", n, v.stdout.replace(/\s+/g, ""), tmp], 10000).catch(() => null);
  }
}

// ---------------- cover art ----------------

/** Why Add cover art leaves a file alone ("add": it gets one): it has a picture already
 *  (never replaced), its track has no artwork on SoundCloud (an uploader's avatar doesn't
 *  count), DJ HQ doesn't write its tag itself (FLAC, M4A, OGG; an MP3/AIFF with an ID3v2.2
 *  tag or none), or it isn't tagged yet (a WAV without an ID3 chunk too: Write tags gives
 *  it one). Extras have no track to take the artwork from. */
type ArtWhy = "add" | "has_pic" | "no_art" | "format" | "untagged";
const ART_LEFT = ["has_pic", "untagged", "format", "no_art", "extra"] as const;
const artworkUrl = (u: string) => /^https?:\/\/[^\/?#]+\/(?:[^?#]*\/)?artworks-[^\/?#]+$/i.test(u || "");
function artReason(f: LocalFile, art: string, tagged: boolean): ArtWhy {
  if (f.pic) return "has_pic";
  if (!artworkUrl(art)) return "no_art";
  const ext = path.extname(f.path).toLowerCase();
  if (!ID3_EXT.includes(ext)) return "format";
  if (!tagged) return "untagged";
  if ((f.tagv || 0) < 3) return ext === ".wav" ? "untagged" : "format";
  return "add";
}
/** the view's count for the Prepare page: files that get a picture, and the rest by reason */
function artCounts(rows: any[], extras: number): { add: number; left: Record<string, number> } {
  const left: Record<string, number> = Object.fromEntries(ART_LEFT.map((k) => [k, 0]));
  let add = 0;
  for (const r of rows) if (r.art_why === "add") add++; else if (r.art_why) left[r.art_why]++;
  left.extra = extras;
  return { add, left };
}

/** The sizes asked for, best first: 500x500 (above the 240x240 rekordbox exports to players,
 *  under the 800x800 older players read from a file), 300x300, then the link as stored
 *  ("-large", 100x100). Never "-original": up to 4000x4000 and several MB. Any host, as the
 *  name alone carries the size. */
function artSizes(url: string): string[] {
  const m = /^(.*\/artworks-[^\/?#]*?)-[a-z0-9]+\.(?:jpe?g|png)$/i.exec(url);
  return [...new Set(m ? [m[1] + "-t500x500.jpg", m[1] + "-t300x300.jpg", url] : [url])];
}
const ART_MAX = 2 * 1024 * 1024, ART_TIMEOUT = 15000;
interface Picture { mime: string; data: Buffer; }
/** the picture's type from its first bytes (the server's Content-Type is not trusted) */
function pictureMime(b: Buffer): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}
/** A track's artwork: a plain GET of the public image (no cookies, no SoundCloud session),
 *  the next size down only when one doesn't exist (404/410: a 429 or 403 is an error, so a
 *  later run tries 500x500 again rather than a small picture going in for good), a JPEG
 *  or PNG under 2 MB or an error. The body is counted as it arrives: a server that sends
 *  no length can't fill memory. */
async function fetchArt(url: string): Promise<Picture> {
  assertScOn();   // SoundCloud's artwork
  let status = 0;
  for (const u of artSizes(url)) {
    assertScOn();   // each size is a request of its own; no await lies between this and the fetch
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(Object.assign(new Error("timed out"), { name: "TimeoutError" })), ART_TIMEOUT);
    let b: Buffer;
    try {
      const r = (await scHops(u, { headers: { "User-Agent": UA }, signal: ctl.signal })).res;
      if (r.status === 404 || r.status === 410) { status = r.status; await r.body?.cancel().catch(() => {}); continue; }
      if (!r.ok) { await r.body?.cancel().catch(() => {}); throw appError("art_http", `HTTP ${r.status} fetching the artwork`, { status: r.status }); }
      const tooLarge = () => appError("art_too_large", "the artwork is larger than 2 MB");
      if (Number(r.headers.get("content-length")) > ART_MAX) { await r.body?.cancel().catch(() => {}); throw tooLarge(); }
      const parts: Buffer[] = [];
      let n = 0;
      if (r.body) for await (const c of r.body as any) {
        n += c.length;
        if (n > ART_MAX) { ctl.abort(); throw tooLarge(); }
        parts.push(Buffer.from(c));
      }
      b = Buffer.concat(parts);
    } catch (e: any) {
      if (e?.code && /^(art_|sc_disabled$)/.test(e.code)) throw e;
      const timedOut = e?.name === "TimeoutError" || ctl.signal.reason?.name === "TimeoutError";
      // undici hides the reason in its cause (an AggregateError when every address was refused)
      if (timedOut) throw appError("art_timeout", "the artwork download timed out");
      const why = String(e?.cause?.code || e?.cause?.errors?.[0]?.code || e?.message || e);
      throw appError("art_download", "could not download the artwork: " + why, { error: why });
    } finally { clearTimeout(timer); }
    const mime = pictureMime(b);
    if (!mime || b.length < 64) throw appError("art_not_image", "the artwork link did not return a JPEG or PNG picture");
    return { mime, data: b };
  }
  throw appError("art_http", `HTTP ${status} fetching the artwork`, { status });
}

/** Add one picture to a file that has none: its ID3 tag gets an APIC frame and keeps every
 *  other frame byte for byte (pictureTag); an MP3's audio bytes are copied as they are, a
 *  WAV's or AIFF's other chunks (LIST/INFO, PLTN, unknown ones) too. Checked before the
 *  copy replaces the file: the old frames plus the new one, the other chunks unchanged,
 *  the audio MD5. Mode, birth date and extended attributes are kept (keepFileMeta). */
async function writePicture(p: string, pic: Picture): Promise<void> {
  const ext = path.extname(p).toLowerCase();
  const md5 = await audioMd5(p);
  if (!md5) throw appError("checksum_failed", "could not checksum audio");
  const tmp = staleGone(p + ".tmp" + ext);
  // by content, not by name: a WAV saved as .mp3 gets its ID3 chunk replaced, not a tag in front of "RIFF"
  const before = rawTagFrames(p), chunks = otherChunks(p);
  try {
    if (!before) throw appError("art_no_tag", "the file has no ID3v2.3/2.4 tag DJ HQ can add a picture to");
    const tag = pictureTag(p, pic.mime, pic.data);
    if (chunks) replaceTagChunk(p, tmp, tag);
    else if (ext === ".mp3") { copyAfterTag(p, tmp); prependTag(tmp, tag); }
    else throw appError("art_layout", "not a WAV or AIFF file inside, left untouched");
    const after = rawTagFrames(tmp), want = [...before.frames, apicFrame(before.ver, pic.mime, pic.data)];
    const same = (a: { id: string; data: Buffer }[] | null, b: { id: string; data: Buffer }[] | null) =>
      !!a && !!b && a.length === b.length && a.every((x, i) => x.id === b[i].id && x.data.equals(b[i].data));
    if (!after || after.ver !== before.ver || after.frames.length !== want.length || !after.frames.every((f, i) => f.equals(want[i]))
        || (chunks && !same(chunks, otherChunks(tmp))))
      throw appError("art_check_failed", "the copy with the picture did not come out as planned, left untouched");
    if ((await audioMd5(tmp)) !== md5) throw appError("audio_would_change", "audio data would change, left untouched");
    await keepFileMeta(p, tmp);
    const was = stamped(p);
    fs.renameSync(tmp, p);
    restamp(p, was);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw e;
  } finally { LIVE_TMP.delete(tmp); }
  await refreshCache(p);
}

// ---------------- placing files: never over another one ----------------
// A check for a free name and then a rename writes over whatever came there in between (a cloud
// client, another app). Every move and copy into a place claims it instead: a hard link or an
// exclusive copy, which the file system refuses when the name is taken.

const takenError = (dst: string) => appError("name_taken", `${path.basename(dst)}: a file with this name is already there, so nothing was written over it`, { name: path.basename(dst) });
function copyExclusive(src: string, dst: string): void {
  const there = fs.existsSync(dst);
  try { fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL); }
  catch (e: any) {
    if (e?.code === "EEXIST") throw takenError(dst);
    if (!there) try { fs.unlinkSync(dst); } catch { /* none was made */ }   // what was copied goes, so a retry can
    throw e;
  }
  // (some network disks refuse to set a file's time: the copy is whole, with the time of now)
  try { const st = fs.statSync(src); fs.utimesSync(dst, st.atime, st.mtime); } catch { /* it keeps its own */ }
}
/** the file at `src` under the name `dst` as well, or why the file system can't: another volume ("EXDEV"),
 *  or one without hard links (exFAT, some network disks) */
function linkNew(src: string, dst: string): string {
  try { fs.linkSync(src, dst); return ""; }
  catch (e: any) {
    if (e?.code === "EEXIST") throw takenError(dst);
    if (e?.code === "ENOENT") throw e;
    return String(e?.code || "ENOTSUP");
  }
}
/** A copy of `src` with its times at `dst`, whole, and only while nothing is there: "<dst>.tmp.<ext>" first
 *  (the folder scan skips such names), so a cloud client never sees half a file under the real name. Where the
 *  volume has no hard links the copy is made straight to the name, which it claims as it starts. */
function copyNew(src: string, dst: string): void {
  const tmp = staleGone(dst + ".tmp" + path.extname(dst));
  try {
    copyExclusive(src, tmp);
    if (linkNew(tmp, dst)) copyExclusive(src, dst);
  } finally { doneTmp(tmp); }
}
/** `dst` is `src` itself under other letter case (a file system that ignores it): nothing else can be in the way */
function sameFileOtherCase(src: string, dst: string): boolean {
  if (src === dst || path.dirname(src) !== path.dirname(dst) || src.normalize("NFC").toLowerCase() !== dst.normalize("NFC").toLowerCase()) return false;
  try { const a = fs.lstatSync(src, { bigint: true }), b = fs.lstatSync(dst, { bigint: true }); return a.ino === b.ino && a.dev === b.dev; }
  catch { return false; }
}
/** Move a file without copying its audio, only while nothing is at `dst`. False when this volume takes a
 *  copy for that (another volume, or one without hard links): nothing has changed then. */
export function renameNew(src: string, dst: string): "" | string {
  const link = fs.lstatSync(src).isSymbolicLink() ? fs.readlinkSync(src) : null;
  if (sameFileOtherCase(src, dst)) { fs.renameSync(src, dst); return ""; }
  // a file another program holds (Windows) is refused here, before it has a second name: the new one could
  // not be taken back then
  fs.renameSync(src, src);
  if (link !== null) {   // a link is moved as the link it is, not as what it leads to
    try { fs.symlinkSync(link, dst); } catch (e: any) { if (e?.code === "EEXIST") throw takenError(dst); return String(e?.code || "ENOTSUP"); }
  } else {
    const why = linkNew(src, dst);
    if (why) return why;
    // the name was given to another file meanwhile: that one stays, and the file asked for is at `dst`
    const a = fs.lstatSync(src, { bigint: true }), b = fs.lstatSync(dst, { bigint: true });
    if (a.ino !== b.ino || a.dev !== b.dev) return "";
  }
  try { fs.unlinkSync(src); } catch (e) { try { fs.unlinkSync(dst); } catch { /* ignore */ } throw e; }
  return "";
}
/** Move a file to `dst`, only while nothing is there. Across volumes and where there are no hard links it is
 *  copied, and the source goes only once the copy holds the same bytes and the source is the same file still. */
export function moveNew(src: string, dst: string): void {
  const was = fs.lstatSync(src, { bigint: true });
  const why = renameNew(src, dst);
  if (!why) return;
  if (why === "EXDEV") copyNew(src, dst); else copyExclusive(src, dst);
  try {
    const now = fs.lstatSync(src, { bigint: true });
    if (now.ino !== was.ino || now.size !== was.size || now.mtimeNs !== was.mtimeNs || !sameBytes(src, dst))
      throw appError("move_changed", `${path.basename(src)} changed while it was being moved, so it was left where it was`, { name: path.basename(src) });
    fs.unlinkSync(src);
  } catch (e) { try { fs.unlinkSync(dst); } catch { /* ignore */ } throw e; }
}

/** Copy a file with its times, whole or not at all: "<dst>.tmp.<ext>" next to dst first (the
 *  folder scan skips such names), then renamed into place, so a cloud client syncing the folder
 *  never sees half a file under the real name. */
function copyPreservingTimes(src: string, dst: string): void {
  const tmp = staleGone(dst + ".tmp" + path.extname(dst));
  try {
    fs.copyFileSync(src, tmp);
    const st = fs.statSync(src);
    fs.utimesSync(tmp, st.atime, st.mtime);
    fs.renameSync(tmp, dst);
  } catch (e) { doneTmp(tmp); throw e; }
  LIVE_TMP.delete(tmp);
}

// ---------------- view ----------------

const backupDir = (lib: Library) => originalsDir(lib.id);
/** The id the originals of the files in no playlist are kept under (originals/_loose/): a file in no
 *  playlist belongs to no library, so Clean up and Restore of a playlist never touch them. */
export const LOOSE_ID = "_loose";
/** A stand-in "library" for those originals: the backup code only needs its id and its WAV-to-AIFF records
 *  (kept in AppState.loose_aiff_from). A fresh one each time; it is never in STATE.libraries. */
function looseLib(): Library {
  return { id: LOOSE_ID, get aiff_from() { return STATE.loose_aiff_from; }, set aiff_from(v: Record<string, string> | undefined) { STATE.loose_aiff_from = v; } } as unknown as Library;
}
const isLooseLib = (lib: Library) => lib.id === LOOSE_ID;
/** every library whose backups exist: the playlists, and the files in no playlist while they have some */
function backupLibs(): Library[] {
  return hasOriginals(LOOSE_ID) ? [...STATE.libraries, looseLib()] : STATE.libraries;
}
/** every folder with backups of a library: its own (where new ones go), then those of the
 *  libraries joined into it (former_ids) */
const backupIds = (lib: Library) => [lib.id, ...(lib.former_ids || [])];
const backupDirs = (lib: Library) => backupIds(lib).map(originalsDir);

/** the backup of a collection file (backupKeyFor) that is there already, in whichever folder of the
 *  library, else null: asked before another is written, which would hide it (backupEntries) */
const backupThere = (lib: Library, p: string): string | null =>
  backupDirs(lib).map((d) => path.join(d, ...backupKeyFor(p).split("/"))).find((b) => fs.existsSync(b)) ?? null;

// ---- which conversion left each kept original (AppState.conversions) ----

/** a backup's id: its path under originals/, "/"-separated */
const backupId = (p: string) => path.relative(path.join(DATA_DIR, "originals"), p).split(path.sep).join("/");
/** the backup with that id */
const backupPath = (id: string) => path.join(DATA_DIR, "originals", ...id.split("/"));
/** the library id a backup stands under as the original of the file its key names (none: one in replaced/, or no backup) */
const backupIdOf = (p: string): string[] => {
  const [id, next] = p ? backupId(p).split("/") : [];
  return id && next !== "replaced" ? [id] : [];
};
/** the conversion run under way (convertRun, aiffRun); none: a file converted on its way in */
let CONV: { run: string; kind: "player" | "rules"; device?: string } | null = null;
/** `backup` holds the original of a conversion (the caller saves the state). `pending`: see PutAway */
function noteConversion(backup: string, from: string, to: string, pending?: string): void {
  const d = new Date(), z = (n: number) => String(n).padStart(2, "0");
  const c = CONV || { run: `move-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`, kind: "move" as const };
  const root = rootOf(from)?.uid;   // whose folder it is: the number in a backup's key can pass to another
  STATE.conversions = { ...(STATE.conversions || {}), [backupId(backup)]: { ...c, at: Date.now(), from, to, ...(root ? { root } : {}), ...(pending ? { pending } : {}) } };
}

// ---- the record first, then the disk ----
// What happens to a file in the backups is saved before it happens, so one the app was killed over still shows in
// Restore originals.

/** saves what `note` wrote down; where that can't be done nothing may happen to the file */
function recordFirst(note: () => void, takeBack: () => void): () => void {
  if (!canSave()) throw appError("store_blocked", "DJ HQ can't save right now");
  note();
  const undo = () => { takeBack(); try { saveState(); } catch { /* the first failure is the one to say */ } };
  try { saveState(); } catch (e) { takeBack(); throw e; }
  return undo;
}
/** noteConversion, saved before the disk changes; answers how to take it back when the change then fails */
function conversionFirst(backup: string, from: string, to: string, pending?: string): () => void {
  const id = backupId(backup), was = STATE.conversions?.[id];
  return recordFirst(() => noteConversion(backup, from, to, pending),
    () => { if (was) STATE.conversions = { ...STATE.conversions, [id]: was }; else dropConversions((x) => x === id); });
}
/** `src` goes to `backup` in replaced/ (`move`) */
function putAway(src: string, backup: string, rec: Omit<PutAway, "at" | "lib" | "pending">, move: (from: string, to: string) => void = backupMove): void {
  const id = backupId(backup);
  const takeBack = recordFirst(() => notePutAway(backup, { ...rec, pending: src }), () => dropPutAway((x) => x === id));
  try { move(src, backup); } catch (e) { takeBack(); throw e; }
  notePutAway(backup, rec);
}
/** `backup` goes back to `to` (`move`), and its record goes */
function takeOut(backup: string, to: string, move: () => void): void {
  const id = backupId(backup), rec = STATE.put_away?.[id];
  const mark = (pending?: string) => { if (rec) STATE.put_away = { ...STATE.put_away, [id]: { ...rec, pending } }; };
  const takeBack = recordFirst(() => mark(to), () => mark(rec?.pending));
  try { move(); } catch (e) { takeBack(); throw e; }
  dropPutAway((x) => x === id);
}
/** `short` is the beginning of `long`, all of it */
function beginsWith(long: string, short: string): boolean {
  const size = fs.statSync(short).size;
  if (size > fs.statSync(long).size) return false;
  const fa = fs.openSync(long, "r"), fb = fs.openSync(short, "r");
  try {
    const a = Buffer.alloc(1 << 20), b = Buffer.alloc(1 << 20);
    for (let at = 0; at < size;) {
      const n = fs.readSync(fb, b, 0, Math.min(b.length, size - at), at);
      if (!n || fs.readSync(fa, a, 0, n, at) !== n || !a.subarray(0, n).equals(b.subarray(0, n))) return false;
      at += n;
    }
    return true;
  } finally { fs.closeSync(fa); fs.closeSync(fb); }
}
/** At start: the moves into or out of the backups that were cut off (`pending`: the move's other file). A record
 *  whose backup isn't there goes. Of a file left half copied, or twice, the whole one stays. Else the record stays,
 *  so Restore originals lists the file. While the other file's folder is away it is looked at again next time. */
function settlePending(): boolean {
  let changed = false;
  const settle = <T extends { pending?: string }>(all: Record<string, T> | undefined): Record<string, T> | undefined => {
    if (!all || !Object.values(all).some((r) => r.pending)) return all;
    return Object.fromEntries(Object.entries(all).flatMap(([id, rec]): [string, T][] => {
      if (!rec.pending) return [[id, rec]];
      const backup = backupPath(id), other = rec.pending;
      try { fs.unlinkSync(backup + ".tmp" + path.extname(backup)); } catch { /* none */ }
      if (!fs.existsSync(backup)) { changed = true; return []; }
      if (!fs.existsSync(path.dirname(other))) return [[id, rec]];
      try {
        if (fs.existsSync(other)) {
          if (beginsWith(other, backup)) { fs.unlinkSync(backup); changed = true; return []; }   // `other` has all of it
          if (beginsWith(backup, other)) fs.unlinkSync(other);   // half a copy on its way out of the backups
        }
      } catch { return [[id, rec]]; }
      const { pending: _done, ...done } = rec;
      changed = true;
      return [[id, done as T]];
    }));
  };
  STATE.put_away = settle(STATE.put_away);
  STATE.conversions = settle(STATE.conversions);
  return changed;
}
/** forget the records of the backups `gone` picks by id */
function dropConversions(gone: (id: string) => boolean): void {
  const all = Object.entries(STATE.conversions || {});
  const left = all.filter(([id]) => !gone(id));
  if (left.length !== all.length) STATE.conversions = Object.fromEntries(left);
}
/** a backup file moved: its record, and the history lines that undo from it, go along */
function moveConversion(from: string, to: string): void {
  const a = backupId(from), b = backupId(to), c = STATE.conversions?.[a];
  dropConversions((id) => id === a || id === b);   // `b`: a record left of a file that is gone
  if (c) STATE.conversions = { ...STATE.conversions, [b]: c };
  for (const list of Object.values(STATE.history || {}))
    for (const { undo: u } of list) if (u?.type === "original" && u.backup === a) {
      u.backup = b;
      if (u.kf?.[from]) { u.kf = { ...u.kf, [to]: u.kf[from] }; delete u.kf[from]; }
    }
}
/** the backup the conversion that just made `p` kept (the newest record): what its history line
 *  undoes from */
const backupOf = (p: string): string | undefined =>
  Object.entries(STATE.conversions || {}).filter(([, c]) => c.to === p).sort((a, b) => b[1].at - a[1].at)[0]?.[0];
/** a collection file got another name: the records that name its path follow, where the backups of a
 *  library id do (`follows`). Where they don't (a removed playlist's, and another recording may have had
 *  the name by now) they go: their backups have no place by themselves any more (renameParked) */
function renameConversions(from: string, to: string, follows: (libId: string) => boolean): void {
  const all = Object.entries(STATE.conversions || {});
  if (!all.some(([, c]) => c.from === from || c.to === from)) return;
  STATE.conversions = Object.fromEntries(all.flatMap(([id, c]) => c.from !== from && c.to !== from ? [[id, c]]
    : !follows(id.split("/")[0]) ? [] : [[id, { ...c, from: c.from === from ? to : c.from, to: c.to === from ? to : c.to }]]));
}
// ---- the files deletes and replacements put away (AppState.put_away) ----

let RUN_SEQ = 0;
/** the id of one request that puts files away */
const newRun = (kind: "del" | "move") => `${kind}-${Date.now().toString(36)}-${++RUN_SEQ}`;
/** a file is now at `backup`, in originals/<lib>/replaced/ (the caller saves the state, at once) */
function notePutAway(backup: string, rec: Omit<PutAway, "at" | "lib">): void {
  const id = backupId(backup);
  STATE.put_away = { ...(STATE.put_away || {}), [id]: { ...rec, at: Date.now(), lib: id.split("/")[0] } };
}
/** forget the records of the files `gone` picks by id; the field stays, so it is not built again */
function dropPutAway(gone: (id: string) => boolean): void {
  if (!STATE.put_away) return;
  const all = Object.entries(STATE.put_away);
  const left = all.filter(([id]) => !gone(id));
  if (left.length !== all.length) STATE.put_away = Object.fromEntries(left);
}
/** Once, for a state from before the records: the files the history still knows it put away, one group a day */
function buildPutAway(): boolean {
  if (STATE.put_away || !Object.keys(STATE.history || {}).length) return false;
  const out: Record<string, PutAway> = {};
  for (const list of Object.values(STATE.history || {}))
    for (const e of list) {
      const u = e.undo;
      if (!u || e.undone) continue;
      const [kind, at, from] = u.type === "deleted" ? ["deleted", u.at, u.from] as const
        : u.type === "move" && Array.isArray(u.kept) ? ["replaced", u.kept[1], u.kept[0]] as const : [null, null, null];
      if (!kind || typeof at !== "string" || typeof from !== "string" || !fs.existsSync(at)) continue;
      const id = backupId(at);
      if (id.startsWith("..") || path.isAbsolute(id)) continue;   // not in this data folder's backups
      const d = new Date(e.at), z = (n: number) => String(n).padStart(2, "0");
      out[id] = { kind, at: e.at, run: `${kind}-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`, lib: id.split("/")[0], from,
                  ...(kind === "deleted" && Array.isArray(u.snap) ? { snap: u.snap } : {}) };
    }
  STATE.put_away = out;
  return true;
}
/** two files hold the same bytes: their sizes first, then their content in chunks */
function sameBytes(a: string, b: string): boolean {
  const size = fs.statSync(a).size;
  if (size !== fs.statSync(b).size) return false;
  const fa = fs.openSync(a, "r");
  try {
    const fb = fs.openSync(b, "r");
    try {
      const x = Buffer.alloc(1 << 20), y = Buffer.alloc(1 << 20);
      for (let at = 0; at < size;) {
        const n = fs.readSync(fa, x, 0, x.length, at);
        if (!n || fs.readSync(fb, y, 0, n, at) !== n || !x.subarray(0, n).equals(y.subarray(0, n))) return false;
        at += n;
      }
      return true;
    } finally { fs.closeSync(fb); }
  } finally { fs.closeSync(fa); }
}
/** a backup that holds the same bytes as `file` takes its dates, so that putting it back brings the
 *  file back as it was */
function takeTimes(file: string, backup: string): void {
  const was = fileStamp(backup);
  try { const st = fs.statSync(file); fs.utimesSync(backup, st.atime, st.mtime); } catch { /* it keeps its own */ }
  // still the same file for the history lines that name it
  const now = fileStamp(backup);
  if (now !== was) for (const list of Object.values(STATE.history || {})) for (const e of list) if (e.undo?.kf?.[backup] === was) e.undo.kf[backup] = now;
}
/** the same size and (within a second) the same date: a backup and the file it was copied from or to */
function sameStamp(a: string, b: string): boolean {
  try {
    const x = fs.statSync(a), y = fs.statSync(b);
    return x.size === y.size && Math.abs(x.mtimeMs - y.mtimeMs) <= 1000;
  } catch { return false; }
}

/** the backups under a library id: [key, backup path], the key as it was made (backups mirror the
 *  layout of the files under originals/<id>/; the replaced/ folder there holds MP3s that lossless
 *  downloads replaced and is not one) */
function backupsUnder(id: string): [string, string][] {
  const out: [string, string][] = [], bdir = originalsDir(id);
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (e.isDirectory()) { if (!(dir === bdir && e.name === "replaced")) walk(path.join(dir, e.name), rel + e.name + "/"); }
      else if (e.isFile()) out.push([rel + e.name, path.join(dir, e.name)]);
    }
  };
  walk(bdir, "");
  return out;
}
/** where Restore originals puts a backup: where its conversion recorded, which follows renames (the
 *  backup itself can't when an older one has the new name's key), as long as that is in the
 *  collection; else where its key says (`key`, null for one in replaced/: backupKeyPath, read as that
 *  of the id it is under), unless the number in the key is another folder's by now (the record knows
 *  whose it was). null: nowhere */
function backupPlace(src: string, key: string | null, rec: Conversion | null): string | null {
  if (rec && rootOf(rec.from)) return rec.from;
  if (key === null) return null;
  const num = /^@(r\d+)\//.exec(key)?.[1];
  if (num && rec?.root && collRoots().find((r) => r.id === num)?.uid !== rec.root) return null;
  return backupKeyPath(backupId(src).split("/")[0], key);
}
/** the record of a backup's conversion */
const conversionOf = (src: string): Conversion | null => STATE.conversions?.[backupId(src)] || null;
/** Backed-up originals of a library: [key, backup path]. Of the backups of one file in several
 *  folders, those without a conversion's record only from the first (its own folder before those of
 *  joined libraries). */
function backupEntries(lib: Library): [string, string][] {
  const out: [string, string][] = [], seen = new Set<string>();
  for (const id of backupIds(lib)) {
    const places: string[] = [];
    for (const [key, src] of backupsUnder(id)) {
      const rec = conversionOf(src), dst = backupPlace(src, key, rec);
      if (dst && !rec && seen.has(dst)) continue;
      out.push([key, src]);
      if (dst) places.push(dst);
    }
    for (const dst of places) seen.add(dst);
  }
  return out;
}

/** the backups of a library that only the user can put anywhere: under "@@/" (set aside by a rename,
 *  or made of a file outside every root) and old relative keys whose folders aren't known, under any
 *  of its ids, unless a conversion's record knows their place. Restore has no place for them, so Clean up leaves them and they aren't counted. (The
 *  backups of a root that was removed are cleaned.) */
function unplaced(lib: Library): Set<string> {
  return new Set(backupIds(lib).flatMap((id) =>
    backupsUnder(id).filter(([key, p]) => !/^@r\d+\//.test(key) && !backupPlace(p, key, conversionOf(p))).map(([, p]) => p)));
}

/** The files next to `p` with its name and another audio extension ("X.aif" for "X.wav"; rule E). */
function otherExt(p: string): string[] {
  const dir = path.dirname(p), base = path.basename(p), stem = stemKey(base);
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => n !== base && AUDIO_EXT_RE.test(n) && !/\.tmp\.[^.]+$/i.test(n) && stemKey(n) === stem)
    .map((n) => path.join(dir, n)).filter((q) => { try { return fs.statSync(q).isFile(); } catch { return false; } });
}
/** The backup key a collection file is stored under in originals/<lib>/: "@<root id>/<rel>",
 *  or "@@/<base name>" for a file that lies outside every root (it can still be restored by
 *  its recorded place). */
function backupKeyFor(p: string): string {
  return rootRelKey(p) || "@@/" + path.basename(p);
}
/** The AIFF a backup of Convert WAV files to AIFF became, when it is still there: its path
 *  twice (key and path are the same since the collection model). `abs` is the backed-up
 *  file's own place in the collection. */
function aiffOfBackup(lib: Library, abs: string): [string, string] | null {
  const aAbs = lib.aiff_from?.[abs];
  if (!aAbs || !path.isAbsolute(aAbs)) return null;
  if (fs.existsSync(aAbs)) return [aAbs, aAbs];
  // the AIFF was renamed in another letter case or to .aiff meanwhile: the one such file
  const c = otherExt(abs).filter((q) => /\.aiff?$/i.test(q));
  if (c.length !== 1) return null;
  return [c[0], c[0]];
}
/** Backups that could go back into the collection: [key, backup path, where it goes, the AIFF
 *  it became (Convert WAV files to AIFF) when that is there]. Left out: a backup whose folder
 *  (or root) is gone, and one whose file is now there under another extension that DJ HQ did
 *  not convert it to (converted by hand): putting the original back would double the file. */
function restorable(lib: Library): [string, string, string, [string, string] | null][] {
  // one for each place: two backups can name the same one (a rename to a name that had a backup),
  // and then the one of the latest conversion counts
  const places = new Map<string, { at: number; entry: [string, string, string, [string, string] | null] }>();
  for (const [key, src] of backupEntries(lib)) {
    const { dst, aiff, rec, state } = backupItem(lib, src, key, conversionOf(src));
    if (state === "folder" || state === "twin") continue;
    const at = rec?.at || 0, had = places.get(dst!);
    if (!had || at > had.at) places.set(dst!, { at, entry: [key, src, dst!, aiff] });
  }
  return [...places.values()].map((x) => x.entry);
}

function restorableCount(lib: Library | null): number {
  // backups that differ (size/mtime) from the current library copy
  if (!lib) return 0;
  let n = 0;
  for (const [, src, dst, aiff] of restorable(lib)) {
    // a WAV that became an AIFF: restoring it undoes that
    if (aiff || !sameStamp(src, dst)) n++;
  }
  return n;
}

// ---------------- the kept originals, one by one (Restore originals) ----------------

/** "can": Undo puts it back; "back": the file there is this original already; "twin": its file is
 *  there under another extension DJ HQ didn't convert it to; "folder": its folder or root is gone;
 *  "taken": another file is where a deleted or replaced one was */
type BackupState = "can" | "back" | "twin" | "folder" | "taken";
interface BackupItem { id: string; src: string; key: string | null; dst: string | null; aiff: [string, string] | null; rec: Conversion | null; state: BackupState; put?: PutAway; }

/** one deleted or replaced file: it goes back only to where it was, and only while nothing is there. A missing
 *  subfolder is made again; a missing music folder is not */
function putItem(src: string, put: PutAway): BackupItem {
  const root = rootOf(put.from);
  const state: BackupState = !root || !fs.existsSync(root.path) || !reallyInCollection(path.dirname(put.from)) ? "folder" : fs.existsSync(put.from) ? "taken" : "can";
  return { id: backupId(src), src, key: null, dst: put.from, aiff: null, rec: null, put, state };
}

/** one kept original: `key` of a backup that mirrors the folder layout, null for one in replaced/,
 *  whose place only its record names. No place (backupPlace), or a folder that is not there: "folder" */
function backupItem(lib: Library, src: string, key: string | null, rec: Conversion | null): BackupItem {
  const id = backupId(src), dst = backupPlace(src, key, rec);
  if (!dst || !fs.existsSync(path.dirname(dst)) || (rootOf(dst) && !reallyInCollection(path.dirname(dst)))) return { id, src, key, dst, aiff: null, rec, state: "folder" };
  const aiff: [string, string] | null = rec && rec.to !== rec.from && rootOf(rec.to) && fs.existsSync(rec.to) ? [rec.to, rec.to] : aiffOfBackup(lib, dst);
  const state: BackupState = aiff ? "can" : !fs.existsSync(dst) && otherExt(dst).length ? "twin" : sameStamp(src, dst) ? "back" : "can";
  return { id, src, key, dst, aiff, rec, state };
}

/** a library's kept originals: those that mirror its folders, those of a conversion and the deleted and replaced
 *  files in replaced/; `other` counts the rest of replaced/ (what no record says anything of) */
function keptOriginals(lib: Library): { items: BackupItem[]; other: { files: number; bytes: number } } {
  const hidden = (p: string) => path.basename(p).startsWith(".") && !AUDIO_EXT_RE.test(p);   // a .DS_Store is no original
  const items = backupEntries(lib).filter(([, src]) => !hidden(src)).map(([key, src]) => backupItem(lib, src, key, conversionOf(src)));
  const other = { files: 0, bytes: 0 };
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && !hidden(p)) {
        const rec = conversionOf(p), put = STATE.put_away?.[backupId(p)];
        if (rec) items.push(backupItem(lib, p, null, rec));
        else if (put) items.push(putItem(p, put));
        else { other.files++; other.bytes += fs.statSync(p).size; }
      }
    }
  };
  for (const d of backupDirs(lib)) walk(path.join(d, "replaced"));
  return { items, other };
}
/** every library's kept originals. A deleted or replaced file of a playlist that was removed since is listed with
 *  the files in no playlist, which it is one of now, so it can still be put back */
function keptByLib(): { lib: Library; items: BackupItem[]; other: { files: number; bytes: number } }[] {
  const libs = backupLibs();
  const out = libs.map((lib) => ({ lib, ...keptOriginals(lib) }));
  const listed = new Set(libs.flatMap(backupIds));
  const orphans = Object.entries(STATE.put_away || {}).filter(([id]) => !listed.has(id.split("/")[0]))
    .flatMap(([id, put]) => fs.existsSync(backupPath(id)) ? [putItem(backupPath(id), put)] : []);
  if (orphans.length) {
    const loose = out.find((x) => isLooseLib(x.lib));
    if (loose) loose.items.push(...orphans);
    else out.push({ lib: looseLib(), items: orphans, other: { files: 0, bytes: 0 } });
  }
  return out;
}

/** POST /api/backups: the kept originals of every playlist, the open one first, grouped by the
 *  conversion that left them (newest first; those without a record come last, as "earlier") */
export async function backupsView(): Promise<any> {
  const activeId = activeLib()?.id;
  const ext = (p: string) => path.extname(p).slice(1).toLowerCase();
  const libs: any[] = [];
  let bytes = 0;
  for (const { lib, items, other } of keptByLib().sort((a, b) => Number(b.lib.id === activeId) - Number(a.lib.id === activeId) || Number(isLooseLib(a.lib)) - Number(isLooseLib(b.lib)))) {
    if (!items.length && !other.files) continue;
    const groups = new Map<string, any>();
    for (const it of items) {
      const c = it.rec, put = it.put, run = put ? put.run : c ? c.run : "earlier";
      let g = groups.get(run);
      if (!g) groups.set(run, g = { run, at: 0, kind: put ? put.kind : c ? c.kind : "earlier", device: c?.device ? DEVICES[c.device]?.label || c.device : null, files: [] });
      if (put || c) g.at = Math.max(g.at, (put || c)!.at);
      const size = fs.statSync(it.src).size, goes = it.dst || c?.from;
      bytes += size;
      // what its place holds now: the original again, the converted copy, or what is there instead
      const now = put || it.state === "back" ? it.src : it.aiff ? it.aiff[1] : it.state === "twin" ? otherExt(it.dst!)[0] : it.dst || it.src;
      g.files.push({ id: it.id, name: goes ? collDisplay(goes) : path.basename(it.src), from_ext: ext(it.src), to_ext: ext(now), bytes: size, state: it.state });
    }
    for (const g of groups.values()) g.files.sort((a: any, b: any) => a.name.localeCompare(b.name));
    bytes += other.bytes;
    libs.push({ id: lib.id, name: isLooseLib(lib) ? "" : libName(lib), ...(isLooseLib(lib) ? { loose: true } : {}), active: lib.id === activeId, groups: [...groups.values()].sort((a, b) => b.at - a.at), other });
  }
  return { libs, bytes };
}

const fmtDur = (d: number) => `${Math.floor(d / 60)}:${String(d % 60).padStart(2, "0")}`;

// ---------------- rule E: the audio extension does not matter ----------------

const AUDIO_EXT_RE = /\.(wav|mp3|aiff?|flac|m4a|ogg)$/i;
/** A file key (or path) without its audio extension, NFC, lower case: "Sub/X.wav" and
 *  "sub/x.AIF" are the same recording in another format. */
export function stemKey(key: string): string {
  return key.normalize("NFC").replace(AUDIO_EXT_RE, "").toLowerCase();
}
/** one search's result of a file (AppState.sc_look) */
export interface ScLook { at: number; q: string; c: Omit<Candidate, "in_playlist">[]; }
/** the maps of AppState keyed "x:" + the file's path (moveRecords, remapPaths) */
const X_KEYED = ["found", "edits", "no_sc", "sc_look"] as const;
/** the maps keyed by the file's path itself: track analysis (cues, a beat grid set by hand, the phrase start bar
 *  and length, the drafts and what waits for rekordbox), the Free DL records (dl_origin) and when a file arrived */
const PATH_KEYED = ["cues", "grids", "phrase_bar", "phrase_len", "cue_base", "cue_prev", "phr_draft", "rb_wait", "dl_origin", "file_added"] as const;
/** What is kept by file path and no version 1 configuration carries (PATH_KEYED): `next`, the state such an import
 *  builds, takes it from `prev`. Not the waiting list: that import leaves the rekordbox connection off. */
export function keepPathRecords(next: AppState, prev: AppState): void {
  for (const name of PATH_KEYED) {
    const map = (prev as any)[name];
    if (map && name !== "rb_wait") (next as any)[name] = structuredClone(map);
  }
}
/** Move what DJ HQ remembers about one file to another name: the pins of this library's tracks
 *  (`assigned`, by_hand stays with the track), the found / edits records keyed "x:" + path
 *  (never over a record the new path has already), and the old path's cache entry. Old and new
 *  are given as key and absolute path each, so a folder change can use it too. */
function moveRecords(trackIds: Set<TrackId>, oldKey: string, newKey: string, oldPath: string, newPath: string, arriving = false): boolean {
  let changed = false;
  if (oldKey !== newKey)
    for (const [tid, f] of Object.entries(STATE.assigned))
      if (f === oldKey && trackIds.has(tid)) { STATE.assigned[tid] = newKey; changed = true; }
  if (oldKey !== newKey) {
    // "Not this file" and "This is it" follow the file too, so a converted WAV is not offered again
    for (const [tid, fs_] of Object.entries(STATE.rejected))
      if (trackIds.has(tid) && fs_.includes(oldKey)) { STATE.rejected[tid] = fs_.map((f) => f === oldKey ? newKey : f); changed = true; }
    for (const [tid, f] of Object.entries(STATE.match_ok))
      if (f === oldKey && trackIds.has(tid)) { STATE.match_ok[tid] = newKey; changed = true; }
  }
  if (oldPath !== newPath) {
    for (const name of X_KEYED) {
      const map = (STATE as any)[name] as Record<string, unknown> | undefined;
      const ok = "x:" + oldPath, nk = "x:" + newPath;
      if (map && ok in map) { if (!(nk in map)) map[nk] = map[ok]; delete map[ok]; changed = true; }
    }
    // Track analysis: the cues, a beat grid set by hand and the phrase start bar (the same audio, so the same times),
    // and the Free DL record of the file
    for (const name of PATH_KEYED) {
      const map = (STATE as any)[name] as Record<string, unknown> | undefined;
      if (map && oldPath in map) { if (!(newPath in map)) map[newPath] = map[oldPath]; delete map[oldPath]; changed = true; }
    }
    if (oldPath in STATE.dur_cache) { delete STATE.dur_cache[oldPath]; changed = true; }
    if (STATE.sets && remapSets(STATE.sets, new Map([[oldPath, newPath]]))) changed = true;
    // (not for a download converted as it arrives: no earlier Undo is about it)
    if (!arriving && STATE.history && followUndos(STATE.history, new Map([[oldPath, newPath]]))) changed = true;
  }
  return changed;
}
/** A folder of the collection that moved: every remembered path under `from` is under `to` now. `files` (old
 *  absolute file path to new absolute file path) says where the files of it went when the layout under `to`
 *  differs (a configuration import matches them by name): given, a file path moves only through it and one that
 *  is not in it stays where it was; folder paths (a playlist's `dir`, `target`) always follow the join. */
export interface RootMove { from: string; to: string; files?: Map<string, string>; }
/** the file paths in the sets of a state (the bank, the slots and their alternatives, the transitions) */
function setFilePaths(sets: Record<string, SetRec>): (string | null)[] {
  const out: (string | null)[] = [];
  for (const set of Object.values(sets)) {
    out.push(...set.bank);
    for (const sl of set.slots) { out.push(sl.main, ...sl.alts); }
    for (const t of set.trans) out.push(t.a, t.b);
  }
  return out;
}
/** Every absolute file path `remapPaths` moves, as stored: the keys of the "x:" and path keyed maps, the pins in
 *  `assigned` and `match_ok`, the arrays of `rejected`, the paths in the sets. A folder is not one of them. */
export function rememberedFiles(st: AppState): string[] {
  const out = new Set<string>();
  const add = (p: unknown) => { if (typeof p === "string" && p && path.isAbsolute(p)) out.add(p); };
  for (const name of X_KEYED) for (const k of Object.keys((st as any)[name] || {})) if (k.startsWith("x:")) add(k.slice(2));
  for (const name of PATH_KEYED) for (const k of Object.keys((st as any)[name] || {})) add(k);
  for (const v of Object.values(st.assigned || {})) add(v);
  for (const v of Object.values(st.match_ok || {})) add(v);
  for (const v of Object.values(st.rejected || {})) if (Array.isArray(v)) v.forEach(add);
  if (st.sets) setFilePaths(st.sets).forEach(add);
  return [...out];
}
/** Move every path a state remembers under a root that moved (a configuration import maps a root to another
 *  folder of this computer): a folder path inside a `from` (the longest wins) becomes the same relative path
 *  under its `to`, a file path too unless the move names its `files` (RootMove). The keys of the "x:" and path
 *  keyed maps (X_KEYED, PATH_KEYED), the pins in `assigned` and `match_ok`, the arrays of `rejected`, the sets,
 *  and each playlist's `dir` and `target`. Of a record the new path has already, the old one gives way. The state
 *  is changed in place: pass a copy to keep the old one. */
export function remapPaths(st: AppState, moves: RootMove[]): void {
  const list = moves.filter((m) => m.from && m.to && path.resolve(m.from) !== path.resolve(m.to))
    .sort((a, b) => path.resolve(b.from).length - path.resolve(a.from).length);
  if (!list.length) return;
  const files = list.map((m) => m.files ? new Map([...m.files].map(([a, b]) => [path.resolve(a), b])) : null);
  const move = (p: string, file: boolean): string => {
    if (typeof p !== "string" || !p || !path.isAbsolute(p)) return p;
    for (const [i, m] of list.entries()) {
      const rel = path.relative(path.resolve(m.from), path.resolve(p));
      if (!rel) return m.to;
      if (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel))
        return file && files[i] ? (files[i]!.get(path.resolve(p)) ?? p) : path.join(m.to, rel);
    }
    return p;
  };
  const at = (p: string) => move(p, false);
  const atFile = (p: string) => move(p, true);
  const rekey = (map: Record<string, unknown> | undefined, prefix: string) => {
    if (!map) return;
    const out: [string, unknown][] = [];
    for (const [k, v] of Object.entries(map)) {
      if (!k.startsWith(prefix)) continue;
      const to = prefix + atFile(k.slice(prefix.length));
      if (to !== k) { delete map[k]; out.push([to, v]); }
    }
    for (const [k, v] of out) if (!(k in map)) map[k] = v;
  };
  for (const name of X_KEYED) rekey((st as any)[name], "x:");
  for (const name of PATH_KEYED) rekey((st as any)[name], "");
  for (const [k, v] of Object.entries(st.assigned || {})) if (v) st.assigned[k] = atFile(v);
  for (const [k, v] of Object.entries(st.match_ok || {})) if (v) st.match_ok[k] = atFile(v);
  for (const [k, v] of Object.entries(st.rejected || {})) if (Array.isArray(v)) st.rejected[k] = v.map(atFile);
  if (st.sets) {
    const to = new Map<string, string>();
    for (const p of setFilePaths(st.sets)) if (typeof p === "string" && atFile(p) !== p) to.set(p, atFile(p));
    if (to.size) remapSets(st.sets, to);
  }
  for (const lib of st.libraries || []) {
    if (lib.dir) lib.dir = at(lib.dir);
    if (lib.target) lib.target = at(lib.target);
  }
}
/** Told when roots moved to other folders (src/sync.ts moves the shared keys' local paths with them). Never throws. */
let ROOTS_MOVED_HOOK: ((moves: RootMove[]) => void) | null = null;
export function setRootsMovedHook(fn: ((moves: RootMove[]) => void) | null): void { ROOTS_MOVED_HOOK = fn; }
/** The paths of these roots changed (remapPaths ran on the state that is in place now): tell the hook. */
export function rootsMoved(moves: RootMove[]): void {
  if (!moves.length || !ROOTS_MOVED_HOOK) return;
  try { ROOTS_MOVED_HOOK(moves); } catch (e) { console.error("[roots moved]", e); }
}
/** the ids whose records these rows keep: their own and those of the old uploads they stand in for (PlTrack.was) */
const keptIds = (tracks: PlTrack[]): TrackId[] => tracks.flatMap((t) => [t.id, ...(t.was || []).map((w) => w.id)]);
const libTrackIds = (lib: Library) => new Set(keptIds(lib.playlist?.tracks || []));
/** moveRecords for a file of `lib` that changed its name (a WAV converted to AIFF); `arriving`: one on its way in */
function renameRecords(lib: Library, oldKey: string, newKey: string, arriving = false): void {
  if (moveRecords(libTrackIds(lib), oldKey, newKey, libPath(lib, oldKey), libPath(lib, newKey), arriving)) saveState();
}
/** Rule E, on every view, across the whole collection: a pin, found or edits record whose
 *  file is gone follows the one file that is that file elsewhere: first the same path with
 *  another audio extension ("X.wav" converted to "X.aif"), then the one file with the same
 *  base name in another folder of the collection (the user tidied their folders), first as
 *  written, then without its audio extension. Never a guess: with no such file or several,
 *  or one that another pin (or record) names already, nothing changes. While the file is
 *  there the record stays on it. Nothing follows anything while a root is away. */
function followRenamed(files: LocalFile[], byPath: Map<string, LocalFile>): void {
  const pathStem = new Map<string, LocalFile[]>();   // the path without its extension (same folder)
  const byBase = new Map<string, LocalFile[]>();     // the base name, case and Unicode folded
  const byBaseStem = new Map<string, LocalFile[]>(); // the base name without its extension
  const put = (m: Map<string, LocalFile[]>, k: string, f: LocalFile) => m.set(k, [...(m.get(k) || []), f]);
  for (const f of files) {
    put(pathStem, stemKey(f.path), f);
    put(byBase, f.base.normalize("NFC").toLowerCase(), f);
    put(byBaseStem, stemKey(f.base), f);
  }
  const follow = (p: string, taken: (f: LocalFile) => boolean): LocalFile | null => {
    for (const m of [pathStem.get(stemKey(p)), byBase.get(path.basename(p).normalize("NFC").toLowerCase()), byBaseStem.get(stemKey(path.basename(p)))]) {
      const c = (m || []).filter((f) => !taken(f));
      if (c.length === 1) return c[0];
    }
    return null;
  };
  let changed = false;
  const pinned = new Set(Object.values(STATE.assigned).filter(Boolean));
  for (const [tid, fname] of Object.entries(STATE.assigned)) {
    if (!fname || !path.isAbsolute(fname) || byPath.has(fname)) continue;
    const c = follow(fname, (f) => pinned.has(f.name));
    if (!c) continue;
    pinned.add(c.name);
    STATE.assigned[tid] = c.name;
    changed = true;
  }
  for (const map of [STATE.found, STATE.edits, ...(STATE.sc_look ? [STATE.sc_look] : [])] as Record<string, unknown>[]) {
    for (const k of Object.keys(map)) {
      if (!k.startsWith("x:")) continue;
      const p = k.slice(2);
      if (byPath.has(p) || !rootOf(p)) continue;
      const c = follow(p, (f) => ("x:" + f.path) in map);
      if (!c) continue;
      map["x:" + c.path] = map[k];
      delete map[k];
      changed = true;
    }
  }
  // a Free DL record of a collection file (not one of the downloads folder: inboxMatcher's)
  const o = STATE.dl_origin || {}, idir = inboxDir();
  for (const k of Object.keys(o)) {
    if (byPath.has(k) || !rootOf(k) || sameDir(path.dirname(k), idir)) continue;
    const c = follow(k, (f) => f.path in o);
    if (!c) continue;
    o[c.path] = o[k];
    delete o[k];
    changed = true;
  }
  if (changed) saveState();
}

/** A library imported before its music was copied here (files_pending): pins whose file isn't
 *  in the scan are moved to a file that turned up under another spelling (matchKeys). The
 *  wait ends only when the user says the copy is complete (files_ready): every pinned file
 *  being there says nothing about the files still on their way, whose arrival times would be
 *  dropped (and then come back as NEW FILE). */
function filesPending(lib: Library, files: LocalFile[], fmap: Map<string, LocalFile>, trackIds: Set<TrackId>): void {
  const pins = Object.entries(STATE.assigned).filter(([k, f]) => f && trackIds.has(k));
  const waiting = pins.filter(([, f]) => !fmap.has(f));
  if (waiting.length && files.length) {
    const taken = new Set(pins.map(([, f]) => f));
    const m = matchKeys(waiting.map(([, f]) => f), files.map((f) => f.name).filter((n) => !taken.has(n)));
    let moved = false;
    for (const [k, f] of waiting) { const to = m.map.get(f); if (to) { STATE.assigned[k] = to.to; moved = true; } }
    if (moved) saveState();
  }
}

/** Find files again after they were copied to another computer or folder: each wanted key
 *  ("/"-separated, relative) is matched to one of `onDisk` by its exact key, then with
 *  Unicode composition and case folded (NFD from macOS, a case-changing copy), then by a file
 *  name that is unique on both sides, then by that name without its audio extension (a file
 *  converted to another format). One file takes at most one key: two keys that would land
 *  on the same file, or a name found twice, count as not found (`ambiguous`). */
export type MatchHow = "exact" | "folded" | "base" | "stem";
export function matchKeys(wanted: string[], onDisk: string[]): { map: Map<string, { to: string; how: MatchHow }>; ambiguous: number } {
  const map = new Map<string, { to: string; how: MatchHow }>();
  const want = [...new Set(wanted)];
  const disk = new Set(onDisk), taken = new Set<string>();
  for (const w of want) if (disk.has(w)) { map.set(w, { to: w, how: "exact" }); taken.add(w); }
  const fold = (s: string) => s.normalize("NFC").toLowerCase();
  const base = (s: string) => fold(s.slice(s.lastIndexOf("/") + 1));
  // last: the file name without its audio extension (rule E: "X.wav" was converted to "X.aif")
  const stem = (s: string) => stemKey(base(s));
  let ambiguous = 0;
  for (const [fn, how] of [[fold, "folded"], [base, "base"], [stem, "stem"]] as const) {
    const byDisk = new Map<string, string[]>(), byWant = new Map<string, string[]>();
    for (const d of onDisk) if (!taken.has(d)) { const k = fn(d); byDisk.set(k, [...(byDisk.get(k) || []), d]); }
    for (const w of want) if (!map.has(w)) { const k = fn(w); byWant.set(k, [...(byWant.get(k) || []), w]); }
    ambiguous = 0;
    for (const [k, ws] of byWant) {
      const ds = byDisk.get(k) || [];
      if (ws.length === 1 && ds.length === 1) { map.set(ws[0], { to: ds[0], how }); taken.add(ds[0]); }
      else if (ds.length) ambiguous += ws.length;
    }
  }
  return { map, ambiguous };
}

/** The audio files under a folder as relative "/" keys, from the directory listing alone
 *  (no probe, no stat of the files, nothing cached): what scanFolder would list, at any depth
 *  with `recursive`. Reading the names downloads nothing from an online-only cloud folder. */
export function listAudioKeys(d: string, recursive: boolean, cap = 200000): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= cap) return;
      const f = e.name;
      if (f.startsWith(".")) continue;
      if (e.isDirectory()) { if (recursive) walk(path.join(dir, f), rel + f + "/"); continue; }
      if (!e.isFile() || !AUDIO_EXT.includes(path.extname(f).toLowerCase()) || /\.tmp\.[^.]+$/i.test(f)) continue;
      out.push(rel + f);
    }
  };
  walk(d, "");
  return out;
}

/** listAudioKeys without blocking: one directory read at a time (the sync engine lists the music
 *  folders with it before a merge, src/sync.ts) */
export async function listAudioKeysAsync(d: string, recursive: boolean, cap = 200000): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, rel: string): Promise<void> => {
    let entries: fs.Dirent[];
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (out.length >= cap) return;
      const f = e.name;
      if (f.startsWith(".")) continue;
      if (e.isDirectory()) { if (recursive) await walk(path.join(dir, f), rel + f + "/"); continue; }
      if (!e.isFile() || !AUDIO_EXT.includes(path.extname(f).toLowerCase()) || /\.tmp\.[^.]+$/i.test(f)) continue;
      out.push(rel + f);
    }
  };
  await walk(d, "");
  return out;
}

/** Which file goes with which track: the pins (`manual`: track id -> file key, "" = no file)
 *  first, then every other file to the playlist track its name and length are closest to
 *  (sim), never to a track the user said it is not (`rejected`). matched: track id -> [file key,
 *  score] (score -1: a pin); fileHit: the files that went to a track (the rest are extras);
 *  doubt: the auto-matched tracks worth a look (see MATCH_DOUBT). `names`: what each track is
 *  compared with (trackMatchNames, built here when not given); `origin`:
 *  file key -> the track whose own Free DL brought that file (dlBound), which never asks about
 *  the length for that track; `current`: track id -> the file it is matched to now (the last
 *  run), which two files of one recording keep (betterFile). Pure: the folder change's preview uses it too. */
function matchFiles(files: LocalFile[], tracks: PlTrack[], manual: Map<TrackId, string>, rejected: Map<TrackId, Set<string>> = new Map(),
                    names: Map<TrackId, string[]> = new Map(), origin: Map<string, TrackId> = new Map(),
                    current: Map<TrackId, string> = new Map()): MatchResult {
  const manualFiles = new Set([...manual.values()].filter(Boolean));
  const fmap = new Set(files.map((f) => f.name));
  const matched = new Map<TrackId, [string, number]>(); // score -1 = manual
  const fileHit = new Set<string>();
  const close = new Map<TrackId, string>();   // another file ("f:" + key) or another track ("t:" + id) scored nearly as high
  const fdur = new Map<string, number>();
  const nameS = new Map<TrackId, number>();   // the name part of a match's score (before the length bonus)
  const byName = new Map(files.map((f) => [f.name, f]));
  const tById = new Map(tracks.map((t) => [t.id, t]));
  // A file and a track with no normalised word in common can never reach the 0.6 bar (MATCH_MIN)
  // (without the Jaccard part the most a pair can score is 0.4 + 0.15), so each file is
  // only scored against the tracks it shares a word with. The collection can hold tens
  // of thousands of files; comparing each with every track would not scale.
  const byToken = new Map<string, number[]>();
  const tn = names.size ? names : trackMatchNames(tracks);
  // every name is normalised once here, not once for each pair it is compared in
  const cands: MatchName[][] = tracks.map((t) => (tn.get(t.id) || trackMatchNames([t]).get(t.id)!).map(matchName));
  tracks.forEach((_, i) => {
    for (const w of new Set(cands[i].flatMap((n) => [...n.words]))) byToken.set(w, [...(byToken.get(w) || []), i]);
  });
  for (const f of files) {
    if (manualFiles.has(f.name)) { fileHit.add(f.name); continue; }
    const own = matchName(f.base);
    const cand = new Set<number>();
    for (const w of own.words) for (const i of byToken.get(w) || []) cand.add(i);
    let best: PlTrack | null = null, bestS = 0, bestN = 0, second = 0, secondT: PlTrack | null = null;
    for (const i of cand) {
      const t = tracks[i];
      if (manual.has(t.id)) continue; // manually decided, don't steal / re-fill
      if (rejected.get(t.id)?.has(f.name)) continue; // "Not this file"
      const bonus = durBonus(f.dur, t.dur);
      const n = matchNamePart(own, cands[i], bonus);
      const s = n + bonus;
      if (s > bestS) { second = bestS; secondT = best; best = t; bestS = s; bestN = n; } else if (s > second) { second = s; secondT = t; }
    }
    if (best && bestS >= MATCH_MIN) {
      const prev = matched.get(best.id);
      const prevF = prev ? byName.get(prev[0]) : undefined;
      // the same recording twice (a WAV and its AIFF copy, a copy in another folder, or two files
      // whose names are both exactly this track's and whose lengths agree within 1 s, as a WAV
      // and the AIFF made of it under another name): no doubt, the track gets the better file
      // (the AIFF is preferred only for such a renamed pair: a WAV and its AIFF of one name keep the
      // order they always had, so no existing match changes its file)
      const same = !!prevF && sameRecording(prevF, f);
      const exactTwice = !same && bestN >= 0.999 && (nameS.get(best.id) || 0) >= 0.999 && !!prevF && Math.abs(prevF.dur - f.dur) <= 1;
      if (prev && prevF && (same || exactTwice)) {
        const keep = betterFile(prevF, f, current.get(best.id), exactTwice && !!STATE.settings?.aiff_auto);
        matched.set(best.id, [keep.name, Math.round(Math.max(bestS, prev[1]) * 100) / 100]);
        nameS.set(best.id, Math.max(bestN, nameS.get(best.id) || 0));
        fdur.set(keep.name, keep.dur);
      } else if (!prev || bestS > prev[1]) {
        // the file this one beats was nearly as good: either may be the right one
        if (prev && bestS - prev[1] < MATCH_DOUBT.close) close.set(best.id, "f:" + prev[0]); else if (prev) close.delete(best.id);
        matched.set(best.id, [f.name, Math.round(bestS * 100) / 100]);
        nameS.set(best.id, bestN);
        // another track fits this file nearly as well
        if (second >= MATCH_MIN && bestS - second < MATCH_DOUBT.close && secondT) close.set(best.id, "t:" + secondT.id);
        fdur.set(f.name, f.dur);
      } else if (prev[1] - bestS < MATCH_DOUBT.close) close.set(best.id, "f:" + f.name);
      fileHit.add(f.name);
    }
  }
  for (const [tid, fname] of manual)
    if (fname && fmap.has(fname)) matched.set(tid, [fname, -1]); // a pin into a folder that's away stays, without a file
  const doubt = new Map<TrackId, MatchDoubt>();
  for (const [tid, [fname, s]] of matched) {
    if (s < 0) continue;
    const t = tById.get(tid), fd = fdur.get(fname) || 0;
    const dd = t && t.dur && fd ? Math.round(fd - t.dur) : 0;
    const c = close.get(tid);
    // the reason the Check file dialog gives: a near tie first (the strongest hint), then the length, then the name
    if (c && c.startsWith("f:")) doubt.set(tid, { why: "file", other: c.slice(2) });
    else if (c) { const o = tById.get(c.slice(2)); doubt.set(tid, { why: "track", other: o ? `${o.user} - ${o.title}` : "" }); }
    // the length: never for a file the track's own Free DL brought; a name that is the track's
    // exactly (after norm) may be off by up to `durExact` (an extended or radio cut of the same name)
    else if (origin.get(fname) !== tid && Math.abs(dd) > ((nameS.get(tid) || 0) >= 0.999 ? MATCH_DOUBT.durExact : MATCH_DOUBT.dur))
      doubt.set(tid, { why: dd > 0 ? "longer" : "shorter", secs: Math.abs(dd) });
    else if (s < MATCH_DOUBT.score) doubt.set(tid, { why: "name" });
  }
  return { matched, fileHit, doubt };
}
/** why an auto-match asks for a look: another file or another track nearly as close (`other`
 *  names it), the file `secs` longer or shorter than the track, or a name only partly alike */
interface MatchDoubt { why: "file" | "track" | "longer" | "shorter" | "name"; other?: string; secs?: number; }
interface MatchResult { matched: Map<TrackId, [string, number]>; fileHit: Set<string>; doubt: Map<TrackId, MatchDoubt>; }
/** two files of one recording: the same name apart from the format (stemKey of the file name),
 *  or the same name as the matcher reads it (norm) and the same length within 2 s */
function sameRecording(a: LocalFile, b: LocalFile): boolean {
  if (stemKey(a.base) === stemKey(b.base)) return Math.abs(a.dur - b.dur) <= 2 || !a.dur || !b.dur;
  return !!norm(a.base) && norm(a.base) === norm(b.base) && Math.abs(a.dur - b.dur) <= 2;
}
/** of two files of one recording, the one for the track: lossless over lossy, a WAV or AIFF over
 *  FLAC and ALAC (what every player reads), then the higher resolution. A tie keeps the file the
 *  track is matched to now (`cur`: a match does not flip between equal files), else the AIFF when
 *  "AIFF instead of WAV" is on (`aiffFirst`), else the first */
function betterFile(a: LocalFile, b: LocalFile, cur?: string, aiffFirst = false): LocalFile {
  const rank = (f: LocalFile) => LOSSY.test(f.fmt[0]) ? 0 : f.fmt[0].startsWith("pcm") ? 2 : 1;
  const res = (f: LocalFile) => (f.fmt[1] || 0) * (f.fmt[2] || 0);
  if (rank(a) !== rank(b)) return rank(b) > rank(a) ? b : a;
  if (res(a) !== res(b)) return res(b) > res(a) ? b : a;
  if (cur === a.name || cur === b.name) return cur === b.name ? b : a;
  const aif = (f: LocalFile) => /\.aiff?$/i.test(f.path);
  if (aiffFirst && aif(a) !== aif(b)) return aif(b) ? b : a;
  return a;
}

/** a copy's mark at the end of a file name: " (2)", " copy", "-copy 3" (a year such as "(2024)" is not one) */
const COPY_MARK = /(\s\(\d{1,2}\)|[\s_-]+copy(\s*\d+)?)$/i;

// ---------------- duplicates: the same audio, whatever the name, tags or format ----------------
// A file's fingerprint: three 15 s windows (at 25, 50 and 75 % of it), each as the loudness of three
// bands (bass, middle, top) over 100 ms every 50 ms (overlapping, so a lossy file's few ms of encoder
// delay barely count). Two files of one length (within 1 s) whose windows line up within 2 s with a
// correlation of FP_SAME or more are copies of one recording. Measured on a real collection of 538
// files: copies under other names and tags 0.998-1, a 128 kbps MP3 of an AIFF 0.85-0.93, the closest
// two different tracks 0.47.
const FP_SR = 16000, FP_FRAME = FP_SR / 20, FP_WIN = 15, FP_LAG = 40, FP_SAME = 0.75;
type Fingerprint = Uint8Array[][];   // [window][band] -> one byte per 50 ms frame
const FP = new Map<string, { size: number; mtime: number; fp: Fingerprint }>();
let FP_LOADED = false, FP_SAVE: ReturnType<typeof setTimeout> | null = null;
const fpFile = () => path.join(DATA_DIR, "fingerprints.json");
function fpLoad(): void {
  if (FP_LOADED) return;
  FP_LOADED = true;
  try {
    const j = JSON.parse(fs.readFileSync(fpFile(), "utf8"));
    for (const [p, v] of Object.entries<any>(j))
      FP.set(p, { size: v.size, mtime: v.mtime, fp: v.fp.map((w: string[]) => w.map((b) => new Uint8Array(Buffer.from(b, "base64")))) });
  } catch { /* none yet */ }
}
function fpSaveSoon(): void {
  if (FP_SAVE) return;
  FP_SAVE = setTimeout(() => {
    FP_SAVE = null;
    const j: Record<string, any> = {};
    for (const [p, v] of FP) j[p] = { size: v.size, mtime: v.mtime, fp: v.fp.map((w) => w.map((b) => Buffer.from(b).toString("base64"))) };
    try { fs.writeFileSync(fpFile(), JSON.stringify(j)); } catch { /* computed again next time */ }
  }, 2000);
  FP_SAVE.unref?.();
}
/** the fingerprint kept for a file as it is now (same size and mtime), else null */
function fpOf(p: string): Fingerprint | null {
  fpLoad();
  const c = FP.get(p);
  if (!c) return null;
  try { const st = fs.statSync(p); if (st.size === c.size && Math.floor(st.mtimeMs) === c.mtime) return c.fp; } catch { /* gone */ }
  return null;
}
/** ffmpeg's raw output (the decoded PCM); `onChild` gets the process (to stop it) */
export function runRaw(args: string[], timeoutMs: number, onChild?: (child: ChildProcess) => void): Promise<Buffer> {
  return new Promise((resolve) => {
    const child = execFile(FFMPEG, args, { timeout: timeoutMs, maxBuffer: 160 * 1024 * 1024, encoding: "buffer" }, (_e, out) => {
      CHILDREN.delete(child);
      resolve(Buffer.isBuffer(out) ? out : Buffer.alloc(0));
    });
    CHILDREN.add(child);
    onChild?.(child);
  });
}
// A run that changes files holds them (fileLease): the background reads stop at once and start none of
// them until it lets go. ffmpeg opens a file without letting others delete it, and Windows then refuses
// to rename, replace or delete that file (EBUSY) while it is being read.
const readKey = (p: string) => path.resolve(p).normalize("NFC");
/** path -> how many runs hold it now */
const HELD = new Map<string, number>();
/** path -> the background reads of it running now (the duplicate fingerprints, the waveform, the grid, the
 *  Set builder's loudness): stop them, and `done` once each has ended */
const READING = new Map<string, Set<{ stop: () => void; done: Promise<unknown> }>>();
/** path -> who waits for the last run to let go of it (readWhenFree) */
const FREED = new Map<string, (() => void)[]>();
const isHeld = (p: string) => HELD.has(readKey(p));
/** Hold these files from the background reads: the ones reading them now are stopped and have ended
 *  when this answers. Answers the release (once is enough; again does nothing). */
async function holdFiles(paths: string[]): Promise<() => void> {
  const keys = [...new Set(paths.map(readKey))];
  for (const k of keys) HELD.set(k, (HELD.get(k) || 0) + 1);
  const busy = keys.flatMap((k) => [...(READING.get(k) || [])]);
  for (const r of busy) r.stop();
  await Promise.all(busy.map((r) => r.done));
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    for (const k of keys) {
      const n = (HELD.get(k) || 1) - 1;
      if (n > 0) { HELD.set(k, n); continue; }
      HELD.delete(k);
      const waiting = FREED.get(k) || [];
      FREED.delete(k);
      for (const go of waiting) go();
    }
  };
}
/** ffmpeg's raw output of a background read of `p`, which a run holding `p` stops; null when held (now or meanwhile) */
async function readUnheld(p: string, args: string[], timeoutMs: number): Promise<Buffer | null> {
  if (isHeld(p)) return null;
  const k = readKey(p);
  let child: ChildProcess | null = null;
  const done = runRaw(args, timeoutMs, (c) => { child = c; });
  const mine = { stop: () => { try { child?.kill(); } catch { /* gone */ } }, done };
  const set = READING.get(k) || READING.set(k, new Set()).get(k)!;
  set.add(mine);
  try { const raw = await done; return isHeld(p) ? null : raw; }
  finally { set.delete(mine); if (!set.size && READING.get(k) === set) READING.delete(k); }
}
/** ffmpeg's raw output of a read of `p` that someone is waiting for (the waveform, the grid, the loudness):
 *  while a run holds `p` it waits, and a read a run stopped starts again once it has let go, of the file as it
 *  is then. Answers it with the file's size and mtime from just before the read. */
export async function readWhenFree(p: string, args: string[], timeoutMs: number): Promise<{ raw: Buffer; size: number; mtime: number }> {
  for (;;) {
    if (isHeld(p)) { await new Promise<void>((go) => { const k = readKey(p); FREED.set(k, [...(FREED.get(k) || []), go]); }); continue; }
    const st = fs.statSync(p);
    const raw = await readUnheld(p, args, timeoutMs);
    if (raw) return { raw, size: st.size, mtime: Math.floor(st.mtimeMs) };
  }
}
async function fingerprintFile(p: string, dur: number): Promise<void> {
  const st = fs.statSync(p);
  const fp = await soundPrint(p, dur);
  if (!fp) return;   // held by a run that changes it: made again once it is shown
  FP.set(p, { size: st.size, mtime: Math.floor(st.mtimeMs), fp });
  fpSaveSoon();
}
/** the fingerprint of a file's sound, computed now; null when a run holds the file (holdFiles) */
async function soundPrint(p: string, dur: number): Promise<Fingerprint | null> {
  const lp = (x: Float32Array, fc: number) => {
    const a = 1 - Math.exp(-2 * Math.PI * fc / FP_SR), y = new Float32Array(x.length);
    let v = 0;
    for (let i = 0; i < x.length; i++) { v += a * (x[i] - v); y[i] = v; }
    return y;
  };
  const fp: Fingerprint = [];
  for (const at of [0.25, 0.5, 0.75].map((x) => Math.max(0, dur * x - FP_WIN / 2))) {
    const raw = await readUnheld(p, ["-v", "error", "-nostdin", "-ss", at.toFixed(2), "-t", String(FP_WIN), "-i", p, "-map", "0:a:0",
      "-ac", "1", "-ar", String(FP_SR), "-f", "s16le", "-"], 60000);
    if (!raw) return null;
    const n0 = Math.floor(raw.length / 2), x = new Float32Array(n0);
    for (let i = 0; i < n0; i++) x[i] = raw.readInt16LE(i * 2);
    const low = lp(lp(x, 150), 150), l300 = lp(x, 300), l2k = lp(x, 2000), l3k = lp(x, 3000);
    const n = Math.max(0, Math.floor(n0 / FP_FRAME) - 1), bands = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)];
    for (let k = 0; k < n; k++) {
      let eL = 0, eM = 0, eH = 0;
      for (let j = k * FP_FRAME; j < (k + 2) * FP_FRAME; j++) {   // 100 ms, every 50 ms
        const m = l2k[j] - l300[j], h = x[j] - l3k[j];
        eL += low[j] * low[j]; eM += m * m; eH += h * h;
      }
      [eL, eM, eH].forEach((e, ch) => { bands[ch][k] = Math.min(255, Math.round(25 * Math.log10(1 + e / FP_FRAME))); });
    }
    fp.push(bands);
  }
  return fp;
}
function fpCorr(a: Uint8Array, b: Uint8Array, lag: number): number {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < a.length; i++) {
    const j = i + lag;
    if (j < 0 || j >= b.length) continue;
    const x = a[i], y = b[j];
    n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y;
  }
  if (n < 50) return 0;
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return va <= 1e-9 || vb <= 1e-9 ? 0 : (sab - sa * sb / n) / Math.sqrt(va * vb);
}
// Is a backup surely of the recording a file is (a rename takes it along then)? Unlike a duplicate's
// fingerprint, which looks at parts of a file, this compares all of it, the whole band: the backup is
// decoded as a conversion to the file's sample rate would make it, to 16 bit, and in every quarter of a
// second the two may differ by SOUND_SAME (rms, in steps of 16 bit: -84 dB) at most. A conversion of
// DJ HQ's (bits, sample rate, format) comes out the same within one step; another mix, an intro, a gap
// or a quiet addition anywhere doesn't.
const SOUND_SAME = 2;
/** a file's sound read by one ffmpeg: `parts` (16 bit, in parts of `size` bytes, the last one shorter) throws
 *  when the file can't be decoded to its end; `stop` kills the process, whatever `parts` is waiting for, and
 *  answers once it has ended (ffmpeg's open file can't be renamed on Windows) */
interface SoundRead { parts: AsyncGenerator<Buffer>; stop: () => Promise<void> }
function soundRead(child: ChildProcess, size: number): SoundRead {
  CHILDREN.add(child);
  const ended = new Promise<number | null>((resolve) => { child.once("error", () => resolve(null)); child.once("close", resolve); });
  async function* parts() {
    let left: Buffer = Buffer.alloc(0);
    for await (const chunk of child.stdout!) {
      left = Buffer.concat([left, chunk]);
      for (; left.length >= size; left = left.subarray(size)) yield left.subarray(0, size);
    }
    if (await ended !== 0) throw new Error("not decoded to its end");
    if (left.length) yield left;
  }
  // (the process's `close` also waits for its output to be read: a part nobody reads any more is dropped)
  const stop = async () => { try { child.kill(); } catch { /* gone */ } child.stdout?.destroy(); await ended; CHILDREN.delete(child); };
  return { parts: parts(), stop };
}
/** a file's sound at the sample rate `sr` (its own channels), read as `soundRead` does */
function soundParts(p: string, sr: number, size: number): SoundRead {
  return soundRead(spawn(FFMPEG, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-ar", String(sr), "-f", "s16le", "-"],
    { stdio: ["ignore", "pipe", "ignore"], timeout: 600000, windowsHide: true }), size);
}
/** do two reads (of `secs[i]` seconds, `second` bytes a second) carry the same sound, by all of it? Both
 *  processes have ended when this answers, also when one failed while the other was waiting for its next
 *  part (a pending `next()` would hold a `return()` of its generator back): they are killed directly. */
async function soundsAlike(reads: [SoundRead, SoundRead], secs: [number, number], second: number): Promise<boolean> {
  const len = [0, 0];
  try {
    for (;;) {
      const [c, d] = (await Promise.all(reads.map((g) => g.parts.next()))).map((r, i) => { const v: Buffer = r.value || Buffer.alloc(0); len[i] += v.length; return v; });
      const n = Math.max(c.length, d.length) >> 1, at = (s: Buffer, i: number) => 2 * i + 1 < s.length ? s.readInt16LE(2 * i) : 0;
      if (!n) break;
      let diff = 0;
      for (let i = 0; i < n; i++) { const e = at(c, i) - at(d, i); diff += e * e; }
      if (diff > SOUND_SAME * SOUND_SAME * n) return false;
    }
    // all of it, and one length (within 20 ms)
    return Math.abs(len[0] - len[1]) <= second / 50 && len[0] / second >= secs[0] - 0.1 && len[1] / second >= secs[1] - 0.1;
  } catch { return false; }
  finally { await Promise.all(reads.map((g) => g.stop())); }   // both reads have ended
}
/** is `b` (a backup) surely the recording `p` is, by the whole sound of both? false as well when that
 *  can't be told (unreadable, cut off) */
async function soundsLike(b: string, p: string): Promise<boolean> {
  try {
    const x = await probeAudio(b), y = await probeAudio(p);
    if (!x?.dur || !y?.dur || !y.sr || !y.ch || x.ch !== y.ch) return false;
    const size = Math.ceil(y.sr / 4) * y.ch * 2;
    return await soundsAlike([soundParts(b, y.sr, size), soundParts(p, y.sr, size)], [x.dur, y.dur], y.sr * y.ch * 2);
  } catch { return false; }
}
// Is a duplicate surely a copy of a file that stays, from its first sound to its last? Asked before "Delete
// unmatched copies" deletes one, as a fingerprint looks at three parts only. Both are decoded whole at a low rate,
// lined up (an encoder may shift the sound a little) and compared half a second at a time: what a re-encoding
// leaves is far below the sound itself; another intro, a cut or an added voice is not.
const COPY_SR = 11025, COPY_WIN = COPY_SR >> 1, COPY_LAG = Math.round(COPY_SR / 10);
/** the most two half seconds may differ, as a part of the sound's energy: between two lossless files, and with a lossy one */
const COPY_REST = { lossless: 1e-4, lossy: 0.02 };
/** under this mean square (16 bit) a half second is silence */
const COPY_SILENCE = 24 * 24;
/** a file's whole sound, two channels at COPY_SR; throws when it can't be decoded to its end */
async function wholeSound(p: string): Promise<Int16Array> {
  const read = soundRead(spawn(FFMPEG, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-ac", "2", "-ar", String(COPY_SR), "-f", "s16le", "-"],
    { stdio: ["ignore", "pipe", "ignore"], timeout: 600000, windowsHide: true }), 1 << 20);
  try {
    const got: Buffer[] = [];
    for await (const part of read.parts) got.push(Buffer.from(part));
    const all = Buffer.concat(got);
    return new Int16Array(all.buffer.slice(all.byteOffset, all.byteOffset + (all.length & ~1)));
  } finally { await read.stop(); }
}
function sameSound(a: Int16Array, b: Int16Array, rest: number): boolean {
  const na = a.length >> 1, nb = b.length >> 1;
  if (!na || !nb || Math.abs(na - nb) > COPY_SR) return false;
  // where the second sound lies against the first: found on the loudest second of the first
  let from = 0, loudest = -1;
  for (let at = 0; at < na; at += COPY_WIN) {
    let e = 0;
    for (let i = 2 * at; i < Math.min(a.length, 2 * (at + COPY_SR)); i++) e += a[i] * a[i];
    if (e > loudest) { loudest = e; from = at; }
  }
  let lag = 0, least = Infinity;
  for (let l = -COPY_LAG; l <= COPY_LAG; l++) {
    let e = 0;
    for (let i = 2 * from, end = Math.min(a.length, 2 * (from + COPY_SR)); i < end && e < least; i++) { const d = a[i] - (b[i + 2 * l] || 0); e += d * d; }
    if (e < least || (e === least && Math.abs(l) < Math.abs(lag))) { least = e; lag = l; }
  }
  // then all of both, what only one of them has too
  const start = Math.min(0, -lag), end = Math.max(na, nb - lag);
  for (let at = start; at < end; at += COPY_WIN) {
    let sound = 0, diff = 0;
    const stop = Math.min(end, at + COPY_WIN);
    for (let i = 2 * at; i < 2 * stop; i++) {
      const x = a[i] || 0, d = x - (b[i + 2 * lag] || 0);
      sound += x * x; diff += d * d;
    }
    if (diff > Math.max(rest * sound, COPY_SILENCE * 2 * (stop - at))) return false;
  }
  return true;
}
/** how alike two fingerprints are: per window the best alignment (within 2 s) of the bands' mean correlation; the worst window counts */
function fpSimilarity(A: Fingerprint, B: Fingerprint): number {
  let worst = 1;
  for (let w = 0; w < 3; w++) {
    let best = -1;
    for (let lag = -FP_LAG; lag <= FP_LAG; lag++)
      best = Math.max(best, (fpCorr(A[w][0], B[w][0], lag) + fpCorr(A[w][1], B[w][1], lag) + fpCorr(A[w][2], B[w][2], lag)) / 3);
    worst = Math.min(worst, best);
  }
  return worst;
}
const FP_PAIRS = new Map<string, number>();   // "a|size|mtime b|size|mtime" -> similarity
/** Fingerprint the files that need one, a few at a time, while the collection is shown (DUP_JOB counts them). */
export const DUP_JOB = { running: false, done: 0, total: 0 };
function fpQueue(todo: LocalFile[]): void {
  if (DUP_JOB.running || !todo.length) return;
  Object.assign(DUP_JOB, { running: true, done: 0, total: todo.length });
  const list = [...todo];
  const worker = async () => {
    for (let f = list.shift(); f; f = list.shift()) {
      if (!isHeld(f.path)) try { await fingerprintFile(f.path, f.dur); } catch { /* unreadable: left out */ }
      DUP_JOB.done++;
    }
  };
  Promise.all([worker(), worker(), worker()]).finally(() => { DUP_JOB.running = false; });
}
/** Copies of one recording in the collection, by their audio alone: files of one length (within 1 s)
 *  with matching fingerprints. File name -> its group's number, for the files that have a copy; and
 *  how many files still wait for a fingerprint (they are being made in the background). */
function dupGroups(files: LocalFile[]): { groups: Map<string, number>; pending: number } {
  const order = files.map((_, i) => i).filter((i) => files[i].dur > 20).sort((a, b) => files[a].dur - files[b].dur);
  const pairs: [number, number][] = [];
  for (let x = 0; x < order.length; x++)
    for (let y = x + 1; y < order.length && files[order[y]].dur - files[order[x]].dur <= 1; y++) pairs.push([order[x], order[y]]);
  const need = new Set<number>();
  // a file only in the cloud is never read for one (that would download it): compared once it is here
  for (const [a, b] of pairs) { if (!fpOf(files[a].path) && !isOnline(files[a])) need.add(a); if (!fpOf(files[b].path) && !isOnline(files[b])) need.add(b); }
  if (need.size) fpQueue([...need].map((i) => files[i]));
  const parent = files.map((_, i) => i);
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (const [a, b] of pairs) {
    const A = fpOf(files[a].path), B = fpOf(files[b].path);
    if (!A || !B) continue;
    const ca = FP.get(files[a].path)!, cb = FP.get(files[b].path)!;
    const key = `${files[a].path}|${ca.size}|${ca.mtime} ${files[b].path}|${cb.size}|${cb.mtime}`;
    let sim = FP_PAIRS.get(key);
    if (sim === undefined) { sim = fpSimilarity(A, B); FP_PAIRS.set(key, sim); }
    if (sim >= FP_SAME) { const x = find(a), y = find(b); if (x !== y) parent[y] = x; }
  }
  const size = new Map<number, number>();
  files.forEach((_, i) => size.set(find(i), (size.get(find(i)) || 0) + 1));
  const groups = new Map<string, number>(), num = new Map<number, number>();
  files.forEach((f, i) => {
    const r = find(i);
    if ((size.get(r) || 0) < 2) return;
    if (!num.has(r)) num.set(r, num.size + 1);
    groups.set(f.name, num.get(r)!);
  });
  return { groups, pending: need.size };
}

/** When an auto-match asks for a look ("Check file"): its score is under `score`, the file is
 *  more than `dur` seconds off the track (`durExact` when the name is the track's exactly, after
 *  norm; never for a file the track's own Free DL brought), or a second file or track came within `close`. */
const MATCH_DOUBT = { score: 0.85, dur: 10, durExact: 60, close: 0.05 };

/** The names a file is compared with for each track: its SoundCloud title, the uploader + title
 *  (the uploader is often the artist) and the artist - title the row shows (libraryNames with the
 *  user's Check names edit, shownName): a track uploaded by a label or a repost channel is found
 *  by the artist's name too. Built once per match run. */
function trackMatchNames(tracks: PlTrack[]): Map<TrackId, string[]> {
  const shown = libraryNames(tracks);
  return new Map(tracks.map((t) => {
    const { artist, title } = shownName(shown.get(t.id)!, STATE.edits[String(t.id)]);
    const own = sourceOfId(t.id) === "youtube" ? ytTitle(t.title) : t.title;   // a YouTube upload's marks ("(Official Video)") are no part of the name
    return [t.id, [...new Set([own, `${t.user} ${own}`, artist ? `${artist} - ${title}` : title].filter(Boolean))]];
  }));
}
/** The gone rows (PlTrack.gone) whose recording the same playlist lists again, as after a new upload: a live row
 *  with the length within 3 s (both known) and the same uploader and title, or the same artist and title as the
 *  rows show them (looseEq; the bare title is not enough). Gone track id -> those live ids. */
function goneDoubles(tracks: PlTrack[]): Map<TrackId, TrackId[]> {
  const out = new Map<TrackId, TrackId[]>();
  const old = tracks.filter((t) => t.gone !== undefined && t.dur > 0);
  if (!old.length) return out;
  const names = libraryNames(tracks);
  const shown = (t: PlTrack) => shownName(names.get(t.id)!, STATE.edits[String(t.id)]);
  // two names, who and what: each part apart, so titles norm() cannot read never pass for equal behind one uploader
  const same = (who: string, what: string, who2: string, what2: string) => !!who && !!who2 && looseEq(who, who2) && looseEq(what, what2);
  for (const g of old) {
    const was = shown(g);
    const ids = tracks.filter((t) => {
      if (t.gone !== undefined || !(t.dur > 0) || Math.abs(t.dur - g.dur) > 3) return false;
      if (same(g.user, g.title, t.user, t.title)) return true;
      const is = shown(t);
      return same(was.artist, was.title, is.artist, is.title);
    }).map((t) => t.id);
    if (ids.length) out.set(g.id, ids);
  }
  return out;
}
/** The rows with the old uploads each stands in for (PlTrack.was): those it remembers (also in `prev`, the snapshot a
 *  read replaces) and the gone rows it doubles in either (goneDoubles), with what those stood in for. So the link
 *  outlives the old row (Forget this track) and a later change of the new title. An old track listed alive again is
 *  its own. The rows given are not changed. */
function withFormer(tracks: PlTrack[], prev: PlTrack[] = []): PlTrack[] {
  const was = new Map<TrackId, Map<TrackId, Former>>();
  const add = (id: TrackId, f: Former) => {
    const m = was.get(id) || new Map<TrackId, Former>();
    was.set(id, m.set(f.id, m.get(f.id)?.free ? { ...f, free: true } : f));
  };
  for (const list of [prev, tracks]) for (const t of list) for (const f of t.was || []) add(t.id, f);
  for (const list of [prev, tracks]) {
    const doubles = goneDoubles(list);
    if (!doubles.size) continue;
    const names = trackMatchNames(list);
    // the oldest first: a second new upload takes what the first one stood in for
    for (const g of list.filter((t) => doubles.has(t.id)).sort((a, b) => a.gone! - b.gone!))
      for (const id of doubles.get(g.id)!) {
        for (const f of was.get(g.id)?.values() || []) add(id, f);
        add(id, { id: g.id, at: g.gone!, names: names.get(g.id)! });
      }
  }
  const alive = new Set(tracks.filter((t) => t.gone === undefined).map((t) => t.id));
  return tracks.map((t) => {
    const list = [...(was.get(t.id)?.values() || [])].filter((f) => f.id !== t.id && !alive.has(f.id))
      .sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // SoundCloud's ids by number, as 4.0 wrote them: two versions in one sync don't rewrite each other's list
    if (list.length) return { ...t, was: list };
    if (!t.was) return t;
    const { was: _, ...row } = t;
    return row;
  });
}
/** For the old uploads some row stands in for (withFormer): `heir`, old id -> the row that stands for it in matching
 *  (a live one; a gone one only when the old row is no longer listed), and `pins`, that row's id -> the old id whose
 *  pinned file it uses (a row with no choice of its own that did not say no to the file or go back to automatic). No
 *  file choice is rewritten: it stays with the old track, where another playlist that lists only that one reads it
 *  and an Undo puts it back. */
function standIns(tracks: PlTrack[], assigned: Record<string, string> = STATE.assigned): { heir: Map<TrackId, TrackId>; pins: Map<TrackId, TrackId> } {
  const rows = withFormer(tracks);
  const listed = new Set(rows.map((t) => t.id));
  const old = new Map<TrackId, { at: number; by: { id: TrackId; live: boolean; free: boolean }[] }>();
  for (const t of rows) for (const f of t.was || []) {
    const o = old.get(f.id) || { at: f.at, by: [] };
    old.set(f.id, o);
    o.by.push({ id: t.id, live: t.gone === undefined, free: !!f.free });
  }
  const heir = new Map<TrackId, TrackId>(), pins = new Map<TrackId, TrackId>();
  // the latest upload first: its pin is the one to take over
  for (const [id, o] of [...old].sort((a, b) => b[1].at - a[1].at)) {
    const live = o.by.filter((x) => x.live);
    const by = live.length ? live : listed.has(id) ? [] : o.by;
    if (!by.length) continue;
    const file = assigned[id];
    const taker = file ? by.find((x) => !x.free && !pins.has(x.id) && !(x.id in assigned) && !STATE.rejected[x.id]?.includes(file)) : undefined;
    if (taker) pins.set(taker.id, id);
    heir.set(id, (taker || by[0]).id);
  }
  return { heir, pins };
}
/** the tracks files are matched with (all but the gone rows another row stands for) and what each is compared with:
 *  a row that stands in for an old upload by that one's names too, a corrected one included */
function forMatching(all: PlTrack[], heir: Map<TrackId, TrackId>): { tracks: PlTrack[]; names: Map<TrackId, string[]> } {
  const names = trackMatchNames(all);
  const kept = new Map(all.flatMap((t) => (t.was || []).map((f) => [f.id, f.names] as [TrackId, string[]])));
  for (const [old, id] of heir) names.set(id, [...new Set([...names.get(id)!, ...(names.get(old) || kept.get(old) || [])])]);
  return { tracks: heir.size ? all.filter((t) => !heir.has(t.id)) : all, names };
}
/** the old track whose pin a row of this playlist uses (standIns), else undefined */
function lentPin(lib: Library | null | undefined, tid: string): string | undefined {
  const old = standIns(lib?.playlist?.tracks || []).pins.get(tid);
  return old === undefined ? undefined : String(old);
}
/** the old uploads of one row whose pins it leaves alone from now on (`free`), or takes up again */
interface Freed { lib: string; id: TrackId; ids: TrackId[]; }
function setFreed(f: Freed, free: boolean): void {
  const lib = STATE.libraries.find((l) => l.uid === f.lib);
  if (!lib?.playlist) return;
  lib.playlist.tracks = lib.playlist.tracks.map((t) => t.id !== f.id || !t.was ? t : { ...t, was: t.was.map((w) => {
    if (!f.ids.includes(w.id)) return w;
    const { free: _, ...rest } = w;
    return free ? { ...rest, free: true } : rest;
  }) });
  lib.snap_at = Date.now();
}
/** Back to automatic: the row stops using the pins of the old uploads it stands in for (the pins stay with the old
 *  tracks). What an Undo takes back, or null when there is none to leave. */
function freePins(lib: Library | null | undefined, tid: string): Freed | null {
  if (!lib?.playlist) return null;
  const rows = withFormer(lib.playlist.tracks);
  const row = rows.find((t) => String(t.id) === tid);
  // (not a pin this row said no to: it would not get it anyway, and nothing would change)
  const ids = (row?.was || []).filter((w) => !w.free && STATE.assigned[w.id] && !STATE.rejected[tid]?.includes(STATE.assigned[w.id])).map((w) => w.id);
  if (!ids.length) return null;
  lib.playlist.tracks = rows;
  const freed = { lib: lib.uid!, id: row!.id, ids };
  setFreed(freed, true);
  return freed;
}
/** every normalised word of a track's names: a file sharing none of them is never a candidate */
const nameToks = (names: string[]): Set<string> => new Set(names.flatMap((n) => norm(n).split(" ")).filter(Boolean));
/** the name part of a match score: the best sim of any of a file's names with any of a track's */
function nameScore(fileNames: string[], trackNames: string[]): number {
  let s = 0;
  for (const a of fileNames) for (const b of trackNames) s = Math.max(s, sim(a, b));
  return s;
}
/** the length part: +0.15 within 3 s, +0.07 within 10 s */
const durBonus = (a: number, b: number): number => { const dd = Math.abs(a - b); return dd < 3 ? 0.15 : dd < 10 ? 0.07 : 0; };
/** the least score (name and length) that gives a file to a track; matchFiles reads nothing of a lower one */
const MATCH_MIN = 0.6;
/** a name as matchFiles compares it: simName, and how often each of norm's characters (a to z, 0 to 9, the
 *  space) is in it */
interface MatchName extends SimName { counts: Int32Array; }
function matchName(s: string): MatchName {
  const n = simName(s), counts = new Int32Array(123);   // up to "z"
  for (let i = 0; i < n.text.length; i++) counts[n.text.charCodeAt(i)]++;
  return { ...n, counts };
}
/** the most ratio() can say of two names: as if every character they both have matched */
function ratioMost(a: MatchName, b: MatchName): number {
  let both = 0;
  for (let c = 32; c < a.counts.length; c++) both += Math.min(a.counts[c], b.counts[c]);
  return (2 * both) / (a.text.length + b.text.length);
}
/** nameScore as matchFiles needs it, `bonus` being the pair's length part. ratio() is where the time goes, so a
 *  name is not compared when even its most can't raise the score or reach MATCH_MIN. Exact whenever the pair
 *  reaches MATCH_MIN; under it the number may be lower than nameScore's, which matchFiles never reads */
function matchNamePart(file: MatchName, names: MatchName[], bonus: number): number {
  let s = 0;
  const useless = (most: number) => most <= s || most + bonus < MATCH_MIN;
  for (const b of names) {
    const words = sharedWords(file, b);
    if (words < 0 || useless(simOf(words, 1)) || useless(simOf(words, ratioMost(file, b)))) continue;
    s = Math.max(s, simOf(words, ratio(file.text, b.text)));
  }
  return s;
}
/** dl_origin as matchFiles' `origin`: file path -> the track whose Free DL brought it (`heir`: standIns) */
function dlBound(heir: Map<TrackId, TrackId>): Map<string, TrackId> {
  return new Map(Object.entries(STATE.dl_origin || {}).map(([k, o]) => [k, heir.get(o.track) ?? o.track] as [string, TrackId]));
}

/** matchFiles for a library against the collection, memoised: the result holds until the
 *  collection changes (COLL_VERSION), the playlist's tracks change or the pins change. */
const MATCH_CACHE = new Map<string, { ver: number; sig: string } & MatchResult>();
function matchLib(lib: Library, files: LocalFile[], all: PlTrack[], manual: Map<TrackId, string>, rejected: Map<TrackId, Set<string>>): MatchResult {
  // a new upload takes over the old one's names, "Not this file" and Free DLs (standIns)
  const { heir } = standIns(all);
  const { tracks, names } = forMatching(all, heir);
  for (const [old, id] of heir) {
    const no = [...(rejected.get(id) || []), ...(rejected.get(old) || [])];
    if (no.length) rejected = new Map(rejected).set(id, new Set(no));
  }
  // the names (Check names edits change them) and the Free DL records are part of the input too
  const origin = dlBound(heir);
  const sig = tracks.map((t) => t.id).join(",") + "|" + [...manual].map(([k, v]) => k + ":" + v).sort().join("|")
    + "|" + [...rejected].map(([k, v]) => k + ":" + [...v].join("/")).sort().join("|")
    + "|" + [...names].map(([k, v]) => k + ":" + v.join("/")).join("|")
    + "|" + [...origin].map(([k, v]) => k + ":" + v).sort().join("|");
  const hit = MATCH_CACHE.get(lib.id);
  if (hit && hit.ver === COLL_VERSION && hit.sig === sig) return hit;
  // the last run's files (this session): two equal files of one recording don't swap on a rescan
  const current = new Map([...(hit?.matched || [])].filter(([, [, s]]) => s >= 0).map(([k, [f]]) => [k, f] as [TrackId, string]));
  const r = matchFiles(files, tracks, manual, rejected, names, origin, current);
  MATCH_CACHE.set(lib.id, { ver: COLL_VERSION, sig, ...r });
  return r;
}

/** a playlist's pins (track id -> file key, "" = no file) and "Not this file" sets, as matchLib
 *  takes them. The pins (`assigned`) are one map for all libraries: another library's mean nothing here.
 *  An old upload's gone row stands aside, and the row that stands in for it uses its pin (standIns; `pins`). */
function matchInput(tracks: PlTrack[], assigned: Record<string, string> = STATE.assigned):
  { manual: Map<TrackId, string>; rejected: Map<TrackId, Set<string>>; pins: Map<TrackId, TrackId> } {
  const trackIds = new Set(keptIds(tracks)), { heir, pins } = standIns(tracks, assigned);
  const manual = new Map<TrackId, string>();
  for (const [k, fname] of Object.entries(assigned)) if (trackIds.has(k) && !heir.has(k)) manual.set(k, fname);
  for (const [id, old] of pins) manual.set(id, assigned[old]);
  const rejected = new Map<TrackId, Set<string>>();
  for (const [k, fs_] of Object.entries(STATE.rejected))
    if (trackIds.has(k) && fs_.length) rejected.set(k, new Set(fs_));
  return { manual, rejected, pins };
}

/** The pins of a playlist as its own view settles them (`ids`: the ids it keeps): a pin to a file that is gone is
 *  dropped unless `keep` (`gone`: the file is certainly not coming back), and a SoundCloud track found for a file
 *  (Downloads, Find on SoundCloud) becomes its pin when the playlist of that track is next viewed, by the same rules
 *  as there. Reads the state only. */
function settledPins(l: Library, ids: Set<TrackId>, fmap: Map<string, LocalFile>, keep: boolean, gone: (p: string) => boolean): Record<string, string> {
  const settled = Object.fromEntries(Object.entries(STATE.assigned).filter(([tid, file]) =>
    ids.has(tid) && (keep || !file || fmap.has(file) || !gone(file))));
  for (const [k, found] of Object.entries(STATE.found)) {
    const file = k.slice(2), tid = String(found.id);
    if (!k.startsWith("x:") || !fmap.has(file) || !ids.has(tid)) continue;
    const has = settled[tid];
    if (has && (keep || fmap.has(has))) continue;   // the track keeps its file, or waits for its folder
    for (const [other, name] of Object.entries(settled)) if (name === file) delete settled[other];
    settled[tid] = file;
  }
  return settled;
}

/** the genre Write tags puts into a playlist's files: the playlist's name */
const libGenre = (pl: { title?: string }): string => pl.title || "Trance";
/** every file matched to a track of any library, with the genres of the libraries that hold it (libGenre). A file
 *  on two playlists is tagged once it carries either one's genre: Write tags in one of them must not undo the other */
function fileGenres(files: LocalFile[], away: boolean, gone: (p: string) => boolean): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const fmap = new Map(files.map((f) => [f.name, f]));
  for (const l of STATE.libraries) {
    if (!l.playlist) continue;
    const ids = libTrackIds(l);
    // what that playlist's own view settles first: pins that wait for their files, and pins to files
    // that are gone, whose tracks then look for another file (renamed on disk, say)
    if (l.files_pending) filesPending(l, files, fmap, ids);
    const keep = away || !!l.files_pending;
    const { manual, rejected } = matchInput(l.playlist.tracks, settledPins(l, ids, fmap, keep, gone));
    for (const [f] of matchLib(l, files, l.playlist.tracks, manual, rejected).matched.values()) {
      const g = out.get(f) || new Set<string>();
      g.add(libGenre(l.playlist));
      out.set(f, g);
    }
  }
  return out;
}

/** A collection file in no playlist, as Prepare and Collection show it: its names (extraName, a hand
 *  edit over it) and flags, what Write tags would write and what the player makes of it. `genre`: the open
 *  playlist's, for a file that lies in a folder with files of that playlist (looseGenre), else "": no genre is
 *  written into a file from anywhere else. `plans`: a tag_plan on tagged rows too (Write tags in every file).
 *  `no_name`: nobody knows the artist, so it is neither tagged nor renamed until the user names it. */
function looseRow(f: LocalFile, dev: string, genre = "", plans = false): any {
  const nm = extraName(f);
  const ed = STATE.edits["x:" + f.path];
  const hand = handEdit(ed);
  const { artist, title } = shownName(nm, ed);
  const confirmed = !hand && !!ed?.ok && ed.ok === nameSig(artist, title);
  const differs = f.unprobed ? null : fileDiffers(f, artist, title);
  const look = nameLook(nm, ed, hand, confirmed, differs);
  const noName = !artist && !hand && !confirmed;
  const tagged = f.unprobed || noName ? null : isTagged(f, artist, title, genre, handFields(ed));
  const disp = collDisplay(f.path);
  return { id: null, name: f.name, file: f.name, path: f.path, base: f.base, disp, file_disp: disp, dur: fmtDur(Math.round(f.dur)),
           artist, title, edited: hand, name_conf: nm.conf, name_why: look.why, name_ok: confirmed, check_name: noName || look.check,
           ...differs, ...(noName ? { no_name: true } : {}), tagged,
           ...(tagged === false || (plans && tagged === true) ? { tag_plan: tagPlan(f, artist, title, handFields(ed), keptOver(ed, confirmed, differs)) } : {}),
           ...(genre ? { genre } : {}),
           incompat: f.unprobed ? null : compatReason(f.fmt, dev, f.wext), lossy: LOSSY.test(f.fmt[0]), key: f.key ?? null,
           // Convert would do something to it (not when a "keep" rule leaves it alone, nor while it is only in the cloud)
           can_convert: !f.unprobed && !isOnline(f) && convertWould(f, dev),
           // the format an "always" conversion rule turns it into (Apply rules, Prepare in the whole collection)
           ...(!f.unprobed && !isOnline(f) && alwaysTarget(f.name, f.fmt[0] || "") ? { rule: alwaysTarget(f.name, f.fmt[0] || "") } : {}),
           ...(isOnline(f) ? { cloud_only: true, ...(f.unprobed ? { unprobed: true } : {}) } : {}),
           in: [] };
}

/** `plans`: a tag_plan on tagged rows too (Write tags in every file); the page never needs them */
export async function buildView(libArg?: Library, opts: { plans?: boolean } = {}): Promise<any> {
  const gen = STATE_GEN;
  const lib = libArg || activeLib();
  const bk = lib || looseLib();   // whose kept originals Restore and Clean up work on
  let dev = STATE.device || "xdj-700";
  if (!DEVICES[dev]) dev = "xdj-700";
  const coll = collection();
  const base: any = {
    // dest: where a plain move for this playlist lands right now (moveDest: a stored folder that is gone is skipped)
    libraries: STATE.libraries.map((l) => ({ id: l.id, uid: l.uid, name: libName(l), url: l.url, source: l.source || "soundcloud", ...(l.playlist?.cut ? { cut: l.playlist.cut } : {}), target: l.target || null, dest: moveDest(l) })),
    active: lib ? lib.id : null,
    source: lib ? lib.source || "soundcloud" : null,
    collection: { roots: coll.roots.map((r) => ({ id: r.id, uid: r.uid || null, path: r.path, subfolders: !!r.subfolders })),
                  move_target: coll.move_target || null, last_target: coll.last_target || null, dest: moveDest(null) },
    device: dev,
    devices: Object.entries(DEVICES).map(([id, d]) => ({ id, label: d.label })),
    backups: restorableCount(bk),
    backup_dir: backupDir(bk),
    can_pick: CAN_PICK,
    can_reveal: CAN_REVEAL,
    settings: getSettings(),
    addons: viewsFn ? viewsFn() : null,
    sync: syncViewFn ? syncViewFn() : null,
    rb: rbView(),
    backup_bytes: backupBytes(bk),
    loose_backup_bytes: hasOriginals(LOOSE_ID) ? backupBytes(looseLib()) : 0,
    state_problem: STATE_PROBLEM,
    // the notification list's state: the page asks for the list itself when it opens (GET /api/notices)
    notices: notices.summary(),
    // imported without its SoundCloud link: nothing is fetched until Change link… sets one
    link_missing: !!lib && !lib.url,
  };
  if (!lib) return allFilesView(base, gen, opts);
  if (!lib.playlist) {
    const away: FolderAway[] = [];
    if (coll.roots.length) await scanCollection(away);
    return { ...base, scope: "playlist", ready: false, folders_away: away };
  }
  const away: FolderAway[] = [];
  const files = await scanCollection(away);
  if (gen !== STATE_GEN) return buildView(undefined, opts);   // the state was replaced (an import) while the folders were scanned
  const pl = lib.playlist;
  const genre = libGenre(pl);
  const fmap = new Map(files.map((f) => [f.name, f]));
  const byPath = fmap;   // keys are the files' absolute paths
  const trackIds = new Set(keptIds(pl.tracks));
  // rule E first: a record whose file moved or changed extension follows it, before anything is pruned
  followRenamed(files, byPath);
  // A root that is gone or unreadable, or one that lists no audio although files in it are
  // pinned or found, is "not available": the drive is unplugged, the cloud folder hasn't
  // synced, the folder was renamed. Its files aren't gone for good, so nothing is forgotten
  // (pins, found, file-arrival times) until every root is back.
  const notAvailable = unavailable(away);
  if (lib.files_pending) { filesPending(lib, files, fmap, trackIds); notAvailable.push({ dir: lib.dir, why: "waiting" }); }
  const keep = notAvailable.length > 0;
  // a file gone from a folder another computer may change is forgotten only after a while (holdGone)
  for (const p of [...GONE_SINCE.keys()]) if (fmap.has(p) || GONE_SINCE.size > 20000) GONE_SINCE.delete(p);
  const seenAt = Date.now();
  const gone = (p: string): boolean => {
    const hold = SYNC.holdGone ? SYNC.holdGone(p) : 0;
    if (!(hold > 0)) return true;
    let t = GONE_SINCE.get(p);
    if (t === undefined) GONE_SINCE.set(p, t = seenAt);
    return seenAt - t >= hold;
  };
  // manual assignments win over auto-matching; drop entries whose file vanished. The pins
  // are one map for all libraries: those of another library's tracks are its business
  const otherIds = new Set(STATE.libraries.filter((l) => l !== lib).flatMap((l) => keptIds(l.playlist?.tracks || [])));
  let assignedDirty = false;
  if (!keep) for (const k of Object.keys(STATE.assigned)) {
    const fname = STATE.assigned[k];
    if (!trackIds.has(k) && otherIds.has(k)) continue;
    if (!trackIds.has(k) || (fname !== "" && !fmap.has(fname) && gone(fname))) {
      delete STATE.assigned[k]; delete STATE.by_hand[k];
      assignedDirty = true;
    }
  }
  if (!keep) for (const k of Object.keys(STATE.by_hand)) if (!(k in STATE.assigned)) { delete STATE.by_hand[k]; assignedDirty = true; }
  // "Not this file" / "This is it" of a track in no playlist any more, or of files that are gone
  if (!keep) for (const map of [STATE.rejected, STATE.match_ok] as Record<string, string[] | string>[])
    for (const k of Object.keys(map)) {
      if (!trackIds.has(k)) { if (!otherIds.has(k)) { delete map[k]; assignedDirty = true; } continue; }
      const v = map[k];
      if (Array.isArray(v)) {
        const kept = v.filter((f) => fmap.has(f) || !gone(f));
        if (kept.length !== v.length) { if (kept.length) map[k] = kept; else delete map[k]; assignedDirty = true; }
      } else if (!fmap.has(v) && gone(v)) { delete map[k]; assignedDirty = true; }
    }
  // a Free DL record of a collection file that is gone (the downloads folder's own: inboxMatcher)
  if (!keep && STATE.dl_origin) {
    const idir = inboxDir();
    for (const k of Object.keys(STATE.dl_origin))
      if (rootOf(k) && !byPath.has(k) && !sameDir(path.dirname(k), idir) && gone(k)) { delete STATE.dl_origin[k]; assignedDirty = true; }
  }
  // local files whose SoundCloud match has since been added to the playlist:
  // pin the file to that track (unless the track already has a manual file)
  for (const k of Object.keys(STATE.found)) {
    if (!k.startsWith("x:") || !rootOf(k.slice(2))) continue;
    const ff = byPath.get(k.slice(2));
    if (!ff) { if (!keep && gone(k.slice(2))) { delete STATE.found[k]; assignedDirty = true; } continue; }
    const fname = ff.name;
    const tid = String(STATE.found[k].id);
    if (!trackIds.has(tid)) continue;
    if (keep && STATE.assigned[tid] && !fmap.has(STATE.assigned[tid])) continue; // its pinned file may be in the folder that's away
    if (!STATE.assigned[tid] || !fmap.has(STATE.assigned[tid])) {
      for (const a of Object.keys(STATE.assigned)) if (STATE.assigned[a] === fname && trackIds.has(a)) { delete STATE.assigned[a]; delete STATE.by_hand[a]; }
      STATE.assigned[tid] = fname;
      delete STATE.overrides[tid];
    }
    delete STATE.found[k];
    assignedDirty = true;
  }
  // "Not on SoundCloud" marks of files no longer in the collection
  if (STATE.no_sc && !keep) {
    for (const k of Object.keys(STATE.no_sc)) if (rootOf(k.slice(2)) && !byPath.has(k.slice(2)) && gone(k.slice(2))) { delete STATE.no_sc[k]; assignedDirty = true; }
    if (!Object.keys(STATE.no_sc).length) delete STATE.no_sc;
  }
  // what Find all saw of files no longer in the collection
  if (STATE.sc_look && !keep) {
    for (const k of Object.keys(STATE.sc_look)) if (rootOf(k.slice(2)) && !byPath.has(k.slice(2)) && gone(k.slice(2))) { delete STATE.sc_look[k]; assignedDirty = true; }
    if (!Object.keys(STATE.sc_look).length) delete STATE.sc_look;
  }
  if (assignedDirty) saveState();
  // an old upload's gone row stands aside; the row that stands in for it uses its pin (standIns)
  const { manual, rejected, pins } = matchInput(pl.tracks);
  const { matched, fileHit, doubt } = matchLib(lib, files, pl.tracks, manual, rejected);
  // the genres of the other playlists each file is on: one of them in the file is as good as this one's. Only the
  // page's own view (the one Write tags and Add cover art work from) matches every playlist for it; a view of one
  // playlist alone (a move, a convert) stays with that playlist's genre
  const genresOf = libArg ? new Map<string, Set<string>>() : fileGenres(files, notAvailable.some((a) => a.why !== "waiting"), gone);
  // the inbox is part of the index: a fresh download already matches its track and the row
  // says "in inbox" instead of "missing", before anything is moved into the collection
  const inboxMatch = new Map<TrackId, { name: string; zip: string | null; score: number }>();
  try {
    const idir = inboxDir();
    if (fs.existsSync(idir) && !collRoots().some((r) => sameDir(r.path, idir))) {
      const ifiles = (await scanInbox(idir)).files;
      const trackFor = inboxMatcher(idir, ifiles, pl.tracks);
      for (const f of ifiles) {
        if (fmap.has(f.path)) continue;   // the inbox lies inside a root: the file is in the collection already
        const [t, score] = trackFor(f);
        if (!t || score < 0.6 || matched.has(t.id)) continue;
        const prev = inboxMatch.get(t.id);
        if (!prev || score > prev.score) inboxMatch.set(t.id, { name: f.name, zip: f.zip || null, score });
      }
    }
  } catch { /* the inbox is never load-bearing for the view */ }
  const reavailable: string[] = [];
  let naDirty = false;
  const now = Date.now();
  const names = libraryNames(pl.tracks);
  const rows = pl.tracks.map((t, i) => {
    const nm = names.get(t.id)!;
    const ed = STATE.edits[String(t.id)];
    const hand = handEdit(ed);
    const { artist: a, title: ti } = shownName(nm, ed);
    const confirmed = !hand && !!ed?.ok && ed.ok === nameSig(a, ti);
    const m = matched.get(t.id);
    let have = !!m;
    const o = STATE.overrides[String(t.id)];
    if (o === "have" || o === "missing") have = o === "have";
    const allLinks = trackLinks(t);
    // "Free DL doesn't work now": those links are not offered (the next free link, if any, takes
    // the place); a mark for a link the track lost goes
    const deadRec = STATE.dl_dead?.[String(t.id)];
    if (deadRec && !keep) {
      const freeUrls = trackFreeUrls(t);
      const urls = deadRec.urls.filter((u) => freeUrls.includes(u));
      if (urls.length !== deadRec.urls.length) { if (urls.length) deadRec.urls = urls; else delete STATE.dl_dead![String(t.id)]; naDirty = true; }
    }
    const deadUrls = STATE.dl_dead?.[String(t.id)]?.urls || [];
    const links = withFound(t.id, deadUrls.length ? trackLinks(t, deadUrls) : allLinks);
    const dead_links = deadUrls.map((u) => ({ url: u, host: hostOf(u) }));
    // "not available now" ends by itself when a file turns up or the links change (a gone track's links only
    // change by dying with it: that makes nothing available)
    let na = false;
    const naRec = STATE.na[String(t.id)];
    if (naRec) {
      if (have || (t.gone === undefined && naRec.sig !== linksSig(allLinks))) {
        delete STATE.na[String(t.id)]; naDirty = true;
        if (!have) reavailable.push(`${a} - ${ti}`);
      } else na = true;
    }
    let tagged: boolean | null = null, incompat: string | null = null, lossy = false;
    let key: string | null = null;
    let differs: ReturnType<typeof fileDiffers> = null, plan: TagPlan | null = null, artWhy: ArtWhy | null = null;
    const mf = m ? fmap.get(m[0])! : null;
    if (m && mf!.unprobed) {
      // only in the cloud and never read here: its tags and format are not known (nothing to do yet)
    } else if (m) {
      const f = mf!;
      tagged = [genre, ...(genresOf.get(f.name) || [])].some((g) => isTagged(f, a, ti, g, handFields(ed)));
      artWhy = artReason(f, t.art, tagged);
      differs = fileDiffers(f, a, ti);
      if (!tagged || opts.plans) plan = tagPlan(f, a, ti, handFields(ed), keptOver(ed, confirmed, differs));
      incompat = compatReason(f.fmt, dev, f.wext);
      lossy = LOSSY.test(f.fmt[0]);
      key = f.key ?? null;
    }
    const upgrade = have && lossy && links.some((l) => l.kind === "buy" && !!l.fmt && l.fmt !== "MP3");
    const shown = have ? links : withBeatport(t.id, links);
    // when did a file for this track first turn up? (NEW FILE until marked seen)
    const ak = `${lib.id}:${t.id}`;
    if (m) {
      if (!(ak in STATE.acquired)) { STATE.acquired[ak] = lib.acq_init ? now : 0; naDirty = true; }
    } else if (ak in STATE.acquired && !keep) { delete STATE.acquired[ak]; naDirty = true; }
    const acquired = m ? STATE.acquired[ak] : 0;
    const look = nameLook(nm, ed, hand, confirmed, differs);
    const proposals = rowProposals(t.id, have, na, shown);
    return { n: i + 1, id: t.id, artist: a, title: ti, user: t.user, sc_title: t.title,
             name_conf: nm.conf, name_why: look.why, name_ok: confirmed, check_name: look.check, ...differs,
             dur: fmtDur(t.dur), url: t.url, art: t.art, ...(t.gone !== undefined ? { gone: t.gone } : {}),
             have, na, in_inbox: !have && !na ? inboxMatch.get(t.id) || null : null,
             auto: !!m, file: m ? m[0] : null, file_disp: m ? collDisplay(m[0]) : null, path: m ? fmap.get(m[0])!.path : null,
             score: m && m[1] >= 0 ? Math.min(1, m[1]) : null,
             pinned: manual.has(t.id), manual_match: manual.has(t.id) && !!STATE.by_hand[pins.get(t.id) ?? t.id],
             // an uncertain auto-match the user has not confirmed yet ("Check file")
             check_match: !!m && matchDoubted(t.id, m[0], m[1], doubt),
             ...(m && m[1] >= 0 && doubt.has(t.id) ? { match_why: doubt.get(t.id) } : {}),
             match_ok: !!m && m[1] >= 0 && STATE.match_ok[String(t.id)] === m[0],
             last_undo: lastUndo(["t:" + t.id, ...(m ? ["f:" + m[0]] : [])]),
             rejected: (STATE.rejected[String(t.id)] || []).length, rejected_files: STATE.rejected[String(t.id)] || [], links: shown, dead_links, bc_at: STATE.bandcamp?.[String(t.id)]?.v === BANDCAMP_RULES ? STATE.bandcamp[String(t.id)].at : 0, lossy, upgrade,
             sc_at: foundHook?.at(t.id) || 0, ...(proposals.length ? { proposals } : {}),
             added: t.added || 0, is_new: (t.added || 0) > (lib.seen_mark || 0),
             acquired, is_new_file: acquired > (lib.seen_mark || 0),
             tagged, incompat, key, override: o || null, edited: hand, ...(plan ? { tag_plan: plan } : {}),
             can_convert: !!mf && !mf.unprobed && !isOnline(mf) && convertWould(mf, dev),
             ...(artWhy ? { art_why: artWhy } : {}),
             // the file is only in the cloud: runs over every file leave it until it is on this computer
             ...(mf && isOnline(mf) ? { cloud_only: true, ...(mf.unprobed ? { unprobed: true } : {}) } : {}) };
  });
  // first pass stamped existing files with 0 (not while a folder is away: its files would be NEW when it returns)
  if (!lib.acq_init && !keep) { lib.acq_init = true; naDirty = true; }
  if (naDirty) saveState();
  // the files this playlist's bulk actions (tag, convert, AIFF) work on: its matched files
  const matchedFiles = rows.filter((r: any) => r.file && fmap.has(r.file)).map((r: any) => fmap.get(r.file)!);
  // the files in no playlist go with the page's own view only (the active library, no argument)
  let loose: any[] | null = null;
  if (!libArg) {
    const used = genresOf;   // the files on any playlist (fileGenres above): nothing between changes a match
    const dirs = dirsOfFiles(matchedFiles);
    loose = files.filter((f) => !used.has(f.name)).map((f) => {
      const near = dirs.has(path.dirname(f.path));
      return { ...looseRow(f, dev, near ? genre : "", !!opts.plans), ...(near ? { near: true } : {}) };
    });
  }
  const renames = renamePlanOf(loose ? [...rows, ...loose] : rows, renamePattern(), undefined, false).items;
  if (loose) {
    const to = new Map<string, string>(renames.map((it) => [it.key, it.to_name]));
    for (const r of [...rows, ...loose] as any[]) if (r.file && to.has(r.file)) r.rename = to.get(r.file);
  }
  return {
    ...base, scope: "playlist", ready: true, playlist: pl.title, playlist_url: pl.url,
    genre, tracks: rows,
    ...(loose ? { loose, loose_untagged: loose.filter((r) => r.tagged === false).length,
                  loose_renames: renames.filter((it) => it.loose).length, loose_names: loose.filter((r) => r.check_name).length } : {}),
    folders_away: notAvailable,   // [{dir, why: "missing" | "unreadable" | "empty"}]: nothing is pruned meanwhile
    local_files: files.map(localFileRow),
    have: rows.filter((r) => r.have).length,
    missing: rows.filter((r) => !r.have && !r.na).length,
    na_count: rows.filter((r) => r.na).length,
    in_inbox: rows.filter((r) => r.in_inbox).length,
    upgrades: rows.filter((r) => r.upgrade).length,
    reavailable,
    new_count: rows.filter((r) => r.is_new || r.is_new_file).length,
    new_tracks: rows.filter((r) => r.is_new).length,
    new_files: rows.filter((r) => r.is_new_file).length,
    seen_mark: lib.seen_mark || 0,
    name_checks: rows.filter((r) => r.check_name).length,
    untagged: rows.filter((r) => r.tagged === false).length,
    renames: renames.filter((it) => !it.loose).length, rename_pattern: renamePattern(),
    incompatible: matchedFiles.filter((f) => !isOnline(f) && convertWould(f, dev)).length,
    // the files in no playlist that Convert would convert too (their originals: loose_backup_dir)
    ...(loose ? { incompatible_loose: loose.filter((r) => r.near && r.can_convert).length, loose_backup_dir: backupDir(looseLib()) } : {}),
    local_count: files.length,
    // this playlist's files that are only in the cloud (left out of every run until they are here)
    cloud_only: matchedFiles.filter(isOnline).length,
    art: artCounts(rows, 0),
    aiff: aiffCounts(matchedFiles),
    convert_rules: convertRules(),
  };
}

/** The folders of the collection that can't be trusted now: gone or unreadable, or listing no audio although
 *  files in them are pinned or found (the drive is unplugged, the cloud folder hasn't synced). */
function unavailable(away: FolderAway[]): FolderAway[] {
  const inDir = (d: string, p: string) => p.startsWith(d + path.sep);
  return away.filter((a) => a.why !== "empty"
    || Object.values(STATE.assigned).some((f) => f && inDir(a.dir, f))
    || Object.keys(STATE.found).some((k) => inDir(a.dir, k.slice(2))));
}
const localFileRow = (f: LocalFile) => ({ name: f.name, disp: collDisplay(f.path), path: f.path, dur: fmtDur(Math.round(f.dur)) });
/** WAV to AIFF of these files: `on`: every new WAV is converted by itself */
const aiffCounts = (files: LocalFile[]) => ({ on: !!STATE.settings?.aiff_auto,
  wav: files.filter((f) => !isOnline(f) && path.extname(f.path).toLowerCase() === ".wav").length,
  todo: files.filter((f) => !isOnline(f) && alwaysTarget(f.name, f.fmt[0] || "")).length });

/** The view of the whole collection (collectionScope): no tracks, every file a row of `loose`, from one scan.
 *  Records follow renamed files; nothing is forgotten here. */
async function allFilesView(base: any, gen: number, opts: { plans?: boolean }): Promise<any> {
  const away: FolderAway[] = [];
  const files = await scanCollection(away);
  if (gen !== STATE_GEN) return buildView(undefined, opts);   // the state was replaced (an import) while the folders were scanned
  followRenamed(files, new Map(files.map((f) => [f.name, f])));
  const loose = files.map((f) => looseRow(f, base.device, "", !!opts.plans));
  const renames = renamePlanOf(loose, renamePattern(), undefined, false).items;
  const to = new Map<string, string>(renames.map((it) => [it.key, it.to_name]));
  for (const r of loose) if (to.has(r.file)) r.rename = to.get(r.file);
  return {
    ...base, scope: "all", ready: true, playlist: null, playlist_url: null, genre: "", tracks: [],
    loose, loose_untagged: loose.filter((r) => r.tagged === false).length,
    loose_renames: renames.length, loose_names: loose.filter((r) => r.check_name).length,
    folders_away: unavailable(away),
    local_files: files.map(localFileRow),
    have: 0, missing: 0, na_count: 0, in_inbox: 0, upgrades: 0, reavailable: [], new_count: 0, new_tracks: 0, new_files: 0,
    seen_mark: 0, name_checks: 0, untagged: 0, renames: 0, rename_pattern: renamePattern(), incompatible: 0,
    incompatible_loose: loose.filter((r) => r.can_convert).length, loose_backup_dir: backupDir(looseLib()),
    local_count: files.length,
    cloud_only: files.filter(isOnline).length,
    art: artCounts([], 0),
    aiff: aiffCounts(files),
    convert_rules: convertRules(),
  };
}

/** what the Playlists screen shows of a library beyond the view's name and link. tracks, have, missing: null while its
 *  list was never fetched. snap_at: when that list last changed (null: not known). same: the other libraries that are
 *  this playlist again, `link` for the same SoundCloud playlist or likes page (libraryKey), `tracks` for another link
 *  with exactly the same tracks */
export interface LibraryInfo {
  id: string; tracks: number | null; have: number | null; missing: number | null; snap_at: number | null;
  same: { id: string; how: "link" | "tracks" }[];
}
export async function librariesInfo(): Promise<{ libraries: LibraryInfo[] }> {
  const gen = STATE_GEN;
  const libs = [...STATE.libraries];
  const keys = libs.map(libraryKey);
  const ids = libs.map((l) => new Set((l.playlist?.tracks || []).map((t) => t.id)));
  const sameTracks = (a: Set<TrackId>, b: Set<TrackId>) => a.size > 0 && a.size === b.size && [...a].every((id) => b.has(id));
  const out: LibraryInfo[] = [];
  for (const [i, lib] of libs.entries()) {
    const view = lib.playlist ? await buildView(lib) : null;
    if (gen !== STATE_GEN) return librariesInfo();   // the state was replaced (an import) meanwhile
    const same: LibraryInfo["same"] = [];
    libs.forEach((o, j) => {
      if (j === i) return;
      if (keys[i] !== null && keys[j] === keys[i]) same.push({ id: o.id, how: "link" });
      else if (sameTracks(ids[i], ids[j])) same.push({ id: o.id, how: "tracks" });
    });
    out.push({ id: lib.id, tracks: view ? view.tracks.length : null, have: view ? view.have : null, missing: view ? view.missing : null,
               snap_at: lib.snap_at || null, same });
  }
  return { libraries: out };
}

/** what is left to decide for a file in no playlist, from its record of Find all (null: no record for its name now) */
function rowLook(f: LocalFile, places: Map<TrackId, number>): RowLook | null {
  const r = validLook(f);
  if (!r) return null;
  const c = lookCandidates(r, places), kind = lookKind(c), top = c[0];
  return { kind, n: c.filter((x) => x.score >= 0.5).length, best: kind === "none" ? "" : `${top.user} - ${top.title}` };
}

/** The collection browser: every file of every root, with what the playlists make of it.
 *  `unmatched`: the file is no playlist's track and has no found record either. */
export async function collectionView(): Promise<any> {
  const gen = STATE_GEN;
  let dev = STATE.device || "xdj-700";
  if (!DEVICES[dev]) dev = "xdj-700";
  const away: FolderAway[] = [];
  const files = await scanCollection(away);
  if (gen !== STATE_GEN) return collectionView();
  // what each playlist makes of its matched files, straight from the views (same names,
  // same tag status the playlist page shows)
  // the tracks this file was unmatched from: their Undo is the file's too (it was done from here)
  const rejectedBy = new Map<string, string[]>();
  for (const [tid, fs_] of Object.entries(STATE.rejected)) for (const f of fs_) rejectedBy.set(f, [...(rejectedBy.get(f) || []), tid]);
  const usedBy = new Map<string, { lib: string; name: string; track: string; row: any }[]>();
  // the open playlist's genre goes into the files in no playlist that lie in a folder of its files (looseRow)
  const fmapAll = new Map(files.map((f) => [f.name, f]));
  const openFiles: LocalFile[] = [];
  let openGenre = "";
  for (const l of STATE.libraries) {
    if (!l.playlist) continue;
    const v = await buildView(l);
    if (l.id === STATE.active) openGenre = v.genre || "";
    for (const r of v.tracks || []) {
      if (!r.file) continue;
      if (l.id === STATE.active && fmapAll.has(r.file)) openFiles.push(fmapAll.get(r.file)!);
      const label = [r.artist, r.title].filter(Boolean).join(" - ");
      usedBy.set(r.file, [...(usedBy.get(r.file) || []), { lib: l.id, name: libName(l), track: label, row: r }]);
    }
  }
  const openDirs = dirsOfFiles(openFiles);
  const places = playlistPlaces(activeLib());
  const rows = files.map((f, i) => {
    // a file of several playlists reads as the active one has it, else the first: the row, its edit,
    // Check name and Rename files all go by that one (`in[0]`)
    const used = (usedBy.get(f.name) || []).sort((a, b) => Number(b.lib === STATE.active) - Number(a.lib === STATE.active));
    const fnd = STATE.found["x:" + f.path];
    const first = used[0]?.row;
    let named: any;
    if (first) {
      named = { artist: first.artist, title: first.title, edited: !!first.edited,
                name_conf: first.name_conf, name_why: first.name_why, name_ok: first.name_ok, check_name: first.check_name,
                ...(first.file_artist !== undefined ? { file_artist: first.file_artist, file_title: first.file_title } : {}),
                tagged: f.unprobed ? null : first.tagged !== false };
    } else {
      const { artist, title, edited, name_conf, name_why, name_ok, check_name, file_artist, file_title, no_name, tagged, tag_plan } = looseRow(f, dev, openDirs.has(path.dirname(f.path)) ? openGenre : "");
      named = { artist, title, edited, name_conf, name_why, name_ok, check_name, tagged,
                ...(file_artist !== undefined ? { file_artist, file_title } : {}),
                ...(no_name ? { no_name } : {}), ...(tag_plan ? { tag_plan } : {}) };
    }
    return { n: i + 1, name: f.name, last_undo: lastUndo(["f:" + f.name, ...used.map((u) => "t:" + u.row.id), ...(rejectedBy.get(f.name) || []).map((tid) => "t:" + tid)]), disp: collDisplay(f.path), base: f.base, path: f.path, root: rootOf(f.path)?.id || null,
             art: first?.art || null, pic: !!f.pic, added: f.added || 0, secs: Math.round(f.dur),
             incompat: f.unprobed ? null : compatReason(f.fmt, dev, f.wext), dur: fmtDur(Math.round(f.dur)), lossy: LOSSY.test(f.fmt[0]),
             can_convert: !f.unprobed && !isOnline(f) && convertWould(f, dev),
           // the format an "always" conversion rule turns it into (Apply rules, Prepare in the whole collection)
           ...(!f.unprobed && !isOnline(f) && alwaysTarget(f.name, f.fmt[0] || "") ? { rule: alwaysTarget(f.name, f.fmt[0] || "") } : {}),
             ...(isOnline(f) ? { cloud_only: true, ...(f.unprobed ? { unprobed: true } : {}) } : {}),
             ...named,
             key: f.key ?? null,
             in: used.map(({ lib, name, track, row }) => ({ lib, name, track, id: row.id, pinned: !!row.pinned })),
             unmatched: !used.length,   // in no playlist, also when found on SoundCloud but not added yet
             found: fnd ? { ...fnd, dur: fmtDur(fnd.dur) } : null,
             no_sc: !used.length && !!STATE.no_sc?.["x:" + f.path],
             look: !used.length && !fnd && !STATE.no_sc?.["x:" + f.path] ? rowLook(f, places) : null };
  });
  // copies of one recording: each row names the others, and which copy stays (the ones a playlist
  // uses, else the best file of them) when the unmatched copies are deleted
  const groups = new Map<number, number[]>();
  const { groups: dg, pending: dupsPending } = dupGroups(files);
  files.forEach((f, i) => { const g = dg.get(f.name); if (g !== undefined) { const l = groups.get(g); if (l) l.push(i); else groups.set(g, [i]); } });
  for (const [g, ix] of groups) {
    let keep = ix.filter((i) => rows[i].in.length);
    if (!keep.length) {
      // of equal files the one without a copy's mark (" (2)", " copy") stays: betterFile keeps the first on a tie
      const copyMark = (f: LocalFile) => COPY_MARK.test(stemKey(f.base)) ? 1 : 0;
      const order = [...ix].sort((a, b) => copyMark(files[a]) - copyMark(files[b]));
      let best = order[0];
      for (const i of order.slice(1)) if (betterFile(files[best], files[i]) === files[i]) best = i;
      keep = [best];
    }
    for (const i of ix) (rows[i] as any).dup = { group: g, n: ix.length, keep: keep.includes(i), others: ix.filter((j) => j !== i).map((j) => rows[j].disp) };
  }
  const coll = collection();
  return {
    dups: groups.size,
    // files still being fingerprinted in the background: the page asks again until none are left
    dups_pending: dupsPending ? Math.max(1, DUP_JOB.total - DUP_JOB.done) : 0,
    roots: coll.roots.map((r) => ({ id: r.id, uid: r.uid || null, path: r.path, subfolders: !!r.subfolders })),
    folders_away: away,
    files: rows,
    total: rows.length,
    unmatched: rows.filter((r) => r.unmatched).length,
    untagged: rows.filter((r) => r.tagged === false).length,
    incompatible: rows.filter((r) => r.incompat).length,
    cloud_only: files.filter(isOnline).length,
  };
}

// ---------------- actions ----------------

/** A file the page picked, as collectionView shows it: its row in its `in[0]` playlist's view (the open one first),
 *  else as a file in no playlist; `lib` owns its originals, `genre` is what Write tags writes. */
interface Picked { f: LocalFile; row: any; lib: Library; loose: boolean; genre: string; }
async function pickedRows(files: unknown): Promise<Picked[]> {
  const want = await namedFiles(files);
  let dev = STATE.device || "xdj-700";
  if (!DEVICES[dev]) dev = "xdj-700";
  const out = new Map<string, Picked>();
  const byName = new Map(want.map((f) => [f.name, f]));
  let openDirs = new Set<string>(), openGenre = "";
  const libs = [...STATE.libraries].sort((a, b) => Number(b.id === STATE.active) - Number(a.id === STATE.active));
  for (const l of libs) {
    if (!l.playlist || (out.size === byName.size && l.id !== STATE.active)) continue;
    const v = await buildView(l);
    for (const row of v.tracks || []) {
      const f = row.file && byName.get(row.file);
      if (f && !out.has(f.name)) out.set(f.name, { f, row, lib: l, loose: false, genre: v.genre || "Trance" });
    }
    if (l.id === STATE.active) {
      openGenre = v.genre || "";
      openDirs = dirsOfFiles((v.tracks || []).filter((r: any) => r.file && r.path));
    }
  }
  return want.map((f) => {
    const hit = out.get(f.name);
    if (hit) return hit;
    const genre = openDirs.has(path.dirname(f.path)) ? openGenre : "";
    return { f, row: looseRow(f, dev, genre), lib: looseLib(), loose: true, genre };
  });
}

/** One file Write tags would write: its key, the edit key its name lives under, the plan
 *  (tagPlan), the file's current artist / title, and whether it counts as tagged. `all`:
 *  tagged files too (a view built with plans), except one with no name at all: nothing to
 *  write, and nothing to keep. */
interface TagTodo { key: string; edit: string; plan: TagPlan; file_artist: string; file_title: string; tagged: boolean; hand: [boolean, boolean]; genre: string; loose?: boolean; lib?: Library; }
/** `loose`: the files in no playlist too, with `all` as well as without; the open playlist's genre goes into those
 *  that lie in a folder of its files (looseRow `genre`), no genre into the others. */
function tagTodo(view: any, all = false, loose = false): TagTodo[] {
  const out: TagTodo[] = [];
  const add = (key: string, edit: string, r: any, genre: string) => out.push({ key, edit, plan: r.tag_plan, tagged: r.tagged === true,
    file_artist: r.file_artist ?? r.tag_plan.artist, file_title: r.file_title ?? r.tag_plan.title,
    hand: handFields(STATE.edits[edit]), genre });
  const want = (r: any) => r.tag_plan && (all ? !!(r.tag_plan.artist || r.tag_plan.title) : r.tagged === false);
  for (const r of view.tracks || []) if (r.file && want(r)) add(r.file, String(r.id), r, view.genre || "Trance");
  if (loose) for (const r of view.loose || []) if (want(r)) { add(r.file, "x:" + r.path, r, r.genre || ""); out[out.length - 1].loose = true; }
  return out;
}

/** Write tags in every file (tagAll {all}): how far the run is, for GET /api/tag/progress
 *  (the request itself only answers at the end), and its tag_report once done (a page
 *  reloaded meanwhile picks it up there). One run at a time; while it goes every other
 *  /api/tag (and convert / restore) is refused (tagIdle), not queued behind it for minutes. */
/** Add cover art (addArt) is the other every-file run and shares this, `kind` saying which goes. */
/** Convert WAV files to AIFF (aiffAll) is the third, kind "aiff". */
/** Convert (Prepare for player) is the fourth, kind "convert". */
/** `run` names the attempt that claimed the run (the page's own id, else one made here) and `started` when;
 *  a refused claim leaves both as they were, so a page that lost its answer tells its own run's report from
 *  an earlier one by `run`, never by `kind` alone. */
export const TAG_RUN: { running: boolean; kind: "tags" | "art" | "aiff" | "convert"; done: number; total: number; report: any; run: string; started: number; stop: boolean } =
  { running: false, kind: "tags", done: 0, total: 0, report: null, run: "", started: 0, stop: false };
let TAG_RUN_SEQ = 0;
export function tagIdle(): void {
  if (TAG_RUN.running && TAG_RUN.kind === "art") throw appError("art_running", "pictures are being added to the files; wait until that is done");
  if (TAG_RUN.running && TAG_RUN.kind === "aiff") throw appError("aiff_running", "WAV files are being converted to AIFF; wait until that is done");
  if (TAG_RUN.running && TAG_RUN.kind === "convert") throw appError("convert_running", "files are being converted for the player; wait until that is done");
  if (TAG_RUN.running) throw appError("tag_running", "tags are being written in every file; wait until that is done");
}
/** claimed by the route before the run is queued, so a second click finds it taken; `run`: the id the page
 *  gave this attempt (letters, digits and `.:_-`, at most 64), else one is made here. Answers the run's id. */
export function claimTagRun(kind: "tags" | "art" | "aiff" | "convert" = "tags", run?: unknown): string {
  tagIdle();
  const id = typeof run === "string" && /^[\w.:-]{1,64}$/.test(run) ? run : `run-${Date.now().toString(36)}-${++TAG_RUN_SEQ}`;
  Object.assign(TAG_RUN, { running: true, kind, done: 0, total: 0, report: null, run: id, started: Date.now(), stop: false });
  return id;
}
/** POST /api/tag/stop {run}: a conversion (for the player or by the rules) that goes under that id stops before its
 *  next file. The file it works on finishes with its checks and its backup. */
export function stopRun(run: unknown): { stopping: boolean } {
  const goes = TAG_RUN.running && (TAG_RUN.kind === "convert" || TAG_RUN.kind === "aiff") && TAG_RUN.run === run;
  if (goes) TAG_RUN.stop = true;
  return { stopping: goes };
}

/** A tagged file Write tags in every file leaves alone: DJ HQ doesn't write its tag itself
 *  (FLAC, M4A, OGG, an ID3v2.2 or tagless MP3/AIFF: ffmpeg would rename or drop the key and
 *  other marks), or the rewrite would drop something it holds (rewriteLosses). */
function leaveTagged(p: string): boolean {
  const ext = path.extname(p).toLowerCase();
  if (!(ext === ".wav" || (ID3_EXT.includes(ext) && id3Version(p) >= 3))) return true;
  return rewriteLosses(p).length > 0;
}
/** size and whole-second mtime, as dur_cache keeps them; `cached`: the entry the view (and
 *  so the plan) was made from */
export const fileStamp = (p: string, cached = false) => {
  if (cached) { const c = STATE.dur_cache[p]; return c ? c[0] + ":" + c[1] : "-"; }
  try { const st = fs.statSync(p); return st.size + ":" + Math.floor(st.mtimeMs / 1000); } catch { return ""; }
};

/** Write tags. A file whose own (non-empty) artist or title would give way to a different
 *  name is only written with `replace`; with `keep_file` its names become hand edits first
 *  (so the file keeps them and only gets what it lacks); with neither it is left alone and
 *  listed in `kept`. `replace` / `keep_file` cover only the previewed replaces (`seen`:
 *  the preview's sigs), so one that turned up meanwhile is never written over unasked. A
 *  name the user chose is written without asking. Each name `keep_file` changes is a history line
 *  of its own (the track's, or the file's in no playlist) and comes first in tag_report.undo.
 *  `loose`: the files in no playlist are written too; `only` may name one of them. `preview`
 *  writes nothing: {writes, replaces} for the page to ask with. */
export async function tagAll(opts: TagOpts = {}): Promise<any> {
  if (opts.preview) return tagRun(opts);
  if (!opts.all) return historyRun(() => tagRun(opts));
  try {
    const view = await historyRun(() => tagRun(opts));
    TAG_RUN.report = view.tag_report;
    return view;
  } finally { TAG_RUN.running = false; }   // claimed by the route (claimTagRun)
}
/** `files`: the files a run takes, by key. In the whole collection they are the run; with a playlist open they cut
 *  its run down to them; without the list the run is the whole open scope. `picked` (with `files`): exactly those,
 *  in every scope, each as Collection shows it (the row of its own playlist), and each copied first, so the report's
 *  Undo takes back exactly this run. */
export interface TagOpts { preview?: boolean; replace?: boolean; keep_file?: boolean; seen?: string[]; all?: boolean; only?: string; loose?: boolean; files?: string[]; picked?: boolean; }
/** tagAll; `all` also rewrites the files that count as tagged (with the same plans, so a file's
 *  own spelling and a different own name are treated as above): the repair after other apps
 *  dropped tags DJ HQ can't see missing (a WAV's INFO chunk was lost before 2.0.1 noticed).
 *  There a field the file already says stays as it is in each of its tags, a tagged file
 *  the rewrite would lose something in is left (`left`), and so is one that changed on disk
 *  since its plan was made (`changed`: the run takes minutes; another app may rename meanwhile). */
async function tagRun(opts: TagOpts): Promise<any> {
  const lib = workLib(), picked = !!opts.picked, all = !!opts.all && !picked, vo = { plans: all };
  // the files named: in the whole collection they are the run, with a playlist open they cut the run down to
  // them (an empty list is no work); `picked` reads each one from its own playlist instead (pickedRows)
  const named = !picked && isLooseLib(lib) ? new Set((await namedFiles(opts.files, opts.only)).map((f) => f.name)) : null;
  const cut = !picked && !named && opts.files ? new Set(opts.files) : null;
  let left: string[] = [], cloud = 0;
  const list = async () => {
    if (picked) {
      const rows = (await pickedRows(opts.files)).filter((x) => x.row.tag_plan && x.row.tagged === false);
      cloud = rows.filter((x) => x.row.cloud_only).length;
      const todo = rows.filter((x) => !x.row.cloud_only).map(({ row, lib, loose, genre }): TagTodo => {
        const edit = loose ? "x:" + row.path : String(row.id);
        return { key: row.file, edit, plan: row.tag_plan, tagged: false, file_artist: row.file_artist ?? row.tag_plan.artist,
                 file_title: row.file_title ?? row.tag_plan.title, hand: handFields(STATE.edits[edit]), genre, lib, ...(loose ? { loose } : {}) };
      });
      return { view: null as any, todo, stamps: new Map<string, string>() };
    }
    const view = await buildView(undefined, vo);
    let todo = tagTodo(view, all, !!named || !!cut || !!opts.loose || !!opts.only);
    if (named) todo = todo.filter((x) => named.has(x.key));
    else if (opts.only) todo = todo.filter((x) => x.key === opts.only);   // one file, from its row
    if (cut) todo = todo.filter((x) => cut.has(x.key));
    // a file only in the cloud is left until it is on this computer (writing it would download it)
    const remote = new Set([...(view.tracks || []), ...(view.loose || [])].filter((r: any) => r.cloud_only).map((r: any) => r.file));
    cloud = todo.filter((x) => remote.has(x.key)).length;
    todo = todo.filter((x) => !remote.has(x.key));
    if (all) {
      left = todo.filter((x) => x.tagged && leaveTagged(libPath(lib, x.key))).map((x) => x.key);
      todo = todo.filter((x) => !left.includes(x.key));
    }
    return { view, todo, stamps: new Map(all ? todo.map((x) => [x.key, fileStamp(libPath(lib, x.key), true)]) : []) };
  };
  let { view, todo, stamps } = await list();
  const sig = (x: TagTodo) => [x.key, x.plan.artist, x.plan.title, x.file_artist, x.file_title].join("\t");
  const seen = new Set(opts.seen || []);
  const asked = (x: TagTodo) => x.plan.replaces && !x.plan.hand;
  const shown = (x: TagTodo) => asked(x) && seen.has(sig(x));
  if (opts.preview) {
    return { writes: todo.length, ...(all ? { left: left.length } : {}), ...(cloud ? { cloud_only: cloud } : {}),
      replaces: todo.filter((x) => x.plan.replaces).map((x) => ({ key: x.key, artist: x.plan.artist,
      title: x.plan.title, file_artist: x.file_artist, file_title: x.file_title, hand: x.plan.hand, sig: sig(x) })) };
  }
  let keptOwn = 0;
  const undoRefs: (HistRef & { original?: boolean })[] = [];
  const ownNamed = new Set<string>();   // files whose names `keep_file` takes over in this run: one Undo takes back both
  if (opts.keep_file && !opts.replace && todo.some(shown)) {
    for (const x of todo.filter(shown)) {
      // a field the user typed stays theirs; the rest becomes what the file says
      const ed = STATE.edits[x.edit], [ha, ht] = handFields(ed);
      const a = ha ? ed!.artist : x.file_artist, t = ht ? ed!.title : x.file_title;
      if (!a && !t || sameValue(ed, { artist: a, title: t })) continue;
      undoRefs.push(logSnap((x.loose ? "f:" + x.key : "t:" + x.edit), "name", { artist: a, title: t }, snapOf([["edits", x.edit]])));
      STATE.edits[x.edit] = { artist: a, title: t };
      if (!all) ownNamed.add(x.key);
      keptOwn++;
    }
    saveState();
    ({ view, todo, stamps } = await list());
  }
  let done = 0, stopped: ReturnType<typeof leaseLost> = null;
  const errors: string[] = [], error_items: ErrorItem[] = [], kept: string[] = [], changed: string[] = [];
  if (all) TAG_RUN.total = todo.length;
  const lease = await fileLease(todo.map((x) => libPath(lib, x.key)), "tags");
  try { for (const x of todo) {
    if ((stopped = leaseLost(lease))) break;
    const p = libPath(lib, x.key);
    // the file's own name may stay where it says the plan's (its spelling, all its values)
    const want = [x.plan.artist, x.plan.title];
    const same = all ? (v: string, i: 0 | 1) => !!v && (v === want[i] || (!x.hand[i] && looseEq(v, want[i]))) : undefined;
    if (all) try { fs.unlinkSync(p + ".tmp" + path.extname(p)); } catch { /* none: a run cut off before leaves one */ }
    if (asked(x) && !(opts.replace && shown(x))) kept.push(x.key);
    else if (all && fileStamp(p) !== stamps.get(x.key)) changed.push(x.key);
    else try {
      // a file in no playlist has no conversion backup behind it, and the Undo of a name taken over from a playlist's
      // file must not undo a conversion: a copy made now is what the Undo of such a write puts back
      const before = x.loose || picked || ownNamed.has(x.key) ? tagCopyPath(x.lib || lib, p) : "";
      try {
        if (before) copyPreservingTimes(p, before);
        await writeTags(p, x.plan.artist, x.plan.title, x.genre, same);
      } catch (e) { if (before) dropTagCopy(before); throw e; }
      // `after`: the written file's checksum, so Undo knows a later change by another app
      const undo = before ? { type: "tags", file: p, before, after: await fileSha(p).catch(() => "") }
        : { type: "original", file: x.key, stamp: fileStamp(p) };
      // `original`: its Undo is Restore original (the backup of a conversion), which no bulk Undo offers unasked
      undoRefs.push({ ...logAction("f:" + x.key, "tags", { artist: x.plan.artist, title: x.plan.title }, undo), ...(before ? {} : { original: true }) });
      done++;
    } catch (e: any) {
      errors.push(`${x.key}: ${e.message}`);
      error_items.push(errItem(x.key, e));
    }
    if (all) TAG_RUN.done++;
  } } finally { lease.release(); }
  view = await buildView();
  view.tag_report = { done, errors, error_items, kept, kept_own: keptOwn, ...(all ? {} : { undo: undoRefs }),
    ...(cloud ? { cloud_only: cloud } : {}), ...(stopped ? { stopped } : {}),
    ...(all ? { all: true, total: todo.length, left: left.length, changed } : {}) };
  return view;
}

/** Where Write tags copies a file first (one in no playlist, or one whose names `keep_file` takes over):
 *  a folder of its own in replaced/, never named twice, so an Undo line can't be handed a copy that something else put there later. */
function tagCopyPath(lib: Library, p: string): string {
  const dir = path.join(backupDir(lib), "replaced", "tags-" + require("crypto").randomBytes(8).toString("hex"));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, path.basename(p));
}
/** That copy and its folder, which goes only when nothing else is in it. Never fails what it cleans up after. */
function dropTagCopy(copy: string): void {
  try { fs.rmSync(copy, { force: true }); fs.rmdirSync(path.dirname(copy)); } catch { /* something else is in there, or it is gone */ }
}
/** SHA-1 of a whole file */
async function fileSha(p: string): Promise<string> {
  const hash = require("crypto").createHash("sha1");
  for await (const piece of fs.createReadStream(p)) hash.update(piece);
  return hash.digest("hex");
}

/** Add cover art: the SoundCloud artwork of each playlist track goes into its file when the
 *  file has no picture (artReason says which files). `preview` writes nothing: {writes, left
 *  by reason, wav: how many of them are WAVs, where rekordbox may not show it}. The run (claimed by the route: claimTagRun("art")) downloads a few pictures
 *  ahead of the file being written, keeps them for this run only, and skips a file that
 *  changed on disk since the view was made; a download or write that fails is that file's error. */
export async function addArt(opts: { preview?: boolean } = {}): Promise<any> {
  if (opts.preview) return artRun(true);
  try {
    const view = await artRun(false);
    TAG_RUN.report = view.art_report;
    return view;
  } finally { TAG_RUN.running = false; }
}
async function artRun(preview: boolean): Promise<any> {
  requireLib();
  let view = await buildView();   // the page's view: a file tagged with another playlist's genre counts as tagged there
  const left = view.art?.left || Object.fromEntries(ART_LEFT.map((k) => [k, 0]));
  const cloud = (view.tracks || []).filter((r: any) => r.art_why === "add" && r.path && r.cloud_only).length;
  const todo: { key: string; path: string; art: string; stamp: string }[] = (view.tracks || [])
    .filter((r: any) => r.art_why === "add" && r.path && !r.cloud_only).map((r: any) => ({ key: r.file, path: r.path, art: r.art, stamp: fileStamp(r.path, true) }));
  if (preview) return { writes: todo.length, wav: todo.filter((x) => path.extname(x.path).toLowerCase() === ".wav").length, left, ...(cloud ? { cloud_only: cloud } : {}) };
  assertScOn();
  TAG_RUN.total = todo.length;
  const pics = new Map<string, Promise<Picture>>();
  const pic = (u: string) => { let q = pics.get(u); if (!q) { q = fetchArt(u); q.catch(() => {}); pics.set(u, q); } return q; };
  let done = 0, offline = 0, failedNet = new Set<string>(), stopped: ReturnType<typeof leaseLost> = null;
  const errors: string[] = [], error_items: ErrorItem[] = [], changed: string[] = [];
  const lease = await fileLease(todo.map((x) => x.path), "art");
  try { for (let i = 0; i < todo.length; i++) {
    if ((stopped = leaseLost(lease))) break;
    const x = todo[i];
    // three different links failing to download in a row, none in between: the network (or
    // SoundCloud) is down. The rest is left for a later run instead of minutes of time-outs.
    if (failedNet.size >= 3) { offline = todo.length - i; TAG_RUN.done = todo.length; break; }
    for (const y of todo.slice(i, i + 3)) pic(y.art);   // three downloads at most
    try { fs.unlinkSync(x.path + ".tmp" + path.extname(x.path)); } catch { /* none: a run cut off before leaves one */ }
    try {
      const got = await pic(x.art);
      failedNet.clear();
      if (fileStamp(x.path) !== x.stamp) changed.push(x.key);
      else { await writePicture(x.path, got); logAction("f:" + x.key, "art", {}, { type: "original", file: x.key, stamp: fileStamp(x.path) }); done++; }
    } catch (e: any) {
      if (e?.code === "art_download" || e?.code === "art_timeout") failedNet.add(x.art); else if (/^art_(http|not_image|too_large)$/.test(e?.code)) failedNet.clear();
      errors.push(`${x.key}: ${e.message}`);
      error_items.push(errItem(x.key, e));
    }
    TAG_RUN.done++;
  } } finally { lease.release(); }
  view = await buildView();
  view.art_report = { done, errors, error_items, changed, total: todo.length, left, art: true, ...(offline ? { offline } : {}),
    ...(cloud ? { cloud_only: cloud } : {}), ...(stopped ? { stopped } : {}) };
  return view;
}

/** The collection files matched to a library's playlist: what that playlist's bulk runs
 *  (Write tags, Convert, WAV to AIFF) work on. The rest of the collection is not this
 *  playlist's to rewrite. */
async function matchedFilesOf(lib: Library): Promise<LocalFile[]> {
  const view = await buildView(lib);
  const fmap = new Map((await scanCollection()).map((f) => [f.name, f]));
  return (view.tracks || []).filter((r: any) => r.file && fmap.has(r.file)).map((r: any) => fmap.get(r.file)!);
}

/** The file conversion rules (Settings › File conversion rules), one per format:
 *  - wav: "aiff" turns every WAV into an AIFF (stored as aiff_auto), "keep" leaves it;
 *  - aiff: "wav" turns every AIFF into a WAV, "keep" leaves it;
 *  - flac, alac: "auto" (the default) an AIFF copy only when the player can't read the file
 *    (Prepare › Convert), "aiff" / "wav" always, "keep" never;
 *  - other (OGG, an odd-rate MP3 or AAC): only when the player can't read it, "aiff" (the default),
 *    "wav" or "keep" — a lossy file gains nothing as a lossless one.
 *  "Always" rules run when a file is moved into the collection and with Apply now (rulesAll). In-place
 *  fixes for the player (depth, rate, the WAV header) keep the format and are not a rule. */
export type ConvertRule = "auto" | "aiff" | "wav" | "keep";
export function convertRules(): { wav: "keep" | "aiff"; aiff: "keep" | "wav"; flac: ConvertRule; alac: ConvertRule; other: "aiff" | "wav" | "keep" } {
  const s = STATE.settings || {}, r: any = s.convert_rules || {};
  // before the rules card (no v) every value meant "only when the player can't read it"
  const lossless = (x: any): ConvertRule => x === "skip" || x === "keep" ? "keep" : r.v === 2 && (x === "aiff" || x === "wav") ? x : "auto";
  const wav = s.aiff_auto ? "aiff" : "keep";
  return { wav, aiff: wav === "keep" && r.aiff === "wav" ? "wav" : "keep", flac: lossless(r.flac), alac: lossless(r.alac),
           other: r.other === "wav" ? "wav" : r.other === "skip" || r.other === "keep" ? "keep" : "aiff" };
}
/** What Convert makes of a file the player can't read at all: "skip" when its rule keeps it. */
const ruleFor = (codec: string): "aiff" | "wav" | "skip" => {
  const r = convertRules(), x = codec === "flac" ? r.flac : codec === "alac" ? r.alac : r.other;
  return x === "keep" ? "skip" : x === "wav" ? "wav" : "aiff";
};
/** The format an "always" rule turns this file into (null: none does), from its extension and codec. */
export function alwaysTarget(name: string, codec: string): "aiff" | "wav" | null {
  const r = convertRules(), ext = path.extname(name).toLowerCase();
  if (ext === ".wav") return r.wav === "aiff" ? "aiff" : null;
  if (ext === ".aif" || ext === ".aiff") return r.aiff === "wav" && codec.startsWith("pcm") ? "wav" : null;
  const x = codec === "flac" ? r.flac : codec === "alac" ? r.alac : "keep";
  return x === "aiff" || x === "wav" ? x : null;
}

// ---------------- originals ----------------

/** Moves a file to the system's trash (Electron's shell.trashItem); none headless. */
let TRASH: ((p: string) => Promise<void>) | null = null;
export function setTrash(fn: ((p: string) => Promise<void>) | null): void { TRASH = fn; }
/** What happens to the original a conversion replaced: kept in the backups (Undo and Restore
 *  originals work), moved to the trash, or deleted. "trash" without a trash keeps it. */
export function originalsPolicy(): "keep" | "trash" | "delete" {
  const v = STATE.settings?.originals;
  return v === "delete" ? "delete" : v === "trash" && TRASH ? "trash" : "keep";
}
/** The original of a finished, checked conversion goes to the trash or away (originalsPolicy not "keep"). */
async function dropOriginal(p: string): Promise<void> {
  try {
    if (originalsPolicy() === "trash") await TRASH!(p);
    else fs.unlinkSync(p);
  } catch (e: any) {
    throw appError("original_drop_failed", "the original could not be moved to the trash or deleted, so it was kept and the converted copy was removed: " + String(e?.message || e), { error: String(e?.code || e?.message || e) });
  }
  COLL_DIRTY = true;
}
/** Convert would touch this file: it won't play as it is, and no "leave it alone" rule covers it. */
function convertWould(f: LocalFile, devKey: string): boolean {
  if (!compatReason(f.fmt, devKey, f.wext)) return false;
  const dev = DEVICES[devKey] || DEVICES["xdj-700"];
  const [codec] = f.fmt;
  const ext = path.extname(f.name).toLowerCase();
  const pcm = codec.startsWith("pcm") && [".wav", ".aiff", ".aif"].includes(ext);
  const same = (codec === "flac" && dev.flac && ext === ".flac") || (codec === "alac" && dev.alac && ext === ".m4a");
  return pcm || same || ruleFor(codec) !== "skip";
}

/** The rate a file goes to for a player: its own when the player takes it, else the highest the
 *  player takes in the same family (44.1 or 48 kHz multiples) that is not above it. */
function targetRate(sr: number, dev: Device): number {
  if (!sr || dev.srs.includes(sr)) return sr || 44100;
  const fam = sr % 48000 === 0 ? 48000 : 44100;
  const ok = dev.srs.filter((x) => x % fam === 0 && x <= sr);
  return ok.length ? Math.max(...ok) : fam;
}
/** A temp WAV with a WAVE_FORMAT_EXTENSIBLE header (ffmpeg writes one for more than 16 bits or
 *  48 kHz) gets the plain PCM header Pioneer players read; the samples and other chunks stay. */
function plainWav(tmp: string): void {
  const t2 = staleGone(tmp + ".tmp.wav");
  try { if (plainPcmCopy(tmp, t2)) fs.renameSync(t2, tmp); } finally { doneTmp(t2); }
}

/** Convert every file of the active library that won't play on the player (compatReason):
 *  - WAV and AIFF in place, with the same name and length, so rekordbox keeps hot cues, grids and
 *    analysis: a lower depth or rate where needed, and a WAV that is only refused for its
 *    WAVE_FORMAT_EXTENSIBLE header gets the plain one (the samples copied byte for byte);
 *  - FLAC and ALAC on a player that reads them, in place in the same format (depth or rate);
 *  - anything the player can't read at all (FLAC, ALAC, OGG, an MP3 or AAC at an odd rate) becomes
 *    an AIFF or a WAV next to it (toCopy, by the convert rules; a "skip" rule leaves it alone):
 *    the name changes, so rekordbox needs its export updated.
 *  The untouched original always goes to the backups first, whatever Settings says about originals
 *  (that rules the "always" rules only); Restore originals brings it back. The run is claimed by
 *  the route (claimTagRun("convert")), so GET /api/tag/progress counts its files. */
export async function convertAll(opts: { only?: string; files?: string[]; picked?: boolean; preview?: boolean } = {}): Promise<any> {
  if (opts.preview) return convertPreview(opts.only, opts.files, opts.picked);
  try {
    const view = await convertRun(opts.only, opts.files, opts.picked);
    TAG_RUN.report = view.convert_report;
    return view;
  } finally { TAG_RUN.running = false; }
}
/** The folders of some files: a file in no playlist lying in one of the open playlist's folders is "near" it, and gets
 *  the playlist's genre and is converted with it (the one rule, in buildView, collectionView and convertFilesOf). */
function dirsOfFiles(files: { path: string }[]): Set<string> {
  return new Set(files.map((f) => path.dirname(f.path)));
}
/** A file Convert works on, and the "library" whose originals folder gets its original: its playlist's, or for a
 *  file in no playlist the stand-in of originals/_loose/ (looseLib). */
interface ConvertFile { f: LocalFile; own: Library; loose: boolean; }
/** The files Convert works on: the open playlist's matched files and the files in no playlist that lie in a folder
 *  of the playlist's files (`near`; `only`: the one
 *  file with that key, which may also be another playlist's, whose originals then go under that playlist).
 *  With a playlist open, `files` cuts that down to the files named. */
async function convertFilesOf(lib: Library, only?: string, files?: string[]): Promise<ConvertFile[]> {
  // the whole collection: the files the request names, whatever playlist they are in
  if (isLooseLib(lib)) return (await namedFiles(files, only)).map((f) => ({ f, own: lib, loose: true }));
  const named = Array.isArray(files) ? new Set(files) : null;
  const cut = (list: ConvertFile[]) => named ? list.filter((x) => named.has(x.f.name)) : list;
  const view = await buildView();   // the page's own view: the open playlist and the files in no playlist
  const fmap = new Map((await scanCollection()).map((f) => [f.name, f]));
  const seen = new Set<string>(), out: ConvertFile[] = [];
  const add = (r: any, own: Library, loose: boolean) => {
    const f = r.file && fmap.get(r.file);
    if (f && !seen.has(f.name)) { seen.add(f.name); out.push({ f, own, loose }); }
  };
  for (const r of view.tracks || []) add(r, lib, false);
  if (only === undefined) { for (const r of view.loose || []) if (r.near) add(r, looseLib(), true); return cut(out); }
  for (const r of view.loose || []) add(r, looseLib(), true);
  const hit = out.filter((x) => x.f.name === only);
  if (hit.length) return cut(hit);
  for (const l of STATE.libraries) {
    if (l === lib || !l.playlist) continue;
    if (((await buildView(l)).tracks || []).some((r: any) => r.file === only)) { add({ file: only }, l, false); if (out.length) return cut(out.filter((x) => x.f.name === only)); }
  }
  throw appError("convert_file_unknown", "this file is not in the collection any more");
}
/** What a run for the player takes, and what its preview counts: one selection, so the two never disagree.
 *  `files` names them (without it: the open scope), `picked` takes each named file from its own playlist.
 *  `todo`: the files it works on, `own`: whose originals folder each one's goes to, `cloud`: those left because they
 *  are only in the cloud, `skipped`: those a "leave it alone" rule leaves. */
async function convertSelection(only?: string, files?: string[], picked?: boolean) {
  const lib = workLib();
  const devKey = DEVICES[STATE.device] ? STATE.device : "xdj-700";
  const matched: ConvertFile[] = picked ? (await pickedRows(files)).map((x) => ({ f: x.f, own: x.lib, loose: x.loose }))
    : await convertFilesOf(lib, only, files);
  const own = new Map(matched.map((x) => [x.f.name, x.own]));
  const cloud = matched.filter(({ f }) => isOnline(f) && !f.unprobed && compatReason(f.fmt, devKey, f.wext)).length;
  const all = matched.map((x) => x.f).filter((f) => !isOnline(f) && compatReason(f.fmt, devKey, f.wext));   // one only in the cloud waits until it is here
  const todo = all.filter((f) => convertWould(f, devKey));
  return { lib, devKey, dev: DEVICES[devKey], own, cloud, todo, skipped: all.length - todo.length };
}
/** how a file is made playable: in place when `pcm` (WAV, AIFF) or `same` (FLAC, ALAC the player reads), else a new
 *  file of another format next to it */
function convertWay(f: LocalFile, dev: Device): { ext: string; pcm: boolean; same: boolean } {
  const [codec] = f.fmt, ext = path.extname(f.name).toLowerCase();
  const pcm = codec.startsWith("pcm") && [".wav", ".aiff", ".aif"].includes(ext);
  const same = (codec === "flac" && dev.flac && ext === ".flac") || (codec === "alac" && dev.alac && ext === ".m4a");
  return { ext, pcm, same };
}
/** free space in the data folder, where the originals are kept; null when it can't be read */
function freeBytes(): number | null {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); const st = (fs as any).statfsSync(DATA_DIR); return Number(st.bavail) * Number(st.bsize); } catch { return null; }
}
/** how many of these files rekordbox has a row for (src/rekordbox.ts): 0 without a database, null when it can't be read */
let RB_KNOWN: ((paths: string[]) => number | null) | null = null;
export function setRbKnown(fn: ((paths: string[]) => number | null) | null): void { RB_KNOWN = fn; }
const rbLost = (paths: string[]): number | null => paths.length && RB_KNOWN ? RB_KNOWN(paths) : 0;

/** POST /api/convert {preview}: what the run would do, nothing written and no run claimed. `same`: files changed in
 *  place, `renamed`: new files by format, `blocked`: files the run would refuse (the new name is taken, or the format
 *  can't be read), `bytes`: the size of the originals that would be added to the backups (`loose_bytes`: of those
 *  in no playlist), `rb_lost`: of the files that get a new name, how many rekordbox has. */
async function convertPreview(only?: string, files?: string[], picked?: boolean): Promise<any> {
  const { lib, dev, own, cloud, todo, skipped } = await convertSelection(only, files, picked);
  let same = 0, blocked = 0, loose = 0, bytes = 0, looseBytes = 0;
  const pairs = new Map<string, { from: string; to: string; n: number }>();
  const taken = new Set<string>(), renamed: string[] = [];
  for (const f of todo) {
    const [codec] = f.fmt, way = convertWay(f, dev), at = own.get(f.name)!;
    if (!codec) { blocked++; continue; }
    let size = 0;
    try { size = fs.statSync(f.path).size; } catch { /* gone: the run says so */ }
    if (way.pcm || way.same) {
      same++;
      // a backup that holds these very bytes already is not written again
      const had = backupThere(at, f.path);
      try { if (had && sameBytes(had, f.path)) size = 0; } catch { /* unreadable: counted */ }
    } else {
      const to = ruleFor(codec) === "wav" ? "WAV" : "AIFF", p = libPath(at, f.name);
      const dst = p.replace(/\.[^./\\]+$/, to === "WAV" ? ".wav" : ".aif");
      const there = to === "WAV" ? [".wav", ".WAV"].some((e) => fs.existsSync(p.replace(/\.[^./]+$/, e))) : asAiffThere(p);
      if (there || taken.has(dst)) { blocked++; continue; }
      taken.add(dst);
      const from = codec === "vorbis" ? "OGG" : codec.startsWith("pcm") ? way.ext.slice(1).toUpperCase() : codec.toUpperCase();
      const pair = pairs.get(from + ">" + to) || { from, to, n: 0 };
      pair.n++;
      pairs.set(from + ">" + to, pair);
      renamed.push(f.path);
    }
    bytes += size;
    if (isLooseLib(at)) { loose++; looseBytes += size; }
  }
  return { total: same + renamed.length, same, renamed: [...pairs.values()], blocked, kept_rules: skipped, cloud_only: cloud,
    loose, bytes, loose_bytes: looseBytes, free_bytes: freeBytes(), backup_dir: backupDir(lib),
    loose_backup_dir: backupDir(looseLib()), rb_lost: rbLost(renamed) };
}

async function convertRun(only?: string, files?: string[], picked?: boolean): Promise<any> {
  const { lib, devKey, dev, own, cloud, todo, skipped } = await convertSelection(only, files, picked);
  const bdir = backupDir(lib);
  let done = 0, aiff = 0, wav = 0, notStarted = 0;
  const errors: string[] = [], error_items: ErrorItem[] = [];
  const fail = (name: string, e: any) => { errors.push(`${name}: ${e.message}`); error_items.push(errItem(name, e)); };
  let loose = 0;
  const undo: HistRef[] = [];
  TAG_RUN.total = todo.length;
  let stopped: ReturnType<typeof leaseLost> = null;
  const lease = await fileLease(todo.map((f) => f.path), "convert");
  CONV = { run: TAG_RUN.run, kind: "player", device: devKey };
  try { for (const [i, f] of todo.entries()) {
    if ((stopped = leaseLost(lease))) break;
    if (TAG_RUN.stop) { notStarted = todo.length - i; break; }   // the user's Stop: between files only
    const lib = own.get(f.name)!;   // whose originals this file's go under
    const isLoose = isLooseLib(lib);
    TAG_RUN.done++;   // counted as it starts: the ring shows the file being worked on
    const why = compatReason(f.fmt, devKey, f.wext)!;
    const [codec, sr, bits] = f.fmt;
    const { ext, pcm, same } = convertWay(f, dev);
    const newSr = targetRate(sr, dev), newBits = Math.min(bits || 16, dev.wavBits);
    if (!codec) { fail(f.name, appError("convert_manual_unknown", "this format can't be read, so it was left as it is")); continue; }
    if (!pcm && !same) {
      const target = ruleFor(codec);   // never "skip" here: convertWould filtered those out
      try {
        const nk = await toCopy(lib, f, newSr, /^(pcm|flac|alac)/.test(codec) ? newBits : 16, target === "wav" ? "wav" : "aiff", { keep: true });
        target === "wav" ? wav++ : aiff++; done++; if (isLoose) loose++;
        const at = libPath(lib, nk);
        undo.push(logAction("f:" + nk, "convert", { to: target === "wav" ? "WAV" : "AIFF" }, { type: "original", file: nk, stamp: fileStamp(at), backup: backupOf(at) }));
      }
      catch (e: any) { fail(f.name, e); }
      continue;
    }
    const tmp = liveTmp(f.path + ".tmp" + ext);
    // `kept`: the backup that holds this original; `extra`: the copy made because the backup there
    // already is another file (it goes again when the conversion fails)
    let kept = "", extra = "", made = false, converted = false;
    let forget = () => {};   // takes back the record of `extra`
    try {
      const had = backupThere(lib, f.path);
      if (!had) {
        const bpath = path.join(backupDir(lib), ...backupKeyFor(f.path).split("/"));
        fs.mkdirSync(path.dirname(bpath), { recursive: true });
        copyPreservingTimes(f.path, bpath);
        kept = bpath; made = true;
      } else if (sameBytes(had, f.path)) { takeTimes(f.path, had); kept = had; }
      else {
        const copy = replacedName(lib, path.basename(f.path));
        forget = conversionFirst(copy, f.path, f.path, f.path);   // in replaced/ only a record says what it is
        kept = extra = copy;
        copyPreservingTimes(f.path, copy);
      }
      if (why === "WAV header") {
        // only the header: the samples and every chunk byte for byte
        if (!plainPcmCopy(f.path, tmp)) throw appError("convert_header_failed", "the WAV header could not be rewritten");
        if ((await audioMd5(tmp)) !== (await audioMd5(f.path))) throw appError("audio_would_change", "audio data would change, left untouched");
      } else if (same) {
        // FLAC / ALAC in their own format; tags and the cover go along
        const s32 = newBits > 16, args = ["-y", "-v", "error", "-nostdin", "-i", f.path, "-map", "0:a:0", "-map", "0:v?", "-c:v", "copy",
          "-map_metadata", "0", "-c:a", codec, "-sample_fmt", codec === "flac" ? (s32 ? "s32" : "s16") : (s32 ? "s32p" : "s16p"),
          ...(s32 ? ["-bits_per_raw_sample", String(newBits)] : []), "-ar", String(newSr), tmp];
        const r = await run(FFMPEG, args, 600000);
        if (r.code !== 0) throw appError("ffmpeg_failed", "ffmpeg: " + r.stderr.slice(0, 200), { error: r.stderr.slice(0, 200) });
        if (Math.abs((await probeDuration(tmp)) - f.dur) > 0.5) throw appError("duration_changed", "duration changed after convert, aborted");
      } else {
        const [artist, title, genre] = f.tags;
        const isAiff = ext === ".aiff" || ext === ".aif";
        const acodec = `pcm_s${newBits <= 16 ? 16 : newBits <= 24 ? 24 : 32}${isAiff ? "be" : "le"}`;
        const args = ["-y", "-v", "error", "-i", f.path, "-map", "0:a",
                      "-c:a", acodec, "-ar", String(newSr), "-map_metadata", "-1"];
        if (!isAiff) args.push(...metaArgs(artist, title, genre)); // RIFF INFO, as writeTags
        args.push(tmp);
        const r = await run(FFMPEG, args, 600000);
        if (r.code !== 0) throw appError("ffmpeg_failed", "ffmpeg: " + r.stderr.slice(0, 200), { error: r.stderr.slice(0, 200) });
        if (Math.abs((await probeDuration(tmp)) - f.dur) > 0.5)
          throw appError("duration_changed", "duration changed after convert, aborted");
        // The ID3 tag (rekordbox reads it) keeps every frame: key, energy, comments.
        // Platinum Notes' marker (PLTN chunk, or GEOB frame) is kept too: its processing
        // is in the samples and survives a change of bit depth or rate, and without the
        // marker it would process the file a second time. Peak chunks are dropped, cue
        // and loop positions only when the sample rate changes.
        const tag = mergedTag(f.path, artist, title, genre);
        const keep = carriedChunks(f.path, false, newSr === sr);
        appendChunks(tmp, tag.length > 10 ? [{ id: isAiff ? "ID3 " : "id3 ", data: tag }, ...keep] : keep);
        if (!isAiff) plainWav(tmp);
      }
      await keepFileMeta(f.path, tmp);
      const was = stamped(f.path), stamp = fileStamp(f.path);
      fs.renameSync(tmp, f.path);
      restamp(f.path, was, made ? [lib.id] : []);
      converted = true;
      noteConversion(kept, f.path, f.path);
      await refreshCache(f.path);
      rbChanged(f.path, stamp);
      undo.push(logAction("f:" + f.name, "convert", { to: path.extname(f.path).slice(1).toUpperCase() }, { type: "original", file: f.name, stamp: fileStamp(f.path), backup: backupId(kept) }));
      done++; if (isLoose) loose++;
    } catch (e: any) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      if (extra && !converted) { try { fs.unlinkSync(extra); } catch { /* it stays: a spare copy */ } forget(); }
      fail(f.name, e);
    } finally { LIVE_TMP.delete(tmp); }
  } } finally { CONV = null; lease.release(); }
  saveState();
  const view = await buildView();
  view.convert_report = { done, aiff, wav, skipped, errors, error_items, backup_dir: bdir, run: TAG_RUN.run,
    ...(loose ? { loose, loose_backup_dir: backupDir(looseLib()) } : {}), ...(only !== undefined || picked || files?.length === 1 ? { undo } : {}),   // one row's file: with every
    // playlist open the page names it by its path
    ...(cloud ? { cloud_only: cloud } : {}), ...(stopped ? { stopped } : {}), ...(notStarted ? { cancelled: true, left: notStarted } : {}) };
  return view;
}

/** An ALAC file as a WAV the in-app preview can play (Chromium has no ALAC decoder): decoded once
 *  into a folder in the system's temp folder, where the last few stay; null when the file is not
 *  ALAC (AAC in an .m4a plays as it is) or can't be decoded. The file itself is only read. */
const PREVIEW_DIR = path.join(os.tmpdir(), "djhq-preview");
export async function previewAs(p: string): Promise<string | null> {
  if (path.extname(p).toLowerCase() !== ".m4a") return null;
  const c = STATE.dur_cache[p] as CacheEntry | undefined;
  const codec = c?.[3]?.[0] || (await probe(p)).fmt[0];
  if (codec !== "alac") return null;
  const st = fs.statSync(p);
  const out = path.join(PREVIEW_DIR, require("crypto").createHash("sha1").update(`${p}|${st.size}|${st.mtimeMs}`).digest("hex").slice(0, 20) + ".wav");
  if (fs.existsSync(out)) { try { fs.utimesSync(out, new Date(), new Date()); } catch { /* ignore */ } return out; }
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  const part = out + ".part.wav";
  const r = await run(FFMPEG, ["-y", "-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-c:a", "pcm_s16le", part], 120000);
  if (r.code !== 0) { try { fs.unlinkSync(part); } catch { /* none */ } return null; }
  fs.renameSync(part, out);
  // the three played last stay
  try {
    const old = fs.readdirSync(PREVIEW_DIR).filter((n) => n.endsWith(".wav") && !n.endsWith(".part.wav"))
      .map((n) => path.join(PREVIEW_DIR, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const q of old.slice(3)) fs.unlinkSync(q);
  } catch { /* another DJ HQ may be tidying too */ }
  return out;
}

/** The AIFF a file of another format becomes ("X.flac" > "X.aif"), and one of that name already there. */
const asAiffKey = (key: string) => key.replace(/\.[^./]+$/, ".aif");
const asAiffThere = (p: string) => [".aif", ".aiff", ".AIF", ".AIFF"].some((e) => fs.existsSync(p.replace(/\.[^./\\]+$/, e)));

/** The names, key and a few more tags of any file (FLAC and OGG keep them as Vorbis comments,
 *  M4A as iTunes atoms), and its front cover, for the ID3 tag of the AIFF it becomes. */
async function sourceTags(p: string, picOut: string): Promise<{ frames: Frame[]; artist: string; title: string; genre: string; key: string }> {
  const r = await run(FFPROBE, ["-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "json", p], 30000);
  let tags: Record<string, string> = {};
  try { const j = JSON.parse(r.stdout); tags = { ...(j.streams?.[0]?.tags || {}), ...(j.format?.tags || {}) }; } catch { /* none */ }
  const get = (...ks: string[]) => { for (const k of ks) { const v = lookupTag(tags, k).trim(); if (v) return v; } return ""; };
  const text = (id: string, v: string): Frame => ({ id, data: Buffer.concat([Buffer.from([0x01, 0xff, 0xfe]), Buffer.from(v, "utf16le"), Buffer.from([0, 0])]) });
  const frames: Frame[] = [];
  const key = get("initialkey", "key", "tkey");
  if (key) frames.push(text("TKEY", key));
  const album = get("album"); if (album) frames.push(text("TALB", album));
  const bpm = get("bpm", "tbpm", "tmpo"); if (/^\d+(\.\d+)?$/.test(bpm)) frames.push(text("TBPM", String(Math.round(Number(bpm)))));
  const year = /^\d{4}/.exec(get("date", "year", "tyer"))?.[0]; if (year) frames.push(text("TYER", year));
  // the cover: the first picture stream, copied as it is
  const pr = await run(FFMPEG, ["-y", "-v", "error", "-nostdin", "-i", p, "-an", "-map", "0:v:0", "-c", "copy", "-f", "image2", picOut], 30000);
  try {
    if (pr.code === 0) {
      const img = fs.readFileSync(picOut), mime = pictureMime(img);
      if (mime) frames.push({ id: "APIC", data: Buffer.concat([Buffer.from([0x00]), Buffer.from(mime + "\0", "latin1"), Buffer.from([0x03, 0x00]), img]) });
    }
  } catch { /* no picture */ } finally { try { fs.unlinkSync(picOut); } catch { /* none */ } }
  return { frames, artist: get("artist"), title: get("title"), genre: get("genre"), key };
}

/** The cover picture embedded in a local audio file, extracted once into DATA_DIR/covers and
 *  reused while the file is unchanged (the cache key carries mtime and size). An empty cache
 *  file remembers that the file has no picture. Null: no picture. */
export async function coverFile(p: string): Promise<string | null> {
  const st = fs.statSync(p);
  const id = require("crypto").createHash("sha1").update(`${p}|${st.size}|${Math.floor(st.mtimeMs)}`).digest("hex").slice(0, 24);
  const dir = path.join(DATA_DIR, "covers");
  const out = path.join(dir, id + ".img");
  try { return fs.statSync(out).size ? out : null; } catch { /* not cached yet */ }
  // only in the cloud: not read for a picture (a page asks for every row's), and the miss isn't kept
  if ((SYNC.avail ? SYNC.avail(p, st) : statAvailability(st)) === "online_only") return null;
  fs.mkdirSync(dir, { recursive: true });
  const tmp = out + ".tmp";
  const r = await run(FFMPEG, ["-y", "-v", "error", "-nostdin", "-i", p, "-an", "-map", "0:v:0", "-c", "copy", "-f", "image2", tmp], 30000);
  try {
    if (r.code === 0 && fs.statSync(tmp).size) { fs.renameSync(tmp, out); return out; }
  } catch { /* no picture */ }
  try { fs.unlinkSync(tmp); } catch { /* none */ }
  try { fs.writeFileSync(out, ""); } catch { /* the miss just isn't cached */ }
  return null;
}

/** One file the player can't read (FLAC, ALAC, OGG, an MP3 or AAC at an odd rate) becomes an AIFF
 *  or a WAV next to it (`fmt`, from the convert rules): `bits` deep at `sr` (the same samples when
 *  neither changes, checked by their MD5), with an ID3v2.3 tag written by DJ HQ (names, key, album,
 *  BPM, year, the cover); a WAV copy also gets the RIFF INFO names rekordbox reads. Then the copy
 *  takes the file's place, the original goes to the backups (Restore originals puts it back and
 *  moves the copy out, as for a WAV made AIFF), and what DJ HQ remembers follows it; aiff_from
 *  records it, so Update a rekordbox export points the tracks at the copy. `keep`: the original
 *  goes to the backups, else to the trash or away (Settings; Convert for a player always keeps it).
 *  Returns the new key. */
async function toCopy(lib: Library, f: LocalFile, sr: number, bits: number, fmt: "aiff" | "wav", o: { keep?: boolean; moving?: boolean } = {}): Promise<string> {
  const keep = o.keep ?? originalsPolicy() === "keep";
  // `key` names the file in the collection; `src` is where it is now: the same file, or a download
  // that goes into the collection already converted (inboxMoveOne, a cloud folder: finishFirst)
  const key = f.name, src = f.path, at = libPath(lib, key);
  const toWav = fmt === "wav";
  const twinThere = toWav
    ? [".wav", ".WAV"].some((e) => fs.existsSync(at.replace(/\.[^./]+$/, e)))
    : asAiffThere(at);
  const label = toWav ? "WAV" : "AIFF";
  if (twinThere) throw appError("aiff_exists", `a ${label} file with this name is already there, so the file was left alone`);
  const before = await probeAudio(src);
  if (!before) throw appError("convert_manual_unknown", "this format can't be read, so it was left as it is");
  const newKey = toWav ? key.replace(/\.[^./]+$/, ".wav") : asAiffKey(key), dst = libPath(lib, newKey);
  const tmp = staleGone(dst + ".tmp" + (toWav ? ".wav" : ".aif"));
  const depth = bits <= 16 ? 16 : bits <= 24 ? 24 : 32;
  const exact = sr === before.sr && depth === before.bits && /^(pcm|flac|alac)/.test(before.codec);
  try {
    const t = await sourceTags(src, dst + ".cover");
    const args = ["-y", "-v", "error", "-nostdin", "-i", src, "-map", "0:a:0", "-c:a", `pcm_s${depth}${toWav ? "le" : "be"}`, "-ar", String(sr), "-map_metadata", "-1"];
    if (toWav) args.push(...metaArgs(t.artist, t.title, t.genre));   // RIFF INFO, as writeTags
    else args.push("-write_id3v2", "0", "-fflags", "+bitexact");
    args.push(tmp);
    const r = await run(FFMPEG, args, 600000);
    if (r.code !== 0) throw appError("ffmpeg_failed", "ffmpeg: " + r.stderr.slice(0, 200), { error: r.stderr.slice(0, 200) });
    const tag = buildId3v23(t.artist, t.title, t.genre, t.frames);
    if (tag.length > 10) appendChunks(tmp, [{ id: toWav ? "id3 " : "ID3 ", data: tag }]);
    if (toWav) plainWav(tmp);   // the plain PCM header Pioneer players read
    const after = await probeAudio(tmp);
    const bad = (why: string) => appError("aiff_check_failed", `the ${label} copy did not come out as planned, so the file was kept: ` + why, { why });
    if (!after || after.sr !== sr || after.bits !== depth || after.ch !== before.ch || Math.abs(after.dur - before.dur) > 0.1) throw bad("format");
    if (exact && (await pcmMd5(src)) !== (await pcmMd5(tmp))) throw bad("audio");
    if (t.key && readKeyInfo(tmp).key !== t.key) throw bad("tag");
    await keepFileMeta(src, tmp, dst);
    try { moveNew(tmp, dst); }
    catch (e: any) { if (e?.code !== "name_taken") throw e; throw appError("aiff_exists", `a ${label} file with this name is already there, so the file was left alone`); }
  } catch (e) {
    doneTmp(tmp);
    throw e;
  } finally { LIVE_TMP.delete(tmp); }
  const was = stamped(src);
  let kept = "", made: string[] = [];
  try {
    if (!keep) await dropOriginal(src);
    else {
      const bpath = path.join(backupDir(lib), ...backupKeyFor(at).split("/")), had = backupThere(lib, at);
      fs.mkdirSync(path.dirname(bpath), { recursive: true });
      const to = had ? replacedName(lib, path.basename(at)) : bpath;
      const forget = conversionFirst(to, at, dst, src);
      try { backupMove(src, to); } catch (e) { forget(); throw e; }
      kept = to;
      if (!had) made = [lib.id];
    }
  } catch (e: any) {
    if (e?.code === "original_drop_failed") { try { fs.unlinkSync(dst); } catch { /* ignore */ } throw e; }
    try { fs.unlinkSync(dst); } catch { /* ignore */ }
    throw appError("aiff_backup_failed", `the original could not be moved to the backups, so it was kept and the ${label} copy was removed: ` + String(e?.message || e), { error: String(e?.code || e?.message || e) });
  }
  convertedStamp(src, dst, was, made);
  renameRecords(lib, key, newKey, !!o.moving);
  lib.aiff_from = { ...(lib.aiff_from || {}), [key]: newKey };
  if (kept) noteConversion(kept, at, dst);
  delete STATE.dur_cache[src]; delete STATE.dur_cache[at];
  await refreshCache(dst);
  saveState();
  // `moving`: rekordbox never saw the file under its collection name, only the move tells it where
  // the download went (RB_HOOK); a rename from here could take the row of an earlier file of the name
  if (src === at) { movedFiles([{ from: at, to: dst, kind: "convert" }]); if (!o.moving) rbFollow(at, dst); }
  return newKey;
}

// ---------------- WAV to AIFF ----------------

/** The PCM codecs a WAV may have to become an AIFF, and the AIFF codec each becomes: the
 *  same samples in big-endian order. Nothing else is converted (float, 8 bit, compressed). */
const AIFF_CODEC: Record<string, string> = { pcm_s16le: "pcm_s16be", pcm_s24le: "pcm_s24be", pcm_s32le: "pcm_s32be",
  pcm_f32le: "pcm_f32be", pcm_f64le: "pcm_f64be" };   // float: the same samples in an AIFF-C file
/** What ffprobe says about a file's first audio stream: codec, rate, bit depth, channels, duration, names. */
async function probeAudio(p: string): Promise<{ codec: string; sr: number; bits: number; ch: number; dur: number; tags: [string, string, string] } | null> {
  const r = await run(FFPROBE, ["-v", "error", "-select_streams", "a:0", "-show_entries",
    "stream=codec_name,sample_rate,bits_per_sample,bits_per_raw_sample,channels:stream_tags=artist,title,genre:format=duration:format_tags=artist,title,genre",
    "-of", "json", p], 30000);
  try {
    const j = JSON.parse(r.stdout), st = j.streams?.[0];
    if (!st) return null;
    const tags = { ...(j.format?.tags || {}), ...(st.tags || {}) };
    return { codec: st.codec_name || "", sr: parseInt(st.sample_rate || "0", 10) || 0,
             bits: Number(st.bits_per_sample) || Number(st.bits_per_raw_sample) || 0, ch: Number(st.channels) || 0,
             dur: parseFloat(j.format?.duration || "0") || 0,
             tags: [lookupTag(tags, "artist"), lookupTag(tags, "title"), lookupTag(tags, "genre")] };
  } catch { return null; }
}
/** MD5 of the decoded audio as 32-bit samples: the same for a WAV and its AIFF copy exactly when
 *  every sample is the same (a plain "-f md5" decodes to 16 bit and misses the low byte of a 24-bit sample). */
async function pcmMd5(p: string, as = "pcm_s32le"): Promise<string> {
  const r = await run(FFMPEG, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-c:a", as, "-f", "md5", "-"], 600000);
  return r.code === 0 ? r.stdout.trim() : "";
}
const isRiffWave = (p: string) => {
  try { const fd = fs.openSync(p, "r"); const b = Buffer.alloc(12); fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
        return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE"; } catch { return false; }
};
/** the AIFF a WAV key becomes, and an AIFF of that name already there ("X.aif" or "X.aiff") */
const aiffKey = (key: string) => key.replace(/\.wav$/i, ".aif");
const aiffThere = (p: string) => [".aif", ".aiff", ".AIF", ".AIFF"].some((e) => fs.existsSync(p.replace(/\.wav$/i, e)));
/** Why a WAV of the library can't become an AIFF now (null: it can): its format, or an AIFF with its name. */
const isWav = (f: LocalFile) => path.extname(f.name).toLowerCase() === ".wav";
/** Why a file an "always" rule names stays as it is (null: it can be converted). */
function ruleSkip(f: LocalFile): "format" | "exists" | null {
  if (isWav(f)) return aiffSkip(f);
  if (!f.fmt[0]) return "format";
  const t = alwaysTarget(f.name, f.fmt[0]);
  const there = t === "wav" ? [".wav", ".WAV"].some((e) => fs.existsSync(f.path.replace(/\.[^./]+$/, e))) : asAiffThere(f.path);
  return there ? "exists" : null;
}
function aiffSkip(f: LocalFile): "format" | "exists" | null {
  if (!AIFF_CODEC[f.fmt[0]]) return "format";
  return aiffThere(f.path) ? "exists" : null;
}
/** The error that says why a WAV stays WAV for its format: float audio in words, else the codec. */
function aiffFormatError(codec: string): Error {
  const fl = /^pcm_f(\d+)/.exec(codec);
  if (fl) return appError("aiff_float", `this file holds ${fl[1]}-bit float audio, which most players cannot play, so it was left as WAV. If Prepare for player lists it as not playable, use Convert there first, then convert to AIFF again`, { bits: Number(fl[1]) });
  return appError("aiff_format", `${codec} audio stays WAV: only WAV files with 16, 24 or 32-bit integer samples are converted`, { codec });
}
const aiffExistsError = () => appError("aiff_exists", "an AIFF file with this name is already there, so the WAV was left alone");

/** Move a file into the backups (or out of them), never over one (moveNew). */
function backupMove(src: string, dst: string): void {
  moveNew(src, dst);
  COLL_DIRTY = true;
}
/** A free name in originals/<lib>/replaced/ for `base` (" (2)", " (3)" … when taken), the folder made. */
function replacedName(lib: Library, base: string): string {
  const keep = freeName(path.join(backupDir(lib), "replaced"), base);
  dropConversions((id) => id === backupId(keep));   // a record left of a file that is gone is not this one's
  dropPutAway((id) => id === backupId(keep));
  return keep;
}
function freeName(dir: string, base: string): string {
  fs.mkdirSync(dir, { recursive: true });
  let keep = path.join(dir, base);
  for (let i = 2; fs.existsSync(keep); i++) keep = path.join(dir, base.replace(/(\.[^.]+)$/, ` (${i})$1`));
  return keep;
}

/** One WAV of the library becomes an AIFF: the same samples (pcm_sNNle to pcm_sNNbe, same rate,
 *  depth and channels; nothing is ever resampled or changed in depth), its names and every other
 *  ID3 frame (key, comments, Platinum Notes' mark, cover) as an ID3v2.3 tag written by DJ HQ, the
 *  LIST/INFO fields the tag lacks as frames, Platinum Notes' PLTN chunk, the file's dates and
 *  extended attributes. Written to "X.aif.tmp.aif" and checked before the WAV goes: decoded audio
 *  (32-bit MD5), format, duration, the names ffprobe reads and the key / picture / mark DJ HQ
 *  reads. Then the AIFF takes the WAV's place, the WAV goes to the backups (originals/<lib>/<key>,
 *  so Restore originals can put it back; an older backup of that key is kept), and everything
 *  DJ HQ remembers about the file follows it. On any doubt the WAV stays and the copy is
 *  deleted. Returns the new key. */
export async function wavToAiff(lib: Library, key: string, o: { from?: string; moving?: boolean } = {}): Promise<string> {
  // `key` names the WAV in the collection; `src` is where it is now: there, or (o.from) a download
  // that goes into the collection as the finished AIFF (inboxMoveOne, a cloud folder: finishFirst)
  const at = libPath(lib, key), src = o.from || at;
  if (path.extname(at).toLowerCase() !== ".wav" || path.extname(src).toLowerCase() !== ".wav") throw appError("aiff_format", "only WAV files are converted", { codec: path.extname(src).slice(1) || "?" });
  const before = await probeAudio(src);
  const be = before && isRiffWave(src) ? AIFF_CODEC[before.codec] : undefined;
  if (!before || !be) throw aiffFormatError(before?.codec || "unknown");
  if (aiffThere(at)) throw appError("aiff_exists", "an AIFF file with this name is already there, so the WAV was left alone");
  const newKey = aiffKey(key), dst = libPath(lib, newKey);
  const tmp = staleGone(dst + ".tmp.aif");
  const fail = (why: string) => appError("aiff_check_failed", "the AIFF copy did not match the WAV, so the WAV was kept: " + why, { why });
  // float audio is compared as float (as 32-bit integers it would be clipped and rounded)
  const md5As = /^pcm_f/.test(before.codec) ? before.codec : "pcm_s32le";
  try {
    const r = await run(FFMPEG, ["-y", "-v", "error", "-nostdin", "-i", src, "-map", "0:a:0", "-c:a", be,
      "-map_metadata", "-1", "-write_id3v2", "0", "-fflags", "+bitexact", tmp], 600000);
    if (r.code !== 0) throw appError("ffmpeg_failed", "ffmpeg: " + r.stderr.slice(0, 200), { error: r.stderr.slice(0, 200) });
    // the names rekordbox showed for the WAV (its LIST/INFO first, as ffprobe reads it), every other frame carried
    const [artist, title, genre] = before.tags;
    const tag = mergedTag(src, artist, title, genre);
    const have = carriedFrames(src, []).map((f) => f.id);
    const extra = infoAsFrames(src, have);
    const full = extra.length ? buildId3v23(artist, title, genre, [...carriedFrames(src, ["TPE1", "TIT2", "TCON"].filter((_, i) => [artist, title, genre][i])), ...extra]) : tag;
    const pltn = carriedChunks(src, true, true).filter((c) => c.id === "PLTN");
    const wrote = full.length > 10;
    appendChunks(tmp, [...(wrote ? [{ id: "ID3 ", data: full }] : []), ...pltn]);
    if (process.env.DJHQ_TEST_AIFF_CORRUPT === "1") {   // tests: a copy whose audio differs must never replace the WAV
      const fd = fs.openSync(tmp, "r+"); const b = Buffer.alloc(1); const at = Math.floor(fs.fstatSync(fd).size / 2);
      fs.readSync(fd, b, 0, 1, at); b[0] ^= 0x01; fs.writeSync(fd, b, 0, 1, at); fs.closeSync(fd);
    }
    // the check, before anything is removed
    const after = await probeAudio(tmp);
    if (!after || after.codec !== be || after.sr !== before.sr || after.bits !== before.bits || after.ch !== before.ch
        || Math.abs(after.dur - before.dur) > 0.05) throw fail("format");
    const [m1, m2] = [await pcmMd5(src, md5As), await pcmMd5(tmp, md5As)];
    if (!m1 || m1 !== m2) throw fail("audio");
    // (a name the WAV shows none for comes from its ID3 chunk, carried as it is)
    if (after.tags.some((v, i) => !!before.tags[i].trim() && v.trim() !== before.tags[i].trim())) throw fail("names");
    const k1 = readKeyInfo(src), k2 = readKeyInfo(tmp);
    if ((wrote && k2.ver !== 3) || k1.key !== k2.key || !!k1.pic !== !!k2.pic || k1.pn !== k2.pn) throw fail("tag");
    await keepFileMeta(src, tmp, dst);
    try { moveNew(tmp, dst); }
    catch (e: any) { if (e?.code !== "name_taken") throw e; throw aiffExistsError(); }
  } catch (e) {
    doneTmp(tmp);
    throw e;
  } finally { LIVE_TMP.delete(tmp); }
  // the WAV to the backups: only then is it gone from the library. A backup of this key that is
  // there already is never thrown away, and the WAV just converted is never dropped unless the
  // backup is the same file byte for byte (the same samples may sit behind another header or tags):
  // - the backup is the WAV of an earlier conversion of this name (aiff_from), so this WAV is a
  //   later file (a new download of the same name): it becomes the backup, the older one goes to replaced/;
  // - otherwise the backup is the original a Convert on the Prepare page kept: it stays the backup
  //   (Restore originals puts that original back) and this WAV goes to replaced/.
  const was = stamped(src);
  let made: string[] = [];
  let kept = "";   // the file that holds this WAV's original afterwards ("": it was not kept)
  /** the WAV to `to` in the backups, recorded first */
  const into = (to: string) => {
    const forget = conversionFirst(to, at, dst, src);
    try { backupMove(src, to); } catch (e) { forget(); throw e; }
  };
  try {
    const bpath = path.join(backupDir(lib), ...backupKeyFor(at).split("/")), had = backupThere(lib, at);
    if (originalsPolicy() !== "keep") await dropOriginal(src);
    else if (!had) {
      fs.mkdirSync(path.dirname(bpath), { recursive: true });
      into(bpath);
      kept = bpath; made = [lib.id];
    } else if (sameBytes(had, src)) {
      const forget = conversionFirst(had, at, dst);
      try { takeTimes(src, had); fs.unlinkSync(src); } catch (e) { forget(); throw e; }
      kept = had;
    } else if (lib.aiff_from?.[key]) {
      // the older original goes to replaced/, listed there by its record (one is made if it had none)
      const keep = replacedName(lib, path.basename(had));
      const forget = recordFirst(() => {
        if (STATE.conversions?.[backupId(had)]) moveConversion(had, keep); else noteConversion(keep, at, at, had);
      }, () => { moveConversion(keep, had); });
      try {
        backupMove(had, keep);
        try { fs.mkdirSync(path.dirname(bpath), { recursive: true }); into(bpath); }
        catch (e) { try { backupMove(keep, had); } catch { /* ignore */ } throw e; }
      } catch (e) { forget(); throw e; }
      const older = STATE.conversions?.[backupId(keep)];
      if (older) delete older.pending;
      kept = bpath; made = [lib.id];
    } else {
      const to = replacedName(lib, path.basename(at));
      into(to);
      kept = to;
    }
  } catch (e: any) {
    try { fs.unlinkSync(dst); } catch { /* ignore */ }
    if (e?.code === "original_drop_failed") throw e;
    throw appError("aiff_backup_failed", "the WAV could not be moved to the backups, so it was kept and the AIFF copy was removed: " + String(e?.message || e), { error: String(e?.code || e?.message || e) });
  }
  convertedStamp(src, dst, was, made);
  renameRecords(lib, key, newKey, !!o.moving);
  lib.aiff_from = { ...(lib.aiff_from || {}), [key]: newKey };
  if (kept) noteConversion(kept, at, dst);
  delete STATE.dur_cache[src]; delete STATE.dur_cache[at];
  await refreshCache(dst);
  saveState();
  if (src === at) { movedFiles([{ from: at, to: dst, kind: "convert" }]); if (!o.moving) rbFollow(at, dst); }   // `moving`: as in toCopy
  return newKey;
}

/** Convert WAV files to AIFF for the active library. `preview`: nothing is written; {wav, convert,
 *  skip: {format, exists}, bytes (of the WAVs that would go to the backups), free_bytes (in the data
 *  folder), backup_dir}. The run (claimed by the route: claimTagRun("aiff")) goes through every WAV
 *  with wavToAiff, skips one that changed on disk since the scan, and reports in view.aiff_report
 *  (also TAG_RUN.report): {aiff: true, done, total, kept: the WAVs left as they are and why, errors,
 *  error_items, changed, backup_dir}. */
export async function aiffAll(opts: { preview?: boolean; files?: string[]; only?: string } = {}): Promise<any> {
  if (opts.preview) return aiffRun(true, opts.files, opts.only);
  try {
    const view = await aiffRun(false, opts.files, opts.only);
    TAG_RUN.report = view.aiff_report;
    return view;
  } finally { TAG_RUN.running = false; }
}
async function aiffRun(preview: boolean, files?: string[], only?: string): Promise<any> {
  const lib = workLib();
  const matched = isLooseLib(lib) ? await namedFiles(files, only) : await matchedFilesOf(lib);
  // a file only in the cloud waits until it is on this computer (converting it would download it)
  const cloud = matched.filter((f) => isOnline(f) && alwaysTarget(f.name, f.fmt[0] || "")).length;
  const wavs = matched.filter((f) => !isOnline(f) && alwaysTarget(f.name, f.fmt[0] || ""));
  const bdir = backupDir(lib);
  if (preview) {
    const skip = { format: 0, exists: 0 };
    const kept: ErrorItem[] = [];   // which files stay as they are and why (at most 200)
    let convert = 0, bytes = 0;
    const renamed: string[] = [];   // every converted file gets a new name
    for (const f of wavs) {
      const why = ruleSkip(f);
      if (why) {
        skip[why]++;
        if (kept.length < 200) kept.push(errItem(f.name, why === "format" ? (isWav(f) ? aiffFormatError(f.fmt[0] || "unknown") : appError("convert_manual_unknown", "this format can't be read, so it was left as it is")) : isWav(f) ? aiffExistsError() : appError("aiff_exists", "a file with the new name is already there, so the file was left alone")));
        continue;
      }
      convert++;
      renamed.push(f.path);
      try { bytes += fs.statSync(f.path).size; } catch { /* gone */ }
    }
    return { wav: wavs.length, convert, skip, kept, bytes, free_bytes: freeBytes(), backup_dir: bdir, originals: originalsPolicy(), rb_lost: rbLost(renamed), ...(cloud ? { cloud_only: cloud } : {}) };
  }
  TAG_RUN.total = wavs.length;
  const stamps = new Map(wavs.map((f) => [f.path, fileStamp(f.path, true)]));
  let done = 0, notStarted = 0, stopped: ReturnType<typeof leaseLost> = null;
  const kept: ErrorItem[] = [], errors: string[] = [], error_items: ErrorItem[] = [], changed: string[] = [];
  const lease = await fileLease(wavs.map((f) => f.path), "aiff");
  CONV = { run: TAG_RUN.run, kind: "rules" };
  try { for (const [i, f] of wavs.entries()) {
    if ((stopped = leaseLost(lease))) break;
    if (TAG_RUN.stop) { notStarted = wavs.length - i; break; }   // the user's Stop: between files only
    const stamp = stamps.get(f.path);
    if (isWav(f)) try { const t = aiffKey(f.path) + ".tmp.aif"; if (!LIVE_TMP.has(t)) fs.unlinkSync(t); } catch { /* none: a run cut off before leaves one */ }
    const target = alwaysTarget(f.name, f.fmt[0] || "");
    if (fileStamp(f.path) !== stamp) changed.push(f.name);
    else if (target) try {
      const keepOrig = originalsPolicy() === "keep";
      if (isWav(f)) {
        const nk = await wavToAiff(lib, f.name);
        const at = libPath(lib, nk);
        logAction("f:" + nk, "aiff", { from: path.basename(f.name) }, keepOrig ? { type: "original", file: nk, stamp: fileStamp(at), backup: backupOf(at) } : undefined);
      } else {
        const why = ruleSkip(f);
        if (why === "exists") throw appError("aiff_exists", "a file with the new name is already there, so the file was left alone");
        const [codec, sr, bits] = f.fmt;
        const nk = await toCopy(lib, f, sr || 44100, /^(pcm|flac|alac)/.test(codec) ? bits || 16 : 16, target);
        logAction("f:" + nk, "convert", { to: target.toUpperCase() });
      }
      done++;
    } catch (e: any) {
      if (e?.code === "aiff_format" || e?.code === "aiff_float" || e?.code === "aiff_exists") kept.push(errItem(f.name, e));
      else { errors.push(`${f.name}: ${e.message}`); error_items.push(errItem(f.name, e)); }
    }
    TAG_RUN.done++;
  } } finally { CONV = null; lease.release(); }
  const view = await buildView();
  view.aiff_report ={ aiff: true, done, total: wavs.length, kept, errors, error_items, changed, backup_dir: bdir, run: TAG_RUN.run,
    ...(cloud ? { cloud_only: cloud } : {}), ...(stopped ? { stopped } : {}), ...(notStarted ? { cancelled: true, left: notStarted } : {}) };
  return view;
}

/** Copy backed-up originals back into the library folder (backups are kept). A WAV that Convert
 *  WAV files to AIFF made an AIFF of is an undo of that: the WAV comes back, the AIFF goes to
 *  originals/<lib>/replaced/ (nothing is deleted; Clean up frees it), and what DJ HQ remembers
 *  about the AIFF (pins, found, edits) moves back to the WAV. */
/** what a restore set aside, and whether it made the file: `was` the copy of the file that was in the
 *  original's place, `set` the converted file it moved out ("" for none), `made`: nothing was there */
interface Restored { was: string; set: string; made: boolean; }
/** the records restoreEntry wrote for what it set aside, forgotten once something else holds those files (a history
 *  line, or the caller's word that they are not wanted) */
function forgetAsides(left: { was: string; set: string }): void {
  const ids = [left.was, left.set].filter(Boolean).map(backupId);
  dropPutAway((id) => ids.includes(id));
}
/** one backup back into the library (restoreAll, or a file's history). A file there with the
 *  original's size and time is left as it is; any other file in its place is copied to replaced/
 *  first, and that copy goes again when restoring fails */
function restoreEntry(lib: Library, [, src, dst, aiff]: [string, string, string, [string, string] | null]): Restored {
  checkWritable(dst, rootOf(dst) ? [] : legacyDirs(lib));
  const had = fs.existsSync(dst), same = had && sameStamp(src, dst);
  let copy = "", set = "", wrote = false;
  try {
    if (!same) {
      if (had) { const to = replacedName(lib, path.basename(dst)); putAway(dst, to, { kind: "replaced", run: newRun("move"), from: dst }, moveNew); copy = to; }
      copyNew(src, dst);
      wrote = true;
    }
    if (aiff) { const to = replacedName(lib, path.basename(aiff[1])); putAway(aiff[1], to, { kind: "replaced", run: newRun("move"), from: aiff[1] }); set = to; }
  } catch (e) {
    try {
      if (wrote) fs.unlinkSync(dst);
      if (copy) takeOut(copy, dst, () => moveNew(copy, dst));
    } catch { /* another file is at its place by now: what was moved aside stays listed in Restore originals */ }
    throw e;
  }
  if (!same) { delete STATE.dur_cache[dst]; COLL_DIRTY = true; }
  // what is there now is surely the file this backup is of
  for (const id of backupIdOf(src)) setStamp(id, dst, exactStamp(dst));
  const out = { was: copy, set, made: wrote && !had };
  if (!aiff) { if (!same) rbChanged(dst); return out; }
  renameRecords(lib, aiff[0], dst);
  delete STATE.dur_cache[aiff[1]];
  movedFiles([{ from: libPath(lib, aiff[0]), to: dst, kind: "convert" }]);
  rbFollow(libPath(lib, aiff[0]), dst);
  return out;
}
/** Undo of Restore originals (a file's history): the converted file comes back to its place, what the
 *  restore wrote over comes back too, and what DJ HQ remembers follows. Nothing is deleted that no
 *  backup holds: a file that is no longer the original the restore put there (edited since) is
 *  copied to replaced/ first. */
function undoRestore(u: any): void {
  const lib = backupLibs().find((l) => l.id === u.lib) || workLib();
  const dst = String(u.file), name = path.basename(dst), aiff = u.set ? String(u.aiff) : "";
  if (!fs.existsSync(dst)) throw appError("undo_file_gone", `${name}: no longer in the collection`, { name });
  if ([u.was, u.set].some((p) => p && !fs.existsSync(p))) throw appError("undo_no_backup", `${name}: there is no backup of it`, { name });
  if (aiff && fs.existsSync(aiff)) throw appError("name_taken", `${path.basename(aiff)}: a file with this name is already in the collection`, { name: path.basename(aiff) });
  for (const p of [dst, aiff]) if (p) checkWritable(p, rootOf(p) ? [] : legacyDirs(lib));
  if (aiff) copyNew(u.set, aiff);
  let aside = "";   // what was at `dst`, moved to replaced/
  try {
    if (u.was) {
      const to = replacedName(lib, name);
      putAway(dst, to, { kind: "replaced", run: newRun("move"), from: dst }, moveNew); aside = to;
      copyNew(u.was, dst);
    } else if (u.made) {
      // the restore made this file: it goes again (into replaced/ when it is not the kept original any more)
      if (fs.existsSync(u.orig) && sameBytes(u.orig, dst)) fs.unlinkSync(dst); else putAway(dst, replacedName(lib, name), { kind: "replaced", run: newRun("move"), from: dst });
    }
  } catch (e) {
    if (aside) try { takeOut(aside, dst, () => moveNew(aside, dst)); }
    catch { /* another file is at its place by now: Restore originals lists what was moved aside */ }
    if (aiff) try { fs.unlinkSync(aiff); } catch { /* the backup holds it */ }
    throw e;
  }
  // the kept original's own duplicate goes; one edited since stays in replaced/
  if (aside && fs.existsSync(u.orig) && sameBytes(u.orig, aside)) try { fs.unlinkSync(aside); forgetAsides({ was: aside, set: "" }); } catch { /* it stays: a spare copy */ }
  for (const p of [u.was, u.set]) if (p) try { fs.unlinkSync(p); } catch { /* it stays: a spare copy */ }
  delete STATE.dur_cache[dst];
  COLL_DIRTY = true;
  if (!aiff) { if (u.was) rbChanged(dst); return; }
  renameRecords(lib, dst, aiff);
  delete STATE.dur_cache[aiff];
  movedFiles([{ from: dst, to: aiff, kind: "convert" }]);
  rbFollow(dst, aiff);
}
/** POST /api/restore. Without `ids`: every original of the open playlist that mirrors its folders.
 *  With `ids` (of backupsView): exactly those, of any playlist, as far as Undo can put them back.
 *  An id is only ever looked up in the list, never made into a path */
export async function restoreAll(ids?: unknown): Promise<any> {
  if (ids !== undefined && !(Array.isArray(ids) && ids.every((i) => typeof i === "string")))
    throw appError("bad_request", "ids must be a list of originals");
  type Job = { lib: Library; name: string; paths: (string | null)[]; entry: () => [string, string, string, [string, string] | null] | null; put?: BackupItem };
  let jobs: Job[];
  if (ids === undefined) {
    const lib = workLib();
    jobs = restorable(lib).map((e) => ({ lib, name: e[0], paths: [e[2], e[3] ? e[3][1] : null], entry: () => e }));
  } else {
    const all = new Map<string, { lib: Library; it: BackupItem }>();
    for (const { lib, items } of keptByLib()) for (const it of items) if (!all.has(it.id)) all.set(it.id, { lib, it });
    jobs = [...new Set(ids as string[])].flatMap((id): Job[] => {
      const found = all.get(id);
      if (!found || found.it.state !== "can") return [];
      const { lib, it } = found;
      if (it.put) return [{ lib, name: collDisplay(it.dst!), paths: [it.dst], entry: () => null, put: it }];
      // asked again when its turn comes: one restored just before it may have taken its place
      const entry = (): [string, string, string, [string, string] | null] | null => {
        const now = backupItem(lib, it.src, it.key, it.rec);
        return now.state === "can" ? ["", now.src, now.dst!, now.aiff] : null;
      };
      return [{ lib, name: collDisplay(it.dst!), paths: [it.dst, it.aiff ? it.aiff[1] : null], entry }];
    });
  }
  let done = 0, aiff_undone = 0;
  const errors: string[] = [], error_items: ErrorItem[] = [];
  const lease = await fileLease(jobs.flatMap((j) => j.paths), "restore");
  try { for (const job of jobs) {
    try {
      lease.check();
      if (job.put) { if (putBack(job.put)) done++; continue; }
      const entry = job.entry();
      if (!entry) continue;
      const [, orig, dst, aiff] = entry, left = restoreEntry(job.lib, entry);
      if (aiff) aiff_undone++;
      done++;
      // what it set aside can come back from the file's history
      if (left.was || left.set || left.made) {
        logAction("f:" + dst, "restore", { file: path.basename(dst) }, { type: "restore", lib: job.lib.id, file: dst, orig, aiff: aiff?.[1], ...left, stamp: fileStamp(dst) });
        forgetAsides(left);
        saveState();
      }
    } catch (e: any) {
      errors.push(`${job.name}: ${e.message}`);
      error_items.push(errItem(job.name, e));
    }
  } } finally { lease.release(); }
  saveState();
  const view = await buildView();
  view.restore_report = { done, aiff_undone, errors, error_items };
  return view;
}

/** A deleted or replaced file back where it was, never over a file (asked again here: one restored just before may
 *  have taken its place). What DJ HQ remembered of a deleted one comes back with it; a replaced one is never pinned
 *  to its track again. The history's Undo of it goes: there is nothing left for it to move */
function putBack(it: BackupItem): boolean {
  const now = putItem(it.src, it.put!);
  if (now.state !== "can" || !fs.existsSync(it.src)) return false;
  const to = now.dst!;
  backInPlace(it.src, to);
  delete STATE.dur_cache[to];
  if (it.put!.kind === "deleted" && it.put!.snap) putSnap(it.put!.snap);
  const was = path.resolve(it.src);
  for (const list of Object.values(STATE.history || {}))
    for (const e of list) {
      const u = e.undo;
      if (!u || e.undone) continue;
      if (u.type === "deleted" && path.resolve(String(u.at)) === was) delete e.undo;
      else if (u.type === "move" && Array.isArray(u.kept) && path.resolve(String(u.kept[1])) === was) delete u.kept;
    }
  return true;
}
/** there is certainly no file at `p`: not one that only can't be looked at now (a folder's permissions) */
function deleted(p: string): boolean {
  try { fs.lstatSync(p); return false; } catch (e: any) { return e?.code === "ENOENT" || e?.code === "ENOTDIR"; }
}
/** Backups in the folders of `lib` were deleted (all of them, or some before an error), and their
 *  names go to other files: nothing may lead to one that is gone. Its conversion record goes, and so
 *  does an Undo that needs it (one that names no backup: when no playlist has one for its file any
 *  more); the Undo of a move stays, without the file that move had replaced.
 *  What leads to a backup that is still there stays (the caller saves the state). */
function forgetBackups(lib: Library): void {
  const folders = backupDirs(lib).map((d) => path.resolve(d) + path.sep);
  const gone = (p: unknown) => typeof p === "string" && !!p && folders.some((f) => path.resolve(p).startsWith(f)) && deleted(p);
  dropConversions((id) => gone(backupPath(id)));
  dropPutAway((id) => gone(backupPath(id)));
  for (const wav of Object.keys(lib.aiff_from || {})) if (backupDirs(lib).every((d) => deleted(path.join(d, ...backupKeyFor(wav).split("/")))) && !backupIds(lib).some((id) => backupsAt(id, wav).length)) delete lib.aiff_from![wav];
  if (lib.aiff_from && !Object.keys(lib.aiff_from).length) { if (isLooseLib(lib)) STATE.loose_aiff_from = undefined; else delete lib.aiff_from; }
  // no backup left that a record says what file it is of
  for (const id of backupIds(lib)) {
    const { files: stamps, ...rest } = STATE.backups_of?.[id] || {};
    if (stamps) STATE.backups_of = { ...STATE.backups_of, [id]: rest };
  }
  // what restoreOriginal would find for a file now, or might once it can look there again (a folder
  // it may not read, a music folder that is away)
  const kept = Object.entries(STATE.conversions || {}).filter(([id]) => !deleted(backupPath(id))).map(([, c]) => c);
  const backed = backupLibs().map((l) => ({ l, found: restorable(l),
    there: (p: string) => backupDirs(l).some((d) => !deleted(path.join(d, ...backupKeyFor(p).split("/")))) }));
  const served = (file: string): boolean => backed.some(({ l, found, there }) => {
    const p = libPath(l, file);
    return kept.some((c) => c.to === p || c.from === p) || there(p) || !!mirrored(found, file, p)
      || Object.entries(l.aiff_from || {}).some(([was, now]) => now === p && there(was));
  });
  for (const list of Object.values(STATE.history || {})) {
    for (const e of list) {
      const u = e.undo;
      if (!u || e.undone) continue;
      if (u.type === "original" ? (typeof u.backup === "string" ? gone(backupPath(u.backup)) : !served(String(u.file)))
        : u.type === "tags" ? gone(u.before)
        : u.type === "restore" ? gone(u.was) || gone(u.set) || gone(u.orig)
        : (u.type === "deleted" || u.type === "sync") && gone(u.at)) delete e.undo;
      else if (u.type === "move" && Array.isArray(u.kept) && gone(u.kept[1])) { delete u.kept; u.lost = true; }   // said when it is asked
    }
  }
}
/** Delete every backup of the active library (originals/<lib>/, including replaced/, and the
 *  folders of the libraries joined into it), but for what Restore has no place for (unplaced).
 *  `loose`: those of the files in no playlist instead (originals/_loose/), which no playlist's Clean up touches. */
export async function cleanBackups(opts: { loose?: boolean } = {}): Promise<any> {
  const lib = opts.loose ? looseLib() : workLib();
  let files = 0, freed = 0;
  const stays = unplaced(lib);
  /** true: the folder is empty now, and gone */
  const clean = (d: string): boolean => {
    let empty = true;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!clean(p)) empty = false; }
      else if (stays.has(p)) empty = false;
      else { freed += fs.statSync(p).size; files++; fs.rmSync(p, { force: true }); }
    }
    if (empty) fs.rmSync(d, { recursive: true, force: true });
    return empty;
  };
  try {
    for (const bdir of backupDirs(lib)) if (fs.existsSync(bdir)) clean(bdir);
  } finally {   // one that fails half way has deleted some of them too
    forgetBackups(lib);
    saveState();
  }
  const view = await buildView();
  view.clean_report = { freed_bytes: freed, files };
  return view;
}

export const sameDir = (a: string, b: string) => {
  try { return fs.realpathSync(a) === fs.realpathSync(b); } catch { return path.resolve(a) === path.resolve(b); }
};
const insideDir = (inner: string, outer: string) => {
  const rel = path.relative(path.resolve(outer), path.resolve(inner));
  return !!rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);   // (a name may start with "..")
};
/** where a path leads: the links and junctions of the part of it that is there, resolved */
function realLocation(p: string): string {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); }
    catch {
      const up = path.dirname(cur);
      if (up === cur) return path.resolve(p);
      rest.unshift(path.basename(cur));
      cur = up;
    }
  }
}
/** does the folder `dir` really lie in the collection (or in one of `also`)? A folder of the collection may be
 *  reached through a link, so both sides are compared where they lead; a link inside it may lead anywhere */
function reallyInCollection(dir: string, also: string[] = []): boolean {
  const real = realLocation(dir);
  return [...collRoots().map((r) => r.path), ...also].some((r) => { const root = realLocation(r); return real === root || insideDir(real, root); });
}
/** asked right before a file is written at `file`: in the collection, or in one of `also` (the folders a
 *  playlist's old backups came from) */
function checkWritable(file: string, also: string[] = []): void {
  if (reallyInCollection(path.dirname(file), also)) return;
  const name = path.basename(file);
  throw appError("outside_collection", `${name}: its folder is a link that leads outside the collection, so nothing was written`, { name });
}
/** A folder given by the user (typed or picked): "~" expanded, must exist. */
function userDir(raw: any): string {
  const d = String(raw || "").trim().replace(/^~(?=$|\/)/, os.homedir());
  if (!d) throw appError("no_folder", "no folder given");
  if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) throw appError("folder_not_found", `folder not found: ${d}`, { dir: d });
  return path.resolve(d);
}

/** a link on soundcloud.com (any path) */
const SC_LINK = /^(https?:\/\/)?([a-z0-9-]+\.)?soundcloud\.com\//i;

/** POST /api/library: {op: "add", url, dir?} · {op: "select", id} · {op: "remove", id}
 *  · {op: "set_url", url, id?} · {op: "set_target", dir, id?} (the playlist's own move
 *  target; "" or null clears it) · {op: "files_ready", id?}
 *  (the ops act on the active library unless `id` says otherwise). add may bring a first
 *  folder along (the setup page): it becomes a collection root when it isn't one yet.
 *  `drop_failed: true` (the first-run wizard and Add a playlist): a new playlist is kept only after a good first read,
 *  its folder is added only then, and a folder inside a scanned one is no error.
 *  A playlist is in DJ HQ once: add of a link that names one already here opens that library and
 *  answers view.library_known = true (one whose first read failed is read again instead), and
 *  set_url refuses another library's playlist (playlist_known).
 *  add and set_url answer with view.fetch_report = {unreadable}, set_url also with {same,
 *  of, had}: how many of the tracks were already in the old playlist (rows of tracks gone from
 *  SoundCloud are left out of that; they stay when the new link shows any of the other ones). When the new link
 *  misses tracks the library had, set_url changes nothing and answers {confirm: report}
 *  (not a view) unless `confirm: true` was sent.
 *  remove refuses the last playlist (`last_library`); only the first-run wizard's `setup: true` takes out the
 *  only one, and only when it was never read (`playlist` null): `libraries` is then `[]` and the whole
 *  collection (`ALL_ID`) opens. Sync never spreads that removal (`reconcileDoc` in `src/syncdocs.ts`). */
/** The read of `src` for `url`: its quick half over `listed` when the slow half was done ahead (`libraryAhead`, for this very
 *  link and source), else the whole read. */
async function readOf(src: PlaylistSource, url: string, prev: Playlist | null, listed?: Listed): Promise<SourceRead> {
  if (listed && src.merge && listed.source === src.id && listed.url === url) return src.merge(listed, prev);
  return src.read(url, prev);
}

/** What POST /api/library {op: "add" | "set_url"} asks a source before it takes its turn in the file queue (`libraryOp`'s second
 *  argument): for a link of a source whose read is in two halves, the slow half (it asks the service, minutes for a long
 *  playlist); null when nothing is to be read ahead (SoundCloud, YouTube, a playlist DJ HQ has already, a link of another
 *  service than the library's: `libraryOp` itself says why those are refused). */
export function libraryAhead(data: any): (() => Promise<Listed>) | null {
  const op = data?.op;
  if (op !== "add" && op !== "set_url") return null;
  const other = recogniseOther(String(data.url || ""));
  const src = other?.source;
  if (!other || !src?.list || !src.merge) return null;
  if (op === "add") {
    if (STATE.libraries.some((l) => l.playlist && libraryKey(l) === other.key)) return null;   // here already: opened as it is
  } else {
    const lib = data.id ? STATE.libraries.find((l) => l.id === data.id) : activeLib();
    if (!lib || (lib.source || "soundcloud") !== src.id) return null;
  }
  return () => src.list!(other.url);
}

export async function libraryOp(data: any, listed?: Listed): Promise<any> {
  const op = data.op;
  const libs = STATE.libraries;
  const target = (): Library => {
    const lib = data.id ? libs.find((l) => l.id === data.id) : activeLib();
    if (!lib) throw appError("library_not_found", "this playlist is no longer in DJ HQ");
    return lib;
  };
  if (op === "add") {
    // a link of another source (a public YouTube or Apple Music playlist, a TIDAL one) is its own; anything else is SoundCloud's
    const other = recogniseOther(String(data.url || ""));
    // a link on another source's host that is no playlist of it (a YouTube Studio address, a TIDAL album page) adds nothing
    if (!other && otherLinkSource(String(data.url || ""))) throw appError("url_not_full", "that is not a link to a playlist of that service");
    // anything that is none of the sources' links (another site) adds nothing
    if (!other && !SC_LINK.test(String(data.url || "").trim())) throw appError("url_not_full", "please give a full SoundCloud, YouTube, TIDAL or Apple Music playlist link");
    // before anything is added (no folder, no library): a new playlist is read right away
    if (other) other.source.ready?.(); else assertScOn();
    const url = other ? other.url : await expandScUrl(data.url);
    if (!url.startsWith("http")) throw appError("url_not_full", "please give a full SoundCloud playlist or likes URL");
    // a read in hand (the slow half of a TIDAL one) is checked before the first change: one the source rejects
    // (no track could be read) adds no folder, no library and leaves the active one as it is
    if (other && listed) await readOf(other.source, url, null, listed);
    // a folder may come along. With drop_failed it is checked now and added only after a good read, so a failed add
    // leaves nothing behind (a folder that can't join is refused before anything is read); one inside a scanned
    // folder is covered already
    const dir = data.dir ? userDir(data.dir) : "";
    const later = data.drop_failed === true;
    const withFolder = (run: (d: string) => unknown) => {
      if (!dir) return;
      try { run(dir); } catch (e: any) { if (!later || e.code !== "folder_inside") throw e; }
    };
    const addFolder = () => withFolder(addRoot);
    if (later) withFolder(rootAt); else addFolder();
    const key = other ? other.key : playlistKey(url);
    const source = other ? { source: other.source.id } : {};
    const same = key ? libs.filter((l) => libraryKey(l) === key) : [];
    let lib = same.find((l) => l.playlist) || same[0];
    if (lib && key) reclaimRemoved(STATE, lib, key);
    if (lib?.playlist) {   // here already: opened as it is, nothing read from SoundCloud
      if (later) addFolder();
      STATE.active = lib.id;
      saveState();
      const view = await buildView();
      view.library_known = true;
      return view;
    }
    if (!lib && data.drop_failed === true) {
      // the first-run wizard: the new playlist is read before it joins the state, so a failed read adds nothing
      // (nothing to remove, nothing for sync to publish); the error carries no `library`
      lib = { ...newLibIds(STATE, key), uid: newUid(), dir: "", url, playlist: null, ...source };
      const { unreadable } = await fetchPlaylist(lib, listed);
      addFolder();
      libs.push(lib);
      STATE.active = lib.id;
      saveState();
      const view = await buildView();
      view.fetch_report = { unreadable };
      return view;
    }
    if (!lib) {
      lib = { ...newLibIds(STATE, key), uid: newUid(), dir: "", url, playlist: null, ...source };
      libs.push(lib);
    } else if (scSecret(url) || !scSecret(lib.url)) lib.url = url;   // its first read failed: read it now
    STATE.active = lib.id;
    // throws on a bad URL / no internet; the library stays for a retry and the answer names it
    const { unreadable } = await fetchPlaylist(lib, listed).catch((e: any) => { e.body = { ...e.body, library: lib!.id }; throw e; });
    if (later) { addFolder(); saveState(); }
    const view = await buildView();
    view.fetch_report = { unreadable };
    return view;
  } else if (op === "set_target") {
    const lib = target();
    const d = String(data.dir || "").trim();
    if (!d) delete lib.target;
    else {
      const t = userDir(d);
      if (!rootOf(t) && !collRoots().some((r) => sameDir(r.path, t)))
        throw appError("target_outside_collection", "the move target must be a folder of the collection", { dir: t });
      lib.target = t;
    }
  } else if (op === "set_url") {
    // a new link for the same library, typically the same playlist made private (its share link):
    // read it first; only a good read replaces the link and the snapshot. Everything keyed by
    // track id or file stays as it is, and refresh's merge keeps the first-seen times.
    const lib = target();
    // a link is for a library of its own service: a YouTube playlist's link can't replace a SoundCloud or a TIDAL one, and so on
    const other = recogniseOther(String(data.url || ""));
    if (!other && otherLinkSource(String(data.url || ""))) throw appError("url_not_full", "that is not a link to a playlist of that service");
    if ((other ? other.source.id : "soundcloud") !== (lib.source || "soundcloud")) throw appError("link_other_source", "this link is of another service; add it as a new playlist");
    const src = sourceOf(lib);
    if (!src) throw appError("bad_request", "this playlist can't be read by this version of DJ HQ");
    if (other) other.source.ready?.(); else assertScOn();
    const url = other ? other.url : await expandScUrl(data.url);
    if (!url.startsWith("http")) throw appError("url_not_full", "please give a full SoundCloud playlist or likes URL");
    // (a library imported without its link has none to compare with: the track check below still guards it)
    if (lib.url && !!likesUser(url) !== !!likesUser(lib.url))
      throw likesUser(lib.url) ? appError("link_is_likes", "a playlist link can't replace a Likes page; add it as a new playlist")
                               : appError("link_is_playlist", "a Likes page can't replace a playlist link; add it as a new playlist");
    const key = playlistKey(url);
    if (key && key !== libraryKey(lib) && libs.some((l) => l !== lib && libraryKey(l) === key))
      throw appError("playlist_known", "this playlist is already in DJ HQ");
    const r = await readOf(src, url, lib.playlist, listed);
    const was = lib.playlist?.tracks || [];
    const before = new Set(was.filter((t) => t.gone === undefined).map((t) => t.id));
    const same = r.playlist.tracks.filter((t) => before.has(t.id)).length;
    // the rows of tracks gone from SoundCloud stay when this is still the same playlist
    const read = new Set(r.playlist.tracks.map((t) => t.id));
    const kept = same > 0 ? was.filter((t) => t.gone !== undefined && !read.has(t.id)) : [];
    const report = { unreadable: r.unreadable - listedGone(r.ids, kept), same, of: r.playlist.tracks.length, had: before.size };
    // tracks the library had that the new link doesn't show lose their matches with the next view:
    // nothing is changed until the user has seen how many (a wrong playlist, tracks it can't read)
    if (same < before.size && !data.confirm) return { confirm: report };
    lib.url = url;
    keepRows(r.playlist.tracks, kept, was);
    if (same > 0) r.playlist.tracks = withFormer(r.playlist.tracks, was);
    if (JSON.stringify(r.playlist) !== JSON.stringify(lib.playlist)) lib.snap_at = Date.now();
    lib.playlist = r.playlist;
    saveState();
    const view = await buildView();
    view.fetch_report = report;
    return view;
  } else if (op === "select") {
    if (data.id === ALL_ID || libs.some((l) => l.id === data.id)) STATE.active = data.id;
  } else if (op === "remove") {
    const gone = libs.find((l) => l.id === data.id);
    // the last playlist stays; only the first-run wizard (`setup: true`) takes out the only one, and only
    // a never-read one (no snapshot: nothing of it would be lost)
    if (libs.length <= 1 && !(data.setup === true && gone && gone.playlist == null)) throw appError("last_library", "the last playlist can't be removed");
    if (gone) rememberRemoved(STATE, gone);
    // a playlist that stays on this computer takes its cue-template choice along: nothing else would ever clear it
    if (gone?.uid && !syncsLibrary(gone) && STATE.settings?.cue_template_libs) delete STATE.settings.cue_template_libs[gone.uid];
    // the wizard's own removal stays this computer's: sync keeps the playlist in the folder's index
    if (libs.length <= 1 && gone?.uid) STATE.setup_removed = [...new Set([...(STATE.setup_removed || []), gone.uid])];
    STATE.libraries = libs.filter((l) => l.id !== data.id);
    // the whole collection stays open; with no playlist left it is the one scope there is
    if (STATE.active === data.id) STATE.active = STATE.libraries[0]?.id ?? ALL_ID;
  } else if (op === "files_ready") {
    // an imported library whose music was being copied: the user says the copy is complete, so
    // pins whose file still isn't there are dropped with the next view, as for any other library
    delete target().files_pending;
  } else {
    throw appError("bad_request", "unknown playlist op");
  }
  saveState();
  return buildView();
}

/** The root that is `d` already, or undefined when `d` can become one. Throws when it can't: it is inside a root
 *  that scans its subfolders, or the guard refuses it. Changes nothing. */
function rootAt(d: string): CollectionRoot | undefined {
  const { roots } = collection();
  const have = roots.find((r) => sameDir(r.path, d));
  if (have) return have;
  for (const r of roots)
    if (r.subfolders && insideDir(d, r.path))
      throw appError("folder_inside", `${d} is inside ${r.path}, which is scanned with its subfolders already`, { dir: d, parent: r.path });
  ROOT_GUARD?.(d);
  return undefined;
}

/** Add a folder as a collection root (used by collectionOp and the setup flow). A folder
 *  that is a root already is left as it is; one inside a root that scans its subfolders is
 *  refused (it is covered); a root inside the new folder stays (files are listed once).
 *  `uid`: the identity the root has elsewhere (a synced root this computer now has a folder
 *  for); a new one when not given, not a uid, or one another root here has. */
function addRoot(d: string, subfolders = true, uid?: unknown): CollectionRoot {
  const have = rootAt(d);
  if (have) return have;
  const coll = collection();
  const id = "r" + (Math.max(0, ...coll.roots.map((r) => parseInt(/^r(\d+)$/.exec(r.id)?.[1] || "0", 10))) + 1);
  const own = isUid(uid) && !coll.roots.some((r) => r.uid === uid) ? uid : newUid();
  const root: CollectionRoot = { id, uid: own, path: d, ...(subfolders ? { subfolders: true } : {}) };
  coll.roots.push(root);
  COLL_DIRTY = true;
  return root;
}

/** POST /api/collection: {op: "add_root", dir, subfolders?, uid?} · {op: "remove_root", id}
 *  · {op: "subfolders", id, on} · {op: "set_move_target", dir} ("" or null: back to the
 *  first root) · {op: "rescan"}. add_root's `uid`: the identity of a synced root that this
 *  computer gets a folder for (see addRoot). remove_root answers with view.remove_report: the
 *  tracks (of any playlist) whose file was under that root and that have none now; subfolders turned
 *  off the same way with view.subfolders_report. */
export async function collectionOp(data: any): Promise<any> {
  const op = data.op;
  const coll = collection();
  if (op === "add_root" || op === "subfolders") {
    const off = op === "subfolders" && !data.on && coll.roots.find((r) => r.id === data.id && r.subfolders);
    if (off) {
      // the records of a track whose file is out of the scan stay: the switch on again brings them back
      const { view, lost } = await lostUnder(off.path, () => { changeRoots(data); MATCH_CACHE.clear(); });
      view.subfolders_report = { lost: lost.slice(0, 200), lost_count: lost.length };
      return view;
    }
    changeRoots(data);
  } else if (op === "remove_root") {
    const root = coll.roots.find((r) => r.id === data.id || (data.dir && sameDir(r.path, String(data.dir))));
    if (!root) throw appError("root_not_found", "that folder is not part of the collection");
    const { view, before, lost } = await lostUnder(root.path, () => {
      coll.roots = coll.roots.filter((r) => r !== root);
      if (coll.move_target && insideUnder(coll.move_target)) delete coll.move_target;
      if (coll.last_target && insideUnder(coll.last_target)) delete coll.last_target;
      for (const l of STATE.libraries) if (l.target && insideUnder(l.target)) delete l.target;
      for (const k of Object.keys(STATE.dur_cache)) if (k.startsWith(root.path + path.sep)) delete STATE.dur_cache[k];
      COLL_DIRTY = true;
      MATCH_CACHE.clear();
    });
    function insideUnder(p: string) { return sameDir(p, root!.path) || insideDir(p, root!.path); }
    view.remove_report = { dir: root.path, before, lost: lost.slice(0, 200), lost_count: lost.length };
    return view;
  } else if (op === "set_move_target") {
    const d = String(data.dir || "").trim();
    if (!d) delete coll.move_target;
    else {
      const t = userDir(d);
      if (!rootOf(t) && !coll.roots.some((r) => sameDir(r.path, t)))
        throw appError("target_outside_collection", "the move target must be a folder of the collection", { dir: t });
      coll.move_target = t;
    }
  } else if (op === "rescan") {
    COLL_DIRTY = true;
  } else {
    throw appError("bad_request", "unknown collection op");
  }
  saveState();
  return buildView();
}
/** `change` takes files under `dir` out of the collection: the new view, saved; `before`: the tracks of every playlist
 *  that had a file there; `lost`: those of them that have no file now (rule E may have carried a record to a same-named
 *  file elsewhere) */
async function lostUnder(dir: string, change: () => void) {
  const had: { lib: string; id: TrackId; artist: string; title: string; file: string }[] = [];
  for (const l of STATE.libraries) {
    if (!l.playlist) continue;
    for (const r of ((await buildView(l)).tracks || []))
      if (r.file && (r.file as string).startsWith(dir + path.sep)) had.push({ lib: l.id, id: r.id, artist: r.artist, title: r.title, file: r.file });
  }
  change();
  saveState();
  const view = await buildView();
  const lost: typeof had = [];
  for (const l of STATE.libraries) {
    if (!l.playlist) continue;
    const now = new Set(((l === activeLib() ? view : await buildView(l)).tracks || []).filter((r: any) => r.file).map((r: any) => r.id));
    for (const h of had) if (h.lib === l.id && !now.has(h.id)) lost.push(h);
  }
  return { view, before: had.length, lost };
}
/** add_root or subfolders in the state; the caller saves */
function changeRoots(data: any): void {
  if (data.op === "add_root") return void addRoot(userDir(data.dir), data.subfolders !== false, data.uid);
  const root = collection().roots.find((r) => r.id === data.id);
  if (!root) throw appError("root_not_found", "that folder is not part of the collection");
  if (data.on) root.subfolders = true; else delete root.subfolders;
  COLL_DIRTY = true;
}
/** `later` of POST /api/collection (add_root, subfolders): checked, changed and saved at once, with no view and no scan;
 *  the caller's rescan reads the folders */
export function saveRoots(data: any): { ok: true; roots: any[] } {
  if (data.op !== "add_root" && data.op !== "subfolders") throw appError("bad_request", "unknown collection op");
  changeRoots(data);
  saveState();
  return { ok: true, roots: collection().roots.map((r) => ({ id: r.id, uid: r.uid || null, path: r.path, subfolders: !!r.subfolders })) };
}

/** The folders a move can land in: every root and (one level at a time) the subfolders
 *  under it, for the destination picker. `under`: list that folder's subfolders instead. */
export function moveTargets(under?: string): { path: string; name: string; dirs: { name: string; path: string; has_dirs: boolean }[] }[] {
  const list = (d: string) => {
    const out: { name: string; path: string; has_dirs: boolean }[] = [];
    try {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        const p = path.join(d, e.name);
        let has = false;
        try { has = fs.readdirSync(p, { withFileTypes: true }).some((x) => x.isDirectory() && !x.name.startsWith(".")); } catch {}
        out.push({ name: e.name, path: p, has_dirs: has });
      }
    } catch {}
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };
  if (under) {
    const d = path.resolve(under);
    if (!rootOf(d) && !collRoots().some((r) => sameDir(r.path, d)))
      throw appError("target_outside_collection", "that folder is not part of the collection", { dir: d });
    return [{ path: d, name: path.basename(d), dirs: list(d) }];
  }
  return collRoots().map((r) => ({ path: r.path, name: path.basename(r.path), dirs: list(r.path) }));
}

/** What a refresh of the open playlist asks the source before it takes its turn in the file queue (`refresh`): for a
 *  library whose source reads in two halves (`list`: the slow one that asks the service, `merge`: the quick one that
 *  changes the playlist), the library's id and link and the slow half; null for every other (SoundCloud, YouTube,
 *  no open playlist): they refresh as one piece, in the queue. */
export function refreshAhead(): { id: string; url: string; list: () => Promise<Listed> } | null {
  const lib = activeLib();
  const src = lib && lib.url ? sourceOf(lib) : undefined;
  if (!lib || !src || !src.list || !src.merge) return null;
  const { id, url } = lib;
  return { id, url, list: () => src.list!(url) };
}

/** POST /api/refresh: read the open playlist again. `ahead`: the slow half is done (`refreshAhead`, awaited outside the
 *  queue): `listed` is merged into the playlist as it is now. A playlist that is gone, or has another link or source
 *  by now (removed, link changed, a configuration imported), gets nothing, and the answer is the view as it is. */
export async function refresh(ahead?: { id: string; url: string; listed: Listed }): Promise<any> {
  if (!ahead) {
    const report = await fetchPlaylist(requireLib());
    const view = await buildView();
    view.fetch_report = report;
    return view;
  }
  const lib = STATE.libraries.find((l) => l.id === ahead.id);
  const src = lib && sourceOf(lib);
  if (!lib || !src || !src.merge || lib.url !== ahead.url || src.id !== ahead.listed.source) return buildView();
  const r = src.merge(ahead.listed, lib.playlist);
  if (JSON.stringify(r.playlist) !== JSON.stringify(lib.playlist)) lib.snap_at = Date.now();
  lib.playlist = r.playlist;
  saveState();
  const view = await buildView();
  view.fetch_report = { unreadable: r.unreadable, gone: 0 };
  return view;
}

/** POST /api/gone/forget {id, lib?}: take the row of a track that vanished from SoundCloud off a playlist,
 *  with Undo. Only the row goes (and, with the next view, the file choices of a track in no playlist);
 *  files are never touched. */
export async function goneForget(data: any): Promise<any> {
  const open = requireLib();
  const lib = data?.lib ? STATE.libraries.find((l) => l.id === data.lib) : open;
  if (!lib) throw appError("library_not_found", "this playlist is no longer in DJ HQ");
  const gid = reqTrackId(data?.id);
  const at = lib.playlist ? lib.playlist.tracks.findIndex((t) => t.id === gid) : -1;
  if (at < 0) return answerWith(null);   // not there: nothing changes, no history line
  if (lib.playlist!.tracks[at].gone === undefined) throw appError("bad_request", "only a track that is gone from SoundCloud can be forgotten");
  // what a new upload took over from this track outlives its row (withFormer)
  lib.playlist!.tracks = withFormer(lib.playlist!.tracks);
  const track = lib.playlist!.tracks[at];
  // an old upload only this row stands in for loses its records with it
  const former = (track.was || []).map((w) => prunedRecords(w.id));
  const ref = logAction("t:" + track.id, "sc_forget", {}, { type: "gone", lib: lib.uid, at, track, snap: prunedRecords(track.id).snap, former });
  lib.playlist!.tracks.splice(at, 1);
  lib.snap_at = Date.now();
  saveState();
  return answerWith(ref);
}

export async function setDevice(device: string): Promise<any> {
  saveDevice(device);
  return buildView();
}
/** the player alone, with no view built (`later` of POST /api/device) */
export function saveDevice(device: string): void {
  if (DEVICES[device]) {
    STATE.device = device;
    saveState();
  }
}

export async function setOverride(data: any): Promise<any> {
  const tid = reqTrackId(data.id), status = data.status;
  const ref = logSnap("t:" + tid, "status_" + (["have", "missing", "na"].includes(status) ? status : "auto"), {}, snapOf(trackPairs(tid)));
  const wasNa = STATE.na[tid];
  delete STATE.overrides[tid];
  delete STATE.na[tid];
  if (status === "have" || status === "missing") STATE.overrides[tid] = status;
  else if (status === "na") { // hidden from Missing until its links change
    const t = activeLib()?.playlist?.tracks.find((x) => String(x.id) === tid);
    const sig = linksSig(t ? trackLinks(t) : []);
    STATE.na[tid] = wasNa && wasNa.sig === sig ? wasNa : { sig, at: Date.now() };   // N/A already: as it was
  }
  saveState();
  return answerWith(ref);
}

// ---------------- history: the last actions per track and per file, and their Undo ----------------

/** What an action changed in the saved records, as it was before: [STATE map, key, the value or
 *  null when there was none]. Undo writes these back. Only these maps can be named. */
export type Snap = [string, string, any][];
const SNAP_MAPS = new Set(["assigned", "by_hand", "overrides", "na", "rejected", "match_ok", "edits", "dl_dead", "found", "dl_origin", "no_sc", "sc_look", "inbox_marks"]);
const TRACK_MAPS = ["assigned", "by_hand", "overrides", "na", "rejected", "match_ok", "edits", "dl_dead"];
function snapOf(pairs: [string, string][]): Snap {
  const out: Snap = [];
  for (const [m, k] of pairs) {
    if (out.some(([m2, k2]) => m2 === m && k2 === k)) continue;
    const map = (STATE as any)[m] || {};
    out.push([m, k, k in map ? JSON.parse(JSON.stringify(map[k])) : null]);
  }
  return out;
}
const trackPairs = (tid: string): [string, string][] => TRACK_MAPS.map((m) => [m, tid] as [string, string]);
function putSnap(s: Snap): void {
  for (const [m, k, v] of s) {
    if (!SNAP_MAPS.has(m)) continue;
    const map = (STATE as any)[m] || ((STATE as any)[m] = {});
    if (v === null) delete map[k]; else map[k] = v;
  }
}

/** one action on a track ("t:" + id) or a file ("f:" + key): `kind` and `vars` make its line in
 *  the page's language; `undo` is what Undo does (none: the line is only a record); `undone`: when */
/** `stale`: its Undo was refused because rekordbox changed the same playlists since (the rekordbox page stops offering it);
 *  `named`: its Undo answered once which comments changed in rekordbox since, so the next one closes it */
export interface HistEntry { at: number; kind: string; vars?: Record<string, string | number>; undo?: any; undone?: number; stale?: number; named?: number; }
export interface HistRef { key: string; at: number; }
/** lines an item keeps, and items with lines (those of the last run over many files are not counted) */
const HISTORY = { max: 10, keys: 5000 };
/** the items the run over many files that goes now has logged, and those of the last one that logged any: its Undo
 *  needs them all, so the limit of items is for the others */
let histRun: Set<string> | null = null, histLast = new Set<string>();
/** A run over many files (Write tags, Rename files, Delete): the lines it logs stay until the next such run */
async function historyRun<T>(run: () => Promise<T>): Promise<T> {
  const mine = histRun = new Set<string>();
  try { return await run(); }
  finally {
    histRun = null;
    if (mine.size) { histLast = mine; if (trimHistory()) saveState(); }
  }
}
/** The items over the limit go, the ones touched longest ago first. Answers whether any went. */
function trimHistory(): boolean {
  const h = STATE.history || {};
  if (Object.keys(h).length <= HISTORY.keys) return false;
  const others = Object.keys(h).filter((k) => !histLast.has(k)), gone = others.slice(0, Math.max(0, others.length - HISTORY.keys));
  for (const k of gone) delete h[k];
  return gone.length > 0;
}
/** Write one line to an item's history (the caller saves the state). */
function logAction(key: string, kind: string, vars: Record<string, string | number> = {}, undo?: any): HistRef {
  const h = STATE.history || (STATE.history = {});
  const list = h[key] || [];
  let at = Date.now();
  const last = list[list.length - 1];
  if (last && last.at >= at) at = last.at + 1;   // unique within the item: Undo names a line by it
  // (`kf`: size and time of the kept files the line's Undo would use; lines of 4.1.0 have none)
  const kf = undo ? keptNamed(undo).map((p) => [p, fileStamp(p)]).filter(([, stamp]) => stamp) : [];
  if (kf.length) undo.kf = Object.fromEntries(kf);
  list.push({ at, kind, vars, ...(undo ? { undo } : {}) });
  if (list.length > HISTORY.max) list.splice(0, list.length - HISTORY.max);
  delete h[key]; h[key] = list;   // the items touched last stay, the oldest go first
  if (histRun) histRun.add(key); else trimHistory();
  // a run over many files logs each one: one save a moment later, not one per file
  if (!histSave) { histSave = setTimeout(() => { histSave = null; saveState(); }, 1500); histSave.unref?.(); }
  return { key, at };
}
let histSave: ReturnType<typeof setTimeout> | null = null;
/** the files in the backups whose content the Undo of a line would use */
function keptNamed(u: any): string[] {
  const of: Record<string, unknown[]> = {
    move: [Array.isArray(u.kept) && u.kept[1], typeof u.wav === "string" && u.wav && backupPath(u.wav)],
    deleted: [u.at], sync: [u.at], restore: [u.was, u.set], tags: [u.before],
    original: [typeof u.backup === "string" && backupPath(u.backup)],
  };
  return (of[u.type] || []).filter((p): p is string => typeof p === "string" && !!p);
}
/** for syncmusic.ts: a history line, a snapshot of records and putting one back */
/** Undo of a history line whose type another module handles (registered at its load) */
const UNDO_HOOKS: Record<string, (u: any) => Promise<void>> = {};
export function onUndo(type: string, fn: (u: any) => Promise<void>): void { UNDO_HOOKS[type] = fn; }
export const historyLog = (key: string, kind: string, vars: Record<string, string | number>, undo?: any): HistRef => logAction(key, kind, vars, undo);
export const historySnap = (pairs: [string, string][]): Snap => snapOf(pairs);
export const historyPut = (snap: Snap): void => putSnap(snap);
const logSnap = (key: string, kind: string, vars: Record<string, string | number>, snap: Snap) =>
  logAction(key, kind, vars, { type: "snap", snap });
/** the same value, whatever the order of an object's keys */
function sameValue(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => k in b && sameValue(a[k], b[k]));
}
/** An action whose records are as they were before it (the file it had picked again, the same name
 *  saved, a status it had already…) changed nothing: its history line goes, so it offers no Undo.
 *  Called after the change and before the view is built, so no row shows that Undo either. */
function keptRef(ref: HistRef | null): HistRef | null {
  if (!ref) return null;
  const list = STATE.history?.[ref.key];
  const i = list ? list.findIndex((e) => e.at === ref.at) : -1;
  const e = i >= 0 ? list![i] : null;
  if (!e || e.undo?.type !== "snap" || e.undo.freed) return ref;
  const same = (e.undo.snap as Snap).every(([m, k, v]) => {
    const map = (STATE as any)[m] || {};
    return sameValue(k in map ? map[k] : null, v);
  });
  if (!same) return ref;
  list!.splice(i, 1);
  if (!list!.length) delete STATE.history![ref.key];
  saveState();
  return null;
}
/** the answer of an action with a history line: the view, and its Undo, or `unchanged` when it changed nothing */
async function answerWith(ref: HistRef | null): Promise<any> {
  const r = keptRef(ref);
  return { ...(await buildView()), ...(r ? { undo_ref: r } : { unchanged: true }) };
}

/** the change a row offers Undo for right on it: the newest one of these items (a track and its
 *  file) that can be undone now, made in the last day. Runs over many files (tags, cover art,
 *  convert) stay in the history only: their Undo on every row would hide the ones that matter. */
const ROW_UNDO_KINDS = new Set(["rename", "pin", "nofile", "auto", "reject", "confirm", "status_have", "status_missing", "status_na", "status_auto", "inbox_not",
  "name", "name_reset", "name_ok", "move", "dl_dead", "dl_alive", "found", "found_forget", "no_sc", "no_sc_off"]);
const ROW_UNDO_MS = 24 * 3600 * 1000;
export function lastUndo(keys: string[]): { key: string; at: number; kind: string; vars: Record<string, string | number> } | null {
  let best: { key: string; at: number; kind: string; vars: Record<string, string | number> } | null = null;
  const since = Date.now() - ROW_UNDO_MS;
  for (const key of keys) {
    const list = STATE.history?.[key];
    if (!list) continue;
    const top = [...list].reverse().find((e) => e.undo && !e.undone);
    if (top && top.at > since && ROW_UNDO_KINDS.has(top.kind) && (!best || top.at > best.at))
      best = { key, at: top.at, kind: top.kind, vars: top.vars || {} };
  }
  return best;
}

/** GET-like: the history of a track (with its file's) or of a file, newest first. Only the newest
 *  line of an item that can be undone and is not undone yet offers Undo (`can_undo`). */
export function historyOf(data: any): { entries: any[] } {
  const keys: string[] = [];
  if (data.id != null && data.id !== "") keys.push("t:" + String(data.id));
  if (data.file) keys.push("f:" + String(data.file));
  const out: any[] = [];
  for (const key of keys) {
    const list = STATE.history?.[key] || [];
    const top = [...list].reverse().find((e) => e.undo && !e.undone);
    for (const e of list) out.push({ key, at: e.at, kind: e.kind, vars: e.vars || {}, undone: e.undone || 0,
                                    undoable: !!e.undo, can_undo: e === top, original: e.undo?.type === "original" });
  }
  return { entries: out.sort((a, b) => b.at - a.at) };
}

/** POST /api/undo { refs: [{key, at}], confirm_changed? }: undo those lines, the last given first.
 *  A line can only be undone while it is the newest undoable line of its item, so an older Undo
 *  never writes over a later change. A file in a cloud music folder that changed since DJ HQ
 *  changed it (another computer may have) is only put back with `confirm_changed`: without it
 *  its line is left and listed in undo_report.changed [{key, at, name}] for the page to ask. */
export async function historyUndo(data: any): Promise<any> {
  const refs: HistRef[] = (Array.isArray(data.refs) ? data.refs : [data])
    .filter((r: any) => r && typeof r.key === "string" && Number.isFinite(Number(r.at)))
    .map((r: any) => ({ key: r.key, at: Number(r.at) }));
  let done = 0;
  const errors: string[] = [], error_items: ErrorItem[] = [], changed: { key: string; at: number; name: string }[] = [];
  const kept: string[] = [];   // files whose newer cues in DJ HQ stayed (undoRbCues)
  const lease = await fileLease(refs.flatMap(undoPaths), "undo");
  try {
    for (const r of [...refs].reverse()) {
      try {
        lease.check();
        const newer = await undoOne(r, !!data.confirm_changed);
        if (newer) kept.push(newer);
        done++;
      }
      catch (e: any) {
        if (e?.code === "undo_file_changed") changed.push({ key: r.key, at: r.at, name: String(e.vars?.name || "") });
        else { errors.push(e.message); error_items.push(errItem("", e)); }
      }
    }
  } finally { lease.release(); }
  saveState();
  const view = await buildView();
  view.undo_report = { done, errors, error_items, ...(changed.length ? { changed } : {}), ...(kept.length ? { kept } : {}) };
  return view;
}
/** the files an Undo line would change (for the lease) */
function undoPaths(r: HistRef): string[] {
  const u = STATE.history?.[r.key]?.find((x) => x.at === r.at)?.undo;
  if (!u || typeof u !== "object") return [];
  const out = [u.file, u.at, u.from, u.to, u.aiff, ...(Array.isArray(u.kept) ? u.kept : []), ...(Array.isArray(u.paths) ? u.paths : [])];
  return out.filter((p): p is string => typeof p === "string" && path.isAbsolute(p));
}
/** the file an Undo line puts back over, when DJ HQ kept its stamp (size:mtime) after the change */
function undoWatch(u: any): string | null {
  const p = u.type === "rename" ? u.to : u.type === "original" || u.type === "restore" ? u.file : u.type === "move" ? u.at : u.type === "sync" ? u.watch : null;
  return typeof p === "string" && path.isAbsolute(p) && typeof u.stamp === "string" ? p : null;
}
/** throws when the file at the path of a move's line is not the one that was moved: its size and time are others
 *  than then and than after DJ HQ's own last write (`own`), and so is its audio (a line of 4.1.0 holds no `sum`:
 *  then only what DJ HQ wrote into it since explains them) */
async function checkMovedFile(u: any, since: number): Promise<void> {
  const at = String(u.at), now = fileStamp(at), name = path.basename(at);
  if (!now || typeof u.stamp !== "string" || now === u.stamp || now === u.own) return;
  if (u.sum ? await audioMd5(at).catch(() => "") === u.sum
    : (STATE.history?.["f:" + at] || []).some((x) => x.at > since && ["tags", "art", "key", "key_off", "convert", "aiff"].includes(x.kind))) return;
  throw appError("undo_file_other", `${name}: this is not the file that was moved in, so nothing was moved`, { name });
}
/** answers the name of a file whose newer cues stayed in DJ HQ */
async function undoOne(r: HistRef, confirmChanged = false): Promise<string | void> {
  let kept: string | undefined;
  const list = STATE.history?.[r.key] || [];
  const e = list.find((x) => x.at === r.at);
  if (!e || !e.undo) throw appError("undo_gone", "this change can no longer be undone");
  if (e.undone) throw appError("undo_done", "this change was undone already");
  if (list.some((x) => x.at > e.at && x.undo && !x.undone)) throw appError("undo_newer", "undo the later change of this item first");
  const u = e.undo;
  // a file in a cloud folder that changed since (another computer may have written it): asked first
  const watch = undoWatch(u);
  if (watch && !confirmChanged && !u.doing && SYNC.shared?.(watch)) {
    const now = fileStamp(watch);
    if (now && now !== u.stamp)
      throw appError("undo_file_changed", `${path.basename(watch)} was changed since (maybe on another computer); undo it anyway?`, { name: path.basename(watch) });
  }
  // another file may have taken the place of a backup since (the backups emptied, the name used again)
  for (const p of keptNamed(u)) if (u.kf?.[p] && fs.existsSync(p) && fileStamp(p) !== u.kf[p])
    throw appError("undo_backup_changed", `${path.basename(p)}: another file is in place of its backup now, so nothing was changed`, { name: path.basename(p) });
  if (u.type === "snap") { putSnap(u.snap); if (u.freed) setFreed(u.freed, false); }
  else if (u.type === "move") { if (!u.doing) await checkMovedFile(u, e.at); undoMove(u, e.at); }
  else if (u.type === "original") restoreOriginal(String(u.file), typeof u.backup === "string" ? u.backup : undefined);
  else if (u.type === "restore") undoRestore(u);
  else if (u.type === "tags") await undoTags(u, confirmChanged);
  else if (u.type === "rename") {
    renameOne(String(u.to), String(u.from), await otherBackups(String(u.to), String(u.from)));
    if (u.pin) dropKeptName(String(u.from), u.pin);
  }
  else if (u.type === "deleted") undoDelete(u);
  else if (u.type === "key") await undoKey(u);
  else if (u.type === "rbcues") kept = await undoRbCues(u) ? path.basename(String(u.file)) : undefined;
  else if (u.type === "rbphrases") await undoRbPhrases(u);
  else if (u.type === "rbpl") await undoRbPl(u).catch((err) => {
    if (err?.code === "undo_pl_changed") { e.stale = Date.now(); saveState(); }
    throw err;
  });
  else if (u.type in UNDO_HOOKS) await UNDO_HOOKS[u.type](u).catch((err) => {
    // comments changed in rekordbox since were not put back (the rest are). Said once, with their names: undone again,
    // the line closes with them left as they are, so the older lines of the item can be undone
    if (err?.code !== "undo_comments_left" || !e.named) {
      if (err?.code === "undo_comments_left") { e.named = Date.now(); saveState(); }
      throw err;
    }
  });
  else if (u.type === "gone") undoForget(u);
  else if (u.type === "set") undoSet(u);
  else if (u.type === "sync" && SYNC.undo) await SYNC.undo(u);
  else throw appError("undo_gone", "this change can no longer be undone");
  e.undone = Date.now();
  return kept;
}

/** Undo of Forget this track (goneForget): the row back at its place, with the records pruned since */
function undoForget(u: any): void {
  const lib = STATE.libraries.find((l) => l.uid === u.lib);
  if (!lib?.playlist) throw appError("undo_gone", "this change can no longer be undone");
  if (lib.playlist.tracks.some((t) => t.id === u.track.id)) return;   // listed again: nothing to put back
  lib.playlist.tracks.splice(Math.min(u.at, lib.playlist.tracks.length), 0, { ...u.track });
  lib.snap_at = Date.now();
  for (const r of [{ tid: u.track.id, snap: u.snap }, ...(u.former || [])]) putRemoved(r);
}

// ---------------- sets (Set builder) ----------------

const setList = (): SetRec[] => Object.values(STATE.sets || {}).sort((a, b) => a.at - b.at);
const planList = (): PlanTemplate[] => STATE.set_plans || [];
/** POST /api/sets {op, …}: `list` answers the sets, oldest first, and the saved set plans (`templates`);
 *  `tpl_save` and `tpl_delete` change the saved plans (applyTemplateOp), every other op changes one set
 *  (applySetOp in src/sets.ts); each answers both lists. A path to add that is not a file in a
 *  collection folder is left out and counted in `skipped`. A removal, a placement and a move (UNDOABLE) are logged
 *  with Undo; of one set only the newest line keeps its snapshot, as the older ones could only be refused. */
export function setsOp(data: any): any {
  const op = String(data?.op || "");
  // plans stored by an earlier version are brought to the band shape before anything reads them
  if (upgradePlans(STATE.sets || {}, planList())) saveState();
  if (op === "list") {
    // a set saved before the empty slot at its end was kept gets it now (no new rev: an Undo of a removal still applies)
    let added = false;
    for (const set of Object.values(STATE.sets || {})) if (trailSlot(set)) added = true;
    if (added) saveState();
    return { sets: setList(), templates: planList() };
  }
  if (op === "tpl_save" || op === "tpl_delete") {
    const r = applyTemplateOp(planList(), data);
    if (r.changed) { STATE.set_plans = r.list; saveState(); }
    return { sets: setList(), templates: planList(), ...(r.changed ? {} : { unchanged: true }) };
  }
  let skipped = 0;
  const there = (v: unknown): string | null => {
    if (typeof v !== "string" || !v) return null;
    const p = path.resolve(v);
    let ok = false;
    try { ok = !!rootOf(p) && fs.statSync(p).isFile(); } catch { /* gone */ }
    if (!ok) skipped++;
    return ok ? p : null;
  };
  const d: any = { ...data };
  if (op === "bank_add") d.paths = (Array.isArray(data.paths) ? data.paths : []).map(there).filter(Boolean);
  else if (op === "slot_add" || op === "put") d.path = there(data.path);
  else if (op === "trans_set") { d.a = there(data.a); d.b = there(data.b); }
  const sets = STATE.sets || (STATE.sets = {});
  const id = String(data?.id || "");
  const before: SetRec | null = UNDOABLE.has(op) && Object.prototype.hasOwnProperty.call(sets, id) ? JSON.parse(JSON.stringify(sets[id])) : null;
  const r = applySetOp(sets, d);
  let ref: HistRef | null = null;
  if (r.changed) {
    // `rev`: the set's after the change, null when the set itself went; `pair`: the transition a Clear removed
    if (before) {
      ref = historyLog("set:" + id, "set_" + op, { name: before.name },
        { type: "set", op, id, before, rev: sets[id]?.rev ?? null, ...(op === "trans_remove" ? { pair: [data.a, data.b] } : {}) });
      for (const e of STATE.history!["set:" + id]) if (e.at !== ref.at) delete e.undo;
    }
    saveState();
  }
  return { sets: setList(), templates: planList(), ...(r.id ? { id: r.id } : {}), ...(skipped ? { skipped } : {}),
           ...(r.changed ? {} : { unchanged: true }), ...(ref ? { undo_ref: ref } : {}) };
}
/** Undo of a change of a set (setsOp): the set as it was before, only while nothing changed it since (putting a
 *  snapshot back would wipe the newer edits). A saved transition raises no `rev`, so for every op but `delete` the
 *  transitions the set has now stay, and only those of pairs it has none for come back from the snapshot. A record
 *  without `op` was written by an older version: its snapshot is put back whole */
function undoSet(u: any): void {
  const sets = STATE.sets || (STATE.sets = {});
  const now = sets[u.id];
  const changed = () => appError("undo_set_changed", "this set was changed since, so it stays as it is");
  if (u.rev === null ? !!now : !now || now.rev !== u.rev) throw changed();
  const back: SetRec = JSON.parse(JSON.stringify(u.before));
  if (u.op && u.op !== "delete") {
    const pair = (a: unknown, b: unknown) => JSON.stringify([a, b]);
    const have = new Set(now.trans.map((t) => pair(t.a, t.b)));
    // a Clear is not undone over a transition the pair got again meanwhile
    if (u.pair && have.has(pair(u.pair[0], u.pair[1]))) throw changed();
    back.trans = [...now.trans, ...back.trans.filter((t) => !have.has(pair(t.a, t.b)))].slice(0, TRANS_MAX);
  }
  sets[u.id] = { ...back, rev: Math.max(u.before.rev, u.rev ?? 0) + 1 };
}

/** are the very bytes of `p` still inside the zip at `zip`? */
function zipStillHolds(zip: string, p: string): boolean {
  const tmp = path.join(DATA_DIR, `zip-check-${process.pid}.tmp`);
  try {
    const size = fs.statSync(p).size;
    return listEntries(zip).filter((e) => zipEntryAudio(e) && e.size === size)
      .some((e) => { fs.rmSync(tmp, { force: true }); extractEntry(zip, e, tmp); return sameBytes(tmp, p); });
  } catch { return false; } finally { fs.rmSync(tmp, { force: true }); }
}

/** what an Undo of a move does, saved on its line (`doing`) before the first file moves, so one the app was killed
 *  in is finished. The new file leaves for `aside` (replaced/) and / or `from` goes to `to` in the downloads folder;
 *  the stamps tell those files from others that have their names later */
interface UndoPlan { aside?: string; atStamp?: string; changed?: boolean; input?: string; to: string | null; from?: string; stamp?: string; }
/** `p`, or "p (2)" …: the first name nothing has */
function freeAs(p: string): string {
  const ext = path.extname(p), stem = p.slice(0, p.length - ext.length);
  let to = p;
  for (let i = 2; fs.existsSync(to); i++) to = `${stem} (${i})${ext}`;
  return to;
}
/** a move of an Undo that was cut off: is it still to be made? Not when its file (`stamp`) is no longer at `from`;
 *  one out of the collection (`seen`) counts as made only when the file is at `to`, as an empty mount says nothing.
 *  A second or half copy of it at `to` is settled first */
function stillDue(from: string, stamp: string, to: string, seen: boolean): boolean {
  if (fileStamp(from) !== stamp) {
    if (seen && !fs.existsSync(to)) throw appError("undo_file_gone", `${path.basename(from)}: no longer in the collection`, { name: path.basename(from) });
    return false;
  }
  if (!fs.existsSync(to)) return true;
  if (sameBytes(from, to)) { fs.unlinkSync(from); return false; }
  if (beginsWith(from, to)) fs.unlinkSync(to);
  return true;
}
/** a file an Undo moved and put back: a disk that refuses a file's time may have given it another one (`was`
 *  before), and the line holds what it has now */
function keepTime(u: any, p: string, was: string): void {
  const now = fileStamp(p);
  if (!now || now === was) return;
  if (u.kf?.[p] === was) u.kf[p] = now;
  if (p === u.at && u.stamp === was) u.stamp = now;
  if (p === u.at && u.doing?.atStamp === was) u.doing.atStamp = now;
  if (p === u.doing?.from && u.doing.stamp === was) u.doing.stamp = now;
}
/** Undo of a move out of the downloads folder: the file goes back there (a file taken out of a
 *  zip goes to the backups' replaced/ while the zip still holds it, else into the folder as a file of its own),
 *  a file it replaced comes back, and
 *  the records are as before. A file converted on the way in (`wav`: the backup of what came) goes back as it came,
 *  the converted one to replaced/. All of it or nothing: everything is looked at before anything moves, and what
 *  moved goes back when a later step fails. One the app was killed in (`doing`) goes on from where it was. */
function undoMove(u: any, since: number): void {
  const lib = STATE.libraries.find((l) => l.id === u.lib) || (u.lib === LOOSE_ID ? looseLib() : workLib());
  const at = String(u.at), name = path.basename(at), src = String(u.src);
  const kept: [old: string, backup: string] | null = Array.isArray(u.kept) ? [String(u.kept[0]), String(u.kept[1])] : null;
  const noOld = (n: string) => appError("undo_no_old", `${n}: the file that was replaced is no longer in the backups, so nothing was moved`, { name: n });
  const oldTaken = (n: string) => appError("undo_old_taken", `${n}: another file is at its place now, so nothing was moved`, { name: n });
  const resume = !!u.doing;
  let plan: UndoPlan = u.doing;
  if (!resume) {
    if (!fs.existsSync(at)) throw appError("undo_file_gone", `${name}: no longer in the collection`, { name });
    if (u.lost) throw noOld(name);
    if (kept) {
      const [old, backup] = kept, n = path.basename(old);
      if (!fs.existsSync(backup)) throw noOld(n);
      // (the new file may have the old one's very name: it moves out first)
      if (fs.existsSync(old) && path.resolve(old) !== path.resolve(at) && !sameFileOtherCase(at, old)) throw oldTaken(n);
      checkGoesBack(old);
    }
    // what came, when the move converted it: by the line. For one of 4.1.0 only by a record that names this very
    // move (made in it, moments before its line) and, for a loose file, a download of another type; in doubt the
    // file itself goes back
    const input = typeof u.wav === "string" ? u.wav
      : u.wav === undefined && (u.zip || path.extname(src).toLowerCase() !== path.extname(at).toLowerCase())
        ? Object.entries(STATE.conversions || {}).filter(([, c]) => c.to === at && c.from !== c.to && c.kind === "move" && c.at <= since && since - c.at < 60000)
            .sort((a, b) => b[1].at - a[1].at)[0]?.[0] : undefined;
    if (input && !fs.existsSync(backupPath(input))) throw appError("undo_no_backup", `${path.basename(src)}: there is no backup of it`, { name: path.basename(u.zip ? at : src) });
    // out of a zip that still holds it: nothing to put into the downloads folder
    const zipped = !!u.zip && zipStillHolds(src, input ? backupPath(input) : at);
    let to: string | null = null;   // where the file is in the downloads folder again
    if (!zipped) {
      const dir = path.dirname(src);
      if (!fs.existsSync(dir)) throw appError("download_gone", `${dir}: the downloads folder is not there`, { name: dir });
      // a zip's file that is its own file now: its name in the collection, with the type it came as
      to = freeAs(path.join(dir, !input ? name : u.zip ? name.slice(0, name.length - path.extname(name).length) + path.extname(backupPath(input)) : path.basename(src)));
    }
    const from = input ? backupPath(input) : at, atStamp = fileStamp(at);
    plan = { ...(zipped || input ? { aside: replacedName(lib, name), atStamp, changed: typeof u.stamp === "string" && atStamp !== u.stamp } : {}),
             ...(input ? { input } : {}), to, ...(to ? { from, stamp: fileStamp(from) } : {}) };
    recordFirst(() => { u.doing = plan; }, () => { delete u.doing; });
  }
  const { input } = plan;
  let { aside, to } = plan;
  // (in one that goes on, another file may have taken a name since it was chosen: the next free one then)
  if (resume && aside && fileStamp(at) === plan.atStamp && fs.existsSync(aside) && !beginsWith(at, aside)) {
    aside = plan.aside = replacedName(lib, name);
    saveState();
  }
  // nothing of one that goes on is taken for done while a folder it concerns is away
  if (resume) {
    checkGoesBack(at);
    if (kept) checkGoesBack(kept[0]);
    if (to && !fs.existsSync(path.dirname(src))) throw appError("download_gone", `${path.dirname(src)}: the downloads folder is not there`, { name: path.dirname(src) });
  }
  const undone: (() => void)[] = [], left: [string, string][] = [];
  try {
    // the file itself leaves the collection for replaced/: listed there when it was changed since the move
    if (aside && (!resume || stillDue(at, plan.atStamp!, aside, true))) {
      left.push([at, fileStamp(at)]);
      if (plan.changed) putAway(at, aside, { kind: "replaced", run: newRun("move"), from: at });
      else backupMove(at, aside);
      undone.push(() => { moveNew(aside, at); dropPutAway((id) => id === backupId(aside)); });
    }
    if (to) {
      const from = plan.from!;
      if (resume && fileStamp(from) === plan.stamp && fs.existsSync(to) && !beginsWith(from, to)) {
        to = plan.to = freeAs(to);
        saveState();
      }
      if (!resume || stillDue(from, plan.stamp!, to, from === at)) {
        const back = to;
        left.push([from, fileStamp(from)]);
        moveFile(from, back);
        undone.push(() => moveFile(back, from));
      }
    }
    if (kept) {
      const [old, backup] = kept;
      if (resume && fs.existsSync(backup) && fs.existsSync(old)) {
        if (sameBytes(backup, old)) { fs.unlinkSync(backup); dropPutAway((id) => id === backupId(backup)); }
        else if (beginsWith(backup, old)) fs.unlinkSync(old);
        else throw oldTaken(path.basename(old));
      }
      if (fs.existsSync(backup)) {
        fs.mkdirSync(path.dirname(old), { recursive: true });
        checkWritable(old);
        takeOut(backup, old, () => moveFile(backup, old));
      } else if (!fs.existsSync(old)) throw noOld(path.basename(old));
    }
  } catch (e) {
    let whole = !resume;
    for (const back of undone.reverse()) try { back(); } catch { whole = false; }   // what stays in the backups is listed there
    for (const [p, was] of left) keepTime(u, p, was);
    if (whole) delete u.doing;   // else the next Undo goes on
    saveState();
    throw e;
  }
  delete u.doing;
  if (to && input) {   // the original is out of the backups again: nothing says it was converted
    dropConversions((id) => id === input);
    const was = lib.aiff_from;
    if (was) lib.aiff_from = Object.fromEntries(Object.entries(was).filter(([, now]) => libPath(lib, now) !== at));
    if (lib.aiff_from && !Object.keys(lib.aiff_from).length) { if (isLooseLib(lib)) STATE.loose_aiff_from = undefined; else delete lib.aiff_from; }
  }
  if (to && u.origin) { const o = STATE.dl_origin || (STATE.dl_origin = {}); if (!u.zip) delete o[src]; o[to] = u.origin; }
  delete STATE.dur_cache[at];
  // the file this move had replaced is at `at` again, and rekordbox's row there is its
  const restored = !!kept && kept[0] === at && !u.rb_own;
  putSnap((u.snap as Snap).filter(([m, k]) => !(m === "dl_origin" && !u.zip && k === src)));
  COLL_DIRTY = true;
  if (RB_BACK_HOOK) try { RB_BACK_HOOK(at, to, restored ? src : null); } catch { /* never the undo's problem */ }
}
/** At start: the Undos of moves the app was killed in are finished (a line that can't be stays for the next Undo) */
export async function finishUndos(): Promise<void> {
  const refs = Object.entries(STATE.history || {})
    .flatMap(([key, list]) => list.filter((e) => e.undo?.doing && !e.undone).map((e) => ({ key, at: e.at })));
  if (refs.length && canSave()) await historyUndo({ refs });
}

/** of a playlist's `restorable` originals, the one a file's history means by the file's own place */
const mirrored = (list: ReturnType<typeof restorable>, file: string, p: string) =>
  list.find(([, , dst, aiff]) => aiff ? aiff[0] === file || aiff[1] === p : dst === p);
/** Put back the original a file's backup holds (a file's history). A conversion's line names its own
 *  `backup`: that one or nothing. Without it (older lines, tag and cover writes): what the newest
 *  conversion that made this file kept, else (no record) the backup of its place. */
function restoreOriginal(file: string, backup?: string): void {
  const lib = workLib();
  const p = libPath(lib, file);
  const gone = () => appError("undo_no_backup", `${path.basename(p)}: there is no backup of it`, { name: path.basename(p) });
  const kept = (id: string, rec: Conversion) => ({ src: backupPath(id), rec });
  const newest = Object.entries(STATE.conversions || {}).filter(([id, c]) => c.to === p && (backup === undefined || id === backup))
    .sort((a, b) => b[1].at - a[1].at).map(([id, rec]) => kept(id, rec)).find((x) => fs.existsSync(x.src));
  if (backup !== undefined && !newest) throw gone();
  if (newest) {
    const owner = backupLibs().find((l) => backupDirs(l).some((d) => newest.src.startsWith(d + path.sep))) || lib;
    const { dst, aiff, state } = backupItem(owner, newest.src, null, newest.rec);
    if (state === "folder" || state === "twin") throw gone();
    forgetAsides(restoreEntry(owner, ["", newest.src, dst!, aiff]));
    return;
  }
  const e = mirrored(restorable(lib), file, p);
  if (!e) throw gone();
  forgetAsides(restoreEntry(lib, e));
}

/** Undo of a Write tags that copied the file first (tagCopyPath): the copy takes the file's
 *  place. A file whose audio changed since is left alone; one changed otherwise since (a comment or a
 *  key from another app, which the old copy doesn't have) only with `confirmChanged`. */
async function undoTags(u: any, confirmChanged: boolean): Promise<void> {
  const p = String(u.file), before = String(u.before), name = path.basename(p);
  if (!fs.existsSync(p)) throw appError("undo_file_gone", `${name}: no longer in the collection`, { name });
  if (!fs.existsSync(before)) throw appError("undo_no_backup", `${name}: there is no backup of it`, { name });
  const tmp = staleGone(p + ".tmp" + path.extname(p));
  try {
    fs.copyFileSync(before, tmp);
    const md5 = await audioMd5(tmp);
    if (!md5 || md5 !== await audioMd5(p)) throw appError("audio_would_change", "audio data would change, left untouched");
    if (!confirmChanged && await fileSha(p) !== u.after) throw appError("undo_file_changed", `${name} was changed since; undo it anyway?`, { name });
    await keepFileMeta(p, tmp);
    const was = stamped(p);
    fs.renameSync(tmp, p);
    restamp(p, was);
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    throw e;
  } finally { LIVE_TMP.delete(tmp); }
  await refreshCache(p);
  dropTagCopy(before);
}

/** "Free DL doesn't work now" on a track's link: the button goes, the track counts as having no
 *  free download (the link search takes it up as one to find, on Bandcamp at once), until
 *  the mark is taken off or the link is no longer the track's. */
export async function setDlDead(data: any): Promise<any> {
  const tid = reqTrackId(data.id), url = String(data.url || "");
  const t = STATE.libraries.flatMap((l) => l.playlist?.tracks || []).find((x) => String(x.id) === tid);
  if (!t || !trackFreeUrls(t).includes(url)) throw appError("bad_request", "that is not a free download link of this track");
  const link = { host: hostOf(url) };
  const snap = snapOf([["dl_dead", tid]]);
  const dead = STATE.dl_dead || (STATE.dl_dead = {});
  const cur = dead[tid]?.urls || [];
  if (data.dead === false) {
    const urls = cur.filter((u) => u !== url);
    if (urls.length) dead[tid] = { urls, at: dead[tid].at }; else delete dead[tid];
  } else {
    dead[tid] = { urls: [...new Set([...cur, url])], at: cur.includes(url) ? dead[tid].at : Date.now() };   // marked already: as it was
    // not found on Bandcamp before: look again now, not after the days from Settings
    const b = STATE.bandcamp?.[tid];
    if (b && !b.url) b.at = 0;
  }
  const ref = logSnap("t:" + tid, data.dead === false ? "dl_alive" : "dl_dead", { host: link.host }, snap);
  saveState();
  return answerWith(ref);
}

export async function setAssign(data: any): Promise<any> {
  const tid = reqTrackId(data.id);
  // confirm: file = "This is it": the uncertain auto-match stops asking for a look
  if (typeof data.confirm === "string") {
    const ref = logSnap("t:" + tid, "confirm", { file: collDisplay(data.confirm) }, snapOf(trackPairs(tid)));
    STATE.match_ok[tid] = data.confirm;
    saveState();
    return answerWith(ref);
  }
  // reject: file = "Not this file": the auto-match never gives this file to this track again;
  // a pin of that file to it goes too, and the track looks for another file by itself
  if (typeof data.reject === "string" && data.reject) {
    const f = data.reject;
    const ref = logSnap("t:" + tid, "reject", { file: collDisplay(f) }, snapOf(trackPairs(tid)));
    STATE.rejected[tid] = [...new Set([...(STATE.rejected[tid] || []), f])];
    if (STATE.assigned[tid] === f) { delete STATE.assigned[tid]; delete STATE.by_hand[tid]; }
    if (STATE.match_ok[tid] === f) delete STATE.match_ok[tid];
    if (STATE.overrides[tid] === "have") delete STATE.overrides[tid];
    saveState();
    return answerWith(ref);
  }
  // file: name = pin this file to the track, "" = force no file, null = back to auto
  const file = data.file;
  // a row of a new upload may be using the pin of the old one (standIns)
  const lent = lentPin(activeLib(), tid);
  // the file pinned to this track already: nothing changes, so no history entry and no Undo
  if (file && STATE.assigned[lent ?? tid] === file && STATE.by_hand[lent ?? tid]) return { ...(await buildView()), unchanged: true };
  const pairs = trackPairs(tid);
  if (file) for (const k of Object.keys(STATE.assigned)) if (k !== tid && STATE.assigned[k] === file) pairs.push(["assigned", k], ["by_hand", k]);
  const kind = file === null || file === undefined ? "auto" : file ? "pin" : "nofile";
  const snap = snapOf(pairs);
  // back to automatic leaves the old upload's pin too, in the same step
  const freed = kind === "auto" ? freePins(activeLib(), tid) : null;
  const ref = logAction("t:" + tid, kind, file ? { file: collDisplay(file) } : {}, { type: "snap", snap, ...(freed ? { freed } : {}) });
  assignFile(tid, file);
  return answerWith(ref);
}
function assignFile(tid: string, file: any): void {
  if (file === null || file === undefined) {
    delete STATE.assigned[tid]; delete STATE.by_hand[tid];
  } else {
    if (file) // a file belongs to at most one track
      for (const k of Object.keys(STATE.assigned))
        if (k !== tid && STATE.assigned[k] === file) { delete STATE.assigned[k]; delete STATE.by_hand[k]; }
    STATE.assigned[tid] = file;
    STATE.by_hand[tid] = true;
    // picked by hand after all: "Not this file" for this pair is over
    if (file && STATE.rejected[tid]) {
      const rest = STATE.rejected[tid].filter((f) => f !== file);
      if (rest.length) STATE.rejected[tid] = rest; else delete STATE.rejected[tid];
    }
    delete STATE.overrides[tid]; // explicit assignment supersedes a have/missing override
    delete STATE.na[tid];
  }
  saveState();
}

// ---------------- file names: one pattern for the playlist's files ----------------

/** the name patterns Rename files offers: the parts in order, joined by " - " (an empty one is left out) */
export const RENAME_PATTERNS: Record<string, ("artist" | "title" | "key")[]> = {
  at: ["artist", "title"], ta: ["title", "artist"], kat: ["key", "artist", "title"],
};
const renamePattern = (p?: unknown): string => {
  if (typeof p === "string" && p in RENAME_PATTERNS) return p;
  const s = (STATE.settings as any)?.rename_pattern;
  return typeof s === "string" && s in RENAME_PATTERNS ? s : "at";
};
/** a name part as macOS, Windows and rekordbox all take it: no path or reserved characters,
 *  no control characters, single spaces, no dots or spaces at the ends */
function cleanPart(s: string): string {
  return String(s || "").normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "");
}
const STEM_MAX = 150;
/** the new name of a row's file under a pattern, or why there is none */
function renameTo(pattern: string, r: any, from: string): { to: string } | { why: "no_artist" | "no_title" | "no_key" } {
  if (r.no_name) return { why: "no_artist" };
  const parts = RENAME_PATTERNS[pattern];
  const v = { artist: cleanPart(r.artist), title: cleanPart(r.title), key: cleanPart(r.key || "") };
  if (!v.title) return { why: "no_title" };
  if (parts.includes("key") && !v.key) return { why: "no_key" };
  let stem = parts.map((k) => v[k]).filter(Boolean).join(" - ");
  if (stem.length > STEM_MAX) stem = stem.slice(0, STEM_MAX).trim();
  return { to: path.join(path.dirname(from), stem + path.extname(from)) };
}
/** Is the name `to` held by a file other than `from`? A change of letter case alone "exists" on a volume
 *  that folds it, and is `from` itself; where case counts it can be another recording, which the rename
 *  would write over. The folder's own list of names tells the two apart. */
function nameTaken(from: string, to: string): boolean {
  if (!fs.existsSync(to)) return false;
  const nfc = (s: string) => s.normalize("NFC");
  if (nfc(from).toLowerCase() !== nfc(to).toLowerCase()) return true;
  const own = path.basename(from), want = nfc(path.basename(to));
  return fs.readdirSync(path.dirname(to)).some((e) => e !== own && nfc(e) === want);
}
/** What Rename files would do for these rows (`only`: these keys): each file
 *  whose name differs from the pattern, with a conflict when another file has the name already
 *  or two files would get the same one (a change of letter case alone is fine, nameTaken). */
function renamePlanOf(rows: any[], pattern: string, only?: Set<string>, disk = true) {
  const items: any[] = [], skipped: any[] = [];
  const taken = new Map<string, string>();
  for (const r of rows) {
    if (!r.file || !r.path || (only && !only.has(r.file))) continue;
    const from = String(r.path);
    const n = renameTo(pattern, r, from);
    if ("why" in n) { skipped.push({ id: r.id, key: r.file, name: path.basename(from), why: n.why }); continue; }
    // names compare in one Unicode form: macOS hands out decomposed names (a + ¨), the pattern builds
    // composed ones (ä); the same name in the other form is not a rename, and on disk it is this file
    const nfc = (s: string) => s.normalize("NFC");
    if (nfc(n.to) === nfc(from)) continue;
    const low = nfc(n.to).toLowerCase();
    let conflict = "";
    if (taken.has(low)) conflict = "twice";
    else if (disk && nameTaken(from, n.to)) conflict = "exists";
    taken.set(low, from);
    items.push({ id: r.id, key: r.file, from, to: n.to, from_name: path.basename(from), to_name: path.basename(n.to),
                 artist: r.artist, title: r.title, ...(r.id === null ? { loose: true } : {}), ...(conflict ? { conflict } : {}) });
  }
  return { items, skipped };
}
/** A file in no playlist reads its names from its file name: when the new name reads otherwise (the
 *  pattern Title - Artist), the names it had are kept as an edit. Answers what Undo needs to take
 *  that edit back, else null. */
function keepLooseName(f: LocalFile, to: string, artist: string, title: string): { artist: string; title: string; was: AppState["edits"][string] | null } | null {
  const key = "x:" + to, ed = STATE.edits[key];
  const now = shownName(extraName({ ...f, name: to, path: to, base: path.basename(to) }), ed);
  if (now.artist === artist && now.title === title) return null;
  const was = ed ? { ...ed } : null;
  STATE.edits[key] = { artist, title };
  return { artist, title, was };
}
/** Undo of a rename that kept the names (keepLooseName): the edit as it was, unless changed since */
function dropKeptName(p: string, pin: { artist: string; title: string; was: AppState["edits"][string] | null }): void {
  const key = "x:" + p;
  if (!sameValue(STATE.edits[key], { artist: pin.artist, title: pin.title })) return;
  if (pin.was) STATE.edits[key] = pin.was; else delete STATE.edits[key];
}

/** POST /api/rename { pattern, keys?, loose?, picked?, preview? }: the plan, or the renames done, for the
 *  playlist's files, and the files in no playlist with `loose` or when `keys` names the files. With `picked` exactly
 *  `keys`, in every scope, each as Collection shows it. The pattern is remembered for the next time. */
export const renameFiles = (data: any): Promise<any> => historyRun(() => renameRun(data));
async function renameRun(data: any): Promise<any> {
  const pattern = renamePattern(data.pattern);
  let only = Array.isArray(data.keys) && data.keys.length ? new Set<string>(data.keys.map(String)) : undefined;
  let rows: any[];
  if (data.picked) {
    rows = (await pickedRows(data.keys)).map((x) => x.row);
    only = new Set(rows.map((r) => r.file));
  } else {
    if (collectionScope()) only = new Set((await namedFiles(data.keys)).map((f) => f.name));
    const view = await buildView();
    rows = [...(view.tracks || []), ...(data.loose || only ? view.loose || [] : [])];
  }
  const plan = renamePlanOf(rows, pattern, only);
  const rb_on = !!RB_RENAME_ON?.();
  if (data.preview) return { pattern, patterns: Object.keys(RENAME_PATTERNS), ...plan, rb_on };
  const s = STATE.settings || (STATE.settings = {});
  if (pattern === "at") delete (s as any).rename_pattern; else (s as any).rename_pattern = pattern;
  let done = 0, stopped: ReturnType<typeof leaseLost> = null;
  const errors: string[] = [], error_items: ErrorItem[] = [], undo: HistRef[] = [];
  const files = new Map((await scanCollection()).map((f) => [f.name, f]));
  const lease = await fileLease(plan.items.filter((it) => !it.conflict).map((it) => it.from), "rename");
  try { for (const it of plan.items) {
    if (it.conflict) continue;
    if ((stopped = leaseLost(lease))) break;
    try {
      renameOne(it.from, it.to, await otherBackups(it.from, it.to));
      const f = it.loose ? files.get(it.key) : undefined;
      const pin = f ? keepLooseName(f, it.to, it.artist, it.title) : null;
      undo.push(logAction("f:" + it.to, "rename", { from: it.from_name, to: it.to_name },
        { type: "rename", from: it.from, to: it.to, stamp: fileStamp(it.to), ...(pin ? { pin } : {}) }));
      done++;
    } catch (e: any) { errors.push(`${it.from_name}: ${e.message}`); error_items.push(errItem(it.from_name, e)); }
  } } finally { lease.release(); }
  saveState();
  const out = await buildView();
  out.rename_report = { done, conflicts: plan.items.filter((x) => x.conflict).length, skipped: plan.skipped.length, errors, error_items, undo, rb_on,
    ...(stopped ? { stopped } : {}) };
  return out;
}

/** A change of letter case alone goes through a name in between, since a volume that folds case sees one
 *  file. That name is a new one each time, so a recording left under an earlier one by a rename that was
 *  cut off is never written over, and a short one of its own, not built on the file's, which may be as
 *  long as the volume takes. When the second step fails the file gets its old name back. */
function renameCase(from: string, to: string): void {
  let tmp: string;
  do tmp = path.join(path.dirname(from), `${require("crypto").randomBytes(2).toString("hex")}.djhq-rename`); while (fs.existsSync(tmp));
  fs.renameSync(from, tmp);
  try { moveNew(tmp, to); }
  catch (e) {
    // back under its own name; when another file has that one by now, beside it under a numbered one
    try { moveNew(tmp, from); } catch { moveNew(tmp, freeName(path.dirname(from), path.basename(from))); }
    throw e;
  }
}

/** Rename one collection file in its folder; everything DJ HQ keeps about it follows (pins, names,
 *  "Not this file", its history, a Convert's WAV link, the original's backup (moveBackups); those two
 *  of a removed playlist as well, renameParked) and so does rekordbox's row for it (queued until
 *  rekordbox is closed). `others` (otherBackups, asked before) are set aside and forgotten. All or nothing:
 *  what fails leaves the file, its backups and the records as they were. */
function renameOne(from: string, to: string, others: OtherBackups): void {
  if (!fs.existsSync(from)) throw appError("download_gone", `${path.basename(from)}: no longer there`, { name: path.basename(from) });
  if (nameTaken(from, to)) throw appError("name_taken", `${path.basename(to)}: a file with this name is already in the collection`, { name: path.basename(to) });
  const caseOnly = from.normalize("NFC").toLowerCase() === to.normalize("NFC").toLowerCase();
  const live = new Set(backupLibs().flatMap(backupIds));
  let parked: [key: string, entry: RemovedLib, some: boolean, own: boolean][] = [];
  // the backups first, the file last: when any of it fails, what was moved goes back and nothing has changed
  const moved: [string, string][] = [];
  const move: MoveFile = (a, b) => { moveNew(a, b); moved.push([a, b]); };
  // whose conversion records go along (renameConversions): the ids playlists here have, and those whose
  // backups are surely of this file
  const sure = new Set([...live, ...stampedIds(from)]);
  try {
    for (const [id, b] of others.backups) setAside(id, b, move);
    // the original's backup follows, so Restore original puts it back under the new name
    for (const id of live) moveBackups(id, [from], to, true, move);
    // a removed playlist's too: added again, Restore originals must not write over what has the old name
    // then. (An id a playlist has by now is that one's, whatever the entry says: done above)
    parked = Object.entries(STATE.removed_libs || {}).map(([k, e]) => {
      const ids = e.ids.filter((id) => !live.has(id));
      return [k, e, ids.length > 0, ids.filter((id) => renameParked(id, e.aiff_from || {}, from, to, move)).length > 0];
    });
    if (caseOnly) renameCase(from, to);   // (the last step: it puts the file back itself when it fails)
    else move(from, to);
  } catch (e) {
    for (const [a, b] of moved.reverse()) try { moveNew(b, a); } catch { /* it stays where it is: nothing is lost */ }
    throw e;
  }
  const ids = new Set(STATE.libraries.flatMap((l) => keptIds(l.playlist?.tracks || [])));
  moveRecords(ids, from, to, from, to);
  for (const id of new Set([...live, ...parked.flatMap(([, e]) => e.ids)])) followStamp(id, from, to);
  // (before the records of `from` get the new name; an AIFF noted for that name was the backup's set aside)
  const stillSo = (af: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(af).filter(([w, a]) =>
    !(others.gone && w === to) && !others.records.some(([wav, aiff]) => w === wav && a === aiff)));
  const renameAiff = (af: Record<string, string>): Record<string, string> => {
    for (const [w, a] of Object.entries(af)) if (a === from) af[w] = to;
    if (from in af) { af[to] = af[from]; delete af[from]; }
    return af;
  };
  for (const l of backupLibs()) if (l.aiff_from) l.aiff_from = renameAiff(stillSo(l.aiff_from));
  if (STATE.removed_libs) STATE.removed_libs = Object.fromEntries(parked.map(([k, e, some, own]) => {
    if (!e.aiff_from) return [k, e];
    const had = stillSo(e.aiff_from);
    const af = !some ? had : own ? renameAiff(had) : Object.fromEntries(Object.entries(had).filter(([w, a]) => w !== from && a !== from));
    return [k, { ...e, aiff_from: af }];
  }));
  const doubted = new Set(others.backups.map(([, b]) => backupId(b)));
  dropConversions((id) => doubted.has(id));
  for (const [a, b] of moved) if (a !== from) moveConversion(a, b);
  renameConversions(from, to, (id) => sure.has(id));
  const h = STATE.history;
  if (h && h["f:" + from]) {
    for (const e of h["f:" + from]) if (e.undo && e.undo.file === from) e.undo.file = to;   // Restore original finds it
    h["f:" + to] = [...(h["f:" + to] || []), ...h["f:" + from]].sort((a, b) => a.at - b.at).slice(-HISTORY.max);
    delete h["f:" + from];
  }
  COLL_DIRTY = true;
  if (RB_RENAME_HOOK) try { RB_RENAME_HOOK(from, to); } catch { /* never the rename's problem */ }
  movedFiles([{ from, to, kind: "rename" }]);
}
/** the backups under a library id that Restore originals would put at `p`: its "@<root id>/" key,
 *  and the old relative ones that mean `p` with that id's own folders */
function backupsAt(id: string, p: string): string[] {
  const keys: string[] = [], rel = (d: string) => path.relative(d, p).split(path.sep).join("/");
  for (const r of [...collRoots()].sort((a, b) => b.path.length - a.path.length)) if (insideDir(p, r.path)) keys.push("@" + r.id + "/" + rel(r.path));
  const f = foldersOf(id, STATE);
  if (f) for (const [d, prefix] of legacyPrefixes(f)) if (insideDir(p, d)) keys.push(prefix + rel(d));
  return [...new Set(keys)].filter((k) => {
    const at = !k.startsWith("replaced/") && backupKeyPath(id, k);
    return !!at && path.relative(at, p) === "";
  }).map((k) => path.join(originalsDir(id), ...k.split("/"))).filter((b) => fs.existsSync(b));
}
/** the WAV-to-AIFF records (Library.aiff_from, and those kept for removed playlists) by which Restore
 *  originals would take a file that gets the free name `to` for the AIFF (aiffOfBackup): [the WAV, the
 *  AIFF it became, the ids its backup can be under], each record once */
function aiffRecordsAt(to: string): [wav: string, aiff: string, ids: string[]][] {
  const out = new Map<string, [string, string, string[]]>();
  const low = (s: string) => s.normalize("NFC").toLowerCase(), isAiff = /\.aiff?$/i.test(to);
  const take = (af: Record<string, string> | undefined, ids: string[]) => {
    for (const [wav, aiff] of Object.entries(af || {})) {
      if (fs.existsSync(aiff) || !(low(aiff) === low(to) || (isAiff && stemKey(to) === stemKey(wav)))) continue;
      const k = JSON.stringify([wav, aiff]);
      out.set(k, [wav, aiff, [...new Set([...(out.get(k)?.[2] || []), ...ids])]]);
    }
  };
  for (const l of backupLibs()) take(l.aiff_from, backupIds(l));
  for (const e of Object.values(STATE.removed_libs || {})) take(e.aiff_from, e.ids);
  return [...out.values()];
}
/** what a rename must not bring the renamed file together with (otherBackups) */
interface OtherBackups {
  /** the backups to set aside: the library id each is under, its path */
  backups: [id: string, backup: string][];
  /** is one of them kept for the new name itself? */
  gone: boolean;
  /** the WAV-to-AIFF records to forget, in whichever playlist's they are */
  records: [wav: string, aiff: string][];
}
/** The backups a rename of `from` to `to` must neither take along nor bring the file under, each
 *  unless it is surely of this recording (the record of its id, AppState.backups_of, else all of the sound):
 *  those under an old relative key that go back to `from`, of the playlists that are here; those
 *  kept for `to` by a removed playlist (taken over or parked); and a WAV, of any playlist, whose AIFF
 *  the file would pass for under the new name (aiffRecordsAt: Restore originals would take it out of
 *  the collection). Another recording can have had either name. */
async function otherBackups(from: string, to: string): Promise<OtherBackups> {
  const own = new Set(backupLibs().map((l) => l.id)), live = new Set(backupLibs().flatMap(backupIds));
  const at = (id: string, p: string): [string, string][] => backupsAt(id, p).map((b) => [id, b]);
  const old = [...live].flatMap((id) => at(id, from)).filter(([id, b]) => !/^@r\d+/.test(path.relative(originalsDir(id), b)));
  const free = from.toLowerCase() !== to.toLowerCase();
  const kept = !free ? [] : [...new Set([...live, ...Object.values(STATE.removed_libs || {}).flatMap((e) => e.ids)])]
    .filter((id) => !own.has(id)).flatMap((id) => at(id, to));
  const aiffs = !free ? [] : aiffRecordsAt(to).map(([wav, aiff, ids]) => ({ wav, aiff, backups: ids.flatMap((id) => at(id, wav)) }));
  const out: OtherBackups = { backups: [], gone: false, records: [] };
  /** how many are set aside (`p`: the file the backups are of) */
  const others = async (asked: [string, string][], p: string): Promise<number> => {
    let n = 0;
    for (const [id, b] of asked) {
      if (STATE.backups_of?.[id]?.files?.[p] === exactStamp(from) || await soundsLike(b, from)) continue;
      if (!out.backups.some(([, x]) => x === b)) out.backups.push([id, b]);
      n++;
    }
    return n;
  };
  await others(old, from);
  out.gone = await others(kept, to) > 0;
  // (a record stays while a backup of this recording does: Restore originals goes by it)
  // the same of the backups whose place a conversion's record names (AppState.conversions), wherever they are
  if (free) for (const [id, c] of Object.entries(STATE.conversions || {})) {
    const libId = id.split("/")[0], b = backupPath(id);
    const taken = c.from !== c.to && c.to.normalize("NFC").toLowerCase() === to.normalize("NFC").toLowerCase() && !fs.existsSync(c.to);
    if ((taken || (c.from === to && !own.has(libId))) && fs.existsSync(b)) await others([[libId, b]], c.to);
  }
  for (const { wav, aiff, backups } of aiffs) if (await others(backups, aiff) === backups.length) out.records.push([wav, aiff]);
  return out;
}
/** one file's move of a rename (renameOne puts it back when a later one fails) */
type MoveFile = (from: string, to: string) => void;
/** a backup of a library id that Restore originals must not put anywhere by itself: to "@@/", under a
 *  free name */
function setAside(id: string, backup: string, move: MoveFile): void {
  if (!backupIdOf(backup).length) return;   // (one in replaced/ goes back only by its conversion's record)
  move(backup, freeName(path.join(originalsDir(id), "@@"), path.basename(backup)));
}
/** renameOne for the backups under one library id: those that go back to one of `places` follow to
 *  the key of `to` (`follow`). What can't (another backup has that key, a second one meant the same
 *  place, or `follow` is false) is set aside under "@@/" with a free name, where Restore originals
 *  leaves it for recovery by hand, unless its conversion's record says which file it is of: after a
 *  rename no backup goes back to the old name, and none is written over. */
function moveBackups(id: string, places: string[], to: string, follow: boolean, move: MoveFile): void {
  for (const ob of places.flatMap((p) => backupsAt(id, p))) {
    const nb = path.join(originalsDir(id), ...backupKeyFor(to).split("/"));
    if (!follow || (fs.existsSync(nb) && !sameButCase(ob, nb))) { setAside(id, ob, move); continue; }
    fs.mkdirSync(path.dirname(nb), { recursive: true });
    move(ob, nb);
  }
}
/** are two paths that differ in letter case only one file (a file system that doesn't tell case apart)? */
function sameButCase(a: string, b: string): boolean {
  if (a.toLowerCase() !== b.toLowerCase()) return false;
  const x = fs.statSync(a), y = fs.statSync(b);
  return x.ino === y.ino && x.dev === y.dev;
}
/** renameOne for the backups under a removed playlist's id, before the file is renamed: the original of
 *  the file follows it, but only while that is surely the file the backup is of (its stamp, AppState.backups_of; answered
 *  true). Another recording can have the name by now, and backups made by an older DJ HQ have no
 *  stamp: then those that would go back there are set aside (moveBackups). */
function renameParked(id: string, aiff: Record<string, string>, from: string, to: string, move: MoveFile): boolean {
  const same = STATE.backups_of?.[id]?.files?.[from] === exactStamp(from);
  const wavs = same ? [] : Object.keys(aiff).filter((w) => aiff[w] === from);   // (an AIFF's original is under the WAV's name)
  moveBackups(id, [from, ...wavs], to, same, move);
  return same;
}
/** for syncmusic.ts (a conflict copy that goes, or takes the original's name): what DJ HQ keeps
 *  about the file at `from` follows to `to` (pins, names, found, cues …; never over a record `to`
 *  has already), and so does its history. Nothing on disk changes here. */
export function recordsFollow(from: string, to: string): void {
  const ids = new Set(STATE.libraries.flatMap((l) => keptIds(l.playlist?.tracks || [])));
  moveRecords(ids, from, to, from, to);
  const h = STATE.history;
  if (h && h["f:" + from]) {
    h["f:" + to] = [...(h["f:" + to] || []), ...h["f:" + from]].sort((a, b) => a.at - b.at).slice(-HISTORY.max);
    delete h["f:" + from];
  }
  COLL_DIRTY = true;
}
let RB_RENAME_HOOK: ((from: string, to: string) => void) | null = null;
let RB_RENAME_ON: (() => boolean) | null = null;
export function setRbRenameHook(fn: ((from: string, to: string) => void) | null, on?: () => boolean): void { RB_RENAME_HOOK = fn; RB_RENAME_ON = on || null; }
/** A file that became another file under another name (a conversion, its undo), or one another
 *  computer renamed or moved in a cloud music folder (syncmusic.ts): rekordbox on this computer still
 *  knows the old path, so it is queued like a rename made here (only while the rekordbox link is on).
 *  Never throws. */
export function rbFollow(from: string, to: string): void {
  if (RB_RENAME_HOOK && from !== to) try { RB_RENAME_HOOK(from, to); } catch { /* never the action's problem */ }
}
/** a file rewritten under its own name (converted in place, its original restored): rekordbox's
 *  row for it takes the new type, size and format */
let RB_CHANGE_HOOK: ((p: string, was?: string) => void) | null = null;
export function setRbChangeHook(fn: ((p: string, was?: string) => void) | null): void { RB_CHANGE_HOOK = fn; }
/** `was`: the file's stamp (fileStamp) before this change; none from a restore */
function rbChanged(p: string, was?: string): void {
  if (RB_CHANGE_HOOK) try { RB_CHANGE_HOOK(p, was); } catch { /* never the action's problem */ }
}
/** what the view says about the rekordbox link (`rb`) */
let RB_VIEW: (() => Record<string, unknown> | null) | null = null;
export function setRbView(fn: (() => Record<string, unknown> | null) | null): void { RB_VIEW = fn; }
function rbView(): Record<string, unknown> | null {
  try { return RB_VIEW ? RB_VIEW() : null; } catch { return null; }
}

// ---------------- soundcloud search (local files not in the playlist) ----------------

export interface Found { id: TrackId; url: string; title: string; user: string; dur: number; }
interface Candidate extends Found { score: number; name: number; dur_diff: number; in_playlist: number | null; }

/** api-v2 GET with the scraped client_id; rescrapes it once on 401/403. */
async function scApi(lib: Library, pathAndQuery: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    if (!STATE.client_id) { STATE.client_id = await scrapeClientId(await httpGet(lib.url || SC_DISCOVER)); saveState(); }
    try {
      return JSON.parse(await httpGet(`https://api-v2.soundcloud.com/${pathAndQuery}&client_id=${STATE.client_id}`));
    } catch (e: any) {
      if ((e.status === 401 || e.status === 403) && attempt === 0) { STATE.client_id = null; continue; }
      throw e;
    }
  }
}

/** What a file's name says, fit for a search: no web addresses or "[label-site.com]", no studio words
 *  (160BPM, 24BIT, 320 kbps, a glued MASTER, mastered, v51), no copy's "(2)", no track number or
 *  Camelot key in front, and long glued words apart ("JustBounce" -> "Just Bounce"). */
export function searchText(s: string): string {
  return (" " + s + " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\[(][^\])]*\b(?:www\.)?[\w-]+\.(?:com|net|org|io|co|me|fm|to|ru|de|pl|uk|nl|be)\b[^\])]*[\])]/gi, " ")
    .replace(/\b(?:www\.)?[\w-]+\.(?:com|net|org|io|me|fm|ru|de|pl|nl)\b/gi, " ")
    .replace(/(?<=[A-Za-z0-9])MASTER(?:ED)?|MASTER(?:ED)?(?=[A-Z0-9])/g, " ")   // glued to the name: "160BPMMASTER24BIT"
    .replace(/\d{2,3}\s*bpm/gi, " ")
    .replace(/(?:16|24|32)\s*-?\s*bits?/gi, " ")
    .replace(/\b\d{3}\s*kbps\b/gi, " ")
    .replace(/\b(?:pre-?master(?:ed)?|mastered|mastering|free[\s_-]*(?:dl|download))\b/gi, " ")
    .replace(/(?<=[a-z])v\d{1,3}\b|\bv\d{1,3}\b/gi, " ")
    .replace(/\(\s*\d{1,2}\s*\)\s*$/, " ")
    .replace(/[A-Za-z]{8,}/g, (w) => w.replace(/([a-z])([A-Z])/g, "$1 $2"))   // long glued words only: McCoy stays
    .replace(/_+/g, " ")
    .replace(/^\s*\d{1,3}\s*[.)_-]\s*(?=\S)/, " ")
    .replace(/^\s*\d{1,2}[AB]\s+-\s+/, " ")
    .replace(/[\[(]\s*[\])]/g, " ")
    .replace(/\s+/g, " ").trim();
}

/** words as the search takes them (searchText, cleanTitle, no dash at an end) */
const queryOf = (s: string): string => searchText(cleanTitle(s)).replace(/^-\s*|\s*-$/g, "").trim();
function extraQuery(f: LocalFile): string {
  const [a, t] = extraArtistTitle(f);
  return queryOf(`${a} ${t}`);
}

// ---- what Find all saw of a file (AppState.sc_look) ----

/** the most candidates a file's record keeps */
export const LOOK_KEEP = 6;
/** What is left to decide for a file the search did not settle: "playlist" (the best candidate is a track of the
 *  active playlist the matcher did not match, and its length fits: the user confirms), "pick" (something plausible
 *  on SoundCloud: the user picks) or "none" (nothing plausible). */
export type LookKind = "playlist" | "pick" | "none";
/** a row's `look` (collectionView) */
export interface RowLook { kind: LookKind; n: number; best: string; }
/** best score first; a tie keeps the order it came in */
const byScore = <T extends { score: number }>(c: T[]): T[] => [...c].sort((a, b) => b.score - a.score);
/** the one place that says what is left to decide: `c` best score first, in_playlist as of the active playlist now */
function lookKind(c: Candidate[]): LookKind {
  const top = c[0];
  if (!top || top.score < 0.5) return "none";
  return top.in_playlist && Math.abs(top.dur_diff) <= 3 ? "playlist" : "pick";
}
/** track id -> its place in the active playlist */
function playlistPlaces(lib: Library | null): Map<TrackId, number> {
  const m = new Map<TrackId, number>();
  (lib?.playlist?.tracks || []).forEach((t, i) => m.set(t.id, i + 1));
  return m;
}
/** the file's record, only while it was made for the name the file has now */
function validLook(f: LocalFile): ScLook | null {
  const r = STATE.sc_look?.["x:" + f.path];
  if (!r || !Array.isArray(r.c) || typeof r.q !== "string" || r.q !== extraQuery(f)) return null;
  return r;
}
/** a record's candidates best first with their place in the active playlist worked out now (a stored one may be
 *  another playlist's, or an older one's); damaged entries are left out */
function lookCandidates(r: ScLook, places: Map<TrackId, number>): Candidate[] {
  const ok = r.c.filter((x) => x && typeof x === "object" && isTrackId(x.id) && Number.isFinite(x.score) && typeof x.url === "string");
  return byScore(ok.map((x) => ({ ...x, in_playlist: places.get(x.id) || null })));
}
/** keep what a search saw (`c` any order, may hold up to the playlist's four and SoundCloud's six) */
function putLook(f: LocalFile, q: string, c: Candidate[]): void {
  const best = byScore(c).slice(0, LOOK_KEEP).map(({ in_playlist: _p, ...x }) => x);
  const map = STATE.sc_look || (STATE.sc_look = {});
  map["x:" + f.path] = { at: Date.now(), q, c: best.some((x) => x.score >= 0.5) ? best : [] };
}

/** The active playlist's tracks that may be this file, scored as SoundCloud's results are (by its
 *  SoundCloud title, uploader + title, and the artist - title the playlist shows, and the length).
 *  Tracks that share no word with the file are skipped before the (slower) scoring. */
function playlistCandidates(lib: Library, f: LocalFile, mine: string[]): Candidate[] {
  const tracks = lib.playlist?.tracks || [];
  const names = libraryNames(tracks);
  const words = new Set(mine.flatMap((m) => norm(m).split(" ")).filter((w) => w.length > 1));
  const out: Candidate[] = [];
  tracks.forEach((t, i) => {
    const nm = names.get(t.id);
    const theirs = [t.title, `${t.user} ${t.title}`, ...(nm ? [`${nm.artist} ${nm.title}`] : [])];
    if (!theirs.some((x) => norm(x).split(" ").some((w) => words.has(w)))) return;
    let name = 0;
    for (const m of mine) for (const x of theirs) name = Math.max(name, sim(m, x));
    if (name < 0.5) return;
    const dd = Math.abs(f.dur - t.dur);
    const score = name + (dd < 3 ? 0.15 : dd < 10 ? 0.07 : 0);
    out.push({ id: t.id, url: t.url, title: t.title, user: t.user, dur: t.dur,
               score: Math.round(Math.min(1, score) * 100) / 100, name: Math.round(name * 100) / 100,
               dur_diff: Math.round(t.dur - f.dur), in_playlist: i + 1 });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, 4);
}
/** a playlist track that is surely this file: close name and length with a clear gap to the next one, or
 *  an all but exact name with a big gap whatever the length (the extended file of the track's radio edit) */
function surePlaylistHit(c: Candidate[]): boolean {
  if (!c.length) return false;
  const gap = c.length === 1 ? 1 : c[0].score - c[1].score;
  return (c[0].score >= 0.85 && Math.abs(c[0].dur_diff) <= 10 && gap >= 0.08) || (c[0].name >= 0.9 && gap >= 0.2);
}

/** Search SoundCloud for a local file; candidates scored like the playlist
 *  matcher (name similarity + duration closeness), best first. Bracketed text
 *  such as "(Extended Mix)" makes SoundCloud's search return junk or nothing,
 *  so the bracket-free query goes first and the full one is merged in. */
async function searchCandidates(lib: Library, f: LocalFile, q: string, opts: { broad?: boolean; local?: boolean } = {}): Promise<Candidate[] & { sc_searched?: boolean }> {
  const stem0 = f.base.replace(/\.[^.]+$/, "");
  const [a0, t0] = extraArtistTitle(f);
  // the active playlist first: a sure hit there needs no SoundCloud search (broad: search it anyway)
  const local = opts.local ? playlistCandidates(lib, f, [stem0, `${a0} ${t0}`, searchText(stem0), q]) : [];
  if (local.length && surePlaylistHit(local) && !opts.broad) return Object.assign(local, { sc_searched: false });
  const bare = q.replace(/\s*[\(\[][^\)\]]*[\)\]]/g, " ").replace(/\s+/g, " ").trim();
  const queries = bare && bare !== q ? [bare, q] : [q];
  const inPl = new Map<TrackId, number>();
  (lib.playlist?.tracks || []).forEach((t, i) => inPl.set(t.id, i + 1));
  const stem = f.base.replace(/\.[^.]+$/, "");
  const [a, t] = extraArtistTitle(f);
  const mine = [stem, `${a} ${t}`, searchText(stem)];
  const seen = new Set<TrackId>();
  const out: Candidate[] = [];
  for (const qq of queries) {
    const r = await scApi(lib, `search/tracks?q=${encodeURIComponent(qq)}&limit=10`);
    for (const c of r.collection || []) {
      if (c.kind !== "track" || !c.permalink_url || seen.has(String(c.id))) continue;
      const id = String(c.id);   // SoundCloud's number is the text id from here on
      seen.add(id);
      const dur = Math.round((c.full_duration || c.duration || 0) / 1000);
      const user = c.user?.username || "";
      const title = c.title || "";
      let name = 0;
      for (const m of mine) name = Math.max(name, sim(m, title), sim(m, `${user} ${title}`));
      const dd = Math.abs(f.dur - dur);
      const score = name + (dd < 3 ? 0.15 : dd < 10 ? 0.07 : 0);
      out.push({ id, url: c.permalink_url, title, user, dur,
                 score: Math.round(Math.min(1, score) * 100) / 100, name: Math.round(name * 100) / 100,
                 dur_diff: Math.round(dur - f.dur), in_playlist: inPl.get(id) || null });
    }
  }
  // the playlist's own tracks on top, then SoundCloud's (a playlist track SoundCloud found too is listed once)
  const sc = out.filter((c) => !local.some((l) => l.id === c.id)).sort((a, b) => b.score - a.score);
  return Object.assign([...local, ...sc].slice(0, local.length + 6), { sc_searched: true });
}

/** Accept without asking when either: close name AND same length with a clear
 *  gap to the runner-up (remix vs original normalise to the same words); or an
 *  essentially exact name with a big gap, whatever the length — that's the
 *  radio edit of your extended file, and for "add it to the playlist" it's
 *  the right track. */
function confident(c: Candidate[]): boolean {
  if (!c.length || c[0].in_playlist) return false;
  const gap = c.length === 1 ? 1 : c[0].score - c[1].score;
  return (c[0].score >= 0.75 && Math.abs(c[0].dur_diff) <= 3 && gap >= 0.08)
      || (c[0].name >= 0.9 && gap >= 0.2); // other artists' same-titled songs score ~0.73
}

export async function findTrack(data: any): Promise<any> {
  const lib = workLib();
  const f = (await scanLocal(lib)).find((x) => x.name === data.file);
  if (!f) throw appError("file_not_found", "file not found in the collection");
  const q = String(data.q || "").trim() || extraQuery(f);
  // what Find all saw of this file, for its own query: shown at once (Search still asks SoundCloud, broad)
  if (!data.broad && queryOf(q) === extraQuery(f)) {
    const r = validLook(f), c = r ? lookCandidates(r, playlistPlaces(lib)) : [];
    if (c.some((x) => x.score >= 0.5)) return { q, candidates: c, sc_searched: true, saved: true };
  }
  // the active playlist first; SoundCloud when nothing there is sure, or when asked (broad)
  const c = await searchCandidates(lib, f, q, { local: true, broad: !!data.broad });
  return { q, candidates: [...c], sc_searched: c.sc_searched !== false };
}

/** Remember the SoundCloud track picked for a file (null = forget). If the track
 *  is already in the playlist this is really a manual match, so pin it instead. */
export async function setFound(data: any): Promise<any> {
  const lib = workLib();
  const key = "x:" + libPath(lib, String(data.file || ""));
  const t = data.track;
  const fkey = "f:" + String(data.file || "");
  if (!t) {
    const was = STATE.found[key];
    const ref = was ? logSnap(fkey, "found_forget", { name: `${was.user} - ${was.title}` }, snapOf([["found", key]])) : null;
    delete STATE.found[key]; saveState();
    return answerWith(ref);
  }
  if ((lib.playlist?.tracks || []).some((p) => p.id === t.id)) { delete STATE.found[key]; return setAssign({ id: t.id, file: data.file }); }
  const ref = logSnap(fkey, "found", { name: `${t.user || ""} - ${t.title || ""}` }, snapOf([["found", key], ["no_sc", key]]));
  if (STATE.no_sc?.[key]) { delete STATE.no_sc[key]; if (!Object.keys(STATE.no_sc).length) delete STATE.no_sc; }
  STATE.found[key] = { id: String(t.id), url: String(t.url), title: String(t.title || ""),
                       user: String(t.user || ""), dur: Number(t.dur) || 0 };
  saveState();
  return answerWith(ref);
}

/** "Not on SoundCloud" on a collection file ({file, on}; on: false takes it off): Find all skips the
 *  file and its row stops offering Find. A SoundCloud track found for it before is forgotten. */
export async function setNoSc(data: any): Promise<any> {
  const lib = workLib();
  const name = String(data.file || "");
  if (!name) throw appError("bad_request", "no file given");
  const key = "x:" + libPath(lib, name);
  const on = data.on !== false;
  const ref = logSnap("f:" + name, on ? "no_sc" : "no_sc_off", {}, snapOf([["no_sc", key], ["found", key]]));
  if (on) {
    const marks = STATE.no_sc || (STATE.no_sc = {});
    if (!marks[key]) marks[key] = { at: Date.now() };   // marked already: as it was
    delete STATE.found[key];
  } else if (STATE.no_sc?.[key]) {
    delete STATE.no_sc[key];
    if (!Object.keys(STATE.no_sc).length) delete STATE.no_sc;
  }
  saveState();
  return answerWith(ref);
}

/** The delete or the bulk move that goes now, for GET /api/run/progress: one at a time, claimed by the route before
 *  the request is queued, so a second click is told at once */
export const FILE_RUN: { running: boolean; kind: "delete" | "move"; done: number; total: number; run: string; stop: boolean } =
  { running: false, kind: "delete", done: 0, total: 0, run: "", stop: false };
/** POST /api/collection/delete/stop: the delete going ends after the file it is on */
export function stopFileRun(): { files: typeof FILE_RUN } {
  if (FILE_RUN.running && FILE_RUN.kind === "delete") FILE_RUN.stop = true;
  return { files: FILE_RUN };
}
export function claimFileRun(kind: "delete" | "move"): string {
  if (FILE_RUN.running) throw appError("files_running", "files are being moved or deleted; wait until that is done");
  const run = newRun(kind === "delete" ? "del" : "move");
  Object.assign(FILE_RUN, { running: true, kind, done: 0, total: 0, run, stop: false });
  return run;
}
export function releaseFileRun(): void { FILE_RUN.running = false; }
/** Find all as it goes (findAll), for the same route: one at a time; `stop` ends it after the file it is on */
export const FIND_RUN: { running: boolean; done: number; total: number; stop: boolean; report: any } =
  { running: false, done: 0, total: 0, stop: false, report: null };
const fileRunTotal = (run: string, total: number) => { if (FILE_RUN.run === run) FILE_RUN.total = total; };
const fileRunStep = (run: string) => { if (FILE_RUN.run === run) FILE_RUN.done++; };

/** Delete files of the collection no playlist uses ({files: names}): each goes to the backups
 *  (originals/<lib>/replaced/, which Clean backups empties) with its history line, and Undo puts it
 *  back where it was. A file a playlist uses is refused; what DJ HQ remembers of a deleted file goes. */
export const deleteFiles = (data: any, run = newRun("del")): Promise<any> => historyRun(() => deleteRun(data, run));
async function deleteRun(data: any, run: string): Promise<any> {
  const lib = workLib();
  const names: string[] = (Array.isArray(data.files) ? data.files : [data.file]).filter(Boolean).map(String);
  if (!names.length) throw appError("bad_request", "no file given");
  const byName = new Map<string, any>(((await collectionView()).files || []).map((r: any) => [r.name, r]));
  const undo: HistRef[] = [], errors: string[] = [], error_items: ErrorItem[] = [];
  let done = 0;
  // keep_copy ("Delete unmatched copies"): a file goes only while another copy of its recording stays
  const copies = new Map<number, any[]>();
  if (data.keep_copy) for (const r of byName.values()) if (r.dup) copies.set(r.dup.group, [...(copies.get(r.dup.group) || []), r]);
  const going = new Set(names.map((n) => byName.get(n)?.path));
  /** the other members of the group that are on disk right now, are not this very file and are not in this request */
  const staying = (r: any): any[] => {
    let own: fs.Stats;
    try { own = fs.statSync(r.path); } catch { return []; }
    return !r.dup ? [] : (copies.get(r.dup.group) || []).filter((m) => {
      if (going.has(m.path)) return false;
      try { const st = fs.statSync(m.path); return st.isFile() && !(st.ino && st.ino === own.ino && st.dev === own.dev); }
      catch { return false; }
    });
  };
  const sounds = new Map<string, Int16Array>();   // the files that stay, decoded once per content (path, size and time)
  /** throws unless one of the files that stay holds the whole recording of `r`; answers that it may go */
  const checkCopy = async (r: any): Promise<void> => {
    const others = staying(r);
    if (!others.length) throw appError("delete_last_copy", `${r.disp}: no other copy is left, so it was not deleted`, { name: r.disp });
    const was = exactStamp(r.path);
    let mine: Int16Array | null = null;
    for (const m of others) {
      const before = exactStamp(m.path);
      let same = false;
      try {
        if (sameBytes(r.path, m.path)) same = true;
        else {
          mine = mine || await wholeSound(r.path);
          const key = m.path + "\0" + before;
          let theirs = sounds.get(key);
          if (!theirs) { theirs = await wholeSound(m.path); sounds.clear(); sounds.set(key, theirs); }
          same = sameSound(theirs, mine, r.lossy || m.lossy ? COPY_REST.lossy : COPY_REST.lossless);
        }
      } catch { /* one that can't be read whole proves nothing */ }
      if (same && exactStamp(r.path) === was && exactStamp(m.path) === before) return;
    }
    throw appError("delete_not_copy", `${r.disp}: it differs from the copies that stay, so it was not deleted`, { name: r.disp });
  };
  fileRunTotal(run, names.length);
  const lease = await fileLease(names.map((n) => byName.get(n)?.path), "delete");
  let stopped = false;
  try { for (const n of names) {
    const r = byName.get(n);
    await new Promise<void>((next) => setImmediate(next));   // the count is polled while the run goes
    if (FILE_RUN.run === run && FILE_RUN.stop) { stopped = true; break; }
    try {
      lease.check();
      if (!r || !fs.existsSync(r.path)) throw appError("delete_gone", `${path.basename(n)}: no longer in the collection`, { name: path.basename(n) });
      if (r.in.length) throw appError("delete_used", `${r.disp}: a playlist uses this file`, { name: r.disp });
      if (data.keep_copy) { await checkCopy(r); lease.check(); }
      const p: string = r.path, key = "x:" + p;
      const snap = snapOf([["found", key], ["edits", key], ["no_sc", key], ["sc_look", key], ["dl_origin", p]]);
      const at = replacedName(lib, path.basename(p));
      putAway(p, at, { kind: "deleted", run, from: p, snap });
      delete STATE.found[key]; delete STATE.edits[key];
      if (STATE.no_sc) delete STATE.no_sc[key];
      if (STATE.sc_look) { delete STATE.sc_look[key]; if (!Object.keys(STATE.sc_look).length) delete STATE.sc_look; }
      if (STATE.dl_origin) delete STATE.dl_origin[p];
      delete STATE.dur_cache[p];
      undo.push(logAction("f:" + n, "delete", { file: r.disp }, { type: "deleted", from: p, at, snap }));
      done++;
      saveState();   // the record and the history line, before the next file
    } catch (e: any) { errors.push(e.message); error_items.push(errItem(r?.disp || path.basename(n), e)); }
    fileRunStep(run);
  } } finally { lease.release(); }
  saveState();
  const view = await buildView();
  view.delete_report = { done, undo, errors, error_items, run, ...(stopped ? { stopped } : {}) };
  return view;
}
/** may a file that was put away go back to `to`? Its music folder is there, and `to` really lies in the collection */
function checkGoesBack(to: string): void {
  const root = rootOf(to), name = path.basename(to);
  if (!root || !fs.existsSync(root.path)) throw appError("undo_no_folder", `${name}: its music folder is not there, so nothing was moved`, { name });
  checkWritable(to);
}
/** ... and the move back, a missing subfolder made again */
function backInPlace(from: string, to: string): void {
  checkGoesBack(to);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  checkWritable(to);
  takeOut(from, to, () => backupMove(from, to));
}
/** Undo of a delete: the file back where it was, and what DJ HQ remembered of it */
function undoDelete(u: any): void {
  const from = String(u.from), at = String(u.at);
  if (!fs.existsSync(at)) throw appError("undo_file_gone", `${path.basename(at)}: no longer in the backups`, { name: path.basename(at) });
  if (fs.existsSync(from)) throw appError("undo_taken", `${path.basename(from)}: a file of that name is there again`, { name: path.basename(from) });
  backInPlace(at, from);
  putSnap(u.snap as Snap);
}

/** files a Find all run looks up at most (`cap`; a test lowers it) */
const FIND_ALL = { cap: 300 };
/** POST /api/find-all/stop: the run going ends after the file it is on */
export function stopFindAll(): { find: typeof FIND_RUN } {
  if (FIND_RUN.running) FIND_RUN.stop = true;
  return { find: FIND_RUN };
}
/** the failures that are the network's or SoundCloud's, not the file's */
const scTrouble = (e: any): boolean => e?.code === "sc_offline" || e?.code === "sc_unreachable"
  || (e?.code === "http_status" && (e.status === 429 || e.status >= 500));
/** Look up the collection files in no playlist that nothing has settled (not found, not marked "not on
 *  SoundCloud"): with `files` exactly those of them, in that order; else up to FIND_ALL.cap a run, files with no record
 *  of an earlier look first, then the oldest look. A sure hit becomes the file's found track; everything else is kept
 *  as the file's record (putLook) for its row and for Find. `left`: files that still have no record after the run.
 *  `turn` runs the plan and each file's result in the server's queue; a SoundCloud request never holds it. */
export async function findAll(opts: { files?: string[] } = {}, turn: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()): Promise<any> {
  if (FIND_RUN.running) throw appError("find_running", "a search on SoundCloud is already running");
  assertScOn();
  Object.assign(FIND_RUN, { running: true, done: 0, total: 0, stop: false, report: null });
  try {
    let found = 0, in_playlist = 0, unsure = 0, none = 0, looked = 0;
    const errors: string[] = [], error_items: ErrorItem[] = [];
    /** what a playlist can change: while it stays, the plan's idea of which files are used does */
    const sig = () => [COLL_VERSION, STATE.active, ...STATE.libraries.map((l) => l.id + ":" + (l.snap_at || 0))].join();
    let used = new Set<string>(), usedSig = "";
    const usedNames = async (): Promise<any[]> => {
      const cv = await collectionView();
      used = new Set((cv.files || []).filter((e: any) => !e.unmatched).map((e: any) => e.name));
      usedSig = sig();
      return cv.files || [];
    };
    const { lib, todo, gen } = await turn(async () => {
      const lib = workLib();   // the open playlist, else the whole collection (no playlist's tracks to prefer)
      const rows = await usedNames();
      const fmap = new Map((await scanCollection()).map((f) => [f.name, f]));
      const open = new Map(rows.filter((e: any) => e.unmatched && !e.found && !e.no_sc).map((e: any) => [e.name, fmap.get(e.name)!]));
      let todo: LocalFile[];
      if (opts.files) todo = [...new Set(opts.files)].flatMap((n) => open.get(n) || []);
      else {
        const at = (f: LocalFile): number => { const r = validLook(f); return r ? Number(r.at) || 0 : -1; };   // -1: never looked
        todo = [...open.values()].filter(Boolean);
        const order = new Map<LocalFile, number>(todo.map((f) => [f, at(f)] as [LocalFile, number]));
        todo.sort((a, b) => order.get(a)! - order.get(b)!);   // stable: the collection's order within a tie
      }
      return { lib, todo, gen: STATE_GEN };
    });
    const run = opts.files ? todo : todo.slice(0, FIND_ALL.cap);
    FIND_RUN.total = run.length;
    let stopped: "user" | "offline" | null = null, trouble = 0, unsaved = 0;
    for (const f of run) {
      if (gen !== STATE_GEN) break;   // another state: these files and records are not its own
      if (FIND_RUN.stop) { stopped = "user"; break; }
      try {
        const q = extraQuery(f);
        // the best score first: a weak playlist track (always listed first) must not hide a sure SoundCloud hit
        const c = byScore(await searchCandidates(lib, f, q, { local: true }));
        trouble = 0;
        looked++;
        await turn(async () => {
          const key = "x:" + f.path;
          if (gen !== STATE_GEN || !fs.existsSync(f.path) || STATE.found[key] || STATE.no_sc?.[key]) return;
          if (usedSig !== sig()) await usedNames();
          if (used.has(f.name) || Object.values(STATE.assigned).includes(f.name)) return;
          putLook(f, q, c);
          if (confident(c)) {
            const { id, url, title, user, dur } = c[0];
            STATE.found[key] = { id, url, title, user, dur };
            found++;
          } else {
            const kind = lookKind(c);
            if (kind === "none") none++; // nothing plausible
            else if (kind === "playlist") in_playlist++; // matcher missed it; user confirms
            else unsure++;
          }
          if (++unsaved >= 25) { saveState(); unsaved = 0; }
        });
      } catch (err: any) {
        errors.push(`${f.name}: ${err.message}`);
        error_items.push(errItem(f.name, err));
        trouble = scTrouble(err) ? trouble + 1 : 0;
        if (trouble >= 3) { stopped = "offline"; break; }
        if (err?.code === "sc_disabled") break;
      }
      FIND_RUN.done++;
    }
    return await turn(async () => {
      saveState();
      const left = todo.filter((f) => !STATE.found["x:" + f.path] && !validLook(f)).length;
      const view = await buildView();
      view.find_report = { found, in_playlist, unsure, none, left, errors, error_items, total: run.length, looked, stopped };
      FIND_RUN.report = view.find_report;
      return view;
    });
  } finally { FIND_RUN.running = false; }
}

// ---------------- the Keys page: find a track's key by ear, check rekordbox's, write it into the tag ----------------

export const keyFormat = (): KeyFormat => KEY_FORMATS.includes(STATE.settings?.key_format as KeyFormat) ? STATE.settings!.key_format! : "camelot";
/** the note names chosen in Settings, or null: the page then names them in the UI's language */
export const keyNames = (): "pl" | "us" | "hybrid" | "both" | null =>
  (["pl", "us", "hybrid", "both"] as const).find((x) => x === STATE.settings?.key_names) || null;
/** a path as rekordbox's FolderPath is compared with it (Windows: no case, one kind of slash; macOS: in NFC, as a
 *  name decomposed on disk is the same file as rekordbox's composed one) */
export const rbPathKey = (p: string) => process.platform === "win32" ? path.normalize(p).toLowerCase()
  : process.platform === "darwin" ? path.normalize(p).normalize("NFC") : path.normalize(p);

/** Every collection file with the key in its tag and rekordbox's analysis of it (key, BPM), where
 *  rekordbox has the file. `rb`: rekordbox's rows by rbPathKey, or null with why it can't be read. */
export async function keysList(rb: Map<string, { key: string; bpm: number; cues?: number }> | null, rbError: string | null): Promise<any> {
  const files = await scanCollection();
  const cam = (k: string | null | undefined) => { const x = parseKey(k); return x ? formatKey(x, "camelot") : null; };
  // where DJ HQ's drafts stand, for the rows that have one: a state, or "wait" (docs/arch/track-analysis.md)
  const drafts = draftStates(files.map((f) => f.path));
  if (drafts.changed) saveState();
  return {
    format: keyFormat(), names: keyNames(), palette: RB_PALETTE,
    rb: rb ? { on: true, n: rb.size } : { on: false, error: rbError },
    files: files.map((f) => {
      const d = drafts.map.get(f.path);
      const cs = d && (d.wait?.cues ? "wait" : d.cues !== "none" ? d.cues : null);
      const ps = d && (d.wait?.phr ? "wait" : d.phr !== "none" ? d.phr : null);
      const r = rb?.get(rbPathKey(f.path)) || null;
      const ext = path.extname(f.path).toLowerCase();
      const k = parseKey(f.key), rk = r ? parseKey(r.key) : null;
      return { name: f.name, path: f.path, disp: collDisplay(f.path), base: f.base, dur: Math.round(f.dur), ext: ext.slice(1),
        artist: (f.tags && f.tags[0]) || "", title: (f.tags && f.tags[1]) || "",
        key: f.key || null, cam: cam(f.key), can_write: ID3_EXT.includes(ext),
        rb: r ? { key: r.key || null, cam: cam(r.key), bpm: r.bpm, cues: r.cues ?? 0 } : null,
        differ: !!k && !!rk && !sameKey(k, rk), pic: !!f.pic, ...(isOnline(f) ? { cloud_only: true } : {}), ...(cs ? { cs } : {}), ...(ps ? { ps } : {}) };
    }),
  };
}

/** POST /api/keys/set {file: a collection file's path, key: any notation, or "" to take the key
 *  out}: the key goes into the file's tag in the format chosen in Settings (WAV, AIFF, MP3;
 *  bit-perfect, as Write tags). Undo puts the key it had back. */
export async function setFileKey(data: any): Promise<any> {
  const p = path.resolve(String(data.file || ""));
  let isFile = false;
  try { isFile = !!rootOf(p) && fs.statSync(p).isFile(); } catch { /* gone */ }
  if (!isFile) throw appError("key_file_gone", "that file is not in the collection any more", { name: path.basename(p) });
  const ext = path.extname(p).toLowerCase();
  if (!ID3_EXT.includes(ext)) throw appError("key_format_unsupported", "DJ HQ writes keys into WAV, AIFF and MP3 files", { ext: ext.slice(1).toUpperCase() });
  const raw = String(data.key ?? "").trim();
  const k = raw ? parseKey(raw) : null;
  if (raw && !k) throw appError("key_unreadable", "that is not a key DJ HQ can read", { key: raw });
  const fmt: KeyFormat = KEY_FORMATS.includes(data.format) ? data.format : keyFormat();
  const want = k ? formatKey(k, fmt) : null;
  const before = readKeyInfo(p).key || null;
  if (before === want) return { unchanged: true, key: before };
  const lease = await fileLease([p], "key");
  try { lease.check(); await writeTags(p, "", "", "", undefined, want); } finally { lease.release(); }
  const ref = logAction("f:" + p, want ? "key" : "key_off", { key: want || "", file: collDisplay(p) }, { type: "key", file: p, before, after: want });
  saveState();
  return { key: want, cam: k ? formatKey(k, "camelot") : null, undo: [ref] };
}
async function undoKey(u: any): Promise<void> {
  const p = String(u.file);
  if (!fs.existsSync(p)) throw appError("key_file_gone", "that file is not in the collection any more", { name: path.basename(p) });
  if ((readKeyInfo(p).key || null) !== (u.after || null))
    throw appError("undo_key_changed", "the file's key was changed since, so it stays", { name: path.basename(p) });
  await writeTags(p, "", "", "", undefined, u.before || null);
}

// ---------------- track analysis: cues and grids ----------------

/** a cue as Track analysis keeps it (the same shape rekordbox.ts reads and writes) */
export interface TrackCue { kind: "hot" | "memory"; slot?: number; ms: number; out?: number | null; comment?: string;
  /** DJ HQ's colour (#rrggbb; shown, and written into the xml) */ color?: string;
  /** rekordbox's own colour of a cue read from it: [Color, ColorTableIndex], written back as it was */ rb_color?: [number, number] | null;
  /** a memory cue's loop that turns on by itself when the track is loaded (rekordbox's Active Loop; one per track) */ active?: boolean; }
/** the rekordbox side, wired by rekordbox.init(): read a file's cues and grid, write its cues */
let RB_TRACK: { info: (p: string, hint?: { artist?: string; title?: string; dur?: number }) => any; write: (p: string, cues: TrackCue[], pads?: string[], seen?: TrackCue[], row?: string) => Promise<{ before: TrackCue[]; backup: string | null; undo: any }>;
  /** rekordbox's row for the file, by its ID (rekordbox.rowId) */ row?: (p: string) => string | null;
  undo: (p: string, u: any) => Promise<void>;
  /** whether rekordbox runs (null: it couldn't be checked) */ running?: () => Promise<boolean | null>;
  /** the copy rekordbox is read from follows rekordbox now */ fresh?: () => void;
  cuesOf?: (paths: string[], phrasesFor: Set<string>) => { map: Map<string, { cues: TrackCue[]; sha: string | null }> | null; error: string | null };
  phrases?: (p: string, edits: { beat: number; from: number; kind?: number }[], sha: string, row?: string) => Promise<{ unchanged?: true; ext?: string; backup?: string; sha_before?: string; sha_after?: string }>;
  phrasesUndo?: (u: any) => Promise<void> } | null = null;
export function setRbTrack(fn: typeof RB_TRACK): void { RB_TRACK = fn; }

/** DJ HQ's cues of every file (by absolute path) and the beat grids set by hand
 *  ({bpm, ms}: the tempo and the time of a first beat of a bar), in STATE (kv rows) */
const cueMap = (): Record<string, TrackCue[]> => (STATE as any).cues || ((STATE as any).cues = {});
const gridMap = (): Record<string, { bpm: number; ms: number }> => (STATE as any).grids || ((STATE as any).grids = {});
/** the bar each file's highlighted every-Nth-bar markers start at (`phrase_bar`, by absolute path; bar 1 is the default and keeps nothing; a bar after it, or 0 and below
 *  for a phrase that began before the track's first bar, is kept); this computer only, it does not ride with the grid so a grid reset leaves it */
const phraseBarMap = (): Record<string, number> => (STATE as any).phrase_bar || ((STATE as any).phrase_bar = {});
/** the length of the highlighted phrase a file may be set to (`phrase_len`, by absolute path; none stored = the Settings' `bar_phrase`) */
const phraseLenMap = (): Record<string, number> => (STATE as any).phrase_len || ((STATE as any).phrase_len = {});
export const PHRASE_LENS = [4, 8, 16, 32];
export const PHRASE_BAR_MAX = 9999;
/** 0 and below: the phrases count back from a virtual start before the track; the longest highlight is every 32nd bar, so 31 bars back is all there is */
export const PHRASE_BAR_MIN = -31;

export function trackFile(data: any): string {
  const p = path.resolve(String(data.path || data.file || ""));
  let ok = false;
  try { ok = !!rootOf(p) && fs.statSync(p).isFile(); } catch { /* gone */ }
  if (!ok) throw appError("key_file_gone", "that file is not in the collection any more", { name: path.basename(p) });
  return p;
}
export function cleanCues(list: any): TrackCue[] {
  if (!Array.isArray(list)) throw appError("bad_request", "cues must be a list");
  const out: TrackCue[] = [], used = new Set<number>();
  for (const c of list.slice(0, 200)) {
    const ms = Math.round(Number(c?.ms)), out0 = c?.out == null ? null : Math.round(Number(c.out));
    if (!isFinite(ms) || ms < 0) continue;
    const loop = out0 != null && isFinite(out0) && out0 > ms ? out0 : null;
    const comment = String(c?.comment || "").slice(0, 255);   // rekordbox's column is VARCHAR(255)
    const extra: Partial<TrackCue> = {};
    if (/^#[0-9a-f]{6}$/i.test(String(c?.color || ""))) extra.color = String(c.color).toLowerCase();
    if (Array.isArray(c?.rb_color) && c.rb_color.length === 2 && c.rb_color.every((x: any) => Number.isInteger(x))) extra.rb_color = [c.rb_color[0], c.rb_color[1]];
    if (c?.kind === "hot") {
      const slot = Math.round(Number(c.slot));
      if (!(slot >= 0 && slot < 8) || used.has(slot)) continue;
      used.add(slot); out.push({ kind: "hot", slot, ms, out: loop, comment, ...extra });
    } else {
      // only a loop can turn on by itself, and only one per track
      if (c?.active === true && loop && !out.some((x) => x.active)) extra.active = true;
      out.push({ kind: "memory", ms, out: loop, comment, ...extra });
    }
  }
  // one order for the same cues however they came: by time, then memory before hot, then pad
  return out.sort((a, b) => a.ms - b.ms || (a.kind === b.kind ? 0 : a.kind === "memory" ? -1 : 1) || (a.slot ?? -1) - (b.slot ?? -1));
}
/** the place in rekordbox's palette of the colour a cue has there: DJ HQ's colour's nearest, else rekordbox's own, and
 *  for a hot cue without any its pad's colour */
const cueColorIdx = (c: TrackCue): number => c.color ? rbColorIndex(c.color) : c.rb_color ? c.rb_color[1]
  : c.kind === "hot" ? rbColorIndex(cueColors()[c.slot ?? 0]) : 0;
/** what decides whether two cue lists are the same in rekordbox: kind, pad, position, loop, comment and palette colour */
const cueKey = (c: TrackCue) => JSON.stringify([c.kind, c.slot ?? -1, c.ms, c.out || 0, c.comment || "", cueColorIdx(c), c.active ? 1 : 0]);
const cueSig = (l: TrackCue[]) => JSON.stringify(cleanCues(l).map(cueKey));
export const sameCues = (a: TrackCue[], b: TrackCue[]) => cueSig(a) === cueSig(b);

// ---------------- drafts, the waiting list and conflicts (docs/arch/track-analysis.md) ----------------

/* All by absolute path and of this computer only (never synced or exported; a renamed or converted file keeps them, as it
 * keeps the phrase start bar): `cue_base` is the cues rekordbox had when the draft was started, `cue_prev` what "Use cues
 * from rekordbox" replaced, `phr_draft` phrases not saved yet, `rb_wait` what waits for rekordbox to close. */
interface CuePrev { cues: TrackCue[] | null; base: TrackCue[] | null }
export interface PhraseDraft { edits: { beat: number; from: number; kind?: number }[]; sha: string }
/** `seen`: rekordbox's cues as the page showed them at Save; `list`: the cues confirmed by that Save (or changed here
 *  since); `row`: rekordbox's row the save was confirmed for, the only one it is written to; `error`: why the last try
 *  failed (that part waits no longer) */
interface RbWait { at: number; row?: string; cues?: { seen: TrackCue[]; list: TrackCue[] }; phr?: true; error?: string }
/** a waiting entry as the page gets it */
interface WaitFlags { cues?: true; phr?: true; error?: string }
const baseMap = (): Record<string, TrackCue[]> => (STATE as any).cue_base || ((STATE as any).cue_base = {});
const prevMap = (): Record<string, CuePrev> => (STATE as any).cue_prev || ((STATE as any).cue_prev = {});
const phraseDraftMap = (): Record<string, PhraseDraft> => (STATE as any).phr_draft || ((STATE as any).phr_draft = {});
const waitMap = (): Record<string, RbWait> => (STATE as any).rb_wait || ((STATE as any).rb_wait = {});
const rbSwitchOn = (): boolean => !!(STATE.settings as any)?.rekordbox?.on;
/** how many times the switch has been turned off (rbWaitClear): a save asked for before the last time neither writes nor
 *  waits, also when the switch is on again */
let RB_OFFS = 0;
export const rbOffs = (): number => RB_OFFS;
/** drafts are not queued (server.ts): a write that had to wait, or is on its way, tells one that came after it was
 *  asked for by this count of the edits kept, and leaves it */
let EDITS = 0;
const EDITED = new Map<string, number>();
const edited = (kind: "cues" | "phr", p: string): void => { EDITED.set(kind + ":" + p, ++EDITS); };
const editedSince = (kind: "cues" | "phr", p: string, since: number): boolean => (EDITED.get(kind + ":" + p) || 0) > since;
/** the two counts as they were when what runs now was asked for. The server takes them as a request comes in, so they
 *  hold through the request's wait in the queue; rekordbox.ts refuses every write once `offs` has moved on (mustBeOn). */
const RB_ASKED = new AsyncLocalStorage<{ offs: number; edits: number }>();
export const rbAskedOffs = (): number => RB_ASKED.getStore()?.offs ?? RB_OFFS;
const askedEdits = (): number => RB_ASKED.getStore()?.edits ?? EDITS;
/** runs `fn` as asked for now: a request as it comes in, a timer's round (a timer keeps what its maker was asked at) */
export const rbAskedNow = <T>(fn: () => T): T => RB_ASKED.run({ offs: RB_OFFS, edits: EDITS }, fn);
/** runs `fn` as asked for now, unless what calls it was asked for earlier */
export const rbAsked = <T>(fn: () => T): T => RB_ASKED.getStore() === undefined ? rbAskedNow(fn) : fn();
const rbOffSince = (since: number): void => {
  if (since !== RB_OFFS) throw appError("rb_off", "the rekordbox connection is off in Settings");
};

/** where DJ HQ's draft stands against rekordbox: `none` (no draft, or rekordbox doesn't have the file or can't be read),
 *  `same` (saved), `newer` (not changed in DJ HQ, rekordbox's cues are shown), `unsaved` (saving loses nothing made in
 *  rekordbox), `ask` (the user decides) */
export type CueState = "none" | "same" | "newer" | "unsaved" | "ask";
export type PhraseState = "none" | "unsaved" | "ask";
export function cueState(draft: TrackCue[] | undefined, base: TrackCue[] | undefined, rb: TrackCue[] | null): CueState {
  if (!draft || !rb) return "none";
  if (sameCues(draft, rb)) return "same";
  if (base && sameCues(draft, base)) return "newer";
  if (!draft.length && rb.length) return "ask";   // removing every cue is never done unasked
  // without a base, a cue of the draft that rekordbox lacks may be one deleted there since: the user decides
  return base && sameCues(rb, base) ? "unsaved" : "ask";
}
/** `sha` of the file's analysis as it is now: null when it has none, undefined when rekordbox doesn't have the file or can't be read */
const phraseState = (d: PhraseDraft | undefined, sha: string | null | undefined): PhraseState =>
  !d || sha === undefined ? "none" : d.sha === sha ? "unsaved" : "ask";
/** rekordbox's cues in an answer of `RB_TRACK.info`, null when it doesn't have the file or can't be read */
const rbCuesIn = (info: any): TrackCue[] | null => info && !info.error && info.in_rb && Array.isArray(info.cues) ? info.cues : null;
/** the cues DJ HQ's newest save of this file wrote into rekordbox, not undone since */
function lastWritten(p: string): TrackCue[] | null {
  let best: any = null;
  for (const e of STATE.history?.["f:" + p] || [])
    if (e.kind === "rb_cues" && !e.undone && e.undo?.type === "rbcues" && Array.isArray(e.undo.after) && (!best || e.at > best.at)) best = e;
  return best ? best.undo.after : null;
}
/** where the file's draft stands against rekordbox's cues now (`rb`). A draft without a base (made before DJ HQ kept
 *  one) takes one here, and the base follows rekordbox while the draft equals it; `changed`: the caller saves. */
function lookAt(p: string, rb: TrackCue[] | null): { state: CueState; changed: boolean } {
  const draft = cueMap()[p];
  if (!draft || !rb) return { state: "none", changed: false };
  let base: TrackCue[] | undefined = baseMap()[p], changed = false;
  if (sameCues(draft, rb)) {
    if (!base || !sameCues(base, rb)) { baseMap()[p] = cleanCues(rb); changed = true; }
    return { state: "same", changed };
  }
  if (!base) {
    const after = lastWritten(p);
    if (after) { base = baseMap()[p] = cleanCues(after); changed = true; }
  }
  return { state: cueState(draft, base, rb), changed };
}

const waitFlags = (p: string): WaitFlags | null => {
  const w = waitMap()[p];
  return !w ? null : { ...(w.cues ? { cues: true as const } : {}), ...(w.phr ? { phr: true as const } : {}), ...(w.error ? { error: w.error } : {}) };
};
/** a rename or conversion rekordbox has not taken over yet (src/rekordbox.ts renames its row once it is closed): it
 *  still knows the file under the old path, so a waiting save of it goes on waiting */
const rbRenaming = (p: string): boolean => !!(STATE.settings as any)?.rekordbox?.renames?.some((x: any) => x.to === p);
/** takes a part of a file's waiting entry (or all of it) off the list; an entry with nothing left goes */
function dropWait(p: string, part?: "cues" | "phr"): void {
  const w = waitMap()[p];
  if (!w) return;
  if (part) { delete w[part]; delete w.error; }
  if (!part || (!w.cues && !w.phr)) delete waitMap()[p];
}
function putWait(p: string, part: "cues" | "phr", seen?: TrackCue[]): void {
  const w = waitMap()[p] || (waitMap()[p] = { at: Date.now() });
  delete w.error;
  const row = RB_TRACK?.row?.(p);
  if (row != null) w.row = row;
  if (part === "cues") w.cues = { seen: cleanCues(seen), list: cleanCues(cueMap()[p] || []) }; else w.phr = true;
}
/** a waiting save carries the cues the user confirmed: a draft that is no longer them (sync brought another list) waits
 *  no more and shows as not saved or to decide. True when it was taken off: the caller saves. */
function checkWait(p: string): boolean {
  const w = waitMap()[p], draft = cueMap()[p];
  if (!w?.cues || (draft && sameCues(draft, w.cues.list || []))) return false;
  dropWait(p, "cues");
  return true;
}
/** a change of the draft made here goes with its waiting save */
function followWait(p: string): void {
  const w = waitMap()[p];
  if (w?.cues) w.cues.list = cleanCues(cueMap()[p] || []);
}

/** rekordbox's cues (and, for `phrasesFor`, the phrase analysis) of many files, by path; a file it doesn't have is not there */
function readMany(paths: string[], phrasesFor: Set<string>): Map<string, { cues: TrackCue[]; sha: string | null }> {
  if (!RB_TRACK) return new Map();
  if (RB_TRACK.cuesOf) return RB_TRACK.cuesOf(paths, phrasesFor).map || new Map();
  const out = new Map<string, { cues: TrackCue[]; sha: string | null }>();
  for (const p of paths) {
    const info = RB_TRACK.info(p), cues = rbCuesIn(info);
    if (cues) out.set(p, { cues, sha: info.phrases?.sha ?? null });
  }
  return out;
}
interface FileDraft { cues: CueState; phr: PhraseState; wait: WaitFlags | null; rb: TrackCue[] | null }
/** where the drafts of these files stand, with one read of rekordbox; a file without a draft or a waiting entry is left out */
function draftStates(paths: string[]): { map: Map<string, FileDraft>; changed: boolean } {
  const cues = cueMap(), phr = phraseDraftMap(), wait = waitMap();
  const own = paths.filter((p) => cues[p] || phr[p] || wait[p]);
  const read = own.length ? readMany(own, new Set(own.filter((p) => phr[p]))) : new Map<string, { cues: TrackCue[]; sha: string | null }>();
  const map = new Map<string, FileDraft>();
  let changed = false;
  for (const p of own) {
    changed = checkWait(p) || changed;
    const r = read.get(p), look = lookAt(p, r ? r.cues : null);
    changed = changed || look.changed;
    map.set(p, { cues: look.state, phr: phraseState(phr[p], r ? r.sha : undefined), wait: waitFlags(p), rb: r ? r.cues : null });
  }
  return { map, changed };
}
/** every file of the collection that has a draft or waits */
function draftPaths(): string[] {
  const all = new Set([...Object.keys(cueMap()), ...Object.keys(phraseDraftMap()), ...Object.keys(waitMap())]);
  return [...all].filter((p) => { try { return !!rootOf(p) && fs.statSync(p).isFile(); } catch { return false; } });
}

/** One file for Track analysis: DJ HQ's cues (null = none kept yet, or none changed here while rekordbox's did), where they
 *  and the phrase draft stand against rekordbox, the grid set by hand, and what rekordbox has (cues, grid, in_rb, error) */
export function trackOf(data: any): any {
  const p = trackFile(data);
  // the file's tags and length, so rekordbox can name the same recording kept under another path
  const ce = STATE.dur_cache[p], tags: any[] = Array.isArray(ce?.[4]) ? ce![4] : [];
  const hint = { artist: String(tags[0] || ""), title: String(tags[1] || ""), dur: Number(ce?.[2]) || 0 };
  const rb = RB_TRACK ? RB_TRACK.info(p, hint) : { in_rb: false, cues: [], grid: null, error: "rb_driver_missing" };
  const look = lookAt(p, rbCuesIn(rb)), stale = checkWait(p);
  if (look.changed || stale) saveState();
  const draft = phraseDraftMap()[p], sha = rb.error || !rb.in_rb ? undefined : rb.phrases?.sha ?? null;
  return { path: p, cues: look.state === "newer" ? null : cueMap()[p] || null, state: look.state, prev: !!prevMap()[p], wait: waitFlags(p),
    phr_draft: draft || null, phr_state: phraseState(draft, sha),
    grid: gridMap()[p] || null, phrase_bar: phraseBarMap()[p] ?? 1, phrase_len: phraseLenMap()[p] ?? null, rb };
}
/** what "Use cues from rekordbox" replaced comes back */
function takeBack(p: string): void {
  const prev = prevMap()[p];
  if (!prev) return;
  if (prev.cues) cueMap()[p] = prev.cues; else delete cueMap()[p];
  if (prev.base) baseMap()[p] = prev.base; else delete baseMap()[p];
  delete prevMap()[p];
}
/** `cues` become the file's draft. A draft with no change of DJ HQ's yet (none, or one equal to its base or to `seen`) is
 *  new: it takes `seen`, rekordbox's cues as the page had them (null: rekordbox doesn't have the file), as its base. */
function keepDraft(p: string, cues: TrackCue[], seen: TrackCue[] | null): void {
  const old = cueMap()[p], base = baseMap()[p];
  if (!old || (!!base && sameCues(old, base)) || (!!seen && sameCues(old, seen))) {
    if (seen) baseMap()[p] = seen; else delete baseMap()[p];
  }
  cueMap()[p] = cues;
}
/** Keep DJ HQ's cues of a file (no history: a draft until it is saved to rekordbox or exported).
 *  `base`: rekordbox's cues as the page has them, kept when the draft is new (the file then had no change of DJ HQ's).
 *  `keep_prev`: what was there can be brought back (cues taken from another copy of the file).
 *  `take`: "rb" sets the draft aside (rekordbox's cues show), "back" brings it back. `cues: null` drops everything. */
export function setTrackCues(data: any): any {
  const p = trackFile(data);
  edited("cues", p);
  checkWait(p);   // before this change: a list that came from elsewhere is not confirmed by an edit of it
  if (data.take === "rb") {
    if (cueMap()[p]) {
      prevMap()[p] = { cues: cueMap()[p], base: baseMap()[p] || null };
      delete cueMap()[p]; delete baseMap()[p];
    }
    dropWait(p, "cues");
  } else if (data.take === "back") takeBack(p);
  else if (data.cues === null) {
    delete cueMap()[p]; delete baseMap()[p]; delete prevMap()[p];
    dropWait(p, "cues");
  } else {
    const cues = cleanCues(data.cues), seen = data.base == null ? null : cleanCues(data.base);
    const old = cueMap()[p];
    if (data.keep_prev === true) prevMap()[p] = { cues: old || null, base: baseMap()[p] || null };
    // rekordbox's own cues kept as a draft (an XML export) are no edit: what was set aside can still come back
    else if (old || !seen || !sameCues(cues, seen)) delete prevMap()[p];
    keepDraft(p, cues, seen);
    // a waiting track stays on the list with the newer edit; removing every cue is asked first, so it leaves it
    if (!cues.length || waitMap()[p]?.error) dropWait(p, "cues");
  }
  followWait(p);
  saveState();
  return { cues: cueMap()[p] || null, prev: !!prevMap()[p], wait: waitFlags(p) };
}
/** phrase edits as the page sends them, checked */
function phraseEdits(list: unknown): PhraseDraft["edits"] {
  if (!Array.isArray(list) || !list.length || list.length > 500) throw appError("bad_request", "no phrases");
  return list.map((x: any) => {
    const beat = Math.round(Number(x?.beat)), from = Math.round(Number(x?.from)), kind = x?.kind == null ? null : Math.round(Number(x.kind));
    if (!isFinite(beat) || !isFinite(from) || (kind !== null && !isFinite(kind))) throw appError("bad_request", "a phrase needs a beat and its number");
    return { beat, from, ...(kind !== null ? { kind } : {}) };
  });
}
/** keep the phrases being edited of a file (`edits` null: none); `sha` is rekordbox's analysis as the page read it */
export function setPhraseDraft(data: any): any {
  const p = trackFile(data);
  edited("phr", p);
  if (data.edits === null) { delete phraseDraftMap()[p]; dropWait(p, "phr"); }
  else {
    const sha = String(data.sha || "");
    if (!sha) throw appError("bad_request", "phrases need the analysis they were made on");
    phraseDraftMap()[p] = { edits: phraseEdits(data.edits), sha };
    if (waitMap()[p]?.error) dropWait(p, "phr");
  }
  saveState();
  return { phr_draft: phraseDraftMap()[p] || null, wait: waitFlags(p) };
}
/** the grid of a file set by hand: {bpm, ms}, or reset (null) back to rekordbox's or DJ HQ's guess */
export function setTrackGrid(data: any): any {
  const p = trackFile(data);
  if (data.grid === null) delete gridMap()[p];
  else {
    const bpm = Number(data.grid?.bpm), ms = Number(data.grid?.ms);
    if (!(bpm >= 40 && bpm <= 300) || !isFinite(ms)) throw appError("bad_request", "the grid needs a tempo of 40–300 BPM and a time");
    gridMap()[p] = { bpm: Math.round(bpm * 100) / 100, ms: Math.round(ms * 10) / 10 };
  }
  saveState();
  return { grid: gridMap()[p] || null };
}
/** The bar the highlighted every-Nth-bar markers of a file start at (`bar`: a whole bar number, 1 or more or 0 down to -31, a start
 *  before the track's first bar; 1, or null, is the default and keeps nothing) and/or how long a phrase is (`len`: 4, 8, 16 or 32 bars,
 *  null = the Settings' choice, which keeps nothing). Whichever of the two is sent is checked first and set together; with neither,
 *  `bar` is null. Like the hand grid it is not in the history: nothing of rekordbox's changes, and a value that is already kept answers
 *  `unchanged: true` without saving. The answer holds `phrase_bar` and/or `phrase_len` as asked. */
export function setTrackPhraseBar(data: any): any {
  const p = trackFile(data);
  const hasLen = "len" in data, hasBar = "bar" in data || !hasLen;
  let bar = 1, len: number | null = null;
  if (hasBar) {
    const raw = data.bar;
    bar = raw === null || raw === undefined ? 1 : typeof raw === "number" ? raw : NaN;   // 0 is a bar now: "", false and [] must not pass as 0
    if (!Number.isInteger(bar) || bar < PHRASE_BAR_MIN || bar > PHRASE_BAR_MAX) throw appError("bad_request", `the phrase start must be a whole bar from ${PHRASE_BAR_MIN} to ${PHRASE_BAR_MAX}`);
  }
  if (hasLen) {
    const raw = data.len;
    len = raw === null || raw === undefined ? null : typeof raw === "number" ? raw : NaN;
    if (len !== null && !PHRASE_LENS.includes(len)) throw appError("bad_request", `the phrase length must be ${PHRASE_LENS.join(", ")} bars or none`);
  }
  const out: any = {}; let changed = false;
  if (hasBar) {
    const m = phraseBarMap(), before = m[p] ?? 1;
    if (bar !== before) { if (bar === 1) delete m[p]; else m[p] = bar; changed = true; }
    out.phrase_bar = bar;
  }
  if (hasLen) {
    const m = phraseLenMap(), before = m[p] ?? null;
    if (len !== before) { if (len === null) delete m[p]; else m[p] = len; changed = true; }
    out.phrase_len = len;
  }
  if (!changed) return { ...out, unchanged: true };
  saveState();
  return out;
}
/** Where Suggest cues would put them (src/cuesuggest.ts), from the grid the page uses (the hand grid,
 *  rekordbox's, DJ HQ's guess), the waveform's bands, the audio's drums and bass and rekordbox's phrases;
 *  `fixes`: the phrases whose start the sound contradicts, each with the beat of rekordbox's grid it should
 *  start on. Reads only: nothing is kept and nothing goes into the history. */
/** The cue template that rules a file: the template of a playlist that uses the file and has its own (the active
 *  playlist first, else the sidebar order, as collectionView orders a file's playlists), else the active template.
 *  `lib` names that playlist. */
export async function cueTemplateFor(p: string): Promise<{ template: CueTemplate; lib: { uid: string; name: string } | null }> {
  const own = cueTemplateLibs();
  const libs = STATE.libraries.filter((l) => l.playlist && l.uid && own[l.uid]).sort((a, b) => Number(b.id === STATE.active) - Number(a.id === STATE.active));
  for (const l of libs) {
    const v = await buildView(l);
    if ((v.tracks || []).some((r: any) => r.file === p)) return { template: cueTemplateById(own[l.uid!]), lib: { uid: l.uid!, name: libName(l) } };
  }
  return { template: cueTemplateById(cueTemplateId()), lib: null };
}
export async function suggestCues(data: any): Promise<{ suggestions: RuleSuggestion[]; fixes: { from: number; beat: number }[];
  template: { id: string; name: string; rules: CueTemplate["rules"]; lib: { uid: string; name: string } | null } }> {
  const p = trackFile(data);
  const tooLong = () => appError("suggest_too_long", "cues are only suggested for files up to 20 minutes");
  const st = fs.statSync(p), known = STATE.dur_cache[p];
  if (known && known[0] === st.size && Number(known[2]) > FINE_MAX_S) throw tooLong();
  const wave = await peaks(p);
  if (wave.dur > FINE_MAX_S) throw tooLong();
  const durMs = wave.dur * 1000;
  const info = RB_TRACK ? RB_TRACK.info(p) : null;
  const rb = info && !info.error ? info : null;
  const rbGrid: { ms: number; n: number; bpm: number }[] | null = rb && rb.grid && rb.grid.length >= 2 ? rb.grid : null;
  const hand = gridMap()[p];
  /** every beat of one tempo inside the track; `one`: `ms` is a bar's first beat, else just some beat */
  const flat = (g: { bpm: number; ms: number }, one: boolean) => {
    const len = 60000 / g.bpm, k0 = Math.ceil(-g.ms / len), k1 = Math.floor((durMs - g.ms) / len), beats: number[] = [];
    for (let k = k0; k <= k1; k++) beats.push(Math.max(0, g.ms + k * len));
    return { beats, first: one ? Math.ceil(k0 / 4) * 4 - k0 : 0, by: (one ? 4 : 1) as 1 | 4 };
  };
  /** the time of rekordbox's beat `i` (from 0); past its grid, at its last tempo */
  const rbMs = (i: number) => {
    const g = rbGrid!, last = g[g.length - 1];
    return i < g.length ? g[Math.max(0, i)].ms : last.ms + (i - g.length + 1) * 60000 / last.bpm;
  };
  const along = () => {
    const inside = rbGrid!.filter((b) => b.ms >= 0 && b.ms <= durMs), beats = inside.map((b) => b.ms);
    const last = rbGrid![rbGrid!.length - 1], len = 60000 / last.bpm;
    if (len > 0) for (let t = last.ms + len; t <= durMs; t += len) beats.push(t);
    return { beats, first: Math.max(0, inside.findIndex((b) => b.n === 1)), by: 4 as const };
  };
  const own = rbGrid ? along() : null;
  const grid = hand ? flat(hand, true) : own ? own : wave.auto ? flat(wave.auto, false) : null;
  if (!grid) throw appError("suggest_no_grid", "no beat grid was found in this file");
  const raw = await rawOf(p), bands = Buffer.from(wave.bands, "base64");
  /** a grid with the drums and bass of each of its beats */
  const heard = <G extends { beats: number[] }>(g: G) => ({ ...g, ...beatLevels(raw, 8000, g.beats, durMs) });
  const used = heard(grid);
  // rekordbox's phrases are beats of its own grid, also when the hand grid is used
  const list: any[] = (rbGrid && rb.phrases && rb.phrases.list) || [];
  const endBeat: number = list.length && rb.phrases.end_beat > 0 ? rb.phrases.end_beat : 0;
  // the starts the sound contradicts are judged on rekordbox's own beats: they move by whole bars of its grid
  const moved: number[] = list.map(() => 0), fixes: { from: number; beat: number }[] = [];
  if (own && list.length >= 2) {
    const track = own === grid ? used : heard(own);
    const on = (beat: number) => nearestBeat(own.beats, rbMs(beat - 1));
    const found = phraseFixes({ n: wave.n, bands, durMs, beats: own.beats, first: own.first, drums: track.drums, bass: track.bass },
      list.map((x) => on(x.beat)), endBeat ? on(endBeat) : own.beats.length);
    for (const f of found) {
      moved[f.i] = f.bars * 4;
      fixes.push({ from: f.i + 1, beat: list[f.i].beat + moved[f.i] });
    }
  }
  const phrases = list.map((x, i) => ({ ms: rbMs(x.beat - 1 + moved[i]), intro: x.kind === 1, kind: x.kind }));
  const endMs = endBeat ? rbMs(endBeat - 1) : null;
  const { template, lib } = await cueTemplateFor(p);
  const mood = rb && rb.phrases ? rb.phrases.mood : null;
  return { suggestions: applyTemplate({ n: wave.n, bands, durMs, ...used, phrases, endMs, mood }, template), fixes,
           template: { id: template.id, name: template.name, rules: template.rules, lib } };
}
/** Write a file's cues into rekordbox's database (rekordbox closed, master.db backed up first);
 *  logged with Undo, which writes the cues rekordbox had back. Nothing to change: no Undo. `seen`: rekordbox's cues as
 *  the page showed them; others there since (and not the ones sent) stay, `rb_cues_changed`. `wait`: while rekordbox is
 *  open (or that can't be checked) the file goes on the waiting list, `{waiting: true}`. `draft`: the file's draft holds
 *  changes this write does not send: it becomes `after`, and Undo puts `before` back; `base`: the base the draft keeps,
 *  else what rekordbox holds after the write. `since`: `rbOffs()` as it was when the save was asked for. */
export async function rbWriteCues(data: any, draft?: { before: TrackCue[]; after: TrackCue[]; base?: TrackCue[] }, since = rbAskedOffs(), row?: string): Promise<any> {
  if (!RB_TRACK) throw appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  const p = trackFile(data);
  const cues = cleanCues(data.cues), seen = data.seen == null ? null : cleanCues(data.seen), asked = askedEdits();
  RB_TRACK.fresh?.();
  const now = RB_TRACK.info(p);
  if (now.error) throw appError(now.error, "the rekordbox database could not be read");
  if (!now.in_rb) throw appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
  rbOwnedRow(p, row);
  if (sameCues(now.cues, cues)) {
    const d = cueMap()[p];
    if (d && sameCues(d, now.cues)) { baseMap()[p] = cleanCues(now.cues); delete prevMap()[p]; }
    dropWait(p, "cues");
    saveState();
    return { unchanged: true };
  }
  const changed = () => appError("rb_cues_changed", "the cues of {name} changed in rekordbox, so nothing was overwritten", { name: path.basename(p) });
  if (seen && !sameCues(now.cues, seen)) throw changed();
  rbOffSince(since);
  // a new hot cue without a colour gets its pad's colour, so rekordbox shows what DJ HQ showed
  let r: { before: TrackCue[]; backup: string | null; undo: any };
  try { r = await RB_TRACK.write(p, cues, cueColors(), seen || undefined, row); }
  catch (e: any) {
    if (data.wait !== true || (e?.code !== "rb_running" && e?.code !== "rb_check_failed")) throw e;
    rbOffSince(since);
    // an edit that came meanwhile is the one that waits (followWait)
    const newer = editedSince("cues", p, asked) && !sameCues(cueMap()[p] || [], cues);
    if (!newer) { keepDraft(p, cues, cleanCues(seen || now.cues)); delete prevMap()[p]; }
    putWait(p, "cues", seen || now.cues);
    saveState();
    return { waiting: true };
  }
  // what rekordbox holds now (with the colours it gave new cues) is what Undo checks against;
  // DJ HQ's own colours stay on the draft
  let read = RB_TRACK.info(p);
  if (read.error || !Array.isArray(read.cues)) read = RB_TRACK.info(p);
  const pads = cueColors();
  const held: TrackCue[] = !read.error && Array.isArray(read.cues) ? read.cues
    : cues.map((c) => c.kind === "hot" && !c.color && !c.rb_color ? { ...c, rb_color: [255, rbColorIndex(pads[c.slot ?? 0])] as [number, number] } : c);
  const after: TrackCue[] = held.map((c: TrackCue) => {
    const mine = cues.find((x) => x.kind === c.kind && (x.slot ?? -1) === (c.slot ?? -1) && x.ms === c.ms);
    return mine && mine.color && rbColorIndex(mine.color) === (c.rb_color ? c.rb_color[1] : -1) ? { ...c, color: mine.color } : c;
  });
  const oldBase = baseMap()[p] || null;
  // a draft that came while the write waited its turn or was on its way stays, with the base it came with. `draft` was
  // made from the draft as the write found it, so there only what changed since counts
  const newer = draft ? !sameCues(cueMap()[p] || [], draft.before) : editedSince("cues", p, asked) && !sameCues(cueMap()[p] || [], cues);
  if (!newer) {
    cueMap()[p] = draft ? draft.after : after;
    baseMap()[p] = cleanCues(draft?.base || held);
    delete prevMap()[p];
  }
  dropWait(p, "cues");
  if (!r.undo) { saveState(); return { unchanged: true }; }
  const ref = logAction("f:" + p, "rb_cues", { n: cues.length, file: collDisplay(p) },
    { type: "rbcues", file: p, before: r.before, after, rows: r.undo, ...(draft ? { draft: draft.before, draft_after: draft.after, ...(oldBase ? { draft_base: oldBase } : {}) } : {}) });
  saveState();
  return { written: cues.length, backup: r.backup ? path.basename(r.backup) : null, undo: [ref] };
}
/** refuses a save confirmed for another of rekordbox's rows than the file's now; the write asks again under its lock */
function rbOwnedRow(p: string, row: string | undefined): void {
  if (row !== undefined && RB_TRACK?.row && RB_TRACK.row(p) !== row)
    throw appError("rb_other_track", "rekordbox has another track at the name {name} now, so nothing was saved to it", { name: path.basename(p) });
}
/** what `RB_TRACK.info` answers when there is no rekordbox to read here (not: one that can't be read now) */
const NO_RB = new Set(["rb_driver_missing", "rb_db_missing", "rb_off"]);
/** The memory cues of a transition (Set builder): at `out_ms` of `a`, where it is left, and at `in_ms` of `b`, where it
 *  comes in, each with its `comment`; a loop cue (rekordbox's memory loop, ending at `out_loop_ms` / `in_loop_ms`) when
 *  the marker has a loop; with an overlap also one at `enter_ms` of `a`, where `b` comes in (`enter_comment`). A cue
 *  whose time a memory cue of the file already holds within 50 ms is left out; a file left with none to add keeps its
 *  cues (`had`). The cues are added to the ones rekordbox has now and written there as `rbWriteCues` does (rekordbox
 *  closed, backed up, one Undo per file), so nothing made in rekordbox since goes; a draft of DJ HQ that differs gets
 *  them too and stays a draft. A file not in rekordbox's collection, with the
 *  connection off or with no rekordbox here, keeps them as DJ HQ's
 *  draft (Track analysis sends it later); with the connection off the answer says `off`. A database that can't be read
 *  right now changes nothing: a draft of these cues alone would later stand for all the cues of the file. */
export async function setMemoryCues(data: any, since = rbAskedOffs()): Promise<any> {
  const time = (v: any) => Math.round(Number(v));
  const loopEnd = (v: any, ms: number): number | null => {
    if (v == null) return null;
    const end = time(v);
    if (!isFinite(end) || end <= ms) throw appError("bad_request", "a loop cue ends after its start");
    return end;
  };
  const cue = (ms: number, comment: unknown, end: unknown) => ({ ms, comment: String(comment || ""), out: loopEnd(end, ms) });
  const outMs = time(data?.out_ms), inMs = time(data?.in_ms), enterMs = data?.enter_ms == null ? null : time(data.enter_ms);
  if ([outMs, inMs, ...(enterMs == null ? [] : [enterMs])].some((ms) => !isFinite(ms) || ms < 0)) throw appError("bad_request", "a memory cue needs a time");
  const sides = [{ p: trackFile({ path: data?.a }), want: [...(enterMs == null ? [] : [cue(enterMs, data?.enter_comment, null)]), cue(outMs, data?.out_comment, data?.out_loop_ms)] },
    { p: trackFile({ path: data?.b }), want: [cue(inMs, data?.in_comment, data?.in_loop_ms)] }];
  const out: { written: number; drafts: number; had: number; undo: string[]; off?: true } = { written: 0, drafts: 0, had: 0, undo: [] };
  const rbOn = !!(STATE.settings as any)?.rekordbox?.on;   // off: nothing is written there
  for (const s of sides) {
    const info = RB_TRACK ? RB_TRACK.info(s.p) : { error: "rb_driver_missing" };
    if (info.error && !NO_RB.has(info.error)) {
      if (!out.undo.length) throw appError(info.error, "the rekordbox database could not be read");
      return { ...out, failed: info.error };
    }
    const read = rbCuesIn(info), look = lookAt(s.p, read);
    if (look.changed) saveState();
    // a draft nobody changed while rekordbox's cues did is no draft of DJ HQ's
    const own: TrackCue[] | undefined = look.state === "newer" ? undefined : cueMap()[s.p];
    const held = rbOn ? read : null, base = held || own || read || [];
    const missing = (list: TrackCue[]) => s.want.filter((w) => !list.some((c) => c.kind === "memory" && Math.abs(c.ms - w.ms) <= 50));
    const plus = (list: TrackCue[]) => cleanCues([...list, ...missing(list).map((w) => ({ kind: "memory", ms: w.ms, comment: w.comment, out: w.out }))]);
    const add = missing(base);
    if (!add.length) { out.had++; continue; }
    const cues = plus(base);
    if (held) {
      let r: any;
      // a draft in conflict stays in conflict: it keeps the base it had, else the cues it was compared with
      const kept = look.state === "ask" ? { base: baseMap()[s.p] || held } : {};
      try { r = await rbWriteCues({ path: s.p, cues, seen: held }, own && !sameCues(own, held) ? { before: own, after: plus(own), ...kept } : undefined, since); }
      catch (e) { if (!out.undo.length) throw e; return { ...out, failed: (e as any)?.code || String((e as any)?.message || e) }; }   // the first one written keeps its Undo
      out.written += add.length;   // the cues written, as the toast counts them
      if (r.undo) out.undo.push(...r.undo);
    } else {
      checkWait(s.p);
      cueMap()[s.p] = cues;
      followWait(s.p);
      // a new draft starts from rekordbox's cues (none for a file it doesn't have; unknown where it can't be read)
      if (!own) { if (read || !info.error) baseMap()[s.p] = cleanCues(read || []); else delete baseMap()[s.p]; }
      delete prevMap()[s.p];
      saveState();
      out.drafts++;
      if (!rbOn) out.off = true;
    }
  }
  return out;
}
/** Change a file's phrases in rekordbox's analysis (rekordbox closed, the old file backed up):
 *  `phrases` = [{beat, from}] where each phrase starts and which of rekordbox's it continues (the
 *  ones left out are merged into the one before); `sha` = the analysis file as the page read it.
 *  Logged with Undo (the backed-up file comes back). Nothing to change: no Undo. `wait`: while rekordbox is open (or
 *  that can't be checked) they are kept and go on the waiting list, `{waiting: true}`. */
export async function rbWritePhrases(data: any, since = rbAskedOffs(), row?: string): Promise<any> {
  if (!RB_TRACK || !RB_TRACK.phrases) throw appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  const p = trackFile(data);
  const list = Array.isArray(data.phrases) ? data.phrases : null;
  if (!list || !list.length) throw appError("bad_request", "no phrases");
  const edits = list.map((x: any) => ({ beat: Math.round(Number(x?.beat)), from: Math.round(Number(x?.from)), ...(x?.kind != null ? { kind: Math.round(Number(x.kind)) } : {}) }));
  const sha = String(data.sha || ""), asked = askedEdits();
  /** phrase edits kept after this write was asked for, others than what it writes */
  const newer = () => editedSince("phr", p, asked) && !!phraseDraftMap()[p] && JSON.stringify(phraseDraftMap()[p].edits) !== JSON.stringify(edits);
  rbOffSince(since);
  rbOwnedRow(p, row);
  let r: { unchanged?: true; ext?: string; backup?: string; sha_before?: string; sha_after?: string };
  try { r = await RB_TRACK.phrases(p, edits, sha, row); }
  catch (e: any) {
    if (data.wait !== true || (e?.code !== "rb_running" && e?.code !== "rb_check_failed")) throw e;
    rbOffSince(since);
    const read = RB_TRACK.info(p);
    if (!read.error && read.in_rb && read.phrases && read.phrases.sha !== sha)
      throw appError("rb_phrases_changed", "rekordbox changed the phrases of {name} since they were read; open the file again", { name: path.basename(p) });
    if (!newer()) phraseDraftMap()[p] = { edits, sha };
    putWait(p, "phr");
    saveState();
    return { waiting: true };
  }
  if (!newer()) delete phraseDraftMap()[p];
  dropWait(p, "phr");
  const now = RB_TRACK.info(p);
  if (r.unchanged) { saveState(); return { unchanged: true, phrases: now.phrases || null }; }
  const ref = logAction("f:" + p, "rb_phrases", { n: edits.length, file: collDisplay(p) },
    { type: "rbphrases", file: p, ext: r.ext, backup: r.backup, sha_before: r.sha_before, sha_after: r.sha_after });
  saveState();
  return { written: edits.length, phrases: now.phrases || null, undo: [ref] };
}
/** the rekordbox side of the rekordbox page's playlist edits, wired by rekordbox.init(): Undo of one edit */
let RB_LIB: { undo: (u: any) => Promise<void> } | null = null;
export function setRbLib(fn: typeof RB_LIB): void { RB_LIB = fn; }
async function undoRbPl(u: any): Promise<void> {
  if (!RB_LIB) throw appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  await RB_LIB.undo(u);
}
async function undoRbPhrases(u: any): Promise<void> {
  if (!RB_TRACK || !RB_TRACK.phrasesUndo) throw appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  await RB_TRACK.phrasesUndo(u);
}
/** The file's draft holds changes made after the write that `u` undoes: it is neither exactly what that write left nor
 *  what the Undo would put there. `draft`, when the record has it, is the file's own draft as the write found it (only a
 *  transition's memory cues keep one), and `draft_after` what the write left. A record made before `draft_after` was kept
 *  tells that only for the usual case: its draft with the memory cues rekordbox got, those it had none at yet. Anything
 *  else counts as a change since, and stays. */
function newerDraft(u: any): boolean {
  const draft = cueMap()[String(u.file)];
  if (!draft) return false;
  let left: TrackCue[] = u.draft ? u.draft_after : u.after;
  if (!left) {
    const had = cleanCues(u.draft), was = new Set(cleanCues(u.before || []).map(cueKey));
    left = cleanCues([...had, ...cleanCues(u.after || []).filter((c) => c.kind === "memory" && !was.has(cueKey(c))
      && !had.some((h) => h.kind === "memory" && Math.abs(h.ms - c.ms) <= 50))]);
  }
  return !sameCues(draft, left || []) && !sameCues(draft, u.draft || u.before || []);
}
/** true when the file's draft was newer than the write: rekordbox goes back and the draft stays, to be decided */
async function undoRbCues(u: any): Promise<boolean> {
  if (!RB_TRACK) throw appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  RB_TRACK.fresh?.();   // the periodic sync's copy may be older than a change made in rekordbox
  const now = RB_TRACK.info(String(u.file));
  if (now.error) throw appError(now.error, "the rekordbox database could not be read");
  const changed = () => appError("undo_cues_changed", "the cues of {name} were changed in rekordbox since, so they stay", { name: path.basename(String(u.file)) });
  if (!sameCues(now.cues, u.after || [])) throw changed();
  // the row-level record brings back exactly what was there; an older record writes the cues back. Either write asks the
  // database itself for `after` too (a record made before `rows` kept it gets it here), so a copy that could not be
  // made again changes nothing
  if (u.rows) await RB_TRACK.undo(String(u.file), u.rows.after ? u.rows : { ...u.rows, after: u.after || [] });
  else await RB_TRACK.write(String(u.file), u.before || [], undefined, u.after || []).catch((e) => { throw e?.code === "rb_cues_changed" ? changed() : e; });
  const file = String(u.file), read = rbCuesIn(RB_TRACK.info(file));
  dropWait(file, "cues");
  // asked now: an edit can come while the write is on its way. Kept without a base, it asks, also when it equals what
  // the write left in rekordbox
  if (newerDraft(u)) { delete baseMap()[file]; return true; }
  cueMap()[file] = cleanCues(u.draft || u.before || []);
  // what rekordbox holds now is the base; a draft brought back gets the one it had
  if (!u.draft) baseMap()[file] = cleanCues(read || u.before || []);
  else if (u.draft_base) baseMap()[file] = cleanCues(u.draft_base);
  else delete baseMap()[file];
  delete prevMap()[file];
  return false;
}

// ---------------- the waiting list: saved after rekordbox closes, or all at once ----------------

/** something waits and may be written (the switch is on) */
export const rbWaiting = (): boolean => rbSwitchOn() && Object.values(waitMap()).some((w) => w.cues || w.phr);
/** the switch went off: nothing waits any more; the drafts stay and show as not saved */
export function rbWaitClear(): void {
  RB_OFFS++;
  if (!Object.keys(waitMap()).length) return;
  (STATE as any).rb_wait = {};
  saveState();
}
/** POST /api/track/pending {op: "cancel", path?, part?: "cues" | "phr"}: one file (or one part of it), or all, off the waiting list */
export function rbCancelWait(data: any): any {
  if (data?.path) dropWait(path.resolve(String(data.path)), data.part === "cues" || data.part === "phr" ? data.part : undefined);
  else (STATE as any).rb_wait = {};
  saveState();
  return { ok: true };
}
interface Saved { undo: string[]; done: { cues?: true; phr?: true }; asks?: true; stop?: true; error?: { code: string; message: string } }
/** write what of one file is asked for, with what rekordbox showed as the check. `stop`: rekordbox is open or the switch
 *  is off, so the rest has to wait too. A change in rekordbox takes the part off the list (the file then asks); any
 *  other error stays on the entry, which waits no longer. */
async function saveDraft(p: string, seen: TrackCue[] | null, phr: boolean, since: number): Promise<Saved> {
  const out: Saved = { undo: [], done: {} };
  const waited = waitMap()[p], rowOf = (part: "cues" | "phr"): string | undefined => waited?.[part] ? waited.row : undefined;
  const rows = { cues: rowOf("cues"), phr: rowOf("phr") };
  const one = async (part: "cues" | "phr", run: () => Promise<any>): Promise<void> => {
    try {
      const r = await run();
      if (r.undo) out.undo.push(...r.undo);
      out.done[part] = true;
    } catch (e: any) {
      const code = String(e?.code || "");
      if (code === "rb_running" || code === "rb_check_failed" || code === "rb_off") { out.stop = true; return; }
      const w = waitMap()[p];
      dropWait(p, part);
      if (code === "rb_cues_changed" || code === "rb_phrases_changed") out.asks = true;
      else {
        // another track has the name now: the draft is not saved and, without a base, never goes there by itself
        if (code === "rb_other_track") delete baseMap()[p];
        out.error = { code: code || "rb_save_failed", message: String(e?.message || e) };
        if (w) { const left = waitMap()[p] || (waitMap()[p] = { at: w.at }); left.error = out.error.code; }
      }
      saveState();
    }
  };
  if (seen) {
    const draft = cueMap()[p];
    if (!draft) dropWait(p, "cues");
    else await one("cues", () => rbWriteCues({ path: p, cues: draft, seen }, undefined, since, rows.cues));
  }
  if (phr && !out.stop) {
    const draft = phraseDraftMap()[p];
    if (!draft) dropWait(p, "phr");
    else await one("phr", () => rbWritePhrases({ path: p, phrases: draft.edits, sha: draft.sha }, since, rows.phr));
  }
  return out;
}
/** what waits goes into rekordbox once it is closed; run by the server's timer, through its write queue */
export async function rbWaitRun(): Promise<void> {
  const since = rbOffs();
  if (!rbWaiting() || !RB_TRACK?.running || (await RB_TRACK.running()) !== false) return;
  RB_TRACK.fresh?.();
  for (const [p, w] of Object.entries(waitMap())) {
    if (!rbSwitchOn() || since !== rbOffs()) return;
    if (checkWait(p)) saveState();
    if ((!w.cues && !w.phr) || rbRenaming(p)) continue;
    if ((await saveDraft(p, w.cues ? w.cues.seen : null, !!w.phr, since)).stop) return;
  }
}
/** POST /api/track/pending {op: "state"}: every file that is not saved, asks or waits, and how many of each */
export async function rbPending(): Promise<any> {
  const { map, changed } = draftStates(draftPaths());
  if (changed) saveState();
  const files: Record<string, { cues: CueState; phr: PhraseState; wait: WaitFlags | null }> = {};
  let unsaved = 0, ask = 0, wait = 0;
  for (const [p, f] of map) {
    const w = f.wait;
    const toSave = (f.cues === "unsaved" && !w?.cues) || (f.phr === "unsaved" && !w?.phr);
    const decide = (f.cues === "ask" && !w?.cues) || (f.phr === "ask" && !w?.phr);
    if (!toSave && !decide && !w) continue;
    files[p] = { cues: f.cues, phr: f.phr, wait: w };
    if (toSave) unsaved++;
    if (decide) ask++;
    if (w?.cues || w?.phr) wait++;
  }
  return { files, unsaved, ask, wait, running: RB_TRACK?.running ? await RB_TRACK.running() : null };
}
/** POST /api/track/pending {op: "save"} (Save all): every file that can be saved without losing anything goes into
 *  rekordbox now, or onto the waiting list while it is open. A file in conflict is left to the user. */
export async function rbSaveAll(since = rbAskedOffs()): Promise<any> {
  if (!rbSwitchOn()) throw appError("rb_off", "the rekordbox connection is off in Settings");
  rbOffSince(since);
  RB_TRACK?.fresh?.();
  const running = RB_TRACK?.running ? await RB_TRACK.running() : null;
  rbOffSince(since);
  const asked = askedEdits(), { map, changed } = draftStates(draftPaths());
  if (changed) saveState();
  const out = { saved: 0, waiting: 0, ask: 0, failed: [] as { name: string; code: string; message: string }[], undo: [] as string[] };
  for (const [p, first] of map) {
    // an edit can come while the files before are written: then this one is looked at again
    const f = editedSince("cues", p, asked) || editedSince("phr", p, asked) ? draftStates([p]).map.get(p) : first;
    if (!f) continue;
    const w = waitMap()[p], doCues = f.cues === "unsaved" || !!w?.cues, doPhr = f.phr === "unsaved" || !!w?.phr;
    let asks = (f.cues === "ask" && !w?.cues) || (f.phr === "ask" && !w?.phr);
    if (doCues || doPhr) {
      const seen = doCues ? w?.cues?.seen || f.rb : null;
      let r: Saved = { undo: [], done: {}, stop: true };
      if (running === false && !rbRenaming(p)) r = await saveDraft(p, seen, doPhr, since);
      out.undo.push(...r.undo);
      if (r.error) out.failed.push({ name: path.basename(p), ...r.error });
      if (r.asks) asks = true;
      if (since !== rbOffs()) break;   // switched off meanwhile: the rest is not saved, and what was written keeps its Undo
      if (r.stop) {
        // rekordbox is open, or does not know the file's new path yet: what was not written waits
        if (seen && cueMap()[p] && !r.done.cues) putWait(p, "cues", seen);
        if (doPhr && phraseDraftMap()[p] && !r.done.phr) putWait(p, "phr");
        out.waiting++;
        saveState();
      } else if (r.done.cues || r.done.phr) out.saved++;
    }
    if (asks) out.ask++;
  }
  return out;
}

/** rekordbox's cue colour palette: djmdCue.ColorTableIndex 1–62 → RGB (0 = no colour). From the public
 *  reverse-engineering of rekordbox (Deep Symmetry, beat-link); it matches the colours rekordbox writes into its XML. */
export const RB_PALETTE: Record<number, string> = {
  1: "#305aff", 2: "#5073ff", 3: "#508cff", 4: "#50a0ff", 5: "#50b4ff", 6: "#50b0f2", 7: "#50aee8", 8: "#45acdb",
  9: "#00e0ff", 10: "#19daf0", 11: "#32d2e6", 12: "#21b4b9", 13: "#20aaa0", 14: "#1fa392", 15: "#19a08c", 16: "#14a584",
  17: "#14aa7d", 18: "#10b176", 19: "#30d26e", 20: "#37de5a", 21: "#3ceb50", 22: "#28e214", 23: "#7dc13d", 24: "#8cc832",
  25: "#9bd723", 26: "#a5e116", 27: "#a5dc0a", 28: "#aad208", 29: "#b4c805", 30: "#b4be04", 31: "#bab404", 32: "#c3af04",
  33: "#e1aa00", 34: "#ffa000", 35: "#ff9600", 36: "#ff8c00", 37: "#ff7500", 38: "#e0641b", 39: "#e0461e", 40: "#e0301e",
  41: "#e02823", 42: "#e62828", 43: "#ff376f", 44: "#ff2d6f", 45: "#ff127b", 46: "#f51e8c", 47: "#eb2da0", 48: "#e637b4",
  49: "#de44cf", 50: "#de448d", 51: "#e630b4", 52: "#e619dc", 53: "#e600ff", 54: "#dc00ff", 55: "#cc00ff", 56: "#b432ff",
  57: "#b93cff", 58: "#c542ff", 59: "#aa5aff", 60: "#aa72ff", 61: "#8272ff", 62: "#6473ff",
};
/** the palette index nearest to a colour */
export function rbColorIndex(hex: string): number {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r, g, b] = rgb(hex);
  let best = 0, bd = Infinity;
  for (const [i, h] of Object.entries(RB_PALETTE)) {
    const [r2, g2, b2] = rgb(h), d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bd) { bd = d; best = Number(i); }
  }
  return best;
}
/** the colours of hot cues A–H (Settings): rekordbox's defaults */
export const CUE_COLORS = ["#ff376f", "#45acdb", "#7dc13d", "#aa72ff", "#30d26e", "#e0641b", "#305aff", "#c3af04"];
export function cueColors(): string[] {
  const c = STATE.settings?.cue_colors;
  return Array.isArray(c) && c.length === 8 && c.every((x) => /^#[0-9a-f]{6}$/i.test(String(x))) ? c : CUE_COLORS;
}

/** where Export XML writes */
export const cuesXmlPath = () => path.join(DATA_DIR, "rekordbox-cues.xml");
/** A rekordbox XML with DJ HQ's cues of the given files (or every file that has some): a TRACK per
 *  file with its POSITION_MARKs (Num -1 = memory cue, 0–7 = hot cue A–H; Type 4 = loop) and, for a
 *  file rekordbox has no grid of, the grid as TEMPO, and a playlist "DJ HQ cues" holding them.
 *  rekordbox: Preferences > View > rekordbox xml, then import the tracks from the xml tree. */
export async function exportCuesXml(data: any): Promise<any> {
  const want: string[] = Array.isArray(data.paths) && data.paths.length ? data.paths.map((x: any) => path.resolve(String(x))) : Object.keys(cueMap());
  const files = new Map((await scanCollection()).map((f) => [f.path, f]));
  const tracks: string[] = [];
  let id = 0;
  const sec = (ms: number) => (ms / 1000).toFixed(3);
  for (const p of want) {
    const f = files.get(p);
    if (!f) continue;
    const sent = data.grids && data.grids[p], sentOk = sent && Number(sent.bpm) >= 40 && Number(sent.bpm) <= 300 && isFinite(Number(sent.ms));
    const hand = gridMap()[p] || null, g = hand || (sentOk ? { bpm: Number(sent.bpm), ms: Number(sent.ms) } : null);
    const rb = RB_TRACK ? RB_TRACK.info(p) : null;
    // a draft nobody changed here while rekordbox's cues did would put the old ones back: export rekordbox's
    const held = rbCuesIn(rb), cues = held && cueState(cueMap()[p], baseMap()[p], held) === "newer" ? held : cueMap()[p] || [];
    const [artist, title] = f.tags || ["", ""];
    const lines = [`    <TRACK TrackID="${++id}" Name="${xmlAttr(title || path.parse(f.base).name)}" Artist="${xmlAttr(artist || "")}" TotalTime="${Math.round(f.dur || 0)}"`
      + (g ? ` AverageBpm="${g.bpm.toFixed(2)}"` : "") + ` Location="${xmlAttr(rbLocation(p))}">`];
    // the grid's "one" (ms is a bar's first beat): the first bar start at or after the track's start
    const bar = g ? 4 * 60000 / g.bpm : 0;
    if (g && (hand || !(rb && rb.grid))) lines.push(`      <TEMPO Inizio="${sec(((g.ms % bar) + bar) % bar)}" Bpm="${g.bpm.toFixed(2)}" Metro="4/4" Battito="1"/>`);
    const slotCols = cueColors();
    for (const c of cues) {
      const hex = c.kind === "hot" ? (c.color || slotCols[c.slot ?? 0]) : "";
      const rgb = hex ? ` Red="${parseInt(hex.slice(1, 3), 16)}" Green="${parseInt(hex.slice(3, 5), 16)}" Blue="${parseInt(hex.slice(5, 7), 16)}"` : "";
      lines.push(`      <POSITION_MARK Name="${xmlAttr(c.comment || "")}" Type="${c.out ? 4 : 0}" Start="${sec(c.ms)}"`
        + (c.out ? ` End="${sec(c.out)}"` : "") + ` Num="${c.kind === "hot" ? c.slot : -1}"${rgb}/>`);
    }
    lines.push("    </TRACK>");
    tracks.push(lines.join("\n"));
  }
  if (!tracks.length) throw appError("cues_none", "no file here has cues to export");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<DJ_PLAYLISTS Version="1.0.0">\n  <PRODUCT Name="DJ HQ" Version="${xmlAttr(APP_VERSION)}" Company="DJ HQ"/>\n`
    + `  <COLLECTION Entries="${tracks.length}">\n${tracks.join("\n")}\n  </COLLECTION>\n  <PLAYLISTS>\n    <NODE Type="0" Name="ROOT" Count="1">\n`
    + `      <NODE Name="DJ HQ cues" Type="1" KeyType="0" Entries="${tracks.length}">\n`
    + tracks.map((_, i) => `        <TRACK Key="${i + 1}"/>`).join("\n") + `\n      </NODE>\n    </NODE>\n  </PLAYLISTS>\n</DJ_PLAYLISTS>\n`;
  writeFileAtomic(cuesXmlPath(), xml);
  return { path: cuesXmlPath(), tracks: tracks.length };
}

/** A track's waveform for the Keys page: `n` columns over its length, each the loudness of the
 *  bass, the middle and the top (one byte each, as rekordbox colours its waveform). Kept for the
 *  last files asked (by size and mtime). */
const PEAKS = new Map<string, { stamp: string; v: any }>();
/** the grid of a whole file; a long one (over 10 min, a mix) from 4 minutes a third of the way in,
 *  so the detection stays quick and doesn't hold up the app */
function guessGridOf(raw: Buffer, len: number, SR: number): GridGuess | null {
  if (len <= 10 * 60 * SR) return guessGrid(raw, len, SR);
  const a = Math.floor(len / 3), b = Math.min(len, a + 4 * 60 * SR), off = a / SR * 1000;
  const g = guessGrid(raw.subarray(a * 2, b * 2), b - a, SR);
  if (!g) return null;
  const at = (x: { bpm: number; ms: number }) => ({ bpm: x.bpm, ms: Math.round((x.ms + off) * 10) / 10 });
  return { ...at(g), ...(g.round ? { round: at(g.round) } : {}) };
}
/** Settings › "round the tempo": a detected grid at its whole BPM when there is one near */
const gridRound = () => STATE.settings?.grid_round !== false;
/** the grid of a guess, rounded or exact: `round`, else the setting as it is when this runs */
function pickGuess(g: GridGuess | null, round = gridRound()): { bpm: number; ms: number } | null {
  if (!g) return null;
  return round && g.round ? { ...g.round } : { bpm: g.bpm, ms: g.ms };
}
/** DJ HQ's own beat grid for a file rekordbox has not analysed: the tempo and the time of a beat.
 *  An onset curve (rises of the bass+mid energy, 200 per second) is autocorrelated for the period
 *  (70–180 BPM, a half-tempo answer is doubled when the double also fits), then the tempo is
 *  refined to 0.01 BPM and the phase found by summing the curve on every beat. A whole BPM wins
 *  when it scores nearly as well, as dance music mostly sits on one. */
export interface GridGuess { bpm: number; ms: number; round?: { bpm: number; ms: number } }
export function guessGrid(raw: Buffer, len: number, SR: number): GridGuess | null {
  const FPS = 200, hop = SR / FPS, F = Math.floor(len / hop);
  if (F < 2000) return null;
  // two curves: the body (below 1.5 kHz) finds the tempo; the click (above 2 kHz) places the beats,
  // since a rolling bass between the kicks pulls the body's answer half a beat off
  const a = 1 - Math.exp(-2 * Math.PI * 1500 / SR), a2 = 1 - Math.exp(-2 * Math.PI * 2000 / SR);
  const e = new Float64Array(F), eh = new Float64Array(F);
  let l = 0, l2 = 0;
  for (let f = 0; f < F; f++) {
    let sum = 0, sh = 0;
    const i0 = Math.floor(f * hop), i1 = Math.floor((f + 1) * hop);
    for (let i = i0; i < i1; i++) { const x = raw.readInt16LE(i * 2); l += a * (x - l); l2 += a2 * (x - l2); sum += l * l; sh += (x - l2) * (x - l2); }
    e[f] = Math.log(1 + Math.sqrt(sum / Math.max(1, i1 - i0)));
    eh[f] = Math.log(1 + Math.sqrt(sh / Math.max(1, i1 - i0)));
  }
  // rises of the energy, the slow part taken away: the hits
  const onsets = (en: Float64Array) => {
    const o = new Float64Array(F);
    for (let f = 1; f < F; f++) o[f] = Math.max(0, en[f] - en[f - 1]);
    const W = 100, avg = new Float64Array(F);
    let run = 0;
    for (let f = 0; f < F; f++) { run += o[f] - (f >= W ? o[f - W] : 0); avg[f] = run / Math.min(f + 1, W); }
    for (let f = 0; f < F; f++) o[f] = Math.max(0, o[f] - avg[f]);
    return o;
  };
  const o = onsets(e), oh = onsets(eh);
  const atOf = (c: Float64Array) => (t: number) => { const k = Math.floor(t), x = t - k; return k + 1 < F ? c[k] * (1 - x) + c[k + 1] * x : 0; };
  const at = atOf(o), atH = atOf(oh);
  const ac = (lag: number) => { let s = 0; for (let f = 0; f + lag + 1 < F; f++) s += o[f] * at(f + lag); return s / (F - lag); };
  const bpmAc = (bpm: number) => ac(60 * FPS / bpm);
  let best = 0, bpm0 = 0;
  for (let bpm = 70; bpm <= 185; bpm += .5) { const v = bpmAc(bpm); if (v > best) { best = v; bpm0 = bpm; } }
  if (!bpm0) return null;
  // the click's fit of a tempo: how well it repeats (autocorrelation), and how strong it is on the
  // beats of the best phase, per beat (so a faster tempo is not favoured by having more beats)
  const acH = (bpm: number) => { const lag = 60 * FPS / bpm; let s = 0; for (let f = 0; f + lag + 1 < F; f++) s += oh[f] * atH(f + lag); return s / (F - lag); };
  const onBeat = (bpm: number) => {
    const per = 60 * FPS / bpm; let top = 0;
    for (let p0 = 0; p0 < per; p0 += 1) { let s = 0, n = 0; for (let t = p0; t < F - 1; t += per) { s += atH(t); n++; } if (n) top = Math.max(top, s / n); }
    return top;
  };
  // a half-tempo answer: the double fits too (rolling basses, drum & bass, dubstep, footwork)
  if (bpm0 < 90) {
    const d = bpm0 * 2, h0 = acH(bpm0) || 1e-9, b0 = onBeat(bpm0) || 1e-9;
    if (bpmAc(d) > best * .5 || acH(d) / h0 >= .6 || onBeat(d) / b0 >= .85) bpm0 = d;
  } else if (bpm0 < 125 && bpm0 * 1.5 >= 130 && bpm0 * 1.5 <= 190) {
    // a 3-3-2 rhythm (hard techno, bounce) repeats every one and a half beats: 2/3 of the tempo
    const u = bpm0 * 1.5;
    if (acH(u) / (acH(bpm0) || 1e-9) >= .8 && onBeat(u) / (onBeat(bpm0) || 1e-9) >= .95) bpm0 = u;
  }
  // the tempo and phase whose beats land on the most onset
  const score = (bpm: number) => {
    const per = 60 * FPS / bpm; let top = 0, ph = 0;
    for (let p0 = 0; p0 < per; p0 += .5) {
      let s = 0;
      for (let t = p0; t < F - 1; t += per) s += at(t);
      if (s > top) { top = s; ph = p0; }
    }
    return { top, ph };
  };
  let bb = bpm0, bs = score(bpm0);
  for (let b = bpm0 - 1; b <= bpm0 + 1; b += .01) { const r = score(b); if (r.top > bs.top) { bs = r; bb = b; } }
  const whole = Math.round(bb), ws = score(whole);
  if (Math.abs(whole - bb) < .1 && ws.top >= bs.top * .95) { bb = whole; bs = ws; }
  bb = Math.round(bb * 100) / 100;
  // the beats where the clicks are (to a quarter of a frame, 1.25 ms)
  const phaseOf = (bpm: number, fallback: number) => {
    const per = 60 * FPS / bpm;
    let top = -1, ph = 0;
    for (let p0 = 0; p0 < per; p0 += .25) {
      let s = 0;
      for (let t = p0; t < F - 1; t += per) s += atH(t);
      if (s > top) { top = s; ph = p0; }
    }
    return Math.round((top > 0 ? ph : fallback) * 1000 / FPS * 10) / 10;
  };
  const out: GridGuess = { bpm: bb, ms: phaseOf(bb, bs.ph) };
  // the same at the nearest whole BPM (most dance music is made at one), its beats placed anew,
  // for the "round the tempo" setting; not when the tempo is more than half a BPM from it
  const whole2 = Math.round(bb);
  if (whole2 !== bb && Math.abs(whole2 - bb) < .5) out.round = { bpm: whole2, ms: phaseOf(whole2, bs.ph) };
  return out;
}

/** `auto`: DJ HQ's guess as the Keys page draws and saves it, rounded or exact as `round` asks (default the
 *  setting "round the tempo", read when the answer is made); `guess`: the same guess as found, with the whole-BPM
 *  alternative in `round` (the Set builder plays the found beats and only shows the rounded tempo) */
export async function peaks(p: string, round?: boolean): Promise<{ n: number; dur: number; bands: string; auto: { bpm: number; ms: number } | null; guess: GridGuess | null }> {
  const st = fs.statSync(p);
  let stamp = st.size + ":" + Math.floor(st.mtimeMs);
  const hit = PEAKS.get(p);
  if (hit && hit.stamp === stamp) { PEAKS.delete(p); PEAKS.set(p, hit); return { ...hit.v, auto: pickGuess(hit.v.auto, round), guess: hit.v.auto }; }
  const SR = 8000;
  const { raw, size, mtime } = await readWhenFree(p, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"], 180000);
  stamp = size + ":" + mtime;   // of the file as read (a run may have changed it while the read waited)
  const len = Math.floor(raw.length / 2);
  if (!len) throw appError("peaks_failed", "the file's audio could not be read");
  const n = Math.min(2400, Math.max(1, Math.floor(len / 80)));
  const per = len / n;
  const a1 = 1 - Math.exp(-2 * Math.PI * 200 / SR), a2 = 1 - Math.exp(-2 * Math.PI * 2000 / SR);
  const sums = new Float64Array(n * 3);
  let l1 = 0, l2 = 0;
  for (let i = 0; i < len; i++) {
    const x = raw.readInt16LE(i * 2);
    l1 += a1 * (x - l1); l2 += a2 * (x - l2);
    const c = Math.min(n - 1, Math.floor(i / per)) * 3, m = l2 - l1, h = x - l2;
    sums[c] += l1 * l1; sums[c + 1] += m * m; sums[c + 2] += h * h;
  }
  let max = 1;
  for (let c = 0; c < n * 3; c++) { sums[c] = Math.sqrt(sums[c] / per); if (sums[c] > max) max = sums[c]; }
  const out = Buffer.alloc(n * 3);
  for (let c = 0; c < n * 3; c++) out[c] = Math.round(255 * Math.sqrt(sums[c] / max));
  const v = { n, dur: len / SR, bands: out.toString("base64"), auto: guessGridOf(raw, len, SR) };
  PEAKS.set(p, { stamp, v });
  keepRaw(p, stamp, raw);
  while (PEAKS.size > 40) PEAKS.delete(PEAKS.keys().next().value!);
  return { ...v, auto: pickGuess(v.auto, round), guess: v.auto };
}

/** files longer than this (a mix) get no close-zoom waveform and their audio is not kept */
export const FINE_MAX_S = 20 * 60;
/** the decoded audio (8 kHz mono) of the last few files, for the close zoom and grid detection */
const RAW = new Map<string, { stamp: string; raw: Buffer }>();
function keepRaw(p: string, stamp: string, raw: Buffer) {
  RAW.delete(p);
  if (raw.length > FINE_MAX_S * 8000 * 2) return;
  RAW.set(p, { stamp, raw });
  while (RAW.size > 3) RAW.delete(RAW.keys().next().value!);
}
export async function rawOf(p: string): Promise<Buffer> {
  const st = fs.statSync(p), hit = RAW.get(p);
  if (hit && hit.stamp === st.size + ":" + Math.floor(st.mtimeMs)) return hit.raw;
  const { raw, size, mtime } = await readWhenFree(p, ["-v", "error", "-nostdin", "-i", p, "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], 180000);
  if (raw.length < 2) throw appError("peaks_failed", "the file's audio could not be read");
  keepRaw(p, size + ":" + mtime, raw);
  return raw;
}
const FINE = new Map<string, { stamp: string; v: any }>();
/** the close-zoom waveform: the same three bands, one value per half millisecond (4 samples at 8 kHz) */
export async function peaksFine(p: string): Promise<{ n: number; step: number; bands: string }> {
  const st = fs.statSync(p), stamp = st.size + ":" + Math.floor(st.mtimeMs), hit = FINE.get(p);
  if (hit && hit.stamp === stamp) return hit.v;
  const known = STATE.dur_cache[p];
  if (known && known[0] === st.size && Number(known[2]) > FINE_MAX_S) throw appError("fine_too_long", "the close-zoom waveform is only made for files up to 20 minutes");
  const SR = 8000, raw = await rawOf(p), len = Math.floor(raw.length / 2), per = 4, n = Math.ceil(len / per);
  if (len > FINE_MAX_S * SR) throw appError("fine_too_long", "the close-zoom waveform is only made for files up to 20 minutes");
  // the envelope, not the wave: each value is the loudness of a few ms around it (bass 6 ms,
  // middle 3 ms, top 1 ms), so a kick shows as a wall that starts where the kick starts.
  // Energy per bin first (n × 3 floats), then the sums over neighbouring bins.
  const a1 = 1 - Math.exp(-2 * Math.PI * 200 / SR), a2 = 1 - Math.exp(-2 * Math.PI * 2000 / SR);
  const en = new Float32Array(n * 3);
  let l1 = 0, l2 = 0;
  for (let i = 0; i < len; i++) {
    const x = raw.readInt16LE(i * 2);
    l1 += a1 * (x - l1); l2 += a2 * (x - l2);
    const c = Math.floor(i / per) * 3, m = l2 - l1, h = x - l2;
    en[c] += l1 * l1; en[c + 1] += m * m; en[c + 2] += h * h;
  }
  const half = [6, 3, 1];   // bins each side
  const sums = new Float32Array(n * 3);
  let max = 1;
  for (let b = 0; b < 3; b++) {
    const w = half[b];
    let run = 0, cnt = 0;
    for (let k = 0; k < Math.min(n, w); k++) { run += en[k * 3 + b]; cnt++; }
    for (let k = 0; k < n; k++) {
      const add = k + w, drop = k - w - 1;
      if (add < n) { run += en[add * 3 + b]; cnt++; }
      if (drop >= 0) { run -= en[drop * 3 + b]; cnt--; }
      const v = Math.sqrt(Math.max(0, run) / (cnt * per));
      sums[k * 3 + b] = v; if (v > max) max = v;
    }
  }
  const out = Buffer.alloc(n * 3);
  for (let c = 0; c < n * 3; c++) out[c] = Math.round(255 * Math.sqrt(sums[c] / max));
  const v = { n, step: per / SR * 1000, bands: out.toString("base64") };
  FINE.set(p, { stamp, v });
  while (FINE.size > 3) FINE.delete(FINE.keys().next().value!);
  return v;
}
/** detect the grid from a place in the file: about 40 s of audio from `from` ms (the whole file when
 *  it is short); the beat found there anchors the grid, so it sits right where the DJ listens */
export async function detectGrid(p: string, from: number): Promise<{ bpm: number; ms: number } | null> {
  const SR = 8000, st = fs.statSync(p), known = STATE.dur_cache[p], hit = RAW.get(p);
  const long = !(hit && hit.stamp === st.size + ":" + Math.floor(st.mtimeMs)) && known && known[0] === st.size && Number(known[2]) > FINE_MAX_S;
  if (long) {
    // a long file (a mix): only the 40 s from the play head are kept (-ss after -i: exact, even in a VBR mp3)
    const dur = Number(known![2]) * 1000;
    const at = Math.max(0, Math.min(Number(from) || 0, dur - 40000)) / 1000;
    const { raw: clip } = await readWhenFree(p, ["-v", "error", "-nostdin", "-i", p, "-ss", at.toFixed(3), "-t", "40", "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], 60000);
    const n = Math.floor(clip.length / 2);
    if (n < 4 * SR) return null;
    const g0 = pickGuess(guessGrid(clip, n, SR));
    return g0 ? { bpm: g0.bpm, ms: Math.round((g0.ms + at * 1000) * 10) / 10 } : null;
  }
  const raw = await rawOf(p), len = Math.floor(raw.length / 2);
  let a = Math.max(0, Math.floor((Number(from) || 0) / 1000 * SR)), b = Math.min(len, a + 40 * SR);
  if (b - a < 20 * SR) { a = Math.max(0, b - 40 * SR); }
  const g = pickGuess(guessGrid(raw.subarray(a * 2, b * 2), b - a, SR));
  return g ? { bpm: g.bpm, ms: Math.round((g.ms + a / SR * 1000) * 10) / 10 } : null;
}


// ---------------- rekordbox xml ----------------

const APP_VERSION: string = tryRequire("../package.json")?.version || "0";
const KIND: Record<string, string> = { ".wav": "WAV File", ".mp3": "MP3 File", ".aiff": "AIFF File",
  ".aif": "AIFF File", ".flac": "FLAC File", ".m4a": "M4A File", ".ogg": "OGG File" };
const xmlAttr = (s: any) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** rekordbox wants file://localhost/<percent-encoded absolute path>, drive letter unencoded on Windows */
const rbLocation = (p: string) => "file://localhost" + (p.startsWith("/") ? "" : "/")
  + p.split(path.sep).map((s) => encodeURIComponent(s).replace(/%3A/gi, ":")).join("/");

export const rekordboxXmlPath = () => path.join(DATA_DIR, "rekordbox.xml");

/** Write every library's matched files as a rekordbox playlist, in playlist
 *  order, to one fixed file (point rekordbox at it once; re-export any time). */
export async function exportRekordboxXml(): Promise<any> {
  let id = 0;
  const coll: string[] = [], lists: string[] = [];
  const playlists: { playlist: string; tracks: number }[] = [];
  for (const lib of STATE.libraries) {
    if (!lib.playlist) continue;
    const view = await buildView(lib);
    const files = new Map((await scanLocal(lib)).map((f) => [f.name, f]));
    const keys: number[] = [];
    for (const r of view.tracks) {
      const f = r.have && r.file ? files.get(r.file) : undefined;
      if (!f) continue;
      id++;
      coll.push(`  <TRACK TrackID="${id}" Name="${xmlAttr(r.title)}" Artist="${xmlAttr(r.artist)}" Genre="${xmlAttr(view.genre)}"`
        + ` Kind="${xmlAttr(KIND[path.extname(f.name).toLowerCase()] || "Audio File")}" TotalTime="${Math.round(f.dur)}"`
        + (f.key ? ` Tonality="${xmlAttr(f.key)}"` : "") // the file's TKEY as written (Mixed In Key: Camelot)
        + ` Location="${xmlAttr(rbLocation(f.path))}"/>`);
      keys.push(id);
    }
    lists.push(`    <NODE Name="${xmlAttr(lib.playlist.title)}" Type="1" KeyType="0" Entries="${keys.length}">\n`
      + keys.map((k) => `      <TRACK Key="${k}"/>`).join("\n") + (keys.length ? "\n" : "") + "    </NODE>");
    playlists.push({ playlist: lib.playlist.title, tracks: keys.length });
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="DJ HQ" Version="${xmlAttr(APP_VERSION)}" Company="DJ HQ"/>
  <COLLECTION Entries="${coll.length}">
${coll.join("\n")}
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="${lists.length}">
${lists.join("\n")}
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>
`;
  fs.writeFileSync(rekordboxXmlPath(), xml);
  return { path: rekordboxXmlPath(), playlists, tracks: coll.length };
}

// ---------------- downloads inbox ----------------

export const inboxDir = () => STATE.inbox_dir || path.join(os.homedir(), "Downloads");


/** Audio inside the zip files of the downloads folder (album purchases): each
 *  entry probed once by extracting it to <data>/tmp, cached by zip path + entry + size. */
/** a download: a file, or (`zip`) the entry `entry` of an archive as it was when read (`stamp`, its size and time);
 *  `dup`: another entry of that archive has the same file name */
interface InboxFile extends LocalFile { zip?: string; entry?: string; stamp?: string; dup?: boolean; matchNames: string[]; }
/** each downloads archive as the last read found it (size and time), by its path */
const ZIP_SCANNED = new Map<string, string>();

const ZIP_SEP = "|";
function zipEntryAudio(e: ZipEntry): boolean {
  const base = path.posix.basename(e.name);
  return !e.isDir && !e.name.startsWith("__MACOSX/") && !base.startsWith(".") && AUDIO_EXT.includes(path.extname(base).toLowerCase());
}
/** Names to match a zip entry under: without the track number, and for
 *  "Artist - Album - 01 Title" also "Artist - Title" and "Title". */
function zipMatchNames(base: string): string[] {
  const stem = base.replace(/\.[^.]+$/, "");
  const noNum = stem.replace(/^\s*\d{1,3}(?:\s*[-._)]\s*|\s+)(?=\S)/, "").trim() || stem;
  const names = new Set<string>([noNum]);
  const parts = noNum.split(/\s+-\s+/);
  if (parts.length >= 3) { names.add(parts[0] + " - " + parts.slice(2).join(" - ")); names.add(parts.slice(2).join(" - ")); }
  return [...names];
}
async function scanInboxZips(dir: string): Promise<{ files: InboxFile[]; errors: string[]; error_items: ErrorItem[] }> {
  const files: InboxFile[] = [], errors: string[] = [], error_items: ErrorItem[] = [];
  const cache = STATE.zip_cache || (STATE.zip_cache = {});
  const live = new Set<string>();
  const tmpDir = path.join(DATA_DIR, "tmp");
  for (const f of fs.readdirSync(dir).sort()) {
    if (f.startsWith(".") || path.extname(f).toLowerCase() !== ".zip") continue;
    const zp = path.join(dir, f);
    let entries: ZipEntry[];
    try { entries = listEntries(zp).filter(zipEntryAudio); }
    catch (e: any) { errors.push(`${f}: ${e.message}`); error_items.push(errItem(f, e)); continue; }
    const stamp = exactStamp(zp), bases = entries.map((e) => path.posix.basename(e.name));
    ZIP_SCANNED.set(zp, stamp);
    for (const e of entries) {
      const key = [zp, e.name, e.size, stamp].join(ZIP_SEP);
      live.add(key);
      if (!cache[key]) {
        fs.mkdirSync(tmpDir, { recursive: true });
        const tmp = path.join(tmpDir, `probe-${process.pid}-${Date.now()}${path.extname(e.name).toLowerCase()}`);
        try {
          extractEntry(zp, e, tmp);
          const pr = await probe(tmp);
          cache[key] = [pr.dur, pr.fmt, pr.tags];
        } catch (err: any) { errors.push(`${f}: ${err.message}`); error_items.push(errItem(f, err)); continue; }   // extractEntry names the entry itself
        finally { try { fs.unlinkSync(tmp); } catch {} }
      }
      const [dur, fmt, tags] = cache[key];
      const base = path.posix.basename(e.name);
      files.push({ name: base, base, path: zp + ZIP_SEP + e.name, dur, fmt, tags, zip: f, entry: e.name, stamp,
                   ...(bases.indexOf(base) !== bases.lastIndexOf(base) ? { dup: true } : {}), matchNames: zipMatchNames(base) });
    }
  }
  let changed = false;
  for (const k of Object.keys(cache)) if (!live.has(k) && k.startsWith(dir + path.sep)) { delete cache[k]; changed = true; }
  if (changed) saveState();
  return { files, errors, error_items };
}

/** A Free DL saved `r.file`: remember which track's link it was, as the request checked it at its start
 *  (`known`, from knownLink: the player may have moved on since) when the file is in the downloads folder. */
export function noteDownload(known: KnownLink | null, r: any): void {
  const file = r && typeof r.file === "string" ? r.file : "";
  if (!file || !known || !sameDir(path.dirname(file), inboxDir())) return;
  // keyed the way the folder scan names the file (inboxDir + name), whatever form of the folder's
  // path the download reported (a link, a trailing separator, another spelling of the same folder)
  (STATE.dl_origin || (STATE.dl_origin = {}))[path.join(inboxDir(), path.basename(file))] = { track: known.id, url: known.link.url, at: Date.now(), of: known.track };
  saveState();
}
/** what a Free DL record says: the track, the link used, when, and the track as it was then (`of`) */
type DlOrigin = { track: TrackId; url: string; at: number; of?: Found };
/** the key of the Free DL record of a file (or zip) in the downloads folder: its path as scanned,
 *  or the same path in the other Unicode form (a name with "ø" or "é" may be spelled either way) */
function dlOriginKey(orig: Record<string, DlOrigin>, p: string): string | undefined {
  return [p, p.normalize("NFC"), p.normalize("NFD")].find((k) => Object.prototype.hasOwnProperty.call(orig, k));
}
const dlOriginAt = (orig: Record<string, DlOrigin>, p: string): DlOrigin | undefined => {
  const k = dlOriginKey(orig, p);
  return k === undefined ? undefined : orig[k];
};
/** The inbox's track finder: a file a Free DL brought in goes to its track (score 1); of a zip
 *  only the entry whose name fits that track best does, the others are matched by name as before.
 *  A track the file was said not to be (`marks`) is left out for it. Answers the track, the score, whether a Free DL
 *  says so and the score's name part. Records of files that are gone are dropped. */
function inboxMatcher(dir: string, files: InboxFile[], all: PlTrack[], marks: Record<string, InboxMark> = {}): (f: InboxFile) => [PlTrack | null, number, boolean, number] {
  const orig = STATE.dl_origin || {};
  let dirty = false;
  const gone = (k: string) => ![k, k.normalize("NFC"), k.normalize("NFD")].some((p) => fs.existsSync(p));
  for (const k of Object.keys(orig)) if (sameDir(path.dirname(k), dir) && gone(k)) { delete orig[k]; dirty = true; }
  if (dirty) saveState();
  const { heir } = standIns(all);
  const { tracks, names: tnames } = forMatching(all, heir);
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const zipPick = new Map<string, [string, number]>();   // zip path -> [entry path, score] for its track
  const notOf = (f: InboxFile) => new Set((marks[inboxKey(f)]?.not || []).map(String));
  for (const f of files) {
    if (!f.zip) continue;
    const o = dlOriginAt(orig, path.join(dir, f.zip)), t = o && byId.get(heir.get(o.track) ?? o.track);
    if (!t || notOf(f).has(String(t.id))) continue;
    const [, s] = bestTrackNames(f.matchNames, f.dur, [t], tnames);
    const prev = zipPick.get(f.zip);
    if (!prev || s > prev[1]) zipPick.set(f.zip, [f.path, s]);
  }
  const shown = libraryNames(all);
  return (f) => {
    const not = notOf(f);
    const o = dlOriginAt(orig, f.zip ? path.join(dir, f.zip) : f.path), t = o && byId.get(heir.get(o.track) ?? o.track);
    if (t && !not.has(String(t.id)) && (!f.zip || zipPick.get(f.zip)?.[0] === f.path))
      return [t, f.zip ? Math.max(0.6, zipPick.get(f.zip)![1]) : 1, true, bestTrackNames(f.matchNames, f.dur, [t], tnames)[2]];
    // of tracks that score alike: one the name is surely of, and of those one whose length fits too
    const surely = (x: PlTrack) => !inboxSameName(f, x, shownName(shown.get(x.id)!, STATE.edits[String(x.id)]), 1) ? 0 : inboxExact(f, x, true) ? 2 : 1;
    const [bt, s, name] = bestTrackNames(f.matchNames, f.dur, not.size ? tracks.filter((x) => !not.has(String(x.id))) : tracks, tnames, surely);
    return [bt, s, false, name];
  };
}

/** the track a file's names fit best, scored like matchFiles; `tnames`: trackMatchNames of the
 *  tracks (built once by the caller; a track missing from it is built here). `prefer`: of tracks that
 *  score alike, the one it ranks highest (names in other alphabets all score alike) */
function bestTrackNames(names: string[], dur: number, tracks: PlTrack[], tnames?: Map<TrackId, string[]>, prefer?: (t: PlTrack) => number): [PlTrack | null, number, number] {
  let best: PlTrack | null = null, bestS = 0, bestName = 0;
  for (const t of tracks) {
    const name = nameScore(names, tnames?.get(t.id) || trackMatchNames([t]).get(t.id)!), s = name + durBonus(dur, t.dur);
    if (s > bestS || (s === bestS && best && prefer && prefer(t) > prefer(best))) { best = t; bestS = s; bestName = name; }
  }
  return [best, Math.round(bestS * 100) / 100, bestName];
}

// ---- whether a download is surely its track's recording ----

/** words that name another version of a recording: a file and a track must name the same ones */
const VERSION_STRICT = new Set(["remix", "edit", "bootleg", "rework", "flip", "refix", "vip", "dub", "live", "acoustic", "instrumental", "acapella", "radio"]);
/** words for the plain version: fine when only one side names one, not when the two name different ones */
const VERSION_PLAIN = new Set(["original", "extended", "club"]);
const VERSION_FILLER = new Set(["the", "a", "mix", "version", "ver", "feat", "ft", "featuring", "x", "vs", "and", "free", "dl", "download", "master"]);
interface VersionSig { strict: string; plain: string; who: Set<string>; all: Set<string>; }
/** what a name says about its version. `artists`: their names outside brackets are no version words ("Radio Slave") */
function versionSig(name: string, artists: string[]): VersionSig {
  const s = cleanTitle(name.replace(/\.(wav|mp3|aiff?|flac|m4a|ogg)$/i, "")).toLowerCase()
    .replace(/\bv\.i\.p\b\.?/g, "vip").replace(/\bre[\s-]?(edit|fix|work)\b/g, (_, w) => w === "edit" ? "edit" : "re" + w)
    .replace(/\b(rmx|remixed)\b/g, "remix").replace(/\ba[\s-]?cap{1,2}el{1,2}a\b/g, "acapella");
  const brackets: string[] = [];
  const plain = s.replace(/[\[(]([^\])]*)[\])]/g, (_, x) => { brackets.push(x); return " - "; });
  const byArtist = artists.map(nameTokens).filter((a) => a.some((w) => VERSION_STRICT.has(w) || VERSION_PLAIN.has(w) || w === "mix"));
  const without = (tokens: string[]) => {
    for (const a of byArtist)
      for (let i = 0; i + a.length <= tokens.length; i++)
        if (a.every((w, j) => tokens[i + j] === w)) { tokens.splice(i, a.length); i--; }
    return tokens;
  };
  const strict = new Set<string>(), plainOnes = new Set<string>(), who = new Set<string>(), all = new Set<string>();
  const read = (tokens: string[], bracket: boolean) => {
    tokens.forEach((w) => all.add(w));
    const named = tokens.filter((w) => VERSION_STRICT.has(w));
    named.forEach((w) => strict.add(w));
    // outside brackets "Club" or "Original" is a version only as "… Mix" or at the end
    const base = tokens.filter((w, i) => VERSION_PLAIN.has(w) && (bracket || i === tokens.length - 1 || ["mix", "version", "edit"].includes(tokens[i + 1])));
    base.forEach((w) => plainOnes.add(w));
    const rest = tokens.filter((w) => !VERSION_STRICT.has(w) && !VERSION_PLAIN.has(w) && !VERSION_FILLER.has(w));
    if (tokens.includes("mix") && !base.length && !named.length) {
      if (rest.length) strict.add("mix");   // "Kobana Mix": somebody's mix
      else plainOnes.add("mix");
    }
    if (bracket && (named.length || base.length || tokens.includes("mix"))) rest.forEach((w) => who.add(w));
  };
  for (const part of plain.split(/\s+[-–—|]+\s+/)) read(without(nameTokens(part)), false);
  for (const b of brackets) read(nameTokens(b), true);
  return { strict: [...strict].sort().join(" "), plain: [...plainOnes].sort().join(" "), who, all };
}
function sameVersion(a: VersionSig, b: VersionSig): boolean {
  if (a.strict !== b.strict || (a.plain && b.plain && a.plain !== b.plain)) return false;
  // whose version: both name the same, or the other name has the words somewhere
  if (a.who.size && b.who.size) return a.who.size === b.who.size && [...a.who].every((w) => b.who.has(w));
  return [...a.who].every((w) => b.all.has(w)) && [...b.who].every((w) => a.all.has(w));
}

/** the words two names must share to be surely the same one: every letter and digit of every alphabet, case and
 *  Unicode form aside. Only what names the plain version ("Original Mix", "(Extended)") is left out: no other
 *  word, however short, and no sign over a letter. `bare`: accents of Latin letters aside ("Café" = "Cafe") */
function exactWords(s: string, bare = false): string[] {
  const all = cleanTitle(s.replace(/\.(wav|mp3|aiff?|flac|m4a|ogg)$/i, "")).normalize("NFKC").toLowerCase();
  return (bare ? all.normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC") : all)
    .replace(/[([](?:original|extended)[)\]]/g, " ")
    .replace(/\b(?:original|extended|club)[\s_-]+(?:mix|version)\b/g, " ")
    .replace(/['’‘`´]/g, "")
    .split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
}
/** the words that join the names of artists */
const ARTIST_JOIN = new Set(["feat", "ft", "featuring", "x", "vs", "and", "aka", "presents", "pres"]);
/** are these words nothing but names out of `artists`, each alone or behind what joins it to another? */
function onlyArtists(words: string[], artists: string[]): boolean {
  const names = new Set(artists.map(compact));
  const covered = [true, ...words.map(() => false)];   // covered[i]: the first i words are
  for (let i = 0; i < words.length; i++) {
    if (!covered[i]) continue;
    // (a joining word counts only with a name after it: "Tide X" is not "Tide")
    for (const from of ARTIST_JOIN.has(words[i]) ? [i, i + 1] : [i])
      for (let j = from + 1; j <= words.length; j++) if (names.has(compact(words.slice(from, j).join(" ")))) covered[j] = true;
  }
  return covered[words.length];
}
/** is the name the title's words in a row and nothing besides them but the artists? */
function exactName(file: string, title: string, artists: string[], bare = false): boolean {
  const f = exactWords(file, bare), t = exactWords(title, bare);
  if (!t.length) return false;
  for (let i = 0; i + t.length <= f.length; i++)
    if (t.every((w, j) => f[i + j] === w) && onlyArtists(f.slice(0, i), artists) && onlyArtists(f.slice(i + t.length), artists)) return true;
  return false;
}

/** the track's length in seconds, and the most it may really be: whole seconds were cut down */
function trackSecs(t: PlTrack): [number, number] {
  return t.dur_ms ? [t.dur_ms / 1000, t.dur_ms / 1000] : [t.dur, t.dur + 1];
}
/** A download that may go in without a question: the length surely within 2 seconds of the track's (before any
 *  rounding), and the track's own Free DL or a name that is surely the track's (inboxSameName). */
function inboxExact(f: InboxFile, t: PlTrack, sameName: boolean): boolean {
  const [least, most] = trackSecs(t);
  return f.dur > 0 && t.dur > 0 && f.dur >= most - 2 && f.dur <= least + 2 && sameName;
}
/** may the file be within 2 seconds of this track too? (it is then no other track's without a question) */
function couldBeExact(f: InboxFile, t: PlTrack, sameName: boolean): boolean {
  const [least, most] = trackSecs(t);
  return f.dur > 0 && t.dur > 0 && f.dur >= least - 2 && f.dur <= most + 2 && sameName;
}
/** is the download's name surely the track's? The score's name part (`namePart`) is full, the title is there word
 *  for word with nothing but the track's artists beside it, both name the same version, and no tag of the file
 *  names another artist or another version */
function inboxSameName(f: InboxFile, t: PlTrack, shown: { artist: string; title: string }, namePart: number): boolean {
  const artists = [shown.artist, ...nameParts(shown.artist), ...(t.pub_artist ? [t.pub_artist, ...nameParts(t.pub_artist)] : [])].filter((a) => compact(a));
  const title = STATE.edits[String(t.id)]?.title || (sourceOfId(t.id) === "youtube" ? ytTitle(t.title) : t.title);
  const version = versionSig(title, artists);
  if (!sameVersion(version, versionSig(f.base, artists))) return false;
  // a zip's entry is also read without its track number and album (zipMatchNames), never as its title alone
  const names = f.zip ? f.matchNames.slice(0, f.matchNames.length > 2 ? 2 : 1) : [f.base];
  const said = (i: 0 | 1) => [f.tags?.[i], f.id3?.[i], f.info?.[i]].map((v) => (v || "").trim()).filter(Boolean);
  // where the tags give the artist and the whole title, the file name may leave the accents out
  const titled = said(1), words = (v: string) => exactWords(v).join(" ");
  const tagged = said(0).length > 0 && titled.length > 0 && titled.every((v) => words(v) === words(shown.title) || words(v) === words(title));
  // (the score's name part splits a word at an accent inside it, so it says nothing where the tags carry the title)
  if ((namePart < 0.999 && !tagged) || !names.some((n) => exactName(n, shown.title, artists, tagged) || exactName(n, title, artists, tagged))) return false;
  // a tag names the artist as a whole, or as one of the names it joins: "Justice System" is not "Justice"
  const by = said(0), whole = new Set(artists.map(compact));
  // (every one of them; a "/" joins names only with spaces around it: "AC/DC" is one)
  if (!by.every((v) => [v, ...v.split(/;|\0|\s\/\s/).flatMap(nameParts)].some((n) => whole.has(compact(n))))) return false;
  return !said(1).some((v) => { const s = versionSig(v, artists); return !!(s.strict || s.plain) && !sameVersion(version, s); });
}

/** what a listed download says of the zip it sits in; a request sends it back */
const zipFields = (f: InboxFile) => f.zip ? { zip: f.zip, entry: f.entry, zip_stamp: f.stamp, ...(f.dup ? { dup: true } : {}) } : { zip: null };
/** when a download came: its creation date, else (a system that gives none) its change date */
function fileAdded(p: string): number {
  try { const st = fs.statSync(p); return Math.round(st.birthtimeMs || st.mtimeMs); } catch { return 0; }
}

/** Fresh downloads that belong to this playlist: each audio file (and each audio
 *  entry of a zip) in the downloads folder, matched against the tracks like the
 *  library matcher does. With the auto-move setting on, exact matches of tracks
 *  you don't have yet are moved straight away and listed in `moved`. */
/** every audio file in the downloads folder, loose or inside a zip */
async function scanInbox(dir: string): Promise<{ files: InboxFile[]; errors: string[]; error_items: ErrorItem[] }> {
  const plain: InboxFile[] = (await scanFolder(dir)).map((f) => ({ ...f, matchNames: [f.name] }));
  const zips = await scanInboxZips(dir);
  return { files: [...plain, ...zips.files], errors: zips.errors, error_items: zips.error_items };
}

/** a download's key in the downloads folder: its name, "<zip>|<file name>" for audio inside a zip, the entry's whole
 *  path instead where the zip holds that file name twice */
const inboxKey = (f: { name: string; zip?: string | null; entry?: string | null; dup?: boolean }): string =>
  f.zip ? f.zip + ZIP_SEP + (f.dup && f.entry ? f.entry : f.name) : f.name;
/** what a request names a download by ({file, zip?, entry?}), with `dup` as the scan would say it */
function askedDownload(data: any): { name: string; zip: string; entry?: string; dup?: boolean } {
  const name = path.basename(String(data.file || "")), zip = data.zip ? path.basename(String(data.zip)) : "";
  const entry = zip && data.entry ? String(data.entry) : undefined;
  if (!entry) return { name, zip };
  let dup = false;
  try { dup = listEntries(path.join(inboxDir(), zip)).filter((e) => zipEntryAudio(e) && path.posix.basename(e.name) === name).length > 1; } catch { /* said when it is read */ }
  return { name, zip, entry, dup };
}
/** is this the download `d` asks for? */
const isDownload = (f: InboxFile, d: { name: string; zip: string; entry?: string }): boolean =>
  f.name === d.name && (f.zip || "") === d.zip && (!d.entry || f.entry === d.entry);
/** the size that tells a hidden download from a new one of the same name: the file's, or its zip's; -1 when gone */
function inboxSize(dir: string, f: { name: string; zip?: string | null }): number {
  try { return fs.statSync(path.join(dir, f.zip || f.name)).size; } catch { return -1; }
}
/** the marks of downloads still in the folder; the others are forgotten */
function inboxMarks(dir: string, files: InboxFile[]): Record<string, InboxMark> {
  const marks = STATE.inbox_marks;
  if (!marks) return {};
  const byKey = new Map(files.map((f) => [inboxKey(f), f]));
  let dirty = false;
  for (const [k, v] of Object.entries(marks)) {
    const f = byKey.get(k);
    if (!f || inboxSize(dir, f) !== v.size) { delete marks[k]; dirty = true; }
  }
  if (dirty) saveState();
  return marks;
}
/** the hidden downloads still in the folder, as they were hidden; the others are forgotten */
function inboxHidden(dir: string, files: InboxFile[]): NonNullable<AppState["inbox_hidden"]> {
  const hid = STATE.inbox_hidden;
  if (!hid) return {};
  const byKey = new Map(files.map((f) => [inboxKey(f), f]));
  let dirty = false;
  for (const [k, v] of Object.entries(hid)) {
    const f = byKey.get(k);
    if (!f || inboxSize(dir, f) !== v.size) { delete hid[k]; dirty = true; }
  }
  if (dirty) { if (!Object.keys(hid).length) delete STATE.inbox_hidden; saveState(); }
  return STATE.inbox_hidden || {};
}

/** "Don't show" / "Show again" on a download: {file, zip?, id?, hidden} → {key, hidden}. Without `id` hiding only
 *  keeps it off Not in the playlist: a file that matches a track later shows under its match as usual. With `id` (a
 *  file hidden from its match) it stays hidden, and is never moved, while that track is its match. */
export async function setInboxHidden(data: any): Promise<any> {
  const asked = askedDownload(data), name = asked.name;
  if (!name) throw appError("bad_request", "no file given");
  const dir = inboxDir();
  const key = inboxKey(asked);
  if (data.hidden === false) {
    if (STATE.inbox_hidden?.[key]) {
      delete STATE.inbox_hidden[key];
      if (!Object.keys(STATE.inbox_hidden).length) delete STATE.inbox_hidden;
      saveState();
    }
    return { key, hidden: false };
  }
  const f = (await scanInbox(dir)).files.find((x) => isDownload(x, asked));
  if (!f) throw appError("download_gone", `${name}: no longer in the downloads folder`, { name });
  const id = data.id != null && data.id !== "" ? reqTrackId(data.id) : undefined;
  (STATE.inbox_hidden || (STATE.inbox_hidden = {}))[key] = { size: inboxSize(dir, f), at: Date.now(), ...(id !== undefined ? { id } : {}) };
  saveState();
  return { key, hidden: true };
}

/** "Not this track" on a download: {file, zip?, id, on} → the view. With `on` the file is matched without that track
 *  from now on (history of the track, with Undo); without, it may be it again. */
export async function setInboxNot(data: any): Promise<any> {
  const asked = askedDownload(data), { name, zip } = asked;
  if (!name) throw appError("no_file", "no file given");
  const id = reqTrackId(data.id);
  const key = inboxKey(asked);
  const size = inboxSize(inboxDir(), { name, zip });
  if (size < 0) throw appError("download_gone", `${zip || name}: no longer in the downloads folder`, { name: zip || name });
  const cur = STATE.inbox_marks?.[key]?.size === size ? STATE.inbox_marks[key] : undefined;
  const has = !!cur?.not?.some((x) => String(x) === String(id));
  const put = (not: TrackId[]) => {
    (STATE.inbox_marks || (STATE.inbox_marks = {}))[key] = { size, at: Date.now(), ...(not.length ? { not } : {}),
                                                             ...(cur?.spare !== undefined ? { spare: cur.spare } : {}) };
    saveState();
  };
  if (data.on === false) {
    if (!has) return { ...(await buildView()), unchanged: true };
    put(cur!.not!.filter((x) => String(x) !== String(id)));
    return buildView();
  }
  if (has) return { ...(await buildView()), unchanged: true };
  const ref = logSnap("t:" + id, "inbox_not", { name }, snapOf([["inbox_marks", key]]));
  put([...(cur?.not || []), id]);
  return answerWith(ref);
}

export async function inboxView(): Promise<any> {
  const lib = workLib();   // the whole collection: nothing is matched to tracks
  const dir = inboxDir();
  // hidden: downloads hidden with Don't show (setInboxHidden); spares: the files that stayed when another one was
  // moved in for their track
  const base = { dir, exists: fs.existsSync(dir), items: [] as any[], unmatched: [] as any[], hidden: [] as any[], spares: [] as any[], others: 0, already: 0,
                 moved: [] as string[], moved_undo: [] as HistRef[], move_errors: [] as string[], zip_errors: [] as string[],
                 move_error_items: [] as ErrorItem[], zip_error_items: [] as ErrorItem[], aiff_kept: [] as ErrorItem[] };
  if (!base.exists || (!lib.playlist && !isLooseLib(lib))) return base;
  const view = await buildView();
  const rows = new Map<TrackId, any>(view.tracks.map((r: any) => [r.id, r]));
  const libFiles = await scanLocal(lib);
  const libNames = new Set(libFiles.map((f) => f.base));
  // rule E: "X.wav" in the downloads is already there when the library has "X.aif" (converted);
  // not when the library's file is lossy and the download isn't (that may be an upgrade)
  const libStems = new Map<string, boolean>();   // stem -> every library file of that name is lossless
  for (const f of libFiles) { const k = stemKey(f.base); libStems.set(k, (libStems.get(k) ?? true) && !LOSSY.test(f.fmt[0])); }
  const scan = await scanInbox(dir);
  base.zip_errors = scan.errors;
  base.zip_error_items = scan.error_items;
  const tracks = lib.playlist?.tracks || [];
  const marks = inboxMarks(dir, scan.files);
  const trackFor = inboxMatcher(dir, scan.files, tracks, marks);
  const hidden = inboxHidden(dir, scan.files);
  const orig = STATE.dl_origin || {};
  const shown = libraryNames(tracks);
  const fileOf = new Map<any, InboxFile>();   // a listed item's file, for which copy is the better one
  const zipCount = new Map<string, number>();
  const oneInZip = (zip: string): boolean => {
    let n = zipCount.get(zip);
    if (n === undefined) {
      try { n = listEntries(path.join(dir, zip)).filter(zipEntryAudio).length; } catch { n = 0; }
      zipCount.set(zip, n);
    }
    return n === 1;
  };
  const stoodIn = standIns(tracks).heir;
  /** another track the file could as surely be: then neither is taken without asking */
  const hasRival = (f: InboxFile, t: PlTrack): boolean => tracks.some((x) => x.id !== t.id && !stoodIn.has(x.id)
    && !(marks[inboxKey(f)]?.not || []).some((id) => String(id) === String(x.id))
    && couldBeExact(f, x, inboxSameName(f, x, shownName(shown.get(x.id)!, STATE.edits[String(x.id)]), 1)));
  const moveError = (key: string, f: InboxFile) => {
    const k = path.join(dir, key), e = MOVE_ERRORS.get(k);
    if (e && e.size !== inboxSize(dir, f)) { MOVE_ERRORS.delete(k); return undefined; }
    return e?.item;
  };
  /** what the file a move would replace is now: a yes to replacing it sends this back */
  const curStamp = (key: string | null | undefined) => key ? { cur_stamp: exactStamp(libPath(lib, key)) } : {};
  const itemOf = (f: InboxFile, t: PlTrack, row: any, score: number, action: string, fromDl: boolean, namePart: number) => {
    // what the list shows is whole seconds; over the 2 s of `exact` it never rounds down to them
    const off = f.dur - trackSecs(t)[0], err = moveError(inboxKey(f), f);
    const durDiff = Math.abs(off) > 2 ? Math.sign(off) * Math.ceil(Math.abs(off)) : Math.round(off);
    const own = fromDl && (!f.zip || oneInZip(f.zip));
    const sameName = own || inboxSameName(f, t, shownName(shown.get(t.id)!, STATE.edits[String(t.id)]), namePart);
    const it = { name: f.name, ...zipFields(f), dur: fmtDur(Math.round(f.dur)), dur_diff: durDiff, lossy: LOSSY.test(f.fmt[0]),
                 id: t.id, n: row.n, artist: row.artist, title: row.title, score: Math.min(1, score), action, cur_file: row.file, ...curStamp(row.file), from_dl: fromDl,
                 exact: inboxExact(f, t, sameName) && (own || !hasRival(f, t)), same_name: sameName,
                 added: fileAdded(f.zip ? path.join(dir, f.zip) : f.path), ...(err ? { move_error: err } : {}) };
    fileOf.set(it, f);
    return it;
  };
  for (const f of scan.files) {
    const key = inboxKey(f), mark = marks[key];
    // another file was moved in for this one's track: it stays listed as the other one, whatever its name says
    if (mark?.spare !== undefined) {
      const [t, score, fromDl, namePart] = trackFor(f);
      const row = t && rows.get(t.id);
      if (t && row?.have && row.file && score >= 0.6 && String(mark.spare) === String(t.id)) {
        base.spares.push(itemOf(f, t, row, score, "spare", fromDl, namePart));
        continue;
      }
    }
    // a track's own Free DL is that track's file even when another track's library file has its
    // name ("Master.wav", an uploader's misspelt title): a name alone says "already there" only
    // when the file is no Free DL, or its track holds a file of that name itself (a Free DL whose track
    // has no playlist row, in the whole collection, has nothing that confirms the name: it is listed)
    const rec = dlOriginAt(orig, f.zip ? path.join(dir, f.zip) : f.path);
    const pinned = !!rec;
    const hit = pinned ? trackFor(f) : null;
    const pinRow = hit && hit[2] && hit[0] ? rows.get(hit[0].id) : null;
    const confirmed = !!pinRow && !!pinRow.have && !!pinRow.file && stemKey(path.basename(pinRow.file)) === stemKey(f.name);
    if (!rec || confirmed) {
      if (libNames.has(f.name)) { base.already++; continue; } // copied in already
      if (libStems.get(stemKey(f.name)) || (libStems.has(stemKey(f.name)) && LOSSY.test(f.fmt[0]))) { base.already++; continue; } // in another format
    }
    const [t, score, fromDl, namePart] = hit || trackFor(f);
    const row = t && rows.get(t.id);
    const lossy = LOSSY.test(f.fmt[0]);
    const off = hidden[key];
    const plain = (list: any[]) => {
      const [artist, title] = extraArtistTitle(f);
      const not = (mark?.not || []).map((id) => {
        const r = rows.get(id);
        return { id, name: r ? [r.artist, r.title].filter(Boolean).join(" - ") : tracks.find((x) => x.id === id)?.title || "" };
      });
      const err = moveError(key, f);
      // dl_track: the track the download was made for, as recorded when it was started (null: no record)
      list.push({ name: f.name, ...zipFields(f), dur: fmtDur(Math.round(f.dur)), lossy, artist, title, n: list.length + 1,
                  dl_track: isTrackId(rec?.track) ? rec.track : null, added: fileAdded(f.zip ? path.join(dir, f.zip) : f.path),
                  ...(not.length ? { not } : {}), ...(err ? { move_error: err } : {}) });
    };
    if (!t || !row || score < 0.6) {   // not in the playlist: can still be moved in, or looked up on SoundCloud first
      plain(off ? base.hidden : base.unmatched);
      continue;
    }
    if (off?.id !== undefined && String(off.id) === String(t.id)) { plain(base.hidden); base.hidden[base.hidden.length - 1].id = t.id; continue; }
    let action: "move" | "upgrade" | null = null;
    if (!row.have) action = "move";
    // the track's Free DL brought this file: it is the file for the track, the auto-matched one was a guess
    else if (fromDl && !row.pinned) action = "move";
    else if (row.lossy && !lossy) action = "upgrade";
    if (!action) { base.already++; continue; } // we already hold an equal or better file
    base.items.push(itemOf(f, t, row, score, action, fromDl, namePart));
  }
  base.others = base.unmatched.length;
  // of the files for one track, `best` is the one to take: an exact one, then the better file, then the newer one
  const byTrack = new Map<TrackId, any[]>();
  for (const it of base.items) byTrack.set(it.id, [...(byTrack.get(it.id) || []), it]);
  for (const list of byTrack.values()) {
    const best = list.reduce((a, b) => {
      if (a.exact !== b.exact) return a.exact ? a : b;
      const x = fileOf.get(a)!, y = fileOf.get(b)!, better = betterFile(x, y);
      if (better === betterFile(y, x)) return better === x ? a : b;
      return b.added > a.added ? b : a;
    });
    for (const it of list) { it.best = it === best; it.rivals = list.length; }
  }
  LAST_INBOX = { dir, byTrack: new Map([...byTrack].map(([id, list]) => [String(id), list.map((it) => inboxKey(it))])) };
  // auto-move: the best exact file of each track we don't have yet
  if (STATE.settings?.auto_move && base.items.length && !collRoots().some((r) => sameDir(r.path, dir))) {
    const movedTracks = new Map<TrackId, string>();   // track -> where its file is now
    const keep: any[] = [];
    const run = newRun("move");
    for (const it of base.items) {
      if (!(it.exact && it.best && it.action === "move")) { keep.push(it); continue; }
      try {
        const r = await inboxMoveOne({ file: it.name, id: it.id, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp }, run);
        base.moved.push(it.name); base.moved_undo.push(r.ref); movedTracks.set(it.id, r.key);
        if (r.aiff && !r.aiff.ok) base.aiff_kept.push(r.aiff.item!);
      }
      catch (e: any) { base.move_errors.push(withName(it.name, e.message)); base.move_error_items.push(errItem(it.name, e)); keep.push(it); }
    }
    base.items = keep.filter((it) => !movedTracks.has(it.id));
    base.spares.push(...keep.filter((it) => movedTracks.has(it.id)).map((it) => ({ ...it, action: "spare", cur_file: movedTracks.get(it.id), ...curStamp(movedTracks.get(it.id)) })));
    if (base.moved.length)
      notices.add({ kind: "moved_in", tone: "ok", vars: { n: base.moved.length }, items: base.moved.map((text) => ({ text })) });
  }
  return base;
}

function moveFile(src: string, dst: string): void {
  moveNew(src, dst);
  COLL_DIRTY = true;
}

/** Move one inbox file (or one entry of a zip in the inbox) into the library and
 *  pin it to its track (`id`). When the track already has a (lossy) file, that file goes
 *  to originals/<lib>/replaced/. Zips stay where they are.
 *  Without an id the file is a download that matches nothing in the playlist: it is moved
 *  as it is and, with `track` (a SoundCloud search result), remembered as found for that
 *  track, the way Not in playlist does; a track already in the playlist is matched outright. */
export async function inboxMove(data: any): Promise<any> {
  const r = await inboxMoveOne(data);
  const view = await buildView();
  view.move_report = { key: r.key, aiff_kept: r.aiff && !r.aiff.ok ? [r.aiff.item] : [], undo: [r.ref] };
  return view;
}

/** inboxMove without the view: the moved file's library key and path, and its track. With
 *  "AIFF instead of WAV" on, a WAV becomes an AIFF right after the move (wavToAiff), before it is
 *  pinned, and the key returned is the AIFF's; `aiff` says how that went. A WAV that can't be
 *  converted stays as it is and is moved all the same ({ok: false, item}: the reason). */
/** Where a move out of the inbox lands: the folder asked for (`dest`, a collection folder
 *  from the picker), else the playlist's own target, the default move target, the folder
 *  picked last, the first root. The explicit pick is remembered as the last one. */
function resolveMoveDest(lib: Library | null, dest: unknown): { dir: string; chosen: boolean } {
  const coll = collection();
  const ok = (d: string | undefined | null): string | null => {
    if (!d) return null;
    if (!rootOf(d) && !coll.roots.some((r) => sameDir(r.path, d))) return null;
    try { if (!fs.statSync(d).isDirectory()) return null; } catch { return null; }
    return reallyInCollection(d) ? path.resolve(d) : null;
  };
  if (dest) {
    const d = ok(typedPath(dest));
    if (!d) throw appError("target_outside_collection", "the move target must be a folder of the collection", { dir: String(dest) });
    return { dir: d, chosen: true };
  }
  // the playlist's own folder, then the collection's configured default, then the folder
  // last picked by hand, then the first root: a setting beats a remembered one-off pick
  const d = ok(lib?.target) || ok(coll.move_target) || ok(coll.last_target) || ok(coll.roots[0]?.path);
  if (!d) throw appError("no_collection_folder", "add a folder to the collection first (Settings > Collection)");
  return { dir: d, chosen: false };
}

/** The folder a move for this library would land in right now, or null when the collection
 *  has no usable folder. */
export function moveDest(lib: Library | null): string | null {
  try { return resolveMoveDest(lib, undefined).dir; } catch { return null; }
}

/** Called with the final path of every file a move put into the collection, with where in the
 *  downloads folder it came from (not for one out of a zip), and with whether the move took another
 *  file away from that path; src/rekordbox.ts queues it for the rekordbox collection, and answers true
 *  when rekordbox had nothing at that path before. Never throws into the move. */
type RbAddHook = (p: string, from: string | undefined, replaced: boolean) => boolean;
let RB_HOOK: RbAddHook | null = null;
export function setRbHook(fn: RbAddHook | null): void { RB_HOOK = fn; }
/** rekordbox's row at `p` has just come there for the file that is there (src/rekordbox.ts wrote it:
 *  `from`, the names the row was brought from, or none: a new row). When a move had put that file in
 *  the place of another one, its Undo takes the row along. */
export function rbOwnRow(p: string, from?: string[]): void {
  let last: HistEntry | null = null;
  for (const list of Object.values(STATE.history || {}))
    for (const e of list) if (e.undo?.type === "move" && !e.undone && e.undo.at === p && (!last || e.at > last.at)) last = e;
  const u = last?.undo;
  if (!u || !u.kept || u.zip || u.rb_own || (from && !from.includes(u.src))) return;
  u.rb_own = true;
  saveState();
}
/** Undo of such a move: the collection path, where the file went back to (null: the zip it came out of has it), and
 *  (null: not so) when the file it had replaced is at that path again and rekordbox's row there is
 *  that file's, where the move took the undone one from */
let RB_BACK_HOOK: ((at: string, to: string | null, restored: string | null) => void) | null = null;
export function setRbBackHook(fn: ((at: string, to: string | null, restored: string | null) => void) | null): void { RB_BACK_HOOK = fn; }

type MoveResult = { key: string; path: string; track_id: number | string | null; ref: HistRef; replaced: boolean; aiff?: { ok: boolean; item?: ErrorItem } };
/** the downloads whose move failed, by their path (a zip's entry: "<dir>/<zip>|<entry>"), for the list's rows */
const MOVE_ERRORS = new Map<string, { size: number; item: ErrorItem }>();
/** the files the last inboxView listed for each track: after a move for it, the others are its spares */
let LAST_INBOX: { dir: string; byTrack: Map<string, string[]> } = { dir: "", byTrack: new Map() };
/** inboxMoveIn inside the lease of the folder the file goes into (and of the one a replaced file leaves).
 *  `run`: the request the move is one of, for Restore originals */
export async function inboxMoveOne(data: any, run = newRun("move")): Promise<MoveResult> {
  const lib = workLib();
  const name = path.basename(String(data.file || ""));
  if (!name) throw appError("no_file", "no file given");
  const item = askedDownload(data);
  const at = path.join(inboxDir(), inboxKey(item));
  try {
    const leases = [await fileLease([path.join(resolveMoveDest(lib, data.dest).dir, name)], "move")];
    try {
      leases[0].check();
      const r = await inboxMoveIn(data, leases, run);
      MOVE_ERRORS.delete(at);
      return r;
    } finally { for (const l of leases) l.release(); }
  } catch (e: any) {
    // a question (would_replace) and a file that is gone are no failure to show on the row
    if (e?.code !== "would_replace" && e?.code !== "download_gone") MOVE_ERRORS.set(at, { size: inboxSize(inboxDir(), item), item: errItem(name, e) });
    throw e;
  }
}
/** the file of the track a move would put into the backups (null: none): not the guess a track's own Free DL
 *  leaves in the collection */
const replacedBy = (row: any, fromDl: boolean): string | null => row?.have && row.file && !(fromDl && !row.pinned) ? row.file : null;
/** a move the system refused: which folder it was, found by trying to write in them */
function moveDenied(e: any, destDir: string, replaced: string | null): any {
  if (!["EACCES", "EPERM", "EROFS"].includes(e?.code)) return e;
  const writable = (dir: string): boolean => {
    const p = path.join(dir, `.djhq-${process.pid}-${Date.now()}.tmp`);
    try { fs.closeSync(fs.openSync(p, "wx")); fs.unlinkSync(p); return true; } catch { return false; }
  };
  const denied = [destDir, ...(replaced ? [path.dirname(replaced)] : [])].find((d) => !writable(d));
  if (denied) return appError("move_denied", `DJ HQ is not allowed to write in ${collDisplay(denied)}`, { dir: collDisplay(denied) });
  return appError("move_denied_src", `DJ HQ is not allowed to take the file out of ${inboxDir()}`, { dir: inboxDir() });
}
async function inboxMoveIn(data: any, leases: FileLease[], run: string): Promise<MoveResult> {
  const lib = workLib();
  const name = path.basename(String(data.file || ""));
  const zip = data.zip ? path.basename(String(data.zip)) : "";
  if (!name) throw appError("no_file", "no file given");
  const dest = resolveMoveDest(lib, data.dest);
  const found = data.track && typeof data.track === "object" ? data.track : null;
  const inList = (id: any) => !!lib.playlist?.tracks.some((t) => String(t.id) === String(id));
  // the playlist track the file is for: the one given, or the found track when it is in the playlist already
  const tid = data.id != null && data.id !== "" ? reqTrackId(data.id) : found && inList(found.id) ? String(found.id) : "";
  if (data.id != null && data.id !== "" && !inList(tid)) throw appError("track_not_in_playlist", "track is not in the playlist");
  const src = path.join(inboxDir(), zip || name);
  if (!fs.existsSync(src)) throw appError("download_gone", `${zip || name}: no longer in the downloads folder`, { name: zip || name });
  // the entry asked for, by its whole path, in the very archive that was read
  const scanned = zip ? String(data.zip_stamp || ZIP_SCANNED.get(src) || "") : "";
  const sameZip = () => { if (scanned && exactStamp(src) !== scanned) throw appError("zip_changed", `${zip} changed since the list was read, so nothing was moved. Press Rescan and try again`, { zip }); };
  let entry: ZipEntry | undefined;
  if (zip) {
    sameZip();
    const named = listEntries(src).filter(zipEntryAudio).filter((e) => path.posix.basename(e.name) === name);
    const wanted = data.entry ? named.filter((e) => e.name === String(data.entry)) : named;
    if (!wanted.length) throw appError("zip_entry_missing", `${name}: not found inside ${zip}`, { name, zip });
    if (wanted.length > 1) throw appError("zip_entry_ambiguous", `${zip} holds more than one ${name}, so nothing was moved. Press Rescan and choose the file in the list`, { name, zip });
    entry = wanted[0];
  }
  // the track's own Free DL (the move forgets the record; Undo brings it back)
  const originKey = STATE.dl_origin ? dlOriginKey(STATE.dl_origin, src) : undefined;
  const origin = originKey !== undefined ? STATE.dl_origin![originKey] : null;
  // a Free DL of the old upload is the new one's too (standIns)
  const fromDl = !!tid && !!origin && (standIns(lib.playlist?.tracks || []).heir.get(origin.track) ?? origin.track) === tid;
  // with `lib`: only this playlist is matched. The view without it also looks for the files in no playlist
  // (every playlist matched), which a lookup made for each moved file has no use for
  const row = tid ? (await buildView(lib)).tracks.find((r: any) => String(r.id) === tid) : null;
  const lent = tid ? lentPin(lib, tid) : undefined;
  // a file of the track goes to the backups only when the request names that very file, asked before anything is
  // touched. The track's own Free DL against a file only guessed by name: the guess stays, unmatched
  const replaces = replacedBy(row, fromDl);
  const old = replaces ? libPath(lib, replaces) : null;
  // the yes names the file and what it was (size and time): another one at that path is asked about again
  const allowed = () => {
    if (!replaces) return;
    const stamp = exactStamp(old!);
    if (data.replace === replaces && data.replace_stamp === stamp) return;
    const cur = collDisplay(old!);
    // `key` and `stamp` are what `replace` and `replace_stamp` take: the page asks with `cur` and sends the move again with them
    throw appError("would_replace", `${name} would replace ${cur}, so nothing was moved`, { name, cur, key: replaces, stamp });
  };
  allowed();
  // the WAV would become an AIFF that is there already
  const toAiff = convertRules().wav === "aiff" && path.extname(name).toLowerCase() === ".wav";
  // the file being replaced makes room: its own name is not taken
  const isOld = (p: string) => !!old && path.resolve(p).toLowerCase() === path.resolve(old).toLowerCase();
  const taken = (p: string) => (fs.existsSync(p) && !(old && path.resolve(p) === path.resolve(old)))
    || (toAiff && [".aif", ".aiff", ".AIF", ".AIFF"].some((x) => { const a = p.replace(/\.wav$/i, x); return fs.existsSync(a) && !isOld(a); }));
  let dst = path.join(dest.dir, name);
  if (taken(dst)) {
    // another file has the name: a Free DL (a track's own, or one with a record and no playlist track) goes in
    // as "<name> (2)", anything else waits for the user
    if (!fromDl && !(origin && !tid)) throw appError("name_taken", `${name}: a file with this name is already in the collection`, { name });
    const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    for (let i = 2; taken(dst); i++) dst = path.join(dest.dir, `${stem} (${i})${ext}`);
    // the lease of inboxMoveOne holds the name asked for: hold the numbered one too, before the file is placed
    // and through its conversion (a background read of it would keep Windows from moving the WAV aside)
    const l = await fileLease([dst], "move"); leases.push(l); l.check();
  }
  // stage the new file first (a failed extraction must not touch the library)
  let staged: string | null = null;
  if (entry) {
    // "X.wav.tmp.wav": the folder scan ignores *.tmp.<ext>, and its sweep removes one a kill left behind
    staged = staleGone(dst + ".tmp" + path.extname(dst));
    try { extractEntry(src, entry, staged); sameZip(); } catch (e) { doneTmp(staged); throw moveDenied(e, dest.dir, null); }
  }
  let kept: [string, string] | null = null;
  if (old) {
    // the replaced file may be in another music folder: its lease too
    try { const l = await fileLease([old], "move"); leases.push(l); l.check(); allowed(); } catch (e) { if (staged) doneTmp(staged); throw e; }
    try {
      const keep = replacedName(lib, path.basename(old));
      putAway(old, keep, { kind: "replaced", run, from: old }, moveFile);
      kept = [old, keep];
    } catch (e) { if (staged) doneTmp(staged); throw moveDenied(e, dest.dir, old); }
    delete STATE.dur_cache[old];
    saveState();   // where the old file is, before the new one lands
  }
  // a cloud folder (finishFirst): a file an "always" rule converts goes in as the finished file, never
  // as the download first (the other computers would get the download, then the converted file)
  let key = dst, at = dst, aiff: { ok: boolean; item?: ErrorItem } | undefined, landed = false;
  const first = !!SYNC.finishFirst?.(dest.dir);
  // asked again after the waits above: the folder may be another one by now
  const stillInside = () => checkWritable(dst);
  if (first) try { stillInside(); } catch (e) { if (staged) doneTmp(staged); throw e; }
  if (first) {
    const from = staged || src;
    try {
      if (toAiff) {
        try { key = await wavToAiff(lib, dst, { from }); at = key; aiff = { ok: true }; landed = true; }
        catch (e: any) { aiff = { ok: false, item: errItem(name, e) }; }
      } else if (/\.(aiff?|flac|m4a)$/i.test(name)) {
        const pa = await probeAudio(from);
        const target = pa ? alwaysTarget(name, pa.codec) : null;
        if (pa && target) {
          try {
            const f = { name: dst, path: from, fmt: [pa.codec, pa.sr, pa.bits] } as unknown as LocalFile;
            if (ruleSkip({ ...f, path: dst }) === "exists") throw appError("aiff_exists", "a file with the new name is already there, so the file was left alone");
            key = await toCopy(lib, f, pa.sr || 44100, /^(pcm|flac|alac)/.test(pa.codec) ? pa.bits || 16 : 16, target); at = key; aiff = { ok: true }; landed = true;
            logAction("f:" + key, "convert", { to: target.toUpperCase() });
          } catch (e: any) { aiff = { ok: false, item: errItem(name, e) }; }
        }
      }
      if (landed) { delete STATE.dur_cache[src]; if (!zip && STATE.dl_origin) delete STATE.dl_origin[originKey ?? src]; COLL_DIRTY = true; }
    } finally { if (landed && staged) LIVE_TMP.delete(staged); }
  }
  if (!landed) try {
    stillInside();
    // (a file that came there while this one waited is never written over)
    if (staged) moveFile(staged, dst);
    else { moveFile(src, dst); delete STATE.dur_cache[src]; if (STATE.dl_origin) delete STATE.dl_origin[originKey ?? src]; }
  } catch (e) {
    const failed = moveDenied(e, dest.dir, old);
    // put the replaced file back; when something is at its place by now, Restore originals keeps it
    if (kept && !fs.existsSync(kept[0])) try {
      const [was, backup] = kept;
      takeOut(backup, was, () => moveFile(backup, was));
      saveState();
    } catch {}
    if (staged) try { fs.unlinkSync(staged); } catch {}
    throw failed;
  } finally { if (staged) LIVE_TMP.delete(staged); }
  if (first) { /* converted on the way in, or moved as it is after a conversion that failed */ }
  else if (toAiff) {
    try { key = await wavToAiff(lib, dst, { moving: true }); at = key; aiff = { ok: true }; }
    catch (e: any) { aiff = { ok: false, item: errItem(name, e) }; }
  } else if (/\.(aiff?|flac|m4a)$/i.test(name)) {   // the other "always" rules: AIFF to WAV, FLAC / ALAC to AIFF or WAV
    const pa = await probeAudio(dst);
    const target = pa ? alwaysTarget(name, pa.codec) : null;
    if (pa && target) {
      try {
        const f = { name: dst, path: dst, fmt: [pa.codec, pa.sr, pa.bits] } as unknown as LocalFile;
        if (ruleSkip(f) === "exists") throw appError("aiff_exists", "a file with the new name is already there, so the file was left alone");
        key = await toCopy(lib, f, pa.sr || 44100, /^(pcm|flac|alac)/.test(pa.codec) ? pa.bits || 16 : 16, target, { moving: true }); at = key; aiff = { ok: true };
        logAction("f:" + key, "convert", { to: target.toUpperCase() });
      } catch (e: any) { aiff = { ok: false, item: errItem(name, e) }; }
    }
  }
  const sum = await audioMd5(at).catch(() => "");   // so Undo knows the file by its audio, whatever its tags are then
  // the history line: what the records were, so Undo can take the file back out
  const pairs: [string, string][] = [["found", "x:" + at], ["dl_origin", at]];
  if (tid) pairs.push(...trackPairs(tid));
  // the file the row used was pinned to the old upload: Undo brings that pin back with the file
  if (lent !== undefined) pairs.push(["assigned", lent], ["by_hand", lent]);
  for (const a of Object.keys(STATE.assigned)) if (STATE.assigned[a] === key) pairs.push(["assigned", a], ["by_hand", a]);
  // the other files listed for the track are its spares from now on; Undo takes the marks back too
  const mine = inboxKey(askedDownload({ file: name, zip, entry: entry?.name }));
  const spares = tid && sameDir(LAST_INBOX.dir, inboxDir())
    ? (LAST_INBOX.byTrack.get(tid) || []).filter((k) => k !== mine) : [];
  for (const k of [mine, ...spares]) pairs.push(["inbox_marks", k]);
  const snap = snapOf(pairs);
  snap.push(["dl_origin", src, origin]);
  for (const k of spares) {
    const bar = k.indexOf(ZIP_SEP), size = inboxSize(inboxDir(), bar < 0 ? { name: k } : { name: k.slice(bar + 1), zip: k.slice(0, bar) });
    if (size < 0) continue;
    const cur = STATE.inbox_marks?.[k];
    (STATE.inbox_marks || (STATE.inbox_marks = {}))[k] = { ...(cur?.size === size ? cur : {}), size, at: Date.now(), spare: tid };
  }
  // converted on the way in: the backup of what came ("": originals are not kept), else null
  const wav = at === dst ? null
    : Object.entries(STATE.conversions || {}).filter(([, c]) => c.from === dst && c.to === at).sort((a, b) => b[1].at - a[1].at)[0]?.[0] || "";
  const undo: any = { type: "move", lib: lib.id, at, src, zip: !!zip, ...(entry ? { entry: entry.name } : {}), wav, origin, kept, snap, stamp: fileStamp(at), sum };
  const ref = logAction(tid ? "t:" + tid : "f:" + key, "move", { file: path.basename(at), ...(zip ? { zip } : {}) }, undo);
  for (const a of Object.keys(STATE.assigned)) if (STATE.assigned[a] === key) { delete STATE.assigned[a]; delete STATE.by_hand[a]; }
  delete STATE.found["x:" + at];
  // with the whole collection open, a Free DL is remembered as the track it was downloaded for (of a zip:
  // when it holds that one file)
  // a record from 3.x has no `of`: the track is looked up in the playlists, the Likes and the playing track,
  // and when it is nowhere the record stays with the file (below) so the found record can still be made
  const single = collectionScope() && !!origin && (!zip || listEntries(src).filter(zipEntryAudio).length === 1);
  const dlFor = single && origin
    ? origin.of || [...STATE.libraries.flatMap((l) => l.playlist?.tracks || []), ...(likesSnap?.tracks || []), ...(playingTrack ? [playingTrack] : [])]
        .filter((t) => t.id === origin.track).map(trackFacts)[0] : undefined;
  if (tid) {
    STATE.assigned[tid] = key;   // pinned to the track, but not "by hand": the download is the file for it
    delete STATE.by_hand[tid];
    delete STATE.overrides[tid];
    delete STATE.na[tid];
    // the track's own Free DL: the record follows the file into the collection (dl_origin keyed by
    // its collection path), so the matcher still knows it is that track's file if the pin goes
    if (fromDl && origin) (STATE.dl_origin || (STATE.dl_origin = {}))[at] = origin;
  } else if (found && found.url) {   // not in the playlist yet: Not in playlist shows it as found, one Add away
    STATE.found["x:" + at] = { id: String(found.id), url: String(found.url), title: String(found.title || ""),
                               user: String(found.user || ""), dur: Number(found.dur) || 0 };
  } else if (dlFor) STATE.found["x:" + at] = { ...dlFor };
  else if (single && origin) (STATE.dl_origin || (STATE.dl_origin = {}))[at] = origin;
  // a row rekordbox gets at `at` from now on is this file's, not the one's it replaced: Undo takes it along
  if (RB_HOOK) try { if (RB_HOOK(at, zip ? undefined : src, kept?.[0] === at) && kept && !zip) undo.rb_own = true; } catch { /* never the move's problem */ }
  saveState();
  return { key, path: at, track_id: tid ? idOut(tid) : null, ref, replaced: !!kept, ...(aiff ? { aiff } : {}) };
}

/** Search SoundCloud for a download that matches nothing in the playlist:
 *  {file, zip?, q?} → {q, candidates}, scored like Not in playlist's Find. */
export async function inboxFind(data: any): Promise<any> {
  const lib = workLib();
  const asked = askedDownload(data), { name, zip } = asked;
  const f = (await scanInbox(inboxDir())).files.find((x) => isDownload(x, asked));
  if (!f) throw appError("download_gone", `${name}: no longer in the downloads folder`, { name });
  const q = String(data.q || "").trim() || extraQuery(f);
  const candidates: any[] = await searchCandidates(lib, f, q);
  // a candidate of the playlist whose track has a file: which file a move for it would replace
  if (candidates.some((c) => c.in_playlist)) {
    const rows = new Map<TrackId, any>((await buildView(lib)).tracks.map((r: any) => [r.id, r]));
    const origin = dlOriginAt(STATE.dl_origin || {}, path.join(inboxDir(), zip || name));
    const { heir } = standIns(lib.playlist?.tracks || []);
    for (const c of candidates) {
      const fromDl = !!origin && String(heir.get(origin.track) ?? origin.track) === String(c.id);
      const cur = replacedBy(rows.get(c.id), fromDl);
      if (cur) { c.cur_file = collDisplay(libPath(lib, cur)); c.cur_key = cur; c.cur_stamp = exactStamp(libPath(lib, cur)); }
    }
  }
  return { q, candidates };
}

export async function inboxMoveAll(): Promise<any> {
  const scan = await inboxView();
  let done = scan.moved.length;   // auto-move may have handled some already
  const errors: string[] = [...scan.move_errors], error_items: ErrorItem[] = [...scan.move_error_items];
  const aiff_kept: ErrorItem[] = [...scan.aiff_kept];
  const undo: HistRef[] = [...scan.moved_undo];
  const run = newRun("move");
  for (const it of scan.items) {
    if (!(it.exact && it.best && it.action === "move")) continue;   // the others wait for the user
    try {
      const r = await inboxMoveOne({ file: it.name, id: it.id, zip: it.zip, entry: it.entry, zip_stamp: it.zip_stamp }, run); done++;
      undo.push(r.ref);
      if (r.aiff && !r.aiff.ok) aiff_kept.push(r.aiff.item!);
    } catch (e: any) { errors.push(withName(it.name, e.message)); error_items.push(errItem(it.name, e)); }
  }
  const view = await buildView();
  view.inbox_report = { done, errors, error_items, aiff_kept, undo };
  return view;
}

/** The files the page lists, moved in one request: {items: [{file, zip?, id?, replace?}], dest?}. Each goes like a
 *  single move; one that can't stays where it is and the others go on. */
export function inboxMoveMany(data: any, run = newRun("move")): Promise<any> {
  const items: any[] = Array.isArray(data.items) ? data.items.filter((x: any) => x && typeof x === "object" && x.file) : [];
  if (!items.length) throw appError("no_file", "no file given");
  resolveMoveDest(workLib(), data.dest);   // a folder that can't take them is said once, before the first file
  return historyRun(async () => {
    let done = 0, replaced = 0;
    const moved: string[] = [], errors: string[] = [], error_items: any[] = [], aiff_kept: ErrorItem[] = [], undo: HistRef[] = [];
    fileRunTotal(run, items.length);
    for (const x of items) {
      const name = path.basename(String(x.file));
      await new Promise<void>((next) => setImmediate(next));   // the count is polled while the run goes
      try {
        const r = await inboxMoveOne({ ...x, file: name, dest: data.dest }, run);
        done++; moved.push(name); undo.push(r.ref);
        if (r.replaced) replaced++;
        if (r.aiff && !r.aiff.ok) aiff_kept.push(r.aiff.item!);
      } catch (e: any) {
        errors.push(withName(name, e.message));
        error_items.push({ ...errItem(name, e), file: name, zip: x.zip || null, ...(x.entry ? { entry: x.entry } : {}) });
      }
      fileRunStep(run);
    }
    saveState();
    const view = await buildView();
    view.inbox_report = { done, replaced, moved, errors, error_items, aiff_kept, undo, run };
    return view;
  });
}

/** "<file>: <message>", unless the message names the file already */
const withName = (name: string, msg: string) => String(msg).startsWith(name + ":") ? String(msg) : `${name}: ${msg}`;

/** "Mark all as seen": the open playlist's New list starts from now. The answer says what the mark was before
 *  (`seen_was`), and `{ undo: seen_was }` puts it back while nothing has marked the list since; otherwise the view
 *  answers `unchanged`. No history line: this is a mark, not a change of a track */
export async function markSeen(data?: any): Promise<any> {
  const undo = data?.undo;
  if (undo) {
    const { was, mark } = undo;
    if (!Number.isFinite(was) || was < 0 || !(was < mark)) throw appError("bad_request", "the mark to go back to must be a time before the one set");
    const lib = STATE.libraries.find((l) => l.id === undo.lib);
    const same = !lib || lib.seen_mark !== mark;
    if (!same) { lib!.seen_mark = was; saveState(); }
    const view = await buildView();
    if (same) view.unchanged = true;
    return view;
  }
  const lib = requireLib(), was = lib.seen_mark || 0;
  lib.seen_mark = Date.now();
  saveState();
  const view = await buildView();
  view.seen_was = { lib: lib.id, was, mark: lib.seen_mark };
  return view;
}

/** Set artist / title by hand (empty both = back to the derived ones). With `confirm`,
 *  artist and title are the derived name the user kept as it is in Check names: stored
 *  as a confirmation, not a hand edit, so the row loses its flag but keeps following
 *  the derivation (and is flagged again if that ever changes). */
export async function setEdit(data: any): Promise<any> {
  // a track's row is the open playlist's; with the whole collection open, that of the playlist the page shows it
  // from (`data.lib`), else of one that has it
  const has = (l: Library) => (l.playlist?.tracks || []).some((t) => String(t.id) === String(data.id));
  const lib = activeLib() || (!data.file && (STATE.libraries.find((l) => l.id === data.lib) || STATE.libraries.find(has))) || looseLib();
  const key = data.file ? "x:" + libPath(lib, String(data.file)) : reqTrackId(data.id);
  const a = (data.artist || "").trim(), ti = (data.title || "").trim();
  // a file's row is one of the files in no playlist, which only the view without an argument has; a track's
  // row is the active playlist's, or the one of the playlist the page shows it from (`data.lib`, Collection)
  const rowOf = (v: any) => data.file ? (v.loose || []).find((x: any) => x.name === String(data.file)) : (v.tracks || []).find((x: any) => String(x.id) === key);
  if (!data.confirm && (a || ti)) {
    // the name on screen saved as it is: nothing changes, and no hand edit that only repeats it
    const v = await buildView();
    const other = data.file ? undefined : STATE.libraries.find((l) => l.id === data.lib && l !== lib);
    const r = rowOf(other ? await buildView(other) : !data.file && collectionScope() && lib.playlist ? await buildView(lib) : v);
    if (r && (r.artist || "") === a && (r.title || "") === ti) return { ...v, unchanged: true };
  }
  const ref = logSnap(data.file ? "f:" + String(data.file) : "t:" + key,
    data.confirm ? "name_ok" : a || ti ? "name" : "name_reset", a || ti ? { artist: a, title: ti } : {}, snapOf([["edits", key]]));
  if (data.confirm) {
    // confirms the name DJ HQ reads now, not the posted one; a hand edit stays as it is
    const tracks = lib.playlist ? lib.playlist.tracks : [];
    const f = data.file ? (await scanCollection()).find((x) => x.name === String(data.file)) : undefined;
    const n = data.file ? extraName(f || ({ base: path.basename(key.slice(2)) } as LocalFile))
      : tracks.some((t) => String(t.id) === key) ? libraryNames(tracks).get(key) : undefined;
    if (n && !handEdit(STATE.edits[key])) {
      // the different name the file has right now was on screen: kept over it, it stops asking
      const r = rowOf(await buildView(!data.file && collectionScope() && lib.playlist ? lib : undefined));
      STATE.edits[key] = { artist: "", title: "", ok: nameSig(n.artist, n.title),
                           ...(r?.file_artist !== undefined ? { file: nameSig(r.file_artist, r.file_title) } : {}) };
    }
  } else if (a || ti) STATE.edits[key] = { artist: a, title: ti };
  else delete STATE.edits[key];
  saveState();
  return answerWith(ref);
}

/** the auto-matcher's pieces for scripts/test-match.js (and Find all's cap for scripts/test-find.js): pure functions over the state that is
 *  loaded (they only read STATE.edits), nothing is scanned or written */
export const matchInternals = { FIND_ALL, matchFiles, trackMatchNames, MATCH_DOUBT, MATCH_CACHE, extraName, HISTORY, writeTags, READING, readUnheld, isHeld, soundsAlike, soundRead };
