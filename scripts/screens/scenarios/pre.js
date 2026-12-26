/* Prepare (group pre): the five steps over the list of files, the player choice, More actions,
 * the confirmations and their toasts and reports, the rekordbox XML export and the cue fix. The routes that would convert, restore or write a
 * file (/api/convert, /api/restore, /api/export-xml, /api/cue-fix) are answered by the states with
 * handlers, and so is the list of Restore originals (/api/backups); the page keeps the view it was given and leaves restore it. */
"use strict";
const path = require("path");
const { closeAll, clickJs, onPage, shows, both, until, settled, page, WHOLE_COLLECTION, OWN_VIEW } = require("../scenario-lib");
const { CLOCK } = require("../profiles");

/** where the app writes the rekordbox XML (the data folder of the profile), set once per run */
let XML_FILE = "";
/** the backup folder an earlier conversion's report names (inside the profile's data folder), set once per run */
let BACKUP_DIR = "";

/** keep the view, the Tasks list and the run counter, to put them back in `leave` */
const SAVE = `if (!window.__pre) window.__pre = { data: JSON.parse(JSON.stringify(DATA)), queue: QUEUE.slice() };`;
const RESTORE = `if (window.__pre) { DATA = window.__pre.data; QUEUE = window.__pre.queue; window.__pre = null; }
  PP_ALL = null; PP_CONV = null; PP_CONV_OUT = null; PP_CHECK = { state: '', err: null }; render(); return true;`;
/** every file tagged, named and playable, none outside the playlist: the page has nothing left to do */
const NOTHING_OPEN = `${SAVE} DATA.untagged = 0; DATA.incompatible = 0; DATA.backups = 0; DATA.renames = 0;
  DATA.loose = []; DATA.loose_untagged = 0; DATA.loose_renames = 0; DATA.loose_names = 0;
  for (const x of DATA.tracks) { x.tagged = true; x.incompat = false; x.check_name = false; x.rename = ''; }`;
const ALL_READY = `${NOTHING_OPEN} render(); return true;`;
/** the playlist has nothing open; two files in no playlist do: one without tags and with another name, one whose artist nobody knows */
const TWO_LOOSE = `${NOTHING_OPEN}
  const row = (name, more) => ({ id: null, name, file: name, base: name, disp: name, file_disp: name, path: name, dur: '5:12', incompat: null, lossy: false, in: [], ...more });
  DATA.loose = [row('test artist - test title (rip).wav', { artist: 'Test Artist', title: 'Test Title', tagged: false, check_name: false, rename: 'Test Artist - Test Title.wav' }),
    row('track 07.mp3', { artist: '', title: 'track 07', tagged: null, check_name: true, no_name: true, rename: '' })];
  DATA.loose_untagged = 1; DATA.loose_renames = 1; DATA.loose_names = 1; render(); return true;`;
/** the playlist has one file to convert and two files in no playlist do too (a 24-bit WAV and a FLAC), each with its own Convert */
const LOOSE_CONVERT = `${NOTHING_OPEN}
  const row = (name, more) => ({ id: null, name, file: name, base: name, disp: name, file_disp: name, path: name, dur: '6:41', tagged: true, check_name: false, rename: '', lossy: false, in: [], can_convert: true, near: true, ...more });
  DATA.loose = [row('test artist - long mix.wav', { artist: 'Test Artist', title: 'Long Mix', incompat: '24-bit' }),
    row('test artist - lossless.flac', { artist: 'Test Artist', title: 'Lossless', incompat: 'FLAC unsupported' })];
  const mine = DATA.tracks.find(x => x.file); mine.incompat = '24-bit'; mine.can_convert = true; DATA.incompatible = 1; DATA.incompatible_loose = 2; DATA.loose_backup_dir = DATA.backup_dir.replace(/[^/\\\\]+$/, '_loose'); render(); return true;`;
/** a conversion done once: Restore comes first on the Player compatibility card */
const HAS_BACKUPS = `${SAVE} DATA.incompatible = 0; DATA.backups = 2;
  for (const x of DATA.tracks) x.incompat = false; render(); return true;`;
/** what Settings › Originals after conversion holds (the view's settings), for the conversion's confirmation */
const ORIGINALS = (pol) => `${SAVE} DATA.settings = { ...DATA.settings, originals: '${pol}' }; render(); return true;`;

/** Restore originals open over Prepare, with a made-up list of the page's own files (`empty`: nothing kept) */
async function panel(win, { empty = false, loose = false, put = false } = {}) {
  await win.js(`go('prepare'); ${HAS_BACKUPS}`);
  const names = await fileNames(win, "true");
  const lib = await win.js(`const l = DATA.libraries.find(x => x.id === DATA.active); return { id: l.id, name: l.name }`);
  // the server names a file as the collection does: here its name alone, with the original's extension
  const file = (i, from_ext, to_ext, state) => ({ id: `${lib.id}/${state}-${i}`, name: path.basename(names[i % names.length]).replace(/\.[^.]+$/, "." + from_ext), from_ext, to_ext, bytes: 31e6 + i * 7e6, state });
  const groups = [
    { run: "run-1", at: CLOCK.typical - 3600000, kind: "player", device: "XDJ-700 / XDJ-1000 / CDJ-2000NXS", files: [file(0, "flac", "aif", "can"), file(1, "wav", "wav", "can"), file(2, "wav", "wav", "back")] },
    { run: "earlier", at: 0, kind: "earlier", device: null, files: [file(3, "wav", "aif", "twin"), file(4, "flac", "flac", "folder")] },
  ];
  const own = loose ? [{ id: "_loose", name: "", loose: true, active: false, other: { files: 0, bytes: 0 },
    groups: [{ run: "run-2", at: CLOCK.typical - 7200000, kind: "player", device: "XDJ-700 / XDJ-1000 / CDJ-2000NXS", files: [file(5, "wav", "wav", "can"), file(6, "flac", "aif", "can")].map((f) => ({ ...f, id: "_loose/" + f.id })) }] }] : [];
  // deleted and replaced files: each goes back only while nothing is at its place
  if (put) groups.splice(0, groups.length,
    { run: "move-1", at: CLOCK.typical - 1800000, kind: "replaced", device: null, files: [file(5, "mp3", "mp3", "can"), file(6, "mp3", "mp3", "taken")] },
    { run: "del-1", at: CLOCK.typical - 3600000, kind: "deleted", device: null, files: [file(0, "wav", "wav", "can"), file(1, "wav", "wav", "can"), file(2, "flac", "flac", "folder")] });
  win.route("POST /api/backups", () => ({ json: empty ? { libs: [], bytes: 0 } : { libs: [{ ...lib, active: true, groups, other: { files: 3, bytes: 52e6 } }, ...own], bytes: 240e6 } }));
  await win.js(`openBackups('${put ? "del-1" : "run-1"}'); return true;`);
  await win.waitFor(empty ? ".dialog.bk #bk-body > p:not(.bk-load)" : ".dialog.bk .bk-file");
}

/** leave of a state that patched the view or the page: close what is open, let the toast go, put the view back */
async function leaveView(win) {
  await closeDialogs(win);
  await win.tick(8000);
  await win.js(RESTORE);
  await win.idle();
}

/** a toast shows `want` (an expression run in the page) and is an error toast or not */
const toastIs = (want, err) => async (win) => win.js(`const e = document.querySelector('#toast');
  if (!e || !e.classList.contains('show')) return 'no toast is shown';
  if (${!!err} !== e.classList.contains('err')) return 'the toast is ${err ? "not " : ""}an error toast';
  const w = (${want}).replace(/[.!]?$/, '');
  return e.textContent.includes(w) || 'the toast says: ' + e.textContent`);

