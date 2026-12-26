/** The cloud-folder sync, start to end: the orchestrator over the core (syncdir / syncdocs /
 *  syncmerge / cloudroots, docs/arch/sync/core.md) and the /api/sync/* routes' work
 *  (docs/arch/sync/api.md).
 *
 *  One round (runRound), never two at once:
 *    A. read (async, time-limited, outside the request queue): the folder's state and manifest,
 *       the listing, every document in this computer's scope, the machine documents, the
 *       conflict copies a cloud client made;
 *    B. merge and apply (one synchronous block inside the server's queue, so no request ever
 *       sees half of it and no file operation runs meanwhile): the moves journal first (the
 *       music side, setMusicHooks, makes the records follow other computers' moves before the
 *       state is copied and files.json merged); then per document in docIds order,
 *       three-way merge with the base this computer kept (picked by the document's lineage:
 *       envelope `parents`, so a write two computers made at once is never lost), apply what
 *       changed into a copy of the state, then one core.replaceState (after a before-sync
 *       backup) and one preferences patch. Deferred while a tag run or a blocked
 *       store is on;
 *    C. write (async): every document that has something new, atomically and read back (one that
 *       would put a share-link secret of this computer there only once own-links.json says so,
 *       noteAhead); the
 *       base, carry and history of a document are kept only after its write checked out; the
 *       conflict copies that merged clean go to <data dir>/sync-conflicts/ (and, sharing off, those
 *       of a playlist that is nowhere any more with a link this computer shared, takeOutCopies);
 *       this computer's machine document (presence).
 *  Triggers: start, a save (debounced 5 s, at most 60 s), "Sync now", the window's focus, a
 *  stat poll of the folder (45 s) and fs.watch as a hint; a bounded flush when the app quits.
 *
 *  Never: a document that isn't here yet (missing, still downloading, cut off) read as deleted;
 *  a folder whose manifest went missing set up again; a conflict settled without the user
 *  (except the kinds syncdocs.autoResolve settles); djhq.db or a path of another computer
 *  written to the shared documents.
 *
 *  Kept per computer: <data dir>/sync-base/ (config.json, one file per document with its base,
 *  lineage and carry, aliases.json, moves.json, own-links.json: the share-link secrets this
 *  computer published (and those it took back), per profile, kept when sync is switched off; joined.json: the playlists it
 *  joined lately, to undo a join that another computer's late link change shows was wrong) and
 *  <data dir>/sync-conflicts/
 *  (queue.json, the conflict copies taken out of the folder). */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as crypto from "crypto";
import * as core from "./core";
import type { AppState } from "./core";
import * as store from "./store";
import * as notices from "./notices";
import * as D from "./syncdir";
import * as S from "./syncdocs";
import * as C from "./cloudroots";
import { canonical, sigOf, pathOf } from "./syncmerge";
import type { Conflict, Flat, FlatKey, Resolution } from "./syncmerge";
import { isUid, isMachineId } from "./uid";
import { syncsLibrary } from "./trackid";
import * as addonStore from "./syncaddon";
import * as L from "./synclock";

// ---------------- knobs ----------------

/** a packaged app never reads the test knobs below (DJHQ_SYNC_*, DJHQ_CLOUD_ROOTS) */
let PACKAGED = __dirname.includes("app.asar");
const knob = (name: string, dflt: number): number => {
  if (PACKAGED) return dflt;
  const v = Number(process.env[name]);
  return process.env[name] !== undefined && Number.isFinite(v) && v >= 0 ? v : dflt;
};
let DEBOUNCE_MS = 5000, MAX_WAIT_MS = 60000, POLL_MS = 45000, IO_TIMEOUT_MS = 10000, GRACE_MS = 15 * 60000,
  COPY_GRACE_MS = 60 * 60000, BACKUP_EVERY_MS = 6 * 3600000, LIST_TTL_MS = 30000, WATCH_MS = 1500;
function readKnobs(): void {
  DEBOUNCE_MS = knob("DJHQ_SYNC_DEBOUNCE_MS", 5000);
  MAX_WAIT_MS = knob("DJHQ_SYNC_MAX_WAIT_MS", 60000);
  POLL_MS = knob("DJHQ_SYNC_POLL_MS", 45000);
  IO_TIMEOUT_MS = knob("DJHQ_SYNC_TIMEOUT_MS", 10000);
  GRACE_MS = knob("DJHQ_SYNC_GRACE_MS", 15 * 60000);
  COPY_GRACE_MS = knob("DJHQ_SYNC_COPY_GRACE_MS", 60 * 60000);
  BACKUP_EVERY_MS = knob("DJHQ_SYNC_BACKUP_EVERY_MS", 6 * 3600000);
  LIST_TTL_MS = knob("DJHQ_SYNC_LIST_TTL_MS", 30000);
  WATCH_MS = knob("DJHQ_SYNC_WATCH_MS", 1500);
}
const BACKUP_KEEP = 5;
/** versions per document whose base is kept (the lineage a later version may name): a round that
 *  writes keeps two (the folder's version it merged and its own), so MAX_PARENTS rounds of writes
 *  apart still find their common version; the versions other computers say they synced last
 *  (MachineData.synced) and the newest one another computer wrote are kept on top of these */
const HIST_MAX = 2 * D.MAX_PARENTS;
/** at most this many of those (other computers' last synced versions) in a write's parents */
const ANCHORS_MAX = 4;
/** how long a join is remembered, for another computer's link change that comes after it */
const JOIN_KEEP_MS = 30 * 24 * 3600000;
const APP_VERSION: string = (() => { try { return require("../package.json").version || "0"; } catch { return "0"; } })();
const PLATFORM = process.platform;

// ---------------- types ----------------

export type SyncStateName = "off" | "synced" | "syncing" | "waiting_drive" | "not_downloaded" | "paused_update" | "read_only" | "conflicts" | "error";
export interface Scope { settings: boolean; playlists: boolean; files: boolean; }
type Links = "unset" | "accepted" | "declined";
type Bulk = "keep_local" | "keep_remote" | "ask";
interface Config {
  v: 1;
  enabled: boolean;
  /** the sync folder ("…/DJ HQ Sync") */
  dir: string;
  profile_id: string;
  scope: Scope;
  private_links: Links;
  /** a round went through once with this profile: a missing manifest is never set up again */
  synced_before: boolean;
  machine_id: string;
  /** the user's one answer for the first merge after joining (documents without a base) */
  bulk: Bulk | null;
  /** this computer set the folder up ("created") or joined it: a document it never synced that
   *  is missing is new for the first, not downloaded yet for the second (until shown otherwise) */
  origin?: "created" | "joined";
  enabled_at: string;
  last_sync: string | null;
  last_backup: number;
}
/** a base kept as its difference from the next newer one: flat records set, and gone */
interface Patch { s: Record<FlatKey, unknown>; d: FlatKey[]; }
interface HistEntry {
  vid: string;
  /** the version's writer (machine id) */
  w?: string;
  /** hist[0]: the base itself; an older entry: its patch from the next newer one's base */
  base?: Record<string, unknown>;
  patch?: Patch;
}
/** what this computer keeps per document */
interface DocMem {
  /** newest first: each entry is the base that goes with one version of the folder (by
   *  syncdir.versionId), for a later version that names it (lineageBase); a version that names
   *  none of them is merged two-way (never against this computer's own last write) */
  hist: HistEntry[];
  carry: [FlatKey, string][];
  /** missing or unreadable since (ms): "not here yet" for GRACE_MS, then the base stands in */
  trouble_since: number | null;
  /** the folder's copy is one this computer wrote because the document didn't come for GRACE_MS
   *  (from its base, or as new): it says nothing of what another computer may have changed, so no
   *  playlist is joined by it. Until another computer wrote the document, or says it synced the
   *  folder's version, or the version from before comes back, or no other computer is in the sync
   *  folder (readRemote) */
  stood_in?: true;
  /** when this computer's value of a record changed, as far as a round saw it: each record it
   *  published or asked about → [a hash of its value, the time (ms) a round first saw that
   *  value; null when it was there before this computer's first merge of the document]. For
   *  `local.at` in the conflicts list; the newest SEEN_MAX are kept. */
  seen?: Record<FlatKey, [string, number | null]>;
}
interface QItem {
  id: string; doc: string; key: FlatKey; path: string[];
  /** "" for the folder's document, else the conflict copy's file */
  src: string;
  base: unknown; local: unknown; remote: unknown; in_base: boolean; in_local: boolean; in_remote: boolean;
  sigs: { local: string; remote: string };
  remote_at: string; remote_writer: string; found_at: string;
  /** when this computer's value changed (ISO), null when the engine doesn't know */
  local_at?: string | null;
}
interface QRes { doc: string; key: FlatKey; src: string; pick: "local" | "remote"; local: string; remote: string; at: string; }
interface Queue { v: 1; items: QItem[]; resolutions: QRes[]; }
/** profile id -> document -> record -> the hashes of values */
type OwnLinks = Map<string, Map<string, Record<FlatKey, string[]>>>;
/** one line of the moves journal (the music side's syncfiles.MoveEntry) */
export type MoveEntry = S.MoveEntry;
interface MovesData { m: Record<string, MoveEntry>; }
/** What the engine gives the music side (syncmusic.setSyncProvider): this module's functions. */
export interface SyncProvider {
  syncFolder(): string | null;
  machineInfo(): { id: string; name: string; platform: string } | null;
  publishMoves(entries: MoveEntry[]): number;
  machineNames(): string[];
  sharedRoots(): string[];
  applyInQueue(fn: (o: { resolve?: (key: string) => string | null }) => void): Promise<boolean>;
}
/** The music side as the engine uses it (src/syncmusic.ts): wired once at start with
 *  setMusicHooks(syncmusic, syncfiles); every part optional (none: no leases, no moves applied). */
export interface MusicHooks {
  /** told whenever sync goes on or off, to another folder or another machine id */
  setSyncProvider?(p: SyncProvider | null): void;
  /** the live leases (status.locks); never throws */
  locksStatus?(): Promise<unknown[]> | unknown[];
  /** {root uid: files only in the cloud} (status.cloud_only) */
  cloudOnlyCounts?(): Record<string, number>;
  /** other computers' moves: the records here follow, before files.json is merged (idempotent) */
  applyRemoteMoves?(entries: MoveEntry[], o: { resolve?: (key: string) => string | null }): unknown;
  /** sync off: this computer's leases go */
  releaseAll?(): Promise<void> | void;
  /** the moves waiting to be published (300 ms batches) go now */
  flushMoves?(): unknown;
}
/** the journal's rules (src/syncfiles.ts); the engine has the same built in (syncdocs) */
export interface JournalHooks {
  appendMoves?(list: unknown, add: MoveEntry[], o?: { now?: number }): MoveEntry[];
  cleanMove?(e: unknown): MoveEntry | null;
}
export interface InitOptions {
  dataDir: string;
  packaged?: boolean;
  /** the server's request queue: the apply step runs in it */
  enqueue?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** rekordbox on this computer (server.ts: rekordbox.ts): is its library here, and switching
   *  DJ HQ's connection to it on (the join's per-computer things) */
  rekordbox?: { here: () => boolean; set: (on: boolean) => Promise<unknown> };
}

// ---------------- module state ----------------

let DATA = "";
let CFG: Config | null = null;
const MEM = new Map<string, DocMem>();
let QUEUE: Queue = { v: 1, items: [], resolutions: [] };
let ALIASES = new S.Aliases(PLATFORM);
let MOVES: MovesData = { m: {} };
/** The records this computer published with a share-link secret (while the user shared private
 *  links), by profile id and document: the record -> a hash of its value. When the user stops
 *  sharing, or joins again without sharing, these leave the folder. Kept in own-links.json, which
 *  clearMemory leaves alone: switching sync off doesn't take the links out of the folder. */
let OWN: OwnLinks = new Map();
/** The hashes OWN forgot because the document of a playlist no longer held the record as written
 *  here, by profile id and document (a record can have had several): a copy or an old version of the
 *  document may still arrive. Asked only with sharing off and for a playlist that is nowhere
 *  (ownOrWithdrawn). In own-links.json too, as long as OWN's. */
let OWN_GONE: OwnLinks = new Map();
/** OWN isn't in own-links.json yet (a change, or a write that failed: the next round tries again) */
let OWN_CHANGED = false;
/** what an earlier build remembered (docs/*.json) is in OWN only: those files stay as they are until
 *  own-links.json is written */
let OWN_CARRIED = false;
/** new documents a round didn't write because own-links.json couldn't be (noteAhead) */
const HELD = new Set<string>();
/** the joins this computer made lately (syncdocs.unjoinLate), joined.json */
let JOINED: S.JoinRecord[] = [];
let ENQUEUE: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn();
let RB: { here: () => boolean; set: (on: boolean) => Promise<unknown> } | null = null;
let MUSIC: MusicHooks = {};
let JOURNAL: JournalHooks = {};
/** what the music side was told last ([folder, machine id]) */
let PROVIDER_SIG: string | null = null;
/** the whole journal went to the music side once since the start (later rounds: what is new) */
let MOVES_HANDED = false;
let LAST_LOCKS: unknown[] = [];

let STATE_NAME: SyncStateName = "off";
let ERROR: string | null = null;
let DETAIL: string | null = null;
let RUNNING: Promise<void> | null = null;
let AGAIN = false;
let DIRTY_AT = 0;
let LAST_LOCAL_SIG = "";
let LAST_ROUND_AT = 0;
let DATA_GEN = 0;
let DATA_CHANGED_AT: string | null = null;
let MACHINES = new Map<string, { data: S.MachineData; env: D.Envelope }>();
let REMOTE_COLL: Record<string, any> | null = null;
let DORMANT_FILES = 0;
let CLOUD: C.CloudRoot[] = [];
let CLOUD_AT = 0;
let FOLDER_SIG = "";
let MACHINE_WRITTEN = "";
let PRESENCE_DUE = true;
let APPLYING = false;
let RETRIES = 0;
let READ_ONLY = false;
let WAITING_DOCS: string[] = [];
const COPY_SEEN = new Map<string, number>();
const RECENT: { at: string; what: string }[] = [];
let PUSH_TIMER: NodeJS.Timeout | null = null;
let POLL_TIMER: NodeJS.Timeout | null = null;
let PULL_TIMER: NodeJS.Timeout | null = null;
/** the round init asks for shortly after the start (stop() cancels it like the others) */
let START_TIMER: NodeJS.Timeout | null = null;
let WATCHER: fs.FSWatcher | null = null;
let TEMPS_AT = 0;
/** sync is being switched off: no round starts meanwhile (the folder may be going away) */
let DISABLING = false;
/** the sync folder a join is mapping music folders for (sync isn't on yet) */
let JOIN_DIR: string | null = null;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const clone = <T>(v: T): T => v === undefined ? v : structuredClone(v);
const nowIso = () => new Date().toISOString();
function note(what: string): void {
  RECENT.unshift({ at: nowIso(), what });
  RECENT.length = Math.min(RECENT.length, 40);
  if (!PACKAGED && process.env.DJHQ_SYNC_LOG) console.log("[sync] " + what);
}
/** an error with a stable code (web/lang/*\/err.js), the HTTP status its route answers with */
function fail(code: string, status = 500, vars?: Record<string, unknown>, text?: string): Error {
  const e: any = core.appError(code, text || code, vars);
  e.status = status;
  return e;
}
/** A file operation refused because another computer holds the folder's lease: the routes
 *  answer 423 {error: "sync_locked", machine_name, op, since} (for the music side's leases). */
export function lockedError(l: { machine_name: string; op: string; since: string | number }): Error {
  const e: any = fail("sync_locked", 423, { machine_name: l.machine_name, op: l.op, since: l.since });
  e.body = { machine_name: l.machine_name, op: l.op, since: l.since };
  return e;
}

// ---------------- files of this computer ----------------

