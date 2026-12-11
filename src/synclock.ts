/** Leases on music folders that live in a cloud drive (plan §11.2): before DJ HQ changes files in
 *  such a folder (tags, renames, moves, conversions, a move in from the downloads
 *  folder), it takes the folder's lease in the sync folder, so two computers never rewrite the
 *  same files at once. A cloud client has no file locks, so this is a convention every DJ HQ
 *  keeps, made safe for a folder that replicates late and in any order:
 *
 *  - Every computer writes only its own claim file, `locks/<root uid>.<machine id>.json`
 *    {kind, v, root_uid, machine, name, op, since, expires, label}: one writer per file, so a
 *    cloud client never has two versions of one file to choose between (some keep the last
 *    write, some make a conflicted copy). Any other JSON file in locks/ (a copy under another
 *    name) is read by what it says.
 *  - To take a lease: no live claim of another computer may be there; write ours (atomic, read
 *    back), wait `settleMs` for the cloud client, read again. Of the live claims the earliest
 *    `since` wins, a tie goes to the smaller machine id; the loser removes its claim and backs
 *    off (or waits, `wait`).
 *  - While held, the claim is renewed every `renewMs` (a new `expires`, and once early, after
 *    `recheckMs`); each renewal reads the claims again, and a claim that turns up late with an
 *    earlier `since` wins after all: this computer's lease is then `lost` and its operation
 *    stops at the next file (check()).
 *  - A claim not renewed for `ttlMs` (a computer that hung or lost its connection) is dead and
 *    is ignored. A lease is released when the operation ends (after `lingerMs`, so a row of
 *    single-file actions doesn't wait for the settle each time) and when DJ HQ quits.
 *
 *  The sync folder and the computer come from the caller (LeaseEnv), the file system is
 *  syncdir's injectable SyncFs and every time and wait can be set, so two computers sharing a
 *  late-replicating folder can be played in a test. Nothing here knows the collection. */
import * as fs from "fs";
import * as path from "path";
import { isUid, isMachineId } from "./uid";
import { nodeSyncFs, SyncFs, writeAtomic } from "./syncdir";

export const LOCKS_DIR = "locks";
/** another computer's claim dead this long is removed (cleanOwn) */
const STALE_CLAIM_MS = 7 * 24 * 3600 * 1000;
/** removing a claim another program holds for a moment (Windows: the cloud client uploading it,
 *  a virus scanner): tried again after these pauses, else it is left to expire */
const UNLINK_RETRY_MS = [100, 400, 1500];
export const LEASE_KIND = "djhq-lease";

/** One computer's claim on one music folder, as its file holds it. Times are ms since 1970. */
export interface LeaseClaim {
  kind: typeof LEASE_KIND; v: 1;
  root_uid: string;
  /** the computer (its machine id) and its name, for people */
  machine: string; name: string;
  /** what it is doing: tags, art, convert, aiff, rename, move, delete, restore, undo, key, conflicts (do_all: written by older versions) */
  op: string;
  /** when the claim was made (renewals keep it): of two live claims the earlier wins */
  since: number;
  /** dead after this unless renewed */
  expires: number;
  /** the folder's name on that computer (for display where this computer hasn't got it) */
  label?: string;
}

export interface LeaseTiming {
  /** wait after writing a claim before reading again (the cloud client brings others' claims) */
  settleMs: number;
  /** a claim not renewed for this long is dead */
  ttlMs: number;
  /** how often a held claim is renewed (and the claims read again) */
  renewMs: number;
  /** one more look this long after a lease was taken (a claim the cloud client brought late,
   *  made earlier, wins), so two computers that both took it don't both work until renewMs */
  recheckMs: number;
  /** a released lease is kept this long for the next operation (no settle again) */
  lingerMs: number;
  /** `wait`: how often the folder is read again while another computer holds the lease */
  pollMs: number;
  /** per file system call (a cloud folder that doesn't answer) */
  ioTimeoutMs: number;
}
export const DEFAULT_TIMING: LeaseTiming = {
  settleMs: 3000, ttlMs: 10 * 60_000, renewMs: 2 * 60_000, recheckMs: 15_000, lingerMs: 15_000, pollMs: 5000, ioTimeoutMs: 10_000,
};

