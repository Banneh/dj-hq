/* The Node side of the egress guard (S7.2 of the screens runbook). Installed before any dist/ module
 * loads. Every outbound connection, datagram and name look-up of this process is refused before it
 * starts and recorded as `server-egress`, except a connection to the one allowlisted endpoint
 * (127.0.0.1:<the run server's port>; empty until the server listens). It covers fetch, http, https,
 * http2, net and tls (all reach net.Socket#connect), dgram and dns. A child process runs only when its
 * binary is on the allowlist (each entry with a reason); the process probes of the app (pgrep,
 * tasklist: "is rekordbox running") are answered "not found", as for a missing binary, and counted as
 * a fixture; any other binary is refused the same way and recorded as `spawn-denied`. */
"use strict";
const net = require("net");
const dns = require("dns");
const dgram = require("dgram");
const cp = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { EventEmitter } = require("events");
const ledger = require("./ledger");

const state = { installed: false, endpoint: null, binaries: new Map(), probes: new Map([["pgrep", "rekordbox running check (macOS, Linux)"], ["tasklist", "rekordbox running check (Windows)"]]) };

/** the one endpoint a connection may go to, or null (nothing) */
function allow(endpoint) { state.endpoint = endpoint ? { host: "127.0.0.1", port: Number(endpoint.port) } : null; }
function allowed(host, port) {
  return !!state.endpoint && host === state.endpoint.host && Number(port) === state.endpoint.port;
}
/** a binary that may run, with the reason */
function allowBinary(file, reason) {
  if (!file) return;
  let real = file;
  try { real = fs.realpathSync.native(file); } catch { /* checked again when it runs */ }
  state.binaries.set(real, reason);
}
function binaryAllowed(file) {
  if (!file || !path.isAbsolute(String(file))) return false;
  let real = String(file);
  try { real = fs.realpathSync.native(real); } catch { return false; }
  return state.binaries.has(real);
}

const isIp = (h) => net.isIP(String(h || "")) !== 0;
function refusedError(code, syscall, host, extra = {}) {
  const e = new Error(`${syscall} ${code} ${host} (refused by the screens egress guard)`);
  return Object.assign(e, { code, errno: code === "ENOTFOUND" ? -3008 : -111, syscall, hostname: host, djhqRefused: true }, extra);
}

/** parse net.Socket#connect's arguments into { path } or { host, port } */
function connectTarget(args) {
  let a = args[0];
  if (Array.isArray(a) && a.length && typeof a[0] === "object") a = a[0];   // [options, cb] from internal normalizeArgs
  if (a && typeof a === "object") return a.path ? { path: String(a.path) } : { host: a.host || "localhost", port: Number(a.port) };
  if (typeof a === "string" && !/^\d+$/.test(a)) return { path: a };
  return { host: typeof args[1] === "string" ? args[1] : "localhost", port: Number(a) };
}

