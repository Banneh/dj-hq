/** The rekordbox page's server side: the library as rekordbox keeps it. The SQL lives in rekordbox.ts
 *  (readLibrary, readPlaylist, readCollection, editPlaylists); this module turns an intelligent playlist's
 *  rules into something readable, matches the tracks of a playlist to the collection's files, and logs
 *  an edit of the playlists with its Undo. `op` only reads and works while rekordbox runs; `edit` writes
 *  (rekordbox closed, see rekordbox.editPlaylists). */
import * as fs from "fs";
import * as core from "./core";
import * as rekordbox from "./rekordbox";
import { parseKey, formatKey } from "./keys";

/** one condition of an intelligent playlist: the property, rekordbox's operator number (1 =, 2 ≠, 3 >, 4 <,
 *  5 in range, 6 in the last N, 7 not in the last N, 8 contains, 9 doesn't, 10 starts with, 11 ends with),
 *  the unit and the value(s) as stored; `tag` is a My Tag rule's value by name, `color` a colour rule's */
export interface SmartRule { prop: string; op: number; unit: string; left: string; right: string; tag?: string | null; color?: string | null }

/** XML text of an attribute: the five named entities and numeric ones, in one pass (so "&amp;lt;" stays "&lt;") */
function unescapeXml(s: string): string {
  return s.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#[xX]([0-9a-fA-F]+));/g, (_m, name, dec, hex) => {
    if (name) return { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" }[name as string]!;
    const cp = dec != null ? Number(dec) : parseInt(hex, 16);
    try { return String.fromCodePoint(cp); } catch { return ""; }
  });
}
/** the attributes of one tag's text, in any order, in either kind of quote */
function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1]] = unescapeXml(m[2] ?? m[3] ?? "");
  return out;
}

/** rekordbox's SmartList XML as the rules it holds, or null when it can't be read (empty, not a single
 *  NODE with a LogicalOperator of 1 or 2, a condition without its property or operator) */
export function decodeSmart(xml: string | null): { match: "all" | "any"; rules: SmartRule[] } | null {
  if (typeof xml !== "string") return null;
  const text = xml.trim().replace(/^<\?xml[^>]*\?>\s*/, "");
  const whole = /^<NODE\b([^>]*?)(\/?)>([\s\S]*)$/.exec(text);
  if (!whole) return null;
  const node = attrsOf(whole[1]);
  const match = node.LogicalOperator === "1" ? "all" : node.LogicalOperator === "2" ? "any" : null;
  if (!match) return null;
  const body = whole[2] ? "" : whole[3];
  if (!whole[2] && !/<\/NODE>\s*$/.test(body)) return null;
  const inner = whole[2] ? "" : body.replace(/<\/NODE>\s*$/, "");
  if (/<NODE\b/.test(inner)) return null;   // one level of AND/OR only
  const rules: SmartRule[] = [];
  const re = /<CONDITION\b([^>]*?)\/?>(?:\s*<\/CONDITION>)?/g;
  let m: RegExpExecArray | null, rest = inner;
  while ((m = re.exec(inner))) {
    const a = attrsOf(m[1]);
    const op = Number(a.Operator);
    if (!a.PropertyName || a.Operator === undefined || a.Operator === "" || !isFinite(op)) return null;
    rules.push({ prop: a.PropertyName, op, unit: a.ValueUnit ?? "", left: a.ValueLeft ?? "", right: a.ValueRight ?? "" });
    rest = rest.replace(m[0], "");
  }
  if (rest.trim()) return null;   // anything else inside the NODE is not a condition: not what this reads
  return { match, rules };
}

const TEXT: Record<string, string> = {
  rb_db_missing: "no rekordbox database on this computer (is rekordbox 6 or 7 installed?)",
  rb_driver_missing: "the rekordbox database driver is not available in this build",
  rb_db_unreadable: "the rekordbox database could not be read (an unsupported rekordbox version?)",
  rb_schema_changed: "this rekordbox version keeps its collection differently; DJ HQ leaves it alone",
};
const fail = (code: string) => core.appError(code, TEXT[code] || "the rekordbox library could not be read");

/** the rows with the DJ HQ collection file each one is, its key in the user's notation and whether the file is on the disk */
async function withFiles(rows: rekordbox.RbRowRead[]): Promise<any[]> {
  const files = new Map<string, any>();
  for (const f of await core.collectionFiles()) files.set(core.rbPathKey(f.path), f);
  const fmt = core.keyFormat();
  return rows.map((r) => {
    const f = r.path ? files.get(core.rbPathKey(r.path)) : null;
    const k = parseKey(r.key);
    return { ...r, key_show: k ? formatKey(k, fmt) : r.key, file: f ? { path: f.path, disp: core.collDisplay(f.path), pic: !!f.pic } : null, exists: !!r.path && fs.existsSync(r.path) };
  });
}

