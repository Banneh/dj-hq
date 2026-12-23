/** Track ids: text with a source prefix (docs/arch/core.md "Track ids and sources").
 *
 *  A SoundCloud id is its bare digits ("12345"), any other source's id is "<source>:<native id>"
 *  ("youtube:dQw4w9WgXcQ"). In memory every playlist track id is such a string. On disk (the database,
 *  snapshots, history, configuration files, sync documents) a SoundCloud id keeps its old form, a JSON
 *  number, so the previous release still opens what this one saved: `idIn` on every read, `idOut` on every
 *  write. */

export type TrackId = string;

/** the sources whose track ids are prefixed, and what the part after the prefix looks like */
const PREFIXED: Record<string, RegExp> = {
  youtube: /^[A-Za-z0-9_-]{11}$/,
  /** TIDAL calls its ids opaque: any run of these characters, never read as a number */
  tidal: /^[A-Za-z0-9_-]{1,64}$/,
  apple: /^\d{1,20}$/,
};
const DIGITS = /^\d{1,16}$/;

/** `v` is a valid track id: bare digits, or "<source>:<native>" of a registered source */
export function isTrackId(v: unknown): v is TrackId {
  if (typeof v !== "string") return false;
  if (DIGITS.test(v)) return true;
  const i = v.indexOf(":");
  if (i <= 0) return false;
  const re = PREFIXED[v.slice(0, i)];
  return !!re && re.test(v.slice(i + 1));
}

/** an id as read from disk, a document or a request: a safe integer or a digit string gives the digit
 *  string, a valid prefixed id itself, anything else null */
export function idIn(v: unknown): TrackId | null {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
  return isTrackId(v) ? v : null;
}

/** an id as written to disk or a document: bare digits become a JSON number (when it is a safe integer),
 *  everything else stays the string */
export function idOut(id: TrackId): number | string {
  if (DIGITS.test(id)) { const n = Number(id); if (Number.isSafeInteger(n)) return n; }
  return id;
}

/** the source an id belongs to: "soundcloud" for bare digits, else the prefix; null for no valid id */
export function sourceOfId(id: unknown): string | null {
  if (!isTrackId(id)) return null;
  const i = id.indexOf(":");
  return i < 0 ? "soundcloud" : id.slice(0, i);
}

/** the id as the SoundCloud API wants it (a number), null for another source's track */
export const scNumber = (id: TrackId): number | null => DIGITS.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : null;

/** the YouTube video id inside "youtube:<id>", else null */
export const youtubeVideo = (id: TrackId): string | null => sourceOfId(id) === "youtube" ? id.slice(8) : null;

// ---------------- the state's ids, in memory and on disk ----------------

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** one conversion for the three shapes a track id sits in; `f` is idIn or idOut */
type Conv = (id: any) => any;

function conv(f: Conv, v: any): any {
  const r = f(typeof v === "string" || typeof v === "number" ? (v as any) : null);
  return r === null || r === undefined ? v : r;
}
const idOf = (f: Conv) => (v: any): any => typeof v === "string" || typeof v === "number" ? conv(f, v) : v;

/** a PlTrack (or a Former) with its ids converted; the same object when nothing changes */
function trackWith(t: any, f: Conv): any {
  if (!isObj(t)) return t;
  const id = idOf(f)(t.id);
  const was: any[] | undefined = Array.isArray(t.was) ? t.was.map((w: any) => isObj(w) ? (idOf(f)(w.id) === w.id ? w : { ...w, id: idOf(f)(w.id) }) : w) : undefined;
  const wasSame = !was || t.was.every((w: any, i: number) => w === was[i]);
  if (id === t.id && wasSame) return t;
  const out: any = { ...t, id };
  if (was) out.was = was;
  return out;
}
const listWith = (l: any, f: Conv): any => Array.isArray(l) ? l.map(idOf(f)) : l;

/** a Found (or a candidate, which has more fields) with its id converted */
function foundWith(v: any, f: Conv): any {
  if (!isObj(v)) return v;
  const id = idOf(f)(v.id);
  return id === v.id ? v : { ...v, id };
}
/** a Free DL record (dl_origin): the track it came from, and the Found it was made from */
function originWith(d: any, f: Conv): any {
  const track = d.track === undefined ? undefined : idOf(f)(d.track);
  const of = d.of === undefined ? undefined : foundWith(d.of, f);
  if (track === d.track && of === d.of) return d;
  return { ...d, ...(track !== undefined ? { track } : {}), ...(of !== undefined ? { of } : {}) };
}

/** what Find all saw of a file (ScLook): its candidates are Found too */
function lookWith(v: any, f: Conv): any {
  return isObj(v) && Array.isArray(v.c) ? { ...v, c: v.c.map((x: any) => foundWith(x, f)) } : v;
}
/** the value of one record of a snapshot (`[map, key, value]`, what an Undo puts back) */
function recordWith(map: unknown, v: any, f: Conv): any {
  if (!isObj(v)) return v;
  return map === "found" ? foundWith(v, f) : map === "dl_origin" ? originWith(v, f) : map === "sc_look" ? lookWith(v, f) : v;
}
const snapWith = (sn: any, f: Conv): any => Array.isArray(sn)
  ? sn.map((e: any) => Array.isArray(e) && e.length >= 3 ? [e[0], e[1], recordWith(e[0], e[2], f), ...e.slice(3)] : e) : sn;

