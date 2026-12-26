#!/usr/bin/env node
/* Generates the lists in docs/generated/ from the code, so nobody keeps them by hand:
 *
 *   routes.md   every HTTP route of src/server.ts, its wrapper and the function it calls
 *   modules.md  every src/*.ts with its exports; every web/ script and the pages it registers;
 *               the string areas per language
 *   env.md      every DJHQ_* / DJ_HQ_* environment variable and where it is read
 *   scripts.md  every npm script, its command, whether CI runs it, and a note (NOTES below)
 *   screens.md  the screens tool's states (scripts/screens/scenarios/) and its scan of web/
 *
 *   node scripts/gen-docs.js           write the files
 *   node scripts/gen-docs.js --check   write nothing; exit 1 when a file is missing or stale (CI)
 *
 * Node only, no dependencies. The output is the same on every OS: sorted, "/" paths, LF endings
 * (a CRLF checkout on Windows compares equal). */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "docs", "generated");
const CHECK = process.argv.includes("--check");

/** one line per npm script; a new script needs a note here (the check says so) */
const NOTES = {
  prebuild: "wipes `dist/` before every build",
  build: "`tsc` src/ → dist/; the only compile step (web/ is served as it is)",
  start: "build, then the Electron app",
  headless: "build, then the HTTP server alone on http://localhost:8765 (`DJHQ_PORT`)",
  "test:access": "access key card: key parsing and signed-build verification in `src/access.ts`, with throw-away keys",
  "test:match": "the auto-matcher (`matchFiles`) and Check file doubts on made-up records, fresh temp state",
  "test:cues": "suggested cues (`src/cuesuggest.ts`): made-up tracks of kicks, breaks and quiet ends, and one synthetic WAV through `core.suggestCues`",
  "test:sets": "Set builder: the sets (every operation, Undo, renames, `src/sets.ts`, `core.setsOp`) in a temp folder",
  "test:menu-native": "the app menu on macOS in a hidden Electron: a role whose key a shortcut takes keeps its role with an empty accelerator, and its reload and zoom act on the focused child view, not the window's page",
  "test:set-sound": "the two decks of the Set builder in Chromium's audio engine (hidden, muted Electron, `web/pages/setdeck-worklet.js`): click tracks stay within 0.2 ms with key lock off and 10 ms with it on, a deck's nudge sent while they play bends it with no click and ends exactly its ms later, the master never passes the limiter's ceiling and one deck passes at the headroom's level",
  "test:set-pv": "the Set builder decks' key-locked time stretch (`SbPvReader` in `web/pages/setdeck-pv.js`) on synthetic music: two decks' kicks within 1 ms of each other, tones, hats and pad against the music made at the set tempo, rate 1 bit for bit, no clicks, no allocation, the cost of four readers",
  "test:find": "Find all on the Collection page (`findAll`, `findTrack`, the row's `look` in `src/core.ts`) with a stand-in `fetch` and synthetic WAVs: a sure hit under a weak playlist candidate, pick / playlist / none, the order of a capped run, edited and renamed files, the saved answer",
  "test:file-moves": "no file is lost: delete and put back (the records, never over a file, the last copy of a recording), moves from Downloads and replacing only when asked, the bulk runs; synthetic audio, a server in the process",
  "test:links": "a track's Free DL / Buy links from a fixture track: release card, GraphQL buy module, dead-marked links; the SoundCloud account state (the token provider `src/sctoken.ts` over a stand-in cookie store and clock, `core.scSession`, `/api/sc/status` read by `web/pages/discover.js`)",
  "test:rekordbox": "originals kept by every conversion and their restore, and rekordbox following the files, on made-up audio and a made-up `master.db`",
  "test:rb-off": "with the rekordbox connection off, no way in (routes, sweeps, Undo, the writers) changes a byte of a made-up `master.db`, its playlist file or its analysis files",
  "test:cue-drafts": "Track analysis drafts on a made-up `master.db`: the state table, the check before a write, the waiting list across restarts, conflicts, phrase drafts, Save all, maps that follow the files, and a large library",
  "test:notices": "the notification list (`src/notices.ts`) and its routes; tracks that vanished from SoundCloud with a stand-in fetch (kept, reported, forgotten, undone); the panel's row, links and badge and a gone track's cover in a node vm",
  "test:collection": "a server without a playlist and in the whole collection, the SoundCloud switch (no request leaves it off), Likes against the collection, the playing track, Downloads into the collection; synthetic audio and a stand-in fetch",
  "test:migration": "data and configuration files of 3.10 open unchanged, collections without a playlist, two headless servers sharing the SoundCloud switch; with `--with-3x` beside the released 3.10.2. Hidden app with the switch off, by hand: `scripts/check-sc-off.js`",
  "test:lookups": "the link searches without the network (a stand-in `fetch`): what `src/lookups.ts` keeps, how Bandcamp and SoundCloud results become a link or a suggestion, the run, and the Missing page's count of tracks without a link (`web/pages/playlist.js` in a node vm)",
  "test:beatport": "Beatport links from MusicBrainz (`src/beatport.ts`) against a stand-in `fetch` (no network): matching, the Buy link on a row, the run's pause, interval and rejected pages",
  "test:shell-scope": "the page shell's scope menu, the SoundCloud switch's key bindings and Prepare's WAV to AIFF in the whole collection, in a node vm",
  "test:rbl-drag": "the rekordbox page's drag and drop, buttons, tree menu and strings, on synthetic events",
  "test:keys-list": "Track analysis' list on 5000 made-up files in a node vm: the rows in view are drawn, End and the scroll bar reach the last, the chosen track comes into view, Next after a saved key",
  "test:listkit": "the shared list parts (web/listkit.js): the Show menu, counts, sorting, arrow keys, selection, on a fake DOM",
  "test:winsize": "the main window's size per display (`src/winsize.ts`): default, minimum and the fit inside a smaller work area",
  "test:shortcuts": "stored shortcut format (`Mod`), matching, recording, editor warnings, per injected OS",
  "test:sources": "YouTube playlists by link on a stand-in client (links, continuations, titles, the radio edit); nothing leaves the computer",
  "test:apple": "public Apple Music playlists by link on made-up pages (links, rows, what is refused, the cut at 300 tracks); nothing leaves the computer",
  "test:tidal": "the TIDAL login (PKCE, state, refresh, what ends a login) and the TIDAL playlist source on stand-ins and invented fixtures; nothing leaves the computer",
  "test:tidal-login": "the TIDAL login window and its file in a hidden, muted Electron: the redirect is caught before it loads, other local addresses are blocked, the session is emptied, the file holds no token as text (by hand, not in CI)",
  "test:sync": "sync core: merge, sync-folder I/O on an in-memory fs, codec, resolver, cloud folders per OS",
  "test:sync-e2e": "two headless servers with a music folder in a pretend cloud drive (`scripts/lib/sync-world.js`); nothing lost",
  "test:sync-int": "two headless servers syncing through a pretend cloud drive (`scripts/lib/fake-cloud.js`) via `/api/sync/*`",
  "test:sync-music": "music folders in a cloud drive: leases in virtual time, availability, moves, conflict copies",
  "test:sync-ui": "`web/sync.js` in a node vm with a fake DOM against `scripts/lib/sync-mock.js`; en/pl key parity",
  "test:screens": "the screens tool in plain Node: data profiles built twice and compared, the sandbox, egress and database guards against observers, the route table",
  "test:screens-ui": "the screens tool in hidden Electron on fixture states: Chromium-side guards, refresh and idle-boot rows, document lifecycle, frame identity, focus indicators of real controls in six palette blocks",
  "test:updater": "update feed order (Banneh/dj-hq, then Banneh/playlist-app; `DJHQ_UPDATE_FEED` alone), stand-in electron-updater",
  dist: "build, then local installers with electron-builder into `release/`",
  screens: "README screenshots from the synthetic home (`scripts/sample-home.js`)",
  "screens:sync-e2e": "sync UI screenshots from two real engines (the test:sync-e2e world) → `sync-e2e-screens/` (git-ignored)",
  "screens:ux": "every state of the UI on synthetic data in a sandbox with no network → a run folder under `--out` (outside the repo); runbook: `docs/runbooks/headless-testing.md`",
  "docs:gen": "regenerates `docs/generated/` (this script)",
  "docs:check": "`scripts/check-docs.js` (paths, symbols, scripts, links in the docs) + `gen-docs.js --check` + `scripts/check-lockfile.js` (each lockfile entry's version matches its tarball)",
};

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const list = (rel, re) => fs.readdirSync(path.join(ROOT, rel)).filter((f) => re.test(f)).sort();
const header = (title, from) =>
  `# ${title}\n\nGenerated by \`scripts/gen-docs.js\` from ${from}. Do not edit: run \`npm run docs:gen\`.\n\n`;
