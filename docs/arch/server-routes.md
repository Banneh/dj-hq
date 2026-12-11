# src/server.ts routes

Verified at 2b572b2, 2026-12-06.

Every route with its wrapper and the function it calls is generated: [../generated/routes.md](../generated/routes.md).
This file holds what that list can't say: the wrappers, the special cases, and how to add a route.

## The server

`startServer` (`src/server.ts`) inits the modules, serves `web/` and the JSON API on `127.0.0.1`. Every
request must carry the server's own `Host` (DNS rebinding); a POST must be `application/json` (else 415)
with no foreign `Origin`. Mutating work goes through one promise queue (`enqueue`), so two actions never
interleave. Headless (`node dist/server.js`) is the same server without the Electron options; Ctrl+C or a
kill flushes the sync (at most 3 s), then closes the database.

## Wrappers (POST)

| Wrapper | Meaning | Use it for |
| --- | --- | --- |
| `route(fn)` | queued | anything that changes state or files |
| `idle(fn)` | refused while an every-file run goes (`core.tagIdle`), then queued | file operations that must not race a run (restore, delete, key writes, rekordbox writes) |
| `direct(fn)` | not queued | polls, long waits, work that queues its own steps (pipeline, Bandcamp, downloads) |
| `doAll(fn)` | direct, only with `core.DO_ALL_FEATURE` | the Do everything routes |
| `syncRoute(fn)` | direct, sync error body (`syncErrBody`) | `/api/sync/*`: a round queues its own apply step |

Errors: `errBody` gives `{error, code?, vars?}` (plus an error's own `body` fields); `errStatus` gives the
error's own `status`, else 423 for `sync_locked`, else 500.

## Special cases

- **Every-file runs** (`/api/tag`, `/api/art`, `/api/convert`, `/api/aiff`): refused while another run or
  the pipeline works on the files, then `core.claimTagRun` and `route`; progress is `GET /api/tag/progress`
  (`TAG_RUN`, not queued: polled while the run holds the queue). `/api/convert` takes the page's `{run}` id, so a page
  whose request failed tells its own run's report from an earlier one (`ppConvAfter` in `web/pages/prepare.js`).
- **`/api/library`** `set_dir` is refused during a run (it would follow the old folder).
- **`/api/rename`**: the preview is `route`, the run `idle`.
- **`/api/dl-dead`** marks a link dead, then starts the Bandcamp search (`bandcamp.start`).
- **`/api/peaks`, `/api/peaks/fine`, `/api/track/grid-detect`, `GET /api/cover`, `GET /api/file`**: only for
  paths under `core.allowedDirs` (collection roots + inbox). `/api/file` streams with Range; `.m4a` goes
  through `core.previewAs` (WAV), AIFF as `audio/wav` via `aifAsWav`.
- **`/api/reveal`** only reveals `core.rekordboxXmlPath`, `core.cuesXmlPath`, the last saved config, or an
  existing file under a collection root; else 400 `reveal_not_exported`.
- **Save dialogs** (`/api/config/export`, `/api/state/raw`): headless answers `{unsupported: true}` and the
  page downloads the GET route of the same name instead. `/api/config/import/plan` takes `{pick: true}` (a
  file dialog) or `{text}` (headless).
- **`/api/sc/<action>`** goes to `scRoute` (the Discover view); add, remove, like and likes queue themselves.
  `sc.token()` answers the token provider's three states (`src/sctoken.ts`: `token`, `none`, `unavailable` with a code).
  `status` names the session (`core.scSession`): `session: "unavailable"` with `signed_in: null` and the code in
  `session_error` when the session could not be read (the cookie store failed, a renewal brought no token in time or
  failed) or its user could not be (offline, an error); only `none` (no access or refresh token cookie at all) or a 401
  from SoundCloud is `signed_in: false`. add, remove, like and the Free DL download take the token through
  `core.scTokenUse` (`sc_sign_in_first` with no session, the provider's code otherwise); likes answers
  `{signed_in: false}` only for `none`.
  `status` reads the session and the player side by side. The session read (`sc.token()`, `core.scSession`) is one
  promise the polls share (joined while under way and less than 30 s old; `signout` forgets it before and after the
  sign-out). Without `{wait: true}` the answer comes at most 2.5 s after the request: a session not known by then is
  `unavailable` with `session_error: "sc_slow"`, and a `core.scCanWrite` not done by then gives the last `can` read for
  that user, library and link, else `null`. The track lookup (`core.scNow`) is waited for at most 1 s (`track` is
  null meanwhile, the next poll has it) and tried again 3 s after a failure.
- **`/api/prefs`** is not queued: it must not wait behind a long run.
- **Extension routes** `/api/addon/<id>/<name>` → `addons.route`, direct; unknown names answer
  `{unsupported: true}`. `GET /addons/<id>/ui.js|ui.css` serves the extension's page side from memory
  (`no-store`).
- **`GET /api/libraries`**: the Playlists screen's numbers (`core.librariesInfo`), not a view; it waits its turn
  in the request queue, errors answer `errBody` with 500.
- **`GET /api/app`**: version, platform, arch, packaged, the capabilities (`sc`, `updater`, `do_all`,
  `dev_mode`) and the extension and access-key-card state.

## Adding a route

A function in `src/core.ts` (or the module that owns the work) returning `buildView()` / `answerWith(ref)`;
a `case` in `startServer` with the right wrapper; new error codes in `web/lang/en/err.js` and
`web/lang/pl/err.js`; the README HTTP API table if it is user-visible; then `npm run docs:gen`.