export interface LeaseEnv {
  /** the sync folder ("…/DJ HQ Sync") while sync is on here, else null: no leases at all */
  folder(): string | null;
  /** this computer */
  machine(): { id: string; name: string };
  fs?: SyncFs;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  timing?: Partial<LeaseTiming>;
}

/** A music folder to lease: its uid, and its name here (shown on other computers). */
export interface LeaseRoot { uid: string; label?: string; }

/** Who holds a lease, as the UI shows it ("<machine_name> is working: <op>"). */
export interface Holder { root_uid: string; machine: string; machine_name: string; op: string; since: number; expires: number; label?: string; }

/** The answer to a file operation another computer's lease blocks (HTTP 423). */
export function lockedError(h: Holder): Error {
  return Object.assign(new Error(`${h.machine_name || "Another computer"} is working on this music folder (${h.op}); try again when it is done`),
    { code: "sync_locked", vars: { machine_name: h.machine_name, machine: h.machine, op: h.op, since: h.since, root_uid: h.root_uid, ...(h.label ? { label: h.label } : {}) } });
}

export interface AcquireOptions {
  /** another computer has it: read again every pollMs until it is free, instead of sync_locked at once */
  wait?: boolean;
  /** with wait: give up (sync_locked) after this long */
  maxWaitMs?: number;
  /** with wait: called on every look while another computer has it (who) */
  onWait?: (h: Holder) => void;
  /** with wait: true stops the wait (sync_locked) */
  abort?: () => boolean;
}

/** A held set of leases. release() once when the operation is over; check() before each file
 *  (throws sync_locked when a lease was lost to a computer that claimed it earlier). */
export interface Lease {
  release(): void;
  check(): void;
  readonly lost: boolean;
  /** the roots it holds (none: nothing needed one, or the sync folder couldn't be written) */
  readonly roots: string[];
  /** the sync folder couldn't be written: the operation went ahead without a lease */
  readonly unavailable?: boolean;
}
const NO_LEASE: Lease = { release() {}, check() {}, lost: false, roots: [] };

// ---------------- claim files ----------------

export const claimFile = (rootUid: string, machineId: string) => `${LOCKS_DIR}/${rootUid}.${machineId}.json`;
const absOf = (dir: string, rel: string) => path.join(dir, ...rel.split("/"));
const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max ? v : null;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

/** A claim file's text, or null when it isn't one (files in the cloud folder are not trusted). */
export function parseClaim(text: string): LeaseClaim | null {
  let j: any;
  try { j = JSON.parse(text.replace(/^﻿/, "")); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j) || j.kind !== LEASE_KIND || j.v !== 1) return null;
  if (!isUid(j.root_uid) || !isMachineId(j.machine)) return null;
  const name = str(j.name, 200), op = str(j.op, 40), since = num(j.since), expires = num(j.expires);
  if (name === null || op === null || since === null || expires === null) return null;
  const label = str(j.label, 300);
  return { kind: LEASE_KIND, v: 1, root_uid: j.root_uid, machine: j.machine, name, op, since, expires, ...(label ? { label } : {}) };
}
export const claimText = (c: LeaseClaim) => JSON.stringify(c, null, 1) + "\n";

/** the claim that wins among live ones: earliest since, then the smaller machine id */
export function winner(claims: LeaseClaim[], now: number): LeaseClaim | null {
  let best: LeaseClaim | null = null;
  for (const c of claims) {
    if (c.expires <= now) continue;
    if (!best || c.since < best.since || (c.since === best.since && c.machine < best.machine)) best = c;
  }
  return best;
}
const holderOf = (c: LeaseClaim): Holder => ({ root_uid: c.root_uid, machine: c.machine, machine_name: c.name, op: c.op, since: c.since, expires: c.expires, ...(c.label ? { label: c.label } : {}) });

