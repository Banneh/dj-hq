/* Shown paths (S16 of the screens runbook). A profile's home lies deep inside a sandbox slot
 * (`<slot>/<profile>/home`), so the page would show `~/djhq-screens/1/typical/home/Music/…` and two runs
 * in different slots would differ. The page instead sees the paths a user's computer has: the route
 * filter turns every real sandbox path in an answer into its shown form, and every shown path in a
 * request back into the real one, so the app's server, the handlers, the `{ file }` checks and
 * `run.sandbox` keep working on the real sandbox. `win.js` is the scenario's edge to the page and
 * translates the same way (its code to the page, its result back). The visible app (`--app`) is not
 * translated: its native dialogs show the real folders.
 *
 * The pairs, longest real path first; each matches the given and the canonical spelling of its real
 * path (case-insensitive on win32). Real to shown matches anywhere in a string; shown to real only at a
 * path boundary (nothing but the start of the string or a non-name character before it, the end of
 * the string or a separator after it), so `/Users/yours/x` stays as it is. */
"use strict";
const path = require("path");

/** the shown home per platform (the name scripts/lib/sync-mock.js uses) */
const HOMES = { darwin: "/Users/you", linux: "/home/you", win32: "C:\\Users\\you" };
const shownHome = (platform = process.platform) => HOMES[platform] || HOMES.linux;
/** the folder name of the profiles' stand-in for an external drive (`<home>/Volumes/<name>`, profiles.js) */
const DRIVE = "USB Drive";

