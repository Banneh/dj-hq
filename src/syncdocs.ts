/** The sync codec: this computer's state as sync documents and back. Pure where it can be: the
 *  state and the preferences come in as objects, file listings and file facts through
 *  callbacks, so every OS's paths run in tests on any OS. No I/O of the sync folder (syncdir.ts),
 *  no orchestration (sync.ts, later).
 *
 *  The documents (syncdir.DOC):
 *    shared/settings       portable settings, the player model, the shared preferences (keys with
 *                          the platform's primary modifier written "Mod")
 *    shared/collection     the music folders by uid (labels only: paths are per computer), the
 *                          playlist index {uid: {pos}}, the default move target as a path key
 *    shared/tracks         the marks per SoundCloud track id: pin, rejected files, "this is it",
 *                          status override, names, "not available", "Free DL doesn't work",
 *                          Bandcamp, the release card
 *    shared/files          the marks per file, by path key: SoundCloud track found, "not on
 *                          SoundCloud", names, cues, the grid set by hand, and a hint (size,
 *                          length) that tells a file from others of the same name
 *    shared/playlists/<uid>  one playlist: link, snapshot (with when it was read), seen mark,
 *                          its own move target
 *    machines/<id>         one computer (written only by it): name, OS, version, last seen, where
 *                          it keeps each music folder (and the folder's place in its cloud drive)
 *    shared/moves          the moves journal: music files renamed, moved or converted in a cloud
 *                          folder, so the other computers' records follow (one record per entry)
 *  A file is named by a path key "@<root uid>/<rel>" ("/", NFC); this computer finds it by the
 *  folder map and the resolver ladder (resolveKeys), remembering what it found (Aliases).
 *
 *  Per computer, never in the documents: paths, the downloads folder, rekordbox and "Do
 *  everything" setup, history and Undo, caches, which playlist is open, when a file first turned
 *  up (acquired: each computer sees its own files arrive), the inbox's hidden files.
 *
 *  One sync of one document (see reconcileDoc):
 *    encodeAll → flatDoc → mergeDoc (syncmerge.merge3 with this codec's rules) → applyDoc of the
 *    changes → nextCarry. Records this computer can't use (a file it hasn't got, a folder it
 *    doesn't map, a shortcut its keyboard can't press, a value of a newer DJ HQ) pass through
 *    untouched and are tried again next time ("carry"), so a computer never deletes or overwrites
 *    what it can't see. */
import * as path from "path";
import * as core from "./core";
import * as crypto from "crypto";
import type { AppState, Library } from "./core";
import { stateOut, trackOut, trackIn, foundOut, foundIn, scNumber, syncsLibrary } from "./trackid";
import { isObj, isStr, isNum, relKeyOk, TID, checkEdit, checkFound, checkPlaylist, scLinkOk, scLinkOut, scrubSecrets, isPrivateLink } from "./doccheck";
export { scrubSecrets, isPrivateLink } from "./doccheck";
import { canonical, flatten, unflatten, merge3, sigOf, ABSENT, keyOf, pathOf } from "./syncmerge";
import type { Conflict, Flat, FlatKey, MergeResult, Resolution } from "./syncmerge";
import { DOC, playlistDoc, docKind } from "./syncdir";
import type { DocKind } from "./syncdir";
import { cloudRef, proposeRootPath } from "./cloudroots";
import { templateProblem, TEMPLATES_MAX } from "./cuesuggest";
import type { CloudRoot, CloudRef } from "./cloudroots";
import { isUid, isMachineId } from "./uid";
import type { SyncFs } from "./syncdir";
import { KEYS_FORMAT, KEYS_FORMAT_FIELD, migrateKeys, neutralCombo } from "./shortcuts";

// ---------------- paths and path keys ----------------

/** A music folder of this computer as the codec sees it. */
export interface LocalRoot { uid: string; path: string; subfolders?: boolean; }
const pathFor = (platform?: string) => (platform || process.platform) === "win32" ? path.win32 : path.posix;
const caseless = (platform?: string) => { const p = platform || process.platform; return p === "win32" || p === "darwin"; };
/** a path as compared: resolved, NFC, without case where the file system ignores it */
function cmpPath(p: string, platform?: string): string {
  const P = pathFor(platform);
  let s = P.resolve(p).normalize("NFC");
  if (s.length > P.parse(s).root.length) s = s.replace(/[\\/]+$/, "");
  return caseless(platform) ? s.toLowerCase() : s;
}
/** The roots of a state, as LocalRoots (those with a uid). */
export const localRoots = (st: AppState): LocalRoot[] =>
  (st.collection?.roots || []).filter((r) => isUid(r.uid) && isStr(r.path) && r.path)
    .map((r) => ({ uid: r.uid!, path: r.path, ...(r.subfolders ? { subfolders: true } : {}) }));

/** "@<root uid>/<rel>" (a file or folder under a root) or "@<root uid>" (the root itself):
 *  {uid, rel}, else null. rel: "/"-separated, NFC, never absolute, never "..", ".", "" or "\". */
export function parsePathKey(k: unknown): { uid: string; rel: string } | null {
  if (typeof k !== "string" || k.length > 4200) return null;
  const m = /^@([0-9a-f]{16})(?:\/(.+))?$/.exec(k);
  if (!m) return null;
  const rel = m[2] || "";
  if (rel && (!relKeyOk(rel) || rel.includes("\\") || rel !== rel.normalize("NFC") || rel.split("/").some((s) => s === "" || s === "."))) return null;
  return { uid: m[1], rel };
}
/** a path key of a file (with a rel) */
export const fileKeyOk = (k: unknown) => !!parsePathKey(k)?.rel;
/** a path key of a folder or file */
export const pathKeyOk = (k: unknown) => !!parsePathKey(k);

/** `abs` relative to `root` ("/"-separated, NFC; "" for the root itself), else null */
function relUnder(abs: string, root: string, platform?: string): string | null {
  const P = pathFor(platform);
  const a = P.resolve(abs).normalize("NFC"), r0 = P.resolve(root).normalize("NFC");
  const r = r0.length > P.parse(r0).root.length ? r0.replace(/[\\/]+$/, "") : r0;
  const fold = (s: string) => caseless(platform) ? s.toLowerCase() : s;
  if (fold(a) === fold(r)) return "";
  const pre = r.endsWith(P.sep) ? r : r + P.sep;
  if (!fold(a).startsWith(fold(pre))) return null;
  return a.slice(pre.length).split(P.sep).filter(Boolean).join("/");
}
/** The path key of a local path: under the deepest root that holds it, else null (outside the
 *  collection, or a name a key can't carry). */
export function pathKey(abs: string, roots: LocalRoot[], platform?: string): string | null {
  let best: LocalRoot | null = null, rel: string | null = null;
  for (const r of roots) {
    const x = relUnder(abs, r.path, platform);
    if (x !== null && (!best || cmpPath(r.path, platform).length > cmpPath(best.path, platform).length)) { best = r; rel = x; }
  }
  if (!best || rel === null) return null;
  const k = "@" + best.uid + (rel ? "/" + rel : "");
  return parsePathKey(k) ? k : null;
}
/** a name Windows can't give a file: a reserved character, a trailing dot or space (Windows drops
 *  them: the path would name another file), a device name (CON, NUL, COM1 …, with an extension too) */
