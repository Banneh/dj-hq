/** Three-way merge of sync documents, record by record. Pure: no I/O, no state.
 *
 *  A document's data is a JSON object. flatten() cuts it into records (leaves) at the places
 *  the codec says (syncdocs.ts: a setting, a track's pin, one rejected file …), keyed by the
 *  JSON of their path; merge3() compares each record in three versions:
 *    base   = the document as this computer last synced it (null: never),
 *    local  = this computer's data now, as a document,
 *    remote = the document in the cloud folder now.
 *  A record changed on one side only takes that side's value; a deletion is a record that the
 *  base has and one side doesn't (no tombstones, no clocks). Changed on both sides to different
 *  values is a conflict: never settled here unless the caller says how (a resolution the user
 *  chose, or a resolve hook for data that has its own order, like a playlist read from
 *  SoundCloud). Until then the local value stays local, the remote value stays in the document
 *  and the base keeps its old value, so the next merge finds the same conflict again.
 *
 *  Records local doesn't speak for (keys of a newer DJ HQ, values this one can't apply, data
 *  out of this computer's sync scope): `foreign` makes the local side take the remote's, so
 *  they pass through untouched instead of looking deleted. */

/** Canonical JSON: object keys sorted, no whitespace, undefined object members left out (as
 *  JSON.stringify does). The same data always gives the same bytes. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") {
    const s = JSON.stringify(v);
    return s === undefined ? "null" : s;
  }
  if (Array.isArray(v)) return "[" + v.map((x) => (x === undefined || typeof x === "function" ? "null" : canonical(x))).join(",") + "]";
  const keys = Object.keys(v as object).filter((k) => {
    const x = (v as any)[k];
    return x !== undefined && typeof x !== "function" && typeof x !== "symbol";
  }).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical((v as any)[k])).join(",") + "}";
}

export type FlatKey = string;
export type Flat = Map<FlatKey, unknown>;
/** the key of a record at `path` (unambiguous whatever the segments hold: "/", "@", quotes) */
export const keyOf = (path: string[]): FlatKey => JSON.stringify(path);
export const pathOf = (key: FlatKey): string[] => JSON.parse(key);

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** an own property, also for the key "__proto__" (validation refuses those; this is the net) */
function put(o: any, k: string, v: unknown): void {
  if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  else o[k] = v;
}

/** The records of a document. Descends into plain objects until isLeaf says a record starts
 *  there (anything that isn't a plain object is a record too). An empty object that isn't a
 *  record leaves nothing (unflatten doesn't bring it back: readers treat a missing container
 *  as empty). */
export function flatten(data: unknown, isLeaf: (path: string[], value: unknown) => boolean): Flat {
  const out: Flat = new Map();
  const walk = (v: unknown, p: string[]) => {
    if (p.length && (!isPlain(v) || isLeaf(p, v))) { out.set(keyOf(p), v); return; }
    if (!isPlain(v)) return;   // the document itself must be an object
    for (const k of Object.keys(v)) walk(v[k], [...p, k]);
  };
  walk(data, []);
  return out;
}
/** A document back from its records. */
export function unflatten(flat: Flat): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [k, v] of flat) {
    const p = pathOf(k);
    let o: any = root;
    for (let i = 0; i < p.length - 1; i++) {
      if (!isPlain(o[p[i]]) || !Object.prototype.hasOwnProperty.call(o, p[i])) put(o, p[i], {});
      o = o[p[i]];
    }
    put(o, p[p.length - 1], v);
  }
  return root;
}

/** A choice the user made for one conflict: valid only for the two values it was made on
 *  (sig = canonical JSON, or ABSENT for a deleted record), so a later change asks again. */
export interface Resolution { pick: "local" | "remote"; local: string; remote: string; }
export const ABSENT = "\u0000absent";
export const sigOf = (has: boolean, v: unknown) => has ? canonical(v) : ABSENT;

