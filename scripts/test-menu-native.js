/* The app menu on macOS in Electron itself (npm run test:menu-native; not in CI: Linux has no display there).
 *
 * A hidden, muted Electron opens a window with a page and a child WebContentsView with another (data: URLs, no network,
 * the view in its own non-persistent partition). The View menu is built as src/main.ts does: every role of MENU_KEYS,
 * all of them freed, through freeMenuItems for a Mac. Checks: (1) every built item keeps its role and has an empty
 * accelerator; (2) the reload item, clicked as a real click does (event, window, focused web contents = the child),
 * reloads the child and not the window's own page; (3) the zoom in item zooms the child and not the window's page.
 * One `ok` or `FAIL` line per check, exit 1 on a failure. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { app, BrowserWindow, Menu, WebContentsView } = require("electron");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-menu-native-"));
for (const k of Object.keys(process.env)) if (/^(DJ_HQ_|DJHQ_)/.test(k)) delete process.env[k];
app.setPath("userData", path.join(tmp, "profile"));
app.commandLine.appendSwitch("mute-audio");
if (app.dock) { app.setActivationPolicy("prohibited"); app.dock.hide(); }
const watchdog = setTimeout(() => { console.error("FAIL the run did not finish in 60 seconds"); app.exit(1); }, 60000);

const { MENU_KEYS, menuRolesFreed, freeMenuItems } = require("../dist/shortcuts");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = 0;
const report = (ok, what, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !detail ? "" : ": " + detail}`); };

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const view = new WebContentsView({ webPreferences: { partition: "djhq-menu-test" } });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 200, height: 200 });
  win.webContents.setAudioMuted(true); view.webContents.setAudioMuted(true);
  const loads = { shell: 0, guest: 0 };
  win.webContents.on("did-finish-load", () => loads.shell++);
  view.webContents.on("did-finish-load", () => loads.guest++);
  await win.loadURL("data:text/html,<title>shell</title>");
  await view.webContents.loadURL("data:text/html,<title>guest</title>");

  const roles = Object.values(MENU_KEYS).flat();
  const tpl = [{ label: "View", submenu: roles.map((role) => ({ role, label: role })) }];
  const combos = Object.keys(MENU_KEYS).map((code) => "Meta+" + code);
  freeMenuItems(tpl, new Set(menuRolesFreed(combos, "darwin")), "darwin");
  const menu = Menu.buildFromTemplate(tpl);
  Menu.setApplicationMenu(menu);
  const items = menu.items[0].submenu.items;
  const item = (role) => items.find((it) => it.role && it.role.toLowerCase() === role.toLowerCase());

  const bad = roles.filter((role) => { const it = item(role); return !it || it.accelerator !== ""; })
    .map((role) => `${role}: ${item(role) ? JSON.stringify(item(role).accelerator) : "no item"}`);
  report(!bad.length, "a freed item keeps its role and has an empty accelerator", bad.join("; "));

  // what a real click passes: the event, the focused window, the focused web contents (here the child view)
  const reload = item("reload");
  const before = { ...loads };
  reload.click(undefined, win, view.webContents);
  const until = Date.now() + 5000;
  while (loads.guest === before.guest && Date.now() < until) await sleep(50);
  await sleep(1000);
  report(loads.guest - before.guest === 1 && loads.shell - before.shell === 0, "Reload reloads the focused child view and not the window's page",
    `guest loaded ${loads.guest - before.guest}x, shell ${loads.shell - before.shell}x`);

  item("zoomIn").click(undefined, win, view.webContents);
  const zoom = { guest: view.webContents.zoomLevel, shell: win.webContents.zoomLevel };
  report(zoom.guest === 0.5 && zoom.shell === 0, "Zoom In zooms the focused child view and not the window's page", `guest ${zoom.guest}, shell ${zoom.shell}`);

  clearTimeout(watchdog);
  fs.rmSync(tmp, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error("FAIL " + (e && e.stack || e)); app.exit(1); });
