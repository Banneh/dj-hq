/** The notification list: what DJ HQ noticed and what was done, newest first, kept across restarts in
 *  <data folder>/notices.json. It is this computer's own: not in STATE (a save of STATE starts a sync),
 *  not exported, not imported. A write or read that fails never breaks the action it belongs to.
 *  Imports nothing from core (core hands it the data folder and its atomic writer). */
import * as fs from "fs";
import * as path from "path";

export interface NoticeItem {
  text: string; note?: string; mark?: "ok" | "fail" | "miss" | "add" | "remove";
  /** with `find`: clicking opens that playlist searched for it. `lib` is the playlist's uid (Library.uid):
   *  its id is this computer's and a playlist added later may get it again */
  lib?: string; find?: string;
  /** the track's id: the click searches for the title its row has by then, `find` when it is not listed */
  track?: string;
}
export interface Notice {
  id: number; at: number; kind: string; vars: Record<string, string | number>; tone: "info" | "ok" | "warn" | "fail";
  items?: NoticeItem[];
  /** how many items were left out */
  more?: number;
  /** a new entry with the same key replaces this one */
  key?: string;
  read?: boolean;
}
export interface NewNotice {
  kind: string; vars?: Record<string, string | number>; tone?: Notice["tone"]; items?: NoticeItem[]; read?: boolean; key?: string;
}

const MAX = 200, MAX_ITEMS = 100, MAX_TEXT = 300;
const KIND = /^[a-z][a-z0-9_]*$/;
const TONES = ["info", "ok", "warn", "fail"];
const MARKS = ["ok", "fail", "miss", "add", "remove"];

let FILE = "";
let WRITE: (file: string, text: string) => void = () => {};
let rev = 0, seq = 0;
let items: Notice[] = [];

const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
const cut = (s: string) => s.slice(0, MAX_TEXT);

function cleanItem(v: any): NoticeItem | null {
  if (!isObj(v) || typeof v.text !== "string") return null;
  const out: NoticeItem = { text: cut(v.text) };
  for (const k of ["note", "lib", "find", "track"] as const) {
    if (v[k] === undefined) continue;
    if (typeof v[k] !== "string") return null;
    out[k] = cut(v[k]);
  }
  if (v.mark !== undefined) {
    if (!MARKS.includes(v.mark)) return null;
    out.mark = v.mark;
  }
  return out;
}

/** the entry's own fields from checked values, or null when one of them is not what it must be */
function clean(n: any): Omit<Notice, "id" | "at"> | null {
  if (!isObj(n) || typeof n.kind !== "string" || !KIND.test(n.kind) || n.kind.length > MAX_TEXT) return null;
  if (n.vars !== undefined && !isObj(n.vars)) return null;
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(n.vars || {})) {
    if (typeof v === "string") vars[k] = cut(v);
    else if (typeof v === "number" && Number.isFinite(v)) vars[k] = v;
    else return null;
  }
  const tone = n.tone === undefined ? "info" : n.tone;
  if (!TONES.includes(tone)) return null;
  const out: Omit<Notice, "id" | "at"> = { kind: n.kind, vars, tone };
  if (n.items !== undefined) {
    if (!Array.isArray(n.items)) return null;
    const list = n.items.slice(0, MAX_ITEMS).map(cleanItem);
    if (list.some((x: NoticeItem | null) => !x)) return null;
    if (list.length) out.items = list as NoticeItem[];
    const left = n.items.length - list.length + (Number.isInteger(n.more) && n.more > 0 ? n.more : 0);
    if (left) out.more = left;
  }
  if (n.key !== undefined) {
    if (typeof n.key !== "string") return null;
    out.key = cut(n.key);
  }
  if (n.read) out.read = true;
  return out;
}

/** read the list of a data folder; a missing or damaged file is an empty list */
export function init(dataDir: string, write: (file: string, text: string) => void): void {
  FILE = path.join(dataDir, "notices.json");
  WRITE = write;
  rev = 0; seq = 0; items = [];
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
    if (!isObj(j) || !Array.isArray(j.items)) return;
    for (const v of j.items.slice(0, MAX)) {
      const n = clean(v);
      if (n && Number.isInteger(v.id) && Number.isFinite(v.at)) items.push({ id: v.id, at: v.at, ...n });
    }
    rev = Number.isInteger(j.rev) && j.rev > 0 ? j.rev : 0;
    seq = Math.max(Number.isInteger(j.seq) && j.seq > 0 ? j.seq : 0, ...items.map((n) => n.id));
  } catch { /* missing or damaged: empty */ }
}

function changed(): void {
  rev++;
  try { WRITE(FILE, JSON.stringify({ rev, seq, items })); }
  catch (e: any) { console.error("DJ HQ could not save its notifications: " + String(e?.message || e)); }
}

/** put an entry on top of the list; an invalid one is dropped. Never throws. */
export function add(n: NewNotice): void {
  try {
    const c = clean(n);
    if (!c) return;
    if (c.key !== undefined) items = items.filter((x) => x.key !== c.key);
    items.unshift({ id: ++seq, at: Date.now(), ...c });
    if (items.length > MAX) items.length = MAX;
    changed();
  } catch (e: any) { console.error("DJ HQ could not add a notification: " + String(e?.message || e)); }
}

const unread = () => items.filter((n) => !n.read).length;
export const summary = (): { rev: number; unread: number } => ({ rev, unread: unread() });
export const list = (): { rev: number; unread: number; items: Notice[] } => ({ ...summary(), items });

/** POST /api/notices: {op: "read"} (all) | {op: "drop", id} | {op: "clear"} | {op: "add", kind: "task", …}
 *  (what the page reports, stored read) */
export function op(data: any): { rev: number; unread: number; items: Notice[] } {
  if (data?.op === "read") {
    if (unread()) { items = items.map((n) => n.read ? n : { ...n, read: true }); changed(); }
  } else if (data?.op === "drop") {
    const left = items.filter((n) => n.id !== data.id);
    if (left.length !== items.length) { items = left; changed(); }
  } else if (data?.op === "clear") {
    if (items.length) { items = []; changed(); }
  } else if (data?.op === "add" && data.kind === "task") {
    add({ kind: "task", vars: data.vars, tone: data.tone, items: data.items, key: data.key, read: true });
  } else throw Object.assign(new Error("unknown notification operation"), { code: "bad_request" });
  return list();
}
