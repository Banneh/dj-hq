/** Music folders in a cloud drive (plan §11, phases 5a / 6a): what sync adds to DJ HQ's file
 *  operations, between the sync engine (sync.ts: the sync folder, this computer, shared/moves.json)
 *  and core's operations (core.setSyncHooks):
 *
 *  - Leases (synclock.ts): an operation that changes files in a collection folder inside a cloud
 *    drive takes that folder's lease while sync is on; another computer holding it makes the
 *    operation fail with sync_locked (HTTP 423), or wait (LeaseOptions.wait). Playing and browsing
 *    never need one. A folder in a cloud drive while sync is off works as before (flagged).
 *  - Availability: the scan never reads files that are only in the cloud (core.scanFolder);
 *    availability() and cloudOnlyCounts() count them per folder.
 *  - Moves: renames, moves and conversions in cloud folders go out as path-key pairs through the
 *    engine (publishMoves); applyRemoteMoves() makes the records here follow another computer's.
 *  - Conflict copies of music files ("X (Jan's conflicted copy).mp3", "X 2.mp3" …): listed,
 *    resolved by the user only (keep both, keep the original, keep the copy); nothing is deleted:
 *    the file that goes is kept in <data>/sync-conflicts/audio/.
 *  - Undo of a change to a file in a cloud folder that changed since asks first (core.undoOne).
 *
 *  The engine is wired in by one call (see docs/arch/sync/music.md): setSyncProvider(sync).
 *  Without it nothing here takes a lease or publishes anything. */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as core from "./core";
import { candidates, cloudOf, CloudRoot } from "./cloudroots";
import { AcquireOptions, Holder, LeaseManager, LeaseRoot, LeaseTiming } from "./synclock";
import { SyncFs } from "./syncdir";
import { cleanMove, ConflictCopy, findConflictCopies, MoveEntry, moveId, remapRecords, RemapPair } from "./syncfiles";
import { keyPath, localRoots, pathKey } from "./syncdocs";
import { isMachineId } from "./uid";

/** What the sync engine gives this module. sync.ts's exports of these names fit as they are. */
export interface SyncProvider {
  /** the sync folder ("…/DJ HQ Sync") while sync is on, else null */
  syncFolder(): string | null;
  /** this computer: its machine id and the name people see (`hostname` when it has no name) */
  machineInfo(): { id: string; name?: string; hostname?: string } | null;
  /** add moves of music files to shared/moves.json (the engine keeps it short: syncfiles.appendMoves) */
  publishMoves(entries: MoveEntry[]): unknown;
  /** the names of the user's computers (machines/*.json): conflict copies named after one */
  machineNames?(): string[];
  /** the music folders (root uids) another computer has a folder for (its machine document): a
   *  file operation on one takes the lease even where no cloud drive was detected here */
  sharedRoots?(): string[];
  /** run `fn` the way the engine applies other computers' moves (in the server's request queue,
   *  not while a tag run works, only while sync is on), with its resolver;
   *  false: not now. The waiting moves are tried again through it, never on their own. */
  applyInQueue?(fn: (o: { resolve?: (key: string) => string | null }) => void): Promise<boolean>;
}
const NONE: SyncProvider = { syncFolder: () => null, machineInfo: () => null, publishMoves: () => undefined };

/** a lease as the UI lists it (GET /api/sync/status `locks`) */
export interface LockInfo { root_uid: string; label: string; machine: string; machine_name: string; op: string; since: number; expires: number; self: boolean; }
/** a conflict copy as GET /api/sync/audio-conflicts lists it */
export interface AudioConflict {
  root_uid: string; path: string; original: string; machine_hint: string | null;
  pattern: ConflictCopy["pattern"]; original_exists: boolean;
  size: number; mtime: number; original_size: number | null; original_mtime: number | null;
}

let PROVIDER: SyncProvider = NONE;
let DATA_DIR = "";
let PACKAGED = true;
let CLOUD: CloudRoot[] = [];
let CLOUD_AT = 0;
let CLOUD_FIXED = false;
let CLOUD_LOAD: Promise<void> | null = null;
const CLOUD_TTL = 10 * 60 * 1000;
let OPTS: { timing?: Partial<LeaseTiming>; fs?: SyncFs; now?: () => number; sleep?: (ms: number) => Promise<void> } = {};
let LEASES: LeaseManager = makeLeases();
let exitHooked = false;
let retryTimer: NodeJS.Timeout | null = null;

/** what this module keeps per computer (<data>/sync-music.json): conflict copies the user kept
 *  (path -> "size:mtime" then), other computers' moves not synced here yet, and the ids of the
 *  moves applied */
