/** The sets of the Set builder page (AppState.sets), pure: no file system, no core. A set has a Bank of
 *  tracks, slots (a main track and alternatives) and the transitions saved for pairs of tracks. Every
 *  track is an absolute path; times are ms inside that file. */
import { randomUUID } from "crypto";

/** `aim`: the energy the DJ plans for the slot, 1 to 10 on the scale the page shows; absent or null: none */
export interface SetSlot { id: string; main: string | null; alts: string[]; aim?: number | null; }
/** a loop at a transition's marker: `bars` set bars from the marker, played `n` times in all */
export interface TransLoop { bars: number; n: number; }
/** where to leave `a` and where to enter `b`; it belongs to the pair, not to slot numbers, so it
 *  survives reordering and swaps. `nudge_a` and `nudge_b`: how much later (ms, negative: earlier) each deck sounds
 *  against the shared clock, found by ear on the decks; absent in a record saved before they existed, which reads as 0.
 *  `lap`: the overlap, whole bars of A before its exit at which B comes in (absent: 0, B comes in at the exit);
 *  `loop_a`: a loop from A's exit, `loop_b` one from B's entry (absent: none). Each is stored only when set */
export interface SetTrans { a: string; b: string; out_ms: number; in_ms: number; note: string; nudge_a?: number; nudge_b?: number;
  lap?: number; loop_a?: TransLoop; loop_b?: TransLoop; }
/** `at`: when it was made; `rev`: raised by every change but a saved transition (an Undo is refused past it); `bpm`: the set
 *  tempo typed by the user, null (or absent, in an older set) for the median of the main tracks */
export interface SetRec { id: string; name: string; at: number; rev: number; bank: string[]; slots: SetSlot[]; trans: SetTrans[]; bpm?: number | null; plan?: SetPlan; }
/** an energy band [low, high] */
export type Band = [number, number];
/** a stretch of a set plan: `min` whole minutes and the energy band its tracks stay in, either `rel`, against the
 *  plan's base level (whole -9 to 9), or `abs` (whole 1 to 10); exactly one of the two, low first */
export interface PlanPhase { id: string; name: string; min: number; rel?: Band; abs?: Band; }
/** a set plan: how long the set should be, minutes, its phases back to back from the start (they may add up to more
 *  or less than `len`) and its base level, whole 1 to 10 (absent: the page guesses it from the Bank) */
export interface SetPlan { len: number; base?: number; phases: PlanPhase[]; }
/** a set plan saved under a name, for any set (AppState.set_plans) */
export interface PlanTemplate { name: string; plan: SetPlan; }
export type Sets = Record<string, SetRec>;

export const NAME_MAX = 100;
export const NOTE_MAX = 500;
export const SETS_MAX = 200;
export const BANK_MAX = 2000;
export const SLOTS_MAX = 500;
export const ALTS_MAX = 50;
export const TRANS_MAX = 2000;
/** a deck's nudge: its limit (ms either way) and its step (web/pages/setdeck.js SB_NUDGE) */
export const NUDGE_MAX = 250;
const NUDGE_STEP = 0.1;
/** a transition's overlap, whole bars (web/pages/setmath.js SB_LAP); a loop's lengths, bars, and the most times it plays (SB_LOOP) */
export const LAP_MAX = 64;
export const LOOP_BARS = [1, 2, 4, 8, 16];
export const LOOP_N_MAX = 8;
/** the set tempo, BPM: its limits and step (web/pages/setmath.js SB_TEMPO) */
const TEMPO_MIN = 60, TEMPO_MAX = 200, TEMPO_STEP = 0.5;

/** the limits of a set plan and of the saved templates (web/pages/setmath.js SB_PLAN) */
export const PLAN_LEN_MIN = 10;
export const PLAN_LEN_MAX = 600;
export const PHASE_NAME_MAX = 40;
export const PHASE_MIN_MAX = 600;
export const PHASES_MAX = 20;
/** how far a relative band reaches from the base level, either way */
export const PHASE_REL_MAX = 9;
export const TEMPLATES_MAX = 100;

/** the operations that have an Undo (core.setsOp): the removals, and placing or moving a track or a slot */
export const UNDOABLE = new Set(["delete", "bank_remove", "slot_remove", "alt_remove", "trans_remove", "put", "slot_add", "slot_move"]);

