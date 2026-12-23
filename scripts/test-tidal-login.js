/* The TIDAL login window and its file in Electron itself (npm run test:tidal-login; by hand, not in CI: Linux has no display there).
 *
 * A hidden, muted Electron opens the sign-in window of src/tidallogin.ts. The pages come from `protocol.handle` inside the window's
 * own partition (no network, nothing is served to anyone else) and try every way to reach the redirect and the local addresses.
 * Checks: the redirect `http://127.0.0.1/?code=x&state=y` is caught (a script navigation, a request, a popup) and handed over once,
 * and reaches no server; every other local address (`127.0.0.1:<port of a test server>`, `localhost`) is blocked with 0 hits; another
 * https link opens in the browser and not in the window; the partition holds nothing afterwards; the login file holds no token as text
 * and its mode is 0600. Chromium's `use-mock-keychain` switch is set before `ready` and the data folder is a temporary one, so the real
 * macOS Keychain is never opened. One `ok` or `FAIL` line per check, exit 1 on a failure. */
"use strict";
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { app, BrowserWindow, safeStorage, session } = require("electron");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-tidal-login-"));
for (const k of Object.keys(process.env)) if (/^(DJ_HQ_|DJHQ_)/.test(k)) delete process.env[k];
app.setPath("userData", path.join(tmp, "profile"));
app.commandLine.appendSwitch("mute-audio");
app.commandLine.appendSwitch("use-mock-keychain");
if (app.dock) { app.setActivationPolicy("prohibited"); app.dock.hide(); }
process.noDeprecation = true;   // Electron 45 warns that safeStorage's synchronous calls will go; the login file is read on a sync path
app.on("window-all-closed", () => {});   // the run ends by itself (a check closes the last window)
const watchdog = setTimeout(() => { console.error("FAIL the run did not finish in 90 seconds"); app.exit(1); }, 90000);

