/* Offline tests of the access key, the signed build and the key service conversation (src/access.ts).
 *
 *   npm run test:access
 *
 * Everything is made here with throw-away keys: two signing keys, access keys, builds. The
 * signers are handed to the functions under test; the app's pinned ones are never touched. The
 * last part runs the store against a fake key service on 127.0.0.1 (it follows the contract:
 * activate, refresh, release, the list of a key's computers (/v1/devices), letting go of another
 * one (/v1/devices/release) and the static files; a key works on up to `max` computers and the
 * answers say how many it is on, and a key marked `old` answers like the older service: one
 * computer, 409 in_use, no count, 404 for the two computer routes) in a temp folder. Nothing
 * leaves this computer. */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const A = require("../dist/access");

let failed = 0, passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}
const code = (fn) => { try { fn(); return null; } catch (e) { return e.code || e.message; } };
const sha256hex = (b) => crypto.createHash("sha256").update(b).digest("hex");

// ---------------- fixtures ----------------

const pair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { pub: publicKey.export({ type: "spki", format: "pem" }), priv: privateKey };
};
const k1 = pair(), k2 = pair(), other = pair();
const SIGNERS = { k1: k1.pub, k2: k2.pub, k3: "" };
const API = { major: 1, minor: 0 };

const seal = (key, plain, aad) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
};
const makeKey = (keyNo) => {
  const raw = Buffer.concat([Buffer.from([keyNo >> 8, keyNo & 255]), crypto.randomBytes(16)]);
  return { raw, keyNo, secret: raw.subarray(2), text: A.formatKey(raw) };
};

/** a build and its signed index; `o` bends one thing at a time */
function makeBuild(o = {}) {
  const addon = o.addon || "testaddon1";
  const seq = o.seq || 5;
  const files = { "main.js": `module.exports.default = () => ({}); // ${seq}`, "ui.js": "/* ui */", "ui.css": "/* css */" };
  const ck = crypto.randomBytes(32);
  const plain = Buffer.from(JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString("base64")])) }));
  const bin = seal(ck, plain, o.aad || `addon/1|${addon}|${seq}`);
  const body = JSON.stringify({
    v: 2, addon, seq, api: o.api || API, minApp: o.minApp || "3.3.0", file: o.file || `module-${seq}.bin`,
    size: bin.length, sha256: sha256hex(o.hashOf || bin),
  });
  const signer = o.signWith || k1;
  const sig = crypto.sign(null, Buffer.from("addon-index/1\n" + body, "utf8"), signer.priv).toString("base64");
  const index = JSON.stringify({ kid: o.kid === undefined ? "k1" : o.kid, sig, body });
  return { index, bin, files, seq, addon, ck, minApp: o.minApp || "3.3.0" };
}

/** the whole check an app does with a grant and a build: verify, accept, open */
function load(b, o = {}) {
  const body = A.verifyIndex(b.index, o.signers || SIGNERS);
  const no = A.acceptBody(body, { api: o.api || API, appVersion: o.app || "3.3.0", minSeq: o.minSeq || 0, grantSeq: o.grantSeq === undefined ? b.seq : o.grantSeq });
  if (no) throw Object.assign(new Error(no), { code: no });
  return A.openBuild(o.bin || b.bin, body, o.ck || b.ck);
}

/** the contract's signing string, written out again here on purpose */
const reference = (method, p, time, body) => "djhq-req/1\n" + method + "\n" + p + "\n" + time + "\n" + sha256hex(body);
/** an SPKI public key from the raw 32 bytes */
const pubFromRaw = (raw) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });

