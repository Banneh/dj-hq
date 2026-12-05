/** Everything DJ HQ reads from and writes to the sync folder ("DJ HQ Sync/" inside a folder of
 *  Google Drive, Dropbox, iCloud Drive, OneDrive …), and nothing else: the codec is syncdocs.ts,
 *  the merge syncmerge.ts.
 *
 *  A cloud folder is not a local disk: a file may be a placeholder that downloads when read
 *  (and a read can hang), an iCloud ".name.icloud" stub instead of the file, half a file while
 *  the client is still writing it, or a "conflicted copy" under a name the client made up. So:
 *  - every call is async with a time limit; never the synchronous fs (a placeholder blocks
 *    the thread that reads it);
 *  - every document sits in an envelope {doc, format_version, rev, writer, written_at, sha256,
 *    data}: `doc` names the document, so a copy under any other name is recognised by its
 *    content; `sha256` (of canonical data) tells a whole file from a cut-off one;
 *  - a write goes to a temp file in the same folder, flushed, renamed over the document, and
 *    is read back and compared;
 *  - djhq-sync.json (the manifest) says which DJ HQ may read and write the folder.
 *
 *  File names are fixed lower-case ASCII, never made from user text. The I/O goes through a
 *  SyncFs (nodeSyncFs by default) so every case can be played in tests on any OS.
 *
 *  Also here: fileAvailability(), whether any file (a music file too) is on this disk or only
 *  in the cloud, told without downloading it. */
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { canonical } from "./syncmerge";
import { isUid, isMachineId, newMachineUuid } from "./uid";

export const SYNC_DIR_NAME = "DJ HQ Sync";
export const MANIFEST_FILE = "djhq-sync.json";
export const README_FILE = "README.txt";
export const SYNC_FORMAT = "djhq-sync";
/** the document format this DJ HQ reads and writes; a manifest asking for more pauses sync
 *  (min_reader) or makes it read-only (min_writer) */
export const READ_VERSION = 1;
export const WRITE_VERSION = 1;
/** a document bigger than this isn't one DJ HQ wrote */
export const MAX_DOC_BYTES = 64 * 1024 * 1024;
const APP_VERSION: string = (() => { try { return require("../package.json").version || "0"; } catch { return "0"; } })();

// ---------------- documents and their files ----------------

