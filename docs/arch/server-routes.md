# src/server.ts routes

Verified at 6e9735b, 2026-12-11.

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
| `idle(fn)` | refused while an every-file run goes (`core.tagIdle`), then queued | file operations that must not race a run (restore, delete, key writes, rekordbox writes, `/api/rblib/edit`) |
| `direct(fn)` | not queued | polls, long waits, work that queues its own steps (the link search, downloads), Track analysis' edits (one synchronous change each, on disk at once: track-analysis.md) |
| `syncRoute(fn)` | direct, sync error body (`syncErrBody`) | `/api/sync/*`: a round queues its own apply step |

Errors: `errBody` gives `{error, code?, vars?}` (plus an error's own `body` fields); `errStatus` gives the
error's own `status`, else 423 for `sync_locked`, else 500.

## Special cases

- **Every-file runs** (`/api/tag`, `/api/art`, `/api/convert`, `/api/aiff`): refused while another run
  works on the files, then `core.claimTagRun` and `route`; progress is `GET /api/tag/progress`
  (`TAG_RUN`, not queued: polled while the run holds the queue; `stopping` while a Stop waits for the current file).
  `/api/convert` takes the page's `{run}` id, so a page whose request failed tells its own run's report from an earlier
  one (`ppConvAfter` in `web/pages/prepare.js`). `/api/convert` and `/api/aiff` with `{preview: true}` claim no run.
  **`/api/tag/stop`** `{run}` (`direct`): stops the conversion going under that id before its next file (`core.stopRun`).
- **`/api/library`** `set_dir` is refused during a run (it would follow the old folder). `remove` refuses the last
  playlist (`last_library`), except the wizard's `setup: true` on a never-read one (`playlist` null): `libraries`
  is then `[]` and the active scope is the whole collection (`ALL_ID`); with other playlists left `setup` changes nothing.
- **The whole collection** (no playlist, or `select` of `_all`): `/api/tag`, `/api/convert` and `/api/aiff` work
  on the request's `files` (or one file, `only`), `/api/rename` on its `keys` (else `scope_files`); what needs a playlist answers
  `scope_playlist` (`/api/find-all` does not: it looks up the files in no playlist; `/api/export-xml` does not either: it writes every playlist). The inbox routes work: nothing is matched and a download moves to the collection's move target.
- **A delete or a bulk move** (`/api/collection/delete`, `/api/inbox-move-many`): refused while an every-file run goes, then
  `core.claimFileRun` before it is queued (a second one: `files_running`) and `route`; its count is
  `GET /api/run/progress` → `{files, find}` (`FILE_RUN`, `FIND_RUN`; not queued). `/api/collection/delete/stop`
  (`direct`: `stopFileRun`) ends a delete after the file it is on (`delete_report.stopped`).
- **Find all** (`/api/find-all`, `direct`: `core.findAll(opts, enqueue)` queues its own steps);
  `/api/find-all/stop` (`direct`).
- **`/api/scan/progress`** (`direct`): `{busy, found, probed}` of the scan running now, asked while the view
  that scans holds the queue.
- **`later: true`** on `/api/collection` (`add_root`, `subfolders`), `/api/settings` and `/api/device`: the first-run
  wizard's direct save while its folders are read. `core.saveRoots`, `saveSettings` and `saveDevice` check, change and
  save at once; the answer is `{ok, roots}` or `{ok}`, with no view and no scan. The wizard queues `{op: "rescan"}`
  behind the last folder. Every other caller takes the queued route and gets the full view.
- **`/api/rename`**: the preview is `route`, the run `idle`.
- **`/api/track/pending`**: `{op: "state"}` is `direct`, `save` is `idle`, `cancel` is `route`
  ([track-analysis](track-analysis.md)). The server also has one timer for what waits for rekordbox to close
  (`core.rbWaitRun` through the queue, 2 s after the start and every 15 s; cleared when the server closes).
- **`/api/dl-dead`** marks a link dead, then starts the link search (`linksearch.start`).
- **`/api/proposals`** (queued) answers a suggestion (`lookups.answer`): the view with `proposal_was` and,
  when nothing changed, `unchanged`. It writes `link-lookups.json` only: no history line, the page's Undo
  posts `proposal_was` back.
- A change of one track's links or suggestions while a search runs (`/api/proposals`,
  `/api/bandcamp/reject`, `/api/dl-dead`, `/api/bandcamp/find`, a Beatport page found or rejected) also updates the run's copy
  (`linksearch.refresh`), so progress does not put the old one back into the row.
- **`/api/beatport/start`** (`direct`, answers `beatport.RUN` at once), `GET /api/beatport/progress`,
  `/api/beatport/reject` (`route`, answers the view). The server asks MusicBrainz only.
- **`/api/peaks`, `/api/peaks/fine`, `/api/track/grid-detect`, `GET /api/cover`, `GET /api/file`**: only for
  paths under `core.allowedDirs` (collection roots + inbox). `/api/file` streams with Range; `.m4a` goes
  through `core.previewAs` (WAV), AIFF as `audio/wav` via `aifAsWav`.