const baseDir = () => path.join(DATA, "sync-base");
const confFile = () => path.join(baseDir(), "config.json");
const docsDir = () => path.join(baseDir(), "docs");
const docMemFile = (doc: string) => path.join(docsDir(), doc.replace(/\//g, "~") + ".json");
const aliasesFile = () => path.join(baseDir(), "aliases.json");
const movesFile = () => path.join(baseDir(), "moves.json");
const ownLinksFile = () => path.join(baseDir(), "own-links.json");
const joinedFile = () => path.join(baseDir(), "joined.json");
const conflictsDir = () => path.join(DATA, "sync-conflicts");
const queueFile = () => path.join(conflictsDir(), "queue.json");

function readJson(p: string): any { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }
function writeJson(p: string, v: unknown): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  core.writeFileAtomic(p, JSON.stringify(v));
}
function saveConfig(): void { if (CFG) writeJson(confFile(), CFG); }
function loadConfig(): Config | null {
  const j = readJson(confFile());
  if (!isObj(j) || j.v !== 1 || typeof j.dir !== "string" || typeof j.profile_id !== "string") return null;
  return { v: 1, enabled: !!j.enabled, dir: j.dir, profile_id: j.profile_id, scope: normScope(j.scope), private_links: normLinks(j.private_links),
           synced_before: !!j.synced_before, machine_id: String(j.machine_id || ""), bulk: normBulk(j.bulk, null),
           enabled_at: String(j.enabled_at || ""), last_sync: typeof j.last_sync === "string" ? j.last_sync : null, last_backup: Number(j.last_backup) || 0,
           ...(j.origin === "created" || j.origin === "joined" ? { origin: j.origin } : {}) };
}
function memOf(doc: string): DocMem {
  let m = MEM.get(doc);
  if (!m) {
    const j = readJson(docMemFile(doc));
    m = isObj(j) && Array.isArray(j.hist)
      ? { hist: loadHist(doc, j.hist),
          carry: Array.isArray(j.carry) ? j.carry.filter((c: any) => Array.isArray(c) && c.length === 2) : [], trouble_since: Number(j.trouble_since) || null,
          ...(j.stood_in === true ? { stood_in: true as const } : {}),
          ...(isObj(j.seen) ? { seen: Object.fromEntries(Object.entries(j.seen).filter(([, v]: [string, any]) =>
            Array.isArray(v) && v.length === 2 && typeof v[0] === "string" && (v[1] === null || Number.isFinite(v[1])))) as any } : {}) }
      : { hist: [], carry: [], trouble_since: null };
    MEM.set(doc, m);
  }
  return m;
}
/** the kept bases as read from the file: the newest whole, the older ones as patches (a file
 *  of an earlier build has every base whole: they become patches); a broken chain ends there */
function loadHist(doc: string, list: unknown[]): HistEntry[] {
  const out: HistEntry[] = [];
  let prev: Flat | null = null;
  for (const h of list) {
    if (!isObj(h) || typeof h.vid !== "string" || (h.w !== undefined && typeof h.w !== "string")) break;
    const w = typeof h.w === "string" ? { w: h.w } : {};
    if (!out.length) {
      if (!isObj(h.base)) break;
      out.push({ vid: h.vid, ...w, base: h.base });
      prev = S.flatDoc(doc, h.base);
    } else if (isObj(h.base)) {
      // an earlier build's whole base: its patch from the newer one
      const f = S.flatDoc(doc, h.base);
      out.push({ vid: h.vid, ...w, patch: diffFlat(prev!, f) });
      prev = f;
    } else if (isObj(h.patch) && isObj(h.patch.s) && Array.isArray(h.patch.d) && h.patch.d.every((k: unknown) => typeof k === "string")) {
      const patch: Patch = { s: h.patch.s, d: h.patch.d };
      out.push({ vid: h.vid, ...w, patch });
      if (prev) applyPatch(prev, patch);
    } else break;
    if (out.length >= HIST_MAX + ANCHORS_MAX + 1) break;
  }
  return out;
}
const MEM_SAVED = new Map<string, string>();
function saveMem(doc: string): void {
  const m = MEM.get(doc);
  if (!m) return;
  if (OWN_CARRIED) saveOwnLinks();   // (or the round fails: what it would write over is only there)
  const text = JSON.stringify(m);
  const sig = crypto.createHash("sha1").update(text).digest("base64");
  if (MEM_SAVED.get(doc) === sig && fs.existsSync(docMemFile(doc))) return;
  fs.mkdirSync(docsDir(), { recursive: true });
  core.writeFileAtomic(docMemFile(doc), text);
  MEM_SAVED.set(doc, sig);
}
const SEEN_MAX = 2000;
const valueHash = (sig: string) => crypto.createHash("sha1").update(sig).digest("base64").slice(0, 12);
/** a round's merge of a document: note when this computer's values that differ from the
 *  document (to publish, or asked about) were first seen (DocMem.seen) */
function noteLocal(mem: DocMem, r: S.ReconcileOut, hadBase: boolean, now: number): void {
  const seen = mem.seen || (mem.seen = {});
  const sigs = new Map<FlatKey, string>();
  for (const k of r.merge.toRemote) sigs.set(k, sigOf(r.merge.local.has(k), r.merge.local.get(k)));
  for (const c of r.conflicts) sigs.set(c.key, c.sigs.local);
  for (const [k, sig] of sigs) {
    const h = valueHash(sig);
    if (seen[k]?.[0] !== h) seen[k] = [h, hadBase ? now : null];
  }
  const keys = Object.keys(seen);
  if (keys.length > SEEN_MAX) {
    keys.sort((a, b) => (seen[a][1] ?? 0) - (seen[b][1] ?? 0));
    for (const k of keys.slice(0, keys.length - SEEN_MAX)) delete seen[k];
  }
}
/** when this computer's value of a record changed (ISO), or null: what a round saw (noteLocal),
 *  else for a track or a file the newest line of its history here */
function localAt(doc: string, key: FlatKey, sig: string): string | null {
  const s = memOf(doc).seen?.[key];
  if (s && s[0] === valueHash(sig) && s[1]) return new Date(s[1]).toISOString();
  const p = pathOf(key), kind = D.docKind(doc), hist: any = core.STATE.history || {};
  let hk = "";
  if (kind === "tracks" && p[0] === "t" && p[1]) hk = "t:" + p[1];
  else if (kind === "files" && p[0] === "f" && p[1]) {
    const abs = ALIASES.get(p[1]) || S.keyPath(p[1], S.localRoots(core.STATE), PLATFORM);
    if (abs) hk = "f:" + abs;
  }
  const list = hk && Array.isArray(hist[hk]) ? hist[hk] : [];
  const at = list.reduce((m: number, e: any) => (Number.isFinite(e?.at) && e.at > m ? e.at : m), 0);
  return at ? new Date(at).toISOString() : null;
}
function saveQueue(): void { writeJson(queueFile(), QUEUE); }
function saveAliases(): void { writeJson(aliasesFile(), ALIASES.toJSON()); }
function saveMoves(): void { writeJson(movesFile(), MOVES); }
function saveJoined(): void { writeJson(joinedFile(), JOINED); }
/** joined.json: the records that are whole and not too old */
function loadJoined(): S.JoinRecord[] {
  const j = readJson(joinedFile());
  return (Array.isArray(j) ? j : []).filter((r: any): r is S.JoinRecord => isObj(r) && isUid(r.gone) && isUid(r.kept) && typeof r.key === "string"
    && Array.isArray(r.ids) && r.ids.every((x: unknown) => typeof x === "string") && Number.isFinite(r.at) && Date.now() - r.at < JOIN_KEEP_MS);
}
/** a document's records of own-links.json as read from a file (record -> hash, or several) */
const hashes = (v: unknown): Record<FlatKey, string[]> =>
  Object.fromEntries(Object.entries(isObj(v) ? v : {}).map(([k, h]): [string, string[]] => [k, [h].flat().filter((x): x is string => typeof x === "string")])
    .filter(([, h]) => h.length));
/** OWN or OWN_GONE as own-links.json holds it (one hash of a record: as it is) */
const linksJson = (links: OwnLinks) => Object.fromEntries([...links].map(([p, docs]) => [p, Object.fromEntries([...docs].map(([doc, records]) =>
  [doc, Object.fromEntries(Object.entries(records).map(([k, h]) => [k, h.length === 1 ? h[0] : h]))]))]));
function saveOwnLinks(): void {
  OWN_CHANGED = true;
  writeJson(ownLinksFile(), { v: 1, profiles: linksJson(OWN), ...(OWN_GONE.size ? { withdrawn: linksJson(OWN_GONE) } : {}) });
  OWN_CHANGED = OWN_CARRIED = false;
}
/** the same where a file that can't be written must stop nothing: kept in memory, tried again later */
function trySaveOwnLinks(): void {
  try { saveOwnLinks(); } catch (e: any) { note(`own-links.json not saved yet: ${e?.code || e?.message || e}`); }
}
/** own-links.json (a damaged one: nothing is own). Without the file, what an earlier build kept in
 *  each document's memory (`secrets`) goes to the profile in use. */
function loadOwnLinks(): void {
  OWN = new Map();
  OWN_GONE = new Map();
  OWN_CHANGED = OWN_CARRIED = false;
  const take = (into: OwnLinks, profile: string, doc: string, v: unknown) => {
    const h = hashes(v);
    if (!D.docKind(doc) || !Object.keys(h).length) return;
    const docs = into.get(profile) || new Map<string, Record<FlatKey, string[]>>();
    docs.set(doc, h);
    into.set(profile, docs);
  };
  if (fs.existsSync(ownLinksFile())) {
    const j = readJson(ownLinksFile());
    if (isObj(j) && j.v === 1)
      for (const [into, part] of [[OWN, j.profiles], [OWN_GONE, j.withdrawn]] as [OwnLinks, unknown][])
        if (isObj(part)) for (const [profile, docs] of Object.entries(part)) if (isObj(docs)) for (const [doc, v] of Object.entries(docs)) take(into, profile, doc, v);
    return;
  }
  if (!CFG) return;
  let names: string[] = [];
  try { names = fs.readdirSync(docsDir()); } catch { /* nothing synced yet */ }
  for (const n of names) if (n.endsWith(".json")) take(OWN, CFG.profile_id, n.slice(0, -5).replace(/~/g, "/"), readJson(path.join(docsDir(), n))?.secrets);
  OWN_CARRIED = true;
  trySaveOwnLinks();
}
/** forget everything synced (another profile, sync switched off): the next merge starts anew */
function clearMemory(): void {
  MEM.clear();
  MEM_SAVED.clear();
  if (OWN_CARRIED) trySaveOwnLinks();
  if (!OWN_CARRIED) try { fs.rmSync(docsDir(), { recursive: true, force: true }); } catch { /* gone */ }
  QUEUE = { v: 1, items: [], resolutions: [] };
  try { fs.rmSync(queueFile(), { force: true }); } catch { /* gone */ }
  MOVES = { m: {} };
  try { fs.rmSync(movesFile(), { force: true }); } catch { /* gone */ }
  JOINED = [];
  try { fs.rmSync(joinedFile(), { force: true }); } catch { /* gone */ }
  MACHINES = new Map(); REMOTE_COLL = null; DORMANT_FILES = 0; FOLDER_SIG = ""; MACHINE_WRITTEN = ""; LAST_LOCAL_SIG = "";
  WAITING_DOCS = []; COPY_SEEN.clear(); HELD.clear();
}

const normScope = (s: unknown): Scope => {
  const o: any = isObj(s) ? s : {};
  return { settings: o.settings !== false, playlists: o.playlists !== false, files: o.files !== false };
};
const normLinks = (v: unknown): Links => v === "accepted" || v === "declined" ? v : "unset";
const normBulk = (v: unknown, dflt: Bulk | null): Bulk | null => v === "keep_local" || v === "keep_remote" || v === "ask" ? v : dflt;

// ---------------- the folder's file system (and the tests' hook) ----------------

/** Tests only (never packaged): DJHQ_SYNC_TEST_HANG_FILE names a file holding a regular
 *  expression; a read of a sync-folder file whose path matches never ends (a placeholder the
 *  cloud client never downloads). Re-read on every call, so a test switches it on and off. */
function folderFs(): D.SyncFs {
  const hangFile = PACKAGED ? "" : process.env.DJHQ_SYNC_TEST_HANG_FILE || "";
  if (!hangFile) return D.nodeSyncFs;
  const hangs = (p: string) => {
    try { const re = fs.readFileSync(hangFile, "utf8").trim(); return !!re && new RegExp(re).test(p.replace(/\\/g, "/")); } catch { return false; }
  };
  return {
    ...D.nodeSyncFs,
    readFile: (p, o) => hangs(p)
      ? new Promise<Buffer>((_, rej) => o?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }))))
      : D.nodeSyncFs.readFile(p, o),
  };
}
let FS: D.SyncFs = D.nodeSyncFs;
const io = (): D.IoOptions => ({ fs: FS, timeoutMs: IO_TIMEOUT_MS });
async function exists(p: string): Promise<boolean> {
  try {
    await Promise.race([FS.stat(p), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), IO_TIMEOUT_MS).unref())]);
    return true;
  } catch { return false; }
}

// ---------------- this computer ----------------

/** a hostname as shown: its first label, else the whole; 64 characters at most */
const shortName = (h: string): string => (h.split(".")[0] || h).slice(0, 64);
function hostName(): string {
  const t = PACKAGED ? "" : process.env.DJHQ_SYNC_MACHINE_NAME;
  if (t) return t.slice(0, 64);
  return shortName(os.hostname() || "") || "computer";
}
/** this computer as the sync folder knows it (null while the database can't say: blocked) */
export function machineInfo(): { id: string; name: string; platform: string } | null {
  try { const m = store.machineInfo(); return { id: m.id, name: hostName(), platform: PLATFORM }; } catch { return null; }
}
/** the data folder came from another computer (store.machineInfo): is this a different one? */
function newComputerPending(): boolean {
  try { return !!store.machineInfo().changed; } catch { return false; }
}
const myId = (): string => machineInfo()?.id || "";
/** an id of this computer's own, its data folder being another computer's: the links published
 *  from that data are that one's, and no longer taken back here (OWN) */
function takeNewMachineId(): void {
  store.newMachineId();
  OWN = new Map();
  OWN_GONE = new Map();
  OWN_CARRIED = false;
  trySaveOwnLinks();   // (the file, empty: loadOwnLinks carries nothing over from the documents' memory)
}
/** the format of this computer's set of shortcuts (core.migrateKeyPrefs made it format 2 at start;
 *  null: no set yet, or one without "$v", which applyDoc makes format 2 as a shared key goes in) */
const keysLocal = (prefs: Record<string, unknown>): number | null => S.keysFormat(prefs.keys);
const writerPlatform = (id: string): string | null =>
  MACHINES.get(id)?.data.platform || (id && id === myId() ? PLATFORM : null);
const machineName = (id: string): string | null => id === myId() ? hostName() : MACHINES.get(id)?.data.name || null;

/** the folder that holds the documents for what the user picked: a cloud folder gets
 *  "DJ HQ Sync" inside it; the sync folder itself (by name, or by its manifest) is taken as is */
async function syncDirOf(folder: unknown): Promise<string> {
  let f = String(folder ?? "").trim();
  if (!f) throw fail("sync_folder_none", 400);
  if (/^~(?=$|[\\/])/.test(f)) f = os.homedir() + f.slice(1);
  if (!path.isAbsolute(f)) throw fail("sync_folder_none", 400);
  f = path.resolve(f);
  if (path.basename(f).toLowerCase() === D.SYNC_DIR_NAME.toLowerCase()) return f;
  if (await exists(path.join(f, D.MANIFEST_FILE))) return f;
  return path.join(f, D.SYNC_DIR_NAME);
}
async function cloudRoots(force = false): Promise<C.CloudRoot[]> {
  if (force || !CLOUD_AT || Date.now() - CLOUD_AT > 10 * 60000) {
    try { CLOUD = await C.candidates({ packaged: PACKAGED }); } catch { /* keep the last */ }
    CLOUD_AT = Date.now();
  }
  return CLOUD;
}

// ---------------- the state copy the merge works on ----------------

/** the parts of the state a sync can change (syncdocs.applyDoc); the rest is shared, not copied */
const TOUCHED = ["device", "settings", "collection", "libraries", "active", "assigned", "by_hand", "rejected", "match_ok",
  "overrides", "edits", "na", "dl_dead", "bandcamp", "sc_card", "found", "no_sc", "cues", "grids"] as const;
function stateCopy(): AppState {
  const live: any = core.STATE, st: any = { ...live };
  for (const k of TOUCHED) if (live[k] !== undefined) st[k] = clone(live[k]);
  return st as AppState;
}
const touchedSig = (st: any): string => JSON.stringify(TOUCHED.map((k) => st[k] ?? null));
const prefsSig = (p: Record<string, unknown>): string => canonical([...S.SHARED_PREFS.map((k) => p[k] ?? null), p.keys ?? null]);

/** the audio files under a root (the resolver looks through every root): listed without
 *  blocking before a merge (prelist), kept LIST_TTL_MS and while no scan of the collection found
 *  it changed (core.COLL_VERSION) */
const LISTINGS = new Map<string, { at: number; gen: number; keys: string[] }>();
async function prelist(roots: S.LocalRoot[]): Promise<void> {
  for (const r of roots) {
    const hit = LISTINGS.get(r.path);
    if (hit && Date.now() - hit.at < LIST_TTL_MS && hit.gen === core.COLL_VERSION) continue;
    const gen = core.COLL_VERSION;
    const keys = await core.listAudioKeysAsync(r.path, true);
    LISTINGS.set(r.path, { at: Date.now(), gen, keys });
  }
}
/** what prelist found under a root (one it hasn't listed: nothing this time, its records wait) */
function listing(r: S.LocalRoot): string[] { return LISTINGS.get(r.path)?.keys ?? []; }
const isDir = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

/** what this computer has to say per document now (for "did anything change since") */
function localSig(): string {
  if (!CFG) return "";
  const st = core.STATE, prefs = core.getPrefs();
  const enc = S.encodeAll(st, prefs, codecCtx(st), basesMap());
  const parts: unknown[] = [...enc.docs.entries()].filter(([d]) => inScope(d)), extra: unknown[] = [];
  if (CFG.scope.files) extra.push(MOVES);
  if (CFG.scope.settings) for (const a of addonStore.stores()) extra.push([a.sid, a.get()]);
  return crypto.createHash("sha256").update(canonical([parts, extra, CFG.private_links])).digest("hex");
}
const codecCtx = (st: AppState): S.CodecCtx => ({ platform: PLATFORM, roots: S.localRoots(st), aliases: ALIASES,
  includePrivateLinks: CFG?.private_links === "accepted", ownSecret, info: S.infoFromCache(st) });
const secretHash = (v: unknown) => valueHash(canonical(v));
/** do `links` hold this value of a record for the folder of `profile`? */
function holds(links: OwnLinks, profile: string | undefined, doc: string, key: FlatKey, value: unknown): boolean {
  const h = profile ? links.get(profile)?.get(doc)?.[key] : undefined;
  return !!h && h.includes(secretHash(value));
}
/** is the folder's value of a record the one this computer published with its secret into the
 *  folder of `profile`? */
const ownIn = (profile: string | undefined) => (doc: string, key: FlatKey, value: unknown): boolean => holds(OWN, profile, doc, key, value);
/** the same for the folder in use */
function ownSecret(doc: string, key: FlatKey, value: unknown): boolean { return ownIn(CFG?.profile_id)(doc, key, value); }
/** the same, or one it had published and took back (OWN_GONE): only for the documents of a playlist
 *  that is nowhere, where no computer's playlist can hold that link now */
function ownOrWithdrawn(doc: string, key: FlatKey, value: unknown): boolean {
  return ownSecret(doc, key, value) || holds(OWN_GONE, CFG?.profile_id, doc, key, value);
}
/** a playlist document's uid, and is it named by `index` (a collection document)? */
const uidOf = (doc: string): string => doc.slice(doc.lastIndexOf("/") + 1);
const indexNames = (index: Record<string, unknown>, doc: string): boolean =>
  isObj(index.playlists) && Object.prototype.hasOwnProperty.call(index.playlists, uidOf(doc));
/** the records a write of `published` over `before` puts a share-link secret of this computer's into
 *  the folder with (sharing on), as [record, hash of its value] */
function secretsPut(doc: string, published: Record<string, unknown>, before: Record<string, unknown> | null): [FlatKey, string][] {
  if (CFG?.private_links !== "accepted") return [];
  const bf = before ? S.flatDoc(doc, before) : new Map<FlatKey, unknown>();
  return [...S.flatDoc(doc, published)].filter(([k, v]) => S.hasSecret(v) && (!bf.has(k) || canonical(bf.get(k)) !== canonical(v)))
    .map(([k, v]) => [k, secretHash(v)]);
}
/** Before a round's writes: what they would note (noteSecrets) is added, nothing forgotten, and
 *  saved, so a link in the folder is known as this computer's also when DJ HQ stops right after the
 *  write. Where that can't be saved, nothing is kept of it and the documents that would put a new
 *  one there are the answer: they are not written this time. */