function timed<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  p.catch(() => {});
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error("the sync folder did not answer in time"), { code: "sync_timeout" })), ms); })])
    .finally(() => clearTimeout(t));
}

/** Every claim in the sync folder's locks/ (of one root when `rootUid` is given). A computer's
 *  claim found twice (a copy) counts once, the one that expires last. Never throws: a folder
 *  that can't be read has none. */
export async function readClaims(dir: string, rootUid?: string, o: { fs?: SyncFs; timeoutMs?: number } = {}): Promise<LeaseClaim[]> {
  const f = o.fs || nodeSyncFs, ms = o.timeoutMs ?? DEFAULT_TIMING.ioTimeoutMs;
  let names: string[];
  try { names = (await timed(f.readdir(absOf(dir, LOCKS_DIR)), ms)).filter((e) => e.isFile() && /\.json$/i.test(e.name)).map((e) => e.name); }
  catch { return []; }
  const best = new Map<string, LeaseClaim>();
  for (const n of names.sort()) {
    // our own names say whose claim it is: skip other roots' files unread
    const m = /^([0-9a-f]{16})\.[0-9a-f-]{36}\.json$/.exec(n);
    if (rootUid && m && m[1] !== rootUid) continue;
    let text: string;
    try { text = (await timed(f.readFile(absOf(dir, LOCKS_DIR + "/" + n)), ms)).toString("utf8"); } catch { continue; }
    const c = parseClaim(text);
    if (!c || (rootUid && c.root_uid !== rootUid)) continue;
    const k = c.root_uid + " " + c.machine, prev = best.get(k);
    if (!prev || c.expires > prev.expires) best.set(k, c);
  }
  return [...best.values()];
}

// ---------------- the leases of this computer ----------------

interface Held {
  uid: string; label?: string;
  /** operations holding it now (0 while it lingers) */
  refs: number;
  claim: LeaseClaim;
  lost: boolean;
  dir: string;
  /** let go (released, lost and dropped, or all released): nothing more is done with it, so a
   *  late release never removes a newer claim of this computer (same file name) */
  done?: boolean;
  /** a renewal writing the claim now (letting go waits for it, else it would put the file back) */
  io?: Promise<unknown>;
  renewTimer?: NodeJS.Timeout;
  recheckTimer?: NodeJS.Timeout;
  lingerTimer?: NodeJS.Timeout;
}

/** This computer's leases. One per process (syncmusic.ts makes it); tests make one per
 *  simulated computer. */
