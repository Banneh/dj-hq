/** Adds DJ HQ's moved-in files to the rekordbox collection, straight into rekordbox's own
 *  database (master.db, SQLite encrypted with SQLCipher; the key is the publicly known one,
 *  kept obfuscated here like pyrekordbox keeps it). The insert mirrors pyrekordbox's
 *  add_content: one djmdContent row with the same fields a row created by rekordbox carries,
 *  plus the local update sequence number (agentRegistry.localUpdateCount), and nothing else.
 *  rekordbox analyses the track itself on its next start.
 *
 *  Safety rules, in order: the feature is off until switched on in Settings; writes happen
 *  only while rekordbox itself is not running (the rekordboxAgent background process does
 *  not count, as in pyrekordbox), and what waited while it was open is held until the user
 *  confirms it; new tracks go in by themselves only when the user chose so; before the first write of a session master.db (and its
 *  WAL) is copied to <data>/rekordbox-backups/, and the last few backups are kept; only
 *  additive inserts of tracks (a changed file's path, type, size and format are the only updates
 *  of a row), and a file's cues only
 *  when the user saves them on Track analysis (old cue rows marked deleted, new ones inserted,
 *  see writeCues); the schema is checked
 *  before anything is written, so an unknown future rekordbox fails softly; and any failure
 *  leaves the paths in the pending queue, never blocks a move. Rekordbox 6 and 7 share the
 *  database format and key; rekordbox 5 does not and is not supported. */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFile } from "child_process";
import * as core from "./core";
import { readAnlz } from "./cuefix";
import * as phrases from "./phrases";

/** the known master.db key, XORed with a fixed pad (never written to disk or logs) */
const KEY_OB = "cHp6N0RXV14PVltMWFgNE0cDDQ5KAgQNQENVFlBXVlETElZQGVcHVgV1fyw3FwJXXVtWURVYCQgUQVNbV0ZdVQ==";
const KEY_PAD = "DJHQ collection rekordbox bridge pad 2026";
function dbKey(): string {
  const ob = Buffer.from(KEY_OB, "base64");
  const pad = Buffer.from(KEY_PAD, "utf8");
  const out = Buffer.alloc(ob.length);
  for (let i = 0; i < ob.length; i++) out[i] = ob[i] ^ pad[i % pad.length];
  return out.toString("utf8");
}

/** rekordbox's FileType values (pyrekordbox tables.FileType); other formats are skipped */
const FILE_TYPE: Record<string, number> = { ".mp3": 1, ".m4a": 4, ".flac": 5, ".wav": 11, ".aiff": 12, ".aif": 12 };

const BACKUP_KEEP = 5;
let LAST: { at: number; added: number; skipped: number; renamed?: number; error?: string } | null = null;
let SWEEP_TIMER: NodeJS.Timeout | null = null;
let SWEEPING: Promise<unknown> | null = null;
let BACKED_UP_SESSION = false;

/** the master.db of this computer's rekordbox 6 / 7 (DJHQ_RB_DB overrides it in tests;
 *  never in the packaged app) */
export function masterDbPath(): string {
  const test = !__dirname.includes("app.asar") && process.env.DJHQ_RB_DB;
  if (test) return test;
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Pioneer", "rekordbox", "master.db");
  return path.join(os.homedir(), "Library", "Pioneer", "rekordbox", "master.db");
}

/** the sqlcipher driver, loaded lazily: a missing or ABI-mismatched native module turns the
 *  feature off instead of crashing the app */
function loadDriver(): any | null {
  try { return require("better-sqlite3-multiple-ciphers"); } catch { return null; }
}

const rbSettings = () => {
  const s = core.STATE.settings || (core.STATE.settings = {});
  return (s as any).rekordbox || ((s as any).rekordbox = {});
};
export const isOn = (): boolean => !!rbSettings().on;
const pendingList = (): string[] => {
  const r = rbSettings();
  if (!Array.isArray(r.pending)) r.pending = [];
  return r.pending;
};
/** a waiting rename. `via`: names the file had on the way, where rekordbox may have got its row
 *  meanwhile (added or imported by hand); `taken`: a row at `to` may be another file's (mayBeOthers);
 *  `settled`: another file has come to `to`, so this one's row goes there and no further; `maybe`:
 *  waits only in case rekordbox has a row for it */
export interface Rename { from: string; to: string; via?: string[]; taken?: boolean; settled?: boolean; maybe?: boolean; }
/** renames waiting for rekordbox to be closed: old path -> new path */
const renameList = (): Rename[] => {
  const r = rbSettings();
  if (!Array.isArray(r.renames)) r.renames = [];
  return r.renames;
};

/** files rewritten under their own name that wait for rekordbox to be closed */
const changedList = (): string[] => {
  const r = rbSettings();
  if (!Array.isArray(r.changed)) r.changed = [];
  return r.changed;
};
/** files in `pending` that came to a path where rekordbox may have another file's row */
const othersList = (): string[] => {
  const r = rbSettings();
  if (!Array.isArray(r.others)) r.others = [];
  return r.others;
};
function pruneOthers(): void {
  const r = rbSettings();
  if (Array.isArray(r.others)) r.others = r.others.filter((p: string) => pendingList().includes(p));
  if (!r.others?.length) delete r.others;
}
/** A moved-in file took another one's place at `row`, and rekordbox's row there, or the one a
 *  waiting rename brings there, is the replaced file's. `file`: where the moved-in file is now (renames
 *  take it on); the mark acts only while that is `row`. `n`: how many moves replaced a file there, one
 *  over the other. Marks don't wait for anything. The Undo of each such move takes its own off; a mark
 *  also goes when a write or the user's Add made the row there the new file's, and once rekordbox
 *  certainly has no row there and nothing waits to bring one */
interface Mark { row: string; file: string; n: number; }
const marks = (): Mark[] => {
  const list: (Mark | string)[] = rbSettings().replaced || [];
  if (!list.some((m) => typeof m === "string")) return list as Mark[];
  // saved before as the paths alone
  return (rbSettings().replaced = list.map((m) => typeof m === "string" ? { row: m, file: m, n: 1 } : m));
};
/** the mark that acts at `p`: the file there is the one that replaced another */
const markAt = (p: string): Mark | undefined => marks().find((m) => m.row === p && m.file === p);
function dropMarks(gone: (m: Mark) => boolean): void {
  const left = marks().filter((m) => !gone(m));
  if (left.length) rbSettings().replaced = left; else delete rbSettings().replaced;
}
/** a move replaced a file at `p` */
function mark(p: string): void {
  const m = markAt(p);
  if (m) m.n++; else rbSettings().replaced = [...marks(), { row: p, file: p, n: 1 }];
}
/** the Undo of a move into `p` takes off what that move marked, and no more */
function unmark(p: string): void {
  const m = markAt(p);
  if (m && --m.n < 1) dropMarks((x) => x === m);
}
/** new tracks stay out of rekordbox ("Don't add them") */
const skipsNew = (): boolean => rbSettings().analysis === "skip";
/** new tracks stay out, and rekordbox's row at `p` belongs to the file that the one there replaced:
 *  nothing will give this one a row, so that row doesn't follow it */
const leftBehind = (p: string): boolean => skipsNew() && !!markAt(p);
/** for a file in `changed`: its stamp before the first change that waits (queueChanged) */
const beforeMap = (): Record<string, string> => rbSettings().before || (rbSettings().before = {});
function pruneBefore(): void {
  const before = beforeMap(), changed = new Set(changedList());
  for (const p of Object.keys(before)) if (!changed.has(p)) delete before[p];
  if (!Object.keys(before).length) delete rbSettings().before;
}

/** DJHQ_TEST_RB_RUNNING (yes / no / unknown) stands in for the process check in tests; never in
 *  the packaged app */
function testRunning(): boolean | null | undefined {
  const v = !__dirname.includes("app.asar") && process.env.DJHQ_TEST_RB_RUNNING;
  return v === "yes" ? true : v === "no" ? false : v === "unknown" ? null : undefined;
}
/** whether rekordbox (the main app, not rekordboxAgent) runs: true, false, or null when the check
 *  itself failed (then a write must not go ahead). pgrep answers 1 when nothing matches; tasklist
 *  prints "INFO: No tasks". */
export function runningState(): Promise<boolean | null> {
  const test = testRunning();
  if (test !== undefined) return Promise.resolve(test);
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("tasklist", ["/FI", "IMAGENAME eq rekordbox.exe", "/NH"], { timeout: 10000 }, (e, out) =>
        resolve(e ? null : /rekordbox\.exe/i.test(String(out))));
    } else {
      execFile("pgrep", ["-x", "rekordbox"], { timeout: 10000 }, (e: any, out) =>
        resolve(!e ? !!String(out).trim() : e.code === 1 ? false : null));
    }
  });
}
/** why a write can't go ahead (`st`: runningState), or null when rekordbox is known to be closed */
function notClosed(st: boolean | null, msg: string): Error | null {
  if (st === true) return core.appError("rb_running", msg);
  if (st === null) return core.appError("rb_check_failed", "DJ HQ couldn't check whether rekordbox is open, so it changed nothing; try again");
  return null;
}
/** a write goes ahead only when rekordbox is known to be closed */
async function assertClosed(msg = "close rekordbox first: it keeps its database open"): Promise<void> {
  const why = notClosed(await runningState(), msg);
  if (why) throw why;
}
export function isRunning(): Promise<boolean> {
  const test = testRunning();
  if (test !== undefined) return Promise.resolve(test === true);
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("tasklist", ["/FI", "IMAGENAME eq rekordbox.exe", "/NH"], { timeout: 10000 }, (e, out) =>
        resolve(!e && /rekordbox\.exe/i.test(String(out))));
    } else {
      execFile("pgrep", ["-x", "rekordbox"], { timeout: 10000 }, (e, out) => resolve(!e && !!String(out).trim()));
    }
  });
}

/** Copy master.db (and its WAL / SHM, when rekordbox left one) to the backups, once per
 *  DJ HQ session before the first write; the last few backups are kept. */
function backupMaster(): string {
  const src = masterDbPath();
  const dir = path.join(core.dataDir(), "rekordbox-backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dst = path.join(dir, `${stamp}-master.db`);
  fs.copyFileSync(src, dst);
  for (const sfx of ["-wal", "-shm"]) if (fs.existsSync(src + sfx)) fs.copyFileSync(src + sfx, dst + sfx);
  const all = fs.readdirSync(dir).filter((f) => /-master\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP)))
    for (const sfx of ["", "-wal", "-shm"]) { try { fs.unlinkSync(path.join(dir, f + sfx)); } catch { /* gone */ } }
  return dst;
}
/** the newest backup in <data>/rekordbox-backups, if any */
export function latestBackup(): string | null {
  const dir = path.join(core.dataDir(), "rekordbox-backups");
  let all: string[] = [];
  try { all = fs.readdirSync(dir).filter((f) => /-master\.db$/.test(f)).sort(); } catch { return null; }
  return all.length ? path.join(dir, all[all.length - 1]) : null;
}
/** Put the newest backup back in place of master.db (rekordbox must not be running). */
export async function restoreBackup(): Promise<{ restored: string }> {
  const src = latestBackup();
  if (!src) throw core.appError("rb_no_backup", "there is no rekordbox backup to restore");
  await assertClosed("close rekordbox first, then try again");
  const dst = masterDbPath();
  fs.copyFileSync(src, dst);
  for (const sfx of ["-wal", "-shm"]) {
    try { fs.unlinkSync(dst + sfx); } catch { /* none */ }
    if (fs.existsSync(src + sfx)) fs.copyFileSync(src + sfx, dst + sfx);
  }
  return { restored: path.basename(src) };
}

/** what opens an SQLCipher database with rekordbox's key (openDb; the tests make their own) */
export function applyKey(db: any): void {
  db.pragma("cipher='sqlcipher'");
  db.pragma("legacy=4");
  db.pragma(`key='${dbKey()}'`);
  db.pragma("busy_timeout = 5000");
}

