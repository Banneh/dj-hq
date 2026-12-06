#!/usr/bin/env node
/* Checks package-lock.json against itself: every entry's `version` must be the version in its own
 * registry tarball name (`resolved`), and an aliased entry (`npm:pkg@x`) is skipped. npm audit,
 * npm ls and security alerts read `version`, so an entry that says one version while `resolved` and
 * `integrity` point at another hides the package that is really installed.
 *
 *   node scripts/check-lockfile.js [path/to/package-lock.json]   (part of `npm run docs:check`)
 *
 * Node only, no dependencies, any OS. */
"use strict";
const fs = require("fs");
const path = require("path");

const file = process.argv[2] || path.resolve(__dirname, "..", "package-lock.json");
const lock = JSON.parse(fs.readFileSync(file, "utf8"));
const bad = [];
let checked = 0;
for (const [key, e] of Object.entries(lock.packages || {})) {
  if (!key || !e.resolved || e.link || !/^https?:\/\//.test(e.resolved)) continue;   // root, links, git/file deps
  const name = e.name || key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
  const base = name.includes("/") ? name.split("/")[1] : name;
  // https://registry.npmjs.org/<name>/-/<base>-<version>.tgz
  const m = /\/-\/([^/]+)\.tgz$/.exec(e.resolved);
  if (!m || !m[1].startsWith(base + "-")) continue;   // a tarball named after another package: an alias
  checked++;
  const fromUrl = m[1].slice(base.length + 1);
  if (fromUrl !== e.version) bad.push(`${key}: version ${e.version}, resolved ${fromUrl}`);
}
if (bad.length) {
  console.error(`package-lock.json: ${bad.length} entr${bad.length === 1 ? "y has" : "ies have"} a version that is not the one resolved:`);
  for (const b of bad) console.error("  " + b);
  console.error("Regenerate the lockfile (npm install --package-lock-only) instead of editing versions by hand.");
  process.exit(1);
}
console.log(`package-lock.json: ${checked} entries, every version matches its tarball`);