export const DOC = {
  settings: "shared/settings",
  collection: "shared/collection",
  tracks: "shared/tracks",
  files: "shared/files",
  /** a short journal of files moved or renamed by one computer (old key -> new key) */
  moves: "shared/moves",
} as const;
export const playlistDoc = (libUid: string) => "shared/playlists/" + libUid;
export const machineDoc = (machineId: string) => "machines/" + machineId;
/** an addon's id as a document name: lower case [a-z0-9-], at most 64 */
export const ADDON_ID_RE = /^[a-z0-9-]{1,64}$/;
export function addonSid(id: unknown): string {
  const s = String(id ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return s || "addon";
}
/** the shared store of an addon (host API 1.2), opaque to the host */
export const addonDoc = (id: string) => "shared/addon-" + addonSid(id);
export type DocKind = "settings" | "collection" | "tracks" | "files" | "moves" | "playlist" | "addon" | "machine";
/** what kind of document an id names, null for anything else */
export function docKind(doc: unknown): DocKind | null {
  if (typeof doc !== "string") return null;
  for (const [k, v] of Object.entries(DOC)) if (doc === v) return k as DocKind;
  const m = /^shared\/playlists\/(.+)$/.exec(doc);
  if (m) return isUid(m[1]) ? "playlist" : null;
  const a = /^shared\/addon-(.+)$/.exec(doc);
  if (a) return ADDON_ID_RE.test(a[1]) ? "addon" : null;
  const n = /^machines\/(.+)$/.exec(doc);
  if (n) return isMachineId(n[1]) ? "machine" : null;
  return null;
}
/** a document's file, relative to the sync folder, "/"-separated */
export const docFile = (doc: string) => doc + ".json";
/** the document whose canonical file this is, else null */
export function docOfFile(rel: string): string | null {
  const m = /^(.+)\.json$/.exec(rel);
  return m && docKind(m[1]) ? m[1] : null;
}
const abs = (dir: string, rel: string) => path.join(dir, ...rel.split("/"));

// ---------------- the injected file system ----------------

export interface SyncStat { isFile(): boolean; isDirectory(): boolean; size: number; mtimeMs: number; blocks?: number; }
export interface SyncDirent { name: string; isFile(): boolean; isDirectory(): boolean; }
export interface SyncFs {
  stat(p: string): Promise<SyncStat>;
  readFile(p: string, opts?: { signal?: AbortSignal }): Promise<Buffer>;
  /** create or replace; on disk (flushed) when it resolves */
  writeFile(p: string, data: string | Buffer): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(p: string): Promise<void>;
  /** with its parents; fine when it exists */
  mkdir(p: string): Promise<void>;
  readdir(p: string): Promise<SyncDirent[]>;
}
export const nodeSyncFs: SyncFs = {
  stat: (p) => fs.promises.stat(p),
  readFile: (p, o) => fs.promises.readFile(p, o?.signal ? { signal: o.signal } : undefined),
  writeFile: (p, d) => fs.promises.writeFile(p, d, { flush: true }),
  rename: (a, b) => fs.promises.rename(a, b),
  unlink: (p) => fs.promises.unlink(p),
  mkdir: async (p) => { await fs.promises.mkdir(p, { recursive: true }); },
  readdir: (p) => fs.promises.readdir(p, { withFileTypes: true }),
};
export interface IoOptions { fs?: SyncFs; timeoutMs?: number; }
const DEFAULT_TIMEOUT = 10_000;

const TIMEOUT = "sync_timeout";
/** p, or a rejection with code sync_timeout after ms (the call itself can't be stopped: a read
 *  that hangs in the cloud client keeps its thread, so callers don't retry in a tight loop) */
function timed<T>(p: Promise<T>, ms: number, abort?: AbortController): Promise<T> {
  let t: NodeJS.Timeout;
  p.catch(() => {});   // a late failure after the timeout is no unhandled rejection
  return Promise.race([
    p,
    new Promise<T>((_, rej) => { t = setTimeout(() => { abort?.abort(); rej(Object.assign(new Error("the cloud folder did not answer in time"), { code: TIMEOUT })); }, ms); }),
  ]).finally(() => clearTimeout(t));
}
const codeOf = (e: any) => String(e?.code || "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function readText(f: SyncFs, p: string, ms: number): Promise<string> {
  const ac = new AbortController();
  const buf = await timed(f.readFile(p, { signal: ac.signal }), ms, ac);
  return buf.toString("utf8").replace(/^﻿/, "");
}

// ---------------- the envelope ----------------

export interface Envelope<T = unknown> {
  doc: string; format_version: number;
  /** counts the writes of this document (each writer: the rev it merged + 1); for display and
   *  quick checks only: merging goes by content */
  rev: number;
  /** the machine id of the writer */
  writer: string; written_at: string;
  /** sha256 (hex) of canonical(data) */
  sha256: string;
  /** the versionId of the version this one was merged from (and of the conflicted copies merged
   *  into it), then that one's parents (newest first, at most MAX_PARENTS): tells a writer whether
   *  a later version was built on its write or on an older one (a write lost to another
   *  computer's at the same time). Missing: unknown. */
  parents?: string[];
  data: T;
}
export const MAX_PARENTS = 16;
const SHA_RE = /^[0-9a-f]{64}$/;
export const sha256Hex = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
export const dataHash = (data: unknown) => sha256Hex(canonical(data));

export function makeEnvelope<T>(doc: string, data: T, o: { rev: number; writer: string; now?: Date; parents?: string[] }): Envelope<T> {
  if (!docKind(doc)) throw new Error("not a sync document: " + doc);
  const parents = (o.parents || []).filter((x) => SHA_RE.test(x)).slice(0, MAX_PARENTS);
  return { doc, format_version: WRITE_VERSION, rev: Math.max(0, Math.floor(o.rev)), writer: o.writer,
           written_at: (o.now || new Date()).toISOString(), sha256: dataHash(data), ...(parents.length ? { parents } : {}), data };
}
/** A version's identity, what the lineage (parents) names: the data's hash with the document,
 *  writer, revision and time. Not the data's hash alone: a value set back makes the same data
 *  again, and a computer that kept a base for the old version would pick it for the new one. */
export const versionId = (env: Pick<Envelope, "doc" | "rev" | "writer" | "written_at" | "sha256">): string =>
  sha256Hex(canonical([env.doc, env.rev, env.writer, env.written_at, env.sha256]));
/** The parents a write merged from `from` carries: from's versionId, then its parents. */
export const parentsOf = (from: Envelope | null | undefined): string[] =>
  from ? [versionId(from), ...(from.parents || [])].slice(0, MAX_PARENTS) : [];
/** the bytes of a document's file: canonical JSON and a newline (the same envelope is the same file) */
export const envelopeText = (env: Envelope) => canonical(env) + "\n";

export type EnvelopeParse =
  | { ok: true; env: Envelope }
  | { ok: false; state: "partial"; why: "json" | "sha256" }
  | { ok: false; state: "newer"; format_version: number }
  | { ok: false; state: "foreign"; why: string };
/** A document's file read back: whole and DJ HQ's? "partial" = cut off or still being written
 *  (try again later), "newer" = a format this DJ HQ can't read, "foreign" = not a document. */
export function parseEnvelope(text: string): EnvelopeParse {
  if (Buffer.byteLength(text) > MAX_DOC_BYTES) return { ok: false, state: "foreign", why: "size" };
  let j: any;
  try { j = JSON.parse(text.replace(/^﻿/, "")); }
  catch { return { ok: false, state: "partial", why: "json" }; }
  if (!j || typeof j !== "object" || Array.isArray(j) || !("data" in j)) return { ok: false, state: "foreign", why: "shape" };
  if (!docKind(j.doc)) return { ok: false, state: "foreign", why: "doc" };
  if (!Number.isInteger(j.format_version) || j.format_version < 1) return { ok: false, state: "foreign", why: "format_version" };
  if (j.format_version > READ_VERSION) return { ok: false, state: "newer", format_version: j.format_version };
  if (!Number.isInteger(j.rev) || j.rev < 0 || typeof j.writer !== "string" || j.writer.length > 64
      || typeof j.written_at !== "string" || j.written_at.length > 64
      || typeof j.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(j.sha256)) return { ok: false, state: "foreign", why: "envelope" };
  if (dataHash(j.data) !== j.sha256) return { ok: false, state: "partial", why: "sha256" };
  // parents are a hint: a list that isn't one is left out, never a reason to refuse the document
  const parents = Array.isArray(j.parents) && j.parents.length <= MAX_PARENTS && j.parents.every((x: unknown) => typeof x === "string" && SHA_RE.test(x)) ? j.parents as string[] : null;
  return { ok: true, env: { doc: j.doc, format_version: j.format_version, rev: j.rev, writer: j.writer, written_at: j.written_at, sha256: j.sha256,
                            ...(parents && parents.length ? { parents } : {}), data: j.data } };
}

// ---------------- the manifest ----------------

export interface Manifest {
  format: typeof SYNC_FORMAT; format_version: number;
  /** the oldest document format a DJ HQ must read to use this folder (else: sync paused, "update
   *  DJ HQ on this computer"); min_writer the same for writing (else: read only) */
  min_reader: number; min_writer: number;
  /** one profile per folder: a computer that synced with another profile never mixes them */
  profile_id: string;
  created_at: string; created_by: string; app_version?: string;
}
export function newManifest(o: { machine: string; now?: Date; profileId?: string }): Manifest {
  return { format: SYNC_FORMAT, format_version: 1, min_reader: 1, min_writer: 1, profile_id: o.profileId || newMachineUuid(),
           created_at: (o.now || new Date()).toISOString(), created_by: o.machine, app_version: APP_VERSION };
}
export type ManifestParse = { ok: true; manifest: Manifest } | { ok: false; state: "partial" | "foreign"; why: string };
export function parseManifest(text: string): ManifestParse {
  let j: any;
  try { j = JSON.parse(text.replace(/^﻿/, "")); }
  catch { return { ok: false, state: "partial", why: "json" }; }
  if (!j || typeof j !== "object" || Array.isArray(j) || j.format !== SYNC_FORMAT) return { ok: false, state: "foreign", why: "format" };
  for (const k of ["format_version", "min_reader", "min_writer"])
    if (!Number.isInteger(j[k]) || j[k] < 1) return { ok: false, state: "foreign", why: k };
  if (typeof j.profile_id !== "string" || !/^[0-9a-z-]{8,64}$/.test(j.profile_id)) return { ok: false, state: "foreign", why: "profile_id" };
  const str = (v: any) => typeof v === "string" ? v.slice(0, 64) : "";
  return { ok: true, manifest: { ...j, created_at: str(j.created_at), created_by: str(j.created_by),
                                 ...(j.app_version !== undefined ? { app_version: str(j.app_version) } : {}) } };
}
/** what this DJ HQ may do with a folder that has this manifest */
export function manifestAccess(m: Manifest, v: { read: number; write: number } = { read: READ_VERSION, write: WRITE_VERSION }): "ok" | "read_only" | "update_needed" {
  if (m.min_reader > v.read) return "update_needed";
  if (m.min_writer > v.write) return "read_only";
  return "ok";
}
const manifestText = (m: Manifest) => JSON.stringify(m, null, 2) + "\n";   // read by people too

// ---------------- reading ----------------

export type DocRead =
  | { state: "ok"; env: Envelope; size: number; mtimeMs: number }
  | { state: "missing" }
  /** an iCloud stub, or a read that didn't finish in time (a placeholder still downloading) */
  | { state: "not_downloaded"; why: "stub" | "timeout" }
  | { state: "partial"; why: string }
  | { state: "newer"; format_version: number }
  /** the file at this name isn't this document (`doc`: it is another one) */
  | { state: "foreign"; why: string; doc?: string }
  | { state: "error"; code: string };

/** the iCloud stub of a file name: ".<name>.icloud" in the same folder */
export const icloudStub = (name: string) => "." + name + ".icloud";
/** the file an iCloud stub stands for ("Song.mp3" for ".Song.mp3.icloud"), else null */
export function icloudTarget(stub: string): string | null {
  const m = /^\.(.+)\.icloud$/.exec(stub);
  return m && m[1] ? m[1] : null;
}

/** Read a file of the sync folder by its relative path: its text, or why not. */
async function readRel(dir: string, rel: string, o: IoOptions): Promise<{ text: string; size: number; mtimeMs: number } | Exclude<DocRead, { state: "ok" | "partial" | "newer" | "foreign" }>> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const p = abs(dir, rel);
  let st: SyncStat;
  try { st = await timed(f.stat(p), ms); }
  catch (e: any) {
    if (codeOf(e) === TIMEOUT) return { state: "not_downloaded", why: "timeout" };
    if (codeOf(e) !== "ENOENT" && codeOf(e) !== "ENOTDIR") return { state: "error", code: codeOf(e) || "EIO" };
    const stub = path.join(path.dirname(p), icloudStub(path.basename(p)));
    try { await timed(f.stat(stub), ms); return { state: "not_downloaded", why: "stub" }; } catch { return { state: "missing" }; }
  }
  if (!st.isFile()) return { state: "error", code: "EISDIR" };
  if (st.size > MAX_DOC_BYTES) return { state: "error", code: "EFBIG" };
  try { return { text: await readText(f, p, ms), size: st.size, mtimeMs: st.mtimeMs }; }
  catch (e: any) {
    if (codeOf(e) === TIMEOUT || codeOf(e) === "ABORT_ERR") return { state: "not_downloaded", why: "timeout" };
    if (codeOf(e) === "ENOENT") return { state: "missing" };
    return { state: "error", code: codeOf(e) || "EIO" };
  }
}

