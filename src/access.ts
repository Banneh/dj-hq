/** The access key and the signed, encrypted addon build.
 *
 *  A key is 18 bytes (a key number and a 16-byte secret) and works on a limited number of
 *  computers at a time; the key service keeps the count. It binds the key to this computer's own
 *  device key on the first unlock, hands back the content key of the newest build for this app, and
 *  is asked again in the background. Every computer unlocks itself: the device key and the files
 *  here are never copied to another computer. The build itself sits next to a signed index as
 *  static files; the signature is checked against keys pinned in the app, so the service can never
 *  make the app run anything else. "Remove from this computer" tells the service to let go of this
 *  computer, so its place can be used by another one. A computer that holds the key can also ask
 *  for the list of the key's computers and tell the service to let go of another one.
 *
 *  The device key is an Ed25519 pair made on this computer. The service only ever sees its public
 *  half; nothing else about the computer is sent.
 *
 *  The first half of this file is pure (bytes in, verdict out; the signers are passed in), so it
 *  can be tested offline. The second half keeps the files in <userData>/addons/ and talks to the
 *  key service through whatever `request` it is handed. It never loads anything itself: it hands
 *  the decrypted files to the caller (src/addons.ts). */
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

// ---------------- the key ----------------

export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KEY_BYTES = 18;
const BODY_CHARS = 29;   // 144 bits and one zero bit of padding
const CHECK_CHARS = 3;   // the first 15 bits of sha256 of the 18 bytes

export interface AccessKey { keyNo: number; secret: Buffer; raw: Buffer }

/** MSB-first bits of `bytes`, `nbits` of them (zero padded), as Crockford characters. */
function toBase32(bytes: Buffer, nbits: number): string {
  let out = "";
  for (let i = 0; i < nbits; i += 5) {
    let v = 0;
    for (let j = 0; j < 5; j++) {
      const bit = i + j;
      const b = bit < bytes.length * 8 ? (bytes[bit >> 3] >> (7 - (bit & 7))) & 1 : 0;
      v = (v << 1) | b;
    }
    out += CROCKFORD[v];
  }
  return out;
}

const sha256 = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest();
const checkOf = (raw: Buffer) => toBase32(sha256(raw).subarray(0, 2), 15);

/** The 32 characters of a key in groups of 4. */
export function formatKey(raw: Buffer): string {
  if (raw.length !== KEY_BYTES) throw new Error("a key is 18 bytes");
  const s = toBase32(raw, BODY_CHARS * 5) + checkOf(raw);
  return (s.match(/.{4}/g) || []).join("-");
}

/** A pasted key, or null when it is not one. Case does not matter, O reads as 0, I and L as 1,
 *  spaces and dashes are dropped. */
export function parseKey(text: string): AccessKey | null {
  const s = String(text || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== BODY_CHARS + CHECK_CHARS) return null;
  const vals: number[] = [];
  for (const c of s) { const v = CROCKFORD.indexOf(c); if (v < 0) return null; vals.push(v); }
  const raw = Buffer.alloc(KEY_BYTES);
  let bit = 0;
  for (let i = 0; i < BODY_CHARS; i++) {
    for (let j = 4; j >= 0; j--, bit++) {
      const b = (vals[i] >> j) & 1;
      if (bit >= KEY_BYTES * 8) { if (b) return null; continue; }   // the padding bit must be 0
      if (b) raw[bit >> 3] |= 1 << (7 - (bit & 7));
    }
  }
  if (checkOf(raw) !== s.slice(BODY_CHARS)) return null;
  const keyNo = raw.readUInt16BE(0);
  if (keyNo < 1) return null;
  return { keyNo, secret: raw.subarray(2), raw };
}

// ---------------- the device key and signed requests ----------------

export interface Device { priv: crypto.KeyObject; pub: Buffer; id: string }