function noteAhead(plans: Plan[]): Set<string> {
  const held = new Set<string>();
  if (!CFG) return held;
  const had = OWN.get(CFG.profile_id), docs = new Map(had), dirty = OWN_CHANGED;
  for (const p of plans) {
    if (!p.publish) continue;
    const records = { ...docs.get(p.doc) };
    for (const [k, h] of secretsPut(p.doc, p.publish, p.remote.data)) if (!records[k]?.includes(h)) { addHash(records, k, h); held.add(p.doc); }
    if (held.has(p.doc)) docs.set(p.doc, records);
  }
  if (!held.size) return held;
  OWN.set(CFG.profile_id, docs);
  try { saveOwnLinks(); held.clear(); }
  catch (e: any) {
    note(`own-links.json not saved, private links not written: ${e?.code || e?.message || e}`);
    if (had) OWN.set(CFG.profile_id, had); else OWN.delete(CFG.profile_id);
    OWN_CHANGED = dirty;
  }
  return held;
}
/** after a write: the records with a secret that this computer's write put there (sharing on);
 *  the ones the document no longer holds as written here are forgotten (but for those `elsewhere`
 *  in the folder: in a conflict copy that has to go yet), a playlist's into OWN_GONE */
function noteSecrets(doc: string, published: Record<string, unknown>, before: Record<string, unknown> | null,
                     elsewhere: (key: FlatKey, hash: string) => boolean = () => false): void {
  if (!CFG) return;
  const docs = OWN.get(CFG.profile_id) || new Map<string, Record<FlatKey, string[]>>();
  const was = docs.get(doc) || {};
  const pf = S.flatDoc(doc, published);
  const out: Record<FlatKey, string[]> = {};
  for (const [k, hs] of Object.entries(was)) for (const h of hs) if ((pf.has(k) && secretHash(pf.get(k)) === h) || elsewhere(k, h)) addHash(out, k, h);
  for (const [k, h] of secretsPut(doc, published, before)) addHash(out, k, h);
  if (canonical(out) === canonical(was)) return;
  if (D.docKind(doc) === "playlist") withdraw(doc, was, out);
  if (Object.keys(out).length) docs.set(doc, out); else docs.delete(doc);
  OWN.set(CFG.profile_id, docs);
  OWN_CHANGED = true;
}
/** one more hash of a record (a new list: the one before may be OWN's) */
function addHash(records: Record<FlatKey, string[]>, key: FlatKey, hash: string): void {
  if (!records[key]?.includes(hash)) records[key] = [...(records[key] || []), hash];
}
/** the hashes of `was` that `now` has no more go to OWN_GONE */
function withdraw(doc: string, was: Record<FlatKey, string[]>, now: Record<FlatKey, string[]>): void {
  const docs = OWN_GONE.get(CFG!.profile_id) || new Map<string, Record<FlatKey, string[]>>();
  const gone = { ...docs.get(doc) };
  for (const [k, hs] of Object.entries(was)) for (const h of hs) if (!now[k]?.includes(h)) addHash(gone, k, h);
  if (!Object.keys(gone).length) return;
  docs.set(doc, gone);
  OWN_GONE.set(CFG!.profile_id, docs);
}
/** the playlist documents this computer put a share-link secret into (noteSecrets) */
function secretDocs(): string[] {
  return [...(OWN.get(CFG?.profile_id || "")?.keys() || [])].filter((doc) => D.docKind(doc) === "playlist");
}
/** the playlist documents it took such a secret out of (OWN_GONE) */
const withdrawnDocs = (): string[] => [...(OWN_GONE.get(CFG?.profile_id || "")?.keys() || [])];
function basesMap(): Map<string, unknown> {
  const m = new Map<string, unknown>();
  for (const d of [D.DOC.collection, D.DOC.tracks, D.DOC.files]) { const b = memOf(d).hist[0]?.base; if (b) m.set(d, b); }
  for (const l of core.STATE.libraries || []) if (isUid(l.uid) && syncsLibrary(l)) { const d = D.playlistDoc(l.uid!); const b = memOf(d).hist[0]?.base; if (b) m.set(d, b); }
  return m;
}
function inScope(doc: string): boolean {
  if (!CFG) return false;
  const k = D.docKind(doc);
  if (k === "settings" || k === "addon") return CFG.scope.settings;
  if (k === "collection" || k === "playlist" || k === "tracks") return CFG.scope.playlists;
  if (k === "files" || k === "moves") return CFG.scope.files;
  return false;
}

// ---------------- the base (lineage) ----------------

/** the queued conflicts of a document put back at their base values (an older version's base
 *  doesn't know of them: they stay conflicts until the user chooses) */
function withQueue(doc: string, base: Record<string, unknown>): Record<string, unknown> {
  const items = QUEUE.items.filter((i) => i.doc === doc && i.src === "");
  if (!items.length) return base;
  const f = S.flatDoc(doc, base);
  for (const i of items) { if (i.in_base) f.set(i.key, i.base); else f.delete(i.key); }
  return S.unflatten(f);
}
/** The base for merging a version of the folder: the newest version of its lineage (its own
 *  versionId, then its parents) that this computer synced; undefined when none is known (the
 *  merge is then two-way: a record only one side has is kept, differing values are asked). */
function lineageBase(doc: string, mem: DocMem, env: D.Envelope | null): Record<string, unknown> | undefined {
  if (!env) return undefined;
  for (const vid of [D.versionId(env), ...(env.parents || [])]) {
    const i = mem.hist.findIndex((h) => h.vid === vid);
    if (i === 0) return mem.hist[0].base!;
    if (i > 0) return withQueue(doc, histBase(doc, mem, i));
  }
  return undefined;
}
/** the patch that turns base `from` (flat) into base `to` */
function diffFlat(from: Flat, to: Flat): Patch {
  const p: Patch = { s: {}, d: [] };
  for (const [k, v] of to) if (!from.has(k) || canonical(from.get(k)) !== canonical(v)) p.s[k] = v;
  for (const k of from.keys()) if (!to.has(k)) p.d.push(k);
  return p;
}
function applyPatch(f: Flat, p: Patch): Flat {
  for (const [k, v] of Object.entries(p.s)) f.set(k, v);
  for (const k of p.d) f.delete(k);
  return f;
}
/** one patch for two in a row (a, then b) */
function chainPatch(a: Patch, b: Patch): Patch {
  const s: Record<FlatKey, unknown> = { ...a.s }, d = new Set(a.d);
  for (const [k, v] of Object.entries(b.s)) { s[k] = v; d.delete(k); }
  for (const k of b.d) { delete s[k]; d.add(k); }
  return { s, d: [...d] };
}
/** the base kept for hist[i] (its patches put on the newest) */
function histBase(doc: string, mem: DocMem, i: number): Record<string, unknown> {
  if (i === 0) return mem.hist[0].base!;
  const f = S.flatDoc(doc, mem.hist[0].base);
  for (let j = 1; j <= i; j++) applyPatch(f, mem.hist[j].patch!);
  return clone(S.unflatten(f));
}
/** take hist[i] out (the next older entry's patch then starts from the one before it) */
function dropHist(doc: string, mem: DocMem, i: number): void {
  const h = mem.hist;
  if (i === 0 && h.length > 1) h[1] = { vid: h[1].vid, ...(h[1].w ? { w: h[1].w } : {}), base: histBase(doc, mem, 1) };
  else if (i > 0 && i + 1 < h.length) h[i + 1] = { ...h[i + 1], patch: chainPatch(h[i].patch!, h[i + 1].patch!) };
  h.splice(i, 1);
}
/** the versions of `doc` other computers say they synced last (their machine documents), newest
 *  presence first: kept here and named in this computer's writes */
function othersSynced(doc: string): string[] {
  const me = myId();
  return [...MACHINES.entries()].filter(([id]) => id !== me)
    .sort((a, b) => (a[1].data.last_seen < b[1].data.last_seen ? 1 : a[1].data.last_seen > b[1].data.last_seen ? -1 : 0))
    .map(([, m]) => S.syncedOf(m.data, doc)).filter((v): v is string => !!v);
}
/** what a later version may name that this computer must still find: the versions other
 *  computers synced last, and the newest version another computer wrote */
function pinned(doc: string, mem: DocMem): Set<string> {
  const me = myId();
  const pins = new Set(othersSynced(doc));
  const foreign = mem.hist.find((h) => h.w && h.w !== me);
  if (foreign) pins.add(foreign.vid);
  return pins;
}
function pushHist(doc: string, mem: DocMem, e: { vid: string; base: Record<string, unknown>; w?: string }): void {
  const old = mem.hist.findIndex((h) => h.vid === e.vid);
  if (old >= 0) dropHist(doc, mem, old);
  const head = mem.hist[0];
  if (head) mem.hist[0] = { vid: head.vid, ...(head.w ? { w: head.w } : {}), patch: diffFlat(S.flatDoc(doc, e.base), S.flatDoc(doc, head.base)) };
  mem.hist.unshift({ vid: e.vid, ...(e.w ? { w: e.w } : {}), base: e.base });
  // the oldest go first, the pinned ones last (and only past their own allowance)
  const pins = pinned(doc, mem);
  for (let i = mem.hist.length - 1; mem.hist.length > HIST_MAX && i > 0; i--) if (!pins.has(mem.hist[i].vid)) dropHist(doc, mem, i);
  while (mem.hist.length > HIST_MAX + ANCHORS_MAX + 1) dropHist(doc, mem, mem.hist.length - 1);
}
/** The parents of a write: the folder's version (or, for a document written again from its
 *  base, that base's version) and the conflicted copies merged into it first, then their own
 *  parents; with them the versions other computers synced last that this one has merged (so a
 *  computer that wrote less often finds its own version however long the line got). */
function lineageOf(doc: string, mem: DocMem, rm: Remote, copyVids: string[], copyParents: string[]): string[] {
  const head = rm.env ? [D.versionId(rm.env)] : rm.standIn ? [rm.standIn] : [];
  const all = [...new Set([...head, ...copyVids, ...(rm.env?.parents || []), ...copyParents])];
  const known = new Set(mem.hist.map((h) => h.vid));
  const me = myId();
  const foreign = mem.hist.find((h) => h.w && h.w !== me)?.vid;
  const anchors = [...new Set([...othersSynced(doc), ...(foreign ? [foreign] : [])])].filter((v) => known.has(v)).slice(0, ANCHORS_MAX);
  const inAll = new Set(all);
  const extra = anchors.filter((v) => !inAll.has(v)), must = new Set(anchors.filter((v) => inAll.has(v)));
  let room = D.MAX_PARENTS - extra.length - must.size;
  const out: string[] = [];
  for (const v of all) { if (must.has(v)) out.push(v); else if (room > 0) { out.push(v); room--; } }
  return [...out, ...extra];
}
/** a version's data with this round's conflicts at their base values (what the next merge must
 *  find again) */
function conflictBase(doc: string, data: Record<string, unknown>, conflicts: Conflict[]): Record<string, unknown> {
  if (!conflicts.length) return clone(data);
  const f = S.flatDoc(doc, clone(data));
  for (const c of conflicts) { if (c.inBase) f.set(c.key, clone(c.base)); else f.delete(c.key); }
  return S.unflatten(f);
}

function resolutionsFor(doc: string, src: string): Map<FlatKey, Resolution> {
  const m = new Map<FlatKey, Resolution>();
  for (const r of QUEUE.resolutions) if (r.doc === doc && r.src === src) m.set(r.key, { pick: r.pick, local: r.local, remote: r.remote });
  return m;
}
const qid = (doc: string, key: string, src: string) => crypto.createHash("sha1").update(doc + "\0" + key + "\0" + src).digest("hex").slice(0, 16);

// ---------------- reading the folder ----------------

interface Remote {
  doc: string;
  /** ok: read and valid; absent: not in the folder and never was here; base: missing or cut off
   *  for longer than GRACE_MS (the base stands in, the document is written again); skip: not now */
  kind: "ok" | "absent" | "base" | "skip";
  env: D.Envelope | null;
  data: Record<string, unknown> | null;
  /** its shortcuts can be read here (false: a newer format, or a writer not known yet) */
  keysOk: boolean;
  /** its shortcuts wait for the writer's machine document (the document waits with them) */
  keysWait?: boolean;
  /** kind "base": the version whose base stands in (the write that follows names it) */
  standIn?: string;
  /** kind "absent": it should have been there, but didn't come for GRACE_MS */
  late?: boolean;
  why?: string;
}
interface Copy { file: string; doc: string; env: D.Envelope; data: Record<string, unknown>; own: boolean; }

/** What a round knows of a document it never synced and doesn't find: "present" (another
 *  computer says it synced it, or the shared collection names the playlist: not downloaded yet),
 *  "absent" (a new document: this computer set the folder up, or the others say what they synced
 *  and it isn't there) or "unknown" (a computer that joined before the others' word came: it
 *  waits GRACE_MS, then writes it as new). */
type Known = "present" | "absent" | "unknown";
async function readRemote(dir: string, doc: string, now: number, known: (doc: string) => Known, alone: boolean): Promise<Remote> {
  const mem = memOf(doc);
  const r = await D.readDoc(dir, doc, io());
  const skip = (why: string): Remote => ({ doc, kind: "skip", env: null, data: null, keysOk: true, why });
  if (r.state === "ok") {
    try { S.validateDoc(doc, r.env.data); }
    catch (e: any) { note(`${doc} is damaged (${e?.vars?.what || "invalid"}): not merged`); return skip("sync_invalid"); }
    mem.trouble_since = null;
    // (waiting longer changes nothing: nobody else is there, or the folder has an older version
    // again than the one this computer wrote last)
    const vid = D.versionId(r.env);
    if (mem.stood_in && (alone || r.env.writer !== myId() || othersSynced(doc).includes(vid) || mem.hist.findIndex((h) => h.vid === vid) > 0)) delete mem.stood_in;
    let data = r.env.data as Record<string, unknown>, keysOk = true, keysWait = false;
    if (D.docKind(doc) === "settings") { const n = S.normalizeKeys(data, writerPlatform(r.env.writer)); data = n.data; keysOk = n.keys_ok; keysWait = !!n.wait; }
    return { doc, kind: "ok", env: r.env, data, keysOk, ...(keysWait ? { keysWait } : {}) };
  }
  if (r.state === "missing" && !mem.hist.length) {
    const k = known(doc);
    if (k === "absent") { mem.trouble_since = null; return { doc, kind: "absent", env: null, data: null, keysOk: true }; }
    if (!mem.trouble_since) mem.trouble_since = now;
    if (now - mem.trouble_since >= GRACE_MS) { note(`${doc}: not here for ${Math.round(GRACE_MS / 60000)} min (${k}): written as new`); return { doc, kind: "absent", env: null, data: null, keysOk: true, late: true }; }
    return skip("not_downloaded");
  }
  if (r.state === "newer") return skip("newer");
  if (r.state === "foreign" || r.state === "error") return skip(r.state);
  // missing (it was here before), still downloading or cut off: not here yet, never deleted
  if (!mem.trouble_since) mem.trouble_since = now;
  if ((r.state === "missing" || r.state === "partial") && mem.hist.length && now - mem.trouble_since >= GRACE_MS)
    return { doc, kind: "base", env: null, data: clone(mem.hist[0].base!), keysOk: true, standIn: mem.hist[0].vid, why: r.state };
  return skip(r.state === "not_downloaded" ? "not_downloaded" : r.state);
}

// ---------------- one round ----------------

interface Plan {
  doc: string;
  remote: Remote;
  publish: Record<string, unknown> | null;
  /** the new base (merge.base) and the folder version's own (conflicts at their base values) */
  base: Record<string, unknown>;
  baseR: Record<string, unknown> | null;
  carry: [FlatKey, string][];
  conflicts: { src: string; c: Conflict; at: string; writer: string }[];
  settled: { src: string; key: FlatKey }[];
  parents: string[];
  /** the conflicted copies merged; `named`: the folder's version names it in its lineage already */
  copies: { file: string; clean: boolean; named: boolean }[];
  /** set in step C */
  written?: string;
  failed?: string;
}
interface PhaseB {
  plans: Plan[];
  deferred: boolean;
  applied: boolean;
  /** what the music side made of other computers' moves (applyRemoteMoves) */
  moved: { applied: number; deferred: number; skipped: number } | null;
  addons: { sid: string; data: Record<string, unknown> }[];
  newMoves: MovesData | null;
  /** the playlists made one in this round (syncdocs.joinSame) */
  same?: S.SamePlaylists;
}

/** one sync with the folder (see the top of this file); rounds asked for while one runs make one more */
export function runRound(reason: string): Promise<void> {
  if (!CFG?.enabled || DISABLING) return Promise.resolve();
  if (RUNNING) { AGAIN = true; return RUNNING; }
  RUNNING = (async () => {
    try {
      do {
        AGAIN = false;
        try { await round(reason); }
        catch (e: any) {
          ERROR = typeof e?.code === "string" && e.code.startsWith("sync_") ? e.code : "sync_failed";
          note(`round failed: ${e?.message || e}`);
          if (!PACKAGED && process.env.DJHQ_SYNC_LOG) console.error(e);
        }
        reason = "again";
      } while (AGAIN && CFG?.enabled);
    } finally {
      RUNNING = null;
      computeState();
    }
  })();
  computeState();
  return RUNNING;
}

