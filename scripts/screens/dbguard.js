/* The database guard (S7.4 of the screens runbook). Installed before any dist/ module loads, it wraps
 * the two database drivers the app uses, node:sqlite (src/store.ts, src/extapps.ts) and the rekordbox
 * driver (src/rekordbox.ts loadDriver), so that a database opens only when its canonical path is the
 * run's own store, <data folder>/djhq.db. Every other open, inside the sandbox or not, is refused
 * before the driver's native code runs and recorded as `db-open` with the path and the route.
 * The rekordbox driver's own module loads only when an open is allowed, which never happens for it:
 * the app sees a driver that refuses, the same on every machine. */
"use strict";
const Module = require("module");
const path = require("path");
const ledger = require("./ledger");
const { canonical } = require("./sandbox");

const RB_DRIVER = "better-sqlite3-multiple-ciphers";
const state = { installed: false, store: null };

/** the run's own store: `<dataDir>/djhq.db` */
function allowStore(dataDir) { state.store = canonical(path.join(dataDir, "djhq.db")); }

/** the file a driver was asked to open, from a path, a Buffer, a URL or a `file:` URI */
function fileOf(arg) {
  if (arg == null) return "";
  if (Buffer.isBuffer(arg)) arg = arg.toString("utf8");
  if (arg instanceof URL) arg = arg.href;
  let s = String(arg);
  if (s.startsWith("file:")) {
    try { const u = new URL(s.replace(/^file:(?!\/\/)/, "file://")); s = decodeURIComponent(u.pathname); if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1); }
    catch { s = s.replace(/^file:/, "").replace(/\?.*$/, ""); }
  }
  return s;
}
function permitted(file) {
  if (!state.store || !file || file === ":memory:") return false;
  return canonical(path.resolve(file)) === state.store;
}
function refuse(file, driver) {
  ledger.refuse("db-open", { path: file || "(none)", detail: driver });
  // the rekordbox code turns this into its own "cannot read the database" answer
  return Object.assign(new Error(`opening ${file} was refused by the screens database guard`), { code: "rb_db_unreadable", djhqRefused: true });
}

function wrapSqlite(mod) {
  if (!mod || !mod.DatabaseSync || mod.DatabaseSync.__djhqGuard) return mod;
  const Real = mod.DatabaseSync;
  class DatabaseSync extends Real {
    constructor(file, ...rest) {
      const f = fileOf(file);
      if (!permitted(f)) throw refuse(f, "node:sqlite");
      super(file, ...rest);   // { open: false } then open() opens this same, checked path
    }
  }
  DatabaseSync.__djhqGuard = true;
  try { mod.DatabaseSync = DatabaseSync; } catch { /* frozen: the require hook still answers */ }
  return mod.DatabaseSync === DatabaseSync ? mod : new Proxy(mod, { get: (t, k) => (k === "DatabaseSync" ? DatabaseSync : t[k]) });
}

function rbDriver(request, parent) {
  let real = null;
  function Database(file, ...rest) {
    const f = fileOf(file);
    if (!permitted(f)) throw refuse(f, RB_DRIVER);
    if (!real) real = origLoad(request, parent, false);
    return new real(file, ...rest);
  }
  Database.__djhqGuard = true;
  return Database;
}

let origLoad = null;
function install() {
  if (state.installed) return;
  state.installed = true;
  const sqlite = wrapSqlite(require("node:sqlite"));
  origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "node:sqlite" || request === "sqlite") return sqlite;
    if (request === RB_DRIVER) return rbDriver(request, parent);
    return origLoad.apply(this, arguments);
  };
  if (typeof process.getBuiltinModule === "function") {
    const origGet = process.getBuiltinModule;
    process.getBuiltinModule = function (id) { return id === "node:sqlite" || id === "sqlite" ? sqlite : origGet.call(this, id); };
  }
}

module.exports = { install, allowStore, permitted, state, RB_DRIVER };
