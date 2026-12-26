/* The route table of the screens tool (S7.3 of the screens runbook): every route of
 * docs/generated/routes.md is `pass` (served by the run's own server) or `fake` (never reaches the
 * server; answered only by a handler a state, boot or group declares, or by a routine fixture; with no
 * handler it is refused and recorded as `unrouted`). A route that is not in the table is refused too.
 *
 * `pass` is only for routes that read or write inside the sandbox and never fetch, start a denied
 * process, open a native dialog, look for installed applications or open a database other than the
 * run's own store. Two more lists, each entry with its reason: the routine fixtures (what a document
 * does by itself) and the external fixtures (the only outside URLs answered, inside the filter). */
"use strict";
const path = require("path");

const P = (why) => ({ cls: "pass", why });
const F = (why) => ({ cls: "fake", why });

const NET = "fetches from the network in Node";
const DIALOG = "opens a native dialog or the file manager";
const RB = "writes to rekordbox, reads its database or files outside the run's store";
const APPS = "looks for other applications on the computer";
const KEYS = "talks to the key service";
const SC = "the SoundCloud view and account (Electron only, signed in)";
const TIDAL = "the TIDAL login (a window of the desktop app, a real account)";
const SANDBOX = "reads or writes inside the sandbox";

/** "METHOD path" exactly as docs/generated/routes.md writes the path */
const TABLE = {
  "GET /": P("the page"),
  "GET /?…": P("the page with its query"),
  "GET /index.html": P("the page"),
  "GET /addons/<p1>/ui.js|ui.css": P("the host API's page side, from memory (none unless a boot fakes /api/app)"),
  "GET /api/app": P("what the app can do here (no updater, no view, no access key in a capture)"),
  "GET /api/bandcamp/progress": P("the state of a look-up run, in memory"),
  "GET /api/beatport/progress": P("the state of a look-up run, in memory"),
  "GET /api/collection/availability": P(SANDBOX),
  "GET /api/config/export": F("a download of the configuration (the save form)"),
  "GET /api/config/export?…": F("a download of the configuration (the save form)"),
  "GET /api/cover?…": P(SANDBOX),
  "GET /api/file?…": P("streams a sandbox audio file to the player"),
  "GET /api/libraries": P(SANDBOX),
  "GET /api/notices": P(SANDBOX),
  "GET /api/prefs": P(SANDBOX),
  "GET /api/state": P(SANDBOX),
  "GET /api/state/raw": F("a download of the saved data (the save form)"),
  "GET /api/run/progress": P("the state of a delete, a bulk move or a search, in memory"),
  "GET /api/sync/audio-conflicts": P(SANDBOX),
  "GET /api/sync/conflicts": P(SANDBOX),
  "GET /api/sync/status": P(SANDBOX),
  "GET /api/tag/progress": P("the state of a tag run, in memory"),
  "GET /api/update": F("the app's own updater (a routine fixture answers)"),

  "POST /api/access/check": F(KEYS),
  "POST /api/access/deactivate": F(KEYS),
  "POST /api/access/devices": F(KEYS),
  "POST /api/access/remove": F(KEYS),
  "POST /api/access/restart": F("restarts the app"),
  "POST /api/access/unlock": F(KEYS),
  "POST /api/aiff": P("converts sandbox WAV files with the bundled ffmpeg"),
  "POST /api/aiff/rekordbox": F(DIALOG + "; " + RB),
  "POST /api/art": P("writes artwork into sandbox files"),
  "POST /api/assign": P(SANDBOX),
  "POST /api/backups": P(SANDBOX),
  "POST /api/bandcamp/find": F(NET),
  "POST /api/bandcamp/reject": P(SANDBOX),
  "POST /api/bandcamp/start": F(NET),
  "POST /api/beatport/reject": P(SANDBOX),
  "POST /api/beatport/start": F(NET),
  "POST /api/buy-lookup": F(NET),
  "POST /api/clean-backups": P(SANDBOX),
  "POST /api/collection": P(SANDBOX),
  "POST /api/collection/delete": P(SANDBOX),
  "POST /api/collection/delete/stop": P("sets a flag in memory"),
  "POST /api/collection/view": P(SANDBOX),
  "POST /api/config/export": F(DIALOG + " (the save dialog)"),
  "POST /api/config/export-info": P(SANDBOX),
  "POST /api/config/import/apply": P(SANDBOX),
  "POST /api/config/import/plan": P(SANDBOX),
  "POST /api/config/import/probe": F(DIALOG + " (picks the file to import)"),
  "POST /api/convert": P("converts sandbox files with the bundled ffmpeg"),
  "POST /api/cue-fix": F(RB),
  "POST /api/device": P(SANDBOX),
  "POST /api/dl-dead": F(NET + " (starts a look-up run)"),
  "POST /api/edit": P(SANDBOX),
  "POST /api/export-xml": P("writes the XML into the sandbox"),
  "POST /api/fetch-link": F(NET + " (a download)"),
  "POST /api/find": F(NET),
  "POST /api/find-all": F(NET),
  "POST /api/find-all/stop": P("sets a flag in memory"),
  "POST /api/found": P(SANDBOX),
  "POST /api/free-download/stop": P("stops downloads in memory"),
  "POST /api/gone/forget": P(SANDBOX),
  "POST /api/history": P(SANDBOX),
  "POST /api/inbox": P(SANDBOX),
  "POST /api/inbox-find": F(NET),
  "POST /api/inbox-move": P(SANDBOX),
  "POST /api/inbox-move-all": P(SANDBOX),
  "POST /api/inbox-move-many": P(SANDBOX),
  "POST /api/inbox/not": P(SANDBOX),
  "POST /api/inbox/hide": P(SANDBOX),
  "POST /api/keys": P(SANDBOX + "; rekordbox's database path points into the sandbox, where no file exists"),
  "POST /api/keys/set": P("writes a key tag into a sandbox file"),
  "POST /api/library": P(SANDBOX),
  "POST /api/menu/keys": P("the app menu's taken keys; the sandbox server has no app menu and answers {unsupported: true}"),
  "POST /api/move-targets": P(SANDBOX),
  "POST /api/no-sc": P(SANDBOX),
  "POST /api/notices": P(SANDBOX),
  "POST /api/override": P(SANDBOX),
  "POST /api/peaks": P("reads sandbox audio with the bundled ffmpeg"),
  "POST /api/peaks/fine": P("reads sandbox audio with the bundled ffmpeg"),
  "POST /api/pick-folder": F(DIALOG),
  "POST /api/prefs": P(SANDBOX),
  "POST /api/proposals": P(SANDBOX),
  "POST /api/rblib": F(RB + " (a state answers with the library it shows)"),
  "POST /api/rblib/edit": F(RB + " (a state answers with the change it shows, or refuses it)"),
  "POST /api/refresh": F(NET + " (a routine fixture answers with /api/rescan)"),
  "POST /api/rekordbox": F(RB + "; " + APPS),
  "POST /api/rename": P(SANDBOX),
  "POST /api/rescan": P("reads the sandbox folders; fetches nothing"),
  "POST /api/scan/progress": P("how far the folder scan is; reads the run's own memory only"),
  "POST /api/restore": P(SANDBOX),
  "POST /api/reveal": F(DIALOG),
  "POST /api/sc/<action>": F(SC),
  "POST /api/seen": P(SANDBOX),
  "POST /api/sets": P(SANDBOX),
  "POST /api/sets/export": F(RB),
  "POST /api/sets/m3u": F(DIALOG + " (the save dialog)"),
  "POST /api/sets/txt": F(DIALOG + " (the save dialog)"),
  "POST /api/sets/cues": F(RB),
  "POST /api/sets/energy": P("reads sandbox audio with the bundled ffmpeg"),
  "POST /api/sets/library": P(SANDBOX + "; rekordbox's database path points into the sandbox, where no file exists"),
  "POST /api/sets/mix": P(SANDBOX + "; rekordbox's database path points into the sandbox, where no file exists"),
  "POST /api/settings": P(SANDBOX),
  "POST /api/state/raw": F("a download of the saved data (the save form)"),
  "POST /api/sync/audio-conflicts/resolve": P(SANDBOX),
  "POST /api/sync/check": P(SANDBOX),
  "POST /api/sync/conflicts": P(SANDBOX),
  "POST /api/sync/conflicts/resolve": P(SANDBOX),
  "POST /api/sync/detect": P(SANDBOX + " (cloud folders are looked for under the sandbox home)"),
  "POST /api/sync/disable": P(SANDBOX),
  "POST /api/sync/enable": P(SANDBOX),
  "POST /api/sync/join/apply": P(SANDBOX),
  "POST /api/sync/join/plan": P(SANDBOX),
  "POST /api/sync/join/probe": P(SANDBOX),
  "POST /api/sync/new-computer": P(SANDBOX),
  "POST /api/sync/now": P(SANDBOX),
  "POST /api/sync/private-links": P(SANDBOX),
  "POST /api/sync/roots/map": P(SANDBOX),
  "POST /api/sync/status": P(SANDBOX),
  "POST /api/tag": P("writes tags into sandbox files"),
  "POST /api/tag/stop": P("stops the conversion of the run going in the run's own server, in memory"),
  "POST /api/tidal/cancel": F(TIDAL),
  "POST /api/tidal/connect": F(TIDAL),
  "POST /api/tidal/disconnect": F(TIDAL),
  "POST /api/tidal/lists": F(TIDAL + " and reads the account's playlists"),
  "POST /api/tidal/status": F(TIDAL),
  "POST /api/track": P(SANDBOX + "; rekordbox's database path points into the sandbox, where no file exists"),
  "POST /api/track/cues": P(SANDBOX),
  "POST /api/track/phrase-draft": P(SANDBOX),
  "POST /api/track/pending": P(SANDBOX + "; rekordbox's database path points into the sandbox, where no file exists"),
  "POST /api/track/grid": P(SANDBOX),
  "POST /api/track/phrase-bar": P(SANDBOX),
  "POST /api/track/grid-detect": P("reads sandbox audio with the bundled ffmpeg"),
  "POST /api/track/phrases": F(RB),
  "POST /api/track/rb-write": F(RB),
  "POST /api/track/suggest": P("reads sandbox audio with the bundled ffmpeg"),
  "POST /api/track/xml": P("writes the XML into the sandbox"),
  "POST /api/undo": P(SANDBOX),
  "POST /api/update/check": F("the app's own updater (a routine fixture answers)"),
  "POST /api/update/install": F("the app's own updater (a routine fixture answers)"),
};
for (const a of ["add", "bounds", "hide", "keys", "like", "likes", "nav", "player", "remove", "show", "signout", "status", "undokey"]) TABLE[`POST /api/sc/${a}`] = F(SC);