interface Saved { v: 1; kept: Record<string, string>; pending: MoveEntry[]; applied: string[]; }
let SAVED: Saved = { v: 1, kept: {}, pending: [], applied: [] };
const PENDING_MAX_AGE = 7 * 24 * 3600 * 1000;
const savedPath = () => path.join(DATA_DIR, "sync-music.json");

const now = () => (OPTS.now ? OPTS.now() : Date.now());
const NO_LEASE: core.FileLease = { release() {}, check() {} };
const caseless = process.platform === "darwin" || process.platform === "win32";

function makeLeases(): LeaseManager {
  return new LeaseManager({ folder: () => PROVIDER.syncFolder(), machine: me, fs: OPTS.fs, now: OPTS.now, sleep: OPTS.sleep, timing: OPTS.timing });
}
function me(): { id: string; name: string } {
  let m: ReturnType<SyncProvider["machineInfo"]> = null;
  try { m = PROVIDER.machineInfo(); } catch { /* not ready */ }
  return { id: m?.id || "", name: (m?.name || m?.hostname || os.hostname() || "").slice(0, 200) };
}
const syncOn = () => { try { return !!PROVIDER.syncFolder() && isMachineId(me().id); } catch { return false; } };

// ---------------- set up ----------------

/** At start (server.ts, after core.init): the hooks into core's file operations. */
export function init(o: { dataDir: string; packaged?: boolean }): void {
  DATA_DIR = o.dataDir;
  PACKAGED = o.packaged !== false;
  // tests of two servers: shorter lease times (DJHQ_SYNC_LEASE_TIMING, JSON of LeaseTiming's
  // numbers); never read by a packaged app
  if (!PACKAGED && process.env.DJHQ_SYNC_LEASE_TIMING) {
    try {
      const t = JSON.parse(process.env.DJHQ_SYNC_LEASE_TIMING), timing: Partial<LeaseTiming> = {};
      for (const k of ["settleMs", "ttlMs", "renewMs", "recheckMs", "lingerMs", "pollMs", "ioTimeoutMs"] as const)
        if (Number.isFinite(t?.[k]) && t[k] >= 0) timing[k] = t[k];
      configure({ timing });
    } catch { /* the defaults */ }
  }
  load();
  core.setSyncHooks({ guard, moved, shared: sharedFile, undo: undoSync, finishFirst: (dir) => !!cloudOfPath(dir), holdGone });
  void refreshCloud();
  if (!exitHooked) {
    exitHooked = true;
    // a quit: this computer's leases go at once (a crash leaves them to expire, or to cleanOwn)
    process.on("exit", () => { try { LEASES.releaseAllSync(); } catch { /* the folder went away */ } });
  }
  retryMoves();
}
/** While sync is on and moves wait (their file not here yet): tried again every minute through
 *  the engine (its queue, never while it is busy); the timer goes when sync does. */
function retryMoves(): void {
  const want = syncOn() && !!PROVIDER.applyInQueue;
  if (want && !retryTimer) {
    retryTimer = setInterval(() => {
      if (!SAVED.pending.length || !syncOn() || !PROVIDER.applyInQueue) return;
      void PROVIDER.applyInQueue((o) => { if (SAVED.pending.length && syncOn()) applyRemoteMoves([], o); }).catch(() => false);
    }, RETRY_MS);
    retryTimer.unref?.();
  } else if (!want && retryTimer) { clearInterval(retryTimer); retryTimer = null; }
}
let RETRY_MS = 60_000;

/** The sync engine wires itself in (null: sync gone). One call: setSyncProvider(sync), again
 *  whenever sync is switched on or off. Another provider, or sync off, lets go of the leases taken
 *  before (an operation running goes on without one); sync on removes this computer's leftovers. */
export function setSyncProvider(p: SyncProvider | null): void {
  const next = p || NONE, changed = next !== PROVIDER;
  PROVIDER = next;
  const on = syncOn();
  if (changed || !on) void LEASES.releaseAll().catch(() => 0);
  if (on) void LEASES.cleanOwn().catch(() => 0);
  retryMoves();
}

/** Tests: cloud folders as given (null: detect again), lease timing, the file system and clock of
 *  the sync folder, how often waiting moves are tried, how long a gone file's records wait. */
