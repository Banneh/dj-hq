/* The route filter of one capture session (S7.3 and S9 of the screens runbook). Every request of the
 * window's session to http or https is answered here (Electron's protocol.handle on that session),
 * before it could reach anything: a held request waits; otherwise the precedence chain is the state,
 * then its boot, then the group, then the routine fixtures, then the route table (`pass` goes to the
 * run's own server, `fake` with no handler is refused and recorded as `unrouted`). An https request
 * is answered only for an external fixture. The filter is reset before a document's navigation, so
 * the first request of every document is already filtered.
 *
 * A route key is "<METHOD> <path>"; the method may be `*`, the path may end with `*`, and the path is
 * an absolute https URL only for an external fixture. A handler is `(req) => response`, `{ file, type }`
 * or `{ transform(req, response) }`; `req` is { method, path, query, body }, a response
 * { status = 200, json | text | file, headers }.
 *
 * Shown paths (S16): with `ctx.paths` (a `Shown` of shown.js; every capture session, never `--app`) the
 * filter's edge translates. A request's query values and its JSON or text body go from shown to real
 * before anything matches, holds or handles it, so routes, handlers, the `{ file }` checks and the run's
 * server see the real sandbox paths; every JSON or plain-text answer, whoever made it, goes from real to
 * shown on its way to the page. Binary answers and the page's own files (HTML, scripts, styles) pass
 * as they are. */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const ledger = require("./ledger");
const routes = require("./routes");
const { canonical, inside } = require("./sandbox");

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "upgrade", "proxy-connection"]);
/** connection errors after which a GET or HEAD to the run's own server is sent again (filter.forward) */
const TRANSIENT = new Set(["ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "EPIPE", "ETIMEDOUT"]);

/** "<METHOD> <path>" → a test on (method, pathname, pathname + search, absolute URL) */
function keyMatcher(key) {
  const m = /^(\*|[A-Z]+) (.+)$/.exec(String(key));
  if (!m) throw Object.assign(new Error(`route key "${key}" is not "<METHOD> <path>"`), { exit: 3 });
  const [, method, p] = m;
  const abs = /^https:\/\//.test(p);
  if (/^[a-z]+:/i.test(p) && !abs) throw Object.assign(new Error(`route key "${key}": only https URLs, and only external fixtures`), { exit: 3 });
  if (abs && !routes.isExternal(p.replace(/\*$/, ""))) throw Object.assign(new Error(`route key "${key}" names an outside URL that is not an external fixture`), { exit: 3 });
  const star = p.endsWith("*"), base = star ? p.slice(0, -1) : p;
  return (r) => (method === "*" || method === r.method) &&
    (abs ? (star ? r.url.startsWith(base) : r.url === base) : (star ? r.full.startsWith(base) : r.path === base || r.full === base));
}

/** checks a static `{ file }` handler: a regular file inside the sandbox or one of the group's own files */
function checkFile(file, ctx) {
  const real = canonical(file);
  let st;
  try { st = fs.lstatSync(real); } catch { st = null; }
  const ok = st && st.isFile() && ((ctx.sandbox && inside(real, ctx.sandbox)) || (ctx.ownFiles || []).some((f) => canonical(f) === real) ||
    (ctx.ownDir && inside(real, ctx.ownDir)));
  if (!ok) throw Object.assign(new Error(`served file ${file} is neither in the sandbox nor one of the group's own files`), { exit: 3, code: "served-file" });
  return real;
}

class Handle {
  constructor(key, filter) { this.key = key; this.filter = filter; this.pending = []; this.waiters = []; this.total = 0; }
  count() { return this.pending.length; }
  waitFor(n = 1, ms = 10000) {
    if (this.pending.length >= n) return Promise.resolve(this.pending.length);
    return new Promise((resolve, reject) => {
      const w = { n, resolve };
      this.waiters.push(w);
      setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error(`hold ${this.key}: ${n} pending not reached in ${ms} ms`)); } }, ms).unref?.();
    });
  }
  _add(p) { this.pending.push(p); this.total++; for (const w of this.waiters.slice()) if (this.pending.length >= w.n) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(this.pending.length); } }
  release(response) { const p = this.pending.shift(); if (p) p.decide(response === undefined ? { go: true } : { answer: response }); return !!p; }
  /** the newest pending request: a later request answers before an earlier one */
  releaseLast(response) { const p = this.pending.pop(); if (p) p.decide(response === undefined ? { go: true } : { answer: response }); return !!p; }
  releaseAll(response) { let n = 0; while (this.release(response)) n++; return n; }
  fail(response) { const p = this.pending.shift(); if (p) p.decide(response ? { answer: response } : { abort: true }); return !!p; }
  abortAll() { let n = 0; while (this.pending.length) { this.pending.shift().decide({ abort: true }); n++; } return n; }
}

