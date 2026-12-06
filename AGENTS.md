# DJ HQ — project notes for AI agents

Electron + Node/TypeScript desktop app for DJs (macOS, Windows, Linux). It reconciles SoundCloud
playlists with a local music collection: matches files to tracks, finds downloads (free DL, Bandcamp,
Downloads inbox), tags files for rekordbox (bit-perfect, MD5-verified), converts formats for Pioneer
players, exports rekordbox XML and writes moved-in files straight into rekordbox's master.db.
Pages: New, Discover, Likes, Missing, Inbox (Downloads), All/Have, Collection, Prepare, Do everything,
Settings. Every change of a track/file is in a per-item history with Undo.

**GitHub repo: `Banneh/dj-hq`** (public; remote `origin` in the main checkout, whose folder is still
`playlist-app/`). It moved from `Banneh/playlist-app`, which stays as the old update channel during the
transition (see "Repo move" under Build, run, test); it is the remote `legacy`. Push branches and `main` to both remotes (`origin`, `legacy`) while it lasts.

This file holds the rules; the code map is docs/ARCHITECTURE.md. Open the cited file/function instead of
re-reading the codebase. Line numbers drift: search by function name (`/usr/bin/grep -n "function name" src/core.ts`).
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
| `npm run test:links` | scripts/test-links.js: a track's Free DL / Buy links offline (fixture api-v2 track, release-card banner, GraphQL buy module, dead-marked links) |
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
6. `git tag vX && git push origin vX` (the release is cut in Banneh/dj-hq; push `main` to both remotes first)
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

## Architecture map

**docs/ARCHITECTURE.md** is the code map: process model (Electron main, local HTTP server, web UI, headless),
every src/ module and web/ page, data dir and storage (djhq.db, master.db, caches, synced vs local), the main
flows (scan, playlist refresh, matching, links, downloads + Tasks queue, inbox, tags, Undo, Do everything, sync,
shortcuts, updates, release), the addon host interface, a "where to look for X" index and tests per area. Part 2
there is the per-function reference (core.ts by section, store.ts, every server route, rekordbox.ts, sync, web
shell, Track analysis). The sync has its own detailed maps in docs/cloud-sync-*.md. Keep ARCHITECTURE.md
current when you add or move a module, route, page or flow.

## Rules for code changes

**Adding a page**: `web/pages/<id>.js` registering `PAGES.<id>` (+ `<id>.css`); add `<script>` and
`<link>` in web/index.html (pages load after app.js); strings in BOTH `web/lang/en/<area>.js` and
`web/lang/pl/<area>.js` with script tags (en block, then pl block); a `NAV` entry in app.js with label
`app.nav.<id>` in lang/*/app.js; optionally a Guide entry (web/guide.js, lang/*/guide.js).
**Adding an endpoint**: function in core.ts returning `buildView()`/`answerWith(ref)`; `case` in
server.ts with the right wrapper (route/idle/direct); new error codes in lang/{en,pl}/err.js; update the
README HTTP API table if user-visible.

**Sync rules.** Never: a document that isn't all there read as deleted; djhq.db or another computer's paths in the shared documents;
private links without the user's yes (scrubSecrets); a conflict settled without the user (except autoResolve kinds).
Windows: compare paths with the injected platform's rules, never `p.startsWith(dir)`; a file another program holds
(EBUSY/EPERM) is retried or reported, never dropped. Tests run in temp dirs only (fake drives, synthetic WAVs).

## Gotchas

- Every action answers the full view; the page replaces `DATA` from it. Reports ride along as
  `*_report` fields (`tag_report`, `delete_report`, `undo_report`, `find_report` …).
- File rewrites always go temp file → verify (audio MD5 / PCM MD5 / duration) → rename, originals to
  `originals/<lib>/` first for converts. Never write a library file in place.
- `scanFolder` ignores `*.tmp.<ext>`; a write must register its temp with `liveTmp`/`staleGone`/`doneTmp`.
- A state import bumps `STATE_GEN`; long builders check it and restart.
- `dur_cache` keys are absolute paths; renames/moves must carry records (`moveRecords`) and drop cache.
- Headless has no folder picker, reveal, Discover or save dialogs: routes answer `{unsupported: true}`.
- Testing updates with `DJHQ_UPDATE_FEED`: after "Restart and update" the relaunched app has none of the
  test's env vars, so it opens the REAL data dir.