- **`/api/reveal`** only reveals `core.rekordboxXmlPath`, `core.cuesXmlPath`, the last saved config, the copies of the
  previous data the last configuration import made (`import_report.backups`), or an existing file under a collection
  root; else 400 `reveal_not_exported`.
- **Save dialogs** (`/api/config/export`, `/api/state/raw`): headless answers `{unsupported: true}` and the
  page downloads the GET route of the same name instead. `/api/config/import/plan` takes `{pick: true}` (a
  file dialog) or `{text}` (headless).
- **`/api/refresh`**: a source with a split read (TIDAL: `core.refreshAhead()`) runs `list` through `direct`, outside the
  file queue, and only `core.refresh({id, url, listed})` is enqueued, so a slow read of TIDAL holds no file action; any other
  playlist is `route(() => core.refresh())` as before. A merge into a playlist that was removed, relinked or replaced meanwhile writes nothing.
- **`/api/library` `add` and `set_url`** of a source with a split read (TIDAL: `core.libraryAhead(data)`) are the same: `list` runs through
  `direct`, outside the file queue, and only `core.libraryOp(data, listed)` is enqueued, where the check and the saving happen (a read
  that failed or was rejected by the merge adds or changes nothing; a link `libraryAhead` refuses (a TIDAL album) is answered as the error it is; a playlist DJ HQ already has is opened without any read).
- **`/api/tidal/{status,connect,cancel,disconnect,lists}`** (all `direct`, POST; `ServerOpts.tidal`, `/api/app` has `tidal` true only
  where the desktop app built the login): `status` is `{available, state, name?, kept}` (`state`: `none`, `connecting`, `connected`,
  `expired`, `unreadable`), `connect` waits for the sign-in window and answers the status, `cancel` ends the sign-in wherever it is (the window, or TIDAL's answers after it: they are dropped and nothing is saved), `disconnect`
  removes the login, `lists` is the picker's `{collection: {url, count, known}, playlists: [{url, name, count, own, known}]}` (`known`: already
  in DJ HQ). Headless answers `{available: false}` to every one. No token, code or login answer is ever in a body.
- **`/api/sc/<action>`** goes to `scRoute` (the Discover view); add, remove, like and likes queue themselves.
  With SoundCloud turned off `status` answers `{available: false, disabled: true}`, `hide` works and every other
  action is `sc_disabled`; `/api/fetch-link` refuses a SoundCloud address and a link that needs the extension.
  `status.now` carries the playing track's `id`, its Free DL and Buy `links` and `have`, the collection's file of
  it (`core.scPlaying`; `have` is null until a sure fit: a pin, a confirmed or an undoubted playlist match (one the playlist does not ask "Check file" about), else a clear name fit in the collection, never for a track set to no file or missing by hand; no scan is started for it).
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
- **`/api/sets`** (`core.setsOp`) is `direct`: each edit of a set is one synchronous change in memory, so editing never
  waits behind a tag run. `{op: "list"}` answers `{sets, templates}`; every other op answers `{sets, templates, id?, skipped?, unchanged?, undo_ref?}`
  (not a view). The removals and `put`, `slot_add`, `slot_move` (`UNDOABLE`) answer an `undo_ref` for `POST /api/undo`,
  refused once the set was changed since (`undo_set_changed`); only the set's newest such line keeps its snapshot.
  `{op: "trans_set"}` alone raises no `rev` (the page saves a transition while it is being tuned), so an Undo keeps the
  transitions the set has then and only brings back those of pairs it has none for; the Undo of `trans_remove` is
  refused once the pair has a transition again.
  `{op: "tempo_set", id, bpm}` stores the set tempo (60 to 200, rounded to 0.5) or, with `null`, goes back to the median
  of the main tracks (`applySetOp`; a set without `bpm` reads as `null`); no Undo.
  `{op: "aim_set", id, aims: {slot id: 1..10 | null}}` stores each named slot's own target energy (rounded to a whole
  number, `null` takes it away, an unknown slot is skipped); no `undo_ref`, the page's Undo sends the earlier values.
  `{op: "plan_set", id, plan: {len, base?, phases: [{id, name, min, rel | abs}]} | null}` stores the set plan whole
  (`len` 10 to 600 minutes, a base level 1 to 10 or none, up to 20 phases, names 1 to 40 characters, minutes 1 to 600,
  a phase's band `[low, high]` either `rel` against the base level, -9 to 9, or `abs`, 1 to 10, all whole; anything
  else is `bad_request`, nothing is clamped) or takes it away; no `undo_ref`, the page's Undo sends the earlier plan. A
  phase of an earlier version (`from`, `to`) is read as the fixed band between the two, and stored plans and saved
  templates are brought to that shape before any op answers (`upgradePlans`).
  `{op: "tpl_save", name, plan}` (the same name is written over; at most 100, `set_tpl_full`) and `{op: "tpl_delete",
  name}` change the saved plans (`applyTemplateOp`), which belong to no set and keep no base level.
