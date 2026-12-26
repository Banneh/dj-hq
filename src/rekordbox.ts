/** Adds DJ HQ's moved-in files to the rekordbox collection, straight into rekordbox's own
 *  database (master.db, SQLite encrypted with SQLCipher; the key is the publicly known one,
 *  kept obfuscated here like pyrekordbox keeps it). The insert mirrors pyrekordbox's
 *  add_content: one djmdContent row with the same fields a row created by rekordbox carries,
 *  plus the local update sequence number (agentRegistry.localUpdateCount), and nothing else.
 *  rekordbox analyses the track itself on its next start.
 *
 *  Safety rules, in order: the feature is off until switched on in Settings, and while it is off every way
 *  of writing rekordbox's files is refused (mustBeOn; reading works); writes happen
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
import { execFile, execFileSync } from "child_process";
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
/** the master.db path the session's backup was taken of (null: none yet); a database that moves takes a new one */
let BACKED_UP_SESSION: string | null = null;
/** the first playlist edit of a session takes its own copy of master.db and masterPlaylists6.xml together;
 *  like BACKED_UP_SESSION it holds the path it backed up */
let BACKED_UP_PL: string | null = null;
const sessionBackedUp = (): boolean => BACKED_UP_SESSION !== null && samePath(BACKED_UP_SESSION, masterDbPath());
const playlistBackedUp = (): boolean => BACKED_UP_PL !== null && samePath(BACKED_UP_PL, masterDbPath());

/** whether two absolute paths name the same place: on Windows normalized and case-insensitive, elsewhere normalized and exact */
export function samePath(a: string, b: string, platform: string = process.platform): boolean {
  if (platform === "win32") return path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
  return path.posix.normalize(a) === path.posix.normalize(b);
}

/** what `resolveMasterDb` reads: all file access goes through it, so the rules are testable on any OS */
export interface MasterEnv {
  platform: string; home: string; appData: string;
  /** the text of a file, or null when it isn't there or can't be read */
  readFile: (p: string) => string | null;
  /** what a path is, or null when it isn't there */
  kind: (p: string) => "file" | "dir" | null;
}

/** the options file of rekordbox's background agent; it holds `db-path`, the full path of master.db
 *  (location and format as pyrekordbox reads them, unverified on a real install) */
function optionsFile(env: Pick<MasterEnv, "platform" | "home" | "appData">): string {
  if (env.platform === "win32") return path.win32.join(env.appData, "Pioneer", "rekordboxAgent", "storage", "options.json");
  return path.posix.join(env.home, "Library", "Application Support", "Pioneer", "rekordboxAgent", "storage", "options.json");
}

/** where rekordbox 6 / 7 keeps master.db. A set `db-path` is always the database in use, plugged in or not:
 *  1. no options file, unreadable text, broken JSON, no `db-path` or a value that is not an absolute path: the default place;
 *  2. otherwise the target is the value when it is called master.db, else the value's master.db (a folder);
 *  3. a target that is the default place: `moved: false`;
 *  4. any other target: `moved: true`, plus `away: true` when neither the file nor its folder is there (a drive that is
 *     not connected). It never turns into the default place: that would send a Restore to the wrong database. */
export function resolveMasterDb(env: MasterEnv): { path: string; moved: boolean; defaultPath: string; away?: true } {
  const win = env.platform === "win32";
  const P = win ? path.win32 : path.posix;
  const defaultPath = win ? P.join(env.appData, "Pioneer", "rekordbox", "master.db") : P.join(env.home, "Library", "Pioneer", "rekordbox", "master.db");
  const dflt = { path: defaultPath, moved: false, defaultPath };
  try {
    const text = env.readFile(optionsFile(env));
    if (text === null) return dflt;
    const opts = JSON.parse(text)?.options;
    let value: unknown;
    if (Array.isArray(opts)) value = opts.find((x) => Array.isArray(x) && x[0] === "db-path")?.[1];
    else if (opts && typeof opts === "object") value = opts["db-path"];
    if (typeof value !== "string" || !value || !P.isAbsolute(value)) return dflt;
    const v = P.normalize(value);
    const target = P.basename(v).toLowerCase() === "master.db" ? v : P.join(v, "master.db");
    if (samePath(target, defaultPath, env.platform)) return { path: target, moved: false, defaultPath };
    const away = env.kind(target) !== "file" && env.kind(P.dirname(target)) !== "dir";
    return away ? { path: target, moved: true, defaultPath, away: true } : { path: target, moved: true, defaultPath };
  } catch { return dflt; }
}

/** the options file's text, read again only when its mtime or size change (`masterStamp` asks often) */
const OPTIONS_CACHE = new Map<string, { sig: string; text: string }>();
function cachedRead(p: string): string | null {
  let sig: string;
  try { const s = fs.statSync(p); sig = s.mtimeMs + "|" + s.size; } catch { OPTIONS_CACHE.delete(p); return null; }
  const hit = OPTIONS_CACHE.get(p);
  if (hit && hit.sig === sig) return hit.text;
  try {
    const text = fs.readFileSync(p, "utf8");
    OPTIONS_CACHE.set(p, { sig, text });
    return text;
  } catch { OPTIONS_CACHE.delete(p); return null; }
}

const realKind = (p: string): "file" | "dir" | null => {
  try { const s = fs.statSync(p); return s.isFile() ? "file" : s.isDirectory() ? "dir" : null; } catch { return null; }
};

/** the master.db in use and whether it is away from the default place. DJHQ_RB_DB (tests; never in the
 *  packaged app) wins and then nothing real is read: no options file, no home folder */
function resolved(): { path: string; moved: boolean; defaultPath: string; away?: true } {
  const test = !__dirname.includes("app.asar") && process.env.DJHQ_RB_DB;
  if (test) return { path: test, moved: false, defaultPath: test };
  const home = os.homedir();
  return resolveMasterDb({
    platform: process.platform, home,
    appData: process.env.APPDATA || path.join(home, "AppData", "Roaming"),
    readFile: cachedRead, kind: realKind,
  });
}

/** the master.db of this computer's rekordbox 6 / 7: the default place, or where the agent's options
 *  file says it was moved (DJHQ_RB_DB overrides it in tests; never in the packaged app) */
export function masterDbPath(): string {
  return resolved().path;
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
/** the switch is on, and has not been off since what runs now was asked for (core.rbAsked) */
const stillOn = (): boolean => isOn() && core.rbAskedOffs() === core.rbOffs();
/** The connection switch, asked by every way of writing rekordbox's files: while it is off nothing is written, and what
 *  was asked for before it went off is not written after it is on again either. It is synchronous, so a write that asks
 *  and then writes without an await can't have it switched off in between. */
function mustBeOn(): void {
  if (!stillOn()) throw core.appError("rb_off", "the rekordbox connection is off in Settings");
}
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
    const [cmd, args] = processQuery();
    execFile(cmd, args, { timeout: 10000, windowsHide: true }, (e: any, out) => resolve(processAnswer(e ? e.code ?? "failed" : undefined, e ? "" : String(out))));
  });
}
const processQuery = (): [string, string[]] => process.platform === "win32"
  ? ["tasklist", ["/FI", "IMAGENAME eq rekordbox.exe", "/NH"]] : ["pgrep", ["-x", "rekordbox"]];
/** `failed`: the exit code (or why it didn't run), undefined on success */
function processAnswer(failed: unknown, out: string): boolean | null {
  if (process.platform === "win32") return failed === undefined ? /rekordbox\.exe/i.test(out) : null;
  return failed === undefined ? !!out.trim() : failed === 1 ? false : null;
}
/** runningState without letting anything else run in between: for a write's second look, when it is about to lock or
 *  replace a file (a backup takes time, and rekordbox may have been started meanwhile) */
function runningStateNow(): boolean | null {
  const test = testRunning();
  if (test !== undefined) return test;
  const [cmd, args] = processQuery();
  try { return processAnswer(undefined, String(execFileSync(cmd, args, { timeout: 10000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }))); }
  catch (e: any) { return processAnswer(e?.status ?? e?.code ?? "failed", ""); }
}
/** why a write can't go ahead (`st`: runningState), or null when rekordbox is known to be closed */
function notClosed(st: boolean | null, msg: string): Error | null {
  if (st === true) return core.appError("rb_running", msg);
  if (st === null) return core.appError("rb_check_failed", "DJ HQ couldn't check whether rekordbox is open, so it changed nothing; try again");
  return null;
}
const RB_OPEN = "close rekordbox first: it keeps its database open";
function stillClosed(): void {
  const why = notClosed(runningStateNow(), RB_OPEN);
  if (why) throw why;
}
/** `fn` as one transaction that holds the database's write lock from before its first read, so what it checks still
 *  holds when it writes. A database someone else is writing (a rekordbox started meanwhile) is left alone. */
