# Runbook: headless testing against real-shaped data

The HTTP server runs without Electron: `npm run headless`, or `node dist/server.js` after a build. It
has no folder picker, reveal, Discover, save dialogs or updater (those routes answer
`{unsupported: true}` / `available: false`), and it loads no extension. Every integration test uses it.
Node ≥ 22.13 (built-in `node:sqlite`).

## A copy of the data, never the live folder

- The live data folder is Electron's `userData` (macOS: `~/Library/Application Support/DJ HQ/`).
  `djhq.db` is opened with an exclusive lock while the app runs (`db_in_use`), and tests must never
  change the user's data: `cp -R` the folder to a temp copy and use the COPY.
- `DJHQ_DATA_DIR=<copy> DJHQ_PORT=8799 node dist/server.js`. Without `DJHQ_DATA_DIR` the data folder is
  the repo root (`path.resolve(__dirname, "..")`), headless and unpackaged Electron alike.
- rekordbox: `DJHQ_RB_DB=<copy of master.db>` (unpackaged only). Never the real master.db.
- Audio: synthetic only, e.g.
  `node_modules/ffmpeg-static/ffmpeg -nostdin -f lavfi -i "sine=f=440:d=30" /tmp/t/a.wav`.

## Requests

- `Host` must be `127.0.0.1:<port>` or `localhost:<port>`; a POST needs
  `Content-Type: application/json` (else 415) and no foreign `Origin`.
- From node:
  `await (await fetch("http://127.0.0.1:8799/api/collection/view", {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"})).json()`
- Errors come back as `{error, code?, vars?}` with HTTP 500 (or the error's own status; 423 for
  `sync_locked`).
- Every route, its wrapper and the function it calls: [../generated/routes.md](../generated/routes.md).

## Other knobs

Every environment variable and where it is read: [../generated/env.md](../generated/env.md). The
useful ones: `DJHQ_TEST_*` (store failure injection), `DJHQ_SYNC_*` (sync timings, `DJHQ_SYNC_LOG`,
`DJHQ_SYNC_MACHINE_NAME`), `DJHQ_CLOUD_ROOTS` (stand-in cloud drives), `DJHQ_MACHINE_HW` (stand-in
hardware id), `DJHQ_SCREENS_*` (screenshot scripts). A packaged app ignores the test knobs.

## Large synthetic collection

To see how the app does with 20,000 files or more, build a collection and measure it:

```sh
npm run build
node scripts/gen-big-collection.js --out <dir> --files 20000 [--seed 1]   # <dir> missing or empty
node scripts/measure-collection.js --music <dir>/Music [--electron]
```

The generator writes `<dir>/Music/Artist <n>/Album <m>/Artist <n> - <title>.mp3`: sine tones of 3 to 8 s,
each with its own frequency and length (no two files hold the same audio), 2% WAV, 1% FLAC, one file in
ten without tags, 50 files one folder deeper. It prints the time taken and the size (20,000 files are
about 1 GB). Delete the folder afterwards.

The generator ends by leaving `.djhq-synthetic-collection.json` in `<dir>/Music`, with the list of every
file it made. The measurement refuses any other folder, and a generated one that holds any file not on that
list (a copy merged into another folder, an old `*.tmp.*` file) and a path with any folder name that starts or
ends with a space, also when given with a trailing `/` or `/.` (DJ HQ trims the path it gets, so it could scan a
neighbouring folder): exit 2, before anything starts, because
DJ HQ's scan removes old temp-named files and must not run over a real folder. `node scripts/test-measure-guard.js` (after `npm run build`) checks that.

The measurement makes its own temp data folder and temp `HOME` (so no real Downloads folder or rekordbox
is read), gives it one playlist of up to 500 tracks named as some of the files, and removes it at the end.
Nothing can be reached but the run's own server (`scripts/screens/egress.js`). What the numbers mean:

- **add_root, the first scan:** adding the folder, which reads every file once (length, format, tags).
- **/api/state, cold / warm:** the first and second answer of a new server process on that data, as at
  the next start of the app; the size is the answer's.
- **/api/collection/view, first / again:** what the Collection page reads. Memory is the server
  process's resident memory.
- With `--electron`, a hidden muted window (1280×800): **first visit** (read and draw), **draw** (from
  `go('collection')` to the end of the page's `after()`, layout included, with the list already read),
  the rows and elements then in the page, **redraw** after a search and after clearing it, **blank gaps**
  (scroll positions where the rows in the page don't cover the list in view; must be `none`), files still
  being compared for duplicates, and the window process's memory.

Timings depend on the machine and on what else it does: compare two versions on the same one.

## Hidden Electron runs

For screenshot scripts and UI checks an agent runs Electron without a window in the way:

- Before `app` is ready: `app.setActivationPolicy("prohibited")` and `app.dock.hide()` (macOS), so no
  dock icon or focus steal.
- Clear `DJ_HQ_DEVELOPER_MODE` and the `DJHQ_*` host and test variables
  ([../generated/env.md](../generated/env.md)) BEFORE requiring `dist/server.js`: they are read at load time.
- Each run gets its own sandbox under `/Users/Shared` (data folder, music, downloads).
- At most ~8 such runs on the machine at once: take a slot with an `mkdir` lock (one folder per slot) and
  keep a watchdog that kills a run that hangs.
- `npm run screens` uses the fixed `/Users/Shared/{Music,Downloads,Library}` (`scripts/sample-home.js`):
  one run at a time.

## The screens tool (`npm run screens:ux`)

Every state of the UI as pictures, on synthetic data, in a sandbox that can reach neither the network
nor your data: `scripts/screens/run.js`. `npm run screens` (the README pictures) stays as it is.

```sh
npm run screens:ux -- --list                        # the planned frames; opens no window
npm run screens:ux -- --doctor                      # sandbox paths, guards, preflight
npm run screens:ux -- --layer core --out ../../.screens    # a run folder under --out
npm run screens:ux -- --verify <run folder>          # checks a run; writes nothing
```

**What to capture.** After a change, capture only the states it affects, layers `core` and `min` (add
`stress` and `stress-min` when long data is involved), and compare them with the baseline:
`npm run screens:ux -- --state <ids> --layer core,min --windows 2 --out <folder>`, then
`--compare <baseline run> --against <that run>`. The full matrix runs only once before a release, and
that run becomes the new baseline. A review gets the list of changed frames, never the whole run: the
comparison writes it as `compare/<baseline run id>/changed-frames.txt` of the newer run (one line a
state: changed, new, gone or volatile, with its group and number of frames). Never add a file of your
own to a run folder: `--verify` rejects any entry outside its public part (row V7); a list made by hand
goes beside the run folder.

`--out` (or `DJHQ_SCREENS_OUT`) is the parent of a new run folder. Its canonical path must be outside
this repo and, inside another git work tree, ignored there; otherwise exit 3 (branch cleanup removes
worktrees with everything in them). Selection: `--state`, `--group`, `--layer`, `--lang`, `--mode`,
`--profile`, `--window`, `--kind` (commas for lists). `--resume <run folder>` continues exactly that
run (refused when the commit, the diff, the platform or the scale differ). Exit codes: 0 done; 1 a
state or a check failed, the traffic verdict counted an unexpected entry, `--verify` found a
difference; 2 wrong usage; 3 a guard refused. `--fixture <name>` (test only) runs
`scripts/screens/fixtures/<name>.js` instead of the scenario files.

### How a run works

The runner builds each data profile (`scripts/screens/profiles.js`: `typical`, `stress`, `empty`,
`broken`, each with one fixed instant for every date and file time) into one sandbox and starts one
hidden Electron worker per profile (`scripts/screens/worker.js`): the guards, the preflight, the
app's own server of `dist/server.js` on the profile, then up to four hidden windows, each with its own
session, no Dock icon and no focus. Workers run with `TZ=UTC`, and their Node clock starts at the
profile's instant. A frame is one state in one variant of one layer (`scripts/screens/plan.js`
`LAYERS`); the language, mode and palette come from the window's answer to `GET /api/prefs`. The
sizes follow the app window (`src/winsize.ts`): `core` 1440x900, `min`, `stress-min` and `sheets` its
minimum 1440x800, `large` 1680x1050 and 1920x1080. `zoom` (1024x640) is below the minimum, what a small
display or page zoom gives: a state for the 64 px rail or a narrow layout belongs there.

Every frame starts in a new document, so its page clock does not depend on earlier states. After each
load the worker captures one pixel: a hidden window's later documents otherwise get animation frames at
one per second (each `idle()` would wait 2 s). On macOS the workers hide scrollbars (overlay scrollbars
show for a moment after a scroll, on real time). `idle()` waits up to 10 s for the page and up to 60 s
when only requests to the run's own server are pending. Each manifest entry carries `timing` (ms per
phase) and `waits` (ms of `idle()` per busy reason), so a slow run shows where its time goes.

