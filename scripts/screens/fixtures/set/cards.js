/* The cards of Settings, each as a `part` over the card: rekordbox (SET-04), the SoundCloud account
 * (SET-05), file conversion (SET-06), the shortcuts card (SET-07), the access key card (SET-08) and the
 * other cards (SET-09). A state sets the view in the page for the card it shows and gives it back. */
"use strict";
const L = require("./lib");
const { CLOCK } = require("../../profiles");

const clock = () => CLOCK[L.run().profile] || CLOCK.typical;
/** the app's `GET /api/app` with more fields */
const withApp = (extra) => ({ transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), ...extra } }) });

/** a card state: `has` finds the card; `prep` is page code; `check` and `text` are for the assert */
const card = (id, find, { has, text, prep = "", routes, boot, layers = ["core", "min"] } = {}) => ({
  id, kind: "part", profile: "typical", layers, covers: [], crop: "[data-shot]", ...(boot ? { boot } : {}),
  enter: L.cardEnter(find, { prep, routes }),
  assert: L.cardIs(has, text), leave: L.cardEnd,
});

// ---- SET-04: rekordbox ----
const RBX = { title: "settings.rbx.title" };
const rbxCard = (id, status, o) => card(id, RBX, { routes: { "POST /api/rekordbox": (req) => L.rbxRoute(typeof status === "function" ? status() : status)(req) }, ...o });
const at = () => clock() - 2 * 60 * 1000;

// ---- SET-08: the access key card, one answer of `GET /api/app` per state ----
const ACCESS = { title: "settings.access.title" };
/** the routes of one access state: `GET /api/app` with `access` and, for an unlocked one, `computers` as
 *  the answer of `POST /api/access/devices` */
const accessRoutes = (access, computers) => ({
  "GET /api/app": { transform: (_req, res) => ({ ...res, json: { ...(res.json || {}), access: typeof access === "function" ? access() : access } }) },
  ...(computers ? { "POST /api/access/devices": () => ({ json: typeof computers === "function" ? computers() : computers }) } : {}),
});
const accessCard = (id, access, { computers, ...o } = {}) => card(id, ACCESS, { boot: "access", routes: accessRoutes(access, computers), prep: "await accessRefresh(); return true;", ...o });
const checked = () => clock() - 3 * 3600 * 1000;
/** an unlocked card's `access`, and the key's computers as the app answers them (times in unix seconds) */
const UNLOCKED = () => ({ on: true, keyNo: 7, checked: checked(), devices: { used: 2, max: 3 }, build: 12 });
const SECOND = "Qm4tZ9wLc2VrT7nHb1xKpA";
const computer = (id, current, daysAdded, seenAgo, extra) => {
  const now = Math.floor(checked() / 1000);
  return { id, current, boundAt: now - daysAdded * 86400, lastSeen: now - seenAgo, app: "3.10.2", stale: false, ...extra };
};
const two = () => ({ ok: true, devices: { used: 2, max: 3 }, computers: [computer("hT3kWq8sNd5yBv0cXe6mRg", true, 40, 0), computer(SECOND, false, 12, 2 * 86400)] });
const three = () => ({ ...two(), computers: [...two().computers, computer("Z7pLr2fVjK9aMx4uSd1oEw", false, 300, 120 * 86400, { app: "3.8.0", stale: true })] });

/** Deactivate on the second computer, confirmed: the toast for one answer of `POST /api/access/deactivate`. The list
 *  asked for again after an `ok` has this computer only and a count of one; `check` is page code for the assert */
const deactivateToast = (id, cover, answer, text, check = "return true;") => ({
  id, kind: "toast", profile: "typical", layers: ["core", "min"], covers: [cover], boot: "access",
  async enter(win) {
    let gone = false;   // one window's own: two windows may run it at once
    const routes = accessRoutes(UNLOCKED, () => (gone ? { ok: true, devices: { used: 1, max: 3 }, computers: two().computers.slice(0, 1) } : two()));
    routes["POST /api/access/deactivate"] = () => { gone = !!answer.ok; return { json: answer }; };
    await L.cardEnter(ACCESS, { routes, prep: "await accessRefresh(); return true;" })(win);
    // pressed as a user does, from its button: the dialog gives the focus back to it
    await win.js(`const b = document.querySelector(${JSON.stringify(`[onclick="accessDeactivate('${SECOND}')"]`)}); b.focus(); b.click(); return true;`);
    await win.waitFor(".overlay .dialog [data-a=ok]");
    await win.click(".overlay .dialog [data-a=ok]");
    await win.waitFor("#toast.show");
    await win.idle();
    await win.tick(300);
  },
  assert: async (win) => {
    const said = await L.toastSays(text)(win);
    return said === true ? win.js(check) : said;
  },
  leave: async (win) => L.finish(win, { toast: true }),
});

