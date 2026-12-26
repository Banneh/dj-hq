/* The Set builder page (group sbl): no set yet; a set with its Bank, slots, alternatives, hints and a saved
 * transition (SBL-01); adding tracks from the collection and a playlist (SBL-02); the transition preview with
 * cues, with suggestions only and without a beat grid, with an alternative picked on a deck, and as a stretch with an
 * overlap and a loop at each marker (SBL-03f, at the default zoom; SBL-03g zoomed out), after a save that failed (SBL-03h); its menus
 * and name dialogs (SBL-04); the export to rekordbox, its report and its errors (SBL-05); the panel under the
 * columns (above them) without a track, with the first slot's pair, on its tab Together and after Listen together (SBL-06), and with both decks nudged (SBL-06f); the Bank and the hints folded to their rails (SBL-01g, SBL-01h); a set plan (SBL-01i, with long data SBL-01j, without phases
 * SBL-01k, with a base level set by hand and a fixed phase SBL-01l; SBL-01b shows the strip without a plan), hints that are all in the set (SBL-01m), the Show menu and the ranking menu of the hints (SBL-04p, SBL-04q), the
 * choice of a slot's own target (SBL-04j), a phase's popover (SBL-04k against the base, SBL-04o fixed) and the plan's templates (SBL-04l to SBL-04n). Every state answers the routes itself with made-up JSON and
 * pictures (fixtures/sbl/data.js) and nothing plays (fixtures/sbl/prelude.js). */
"use strict";
const { closeAll, onPage, both, until, settled } = require("../scenario-lib");
const D = require("../fixtures/sbl/data");

const CORE = ["core", "min"];
const holds = (expr, why) => async (win) => (await win.js(`try { return !!(${expr}); } catch (e) { return false; }`)) || why;
/** assert: a visible element matching `sel` holds the text of a dictionary key (the page's own `t`) */
const says = (sel, key, vars) => async (win) => {
  const r = await win.js(`const want = t(${JSON.stringify(key)}, ${JSON.stringify(vars || {})}); const e = [...document.querySelectorAll(${JSON.stringify(sel)})].filter((x) => x.getClientRects().length);
    return { want, got: e.map((x) => x.textContent).join(' | ') }`);
  return r.got.includes(r.want) || `${sel} does not say "${r.want}" (it holds "${r.got.slice(0, 120)}")`;
};
/** assert: each element matching one of `sels` lies whole inside the window */
const inWindow = (...sels) => async (win) => (await win.js(`return ${JSON.stringify(sels)}.map((s) => { const e = document.querySelector(s); if (!e) return s + ' is not there';
    const r = e.getBoundingClientRect(); return r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1 ? ''
      : s + ' at ' + [r.left, r.top, r.right, r.bottom].map(Math.round) + ' is outside ' + innerWidth + 'x' + innerHeight; }).filter(Boolean).join('; ');`)) || true;
/** assert: the deck toolbar fits its panel (nothing sticks out past it) */
const barFits = holds("(() => { const b = document.querySelector('.sbl-bar'); return !!b && b.scrollWidth <= b.clientWidth + 1; })()", "the deck toolbar is wider than its panel");
const count = (sel, n) => holds(`document.querySelectorAll(${JSON.stringify(sel)}).length === ${n}`, `not ${n} of ${sel}`);

/** the page with its set read and the energy of its tracks in; then `code` */
const opens = (code, ready) => async (win) => {
  // what an earlier frame kept as a preference (a folded column, hidden decks, another set) is not this frame's
  await win.js(`for (const k of ['setBuilderDecks', 'setBuilderBank', 'setBuilderHints', 'setBuilderLeft', 'setBuilderSet', 'setBuilderHintAlgo', 'setBuilderHintKey', 'setBuilderHintKeys', 'setBuilderPlan', 'setBuilderEnergyScale']) delete PREFS[k]; go('setbuilder'); return true;`);
  await until(win, "SB.sets !== null || !!SB.err");
  await until(win, "sbState() !== 'cols' || sbSetPaths(sbSet()).every((p) => !sbFile(p) || p in SB.energy)");
  if (code) await win.js(code + " return true;");
  if (ready) await until(win, ready);
  await win.idle();
};
const slot = (id) => `sbChoose('${id}');`;

const lib = D.typical();
const P = (i) => lib.files[i].path;
const state = (id, kind, layers, extra) => ({ profile: "typical", fresh: true, boot: "default", id, kind, layers, covers: ["page:setbuilder"], leave: closeAll, ...extra });

/** the small set with a set plan; its energies are read on the fixed scale, as the fixture gives them */
const plan = D.planned(lib);
/** the same with a base level set by hand and its last phase fixed */
const based = D.planned(lib, { base: 8, phases: D.CLUB.phases.map((p, i) => i === 5 ? { id: p.id, name: p.name, min: p.min, abs: [5, 7] } : p) });
/** the planned set with slot `id` chosen */
const onPlan = (id, code) => `PREFS.setBuilderEnergyScale = 'fixed'; sbPaint(); ${slot(id)}${code || ""}`;
/** a menu or popover of the plan's strip on the planned set */
const stripMenu = (code, ready) => opens(`${onPlan("l5")} document.querySelector('#sbl-set').scrollIntoView({ block: 'start' }); ${code};`, ready || "!!document.querySelector('.menu')");

/** the preview of the files a and b, both read */
const deck = (a, b) => opens(`${slot("l2")} void sbDeckOpen(${JSON.stringify(a)}, ${JSON.stringify(b)});`,
  "SB.deck && SB.deck.a.mix && SB.deck.a.wave && SB.deck.b.mix && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4");
/** the panel of slot 1 on its tab Together, both waveforms read, brought into the window */
const together = async (win) => {
  await opens("sbDeckShow(true); " + slot("l1"), "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4")(win);
  await win.js(`sbDeckReveal(); return true;`);
  await win.idle();
};
/** Together with both decks nudged by hand: A 3.0 ms earlier, B 12.5 ms later (what a drag of each strip leaves) */
const nudged = async (win) => {
  await together(win);
  await win.js(`sbDeckJogSet(SB.deck, 'a', -3, 0.5); sbDeckJogSet(SB.deck, 'b', 12.5, 0.5); return true;`);
  await until(win, "SB.drafts.size === 0");
  await win.idle();
};
/** Listen together between slots 1 and 2 */
const listening = async (win) => {
  await together(win);
  await win.click('[data-sbk="listen:l1"]');
  await until(win, "SB.deck.playing && !SB.deck.loading");
  await win.js(`sbDeckReveal(); return true;`);
  await win.idle();
};
/** the exit of deck A set where its play head was moved with the arrow, a note typed, another slot chosen and
 *  the pair opened again: the change saved itself */