/** The raw 32-byte Ed25519 public key: the last 32 bytes of its SPKI DER. */
export const rawPublicKey = (k: crypto.KeyObject): Buffer =>
  Buffer.from((k.export({ type: "spki", format: "der" }) as Buffer).subarray(-32));

/** base64url(sha256(raw public key)), the first 22 characters. */
export const deviceIdOf = (pubRaw: Buffer): string => sha256(pubRaw).toString("base64url").slice(0, 22);

/** A device from its private key PEM; null when the PEM is not an Ed25519 private key. */
export function deviceFromPem(pem: string | Buffer): Device | null {
  try {
    const priv = crypto.createPrivateKey(pem);
    if (priv.asymmetricKeyType !== "ed25519") return null;
    const pub = rawPublicKey(crypto.createPublicKey(priv));
    return { priv, pub, id: deviceIdOf(pub) };
  } catch { return null; }
}

/** A new device key; `pem` is what goes to device.pem. */
export function newDevice(): Device & { pem: string } {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  return { ...deviceFromPem(pem)!, pem };
}

/** What a request signature covers. */
export const signingString = (method: string, urlPath: string, time: number, body: Buffer): string =>
  `djhq-req/1\n${method}\n${urlPath}\n${time}\n${sha256(body).toString("hex")}`;

/** The headers of a signed request. `time` is in unix seconds. */
export function signRequest(dev: Device, method: string, urlPath: string, body: Buffer, time: number): Record<string, string> {
  const sig = crypto.sign(null, Buffer.from(signingString(method, urlPath, time, body), "utf8"), dev.priv);
  return { "X-Device": dev.id, "X-Time": String(time), "X-Sig": sig.toString("base64") };
}

// ---------------- the add-on's own routes ----------------

/** The only paths an add-on may POST to on the key service. */
export const ADDON_PATH = /^\/v1\/addon\/[a-z0-9-]+$/;
/** The largest JSON body an add-on may send, in bytes. */
export const ADDON_BODY_MAX = 8 * 1024 * 1024;
/** How long an add-on POST may take. */
export const ADDON_TIMEOUT_MS = 20000;

/** The signed request an add-on POST becomes. Throws (and nothing is sent) on a path outside
 *  /v1/addon/<name>, a body that is not JSON or one over ADDON_BODY_MAX. `time` is in unix seconds. */
export function addonRequest(dev: Device, base: string, urlPath: string, body: unknown, time: number): { url: string; headers: Record<string, string>; body: Buffer } {
  if (typeof urlPath !== "string" || !ADDON_PATH.test(urlPath)) throw new Error("addon path not allowed");
  let text: string | undefined;
  try { text = JSON.stringify(body === undefined ? null : body); } catch { text = undefined; }
  if (typeof text !== "string") throw new Error("addon body is not JSON");
  const raw = Buffer.from(text, "utf8");
  if (raw.length > ADDON_BODY_MAX) throw new Error("addon body too large");
  const url = base + urlPath;
  const headers = { "Content-Type": "application/json", ...signRequest(dev, "POST", new URL(url).pathname, raw, time) };
  return { url, headers, body: raw };
}

// ---------------- the grant ----------------

export interface Grant { seq: number | null; ck: Buffer | null; minApp: string; checkedAt: number }

const isInt = (n: unknown, min = 0) => Number.isSafeInteger(n) && (n as number) >= min;

/** A grant from the key service; null when it is not one. `seq` null: no build for this app. */
export function parseGrant(g: any): Grant | null {
  if (!g || typeof g !== "object") return null;
  if (g.seq === null) return { seq: null, ck: null, minApp: "", checkedAt: Number(g.checkedAt) || 0 };
  if (!isInt(g.seq, 1) || typeof g.ck !== "string") return null;
  const ck = Buffer.from(g.ck, "base64");
  if (ck.length !== 32) return null;
  return { seq: g.seq, ck, minApp: typeof g.minApp === "string" ? g.minApp : "", checkedAt: Number(g.checkedAt) || 0 };
}
const grantJson = (g: Grant) => JSON.stringify({ seq: g.seq, ck: g.ck ? g.ck.toString("base64") : null, minApp: g.minApp, checkedAt: g.checkedAt });