class RouteFilter {
  /** ctx: { ses, port(), sandbox, group: { routes, ownFiles, ownDir }, onRequest } */
  constructor(ctx) {
    this.ctx = ctx;
    this.levels = { state: [], boot: [], group: [], variant: [] };
    this.holds = [];
    this.log = [];
    this.inflight = 0;
    this.doc = 0;
    this.setGroup(ctx.group && ctx.group.routes);
    this.routine = routes.ROUTINE.map((r) => ({ key: r.key, test: keyMatcher(r.key), handler: r.handler, routine: true }));
  }
  compile(map) {
    return Object.entries(map || {}).map(([key, handler]) => {
      if (handler && typeof handler === "object" && handler.file) checkFile(handler.file, this.fileCtx());
      return { key, test: keyMatcher(key), handler };
    });
  }
  fileCtx() { const g = this.ctx.group || {}; return { sandbox: this.ctx.sandbox, ownFiles: g.ownFiles, ownDir: g.ownDir }; }
  setGroup(map) { this.levels.group = this.compile(map); }
  /** the window variant (language, mode, palette): a transform of GET /api/prefs, below the group */
  setVariant(map) { this.levels.variant = this.compile(map); }
  setRoutine(list) { this.routine = list.map((r) => ({ key: r.key, test: keyMatcher(r.key), handler: r.handler, routine: true })); }

  /** before a document's navigation: its boot's and opening state's routes and declared holds */
  newDocument({ bootRoutes, bootHolds, stateRoutes, stateHolds } = {}) {
    for (const h of this.holds) h.abortAll();
    this.doc++;
    this.levels.boot = this.compile(bootRoutes);
    this.levels.state = this.compile(stateRoutes);
    this.holds = [...(bootHolds || []), ...(stateHolds || [])].map((k) => this.makeHold(k, true));
    this.log = [];
  }
  setStateRoutes(map) { this.levels.state = this.compile(map); }
  addStateRoute(key, handler) { this.levels.state.unshift(...this.compile({ [key]: handler })); }
  makeHold(key, declared) { const h = new Handle(key, this); h.test = keyMatcher(key); h.declared = declared; return h; }
  hold(key) { const h = this.makeHold(key, false); this.holds.push(h); return h; }
  held(key) { return this.holds.find((h) => h.key === key) || null; }
  heldCount() { return this.holds.reduce((a, h) => a + h.pending.length, 0); }
  /** after a state: every request still held is aborted; returns how many */
  settleHolds() { let n = 0; for (const h of this.holds) n += h.abortAll(); this.holds = this.holds.filter((h) => h.declared); return n; }
  requests() { return this.log.slice(); }

  install() {
    const handler = (req) => this.handle(req);
    this.ctx.ses.protocol.handle("http", handler);
    this.ctx.ses.protocol.handle("https", handler);
  }

