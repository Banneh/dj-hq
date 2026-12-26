# DJ HQ architecture map

Verified at 6e9735b, 2026-12-11.

Where the code is and how it fits together (rules: `AGENTS.md`). Code is named by path and symbol, never
by line number: search by name. Details per area are one level down in `docs/arch/`; plain lists (routes,
exports, env vars, npm scripts) are generated into `docs/generated/`.

**Contents:** [1 Process model](#1-process-model) · [2 Module map](#2-module-map) · [3 Data and storage](#3-data-and-storage) ·
[4 Main flows](#4-main-flows) · [5 Host API](#5-host-api-for-extensions) · [6 Where to look for X](#6-where-to-look-for-x) · [7 Deeper maps](#7-deeper-maps)

## 1 Process model

DJ HQ is a local web app inside Electron. The UI is plain JS served over HTTP by a server in the main
process. There is **no preload script and no `ipcMain`**: the page talks to the main process only through
`fetch('/api/...')`. The one main → page call is `executeJavaScript("dcKey(...)")` for keys pressed inside
the Discover view.

```mermaid
flowchart LR
  subgraph Electron main process
    M[src/main.ts<br/>window, menu, dialogs,<br/>Discover WebContentsView,<br/>extension host, updater]
    S[src/server.ts<br/>HTTP 127.0.0.1:port<br/>request queue]
    C[src/core.ts<br/>STATE + all actions]
    X[rekordbox.ts · config.ts<br/>linksearch.ts · directdl.ts · sync*.ts]
    DB[(djhq.db<br/>store.ts)]
  end
  W[BrowserWindow<br/>web/index.html + app.js + pages]
  SC[WebContentsView<br/>soundcloud.com]
  RB[(rekordbox master.db<br/>SQLCipher)]
  FS[(music folders,<br/>Downloads, cloud drive)]
  W -- "fetch /api/* (JSON)" --> S
  S --> C & X
  C --> DB
  X --> RB
  C --> FS
  M -- "startServer(opts)" --> S
  M -- "scEval / ScView" --> SC
```

| Piece | Where | What it does |
| --- | --- | --- |
| Electron entry | `src/main.ts` | data folder (`DJHQ_DATA_DIR`, else packaged `userData`, else the repo root); single-instance lock (packaged); the extension host (`addons.init`) before the server; `startServer` with the Electron-only capabilities (pickers, save dialog, reveal, trash, the Discover view, the updater); then the window on `http://127.0.0.1:<port>/`, sized for its display (`src/winsize.ts`; the minimum and the size follow it to another display). What that window asks to open goes to the browser only when it is an `http` or `https` address (`core.isWebUrl`), since it also frames another site's player. Quit: `sync.flush` in `before-quit`, `core.shutdown` in `will-quit`. |
| Discover view | `src/main.ts` `scEnsure` | a sandboxed `WebContentsView` on soundcloud.com (`SC_PARTITION` in `src/partitions.ts`), driven by injected JS (`scEval`): player bar, now playing, api-v2 calls inside the signed-in page (`core.ScTransport`), key forwarding (`SC_KEYS_JS`), the release-card reader (`SC_CARD_JS`, `scCardWatch`); the session token `scSessionToken` (`scTokens` in `src/sctoken.ts`, the cookie store and the page renewal wired in). |
| HTTP server | `src/server.ts` `startServer` | inits `core`, `syncmusic`, `watch`, `rekordbox`, `sync`; serves `web/` and the JSON API. Only its own `Host`; a POST must be `application/json` with no foreign `Origin`. Mutating calls go through one promise queue (`enqueue`). |
| Headless | `node dist/server.js` (`npm run headless`) | the same server without Electron, port `DJHQ_PORT` or 8765: pickers, reveal, save, Discover and updater answer `{unsupported: true}`; no extension is loaded. Every integration test uses it. |
| Renderer | `web/index.html` → `web/app.js` `boot` | plain JS globals, inline `onclick`. `boot`: prefs → i18n → `/api/app` → shortcuts → extension UI → `/api/state` → `render()` → pollers (sync, inbox, Discover, updates, playlist refresh). |
| Page flush | `src/pageflush.ts` `createPageFlush` | holds a window close, a quit and an update until the page has saved its pending edits (3 s at most) |
| Updater | `src/updater.ts` `createUpdater`, `src/updatefeed.ts` | electron-updater, packaged only; feed order in `checkFeeds`. `GET /api/update`, `POST /api/update/check`, `POST /api/update/install`. |

**Request wrappers** (POST handler in `startServer`): `route` = queued; `idle` = refused during an every-file
run (`core.tagIdle`), then queued; `direct` = not queued;
`syncRoute` = direct, sync error body. Errors: `{error, code?, vars?}` (`errBody`), 500 or the error's own
status, 423 for `sync_locked` (`errStatus`). Routes: [generated/routes.md](generated/routes.md),
[arch/server-routes.md](arch/server-routes.md).

**The contract:** every mutating action answers the *full view* (`core.buildView`, or `answerWith(ref)`
which adds `undo_ref` / `unchanged`), and the page does `DATA = v; render()`. Reports ride along as
`*_report` fields.

## 2 Module map

Every file and its exports: [generated/modules.md](generated/modules.md). What each is for:

| File (`src/`) | Responsibility | Entry points |
| --- | --- | --- |
| `main.ts` | Electron entry (§1) | none (Electron runs it) |
| `server.ts` | HTTP server, routes, queue, headless entry | `startServer` |
| `core.ts` | state and every action: SoundCloud, scan, matching, links, tags, convert, AIFF, history/Undo, search, inbox, keys/cues, XML | [arch/core.md](arch/core.md) |
| `sets.ts` | the Set builder's sets (Bank, slots, their own target energy, set plan, saved transitions, set tempo) and saved set plans: every edit and renames, pure | `applySetOp`, `applyTemplateOp`, `remapSets` |
| `energy.ts` | a track's energy as heard, 1 to 10 on one scale for every track, from its drops (how far a drop rises over the 16 s before it, the swing between full and quiet parts, the drops' spectral change and brightness), and each 4-second part's (fullness against the track's fullest parts, change, brightness); nothing a trim changes (pure) | `energyOf`, `ENERGY_SR` |
| `setbuilder.ts` | what the Set builder reads of the collection: the tracks it offers (key, BPM), the energy of a set's tracks (`set-energy.json`), one track of a transition (grid, cues, places to mix) | `library`, `energy`, `mix` |
| `mixpoints.ts` | a track's beat grid, loudness, the break, drop and outro places and the first full phrase (pure) | `beatsOf`, `loudness`, `phrasePoints`, `grooveBar` |
| `store.ts` | `djhq.db` (node:sqlite): row-diff save, schema, legacy import, snapshots, machine id. **All SQL lives here** | `open`, `save`, `machineId` |
| `id3.ts` | ID3v2.3/2.4 reader and writer, RIFF/AIFF chunks | `readKeyInfo`, `buildId3v23`, `carriedFrames` |
| `keys.ts` | musical key parse/format (Camelot, Open Key, musical) | `parseKey`, `formatKey`, `sameKey` |
| `rekordbox.ts` | master.db bridge: add/rename/refresh rows, the queue of what waits and its confirmation, cues, phrases, analysis read, backups, periodic copy | [arch/rekordbox.md](arch/rekordbox.md) |
| `phrases.ts` | rekordbox's phrase section (PSSI) of ANLZ `.EXT` files | `readPhrases`, `editPhrases` |
| `cuesuggest.ts` | where to suggest cues in a track, from its waveform bands, beats, drums and bass and phrases, and which phrase starts the sound contradicts (pure) | `suggest`, `applyTemplate`, `templateProblem`, `DEFAULT_TEMPLATE`, `beatLevels`, `phraseFixes` |
| `rbxml.ts` | the user's own rekordbox XML: reading, and rewriting it in place | `readXml`, `rewriteXmlFile` |
| `aiff.ts` | remap a rekordbox collection export after WAV → AIFF or folder moves | `remapExport` |
| `aifplay.ts` | an AIFF streamed as WAV for the preview player | `aifAsWav` |
| `cuefix.ts` | cue points one beat late, fixed from ANLZ beat grids | `cueFixRoute`, `planCueFix`, `readAnlz` |
| `rblibrary.ts` | the rekordbox library: the tree of folders and playlists, a playlist's tracks and the whole collection matched to collection files, an intelligent playlist's rules as readable text, My Tag (all read only); and the edits of playlists with their history and Undo | `op`, `edit`, `decodeSmart` |
| `linksearch.ts` | the background link search: which tracks are due, SoundCloud then Bandcamp, pauses per source, what is kept | `start`, `findOne`, `RUN` |
| `bandcamp.ts` | Bandcamp lookup over HTTP: a sure hit, else near misses | `find` |
| `trackid.ts` | the text track id (`TrackId`): SoundCloud ids stay JSON numbers on disk (`idOut` / `idIn`, `stateOut` / `stateIn`), `syncsLibrary` (a library that goes into sync documents and configuration files) | `idIn`, `idOut`, `stateIn`, `stateOut`, `syncsLibrary` |
| `sources/` | where a playlist comes from: `sources/types.ts` (`PlaylistSource`), `sources/index.ts` (`sourceOf`, `recogniseOther`), `sources/soundcloud.ts`, `sources/youtube.ts` (public playlists by link through `youtubei.js`, local to this computer), `sources/apple.ts` (public Apple Music playlists by link, from their web page, at most 300 tracks, local to this computer), `sources/tidal.ts` (playlists and the account's collection through TIDAL's API, read only, local to this computer) | `youtube.read`, `youtube.recognise`, `tidal.list`, `tidal.merge` |
| `tidalauth.ts` / `tidallogin.ts` | the TIDAL login: PKCE sign-in with stand-ins for everything it touches (`tidalAuth`), and its Electron side (the sign-in window, the encrypted `tidal-login.json`) | `tidalAuth`, `tidalRedirect`, `tidalWindow`, `tidalStore` |
| `scfind.ts` | SoundCloud lookup without signing in: another upload of the track that says where to get it | `hints`, `find` |
| `lookups.ts` | what the link searches found and what the user said about it (`link-lookups.json`), handed to core's rows through `core.setFoundLinks` | `links`, `proposals`, `say` |
| `beatport.ts` | Beatport pages of missing tracks from MusicBrainz (never from Beatport itself) | `start`, `find`, `reject` |
| `directdl.ts` | direct free downloads (Drive, Dropbox, audio/zip URL, SoundCloud's button) | `download`, `fileUrl` |
| `dlstop.ts` | one Stop for every download in flight, time limits | `stopAll`, `signal`, `until` |
| `notices.ts` | the notification list, this computer's own (`notices.json`): at most 200 entries, unread count and `rev` in every view; imports nothing from `core` | `init`, `add`, `list`, `summary`, `op` |
| `config.ts` | `.djhq.json` configuration export / import (plan → probe → apply) | `buildExport`, `plan`, `probe`, `apply` |
| `doccheck.ts` | validators for untrusted documents (config import, sync) | `relKeyOk`, `scrubSecrets` |
| `watch.ts` | `fs.watch` on the collection roots → `core.collDirty` | `start`, `sync`, `stop` |
| `zip.ts` | minimal zip reader (inbox zips) | `listEntries`, `extractEntry` |
| `lang.ts` | main-process strings (dialogs, menu), en/pl | `mt`, `mainLang` |
| `shortcuts.ts` | stored shortcut format v2 (`Mod` = Cmd on mac, Ctrl elsewhere) | `migrateKeys`, `neutralCombo` |
| `updater.ts`, `updatefeed.ts` | auto-update; which feeds a check asks, in order (testable without Electron) | `createUpdater`, `checkFeeds` |
| `winsize.ts` | the main window's size and minimum for a display's work area, and the fit inside a smaller one (testable without Electron) | `windowSize`, `fitBounds` |
| `partitions.ts`, `uid.ts` | session partition names; uids for roots, libraries, machines | `SC_PARTITION`, `newUid` |
| `sctoken.ts` | the SoundCloud session token from the Discover view's cookies, renewed through the page: a token, no session, or unavailable with a reason (testable without Electron) | `scTokens`, `ScToken` |
| `access.ts` | access key card: key, signed and encrypted build store, verification | `store`, `verifyIndex`, `openBuild` |
| `addons.ts` | extension loader and registry, the host API, hooks (§5) | `init`, `route`, `HOST_API` |
| `sync*.ts`, `cloudroots.ts` | sync between computers through a cloud folder | [arch/sync/core.md](arch/sync/core.md) |

**Cross-module hooks** (core can't import its callers, so they register): `core.setRbTrack`,
`core.setRbHook`, `setRbRenameHook`, `setRbChangeHook`, `setRbBackHook` and `setRbView` (from
`rekordbox.init`); `core.setSyncHooks` (from
`syncmusic.init`); `core.setSaveHook`, `core.setRootGuard`, `core.setSyncView` (from `sync.init`);
`core.setLinkClaim`, `core.setAddonViews` (from the extension host); `core.setFoundLinks` (from `lookups.ts` on
import); `core.setBeatportLinks` (from `beatport.ts`, on import); `core.setScTransport`,
`core.setTrash` (from `startServer`).

**web/** (plain JS, all globals; map: [arch/web.md](arch/web.md)): `web/index.html` (layout and script
order), `web/app.js` (shell: `DATA`, `PAGES`, `NAV`, `go`, `render`, `api`, Tasks queue, Undo, updates),
`web/i18n.js`, `web/lang/en/` + `web/lang/pl/` (strings per area), `web/shortcuts.js`, `web/player.js`,
`web/sync.js`, `web/notices.js` (the Notifications panel), `web/addons.js` (extension UI, access key card), `web/pages/*.js` (one per page or dialog).

**Outside src/ and web/:** `scripts/test-*.js`, `scripts/lib/`, `scripts/fixtures/` (offline tests);
`scripts/sample-home.js` (synthetic home for screenshots); `scripts/screens/` (the screens tool: sandbox,
guards, runner, scenario files); `scripts/beforePack.js`, `scripts/afterPack.js`,
`scripts/merge-mac-yml.js` (packaging); `scripts/gen-docs.js`, `scripts/check-docs.js` (these docs);
`.github/workflows/test.yml` (CI), `.github/workflows/release.yml` (tag → release).

## 3 Data and storage

**Data folder** = `DJHQ_DATA_DIR`, else Electron `userData` (packaged; macOS
`~/Library/Application Support/DJ HQ/`), else the repo root (unpackaged and headless). Keep it on a local
disk. Its files: [arch/storage.md](arch/storage.md).

- **`djhq.db`** (`src/store.ts`): SQLite with an exclusive lock (`db_in_use` for a second process). Tables
  `meta`, `kv`, `prefs`, `libraries`, `tracks`, plus one per map in `MAPS`; other `STATE` keys whole in `kv`.
- **What is open:** `STATE.active` is a playlist's id or `"_all"`, the whole collection; with no playlist at all
  (a state like any other) the whole collection is open too (`core.collectionScope`, `view.scope`: `all` or
  `playlist`). Runs over every file then take the files to work on from the request, Likes and Downloads match
  against the collection ([arch/core.md](arch/core.md)).
- **In memory:** `core.STATE` (`AppState`): `libraries[]` (one SoundCloud playlist each, with a snapshot),
  `collection.roots[]`, per-track maps keyed by track id (`assigned`, `by_hand`, `rejected`, `overrides`,
  `na`, `dl_dead`, `sc_card` …), per-file maps keyed `"x:" + absolute path` (`found`, `no_sc`, `edits`, `sc_look`: what Find all saw, this computer only),
  `history`, `settings`, `cues`, `grids`, caches. Every change → `saveState()` → `store.save` (row diff, one
  transaction) → save hook → `sync.markDirty`. UI prefs (`getPrefs` / `setPrefs`) are separate and not queued.
- **rekordbox master.db:** SQLCipher, written only while rekordbox is closed, after a backup ([arch/rekordbox.md](arch/rekordbox.md)).
- **Synced vs local** (sync on): settings, collection labels, track and file records, playlists and the
  moves journal are shared documents; absolute paths, history, caches, the downloads folder and the
  rekordbox setup never leave the computer ([arch/sync/core.md](arch/sync/core.md)).

## 4 Main flows

```mermaid
sequenceDiagram
  participant P as web page (app.js / pages)
  participant S as server.ts
  participant Q as enqueue (one at a time)
  participant C as core.ts
  participant D as store.ts / djhq.db
  P->>S: POST /api/<action> JSON
  S->>Q: route(fn) / idle(fn)
  Q->>C: action(data)
  C->>C: logSnap(...) + change STATE / files
  C->>D: saveState() → store.save (row diff)
  D-->>C: saved → sync.markDirty
  C-->>S: answerWith(ref) = buildView() + undo_ref
  S-->>P: full view JSON
  P->>P: DATA = v; render()
```

Each flow in brief; function-level detail in [arch/core.md](arch/core.md).
- **Collection scan / view:** `core.buildView` → `scanCollection` (walks every root, `scanFolder` probes new
  or changed files with ffprobe, cached in `dur_cache`; reuses `COLL_CACHE` while `watch.ts` covers every
  root) → `matchLib` → rows and counts. `core.collectionView` builds the Collection page. Restarts on a
  `STATE_GEN` change.
- **Playlist refresh:** `refreshPlaylist` (`web/app.js`, every `refresh_min`) → `POST /api/refresh` →
  `core.refresh` → `core.fetchPlaylist` (api-v2 with a scraped `client_id`) → snapshot → `buildView`.
  A row the read no longer returns is checked (`core.lostRows`). SoundCloud answers 404 or 410 for its track: it
  vanished, and the row stays, marked `gone`, so matching and tags go on working on it (until a live row of the same
  playlist is the same recording, a new upload: that one gets the file, `core.standIns`). The track is alive and no
  longer in the playlist: it was removed, and the row goes. So does an unlisted private track (`PlTrack.priv`, or a
  secret in its link), without asking: removed and deleted can't be told apart there. Everything else keeps the row
  unmarked for a later read (a listed private track without a secret in its link too, which a 404 says nothing about):
  alive but still listed, any other error or an answer that isn't that track, and a track past the 20 asked one by
  one per read (those go first next time, `Library.gone_asked`). The refresh notes the vanished tracks and the
  playlist's changes (`src/notices.ts`).
  The page keeps each library's freshness apart (`FRESH`, `freshOf`, `freshDone`): one request per library,
  an answer after a switch to another playlist is dropped, and `plStatus` → `paintStatus` draws the status
  line, the rail's button and the narrow window's strip from it.
  Discover add/remove/like go through `/api/sc/*` with the signed-in page's token.
- **Matching:** `core.matchFiles` (pure): pins first, then each file to the track whose normalised name
  (`norm`, `sim`) and length are closest, never a `rejected` pair; close calls go to "Check file"
  (`MATCH_DOUBT`). The gone row of an old upload sits out, and the new one, which remembers it (`PlTrack.was`), is matched for it (`core.standIns`, `forMatching`). Test: `npm run test:match`.
- **Where-to-get-it links:** `core.linkCandidates` collects a track's links (purchase button, description,
  release card, SoundCloud's download button, Bandcamp); `core.trackLinks` picks one Buy and one Free,
  skipping links marked dead. Missing tracks without a good link are searched on SoundCloud and Bandcamp
  (`linksearch.start`): a sure hit becomes a link, a near miss with a link to use a suggestion (`lookups.ts`; `core.rowProposals` drops any without one). Test:
  `npm run test:lookups`. One without a Buy link also gets its Beatport page when MusicBrainz knows it
  (`beatport.start`; on the row only, `core.setBeatportLinks`). Test: `npm run test:beatport`. The release card is read off the Discover page or looked up over GraphQL
  (`core.scBuyLookup`). Test: `npm run test:links`.
- **Downloads and the Tasks queue:** `freeDownload` (`web/app.js`) → `qTask` row → `POST /api/fetch-link` →
  `core.knownLink` (a listed track's link, or one of the track playing in Discover, `core.scPlaying`) →
  `directdl.download` or the extension's `download` hook → `core.noteDownload` (keeps the track) → inbox
  reload. Stop: `/api/free-download/stop` → `dlstop.stopAll`.
- **Inbox → library:** `core.inboxView` (scan, zips, matcher, optional auto-move of exact matches) → `core.inboxMoveOne`
  (asks before it replaces the track's file, move, records follow, history, then the rekordbox hook →
  `rekordbox.queueAdd`); many at once: `core.inboxMoveMany`. In the whole collection
  nothing is matched to a playlist: every download goes to the collection's move target, and a Free DL keeps
  its track (`STATE.found`).
- **Out of the collection:** a delete (`/api/collection/delete` → `core.deleteFiles`) and a replaced file go to
  `originals/<lib>/replaced/` with a record (`notePutAway`), so Restore originals lists them until the backups are
  emptied; Undo puts them back. A delete or a move of many runs one at a time (`GET /api/run/progress`).
- **Tagging / converting:** `core.tagAll`, `core.convertAll`, `core.aiffAll`: temp file → verify → rename,
  originals kept; runs claim `TAG_RUN` so `idle` routes are refused meanwhile.
- **History / Undo:** `logSnap` → change → `answerWith(ref)`; the page's Undo → `POST /api/undo` →
  `core.historyUndo`.
- **Cloud sync:** triggers → `sync.runRound`: A read (outside the queue) → B merge + apply in one block
  inside the queue (`core.replaceState`) → C write (atomic, read back). Music folders in a cloud drive take
  leases. [arch/sync/core.md](arch/sync/core.md).
- **Config export/import:** `web/pages/config.js` → `config.buildExport`; import plan → probe → apply
  (`core.replaceState`, bumps `STATE_GEN`).
- **Shortcuts:** defaults `KB_DEF` in `web/shortcuts.js`, user keys in prefs (format 2, `Mod`); Discover
  keys travel `kbTell` → `POST /api/sc/keys` (only with SoundCloud on) → the page's `SC_KEYS_JS` → `dcKey`; the Cmd / Ctrl keys
  the user's shortcuts take travel `kbTellMenu` → `POST /api/menu/keys` → `freeMenuKeys` (`menuRolesFreed` and `freeMenuItems` in `src/shortcuts.ts`: on Windows and Linux the
  accelerator is not registered, on macOS the item keeps its role with an empty accelerator, so it still acts on the focused view),
  also with SoundCloud off; a key from the SoundCloud view counts
  only right after its native keydown there (`before-input-event` in `src/main.ts` `scEnsure`); the page's listener
  also hooks its same-site child frames (the track page's frame), and the system's undo key (`SC_UNDO`, Mod+Z,
  the key the layout calls Z: `kbUndo` in `web/shortcuts.js`) is forwarded too, for `dcUndoKey`, but only while a removal can be undone (`dcUndoTell` → `POST /api/sc/undokey` →
  `setUndoKey`); otherwise that key stays the SoundCloud page's. Test: `npm run test:shortcuts`.
- **SoundCloud switch:** `settings.sc_enabled` (nothing stored: on; shared by sync, carried by configuration
  files), read by `core.scOn`. Off, nothing goes to SoundCloud: `core.assertScOn` (`sc_disabled`) guards every
  request of the server (`httpGet`, `expandScUrl`, `scFetch`, `scGraph`, `fetchArt`), right before it leaves (after the
  client id is read, before each retry, after the transport's waits in `src/main.ts`), the link search skips
  it, `scRoute` answers only `hide` (`status`: `{available: false, disabled: true}`), and in `src/main.ts` `scEnsure`
  and the session token refuse and `watchNet` cancels the pages' own requests to its hosts (`core.isScHost`).
  A change from anywhere (Settings, sync, an import) reaches the window through `core.setScSwitchHook`: the
  Discover view is closed. A computer joining a sync folder takes the folder's value without a question
  (`syncdocs.reconcileDoc`). `directdl.save` follows at most 5 redirects itself and checks each hop
  (`core.isScHost`). Nothing is deleted, the sign-in stays. Tests: `npm run test:collection`,
  `scripts/check-sc-off.js` (the hidden app's request log, `DJHQ_NET_LOG`).
- **Updates:** `checkForUpdates` (`web/app.js`) → `POST /api/update/check` (electron-updater) →
  `POST /api/update/install`; without an updater, `checkGithub` shows a download link. Feed order:
  [runbooks/repo-move.md](runbooks/repo-move.md). Release and beta: [runbooks/](runbooks/release.md).

## 5 Host API for extensions

The app can load one signed extension module; the app's side names nothing about what it does.
- **Loading** (`addons.init`, called by `src/main.ts` before the server; never blocks, never throws):
  a host variable can switch it off; headless never loads one. An unpackaged run loads an unsigned
  development build from a folder a host variable names. A packaged app loads only with an access key: `access.store`
  verifies the build's signature against the pinned `SIGNERS` (`verifyIndex`), checks app version, host
  API and sequence (`acceptBody`) and decrypts the build (`openBuild`); checked again in the background.
- **Access key card:** `GET /api/app` `.access`; `POST /api/access/unlock`, `check`, `remove`, `restart`;
  the key's computers and deactivating another one: `POST /api/access/devices`, `/api/access/deactivate`
  (`src/addons.ts` `devices`, `deactivate`). UI `accessSettingsCard` in `web/addons.js`.
  Test: `npm run test:access`.
- **Compiled** with `vm.compileFunction` and a restricted `require` (not a sandbox). A throw from a hook,
  or an uncaught exception from its code, switches it off for the run (`crashed`).
- **Host API** (`AddonHost` in `src/addons.ts`, built in `src/main.ts`; `HOST_API` = 1.2, minor = new
  field): app version, data folder, downloads folder, link helpers, the Stop signals (`src/dlstop.ts`),
  its own settings store, a synced shared store (`src/syncaddon.ts`), `freeLinks`, `error`, `reveal`,
  `log`, and a signed POST to the access service.
- **Hooks** (`Addon`): `claim` (marks free links it can fetch, via `core.setLinkClaim`), `download`
  (`POST /api/fetch-link` for those links), `routes` (`POST /api/addon/<id>/<name>`, direct), `view`
  (`/api/state` field via `core.setAddonViews`), `busy`, `onSignOut`, `dispose`.
- **UI** (`web/addons.js`): `loadAddonUI` loads its `ui.css` and `ui.js` before the first render; it
  registers through `window.addonUI` (`settingsCard`, `pageTool`, `linkBadge`).

## 6 Where to look for X

| Task | Files / functions |
| --- | --- |
| New API endpoint | `src/core.ts` function returning `buildView()` / `answerWith(ref)`; `case` in `src/server.ts` with the right wrapper; error codes in `web/lang/{en,pl}/err.js`; README HTTP API table |
| New page | [web/AGENTS.md](../web/AGENTS.md), "Adding a page" |
| A UI string | `web/lang/{en,pl}/<area>.js` (same keys); main-process strings `src/lang.ts` |
| Error code text | `web/lang/{en,pl}/err.js` or `<area>.code.*`; `core.appError` |
| Matching wrong | `src/core.ts` `norm`, `sim`, `trackMatchNames`, `matchFiles`, `MATCH_DOUBT`, `betterFile`; `scripts/test-match.js` |
| Free DL / Buy links wrong | `src/core.ts` `extractLinks`, `classify`, `linkCandidates`, `trackLinks`, `trackFreeUrls`, `scCardSeen`, `scBuyLookup`; `src/main.ts` `SC_CARD_JS`; `web/app.js buyLookupRun`; `scripts/test-links.js` |
| Link search or suggestions wrong | `src/linksearch.ts` `start`, `scDue`, `bcDue`; `src/bandcamp.ts` `find`, `queries`, `sameTitle`; `src/scfind.ts` `find`; `src/lookups.ts`; `web/app.js` `bandcampRun`, `bcRows`; `scripts/test-lookups.js` |
| Download fails | `src/directdl.ts`, `core.knownLink`, `web/app.js freeDownload` |
| Tasks panel | `web/app.js` `qTask`, `qRender`, `qPaint`, `qPanelHtml`, `qRetry`, `qRetryAll` |
| Tags written wrong | `src/core.ts` `writeTags`, `mergedTag`; `src/id3.ts` |
| Convert / AIFF | `src/core.ts` `convertAll`, `wavToAiff`, `aiffAll`; `src/aiff.ts` (export remap) |
| rekordbox database | `src/rekordbox.ts` `addPaths`, `renamePaths`, `refreshRows`, `writeCues`, `writePhrases`, `assertWritable`, `backupMaster` |
| rekordbox XML | `core.exportRekordboxXml`, `src/rbxml.ts`, `src/cuefix.ts` |
| rekordbox playlists, My Tag (read) | `src/rekordbox.ts` `readLibrary`, `readPlaylist`, `readCollection`; `src/rblibrary.ts` `op`, `decodeSmart`; `web/pages/rblib.js` |
| rekordbox playlists (edit, Undo) | `src/rekordbox.ts` `editPlaylists`, `planEdit`, `undoPlaylists`; `src/rblibrary.ts` `edit`; `web/pages/rblib.js` (`rblEdit`), `web/pages/rbldrag.js`; [arch/rekordbox.md](arch/rekordbox.md) (Playlist edits), [arch/web.md](arch/web.md) |
| Set builder (sets, hints, export) | `src/sets.ts` `applySetOp`; `src/core.ts` `setsOp`, `undoSet`; `src/setbuilder.ts` `library`, `energy`, `mix`, `exportSet`, `exportOrder`; `src/energy.ts`; `src/mixpoints.ts`; `web/pages/setbuilder.js`, `web/pages/setbank.js`, `web/pages/setmath.js`, `web/pages/setdeck.js`, `web/pages/setdeck-worklet.js` (the decks' sound); `scripts/test-sets.js`, `scripts/test-set-sound.js`; [arch/web.md](arch/web.md) |
| Keys / cues / grid / phrases | [arch/track-analysis.md](arch/track-analysis.md) |
| Discover / SoundCloud view | `src/main.ts` `scEnsure`, `scGo`; `src/server.ts` `scRoute`; `web/pages/discover.js` |
| Shown as signed out, or the session unknown | `src/sctoken.ts` `scTokens`; `src/core.ts` `scSession`, `scTokenUse`; `web/pages/discover.js` `scCheckSession`; `scripts/test-links.js` |
| TIDAL playlists, the TIDAL login | `src/sources/tidal.ts` `list`, `merge`; `src/tidalauth.ts` `tidalAuth`; `src/tidallogin.ts`; `src/core.ts` `refreshAhead`, `refresh`; `src/server.ts` `/api/tidal/*`; `web/tidal.js`; `scripts/test-tidal.js`, `scripts/test-tidal-login.js` |
| YouTube playlists, another source | `src/sources/youtube.ts` `recognise`, `read`; `src/sources/index.ts`; `src/core.ts` `libraryOp`, `fetchOther`; `src/trackid.ts`; `web/pages/welcome.js` `uiAddLibrary`; `scripts/test-sources.js`, `scripts/probe-youtube.js` |
| SoundCloud API | `src/core.ts` `readPlaylist`, `withClientId`, `scApi`, `scMe`, `scSetInPlaylist` |
| Inbox / auto-move | `src/core.ts` `inboxView`, `inboxMoveOne`, `inboxMoveMany`, `inboxMatcher`, `inboxExact`; `web/pages/inbox.js` |
| Collection page (list, filter, delete, Find all) | `src/core.ts` `collectionView`, `deleteFiles`, `findAll`; `web/pages/extras.js`, `web/pages/filekit.js` |
| Notifications | `src/notices.ts` `add`, `op`; `GET` / `POST /api/notices`; panel `web/notices.js` `ntToggle`, `noticeAct`; `scripts/test-notices.js` |
| A track gone from SoundCloud | `src/core.ts` `lostRows`, `goneDoubles`, `withFormer`, `standIns`, `freePins`, `noteRead`, `goneForget`, `undoForget`; `src/doccheck.ts` `checkPlaylist`; `web/pages/playlist.js` `trackRow`, `forgetGone`; `scripts/test-notices.js` |
| Duplicates | `src/core.ts` `fingerprintFile`, `dupGroups` |
| Undo / history | `src/core.ts` `logSnap`, `answerWith`, `historyUndo`, `undoOne`; kinds in `web/lang/{en,pl}/common.js` |
| Settings | `src/core.ts` `getSettings`, `setSettings`; `web/pages/settings.js` |
| Turning SoundCloud off | `src/core.ts` `scOn`, `assertScOn`, `isScHost`; `src/server.ts` `scRoute`; `src/main.ts` `watchNet`, `scDrop` |
| No playlist, the whole collection | `src/core.ts` `collectionScope`, `requireLib`, `workLib`, `namedFiles`, `collectionHave`, `rowFiles` |
| Keyboard shortcuts | `web/shortcuts.js` `KB_DEF`; `src/shortcuts.ts` |
| Player | `web/player.js`; `GET /api/file` in `src/server.ts`, `src/aifplay.ts` |
| Config import/export | `src/config.ts`, `src/doccheck.ts`, `web/pages/config.js` |
| Cloud sync | [arch/sync/core.md](arch/sync/core.md), `src/sync.ts`, `web/sync.js` |
| Database / schema | `src/store.ts` (a new migration = a `vN` function + `SCHEMA_VERSION`) |
| Auto-update | `src/updater.ts`, `src/updatefeed.ts`, `web/app.js checkForUpdates`, `scripts/merge-mac-yml.js`, `.github/workflows/release.yml` |
| Extension host | §5: `src/addons.ts`, `src/access.ts`, `web/addons.js` |
| Screenshots | `scripts/screenshots.js`, `scripts/sample-home.js`, `scripts/screens-sync-e2e.js`; every UI state: `scripts/screens/run.js` ([runbook](runbooks/headless-testing.md#the-screens-tool-npm-run-screensux)) |
| Tests per area | [generated/scripts.md](generated/scripts.md) |

## 7 Deeper maps

[arch/core.md](arch/core.md) (`src/core.ts` by section) · [arch/storage.md](arch/storage.md) (data folder,
`djhq.db`, caches) · [arch/server-routes.md](arch/server-routes.md) (routes by area, special cases) ·
[arch/rekordbox.md](arch/rekordbox.md) (master.db) · [arch/web.md](arch/web.md) (shell and pages) ·
[arch/track-analysis.md](arch/track-analysis.md) (keys, cues, grid, phrases) · sync:
[core](arch/sync/core.md) (documents, merge, engine, invariants), [api](arch/sync/api.md) (HTTP contract),
[music](arch/sync/music.md) (music folders in a cloud drive), [ui](arch/sync/ui.md) (the screens).
