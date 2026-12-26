/* WAV to AIFF in Settings (SET-11) and the typed path of the rekordbox update (SET-10f, SET-10g): the
 * two questions before a conversion, the report after it, the rekordbox export update and its result,
 * and the toasts of those flows. `POST /api/aiff` would convert sandbox files and `POST
 * /api/aiff/rekordbox` opens a native dialog, so both are answered here, every time. */
"use strict";
const L = require("./lib");

const PREP = "DATA.aiff = { on: false, wav: 7, todo: 5 }; render(); return true;";
const STRESS = ["core", "min", "stress", "stress-min"];
const KEPT = ["Castellan - Orbital Drift (Club Mix).wav", "Ida Lennox - Second Sun (Extended Mix).wav"];
const preview = (o) => (req) => (req.body && req.body.preview ? { json: o } : { json: { error: "unexpected conversion call" } });
const ASK = () => ({ convert: 5, wav: 7, skip: { format: 1, exists: 1 }, kept: KEPT, originals: "keep", bytes: 126e6, free_bytes: 48e9, backup_dir: L.data("originals"), cloud_only: 2, rb_lost: 5 });

/** a state that starts at the page's Convert button, so the question the preview raises is shown */
const ask = (id, kind, covers, answer, text, { layers = ["core", "min"], clicks = [], prep = PREP } = {}) => ({
  id, kind, profile: "typical", layers, covers,
  async enter(win) {
    await L.begin(win, { routes: { "POST /api/aiff": (req) => preview(answer())(req) }, prep });
    await win.js(L.press("#st-aiff-convert"));
    await win.idle();
    for (const sel of clicks) { await win.js(L.press(sel)); await win.tick(300); }
  },
  assert: kind === "toast" ? L.toastSays(text) : L.dialogSays(text),
  leave: async (win) => L.finish(win, { toast: kind === "toast" }),
});
/** a state that calls a page function directly (a report, a result) */
const direct = (id, kind, covers, call, text, { layers = ["core", "min"], routes, prep = "", clicks = [] } = {}) => ({
  id, kind, profile: "typical", layers, covers,
  async enter(win) {
    await L.begin(win, { routes, prep });
    await win.js(call + "\nreturn true;");
    await win.idle();
    for (const sel of clicks) { await win.js(L.press(sel)); await win.tick(300); }
  },
  assert: kind === "toast" ? L.toastSays(text) : L.dialogSays(text),
  leave: async (win) => L.finish(win, { toast: kind === "toast" }),
});

const REPORT = `stAiffToast({ done: 3, cloud_only: 2, kept: ${JSON.stringify(KEPT)}, changed: ['Tamsin Rowe - Still Water.wav'],
  error_items: [{ name: 'Marrow & Vane - Cold Fusion.wav', code: 'dl_cut_off' }, { name: 'Faye Idris - Paper Lanterns.wav', code: 'rb_xml_unreadable' }] });`;
const RESULT = `stRbResult({ out: '/exports/Trance Selection.aiff.xml', remapped: 12, cues: 34, own_cues: 2, missing: 1, dropped: 1, loose: 3,
  playlists: [{ name: 'Trance Selection', moved: true }, { name: 'Warm-up sets', moved: true }, { name: 'Archive', moved: false }] });`;

/** Go: the first dialog, then (`pick` false) the typed path or (`pick` true, the picker unsupported) the same dialog */
const GO = "stAiffRekordboxGo();";
const OK = ".dialog [data-a=ok]";

const states = [
  ask("SET-11a", "dialog", ["stAiffAsk#uiConfirm"], ASK, "tn('settings.conv.ask.title', 5)", { layers: STRESS }),
  // the rekordbox link on: the question says the collection follows the new files
  ask("SET-11k", "dialog", [], ASK, "t('prepare.conv.rbOn')", { prep: PREP.replace("render();", "DATA.rb = { on: true, waiting: 0 }; render();") }),
  ask("SET-11b", "dialog", ["stAiffAsk#dialog"], () => ({ convert: 0, wav: 4, kept: KEPT }), "t('settings.conv.title')", { layers: STRESS }),
  direct("SET-11c", "dialog", ["stAiffToast#dialog"], REPORT, "t('settings.aiff.report.title')", { layers: STRESS }),
  direct("SET-11d", "dialog", ["stAiffRekordboxGo#dialog"], GO, "t('settings.aiff.rb.before')"),
  direct("SET-11e", "dialog", ["stRbResult"], RESULT, "t('settings.aiff.rb.title')", { layers: STRESS }),
  direct("SET-11f", "dialog", ["stRbResult"], "stRbResult({ out: null, missing: 2 });", "t('settings.aiff.rekordbox')"),

  // the typed path: no picker (Go), or a picker that is not there (Typed)
  direct("SET-10f", "dialog", ["stAiffRekordboxGo"], GO, "t('settings.aiff.rb.typeNext')", { prep: "DATA.can_pick = false; return true;", clicks: [OK], layers: STRESS }),
  direct("SET-10g", "dialog", ["stAiffRekordboxTyped"], GO, "t('settings.aiff.rb.typeNext')", { prep: "DATA.can_pick = true; return true;",
    routes: { "POST /api/aiff/rekordbox": () => ({ json: { unsupported: true } }) }, clicks: [OK] }),

  // the toasts of those flows
  direct("SET-11g", "toast", ["stAiffToast#done"], "stAiffToast({ done: 5 });", "tn('settings.conv.done', 5)"),
  ask("SET-11h", "toast", ["stAiffAsk#failed"], () => ({ error: "rb_write_failed" }), "t('settings.aiff.failed', { msg: errText({ code: 'rb_write_failed' }) })"),
  ask("SET-11i", "toast", ["stAiffAsk#none2"], () => ({ convert: 0, wav: 0, cloud_only: 0 }), "t('settings.conv.none')"),
  direct("SET-11j", "toast", ["stAiffRekordboxGo#failed"], GO, "t('settings.aiff.rb.failed', { msg: errText({ code: 'rb_write_denied' }) })", {
    prep: "DATA.can_pick = true; return true;", routes: { "POST /api/aiff/rekordbox": () => ({ json: { error: "rb_write_denied" } }) }, clicks: [OK] }),
];

module.exports = { states, missing: [] };