/** the dialog on top: a closed one stays in the page for 180 ms of page time */
const TOP = `[...document.querySelectorAll('.dialog')].pop()`;
/** leave of a dialog state: close it and let its overlay go (a removal timer of the page) */
async function closeDialogs(win) { await closeAll(win); await win.tick(300); }

/** press the primary button of the open dialog and let it close */
async function confirmDialog(win) {
  await win.waitFor(".dialog [data-a=ok]");
  await win.js(`${TOP}.querySelector('[data-a=ok]').click(); return true;`);
  await win.tick(300);
}

// ---------- the answers of the state routes ----------

/** the view the page holds now, as the server would answer it, with `patch` on top */
const viewOf = (win) => win.js(`return JSON.parse(JSON.stringify(DATA))`);
const answer = (view, patch) => () => ({ json: { ...view, ...patch } });
/** a failure the page's api() throws: the code the page looks up and its variables */
const failure = (code, vars) => () => ({ json: { error: code, code, vars: vars || {} } });
/** files the page itself lists, to name in a faked report */
const fileNames = (win, pick) => win.js(`return DATA.tracks.filter(x => x.file && (${pick})).map(x => x.file)`);

/** the playlists the export lists: the page's own libraries */
async function exportAnswer(win, none) {
  const libs = await win.js(`return { names: DATA.libraries.map(l => l.name), have: DATA.have }`);
  const playlists = none ? [] : libs.names.map((n, i) => ({ playlist: n, tracks: i === 0 ? libs.have : 2 }));
  win.route("POST /api/export-xml", () => ({ json: { path: XML_FILE, playlists, tracks: playlists.reduce((a, p) => a + p.tracks, 0) } }));
}

/** the cue fix: the plan (from the page's own files) and then the result; `fail` names the call that throws */
async function cueFixAnswer(win, { moved = true, fail = null } = {}) {
  const tracks = await win.js(`return DATA.tracks.filter(x => x.file).slice(0, 8).map((x, i) => ({ name: x.title, artist: i === 3 ? '' : x.artist, moved: 1 + (i % 3), cues: 3 + (i % 4) }))`);
  const n = tracks.reduce((a, x) => a + x.moved, 0);
  const seen = { file: XML_FILE, with_cues: 58, analysed: 41, unclear: 3 };
  win.route("POST /api/cue-fix", (req) => {
    const apply = !!(req.body && req.body.apply);
    if (fail === "check" && !apply) return failure("rb_xml_unreadable", { path: XML_FILE })();
    if (fail === "write" && apply) return failure("rb_xml_unreadable", { path: XML_FILE })();
    if (!moved) return { json: { ...seen, moved: 0, tracks: [], backup: "" } };
    return { json: { ...seen, moved: n, tracks, backup: apply ? XML_FILE + ".bak" : "" } };
  });
}

/** open the cue fix as the card menu does (the call the menu entry makes) and wait for its first dialog */
async function startCueFix(win, selector) {
  await win.js(`ppCueFix(); return true;`);
  if (selector) await win.waitFor(selector);
}

// ---------- which attempt a conversion's report belongs to (R9) and the running task's count (R10) ----------

/** an earlier conversion, A: four files converted to AIFF an hour before; its report is still the server's last */
const EARLIER = "conv-earlier-a";
const earlierRun = () => ({ running: false, kind: "convert", done: 4, total: 4, run: EARLIER, started: CLOCK.typical - 3600000,
  report: { done: 4, aiff: 4, wav: 0, skipped: 0, errors: [], error_items: [], backup_dir: BACKUP_DIR } });
/** B, refused before it starts: another run works on the files (as src/server.ts answers it) */
const REFUSED = { status: 500, json: { error: "tag_other_run" } };
/** the preview a conversion's question is drawn from: two files get new AIFF names, one keeps its own */
const PV = (over = {}) => ({ total: 3, same: 1, renamed: [{ from: "FLAC", to: "AIFF", n: 2 }], blocked: 0, kept_rules: 0, cloud_only: 0, loose: 0,
  bytes: 1.4e9, loose_bytes: 0, free_bytes: 44.7e9, backup_dir: BACKUP_DIR, loose_backup_dir: path.join(BACKUP_DIR, "_loose"), rb_lost: 0, ...over });
/** POST /api/convert: the preview (`over` on top of PV), then `run` for the run itself */
const convRoute = (run = () => ({ status: 500, json: { error: "unexpected conversion call" } }), over) => (req) => (req.body && req.body.preview ? { json: PV(over) } : run(req));
/** what each window's states saw of the page's requests (a WeakMap: windows run at once) */
const SEEN = new WeakMap();
/** A's numbers, in the language of the frame: not one of them may stand in B's report */
const A_SAYS = "[t('prepare.rep.aiff', { n: I18N.num(4) }), t('prepare.rep.done', { done: I18N.num(4) }), t('prepare.rep.backup')]";
/** Convert files pressed and confirmed; the page's failed request read again */
async function convertRefused(win) {
  await win.js(`go('prepare'); ${SAVE} return true;`);
  const S = { bodies: [] };
  SEEN.set(win, S);
  win.route("POST /api/convert", convRoute((req) => { S.bodies.push(req.body); return REFUSED; }));
  await win.js(`ppConvert(); return true;`);
  await confirmDialog(win);
  await win.waitFor("!PP_CONV && !!PP_CONV_OUT && !!document.getElementById('pp-conv-out')");
  return S;
}
/** assert: the page sent one Convert files with an id of its own, not A's */
const ownRunSent = async (win) => {
  const b = (SEEN.get(win) || { bodies: [] }).bodies;
  return (b.length === 1 && typeof b[0].run === "string" && b[0].run.length > 0 && b[0].run !== EARLIER) || `the page sent ${JSON.stringify(b)}`;
};
/** assert: B's report says it was refused and names none of A's files, copies or extensions (A's report, when open, only in its labelled block) */
const refusedNotA = async (win) => (await win.js(`const e = document.getElementById('pp-conv-out'); if (!e) return 'no report';
  const c = e.cloneNode(true); const last = c.querySelector('.pp-rep-last'); if (last) last.remove();
  const x = c.textContent, a = ${A_SAYS};
  if (!x.includes(t('prepare.rep.failed')) || !x.includes(errText({ code: 'tag_other_run' }))) return 'the report does not say this attempt was refused: ' + x;
  const got = a.filter(w => x.includes(w)); if (got.length) return 'the report of B says what A did: ' + JSON.stringify(got);
  return PP_CONV_OUT.report === null && !!PP_CONV_OUT.last && PP_CONV_OUT.last.report.done === 4 || 'the page took the report of A as its own'`));

const PLAN_ASSERT = shows(".dialog .pp-cue-list li");
/** the conversion's confirmation opens on Cancel */
const CANCEL_FOCUSED = async (win) => (await win.js(`return !!document.activeElement && document.activeElement.matches('.dialog [data-close]')`)) || "Cancel does not have the focus";
/** the conversion's confirmation says what the rule `key` does to the originals */
const convHas = (key) => async (win) => (await win.js(`return ${TOP}.textContent.includes(t(${JSON.stringify(key)}))`)) || `the confirmation does not say ${key}`;
/** the first file of the list, with its name and its reason, is inside the page's first screen */
const FIRST_ROW_SHOWN = async (win) => (await win.js(`const r = document.querySelector('.pp-table .tr.pp-tr'), b = document.getElementById('page-body');
  if (!r) return 'no file in the list'; const a = r.getBoundingClientRect(), v = b.getBoundingClientRect();
  return a.bottom <= v.bottom + 0.5 || 'the first file is below the first screen (' + Math.round(a.bottom) + ' > ' + Math.round(v.bottom) + ')'`));

