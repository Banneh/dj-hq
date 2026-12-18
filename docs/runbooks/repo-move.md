# Runbook: the repo move (Banneh/playlist-app → Banneh/dj-hq)

The app's home is `Banneh/dj-hq` (remote `origin`). The old `Banneh/playlist-app` (remote `legacy`) stays
as the update channel of installs that only know it, until the transition ends. While it lasts, push
`main` to both remotes and keep the two `main`s identical:
`git push origin HEAD:main && git push legacy HEAD:main`.

## How it works now

- **Releases are built and published only in `Banneh/dj-hq`:** `package.json` `build.publish` names
  dj-hq, and every job of `.github/workflows/release.yml` has `if: github.repository == 'Banneh/dj-hq'`,
  so the old repo's copy of the workflow never builds or publishes.
- **Old installs (DJ HQ ≤ 3.8.0) check only `Banneh/playlist-app`.** The `mirror-legacy` job of
  `release.yml` (after every build and `mac-update-info`) pushes the tag with its commit to playlist-app
  and copies the release there: title, notes, pre-release flag, every asset including `latest*.yml` and
  the blockmaps. Notes edited on the dj-hq release later are not copied unless the mirror runs again.
- **The mirror needs the secret `LEGACY_REPO_TOKEN`** in Banneh/dj-hq: a fine-grained PAT for the
  repository Banneh/playlist-app only, Contents read/write + Workflows read/write (the tag's commit
  carries `.github/workflows` files). Without it the job only prints a notice.
- **Re-run only the copy** of a finished release:
  `gh workflow run release.yml -R Banneh/dj-hq --ref vX -f mirror_only=true`.
- **Newer apps check dj-hq first** and fall back to playlist-app when dj-hq fails (an error, 404, no
  release, no `latest*.yml`): `src/updatefeed.ts` `PRIMARY_FEED`, `LEGACY_FEED`, `checkFeeds`; logged as
  `[update] checked github Banneh/…`. The page's own fallback (`web/app.js` `checkGithub`) asks
  `RELEASES_APIS` in the same order. Test: `npm run test:updater`.
- Banneh/dj-hq holds the mac signing secrets ([release.md](release.md)).
- **GitHub Actions are disabled in `Banneh/playlist-app`** (since 2026-12-18) and it holds no secrets:
  the mirror only pushes tags and calls the API with `LEGACY_REPO_TOKEN`, nothing runs there. Its copies
  of the workflow files arrive with every `main` push and stay inert.

## Ending the transition

1. Set `LEGACY_FEED` to null in `src/updatefeed.ts` (ends the updater's fallback) and drop the second
   `RELEASES_APIS` entry in `web/app.js`.
2. Remove the `mirror-legacy` job and the `mirror_only` input from `release.yml`.
3. Update `scripts/test-updater.js`, this runbook (delete it), the pointers to it in `AGENTS.md` and
   `docs/runbooks/release.md`, and stop pushing to `legacy`.
