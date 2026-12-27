/** Music files in a cloud drive, the pure parts (plan §11, phases 5a / 6a): no file system, no
 *  core, so every rule runs in tests on any OS.
 *
 *  - statAvailability: is a file on this disk or only in the cloud, from a stat DJ HQ made anyway
 *    (the same rule as syncdir.fileAvailability, without another call): a scan never reads a file
 *    that is only in the cloud, since reading it makes the cloud client download it.
 *  - The moves journal (shared/moves.json, written by the sync engine): the computer that renames
 *    or moves music files says so as path-key pairs; appendMoves keeps it short.
 *  - remapRecords: what another computer's moves mean here: everything DJ HQ keeps about a file by
 *    its path (pins, "This is it", "Not this file", found, names, "Not on SoundCloud", Free DL
 *    records, cues, beat grids, the probe cache, the file's history) follows it to the new path.
 *  - Conflict copies: the names cloud clients give a second version of a file both computers
 *    changed ("X (Jan's conflicted copy).mp3", "X.sync-conflict-….mp3", "X 2.mp3" …). */
import type { Provider } from "./cloudroots";
import { remapSets, Sets } from "./sets";

// ---------------- availability ----------------

export type FileAvail = "local" | "online_only" | "unknown";
/** as syncdir.MIN_PLACEHOLDER_BYTES: smaller files can live in the file system's own records */
export const PLACEHOLDER_MIN = 4096;

/** A file's availability from its stat alone: a size with no blocks on disk is a cloud
 *  placeholder (macOS File Provider "dataless" files, Windows Files On-Demand), files under 4 KB
 *  excepted. Without a block count (a file system that has none) it can't be told: "unknown". */
export function statAvailability(st: { size: number; blocks?: number | null }): FileAvail {
  if (!st || !(st.size > 0)) return "local";
  if (typeof st.blocks !== "number" || !Number.isFinite(st.blocks)) return "unknown";
  return st.blocks === 0 && st.size >= PLACEHOLDER_MIN ? "online_only" : "local";
}

/** The file a cloud placeholder of a folder listing stands for: an iCloud stub ".X.mp3.icloud"
 *  (macOS) or a Nextcloud / ownCloud virtual file "X.mp3.nextcloud" / "X.mp3.owncloud"; else null. */
export function placeholderTarget(name: string, o: { icloud?: boolean } = {}): string | null {
  if (o.icloud !== false) {
    const m = /^\.(.+)\.icloud$/i.exec(name);
    if (m && m[1] && !m[1].startsWith(".")) return m[1];
  }
  const n = /^(.+)\.(nextcloud|owncloud)$/i.exec(name);
  return n && n[1] && !n[1].startsWith(".") ? n[1] : null;
}

// ---------------- the moves journal ----------------

export type MoveKind = "rename" | "move" | "convert";
/** One move in shared/moves.json: path keys ("@<root uid>/<rel>", syncdocs.pathKey) of the file
 *  before and after, what it was, when (ms), which computer (machine id), and the file's size
 *  after it (the receiving computer applies the move once its file there has that size). */
export interface MoveEntry { from: string; to: string; kind: MoveKind; at: number; machine: string; size?: number; }

export const MOVES_MAX = 500;
export const MOVES_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const KINDS: MoveKind[] = ["rename", "move", "convert"];

/** an entry as read from the cloud folder (nothing there is trusted), else null */
export function cleanMove(e: any): MoveEntry | null {
  if (!e || typeof e !== "object") return null;
  const ok = (k: unknown) => typeof k === "string" && /^@[0-9a-f]{16}\/./.test(k) && k.length <= 4200;
  if (!ok(e.from) || !ok(e.to) || e.from === e.to || !KINDS.includes(e.kind)) return null;
  if (typeof e.at !== "number" || !Number.isFinite(e.at) || typeof e.machine !== "string" || e.machine.length > 64) return null;
  const size = typeof e.size === "number" && Number.isFinite(e.size) && e.size >= 0 ? e.size : undefined;
  return { from: e.from, to: e.to, kind: e.kind, at: e.at, machine: e.machine, ...(size !== undefined ? { size } : {}) };
}

/** The journal with `add` appended: oldest first, entries older than maxAgeMs and beyond the
 *  newest `max` dropped, an entry given twice (same machine, time, from, to) kept once. */