/** one history undo record: the ones that hold a track id, or a snapshot of records that do */
function undoWith(u: any, f: Conv): any {
  if (!isObj(u)) return u;
  const one = idOf(f);
  let out: any = u;
  const set = (k: string, v: any) => { if (v !== u[k]) out = { ...out, [k]: v }; };
  if (u.snap !== undefined) set("snap", snapWith(u.snap, f));
  switch (u.type) {
    case "gone": {
      set("track", trackWith(u.track, f));
      if (Array.isArray(u.former)) set("former", u.former.map((x: any) => isObj(x) ? { ...x, tid: one(x.tid), ...(x.snap !== undefined ? { snap: snapWith(x.snap, f) } : {}) } : x));
      break;
    }
    case "snap":
      if (isObj(u.freed)) set("freed", { ...u.freed, id: one(u.freed.id), ids: listWith(u.freed.ids, f) });
      break;
    case "move":
      if (isObj(u.origin)) set("origin", originWith(u.origin, f));
      break;
    default: break;
  }
  return out;
}

/** the state with every track id converted by `f`: libraries' tracks (and the ids of the old uploads they stand
 *  in for), `gone_asked`, the Free DL records and the history's undo records. A copy where something changes
 *  (the state itself is never touched), the same object where nothing does. */
function stateWith(st: any, f: Conv): any {
  if (!isObj(st)) return st;
  const out: any = { ...st };
  const one = idOf(f);
  if (Array.isArray(st.libraries)) {
    out.libraries = st.libraries.map((l: any) => {
      if (!isObj(l)) return l;
      const tracks = isObj(l.playlist) && Array.isArray(l.playlist.tracks) ? l.playlist.tracks : null;
      const nt = tracks ? tracks.map((t: any) => trackWith(t, f)) : null;
      const same = !nt || nt.every((t: any, i: number) => t === tracks![i]);
      const ga = l.gone_asked === undefined ? undefined : listWith(l.gone_asked, f);
      const gaSame = !ga || ga.every((x: any, i: number) => x === l.gone_asked[i]);
      if (same && gaSame) return l;
      const nl = { ...l };
      if (!same) nl.playlist = { ...l.playlist, tracks: nt };
      if (!gaSame) nl.gone_asked = ga;
      return nl;
    });
  }
  if (isObj(st.dl_origin)) {
    const o: Record<string, any> = {};
    for (const k of Object.keys(st.dl_origin)) {
      const d = st.dl_origin[k];
      o[k] = isObj(d) ? originWith(d, f) : d;
    }
    out.dl_origin = o;
  }
  // a track found for a file (Found), and what Find all saw (ScLook): their candidates are Found too
  if (isObj(st.found)) {
    const o: Record<string, any> = {};
    for (const k of Object.keys(st.found)) o[k] = foundWith(st.found[k], f);
    out.found = o;
  }
  if (isObj(st.sc_look)) {
    const o: Record<string, any> = {};
    for (const k of Object.keys(st.sc_look)) {
      o[k] = lookWith(st.sc_look[k], f);
    }
    out.sc_look = o;
  }
  if (isObj(st.history)) {
    const h: Record<string, any[]> = {};
    for (const k of Object.keys(st.history)) {
      const list = st.history[k];
      h[k] = Array.isArray(list) ? list.map((e: any) => isObj(e) && e.undo ? { ...e, undo: undoWith(e.undo, f) } : e) : list;
    }
    out.history = h;
  }
  return out;
}

/** the state as the code works on it: every track id a string. Done once, on load and on an import. */
export const stateIn = (st: any): any => stateWith(st, idIn);
/** the state as it goes to disk: a SoundCloud id a number again. A copy; STATE itself stays as it is. */
export const stateOut = (st: any): any => stateWith(st, (v) => typeof v === "string" ? idOut(v) : v);
/** a playlist track (PlTrack) as it goes to disk or a document: its id, and those of its old uploads */
export const trackOut = (t: any): any => trackWith(t, (v) => typeof v === "string" ? idOut(v) : v);
/** a playlist track as read from disk or a document */
export const trackIn = (t: any): any => trackWith(t, idIn);
/** a Found as it goes into a document, and as it comes out of one */
export const foundOut = (v: any): any => foundWith(v, (x) => typeof x === "string" ? idOut(x) : x);
export const foundIn = (v: any): any => foundWith(v, idIn);

/** does a library take part in sync and configuration files? Only SoundCloud's playlists do: another source's
 *  stay on this computer (a library without a source is SoundCloud's) */
export const syncsLibrary = (l: { source?: string } | null | undefined): boolean => !l || !l.source || l.source === "soundcloud";