const WIN_BAD_NAME = /[<>:"|?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\.[^.]*)?$/i;
/** The local path a key names literally (its root's path + rel), else null (root not mapped, or on
 *  Windows a name no file there can have: a Mac's "Track: Remix.wav" would name a stream of "Track"). */
export function keyPath(key: string, roots: LocalRoot[], platform?: string): string | null {
  const k = parsePathKey(key);
  const r = k && roots.find((x) => x.uid === k.uid);
  if (!k || !r) return null;
  if (!k.rel) return r.path;
  const segs = k.rel.split("/");
  if ((platform || process.platform) === "win32" && segs.some((x) => WIN_BAD_NAME.test(x))) return null;
  return pathFor(platform).join(r.path, ...segs);
}

// ---------------- aliases: what a shared key is on this computer ----------------

/** This computer's memory of shared keys it found under another name or place (the music is
 *  laid out differently here): key -> local path, and back, so the documents keep the key the
 *  other computers use. Kept per computer by the caller (toJSON / Aliases.from). */
export class Aliases {
  private byKey = new Map<string, string>();
  private byPath = new Map<string, string>();
  constructor(readonly platform: string = process.platform) {}
  get size() { return this.byKey.size; }
  get(key: string): string | undefined { return this.byKey.get(key); }
  /** the shared key a local path stands for, if it is remembered */
  keyOf(p: string): string | undefined { return this.byPath.get(cmpPath(p, this.platform)); }
  set(key: string, p: string): void {
    this.delete(key);
    const old = this.byPath.get(cmpPath(p, this.platform));
    if (old !== undefined) this.byKey.delete(old);
    this.byKey.set(key, p);
    this.byPath.set(cmpPath(p, this.platform), key);
  }
  delete(key: string): void {
    const p = this.byKey.get(key);
    if (p === undefined) return;
    this.byKey.delete(key);
    this.byPath.delete(cmpPath(p, this.platform));
  }
  entries(): [string, string][] { return [...this.byKey.entries()]; }
  /** Roots moved to other folders of this computer (a configuration import): each remembered path inside a
   *  `from` (the longest wins) is the same relative path inside its `to`, under the same key. A move that names
   *  its `files` (old path to new path, as the import matched them) moves a file only through it: a path that is
   *  not in it stays, so its key stays and no other is made for it. Returns whether anything changed. */
  moveUnder(moves: { from: string; to: string; files?: Map<string, string> }[]): boolean {
    const P = pathFor(this.platform);
    const list = [...moves].sort((a, b) => P.resolve(b.from).length - P.resolve(a.from).length);
    const files = list.map((m) => m.files ? new Map([...m.files].map(([a, b]) => [cmpPath(a, this.platform), b])) : null);
    const next: [string, string][] = [];
    for (const [key, p] of this.byKey) {
      for (const [i, m] of list.entries()) {
        const rel = relUnder(p, m.from, this.platform);
        if (rel === null) continue;
        const to = files[i] ? (files[i]!.get(cmpPath(p, this.platform)) ?? p) : rel ? P.join(m.to, ...rel.split("/")) : m.to;
        if (cmpPath(to, this.platform) !== cmpPath(p, this.platform)) next.push([key, to]);
        break;
      }
    }
    for (const [key] of next) this.delete(key);
    for (const [key, p] of next) this.set(key, p);
    return next.length > 0;
  }
  toJSON(): Record<string, string> { return Object.fromEntries([...this.byKey.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)); }
  /** from toJSON (entries that aren't a file key and an absolute path are dropped) */
  static from(v: unknown, platform: string = process.platform): Aliases {
    const a = new Aliases(platform);
    if (isObj(v)) for (const [k, p] of Object.entries(v as Record<string, unknown>))
      if (fileKeyOk(k) && isStr(p) && pathFor(platform).isAbsolute(p as string)) a.set(k, p as string);
    return a;
  }
}

// ---------------- the resolver ----------------

/** What tells a file from another of the same name: its size (bytes) and length (seconds). */
export interface Hint { size?: number; dur?: number; }
export type ResolveHow = "alias" | core.MatchHow | "search" | "hint";
export type Resolved =
  | { path: string; how: ResolveHow }
  /** unmapped: its folder isn't mapped here; missing: no file of that name; ambiguous: more than
   *  one, and the hint doesn't pick one (candidates: the local paths, for the user to choose) */
  | { dormant: "unmapped" | "missing" | "ambiguous"; candidates?: string[] };
export interface ResolveEnv {
  platform?: string;
  roots: LocalRoot[];
  /** the audio files under a root as relative "/" keys (core.listAudioKeys(root.path, true)) */
  list: (root: LocalRoot) => string[];
  /** the hint the documents keep for a key */
  hints?: (key: string) => Hint | undefined;
  /** a local file's size and length when known (dur_cache), else null */
  info?: (abs: string) => Hint | null;
  aliases?: Aliases;
}
/** how well a local file fits a hint: 2 same size, 1 length within a second, 0 neither */
function hintScore(h: Hint | undefined, i: Hint | null | undefined): number {
  if (!h || !i) return 0;
  if (isNum(h.size) && isNum(i.size) && h.size === i.size) return 2;
  if (isNum(h.dur) && isNum(i.dur) && h.dur! > 0 && Math.abs(h.dur! - i.dur!) <= 1) return 1;
  return 0;
}

/** Find the local files that shared path keys name. The ladder, for each key:
 *   1. the alias remembered for it (still listed),
 *   2. in its own folder, when mapped: core.matchKeys (exact, without case / composition, a name
 *      unique in the folder, the same name without the audio extension; the last two only when
 *      the key has no hint or the hint agrees),
 *   3. by name, then by name without the extension, in every mapped folder (the layouts differ),
 *      a tie decided by the hint (same size, else length ±1 s); a single file of that name only
 *      when the key has no hint or the hint agrees (else: ambiguous, the user chooses),
 *   4. dormant: unmapped / missing / ambiguous (with the candidates).
 *  One file answers at most one key: two keys after one file leave both ambiguous. */
export function resolveKeys(keys: Iterable<string>, env: ResolveEnv): Map<string, Resolved> {
  const P = pathFor(env.platform), out = new Map<string, Resolved>();
  /** the key's hint against a local file: none (no hint), agrees (same size, else length ±1 s),
   *  unsure (it contradicts, or the file isn't known well enough here yet to tell) */
  const hintOn = (key: string, abs: string): "none" | "agrees" | "unsure" => {
    const h = env.hints?.(key);
    if (!h || !((isNum(h.size) && h.size! > 0) || (isNum(h.dur) && h.dur! > 0))) return "none";
    return hintScore(h, env.info?.(abs)) > 0 ? "agrees" : "unsure";
  };
  const listing = new Map<string, { rels: string[]; abs: Set<string> }>();
  const listOf = (r: LocalRoot) => {
    let l = listing.get(r.uid);
    if (!l) {
      const rels = env.list(r) || [];
      l = { rels, abs: new Set(rels.map((x) => cmpPath(P.join(r.path, ...x.split("/")), env.platform))) };
      listing.set(r.uid, l);
    }
    return l;
  };
  const taken = new Set<string>();
  const take = (key: string, p: string, how: ResolveHow) => { out.set(key, { path: p, how }); taken.add(cmpPath(p, env.platform)); };
  const isTaken = (p: string) => taken.has(cmpPath(p, env.platform));
  const todo: { key: string; uid: string; rel: string }[] = [];
  for (const key of [...new Set(keys)].sort()) {
    const k = parsePathKey(key);
    if (!k || !k.rel) { out.set(key, { dormant: "missing" }); continue; }
    todo.push({ key, ...k });
  }
  // 1. aliases
  let rest = todo.filter((t) => {
    const a = env.aliases?.get(t.key);
    if (!a || isTaken(a)) return true;
    const ca = cmpPath(a, env.platform);
    if (!env.roots.some((r) => relUnder(a, r.path, env.platform) && listOf(r).abs.has(ca))) return true;
    take(t.key, a, "alias");
    return false;
  });
  // 2. its own folder
  const byRoot = new Map<string, typeof todo>();
  for (const t of rest) byRoot.set(t.uid, [...(byRoot.get(t.uid) || []), t]);
  for (const [uid, ts] of byRoot) {
    const r = env.roots.find((x) => x.uid === uid);
    if (!r) continue;
    const disk = listOf(r).rels.filter((x) => !isTaken(P.join(r.path, ...x.split("/"))));
    const m = core.matchKeys(ts.map((t) => t.rel), disk);
    for (const t of ts) {
      const hit = m.map.get(t.rel);
      if (!hit) continue;
      const abs = P.join(r.path, ...hit.to.split("/"));
      // found by its name elsewhere in the folder: only when the hint agrees (else step 3 asks)
      if ((hit.how === "base" || hit.how === "stem") && hintOn(t.key, abs) === "unsure") continue;
      take(t.key, abs, hit.how);
    }
  }
  rest = rest.filter((t) => !out.has(t.key));
  if (!rest.length) return out;
  // 3. by name across every mapped folder
  const byBase = new Map<string, string[]>(), byStem = new Map<string, string[]>();
  const fold = (s: string) => s.normalize("NFC").toLowerCase();
  for (const r of env.roots) for (const rel of listOf(r).rels) {
    const abs = P.join(r.path, ...rel.split("/")), base = fold(rel.slice(rel.lastIndexOf("/") + 1));
    byBase.set(base, [...(byBase.get(base) || []), abs]);
    const st = core.stemKey(base);
    byStem.set(st, [...(byStem.get(st) || []), abs]);
  }
  const pick = new Map<string, { cands: string[]; one: string | null; how: ResolveHow }>();
  for (const t of rest) {
    const base = fold(t.rel.slice(t.rel.lastIndexOf("/") + 1));
    let cands = (byBase.get(base) || []).filter((p) => !isTaken(p));
    if (!cands.length) cands = (byStem.get(core.stemKey(base)) || []).filter((p) => !isTaken(p));
    cands = [...new Set(cands)];
    let one: string | null = null, how: ResolveHow = "search";
    if (cands.length === 1) {
      // the one file of that name elsewhere: taken when there is no hint or the hint agrees; one it
      // contradicts (another size and length) or can't be checked against yet is the user's choice
      const on = hintOn(t.key, cands[0]);
      if (on !== "unsure") { one = cands[0]; how = on === "agrees" ? "hint" : "search"; }
    } else if (cands.length > 1) {
      const h = env.hints?.(t.key);
      const scored = cands.map((c) => ({ c, s: hintScore(h, env.info?.(c)) }));
      const best = Math.max(0, ...scored.map((x) => x.s));
      const top = scored.filter((x) => x.s === best);
      if (best > 0 && top.length === 1) { one = top[0].c; how = "hint"; }
    }
    pick.set(t.key, { cands, one, how });
  }
  const claims = new Map<string, number>();
  for (const v of pick.values()) if (v.one) { const c = cmpPath(v.one, env.platform); claims.set(c, (claims.get(c) || 0) + 1); }
  for (const t of rest) {
    const v = pick.get(t.key)!;
    if (v.one && claims.get(cmpPath(v.one, env.platform)) === 1) { take(t.key, v.one, v.how); continue; }
    if (v.cands.length) { out.set(t.key, { dormant: "ambiguous", candidates: v.cands.slice(0, 20) }); continue; }
    out.set(t.key, { dormant: env.roots.some((r) => r.uid === t.uid) ? "missing" : "unmapped" });
  }
  return out;
}
/** a folder key on this computer: its root mapped and the folder there (isDir), else null */
export function resolveDir(key: string, roots: LocalRoot[], isDir: (abs: string) => boolean, platform?: string): string | null {
  const p = keyPath(key, roots, platform);
  return p && isDir(p) ? p : null;
}

// ---------------- keyboard shortcuts ----------------

/* The format is src/shortcuts.ts's (the page's model is web/shortcuts.js): a key is its modifiers in
 * the order Mod, Ctrl, Alt, Shift, Meta, then KeyboardEvent.code; Mod is the primary modifier (Cmd on
 * a Mac, Ctrl elsewhere), so one set works on every computer. PREFS.keys["$v"] is the set's format:
 * 2 = with Mod; no "$v" = format 1 (DJ HQ 3.7 and older), the physical modifiers of the computer
 * that saved it, which shortcuts.migrateKeys turns into format 2 with THAT computer's platform. */
const COMBO_RE = /^(?:(?:Ctrl|Alt|Shift|Meta|Mod)\+)*[A-Za-z][A-Za-z0-9]{0,31}$/;
const MODS_RE = /^(?:Ctrl|Alt|Shift|Meta|Mod)(?:\+(?:Ctrl|Alt|Shift|Meta|Mod))*$/;
/** a stored key's parts, or null when it isn't one (a value from the sync folder is not trusted) */
function comboParts(c: string): { mods: Set<string>; key: string } | null {
  if (typeof c !== "string" || c.length > 80 || !(COMBO_RE.test(c) || MODS_RE.test(c))) return null;
  const parts = c.split("+"), mods = new Set<string>();
  let key = "";
  for (const x of parts) if (x === "Ctrl" || x === "Alt" || x === "Shift" || x === "Meta" || x === "Mod") { if (mods.has(x)) return null; mods.add(x); } else key = x;
  return { mods, key };
}
/** a key the documents can carry: a shortcut (or a delete modifier) in format 2 */
export const sharedKeyOk = (c: unknown): boolean => isStr(c) && comboParts(c as string) !== null;

/** PREFS.keys["$v"] (shortcuts.KEYS_FORMAT_FIELD): the documents always hold format 2 and say so
 *  ("$v" is a record of prefs.keys); this computer's own set is format 2 too (core.migrateKeyPrefs
 *  at start; a set that came in unmarked later is made format 2 when a key is applied to it). */
export const KEYS_V = KEYS_FORMAT_FIELD;
export { KEYS_FORMAT, neutralCombo };
/** a set's "$v" (0 when it isn't a format number), null when it has none (format 1 or no set) */
export function keysFormat(keys: unknown): number | null {
  if (!isObj(keys) || !Object.prototype.hasOwnProperty.call(keys, KEYS_V)) return null;
  const v = (keys as any)[KEYS_V];
  return Number.isInteger(v) && v >= 1 ? v : 0;
}
/** A settings document's shortcuts as format 2. A set without "$v" was written by a computer
 *  that kept its own physical modifiers: read with that writer's platform (`writerPlatform`,
 *  from its machine document: the SENDER's, never this computer's); when that isn't known yet
 *  the set is not applied (`keys_ok` false), and neither is a set of a newer format. Anything
 *  else is returned as it is. */
export function normalizeKeys(data: Record<string, unknown>, writerPlatform: string | null | undefined): { data: Record<string, unknown>; keys_ok: boolean; wait?: boolean } {
  const prefs: any = isObj(data.prefs) ? data.prefs : null;
  if (!prefs || !isObj(prefs.keys)) return { data, keys_ok: true };
  const f = keysFormat(prefs.keys);
  if (f !== null) return { data, keys_ok: f === KEYS_FORMAT };   // a newer format is carried, not read
  // the writer's machine document isn't here yet (it comes with the next sync of the folder): wait
  if (!writerPlatform) return { data, keys_ok: false, wait: true };
  return { data: { ...data, prefs: { ...prefs, keys: migrateKeys(prefs.keys, writerPlatform).keys } }, keys_ok: true };
}

// ---------------- what is shared ----------------

/** the uids of the playlists that never leave this computer (another source's) */
const localTemplateUids = (st: AppState): Set<string> => new Set((st.libraries || []).filter((l) => l.uid && !syncsLibrary(l)).map((l) => l.uid!));
/** the cue-template choices (uid -> template id) of those playlists */
const localTemplates = (st: AppState, m: Record<string, unknown>): Record<string, unknown> => {
  const mine = localTemplateUids(st);
  return Object.fromEntries(Object.entries(m).filter(([uid]) => mine.has(uid)));
};

// (`originals`, what happens to originals after conversion, is each computer's own: a value an older
// DJ HQ put in the folder is a record of another version here and stays as it is)
export const SHARED_SETTINGS = ["auto_move", "refresh_min", "like_on_add", "sc_open", "sc_enabled", "aiff_auto", "convert_rules",
  "bandcamp", "bandcamp_days", "key_format", "key_names", "wave_style", "cue_view", "cue_colors", "grid_round", "bar_marks", "bar_phrase",
  "cue_templates", "cue_template", "cue_template_libs"] as const;
export const SHARED_PREFS = ["theme", "palette", "lang", "updateEvery"] as const;
const oneOf = (...xs: unknown[]) => (v: unknown) => xs.includes(v);
const isBool = (v: unknown) => typeof v === "boolean";
const RULE_LOSSLESS = oneOf("auto", "aiff", "wav", "keep", "skip");
/** a value of a shared setting this DJ HQ can use (else it passes through, see carry) */
const SETTING_OK: Record<string, (v: any) => boolean> = {
  auto_move: isBool, like_on_add: isBool, aiff_auto: isBool, sc_enabled: isBool, bandcamp: isBool, grid_round: isBool,
  refresh_min: (v) => core.REFRESH_CHOICES.includes(v),
  bandcamp_days: (v) => core.BANDCAMP_DAYS.includes(v),
  sc_open: oneOf("discover", "browser"),
  key_format: oneOf("camelot", "musical", "openkey"),
  key_names: oneOf("pl", "us", "hybrid", "both"),
  wave_style: oneOf("3band", "rgb", "blue"),
  cue_view: oneOf("color", "classic"),
  bar_marks: isBool, bar_phrase: (v) => core.BAR_PHRASES.includes(v),
  cue_colors: (v) => Array.isArray(v) && v.length === 8 && v.every((x) => /^#[0-9a-f]{6}$/i.test(String(x))),
  cue_templates: (v) => Array.isArray(v) && v.length <= TEMPLATES_MAX && v.every((t) => !templateProblem(t) && t.id !== "default")
    && new Set(v.map((t) => t.id)).size === v.length,
  cue_template: (v) => typeof v === "string" && /^[a-z0-9]{1,16}$/.test(v),
  cue_template_libs: (v) => isObj(v) && Object.keys(v).length <= 500
    && Object.entries(v).every(([k, t]) => /^[a-z0-9-]{1,64}$/i.test(k) && typeof t === "string" && /^[a-z0-9]{1,16}$/.test(t)),
  convert_rules: (v) => isObj(v) && Object.keys(v).length <= 8
    && (v.flac === undefined || RULE_LOSSLESS(v.flac)) && (v.alac === undefined || RULE_LOSSLESS(v.alac))
    && (v.other === undefined || oneOf("aiff", "wav", "keep", "skip")(v.other)) && (v.aiff === undefined || oneOf("keep", "wav")(v.aiff))
    && (v.v === undefined || isNum(v.v)) && Object.keys(v).every((k) => ["flac", "alac", "other", "aiff", "v"].includes(k)),
};
const PREF_OK: Record<string, (v: any) => boolean> = {
  theme: (v) => isStr(v) && /^[a-z0-9-]{1,32}$/.test(v),
  palette: (v) => isStr(v) && /^[a-z0-9-]{1,32}$/.test(v),
  lang: oneOf("auto", "en", "pl"),
  updateEvery: oneOf(0, 1, 6, 24, 168),
};
const KEY_ID_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const TRACK_FIELDS = ["pin", "rejected", "match_ok", "override", "edit", "na", "dl_dead", "bandcamp", "sc_card"];
const FILE_FIELDS = ["hint", "found", "no_sc", "edit", "cues", "grid"];
const PLAYLIST_FIELDS = ["url", "source", "snapshot", "seen_mark", "target"];

// ---------------- records: where a document is cut ----------------

/** Where a document's records start (syncmerge.flatten): a setting, a shortcut, a root, a
 *  playlist's index entry, one mark of a track or file, one rejected file. Unknown top-level keys
 *  are one record each (a newer DJ HQ's data, carried whole). */
export function leafRule(kind: DocKind): (p: string[]) => boolean {
  switch (kind) {
    case "settings": return (p) => p.length === 1 ? p[0] !== "settings" && p[0] !== "prefs" : !(p.length === 2 && p[0] === "prefs" && p[1] === "keys");
    case "collection": return (p) => p.length === 1 ? p[0] !== "roots" && p[0] !== "playlists" : true;
    case "tracks": return (p) => p.length === 1 ? p[0] !== "t" : p.length === 2 ? false : !(p.length === 3 && p[2] === "rejected");
    case "files": return (p) => p.length === 1 ? p[0] !== "f" : p.length >= 3;
    case "moves": return (p) => p.length === 1 ? p[0] !== "m" : true;
    default: return () => true;   // machine documents; an addon's store: one record per top-level key
  }
}
/** A document's data as records. */
export function flatDoc(doc: string, data: unknown): Flat {
  const kind = docKind(doc);
  if (!kind) throw new Error("not a sync document: " + doc);
  return flatten(data ?? {}, leafRule(kind));
}
export { unflatten };
/** The first merge after joining a folder: the SoundCloud switch comes from the folder, as an addition and not a
 *  question (this computer's own value is no choice about that folder). Takes this computer's value out of `lf` when
 *  the folder has one. The join preview counts its conflicts with the same rule (sync.ts previewConflicts). */
export function folderScSwitch(doc: string, lf: Flat, rf: Flat | null): void {
  if (!rf || docKind(doc) !== "settings") return;
  const sc = keyOf(["settings", "sc_enabled"]);
  if (rf.has(sc)) lf.delete(sc);
}

// ---------------- private links ----------------

/** How many share-link secrets the state holds where sync would carry them (playlist links and
 *  snapshots, track links, release cards, Free DL links, found tracks): the number the UI names
 *  when it asks whether they may go into the cloud folder. */
export function hasPrivateLinks(st: AppState): number {
  let n = 0;
  const walk = (x: any) => {
    if (typeof x === "string") { if (isPrivateLink(x) || x !== scrubSecrets(x)) n++; }
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  for (const lib of st.libraries || []) { walk(lib.url); walk(lib.playlist); }
  walk(st.sc_card); walk(st.dl_dead); walk(st.found);
  return n;
}
/** does a record value hold a share-link secret (or a short link that may hide one)? */
export function hasSecret(v: unknown): boolean {
  if (typeof v === "string") return isPrivateLink(v) || scrubSecrets(v) !== v;
  if (Array.isArray(v)) return v.some(hasSecret);
  if (isObj(v)) return Object.values(v as Record<string, unknown>).some(hasSecret);
  return false;
}
/** A value as it may go into the folder without the user's yes: no share-link secret anywhere in it,
 *  and "" for a string that is a phone app's short link (it may hide one that can't be cut out). */
function cutSecrets<T>(v: T): T {
  const walk = (x: any): any => isStr(x) ? (isShortLink(x) ? "" : x)
    : Array.isArray(x) ? x.map(walk)
    : isObj(x) ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]))
    : x;
  return walk(scrubSecrets(v));
}
/** two links of one playlist or likes page, however they are spelled (core.playlistKey) */
const sameAddress = (a: unknown, b: unknown): boolean => {
  const key = isStr(a) ? core.playlistKey(a as string) : null;
  return !!key && isStr(b) && core.playlistKey(b as string) === key;
};
/** A value from the documents with this computer's secrets put back: where the remote string is
 *  this computer's string without its secret (the other computer may not share them), this
 *  computer's stays; a playlist's address also when it is spelled otherwise. Lists of objects with
 *  an id are matched by id (playlist tracks). */