export interface Conflict {
  key: FlatKey; path: string[];
  /** the values, undefined where the record is absent (see the in* flags) */
  base: unknown; local: unknown; remote: unknown;
  inBase: boolean; inLocal: boolean; inRemote: boolean;
  /** the signatures a Resolution for this conflict must carry */
  sigs: { local: string; remote: string };
}
export interface MergeOptions {
  /** local holds no value of its own for this record, and the remote's passes through (asked only
   *  when local lacks the record): keys of a newer version, values this computer can't use,
   *  records out of its sync scope */
  foreign?: (key: FlatKey, path: string[], remote: unknown) => boolean;
  /** settle a conflict by the data's own rule (newest playlist read): {value} or {absent: true};
   *  undefined leaves it a conflict */
  resolve?: (path: string[], c: { base: unknown; local: unknown; remote: unknown; inBase: boolean; inLocal: boolean; inRemote: boolean })
    => { value?: unknown; absent?: boolean } | undefined;
  /** the user's choices, by key */
  resolutions?: Map<FlatKey, Resolution>;
}
export interface MergeResult {
  /** the document as it should be published: at a conflict, the remote's value stays */
  merged: Flat;
  /** what this computer should hold: at a conflict, its own value stays */
  local: Flat;
  /** the next base: merged, but at a conflict the old base value, so it is found again */
  base: Flat;
  conflicts: Conflict[];
  /** keys whose value this computer has to change (remote to local) */
  toLocal: FlatKey[];
  /** keys whose value the published document has to change (local to remote) */
  toRemote: FlatKey[];
  /** resolutions and resolve-hook decisions that were used */
  settled: FlatKey[];
}

/** The three-way merge (see the top of this file). `base` null: never synced (every difference
 *  between local and remote is then a conflict, except a record only one side has). `remote`
 *  null: the document doesn't exist yet (only pass that when that is known, never for a file
 *  that is merely missing or not downloaded: every record would look deleted). */
export function merge3(base: Flat | null, local: Flat, remote: Flat | null, opts: MergeOptions = {}): MergeResult {
  const B = base || new Map(), R = remote || new Map();
  const res: MergeResult = { merged: new Map(), local: new Map(), base: new Map(), conflicts: [], toLocal: [], toRemote: [], settled: [] };
  const keys = new Set<FlatKey>([...B.keys(), ...local.keys(), ...R.keys()]);
  for (const k of [...keys].sort()) {
    const path = pathOf(k);
    const inB = B.has(k), inR = R.has(k);
    let inL = local.has(k);
    const b = B.get(k), r = R.get(k);
    let l = local.get(k);
    if (!inL && inR && opts.foreign?.(k, path, r)) { l = r; inL = true; }
    const sb = sigOf(inB, b), sl = sigOf(inL, l), sr = sigOf(inR, r);
    let take: { has: boolean; v: unknown } | null = null;   // the agreed value (null: a conflict)
    if (sl === sr) take = { has: inL, v: l };
    else if (sl === sb) take = { has: inR, v: r };          // only the remote changed
    else if (sr === sb) take = { has: inL, v: l };          // only this computer changed
    else {
      const choice = opts.resolutions?.get(k);
      if (choice && choice.local === sl && choice.remote === sr) {
        take = choice.pick === "local" ? { has: inL, v: l } : { has: inR, v: r };
        res.settled.push(k);
      } else {
        const h = opts.resolve?.(path, { base: b, local: l, remote: r, inBase: inB, inLocal: inL, inRemote: inR });
        if (h) { take = h.absent ? { has: false, v: undefined } : { has: true, v: h.value }; res.settled.push(k); }
      }
    }
    if (take) {
      if (take.has) { res.merged.set(k, take.v); res.local.set(k, take.v); res.base.set(k, take.v); }
      if (sigOf(take.has, take.v) !== sl) res.toLocal.push(k);
      if (sigOf(take.has, take.v) !== sr) res.toRemote.push(k);
      continue;
    }
    res.conflicts.push({ key: k, path, base: b, local: l, remote: r, inBase: inB, inLocal: inL, inRemote: inR, sigs: { local: sl, remote: sr } });
    if (inR) res.merged.set(k, r);
    if (inL) res.local.set(k, l);
    if (inB) res.base.set(k, b);
  }
  return res;
}
