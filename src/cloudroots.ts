/** Where this computer keeps its cloud drives (Google Drive, Dropbox, iCloud Drive, OneDrive …):
 *  the folders a cloud client syncs, offered when the user sets up sync ("DJ HQ Sync" goes in
 *  one of them) and used to recognise a music folder that lives in one (its place relative to
 *  the cloud folder is the same on every computer: proposeRootPath).
 *
 *  Detection is a table of places per OS (RULES), read through an injected file system and
 *  environment, so every OS's rules run in tests on any OS. It is a suggestion only: the user can
 *  always pick a folder by hand (on Linux that is the main way). Nothing here writes anything.
 *
 *  checkSyncFolder() says whether a folder may hold the sync documents. */
import * as path from "path";
import { nodeSyncFs, SyncFs } from "./syncdir";
import { relKeyOk } from "./doccheck";

export type Provider = "gdrive" | "gdrive-shared" | "dropbox" | "onedrive" | "icloud" | "box" | "nextcloud" | "insync" | "other";
/** A cloud folder found on this computer. `rel` paths (CloudRef) are relative to `path`. */
export interface CloudRoot {
  provider: Provider;
  /** for people: "Google Drive – My Drive (me@example.com)"; brand names, not translated */
  label: string;
  path: string;
  /** the account, when the folder's name says it */
  account?: string;
}
/** A folder's place in a cloud drive, the same on every computer that syncs that drive:
 *  the provider and the path below its cloud folder ("/"-separated, NFC; "" = the folder itself). */
export interface CloudRef { provider: Provider; rel: string; }

export interface DetectOptions {
  platform?: string;
  home?: string;
  env?: Record<string, string | undefined>;
  fs?: SyncFs;
  /** a packaged app never reads DJHQ_CLOUD_ROOTS; only an explicit false (tests, development) does */
  packaged?: boolean;
  /** per file system call (a disconnected network drive can hang) */
  timeoutMs?: number;
}

const pathOf = (platform: string) => platform === "win32" ? path.win32 : path.posix;
/** file names compare without case on Windows and (by default) macOS */
const caseless = (platform: string) => platform === "win32" || platform === "darwin";

// ---------------- the table ----------------

/** Google Drive's two kinds of top folders, in the languages Google names them in */
const MY_DRIVE = ["My Drive", "Mój dysk", "Meine Ablage", "Mon Drive", "Mi unidad", "Il mio Drive", "Meu Drive", "Mijn Drive",
  "Min disk", "Mitt Drive", "Oma Drive", "Můj disk", "Saját meghajtó", "Мой диск", "Мій диск", "Drive'ım", "マイドライブ", "내 드라이브", "我的雲端硬碟", "我的云端硬盘"];
const SHARED_DRIVES = ["Shared drives", "Dyski współdzielone", "Geteilte Ablagen", "Drives partagés", "Unidades compartidas", "Drive condivisi",
  "Drives compartilhados", "Gedeelde drives", "Delade enheter", "Sdílené disky", "Общие диски", "Спільні диски", "共有ドライブ", "공유 드라이브"];
const fold = (s: string) => s.normalize("NFC").toLowerCase();
const isMyDrive = (n: string) => MY_DRIVE.some((x) => fold(x) === fold(n));
const isSharedDrives = (n: string) => SHARED_DRIVES.some((x) => fold(x) === fold(n));

/** The folders in macOS's ~/Library/CloudStorage (File Provider clients), by name. */
const CLOUD_STORAGE: { re: RegExp; provider: Provider; name: string; take: "self" | "gdrive" }[] = [
  { re: /^GoogleDrive-(.+)$/, provider: "gdrive", name: "Google Drive", take: "gdrive" },
  { re: /^Dropbox(?:[- ]\(?(.+?)\)?)?$/, provider: "dropbox", name: "Dropbox", take: "self" },
  { re: /^OneDrive(?:-(.+))?$/, provider: "onedrive", name: "OneDrive", take: "self" },
  { re: /^iCloud ?Drive(?:-(.+))?$/i, provider: "icloud", name: "iCloud Drive", take: "self" },
  { re: /^Box(?:-(.+))?$/, provider: "box", name: "Box", take: "self" },
];

type Where =
  /** a folder under the home folder */
  | { home: string[] }
  /** a folder an environment variable names (+ segments) */
  | { env: string; sub?: string[] }
  /** every drive letter's root, D: to Z: (Windows) */
  | { drives: true }
  /** an absolute folder */
  | { abs: string };
