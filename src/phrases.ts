/** rekordbox's phrase analysis: the PSSI section of a track's ANLZ .EXT file (next to the .DAT
 *  with the beat grid). Layout from the public reverse engineering of rekordbox's analysis files
 *  (Deep Symmetry, "rekordbox analysis files"), checked against real files: all numbers big-endian.
 *
 *  Section: tag "PSSI", header length (32), section length, then
 *    +12 u32 entry length (24)   +16 u16 entries   +18 u16 mood (1 high, 2 mid, 3 low)
 *    +26 u16 end beat            +30 u8  bank
 *  Entry (24 bytes): +0 u16 index (1…)  +2 u16 first beat (1-based, along the grid)  +4 u16 kind
 *    +7 k1  +9 k2  +19 k3 (variants of a kind)  +21 u8 fill  +22 u16 fill-in beat; the rest unknown.
 *  A phrase lasts until the next one starts; the last one until the end beat.
 *  rekordbox 6 can XOR-mask the section after the entry count; such a section is read, never written.
 *
 *  An edit moves where phrases start, leaves some out (merged into the one before), splits one (the
 *  same phrase twice in a row) and changes a phrase's kind: every entry keeps all its bytes but its
 *  index, its first beat, its fill-in and, when its kind changes, the kind and its variants (k1–k3,
 *  taken from a phrase of that kind in the file, else none). */
import * as crypto from "crypto";

export interface PhraseEntry { beat: number; kind: number; k1: number; k2: number; k3: number; fill: boolean; beat_fill: number }
export interface PhraseInfo { mood: number; end_beat: number; bank: number; list: PhraseEntry[]; masked: boolean; sha: string }
/** one phrase of an edit: where it starts, which of the file's phrases (1-based) it continues
 *  (the same one twice in a row: split), and optionally another kind */
export interface PhraseEdit { beat: number; from: number; kind?: number }
/** the kinds a phrase can have in each mood (1 high, 2 mid, 3 low) */
export const KINDS: Record<number, number[]> = { 1: [1, 2, 3, 5, 6], 2: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };

const MASK = [0xcb, 0xe1, 0xee, 0xfa, 0xe5, 0xee, 0xad, 0xee, 0xe9, 0xd2, 0xe9, 0xeb, 0xe1, 0xe9, 0xf3, 0xe8, 0xe9, 0xf4, 0xe1];
const BODY = 18;   // where the masked part starts: after the entry count

export const shaOf = (b: Buffer): string => crypto.createHash("sha1").update(b).digest("hex");

interface Found { at: number; hl: number; len: number; le: number; n: number; tag: Buffer; masked: boolean }

function unmask(t: Buffer, n: number): void {
  for (let i = BODY; i < t.length; i++) t[i] ^= (MASK[(i - BODY) % MASK.length] + n) & 0xff;
}

/** the PSSI section, unmasked (a copy); null when the file has none or it doesn't add up */
function find(b: Buffer): Found | null {
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "PMAI") return null;
  for (let p = b.readUInt32BE(4); p + 12 <= b.length;) {
    const tag = b.toString("latin1", p, p + 4), hl = b.readUInt32BE(p + 4), len = b.readUInt32BE(p + 8);
    if (len < 12 || p + len > b.length) return null;
    if (tag === "PSSI") {
      if (hl < 32 || len < hl) return null;
      const le = b.readUInt32BE(p + 12), n = b.readUInt16BE(p + 16);
      if (le < 24 || n < 1 || hl + le * n > len) return null;
      const t = Buffer.from(b.subarray(p, p + len));
      let masked = false;
      const mood = t.readUInt16BE(18);
      if (mood < 1 || mood > 3) { unmask(t, n); masked = true; }
      return { at: p, hl, len, le, n, tag: t, masked };
    }
    p += len;
  }
  return null;
}

function entries(f: Found): PhraseEntry[] {
  const out: PhraseEntry[] = [];
  for (let i = 0; i < f.n; i++) {
    const o = f.hl + i * f.le, t = f.tag;
    out.push({ beat: t.readUInt16BE(o + 2), kind: t.readUInt16BE(o + 4), k1: t[o + 7], k2: t[o + 9], k3: t[o + 19], fill: t[o + 21] !== 0, beat_fill: t.readUInt16BE(o + 22) });
  }
  return out;
}

/** The phrases of an .EXT file; null when it has none or they don't add up (a phrase list must
 *  be numbered 1…n, start on rising beats and end before the end beat). */
