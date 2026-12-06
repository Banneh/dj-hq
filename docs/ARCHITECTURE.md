# DJ HQ architecture map

For AI agents and contributors: where the code is and how it fits together. Rules (git, release,
testing, conventions) are in `AGENTS.md`; the cloud sync has its own detailed maps in
`docs/cloud-sync-{core,api,music,ui}.md`.

Line numbers (`file:line`) are from `main` when this was written and drift: search by function
name (`/usr/bin/grep -n "function matchFiles" src/core.ts`). Part 1 is the overview (a few
minutes); Part 2 is the per-function reference for the big modules.

**Contents.** Part 1: [1 Process model](#1-process-model) · [2 Module map](#2-module-map) ·
[3 Data model & storage](#3-data-model--storage) · [4 Main flows](#4-main-flows) ·
[5 Addon host interface](#5-addon-host-interface-public-side) · [6 Where to look for X](#6-where-to-look-for-x) ·
[7 Tests per area](#7-tests-per-area).
Part 2: [core.ts](#r1-corets-by-section) · [store.ts](#r2-storets-djhqdb) · [server.ts routes](#r3-serverts-routes) ·
[rekordbox.ts](#r4-rekordboxts-masterdb-bridge) · [sync](#r5-sync-between-computers) · [web](#r6-web-shell-and-pages) ·
[Track analysis](#r7-track-analysis-page-keys).

---

# Part 1: overview

## 1 Process model

DJ HQ is a local web app inside Electron. The UI is plain JS served over HTTP by a server in the
main process; there is **no preload script and no `ipcMain`**: the page talks to the main process only
through `fetch('/api/...')`. The one main → page call is `win.webContents.executeJavaScript("dcKey(...)")`
for keys pressed inside the Discover view (`main.ts:225`).

```mermaid
flowchart LR
  subgraph Electron main process
    M[src/main.ts<br/>window, menu, dialogs,<br/>Discover WebContentsView,<br/>addon host, updater]
    S[src/server.ts<br/>HTTP 127.0.0.1:port<br/>request queue]
    C[src/core.ts<br/>STATE + all actions]
    X[rekordbox.ts · pipeline.ts · config.ts<br/>bandcamp.ts · directdl.ts · sync*.ts · addons.ts]
    DB[(djhq.db<br/>store.ts)]
  end
  W[BrowserWindow<br/>web/index.html + app.js + pages]
  SC[WebContentsView<br/>soundcloud.com<br/>partition persist:soundcloud]
  RB[(rekordbox master.db<br/>SQLCipher)]
  FS[(music folders,<br/>Downloads, cloud drive)]
  W -- "fetch /api/* (JSON)" --> S
  S --> C & X
  C --> DB
  X --> RB
  C --> FS
  M -- "startServer(opts)" --> S
  M -- "scEval / ScView" --> SC
  SC -- "console keys, release card" --> M
```

| Piece | Where | What it does |
| --- | --- | --- |
| Electron entry | `src/main.ts` | data dir (`main.ts:24`: `DJHQ_DATA_DIR` ‖ packaged `userData` ‖ repo root), single-instance lock (packaged only), `addons.init` *before* the server (`main.ts:776`), `startServer({...})` with Electron-only capabilities (`pickFolder`, `pickFile`, `saveFile`, `reveal`, `trash`, `axTrusted` on mac, `sc` view, `updater`), then `BrowserWindow.loadURL("http://127.0.0.1:<port>/?syslang=…")` (`main.ts:843`). Quit: `sync.flush(3000)` in `before-quit`, `core.shutdown()` in `will-quit`; addon crashes caught in `uncaughtException` via `addons.crashed`. |
| Discover view | `src/main.ts` `sc: ScView` (`main.ts:535`), `scEnsure` (`:192`) | a sandboxed `WebContentsView` on soundcloud.com (`SC_PARTITION`, `src/partitions.ts`). Driven by injected JS (`scEval`): player bar (`scPlayerJs`), now playing, captcha check, api-v2 calls inside the page (`sc.api` = `core.ScTransport`), key forwarding (`SC_KEYS_JS` → console `djhq:key:<combo>` → `dcKey()` in the window), release-card reader (`scCardWatch` → `core.scCardSeen`). |
| HTTP server | `src/server.ts` `startServer` (`server.ts:129`) | inits `core`, `syncmusic`, `watch`, `rekordbox`, `pipeline`, `sync`; serves `web/` statically and the JSON API. Only `Host: 127.0.0.1|localhost:<own port>`; POST must be `application/json` with no foreign `Origin`. Mutating calls go through one promise queue (`enqueue`). |
| Headless | `node dist/server.js` (`server.ts:660`, `npm run headless`) | same server, port `DJHQ_PORT` ‖ 8765, no Electron opts: pickers/reveal/save/Discover/updater answer `{unsupported:true}` / `available:false`; **no addon is loaded** (`addons.init` is only called by main.ts). Used by all integration tests. |
| Renderer | `web/index.html` → `i18n.js`, every `lang/en/*.js`, every `lang/pl/*.js`, `app.js`, `shortcuts.js`, `addons.js`, pages, `guide/demo/tour/news.js`, `sync.js`, `keys.js`+`cues.js`+`phrases.js`, `player.js`, then `boot()` | plain JS globals, inline `onclick`, no framework, no build step. `boot()` (`web/app.js:1366`): prefs → i18n → `/api/app` → shortcuts → `loadAddonUI()` → `/api/state` → `render()` → pollers (sync, inbox, Discover, Do everything, updates, playlist refresh). |
| Updater | `src/updater.ts` `createUpdater`, feeds in `src/updatefeed.ts` | electron-updater, packaged only (Linux only inside an AppImage). Asks GitHub `Banneh/dj-hq` first, then the old `Banneh/playlist-app` while the repo move lasts (`checkFeeds`). Exposed as `GET /api/update`, `POST /api/update/check|install`. |

**Request wrappers** in the POST handler (`server.ts:380-395`): `route(fn)` = queued; `idle(fn)` =
`core.tagIdle()` first (refused while an every-file run is going), then queued; `direct(fn)` = not
queued (polls, long waits, things that queue their own file ops); `doAll(fn)` = direct, only with
`core.DO_ALL_FEATURE`; `syncRoute` = direct, sync error body/status; `/api/sc/*` → `scRoute`;
`/api/addon/<id>/<name>` → `addons.route` (direct). Errors: `{error, code?, vars?}` (`errBody`),
status 500, or the error's own `status`, or 423 for `sync_locked` (`errStatus`).

**The contract:** every mutating action answers the *full view* (`core.buildView()`, or
`answerWith(ref)` which adds `undo_ref`/`unchanged`), and the page does `DATA = v; render()`.
Reports ride along as `*_report` fields.

## 2 Module map

### src/ (TypeScript → dist/ via `tsc`)

| File | Lines | Responsibility | Key exports | Called by |
| --- | ---: | --- | --- | --- |
| `main.ts` | 874 | Electron entry (see §1) | — | Electron |
| `server.ts` | 685 | HTTP server, routes, queue, headless entry | `startServer`, `ScView`, `Updater`, `PickKind`, `IN_USE_TEXT` | main.ts, tests (`node dist/server.js`) |
| `core.ts` | 6516 | state + every action: SoundCloud, scan, matching, links, tags, convert, AIFF, history/Undo, search, inbox, keys/cues, XML | see Part 2 §R1 | server.ts, most modules |
| `store.ts` | 756 | `djhq.db` (node:sqlite): row-diff save, schema, legacy import, snapshots, machine id. **All SQL lives here** | `open`, `save`, `getPrefs/setPrefs`, `snapshot`, `machineId/machineInfo`, `hardwareKey`, `close` | core.ts, sync.ts |
| `id3.ts` | 851 | ID3v2.3/2.4 reader/writer, RIFF/AIFF chunks | `readKeyInfo`, `buildId3v23`, `carriedFrames`, `prependTag`, `replaceTagChunk` … | core.ts (`writeTags`) |
| `keys.ts` | 56 | musical key parse/format (Camelot, Open Key, musical) | `parseKey`, `formatKey`, `sameKey` | core.ts (mirrored in `web/pages/keys.js`) |
| `rekordbox.ts` | 819 | master.db bridge (SQLCipher): add/rename paths, cues, phrases, analysis read, backups, periodic copy | `init`, `op`, `queueAdd/queueRename`, `sweep`, `analysis`, `trackInfo`, `writeCues/undoCues`, `writePhrases/undoPhrases`, `masterDbPath` | server.ts, core.ts |
| `phrases.ts` | 134 | rekordbox PSSI phrase section of ANLZ `.EXT` files | `readPhrases`, `editPhrases`, `KINDS` | rekordbox.ts |
| `rbxml.ts` | 591 | text-level merge into the user's rekordbox XML | `mergeIntoFile`, `checkXmlFile`, `parse`, `locationKey` | pipeline.ts, cuefix.ts, aiff.ts, core.ts |
| `aiff.ts` | 288 | remap a rekordbox collection export after WAV→AIFF / folder moves | `remapExport` | server.ts `/api/aiff/rekordbox` |
| `aifplay.ts` | 98 | stream an AIFF as WAV for the preview player | `aifAsWav` | server.ts `/api/file` |
| `cuefix.ts` | 197 | MIK cues one beat late → fixed from ANLZ beatgrids | `cueFixRoute`, `planCueFix`, `readAnlz`, `readGrids` | server.ts `/api/cue-fix`; rekordbox.ts (`readAnlz` for grids) |
| `pipeline.ts` | 1167 | "Do everything" job: move → tag → Platinum Notes → Mixed In Key → XML → finish; outside the queue, queues its own file ops | `init`, `detect`, `start`, `status`, `controlJob`, `accessibility`, `checkSettingsPatch` | server.ts `/api/do-all/*`, sync.ts (busy) |
| `extapps.ts` | 693 | PN / MIK detection, launch, graceful quit; macOS + Windows impls | `platformApps`, `ExtApps` | server.ts → `pipeline.init`, pipeline.ts, cuefix.ts |
| `bandcamp.ts` | 408 | Bandcamp lookup over HTTP for tracks without a good link | `start`, `findOne`, `find`, `RUN` | server.ts (`/api/bandcamp/*`, after `/api/dl-dead`) |
| `directdl.ts` | 95 | direct free downloads (Drive, Dropbox, audio/zip URL, SoundCloud download button) into the downloads folder | `download`, `fileUrl`, `save` | server.ts `/api/fetch-link`, addon host |
| `dlstop.ts` | 46 | one Stop for every download in flight + time limits | `stopAll`, `signal`, `onStop`, `until`, `fetchSignal` | directdl, addon host, server |
| `config.ts` | 908 | `.djhq.json` configuration export / import (plan → probe → apply) | `buildExport`, `exportInfo`, `plan`, `probe`, `apply` | server.ts `/api/config/*` |
| `doccheck.ts` | 122 | validators for untrusted docs (config import + sync) | `relKeyOk`, `checkPlaylist`, `scrubSecrets`, `isPrivateLink` | config.ts, syncdocs.ts |
| `watch.ts` | 58 | `fs.watch` on collection roots → `core.collDirty`/`setWatching` | `start`, `sync`, `stop` | server.ts (after collection/library/sync changes) |
| `zip.ts` | 84 | minimal zip reader (inbox zips) | `listEntries`, `extractEntry` | core.ts |
| `lang.ts` | 113 | main-process strings (dialogs, menu) en/pl | `mt`, `mainLang` | main.ts |
| `shortcuts.ts` | 52 | stored shortcut format v2 (`Mod` = Cmd on mac, Ctrl elsewhere) | `migrateKeys`, `neutralCombo`, `KEYS_FORMAT` | core.ts `migrateKeyPrefs`, syncdocs.ts |
| `updater.ts` | 61 | app auto-update (electron-updater) | `createUpdater` | main.ts |
| `updatefeed.ts` | 62 | which update feeds a check asks, in order (no Electron: testable) | `PRIMARY_FEED` (dj-hq), `LEGACY_FEED` (playlist-app; `null` ends the fallback), `feedsFor`, `checkFeeds` | updater.ts, scripts/test-updater.js |
| `partitions.ts` | 4 | session partition names | `SC_PARTITION` | main.ts |
| `uid.ts` | 16 | uids for roots/libraries, machine UUIDs | `newUid`, `isUid`, `isMachineId` | core, sync |
| `access.ts` | 576 | access key + signed/encrypted addon build store (pure verify half + file/network half) | `store`, `verifyIndex`, `acceptBody`, `openBuild`, `parseKey`, `serviceUrl`, `channelOf` | main.ts, addons.ts |
| `addons.ts` | 393 | addon loader/registry; host API; hooks | `HOST_API`, `SIGNERS`, `init`, `route`, `uiFile`, `download`, `list`, `accessState`, `unlock/check/remove/relaunch`, `crashed`, `whenIdle`, `dispose` | main.ts, server.ts |
| `sync.ts` | 2134 | cloud-folder sync engine (rounds, queue of differences, enable/join/disable) | `init`, `runRound`, `status`, `pull`, `flush`, `markDirty`, `enable`, `joinPlan/Probe/Apply`, `now`, `disable`, `conflicts`, `resolve`, `rootsMap`, … | server.ts, main.ts |
| `syncdir.ts` | 574 | all I/O of the sync folder through an injectable `SyncFs` | `DOC`, `makeEnvelope/parseEnvelope`, `nodeSyncFs`, manifest | sync.ts |
| `syncdocs.ts` | 1386 | codec state ⇄ docs, path keys, resolver | `encodeAll`, `pathKey/keyPath`, `resolveKeys`, `SHARED_SETTINGS`, `SHARED_PREFS` | sync.ts |
| `syncmerge.ts` | 161 | pure 3-way merge per record | `merge3`, `flatten`, `canonical` | syncdocs/sync |
| `syncmusic.ts` | 596 | music folders in a cloud drive: leases, availability, remote moves, audio conflict copies | `init`, `availability`, `applyRemoteMoves`, `audioConflicts`, `resolveAudioConflicts` | server.ts, sync.ts, core hooks |
| `synclock.ts` | 465 | `LeaseManager`: claim files per computer in `locks/` | `LeaseManager`, `winner` | syncmusic.ts |
| `syncfiles.ts` | 277 | pure: availability from stat, moves journal, conflict-copy patterns | `statAvailability`, `remapRecords`, `findConflictCopies` | syncmusic/sync |
| `cloudroots.ts` | 331 | cloud drive folders per OS | `candidates`, `checkSyncFolder`, `proposeRootPath`, `within` | sync.ts |
| `syncaddon.ts` | 79 | an addon's shared store (host API 1.2), synced as `shared/addon-<id>.json` | `sharedStore`, `stores`, `onDirty` | main.ts addon host, sync.ts |

Cross-module hooks (core can't import its callers, so they register): `core.setRbTrack` (cues, phrases,
trackInfo), `setRbHook`/`setRbRenameHook` (rekordbox.ts `init`, `rekordbox.ts:417-419`), `core.setSyncHooks` (syncmusic.ts:112), `core.setSaveHook`,
`setRootGuard`, `setSyncView` (sync.ts `init`, `sync.ts:1482`), `core.setLinkClaim` / `setAddonViews`
(addons.ts `start`), `core.setScTransport` + `setTrash` (server.ts `startServer`).

### Outside src/ and web/

| Path | What |
| --- | --- |
| `scripts/test-*.js`, `scripts/lib/`, `scripts/fixtures/` | offline test suites (§7); `lib/fake-cloud.js`, `sync-world.js`, `sync-mock.js`; `fixtures/` = synthetic SoundCloud answers for test-links |
| `scripts/screenshots.js`, `review-screens.js`, `screens-sync*.js`, `sample-home.js` | README / site / review screenshots from a synthetic home |
| `scripts/beforePack.js`, `afterPack.js`, `merge-mac-yml.js`, `mac-l10n/`, `entitlements.plist`, `windows-probe.ps1` | packaging and release helpers |
| `docs/cloud-sync-{core,api,music,ui}.md`, `docs/screens/` | sync maps; README screenshots |
| `README.md` / `README.pl.md` | user manual; "Technical details" has an HTTP API table (may lag the code; §R3 is from the code) |
| `.github/workflows/test.yml`, `release.yml` | CI tests on 3 OSes; tag → release builds in Banneh/dj-hq + `mirror-legacy` copy to Banneh/playlist-app |
| `.claude/agents/djhq-explorer.md` | read-only "where/how does X work" subagent |

### web/ (plain JS, all globals)

| File | Responsibility / entry points |
| --- | --- |
| `index.html` | layout shell (sidebar, page head with `#ph-actions`/`#ph-tools`, `#page-body`, `#player`, `#toast`) and the script order; ends with `boot()` |
| `app.js` | shell: `DATA`, `PAGE`, `PAGES`, `NAV` (`:953`), `go` (`:969`), `render` (`:1049`), `api` (`:158`), `toast`, menus/`modal`/`dialog`/`uiConfirm`, Tasks queue (`qTask`, `qRender` → `qPaint`, `qPanelHtml`, `qRetry`, `qRetryAll`), free downloads (`freeDownload`, `ownFetch`, `dlStopAll`), release-card lookup (`buyLookupRun`), Bandcamp card (`bandcampRun`), history/Undo (`undoAction`, `openHistory`, `undoChip`), playlist refresh (`refreshPlaylist`), theme/lang, updates (`checkForUpdates`, `checkGithub` → `latestRelease` over `RELEASES_APIS`, `updInstall`), `boot` (`:1366`) |
| `i18n.js` | `I18N.add/init`, `t`, `th`, `tn`, `tnh`, `errText`, `errHtml`, `errLine` |
| `lang/{en,pl}/<area>.js` | one `I18N.add(lang, area, {...})` each; areas: common, err, app, player, welcome, setup, tags, playlist, likes, inbox, extras, collection, keys, workthrough, names, prepare, doall, settings, config, discover, guide, tour, news, demo, shortcuts, sync |
| `shortcuts.js` | `KB_DEF` (all rebindable keys), `kbIs/kbFind/kbNote`, `kbTell` (→ `POST /api/sc/keys`), Settings editor `openShortcuts`, `kbSettingsCard` |
| `addons.js` | `window.addonUI` (UI injection API, §5), `loadAddonUI`, Access key card (`accessSettingsCard`, `accessUnlock/CheckNow/Remove/Restart`) |
| `player.js` | bottom player bar: `playFile`, `togglePlay`, `plSetQueue`, `plStep`, `plMediaKeys`; local files via `/api/file`, SoundCloud via Discover |
| `sync.js` | the whole sync UI (`syncBoot`, `syncSettingsCard`, wizard, `syncReview`) — map in `docs/cloud-sync-ui.md` |
| `guide.js` / `tour.js` / `demo.js` / `news.js` | `?` Guide panel (`GUIDES`), guided tour on sample data (`demo.js`), What's new (`NEWS`, `maybeShowNews`) |
| `pages/playlist.js` | `PAGES.missing/have/all/new`: track rows, link buttons (`linkBtn`, `freeDlItem`, `linkBadge`), status/row menus, tag runs (`/api/tag`, `/api/art`) |
| `pages/extras.js` | `PAGES.collection` (Collection): `loadCollection`, `exRow`, `openFind`, `markNoSc`, `coDelete`, `findAll` |
| `pages/inbox.js` | `PAGES.inbox` (Downloads): `loadInbox`, `inboxMove`, `inboxMoveAll`, `ibFind`, `ibSetHidden` |
| `pages/prepare.js` | `PAGES.prepare`: device, tags, convert (`ppConvert`), restore, `exportXml`, `ppCueFix` |
| `pages/discover.js` | `PAGES.discover`: `dcShow/dcHide` (→ `/api/sc/show|hide|bounds`), `dcPoll` (`/api/sc/status`), bar `scBarModel`, `dcKey`, `scAddUrl`, `dcLike` |
| `pages/likes.js` | `PAGES.likes`: `loadLikes` (`/api/sc/likes`), `lkAdd` |
| `pages/keys.js` + `cues.js` + `phrases.js` | `PAGES.keys` Track analysis (Part 2 §R7) |
| `pages/settings.js` | `PAGES.settings`: every card (`stCollectionCard`, rekordbox `stRbx*`, AIFF `stAiff*`, …), `plSettingsDialog`; hosts addon cards via `addonCards(group)` |
| `pages/welcome.js` / `setup.js` | `PAGES.welcome` (no library yet, `uiAddLibrary`), `PAGES.setup` ("Before we start") |
| `pages/doall.js` | Do everything button, run dialog, setup wizard (`da*`) |
| `pages/config.js` | export/import dialogs (`cfExport`, `cfImport`, `cfProbe`, `cfApply`) |
| `pages/names.js` / `checkfile.js` / `workthrough.js` | dialogs: Check names (`openCheckNames`), Check file (`openCheckMatch`), Work through (`openWorkThrough`) |

## 3 Data model & storage

**Data dir** = `DJHQ_DATA_DIR` ‖ Electron `userData` (packaged; mac: `~/Library/Application Support/DJ HQ/`)
‖ repo root (unpackaged and headless). Keep it on a local disk.

| Path in data dir | Owner | What |
| --- | --- | --- |
| `djhq.db` | store.ts | SQLite, exclusive lock (`db_in_use` when a second process opens it). Tables `meta`, `kv`, `prefs`, `libraries`, `tracks`, plus one table per map in `MAPS` (`store.ts:47`: assigned, by_hand, overrides, edits, found, na, acquired, dur_cache, zip_cache); other `STATE` keys whole in `kv`. Schema v1 (`SCHEMA_VERSION`). |
| `backups/` | store.ts, sync.ts | pre-upgrade snapshots, `<time>-before-sync.djhq.db` |
| `originals/<lib>/` (+ `replaced/`) | core.ts | untouched originals of converted files; replaced MP3s, deleted files, undone AIFFs |
| `fingerprints.json` | core.ts | duplicate-detection fingerprints (`fpLoad`/`fpSaveSoon`) |
| `rekordbox.xml`, `rekordbox-cues.xml` | core.ts | XML exports (`exportRekordboxXml`, `exportCuesXml`) |
| `rekordbox-backups/` | rekordbox.ts | master.db backups before the first write per session (keep 5) |
| `rekordbox-sync/master.db` | rekordbox.ts | periodic read copy of master.db (+WAL folded in); every read goes through `readPath()` |
| `sync-base/`, `sync-conflicts/`, `sync-music.json` | sync.ts, syncmusic.ts | per-computer sync bookkeeping (bases, aliases, moves, queue) |
| `addons/` (packaged) / `addons-dev/<id>/` (`DJHQ_DATA_DIR` dev) | access.ts, main.ts | key, device key, stored build; the addon's own `settings.json` + `shared.json` |

**In memory:** `core.STATE: AppState` (`core.ts:295`; interface fields documented inline at `core.ts:83+`):
`libraries[]` (one SoundCloud playlist each, with `playlist` snapshot), `collection.roots[]`, per-track
maps keyed by track id (`assigned`, `by_hand`, `rejected`, `match_ok`, `overrides`, `na`, `dl_dead`,
`sc_card`, `bandcamp` …), per-file maps keyed `"x:" + absolute path` (`found`, `no_sc`, `edits`),
`dl_origin`, `history`, `settings`, `cues`, `grids`, caches `dur_cache`/`zip_cache`. Every change →
`saveState()` → `store.save(STATE)` (diff, one transaction) → save hook → `sync.markDirty`.
UI prefs (theme, lang, `keys`, `newsSeen` …) are `getPrefs/setPrefs` (`POST /api/prefs`, not queued).

**rekordbox master.db**: SQLCipher, opened with `better-sqlite3-multiple-ciphers` (lazy `loadDriver`),
path `masterDbPath()` (`DJHQ_RB_DB` override, unpackaged only). Writes only while rekordbox is closed,
after a backup. Tests must use a copy.

**Synced vs local** (sync on): shared docs `shared/settings` (`SHARED_SETTINGS`, `SHARED_PREFS` in
`syncdocs.ts:349`), `shared/collection` (roots by uid, labels only), `shared/tracks` (pins, rejected,
overrides, names, N/A, dead links, Bandcamp, release card), `shared/files` (by path key `@<root uid>/<rel>`:
found, no_sc, names, cues, hand grid), `shared/playlists/<uid>`, `shared/moves`, `shared/addon-<id>`,
`machines/<id>`. **Never synced:** absolute paths, downloads folder, rekordbox and Do everything setup,
history/Undo, caches, active playlist, `acquired`, inbox hidden files, djhq.db itself.

**Caches:** `dur_cache` (probe results per absolute path, in db), `zip_cache`, `COLL_CACHE` +
`COLL_VERSION` (collection index while `watch.ts` covers every root), `MATCH_CACHE` (`matchLib`),
`FP` fingerprints, peaks LRU (40), rekordbox `analysis()` cache by master.db size+mtime.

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
  D-->>C: saved() → sync.markDirty
  C-->>S: answerWith(ref) = buildView() + undo_ref
  S-->>P: full view JSON
  P->>P: DATA = v; render()
```

**Collection scan / view.** `buildView(lib?)` (`core.ts:3261`) → `scanCollection(away)` (`:1564`; walks
every root, `scanFolder` → `probe` via ffprobe for new/changed files, cached in `dur_cache`; reuses
`COLL_CACHE` while `watch.ts` reports all roots watched) → `matchLib` (`:3244`) → rows, counts,
`folders_away`. `collectionView()` (`:3515`) builds the Collection page (every file, `in` playlists,
duplicates via `dupGroups`). Restarts when `STATE_GEN` changes (state import mid-scan).

**Playlist sync (SoundCloud → snapshot).** Page `refreshPlaylist()` (app.js, every `refresh_min`) →
`POST /api/refresh` → `core.refresh()` (`:4731`) → `fetchPlaylist(lib)` (`:966`) → `readPlaylist`
(api-v2 with a scraped `client_id`, `withClientId`/`ensureClientId`) → `lib.playlist` snapshot +
`snap_at` → `saveState` → `buildView`. Discover add/remove/like: `POST /api/sc/add|remove|like` →
`core.scSetInPlaylist` / `scSetLiked` using the signed-in token from the Discover view.

**rekordbox read.** Keys page `POST /api/keys` → `rekordbox.analysis()` (djmdContent ⨝ djmdKey from the
`rekordbox-sync` copy) → `core.keysList`. Per track `POST /api/track` → `core.trackOf` → `rekordbox.trackInfo`
(cues, ANLZ grid, phrases, `others`). Writing into rekordbox: see Part 2 §R4/§R7.

**Matching (`matchFiles`, `core.ts:2950`).** Pure: pins (`manual`) first, then each file to the track
its normalised name (`norm`, `sim` = 0.6 Jaccard + 0.4 difflib ratio) and length are closest to, never a
`rejected` pair; `origin` (files a track's own Free DL brought, `dl_origin`) skips the length check;
`current` keeps the previous file among equal recordings (`betterFile`). Close calls go to `doubt`
(`MATCH_DOUBT`) → "Check file" (`web/pages/checkfile.js`). Memoised per library by `matchLib`. Tests:
`core.matchInternals` (`core.ts:6516`) in `scripts/test-match.js`.

**Where-to-get-it links.** `linkCandidates(t)` collects every link of a track: the uploader's purchase
button (`buy_url`), description links (`extractLinks` + `classify`), the release card (`STATE.sc_card`,
the page's "Free Download" banner), SoundCloud's own download button (`sc_dl`), the Bandcamp search's
find. `trackLinks(t, skip)` picks at most one Buy and one Free from them, skipping links marked
"doesn't work now" (`dl_dead`, checked against every free link via `trackFreeUrls`) so the next one shows.
Free tiers: a real file (SoundCloud's download button, a Drive / Dropbox / file link) > the release card >
other gates (purchase button, description); ranked by `linkRank` within a tier. The release card comes
from two places: read off the Discover page (`main.ts SC_CARD_JS`/`scCardWatch` → `core.scCardSeen`;
scheme-less storefront links are made https, `bareHttps`) and looked up over GraphQL:
`buyLookupRun` (app.js, after a refresh and after a dead mark) → `POST /api/buy-lookup {ids}` →
`core.scBuyLookup` asks graph.soundcloud.com `TrackBuyModuleByPermalink` (`scGraph`: client_id, then the
Discover transport on 401/403) for Missing tracks without a working free link or whose only one is the
purchase-button gate (`buyLookupWanted`); at most 20 per call, 1.5 s apart, once a week per track
(`<DATA_DIR>/sc-buy-lookups.json`), an hour's pause after any failure, errors stay quiet; `buyModuleCard`
parses, `keepCard` stores in `sc_card`. Test: `npm run test:links`.
Each free link gets `direct` (`directKind`: drive/dropbox/file/soundcloud) and, if an addon claims it,
`via/badge/tone` (`freeProvider` → `claimFn`). Bandcamp background search: `bandcampRun` (app.js) →
`POST /api/bandcamp/start` → `bandcamp.start`, progress `GET /api/bandcamp/progress`.

**Downloads + the Tasks queue.** Free DL button with `data-freedl` (link where `ownFetch(l)` = direct or
`via`) → `freeDownload(url, btn, opts)` (`app.js:537`) → `qTask(label, fn, {parent, task})` (`app.js:202`;
adds a row to `QUEUE`, `qRender()` redraws badge + panel, `qNotify` desktop notification) →
`POST /api/fetch-link {id, url}` → `core.knownLink` (only a link of a known track may be fetched) →
`directdl.download` (direct) or `addons.download(via, …)` → `core.noteDownload` (`dl_origin`) →
`inboxSoon()` → `loadInbox`. Failed → toast with "mark dead" (`markDlDead` → `/api/dl-dead`, which also
kicks the Bandcamp search) and the link opens in the browser. Stop: `dlStopAll` → `/api/free-download/stop`
→ `dlstop.stopAll`. `opts.parent`/`opts.bulk` group many downloads under one bulk task row (`qItemHtml`,
`qBulkResult`, `qRetry`; "Retry all failed" = `qRetryAll`, `task.width` at a time); no page in this repo
starts a bulk download itself. `qRender` updates the badge and coalesces panel paints to one per frame;
`qPaint` replaces only the rows that changed (keyed by `data-q`) and keeps the list's and an open track
list's scroll. Long every-file runs
(`/api/tag|art|convert|aiff`) use `qTask(…, {run:true})` with progress from `GET /api/tag/progress`
(`qProgress`).

**Downloads inbox → library.** `loadInbox` → `POST /api/inbox` → `core.inboxView` (`:6176`; `scanInbox` +
zips, `inboxMatcher`, and with `settings.auto_move` moves exact matches itself) → `inbox-move` /
`inbox-move-all` → `inboxMoveOne` (`:6303`; `moveFile`, records follow, history with Undo, then the
rekordbox hook `RB_HOOK` → `rekordbox.queueAdd` → `sweep` → `addPaths` into master.db when rekordbox is
closed).

**Tagging / converting.** `tagAll` (`:3666`) / `writeTags` (`:2461`): temp `p.tmp.<ext>` → verify audio
MD5 (`audioMd5`) → rename; ID3 built by `id3.ts`. `convertAll` (`:3981`), `aiffAll` (`:4400`): originals
to `originals/<lib>/` first. Runs claim `TAG_RUN` (`claimTagRun`) so `idle()` routes are refused meanwhile.

**History / Undo.** Every action: `logSnap(key, kind, vars, snapOf(...))` → change → `answerWith(ref)`
(`keptRef` drops the line when nothing changed → `unchanged:true`). Page: `undoAction(refs)` toast →
`POST /api/undo` → `historyUndo` (`:4887`).

**Do everything.** `pages/doall.js` → `POST /api/do-all/start` → `pipeline.start` (`pipeline.ts:418`):
`core.inboxMovePlan` → per item `core.inboxMoveOne` / `core.tagFile` (each through the server's `enqueue`)
→ Platinum Notes / Mixed In Key via `extapps` (launch, wait on file mtimes, graceful quit) →
`rbxml.mergeIntoFile` into the user's rekordbox XML. Status polled at `GET /api/do-all/status`.

**Cloud sync.** Triggers (start, save debounce 5 s/max 60 s, Sync now, window focus `sync.pull("focus")`,
45 s stat poll, fs.watch, flush on quit) → `sync.runRound` (`sync.ts:748`): A read (async, outside
the queue) → B merge + apply in one block **inside** the server queue (`core.replaceState` after
`backupBeforeSync`) → C write (atomic, read back). Music folders in a cloud drive: leases
(`core.fileLease` → syncmusic/synclock, 423 `sync_locked`). Details: `docs/cloud-sync-*.md`, Part 2 §R5.

**Config export/import.** `pages/config.js` → `/api/config/export` (save dialog, or GET download
headless) → `config.buildExport`; import `/api/config/import/plan` → `probe` (folders on this computer) →
`apply` (`core.replaceState`, bumps `STATE_GEN`) → `watch.sync()`.

**Shortcuts.** Defaults `KB_DEF` in `web/shortcuts.js`; user keys in `PREFS.keys` (format 2, `Mod`;
`src/shortcuts.ts migrateKeys` at `core.init` → `migrateKeyPrefs`). Handlers use `kbIs(e, id)`. Discover:
`kbTell()` → `POST /api/sc/keys {keys, taken}` → `ScView.setKeys` → `SC_KEYS_JS` in the SoundCloud page
logs `djhq:key:<combo>` → main.ts `console-message` → `dcKey(combo)` in the window; `freeMenuKeys`
frees app-menu accelerators that clash. Test: `npm run test:shortcuts`.

**Updates.** `boot` → `checkForUpdates()` (4 s after start, then per Settings interval): with
`APP.updater` → `POST /api/update/check` (electron-updater downloads in the background; `updPoll` polls
`GET /api/update`) → "Restart and update" → `POST /api/update/install` → `quitAndInstall`. Without an
updater (unpackaged, Linux non-AppImage, or error) → `checkGithub` (`latestRelease`: GitHub releases API
over `RELEASES_APIS`, dj-hq then playlist-app) shows a download link (`assetPattern`). Feed order in
the updater: `src/updatefeed.ts` `checkFeeds` asks `PRIMARY_FEED` (Banneh/dj-hq), and only when that
fails (error, 404, no release, no latest*.yml) `LEGACY_FEED` (Banneh/playlist-app), keeping the
updater's error event quiet meanwhile; logged as `[update] checked github Banneh/…`.
`DJHQ_UPDATE_FEED` points a packaged test build at a local generic feed (the only feed then, no
fallback). Test: `npm run test:updater` (stand-in electron / electron-updater).

**Release / beta build.** Release: tag `vX` → `.github/workflows/release.yml` (one job creates the
release, then mac arm64 + mac Intel + Windows + Linux builds with electron-builder; mac signing/notarizing
from secrets; `scripts/merge-mac-yml.js` merges the two `latest-mac.yml`). Every job runs only in
`Banneh/dj-hq` (`package.json` `build.publish` → dj-hq); while the repo move lasts the `mirror-legacy` job
pushes the tag to `Banneh/playlist-app` and copies the release there (title, notes, every asset incl.
`latest*.yml`) so DJ HQ ≤ 3.8.0 still finds it; it needs the `LEGACY_REPO_TOKEN` secret (without it: a
notice only). Re-run just the copy: `gh workflow run release.yml -R Banneh/dj-hq --ref vX -f mirror_only=true`.
Transition details and how to end it: `AGENTS.md` "Repo move". Packaging hooks
`scripts/beforePack.js`/`afterPack.js`; `asarUnpack` ffmpeg/ffprobe. Beta (local, mac): command and rules
in `AGENTS.md`. CI tests: `.github/workflows/test.yml` (macOS, Windows, Linux).

## 5 Addon host interface (public side)

Only what this repo defines. The app names nothing about what an addon does.

**Loading** (`addons.init`, `addons.ts:240`, called from `main.ts:776` before the server starts; never
blocks on the network, never throws):
- `DJHQ_ADDONS=off` → nothing. Headless server → nothing (never calls `init`).
- Unpackaged run: unsigned dev build from `DJHQ_ADDON_DIR` (`main.js`, `ui.js`, `ui.css`, optional `id`
  file; `devSource`). Data in `<DJHQ_DATA_DIR>/addons-dev/<id>/` or `dev-data/<id>/` next to that dir.
- Packaged: only with an access key stored in `<userData>/addons/` (`access.store`). `store.open()`
  verifies the build index's Ed25519 signature against the pinned `addons.SIGNERS` (`verifyIndex`),
  checks app version / host API / build sequence (`acceptBody`), checks size+sha256 and decrypts the
  build (AES-256-GCM, content key from the key service's grant: `openBuild`). Background check 5 s after
  start, then ~every 6 h (`schedule`); revoked/released → build removed. Card: `GET /api/app` `.access`,
  `POST /api/access/unlock|check|remove|restart`, UI `accessSettingsCard` in `web/addons.js`.
- Compiled with `vm.compileFunction` as CommonJS (filename `addon://<id>/main.js`) with a restricted
  `require`: `electron` from the host, Node built-ins only from `ALLOWED` (fs, path, stream,
  stream/promises, crypto, async_hooks, url, os). Not a sandbox. Default export = `AddonFactory(host)`.
- A throw from any hook, or an uncaught exception whose stack contains `addon://`, switches the addon
  off for the run (`breakIt`, `crashed`) and counts against its build.

**Host API** (`AddonHost`, `addons.ts:42`; built by `addonHost` in `main.ts:694`): `HOST_API` =
**1.2** (minor = new field, major = removed/changed). Fields: `api`, `appVersion`, `devMode`, `electron`,
`dataDir`, `scPartition`, `downloadsDir()`, `directKind(url)`, `fileUrl(url)`, `stop.{signal, onStop,
until, fetchSignal, stopped, timedOut, isStop}` (dlstop), `legacySettings()`, `store.{get,set}` (its own
`settings.json`), `shared?.{get,set,onChange}` (1.2, synced via syncaddon.ts; feature-detect),
`freeLinks()`, `error(code, text, vars)` (= `core.appError`), `reveal(p)`, `log(msg)`, `service?.post(path,
body)` (signed POST to the key service, only with a key, path must match `/v1/addon/...`).

**Hooks the addon may export** (`Addon`, `addons.ts:82`):

| Hook | Wired to |
| --- | --- |
| `claim(url, direct?) → {via, badge?, tone?}` | `core.setLinkClaim` → every free link in `trackLinks` gets `via/badge/tone` |
| `download(via, url, track) → {file}` | `POST /api/fetch-link` when the link has `via` |
| `routes[name](data, "POST")` | `POST /api/addon/<id>/<name>` (direct, not queued; own-property names only) |
| `view()` | `core.setAddonViews` → `/api/state` `addons[<id>]` |
| `busy()` | `whenIdle(120000)` keeps the app open after the last window closes |
| `onSignOut()` | Discover sign-out (`sc.signOut`) |
| `dispose()` | quit / reload |

**UI injection** (`web/addons.js`): `loadAddonUI()` loads `/addons/<id>/ui.css` then `ui.js` (served from
memory by `addons.uiFile`, `no-store`) before the first render. `ui.js` registers via
`window.addonUI.settingsCard(group 'collection'|'integrations', html, onShow)` (drawn by
`pages/settings.js` through `addonCards`), `pageTool(page, html)` (appended to `#ph-tools` by `render`
→ `addonPageTool(PAGE)`), `linkBadge(fn)` (label next to a Free DL, `pages/playlist.js linkBadge`).
Page globals such as `api`, `toast`, `qTask`, `freeDownload` are reachable from `ui.js`.

## 6 Where to look for X

| Task | Files / functions |
| --- | --- |
| New API endpoint | function in `src/core.ts` returning `buildView()`/`answerWith(ref)`; `case` in `server.ts` with the right wrapper; error codes in `web/lang/{en,pl}/err.js`; README HTTP API table |
| New page | `web/pages/<id>.js` (`PAGES.<id>`) + css + `<script>`/`<link>` in `index.html`; `NAV` entry in `app.js`; strings in both `lang/*/`; Guide entry `guide.js` |
| A UI string | `web/lang/{en,pl}/<area>.js` (same keys); main-process strings `src/lang.ts` |
| Error code text | `web/lang/*/err.js` or `<area>.code.*`; `core.appError(code, text, vars)` |
| Matching wrong | `core.ts` matching section: `norm`, `sim`, `trackMatchNames`, `matchFiles`, `MATCH_DOUBT`, `betterFile`; `scripts/test-match.js` |
| Free DL / Buy links wrong | `core.ts` links section: `extractLinks`, `classify`, `linkCandidates`, `trackLinks`, `trackFreeUrls`, `cardKind`, `scCardSeen`, `scBuyLookup`/`buyLookupWanted`; `main.ts SC_CARD_JS`; `app.js buyLookupRun`; `scripts/test-links.js` |
| Download fails | `src/directdl.ts`, `server.ts /api/fetch-link`, `core.knownLink`, `app.js freeDownload` |
| Tasks panel | `web/app.js` `qTask`, `qRender`, `qPaint`, `qPanelHtml`, `qRowHtml`, `qItemHtml`, `qRetry`, `qRetryAll` |
| Tags written wrong | `core.writeTags`, `mergedTag`, `src/id3.ts` |
| Convert / AIFF | `core.convertAll/convertRun`, `wavToAiff`, `aiffAll`; `src/aiff.ts` (export remap) |
| rekordbox DB writes | `src/rekordbox.ts` (`addPaths`, `renamePaths`, `writeCues`, `writePhrases`, `assertClosed`, `backupMaster`) |
| rekordbox XML | `core.exportRekordboxXml`, `src/rbxml.ts`, `src/cuefix.ts` |
| Keys / cues / grid / phrases | `web/pages/keys.js`, `cues.js`, `phrases.js`; `core.ts` keys + track analysis sections; `src/keys.ts`, `src/phrases.ts` |
| Discover / SoundCloud view | `src/main.ts` (`sc`, `scEnsure`, `scGo`, `SC_*_JS`), `server.ts scRoute`, `web/pages/discover.js` |
| SoundCloud API | `core.ts` soundcloud sections (`readPlaylist`, `withClientId`, `scApi`, `scMe`, `scSetInPlaylist`) |
| Inbox / auto-move | `core.inboxView`, `inboxMoveOne`, `inboxMatcher`; `web/pages/inbox.js` |
| Duplicates | `core.ts` duplicates section (`fingerprintFile`, `dupGroups`) |
| Undo / history | `core.ts` history section (`logSnap`, `answerWith`, `historyUndo`, `undoOne`); kinds in `lang/*/common.js` |
| Settings | `core.getSettings/setSettings`; `web/pages/settings.js` |
| Keyboard shortcuts | `web/shortcuts.js` `KB_DEF`; `src/shortcuts.ts` |
| Player | `web/player.js`; `server.ts /api/file` + `aifplay.ts` |
| Do everything | `src/pipeline.ts`, `src/extapps.ts`, `web/pages/doall.js` |
| Config import/export | `src/config.ts`, `src/doccheck.ts`, `web/pages/config.js` |
| Cloud sync | `docs/cloud-sync-*.md`, `src/sync*.ts`, `web/sync.js` |
| Database / schema | `src/store.ts` (new migration = `vN` + `SCHEMA_VERSION`) |
| Auto-update | `src/updater.ts`, `src/updatefeed.ts` (feed order), `web/app.js checkForUpdates`/`RELEASES_APIS`, `scripts/merge-mac-yml.js`, `release.yml` (`mirror-legacy`); `scripts/test-updater.js` |
| Addon host | `src/addons.ts`, `src/access.ts`, `main.ts addonHost`, `web/addons.js` |
| Screenshots | `scripts/screenshots.js`, `scripts/sample-home.js`, `scripts/screens-sync*.js` |

## 7 Tests per area

All are offline Node scripts under `scripts/`, each run after `npm run build`; never point them at real
music or the real master.db.

| Area | Command | Notes |
| --- | --- | --- |
| Build / types | `npm run build` | `tsc`, the only compile step |
| Matching, Check file | `npm run test:match` | `core.matchInternals`, temp state |
| Free DL / Buy links | `npm run test:links` | `trackLinks` tiers, dead-marked links, scheme-less card links, GraphQL buy module (fixtures, stand-in fetch) |
| Access key / addon build verify | `npm run test:access` | pure half of `access.ts` (not in CI) |
| Shortcuts | `npm run test:shortcuts` | stored format, per injected OS |
| Update feeds | `npm run test:updater` | dj-hq → playlist-app fallback, `DJHQ_UPDATE_FEED` alone (stand-in electron / electron-updater) |
| Sync core | `npm run test:sync` | merge, codec, syncdir on memFs, cloud roots per OS |
| Music in cloud drive | `npm run test:sync-music` | leases (virtual time), moves, conflict copies |
| Sync over HTTP | `npm run test:sync-int` | two headless servers, `scripts/lib/fake-cloud.js` |
| Sync end to end | `npm run test:sync-e2e` | music in the drive, `scripts/lib/sync-world.js` |
| Sync UI | `npm run test:sync-ui` | `web/sync.js` in node vm + fake DOM, en/pl key parity |
| Manual / headless | `DJHQ_DATA_DIR=<copy> DJHQ_PORT=8799 node dist/server.js` | see AGENTS.md "Headless testing" |

CI (`.github/workflows/test.yml`) runs build + match, links, shortcuts, updater, sync, sync-int, sync-music,
sync-ui, sync-e2e on macOS, Windows, Linux.

---

# Part 2: reference

## R1 core.ts by section

Sections are `// ---------------- name ----------------` comments (`/usr/bin/grep -n "^// ------" src/core.ts`).

**ffmpeg binaries** — `FFMPEG`/`FFPROBE` (ffmpeg-static/ffprobe-static, asarUnpack'd), `run()` with
timeouts, `CHILDREN` and `LIVE_TMP` (killed/removed in `shutdown`).

**state** — interfaces `PlTrack`, `Playlist`, `CollectionRoot {id:"r1".., path, subfolders?}`,
`Collection {roots, last_target?, move_target?}`, `Library` (one SoundCloud playlist; `dir/dirs/subfolders`
are legacy pre-collection fields), `AppState` (all maps documented inline: `assigned`, `by_hand`,
`rejected`, `match_ok`, `overrides`, `edits`, `found`, `na`, `no_sc`, `dl_origin`, `dl_dead`,
`inbox_hidden`, `history`, `bandcamp`, `sc_card`, `settings`, `acquired`, `dur_cache`, `zip_cache` …),
`DoAll`. Key conventions: track maps keyed by track id; local-file records keyed `"x:" + absolute path`;
history keys `"t:" + id` / `"f:" + file name`. File keys/names are absolute paths since the collection
model (`libPath` still resolves old relative keys via `legacyLibPath`).
- `STATE` (exported `let`), `DATA_DIR` (`dataDir()`), `init(dataDir, canPick, canReveal)` → `store.open`
  → `migrateToCollection()` (one-time: library folders → collection roots) → `ensureUids` → `migrateKeyPrefs`.
- `saveState()` → `store.save(STATE)` (diffs rows; no-op while `SAVE_BLOCKED`). `replaceState` (import),
  `writeFileAtomic`, `getPrefs/setPrefs`, `backupDb`.
- `appError(code, text, vars?)` → Error with stable `code`; `errItem(name, e)` → `ErrorItem` for per-file
  error lists (`*_report.error_items`). Every code needs a string in web/lang/{en,pl}/err.js (or an
  area's `code.*`); the UI resolves it with `errText` (see i18n).
- Settings: `getSettings()`, `setSettings(data)` (POST /api/settings; do_all via `patchDoAll`),
  `doAllStatus`, `convertRules`, `allowedDirs()` (collection roots + inbox: what /api/file may serve).
- `activeLib()`, `libName()`, `requireLib()` (throws `no_library`). `DO_ALL_FEATURE`, `DEV_MODE` env flags.

**the collection** — `collection()`, `collRoots()`, `rootOf(p)` (deepest root), `rootRelKey(p)` →
`"@r1/rel/path"` (backup keys), `backupKeyPath`, `collDisplay(p)` (rel path, root name prefixed when >1
root). Root ops: `collectionOp` (POST /api/collection: add_root, remove_root, subfolders, set_move_target,
rescan), `addRoot`, `moveTargets`, `moveDest`.

**soundcloud / account / likes** — `fetchPlaylist`, `readPlaylist`, `trackFromApi`, `scrapeClientId`,
`withClientId`; Discover (`scMe`, `scNow`, `scCanWrite`, `scSetInPlaylist`, `ScTransport` via
`setScTransport` so api-v2 calls run inside the logged-in page); likes (`scSetLiked`, `scLikesCheck`).

**music folders in a cloud drive** — `setSyncHooks`, `fileLease` (leases from syncmusic.ts).

**local scan** — `LocalFile {name, base, path, dur, fmt:[codec,sr,bits], tags:[artist,title,genre], key, pn,
pic, tagv, info?, id3?, wext?}`. `scanCollection(away?)` walks every root (subfolders per root), caches in
`COLL_CACHE` while `watch.ts` reports all roots watched (`setWatching`, `collDirty`), bumps `COLL_VERSION`.
`scanLocal()` = scanCollection (library arg historic). `scanFolder` probes new/changed files
(`refreshCache` → `probe` via ffprobe) and prunes `dur_cache`; skips dotfiles and `*.tmp.<ext>`
(removes stale ones >15 min, `staleTmp`). `folderTrouble`/`driveMissing` → `folders_away`.
`compatReason(fmt, device, wext)` = why a player can't read a file (`DEVICES`).
- **dur_cache** (`CacheEntry`, keyed by absolute path):
  `[size, mtimeSec, duration, [codec, sr, bits], [artist, title, genre], [key, pn, info, id3, pic, tagVer, wext]]`
  (older entries shorter; scanFolder fills the 6th element from tags without re-probing).

**matching** — `norm` (lowercase, NFKD, strips ext and words like mix/edit/feat/free/dl), `ratio`
(difflib port), `sim` (0.6 Jaccard + 0.4 ratio of norm'd strings), `cleanTitle` (free-DL junk in
brackets), name derivation `artistTitle`, `libraryNames`, `shownName`, `extraName`/`extraArtistTitle`
(names for files in no playlist), `fileDiffers`, `tagPlan`, `nameSig`/`handEdit`.

**purchase / free-download links** — `extractLinks`, `classify`, `linkCandidates` → `trackLinks(t, skip)`
(one buy + one free; free tiers: direct file / SoundCloud download button > release card (`sc_card`) >
other gates; `dl_dead` links skipped so the next free link shows), `trackFreeUrls`, `linksOf`, `isPresave`,
`bareHttps` (scheme-less storefront links), `directKind`, `driveFileId`, `cardKind`, `unwrapSc`, `scCardSeen`, `knownLink`, `scDownloadUrl`, addon hooks
`setLinkClaim`/`setAddonViews`, `setSyncView`, Bandcamp hooks (`bandcampWanted/Found/Reject`).
The release card over GraphQL: `scBuyLookup` (`POST /api/buy-lookup {ids}`) → `buyLookupWanted` (Missing,
no working free link or only the purchase-button gate) → `scGraph` (`TrackBuyModuleByPermalink`; client_id,
then the Discover transport on 401/403) → `buyModuleCard` → `keepCard`; ≤20 per call, 1.5 s apart, once a
week per track (`<DATA_DIR>/sc-buy-lookups.json`), an hour's pause after any failure.

**tagging & conversion** — `audioMd5(p)` (ffmpeg `-c copy -f md5`: MD5 of stored packets, not decoded
audio), `writeTags(p, artist, title, genre, same?, newKey?)` (temp `p.tmp.<ext>` → verify MD5 → rename; WAV
gets INFO + `id3 ` chunk, AIFF `ID3 ` chunk, MP3 leading tag, all via `mergedTag` = id3.ts `buildId3v23` with
`carriedFrames` so MIK key, PN marker, GEOB, COMM, cover survive; flac/m4a/ogg native tags),
`keepFileMeta` (mode, birthtime, xattrs). **cover art**: `fetchArt`, `writePicture`, `artCounts`.

**view** — `backupDir(lib)` = `<DATA_DIR>/originals/<lib.id>/`; `originals/<lib>/replaced/` holds
replaced MP3s, deleted files, AIFFs undone. `backupEntries`, `backupKeyFor(p)` (`@rN/rel` or `@@/base`),
`aiffOfBackup`, `restorable(lib)`, `restorableCount`.

**rule E** (extension does not matter) — `stemKey(key)` (extension-less NFC lowercase — "X.wav" ≡ "x.AIF"),
`moveRecords`/`renameRecords`/`followRenamed` (records follow renamed files), `matchKeys`, `listAudioKeys`,
`matchFiles` (the auto-matcher; `MATCH_DOUBT` thresholds → "Check file"), `sameRecording(a,b)` (same stem
or norm name, dur ±2 s), `betterFile(a,b,cur,aiffFirst)` (lossless > lossy, PCM > FLAC/ALAC, higher res,
keep current, AIFF if aiff_auto), `COPY_MARK` (" (2)", " copy"), `trackMatchNames`, `dlBound`, `matchLib`.

**duplicates** — fingerprint of 3×15 s windows (25/50/75 %), 3 bands, 50 ms frames: `FP_SR, FP_FRAME,
FP_WIN, FP_LAG, FP_SAME=0.75`; cache `FP` persisted to `<DATA_DIR>/fingerprints.json` (`fpLoad`,
`fpSaveSoon`, `fpOf` checks size+mtime); `fingerprintFile` (ffmpeg raw s16le), `fpSimilarity`
(worst window's best lag correlation), `FP_PAIRS` memo, `DUP_JOB {running, done, total}` + `fpQueue`
(3 workers in background), `dupGroups(files)` (only files of equal length ±1 s and >20 s compared;
union-find) → `{groups, pending}`.

**buildView / collectionView** — `buildView(lib?, {plans?})`: THE view every route returns (tracks,
counts, `collection`, `can_pick`, `can_reveal`, `folders_away`, `art`, `aiff`, `convert_rules`, `addons`,
`sync` …). Restarts if `STATE_GEN` changed (state import). `collectionView()`: every file with `in`
(playlists using it, built by calling buildView per library), names, `tagged`, `incompat`, `found`, `no_sc`,
`last_undo`, `dup {group, n, keep, others}` (keep = used by a playlist, else best non-copy file); totals
`dups`, `dups_pending`.

**actions** — tag runs: `TAG_RUN {running, kind: tags|art|aiff|convert, done, total, report}`,
`tagIdle()` (throws `tag_running`/`art_running`/`aiff_running`/`convert_running`), `claimTagRun(kind)`,
`tagAll`/`tagRun` (preview, replace, keep_file, seen, all), `addArt`/`artRun`, `tagFile`, `batchInfo`.
**originals**: Convert `convertAll`/`convertRun` (in place for readable FLAC/ALAC; `toCopy` → AIFF/WAV copy
next to it for unreadable formats, original to backups, `aiff_from` record), `previewAs` (ALAC → WAV for
preview), `coverFile`, `setTrash`.

**WAV to AIFF** — `wavToAiff` (PCM MD5 `pcmMd5` checked, `aiffSkip`), `aiffAll`/`aiffRun`, `backupMove`
(rename or cross-volume copy), `replacedName(lib, base)` (free name in replaced/), `restoreEntry`,
`restoreAll` (/api/restore), `cleanBackups` (deletes originals/<lib>/ incl. replaced/), `libraryOp`
(POST /api/library ops), `refresh`, `setDevice`, `setOverride`.

**history / Undo** — `HistEntry {at, kind, vars?, undo?, undone?}`; `logAction(key, kind, vars, undo?)`
(max 10 per item, 5000 items, debounced save), `logSnap(key, kind, vars, snap)`; `snapOf([[map,key]…])`
captures previous values — only maps in `SNAP_MAPS` (assigned, by_hand, overrides, na, rejected, match_ok,
edits, dl_dead, found, dl_origin, no_sc) can be restored by `putSnap`. `keptRef` / `answerWith`
(no-op ⇒ no Undo, `unchanged: true`). `lastUndo(keys)` → a row's own Undo chip: newest undoable entry
<24 h whose kind is in `ROW_UNDO_KINDS` (bulk runs like tags/convert stay out). `historyOf` (/api/history),
`historyUndo` (/api/undo, refs newest-last, only the newest undoable line per item), `undoOne` types:
`snap`, `move` (`undoMove`), `original` (`restoreOriginal`), `rename` (`renameOne` back), `deleted`
(`undoDelete`), `key` (`undoKey`), `rbcues` (`undoRbCues`), `rbphrases` (`undoRbPhrases`), `sync` (syncmusic hook). History kind labels: `common.history.kind.<kind>` and
`common.undoShort.<kind>` in web/lang/*/common.js — add both languages for a new kind.
Other row actions here: `setDlDead`, `setAssign`/`assignFile`.

**file names** — `renameFiles`/`renameOne`/`renamePlanOf` (one pattern for the playlist's files;
`setRbRenameHook` → rekordbox `queueRename`).

**soundcloud search** — `scApi`, `searchText` (strips URLs, BPM, bit depth, kbps, MASTER, Camelot/track
number prefixes, splits glued words), `extraQuery(f)`, `playlistCandidates` (active playlist first),
`surePlaylistHit`, `searchCandidates(lib, f, q, {broad, local})` (bracket-free query first, merged),
`confident`, `findTrack` (/api/find), `setFound` (/api/found; a track already in the playlist becomes a
pin via setAssign), `setNoSc` (/api/no-sc: "Not on SoundCloud" mark `no_sc["x:"+path]`, drops `found`),
`deleteFiles` (/api/collection/delete: refuses used files `delete_used`, moves to replaced/, logs
`delete` with undo `{type:"deleted", from, at, snap}`), `undoDelete`, `findAll` (/api/find-all, cap 300,
skips found/no_sc).

**keys page** — `keyFormat()`/`keyNames()` (settings `key_format` camelot|musical|openkey,
`key_names` pl|us|hybrid|both, `wave_style` 3band|rgb|blue), `keysList(rbMap, rbError)` (every collection
file: tag key, rekordbox key/BPM, `differ`), `setFileKey` (POST /api/keys/set: `writeTags(p,"","","",undefined,key)`
writes only TKEY, verified; history kind `key`/`key_off`, undo type `key` → `undoKey`), `rbPathKey`.

**track analysis** — `trackOf` (/api/track), `setTrackCues`, `setTrackGrid`, `rbWriteCues`, `rbWritePhrases`,
`exportCuesXml` (→ `<DATA_DIR>/rekordbox-cues.xml`, `cuesXmlPath`), `peaks(p)` (3-band waveform, ≤2400
columns, base64, LRU 40), `peaksFine`, `detectGrid`, `guessGrid`. See §R7.

**rekordbox xml** — `exportRekordboxXml` → `<DATA_DIR>/rekordbox.xml` (`rekordboxXmlPath`), `rbLocation`.

**downloads inbox** — `scanInbox`, `scanInboxZips`, `inboxMatcher`, `inboxView`, `inboxMove`,
`inboxMoveOne` (calls the rekordbox hook `setRbHook`), `inboxMoveAll`, `inboxMovePlan` (pipeline), `inboxFind`,
`setInboxHidden`, `noteDownload` (dl_origin), `moveFile`, `resolveMoveDest`, `inboxDir`; also `markSeen`,
`setEdit` (/api/edit).

## R2 store.ts (djhq.db)

SQLite via `node:sqlite` `DatabaseSync`, rollback journal, synchronous FULL, exclusive locking
(`db_in_use`). Tables: `meta`, `kv` (other top-level STATE keys as JSON), `prefs`, `libraries`, `tracks`,
and one table per map in `MAPS`. Maps not in `MAPS` (history, rejected, no_sc, …) are stored whole in `kv`.
`save(state)` diffs against an in-memory string shadow and writes only changed rows in one transaction.
`open()` imports legacy state.json/prefs.json once; damaged DB moved aside (`djhq.db.unreadable-*`);
`snapshot(dst)`; pre-upgrade snapshots in `<data>/backups/`. A new migration = new `vN` function +
`SCHEMA_VERSION`. This computer's id for sync: `machineId()`/`machineInfo()` (UUID in `meta`, with hostname,
platform and `hardwareKey()`, a hash of the OS's machine id: a data dir copied to another computer is
noticed → "new computer"). Test knobs `DJHQ_TEST_FAIL_COMMIT`, `DJHQ_TEST_FAIL_IMPORT`, `DJHQ_MACHINE_HW`.

## R3 server.ts routes

GET: `/` (index.html), `/api/state` (buildView), `/api/prefs`, `/api/update`, `/addons/<id>/ui.js|ui.css`,
`/api/sync/status`, `/api/sync/conflicts`, `/api/do-all/status`, `/api/collection/availability`,
`/api/sync/audio-conflicts`, `/api/tag/progress` (`TAG_RUN`), `/api/bandcamp/progress`, `/api/state/raw`,
`/api/config/export`, `/api/cover?path=` (embedded cover, `allowedDirs` only), `/api/file?path=` (preview
stream with Range; `.m4a` → `core.previewAs` WAV; AIFF as `audio/wav` via `aifAsWav`), `/api/app` (version,
platform, arch, packaged, sc, updater, do_all, dev_mode, addons, access), static `web/` files.

POST (wrapper in brackets; r = route, i = idle, d = direct):
- `prefs` (not queued) · `sc/<action>` scRoute: show, hide, bounds, keys, nav, player, signout, status
  (d), add/remove/like/likes (queued inside)
- `sync/status|detect|check|enable|join/plan|join/probe|join/apply|now|disable|conflicts|conflicts/resolve|
  private-links|new-computer|roots/map` (syncRoute) · `sync/audio-conflicts/resolve` (i)
- `refresh` (r) · `rescan` (r) · `tag` / `art` / `convert` / `aiff` (every-file runs: tagIdle + pipeline
  check + `claimTagRun`, then r) · `aiff/rekordbox` remapExport · `restore`, `clean-backups` (i) ·
  `library` (r; `set_dir` refused during runs) · `device`, `settings` (r)
- `do-all/detect|start|access` (doAll) · `do-all/control` (d) · `update/check` (d) · `update/install`
- `collection` (r + watch.sync) · `collection/view` (r) · `move-targets` (d) · `rekordbox` (d, rekordbox.op)
- `override`, `edit`, `assign`, `no-sc` (r) · `keys` (d) · `keys/set` (i) · `track` (d) ·
  `track/cues`, `track/grid` (r) · `track/rb-write`, `track/phrases` (i) · `track/xml` (r) ·
  `peaks`, `peaks/fine`, `track/grid-detect` (d, `allowedDirs` only)
- `collection/delete` (i) · `history`, `undo` (r) · `rename` (preview r, run i) · `dl-dead` (r, then
  `bandcamp.start`) · `seen`, `find`, `found`, `find-all` (r)
- `access/unlock|check|remove` (d) · `access/restart` · `fetch-link` (d) · `free-download/stop` ·
  `bandcamp/start|find` (d) · `bandcamp/reject` (r) · `buy-lookup` (d, `core.scBuyLookup`)
- `inbox`, `inbox-move`, `inbox-find`, `inbox/hide`, `inbox-move-all`, `export-xml`, `cue-fix` (r)
- `config/export-info` (r) · `config/export` (save dialog) · `state/raw` (save dialog) ·
  `config/import/plan` (pick or text) · `config/import/probe` (d) · `config/import/apply` (r + watch.sync)
- `reveal` (only `rekordboxXmlPath()`, `cuesXmlPath()`, the last saved config, or an existing file under a
  collection root, else 400 `reveal_not_exported`) · `pick-file` (`PICK_KINDS`) · `pick-folder`
- `/api/addon/<id>/<name>` → `addons.route` (d)

## R4 rekordbox.ts (master.db bridge)

master.db is SQLCipher-encrypted; driver `better-sqlite3-multiple-ciphers` loaded lazily (`loadDriver`,
null if missing), key de-obfuscated by `dbKey()`. `masterDbPath()` (`DJHQ_RB_DB` override when
unpackaged), `openDb(readonly)` (callers currently open read-write), `checkSchema` (djmdContent columns). Writes only while rekordbox isn't
running (`isRunning`), after `backupMaster()` once per session (`<data>/rekordbox-backups/`, keep 5;
`restoreBackup`). `runningState()` → true/false/null (check failed); `assertClosed()` guards every write
(codes `rb_running`, `rb_check_failed`). `addPaths` = INSERT into `djmdContent` (pyrekordbox add_content
fields, `djmdDevice`, `djmdMenuItems` usn); `renamePaths` = UPDATE FolderPath. Queue: `queueAdd`/`queueRename`
(wired in `init()` via `core.setRbHook` / `setRbRenameHook`), persisted in `settings.rekordbox.pending`/
`renames`; `scheduleSweep` → `sweep(manual)` (errors `rb_off`, `rb_running`). `op(data)` (POST
/api/rekordbox): status|set|flush|add|restore|sync_set|sync; `add` = `addOne(path)` (codes `rb_add_gone`,
`rb_add_format`). Cues: `writeCues` / `undoCues`; phrases: `writePhrases` / `undoPhrases` (ANLZ .EXT via
phrases.ts). Tables touched: djmdContent, djmdDevice, djmdMenuItems, djmdCue. `analysis()` reads
djmdContent ⨝ djmdKey for the Keys page (key ScaleName, BPM/100 by `core.rbPathKey(FolderPath)`), cached by
master.db size+mtime. Periodic sync (`settings.rekordbox.sync_min` 1|5|15|30): `syncNow` copies master.db
with master.db-wal to `<data>/rekordbox-sync/master.db` (checkpoint on the copy; skipped while a -journal
has data or either file changed during the copy); every read (`analysis`, `trackInfo`) goes through
`readPath()`; `afterWrite()` refreshes the copy. `trackInfo(p, hint)` also lists `others`: the same
recording under other paths, with their cues ("Take these cues"). Keys page polls status (`kRbWatch`) and
reloads on a new `sync.n`.

## R5 Sync between computers

Settings, playlists and file records kept the same on several computers through "DJ HQ Sync/" in a folder
the user's cloud drive syncs. Start with `docs/cloud-sync-core.md` (documents, path keys, resolver, merge),
`docs/cloud-sync-api.md` (HTTP contract, error codes), `docs/cloud-sync-music.md`, `docs/cloud-sync-ui.md`.

```
src/sync.ts        the engine: runRound = A read (async, time-limited, outside the queue) → B merge + apply in ONE
                   synchronous block inside the server queue (moves journal first, then per doc a 3-way merge with the
                   base its lineage picks; one core.replaceState after backupBeforeSync) → C write (atomic, read back)
                   + machines/<id>. Triggers: start, a save (debounce 5 s, max 60 s), Sync now, focus, 45 s stat poll,
                   fs.watch hint, a bounded flush on quit. Differences queue (QItem: conflicts()/resolve(); the other
                   side's writer kept while its value is unchanged), status(), enable, joinPlan/joinProbe/joinApply,
                   disable (removeOwnFiles: only DJ HQ's files), rootsMap, privateLinks, newComputer, resolveKey
                   (ALIASES ?? keyPath), publishMoves. Per computer: <data>/sync-base/ (config.json, base + lineage +
                   carry per doc, aliases.json, moves.json), <data>/sync-conflicts/ (queue.json, merged copies)
src/syncdir.ts     ALL I/O of the sync folder through an injectable SyncFs (nodeSyncFs; tests: memFs): async with time
                   limits (placeholders can hang), envelopes {doc, format_version, rev, writer, written_at, sha256, data},
                   writeDoc temp → rename (retried on EBUSY/EPERM/EACCES) → read back, manifest djhq-sync.json
                   (min_reader/min_writer), listFolder (docs, conflict copies, stubs, temps), fileAvailability
src/syncdocs.ts    codec state ⇄ docs: shared/settings|collection|tracks|files|moves, shared/playlists/<uid>,
                   machines/<id>; validateDoc; path keys "@<root uid>/<rel>" ("/", NFC): pathKey/keyPath/relUnder/
                   cmpPath take `platform` (path.win32 vs posix; caseless on win32/darwin; keyPath null on win32 for
                   names Windows can't hold); resolveKeys works from folder listings (aliases → core.matchKeys in its
                   folder → name/stem across roots with size/length hints → dormant); applyDoc; autoResolve; proposeRoot
src/syncmerge.ts   pure 3-way merge per record (canonical JSON, flatten, merge3; `foreign` passes unknown records on)
src/cloudroots.ts  cloud drive folders per OS (RULES, injected fs/env), CloudRef {provider, rel}, proposeRootPath,
                   checkSyncFolder, within(inner, outer, platform)
src/syncmusic.ts   music in cloud folders via core.setSyncHooks / fileLease: a lease per root for every file-changing
                   op (423 sync_locked), availability()/cloudOnlyCounts(), moves out (publishMoves) and in
                   (applyRemoteMoves: paths respelled as this computer has them; a case-only rename waits for the new
                   spelling; pending ≤ 7 days in <data>/sync-music.json), audio conflict copies (resolveAudioConflicts)
src/synclock.ts    LeaseManager: one claim file per computer, locks/<root uid>.<machine id>.json (settle, renew, ttl, linger)
src/syncfiles.ts   pure: statAvailability (no blocks ⇒ only in the cloud), moves journal (appendMoves, collapsePairs,
                   remapRecords: exact-key maps), findConflictCopies (name patterns per drive)
src/syncaddon.ts   an addon's shared store (host.shared, host API 1.2), synced as shared/addon-<id>.json
src/doccheck.ts    checks shared by config import and sync: relKeyOk, links, isPrivateLink/scrubSecrets
src/uid.ts         newUid (16 hex) for roots and libraries; machine ids are UUIDs (store.machineId)
web/sync.js        the whole sync UI: status poll, notes (app.js safetyNotesHtml → syncNotesHtml), Settings card
                   (syncSettingsCard), Collection parts (syncRootTags, syncCollHtml), set-up/join wizard (syncSetup,
                   syncJoin, syncWiz*), differences (syncReview, syncCfValHtml), syncStop, syncAudioReview, syncLocked
```

## R6 web shell and pages

- **app.js**: `DATA` (last view; every mutating call returns a fresh one — assign `DATA = v; render()`),
  `PAGE`, `Q` (search), `PAGES` (page contract documented at the top of app.js: title, sub, actions, tools,
  body(q), search, after, onShow, onHide, onCover, toast), `NAV` (sidebar entries; label keys
  `app.nav.*`, `when`, `count`, `kind`), `go(page)`, `render()`, `api(path, body?)` (POST when body given;
  throws Error with `.code/.vars` on `{error}`), `toast(msg, isErr, ms, action)`, `undoAction(refs)` (toast
  Undo button), `undoRefs`, `openHistory`, `undoChip(last_undo)`, `revealItem(path)` (null unless
  `DATA.can_reveal`), `tagOne`, `showMenu`, `showPopover`, `modal`, `dialog`, `uiConfirm`, Tasks panel
  `qTask`/`qRender` (paints coalesced per frame; `qPaint` replaces only changed rows, keeps scroll)/`qRetryAll`, icons: `PATHS` (lucide paths) + `icon(name, cls)` + `I.<name>` proxy, helpers `$`, `esc`,
  `shortPath`, `fileNameHtml`, `badge`, `noteHtml`, `emptyHtml`, `spin`.
- **Collection page**: web/pages/extras.js (`PAGES.collection`, `COLL` = last /api/collection/view,
  `loadCollection({quiet})`, rows `exRow`, `openFind`, `markNoSc`, `coDelete`, `findAll`); strings
  `coll.*` in lang/*/collection.js and `extras.*` in lang/*/extras.js. After an Undo the shell reloads
  COLL if present.
- **player.js**: `PLAYER` state, `playFile(path, label, sub)`, `playBtn`, `togglePlay`, `stopPlayer`,
  `plSeekTo(secs)`; local files via `/api/file?path=`, SoundCloud via the Discover view. Queue for files:
  `plSetQueue({paths, info(p), open(p)})` (a page hands its list over), `plStep(±1)`, `plQueueMenu`,
  `plMediaKeys` (system media keys); Alt+←/→ prev/next, Alt+↑ or right-click on the bar = queue menu.
- **i18n.js**: `I18N.add(lang, area, obj)` (nested → dotted keys; `{one,few,many,other}` = plural),
  `t(key, vars)` (plain), `th` (safe html, only `<b><i><kbd><br>`), `tn/tnh(key, n, vars)` (plural),
  `I18N.num/time/date/list/bytes`, `I18N.has`, `I18N.lang`; errors: `errText(e, area)`, `errHtml`,
  `errLine(item)` look up `<area>.code.<code>`, `err.<code>`, `doall.code.*`, `config.code.*`, falling back
  to the English text. Never call `t()` at a script's top level.
- **shortcuts.js**: `KB_DEF` (id, default combo `'Alt+Shift+KeyL'` = mods + `e.code`, ctx), user keys in
  `PREFS.keys`, `kbIs/kbFind/kbNote` for handlers, `kbText/kbKbd` for hints (`{k_cue_loop}` in any dictionary
  string), the Settings editor (piano for note letters, swap on clash). New key? add it to `KB_DEF`, never
  hard-code `e.key`.

## R7 Track analysis page (`keys`)

web/pages/keys.js, keys.css, lang/*/keys.js; cue part web/pages/cues.js; phrase part web/pages/phrases.js.
Nav `keys` (Crate). Two tabs, Key (piano) and Grid & cues (`kpTab`, localStorage `djhq.keys.tab`), rendered as the
page's `sub` (beside the h2). Body class `pg-keys` (onShow/onHide) hides the bottom player bar: the deck plays.
Layout `.ka`: work column `.ka-work` (own scroll; sticky deck slot at top) + list aside on the right on both tabs,
from POST /api/keys (rows show tag title/artist via `kTrack`, key, BPM; filters all|nokey, plus differ|rb|norb only
when `KEYS.rb.on` — `kStates`); the filtered list is handed to the player's queue (`plSetQueue`, `KP.order`).
`kpBuild()` builds three persistent elements once: `KP.deckEl` (head with cover/chips/◀ n/N ▶/? help popover, waveform
with View menu `kpViewMenu` + zoom overlay, transport with BAR readout `#kp-bar`), `KP.el` (Key tab: three key cards
`#kp-compare`, piano bar, step tabs `KP.step` 1|2|3|m via `kpSteps`/`kpStepTo`; on step m piano clicks mark notes;
computer letters shown only while typing, `kpTyping`) and `KP.cueEl` (= `#kc`, filled by `kcRender`: pads, memory
list, loop/jump/quantize card, grid card with `KC.grid` disclosure, sticky save bar `.kc-save`); `kq(sel)` searches
all three. Re-appended into the mounts on every render (keeps piano and player state).
Plays through the global player (`playFile`, `PLAYER.audio`, `kpAudio()`); waveform canvases redrawn in a
rAF loop while the page is shown (`kpLoop`), detail = 12 s around the play head; Loop 8 s. Piano = the "Ear
Piano" artifact ported (Web Audio, own context). Page keys: piano A…', W E T Y U O P, Z/X, Tab, Q drone,
[ ] prima, Enter, M, 1/2; Space and ←/→ stay the player's. Note naming styles: pl, us, hy(brid), both.
**Cues** (web/pages/cues.js, `KC`; a switch on top shows Cues & loops or Grid, `kcPart`, localStorage `djhq.keys.part`; the loop / jump / quantize card is moved into the deck's `#kp-cuebar` under the transport): hot cues A–H + memory cues (loops when `out`), a description (`comment`) per
cue, quantize (1/4, 1/2, 1 beat, bar), beat loops, `kcAuto` (a memory loop's auto switch), beat jump with sizes
`KC_JUMPS` (1…32 beats, 16/32 bars) remembered in localStorage `djhq.keys.jump`; keys with Shift/Alt only
(hot cue keys `hot.0…7` default Alt+1…8 and memory `cue.memory`, each deleted with its own modifier `mod.hotDel`/`mod.memDel` — `kbHot`/`kbMem`/`kbDerived` in shortcuts.js; Alt+L, Alt+[ ], Alt+Q, Alt+T, Alt+K, Alt+−/=, Shift+←/→ jump, Shift+↑/↓ and Shift+[ ] jump size)
so the piano keeps the letters. Grid: rekordbox's ANLZ beats (read-only) else `core.guessGrid` (in `peaks().auto`) or one set by hand
(`STATE.grids`). Drafts in `STATE.cues`. Routes: `/api/track` (trackOf), `/api/track/cues`, `/api/track/grid`,
`/api/track/rb-write` (rekordbox.writeCues: rekordbox closed — a failed running check blocks too —, backup once per
session; row-level: a cue already there (kind, in, out, comment) keeps its row and every column, only its colour may
change; unwanted rows DELETEd (rekordbox leaves no rb_local_deleted rows), new ones inserted as rekordbox writes them
(0 not NULL, '' comment, InFrame = floor(ms*150/1000)), new hot cues get the pad colour; unmodelled Kinds untouched;
Kind 0 = memory, 1,2,3,5,6,7,8,9 = A–H; a memory loop's `active` (one per track, the "auto" switch on its chip)
= ActiveLoop 1, changed in place, armed as KP.loop when the track loads. Cues show in two banks: Hot cue A–H and Memory cue 1–10
(KC_MEM_MAX = 10 added from DJ HQ; more read from rekordbox are still shown and kept). Undo type `rbcues` with `rows` = rekordbox.undoCues: deleted rows back with
every column, inserted removed, colours back; refused if any row changed since),
`/api/track/xml` (exportCuesXml → `<DATA_DIR>/rekordbox-cues.xml`, POSITION_MARK with Red/Green/Blue + TEMPO for
unanalysed files or a hand grid). Grid priority: hand > rekordbox ANLZ > guess. Colours: DJ HQ's `color` (#hex: shown,
xml); rekordbox's own `rb_color` [Color, ColorTableIndex] read and written back unchanged; a new cue gets the colour
this user's rekordbox uses most for that Kind (`slotColor`); Settings `cue_autosave`: `kcAutoSoon` writes the open file's cues 1.5 s after a change (`kcAutoRun`, retries every 15 s while rekordbox runs), only for files rekordbox has — the ColorTableIndex→RGB table is unknown, so DJ HQ
colours never go into the database. Settings `cue_view` color|classic, `cue_colors` (8 hex). Close-up zoom
`KP.zoom` 0.1–48 s (≤ 6 s draws `/api/peaks/fine`, 1 ms bins from the cached 8 kHz audio; only files up to
`FINE_MAX_S` = 20 min, else `fine_too_long`); `/api/track/grid-detect` {path, from} detects on a ~40 s window from
the play head (so long files work too) (tempo from the <1.5 kHz onsets, beat phase from the >2 kHz click);
Narrow/Widen keep the beat at the play head; metronome `kcTick` from kpLoop; tap tempo; drag grid.
**Phrases** (web/pages/phrases.js, `kph*`, a third part of the `kcPart` switch, `'phr'`): rekordbox's phrase
analysis (PSSI in the ANLZ `.EXT` file, read by src/phrases.ts `readPhrases`) as a band on the overview and a tint
on the close-up; edits where phrases start and which merge, saved straight into rekordbox's file via
POST /api/track/phrases (`core.rbWritePhrases` → `rekordbox.writePhrases`: rekordbox closed, old file backed up,
Undo type `rbphrases` → `rekordbox.undoPhrases`). Phrase starts are beats of rekordbox's own grid.