export function configure(o: { cloudRoots?: CloudRoot[] | null; timing?: Partial<LeaseTiming>; fs?: SyncFs; now?: () => number; sleep?: (ms: number) => Promise<void>; retryMs?: number; holdGoneMs?: number }): void {
  if (o.holdGoneMs !== undefined) HOLD_GONE_MS = o.holdGoneMs;
  if (o.retryMs) { RETRY_MS = o.retryMs; if (retryTimer) { clearInterval(retryTimer); retryTimer = null; } retryMoves(); }
  if (o.cloudRoots !== undefined) { CLOUD_FIXED = o.cloudRoots !== null; CLOUD = o.cloudRoots || []; CLOUD_AT = CLOUD_FIXED ? Date.now() : 0; }
  if (o.timing || o.fs || o.now || o.sleep) {
    OPTS = { ...OPTS, ...(o.timing ? { timing: o.timing } : {}), ...(o.fs ? { fs: o.fs } : {}), ...(o.now ? { now: o.now } : {}), ...(o.sleep ? { sleep: o.sleep } : {}) };
    LEASES.releaseAllSync();
    LEASES = makeLeases();
  }
}

/** Sync was switched off (or the folder changed): this computer's leases go now. */
export async function releaseAll(): Promise<void> { await LEASES.releaseAll(); }

function load(): void {
  try {
    const j = JSON.parse(fs.readFileSync(savedPath(), "utf8"));
    SAVED = {
      v: 1,
      kept: j && typeof j.kept === "object" && !Array.isArray(j.kept) ? Object.fromEntries(Object.entries(j.kept).filter(([k, v]) => typeof v === "string" && path.isAbsolute(k))) as Record<string, string> : {},
      pending: Array.isArray(j?.pending) ? j.pending.map(cleanMove).filter((e: MoveEntry | null): e is MoveEntry => !!e) : [],
      applied: Array.isArray(j?.applied) ? j.applied.filter((x: unknown) => typeof x === "string").slice(-2000) : [],
    };
  } catch { SAVED = { v: 1, kept: {}, pending: [], applied: [] }; }
}
function save(): void {
  if (!DATA_DIR) return;
  SAVED.applied = SAVED.applied.slice(-2000);
  SAVED.pending = SAVED.pending.slice(-500);
  try { core.writeFileAtomic(savedPath(), JSON.stringify(SAVED)); } catch (e: any) { console.error("sync-music.json could not be saved: " + String(e?.message || e)); }
}

// ---------------- cloud folders ----------------

function refreshCloud(): Promise<void> {
  if (CLOUD_FIXED) return Promise.resolve();
  if (!CLOUD_LOAD)
    CLOUD_LOAD = (async () => {
      let found: CloudRoot[] | null = null;
      try { found = await candidates({ packaged: PACKAGED, env: process.env }); } catch { /* keep what was found before */ }
      // configure() may have fixed the list meanwhile (tests): that one stays
      if (!CLOUD_FIXED) { if (found) CLOUD = found; CLOUD_AT = Date.now(); }
    })().finally(() => { CLOUD_LOAD = null; });
  return CLOUD_LOAD;
}
/** the cloud folders, found once (and again every 10 minutes, in the background) */
async function cloudReady(): Promise<void> {
  if (CLOUD_FIXED) return;
  if (!CLOUD_AT) await refreshCloud();
  else if (Date.now() - CLOUD_AT > CLOUD_TTL) void refreshCloud();
}
/** the cloud folder a collection folder (or a path in one) is in, else null */
function cloudOfPath(p: string): CloudRoot | null {
  if (!CLOUD_FIXED && CLOUD_AT && Date.now() - CLOUD_AT > CLOUD_TTL) void refreshCloud();
  const r = rootFor(p);
  return r ? cloudOf(r.path, CLOUD) : null;
}
/** the collection root a path is in, or is */
function rootFor(p: string): core.CollectionRoot | null {
  return core.rootOf(p) || core.collRoots().find((r) => core.sameDir(r.path, p)) || null;
}
/** the file is in a music folder another computer may change (core: Undo asks first) */
function sharedFile(p: string): boolean { return !!cloudOfPath(p); }
/** how long what DJ HQ knows of a file gone from its folder waits (core.holdGone): while sync is on
 *  and the folder is one another computer may change (the leases' folders), HOLD_GONE_MS; else 0 */
function holdGone(p: string): number {
  if (!syncOn()) return 0;
  const r = rootFor(p);
  if (!r?.uid) return 0;
  if (cloudOfPath(p)) return HOLD_GONE_MS;
  try { return (PROVIDER.sharedRoots?.() || []).includes(r.uid) ? HOLD_GONE_MS : 0; } catch { return 0; }
}
let HOLD_GONE_MS = 30 * 60_000;

// ---------------- leases ----------------