const cell = (s) => String(s).replace(/\|/g, "\\|");
const uniq = (a) => [...new Set(a)];

// ---------------- routes ----------------

function routes() {
  const src = read("src/server.ts");
  const lines = src.split("\n");
  const aliases = new Set();
  for (const l of lines) {
    const m = /^import \* as (\w+) from "\.\/\w+";/.exec(l);
    if (m) aliases.add(m[1]);
  }
  for (const l of lines) {   // named imports from local modules: `import { cueFixRoute } from "./cuefix"`
    const m = /^import \{([^}]+)\} from "\.\/\w+";/.exec(l);
    if (m) for (const n of m[1].split(",")) aliases.add("fn:" + n.trim());
  }
  const IGNORE = new Set(["tagIdle", "appError", "allowedDirs", "typedPath"]);
  const callsIn = (text) => {
    const out = [];
    const re = /\b([a-z]\w*)\.([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = re.exec(text))) if (aliases.has(m[1]) && !IGNORE.has(m[2])) out.push(`${m[1]}.${m[2]}`);
    const re2 = /\b([a-z]\w*)\s*\(/g;
    while ((m = re2.exec(text))) if (aliases.has("fn:" + m[1])) out.push(m[1]);
    return uniq(out).slice(0, 3);
  };
  const wrappersIn = (text) => {
    const out = [];
    const re = /\b(route|idle|direct|syncRoute)\(/g;
    let m;
    while ((m = re.exec(text))) out.push(m[1]);
    return uniq(out).join(" / ") || "inline";
  };
  const regexPath = (re) => {
    let n = 0;
    return re.replace(/^\^/, "").replace(/\$$/, "")
      .replace(/\(([^()]*)\)/g, (_, g) => g.includes("|") ? g.replace(/\\/g, "") : `<p${++n}>`)
      .replace(/\\\//g, "/").replace(/\\\./g, ".");
  };

  const getStart = lines.findIndex((l) => l.includes('req.method === "GET"'));
  const postStart = lines.findIndex((l, i) => i > getStart && l.includes("const chunks"));
  const scStart = lines.findIndex((l) => /function scRoute\(/.test(l));
  if (getStart < 0 || postStart < 0 || scStart < 0) throw new Error("gen-docs: src/server.ts layout not recognised (GET block, POST body, scRoute)");

  const get = [];
  for (let i = getStart; i < postStart; i++) {
    const l = lines[i];
    let m;
    const reEq = /req\.url === "(\/[^"]*)"/g;
    const found = [];
    while ((m = reEq.exec(l))) found.push(m[1]);
    const reSw = /startsWith\("(\/[^"]*)"\)/g;
    while ((m = reSw.exec(l))) found.push(m[1].endsWith("?") ? m[1] + "…" : m[1] + "?…");
    const reRx = /\/\^(\\\/[^/]*(?:\\\/[^/]*)*)\/\.exec\(req\.url/.exec(l);
    if (reRx) found.push(regexPath("^" + reRx[1]));
    if (!found.length) continue;
    let text = l;
    for (let j = i + 1; j < Math.min(i + 6, postStart) && !/req\.url/.test(lines[j]); j++) text += "\n" + lines[j];
    const calls = callsIn(text);
    for (const p of found) if (!get.some((g) => g.path === p)) get.push({ path: p, calls });
  }

  const post = [];
  const caseRe = /case "(\/api\/[^"]+)":/g;
  const starts = [];
  for (let i = postStart; i < lines.length; i++) {
    if (/^\s*(case "|default:)/.test(lines[i])) starts.push(i);
  }
  for (let k = 0; k < starts.length; k++) {
    const i = starts[k];
    const paths = [];
    let m;
    caseRe.lastIndex = 0;
    while ((m = caseRe.exec(lines[i]))) paths.push(m[1]);
    if (!paths.length) continue;
    const end = k + 1 < starts.length ? starts[k + 1] : Math.min(i + 20, lines.length);
    const text = lines.slice(i, end).join("\n").replace(/case "[^"]+":/g, "");
    for (const p of paths) post.push({ path: p, wrap: wrappersIn(text), calls: callsIn(text) });
  }
  for (let i = postStart; i < lines.length; i++) {
    const l = lines[i];
    const m = /^\s*if \(req\.url === "(\/api\/[^"]+)"\)/.exec(l);
    if (m && !post.some((p) => p.path === m[1])) post.push({ path: m[1], wrap: "inline (not queued)", calls: [] });
    const s = /startsWith\("(\/api\/[^"]+\/)"\)\) return void (\w+)\(/.exec(l);
    if (s && s[2] !== "syncRoute") post.push({ path: s[1] + "<action>", wrap: s[2], calls: [] });
    const rx = /const \w+ = \/\^(\\\/api[^/]*(?:\\\/[^/]*)*)\/\.exec\(req\.url/.exec(l);
    if (rx) {
      let text = lines.slice(i, i + 5).join("\n");
      post.push({ path: regexPath("^" + rx[1]), wrap: wrappersIn(text), calls: callsIn(text) });
    }
  }

  // scRoute(action): POST /api/sc/<action>
  const sc = [];
  let depth = 0;
  for (let i = scStart; i < lines.length; i++) {
    const l = lines[i];
    if (i > scStart && depth <= 0) break;
    depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length;
    const re = /case "(\w+)":/g;
    let m;
    const names = [];
    while ((m = re.exec(l))) names.push(m[1]);
    if (!names.length) continue;
    let text = l;
    for (let j = i + 1; j < lines.length && j < i + 12 && !/^\s*case "/.test(lines[j]); j++) text += "\n" + lines[j];
    const calls = uniq((text.match(/\b(sc|core)\.\w+(?=\s*\()/g) || [])).filter((c) => !IGNORE.has(c.split(".")[1])).slice(0, 3);
    for (const n of names) sc.push({ path: `/api/sc/${n}`, calls });
  }

  const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  let md = header("HTTP routes", "`src/server.ts`");
  md += "Wrappers (`startServer` in `src/server.ts`): `route` = through the one request queue; `idle` = refused while an\n" +
    "every-file run goes (`core.tagIdle`), then queued; `direct` = not queued; `syncRoute` = direct, sync error body;\n" +
    "`inline` = answered in the handler itself. Every POST needs\n" +
    "`Content-Type: application/json`, every request the server's own `Host`. Errors: `{error, code?, vars?}`.\n\n";
  md += `## GET (${get.length})\n\n| Path | Calls |\n| --- | --- |\n`;
  for (const r of get.slice().sort(byPath)) md += `| \`${cell(r.path)}\` | ${r.calls.map((c) => "`" + c + "`").join(", ")} |\n`;
  md += `\n## POST (${post.length})\n\n| Path | Wrapper | Calls |\n| --- | --- | --- |\n`;
  for (const r of post.slice().sort(byPath)) md += `| \`${cell(r.path)}\` | ${r.wrap} | ${r.calls.map((c) => "`" + c + "`").join(", ")} |\n`;
  md += `\n## POST /api/sc/<action> (${sc.length}, \`scRoute\`)\n\n| Path | Calls |\n| --- | --- |\n`;
  for (const r of sc.slice().sort(byPath)) md += `| \`${cell(r.path)}\` | ${r.calls.map((c) => "`" + c + "`").join(", ")} |\n`;
  return md;
}

// ---------------- modules ----------------

function tsExports(text) {
  const out = [];
  const re = /^export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
  let m;
  while ((m = re.exec(text))) out.push(m[2]);
  const re2 = /^export\s*\{([^}]+)\}/gm;
  while ((m = re2.exec(text))) for (const n of m[1].split(",")) {
    const name = n.trim().split(/\s+as\s+/).pop();
    if (name) out.push(name);
  }
  return uniq(out).sort((a, b) => a.localeCompare(b, "en"));
}

function modules() {
  let md = header("Modules", "`src/*.ts`, `web/**/*.js` and `web/lang/`");
  md += "What each module is for: `docs/ARCHITECTURE.md` §2. This list only says what exists.\n\n";
  const ts = list("src", /\.ts$/);
  md += `## src/ (${ts.length} files)\n\n| File | Exports |\n| --- | --- |\n`;
  for (const f of ts) {
    const ex = tsExports(read(`src/${f}`));
    md += `| \`src/${f}\` | ${ex.length ? ex.map((e) => "`" + e + "`").join(", ") : "none"} |\n`;
  }
  const web = [...list("web", /\.js$/).map((f) => `web/${f}`), ...list("web/pages", /\.js$/).map((f) => `web/pages/${f}`)];
  const index = read("web/index.html");
  const loaded = (f) => index.includes(`src="${f.replace(/^web\//, "")}"`);
  md += `\n## web/ scripts (${web.length} files)\n\n| File | In \`web/index.html\` | Pages it registers |\n| --- | --- | --- |\n`;
  for (const f of web) {
    const pages = uniq((read(f).match(/\bPAGES\.([A-Za-z_$][\w$]*)\s*=/g) || []).map((s) => s.replace(/^PAGES\.|\s*=$/g, "")));
    md += `| \`${f}\` | ${loaded(f) ? "yes" : "**no**"} | ${pages.length ? pages.map((p) => "`" + p + "`").join(", ") : ""} |\n`;
  }
  const langs = list("web/lang", /^[a-z]{2}$/);
  const areas = uniq(langs.flatMap((l) => list(`web/lang/${l}`, /\.js$/))).sort();
  md += `\n## web/lang/ string areas (${areas.length})\n\n| Area | ${langs.join(" | ")} |\n| --- |${langs.map(() => " --- |").join("")}\n`;
  for (const a of areas) md += `| \`${a.replace(/\.js$/, "")}\` | ${langs.map((l) => exists(`web/lang/${l}/${a}`) ? "yes" : "**missing**").join(" | ")} |\n`;
  return md;
}

// ---------------- env ----------------

function walk(rel, re, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "fixtures") walk(p, re, out); }
    else if (re.test(e.name)) out.push(p);
  }
  return out.sort();
}

