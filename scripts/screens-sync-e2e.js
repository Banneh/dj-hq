/* The sync screens against two real engines, for a layout and wording check: the world of
 * test:sync-e2e (scripts/lib/sync-world.js: "Studio-A" and "Laptop-B", a pretend Google Drive with
 * the sync folder and a music folder), each state made through the HTTP API as the e2e test does
 * and shown by the page in four hidden windows at once: English and Polish, light and dark.
 *
 *   npm run screens:sync-e2e          (KEEP=1 keeps the temp folder)
 *
 * Covers: the Settings card off / on, set up sync step by step, the join step by step (a folder
 * proposed by its place in the drive, a crate by its name, a file to confirm), the Collection with
 * a file only in the cloud, a difference asked about (note + dialog), another computer at work in a
 * folder (note + a refused delete), a music conflict copy, Stop syncing.
 * Writes sync-e2e-screens/<lang>-<theme>/NN-name.png (git-ignored); a picture of one part
 * (a dialog, a card, the notes) is cut to that part. Only temp folders and synthetic WAVs; nothing
 * of yours is read. */
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

const SCALE = Number(process.env.DJHQ_SCREENS_SCALE) || 1;
app.commandLine.appendSwitch("force-device-scale-factor", String(SCALE));
app.commandLine.appendSwitch("mute-audio");

const { createWorld, wav, waitFor, same, sleep, WIN } = require("./lib/sync-world");
const ROOT = path.resolve(__dirname, "..");
const VERSION = require("../package.json").version;
const OUT = path.join(ROOT, "sync-e2e-screens");
const VARIANTS = [["en", "light"], ["en", "dark"], ["pl", "light"], ["pl", "dark"]];

let world = null, ended = false;
async function end(code) {
  if (ended) return;
  ended = true;
  try { if (world) { const gone = await world.close(!!process.env.KEEP); if (!gone) console.log("temp folder: " + world.T); } }
  catch (e) { console.error(e); }
  app.exit(code);
}
process.on("SIGINT", () => end(130));
process.on("SIGTERM", () => end(143));