// ---------- the whole collection: a run takes the picked files ----------
/** the page in the whole collection: four files without tags (one of them to convert), three of them in folders
 *  below the first collection folder */
const WHOLE = `${SAVE} ${WHOLE_COLLECTION} {
    const root = DATA.collection.roots[0].path.replace(/\\/+$/, '');
    DATA.loose.slice(0, 4).forEach((r, i) => {
      r.tagged = false;
      if (i < 3) r.path = root + (i < 2 ? '/House/' : '/House/Warm up/') + r.name.split('/').pop();
      if (i === 1) { r.incompat = '24-bit'; r.can_convert = true; }
    });
    DATA.loose_untagged = DATA.loose.filter(r => r.tagged === false).length; DATA.incompatible_loose = DATA.loose.filter(r => r.can_convert).length;
  }`;
const whole = async (win) => { await win.js(`go('prepare'); ${WHOLE} PP_PICK.clear(); render(); return true;`); };
/** tick the first row's box, then shift+click the third one: the range */
const pickRange = `const box = i => document.querySelectorAll('.pp-tr .pick-ck[data-pick-key]')[i]; box(0).click();
  box(2).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true, view: window })); return true;`;
async function leaveWhole(win) {
  await closeDialogs(win);
  await win.tick(8000);
  await win.js(OWN_VIEW);
  await win.js(RESTORE);
  await win.idle();
}
const inPage = (expr, why) => async (win) => (await win.js(`return !!(${expr})`)) || why;
/** every step's button but Check names: there, and `off` (with the reason) or usable */
const stepButtons = (off) => inPage(`(() => { const all = ['pp-tag', 'pp-convert'].map(id => document.getElementById(id));
  return all.every(b => b && b.disabled === ${off} && (!${off} || b.title === t('prepare.scope.none'))); })()`, off ? "a run can start with nothing picked" : "a run can't start on the picked files");
/** the bodies of the calls a run made, per window */
const SENT = new WeakMap();
/** `route` records what is sent and answers the page's view (a preview: what `preview` gives) */
async function capture(win, route, preview, patch) {
  const data = await win.js(`return JSON.parse(JSON.stringify(DATA))`), sent = [];
  SENT.set(win, sent);
  win.route(route, (req) => { sent.push(req.body || {}); return { json: req.body && req.body.preview ? preview : { ...data, ...patch } }; });
}
/** assert: every call named exactly the picked paths, and nothing that would widen it */
const sentPicked = (field, pickExpr, calls) => async (win) => {
  const want = await win.js(`return ${pickExpr}`), sent = SENT.get(win) || [];
  if (sent.length !== calls) return `${sent.length} calls, not ${calls}`;
  const bad = sent.find(b => JSON.stringify(b[field]) !== JSON.stringify(want) || b.all || b.loose || b.only);
  return !bad || `sent ${JSON.stringify(bad)}, not ${field} ${JSON.stringify(want)}`;
};
/** the rule "WAV becomes AIFF" on, and three compatible WAV files in a folder (the first one picked below) */
const AIFF_RULE = `DATA.convert_rules = { ...(DATA.convert_rules || {}), wav: 'aiff' };
  { const root = DATA.collection.roots[0].path.replace(/\\/+$/, '');
    const extra = [0, 1, 2].map(i => ({ ...DATA.loose[0], id: null, name: 'Covered ' + i + '.wav', file: 'Covered ' + i + '.wav', disp: 'House/Covered ' + i + '.wav', file_disp: 'House/Covered ' + i + '.wav',
      path: root + '/House/Covered ' + i + '.wav', title: 'Covered ' + i, tagged: true, rename: '', check_name: false, incompat: null, can_convert: false, lossy: false, rule: 'aiff' }));
    DATA.loose = [...DATA.loose, ...extra]; DATA.local_count = (DATA.local_count || 0) + extra.length; }`;