export interface SetOpResult {
  changed: boolean;
  /** the set made (`create`), the slot made (`slot_add`) */
  id?: string;
  skipped?: number;
  /** how many things a removal took away */
  removed?: number;
}

const fail = (code: string, text: string) => Object.assign(new Error(text), { code });
const gone = () => fail("set_gone", "this set is not there any more");
const full = () => fail("set_full", "this set is full");

const paths = (v: unknown): string[] => (Array.isArray(v) ? v : []).filter((p): p is string => typeof p === "string" && !!p);
const path1 = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** a set tempo as stored: the number rounded to the step, or null for the median */
const tempoOf = (v: unknown): number | null => {
  if (v === null) return null;
  if (typeof v !== "number" || !isFinite(v) || v < TEMPO_MIN || v > TEMPO_MAX)
    throw fail("bad_request", `a set tempo is ${TEMPO_MIN} to ${TEMPO_MAX} BPM, or null`);
  return Math.round(v / TEMPO_STEP) * TEMPO_STEP;
};
const nameOf = (v: unknown): string => {
  const name = typeof v === "string" ? v.trim() : "";
  if (!name || name.length > NAME_MAX) throw fail("set_name_bad", `a name must have 1 to ${NAME_MAX} characters`);
  return name;
};
/** a nudge as stored: ms rounded to a tenth and held to the limit; 0 when absent */
const nudgeOf = (v: unknown): number => {
  if (v === undefined || v === null) return 0;
  const n = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
  if (!isFinite(n)) throw fail("bad_request", "a nudge is a number of ms");
  const r = Math.round(Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, n)) / NUDGE_STEP) * NUDGE_STEP;
  return Math.round(r * 10) / 10 + 0;   // + 0: no -0
};
/** an overlap as stored: a whole 0 to LAP_MAX; 0 when absent or null */
const lapOf = (v: unknown): number => {
  if (v === undefined || v === null) return 0;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > LAP_MAX) throw fail("bad_request", `an overlap is a whole 0 to ${LAP_MAX} bars`);
  return v;
};
/** a loop as stored: {bars, n} of the allowed lengths and counts, or null for none */
const loopOf = (v: unknown): TransLoop | null => {
  if (v === undefined || v === null) return null;
  const o = v as any;
  if (typeof o !== "object" || !LOOP_BARS.includes(o.bars) || !Number.isInteger(o.n) || o.n < 1 || o.n > LOOP_N_MAX)
    throw fail("bad_request", `a loop is {bars: ${LOOP_BARS.join(" | ")}, n: 1 to ${LOOP_N_MAX}}, or null`);
  return { bars: o.bars, n: o.n };
};
const sameLoop = (x: TransLoop | null | undefined, y: TransLoop | null | undefined): boolean => (x ? x.bars + "x" + x.n : "") === (y ? y.bars + "x" + y.n : "");
/** a slot's planned energy as stored: a whole 1 to 10, or null for none */
const aimOf = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  if (typeof v === "boolean" || !isFinite(n) || n < 1 || n > 10) throw fail("bad_request", "a planned energy is 1 to 10, or null");
  return Math.round(n);
};
const wholeOf = (v: unknown, lo: number, hi: number, what: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw fail("bad_request", `${what} is a whole ${lo} to ${hi}`);
  return v;
};
/** a band as stored: two whole numbers in `lo` to `hi`, the low one first */
const pairOf = (v: unknown, lo: number, hi: number): Band => {
  if (!Array.isArray(v) || v.length !== 2) throw fail("bad_request", "a phase's band is [low, high]");
  const out: Band = [wholeOf(v[0], lo, hi, "a phase's energy"), wholeOf(v[1], lo, hi, "a phase's energy")];
  if (out[0] > out[1]) throw fail("bad_request", "a phase's band has its low end first");
  return out;
};
/** a phase's band as stored. One of an earlier version ({from, to}: the energy going along the phase) is read as the
 *  fixed band between the two */