/** the leases a file operation on these paths needs, while sync is on: those of their roots in a
 *  cloud drive, and of the roots another computer has too (a drive this computer didn't detect,
 *  a network share: its files may change under the other computer's hands as well) */
function leaseRoots(paths: string[]): LeaseRoot[] {
  const out = new Map<string, LeaseRoot>();
  let shared: Set<string> | null = null;
  const elsewhere = (uid: string) => {
    if (!shared) { try { shared = new Set(PROVIDER.sharedRoots?.() || []); } catch { shared = new Set(); } }
    return shared.has(uid);
  };
  for (const p of paths) {
    const r = rootFor(p);
    if (!r || !r.uid || out.has(r.uid) || !(cloudOf(r.path, CLOUD) || elsewhere(r.uid))) continue;
    out.set(r.uid, { uid: r.uid, label: path.basename(r.path) });
  }
  return [...out.values()];
}
async function guard(paths: string[], op: string, o?: core.LeaseOptions): Promise<core.FileLease> {
  if (!syncOn()) return NO_LEASE;
  await cloudReady();
  const roots = leaseRoots(paths);
  if (!roots.length) return NO_LEASE;
  return LEASES.acquire(roots, op, o as AcquireOptions);
}

/** The live leases in the sync folder, for GET /api/sync/status `locks`. Never throws. */
export async function locksStatus(): Promise<LockInfo[]> {
  if (!syncOn()) return [];
  let list: (Holder & { self: boolean })[] = [];
  try { list = await LEASES.status(); } catch { return []; }
  return list.map((h) => {
    const r = core.collRoots().find((x) => x.uid === h.root_uid);
    return { root_uid: h.root_uid, label: r ? path.basename(r.path) : h.label || "", machine: h.machine, machine_name: h.machine_name,
             op: h.op, since: h.since, expires: h.expires, self: h.self };
  });
}

// ---------------- availability ----------------

/** GET /api/collection/availability: per collection folder (by uid) how many files are on this disk,
 *  only in the cloud, or can't be told, as the last scan found them (scanning: a scan is going on,
 *  or none was made yet). `cloud`: the cloud drive the folder is in; `lease`: its file operations
 *  take a lease (sync on); `unsynced_cloud`: folders in a cloud drive while sync is off. */
export function availability(): { roots: Record<string, { local: number; online_only: number; unknown: number; label: string; cloud: { provider: string; label: string } | null; lease: boolean }>; scanning: boolean; unsynced_cloud: string[] } {
  const files = core.lastScan();
  const on = syncOn();
  let shared = new Set<string>();
  if (on) try { shared = new Set(PROVIDER.sharedRoots?.() || []); } catch { /* none */ }
  const roots: ReturnType<typeof availability>["roots"] = {};
  for (const r of core.collRoots()) {
    if (!r.uid) continue;
    const c = cloudOf(r.path, CLOUD);
    roots[r.uid] = { local: 0, online_only: 0, unknown: 0, label: path.basename(r.path), cloud: c ? { provider: c.provider, label: c.label } : null, lease: on && (!!c || shared.has(r.uid)) };
  }
  for (const f of files || []) {
    const r = core.rootOf(f.path), x = r?.uid ? roots[r.uid] : undefined;
    if (!x) continue;
    if (f.avail === "online_only") x.online_only++; else if (f.avail === "unknown") x.unknown++; else x.local++;
  }
  return { roots, scanning: core.scanBusy() || files === null, unsynced_cloud: on ? [] : Object.keys(roots).filter((k) => roots[k].cloud) };
}
/** For GET /api/sync/status `cloud_only`: {root uid: files only in the cloud}, folders with any. */
export function cloudOnlyCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [uid, r] of Object.entries(availability().roots)) if (r.online_only) out[uid] = r.online_only;
  return out;
}

// ---------------- moves ----------------

let OUTBOX: MoveEntry[] = [];
let outTimer: NodeJS.Timeout | null = null;
/** core: files moved or renamed in the collection. Those in cloud folders go to the other
 *  computers (a row of them in one publishMoves, a moment later). */