function underLock<T>(db: any, fn: () => T): T {
  try { return db.transaction(fn).immediate() as T; }
  catch (e: any) {
    if (String(e?.code || "").startsWith("SQLITE_BUSY")) throw core.appError("rb_running", RB_OPEN);
    throw e;
  }
}
/** a write goes ahead only with the connection on and rekordbox known to be closed */
function assertWritable(msg = RB_OPEN): Promise<void> {
  return core.rbAsked(async () => {
    mustBeOn();
    const why = notClosed(await runningState(), msg);
    mustBeOn();   // the switch can change while the process list is read
    if (why) throw why;
  });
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

/** rekordbox's own copy of the playlist tree, next to master.db (playlist edits keep it in step) */
const plXmlPath = (): string => path.join(path.dirname(masterDbPath()), "masterPlaylists6.xml");
/** the playlist file's backup that goes with a master.db backup (same stamp) */
const xmlBackupOf = (dbBackup: string): string => dbBackup.replace(/-master\.db$/, "-masterPlaylists6.xml");

/** Copy master.db (and its WAL / SHM, when rekordbox left one, and masterPlaylists6.xml when it is there) to the
 *  backups, once per DJ HQ session before the first write; the last few backups are kept. */
function backupMaster(): string {
  const src = masterDbPath();
  const dir = path.join(core.dataDir(), "rekordbox-backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dst = path.join(dir, `${stamp}-master.db`);
  // master.db goes in last, under a temp name renamed at the end: a copy is only ever listed with the record of the
  // database it came from, and a failure takes back everything already made for this stamp
  const made: string[] = [];
  const put = (from: string, to: string) => { made.push(to); fs.copyFileSync(from, to); };
  try {
    made.push(sourceFileOf(dst));
    fs.writeFileSync(sourceFileOf(dst), src, "utf8");
    for (const sfx of ["-wal", "-shm"]) if (fs.existsSync(src + sfx)) put(src + sfx, dst + sfx);
    const xml = path.join(path.dirname(src), "masterPlaylists6.xml");
    if (fs.existsSync(xml)) put(xml, xmlBackupOf(dst));
    put(src, dst + ".tmp");
    fs.renameSync(dst + ".tmp", dst);
  } catch (e) {
    for (const f of made) { try { fs.unlinkSync(f); } catch { /* not made */ } }
    throw e;
  }
  const all = fs.readdirSync(dir).filter((f) => /-master\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) {
    for (const sfx of ["", "-wal", "-shm", ".src"]) { try { fs.unlinkSync(path.join(dir, f + sfx)); } catch { /* gone */ } }
    try { fs.unlinkSync(xmlBackupOf(path.join(dir, f))); } catch { /* none */ }
  }
  return dst;
}
/** the sidecar next to a copy of master.db (a backup, the sync copy): the path of the database it was copied from */
const sourceFileOf = (copy: string): string => copy + ".src";
/** the database a copy was made from, or null when there is no readable sidecar (a backup made before the path was
 *  recorded came from the default place, because every copy then was: the caller says so; the sync copy never counts) */
function sourceOf(copy: string): string | null {
  try { return fs.readFileSync(sourceFileOf(copy), "utf8"); } catch { return null; }
}
/** the newest backup in <data>/rekordbox-backups made from `forPath` (the database in use), if any */
export function latestBackup(forPath: string = masterDbPath()): string | null {
  const dir = path.join(core.dataDir(), "rekordbox-backups");
  let all: string[] = [];
  try { all = fs.readdirSync(dir).filter((f) => /-master\.db$/.test(f)).sort(); } catch { return null; }
  for (let i = all.length - 1; i >= 0; i--) {
    const f = path.join(dir, all[i]);
    if (samePath(sourceOf(f) ?? resolved().defaultPath, forPath)) return f;
  }
  return null;
}
/** Put the backup Settings showed back in place of the database path it showed, and the playlist file that was backed up with it
 *  (rekordbox must not be running). `shown` is what the status answered: `backup` (its `backup`) and `dbPath` (its `db_path`); a backup
 *  that is not one of that database, or a database that is no longer the one in use, writes nothing (`rb_restore_changed`; `rb_no_backup`
 *  for a backup that is not there). master.db, its -wal / -shm and the playlist file all come from that one path: nothing is looked up
 *  again after the close check, so a drive that goes meanwhile never sends a write to the default place. The target must be a file named
 *  master.db: an existing one is replaced as it is (a damaged one too), a missing one is made again when its folder is there.
 *  Every file is first copied to `<name>.djhq-restore.tmp` in that folder, and only when all are there renamed into place (a full
 *  drive, `rb_restore_no_space`, replaces nothing); the answer is success only when master.db is still there after the renames. */
export async function restoreBackup(shown: { backup: unknown; dbPath: unknown }): Promise<{ restored: string }> {
  const dbPath = shown?.dbPath, backup = shown?.backup;
  if (typeof dbPath !== "string" || !dbPath || !path.isAbsolute(dbPath)) throw core.appError("bad_request", "the database path Settings showed is needed");
  const noBackup = () => core.appError("rb_no_backup", "there is no rekordbox backup to restore");
  const dir = path.join(core.dataDir(), "rekordbox-backups");
  if (typeof backup !== "string" || !backup || backup !== path.basename(backup) || !/-master\.db$/.test(backup)) throw noBackup();
  const src = path.join(dir, backup);
  let isFile = false;
  try { isFile = fs.statSync(src).isFile(); } catch { isFile = false; }
  if (!isFile) throw noBackup();
  const dst = dbPath;
  const folderThere = (): boolean => { try { return fs.statSync(path.dirname(dst)).isDirectory(); } catch { return false; } };
  const missing = () => core.appError("rb_db_missing", "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)", { path: dst });
  const away = () => core.appError("rb_db_away", "the folder of rekordbox's database is not there (a drive that is not connected?)", { path: dst });
  // the card's database and backup must still be what is in use now (also after the close check, which can take a while)
  const check = () => {
    if (!folderThere()) throw away();
    if (!samePath(masterDbPath(), dst) || !samePath(sourceOf(src) ?? resolved().defaultPath, dst))
      throw core.appError("rb_restore_changed", "rekordbox's database or its backup changed since Settings showed them, so nothing was restored");
  };
  check();
  await assertWritable("close rekordbox first, then try again");
  check();
  const unreadable = () => core.appError("rb_db_unreadable", "the rekordbox database could not be read (an unsupported rekordbox version?)");
  if (path.basename(dst).toLowerCase() !== "master.db") throw unreadable();
  let st: fs.Stats | null = null;
  try { st = fs.statSync(dst); } catch { st = null; }
  if (st && !st.isFile()) throw unreadable();
  // every file goes to a temp name on the database's own drive first; nothing at the destination changes until all of
  // them are there (a full drive replaces nothing), then each is renamed into place
  const TMP = ".djhq-restore.tmp";
  const folder = path.dirname(dst);
  const pairs: Array<{ from: string; to: string; sfx: string }> = [{ from: src, to: dst, sfx: "" }];
  for (const sfx of ["-wal", "-shm"]) if (fs.existsSync(src + sfx)) pairs.push({ from: src + sfx, to: dst + sfx, sfx });
  if (fs.existsSync(xmlBackupOf(src))) pairs.push({ from: xmlBackupOf(src), to: path.join(folder, "masterPlaylists6.xml"), sfx: "xml" });
  const staged: string[] = [];
  const dropStaged = () => { for (const f of staged.splice(0)) { try { fs.unlinkSync(f); } catch { /* not there */ } } };
  try {
    for (const x of pairs) { staged.push(x.to + TMP); fs.copyFileSync(x.from, x.to + TMP); }
  } catch (e: any) {
    dropStaged();
    // the drive went while Restore was copying: it is not there, which is what the user is told
    if (!folderThere()) throw away();
    if (e && e.code === "ENOSPC") throw core.appError("rb_restore_no_space", "not enough free space on the database's drive, so nothing was restored");
    throw e;
  }
  try { stillClosed(); } catch (e) { dropStaged(); throw e; }   // copying a large database takes a while
  try {
    for (const x of pairs) {
      fs.renameSync(x.to + TMP, x.to);
      staged.shift();
      // a backup without a WAL / SHM leaves none of the replaced database's behind
      if (x.sfx === "") for (const sfx of ["-wal", "-shm"]) if (!pairs.some((y) => y.sfx === sfx)) { try { fs.unlinkSync(dst + sfx); } catch { /* none */ } }
    }
  } catch (e) {
    dropStaged();
    if (!folderThere()) throw away();
    throw e;
  }
  // the drive may have gone right after the renames: success is only reported for a database that is there
  if (!folderThere()) throw away();
  let there = false;
  try { there = fs.statSync(dst).isFile(); } catch { there = false; }
  if (!there) throw missing();
  return { restored: backup };
}

/** what opens an SQLCipher database with rekordbox's key (openDb; the tests make their own) */
export function applyKey(db: any): void {
  db.pragma("cipher='sqlcipher'");
  db.pragma("legacy=4");
  db.pragma(`key='${dbKey()}'`);
  db.pragma("busy_timeout = 5000");
}

/** open master.db; throws rb_db_missing / rb_driver_missing / rb_db_unreadable. While the connection is off a writable
 *  open of the database in use throws rb_off, and a read of it opens DJ HQ's copy instead (ownCopy): even a read-only
 *  open makes or changes master.db-wal and -shm next to the file it opens. */
function openDb(readonly: boolean, file?: string, putBack = false): any {
  let p = file || masterDbPath();
  const theirs = samePath(p, masterDbPath());
  if (!readonly && theirs) mustBeOn();
  const Driver = loadDriver();
  if (!Driver) throw core.appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
  if (theirs && !isOn()) p = ownCopy();
  if (!fs.existsSync(p)) throw core.appError("rb_db_missing", "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)", { path: p });
  const db = new Driver(p, { readonly });
  try {
    applyKey(db);
    db.prepare("SELECT count(*) FROM djmdContent").get();
  } catch (e: any) {
    try { db.close(); } catch { /* ignore */ }
    if (String(e?.code || "").startsWith("SQLITE_BUSY")) throw core.appError("rb_running", RB_OPEN);
    throw core.appError("rb_db_unreadable", "the rekordbox database could not be read (an unsupported rekordbox version?)", { error: String(e?.message || e) });
  }
  // a writer's next step is to lock the database, so it looks for rekordbox once more (`putBack`: a write that failed
  // its own check is being taken back, which goes ahead regardless)
  if (!readonly && theirs && !putBack) {
    try { stillClosed(); } catch (e) { try { db.close(); } catch { /* ignore */ } throw e; }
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
/** a random 28-bit id (>= 100) unused in the column (of djmdContent, or of the table named), as pyrekordbox generates them */
function unusedId(db: any, column: "ID" | "rb_file_id", table: "djmdContent" | "djmdPlaylist" = "djmdContent"): number {
  const crypto = require("crypto") as typeof import("crypto");
  for (let i = 0; i < 1000000; i++) {
    const id = crypto.randomBytes(4).readUInt32BE(0) >>> 4;
    if (id < 100) continue;
    const hit = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(String(id));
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
/** rekordbox's row (its ID) for the file DJ HQ has at `p`: under an earlier name while a rename of it waits (a row at
 *  `p` is then another track's: "" when rekordbox has nothing under the earlier names), else at `p`. Null: none, or it
 *  can't be read. */
export function rowId(p: string): string | null {
  let db: any;
  try { db = openDb(true, readPath()); } catch { return null; }
  try {
    const at = (q: string): string | null => { const c = contentOf(db, q); return c ? String(c.ID) : null; };
    const waits = renameList().filter((x) => x.to === p && !x.settled);
    if (!waits.length) return at(p);
    for (const x of waits) { const found = renameRow(db, x); if (found !== null) return at(found); }
    return at(p) === null ? null : "";
  } catch { return null; } finally { try { db.close(); } catch { /* ignore */ } }
}
/** a write that waited goes to the row it was confirmed for, never to another one that has the file's name by now */
const otherTrack = (p: string) => core.appError("rb_other_track", "rekordbox has another track at the name {name} now, so nothing was saved to it", { name: path.basename(p) });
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
    const tx = (x: Rename): boolean => {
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
    };
    for (const r of list) {
      try { if (!fs.existsSync(r.to)) missing(out, r.to); else if (underLock(db, () => tx(r))) { out.renamed.push(r.to); out.moved.push(r); } else out.skipped.push(r.to); }
      catch (e: any) { if (e?.code === "rb_running") throw e; out.errors.push({ path: r.to, error: String(e?.message || e) }); }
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
    const tx = (p: string): boolean => {
      if (rowPath(db, p) !== null) return false;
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
      return true;
    };
    for (const p of paths) {
      try {
        if (!FILE_TYPE[path.extname(p).toLowerCase()]) { out.skipped.push(p); continue; }   // a format rekordbox has no type for (OGG)
        if (!fs.existsSync(p)) { out.skipped.push(p); continue; }
        if (underLock(db, () => tx(p))) out.added.push(p); else out.skipped.push(p);
      } catch (e: any) {
        if (e?.code === "rb_running") throw e;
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
    const tx = (p: string): boolean => {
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
    };
    for (const p of paths) {
      try { if (!fs.existsSync(p)) missing(out, p); else if (underLock(db, () => tx(p))) out.refreshed.push(p); else out.skipped.push(p); }
      catch (e: any) { if (e?.code === "rb_running") throw e; out.errors.push({ path: p, error: String(e?.message || e) }); }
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
  SWEEP_TIMER = setTimeout(() => { SWEEP_TIMER = null; core.rbAskedNow(() => sweep()).catch(() => { /* reported in LAST */ }); }, 2000);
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
export function sweep(manual = false, confirm: Confirm = {}): Promise<SweepResult | null> {
  return core.rbAsked(() => sweepTurn(manual, confirm));
}
async function sweepTurn(manual: boolean, confirm: Confirm): Promise<SweepResult | null> {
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
  /** off: nothing is written, and a confirmed write is told why */
  const off = (): null => { if (manual) throw core.appError("rb_off", "switch the rekordbox connection on first (Settings > Integrations)"); return null; };
  if (!stillOn()) return off();
  if (!queued()) {
    if (stale()) throw planChanged();
    if (rbSettings().held) saveQueue();
    return nothing;
  }
  if (!manual && rbSettings().held) return null;
  const running = await runningState();
  if (!stillOn()) return off();   // the switch can change while the process list is read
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
    if (!sessionBackedUp() && mightWrite(adds)) { backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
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
    // started after the first look: the same as found open then, what is left waits for the user's word
    if (!manual && e?.code === "rb_running") {
      if (queued()) { rbSettings().held = true; core.saveState(); }
      return null;
    }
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
  // one resolution for the whole answer: db_path and backup always belong together; while the database's drive is
  // away there is no backup to offer (a backup of the default place must never be offered for a moved database)
  const r = resolved();
  const dbp = r.path;
  const bak = r.away ? null : latestBackup(dbp);
  const found = driver && fs.existsSync(dbp);
  return {
    on: isOn(),
    driver,
    db_found: fs.existsSync(dbp),
    db_path: dbp,
    db_away: !!r.away,
    running: found ? await runningState() : false,   // null: couldn't tell
    pending: pendingList().length + renameList().length + changedList().length,
    renames: renameList().length,
    waiting: waitingCount(rbSettings()),
    adds: pendingList().length,
    held: !!rbSettings().held,
    analysis: rbSettings().analysis || "ask",
    backup: bak ? path.basename(bak) : null,
    last: LAST,
    sync: { min: syncMin(), at: SYNC.at, n: SYNC.n, error: SYNC.error, copy: syncMin() > 0 && fs.existsSync(syncPath()) },
  };
}

/** the file rekordbox 5 keeps its library in (name from Pioneer support, unverified on a real install) */
const RB5_LIBRARY = "datafile.edb";

/** music folders to offer, taken from the paths of a rekordbox collection: tracks are grouped by their
 *  top folder (home plus one level, /Volumes/<name> plus one level on macOS, the drive plus one level
 *  on Windows, else the first level) and each group is offered as its deepest common folder. Folders
 *  that are gone are dropped; the biggest come first, five at most. Pure: files are asked through `env`. */
export function proposeFolders(paths: string[], env: { platform: string; home: string; exists: (p: string) => boolean }): Array<{ path: string; files: number }> {
  const win = env.platform === "win32";
  const P = win ? path.win32 : path.posix;
  const fold = (x: string): string => (win ? x.toLowerCase() : x);
  const split = (d: string): { root: string; segs: string[] } => {
    const root = P.parse(d).root;
    return { root, segs: d.slice(root.length).split(P.sep).filter(Boolean) };
  };
  const home = env.home && P.isAbsolute(env.home) ? split(win ? P.normalize(env.home) : env.home) : null;
  const under = (a: string[], b: string[]): boolean => b.length <= a.length && b.every((x, i) => fold(x) === fold(a[i]));
  /** how many leading segments make the top folder of a track's folder */
  const topLen = (root: string, segs: string[]): number => {
    if (home && fold(root) === fold(home.root) && under(segs, home.segs)) return home.segs.length + 1;
    if (env.platform === "darwin" && root === "/" && segs[0] === "Volumes" && segs.length >= 2) return 3;
    return 1;
  };
  const groups = new Map<string, { root: string; folders: string[][]; files: number }>();
  for (const raw of paths) {
    if (!raw || !P.isAbsolute(raw)) continue;
    const { root, segs } = split(P.dirname(win ? P.normalize(raw) : raw));
    const key = fold(root) + "\0" + fold(segs.slice(0, topLen(root, segs)).join("/"));
    const g = groups.get(key) || { root, folders: [], files: 0 };
    g.folders.push(segs);
    g.files++;
    groups.set(key, g);
  }
  const out: Array<{ path: string; files: number }> = [];
  for (const g of groups.values()) {
    // the deepest folder that holds every folder of the group (casing of the first track)
    const first = g.folders[0];
    let n = first.length;
    for (const f of g.folders) {
      let i = 0;
      while (i < n && i < f.length && fold(f[i]) === fold(first[i])) i++;
      n = i;
    }
    const dir = g.root + first.slice(0, n).join(P.sep);
    if (env.exists(dir)) out.push({ path: dir, files: g.files });
  }
  out.sort((a, b) => b.files - a.files || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out.slice(0, 5);
}

/** what the first-run wizard asks: is rekordbox 6 / 7 here (also with its database moved), is it only
 *  rekordbox 5, and which music folders the collection uses. Reads only; macOS and Windows only. */
async function detect(): Promise<any> {
  if (process.platform !== "darwin" && process.platform !== "win32") return { supported: false };
  const r = resolved();
  const driver = !!loadDriver();
  const dbFound = fs.existsSync(r.path);
  const rows = driver && dbFound ? readCollection().rows : null;
  return {
    supported: true,
    driver,
    db_found: dbFound,
    db_path: r.path,
    db_moved: r.moved,
    rb5: !dbFound && fs.existsSync(path.join(path.dirname(r.defaultPath), RB5_LIBRARY)),
    running: dbFound ? await runningState() : false,   // null: couldn't tell
    folders: rows ? proposeFolders(rows.map((x) => x.path), { platform: process.platform, home: os.homedir(), exists: fs.existsSync }) : [],
  };
}

/** One file into the rekordbox collection now, on the user's click (Track analysis): rekordbox closed,
 *  master.db backed up once a session first. rekordbox analyses it itself on its next start. */
async function addOne(p0: string): Promise<{ added: boolean; skipped?: string }> {
  const p = path.resolve(p0);
  if (!p0 || !fs.existsSync(p) || !fs.statSync(p).isFile()) throw core.appError("rb_add_gone", "{name} is not there any more", { name: path.basename(p) });
  if (!FILE_TYPE[path.extname(p).toLowerCase()]) throw core.appError("rb_add_format", "rekordbox can't take {name}: it doesn't play this format", { name: path.basename(p) });
  await assertWritable("close rekordbox first, then try again");
  if (!sessionBackedUp()) { backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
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

/** Of `paths`, the collection's files that rekordbox can take and has no row for. A file with a rename that
 *  waits is not new: rekordbox has it under its earlier name. `unreadable`: its database can't be read, so
 *  none can be told. Reads only. */
function newFiles(paths: unknown): { paths: string[]; unreadable: boolean } {
  const rows = resolved().away ? null : rowsNow();
  if (!rows) return { paths: [], unreadable: true };
  const list = (Array.isArray(paths) ? paths : []).filter((p): p is string => typeof p === "string" && !!p).map((p) => path.resolve(p));
  const there = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  return { paths: [...new Set(list)].filter((p) => !!FILE_TYPE[path.extname(p).toLowerCase()] && !!core.rootOf(p) && there(p) && !rowIn(rows, p)
    && !renameList().some((x) => x.to === p)), unreadable: false };
}
/** Those files into the queue of new tracks, on the user's click, whatever the auto analysis choice says: the
 *  Save window is where they are written, so nothing is swept from here. */
async function queueNew(paths: unknown): Promise<any> {
  if (!isOn()) throw core.appError("rb_off", "the rekordbox connection is off in Settings");
  const pending = pendingList(), add = newFiles(paths).paths.filter((p) => !pending.includes(p));
  if (add.length) { pending.push(...add); core.saveState(); }
  return status();
}

/** Of files about to get new names, how many rekordbox has a row for: 0 without a database on this computer, null
 *  when it can't be read (its drive away, or not readable). Reads only, so it works with the switch off. */
export function knownCount(paths: string[]): number | null {
  const r = resolved();
  if (r.away) return null;
  if (!paths.length || !fs.existsSync(r.path)) return 0;
  const rows = rowsNow();
  return rows ? paths.filter((p) => rowIn(rows, p)).length : null;
}

/** POST /api/rekordbox: {op: "status"} · {op: "set", on} · {op: "plan"} · {op: "flush", stamp?, adds?, remember?}
 *  · {op: "discard", stamp} · {op: "analysis", value} · {op: "add", path}
 *  · {op: "new_files", paths} (which of them rekordbox has no row for; reads only) · {op: "queue_new", paths} (those into the queue) · {op: "sync_set", min} · {op: "sync"} · {op: "restore", backup, db_path} (both as the status showed them)
 *  · {op: "detect"} (the first-run wizard: rekordbox installed or not, its database, its music folders; reads only) */
export async function op(data: any): Promise<any> {
  const what = String(data?.op || "status");
  if (what === "status") return status();
  if (what === "detect") return detect();
  if (what === "set") {
    rbSettings().on = !!data.on;
    if (!data.on) delete rbSettings().on;
    core.saveState();
    if (data.on) scheduleSweep(); else core.rbWaitClear();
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
  if (what === "new_files") return newFiles(data?.paths);
  if (what === "queue_new") return queueNew(data?.paths);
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
    const r = await restoreBackup({ backup: data?.backup, dbPath: data?.db_path });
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
  core.setRbTrack({ info: trackInfo, row: rowId, write: writeCues, undo: undoCues, phrases: writePhrases, phrasesUndo: undoPhrases,
    cuesOf, running: runningState, fresh: () => syncNow(false) });
  core.setRbLib({ undo: undoPlaylists });
  core.setRbHook((p, from, replaced) => queueAdd(p, from, replaced));
  core.setRbRenameHook((from, to) => queueRename(from, to), isOn);
  core.setRbChangeHook((p, was) => queueChanged(p, was));
  core.setRbBackHook((at, to, restored) => queueBack(at, to, restored));
  core.setRbView(viewState);
  core.setRbKnown(knownCount);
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
/** whether there is a copy, and it was made from the database in use */
function copyIsOfMaster(): boolean {
  const from = fs.existsSync(syncPath()) ? sourceOf(syncPath()) : null;
  return from !== null && samePath(from, masterDbPath());
}
/** DJ HQ's copy of the database for a read while the connection is off: rekordbox's files are then only copied, never
 *  opened by the driver. With sync on the copy is as old as the chosen interval; with sync off it is made again
 *  whenever master.db or its WAL changed, so a read shows what a read of the database would. While rekordbox is in the
 *  middle of writing, the last copy stays. Throws what stands in the way of a copy. */
function ownCopy(): string {
  if (syncMin()) { if (!copyIsOfMaster()) syncNow(false); }
  else if (!copyIsOfMaster() || masterStamp() !== SYNC.stamp) {
    try { copyMaster(); }
    catch (e: any) { if (e?.code !== "rb_sync_busy" || !copyIsOfMaster()) throw e; }
  }
  if (!copyIsOfMaster()) throw core.appError(SYNC.error || "rb_db_unreadable", "the rekordbox database could not be copied for reading");
  return syncPath();
}
/** where reads go: with the connection off, DJ HQ's copy; on, the copy while sync is on and one exists, else master.db
 *  itself. With no copy to be had it answers master.db too, and openDb then says why it can't be read. */
function readPath(): string {
  if (!isOn()) { try { return ownCopy(); } catch { return masterDbPath(); } }
  return syncMin() && copyIsOfMaster() ? syncPath() : masterDbPath();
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
/** copy master.db (with its WAL) to DJ HQ's own file; nothing of rekordbox's is opened by the driver or written.
 *  Throws rb_sync_busy while rekordbox is writing, and the last copy then stays. */
function copyMaster(): void {
  const src = masterDbPath(), dst = syncPath(), tmp = dst + ".tmp";
  try {
    if (!loadDriver()) throw core.appError("rb_driver_missing", "the rekordbox database driver is not available in this build");
    if (!fs.existsSync(src)) throw core.appError("rb_db_missing", "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)", { path: src });
    // a running rekordbox keeps its newest changes (a track just added, its cues) in master.db-wal
    // until it closes: the copy takes the WAL along and folds it in, else it would miss them
    const wal = src + "-wal";
    const busy = () => core.appError("rb_sync_busy", "rekordbox is writing its database; the next round tries again");
    const before = masterStamp();
    // a rollback journal with data is a write half done: wait for the next round
    try { if (fs.statSync(src + "-journal").size > 0) throw busy(); } catch (e: any) { if (e?.code === "rb_sync_busy") throw e; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const drop = (base: string) => { for (const x of ["-wal", "-shm", "-journal"]) { try { fs.unlinkSync(base + x); } catch { /* none */ } } };
    drop(tmp);
    fs.copyFileSync(src, tmp, fs.constants.COPYFILE_FICLONE);
    try { if (fs.statSync(wal).size > 0) fs.copyFileSync(wal, tmp + "-wal", fs.constants.COPYFILE_FICLONE); } catch { /* no WAL */ }
    if (masterStamp() !== before) throw busy();
    // our own copy: open it writable once to fold the WAL into the file, so it stands alone
    const db = openDb(false, tmp);
    try { db.pragma("wal_checkpoint(TRUNCATE)"); db.prepare("SELECT count(*) FROM djmdContent").get(); } finally { try { db.close(); } catch { /* ignore */ } }
    drop(tmp); drop(dst);
    // the old record goes first: a failed write of the new one then leaves a copy nobody reads, not one labelled as the old database's
    try { fs.unlinkSync(sourceFileOf(dst)); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
    fs.renameSync(tmp, dst);
    fs.writeFileSync(sourceFileOf(dst), src, "utf8");
    SYNC.stamp = before; SYNC.at = Date.now(); SYNC.n++; SYNC.error = null;
    ANALYSIS = null;
  } catch (e) {
    for (const x of ["", "-wal", "-shm", "-journal"]) { try { fs.unlinkSync(tmp + x); } catch { /* none */ } }
    throw e;
  }
}
/** the sync's round: copy master.db now when it changed since the last copy (`force`: even if it didn't) */
export function syncNow(force: boolean): void {
  if (!syncMin()) return;
  if (!force && masterStamp() === SYNC.stamp && copyIsOfMaster()) return;
  try { copyMaster(); recheck(); }
  catch (e: any) { SYNC.error = String(e?.code || "rb_db_unreadable"); }
}
/** after DJ HQ wrote to master.db: the copy follows at once, so reads see the write */
function afterWrite(): void { if (syncMin()) syncNow(true); }

/** how many cues each track has, by ContentID, in one grouped query: the kinds DJ HQ models (memory cue 0, hot cues A-H), none deleted.
 *  A track with none is not in the map; a rekordbox with no cue table gives an empty map (every track counts as having none). */
function cueCounts(db: any): Map<string, number> {
  const cues = new Map<string, number>();
  try {
    for (const c of db.prepare(`SELECT ContentID AS id, count(*) AS n FROM djmdCue WHERE rb_local_deleted = 0 AND Kind IN (0, ${HOT_KIND.join(", ")}) GROUP BY ContentID`).all() as any[]) cues.set(String(c.id), Number(c.n));
  } catch { /* no cue table in this rekordbox */ }
  return cues;
}

/** rekordbox's own analysis of its tracks: key (as rekordbox shows it), BPM and how many cues it has (hot cues and memory cues,
 *  also loops; `cues` is 0 for a track with none), by core.rbPathKey of the file. Read only, and only again when master.db changed. Works whether or not the
 *  collection connection is switched on: nothing is written. */
let ANALYSIS: { stamp: string; map: Map<string, { key: string; bpm: number; cues: number }> } | null = null;
export function analysis(): { map: Map<string, { key: string; bpm: number; cues: number }> | null; error: string | null } {
  let stamp = "";
  const src = readPath();
  try { const st = fs.statSync(src); stamp = src + ":" + st.size + ":" + st.mtimeMs; } catch { return { map: null, error: "rb_db_missing" }; }
  if (ANALYSIS && ANALYSIS.stamp === stamp) return { map: ANALYSIS.map, error: null };
  let db: any;
  try { db = openDb(true, src); } catch (e: any) { return { map: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const rows = db.prepare(`SELECT c.ID AS id, c.FolderPath AS p, c.BPM AS bpm, k.ScaleName AS key FROM djmdContent c
      LEFT JOIN djmdKey k ON k.ID = c.KeyID WHERE c.rb_local_deleted = 0 AND c.FolderPath IS NOT NULL`).all() as any[];
    const cues = cueCounts(db);
    const map = new Map<string, { key: string; bpm: number; cues: number }>();
    for (const r of rows) {
      const k = core.rbPathKey(String(r.p));
      if (map.get(k)?.key && !r.key) continue;   // two rows on one path: the one with a key stays
      map.set(k, { key: r.key ? String(r.key) : "", bpm: Number(r.bpm) > 0 ? Math.round(Number(r.bpm)) / 100 : 0, cues: cues.get(String(r.id)) || 0 });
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
/** `sid`: the djmdSongPlaylist.ID of a playlist row ("" for a collection row); `in_pl`: in how many playlists (a collection row only); `cues`: how many hot and memory cues rekordbox has for the track (0 for none) */
export interface RbRowRead { no: number; content_id: string; path: string; title: string; artist: string; bpm: number; key: string; sid?: string; in_pl?: number; cues?: number }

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
  // a copy made just now, for a read with the connection off and no sync, is the database as it is
  const copy = src !== masterDbPath() && (syncMin() > 0 || masterStamp() !== SYNC.stamp);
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
    const cues = cueCounts(db);
    return { rows: rows.map((r, i) => ({ ...readRow(r, i + 1), sid: r.sid == null ? "" : String(r.sid), cues: cues.get(String(r.cid)) ?? 0 })), ver: listVer(rows.map((r) => r.sid == null ? "" : String(r.sid))), error: null };
  } catch {
    return { rows: null, ver: "", error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** Every track of rekordbox's collection (not deleted), each with the number of playlists it is in (D1: normal playlists
 *  only); `only: "orphans"` keeps those in none. Rows are in title order. `file`: the database read, where
 *  reads go (readPath) unless the caller writes by what it reads, which needs master.db as it is now. */
export function readCollection(only?: "orphans", file: string = readPath()): { rows: RbRowRead[] | null; error: string | null } {
  let db: any;
  try { db = openDb(true, file); } catch (e: any) { return { rows: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const parts = trackParts(db);
    if (!parts) return { rows: [], error: null };
    const inPl = new Map<string, number>();
    const cues = cueCounts(db);
    const from = memberFrom(db);
    if (from) for (const r of db.prepare(`SELECT s.ContentID AS cid, count(DISTINCT s.PlaylistID) AS n ${from} AND s.ContentID IS NOT NULL GROUP BY s.ContentID`).all() as any[]) inPl.set(String(r.cid), Number(r.n));
    const rows = db.prepare(`SELECT c.ID AS cid, ${parts.sel.join(", ")} FROM djmdContent c ${parts.joins}
      WHERE 1 = 1${notDeleted(db, "c")} ORDER BY ${parts.has("Title") ? "c.Title COLLATE NOCASE, " : ""}c.ID`).all() as any[];
    const out: RbRowRead[] = [];
    for (const r of rows) {
      const n = inPl.get(String(r.cid)) ?? 0;
      if (only === "orphans" && (n > 0 || !from)) continue;
      out.push({ ...readRow(r, out.length + 1), in_pl: n, cues: cues.get(String(r.cid)) ?? 0 });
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

/** What rekordbox keeps in djmdCue.BeatLoopSize for a loop it made as a loop of N beats: N * 65536 + 1 (read from its
 *  own rows: 8, 16, 32 and 64 beats gave 524289, 1048577, 2097153 and 4194305, and the loop's length was exactly that many
 *  beats of the track's grid to the millisecond). Every other loop, and all of DJ HQ's before, has 0. Only those four
 *  sizes were seen, so only those are written. CueMicrosec is 0 in every row rekordbox has (it is not used), InMpegFrame
 *  is 0 for the formats that have no MPEG frames. */
const BEAT_LOOP_SIZES = [8, 16, 32, 64];
/** two ends of a loop on a grid beat: the milliseconds they were rounded to (each at most half a ms off) */
const ON_BEAT_MS = 1.5;
/** BeatLoopSize for a loop from `ms` to `out`: that of N beats when both ends are on beats of `grid` (rekordbox's beat
 *  list, times in ms) exactly N beats apart and N is one of BEAT_LOOP_SIZES, else 0 */
export function beatLoopSize(ms: number, out: number | null, grid: { ms: number }[] | null): number {
  if (!out || out <= ms || !grid || grid.length < 2) return 0;
  /** the index of the beat nearest `t`, -1 when none is within ON_BEAT_MS */
  const beat = (t: number): number => {
    let lo = 0, hi = grid.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (grid[m].ms < t) lo = m + 1; else hi = m; }
    const i = lo > 0 && t - grid[lo - 1].ms <= grid[lo].ms - t ? lo - 1 : lo;
    return Math.abs(grid[i].ms - t) <= ON_BEAT_MS ? i : -1;
  };
  const a = beat(ms), b = beat(out);
  if (a < 0 || b < 0 || !BEAT_LOOP_SIZES.includes(b - a)) return 0;
  return (b - a) * 65536 + 1;
}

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
/** rekordbox's beat grid of a track (its PQTZ list), null when it has none yet or the file is not readable */
function gridOf(c: any): { ms: number; n: number; bpm: number }[] | null {
  if (!c || !c.AnalysisDataPath) return null;
  try {
    const g = readAnlz(fs.readFileSync(path.join(shareDir(), String(c.AnalysisDataPath))));
    return g ? g.beats : null;
  } catch { return null; /* not analysed yet, or the file is elsewhere */ }
}
export function trackInfo(p: string, hint?: { artist?: string; title?: string; dur?: number }): { in_rb: boolean; cues: Cue[]; grid: { ms: number; n: number; bpm: number }[] | null; error?: string; others?: Other[]; phrases?: any } {
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { return { in_rb: false, cues: [], grid: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const c = contentOf(db, p);
    if (!c) return { in_rb: false, cues: [], grid: null, others: othersOf(db, p, hint) };
    const cues = cueRows(db, String(c.ID)).map(toCue).filter(Boolean) as Cue[];
    const grid = gridOf(c);
    return { in_rb: true, cues, grid, phrases: phrasesOf(extOf(c)) };
  } catch (e: any) {
    return { in_rb: false, cues: [], grid: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** rekordbox's cues of many files with one open database (one query over its tracks, one over its cues), by path, and
 *  the fingerprint of the phrase analysis of those in `phrasesFor`; a file rekordbox doesn't have is not in the map */
export function cuesOf(paths: string[], phrasesFor: Set<string> = new Set()): { map: Map<string, { cues: Cue[]; sha: string | null }> | null; error: string | null } {
  let db: any;
  try { db = openDb(true, readPath()); } catch (e: any) { return { map: null, error: String(e?.code || "rb_db_unreadable") }; }
  try {
    const rows = new Map<string, any>();
    for (const r of db.prepare("SELECT ID, FolderPath, AnalysisDataPath FROM djmdContent WHERE rb_local_deleted = 0 AND FolderPath IS NOT NULL").all() as any[]) {
      const k = core.rbPathKey(String(r.FolderPath));
      if (!rows.has(k)) rows.set(k, r);
    }
    const map = new Map<string, { cues: Cue[]; sha: string | null }>(), byId = new Map<string, Cue[]>();
    for (const p of paths) {
      const c = rows.get(core.rbPathKey(p));
      if (!c) continue;
      const cues = byId.get(String(c.ID)) || [];
      byId.set(String(c.ID), cues);
      map.set(p, { cues, sha: phrasesFor.has(p) ? phrasesOf(extOf(c))?.sha ?? null : null });
    }
    for (const r of db.prepare(`SELECT ContentID, Kind, InMsec, OutMsec, Color, ColorTableIndex, ActiveLoop, Comment FROM djmdCue
      WHERE rb_local_deleted = 0 ORDER BY InMsec`).all() as any[]) {
      const list = byId.get(String(r.ContentID)), q = list && toCue(r);
      if (q) list!.push(q);
    }
    return { map, error: null };
  } catch {
    return { map: null, error: "rb_db_unreadable" };
  } finally { try { db.close(); } catch { /* ignore */ } }
}

/** Change a file's phrases in rekordbox's .EXT analysis (rekordbox closed): `edits` say where each
 *  phrase starts and which of the file's phrases it continues (phrases left out are merged into the
 *  one before). `sha` is the file as the page read it: a file changed since is not touched. The old
 *  file goes to <data>/rekordbox-backups/anlz/ first; the new one is written next to it and renamed. */
export async function writePhrases(p: string, edits: phrases.PhraseEdit[], sha: string, row?: string): Promise<{ unchanged?: true; ext?: string; backup?: string; sha_before?: string; sha_after?: string }> {
  await assertWritable();
  /** the row for the file in one database, and its analysis file */
  const analysisRow = (file: string): { id: string; ext: string | null } | null => {
    let db: any;
    try { db = openDb(true, file); } catch (e: any) { throw core.appError(String(e?.code || "rb_db_unreadable"), "the rekordbox database could not be read"); }
    try { const c = contentOf(db, p); return c ? { id: String(c.ID), ext: extOf(c) } : null; }
    finally { try { db.close(); } catch { /* ignore */ } }
  };
  // what is written is what rekordbox has for this path now. The page read from readPath(), which may be an older
  // copy: a track moved since, with another one at its path, must not send the edit to either file
  const src = readPath(), now = analysisRow(masterDbPath());
  if (!now) throw core.appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
  if (row !== undefined && now.id !== row) throw otherTrack(p);
  const read = src === masterDbPath() ? now : analysisRow(src);
  if (!read || read.id !== now.id || read.ext !== now.ext) {
    syncNow(true);
    throw core.appError("rb_phrases_changed", "rekordbox changed the phrases of {name} since they were read; open the file again", { name: path.basename(p) });
  }
  const ext = now.ext;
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
  await assertWritable();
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
  mustBeOn();
  stillClosed();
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
  /** memory loops whose "turns on by itself" (ActiveLoop) was changed in place */ reactive?: { id: string; from: any; to: number }[];
  /** what Undo must still find: the inserted rows as written, and the track's cues right after the write (records
   *  made before these were kept lack both) */
  written?: Record<string, string>[]; after?: Cue[] }
/** what a cue row says to the user, for comparing it later (rekordbox's own bookkeeping columns left out) */
const cueSaid = (r: any): Record<string, string> => Object.fromEntries(["ID", "Kind", "InMsec", "OutMsec", "Color", "ColorTableIndex", "ActiveLoop", "Comment"]
  .map((k) => [k, String(r[k] ?? "")]));

/** a cue as rekordbox stores it, for matching a row: kind, in, out (-1: no loop), comment */
const rowKey = (kind: number, ms: number, out: number | null, comment: string) => `${kind}|${ms}|${out && out > ms ? out : -1}|${comment}`;

/** Write a file's cues into rekordbox (closed; master.db backed up once a session first). Only what
 *  changed is touched: a cue that is already there (same kind, place, loop and comment) keeps its row
 *  and every column DJ HQ doesn't know; only its colour changes when DJ HQ's differs. Cues no longer
 *  wanted are deleted (as rekordbox deletes them), new ones inserted the way rekordbox writes its own.
 *  Rows of kinds DJ HQ doesn't model are left alone. Returns the cues before and what to undo. */
export async function writeCues(p: string, cues: Cue[], pads?: string[], seen?: Cue[], row?: string): Promise<{ before: Cue[]; backup: string | null; undo: CueUndo | null }> {
  await assertWritable();
  const probe = openDb(true);
  let found: any;
  try { checkSchema(probe); checkCueSchema(probe); found = contentOf(probe, p); } finally { try { probe.close(); } catch { /* ignore */ } }
  if (!found) throw core.appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
  let backup: string | null = null;
  if (!sessionBackedUp()) { backup = backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
  const db = openDb(false);
  try {
    return underLock(db, () => {
      const c = contentOf(db, p);
      if (!c) throw core.appError("rb_not_in_collection", "{name} is not in the rekordbox collection yet", { name: path.basename(p) });
      const cid = String(c.ID);
      if (row !== undefined && cid !== row) throw otherTrack(p);
      const rows = cueRows(db, cid);
      const before = rows.map(toCue).filter(Boolean) as Cue[];
      // asked on the very rows this write changes: cues added or moved in rekordbox since the page showed them stay
      if (seen && !core.sameCues(before, seen) && !core.sameCues(before, cues))
        throw core.appError("rb_cues_changed", "the cues of {name} changed in rekordbox, so nothing was overwritten", { name: path.basename(p) });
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
      // the colour a kept row should have: the cue's, a hot cue's pad colour without one, none for such a memory cue
      const keptColour = (q: Cue, kind: number): [number, number] => q.color || q.rb_color || q.kind === "hot" ? colourOf(q, kind) : [-1, 0];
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
        + plan.filter((x) => x.row && keptColour(x.q, x.kind)[1] !== Number(x.row.ColorTableIndex ?? 0)).length
        + plan.filter((x) => x.row && x.kind === 0 && activeOf(x.q) !== (Number(x.row.ActiveLoop) === 1 ? 1 : 0)).length;
      if (!work) return { before, backup, undo: null };
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null;
      const now = rbNow();
      for (const r of gone) { undo.deleted.push({ ...r }); db.prepare("DELETE FROM djmdCue WHERE ID = ?").run(String(r.ID)); }
      const ins = db.prepare(`INSERT INTO djmdCue (ID, ContentID, InMsec, InFrame, InMpegFrame, InMpegAbs, OutMsec, OutFrame,
        OutMpegFrame, OutMpegAbs, Kind, Color, ColorTableIndex, ActiveLoop, Comment, BeatLoopSize, CueMicrosec,
        InPointSeekInfo, OutPointSeekInfo, ContentUUID, UUID, rb_data_status, rb_local_data_status, rb_local_deleted,
        rb_local_synced, usn, rb_local_usn, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, 0, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, ?, 0, 0, 0, 0, NULL, ?, ?, ?)`);
      // a loop of 8, 16, 32 or 64 beats of rekordbox's grid is marked as one, as rekordbox marks its own
      const grid = plan.some((x) => !x.row && x.out) ? gridOf(c) : null;
      for (const x of plan) {
        if (x.row) {
          if (x.kind === 0 && activeOf(x.q) !== (Number(x.row.ActiveLoop) === 1 ? 1 : 0)) {
            undo.reactive!.push({ id: String(x.row.ID), from: x.row.ActiveLoop, to: activeOf(x.q) });
            db.prepare("UPDATE djmdCue SET ActiveLoop = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
              .run(activeOf(x.q), usn, now, String(x.row.ID));
          }
          const to = keptColour(x.q, x.kind);
          if (to[1] === Number(x.row.ColorTableIndex ?? 0)) continue;
          undo.recolored.push({ id: String(x.row.ID), from: [x.row.Color, x.row.ColorTableIndex], to });
          db.prepare("UPDATE djmdCue SET Color = ?, ColorTableIndex = ?, rb_local_usn = COALESCE(?, rb_local_usn), updated_at = ? WHERE ID = ?")
            .run(to[0], to[1], usn, now, String(x.row.ID));
          continue;
        }
        const col = colourOf(x.q, x.kind), id = freeId();
        undo.inserted.push(id);
        ins.run(id, cid, x.ms, frames(x.ms), x.out ?? -1, x.out ? frames(x.out) : 0, x.kind, col[0], col[1], activeOf(x.q), x.q.comment || "",
          beatLoopSize(x.ms, x.out, grid), String(c.UUID || ""), uuid4(), usn, now, now);
      }
      touch(db, cid, usn, now);
      undo.written = undo.inserted.map((id) => cueSaid(db.prepare("SELECT * FROM djmdCue WHERE ID = ?").get(id)));
      undo.after = cueRows(db, cid).map(toCue).filter(Boolean) as Cue[];
      return { before, backup, undo };
    });
  } finally { try { db.close(); } catch { /* ignore */ } afterWrite(); }
}
/** the track and the update counter, after a change to its cues */
function touch(db: any, cid: string, usn: number | null, now: string) {
  db.prepare("UPDATE djmdContent SET updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE ID = ?").run(now, usn, cid);
  if (usn !== null) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
}
/** the record of a comment write, for Undo: each row's comment before and after */
export interface CommentUndo { rows: { id: string; before: string | null; after: string }[] }
/** `mark` put in front of the comment of each file (rekordbox closed, master.db backed up once a session); a file
 *  rekordbox does not have, or whose comment starts with `mark` already, is left. Answers what it changed. */
export async function markComments(paths: string[], mark: string): Promise<CommentUndo> {
  await assertWritable();
  const probe = openDb(true);
  try { checkSchema(probe); if (!columns(probe).has("Commnt")) throw core.appError("rb_schema", "this rekordbox has no comment column"); }
  finally { try { probe.close(); } catch { /* ignore */ } }
  const out: CommentUndo = { rows: [] };
  if (!paths.length) return out;
  if (!sessionBackedUp()) { backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
  const db = openDb(false);
  try {
    underLock(db, () => {
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null, now = rbNow(), seen = new Set<string>();
      for (const p of paths) {
        // never a deleted row of the same path
        const c = pathForms(p).map((f) => db.prepare("SELECT ID FROM djmdContent WHERE FolderPath = ? AND rb_local_deleted = 0 LIMIT 1").get(f) as any).find(Boolean);
        if (!c || seen.has(String(c.ID))) continue;
        seen.add(String(c.ID));
        const row = db.prepare("SELECT Commnt FROM djmdContent WHERE ID = ?").get(String(c.ID)) as any;
        const before: string | null = row ? row.Commnt ?? null : null, was = String(before || "");
        if (was === mark || was.startsWith(mark + " ")) continue;   // ("ALTO sax" is no mark)
        const after = (was ? mark + " " + was : mark).slice(0, 255);
        db.prepare("UPDATE djmdContent SET Commnt = ?, updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE ID = ?").run(after, now, usn, String(c.ID));
        out.rows.push({ id: String(c.ID), before, after });
      }
      if (usn !== null && out.rows.length) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
    });
  } finally { try { db.close(); } catch { /* ignore */ } }
  return out;
}
/** The comments back as they were. A comment changed in rekordbox since stays; the rest go back, and the Undo then
 *  answers `undo_comments_left` with the files named, so its line is not marked undone. What is back leaves the record
 *  (the caller saves it), so done again it is not touched, whatever was typed there meanwhile; a comment that is already
 *  as before counts as put back. A track no longer in the collection has nothing to put back. */
export async function undoComments(u: CommentUndo): Promise<void> {
  await assertWritable();
  if (!u || !Array.isArray(u.rows)) throw core.appError("undo_gone", "this change can no longer be undone");
  if (!sessionBackedUp()) { backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
  const db = openDb(false);
  const left: string[] = [], waits: CommentUndo["rows"] = [];
  try {
    underLock(db, () => {
      const usnRow = db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any;
      const usn = usnRow ? Number(usnRow.int_1) + 1 : null, now = rbNow();
      let wrote = 0;
      for (const x of u.rows) {
        const row = db.prepare("SELECT Commnt, FolderPath, rb_local_deleted FROM djmdContent WHERE ID = ?").get(String(x.id)) as any;
        if (!row || Number(row.rb_local_deleted) || String(row.Commnt ?? "") === String(x.before ?? "")) continue;
        if (String(row.Commnt ?? "") !== x.after) { left.push(path.basename(String(row.FolderPath))); waits.push(x); continue; }
        db.prepare("UPDATE djmdContent SET Commnt = ?, updated_at = ?, rb_local_usn = COALESCE(?, rb_local_usn) WHERE ID = ?").run(x.before, now, usn, String(x.id));
        wrote++;
      }
      if (usn !== null && wrote) db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
    });
  } finally { try { db.close(); } catch { /* ignore */ } }
  u.rows = waits;   // once the change is in: only what was left
  if (left.length) throw core.appError("undo_comments_left", "comments changed in rekordbox since stay as they are: {names}", { n: left.length, names: left.join(", ") });
}
/** Undo a write exactly: the inserted rows go, the deleted rows come back with every column, the
 *  colours go back. Refused, all of it, when the track's cues were changed in rekordbox since. */
export async function undoCues(p: string, u: CueUndo): Promise<void> {
  await assertWritable();
  const changed = () => core.appError("undo_cues_changed", "the cues of {name} were changed in rekordbox since, so they stay", { name: path.basename(p) });
  const probe = openDb(true);
  let found: any;
  try { checkSchema(probe); checkCueSchema(probe); found = contentOf(probe, p); } finally { try { probe.close(); } catch { /* ignore */ } }
  // the record must be about this track's rows
  if (!found || String(found.ID) !== String(u.content) || !Array.isArray(u.inserted) || !Array.isArray(u.deleted) || !Array.isArray(u.recolored)
    || u.deleted.some((r: any) => !r || String(r.ContentID) !== String(u.content))) throw changed();
  if (!sessionBackedUp()) { backupMaster(); BACKED_UP_SESSION = masterDbPath(); }
  const db = openDb(false);
  try {
    underLock(db, () => {
      const one = (id: string) => db.prepare("SELECT * FROM djmdCue WHERE ID = ?").get(String(id)) as any;
      const mine = (r: any) => r && String(r.ContentID) === String(u.content);
      for (const id of u.inserted) { const r = one(id); if (!mine(r) || Number(r.rb_local_deleted)) throw changed(); }
      // asked of the database itself, under the lock: nothing rekordbox changed since is taken out or written over
      for (const w of u.written || []) if (JSON.stringify(cueSaid(one(w.ID) || {})) !== JSON.stringify(w)) throw changed();
      if (u.after && !core.sameCues(cueRows(db, String(u.content)).map(toCue).filter(Boolean) as Cue[], u.after)) throw changed();
      for (const r of u.deleted) if (one(String(r.ID))) throw changed();
      for (const x of u.recolored) { const r = one(x.id); if (!mine(r) || Number(r.ColorTableIndex) !== x.to[1]) throw changed(); }
      const reactive = Array.isArray(u.reactive) ? u.reactive : [];
      for (const x of reactive) { const r = one(x.id); if (!mine(r) || (Number(r.ActiveLoop) === 1 ? 1 : 0) !== x.to) throw changed(); }
      // only columns the table has now (a later rekordbox may have dropped one)
      const cols0 = new Set((db.prepare("SELECT name FROM pragma_table_info('djmdCue')").all() as any[]).map((c) => c.name));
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
    });
  } finally { try { db.close(); } catch { /* ignore */ } afterWrite(); }
}

// ---------------- playlists (the rekordbox page): edits ----------------

/* One user action is one write: the changes are planned first from the rows as they are (planEdit, pure: no SQL, no
   write), then, when there is something to change and rekordbox is known to be closed, master.db is backed up (once a
   session, with masterPlaylists6.xml), the plan is applied in ONE transaction under ONE new update number, the result is
   read back (reopened read only) and rekordbox's playlist file is edited as text. A write that doesn't check out is
   put back at once. The record `PlUndo` keeps what Undo needs: the rows deleted whole, the rows inserted, the changed
   columns before and after, and the XML nodes. */

type PlTable = "djmdPlaylist" | "djmdSongPlaylist";
type Row = Record<string, any>;
const sameCell = (a: unknown, b: unknown): boolean => (a == null || b == null) ? (a == null) === (b == null) : String(a) === String(b);
const PL_TECH = new Set(["rb_local_usn", "updated_at"]);
const plErr = (code: string, text: string, vars?: Record<string, any>) => core.appError(code, text, vars);

/** a planned change of one row: insert (`vals` without the update number and times, which the write adds), update
 *  (only the columns that differ) or delete */
type Mut = { t: "ins"; table: PlTable; vals: Row } | { t: "upd"; table: PlTable; id: string; set: Row } | { t: "del"; table: PlTable; id: string };
/** what to do to rekordbox's playlist file: ids are djmdPlaylist IDs */
interface XmlPlan { add: { id: string; parent: string; attr: number }[]; parent: { id: string; parent: string }[]; stamp: string[]; remove: string[] }
/** what must hold after the write (checked by reading it back) */
interface PlExpect { lists: Map<string, string[]>; levels: Map<string, string[]>; names: { id: string; parent: string; name: string; folder: boolean }[]; gone: string[] }
interface PlPlan { muts: Mut[]; xml: XmlPlan; expect: PlExpect; sids: Map<string, string[]>; kind: string; vars: PlVars; added?: number; skipped?: number }

/** the record of one write, for Undo (kept in the history line as `{type: "rbpl", ...}`) */
export interface PlUndo {
  /** rows deleted, every column as it was */ deleted: { table: PlTable; row: Row }[];
  /** rows inserted, as they were written */ inserted: { table: PlTable; id: string; row: Row }[];
  /** the columns changed in place: before and after */ changed: { table: PlTable; id: string; before: Row; after: Row }[];
  /** what the playlists looked like right after the write: the song rows of each touched playlist in order, the nodes of each touched level in order */
  lists: { id: string; sids: string[] }[]; levels: { parent: string; ids: string[] }[];
  /** the nodes of masterPlaylists6.xml: removed (with the node before them), added, changed (the tag before and after); null: the file was not touched */
  xml: { removed: { id: string; text: string; after: string | null; lib?: string }[]; added: string[]; changed: { id: string; before: string; after: string }[] } | null;
}
/** what a history line says: how many, the playlist's or folder's name, and the title when it is about one track */
export interface PlVars { [key: string]: string | number; n: number; name: string }
export interface PlResult { unchanged?: true; skipped?: number; undo?: PlUndo; kind?: string; vars?: PlVars; added?: number; target?: string }

/** the rows a plan reads (SQL lives in plReader, below) */
interface PlReader { nodes(): Row[]; songs(pid: string): Row[]; allSongs(pid: string): Row[]; hasContent(cid: string): boolean; title(cid: string): string; freeId(): string }
const parentOf = (r: Row): string => r.ParentID == null || r.ParentID === "" ? "root" : String(r.ParentID);
const idOf = (r: Row): string => String(r.ID);
const bySeq = (a: Row, b: Row): number => (Number(a.Seq) || 0) - (Number(b.Seq) || 0) || (idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0);

/** a name as rekordbox may keep it: trimmed, 1 to 255 characters, no control characters */
function plName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 255 || /[\u0000-\u001f\u007f]/.test(name)) throw plErr("rb_pl_name_bad", "a name can't be empty, longer than 255 characters or hold control characters");
  return name;
}
const OPS = ["add", "remove", "reorder", "create", "rename", "move", "delete"];

/** The changes one edit makes, worked out from the rows (no SQL here). Throws the guards named in the plan: rb_pl_gone,
 *  rb_pl_special, rb_pl_smart, rb_pl_name_bad, rb_pl_name_taken, rb_pl_bad_move, bad_request. An edit that changes nothing
 *  comes back with no `muts`. */
export function planEdit(e: any, rd: PlReader): PlPlan {
  const op = String(e?.op || "");
  const nodes = rd.nodes();
  const node = (id: unknown): Row | undefined => nodes.find((r) => idOf(r) === String(id));
  const level = (parent: string): Row[] => nodes.filter((r) => parentOf(r) === parent).sort(bySeq);
  const plan: PlPlan = { muts: [], xml: { add: [], parent: [], stamp: [], remove: [] }, kind: "rb_pl_" + op, vars: { n: 0, name: "" },
    expect: { lists: new Map(), levels: new Map(), names: [], gone: [] }, sids: new Map() };
  // the updates of one row are one update
  const sets = new Map<string, { table: PlTable; row: Row; set: Row }>();
  const touch = (table: PlTable, row: Row, set: Row) => {
    const k = table + ":" + idOf(row);
    const cur = sets.get(k) || { table, row, set: {} };
    Object.assign(cur.set, set);
    sets.set(k, cur);
  };
  const finish = (): PlPlan => {
    for (const { table, row, set } of sets.values()) {
      const diff: Row = {};
      for (const c of Object.keys(set)) if (!sameCell(row[c], set[c])) diff[c] = set[c];
      if (Object.keys(diff).length) plan.muts.push({ t: "upd", table, id: idOf(row), set: diff });
    }
    // deletes first, then updates, then inserts: no number is ever held twice meanwhile
    const rank = { del: 0, upd: 1, ins: 2 } as const;
    plan.muts.sort((a, b) => rank[a.t] - rank[b.t]);
    return plan;
  };
  const target = (id: unknown, forList: boolean): Row => {
    const r = node(id);
    if (!r) throw plErr("rb_pl_gone", "this playlist is not in rekordbox any more");
    if (SPECIAL_PLAYLISTS.includes(idOf(r))) throw plErr("rb_pl_special", "rekordbox keeps this list itself");
    const attr = Number(r.Attribute);
    if (attr !== 0 && attr !== 1) throw plErr("rb_pl_smart", "intelligent playlists can't be changed here yet");
    if (forList && attr !== 0) throw plErr("bad_request", "a folder holds no tracks");
    return r;
  };
  const taken = (parent: string, name: string, folder: boolean, except: string): boolean =>
    level(parent).some((r) => idOf(r) !== except && [0, 1].includes(Number(r.Attribute)) && (Number(r.Attribute) === 1) === folder && String(r.Name) === name);
  const place = <T>(list: T[], at: unknown, fallback: number): number => {
    const n = Number(at);
    return Math.max(0, Math.min(list.length, Number.isFinite(n) && at !== null && at !== "" && at !== undefined ? Math.trunc(n) : fallback));
  };
  /** the siblings of a level in their order get Seq 1..n */
  const renumber = (parent: string, ordered: Row[]) => {
    ordered.forEach((r, i) => { if (!r.__new) touch("djmdPlaylist", r, { Seq: i + 1 }); else r.vals.Seq = i + 1; });
    plan.expect.levels.set(parent, ordered.map((r) => r.__new ? r.vals.ID : idOf(r)));
  };
  /** the song rows of a playlist in their order get TrackNo 1..n */
  const renumberList = (pid: string, ordered: Row[]) => {
    ordered.forEach((r, i) => { if (!r.__new) touch("djmdSongPlaylist", r, { TrackNo: i + 1 }); else r.vals.TrackNo = i + 1; });
    plan.expect.lists.set(pid, ordered.map((r) => String(r.__new ? r.vals.ContentID : r.ContentID)));
    plan.sids.set(pid, ordered.map((r) => r.__new ? r.vals.ID : idOf(r)));
  };

  if (op === "add" || op === "remove" || op === "reorder") {
    const t = target(e.id, true), pid = idOf(t);
    const rows = rd.songs(pid);
    plan.vars.name = String(t.Name ?? "");
    plan.xml.stamp.push(pid);
    if (op === "add") {
      const ids = Array.isArray(e.content_ids) ? e.content_ids.map(String) : [];
      if (!ids.length) throw plErr("bad_request", "no tracks to add");
      const have = new Set(rows.map((r) => String(r.ContentID))), fresh: string[] = [];
      let skipped = 0;
      for (const cid of ids) {
        if (have.has(cid) || !rd.hasContent(cid)) { skipped++; continue; }   // already there (D5), or not in rekordbox's collection
        have.add(cid); fresh.push(cid);
      }
      plan.skipped = skipped; plan.added = fresh.length; plan.vars.n = fresh.length;
      if (fresh.length === 1) plan.vars.title = rd.title(fresh[0]);
      if (!fresh.length) { plan.xml.stamp = []; return finish(); }
      const at = place(rows, e.at, rows.length);
      const added = fresh.map((cid) => ({ __new: true, vals: { ID: uuid4(), PlaylistID: pid, ContentID: cid, TrackNo: 0, UUID: uuid4() } as Row }));
      renumberList(pid, [...rows.slice(0, at), ...added, ...rows.slice(at)]);
      for (const a of added) plan.muts.push({ t: "ins", table: "djmdSongPlaylist", vals: a.vals });
    } else if (op === "remove") {
      const sids = new Set((Array.isArray(e.sids) ? e.sids : []).map(String));
      if (!sids.size) throw plErr("bad_request", "no tracks to remove");
      const gone = rows.filter((r) => sids.has(idOf(r)));
      plan.vars.n = gone.length;
      if (gone.length === 1) plan.vars.title = rd.title(String(gone[0].ContentID));
      if (!gone.length) { plan.xml.stamp = []; return finish(); }
      for (const r of gone) plan.muts.push({ t: "del", table: "djmdSongPlaylist", id: idOf(r) });
      renumberList(pid, rows.filter((r) => !sids.has(idOf(r))));
    } else {
      const order: string[] = Array.isArray(e.order) ? e.order.map(String) : [];
      const have = new Map(rows.map((r) => [idOf(r), r]));
      if (order.length !== rows.length || new Set(order).size !== order.length || order.some((x) => !have.has(x))) throw plErr("bad_request", "the order must hold every track once");
      plan.vars.n = rows.length;
      renumberList(pid, order.map((x) => have.get(x)!));
    }
    plan.expect.names = [];
    const out = finish();
    if (!out.muts.length) out.xml.stamp = [];
    return out;
  }

  if (op === "create") {
    const parent = e.parent == null || e.parent === "" ? "root" : String(e.parent);
    if (parent !== "root") {
      const p = node(parent);
      if (!p) throw plErr("rb_pl_gone", "this playlist is not in rekordbox any more");
      if (SPECIAL_PLAYLISTS.includes(idOf(p))) throw plErr("rb_pl_special", "rekordbox keeps this list itself");
      if (Number(p.Attribute) !== 1) throw plErr("bad_request", "only a folder holds playlists");
    }
    const name = plName(e.name), folder = !!e.folder;
    if (taken(parent, name, folder, "")) throw plErr("rb_pl_name_taken", "{name} is already on this level", { name });
    const id = rd.freeId();
    const row = { __new: true, vals: { ID: id, Seq: 0, Name: name, ImagePath: null, Attribute: folder ? 1 : 0, ParentID: parent, SmartList: null, UUID: uuid4() } as Row };
    const sibs = level(parent), at = place(sibs, e.at, sibs.length);
    renumber(parent, [...sibs.slice(0, at), row, ...sibs.slice(at)]);
    plan.muts.push({ t: "ins", table: "djmdPlaylist", vals: row.vals });
    plan.xml.add.push({ id, parent, attr: folder ? 1 : 0 });
    plan.expect.names.push({ id, parent, name, folder });
    plan.vars = { n: 1, name };
    return finish();
  }

  if (op === "rename") {
    const t = target(e.id, false), id = idOf(t), name = plName(e.name);
    plan.vars = { n: 1, name };
    if (name === String(t.Name ?? "")) return finish();
    const parent = parentOf(t), folder = Number(t.Attribute) === 1;
    if (taken(parent, name, folder, id)) throw plErr("rb_pl_name_taken", "{name} is already on this level", { name });
    touch("djmdPlaylist", t, { Name: name });
    plan.xml.stamp.push(id);
    plan.expect.names.push({ id, parent, name, folder });
    return finish();
  }

  if (op === "move") {
    const t = target(e.id, false), id = idOf(t), folder = Number(t.Attribute) === 1;
    const parent = e.parent == null || e.parent === "" ? "root" : String(e.parent);
    if (parent !== "root") {
      const p = node(parent);
      if (!p) throw plErr("rb_pl_gone", "this playlist is not in rekordbox any more");
      if (SPECIAL_PLAYLISTS.includes(idOf(p))) throw plErr("rb_pl_special", "rekordbox keeps this list itself");
      if (Number(p.Attribute) !== 1) throw plErr("bad_request", "only a folder holds playlists");
      // a folder into itself or below it
      for (let at: Row | undefined = p, seen = 0; at && seen < nodes.length + 1; at = parentOf(at) === "root" ? undefined : node(parentOf(at)), seen++)
        if (folder && idOf(at) === id) throw plErr("rb_pl_bad_move", "a folder can't go inside itself");
    }
    const name = String(t.Name ?? "");
    if (taken(parent, name, folder, id)) throw plErr("rb_pl_name_taken", "{name} is already on this level", { name });
    const from = parentOf(t), dest = level(parent).filter((r) => idOf(r) !== id), at = place(dest, e.at, dest.length);
    const ordered = [...dest.slice(0, at), t, ...dest.slice(at)];
    plan.vars = { n: 1, name };
    if (from !== parent) {
      touch("djmdPlaylist", t, { ParentID: parent });
      renumber(from, level(from).filter((r) => idOf(r) !== id));
    }
    renumber(parent, ordered);
    plan.xml.stamp.push(id);
    if (from !== parent) plan.xml.parent.push({ id, parent });
    plan.expect.names.push({ id, parent, name, folder });
    return finish();
  }

  if (op === "delete") {
    const t = target(e.id, false), id = idOf(t);
    const ids: string[] = [], walk = (n: Row) => {
      ids.push(idOf(n));
      if (Number(n.Attribute) === 1) for (const c of level(idOf(n))) {
        if (SPECIAL_PLAYLISTS.includes(idOf(c)) || ![0, 1, 4].includes(Number(c.Attribute))) throw plErr("rb_pl_special", "rekordbox keeps this list itself");
        walk(c);
      }
    };
    walk(t);
    for (const x of ids) {
      for (const r of rd.allSongs(x)) plan.muts.push({ t: "del", table: "djmdSongPlaylist", id: idOf(r) });
      plan.muts.push({ t: "del", table: "djmdPlaylist", id: x });
    }
    const from = parentOf(t);
    renumber(from, level(from).filter((r) => idOf(r) !== id));
    plan.expect.gone = ids;
    plan.xml.remove = ids;
    plan.vars = { n: ids.length - 1, name: String(t.Name ?? "") };
    return finish();
  }
  throw plErr("bad_request", "unknown playlist edit");
}

/** the reader over an open master.db */
function plReader(db: any): PlReader {
  let nodes: Row[] | null = null;
  const content = new Map<string, boolean>();
  return {
    nodes: () => nodes || (nodes = db.prepare("SELECT * FROM djmdPlaylist WHERE rb_local_deleted = 0 ORDER BY Seq, ID").all() as Row[]),
    songs: (pid) => db.prepare("SELECT * FROM djmdSongPlaylist WHERE PlaylistID = ? AND rb_local_deleted = 0 ORDER BY TrackNo, ID").all(pid) as Row[],
    allSongs: (pid) => db.prepare("SELECT * FROM djmdSongPlaylist WHERE PlaylistID = ?").all(pid) as Row[],
    hasContent: (cid) => {
      if (!content.has(cid)) content.set(cid, !!db.prepare("SELECT 1 FROM djmdContent WHERE ID = ? AND rb_local_deleted = 0").get(cid));
      return content.get(cid)!;
    },
    // only for the history line: a library without the column leaves the line with its count
    title: (cid) => { try { return String((db.prepare("SELECT Title FROM djmdContent WHERE ID = ?").get(cid) as any)?.Title || ""); } catch { return ""; } },
    freeId: () => String(unusedId(db, "ID", "djmdPlaylist")),
  };
}

/** the schema an edit needs, no trace of Cloud Library Sync (rb_schema_changed, rb_cloud_sync) */
function checkPlWritable(db: any): void {
  const lack: string[] = [];
  const need = (table: string, cols: string[]) => {
    const have = columnsOf(db, table);
    if (!have) { lack.push(table); return; }
    for (const c of cols) if (!have.has(c)) lack.push(table + "." + c);
  };
  need("djmdPlaylist", PL_NEEDED); need("djmdSongPlaylist", SONGPL_NEEDED); need("agentRegistry", ["registry_id", "int_1"]);
  if (!lack.length && !db.prepare("SELECT 1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get()) lack.push("agentRegistry.localUpdateCount");
  if (lack.length) throw plErr("rb_schema_changed", "this rekordbox version keeps its collection differently; DJ HQ leaves it alone", { missing: lack.join(", ") });
  if (cloudTraces(db)) throw plErr("rb_cloud_sync", "this library uses Cloud Library Sync, so DJ HQ only shows it");
}

// --- rekordbox's playlist file (masterPlaylists6.xml), edited as text: every other byte stays ---

interface XmlNode { start: number; end: number; text: string; lead: string; num: number | null; id: string }
interface XmlDoc { text: string; open: number; openEnd: number; close: number; nodes: XmlNode[] }
const xmlHex = (id: string): string | null => /^\d+$/.test(id) ? Number(id).toString(16).toUpperCase() : null;
const xmlAttr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[1] ?? m[2] ?? "") : null;
};
/** the nodes of the file, or null when it isn't a flat <PLAYLISTS> list of NODE tags */
function xmlRead(text: string): XmlDoc | null {
  const op = /<PLAYLISTS\b[^>]*>/.exec(text);
  if (!op || op[0].endsWith("/>")) return null;
  const close = text.indexOf("</PLAYLISTS>", op.index + op[0].length);
  if (close < 0) return null;
  const from = op.index + op[0].length, body = text.slice(from, close), nodes: XmlNode[] = [];
  const re = /(\s*)(<NODE\b[^>]*>)/g;
  let m: RegExpExecArray | null, last = 0;
  while ((m = re.exec(body))) {
    if (body.slice(last, m.index).trim()) return null;   // something that is not a node between nodes
    if (!m[2].endsWith("/>")) return null;               // a node with content: not the flat shape DJ HQ knows
    const tag = m[2], id = xmlAttr(tag, "Id");
    if (id == null) return null;
    const hex = /^[0-9a-fA-F]+$/.test(id) ? parseInt(id, 16) : null;
    nodes.push({ start: from + m.index, end: from + m.index + m[0].length, text: m[0], lead: m[1], num: hex, id });
    last = m.index + m[0].length;
  }
  if (body.slice(last).trim()) return null;
  return { text, open: op.index, openEnd: from, close, nodes };
}
/** a node's library type; "0", the collection's own, when it says none */
const xmlLib = (n: XmlNode): string => xmlAttr(n.text, "Lib_Type") ?? "0";
/** the node of a playlist: only the collection's own (Lib_Type 0); a node of another library type may have the same Id */
const xmlFind = (doc: XmlDoc, id: string): XmlNode | undefined => /^\d+$/.test(id) ? doc.nodes.find((n) => n.num === Number(id) && xmlLib(n) === "0") : undefined;
const xmlSetAttr = (tag: string, name: string, value: string): string => {
  const re = new RegExp(`(\\b${name}\\s*=\\s*)(?:"[^"]*"|'[^']*')`);
  return re.test(tag) ? tag.replace(re, (_m, a) => `${a}"${value}"`) : tag.replace(/\s*\/>$/, ` ${name}="${value}"/>`);
};
/** the file with the edit's changes, and what Undo needs to take them back */
function xmlApply(text: string, plan: XmlPlan, stamp: string): { text: string; rec: NonNullable<PlUndo["xml"]> } {
  const rec: NonNullable<PlUndo["xml"]> = { removed: [], added: [], changed: [] };
  const first = new Map<string, string>();   // a node's tag as it was before this edit touched it
  const change = (id: string, fn: (tag: string) => string) => {
    const doc = xmlRead(text)!, n = xmlFind(doc, id);
    if (!n) return;
    const tag = n.text.slice(n.lead.length), next = fn(tag);
    if (next === tag) return;
    if (!first.has(id)) first.set(id, tag);
    text = text.slice(0, n.start + n.lead.length) + next + text.slice(n.end);
  };
  for (const a of plan.add) {
    const doc = xmlRead(text)!, hex = xmlHex(a.id);
    if (hex == null) continue;
    const parent = a.parent === "root" ? "0" : xmlHex(a.parent) ?? "0";
    const tag = `<NODE Id="${hex}" ParentId="${parent}" Attribute="${a.attr}" Timestamp="${stamp}" Lib_Type="0" CheckType="0"/>`;
    const last = doc.nodes[doc.nodes.length - 1];
    const at = last ? last.end : doc.openEnd, lead = last ? last.lead : "\n    ";
    text = text.slice(0, at) + lead + tag + text.slice(at);
    rec.added.push(a.id);
  }
  for (const p of plan.parent) change(p.id, (tag) => xmlSetAttr(tag, "ParentId", p.parent === "root" ? "0" : xmlHex(p.parent) ?? "0"));
  for (const id of plan.stamp) if (!plan.add.some((a) => a.id === id)) change(id, (tag) => xmlSetAttr(tag, "Timestamp", stamp));
  for (const id of plan.remove) {
    const doc = xmlRead(text)!, n = xmlFind(doc, id);
    if (!n) continue;
    const i = doc.nodes.indexOf(n), before = i > 0 ? doc.nodes[i - 1] : null;
    rec.removed.push({ id, text: n.text, after: before && before.id, ...(before ? { lib: xmlLib(before) } : {}) });
    text = text.slice(0, n.start) + text.slice(n.end);
  }
  for (const [id, before] of first) {
    const n = xmlFind(xmlRead(text)!, id);
    if (n) rec.changed.push({ id, before, after: n.text.slice(n.lead.length) });
  }
  return { text, rec };
}
/** Undo's check and edit of the file: every node it changed or added is still as it left it, the removed ones are not there */
function xmlTakeBack(text: string, rec: NonNullable<PlUndo["xml"]>): string | null {
  let doc = xmlRead(text);
  if (!doc) return null;
  for (const c of rec.changed) { const n = xmlFind(doc, c.id); if (!n || n.text.slice(n.lead.length) !== c.after) return null; }
  for (const id of rec.added) if (!xmlFind(doc, id)) return null;
  for (const r of rec.removed) if (xmlFind(doc, r.id)) return null;
  for (const c of rec.changed) { doc = xmlRead(text)!; const n = xmlFind(doc, c.id)!; text = text.slice(0, n.start + n.lead.length) + c.before + text.slice(n.end); }
  for (const id of rec.added) { doc = xmlRead(text)!; const n = xmlFind(doc, id)!; text = text.slice(0, n.start) + text.slice(n.end); }
  for (const r of [...rec.removed].reverse()) {
    doc = xmlRead(text)!;
    // the node before it, of its library type too (a record from before that type was kept has the Id alone)
    const after = r.after == null ? undefined : doc.nodes.find((n) => n.id === r.after && (r.lib == null || xmlLib(n) === r.lib));
    const at = after ? after.end : doc.openEnd;
    text = text.slice(0, at) + r.text + text.slice(at);
  }
  return xmlRead(text) ? text : null;
}
/** the playlist file as text, "" when there is none; throws rb_pl_xml_unreadable for a file that isn't the shape DJ HQ edits */
function xmlLoad(): string | null {
  const file = plXmlPath();
  if (!fs.existsSync(file)) return null;
  const raw = fs.readFileSync(file), text = raw.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(raw) || !xmlRead(text)) throw plErr("rb_pl_xml_unreadable", "rekordbox's playlist file can't be read, so nothing was changed");
  return text;
}
function xmlSave(text: string): void {
  mustBeOn();
  const file = plXmlPath(), tmp = file + ".djhq-tmp";
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}

// --- writing, checking, undoing ---

const testVerifyFails = (): boolean => !__dirname.includes("app.asar") && process.env.DJHQ_TEST_RBPL_VERIFY_FAIL === "yes";
const plSongs = (db: any, pid: string): Row[] => db.prepare("SELECT * FROM djmdSongPlaylist WHERE PlaylistID = ? AND rb_local_deleted = 0 ORDER BY TrackNo, ID").all(pid) as Row[];
const plLevel = (db: any, parent: string): Row[] => (db.prepare("SELECT * FROM djmdPlaylist WHERE rb_local_deleted = 0 ORDER BY Seq, ID").all() as Row[]).filter((r) => parentOf(r) === parent).sort(bySeq);
const plCols = (db: any, table: PlTable): Set<string> => columnsOf(db, table) || new Set<string>();

/** the plan applied to an open database, inside the caller's transaction; returns what Undo needs */
function plApply(db: any, plan: PlPlan, usn: number, now: string): PlUndo {
  const undo: PlUndo = { deleted: [], inserted: [], changed: [], lists: [], levels: [], xml: null };
  const one = (table: PlTable, id: string): Row | undefined => db.prepare(`SELECT * FROM ${table} WHERE ID = ?`).get(id) as Row | undefined;
  for (const m of plan.muts) if (m.t === "del") {
    const row = one(m.table, m.id);
    if (!row) continue;
    // a deleted row is kept for Undo as JSON: only plain values survive that
    if (Object.values(row).some((v) => v !== null && typeof v === "object")) throw plErr("rb_pl_unknown", "a playlist holds data DJ HQ can't keep, so it is left as it is");
    undo.deleted.push({ table: m.table, row: { ...row } });
    db.prepare(`DELETE FROM ${m.table} WHERE ID = ?`).run(m.id);
  }
  for (const m of plan.muts) if (m.t === "upd") {
    const row = one(m.table, m.id)!;
    const before: Row = {}, after: Row = { ...m.set, rb_local_usn: usn, updated_at: now };
    for (const c of Object.keys(after)) before[c] = row[c] ?? null;
    db.prepare(`UPDATE ${m.table} SET ${Object.keys(after).map((c) => `"${c}" = ?`).join(", ")} WHERE ID = ?`).run(...Object.values(after), m.id);
    undo.changed.push({ table: m.table, id: m.id, before, after });
  }
  for (const m of plan.muts) if (m.t === "ins") {
    const row: Row = { ...m.vals, rb_data_status: 0, rb_local_data_status: 0, rb_local_deleted: 0, rb_local_synced: 0, usn: null, rb_local_usn: usn, created_at: now, updated_at: now };
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${m.table} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
    undo.inserted.push({ table: m.table, id: String(m.vals.ID), row: one(m.table, String(m.vals.ID))! });
  }
  db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
  for (const [id, sids] of plan.sids) undo.lists.push({ id, sids });
  for (const [parent, ids] of plan.expect.levels) undo.levels.push({ parent, ids });
  return undo;
}
const plUsn = (db: any): number => Number((db.prepare("SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'").get() as any).int_1) + 1;

/** Undo's record applied (inside the caller's transaction), under a new update number */
function plRevert(db: any, u: PlUndo, usn: number, now: string): void {
  const cols: Record<PlTable, Set<string>> = { djmdPlaylist: plCols(db, "djmdPlaylist"), djmdSongPlaylist: plCols(db, "djmdSongPlaylist") };
  for (const x of u.inserted) db.prepare(`DELETE FROM ${x.table} WHERE ID = ?`).run(x.id);
  for (const x of u.deleted) {
    const row: Row = { ...x.row, rb_local_usn: usn, updated_at: now };
    const names = Object.keys(row).filter((k) => cols[x.table].has(k));
    db.prepare(`INSERT INTO ${x.table} (${names.map((k) => `"${k.replace(/"/g, "")}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...names.map((k) => row[k]));
  }
  for (const x of u.changed) {
    const set: Row = { ...x.before, rb_local_usn: usn, updated_at: now };
    const names = Object.keys(set).filter((k) => cols[x.table].has(k));
    db.prepare(`UPDATE ${x.table} SET ${names.map((k) => `"${k.replace(/"/g, "")}" = ?`).join(", ")} WHERE ID = ?`).run(...names.map((k) => set[k]), x.id);
  }
  db.prepare("UPDATE agentRegistry SET int_1 = ? WHERE registry_id = 'localUpdateCount'").run(usn);
}

/** reads the written state back through a new read-only connection and checks it is what was planned */
function plVerify(plan: PlPlan): void {
  const bad = () => plErr("rb_pl_verify_failed", "DJ HQ's check after the change failed, so it put everything back");
  if (testVerifyFails()) throw bad();
  let db: any;
  try { db = openDb(true); } catch { throw bad(); }
  try {
    for (const [pid, order] of plan.expect.lists) {
      const rows = plSongs(db, pid);
      if (rows.length !== order.length || rows.some((r, i) => String(r.ContentID) !== order[i] || Number(r.TrackNo) !== i + 1)) throw bad();
    }
    const all = db.prepare("SELECT * FROM djmdPlaylist WHERE rb_local_deleted = 0").all() as Row[];
    const byId = new Map(all.map((r) => [idOf(r), r]));
    for (const [parent, ids] of plan.expect.levels) {
      const rows = all.filter((r) => parentOf(r) === parent).sort(bySeq);
      if (rows.length !== ids.length || rows.some((r, i) => idOf(r) !== ids[i] || Number(r.Seq) !== i + 1)) throw bad();
      if (parent !== "root" && Number(byId.get(parent)?.Attribute) !== 1) throw bad();
    }
    for (const n of plan.expect.names) {
      const r = byId.get(n.id);
      if (!r || parentOf(r) !== n.parent || String(r.Name) !== n.name || (Number(r.Attribute) === 1) !== n.folder) throw bad();
      if (all.some((x) => idOf(x) !== n.id && parentOf(x) === n.parent && [0, 1].includes(Number(x.Attribute)) && (Number(x.Attribute) === 1) === n.folder && String(x.Name) === n.name)) throw bad();
    }
    for (const id of plan.expect.gone) {
      if (db.prepare("SELECT 1 FROM djmdPlaylist WHERE ID = ?").get(id) || db.prepare("SELECT 1 FROM djmdSongPlaylist WHERE PlaylistID = ?").get(id)) throw bad();
    }
    const q = db.prepare("PRAGMA quick_check").all() as Row[];
    if (q.length !== 1 || Object.values(q[0])[0] !== "ok") throw bad();
  } finally { try { db.close(); } catch { /* ignore */ } }
}

let PL_CHAIN: Promise<unknown> = Promise.resolve();
/** Edit rekordbox's playlists (see PlEdit ops in rblibrary.edit): serialised, waits for a running queue sweep, refused while rekordbox runs.
 *  Answers the line to log (kind, vars, undo), or `unchanged` when the edit changes nothing. */
export function editPlaylists(e: any): Promise<PlResult> {
  return core.rbAsked(() => {
    const run = PL_CHAIN.then(async () => { if (SWEEPING) await SWEEPING.catch(() => {}); return editNow(e); });
    PL_CHAIN = run.catch(() => {});
    return run;
  });
}
/** the version of what an edit was made on: the list's rows, or the tree's nodes */
const plVer = (rd: PlReader, e: any): string => ["add", "remove", "reorder"].includes(String(e.op))
  ? listVer(rd.songs(String(e.id ?? "")).map(idOf)) : nodesVer(rd.nodes());
const plMoved = () => core.appError("rb_pl_changed", "the playlists changed in rekordbox meanwhile, so nothing was changed; DJ HQ read them again");
async function editNow(e: any): Promise<PlResult> {
  const op = String(e?.op || "");
  if (!OPS.includes(op)) throw core.appError("bad_request", "unknown playlist edit");
  await assertWritable();
  // from here on nothing is awaited until the write is over: rekordbox can't start in between that matters to a sync step
  const probe = openDb(true);
  let plan: PlPlan;
  try {
    checkPlWritable(probe);
    const rd = plReader(probe);
    if (typeof e.ver !== "string" || !e.ver) throw core.appError("bad_request", "the view the edit was made on is needed");
    if (plVer(rd, e) !== e.ver) { syncNow(true); throw plMoved(); }
    plan = planEdit(e, rd);
    if (!plan.muts.length) return { unchanged: true, ...(plan.skipped ? { skipped: plan.skipped } : {}) };
  } finally { try { probe.close(); } catch { /* ignore */ } }
  const xmlBefore = xmlLoad();
  if (!playlistBackedUp()) { backupMaster(); BACKED_UP_PL = BACKED_UP_SESSION = masterDbPath(); }
  const stamp = String(Date.now());
  let undo: PlUndo;
  const db = openDb(false);
  try {
    undo = underLock(db, () => {
      // asked again under the lock: the plan was made from a read before the backup
      if (plVer(plReader(db), e) !== e.ver) throw plMoved();
      return plApply(db, plan, plUsn(db), rbNow());
    });
  } finally { try { db.close(); } catch { /* ignore */ } }
  try {
    plVerify(plan);
    if (xmlBefore != null) {
      const next = xmlApply(xmlBefore, plan.xml, stamp);
      undo.xml = next.rec;
      if (next.text !== xmlBefore) {
        xmlSave(next.text);
        if (fs.readFileSync(plXmlPath(), "utf8") !== next.text || !xmlRead(next.text)) throw plErr("rb_pl_verify_failed", "DJ HQ's check after the change failed, so it put everything back");
      } else undo.xml = { removed: [], added: [], changed: [] };
    }
  } catch (err) {
    // put everything back at once: the rows through the record, the file as it was
    try {
      const w = openDb(false, undefined, true);
      try { underLock(w, () => plRevert(w, undo, plUsn(w), rbNow())); } finally { try { w.close(); } catch { /* ignore */ } }
    } catch { /* the first error is the one to tell */ }
    if (xmlBefore != null) { try { xmlSave(xmlBefore); } catch { /* ignore */ } }
    afterWrite();
    throw (err as any)?.code ? err : plErr("rb_pl_verify_failed", "DJ HQ's check after the change failed, so it put everything back");
  }
  afterWrite();
  return { undo, kind: plan.kind, vars: plan.vars, ...(plan.added != null ? { added: plan.added } : {}), ...(plan.skipped != null ? { skipped: plan.skipped } : {}), target: String(e.id ?? "") };
}

/** whether Undo would leave a row without what holds it: a folder or playlist the edit made holds something by now
 *  that the edit did not put there, or the folder or playlist a row goes back into is gone */
function plOrphans(db: any, u: PlUndo): boolean {
  const made = new Set(u.inserted.map((x) => x.table + ":" + x.id));
  const holds = (table: PlTable, col: "ParentID" | "PlaylistID", id: string): boolean =>
    (db.prepare(`SELECT ID FROM ${table} WHERE ${col} = ? AND rb_local_deleted = 0`).all(id) as Row[]).some((r) => !made.has(table + ":" + idOf(r)));
  if (u.inserted.some((x) => x.table === "djmdPlaylist" && (holds("djmdPlaylist", "ParentID", x.id) || holds("djmdSongPlaylist", "PlaylistID", x.id)))) return true;
  const back = new Set(u.deleted.filter((x) => x.table === "djmdPlaylist").map((x) => String(x.row.ID)));
  const there = (id: string, folder: boolean): boolean => {
    if (back.has(id)) return true;
    const r = db.prepare("SELECT Attribute, rb_local_deleted FROM djmdPlaylist WHERE ID = ?").get(id) as Row | undefined;
    return !!r && !Number(r.rb_local_deleted) && (!folder || Number(r.Attribute) === 1);
  };
  // the folders rows come or go back into: of the deleted folders and playlists, and of the moved ones
  const parents = [...u.deleted.filter((x) => x.table === "djmdPlaylist").map((x) => parentOf(x.row)),
    ...u.changed.filter((x) => x.table === "djmdPlaylist" && "ParentID" in x.before).map((x) => parentOf(x.before))];
  if (parents.some((p) => p !== "root" && !there(p, true))) return true;
  return u.deleted.some((x) => x.table === "djmdSongPlaylist" && !there(String(x.row.PlaylistID), false));
}

/** every row the write touched still says what it said right after it */
function plUntouched(db: any, u: PlUndo, changed: () => Error): void {
  const one = (table: PlTable, id: string): Row | undefined => db.prepare(`SELECT * FROM ${table} WHERE ID = ?`).get(id) as Row | undefined;
  const same = (row: Row | undefined, want: Row): boolean => !!row && Object.keys(want).every((k) => PL_TECH.has(k) || sameCell(row[k], want[k]));
  for (const x of u.inserted) { const r = one(x.table, x.id); if (!same(r, x.row) || Number(r!.rb_local_deleted)) throw changed(); }
  for (const x of u.deleted) if (one(x.table, String(x.row.ID))) throw changed();
  for (const x of u.changed) if (!same(one(x.table, x.id), x.after)) throw changed();
  for (const l of u.lists) { const now = plSongs(db, l.id).map(idOf); if (now.length !== l.sids.length || now.some((s, i) => s !== l.sids[i])) throw changed(); }
  for (const l of u.levels) { const now = plLevel(db, l.parent).map(idOf); if (now.length !== l.ids.length || now.some((s, i) => s !== l.ids[i])) throw changed(); }
  if (plOrphans(db, u)) throw changed();
}
/** Undo one playlist edit exactly. Refused (undo_pl_changed) when anything it touched was changed in rekordbox since. */
export async function undoPlaylists(u: PlUndo): Promise<void> {
  await assertWritable("close rekordbox first, then try again");
  const changed = () => core.appError("undo_pl_changed", "the playlists were changed in rekordbox since, so they stay");
  if (!u || !Array.isArray(u.inserted) || !Array.isArray(u.deleted) || !Array.isArray(u.changed) || !Array.isArray(u.lists) || !Array.isArray(u.levels)) throw changed();
  const probe = openDb(true);
  try { checkPlWritable(probe); plUntouched(probe, u, changed); } finally { try { probe.close(); } catch { /* ignore */ } }
  const xmlBefore = xmlLoad();
  let xmlNext: string | null = null;
  if (u.xml && xmlBefore != null) {
    xmlNext = xmlTakeBack(xmlBefore, u.xml);
    if (xmlNext == null) throw changed();
  }
  if (!playlistBackedUp()) { backupMaster(); BACKED_UP_PL = BACKED_UP_SESSION = masterDbPath(); }
  const bad = () => plErr("rb_pl_verify_failed", "DJ HQ's check after the change failed, so it put everything back");
  const putFile = xmlNext != null && xmlBefore != null && xmlNext !== xmlBefore;
  // the database and the playlist file change together: the database is opened and locked before the file is
  // touched, and whatever fails after that, the commit too, rolls the rows back and puts the file back
  const db = openDb(false);
  let filePut = false;
  try {
    // checked inside the transaction: a result that doesn't check out is rolled back, as if nothing happened
    underLock(db, () => {
      plUntouched(db, u, changed);
      if (putFile) {
        filePut = true;
        xmlSave(xmlNext!);
        if (fs.readFileSync(plXmlPath(), "utf8") !== xmlNext) throw bad();
      }
      plRevert(db, u, plUsn(db), rbNow());
      for (const x of u.inserted) if (db.prepare(`SELECT 1 FROM ${x.table} WHERE ID = ?`).get(x.id)) throw bad();
      for (const x of u.deleted) if (!db.prepare(`SELECT 1 FROM ${x.table} WHERE ID = ?`).get(String(x.row.ID))) throw bad();
      const q = db.prepare("PRAGMA quick_check").all() as Row[];
      if (q.length !== 1 || Object.values(q[0])[0] !== "ok" || testVerifyFails()) throw bad();
    });
  } catch (err) {
    if (filePut) { try { xmlSave(xmlBefore!); } catch { /* ignore */ } }
    throw err;
  } finally { try { db.close(); } catch { /* ignore */ } afterWrite(); }
}