/** Read one document (async, time-limited). Never throws. */
export async function readDoc(dir: string, doc: string, o: IoOptions = {}): Promise<DocRead> {
  const r = await readRel(dir, docFile(doc), o);
  if (!("text" in r)) return r;
  const pe = parseEnvelope(r.text);
  if (!pe.ok) return pe.state === "partial" ? { state: "partial", why: pe.why } : pe.state === "newer" ? { state: "newer", format_version: pe.format_version } : { state: "foreign", why: pe.why };
  if (pe.env.doc !== doc) return { state: "foreign", why: "doc", doc: pe.env.doc };
  return { state: "ok", env: pe.env, size: r.size, mtimeMs: r.mtimeMs };
}

export type ManifestRead =
  | { state: "ok"; manifest: Manifest }
  | { state: "missing" } | { state: "not_downloaded"; why: "stub" | "timeout" }
  | { state: "partial"; why: string } | { state: "foreign"; why: string } | { state: "error"; code: string };
export async function readManifest(dir: string, o: IoOptions = {}): Promise<ManifestRead> {
  const r = await readRel(dir, MANIFEST_FILE, o);
  if (!("text" in r)) return r;
  const pm = parseManifest(r.text);
  return pm.ok ? { state: "ok", manifest: pm.manifest } : { state: pm.state, why: pm.why };
}