const bandOf = (p: any): { rel: Band } | { abs: Band } => {
  if (p?.rel !== undefined && p?.abs !== undefined) throw fail("bad_request", "a phase's band is relative or fixed, not both");
  if (p?.rel !== undefined) return { rel: pairOf(p.rel, -PHASE_REL_MAX, PHASE_REL_MAX) };
  if (p?.abs !== undefined) return { abs: pairOf(p.abs, 1, 10) };
  const from = wholeOf(p?.from, 1, 10, "a phase's energy"), to = wholeOf(p?.to, 1, 10, "a phase's energy");
  return { abs: [Math.min(from, to), Math.max(from, to)] };
};
/** a set plan as stored, every value checked: a wrong one is refused, nothing is clamped */
const planOf = (v: unknown): SetPlan => {
  const o = v as any;
  if (!o || typeof o !== "object" || !Array.isArray(o.phases) || o.phases.length > PHASES_MAX)
    throw fail("bad_request", `a set plan is {len, phases: up to ${PHASES_MAX}}`);
  const len = wholeOf(o.len, PLAN_LEN_MIN, PLAN_LEN_MAX, "a plan's length in minutes");
  const base = o.base === undefined || o.base === null ? {} : { base: wholeOf(o.base, 1, 10, "a plan's base level") };
  const ids = new Set<string>();
  const phases = o.phases.map((p: any): PlanPhase => {
    const id = typeof p?.id === "string" ? p.id : "", name = typeof p?.name === "string" ? p.name.trim() : "";
    if (!id || id.length > 64 || ids.has(id)) throw fail("bad_request", "every phase needs an id of its own");
    ids.add(id);
    if (!name || name.length > PHASE_NAME_MAX) throw fail("bad_request", `a phase's name has 1 to ${PHASE_NAME_MAX} characters`);
    return { id, name, min: wholeOf(p.min, 1, PHASE_MIN_MAX, "a phase's minutes"), ...bandOf(p) };
  });
  return { len, ...base, phases };
};
/** The set plans and saved templates an earlier version stored (phases with `from` and `to`) brought to the band
 *  shape, in place; answers whether one changed. No set gets a new `rev`: nothing the user sees was edited */
export function upgradePlans(sets: Sets, templates: PlanTemplate[]): boolean {
  let any = false;
  for (const plan of [...Object.values(sets).map((s) => s.plan), ...templates.map((t) => t.plan)]) {
    for (const p of (plan?.phases || []) as any[]) {
      if (p.from === undefined && p.to === undefined) continue;
      if (!p.rel && !p.abs) p.abs = [Math.min(p.from, p.to), Math.max(p.from, p.to)];
      delete p.from;
      delete p.to;
      any = true;
    }
  }
  return any;
}
const clampAt = (v: unknown, len: number): number => {
  const n = Math.round(Number(v));
  return v === undefined || v === null || !isFinite(n) ? len : Math.max(0, Math.min(len, n));
};

/** a slot with nothing in it: no main track, no alternatives */
const isEmptySlot = (s: SetSlot): boolean => !s.main && !s.alts.length;
/** the set ends with an empty slot, the place the next track goes (while the set has room); answers whether one was added */
export function trailSlot(set: SetRec): boolean {
  const last = set.slots[set.slots.length - 1];
  if ((last && isEmptySlot(last)) || set.slots.length >= SLOTS_MAX) return false;
  set.slots.push({ id: randomUUID(), main: null, alts: [] });
  return true;
}

/** add to the Bank what is not there yet; all or nothing when it would not fit */
function toBank(set: SetRec, add: string[]): number {
  const have = new Set(set.bank), fresh: string[] = [];
  for (const p of add) if (!have.has(p)) { have.add(p); fresh.push(p); }
  if (set.bank.length + fresh.length > BANK_MAX) throw full();
  set.bank.push(...fresh);
  return fresh.length;
}

/** Change one set of `sets` (or make or delete one). Every real change adds 1 to the set's `rev`, except a saved
 *  transition (`trans_set`): it saves itself while the user tunes, and must not take away the Undo of a placement. */