/** How many computers the key is active on and may be active on, as the key service last said. */
export interface Devices { used: number; max: number }
/** `devices` from an answer of the key service; null when it sent none or not a pair of counts.
 *  The numbers come only from the service: the app has no limit of its own. */
export function parseDevices(d: any): Devices | null {
  if (!d || typeof d !== "object") return null;
  const ok = (n: unknown) => isInt(n) && (n as number) <= 1_000_000;
  return ok(d.used) && ok(d.max) ? { used: d.used, max: d.max } : null;
}

/** One computer of the key as the key service lists it; times in unix seconds. `current`: this one.
 *  `stale`: not seen for a long time, so it does not count toward the limit. */
export interface KeyComputer { id: string; current: boolean; boundAt: number; lastSeen: number | null; app: string; stale: boolean }
const COMPUTER_ID = /^[A-Za-z0-9_-]{22}$/;
/** `list` from an answer of the key service, this computer first; null when it is not a list of
 *  computers. */
export function parseComputers(list: any, ownId: string): KeyComputer[] | null {
  if (!Array.isArray(list) || list.length > 1000) return null;
  const own: KeyComputer[] = [], others: KeyComputer[] = [];
  for (const c of list) {
    if (!c || typeof c !== "object" || typeof c.id !== "string" || !COMPUTER_ID.test(c.id) || !isInt(c.boundAt)
        || (c.lastSeen != null && !isInt(c.lastSeen))) return null;
    const current = c.id === ownId;
    (current ? own : others).push({
      id: c.id, current, boundAt: c.boundAt, lastSeen: c.lastSeen ?? null,
      app: typeof c.app === "string" && c.app.length <= 60 ? c.app : "", stale: c.stale === true,
    });
  }
  return [...own, ...others];
}

// ---------------- the index and the build ----------------

export interface IndexBody {
  v: 2;
  addon: string;
  seq: number;
  api: { major: number; minor: number };
  minApp: string;
  file: string;
  size: number;
  sha256: string;
}

/** Why a file was not used. */
export type Problem = "bad_build" | "update_app" | "old";

export class AccessError extends Error {
  constructor(public code: Problem, why: string) { super(why); }
}
const fail = (code: Problem, why: string): never => { throw new AccessError(code, why); };

/** Check the signature of an index file against the pinned signers and parse its body. Throws
 *  `bad_build` for anything that is not a well-formed, validly signed index. */
export function verifyIndex(text: string | Buffer, signers: Readonly<Record<string, string>>): IndexBody {
  let outer: any;
  try { outer = JSON.parse(String(text)); } catch { fail("bad_build", "index is not json"); }
  if (!outer || typeof outer !== "object" || typeof outer.kid !== "string" || typeof outer.sig !== "string" || typeof outer.body !== "string")
    fail("bad_build", "index has the wrong shape");
  const pem = Object.hasOwn(signers, outer.kid) ? signers[outer.kid] : "";
  if (!pem) fail("bad_build", "unknown signer");
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from("addon-index/1\n" + outer.body, "utf8"), pem, Buffer.from(outer.sig, "base64"));
  } catch { ok = false; }
  if (!ok) fail("bad_build", "bad signature");
  let b: any;
  try { b = JSON.parse(outer.body); } catch { fail("bad_build", "body is not json"); }
  if (!b || b.v !== 2 || typeof b.addon !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(b.addon) || !isInt(b.seq, 1)
      || !b.api || !isInt(b.api.major) || !isInt(b.api.minor) || typeof b.minApp !== "string"
      || typeof b.file !== "string" || !isInt(b.size, 1) || typeof b.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(b.sha256))
    fail("bad_build", "body has the wrong shape");
  if (b.file !== `module-${b.seq}.bin`) fail("bad_build", "file name does not match seq");
  return b as IndexBody;
}

