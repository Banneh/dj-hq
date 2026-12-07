/* coverage.json (S10 of the screens runbook): coverage computed from frames, for a stated scope.
 *
 *   scope      the union of the selections of the invocations that planned frames here; `full` only
 *              when that union holds every state of this repo's groups in layer core, both languages,
 *              both modes
 *   complete   every selected state has an asserted frame in every planned variant (missing aside)
 *   items      pages, openers and branches named by `covers`: covered (frame ids), uncaptured, or out
 *              of selection; exclusions listed apart; the missing entries inside the scope
 *   strings    filled in by the attribution renders (strings.js), when present */
"use strict";
const plan = require("./plan");

function planned(groups, run, kindFilter) {
  const all = new Map();
  for (const inv of run.invocations || []) {
    if (kindFilter && !kindFilter(inv)) continue;
    for (const f of plan.planFrames(groups, inv.selection || {})) all.set(f.id, f);
  }
  return all;
}

function compute({ groups, run, manifest, exclusions = [], strings = null, invFilter = null }) {
  const sels = (run.invocations || []).filter((i) => !invFilter || invFilter(i)).map((i) => i.selection || {});
  const plannedFrames = planned(groups, run, invFilter);
  const byId = new Map((manifest.frames || []).map((f) => [f.id, f]));
  const good = (f) => f && f.ok && f.assert;
  // full: every repo state's core variants are planned
  const coreAll = plan.planFrames(groups, { layer: ["core"] });
  const full = coreAll.length > 0 && coreAll.every((f) => plannedFrames.has(f.id));
  const selectedStates = new Set([...plannedFrames.values()].map((f) => f.group + "/" + f.state));
  const notCaptured = [...plannedFrames.values()].filter((f) => !good(byId.get(f.id))).map((f) => f.id);
  // missing entries inside the scope: by the same selection rules as a state
  const missing = [];
  const seenMissing = new Set();
  for (const s of sels) for (const m of plan.missingIn(groups, s)) if (!seenMissing.has(m.group + "/" + m.id)) { seenMissing.add(m.group + "/" + m.id); missing.push(m); }
  // items named by covers
  const items = new Map();
  for (const g of groups) for (const s of g.states) for (const c of s.covers || []) {
    const it = items.get(c) || { item: c, states: [], frames: [], selected: false };
    it.states.push(g.id + "/" + s.id);
    if (selectedStates.has(g.id + "/" + s.id)) it.selected = true;
    for (const f of plannedFrames.values()) if (f.group === g.id && f.state === s.id && good(byId.get(f.id))) it.frames.push(f.id);
    items.set(c, it);
  }
  for (const g of groups) for (const m of g.missing) for (const c of m.covers || []) if (!items.has(c)) items.set(c, { item: c, states: [], frames: [], selected: seenMissing.has(g.id + "/" + m.id), missing: m.id });
  const covered = [], uncaptured = [], outOfSelection = [];
  for (const it of items.values()) {
    if (!it.selected) outOfSelection.push(it.item);
    else if (it.frames.length) covered.push({ item: it.item, frames: it.frames });
    else uncaptured.push({ item: it.item, missing: it.missing || null });
  }
  return {
    scope: { selections: sels, full, states: selectedStates.size, frames: plannedFrames.size },
    complete: notCaptured.length === 0,
    notCaptured,
    covered: covered.sort((a, b) => (a.item < b.item ? -1 : 1)),
    uncaptured: uncaptured.sort((a, b) => (a.item < b.item ? -1 : 1)),
    outOfSelection: outOfSelection.sort(),
    missing: missing.map((m) => ({ id: m.id, group: m.group, kind: m.kind || null, layers: m.layers, covers: m.covers || [], what: m.what, reason: m.reason })),
    exclusions,
    ...(strings ? { strings } : {}),
  };
}

module.exports = { compute, planned };
