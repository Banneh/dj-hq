# Runbook: a beta build (macOS, local)

Built only in the main checkout, never in a worktree.

1. Eject the previous beta: `hdiutil detach` every mounted `/Volumes/DJ HQ*` volume. Delete older beta
   dmgs from `release/`: only the newest beta stays.
2. Build, signed with the Developer ID certificate from the login keychain:

   ```
   npm run build && CSC_NAME="<Developer ID name (TEAMID)>" npx electron-builder --mac --publish never -c.extraMetadata.version=X.Y.Z-beta.N
   ```

   → `release/DJ-HQ-<ver>-mac-arm64.dmg` (+ `.zip`).
3. Install it over `/Applications/DJ HQ.app` (a copy run from the dmg can't replace itself).

Why this way:

- **X.Y.Z is the version the beta leads to.** The release X.Y.Z is then newer (semver), so every beta
  user is offered it.
- **Developer ID, not ad-hoc.** Squirrel.Mac accepts the next release as the beta's update only when
  both are signed by the same identity. An ad-hoc signed beta (`CSC_IDENTITY_AUTO_DISCOVERY=false`) can
  never update itself. The beta is not notarized: the first open asks "Open anyway".
- **Testing an update locally:** `DJHQ_UPDATE_FEED` points a packaged build at a local generic feed (the
  only feed then). After "Restart and update" the relaunched app has none of the test's env vars, so it
  opens the REAL data folder.
