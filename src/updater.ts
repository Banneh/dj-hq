/* The desktop app's own updates (electron-updater): look at the newest GitHub release, download it
   in the background and install it when the user restarts (or, if they don't, when the app quits).
   macOS installs through Squirrel.Mac, which only takes an update signed like the running app
   (Developer ID); Windows runs the new NSIS installer silently; Linux replaces the AppImage.
   Not available unpackaged, nor on Linux outside an AppImage: the page then keeps its own
   "Download" link to the release. DJHQ_UPDATE_FEED (a URL with latest*.yml and the files) points a
   test build at a local feed instead of GitHub. */
import { app } from "electron";
import type { UpdState, Updater } from "./server";

export function createUpdater(): Updater | null {
  const feed = process.env.DJHQ_UPDATE_FEED || "";
  if (!app.isPackaged) return null;
  if (process.platform === "linux" && !process.env.APPIMAGE) return null;
  let au: import("electron-updater").AppUpdater;
  try { au = require("electron-updater").autoUpdater; }
  catch (e) { console.error("[update] electron-updater missing:", e); return null; }
  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.allowPrerelease = false;
  au.allowDowngrade = false;
  au.logger = null;
  if (feed) au.setFeedURL({ provider: "generic", url: feed });

  const st: UpdState = { supported: true, state: "idle" };
  const busy = () => st.state === "downloading" || st.state === "ready";
  au.on("checking-for-update", () => { if (!busy()) { st.state = "checking"; st.error = undefined; } });
  au.on("update-available", (i) => { st.state = "downloading"; st.version = i.version; st.percent = 0; });
  au.on("update-not-available", () => { if (!busy()) st.state = "none"; });
  au.on("download-progress", (p) => { st.state = "downloading"; st.percent = Math.max(0, Math.min(100, Math.round(p.percent || 0))); });
  au.on("update-downloaded", (i) => { st.state = "ready"; st.version = i.version; st.percent = 100; });
  au.on("error", (e) => {
    console.error("[update]", e);
    if (st.state === "ready") return;   // a late error after the download keeps the ready update
    st.state = "error"; st.error = String((e as any)?.message || e).slice(0, 300);
  });

  let checking: Promise<unknown> | null = null;
  return {
    status: () => ({ ...st }),
    async check() {
      if (busy()) return { ...st };
      // resolves once GitHub has answered; a download it starts goes on in the background
      if (!checking) checking = au.checkForUpdates().catch(() => {}).finally(() => { checking = null; });
      await checking;
      return { ...st };
    },
    install() {
      if (st.state !== "ready") return false;
      // after the answer has gone out: quitAndInstall closes the windows and quits
      setTimeout(() => au.quitAndInstall(false, true), 300);
      return true;
    },
  };
}
