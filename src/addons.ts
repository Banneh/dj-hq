/** The addon registry and loader.
 *
 *  The app knows nothing about what an addon does. It hands in a host, compiles the module and
 *  calls the hooks it exports; every hook is wrapped, so a broken addon can only switch itself
 *  off. Nothing here says what an add-on does.
 *
 *  The module is CommonJS, compiled with `vm.compileFunction` and its own `require`: `electron`
 *  comes from the host and from Node only a short list of built-ins is allowed. That is not a
 *  sandbox (the module runs in the main process), it only keeps a bundling mistake from pulling
 *  half of Node in.
 *
 *  Where a build comes from: an unpackaged run loads the plain files in DJHQ_ADDON_DIR; a packaged
 *  app loads the signed, encrypted build kept in <userData>/addons/ (src/access.ts). The headless
 *  server loads nothing, and DJHQ_ADDONS=off switches all of it off. */
import * as vm from "vm";
import * as fs from "fs";
import * as path from "path";
import type * as Electron from "electron";
import * as core from "./core";
import * as access from "./access";

/** Bumped when the host object changes: a new field is a minor, a removed or changed one a major.
 *  1.2: `shared` (a store the cloud-folder sync keeps the same on every computer). */
export const HOST_API = { major: 1, minor: 2 } as const;

/** Pinned signing keys of the build index, by id: PEM (SPKI) Ed25519 public keys. Both are here
 *  from the first release, so losing one is survivable. An empty one verifies nothing.
 *  k1 signs every build; k2 is the offline spare. */
export const SIGNERS: Readonly<Record<string, string>> = {
  k1: "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA8SgRpxHE4/6NilhuK65Kd6JFurVmtcPYQ9NyIgM/2iQ=\n-----END PUBLIC KEY-----\n",
  k2: "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAkeK48fDwEeARia+eNOKe8ZpzvSdz7MmFqWnRyXDc05o=\n-----END PUBLIC KEY-----\n",
};

export interface LinkClaim {
  /** the addon that handles the link; also what `download` gets back */
  via: string;
  /** the label next to the link, when the addon wants one */
  badge?: string;
  tone?: "own" | "warn";
}

export interface AddonHost {
  api: { major: number; minor: number };
  appVersion: string;
  /** core.DEV_MODE */
  devMode: boolean;
  /** the electron module, so the addon never requires it itself */
  electron: typeof Electron;
  /** <userData>/addons/<id>/ */
  dataDir: string;
  /** the app's SoundCloud session partition */
  scPartition: string;
  downloadsDir(): string;
  directKind(url: string): string | null;
  fileUrl(url: string): string;
  stop: {
    signal(): AbortSignal;
    onStop(fn: () => void): () => void;
    until<T>(p: Promise<T>, s: AbortSignal): Promise<T>;
    fetchSignal(ms: number): AbortSignal;
    stopped(): Error;
    timedOut(): Error;
    isStop(e: unknown): boolean;
  };
  /** the settings the app kept before the addon existed, for a one-time migration */
  legacySettings(): Readonly<Record<string, unknown>>;
  store: { get(): Record<string, unknown>; set(patch: Record<string, unknown>): void };
  /** host API 1.2: settings the cloud-folder sync keeps the same on every computer (JSON, each
   *  top-level key merged on its own; never keys or anything of this computer's own). onChange:
   *  another computer's change came in. Missing on an older host: feature-detect it. */
  shared?: { get(): Record<string, unknown>; set(patch: Record<string, unknown>): void; onChange(fn: (data: Record<string, unknown>) => void): () => void };
  /** every free-download link in the library */
  freeLinks(): Array<{ url: string; trackId: number }>;
  error(code: string, text: string, vars?: Record<string, unknown>): Error;
  reveal(p: string): void;
  log(msg: string): void;
  /** A signed POST from this computer to the key service, for the add-on's own routes. Only while a key
   *  is active; path must start with "/v1/addon/". Resolves with the status and parsed JSON (null if none). */
  service?: { post(path: string, body: unknown): Promise<{ status: number; json: any }> };
}

export interface Addon {
  /** fast, for every free link in every view */
  claim?(url: string, direct?: string): LinkClaim | null;
  download?(via: string, url: string, track: { id: number; name: string }): Promise<{ file: string | null }>;
  /** POST /api/addon/<id>/<name>; `method` is always "POST" (the page sends JSON) */
  routes?: Record<string, (data: any, method?: "GET" | "POST") => Promise<unknown>>;
  /** added to /api/state as addons[<addonId>] */
  view?(): Record<string, unknown>;
  /** keeps the app open */
  busy?(): boolean;
  onSignOut?(): Promise<void>;
  dispose?(): void;
}