export function applySetOp(sets: Sets, data: any): SetOpResult {
  const op = String(data?.op || "");
  if (op === "create") {
    const name = nameOf(data.name);
    if (Object.keys(sets).length >= SETS_MAX) throw full();
    const id = randomUUID();
    sets[id] = { id, name, at: Date.now(), rev: 1, bank: [], slots: [], trans: [], bpm: null };
    trailSlot(sets[id]);
    return { changed: true, id };
  }
  const id = String(data?.id || "");
  const set = Object.prototype.hasOwnProperty.call(sets, id) ? sets[id] : null;
  if (!set) throw gone();
  if (op === "delete") {
    delete sets[id];
    return { changed: true, removed: 1 };
  }
  // the change is made on a copy, so an operation that fails half way (the set is full) leaves the set as it was
  const next: SetRec = JSON.parse(JSON.stringify(set));
  const slot = () => next.slots.find((s) => s.id === data.slot) || null;
  const out: SetOpResult = { changed: false };
  if (op === "rename") {
    const name = nameOf(data.name);
    if (name !== next.name) { next.name = name; out.changed = true; }
  } else if (op === "tempo_set") {
    const bpm = tempoOf(data.bpm);
    if (bpm !== (next.bpm ?? null)) { next.bpm = bpm; out.changed = true; }
  } else if (op === "bank_add") {
    out.changed = toBank(next, paths(data.paths)) > 0;
  } else if (op === "bank_remove") {
    const drop = new Set(paths(data.paths)), before = next.bank.length;
    next.bank = next.bank.filter((p) => !drop.has(p));
    out.removed = before - next.bank.length;
    out.changed = out.removed > 0;
  } else if (op === "slot_add") {
    if (next.slots.length >= SLOTS_MAX) throw full();
    const p = path1(data.path);
    const made: SetSlot = { id: randomUUID(), main: p, alts: [] };
    // the empty slot at the end stays last: a slot added at the end goes before it
    const last = next.slots[next.slots.length - 1], end = last && isEmptySlot(last) ? next.slots.length - 1 : next.slots.length;
    next.slots.splice(Math.min(clampAt(data.at, next.slots.length), end), 0, made);
    if (p) toBank(next, [p]);
    out.id = made.id;
    out.changed = true;
  } else if (op === "slot_remove") {
    const i = next.slots.findIndex((s) => s.id === data.slot);
    if (i >= 0) { next.slots.splice(i, 1); out.removed = 1; out.changed = true; }
  } else if (op === "slot_move") {
    const i = next.slots.findIndex((s) => s.id === data.slot);
    if (i >= 0) {
      const [moved] = next.slots.splice(i, 1);
      const at = clampAt(data.at, next.slots.length);
      next.slots.splice(at, 0, moved);
      out.changed = at !== i;
    }
  } else if (op === "put") {
    const s = slot(), p = path1(data.path);
    if (s && p) {
      if (data.as === "alt") {
        if (s.main !== p && !s.alts.includes(p)) {
          if (s.alts.length >= ALTS_MAX) throw full();
          s.alts.push(p);
          toBank(next, [p]);
          out.changed = true;
        }
      } else {
        if (s.main !== p) {
          const old = s.main, i = s.alts.indexOf(p);
          // an alternative of this slot: a swap; else the old main becomes the first alternative
          if (i >= 0) { if (old) s.alts[i] = old; else s.alts.splice(i, 1); }
          else if (old) {
            if (s.alts.length >= ALTS_MAX) throw full();
            s.alts.unshift(old);
          }
          s.main = p;
          out.changed = true;
        }
        if (toBank(next, [p])) out.changed = true;
      }
    }
  } else if (op === "plan_set") {
    // {plan: {len, base?, phases} | null}: the whole plan at once; null takes it away
    if (data.plan === undefined) throw fail("bad_request", "a set plan, or null for none");
    const plan = data.plan === null ? null : planOf(data.plan);
    if (JSON.stringify(plan) !== JSON.stringify(next.plan ? planOf(next.plan) : null)) {
      if (plan) next.plan = plan; else delete next.plan;
      out.changed = true;
    }
  } else if (op === "aim_set") {
    // {aims: {slot id: 1..10 | null}}: every slot named gets its planned energy; an unknown slot is skipped
    const aims = data.aims && typeof data.aims === "object" ? data.aims : {};
    const want = Object.entries(aims).map(([id, v]) => [id, aimOf(v)] as const);
    for (const [id, v] of want) {
      const s = next.slots.find((x) => x.id === id);
      if (!s) continue;
      if ((s.aim ?? null) !== v) { if (v == null) delete s.aim; else s.aim = v; out.changed = true; }
    }
  } else if (op === "alt_remove") {
    const s = slot(), i = s ? s.alts.indexOf(String(data.path)) : -1;
    if (s && i >= 0) { s.alts.splice(i, 1); out.removed = 1; out.changed = true; }
  } else if (op === "trans_set") {
    const a = path1(data.a), b = path1(data.b);
    const outMs = Math.round(Number(data.out_ms)), inMs = Math.round(Number(data.in_ms));
    if (a && b) {
      if (!isFinite(outMs) || !isFinite(inMs) || outMs < 0 || inMs < 0) throw fail("bad_request", "a transition needs the two times");
      const rec: SetTrans = { a, b, out_ms: outMs, in_ms: inMs, note: String(data.note ?? "").slice(0, NOTE_MAX),
        nudge_a: nudgeOf(data.nudge_a), nudge_b: nudgeOf(data.nudge_b) };
      const lap = lapOf(data.lap), la = loopOf(data.loop_a), lb = loopOf(data.loop_b);
      if (lap) rec.lap = lap;
      if (la) rec.loop_a = la;
      if (lb) rec.loop_b = lb;
      const i = next.trans.findIndex((t) => t.a === a && t.b === b);
      if (i < 0) {
        if (next.trans.length >= TRANS_MAX) throw full();
        next.trans.push(rec);
        out.changed = true;
      } else {
        const was = next.trans[i];
        if (was.out_ms !== rec.out_ms || was.in_ms !== rec.in_ms || was.note !== rec.note
          || (was.nudge_a ?? 0) !== rec.nudge_a || (was.nudge_b ?? 0) !== rec.nudge_b || (was.lap ?? 0) !== (rec.lap ?? 0)
          || !sameLoop(was.loop_a, rec.loop_a) || !sameLoop(was.loop_b, rec.loop_b)) { next.trans[i] = rec; out.changed = true; }
      }
    }
  } else if (op === "trans_remove") {
    const i = next.trans.findIndex((t) => t.a === data.a && t.b === data.b);
    if (i >= 0) { next.trans.splice(i, 1); out.removed = 1; out.changed = true; }
  } else {
    throw fail("bad_request", `unknown set operation: ${op}`);
  }
  if (out.changed) { trailSlot(next); if (op !== "trans_set") next.rev = set.rev + 1; sets[id] = next; }
  return out;
}