  async handle(request) {
    const u = new URL(request.url);
    const port = this.ctx.port();
    const own = u.protocol === "http:" && u.hostname === "127.0.0.1" && Number(u.port) === port;
    const r = { method: request.method, path: u.pathname, full: u.pathname + u.search, url: request.url.split("#")[0], query: Object.fromEntries(u.searchParams), body: null, raw: null, headers: request.headers };
    if (!own && !(u.protocol === "https:" && routes.isExternal(r.url))) {
      ledger.refuse("network", { host: u.host, url: request.url, detail: "filter" });
      this.log.push({ method: r.method, path: r.url, cls: "network" });
      return Response.error();
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      r.raw = Buffer.from(await request.arrayBuffer());
      const text = r.raw.toString("utf8");
      try { r.body = text ? JSON.parse(text) : null; } catch { r.body = text; }
    }
    // shown paths: what the page sends goes back to the real sandbox paths
    if (own && this.ctx.paths) this.ctx.paths.inbound(r, request.headers.get("content-type") || "");
    const entry = { method: r.method, path: own ? r.full : r.url, cls: null, doc: this.doc };
    this.log.push(entry);
    const doc = this.doc;
    // a hold: the request waits for its handle (it has not reached the server)
    const hold = this.holds.find((h) => h.test(r));
    let start = 0;
    if (hold) {
      entry.cls = "held";
      const decision = await new Promise((decide) => hold._add({ r, decide }));
      if (decision.abort || doc !== this.doc) { entry.cls = "aborted"; return Response.error(); }
      if (decision.answer) { entry.cls = "fixture"; ledger.fixture("hold " + hold.key); return this.toResponse(decision.answer, r); }
      start = 0;
    }
    this.inflight++;
    try {
      const res = await this.chain(r, start, entry);
      return res;
    } catch (e) {
      if (e && e.exit === 3) { this.ctx.onFatal && this.ctx.onFatal(e); }
      ledger.refuse("unrouted", { path: r.full, detail: "handler failed: " + (e && e.message) });
      entry.cls = "unrouted";
      return Response.error();
    } finally { this.inflight--; }
  }

  /** the answer from level `from` down; returns a web Response */
  async chain(r, from, entry) {
    const resp = await this.resolve(r, from, entry, false);
    if (resp && resp.web) return resp.web;
    return this.toResponse(resp, r);
  }

  /** resolve to a response object ({status,json|text|file|body,headers}) or { web: Response } */
  async resolve(r, from, entry, buffered) {
    const order = [this.levels.state, this.levels.boot, this.levels.group, this.levels.variant, this.routine];
    for (let i = from; i < order.length; i++) {
      const hit = order[i].find((x) => x.test(r));
      if (!hit) continue;
      const h = hit.handler;
      const key = (hit.routine ? "routine " : "route ") + hit.key;
      if (h && typeof h === "object" && typeof h.transform === "function") {
        const base = await this.resolve(r, i + 1, entry, true);
        const out = await h.transform(this.publicReq(r), base);
        entry.cls = entry.cls === "pass" ? "pass" : "fixture";
        ledger.fixture(key);
        return out;
      }
      if (h && typeof h === "object" && h.forward) {
        entry.cls = "fixture";
        ledger.fixture(key);
        return this.forward({ ...r, method: h.forward.method || r.method, full: h.forward.path || r.full, raw: h.forward.body != null ? Buffer.from(h.forward.body) : r.raw }, buffered);
      }
      if (h && typeof h === "object" && h.file) {
        entry.cls = "fixture";
        ledger.fixture(key);
        return { file: checkFile(h.file, this.fileCtx()), type: h.type };
      }
      if (typeof h === "function") {
        const out = await h(this.publicReq(r));
        entry.cls = "fixture";
        ledger.fixture(key);
        if (out && out.file) out.file = checkFile(out.file, this.fileCtx());
        return out || { status: 204 };
      }
    }
    // the route table
    if (!r.url.startsWith("http://")) { ledger.refuse("network", { host: r.url, url: r.url, detail: "external without fixture" }); entry.cls = "network"; return { web: Response.error() }; }
    const c = routes.classify(r.method, r.full);
    // the visible app (--app): every other request to its own server passes; the guards underneath still refuse
    if ((c && c.cls === "pass") || this.ctx.passAll) { entry.cls = "pass"; ledger.pass(); return this.forward(r, buffered); }
    ledger.refuse("unrouted", { path: r.method + " " + r.full, route: c ? c.key : "(not in the table)" });
    entry.cls = "unrouted";
    return { web: Response.error() };
  }

  publicReq(r) { return { method: r.method, path: r.path, query: r.query, body: r.body, url: r.url }; }