let LAST_FOLDER: D.FolderState | "skipped" = "skipped";
/** what one round found (shown once the round is over: the state doesn't flicker while one runs) */
interface RoundNote { err: string | null; detail: string | null; waiting: string[]; readOnly: boolean; folder: D.FolderState | "skipped"; }
async function round(reason: string): Promise<void> {
  const R: RoundNote = { err: null, detail: null, waiting: [], readOnly: false, folder: LAST_FOLDER };
  try { await roundIn(reason, R); }
  finally { ERROR = R.err; DETAIL = R.detail; WAITING_DOCS = R.waiting; READ_ONLY = R.readOnly; LAST_FOLDER = R.folder; tellMusic(); }
}
async function roundIn(reason: string, R: RoundNote): Promise<void> {
  const cfg = CFG!;
  const dir = cfg.dir;
  const t0 = Date.now();
  if (newComputerPending()) { R.err = "sync_new_computer"; return; }
  const me = machineInfo();
  if (!me) { R.err = "store_blocked"; return; }
  if (cfg.machine_id !== me.id) { cfg.machine_id = me.id; saveConfig(); PRESENCE_DUE = true; }
  if (OWN_CHANGED) saveOwnLinks();

  // A. the folder
  const fsr = await D.folderState(dir, { ...io(), profileId: cfg.profile_id });
  R.folder = fsr.state;
  if (fsr.state !== "ok" && fsr.state !== "read_only") {
    if (fsr.state === "no_folder") R.detail = "sync_folder_missing";
    else if (fsr.state === "offline") R.detail = "sync_folder_offline";
    else if (fsr.state === "manifest_missing") R.err = "sync_manifest_missing";
    else if (fsr.state === "other_profile") R.err = "sync_other_profile";
    else if (fsr.state === "error") R.err = "sync_folder_error";
    note(`${reason}: folder ${fsr.state}`);
    return;
  }
  R.readOnly = fsr.state === "read_only";
  if (!cfg.origin) { cfg.origin = fsr.manifest?.created_by === me.id ? "created" : "joined"; saveConfig(); }
  let scan = await D.listFolder(dir, io());
  // a document a client renamed by letter case only ("Settings.json"): its name back first (a
  // file system that tells case apart would not find it, one that doesn't reads it as itself)
  if (scan.variants.length && !R.readOnly) {
    for (const v of scan.variants) {
      try { note(await D.fixCase(dir, v.file, v.doc, io()) ? `${v.file}: name put back` : `${v.file}: next to its document (a copy)`); }
      catch (e: any) { note(`${v.file}: name not put back (${e?.code || e})`); }
    }
    scan = await D.listFolder(dir, io());
  }
  // the folder as this round read it: a change that comes in while the round runs differs from
  // it, so the next poll merges it (one more round after this one's own writes, which finds nothing)
  const sigAtRead = scanSig(scan) + await manifestSig(dir);
  const now = Date.now();
  if (now - TEMPS_AT > 30 * 60000) { TEMPS_AT = now; void D.cleanTemps(dir, { ...io(), olderThanMs: 15 * 60000 }).catch(() => {}); }

  // the machine documents: names, platforms (a shortcut set without "$v"), root places, presence
  const machines = new Map<string, { data: S.MachineData; env: D.Envelope }>();
  for (const d of scan.docs) {
    if (D.docKind(d.doc) !== "machine") continue;
    const r = await D.readDoc(dir, d.doc, io());
    if (r.state !== "ok") continue;
    try { S.validateDoc(d.doc, r.env.data); machines.set(d.doc.slice("machines/".length), { data: r.env.data as S.MachineData, env: r.env }); } catch { /* not shown */ }
  }
  MACHINES = machines;
  // is any other computer in the sync folder? By the listing, not by MACHINES: one whose machine
  // document can't be read now is there all the same
  const mine = D.machineDoc(me.id);
  const alone = ![...scan.docs.map((d) => d.doc), ...scan.unreadable.map((u) => D.docOfFile(u.file)), ...scan.stubs.map((s) => D.docOfFile(s.target)),
                  ...scan.variants.map((v) => v.doc), ...scan.copies.map((c) => c.doc)].some((d) => !!d && d !== mine && D.docKind(d) === "machine");

  // the documents in scope; the collection first (its playlist index names the playlists to read)
  const remotes = new Map<string, Remote>();
  const want: string[] = [];
  if (cfg.scope.settings) want.push(D.DOC.settings);
  if (cfg.scope.playlists) want.push(D.DOC.collection, D.DOC.tracks);
  if (cfg.scope.files) want.push(D.DOC.files, D.DOC.moves);
  if (cfg.scope.settings) for (const a of addonStore.stores()) want.push(D.addonDoc(a.sid));
  // a document never synced here that isn't in the folder: new, or not downloaded yet?
  const coll = () => remotes.get(D.DOC.collection);
  const someSay = [...machines.entries()].some(([id, m]) => id !== me.id && isObj(m.data.synced));
  const known = (doc: string): Known => {
    if ([...machines.values()].some((m) => S.syncedOf(m.data, doc))) return "present";
    if (HELD.has(doc)) return "absent";
    if (D.docKind(doc) === "playlist") {
      const c = coll(), uid = doc.slice(doc.lastIndexOf("/") + 1);
      if (c?.kind === "ok" && isObj(c.data?.playlists)) return Object.prototype.hasOwnProperty.call(c.data!.playlists, uid) ? "present" : "absent";
      if (c?.kind === "absent") return "absent";
    }
    return cfg.origin === "created" || someSay ? "absent" : "unknown";
  };
  const read = (doc: string) => readRemote(dir, doc, now, known, alone);
  for (const doc of want) remotes.set(doc, await read(doc));
  const cd = coll();
  if (cd?.kind === "ok") REMOTE_COLL = cd.data;
  if (cfg.scope.playlists) {
    const uids = new Set<string>((core.STATE.libraries || []).filter(syncsLibrary).map((l) => l.uid!).filter(isUid));
    if (isObj(cd?.data?.playlists)) for (const u of Object.keys(cd!.data!.playlists)) if (isUid(u)) uids.add(u);
    for (const u of [...uids].sort()) remotes.set(D.playlistDoc(u), await read(D.playlistDoc(u)));
    // sharing off: also the documents with a secret of this computer that no playlist here or in the
    // index names (phaseB takes it back; one that can't be read now is not waited for), and those it
    // took one out of that are in the folder (an old version can come back)
    if (cfg.private_links !== "accepted") for (const doc of [...secretDocs(), ...withdrawnDocs().filter((d) => scan.docs.some((x) => x.doc === d))]) {
      if (remotes.has(doc)) continue;
      const r = await read(doc);
      if (r.kind === "ok") remotes.set(doc, r);
    }
  }
  // a document that stands in for its base only while the folder is otherwise healthy
  if (![...remotes.values()].some((r) => r.kind === "ok"))
    for (const r of remotes.values()) if (r.kind === "base") { r.kind = "skip"; r.data = null; }
  R.waiting = [...remotes.values()].filter((r) => r.kind === "skip").map((r) => r.doc + ":" + r.why);

  // conflict copies: this computer's own at once, another's after COPY_GRACE_MS (its writer
  // merges it itself, see docs); a copy of a machine document is only taken out
  const copies = new Map<string, Copy[]>();
  const machineCopies: string[] = [];
  for (const cp of scan.copies) {
    if (!COPY_SEEN.has(cp.file)) COPY_SEEN.set(cp.file, now);
    const own = cp.env.writer === me.id;
    const kind = D.docKind(cp.doc);
    if (kind === "machine") { if (cp.doc === D.machineDoc(me.id) || now - COPY_SEEN.get(cp.file)! >= COPY_GRACE_MS) machineCopies.push(cp.file); continue; }
    if (!inScope(cp.doc) || !remotes.has(cp.doc)) continue;
    // (one whose conflicts are queued here already was merged before: no wait again after a restart)
    if (!own && now - COPY_SEEN.get(cp.file)! < COPY_GRACE_MS && !QUEUE.items.some((i) => i.src === cp.file)) continue;
    try { S.validateDoc(cp.doc, cp.env.data); } catch { continue; }
    let data = cp.env.data as Record<string, unknown>;
    if (kind === "settings") { const n = S.normalizeKeys(data, writerPlatform(cp.env.writer)); if (!n.keys_ok) continue; data = n.data; }
    const list = copies.get(cp.doc) || [];
    list.push({ file: cp.file, doc: cp.doc, env: cp.env, data, own });
    copies.set(cp.doc, list);
  }
  for (const l of copies.values()) l.sort((a, b) => a.env.written_at < b.env.written_at ? -1 : a.env.written_at > b.env.written_at ? 1 : 0);

  // the music folders listed now (the merge finds the files the documents name in these)
  if (cfg.scope.playlists || cfg.scope.files) await prelist(S.localRoots(core.STATE));

  // B. merge and apply, in the request queue (nothing else changes the state meanwhile)
  const b = await ENQUEUE(async () => phaseB(remotes, copies, me.id, R.waiting));
  if (b.deferred) {
    R.detail = "sync_deferred";
    note(`${reason}: apply deferred (busy)`);
    scheduleRetry(15000);
    return;
  }

  // C. write what is new, then keep what was synced; nothing at all when the folder went away
  // under the round (it is never made again: writeDoc refuses a missing folder too)
  let published = 0;
  let writable = !R.readOnly;
  if (writable) {
    const m = await D.readManifest(dir, io());
    if (m.state !== "ok" || m.manifest.profile_id !== cfg.profile_id) {
      writable = false;
      for (const p of b.plans) if (p.publish) p.failed = "folder";
      R.detail = "sync_folder_missing";
      R.folder = m.state === "missing" ? "no_folder" : "not_downloaded";
    }
  }
  const index = coll();
  const left = cfg.private_links !== "accepted" && index ? await takeOutCopies(dir, me.id, scan, index.kind === "ok" ? index.data : null, writable, now) : null;
  if (writable && b.plans.some((p) => p.publish)) {
    const held = noteAhead(b.plans);
    for (const p of b.plans) {
      if (!p.publish) continue;
      // (one that was to be new: the index names it already, so it isn't waited for next time)
      if (held.has(p.doc)) { p.failed = "own_links"; if (p.remote.kind === "absent") HELD.add(p.doc); continue; }
      const env = D.makeEnvelope(p.doc, p.publish, { rev: (p.remote.env?.rev ?? 0) + 1, writer: me.id, parents: p.parents });
      const w = await D.writeDoc(dir, env, io());
      if (w.state === "ok") { p.written = D.versionId(env); published++; HELD.delete(p.doc); }
      else { p.failed = w.state === "changed" ? "changed" : w.code; note(`${p.doc}: write ${p.failed}`); }
    }
  }
  const failed = b.plans.filter((p) => p.failed);
  for (const p of b.plans) {
    const mem = memOf(p.doc);
    if (p.written) {
      if (p.baseR && p.remote.env) pushHist(p.doc, mem, { vid: D.versionId(p.remote.env), base: p.baseR, w: p.remote.env.writer });
      pushHist(p.doc, mem, { vid: p.written, base: p.base, w: me.id });
      mem.trouble_since = null;
      if (p.remote.kind === "base" || p.remote.late) mem.stood_in = true;
      if (p.publish) noteSecrets(p.doc, p.publish, p.remote.data, left?.(p.doc));
    } else if (p.remote.kind === "ok" && p.remote.env) {
      // nothing to write (or not written now): the folder's version is what was merged
      pushHist(p.doc, mem, { vid: D.versionId(p.remote.env), base: p.publish ? p.baseR || p.base : p.base, w: p.remote.env.writer });
    }
    mem.carry = p.carry;
    saveMem(p.doc);
  }
  // a document of such a playlist that was clean already: its record goes once no copy has the link
  if (left) for (const doc of secretDocs()) {
    const rm = remotes.get(doc), elsewhere = left(doc);
    if (elsewhere && rm?.kind === "ok" && !b.plans.some((p) => p.doc === doc)) noteSecrets(doc, rm.data!, rm.data!, elsewhere);
  }
  if (OWN_CHANGED) saveOwnLinks();
  // the queue: this round's conflicts replace the documents' earlier ones
  const done = new Set(b.plans.map((p) => p.doc));
  const keep = QUEUE.items.filter((i) => !done.has(i.doc));
  const prev = new Map(QUEUE.items.map((i) => [i.id, i]));
  const items: QItem[] = [];
  for (const p of b.plans) for (const x of p.conflicts) {
    const id = qid(p.doc, x.c.key, x.src), was = prev.get(id);
    // who wrote the other side: once this computer has written the document since (carrying that
    // value along while the difference waits), its writer and time are this computer's, not the value's
    const kept = !!was && x.writer === me.id && was.sigs?.remote === x.c.sigs.remote;
    items.push({ id, doc: p.doc, key: x.c.key, path: x.c.path, src: x.src, base: x.c.base ?? null, local: x.c.local ?? null, remote: x.c.remote ?? null,
                 in_base: x.c.inBase, in_local: x.c.inLocal, in_remote: x.c.inRemote, sigs: x.c.sigs,
                 remote_at: kept ? was!.remote_at : x.at, remote_writer: kept ? was!.remote_writer : x.writer, found_at: was?.found_at || nowIso(),
                 local_at: prev.get(id)?.sigs?.local === x.c.sigs.local && prev.get(id)?.local_at ? prev.get(id)!.local_at : localAt(p.doc, x.c.key, x.c.sigs.local) });
  }
  // a playlist joined into another (b.same) has no library here any more: its document isn't
  // merged again, so what was asked or answered about it goes
  const gone = new Set([...(b.same?.uids.keys() || [])].map((u) => D.playlistDoc(u)));
  QUEUE.items = [...keep, ...items].filter((i) => !gone.has(i.doc));
  // a choice is used up once its merge was written (or needed no write); one made on values
  // that changed since (a conflict with other values, or none) is dropped
  const used = new Set<string>();
  for (const p of b.plans) if (!p.failed) for (const s of p.settled) used.add(qid(p.doc, s.key, s.src));
  const live = new Map(QUEUE.items.map((i) => [i.id, i]));
  QUEUE.resolutions = QUEUE.resolutions.filter((r) => {
    const id = qid(r.doc, r.key, r.src);
    if (used.has(id) || gone.has(r.doc)) return false;
    if (!done.has(r.doc)) return true;
    const it = live.get(id);
    return !!it && it.sigs.local === r.local && it.sigs.remote === r.remote;
  });
  saveQueue();
  saveAliases();

  // the conflict copies that merged clean leave the folder (kept here) once a version in the
  // folder names them: this round's write, or the folder's version already
  for (const p of b.plans) {
    if (p.failed || !writable) continue;
    for (const c of p.copies) {
      if (!c.clean || !(c.named || p.written)) continue;
      try { await D.moveOut(dir, c.file, conflictsDir(), io()); COPY_SEEN.delete(c.file); note(`conflict copy ${c.file} merged`); }
      catch (e: any) { note(`conflict copy ${c.file}: ${e?.code || e}`); }
    }
  }
  if (writable) for (const f of machineCopies) { try { await D.moveOut(dir, f, conflictsDir(), io()); COPY_SEEN.delete(f); } catch { /* next time */ } }

  // this computer's machine document: when its content changed, after a publish, at start and quit
  if (writable) await writeMachine(dir, me.id, published > 0);

  // done
  if (!failed.length) {
    cfg.synced_before = true;
    if (cfg.bulk && b.plans.length && !R.waiting.length) cfg.bulk = null;
    cfg.last_sync = nowIso();
    RETRIES = 0;
  } else if (failed.some((p) => p.failed === "changed")) {
    // another computer wrote meanwhile: merge again soon
    if (++RETRIES <= 3) AGAIN = true; else scheduleRetry(5000);
  } else {
    R.err = failed.some((p) => p.failed === "folder") ? null : "sync_write_failed";
    scheduleRetry(30000);
  }
  saveConfig();
  LAST_ROUND_AT = Date.now();
  FOLDER_SIG = sigAtRead;
  try { LAST_LOCAL_SIG = localSig(); } catch { LAST_LOCAL_SIG = ""; }
  const wroteDocs = b.plans.filter((p) => p.written).map((p) => p.doc);
  const mv = b.moved && (b.moved.applied || b.moved.deferred) ? `, moves: ${b.moved.applied} applied, ${b.moved.deferred} waiting` : "";
  note(`${reason}: ${b.plans.length} documents, ${published} written${published ? " (" + wroteDocs.join(" ") + ")" : ""}, ${QUEUE.items.length} conflicts, ${Date.now() - t0} ms` +
       (b.applied ? ", changes applied" : "") + mv + (R.waiting.length ? `, waiting: ${R.waiting.join(" ")}` : ""));
}

/** Sharing off: the conflict copies of playlists that are nowhere any more (no library here, not in
 *  `index`, the collection document this round read: no merge takes such a copy in) that hold a link
 *  this computer shared, also one it took out of the folder before (ownOrWithdrawn: a copy can arrive
 *  late), leave the folder (kept here), another computer's copy after COPY_GRACE_MS; none in a round
 *  without the index (null). The answer says, for the document of such a playlist
 *  (undefined for another), which of its records of own-links.json a copy that stays this time still
 *  holds, or may hold (one that can't be read now): a later round has to know them as this computer's. */
async function takeOutCopies(dir: string, me: string, scan: D.FolderScan, index: Record<string, unknown> | null, writable: boolean, now: number):
  Promise<(doc: string) => ((key: FlatKey, hash: string) => boolean) | undefined> {
  const nowhere = (doc: string) => D.docKind(doc) === "playlist" && !core.STATE.libraries.some((l) => l.uid === uidOf(doc))
    && !(index && indexNames(index, doc));
  const stay = new Map<string, Flat[]>();
  for (const c of scan.copies) {
    if (!nowhere(c.doc) || !isObj(c.env.data) || !S.withoutOwnSecrets(c.doc, c.env.data, index ? ownOrWithdrawn : ownSecret)) continue;
    if (index && writable && (c.env.writer === me || now - (COPY_SEEN.get(c.file) ?? now) >= COPY_GRACE_MS)) {
      try { await D.moveOut(dir, c.file, conflictsDir(), io()); COPY_SEEN.delete(c.file); note(`conflict copy ${c.file}: taken out with this computer's links`); continue; }
      catch (e: any) { note(`conflict copy ${c.file}: ${e?.code || e}`); }
    }
    stay.set(c.doc, [...(stay.get(c.doc) || []), S.flatDoc(c.doc, c.env.data)]);
  }
  const unread = [...scan.unreadable.map((u) => u.file), ...scan.stubs.map((s) => s.target)].filter((f) => !D.docOfFile(f));
  return (doc) => !nowhere(doc) ? undefined : (key, hash) => unread.some((f) => f.includes(uidOf(doc)))
    || (stay.get(doc) || []).some((f) => f.has(key) && secretHash(f.get(key)) === hash);
}

/** busy: the apply waits (the merge and the reading still run, local changes still go out
 *  when nothing has to change here) */
const busyNow = (): boolean => core.TAG_RUN.running || !core.canSave();

/** the base for merging the folder's version: its lineage's (lineageBase), the base itself where
 *  it stands in for a document gone missing, else none (two-way: never this computer's own
 *  last write, which would make the other computer's version delete and undo what it lacks) */
function baseFor(doc: string, mem: DocMem, rm: Remote): Record<string, unknown> | null {
  const lb = rm.env ? lineageBase(doc, mem, rm.env) : undefined;
  if (lb !== undefined) return lb;
  if (rm.kind === "base") return clone(rm.data);
  if (rm.env && mem.hist.length) note(`${doc}: a version whose lineage isn't known here (by ${rm.env.writer.slice(0, 8)}): merged two-way`);
  return null;
}
/** the versions the folder's version names (itself and its parents) */
const lineageSet = (rm: Remote): Set<string> => new Set(rm.env ? [D.versionId(rm.env), ...(rm.env.parents || [])] : []);