type Take =
  /** the folder itself */
  | "self"
  /** macOS ~/Library/CloudStorage: each folder in it, by CLOUD_STORAGE */
  | "cloudstorage"
  /** a Google Drive account folder: My Drive, Shared drives (and any other folder in it) */
  | "gdrive"
  /** the roots of drives (or volumes) that are Google Drive's: a My Drive / Shared drives inside */
  | "gdrive_volumes"
  /** a "Google Drive" folder: Google Drive for desktop streaming into a folder (My Drive / Shared
   *  drives inside: those), else Backup and Sync's folder (it is My Drive itself) */
  | "gdrive_folder"
  /** Dropbox's info.json: the folders it names (personal, business) */
  | "dropbox_info"
  /** ~/Insync: <account>/<cloud folder> */
  | "insync";
export interface Rule { os: string[]; where: Where; take: Take; provider?: Provider; label?: string; }

/** Where each OS keeps them. Order matters only for the labels of duplicates (first wins). */
export const RULES: Rule[] = [
  // macOS 12.3+: the File Provider clients (Google Drive for desktop, Dropbox, OneDrive, Box …)
  { os: ["darwin"], where: { home: ["Library", "CloudStorage"] }, take: "cloudstorage" },
  { os: ["darwin"], where: { home: ["Library", "Mobile Documents", "com~apple~CloudDocs"] }, take: "self", provider: "icloud", label: "iCloud Drive" },
  // Dropbox says where its folders are (any OS); the older default places too
  { os: ["darwin", "linux"], where: { home: [".dropbox", "info.json"] }, take: "dropbox_info" },
  { os: ["win32"], where: { env: "APPDATA", sub: ["Dropbox", "info.json"] }, take: "dropbox_info" },
  { os: ["win32"], where: { env: "LOCALAPPDATA", sub: ["Dropbox", "info.json"] }, take: "dropbox_info" },
  { os: ["darwin", "win32", "linux"], where: { home: ["Dropbox"] }, take: "self", provider: "dropbox", label: "Dropbox" },
  // Google Drive: older macOS clients (a volume, or Backup and Sync's folder that is My Drive)
  { os: ["darwin"], where: { abs: "/Volumes" }, take: "gdrive_volumes" },
  { os: ["darwin"], where: { home: ["Google Drive"] }, take: "gdrive_folder", provider: "gdrive", label: "Google Drive" },
  // Windows: OneDrive's variables, iCloud for Windows, Google Drive's drive letter (G: by default) or mirror folder
  { os: ["win32"], where: { env: "OneDriveConsumer" }, take: "self", provider: "onedrive", label: "OneDrive" },
  { os: ["win32"], where: { env: "OneDriveCommercial" }, take: "self", provider: "onedrive", label: "OneDrive (work or school)" },
  { os: ["win32"], where: { env: "OneDrive" }, take: "self", provider: "onedrive", label: "OneDrive" },
  { os: ["win32"], where: { home: ["iCloudDrive"] }, take: "self", provider: "icloud", label: "iCloud Drive" },
  { os: ["win32"], where: { drives: true }, take: "gdrive_volumes" },
  { os: ["win32"], where: { home: ["My Drive"] }, take: "self", provider: "gdrive", label: "Google Drive – My Drive" },
  { os: ["win32"], where: { home: ["Google Drive"] }, take: "gdrive_folder", provider: "gdrive", label: "Google Drive" },
  // Linux: the common clients' default folders (rclone and other mounts: picked by hand)
  { os: ["linux"], where: { home: ["Insync"] }, take: "insync" },
  { os: ["linux"], where: { home: ["OneDrive"] }, take: "self", provider: "onedrive", label: "OneDrive" },
  { os: ["linux"], where: { home: ["Nextcloud"] }, take: "self", provider: "nextcloud", label: "Nextcloud" },
  { os: ["linux"], where: { home: ["Google Drive"] }, take: "self", provider: "gdrive", label: "Google Drive" },
];

// ---------------- detection ----------------

function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  p.catch(() => {});
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "sync_timeout" })), ms); })])
    .finally(() => clearTimeout(t));
}