export function appendMoves(list: unknown, add: MoveEntry[], o: { now?: number; max?: number; maxAgeMs?: number } = {}): MoveEntry[] {
  const now = o.now ?? Date.now(), max = o.max ?? MOVES_MAX, age = o.maxAgeMs ?? MOVES_MAX_AGE_MS;
  const all = [...(Array.isArray(list) ? list : []), ...add].map(cleanMove).filter((e): e is MoveEntry => !!e && now - e.at <= age);
  const seen = new Set<string>();
  const out = all.filter((e) => { const id = moveId(e); if (seen.has(id)) return false; seen.add(id); return true; });
  out.sort((a, b) => a.at - b.at);
  return out.slice(Math.max(0, out.length - max));
}
export const moveId = (e: MoveEntry) => `${e.machine}|${e.at}|${e.from}|${e.to}`;

// ---------------- records follow the files ----------------

/** a move between two absolute paths on this computer; `id`: the caller's name for it (a
 *  collapsed pair lists the ids it was made of in `members`) */
export interface RemapPair { from: string; to: string; kind?: MoveKind; size?: number; id?: string; members?: string[]; }

/** The parts of the state (AppState) that name a file by its absolute path. */
export interface RemapState {
  assigned?: Record<string, string>;
  match_ok?: Record<string, string>;
  rejected?: Record<string, string[]>;
  found?: Record<string, unknown>;
  edits?: Record<string, unknown>;
  no_sc?: Record<string, unknown>;
  dl_origin?: Record<string, unknown>;
  dur_cache?: Record<string, unknown>;
  history?: Record<string, { at: number }[]>;
  cues?: Record<string, unknown>;
  grids?: Record<string, unknown>;
  phrase_bar?: Record<string, unknown>;
  phrase_len?: Record<string, unknown>;
  cue_base?: Record<string, unknown>;
  cue_prev?: Record<string, unknown>;
  phr_draft?: Record<string, unknown>;
  rb_wait?: Record<string, unknown>;
  sets?: Sets;
  [k: string]: unknown;
}

/** A row of moves as one: a chain (x→y, y→z) becomes x→z (and y→z), so it is applied in one
 *  step whatever this computer has synced of it yet; a file moved away and back drops out. The
 *  first move of a path wins: a later move from the same path is a new file there, which has no
 *  records yet. A pair is a "convert" when any link of its chain was one. */
export function collapsePairs(pairs: RemapPair[]): RemapPair[] {
  const dest = new Map<string, RemapPair>();
  pairs.forEach((p, i) => {
    if (!p || typeof p.from !== "string" || typeof p.to !== "string" || !p.from || !p.to || p.from === p.to) return;
    const id = p.id ?? String(i);
    for (const [k, q] of dest)
      if (q.to === p.from)
        dest.set(k, { from: k, to: p.to, kind: q.kind === "convert" || p.kind === "convert" ? "convert" : p.kind || q.kind,
                      ...(p.size !== undefined ? { size: p.size } : {}), members: [...(q.members || []), id] });
    if (!dest.has(p.from)) {
      const { id: _id, members: _m, ...rest } = p;
      dest.set(p.from, { ...rest, members: [id] });
    }
  });
  return [...dest.values()].filter((p) => p.from !== p.to);
}

/** The Undo of a move out of the downloads folder follows a file that got another name: where it is (`at`), and,
 *  when the file it replaced had that very name, where that one goes back (`kept[0]`) */
export function followUndos(history: Record<string, { at?: number; undo?: any }[]>, to: ReadonlyMap<string, string>): boolean {
  let changed = false;
  for (const list of Object.values(history)) for (const { undo: u } of list) {
    const now = u?.type === "move" ? to.get(u.at) : undefined;
    if (now === undefined) continue;
    if (Array.isArray(u.kept) && u.kept[0] === u.at) u.kept = [now, u.kept[1]];
    u.at = now;
    changed = true;
  }
  return changed;
}

/** Apply moves to the records of `st` (in place). `ready(pair)`: the file is at its new place on
 *  this computer now (the cloud client has synced it); a pair that isn't is `deferred`, to be
 *  tried again later. Moves happen at once, as a set (a swap of two names works). A record the
 *  new path has already is kept (the one moved there is dropped), except the history, which is
 *  merged (newest `historyMax` lines). A converted file is another file: its probe cache goes. */