/** x.y.z of a version, a prerelease counted as its base version. */
const xyz = (v: string) => String(v).replace(/^v/, "").split("-")[0].split(".").map((n) => parseInt(n, 10) || 0);
/** a >= b by x.y.z, numerically */
export function versionAtLeast(a: string, b: string): boolean {
  const x = xyz(a), y = xyz(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
}

/** Whether this app may use a verified body: `old` below the seq threshold, `bad_build` when it
 *  is not the build the grant is for, `update_app` when it wants another host API or a newer app. */
export function acceptBody(b: IndexBody, o: { api: { major: number; minor: number }; appVersion: string; minSeq: number; grantSeq: number | null }): Problem | null {
  if (b.seq < o.minSeq) return "old";
  if (b.seq !== o.grantSeq) return "bad_build";
  if (b.api.major !== o.api.major || b.api.minor > o.api.minor) return "update_app";
  if (!versionAtLeast(o.appVersion, b.minApp)) return "update_app";
  return null;
}

/** iv(12) || ciphertext || tag(16) under AES-256-GCM; null when it does not open. */
function gcmOpen(key: Buffer, blob: Buffer, aad: string): Buffer | null {
  if (blob.length < 12 + 16) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
    d.setAAD(Buffer.from(aad, "utf8"));
    d.setAuthTag(blob.subarray(blob.length - 16));
    return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]);
  } catch { return null; }
}

export interface BuildFiles { main: string; ui: string; css: string }

/** Size and sha256 of a downloaded build, before anything else touches it. */
export function checkBin(bin: Buffer, b: IndexBody): void {
  if (bin.length !== b.size) fail("bad_build", "size does not match");
  if (sha256(bin).toString("hex") !== b.sha256.toLowerCase()) fail("bad_build", "sha256 does not match");
}

/** Check and decrypt a build with the content key from the grant. Throws `bad_build`. */
export function openBuild(bin: Buffer, b: IndexBody, ck: Buffer): BuildFiles {
  checkBin(bin, b);
  const plain = gcmOpen(ck, bin, `addon/1|${b.addon}|${b.seq}`);
  if (!plain) fail("bad_build", "does not decrypt");
  let j: any;
  try { j = JSON.parse(plain!.toString("utf8")); } catch { fail("bad_build", "not json"); }
  const f = j && j.files;
  if (!f || typeof f["main.js"] !== "string") fail("bad_build", "no main.js");
  const text = (n: string) => (typeof f[n] === "string" ? Buffer.from(f[n], "base64").toString("utf8") : "");
  return { main: text("main.js"), ui: text("ui.js"), css: text("ui.css") };
}

// ---------------- the key service ----------------

/** The key service: the static files and the key API on one host. Nothing is sent there until
 *  a key is pasted. */
export const BASE = "https://api.thisisyourdjhq.download";

/** The key service's address without a trailing slash. DJHQ_ADDON_URL replaces it (https, or
 *  http to this computer only). The signature protects the files wherever they come from. */
export function serviceUrl(env: NodeJS.ProcessEnv): string {
  let base = BASE;
  const o = String(env.DJHQ_ADDON_URL || "").trim();
  if (o) {
    try {
      const u = new URL(o);
      const local = u.protocol === "http:" && /^(127\.0\.0\.1|localhost)$/i.test(u.hostname);
      if (u.protocol === "https:" || local) base = o;
    } catch { /* keep the default */ }
  }
  return base.replace(/\/+$/, "");
}

/** DJHQ_ADDON_CHANNEL=staging reads the trial builds. */
export const channelOf = (env: NodeJS.ProcessEnv): "stable" | "staging" => (env.DJHQ_ADDON_CHANNEL === "staging" ? "staging" : "stable");

// ---------------- the store ----------------

const DAY = 24 * 60 * 60 * 1000;
/** how long the build keeps loading without a successful check */
export const OFFLINE_DAYS = 14;