export function keepSecrets<T>(remote: T, local: unknown): T {
  // (a phone app's short link can't lose its secret: a computer that stops sharing it writes "")
  if (typeof remote === "string") return (typeof local === "string" && local !== remote
    && (scrubSecrets(local) === remote || (remote === "" && isPrivateLink(local)) || (!!core.scSecret(local) && !hasSecret(remote) && sameAddress(local, remote))) ? local : remote) as any;
  if (Array.isArray(remote)) {
    const loc = Array.isArray(local) ? local : [];
    const byId = new Map<unknown, unknown>();
    for (const x of loc) if (x && typeof x === "object" && "id" in (x as any)) byId.set(String((x as any).id), x);
    return remote.map((x, i) => keepSecrets(x, x && typeof x === "object" && "id" in (x as any) ? byId.get(String((x as any).id)) : loc[i])) as any;
  }
  if (isObj(remote)) {
    const loc: any = isObj(local) ? local : {};
    const out: any = {};
    for (const [k, v] of Object.entries(remote as any)) out[k] = keepSecrets(v, Object.prototype.hasOwnProperty.call(loc, k) ? loc[k] : undefined);
    return out;
  }
  return remote;
}

/** A document with the records this computer published with a secret (`own`) taken back, as
 *  encodeAll writes them with sharing off (the tracks document: scrubSecrets, a short link stays);
 *  null when there is nothing to cut. The engine merges against it with sharing off, and rewrites
 *  with it a playlist document this computer has no playlist for any more (joined into another,
 *  removed): nothing else would. */
export function withoutOwnSecrets(doc: string, data: Record<string, unknown>,
                                  own: (doc: string, key: FlatKey, value: unknown) => boolean): Record<string, unknown> | null {
  const f = flatDoc(doc, data);
  const bare = doc === DOC.tracks ? scrubSecrets : cutSecrets;
  let changed = false;
  for (const [k, v] of f) {
    if (!own(doc, k, v)) continue;
    const cut = bare(v);
    if (canonical(cut) === canonical(v)) continue;   // nothing to take out: not written again
    f.set(k, cut);
    changed = true;
  }
  return changed ? unflatten(f) : null;
}

// ---------------- encode: the state as documents ----------------

export interface CodecCtx {
  platform?: string;
  /** this computer's music folders (localRoots(state)) */
  roots: LocalRoot[];
  aliases: Aliases;
  /** the user accepted that private SoundCloud links go into the cloud folder (decision 3);
   *  without it they are written without their secrets */
  includePrivateLinks?: boolean;
  /** a record value of the last synced documents (bases) that this computer published with its
   *  secret (src/sync.ts keeps them): without includePrivateLinks it isn't kept (the user stopped
   *  sharing them: they leave the folder), another computer's stays */
  ownSecret?: (doc: string, key: FlatKey, value: unknown) => boolean;
  /** a local file's size and length when known (for hints), else null */
  info?: (abs: string) => Hint | null;
  /** where the moves journal took the file of a path key (the key at the end of its moves:
   *  renamed, moved, converted), else null. What was recorded under the old key went with the
   *  file: a record of it this computer hasn't got (any more) is gone, not one it merely can't
   *  see (applicable), and its hint isn't kept for it (encodeAll); while the move hasn't reached
   *  this computer (the file still at the old place here, not at the new one) a deletion of what
   *  it has there waits (applyDoc). See movedAway. */
  moved?: (key: string) => string | null;
}
export interface Encoded {
  /** doc id -> data */
  docs: Map<string, Record<string, unknown>>;
  /** the local path behind every path key the documents name (applyDoc: a record to delete) */
  origins: Map<string, string>;
  /** local records that can't be shared: a file outside the collection, a name a key can't
   *  carry, a shortcut that isn't one (they stay on this computer) */
  local_only: number;
}
const xkey = (p: string) => "x:" + p;
const clone = <T>(v: T): T => v === undefined ? v : JSON.parse(JSON.stringify(v));

/** Every document this computer writes (not machines/<id>: encodeMachine), from its state, its
 *  preferences and the bases (doc id -> the data last synced, for the values that stick: a
 *  folder's label, a file's hint, a playlist's place, a secret another computer shared). `there`: the
 *  folder's documents (data), for those without a base (this computer joined again and has them
 *  already): a shared secret it has just the same stays there too. */
export function encodeAll(st: AppState, prefs: Record<string, unknown>, ctx: CodecCtx, bases: Map<string, unknown> = new Map(),
                          there: Map<string, unknown> = new Map()): Encoded {
  const origins = new Map<string, string>();
  let localOnly = 0;
  const fileKey = (p: unknown): string | null => {
    if (!isStr(p) || !p) return null;
    const k = ctx.aliases.keyOf(p as string) ?? pathKey(p as string, ctx.roots, ctx.platform);
    if (!k || !fileKeyOk(k)) { localOnly++; return null; }
    if (!origins.has(k)) origins.set(k, p as string);
    return k;
  };
  const dirKey = (p: unknown): string | null => isStr(p) && p ? pathKey(p as string, ctx.roots, ctx.platform) : null;
  const scrub = <T>(v: T): T => ctx.includePrivateLinks ? clone(v) : scrubSecrets(clone(v));
  const cut = <T>(v: T): T => ctx.includePrivateLinks ? clone(v) : cutSecrets(clone(v));
  const docs = new Map<string, Record<string, unknown>>();

  // shared/settings
  const s: any = st.settings || {}, settings: Record<string, unknown> = {};
  for (const k of SHARED_SETTINGS) if (s[k] !== undefined) settings[k] = clone(s[k]);
  // a playlist of another source stays on this computer, so does the cue template chosen for it
  if (isObj(settings.cue_template_libs)) {
    const mine = localTemplateUids(st), kept = Object.fromEntries(Object.entries(settings.cue_template_libs as Record<string, unknown>).filter(([uid]) => !mine.has(uid)));
    if (Object.keys(kept).length) settings.cue_template_libs = kept; else delete settings.cue_template_libs;
  }
  const sp: Record<string, unknown> = {};
  for (const k of SHARED_PREFS) if (prefs[k] !== undefined) sp[k] = clone(prefs[k]);
  const keys: Record<string, unknown> = {};
  if (isObj(prefs.keys)) {
    // format 2 (or newer) goes as it is; format 1 (no "$v": saved before Mod, not rewritten yet)
    // as shortcuts.migrateKeys rewrites it on this computer: its primary modifier becomes Mod
    const fmt = keysFormat(prefs.keys);
    const set = migrateKeys(prefs.keys, ctx.platform || process.platform).keys as Record<string, unknown>;
    for (const [id, c] of Object.entries(set)) {
      if (id === KEYS_V) continue;
      if (KEY_ID_RE.test(id) && sharedKeyOk(c) && c) keys[id] = c; else localOnly++;
    }
    if (Object.keys(keys).length) keys[KEYS_V] = fmt !== null && fmt >= KEYS_FORMAT ? (prefs.keys as any)[KEYS_V] : KEYS_FORMAT;
  }
  if (Object.keys(keys).length) sp.keys = keys;
  docs.set(DOC.settings, { settings, ...(isStr(st.device) && st.device ? { device: st.device } : {}), prefs: sp });

  // shared/collection
  const baseColl: any = bases.get(DOC.collection) || {};
  const roots: Record<string, unknown> = {};
  for (const r of ctx.roots) {
    const bl = isObj(baseColl.roots) && isObj(baseColl.roots[r.uid]) ? baseColl.roots[r.uid] : null;
    roots[r.uid] = bl ? clone(bl) : { label: pathFor(ctx.platform).basename(r.path).normalize("NFC").slice(0, 255) || "Music" };
  }
  // only SoundCloud playlists travel: a YouTube playlist stays on this computer (D2), with every record of its tracks
  const libs = (st.libraries || []).filter((l) => isUid(l.uid) && syncsLibrary(l));
  const basePos = new Map<string, number>();
  if (isObj(baseColl.playlists)) for (const [u, v] of Object.entries(baseColl.playlists)) if (isObj(v) && isNum((v as any).pos)) basePos.set(u, (v as any).pos);
  const pos = stickyPos(libs.map((l) => l.uid!), basePos);
  const playlists: Record<string, unknown> = {};
  for (const l of libs) playlists[l.uid!] = { pos: pos.get(l.uid!)! };
  const coll: Record<string, unknown> = { roots, playlists };
  const mt = dirKey(st.collection?.move_target);
  if (mt) coll.move_target = mt;
  docs.set(DOC.collection, coll);

  // shared/playlists/<uid>
  for (const l of libs) {
    // a phone app's short link may hide a secret that can't be cut out: without the user's yes it
    // isn't written (the folder keeps what it has, "" for a new playlist)
    const short = !ctx.includePrivateLinks && /^(https?:\/\/)?on\.soundcloud\.com\//i.test(String(l.url || "").trim());
    const baseUrl: any = (bases.get(playlistDoc(l.uid!)) as any)?.url;
    // (the one this computer shared itself leaves: the user stopped sharing private links)
    const keepBase = isStr(baseUrl) && !ctx.ownSecret?.(playlistDoc(l.uid!), keyOf(["url"]), baseUrl);
    // without the user's yes the folder's link of the same playlist stays as it is written there: one
    // another computer shared keeps its secret, and two spellings don't replace each other
    const asThere = !ctx.includePrivateLinks && keepBase && sameAddress(l.url, baseUrl);
    // only SoundCloud's links travel (another computer fetches them)
    const d: Record<string, unknown> = { url: asThere || (short && keepBase) ? baseUrl : short ? "" : scLinkOut(scrub(l.url || "")) };
    if (l.source) d.source = l.source;
    if (l.playlist) {
      const pl: any = cut(l.playlist);
      if (Array.isArray(pl.tracks)) pl.tracks = pl.tracks.map(trackOut);   // a SoundCloud id is a number in the folder, as ever
      if (isStr(pl.url)) pl.url = scLinkOut(pl.url);
      // (the address the snapshot was read from: the folder's spelling, never one with a secret; a
      // short link left out doesn't replace an address the folder has)
      const was = (bases.get(playlistDoc(l.uid!)) as any)?.snapshot?.playlist?.url;
      if (!ctx.includePrivateLinks && isStr(was) && !hasSecret(was) && (isShortLink(l.playlist.url) || sameAddress(pl.url, was))) pl.url = was;
      d.snapshot = { at: l.snap_at || 0, playlist: pl };
    }
    if (l.seen_mark) d.seen_mark = l.seen_mark;
    const t = dirKey(l.target);
    if (t) d.target = t;
    docs.set(playlistDoc(l.uid!), d);
  }

  // shared/tracks
  const t: Record<string, Record<string, unknown>> = {};
  const rec = (id: string) => t[id] || (t[id] = {});
  const ids = (m: unknown) => isObj(m) ? Object.keys(m as object).filter((k) => TID.test(k)) : [];
  // a record whose file sits under no root of this computer (an import moved the collection and the
  // path could not be mapped) has no key; leaving it out would publish a deletion of the other
  // computers' value, so the folder's own value of that field is written back instead
  const baseT: any = isObj((bases.get(DOC.tracks) as any)?.t) ? (bases.get(DOC.tracks) as any).t : {};
  const baseOf = (id: string, field: string) => isObj(baseT[id]) && baseT[id][field] !== undefined ? clone(baseT[id][field]) : undefined;
  for (const id of ids(st.assigned)) {
    const f = st.assigned[id];
    if (f === "") rec(id).pin = { file: "" };
    else {
      const k = fileKey(f);
      if (k) rec(id).pin = { file: k, ...(st.by_hand?.[id] ? { by_hand: true } : {}) };
      else if (isStr(f) && f && baseOf(id, "pin") !== undefined) rec(id).pin = baseOf(id, "pin");
    }
  }
  for (const id of ids(st.rejected)) {
    const r: Record<string, true> = {};
    const list = Array.isArray(st.rejected[id]) ? st.rejected[id] : [];
    for (const f of list) { const k = fileKey(f); if (k) r[k] = true; }
    if (Object.keys(r).length) rec(id).rejected = r;
    else if (list.length && baseOf(id, "rejected") !== undefined) rec(id).rejected = baseOf(id, "rejected");
  }
  for (const id of ids(st.match_ok)) {
    const k = fileKey(st.match_ok[id]);
    if (k) rec(id).match_ok = k;
    else if (isStr(st.match_ok[id]) && st.match_ok[id] && baseOf(id, "match_ok") !== undefined) rec(id).match_ok = baseOf(id, "match_ok");
  }
  for (const id of ids(st.overrides)) rec(id).override = st.overrides[id];
  for (const id of ids(st.edits)) rec(id).edit = clone(st.edits[id]);
  for (const id of ids(st.na)) rec(id).na = clone(st.na[id]);
  for (const id of ids(st.dl_dead)) rec(id).dl_dead = scrub(st.dl_dead![id]);
  for (const id of ids(st.bandcamp)) rec(id).bandcamp = clone(st.bandcamp![id]);
  for (const id of ids(st.sc_card)) rec(id).sc_card = scrub(st.sc_card![id]);
  docs.set(DOC.tracks, { t });

  // shared/files
  const f: Record<string, Record<string, unknown>> = {};
  const frec = (k: string) => f[k] || (f[k] = {});
  const byX = (m: unknown, fn: (k: string, v: any) => void) => {
    if (isObj(m)) for (const [x, v] of Object.entries(m as Record<string, unknown>)) if (x.startsWith("x:")) { const k = fileKey(x.slice(2)); if (k) fn(k, v); }
  };
  byX(st.found, (k, v) => { if (scNumber(v?.id) !== null) frec(k).found = cut(foundOut(v)); });
  byX(st.no_sc, (k, v) => { frec(k).no_sc = clone(v); });
  byX(st.edits, (k, v) => { frec(k).edit = clone(v); });
  const cues = (st as any).cues, grids = (st as any).grids;
  if (isObj(cues)) for (const [p, v] of Object.entries(cues)) { const k = fileKey(p); if (k && Array.isArray(v) && v.length) frec(k).cues = clone(v); }
  if (isObj(grids)) for (const [p, v] of Object.entries(grids)) { const k = fileKey(p); if (k) frec(k).grid = clone(v); }
  // hints: once a key has one it sticks (a retagged file keeps the first); kept while any record
  // of the last synced documents (this computer's or another's) names the key
  const baseFiles: any = bases.get(DOC.files) || {}, baseTracks: any = bases.get(DOC.tracks) || {};
  const baseHint = (k: string) => isObj(baseFiles.f) && isObj(baseFiles.f[k]) && isObj(baseFiles.f[k].hint) ? baseFiles.f[k].hint : null;
  const referenced = new Set<string>([...origins.keys()]);
  const baseRefs = refsOf(baseTracks, baseFiles);
  for (const k of referenced) {
    const bh = baseHint(k);
    if (bh) { frec(k).hint = clone(bh); continue; }
    const i = ctx.info?.(origins.get(k)!);
    const h: Hint = {};
    if (i && isNum(i.size) && i.size! > 0) h.size = Math.round(i.size!);
    if (i && isNum(i.dur) && i.dur! > 0) h.dur = Math.round(i.dur! * 10) / 10;
    if (Object.keys(h).length) frec(k).hint = h;
  }
  if (isObj(baseFiles.f)) for (const k of Object.keys(baseFiles.f)) {
    const bh = baseHint(k);
    if (bh && !referenced.has(k) && baseRefs.has(k) && !ctx.moved?.(k)) frec(k).hint = clone(bh);
  }
  docs.set(DOC.files, { f });

  // a secret another computer shared stays when this one leaves secrets out (same record without
  // it); one this computer shared itself goes (the user stopped sharing private links)
  if (!ctx.includePrivateLinks) for (const [doc, data] of docs) {
    const base = bases.get(doc);
    if (!base) continue;
    const lf = flatDoc(doc, data), bf = flatDoc(doc, base);
    // cut as it was written above (or two computers would rewrite each other's document for ever)
    const bare = doc === DOC.tracks ? scrubSecrets : cutSecrets;
    let changed = false;
    for (const [k, v] of lf) {
      if (!bf.has(k)) continue;
      const b = bf.get(k), cv = canonical(v);
      if (canonical(b) !== cv && canonical(bare(clone(b))) === cv && !ctx.ownSecret?.(doc, k, b)) { lf.set(k, clone(b)); changed = true; }
    }
    if (changed) docs.set(doc, unflatten(lf));
  }
  // without a base the same holds only for a record this computer has with that very secret (what it
  // would write if it shared them): any other difference is merged as one
  const unmet = ctx.includePrivateLinks ? [] : [...there].filter(([doc, data]) => docs.has(doc) && !bases.has(doc) && hasSecret(data));
  if (unmet.length) {
    const whole = encodeAll(st, prefs, { ...ctx, includePrivateLinks: true }, bases).docs;
    for (const [doc, data] of unmet) {
      const lf = flatDoc(doc, docs.get(doc)), wf = flatDoc(doc, whole.get(doc));
      for (const [k, v] of flatDoc(doc, data))
        if (hasSecret(v) && wf.has(k) && canonical(wf.get(k)) === canonical(v) && !ctx.ownSecret?.(doc, k, v)) lf.set(k, clone(v));
      docs.set(doc, unflatten(lf));
    }
  }
  return { docs, origins, local_only: localOnly };
}