export type AddonFactory = (host: AddonHost) => Addon | Promise<Addon>;


// ---------------- the loaded addon ----------------

interface Loaded { id: string; seq: number; addon: Addon; broken: boolean; ui: { js: string; css: string } }

let loaded: Loaded | null = null;

/** The ids of the running addons (one at most), for /api/app. */
export const list = (): string[] => (loaded && !loaded.broken ? [loaded.id] : []);

/** The addon threw on its own: switch it off for the rest of this run. */
function breakIt(e: unknown): void {
  if (!loaded || loaded.broken) return;
  loaded.broken = true;
  console.error(`[addon:${loaded.id}] switched off:`, e);
}

export function busy(): boolean {
  if (!loaded || loaded.broken) return false;
  try { return !!loaded.addon.busy?.(); } catch (e) { breakIt(e); return false; }
}

/** Wait until the addon is idle, at most `ms`. */
export async function whenIdle(ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (busy() && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
}

/** Fetch one link through the addon. Its errors (a Stop, a time limit, a page that gave nothing)
 *  go back to the caller; they do not switch the addon off. */
export async function download(via: string, url: string, track: { id: number; name: string }): Promise<{ file: string | null }> {
  if (!loaded || loaded.broken || !loaded.addon.download) return { file: null };
  const r = await loaded.addon.download(via, url, track);
  return r && typeof r === "object" ? { file: typeof r.file === "string" ? r.file : null } : { file: null };
}

export async function onSignOut(): Promise<void> {
  if (!loaded || loaded.broken) return;
  try { await loaded.addon.onSignOut?.(); } catch (e) { console.error(`[addon:${loaded.id}] sign-out:`, e); }
}

export function dispose(): void {
  const l = loaded;
  loaded = null;
  core.setLinkClaim(null);
  core.setAddonViews(null);
  if (l) { try { l.addon.dispose?.(); } catch (e) { console.error(`[addon:${l.id}] dispose:`, e); } }
}

/** One route of the addon (POST /api/addon/<id>/<name>), or null when it has none by that name.
 *  Only the addon's own names count: nothing it inherits (toString, __proto__ and the like). */
export function route(id: string, name: string): ((data: unknown) => Promise<unknown>) | null {
  if (!loaded || loaded.broken || id !== loaded.id) return null;
  if (!/^[A-Za-z][\w-]{0,63}$/.test(name) || name in Object.prototype) return null;
  const routes = loaded.addon.routes;
  if (!routes || typeof routes !== "object" || !Object.hasOwn(routes, name)) return null;
  const fn = routes[name];
  if (typeof fn !== "function") return null;
  // an error from a route is the answer to that request, nothing more
  return async (data) => fn.call(routes, data, "POST");
}

/** The page side of the running addon, for GET /addons/<id>/ui.js and ui.css. */
export function uiFile(id: string, name: "ui.js" | "ui.css"): string | null {
  if (!loaded || loaded.broken || id !== loaded.id) return null;
  return name === "ui.js" ? loaded.ui.js : loaded.ui.css;
}

/** Node built-ins an addon may require. Everything else has to come through the host. */
const ALLOWED = new Set(["fs", "path", "stream", "stream/promises", "crypto", "async_hooks", "url", "os"]);

function makeRequire(host: AddonHost): (id: string) => unknown {
  return (id: string) => {
    if (id === "electron") return host.electron;
    const bare = id.replace(/^node:/, "");
    if (ALLOWED.has(bare)) return require(bare);
    throw new Error(`the addon may not require "${id}"`);
  };
}

/** Compile the module and call its factory. Throws when that fails (nothing is left loaded). */
async function start(host: AddonHost, code: string, id: string, seq: number, ui: { js: string; css: string }): Promise<void> {
  dispose();
  const mod: { exports: any } = { exports: {} };
  const file = `addon://${id}/main.js`;
  const fn = vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], { filename: file });
  fn(mod.exports, makeRequire(host), mod, file, `addon://${id}`);
  const factory: AddonFactory | undefined = mod.exports?.default ?? mod.exports;
  if (typeof factory !== "function") throw new Error("the addon has no default factory");
  const addon = await factory(host);
  if (!addon || typeof addon !== "object") throw new Error("the addon factory returned nothing");
  const me: Loaded = { id, seq, addon, broken: false, ui };
  loaded = me;
  // core holds the hooks (it cannot import this module); a throwing hook switches the addon off
  if (typeof addon.claim === "function") core.setLinkClaim((url, direct) => {
    if (me.broken) return null;
    try {
      const c = addon.claim!(url, direct);
      return c && typeof c.via === "string" ? c : null;
    } catch (e) { breakIt(e); return null; }
  });
  if (typeof addon.view === "function") core.setAddonViews(() => {
    if (me.broken) return null;
    try { return { [id]: addon.view!() || {} }; } catch (e) { breakIt(e); return null; }
  });
}