- **`/api/sets/library`**, **`/api/sets/energy`**, **`/api/sets/mix`** (`src/setbuilder.ts`) are `direct` reads. `/api/sets/mix` builds a guessed grid from `core.peaks`'s `guess` (as found), not its `auto` (at the whole BPM under "round the tempo", which the Keys page draws and saves); the whole BPM rides along as `grid.round` for the text only. `/api/peaks` leaves `guess` out.
  `library` is `keysList` with `bpm` (the grid set by hand, else rekordbox's), or `{lib}` for one playlist's `{files, away}` (`away`: its tracks with no file);
  `energy` measures at most one file per call (`energy.energyOf` at 22 050 Hz mono: `{e, parts: {step, e}}`, kept in
  `set-energy.json` with `v: 4`, `ENERGY_V`; a record of another version is measured again) and answers `left` (a file a run holds is measured once the run has let go, `core.readWhenFree`); `mix` is one track of a transition (`{path, round?}`: with
  `round` true or false a guessed grid is rounded or exact whatever the setting says), with `groove`
  (ms, the first 16-bar phrase heard in full, `mixpoints.grooveBar`, or null). Each path is
  checked like `trackOf` (inside a collection folder, an existing file).
- **`/api/sets/m3u`** `{id, mode}` (`enqueue`) saves a set as an M3U8 playlist file through the save dialog of
  `main.ts` `saveFile` (kind `"m3u"`; `setbuilder.setM3u`: the files of `exportOrder` in that order by absolute path,
  rekordbox imports it with File, Import, Import Playlist; nothing is read from rekordbox). `{path, n}`, `{canceled}`,
  or `{unsupported}` headless (the page offers it only where `can_pick`).
- **`/api/sets/txt`** `{id, text}` (`enqueue`) saves the text the page wrote of a set (`sbSetText`: one tab-separated
  row per track, slot, main or alternative, artist, title, BPM, key, energy, length, the saved transition, file) through
  the save dialog (kind `"txt"`, named by `setbuilder.setFileName`). `{path}`, `{canceled}` or `{unsupported}` headless.
- **`/api/sets/cues`** `{a, b, out_ms, in_ms, out_comment, in_comment, enter_ms?, enter_comment?, out_loop_ms?,
  in_loop_ms?}` (`idle`) puts a memory cue at A's out point and B's in point (`core.setMemoryCues`), with `enter_ms`
  one more on A where B comes in, and with `out_loop_ms` / `in_loop_ms` the out or in cue as a loop memory cue ending
  there (an end not after its start is `bad_request`): added to the file's cues and written into rekordbox as
  `rbWriteCues` does (one Undo per file), or kept as DJ HQ's draft of a file rekordbox does not have; a memory cue
  within 50 ms already there is kept. `{written, drafts, had, undo, failed?, off?}`: `written` counts cues, `drafts` and
  `had` files; `off` when a draft was kept because the connection is off.
- **`/api/sets/export`** `{id, mode}` (`idle`) makes a rekordbox playlist of a set (`setbuilder.exportSet`; rekordbox
  closed): `mode` `"alts"` (each main track with its alternatives under it), `"end"` (all main tracks, then the
  alternatives slot by slot), else the main tracks only (`exportOrder`). `{name, added, missing, repeated, empty,
  undo}`, not a view. With the connection off it is refused (`rb_off`), as every write to rekordbox is
  ([rekordbox.md](rekordbox.md)).
- **`/api/prefs`** is not queued: it must not wait behind a long run.
- **`/api/menu/keys`** `{taken}` is not queued and not a SoundCloud route (no SoundCloud switch applies): the app menu stops
  registering the accelerators of these keys (`ServerOpts.menuKeys`, `src/main.ts` `freeMenuKeys`, `src/shortcuts.ts`
  `menuRolesFreed`, `freeMenuItems`: on Windows and Linux the accelerator is not registered, on macOS the item keeps
  its role with an empty accelerator, so it still acts on the focused view); headless answers `{unsupported: true}`. A SoundCloud gate on `/api/sc/*` must leave it out.
- **`/api/notices`** (`GET` the list, `POST` `notices.op`) is `direct`: the list never waits behind a run.
- **Extension routes** `/api/addon/<id>/<name>` → `addons.route`, direct; unknown names answer
  `{unsupported: true}`. `GET /addons/<id>/ui.js|ui.css` serves the extension's page side from memory
  (`no-store`).
- **`GET /api/libraries`**: the Playlists screen's numbers (`core.librariesInfo`), not a view; it waits its turn
  in the request queue, errors answer `errBody` with 500.
- **`GET /api/app`**: version, platform, arch, packaged, the capabilities (`sc`, `updater`,
  `dev_mode`) and the extension and access-key-card state.

## Adding a route

A function in `src/core.ts` (or the module that owns the work) returning `buildView()` / `answerWith(ref)`;
a `case` in `startServer` with the right wrapper; new error codes in `web/lang/en/err.js` and
`web/lang/pl/err.js`; the README HTTP API table if it is user-visible; then `npm run docs:gen`.
