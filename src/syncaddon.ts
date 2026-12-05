/** An addon's shared store (host API 1.2): one JSON object per addon that the cloud-folder sync
 *  keeps the same on every computer, as shared/addon-<id>.json (src/sync.ts). The host never looks
 *  inside: each top-level key is one record, merged and asked about like any other.
 *
 *  It lives in a file of its own in the addon's data folder (shared.json), so it can be read
 *  before the app's database is open. Nothing else of the addon's folder is ever synced. */
import * as fs from "fs";
import * as path from "path";
import * as core from "./core";
import { addonSid } from "./syncdir";

/** what an addon gets as host.shared */
export interface SharedStore {
  get(): Record<string, unknown>;
  /** merged into the store (a key set to undefined is removed); the sync sends it on */
  set(patch: Record<string, unknown>): void;
  /** told when another computer's change came in; returns the way to stop listening */
  onChange(fn: (data: Record<string, unknown>) => void): () => void;
}
/** what the sync sees of a store */
export interface SyncedStore { sid: string; get(): Record<string, unknown>; replace(data: Record<string, unknown>): void; }

/** the most one store may hold (canonical JSON) */
export const MAX_SHARED_BYTES = 1024 * 1024;

interface Entry { sid: string; file: string; cache: Record<string, unknown> | null; listeners: Set<(d: Record<string, unknown>) => void>; }
const STORES = new Map<string, Entry>();
let dirtyFn: (() => void) | null = null;
/** the sync's "something changed here" (debounced push) */
export function onDirty(fn: (() => void) | null): void { dirtyFn = fn; }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function read(e: Entry): Record<string, unknown> {
  if (e.cache) return e.cache;
  try { const j = JSON.parse(fs.readFileSync(e.file, "utf8")); e.cache = isObj(j) ? j : {}; } catch { e.cache = {}; }
  return e.cache!;
}
function write(e: Entry, data: Record<string, unknown>): void {
  const text = JSON.stringify(data, null, 2);
  if (Buffer.byteLength(text) > MAX_SHARED_BYTES) throw core.appError("shared_too_big", "the addon's shared settings are too big to sync");
  fs.mkdirSync(path.dirname(e.file), { recursive: true });
  core.writeFileAtomic(e.file, text, 0o600);
  e.cache = data;
}
/** a copy through JSON: what the store keeps is plain data */
const plain = (v: unknown): Record<string, unknown> => { const j = JSON.parse(JSON.stringify(v ?? {})); return isObj(j) ? j : {}; };

/** The store of the addon `id`, kept in `file`. One per addon id; a second call gets the same one. */
export function sharedStore(id: string, file: string): SharedStore {
  const sid = addonSid(id);
  let e = STORES.get(sid);
  if (!e) { e = { sid, file, cache: null, listeners: new Set() }; STORES.set(sid, e); }
  const ent = e;
  return {
    get: () => plain(read(ent)),
    set: (patch) => {
      const next = { ...read(ent) };
      for (const [k, v] of Object.entries(isObj(patch) ? patch : {})) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (v === undefined) delete next[k]; else next[k] = plain({ v }).v;
      }
      write(ent, next);
      if (dirtyFn) try { dirtyFn(); } catch { /* the sync's problem, not the addon's */ }
    },
    onChange: (fn) => { ent.listeners.add(fn); return () => { ent.listeners.delete(fn); }; },
  };
}

/** every store of this run (the sync's documents) */
export function stores(): SyncedStore[] {
  return [...STORES.values()].map((e) => ({
    sid: e.sid,
    get: () => plain(read(e)),
    replace: (data) => {
      write(e, plain(data));
      for (const fn of e.listeners) { try { fn(plain(data)); } catch (err) { console.error("[sync] an addon failed on new shared settings:", err); } }
    },
  }));
}
