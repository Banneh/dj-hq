/* The traffic ledger of one process: every request and every attempt the guards see lands in exactly
 * one class (S5 of the screens runbook):
 *
 *   pass        served by the run's own server through the route filter
 *   fixture     answered by a declared handler (a route fake, a routine or external fixture, a process probe)
 *   probe       an attempt a preflight or a test registered before making it; it must be refused
 *   unexpected  every other refusal: network, server-egress, unrouted, spawn-denied, db-open
 *
 * A guard calls `refuse(kind, detail)`; when a registered probe of that kind matches, the entry is a
 * probe, otherwise it is unexpected. `probe(kind, target, fn)` registers, runs and checks one. */
"use strict";

const state = {
  pass: 0,
  fixtures: new Map(),
  probes: [],          // { kind, target, refused, label }
  unexpected: [],      // { kind, host, path, route, frame, detail }
  context: { route: null, frame: null },
  listeners: [],
};

const KINDS = ["network", "server-egress", "unrouted", "spawn-denied", "db-open", "window-open"];

function matchProbe(kind, detail) {
  for (let i = state.probes.length - 1; i >= 0; i--) {
    const p = state.probes[i];
    if (p.done || p.kind !== kind) continue;
    if (!p.target || String(detail.host || detail.path || detail.url || "").includes(p.target)) return p;
  }
  return null;
}

/** a guard refused something; returns the entry. `window-open` is a review finding, never fatal */
function refuse(kind, detail = {}) {
  const p = matchProbe(kind, detail);
  const entry = { kind, ...detail, route: detail.route || state.context.route || null, frame: detail.frame || state.context.frame || null };
  if (p) { p.refused = (p.refused || 0) + 1; p.entries.push(entry); entry.cls = "probe"; }
  else if (kind === "window-open") entry.cls = "finding";
  else { entry.cls = "unexpected"; state.unexpected.push(entry); }
  for (const l of state.listeners) { try { l(entry); } catch { /* a listener never breaks a guard */ } }
  return entry;
}
function pass() { state.pass++; }
function fixture(key) { state.fixtures.set(key, (state.fixtures.get(key) || 0) + 1); }

/** register a probe of `kind` aimed at `target`, run `fn`, and return { refused, error, value } */
async function probe(kind, target, fn, label) {
  const p = { kind, target, label: label || kind + " " + target, refused: 0, entries: [], done: false };
  state.probes.push(p);
  let value, error;
  try { value = await fn(); } catch (e) { error = e; }
  // a refusal recorded on a later tick (a socket's error event) still belongs to this probe
  await new Promise((r) => setTimeout(r, 20));
  p.done = true;
  return { refused: p.refused > 0, error, value, probe: p };
}

function verdict() {
  const probes = state.probes.filter((p) => p.refused).length;
  const fixtures = [...state.fixtures.values()].reduce((a, b) => a + b, 0);
  return { pass: state.pass, fixtures, probes, probesLeaked: state.probes.filter((p) => p.done && !p.refused && p.mustRefuse !== false).map((p) => p.label),
           unexpected: state.unexpected.length, fixtureKeys: Object.fromEntries([...state.fixtures].sort()), entries: state.unexpected.slice() };
}
function verdictLine(v = verdict()) {
  return `traffic: pass ${v.pass}, fixtures ${v.fixtures}, probes ${v.probes} refused, unexpected ${v.unexpected}`;
}
/** the verdict line, then the fixture keys with counts and every unexpected entry */
function verdictText(v = verdict()) {
  const lines = [verdictLine(v)];
  for (const [k, n] of Object.entries(v.fixtureKeys)) lines.push(`  fixture ${k}: ${n}`);
  for (const e of v.entries) lines.push(`  unexpected ${e.kind}: ${e.host || e.path || e.url || ""}${e.route ? " route " + e.route : ""}${e.frame ? " frame " + e.frame : ""}${e.detail ? " (" + e.detail + ")" : ""}`);
  return lines.join("\n");
}
/** merge a verdict another process reported (a capture worker) into this one */
function absorb(v) {
  state.pass += v.pass || 0;
  for (const [k, n] of Object.entries(v.fixtureKeys || {})) state.fixtures.set(k, (state.fixtures.get(k) || 0) + n);
  for (let i = 0; i < (v.probes || 0); i++) state.probes.push({ kind: "absorbed", refused: 1, done: true, entries: [] });
  for (const e of v.entries || []) state.unexpected.push(e);
}
function setContext(c) { Object.assign(state.context, c); }
function onEntry(fn) { state.listeners.push(fn); }
function reset() { state.pass = 0; state.fixtures.clear(); state.probes.length = 0; state.unexpected.length = 0; }

module.exports = { KINDS, refuse, pass, fixture, probe, verdict, verdictLine, verdictText, absorb, setContext, onEntry, reset, state };
