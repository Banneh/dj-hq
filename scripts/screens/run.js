/* npm run screens:ux -- [flags]: every state of the app's UI as pictures, on synthetic data, in a
 * sandbox that can reach neither the network nor the owner's data. The runbook is
 * docs/runbooks/headless-testing.md ("The screens tool"); in short:
 *
 *   --out <dir>              parent of the new run folder (or DJHQ_SCREENS_OUT); outside this repo,
 *                            ignored by any git work tree it is in
 *   --list [--json]          the planned frames; opens no window
 *   --doctor                 the sandbox paths, the guards and the preflight
 *   --state --group --layer --lang --mode --profile --window --kind   the selection (commas for lists)
 *   --ci-shard <n>           layer core of the groups of CI shard n (plan.js CI_SHARDS), alone
 *   --resume <run folder>    continue exactly that run
 *   --verify <folder> [--extra <file>] [--expect-selection ci-windows[-<n>]]   checks a run, writes nothing
 *   --extra <file> [--recapture]   an extra scenario file from outside the repo, into its own subfolder
 *   --compare <run> [--against <run>] [--fail-on-change]
 *   --app [--online]         the real app, visible, on a fresh sandbox (the owner's native pictures)
 * Exit: 0 done; 1 a state or a check failed, unexpected traffic, a difference; 2 usage; 3 a guard refused. */
"use strict";
const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);

// a capture worker (started by this runner): everything else is in worker.js
if (argv[0] === "--worker") {
  // A worker never outlives its runner and never shows a native dialog: an uncaught error in an
  // Electron main process without a handler opens a modal box on the owner's screen.
  const quit = (code) => { try { require("electron").app.exit(code); } catch { process.exit(code); } };
  process.stdout.on("error", () => quit(1)); // EPIPE: the runner closed the pipe
  process.stderr.on("error", () => {});
  const fail = (e) => { if (global.__screensClosing) return; try { process.stderr.write("screens worker: " + ((e && e.stack) || String(e)) + "\n"); } catch { /* no runner */ } quit(1); };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  const parent = process.ppid;
  setInterval(() => { try { process.kill(parent, 0); } catch { quit(1); } }, 1000).unref();
  require("./worker").main(argv[1]).catch((e) => {
    process.stdout.write("@@screens " + JSON.stringify({ type: "fatal", exit: e && e.exit || 1, text: (e && e.stack) || String(e) }) + "\n");
    require("electron").app.exit(e && e.exit || 1);
  });
  return;
}

const BOOL = new Set(["list", "json", "doctor", "app", "online", "fail-on-change", "recapture", "help", "keep-sandbox"]);
function parseArgs(a) {
  const o = {};
  for (let i = 0; i < a.length; i++) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a[i]);
    if (!m) throw usage(`unexpected argument ${a[i]}`);
    const k = m[1];
    if (BOOL.has(k)) { o[k] = true; continue; }
    const v = m[2] != null ? m[2] : a[++i];
    if (v == null || v.startsWith("--")) throw usage(`--${k} needs a value`);
    o[k] = v;
  }
  return o;
}
function usage(msg) { const e = new Error(msg); e.exit = 2; return e; }

const electron = require("electron");
const { app } = electron;
if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
app.on("window-all-closed", () => {});

let finished = false;
function finish(code, text) {
  if (finished) return;
  finished = true;
  if (text) (code ? process.stderr : process.stdout).write(text + "\n");
  setTimeout(() => app.exit(code), 20);
}

let args;
try { args = parseArgs(argv); } catch (e) { finish(2, "screens: " + e.message); }

if (args) start(args).then((code) => finish(code || 0), (e) => finish(e && e.exit || 1, "screens: " + ((e && e.exit && e.message) || (e && e.stack) || e)));

async function start(a) {
  if (a.help) { console.log(fs.readFileSync(__filename, "utf8").split("*/")[0].replace(/^\/\* ?|^ \* ?/gm, "")); return 0; }
  const modes = ["list", "doctor", "verify", "app", "compare"].filter((m) => a[m]);
  if (modes.length > 1 && !(modes.length === 2 && modes.includes("compare") && a.against === undefined && !a.list)) throw usage(`--${modes.join(" and --")} do not go together`);
  if (a.list) return require("./commands").list(a);
  if (a.verify) return require("./verify").verify(a);
  if (a.doctor) return require("./commands").doctor(a, electron);
  if (a.app) return require("./app-launcher").launch(a, electron);
  if (a.compare && a.against) return require("./compare").compareOnly(a);
  return require("./commands").capture(a, electron);
}
