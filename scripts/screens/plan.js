/* Scenario files, the matrix and frame identity (S3, S9 and S11 of the screens runbook).
 *
 * A scenario file is a CommonJS module with `contract: 1`, a `group`, `states` and `missing`. This
 * module loads and checks the files, applies a selection and plans every frame: one frame is one state
 * in one variant of one layer, named
 *   <group>/<layer>/<state>__<profile>__<WxH>__<palette>-<mode>__<lang>__<titlebar>.png
 * Page parts (a page longer than the window) add __p2 … __p6 files to the frame they belong to. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const SCEN_DIR = path.join(__dirname, "scenarios");
const CONTRACT = 1;
const KINDS = ["page", "dialog", "menu", "popover", "toast", "part"];
const PROFILES = ["typical", "stress", "empty", "broken"];
const REPO_GROUPS = ["onb", "shl", "pls", "inb", "col", "key", "pre", "dsc", "set", "syn", "txt", "control", "rbl", "sbl"];
const RESERVED = [...REPO_GROUPS, "ci", "native", "review", "thumbs", "compare"];

/** every layer: its variants; `profile` overrides the state's own */
const LAYERS = {
  core: { windows: ["1440x900"], langs: ["en", "pl"], modes: ["light", "dark"], palettes: ["cue"] },
  stress: { profile: "stress", windows: ["1440x900"], langs: ["en", "pl"], modes: ["light", "dark"], palettes: ["cue"] },
  min: { windows: ["1440x800"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"] },
  large: { windows: ["1680x1050", "1920x1080"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"] },
  "stress-min": { profile: "stress", windows: ["1440x800"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"] },
  // below the window's minimum: a small display or page zoom, where the rail and the narrow layouts are
  zoom: { windows: ["1024x640"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"] },
  palettes: { windows: ["1440x900"], langs: ["en"], modes: ["light", "dark"], palettes: ["wave", "uv"] },
  focus: { windows: ["1440x900"], langs: ["en"], modes: ["light", "dark"], palettes: ["cue"] },
  "plain-titlebar": { windows: ["1440x900"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"], titlebar: "plain" },
  control: { windows: ["1440x900"], langs: ["en"], modes: ["system"], palettes: ["cue"] },
  sheets: { windows: ["1440x800"], langs: ["en", "pl"], modes: ["light"], palettes: ["cue"] },
};
const LAYER_ORDER = Object.keys(LAYERS);

class UsageError extends Error { constructor(m) { super(m); this.exit = 2; } }
class ContractError extends Error { constructor(m) { super(m); this.exit = 3; } }

const ID_RE = /^[A-Za-z][A-Za-z0-9-]*$/;

/** load one scenario file and check it against the contract; `kind`: repo | fixture | extra */
function loadFile(file, kind) {
  delete require.cache[require.resolve(file)];
  const m = require(file);
  const where = kind === "repo" ? path.relative(ROOT, file).split(path.sep).join("/") : path.basename(file);
  const bad = (msg) => { throw new ContractError(`${where}: ${msg}`); };
  if (!m || m.contract !== CONTRACT) bad(`contract must be ${CONTRACT} (is ${m && m.contract})`);
  const g = m.group || {};
  if (!g.id || !/^[a-z][a-z0-9-]{1,23}$/.test(g.id)) bad(`group.id "${g.id}" must match ^[a-z][a-z0-9-]{1,23}$`);
  if (kind === "repo" && path.basename(file, ".js") !== g.id) bad(`group.id "${g.id}" must equal the file name`);
  if (kind === "extra") {
    if (RESERVED.includes(g.id)) bad(`group.id "${g.id}" is reserved`);
    if (!g.out || !/^[a-z][a-z0-9-]{1,23}$/.test(g.out) || RESERVED.includes(g.out)) bad(`group.out "${g.out}" must match ^[a-z][a-z0-9-]{1,23}$ and not be reserved`);
  } else if (g.out || g.inputs || g.provenance) bad("group.out, group.inputs and group.provenance are only for an extra scenario file");
  const prefix = g.id.toUpperCase() + "-";
  const states = Array.isArray(m.states) ? m.states : bad("states must be an array");
  const seen = new Set();
  for (const s of states) {
    if (!s || !s.id || !ID_RE.test(s.id)) bad(`state id "${s && s.id}" is not valid`);
    if (seen.has(s.id)) bad(`state id ${s.id} appears twice`);
    seen.add(s.id);
    if (kind === "extra" && !s.id.startsWith(prefix)) bad(`state ${s.id} must start with ${prefix}`);
    if (!KINDS.includes(s.kind)) bad(`state ${s.id}: kind "${s.kind}" is not one of ${KINDS.join(", ")}`);
    if (s.kind === "part" && !s.crop) bad(`state ${s.id}: a part needs crop (a selector)`);
    if (!PROFILES.includes(s.profile || "typical")) bad(`state ${s.id}: profile "${s.profile}" is unknown`);
    if (!Array.isArray(s.layers) || !s.layers.length || s.layers.some((l) => !LAYERS[l])) bad(`state ${s.id}: layers must be a list of ${LAYER_ORDER.join(", ")}`);
    if (typeof s.enter !== "function" && s.enter !== undefined) bad(`state ${s.id}: enter must be a function`);
    if (typeof s.assert !== "function") bad(`state ${s.id}: every state has an assert`);
    if (s.boot && !(m.boots && m.boots[s.boot]) && s.boot !== "default") bad(`state ${s.id}: boot "${s.boot}" is not declared`);
    if (!Array.isArray(s.covers || [])) bad(`state ${s.id}: covers must be a list`);
  }
  const missing = Array.isArray(m.missing) ? m.missing : [];
  for (const x of missing) {
    if (!x || !x.id || !x.what || !x.reason) bad(`a missing entry needs id, what and reason (${JSON.stringify(x && x.id)})`);
    if (seen.has(x.id)) bad(`${x.id} is both a state and a missing entry`);
  }
  if (m.prelude && typeof m.prelude !== "string") bad("prelude must be a path");
  return { file, kind, module: m, group: g, id: g.id, states, missing, boots: m.boots || {} };
}

/** the repo's groups (scripts/screens/scenarios/*.js), or the named fixture groups instead */
function loadGroups({ fixtures = [], extra = null } = {}) {
  let files;
  if (fixtures.length) files = fixtures.map((f) => ({ file: path.join(__dirname, "fixtures", f + ".js"), kind: "fixture" }));
  else files = (fs.existsSync(SCEN_DIR) ? fs.readdirSync(SCEN_DIR).filter((f) => f.endsWith(".js")).sort() : []).map((f) => ({ file: path.join(SCEN_DIR, f), kind: "repo" }));
  const groups = files.map((f) => loadFile(f.file, f.kind));
  const ids = new Set();
  for (const g of groups) { if (ids.has(g.id)) throw new ContractError(`group ${g.id} is defined twice`); ids.add(g.id); }
  const extraGroup = extra ? loadFile(extra, "extra") : null;
  if (extraGroup && ids.has(extraGroup.id)) throw new ContractError(`the extra group id ${extraGroup.id} is a group of this repo`);
  return { groups, extra: extraGroup };
}

const list = (v) => (v == null || v === true ? null : String(v).split(",").map((x) => x.trim()).filter(Boolean));
/** the Windows CI capture of layer `core`, split by group into shards of about the same number of frames
 *  (one runner each, every shard well inside the job's time limit); together they are every repo group
 *  with a `core` state, each once (npm run test:screens checks that) */
const CI_SHARDS = [["pls", "rbl"], ["set"], ["shl"], ["syn", "sbl"], ["inb", "dsc"], ["key", "pre"], ["onb", "col"]];

/** the selection flags of one invocation, normalised (null = all). `--ci-shard <n>` is `--layer core`
 *  with the groups of shard n and nothing else */
function selection(args) {
  const s = {};
  if (args["ci-shard"] != null) {
    const n = Number(args["ci-shard"]);
    if (!Number.isInteger(n) || !CI_SHARDS[n - 1]) throw new UsageError(`--ci-shard wants 1 to ${CI_SHARDS.length}`);
    const others = ["state", "group", "layer", "lang", "mode", "profile", "window", "kind"].filter((k) => args[k] != null);
    if (others.length) throw new UsageError(`--ci-shard does not go with --${others.join(", --")}`);
    args = { group: CI_SHARDS[n - 1].join(","), layer: "core" };
  }
  for (const k of ["state", "group", "layer", "lang", "mode", "profile", "window", "kind"]) s[k] = list(args[k]);
  for (const l of s.layer || []) if (!LAYERS[l]) throw new UsageError(`unknown layer ${l} (${LAYER_ORDER.join(", ")})`);
  for (const k of s.kind || []) if (!KINDS.includes(k)) throw new UsageError(`unknown kind ${k}`);
  for (const p of s.profile || []) if (!PROFILES.includes(p)) throw new UsageError(`unknown profile ${p}`);
  for (const w of s.window || []) if (!/^\d+x\d+$/.test(w)) throw new UsageError(`--window wants WxH (${w})`);
  return s;
}
const pass = (sel, k, v) => !sel[k] || sel[k].includes(v);

function frameId(f) {
  return `${f.group}/${f.layer}/${f.state}__${f.profile}__${f.window}__${f.palette}-${f.mode}__${f.lang}__${f.titlebar}`;
}

/** every planned frame of `groups` under `sel`, in a stable order */
function planFrames(groups, sel) {
  const frames = [];
  for (const g of groups) {
    if (!pass(sel, "group", g.id)) continue;
    for (const s of g.states) {
      if (!pass(sel, "state", s.id) || !pass(sel, "kind", s.kind)) continue;
      for (const layer of LAYER_ORDER) {
        if (!s.layers.includes(layer) || !pass(sel, "layer", layer)) continue;
        const L = LAYERS[layer];
        const profile = L.profile || s.profile || "typical";
        if (!pass(sel, "profile", profile)) continue;
        for (const window of L.windows) for (const palette of L.palettes) for (const mode of L.modes) for (const lang of L.langs) {
          if (!pass(sel, "window", window) || !pass(sel, "mode", mode) || !pass(sel, "lang", lang)) continue;
          const f = { group: g.id, state: s.id, kind: s.kind, layer, profile, window, palette, mode, lang, titlebar: L.titlebar || "inset" };
          f.id = frameId(f);
          f.file = f.id + ".png";
          frames.push(f);
        }
      }
    }
  }
  return frames;
}

/** the missing entries inside a selection (kind and layers decide, as for a state) */
function missingIn(groups, sel) {
  const out = [];
  for (const g of groups) {
    if (!pass(sel, "group", g.id)) continue;
    for (const m of g.missing) {
      if (!pass(sel, "state", m.id) || (m.kind && !pass(sel, "kind", m.kind))) continue;
      const layers = m.layers || ["core"];
      if (sel.layer && !layers.some((l) => sel.layer.includes(l))) continue;
      if (sel.profile && m.profile && !sel.profile.includes(m.profile)) continue;
      out.push({ group: g.id, ...m, layers });
    }
  }
  return out;
}

/** totals per layer: states, logical frames */
function totals(frames) {
  const t = {};
  for (const f of frames) {
    const x = t[f.layer] || (t[f.layer] = { states: new Set(), logicalFrames: 0 });
    x.states.add(f.group + "/" + f.state);
    x.logicalFrames++;
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, { states: v.states.size, logicalFrames: v.logicalFrames }]));
}

/** a clash of two planned ids is exit 3 */
function checkIds(frames) {
  const seen = new Set();
  for (const f of frames) { const k = f.id.toLowerCase(); if (seen.has(k)) throw new ContractError(`two planned frames share the id ${f.id}`); seen.add(k); }
}

module.exports = { CONTRACT, KINDS, PROFILES, LAYERS, LAYER_ORDER, REPO_GROUPS, CI_SHARDS, RESERVED, UsageError, ContractError, loadFile, loadGroups, selection, planFrames, missingIn, totals, frameId, checkIds, SCEN_DIR };