  /** to the run's own server; buffered: the body as text/json (for a transform), else a stream */
  /** to the run's own server. A GET or HEAD that loses its connection before an answer (a pooled
   *  socket the server closed; on Windows also a burst of four windows loading every script at once)
   *  is sent again, up to twice; nothing else is repeated */
  async forward(r, buffered) {
    const again = r.method === "GET" || r.method === "HEAD";
    for (let i = 0; ; i++) {
      try { return await this.forwardOnce(r, buffered); }
      catch (e) {
        if (!again || i >= 2 || !e || e.djhqRefused || !TRANSIENT.has(e.code)) throw e;
        await new Promise((res) => setTimeout(res, 50 * (i + 1)));
      }
    }
  }

  forwardOnce(r, buffered) {
    const port = this.ctx.port();
    return new Promise((resolve, reject) => {
      const headers = {};
      for (const [k, v] of r.headers || []) if (!HOP.has(k.toLowerCase())) headers[k] = v;
      headers.host = `127.0.0.1:${port}`;
      if (r.raw) headers["content-length"] = String(r.raw.length);
      const req = http.request({ host: "127.0.0.1", port, method: r.method, path: r.full, headers }, (res) => {
        const h = {};
        for (const [k, v] of Object.entries(res.headers)) if (!HOP.has(k)) h[k] = Array.isArray(v) ? v.join(", ") : v;
        // shown paths: a JSON or plain-text answer is read whole, so its paths can be translated
        if (!buffered && !(this.ctx.paths && translatable(h["content-type"]))) {
          const nobody = r.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304;
          return resolve({ web: new Response(nobody ? null : Readable.toWeb(res), { status: res.statusCode, headers: h }) });
        }
        const ch = [];
        res.on("data", (c) => ch.push(c));
        res.on("end", () => {
          const body = Buffer.concat(ch);
          const out = { status: res.statusCode, headers: h, body };
          if (/json/.test(h["content-type"] || "")) { try { out.json = JSON.parse(body.toString("utf8")); } catch { /* text */ } }
          if (out.json === undefined) out.text = body.toString("utf8");
          resolve(out);
        });
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end(r.raw || undefined);
    });
  }

  toResponse(o, r) {
    if (!o) return new Response(null, { status: 204 });
    if (o.web) return o.web;
    const status = o.status || 200;
    const headers = { ...(o.headers || {}) };
    let body = null;
    if (o.file) {
      body = fs.readFileSync(o.file);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["content-type"] = o.type || mime(o.file);
    } else if (o.json !== undefined) {
      body = JSON.stringify(this.ctx.paths ? this.ctx.paths.deepToShown(o.json).value : o.json);
      for (const k of Object.keys(headers)) if (k.toLowerCase() === "content-type") delete headers[k];
      headers["content-type"] = "application/json; charset=utf-8";
    } else if (o.text !== undefined) {
      body = String(o.text);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["content-type"] = o.type || "text/plain; charset=utf-8";
    } else if (o.body !== undefined) body = o.body;
    // shown paths: a JSON or plain-text answer of a file, a handler or the server, real to shown
    const P = this.ctx.paths;
    if (P && body != null && !(o.json !== undefined)) {
      const type = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type");
      if (translatable(type ? type[1] : "")) body = shownText(P, Buffer.isBuffer(body) ? body.toString("utf8") : String(body), type[1]);
    }
    for (const k of Object.keys(headers)) if (HOP.has(k.toLowerCase())) delete headers[k];
    if (status === 204 || status === 304 || (r && r.method === "HEAD")) body = null;
    return new Response(body, { status, headers });
  }
}

/** an answer whose paths the page reads: JSON and plain text (never HTML, scripts or styles) */
const translatable = (type) => /json|^text\/plain/i.test(String(type || ""));
/** a JSON text through its strings (a backslash stays escaped), plain text as it is */
function shownText(P, text, type) {
  if (/json/i.test(type)) {
    let v;
    try { v = JSON.parse(text); } catch { return P.toShown(text); }
    const d = P.deepToShown(v);
    return d.changed ? JSON.stringify(d.value) : text;
  }
  return P.toShown(text);
}

function mime(f) {
  return { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".png": "image/png", ".svg": "image/svg+xml", ".wav": "audio/wav", ".mp3": "audio/mpeg" }[path.extname(f).toLowerCase()] || "application/octet-stream";
}

module.exports = { RouteFilter, keyMatcher, checkFile };