// ---- SET-09m: the folder typed into the Downloads card (in the profile's sandbox; it does not exist)
const TYPED = () => L.home("Downloads", "DJ promos");
// ---- SET-09n: three folders typed one after another; the downloads folders each save sent, per window
const FOLDER = (n) => L.home("Downloads", "DJ promos " + n);
const SENT = new WeakMap();
/** POST /api/settings: a downloads folder is refused as the app refuses one that is not there; every other
 *  setting is taken (the view comes back with every one taken so far in the state, nothing is written) */
const settingsAnswer = () => {
  const taken = {};   // one state's own: two windows may run it at once
  return async (req) => {
    const b = req.body || {};
    if ("inbox_dir" in b) return { status: 400, json: { error: "that folder doesn't exist", code: "folder_not_found", vars: { dir: String(b.inbox_dir) } } };
    Object.assign(taken, b);
    const v = await L.view();
    return { json: { ...v, settings: { ...(v.settings || {}), ...taken } } };
  };
};

const SIGNED_OUT = `SC = { available: true, signed_in: false, me: null, can: null, now: null, url: '', captcha: false }; render(); return true;`;

const states = [
  rbxCard("SET-04a", { on: false, db_found: true }, { has: "input[type=checkbox]:not(:checked)", text: "t('settings.rbx.dbFound')" }),
  rbxCard("SET-04b", () => ({ on: true, db_found: true, backup: "master.db.djhq-backup", sync: { min: 5, at: at(), n: 12, error: null, copy: false } }),
    { has: "input[type=checkbox]:checked", text: "t('settings.rbx.restore')" }),
  rbxCard("SET-04c", { on: true, db_found: true, running: true, waiting: 3, held: true, analysis: "add", last: { added: 2 } }, { has: "[onclick='openRbSave()']", text: "tn('settings.rbx.pending', 3)" }),
  rbxCard("SET-04d", { driver: false, db_found: false }, { has: ".st-path-row", text: "t('settings.rbx.noDriver')" }),
  {
    id: "SET-04e", kind: "part", profile: "typical", layers: ["core", "min"], covers: [], crop: "[data-shot]",
    enter: L.cardEnter(RBX, { routes: { "POST /api/rekordbox": () => ({ json: { error: "rb_xml_unreadable" } }) } }),
    assert: L.cardIs(".st-path-row", "t('err.rb_xml_unreadable')"), leave: L.cardEnd,
  },

  // ---- SET-05: the SoundCloud account (boot sc: the card is drawn only where the app has the SoundCloud view) ----
  card("SET-05a", { title: "settings.account.title" }, { boot: "sc", has: "[onclick^='dcOpen']", text: "t('settings.account.textSignedOut')", prep: SIGNED_OUT,
    routes: { "POST /api/sc/status": () => ({ json: { available: true, signed_in: false, me: null, can: null, captcha: false, url: "", now: null, start: null } }) } }),
  card("SET-05b", { title: "settings.account.title" }, { boot: "sc", has: "[onclick='scSignOut()']", text: "t('settings.account.connected')", prep: "render(); return true;" }),

  // ---- SET-06: file conversion ----
  card("SET-06a", { has: "#st-originals" }, { has: "#st-aiff-count", text: "t('settings.conv.todoNone')", prep: "DATA.aiff = { on: false, wav: 0, todo: 0 }; render(); return true;" }),
  card("SET-06b", { has: "#st-originals" }, { has: "#st-aiff-convert:not(:disabled)", text: "tn('settings.conv.todo', 7)", prep: "DATA.aiff = { on: false, wav: 12, todo: 7 }; render(); return true;" }),
  card("SET-06c", { has: "#st-originals" }, { has: "#st-aiff-convert:disabled", text: "stAiffText()", prep: "DATA.aiff = { on: false, wav: 12, todo: 7 }; ST_AIFF = { done: 3, total: 7 }; render(); return true;" }),

  card("SET-06d", { has: "[onclick='openBackups()']" }, { has: "[onclick='openBackups()']", text: "t('backups.open')", prep: "DATA.backup_bytes = 1.8e9; render(); return true;" }),

  // ---- SET-07: the shortcuts card, three keys changed ----
  card("SET-07a", { has: "[onclick='openShortcuts()']" }, { has: "[onclick='openShortcuts()']", text: "tn('shortcuts.nChanged', 3)",
    prep: "PREFS.keys = { $v: 2, 'app.search': 'KeyK', 'dc.like': 'KeyH', 'piano.octDown': 'KeyV' }; KB.map = null; render(); return true;" }),

  // ---- SET-08: the access key card ----
  accessCard("SET-08a", { on: false }, { has: "#st-access", text: "t('settings.access.unlock')" }),
  accessCard("SET-08b", UNLOCKED, { computers: two, has: "[onclick^='accessCheckNow']", text: "t('settings.access.removeHint')" }),
  accessCard("SET-08c", { on: false, note: "not_accepted" }, { has: "#st-access-msg", text: "accessNote('not_accepted')" }),
  accessCard("SET-08d", () => ({ ...UNLOCKED(), restart: true, note: "update_app" }),
    { computers: two, has: "[onclick='accessRestart()']", text: "t('settings.access.restartHint')" }),
  accessCard("SET-08e", UNLOCKED, { computers: three, has: "[onclick^='accessDeactivate']", text: "t('settings.access.devStale')" }),
  accessCard("SET-08f", UNLOCKED, { computers: { ok: false, problem: "offline" }, has: "#st-access-devices", text: "t('settings.access.devFailed')" }),
  // SET-08g: Deactivate on the second computer asks first
  {
    id: "SET-08g", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["accessDeactivate#uiConfirm"], boot: "access",
    async enter(win) {
      await L.cardEnter(ACCESS, { routes: accessRoutes(UNLOCKED, two), prep: "await accessRefresh(); return true;" })(win);
      await win.js(`accessDeactivate(${JSON.stringify(SECOND)}); return true;`);
      await win.idle();
    },
    assert: L.dialogSays(`t('settings.access.deactivateAsk', { code: ${JSON.stringify(SECOND.slice(0, 6))} })`),
    leave: L.cardEnd,
  },
  // SET-08h to j: after yes, each answer's toast; after an ok the row is gone, the count is lower and the
  // keyboard is on Check now
  deactivateToast("SET-08h", "accessDeactivate#deactivated", { ok: true }, `t('settings.access.deactivated', { code: ${JSON.stringify(SECOND.slice(0, 6))} })`,
    `if (document.querySelector("[onclick^='accessDeactivate']")) return 'the deactivated computer still has its row';
     if (!document.activeElement.matches("[onclick^='accessCheckNow']")) return 'the focus is not on Check now';
     const want = tn('settings.access.devices', 3, { used: I18N.num(1), max: I18N.num(3) });
     return document.getElementById('st-access-devices').textContent.includes(want) || 'the count is not lower';`),
  deactivateToast("SET-08i", "accessDeactivate#offline", { ok: false, problem: "offline" }, "t('settings.access.offline')"),
  deactivateToast("SET-08j", "accessDeactivate#refused", { ok: false, problem: "refused" }, "t('settings.access.refused')"),

  // ---- SET-09: the other cards ----
  card("SET-09a", { has: "#st-inbox" }, { has: "#st-inbox", text: "t('settings.inbox.title')", layers: ["core", "min", "stress", "stress-min"] }),
  card("SET-09b", { has: "[onclick='stChangeLink()']" }, { has: "[onclick='stChangeLink()']", layers: ["core", "min", "stress", "stress-min"] }),
  card("SET-09c", { has: "#st-interval" }, { has: "#st-interval", text: "t('settings.refresh.title')" }),
  card("SET-09d", { has: "[onclick='stCleanBackups()']" }, { has: "[onclick='stCleanBackups()']:not(:disabled)", text: "t('settings.backups.title')",
    prep: "DATA.backup_bytes = 1.8e9; render(); return true;" }),
  card("SET-09e", { has: "#st-keyfmt" }, { has: "#st-keyfmt", text: "t('settings.keys.title')" }),
  card("SET-09f", { has: "#st-cueview" }, { has: "#st-cueview", text: "t('settings.keys.cuesTitle')" }),
  card("SET-09g", { has: "[onclick^='stScOpen']" }, { boot: "sc", has: "[onclick^='stScOpen']", text: "t('settings.links.title')" }),
  card("SET-09h", { has: "#st-bandcamp" }, { has: "#st-bandcamp", text: "t('settings.bandcamp.title')" }),
  card("SET-09i", { has: "[onclick=\"stTheme('light')\"]" }, { has: ".seg", text: "t('common.theme.title')", layers: ["core", "min", "palettes"] }),
  card("SET-09j", { has: "[onclick=\"stLang('auto')\"]" }, { has: ".seg", text: "t('common.lang.title')" }),
  card("SET-09k", { has: "[onclick='cfExport()']" }, { has: "[onclick='cfImport()']" }),
  card("SET-09l", { has: "[onclick='openNews()']" }, { has: "[onclick='startTour()']", text: "t('settings.about.title')" }),

  // ---- SET-09m: each setting's own save line. The typed downloads folder is refused; a redraw from
  // elsewhere (loadInbox quiet) keeps what was typed; then Auto-move (same card) and the key notation
  // (another card) are saved: the refused folder keeps its line, its Try again and its draft
  {
    id: "SET-09m", kind: "part", profile: "typical", layers: ["core", "min"], covers: [], crop: "[data-shot]",
    async enter(win) {
      await L.cardEnter({ has: "#st-inbox" }, { routes: { "POST /api/settings": settingsAnswer() } })(win);
      await win.js(`const x = document.getElementById('st-inbox'); x.focus(); x.value = ${JSON.stringify(TYPED())};
        x.dispatchEvent(new Event('input', { bubbles: true }));
        const b = document.querySelector('button[onclick="stSaveInbox()"]'); b.focus(); b.click(); return true;`);
      await win.idle();
      await win.js(`await loadInbox({ quiet: true }); return true;`);
      await win.idle();
      const kept = await win.js(`return document.getElementById('st-inbox').value`);
      if (kept !== TYPED()) throw new Error(`a redraw lost the typed folder (${JSON.stringify(kept)})`);
      await win.js(`const a = document.getElementById('st-auto'); a.focus(); a.checked = !a.checked; a.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
      await win.idle();
      await win.js(`const k = document.getElementById('st-keyfmt'); k.focus(); k.value = 'musical'; k.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
      await win.idle();
      // the shot is the Downloads card again (the saves drew the page anew)
      await win.js(L.showCard({ has: "#st-inbox" }));
      await win.idle();
    },
    assert: async (win) => (await win.js(`const c = document.querySelector('[data-shot]'); if (!c) return 'no card is marked';
      if (document.getElementById('st-inbox').value !== ${JSON.stringify(TYPED())}) return 'the typed folder is gone';
      const failed = c.querySelector('.st-save-failed[data-key="settings:inbox_dir"]');
      if (!failed || !failed.querySelector('button')) return 'the refused folder has no line with Try again';
      if (!failed.textContent.includes(errText({ code: 'folder_not_found', vars: { dir: ${JSON.stringify(TYPED())} } }))) return 'the line does not say why';
      if (!c.querySelector('.st-save-saved[data-key="settings:auto_move"]') || !document.getElementById('st-auto').checked) return 'Auto-move has no line of its own, or is not on';
      const k = document.querySelector('.st-save-saved[data-key="settings:key_format"]');
      if (!k || k.closest('.st-card') === c) return 'the key notation has no line in its own card';
      return true;`)),
    async leave(win) { await win.js(`ST_SAVES.clear(); for (const k of Object.keys(ST_DRAFT)) delete ST_DRAFT[k]; return true;`); await L.cardEnd(win); },
  },
  // ---- SET-09n: a save settles only the text it was for. Folder A is saved (the answer held) while B is typed into
  // the field: A's answer keeps B in the field and as the draft. Then B is refused, C is typed, and Try again sends B
  // once more (held): B's answer keeps C. The requests carry A, B and B, and the Saved line names B (C waits in the field)
  {
    id: "SET-09n", kind: "part", profile: "typical", layers: ["core", "min"], covers: [], crop: "[data-shot]",
    async enter(win) {
      const sent = [];
      let refuse = false;
      SENT.set(win, sent);
      await L.cardEnter({ has: "#st-inbox" }, { routes: { "POST /api/settings": async (req) => {
        const b = req.body || {};
        if ("inbox_dir" in b) sent.push(String(b.inbox_dir));
        if ("inbox_dir" in b && refuse) { refuse = false; return { status: 400, json: { error: "that folder doesn't exist", code: "folder_not_found", vars: { dir: String(b.inbox_dir) } } }; }
        const v = await L.view();
        return { json: { ...v, settings: { ...(v.settings || {}), ...b } } };
      } } })(win);
      const type = (text) => `const x = document.getElementById('st-inbox'); x.focus(); x.value = ${JSON.stringify(text)}; x.dispatchEvent(new Event('input', { bubbles: true })); return true;`;
      const h = win.hold("POST /api/settings");
      // A, saved; B typed while A's answer is held
      await win.js(type(FOLDER("A")));
      await win.js(`const b = document.querySelector('button[onclick="stSaveInbox()"]'); b.focus(); b.click(); return true;`);
      await h.waitFor(1);
      await win.js(type(FOLDER("B")));
      h.release();
      await win.idle();
      const afterA = await win.js(`return { field: document.getElementById('st-inbox').value, draft: ST_DRAFT['st-inbox'] }`);
      if (afterA.field !== FOLDER("B") || afterA.draft !== FOLDER("B")) throw new Error(`A's answer took B: field ${JSON.stringify(afterA.field)}, draft ${JSON.stringify(afterA.draft)}`);
      // B, refused; C typed; Try again sends B (held), its answer keeps C
      refuse = true;
      await win.js(`const b = document.querySelector('button[onclick="stSaveInbox()"]'); b.focus(); b.click(); return true;`);
      await h.waitFor(1);
      h.release();
      await win.idle();
      await win.waitFor(".st-save-failed[data-key='settings:inbox_dir'] button");
      await win.js(type(FOLDER("C")));
      await win.js(`const b = document.querySelector(".st-save-failed[data-key='settings:inbox_dir'] button"); b.focus(); b.click(); return true;`);
      await h.waitFor(1);
      h.release();
      await win.idle();
      await win.js(L.showCard({ has: "#st-inbox" }));
      await win.idle();
    },
    assert: async (win) => {
      const sent = (SENT.get(win) || []).map((p) => p.split(/[\\/]/).pop());
      if (JSON.stringify(sent) !== JSON.stringify(["DJ promos A", "DJ promos B", "DJ promos B"])) return `the saves sent ${JSON.stringify(sent)} (want A, B, then B once more)`;
      return (await win.js(`const x = document.getElementById('st-inbox');
        if (x.value !== ${JSON.stringify(FOLDER("C"))} || ST_DRAFT['st-inbox'] !== ${JSON.stringify(FOLDER("C"))}) return 'the retried save took C: field ' + JSON.stringify(x.value) + ', draft ' + JSON.stringify(ST_DRAFT['st-inbox']);
        const c = document.querySelector('[data-shot]');
        const ok = c && c.querySelector('.st-save-saved[data-key="settings:inbox_dir"]');
        if (!ok) return 'the retried save has no Saved line';
        const said = ok.textContent.trim(), want = t('settings.status.savedValue', { value: shortPath(${JSON.stringify(FOLDER("B"))}) });
        if (said !== want) return 'the Saved line does not name the value it saved: ' + JSON.stringify(said) + ', want ' + JSON.stringify(want);
        return true;`));
    },
    async leave(win) { await win.js(`ST_SAVES.clear(); for (const k of Object.keys(ST_DRAFT)) delete ST_DRAFT[k]; return true;`); await L.cardEnd(win); },
  },
];

module.exports = { states, withApp };