function phaseB(remotes: Map<string, Remote>, copies: Map<string, Copy[]>, me: string, waiting: string[]): PhaseB {
  const cfg = CFG!;
  DIRTY_AT = 0;
  const plans: Plan[] = [];
  const out: PhaseB = { plans, deferred: false, applied: false, moved: null, addons: [], newMoves: null };
  const roundNow = Date.now();

  // one document that isn't the state: the moves journal, an addon's store (`post`: the
  // document's own rules on the merged data: the journal's length)
  const dataDoc = (doc: string, local: Record<string, unknown>, set: (d: Record<string, unknown>) => void,
                   post?: (d: Record<string, unknown>) => Record<string, unknown>) => {
    const rm = remotes.get(doc);
    if (!rm || rm.kind === "skip") return;
    const mem = memOf(doc);
    const plan: Plan = { doc, remote: rm, publish: null, base: {}, baseR: null, carry: [], conflicts: [], settled: [], parents: [], copies: [] };
    let cur = local;
    const cleanVids: string[] = [], cleanParents: string[] = [];
    const merge = (base: Record<string, unknown> | null, remote: Record<string, unknown> | null, src: string) => {
      const m = S.mergeDoc(doc, base ? S.flatDoc(doc, base) : null, S.flatDoc(doc, cur), remote ? S.flatDoc(doc, remote) : null,
                           { applicable: () => true, resolutions: resolutionsFor(doc, src) });
      if (m.toLocal.length) cur = S.unflatten(m.local);
      for (const k of m.settled) plan.settled.push({ src, key: k });
      return m;
    };
    const named = lineageSet(rm);
    for (const cp of copies.get(doc) || []) {
      const m = merge(lineageBase(doc, mem, cp.env) ?? (cp.own ? cp.data : null), cp.data, cp.file);
      for (const c of m.conflicts) plan.conflicts.push({ src: cp.file, c, at: cp.env.written_at, writer: cp.env.writer });
      plan.copies.push({ file: cp.file, clean: !m.conflicts.length, named: named.has(D.versionId(cp.env)) });
      if (!m.conflicts.length) { cleanVids.push(D.versionId(cp.env)); cleanParents.push(...(cp.env.parents || [])); }
    }
    const remote = rm.kind === "absent" ? null : rm.data;
    const m = merge(baseFor(doc, mem, rm), remote, "");
    for (const c of m.conflicts) plan.conflicts.push({ src: "", c, at: rm.env?.written_at || "", writer: rm.env?.writer || "" });
    let merged = S.unflatten(m.merged);
    plan.base = S.unflatten(m.base);
    if (post) {
      cur = post(cur);
      merged = post(merged);
      plan.base = post(plan.base);
    }
    // a clean copy the folder's version doesn't name goes out only once a write names it
    const unnamed = plan.copies.some((c) => c.clean && !c.named);
    plan.publish = !remote || m.toRemote.length || rm.kind === "base" || unnamed || (post && canonical(merged) !== canonical(remote)) ? merged : null;
    plan.baseR = remote ? conflictBase(doc, remote, m.conflicts) : null;
    plan.parents = lineageOf(doc, mem, rm, cleanVids, cleanParents);
    if (canonical(cur) !== canonical(local)) set(cur);
    plans.push(plan);
  };

  // the moves journal first: other computers' moves make the records here follow before
  // files.json is merged (the music side changes the live state: the copy below is made after)
  if (cfg.scope.files) {
    const had = new Set(Object.keys(MOVES.m));
    dataDoc(D.DOC.moves, clone(MOVES) as any, (d) => { out.newMoves = d as unknown as MovesData; },
            (d) => S.movesDoc(journal(S.movesList(d), [])) as unknown as Record<string, unknown>);
    // other computers' entries new here (after a start: all of them; the music side keeps what
    // it applied and skips it); while busy (busyNow) they wait for the next round
    const theirs = S.movesList(out.newMoves || MOVES).filter((e) => e.machine !== me && (!MOVES_HANDED || !had.has(S.moveRecordId(e))));
    if (MUSIC.applyRemoteMoves && !busyNow()) {
      if (!theirs.length) MOVES_HANDED = true;
      else {
        backupBeforeSync();
        APPLYING = true;
        try {
          const r: any = MUSIC.applyRemoteMoves(theirs, { resolve: resolveKey });
          out.moved = { applied: Number(r?.applied) || 0, deferred: Number(r?.deferred) || 0, skipped: Number(r?.skipped) || 0 };
          MOVES_HANDED = true;
        } catch (e: any) { note(`moves not applied: ${e?.message || e}`); }
        finally { APPLYING = false; }
      }
    }
  }

  const st = stateCopy();
  const sigBefore = touchedSig(st);
  const prefs0 = core.getPrefs();
  const prefs: Record<string, unknown> = clone(prefs0);
  const prefsBefore = prefsSig(prefs);
  /** playlists the collection's index brought in this round (made from their document) */
  const added = new Set<string>();

  const ctx = codecCtx(st);
  // the path keys of every tracks / files version merged now, resolved once
  const keyDocs: [string, unknown][] = [];
  for (const d of [D.DOC.tracks, D.DOC.files]) {
    const rm = remotes.get(d);
    if (rm?.data) keyDocs.push([d, rm.data]);
    for (const c of copies.get(d) || []) keyDocs.push([d, c.data]);
  }
  // the moves journal as merged above: where it took each path key's file. Its keys are resolved
  // too: whether a move has reached this computer is read from where they are here (applyDoc)
  const moved = S.movedAway(S.movesList(out.newMoves || MOVES));
  const movedKey = (k: string): string | null => moved.get(k) ?? null;
  const docKeys = S.keysIn(keyDocs), keys = new Set(docKeys);
  for (const [from, to] of moved) { keys.add(from); keys.add(to); }
  const resolved = S.resolveKeys(keys, { platform: PLATFORM, roots: ctx.roots, list: listing,
    hints: S.hintsOf(remotes.get(D.DOC.files)?.data), info: ctx.info, aliases: ALIASES });
  const dc = S.dormantCounts(new Map([...resolved].filter(([k]) => docKeys.has(k))));
  DORMANT_FILES = dc.unmapped + dc.missing + dc.ambiguous;
  const playlistData = (u: string) => { const r = remotes.get(D.playlistDoc(u)); return r && r.kind === "ok" ? r.data : null; };
  let enc: S.Encoded | null = null;
  let same: S.SamePlaylists | undefined;
  /** the bases, and for a playlist taken over or brought in from the folder in this round (never
   *  synced here) its document: a secret another computer shared stays there */
  const bases = (): Map<string, unknown> => {
    const m = basesMap();
    for (const u of [...(same?.adopted || []), ...added]) { const d = D.playlistDoc(u), data = playlistData(u); if (!m.has(d) && data) m.set(d, data); }
    return m;
  };
  const there = new Map<string, unknown>([...remotes].filter(([, r]) => r.kind === "ok").map(([d, r]) => [d, r.data]));
  const encoded = (): S.Encoded => enc || (enc = S.encodeAll(st, prefs, { ...codecCtx(st), moved: movedKey }, bases(), there));
  const env = (rm: Remote): S.ApplyEnv => ({ ...codecCtx(st), moved: movedKey, resolved, origins: encoded().origins, isDir, playlistData,
                                            keysLocal: keysLocal(prefs), keysOk: rm.keysOk });
  const patchPrefs = (p: Record<string, unknown> | null) => {
    if (!p) return;
    for (const [k, v] of Object.entries(p)) { if (v === undefined) delete prefs[k]; else prefs[k] = v; }
  };

  // one document of the state (settings, collection, a playlist, tracks, files)
  const stateDoc = (doc: string) => {
    const rm = remotes.get(doc);
    if (!rm || rm.kind === "skip") return;
    // a set of shortcuts without "$v" whose writer isn't known yet: the document waits (never guessed);
    // a newer format's set doesn't: the rest merges, the set passes through (reconcileDoc)
    if (rm.kind === "ok" && rm.keysWait && D.docKind(doc) === "settings") { waiting.push(doc + ":writer"); return; }
    const mem = memOf(doc);
    const plan: Plan = { doc, remote: rm, publish: null, base: {}, baseR: null, carry: [], conflicts: [], settled: [], parents: [], copies: [] };
    // sharing off: merged as if this computer's own links were out of the folder already (also after
    // a join without bases, where they would read as differences to ask about, or stay)
    const without = <T extends Record<string, unknown> | null>(d: T): T =>
      cfg.private_links !== "accepted" && d ? (S.withoutOwnSecrets(doc, d, ownSecret) ?? d) as T : d;
    // conflict copies first: what they say comes in as this computer's own change, then goes out
    const cleanVids: string[] = [], cleanParents: string[] = [];
    const named = lineageSet(rm);
    for (const cp of copies.get(doc) || []) {
      const cbase = without(lineageBase(doc, mem, cp.env) ?? (cp.own ? cp.data : null));
      const local = encoded().docs.get(doc) ?? null;
      if (!local) continue;
      const r = S.reconcileDoc({ doc, st, prefs, base: cbase, local: clone(local), remote: without(cp.data), resolutions: resolutionsFor(doc, cp.file), env: env(rm), same });
      noteLocal(mem, r, !!cbase, roundNow);
      patchPrefs(r.apply.prefs);
      if (r.apply.applied.length) enc = null;
      for (const c of r.conflicts) plan.conflicts.push({ src: cp.file, c, at: cp.env.written_at, writer: cp.env.writer });
      for (const k of r.merge.settled) plan.settled.push({ src: cp.file, key: k });
      plan.copies.push({ file: cp.file, clean: !r.conflicts.length, named: named.has(D.versionId(cp.env)) });
      if (!r.conflicts.length) { cleanVids.push(D.versionId(cp.env)); cleanParents.push(...(cp.env.parents || [])); }
    }
    const local = encoded().docs.get(doc) ?? null;
    if (!local && D.docKind(doc) === "playlist") return;   // the library went away meanwhile
    const there = rm.kind === "absent" ? null : rm.data;
    const remote = without(there);
    let base = without(baseFor(doc, mem, rm));
    // a playlist made from its document this round: that document is what it started from
    if (!base && remote && D.docKind(doc) === "playlist" && added.has(doc.slice(doc.lastIndexOf("/") + 1))) base = clone(remote);
    let resolutions = resolutionsFor(doc, "");
    if (!base && remote && cfg.bulk && cfg.bulk !== "ask") {
      // the first merge after joining: the user's one answer for every difference
      const dry = S.mergeDoc(doc, null, S.flatDoc(doc, local || {}), S.flatDoc(doc, remote),
        { applicable: (p, v) => S.applicable(doc, st, p, v, env(rm)), carry: new Map(mem.carry) });
      resolutions = new Map(resolutions);
      for (const c of dry.conflicts) resolutions.set(c.key, { pick: cfg.bulk === "keep_local" ? "local" : "remote", ...c.sigs });
    }
    const r = S.reconcileDoc({ doc, st, prefs, base, local: clone(local || {}), remote: remote ? clone(remote) : null,
                               carry: new Map(mem.carry), resolutions, env: env(rm), same });
    noteLocal(mem, r, !!base, roundNow);
    patchPrefs(r.apply.prefs);
    for (const id of r.apply.libraries.added) { const l = st.libraries.find((x) => x.id === id); if (l?.uid) added.add(l.uid); }
    if (r.apply.applied.length || r.apply.libraries.added.length || r.apply.libraries.removed.length) enc = null;
    // (a clean copy the folder's version doesn't name goes out only once a write names it)
    // (a link of this computer cut out above: written even when nothing else changed)
    plan.publish = rm.kind === "base" || remote !== there || (!r.publish && plan.copies.some((c) => c.clean && !c.named)) ? S.unflatten(r.merge.merged) : r.publish;
    plan.base = r.base;
    // (the folder's version as it really was: a later version written from it merges against that)
    plan.baseR = there ? conflictBase(doc, there, r.conflicts) : null;
    plan.carry = [...r.carry.entries()];
    for (const c of r.conflicts) plan.conflicts.push({ src: "", c, at: rm.env?.written_at || "", writer: rm.env?.writer || "" });
    for (const k of r.merge.settled) plan.settled.push({ src: "", key: k });
    plan.parents = lineageOf(doc, mem, rm, cleanVids, cleanParents);
    plans.push(plan);
  };

  // one SoundCloud playlist once: joined before the documents are merged (every round: an older
  // DJ HQ on another computer can bring a duplicate back). A document this computer put there itself
  // for one that didn't come counts as one that isn't here (DocMem.stood_in). First, a join made
  // before a link change of another computer arrived is undone (unjoinLate), whether or not the
  // collection document is here: the playlist's own document is merged without it too
  const coll = remotes.get(D.DOC.collection);
  /** the joins to remember once this round's changes are in */
  let joins: S.JoinRecord[] | null = null;
  if (cfg.scope.playlists) {
    // the versions this round's merge takes in: none while the document itself isn't here (stateDoc)
    const versions = (u: string) => {
      const doc = D.playlistDoc(u), rm = remotes.get(doc), data = playlistData(u);
      if (!rm || rm.kind === "skip") return [];
      return [...(data ? [data] : []), ...(copies.get(doc) || []).map((c) => c.data)];
    };
    const had = new Set(st.libraries.map((l) => l.uid));
    joins = S.unjoinLate(st, JOINED.filter((r) => roundNow - r.at < JOIN_KEEP_MS), versions);
    const apart = new Set(st.libraries.map((l) => l.uid!).filter((u) => !had.has(u)));
    // while a conflict copy waits that names another playlist, its playlist joins none either: the
    // next round would bring the other one back again, and so on until the user answers
    for (const [doc, list] of copies) {
      if (D.docKind(doc) !== "playlist") continue;
      const u = doc.slice(doc.lastIndexOf("/") + 1), d: any = st.libraries.find((l) => l.uid === u) ?? playlistData(u);
      const key = d && core.libraryKey({ url: d.url, playlist: d.playlist ?? d.snapshot?.playlist });
      if (key && list.some((c) => S.namesAnother(c.data, key))) apart.add(u);
    }
    if (coll && coll.kind !== "skip") {
      same = out.same = S.joinSame(st, { apart, base: baseFor(D.DOC.collection, memOf(D.DOC.collection), coll),
                                         remote: coll.kind === "absent" ? null : coll.data,
                                         env: { ...env(coll), playlistData: (u) => memOf(D.playlistDoc(u)).stood_in ? null : playlistData(u) } });
      for (const [gone, { kept, ids }] of same.took) {
        const lib = st.libraries.find((l) => l.uid === kept), key = lib && core.libraryKey(lib);
        if (key && !joins.some((r) => r.gone === gone && r.kept === kept)) joins.push({ gone, kept, key, ids, at: roundNow });
      }
    }
    enc = null;
  }

  if (cfg.scope.settings) stateDoc(D.DOC.settings);
  if (cfg.scope.playlists) {
    stateDoc(D.DOC.collection);
    for (const l of [...st.libraries]) if (isUid(l.uid) && syncsLibrary(l)) stateDoc(D.playlistDoc(l.uid!));
    // sharing off: this computer's secrets leave the documents it has no playlist for any more too
    // (a playlist joined into another or removed: no merge writes those again)
    if (cfg.private_links !== "accepted") {
      const here = new Set(st.libraries.map((l) => l.uid && D.playlistDoc(l.uid)));
      for (const [doc, rm] of remotes) {
        if (D.docKind(doc) !== "playlist" || rm.kind !== "ok" || here.has(doc)) continue;
        // (nowhere: not in the index either, so also what it had taken back before)
        const nowhere = coll?.kind === "ok" && !indexNames(coll.data!, doc);
        const data = S.withoutOwnSecrets(doc, rm.data!, nowhere ? ownOrWithdrawn : ownSecret);
        const mem = memOf(doc);
        if (data) plans.push({ doc, remote: rm, publish: data, base: data, baseR: rm.data, carry: mem.carry, conflicts: [], settled: [],
                               parents: lineageOf(doc, mem, rm, [], []), copies: [] });
      }
    }
    stateDoc(D.DOC.tracks);
  }
  if (cfg.scope.files) stateDoc(D.DOC.files);
  if (cfg.scope.settings) for (const a of addonStore.stores())
    dataDoc(D.addonDoc(a.sid), a.get(), (d) => { out.addons.push({ sid: a.sid, data: d }); });

  // commit: one replaceState, one preferences patch
  const changed = touchedSig(st) !== sigBefore;
  const prefsChanged = prefsSig(prefs) !== prefsBefore;
  const side = out.addons.length > 0 || !!out.newMoves;
  if ((changed || prefsChanged || side) && busyNow()) { out.deferred = true; return out; }
  if (changed || prefsChanged) {
    backupBeforeSync(!!same?.joined.size);
    APPLYING = true;
    try {
      if (changed) core.replaceState(st);
      if (prefsChanged) {
        const patch: Record<string, unknown> = {};
        for (const k of [...S.SHARED_PREFS, "keys"]) if (canonical(prefs[k] ?? null) !== canonical(prefs0[k] ?? null)) patch[k] = prefs[k];
        core.setPrefs(patch);
      }
    } finally { APPLYING = false; }
  }
  // (only now: a round that was deferred or failed remembers nothing)
  if (joins && canonical(joins) !== canonical(JOINED)) { JOINED = joins; saveJoined(); }
  if (out.newMoves) { MOVES = out.newMoves; saveMoves(); }
  for (const a of out.addons) { const s = addonStore.stores().find((x) => x.sid === a.sid); if (s) { try { s.replace(a.data); } catch (e) { note(`addon store ${a.sid}: ${e}`); } } }
  if (changed || prefsChanged || out.addons.length || out.moved?.applied) {
    out.applied = true;
    DATA_GEN++;
    DATA_CHANGED_AT = nowIso();
  }
  return out;
}

/** backups/<time>-before-sync.djhq.db before the first change a sync makes in BACKUP_EVERY_MS,
 *  and (`now`) before playlists are joined; the newest BACKUP_KEEP are kept. Throws (nothing is
 *  applied without one). */
function backupBeforeSync(now = false): void {
  const cfg = CFG!;
  if (!now && cfg.last_backup && Date.now() - cfg.last_backup < BACKUP_EVERY_MS) return;
  const dir = path.join(DATA, "backups");
  try {
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date(), z = (n: number) => String(n).padStart(2, "0");
    let st = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
    for (let n = 2; fs.existsSync(path.join(dir, `${st}-before-sync.djhq.db`)); n++) st = st.replace(/-\d+$/, "") + "-" + n;
    core.backupDb(path.join(dir, `${st}-before-sync.djhq.db`));
  } catch (e: any) {
    throw fail("sync_backup_failed", 500, { error: String(e?.message || e) }, "DJ HQ couldn't save a copy of its data before applying changes from the sync folder");
  }
  cfg.last_backup = Date.now();
  saveConfig();
  const all = fs.readdirSync(dir).filter((f) => /-before-sync\.djhq\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* next time */ } }
}