// ---------------- writing ----------------

/** Our temp files: hidden, and named like the temp files the clients themselves leave out
 *  (".~…", "….tmp"); a write cut off leaves one, which cleanTemps removes later. */
const TEMP_RE = /^\.~.+\.tmp$/;
const tempName = (base: string) => `.~${base}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
/** waits before a rename is tried again: a client, a virus scanner or the indexer holds the file */
const RENAME_RETRY_MS = [100, 300, 1000];

/** Write a file of the sync folder whole or not at all: a temp file next to it (flushed), then
 *  renamed over it (again after a moment while something holds it: EBUSY, EPERM, EACCES). */
export async function writeAtomic(file: string, text: string, o: IoOptions = {}): Promise<void> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const dir = path.dirname(file);
  await timed(f.mkdir(dir), ms);
  const tmp = path.join(dir, tempName(path.basename(file)));
  try {
    await timed(f.writeFile(tmp, text), ms);
    for (let i = 0; ; i++) {
      try { await timed(f.rename(tmp, file), ms); break; }
      catch (e: any) {
        if (i >= RENAME_RETRY_MS.length || !["EBUSY", "EPERM", "EACCES"].includes(codeOf(e))) throw e;
        await sleep(RENAME_RETRY_MS[i]);
      }
    }
  } catch (e) {
    try { await timed(f.unlink(tmp), ms); } catch { /* gone, or the folder went away */ }
    throw e;
  }
}

export type WriteResult =
  | { state: "ok"; env: Envelope }
  /** written, but reading it back found something else (another writer, the client put a
   *  remote version in place): read it and merge again */
  | { state: "changed"; read: DocRead }
  | { state: "error"; code: string; message: string };
/** Write a document (atomic, then read back and compared). Never throws. Refused (code
 *  sync_folder_missing) when the sync folder itself isn't there: a write never makes it again
 *  (an unmounted drive, a client that took the folder away; createFolder is the only maker). */
export async function writeDoc(dir: string, env: Envelope, o: IoOptions = {}): Promise<WriteResult> {
  if (!docKind(env.doc)) return { state: "error", code: "bad_doc", message: "not a sync document: " + env.doc };
  const text = envelopeText(env);
  try {
    const st = await timed((o.fs || nodeSyncFs).stat(dir), o.timeoutMs ?? DEFAULT_TIMEOUT);
    if (!st.isDirectory()) return { state: "error", code: "sync_folder_missing", message: "the sync folder is not a folder" };
  } catch (e: any) { return { state: "error", code: codeOf(e) === TIMEOUT ? TIMEOUT : "sync_folder_missing", message: String(e?.message || e) }; }
  try { await writeAtomic(abs(dir, docFile(env.doc)), text, o); }
  catch (e: any) { return { state: "error", code: codeOf(e) || "EIO", message: String(e?.message || e) }; }
  const back = await readDoc(dir, env.doc, o);
  if (back.state === "ok" && envelopeText(back.env) === text) return { state: "ok", env: back.env };
  return { state: "changed", read: back };
}

export async function writeManifest(dir: string, m: Manifest, o: IoOptions = {}): Promise<void> {
  await writeAtomic(path.join(dir, MANIFEST_FILE), manifestText(m), o);
  const back = await readManifest(dir, o);
  if (back.state !== "ok" || back.manifest.profile_id !== m.profile_id) throw Object.assign(new Error("the manifest didn't read back the same"), { code: "sync_write_check" });
}

export const README_TEXT =
  "This folder is managed by DJ HQ. It keeps DJ HQ's settings, playlists and marks the same on\n" +
  "your computers. Don't edit, rename or move the files in it. Never put DJ HQ's database\n" +
  "(djhq.db) or its data folder here.\n\n" +
  "Ten folder jest zarządzany przez DJ HQ. Dzięki niemu ustawienia, playlisty i oznaczenia DJ HQ\n" +
  "są takie same na Twoich komputerach. Nie edytuj, nie zmieniaj nazw ani nie przenoś plików w\n" +
  "nim. Nigdy nie wkładaj tu bazy DJ HQ (djhq.db) ani jej folderu danych.\n";

/** Make a new sync folder for the first computer: the subfolders, README.txt and the manifest.
 *  Refuses ({code: "sync_folder_has_profile"}) when the folder already has a manifest, or one
 *  can't be told apart from a missing one: a folder is never set up anew over another profile. */
export async function createFolder(dir: string, m: Manifest, o: IoOptions = {}): Promise<void> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const now = await readManifest(dir, o);
  if (now.state !== "missing") throw Object.assign(new Error("this folder already holds DJ HQ sync data"), { code: "sync_folder_has_profile", state: now.state });
  for (const sub of ["shared/playlists", "machines"]) await timed(f.mkdir(abs(dir, sub)), ms);
  await writeAtomic(path.join(dir, README_FILE), README_TEXT, o);
  await writeManifest(dir, m, o);
}

// ---------------- the folder: state, listing, conflict copies ----------------

export type FolderState = "ok" | "read_only" | "update_needed" | "offline" | "no_folder" | "manifest_missing"
  | "not_downloaded" | "partial" | "other_profile" | "error";
/** What the sync folder is like now: "offline" (the folder it lives in isn't there: the cloud
 *  drive isn't mounted or doesn't answer), "no_folder" (that folder is there, DJ HQ Sync isn't),
 *  "manifest_missing" (DJ HQ Sync without its manifest: never set up again on a computer that
 *  synced before, wait), "not_downloaded" / "partial" (the manifest isn't here whole yet),
 *  "other_profile" (`profileId` given and the folder has another one), else what manifestAccess
 *  says. Never throws. */
export async function folderState(dir: string, o: IoOptions & { profileId?: string } = {}): Promise<{ state: FolderState; manifest?: Manifest; why?: string }> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  try {
    const st = await timed(f.stat(dir), ms);
    if (!st.isDirectory()) return { state: "error", why: "ENOTDIR" };
  } catch (e: any) {
    if (codeOf(e) === TIMEOUT) return { state: "offline", why: "timeout" };
    if (codeOf(e) !== "ENOENT") return { state: "offline", why: codeOf(e) || "EIO" };
    try { await timed(f.stat(path.dirname(dir)), ms); return { state: "no_folder" }; }
    catch (e2: any) { return { state: "offline", why: codeOf(e2) || "ENOENT" }; }
  }
  const r = await readManifest(dir, o);
  if (r.state === "missing") return { state: "manifest_missing" };
  if (r.state === "not_downloaded") return { state: "not_downloaded", why: r.why };
  if (r.state === "partial") return { state: "partial", why: r.why };
  if (r.state !== "ok") return { state: "error", why: "code" in r ? r.code : r.why };
  if (o.profileId && r.manifest.profile_id !== o.profileId) return { state: "other_profile", manifest: r.manifest };
  return { state: manifestAccess(r.manifest), manifest: r.manifest };
}

export interface FolderScan {
  /** the documents present under their own names */
  docs: { doc: string; file: string; size: number; mtimeMs: number }[];
  /** a document under another name (a cloud client's conflicted copy, whatever it called it) */
  copies: { doc: string; file: string; env: Envelope }[];
  /** a document's own name in other letter case, with no file at the exact name next to it (a
   *  client or a file system renamed it by case only): fixCase puts the name back */
  variants: { doc: string; file: string }[];
  /** a manifest under another name */
  manifests: { file: string; manifest: Manifest }[];
  /** iCloud stubs: the file is in the cloud only (target: its real name) */
  stubs: { file: string; target: string }[];
  /** our temp files (a write that was cut off) */
  temps: { file: string; mtimeMs: number }[];
  /** files read but not recognised; left alone */
  unknown: string[];
  /** files that couldn't be read whole now (try again later) */
  unreadable: { file: string; state: string }[];
}
const SCAN_DIRS = ["", "shared", "shared/playlists", "machines"];
const KNOWN_NAMES = new Set([MANIFEST_FILE, README_FILE]);
const SKIP_NAMES = /^(\.ds_store|desktop\.ini|thumbs\.db|icon\r?|\.dropbox.*|\.tmp\.drive.*)$/i;

/** List the sync folder: the documents, the copies of a document under other names (found by
 *  reading every file whose name isn't a document's), stubs and leftovers. Folders that don't
 *  exist are skipped. Never throws (a folder that can't be listed counts as empty). */
export async function listFolder(dir: string, o: IoOptions = {}): Promise<FolderScan> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const out: FolderScan = { docs: [], copies: [], variants: [], manifests: [], stubs: [], temps: [], unknown: [], unreadable: [] };
  for (const sub of SCAN_DIRS) {
    let ents: SyncDirent[];
    try { ents = await timed(f.readdir(sub ? abs(dir, sub) : dir), ms); } catch { continue; }
    const names = new Set(ents.map((e) => e.name));
    for (const e of ents.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (!e.isFile()) continue;
      const rel = sub ? sub + "/" + e.name : e.name;
      if (!sub && KNOWN_NAMES.has(e.name)) continue;
      if (TEMP_RE.test(e.name)) {
        let mt = 0;
        try { mt = (await timed(f.stat(abs(dir, rel)), ms)).mtimeMs; } catch {}
        out.temps.push({ file: rel, mtimeMs: mt }); continue;
      }
      const target = icloudTarget(e.name);
      if (target) { out.stubs.push({ file: rel, target: sub ? sub + "/" + target : target }); continue; }
      if (SKIP_NAMES.test(e.name)) continue;
      const doc = docOfFile(rel);
      if (doc) {
        try { const st = await timed(f.stat(abs(dir, rel)), ms); out.docs.push({ doc, file: rel, size: st.size, mtimeMs: st.mtimeMs }); }
        catch { out.unreadable.push({ file: rel, state: "stat" }); }
        continue;
      }
      // the name of a document in other letter case ("Settings.json"): the document itself, when
      // nothing has the exact name (else a copy, read below: a file system that tells case apart)
      const lower = docOfFile(sub ? sub + "/" + e.name.toLowerCase() : e.name.toLowerCase());
      if (lower && !names.has(path.posix.basename(docFile(lower)))) { out.variants.push({ doc: lower, file: rel }); continue; }
      // any other .json name: read it, a copy is recognised by what it says it is (every client
      // keeps the extension: "settings (1).json", "settings 2.json", "… (conflicted copy …).json")
      if (!/\.json$/i.test(e.name)) { out.unknown.push(rel); continue; }
      const r = await readRel(dir, rel, o);
      if (!("text" in r)) { out.unreadable.push({ file: rel, state: r.state }); continue; }
      const pe = parseEnvelope(r.text);
      if (pe.ok) { out.copies.push({ doc: pe.env.doc, file: rel, env: pe.env }); continue; }
      if (pe.state === "partial") {
        // half a file or a manifest
        const pm = parseManifest(r.text);
        if (pm.ok) out.manifests.push({ file: rel, manifest: pm.manifest });
        else out.unreadable.push({ file: rel, state: "partial" });
        continue;
      }
      const pm = parseManifest(r.text);
      if (pm.ok) out.manifests.push({ file: rel, manifest: pm.manifest });
      else out.unknown.push(rel);
    }
  }
  // a file at a document's name that holds another document is a copy of that one
  for (const d of [...out.docs]) {
    const r = await readDoc(dir, d.doc, o);
    if (r.state === "foreign" && r.doc) {
      const again = await readRel(dir, d.file, o);
      const pe = "text" in again ? parseEnvelope(again.text) : null;
      if (pe && pe.ok) { out.docs = out.docs.filter((x) => x !== d); out.copies.push({ doc: pe.env.doc, file: d.file, env: pe.env }); }
    }
  }
  return out;
}

/** Put a document renamed by letter case only back under its own name (listFolder's variants):
 *  renamed straight, and when the file system kept the old spelling, through a passing name
 *  ("settings.case-<hex>.json": a copy, if it is cut off there). Returns false when the exact name
 *  is taken meanwhile (the variant is then a copy, merged as one). */
export async function fixCase(dir: string, rel: string, doc: string, o: IoOptions = {}): Promise<boolean> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const want = docFile(doc), from = abs(dir, rel), to = abs(dir, want);
  const parent = path.dirname(to), base = path.posix.basename(want);
  const exact = async () => (await timed(f.readdir(parent), ms)).some((e) => e.name === base);
  if (rel === want) return true;
  if (await exact()) return false;
  await timed(f.rename(from, to), ms);
  if (await exact()) return true;
  const mid = abs(dir, `${doc}.case-${crypto.randomBytes(4).toString("hex")}.json`);
  await timed(f.rename(abs(dir, rel), mid), ms);
  await timed(f.rename(mid, to), ms);
  return exact();
}

/** Take a file out of the sync folder into a local folder (a conflict copy that was merged:
 *  <data dir>/sync-conflicts/): written there and read back first, then deleted from the sync
 *  folder. Returns the new path. The local copy's name gets the time in front, so nothing in
 *  `toDir` is ever replaced. */
export async function moveOut(dir: string, rel: string, toDir: string, o: IoOptions & { localFs?: SyncFs; now?: Date } = {}): Promise<string> {
  const f = o.fs || nodeSyncFs, lf = o.localFs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const r = await readRel(dir, rel, o);
  if (!("text" in r)) throw Object.assign(new Error("the file can't be read now"), { code: "sync_move_out_" + r.state });
  const stamp = (o.now || new Date()).toISOString().replace(/[:.]/g, "-");
  const name = `${stamp} ${rel.replace(/\//g, "_")}`;
  await lf.mkdir(toDir);
  const to = path.join(toDir, name);
  await lf.writeFile(to, r.text);
  const back = (await lf.readFile(to)).toString("utf8");
  if (back !== r.text) throw Object.assign(new Error("the local copy didn't read back the same"), { code: "sync_write_check" });
  await timed(f.unlink(abs(dir, rel)), ms);
  return to;
}

/** Remove our temp files older than `olderThanMs` (a write cut off by a crash or a quit). */
export async function cleanTemps(dir: string, o: IoOptions & { olderThanMs?: number; now?: number } = {}): Promise<number> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT;
  const scan = await listFolder(dir, o);
  const now = o.now ?? Date.now(), age = o.olderThanMs ?? 15 * 60 * 1000;
  let n = 0;
  for (const t of scan.temps) {
    if (now - t.mtimeMs < age) continue;
    try { await timed(f.unlink(abs(dir, t.file)), ms); n++; } catch {}
  }
  return n;
}