/** open master.db; throws rb_db_missing / rb_driver_missing / rb_db_unreadable */
function openDb(readonly: boolean, file?: string): any {
  const Driver = loadDriver();
  if (!Driver) throw core.appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  const p = file || masterDbPath();
  if (!fs.existsSync(p)) throw core.appError("rb_db_missing", "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)", { path: p });
  const db = new Driver(p, { readonly });
  try {
    applyKey(db);
    db.prepare("SELECT count(*) FROM djmdContent").get();
  } catch (e: any) {
    try { db.close(); } catch { /* ignore */ }
    throw core.appError("rb_db_unreadable", "the rekordbox database could not be read (an unsupported rekordbox version?)", { error: String(e?.message || e) });
  }
  return db;
}

/** every column the insert writes must exist, so a future rekordbox that changed the
 *  schema is refused softly instead of getting a half-shaped row */
const NEEDED = ["ID", "UUID", "ContentLink", "DateCreated", "DeviceID", "FileNameL", "FileSize", "FileType", "FolderPath",
  "HotCueAutoLoad", "MasterDBID", "MasterSongID", "StockDate", "rb_file_id", "rb_local_usn", "created_at", "updated_at",
  "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced"];
function checkSchema(db: any): void {
  const cols = new Set((db.prepare("PRAGMA table_info(djmdContent)").all() as any[]).map((c) => String(c.name)));
  const missing = NEEDED.filter((c) => !cols.has(c));
  if (missing.length) throw core.appError("rb_schema_changed", "this rekordbox version keeps its collection differently; DJ HQ leaves it alone", { missing: missing.join(", ") });
}
const CUE_NEEDED = ["ID", "ContentID", "InMsec", "InFrame", "InMpegFrame", "InMpegAbs", "OutMsec", "OutFrame", "OutMpegFrame",
  "OutMpegAbs", "Kind", "Color", "ColorTableIndex", "ActiveLoop", "Comment", "BeatLoopSize", "CueMicrosec", "InPointSeekInfo",
  "OutPointSeekInfo", "ContentUUID", "UUID", "rb_data_status", "rb_local_data_status", "rb_local_deleted", "rb_local_synced",
  "usn", "rb_local_usn", "created_at", "updated_at"];
function checkCueSchema(db: any): void {
  const cols = new Set((db.prepare("PRAGMA table_info(djmdCue)").all() as any[]).map((c) => String(c.name)));
  const missing = CUE_NEEDED.filter((c) => !cols.has(c));
  if (missing.length) throw core.appError("rb_schema_changed", "this rekordbox version keeps its collection differently; DJ HQ leaves it alone", { missing: missing.join(", ") });
}