export interface AccessState {
  /** the lowest seq this computer still accepts; it rises when a newer build is loaded */
  seqThreshold: number;
  /** ms of the last check the key service answered with a grant */
  lastOk: number;
  /** seq -> how often the build crashed */
  crashes: Record<string, number>;
  /** what the last check left for the card: "", "bad_build" or "update_app" */
  note: string;
  /** the key's computers as the last answer of the key service gave them; null when it gave none */
  devices: Devices | null;
}

export interface Response { status: number; bytes(): Promise<Buffer> }

export interface StoreCtx {
  /** <userData>/addons */
  dir: string;
  /** serviceUrl() */
  base: string;
  channel: "stable" | "staging";
  signers: Readonly<Record<string, string>>;
  api: { major: number; minor: number };
  appVersion: string;
  /** one HTTP request; network trouble throws */
  request(url: string, init: { method: "GET" | "POST"; headers?: Record<string, string>; body?: Buffer; signal?: AbortSignal }): Promise<Response>;
  writeAtomic(p: string, data: string | Buffer, mode: number): void;
  now?: () => number;
}

export interface Opened { body: IndexBody; files: BuildFiles }

/** What a refusal from the key service means for the card. `device_limit`: the key is active on
 *  as many computers as it may be; `in_use` is the same answer from an older service, which let a
 *  key work on one computer only. `refused`: the service answered but would not take the request
 *  (another 4xx, e.g. a version it does not know): not "offline", which would send the user to
 *  check a connection that works. */
export type Refusal = "not_accepted" | "revoked" | "device_limit" | "in_use" | "released" | "too_many" | "refused";