/** the path keys every record of tracks and files data names (pins, rejected, match_ok, file records) */
function refsOf(tracks: any, files: any): Set<string> {
  const out = new Set<string>();
  if (isObj(tracks?.t)) for (const r of Object.values(tracks.t) as any[]) {
    if (!isObj(r)) continue;
    if (isObj(r.pin) && fileKeyOk(r.pin.file)) out.add(r.pin.file);
    if (isObj(r.rejected)) for (const k of Object.keys(r.rejected)) if (fileKeyOk(k)) out.add(k);
    if (fileKeyOk(r.match_ok)) out.add(r.match_ok);
  }
  if (isObj(files?.f)) for (const [k, r] of Object.entries(files.f) as [string, any][])
    if (isObj(r) && Object.keys(r).some((x) => x !== "hint")) out.add(k);
  return out;
}

/** Positions of the playlists: the last synced ones while the order here agrees with them (a new
 *  playlist goes between its neighbours), else 0, 1, 2 … in this computer's order. Two computers
 *  with the same order write the same numbers, whatever else either of them has. */
export function stickyPos(order: string[], base: Map<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  const known = order.filter((u) => base.has(u)).map((u) => base.get(u)!);
  if (!known.every((v, i) => i === 0 || v > known[i - 1])) { order.forEach((u, i) => out.set(u, i)); return out; }
  let prev: number | undefined;
  order.forEach((u, i) => {
    if (base.has(u)) { prev = base.get(u)!; out.set(u, prev); return; }
    const next = order.slice(i + 1).find((x) => base.has(x));
    const nv = next !== undefined ? base.get(next)! : undefined;
    const v = nv === undefined ? (prev === undefined ? 0 : Math.floor(prev) + 1) : prev === undefined ? nv - 1 : (prev + nv) / 2;
    out.set(u, v);
    prev = v;
  });
  return out;
}

// ---------------- the machine document ----------------

export interface MachineData {
  name: string; platform: string; app_version: string; last_seen: string;
  /** every music folder the shared collection names: where it is here, or null (not here) */
  roots: Record<string, { path: string; subfolders?: boolean; cloud?: CloudRef } | null>;
  /** its own downloads folder, when the user chose one (and its place in a cloud drive): what a
   *  joining computer may offer to take (sync.joinPlan's `machine`), never merged */
  inbox_dir?: string;
  inbox_cloud?: CloudRef;
  /** what this computer has: shown, and what a joining computer offers to take as well */
  capabilities: Record<string, boolean>;
  /** per shared document, the version (syncdir.versionId) this computer last merged or wrote:
   *  the others keep their base for it and name it in their writes' parents (a lineage that
   *  outlasts MAX_PARENTS versions written apart), and a computer that joins knows the document
   *  is in the folder when it isn't downloaded yet */
  synced?: Record<string, string>;
}
/** machines/<id> for this computer: `known` = the root uids of the shared collection (the ones
 *  not mapped here are written as null), `cloud` = this computer's cloud folders (a root in one
 *  gets its place there: other computers propose their path from it, proposeRootPath). */
export function encodeMachine(st: AppState, m: { name: string; platform: string; app_version: string; now?: Date; known?: string[];
                                                 cloud?: CloudRoot[]; inbox_dir?: string; capabilities?: Record<string, boolean>;
                                                 synced?: Record<string, string> }): MachineData {
  const roots: MachineData["roots"] = {};
  for (const u of m.known || []) if (isUid(u)) roots[u] = null;
  for (const r of localRoots(st)) {
    const ref = m.cloud ? cloudRef(r.path, m.cloud, m.platform) : null;
    roots[r.uid] = { path: r.path, ...(r.subfolders ? { subfolders: true } : {}), ...(ref ? { cloud: ref } : {}) };
  }
  const inboxRef = m.inbox_dir && m.cloud ? cloudRef(m.inbox_dir, m.cloud, m.platform) : null;
  return { name: String(m.name || "").slice(0, 255), platform: m.platform, app_version: m.app_version,
           last_seen: (m.now || new Date()).toISOString(), roots,
           ...(m.inbox_dir ? { inbox_dir: m.inbox_dir, ...(inboxRef ? { inbox_cloud: inboxRef } : {}) } : {}), capabilities: { ...(m.capabilities || {}) },
           ...(m.synced && Object.keys(m.synced).length ? { synced: Object.fromEntries(Object.entries(m.synced).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) } : {}) };
}
/** what a machine document says this computer synced last of `doc` (MachineData.synced) */
export function syncedOf(m: unknown, doc: string): string | null {
  const v = isObj(m) && isObj((m as any).synced) ? (m as any).synced[doc] : null;
  return isStr(v) && VID_RE.test(v) ? v : null;
}
const VID_RE = /^[0-9a-f]{64}$/;
const SYNCED_MAX = 4000;
/** Where a root another computer has could be on this one: for every machine document that
 *  places the root in a cloud drive, the folders at that place in this computer's cloud
 *  folders of the same provider (cloudroots.proposeRootPath), first match first, each once. */
export async function proposeRoot(uid: string, machines: unknown[], cloud: CloudRoot[], o: { fs?: SyncFs; platform?: string; timeoutMs?: number } = {}): Promise<CloudRoot[]> {
  const out: CloudRoot[] = [], seen = new Set<string>();
  for (const md of machines) {
    const r: any = isObj(md) && isObj((md as any).roots) ? (md as any).roots[uid] : null;
    if (!isObj(r) || !isObj(r.cloud) || !isStr(r.cloud.provider) || !isStr(r.cloud.rel)) continue;
    for (const c of await proposeRootPath(r.cloud, cloud, o)) { const k = cmpPath(c.path, o.platform); if (!seen.has(k)) { seen.add(k); out.push(c); } }
  }
  return out;
}

// ---------------- the moves journal (shared/moves) ----------------

/** One move of a music file (the music side's src/syncfiles.ts MoveEntry): path keys, what it
 *  was, when (ms), which computer, the file's size after. */
export type MoveKind = "rename" | "move" | "convert";
export interface MoveEntry { from: string; to: string; kind: MoveKind; at: number; machine: string; size?: number; }
export const MOVE_KINDS: readonly MoveKind[] = ["rename", "move", "convert"];
/** the journal keeps the newest MOVES_MAX entries of the last MOVES_MAX_AGE_MS (syncfiles.appendMoves) */
export const MOVES_MAX = 500, MOVES_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
/** An entry as read from the sync folder (nothing there is trusted), else null: syncfiles.cleanMove's
 *  rules, with file keys as every document has them (no "..", NFC: a key never leaves its folder). */
export function cleanMoveEntry(e: unknown): MoveEntry | null {
  if (!isObj(e)) return null;
  const x = e as Record<string, unknown>;
  if (!fileKeyOk(x.from) || !fileKeyOk(x.to) || x.from === x.to || !MOVE_KINDS.includes(x.kind as MoveKind)) return null;
  if (!isNum(x.at) || !isStr(x.machine) || !x.machine || (x.machine as string).length > 64) return null;
  const size = isNum(x.size) && (x.size as number) >= 0 ? x.size as number : undefined;
  return { from: x.from as string, to: x.to as string, kind: x.kind as MoveKind, at: x.at as number, machine: x.machine as string,
           ...(size !== undefined ? { size } : {}) };
}
/** what makes an entry itself (syncfiles.moveId) */
export const moveEntryId = (e: MoveEntry): string => `${e.machine}|${e.at}|${e.from}|${e.to}`;
/** The journal with `add` appended (syncfiles.appendMoves): oldest first, entries older than
 *  the age limit and beyond the newest MOVES_MAX dropped, one given twice kept once. */
export function appendMoveEntries(list: unknown, add: MoveEntry[], o: { now?: number; max?: number; maxAgeMs?: number } = {}): MoveEntry[] {
  const now = o.now ?? Date.now(), max = o.max ?? MOVES_MAX, age = o.maxAgeMs ?? MOVES_MAX_AGE_MS;
  const all = [...(Array.isArray(list) ? list : []), ...add].map(cleanMoveEntry).filter((e): e is MoveEntry => !!e && now - e.at <= age);
  const seen = new Set<string>();
  const out = all.filter((e) => { const id = moveEntryId(e); if (seen.has(id)) return false; seen.add(id); return true; });
  out.sort((a, b) => a.at - b.at || (moveEntryId(a) < moveEntryId(b) ? -1 : moveEntryId(a) > moveEntryId(b) ? 1 : 0));
  return out.slice(Math.max(0, out.length - max));
}
/** an entry's record id in the document (the same on every computer) */
export const moveRecordId = (e: MoveEntry): string => crypto.createHash("sha256").update(moveEntryId(e)).digest("hex").slice(0, 32);
/** the moves document of a journal: {m: {<record id>: entry}} */
export function movesDoc(list: MoveEntry[]): { m: Record<string, MoveEntry> } {
  const m: Record<string, MoveEntry> = {};
  for (const e of list) m[moveRecordId(e)] = e;
  return { m };
}
/** the entries of a moves document, oldest first (those that aren't one are left out) */
export function movesList(d: unknown): MoveEntry[] {
  const m = isObj(d) && isObj((d as any).m) ? (d as any).m as Record<string, unknown> : {};
  return Object.values(m).map(cleanMoveEntry).filter((e): e is MoveEntry => !!e).sort((a, b) => a.at - b.at);
}