export function remapRecords(st: RemapState, pairs: RemapPair[], o: { ready?: (p: RemapPair) => boolean; historyMax?: number } = {}):
  { applied: RemapPair[]; deferred: RemapPair[]; changed: boolean } {
  const applied: RemapPair[] = [], deferred: RemapPair[] = [];
  for (const p of collapsePairs(pairs)) (!o.ready || o.ready(p) ? applied : deferred).push(p);
  let changed = false;
  if (!applied.length) return { applied, deferred, changed };
  const to = new Map(applied.map((p) => [p.from, p.to]));
  const converted = new Set(applied.filter((p) => p.kind === "convert").map((p) => p.from));
  // values that name a file: pins, "This is it", "Not this file"
  for (const m of [st.assigned, st.match_ok]) {
    if (!m || typeof m !== "object") continue;
    for (const [k, v] of Object.entries(m)) {
      const n = typeof v === "string" ? to.get(v) : undefined;
      if (n !== undefined) { m[k] = n; changed = true; }
    }
  }
  if (st.rejected && typeof st.rejected === "object")
    for (const [k, list] of Object.entries(st.rejected))
      if (Array.isArray(list) && list.some((f) => to.has(f))) { st.rejected[k] = [...new Set(list.map((f) => to.get(f) ?? f))]; changed = true; }
  // records keyed by the file ("x:" + path, or the path itself): all taken out first, then put back
  const keyed = (m: Record<string, unknown> | undefined, prefix: string, drop?: Set<string>) => {
    if (!m || typeof m !== "object") return;
    const back: [string, unknown][] = [];
    for (const [from, dest] of to) {
      const k = prefix + from;
      if (!(k in m)) continue;
      if (!drop?.has(from)) back.push([prefix + dest, m[k]]);
      delete m[k];
      changed = true;
    }
    for (const [k, v] of back) if (!(k in m)) m[k] = v;
  };
  keyed(st.found, "x:"); keyed(st.edits, "x:"); keyed(st.no_sc, "x:");
  keyed(st.dl_origin, ""); keyed(st.cues, ""); keyed(st.grids, ""); keyed(st.phrase_bar, ""); keyed(st.phrase_len, "");
  keyed(st.cue_base, ""); keyed(st.cue_prev, ""); keyed(st.phr_draft, ""); keyed(st.rb_wait, "");
  keyed(st.dur_cache, "", converted);
  if (st.sets && typeof st.sets === "object" && remapSets(st.sets, to)) changed = true;
  if (st.history && typeof st.history === "object") {
    const h = st.history, back: [string, { at: number }[]][] = [];
    if (followUndos(h, to)) changed = true;
    for (const [from, dest] of to) {
      const k = "f:" + from;
      if (!Array.isArray(h[k])) continue;
      back.push(["f:" + dest, h[k]]);
      delete h[k];
      changed = true;
    }
    for (const [k, list] of back)
      h[k] = [...(Array.isArray(h[k]) ? h[k] : []), ...list].sort((a, b) => a.at - b.at).slice(-(o.historyMax ?? 10));
  }
  return { applied, deferred, changed };
}

// ---------------- conflict copies ----------------

/** How a cloud client named a second version of a file. The first four say "conflict" in the
 *  name: always a conflict copy. The others are a common way to name any copy, so they count
 *  only next to the original, in a folder of the cloud drive that names its copies so. */
export type ConflictPattern = "conflicted_copy" | "sync_conflict" | "owncloud" | "gdrive_conflict"
  | "machine_suffix" | "number_suffix" | "numbered";
export interface ConflictCopy {
  /** the copy's name, and the original's (same folder) */
  name: string; original: string;
  pattern: ConflictPattern;
  /** whose copy it is, when the name says: a computer or user name, a Syncthing device id */
  machine_hint: string | null;
  /** the original is in the folder too */
  original_there: boolean;
}

const splitExt = (name: string): [string, string] => {
  const m = /^(.+?)(\.[A-Za-z0-9]{1,5})$/.exec(name);
  return m ? [m[1], m[2]] : [name, ""];
};
/** the names that copies with a number get, by provider: iCloud and OneDrive on a Mac "X 2",
 *  Google Drive (and Insync, which syncs it) and Box "X (1)". Not Dropbox (it says "conflicted
 *  copy") nor an unknown drive: a browser names a second download "X (1)" too. */
const NUMBER_SUFFIX: Provider[] = ["icloud", "onedrive"];
const NUMBERED: Provider[] = ["gdrive", "gdrive-shared", "box", "insync"];