### The guards (all fail closed)

An attempt is refused and recorded, never allowed and noticed later. Each guard is one module and is
installed before any `dist/` module loads.

- **Sandbox** (`scripts/screens/sandbox.js`): a slot taken with an exclusive `mkdir` under
  `/Users/Shared/djhq-screens/<n>` on a Mac (the system temp folder elsewhere), with a marker file;
  only a folder with the marker is ever removed, and a slot folder without it stops the run. `HOME`,
  `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, the temp folder (`TMPDIR`, `TMP`, `TEMP`) and the
  `XDG_*_HOME` variables point into it, so nothing of a run outlives it; `DJHQ_RB_DB`
  at a path where no file is ever made, `DJHQ_DATA_DIR` at the profile's data folder,
  `DJHQ_MACHINE_HW` and `DJHQ_SYNC_MACHINE_NAME` at fixed values; every other `DJHQ_*` / `DJ_HQ_*`
  variable is cleared; a worker's `os.hostname()` answers a fixed name (`sandbox.js` `fixHostname`;
  the app notes the host name, and a real one may change during a run); Electron's `userData` and
  `sessionData` are set with `app.setPath`. A slot left by a run that died is emptied before it is
  taken again. The
  canonical `masterDbPath()`, home, data folder, `userData` and `sessionData` must lie inside: exit 3.
- **Egress, Node side** (`scripts/screens/egress.js`): every outbound connection, datagram and name
  look-up (`fetch`, `http`, `https`, `http2`, `net`, `tls`, `dgram`, `dns`) is refused as
  `server-egress` unless it goes to `127.0.0.1:<the run server's port>`. A child process runs only
  from the allowlist (the bundled ffmpeg and ffprobe; `xattr` on macOS); the app's process probes
  (`pgrep`, `tasklist`) answer as a missing binary and count as a fixture; anything else is
  `spawn-denied`.
- **Egress, Chromium side** (`scripts/screens/chromium.js`): a request hook on every session (the
  `session-created` event catches each partition) cancels what is neither that endpoint nor an
  external fixture (`network`); a process-wide proxy (`proxy-server` with `<-loopback>`) sends
  everything that slipped through to a sink that refuses it; the host resolver answers "not found"
  for every name but `127.0.0.1`; non-proxied UDP is off. New windows, navigation away and
  `shell.openExternal` are refused as `window-open`.