// ---------------- merge one document ----------------

/** Per computer: records whose remote value couldn't be used here, by key, with what this
 *  computer had then (syncmerge.sigOf; ABSENT when it had nothing). While this computer still
 *  has that, the record passes through untouched (mergeDoc), and applyDoc tries it again. */
export type Carry = Map<FlatKey, string>;
export interface DocMerge extends MergeResult {
  /** records that passed through without this computer holding them (carried, not usable here,
   *  a newer DJ HQ's): apply them again (they may be usable now) */
  passthrough: FlatKey[];
}
/** Conflicts settled without the user (everything else waits for the user's choice, decision 6):
 *  a playlist snapshot (the newer read from SoundCloud wins), the seen mark (the later), a
 *  Bandcamp lookup and a release card (the newer; rejected Bandcamp pages of both kept), a file's
 *  hint and a folder's label (written once; the same choice on every computer). Ties go to the
 *  smaller canonical JSON, so both computers pick the same. */
export function autoResolve(kind: DocKind, p: string[], c: { local: unknown; remote: unknown; inLocal: boolean; inRemote: boolean }): { value?: unknown; absent?: boolean } | undefined {
  const both = c.inLocal && c.inRemote;
  const smaller = () => canonical(c.local) <= canonical(c.remote) ? c.local : c.remote;
  const newer = (at: (v: any) => number) => {
    const a = at(c.local), b = at(c.remote);
    return a > b ? c.local : b > a ? c.remote : smaller();
  };
  if (!both) {
    // one side deleted it: only a snapshot is settled (the one that is there)
    if (kind === "playlist" && p[0] === "snapshot") return { value: c.inLocal ? c.local : c.remote };
    return undefined;
  }
  if (kind === "playlist" && p[0] === "snapshot") return { value: newer((v) => isNum(v?.at) ? v.at : 0) };
  if (kind === "playlist" && p[0] === "seen_mark") return { value: Math.max(Number(c.local) || 0, Number(c.remote) || 0) };
  if (kind === "tracks" && p.length === 3 && p[2] === "sc_card") return { value: newer((v) => isNum(v?.at) ? v.at : 0) };
  if (kind === "tracks" && p.length === 3 && p[2] === "bandcamp") {
    const v: any = clone(newer((x) => isNum(x?.at) ? x.at : 0));
    const no = [...new Set([...((c.local as any)?.no || []), ...((c.remote as any)?.no || [])].filter(isStr))].sort();
    if (isObj(v) && no.length) v.no = no;
    return { value: v };
  }
  if (kind === "files" && p.length === 3 && p[2] === "hint") return { value: smaller() };
  if (kind === "collection" && p[0] === "roots") return { value: smaller() };
  return undefined;
}

/** syncmerge.merge3 for one document with this codec's rules. `applicable`: whether a remote
 *  record could be used here now (see applicable()); a record this computer lacks and can't use
 *  passes through, and so does a carried one while this computer still has what it had. */
export function mergeDoc(doc: string, base: Flat | null, local: Flat, remote: Flat | null,
                         o: { applicable: (path: string[], value: unknown) => boolean; carry?: Carry; resolutions?: Map<FlatKey, Resolution> }): DocMerge {
  const kind = docKind(doc);
  if (!kind) throw new Error("not a sync document: " + doc);
  const loc: Flat = new Map(local), omitted = new Set<FlatKey>();
  for (const [k, sig] of o.carry || []) if (sigOf(loc.has(k), loc.get(k)) === sig) { loc.delete(k); omitted.add(k); }
  const passthrough: FlatKey[] = [];
  const r = merge3(base, loc, remote, {
    foreign: (k, p, v) => {
      const f = omitted.has(k) || !o.applicable(p, v);
      if (f) passthrough.push(k);
      return f;
    },
    resolve: (p, c) => autoResolve(kind, p, c),
    resolutions: o.resolutions,
  });
  return { ...r, passthrough };
}

/** The carry after a sync: each record applyDoc refused (and still in the document) with what
 *  this computer had (`local`: its records as encoded, before mergeDoc). Everything else is
 *  dropped: applied, gone from the document, or changed here since (then this computer's value
 *  is the newer one and was merged as a change). */
export function nextCarry(local: Flat, m: DocMerge, refused: Iterable<FlatKey>): Carry {
  const out: Carry = new Map();
  for (const k of refused) if (m.local.has(k)) out.set(k, sigOf(local.has(k), local.get(k)));
  return out;
}

// ---------------- applicable: can this computer use a record ----------------

export interface ApplyEnv extends CodecCtx {
  /** resolveKeys over the path keys of the documents being merged */
  resolved: Map<string, Resolved>;
  /** encodeAll's origins (the local path of a key this computer wrote) */
  origins?: Map<string, string>;
  /** a folder exists here (move targets) */
  isDir?: (abs: string) => boolean;
  /** the merged data of shared/playlists/<uid>, when it is here and valid (a playlist to add) */
  playlistData?: (uid: string) => Record<string, unknown> | null;
  /** the format of this computer's set of shortcuts: keysFormat(PREFS.keys); null or absent: no
   *  set yet, or one saved before formats (format 1: made format 2 when a key is applied to it,
   *  shortcuts.migrateKeys with this platform). A newer format's set takes no shared key. */
  keysLocal?: number | null;
  /** false: the document's shortcuts can't be read yet (normalizeKeys: whose they are isn't
   *  known); they pass through */
  keysOk?: boolean;
  /** a playlist document: its link at the version merged from (reconcileDoc), when there is one */
  urlWas?: unknown;
}
/** the path key a record of a tracks or files document is about (a file's record, a track's
 *  rejected file), else null */
function recordFileKey(doc: string, p: string[]): string | null {
  const kind = docKind(doc);
  if (kind === "files" && p[0] === "f" && p.length === 3) return p[1];
  if (kind === "tracks" && p[0] === "t" && p.length === 4 && p[2] === "rejected") return p[3];
  return null;
}
/** The path keys the moves journal (oldest first) took elsewhere, each with where its file is now
 *  (the end of its moves): every entry's `from`, unless a later entry brought a file back to it. */
export function movedAway(entries: { from: string; to: string }[]): Map<string, string> {
  const next = new Map<string, string>();
  for (const e of entries) { next.set(e.from, e.to); next.delete(e.to); }
  const out = new Map<string, string>();
  for (const k of next.keys()) {
    let to = next.get(k)!;
    for (let i = 0; i < 100 && next.has(to) && to !== k; i++) to = next.get(to)!;
    out.set(k, to);
  }
  return out;
}
const resolvedPath = (env: ApplyEnv, key: unknown): string | null => {
  if (!isStr(key)) return null;
  const r = env.resolved.get(key as string);
  return r && "path" in r ? r.path : null;
};
const libByUid = (st: AppState, uid: string) => (st.libraries || []).find((l) => l.uid === uid) || null;

/** Whether this computer can use a remote record now (else it passes through, see mergeDoc). */
export function applicable(doc: string, st: AppState, p: string[], v: unknown, env: ApplyEnv): boolean {
  const kind = docKind(doc);
  const dirOk = (k: unknown) => isStr(k) && !!resolveDir(k as string, env.roots, env.isDir || (() => false), env.platform);
  switch (kind) {
    case "settings":
      if (p.length === 1) return p[0] === "device" && isStr(v) && Object.prototype.hasOwnProperty.call(core.DEVICES, v as string);
      if (p[0] === "settings" && p.length === 2) return Object.prototype.hasOwnProperty.call(SETTING_OK, p[1]) && SETTING_OK[p[1]](v);
      if (p[0] === "prefs" && p.length === 2) return Object.prototype.hasOwnProperty.call(PREF_OK, p[1]) && PREF_OK[p[1]](v);
      if (p[0] === "prefs" && p[1] === "keys" && p.length === 3) {
        // format 2 everywhere (a set of this computer saved before formats is made format 2 when
        // a key goes in); a set of a newer DJ HQ here takes none, and keys whose writer isn't
        // known yet pass through
        if (p[2] === KEYS_V || !KEY_ID_RE.test(p[2]) || !isStr(v) || env.keysOk === false) return false;
        return (env.keysLocal ?? KEYS_FORMAT) === KEYS_FORMAT && sharedKeyOk(v);
      }
      return false;
    case "collection":
      if (p[0] === "roots" && p.length === 2) return env.roots.some((r) => r.uid === p[1]);
      if (p[0] === "playlists" && p.length === 2) return !!libByUid(st, p[1]) || !!(isUid(p[1]) && env.playlistData?.(p[1]));
      if (p[0] === "move_target" && p.length === 1) return dirOk(v);
      return false;
    case "tracks": {
      if (p[0] !== "t" || !TID.test(p[1] || "")) return false;
      if (p.length === 3 && p[2] === "pin") return isObj(v) && ((v as any).file === "" || !!resolvedPath(env, (v as any).file));
      if (p.length === 3 && p[2] === "match_ok") return !!resolvedPath(env, v);
      if (p.length === 4 && p[2] === "rejected") return !!resolvedPath(env, p[3]) || !!env.moved?.(p[3]);
      return p.length === 3 && TRACK_FIELDS.includes(p[2]) && p[2] !== "rejected";
    }
    case "files":
      if (p[0] !== "f" || p.length !== 3 || !FILE_FIELDS.includes(p[2])) return false;
      return p[2] === "hint" || !!resolvedPath(env, p[1]) || !!env.moved?.(p[1]);
    case "playlist": {
      const uid = doc.slice(doc.lastIndexOf("/") + 1);
      if (!libByUid(st, uid) || p.length !== 1 || !PLAYLIST_FIELDS.includes(p[0])) return false;
      return p[0] === "target" ? dirOk(v) : true;
    }
    default: return false;
  }
}

// ---------------- apply: records into the state ----------------

export interface Change { key: FlatKey; path: string[]; has: boolean; value?: unknown; }
export interface ApplyResult {
  applied: FlatKey[];
  /** records this computer can't use (carried: nextCarry) */
  refused: FlatKey[];
  /** for store.setPrefs (undefined deletes), null when no preference changed */
  prefs: Record<string, unknown> | null;
  /** libraries added / removed (the caller saves the state and rebuilds the view) */
  libraries: { added: string[]; removed: string[] };
}
/** The changes of one merged document for this computer: the toLocal and passthrough records of
 *  mergeDoc with their values in its `local`. */
export function changesOf(m: DocMerge): Change[] {
  const keys = [...new Set([...m.toLocal, ...m.passthrough])].sort();
  return keys.map((k) => ({ key: k, path: JSON.parse(k), has: m.local.has(k), ...(m.local.has(k) ? { value: m.local.get(k) } : {}) }));
}

/** Put records of one document into `st` (a copy the caller swaps in: core.replaceState) and
 *  the preference patch; what can't be used here is refused (and carried by the caller). The
 *  values were validated (validateDoc) when the document was read. `merged`: the document's
 *  merged data for this computer (the playlist order). */