export class LeaseManager {
  private held = new Map<string, Held>();
  /** a lease being let go right now, per root: its file goes before this computer claims again */
  private leaving = new Map<string, Promise<void>>();
  /** a lease being taken right now, per root: a second operation waits for it */
  private taking = new Map<string, Promise<unknown>>();
  /** the last time the sync folder couldn't be written (operations went ahead without a lease) */
  unavailableAt = 0;
  readonly t: LeaseTiming;
  private f: SyncFs;
  constructor(private env: LeaseEnv) {
    this.t = { ...DEFAULT_TIMING, ...(env.timing || {}) };
    this.f = env.fs || nodeSyncFs;
  }
  private now() { return this.env.now ? this.env.now() : Date.now(); }
  private sleep(ms: number) { return this.env.sleep ? this.env.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms)); }
  private ioOpts() { return { fs: this.f, timeoutMs: this.t.ioTimeoutMs }; }

  /** Take the leases of these roots for `op` (in uid order, so two computers never wait on each
   *  other in a circle). Sync off (no folder) or no roots: a lease that holds nothing. Another
   *  computer holds one: throws sync_locked (lockedError), or with `wait` reads again every
   *  pollMs until it is free (onWait says who it waits for; maxWaitMs, then sync_locked). The
   *  sync folder can't be written: the operation goes ahead without a lease (`unavailable`). */
  async acquire(roots: LeaseRoot[], op: string, o: AcquireOptions = {}): Promise<Lease> {
    const dir = this.env.folder();
    const list = [...new Map(roots.filter((r) => r && isUid(r.uid)).map((r) => [r.uid, r])).values()].sort((a, b) => a.uid < b.uid ? -1 : 1);
    if (!dir || !list.length) return NO_LEASE;
    const got: Held[] = [];
    let unavailable = false;
    try {
      for (const r of list) {
        const h = await this.one(dir, r, op, o);
        if (h) got.push(h); else unavailable = true;
      }
    } catch (e) {
      for (const h of got) this.drop(h);
      throw e;
    }
    let released = false;
    const self = this;
    return {
      release() { if (released) return; released = true; for (const h of got) self.drop(h); },
      check() { const l = got.find((h) => h.lost); if (l) throw lockedError(self.lostTo(l)); },
      get lost() { return got.some((h) => h.lost); },
      roots: got.map((h) => h.uid),
      ...(unavailable ? { unavailable: true } : {}),
    };
  }

  private lostHolder = new Map<string, Holder>();
  private lostTo(h: Held): Holder {
    return this.lostHolder.get(h.uid) || { root_uid: h.uid, machine: "", machine_name: "", op: "", since: 0, expires: 0 };
  }

  /** one root: the held lease (re-entered), else claimed now; null when the folder can't be written */
  private async one(dir: string, r: LeaseRoot, op: string, o: AcquireOptions): Promise<Held | null> {
    const started = this.now();
    for (;;) {
      const h = this.held.get(r.uid);
      if (h && !h.lost && h.dir === dir) {
        h.refs++;
        if (h.lingerTimer) { clearTimeout(h.lingerTimer); h.lingerTimer = undefined; }
        return h;
      }
      const going = this.leaving.get(r.uid);
      if (going) { await going.catch(() => {}); continue; }
      const busy = this.taking.get(r.uid);
      if (busy) { await busy.catch(() => {}); continue; }
      const p = this.claim(dir, r, op);
      this.taking.set(r.uid, p);
      let res: { held: Held } | { holder: Holder } | null;
      try { res = await p; } finally { this.taking.delete(r.uid); }
      if (res === null) { this.unavailableAt = this.now(); return null; }
      if ("held" in res) return res.held;
      if (!o.wait || o.abort?.() || (o.maxWaitMs !== undefined && this.now() - started >= o.maxWaitMs)) throw lockedError(res.holder);
      try { o.onWait?.(res.holder); } catch { /* the caller's display */ }
      await this.sleep(this.t.pollMs);
      if (o.abort?.()) throw lockedError(res.holder);
    }
  }

  /** the protocol for one root: {held} won, {holder} another computer has it, null: no folder */
  private async claim(dir: string, r: LeaseRoot, op: string): Promise<{ held: Held } | { holder: Holder } | null> {
    const me = this.env.machine();
    const others = (await readClaims(dir, r.uid, this.ioOpts())).filter((c) => c.machine !== me.id);
    const first = winner(others, this.now());
    if (first) return { holder: holderOf(first) };
    const t0 = this.now();
    const mine: LeaseClaim = { kind: LEASE_KIND, v: 1, root_uid: r.uid, machine: me.id, name: me.name, op, since: t0, expires: t0 + this.t.ttlMs,
                               ...(r.label ? { label: r.label } : {}) };
    if (!(await this.write(dir, mine))) return null;
    await this.sleep(this.t.settleMs);
    const all = await readClaims(dir, r.uid, this.ioOpts());
    const back = all.find((c) => c.machine === me.id);
    // the folder didn't keep our claim (a cloud client put another version there): no lease to be had
    if (!back || back.since !== mine.since) { await this.remove(dir, r.uid, me.id); return null; }
    const w = winner(all, this.now());
    if (w && w.machine !== me.id) {
      // another computer claimed it first: back off
      await this.remove(dir, r.uid, me.id);
      return { holder: holderOf(w) };
    }
    const held: Held = { uid: r.uid, label: r.label, refs: 1, claim: mine, lost: false, dir };
    this.held.set(r.uid, held);
    this.lostHolder.delete(r.uid);
    if (this.t.renewMs > 0) {
      held.renewTimer = setInterval(() => { void this.renew(held); }, this.t.renewMs);
      held.renewTimer.unref?.();
    }
    if (this.t.recheckMs > 0 && (this.t.renewMs <= 0 || this.t.recheckMs < this.t.renewMs)) {
      held.recheckTimer = setTimeout(() => { held.recheckTimer = undefined; void this.renew(held); }, this.t.recheckMs);
      held.recheckTimer.unref?.();
    }
    return { held };
  }

  /** write a claim (atomic) and read it back; false when the folder can't be written */
  private async write(dir: string, c: LeaseClaim): Promise<boolean> {
    const file = absOf(dir, claimFile(c.root_uid, c.machine));
    try {
      await writeAtomic(file, claimText(c), this.ioOpts());
      const back = parseClaim((await timed(this.f.readFile(file), this.t.ioTimeoutMs)).toString("utf8"));
      return !!back && back.since === c.since && back.expires === c.expires;
    } catch { return false; }
  }
  private async remove(dir: string, rootUid: string, machine: string): Promise<void> {
    const file = absOf(dir, claimFile(rootUid, machine));
    for (let i = 0; ; i++) {
      try { await timed(this.f.unlink(file), this.t.ioTimeoutMs); return; }
      catch (e: any) {
        // gone already, or a folder that can't be written: nothing to do (it expires)
        if (i >= UNLINK_RETRY_MS.length || !["EBUSY", "EPERM", "EACCES"].includes(String(e?.code))) return;
        await this.sleep(UNLINK_RETRY_MS[i]);
      }
    }
  }

  /** a held lease: a new expiry, and a look at the others (a claim that came late but earlier wins) */
  async renew(h: Held): Promise<void> {
    if (this.held.get(h.uid) !== h || h.lost || h.done) return;
    const now = this.now();
    if (now >= h.claim.expires) {
      // overslept (the computer slept or hung): others may have taken it meanwhile; it is lost either way
      const w = winner((await readClaims(h.dir, h.uid, this.ioOpts())).filter((c) => c.machine !== h.claim.machine), now);
      if (h.done) return;
      return this.lose(h, w ? holderOf(w) : null);
    }
    const next: LeaseClaim = { ...h.claim, expires: now + this.t.ttlMs };
    const io = this.write(h.dir, next);
    h.io = io;
    const wrote = await io;
    if (h.io === io) h.io = undefined;
    if (h.done) return;   // let go meanwhile: that removes the file once this write is over
    if (wrote) h.claim = next;
    const all = await readClaims(h.dir, h.uid, this.ioOpts());
    if (h.done || h.lost) return;
    const w = winner([...all.filter((c) => c.machine !== h.claim.machine), h.claim], this.now());
    if (w && w.machine !== h.claim.machine) return this.lose(h, holderOf(w));
  }
  private async lose(h: Held, to: Holder | null): Promise<void> {
    h.lost = true;
    if (to) this.lostHolder.set(h.uid, to);
    if (h.renewTimer) clearInterval(h.renewTimer);
    if (h.recheckTimer) clearTimeout(h.recheckTimer);
    h.renewTimer = h.recheckTimer = undefined;
    await this.remove(h.dir, h.uid, h.claim.machine);
    if (h.refs <= 0) this.forget(h);
  }

  /** one operation lets go; the last one releases after lingerMs */
  private drop(h: Held): void {
    if (h.done) return;   // let go already (releaseAll): a newer lease of this root isn't this one's
    h.refs = Math.max(0, h.refs - 1);
    if (h.refs > 0) return;
    if (h.lost) return this.forget(h);
    if (this.t.lingerMs > 0) {
      h.lingerTimer = setTimeout(() => { h.lingerTimer = undefined; if (h.refs === 0) void this.letGo(h); }, this.t.lingerMs);
      h.lingerTimer.unref?.();
    } else void this.letGo(h);
  }
  private forget(h: Held): void {
    h.done = true;
    if (h.renewTimer) clearInterval(h.renewTimer);
    if (h.recheckTimer) clearTimeout(h.recheckTimer);
    if (h.lingerTimer) clearTimeout(h.lingerTimer);
    if (this.held.get(h.uid) === h) this.held.delete(h.uid);
  }
  private async letGo(h: Held): Promise<void> {
    if (h.done) return;
    this.forget(h);
    if (h.lost) return;   // removed when it was lost
    const p = (async () => {
      await h.io?.catch(() => {});
      await this.remove(h.dir, h.uid, h.claim.machine);
    })();
    this.leaving.set(h.uid, p);
    try { await p; } finally { if (this.leaving.get(h.uid) === p) this.leaving.delete(h.uid); }
  }

  /** Every lease this computer holds goes now (quit, sync switched off). */
  async releaseAll(): Promise<void> {
    const list = [...this.held.values()];
    for (const h of list) { h.refs = 0; await this.letGo(h); }
  }
  /** releaseAll for a process on its way out: synchronous, best effort (node fs only). */
  releaseAllSync(): void {
    for (const h of [...this.held.values()]) {
      this.forget(h);
      if (!h.lost) try { fs.unlinkSync(absOf(h.dir, claimFile(h.uid, h.claim.machine))); } catch { /* gone, or the folder went away */ }
    }
  }
  /** Claims this computer left behind (a crash, a quit that couldn't clean up) are removed,
   *  unless it holds them now, and so are other computers' claims dead for over a week (a
   *  computer that is gone for good). Run at start. Returns how many. */
  async cleanOwn(): Promise<number> {
    const dir = this.env.folder();
    if (!dir) return 0;
    const me = this.env.machine().id, now = this.now();
    let n = 0;
    for (const c of await readClaims(dir, undefined, this.ioOpts())) {
      const mine = c.machine === me && !this.held.has(c.root_uid) && !this.taking.has(c.root_uid) && !this.leaving.has(c.root_uid);
      if (!mine && !(c.machine !== me && now - c.expires > STALE_CLAIM_MS)) continue;
      await this.remove(dir, c.root_uid, c.machine);
      n++;
    }
    return n;
  }

  /** The live leases in the sync folder, one per root (the winning claim), this computer's own
   *  marked by `self`. Never throws. */
  async status(): Promise<(Holder & { self: boolean })[]> {
    const dir = this.env.folder();
    if (!dir) return [];
    const me = this.env.machine().id, now = this.now();
    const byRoot = new Map<string, LeaseClaim[]>();
    for (const c of await readClaims(dir, undefined, this.ioOpts())) byRoot.set(c.root_uid, [...(byRoot.get(c.root_uid) || []), c]);
    const out: (Holder & { self: boolean })[] = [];
    for (const [uid, list] of byRoot) {
      // our own lease as we hold it (the file may lag a renewal behind)
      const h = this.held.get(uid);
      const mine = h && !h.lost ? [h.claim] : [];
      const w = winner([...list.filter((c) => c.machine !== me), ...mine], now);
      if (w) out.push({ ...holderOf(w), self: w.machine === me });
    }
    for (const h of this.held.values()) if (!h.lost && !byRoot.has(h.uid)) out.push({ ...holderOf(h.claim), self: true });
    return out.sort((a, b) => a.root_uid < b.root_uid ? -1 : 1);
  }

  /** Who else holds the lease of this root now (a read of the folder, nothing written), else null. */
  async busy(rootUid: string): Promise<Holder | null> {
    const dir = this.env.folder();
    if (!dir) return null;
    const me = this.env.machine().id;
    const w = winner((await readClaims(dir, rootUid, this.ioOpts())).filter((c) => c.machine !== me), this.now());
    return w ? holderOf(w) : null;
  }

  /** this computer holds the root's lease now */
  holds(rootUid: string): boolean { const h = this.held.get(rootUid); return !!h && !h.lost; }
}