/** Drive letters whose stat didn't answer in time (a network drive that is gone, a sleeping
 *  disk): skipped for HUNG_TTL_MS. Every call that hangs holds one of libuv's few threads until
 *  the system gives up, and with those taken every file operation of the app waits. */
const HUNG_DRIVES = new Map<string, number>();
const HUNG_TTL_MS = 30 * 60000;
/** a scan looks at one letter at a time and stops after this many hang (the rest: next scan) */
const HUNG_PER_SCAN = 2;
/** forget the letters that hung (tests) */
export function forgetHungDrives(): void { HUNG_DRIVES.clear(); }
/** The drive letters that are folders, one at a time; one that doesn't answer in `ms` is
 *  remembered and skipped from then on (HUNG_TTL_MS). */
async function liveDrives(letters: string[], f: SyncFs, ms: number, now = Date.now()): Promise<string[]> {
  const out: string[] = [];
  let hung = 0;
  for (const p of letters) {
    const at = HUNG_DRIVES.get(p.toUpperCase());
    if (at !== undefined && now - at < HUNG_TTL_MS) continue;
    try { if ((await timed(f.stat(p), ms)).isDirectory()) out.push(p); HUNG_DRIVES.delete(p.toUpperCase()); }
    catch (e: any) {
      if (e?.code !== "sync_timeout") continue;
      HUNG_DRIVES.set(p.toUpperCase(), now);
      if (++hung >= HUNG_PER_SCAN) break;
    }
  }
  return out;
}

/** The cloud folders of this computer (or of the one `o` describes), each once. With
 *  `packaged: false` and DJHQ_CLOUD_ROOTS in `env` (a JSON list of {provider, path, label?}),
 *  that list instead: for tests and development, never in a packaged app. Never throws. */
export async function candidates(o: DetectOptions = {}): Promise<CloudRoot[]> {
  const platform = o.platform || process.platform, P = pathOf(platform);
  const env = o.env || process.env, home = o.home ?? (env.HOME || env.USERPROFILE || "");
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? 3000;
  if (o.packaged === false && env.DJHQ_CLOUD_ROOTS) return fakeRoots(env.DJHQ_CLOUD_ROOTS, P);

  const isDir = async (p: string) => { try { return (await timed(f.stat(p), ms)).isDirectory(); } catch { return false; } };
  const dirs = async (p: string) => {
    try { return (await timed(f.readdir(p), ms)).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort(); }
    catch { return [] as string[]; }
  };
  const out: CloudRoot[] = [];
  const add = async (c: CloudRoot) => { if (c.path && P.isAbsolute(c.path) && await isDir(c.path)) out.push(c); };
  /** a Google Drive account folder (or volume): My Drive, Shared drives, the rest as they are */
  const gdrive = async (dir: string, account?: string) => {
    const acct = account ? ` (${account})` : "";
    for (const n of await dirs(dir)) {
      if (isMyDrive(n)) await add({ provider: "gdrive", label: `Google Drive – ${n}${acct}`, path: P.join(dir, n), ...(account ? { account } : {}) });
      else if (isSharedDrives(n)) await add({ provider: "gdrive-shared", label: `Google Drive – ${n}${acct}`, path: P.join(dir, n), ...(account ? { account } : {}) });
      else await add({ provider: "gdrive", label: `Google Drive – ${n}${acct}`, path: P.join(dir, n), ...(account ? { account } : {}) });
    }
  };
  for (const r of RULES) {
    if (!r.os.includes(platform)) continue;
    try {
      const places: string[] = [];
      const w = r.where;
      if ("home" in w) { if (home) places.push(P.join(home, ...w.home)); }
      else if ("env" in w) { const v = env[w.env]; if (v && P.isAbsolute(v)) places.push(P.join(v, ...(w.sub || []))); }
      else if ("drives" in w) { for (let c = 68; c <= 90; c++) places.push(String.fromCharCode(c) + ":\\"); }
      else places.push(w.abs);
      for (const at of places) {
        if (r.take === "self") await add({ provider: r.provider || "other", label: r.label || P.basename(at), path: at });
        else if (r.take === "cloudstorage") {
          for (const n of await dirs(at)) {
            const hit = CLOUD_STORAGE.find((x) => x.re.test(n));
            const account = hit ? (hit.re.exec(n)![1] || undefined) : undefined;
            if (hit?.take === "gdrive") await gdrive(P.join(at, n), account);
            else if (hit) await add({ provider: hit.provider, label: hit.name + (account ? ` (${account})` : ""), path: P.join(at, n), ...(account ? { account } : {}) });
            else await add({ provider: "other", label: n, path: P.join(at, n) });
          }
        } else if (r.take === "gdrive") await gdrive(at);
        else if (r.take === "gdrive_folder") {
          const names = await dirs(at);
          if (names.some((n) => isMyDrive(n) || isSharedDrives(n))) {
            for (const n of names) {
              if (isMyDrive(n)) await add({ provider: "gdrive", label: `Google Drive – ${n}`, path: P.join(at, n) });
              else if (isSharedDrives(n)) await add({ provider: "gdrive-shared", label: `Google Drive – ${n}`, path: P.join(at, n) });
            }
          } else await add({ provider: "gdrive", label: r.label || "Google Drive", path: at });
        }
        else if (r.take === "gdrive_volumes") {
          const list = "drives" in w ? await liveDrives(places, f, ms)
                                     : (await dirs(at)).filter((n) => /^GoogleDrive/i.test(n)).map((n) => P.join(at, n));
          for (const v of list) {
            const names = await dirs(v);
            if (names.some((n) => isMyDrive(n) || isSharedDrives(n))) await gdrive(v);
          }
          if ("drives" in w) break;   // every drive letter was looked at once
        } else if (r.take === "dropbox_info") {
          let info: any;
          try { info = JSON.parse((await timed(f.readFile(at), ms)).toString("utf8")); } catch { continue; }
          for (const [kind, v] of Object.entries(info && typeof info === "object" ? info : {})) {
            const p = (v as any)?.path;
            if (typeof p === "string") await add({ provider: "dropbox", label: kind === "business" ? "Dropbox (business)" : "Dropbox", path: P.normalize(p) });
          }
        } else if (r.take === "insync") {
          for (const acct of await dirs(at)) for (const n of await dirs(P.join(at, acct))) {
            const provider: Provider = /onedrive/i.test(n) ? "onedrive" : /dropbox/i.test(n) ? "dropbox"
              : isSharedDrives(n) ? "gdrive-shared" : "gdrive";
            await add({ provider, label: `Insync – ${n} (${acct})`, path: P.join(at, acct, n), account: acct });
          }
        }
      }
    } catch { /* a rule that can't be read finds nothing */ }
  }
  return dedupe(out, platform);
}