const drafted = async (win) => {
  await deck(P(0), P(1))(win);
  await win.js(`document.querySelector('#sbl-deck [data-sbk="wave:a"]').focus(); return true;`);
  await win.press("ArrowRight");
  await win.click('#sbl-deck [data-sbk="here:a"]');
  await win.js(`const n = document.getElementById('sbl-note'); n.value = 'Cut the bass, then the highs'; n.dispatchEvent(new Event('input', { bubbles: true }));
    sbChoose('l3'); void sbDeckOpen(${JSON.stringify(P(0))}, ${JSON.stringify(P(1))}, 'l2'); return true;`);
  await until(win, "SB.drafts.size === 0 && SB.deck && SB.deck.a.wave && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4");
  await win.idle();
};
/** a note typed whose save the server refuses */
const refused = async (win) => {
  await deck(P(0), P(1))(win);
  await win.js(`const n = document.getElementById('sbl-note'); n.value = 'Cut the bass, then the highs'; n.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await until(win, "!!document.querySelector('#sbl-dk-state.bad')");
  await win.idle();
};
/** slot 2 chosen, whose main has two alternatives: the alternative is picked on deck A in its head, both waveforms read */
const picked = async (win) => {
  const ready = "SB.deck && SB.deck.a.path === " + JSON.stringify(P(3)) + " && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4";
  await opens("sbDeckShow(true); " + slot("l2"), "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4")(win);
  await win.js(`const s = document.querySelector('#sbl-deck [data-sbk="dk:pick:a"]'); s.value = ${JSON.stringify(P(3))}; s.dispatchEvent(new Event('change', { bubbles: true })); sbDeckReveal(); return true;`);
  await until(win, ready);
  await win.idle();
};
/** the saved pair of slot 1 as a stretch: B comes in 16 bars before A's exit, A loops 4 bars twice at its exit, B 2 bars
 *  three times at its entry, saved; `zoom` the close-ups' set beats */
const stretched = (zoom) => async (win) => {
  await deck(P(0), P(1))(win);
  await win.js(`sbDeckLap(16); sbDeckMarkLoop('a', 4); sbDeckMarkLoopN('a', 2); sbDeckMarkLoop('b', 2); sbDeckMarkLoopN('b', 3); SB.zoom = ${zoom}; sbDeckLook(SB.deck); sbDeckPaint(); sbDeckReveal(); return true;`);
  await until(win, "SB.drafts.size === 0 && SB.deck.lap === 16 && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4");
  await win.idle();
};
/** what every preview state shows: both decks drawn, nothing playing */
const decks = both(onPage("setbuilder"), count("#sbl-deck canvas[data-side]", 4), count('#sbl-deck [data-sbk^="dk:jog:"]:not([aria-disabled])', 2), count("#sbl-deck .sbl-jog canvas[data-jog]", 2), holds("(() => { const r = document.getElementById('sbl-dk-play').getBoundingClientRect(); return Math.abs(r.width - r.height) < 1; })()", "Play is not a circle"), holds("!SB.deck.playing && !SB.deck.started && !SB.snd", "something plays"),
  says("#sbl-deck", "setbuilder.mix.play"), holds("[...document.querySelectorAll('#sbl-deck canvas[data-side]')].filter((c) => c.getClientRects().length).every((c) => c.width > 300 && c.height > 20)", "a waveform is not drawn"));

/** open a menu from its button `sel`, brought into the window first (one column at the smallest size) */
const menu = (sel, code) => opens(`if (sbNarrow()) sbLeftTab('bank'); document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' }); ${code};`, "!!document.querySelector('.menu')");
/** Show of the hints has the phase on, and its button says so (the value starts with a small letter) */
const showPhase = holds("SB_SHOW.has('phase') && document.getElementById('show-setbuilder-hints').textContent.toLowerCase().includes(t('setbuilder.hints.show.phase').toLowerCase())", "Show is not on Energy in the phase");
/** no filter pills, and neither the ranking's value nor Show's is cut */
const hintCtl = holds("!document.querySelector('#sbl-hint-ctl .seg') && [...document.querySelectorAll('#sbl-hint-ctl .trunc, #sbl-hint-ctl .show-tx')].every((e) => e.scrollWidth <= e.clientWidth + 1)", "filter pills, or a cut value");
/** press Export, then the confirm */
const exports_ = async (win) => {
  await opens("void sbExport();", "!!document.querySelector('.dialog')")(win);
  await win.click(".dialog .btn-primary");
  await win.idle();
};
/** POST /api/sets of a state that puts a track into slot `id` of the first set: the answer holds it there and has an Undo */
const puts = (id) => (req) => {
  const { op, path } = req.body;
  if (op !== "put") return { json: { sets: lib.sets, templates: [], ...(op === "list" ? {} : { unchanged: true }) } };
  const to = lib.files.find((f) => f.base === String(path).split(/[\\/]/).pop()).path;
  const sets = lib.sets.map((set, k) => k ? set : { ...set, bank: [...new Set([...set.bank, to])], slots: set.slots.map((s) => s.id === id ? { ...s, main: to, alts: s.main ? [s.main] : [] } : s) });
  return { json: { sets, templates: [], undo_ref: { key: "set:s1", at: 1 } } };
};
const failed = (code, text) => () => ({ status: 500, json: { error: text, code } });
const written = (more) => () => ({ json: { name: "Friday warm up", added: 4, missing: [], repeated: [], empty: 0, undo: ["u1"], ...more } });

module.exports = {
  contract: 1,
  group: { id: "sbl", title: "Set builder" },
  prelude: "fixtures/sbl/prelude.js",
  setupDocument: settled,
  states: [
    state("SBL-01a", "page", CORE, { routes: D.routes({ files: lib.files, sets: [] }), enter: opens(),
      assert: both(onPage("setbuilder"), says(".empty", "setbuilder.none.title"), says(".empty .btn", "setbuilder.set.new")) }),
    // the set: a chosen slot with its hints, alternatives, a saved transition, a track without analysis, a missing file.
    // From 1180 px up the Bank, the set and the hints are three columns; below it the left column holds Hints, Bank and Add tracks as tabs
    state("SBL-01b", "page", [...CORE, "palettes", "focus", "large"], { routes: D.routes(lib), enter: opens(slot("l3"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0"),
      assert: both(onPage("setbuilder"), barFits, count("#sbl-set .sbl-slot", 5), says("#sbl-set", "setbuilder.slots.alts"), says("#sbl-plan", "setbuilder.plan.none"),
        holds("document.querySelector('.sbl-between button[title^=\"Cut the bass at the break\"]')", "the saved transition is not marked"),
        holds("[...document.querySelectorAll('#sbl-set .sbl-row.alt .sbl-title .trunc')].every((e) => e.scrollWidth <= e.clientWidth || e.clientWidth >= 120)", "an alternative's title is cut under 120 px"),
        holds("(() => { const set = sbSet(), i = set.slots.findIndex((s) => s.id === SB.slot), near = [sbNeighbour(set, i, -1), sbNeighbour(set, i, 1)].map((p) => 'hint:' + p + ':main'); return ![...document.querySelectorAll('#sbl-hints [data-sbk]')].some((b) => near.includes(b.dataset.sbk)); })()", "a neighbour is among the hints"),
        holds("document.querySelectorAll('#sbl-hints .sbl-row .co-art').length > 0", "no cover among the hints"),
        holds("innerWidth >= 1180 ? document.querySelectorAll('.sbl-cols > section').length === 3 : document.querySelectorAll('.sbl-cols > section').length === 2 && document.querySelectorAll('#sbl-left [role=tab]').length === 3", "not the columns of this width"),
        async (win) => (await win.js("return innerWidth >= 1180"))
          ? both(count("#sbl-bank .sbl-row", 11), says("#sbl-bank", "setbuilder.track.noAn"), says("#sbl-bank", "setbuilder.track.gone"), says("#sbl-hints", "setbuilder.hints.forSlot", { n: 3 }),
            holds("document.querySelectorAll('#sbl-bank .sbl-play .co-art img').length > 0 && !!document.querySelector('#sbl-bank .sbl-play .co-art.none')", "no cover, or no file without one, in the Bank"),
            inWindow("#sbl-bank", "#sbl-set", "#sbl-hints"))(win)
          : both(says("#sbl-left [role=tab]", "setbuilder.hints.tab", { n: 3 }), count("#sbl-bank", 0), inWindow("#sbl-left", "#sbl-set"))(win)) }),
    // a set plan: the strip with its base level (guessed), phases, energy bands and tracks over the slot list (one track
    // far from its band, two phases run past), the phase headers in the list, the tag of a slot's own target, and for
    // the empty slot what the plan asks for and the energy filter In the phase
    state("SBL-01i", "page", [...CORE, "focus"], { routes: D.routes(plan), enter: opens(onPlan("l9", "sbAlgoSet('arc');"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0 || !!document.querySelector('#sbl-hints .sbl-line')"),
      assert: both(onPage("setbuilder"), count("#sbl-plan .sbl-ph", 6), count("#sbl-plan .sbl-pl-tr", 8), count("#sbl-plan .sbl-pl-tr.far", 1), count("#sbl-set .sbl-aim", 1),
        holds("document.querySelectorAll('#sbl-plan .sbl-ph.late').length > 0", "no phase runs over"), holds("document.querySelectorAll('#sbl-set .sbl-phase').length >= 4", "not the phase headers"),
        says("#sbl-plan", "setbuilder.plan.len"), says("#sbl-plan", "setbuilder.plan.baseGuessed"), says(".sbl-algo", "setbuilder.explain.linePlan", { aim: "E6", name: "Wyhamowanie" }),
        count("#sbl-plan .sbl-pl-band", 6), showPhase, hintCtl,
        holds("[...document.querySelectorAll('#sbl-plan .sbl-pl-band')].every((b) => b.getBoundingClientRect().height >= 2 && b.getBoundingClientRect().width > 4)", "a band is not drawn"),
        holds("document.getElementById('sbl-slots').clientHeight >= 200", "the plan leaves the slot list no room"),
        holds("document.querySelector('[data-sbk=\"plan:remove\"]').offsetTop === document.querySelector('[data-sbk=\"plan:tpl\"]').offsetTop", "the strip's buttons wrap")) }),
    state("SBL-01j", "page", ["stress", "min"], { profile: "stress", routes: D.routes(D.bigPlanned()), enter: opens(slot("l2"), "!!document.querySelector('#sbl-plan .sbl-ph')"),
      assert: both(onPage("setbuilder"), count("#sbl-plan .sbl-ph", 20), count("#sbl-set .sbl-slot", 60)) }),
    // a base level set by hand (with the way back to the guess), a fixed phase, and a slot whose hints are those in its band
    state("SBL-01l", "page", CORE, { routes: D.routes(based), enter: opens(onPlan("l8"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0"),
      assert: both(onPage("setbuilder"), says("#sbl-plan", "setbuilder.plan.base"), says("#sbl-plan", "setbuilder.plan.baseBack"), count("#sbl-plan .sbl-pl-guessed", 0),
        showPhase, holds("sbHintList().ranked.every((x) => x.track.energy >= sbTargetOf(sbSet(), 7).lo && x.track.energy <= sbTargetOf(sbSet(), 7).hi)", "the hints are not those in the band"),
        holds("document.querySelector('[data-sbk=\"plan:remove\"]').offsetTop === document.querySelector('[data-sbk=\"plan:tpl\"]').offsetTop", "the strip's buttons wrap"),
        hintCtl) }),
    // every hint of the slot is in the set already: the group is open, under the line that says so and Add tracks
    state("SBL-01m", "page", CORE, { routes: D.routes({ ...lib, sets: lib.sets.map((set, k) => k ? set : { ...set, bank: [0, 1, 2, 3, 4, 6].map(P) }) }), enter: opens(slot("l4"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0"),
      assert: both(onPage("setbuilder"), says("#sbl-hint-list", "setbuilder.hints.allUsed"), says("#sbl-hint-list .sbl-addmore", "setbuilder.hints.addMore"),
        holds("document.querySelector('[data-sbk=\"hints:used\"]').getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#sbl-hints .sbl-row').length === 4", "the group is not open"), hintCtl) }),
    // a new plan: no phases yet
    state("SBL-01k", "page", CORE, { routes: D.routes({ ...lib, sets: lib.sets.map((set, k) => k ? set : { ...set, plan: { len: 60, phases: [] } }) }), enter: opens(slot("l3")),
      assert: both(onPage("setbuilder"), count("#sbl-plan .sbl-ph", 0), says("#sbl-plan", "setbuilder.plan.noPhases")) }),
    // the Bank folded to its rail (below 1180 px: the tabbed left column), and then the hints too; the set takes the room
    state("SBL-01g", "page", [...CORE, "zoom"], { routes: D.routes(lib), enter: opens("sbFold(innerWidth >= 1180 ? 'bank' : 'left');", "!!document.querySelector('.sbl-folded')"),
      assert: both(onPage("setbuilder"), count(".sbl-folded", 1), count(".sbl-folded .sbl-rail-name", 1), count("#sbl-set .sbl-slot", 5), inWindow("#sbl-set"),
        holds("document.querySelector('.sbl-folded').getBoundingClientRect().width === 40", "the rail is not 40 px wide"),
        holds("(() => { const b = document.querySelector('.sbl-folded [data-sbk^=\"fold:\"]'); return !!b && b.getAttribute('aria-expanded') === 'false'; })()", "the rail's button does not say the column is folded"),
        holds("PREFS.setBuilderBank === 'hidden' || PREFS.setBuilderLeft === 'hidden'", "the fold is not kept")) }),
    state("SBL-01h", "page", [...CORE, "zoom"], { routes: D.routes(lib), enter: opens("if (innerWidth >= 1180) { sbFold('bank'); sbFold('hints'); } else sbFold('left');", "!!document.querySelector('.sbl-folded')"),
      assert: both(onPage("setbuilder"), count("#sbl-set .sbl-slot", 5), inWindow("#sbl-set"),
        holds("document.querySelectorAll('.sbl-folded').length === (innerWidth >= 1180 ? 2 : 1)", "not the columns that fold at this width"),
        holds("[...document.querySelectorAll('.sbl-folded')].every((c) => c.getBoundingClientRect().width === 40)", "a rail is not 40 px wide"),
        holds("document.getElementById('sbl-set').getBoundingClientRect().width > 400", "the set did not take the room")) }),
    state("SBL-01c", "page", ["stress"], { profile: "stress", routes: D.routes(D.big()), enter: opens(slot("l2"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0"),
      assert: both(onPage("setbuilder"), count("#sbl-set .sbl-slot", 60), count("#sbl-bank .sbl-row", 300), holds("!!document.querySelector('#sbl-bank [data-sbk=\"more:bank\"]') && !!document.querySelector('#sbl-bank [data-sbk=\"moreall:bank\"]')", "no Show more under the Bank"), holds("document.querySelectorAll('#sbl-bank .sbl-play .co-art img').length > 0", "no cover in the Bank")) }),
    // a track of the Bank is in the bottom player: its row shows the waveform
    state("SBL-01d", "page", CORE, { covers: ["page:setbuilder", "playFile"], routes: D.routes(lib),
      enter: async (win) => {
        await opens(`playFile(${JSON.stringify(P(1))}, 'Night Drive', 'Mara Vale'); sbLeftTab('bank');`, "[...document.querySelectorAll('#sbl-root canvas[data-wave]')].some((c) => c.width > 100)")(win);
        await win.js(`PLAYER.audio.currentTime = 92; SB.drawn = -1; sbDraw(); return true;`);
        await win.idle();
      },
      assert: both(onPage("setbuilder"), holds("document.querySelectorAll('#sbl-bank canvas[data-wave]').length === 1", "no waveform in the Bank"), holds("!document.getElementById('player').hidden", "no player bar")) }),
    state("SBL-01e", "page", CORE, { routes: { ...D.routes(lib), "POST /api/sets": failed("internal", "the sets could not be read") }, enter: opens(),
      assert: both(onPage("setbuilder"), says(".empty .btn", "common.tryAgain")) }),

    // ---- adding tracks ----
    state("SBL-02a", "page", CORE, { routes: D.routes(lib), enter: opens("sbTab('add');", "document.querySelectorAll('#sbl-add-list .sbl-row').length === 24"),
      assert: both(onPage("setbuilder"), says("#sbl-add-list", "setbuilder.add.inBank"), says("#sbl-add-list", "setbuilder.add.shown", { n: 14 })) }),
    state("SBL-02b", "page", CORE, {
      routes: { ...D.routes(lib), "POST /api/rblib": (req) => req.body.op === "tree"
        ? { json: { nodes: [{ id: "f1", parent: "root", seq: 1, name: "Sets", kind: "folder" }, { id: "p1", parent: "f1", seq: 1, name: "Warm up", kind: "playlist" }] } }
        : { json: { id: "p1", rows: [8, 9, 10, 11, 12].map((i) => ({ file: { path: P(i) } })).concat([{ file: null }, { file: null }]) } } },
      enter: opens("sbTab('add'); sbSource('rb:p1');", "SB.src && SB.src.key === 'rb:p1' && SB.rbTree && document.querySelectorAll('#sbl-add-list .sbl-row').length === 5"),
      assert: both(onPage("setbuilder"), holds("document.querySelector('#sbl-src').value === 'rb:p1'", "the playlist is not chosen"), says("#sbl-src", "setbuilder.add.all"),
        holds("document.querySelector('#sbl-add-list').textContent.includes(tn('setbuilder.add.away', 2))", "the tracks that are not in the collection are not counted")) }),

    // rekordbox's playlists can't be read: the source list says so where they would be
    state("SBL-02c", "page", CORE, { routes: { ...D.routes(lib), "POST /api/rblib": failed("rb_db_unreadable", "the rekordbox database could not be read") },
      enter: opens("sbTab('add');", "!!SB.rbErr && !SB.rbBusy && !!document.querySelector('#sbl-src option:disabled')"),
      assert: both(onPage("setbuilder"), holds("document.querySelector('#sbl-src option:disabled').textContent.includes(t('setbuilder.add.rbFailed'))", "the failed read is not named")) }),

    // ---- the transition preview ----
    state("SBL-03a", "page", [...CORE, "palettes", "focus"], { routes: D.routes(lib), enter: deck(P(0), P(1)),
      assert: both(decks, barFits, inWindow("#sbl-note", "#sbl-dk-undo", "#sbl-dk-clear"), says("#sbl-dk-state", "setbuilder.mix.stAuto"), holds("document.getElementById('sbl-note').value === 'Cut the bass at the break'", "the saved note is not there"), says(".sbl-marks", "setbuilder.mix.mem"), says(".sbl-marks", "setbuilder.mix.outro")) }),
    // no cues: the suggested places, on a grid DJ HQ guessed
    state("SBL-03b", "page", CORE, { routes: D.routes(lib, { mixes: { [P(1)]: { points: true, src: "auto" }, [P(2)]: { points: true, src: "auto" } } }), enter: deck(P(1), P(2)),
      assert: both(decks, inWindow("#sbl-note", "#sbl-dk-undo", "#sbl-dk-clear"), says(".sbl-marks", "setbuilder.mix.noCues"), says(".sbl-marks", "setbuilder.mix.drop"), says("#sbl-deck", "setbuilder.deck.guessTag"), holds("document.querySelector('#sbl-deck .sbl-dkline .tag-warn').title === t('setbuilder.mix.guess')", "the full sentence is not the tag's tooltip")) }),
    // no beat grid, no cues, no suggestions
    state("SBL-03c", "page", CORE, { routes: D.routes(lib, { mixes: { [P(1)]: { src: null }, [P(2)]: { src: null } } }), enter: deck(P(1), P(2)),
      assert: both(decks, inWindow("#sbl-note", "#sbl-dk-undo", "#sbl-dk-clear"), says("#sbl-deck", "setbuilder.deck.noGridShort"), count("#sbl-deck .sbl-mark", 0)) }),
    // changed, left and opened again: the change saved itself
    state("SBL-03d", "page", CORE, { routes: D.routes(lib), enter: drafted,
      assert: both(onPage("setbuilder"), inWindow("#sbl-note", "#sbl-dk-undo", "#sbl-dk-clear"), says("#sbl-dk-state", "setbuilder.mix.stAuto"),
        holds("document.getElementById('sbl-note').value === 'Cut the bass, then the highs' && SB.deck.out !== 222608", "the change is not there"),
        holds("(() => { const tr = sbPair(sbSet(), SB.deck.a.path, SB.deck.b.path); return SB.drafts.size === 0 && !!tr && tr.out_ms === Math.round(SB.deck.out) && tr.note === 'Cut the bass, then the highs'; })()", "the change did not save itself")) }),
    // a save the server refuses: Not saved with Try again, the values stay
    state("SBL-03h", "page", CORE, { routes: { ...D.routes(lib), "POST /api/sets": (req) => req.body.op === "trans_set" ? failed("internal", "the disk is full")() : { json: { sets: lib.sets, templates: [], ...(req.body.op === "list" ? {} : { unchanged: true }) } } }, enter: refused,
      assert: both(onPage("setbuilder"), inWindow("#sbl-note", "#sbl-dk-retry", "#sbl-dk-undo", "#sbl-dk-clear"), says("#sbl-dk-state", "setbuilder.mix.stFailed"), says("#sbl-dk-retry", "common.tryAgain"),
        holds("document.getElementById('sbl-note').value === 'Cut the bass, then the highs' && SB.drafts.size === 1", "the values are not kept")) }),

    // a transition as a stretch: the overlap's buttons (16 on), the B comes in marker and the band, a loop at each marker
    // with its count, Use as loop next to a rekordbox loop cue; at the default zoom and zoomed out to show it whole
    ...[["SBL-03f", 64], ["SBL-03g", 128]].map(([id, zoom]) => state(id, "page", CORE, { routes: D.routes(lib), enter: stretched(zoom),
      assert: both(decks, barFits, inWindow("#sbl-note", "#sbl-dk-undo", "#sbl-dk-clear"), says("#sbl-dk-state", "setbuilder.mix.stAuto"), count('#sbl-deck [data-sbk^="dk:lap:"]', 6),
        holds("document.querySelector('#sbl-deck [data-sbk=\"dk:lap:16\"]').getAttribute('aria-pressed') === 'true' && document.getElementById('sbl-lap').textContent === tn('setbuilder.lap.now', 16)", "the overlap of 16 bars is not shown"),
        holds("document.querySelector('[data-sbk=\"mloop:a\"]').value === '4' && document.querySelector('[data-sbk=\"mloopn:a\"]').value === '2' && document.querySelector('[data-sbk=\"mloop:b\"]').value === '2' && document.querySelector('[data-sbk=\"mloopn:b\"]').value === '3'", "the loops at the markers are not shown"),
        count('#sbl-deck [data-sbk^="cueloop:"]', 2), inWindow('#sbl-deck [data-sbk="mloopn:a"]', '#sbl-deck [data-sbk="mloopn:b"]')) })),
    // a deck whose slot has alternatives: the picker in its head, and Make main once an alternative is on the deck
    state("SBL-03e", "page", CORE, { routes: D.routes(lib), enter: picked,
      assert: both(decks, count('#sbl-deck [data-sbk^="dk:pick:"]', 1), count('#sbl-deck [data-sbk^="dk:main:"]', 1), says('#sbl-deck [data-sbk="dk:main:a"]', "setbuilder.deck.makeMain"),
        holds("document.querySelectorAll('#sbl-deck [data-sbk=\"dk:pick:a\"] option').length === 3 && document.querySelector('#sbl-deck [data-sbk=\"dk:pick:a\"]').value === " + JSON.stringify(P(3)), "the picker does not list the main and both alternatives with the alternative chosen"),
        holds("SB.deck.a.path === " + JSON.stringify(P(3)) + " && sbSet().slots.find((s) => s.id === 'l2').main === " + JSON.stringify(P(1)), "the deck does not play the alternative, or the set changed"),
        holds("document.querySelector('.sbl-between button').getAttribute('onclick').includes(" + JSON.stringify(JSON.stringify(P(3))) + ")", "the row between slots 1 and 2 does not follow the pick"),
        inWindow("#sbl-deck [data-sbk=\"dk:pick:a\"]", "#sbl-deck [data-sbk=\"dk:main:a\"]")) }),

    // ---- menus and name dialogs ----
    state("SBL-04a", "menu", CORE, { covers: ["sbBankMenu"], routes: D.routes(lib), enter: menu("#sbl-bank .sbl-row:nth-child(7) .sbl-acts button", `sbBankMenu(document.querySelector('[data-sbk="bank:more:' + CSS.escape(sbSet().bank[7]) + '"]'), sbSet().bank[7])`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.bank.newSlot"), says(".menu", "setbuilder.bank.asAlt", { n: 1 }), says(".menu", "setbuilder.bank.remove"), count(".menu .menu-item", 4)) }),
    state("SBL-04b", "menu", CORE, { covers: ["sbSetMenu"], routes: D.routes(lib), enter: menu("#sbl-more", "sbSetMenu(document.getElementById('sbl-more'))"),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.set.rename"), says(".menu", "setbuilder.set.delete"), says(".menu", "setbuilder.m3u.menu"), says(".menu", "setbuilder.txt.menu")) }),
    // Show of the hints with an energy and a key choice on: the count and Clear over the list
    state("SBL-04p", "menu", CORE, { routes: D.routes(lib), enter: menu("#show-setbuilder-hints", "SB_SHOW.toggle('up'); SB_SHOW.toggle('fit'); document.getElementById('show-setbuilder-hints').click()"),
      assert: both(onPage("setbuilder"), count(".menu .menu-item.show-it", 5), count(".menu .menu-item.show-it.checked", 2), says(".menu", "setbuilder.hints.show.fit"), says("#sbl-hint-list .list-n", "common.show.clear"), inWindow(".menu")) }),
    // the hint rankings, each with what it goes by
    state("SBL-04q", "menu", CORE, { covers: ["sbAlgoMenu"], routes: D.routes(lib), enter: menu('[data-sbk="hints:algo"]', `document.querySelector('[data-sbk="hints:algo"]').click()`),
      assert: both(onPage("setbuilder"), count(".menu .menu-item", 4), says(".menu", "setbuilder.algo.arcSub"), inWindow(".menu")) }),
    state("SBL-04c", "menu", CORE, { covers: ["sbSlotMenu"], routes: D.routes(lib), enter: menu('[data-sbk="slot:l2:more"]', `sbSlotMenu(document.querySelector('[data-sbk="slot:l2:more"]'), 'l2')`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.slots.up"), says(".menu", "setbuilder.plan.aim"), says(".menu", "setbuilder.slots.remove")) }),
    state("SBL-04h", "menu", CORE, { covers: ["sbAltMenu"], routes: D.routes(lib), enter: menu('[data-sbk^="slot:l2:more:"]', `(b => sbAltMenu(b, 'l2', sbSet().slots[1].alts[0]))(document.querySelector('[data-sbk^="slot:l2:more:"]'))`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.slots.makeMain"), says(".menu", "setbuilder.slots.removeAlt")) }),
    // the choice of a slot's own target, from its More
    state("SBL-04j", "menu", CORE, { covers: ["sbAimMenu"], routes: D.routes(plan), enter: menu('[data-sbk="slot:l3:more"]', `PREFS.setBuilderEnergyScale = 'fixed'; sbPaint(); sbAimMenu(document.querySelector('[data-sbk="slot:l3:more"]'), 'l3')`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.plan.aim"), says(".menu", "setbuilder.plan.noAim"), says(".menu .menu-item.checked", "setbuilder.track.energy", { n: 6 })) }),
    // a phase's popover, from its block on the chart
    state("SBL-04k", "menu", CORE, { covers: ["sbPhasePop"], routes: D.routes(plan), enter: stripMenu(`sbPhasePop(document.querySelector('[data-sbk="plan:ph:ph4"]'), 'ph4')`, "!!document.querySelector('.sbl-phpop')"),
      assert: both(onPage("setbuilder"), says(".sbl-phpop", "setbuilder.plan.delPhase"), says(".sbl-phpop", "setbuilder.plan.fromRel"), says(".sbl-phpop", "setbuilder.plan.bandRel"),
        says("#sbl-ph-en", "setbuilder.plan.relRange", { lo: "+1", hi: "+2" }), inWindow(".sbl-phpop")) }),
    state("SBL-04o", "menu", CORE, { covers: ["sbPhasePop"], routes: D.routes(based), enter: stripMenu(`sbPhasePop(document.querySelector('[data-sbk="plan:ph:ph6"]'), 'ph6')`, "!!document.querySelector('.sbl-phpop')"),
      assert: both(onPage("setbuilder"), says(".sbl-phpop", "setbuilder.plan.bandAbs"), says(".sbl-phpop", "setbuilder.plan.from"), holds("document.getElementById('sbl-ph-abs').getAttribute('aria-pressed') === 'true' && document.getElementById('sbl-ph-lo').value === '5'", "the phase is not shown as fixed"), inWindow(".sbl-phpop")) }),
    state("SBL-04l", "menu", CORE, { covers: ["sbPlanTplMenu"], routes: D.routes(plan), enter: stripMenu(`sbPlanTplMenu(document.querySelector('[data-sbk="plan:tpl"]'))`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.plan.tplClub"), says(".menu", "setbuilder.plan.saveTpl"), says(".menu", "setbuilder.plan.delTpl")) }),
    state("SBL-04m", "menu", CORE, { covers: ["sbPlanTplDelMenu"], routes: D.routes(plan), enter: stripMenu(`sbPlanTplDelMenu(document.querySelector('[data-sbk="plan:tpl"]'))`),
      assert: both(onPage("setbuilder"), says(".menu", "setbuilder.plan.delTitle")) }),
    state("SBL-04n", "dialog", CORE, { covers: ["sbPlanSaveTpl", "sbAskName"], routes: D.routes(plan), enter: stripMenu(`void sbPlanSaveTpl()`, "!!document.querySelector('.dialog')"),
      assert: both(onPage("setbuilder"), says(".dialog", "setbuilder.plan.saveTitle"), says(".dialog", "setbuilder.plan.saveOk")) }),
    // the help of the Listen panel: what the mouse and the keys do on the waveforms
    state("SBL-04g", "popover", CORE, { covers: ["sbDeckHelp"], routes: D.routes(lib),
      enter: async (win) => {
        await opens("sbDeckShow(true); " + slot("l1"), "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4")(win);
        await win.js(`sbDeckHelp(document.querySelector(${JSON.stringify('#sbl-deck [data-sbk="dk:help"]')})); return true;`);
        await until(win, "!!document.querySelector('.menu.popover.sbl-helppop')");
        await win.idle();
      },
      assert: both(onPage("setbuilder"), says(".sbl-helppop", "setbuilder.deck.waveHint")) }),
    // the legend of the hints' marks, and the chosen slot's lines of how its main and alternatives fit
    state("SBL-04i", "popover", CORE, { covers: ["sbLegend"], routes: D.routes(lib),
      enter: async (win) => {
        await opens(slot("l2"), "!!document.querySelector('[data-sbk=\"hints:legend\"]')")(win);
        await win.js(`sbLegend(document.querySelector('[data-sbk="hints:legend"]')); return true;`);
        await until(win, "!!document.querySelector('.menu.popover.sbl-helppop')");
        await win.idle();
      },
      assert: both(onPage("setbuilder"), says(".sbl-helppop", "setbuilder.explain.legendKey")) }),
    state("SBL-04d", "dialog", CORE, { covers: ["sbNewSet"], routes: D.routes(lib), enter: opens("void sbNewSet();", "!!document.querySelector('.dialog #sbl-name')"),
      assert: both(says(".dialog", "setbuilder.set.newTitle"), holds("document.getElementById('sbl-name').value === t('setbuilder.set.defName')", "the default name is not there")) }),
    state("SBL-04e", "dialog", CORE, { covers: ["sbRenameSet"], routes: D.routes(lib), enter: opens("void sbRenameSet();", "!!document.querySelector('.dialog #sbl-name')"),
      assert: both(says(".dialog", "setbuilder.set.renameTitle"), holds("document.getElementById('sbl-name').value === 'Friday warm up'", "the set's name is not there")) }),

    // 60 slots: the chosen slot's entries come first in a Bank track's menu, without scrolling to them
    state("SBL-04f", "menu", ["stress"], { profile: "stress", covers: ["sbBankMenu"], routes: D.routes(D.big()),
      enter: menu("#sbl-bank .sbl-row:nth-child(3) .sbl-acts button", `sbChoose('l40'); const p = sbSet().bank[2]; sbBankMenu(document.querySelector('[data-sbk="bank:more:' + CSS.escape(p) + '"]'), p)`),
      assert: both(onPage("setbuilder"), holds("(() => { const a = document.querySelector('.menu .menu-item'), r = a.getBoundingClientRect(); return a.textContent.includes(t('setbuilder.bank.asMain', { n: 40 })) && r.top >= 0 && r.bottom <= innerHeight; })()", "the chosen slot's entries are not first and on screen"), count(".menu .menu-item", 4)) }),

    // ---- export ----
    state("SBL-05a", "dialog", CORE, { covers: ["sbExportAsk"], routes: D.routes(lib), enter: opens("void sbExport();", "!!document.querySelector('.dialog')"),
      assert: both(says(".dialog", "setbuilder.export.title"), says(".dialog", "setbuilder.export.modeAlts"), says("#sbl-mark-note", "setbuilder.export.altsSafe"), says(".dialog", "setbuilder.export.staysHere"), says(".dialog", "setbuilder.export.safe"),
        holds("document.querySelector('.dialog input[name=sbl-mode]:checked').value === 'alts'", "alternatives are not the choice at first")) }),
    state("SBL-05b", "toast", CORE, { covers: ["sbExported#toast"], routes: D.routes(lib, { export: written() }), enter: exports_,
      assert: both(onPage("setbuilder"), says(".toast", "common.undo"), holds("document.querySelector('.toast').textContent.includes(tn('setbuilder.export.done', 4, { name: 'Friday warm up' }))", "no toast that the playlist is written")) }),
    state("SBL-05c", "dialog", CORE, { covers: ["sbExported#dialog"], enter: exports_,
      routes: D.routes(lib, { export: written({ added: 3, missing: ["Nova Pulse - Daybreak.wav", "Mara Vale - Night Drive.wav"], repeated: ["The Quiet Engine - Low Tide.wav"], empty: 1 }) }),
      assert: both(says(".dialog", "setbuilder.export.partTitle"), says(".dialog", "setbuilder.export.missing"), says(".dialog", "setbuilder.export.repeated"), count(".dialog .sbl-names li", 3)) }),
    state("SBL-05d", "toast", CORE, { routes: D.routes(lib, { export: failed("rb_off", "the rekordbox connection is off in Settings") }), enter: exports_,
      assert: both(onPage("setbuilder"), says(".toast", "setbuilder.export.settings"), says(".toast", "rblib.code.rb_off")) }),
    state("SBL-05e", "toast", CORE, { routes: D.routes(lib, { export: failed("set_export_none", "none of the main tracks is in rekordbox's collection") }), enter: exports_,
      assert: both(onPage("setbuilder"), says(".toast", "err.set_export_none")) }),
    state("SBL-05f", "dialog", CORE, { covers: ["sbExportAsk"], routes: D.routes(lib),
      enter: async (win) => {
        await opens("void sbExport();", "!!document.querySelector('.dialog')")(win);
        await win.click('.dialog input[value="main"]');
        await win.idle();
      },
      assert: both(says(".dialog", "setbuilder.export.modeMain"), says("#sbl-mark-note", "setbuilder.export.mainSafe"), holds("document.getElementById('sbl-alt-n').textContent === t('setbuilder.export.alts', { n: 0 })", "alternatives are still counted")) }),

    // the ALT box ticked: the sentence under it says the comment changes
    state("SBL-05h", "dialog", CORE, { covers: ["sbExportAsk"], routes: D.routes(lib),
      enter: async (win) => {
        await opens("void sbExport();", "!!document.querySelector('.dialog')")(win);
        await win.click('#sbl-mark');
        await win.idle();
      },
      assert: both(says("#sbl-mark-note", "setbuilder.export.altsMark"), says(".dialog", "setbuilder.export.staysHere"), says(".dialog", "setbuilder.export.safe"),
        holds("document.getElementById('sbl-mark').checked", "the box is not ticked")) }),

    // a hint became the slot's main track: the toast says where it went, with Undo
    state("SBL-05g", "toast", CORE, { covers: ["sbPlace#toast"], routes: { ...D.routes(lib), "POST /api/sets": puts("l3") },
      enter: async (win) => {
        await opens(slot("l3"), "document.querySelectorAll('#sbl-hints .sbl-row').length > 0")(win);
        await win.click('#sbl-hints .sbl-hbtns button');
        await until(win, "!!document.querySelector('.toast')");
        await win.idle();
      },
      assert: both(onPage("setbuilder"), says(".toast", "common.undo"), holds("document.querySelector('.toast').textContent.includes(t('setbuilder.slots.setMain', { n: 3, name: sbTrack(sbSet().slots[2].main, sbScale(sbSet())).title }))", "no toast that says where the track went")) }),

    // ---- the panel under the columns ----
    // a set opens on its first slot with a main track: its pair is on the decks, nothing plays, the panel is above the columns
    state("SBL-06a", "page", CORE, { routes: D.routes(lib), enter: opens("", "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4"),
      assert: both(onPage("setbuilder"), holds("SB.slot === 'l1' && !SB.deck.playing && !SB.snd", "the first slot is not chosen, or something plays"), count("#sbl-deck canvas[data-side]", 4),
        holds("!!document.querySelector('#sbl-root > #sbl-deck + .sbl-cols')", "the panel is not above the columns")) }),
    // a set with no track: three steps, one in each column, one accent (Add tracks), and the deck panel closed to its toolbar
    state("SBL-06e", "page", [...CORE, "large"], { routes: D.routes(lib),
      enter: async (win) => {
        await opens("", "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && document.querySelectorAll('#sbl-deck canvas[data-side]').length === 4")(win);
        await win.js("sbPick('s2'); return true;");
        await until(win, "SB.setId === 's2' && !SB.deck");
        await win.idle();
      },
      assert: both(onPage("setbuilder"), says("#sbl-bank", "setbuilder.empty.bank"), says("#sbl-set", "setbuilder.empty.set"), says("#sbl-hints", "setbuilder.empty.hints"),
        count("#sbl-set .sbl-slot", 0), count("#sbl-hints [data-sbk=\"hints:algo\"]", 1), count("#sbl-hints .show-c", 0),
        says("#sbl-deck", "setbuilder.deck.show"), count("#sbl-deck .sbl-bar", 1), count("#sbl-deck .sbl-dkrow", 0), count("#sbl-deck .sbl-mini", 0),
        holds("document.getElementById('sbl-dk-play').disabled", "Play is on"), says("#sbl-deck", "setbuilder.tempo.fromTracks"),
        holds("document.querySelectorAll('#ph-actions .btn-primary:not(:disabled), #sbl-root .btn-primary:not(:disabled)').length === 1 && !!document.querySelector('[data-sbk=\"bank:add\"].btn-primary')", "Add tracks is not the one accent"),
        inWindow("#sbl-deck", "#sbl-bank", "#sbl-set", "#sbl-hints")) }),
    state("SBL-06b", "page", [...CORE, "palettes", "focus"], { routes: D.routes(lib), enter: together,
      assert: both(decks, inWindow("#sbl-xfade"), holds("SB.dtab === 'together' && !document.getElementById('sbl-note')", "not the tab Together"),
        count("#sbl-deck .sbl-dkline", 2), count('#sbl-deck [role=group] input[type=range]', 3), count("#sbl-deck .sbl-bar #sbl-tempo", 1), count("#ph-actions #sbl-tempo", 0),
        says('#sbl-deck [data-sbk="tempo:auto"]', "setbuilder.tempo.fromTracks"), holds("document.querySelector('#sbl-deck [data-sbk=\"dk:keylock\"]').getAttribute('aria-pressed') === 'true'", "key lock is not on"),
        async (win) => {
          const r = await win.js("return [document.getElementById('sbl-deck').getBoundingClientRect().height, innerHeight]");
          return r[0] <= (r[1] >= 760 ? 372 : 250) || `the panel is ${Math.round(r[0])} px high in a window ${r[1]} px high`;
        }) }),
    // the panel hidden to its bar: the set list takes the room, Play and the two tracks stay
    state("SBL-06d", "page", CORE, { routes: D.routes(lib), enter: opens(slot("l1") + " sbDeckShow(false);", "SB.deck && SB.deck.a.wave && SB.deck.b && SB.deck.b.wave && !document.querySelector('#sbl-deck canvas[data-side]')"),
      assert: both(onPage("setbuilder"), count("#sbl-deck canvas[data-side]", 0), count("#sbl-deck .sbl-mini", 2), says("#sbl-deck", "setbuilder.deck.show"), holds("PREFS.setBuilderDecks === 'hidden'", "the choice is not kept"),
        holds("document.getElementById('sbl-deck').getBoundingClientRect().height <= 72", "the bar is taller than 72 px"), inWindow("#sbl-deck", "#sbl-dk-play", "#sbl-set")) }),
    // both decks nudged: the readouts, the reset buttons, the strips beside the mixer, and the nudges a draft of the pair
    state("SBL-06f", "page", [...CORE, "palettes"], { routes: D.routes(lib), enter: nudged,
      assert: both(decks, inWindow("#sbl-deck .sbl-jogs"), holds("document.getElementById('sbl-jog-ms-a').textContent === sbNudgeText(-3) && /3[.,]0/.test(sbNudgeText(-3)) && sbNudgeText(-3).includes('-')", "deck A's readout is not -3.0 ms"),
        holds("document.getElementById('sbl-jog-ms-b').textContent === sbNudgeText(12.5) && /\\+12[.,]5/.test(sbNudgeText(12.5))", "deck B's readout is not +12.5 ms"),
        holds("(() => { const tr = sbPair(sbSet(), SB.deck.a.path, SB.deck.b.path); return SB.deck.nudge[0] === -3 && SB.deck.nudge[1] === 12.5 && SB.drafts.size === 0 && !!tr && tr.nudge_a === -3 && tr.nudge_b === 12.5; })()", "the nudges are not saved with the pair"),
        holds("!document.getElementById('sbl-jog-reset-a').disabled && !document.getElementById('sbl-jog-reset-b').disabled", "a reset button is off"),
        holds("(() => { const j = document.querySelector('#sbl-deck .sbl-jogs').getBoundingClientRect(), m = document.querySelector('#sbl-deck .sbl-mixer').getBoundingClientRect(), a = document.querySelector('#sbl-deck .sbl-jog.a').getBoundingClientRect(), b = document.querySelector('#sbl-deck .sbl-jog.b').getBoundingClientRect(); return Math.abs(j.left - m.left) < 1 && Math.abs(j.right - m.right) < 1 && a.right <= b.left && j.top >= m.bottom - 1; })()", "the strips are not under the mixer, A's before B's"),
        holds("document.querySelector('#sbl-deck [data-sbk=\"dk:jog:b\"]').getAttribute('aria-valuenow') === '12.5'", "the slider does not say its value"))}),
    state("SBL-06c", "page", CORE, { routes: D.routes(lib), enter: listening,
      assert: both(onPage("setbuilder"), count("#sbl-deck canvas[data-side]", 4), says("#sbl-dk-play", "setbuilder.mix.pause"), holds("SB.deck.playing && !!SB.snd", "the decks do not play")) }),
  ],
  missing: [],
};
