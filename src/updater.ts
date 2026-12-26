/* The desktop app's own updates (electron-updater): look at the newest GitHub release, download it
   in the background and install it when the user restarts (or, if they don't, when the app quits).
   macOS installs through Squirrel.Mac, which only takes an update signed like the running app
   (Developer ID); Windows runs the new NSIS installer silently.
   Not available unpackaged: the page then keeps its own "Download" link to the release. DJHQ_UPDATE_FEED (a URL with latest*.yml and the files) points a
   test build at a local feed instead of GitHub. Which GitHub repos are asked, and in what order
   (Banneh/dj-hq, then the old Banneh/playlist-app while the move lasts): src/updatefeed.ts. */
import { app } from "electron";
import type { UpdState, Updater } from "./server";
import { checkFeeds, feedsFor } from "./updatefeed";

/** `beforeInstall`: what the page still holds back, saved before the windows are closed; `installFailed`: the install
 *  asked for did not happen, so the app stays */
export function createUpdater(beforeInstall: () => Promise<unknown>, installFailed: () => void = () => {}): Updater | null {
  const feed = process.env.DJHQ_UPDATE_FEED || "";
  if (!app.isPackaged) return null;
  let au: import("electron-updater").AppUpdater;
  try { au = require("electron-updater").autoUpdater; }
  catch (e) { console.error("[update] electron-updater missing:", e); return null; }
  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.allowPrerelease = false;
  au.allowDowngrade = false;
  au.logger = null;
  const feeds = feedsFor(feed);

  const st: UpdState = { supported: true, state: "idle" };
  const busy = () => st.state === "downloading" || st.state === "ready";
  au.on("checking-for-update", () => { if (!busy()) { st.state = "checking"; st.error = undefined; } });
  au.on("update-available", (i) => { st.state = "downloading"; st.version = i.version; st.percent = 0; });
  au.on("update-not-available", () => { if (!busy()) st.state = "none"; });
  au.on("download-progress", (p) => { st.state = "downloading"; st.percent = Math.max(0, Math.min(100, Math.round(p.percent || 0))); });
  au.on("update-downloaded", (i) => { st.state = "ready"; st.version = i.version; st.percent = 100; });
  let quiet = false;   // a feed that failed while another one is still to be asked: not an error yet
  let installing = false;
  const stayed = () => { if (!installing) return; installing = false; installFailed(); };
  au.on("error", (e) => {
    stayed();
    if (quiet) return;   // checkFeeds logs it and asks the next feed
    console.error("[update]", e);
    if (st.state === "ready") return;   // a late error after the download keeps the ready update
    st.state = "error"; st.error = String((e as any)?.message || e).slice(0, 300);
  });

  let checking: Promise<unknown> | null = null;
  return {
    status: () => ({ ...st }),
    async check() {
      if (busy()) return { ...st };
      // resolves once a feed has answered; a download it starts goes on in the background (from
      // the feed that answered)
      if (!checking) checking = checkFeeds(au, feeds, { quiet: (on) => { quiet = on; }, log: (m) => console.log(m) })
        .catch(() => {}).finally(() => { checking = null; });
      await checking;
      return { ...st };
    },
    install() {
      if (st.state !== "ready") return false;
      // after the answer has gone out: quitAndInstall closes the windows and quits
      setTimeout(() => void beforeInstall().catch(() => {}).then(() => {
        installing = true;
        try { au.quitAndInstall(false, true); } catch (e) { console.error("[update]", e); stayed(); }
      }), 300);
      return true;
    },
  };
}