const uuid4 = () => (require("crypto") as typeof import("crypto")).randomUUID();
/** a random 28-bit id (>= 100) unused in the column, as pyrekordbox generates them */
function unusedId(db: any, column: "ID" | "rb_file_id"): number {
  const crypto = require("crypto") as typeof import("crypto");
  for (let i = 0; i < 1000000; i++) {
    const id = crypto.randomBytes(4).readUInt32BE(0) >>> 4;
    if (id < 100) continue;
    const hit = db.prepare(`SELECT 1 FROM djmdContent WHERE ${column} = ? LIMIT 1`).get(String(id));
    if (!hit) return id;
  }
  throw core.appError("rb_id_failed", "could not find a free id in the rekordbox database");
}
/** "2026-11-26 21:04:05.123 +00:00", as rekordbox writes its timestamps */
function rbNow(): string {
  const d = new Date();
  const z = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}:${z(d.getUTCSeconds())}.${z(d.getUTCMilliseconds(), 3)} +00:00`;
}
/** today's local date, as rekordbox stamps DateCreated / StockDate */
const rbToday = () => { const d = new Date(); const z = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };

export interface AddResult { added: string[]; skipped: string[]; errors: { path: string; error: string }[]; }
/** what a sweep did: the files added, and how many were written (`saved`) or stay queued (`failed`) */
export interface SweepResult extends AddResult { saved: number; failed: number; }
/** `away`: the file's folder is not there (a drive not plugged in), so it waits */
export interface RenameResult { renamed: string[]; skipped: string[]; away: string[]; errors: { path: string; error: string }[];
  /** the renames that changed a row */ moved: Rename[]; }
export interface RefreshResult { refreshed: string[]; skipped: string[]; away: string[]; errors: { path: string; error: string }[]; }

/** the ways rekordbox may spell a path: as it is, with composed and with decomposed accents, and
 *  on Windows also with the forward slashes it keeps there */
function pathForms(p: string): string[] {
  const forms = [p, p.normalize("NFC"), p.normalize("NFD")];
  if (process.platform === "win32") forms.push(...forms.map((q) => q.replace(/\\/g, "/")));
  return [...new Set(forms)];
}
/** The FolderPath rekordbox has for a file, or null. */
function rowPath(db: any, p: string): string | null {
  const st = db.prepare("SELECT 1 FROM djmdContent WHERE FolderPath = ? LIMIT 1");
  for (const f of pathForms(p)) if (st.get(f)) return f;
  return null;
}
/** The FolderPath of the row a waiting rename is for: the one under the old path, else the one the
 *  file got at the latest name it had on the way. */
function renameRow(db: any, x: Rename): string | null {
  for (const p of [x.from, ...[...(x.via || [])].reverse()]) {
    const found = rowPath(db, p);
    if (found !== null) return found;
  }
  return null;
}
/** What rekordbox's rows say about their files, read from where reads go (readPath), once for each
 *  state of that database. Null when it can't be read. */
let ROWS: { stamp: string; rows: Map<string, Record<string, unknown>> } | null = null;
function rowsNow(): Map<string, Record<string, unknown>> | null {
  try {
    const src = readPath();
    const stamp = [src, src + "-wal"].map((f) => { try { const x = fs.statSync(f); return `${f}:${x.size}:${x.mtimeMs}`; } catch { return "-"; } }).join("|");
    if (ROWS?.stamp !== stamp) {
      const db = openDb(true, src);
      try {
        const cols = columns(db), want = ["FolderPath", "FileType", "FileSize", "SampleRate", "BitDepth"].filter((c) => cols.has(c));
        ROWS = { stamp, rows: new Map((db.prepare(`SELECT ${want.join(", ")} FROM djmdContent`).all() as any[]).map((r) => [String(r.FolderPath), r])) };
      } finally { db.close(); }
    }
    return ROWS.rows;
  } catch { return null; }
}
const rowIn = (rows: Map<string, Record<string, unknown>>, p: string) => pathForms(p).map((f) => rows.get(f)).find((r) => r);
/** Whether rekordbox has a row for a file; false when it can't be read. */
function knows(p: string): boolean {
  const rows = rowsNow();
  return !!rows && !!rowIn(rows, p);
}
/** rekordbox's row for `p` against the file there now: "same" (nothing to write), "other", "none"
 *  (no row), or null when that can't be told */
function rowState(p: string): "same" | "other" | "none" | null {
  const rows = rowsNow();
  if (!rows) return null;
  const row = rowIn(rows, p);
  if (!row) return "none";
  try { return Object.entries(fileFields(new Set(Object.keys(row)), p)).every(([k, v]) => Number(row[k]) === v) ? "same" : "other"; }
  catch { return null; }
}
/** Rekordbox certainly has no row for `p`: its database as it is now says so, not DJ HQ's copy of an
 *  earlier one. Only then may something that waits for that row be left out. */
const absent = (p: string): boolean => rowState(p) === "none" && (readPath() === masterDbPath() || SYNC.stamp === masterStamp());
/** What rekordbox has is no new track, asked about or not: such a path leaves the queue of adds, so
 *  that its later renames and conversions reach its row. Reads only. */
function dropKnown(): void {
  if (!pendingList().length) { delete rbSettings().others; return; }
  const db = openDb(true);
  try {
    rbSettings().pending = pendingList().filter((p) => rowPath(db, p) === null);
    delete rbSettings().others;   // no row is there for those that are left
  } finally { try { db.close(); } catch { /* ignore */ } }
}
/** New tracks stay out from now on: none waits any more, nor a rename of one that rekordbox has under
 *  none of its names. What it may know stays in the queue. */
function dropNew(): void {
  const out = new Set(pendingList());
  rbSettings().pending = [];
  for (const x of renameList()) if (out.has(x.to)) doubt(x);
  dropNeedless();
}
/** names that rekordbox may have the file of a waiting rename under */
const rowNames = (x: Rename): string[] => [x.from, ...(x.via || [])];
/** `x` waits only in case rekordbox has a row for it */
function doubt(x: Rename): Rename {
  x.maybe = true;
  return x;
}
/** Out of the queue goes what waits only in case rekordbox has a row for it (a doubted rename, and
 *  while new tracks stay out a changed file), once it certainly has none. True when something went. */
function dropNeedless(): boolean {
  const renames = renameList().filter((x) => !x.maybe || rowNames(x).some((p) => !absent(p)));
  const changed = changedList().filter((p) => !skipsNew() || !absent(p) || renames.some((x) => x.to === p));
  const went = renames.length !== renameList().length || changed.length !== changedList().length;
  rbSettings().renames = renames;
  rbSettings().changed = changed;
  return went;
}
/** rekordbox's database, or DJ HQ's copy of it, may tell now what it couldn't when they were queued */
function recheck(): void {
  const had = marks().length, went = dropNeedless();
  dropMarks((m) => absent(m.row) && !renameList().some((x) => x.to === m.row));
  if (went || marks().length !== had) saveQueue();
}
/** a file a write needs is not there: dropped from the queue, or kept while its folder is away too */
const missing = (out: { skipped: string[]; away: string[] }, p: string) =>
  (fs.existsSync(path.dirname(p)) ? out.skipped : out.away).push(p);

/** A file DJ HQ renamed: the row rekordbox has for its old path gets the new one (FolderPath and
 *  FileNameL), so its cues, beat grid, analysis and playlist places stay (they hang on the row's
 *  ID, not on the path). The one kind of change to an existing row the bridge makes, as
 *  pyrekordbox's update_content_path does; nothing happens to a path rekordbox doesn't know, or
 *  when the new path is in the collection already, or when there is no file at it. Exported for
 *  tests; sweep() runs it. */
export function renamePaths(list: Rename[]): RenameResult {
  const out: RenameResult = { renamed: [], skipped: [], away: [], errors: [], moved: [] };
  const db = openDb(false);
  try {
    checkSchema(db);
    const tx = db.transaction((x: Rename): boolean => {
      const found = renameRow(db, x), to = x.to;
      if (found === null) return false;
      const toForm = found.includes("/") && !found.includes("\\") && process.platform === "win32" ? to.replace(/\\/g, "/") : to;
      const other = rowPath(db, toForm);
      if (other !== null && other !== found) return false;
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      db.prepare("UPDATE djmdContent SET FolderPath = ?, FileNameL = ?, updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE FolderPath = ?")
        .run(toForm, path.basename(to), rbNow(), usn, found);
      if (usn !== null) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
      return true;
    });
    for (const r of list) {
      try { if (!fs.existsSync(r.to)) missing(out, r.to); else if (tx(r)) { out.renamed.push(r.to); out.moved.push(r); } else out.skipped.push(r.to); }
      catch (e: any) { out.errors.push({ path: r.to, error: String(e?.message || e) }); }
    }
  } finally { try { db.close(); } catch { /* ignore */ } }
  return out;
}

/** Add the files to the rekordbox collection (additive inserts only). Exported for tests;
 *  everything else goes through sweep(), which checks that rekordbox is not running and
 *  makes the backup first. */
export function addPaths(paths: string[]): AddResult {
  const out: AddResult = { added: [], skipped: [], errors: [] };
  const db = openDb(false);
  try {
    checkSchema(db);
    const device = db.prepare("SELECT ID, MasterDBID FROM djmdDevice LIMIT 1").get() as any;
    if (!device) throw core.appError("rb_db_unreadable", "the rekordbox database holds no device row");
    const link = db.prepare("SELECT rb_local_usn FROM djmdMenuItems WHERE Name = 'TRACK' LIMIT 1").get() as any;
    const tx = db.transaction((p: string) => {
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      const id = unusedId(db, "ID"), fileId = unusedId(db, "rb_file_id");
      db.prepare(`INSERT INTO djmdContent (ID, UUID, ContentLink, DateCreated, DeviceID, FileNameL, FileSize, FileType, FolderPath,
          HotCueAutoLoad, MasterDBID, MasterSongID, StockDate, rb_file_id, rb_local_usn, created_at, updated_at,
          rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0)`)
        .run(String(id), uuid4(), link ? Number(link.rb_local_usn) : null, rbToday(), String(device.ID),
          path.basename(p), fs.statSync(p).size, FILE_TYPE[path.extname(p).toLowerCase()], p,
          "on", String(device.MasterDBID), String(id), rbToday(), String(fileId), usn, rbNow(), rbNow());
      if (usn !== null) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
    });
    for (const p of paths) {
      try {
        if (!FILE_TYPE[path.extname(p).toLowerCase()]) { out.skipped.push(p); continue; }   // a format rekordbox has no type for (OGG)
        if (!fs.existsSync(p)) { out.skipped.push(p); continue; }
        if (rowPath(db, p) !== null) { out.skipped.push(p); continue; }
        tx(p);
        out.added.push(p);
      } catch (e: any) {
        out.errors.push({ path: p, error: String(e?.message || e) });
      }
    }
  } finally { try { db.close(); } catch { /* ignore */ } }
  return out;
}

/** what a row says about its file: type and size, and the sample rate and depth DJ HQ has read
 *  from the file as it is now (columns this rekordbox lacks are left out) */
function fileFields(cols: Set<string>, p: string): Record<string, number> {
  const size = fs.statSync(p).size, type = FILE_TYPE[path.extname(p).toLowerCase()];
  const set: Record<string, number> = { FileSize: size, ...(type ? { FileType: type } : {}) };
  const cached = core.STATE.dur_cache[p];
  if (cached && cached[0] === size && cached[3]) {
    const [, sr, bits] = cached[3];
    if (sr && cols.has("SampleRate")) set.SampleRate = Number(sr);
    if (bits && cols.has("BitDepth")) set.BitDepth = Number(bits);
  }
  return set;
}
const columns = (db: any) => new Set((db.prepare("PRAGMA table_info(djmdContent)").all() as any[]).map((c) => String(c.name)));
/** the row at `found` already says all of `set` */
function rowSays(db: any, found: string, set: Record<string, number>): boolean {
  const row = db.prepare(`SELECT ${Object.keys(set).join(", ")} FROM djmdContent WHERE FolderPath = ? LIMIT 1`).get(found) as any;
  return Object.entries(set).every(([k, v]) => Number(row[k]) === v);
}

/** Files that are other files than rekordbox last saw (converted, restored): their rows take the
 *  new type, size and format, so cues, grid, analysis and playlist places stay on the same row.
 *  Nothing happens to a file rekordbox doesn't know, or to a row that says it all already. */
export function refreshRows(paths: string[]): RefreshResult {
  const out: RefreshResult = { refreshed: [], skipped: [], away: [], errors: [] };
  const db = openDb(false);
  try {
    checkSchema(db);
    const cols = columns(db);
    const tx = db.transaction((p: string): boolean => {
      const found = rowPath(db, p);
      if (found === null) return false;
      const set = fileFields(cols, p);
      if (rowSays(db, found, set)) return false;
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      db.prepare(`UPDATE djmdContent SET ${Object.keys(set).map((k) => k + " = ?").join(", ")}, updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE FolderPath = ?`)
        .run(...Object.values(set), rbNow(), usn, found);
      if (usn !== null) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
      return true;
    });
    for (const p of paths) {
      try { if (!fs.existsSync(p)) missing(out, p); else if (tx(p)) out.refreshed.push(p); else out.skipped.push(p); }
      catch (e: any) { out.errors.push({ path: p, error: String(e?.message || e) }); }
    }
  } finally { try { db.close(); } catch { /* ignore */ } }
  return out;
}

/** new tracks stay out of rekordbox ("Don't add them"), and the file at `p` is one: rekordbox has no
 *  row for it, and nothing that waits ends there. Nothing needs to wait for such a file. */
const leftOut = (p: string): boolean => skipsNew() && absent(p)
  && !pendingList().includes(p) && !changedList().includes(p) && !renameList().some((x) => x.to === p);

/** A file DJ HQ just moved into the collection (`from`: where in the downloads folder it was, which
 *  rekordbox may know it by; `replaced`: the move took another file away from `p`): queued, and
 *  written out as soon as rekordbox is closed (right away when it already is). Never throws into the
 *  move. True when rekordbox had nothing at `p` before and nothing that waited would bring it a row
 *  there: what it gets there now is this file's. */
export function queueAdd(p: string, from?: string, replaced = false): boolean {
  if (!isOn()) return false;
  const skip = skipsNew(), earlier = renameList().filter((x) => x.to === p);
  const own = absent(p) && !earlier.length;
  // rekordbox may have the replaced file's row there already, or get it from a rename that waits
  if (replaced && (markAt(p) || earlier.length || !absent(p))) mark(p);
  const others = mayBeOthers(p);
  for (const x of earlier) x.settled = true;
  if (from && !leftOut(from)) {
    queueRename(from, p);
    if (skip) for (const x of renameList()) if (x.to === p && !x.settled) doubt(x);
  }
  if (skip) { core.saveState(); return own; }   // new tracks stay out of rekordbox
  const pending = pendingList();
  if (!pending.includes(p)) pending.push(p);
  if (others && !othersList().includes(p)) othersList().push(p);
  core.saveState();
  scheduleSweep();
  return own;
}
const queued = (): boolean => !!(pendingList().length || renameList().length || changedList().length);
/** save the queue; with nothing left in it nothing is held any more either */
function saveQueue(): void {
  if (!queued()) delete rbSettings().held;
  pruneBefore();
  pruneOthers();
  core.saveState();
}
/** the entry of `list` for `from` is for `to` now (true when there was one) */
function followIn(list: string[], from: string, to: string): boolean {
  const i = list.indexOf(from);
  if (i < 0) return false;
  if (list.includes(to)) list.splice(i, 1); else list[i] = to;
  return true;
}
/** a waiting rename goes on to `to` */
function moveOn(x: Rename, to: string): void {
  const via = [...(x.via || []), ...(x.taken ? [] : [x.to])].filter((p) => p !== to);
  if (via.length) x.via = via; else delete x.via;
  if (mayBeOthers(to, x)) x.taken = true; else delete x.taken;
  x.to = to;
}
/** a row at `p` may be another file's than that of `x`: a move took another file away from there, a
 *  row is seen there, or one is to come there. Only what is known: a copy of the database that may be
 *  old, or one that can't be read, says nothing about a row it doesn't show */
const mayBeOthers = (p: string, x?: Rename): boolean => !!markAt(p) || knows(p) || renameList().some((y) => y !== x && y.to === p);
const rename = (from: string, to: string): Rename => ({ from, to, ...(mayBeOthers(to) ? { taken: true } : {}) });
/** a file is back under the name rekordbox knows it by, perhaps as another file than the row says
 *  (converted there and back): then the row still takes what it is now */
function backAt(p: string): void {
  const state = rowState(p), changed = changedList(), i = changed.indexOf(p);
  if (state === "same" && i >= 0) changed.splice(i, 1);
  else if ((state === "other" || state === null) && i < 0) changed.push(p);
}
/** A file DJ HQ renamed, or one that became another file: rekordbox's row for it follows when
 *  rekordbox is closed. A file still waiting to be added goes in under its new name (and its row
 *  follows too, when rekordbox has it all the same); a rename of a rename keeps the first old path. */
export function queueRename(from: string, to: string): void {
  if (!isOn() || from === to) return;
  const known = mayBeOthers(to), nothing = leftOut(from), behind = leftBehind(from);
  for (const m of marks()) if (m.file === from) m.file = to;
  const added = followIn(pendingList(), from, to);
  const before = beforeMap();
  if (followIn(changedList(), from, to) && before[from]) before[to] = before[from];
  const list = renameList(), waiting = list.filter((x) => x.to === from && !x.settled);
  for (const x of waiting) {
    if (x.from !== to) { moveOn(x, to); continue; }
    list.splice(list.indexOf(x), 1);
    backAt(to);
  }
  // a row at `from` that is another file's stays there
  const others = behind || (added && othersList().includes(from)) || list.some((x) => x.to === from && x.settled);
  if (!waiting.length && !others) {
    if (!added && !skipsNew()) list.push(rename(from, to));
    else if (added ? !absent(from) : !nothing) list.push(doubt(rename(from, to)));   // only what rekordbox may know
  }
  if (added && known) othersList().push(to);
  saveQueue();
  scheduleSweep();
}
/** two stamps (core.fileStamp) of the same size and, within a second, the same date */
function sameStamp(a: string, b: string): boolean {
  const [x, y] = [a.split(":"), b.split(":")];
  return x[0] === y[0] && Math.abs(Number(x[1]) - Number(y[1])) <= 1;
}
/** A file DJ HQ rewrote under its own name: rekordbox's row takes its new type, size and format.
 *  `was` is the file's stamp before this change. There is nothing to write when the row says what the
 *  file is, when the file is left out of rekordbox, or when it is back at the stamp it had before the
 *  first change that waits (an Undo). */
export function queueChanged(p: string, was?: string): void {
  if (!isOn()) return;
  const changed = changedList(), before = beforeMap(), i = changed.indexOf(p);
  if (rowState(p) === "same" || leftOut(p) || (i >= 0 && before[p] && sameStamp(before[p], core.fileStamp(p)))) {
    if (i >= 0) changed.splice(i, 1);
  } else if (i < 0) {
    changed.push(p);
    if (was) before[p] = was; else delete before[p];
  }
  saveQueue();
  scheduleSweep();
}
/** A move into the collection was undone: `at` is not to be added, and what waited for it ends at
 *  `to` (back in the downloads folder), or goes (null: the file came out of a zip).
 *  `restored`: the file the move had replaced is at `at` again and had a row there before the move
 *  (queueAdd), and this is where the move took the undone file from. Then rekordbox's row for `at` is
 *  the restored file's and stays there, and so do the waiting renames that were for that file. */
export function queueBack(at: string, to: string | null, restored: string | null = null): void {
  if (!isOn()) return;
  const pending = pendingList(), changed = changedList(), list = renameList();
  const added = pending.indexOf(at);
  if (added >= 0) pending.splice(added, 1);
  const c = changed.indexOf(at);
  if (c >= 0) changed.splice(c, 1);
  const unknown = leftOut(at), others = leftBehind(at) || (added >= 0 && othersList().includes(at)) || list.some((x) => x.to === at && x.settled);
  unmark(at);
  const waiting = list.filter((x) => x.to === at && !x.settled && (restored === null || x.from === restored || !!x.via?.includes(restored)));
  for (const x of waiting) {
    if (restored !== null) x.taken = true;   // a row at `at` is not this file's
    if (to !== null && x.from !== to) { moveOn(x, to); continue; }
    list.splice(list.indexOf(x), 1);
    if (to === null) continue;
    // a row it got in the collection meanwhile goes back with it; else its row in the downloads stays
    if (!x.taken && !absent(at)) list.push(doubt(rename(at, to))); else backAt(to);
  }
  if (restored !== null) {
    // with "Don't add them" the file that is back may itself have replaced one: the row is not its either
    if (!leftBehind(at)) {
      for (const x of list) if (x.to === at) delete x.settled;
      backAt(at);
    }
    // the undone file's own row stayed in the downloads folder: the file may be back under another name
    if (!waiting.length && to !== null && restored !== to && knows(restored)) list.push(rename(restored, to));
  } else if (!waiting.length && to !== null && !unknown && !others && (added < 0 || !absent(at))) list.push(doubt(rename(at, to)));
  saveQueue();
  scheduleSweep();
}
function scheduleSweep(): void {
  if (SWEEP_TIMER) return;
  SWEEP_TIMER = setTimeout(() => { SWEEP_TIMER = null; sweep().catch(() => { /* reported in LAST */ }); }, 2000);
  SWEEP_TIMER.unref?.();
}

/** names one state of the queue: what the user looked at before confirming or dropping it */
const queueStamp = (): string => (require("crypto") as typeof import("crypto")).createHash("sha1")
  .update(JSON.stringify([pendingList(), renameList(), changedList()])).digest("hex");
const planChanged = () => core.appError("rb_plan_changed", "the list changed meanwhile, check it again");

/** a confirmed write: `stamp` of the plan the user saw, `adds` false leaves the new tracks out for
 *  good, `remember` keeps that choice for the ones to come */
export interface Confirm { stamp?: string; adds?: boolean; remember?: boolean; }

/** Write what waits into the rekordbox collection when that is possible right now (feature on,
 *  rekordbox closed). By itself (not `manual`) it never writes what was held because rekordbox was
 *  open, and adds new tracks only when the user chose "add". `manual` writes everything the user
 *  confirmed and also throws the reason it can't. */
export async function sweep(manual = false, confirm: Confirm = {}): Promise<SweepResult | null> {
  while (SWEEPING) {
    if (!manual) return null;
    await SWEEPING.catch(() => { /* its own caller hears of it */ });
  }
  const run = sweepNow(manual, confirm);
  SWEEPING = run;
  try { return await run; } finally { SWEEPING = null; }
}
/** whether writing what waits would change anything in master.db (`adds`: the new tracks that go in
 *  now): asked before the session's copy of it is taken. True when that can't be told. */
function mightWrite(adds: string[]): boolean {
  try {
    const db = openDb(true);
    try {
      const cols = columns(db);
      return renameList().some((x) => renameRow(db, x) !== null && fs.existsSync(x.to))
        || adds.some((p) => !!FILE_TYPE[path.extname(p).toLowerCase()] && fs.existsSync(p) && rowPath(db, p) === null)
        || changedList().some((p) => { const found = rowPath(db, p); return found !== null && fs.existsSync(p) && !rowSays(db, found, fileFields(cols, p)); });
    } finally { db.close(); }
  } catch { return true; }
}
async function sweepNow(manual: boolean, confirm: Confirm): Promise<SweepResult | null> {
  const nothing: SweepResult = { added: [], skipped: [], errors: [], saved: 0, failed: 0 };
  const stale = () => manual && confirm.stamp !== undefined && confirm.stamp !== queueStamp();
  if (!isOn()) { if (manual) throw core.appError("rb_off", "switch the rekordbox connection on first (Settings > Integrations)"); return null; }
  if (!queued()) {
    if (stale()) throw planChanged();
    if (rbSettings().held) saveQueue();
    return nothing;
  }
  if (!manual && rbSettings().held) return null;
  const running = await runningState();
  if (running !== false) {
    if (manual) throw notClosed(running, "close rekordbox first, then try again")!;
    if (running === true && queued()) { rbSettings().held = true; core.saveState(); }
    return null;
  }
  // everything from here to the end happens in one go: nothing joins the queue in between
  if (stale()) throw planChanged();
  // a confirmed list with new tracks carries the user's choice about them (a stored "add" is one)
  if (manual && confirm.stamp !== undefined && confirm.adds === undefined && rbSettings().analysis !== "add" && plan(true).new_tracks) throw planChanged();
  if (manual && confirm.remember) rbSettings().analysis = confirm.adds === false ? "skip" : "add";
  if (manual && confirm.adds === false) rbSettings().pending = [];
  const adds = manual || rbSettings().analysis === "add" ? [...pendingList()] : [];
  const renames = [...renameList()];
  if (!adds.length && !renames.length && !changedList().length) {
    try { dropKnown(); } catch { /* a database that can't be read now: the next write looks again */ }
    delete rbSettings().held;
    saveQueue();
    return nothing;
  }
  try {
    if (!BACKED_UP_SESSION && mightWrite(adds)) { backupMaster(); BACKED_UP_SESSION = true; }
    // renames first: a file renamed and then moved again is looked up under the path rekordbox has
    const rr: RenameResult = renames.length ? renamePaths(renames) : { renamed: [], skipped: [], away: [], errors: [], moved: [] };
    for (const x of rr.moved) core.rbOwnRow(x.to, rowNames(x));
    const notRenamed = new Set([...rr.errors.map((e) => e.path), ...rr.away]);
    rbSettings().renames = renames.filter((x) => notRenamed.has(x.to));
    // a renamed row may be a converted file's: it waits for its new type and size, also when the rest fails
    rbSettings().changed = [...new Set([...changedList(), ...rr.renamed])];
    if (rr.renamed.length) core.saveState();
    const r: AddResult = adds.length ? addPaths(adds) : { added: [], skipped: [], errors: [] };
    for (const p of r.added) core.rbOwnRow(p);
    const done = new Set([...r.added, ...r.skipped]);
    // the rows that are the new file's now (a settled rename brought the replaced file's own row)
    const given = new Set([...done, ...rr.moved.filter((x) => !x.settled).map((x) => x.to)]);
    dropMarks((m) => given.has(m.row));
    rbSettings().pending = pendingList().filter((p) => !done.has(p));
    dropKnown();   // also when the new tracks wait for the user's choice
    // then the rows whose file is another one now
    const fresh = [...changedList()];
    const rf: RefreshResult = fresh.length ? refreshRows(fresh) : { refreshed: [], skipped: [], away: [], errors: [] };
    rbSettings().changed = [...rf.errors.map((e) => e.path), ...rf.away];
    delete rbSettings().held;
    pruneBefore();
    core.saveState();
    const error = (r.errors[0] || rr.errors[0] || rf.errors[0])?.error;
    LAST = { at: Date.now(), added: r.added.length, skipped: r.skipped.length, renamed: rr.renamed.length, ...(error ? { error } : {}) };
    const files = (...lists: string[][]) => new Set(lists.flat()).size;
    return { ...r, saved: files(r.added, rr.renamed, rf.refreshed), failed: files([r, rr, rf].flatMap((x) => x.errors.map((e) => e.path))) };
  } catch (e: any) {
    LAST = { at: Date.now(), added: 0, skipped: 0, error: String(e?.message || e) };
    if (manual) throw e;
    return null;
  } finally { afterWrite(); }
}

/** one thing that waits, and what writing it would do: "write", or why it changes nothing */
export interface PlanItem { kind: "path" | "add" | "file"; name: string; path: string; from?: string;
  what?: "write" | "there" | "unknown" | "gone" | "format"; }
const PLAN_MAX = 500;
/** What waits, compared with rekordbox's collection (read only: the copy of sync while rekordbox may
 *  be open). When it can't be read, `error` says why and the items say nothing of what they would do.
 *  `new_tracks`: some would be added (or can't be told), counted before the list is cut short. */
function plan(closed: boolean): { stamp: string; items: PlanItem[]; more: number; new_tracks: boolean; error: string | null } {
  const pending = pendingList(), renames = renameList(), changed = changedList();
  const item = (kind: PlanItem["kind"], p: string, extra: Partial<PlanItem> = {}): PlanItem => ({ kind, name: core.collDisplay(p), path: p, ...extra });
  let items: PlanItem[] = [], error: string | null = null, db: any = null;
  try {
    db = openDb(true, closed ? masterDbPath() : readPath());
    const cols = columns(db), has = (p: string) => rowPath(db, p) !== null;
    const reached = new Set(renames.filter((x) => renameRow(db, x) !== null).map((x) => x.to));
    for (const x of renames) {
      const old = renameRow(db, x), known = old !== null;
      if (!known && pending.includes(x.to)) continue;   // the new track says it all
      const other = rowPath(db, x.to);
      const what = other !== null && other !== old ? "there" : !known ? "unknown" : fs.existsSync(x.to) ? "write" : "gone";
      items.push(item("path", x.to, { from: x.from, what }));
    }
    for (const p of pending) {
      if (reached.has(p)) continue;   // rekordbox has it under its old path, which the rename above changes
      const what = !FILE_TYPE[path.extname(p).toLowerCase()] ? "format" : !fs.existsSync(p) ? "gone" : has(p) ? "there" : "write";
      items.push(item("add", p, { what }));
    }
    for (const p of changed) {
      if (pending.includes(p)) continue;
      const found = rowPath(db, p);
      const what = !FILE_TYPE[path.extname(p).toLowerCase()] ? "format" : !fs.existsSync(p) ? "gone"
        : reached.has(p) ? "write" : found === null ? "unknown" : rowSays(db, found, fileFields(cols, p)) ? "there" : "write";
      items.push(item("file", p, { what }));
    }
  } catch (e: any) {
    error = String(e?.code || "rb_db_unreadable");
    items = [...renames.map((x) => item("path", x.to, { from: x.from })), ...pending.map((p) => item("add", p)), ...changed.map((p) => item("file", p))];
  } finally { try { db?.close(); } catch { /* ignore */ } }
  const new_tracks = items.some((i) => i.kind === "add" && (!i.what || i.what === "write"));
  return { stamp: queueStamp(), items: items.slice(0, PLAN_MAX), more: Math.max(0, items.length - PLAN_MAX), new_tracks, error };
}

/** how many files something waits for, by the path each ends at */
const waitingCount = (r: any): number => new Set([...(r.pending || []), ...(r.renames || []).map((x: any) => x.to), ...(r.changed || [])]).size;

/** GET-ish status for the Settings card. */
export async function status(): Promise<any> {
  recheck();
  const driver = !!loadDriver();
  const dbp = masterDbPath();
  const found = driver && fs.existsSync(dbp);
  return {
    on: isOn(),
    driver,
    db_found: fs.existsSync(dbp),
    db_path: dbp,
    running: found ? await runningState() : false,   // null: couldn't tell
    pending: pendingList().length + renameList().length + changedList().length,
    renames: renameList().length,
    waiting: waitingCount(rbSettings()),
    adds: pendingList().length,
    held: !!rbSettings().held,
    analysis: rbSettings().analysis || "ask",
    backup: latestBackup() ? path.basename(latestBackup()!) : null,
    last: LAST,
    sync: { min: syncMin(), at: SYNC.at, n: SYNC.n, error: SYNC.error, copy: syncMin() > 0 && fs.existsSync(syncPath()) },
  };
}

/** One file into the rekordbox collection now, on the user's click (Track analysis): rekordbox closed,
 *  master.db backed up once a session first. rekordbox analyses it itself on its next start. */
async function addOne(p0: string): Promise<{ added: boolean; skipped?: string }> {
  const p = path.resolve(p0);
  if (!p0 || !fs.existsSync(p) || !fs.statSync(p).isFile()) throw core.appError("rb_add_gone", "{name} is not there any more", { name: path.basename(p) });
  if (!FILE_TYPE[path.extname(p).toLowerCase()]) throw core.appError("rb_add_format", "rekordbox can't take {name}: it doesn't play this format", { name: path.basename(p) });
  await assertClosed("close rekordbox first, then try again");
  if (!BACKED_UP_SESSION) { backupMaster(); BACKED_UP_SESSION = true; }
  const failed = (error: string) => core.appError("rb_add_failed", "{name} could not be added to rekordbox: {error}", { name: path.basename(p), error });
  // rekordbox may have it under an earlier path that waits to be updated: that row comes, not a second one
  const waits = renameList().filter((x) => x.to === p);
  const changed = changedList(), had = changed.includes(p);
  let r: AddResult;
  try {
    const rr = waits.length ? renamePaths(waits) : null;
    if (rr?.errors.length) throw failed(rr.errors[0].error);
    for (const x of rr?.moved || []) core.rbOwnRow(x.to, rowNames(x));
    // a row that came along may be a converted file's: until it says what the file is now, that waits
    if (rr?.renamed.length && !had) { changed.push(p); core.saveState(); }
    r = addPaths([p]);
    for (const q of r.added) core.rbOwnRow(q);
    if (r.errors.length) throw failed(r.errors[0].error);
    let fresh = false;
    try { fresh = !refreshRows([p]).errors.length; } catch { /* the next write tries again */ }
    const c = changed.indexOf(p);
    if (fresh && c >= 0) changed.splice(c, 1);
    else if (!fresh && c < 0) changed.push(p);
  } finally { afterWrite(); }
  // the file has its row now: what waited to give it one is done, and later changes start from here
  const pending = pendingList(), i = pending.indexOf(p);
  if (i >= 0) pending.splice(i, 1);
  rbSettings().renames = renameList().filter((x) => x.to !== p);
  const marked = marks().some((m) => m.row === p);
  dropMarks((m) => m.row === p);
  if (marked || i >= 0 || waits.length || changed.includes(p) !== had) saveQueue();
  return r.added.length ? { added: true } : { added: false, skipped: "already" };
}

/** POST /api/rekordbox: {op: "status"} · {op: "set", on} · {op: "plan"} · {op: "flush", stamp?, adds?, remember?}
 *  · {op: "discard", stamp} · {op: "analysis", value} · {op: "add", path} · {op: "sync_set", min} · {op: "sync"} · {op: "restore"} */
export async function op(data: any): Promise<any> {
  const what = String(data?.op || "status");
  if (what === "status") return status();
  if (what === "set") {
    rbSettings().on = !!data.on;
    if (!data.on) delete rbSettings().on;
    core.saveState();
    if (data.on) scheduleSweep();
    return status();
  }
  if (what === "plan") {
    const s = await status();
    return { ...s, plan: plan(s.running === false) };
  }
  if (what === "flush") {
    const r = await sweep(true, {
      ...(data.stamp !== undefined ? { stamp: String(data.stamp) } : {}),
      ...(data.adds !== undefined ? { adds: !!data.adds } : {}),
      remember: !!data.remember,
    });
    return { ...(await status()), result: r };
  }
  if (what === "discard") {
    if (data.stamp !== queueStamp()) throw planChanged();
    rbSettings().pending = []; rbSettings().renames = []; rbSettings().changed = [];
    delete LAST?.error;
    saveQueue();
    return status();
  }
  if (what === "analysis") {
    if (!["ask", "add", "skip"].includes(data.value)) throw core.appError("bad_request", "analysis must be ask, add or skip");
    if (data.value === "ask") delete rbSettings().analysis; else rbSettings().analysis = data.value;
    if (data.value === "skip") dropNew();
    saveQueue();
    if (data.value === "add") scheduleSweep();
    return status();
  }
  if (what === "add") return addOne(String(data?.path || ""));
  if (what === "sync_set") {
    const m = Number(data?.min);
    if (!SYNC_STEPS.includes(m)) throw core.appError("bad_request", "unknown sync interval");
    if (m) rbSettings().sync_min = m; else delete rbSettings().sync_min;
    core.saveState();
    syncSchedule();
    if (m) syncNow(true);
    return status();
  }
  if (what === "sync") { syncNow(true); return status(); }
  if (what === "restore") {
    const r = await restoreBackup();
    return { ...(await status()), ...r };
  }
  throw core.appError("bad_request", "unknown rekordbox op");
}

/** the view's `rb` (read without touching the settings): `ask`: new tracks wait for the user's choice
 *  about rekordbox's auto analysis; `error`: why the last write failed, while something still waits */
function viewState(): { on: boolean; waiting: number; held: boolean; ask: boolean; error: string | null } {
  const r = (core.STATE.settings as any)?.rekordbox || {};
  const waiting = waitingCount(r);
  return { on: !!r.on, waiting, held: !!r.held, ask: !!r.pending?.length && !r.analysis, error: (waiting && LAST?.error) || null };
}
/** Wire the module in: core calls the hooks for every file a move, a conversion or their undo changed. */
export function init(): void {
  core.setRbTrack({ info: trackInfo, write: writeCues, undo: undoCues, phrases: writePhrases, phrasesUndo: undoPhrases });
  core.setRbHook((p, from, replaced) => queueAdd(p, from, replaced));
  core.setRbRenameHook((from, to) => queueRename(from, to), isOn);
  core.setRbChangeHook((p, was) => queueChanged(p, was));
  core.setRbBackHook((at, to, restored) => queueBack(at, to, restored));
  core.setRbView(viewState);
  if (isOn() && queued()) scheduleSweep();
  syncSchedule();
  if (syncMin()) setTimeout(() => syncNow(false), 3000).unref?.();
}

// ---------------- periodic sync from a copy of master.db ----------------

/* With sync on (settings.rekordbox.sync_min: 1, 5, 15 or 30 minutes) DJ HQ reads rekordbox from its
   own copy, <data>/rekordbox-sync/master.db, never from the file rekordbox has open: every few
   minutes, when master.db changed, it is copied, the copy checked (the file didn't change while it
   was copied, no journal of a write half done, the copy opens and reads) and only then put in place
   of the last one. Every write DJ HQ makes to rekordbox refreshes the copy at once. */
const SYNC_STEPS = [0, 1, 5, 15, 30];
const SYNC: { at: number | null; n: number; error: string | null; stamp: string; timer: NodeJS.Timeout | null } = { at: null, n: 0, error: null, stamp: "", timer: null };
const syncMin = (): number => { const m = Number(rbSettings().sync_min); return SYNC_STEPS.includes(m) ? m : 0; };
const syncPath = () => path.join(core.dataDir(), "rekordbox-sync", "master.db");
/** where reads go: the copy while sync is on and one exists, else master.db itself */
function readPath(): string {
  if (syncMin() && fs.existsSync(syncPath())) return syncPath();
  return masterDbPath();
}
function syncSchedule(): void {
  if (SYNC.timer) { clearInterval(SYNC.timer); SYNC.timer = null; }
  const m = syncMin();
  if (!m) return;
  SYNC.timer = setInterval(() => syncNow(false), m * 60_000);
  SYNC.timer.unref?.();
}
/** names the state of master.db and its WAL (SYNC.stamp: the one the copy was made from) */
function masterStamp(): string {
  const st = (p: string) => { try { const s = fs.statSync(p); return s.size + ":" + s.mtimeMs; } catch { return "-"; } };
  return st(masterDbPath()) + "|" + st(masterDbPath() + "-wal");
}
/** copy master.db now when it changed since the last copy (`force`: even if it didn't) */
export function syncNow(force: boolean): void {
  if (!syncMin()) return;
  const src = masterDbPath(), dst = syncPath(), tmp = dst + ".tmp";
  try {
    if (!loadDriver()) throw core.appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
    if (!fs.existsSync(src)) throw core.appError("rb_db_missing", "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)", { path: src });
    // a running rekordbox keeps its newest changes (a track just added, its cues) in master.db-wal
    // until it closes: the copy takes the WAL along and folds it in, else it would miss them
    const wal = src + "-wal";
    const busy = () => core.appError("rb_sync_busy", "rekordbox is writing its database; the next round tries again");
    const before = masterStamp();
    if (!force && before === SYNC.stamp && fs.existsSync(dst)) return;
    // a rollback journal with data is a write half done: wait for the next round
    try { if (fs.statSync(src + "-journal").size > 0) throw busy(); } catch (e: any) { if (e?.code === "rb_sync_busy") throw e; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const drop = (base: string) => { for (const x of ["-wal", "-shm", "-journal"]) { try { fs.unlinkSync(base + x); } catch { /* none */ } } };
    drop(tmp);
    fs.copyFileSync(src, tmp);
    try { if (fs.statSync(wal).size > 0) fs.copyFileSync(wal, tmp + "-wal"); } catch { /* no WAL */ }
    if (masterStamp() !== before) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } drop(tmp); throw busy(); }
    // our own copy: open it writable once to fold the WAL into the file, so it stands alone
    const db = openDb(false, tmp);
    try { db.pragma("wal_checkpoint(TRUNCATE)"); db.prepare("SELECT count(*) FROM djmdContent").get(); } finally { try { db.close(); } catch { /* ignore */ } }
    drop(tmp); drop(dst);
    fs.renameSync(tmp, dst);
    SYNC.stamp = before; SYNC.at = Date.now(); SYNC.n++; SYNC.error = null;
    ANALYSIS = null;
    recheck();
  } catch (e: any) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    for (const x of ["-wal", "-shm", "-journal"]) { try { fs.unlinkSync(tmp + x); } catch { /* none */ } }
    SYNC.error = String(e?.code || "rb_db_unreadable");
  }
}
/** after DJ HQ wrote to master.db: the copy follows at once, so reads see the write */
function afterWrite(): void { if (syncMin()) syncNow(true); }

/** rekordbox's own analysis of its tracks: key (as rekordbox shows it) and BPM, by core.rbPathKey
 *  of the file. Read only, and only again when master.db changed. Works whether or not the
 *  collection connection is switched on: nothing is written. */
let ANALYSIS: { stamp: string; map: Map<string, { key: string; bpm: number }> } | null = null;
export function analysis(): { map: Map<string, { key: string; bpm: number }> | null; error: string | null } {
  let stamp = "";
  const src = readPath();
  try { const st = fs.statSync(src); stamp = src + ":" + st.size + ":" + st.mtimeMs; } catch { return { map: null, error: "rb_db_missing" }; }
  if (ANALYSIS && ANALYSIS.stamp === stamp) return { map: ANALYSIS.map, error: null };
  let db: any;
  try { db = openDb(true, src); } catch (e: any) { return { map: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const rows = db.prepare(`SELECT c.FolderPath AS p, c.BPM AS bpm, k.ScaleName AS key FROM djmdContent c
      LEFT JOIN djmdKey k ON k.ID = c.KeyID WHERE c.rb_local_deleted = 0 AND c.FolderPath IS NOT NULL`).all() as any[];
    const map = new Map<string, { key: string; bpm: number }>();
    for (const r of rows) {
      const k = core.rbPathKey(String(r.p));
      if (map.get(k)?.key && !r.key) continue;   // two rows on one path: the one with a key stays
      map.set(k, { key: r.key ? String(r.key) : "", bpm: Number(r.bpm) > 0 ? Math.round(Number(r.bpm)) / 100 : 0 });
    }
    ANALYSIS = { stamp, map };
    return { map, error: null };
  } catch (e: any) {
    return { map: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

// ---------------- the library as rekordbox keeps it (the rekordbox page): read only ----------------

/** a node of rekordbox's tree of folders and playlists (djmdPlaylist); `smart` is the raw SmartList XML of an intelligent one */
export interface RbNode { id: string; parent: string; seq: number; name: string;
  kind: "playlist" | "folder" | "smart" | "other"; special?: true; n: number | null; smart?: string | null }
export interface RbTagValue { id: string; name: string; seq: number; n: number }
export interface RbTagCat { id: string; name: string; seq: number; values: RbTagValue[] }
export interface RbLibraryRead { source: "copy" | "live"; at: number; cloud: boolean; missing: string[];
  nodes: RbNode[]; tags: RbTagCat[]; colors: Record<string, string>;
  /** sha1 of every node's ID, ParentID, Seq, Name and Attribute: what an edit of the tree checks the page's view against */ ver: string;
  /** the collection's size and how many of its tracks are in no playlist (null: the playlists can't be read, so it isn't known) */
  collection: { n: number; orphans: number | null };
  /** the write schema of playlists is all there (what PL_NEEDED, SONGPL_NEEDED and the update counter ask for) */ schema: boolean }
/** `sid`: the djmdSongPlaylist.ID of a playlist row ("" for a collection row); `in_pl`: in how many playlists (a collection row only) */
export interface RbRowRead { no: number; content_id: string; path: string; title: string; artist: string; bpm: number; key: string; sid?: string; in_pl?: number }

/** the columns of a table, or null when the table is not there */
function columnsOf(db: any, table: string): Set<string> | null {
  const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => String(c.name));
  return cols.length ? new Set(cols) : null;
}
/** playlists rekordbox made itself (the root of "All tracks" style lists), shown with a small tag */
const SPECIAL_PLAYLISTS = ["100000", "200000"];
/** what makes a row a trace of Cloud Library Sync (both columns, where they exist) */
const CLOUD_TABLES = ["djmdPlaylist", "djmdSongPlaylist", "djmdMyTag", "djmdSongMyTag", "djmdContent"];

/** named after the file it was read from and its state, WAL included when master.db itself is read:
 *  a running rekordbox keeps fresh changes in master.db-wal, which a read-only connection sees,
 *  so a change to the WAL alone must end the cache too */
function readStamp(src: string): string {
  const st = (p: string) => { try { const s = fs.statSync(p); return s.size + ":" + s.mtimeMs; } catch { return "-"; } };
  return src + "|" + st(src) + (src === masterDbPath() ? "|" + st(src + "-wal") : "");
}
let LIB: { stamp: string; lib: RbLibraryRead } | null = null;

/** whether any row of the tables the page shows is a trace of Cloud Library Sync (`usn` set or `rb_local_synced` 1) */
function cloudTraces(db: any): boolean {
  for (const table of CLOUD_TABLES) {
    const have = columnsOf(db, table);
    if (!have) continue;
    const tests = [have.has("usn") ? "usn IS NOT NULL" : "", have.has("rb_local_synced") ? "rb_local_synced = 1" : ""].filter(Boolean);
    if (tests.length && db.prepare(`SELECT 1 FROM ${table} WHERE ${tests.join(" OR ")} LIMIT 1`).get()) return true;
  }
  return false;
}
/** a name for the state of the tree: the same hash for the same nodes, in any order they were read */
function nodesVer(rows: any[]): string {
  const h = (require("crypto") as typeof import("crypto")).createHash("sha1");
  for (const r of [...rows].sort((a, b) => String(a.ID) < String(b.ID) ? -1 : String(a.ID) > String(b.ID) ? 1 : 0))
    h.update([r.ID, r.ParentID, r.Seq, r.Name, r.Attribute].map((x) => x == null ? "" : String(x)).join("\u0001") + "\u0002");
  return h.digest("hex");
}
/** a name for the order of a playlist's song rows */
const listVer = (sids: string[]): string => (require("crypto") as typeof import("crypto")).createHash("sha1").update(sids.join("\u0001")).digest("hex");
/** the song rows that count as "in a playlist" (D1: a normal playlist, not deleted, not one of rekordbox's own lists),
 *  as SQL over `s` (djmdSongPlaylist) and `p` (djmdPlaylist); null when the tables can't tell */
function memberFrom(db: any): string | null {
  const song = columnsOf(db, "djmdSongPlaylist"), pl = columnsOf(db, "djmdPlaylist");
  if (!song || !pl || !song.has("PlaylistID") || !song.has("ContentID") || !pl.has("ID") || !pl.has("Attribute")) return null;
  return `FROM djmdSongPlaylist s JOIN djmdPlaylist p ON p.ID = s.PlaylistID WHERE CAST(p.Attribute AS INTEGER) = 0
    AND p.ID NOT IN (${SPECIAL_PLAYLISTS.map((x) => `'${x}'`).join(", ")})${song.has("rb_local_deleted") ? " AND s.rb_local_deleted = 0" : ""}${pl.has("rb_local_deleted") ? " AND p.rb_local_deleted = 0" : ""}`;
}
const notDeleted = (db: any, alias: string): string => columnsOf(db, "djmdContent")?.has("rb_local_deleted") ? ` AND ${alias}.rb_local_deleted = 0` : "";
/** how many tracks the collection holds and how many of them are in no playlist */
function collectionCount(db: any): { n: number; orphans: number | null } {
  if (!columnsOf(db, "djmdContent")) return { n: 0, orphans: null };
  const n = Number((db.prepare(`SELECT count(*) AS n FROM djmdContent c WHERE 1 = 1${notDeleted(db, "c")}`).get() as any).n);
  const from = memberFrom(db);
  if (!from) return { n, orphans: null };
  const orphans = Number((db.prepare(`SELECT count(*) AS n FROM djmdContent c WHERE c.ID NOT IN (SELECT s.ContentID ${from} AND s.ContentID IS NOT NULL)${notDeleted(db, "c")}`).get() as any).n);
  return { n, orphans };
}
/** every column an edit of playlists writes must exist (and the update counter's row), else the page only shows them */
const PL_NEEDED = ["ID", "Seq", "Name", "ImagePath", "Attribute", "ParentID", "SmartList", "UUID", "rb_data_status", "rb_local_data_status",
  "rb_local_deleted", "rb_local_synced", "usn", "rb_local_usn", "created_at", "updated_at"];
const SONGPL_NEEDED = ["ID", "PlaylistID", "ContentID", "TrackNo", "UUID", "rb_data_status", "rb_local_data_status", "rb_local_deleted",
  "rb_local_synced", "usn", "rb_local_usn", "created_at", "updated_at"];
function playlistSchemaOk(db: any): boolean {
  const pl = columnsOf(db, "djmdPlaylist"), song = columnsOf(db, "djmdSongPlaylist"), reg = columnsOf(db, "agentRegistry");
  if (!pl || !song || !reg || !reg.has("registry_id") || !reg.has("int_1")) return false;
  if (PL_NEEDED.some((c) => !pl.has(c)) || SONGPL_NEEDED.some((c) => !song.has(c))) return false;
  return !!db.prepare("SELECT 1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get();
}

/** The folders, playlists and My Tag of rekordbox's library, from where reads go (readPath). Never
 *  writes, never needs rekordbox closed. A table or column this rekordbox doesn't have goes into
 *  `missing` and its part comes back empty. */
export function readLibrary(): { lib: RbLibraryRead | null; error: string | null } {
  const src = readPath();
  const stamp = readStamp(src);
  const copy = src !== masterDbPath();
  if (!fs.existsSync(src)) return { lib: null, error: "rb_db_missing" };
  const from = () => copy ? { source: "copy" as const, at: SYNC.at ?? (() => { try { return fs.statSync(src).mtimeMs; } catch { return Date.now(); } })() }
    : { source: "live" as const, at: Date.now() };
  if (LIB && LIB.stamp === stamp) return { lib: { ...LIB.lib, ...from() }, error: null };
  let db: any;
  try { db = openDb(true, src); } catch (e: any) { return { lib: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const missing: string[] = [];
    const cols = new Map<string, Set<string> | null>();
    const need = (table: string, wanted: string[]): boolean => {
      if (!cols.has(table)) cols.set(table, columnsOf(db, table));
      const have = cols.get(table);
      if (!have) { missing.push(table); return false; }
      const lack = wanted.filter((c) => !have.has(c));
      for (const c of lack) missing.push(table + "." + c);
      return !lack.length;
    };
    const live = (table: string) => cols.get(table)?.has("rb_local_deleted") ? " WHERE rb_local_deleted = 0" : "";

    // how many tracks each playlist holds and each My Tag value is on
    const counts = new Map<string, number>();
    const haveSongs = need("djmdSongPlaylist", ["PlaylistID", "ContentID"]);
    if (haveSongs) for (const r of db.prepare(`SELECT PlaylistID AS id, count(*) AS n FROM djmdSongPlaylist${live("djmdSongPlaylist")} GROUP BY PlaylistID`).all() as any[]) counts.set(String(r.id), Number(r.n));
    const tagCounts = new Map<string, number>();
    if (need("djmdSongMyTag", ["MyTagID", "ContentID"]))
      for (const r of db.prepare(`SELECT MyTagID AS id, count(*) AS n FROM djmdSongMyTag${live("djmdSongMyTag")} GROUP BY MyTagID`).all() as any[]) tagCounts.set(String(r.id), Number(r.n));

    // the tree
    const nodes: RbNode[] = [];
    const verRows: any[] = [];
    if (need("djmdPlaylist", ["ID", "Seq", "Name", "Attribute", "ParentID"])) {
      const haveSmart = cols.get("djmdPlaylist")!.has("SmartList");
      if (!haveSmart) missing.push("djmdPlaylist.SmartList");
      const rows = db.prepare(`SELECT ID, Seq, Name, Attribute, ParentID${haveSmart ? ", SmartList" : ""} FROM djmdPlaylist${live("djmdPlaylist")} ORDER BY Seq, ID`).all() as any[];
      for (const r of rows) {
        verRows.push(r);
        const attr = Number(r.Attribute);
        const kind: RbNode["kind"] = attr === 0 ? "playlist" : attr === 1 ? "folder" : attr === 4 ? "smart" : "other";
        const id = String(r.ID);
        const n: RbNode = { id, parent: r.ParentID == null || r.ParentID === "" ? "root" : String(r.ParentID), seq: Number(r.Seq) || 0,
          name: String(r.Name ?? ""), kind, n: kind === "folder" || kind === "smart" || !haveSongs ? null : counts.get(id) ?? 0 };
        if (SPECIAL_PLAYLISTS.includes(id)) n.special = true;
        if (kind === "smart") n.smart = r.SmartList == null ? null : String(r.SmartList);
        nodes.push(n);
      }
      // a parent that is no folder, or one that leads round in a circle: the node goes to the root
      const byId = new Map(nodes.map((x) => [x.id, x]));
      for (const x of nodes) {
        const seen = new Set<string>([x.id]);
        let at = x;
        for (;;) {
          if (at.parent === "root") break;
          const up = byId.get(at.parent);
          if (!up || up.kind !== "folder" || seen.has(up.id)) { at.parent = "root"; break; }
          seen.add(up.id); at = up;
        }
      }
    }

    // My Tag: categories with their values
    const tags: RbTagCat[] = [];
    if (need("djmdMyTag", ["ID", "Seq", "Name", "Attribute", "ParentID"])) {
      const rows = db.prepare(`SELECT ID, Seq, Name, Attribute, ParentID FROM djmdMyTag${live("djmdMyTag")} ORDER BY Seq, ID`).all() as any[];
      const cats = new Map<string, RbTagCat>();
      for (const r of rows) if (Number(r.Attribute) === 1 && String(r.ParentID) === "root")
        cats.set(String(r.ID), { id: String(r.ID), name: String(r.Name ?? ""), seq: Number(r.Seq) || 0, values: [] });
      for (const r of rows) if (Number(r.Attribute) === 0) {
        const cat = cats.get(String(r.ParentID));
        if (cat) cat.values.push({ id: String(r.ID), name: String(r.Name ?? ""), seq: Number(r.Seq) || 0, n: tagCounts.get(String(r.ID)) ?? 0 });
      }
      tags.push(...cats.values());
    }

    // colour names (a rule can name one); a rekordbox without them has none to show
    const colors: Record<string, string> = {};
    const colorCols = columnsOf(db, "djmdColor");
    if (colorCols && colorCols.has("ID") && colorCols.has("ColorName"))
      for (const r of db.prepare(`SELECT ID, ColorName FROM djmdColor`).all() as any[]) colors[String(r.ID)] = String(r.ColorName ?? "");

    // traces of Cloud Library Sync, in any of the tables the page shows
    const cloud = cloudTraces(db);
    // the collection and who is in no playlist
    const collection = collectionCount(db);
    const schema = playlistSchemaOk(db);
    const lib: RbLibraryRead = { ...from(), cloud, missing, nodes, tags, colors, ver: nodesVer(verRows), collection, schema };
    LIB = { stamp, lib };
    return { lib, error: null };
  } catch (e: any) {
    return { lib: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** a row of a read the way the page lists it (bpm in rekordbox's hundredths) */
const readRow = (r: any, no: number): RbRowRead => ({ no, content_id: String(r.cid), path: r.p == null ? "" : String(r.p), title: r.title == null ? "" : String(r.title),
  artist: r.artist == null ? "" : String(r.artist), bpm: Number(r.bpm) > 0 ? Math.round(Number(r.bpm)) / 100 : 0, key: r.key == null ? "" : String(r.key) });
/** the SELECT list and joins that give a track its title, artist, BPM and key (`c`: djmdContent), as far as this rekordbox has them */
function trackParts(db: any): { sel: string[]; joins: string; has: (c: string) => boolean } | null {
  const content = columnsOf(db, "djmdContent");
  if (!content) return null;
  const artists = columnsOf(db, "djmdArtist"), keys = columnsOf(db, "djmdKey");
  const withArtist = content.has("ArtistID") && !!artists && artists.has("ID") && artists.has("Name");
  const withKey = content.has("KeyID") && !!keys && keys.has("ID") && keys.has("ScaleName");
  const has = (c: string) => content.has(c);
  return {
    sel: [has("FolderPath") ? "c.FolderPath AS p" : "NULL AS p", has("Title") ? "c.Title AS title" : "NULL AS title", has("BPM") ? "c.BPM AS bpm" : "NULL AS bpm",
      withArtist ? "a.Name AS artist" : "NULL AS artist", withKey ? "k.ScaleName AS key" : "NULL AS key"],
    joins: `${withArtist ? "LEFT JOIN djmdArtist a ON a.ID = c.ArtistID" : ""} ${withKey ? "LEFT JOIN djmdKey k ON k.ID = c.KeyID" : ""}`,
    has,
  };
}

/** The tracks of one playlist in rekordbox's order (TrackNo), with what rekordbox knows of each file and the ID of its
 *  song row (`sid`); `ver` names that order for an edit to check. A rekordbox without the artist or key tables gives "" for those. */
export function readPlaylist(id: string): { rows: RbRowRead[] | null; ver: string; error: string | null } {
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { return { rows: null, ver: "", error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const song = columnsOf(db, "djmdSongPlaylist");
    if (!song || !song.has("PlaylistID") || !song.has("ContentID")) return { rows: [], ver: listVer([]), error: null };
    const parts = trackParts(db);
    const sel = ["s.ContentID AS cid", song.has("TrackNo") ? "s.TrackNo AS no" : "NULL AS no", song.has("ID") ? "s.ID AS sid" : "NULL AS sid", ...(parts ? parts.sel : ["NULL AS p", "NULL AS title", "NULL AS bpm", "NULL AS artist", "NULL AS key"])];
    const sql = `SELECT ${sel.join(", ")} FROM djmdSongPlaylist s
      ${parts ? `LEFT JOIN djmdContent c ON c.ID = s.ContentID${parts.has("rb_local_deleted") ? " AND c.rb_local_deleted = 0" : ""}` : ""}
      ${parts ? parts.joins : ""}
      WHERE s.PlaylistID = ?${song.has("rb_local_deleted") ? " AND s.rb_local_deleted = 0" : ""}
      ORDER BY ${song.has("TrackNo") ? "s.TrackNo, " : ""}${song.has("ID") ? "s.ID" : "s.ContentID"}`;
    const rows = db.prepare(sql).all(String(id)) as any[];
    return { rows: rows.map((r, i) => ({ ...readRow(r, i + 1), sid: r.sid == null ? "" : String(r.sid) })), ver: listVer(rows.map((r) => r.sid == null ? "" : String(r.sid))), error: null };
  } catch {
    return { rows: null, ver: "", error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** Every track of rekordbox's collection (not deleted), each with the number of playlists it is in (D1: normal playlists
 *  only); `only: "orphans"` keeps those in none. Rows are in title order. */
export function readCollection(only?: "orphans"): { rows: RbRowRead[] | null; error: string | null } {
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { return { rows: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const parts = trackParts(db);
    if (!parts) return { rows: [], error: null };
    const inPl = new Map<string, number>();
    const from = memberFrom(db);
    if (from) for (const r of db.prepare(`SELECT s.ContentID AS cid, count(DISTINCT s.PlaylistID) AS n ${from} AND s.ContentID IS NOT NULL GROUP BY s.ContentID`).all() as any[]) inPl.set(String(r.cid), Number(r.n));
    const rows = db.prepare(`SELECT c.ID AS cid, ${parts.sel.join(", ")} FROM djmdContent c ${parts.joins}
      WHERE 1 = 1${notDeleted(db, "c")} ORDER BY ${parts.has("Title") ? "c.Title COLLATE NOCASE, " : ""}c.ID`).all() as any[];
    const out: RbRowRead[] = [];
    for (const r of rows) {
      const n = inPl.get(String(r.cid)) ?? 0;
      if (only === "orphans" && (n > 0 || !from)) continue;
      out.push({ ...readRow(r, out.length + 1), in_pl: n });
    }
    return { rows: out, error: null };
  } catch {
    return { rows: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

// ---------------- cues (Track analysis) ----------------

/** a cue as DJ HQ keeps it: a hot cue (slot 0–7 = A–H) or a memory cue; a loop has `out` */
export interface Cue { kind: "hot" | "memory"; slot?: number; ms: number; out?: number | null; comment?: string; color?: string; rb_color?: [number, number] | null; active?: boolean; }
/** djmdCue.Kind of hot cues A–H (4 is not used by rekordbox); memory cues are 0 */
const HOT_KIND = [1, 2, 3, 5, 6, 7, 8, 9];
/** rekordbox counts positions in frames of 1/150 s besides milliseconds */
/** rekordbox's frame (1/150 s) of a time, rounded down as rekordbox does */
const frames = (ms: number) => Math.floor(ms * 150 / 1000);

/** rekordbox's analysis files: "share" beside master.db (or the installed rekordbox's, when a
 *  test points DJHQ_RB_DB at a copy) */
const shareDir = () => {
  const own = path.join(path.dirname(masterDbPath()), "share");
  if (fs.existsSync(own)) return own;
  const base = process.platform === "win32" ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Pioneer", "rekordbox")
    : path.join(os.homedir(), "Library", "Pioneer", "rekordbox");
  return path.join(base, "share");
};

/** the djmdContent row of a file, or null when rekordbox has no such file */
function contentOf(db: any, p: string): any | null {
  const key = core.rbPathKey(p);
  const rows = db.prepare("SELECT ID, UUID, FolderPath, AnalysisDataPath FROM djmdContent WHERE rb_local_deleted = 0 AND FileNameL = ?").all(path.basename(p)) as any[];
  return rows.find((r) => core.rbPathKey(String(r.FolderPath)) === key)
    || (db.prepare("SELECT ID, UUID, FolderPath, AnalysisDataPath FROM djmdContent WHERE rb_local_deleted = 0").all() as any[])
      .find((r) => core.rbPathKey(String(r.FolderPath)) === key) || null;
}
const cueRows = (db: any, id: string) => db.prepare("SELECT * FROM djmdCue WHERE ContentID = ? AND rb_local_deleted = 0 ORDER BY InMsec").all(id) as any[];
function toCue(r: any): Cue | null {
  const k = Number(r.Kind), out = Number(r.OutMsec) > 0 ? Number(r.OutMsec) : null;
  const rb_color: [number, number] = [r.Color == null ? -1 : Number(r.Color), r.ColorTableIndex == null ? 0 : Number(r.ColorTableIndex)];
  const hex = core.RB_PALETTE[rb_color[1]], color = hex ? { color: hex } : {};
  if (k === 0) return { kind: "memory", ms: Number(r.InMsec), out, comment: r.Comment || "", rb_color, ...color, ...(out && Number(r.ActiveLoop) === 1 ? { active: true } : {}) };
  const slot = HOT_KIND.indexOf(k);
  return slot < 0 ? null : { kind: "hot", slot, ms: Number(r.InMsec), out, comment: r.Comment || "", rb_color, ...color };
}
/** the colour this rekordbox gives a new cue of a kind: the one most of its own cues of that kind
 *  carry ([Color, ColorTableIndex]); none yet: no colour (-1, 0), as rekordbox writes it */
function slotColor(db: any, kind: number): [number, number] {
  const r = db.prepare("SELECT Color, ColorTableIndex, count(*) n FROM djmdCue WHERE Kind = ? AND rb_local_deleted = 0 AND ColorTableIndex IS NOT NULL GROUP BY Color, ColorTableIndex ORDER BY n DESC LIMIT 1").get(kind) as any;
  return r ? [Number(r.Color), Number(r.ColorTableIndex)] : [-1, 0];
}

/** What rekordbox has for one file: its cues and its beat grid (from the ANLZ .DAT file).
 *  Read-only; `error` says why it can't be read (no database, no driver, unknown format). */
/** a title or artist compared loosely: case, accents and punctuation do not count */
const looseName = (s: unknown) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
type Other = { path: string; exists: boolean; cues: Cue[] };
/** rekordbox entries of the same recording at other paths (another copy of the file, a backup):
 *  same title and artist as the file's tags and the same length (±2 s); at most five */
function othersOf(db: any, p: string, hint?: { artist?: string; title?: string; dur?: number }): Other[] {
  const title = looseName(hint?.title), artist = looseName(hint?.artist), dur = Number(hint?.dur) || 0;
  if (!title) return [];
  const key = core.rbPathKey(p), out: Other[] = [];
  let rows: any[];
  try {
    rows = db.prepare("SELECT c.ID, c.FolderPath, c.Title, c.Length, a.Name AS Artist FROM djmdContent c LEFT JOIN djmdArtist a ON a.ID = c.ArtistID WHERE c.rb_local_deleted = 0").all() as any[];
  } catch { return []; }   // an older schema without djmdArtist: no guess
  for (const r of rows) {
    if (looseName(r.Title) !== title) continue;
    if (artist && r.Artist && looseName(r.Artist) !== artist) continue;
    if (dur && Number(r.Length) > 0 && Math.abs(Number(r.Length) - dur) > 2) continue;
    const fp = String(r.FolderPath || "");
    if (!fp || core.rbPathKey(fp) === key) continue;
    out.push({ path: fp, exists: fs.existsSync(fp), cues: cueRows(db, String(r.ID)).map(toCue).filter(Boolean) as Cue[] });
    if (out.length >= 5) break;
  }
  // the ones with cues first
  return out.sort((a, b) => b.cues.length - a.cues.length);
}
/** the phrases of a file's .EXT analysis, as the page shows them; null when it has none */
function phrasesOf(ext: string | null): any {
  if (!ext) return null;
  let b: Buffer;
  try { b = fs.readFileSync(ext); } catch { return null; }
  const r = phrases.readPhrases(b);
  return r ? { mood: r.mood, end_beat: r.end_beat, list: r.list, editable: !r.masked, sha: r.sha } : null;
}
/** where rekordbox keeps a track's phrase analysis: the .EXT next to its .DAT */
const extOf = (c: any): string | null => c && c.AnalysisDataPath ? path.join(shareDir(), String(c.AnalysisDataPath)).replace(/\.DAT$/i, ".EXT") : null;
export function trackInfo(p: string, hint?: { artist?: string; title?: string; dur?: number }): { in_rb: boolean; cues: Cue[]; grid: { ms: number; n: number; bpm: number }[] | null; error?: string; others?: Other[]; phrases?: any } {
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { return { in_rb: false, cues: [], grid: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const c = contentOf(db, p);
    if (!c) return { in_rb: false, cues: [], grid: null, others: othersOf(db, p, hint) };
    const cues = cueRows(db, String(c.ID)).map(toCue).filter(Boolean) as Cue[];
    let grid = null;
    if (c.AnalysisDataPath) {
      try {
        const g = readAnlz(fs.readFileSync(path.join(shareDir(), String(c.AnalysisDataPath))));
        if (g) grid = g.beats;
      } catch { /* not analysed yet, or the file is elsewhere */ }
    }
    return { in_rb: true, cues, grid, phrases: phrasesOf(extOf(c)) };
  } catch (e: any) {
    return { in_rb: false, cues: [], grid: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** Change a file's phrases in rekordbox's .EXT analysis (rekordbox closed): `edits` say where each
 *  phrase starts and which of the file's phrases it continues (phrases left out are merged into the
 *  one before). `sha` is the file as the page read it: a file changed since is not touched. The old
 *  file goes to <data>/rekordbox-backups/anlz/ first; the new one is written next to it and renamed. */
export async function writePhrases(p: string, edits: phrases.PhraseEdit[], sha: string): Promise<{ unchanged?: true; ext?: string; backup?: string; sha_before?: string; sha_after?: string }> {
  await assertClosed();
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { throw core.appError(String(e?.code || "rb_db_unreadable"), "the rekordbox database could not be read"); }
  let ext: string | null;
  try {
    const c = contentOf(db, p);
    if (!c) throw core.appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
    ext = extOf(c);
  } finally { try { db.close(); } catch { /* ignore */ } }
  if (!ext || !fs.existsSync(ext)) throw core.appError("rb_no_phrases", "rekordbox has no phrase analysis for {name}", { name: path.basename(p) });
  const before = fs.readFileSync(ext);
  if (phrases.shaOf(before) !== sha) throw core.appError("rb_phrases_changed", "rekordbox changed the phrases of {name} since they were read; open the file again", { name: path.basename(p) });
  let after: Buffer;
  try { after = phrases.editPhrases(before, edits); }
  catch (e: any) { throw core.appError(String(e?.code || "rb_phrases_bad"), String(e?.message || e), { name: path.basename(p) }); }
  if (after.equals(before)) return { unchanged: true };
  const backup = backupAnlz(ext, before);
  replaceFile(ext, after);
  return { ext, backup, sha_before: phrases.shaOf(before), sha_after: phrases.shaOf(after) };
}
/** Put a phrase write back: the backed-up file returns, unless the file changed since the write. */
export async function undoPhrases(u: { ext: string; backup: string; sha_before: string; sha_after: string }): Promise<void> {
  await assertClosed();
  let now: Buffer;
  try { now = fs.readFileSync(u.ext); } catch { throw core.appError("undo_phrases_changed", "the phrases were changed in rekordbox since, so they stay"); }
  if (phrases.shaOf(now) !== u.sha_after) throw core.appError("undo_phrases_changed", "the phrases were changed in rekordbox since, so they stay");
  let old: Buffer;
  try { old = fs.readFileSync(u.backup); } catch { throw core.appError("undo_gone", "this change can no longer be undone"); }
  if (phrases.shaOf(old) !== u.sha_before) throw core.appError("undo_gone", "this change can no longer be undone");
  replaceFile(u.ext, old);
}
/** a copy of an analysis file before DJ HQ changes it (they are small; all are kept) */
function backupAnlz(file: string, bytes: Buffer): string {
  const dir = path.join(core.dataDir(), "rekordbox-backups", "anlz");
  fs.mkdirSync(dir, { recursive: true });
  const rel = path.relative(shareDir(), file).split(path.sep).join("_").replace(/[^\w.-]+/g, "_");
  const dst = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${rel}`);
  fs.writeFileSync(dst, bytes);
  return dst;
}
/** write next to the file, then rename over it (keeps its mode); the rename is the only change */
function replaceFile(file: string, bytes: Buffer): void {
  const tmp = file + ".djhq-tmp";
  let mode: number | undefined;
  try { mode = fs.statSync(file).mode & 0o777; } catch { /* new */ }
  fs.writeFileSync(tmp, bytes, mode !== undefined ? { mode } : undefined);
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw e; }
}