/** The sure readings of a name (a conflict word in it), else null. */
function sureConflict(stem: string): { original: string; pattern: ConflictPattern; hint: string | null } | null {
  // Dropbox "(Jan's conflicted copy 2024-05-01)", Nextcloud "(conflicted copy 2024-05-01 101500)",
  // Dropbox's "(Case Conflict)" / "(Selective Sync Conflict)"; never "(Conflict Remix)"
  let m = /^(.+?)\s*\(([^()]+)\)$/.exec(stem);
  if (m && m[1].trim() && (/\bconflicted copy\b/i.test(m[2]) || /^(case|selective sync) conflict$/i.test(m[2].trim()))) {
    const who = /^(.+?)['’]s conflicted copy/i.exec(m[2].trim());
    return { original: m[1].trim(), pattern: "conflicted_copy", hint: who ? who[1].trim() : null };
  }
  m = /^(.+)\.sync-conflict-\d{8}-\d{6}(?:-([A-Z0-9]{7}))?$/.exec(stem);
  if (m) return { original: m[1], pattern: "sync_conflict", hint: m[2] || null };
  m = /^(.+)_conflict-\d{8}-\d{6}$/.exec(stem);
  if (m) return { original: m[1], pattern: "owncloud", hint: null };
  m = /^\[conflict\]\s*(.+)$/i.exec(stem);
  if (m) return { original: m[1], pattern: "gdrive_conflict", hint: null };
  return null;
}

/** A Windows computer's name as OneDrive appends it to a copy ("X-DESKTOP-AB12CD3"): capitals
 *  and digits (hyphens inside), 15 at most, with a digit and a letter. */
const pcName = (s: string) => /^[A-Z0-9][A-Z0-9-]{1,14}$/.test(s) && /\d/.test(s) && /[A-Z]/.test(s);

/** The conflict copies among the files of one folder (`names`: file names, any case). Only audio
 *  files are given; the original must have the copy's extension. `provider`: the cloud drive the
 *  folder is in (null: none, only the sure patterns count); `machines`: names of the user's
 *  computers (DJ HQ's machine names), for copies named after one. `caseless`: names that differ
 *  only in case are one file (macOS, Windows). */
export function findConflictCopies(names: string[], o: { provider?: Provider | null; machines?: string[]; caseless?: boolean } = {}): ConflictCopy[] {
  const fold = (s: string) => (o.caseless === false ? s : s.toLowerCase()).normalize("NFC");
  const have = new Map<string, string>();
  for (const n of names) have.set(fold(n), n);
  const out: ConflictCopy[] = [];
  const machines = o.machines || [];
  for (const name of names) {
    const [stem, ext] = splitExt(name);
    if (!ext) continue;
    const there = (orig: string) => have.get(fold(orig + ext)) || null;
    const sure = sureConflict(stem);
    if (sure) {
      const orig = there(sure.original);
      if (orig === name) continue;
      out.push({ name, original: orig || sure.original + ext, pattern: sure.pattern, machine_hint: sure.hint, original_there: !!orig });
      continue;
    }
    if (!o.provider) continue;
    // the common copy names: only beside the original, in a drive that names its copies so
    let hit: ConflictCopy | null = null;
    // "X-COMPUTER" or "X-COMPUTER-2" (OneDrive): every hyphen from the right is a place to cut,
    // in the name as it is and without a trailing counter; one of the user's computers first
    // (any drive), then (OneDrive) any Windows computer name, the longest
    if (o.provider === "onedrive" || machines.length) {
      const variants = [stem, ...(/-\d{1,3}$/.test(stem) ? [stem.replace(/-\d{1,3}$/, "")] : [])];
      const known = (s: string) => machines.some((m) => m && m.toLowerCase() === s.toLowerCase());
      const cut = (ok: (suffix: string) => boolean): ConflictCopy | null => {
        for (const bare of variants)
          for (let i = bare.lastIndexOf("-"); i > 0; i = bare.lastIndexOf("-", i - 1)) {
            const suffix = bare.slice(i + 1), orig = there(bare.slice(0, i));
            if (orig && orig !== name && ok(suffix)) return { name, original: orig, pattern: "machine_suffix", machine_hint: suffix, original_there: true };
          }
        return null;
      };
      hit = cut(known) || (o.provider === "onedrive" ? cut(pcName) : null);
    }
    if (!hit && NUMBER_SUFFIX.includes(o.provider)) {
      const m = /^(.+) ([2-9]|[1-9]\d{1,2})$/.exec(stem);
      const orig = m ? there(m[1]) : null;
      if (orig && orig !== name) hit = { name, original: orig, pattern: "number_suffix", machine_hint: null, original_there: true };
    }
    if (!hit && NUMBERED.includes(o.provider)) {
      const m = /^(.+?) ?\(([1-9]\d{0,2})\)$/.exec(stem);
      const orig = m ? there(m[1]) : null;
      if (orig && orig !== name) hit = { name, original: orig, pattern: "numbered", machine_hint: null, original_there: true };
    }
    if (hit) out.push(hit);
  }
  return out;
}