function env() {
  const collect = (files) => {
    const map = new Map();
    for (const f of files) {
      for (const v of read(f).match(/\bDJ_?HQ_[A-Z0-9_]*[A-Z0-9]\b/g) || []) {
        if (!map.has(v)) map.set(v, new Set());
        map.get(v).add(f);
      }
    }
    return map;
  };
  const app = collect(walk("src", /\.ts$/));
  const scripts = collect(walk("scripts", /\.js$/));
  const row = (v, files) => `| \`${v}\` | ${[...files].sort().map((f) => "`" + f + "`").join(", ")} |\n`;
  let md = header("Environment variables", "`src/**/*.ts` and `scripts/**/*.js`");
  md += "Most are test and development knobs: read the code that reads one before relying on it. A packaged app\n" +
    "ignores the test knobs (they are read only when not packaged). Setting the data folder and the port for\n" +
    "headless runs: `docs/runbooks/headless-testing.md`.\n\n";
  md += `## Read by the app (${app.size})\n\n| Variable | Read in |\n| --- | --- |\n`;
  for (const v of [...app.keys()].sort()) md += row(v, app.get(v));
  const only = [...scripts.keys()].filter((v) => !app.has(v)).sort();
  md += `\n## Read by scripts only (${only.length})\n\n| Variable | Read in |\n| --- | --- |\n`;
  for (const v of only) md += row(v, scripts.get(v));
  return md;
}