/** Replace a file's cues in rekordbox with `cues`. Only while rekordbox is closed, after a backup
 *  of master.db (once per session); one transaction: the old rows are marked deleted (as
 *  rekordbox does, so its sync sees it) and the new ones inserted, under one new update number.
 *  Returns the cues rekordbox had before (for Undo). Errors: rb_running, rb_not_in_collection,
 *  rb_db_* from openDb. */
/** what a write changed, for an exact Undo: the rows it deleted (every column, as they were),
 *  the IDs it inserted, and the colours it changed in place */
export interface CueUndo { content: string; deleted: any[]; inserted: string[]; recolored: { id: string; from: [any, any]; to: [number, number] }[];
  /** memory loops whose "turns on by itself" (ActiveLoop) was changed in place */ reactive?: { id: string; from: any; to: number }[] }

/** a cue as rekordbox stores it, for matching a row: kind, in, out (-1: no loop), comment */
const rowKey = (kind: number, ms: number, out: number | null, comment: string) => `${kind}|${ms}|${out && out > ms ? out : -1}|${comment}`;

/** Write a file's cues into rekordbox (closed; master.db backed up once a session first). Only what
 *  changed is touched: a cue that is already there (same kind, place, loop and comment) keeps its row
 *  and every column DJ HQ doesn't know; only its colour changes when DJ HQ's differs. Cues no longer
 *  wanted are deleted (as rekordbox deletes them), new ones inserted the way rekordbox writes its own.
 *  Rows of kinds DJ HQ doesn't model are left alone. Returns the cues before and what to undo. */