/** the change the rekordbox page's header offers to undo: the newest playlist line that has an Undo, and only when the page made it
 *  (`page: 1`; a Set builder export and marked comments are newer lines without it), it isn't undone and rekordbox didn't change the
 *  playlists since (`stale`) */
function lastUndo(): { key: string; at: number; kind: string; vars: Record<string, string | number> } | null {
  const e = [...(core.STATE.history?.["rb:lib"] || [])].reverse().find((x) => x.undo);
  return e && e.undo.type === "rbpl" && e.undo.page && !e.undone && !e.stale ? { key: "rb:lib", at: e.at, kind: e.kind, vars: e.vars || {} } : null;
}

/** POST /api/rblib {op: "tree"}, {op: "list", id} or {op: "collection", only?: "orphans"}: read only, answers while rekordbox runs */
export async function op(data: any): Promise<any> {
  const what = String(data?.op || "");
  if (what === "tree") {
    const { lib, error } = rekordbox.readLibrary();
    if (!lib) throw fail(error || "rb_db_unreadable");
    const names = new Map<string, string>();
    for (const c of lib.tags) for (const v of c.values) names.set(v.id, v.name);
    const resolve = (r: SmartRule): SmartRule => {
      const p = r.prop.toLowerCase();
      if (p === "mytag") return { ...r, tag: names.get((Number(r.left) >>> 0).toString()) ?? null };
      if (p === "grouping") return { ...r, color: r.left === "" || r.left === "0" ? null : lib.colors[r.left] ?? null };
      return r;
    };
    return {
      source: lib.source, at: lib.at, cloud: lib.cloud, missing: lib.missing, tags: lib.tags, ver: lib.ver, collection: lib.collection,
      last_undo: lastUndo(),
      // what an edit needs: the connection switch, no trace of Cloud Library Sync, the write schema (whether rekordbox is closed is asked at the edit)
      edit: { on: rekordbox.isOn(), cloud: lib.cloud, schema: lib.schema },
      nodes: lib.nodes.map(({ smart, ...n }) => {
        if (n.kind !== "smart") return n;
        const d = decodeSmart(smart ?? null);
        return { ...n, smart: d ? { match: d.match, rules: d.rules.map(resolve) } : null };
      }),
    };
  }
  if (what === "list") {
    const id = String(data.id ?? "");
    if (!id) throw core.appError("bad_request", "a playlist id is needed");
    const { rows, ver, error } = rekordbox.readPlaylist(id);
    if (!rows) throw fail(error || "rb_db_unreadable");
    return { id, ver, rows: await withFiles(rows) };
  }
  // the whole collection ("*all") or the tracks that are in no playlist ("*none")
  if (what === "collection") {
    const only = data.only === "orphans" ? "orphans" : undefined;
    const { rows, error } = rekordbox.readCollection(only);
    if (!rows) throw fail(error || "rb_db_unreadable");
    return { id: only ? "*none" : "*all", rows: await withFiles(rows) };
  }
  throw core.appError("bad_request", "unknown rekordbox library operation");
}

/** POST /api/rblib/edit: one change of rekordbox's playlists, {op: "add" | "remove" | "reorder" | "create" | "rename" | "move" | "delete", ver, ...}
 *  (the fields of each op: rekordbox.planEdit; `ver` is the tree's or the list's `ver` the page drew). One action is one write and one
 *  Undo, logged under the key "rb:lib". Answers the tree as it is now, the target's list for an op on tracks, and `undo: [ref]`; a change
 *  that changes nothing answers `unchanged: true` and logs nothing. `page`: the rekordbox page asked, so its header offers the Undo
 *  (the tree's `last_undo`); the Set builder's calls go without it. */
export async function edit(data: any, { page = false }: { page?: boolean } = {}): Promise<any> {
  const r = await rekordbox.editPlaylists(data && typeof data === "object" ? data : {});
  const list = async (): Promise<any> => ["add", "remove", "reorder"].includes(String(data.op)) ? { list: await op({ op: "list", id: String(data.id) }) } : {};
  if (r.unchanged) return { ...(await op({ op: "tree" })), ...(await list()), unchanged: true, ...(r.skipped ? { skipped: r.skipped } : {}) };
  const ref = core.historyLog("rb:lib", r.kind!, r.vars!, { type: "rbpl", ...r.undo, ...(page ? { page: 1 } : {}) });
  core.saveState();
  return { ...(await op({ op: "tree" })), ...(await list()), ...(r.added != null ? { added: r.added } : {}), ...(r.skipped != null ? { skipped: r.skipped } : {}), undo: [ref] };
}