/** Save (`tpl_save` {name, plan}: the same name is written over) or delete (`tpl_delete` {name}) a saved set
 *  plan. Answers the list to keep; the given one is left alone. */
export function applyTemplateOp(list: PlanTemplate[], data: any): { changed: boolean; list: PlanTemplate[] } {
  const op = String(data?.op || ""), name = nameOf(data?.name);
  const i = list.findIndex((t) => t.name === name);
  if (op === "tpl_delete") return i < 0 ? { changed: false, list } : { changed: true, list: list.filter((_, k) => k !== i) };
  // a saved plan is for any set: it holds no base level
  const { base: _base, ...plan } = planOf(data.plan);
  if (i >= 0) return JSON.stringify(list[i].plan) === JSON.stringify(plan) ? { changed: false, list }
    : { changed: true, list: list.map((t, k) => k === i ? { name, plan } : t) };
  if (list.length >= TEMPLATES_MAX) throw fail("set_tpl_full", `there are ${TEMPLATES_MAX} saved plans already`);
  return { changed: true, list: [...list, { name, plan }] };
}

/** Files that changed their path (`to`: old → new): the sets follow, in place. A repeat this creates
 *  goes (in the Bank, inside a slot; of two transitions that become one pair the first stays), and
 *  each set that changed gets its `rev` raised. */
export function remapSets(sets: Sets, to: Map<string, string>): boolean {
  const at = (p: string) => to.get(p) ?? p;
  let any = false;
  for (const set of Object.values(sets)) {
    let changed = false;
    if (set.bank.some((p) => to.has(p))) {
      set.bank = [...new Set(set.bank.map(at))];
      changed = true;
    }
    for (const s of set.slots) {
      if (!(s.main && to.has(s.main)) && !s.alts.some((p) => to.has(p))) continue;
      s.main = s.main ? at(s.main) : null;
      s.alts = [...new Set(s.alts.map(at))].filter((p) => p !== s.main);
      changed = true;
    }
    if (set.trans.some((t) => to.has(t.a) || to.has(t.b))) {
      const seen = new Set<string>();
      set.trans = set.trans.map((t) => ({ ...t, a: at(t.a), b: at(t.b) })).filter((t) => {
        const pair = JSON.stringify([t.a, t.b]);
        if (seen.has(pair)) return false;
        seen.add(pair);
        return true;
      });
      changed = true;
    }
    if (changed) { set.rev++; any = true; }
  }
  return any;
}
