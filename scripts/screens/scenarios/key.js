/* Track analysis (group key): the Key tab (the piano and its steps), the Grid & cues tab (cues, grid,
 * phrases), the deck's waveform, the list of files and what opens from them. The page draws its waveform
 * from POST /api/peaks and plays through an audio element: here the waveform is a made-up one of a fixed
 * tempo (fixtures/key/data.js), nothing plays and nothing sounds (fixtures/key/prelude.js), and the deck's
 * animation loop is stopped once a state has put the page where it wants it (fixtures/key/lib.js).
 * rekordbox is answered by the page's own routes: its list, what it holds for a file, its sync. Nothing
 * writes: the writes a state may trigger are answered by the state, never passed on. */
"use strict";
const { onPage, shows, both, settled } = require("../scenario-lib");
const { CLOCK } = require("../profiles");
const L = require("../fixtures/key/lib");
const { cover } = require("../fixtures/covers");
const { D } = L;

const base = { profile: "typical", fresh: true, leave: L.leave };
/** the layers of a state that shows files: both data profiles, the tracks of the list on screen */
const FILES = ["core", "min", "stress", "stress-min"];
const PAGE = [...FILES, "large"];

/** a state that opens the page with some options and then runs `then` */
const opens = (o, then) => async (win) => { await L.open(win, o); if (then) { await then(win); await L.freeze(win); } };
const click = (sel) => `const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error(${JSON.stringify("nothing matches " + sel)});
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`;
const popover = (cls) => L.holds(`document.querySelector('.menu.popover${cls ? "." + cls : ""}')`, "the popover is not open");

/** a draft of one cue more than rekordbox has (a memory cue eight beats after the last) */
const ONE_MORE = (c) => [...c, { kind: "memory", ms: c[c.length - 1].ms + 8 * D.BEAT_MS, out: null, comment: "" }];
/** assert: the save bar says the text of `key`, its vars worked out in the page (`vars`: name → expression) */
const barSays = (key, vars) => async (win) => {
  const r = await win.js(`const v = {}; ${Object.entries(vars || {}).map(([k, e]) => `v[${JSON.stringify(k)}] = I18N.num(${e});`).join(" ")}
    return { got: (document.querySelector('.kc-save .kc-state') || {}).textContent || '', want: t(${JSON.stringify(key)}, v) }`);
  return r.got.includes(r.want) || `the save bar says "${r.got}", not "${r.want}"`;
};
/** assert: the save bar holds both sentences, and its actions are `ids` in this order, the first one lit when `lit` */
const bar = (say, more, ids, lit) => async (win) => {
  const r = await win.js(`const b = document.querySelector('.kc-save'); return { text: b.querySelector('.kc-state').textContent, want: [t(${JSON.stringify(say)}), ${more ? `t(${JSON.stringify(more)})` : "''"}],
    ids: [...b.querySelectorAll('.kc-acts > button')].map(x => x.id), lit: [...b.querySelectorAll('.kc-acts .btn-primary')].map(x => x.id),
    ghost: [...b.querySelectorAll('.kc-acts .btn-ghost')].map(x => x.id) }`);
  if (!r.want.every((w) => r.text.includes(w))) return `the save bar says "${r.text}"`;
  if (r.ids.join() !== ids.join()) return `the save bar offers ${r.ids.join()}, not ${ids.join()}`;
  if (r.lit.join() !== (lit ? ids[0] : "")) return `lit: ${r.lit.join() || "nothing"}`;
  return r.ghost.join() === ids.filter((i) => i === "kc-fromrb" || i === "kph-revert").join() || `quiet: ${r.ghost.join() || "nothing"}`;
};
const toBar = (win) => win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
/** assert: the page asked rekordbox to write `n` times */
const writes = (n) => async (win) => {
  const k = win.requests().filter((r) => r.method === "POST" && r.path === "/api/track/rb-write").length;
  return k === n || `${k} writes into rekordbox, not ${n}`;
};

/** the cue states that change files and answer late (KEY-08h to KEY-08k): a server of their own per window that
 *  remembers each file's draft and what rekordbox holds after a write, and every draft and write the page sent, in
 *  order, with the paths the run's server would see. Kept per window (a WeakMap), never in a module variable. */
const SRV = new WeakMap();
function cueServer(win) {
  const S = { drafts: {}, rb: {}, sent: [], writes: [] };
  SRV.set(win, S);
  const copy = (l) => l.map((c) => ({ ...c }));
  win.route("POST /api/track", (req) => {
    const p = req.body && req.body.path, t = D.track(p, S.drafts[p] ? { draft: () => copy(S.drafts[p]) } : {});
    if (S.rb[p]) t.rb.cues = copy(S.rb[p]);
    return { json: t };
  });
  win.route("POST /api/track/cues", (req) => { const { path: p, cues } = req.body; S.sent.push({ path: p, cues: copy(cues) }); S.drafts[p] = copy(cues); return { json: { cues } }; });
  win.route("POST /api/track/rb-write", (req) => {
    const { path: p, cues } = req.body;
    S.writes.push({ path: p, cues: copy(cues) }); S.rb[p] = copy(cues); S.drafts[p] = copy(cues);
    return { json: { written: cues.length, undo: [{ key: "rb-cues:screens", at: 1 }], backup: null } };
  });
  win.route("POST /api/track/grid", () => ({ json: { grid: null } }));
  return S;
}
/** a memory cue at `ms` set in the open file, the way every cue edit ends (kcChanged) */
const addMem = (ms) => `if (!kcReady()) throw new Error('the cues of the open file are not ready'); KC.cues.push({ kind: 'memory', ms: ${ms}, out: null }); kcChanged(); return true;`;
/** a second file of the same kind as the open one (rekordbox has it, keys alike) opened; answers its path */
async function openOther(win) {
  const b = await win.js(`const f = KEYS.files.find(x => x.can_write && x.key && x.rb && !x.differ && x.path !== KC.path);
    if (!f) throw new Error('no second file of the list fits this state'); window.__kcOther = f.path; kpSelect(f.path); return f.path;`);
  await win.waitFor("KC.path === window.__kcOther && !KC.loading");
  await L.freeze(win);
  return b;
}
/** the edit's ms values among a list of cues */
const hasMs = (cues, ms) => (cues || []).some((c) => c.ms === ms);
/** the two cues the states set: one in the first file, one in the second (or a second one in the same file) */
const MS_A = 61111, MS_B = 62222;
/** a memory cue's row in the page as its time and loop end; where the focus is among the memory cues, as
 *  "<cue>:row" or "<cue>:<the action's data attribute>" */
const CUE_OF = `(r => { const c = KC.cues[+r.dataset.go]; return Math.round(c.ms) + '-' + (c.out ? Math.round(c.out) : ''); })`;
const CUE_AT = `const a = document.activeElement, r = a && a.closest('.kc-mrow[data-go]');
  return r ? ${CUE_OF}(r) + ':' + (a === r ? 'row' : [...a.attributes].map(x => x.name).find(n => n.startsWith('data-'))) : (a ? a.tagName + '.' + a.className : 'none');`;

/** Suggest cues pressed on the open file, its card brought on screen */
async function suggest(win) {
  await win.js(click("#kc-suggest"));
  await L.until(win, "SUG.cur && !SUG.cur.busy && !!document.querySelector('.ksug')");
  await win.js(`document.querySelector('.ksug').scrollIntoView({ block: 'center' }); return true;`);
}
/** suggestions close to the cues rekordbox has (KEY-11a): the intro loop over its memory loop, the second cue on hot
 *  cue C and the end loop soon after it, so one 48 s close-up holds all of them. The second cue is 40 ms after the hot
 *  cue: within 30 ms (KSUG_SAME) the cue would count as set already and have no row */
function overlapping(p) {
  const cues = D.cues(D.lengthOf(p));
  const memory = cues.find((c) => c.kind === "memory" && c.out), hot = cues.find((c) => c.kind === "hot" && c.slot === 2);
  const at = (ms, beats) => Math.round(ms + beats * D.BEAT_MS);
  // as the server answers: every suggestion carries its rule, and the answer the template (here the built-in one)
  const rule = (id) => D.DEFAULT_RULES.find((r) => r.id === id);
  return { suggestions: [{ id: "intro", ms: at(memory.ms, -6), out: at(memory.ms, 10), rule: rule("intro") }, { id: "in", ms: hot.ms + 40, out: null, rule: rule("in") },
    { id: "out", ms: at(hot.ms, 8), out: at(hot.ms, 136), rule: rule("out") }], fixes: [],
    template: { id: "default", name: "", rules: D.DEFAULT_RULES, lib: null } };
}
/** two corrections that fit the made-up phrases (KEY-11b): the second phrase a bar later, the fourth two bars earlier */
function corrected(p) {
  const list = D.phrases(D.lengthOf(p)).list;
  return { ...D.suggestions(p), fixes: [{ from: 2, beat: list[1].beat + 4 }, { from: 4, beat: list[3].beat - 8 }] };
}
/** in the page: the loop player rendered offline. The file's sample i is i / 2^20, so a rendered sample says which
 *  frame it came from; the loop is made twice as long after 5 s. Answers the worst difference from where dlPos says
 *  the play head is, after the 8 ms fade in */
const LOOP_RENDER = `const sr = 44100, ctx = new OfflineAudioContext(1, 30 * sr, sr), buf = ctx.createBuffer(1, 4 * sr, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = i / 1048576;
  const first = dlSeg(ctx, ctx.destination, buf, 0.5, { from: 1, to: 1.46875 }, 0);
  const at = dlPos(first, 5);
  dlEnd(first, 5);
  const second = dlSeg(ctx, ctx.destination, buf, at, { from: 1, to: 1.9375 }, 5);
  const out = (await ctx.startRendering()).getChannelData(0);
  let worst = 0, where = 0;
  for (let n = Math.ceil(0.008 * sr); n < out.length; n++) {
    // a ten thousandth of a frame on: at a seam dlPos then says the loop's start, not its end
    const t = (n + 1e-4) / sr;
    const off = Math.abs(out[n] - dlPos(t < 5 ? first : second, t) * sr / 1048576);
    if (off > worst) { worst = off; where = n; }
  }
  return { worst, at: where / sr, samples: out.length };`;
/** what KEY-11b and KEY-11c read in the page, kept per window */
const PHRASE_SEEN = new WeakMap(), LOOP_SEEN = new WeakMap();
/** the user's template of KEY-10g: the first Chorus (D, own colour, 8 beats, memory too), a memory cue before the end loop, the last Outro */
const CUSTOM = { id: "chorusmem", name: "Chorus and memory", rules: [
  D.rule("drop", { at: "phrase", phrase: "chorus", nth: 1 }, { loop: 8, hot: 3, memory: true, color: "#e0453a" }),
  D.rule("mem", { at: "end_loop" }, { bars: -16, memory: true }),
  D.rule("last", { at: "phrase", phrase: "outro", nth: -1 }, { hot: 4 })] };
/** the template of KEY-10i: a memory loop at the intro loop, a loop on a pad alone at where everything plays and the end loop as an auto memory loop */
const LOOPS = { id: "loops", name: "Loops", rules: [
  D.rule("start", { at: "intro_loop" }, { loop: 16, hot: 0, memory: true }),
  D.rule("hotloop", { at: "entry" }, { loop: 8, hot: 1 }),
  D.rule("end", { at: "end_loop" }, { loop: 32, hot: 2, memory: true, auto: true })] };
/** the template of KEY-10h */
const OWN = { id: "warmup", name: "Warm-up", rules: [D.rule("drop", { at: "phrase", phrase: "chorus", nth: 1 }, { hot: 3, name: "Drop" })] };
/** what KEY-10c reads in the page, kept per window */
const SUGGEST_SEEN = new WeakMap();