function moved(pairs: { from: string; to: string; kind: MoveEntry["kind"] }[]): void {
  if (!syncOn()) return;
  const roots = localRoots(core.STATE), m = me();
  for (const p of pairs) {
    if (!cloudOfPath(p.from) || !cloudOfPath(p.to)) continue;
    const from = pathKey(p.from, roots), to = pathKey(p.to, roots);
    if (!from || !to || from === to) continue;
    let size: number | undefined;
    try { size = fs.statSync(p.to).size; } catch { /* gone again */ }
    let at = now();
    const last = OUTBOX[OUTBOX.length - 1];
    if (last && last.at >= at) at = last.at + 1;
    OUTBOX.push({ from, to, kind: p.kind, at, machine: m.id, ...(size !== undefined ? { size } : {}) });
  }
  if (OUTBOX.length && !outTimer) { outTimer = setTimeout(flushMoves, 300); outTimer.unref?.(); }
}
/** Publish the moves waiting now (tests call it instead of waiting). */
export function flushMoves(): MoveEntry[] {
  if (outTimer) { clearTimeout(outTimer); outTimer = null; }
  const list = OUTBOX;
  OUTBOX = [];
  if (list.length) try { void Promise.resolve(PROVIDER.publishMoves(list)).catch((e) => console.error("moves not published: " + String(e?.message || e))); }
  catch (e: any) { console.error("moves not published: " + String(e?.message || e)); }
  return list;
}

/** The sync engine read shared/moves.json: other computers' moves (this computer's own and those
 *  applied before are skipped) make the records here follow, before files.json is merged. A move
 *  whose file isn't at its new place here yet (the cloud client is still syncing) waits and is
 *  tried again (every minute, and on each call), for a week at most. `resolve`: a path key's file
 *  here (default: its root's path + rel). */
export function applyRemoteMoves(entries: unknown[], o: { resolve?: (key: string) => string | null } = {}): { applied: number; deferred: number; skipped: number } {
  const mine = me().id, t = now();
  const done = new Set(SAVED.applied);
  const byId = new Map<string, MoveEntry>();
  for (const e of [...SAVED.pending, ...entries.map(cleanMove)]) {
    if (!e || e.machine === mine || done.has(moveId(e))) continue;
    if (t - e.at > PENDING_MAX_AGE) { done.add(moveId(e)); SAVED.applied.push(moveId(e)); continue; }
    byId.set(moveId(e), e);
  }
  const list = [...byId.values()].sort((a, b) => a.at - b.at);
  const roots = localRoots(core.STATE);
  const res = (k: string) => (o.resolve ? o.resolve(k) : keyPath(k, roots));
  const pairs: (RemapPair & { id: string })[] = [];
  const spell = spellings();
  let skipped = 0;
  for (const e of list) {
    const lf = res(e.from), lt = res(e.to);
    if (!lf || !lt) { skipped++; SAVED.applied.push(moveId(e)); continue; }   // a folder this computer doesn't have
    pairs.push({ from: spell.from(lf), to: spell.to(lf, lt), kind: e.kind, ...(e.size !== undefined ? { size: e.size } : {}), id: moveId(e) });
  }
  // the file is at its new place (with the size it had there): the cloud client has brought the move.
  // A rename by letter case only answers to the new name at once where the file system ignores
  // case: it is there once its folder lists the new spelling (else the records would follow a
  // name the scan doesn't show yet, and go when it's held no longer)
  const ready = (p: RemapPair) => {
    try {
      const st = fs.statSync(p.to);
      if (!st.isFile() || (p.size !== undefined && st.size !== p.size)) return false;
      if (!caseless || p.from.normalize("NFC").toLowerCase() !== p.to.normalize("NFC").toLowerCase()) return true;
      const want = path.basename(p.to).normalize("NFC");
      return fs.readdirSync(path.dirname(p.to)).some((n) => n.normalize("NFC") === want);
    } catch { return false; }
  };
  const r = remapRecords(core.STATE as any, pairs, { ready });
  // the pairs of a chain wait together: an entry waits while any pair it is part of waits
  const waiting = new Set<string>();
  for (const d of r.deferred) for (const id of d.members || []) waiting.add(id);
  SAVED.pending = [];
  let applied = 0;
  for (const p of pairs) {
    if (waiting.has(p.id)) SAVED.pending.push(byId.get(p.id)!);
    else { SAVED.applied.push(p.id); applied++; }
  }
  // rekordbox here knows the file by its old path: renamed there too
  for (const p of r.applied) core.rbFollow(p.from, p.to);
  if (r.changed) { core.collDirty(); core.saveState(); }
  save();
  return { applied, deferred: SAVED.pending.length, skipped };
}

/** How this computer spells the paths a move names. A key is NFC, in the letter case of the
 *  computer that wrote it; here a name may be decomposed (as an old Mac disk keeps it) or, where the
 *  file system ignores case, in other letters. Records follow only their own spelling, and one put
 *  under another than the scan's would go once no longer held: so `from` is the spelling the records
 *  here use (else the name on disk), `to` the name on disk (a rename by letter case only: exactly
 *  as the key says, Unicode form aside, as the cloud client may not have brought it yet); each as
 *  given when nothing fits. */