/** The files in <userData>/addons/ and the conversation with the key service. */
export function store(ctx: StoreCtx) {
  const now = () => (ctx.now ? ctx.now() : Date.now());
  const file = (n: string) => path.join(ctx.dir, n);
  const write = (n: string, data: string | Buffer) => {
    fs.mkdirSync(ctx.dir, { recursive: true, mode: 0o700 });
    ctx.writeAtomic(file(n), data, 0o600);
  };
  const read = (n: string): Buffer | null => { try { return fs.readFileSync(file(n)); } catch { return null; } };
  const indexPath = () => `/a/${ctx.api.major}/${ctx.channel === "staging" ? "staging/" : ""}`;

  const hasKey = () => fs.existsSync(file("key"));
  const key = (): AccessKey | null => { const b = read("key"); return b ? parseKey(b.toString("utf8")) : null; };
  const device = (): Device | null => { const b = read("device.pem"); return b ? deviceFromPem(b) : null; };
  const state = (): AccessState => {
    let s: any = null;
    try { s = JSON.parse(String(read("state.json"))); } catch {}
    return {
      seqThreshold: isInt(s?.seqThreshold) ? s.seqThreshold : 0,
      lastOk: Number(s?.lastOk) || 0,
      crashes: s?.crashes && typeof s.crashes === "object" ? s.crashes : {},
      note: typeof s?.note === "string" ? s.note : "",
      devices: parseDevices(s?.devices),
    };
  };
  const saveState = (s: AccessState) => write("state.json", JSON.stringify(s));
  /** the grant of the stored build (only ever saved together with that build) */
  const storedGrant = (): Grant | null => { try { return parseGrant(JSON.parse(String(read("grant.json")))); } catch { return null; } };
  const storedIndex = (): IndexBody | null => {
    const b = read("index.json");
    if (!b) return null;
    try { return verifyIndex(b, ctx.signers); } catch { return null; }
  };

  /** A JSON POST to the key service, signed by `dev` when given. Null on network trouble and when
   *  `signal` ends it. */
  async function post(p: string, body: object, dev: Device | null, signal?: AbortSignal): Promise<{ status: number; json: any } | null> {
    const url = ctx.base + p;
    const raw = Buffer.from(JSON.stringify(body), "utf8");
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (dev) Object.assign(headers, signRequest(dev, "POST", new URL(url).pathname, raw, Math.floor(now() / 1000)));
    try {
      const r = await ctx.request(url, { method: "POST", headers, body: raw, signal });
      let json: any = null;
      try { json = JSON.parse((await r.bytes()).toString("utf8")); } catch {}
      return signal?.aborted ? null : { status: r.status, json };
    } catch { return null; }
  }
  async function get(name: string): Promise<Buffer | null> {
    try {
      const r = await ctx.request(ctx.base + indexPath() + name, { method: "GET" });
      if (r.status !== 200) return null;
      return await r.bytes();
    } catch { return null; }
  }

  /** The build a grant is for: index and file fetched and checked from scratch. `offline` when a
   *  file could not be fetched; nothing is saved here. */
  async function fetchBuild(g: Grant, minSeq: number): Promise<{ text: Buffer; bin: Buffer; opened: Opened } | { problem: "offline" | "bad_build" | "update_app" }> {
    const text = await get("index.json");
    if (!text) return { problem: "offline" };
    let b: IndexBody;
    try { b = verifyIndex(text, ctx.signers); } catch { return { problem: "bad_build" }; }
    const no = acceptBody(b, { api: ctx.api, appVersion: ctx.appVersion, minSeq, grantSeq: g.seq });
    if (no) return { problem: no === "update_app" ? "update_app" : "bad_build" };
    const bin = await get(b.file);
    if (!bin) return { problem: "offline" };
    try { return { text, bin, opened: { body: b, files: openBuild(bin, b, g.ck!) } }; }
    catch { return { problem: "bad_build" }; }
  }
  /** keep only these builds */
  const prune = (keep: number[]) => {
    try {
      for (const n of fs.readdirSync(ctx.dir)) {
        const m = /^module-(\d+)\.bin$/.exec(n);
        if (m && !keep.includes(Number(m[1]))) fs.rmSync(file(n), { force: true });
      }
    } catch {}
  };
  const saveBuild = (g: Grant, f: { text: Buffer; bin: Buffer; opened: Opened }) => {
    write(f.opened.body.file, f.bin);
    write("index.json", f.text);
    write("grant.json", grantJson(g));
  };
  const refusal = (r: { status: number; json: any }): Refusal | null => {
    const e = r.json && typeof r.json.error === "string" ? r.json.error : "";
    if (e === "device_limit") return "device_limit";
    if (r.status === 409 || e === "in_use") return "in_use";
    if (r.status === 429) return "too_many";
    if (e === "revoked") return "revoked";
    if (e === "released" || e === "unknown_device") return "released";
    if (r.status === 403 || e === "not_accepted") return "not_accepted";
    if (r.status >= 400 && r.status < 500) return "refused";
    return null;   // 5xx: the service is in trouble, the same as offline
  };
  /** why the list or a deactivation did not work; "" for a 200. 404: an older key service. */
  const trouble = (r: { status: number; json: any } | null): string =>
    !r ? "offline" : r.status === 200 ? "" : r.status === 404 ? "unsupported" : refusal(r) || "offline";
  /** `dev` is still this computer's device key and the key is still here. While a request waits for
   *  its answer the key may be removed, and unlocked again: that answer is about the old device key. */
  const stillHere = (dev: Device): boolean => hasKey() && device()?.id === dev.id;

  return {
    hasKey,
    /** this computer's device key is there */
    hasDevice: (): boolean => !!device(),
    key,
    state,
    saveState,

    /** The stored build, checked from scratch, ready to load; or why not. Never touches the network. */
    open(): Opened | { problem: "lapsed" | "crashed" | "bad_build" | "update_app" | "none" } {
      const k = key();
      if (!k) return { problem: "none" };
      const s = state();
      if (now() - s.lastOk > OFFLINE_DAYS * DAY) return { problem: "lapsed" };
      const g = storedGrant();
      const b = storedIndex();
      if (!g || !g.seq || !g.ck || !b) return { problem: s.note === "update_app" ? "update_app" : "bad_build" };
      const no = acceptBody(b, { api: ctx.api, appVersion: ctx.appVersion, minSeq: s.seqThreshold, grantSeq: g.seq });
      if (no === "update_app") return { problem: "update_app" };
      if (no) return { problem: "bad_build" };
      if ((s.crashes[String(b.seq)] || 0) >= 2) return { problem: "crashed" };
      const bin = read(b.file);
      if (!bin) return { problem: "bad_build" };
      try { return { body: b, files: openBuild(bin, b, g.ck) }; } catch { return { problem: "bad_build" }; }
    },

    /** A build is running: it is the lowest this computer accepts from now on. */
    loaded(seq: number): void {
      const s = state();
      if (seq > s.seqThreshold) { s.seqThreshold = seq; saveState(s); }
      prune([seq, storedIndex()?.seq || seq]);
    },

    /** Count a crash against a build. */
    crashed(seq: number): void {
      const s = state();
      s.crashes[String(seq)] = (s.crashes[String(seq)] || 0) + 1;
      saveState(s);
    },

    /** Unlock with a pasted key: activate this computer, then fetch and check the build of the
     *  grant. A refusal leaves nothing behind. Once the service has accepted the key, the key is
     *  kept even when the build cannot be used yet (`kept`), so the background check retries. */
    async unlock(text: string): Promise<{ error: string; kept?: boolean } | Opened> {
      const k = parseKey(text);
      if (!k) return { error: "bad_format" };
      // the device key is written before the request, so an answer lost on the way is not a lost binding
      let dev = device();
      if (!dev) { const d = newDevice(); write("device.pem", d.pem); dev = d; }
      const r = await post("/v1/activate", {
        key: formatKey(k.raw), pub: dev.pub.toString("base64"), app: ctx.appVersion, api: ctx.api, channel: ctx.channel,
      }, null);
      if (!r) return { error: "offline" };
      const g = r.status === 200 && r.json ? parseGrant(r.json.grant) : null;
      if (!g) {
        const no = refusal(r);
        if (no && no !== "too_many" && no !== "refused") fs.rmSync(ctx.dir, { recursive: true, force: true });
        return { error: no || "offline" };
      }
      for (const n of ["key", "index.json", "grant.json", "state.json"]) fs.rmSync(file(n), { force: true });
      prune([]);
      const s: AccessState = { seqThreshold: 0, lastOk: now(), crashes: {}, note: "", devices: parseDevices(r.json.devices) };
      write("key", formatKey(k.raw) + "\n");
      if (g.seq === null) { s.note = "update_app"; saveState(s); return { error: "update_app", kept: true }; }
      const f = await fetchBuild(g, 0);
      if ("problem" in f) {
        s.note = f.problem === "offline" ? "" : f.problem;
        saveState(s);
        return { error: f.problem, kept: true };
      }
      saveBuild(g, f);
      saveState(s);
      return f.opened;
    },

    /** The background check. `offline`: nothing changed. `revoked` / `released`: the key no longer
     *  works on this computer; the caller stops the addon and calls remove(). `updated`: a newer
     *  build is stored for the next start. */
    async check(): Promise<{ result: "offline" | "revoked" | "released" | "ok" | "updated" | "bad_build" | "update_app" | "none" }> {
      if (!key()) return { result: "none" };
      const dev = device();
      if (!dev) return { result: "released" };   // without its device key this computer cannot prove anything
      const r = await post("/v1/refresh", { app: ctx.appVersion, channel: ctx.channel }, dev);
      if (!r) return { result: "offline" };
      const g = r.status === 200 && r.json ? parseGrant(r.json.grant) : null;
      if (!g) {
        const no = refusal(r);
        if (no === "revoked" || no === "released") return { result: no };
        return { result: "offline" };   // anything else the service says changes nothing here
      }
      const s = state();
      s.lastOk = now();
      s.note = "";
      s.devices = parseDevices(r.json.devices);
      if (g.seq === null) { s.note = "update_app"; saveState(s); return { result: "update_app" }; }
      const have = storedGrant();
      const stored = storedIndex();
      // the stored build is the grant's, or the grant is older than what this computer accepts
      if ((have && have.seq === g.seq && stored && stored.seq === g.seq && read(stored.file)) || g.seq < s.seqThreshold) {
        saveState(s);
        return { result: "ok" };
      }
      saveState(s);
      const f = await fetchBuild(g, s.seqThreshold);
      if ("problem" in f) {
        if (f.problem === "offline") return { result: "ok" };
        s.note = f.problem; saveState(s);
        return { result: f.problem };
      }
      saveBuild(g, f);
      return { result: "updated" };
    },

    /** Remove from this computer: tell the key service to let go of this computer (best effort),
     *  then delete the folder. `released`: the service confirmed it, this computer's place on the
     *  key is free for another one. */
    async release(): Promise<{ released: boolean }> {
      const dev = device();
      let released = false;
      if (dev && key()) {
        const r = await post("/v1/release", {}, dev);
        released = !!r && r.status === 200;
      }
      fs.rmSync(ctx.dir, { recursive: true, force: true });
      return { released };
    },

    /** The computers the key is active on, this one first; their count is kept with the state. */
    async computers(): Promise<{ computers: KeyComputer[]; devices: Devices | null } | { error: string }> {
      const dev = device();
      if (!dev || !key()) return { error: "unavailable" };
      const r = await post("/v1/devices", {}, dev, AbortSignal.timeout(ADDON_TIMEOUT_MS));
      if (!stillHere(dev)) return { error: "unavailable" };
      const no = trouble(r);
      if (no) return { error: no };
      const computers = parseComputers(r!.json?.list, dev.id);
      if (!computers) return { error: "refused" };
      const devices = parseDevices(r!.json.devices);
      if (devices) saveState({ ...state(), devices });   // read again: a check may have saved meanwhile
      return { computers, devices };
    },

    /** Tell the key service to let go of another computer of the key. This computer lets go of
     *  its own place with release(). */
    async deactivate(id: string): Promise<{ ok: true } | { error: string }> {
      const dev = device();
      if (!dev || !key()) return { error: "unavailable" };
      if (!COMPUTER_ID.test(id) || id === dev.id) return { error: "refused" };
      const r = await post("/v1/devices/release", { id }, dev, AbortSignal.timeout(ADDON_TIMEOUT_MS));
      if (!stillHere(dev)) return { error: "unavailable" };
      const no = trouble(r);
      return no ? { error: no } : { ok: true };
    },

    /** A signed POST for the add-on's own routes (/v1/addon/<name>), only while a key is
     *  stored. Rejects without sending on a bad path, a body over the limit or no key; network
     *  trouble and the time limit reject too. `json` is null when the answer is not JSON. */
    async addonPost(urlPath: string, body: unknown): Promise<{ status: number; json: any }> {
      if (typeof urlPath !== "string" || !ADDON_PATH.test(urlPath)) throw new Error("addon path not allowed");
      const dev = device();
      if (!dev || !key()) throw new Error("no access key on this computer");
      const req = addonRequest(dev, ctx.base, urlPath, body, Math.floor(now() / 1000));
      const r = await ctx.request(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(ADDON_TIMEOUT_MS) });
      let json: any = null;
      try { json = JSON.parse((await r.bytes()).toString("utf8")); } catch {}
      return { status: r.status, json };
    },

    /** Delete the folder without asking the key service. */
    remove(): void { fs.rmSync(ctx.dir, { recursive: true, force: true }); },

    /** The seq of the stored build (the build the next start loads). */
    storedSeq: (): number => (storedGrant()?.seq === storedIndex()?.seq ? storedIndex()?.seq || 0 : 0),
  };
}

export type Store = ReturnType<typeof store>;