/** the rekordbox playlists in the list's source (pages/keysrb.js) as a state drives it */
const RB = {
  /** the source's menu open, the library's answer in it (the playlists, or what stands in their place) */
  async menu(win, until = "!KRB.busy && (!!KRB.tree || !!KRB.err)") {
    await win.js(`kSrcOpen(document.getElementById('ka-src')); return true;`);
    await L.until(win, until);
  },
  /** the playlist `id` chosen as the source, its tracks drawn in the list */
  async choose(win, id) {
    await win.js(`kSetSource(${JSON.stringify(id)}); render(); return true;`);
    await L.until(win, "!!KRB.list && !!KRB.list.rows && !!document.querySelector('#kp-list .kp-row')");
  },
  /** the track a click opened is in the deck (waveform and cues read) */
  async loaded(win) {
    await L.until(win, "KP.wave && !KP.waveBusy && KC.path === KSEL && !KC.loading");
    await L.freeze(win);
  },
};

/** the list's rows at these places have these drafts, and the page hears the same when it asks what is not saved */
function drafts(at) {
  const files = {};
  return {
    keys: (res) => {
      const r = D.listWithKeys(res, { rb: true });
      for (const [i, d] of Object.entries(at)) if (r.json.files[i]) files[r.json.files[i].path] = { cues: "none", phr: "none", wait: null, ...d };
      return r;
    },
    pending: () => ({ json: L.PENDING(files) }),
  };
}
/** the page asked what is not saved after its list was there, and the strip and the tags say it */
const looked = (n) => async (win) => {
  await win.js(`kcPending(); return true;`);
  await L.until(win, `!!KCP.data && Object.keys(KCP.data.files).length === ${n} && !!document.querySelector('#ka-strip .ka-strip') && document.querySelectorAll('#kp-list .kp-tag').length === ${n}`);
};
/** assert: the strip says `head` and its button `act`; the rows' tags are these, by their keys */
const strip = (head, act, tags) => async (win) => {
  const r = await win.js(`const s = document.querySelector('#ka-strip .ka-strip'); return { say: s.querySelector('span').textContent, act: s.querySelector('.btn').textContent,
    head: t(${JSON.stringify(head)}), want: t(${JSON.stringify(act)}), tags: [...document.querySelectorAll('#kp-list .kp-tag')].map(e => e.textContent).sort().join('|'),
    wantTags: ${JSON.stringify(tags)}.map(k => t('keys.rowTag.' + k)).sort().join('|'), tall: [...document.querySelectorAll('#kp-list .kp-row')].filter(x => x.offsetHeight !== 44).length }`);
  if (!r.say.startsWith(r.head) || !r.act.includes(r.want)) return `the strip says "${r.say}" [${r.act}], not "${r.head}" [${r.want}]`;
  if (r.tags !== r.wantTags) return `the tags are ${r.tags}, not ${r.wantTags}`;
  return r.tall === 0 || `${r.tall} rows are not 44 px high`;
};

const onKey = L.holds("PAGE === 'keys' && KSEL && !KP.el.hidden");
/** the transport, the list's filter and its first row are all on the first screen at once (both layouts) */
const LIST_AT_HAND = L.holds(`(() => { const b = document.getElementById('page-body').getBoundingClientRect();
  const inView = e => { if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5; };
  return inView(document.getElementById('kp-play')) && inView(document.getElementById('show-keys')) && inView(document.querySelector('#kp-list .kp-row')); })()`,
  "the transport, the filter and the first track are not all on the first screen");
/** End in the list reaches the last file of the whole list (only the rows in view are drawn), and focus alone chooses nothing */
const END_REACHES_LAST = async (win) => (await win.js(`const rows = () => [...document.querySelectorAll('#kp-list .kp-row')], first = rows()[0];
  if (!first) return 'no row'; const before = KSEL, key = (e, k) => e.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  first.focus(); key(first, 'ArrowDown');
  const second = rows()[1], down = document.activeElement === second;
  key(second, 'End');
  const at = document.activeElement, n = rows().length;
  const ok = down && at.getAttribute('aria-posinset') === at.getAttribute('aria-setsize') && +at.getAttribute('aria-setsize') === KP.order.length
    && KSEL === before && n <= 80 && rows().filter(r => r.tabIndex === 0).length === 1;
  key(at, 'Home'); document.activeElement.blur();
  return ok || '↓ or End does not reach the last file, or the focus chose one (' + n + ' rows drawn)'`)) ;
/** assert: a long list: only some of it drawn, the chosen track among the rows in view */
const WINDOWED = L.holds(`(() => { const list = document.getElementById('kp-list'), on = list.querySelector('.kp-row.on');
  if (!on) return false; const r = on.getBoundingClientRect(), l = list.getBoundingClientRect(), n = list.querySelectorAll('.kp-row').length;
  return n <= 80 && KP.order.length === +on.getAttribute('aria-setsize') && +on.getAttribute('aria-posinset') > 40 && r.top >= l.top - 1 && r.bottom <= l.bottom + 1; })()`,
  "the long list does not show the chosen track, or draws too many rows");
const onCue = L.holds("PAGE === 'keys' && KSEL && !KP.cueEl.hidden && kpTabNow() === 'cue'");

/** the rekordbox status of a computer that has rekordbox, its sync set as the state says; any other operation is refused */
const syncRoute = (win, sync) => win.route("POST /api/rekordbox", (req) => {
  const op = (req.body && req.body.op) || "status";
  if (op !== "status") return { status: 400, json: { error: "bad_request", vars: { text: op } } };
  return { json: D.rbStatus(typeof sync === "function" ? sync(CLOCK[win.profile]) : sync) };
});