/** the routes the runbook says are fake at the least */
const MUST_FAKE = ["POST /api/refresh", "POST /api/find", "POST /api/find-all", "POST /api/inbox-find", "POST /api/buy-lookup", "POST /api/bandcamp/start",
  "POST /api/bandcamp/find", "POST /api/beatport/start", "POST /api/fetch-link", "POST /api/update/check", "POST /api/update/install", "POST /api/sc/<action>",
  "POST /api/pick-folder", "POST /api/reveal", "POST /api/config/export", "POST /api/sets/m3u", "POST /api/sets/txt", "POST /api/sets/cues", "GET /api/state/raw", "POST /api/rekordbox", "POST /api/track/rb-write",
  "POST /api/track/phrases", "POST /api/access/check"];

/** web assets: every GET that is neither an /api/ nor an /addons/ path is the page's own file */
const STATIC = { cls: "pass", why: "the page's own files under web/" };

const VERSION = require(path.join(__dirname, "..", "..", "package.json")).version;
/** the two update feeds the page reads (web/app.js RELEASES_APIS) */
const RELEASES_APIS = ["https://api.github.com/repos/Banneh/dj-hq/releases/latest", "https://api.github.com/repos/Banneh/playlist-app/releases/latest"];
const upToDate = () => ({ json: { tag_name: "v" + VERSION, name: VERSION, html_url: "https://github.com/Banneh/dj-hq/releases/tag/v" + VERSION, assets: [], body: "" } });