- **Route filter** (`scripts/screens/filter.js`, `scripts/screens/routes.js`): every request of a
  capture window is answered by `protocol.handle` on its session, set before the document's
  navigation. `routes.js` classifies every route of [routes.md](../generated/routes.md) as `pass`
  (served by the run's server: reads or writes inside the sandbox only) or `fake` (answered only by a
  declared handler; with none it is refused as `unrouted`), and holds the routine fixtures (what a
  document does by itself: the update check, the start-up refresh answered as `/api/rescan`, the
  look-ups after it, the rekordbox status of a computer without rekordbox) and the external fixtures
  (the two release URLs of `web/app.js` `RELEASES_APIS`, answered inside the filter). The filter's
  edge also translates paths (see "What the page sees" below); the translation decides nothing, and
  every guard and route class sees the real sandbox paths.
- **Database** (`scripts/screens/dbguard.js`): `node:sqlite` and the rekordbox driver open a database
  only when its canonical path is the run's own `djhq.db`; any other open is refused before the
  driver runs (`db-open`).
- **Preflight** (`scripts/screens/preflight.js`), in every process the tool starts: Node probes to
  `example.invalid`, `192.0.2.1:443` and a look-up; then `ses.fetch` from the default session and from
  a fresh partition named as the app's (`src/partitions.ts` `SC_PARTITION`) against a decoy listener.
  One that gets through, or a decoy that accepts a connection, is exit 3.

Every request and attempt lands in one class: `pass`, `fixture`, `probe` (registered before it was
made; it must be refused) or unexpected (fatal). Every invocation ends with
`traffic: pass <n>, fixtures <n>, probes <n> refused, unexpected <n>`. The tests read observers the
guards do not patch: an `async_hooks` handle counter, a decoy listener, the sink's log and Chromium's
net log (`npm run test:screens`, `npm run test:screens-ui`).

### The visible app (`--app`)

`npm run screens:ux -- --app` builds a fresh `typical` sandbox and starts
`electron scripts/screens/app-launcher.js` as a child, for the native elements (menus, dialogs, the
sign-in window) pictured by hand. Before the app's entry point loads, the child prints six numbered
events: `sandbox` (refuses a packaged app; the sandbox guard plus `app.setPath` for home, documents,
downloads, desktop and music; a new, empty session folder), `guards`, `paths` (every path inside),
`partition` (the app's SoundCloud partition: storage inside the session folder, no cookie; the
Chromium probes), `filter` (the routine and external fixtures on the app window's session; every
other request to the app's server passes, so the native pickers work; the port is passed as
`DJHQ_PORT`) and `entry` (`dist/main.js` with `DJHQ_ADDONS=off`). A failure before `entry` exits 3
and the app never loads; on quit it prints the verdict and the sandbox is removed. `--quit-after <s>`
quits after that many seconds. `--online` opens the network for the SoundCloud partition alone (a
direct proxy on that session; every host it contacted is listed on quit); the default session and the
whole Node side stay offline. Agents never pass `--online` with the real entry point. Checks use a stub
entry (`--entry scripts/screens/fixtures/app-stub.js --marker <file>`), which repeats the start order
of `src/main.ts` and opens no window; `--app-break` (test only) breaks one sandbox path on purpose.

### Scenario contract (version 1)

**Trust.** A scenario file is code the runner runs with its own rights. The checks below bound what
the runner writes and serves on the file's behalf (frames, manifests, metadata, served files); they
do not stop the file's own code from reading or writing anywhere, and nothing can. Run only a file
you would run as a script. The guards are in place before the file loads.

A scenario file is a CommonJS module; this repo's groups are `scripts/screens/scenarios/<group>.js`
(helpers in `scripts/screens/scenario-lib.js`, which an outside file does not need).