const { tidalWindow, tidalStore, loginHostOk } = require("../dist/tidallogin");
const { TIDAL_PARTITION } = require("../dist/partitions");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = 0;
const report = (ok, what, detail) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || !detail ? "" : ": " + detail}`); };
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error("no answer in time: " + what); })]);

app.whenReady().then(async () => {
  // a server on this computer that must never be reached
  const hits = [];
  const server = http.createServer((req, res) => { hits.push(req.url); res.end("reached"); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const PORT = server.address().port;

  const ses = session.fromPartition(TIDAL_PARTITION);
  // what the pages are, and what a request that really gets out would hit (nothing may: the handler records it)
  const reached = [], opened = [];
  let report1 = null;
  const page = (body) => new Response(`<!doctype html><title>t</title><body>${body}</body>`, { headers: { "content-type": "text/html" } });
  const handler = async (req) => {
    const u = new URL(req.url);
    if (u.hostname === "login.tidal.com") {
      const mode = u.searchParams.get("mode");
      const redirect = "http://127.0.0.1/?code=x&state=y";
      switch (mode) {
        case "nav": return page(`<script>document.cookie="sess=secret-cookie; path=/"; localStorage.setItem("k","secret-storage"); location.href=${JSON.stringify(redirect)}</script>`);
        case "fetch": return page(`<script>fetch(${JSON.stringify(redirect)}).catch(()=>{})</script>`);
        case "image": return page(`<img src=${JSON.stringify(redirect)}>`);
        case "popup": return page(`<script>window.open(${JSON.stringify(redirect)})</script>`);
        case "own-port": return page(`<script>fetch("http://127.0.0.1:${PORT}/?code=x&state=y").catch(()=>{}); setTimeout(()=>{location.href="http://127.0.0.1:${PORT}/?code=x&state=y"},200)</script>`);
        case "localhost": return page(`<script>fetch("http://localhost/?code=x&state=y").catch(()=>{}); fetch("http://localhost:${PORT}/").catch(()=>{}); setTimeout(()=>{location.href="http://localhost/?code=x&state=y"},200)</script>`);
        case "ipv6": return page(`<script>fetch("http://[::1]:${PORT}/").catch(()=>{}); setTimeout(()=>{location.href="http://127.0.0.2/?code=x&state=y"},200)</script>`);
        case "external": return page(`<script>location.href="https://example.test/offer"</script>`);
        case "popup-external": return page(`<script>window.open("https://example.test/popup")</script>`);
        case "google": return page(`<script>location.href="https://accounts.google.com/hop"</script>`);
        case "popup-google": return page(`<script>window.open("https://accounts.google.com/hop")</script>`);
        case "inspect": return page(`<script>document.title = "cookie=[" + document.cookie + "] storage=" + localStorage.length</script>`);
        default: return page("sign in");
      }
    }
    // Google's sign-in: after the account it redirects to the country domain, which sets its cookies and goes on
    if (u.href === "https://accounts.google.com/hop") return new Response(null, { status: 302, headers: { location: "https://accounts.google.pl/accounts/SetSID?x=1" } });
    if (u.hostname === "accounts.google.pl") return page(`<script>location.href="http://127.0.0.1/?code=g&state=y"</script>`);
    reached.push(req.url);
    return new Response("reached", { status: 200 });
  };
  ses.protocol.handle("https", handler);
  ses.protocol.handle("http", handler);

  const parent = new BrowserWindow({ show: false });
  parent.webContents.setAudioMuted(true);
  const win = tidalWindow({ parent: () => parent, title: () => "Connect TIDAL", openExternal: (u) => opened.push(u), show: false });
  const login = (mode) => `https://login.tidal.com/authorize?mode=${mode}`;
  const localReached = () => [...reached, ...hits.map((h) => "server:" + h)].filter((u) => /127\.|localhost|\[::1\]|^server:/.test(u));

  // 1-3: the redirect, caught by a script navigation, a request, an image and a popup, and handed over once
  for (const [mode, label] of [["nav", "a script navigation"], ["fetch", "a request from a script"], ["image", "an image"], ["popup", "a popup"]]) {
    const url = await withTimeout(win.open(login(mode)), 10000, mode).catch((e) => "ERR " + e.message);
    report(url === "http://127.0.0.1/?code=x&state=y", `the redirect is caught: ${label}`, String(url));
  }
  report(localReached().length === 0, "no request reached a server or a handler on this computer", JSON.stringify(localReached()));

  // Google's sign-in passes through its country domain: in the window, not in the browser
  for (const mode of ["google", "popup-google"]) {
    const url = await withTimeout(win.open(login(mode)), 10000, mode).catch((e) => "ERR " + e.message);
    report(url === "http://127.0.0.1/?code=g&state=y" && opened.length === 0, `Google's country domain stays in the window (${mode})`, `${url}; opened ${JSON.stringify(opened)}`);
    win.close();
  }
  const may = ["https://accounts.google.pl/accounts/SetSID", "https://accounts.google.co.uk/", "https://accounts.google.com.br/", "https://accounts.youtube.com/", "https://login.tidal.com/"];
  const mayNot = ["http://accounts.google.pl/", "https://www.google.pl/", "https://accounts.google.xyz/", "https://accounts.google.pl.example.test/", "https://x-accounts.google.pl/", "https://accounts.google.com.example.test/"];
  report(may.every(loginHostOk) && !mayNot.some(loginHostOk), "the window's hosts: Google's own country domains, accounts only", JSON.stringify([may.filter((u) => !loginHostOk(u)), mayNot.filter(loginHostOk)]));

  // 4: the partition is empty afterwards (the nav page set a cookie and local storage)
  const cookies = await ses.cookies.get({});
  const probe = new Promise((ok) => {
    const w = new BrowserWindow({ show: false, webPreferences: { partition: TIDAL_PARTITION, sandbox: true, contextIsolation: true } });
    w.webContents.setAudioMuted(true);
    w.webContents.once("did-finish-load", async () => { ok(await w.webContents.executeJavaScript(`"cookie=[" + document.cookie + "] storage=" + localStorage.length`)); w.destroy(); });
    w.loadURL(login("inspect"));
  });
  const seen = await withTimeout(probe, 10000, "inspect");
  report(cookies.length === 0 && /cookie=\[\] storage=0/.test(seen), "the partition is empty after an attempt", `${cookies.length} cookies; the page saw ${seen}`);

  // 5-8: every other address on this computer is blocked; the window stays, and closing it ends the attempt
  for (const [mode, label] of [["own-port", "127.0.0.1 with the port of a test server"], ["localhost", "localhost"], ["ipv6", "[::1] and another 127.x address"]]) {
    let result = "pending";
    const p = win.open(login(mode)).then((v) => { result = v; });
    await sleep(1500);
    report(result === "pending", `${label} is not the redirect: the attempt goes on`, String(result));
    report(localReached().length === 0, `${label} is blocked with 0 hits`, JSON.stringify(localReached()));
    win.close();
    await withTimeout(p, 10000, "close " + mode);
    report(result === null, `closing the window ends the attempt with no answer (${mode})`, String(result));
  }

  // 9: another https link opens in the browser and never in the window
  for (const mode of ["external", "popup-external"]) {
    let result = "pending";
    const p = win.open(login(mode)).then((v) => { result = v; });
    await sleep(1500);
    report(result === "pending" && opened.some((u) => u.startsWith("https://example.test/")), `another https link opens in the browser (${mode})`, `${result}; opened ${JSON.stringify(opened)}`);
    report(!reached.some((u) => u.startsWith("https://example.test/")), `and is not loaded in the window (${mode})`, JSON.stringify(reached));
    win.close();
    await withTimeout(p, 10000, "close " + mode);
  }

  // 10: closing the main window ends the attempt
  {
    let result = "pending";
    const p = win.open(login("plain")).then((v) => { result = v; });
    await sleep(800);
    parent.destroy();
    await withTimeout(p, 10000, "parent closed");
    report(result === null, "closing the main window ends the attempt", String(result));
  }

  // 11-14: the file
  const file = path.join(tmp, "tidal-login.json");
  let calls = 0;
  const spy = { isEncryptionAvailable: () => { calls++; return safeStorage.isEncryptionAvailable(); }, encryptString: (s) => { calls++; return safeStorage.encryptString(s); }, decryptString: (b) => { calls++; return safeStorage.decryptString(b); } };
  const store = tidalStore(file, spy);
  report(store.load() === null && calls === 0, "a file that does not exist is no login and safeStorage is not touched", `calls ${calls}`);
  const login1 = { access: "acc-secret-1", refresh: "ref-secret-1", exp: 123456789, scope: "playlists.read collection.read user.read", user: { id: "u-1", name: "Kora", country: "DE" } };
  const kept = store.save(login1);
  const raw = fs.readFileSync(file, "utf8");
  const decoded = Buffer.from(JSON.parse(raw).data, "base64").toString("latin1");
  const leaked = ["acc-secret-1", "ref-secret-1", "Kora"].filter((t) => raw.includes(t) || decoded.includes(t));
  report(kept === true && JSON.parse(raw).v === 1 && leaked.length === 0, "the saved file holds no token as text", `kept ${kept}, leaked ${JSON.stringify(leaked)}`);
  if (process.platform !== "win32") report((fs.statSync(file).mode & 0o777) === 0o600, "the saved file is mode 0600", (fs.statSync(file).mode & 0o777).toString(8));
  report(JSON.stringify(store.load()) === JSON.stringify(login1), "the saved login reads back as it was");
  fs.writeFileSync(file, "not json");
  report(store.load() === "unreadable" && fs.readFileSync(file, "utf8") === "not json", "a file that cannot be read is unreadable and is left as it is");
  fs.writeFileSync(file, JSON.stringify({ v: 1, data: Buffer.from("garbage").toString("base64") }));
  report(store.load() === "unreadable", "a file that cannot be decrypted is unreadable");
  const none = tidalStore(file, { isEncryptionAvailable: () => false, encryptString: () => { throw new Error("no"); }, decryptString: () => { throw new Error("no"); } });
  report(none.save(login1) === false && !fs.existsSync(file), "with no encryption nothing is written (and an older file does not outlive the login)");
  store.save(login1);
  store.clear();
  report(!fs.existsSync(file), "clear removes the file");

  server.close();
  clearTimeout(watchdog);
  fs.rmSync(tmp, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
}).catch((e) => { console.error("FAIL " + (e && e.stack || e)); app.exit(1); });
