/* Observers for the guard tests (S7.5 of the screens runbook): they do not depend on the calls the
 * guards patch, so a path a guard does not see still shows up here.
 *   handles()  an async_hooks hook, installed by the test (not by a guard), that counts connect,
 *              look-up, datagram and process handles by type and keeps each connect's destination
 *   decoy      (preflight.js) a loopback listener on its own port that counts accepted connections
 *   netlog     Chromium's process net log (the log-net-log switch), read after a test */
"use strict";
const async_hooks = require("async_hooks");
const fs = require("fs");

const TYPES = {
  connect: ["TCPCONNECTWRAP", "PIPECONNECTWRAP"],
  lookup: ["GETADDRINFOREQWRAP", "GETNAMEINFOREQWRAP", "QUERYWRAP"],
  datagram: ["UDPSENDWRAP"],
  process: ["PROCESSWRAP"],
};

function handles() {
  const seen = [];
  let on = true;
  const hook = async_hooks.createHook({
    init(id, type, trigger, resource) {
      if (!on) return;
      for (const [k, list] of Object.entries(TYPES)) if (list.includes(type)) seen.push({ k, type, resource });
    },
  });
  hook.enable();
  /** counts since `mark` (an index into the log); connects to `allowedPort` on 127.0.0.1 are not "opened" */
  const count = (mark = 0, allowedPort = null) => {
    const out = { connect: 0, lookup: 0, datagram: 0, process: 0, opened: 0, destinations: [] };
    for (const s of seen.slice(mark)) {
      out[s.k]++;
      if (s.k === "connect") {
        const dest = s.resource && (s.resource.address ? `${s.resource.address}:${s.resource.port}` : "?");
        out.destinations.push(dest);
        if (!(allowedPort && s.resource && s.resource.address === "127.0.0.1" && Number(s.resource.port) === Number(allowedPort))) out.opened++;
      } else if (s.k !== "process") out.opened++;
    }
    return out;
  };
  return { mark: () => seen.length, count, stop: () => { on = false; hook.disable(); } };
}

/** the URLs Chromium's net log saw a socket or a host resolution for (Electron's --log-net-log file) */
function netlog(file) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  // the file may be cut off while the process ends; keep what parses
  if (!/\]\s*\}\s*$/.test(text)) text = text.replace(/,\s*$/, "") + "]}";
  let j;
  try { j = JSON.parse(text); } catch { return { events: 0, connects: [], resolves: [] }; }
  const C = j.constants || {}, types = Object.fromEntries(Object.entries(C.logEventTypes || {}).map(([k, v]) => [v, k]));
  const connects = [], resolves = [];
  for (const e of j.events || []) {
    const t = types[e.type] || "";
    const p = e.params || {};
    // a connection Chromium opened, and a name it really looked up (a resolver rule answers without either)
    if ((t === "TCP_CONNECT_ATTEMPT" || t === "TCP_CONNECT") && p.address) connects.push(p.address);
    if (t === "HOST_RESOLVER_DNS_TASK" || t === "HOST_RESOLVER_SYSTEM_TASK" || t === "HOST_RESOLVER_MANAGER_DNS_TASK") resolves.push(p.host || t);
  }
  return { events: (j.events || []).length, connects, resolves };
}

module.exports = { handles, netlog };