export async function writeCues(p: string, cues: Cue[], pads?: string[]): Promise<{ before: Cue[]; backup: string | null; undo: CueUndo | null }> {
  await assertClosed();
  const probe = openDb(true);
  let found: any;
  try { checkSchema(probe); checkCueSchema(probe); found = contentOf(probe, p); } finally { try { probe.close(); } catch { /* ignore */ } }
  if (!found) throw core.appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
  let backup: string | null = null;
  if (!BACKED_UP_SESSION) { backup = backupMaster(); BACKED_UP_SESSION = true; }
  const db = openDb(false);
  try {
    const c = contentOf(db, p), cid = String(c.ID);
    const rows = cueRows(db, cid);
    const before = rows.map(toCue).filter(Boolean) as Cue[];
    const crypto = require("crypto") as typeof import("crypto");
    const freeId = () => {
      for (;;) {
        const id = String(crypto.randomBytes(4).readUInt32BE(0) >>> 1);
        if (!db.prepare("SELECT 1 FROM djmdCue WHERE ID = ?").get(id)) return id;
      }
    };
    const undo: CueUndo = { content: cid, deleted: [], inserted: [], recolored: [], reactive: [] };
    const activeOf = (q: Cue) => (q.kind === "memory" && q.active && q.out ? 1 : 0);
    // pair each wanted cue with a row that already holds it
    const free = rows.filter((r) => Number(r.Kind) === 0 || HOT_KIND.includes(Number(r.Kind)));
    const keep = new Set<any>(), plan: { q: Cue; kind: number; ms: number; out: number | null; row: any }[] = [];
    for (const q of cues) {
      const ms = Math.max(0, Math.round(q.ms)), out = q.out && q.out > ms ? Math.round(q.out) : null;
      const kind = q.kind === "hot" ? HOT_KIND[q.slot ?? 0] : 0;
      const k = rowKey(kind, ms, out, q.comment || "");
      const row = free.find((r) => !keep.has(r) && rowKey(Number(r.Kind), Number(r.InMsec), Number(r.OutMsec) > 0 ? Number(r.OutMsec) : null, r.Comment || "") === k) || null;
      if (row) keep.add(row);
      plan.push({ q, kind, ms, out, row });
    }
    const gone = free.filter((r) => !keep.has(r));
    // a deleted row is kept for Undo as JSON: only plain values survive that
    if (gone.some((r) => Object.values(r).some((v) => v !== null && typeof v === "object")))
      throw core.appError("rb_cue_unknown", "a cue of {name} holds data DJ HQ can't keep, so it is left as it is", { name: path.basename(p) });
    const colors = new Map<number, [number, number]>();
    const colourOf = (q: Cue, kind: number): [number, number] => {
      if (q.color) {
        const idx = core.rbColorIndex(q.color);
        return q.rb_color && q.rb_color[1] === idx ? q.rb_color : [255, idx];
      }
      if (q.rb_color) return q.rb_color;
      // a new hot cue: its pad's colour in DJ HQ, so rekordbox shows what DJ HQ showed
      const pad = q.kind === "hot" && pads ? pads[q.slot ?? 0] : null;
      if (pad && /^#[0-9a-f]{6}$/i.test(pad)) return [255, core.rbColorIndex(pad)];
      if (!colors.has(kind)) colors.set(kind, slotColor(db, kind));
      return colors.get(kind)!;
    };
    const work = plan.filter((x) => !x.row).length + gone.length
      + plan.filter((x) => x.row && x.q.color && core.rbColorIndex(x.q.color) !== Number(x.row.ColorTableIndex ?? 0)).length
      + plan.filter((x) => x.row && x.kind === 0 && activeOf(x.q) !== (Number(x.row.ActiveLoop) === 1 ? 1 : 0)).length;
    if (!work) return { before, backup, undo: null };
    db.transaction(() => {
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      const now = rbNow();
      for (const r of gone) { undo.deleted.push({ ...r }); db.prepare("DELETE FROM djmdCue WHERE ID = ?").run(String(r.ID)); }
      const ins = db.prepare(`INSERT INTO djmdCue (ID, ContentID, InMsec, InFrame, InMpegFrame, InMpegAbs, OutMsec, OutFrame,
        OutMpegFrame, OutMpegAbs, Kind, Color, ColorTableIndex, ActiveLoop, Comment, BeatLoopSize, CueMicrosec,
        InPointSeekInfo, OutPointSeekInfo, ContentUUID, UUID, rb_data_status, rb_local_data_status, rb_local_deleted,
        rb_local_synced, usn, rb_local_usn, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, 0, ?, ?, 0, 0, ?, ?, ?, ?, ?, 0, 0, NULL, NULL, ?, ?, 0, 0, 0, 0, NULL, ?, ?, ?)`);
      for (const x of plan) {
        if (x.row) {
          if (x.kind === 0 && activeOf(x.q) !== (Number(x.row.ActiveLoop) === 1 ? 1 : 0)) {
            undo.reactive!.push({ id: String(x.row.ID), from: x.row.ActiveLoop, to: activeOf(x.q) });
            db.prepare("UPDATE djmdCue SET ActiveLoop = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
              .run(activeOf(x.q), usn, now, String(x.row.ID));
          }
          if (!x.q.color) continue;
          const to = colourOf(x.q, x.kind);
          if (to[1] === Number(x.row.ColorTableIndex ?? 0)) continue;
          undo.recolored.push({ id: String(x.row.ID), from: [x.row.Color, x.row.ColorTableIndex], to });
          db.prepare("UPDATE djmdCue SET Color = ?, ColorTableIndex = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
            .run(to[0], to[1], usn, now, String(x.row.ID));
          continue;
        }
        const col = colourOf(x.q, x.kind), id = freeId();
        undo.inserted.push(id);
        ins.run(id, cid, x.ms, frames(x.ms), x.out ?? -1, x.out ? frames(x.out) : 0, x.kind, col[0], col[1], activeOf(x.q), x.q.comment || "",
          String(c.UUID || ""), uuid4(), usn, now, now);
      }
      touch(db, cid, usn, now);
    })();
    return { before, backup, undo };
  } finally { try { db.close(); } catch { /* ignore */ } afterWrite(); }
}
/** the track and the update counter, after a change to its cues */
function touch(db: any, cid: string, usn: number | null, now: string) {
  db.prepare("UPDATE djmdContent SET updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE ID = ?").run(now, usn, cid);
  if (usn !== null) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
}
/** Undo a write exactly: the inserted rows go, the deleted rows come back with every column, the
 *  colours go back. Refused when the cues were changed in rekordbox since (a row missing or altered). */
export async function undoCues(p: string, u: CueUndo): Promise<void> {
  await assertClosed();
  const changed = () => core.appError("undo_cues_changed", "the cues of {name} were changed in rekordbox since, so they stay", { name: path.basename(p) });
  const probe = openDb(true);
  let found: any;
  try { checkSchema(probe); checkCueSchema(probe); found = contentOf(probe, p); } finally { try { probe.close(); } catch { /* ignore */ } }
  // the record must be about this track's rows
  if (!found || String(found.ID) !== String(u.content) || !Array.isArray(u.inserted) || !Array.isArray(u.deleted) || !Array.isArray(u.recolored)
    || u.deleted.some((r: any) => !r || String(r.ContentID) !== String(u.content))) throw changed();
  if (!BACKED_UP_SESSION) { backupMaster(); BACKED_UP_SESSION = true; }
  const db = openDb(false);
  try {
    const one = (id: string) => db.prepare("SELECT * FROM djmdCue WHERE ID = ?").get(String(id)) as any;
    const mine = (r: any) => r && String(r.ContentID) === String(u.content);
    for (const id of u.inserted) { const r = one(id); if (!mine(r) || Number(r.rb_local_deleted)) throw changed(); }
    for (const r of u.deleted) if (one(String(r.ID))) throw changed();
    for (const x of u.recolored) { const r = one(x.id); if (!mine(r) || Number(r.ColorTableIndex) !== x.to[1]) throw changed(); }
    const reactive = Array.isArray(u.reactive) ? u.reactive : [];
    for (const x of reactive) { const r = one(x.id); if (!mine(r) || (Number(r.ActiveLoop) === 1 ? 1 : 0) !== x.to) throw changed(); }
    // only columns the table has now (a later rekordbox may have dropped one)
    const cols0 = new Set((db.prepare("SELECT name FROM pragma_table_info('djmdCue')").all() as any[]).map((c) => c.name));
    db.transaction(() => {
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      const now = rbNow();
      for (const id of u.inserted) db.prepare("DELETE FROM djmdCue WHERE ID = ? AND ContentID = ?").run(String(id), String(u.content));
      for (const r of u.deleted) {
        const row = { ...r, rb_local_usn: usn ?? r.rb_local_usn, updated_at: now };
        const cols = Object.keys(row).filter((k) => cols0.has(k));
        db.prepare(`INSERT INTO djmdCue (${cols.map((k) => `"${k.replace(/"/g, "")}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((k) => row[k]));
      }
      for (const x of u.recolored)
        db.prepare("UPDATE djmdCue SET Color = ?, ColorTableIndex = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
          .run(x.from[0], x.from[1], usn, now, x.id);
      for (const x of reactive)
        db.prepare("UPDATE djmdCue SET ActiveLoop = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
          .run(x.from, usn, now, x.id);
      touch(db, u.content, usn, now);
    })();
  } finally { try { db.close(); } catch { /* ignore */ } afterWrite(); }
}
