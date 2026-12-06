# DJ HQ — project notes for Claude

Electron + Node/TypeScript desktop app for DJs (macOS, Windows, Linux). It reconciles SoundCloud
playlists with a local music collection: matches files to tracks, finds downloads (free DL, Bandcamp,
Downloads inbox), tags files for rekordbox (bit-perfect, MD5-verified), converts formats for Pioneer
players, exports rekordbox XML and writes moved-in files straight into rekordbox's master.db.
Pages: New, Discover, Likes, Missing, Inbox (Downloads), All/Have, Collection, Prepare, Do everything,
Settings. Every change of a track/file is in a per-item history with Undo.

**GitHub repo: `Banneh/dj-hq`** (public; remote `dj-hq` in the main checkout, whose folder is still
`playlist-app/`). It moved from `Banneh/playlist-app`, which stays as the old update channel during the
transition (see "Repo move" under Build, run, test). Push branches and `main` to both remotes while it lasts.

Use this file as the map; open the cited file/function instead of re-reading the codebase.
Line numbers drift: search by function name (`/usr/bin/grep -n "function name" src/core.ts`).
For "where/how does X work" questions, the `djhq-explorer` subagent (.claude/agents/) starts from here.

## Working rules (from experience)

Workspace-wide rules (git, release and website policy) are in `../AGENTS.md`; read it too. Agent rules live in `AGENTS.md`; `CLAUDE.md` only imports it (`@AGENTS.md`).

- **Reply to the user in Polish**, with correct diacritics (ą ć ę ł ń ó ś ź ż). Code, comments and
  commit messages stay English.
- **Always cross-platform.** No mac-only APIs or paths in shared code. Platform specifics go behind an
  interface (src/extapps.ts has macOS and Windows implementations). Show in folder = Electron
  `shell.showItemInFolder` (src/main.ts, passed as `opts.reveal`); headless has none, so the view's
  `DATA.can_reveal` is false and `revealItem()` returns null.
- **A confirmed no-op must not create an Undo.** Actions log a snapshot (`logSnap`) and answer through
  `answerWith(ref)`; `keptRef` drops the history line when the records are unchanged and the answer
  carries `unchanged: true` instead of `undo_ref`. New actions must follow the same pattern.