function spellings(): { from: (p: string) => string; to: (from: string, to: string) => string } {
  const nfc = (x: string) => x.normalize("NFC"), fold = (x: string) => caseless ? nfc(x).toLowerCase() : nfc(x);
  let known: Map<string, string> | null = null;
  const knownOf = (): Map<string, string> => {
    if (known) return known;
    const m = new Map<string, string>(), st: any = core.STATE;
    const add = (x: unknown) => { if (typeof x === "string" && x && !m.has(fold(x))) m.set(fold(x), x); };
    const keysOf = (o: unknown, pre = "") => { if (o && typeof o === "object") for (const k of Object.keys(o)) if (k.startsWith(pre)) add(k.slice(pre.length)); };
    keysOf(st.dur_cache); keysOf(st.dl_origin); keysOf(st.cues); keysOf(st.grids); keysOf(st.phrase_bar); keysOf(st.phrase_len);
    keysOf(st.cue_base); keysOf(st.cue_prev); keysOf(st.phr_draft); keysOf(st.rb_wait);
    keysOf(st.found, "x:"); keysOf(st.edits, "x:"); keysOf(st.no_sc, "x:"); keysOf(st.history, "f:");
    for (const o of [st.assigned, st.match_ok]) if (o && typeof o === "object") Object.values(o).forEach(add);
    if (st.rejected && typeof st.rejected === "object") for (const l of Object.values(st.rejected)) if (Array.isArray(l)) l.forEach(add);
    return (known = m);
  };
  /** the path as its folders list it: each name as it is, else the one name equal under `eq`; null
   *  when a name isn't there (or more than one fits) */
  const onDisk = (p: string, eq: (x: string) => string): string | null => {
    const r = core.rootOf(p);
    if (!r) return null;
    let cur = r.path;
    for (const name of path.relative(r.path, p).split(path.sep).filter(Boolean)) {
      let names: string[];
      try { names = fs.readdirSync(cur); } catch { return null; }
      let n = name;
      if (!names.includes(n)) {
        const hit = names.filter((x) => eq(x) === eq(name));
        if (hit.length !== 1) return null;
        n = hit[0];
      }
      cur = path.join(cur, n);
    }
    return cur;
  };
  return {
    from: (p) => knownOf().get(fold(p)) ?? onDisk(p, fold) ?? p,
    to: (from, to) => onDisk(to, fold(from) === fold(to) ? nfc : fold) ?? to,
  };
}

// ---------------- conflict copies ----------------

const stampOf = (p: string): string => { try { const st = fs.statSync(p); return st.size + ":" + Math.floor(st.mtimeMs / 1000); } catch { return ""; } };

/** GET /api/sync/audio-conflicts: conflict copies in the collection's folders (from the scan;
 *  nothing is read), without those the user kept both of. */
export async function audioConflicts(): Promise<{ items: AudioConflict[] }> {
  await cloudReady();
  const files = await core.collectionFiles();
  const byDir = new Map<string, string[]>();
  for (const f of files) { const d = path.dirname(f.path); const l = byDir.get(d); if (l) l.push(f.base); else byDir.set(d, [f.base]); }
  let machines: string[] = [];
  try { machines = PROVIDER.machineNames?.() || []; } catch { /* none */ }
  const items: AudioConflict[] = [];
  for (const [dir, names] of byDir) {
    const r = core.rootOf(path.join(dir, names[0]));
    if (!r?.uid) continue;
    const provider = cloudOf(r.path, CLOUD)?.provider || null;
    for (const c of findConflictCopies(names, { provider, machines, caseless })) {
      const p = path.join(dir, c.name), orig = path.join(dir, c.original);
      let st: fs.Stats;
      try { st = fs.statSync(p); } catch { continue; }
      const mtime = Math.floor(st.mtimeMs / 1000);
      if (SAVED.kept[p] === st.size + ":" + mtime) continue;   // "keep both" said for this very file
      let ost: fs.Stats | null = null;
      try { ost = fs.statSync(orig); } catch { /* the original is gone */ }
      items.push({ root_uid: r.uid, path: p, original: orig, machine_hint: c.machine_hint, pattern: c.pattern, original_exists: !!ost,
                   size: st.size, mtime, original_size: ost ? ost.size : null, original_mtime: ost ? Math.floor(ost.mtimeMs / 1000) : null });
    }
  }
  // "keep both" marks of files that are gone, or changed since, are dropped
  const listed = new Set(items.map((i) => i.path));
  let dirty = false;
  for (const k of Object.keys(SAVED.kept)) if (!listed.has(k) && SAVED.kept[k] !== stampOf(k)) { delete SAVED.kept[k]; dirty = true; }
  if (dirty) save();
  return { items: items.sort((a, b) => a.path < b.path ? -1 : 1) };
}