(async () => {
  const key = makeKey(12);

  // ---------------- the key ----------------
  await test("a key round-trips: 32 characters in 8 groups of 4", () => {
    assert.match(key.text, /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    const k = A.parseKey(key.text);
    assert.strictEqual(k.keyNo, 12);
    assert.ok(k.secret.equals(key.secret));
    assert.strictEqual(A.formatKey(k.raw), key.text);
  });
  await test("a key reads in lower case, with spaces, O for 0 and I/L for 1", () => {
    const messy = key.text.toLowerCase().replace(/-/g, " ").replace(/0/g, "o").replace(/1/g, "l");
    assert.strictEqual(A.parseKey(messy).keyNo, 12);
  });
  await test("a typo, a wrong length, a set padding bit or key number 0 is not a key", () => {
    const s = key.text.replace(/-/g, "");
    const swap = s.slice(0, 5) + (s[5] === "A" ? "B" : "A") + s.slice(6);
    assert.strictEqual(A.parseKey(swap), null);
    assert.strictEqual(A.parseKey(s.slice(1)), null);
    assert.strictEqual(A.parseKey(s + "0"), null);
    assert.strictEqual(A.parseKey("U" + s.slice(1)), null);   // U is not in the alphabet
    assert.strictEqual(A.parseKey(makeKey(0).text), null);
    const last = A.CROCKFORD.indexOf(s[28]);
    const padded = s.slice(0, 28) + A.CROCKFORD[last | 1] + s.slice(29);
    if (padded !== s) assert.strictEqual(A.parseKey(padded), null);
  });

  // ---------------- the device and signed requests ----------------
  await test("device: raw public key is the last 32 bytes of SPKI, id is 22 chars of base64url(sha256)", () => {
    const d = A.newDevice();
    const spki = crypto.createPublicKey(d.priv).export({ type: "spki", format: "der" });
    assert.strictEqual(d.pub.length, 32);
    assert.ok(d.pub.equals(spki.subarray(spki.length - 32)));
    assert.strictEqual(d.id, crypto.createHash("sha256").update(d.pub).digest("base64url").slice(0, 22));
    assert.match(d.id, /^[A-Za-z0-9_-]{22}$/);
    const again = A.deviceFromPem(d.pem);
    assert.ok(again.pub.equals(d.pub));
    assert.strictEqual(A.deviceFromPem("nope"), null);
    assert.strictEqual(A.deviceFromPem(crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" })), null);
  });
  await test("signing: the signed string matches the contract and verifies with the raw public key", () => {
    const d = A.newDevice();
    const body = Buffer.from('{"app":"3.3.0","channel":"stable"}');
    assert.strictEqual(A.signingString("POST", "/v1/refresh", 1764500000, body), reference("POST", "/v1/refresh", 1764500000, body));
    const h = A.signRequest(d, "POST", "/v1/refresh", body, 1764500000);
    assert.strictEqual(h["X-Device"], d.id);
    assert.strictEqual(h["X-Time"], "1764500000");
    const pub = pubFromRaw(d.pub);
    const ok = (m, p, t, b) => crypto.verify(null, Buffer.from(reference(m, p, t, b)), pub, Buffer.from(h["X-Sig"], "base64"));
    assert.ok(ok("POST", "/v1/refresh", 1764500000, body));
    assert.ok(!ok("POST", "/v1/release", 1764500000, body));
    assert.ok(!ok("POST", "/v1/refresh", 1764500001, body));
    assert.ok(!ok("POST", "/v1/refresh", 1764500000, Buffer.from("{}")));
  });
  await test("addon post: the request is signed over the contract string for its path and body", () => {
    const d = A.newDevice();
    const r = A.addonRequest(d, "https://svc.example", "/v1/addon/ping-2", { a: 1, b: "x" }, 1764500000);
    assert.strictEqual(r.url, "https://svc.example/v1/addon/ping-2");
    assert.ok(r.body.equals(Buffer.from('{"a":1,"b":"x"}')));
    assert.strictEqual(r.headers["Content-Type"], "application/json");
    assert.strictEqual(r.headers["X-Device"], d.id);
    assert.strictEqual(r.headers["X-Time"], "1764500000");
    const pub = pubFromRaw(d.pub);
    const ok = (p, t, b) => crypto.verify(null, Buffer.from(reference("POST", p, t, b)), pub, Buffer.from(r.headers["X-Sig"], "base64"));
    assert.ok(ok("/v1/addon/ping-2", 1764500000, r.body));
    assert.ok(!ok("/v1/addon/ping", 1764500000, r.body));
    assert.ok(!ok("/v1/addon/ping-2", 1764500000, Buffer.from("{}")));
    // a base with a path prefix signs the full path the service sees
    const r2 = A.addonRequest(d, "http://127.0.0.1:9/p", "/v1/addon/x", undefined, 1764500000);
    assert.ok(r2.body.equals(Buffer.from("null")));
    assert.ok(crypto.verify(null, Buffer.from(reference("POST", "/p/v1/addon/x", 1764500000, r2.body)), pub, Buffer.from(r2.headers["X-Sig"], "base64")));
  });
  await test("addon post: only /v1/addon/<name> paths", () => {
    const d = A.newDevice();
    const bad = ["/v1/refresh", "/v1/release", "/v1/activate", "/v1/addon/", "/v1/addon", "/v1/addon/a/b", "/v1/addon/../refresh",
      "/v1/addon/A", "/v1/addon/a?x=1", "/v1/addon/a#x", "v1/addon/a", "//evil.example/v1/addon/a", "/v1/addon/a\n", "/v1/addon/a b", "", null, 5];
    for (const p of bad) assert.throws(() => A.addonRequest(d, "https://svc.example", p, {}, 1), /path not allowed/, String(p));
    for (const p of ["/v1/addon/a", "/v1/addon/ping-2", "/v1/addon/0-9"]) assert.ok(A.addonRequest(d, "https://svc.example", p, {}, 1));
  });
  await test("addon post: the body is JSON of at most 512 KB", () => {
    const d = A.newDevice();
    const pad = (n) => "x".repeat(n - 2);   // a JSON string of n bytes
    assert.strictEqual(A.ADDON_BODY_MAX, 8 * 1024 * 1024);
    assert.strictEqual(A.addonRequest(d, "https://s.example", "/v1/addon/a", pad(A.ADDON_BODY_MAX), 1).body.length, A.ADDON_BODY_MAX);
    assert.throws(() => A.addonRequest(d, "https://s.example", "/v1/addon/a", pad(A.ADDON_BODY_MAX + 1), 1), /too large/);
    const cyc = {}; cyc.self = cyc;
    assert.throws(() => A.addonRequest(d, "https://s.example", "/v1/addon/a", cyc, 1), /not JSON/);
    assert.throws(() => A.addonRequest(d, "https://s.example", "/v1/addon/a", () => 1, 1), /not JSON/);
  });
  await test("a build for host api minor 0 still loads on minor 1", () => {
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 1, minor: 0 } }), { api: { major: 1, minor: 1 } })), null);
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 1, minor: 1 } }), { api: { major: 1, minor: 1 } })), null);
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 1, minor: 2 } }), { api: { major: 1, minor: 1 } })), "update_app");
  });
  await test("grant: seq null, a short ck or a bad seq", () => {
    assert.deepStrictEqual(A.parseGrant({ seq: null }).seq, null);
    assert.strictEqual(A.parseGrant({ seq: 3, ck: crypto.randomBytes(16).toString("base64") }), null);
    assert.strictEqual(A.parseGrant({ seq: 0, ck: crypto.randomBytes(32).toString("base64") }), null);
    assert.strictEqual(A.parseGrant({ seq: 3, ck: crypto.randomBytes(32).toString("base64") }).ck.length, 32);
  });

  // ---------------- the build ----------------
  const good = makeBuild();
  await test("a good build loads", () => {
    const f = load(good);
    assert.strictEqual(f.main, good.files["main.js"]);
    assert.strictEqual(f.ui, good.files["ui.js"]);
    assert.strictEqual(f.css, good.files["ui.css"]);
  });
  await test("a build signed with k2 loads", () => { load(makeBuild({ kid: "k2", signWith: k2 })); });
  await test("a changed byte of the index is refused", () => {
    const j = JSON.parse(good.index);
    j.body = j.body.replace('"seq":5', '"seq":6');
    assert.strictEqual(code(() => load({ ...good, index: JSON.stringify(j) })), "bad_build");
    const raw = Buffer.from(good.index);
    raw[raw.length - 20] ^= 1;
    assert.ok(code(() => load({ ...good, index: raw })));
  });
  await test("an unknown kid, an empty signer or an empty kid is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ kid: "k9" }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ kid: "k3" }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ kid: "" }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ kid: "toString" }))), "bad_build");
  });
  await test("another signing key is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ signWith: other }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ kid: "k2", signWith: k1 }))), "bad_build");
  });
  await test("a seq below the threshold is refused", () => {
    assert.strictEqual(code(() => load(good, { minSeq: 6 })), "old");
    assert.strictEqual(code(() => load(good, { minSeq: 5 })), null);
  });
  await test("an index for another seq than the grant is refused", () => {
    assert.strictEqual(code(() => load(good, { grantSeq: 6 })), "bad_build");
    assert.strictEqual(code(() => load(good, { grantSeq: null })), "bad_build");
  });
  await test("a wrong api is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 2, minor: 0 } }))), "update_app");
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 1, minor: 1 } }))), "update_app");
    assert.strictEqual(code(() => load(makeBuild({ api: { major: 1, minor: 1 } }), { api: { major: 1, minor: 2 } })), null);
  });
  await test("a too-high minApp is refused; versions compare as numbers", () => {
    assert.strictEqual(code(() => load(makeBuild({ minApp: "3.4.0" }))), "update_app");
    assert.strictEqual(code(() => load(makeBuild({ minApp: "3.3.0" }), { app: "3.3.0-beta.2" })), null);
    assert.strictEqual(code(() => load(makeBuild({ minApp: "3.3.0" }), { app: "3.2.9" })), "update_app");
    assert.strictEqual(code(() => load(makeBuild({ minApp: "3.9.0" }), { app: "3.10.0" })), null);
  });
  await test("a sha256 or size mismatch is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ hashOf: Buffer.from("x") }))), "bad_build");
    const bin = Buffer.from(good.bin); bin[20] ^= 1;
    assert.strictEqual(code(() => load(good, { bin })), "bad_build");
    assert.strictEqual(code(() => load(good, { bin: good.bin.subarray(1) })), "bad_build");
  });
  await test("a wrong content key is refused", () => {
    assert.strictEqual(code(() => load(good, { ck: crypto.randomBytes(32) })), "bad_build");
  });
  await test("a wrong AAD is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ aad: "addon/1|testaddon1|4" }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ aad: "addon/1|otheraddon|5" }))), "bad_build");
  });
  await test("a file name that does not match seq is refused", () => {
    assert.strictEqual(code(() => load(makeBuild({ file: "module-4.bin" }))), "bad_build");
    assert.strictEqual(code(() => load(makeBuild({ file: "../x.bin" }))), "bad_build");
  });
  await test("the service URL takes https, and http only to this computer; staging is a channel", () => {
    assert.strictEqual(A.serviceUrl({}), A.BASE);
    assert.strictEqual(A.serviceUrl({ DJHQ_ADDON_URL: "https://x.example/" }), "https://x.example");
    assert.strictEqual(A.serviceUrl({ DJHQ_ADDON_URL: "http://127.0.0.1:9/p/" }), "http://127.0.0.1:9/p");
    assert.strictEqual(A.serviceUrl({ DJHQ_ADDON_URL: "http://localhost:9" }), "http://localhost:9");
    assert.strictEqual(A.serviceUrl({ DJHQ_ADDON_URL: "http://evil.example" }), A.BASE);
    assert.strictEqual(A.channelOf({ DJHQ_ADDON_CHANNEL: "staging" }), "staging");
    assert.strictEqual(A.channelOf({}), "stable");
  });

  // ---------------- the store, against a fake key service ----------------
  let clock = Date.parse("2026-11-30T12:00:00Z");
  const svc = {
    keys: new Map(),   // keyNo -> { secretSha, revoked, max, old, devices: Map deviceId -> raw pub, seen: Map deviceId -> { boundAt, lastSeen, app } }
    builds: [],        // { seq, ck, minApp, channel, index, bin }
    requests: 0,
    up: true,
    failedActivate: 0,
    addonPosts: 0,
  };
  const addKey = (k, o = {}) => svc.keys.set(k.keyNo, { secretSha: sha256hex(k.secret), revoked: false, max: o.max ?? 3, old: !!o.old, devices: new Map(), seen: new Map() });
  const on = (keyNo) => [...svc.keys.get(keyNo).devices.keys()].sort();
  /** the count the answers carry; none from an older service, a bad one when the test asks for it */
  const countOf = (row) => (row.old ? {} : { devices: svc.badDevices ? { used: String(row.devices.size), max: row.max } : { used: row.devices.size, max: row.max } });
  const ship = (b, channel = "stable", serveBin = b.bin) => svc.builds.push({ seq: b.seq, ck: b.ck, minApp: b.minApp, channel, index: b.index, bin: serveBin });
  const xyz = (v) => v.split("-")[0].split(".").map(Number);
  const le = (a, b) => { const x = xyz(a), y = xyz(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return true; };
  const grantFor = (app, channel) => {
    const b = svc.builds.filter((x) => x.channel === channel && le(x.minApp, app)).sort((a, z) => z.seq - a.seq)[0];
    return b ? { seq: b.seq, ck: b.ck.toString("base64"), minApp: b.minApp, checkedAt: Math.floor(clock / 1000) } : { seq: null };
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      svc.requests++;
      const raw = Buffer.concat(chunks);
      const send = (status, j) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(j)); };
      const url = new URL(req.url, "http://x");
      // the static files
      const m = /^\/a\/1\/(staging\/)?(index\.json|module-(\d+)\.bin)$/.exec(url.pathname);
      if (req.method === "GET" && m) {
        const ch = m[1] ? "staging" : "stable";
        const list = svc.builds.filter((x) => x.channel === ch).sort((a, z) => z.seq - a.seq);
        if (m[2] === "index.json") { if (!list[0]) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(list[0].index); }
        const b = svc.builds.find((x) => x.seq === Number(m[3]));
        if (!b) { res.writeHead(404); return res.end(); }
        res.writeHead(200); return res.end(b.bin);
      }
      if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return send(404, { error: "not_found" });
      let body; try { body = JSON.parse(raw.toString("utf8")); } catch { return send(400, { error: "bad_request" }); }
      if (url.pathname === "/v1/activate") {
        if (svc.badRequest) return send(400, { error: "bad_request" });   // e.g. a version it doesn't know
        if (svc.failedActivate >= 10) return send(429, { error: "rate_limited" });
        const k = A.parseKey(body.key);
        const row = k && svc.keys.get(k.keyNo);
        if (!row || row.secretSha !== sha256hex(k.secret)) { svc.failedActivate++; return send(403, { error: "not_accepted" }); }
        if (row.revoked) return send(403, { error: "revoked" });
        const pub = Buffer.from(String(body.pub || ""), "base64");
        if (pub.length !== 32) return send(400, { error: "bad_request" });
        const id = crypto.createHash("sha256").update(pub).digest("base64url").slice(0, 22);
        const mine = row.devices.get(id);
        if (!(mine && mine.equals(pub))) {
          // a full key takes no other computer; a computer holds one key (it moves when there is room)
          if ([...row.devices.keys()].filter((d) => d !== id).length >= (row.old ? 1 : row.max)) return send(409, { error: row.old ? "in_use" : "device_limit" });
          for (const r of svc.keys.values()) r.devices.delete(id);
          row.devices.set(id, pub);
          row.seen.set(id, { boundAt: Math.floor(clock / 1000), lastSeen: null, app: null });
        }
        Object.assign(row.seen.get(id), { lastSeen: Math.floor(clock / 1000), app: body.app });
        return send(200, { keyNo: k.keyNo, grant: grantFor(body.app, body.channel), ...countOf(row) });
      }
      // signed
      const t = Number(req.headers["x-time"]);
      if (!Number.isFinite(t) || Math.abs(Math.floor(clock / 1000) - t) > 300) return send(401, { error: "bad_time" });
      const dev = String(req.headers["x-device"] || "");
      const entry = [...svc.keys.entries()].find(([, r]) => r.devices.has(dev));
      if (!entry) {
        // a device the service once knew but whose key was reset
        if (svc.known.has(dev)) return send(403, { error: "released" });
        return send(401, { error: "unknown_device" });
      }
      const [keyNo, row] = entry;
      const ok = crypto.verify(null, Buffer.from(reference("POST", url.pathname, t, raw)), pubFromRaw(row.devices.get(dev)), Buffer.from(String(req.headers["x-sig"] || ""), "base64"));
      if (!ok) return send(401, { error: "bad_signature" });
      if (url.pathname === "/v1/refresh") {
        if (row.revoked) return send(403, { error: "revoked" });
        Object.assign(row.seen.get(dev), { lastSeen: Math.floor(clock / 1000), app: body.app });
        return send(200, { keyNo, grant: grantFor(body.app, body.channel), ...countOf(row) });
      }
      if (url.pathname === "/v1/devices" || url.pathname === "/v1/devices/release") {
        if (row.old) return send(404, { error: "not_found" });
        if (row.revoked) return send(403, { error: "revoked" });
        if (url.pathname === "/v1/devices/release") {
          if (!/^[A-Za-z0-9_-]{22}$/.test(String(body.id)) || body.id === dev) return send(400, { error: "bad_request" });
          row.devices.delete(body.id);   // also when it is already gone
          return send(200, { ok: true });
        }
        const list = [...row.devices.keys()].map((id) => ({ id, ...row.seen.get(id), stale: false }))
          .sort((a, z) => z.lastSeen - a.lastSeen);
        return send(200, { keyNo, ...countOf(row), list });
      }
      if (url.pathname === "/v1/release") { row.devices.delete(dev); return send(200, { ok: true }); }   // this computer only
      if (url.pathname === "/v1/addon/echo") { svc.addonPosts++; return send(200, { keyNo, got: body }); }
      if (url.pathname === "/v1/addon/empty") { svc.addonPosts++; res.writeHead(204); return res.end(); }
      return send(404, { error: "not_found" });
    });
  });
  svc.known = new Set();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "access-test-"));
  const makeStore = (dir, o = {}) => A.store({
    dir, base, channel: o.channel || "stable", signers: SIGNERS, api: API, appVersion: o.app || "3.3.0",
    request: async (url, init) => {
      if (!svc.up) throw new Error("offline");
      const send = async () => {
        const r = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: init.signal, redirect: init.method === "GET" ? "follow" : "error" });
        return { status: r.status, bytes: async () => Buffer.from(await r.arrayBuffer()) };
      };
      return o.via ? o.via(url, send) : send();
    },
    writeAtomic: (p, data, mode) => { fs.writeFileSync(p + ".tmp", data, { mode }); fs.renameSync(p + ".tmp", p); },
    now: () => (o.skew || 0) + clock,
  });
  const dir = path.join(tmp, "addons");
  const st = makeStore(dir);
  const remember = () => { for (const r of svc.keys.values()) for (const d of r.devices.keys()) svc.known.add(d); };

  const revokedKey = makeKey(7), takenKey = makeKey(8), unknownKey = makeKey(9), fullKey = makeKey(10), oldKey = makeKey(11);
  addKey(key); addKey(revokedKey); addKey(takenKey, { old: true }); addKey(fullKey, { max: 2 }); addKey(oldKey, { old: true });
  svc.keys.get(revokedKey.keyNo).revoked = true;
  svc.keys.get(takenKey.keyNo).devices.set("someOtherComputer00000", crypto.randomBytes(32));
  for (const d of ["firstComputer000000000", "secondComputer00000000"]) svc.keys.get(fullKey.keyNo).devices.set(d, crypto.randomBytes(32));
  const b5 = makeBuild({ seq: 5 });
  ship(b5);

  try {
    await test("store: without a key nothing opens and nothing is sent", async () => {
      assert.strictEqual(st.hasKey(), false);
      assert.deepStrictEqual(st.open(), { problem: "none" });
      assert.strictEqual((await st.check()).result, "none");
      assert.deepStrictEqual(await st.unlock("nope"), { error: "bad_format" });
      assert.strictEqual(svc.requests, 0);
      assert.strictEqual(fs.existsSync(dir), false);
    });
    await test("store: activate refuses an unknown key, a revoked key, a full key and (older service) a key in use, and leaves nothing", async () => {
      assert.deepStrictEqual(await st.unlock(unknownKey.text), { error: "not_accepted" });
      assert.strictEqual(fs.existsSync(dir), false);
      assert.deepStrictEqual(await st.unlock(revokedKey.text), { error: "revoked" });
      assert.strictEqual(fs.existsSync(dir), false);
      assert.deepStrictEqual(await st.unlock(fullKey.text), { error: "device_limit" });
      assert.strictEqual(fs.existsSync(dir), false);
      assert.strictEqual(svc.keys.get(fullKey.keyNo).devices.size, 2);
      assert.deepStrictEqual(await st.unlock(takenKey.text), { error: "in_use" });
      assert.strictEqual(fs.existsSync(dir), false);
    });
    await test("store: a 4xx the service answers with is 'refused', never 'offline' (a working connection is not the problem)", async () => {
      svc.badRequest = true;
      try { assert.deepStrictEqual(await st.unlock(key.text), { error: "refused" }); }
      finally { svc.badRequest = false; }
      assert.strictEqual(fs.existsSync(path.join(dir, "key")), false);
    });
    await test("store: offline at unlock keeps no key", async () => {
      svc.up = false;
      assert.deepStrictEqual(await st.unlock(key.text), { error: "offline" });
      svc.up = true;
      assert.strictEqual(st.hasKey(), false);
    });
    await test("store: activate ok saves everything as 0600 and opens offline", async () => {
      const r = await st.unlock(key.text);
      assert.strictEqual(r.body.seq, 5);
      for (const n of ["device.pem", "key", "grant.json", "index.json", "module-5.bin", "state.json"]) {
        assert.strictEqual(fs.statSync(path.join(dir, n)).mode & 0o777, 0o600, n);
      }
      const dev = A.deviceFromPem(fs.readFileSync(path.join(dir, "device.pem")));
      assert.deepStrictEqual(on(12), [dev.id]);
      assert.deepStrictEqual(st.state().devices, { used: 1, max: 3 });
      assert.ok(!fs.readFileSync(path.join(dir, "state.json"), "utf8").includes(key.text));
      svc.up = false;
      const o = st.open();
      assert.strictEqual(o.files.main, b5.files["main.js"]);
      st.loaded(5);
      assert.strictEqual(st.state().seqThreshold, 5);
      svc.up = true;
    });
    await test("store: the same key unlocks a second and a third computer, each with its own device key; a full key refuses the next", async () => {
      const dirs = ["second", "third", "fourth"].map((n) => path.join(tmp, n));
      const [st2, st3, st4] = dirs.map((d) => makeStore(d));
      assert.strictEqual((await st2.unlock(key.text)).body.seq, 5);
      assert.deepStrictEqual(st2.state().devices, { used: 2, max: 3 });
      assert.strictEqual((await st3.unlock(key.text)).body.seq, 5);
      assert.deepStrictEqual(st3.state().devices, { used: 3, max: 3 });
      const ids = [dir, dirs[0], dirs[1]].map((d) => A.deviceFromPem(fs.readFileSync(path.join(d, "device.pem"))).id);
      assert.strictEqual(new Set(ids).size, 3);
      assert.deepStrictEqual(on(12), [...ids].sort());
      assert.deepStrictEqual(await st4.unlock(key.text), { error: "device_limit" });
      assert.strictEqual(fs.existsSync(dirs[2]), false);
      // each computer checks in on its own; one that removes the key frees its place for the next
      assert.strictEqual((await st2.check()).result, "ok");
      assert.deepStrictEqual(st2.state().devices, { used: 3, max: 3 });
      assert.deepStrictEqual(await st3.release(), { released: true });
      assert.deepStrictEqual(on(12), [ids[0], ids[1]].sort());
      assert.strictEqual((await st2.check()).result, "ok");
      assert.deepStrictEqual(st2.state().devices, { used: 2, max: 3 });
      assert.strictEqual((await st4.unlock(key.text)).body.seq, 5);
      assert.deepStrictEqual(await st3.unlock(key.text), { error: "device_limit" });
      // back to the first computer alone
      assert.deepStrictEqual(await st2.release(), { released: true });
      assert.deepStrictEqual(await st4.release(), { released: true });
      assert.deepStrictEqual(on(12), [ids[0]]);
    });
    await test("store: refresh ok is signed and accepted", async () => {
      clock += 3600000;
      assert.strictEqual((await st.check()).result, "ok");
      assert.strictEqual(st.state().lastOk, clock);
    });
    await test("store: a network error or a clock far off changes nothing", async () => {
      const before = fs.readFileSync(path.join(dir, "state.json"), "utf8");
      svc.up = false;
      assert.strictEqual((await st.check()).result, "offline");
      svc.up = true;
      assert.strictEqual((await makeStore(dir, { skew: 3600000 }).check()).result, "offline");
      assert.strictEqual(fs.readFileSync(path.join(dir, "state.json"), "utf8"), before);
    });
    await test("store: 15 days offline lapses, a check brings it back", async () => {
      clock += 15 * 86400000;
      assert.deepStrictEqual(st.open(), { problem: "lapsed" });
      assert.strictEqual((await st.check()).result, "ok");
      assert.ok(st.open().files);
    });
    await test("store: a newer seq is downloaded for the next start", async () => {
      const b6 = makeBuild({ seq: 6 });
      ship(b6);
      assert.strictEqual((await st.check()).result, "updated");
      assert.strictEqual(st.storedSeq(), 6);
      const o = st.open();
      assert.strictEqual(o.body.seq, 6);
      assert.strictEqual(o.files.main, b6.files["main.js"]);
      st.loaded(6);
      assert.strictEqual(fs.existsSync(path.join(dir, "module-5.bin")), false);
    });
    await test("store: a build that does not verify is not used, the stored one stays", async () => {
      const b7 = makeBuild({ seq: 7 });
      const bad = Buffer.from(b7.bin); bad[30] ^= 1;
      ship(b7, "stable", bad);
      assert.strictEqual((await st.check()).result, "bad_build");
      assert.strictEqual(st.open().body.seq, 6);
      assert.strictEqual(st.state().note, "bad_build");
      svc.builds = svc.builds.filter((x) => x.seq !== 7);
      assert.strictEqual((await st.check()).result, "ok");
      assert.strictEqual(st.state().note, "");
    });
    await test("store: no build for this app (seq null) asks for an app update, the stored one stays", async () => {
      const saved = svc.builds;
      svc.builds = [{ ...makeBuild({ seq: 8, minApp: "9.0.0" }), channel: "stable" }];
      assert.strictEqual((await st.check()).result, "update_app");
      assert.strictEqual(st.state().note, "update_app");
      assert.strictEqual(st.open().body.seq, 6);
      svc.builds = saved;
    });
    await test("store: two crashes of a build skip it", () => {
      st.crashed(6);
      assert.ok(st.open().files);
      st.crashed(6);
      assert.deepStrictEqual(st.open(), { problem: "crashed" });
    });
    await test("store: an owner reset turns the key off here (released)", async () => {
      remember();
      svc.keys.get(12).devices.clear();
      assert.strictEqual((await st.check()).result, "released");
      st.remove();
      assert.strictEqual(fs.existsSync(dir), false);
    });
    await test("store: a revoked key is turned off at the next check", async () => {
      assert.strictEqual((await st.unlock(key.text)).body.seq, 6);
      svc.keys.get(12).revoked = true;
      assert.strictEqual((await st.check()).result, "revoked");
      st.remove();
      svc.keys.get(12).revoked = false;
      svc.keys.get(12).devices.clear();
    });
    await test("store: Remove from this computer frees its place for another computer", async () => {
      svc.keys.get(12).max = 1;
      assert.ok((await st.unlock(key.text)).body);
      const st2 = makeStore(path.join(tmp, "other"));
      assert.deepStrictEqual(await st2.unlock(key.text), { error: "device_limit" });
      assert.deepStrictEqual(await st.release(), { released: true });
      assert.strictEqual(fs.existsSync(dir), false);
      assert.deepStrictEqual(on(12), []);
      assert.ok((await st2.unlock(key.text)).body);
      assert.deepStrictEqual(await st2.release(), { released: true });
      svc.keys.get(12).max = 3;
    });
    await test("store: Remove while offline still removes here, and says it was not freed", async () => {
      assert.ok((await st.unlock(key.text)).body);
      svc.up = false;
      assert.deepStrictEqual(await st.release(), { released: false });
      svc.up = true;
      assert.strictEqual(fs.existsSync(dir), false);
      assert.strictEqual(on(12).length, 1);   // still counted until the owner frees it
      svc.keys.get(12).devices.clear();
    });
    await test("store: the computer count comes only from the key service, is kept with the state and follows each check", async () => {
      assert.deepStrictEqual(A.parseDevices({ used: 2, max: 5 }), { used: 2, max: 5 });
      assert.deepStrictEqual(A.parseDevices({ used: 6, max: 5, more: 1 }), { used: 6, max: 5 });   // over a lowered limit
      for (const bad of [null, undefined, "2/5", [], {}, { used: 2 }, { max: 5 }, { used: -1, max: 5 }, { used: 1.5, max: 5 }, { used: "2", max: 5 }, { used: 2, max: 1e7 }]) {
        assert.strictEqual(A.parseDevices(bad), null, JSON.stringify(bad));
      }
      const cdir = path.join(tmp, "count");
      const sc = makeStore(cdir);
      assert.ok((await sc.unlock(key.text)).body);
      assert.deepStrictEqual(sc.state().devices, { used: 1, max: 3 });
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(cdir, "state.json"), "utf8")).devices, { used: 1, max: 3 });
      svc.keys.get(12).max = 7;                       // the owner raises the limit: the next check says so
      assert.strictEqual((await sc.check()).result, "ok");
      assert.deepStrictEqual(sc.state().devices, { used: 1, max: 7 });
      svc.badDevices = true;                          // something else than two counts: no count, not a wrong one
      assert.strictEqual((await sc.check()).result, "ok");
      assert.strictEqual(sc.state().devices, null);
      svc.badDevices = false;
      svc.keys.get(12).max = 3;
      assert.strictEqual((await sc.check()).result, "ok");
      svc.up = false;                                 // offline: the last count stays
      assert.strictEqual((await sc.check()).result, "offline");
      assert.deepStrictEqual(sc.state().devices, { used: 1, max: 3 });
      svc.up = true;
      const sf = path.join(cdir, "state.json");       // a garbled state file has no count
      fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(fs.readFileSync(sf, "utf8")), devices: { used: "1", max: 3 } }));
      assert.strictEqual(sc.state().devices, null);
      assert.ok(sc.open().files);                     // and the rest of it still works
      await sc.release();
      // an older key service sends no count: there is none to show
      const so = makeStore(path.join(tmp, "older"));
      assert.ok((await so.unlock(oldKey.text)).body);
      assert.strictEqual(so.state().devices, null);
      assert.strictEqual((await so.check()).result, "ok");
      assert.strictEqual(so.state().devices, null);
      await so.release();
    });
    await test("store: activate with no build for this app keeps the key and asks for an update", async () => {
      const st3 = makeStore(path.join(tmp, "old-app"), { app: "3.2.0" });
      assert.deepStrictEqual(await st3.unlock(key.text), { error: "update_app", kept: true });
      assert.ok(st3.hasKey());
      assert.deepStrictEqual(st3.open(), { problem: "update_app" });
      await st3.release();
    });
    await test("store: staging reads its own builds", async () => {
      const s9 = makeBuild({ seq: 9 });
      ship(s9, "staging");
      const st4 = makeStore(path.join(tmp, "staging"), { channel: "staging" });
      assert.strictEqual((await st4.unlock(key.text)).body.seq, 9);
      await st4.release();
    });
    await test("store: an addon post is signed, needs a key and sends nothing it refuses", async () => {
      const sa = makeStore(path.join(tmp, "addon-post"));
      const before = svc.requests;
      await assert.rejects(sa.addonPost("/v1/addon/echo", { a: 1 }), /no access key/);
      assert.strictEqual(svc.requests, before);
      assert.ok(!("problem" in (await sa.unlock(key.text))));
      const n = svc.requests;
      assert.deepStrictEqual(await sa.addonPost("/v1/addon/echo", { a: 1 }), { status: 200, json: { keyNo: 12, got: { a: 1 } } });
      assert.deepStrictEqual(await sa.addonPost("/v1/addon/empty", {}), { status: 204, json: null });
      await assert.rejects(sa.addonPost("/v1/refresh", {}), /path not allowed/);
      await assert.rejects(sa.addonPost("/v1/addon/echo", "x".repeat(A.ADDON_BODY_MAX)), /too large/);
      assert.strictEqual(svc.requests, n + 2);
      assert.strictEqual(svc.addonPosts, 2);
      await sa.release();
      await assert.rejects(sa.addonPost("/v1/addon/echo", {}), /no access key/);
      assert.strictEqual(svc.addonPosts, 2);
    });
    const idIn = (d) => A.deviceFromPem(fs.readFileSync(path.join(d, "device.pem"))).id;
    await test("store: the list has every computer of the key, this one first; another one can be deactivated", async () => {
      svc.keys.get(12).devices.clear();
      const mineDir = path.join(tmp, "list-mine"), theirDir = path.join(tmp, "list-theirs");
      const mine = makeStore(mineDir), theirs = makeStore(theirDir);
      assert.ok((await mine.unlock(key.text)).body);
      clock += 60000;   // the other one was seen last, so the service lists it first
      assert.ok((await theirs.unlock(key.text)).body);
      const [a, b] = [idIn(mineDir), idIn(theirDir)];
      assert.deepStrictEqual(mine.state().devices, { used: 1, max: 3 });
      const r = await mine.computers();
      assert.deepStrictEqual(r.computers.map((c) => [c.id, c.current, c.app, c.stale]), [[a, true, "3.3.0", false], [b, false, "3.3.0", false]]);
      assert.strictEqual(r.computers[1].boundAt, Math.floor(clock / 1000));
      assert.strictEqual(r.computers[1].lastSeen, Math.floor(clock / 1000));
      assert.deepStrictEqual(r.devices, { used: 2, max: 3 });
      assert.deepStrictEqual(mine.state().devices, r.devices);
      remember();
      assert.deepStrictEqual(await mine.deactivate(b), { ok: true });
      assert.deepStrictEqual(on(12), [a]);
      assert.strictEqual((await theirs.check()).result, "released");
      assert.strictEqual((await mine.check()).result, "ok");
      assert.deepStrictEqual(await mine.deactivate(b), { ok: true });   // already gone
      assert.deepStrictEqual((await theirs.computers()), { error: "released" });
      theirs.remove();
      await mine.release();
    });
    await test("store: its own id or something that is no id is refused and not sent", async () => {
      const d = path.join(tmp, "list-own");
      const so = makeStore(d);
      assert.ok((await so.unlock(key.text)).body);
      const before = svc.requests;
      assert.deepStrictEqual(await so.deactivate(idIn(d)), { error: "refused" });
      assert.deepStrictEqual(await so.deactivate("nope"), { error: "refused" });
      assert.strictEqual(svc.requests, before);
      await so.release();
    });
    await test("store: the list and a deactivation say why they did not work; without a key nothing is sent", async () => {
      const someId = "someOtherComputer00000";
      const noDir = path.join(tmp, "list-none");
      const none = makeStore(noDir);
      const before = svc.requests;
      assert.deepStrictEqual(await none.computers(), { error: "unavailable" });
      assert.deepStrictEqual(await none.deactivate(someId), { error: "unavailable" });
      assert.strictEqual(svc.requests, before);
      assert.strictEqual(fs.existsSync(noDir), false);
      const older = makeStore(path.join(tmp, "list-older"));
      assert.ok((await older.unlock(oldKey.text)).body);
      assert.deepStrictEqual(await older.computers(), { error: "unsupported" });
      assert.deepStrictEqual(await older.deactivate(someId), { error: "unsupported" });
      await older.release();
      const so = makeStore(path.join(tmp, "list-trouble"));
      assert.ok((await so.unlock(key.text)).body);
      svc.up = false;
      assert.deepStrictEqual(await so.computers(), { error: "offline" });
      assert.deepStrictEqual(await so.deactivate(someId), { error: "offline" });
      svc.up = true;
      svc.keys.get(12).revoked = true;
      assert.deepStrictEqual(await so.computers(), { error: "revoked" });
      assert.deepStrictEqual(await so.deactivate(someId), { error: "revoked" });
      svc.keys.get(12).revoked = false;
      await so.release();
    });
    /** A store whose requests to the computer routes wait until `go()`. `when` "request": it reaches the
     *  fake service only then, which answers by what it knows by then; "answer": the service has answered
     *  already and the answer is on its way. `status()` is that of the held answer. */
    const holding = (d, when) => {
      let go, arrived, status = 0;
      const gate = new Promise((r) => { go = r; }), waiting = new Promise((r) => { arrived = r; });
      const held = makeStore(d, {
        via: async (url, send) => {
          if (!new URL(url).pathname.startsWith("/v1/devices")) return send();
          const early = when === "answer" ? await send() : null;
          arrived();
          await gate;
          const r = early || await send();
          status = r.status;
          return r;
        },
      });
      return { st: held, waiting, go, status: () => status };
    };
    await test("store: an answer that arrives after the key was removed is 'unavailable' and brings no folder back", async () => {
      svc.keys.get(12).devices.clear();
      const d = path.join(tmp, "late-removed");
      const h = holding(d, "answer");
      assert.ok((await h.st.unlock(key.text)).body);
      const asked = h.st.computers();
      await h.waiting;
      assert.deepStrictEqual(await h.st.release(), { released: true });
      h.go();
      assert.deepStrictEqual(await asked, { error: "unavailable" });
      assert.strictEqual(h.status(), 200);
      assert.strictEqual(fs.existsSync(d), false);
    });
    for (const [name, ask] of [["computers", (s) => s.computers()], ["deactivate", (s) => s.deactivate("someOtherComputer00000")]]) {
      await test(`store: ${name}: a late 'released' for the old device key says nothing about a key unlocked again meanwhile`, async () => {
        svc.keys.get(12).devices.clear();
        const d = path.join(tmp, "late-again-" + name);
        const h = holding(d, "request");
        assert.ok((await h.st.unlock(key.text)).body);
        const old = idIn(d);
        const asked = ask(h.st);
        await h.waiting;
        remember();
        assert.deepStrictEqual(await h.st.release(), { released: true });
        assert.ok((await h.st.unlock(key.text)).body);
        const now = idIn(d);
        assert.notStrictEqual(now, old);
        h.go();
        assert.deepStrictEqual(await asked, { error: "unavailable" });
        assert.strictEqual(h.status(), 403);   // the service's answer was `released`
        assert.ok(h.st.hasKey());
        assert.strictEqual(idIn(d), now);
        assert.strictEqual((await h.st.check()).result, "ok");
        await h.st.release();
      });
    }
    await test("parseComputers: anything but a list of computers is null; this one comes first", () => {
      const id = "aaaaaaaaaaaaaaaaaaaaaa", own = "bbbbbbbbbbbbbbbbbbbbbb";
      const good = { id, boundAt: 1, lastSeen: 2, app: "3.10.2", stale: false };
      const bad = [null, undefined, {}, "list", Array(1001).fill(good), [null], ["x"], [5], [{}],
        [{ ...good, id: "short" }], [{ ...good, id: id + "a" }], [{ ...good, id: "a a".padEnd(22, "a") }], [{ ...good, id: 5 }],
        [{ ...good, boundAt: undefined }], [{ ...good, boundAt: null }], [{ ...good, boundAt: -1 }], [{ ...good, boundAt: 1.5 }], [{ ...good, boundAt: "1" }],
        [{ ...good, lastSeen: -1 }], [{ ...good, lastSeen: 1.5 }], [{ ...good, lastSeen: "2" }], [good, null]];
      for (const l of bad) assert.strictEqual(A.parseComputers(l, own), null, String(JSON.stringify(l)).slice(0, 80));
      assert.deepStrictEqual(A.parseComputers([], own), []);
      assert.deepStrictEqual(A.parseComputers([{ id, boundAt: 0, lastSeen: null, app: null }, { id: own, boundAt: 3, app: "x".repeat(61), stale: 1 }], own), [
        { id: own, current: true, boundAt: 3, lastSeen: null, app: "", stale: false },
        { id, current: false, boundAt: 0, lastSeen: null, app: "", stale: false },
      ]);
      assert.deepStrictEqual(A.parseComputers([{ ...good, stale: true }], own), [{ ...good, current: false, stale: true }]);
    });
    await test("store: ten failed activations in a row are rate limited", async () => {
      for (let i = 0; svc.failedActivate < 10; i++) await st.unlock(makeKey(100 + i).text);
      assert.deepStrictEqual(await st.unlock(key.text), { error: "too_many" });
    });
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
