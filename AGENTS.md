# DJ HQ: rules for AI agents

Electron + Node/TypeScript desktop app for DJs (macOS, Windows). It organises a local music collection and
the rekordbox library: tags files for rekordbox (bit-perfect, verified), converts formats for Pioneer
players, exports rekordbox XML and writes moved-in files into rekordbox's master.db. SoundCloud is an
optional integration: it reconciles playlists with the collection, matching files to tracks and finding
downloads. Every change of a track or file has an Undo.
Workspace rules (language, git, betas, release order, website) are in `../AGENTS.md`, not repeated here.

**Repo:** `Banneh/dj-hq`, public (remote `origin`; the folder is still `playlist-app/`). The old
`Banneh/playlist-app` (remote `legacy`) serves old installs until the repo move ends: push `main` to both
remotes and keep them identical ([docs/runbooks/repo-move.md](docs/runbooks/repo-move.md)).

## Commands

| Command | What |
| --- | --- |
| `npm run build` | `tsc` src/ → dist/ (the only build step; web/ is served as it is) |
| `npm start` | build + Electron |
| `npm run headless` | build + the HTTP server alone on http://localhost:8765 |
| `npm run test:match` | quick offline check before a commit; every test: `docs/generated/scripts.md` |
| `npm run docs:check` | docs name only paths, symbols, scripts and links that exist; `docs/generated/` is current |
| `npm run docs:gen` | regenerate `docs/generated/` (routes, modules, env vars, npm scripts) |

CI: `.github/workflows/test.yml`, only by hand (`gh workflow run test.yml --ref <branch>`; a push to `main`
starts nothing), runs the docs checks, the build and the offline suites on macOS and Windows.

## Hard rules (this repo)

- **This repo is public.** No mention of other, private projects, no local paths, no personal data: not in
  code, comments, docs, commit messages, branch names, tags or release notes. The app's code for loadable
  extensions is described generically ("host API", "access key card").
- **Cross-platform:** platform specifics go behind an interface (`masterDbPath` in `src/rekordbox.ts` has
  the macOS and Windows places). Headless has no reveal, pickers, Discover or save dialogs: those routes
  answer `{unsupported: true}` and `DATA.can_reveal` is false.
- **A confirmed no-op must not create an Undo.** Actions log a snapshot (`logSnap`) and answer through
  `answerWith(ref)`; `keptRef` drops an unchanged line, the answer carries `unchanged: true`, no `undo_ref`.
- **Every UI string in both languages:** `web/lang/en/*.js` and `web/lang/pl/*.js`, same keys.
- **Keys in every notation** (the user's are mostly Camelot "8A"): `src/keys.ts` `parseKey`/`formatKey`,
  mirrored in `web/pages/keys.js` as `kParse`/`kFormat`.
- **Tests on synthetic data only:** temp folders, copies via `DJHQ_DATA_DIR` / `DJHQ_RB_DB`, audio from
  `node_modules/ffmpeg-static/ffmpeg -nostdin -f lavfi -i "sine=f=440:d=30" …`. The checkout's own
  `djhq.db`, `backups/` and `*.imported-*` files are real data: never change them.
- **Screens after a change:** capture only the affected states (layers `core` and `min`, plus `stress` when
  long data is involved) and compare them with the baseline. The full matrix runs only once before a
  release, as the new baseline. A review gets the list of changed frames, never the whole run
  ([runbook](docs/runbooks/headless-testing.md#the-screens-tool-npm-run-screensux)).
- **The SoundCloud login is shared:** `DJHQ_DATA_DIR` doesn't isolate the `persist:soundcloud` partition,
  so an Electron test can like or edit on the real account. Ask before any signed-in write test.
- **Hidden Electron runs** (screenshots, UI checks): follow
  [docs/runbooks/headless-testing.md](docs/runbooks/headless-testing.md#hidden-electron-runs) (no dock icon,
  feature/host variables cleared, own sandbox, at most ~8 at once).
- **Player limits come from the owner's hardware:** XDJ-700 / XDJ-1000 / CDJ-2000NXS stay at 16-bit
  WAV/AIFF (`wavBits` in `DEVICES`, `src/core.ts`). Ask before changing a device's limits.
- **In a worktree, never `npm install`** (install scripts are blocked there, ffmpeg-static would lack its
  binary): symlink the main checkout's `node_modules`.
- **The map moves with the code.** A change that adds, moves or removes a module, route, page, flow or env
  var updates `docs/ARCHITECTURE.md` / `docs/arch/` in the same commit and reruns `npm run docs:gen`.
  Name code by path + symbol, never by line number (`npm run docs:check` rejects `file:NNN` references).

## Gotchas

- Every action answers the full view (`core.buildView`); the page does `DATA = v; render()`. Reports ride
  along as `*_report` fields (`tag_report`, `undo_report` …).
- File rewrites go temp file → verify (audio MD5 / PCM MD5 / duration) → rename; converts move originals to
  `originals/<lib>/` first. Never write a library file in place.
- `scanFolder` ignores `*.tmp.<ext>`; a write registers its temp file (`liveTmp`, `doneTmp`).
- A state import bumps `STATE_GEN`; long builders check it and restart.
- `dur_cache` keys are absolute paths: renames and moves carry the records (`moveRecords`).
- Build: after `npm ci` with a newer npm, run `node install.js` in `node_modules/electron` and
  `node_modules/ffmpeg-static`; ENOTEMPTY on `release/mac-arm64` → delete that folder and rebuild; never
  `asar extract-file package.json` inside the checkout (it overwrites the repo's file).
- Sync never reads a document that isn't all there as deleted: [docs/arch/sync/core.md](docs/arch/sync/core.md#invariants).

## Where things are

- **Code map:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (process model, modules, data, flows, "where to
  look for X"), then one file in `docs/arch/`: core, storage, server-routes, rekordbox, web,
  track-analysis, `sync/` (core, api, music, ui).
- **Generated lists:** `docs/generated/` (routes, modules, env, scripts), from `scripts/gen-docs.js`.
- **Web UI conventions, adding a page:** [web/AGENTS.md](web/AGENTS.md).
- **Runbooks** in `docs/runbooks/`: [release](docs/runbooks/release.md),
  [beta build](docs/runbooks/beta-build.md), [headless testing](docs/runbooks/headless-testing.md),
  [repo move](docs/runbooks/repo-move.md).
- **"Where/how does X work":** the `djhq-explorer` subagent (`.claude/agents/djhq-explorer.md`).