const wholeAiff = async (win) => { await win.js(`go('prepare'); ${WHOLE} ${AIFF_RULE} PP_PICK.clear(); render(); return true;`); };
const wholeStates = [
  { id: "PRE-08a", kind: "page", profile: "typical", layers: ["core", "min"], covers: [], enter: whole,
    assert: both(stepButtons(true), inPage(`!document.querySelector('.pp-scope') && !document.querySelector('.pp-table .via')`,
      "the page speaks of a playlist")), leave: leaveWhole },
  { id: "PRE-08b", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) { await whole(win); await win.js(pickRange); },
    assert: both(stepButtons(false), inPage(`PP_PICK.size === 3 && document.querySelector('.sel-bar b').textContent === tn('common.sel.files', 3)`, "the range is not picked")),
    leave: leaveWhole },
  // the box in the list head: every row shown is picked, and the box shows it
  { id: "PRE-08j", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) { await whole(win); await win.js(`document.getElementById('pick-prepare-all').click(); return true;`); },
    assert: both(stepButtons(false), inPage(`PP_PICK.size === document.querySelectorAll('.pp-tr .pick-ck[data-pick-key]').length && PP_PICK.size > 0 && document.getElementById('pick-prepare-all').checked`,
      "the head's box did not pick every row")), leave: leaveWhole },
  // a folder of the list: its files and its subfolders' files; a collection folder itself is not offered
  { id: "PRE-08c", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await whole(win);
      await win.js(`const s = document.getElementById('pp-folder'); s.value = [...s.options].find(o => /[\\\\/]House$/.test(o.value)).value;
        s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
    },
    assert: inPage(`PP_PICK.size === 3 && [...document.getElementById('pp-folder').options].every(o => !DATA.collection.roots.some(r => r.path === o.value))`,
      "the folder's files are not the ones picked"), leave: leaveWhole },
  { id: "PRE-08d", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await whole(win); await win.js(pickRange);
      await capture(win, "POST /api/tag", { writes: 3, replaces: [] }, { tag_report: { done: 3, errors: [] } });
      await win.js(`document.getElementById('pp-tag').click(); return true;`);
      await win.waitFor("#toast.show");
    },
    assert: sentPicked("files", "ppPicked().map(r => r.path)", 2), leave: leaveWhole },
  { id: "PRE-08e", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await whole(win); await win.js(pickRange);
      await capture(win, "POST /api/convert", PV(), { convert_report: { done: 1, errors: [], aiff: 0, wav: 0, skipped: 0 } });
      await win.js(`document.getElementById('pp-convert').click(); return true;`);
      await confirmDialog(win);
      await win.waitFor("#toast.show");
    },
    assert: sentPicked("files", "ppStepRows('format').map(r => r.path)", 2), leave: leaveWhole },
  { id: "PRE-08f", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await whole(win); await win.js(pickRange);
      await capture(win, "POST /api/rename", { items: [], skipped: [], rb_on: false }, {});
      await win.js(`ppRename(); return true;`);
      await win.waitFor(".overlay .dialog");
    },
    assert: sentPicked("keys", "ppPicked().map(r => r.name)", 1), leave: leaveWhole },
  // WAV to AIFF: the files the rule covers are listed with a tag and a step of their own; the run sends the picked ones to /api/aiff
  { id: "PRE-08h", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) { await wholeAiff(win); },
    assert: both(inPage(`document.getElementById('pp-aiff') && document.getElementById('pp-aiff').disabled && document.getElementById('pp-aiff').title === t('prepare.scope.none')`,
      "the WAV to AIFF step is missing, or it can start with nothing picked"),
      inPage(`(() => { const rows = [...document.querySelectorAll('.pp-tr')].filter(r => r.textContent.includes('Covered'));
        return rows.length === 3 && rows.every(r => [...r.querySelectorAll('.pp-issues .tag')].some(g => g.textContent.includes(t('prepare.list.aiff')))); })()`,
        "the covered files are not listed, each with the conversion rule's tag")),
    leave: leaveWhole },
  { id: "PRE-08i", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await wholeAiff(win);
      await win.js(`const box = [...document.querySelectorAll('.pp-tr .pick-ck[data-pick-key]')].find(c => c.dataset.pickKey.includes('Covered 0')); box.click(); return true;`);
      await capture(win, "POST /api/aiff", { convert: 1, wav: 1, originals: 'keep', bytes: 1000, backup_dir: BACKUP_DIR }, { aiff_report: { done: 1, errors: [] } });
      await win.js(`document.getElementById('pp-aiff').click(); return true;`);
      await confirmDialog(win);
      await win.waitFor("#toast.show");
    },
    assert: sentPicked("files", "ppPicked().map(r => r.path)", 2), leave: leaveWhole },
  // More actions with nothing picked: no run over every file, no cover art; the name pattern waits for a pick
  { id: "PRE-08g", kind: "menu", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) { await whole(win); await win.js(clickJs("#pp-more") + " return true;"); await win.waitFor(".menu"); },
    assert: inPage(`(() => { const items = [...document.querySelectorAll('.menu button')], says = k => items.find(b => b.textContent.includes(t(k)));
      return !says('prepare.tags.all') && !says('prepare.tags.art') && !!says('prepare.rename.pattern') && says('prepare.rename.pattern').disabled; })()`,
      "the menu offers a run that takes no picked files"), leave: leaveWhole },
];

// ---------- the list: selection bar, Show and search, the files a run failed on or the rules leave ----------
/** a row of a file in no playlist */
const LOOSE_ROW = `const row = (p, more) => ({ id: null, name: p, file: p, base: p, disp: p, file_disp: p, path: p, dur: '5:18', tagged: true, check_name: false, rename: '', lossy: false, in: [], incompat: null, can_convert: false, ...more });`;
/** the whole collection with five files without tags, two of them to convert */
const FIVE = `${SAVE} ${WHOLE_COLLECTION} {
    ${LOOSE_ROW}
    const root = DATA.collection.roots[0].path.replace(/\\/+$/, '') + '/Trance/';
    const file = (artist, title, ext, dur, more) => { const x = row(root + artist + ' - ' + title + '.' + ext, { artist, title, dur, tagged: false, ...more }); x.disp = x.file_disp = 'Trance/' + artist + ' - ' + title + '.' + ext; return x; };
    DATA.loose = [file('Aurelia Kane', 'Glasshouse', 'wav', '5:18'),
      file('Castellan', 'Orbital Drift (Club Mix)', 'wav', '8:04', { incompat: '24-bit', can_convert: true }),
      file('Kessler & Monroe', 'Half Light', 'wav', '6:10', { incompat: '24-bit', can_convert: true }),
      file('Luma District', 'Northern Sky', 'mp3', '6:27', { lossy: true }),
      file('Unknown', 'Live Jam 03', 'wav', '8:12')];
    DATA.local_count = 8; DATA.loose_untagged = 5; DATA.loose_renames = 0; DATA.loose_names = 0; DATA.incompatible_loose = 2;
  }`;
/** the playlist: a file the last attempt failed on, one only your rules leave, and one in another folder */
const FAILED_KEPT = `${NOTHING_OPEN} {
    ${LOOSE_ROW}
    const own = DATA.tracks.find(x => x.file); own.incompat = '24-bit'; own.can_convert = true; DATA.incompatible = 1;
    DATA.loose = [row('test artist - lossless.flac', { artist: 'Test Artist', title: 'Lossless', incompat: 'FLAC unsupported', can_convert: false }),
      row('other folder - long mix.wav', { artist: 'Other Folder', title: 'Long Mix', incompat: '24-bit', can_convert: true, near: false })];
    PP_FAILED.set(own.file, errText({ code: 'name_taken', vars: { name: 'Long Mix.aif' } }));
  } render(); return true;`;
/** leave of the list states: the search, the Show choice and the failures go too */
const CLEAR_LIST = `PP_Q = ''; PP_SHOW.set([]); PP_FAILED.clear(); PP_PICK.clear(); return true;`;
async function leaveList(win) {
  await win.js(CLEAR_LIST);
  await leaveWhole(win);
}
const listStates = [
  { id: "PRE-09a", kind: "page", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: [],
    async enter(win) {
      await win.js(`go('prepare'); ${FIVE} PP_PICK.clear(); render(); return true;`);
      await win.js(`[0, 1, 2].forEach(i => document.querySelectorAll('.pp-tr .pick-ck[data-pick-key]')[i].click()); return true;`);
    },
    assert: inPage(`document.querySelector('.sel-bar .btn-primary') && document.querySelectorAll('.pp-steps .btn-primary').length === 0
      && document.getElementById('pp-step-tags').textContent === t('prepare.step.selected', { n: I18N.num(3), m: I18N.num(5) })`,
      "the bar of three picked files of five, with the one main button"), leave: leaveList },
  { id: "PRE-09b", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) {
      await win.js(`go('prepare'); ${SAVE} PP_SHOW.set(['tags']); render(); return true;`);
      await win.js(`const q = document.getElementById('pp-q'); q.focus(); q.value = 'a'; q.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
    },
    assert: inPage(`document.querySelector('.list-n') && document.querySelector('.show-btn.on') && !document.querySelector('.pp-table .pick-ck')
      && document.activeElement.id === 'pp-q'`, "the filtered and searched list of a playlist, the caret kept in the search"), leave: leaveList },
  { id: "PRE-09c", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
    async enter(win) { await win.js(`go('prepare'); ${FAILED_KEPT}`); },
    assert: inPage(`document.querySelector('.pp-others button') && document.querySelector('.pp-issues .tag-bad')
      && document.querySelector('.pp-issues').closest('.pp-table').textContent.includes(t('prepare.list.kept'))`,
      "a failed file, a file your rules leave and the line about other folders"), leave: leaveList },
];