// ---------------- npm scripts ----------------

function scripts(problems) {
  const pkg = JSON.parse(read("package.json"));
  const ci = read(".github/workflows/test.yml");
  const names = Object.keys(pkg.scripts || {});
  for (const n of names) if (!NOTES[n]) problems.push(`package.json script "${n}" has no note: add one to NOTES in scripts/gen-docs.js`);
  for (const n of Object.keys(NOTES)) if (!names.includes(n)) problems.push(`NOTES in scripts/gen-docs.js names "${n}", which package.json no longer has`);
  const inCi = (n) => new RegExp(`npm run ${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`, "m").test(ci);
  let md = header("npm scripts", "`package.json` and `.github/workflows/test.yml`");
  md += "Tests are offline Node scripts under `scripts/`, run after a build; never point them at real music or a real\n" +
    "rekordbox master.db. CI = run by `.github/workflows/test.yml` on macOS and Windows.\n\n";
  md += "| Script | Command | CI | What |\n| --- | --- | --- | --- |\n";
  for (const n of names) md += `| \`npm run ${n}\` | \`${cell(pkg.scripts[n])}\` | ${inCi(n) ? "yes" : ""} | ${cell(NOTES[n] || "")} |\n`;
  const direct = (ci.match(/run: node scripts\/[\w.-]+\.js[^\n]*/g) || []).map((s) => s.replace(/^run: /, ""));
  if (direct.length) md += `\nCI also runs: ${uniq(direct).map((s) => "`" + s + "`").join(", ")}.\n`;
  return md;
}