// ---------------- any file: here, or only in the cloud? ----------------

export type Availability = "local" | "online_only" | "missing" | "unknown";
/** a file smaller than this can sit in the file system's own records (NTFS, Btrfs, ext4 inline
 *  data: no blocks of its own), so the blocks test says nothing about it */
export const MIN_PLACEHOLDER_BYTES = 4096;
/** Whether a file is on this disk, without reading it (reading an online-only file downloads it):
 *  - "online_only": an iCloud ".name.icloud" stub stands in for it (macOS), a Nextcloud /
 *    ownCloud ".nextcloud" / ".owncloud" placeholder does, or it has a size but no blocks on
 *    disk (a File Provider "dataless" file on macOS: Google Drive, Dropbox, OneDrive, iCloud;
 *    a Files On-Demand placeholder on Windows): a heuristic, from stat only;
 *  - "local": a file with its data here;
 *  - "missing": neither the file nor a placeholder;
 *  - "unknown": the file system didn't say (no block count, a timeout, an error, not a file).
 *  Only stat calls, time-limited; `platform` says which stubs to look for. */
export async function fileAvailability(p: string, o: IoOptions & { platform?: string } = {}): Promise<Availability> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMEOUT, platform = o.platform || process.platform;
  const P = platform === "win32" ? path.win32 : path.posix;
  const exists = async (x: string) => { try { await timed(f.stat(x), ms); return true; } catch { return false; } };
  let st: SyncStat;
  try { st = await timed(f.stat(p), ms); }
  catch (e: any) {
    if (codeOf(e) !== "ENOENT" && codeOf(e) !== "ENOTDIR") return "unknown";
    if (platform === "darwin" && await exists(P.join(P.dirname(p), icloudStub(P.basename(p))))) return "online_only";
    for (const sfx of [".nextcloud", ".owncloud"]) if (await exists(p + sfx)) return "online_only";
    return "missing";
  }
  if (!st.isFile()) return "unknown";
  if (st.size === 0) return "local";
  if (typeof st.blocks !== "number" || !Number.isFinite(st.blocks)) return "unknown";
  if (st.blocks === 0 && st.size >= MIN_PLACEHOLDER_BYTES) return "online_only";
  return "local";
}
