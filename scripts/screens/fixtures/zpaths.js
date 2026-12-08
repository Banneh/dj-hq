/* Fixture group for npm run test:screens-ui: shown paths (rows SP1 to SP4 of S16). Each state reports
 * its row as a log line "ROW <id> ok|FAIL <detail>"; its assert holds whenever the page is there. The
 * page's own view is read with `win.raw` (as the page holds it), never with `win.js` (which hands a
 * scenario real paths back). */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { HOMES } = require("../shown");

const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const row = (id, ok, detail) => say(`ROW ${id} ${ok ? "ok" : "FAIL"} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
const SHOWN = HOMES[process.platform] || HOMES.linux;
const SEP = process.platform === "win32" ? "\\" : "/";
/** the worker's run (its sandbox): one profile per worker */
let RUN = null;
const real = (shown) => RUN.sandbox.home + shown.slice(SHOWN.length);
const pageThere = async (win) => (await win.raw("!!document.body")) || "no page";
/** every string of a value, keys included */
const strings = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
};
const leaks = (list) => list.filter((s) => s.includes(RUN.sandbox.root) || /djhq-screens[\\/]\d/.test(s));
const goIdle = async (win, page) => { await win.raw(`go(${JSON.stringify(page)})`); await win.idle(); };
/** the first track file of the page's view, as the page holds it */
const firstFile = (win) => win.raw("(DATA.tracks.find((t) => t.file) || {}).file || null");

module.exports = {
  contract: 1,
  group: { id: "zpaths", title: "Shown path fixtures" },
  setupRun(run) { RUN = run; say(`ROW SP4-slot ok ${path.basename(run.sandbox.root)}`); },
  states: [
    { id: "SP1", kind: "page", profile: "typical", layers: ["core"], fresh: true,
      async enter(win) {
        const data = await win.raw("DATA");
        await goIdle(win, "inbox");
        const inbox = await win.raw("INBOX");
        await goIdle(win, "collection");
        const coll = await win.raw("typeof COLL === 'undefined' ? null : COLL");
        await goIdle(win, "settings");
        const text = await win.raw("document.getElementById('page-body').innerText");
        const rootPath = await win.raw("((document.querySelector('.st-root-path') || {}).textContent || '').replace(/[\\u200e\\u200f]/g, '').trim()");
        const bad = leaks([...strings(data), ...strings(inbox), ...strings(coll), text]);
        const root0 = ((data.collection && data.collection.roots) || [])[0];
        const ok = !bad.length && !!inbox && !!coll && root0 && root0.path.startsWith(SHOWN + SEP) && rootPath.startsWith("~" + SEP) && !text.includes(RUN.sandbox.root);
        row("SP1", ok, { leaks: bad.slice(0, 3), inbox: !!inbox, coll: !!coll, root0: root0 && root0.path, settings: rootPath, strings: strings(data).length + strings(inbox).length + strings(coll).length });
      },
      assert: pageThere },
    { id: "SP2", kind: "page", profile: "typical", layers: ["core"], fresh: true,
      async enter(win) {
        const f = await firstFile(win);
        const r = await win.raw(`(async () => {
          const f = ${JSON.stringify(f)};
          const track = await api('/api/track', { path: f }).then((x) => x, (e) => ({ error: e.code || e.message }));
          const res = await fetch('/api/file?path=' + encodeURIComponent(f));
          const buf = await res.arrayBuffer();
          const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
          return { track: track.path || track.error, status: res.status, size: buf.byteLength, sha };
        })()`);
        const want = f && fs.existsSync(real(f)) ? crypto.createHash("sha256").update(fs.readFileSync(real(f))).digest("hex") : null;
        const ok = !!f && f.startsWith(SHOWN + SEP) && r.track === f && r.status === 200 && r.sha === want;
        row("SP2", ok, { file: f, track: r.track, status: r.status, size: r.size, same: r.sha === want });
      },
      assert: pageThere },
    { id: "SP3", kind: "page", profile: "typical", layers: ["core"], fresh: true,
      async enter(win) {
        const f = await firstFile(win);
        const invented = process.platform === "win32" ? "D:\\Invented\\Elsewhere\\a.wav" : "/srv/invented/elsewhere/a.wav";
        const answer = path.join(RUN.sandbox.music, "Trance");
        let seen = null;
        win.route("POST /api/zpaths-echo", (req) => { seen = req; return { json: { real: answer, invented, list: [answer + SEP + "x.wav"] } }; });
        const shownMusic = SHOWN + SEP + "Music";
        const got = await win.raw(`fetch('/api/zpaths-echo?dir=' + encodeURIComponent(${JSON.stringify(shownMusic)}), { method: 'POST',
          headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file: ${JSON.stringify(f)}, other: ${JSON.stringify(SEP === "/" ? "/Users/yours/x" : "C:\\Users\\yours\\x")} }) }).then((r) => r.json())`);
        const reqOk = !!seen && seen.query.dir === RUN.sandbox.music && seen.body.file === real(f) && /yours/.test(seen.body.other);
        const resOk = got.real === shownMusic + SEP + "Trance" && got.invented === invented && got.list[0] === shownMusic + SEP + "Trance" + SEP + "x.wav";
        row("SP3", reqOk && resOk, { req: seen && { query: seen.query, body: seen.body }, answer: got, sandboxMusic: RUN.sandbox.music });
      },
      assert: pageThere },
    // a real path typed into the view past the filter (win.raw is not translated): the finding sandbox-path
    { id: "SP-leak", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) { await win.raw(`go('missing'); document.getElementById('page-body').innerHTML = '<p id="zpl"></p>'; document.getElementById('zpl').textContent = ${JSON.stringify(path.join(RUN.sandbox.music, "Trance"))}`); },
      assert: async (win) => (await win.raw("!!document.getElementById('zpl')")) || "no leak text" },
    // a state that shows a path: captured in two slots, the two files are the same
    { id: "SP4", kind: "part", profile: "typical", layers: ["core"], crop: "#page-body .st-root-path",
      async enter(win) { await win.raw("go('settings')"); await win.idle(); },
      assert: async (win) => (await win.raw("!!document.querySelector('#page-body .st-root-path')")) || "no music folder row" },
  ],
  missing: [],
};