// ---------------- screens ----------------

/** the screens tool's states (scripts/screens/scenarios/ only) and the completeness scan of web/ */
function screens() {
  const plan = require("./screens/plan");
  const scanMod = require("./screens/scan");
  const groups = plan.loadGroups({}).groups;
  const txt = groups.find((g) => g.id === "txt");
  const c = scanMod.completeness(groups, { sheetKeys: new Set((txt && txt.module.sheetKeys) || []) });
  const t = c.totals;
  let md = header("Screens: states and scan", "`scripts/screens/scenarios/` and a scan of `web/` (`scripts/screens/scan.js`)");
  md += "What the screens tool captures (`npm run screens:ux`; runbook: `docs/runbooks/headless-testing.md`). One row per state;\n" +
    "the frames are the state in each variant of its layers (`scripts/screens/plan.js`).\n\n";
  const n = groups.reduce((a, g) => a + g.states.length, 0);
  md += `## States (${n} in ${groups.length} groups)\n\n| Group | State | Kind | Profile | Layers | Covers |\n| --- | --- | --- | --- | --- | --- |\n`;
  for (const g of groups) for (const s of g.states) md += `| ${g.id} | ${s.id} | ${s.kind} | ${s.profile || "typical"} | ${s.layers.join(", ")} | ${(s.covers || []).map((x) => "`" + cell(x) + "`").join(", ")} |\n`;
  const miss = groups.flatMap((g) => g.missing.map((m) => ({ g: g.id, ...m })));
  md += `\n## Missing (${miss.length})\n\n`;
  if (miss.length) { md += "| Group | Id | What | Reason |\n| --- | --- | --- | --- |\n"; for (const m of miss) md += `| ${m.g} | ${m.id} | ${cell(m.what)} | ${cell(m.reason)} |\n`; }
  else md += "None.\n";
  md += `\n## Scan of web/\n\n${t.pages} pages, ${t.openers} openers, ${t.branches} branches, ${t.wrappers} wrappers with ${t.entryPoints} entry points: ` +
    `${t.items} items; ${t.byState} named by a state, ${t.excluded} excluded, ${t.missing} missing, ${t.sheet} answered by a sheet, ${t.gaps} not named yet.\n\n`;
  md += "| Item | Kind | File | Named by |\n| --- | --- | --- | --- |\n";
  for (const r of c.rows) md += `| \`${cell(r.item)}\` | ${r.kind}${r.via ? " of `" + r.via + "`" : ""} | \`${r.file || ""}\` | ${r.how || "**not named**"} |\n`;
  md += "\nWrappers and openers with parameters and two or more callers:\n\n| Opener | Wrapper | Callers | Why |\n| --- | --- | --- | --- |\n";
  for (const o of c.wrapperCandidates) md += `| \`${o.name}\` | ${o.wrapper === undefined ? "**unmarked**" : o.wrapper ? "yes" : "no"} | ${o.callers.map((x) => "`" + x + "`").join(", ")} | ${cell(o.why || "")} |\n`;
  return md;
}

// ---------------- main ----------------

function main() {
  const problems = [];
  const files = { "routes.md": routes(), "modules.md": modules(), "env.md": env(), "scripts.md": scripts(problems), "screens.md": screens() };
  let stale = 0;
  if (!CHECK) fs.mkdirSync(OUT, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(OUT, name);
    const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null;
    if (old === text) continue;
    if (CHECK) { stale++; console.error(`docs/generated/${name} is ${old === null ? "missing" : "out of date"}`); }
    else { fs.writeFileSync(file, text); console.log(`wrote docs/generated/${name}`); }
  }
  for (const p of problems) console.error(p);
  if (stale) console.error("run: npm run docs:gen (node scripts/gen-docs.js) and commit docs/generated/");
  if (stale || problems.length) process.exit(1);
  if (CHECK) console.log("docs/generated/ is up to date");
}

main();