/** the ordered pairs of one profile's sandbox: { real, shown, reason } */
function pairs(sandboxDir, profile, { platform = process.platform } = {}) {
  const P = platform === "win32" ? path.win32 : path.posix;
  const home = shownHome(platform);
  const base = P.join(sandboxDir, profile), realHome = P.join(base, "home");
  const by = (o) => o[platform] || o.linux;
  const list = [
    { real: P.join(realHome, "Volumes", DRIVE),
      shown: by({ darwin: "/Volumes/" + DRIVE, linux: "/media/you/" + DRIVE, win32: "E:" }),
      reason: "the profiles' stand-in for an external drive: where the platform mounts one" },
    { real: P.join(realHome, "Library", "Application Support", "DJ HQ"),
      shown: by({ darwin: P.join(home, "Library", "Application Support", "DJ HQ"), linux: P.join(home, ".config", "DJ HQ"), win32: P.join(home, "AppData", "Roaming", "DJ HQ") }),
      reason: "the data folder (DJHQ_DATA_DIR): the installed app keeps it in Electron's userData folder" },
    { real: realHome, shown: home,
      reason: "the profile's home (HOME, USERPROFILE): a user's home folder, the same in every slot" },
    { real: P.join(base, "tmp"),
      shown: by({ darwin: "/tmp", linux: "/tmp", win32: P.join(home, "AppData", "Local", "Temp") }),
      reason: "the run's temp folder (TMPDIR, TMP, TEMP): the platform's own" },
    { real: P.join(sandboxDir, "rekordbox"),
      shown: by({ darwin: P.join(home, "Library", "Pioneer", "rekordbox"), linux: P.join(home, "Library", "Pioneer", "rekordbox"), win32: P.join(home, "AppData", "Roaming", "Pioneer", "rekordbox") }),
      reason: "DJHQ_RB_DB: where rekordbox keeps master.db on that platform (src/rekordbox.ts masterDbPath)" },
  ];
  return list.sort((a, b) => b.real.length - a.real.length);
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** one direction: a regular expression over every key, longest first, and the map to its value */
function engine(entries, { left = "", right = "", ci }) {
  const map = new Map();
  for (const [k, v] of entries) { const key = ci ? k.toLowerCase() : k; if (!map.has(key)) map.set(key, v); }
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  if (!keys.length) return (s) => s;
  const re = new RegExp(left + "(" + keys.map(escRe).join("|") + ")" + right, "g" + (ci ? "i" : ""));
  return (s) => s.replace(re, (_m, k) => map.get(ci ? k.toLowerCase() : k));
}

/** a value with every string (and every key of an object) passed through `fn`; `changed` when one did */
function deep(v, fn) {
  let changed = false;
  const walk = (x) => {
    if (typeof x === "string") { const y = fn(x); if (y !== x) changed = true; return y; }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") { const o = {}; for (const [k, val] of Object.entries(x)) Object.defineProperty(o, walk(k), { value: walk(val), enumerable: true, writable: true, configurable: true }); return o; }
    return x;
  };
  const value = walk(v);
  return { value: changed ? value : v, changed };
}

class Shown {
  /** sandboxDir: the slot; profile: the worker's; canonical: the real spelling of a path (on this platform) */
  constructor(sandboxDir, profile, { platform = process.platform, canonical = null } = {}) {
    this.platform = platform;
    this.root = sandboxDir;
    this.home = shownHome(platform);
    this.pairs = pairs(sandboxDir, profile, { platform });
    const ci = platform === "win32";
    const spell = (p) => [...new Set([p, ...(canonical ? [canonical(p)] : [])])];
    for (const p of this.pairs) p.spellings = spell(p.real);
    const sep = ci ? "\\\\/" : "/";
    const outEntries = this.pairs.flatMap((p) => p.spellings.map((s) => [s, p.shown]));
    this.out = engine(outEntries, { right: "(?![A-Za-z0-9_-])", ci });
    // a sandbox path in JavaScript source: inside a JSON string a backslash is doubled
    const json = (s) => JSON.stringify(s).slice(1, -1);
    this.outCode = engine(outEntries.map(([k, v]) => [json(k), json(v)]), { right: "(?![A-Za-z0-9_-])", ci });
    this.in = engine(this.pairs.map((p) => [p.shown, p.real]), { left: "(?<![A-Za-z0-9_.~-])", right: `(?=$|[${sep}])`, ci });
    // a leftover sandbox path in a frame's text, also after the page shortened its start to "~"
    const P = ci ? path.win32 : path.posix;
    const tail = escRe(P.basename(P.dirname(sandboxDir))) + `[${sep}]` + escRe(P.basename(sandboxDir)) + `(?=$|[${sep}])`;
    this.leakRe = new RegExp([...spell(sandboxDir).map(escRe), tail].join("|"), ci ? "i" : "");
  }
  /** a string with every real sandbox path in its shown form */
  toShown(s) { return typeof s === "string" ? this.out(s) : s; }
  /** a string with every shown path, at a path boundary, in its real form */
  toReal(s) { return typeof s === "string" ? this.in(s) : s; }
  /** JavaScript source for the page (`win.js`): real paths shown, also inside JSON string literals */
  codeToShown(src) { return this.outCode(this.out(src)); }
  deepToShown(v) { return deep(v, (s) => this.out(s)); }
  deepToReal(v) { return deep(v, (s) => this.in(s)); }
  /** true when a text still holds a sandbox path (the finding `sandbox-path`) */
  leaks(text) { return this.leakRe.test(String(text)); }

  /** a request from the page (the route filter's `r`): query values and a JSON or text body, shown to
   *  real; `r.full`, `r.url`, `r.query`, `r.body` and `r.raw` follow. Returns true when anything changed. */
  inbound(r, contentType = "") {
    let changed = false;
    const q = r.full.indexOf("?");
    if (q >= 0) {
      const params = [...new URLSearchParams(r.full.slice(q + 1))];
      const next = params.map(([k, v]) => [k, this.toReal(v)]);
      if (next.some(([, v], i) => v !== params[i][1])) {
        r.full = r.full.slice(0, q) + "?" + next.map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
        r.query = Object.fromEntries(next);
        if (r.url) r.url = new URL(r.url).origin + r.full;
        changed = true;
      }
    }
    if (r.raw && r.raw.length && (!contentType || /json|text/i.test(contentType))) {
      if (r.body && typeof r.body === "object") {
        const d = this.deepToReal(r.body);
        if (d.changed) { r.body = d.value; r.raw = Buffer.from(JSON.stringify(d.value)); changed = true; }
      } else if (typeof r.body === "string") {
        const text = r.raw.toString("utf8");
        let parsed = false;
        try { JSON.parse(text); parsed = true; } catch { /* plain text */ }
        if (parsed) { const d = this.deepToReal(r.body); if (d.changed) { r.body = d.value; r.raw = Buffer.from(JSON.stringify(d.value)); changed = true; } }
        else { const t = this.toReal(text); if (t !== text) { r.body = t; r.raw = Buffer.from(t); changed = true; } }
      }
    }
    return changed;
  }
}

/** the translation of one worker: its slot and its profile, both spellings of every real path */
function forSandbox(sandboxDir, profile) {
  const { canonical } = require("./sandbox");
  return new Shown(sandboxDir, profile, { canonical });
}

module.exports = { HOMES, DRIVE, shownHome, pairs, Shown, forSandbox, deep };