/** External fixtures: the only requests to an outside URL that are answered (inside the filter) */
const EXTERNAL = RELEASES_APIS.map((u) => ({ key: "GET " + u, why: "the page's update check without the packaged updater (checkForUpdates, checkGithub, latestRelease)" }));

/** Routine fixtures: what a document does by itself; a state overrides one like any route */
const ROUTINE = [
  ...RELEASES_APIS.map((u) => ({ key: "GET " + u, why: "checkForUpdates, 4 s after boot and on its interval", handler: () => upToDate() })),
  { key: "GET /api/update", why: "the update card asks the updater's state", handler: () => ({ json: { supported: false, state: "idle" } }) },
  { key: "POST /api/update/check", why: "checkForUpdates when a boot answers updater: true", handler: () => ({ json: { supported: false, state: "idle" } }) },
  { key: "POST /api/update/install", why: "the restart button of a downloaded update", handler: () => ({ json: { ok: false } }) },
  { key: "POST /api/refresh", why: "refreshPlaylist at start, on its timer and when the window shows again; answered as /api/rescan (folders read, nothing fetched)",
    handler: { forward: { method: "POST", path: "/api/rescan", body: "{}" } } },
  { key: "POST /api/bandcamp/start", why: "bandcampRun after a refresh, when the playlist has that look-up on", handler: () => ({ json: { running: false } }) },
  { key: "POST /api/beatport/start", why: "beatportRun after a refresh, when the Bandcamp search is on", handler: () => ({ json: { running: false } }) },
  { key: "POST /api/buy-lookup", why: "buyLookupRun after every refresh: nothing found, nothing changed", handler: () => ({ json: { changed: false } }) },
  { key: "POST /api/rekordbox", why: "the Settings card and Track analysis ask for rekordbox's status on showing: a computer without rekordbox (other operations are a state's to answer)",
    handler: (req) => {
      if (((req.body && req.body.op) || "status") !== "status") throw new Error(`POST /api/rekordbox op ${req.body.op} has no handler in this state`);
      const home = process.env.HOME || "";
      const db = process.platform === "win32" ? path.join(process.env.APPDATA || home, "Pioneer", "rekordbox", "master.db") : path.join(home, "Library", "Pioneer", "rekordbox", "master.db");
      return { json: { on: false, driver: true, db_found: false, db_path: db, running: false, pending: 0, renames: 0, backup: null, last: null, sync: { min: 0, at: null, n: 0, error: null, copy: false } } };
    } },
];

