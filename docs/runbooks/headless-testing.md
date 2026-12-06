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
useful ones: `DJHQ_FAKE_APPS` (stand-in Platinum Notes / Mixed In Key), `DJHQ_PIPE_POLL_MS`,
`DJHQ_TEST_*` (store failure injection), `DJHQ_SYNC_*` (sync timings, `DJHQ_SYNC_LOG`,
`DJHQ_SYNC_MACHINE_NAME`), `DJHQ_CLOUD_ROOTS` (stand-in cloud drives), `DJHQ_MACHINE_HW` (stand-in
hardware id), `DJHQ_SCREENS_*` (screenshot scripts). A packaged app ignores the test knobs.

## Hidden Electron runs

For screenshot scripts and UI checks an agent runs Electron without a window in the way:

- Before `app` is ready: `app.setActivationPolicy("prohibited")` and `app.dock.hide()` (macOS), so no
  dock icon or focus steal.
- Clear `DJ_HQ_DO_ALL_FEATURE_ENABLED`, `DJ_HQ_DEVELOPER_MODE` and the `DJHQ_*` host and test variables
  ([../generated/env.md](../generated/env.md)) BEFORE requiring `dist/server.js`: they are read at load time.
- Each run gets its own sandbox under `/Users/Shared` (data folder, music, downloads).
- At most ~8 such runs on the machine at once: take a slot with an `mkdir` lock (one folder per slot) and
  keep a watchdog that kills a run that hangs.
- `npm run screens` and `npm run screens:review` use the fixed `/Users/Shared/{Music,Downloads,Library}`
  (`scripts/sample-home.js`): run them one at a time.

## Shell (zsh)

Quote globs and `?` / `[]` in URLs; no `**` without `setopt`; ffmpeg inside a
`for f in …; do …; done` loop needs `-nostdin`.