/** machines/<id> for this computer, when it says something new (or at start, quit and after a publish) */
async function writeMachine(dir: string, id: string, published: boolean): Promise<void> {
  const known = new Set<string>(S.localRoots(core.STATE).map((r) => r.uid));
  if (isObj(REMOTE_COLL?.roots)) for (const u of Object.keys(REMOTE_COLL!.roots)) if (isUid(u)) known.add(u);
  const settings: any = core.STATE.settings || {};
  // the version of each document this computer has now (the others keep its base, see pushHist)
  const synced: Record<string, string> = {};
  for (const [doc, m] of MEM) if (inScope(doc) && D.docKind(doc) !== "machine" && m.hist[0]) synced[doc] = m.hist[0].vid;
  const data = S.encodeMachine(core.STATE, { name: hostName(), platform: PLATFORM, app_version: APP_VERSION, known: [...known].sort(), cloud: CLOUD,
    ...(core.STATE.inbox_dir ? { inbox_dir: core.STATE.inbox_dir } : {}),
    capabilities: { rekordbox: !!settings.rekordbox?.on, keys_v2: true, addons: addonStore.stores().length > 0 }, synced });
  const sig = canonical({ ...data, last_seen: undefined });
  if (!PRESENCE_DUE && !published && sig === MACHINE_WRITTEN && MACHINES.has(id)) return;
  const doc = D.machineDoc(id);
  const was = MACHINES.get(id)?.env;
  const env = D.makeEnvelope(doc, data, { rev: (was?.rev ?? 0) + 1, writer: id });
  const w = await D.writeDoc(dir, env, io());
  if (w.state === "ok") { MACHINE_WRITTEN = sig; PRESENCE_DUE = false; MACHINES.set(id, { data, env }); }
}

/** what the poll compares: names, sizes and times of the folder's files */
const scanSig = (scan: D.FolderScan): string =>
  JSON.stringify([scan.docs.map((d) => [d.file, d.size, d.mtimeMs]), scan.copies.map((c) => [c.file, D.versionId(c.env)]), scan.stubs.map((s) => s.file),
                  scan.unreadable.map((u) => u.file), scan.manifests.map((m) => m.file), scan.variants.map((v) => v.file)]);
/** the manifest's size and time (the listing leaves it out): a manifest that goes away or comes back */
async function manifestSig(dir: string): Promise<string> {
  try {
    const st = await Promise.race([FS.stat(path.join(dir, D.MANIFEST_FILE)),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), IO_TIMEOUT_MS).unref())]);
    return `|${st.size}:${st.mtimeMs}`;
  } catch (e: any) { return "|" + (e?.code || "?"); }
}
async function folderSig(dir: string): Promise<string> { return scanSig(await D.listFolder(dir, io())) + await manifestSig(dir); }

// ---------------- state for the page ----------------

function computeState(): void {
  if (!CFG?.enabled) { STATE_NAME = "off"; return; }
  if (newComputerPending()) { STATE_NAME = "error"; ERROR = "sync_new_computer"; return; }
  const unresolved = unresolvedCount();
  if (ERROR) STATE_NAME = "error";
  else if (LAST_FOLDER === "update_needed" || WAITING_DOCS.some((w) => w.endsWith(":newer"))) STATE_NAME = "paused_update";
  else if (LAST_FOLDER === "offline" || LAST_FOLDER === "no_folder") STATE_NAME = "waiting_drive";
  else if (LAST_FOLDER === "not_downloaded" || LAST_FOLDER === "partial"
           || WAITING_DOCS.some((w) => /:(not_downloaded|partial|missing)$/.test(w))) STATE_NAME = "not_downloaded";
  else if (READ_ONLY) STATE_NAME = "read_only";
  else if (unresolved) STATE_NAME = "conflicts";
  else if (RUNNING || DIRTY_AT || DETAIL === "sync_deferred") STATE_NAME = "syncing";
  else STATE_NAME = "synced";
}
/** the queued conflicts the user has chosen for (on the values they still have) */
function chosenIds(): Set<string> {
  const res = new Map(QUEUE.resolutions.map((r) => [qid(r.doc, r.key, r.src), r]));
  const out = new Set<string>();
  for (const i of QUEUE.items) { const r = res.get(i.id); if (r && r.local === i.sigs.local && r.remote === i.sigs.remote) out.add(i.id); }
  return out;
}
function unresolvedCount(): number {
  const chosen = chosenIds();
  return QUEUE.items.filter((i) => !chosen.has(i.id)).length;
}

/** the music side's leases (status.locks): a slow sync folder never holds the status up (the
 *  last answer stands in) */
async function musicLocks(): Promise<unknown[]> {
  if (!MUSIC.locksStatus || !syncFolder()) return (LAST_LOCKS = []);
  try {
    const r = await Promise.race([Promise.resolve(MUSIC.locksStatus()),
      new Promise<null>((res) => setTimeout(() => res(null), Math.min(IO_TIMEOUT_MS, 1500)).unref())]);
    if (Array.isArray(r)) LAST_LOCKS = r;
  } catch { /* the last answer */ }
  return LAST_LOCKS;
}
/** GET /api/sync/status (docs/arch/sync/api.md) */
export async function status(): Promise<Record<string, unknown>> {
  const locks = await musicLocks();
  computeState();
  const me = machineInfo();
  const enabled = !!CFG?.enabled;
  // asked only while sync is on: off, nothing writes as this computer
  const asking = enabled && newComputerPending();
  const machines: Record<string, unknown>[] = [];
  if (enabled && me) {
    const mine = MACHINES.get(me.id)?.data;
    machines.push({ id: me.id, name: me.name, platform: PLATFORM, app_version: APP_VERSION, last_seen: mine?.last_seen || nowIso(), self: true });
  }
  if (enabled) for (const [id, m] of MACHINES) if (id !== me?.id)
    machines.push({ id, name: m.data.name, platform: m.data.platform, app_version: m.data.app_version, last_seen: m.data.last_seen, self: false });
  const mapped = new Set(S.localRoots(core.STATE).map((r) => r.uid));
  const dormantRoots: Record<string, unknown>[] = [];
  if (enabled && isObj(REMOTE_COLL?.roots)) for (const [uid, r] of Object.entries(REMOTE_COLL!.roots as Record<string, any>)) {
    if (!isUid(uid) || mapped.has(uid)) continue;
    let hint: Record<string, unknown> | null = null;
    const others = [...MACHINES.entries()].filter(([id]) => id !== me?.id).sort((a, b) => a[1].data.last_seen < b[1].data.last_seen ? 1 : -1);
    for (const [, m] of others) {
      const mr: any = m.data.roots?.[uid];
      if (isObj(mr) && typeof mr.path === "string") { hint = { machine: m.data.name, path: mr.path, ...(isObj(mr.cloud) ? { cloud: mr.cloud } : {}) }; break; }
    }
    dormantRoots.push({ uid, label: typeof r?.label === "string" ? r.label : "", hint });
  }
  let cloudOnly: Record<string, number> = {};
  try { cloudOnly = (enabled && MUSIC.cloudOnlyCounts?.()) || {}; } catch { /* none */ }
  let links = 0;
  try { links = S.hasPrivateLinks(core.STATE); } catch { /* none */ }
  return {
    enabled,
    folder: CFG?.dir ?? null,
    provider: CFG ? C.cloudOf(CFG.dir, CLOUD)?.provider ?? null : null,
    state: STATE_NAME,
    ...(STATE_NAME === "error" && ERROR ? { error: ERROR } : {}),
    last_sync: CFG?.last_sync ?? null,
    machine: me ? { id: me.id, name: me.name, platform: me.platform } : null,
    new_computer: asking,
    ...(asking ? { new_computer_names: { was: shortName(store.machineInfo().hostname), now: hostName() } } : {}),
    machines,
    conflicts: unresolvedCount(),
    scope: CFG?.scope ?? normScope(null),
    private_links: CFG?.private_links ?? "unset",
    dormant: { roots: dormantRoots, files: enabled ? DORMANT_FILES : 0 },
    locks,
    cloud_only: cloudOnly,
    // additions (docs/arch/sync/api.md)
    data_gen: DATA_GEN,
    data_changed_at: DATA_CHANGED_AT,
    detail: DETAIL,
    private_links_count: links,
    syncing: !!RUNNING,
    pending: !!DIRTY_AT,
    read_only: READ_ONLY,
    waiting: enabled ? WAITING_DOCS : [],
    profile_id: CFG?.profile_id ?? null,
    log: RECENT.slice(0, 20),
  };
}
/** the sync's part of every view (/api/state …): the shell reloads its data when gen moves */
function viewInfo(): Record<string, unknown> | null {
  if (!CFG?.enabled) return null;
  computeState();
  return { state: STATE_NAME, gen: DATA_GEN, conflicts: unresolvedCount() };
}
export const syncState = (): SyncStateName => { computeState(); return STATE_NAME; };
/** the sync folder ("…/DJ HQ Sync") while sync is on, else null (also while "is this another
 *  computer?" waits for an answer: the machine id may be another computer's too) */
export const syncFolder = (): string | null => CFG?.enabled && !newComputerPending() ? CFG.dir : null;
/** the names of the user's computers (machines/*.json, this one too) */
/** the root uids another computer has a folder for (its machine document), while sync is on */
export function sharedRoots(): string[] {
  if (!syncFolder()) return [];
  const me = myId(), out = new Set<string>();
  for (const [id, m] of MACHINES) if (id !== me && isObj(m.data.roots))
    for (const [u, r] of Object.entries(m.data.roots)) if (isUid(u) && isObj(r)) out.add(u);
  return [...out];
}
export function machineNames(): string[] {
  const me = machineInfo();
  const names = new Set<string>(me && syncFolder() ? [me.name] : []);
  if (syncFolder()) for (const [, m] of MACHINES) if (m.data.name) names.add(m.data.name);
  return [...names];
}

// ---------------- triggers ----------------

/** a save happened (core's save hook): push soon, debounced */
export function markDirty(): void {
  if (APPLYING || !CFG?.enabled || DISABLING) return;
  const now = Date.now();
  if (!DIRTY_AT) DIRTY_AT = now;
  const due = Math.min(now + DEBOUNCE_MS, DIRTY_AT + MAX_WAIT_MS);
  if (PUSH_TIMER) clearTimeout(PUSH_TIMER);
  PUSH_TIMER = setTimeout(() => { PUSH_TIMER = null; pushIfChanged(); }, Math.max(0, due - now));
  PUSH_TIMER.unref?.();
}
function pushIfChanged(): void {
  if (!CFG?.enabled) return;
  let sig = "";
  try { sig = localSig(); } catch { /* go anyway */ }
  if (sig && sig === LAST_LOCAL_SIG && STATE_NAME === "synced") { DIRTY_AT = 0; computeState(); return; }
  void runRound("push");
}
function scheduleRetry(ms: number): void {
  if (PULL_TIMER) clearTimeout(PULL_TIMER);
  PULL_TIMER = setTimeout(() => { PULL_TIMER = null; void runRound("retry"); }, ms);
  PULL_TIMER.unref?.();
}
/** pull now-ish (the window got the focus, the folder changed): a round unless one just ran */
export function pull(reason = "pull"): void {
  if (!CFG?.enabled || DISABLING) return;
  if (reason === "focus" && Date.now() - LAST_ROUND_AT < 10000) return;
  if (PULL_TIMER) clearTimeout(PULL_TIMER);
  PULL_TIMER = setTimeout(() => { PULL_TIMER = null; void runRound(reason); }, 300);
  PULL_TIMER.unref?.();
}
async function poll(): Promise<void> {
  if (!CFG?.enabled || RUNNING || DISABLING) return;
  if (STATE_NAME !== "synced" && STATE_NAME !== "conflicts") return void runRound("poll");
  let sig = "";
  try { sig = await folderSig(CFG.dir); } catch { return void runRound("poll"); }
  if (sig !== FOLDER_SIG) void runRound("poll");
}
function startTimers(): void {
  stopTimers();
  if (!CFG?.enabled) return;
  POLL_TIMER = setInterval(() => { void poll(); }, POLL_MS);
  POLL_TIMER.unref?.();
  // a hint only: watching a cloud folder is unreliable (network mounts)
  try {
    let t: NodeJS.Timeout | null = null;
    WATCHER = fs.watch(CFG.dir, { recursive: true }, () => {
      if (APPLYING) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => { t = null; if (!RUNNING) void poll(); }, WATCH_MS);
      t.unref?.();
    });
    WATCHER.on("error", () => { try { WATCHER?.close(); } catch { /* closed */ } WATCHER = null; });
  } catch { WATCHER = null; }
}
function stopTimers(): void {
  for (const t of [PUSH_TIMER, PULL_TIMER, START_TIMER]) if (t) clearTimeout(t);
  if (POLL_TIMER) clearInterval(POLL_TIMER);
  PUSH_TIMER = PULL_TIMER = POLL_TIMER = START_TIMER = null;
  try { WATCHER?.close(); } catch { /* closed */ }
  WATCHER = null;
}

// ---------------- life cycle ----------------

export function init(o: InitOptions): void {
  DATA = o.dataDir;
  PACKAGED = !!o.packaged || __dirname.includes("app.asar");
  readKnobs();
  FS = folderFs();
  if (o.enqueue) ENQUEUE = o.enqueue;
  RB = o.rekordbox || null;
  CFG = loadConfig();
  MEM.clear();
  MEM_SAVED.clear();
  HELD.clear();
  const q = readJson(queueFile());
  QUEUE = isObj(q) && Array.isArray(q.items) && Array.isArray(q.resolutions) ? { v: 1, items: q.items, resolutions: q.resolutions } : { v: 1, items: [], resolutions: [] };
  ALIASES = S.Aliases.from(readJson(aliasesFile()), PLATFORM);
  MOVES = S.movesDoc(S.movesList(readJson(movesFile())));
  MOVES_HANDED = false;
  loadOwnLinks();
  JOINED = loadJoined();
  core.setSaveHook(markDirty);
  // a configuration import mapped a root to another folder: the local paths of the shared keys go with it
  // (else the key of a file under the new folder would be minted again, and the folder's record lost)
  core.setRootsMovedHook((moves) => { if (ALIASES.moveUnder(moves)) saveAliases(); markDirty(); });
  core.setRootGuard(rootGuard);
  core.setSyncView(viewInfo);
  addonStore.onDirty(markDirty);
  claimOriginals();
  computeState();
  tellMusic();
  if (CFG?.enabled) {
    startTimers();
    PRESENCE_DUE = true;
    START_TIMER = setTimeout(() => { START_TIMER = null; void cloudRoots().then(() => runRound("start")); }, 800);
    START_TIMER.unref?.();
  }
}
/** "Originals after conversion" is each computer's own, and was shared once: a "trash" or "delete"
 *  found here with sync on may be another computer's choice, so at the first start it goes back to
 *  keeping and says so. The mark (originals_local) keeps this from running again. */
function claimOriginals(): void {
  const s = core.STATE.settings;
  if (!s?.originals || s.originals_local) return;
  if (CFG?.enabled && (s.originals === "trash" || s.originals === "delete")) {
    s.originals = "keep";
    notices.add({ kind: "originals_local", tone: "warn" });
  }
  s.originals_local = true;
  core.saveState();
}
/** something is left to send (a change not pushed yet, a round running) */
export const wantsFlush = (): boolean => !!CFG?.enabled && (!!DIRTY_AT || !!RUNNING || !!PUSH_TIMER);
/** The app quits: what changed goes out (and last_seen), at most `ms`. */
export async function flush(ms = 3000): Promise<void> {
  if (!CFG?.enabled) return;
  try { MUSIC.flushMoves?.(); } catch { /* none waiting */ }
  stopTimers();
  PRESENCE_DUE = true;
  const work = (async () => { if (RUNNING) await RUNNING; await runRound("quit"); })();
  await Promise.race([work.catch(() => {}), new Promise((r) => setTimeout(r, ms).unref?.())]);
}
export function stop(): void { stopTimers(); }

// ---------------- what other parts of the app use ----------------

/** this module as the music side's provider (syncmusic.SyncProvider) */
const PROVIDER: SyncProvider = {
  syncFolder: () => syncFolder(),
  machineInfo: () => machineInfo(),
  publishMoves: (entries) => publishMoves(entries),
  machineNames: () => machineNames(),
  sharedRoots: () => sharedRoots(),
  applyInQueue: (fn) => applyInQueue(fn),
};
/** the music side's moves that waited, tried again as a round applies them: in the request
 *  queue, not while busy, only while sync is on (false: not now) */
async function applyInQueue(fn: (o: { resolve?: (key: string) => string | null }) => void): Promise<boolean> {
  if (!CFG?.enabled || DISABLING || busyNow()) return false;
  return ENQUEUE(async () => {
    if (!CFG?.enabled || DISABLING || busyNow()) return false;
    APPLYING = true;
    let ok = false;
    try { fn({ resolve: resolveKey }); ok = true; }
    catch (e: any) { note(`moves not applied: ${e?.message || e}`); }
    finally { APPLYING = false; }
    if (ok) markDirty();   // the records that followed go out with the next push (none changed: nothing written)
    return ok;
  });
}
/** Wire the music side in (server.ts, once, after init): setMusicHooks(syncmusic, syncfiles).
 *  null: unwired (tests). It is told of sync on / off, the folder and the machine id from then on. */
export function setMusicHooks(music: MusicHooks | null, journalRules?: JournalHooks | null): void {
  if (MUSIC.setSyncProvider && MUSIC !== music) { try { MUSIC.setSyncProvider(null); } catch { /* gone */ } }
  MUSIC = music || {};
  JOURNAL = journalRules || {};
  MOVES_HANDED = false;
  LAST_LOCKS = [];
  PROVIDER_SIG = null;
  tellMusic();
}
/** the music side follows sync on / off, another folder or machine id (syncmusic.setSyncProvider:
 *  sync off lets go of this computer's leases, sync on clears its leftovers) */
