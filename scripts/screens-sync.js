/* Screenshots of sync between computers (web/sync.js), for a layout check: the Settings card in its
 * states, the notes on top of the pages, the Collection parts, the set-up and join dialogs step by
 * step, the differences, Stop syncing and the music conflict copies, in light and dark.
 *
 *   npm run screens:sync                  (DJHQ_SCREENS_LANG=pl: in Polish)
 *
 * The sync routes are answered in the window by scripts/lib/sync-mock.js (fixtures with made-up
 * computers and folders); everything else by this branch's server, on the throw-away sample home
 * (sample-home.js): nothing of yours is touched. Writes review-screens/sync-<lang>/{light,dark}/
 * NN-name.png (git-ignored); a picture of one part (a dialog, a card) is cut to that part. */
const { app, BrowserWindow, nativeTheme } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");

const SCALE = Number(process.env.DJHQ_SCREENS_SCALE) || 1;
app.commandLine.appendSwitch("force-device-scale-factor", String(SCALE));

/* sample-home.js makes its home in /Users/Shared on a Mac (the paths then read ~/Music/Trance); when
 * one of its folders is there already (another screenshot run), this run takes a fresh temp folder */
const SHARED = "/Users/Shared";
let TMP = null, SH;
if (process.platform === "darwin" && ["Music", "Downloads", "Library"].some((d) => fs.existsSync(path.join(SHARED, d)))) {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sync-screens-"));
  const tmpdir = os.tmpdir, access = fs.accessSync;
  os.tmpdir = () => TMP;
  fs.accessSync = (p, m) => { if (p === SHARED) throw new Error("taken"); return access(p, m); };
  try { SH = require("./sample-home"); } finally { os.tmpdir = tmpdir; fs.accessSync = access; }
} else SH = require("./sample-home");
const { ROOT, HOME, DATA, cleanup } = SH;