export function applyDoc(doc: string, st: AppState, prefs: Record<string, unknown>, changes: Change[], env: ApplyEnv, merged?: Record<string, unknown>): ApplyResult {
  const kind = docKind(doc);
  const res: ApplyResult = { applied: [], refused: [], prefs: null, libraries: { added: [], removed: [] } };
  if (!kind || kind === "machine") { res.refused = changes.map((c) => c.key); return res; }
  const ok = (c: Change) => res.applied.push(c.key);
  const no = (c: Change) => res.refused.push(c.key);
  const pathForSet = (key: unknown): string | null => {
    const p = resolvedPath(env, key);
    if (p && isStr(key)) {
      const own = pathKey(p, env.roots, env.platform);
      if (own !== key) env.aliases.set(key as string, p); else env.aliases.delete(key as string);
    }
    return p;
  };
  const pathForDelete = (key: unknown): string | null => {
    if (!isStr(key)) return null;
    return env.origins?.get(key as string) ?? env.aliases.get(key as string) ?? resolvedPath(env, key) ?? keyPath(key as string, env.roots, env.platform);
  };
  /** another computer moved the file of this key (the moves journal) and deleted what was recorded
   *  under the old key, but the move hasn't reached this computer: the file is still at the old
   *  place here and not at the new one (the cloud client is still on it, or this computer's copy
   *  isn't the one in the cloud). What it has stays: the music side takes it along when the file
   *  moves here; the base keeps the record, so the deletion is found again (reconcileDoc). */
  const moveWaits = (key: unknown): boolean => {
    if (!isStr(key) || !env.moved) return false;
    const to = env.moved(key as string);
    return !!to && !!resolvedPath(env, key) && !resolvedPath(env, to);
  };
  const settingsObj = (): any => st.settings || (st.settings = {});
  /** this computer's set as format 2 (a set saved before formats as shortcuts.migrateKeys
   *  rewrites it here), the shared keys go in as they are */
  const keysPatch = (): Record<string, unknown> => {
    if (!res.prefs) res.prefs = {};
    if (!isObj(res.prefs.keys)) {
      const set = migrateKeys(isObj(prefs.keys) ? { ...(prefs.keys as object) } : {}, env.platform || process.platform).keys as Record<string, unknown>;
      res.prefs.keys = set;
    }
    return res.prefs.keys as Record<string, unknown>;
  };

  /** the snapshots as they were before these changes (a new link and its snapshot come together) */
  const had = new Map((st.libraries || []).map((l) => [l.id, l.playlist]));

  for (const c of changes) {
    const p = c.path;
    // what can't be used here stays as it is (deleting what this computer can't see is fine)
    if (c.has && !applicable(doc, st, p, c.value, env)) { no(c); continue; }
    try {
      if (kind === "settings") {
        if (p[0] === "device") { if (c.has) st.device = c.value as string; ok(c); }
        else if (p[0] === "settings" && p.length === 2 && (SHARED_SETTINGS as readonly string[]).includes(p[1])) {
          const mine = p[1] === "cue_template_libs" && isObj(settingsObj()[p[1]]) ? localTemplates(st, settingsObj()[p[1]]) : {};   // this computer's own stay
          if (c.has) settingsObj()[p[1]] = clone(c.value); else delete settingsObj()[p[1]];
          if (Object.keys(mine).length) settingsObj()[p[1]] = { ...(isObj(settingsObj()[p[1]]) ? settingsObj()[p[1]] : {}), ...mine };
          ok(c);
        } else if (p[0] === "prefs" && p.length === 2 && (SHARED_PREFS as readonly string[]).includes(p[1])) {
          if (!res.prefs) res.prefs = {};
          res.prefs[p[1]] = c.has ? clone(c.value) : undefined;
          ok(c);
        } else if (p[0] === "prefs" && p[1] === "keys" && p.length === 3 && p[2] !== KEYS_V && KEY_ID_RE.test(p[2])) {
          // into this computer's set (format 2, keysPatch) as the documents have it; nothing (not
          // even a deletion) from a set that can't be read yet, nor into a newer DJ HQ's set here
          if (env.keysOk === false || (env.keysLocal ?? KEYS_FORMAT) !== KEYS_FORMAT) { no(c); continue; }
          const kp = keysPatch();
          if (c.has) kp[p[2]] = c.value as string;
          else delete kp[p[2]];
          ok(c);
        } else no(c);
      } else if (kind === "collection") {
        if (p[0] === "roots") ok(c);   // a label: the documents' own
        else if (p[0] === "move_target") {
          const coll = st.collection || (st.collection = { roots: [] });
          if (c.has) coll.move_target = resolveDir(c.value as string, env.roots, env.isDir || (() => false), env.platform)!;
          else delete coll.move_target;
          ok(c);
        } else if (p[0] === "playlists" && p.length === 2) {
          const uid = p[1], lib = libByUid(st, uid);
          if (c.has) {
            if (!lib) {
              const d = env.playlistData?.(uid);
              if (!d) { no(c); continue; }
              const nl = libraryFrom("", uid, d, env);
              Object.assign(nl, core.newLibIds(st, core.libraryKey(nl)));
              st.libraries.push(nl);
              if (!st.active) st.active = nl.id;
              res.libraries.added.push(nl.id);
            }
            ok(c);
          } else {
            if (lib) {
              if (st.libraries.length <= 1) { no(c); continue; }   // the last playlist stays (as libraryOp)
              core.rememberRemoved(st, lib);
              st.libraries = st.libraries.filter((l) => l !== lib);
              if (st.active === lib.id) st.active = st.libraries[0]?.id ?? null;
              res.libraries.removed.push(lib.id);
            }
            ok(c);
          }
        } else no(c);
      } else if (kind === "playlist") {
        const lib = libByUid(st, doc.slice(doc.lastIndexOf("/") + 1));
        if (!lib) { no(c); continue; }
        if (p[0] === "url") {
          // this computer's short link stays where the folder only has the playlist's address without access
          const url = c.has ? (c.value as string) : "";
          const keep = c.has && isShortLink(lib.url) && !hasSecret(url) && samePlaylist(had.get(lib.id), env.urlWas, env.playlistData?.(lib.uid!), url);
          if (!keep) lib.url = c.has ? keepSecrets(url, lib.url) : "";
          ok(c);
        }
        else if (p[0] === "snapshot") {
          if (c.has) { const v: any = c.value; lib.playlist = keepSecrets(playlistIn(clone(v.playlist)), lib.playlist); lib.snap_at = v.at || 0; }
          else { lib.playlist = null; delete lib.snap_at; }
          ok(c);
        } else if (p[0] === "source") { if (c.has) lib.source = c.value as Library["source"]; else delete lib.source; ok(c); }
        else if (p[0] === "seen_mark") { if (c.has) lib.seen_mark = c.value as number; else delete lib.seen_mark; ok(c); }
        else if (p[0] === "target") {
          if (c.has) lib.target = resolveDir(c.value as string, env.roots, env.isDir || (() => false), env.platform)!;
          else delete lib.target;
          ok(c);
        } else no(c);
      } else if (kind === "tracks") {
        const id = p[1], field = p[2];
        if (field === "pin") {
          if (c.has) {
            const v: any = c.value, fp = v.file === "" ? "" : pathForSet(v.file);
            if (fp === null) { no(c); continue; }
            st.assigned[id] = fp;
            if (v.by_hand && fp) st.by_hand[id] = true; else delete st.by_hand[id];
          } else { delete st.assigned[id]; delete st.by_hand[id]; }
          ok(c);
        } else if (field === "rejected" && p.length === 4) {
          const list = Array.isArray(st.rejected[id]) ? [...st.rejected[id]] : [];
          if (c.has) {
            const fp = pathForSet(p[3]);
            if (!fp) { no(c); continue; }
            if (!list.includes(fp)) list.push(fp);
          } else {
            if (moveWaits(p[3])) { no(c); continue; }
            const fp = pathForDelete(p[3]);
            const i = fp ? list.findIndex((x) => cmpPath(x, env.platform) === cmpPath(fp, env.platform)) : -1;
            if (i >= 0) list.splice(i, 1);
          }
          if (list.length) st.rejected[id] = list; else delete st.rejected[id];
          ok(c);
        } else if (field === "match_ok") {
          if (c.has) { const fp = pathForSet(c.value); if (!fp) { no(c); continue; } st.match_ok[id] = fp; }
          else delete st.match_ok[id];
          ok(c);
        } else {
          const maps: Record<string, string> = { override: "overrides", edit: "edits", na: "na", dl_dead: "dl_dead", bandcamp: "bandcamp", sc_card: "sc_card" };
          const m = maps[field];
          if (!m) { no(c); continue; }
          const map: any = (st as any)[m] || ((st as any)[m] = {});
          if (c.has) map[id] = keepSecrets(clone(c.value), map[id]);
          else delete map[id];
          ok(c);
        }
      } else if (kind === "files") {
        const key = p[1], field = p[2];
        if (!c.has && moveWaits(key)) { no(c); continue; }
        if (field === "hint") { ok(c); continue; }   // the documents' own
        const fp = c.has ? pathForSet(key) : pathForDelete(key);
        if (!fp) { if (c.has) no(c); else ok(c); continue; }
        const x = xkey(fp);
        const cuesM: any = (st as any).cues || ((st as any).cues = {}), gridsM: any = (st as any).grids || ((st as any).grids = {});
        // values as the document has them (validateDoc checked every field DJ HQ reads; a newer
        // DJ HQ's extra fields stay, or this computer would write them away again)
        if (field === "found") { if (c.has) st.found[x] = keepSecrets(foundIn(clone(c.value)), st.found[x]) as any; else delete st.found[x]; }
        else if (field === "no_sc") { const m = st.no_sc || (st.no_sc = {}); if (c.has) m[x] = clone(c.value) as any; else delete m[x]; }
        else if (field === "edit") { if (c.has) st.edits[x] = clone(c.value) as any; else delete st.edits[x]; }
        else if (field === "cues") { if (c.has) cuesM[fp] = clone(c.value); else delete cuesM[fp]; }
        else if (field === "grid") { if (c.has) gridsM[fp] = clone(c.value); else delete gridsM[fp]; }
        else { no(c); continue; }
        ok(c);
      } else no(c);
    } catch { no(c); }
  }
  // the playlists in the documents' order (the ones the index doesn't name keep their place, last)
  if (kind === "collection" && merged && isObj(merged.playlists)) {
    const pos = new Map<string, number>();
    for (const [u, v] of Object.entries(merged.playlists as Record<string, any>)) if (isObj(v) && isNum(v.pos)) pos.set(u, v.pos);
    const order = st.libraries.map((l, i) => ({ l, i, p: l.uid && pos.has(l.uid) ? pos.get(l.uid)! : Infinity }));
    order.sort((a, b) => a.p - b.p || a.i - b.i);
    st.libraries = order.map((x) => x.l);
  }
  return res;
}

/** a playlist as a document has it (its tracks' ids numbers) as the code works on it */
const playlistIn = <T>(pl: T): T => isObj(pl) && Array.isArray((pl as any).tracks) ? { ...(pl as any), tracks: (pl as any).tracks.map(trackIn) } : pl;

/** A library made from a shared playlist document (the playlist index named one this computer
 *  hasn't got). */
function libraryFrom(id: string, uid: string, d: Record<string, any>, env: ApplyEnv): Library {
  const lib: Library = { id, uid, dir: "", url: isStr(d.url) ? d.url : "", playlist: null };
  if (isStr(d.source)) lib.source = d.source as Library["source"];
  if (isObj(d.snapshot)) { lib.playlist = playlistIn(clone(d.snapshot.playlist)) ?? null; if (isNum(d.snapshot.at)) lib.snap_at = d.snapshot.at; }
  if (isNum(d.seen_mark)) lib.seen_mark = d.seen_mark;
  if (isStr(d.target)) { const t = resolveDir(d.target, env.roots, env.isDir || (() => false), env.platform); if (t) lib.target = t; }
  return lib;
}

// ---------------- one SoundCloud playlist, once ----------------

export interface SamePlaylists {
  /** uids that give way -> the uid every computer keeps */
  uids: Map<string, string>;
  /** kept uids (in the folder) a library of this computer takes over in this round */
  adopted: Set<string>;
  /** this computer's libraries joined into another: gone id -> kept id */
  joined: Map<string, string>;
  /** the joins this computer made itself (a uid another computer took out isn't one): the uid that
   *  gave way -> the kept one, and the library ids (with their former_ids) it had here before the
   *  join, so its originals' (whichever library the join kept). What unjoinLate needs, should the
   *  kept one's link turn out to be another */
  took: Map<string, { kept: string; ids: string[] }>;
}
/** title and track ids of a snapshot with tracks, else null: what tells playlists without a link key apart */
function signature(p: any): string | null {
  const ids = Array.isArray(p?.tracks) ? [...new Set<string>(p.tracks.map((t: any) => String(t.id)))].sort() : [];
  return ids.length ? JSON.stringify([p.title, ids]) : null;
}
/** a phone app's short link: it says nothing about its playlist, and may carry a secret */
const isShortLink = (u: string) => isPrivateLink(u) && !core.scSecret(u);
/** Is the folder's address `url` the playlist behind this computer's short link? By the address
 *  known of it: its snapshot's (`mine`), else the folder's at the last sync (`before`). With neither
 *  (the first address this computer ever sees): the folder's snapshot (`there`) has the same title
 *  and every track of `mine`. One track less and it may be another playlist: its link is taken, or
 *  this computer would show the new tracks and go on reading the old playlist. */
function samePlaylist(mine: Library["playlist"] | undefined, before: unknown, there: any, url: string): boolean {
  const key = core.playlistKey(url);
  const was = core.playlistKey(mine?.url) ?? core.playlistKey(isStr(before) ? before as string : "");
  if (!key || was) return !!key && was === key;
  const theirs = there?.snapshot?.playlist;
  const ids = new Set<string>((theirs?.tracks || []).map((t: any) => String(t.id)));
  return !!mine && mine.tracks.length > 0 && mine.title === theirs?.title && mine.tracks.every((t) => ids.has(t.id));
}
/** The uids that name the same playlist, in groups of two or more (each sorted): the same link key
 *  (core.playlistKey); one without a key goes to the only keyed group with its title and tracks, or
 *  with the other keyless ones that have them. */
function sameGroups(members: string[], lib: (uid: string) => Library | undefined, doc: (uid: string) => any): string[][] {
  const keyed = new Map<string, { uids: string[]; sigs: Set<string> }>();
  const keyless: { uid: string; sigs: string[] }[] = [];
  for (const uid of members) {
    const l = lib(uid), d = doc(uid);
    const here = l ? core.libraryKey(l) : null;
    const there = d ? core.libraryKey({ url: d.url, playlist: d.snapshot?.playlist }) : null;
    if (here && there && here !== there) continue;   // its link is changing: not known which playlist it is now
    const sigs = [l?.playlist, d?.snapshot?.playlist].map(signature).filter((x): x is string => !!x);
    const key = here ?? there;
    if (!key) { keyless.push({ uid, sigs }); continue; }
    const g = keyed.get(key) || { uids: [], sigs: new Set<string>() };
    g.uids.push(uid);
    for (const x of sigs) g.sigs.add(x);
    keyed.set(key, g);
  }
  let loose: { uids: string[]; sigs: Set<string> }[] = [];
  for (const m of keyless) {
    const hits = [...keyed.values()].filter((g) => m.sigs.some((x) => g.sigs.has(x)));
    if (hits.length === 1) hits[0].uids.push(m.uid);
    if (hits.length) continue;   // more than one: which one it is isn't known
    const near = loose.filter((g) => m.sigs.some((x) => g.sigs.has(x)));
    loose = [...loose.filter((g) => !near.includes(g)),
             { uids: [m.uid, ...near.flatMap((g) => g.uids)], sigs: new Set([...m.sigs, ...near.flatMap((g) => [...g.sigs])]) }];
  }
  return [...keyed.values(), ...loose].map((g) => g.uids.sort()).filter((g) => g.length > 1);
}
/** this computer's libraries of one playlist made one, in `st`: `from` is the winner's document when
 *  this computer didn't have the winner uid (one more source for what the library holds) */