function install({ extraBinaries = [] } = {}) {
  if (state.installed) return;
  state.installed = true;

  // ---- net / tls / http / https / http2: every TCP and pipe connection goes through here
  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const t = connectTarget(args);
    if (!t.path && allowed(t.host, t.port)) return origConnect.apply(this, args);
    const host = t.path ? "pipe:" + t.path : `${t.host}:${t.port}`;
    ledger.refuse("server-egress", { host, detail: "connect" });
    const err = refusedError("ECONNREFUSED", "connect", host);
    process.nextTick(() => this.destroy(err));
    return this;
  };

  // ---- dns: every name look-up and resolver call (an IP literal needs no look-up and passes)
  const refuseDns = (name, fnName) => { ledger.refuse("server-egress", { host: String(name), detail: "dns." + fnName }); return refusedError("ENOTFOUND", fnName, String(name)); };
  const RESOLVERS = ["resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa", "resolveCname", "resolveMx", "resolveNaptr", "resolveNs",
    "resolvePtr", "resolveSoa", "resolveSrv", "resolveTxt", "resolveTlsa", "reverse"];
  const origLookup = dns.lookup;
  dns.lookup = function (hostname, ...rest) {
    if (isIp(hostname)) return origLookup.call(this, hostname, ...rest);
    const cb = rest.find((x) => typeof x === "function");
    const err = refuseDns(hostname, "lookup");
    if (cb) process.nextTick(cb, err);
    return {};
  };
  dns.lookupService = function (address, port, cb) { const err = refuseDns(address, "lookupService"); if (typeof cb === "function") process.nextTick(cb, err); };
  for (const n of RESOLVERS) if (typeof dns[n] === "function") {
    dns[n] = function (name, ...rest) { const cb = rest.find((x) => typeof x === "function"); const err = refuseDns(name, n); if (cb) process.nextTick(cb, err); return {}; };
  }
  const P = dns.promises;
  const origPLookup = P.lookup;
  P.lookup = function (hostname, ...rest) { return isIp(hostname) ? origPLookup.call(this, hostname, ...rest) : Promise.reject(refuseDns(hostname, "lookup")); };
  P.lookupService = (address) => Promise.reject(refuseDns(address, "lookupService"));
  for (const n of RESOLVERS) if (typeof P[n] === "function") P[n] = (name) => Promise.reject(refuseDns(name, n));
  for (const proto of [dns.Resolver && dns.Resolver.prototype, P.Resolver && P.Resolver.prototype].filter(Boolean)) {
    const promised = proto === (P.Resolver && P.Resolver.prototype);
    for (const n of RESOLVERS) if (typeof proto[n] === "function") {
      proto[n] = function (name, ...rest) {
        const err = refuseDns(name, n);
        if (promised) return Promise.reject(err);
        const cb = rest.find((x) => typeof x === "function");
        if (cb) process.nextTick(cb, err);
        return {};
      };
    }
  }

  // ---- dgram: no datagram leaves
  for (const n of ["send", "connect"]) {
    dgram.Socket.prototype[n] = function (...args) {
      const port = n === "send" ? args.find((x, i) => i > 0 && typeof x === "number") : args[0];
      const host = n === "send" ? args.find((x, i) => i > 0 && typeof x === "string") : args[1];
      ledger.refuse("server-egress", { host: `udp:${host || "?"}:${port || "?"}`, detail: "dgram." + n });
      const err = refusedError("ECONNREFUSED", "dgram." + n, String(host));
      const cb = args.find((x) => typeof x === "function");
      if (cb) process.nextTick(cb, err);
    };
  }

  // ---- fetch: refused before undici starts (the socket patch above is the second line)
  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch;
    globalThis.fetch = function (input, init) {
      let u;
      try { u = new URL(typeof input === "string" ? input : input && input.url ? input.url : String(input)); } catch { u = null; }
      const port = u && (u.port || (u.protocol === "https:" ? 443 : 80));
      if (u && u.protocol === "http:" && allowed(u.hostname, port)) return origFetch.call(this, input, init);
      const host = u ? `${u.hostname}:${port}` : String(input);
      ledger.refuse("server-egress", { host, detail: "fetch" });
      return Promise.reject(new TypeError("fetch failed", { cause: refusedError("ECONNREFUSED", "fetch", host) }));
    };
  }

  // ---- child processes
  for (const b of extraBinaries) allowBinary(b.file, b.reason);
  const enoent = (file, args) => Object.assign(new Error(`spawn ${file} ENOENT`), { code: "ENOENT", errno: -(os.constants.errno.ENOENT || 2), syscall: "spawn " + file, path: file, spawnargs: args || [] });
  /** true when `file` may run; otherwise records it (a probe as a fixture, else spawn-denied) */
  const gate = (file) => {
    if (binaryAllowed(file)) return true;
    const base = path.basename(String(file || "")).replace(/\.exe$/i, "").toLowerCase();
    if (state.probes.has(base)) ledger.fixture("process " + base);
    else ledger.refuse("spawn-denied", { path: String(file) });
    return false;
  };
  const fakeChild = (file, args, cb, enc) => {
    const c = new EventEmitter();
    Object.assign(c, { pid: undefined, stdin: null, stdout: null, stderr: null, stdio: [null, null, null], killed: false, exitCode: null, signalCode: null,
                       spawnfile: file, spawnargs: [file, ...(args || [])], kill: () => false, ref() {}, unref() {}, connected: false, disconnect() {} });
    const err = enoent(file, args);
    process.nextTick(() => {
      if (cb) cb(err, enc === "buffer" ? Buffer.alloc(0) : "", enc === "buffer" ? Buffer.alloc(0) : "");
      if (!cb || c.listenerCount("error")) c.emit("error", err);
      c.emit("close", -2, null);
    });
    return c;
  };
  const split = (args) => {
    let i = 1, list = [], opts = {}, cb = null;
    if (Array.isArray(args[i])) list = args[i++];
    if (args[i] && typeof args[i] === "object") opts = args[i++];
    if (typeof args[i] === "function") cb = args[i];
    return { list, opts, cb };
  };
  const o = {};
  for (const n of ["spawn", "execFile", "exec", "fork", "spawnSync", "execFileSync", "execSync"]) o[n] = cp[n];
  cp.spawn = function (file, ...rest) { const { list } = split([file, ...rest]); return gate(file) ? o.spawn.call(this, file, ...rest) : fakeChild(file, list); };
  cp.execFile = function (file, ...rest) {
    const { list, opts, cb } = split([file, ...rest]);
    return gate(file) ? o.execFile.call(this, file, ...rest) : fakeChild(file, list, cb, opts && opts.encoding);
  };
  cp.exec = function (command, ...rest) { const cb = rest.find((x) => typeof x === "function"); gate("shell: " + String(command).slice(0, 80)); return fakeChild(String(command), [], cb); };
  cp.fork = function (mod, ...rest) { return gate(process.execPath) ? o.fork.call(this, mod, ...rest) : fakeChild(process.execPath, [mod]); };
  cp.spawnSync = function (file, ...rest) {
    if (gate(file)) return o.spawnSync.call(this, file, ...rest);
    return { error: enoent(file, rest[0]), status: null, signal: null, output: null, pid: 0, stdout: null, stderr: null };
  };
  cp.execFileSync = function (file, ...rest) { if (gate(file)) return o.execFileSync.call(this, file, ...rest); throw enoent(file, Array.isArray(rest[0]) ? rest[0] : []); };
  cp.execSync = function (command) { gate("shell: " + String(command).slice(0, 80)); throw enoent(String(command), []); };
  // the last line: a ChildProcess made some other way
  const origCpSpawn = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function (options) {
    if (gate(options && options.file)) return origCpSpawn.call(this, options);
    const err = enoent(options && options.file, options && options.args);
    process.nextTick(() => this.emit("error", err));
    return -2;
  };
}

/** the binaries a capture needs: the bundled ffmpeg and ffprobe (files' audio), xattr on macOS
 *  (a rewrite copies a file's extended attributes inside the sandbox) */
function appBinaries(root) {
  const out = [];
  try { out.push({ file: require(path.join(root, "node_modules", "ffmpeg-static")), reason: "the bundled ffmpeg: reads, converts and checks the sandbox's audio" }); } catch { /* absent */ }
  try { out.push({ file: require(path.join(root, "node_modules", "ffprobe-static")).path, reason: "the bundled ffprobe: reads the sandbox's audio" }); } catch { /* absent */ }
  if (process.platform === "darwin") out.push({ file: "/usr/bin/xattr", reason: "a file rewrite copies extended attributes onto its temp file in the sandbox" });
  return out;
}

module.exports = { install, allow, allowBinary, appBinaries, state };
