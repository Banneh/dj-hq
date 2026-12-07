/* The Chromium side of the egress guard (S7.2 of the screens runbook), three layers, all set before
 * `ready`:
 *   1. every session (the default one and each made later, caught by `session-created`) gets a request
 *      hook that cancels, and records as `network`, every request whose URL is neither the allowlisted
 *      endpoint nor an external fixture: page requests of every kind, Electron's net module, ses.fetch;
 *   2. process-wide, every request, loopback included, goes to a sink this process owns (the
 *      proxy-server switch with the bypass list <-loopback>); the sink forwards only to the allowlisted
 *      endpoint and refuses and records the rest;
 *   3. the host resolver answers "not found" for every name but 127.0.0.1 (host-resolver-rules), and
 *      non-proxied UDP is off for every web contents.
 * New windows and navigation away from the run's server are denied and recorded as `window-open`;
 * shell.openExternal is replaced by a recorder that refuses. */
"use strict";
const http = require("http");
const ledger = require("./ledger");
const routes = require("./routes");

const state = { endpoint: null, sink: null, sinkLog: [], external: new Set(routes.EXTERNAL.map((e) => e.key.replace(/^GET /, ""))), online: null };

function allow(endpoint) { state.endpoint = endpoint ? { port: Number(endpoint.port) } : null; }
const ownUrl = (u) => !!state.endpoint && (u.protocol === "http:" || u.protocol === "ws:") && u.hostname === "127.0.0.1" && Number(u.port) === state.endpoint.port;
const LOCAL = /^(data|blob|about|devtools|chrome-devtools|chrome|file):/;

/** is this URL allowed for a request (layer 1)? */
function allowedUrl(url, ses) {
  if (LOCAL.test(url)) return /^(data|blob|about|devtools|chrome-devtools):/.test(url);
  let u;
  try { u = new URL(url); } catch { return false; }
  if (ownUrl(u)) return true;
  if (state.external.has(url.split("#")[0])) return true;
  if (state.online && ses && state.online.sessions.has(ses) && (!state.online.only || state.online.only.includes(u.host))) { state.online.hosts.add(u.host); return true; }
  return false;
}

function hookSession(ses) {
  if (!ses || ses.__screensHooked) return;
  ses.__screensHooked = true;
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, cb) => {
    const ok = allowedUrl(d.url, ses);
    if (!ok) {
      let host = d.url;
      try { const u = new URL(d.url); host = `${u.hostname}:${u.port || (u.protocol === "https:" || u.protocol === "wss:" ? 443 : 80)}`; } catch { /* as it is */ }
      ledger.refuse("network", { host, url: d.url, detail: d.resourceType, webContentsId: d.webContentsId });
    }
    cb({ cancel: !ok });
  });
  if (typeof ses.resolveHost === "function") {
    const orig = ses.resolveHost.bind(ses);
    ses.resolveHost = (host, opts) => { ledger.refuse("network", { host: String(host), detail: "resolveHost" }); return orig(host, opts); };
  }
}

/** the sink: forwards only to the allowlisted endpoint, refuses and records the rest */
function startSink() {
  const sink = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url); } catch { u = null; }
    state.sinkLog.push(`${req.method} ${req.url}`);
    if (u && ownUrl(u)) {
      const f = http.request({ host: "127.0.0.1", port: state.endpoint.port, method: req.method, path: u.pathname + u.search, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers); r.pipe(res);
      });
      f.on("error", () => { res.writeHead(502); res.end(); });
      req.pipe(f);
      return;
    }
    ledger.refuse("network", { host: u ? u.host : req.url, url: req.url, detail: "sink" });
    res.writeHead(502, { "content-type": "text/plain" });
    res.end("refused by the screens sink");
  });
  sink.on("connect", (req, sock) => {
    state.sinkLog.push(`CONNECT ${req.url}`);
    ledger.refuse("network", { host: req.url, detail: "sink CONNECT" });
    sock.end("HTTP/1.1 502 Refused\r\n\r\n");
  });
  sink.on("upgrade", (req, sock) => { ledger.refuse("network", { host: req.url, detail: "sink upgrade" }); sock.destroy(); });
  state.sink = sink;
  return sink;
}

/** everything before `ready`; resolves once the switches are in place (fails closed when `ready` came first) */
function install(electron, { netLog } = {}) {
  const { app, shell } = electron;
  return new Promise((resolve, reject) => {
    if (app.isReady()) return reject(new Error("the Chromium guards must be installed before ready"));
    const sink = startSink();
    sink.listen(0, "127.0.0.1");
    sink.on("error", reject);
    sink.on("listening", () => {
      if (app.isReady()) return reject(new Error("ready came before the sink listened: the proxy switch would not apply"));
      app.commandLine.appendSwitch("proxy-server", "http://127.0.0.1:" + sink.address().port);
      app.commandLine.appendSwitch("proxy-bypass-list", "<-loopback>");
      app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
      if (netLog) app.commandLine.appendSwitch("log-net-log", netLog);
      resolve({ sinkPort: sink.address().port });
    });
    app.on("session-created", hookSession);
    app.on("web-contents-created", (_e, wc) => {
      try { wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"); } catch { /* older contents */ }
      wc.setWindowOpenHandler(({ url }) => { ledger.refuse("window-open", { url, host: url, detail: "window.open" }); return { action: "deny" }; });
      const nav = (ev, url) => {
        let u;
        try { u = new URL(url); } catch { u = null; }
        if (u && (ownUrl(u) || url.startsWith("about:"))) return;
        if (state.online && state.online.sessions.has(wc.session)) return;
        ev.preventDefault();
        ledger.refuse("window-open", { url, host: url, detail: "navigation" });
      };
      wc.on("will-navigate", nav);
      wc.on("will-redirect", nav);
      wc.on("will-frame-navigate", (ev) => { if (ev.isMainFrame) return; nav(ev, ev.url); });
    });
    shell.openExternal = async (url) => { ledger.refuse("window-open", { url, host: url, detail: "shell.openExternal" }); throw new Error("refused by the screens guard"); };
  }).then((r) => {
    // net.resolveHost: refused and recorded (the resolver rule makes it fail anyway)
    const net = electron.net;
    if (net && typeof net.resolveHost === "function") {
      const orig = net.resolveHost.bind(net);
      net.resolveHost = (host, opts) => { ledger.refuse("network", { host: String(host), detail: "net.resolveHost" }); return orig(host, opts); };
    }
    return r;
  });
}

/** after ready: the default session (it exists only now) */
function afterReady(electron) { hookSession(electron.session.defaultSession); }

/** --app --online: the sessions of one partition may load any host (or only `only`, a list of
 *  host:port, for a check); every host is listed on quit */
function onlineFor(sessions, only) { state.online = { sessions: new Set(sessions), hosts: new Set(), only: only || null }; }

module.exports = { install, afterReady, allow, hookSession, allowedUrl, onlineFor, state };
