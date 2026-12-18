# Runbook: releasing DJ HQ

The app's own steps. The order across repos (app release, then the website) is the workspace's release
flow; the website rules (patch: What's new only; minor/major: ask first) live there too.

Work on the release branch in its own worktree, cut from a fresh `origin/main` (the workspace's rule);
the main checkout stays on `main`. Nothing here needs the main checkout: installers are built in CI.

1. **What's new:** a `NEWS` entry in `web/news.js` and its strings in `web/lang/en/news.js` and
   `web/lang/pl/news.js` (same keys).
2. **Version:** `npm version X --no-git-tag-version --ignore-scripts` (changes `package.json` and
   `package-lock.json`, no tag).
3. **README:** `README.md` and `README.pl.md` (features, HTTP API table if a user-visible route changed).
4. **Dependencies:** `npm audit --omit=dev` must report 0 vulnerabilities (that is what goes into the
   installer). The full `npm audit` may list only the known build-time items below; anything else is
   fixed first, by updating within the ranges (`npm update`, or a lockfile regenerated with
   `npm install --package-lock-only`) or by moving a direct dependency to its latest stable version. No
   `overrides`, except the one the owner set: `electron-updater` gets `semver` 7.8.6 (advisory
   GHSA-rfgr-cjwv-66j6) while `electron-updater` keeps its version; keep it, and remove it only on the
   owner's word. `npm run docs:check` also checks that every `package-lock.json` entry names the version
   it really resolves to (`scripts/check-lockfile.js`).
5. **Check:** `npm run build && npm run test:match` and `npm run docs:check`.
6. **Commit** "Version X: …" on the branch. Then ALWAYS push it as `main` to both remotes BEFORE tagging
   (a release is always cut from `main`), from the worktree and as a fast-forward:
   `git push origin HEAD:main && git push legacy HEAD:main`. Then fast-forward the main checkout's
   `main` (`git merge --ff-only origin/main` there, only if it is on `main` and clean).
7. **Tag:** `git tag vX && git push origin vX` (a lightweight tag). The release is cut in `Banneh/dj-hq` only:
   `.github/workflows/release.yml` creates the release, builds the installers for macOS (arm64 + Intel
   dmg) and Windows (exe), merges the two `latest-mac.yml` (`scripts/merge-mac-yml.js`), publishes, and
   its `mirror-legacy` job copies the release to `Banneh/playlist-app` for old installs
   ([repo-move.md](repo-move.md)). A release with no AppImage and no `latest-linux.yml` is correct.
8. **Watch and verify:** `gh run watch -R Banneh/dj-hq`, then `gh release view vX -R Banneh/dj-hq` and
   `gh release view vX -R Banneh/playlist-app`: both must list every file, `latest*.yml` included.
   The GitHub release notes stay empty: What's new in the app is the changelog.
9. **Website:** only after step 8 shows every file (its download links point at the newest release).
   Screenshots come only from the synthetic sample home (`scripts/sample-home.js`, `npm run screens`).
10. **Clean up:** once step 8 is green, remove the release worktree (`git worktree remove`, then
    `git worktree prune`) and delete the release branch locally and on both remotes (`git branch -d`,
    `git push origin --delete <branch>`, `git push legacy --delete <branch>` if it is there). Branches
    named `rnd-*` are never cleaned up without the owner's word.

Signing: the mac jobs sign and notarize with the repository secrets `APPLE_API_ISSUER`,
`APPLE_API_KEY_ID`, `APPLE_API_KEY_P8`, `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`. Without them the
Macs are ad-hoc signed and can't update themselves.

Packaging hooks: `scripts/beforePack.js`, `scripts/afterPack.js` (ad-hoc signs when no Developer ID
does); `asarUnpack` keeps the ffmpeg / ffprobe binaries outside the asar (`package.json` `build`).

Oldest macOS: `build.mac.minimumSystemVersion` in `package.json` (13.0 since Electron 44) goes into the
app's Info.plist, and `scripts/merge-mac-yml.js` writes the same limit as a Darwin version
(`minimumSystemVersion: 22.0.0`) into `latest-mac.yml`, so a Mac on an older macOS is not offered an
update it could not open. Raise both when a new Electron drops another macOS version.

## Known build-time advisories

`npm audit` (full) still lists these, as of 2026-12-06 with `electron-builder` 26.18.0. They are only in
the packaging tools: none of them is in `app.asar` or the installer (`npm audit --omit=dev` is 0), and
they only ever handle this repo's own files and the packages npm installs from the lockfile.

| Package (version) | Pulled in by | Advisories | Why it does not reach users |
| --- | --- | --- | --- |
| `glob` 7.2.3, `rimraf` 2.6.3, `temp` 0.9.4 | `@electron/asar` 3.4.1 (pinned by `app-builder-lib`), `electron-winstaller` 5.4.0 | GHSA-c6wh-w8c3-cv3g (moderate) | An `ignore` pattern with braces in the root path; the build's paths and patterns are our own |
| `minimatch` 3.1.5, 9.0.9, 10.2.6 | `@electron/asar`, `@electron/universal` 2.0.3, `app-builder-lib` 26.18.0 | GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (moderate) | Slow or wrong matching of crafted patterns; the patterns are `package.json` `build` and our scripts |
| `tar` 7.5.24 | `app-builder-lib` (`^7.5.7`), `node-gyp` 12 (`^7.5.4`) | the node-tar 7.x extraction advisories (GHSA-9239-v992-p74f and others, high), fixed only in 8.0.2 | Unpacks only the build tools' own downloads (Electron, signing and installer tools from their official releases); never an archive from a user |

`npm audit` also names their parents (`@electron/asar`, `@electron/universal`, `app-builder-lib`,
`dmg-builder`, `electron-builder`, `electron-builder-squirrel-windows`, `electron-winstaller`): the
same advisories, counted again. Its "fix" (`electron-builder` 25.1.0) is a downgrade and is not used.

Drop an item when a stable `electron-builder` (the npm `latest` tag) no longer pulls it: move to that
version, regenerate the lockfile, and remove the row. Recheck monthly (next: 2027-01-06) and before
every release.