// ---------------- where the build comes from ----------------

export interface InitOpts {
  /** the host for an addon id (its data folder is the caller's business) */
  hostFor(id: string): AddonHost;
  /** the packaged app's store of the key and the build; null in an unpackaged run */
  store: access.Store | null;
  /** restart the app (Electron: relaunch and quit) */
  relaunch(): void;
}

let opts: InitOpts | null = null;
/** what went wrong at start or in the last check, for the card */
let problem = "";
/** set when the key service turned the key off for this computer ("revoked" or "released"):
 *  the folder is gone, the card says why */
let ended = "";
let timer: NodeJS.Timeout | null = null;

const off = () => process.env.DJHQ_ADDONS === "off";

/** The unsigned development build in DJHQ_ADDON_DIR (unpackaged runs only): main.js, ui.js and
 *  ui.css. The id is the first line of an `id` file there, or else the folder's name. */
export function devSource(): { code: string; id: string; ui: { js: string; css: string } } | null {
  const dir = process.env.DJHQ_ADDON_DIR;
  if (!dir) return null;
  const read = (n: string) => { try { return fs.readFileSync(path.join(dir, n), "utf8"); } catch { return ""; } };
  const code = read("main.js");
  if (!code) return null;
  const id = (read("id").split(/\r?\n/)[0] || path.basename(path.resolve(dir))).trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  return { code, id, ui: { js: read("ui.js"), css: read("ui.css") } };
}

/** Load the addon before the server starts, without waiting for the network. Never throws. */
export async function init(o: InitOpts, dev: boolean): Promise<void> {
  opts = o;
  if (off()) return;
  if (dev) {
    const src = devSource();
    if (!src) return;
    try { await start(o.hostFor(src.id), src.code, src.id, 0, src.ui); }
    catch (e) { dispose(); console.error("[addon] not loaded:", e); }
    return;
  }
  const st = o.store;
  if (!st || !st.hasKey()) return;   // no key: nothing loads and nothing goes to the network
  try { await loadStored(); } catch (e) { console.error("[addon] not loaded:", e); }
  schedule(5000);   // the check runs whether the build loaded or not
}

/** Load the stored build when it checks out; otherwise remember why not. */
async function loadStored(): Promise<boolean> {
  const st = opts?.store;
  if (!opts || !st) return false;
  const r = st.open();
  if ("problem" in r) { problem = r.problem === "none" ? "" : r.problem; return false; }
  return loadOpened(r);
}

/** Start a checked build. A throw while it starts counts as a crash of that build. */
async function loadOpened(r: access.Opened): Promise<boolean> {
  const st = opts!.store!;
  const id = r.body.addon, seq = r.body.seq;
  try {
    await start(opts!.hostFor(id), r.files.main, id, seq, { js: r.files.ui, css: r.files.css });
    st.loaded(seq);
    problem = "";
    return true;
  } catch (e) {
    dispose();
    try { st.crashed(seq); } catch {}
    problem = "crashed";
    console.error("[addon] not loaded:", e);
    return false;
  }
}

/** The background check: soon after start, then every 6 hours give or take half an hour. */
function schedule(first: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    await check().catch(() => {});
    if (opts?.store?.hasKey()) schedule(6 * 3600000 + (Math.random() - 0.5) * 3600000);
  }, first);
  timer.unref?.();
}

/** The key service turned the key off for this computer: the addon stops, the folder goes and
 *  the card says why. */
function turnedOff(why: "revoked" | "released"): void {
  dispose();
  opts?.store?.remove();
  ended = why;
  problem = "";
  if (timer) { clearTimeout(timer); timer = null; }
}