function joinLibraries(st: AppState, mine: Library[], winner: string, from: Library | null, joined: Map<string, string>): void {
  const num = (l: Library) => { const m = /^lib(\d+)$/.exec(l.id); return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER; };
  const into = mine.find((l) => l.dir) ?? [...mine].sort((a, b) => num(a) - num(b))[0];
  const won = mine.find((l) => l.uid === winner);
  const sources = [...new Set([...(won ? [won] : []), into, ...mine])];
  const others = [...(from ? [from] : []), ...sources.filter((l) => l !== into)];
  const gone = mine.filter((l) => l !== into);

  // a link with a secret first, then a phone app's short link (it may carry one): neither is given up
  // for the same address without access
  if (!core.scSecret(into.url)) {
    const better = others.find((l) => core.scSecret(l.url))
      ?? (isShortLink(into.url) ? undefined : others.find((l) => isShortLink(l.url)) ?? others.find((l) => core.playlistKey(l.url)));
    if (better) into.url = better.url;
  }
  let newest = into;
  for (const l of others) if (l.playlist && (!newest.playlist || (l.snap_at || 0) > (newest.snap_at || 0))) newest = l;
  if (newest !== into) {
    into.playlist = keepSecrets(newest.playlist, into.playlist);
    if (newest.snap_at !== undefined) into.snap_at = newest.snap_at; else delete into.snap_at;
  }
  const seen = Math.max(0, ...[into, ...others].map((l) => l.seen_mark || 0));
  if (seen) into.seen_mark = seen;
  if (mine.some((l) => l.acq_init)) into.acq_init = true;
  if (mine.some((l) => l.files_pending)) into.files_pending = true;
  const target = sources.find((l) => l.target !== undefined)?.target ?? from?.target;
  if (target !== undefined) into.target = target;
  const aiff = Object.assign({}, ...gone.map((l) => l.aiff_from || {}), into.aiff_from || {});
  if (Object.keys(aiff).length) into.aiff_from = aiff;
  into.uid = winner;
  if (!gone.length) return;

  for (const l of gone) core.keepFolders(st, l);
  into.former_ids = [...new Set([...(into.former_ids || []), ...gone.flatMap((l) => [l.id, ...(l.former_ids || [])])])];
  st.retired_ids = [...new Set([...(st.retired_ids || []), ...into.former_ids])];
  const goneIds = new Set(gone.map((l) => l.id));
  const acquired: AppState["acquired"] = {}, moved: [string, AppState["acquired"][string]][] = [];
  for (const [k, v] of Object.entries(st.acquired || {})) {
    const c = k.indexOf(":");
    if (goneIds.has(k.slice(0, c))) moved.push([into.id + k.slice(c), v]); else acquired[k] = v;
  }
  for (const [k, v] of moved) if (!(k in acquired)) acquired[k] = v;
  st.acquired = acquired;   // a new object: the one before may be the live state's (sync.stateCopy)
  const at = st.libraries.indexOf(mine[0]);
  const rest = st.libraries.filter((l) => !mine.includes(l));
  rest.splice(at, 0, into);
  st.libraries = rest;
  if (st.active && goneIds.has(st.active)) st.active = into.id;
  for (const l of gone) joined.set(l.id, into.id);
}

/** The same SoundCloud playlist is in DJ HQ once, with one uid on every computer: the uids that name
 *  it (this computer's libraries and the folder's playlist index) are joined into one. The uid that
 *  stays: the smallest the folder's index names, else the smallest here that another computer isn't
 *  deleting (one this computer synced and the folder no longer names: the merge is about to remove
 *  it). While a document of a group can't be read, only the uids another computer already took out
 *  of the index are joined (the merge would delete them). `base` / `remote`: the collection document's
 *  data. `apart`: uids left out this time (those unjoinLate just brought back, and those a conflicted
 *  copy of whose document names another playlist). Changes `st`
 *  (this computer's libraries); what reconcileDoc and sync.ts have to know of it is returned. */
export function joinSame(st: AppState, i: { base: Record<string, unknown> | null; remote: Record<string, unknown> | null; env: ApplyEnv; apart?: Set<string> }): SamePlaylists {
  const out: SamePlaylists = { uids: new Map(), adopted: new Set(), joined: new Map(), took: new Map() };
  const index = (d: any): Record<string, unknown> => isObj(d?.playlists) ? d.playlists : {};
  const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const named = index(i.remote), before = index(i.base);
  const local = new Map((st.libraries || []).filter((l) => isUid(l.uid) && syncsLibrary(l)).map((l) => [l.uid!, l]));
  const doc = (uid: string): any => i.env.playlistData?.(uid) ?? null;
  /** in the index this computer synced, gone from the folder's: another computer took it out */
  const takenOut = (u: string) => has(before, u) && !has(named, u);
  const members = [...new Set([...local.keys(), ...Object.keys(named).filter((u) => isUid(u) && doc(u))])].filter((u) => !i.apart?.has(u)).sort();
  for (let group of sameGroups(members, (u) => local.get(u), doc)) {
    // a document the index names that can't be read now (the cloud is still downloading it) may bring
    // another link: the next round looks again (sync.ts gives null too for one it put there itself
    // meanwhile). One another computer already took out can't wait: the merge would delete it here,
    // with its link and originals, so those go into the smallest uid the index names now
    if (group.some((u) => has(named, u) && !doc(u))) {
      const dropped = group.filter(takenOut);
      if (!dropped.length) continue;
      group = [group.find((u) => has(named, u))!, ...dropped];
    }
    // (a winner this computer hasn't got is a member for its document: never one that can't be read)
    const winner = group.find((u) => has(named, u)) ?? group.find((u) => local.has(u) && !(i.remote && has(before, u)));
    if (!winner) continue;   // another computer is deleting every one of them
    for (const u of group) if (u !== winner) out.uids.set(u, winner);
    const mine = (st.libraries || []).filter((l) => !!l.uid && group.includes(l.uid));
    if (!mine.length) continue;
    const adopt = !local.has(winner) && has(named, winner);
    // before the join, which renames and merges the libraries
    const held = group.filter((u) => u !== winner && !takenOut(u))
      .map((u) => [u, mine.filter((l) => l.uid === u).flatMap((l) => [l.id, ...(l.former_ids || [])])] as const);
    joinLibraries(st, mine, winner, adopt ? libraryFrom("", winner, doc(winner), i.env) : null, out.joined);
    if (adopt) out.adopted.add(winner);
    for (const [u, ids] of held) out.took.set(u, { kept: winner, ids });
  }
  return out;
}

/** a join this computer made (SamePlaylists.took), as src/sync.ts keeps it for a while */
export interface JoinRecord {
  gone: string; kept: string;
  /** core.libraryKey of the kept library right after the join */
  key: string;
  ids: string[];
  /** when (ms) */
  at: number;
}
/** is a playlist document's link another playlist's than `key` (core.libraryKey)? */
export function namesAnother(d: any, key: string): boolean {
  const k = isStr(d?.url) ? core.playlistKey(d.url) : null;
  return !!k && k !== key;
}
/** A join made before another computer's change of the kept playlist's link arrived: the playlist
 *  that gave way comes back, before the kept one takes that link (or the old one would be in DJ HQ
 *  no more). `docs(uid)`: the versions of that playlist's document the folder has now (its own and
 *  its conflicted copies). Changes `st`; answers the records that still stand. */
export function unjoinLate(st: AppState, records: JoinRecord[], docs: (uid: string) => any[]): JoinRecord[] {
  return records.filter((r) => {
    const kept = libByUid(st, r.kept);
    // gone, its link changed here (deliberate), or the playlist that gave way is here again
    if (!kept || core.libraryKey(kept) !== r.key || libByUid(st, r.gone) || st.libraries.some((l) => l !== kept && core.libraryKey(l) === r.key)) return false;
    if (!docs(r.kept).some((d) => namesAnother(d, r.key))) return true;
    // the ids of the copies that gave way here: their originals are the returned playlist's again
    const theirs = new Set(records.filter((x) => x.kept === r.kept && x.key === r.key).flatMap((x) => x.ids));
    const former = (kept.former_ids || []).filter((id) => !theirs.has(id));
    const moved = (kept.former_ids || []).filter((id) => theirs.has(id));
    let ids: Pick<Library, "id" | "former_ids" | "aiff_from"> & Partial<Pick<Library, "dir" | "dirs" | "subfolders">>;
    if (theirs.has(kept.id)) {
      // the join kept a library of theirs: it goes back with them and its old folders, which its
      // backups' old keys mean, and the kept playlist takes up its own id again (a new one where it
      // had none here; its own folders are in AppState.backups_of)
      const was = kept.id;
      ids = { id: was, dir: kept.dir, ...(kept.dirs ? { dirs: kept.dirs } : {}), ...(kept.subfolders ? { subfolders: true } : {}) };
      kept.dir = "";
      delete kept.dirs;
      delete kept.subfolders;
      kept.id = former.shift() ?? core.newLibIds(st, null).id;
      if (st.active === was) st.active = kept.id;
      const acquired = { ...st.acquired };   // a new object: the one before may be the live state's (sync.stateCopy)
      for (const [k, v] of Object.entries(st.acquired || {})) if (k.startsWith(was + ":")) acquired[kept.id + k.slice(was.length)] ??= v;
      st.acquired = acquired;
    } else ids = core.newLibIds(st, r.key);
    const back: Library = { dir: "", ...ids, uid: r.gone, url: kept.url, playlist: clone(kept.playlist) };
    if (kept.source !== undefined) back.source = kept.source;
    if (kept.snap_at !== undefined) back.snap_at = kept.snap_at;
    if (kept.seen_mark !== undefined) back.seen_mark = kept.seen_mark;
    if (kept.target !== undefined) back.target = kept.target;
    if (kept.aiff_from) back.aiff_from = { ...back.aiff_from, ...kept.aiff_from };
    if (moved.length) back.former_ids = [...new Set([...(back.former_ids || []), ...moved])];
    if (former.length) kept.former_ids = former; else delete kept.former_ids;
    const at = st.libraries.indexOf(kept) + 1;
    st.libraries = [...st.libraries.slice(0, at), back, ...st.libraries.slice(at)];
    return false;
  });
}

// ---------------- validation of documents from the cloud folder ----------------

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/** A document read from the cloud folder is not trusted: anything not DJ HQ's shape throws
 *  {code: "sync_invalid", vars: {doc, what}}. Unknown keys (a newer DJ HQ's) are allowed and
 *  carried; values a known key can't take are allowed too and not used (applicable). What a
 *  page could run or a path could reach is refused: keys outside a folder ("..", absolute),
 *  links that aren't https SoundCloud links where pages put them into click handlers, track ids
 *  that aren't numbers, prototype keys. */
