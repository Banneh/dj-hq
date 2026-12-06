# Runbook: releasing DJ HQ

The app's own steps. The order across repos (app release, then the website) is the workspace's release
flow; the website rules (patch: What's new only; minor/major: ask first) live there too.

Work on the release branch in the main checkout, from a fresh `origin/main`.

1. **What's new:** a `NEWS` entry in `web/news.js` and its strings in `web/lang/en/news.js` and
   `web/lang/pl/news.js` (same keys).
2. **Version:** `npm version X --no-git-tag-version --ignore-scripts` (changes `package.json` and
   `package-lock.json`, no tag).
3. **README:** `README.md` and `README.pl.md` (features, HTTP API table if a user-visible route changed).
4. **Check:** `npm run build && npm run test:match` and `npm run docs:check`.
5. **Commit** "Version X: …" on the branch. Then ALWAYS fast-forward `main` to it and push `main` to both
   remotes BEFORE tagging (a release is always cut from `main`):
   `git push origin HEAD:main && git push legacy HEAD:main`.
6. **Tag:** `git tag vX && git push origin vX` (a lightweight tag). The release is cut in `Banneh/dj-hq` only:
   `.github/workflows/release.yml` creates the release, builds mac arm64 + Intel dmg, Windows exe and
   Linux AppImage, merges the two `latest-mac.yml` (`scripts/merge-mac-yml.js`), publishes, and its
   `mirror-legacy` job copies the release to `Banneh/playlist-app` for old installs
   ([repo-move.md](repo-move.md)).
7. **Watch and verify:** `gh run watch -R Banneh/dj-hq`, then `gh release view vX -R Banneh/dj-hq` and
   `gh release view vX -R Banneh/playlist-app`: both must list every file, `latest*.yml` included.
   The GitHub release notes stay empty: What's new in the app is the changelog.
8. **Website:** only after step 7 shows every file (its download links point at the newest release).
   Screenshots come only from the synthetic sample home (`scripts/sample-home.js`, `npm run screens`).

Signing: the mac jobs sign and notarize with the repository secrets `APPLE_API_ISSUER`,
`APPLE_API_KEY_ID`, `APPLE_API_KEY_P8`, `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`. Without them the
Macs are ad-hoc signed and can't update themselves.

Packaging hooks: `scripts/beforePack.js`, `scripts/afterPack.js` (ad-hoc signs when no Developer ID
does); `asarUnpack` keeps the ffmpeg / ffprobe binaries outside the asar (`package.json` `build`).