/** One check against the hosting. Network trouble changes nothing. */
export async function check(): Promise<Record<string, unknown>> {
  const st = opts?.store;
  if (!st || off() || !st.hasKey()) return { ok: false, problem: "unavailable" };
  const r = await st.check();
  if (r.result === "revoked" || r.result === "released") {
    turnedOff(r.result);
    return { ok: false, problem: r.result };
  }
  if (r.result === "offline") return { ok: false, problem: "offline" };
  if (r.result === "none") return { ok: false, problem: "unavailable" };
  // a build that did not load for lack of a check (lapsed) or a newer one: the card offers a restart
  if (problem === "lapsed") problem = "";
  return { ok: r.result === "ok" || r.result === "updated", result: r.result };
}

/** The answer for a list or a deactivation that did not work. */
function computersProblem(error: string): Record<string, unknown> {
  if (error === "revoked" || error === "released") turnedOff(error);
  return { ok: false, problem: error };
}

/** The key's computers, for the card. */
export async function devices(): Promise<Record<string, unknown>> {
  const st = opts?.store;
  if (!st || off() || !st.hasKey()) return { ok: false, problem: "unavailable" };
  const r = await st.computers();
  if ("error" in r) return computersProblem(r.error);
  return { ok: true, computers: r.computers, devices: r.devices };
}

/** Free the place of another computer of the key. */
export async function deactivate(id: string): Promise<Record<string, unknown>> {
  const st = opts?.store;
  if (!st || off() || !st.hasKey()) return { ok: false, problem: "unavailable" };
  const r = await st.deactivate(id);
  return "error" in r ? computersProblem(r.error) : { ok: true };
}

/** A pasted key: the key service binds it to this computer, then the build is fetched, checked
 *  and loaded. The page reloads after `ok`, and after `kept` (the key stays, the card says why
 *  the build is not running yet). */
export async function unlock(text: string): Promise<Record<string, unknown>> {
  const st = opts?.store;
  if (!access.parseKey(text)) return { ok: false, problem: "bad_format" };
  if (!st || off()) return { ok: false, problem: "unavailable" };
  const r = await st.unlock(text);
  if ("error" in r) {
    if (r.kept) {
      ended = "";
      problem = r.error === "offline" ? "" : r.error;
      schedule(r.error === "offline" ? 60000 : 6 * 3600000);
    }
    return { ok: false, problem: r.error, kept: !!r.kept };
  }
  ended = "";
  problem = "";
  if (!(await loadOpened(r))) return { ok: false, problem: "crashed" };
  schedule(6 * 3600000);
  return { ok: true };
}

/** Remove from this computer: the key service lets go of this computer (its place on the key can
 *  be used by another one), the addon stops and the folder goes. Offline, it is still removed
 *  here; `released` false tells the card this computer may still count against the key. */
export async function remove(): Promise<Record<string, unknown>> {
  const st = opts?.store;
  if (!st) return { ok: false, problem: "unavailable" };
  if (timer) { clearTimeout(timer); timer = null; }
  dispose();
  const r = await st.release().catch(() => { st.remove(); return { released: false }; });
  problem = "";
  ended = "";
  return { ok: true, released: r.released };
}

export function relaunch(): Record<string, unknown> {
  if (!opts) return { ok: false };
  setTimeout(() => opts!.relaunch(), 100);
  return { ok: true };
}

/** What the Access key card shows; null where there is no card to show (the headless server). */
export function accessState(): Record<string, unknown> | null {
  if (!opts) return null;
  const st = opts.store;
  if (!st || off()) return { available: false };
  if (!st.hasKey()) return { available: true, on: false, note: ended };
  const s = st.state();
  const k = st.key();
  const stored = st.storedSeq();
  const running = loaded && !loaded.broken ? loaded.seq : 0;
  let note = problem || s.note;
  if (loaded?.broken) note = "crashed";
  return {
    available: true,
    on: true,
    keyNo: k ? k.keyNo : 0,
    build: running || stored,
    running: !!running,
    checked: s.lastOk,
    // {used, max} computers of this key, as the key service last said; null: it did not say
    devices: s.devices,
    note,
    // a newer build waits for the next start, or a check made the stored one usable again
    restart: (!!running && stored > running) || (!running && !note && !!stored),
  };
}

/** An uncaught throw from the addon (its file names start with addon://): switch it off and
 *  count it against its build. True when it was the addon's, so the caller stays quiet. */
export function crashed(e: unknown): boolean {
  const stack = String((e as any)?.stack || e || "");
  if (!stack.includes("addon://")) return false;
  const l = loaded;
  breakIt(e);
  if (l && l.seq && opts?.store) { try { opts.store.crashed(l.seq); } catch {} }
  problem = "crashed";
  return true;
}