export function validateDoc(doc: string, data: unknown): void {
  const kind = docKind(doc);
  const bad = (what: string) => core.appError("sync_invalid", `a document in the sync folder is damaged or not one DJ HQ wrote (${doc}: ${what})`, { doc, what });
  if (!kind) throw bad("doc");
  if (!isObj(data)) throw bad("data");
  let nodes = 0;
  const walk = (v: unknown, depth: number, at: string) => {
    if (++nodes > 2_000_000 || depth > 24) throw bad(at + " (too large)");
    if (typeof v === "string") { if (v.length > 1_000_000) throw bad(at); return; }
    if (typeof v === "number") { if (!Number.isFinite(v)) throw bad(at); return; }
    if (v === null || typeof v === "boolean") return;
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, depth + 1, at + "[" + i + "]")); return; }
    if (typeof v === "object") {
      for (const k of Object.keys(v as object)) {
        if (FORBIDDEN_KEYS.has(k)) throw bad(at + "." + k);
        walk((v as any)[k], depth + 1, at + "." + k);
      }
      return;
    }
    throw bad(at);
  };
  walk(data, 0, "data");
  const d: any = data;
  try {
    if (kind === "settings") {
      if (d.settings !== undefined && !isObj(d.settings)) throw bad("settings");
      if (d.prefs !== undefined && !isObj(d.prefs)) throw bad("prefs");
      if (d.device !== undefined && !isStr(d.device)) throw bad("device");
      if (isObj(d.prefs) && d.prefs.keys !== undefined) {
        if (!isObj(d.prefs.keys)) throw bad("prefs.keys");
        for (const [id, c] of Object.entries(d.prefs.keys)) {
          if (id === KEYS_V) { if (!Number.isInteger(c) || (c as number) < 1 || (c as number) > 1000) throw bad("prefs.keys." + id); continue; }
          if (!KEY_ID_RE.test(id) || !isStr(c) || (c as string).length > 80) throw bad("prefs.keys." + id);
        }
      }
    } else if (kind === "collection") {
      if (d.roots !== undefined) {
        if (!isObj(d.roots)) throw bad("roots");
        for (const [u, r] of Object.entries(d.roots as Record<string, any>)) {
          if (!isUid(u) || !isObj(r)) throw bad("roots." + u);
          if (r.label !== undefined && (!isStr(r.label) || r.label.length > 255 || /[\u0000-\u001f]/.test(r.label))) throw bad("roots." + u + ".label");
        }
      }
      if (d.playlists !== undefined) {
        if (!isObj(d.playlists)) throw bad("playlists");
        for (const [u, r] of Object.entries(d.playlists as Record<string, any>)) if (!isUid(u) || !isObj(r) || (r.pos !== undefined && !isNum(r.pos))) throw bad("playlists." + u);
      }
      if (d.move_target !== undefined && !pathKeyOk(d.move_target)) throw bad("move_target");
    } else if (kind === "playlist") {
      if (d.url !== undefined && (!isStr(d.url) || !scLinkOk(d.url) || /[\s'"`<>\\]/.test(d.url))) throw bad("url");
      if (d.source !== undefined && !isStr(d.source)) throw bad("source");
      if (d.snapshot !== undefined) {
        if (!isObj(d.snapshot) || !isNum(d.snapshot.at)) throw bad("snapshot");
        checkPlaylist(d.snapshot.playlist, "snapshot.playlist");
        if (!scLinkOk(d.snapshot.playlist?.url)) throw bad("snapshot.playlist.url");
        if (d.snapshot.playlist === null || d.snapshot.playlist === undefined) throw bad("snapshot.playlist");
      }
      if (d.seen_mark !== undefined && !isNum(d.seen_mark)) throw bad("seen_mark");
      if (d.target !== undefined && !pathKeyOk(d.target)) throw bad("target");
    } else if (kind === "tracks") {
      if (d.t !== undefined && !isObj(d.t)) throw bad("t");
      for (const [id, r] of Object.entries((d.t || {}) as Record<string, any>)) {
        const w = "t." + id;
        if (!TID.test(id) || !isObj(r)) throw bad(w);
        if (r.pin !== undefined && (!isObj(r.pin) || !(r.pin.file === "" || fileKeyOk(r.pin.file)) || (r.pin.by_hand !== undefined && r.pin.by_hand !== true))) throw bad(w + ".pin");
        if (r.rejected !== undefined) {
          if (!isObj(r.rejected)) throw bad(w + ".rejected");
          for (const [k, v] of Object.entries(r.rejected)) if (!fileKeyOk(k) || v !== true) throw bad(w + ".rejected");
        }
        if (r.match_ok !== undefined && !fileKeyOk(r.match_ok)) throw bad(w + ".match_ok");
        if (r.override !== undefined && r.override !== "have" && r.override !== "missing") throw bad(w + ".override");
        if (r.edit !== undefined) checkEdit(r.edit, w + ".edit");
        if (r.na !== undefined && (!isObj(r.na) || !isStr(r.na.sig) || !isNum(r.na.at))) throw bad(w + ".na");
        if (r.dl_dead !== undefined && (!isObj(r.dl_dead) || !isNum(r.dl_dead.at) || !Array.isArray(r.dl_dead.urls) || !r.dl_dead.urls.every(safeLink))) throw bad(w + ".dl_dead");
        if (r.bandcamp !== undefined) {
          const b = r.bandcamp;
          if (!isObj(b) || !isNum(b.at) || !isStr(b.sig) || (b.v !== undefined && !isNum(b.v)) || (b.url !== undefined && !httpsLink(b.url))
              || (b.title !== undefined && !isStr(b.title)) || (b.free !== undefined && b.free !== true)
              || (b.no !== undefined && !(Array.isArray(b.no) && b.no.every(isStr)))) throw bad(w + ".bandcamp");
        }
        if (r.sc_card !== undefined && (!isObj(r.sc_card) || !httpsLink(r.sc_card.url) || !isStr(r.sc_card.title) || !isNum(r.sc_card.at))) throw bad(w + ".sc_card");
      }
    } else if (kind === "files") {
      if (d.f !== undefined && !isObj(d.f)) throw bad("f");
      for (const [k, r] of Object.entries((d.f || {}) as Record<string, any>)) {
        const w = "f." + k;
        if (!fileKeyOk(k) || !isObj(r)) throw bad(w);
        if (r.hint !== undefined && (!isObj(r.hint) || (r.hint.size !== undefined && !isNum(r.hint.size)) || (r.hint.dur !== undefined && !isNum(r.hint.dur)))) throw bad(w + ".hint");
        if (r.found !== undefined) checkFound(r.found, w + ".found");
        if (r.no_sc !== undefined && (!isObj(r.no_sc) || !isNum(r.no_sc.at))) throw bad(w + ".no_sc");
        if (r.edit !== undefined) checkEdit(r.edit, w + ".edit");
        if (r.cues !== undefined && (!Array.isArray(r.cues) || r.cues.length > 200 || !r.cues.every(cueOk))) throw bad(w + ".cues");
        if (r.grid !== undefined && (!isObj(r.grid) || !(Number(r.grid.bpm) >= 40 && Number(r.grid.bpm) <= 300) || !isNum(r.grid.ms))) throw bad(w + ".grid");
      }
    } else if (kind === "moves") {
      // the form only: an entry that isn't one (cleanMoveEntry) is left out when the journal is
      // read and dropped when it is written again, never a reason to refuse the others
      if (d.m !== undefined && !isObj(d.m)) throw bad("m");
      for (const [id, e] of Object.entries((d.m || {}) as Record<string, any>))
        if (!/^[a-z0-9-]{1,80}$/.test(id) || !isObj(e)) throw bad("m." + id);
    } else if (kind === "machine") {
      if (!isStr(d.name) || d.name.length > 255 || !isStr(d.platform) || d.platform.length > 32) throw bad("name");
      if (d.roots !== undefined) {
        if (!isObj(d.roots)) throw bad("roots");
        for (const [u, r] of Object.entries(d.roots as Record<string, any>)) {
          if (!isUid(u)) throw bad("roots." + u);
          if (r === null) continue;
          if (!isObj(r) || !isStr(r.path) || r.path.length > 4096 || r.path.includes("\0")) throw bad("roots." + u);
          if (r.cloud !== undefined && !cloudRefOk(r.cloud)) throw bad("roots." + u + ".cloud");
        }
      }
      if (d.inbox_dir !== undefined && (!isStr(d.inbox_dir) || !d.inbox_dir || d.inbox_dir.length > 4096 || d.inbox_dir.includes("\0"))) throw bad("inbox_dir");
      if (d.inbox_cloud !== undefined && !cloudRefOk(d.inbox_cloud)) throw bad("inbox_cloud");
      if (d.capabilities !== undefined && (!isObj(d.capabilities) || !Object.values(d.capabilities).every((x) => typeof x === "boolean"))) throw bad("capabilities");
      if (d.synced !== undefined) {
        if (!isObj(d.synced) || Object.keys(d.synced).length > SYNCED_MAX) throw bad("synced");
        for (const [k, v] of Object.entries(d.synced as Record<string, unknown>))
          if (!docKind(k) || docKind(k) === "machine" || !isStr(v) || !VID_RE.test(v as string)) throw bad("synced");
      }
    }
  } catch (e: any) {
    if (e?.code === "config_invalid") throw bad(String(e?.vars?.what || "data"));
    throw e;
  }
}
/** a place in a cloud drive as a machine document gives it: {provider, rel} (rel "" = the drive's top) */
function cloudRefOk(c: any): boolean {
  return isObj(c) && isStr(c.provider) && /^[a-z-]{1,32}$/.test(c.provider)
    && isStr(c.rel) && (c.rel === "" || (relKeyOk(c.rel) && !c.rel.includes("\\")));
}
/** one cue as core.cleanCues keeps it (checked, not rebuilt: the document's value is applied as it is) */
function cueOk(c: any): boolean {
  if (!isObj(c) || !isNum(c.ms) || c.ms < 0 || (c.kind !== "hot" && c.kind !== "memory")) return false;
  if (c.kind === "hot" && !(Number.isInteger(c.slot) && c.slot >= 0 && c.slot < 8)) return false;
  if (c.out !== undefined && c.out !== null && !(isNum(c.out) && c.out > c.ms)) return false;
  if (c.comment !== undefined && !(isStr(c.comment) && c.comment.length <= 255)) return false;
  if (c.color !== undefined && !(isStr(c.color) && /^#[0-9a-f]{6}$/i.test(c.color))) return false;
  if (c.rb_color !== undefined && c.rb_color !== null && !(Array.isArray(c.rb_color) && c.rb_color.length === 2 && c.rb_color.every(Number.isInteger))) return false;
  return c.active === undefined || typeof c.active === "boolean";
}
/** a link a page may open: http(s), nothing that could end an attribute */
const safeLink = (u: unknown) => isStr(u) && (u as string).length <= 4096 && /^https?:\/\/[^\s'"`<>\\]+$/i.test(u as string);
const httpsLink = (u: unknown) => isStr(u) && (u as string).length <= 4096 && /^https:\/\/[^\s'"`<>\\]+$/i.test(u as string);

// ---------------- one document, start to end ----------------

export interface ReconcileIn {
  doc: string;
  /** the state to change (a copy the caller swaps in) and the preferences */
  st: AppState; prefs: Record<string, unknown>;
  /** the data last synced (null: never), this computer's (encodeAll; null: it writes none),
   *  the folder's (validated; null only when it is known not to exist yet) */
  base: Record<string, unknown> | null; local: Record<string, unknown> | null; remote: Record<string, unknown> | null;
  carry?: Carry; resolutions?: Map<FlatKey, Resolution>;
  env: ApplyEnv;
  /** the playlists joinSame made one in `st` before this round's documents */
  same?: SamePlaylists;
}
export interface ReconcileOut {
  merge: DocMerge; apply: ApplyResult;
  /** the carry to keep for this document */
  carry: Carry;
  /** the data to write to the folder, null when the folder's copy already says it */
  publish: Record<string, unknown> | null;
  /** the new base */
  base: Record<string, unknown>;
  /** for the user (decision 6); until chosen, each side keeps its own value */
  conflicts: Conflict[];
}
/** One document's sync on this computer: merge, apply what changes here, carry what can't be
 *  used here, and what to publish. The caller reads and validates the folder's copy first, writes
 *  `publish` (syncdir.writeDoc) and keeps `base` and `carry` only once that write is checked. */
export function reconcileDoc(i: ReconcileIn): ReconcileOut {
  const lf = flatDoc(i.doc, i.local || {}), rf = i.remote ? flatDoc(i.doc, i.remote) : null;
  let bf = i.base ? flatDoc(i.doc, i.base) : null;
  // the document's shortcuts can't be read here (a newer format): this computer neither takes
  // them nor writes its own into that set (each of its keys passes through as the document has
  // it), and its base keeps the keys it had, so a set the document has again later merges with
  // what this computer last agreed to (not with the set it never took)
  const keysAside = i.env.keysOk === false && docKind(i.doc) === "settings";
  const isKey = (k: FlatKey) => { const p = pathOf(k); return p[0] === "prefs" && p[1] === "keys"; };
  if (keysAside) for (const k of [...lf.keys()]) if (isKey(k)) lf.delete(k);
  // a record carried for a key the moves journal took elsewhere isn't carried on: it went with the
  // file (CodecCtx.moved), so this computer not having it is a deletion like any other
  let carry = i.carry && i.env.moved
    ? new Map([...i.carry].filter(([k]) => { const fk = recordFileKey(i.doc, pathOf(k)); return !fk || !i.env.moved!(fk); }))
    : i.carry;
  // a computer without a single playlist (a new install, or the wizard's removal of a never-read one)
  // never takes one out of the index: the index reads as never synced here, and the folder's playlists
  // come back
  if (bf && !i.st.libraries.length && docKind(i.doc) === "collection")
    bf = new Map([...bf].filter(([k]) => pathOf(k)[0] !== "playlists"));
  // the same for each playlist the wizard took out (AppState.setup_removed) while another has been added since
  const aside = new Set((i.st.setup_removed || []).filter((u) => !i.st.libraries.some((l) => l.uid === u)));
  if (bf && aside.size && docKind(i.doc) === "collection")
    bf = new Map([...bf].filter(([k]) => { const p = pathOf(k); return !(p[0] === "playlists" && aside.has(p[1])); }));
  // joined playlists (joinSame): in the index, the base of a uid that gave way and of one taken over
  // is what the folder has, so the first reads as deleted here (and leaves the index) and the second
  // asks nothing about its place; the playlist document of one taken over, never synced here, starts
  // from the folder's link (the spelling of a link is never asked)
  if (i.same && rf) {
    if (docKind(i.doc) === "collection") {
      for (const uid of [...i.same.uids.keys(), ...i.same.adopted]) {
        const k = keyOf(["playlists", uid]);
        if (!rf.has(k)) continue;
        bf = new Map(bf || []).set(k, rf.get(k));
        if (carry?.has(k)) { carry = new Map(carry); carry.delete(k); }
      }
    } else if (docKind(i.doc) === "playlist" && !bf && i.same.adopted.has(i.doc.slice(i.doc.lastIndexOf("/") + 1))) {
      const k = keyOf(["url"]);
      if (rf.has(k)) bf = new Map([[k, rf.get(k)]]);
    }
  }
  // the first merge after joining a folder: the SoundCloud switch comes from the folder, as an
  // addition and not a question (this computer's own value is no choice about that folder)
  if (!i.base && rf) folderScSwitch(i.doc, lf, rf);
  const merge = mergeDoc(i.doc, bf, lf, rf, { applicable: (p, v) => applicable(i.doc, i.st, p, v, i.env), carry, resolutions: i.resolutions });
  const apply = applyDoc(i.doc, i.st, i.prefs, changesOf(merge), { ...i.env, urlWas: bf?.get(keyOf(["url"])) }, unflatten(merge.local));
  // the intent ends with the playlist: it is back here, or the folder's index no longer names it
  if (i.st.setup_removed && docKind(i.doc) === "collection") {
    const left = i.st.setup_removed.filter((u) => !i.st.libraries.some((l) => l.uid === u) && (!rf || rf.has(keyOf(["playlists", u]))));
    i.st.setup_removed = left.length ? left : undefined;   // (there, and empty: replaceState)
  }
  const base = new Map(merge.base);
  // a deletion this computer can't take yet (a move that hasn't reached it): the base keeps the
  // record, so the next sync finds the same deletion again and nothing of it goes back out
  if (bf) for (const k of apply.refused) if (!merge.local.has(k) && bf.has(k)) base.set(k, bf.get(k));
  if (keysAside) {
    for (const k of [...base.keys()]) if (isKey(k)) base.delete(k);
    for (const [k, v] of bf || []) if (isKey(k)) base.set(k, v);
  }
  return {
    merge, apply, carry: nextCarry(lf, merge, apply.refused),
    publish: !rf || merge.toRemote.length ? unflatten(merge.merged) : null,
    base: unflatten(base), conflicts: merge.conflicts,
  };
}

// ---------------- helpers for the caller ----------------

/** The documents this computer writes (machines/<id> aside), in the order to apply them:
 *  settings, the collection (adds and removes playlists), the playlists, tracks, files. */
export function docIds(st: AppState): string[] {
  return [DOC.settings, DOC.collection, ...(st.libraries || []).filter((l) => isUid(l.uid) && syncsLibrary(l)).map((l) => playlistDoc(l.uid!)).sort(), DOC.tracks, DOC.files];
}
/** Every path key the given documents' data name (to resolve them in one go). */
export function keysIn(docs: Iterable<[string, unknown]>): Set<string> {
  const out = new Set<string>();
  for (const [doc, data] of docs) {
    const kind = docKind(doc), d: any = data;
    if (!isObj(d)) continue;
    if (kind === "tracks" || kind === "files") for (const k of refsOf(kind === "tracks" ? d : {}, kind === "files" ? d : {})) out.add(k);
    if (kind === "files" && isObj(d.f)) for (const k of Object.keys(d.f)) if (fileKeyOk(k)) out.add(k);
  }
  return out;
}
/** The hints of a files document, for resolveKeys. */
export function hintsOf(files: unknown): (key: string) => Hint | undefined {
  const f: any = isObj(files) && isObj((files as any).f) ? (files as any).f : {};
  return (k) => isObj(f[k]) && isObj(f[k].hint) ? f[k].hint : undefined;
}
/** A file's size and length from the scan cache (STATE.dur_cache: [size, mtime, duration, …]). */
export function infoFromCache(st: AppState): (abs: string) => Hint | null {
  return (p) => {
    const e = st.dur_cache?.[p];
    if (!Array.isArray(e)) return null;
    return { ...(isNum(e[0]) ? { size: e[0] } : {}), ...(isNum(e[2]) ? { dur: e[2] } : {}) };
  };
}
/** Dormant records by reason, for the UI ("3 files are on another computer only"). */
export function dormantCounts(resolved: Map<string, Resolved>): { unmapped: number; missing: number; ambiguous: number } {
  const n = { unmapped: 0, missing: 0, ambiguous: 0 };
  for (const r of resolved.values()) if ("dormant" in r) n[r.dormant]++;
  return n;
}
export { isMachineId, keyOf, ABSENT };