module.exports = {
  contract: 1,
  group: { id: "key", title: "Track analysis" },
  routes: { "GET /api/cover": cover },
  prelude: "fixtures/key/prelude.js",
  setupDocument: settled,
  states: [
    // ---- the page: loading, a list that could not be read, an empty list (KEY-01) ----
    { ...base, id: "KEY-01a", kind: "page", layers: ["core", "min", "large"], covers: ["page:keys"],
      routes: L.routes(), hold: ["POST /api/keys"],
      async enter(win) { await win.js(`go('keys'); cancelAnimationFrame(KP.raf); KP.raf = -1; return true;`); },
      assert: both(onPage("keys"), L.holds("KEYS === null && !!document.querySelector('#page-body .spin')"), L.hasKey("#page-body .empty", "keys.st.loading")) },
    { ...base, id: "KEY-01b", kind: "page", layers: ["core", "min", "large"], covers: ["page:keys"],
      routes: L.routes({ extra: { "POST /api/keys": () => ({ status: 500, json: { error: "no_library" } }) } }),
      async enter(win) { await win.js(`go('keys'); cancelAnimationFrame(KP.raf); KP.raf = -1; return true;`); await L.until(win, "KEYS && KEYS.error"); },
      assert: both(onPage("keys"), L.holds("KEYS.error === true"), L.hasKey("#page-body .empty", "keys.st.failed")) },
    { ...base, id: "KEY-01c", kind: "page", layers: ["core", "min", "large", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes({ keys: D.emptyList }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.holds("KEYS.files.length === 0"), L.hasKey(".ka-list .empty", "keys.st.noFiles"), L.hasKey(".ka-list .empty", "keys.st.openColl")) },
    { ...base, id: "KEY-01d", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ target: 700 }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.holds("KEYS.files.length >= 700 && document.querySelectorAll('.kp-row').length <= 80"), END_REACHES_LAST) },
    // rekordbox's database is there but can't be read: the list is, with Read again
    { ...base, id: "KEY-01e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ keys: (res) => { const r = D.listWithKeys(res, { rb: false }); return { ...r, json: { ...r.json, rb: { on: false, error: "rb_db_unreadable" } } }; } }),
      enter: opens({ file: false }),
      assert: both(onPage("keys"), L.hasKey(".ka-list .ka-note-err", "keys.st.rbFailed"), L.hasKey(".ka-list .ka-note-err a", "keys.st.readAgain")) },
    // a search and a filter that leave nothing: the ways back, and no "change the filter" while none is set
    { ...base, id: "KEY-01f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: false }, (win) => win.js(`K_SHOW.set(['nokey']); Q = 'zzzz-no-such-track'; document.getElementById('q').value = Q; render(); return true;`)),
      assert: both(onPage("keys"), L.hasKey(".ka-list .empty", "keys.st.noMatch"), L.hasKey(".ka-list .empty", "keys.st.clearSearch"), L.hasKey(".ka-list .empty", "keys.st.showAll")),
      async leave(win) { await win.js(`Q = ''; document.getElementById('q').value = ''; return true;`); await L.leave(win); } },

    // ---- the Key tab: the three keys, the piano and its steps (KEY-02, KEY-03) ----
    { ...base, id: "KEY-02a", kind: "page", layers: [...PAGE, "focus", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "1" }),
      assert: both(onPage("keys"), onKey, LIST_AT_HAND, L.holds("KP.step === '1' && !document.querySelector('.kp-sp[data-step=\"1\"]').hidden"), L.holds("getComputedStyle(document.querySelector('#kp-kb .l:not(:empty)')).display === 'grid'", "the piano's letters are not shown before a key is played")) },
    // the list folded under the transport (one column); with two columns it stays beside the deck
    { ...base, id: "KEY-02e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "1" }, (win) => win.js(`kListFold(true); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds(`(() => { const two = getComputedStyle(document.getElementById('ka')).display === 'grid', shown = e => !!e && e.getClientRects().length > 0;
        return two ? shown(document.querySelector('#kp-list .kp-row')) : shown(document.querySelector('.ka-unfold')) && !shown(document.getElementById('kp-list')); })()`, "the list does not fold as its layout says")),
      async leave(win) { await win.js(`KP.listFolded = false; return true;`); await L.leave(win); } },
    { ...base, id: "KEY-02b", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "2" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === '2' && !document.querySelector('.kp-sp[data-step=\"2\"]').hidden"), shows("#kp-dur")) },
    { ...base, id: "KEY-02c", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "3" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === '3' && document.querySelectorAll('#kp-chords button').length === 7"), shows("#kp-gama")) },
    { ...base, id: "KEY-02d", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "same", step: "m" }),
      assert: both(onPage("keys"), onKey, L.holds("KP.step === 'm' && KP.marks.size === 0 && KP.el.classList.contains('marking')"), L.hasKey("#kp-fit", "keys.marks.none")) },
    // a key only rekordbox has: shown with the disc in the deck's head and in the row
    { ...base, id: "KEY-02f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ file: "rb", step: "1" }),
      assert: both(onPage("keys"), onKey, L.holds("!!document.querySelector('#kp-head .kp-chip.kp-rbkey') && !!kRowEl(KSEL).querySelector('.kp-k.kp-rbkey')", "rekordbox's key is not in the deck's head and in the chosen row")) },
    { ...base, id: "KEY-03a", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(),
      // the home note held, sustain on, a chord pressed: the keys are lit and the computer's letters show on them
      enter: opens({ file: "same", step: "2" }, (win) => win.js(`kpDrone(); kpSus(true); [60, 64, 67].forEach(m => kpDown(m)); kpTyping(); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds("!!KP.drone && KP.sus && document.querySelectorAll('#kp-kb .on').length >= 3 && document.querySelector('#kp-kb').classList.contains('typing')")) },
    { ...base, id: "KEY-03b", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(),
      enter: opens({ file: "same", step: "m" }, (win) => win.js(`[9, 0, 4, 7, 2].forEach(p => KP.marks.add(p)); kpPaint(); return true;`)),
      assert: both(onPage("keys"), onKey, L.holds("KP.marks.size === 5 && !!document.querySelector('#kp-kb .mk') && document.querySelectorAll('#kp-fit button').length > 0")) },

    // ---- the Grid & cues tab: cues, grid, phrases (KEY-04) ----
    { ...base, id: "KEY-04a", kind: "page", layers: [...PAGE, "palettes", "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'cue' && document.querySelectorAll('.kc-pad.set').length === 4 && document.querySelectorAll('.kc-mrow[data-go]').length === 4")) },
    { ...base, id: "KEY-04b", kind: "page", layers: PAGE, covers: ["page:keys"],
      // a file rekordbox does not have: the grid DJ HQ found, with its corrections and the beat check open
      routes: L.routes({ track: { rb: "none" } }), enter: opens({ tab: "cue", part: "grid", file: "same", grid: true }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'grid' && KC.grid && kcGrid() && kcGrid().src === 'auto' && !!document.querySelector('#kc-check') && !!document.querySelector('#kc-detect')")) },
    { ...base, id: "KEY-04c", kind: "page", layers: [...PAGE, "palettes"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "phr", file: "same" }),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'phr' && !!kphInfo() && document.querySelectorAll('.kph-row').length >= 2")) },

    // bar markers on the waveforms (Settings: Bar markers, Highlight every N bars): on with every 4th bar in the second colour
    // (the default is every 8th), and off. On is also what KEY-04a and KEY-04b show.
    { ...base, id: "KEY-04d", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`DATA.settings.bar_marks = true; DATA.settings.bar_phrase = 4; return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("kcBarMarks() && kcBarPhrase() === 4 && !!KC.barList && KC.barList.ms.length > 16")) },
    { ...base, id: "KEY-04e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`DATA.settings.bar_marks = false; return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("!kcBarMarks() && kcBarPhrase() === 8")) },
    // the phrase start bar: the highlighted bars start at bar 3 (3, 7, 11 for every 4th), and the control of the Beat grid tab
    { ...base, id: "KEY-04f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "grid", file: "same" }, (win) => win.js(`DATA.settings.bar_marks = true; DATA.settings.bar_phrase = 4; KC.phr = 3; kcRender(); kpDraw(); return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'grid' && kcPhraseBar() === 3 && kcBarIsPhrase(7, 4) && !kcBarIsPhrase(5, 4) && document.querySelector('#kc-phbar') && document.querySelector('#kc-phbar').textContent === '3'")) },
    // the phrase start before the track (bar 0, every 16th: bars 16, 32 …) and the file's own phrase length, with the line saying so
    { ...base, id: "KEY-04g", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "grid", file: "same" }, (win) => win.js(`DATA.settings.bar_marks = true; DATA.settings.bar_phrase = 8; KC.phr = 0; KC.plen = 16; kcRender(); kpDraw(); return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("kcPart() === 'grid' && kcPhraseBar() === 0 && kcPhraseLen() === 16 && kcBarIsPhrase(16, 16) && !kcBarIsPhrase(8, 16) && !kcBarIsPhrase(1, 16) && document.querySelector('#kc-phbar').textContent === '0' && document.querySelector('#kc-phpre') && document.querySelector('#kc-phlen').value === '16'")) },

    // ---- the waveform: zoom and an active loop (KEY-05) ----
    ...[["a", 1, "1 s"], ["b", 3, "3 s"], ["c", 48, "48 s"]].map(([k, z, label]) => (
      { ...base, id: "KEY-05" + k, kind: "page", layers: PAGE, covers: ["page:keys"],
        routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same", zoom: z }),
        assert: both(onPage("keys"), onCue, L.holds(`KP.zoom === ${z} && document.getElementById('kp-zv').textContent.replace(',', '.').startsWith('${z}')`)) })),
    { ...base, id: "KEY-05d", kind: "page", layers: [...PAGE, "palettes"], covers: ["page:keys"],
      routes: L.routes(),
      // a loop of four beats from the play head, on the waveform and lit in the loop group
      enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`const a = PLAYER.audio, b = kcBeatAt(a.currentTime * 1000);
        KP.loop = { from: b.ms / 1000, len: 4 * b.len / 1000, beats: 4 }; kpDeck(); kcRender(); return true;`)),
      assert: both(onPage("keys"), onCue, L.holds("!!KP.loop && KP.loop.beats === 4 && document.getElementById('kc-loop').getAttribute('aria-pressed') === 'true'")) },

    // a loop was left with Exit (Reloop is on again) and the cue point set elsewhere: the CUE button's marker on both waveforms
    { ...base, id: "KEY-05e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`const a = PLAYER.audio, b = kcBeatAt(a.currentTime * 1000);
        KC.last = { from: b.ms / 1000, len: 4 * b.len / 1000, beats: 4 }; KP.loop = null; KC.cuePoint = Math.round(b.ms + 8 * b.len); kpDeck(); kcRender(); kpDraw(); return true;`)),
      assert: both(onPage("keys"), onCue, async (win) => {
        const r = await win.js(`const b = document.getElementById('kc-reloop'); return { loop: !!KP.loop, last: !!KC.last, off: b.disabled, label: b.textContent, want: t('keys.cue.reloop'), cue: KC.cuePoint }`);
        return (!r.loop && r.last && !r.off && r.label === r.want && r.cue > 0) || "Reloop is not on, or no cue point: " + JSON.stringify(r);
      }) },
    // CUE held (lit) over a loop of 64 beats in play, longer than the selector's steps: the selector shows 64 and Exit is lit
    { ...base, id: "KEY-05f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes(),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`const a = PLAYER.audio, b = kcBeatAt(a.currentTime * 1000);
        KC.last = KP.loop = { from: b.ms / 1000, len: 64 * b.len / 1000, beats: 64 }; KC.hold = { code: '', latched: false }; kpDeck(); kcRender(); kcCueUi(); kpDraw(); return true;`)),
      assert: both(onPage("keys"), onCue, async (win) => {
        const r = await win.js(`return { loop: !!KP.loop, len: document.getElementById('kc-lv').textContent, cue: document.getElementById('kp-cue').classList.contains('on'), label: document.getElementById('kc-reloop').textContent, want: t('keys.cue.exit') }`);
        return (r.loop && r.len === "64" && r.cue && r.label === r.want) || "the loop's length, CUE or Exit are not shown: " + JSON.stringify(r);
      }) },

    // ---- the list's Show menu and its source, with and without rekordbox (KEY-06) ----
    { ...base, id: "KEY-06a", kind: "popover", layers: [...FILES, "focus"], covers: ["kitShowOpen"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.click("#show-keys")),
      assert: both(popover("show-pop"), L.holds("[...document.querySelectorAll('.show-pop .show-it')].map(b => b.dataset.show).join() === 'nokey,differ,rb,norb,nocue,unsaved'")) },
    { ...base, id: "KEY-06b", kind: "popover", layers: FILES, covers: ["kitShowOpen"],
      routes: L.routes({ rb: false }), enter: opens({ file: "key" }, (win) => win.click("#show-keys")),
      // no rekordbox on this computer: one filter, no source button, and the library is never asked
      assert: both(popover("show-pop"), L.holds("document.querySelectorAll('.show-pop .show-it').length === 1 && !document.getElementById('ka-src')"),
        async (win) => { const n = win.requests().filter((r) => r.path === "/api/rblib").length; return n === 0 || `${n} requests to /api/rblib on a computer without rekordbox`; }) },
    { ...base, id: "KEY-06c", kind: "popover", layers: ["core", "min"], covers: ["kSrcOpen"],
      // rekordbox's analysis can be read but its library answers "no database": the whole collection only, no playlists group
      routes: L.routes(), enter: opens({ file: "same" }, (win) => RB.menu(win)),
      assert: both(popover("ka-showpop"), L.holds("document.querySelectorAll('.ka-showpop .co-opt').length === 1 && !document.querySelector('.ka-showpop .co-grp')"),
        L.hasKey(".ka-showpop .co-opt .nm", "keys.list.allTracks")) },

    // ---- what opens from the deck and the save bar (KEY-07) ----
    { ...base, id: "KEY-07a", kind: "menu", layers: [...FILES, "focus"], covers: ["kpViewMenu#showMenu"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kp-view"))),
      assert: both(L.holds("!!document.querySelector('.menu') && document.querySelectorAll('.menu .menu-item').length >= 6"), L.holds("[...document.querySelectorAll('.menu .menu-label')].some(e => e.textContent === t('keys.wstyle.label'))"),
        // the looks are choices of a set (radios); the cues on the piano are an option of their own (a checkbox)
        L.holds("document.querySelectorAll('.menu [role=menuitemradio]').length === 5 && document.querySelectorAll('.menu [role=menuitemcheckbox]').length === 1"
          + " && document.querySelector('.menu [role=menuitemcheckbox]').getAttribute('aria-checked') === String(!!kpKeyCues())",
          "the cues on the piano are not the menu's one checkbox, or the looks are not its five radios")) },
    { ...base, id: "KEY-07b", kind: "popover", layers: FILES, covers: ["kpHelp"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.js(click("button[onclick^='kpHelp']"))),
      assert: both(popover("kp-helppop"), L.hasKey(".kp-help-h", "keys.helpTitle")) },
    { ...base, id: "KEY-07c", kind: "popover", layers: FILES, covers: ["kpNamesInfo"],
      routes: L.routes(), enter: opens({ file: "same" }, (win) => win.js(click("#kp-ninfo-b"))),
      assert: both(popover("kp-ninfopop"), L.holds("!!document.querySelector('.kp-ninfopop a[onclick*=\"settings\"]')")) },
    { ...base, id: "KEY-07d", kind: "popover", layers: FILES, covers: ["kcRender#showPopover"],
      // rekordbox can't be read: the save bar sends the cues out as an XML and says how to import it
      routes: L.routes({ track: { rb: "error" } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kc-howto"))),
      assert: both(popover("kp-ninfopop"), L.holds("!document.querySelector('.kp-ninfopop a[onclick*=\"settings\"]') && !!document.getElementById('kc-howto')")) },
    { ...base, id: "KEY-07e", kind: "menu", layers: FILES, covers: ["kcRender#showMenu"],
      routes: L.routes({ track: { rb: "error" } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(click("#kc-xml"))),
      assert: both(L.holds("document.querySelectorAll('.menu .menu-item').length === 2"), L.hasKey(".menu", "keys.cue.xmlAll")) },
    { ...base, id: "KEY-07f", kind: "menu", layers: FILES, covers: ["kphMenu"],
      routes: L.routes(),
      // a right-click on a phrase of the overview's band
      enter: opens({ tab: "cue", part: "phr", file: "same" }, (win) => win.js(`const r = kq('#kp-over').getBoundingClientRect();
        kphMenu(kq('#kp-over'), r.left + r.width * 0.5, r.bottom - 14); return true;`)),
      assert: both(L.holds("document.querySelectorAll('.menu .menu-item').length >= 5"), L.hasKey(".menu", "keys.phr.mergePrev")) },
    { ...base, id: "KEY-07h", kind: "menu", layers: FILES, covers: ["kcPhraseMenu"],
      routes: L.routes(),
      // a right-click on the close-up: the one item starts the phrases at the bar under the pointer
      enter: opens({ tab: "cue", part: "cue", file: "same", at: 0.45 }, (win) => win.js(`const r = kq('#kp-detail').getBoundingClientRect();
        return kcPhraseMenu(kq('#kp-detail'), r.left + r.width * 0.5 + 40, r.top + r.height * 0.5);`)),
      assert: both(L.holds("document.querySelectorAll('.menu .menu-item').length === 1 && /\\d/.test(document.querySelector('.menu .menu-item').textContent)")) },
    { ...base, id: "KEY-07g", kind: "toast", layers: FILES, covers: ["kpViewMenu#errText"],
      // choosing a waveform look when the setting can't be saved: the toast says why
      routes: L.routes({ extra: { "POST /api/settings": () => ({ status: 500, json: { error: "bad_request", vars: { text: "wave_style" } } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(click("#kp-view"));
        await win.js(`const it = [...document.querySelectorAll('.menu .menu-item')].find(x => x.textContent.includes(t('keys.wstyle.rgb')));
          if (!it) throw new Error('no RGB item'); it.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, view: window })); return true;`);
        await win.waitFor("#toast.show.err");
        // the menu closes or stays open depending on when the failed save answers: closed, as after a click outside
        await win.js(`if (typeof closeMenu === 'function') closeMenu(); return true;`);
        await win.tick(200);   // closeMenu removes the menu after 120 ms
        await L.freeze(win);
      },
      assert: L.holds("document.getElementById('toast').classList.contains('show') && document.getElementById('toast').classList.contains('err') && !document.querySelector('.menu.show')") },

    // ---- the save bar of the Grid & cues tab (KEY-08) ----
    { ...base, id: "KEY-08a", kind: "page", layers: PAGE, covers: ["page:keys"],
      routes: L.routes(), enter: opens({ tab: "cue", part: "cue", file: "same" }, (win) => win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`)),
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.save.same"), L.holds("document.querySelector('.kc-save').classList.contains('tone-green') && !document.getElementById('kc-rb')")) },
    { ...base, id: "KEY-08b", kind: "page", layers: PAGE, covers: ["page:keys"],
      // DJ HQ keeps one cue more than rekordbox has: not saved yet, the bar names it and offers to write it
      routes: L.routes({ track: { draft: ONE_MORE }, extra: L.WRITES }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, toBar),
      assert: both(onPage("keys"), onCue, bar("keys.save.notYet", null, ["kc-rb", "kc-xml", "kc-fromrb"], true),
        L.holds("document.querySelector('.kc-save .kc-state span').textContent === t('keys.save.new', { list: t('keys.save.memName', { time: kcTime(KC.cues[KC.cues.length - 1].ms) }) })", "the bar does not name the new cue")) },
    { ...base, id: "KEY-08c", kind: "page", layers: PAGE, covers: ["page:keys"],
      // saving by itself is on and rekordbox is open: a cue set at the play head goes on the server's waiting list
      routes: L.routes({ extra: { ...L.WRITES, "POST /api/track/rb-write": () => ({ json: { waiting: true } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        // after the save the file says it waits, with the cue DJ HQ keeps
        const kept = await win.js(`DATA.settings.cue_autosave = true; KP.loop = null; plSeekTo(PLAYER.audio.currentTime + ${3 * D.BEAT_MS / 1000}); kcMemory(); return KC.cues;`);
        win.route("POST /api/track", (req) => ({ json: D.track(req.body && req.body.path, { draft: () => kept, wait: { cues: true } }) }));
        await win.tick(1700);
        await L.until(win, "KC.wait && KC.wait.cues && !KC.loading");
        await toBar(win);
        await L.freeze(win);
      },
      // waiting is all there is to it: no Save button, only Cancel save
      assert: both(onPage("keys"), onCue, writes(1), bar("keys.save.waiting", "keys.save.waitingMore", ["kc-cancel", "kc-xml", "kc-fromrb"], false),
        L.holds("!document.getElementById('kc-rb')")) },
    { ...base, id: "KEY-08d", kind: "page", layers: PAGE, covers: ["page:keys"],
      // Save pressed three times with the keyboard, and rekordbox's database refuses it: one write, the bar says why it
      // failed and offers Retry save, which keeps the focus
      routes: L.routes({ track: { draft: ONE_MORE }, extra: L.WRITES }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); document.getElementById('kc-rb').focus(); return true;`);
        // the presses come while the first write is on its way (its answer held), then the mouse once more
        const h = win.hold("POST /api/track/rb-write");
        await win.press("Enter"); await win.press("Enter"); await win.press("Enter");
        await win.js(`document.getElementById('kc-rb').click(); return true;`);
        await h.waitFor(1);
        h.releaseAll({ status: 500, json: { error: "rb_schema_changed", code: "rb_schema_changed" } });
        await L.until(win, "kcF().say && kcF().say.kind === 'fail'");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.save.draftKept"), writes(1),
        L.holds("document.getElementById('kc-rb').dataset.act === 'retry' && document.activeElement && document.activeElement.id === 'kc-rb'", "Retry save is not there or has no focus")) },
    { ...base, id: "KEY-08e", kind: "page", layers: PAGE, covers: ["page:keys"],
      // saved: the bar says so in green and offers Undo (the write answered with its refs)
      routes: L.routes({ track: { draft: ONE_MORE }, extra: { ...L.WRITES, "POST /api/track/rb-write": () => ({ json: { written: 9, undo: [{ key: "rb-cues:screens", at: 1 }], backup: null } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        // after the write rekordbox holds what DJ HQ has: the next read of the file says so
        win.route("POST /api/track", (req) => { const t = D.track(req.body && req.body.path, { draft: ONE_MORE }); t.rb.cues = t.cues.map((c) => ({ ...c })); return { json: t }; });
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); document.getElementById('kc-rb').click(); return true;`);
        await L.until(win, "kcF().say && kcF().say.kind === 'done' && !KC.loading");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.save.saved"), writes(1), L.holds("document.querySelector('.kc-save').classList.contains('tone-green') && !!document.getElementById('kc-undo')")) },
    { ...base, id: "KEY-08f", kind: "page", layers: PAGE, covers: ["page:keys"],
      // the draft could not be kept in DJ HQ: the bar says so, the edit stays, Try again sends it once more
      routes: L.routes({ extra: { ...L.WRITES, "POST /api/track/cues": () => ({ status: 500, json: { error: "The disk is full" } }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`KP.loop = null; plSeekTo(PLAYER.audio.currentTime + ${3 * D.BEAT_MS / 1000}); kcMemory(); return true;`);
        await win.tick(600);
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.hasKey(".kc-save .kc-state", "keys.save.draftFailed"), L.holds("!!document.getElementById('kc-draft') && KC.cues.length > KC.rb.cues.length")) },
    { ...base, id: "KEY-08g", kind: "dialog", layers: ["core", "min"], covers: ["kcRbClearAsk"],
      // no cues here, some in rekordbox: the button removes them there and asks first, with how many
      routes: L.routes({ track: { draft: () => [] }, extra: L.WRITES }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); document.getElementById('kc-rb').click(); return true;`);
        await win.waitFor(".overlay .dialog");
      },
      assert: both(L.holds("document.getElementById('kc-rb').dataset.act === 'rbclear'"), async (win) => {
        const r = await win.js(`return { head: document.querySelector('.overlay .dialog .dlg-head').textContent, want: tn('keys.save.removeTitle', KC.rb.cues.length) }`);
        return r.head.includes(r.want) || `the dialog says "${r.head}"`;
      }, writes(0)) },

    // ---- drafts and saves of two files, answers that come late (KEY-08h to KEY-08k): the page clock moves only with
    // tick, so "within 400 ms" and "before the newer draft went" are exact; the server remembers what it was sent ----
    { ...base, id: "KEY-08h", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // a cue in A, another file B opened 100 ms later and a cue set there: both drafts are kept, each with its own
      // cue, A's sent when B opened (before its 400 ms were up); A opened again shows its cue
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win);
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`window.__kcA = KC.path; ${addMem(MS_A)}`);
        await win.tick(100);
        S.B = await openOther(win);
        await win.waitFor("!kcF(window.__kcA).sent");   // real time: the page clock stands 100 ms after A's edit
        S.sentAtSwitch = S.sent.map((x) => x.path);
        await win.js(addMem(MS_B));
        await win.tick(450);
        await win.idle();
        await win.js(`kpSelect(window.__kcA); return true;`);
        await win.waitFor("KC.path === window.__kcA && !KC.loading");
        await L.freeze(win);
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
      },
      assert: both(onCue, async (win) => {
        const S = SRV.get(win), a = S.sent.filter((x) => x.path === S.A), b = S.sent.filter((x) => x.path === S.B);
        if (S.sent.length !== 2 || a.length !== 1 || b.length !== 1) return `drafts sent: ${JSON.stringify(S.sent.map((x) => x.path))} (want one of A, one of B)`;
        if (!(hasMs(a[0].cues, MS_A) && !hasMs(a[0].cues, MS_B) && hasMs(b[0].cues, MS_B) && !hasMs(b[0].cues, MS_A))) return "a draft holds the other file's cue, or misses its own";
        if (S.sentAtSwitch.join() !== S.A) return `A's draft was not on its way when B opened (sent then: ${JSON.stringify(S.sentAtSwitch)})`;
        return true;
      }, L.holds(`KC.cues.some(c => c.ms === ${MS_A}) && !KC.cues.some(c => c.ms === ${MS_B}) && kcF().okRev === kcF().rev && kcF(window.__kcOther).okRev === kcF(window.__kcOther).rev`,
        "A opened again does not show its own cue, or a draft is not confirmed")) },
    { ...base, id: "KEY-08i", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // saving by itself: A's save into rekordbox is on its way (held) when B, opened and changed, is due; B's save
      // goes all the same, each write with its own file's cues, and B's bar says saved once both answer
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win), h = win.hold("POST /api/track/rb-write");
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`window.__kcA = KC.path; DATA.settings.cue_autosave = true; ${addMem(MS_A)}`);
        await win.tick(1600);
        await h.waitFor(1);
        S.B = await openOther(win);
        await win.js(addMem(MS_B));
        await win.tick(1600);
        await h.waitFor(2);
        S.held = h.pending.map((x) => ({ path: x.r.body.path, cues: x.r.body.cues }));
        h.release(); h.release();   // to the server above: A's answer first, then B's
        await win.idle();
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const S = SRV.get(win), w = S.writes;
        if (w.length !== 2) return `${w.length} writes into rekordbox, not 2`;
        if (!(w[0].path === S.A && hasMs(w[0].cues, MS_A) && !hasMs(w[0].cues, MS_B) && w[1].path === S.B && hasMs(w[1].cues, MS_B) && !hasMs(w[1].cues, MS_A)))
          return "a write went to the wrong file or with the other file's cue";
        return S.held.length === 2 || "the two saves were not on their way at once";
      }, L.hasKey(".kc-save .kc-state", "keys.save.saved"),
      L.holds("KC.path === window.__kcOther && kcF().say && kcF().say.kind === 'done' && kcF(window.__kcA).say && kcF(window.__kcA).say.kind === 'done' && !KC.autoT", "a file's own result is missing, or another save is pending")) },
    { ...base, id: "KEY-08j", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // Save with one new cue, a second one set while the write is on its way, the write's answer and the read after
      // it come before the newer draft is sent: both cues stay, then the draft of both goes; rekordbox has the first
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win), h = win.hold("POST /api/track/rb-write");
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(addMem(MS_A));
        await win.tick(450);
        await win.idle();
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); document.getElementById('kc-rb').click(); return true;`);
        await h.waitFor(1);
        await win.js(addMem(MS_B));
        h.release();
        await win.idle();   // the write's answer and the read of the file; the page clock stands, the newer draft waits
        S.mid = await win.js(`return { cues: KC.cues.map(c => c.ms), loading: KC.loading, rev: kcF().rev, ok: kcF().okRev, say: kcF().say && kcF().say.kind }`);
        S.midSent = S.sent.length;
        await win.tick(450);
        await win.idle();
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const S = SRV.get(win), m = S.mid, last = S.sent[S.sent.length - 1];
        if (m.loading || !m.cues.includes(MS_A) || !m.cues.includes(MS_B)) return `after the write's answer the page shows ${JSON.stringify(m.cues)} (loading ${m.loading})`;
        if (!(m.rev > m.ok) || m.say !== "done") return `after the answer: edit ${m.rev}, confirmed ${m.ok}, result ${m.say}`;
        if (S.writes.length !== 1 || !hasMs(S.writes[0].cues, MS_A) || hasMs(S.writes[0].cues, MS_B)) return "the write did not carry the first cue alone";
        if (S.midSent !== 1 || S.sent.length !== 2 || !hasMs(last.cues, MS_A) || !hasMs(last.cues, MS_B)) return `drafts: ${S.sent.length} (${S.midSent} before the answer), the last one does not hold both cues`;
        return true;
      }, L.hasKey(".kc-save .kc-state", "keys.save.notYet"),
      L.holds(`KC.cues.some(c => c.ms === ${MS_A}) && KC.cues.some(c => c.ms === ${MS_B}) && KC.rb.cues.some(c => c.ms === ${MS_A}) && !KC.rb.cues.some(c => c.ms === ${MS_B}) && kcF().okRev === kcF().rev`, "the cues or the draft are not as the edits left them")) },
    { ...base, id: "KEY-08k", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the panel is drawn anew in the background (the autosave's answer, a read of the file): the focus stays on the
      // pad it was on, then on the same memory cue
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win), h = win.hold("POST /api/track/rb-write");
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`DATA.settings.cue_autosave = true; ${addMem(MS_A)}`);
        await win.tick(1600);
        await h.waitFor(1);
        await win.js(`const b = document.querySelector('.kc-pad[data-hot="2"]'); b.focus(); window.__kcPad = b; return document.activeElement === b;`);
        h.release();
        await win.idle();
        S.pad = await win.js(`const e = document.activeElement; return { on: !!e && e.matches('.kc-pad[data-hot="2"]'), drawn: e !== window.__kcPad, say: kcF().say && kcF().say.kind }`);
        // a memory cue's row by its time: the read puts new cue objects (and rows) in place
        await win.js(`const i = KC.cues.findIndex(c => c.ms === ${MS_A}); const r = document.querySelector('.kc-mrow[data-go="' + i + '"]'); r.focus(); window.__kcRow = r; kcLoad(KC.path); return true;`);
        await win.idle();
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const p = SRV.get(win).pad;
        return (p.on && p.drawn && p.say === "done") || `after the autosave's answer the focus is ${p.on ? "" : "not "}on the pad (panel drawn anew: ${p.drawn}, result: ${p.say})`;
      }, L.holds(`(() => { const e = document.activeElement; return !!e && e !== window.__kcRow && e.matches('.kc-mrow[data-go]') && KC.cues[+e.dataset.go].ms === ${MS_A}; })()`,
        "after a read of the file the focus is not on the same memory cue")) },
    { ...base, id: "KEY-08l", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // saving by itself waits for A's draft (held): nothing has gone to rekordbox yet when autosave is turned off.
      // Once the draft answers, nothing goes either; the bar no longer says it saves, and no timer is left
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win), h = win.hold("POST /api/track/cues");
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`DATA.settings.cue_autosave = true; ${addMem(MS_A)}`);
        await win.tick(1600);   // the draft went at 400 ms (held); the autosave, due at 1500 ms, waits for it
        await h.waitFor(1);
        S.waiting = { busy: await win.js(`return kcF().autoBusy`), writes: S.writes.length };
        await win.js(`DATA.settings.cue_autosave = false; return true;`);
        h.release();
        await win.idle();
        await win.tick(16000);   // past any retry the autosave could have left
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onCue, writes(0), async (win) => {
        const S = SRV.get(win);
        if (S.waiting.writes !== 0 || S.waiting.busy !== "draft") return `while the draft was held: autosave ${JSON.stringify(S.waiting.busy)} (want "draft"), ${S.waiting.writes} writes sent`;
        return (S.sent.length === 1 && hasMs(S.sent[0].cues, MS_A)) || `drafts sent: ${S.sent.length}, the draft does not hold the cue`;
      }, L.hasKey(".kc-save .kc-state", "keys.save.notYet"),
      L.holds("!kcF().autoBusy && !KC.autoT && !KC.autoSay && kcF().okRev === kcF().rev && !kcF().say", "the autosave is still on its way, left a timer or a result, or the draft is not confirmed")) },
    { ...base, id: "KEY-08m", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // saving by itself waits for A's draft (held) when B is opened and changed; B's draft is held too. The drafts
      // answer, A's first: A, left with a change not saved yet, is written all the same, and each write carries its own cue
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win), h = win.hold("POST /api/track/cues");
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(`window.__kcA = KC.path; DATA.settings.cue_autosave = true; ${addMem(MS_A)}`);
        await win.tick(1600);
        await h.waitFor(1);
        S.waitingA = await win.js(`return kcF().autoBusy`);
        S.B = await openOther(win);
        await win.js(addMem(MS_B));
        await win.tick(1600);
        await h.waitFor(2);
        S.waiting = { a: await win.js(`return kcF(window.__kcA).autoBusy`), b: await win.js(`return kcF().autoBusy`), writes: S.writes.length };
        h.release(); h.release();   // A's draft answers first, then B's
        await win.idle();
        await win.js(`document.querySelector('.kc-save').scrollIntoView({ block: 'end' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const S = SRV.get(win), w = S.writes;
        if (!(w.length === 2 && w[0].path === S.A && hasMs(w[0].cues, MS_A) && !hasMs(w[0].cues, MS_B) && w[1].path === S.B && hasMs(w[1].cues, MS_B) && !hasMs(w[1].cues, MS_A)))
          return `writes into rekordbox: ${JSON.stringify(w.map((x) => (x.path === S.A ? "A" : x.path === S.B ? "B" : x.path)))} (want A's and B's, each with its own cue)`;
        if (S.waitingA !== "draft" || S.waiting.a !== "draft" || S.waiting.b !== "draft" || S.waiting.writes !== 0)
          return `while the drafts were held: A ${JSON.stringify(S.waiting.a)}, B ${JSON.stringify(S.waiting.b)} (want "draft" both), ${S.waiting.writes} writes sent`;
        const a = S.sent.filter((x) => x.path === S.A), b = S.sent.filter((x) => x.path === S.B);
        return (a.length === 1 && b.length === 1 && hasMs(a[0].cues, MS_A) && hasMs(b[0].cues, MS_B)) || `drafts sent: ${JSON.stringify(S.sent.map((x) => x.path === S.A ? "A" : "B"))}`;
      }, L.hasKey(".kc-save .kc-state", "keys.save.saved"),
      L.holds("KC.path === window.__kcOther && kcF().say && kcF().say.kind === 'done' && !kcF().autoBusy && !kcF(window.__kcA).autoBusy && kcF(window.__kcA).say && kcF(window.__kcA).say.kind === 'done' && kcF(window.__kcA).okRev === kcF(window.__kcA).rev && !KC.autoT",
        "a file has no result of its own or is still on its way, A's draft is not confirmed, or a save is pending")) },
    { ...base, id: "KEY-08n", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the keyboard on the memory cues: Tab goes row, its actions, the next row, and Shift+Tab the same way back;
      // Delete leaves the focus on the row that took the cue's place; a redraw with the focus on an action (a cue added
      // before it, so every place in the list moves) keeps it on the same action of the same cue
      routes: L.routes(),
      async enter(win) {
        const S = cueServer(win);
        S.A = await L.open(win, { tab: "cue", part: "cue", file: "same" });
        // a hidden window's page is never focused, so neither :focus nor :focus-visible would hold in it and the styles
        // that answer to them would not be the ones a user sees: the focus is emulated while the keys are pressed
        const dbg = win.wc.debugger, mine = !dbg.isAttached();
        if (mine) dbg.attach("1.3");
        await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
        const at = () => win.js(CUE_AT);
        // the order the keyboard should take, from what is drawn
        const want = await win.js(`return [...document.querySelectorAll('.kc-mrow[data-go]')].flatMap(r => ['row',
          ...['data-auto', 'data-note', 'data-del'].filter(n => r.querySelector('[' + n + ']'))].map(n => ${CUE_OF}(r) + ':' + n));`);
        const walk = async (key, n) => { const got = []; for (let i = 0; i < n; i++) { await win.press(key); got.push(await at()); } return got; };
        await win.js(`document.querySelector('[data-mnew]').focus(); return true;`);
        S.want = want;
        S.on = await walk("Tab", want.length);
        S.back = await walk("Shift+Tab", want.length - 1);
        // Delete by the keyboard: the second cue goes, the third takes its place
        const second = want.findIndex((w) => w.endsWith(":row") && w !== want[0]), del = want.indexOf(want[second].replace(/row$/, "data-del"));
        await walk("Tab", del);
        S.onDel = await at();
        await win.press("Enter");
        S.afterDel = await at();
        S.wantAfterDel = want[del + 1];
        // drawn anew with the focus on the delete action of that row
        await win.press("Tab");
        if (!(await at()).endsWith(":data-note")) await win.press("Tab");
        await win.press("Tab");
        S.before = await at();
        S.redrawn = await win.js(`const old = document.activeElement; KC.cues.push({ kind: 'memory', ms: 1000, out: null }); kcSort(); kcRender(); return old !== document.activeElement;`);
        S.after = await at();
        // the rows without the focus or the pointer: the actions take no room, the row is as high as ever
        S.tall = await win.js(`return [...document.querySelectorAll('.kc-mrow[data-go]')].filter(r => !r.matches(':hover, :focus-within'))
          .filter(r => r.offsetHeight !== 32 || [...r.querySelectorAll('[data-note], [data-del]')].some(e => e.getBoundingClientRect().width > 1)).length;`);
        S.ring = await win.js(`return document.activeElement.matches(':focus-visible');`);
        await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: false });
        if (mine) dbg.detach();
        await win.js(`document.activeElement.scrollIntoView({ block: 'center' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const S = SRV.get(win), j = JSON.stringify;
        if (S.want.length < 10 || !S.want.some((w) => w.endsWith(":data-auto"))) return `the file's memory cues are not as this state needs them: ${j(S.want)}`;
        if (j(S.on) !== j(S.want)) return `Tab went ${j(S.on)}, not ${j(S.want)}`;
        const back = S.want.slice(0, -1).reverse();
        if (j(S.back) !== j(back)) return `Shift+Tab went ${j(S.back)}, not ${j(back)}`;
        if (!S.onDel.endsWith(":data-del") || S.afterDel !== S.wantAfterDel) return `Enter on ${S.onDel} left the focus on ${S.afterDel}, not on ${S.wantAfterDel}`;
        if (!S.before.endsWith(":data-del") || !S.redrawn || S.after !== S.before) return `a redraw (${S.redrawn}) moved the focus from ${S.before} to ${S.after}`;
        if (!S.ring) return "the action the focus is on has no :focus-visible after the redraw";
        return !S.tall || `${S.tall} rows without the focus show their actions or changed height`;
      }) },

    { ...base, id: "KEY-08o", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // a save waits for rekordbox to close: the bar says so, offers to cancel it, and no Save
      routes: L.routes({ track: { draft: ONE_MORE, wait: { cues: true } }, extra: L.WRITES }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, toBar),
      assert: both(onCue, bar("keys.save.waiting", "keys.save.waitingMore", ["kc-cancel", "kc-xml", "kc-fromrb"], false)) },
    { ...base, id: "KEY-08p", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // rekordbox's cues changed too: nothing is overwritten, the user chooses, and neither choice is lit
      routes: L.routes({ track: { draft: ONE_MORE, state: "ask" }, extra: L.WRITES }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, toBar),
      assert: both(onCue, bar("keys.save.ask", "keys.save.askMore", ["kc-rb", "kc-xml", "kc-fromrb"], false),
        L.holds("document.getElementById('kc-rb').dataset.act === 'mine' && document.getElementById('kc-rb').textContent.includes(t('keys.save.mine'))")) },
    { ...base, id: "KEY-08q", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the rekordbox connection is off: DJ HQ keeps the cues and offers to turn it on
      routes: L.routes({ track: { draft: ONE_MORE }, extra: L.WRITES }),
      enter: opens({ tab: "cue", part: "cue", file: "same", off: true }, toBar),
      assert: both(onCue, bar("keys.save.off", "keys.save.offMore", ["kc-turnon", "kc-xml", "kc-fromrb"], true)) },
    { ...base, id: "KEY-08r", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // Use cues from rekordbox: the cues are rekordbox's, and what was replaced can be brought back
      routes: L.routes({ track: { draft: ONE_MORE }, extra: L.WRITES }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        const took = [];
        SRV.set(win, { took });
        win.route("POST /api/track/cues", (req) => { took.push(req.body.take); return { json: { cues: null, prev: true } }; });
        win.route("POST /api/track", (req) => ({ json: D.track(req.body && req.body.path, { prev: true }) }));
        await win.js(`document.getElementById('kc-fromrb').click(); return true;`);
        await L.until(win, "KC.prev && !KC.loading && document.getElementById('kc-back')");
        await toBar(win);
        await L.freeze(win);
      },
      assert: both(onCue, bar("keys.save.same", "keys.save.replaced", ["kc-back", "kc-xml"], false), async (win) => {
        const sent = SRV.get(win).took;
        return sent.join() === "rb" || `the draft was not set aside: ${JSON.stringify(sent)}`;
      }, L.holds("KC.cues.length === KC.rb.cues.length")) },

    { ...base, id: "KEY-08s", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // phrases kept as a draft (the second starts a bar later) and not saved: the bar of the Phrases part says so
      routes: L.routes({ track: { phr: (ph) => ({ sha: ph.sha, edits: ph.list.map((x, i) => ({ beat: i === 1 ? x.beat + 4 : x.beat, from: i + 1 })) }) } }),
      enter: opens({ tab: "cue", part: "phr", file: "same" }, toBar),
      assert: both(onCue, bar("keys.phr.notYet", null, ["kph-save", "kph-revert"], true), L.holds("kphDirty() && !!document.querySelector('.kph-row')")) },
    { ...base, id: "KEY-08t", kind: "toast", layers: ["core", "min"], covers: ["page:keys"],
      // a hot cue deleted on its pad: the toast names it and offers Undo
      routes: L.routes({ extra: L.WRITES }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await win.js(click('.kc-pad [data-delhot="1"]'));
        await win.waitFor("#toast.show.act");
        await toBar(win);
        await L.freeze(win);
      },
      assert: both(onCue, async (win) => {
        const r = await win.js(`return { got: document.querySelector('#toast span').textContent, want: t('keys.cue.delHot', { what: 'B' }), act: !!document.querySelector('#toast .toast-act') }`);
        return (r.got === r.want && r.act) || `the toast says "${r.got}" (Undo: ${r.act})`;
      }, L.holds("!KC.cues.some(c => c.kind === 'hot' && c.slot === 1)")) },

    // ---- the list's notes: rekordbox is off, its sync (KEY-09) ----
    { ...base, id: "KEY-09a", kind: "page", layers: [...PAGE, "plain-titlebar"], covers: ["page:keys"],
      routes: L.routes({ rb: false, track: { rb: "error" } }), enter: opens({ file: "key" }),
      assert: both(onPage("keys"), onKey, L.hasKey(".ka-list .ka-note", "keys.list.rbOff"), L.holds("!KEYS.rb.on")) },
    ...[["b", "synced a quarter of an hour ago", (now) => ({ min: 15, at: now - 12 * 60000, n: 7 }), "keys.sync.now"],
        ["c", "sync is off", () => ({ min: 0 }), "keys.sync.turnOn"],
        ["d", "the last sync failed", (now) => ({ min: 15, at: now - 40 * 60000, n: 7, error: "rb_sync_busy" }), "keys.sync.now"]].map(([k, _what, sync, link]) => (
      { ...base, id: "KEY-09" + k, kind: "page", layers: FILES, covers: ["page:keys"],
        routes: L.routes(),
        async enter(win) { syncRoute(win, sync); await L.open(win, { file: "same" }); await L.until(win, "K_RBW.s && K_RBW.s.sync && !!document.querySelector('#ka-sync .ka-sync')"); await L.freeze(win); },
        assert: both(onPage("keys"), onKey, L.hasKey("#ka-sync .ka-sync a", link)) })),

    // ---- suggested cues (KEY-10) ----
    { ...base, id: "KEY-10a", kind: "page", layers: [...FILES, "palettes"], covers: ["page:keys"],
      // the usual case: no pad has a cue, so the three places go on A, B and C; the second cue has an earlier place too
      // (After A is shown, Before A is the other); nothing is set yet. The track has an auto loop already: the end loop's
      // Auto loop switch is off and cannot be pressed
      routes: L.routes({ track: { free: 4 }, suggest: { alt: true } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.holds(`document.querySelectorAll('.ksug-row').length === 3 && document.querySelectorAll('.kc-pad.set').length === 0
          && ksugPlan().every(r => r.slot === r.s.rule.hot && !r.taken) && !document.querySelector('.ksug [data-sa="add"]:disabled')
          && document.querySelector('.ksug-alt [data-sa="after"]').getAttribute('aria-pressed') === 'true'
          && document.querySelector('.ksug-alt [data-sa="before"]').getAttribute('aria-pressed') === 'false'
          && document.querySelector('.ksug [data-sa="auto"][data-sid="out"]').disabled`), L.hasKey(".ksug", "keys.sug.title")) },
    { ...base, id: "KEY-10d", kind: "page", layers: FILES, covers: ["page:keys"],
      // the pads A to D hold cues of rekordbox's: the suggestions never use another pad and never overwrite one. The
      // intro loop and the second cue can't be added (Pad A is taken, Pad B is taken); the end loop adds its memory loop only
      routes: L.routes({ suggest: { alt: true } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.holds(`(() => {
          const say = s => String(s).replace(/[\u2060-\u2064]/g, ''), rows = [...document.querySelectorAll('.ksug-row')], off = id => !!document.querySelector('.ksug [data-sa="add"][data-sid="' + id + '"]').disabled;
          return rows.length === 3 && document.querySelectorAll('.kc-pad.set').length === 4 && ksugPlan().every(r => r.taken && r.slot == null)
            && off('intro') && off('in') && !off('out')
            && say(rows[0].textContent).includes(say(t('keys.sug.to.taken', { l: 'A' }))) && say(rows[1].textContent).includes(say(t('keys.sug.to.taken', { l: 'B' })))
            && say(rows[2].textContent).includes(say(t('keys.sug.to.takenMem', { l: 'C' })));
        })()`, "the rows do not say that pads A, B and C are taken")) },
    { ...base, id: "KEY-10e", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the search found a place for the second cue only: a faint line says why the others are missing, where their rows
      // would be (not a row: the card counts one row)
      routes: L.routes({ track: { free: 4 }, suggest: { omit: ["intro", "out"] } }), enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.holds(`(() => {
          const say = s => String(s).replace(/[\u2060-\u2064]/g, ''), miss = [...document.querySelectorAll('.ksug .ksug-miss')].map(e => say(e.textContent));
          return document.querySelectorAll('.ksug-row').length === 1 && miss.length === 2 && !document.querySelector('.ksug-miss.ksug-row')
            && miss[0] === say(t('keys.sug.miss.intro', { l: 'A' })) && miss[1] === say(t('keys.sug.miss.out', { l: 'C' }));
        })()`, "the card does not say which places are missing")) },
    { ...base, id: "KEY-10f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the second cue's earlier place chosen with the keyboard's focus kept on the switch; moving then moves that place only
      routes: L.routes({ track: { free: 4 }, suggest: { alt: true } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await suggest(win);
        const seen = {};
        SUGGEST_SEEN.set(win, seen);
        seen.at = await win.js(`const s = SUG.cur.list.find(x => x.id === 'in'); return [s.ms, s.alt];`);
        await win.js(`document.querySelector('.ksug [data-sa="before"]').focus(); ${click('.ksug [data-sa="before"]')}`);
        seen.focus = await win.js(`const e = document.activeElement; return [e.dataset.sa, e.dataset.sid].join(' ');`);
        seen.now = await win.js(`const s = SUG.cur.list.find(x => x.id === 'in'); return [s.ms, s.alt, !!s.early];`);
        await win.js(`document.activeElement.blur(); document.querySelector('.ksug').scrollIntoView({ block: 'center' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.holds(`document.querySelector('.ksug-alt [data-sa="before"]').getAttribute('aria-pressed') === 'true'
          && document.querySelector('.ksug-alt [data-sa="after"]').getAttribute('aria-pressed') === 'false' && document.querySelectorAll('.ksug-row').length === 3`),
        async (win) => {
          const { at, focus, now } = SUGGEST_SEEN.get(win);
          if (focus !== "before in") return `the focus is on "${focus}", not on the Before button`;
          return (now[0] === at[1] && now[1] === at[0] && now[2]) || `the places did not trade: ${JSON.stringify(at)} became ${JSON.stringify(now)}`;
        }) },
    { ...base, id: "KEY-10g", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // a template of the user's: a hot cue and a memory cue on the first Chorus (pad D, an own colour, a loop of 8 beats), a memory
      // cue only 16 bars before the end loop, and a rule for the last Outro the track has no place for (a faint line says so)
      routes: L.routes({ track: { free: 6 }, suggest: { template: CUSTOM, where: { drop: 0.3, mem: 0.6 } } }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.hasKey(".ksug", "keys.sug.title"), L.holds(`(() => {
          const say = s => String(s).replace(/[\u2060-\u2064]/g, ''), rows = [...document.querySelectorAll('.ksug-row')], plan = ksugPlan(), miss = [...document.querySelectorAll('.ksug .ksug-miss')];
          return rows.length === 2 && plan[0].slot === 3 && plan[0].mem && plan[1].slot == null && plan[1].mem && !plan[1].auto
            && say(rows[0].textContent).includes(say(t('keys.sug.to.both', { l: 'D' }))) && say(rows[1].textContent).includes(say(t('keys.sug.to.mem')))
            && say(rows[1].textContent).includes(say(t('keys.sug.name.rule', { what: ksugWhere(plan[1].s.rule) }))) && rows[0].querySelector('.kc-sq').style.getPropertyValue('--c') === '#e0453a'
            && miss.length === 1 && say(miss[0].textContent) === say(ksugMiss(SUG.cur.template.rules[2])) && say(miss[0].textContent).includes(say(t('keys.phr.kind.outro')))
            && say(document.querySelector('.ksug .kc-hint').textContent).includes(say(t('keys.sug.tpl', { name: 'Chorus and memory' })));
        })()`, "the card does not show the user's template: two rows, pad D, a miss and the template's name")) },
    { ...base, id: "KEY-10h", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the file is in a playlist with its own template: the header names the template and the playlist
      routes: L.routes({ track: { free: 6 }, suggest: { template: OWN, where: { drop: 0.3 }, lib: { uid: "a1b2c3d4e5f60718", name: "Warm-up set" } } }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.holds(`(() => {
          const say = s => String(s).replace(/[\u2060-\u2064]/g, '');
          return document.querySelectorAll('.ksug-row').length === 1 && say(document.querySelector('.ksug .kc-hint').textContent).includes(say(t('keys.sug.tplLib', { name: 'Warm-up', lib: 'Warm-up set' })));
        })()`, "the header does not name the template and its playlist")) },
    { ...base, id: "KEY-10i", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // memory loops have an Auto loop switch, on as their rule says (the end loop) and changeable before adding; pressing it on the
      // first loop turns the end loop's off (one per track) and the keyboard's focus stays on the pressed switch. A loop on a pad
      // alone and a point have none
      routes: L.routes({ track: { free: 6, noAuto: true }, suggest: { template: LOOPS, where: { start: 0.16, hotloop: 0.3, end: 0.74 } } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await suggest(win);
        const seen = {}, on = () => win.js(`return [...document.querySelectorAll('.ksug [data-sa="auto"]')].map(b => b.dataset.sid + ':' + b.getAttribute('aria-pressed')).join(' ');`);
        SUGGEST_SEEN.set(win, seen);
        seen.before = await on();
        await win.js(`document.querySelector('.ksug [data-sa="auto"][data-sid="start"]').focus(); ${click('.ksug [data-sa="auto"][data-sid="start"]')}`);
        seen.after = await on();
        seen.focus = await win.js(`const e = document.activeElement; return [e.dataset.sa, e.dataset.sid].join(' ');`);
        await win.js(`document.activeElement.blur(); document.querySelector('.ksug').scrollIntoView({ block: 'center' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.holds(`(() => {
          const say = s => String(s).replace(/[\u2060-\u2064]/g, ''), rows = [...document.querySelectorAll('.ksug-row')], plan = ksugPlan();
          return rows.length === 3 && document.querySelectorAll('.ksug [data-sa="auto"]').length === 2 && !rows[1].querySelector('[data-sa="auto"]')
            && plan[0].auto && !plan[2].auto && say(rows[0].textContent).includes(say(t('keys.sug.to.bothAuto', { l: 'A' })))
            && say(rows[2].textContent).includes(say(t('keys.sug.to.both', { l: 'C' })));
        })()`, "the Auto loop switch is not on the two memory loops, or the first one is not on"),
        async (win) => {
          const { before, after, focus } = SUGGEST_SEEN.get(win);
          if (before !== "start:false end:true") return `the switches began as "${before}"`;
          if (after !== "start:true end:false") return `after pressing the first one they are "${after}"`;
          return focus === "auto start" || `the focus is on "${focus}", not on the pressed switch`;
        }) },
    { ...base, id: "KEY-10b", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // no grid in the file: the card says so
      routes: L.routes({ extra: { "POST /api/track/suggest": () => ({ status: 500, json: { error: "suggest_no_grid" } }) } }),
      enter: opens({ tab: "cue", part: "cue", file: "same" }, suggest),
      assert: both(onPage("keys"), onCue, L.hasKey(".ksug .ksug-state", "err.suggest_no_grid"), L.holds("!document.querySelector('.ksug-row')")) },
    { ...base, id: "KEY-10c", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // Add all: pads A to C and one memory loop more (pad D is rekordbox's), the track's own auto loop stays the only one.
      // Then a cue's loop waits ahead of the play head: a pad and + Memory cue still set a point there, a beat jump leaves
      // the loop alone
      routes: L.routes({ track: { free: 3 }, extra: L.WRITES }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        await suggest(win);
        const seen = {};
        SUGGEST_SEEN.set(win, seen);
        // the keyboard's focus: after Skip on the same button of the row now there, after a search on Suggest cues
        // again, but not when it moved on while the search ran
        const press = (sel) => `document.querySelector(${JSON.stringify(sel)}).focus(); ${click(sel)}`;
        const focused = `const e = document.activeElement; return e.id || [e.dataset.sa, e.dataset.sid].join(' ');`;
        const searched = () => L.until(win, "SUG.cur && !SUG.cur.busy");
        const focus = seen.focus = {};
        await win.js(press('.ksug [data-sa="skip"][data-sid="intro"]'));
        focus.skip = await win.js(focused);
        await win.js(press("#kc-suggest"));
        await searched();
        focus.search = await win.js(focused);
        await win.js(`document.querySelector('#kc-suggest').focus(); document.querySelector('#kc-suggest').click(); document.querySelector('#kc-q').focus(); return true;`);
        await searched();
        focus.moved = await win.js(focused);
        // Listen on a file the player no longer holds: it is loaded again and, once its length is read, the play head
        // goes to the suggestion; then the play head and the loop go back where they were
        const was = await win.js(`window.__loop = KP.loop; const at = PLAYER.audio.currentTime; stopPlayer(); return at;`);
        await win.js(click('.ksug [data-sa="listen"][data-sid="out"]'));
        await win.waitFor("PLAYER.audio.readyState >= 1 && !PLAYER.audio.seeking && PLAYER.audio.currentTime > 0", 10000).catch(() => {});
        seen.listen = await win.js(`return { at: PLAYER.audio.currentTime * 1000, loop: KP.loop && KP.loop.from * 1000,
          want: SUG.cur.list.find(x => x.id === 'out').ms, rows: document.querySelectorAll('.ksug-row').length };`);
        await win.js(`KP.loop = window.__loop; plSeekTo(${was}); kpDeck(); return true;`);
        await win.waitFor("!PLAYER.audio.seeking", 10000).catch(() => {});
        const read = `return { pads: KC.cues.filter(c => c.kind === 'hot').map(c => c.slot).sort(), loops: KC.cues.filter(c => c.kind === 'memory' && c.out).length,
          auto: KC.cues.filter(c => c.active).map(c => c.ms) };`;
        seen.before = await win.js(read);
        // Add on the first row, then Add all (which leaves no row: the focus goes to the card's close button)
        await win.js(press('.ksug [data-sa="add"][data-sid="intro"]'));
        focus.add = await win.js(focused);
        await win.js(press('.ksug [data-sa="all"]'));
        focus.all = await win.js(focused);
        await win.js(`document.activeElement.blur(); return true;`);
        seen.after = await win.js(read);
        await win.tick(500);   // the draft goes 400 ms after the edit
        // three beats on, past the memory cue that stands at the play head
        await win.js(`plSeekTo(PLAYER.audio.currentTime + ${3 * D.BEAT_MS / 1000}); return true;`);
        await win.waitFor("!PLAYER.audio.seeking", 10000).catch(() => {});
        seen.waiting = await win.js(`const from = PLAYER.audio.currentTime + 30; KP.loop = { from, len: ${16 * D.BEAT_MS / 1000}, beats: -1 };
          const here = Math.round(kcQ(kcNow())); kcHot(7); kcMemory();
          const pad = KC.cues.find(c => c.kind === 'hot' && c.slot === 7), mem = KC.cues.find(c => c.kind === 'memory' && c.ms === here);
          kcJump(1);
          return { here, pad: pad && [pad.ms, pad.out], mem: mem && [mem.ms, mem.out], moved: KP.loop.from - from };`);
        await win.tick(500);
        await win.js(`document.querySelector('.ksug').scrollIntoView({ block: 'center' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.hasKey(".ksug .ksug-state", "keys.sug.have"), async (win) => {
        const { before, after, waiting: w, listen: l, focus } = SUGGEST_SEEN.get(win);
        const want = { skip: "skip in", search: "kc-suggest", moved: "kc-q", add: "add in", all: "close " };
        const off = Object.keys(want).filter((k) => focus[k] !== want[k]);
        if (off.length) return `the focus: ${off.map((k) => `after ${k} on "${focus[k]}", not "${want[k]}"`).join(", ")}`;
        if (!(Math.abs(l.at - l.want) < 50 && Math.abs(l.loop - l.want) < 50 && l.rows === 3)) return `Listen on an unloaded file: ${JSON.stringify(l)}`;
        if (after.pads.join() !== "0,1,2,3" || before.pads.join() !== "3" || after.loops !== before.loops + 1) return `Add all: pads ${after.pads.join()}, ${after.loops} memory loops (before ${before.loops})`;
        if (after.auto.length !== 1 || after.auto[0] !== before.auto[0]) return `auto loops at ${after.auto.join()}, not the track's own at ${before.auto.join()}`;
        return (!!w.pad && w.pad[0] === w.here && w.pad[1] == null && !!w.mem && w.mem[1] == null && w.moved === 0)
          || `with a loop waiting ahead, at ${w.here}: pad ${JSON.stringify(w.pad)}, memory cue ${JSON.stringify(w.mem)}, the loop moved by ${w.moved} s`;
      }) },
    // ---- suggestions over set cues, phrase corrections, the loop player (KEY-11) ----
    { ...base, id: "KEY-11a", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // the intro loop lies over rekordbox's memory loop and the second cue on hot cue C; the intro loop was moved on,
      // so it is the one that stands out. Pads A and B are free (the intro loop and the second cue go there), C and D are
      // rekordbox's: the end loop can only add its memory loop
      routes: L.routes({ track: { free: 2 }, extra: { "POST /api/track/suggest": (req) => ({ json: overlapping(req.body && req.body.path) }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same", at: 0.45, zoom: 48 });
        await suggest(win);
        await win.js(click('.ksug [data-sa="later"][data-sid="intro"]'));
        // a short window scrolls the deck away with the page: back to the top, where both waveforms are
        await win.js(`if (innerHeight < 700) document.getElementById('page-body').scrollTop = 0; return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, L.holds(`document.querySelectorAll('.ksug-row').length === 3 && SUG.cur.sel === 'intro'
          && ksugPlan().map(r => [r.s.id, r.slot, r.taken]).join() === 'intro,0,false,in,1,false,out,,true'`)) },
    { ...base, id: "KEY-11b", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      // two corrections offered: one taken (an edit, nothing sent), the other one left. Turning that one down leaves the
      // edit as it is; it is put back for the picture
      routes: L.routes({ extra: { "POST /api/track/suggest": (req) => ({ json: corrected(req.body && req.body.path) }) } }),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "phr", file: "same", at: 0.32 });
        await L.until(win, "document.querySelectorAll('.kph-fix').length === 2");
        const read = `return { rows: document.querySelectorAll('.kph-fix').length, dirty: !!kphDirty(), edit: JSON.stringify(KPH.edit) };`;
        const seen = {};
        PHRASE_SEEN.set(win, seen);
        await win.js(click('.kph-fix [data-fx="Yes"][data-from="2"]'));
        seen.taken = await win.js(read);
        await win.js(click('.kph-fix [data-fx="No"][data-from="4"]'));
        seen.turned = await win.js(read);
        await win.js(`KPH_NO.clear(); kcRender(); document.querySelector('.kph-fixes').scrollIntoView({ block: 'center' }); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.holds("kpTabNow() === 'cue' && kcPart() === 'phr' && document.querySelectorAll('.kph-fix').length === 1"),
        L.hasKey(".kph-fixes", "keys.phr.fixTitle"), async (win) => {
          const { taken, turned } = PHRASE_SEEN.get(win);
          if (taken.rows !== 1 || !taken.dirty) return `after taking one: ${taken.rows} rows, dirty ${taken.dirty}`;
          if (turned.rows !== 0 || turned.edit !== taken.edit) return `after turning the other down: ${turned.rows} rows, the edit ${turned.edit === taken.edit ? "kept" : "changed"}`;
          const sent = win.requests().filter((r) => r.path === "/api/track/phrases").length;
          return sent === 0 || `${sent} requests to /api/track/phrases, not 0`;
        }) },
    { ...base, id: "KEY-11c", kind: "page", layers: ["core"], covers: ["page:keys"],
      // the loop player, rendered offline: every sample is where the play head says, across every seam and the change of
      // the loop's length
      routes: L.routes(),
      async enter(win) {
        await L.open(win, { tab: "cue", part: "cue", file: "same" });
        LOOP_SEEN.set(win, await win.js(LOOP_RENDER));
        await L.freeze(win);
      },
      assert: both(onPage("keys"), onCue, async (win) => {
        const r = LOOP_SEEN.get(win);
        return (r.samples === 30 * 44100 && r.worst < 2e-6) || `the rendered loop is off by ${r.worst} at ${r.at} s`;
      }) },

    // ---- the rekordbox playlists as the list's source (KEY-12) ----
    // the source's menu on a computer with rekordbox: the whole collection, then the group "rekordbox playlists" (folders as a path, with the count; no intelligent playlist)
    { ...base, id: "KEY-12a", kind: "popover", layers: ["core", "min", "focus"], covers: ["kSrcOpen"],
      routes: L.routes({ rblib: D.rbLib() }), enter: opens({ file: "same" }, (win) => RB.menu(win)),
      assert: both(popover("ka-showpop"), L.holds("document.querySelectorAll('.ka-showpop .co-opt').length === 5 && document.querySelectorAll('.ka-showpop .krb-pl').length === 3 && document.querySelectorAll('.ka-showpop .krb-none').length === 1"),
        L.holds("document.querySelector('.ka-showpop .co-grp span').textContent === t('krb.group') && document.querySelector('.ka-showpop .co-grp .n').textContent === '3'"),
        L.holds("[...document.querySelectorAll('.ka-showpop .krb-pl')].map(b => b.querySelector('.nm').textContent + '|' + b.querySelector('.n').textContent).join(';') === 'Sets / Warm up|8;Sets / Peak time|7;Favourites|6'")) },
    // "In no playlist" is the group's first entry: it shows the tracks of rekordbox's collection that are in no playlist, in the same list
    { ...base, id: "KEY-12g", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await L.open(win, { file: false });
        await RB.choose(win, "*none");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.holds("kPl() === '*none' && localStorage.getItem('djhq.keys.rbpl') === '*none' && document.getElementById('ka-src').textContent.includes(t('krb.orphans')) && document.getElementById('ka-src').classList.contains('on')"),
        L.holds("document.querySelectorAll('#kp-list .kp-row').length === 6 && document.querySelectorAll('#kp-list .kp-row.off').length === 2 && document.querySelectorAll('#kp-list button.kp-row').length === 4"),
        L.holds("[...document.querySelectorAll('#kp-list .kp-why')].map(e => e.textContent).join('|') === t('krb.notIn') + '|' + t('krb.gone')")) },
    // a playlist chosen: the same list shows its tracks in its order; the ones the collection has are rows, the others dimmed with the reason; the deck counts only the files
    { ...base, id: "KEY-12b", kind: "page", layers: ["core", "min", "large", "palettes"], covers: ["page:keys"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await L.open(win, { file: false });
        await RB.choose(win, "p-warm");
        await win.js(click("#kp-list button.kp-row:nth-of-type(2)"));
        await RB.loaded(win);
      },
      assert: both(onPage("keys"), L.holds("kPl() === 'p-warm' && document.getElementById('ka-src').textContent.includes('Sets / Warm up') && document.getElementById('ka-src').classList.contains('on')"),
        L.holds("document.querySelectorAll('#kp-list .kp-row').length === 8 && document.querySelectorAll('#kp-list .kp-row.off').length === 2 && document.querySelectorAll('#kp-list button.kp-row').length === 6"),
        L.holds("document.querySelectorAll('#kp-list .kp-row.on').length === 1 && document.querySelector('#kp-list .kp-row.on').dataset.path === KSEL"),
        L.holds("[...document.querySelectorAll('#kp-list .kp-why')].map(e => e.textContent).join('|') === t('krb.notIn') + '|' + t('krb.gone')"),
        async (win) => { const r = await win.js(`return { pos: document.querySelector('.kp-pos').textContent.trim(), n: KP.order.length, on: KSEL && KP.order.indexOf(KSEL) }`);
          return (r.pos === "2 / 6" && r.n === 6) || `the deck says ${JSON.stringify(r)}, not 2 / 6 of 6 files`; }) },
    // nothing chosen yet is the whole collection; the choice is kept: the page comes back on the playlist
    { ...base, id: "KEY-12c", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await win.js(`localStorage.setItem('djhq.keys.rbpl', 'p-peak'); KRB_SRC = 'p-peak'; return true;`);
        await L.open(win, { file: false });
        await L.until(win, "!!KRB.list && !!KRB.list.rows && !!document.querySelector('#kp-list .kp-row')");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.holds("kPl() === 'p-peak' && document.getElementById('ka-src').textContent.includes('Sets / Peak time') && document.querySelectorAll('#kp-list .kp-row').length === 7")) },
    // a remembered playlist that rekordbox does not have any more: back to the whole collection, and forgotten
    { ...base, id: "KEY-12d", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await win.js(`localStorage.setItem('djhq.keys.rbpl', 'p-gone'); KRB_SRC = 'p-gone'; return true;`);
        await L.open(win, { file: false });
        await L.until(win, "kPl() === '' && !!KRB.tree");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.holds("localStorage.getItem('djhq.keys.rbpl') === null && document.querySelectorAll('#kp-list .kp-row').length > 0 && document.getElementById('ka-src').textContent.includes(t('keys.list.whole'))")) },
    // a rekordbox playlist with the filter Only without cues: its tracks in its order, the files with no hot cue and no memory cue only (the tracks that are not files of the collection are left out)
    { ...base, id: "KEY-12h", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await L.open(win, { file: false });
        await RB.choose(win, "p-warm");
        await win.js(`K_SHOW.set(['nocue']); render(); return true;`);
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.holds("K_SHOW.has('nocue') && kPl() === 'p-warm' && !!document.querySelector('.list-n') && document.getElementById('show-keys').classList.contains('on')"),
        L.holds("(() => { const rows = [...document.querySelectorAll('#kp-list .kp-row')]; return rows.length > 0 && rows.every(r => !r.classList.contains('off')) && rows.length === KP.order.length && KP.order.every(p => !(KEYS.files.find(f => f.path === p).rb || {}).cues); })()")) },
    // the Show menu over that playlist: the filter is checked, the counts are the playlist's
    { ...base, id: "KEY-12i", kind: "popover", layers: ["core", "min", "focus"], covers: ["kitShowOpen"],
      routes: L.routes({ rblib: D.rbLib() }),
      async enter(win) {
        await L.open(win, { file: "same" });
        await RB.choose(win, "p-warm");
        await win.js(`K_SHOW.set(['nocue']); render(); return true;`);
        await win.click("#show-keys");
        await L.freeze(win);
      },
      assert: both(popover("show-pop"), L.holds("!!document.querySelector('.show-pop .show-it.checked[data-show=\\'nocue\\']') && document.querySelectorAll('.show-pop .show-it.checked').length === 1")) },
    // the library can't be read now: the menu's group is one entry that says so and tries again
    { ...base, id: "KEY-12e", kind: "popover", layers: ["core", "min"], covers: ["kSrcOpen"],
      routes: L.routes({ rblib: D.rbFail("rb_db_unreadable", "the rekordbox database could not be read") }), enter: opens({ file: "same" }, (win) => RB.menu(win)),
      assert: both(popover("ka-showpop"), L.holds("document.querySelectorAll('.ka-showpop .co-opt').length === 2 && document.querySelectorAll('.ka-showpop .co-err[data-retry]').length === 1"),
        L.hasKey(".ka-showpop .co-err .co-retry", "common.tryAgain"), L.hasKey(".ka-showpop .co-err .nm", "krb.failed")) },
    // the playlist chosen but its tracks can't be read: the list says so and offers Try again
    { ...base, id: "KEY-12f", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ rblib: (req) => req.body && req.body.op === "tree" ? D.rbLib()(req) : D.rbFail("rb_db_unreadable", "the rekordbox database could not be read")() }),
      async enter(win) {
        await L.open(win, { file: false });
        await win.js(`kSetSource('p-warm'); return true;`);
        await L.until(win, "!KRB.busy && !!KRB.tree");
        await win.js(`render(); return true;`);
        await L.until(win, "!!KRB.list && !!KRB.list.error && !!document.querySelector('#kp-list .kp-state-err')");
        await L.freeze(win);
      },
      assert: both(onPage("keys"), L.hasKey("#kp-list .kp-state-err", "err.rb_db_unreadable"), L.hasKey("#kp-list .kp-state-err .btn", "common.tryAgain"), L.holds("document.querySelectorAll('#kp-list .kp-row').length === 0")) },

    // ---- what is not saved, over the list (KEY-13) ----
    ...[
      // three tracks not saved and one whose cues changed in rekordbox too: the strip offers Save all, the rows say which
      ["a", { 0: { cues: "unsaved" }, 1: { cues: "unsaved" }, 3: { cues: "ask" }, 4: { cues: "unsaved" } }, false, "keys.strip.cues", "keys.strip.saveAll", ["cues", "cues", "ask", "cues"]],
      // all of them wait for rekordbox to close
      ["b", { 0: { cues: "unsaved", wait: { cues: true } }, 2: { phr: "unsaved", wait: { phr: true } } }, false, "keys.strip.wait", "keys.strip.cancel", ["wait", "wait"]],
      // the rekordbox connection is off: kept, with the way back on
      ["c", { 0: { cues: "unsaved" }, 1: { phr: "unsaved" } }, true, "keys.strip.both", "keys.save.turnOn", ["cues", "phr"]],
    ].map(([k, at, off, head, act, tags]) => {
      const world = drafts(at);
      return { ...base, id: "KEY-13" + k, kind: "page", layers: ["core", "min"], covers: ["page:keys"],
        // the open file says what its row says: in "b" its cues wait too
        routes: L.routes({ keys: world.keys, pending: world.pending, track: { draft: ONE_MORE, ...(at[0].wait ? { wait: at[0].wait } : {}) }, extra: L.WRITES }),
        enter: opens({ tab: "cue", part: "cue", file: "same", off }, looked(tags.length)),
        assert: both(onPage("keys"), strip(head, act, tags)) };
    }),
    // a long list sorted by BPM, the chosen track somewhere in the middle of it
    { ...base, id: "KEY-13d", kind: "page", layers: ["core", "min"], covers: ["page:keys"],
      routes: L.routes({ target: 700 }),
      enter: opens({ file: "same" }, async (win) => { await win.js(`K_SORT.set('bpm', 'asc'); return true;`); await L.until(win, "!!document.querySelector('#kp-list .kp-row.on')"); }),
      assert: both(onPage("keys"), L.holds("document.getElementById('sort-keys').value === 'bpm:asc'"), WINDOWED) },
  ].map(deckVolatile),
  missing: [],
};

/** A state with a file in the deck: the transport's icons (previous, play) beside the play button's
 *  blurred glow differ by a few shades in up to about 60 pixels from one run to the next, also with the
 *  GPU off, the scrollbars hidden and the whole page repainted before the capture. The page and its
 *  content are the same; a comparison lists these frames apart instead of as changed. */
function deckVolatile(s) {
  return s.id.startsWith("KEY-01") ? s : { ...s, volatile: "the deck's transport icons differ by a few shades between runs (the play button's blurred glow)" };
}