const LANG = process.env.DJHQ_SCREENS_LANG === "pl" ? "pl" : "en";
const OUT = path.join(ROOT, "review-screens", "sync-" + LANG);
const MOCK = fs.readFileSync(path.join(__dirname, "lib", "sync-mock.js"), "utf8");
const { startServer } = require(path.join(ROOT, "dist", "server.js"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ended = false;
function end(code) {
  if (ended) return;
  ended = true;
  try { cleanup(); if (TMP) fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.error(e); }
  app.exit(code);
}
process.on("SIGINT", () => end(130));
process.on("SIGTERM", () => end(143));

app.whenReady().then(async () => {
  nativeTheme.themeSource = "light";
  const server = await startServer({ dataDir: DATA, port: 0, pickFolder: async () => null, reveal: () => {}, packaged: true });
  const port = server.address().port;
  const win = new BrowserWindow({
    width: 1280, height: 860, useContentSize: true, show: false,
    backgroundColor: "#f2f2ef", webPreferences: { backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.on("console-message", (e, level, message) => { if (level >= 2) console.log("  page: " + message); });
  await wc.loadURL(`http://127.0.0.1:${port}/?titlebar=inset&lang=${LANG}`);
  wc.setZoomFactor(1);
  const js = (code) => wc.executeJavaScript(`(async () => { ${code} })()`, true);
  await sleep(1500);   // first scan + render
  await wc.executeJavaScript(MOCK + "\n;0", true);
  fs.rmSync(OUT, { recursive: true, force: true });
  console.log("writing " + path.relative(ROOT, OUT) + "/");

  let dir = "", n = 0;
  /** the window, or only the part `sel` matches (with a margin) */
  const shot = async (name, sel) => {
    await sleep(350);
    let rect = null;
    if (sel) {
      rect = await js(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null;
        const r = el.getBoundingClientRect(), pad = 14;
        const x = Math.max(0, Math.floor(r.left - pad)), y = Math.max(0, Math.floor(r.top - pad));
        return { x, y, width: Math.min(innerWidth - x, Math.ceil(r.width + 2 * pad)), height: Math.min(innerHeight - y, Math.ceil(r.height + 2 * pad)) };`);
      if (!rect) console.log(`  ${name}: nothing matches ${sel}, the whole window instead`);
    }
    const img = await wc.capturePage(rect || undefined);
    fs.writeFileSync(path.join(dir, `${String(++n).padStart(2, "0")}-${name}.png`), img.toPNG());
  };
  /** the sync routes answer from fixture `name` and the page asks again from scratch, on `page` */
  const fixture = (name, page) => js(`
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    const m = SyncMock.create(${JSON.stringify(name)}, { home: ${JSON.stringify(HOME)}, version: APP.version });
    SyncMock.install(window, m, { uids: [m.uids.R1, m.uids.R2] });
    window.__mock = m;
    clearTimeout(SYNC.timer);
    Object.assign(SYNC, { st: null, none: false, sig: '', mark: undefined, quiet: 0, due: false, viewCheck: false, later: {},
      avail: null, audio: null, extrasAt: 0, det: null, whatOpen: false, wiz: null, rev: null, audDlg: false });
    DATA = await api('/api/state');
    if (${JSON.stringify(page || "")} && PAGE !== ${JSON.stringify(page || "")}) go(${JSON.stringify(page || "")});
    await syncPoll();
    render();
    if (PAGE === 'settings' || PAGE === 'collection') syncPageShown();
    document.getElementById('page-body').scrollTop = 0;`);
  /** scroll the page so that `sel` is near the top */
  const scrollTo = (sel) => js(`const el = document.querySelector(${JSON.stringify(sel)}), b = document.getElementById('page-body');
    if (el && b) b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - 16;`);
  const step = async (code, ms = 250) => { await js(code); await sleep(ms); };

  for (const theme of ["light", "dark"]) {
    dir = path.join(OUT, theme); n = 0;
    fs.mkdirSync(dir, { recursive: true });
    nativeTheme.themeSource = theme;
    await js(`setTheme('${theme}');`);

    // ---- the Settings card ----
    for (const fx of ["off", "synced", "alone", "syncing", "conflicts", "private-unset", "error", "paused", "read-only", "waiting", "new-computer"]) {
      await fixture(fx, "settings");
      await sleep(200);
      await scrollTo("[data-sync-card]");
      await shot("card-" + fx, "[data-sync-card]");
    }
    await fixture("synced", "settings");
    await step(`const d = document.querySelector('.sync-what'); if (d) { d.open = true; SYNC.whatOpen = true; }`);
    await scrollTo("[data-sync-card]");
    await shot("card-what", "[data-sync-card]");
    await scrollTo("[data-sync-card]");
    await shot("settings-page");

    // ---- the Collection card (Settings) and the Collection page ----
    for (const fx of ["dormant", "locked"]) {
      await fixture(fx, "settings");
      await sleep(400);
      await js(`const c = document.querySelector('[data-sync-coll]:not(:empty)') || document.querySelector('.sync-root-tags:not(:empty)');
        const card = c && c.closest('.card'); if (card) card.setAttribute('data-shot', '1');`);
      await scrollTo("[data-shot]");
      await shot("collection-settings-" + fx, "[data-shot]");
      await js(`document.querySelectorAll('[data-shot]').forEach(e => e.removeAttribute('data-shot'));`);
    }
    await fixture("dormant", "collection");
    await sleep(800);
    await shot("collection-page");
    // sync off, a music folder in a cloud drive (availability's unsynced_cloud)
    await fixture("unsynced", "collection");
    await sleep(800);
    await shot("collection-unsynced", "#page-body > .sync-notes");

    // ---- files only in the cloud (the music side's fields, put on this server's rows here) ----
    const cloudRows = `for (const r of (DATA.tracks || []).filter(r => r.file).slice(0, 3)) Object.assign(r, { cloud_only: true, unprobed: true, tagged: null, incompat: null });
      const t = (DATA.tracks || []).filter(r => r.file && !r.cloud_only)[0]; if (t) Object.assign(t, { cloud_only: true, tagged: false });
      DATA.cloud_only = 4;`;
    await fixture("synced", "prepare");
    await step(cloudRows + ` render();`, 500);
    await shot("cloud-prepare");
    await step(`HFILTER = 'all'; go('have');`, 600);
    await step(cloudRows + ` render();`, 500);
    await shot("cloud-have");
    await step(`go('collection');`, 1200);
    await step(`if (COLL && COLL.files) { COLL.files.slice(0, 3).forEach(f => Object.assign(f, { cloud_only: true, unprobed: true, tagged: null, incompat: null })); COLL.cloud_only = 3; } render();`, 500);
    await shot("cloud-collection");
    await step(`go('keys');`, 1500);
    await step(`if (KEYS && KEYS.files) { KEYS.files.slice(0, 3).forEach(f => { f.cloud_only = true; }); render(); }`, 500);
    await shot("cloud-keys");
    // a report: files left out, a run another computer stopped
    await step(`go('prepare');`, 500);
    await step(`toast(fileReport({ done: 3, errors: [], error_items: [], cloud_only: 2, stopped: { code: 'sync_locked', text: 'x', vars: { machine_name: 'Studio PC', op: 'tags', since: Date.now() } } }, 'tags.tagFailed', 'tags.tagDone')[0], true);`, 300);
    await shot("cloud-report-toast", "#toast");
    // Undo of a file another computer changed since: asked first (/api/undo answers with undo_report.changed)
    await step(`const f0 = window.fetch; window.__f0 = f0;
      window.fetch = async (u, i) => String(u).startsWith('/api/undo') ? new Response(JSON.stringify(Object.assign({}, DATA, { undo_report: { done: 0, errors: [], error_items: [],
        changed: [{ key: 'f:x', at: 1, name: 'Ida Lennox - Second Sun (Extended Mix).wav' }] } })), { headers: { 'Content-Type': 'application/json' } }) : f0(u, i);
      undoRefs([{ key: 'f:x', at: 1 }]);`, 700);
    await shot("undo-changed", ".dialog");
    await step(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); window.fetch = window.__f0;`, 400);

    // ---- the notes on top of the pages ----
    for (const fx of ["new-computer", "conflicts", "private-unset", "locked", "error", "paused"]) {
      await fixture(fx, "missing");
      await shot("notes-" + fx, "#page-body > .sync-notes");
    }

    // ---- set up sync ----
    await fixture("off-private", "settings");
    await step(`syncSetup();`, 600);
    await shot("setup-1-folder", ".dialog");
    await step(`syncWizPick('other'); document.querySelector('.dialog input[data-k=other]').value = '/'; syncWizCheckOther();`, 500);
    await shot("setup-1-refused", ".dialog");
    await step(`document.querySelector('.dialog input[data-k=other]').value = '/Volumes/NAS/sync'; syncWizCheckOther();`, 500);
    await shot("setup-1-not-cloud", ".dialog");
    await step(`syncWizPick(0);`, 500);
    await shot("setup-1-ok", ".dialog");
    await step(`await syncWizNext();`, 400);
    await shot("setup-2-what", ".dialog");
    await step(`syncWizPriv('accepted');`);
    await shot("setup-2-what-chosen", ".dialog");
    await step(`await syncWizNext();`, 400);
    await shot("setup-3-offline", ".dialog");
    await step(`await syncWizApply();`, 500);
    await shot("setup-4-done", ".dialog");
    await step(`SYNC.wiz && SYNC.wiz.done(null);`, 400);

    // ---- use a setup from a cloud folder: the welcome screen, then the join ----
    await fixture("join", "missing");
    await step(`DATA = Object.assign({}, DATA, { libraries: [] }); render();`, 400);
    await shot("welcome-join");
    await step(`syncJoin();`, 600);
    await step(`syncWizPick(0);`, 500);
    await shot("join-1-folder", ".dialog");
    await step(`await syncWizNext();`, 600);
    await shot("join-2-roots", ".dialog");
    await step(`await syncRootProbe(1, ${JSON.stringify(HOME + "/Music/Techno")}); syncRootAway(2, true); syncAmbPick(0, 1);`, 400);
    await step(`const b = document.querySelector('.dialog .dlg-body'); if (b) b.scrollTop = b.scrollHeight;`);
    await shot("join-2-roots-chosen", ".dialog");
    await step(`await syncWizNext();`, 400);
    await shot("join-3-what", ".dialog");
    await step(`syncWizPriv('declined'); syncWizBulk('ask'); syncWizMachine('inbox_dir', true); const b = document.querySelector('.dialog .dlg-body'); if (b) b.scrollTop = b.scrollHeight;`);
    await shot("join-3-what-bottom", ".dialog");
    await step(`await syncWizNext();`, 400);
    await shot("join-4-offline", ".dialog");
    await step(`await syncWizApply();`, 800);
    await shot("join-5-done", ".dialog");
    await step(`SYNC.wiz && SYNC.wiz.done(null);`, 400);

    // ---- the differences, Stop syncing, the music conflict copies ----
    await fixture("conflicts", "settings");
    await step(`syncReview();`, 600);
    await shot("review", ".dialog");
    await step(`syncRevPick(0, 'remote'); syncRevPick(2, 'local');`);
    await step(`const b = document.querySelector('.dialog .dlg-body'); if (b) b.scrollTop = b.scrollHeight;`);
    await shot("review-picked", ".dialog");
    await step(`SYNC.rev && SYNC.rev.done(null);`, 400);
    await fixture("synced", "settings");
    await step(`syncStop();`, 500);
    await shot("stop", ".dialog");
    await step(`const r = document.querySelector('.dialog input[name=sync-stop][value=all]'); r.checked = true; r.dispatchEvent(new Event('change'));`);
    await shot("stop-all", ".dialog");
    await step(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`, 400);
    await fixture("dormant", "collection");
    await sleep(500);
    await step(`syncAudioReview();`, 600);
    await shot("audio", ".dialog");
    await step(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`, 400);
    await step(`syncKeepHelp('gdrive');`, 500);
    await shot("keep-help", ".dialog");
    await step(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`, 400);

    // ---- 423: another computer is at work in the folder ----
    await fixture("locked", "missing");
    await step(`try { await api('/api/tag', { all: true }); } catch (e) { toast(errText(e), true); }`, 300);
    await shot("locked-toast", "#toast");
    console.log(`  ${theme}: ${n} pictures`);
  }
}).then(() => end(0), (e) => { console.error(e); end(1); });
