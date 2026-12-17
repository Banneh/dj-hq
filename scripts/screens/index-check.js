/* Opens a run's index.html from disk in a hidden window and checks it (S11 of the screens runbook):
 * no console error, no request off disk (every other request is cancelled and counted), one thumbnail
 * per frame of the manifest; saves <run>/review/index-grid.png and <run>/review/index-state.png.
 *
 *   electron scripts/screens/index-check.js <run folder> [<subfolder>]
 * Prints one JSON line and exits 0 when every check holds, 1 otherwise. */
"use strict";
const { app, BrowserWindow, session } = require("electron");
const fs = require("fs");
const path = require("path");
const os = require("os");

if (process.platform === "darwin") { app.setActivationPolicy("prohibited"); if (app.dock) app.dock.hide(); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-index-check-"));
app.setPath("userData", path.join(tmp, "u"));
app.setPath("sessionData", path.join(tmp, "s"));
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.commandLine.appendSwitch("mute-audio");
const [runDir, sub] = process.argv.slice(2).map((x) => x && path.resolve(x));
const dir = sub ? path.join(runDir, path.basename(sub)) : runDir;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const ses = session.fromPartition("index-check");
  const offDisk = [];
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, cb) => {
    const local = /^(file|data|blob|about|devtools):/.test(d.url);
    if (!local) offDisk.push(d.url);
    cb({ cancel: !local });
  });
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, useContentSize: true, paintWhenInitiallyHidden: true, webPreferences: { session: ses, backgroundThrottling: false } });
  win.webContents.setAudioMuted(true);
  const errors = [];
  win.webContents.on("console-message", (e) => { const lvl = e.level != null ? e.level : e; if (lvl === "error" || lvl === 3) errors.push(e.message || String(e)); });
  await win.loadFile(path.join(dir, "index.html"));
  await sleep(500);
  const wc = win.webContents;
  const tiles = await wc.executeJavaScript(`document.querySelectorAll('.tile').length`);
  const thumbs = await wc.executeJavaScript(`(async () => { const imgs = [...document.querySelectorAll('.tile img')]; for (const i of imgs) { i.loading = 'eager'; } await Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); return imgs.filter(i => i.naturalWidth > 0).length; })()`);
  const frames = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).frames.filter((f) => f.size).length;
  const review = path.join(dir, "review");
  fs.mkdirSync(review, { recursive: true });
  fs.writeFileSync(path.join(review, "index-grid.png"), (await wc.capturePage()).toPNG());
  await wc.executeJavaScript(`(() => { const t = [...document.querySelectorAll('.tile')].find(x => /\\bpl\\b/.test(x.textContent)) || document.querySelector('.tile'); if (t) t.click(); return true; })()`);
  await sleep(800);
  fs.writeFileSync(path.join(review, "index-state.png"), (await wc.capturePage()).toPNG());
  const view = await wc.executeJavaScript(`({ cells: document.querySelectorAll('#view .vcell').length, langs: [...new Set([...document.querySelectorAll('#view .vcell .meta')].map(m => m.textContent.split(' · ')[1]))] })`);
  const ok = errors.length === 0 && offDisk.length === 0 && thumbs === frames && tiles === frames;
  console.log(JSON.stringify({ ok, consoleErrors: errors.length, offDisk: offDisk.length, tiles, thumbnails: thumbs, framesWithPictures: frames, stateView: view, review }));
  win.destroy();
  // Windows keeps the profile's files open until the process ends: a folder that cannot go yet stays
  // in the temp folder rather than failing a check that held
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in the temp folder */ }
  app.exit(ok ? 0 : 1);
}).catch((e) => { console.error(e); app.exit(1); });
