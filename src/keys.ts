/** Musical keys: read a key written in any of the usual notations, and write it in the one the
 *  user chose (Settings › Keys). A key is its tonic as a pitch class (0 = C … 11 = B) and
 *  whether it is minor. The same rules live in web/pages/keys.js for the page. */

export interface Key { pc: number; minor: boolean; }
export type KeyFormat = "camelot" | "musical" | "openkey";
export const KEY_FORMATS: KeyFormat[] = ["camelot", "musical", "openkey"];

const LETTER: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 };

/** "8A", "12B", "1m", "6d", "Am", "F#m", "Bbmaj", "A minor", "Ebmin", "C#", "Fis-moll", "As-dur"; null when it is none */
export function parseKey(s: string | null | undefined): Key | null {
  const v = String(s || "").trim();
  if (!v) return null;
  let m = /^0?(\d{1,2})\s*([ABab])$/.exec(v);   // Camelot
  if (m) {
    const n = Number(m[1]);
    if (n < 1 || n > 12) return null;
    const major = ((7 * (n - 8)) % 12 + 12) % 12;
    return m[2].toUpperCase() === "B" ? { pc: major, minor: false } : { pc: (major + 9) % 12, minor: true };
  }
  m = /^0?(\d{1,2})\s*([dmDM])$/.exec(v);   // Open Key: 1d = C major, 1m = A minor
  if (m) {
    const n = Number(m[1]);
    if (n < 1 || n > 12) return null;
    return parseKey(`${((n - 1 + 7) % 12) + 1}${m[2].toLowerCase() === "d" ? "B" : "A"}`);
  }
  m = /^([A-Ha-h])\s*(#|♯|b|♭|is|es|s)?\s*-?\s*(m|min|minor|moll|maj|major|dur)?$/.exec(v);
  if (!m) return null;
  let pc = LETTER[m[1].toLowerCase()];
  const acc = m[2] || "";
  if (acc === "#" || acc === "♯" || acc === "is") pc += 1;
  else if (acc === "b" || acc === "♭" || acc === "es" || acc === "s") pc -= 1;
  const q = (m[3] || "").toLowerCase();
  // "m" alone, min, minor, moll; Polish lower-case names ("a-moll" written as "a") stay major unless marked
  const minor = q === "m" || q === "min" || q === "minor" || q === "moll";
  return { pc: (pc + 12) % 12, minor };
}

/** the Camelot number (1-12) of a key */
export function camelotNum(k: Key): number {
  const major = k.minor ? (k.pc + 3) % 12 : k.pc;
  return ((8 + 7 * major) % 12) || 12;
}

const MAJOR_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_NAMES = ["Cm", "C#m", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm"];

export function formatKey(k: Key, fmt: KeyFormat): string {
  const n = camelotNum(k);
  if (fmt === "openkey") return `${((n - 8 + 12) % 12) + 1}${k.minor ? "m" : "d"}`;
  if (fmt === "musical") return (k.minor ? MINOR_NAMES : MAJOR_NAMES)[k.pc];
  return `${n}${k.minor ? "A" : "B"}`;
}

export const sameKey = (a: Key | null, b: Key | null) => !!a && !!b && a.pc === b.pc && a.minor === b.minor;