/** "METHOD path" of routes.md → a matcher on (method, pathname + search) */
function matcher(key) {
  const [method, p] = key.split(" ");
  let re = "";
  let rest = p;
  let prefix = false;
  if (rest.endsWith("?…")) { rest = rest.slice(0, -2); prefix = true; }
  re = rest.replace(/[.+^${}()[\]\\]/g, "\\$&").replace(/<p\d+>|<action>/g, "[^/?]+").replace(/\|/g, "§");
  // "ui.js|ui.css": an alternation of the last segment
  if (re.includes("§")) { const i = re.lastIndexOf("/"); re = re.slice(0, i + 1) + "(?:" + re.slice(i + 1).split("§").join("|") + ")"; }
  const rx = new RegExp("^" + re + (prefix ? "\\?.*$" : "$"));
  return (m, pathWithQuery) => m === method && rx.test(pathWithQuery);
}
const MATCHERS = Object.entries(TABLE).map(([k, v]) => ({ key: k, test: matcher(k), ...v }))
  // the specific before the general (an sc action before /api/sc/<action>)
  .sort((a, b) => (a.key.includes("<") ? 1 : 0) - (b.key.includes("<") ? 1 : 0));

/** the table entry of a request: { key, cls, why } ; a web asset is STATIC; anything else null */
function classify(method, pathWithQuery) {
  for (const m of MATCHERS) if (m.test(method, pathWithQuery)) return m;
  if (method === "GET" && !pathWithQuery.startsWith("/api/") && !pathWithQuery.startsWith("/addons/")) return { key: "GET <web file>", ...STATIC };
  return null;
}

/** compares the table with routes.md: { total, counts, unclassified, stale, noReason, classes } */
function checkTable(md) {
  const routes = [];
  let method = null;
  for (const l of md.split("\n")) {
    if (/^## GET/.test(l)) method = "GET";
    else if (/^## POST/.test(l)) method = "POST";
    const m = /^\| `([^`]+)` \|/.exec(l);
    if (m && method) routes.push(`${method} ${m[1].replace(/\\\|/g, "|")}`);
  }
  const keys = new Set(routes);
  const unclassified = routes.filter((r) => !TABLE[r]);
  const stale = Object.keys(TABLE).filter((k) => !keys.has(k));
  const noReason = Object.entries(TABLE).filter(([, v]) => !v.why).map(([k]) => k);
  const counts = { pass: 0, fake: 0 };
  const classes = {};
  for (const r of routes) if (TABLE[r]) { counts[TABLE[r].cls]++; classes[r] = TABLE[r].cls; }
  return { total: routes.length, counts, unclassified, stale, noReason, classes };
}

const isExternal = (url) => EXTERNAL.some((e) => e.key === "GET " + url);

module.exports = { TABLE, MUST_FAKE, ROUTINE, EXTERNAL, RELEASES_APIS, classify, checkTable, isExternal, matcher };