export function readPhrases(b: Buffer): PhraseInfo | null {
  const f = find(b);
  if (!f) return null;
  const t = f.tag, mood = t.readUInt16BE(18), end = t.readUInt16BE(26);
  if (mood < 1 || mood > 3) return null;
  const list = entries(f);
  for (let i = 0; i < f.n; i++) {
    if (t.readUInt16BE(f.hl + i * f.le) !== i + 1) return null;
    if (list[i].beat < 1 || (i && list[i].beat <= list[i - 1].beat)) return null;
  }
  if (end <= list[list.length - 1].beat) return null;
  return { mood, end_beat: end, bank: t[30], list, masked: f.masked, sha: shaOf(b) };
}

const bad = (text: string) => Object.assign(new Error(text), { code: "rb_phrases_bad" });

/** The file with its phrases changed to `edits`. Throws (code rb_phrases_bad / rb_phrases_masked /
 *  rb_no_phrases) when the edit doesn't fit the file's phrases. */
export function editPhrases(b: Buffer, edits: PhraseEdit[]): Buffer {
  const f = find(b);
  const info = readPhrases(b);
  if (!f || !info) throw Object.assign(new Error("this file has no phrase analysis"), { code: "rb_no_phrases" });
  if (f.masked) throw Object.assign(new Error("these phrases are stored in a form DJ HQ only reads"), { code: "rb_phrases_masked" });
  const old = info.list, end = info.end_beat;
  if (!Array.isArray(edits) || !edits.length) throw bad("no phrases");
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i];
    if (!Number.isInteger(e.beat) || !Number.isInteger(e.from) || e.from < 1 || e.from > old.length) throw bad("a phrase is not one of the file's");
    if (i && (e.from < edits[i - 1].from || e.beat <= edits[i - 1].beat)) throw bad("phrases out of order");
    if (e.beat < 1 || e.beat >= end) throw bad("a phrase starts outside the track");
    if (e.kind != null && !(KINDS[info.mood] || []).includes(e.kind)) throw bad("not a phrase kind of this mood");
  }
  if (edits[0].from !== 1 || edits[0].beat !== old[0].beat) throw bad("the first phrase starts where it started");
  const m = edits.length;
  const out = Buffer.alloc(f.hl + f.le * m);
  f.tag.copy(out, 0, 0, f.hl);
  out.writeUInt32BE(out.length, 8);
  out.writeUInt16BE(m, 16);
  for (let i = 0; i < m; i++) {
    const e = edits[i], o = f.hl + i * f.le;
    f.tag.copy(out, o, f.hl + (e.from - 1) * f.le, f.hl + e.from * f.le);
    out.writeUInt16BE(i + 1, o);
    out.writeUInt16BE(e.beat, o + 2);
    if (e.kind != null && e.kind !== old[e.from - 1].kind) {
      out.writeUInt16BE(e.kind, o + 4);
      const like = old.find((x) => x.kind === e.kind);
      out[o + 7] = like ? like.k1 : 0; out[o + 9] = like ? like.k2 : 0; out[o + 19] = like ? like.k3 : 0;
    }
    // the fill-in (+21 flag, +22 beat: rekordbox keeps the beat even with the flag off): a phrase
    // that spans what it spanned keeps its bytes; one that took others in, or moved, gets the
    // fill-in of the last phrase it ends with, when that one still falls inside it
    const next = i + 1 < m ? edits[i + 1].beat : end, lastFrom = i + 1 < m ? Math.max(e.from, edits[i + 1].from - 1) : old.length;
    const oldNext = lastFrom < old.length ? old[lastFrom].beat : end;
    if (lastFrom === e.from && e.beat === old[e.from - 1].beat && next === oldNext) continue;
    const src = f.hl + (lastFrom - 1) * f.le, fb = f.tag.readUInt16BE(src + 22);
    if (fb >= e.beat && fb < next) f.tag.copy(out, o + 21, src + 21, src + 24);
    else { out[o + 21] = 0; out.writeUInt16BE(0, o + 22); }
  }
  const res = Buffer.concat([b.subarray(0, f.at), out, b.subarray(f.at + f.len)]);
  res.writeUInt32BE(res.length, 8);   // the file's own length, in its PMAI header
  const back = readPhrases(res);
  if (!back || back.list.length !== m || back.list.some((x, i) => x.beat !== edits[i].beat || x.kind !== (edits[i].kind ?? old[edits[i].from - 1].kind)))
    throw bad("the changed phrases did not read back");
  return res;
}