function fakeRoots(json: string, P: typeof path.posix): CloudRoot[] {
  try {
    const list = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list.filter((x) => x && typeof x.path === "string" && P.isAbsolute(x.path)).map((x) => ({
      provider: (typeof x.provider === "string" ? x.provider : "other") as Provider,
      label: typeof x.label === "string" ? x.label : P.basename(x.path), path: x.path,
      ...(typeof x.account === "string" ? { account: x.account } : {}),
    }));
  } catch { return []; }
}

const cmpKey = (p: string, platform: string) => {
  const P = pathOf(platform);
  let s = P.resolve(p).normalize("NFC");
  if (s.length > P.parse(s).root.length) s = s.replace(/[\\/]+$/, "");
  return caseless(platform) ? s.toLowerCase() : s;
};
function dedupe(list: CloudRoot[], platform: string): CloudRoot[] {
  const seen = new Set<string>(), out: CloudRoot[] = [];
  for (const c of list) { const k = cmpKey(c.path, platform); if (!seen.has(k)) { seen.add(k); out.push(c); } }
  return out;
}

// ---------------- places relative to cloud folders ----------------

/** `inner` is `outer` or inside it (Unicode composition and, on Windows / macOS, case ignored) */
export function within(inner: string, outer: string, platform: string = process.platform): boolean {
  const P = pathOf(platform);
  const a = cmpKey(inner, platform), b = cmpKey(outer, platform);
  if (a === b) return true;
  const rel = P.relative(b, a);
  return !!rel && rel !== ".." && !rel.startsWith(".." + P.sep) && !P.isAbsolute(rel);   // (a name may start with "..")
}