- **Every UI string in both languages**: web/lang/en/*.js and web/lang/pl/*.js (same keys).
- Shell: the `grep` alias is broken in the user's zsh → use `/usr/bin/grep`. zsh quirks: quote globs and
  `?`/`[]` in URLs, no `**` without setopt, `for f in …; do …; done` loops with ffmpeg need `-nostdin`.
- **Git: local branches in the main checkout** `/Users/janbany/source/DJ-Apps/playlist-app`; worktrees only
  when several agents share the repo at once (there `npm install` scripts are blocked — ffmpeg-static
  download — so `node_modules` may lack binaries; don't run `npm install` in a worktree). Betas are built
  only in the main checkout. Merge to `main` only when the user asks.
- Never touch the user's real music files in tests. Make synthetic audio with
  `node_modules/ffmpeg-static/ffmpeg -nostdin -f lavfi -i "sine=f=440:d=30" …`.
- The user's collection keys are mostly Camelot ("8A"); key parsing must accept every notation
  (src/keys.ts `parseKey`/`formatKey`, mirrored as `kParse`/`kFormat` in web/pages/keys.js).

## Build, run, test

| Command | What |
| --- | --- |
| `npm run build` | `tsc` src/ → dist/ (prebuild wipes dist/). No bundler; web/ has no build step |
| `npm start` | build + Electron |
| `npm run headless` | build + `node dist/server.js` on http://localhost:8765 |
| `npm run test:match` | scripts/test-match.js: offline checks of `matchFiles` / Check-file doubts (fresh temp state) |
| `npm run test:access` | scripts/test-access.js (access key / addon build) |
| `npm run test:shortcuts` | scripts/test-shortcuts.js: stored key format (Mod), matching, editor warnings, per injected OS |
| `npm run test:sync` | scripts/test-sync.js: sync core offline (merge, sync folder I/O on memFs, codec, resolver, cloud folder detection; every OS's paths via injected `platform`) |
| `npm run test:sync-music` | scripts/test-sync-music.js: music folders in a cloud drive (leases in virtual time, availability, moves, conflict copies) |
| `npm run test:sync-int` | scripts/test-sync-int.js: two headless servers on a pretend cloud drive (scripts/lib/fake-cloud.js), via /api/sync/* |
| `npm run test:sync-e2e` | scripts/test-sync-e2e.js: the same with the music in the drive (scripts/lib/sync-world.js); asserts nothing is lost |
| `npm run test:updater` | scripts/test-updater.js: update feed order (dj-hq → playlist-app fallback, DJHQ_UPDATE_FEED alone) with stand-in electron/electron-updater |
| `npm run test:sync-ui` | scripts/test-sync-ui.js: web/sync.js in a node vm + fake DOM against scripts/lib/sync-mock.js; en/pl key parity |
| `npm run screens` | scripts/screenshots.js: README screenshots from a synthetic home (scripts/sample-home.js) |
| `npm run screens:sync` · `screens:sync-e2e` | sync UI screenshots for review (mock routes · two real engines, en/pl × light/dark) → `review-screens/` (git-ignored) |

CI: .github/workflows/test.yml (merges to main + `gh workflow run test.yml --ref <branch>`) builds and runs the offline
suites on macOS, Windows and Linux; release.yml builds releases from tags.

**Repo move (Banneh/playlist-app → Banneh/dj-hq), transition:**
- Releases are built and published only in `Banneh/dj-hq` (`package.json` `build.publish` → dj-hq;
  every release.yml job has `if: github.repository == 'Banneh/dj-hq'`, so the old repo's copy of the
  workflow never builds or publishes).
- DJ HQ ≤ 3.8.0 only checks `Banneh/playlist-app` for updates, so release.yml's `mirror-legacy` job (after
  all builds and `mac-update-info`) pushes the tag to playlist-app (`git push` with the commit) and copies
  the release there: title, notes, pre-release flag, every asset incl. `latest*.yml` and blockmaps. It
  needs the secret `LEGACY_REPO_TOKEN` in Banneh/dj-hq (fine-grained PAT, repo Banneh/playlist-app only,
  Contents + Workflows read/write); without it the job only prints a notice. Re-run just the copy for a
  finished release: `gh workflow run release.yml -R Banneh/dj-hq --ref vX -f mirror_only=true`.
  Notes edited on the dj-hq release later are not copied unless the mirror is run again.
- Newer apps check dj-hq first and fall back to playlist-app for that check when dj-hq fails (error, 404,
  no release, no latest*.yml): src/updatefeed.ts (`PRIMARY_FEED`, `LEGACY_FEED`; set `LEGACY_FEED` to
  null to end the fallback), logged as `[update] checked github Banneh/…`. The page's own fallback
  (`checkGithub` in web/app.js) asks `RELEASES_APIS` in the same order.
- Banneh/dj-hq needs the 5 signing secrets too: `APPLE_API_ISSUER`, `APPLE_API_KEY_ID`, `APPLE_API_KEY_P8`,
  `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD` (without them the Macs are ad-hoc signed and can't update).
- Ending the transition: drop `LEGACY_FEED` + the second `RELEASES_APIS` line, the `mirror-legacy` job and
  `mirror_only` input, and this section.

**Beta build (mac, in the main checkout):**
`npm run build && CSC_NAME="Jan Bany (9K3JNU368V)" npx electron-builder --mac --publish never -c.extraMetadata.version=X.Y.Z-beta.N`
→ `release/DJ-HQ-<ver>-mac-arm64.dmg` (+ `.zip`). Signed with the Developer ID from the login keychain
(not notarized: the first open asks "Open anyway"), so Squirrel.Mac accepts the next release as its update; an
ad-hoc signed beta (`CSC_IDENTITY_AUTO_DISCOVERY=false`) can never update itself. X.Y.Z = the version the beta
leads to: the release X.Y.Z is then newer (semver) and every beta user is offered it. The beta must be
installed over /Applications/DJ HQ.app (a copy run from the dmg can't replace itself). First eject the
previous beta (`hdiutil detach` any mounted `/Volumes/DJ HQ*`) and delete older beta dmgs from `release/`:
only the newest beta stays.

**Releasing** (on the release branch, main checkout):
1. What's new: `NEWS` in web/news.js + strings in web/lang/{en,pl}/news.js.
2. `npm version X --no-git-tag-version --ignore-scripts` (package.json + package-lock.json).
3. README.md + README.pl.md.
4. `npm run build && npm run test:match`.
5. Commit "Version X: …", then ALWAYS fast-forward `main` to it and push `main` BEFORE tagging.
6. `git tag vX && git push dj-hq vX` (the release is cut in Banneh/dj-hq; push `main` to both remotes first)
   → .github/workflows/release.yml builds mac arm64/x64 dmg, AppImage, exe, publishes and mirrors the
   release to Banneh/playlist-app. `gh run watch -R Banneh/dj-hq`, then `gh release view vX -R Banneh/dj-hq`
   and `gh release view vX -R Banneh/playlist-app` (both must list every file incl. latest*.yml).
7. Website (../dj-hq-site, EN `index.html` + PL `pl/index.html`): patch (x.y.Z): update only What's
   new (`<section class="new">`); minor/major: ASK the user how far to update it, with variants (What's
   new only / text updates / new chapter or screenshots) and a recommendation (golden rule, ../AGENTS.md). Push it only AFTER the release
   build has finished and its files are on the release. Private addon changes never go on the site.
   Screenshots only from the synthetic sample home (scripts/sample-home.js).

**Headless testing against real-shaped data:**
- Live data dir: `~/Library/Application Support/DJ HQ/` (Electron `userData`). `djhq.db` is opened in
  exclusive lock mode while the app runs (`db_in_use`) → `cp -R` the dir to a temp copy and use the COPY.
- `DJHQ_DATA_DIR=<copy> DJHQ_PORT=8799 node dist/server.js`. Without `DJHQ_DATA_DIR` the data dir is the
  repo root (`path.resolve(__dirname, "..")`), both headless and unpackaged Electron.
- Requests: `Host` must be `127.0.0.1:<port>`/`localhost:<port>`; POST needs
  `Content-Type: application/json` (else 415) and no foreign `Origin`. From node:
  `await (await fetch("http://127.0.0.1:8799/api/collection/view", {method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"})).json()`.
- Errors come back as `{error, code?, vars?}` with HTTP 500.
- Other env: `DJHQ_RB_DB` (master.db path, unpackaged only), `DJHQ_FAKE_APPS` (stand-in PN/MIK),
  `DJHQ_PIPE_POLL_MS`, `DJHQ_TEST_*` (store failure injection), `DJHQ_ADDON_*`, `DJHQ_SCREENS_*`; sync:
  `DJHQ_SYNC_*` (timings, `LEASE_TIMING`, `LOG`, `MACHINE_NAME`, `TEST_HANG_FILE`), `DJHQ_CLOUD_ROOTS` (stand-in cloud
  drives), `DJHQ_MACHINE_HW` (stand-in hardware id). A packaged app ignores all of these.
- Node ≥ 22.13 (headless uses built-in `node:sqlite`).

## Layout

```
src/main.ts        Electron entry: data dir, single-instance lock, window, Discover WebContentsView
                   (session persist:soundcloud), dialogs (pickFolder/pickFile/saveFile), reveal, addons dir
src/server.ts      HTTP server: static web/, JSON API, request queue; standalone when run directly
src/core.ts        ~5.5k lines: state + everything the API does (sections below)
src/store.ts       djhq.db (node:sqlite): row diff save, schema, state.json import, snapshots. ALL SQL lives here
src/id3.ts         ID3v2.3/2.4 reader (key, PN marker), v2.3 UTF-16 builder carrying other frames, RIFF/AIFF chunks
src/keys.ts        musical keys: parseKey (Camelot, Open Key, Am/F#m/Bbmaj/Fis-moll) and formatKey
src/rekordbox.ts   master.db bridge (SQLCipher): add moved-in files, rename paths, backups
src/rbxml.ts       merge tracks/keys into the user's own rekordbox XML as text (Do everything)
src/aiff.ts        remap a rekordbox collection export after WAV→AIFF / folder moves (remapExport)
src/aifplay.ts     aifAsWav: stream an AIFF as WAV for the preview player
src/cuefix.ts      MIK cue points one beat late → fix from rekordbox ANLZ beatgrids (/api/cue-fix)
src/pipeline.ts    "Do everything" job (move → tag → Platinum Notes → Mixed In Key → XML), outside the queue
src/extapps.ts     PN / MIK detection, launch, quit (macOS + Windows implementations)
src/bandcamp.ts    Bandcamp lookup over HTTP (bandcamp.RUN progress)
src/directdl.ts    Drive / Dropbox / direct audio / SoundCloud download button fetches; dlstop.ts = Stop all
src/config.ts      configuration export/import (.djhq.json), import plan/probe/apply
src/watch.ts       fs.watch on collection roots → core.collDirty(); sync() after collection changes
src/zip.ts         minimal zip reader (inbox zips)
src/lang.ts        the few main-process strings (dialogs) in en/pl
src/updater.ts     the app's own updates (electron-updater, packaged only): GET /api/update, POST /api/update/check|install;
                   feeds and their order in src/updatefeed.ts (dj-hq, fallback playlist-app; checkFeeds);
                   mac needs the Developer ID signature + the zip target; CI merges the two Macs' latest-mac.yml
                   (scripts/merge-mac-yml.js). DJHQ_UPDATE_FEED = a local generic feed for testing. Careful: after
                   "Restart and update" the relaunched app has none of the test's env vars (real data dir!)
src/access.ts, addons.ts, partitions.ts   access key, signed addon loader, session partitions
src/sync*.ts, cloudroots.ts, doccheck.ts, uid.ts   sync between computers through a cloud folder (section below)
src/shortcuts.ts   stored shortcut format 2: "Mod" = Cmd on a Mac, Ctrl elsewhere; migrateKeys (core.migrateKeyPrefs at init)
web/index.html     loads css, i18n.js, every lang/en then lang/pl file, app.js, pages, player.js, then boot()
web/app.js         shell: DATA, PAGES, NAV, go(), api(), toast, menus/dialogs, queue, history/Undo, theme
web/i18n.js        I18N runtime; web/lang/{en,pl}/<area>.js strings
web/player.js      preview player bar
web/shortcuts.js   keyboard shortcuts: KB_DEF (id, default combo 'Alt+Shift+KeyL' = mods + e.code, ctx), user keys in
                   PREFS.keys, kbIs/kbFind/kbNote for handlers, kbText/kbKbd for hints ({k_cue_loop} in any dictionary
                   string), the Settings editor (piano for note letters, swap on clash); Discover's keys go to the
                   SoundCloud page via POST /api/sc/keys → ScView.setKeys (main.ts). New key? add it to KB_DEF, never hard-code e.key
web/pages/*.js     pages (+ .css). Collection page = pages/extras.js (PAGES.collection)
web/guide.js, tour.js, demo.js, news.js, addons.js   Guide panel, tour + sample data, What's new, addon UI
web/sync.js        the sync UI (+ sync.css, lang/*/sync.js), section below
scripts/           test-*.js (table above), screenshots.js, review-screens.js, screens-sync*.js, sample-home.js,
                   lib/ (fake-cloud.js, sync-world.js, sync-mock.js), afterPack.js/beforePack.js (packaging), mac-l10n,
                   entitlements.plist, windows-probe.ps1