```js
module.exports = {
  contract: 1,
  group: { id: "pls", title: "Playlist pages" },     // an extra file adds out, inputs, provenance
  boots: { default: {}, other: { routes: {}, hold: [], settle: 15000 } },
  routes: { "POST /api/find": (req) => ({ json: {} }) },   // every state of the group
  prelude: "fixtures/pls/prelude.js",                 // page code before the first page script
  states: [{ id: "MIS-01a", kind: "page", profile: "typical", layers: ["core", "min"], covers: ["page:missing"],
             boot: "default", fresh: false, routes: {}, hold: [], crop: null, volatile: null,
             async enter(win) {}, async assert(win) { return true; }, async leave(win) {} }],
  missing: [{ id: "MIS-07a", kind: "dialog", layers: ["core"], covers: ["issuePop"], what: "…", reason: "…" }],
  async setupRun(run) {}, async setupWindow(win) {}, async setupDocument(win) {},
  async teardownWindow(win) {}, async teardownRun(run) {},
};
```

- `kind`: `page`, `dialog`, `menu`, `popover`, `toast`, `part` (a `part` gives `crop`, a selector).
  `assert` returns `true` only when what makes the state this state is on screen; anything else is
  the reason it failed, and no picture is written.
- `run`: `{ sandbox, commit, profile, log(text) }`. `win`: `lang`, `mode`, `palette`, `profile`,
  `window`, `titlebar`, `layer`; `js(code)` (a string is the body of an async function: use
  `return`), `waitFor(selectorOrExpression)`, `idle()`, `tick(ms)`, `press(key)` (key down, the
  character it types, Enter's carriage return included, so a focused button acts on Enter, key up),
  `click(selector)`, `reload()`, `route(key, handler)`, `hold(key)`, `held(key)`, `requests()`.
- Route key: `"<METHOD> <path>"`, the method may be `*`, the path may end with `*`, and it is an
  absolute `https://` URL only for an external fixture. A handler is `(req) => response`,
  `{ file, type }` or `{ transform(req, response) }`; `req` is `{ method, path, query, body }`, a
  response `{ status, json | text | file, headers }`. Precedence: the state, its boot, the group, the
  window variant, the routine fixtures, the route table. A served file must be inside the sandbox or
  one of the group's own files (`scripts/screens/fixtures/<group>/`, or an extra file's inputs).
- **Page clock:** `Date` and `performance.now` start at the profile's instant and move only with
  `tick`; timers fire on that clock. **Idle:** no navigation, no request in flight (held ones aside),
  fonts loaded, no timer due, the DOM unchanged across two animation frames; 10 s at most.
  **Holds:** a declared `hold` keeps matching requests pending from the document's first request;
  `count()`, `waitFor(n)`, `release(response)` (the oldest), `releaseLast(response)` (the newest, so a
  later request can answer before an earlier one), `releaseAll(response)`, `fail(response)`; what is
  still held after `leave` is aborted and the document discarded.
- **Order:** sandbox, guards, preflight, sink, server, `setupRun`; per window `setupWindow`; per
  document (the first state of a window, another boot, `fresh`, a hold, `reload()`, after a discard)
  the filter with its routes and holds, then the pre-navigation hook (a main-world preload,
  `scripts/screens/page/preload.js`: the page clock, console capture, the text instrumentation of
  `web/i18n.js`, no animations, the prelude); boot wait (`idle`, the boot's `settle`, `idle`,
  `setupDocument`); per state `enter`, `idle`, `assert`, checks, capture, `leave`; then
  `teardownWindow`, `teardownRun`, also after a failure.