function tellMusic(): void {
  if (!MUSIC.setSyncProvider) return;
  const sig = JSON.stringify([syncFolder(), syncFolder() ? myId() : ""]);
  if (sig === PROVIDER_SIG) return;
  const was = PROVIDER_SIG;
  PROVIDER_SIG = sig;
  try {
    // another folder or machine id while on: the leases taken before go first
    if (was && JSON.parse(was)[0] && JSON.parse(sig)[0]) MUSIC.setSyncProvider(null);
    MUSIC.setSyncProvider(PROVIDER);
  } catch (e: any) { note(`music side: ${e?.message || e}`); }
}
/** the journal's rules: the music side's (syncfiles.appendMoves) when wired, the same built in */
function journal(list: MoveEntry[], add: MoveEntry[]): MoveEntry[] {
  const clean = (e: unknown): MoveEntry | null => {
    const c = S.cleanMoveEntry(e);
    if (!c || !JOURNAL.cleanMove) return c;
    try { return JOURNAL.cleanMove(c) ? c : null; } catch { return null; }
  };
  const l = list.map(clean).filter((e): e is MoveEntry => !!e), a = add.map(clean).filter((e): e is MoveEntry => !!e);
  if (JOURNAL.appendMoves) {
    try { return JOURNAL.appendMoves(l, a).map(clean).filter((e): e is MoveEntry => !!e); } catch { /* the built-in rules */ }
  }
  return S.appendMoveEntries(l, a);
}
/** A path key's file on this computer (the music side's resolve): the file it was found as
 *  (an alias), else the key's folder here + its rel; null when the folder isn't here. */
function resolveKey(key: string): string | null {
  return ALIASES.get(key) ?? S.keyPath(key, S.localRoots(core.STATE), PLATFORM);
}
/** the moves journal as this computer has it (shared/moves.json), oldest first */
export function readMoves(): MoveEntry[] { return S.movesList(MOVES); }
/** Moves of music files made here, into the moves journal (shared/moves.json) so the other
 *  computers' records follow: the music side's entries (syncfiles.MoveEntry, path keys), or
 *  [old, new] absolute paths. This computer's machine id goes on each; the journal's rules keep
 *  it short (the newest 500 of 30 days, each once); pushed soon. A no-op (0) while sync is off or
 *  doesn't share files; else how many entries it took. */
export function publishMoves(entries: Array<MoveEntry | [string, string] | { from: string; to: string }>): number {
  if (!syncFolder() || !CFG!.scope.files || !Array.isArray(entries)) return 0;
  const me = myId();
  if (!me) return 0;
  const roots = S.localRoots(core.STATE), P = PLATFORM === "win32" ? path.win32 : path.posix;
  const add: MoveEntry[] = [];
  let at = Date.now();
  for (const x of entries) {
    let e: MoveEntry | null;
    const pair: unknown[] | null = Array.isArray(x) ? x : isObj(x) && typeof x.from === "string" && !x.from.startsWith("@") ? [x.from, x.to] : null;
    if (pair) {
      const [from, to] = pair;
      if (typeof from !== "string" || typeof to !== "string") continue;
      const fk = ALIASES.keyOf(from) ?? S.pathKey(from, roots, PLATFORM), tk = S.pathKey(to, roots, PLATFORM);
      e = S.cleanMoveEntry({ from: fk, to: tk, kind: P.dirname(from) === P.dirname(to) ? "rename" : "move", at: at++, machine: me });
    } else {
      e = S.cleanMoveEntry(isObj(x) ? { ...x, machine: me } : x);
      // the file is known to the others by another key (an alias here): that one moved
      const was = e && S.keyPath(e.from, roots, PLATFORM), k = was ? ALIASES.keyOf(was) : undefined;
      if (e && k && k !== e.to) e = { ...e, from: k };
    }
    if (!e) continue;
    if (ALIASES.get(e.from) !== undefined) ALIASES.delete(e.from);
    add.push(e);
  }
  if (!add.length) return 0;
  MOVES = S.movesDoc(journal(S.movesList(MOVES), add));
  saveMoves();
  saveAliases();
  markDirty();
  return add.length;
}

// ---------------- the routes' work ----------------

/** POST /api/sync/detect */
export async function detect(): Promise<Record<string, unknown>> {
  const cands = await cloudRoots(true);
  const roots = S.localRoots(core.STATE);
  const list = [];
  for (const c of cands) list.push({ provider: c.provider, label: c.label, path: c.path, ...(c.account ? { account: c.account } : {}),
                                     has_profile: await exists(path.join(c.path, D.SYNC_DIR_NAME, D.MANIFEST_FILE)) });
  return { candidates: list, data_dir_in_cloud: !!C.dataDirInCloud(DATA, cands), roots_in_cloud: roots.filter((r) => C.cloudOf(r.path, cands)).map((r) => r.uid) };
}

async function machinesIn(dir: string): Promise<{ id: string; data: S.MachineData }[]> {
  const scan = await D.listFolder(dir, io());
  const out: { id: string; data: S.MachineData }[] = [];
  for (const d of scan.docs) {
    if (D.docKind(d.doc) !== "machine") continue;
    const r = await D.readDoc(dir, d.doc, io());
    if (r.state !== "ok") continue;
    try { S.validateDoc(d.doc, r.env.data); out.push({ id: d.doc.slice("machines/".length), data: r.env.data as S.MachineData }); } catch { /* skipped */ }
  }
  return out;
}

/** POST /api/sync/check {folder} */
export async function check(data: any): Promise<Record<string, any>> {
  let dir: string;
  try { dir = await syncDirOf(data?.folder); } catch (e: any) { return { ok: false, error: e?.code || "sync_folder_none" }; }
  const cloud = await cloudRoots();
  const chk = C.checkSyncFolder(dir, { dataDir: DATA, roots: S.localRoots(core.STATE).map((r) => r.path), cloud });
  if (!chk.ok) return { ok: false, error: chk.code, folder: dir };
  const base = { folder: dir, warnings: chk.warnings, provider: chk.cloud?.provider ?? null };
  const fsr = await D.folderState(dir, io());
  switch (fsr.state) {
    case "no_folder": return { ok: true, ...base, profile: null };
    case "manifest_missing": {
      // DJ HQ Sync without its manifest: empty, it is set up; with documents in it the manifest
      // is still on its way (or gone): never set up over them
      const scan = await D.listFolder(dir, io());
      if (scan.docs.length || scan.copies.length || scan.stubs.length || scan.unreadable.length) return { ok: false, error: "sync_folder_not_ready", ...base };
      return { ok: true, ...base, profile: null };
    }
    case "offline": return { ok: false, error: fsr.why === "ENOENT" ? "sync_folder_not_found" : "sync_folder_offline", ...base };
    case "not_downloaded": case "partial": return { ok: false, error: "sync_folder_not_ready", ...base };
    case "error": case "other_profile": return { ok: false, error: "sync_folder_error", ...base };
    default: {
      const m = fsr.manifest!;
      const access = D.manifestAccess(m);
      const ms = await machinesIn(dir);
      return { ok: true, ...base, profile: {
        machines: ms.map((x) => ({ id: x.id, name: x.data.name, platform: x.data.platform, app_version: x.data.app_version, last_seen: x.data.last_seen })),
        format_version: m.format_version, readable: access !== "update_needed", writable: access === "ok",
        profile_id: m.profile_id, created_at: m.created_at,
      } };
    }
  }
}

function assertCanStart(): { id: string } {
  if (CFG?.enabled) throw fail("sync_already_on", 409);
  if (!core.canSave()) throw fail("store_blocked", 500);
  // another computer's data, and no question while sync is off: a new id, which never makes two
  // computers one
  if (newComputerPending()) takeNewMachineId();
  const me = machineInfo();
  if (!me) throw fail("store_blocked", 500);
  // (starting anew forgets the documents' memory, which may be all there is of the links shared before)
  if (OWN_CARRIED) trySaveOwnLinks();
  if (OWN_CARRIED) throw fail("sync_failed", 500);
  return me;
}
function start(cfg: Config): void {
  CFG = cfg;
  saveConfig();
  ERROR = null; DETAIL = null; LAST_FOLDER = "skipped"; READ_ONLY = false; RETRIES = 0; PRESENCE_DUE = true;
  MOVES_HANDED = false;
  startTimers();
  tellMusic();
}

/** POST /api/sync/enable {folder, scope, private_links}: the first computer makes the folder */
export async function enable(data: any): Promise<Record<string, unknown>> {
  const me = assertCanStart();
  const c = await check(data);
  if (!c.ok) throw fail(c.error || "sync_folder_error", 400, { folder: c.folder });
  if (c.profile) throw fail("sync_has_profile", 409, { folder: c.folder });
  const m = D.newManifest({ machine: me.id });
  try { await D.createFolder(c.folder, m, io()); }
  catch (e: any) { throw fail(e?.code === "sync_folder_has_profile" ? "sync_has_profile" : "sync_folder_error", e?.code === "sync_folder_has_profile" ? 409 : 500, { folder: c.folder }); }
  clearMemory();
  start({ v: 1, enabled: true, dir: c.folder, profile_id: m.profile_id, scope: normScope(data?.scope), private_links: normLinks(data?.private_links),
          synced_before: false, machine_id: me.id, bulk: null, enabled_at: nowIso(), last_sync: null, last_backup: 0, origin: "created" });
  note(`enabled: ${c.folder}`);
  await cloudRoots();
  await runRound("enable");
  return status();
}

/** the shared collection, machine documents and file keys of a folder with a profile (join) */
async function joinContext(folder: unknown): Promise<{ dir: string; profile: any; coll: any; machines: { id: string; data: S.MachineData }[]; keys: Set<string>; files: any; tracks: any }> {
  const c = await check({ folder });
  if (!c.ok) throw fail(c.error || "sync_folder_error", 400, { folder: c.folder });
  if (!c.profile) throw fail("sync_no_profile", 409, { folder: c.folder });
  if (!c.profile.readable) throw fail("sync_update_needed", 409);
  const read = async (doc: string) => {
    const r = await D.readDoc(c.folder, doc, io());
    if (r.state !== "ok") return null;
    try { S.validateDoc(doc, r.env.data); return r.env.data as any; } catch { return null; }
  };
  const coll = await read(D.DOC.collection), tracks = await read(D.DOC.tracks), files = await read(D.DOC.files);
  const keys = S.keysIn([[D.DOC.tracks, tracks || {}], [D.DOC.files, files || {}]]);
  return { dir: c.folder, profile: c.profile, coll, machines: await machinesIn(c.folder), keys, files, tracks };
}
const keysOf = (keys: Set<string>, uid: string) => [...keys].filter((k) => S.parsePathKey(k)?.uid === uid);
async function countMatches(uid: string, dir: string, keys: Set<string>, hints: (k: string) => S.Hint | undefined): Promise<number> {
  const mine = keysOf(keys, uid);
  if (!mine.length || !isDir(dir)) return 0;
  const root: S.LocalRoot = { uid, path: path.resolve(dir), subfolders: true };
  await prelist([root]);
  const r = S.resolveKeys(mine, { platform: PLATFORM, roots: [root], list: listing, hints, info: S.infoFromCache(core.STATE) });
  return [...r.values()].filter((x) => "path" in x).length;
}

/** POST /api/sync/join/plan {folder} */
export async function joinPlan(data: any): Promise<Record<string, unknown>> {
  const j = await joinContext(data?.folder);
  PROBE = { folder: data?.folder, at: Date.now(), keys: j.keys, hints: S.hintsOf(j.files) };
  const cloud = await cloudRoots();
  const local = S.localRoots(core.STATE);
  const remoteRoots: Record<string, any> = isObj(j.coll?.roots) ? j.coll.roots : {};
  const hints = S.hintsOf(j.files);
  const roots: Record<string, unknown>[] = [];
  const proposed = new Map<string, string>();
  const taken = new Set<string>();
  for (const [uid, r] of Object.entries(remoteRoots)) {
    if (!isUid(uid)) continue;
    const label = typeof r?.label === "string" ? r.label : "";
    const others = j.machines.filter((m) => m.id !== myId()).map((m) => ({ m, r: (m.data.roots as any)?.[uid] }))
      .filter((x) => isObj(x.r) && typeof x.r.path === "string")
      .map((x) => ({ machine_name: x.m.data.name, path: x.r.path, ...(isObj(x.r.cloud) ? { cloud: x.r.cloud } : {}) }));
    let p: string | null = local.find((l) => l.uid === uid)?.path ?? null;
    if (!p) { const c = await S.proposeRoot(uid, j.machines.map((m) => m.data), cloud, { platform: PLATFORM, fs: FS, timeoutMs: IO_TIMEOUT_MS }); p = c[0]?.path ?? null; }
    // a folder here with the same name that isn't a shared folder itself (a guess: the layouts may differ)
    if (!p && label) p = local.find((l) => !taken.has(l.path) && !Object.prototype.hasOwnProperty.call(remoteRoots, l.uid)
      && path.basename(l.path).normalize("NFC").toLowerCase() === label.normalize("NFC").toLowerCase())?.path ?? null;
    if (p) { proposed.set(uid, p); taken.add(p); }
    roots.push({ uid, label, others, proposed_path: p, match_count: p ? await countMatches(uid, p, j.keys, hints) : 0 });
  }
  // files that more than one local file could be, with the folders as proposed
  const mapping: S.LocalRoot[] = [...proposed.entries()].map(([uid, p]) => ({ uid, path: path.resolve(p), subfolders: true }));
  await prelist(mapping);
  const resolved = S.resolveKeys(j.keys, { platform: PLATFORM, roots: mapping, list: listing, hints, info: S.infoFromCache(core.STATE) });
  const ambiguous = [...resolved.entries()].filter(([, r]) => "dormant" in r && r.dormant === "ambiguous")
    .map(([key, r]) => ({ key, candidates: ("candidates" in r && r.candidates) || [] })).slice(0, 500);
  const machine = await machineOffer(j.machines, cloud);
  return { roots, files_ambiguous: ambiguous, conflicts_preview: await previewConflicts(j.dir, j.profile.profile_id, proposed), ...(machine ? { machine } : {}) };
}

/** a path of this computer's kind (a Windows path means nothing on a Mac, and back) */
const pathOfHere = (p: string): boolean => PLATFORM === "win32" ? /^([A-Za-z]:[\\/]|\\\\[^\\])/.test(p) : p.startsWith("/");
const samePlace = (a: string, b: string): boolean => {
  const n = (x: string) => { const r = path.resolve(x).normalize("NFC"); return PLATFORM === "win32" || PLATFORM === "darwin" ? r.toLowerCase() : r; };
  return n(a) === n(b);
};
/** What the other computer (the one seen last) has that belongs to one computer only, for the
 *  join to offer (each off unless ticked, docs/arch/sync/ui.md): its downloads folder when that
 *  can be one here (the same folder, on the same kind of system, or the same place in this
 *  computer's cloud drive of that provider), its rekordbox connection when rekordbox's library
 *  is on this computer. Only what this computer doesn't have already; null: nothing to offer. */
async function machineOffer(machines: { id: string; data: S.MachineData }[], cloud: C.CloudRoot[]):
  Promise<{ machine_name: string; inbox_dir: string | null; rekordbox: boolean } | null> {
  const o = machines.filter((m) => m.id !== myId())
    .sort((a, b) => String(b.data.last_seen || "").localeCompare(String(a.data.last_seen || "")))[0];
  if (!o) return null;
  const md: any = o.data, caps: any = isObj(md.capabilities) ? md.capabilities : {}, settings: any = core.STATE.settings || {};
  let inbox: string | null = null;
  if (typeof md.inbox_dir === "string" && pathOfHere(md.inbox_dir) && isDir(md.inbox_dir)) inbox = path.resolve(md.inbox_dir);
  if (!inbox && isObj(md.inbox_cloud)) {
    try { inbox = (await C.proposeRootPath(md.inbox_cloud, cloud, { platform: PLATFORM, fs: FS, timeoutMs: IO_TIMEOUT_MS }))[0]?.path ?? null; }
    catch { inbox = null; }
  }
  if (inbox && samePlace(inbox, core.inboxDir())) inbox = null;   // the one this computer has already
  let rbHere = false;
  try { rbHere = !!RB?.here(); } catch { rbHere = false; }
  const rekordbox = caps.rekordbox === true && !settings.rekordbox?.on && rbHere;
  if (!inbox && !rekordbox) return null;
  return { machine_name: String(md.name || ""), inbox_dir: inbox, rekordbox };
}
/** join/apply's `machine` {inbox_dir, rekordbox}: what was ticked of what the plan offered,
 *  set on this computer only (the offer is worked out again: nothing else is taken) */
async function applyMachine(want: any, machines: { id: string; data: S.MachineData }[]): Promise<void> {
  if (!isObj(want) || !(want.inbox_dir === true || want.rekordbox === true)) return;
  const offer = await machineOffer(machines, await cloudRoots());
  if (!offer) return;
  await ENQUEUE(async () => {
    if (want.inbox_dir === true && offer.inbox_dir) await core.setSettings({ inbox_dir: offer.inbox_dir });
  });
  if (want.rekordbox === true && offer.rekordbox && RB) await ENQUEUE(() => Promise.resolve(RB!.set(true)));
}

/** how many differences the first merge would ask about (every difference without a base; the
 *  links this computer shared into the folder before are none: it takes them back unasked) */
async function previewConflicts(dir: string, profile: string, proposed: Map<string, string>): Promise<number> {
  const st = stateCopy();
  // the folders as they would be mapped
  for (const [uid, p] of proposed) {
    const roots = st.collection?.roots || [];
    const same = roots.find((r) => path.resolve(r.path) === path.resolve(p));
    if (same) same.uid = uid;
    else if (!roots.some((r) => r.uid === uid)) roots.push({ id: "r" + (roots.length + 100), uid, path: path.resolve(p), subfolders: true } as any);
  }
  const prefs = clone(core.getPrefs());
  const ctx = codecCtx(st);
  const enc = S.encodeAll(st, prefs, ctx);
  const read = async (doc: string) => {
    const r = await D.readDoc(dir, doc, io());
    if (r.state !== "ok") return null;
    try { S.validateDoc(doc, r.env.data); } catch { return null; }
    return D.docKind(doc) === "settings" ? S.normalizeKeys(r.env.data as any, null).data : r.env.data as Record<string, unknown>;
  };
  const docs = [D.DOC.settings, D.DOC.collection, D.DOC.tracks, D.DOC.files, ...[...enc.docs.keys()].filter((d) => D.docKind(d) === "playlist")];
  const remote = new Map<string, Record<string, unknown> | null>();
  for (const d of docs) {
    const data = await read(d);
    remote.set(d, data && (S.withoutOwnSecrets(d, data, ownIn(profile)) ?? data));
  }
  await prelist(ctx.roots);
  const resolved = S.resolveKeys(S.keysIn([[D.DOC.tracks, remote.get(D.DOC.tracks) || {}], [D.DOC.files, remote.get(D.DOC.files) || {}]]),
    { platform: PLATFORM, roots: ctx.roots, list: listing, hints: S.hintsOf(remote.get(D.DOC.files)), info: ctx.info, aliases: ALIASES });
  const env: S.ApplyEnv = { ...ctx, resolved, origins: enc.origins, isDir, keysLocal: keysLocal(prefs),
                            playlistData: (u) => remote.get(D.playlistDoc(u)) ?? null };
  let n = 0;
  for (const d of docs) {
    const r = remote.get(d), l = enc.docs.get(d);
    if (!r || !l) continue;
    const lf = S.flatDoc(d, l), rf = S.flatDoc(d, r);
    S.folderScSwitch(d, lf, rf);   // the first merge takes the folder's SoundCloud switch without asking
    n += S.mergeDoc(d, null, lf, rf, { applicable: (p, v) => S.applicable(d, st, p, v, env) }).conflicts.length;
  }
  return n;
}