docs/cloud-sync-*.md   the sync's detailed maps: core, api (HTTP contract + error codes), music, ui
README.md / README.pl.md   user manual; README "Technical details" has an HTTP API table (may lag the code)
```

## core.ts map (sections are `// ---------------- name ----------------` comments)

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
  → `migrateToCollection()` (one-time: library folders → collection roots).
- `saveState()` → `store.save(STATE)` (diffs rows; no-op while `SAVE_BLOCKED`). `replaceState` (import),
  `writeFileAtomic`, `getPrefs/setPrefs`, `backupDb`.
- `appError(code, text, vars?)` → Error with stable `code`; `errItem(name, e)` → `ErrorItem` for per-file
  error lists (`*_report.error_items`). Every code needs a string in web/lang/{en,pl}/err.js (or an
  area's `code.*`); the UI resolves it with `errText` (see i18n).
- Settings: `getSettings()`, `setSettings(data)` (POST /api/settings; do_all via `patchDoAll`),
  `doAllStatus`, `convertRules`, `allowedDirs()` (collection roots + inbox: what /api/file may serve).
- `activeLib()`, `libName()`, `requireLib()` (throws `no_library`).

**the collection** — `collection()`, `collRoots()`, `rootOf(p)` (deepest root), `rootRelKey(p)` →
`"@r1/rel/path"` (backup keys), `backupKeyPath`, `collDisplay(p)` (rel path, root name prefixed when >1
root). Root ops: `collectionOp` (POST /api/collection: add_root, remove_root, subfolders, set_move_target,
rescan), `addRoot`, `moveTargets`, `moveDest`.

**soundcloud / account / likes** — `fetchPlaylist`, `readPlaylist`, `trackFromApi`, `scrapeClientId`,
`withClientId`; Discover (`scMe`, `scNow`, `scCanWrite`, `scSetInPlaylist`, `ScTransport` via
`setScTransport` so api-v2 calls run inside the logged-in page); likes (`scSetLiked`, `scLikesCheck`).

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
`stemKey(key)` (rule E: extension-less NFC lowercase — "X.wav" ≡ "x.AIF"), `moveRecords`/`renameRecords`/
`followRenamed` (records follow renamed files), `matchFiles` (the auto-matcher; `MATCH_DOUBT` thresholds →
"Check file"), `sameRecording(a,b)` (same stem or norm name, dur ±2 s), `betterFile(a,b,cur,aiffFirst)`
(lossless > lossy, PCM > FLAC/ALAC, higher res, keep current, AIFF if aiff_auto), `COPY_MARK`
(" (2)", " copy"), `trackMatchNames`, `matchLib`.

**purchase / free-download links** — `extractLinks`, `classify`, `trackLinks`, `linksOf`, `isPresave`,
`directKind`, `scCardSeen`, `scDownloadUrl`, Bandcamp hooks (`bandcampWanted/Found/Reject`).

**tagging & conversion** — `audioMd5(p)` (ffmpeg `-c copy -f md5`: MD5 of stored packets, not decoded
audio), `writeTags(p, artist, title, genre, same?)` (temp `p.tmp.<ext>` → verify MD5 → rename; WAV gets
INFO + `id3 ` chunk, AIFF `ID3 ` chunk, MP3 leading tag, all via `mergedTag` = id3.ts `buildId3v23` with
`carriedFrames` so MIK key, PN marker, GEOB, COMM, cover survive; flac/m4a/ogg native tags),
`keepFileMeta` (mode, birthtime, xattrs). Cover art: `fetchArt`, `writePicture`, `artCounts`.

**view** — `backupDir(lib)` = `<DATA_DIR>/originals/<lib.id>/`; `originals/<lib>/replaced/` holds
replaced MP3s, deleted files, AIFFs undone. `backupEntries`, `backupKeyFor(p)` (`@rN/rel` or `@@/base`),
`aiffOfBackup`, `restorable(lib)`, `restorableCount`.

**rule E** (extension does not matter) — `stemKey`, `moveRecords`, `renameRecords`, `matchKeys`,
`listAudioKeys`, `matchFiles`.

**duplicates** — fingerprint of 3×15 s windows (25/50/75 %), 3 bands, 50 ms frames: `FP_SR, FP_FRAME,
FP_WIN, FP_LAG, FP_SAME=0.75`; cache `FP` persisted to `<DATA_DIR>/fingerprints.json` (`fpLoad`,
`fpSaveSoon`, `fpOf` checks size+mtime); `fingerprintFile` (ffmpeg raw s16le), `fpSimilarity`
(worst window's best lag correlation), `FP_PAIRS` memo, `DUP_JOB {running, done, total}` + `fpQueue`
(3 workers in background), `dupGroups(files)` (only files of equal length ±1 s and >20 s compared;
union-find) → `{groups, pending}`.

**buildView / collectionView** — `buildView(lib?, {plans?})`: THE view every route returns (tracks,
counts, `collection`, `can_pick`, `can_reveal`, `folders_away`, `art`, `aiff`, `convert_rules` …).
Restarts if `STATE_GEN` changed (state import). `collectionView()`: every file with `in` (playlists using
it, built by calling buildView per library), names, `tagged`, `incompat`, `found`, `no_sc`, `last_undo`,
`dup {group, n, keep, others}` (keep = used by a playlist, else best non-copy file); totals `dups`,
`dups_pending`.

**actions** — tag runs: `TAG_RUN {running, kind: tags|art|aiff|convert, done, total, report}`,
`tagIdle()` (throws `tag_running`/`art_running`/`aiff_running`/`convert_running`), `claimTagRun(kind)`,
`tagAll`/`tagRun` (preview, replace, keep_file, seen, all), `addArt`/`artRun`, `tagFile`, `batchInfo`.
Convert: `convertAll`/`convertRun` (in place for readable FLAC/ALAC; `toCopy` → AIFF/WAV copy next to it
for unreadable formats, original to backups, `aiff_from` record), `previewAs` (ALAC → WAV for preview),
`coverFile`.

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
(`undoDelete`). History kind labels: `common.history.kind.<kind>` and `common.undoShort.<kind>` in
web/lang/*/common.js — add both languages for a new kind.
Other row actions here: `setDlDead`, `setAssign`/`assignFile`, `renameFiles`/`renameOne`/`renamePlanOf`.

**soundcloud search** — `scApi`, `searchText` (strips URLs, BPM, bit depth, kbps, MASTER, Camelot/track
number prefixes, splits glued words), `extraQuery(f)`, `playlistCandidates` (active playlist first),
`surePlaylistHit`, `searchCandidates(lib, f, q, {broad, local})` (bracket-free query first, merged),
`confident`, `findTrack` (/api/find), `setFound` (/api/found; a track already in the playlist becomes a
pin via setAssign), `setNoSc` (/api/no-sc: "Not on SoundCloud" mark `no_sc["x:"+path]`, drops `found`),
`deleteFiles` (/api/collection/delete: refuses used files `delete_used`, moves to replaced/, logs
`delete` with undo `{type:"deleted", from, at, snap}`), `undoDelete`, `findAll` (/api/find-all, cap 300,
skips found/no_sc).

**rekordbox xml** — `exportRekordboxXml` → `<DATA_DIR>/rekordbox.xml` (`rekordboxXmlPath`), `rbLocation`.

**downloads inbox** — `scanInbox`, `scanInboxZips`, `inboxMatcher`, `inboxView`, `inboxMove`,
`inboxMoveOne` (calls the rekordbox hook `setRbHook`), `inboxMoveAll`, `inboxFind`, `setInboxHidden`,
`noteDownload` (dl_origin), `moveFile`, `resolveMoveDest`; also `markSeen`, `setEdit` (/api/edit).

**keys page** — `keyFormat()`/`keyNames()` (settings `key_format` camelot|musical|openkey,
`key_names` pl|us|hybrid|both, `wave_style` 3band|rgb|blue), `keysList(rbMap, rbError)` (every collection file: tag key, rekordbox key/BPM,
`differ`), `setFileKey` (POST /api/keys/set: `writeTags(p,"","","",undefined,key)` writes only TKEY,
verified; history kind `key`/`key_off`, undo type `key` → `undoKey` writes the old key back), `peaks(p)`
(POST /api/peaks: 3-band waveform, ≤2400 columns, base64, in-memory LRU of 40), `rbPathKey`.
`writeTags`' 6th arg `newKey` (undefined = keep the key) and `mergedTag`'s `key` replace the TKEY frame.

## store.ts (djhq.db)

SQLite via `node:sqlite` `DatabaseSync`, rollback journal, synchronous FULL, exclusive locking
(`db_in_use`). Tables: `meta`, `kv` (other top-level STATE keys as JSON), `prefs`, `libraries`, `tracks`,
and one table per map in `MAPS` (assigned, by_hand, overrides, edits, found, na, acquired, dur_cache,
zip_cache). Maps not in `MAPS` (history, rejected, no_sc, …) are stored whole in `kv`. `save(state)` diffs
against an in-memory string shadow and writes only changed rows in one transaction. `open()` imports
legacy state.json/prefs.json once; damaged DB moved aside (`djhq.db.unreadable-*`); `snapshot(dst)`;
pre-upgrade snapshots in `<data>/backups/`. A new migration = new `vN` function + `SCHEMA_VERSION`.

Other files in the data dir: `fingerprints.json`, `originals/<lib>/` (+ `replaced/`), `rekordbox.xml`,
`rekordbox-backups/`, `backups/` (also `<time>-before-sync.djhq.db`), `addons/`, sync's `sync-base/`, `sync-conflicts/`,
`sync-music.json`. This computer's id for sync: `machineId()`/`machineInfo()` (UUID in `meta`, with hostname, platform and
`hardwareKey()`, a hash of the OS's machine id: a data dir copied to another computer is noticed → "new computer").

## server.ts

`startServer(opts)` → `core.init`, `watch.start()`, `rekordbox.init()`, `pipeline.init`. Wrappers inside
the POST handler:
- `route(fn)` — queued (`enqueue`: file-mutating calls run one at a time), JSON answer or `errBody` 500.
- `idle(fn)` — `core.tagIdle()` first (refused during an every-file run), then `route`.
- `direct(fn)` — not queued (status/polls, things that wait long or don't touch files).
- `doAll(fn)` — direct, only when `core.DO_ALL_FEATURE`.
`/api/sc/*` → `scRoute` (Discover's embedded SoundCloud view; `available:false` headless).
`/api/sync/*` → `syncRoute` (direct, not queued: the engine puts its own apply into the queue; errors via `syncErrBody` with
the error's HTTP status); `sync/audio-conflicts/resolve` is `idle`. Any `sync_locked` error answers 423 (`errStatus`).
`/api/addon/<id>/<name>` → addons.route (POST only).

GET: `/` (index.html), `/api/state` (buildView), `/api/prefs`, `/api/app` (version, platform, packaged,
sc, do_all, addons), `/api/do-all/status`, `/api/tag/progress` (`TAG_RUN`), `/api/bandcamp/progress`,
`/api/state/raw`, `/api/config/export`, `/api/cover?path=` (embedded cover, `allowedDirs` only),
`/api/file?path=` (preview stream with Range support, `allowedDirs` only; `.m4a` → `core.previewAs` WAV;
AIFF served as `audio/wav` via `aifAsWav` since the player has no AIFF decoder), static `web/` files; sync:
`/api/sync/status`, `/api/sync/conflicts`, `/api/sync/audio-conflicts`, `/api/collection/availability`.

POST (one line each):
- `refresh` fetch playlist · `rescan` rebuild view · `library` libraryOp · `collection` collectionOp + watch.sync ·
  `collection/view` collectionView · `collection/delete` deleteFiles (idle) · `move-targets` folders for Move
- `tag` / `art` / `convert` / `aiff` every-file runs (claimTagRun; progress GET /api/tag/progress) ·
  `aiff/rekordbox` remapExport · `restore` restoreAll (idle) · `clean-backups` (idle) · `rename` renameFiles
  (preview queued, run idle) · `device` · `settings`
- `override` status · `edit` names · `assign` pin file · `no-sc` setNoSc · `dl-dead` · `seen` markSeen ·
  `history` historyOf · `undo` historyUndo
- `find` findTrack · `found` setFound · `find-all` findAll
- `inbox` inboxView · `inbox-move` · `inbox-move-all` · `inbox-find` · `inbox/hide`
- `export-xml` rekordbox.xml · `cue-fix` · `rekordbox` rekordbox.op {op: status|set|flush|add|restore}
- `do-all/detect|start|control|access` pipeline · `bandcamp/start|find|reject` · `fetch-link` directdl ·
  `free-download/stop`
- `config/export-info|export|import/plan|import/probe|import/apply`, `state/raw` · `prefs` (not queued)
- `sync/status|detect|check|enable|join/plan|join/probe|join/apply|now|disable|conflicts|conflicts/resolve|
  private-links|new-computer|roots/map` (sync.ts) · `sync/audio-conflicts/resolve` (syncmusic.ts)
- `access/unlock|check|remove|restart` addons · `pick-file` · `pick-folder` · `reveal` (Electron only;
  only `rekordboxXmlPath()`, the last saved config, or an existing file under a collection root, else
  400 `reveal_not_exported`)

## rekordbox.ts (master.db bridge)

master.db is SQLCipher-encrypted; driver `better-sqlite3-multiple-ciphers` loaded lazily (`loadDriver`,
null if missing), key de-obfuscated by `dbKey()`. `masterDbPath()` (`DJHQ_RB_DB` override when
unpackaged), `openDb(readonly)` (callers currently open read-write), `checkSchema` (djmdContent columns).
Writes only while rekordbox isn't running (`isRunning`), after `backupMaster()` once per session
(`<data>/rekordbox-backups/`, keep 5; `restoreBackup`). `runningState()` → true/false/null (check failed);
`assertClosed()` guards every write (codes `rb_running`, `rb_check_failed`). `addPaths` = INSERT into `djmdContent`
(pyrekordbox add_content fields, `djmdDevice`, `djmdMenuItems` usn); `renamePaths` = UPDATE FolderPath.
Queue: `queueAdd`/`queueRename` (wired in `init()` via `core.setRbHook` / `setRbRenameHook`), persisted in
`settings.rekordbox.pending`/`renames`; `scheduleSweep` → `sweep(manual)` (errors `rb_off`, `rb_running`).
`op(data)` (POST /api/rekordbox): status|set|flush|add|restore; `add` = `addOne(path)` adds one file to the
rekordbox collection (codes `rb_add_gone`, `rb_add_format`). Cues: `writeCues` / `undoCues` (row-level,
see Track analysis). Tables touched: djmdContent, djmdDevice, djmdMenuItems, djmdCue. `analysis()` reads (read-only open) djmdContent
⨝ djmdKey for the Keys page: key (ScaleName, mixed notations) and BPM/100 by `core.rbPathKey(FolderPath)`,
cached by master.db size+mtime. Periodic sync (`settings.rekordbox.sync_min` 1|5|15|30, POST /api/rekordbox
`sync_set` {min} / `sync`): `syncNow` copies master.db to `<data>/rekordbox-sync/master.db` together with
master.db-wal (a running rekordbox keeps its newest changes there), folded in with a checkpoint on the copy;
skipped while a -journal has data or either file changed during the copy) and every read (`analysis`,
`trackInfo`) goes through `readPath()`; `afterWrite()` refreshes the copy after every write. `trackInfo(p, hint)` also lists `others`: the same recording (title,
artist from the file's tags, length ±2 s) under other paths, with their cues (Track analysis: "Take these cues"). Keys page polls
status (`kRbWatch`) and reloads on a new `sync.n`.

## Sync between computers (cloud folder)

Settings, playlists and file records kept the same on several computers through "DJ HQ Sync/" in a folder the
user's cloud drive syncs. The detailed maps are docs/cloud-sync-core.md (documents, path keys, resolver, merge),
docs/cloud-sync-api.md (HTTP contract, error codes), docs/cloud-sync-music.md (music folders in a cloud drive) and
docs/cloud-sync-ui.md (web/sync.js); start there.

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

Never: a document that isn't all there read as deleted; djhq.db or another computer's paths in the shared documents;
private links without the user's yes (scrubSecrets); a conflict settled without the user (except autoResolve kinds).
Windows: compare paths with the injected platform's rules, never `p.startsWith(dir)`; a file another program holds
(EBUSY/EPERM) is retried or reported, never dropped. Tests run in temp dirs only (fake drives, synthetic WAVs).

## web (plain JS, no framework, all globals; inline onclick handlers)

- **app.js**: `DATA` (last view; every mutating call returns a fresh one — assign `DATA = v; render()`),
  `PAGE`, `Q` (search), `PAGES` (page contract documented at the top of app.js: title, sub, actions, tools,
  body(q), search, after, onShow, onHide, onCover, toast), `NAV` (sidebar entries; label keys
  `app.nav.*`, `when`, `count`, `kind`), `go(page)`, `render()`, `api(path, body?)` (POST when body given;
  throws Error with `.code/.vars` on `{error}`), `toast(msg, isErr, ms, action)`, `undoAction(refs)` (toast
  Undo button), `undoRefs`, `openHistory`, `undoChip(last_undo)`, `revealItem(path)` (null unless
  `DATA.can_reveal`), `tagOne`, `showMenu`, `showPopover`, `modal`, `dialog`, `uiConfirm`, queue panel
  `qTask`, icons: `PATHS` (lucide paths) + `icon(name, cls)` + `I.<name>` proxy, helpers `$`, `esc`,
  `shortPath`, `fileNameHtml`, `badge`, `noteHtml`, `emptyHtml`, `spin`.
- **Collection page**: web/pages/extras.js (`PAGES.collection`, `COLL` = last /api/collection/view,
  `loadCollection({quiet})`, rows `exRow`, `openFind`, `markNoSc`, `coDelete`, `findAll`); strings
  `coll.*` in lang/*/collection.js and `extras.*` in lang/*/extras.js. After an Undo the shell reloads
  COLL if present.
- Other pages: playlist.js (missing/have/all/new + track row), inbox.js, prepare.js, discover.js, likes.js,
  settings.js, setup.js, welcome.js, workthrough.js, names.js (Check names), checkfile.js (Check file),
  doall.js, config.js.
- **player.js**: `PLAYER` state, `playFile(path, label, sub)`, `playBtn`, `togglePlay`, `stopPlayer`,
  `plSeekTo(secs)`; local files via `/api/file?path=`, SoundCloud via the Discover view. Queue for files:
  `plSetQueue({paths, info(p), open(p)})` (a page hands its list over), `plStep(±1)`, `plQueueMenu`,
  `plMediaKeys` (system media keys); Alt+←/→ prev/next, Alt+↑ or right-click on the bar = queue menu.
- **i18n.js**: `I18N.add(lang, area, obj)` (nested → dotted keys; `{one,few,many,other}` = plural),
  `t(key, vars)` (plain), `th` (safe html, only `<b><i><kbd><br>`), `tn/tnh(key, n, vars)` (plural),
  `I18N.num/time/date/list/bytes`, `I18N.has`, `I18N.lang`; errors: `errText(e, area)`, `errHtml`,
  `errLine(item)` look up `<area>.code.<code>`, `err.<code>`, `doall.code.*`, `config.code.*`, falling back
  to the English text. Never call `t()` at a script's top level.

**Adding a page**: `web/pages/<id>.js` registering `PAGES.<id>` (+ `<id>.css`); add `<script>` and
`<link>` in web/index.html (pages load after app.js); strings in BOTH `web/lang/en/<area>.js` and
`web/lang/pl/<area>.js` with script tags (en block, then pl block); a `NAV` entry in app.js with label
`app.nav.<id>` in lang/*/app.js; optionally a Guide entry (web/guide.js, lang/*/guide.js).
**Adding an endpoint**: function in core.ts returning `buildView()`/`answerWith(ref)`; `case` in
server.ts with the right wrapper (route/idle/direct); new error codes in lang/{en,pl}/err.js; update the
README HTTP API table if user-visible.

## Track analysis page, id `keys` (web/pages/keys.js, keys.css, lang/*/keys.js)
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

## Gotchas

- Every action answers the full view; the page replaces `DATA` from it. Reports ride along as
  `*_report` fields (`tag_report`, `delete_report`, `undo_report`, `find_report` …).
- File rewrites always go temp file → verify (audio MD5 / PCM MD5 / duration) → rename, originals to
  `originals/<lib>/` first for converts. Never write a library file in place.
- `scanFolder` ignores `*.tmp.<ext>`; a write must register its temp with `liveTmp`/`staleGone`/`doneTmp`.
- A state import bumps `STATE_GEN`; long builders check it and restart.
- `dur_cache` keys are absolute paths; renames/moves must carry records (`moveRecords`) and drop cache.
- Headless has no folder picker, reveal, Discover or save dialogs: routes answer `{unsupported: true}`.