- The page sees a visible document (the window is hidden, the user's is not).
- **What the page sees: shown paths** (`scripts/screens/shown.js`). A profile's home lies deep in a
  sandbox slot, so the page would show `~/djhq-screens/1/typical/home/Music/…`, different in every
  slot. Instead the route filter's edge of every capture session (an extra group's included) turns
  each real sandbox path of a JSON or plain-text answer (keys and values; the server's, a handler's,
  a fixture's) into a user's path, and each such path in a request's query values and JSON or text
  body back into the real one, matched only at a path boundary (`/Users/yours/x` stays). The shown
  home is `/Users/you` on macOS, `/home/you` on Linux, `C:\Users\you` on Windows, so frames show
  `~/Music/…` on every platform and in every slot. Further pairs, each with its reason in the module:
  the profiles' stand-in for an external drive (`/Volumes/USB Drive`, `/media/you/USB Drive`, `E:`),
  the data folder (Electron's `userData` of the platform), the temp folder and rekordbox's folder.
  Binary answers and the page's own files (HTML, scripts, styles) pass as they are; a path a handler
  invents outside the sandbox passes unchanged. Handlers, `{ file }` checks, the run's server and
  `run.sandbox` keep the real sandbox paths. `win.js` is the scenario's edge to the page and does
  the same: sandbox paths in its code reach the page shown, shown paths in its result come back real
  (`win.raw`, the runner's own, is not translated). A real path a scenario puts into the view past
  that edge is the finding `sandbox-path`. A scenario still takes paths from the page's data or from
  `run.sandbox` and never asserts on how a path starts. `--app` is not translated: its native
  dialogs show the real folders. Proof: rows SP5 and SP7 in `npm run test:screens` (the module and
  the filter, with injected `darwin`, `linux` and `win32` platforms), SP1 to SP4 and SP6 in
  `npm run test:screens-ui` (fixture group `zpaths`: the page's view, a round trip to the server, a
  handler, one state captured in two slots, the visible app's stub).
- **Windows run at once.** Up to four windows of one worker run states of the same group at the same
  time against one server, in the same loaded module. Keep what one state sets up per window (a
  `WeakMap` keyed by `win`, `win.route`, `win.held`), never in a module-level variable; module-level
  values are only what `setupRun` gives (the same for every window) or caches with one value per key.
- **Attribution marks.** In the attribution render every looked-up text carries marks of no width
  (U+2060 to U+2064); an `assert` that compares text strips them (`scenario-lib.js` `stripMarks`,
  `NO_MARKS_JS` for page code; `shows()` does it already).

### An extra scenario file (`--extra`)

The trust rule above applies first: run only a file you would run as a script.

- `--extra <absolute path>` (one per invocation) captures that file's group and nothing else;
  `--group` is implied. Its canonical path must be outside this repo, and it is refused (exit 3)
  when `CI` or `GITHUB_ACTIONS` is set. `group.id` and `group.out` match `^[a-z][a-z0-9-]{1,23}$`,
  are not reserved (this repo's group ids, `txt`, `control`, `ci`, `native`, `review`, `thumbs`,
  `compare`), and its state ids start with the group id in capitals and a hyphen.
- `group.inputs` lists the files its frames depend on besides itself (absolute or relative to the
  file); `group.provenance` is a JSON value its owner fills in. The identity is the SHA-256 over the
  file, every input (path as listed and content), the provenance and the contract number; every frame
  entry carries it. A served `{ file }` must be one of the inputs (or inside the sandbox); its
  `prelude` must be one of the inputs.
- Everything goes under `<run>/<out>/`: frames, `run.json` (the group, the identity, one entry per
  invocation with its arguments and selection), `manifest.json`, `lint.json`, `coverage.json` (its own
  keys only: the keys its scripts add), `thumbs/`, `compare/` and the combined `index.html` (the root
  manifest and this subfolder's, read by their known paths; it records the root manifest's SHA-256).
  An invocation with `--extra` creates at most the run folder and the identity part of the root
  `run.json`; no root file, root index or root thumbnail changes after that, and none names the
  invocation or the file.
- One group, one subfolder: `out` naming an entry that is not this group's marked subfolder, another
  subfolder with the same group id, an `out` that differs from an entry only by letter case, or a link
  is exit 3. `--resume` continues a subfolder only with the same identity (otherwise it prints what
  changed and exits 3, writing nothing); `--recapture` captures the group anew into a staging folder
  beside the run and publishes it, under a run lock (`<run>.lock`, during which `--verify` reports the
  run busy), only when it passed; a failed recapture keeps the previous result, and an interrupted
  replacement is recovered on the next invocation. The new `run.json` notes the replaced identity.
- `--verify <run> --extra <file>` adds row V8: the subfolder's rows planned from the given file, the
  identity, and a combined index built from the current root manifest.
- `scripts/screens/fixtures/extra-sample.js` (group `xsample`) uses every part of the contract;
  `npm run test:screens-ui` runs a copy of it from outside the repo.

### Checks and coverage

- **Fatal** (the state fails, exit 1): `assert`, `console-error` (an uncaught exception, an unhandled
  rejection, `console.error`), `network`, `server-egress`, `unrouted`, `spawn-denied`, `db-open`,
  `blank` (a capture that did not paint: one colour, the window's own). **Findings** for the review,
  never fatal (`scripts/screens/checks.js`): `clip`, `ellipsis-no-title`, `offscreen` (what a user
  cannot fully see or reach because it leaves the window: a floating menu, popover or dialog past the
  edge, a fixed button cut by it; not what lies in a scrolling container's flow or a scrolling page,
  which is reached by scrolling, not what an ancestor that hides its overflow cuts to a box inside
  the window or cuts away, and not what is parked outside the window as a whole, unless it is a menu,
  popover or dialog not hidden from assistive technology), `sandbox-path` (the frame's visible text
  holds the sandbox's root, also after the page shortened its start to `~`), `dialog-overflow`, `hscroll`, `overlap`, `small-target`, `contrast`, `raw-key`, `en-fallback`,
  `window-open`; metrics per frame (track rows, primary buttons, the page head's share, the primary
  button's place in a dialog); in the `focus` layer the Tab order, the focus ring and whether a dialog
  keeps the focus. What cannot be computed reliably is listed as `uncomputed`.
- **Focus indicators.** `npm run test:screens` reads `web/app.css` (each ring against every colour it sits on, in
  the six palette and mode blocks) and every style sheet of `web/` (no focus rule draws with the bare `--accent`,
  none with the translucent `--ring` as its only sign: `scripts/screens/test-static.js` `focusAccentRules`).
  `npm run test:screens-ui` measures the real controls (fixture group `zfocus`, `scripts/screens/focus-ring.js`):
  ten areas (Settings, the shortcut editor, Track analysis, the differences dialog, a menu, a confirmation and
  four pages) in the layers `core` and `palettes`; every control the keyboard reaches takes the focus in turn
  (DevTools focus emulation, since a hidden window is never focused) and its computed outline, ring or border,
  where it is not clipped, must reach 3:1 against what it touches. State `FOC-edge` (Cue light and dark) takes
  the focus on each Settings switch that sits at the bottom edge and checks that its ring comes into view whole.
  It also runs `SYN-review-many` (Tab over 1000 differences).
- **Scope of strings** (`scripts/screens/reach.js`): every key of each language is in scope.
- **Exclusions** (`scripts/screens/exclusions.js`), each with the owner's decision: native elements
  (D7). **Missing**: the
  `missing` list of each scenario file, a defect list.
- **Static completeness** (`scripts/screens/scan.js`, in `npm run test:screens` and
  [screens.md](../generated/screens.md)): every page, opener, branch and wrapper entry point of
  `web/` is named by a state's `covers`, an exclusion, a missing entry or, for a toast with a
  `common.*` or bare `errText` text, a text sheet. `FATAL_GAPS` makes a gap fail the test.
- **Run-time coverage** (`coverage.json`): an item is covered only by a frame whose `assert` held;
  `scope` is the union of the recorded selections (`full` only for every state in `core`, both
  languages, both modes); `complete` when every planned frame was captured. Strings: `picked` (looked
  up), `matched` (its text is on screen; never coverage), `proven` (an attribution render shows it)
  and `sheet` (a text sheet shows it). The attribution render repeats the state's first planned variant
  per language with each produced text wrapped in marks of no width; a key is proven when its marked
  text is drawn inside the captured rectangle and the render's visible text and its layout equal the
  capture's; otherwise the state is listed as `attribution failed`.
- **Text sheets** (group `txt`, layer `sheets`, `scripts/screens/scenarios/txt.js`): every in-scope
  `err.*` text and the `common.*` toast
  texts, each in a toast, a note and a task row, at 1440×800, in both languages.

### Output

A run folder is `<out>/<yyyymmdd>-<hhmmss>-<version>-<short sha>/`, made by an exclusive `mkdir`.
Its **public part** is exactly `run.json`, `manifest.json`, `lint.json`, `coverage.json`,
`index.html`, `thumbs/`, `review/`, `compare/` and this repo's group folders; beside it only marked
extra subfolders and `native/` (pictures made by hand). Copy or upload a run by that list.

- A frame's file: `<group>/<layer>/<state>__<profile>__<WxH>__<palette>-<mode>__<lang>__<titlebar>.png`;
  a page longer than the window adds `__p2` … `__p6`, each taken once the scroll has settled (`idle()`)
  and a throwaway capture has had the newly shown part painted. Two planned frames with one id, or a file that
  would be overwritten, is exit 3.
- `run.json`: run id, commit, dirty, diff hash, platform, scale, contract, one entry per invocation
  (selection, start, end, exit, traffic); no path. `manifest.json`: `provenance`, every frame (its
  identity, file size and SHA-256, checks, whether `assert` held, the invocation) and `totals` per
  layer. `lint.json`: fatal checks and the traffic verdict. `coverage.json`: the scope and coverage.
- **Indexes** (`scripts/screens/index-page.js`), never one that scans: `<run>/index.html` with
  `<run>/thumbs/` is built from the root manifest alone at the end of every invocation of this repo's
  groups. It opens from disk: a thumbnail grid with filters, a state view with its variants side by
  side (pl beside en, light beside dark, the profiles and windows), keyboard navigation (arrows, Enter,
  Escape), zoom to full size, the findings drawn on the image, ok and defect marks with notes
  (exported to a file) and the run's comparisons. `electron scripts/screens/index-check.js <run>`
  opens it in a hidden window (no console error, no request off disk, one thumbnail per frame) and
  saves `review/index-grid.png` and `review/index-state.png`.
- **Comparison** (`scripts/screens/compare.js`): `--compare <baseline run>` captures the selection into
  a new run and compares; `--compare <baseline> --against <run>` captures nothing. Frames are matched
  by id inside the selected layers: same, changed (with a diff image), only in the baseline, only in
  the other; volatile frames apart. Only the baseline frames inside the newer run's recorded selections
  count, so a run of a few states against a full baseline lists no "only in the baseline" for the
  states it never captured. A pixel whose channels differ by at most 2 levels (`ROUNDING`, the
  rasteriser rounding an edge or a soft shadow) is not a change. Results go to `compare/<baseline run id>/` of the newer run (a
  slider page, `compare.json` and `changed-frames.txt`, the list for review); the baseline is never
  written. `--fail-on-change` makes any difference exit 1.
- `--verify <folder> [--expect-selection ci-windows[-<n>]]` recomputes the planned frames from the
  checked-out scenario files and the recorded selections and compares them with the manifest, the
  files, the checks, the totals, the coverage scope and the separation of the run folder.
- **CI** (`.github/workflows/test.yml`, a dispatch with `-f screens=windows`): Windows only, layer
  `core` in seven shards by group (`scripts/screens/plan.js` `CI_SHARDS`, one runner each, captured
  with `--ci-shard <n>`), each verified on the runner with `--expect-selection ci-windows-<n>` (its
  groups, layer `core`, one invocation) and uploaded as `screens-windows-<n>`; `npm run test:screens`
  checks that the shards hold every group once. macOS frames come from local runs.

## Shell (zsh)

Quote globs and `?` / `[]` in URLs; no `**` without `setopt`; ffmpeg inside a
`for f in …; do …; done` loop needs `-nostdin`.