app.whenReady().then(async () => {
  const W = world = createWorld({ prefix: "djhq-sync-screens-", prefs: { tourDone: true, newsSeen: VERSION } });
  const { api, status, conflicts, settle, TECHNO, CRATE_A, CRATE_B, DEEP, U_T, U_C, cloud } = W;
  const ok = (r, what) => { if (!r || r.http !== 200) throw new Error(what + ": " + JSON.stringify(r).slice(0, 400)); return r; };
  cloud.start();
  await W.start("A", { leaseTiming: { lingerMs: 25000 } });   // A keeps its lease a while: B's refusal can be shown
  await W.start("B");

  fs.rmSync(OUT, { recursive: true, force: true });
  console.log("writing " + path.relative(ROOT, OUT) + "/");
  const wins = VARIANTS.map(([lang, theme]) => {
    const win = new BrowserWindow({
      width: 1280, height: 860, useContentSize: true, show: false,
      backgroundColor: theme === "dark" ? "#141416" : "#f2f2ef",
      // a session each: the page keeps its theme in localStorage, which windows of one origin share
      webPreferences: { backgroundThrottling: false, partition: `djhq-screens-${lang}-${theme}` },
    });
    const dir = path.join(OUT, `${lang}-${theme}`);
    fs.mkdirSync(dir, { recursive: true });
    win.webContents.setAudioMuted(true);
    win.webContents.on("console-message", (e, level, message) => { if (level >= 2) console.log(`  page ${lang}-${theme}: ${message}`); });
    return { win, wc: win.webContents, lang, theme, dir };
  });
  const each = (fn) => Promise.all(wins.map(fn));
  const js = (code) => each((v) => v.wc.executeJavaScript(`(async () => { ${code} })()`, true));
  /** the mode on screen, without saving it (setTheme would write the shared preference) */
  const mode = () => each((v) => v.wc.executeJavaScript(`THEME = ${JSON.stringify(v.theme)}; applyTheme(); 0`, true));
  let on = "";
  /** every window on server `name`, page `page` */
  async function load(name, page) {
    on = name;
    await each((v) => v.wc.loadURL(`http://127.0.0.1:${W.SRV[name].port}/?titlebar=inset&lang=${v.lang}`));
    await sleep(1500);   // first scan + render + the sync status
    await mode();
    if (page) { await js(`go(${JSON.stringify(page)});`); await sleep(900); }
  }
  const step = async (code, ms = 400) => { await js(code); await sleep(ms); };
  /** scroll the page so that `sel` is near the top */
  const scrollTo = (sel) => js(`const el = document.querySelector(${JSON.stringify(sel)}), b = document.getElementById('page-body');
    if (el && b) b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - 16;`);
  const bottom = () => js(`const b = document.querySelector('.dialog .dlg-body'); if (b) b.scrollTop = b.scrollHeight;`);
  let n = 0;
  /** the window, or only the part `sel` matches (with a margin), in all four */
  async function shot(name, sel) {
    await mode();
    await sleep(450);
    const file = `${String(++n).padStart(2, "0")}-${on}-${name}.png`;
    await each(async (v) => {
      let rect = null;
      if (sel) {
        rect = await v.wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null;
          const r = el.getBoundingClientRect(), pad = 14;
          const x = Math.max(0, Math.floor(r.left - pad)), y = Math.max(0, Math.floor(r.top - pad));
          return { x, y, width: Math.min(innerWidth - x, Math.ceil(r.width + 2 * pad)), height: Math.min(innerHeight - y, Math.ceil(r.height + 2 * pad)) }; })()`, true);
        if (!rect) console.log(`  ${file} ${v.lang}-${v.theme}: nothing matches ${sel}, the whole window instead`);
      }
      const img = await v.wc.capturePage(rect || undefined);
      fs.writeFileSync(path.join(v.dir, file), img.toPNG());
    });
    console.log("  " + file);
  }

  // ---- A, before sync: its marks, the card, set up step by step ----
  ok(await api("A", "/api/collection/view", {}), "A's collection");
  for (const f of [path.join(CRATE_A, "Live", "Same.wav"), path.join(CRATE_A, "2026", "Deep Space.wav"), path.join(CRATE_A, "Intro.wav")])
    ok(await api("A", "/api/no-sc", { file: f }), "no-sc");
  ok(await api("A", "/api/assign", { id: 1001, file: DEEP }), "pin");
  ok(await api("A", "/api/track/cues", { path: DEEP, cues: [{ kind: "memory", ms: 500, comment: "intro" }, { kind: "hot", slot: 0, ms: 1000 }] }), "cues");
  await load("A", "settings");
  await scrollTo("[data-sync-card]");
  await shot("card-off", "[data-sync-card]");
  await step(`syncSetup();`, 1800);   // the drive found, its folder checked
  await shot("setup-1-folder", ".dialog");
  await step(`await syncWizNext();`, 600);
  await shot("setup-2-what", ".dialog");
  await bottom();
  await shot("setup-2-what-bottom", ".dialog");
  await step(`await syncWizNext();`, 600);
  await shot("setup-3-offline", ".dialog");
  // switched on once (through the API), its answer shown by every window's dialog
  const on1 = ok(await api("A", "/api/sync/enable", { folder: cloud.replica("A"), scope: { settings: true, playlists: true, files: true }, private_links: "declined" }), "enable");
  await step(`const W = SYNC.wiz; if (W) { W.result = ${JSON.stringify(on1)}; W.folder = W.folder || ${JSON.stringify(on1.folder || "")}; W.busy = false; W.step = 'done'; syncTake(W.result); syncWizPaint(); }`, 500);
  await shot("setup-4-done", ".dialog");
  await step(`SYNC.wiz && SYNC.wiz.done(null); await syncPoll(); render(); syncPageShown();`, 1200);
  await scrollTo("[data-sync-card]");
  await shot("card-on-alone", "[data-sync-card]");

  // ---- B: the drive brings everything; a file only in the cloud; the join step by step ----
  await waitFor("the music and the manifest on B", () => ["deep dive master.wav", "Kick Loop.wav", "Cloud Only.wav", "Junk.wav"].every((f) => same(TECHNO("B", f), TECHNO("A", f)))
    && fs.existsSync(path.join(W.SYNC("B"), "djhq-sync.json")), 30000);
  if (!WIN) cloud.evict("B", W.TECH_REL("Cloud Only.wav"));
  ok(await api("B", "/api/collection/view", {}), "B's collection");
  await load("B", "settings");
  await scrollTo("[data-sync-card]");
  await shot("card-off-setup-found", "[data-sync-card]");
  await step(`syncJoin();`, 1800);
  await shot("join-1-folder", ".dialog");
  await step(`await syncWizNext();`, 2500);   // the plan
  await shot("join-2-roots", ".dialog");
  await bottom();
  await shot("join-2-roots-bottom", ".dialog");
  await step(`await syncWizNext();`, 600);
  await shot("join-3-what", ".dialog");
  await step(`syncWizPriv('declined');`);   // a join always asks about private links
  await bottom();
  await shot("join-3-what-bottom", ".dialog");
  await step(`await syncWizNext();`, 600);
  await shot("join-4-offline", ".dialog");
  const on2 = ok(await api("B", "/api/sync/join/apply", { folder: cloud.replica("B"), roots: { [U_T]: TECHNO("B"), [U_C]: CRATE_B },
    files: { [`@${U_C}/Intro.wav`]: null }, scope: { settings: true, playlists: true, files: true }, private_links: "declined", bulk: "ask" }), "join");
  await step(`const W = SYNC.wiz; if (W) { W.result = ${JSON.stringify(on2)}; W.busy = false; W.step = 'done'; syncTake(W.result); syncWizPaint(); }`, 500);
  await shot("join-5-done", ".dialog");
  const left = await conflicts("B");
  if (left.length) ok(await api("B", "/api/sync/conflicts/resolve", { items: left.map((i) => ({ id: i.id, pick: "remote" })) }), "first differences");
  await settle("B joined");
  await load("B", "settings");
  await scrollTo("[data-sync-card]");
  await shot("card-on", "[data-sync-card]");
  await step(`const d = document.querySelector('.sync-what'); if (d) { d.open = true; SYNC.whatOpen = true; }`);
  await scrollTo("[data-sync-card]");
  await shot("card-on-what", "[data-sync-card]");
  await js(`const c = document.querySelector('[data-sync-coll]:not(:empty)') || document.querySelector('.sync-root-tags:not(:empty)');
    const card = c && c.closest('.card'); if (card) card.setAttribute('data-shot', '1');`);
  await scrollTo("[data-shot]");
  await shot("settings-collection", "[data-shot]");
  await load("B", "collection");
  await sleep(1200);
  await shot("collection");
  await load("B", "missing");
  await shot("missing");

  // ---- a difference asked about: the note on top, the dialog ----
  await settle("quiet before the edits");
  cloud.pause("A"); cloud.pause("B");
  await Promise.all([
    api("A", "/api/track/cues", { path: TECHNO("A", "Kick Loop.wav"), cues: [{ kind: "hot", slot: 1, ms: 2000 }] }),
    api("B", "/api/track/cues", { path: TECHNO("B", "Kick Loop.wav"), cues: [{ kind: "hot", slot: 1, ms: 3000, comment: "drop" }] }),
    api("A", "/api/settings", { key_format: "openkey" }),
    api("B", "/api/settings", { key_format: "musical" }),
  ]);
  await waitFor("both wrote", async () => { for (const x of ["A", "B"]) { const s = await status(x); if (s.syncing || s.pending) return false; } return true; });
  await sleep(1500);
  cloud.pause("A", false); cloud.pause("B", false);
  let asks = "";
  await waitFor("a computer asks", async () => { for (const x of ["A", "B"]) if ((await conflicts(x)).length) { asks = x; return true; } return false; }, 30000);
  await sleep(1500);
  await load(asks, "missing");
  await shot("notes-differences", "#page-body > .sync-notes");
  await step(`syncReview();`, 1200);
  await shot("review", ".dialog");
  await bottom();
  await shot("review-bottom", ".dialog");
  await step(`SYNC.rev && SYNC.rev.done && SYNC.rev.done(null); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`, 400);
  ok(await api(asks, "/api/sync/conflicts/resolve", { items: (await conflicts(asks)).map((i) => ({ id: i.id, pick: "local" })) }), "resolve");
  await settle("the same everywhere", async () => !(await conflicts("A")).length && !(await conflicts("B")).length);

  // ---- another computer at work in a folder: the note on top, a refused delete ----
  ok(await api("A", "/api/rename", { pattern: "at", keys: [DEEP] }), "A's rename");
  await waitFor("A's claim on B", async () => ((await status("B")).locks || []).some((l) => !l.self), 15000);
  await load("B", "collection");
  await sleep(800);
  await shot("notes-locked", "#page-body > .sync-notes");
  // what Delete answers (coDelete without its dialog)
  await step(`try { await api('/api/collection/delete', { files: [${JSON.stringify(TECHNO("B", "Junk.wav"))}] }); toast('?'); } catch (e) { toast(t('common.error', { msg: errText(e) }), true); }`, 500);
  await shot("locked-toast", "#toast");
  await settle("A done", undefined, 90000);

  // ---- a music file changed on both: the drive's conflict copy ----
  cloud.pause("A"); cloud.pause("B");
  wav(TECHNO("A", "Kick Loop.wav"), 1.2, 250);   // edited in another program on each computer
  wav(TECHNO("B", "Kick Loop.wav"), 1.4, 260);
  cloud.pause("A", false); cloud.pause("B", false);
  await waitFor("the conflict copy on A", () => fs.existsSync(TECHNO("A", "Kick Loop (1).wav")), 30000);
  await waitFor("A lists it", async () => ((await api("A", "/api/sync/audio-conflicts")).items || []).length > 0, 20000);
  await load("A", "collection");
  await sleep(1000);
  await shot("collection-conflict-copy");
  await step(`syncAudioReview();`, 1000);
  await shot("audio-conflicts", ".dialog");
  await step(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));`, 400);

  // ---- Stop syncing ----
  await load("B", "settings");
  await step(`syncStop();`, 700);
  await shot("stop", ".dialog");
  await step(`const r = document.querySelector('.dialog input[name=sync-stop][value=all]'); if (r) { r.checked = true; r.dispatchEvent(new Event('change')); }`);
  await shot("stop-all", ".dialog");
  console.log(`${n} screens × ${wins.length}`);
}).then(() => end(0), (e) => { console.error(e); end(1); });