/** a free name for `base` in <data>/sync-conflicts/audio/ (the folder made) */
function quarantineName(base: string): string {
  const dir = path.join(DATA_DIR, "sync-conflicts", "audio");
  fs.mkdirSync(dir, { recursive: true });
  let p = path.join(dir, base);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, base.replace(/(\.[^.]+)?$/, ` (${i})$1`));
  return p;
}
/** move a file: a rename, or across volumes a whole copy off the app's thread (a temp name, then
 *  renamed) and the source removed, unless it changed meanwhile (a newer version from the cloud
 *  is never deleted: the copy is dropped, conflict_changed) */
async function moveAcross(src: string, dst: string): Promise<void> {
  try { fs.renameSync(src, dst); return; }
  catch (e: any) { if (e?.code !== "EXDEV") throw e; }
  const tmp = dst + ".tmp" + path.extname(dst);
  const before = await fs.promises.stat(src);
  try {
    await fs.promises.copyFile(src, tmp);
    await fs.promises.utimes(tmp, before.atime, before.mtime);
    const after = await fs.promises.stat(src);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw changedSince(src);
    await fs.promises.rename(tmp, dst);
  } catch (e) { try { await fs.promises.unlink(tmp); } catch { /* none */ } throw e; }
  try { await fs.promises.unlink(src); } catch (e) { try { await fs.promises.unlink(dst); } catch { /* ignore */ } throw e; }
}
const changedSince = (p: string) => core.appError("conflict_changed", `${path.basename(p)} changed since the list was made`, { name: path.basename(p) });
/** a file only in the cloud is never moved out of its folder (that reads it whole: the cloud
 *  client downloads it first) */
function refuseCloudOnly(p: string): void {
  if (core.fileAvail(p) === "online_only")
    throw core.appError("conflict_cloud_only", `${path.basename(p)} is only in the cloud: make it available on this computer first`, { name: path.basename(p) });
}
/** a free name beside `p` ("Name (2).wav") */
function besideName(p: string): string {
  let i = 2, q = p;
  while (fs.existsSync(q)) q = p.replace(/(\.[^./\\]+)?$/, ` (${i++})$1`);
  return q;
}
/** the records of two files, for Undo */
function snapPairs(paths: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (const p of paths) out.push(["found", "x:" + p], ["edits", "x:" + p], ["no_sc", "x:" + p], ["dl_origin", p]);
  const st = core.STATE;
  for (const [tid, f] of Object.entries(st.assigned)) if (paths.includes(f)) out.push(["assigned", tid], ["by_hand", tid]);
  for (const [tid, f] of Object.entries(st.match_ok)) if (paths.includes(f)) out.push(["match_ok", tid]);
  for (const [tid, l] of Object.entries(st.rejected)) if (l.some((f) => paths.includes(f))) out.push(["rejected", tid]);
  return out;
}

/** POST /api/sync/audio-conflicts/resolve {items: [{path, action}]}: keep_both (both stay, the copy
 *  is no longer listed while it is unchanged), keep_original (the copy goes to the quarantine
 *  folder; its records move to the original) or keep_copy (the original goes to the quarantine
 *  folder and the copy takes its name; the original's records stay with the name). Inside the
 *  folders' leases. Each with a history line and Undo. Answers {items: the copies left, report}. */
export async function resolveAudioConflicts(data: any): Promise<any> {
  const asked: { path: string; action: string }[] = (Array.isArray(data?.items) ? data.items : [])
    .filter((i: any) => i && typeof i.path === "string" && i.path).map((i: any) => ({ path: path.resolve(String(i.path)), action: String(i.action || "") }));
  if (!asked.length) throw core.appError("bad_request", "no conflict copy given");
  const known = new Map((await audioConflicts()).items.map((c) => [c.path, c]));
  const done: { path: string; action: string }[] = [], errors: string[] = [], error_items: core.ErrorItem[] = [], undo: core.HistRef[] = [];
  const lease = await core.fileLease(asked.flatMap((a) => [a.path, known.get(a.path)?.original || ""]).filter(Boolean), "conflicts");
  try {
    for (const a of asked) {
      const c = known.get(a.path);
      try {
        lease.check();
        if (!c) throw core.appError("conflict_gone", `${path.basename(a.path)} is no longer a conflict copy in the collection`, { name: path.basename(a.path) });
        if (a.action === "keep_both") { SAVED.kept[c.path] = c.size + ":" + c.mtime; done.push(a); continue; }
        if (a.action === "keep_original") { undo.push(await keepOriginal(c)); done.push(a); continue; }
        if (a.action === "keep_copy") { undo.push(await keepCopy(c)); done.push(a); continue; }
        throw core.appError("bad_request", "unknown action: " + a.action);
      } catch (e: any) { errors.push(e?.message || String(e)); error_items.push(core.errItem(path.basename(a.path), e)); }
    }
  } finally { lease.release(); save(); }
  core.collDirty();
  core.saveState();
  flushMoves();
  return { items: (await audioConflicts()).items, report: { done, errors, error_items, undo } };
}