/** The cloud folder a path is in (the deepest one), else null. */
export function cloudOf(p: string, roots: CloudRoot[], platform: string = process.platform): CloudRoot | null {
  let best: CloudRoot | null = null;
  for (const c of roots) if (within(p, c.path, platform) && (!best || cmpKey(c.path, platform).length > cmpKey(best.path, platform).length)) best = c;
  return best;
}
/** A folder's CloudRef (see there), else null (not in a cloud folder). */
export function cloudRef(p: string, roots: CloudRoot[], platform: string = process.platform): CloudRef | null {
  const c = cloudOf(p, roots, platform);
  if (!c) return null;
  const P = pathOf(platform);
  const rel = P.relative(P.resolve(c.path), P.resolve(p)).split(P.sep).filter(Boolean).join("/").normalize("NFC");
  return { provider: c.provider, rel };
}
/** The cloud folder that holds DJ HQ's own data folder, else null: the database must stay on
 *  a local disk (a cloud client can break the database and its journal), so the UI warns. */
export const dataDirInCloud = (dataDir: string, roots: CloudRoot[], platform: string = process.platform) => cloudOf(dataDir, roots, platform);

/** Where another computer's cloud folder (`ref`: its provider and the path below its cloud
 *  folder) is on this computer: the folders that exist at that place under this computer's
 *  cloud folders of the same provider (a music folder in Google Drive is
 *  ~/Library/CloudStorage/GoogleDrive-…/My Drive/Music on a Mac, G:\My Drive\Music on Windows).
 *  The first is the proposal; more than one (two accounts) is for the user to choose. A `rel`
 *  that climbs out of the cloud folder finds nothing. */
export async function proposeRootPath(ref: CloudRef, roots: CloudRoot[], o: { fs?: SyncFs; platform?: string; timeoutMs?: number } = {}): Promise<CloudRoot[]> {
  const platform = o.platform || process.platform, P = pathOf(platform), f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? 3000;
  if (!ref || typeof ref.rel !== "string" || (ref.rel !== "" && !relKeyOk(ref.rel)) || /\\/.test(ref.rel)) return [];
  const out: CloudRoot[] = [];
  for (const c of roots) {
    if (c.provider !== ref.provider) continue;
    const at = ref.rel ? P.join(c.path, ...ref.rel.split("/")) : c.path;
    try { if ((await timed(f.stat(at), ms)).isDirectory()) out.push({ ...c, path: at }); } catch { /* not here */ }
  }
  return out;
}

// ---------------- the sync folder ----------------

export type SyncFolderCheck = { ok: true; warnings: string[]; cloud: CloudRoot | null } | { ok: false; code: string };
/** May `dir` (the folder that holds the sync documents, "…/DJ HQ Sync") be used? Refused:
 *  not an absolute path (sync_folder_none), a disk's root (sync_folder_root), DJ HQ's data
 *  folder, in it or holding it (sync_folder_data_dir), in a collection folder or holding one
 *  (sync_folder_in_collection: a music folder may be in a cloud drive, but not with the sync
 *  documents inside it or around it), a GNOME online-accounts mount (sync_folder_gvfs: its file
 *  names aren't the files' names). Warnings: not_cloud (not in a known cloud folder: fine for
 *  a folder picked by hand), data_dir_in_cloud. Paths only; whether it exists is syncdir's. */
export function checkSyncFolder(dir: string, o: { dataDir: string; roots: string[]; cloud?: CloudRoot[]; platform?: string }): SyncFolderCheck {
  const platform = o.platform || process.platform, P = pathOf(platform);
  if (typeof dir !== "string" || !dir.trim() || !P.isAbsolute(dir)) return { ok: false, code: "sync_folder_none" };
  const d = P.resolve(dir);
  if (P.parse(d).root === d || P.parse(d).root === d + P.sep) return { ok: false, code: "sync_folder_root" };
  if (/\/gvfs\/google-drive:|\/\.gvfs\//.test(d.replace(/\\/g, "/"))) return { ok: false, code: "sync_folder_gvfs" };
  if (o.dataDir && (within(d, o.dataDir, platform) || within(o.dataDir, d, platform))) return { ok: false, code: "sync_folder_data_dir" };
  for (const r of o.roots || []) if (r && (within(d, r, platform) || within(r, d, platform))) return { ok: false, code: "sync_folder_in_collection" };
  const warnings: string[] = [];
  const cloud = cloudOf(d, o.cloud || [], platform);
  if (!cloud) warnings.push("not_cloud");
  if (o.dataDir && dataDirInCloud(o.dataDir, o.cloud || [], platform)) warnings.push("data_dir_in_cloud");
  return { ok: true, warnings, cloud };
}