module.exports = {
  contract: 1,
  group: { id: "pre", title: "Prepare" },
  setupDocument: settled,
  async setupRun(run) { XML_FILE = path.join(run.sandbox.data, "rekordbox.xml"); BACKUP_DIR = path.join(run.sandbox.data, "originals"); },
  states: [
    // ---- PRE-01 the steps and the list under them
    { ...page("PRE-01a", "prepare", { layers: ["core", "min", "large", "stress", "stress-min", "palettes", "focus", "plain-titlebar"] }),
      // the first file of the list, with its name and its reason, is on the first screen
      assert: both(onPage("prepare"), shows("#ph-actions #pp-more"), FIRST_ROW_SHOWN, async (win) => (await win.js(`const li = [...document.querySelectorAll('.pp-steps > li')];
        return li.length === 5 && document.querySelectorAll('.pp-steps .btn-primary').length === 1 || 'five steps with one lit button expected, got ' + li.length + ' steps'`))) },
    { id: "PRE-01b", kind: "page", profile: "typical", layers: ["core", "min", "large"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${ALL_READY}`); },
      assert: both(onPage("prepare"), shows(".pp-state .empty"), async (win) => (await win.js(`return document.querySelector('.pp-state').textContent.includes(t('prepare.st.ready')) && !document.getElementById('pp-tag') && !document.getElementById('pp-convert') && !document.querySelector('#page-body .btn-primary, #ph-actions .btn-primary')`)) || "the list does not say the files are ready, or an action with no files shows"),
      leave: leaveView },
    { id: "PRE-01c", kind: "page", profile: "typical", layers: ["core", "min", "large", "stress", "stress-min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} PP_ALL = { kind: 'tags', done: 4, total: 14, running: true }; render(); return true;`); },
      assert: both(onPage("prepare"), shows("#pp-run"), FIRST_ROW_SHOWN, async (win) => (await win.js(`return document.querySelector('#pp-tag') && document.querySelector('#pp-tag').disabled`)) || "Write tags is not disabled while the run goes on"),
      leave: leaveView },
    // a collection without files: one sentence and the way to the collection, no sign of readiness
    { id: "PRE-01d", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.untagged = 0; DATA.incompatible = 0; DATA.local_count = 0; DATA.loose = [];
        for (const x of DATA.tracks) { x.file = null; x.tagged = null; x.incompat = null; } render(); return true;`); },
      assert: both(onPage("prepare"), async (win) => (await win.js(`const e = document.querySelector('.pp-state'); return !!e && e.textContent.includes(t('prepare.st.empty')) && !!e.querySelector('button') && !e.querySelector('.green, .em-ok') && !document.querySelector('.pp-steps')`)) || "the empty list does not say there is nothing to prepare"),
      leave: leaveView },
    // a conversion runs: the bar over the list counts the files, Convert files and the others wait
    { id: "PRE-01e", kind: "page", profile: "typical", layers: ["core", "min", "stress-min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} PP_CONV = { done: 3, total: 9, run: 'conv-held' }; render(); return true;`); },
      assert: both(onPage("prepare"), FIRST_ROW_SHOWN, async (win) => (await win.js(`const e = document.getElementById('pp-run'); return !!e && e.textContent.includes(t('prepare.st.progress', { i: I18N.num(3), n: I18N.num(9) })) && document.getElementById('pp-convert').disabled`)) || "the bar does not count the files of the conversion"),
      leave: leaveView },
    // a conversion runs and its count moves on while Details has the focus: the count changes where it is, the focus stays
    { id: "PRE-01g", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const h = win.hold("POST /api/convert"), S = { run: null, n: 1 };
        SEEN.set(win, S);
        win.route("GET /api/tag/progress", () => ({ json: S.run ? { running: true, kind: "convert", done: S.n, total: 9, run: S.run, started: CLOCK.typical, report: null }
          : { running: false, kind: "tags", done: 0, total: 0, run: "", started: 0, report: null } }));
        await win.js(`ppConvert(); return true;`);
        await h.waitFor(1);
        h.release({ json: PV({ total: 9, same: 7 }) });   // the preview
        await confirmDialog(win);
        await h.waitFor(1);
        S.run = h.pending[0].r.body.run;
        await win.tick(700);
        await win.idle();
        await win.js(`const b = document.querySelector('#pp-run button'); b.focus(); window.__ppDet = b; return true;`);
        S.n = 4;
        await win.tick(700);
        await win.idle();
      },
      assert: both(onPage("prepare"), async (win) => (await win.js(`const b = window.__ppDet, e = document.getElementById('pp-run');
        return !!e && e.textContent.includes(t('prepare.st.progress', { i: I18N.num(4), n: I18N.num(9) })) && document.activeElement === b && b.isConnected
          || 'after the count changed the focus is on ' + (document.activeElement && (document.activeElement.id || document.activeElement.tagName))`))),
      async leave(win) { const h = win.held("POST /api/convert"); if (h) h.releaseAll(REFUSED); await leaveView(win); } },
    // files in no playlist that won't play: the step counts them apart, and each row has its own Convert
    { id: "PRE-01k", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${LOOSE_CONVERT}`); },
      assert: both(onPage("prepare"), async (win) => (await win.js(`const v = document.getElementById('pp-step-format');
        return (!!v && v.textContent === t('prepare.step.formatTodoPlus', { n: I18N.num(1), m: I18N.num(2) }) && document.querySelectorAll('.pp-table [data-file]').length === 2)
          || 'the format step says ' + (v && v.textContent)`))),
      leave: leaveView },
    // the check after Change failed: the list is marked as the previous one, with Rescan
    { id: "PRE-01f", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} PP_CHECK = { state: 'failed', err: { code: 'rb_write_full' } }; render(); return true;`); },
      assert: both(onPage("prepare"), shows(".pp-stale"), async (win) => (await win.js(`return [...document.querySelectorAll('#page-body .note button')].some(b => b.textContent.includes(t('prepare.st.rescan')))`)) || "no Rescan"),
      leave: leaveView },

    // the check failed with nothing listed: the note and the steps say so, no panel claims the files are ready
    { id: "PRE-01j", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${NOTHING_OPEN} PP_CHECK = { state: 'failed', err: { code: 'rb_write_full' } }; render(); return true;`); },
      assert: both(onPage("prepare"), shows(".pp-steps"), async (win) => (await win.js(`return !document.querySelector('.pp-state') && !document.getElementById('page-body').textContent.includes(t('prepare.st.ready'))
        && document.getElementById('pp-step-tags').textContent === t('prepare.step.unknown')
        && [...document.querySelectorAll('#page-body .note button')].some(b => b.textContent.includes(t('prepare.st.rescan')))`)) || "after a failed check the page still says the files are ready, or offers no Rescan"),
      leave: leaveView },

    // files in no playlist are listed and counted when the playlist itself has nothing open: no word of readiness
    { id: "PRE-01h", kind: "page", profile: "typical", layers: ["core", "min", "palettes"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${TWO_LOOSE}`); },
      assert: both(onPage("prepare"), shows("#pp-tag"), FIRST_ROW_SHOWN, async (win) => (await win.js(`const rows = [...document.querySelectorAll('.pp-table .tr.pp-tr')];
        if (rows.length !== 2 || !rows.every(r => r.textContent.includes(t('prepare.list.noPl')))) return 'the two files in no playlist are not both listed: ' + rows.length;
        if (document.getElementById('page-body').textContent.includes(t('prepare.st.ready'))) return 'the page says nothing is left to do';
        const n = document.querySelector('.nav-item[data-page="prepare"]');
        if (!n || !n.textContent.includes(I18N.num(2))) return 'the sidebar does not count the two files';
        return !!document.querySelector('.pp-table button.itag[aria-label*="track 07"]') && !!document.getElementById('pp-rename') || 'no Check name button for the file, or no Rename files'`))),
      leave: leaveView },

    // every file of the collection is another playlist's: the steps stay, and the list says to switch to it
    { id: "PRE-01i", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${NOTHING_OPEN} for (const x of DATA.tracks) { x.file = null; x.tagged = null; x.incompat = null; }
        DATA.local_count = 1; if (DATA.libraries.length < 2) DATA.libraries = [...DATA.libraries, { ...DATA.libraries[0], id: 'other' }]; render(); return true;`); },
      assert: both(onPage("prepare"), shows(".pp-steps"), async (win) => (await win.js(`const s = document.querySelector('.pp-state');
        return !!s && s.textContent.includes(t('prepare.st.others')) && !s.textContent.includes(t('prepare.st.empty'))
          && document.getElementById('pp-step-format').textContent === t('prepare.step.noFiles')`)) || "the page reads as an empty collection"),
      leave: leaveView },

    // ---- PRE-02 the player choice
    { id: "PRE-02a", kind: "popover", profile: "typical", layers: ["core", "min"], covers: ["ppDevicePop"],
      async enter(win) { await win.js(`go('prepare'); ${clickJs(".pp-change")} return true;`); },
      assert: shows(".pp-dev-pop select"), leave: closeAll },

    // ---- PRE-03 More actions: every action of the page (the backups, the cue fix), from the bar
    { id: "PRE-03a", kind: "menu", profile: "typical", layers: ["core", "min", "focus"], covers: ["ppMore"],
      async enter(win) { await win.js(`go('prepare'); ${clickJs("#pp-more")} return true;`); },
      assert: both(shows(".menu"), async (win) => (await win.js(`return document.querySelectorAll('.menu .menu-item').length > 0`)) || "the tags menu has no entry"),
      leave: closeAll },
    { id: "PRE-03b", kind: "menu", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.backups = 2; render(); ${clickJs("#pp-more")} return true;`); },
      assert: both(shows(".menu"), shows(".menu", "2")),
      leave: leaveView },
    { id: "PRE-03c", kind: "menu", profile: "typical", layers: ["core", "min"], covers: [],
      // every backup can be restored with nothing left to convert
      async enter(win) { await win.js(`go('prepare'); ${HAS_BACKUPS.replace("return true;", "")} ${clickJs("#pp-more")} return true;`); },
      assert: both(shows(".menu"), async (win) => (await win.js(`const m = document.querySelector('.menu'); return !!m && m.textContent.includes(t('prepare.cues.button')) && m.textContent.includes(t('prepare.compat.restore')) && !document.getElementById('pp-convert')`)) || "More actions does not hold the cue fix and Restore originals"),
      leave: leaveView },

    // ---- PRE-04 the confirmations, and the toast each leads to
    // the conversion's confirmation: a player's conversion keeps the originals, whatever the rules' setting says
    { id: "PRE-04a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppConvertAsk"],
      routes: { "POST /api/convert": convRoute() },
      async enter(win) { await win.js(`go('prepare'); ${ORIGINALS("delete")}`); await win.js(`ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(shows(".dialog [data-a=ok].btn-primary"), shows(".dialog .path"), CANCEL_FOCUSED,
        async (win) => (await win.js(`return ${TOP}.textContent.includes(t('prepare.conv.orig', { size: I18N.bytes(1.4e9), free: I18N.bytes(44.7e9) }))`)) || "the confirmation does not say what happens to the originals"), leave: leaveView },
    // the same confirmation with files in no playlist among them: it says where their originals go
    { id: "PRE-04o", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "POST /api/convert": convRoute(undefined, { loose: 2 }) },
      async enter(win) { await win.js(`go('prepare'); ${LOOSE_CONVERT}`); await win.js(`ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(CANCEL_FOCUSED, async (win) => (await win.js(`return ${TOP}.textContent.includes(t('prepare.conv.loose', { n: I18N.num(2) }))`)) || "the confirmation does not name the files in no playlist"), leave: leaveView },
    { id: "PRE-04n", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "POST /api/convert": convRoute(), "POST /api/rekordbox": () => ({ json: { paths: [], unreadable: false } }) },
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.rb = { on: true, waiting: 0 }; render(); return true;`); await win.js(`ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(CANCEL_FOCUSED, convHas("prepare.conv.rbOn")), leave: leaveView },
    // writing to rekordbox off and rekordbox has files that get new names: the question warns and leads to the switch
    { id: "PRE-09d", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "POST /api/convert": convRoute(undefined, { total: 12, same: 9, renamed: [{ from: "FLAC", to: "AIFF", n: 3 }], rb_lost: 3 }) },
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.rb = { on: false, waiting: 0 }; render(); return true;`); await win.js(`ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(CANCEL_FOCUSED, shows(".dialog .note-amber .pp-conv-link")), leave: leaveView },
    // no room for the originals: Convert is off and the question says why (PRE-09g and 09h: the rekordbox step)
    { id: "PRE-09e", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "POST /api/convert": convRoute(undefined, { bytes: 9.2e9, free_bytes: 2.1e9, blocked: 1 }) },
      async enter(win) { await win.js(`go('prepare'); ${SAVE} return true;`); await win.js(`ppConvert(); return true;`); await win.waitFor(".dialog [data-a=ok]"); },
      assert: both(CANCEL_FOCUSED, shows(".dialog .note-red"), async (win) => (await win.js(`return ${TOP}.querySelector('[data-a=ok]').disabled`)) || "Convert is not disabled"), leave: leaveView },
    // a run Stop ended: the report says how many were done and how many never started
    { id: "PRE-09f", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        win.route("POST /api/convert", convRoute(answer(view, { convert_report: { done: 1, aiff: 1, wav: 0, skipped: 0, errors: [], error_items: [], cancelled: true, left: 3, backup_dir: BACKUP_DIR, run: "run-1" } })));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#pp-conv-out");
        await win.tick(8000);
      },
      assert: async (win) => (await win.js(`const x = document.getElementById('pp-conv-out').textContent;
        return [t('prepare.rep.cancelled', { done: I18N.num(1), left: I18N.num(3) }), t('backups.undoRun')].every(w => x.includes(w)) || 'the report misses a part: ' + x`)),
      leave: leaveView },

    // the rekordbox step with writing on: how many of the playlist's files rekordbox lacks, and the way to save them
    { id: "PRE-09g", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "POST /api/rekordbox": (req) => ({ json: req.body && req.body.op === "new_files" ? { paths: req.body.paths.slice(0, 2), unreadable: false } : { on: true, waiting: 0 } }) },
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.rb = { on: true, waiting: 0 }; render(); return true;`); await win.waitFor("PP_RB.n === 2"); },
      assert: both(onPage("prepare"), async (win) => (await win.js(`return document.getElementById('pp-step-rekordbox').textContent === t('prepare.rb.on') + ' · ' + t('prepare.rb.new', { n: I18N.num(2) })
        && !!document.getElementById('pp-rb-save') && !document.getElementById('pp-export')`)) || "the step does not count the new files"),
      leave: leaveView },
    // the same step with writing off: the export, and the way to the switch
    { id: "PRE-09h", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await win.js(`go('prepare'); ${SAVE} DATA.rb = { on: false, waiting: 0 }; render(); return true;`); },
      assert: both(onPage("prepare"), shows("#pp-export"), shows("#pp-rb-on"), async (win) => (await win.js(`return document.getElementById('pp-step-rekordbox').textContent === t('prepare.rb.off')`)) || "the step does not say writing is off"),
      leave: leaveView },

    // Restore originals: the list, nothing kept, and the question before a whole conversion is undone
    { id: "PRE-04b", kind: "dialog", profile: "typical", layers: ["core", "min", "stress-min", "palettes"], covers: ["openBackups"],
      async enter(win) { await panel(win); },
      assert: both(shows(".dialog.bk details[open] .bk-undo"), async (win) => (await win.js(`const x = ${TOP}.textContent;
        return [t('backups.gEarlier'), t('backups.lead')].every(w => x.includes(w)) && !!${TOP}.querySelector('.bk-other') || 'the panel misses a part: ' + x`))),
      leave: leaveView },
    // the files a delete and a move put away, in their own groups
    { id: "PRE-04r", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await panel(win, { put: true });
        await win.js(`for (const d of ${TOP}.querySelectorAll('details.bk-group')) d.open = true; return true;`);
      },
      assert: async (win) => (await win.js(`const x = ${TOP}.textContent;
        return [t('backups.gDeleted'), t('backups.gReplaced'), t('backups.stTaken')].every(w => x.includes(w)) || 'the panel misses a part: ' + x`)),
      leave: leaveView },
    // the originals of files in no playlist are listed apart, under their own heading
    { id: "PRE-04p", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await panel(win, { loose: true }); },
      assert: both(shows(".dialog.bk .bk-lib"), async (win) => (await win.js(`return [...${TOP}.querySelectorAll('.bk-lib h4')].some(h => h.textContent === t('backups.loose')) || 'no section for the files in no playlist'`))),
      leave: leaveView },
    { id: "PRE-04g", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) { await panel(win, { empty: true }); },
      assert: async (win) => (await win.js(`return ${TOP}.textContent.includes(t('backups.empty')) && !${TOP}.querySelector('.bk-group')`)) || "the panel does not say nothing is kept",
      leave: leaveView },
    { id: "PRE-04h", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["bkUndoAll"],
      async enter(win) {
        await panel(win);
        await win.js(`bkUndoAll(0); return true;`);
        await win.waitFor(".dialog [data-a=ok]");
      },
      assert: async (win) => (await win.js(`return ${TOP}.querySelector('h3').textContent.includes(tn('prepare.restoreAsk.title', 2))`)) || "the dialog does not ask about the two files",
      leave: leaveView },
    { id: "PRE-04c", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppConvert#toast"],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        win.route("POST /api/convert", convRoute(answer(view, { incompatible: 0, tracks: view.tracks.map((x) => ({ ...x, incompat: null, can_convert: false })), backups: (view.backups || 0) + 1, convert_report: { done: 1, errors: [], aiff: 1, wav: 0, skipped: 0, run: "run-1" } })));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
        await win.tick(500);   // the step's focus waits for the dialog to give it back
      },
      // the last file converted: the report is there, and the focus is on the next step
      assert: both(toastIs(`t('prepare.rep.done', { done: I18N.num(1) })`, false), async (win) => (await win.js(`const e = document.getElementById('pp-conv-out'); return !!e && e.textContent.includes(t('prepare.rep.aiff', { n: I18N.num(1) }))`)) || "the page has no report of the conversion",
        async (win) => (await win.js(`return !!document.activeElement && document.activeElement.id === 'pp-export'`)) || "the focus is not on Export XML"),
      leave: leaveView },
    { id: "PRE-04d", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await panel(win);
        const view = await viewOf(win);
        win.route("POST /api/restore", answer(view, { restore_report: { done: 1, errors: [] } }));
        await win.js(`bkUndo(0); return true;`);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.restoreDone', 1)`, false), leave: leaveView },
    { id: "PRE-04e", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        const [file] = await fileNames(win, "x.incompat");
        win.route("POST /api/convert", convRoute(answer(view, { convert_report: { done: 0, errors: [{ name: file, code: "aiff_backup_failed" }] } })));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: both(toastIs(`t('prepare.rep.converted', { done: I18N.num(0) })`, true), async (win) => (await win.js(`const e = document.getElementById('pp-conv-out'); return !!e && e.textContent.includes(t('prepare.rep.errors', { errors: I18N.num(1) }))`)) || "the page has no report of the failed file"),
      leave: leaveView },
    // a report of every kind at once: converted, left by the rules, failed, a new extension; its details open
    { id: "PRE-04i", kind: "page", profile: "typical", layers: ["core", "min", "stress-min"], covers: [],
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const view = await viewOf(win);
        const [file] = await fileNames(win, "x.incompat");
        win.route("POST /api/convert", convRoute(answer(view, { incompatible: 0, convert_report: { done: 2, aiff: 1, wav: 0, skipped: 1, errors: [], error_items: [{ name: file, code: "ffmpeg_failed", vars: { error: "x" } }], backup_dir: view.backup_dir, run: "run-1" } })));
        await win.js(`ppConvert(); return true;`);
        await confirmDialog(win);
        await win.waitFor("#pp-conv-out");
        await win.tick(8000);
      },
      assert: async (win) => (await win.js(`const e = document.getElementById('pp-conv-out'); if (!e) return 'no report';
        const x = e.textContent; return [t('prepare.rep.skipped', { skipped: I18N.num(1) }), t('prepare.rep.aiff', { n: I18N.num(1) }), t('prepare.rep.exportSettings'), t('backups.undoRun')].every(w => x.includes(w)) && !!e.querySelector('.pp-rep-list li') || 'the report misses a part: ' + x`)),
      leave: leaveView },
    { id: "PRE-04f", kind: "toast", profile: "typical", layers: ["core", "min"], covers: [],
      async enter(win) {
        await panel(win);
        const view = await viewOf(win);
        const [file] = await fileNames(win, "true");
        win.route("POST /api/restore", answer(view, { restore_report: { done: 1, errors: [{ name: file, code: "aiff_backup_failed" }] } }));
        await win.js(`bkUndo(0); return true;`);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`tn('prepare.restoreFailed', 1, { done: I18N.num(1), err: errLine({ name: DATA.tracks.find(x => x.file).file, code: 'aiff_backup_failed' }) })`, true),
      leave: leaveView },

    // ---- the report of this attempt, not an earlier one's (R9): A converted four files an hour ago, B is refused before it starts
    { id: "PRE-04j", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "GET /api/tag/progress": () => ({ json: earlierRun() }) },
      async enter(win) { await convertRefused(win); await win.tick(8000); },
      // A's report is there only as an offer, behind its own button
      assert: both(ownRunSent, refusedNotA, async (win) => (await win.js(`const b = document.getElementById('pp-rep-lastb');
        return !!b && b.getAttribute('aria-expanded') === 'false' && b.textContent.includes(t('prepare.rep.lastShow')) && !document.querySelector('.pp-rep-last')`)) || "no closed Show the last report"),
      leave: leaveView },
    { id: "PRE-04l", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "GET /api/tag/progress": () => ({ json: earlierRun() }) },
      // the last report opened: A's numbers under a line of their own that says whose they are and when
      async enter(win) { await convertRefused(win); await win.tick(8000); await win.js(`ppConvLast(); return true;`); },
      assert: both(ownRunSent, refusedNotA, async (win) => (await win.js(`const l = document.querySelector('#pp-conv-out .pp-rep-last'); if (!l) return 'the last report is not open';
        const when = fmtDate(${CLOCK.typical - 3600000}) + ' ' + fmtTime(${CLOCK.typical - 3600000});
        const x = l.textContent; return x.includes(t('prepare.rep.lastWhen', { when })) && ${A_SAYS}.every(w => x.includes(w))
          && document.activeElement === document.getElementById('pp-rep-lastb') || 'the last report is not labelled as an earlier run, or misses A: ' + x`))),
      leave: leaveView },
    { id: "PRE-04k", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      routes: { "GET /api/tag/progress": () => ({ json: earlierRun() }), "POST /api/convert": convRoute(() => REFUSED) },
      // the window refreshed after B's refusal: the page reads the server's run again and shows no report as B's or as a new one
      async enter(win) {
        await convertRefused(win);
        await win.reload();
        await win.js(`go('prepare'); return true;`);
        await win.tick(1000);
      },
      assert: both(onPage("prepare"), async (win) => (await win.js(`const x = document.getElementById('page-body').textContent, a = ${A_SAYS};
        return !document.getElementById('pp-conv-out') && PP_CONV_OUT === null && PP_ALL_LOOKED && !a.some(w => x.includes(w)) || 'the refreshed page shows a report: ' + (PP_CONV_OUT && JSON.stringify(PP_CONV_OUT))`))),
      leave: leaveView },
    { id: "PRE-04m", kind: "page", profile: "typical", layers: ["core", "min"], covers: [],
      // this attempt's run was taken and only its answer was lost: the page follows the run with this attempt's id
      // to its end and shows its report as this attempt's (no earlier one, no failure of the request)
      async enter(win) {
        await win.js(`go('prepare'); ${SAVE} return true;`);
        const h = win.hold("POST /api/convert"), S = { run: null, n: 2, done: false };
        SEEN.set(win, S);
        win.route("GET /api/tag/progress", () => ({ json: !S.run ? earlierRun()
          : S.done ? { running: false, kind: "convert", done: 3, total: 3, run: S.run, started: CLOCK.typical, report: { done: 3, aiff: 1, wav: 0, skipped: 0, errors: [], error_items: [], backup_dir: BACKUP_DIR } }
          : { running: true, kind: "convert", done: S.n, total: 3, run: S.run, started: CLOCK.typical, report: null } }));
        await win.js(`ppConvert(); return true;`);
        await h.waitFor(1);
        h.release({ json: PV() });   // the preview
        await confirmDialog(win);
        await h.waitFor(1);
        S.run = h.pending[0].r.body.run;
        h.fail();   // no answer reaches the page
        await win.waitFor("PP_CONV && PP_CONV.done === 2");
        S.mid = await win.js(`return !!document.getElementById('pp-run') && document.getElementById('pp-run').textContent.includes(t('prepare.st.progress', { i: I18N.num(2), n: I18N.num(3) }))`);
        S.done = true;
        await until(win, "!PP_CONV && !!PP_CONV_OUT && !!document.getElementById('pp-conv-out')");
        await win.tick(8000);
      },
      assert: async (win) => {
        const S = SEEN.get(win);
        if (!S.mid) return "the bar did not count this attempt's run after the lost answer";
        return (await win.js(`const e = document.getElementById('pp-conv-out'); const x = e ? e.textContent : '';
          return PP_CONV_OUT.run === ${JSON.stringify(S.run)} && !!PP_CONV_OUT.report && PP_CONV_OUT.report.done === 3 && !PP_CONV_OUT.error && !PP_CONV_OUT.last
            && x.includes(t('prepare.rep.done', { done: I18N.num(3) })) && x.includes(t('prepare.rep.aiff', { n: I18N.num(1) })) && !x.includes(t('prepare.rep.failed')) || 'the report is not the one of this attempt: ' + x`));
      },
      leave: leaveView },

    // ---- PRE-05 the rekordbox XML export
    { id: "PRE-05a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min", "focus"], covers: ["exportXml#dialog"],
      async enter(win) { await exportAnswer(win, false); await win.js(`go('prepare'); exportXml(); return true;`); await win.waitFor(".dialog .steps"); },
      assert: both(shows(".dialog .path"), shows(".dialog .sub b")), leave: closeDialogs },
    { id: "PRE-05b", kind: "dialog", profile: "typical", layers: ["core", "min"], covers: ["exportXml#none"],
      async enter(win) { await exportAnswer(win, true); await win.js(`go('prepare'); exportXml(); return true;`); await win.waitFor(".dialog .steps"); },
      assert: both(shows(".dialog .steps"), async (win) => (await win.js(`return ${TOP}.querySelector('.sub').textContent.includes(th('prepare.xml.none'))`)) || "the dialog does not say that no playlist was fetched"), leave: closeDialogs },
    { id: "PRE-05c", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["exportXml#failed"],
      async enter(win) {
        win.route("POST /api/export-xml", failure("rb_write_full"));
        await win.js(`go('prepare'); exportXml(); return true;`);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`t('prepare.xml.failed', { msg: errText({ code: 'rb_write_full' }) })`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },

    // ---- PRE-06 the cue fix
    { id: "PRE-06a", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog"],
      async enter(win) { await win.js(`go('prepare'); return true;`); await cueFixAnswer(win, { moved: false }); await startCueFix(win, ".dialog .pp-cue-seen"); },
      assert: both(shows(".dialog .pp-cue-seen"), async (win) => (await win.js(`return !${TOP}.querySelector('.pp-cue-list')`)) || "the dialog lists tracks"),
      leave: closeDialogs },
    { id: "PRE-06b", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog2"],
      async enter(win) { await win.js(`go('prepare'); return true;`); await cueFixAnswer(win); await startCueFix(win, ".dialog .pp-cue-list"); },
      assert: both(PLAN_ASSERT, shows(".dialog [data-a=ok]")), leave: closeDialogs },
    { id: "PRE-06c", kind: "dialog", profile: "typical", layers: ["core", "min", "stress", "stress-min"], covers: ["ppCueFix#dialog3"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win);
        await startCueFix(win, ".dialog .pp-cue-list");
        await confirmDialog(win);
        await win.waitFor(".dialog .steps");
      },
      assert: both(shows(".dialog .steps"), async (win) => (await win.js(`return !${TOP}.querySelector('.pp-cue-list')`)) || "the plan dialog is still open"),
      leave: closeDialogs },
    { id: "PRE-06d", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppCueFix#failed"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win, { fail: "check" });
        await startCueFix(win, "#toast.show");
      },
      assert: toastIs(`t('prepare.cues.failed', { msg: '@@' }).split('@@')[0].trim()`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },
    { id: "PRE-06e", kind: "toast", profile: "typical", layers: ["core", "min"], covers: ["ppCueFix#failed2"],
      async enter(win) {
        await win.js(`go('prepare'); return true;`);
        await cueFixAnswer(win, { fail: "write" });
        await startCueFix(win, ".dialog .pp-cue-list");
        await confirmDialog(win);
        await win.waitFor("#toast.show");
      },
      assert: toastIs(`t('prepare.cues.failed', { msg: '@@' }).split('@@')[0].trim()`, true),
      async leave(win) { await closeDialogs(win); await win.tick(8000); } },

    // ---- PRE-07 the list of files that need something, with every label
    { id: "PRE-07a", kind: "page", profile: "typical", layers: ["core", "min", "large", "stress", "stress-min"], covers: [],
      async enter(win) {
        // the labels a row can carry, on the first rows that have a file: no tags, a lossy file, a file only in the cloud, a WAV header to repair
        await win.js(`go('prepare'); ${SAVE}
          const rows = DATA.tracks.filter(x => x.file);
          rows.forEach((x, i) => { if (i < 5) { x.tagged = !(i === 0 || i === 2 || i === 3); x.lossy = i === 2; x.cloud_only = i === 3; x.unprobed = i === 3; if (i === 4) x.incompat = 'WAV header'; } });
          render(); return true;`);
      },
      assert: both(onPage("prepare"), shows(".pp-table .pp-tr .pp-issues"), async (win) => (await win.js(`return document.querySelectorAll('.pp-table .tr .pp-issues .tag, .pp-table .tr .pp-issues [class*=tag]').length >= 3`)) || "the list shows too few labels"),
      leave: leaveView },
    ...wholeStates,
    ...listStates,
  ],
  missing: [],
};