/** the copy goes to the quarantine folder; a record of it moves to the original (Undo: it comes back) */
async function keepOriginal(c: AudioConflict): Promise<core.HistRef> {
  refuseCloudOnly(c.path);
  const snap = core.historySnap(snapPairs([c.path, c.original]));
  const q = quarantineName(path.basename(c.path));
  await moveAcross(c.path, q);
  if (c.original_exists) core.recordsFollow(c.path, c.original);
  delete core.STATE.dur_cache[c.path];
  return core.historyLog("f:" + (c.original_exists ? c.original : c.path), "conflict_keep_original", { file: path.basename(c.path) },
    { type: "deleted", from: c.path, at: q, snap });
}
/** the original goes to the quarantine folder and the copy takes its name (Undo: both back). The
 *  original as it is now must be the one the list showed (none, or the same size and time): one
 *  the cloud client brought (back) since is never replaced. */
async function keepCopy(c: AudioConflict): Promise<core.HistRef> {
  let now: fs.Stats | null = null;
  try { now = fs.statSync(c.original); } catch { /* not there */ }
  if (!!now !== c.original_exists || (now && (now.size !== c.original_size || Math.floor(now.mtimeMs / 1000) !== c.original_mtime))) throw changedSince(c.original);
  if (now) refuseCloudOnly(c.original);
  const snap = core.historySnap(snapPairs([c.path, c.original]));
  const q = now ? quarantineName(path.basename(c.original)) : null;
  if (q) await moveAcross(c.original, q);
  if (fs.existsSync(c.original)) {   // brought back while it was set aside: it stays, so does the copy
    if (!q) throw changedSince(c.original);
    const kept = besideName(c.original);
    await moveAcross(q, kept);
    throw core.appError("conflict_original_back", `${path.basename(c.original)} came back meanwhile; the earlier file is beside it as ${path.basename(kept)}`,
      { name: path.basename(c.original), kept: path.basename(kept) });
  }
  try { fs.renameSync(c.path, c.original); }
  catch (e) { if (q) try { await moveAcross(q, c.original); } catch { /* left in the quarantine folder */ } throw e; }
  core.recordsFollow(c.path, c.original);
  delete core.STATE.dur_cache[c.path]; delete core.STATE.dur_cache[c.original];
  moved([{ from: c.path, to: c.original, kind: "convert" }]);
  return core.historyLog("f:" + c.original, "conflict_keep_copy", { file: path.basename(c.path) },
    { type: "sync", action: "keep_copy", copy: c.path, original: c.original, at: q, snap, paths: [c.path, c.original],
      watch: c.original, stamp: stampOf(c.original) });
}
/** core's Undo of a "sync" history line */
async function undoSync(u: any): Promise<void> {
  if (u?.action !== "keep_copy") throw core.appError("undo_gone", "this change can no longer be undone");
  const copy = String(u.copy), original = String(u.original), q = u.at ? String(u.at) : null;
  if (!fs.existsSync(original)) throw core.appError("undo_file_gone", `${path.basename(original)}: no longer in the collection`, { name: path.basename(original) });
  if (fs.existsSync(copy)) throw core.appError("undo_taken", `${path.basename(copy)}: a file of that name is there again`, { name: path.basename(copy) });
  if (q && !fs.existsSync(q)) throw core.appError("undo_file_gone", `${path.basename(q)}: no longer in the backups`, { name: path.basename(q) });
  fs.renameSync(original, copy);
  if (q) try { await moveAcross(q, original); } catch (e) { try { fs.renameSync(copy, original); } catch { /* ignore */ } throw e; }
  core.historyPut(u.snap);
  delete core.STATE.dur_cache[copy]; delete core.STATE.dur_cache[original];
  core.collDirty();
  moved([{ from: original, to: copy, kind: "convert" }]);
  flushMoves();
}