/** POST /api/sync/join/probe {uid, path} */
export async function joinProbe(data: any): Promise<Record<string, unknown>> {
  const uid = String(data?.uid || ""), p = String(data?.path || "").trim();
  if (!isUid(uid) || !p || !path.isAbsolute(p)) return { match_count: 0 };
  // the folder of the last plan (the wizard), else the one given, else the folder in use
  let ctx = PROBE && (!data?.folder || PROBE.folder === data.folder) && Date.now() - PROBE.at < 3600000 ? PROBE : null;
  if (!ctx) {
    const folder = data?.folder ?? CFG?.dir;
    if (!folder) return { match_count: 0 };
    try { const j = await joinContext(folder); ctx = { folder, at: Date.now(), keys: j.keys, hints: S.hintsOf(j.files) }; } catch { return { match_count: 0 }; }
  }
  return { match_count: await countMatches(uid, p, ctx.keys, ctx.hints) };
}
/** the file keys of the folder the join wizard planned last (join/probe has no folder) */
let PROBE: { folder: unknown; at: number; keys: Set<string>; hints: (k: string) => S.Hint | undefined } | null = null;

/** Map a shared music folder (by uid) to a folder here: a folder already in the collection takes
 *  the shared identity (unless it is a shared folder itself), else it is added with it. */
/** A music folder is never in or around the sync folder while sync is on (or being joined):
 *  checkSyncFolder's rule for the other way round ("Delete the whole sync folder" and the
 *  cloud client's copies stay apart from the music). core's add_root asks this. */
function rootGuard(d: string): void {
  const dir = CFG?.enabled ? CFG.dir : JOIN_DIR;
  if (dir && (C.within(d, dir, PLATFORM) || C.within(dir, d, PLATFORM))) throw fail("root_in_sync_folder", 400, { dir: d, folder: dir });
}
async function mapRoot(uid: string, dir: string, shared: Set<string>): Promise<void> {
  const d = path.resolve(dir);
  if (!isDir(d)) throw fail("folder_not_found", 400, { dir: d });
  await ENQUEUE(async () => {
    const roots = core.collection().roots;
    const cmp = (x: string) => { const s = path.resolve(x).normalize("NFC"); return PLATFORM === "win32" || PLATFORM === "darwin" ? s.toLowerCase() : s; };
    const same = roots.find((r) => cmp(r.path) === cmp(d));
    const holder = roots.find((r) => r.uid === uid);
    if (same && same.uid === uid) return;
    if (holder) throw fail("sync_root_taken", 409, { uid, dir: holder.path });
    if (same) {
      if (same.uid && shared.has(same.uid)) throw fail("sync_root_taken", 409, { uid, dir: same.path });
      same.uid = uid;
      core.saveState();
      return;
    }
    await core.collectionOp({ op: "add_root", dir: d, uid });
  });
}

/** POST /api/sync/join/apply {folder, roots, files, scope, private_links, bulk, machine?} */
export async function joinApply(data: any): Promise<Record<string, unknown>> {
  const me = assertCanStart();
  const j = await joinContext(data?.folder);
  if (!j.profile.writable) note("joined a folder this version may only read");
  const shared = new Set<string>(isObj(j.coll?.roots) ? Object.keys(j.coll.roots) : []);
  const roots: Record<string, unknown> = isObj(data?.roots) ? data.roots : {};
  JOIN_DIR = j.dir;
  try {
    for (const [uid, p] of Object.entries(roots)) {
      if (!isUid(uid) || p === null || p === undefined || p === "") continue;
      if (typeof p !== "string" || !path.isAbsolute(p)) throw fail("folder_not_found", 400, { dir: String(p) });
      await mapRoot(uid, p, shared);
    }
  } finally { JOIN_DIR = null; }
  await applyMachine(data?.machine, j.machines);
  clearMemory();
  ALIASES = S.Aliases.from(readJson(aliasesFile()), PLATFORM);
  const files: Record<string, unknown> = isObj(data?.files) ? data.files : {};
  for (const [key, p] of Object.entries(files)) {
    if (!S.fileKeyOk(key) || typeof p !== "string" || !path.isAbsolute(p)) continue;
    try { if (fs.statSync(p).isFile()) ALIASES.set(key, path.resolve(p)); } catch { /* not there: stays dormant */ }
  }
  saveAliases();
  start({ v: 1, enabled: true, dir: j.dir, profile_id: j.profile.profile_id, scope: normScope(data?.scope), private_links: normLinks(data?.private_links),
          synced_before: false, machine_id: me.id, bulk: normBulk(data?.bulk, "ask"), enabled_at: nowIso(), last_sync: null, last_backup: 0, origin: "joined" });
  note(`joined: ${j.dir} (${CFG!.bulk})`);
  await cloudRoots();
  await runRound("join");
  return status();
}

/** POST /api/sync/now */
export async function now(): Promise<Record<string, unknown>> {
  if (!CFG?.enabled) return status();
  try { MUSIC.flushMoves?.(); } catch { /* none waiting */ }
  if (RUNNING) await RUNNING;
  await runRound("now");
  return status();
}

/** POST /api/sync/disable {remove: none | machine | all} */
export async function disable(data: any): Promise<Record<string, unknown>> {
  if (!CFG) return status();
  const remove = data?.remove === "machine" || data?.remove === "all" ? data.remove : "none";
  // what an earlier build remembered as shared is still in the documents' memory only: the config says
  // whose it is, so sync stays on until it is written, whatever is to be removed (a file of the folder
  // that can't be listed or read is not removed, and nobody would know)
  if (OWN_CARRIED) trySaveOwnLinks();
  if (OWN_CARRIED) throw fail("sync_failed", 500);
  const cfg = CFG, me = myId();
  DISABLING = true;
  let removed: Awaited<ReturnType<typeof removeOwnFiles>> | null = null;
  try {
    stopTimers();
    if (RUNNING) { try { await RUNNING; } catch { /* done */ } }
    // this computer's leases go while the folder is still there (at most a few seconds)
    if (MUSIC.releaseAll) {
      try { await Promise.race([Promise.resolve(MUSIC.releaseAll()), new Promise((r) => setTimeout(r, IO_TIMEOUT_MS).unref())]); }
      catch { /* expire on their own */ }
    }
    if (remove === "all") {
      const m = await D.readManifest(cfg.dir, io());
      if (m.state === "ok" && m.manifest.profile_id !== cfg.profile_id) { startTimers(); throw fail("sync_other_profile", 409); }
      if (m.state === "ok") removed = await removeOwnFiles(cfg.dir);
    } else if (remove === "machine" && me) {
      try { await fs.promises.unlink(path.join(cfg.dir, ...D.docFile(D.machineDoc(me)).split("/"))); } catch { /* gone already */ }
    }
    note(`disabled (${remove})` + (removed ? `: ${removed.removed} files of DJ HQ's removed, ` + (removed.gone ? "the folder too" : `the folder stays (${removed.left.slice(0, 5).join(", ")})`) : ""));
    if (removed?.gone && [OWN.delete(cfg.profile_id), OWN_GONE.delete(cfg.profile_id)].includes(true)) trySaveOwnLinks();
    CFG = null;
    try { fs.rmSync(confFile(), { force: true }); } catch { /* gone */ }
    clearMemory();
    ERROR = null; DETAIL = null; READ_ONLY = false;
    computeState();
    tellMusic();
  } finally { DISABLING = false; }
  return { ...await status(), ...(removed ? { removed: { folder: cfg.dir, gone: removed.gone } } : {}) };
}

/** "Delete the whole sync folder": only what DJ HQ put in it goes (the manifest and its copies,
 *  README.txt as DJ HQ wrote it, the documents with their conflicted copies, stubs and temp
 *  files, the leases), then the folders left empty, the sync folder last. Anything else in it (a
 *  music folder, the user's files) stays, and the folder with it. `gone`: it surely is (a folder
 *  that doesn't answer, or whose drive isn't there, can still hold everything). */
async function removeOwnFiles(dir: string): Promise<{ gone: boolean; removed: number; left: string[] }> {
  const t = <T>(p: Promise<T>): Promise<T> => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), IO_TIMEOUT_MS).unref())]);
  const scan = await D.listFolder(dir, io());
  const ours = new Set<string>([D.MANIFEST_FILE]);
  for (const d of scan.docs) ours.add(d.file);
  for (const c of scan.copies) ours.add(c.file);
  for (const v of scan.variants) ours.add(v.file);
  for (const m of scan.manifests) ours.add(m.file);
  for (const x of scan.temps) ours.add(x.file);
  for (const u of scan.unreadable) if (D.docOfFile(u.file)) ours.add(u.file);
  for (const s of scan.stubs) {
    const base = path.posix.basename(s.target);
    if (D.docOfFile(s.target) || base === D.MANIFEST_FILE || base === D.README_FILE) ours.add(s.file);
  }
  try { if ((await t(fs.promises.readFile(path.join(dir, D.README_FILE), "utf8"))) === D.README_TEXT) ours.add(D.README_FILE); } catch { /* not there, or the user's */ }
  try {
    for (const e of await t(fs.promises.readdir(path.join(dir, L.LOCKS_DIR), { withFileTypes: true }))) {
      if (!e.isFile()) continue;
      const rel = L.LOCKS_DIR + "/" + e.name;
      if (/^\.~.+\.tmp$/.test(e.name)) { ours.add(rel); continue; }
      try { if (L.parseClaim(await t(fs.promises.readFile(path.join(dir, L.LOCKS_DIR, e.name), "utf8")))) ours.add(rel); } catch { /* left */ }
    }
  } catch { /* no leases */ }
  let removed = 0;
  // (on Windows a file the cloud client or a virus scanner holds can't go for a moment: tried again)
  const unlink = async (p: string): Promise<void> => {
    for (let i = 0; ; i++) {
      try { await t(fs.promises.unlink(p)); return; }
      catch (e: any) { if (i >= 2 || !["EBUSY", "EPERM", "EACCES"].includes(e?.code)) throw e; }
      await new Promise((r) => setTimeout(r, i ? 600 : 150));
    }
  };
  for (const rel of ours) {
    try { await unlink(path.join(dir, ...rel.split("/"))); removed++; }
    catch (e: any) { if (e?.code !== "ENOENT") note(`${rel}: not removed (${e?.code || e})`); }
  }
  // the folders left empty (a desktop's own files in them don't count), the sync folder last
  const junk = /^(\.ds_store|desktop\.ini|thumbs\.db|icon\r)$/i;
  let left: string[] = [];
  for (const sub of ["shared/playlists", "shared", "machines", L.LOCKS_DIR, ""]) {
    const p = sub ? path.join(dir, ...sub.split("/")) : dir;
    let names: string[];
    try { names = await t(fs.promises.readdir(p)); } catch { continue; }
    if (names.every((n) => junk.test(n))) {
      for (const n of names) { try { await t(fs.promises.unlink(path.join(p, n))); } catch { /* stays */ } }
      try { await t(fs.promises.rmdir(p)); } catch (e: any) { note(`${sub || "the sync folder"}: not removed (${e?.code || e})`); }
    } else if (!sub) left = names.filter((n) => !junk.test(n));
  }
  return { gone: (await D.folderState(dir, io())).state === "no_folder", removed, left };
}

/** GET /api/sync/conflicts */
export function conflicts(): { items: Record<string, unknown>[] } {
  const chosen = chosenIds();
  const me = machineInfo();
  return { items: QUEUE.items.filter((i) => !chosen.has(i.id)).map((i) => ({
    id: i.id, doc: i.doc, key: i.key, kind: kindOf(i.doc, i.path), label: labelOf(i.doc, i.path, i), label_key: labelKeyOf(i.doc, i.path),
    local: { value: i.in_local ? i.local : null, at: i.local_at || null, machine_name: me?.name ?? null, absent: !i.in_local },
    // (this computer as the writer: the value came from another one first; which one isn't known)
    remote: { value: i.in_remote ? i.remote : null, at: i.remote_at || null,
              machine_name: i.remote_writer && i.remote_writer !== myId() ? machineName(i.remote_writer) : null, absent: !i.in_remote },
    path: i.path, copy: i.src || null, found_at: i.found_at,
  })) };
}
function kindOf(doc: string, p: string[]): string {
  const k = D.docKind(doc);
  if (k === "settings") return p[0] === "device" ? "device" : p[0] === "prefs" && p[1] === "keys" ? "shortcut" : p[0] === "prefs" ? "pref" : p[0] === "settings" ? "setting" : "other";
  if (k === "collection") return p[0] === "roots" ? "folder_label" : p[0] === "playlists" ? "playlist" : p[0] === "move_target" ? "move_target" : "other";
  if (k === "playlist") return ({ url: "playlist_url", snapshot: "playlist_snapshot", seen_mark: "playlist_seen", target: "playlist_target" } as any)[p[0]] || "other";
  if (k === "tracks") return p[0] === "t" && p[2] ? "track_" + p[2] : "other";
  if (k === "files") return p[0] === "f" && p[2] ? "file_" + p[2] : "other";
  if (k === "moves") return "move";
  if (k === "addon") return "addon";
  return "other";
}
/** what the page names a record by in its own language (web/sync.js syncCfLabel): device,
 *  move_target, setting.<id>, pref.<id>, shortcut.<id>; null: the label is a name already */
function labelKeyOf(doc: string, p: string[]): string | null {
  const k = D.docKind(doc), id = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
  if (k === "settings") {
    if (p[0] === "device" && p.length === 1) return "device";
    if (p[0] === "settings" && p.length === 2 && id.test(p[1])) return "setting." + p[1];
    if (p[0] === "prefs" && p[1] === "keys" && p.length === 3 && id.test(p[2])) return "shortcut." + p[2];
    if (p[0] === "prefs" && p.length === 2 && id.test(p[1])) return "pref." + p[1];
  }
  if (k === "collection" && p[0] === "move_target") return "move_target";
  return null;
}
function labelOf(doc: string, p: string[], i: QItem): string {
  const k = D.docKind(doc);
  const libs = core.STATE.libraries || [];
  if (k === "tracks" && p[1]) {
    const id = p[1];
    for (const l of libs) {
      const t = l.playlist?.tracks?.find((x: any) => x.id === id);
      if (t) return [t.pub_artist || t.user, t.title].filter(Boolean).join(" – ");
    }
    return "#" + p[1];
  }
  if (k === "files" && p[1]) { const pk = S.parsePathKey(p[1]); return pk ? pk.rel.split("/").pop() || pk.rel : p[1]; }
  if (k === "playlist") { const uid = doc.slice(doc.lastIndexOf("/") + 1); const l = libs.find((x) => x.uid === uid); return l ? core.libName(l) : uid; }
  if (k === "collection" && p[0] === "playlists" && p[1]) { const l = libs.find((x) => x.uid === p[1]); return l ? core.libName(l) : p[1]; }
  if (k === "collection" && p[0] === "roots") return String((i.local as any)?.label || (i.remote as any)?.label || p[1] || "");
  return p.filter((x) => x !== "settings" && x !== "prefs").join(".") || doc;
}

/** POST /api/sync/conflicts/resolve {items: [{id, pick}]} */
export function resolve(data: any): { left: number } {
  const items = Array.isArray(data?.items) ? data.items : [];
  const byId = new Map(QUEUE.items.map((i) => [i.id, i]));
  let n = 0;
  for (const x of items) {
    const it = byId.get(String(x?.id || ""));
    if (!it || (x.pick !== "local" && x.pick !== "remote")) continue;
    QUEUE.resolutions = QUEUE.resolutions.filter((r) => !(r.doc === it.doc && r.key === it.key && r.src === it.src));
    QUEUE.resolutions.push({ doc: it.doc, key: it.key, src: it.src, pick: x.pick, local: it.sigs.local, remote: it.sigs.remote, at: nowIso() });
    n++;
  }
  if (n) { saveQueue(); pull("resolve"); }
  return { left: unresolvedCount() };
}

/** POST /api/sync/private-links {accept} */
export async function privateLinks(data: any): Promise<Record<string, unknown>> {
  if (CFG) { CFG.private_links = data?.accept === true ? "accepted" : "declined"; saveConfig(); markDirty(); }
  return status();
}

/** POST /api/sync/new-computer {is_new} */
export async function newComputer(data: any): Promise<Record<string, unknown>> {
  if (data?.is_new === true) takeNewMachineId();
  else store.keepMachineId();
  const me = machineInfo();
  if (CFG && me) { CFG.machine_id = me.id; saveConfig(); }
  ERROR = null;
  PRESENCE_DUE = true;
  tellMusic();
  pull("new_computer");
  return status();
}

/** POST /api/sync/roots/map {uid, path | null} */
export async function rootsMap(data: any): Promise<Record<string, unknown>> {
  const uid = String(data?.uid || "");
  if (!isUid(uid)) throw fail("bad_request", 400);
  const p = data?.path;
  if (p === null || p === undefined || p === "") {
    await ENQUEUE(async () => {
      const r = core.collection().roots.find((x) => x.uid === uid);
      if (r) await core.collectionOp({ op: "remove_root", id: r.id });
    });
  } else {
    if (typeof p !== "string" || !path.isAbsolute(p)) throw fail("folder_not_found", 400, { dir: String(p) });
    const shared = new Set<string>(isObj(REMOTE_COLL?.roots) ? Object.keys(REMOTE_COLL!.roots) : []);
    await mapRoot(uid, p, shared);
  }
  LISTINGS.clear();
  PRESENCE_DUE = true;
  if (CFG?.enabled) await runRound("roots");
  return status();
}
