# The Track analysis page (`keys`)

Verified at 2b572b2, 2026-12-06 (the rekordbox playlists in the filter section: 2026-12-12).

web/pages/keys.js, keys.css, lang/*/keys.js; cue part web/pages/cues.js (suggested cues web/pages/cuesuggest.js); phrase part web/pages/phrases.js; the gapless loop web/pages/deckloop.js; the rekordbox playlists in the list's filter web/pages/keysrb.js (lang/*/keysrb.js).
Nav `keys` (Crate). Two tabs, Key (piano) and Grid & cues (`kpTab`, localStorage `djhq.keys.tab`), rendered as the
page's `sub` (beside the h2). Body class `pg-keys` (onShow/onHide) hides the bottom player bar: the deck plays.
Layout `.ka` (keys.css): deck slot, list aside and editor (`#kp-mount`), each made once. A container query on the
page body (`kpage`) puts the list on the right of deck and editor (two columns, list 280–360 px, editor scrolls on its own)
when 836 px fit; else one column in the scrolling page body: deck (not sticky), the list right under the transport (filter and
three 44 px rows; folds with `kListFold`), then the editor. The list is one Tab stop (roving tabindex; `K_NAV`, `listNav` of
web/listkit.js: ↑ ↓ Page Up, Page Down, Home, End move, Enter chooses, Space too through `kListKey`, Shift with the arrows
stays the beat jump; `kKeepNow`/`kKeepApply` keep focus and scrolls through a redraw, `K_BACK`/`kBackApply` bring them back
on the direct return from another page).
**Only the rows in view are drawn** (`K_WIN`, `kWinRange`, `kWinPaint` on scroll and resize): 44 px each (`K_ROW`), at most
`K_VIEW` in view and `K_OVER` above and below, between two `.kp-gap` blocks that keep the height; a row that stays keeps its
element, and each says its place (`aria-posinset`, `aria-setsize`). The chosen track is brought into view when the page
opens, when search, source, Show or sort change the order, and by `kpRowInView` (`kRevealAt` scrolls the list only).
**Next and Previous** (`kpNeighbour`: `kpStep`, the deck's buttons): the neighbour in `KP.order`; when a filter has dropped
the open track (a key saved under "without a key"), from its place in the last order that had it (`K_PLACE`, `kPlaceKeep`),
which a new search or source forgets. Tests: `scripts/test-keys-list.js`, screens `KEY-01d`, `KEY-13d`.
The list is on both tabs, from POST /api/keys (rows show tag title/artist via `kTrack`, key, BPM; the key is `kShown`: the tag's, else rekordbox's with the
disc icon, in the row and the deck's chip `kpKeyChip`; `nokey` = neither has one). Every row is 44 px.
**The head of the list:** the "Show" menu (`K_SHOW`, `showFilter` of web/listkit.js, several at once, kept in
`PREFS['show.keys']`): groups `key` (`nokey`; `differ`, `rb`, `norb` only when rekordbox can be read, `kRbOn`), `cues`
(`nocue`: no hot cue and no memory cue in rekordbox, from `rb.cues` of the list's row; a file rekordbox does
not have counts as having none) and `save` (`unsaved`: anything not yet saved, waiting or to decide, cues or phrases). The
old `djhq.keys.nocue` is read once into it and removed. Then the source (`#ka-src`, `kSrcOpen`: the whole collection or one
rekordbox playlist, not a filter, only when rekordbox can be read; below), the sort (`K_SORT`, `listSort`: list order,
title, artist, key by the Camelot number then A/B, BPM), `listCount` and the strip. `kEntries(q)` is the order everywhere:
source, search, Show, sort; its files are handed to the player's queue (`plSetQueue`, `KP.order`). `kShowAll` in an empty
list clears the filters first, else goes back to the whole collection.
**What is not saved in rekordbox:** `kDraftOf(f)` is the file's answer of `pending` `state` (`KCP.data`, the row's
`cs`/`ps` before the first one), `kDraftTag(f)` its one tag (To decide first, then cues, phrases, waiting), drawn on the
row's second line and in the row's name (`kTagHtml`). The strip `#ka-strip` (`kStripHtml`) counts all tracks, not the
visible ones: Save all (`kSaveAll`: the open file's pending edits first, then `pending` `save`; one toast with Undo of all
of them), Cancel save when all wait (`kCancelAll`), Show when only the ones to decide are left, Turn on when the switch is
off (`kTurnOnRb`); its number opens the filter `unsaved` over the whole collection (`kShowUnsaved`). An edit of the open
track reaches the strip and the row at once (`kcListSoon` of pages/cues.js, `kPendingPaint`). Without rekordbox there is
no strip and no tag. Tests: `scripts/test-cue-drafts.js` ("the list"), screens `KEY-13a` to `KEY-13c`.
`kpBuild()` builds three persistent elements once: `KP.deckEl` (head with cover/chips/◀ n/N ▶/? help popover, waveform
with View menu `kpViewMenu` + zoom overlay, transport with BAR readout `#kp-bar`), `KP.el` (Key tab: three key cards
`#kp-compare`, piano bar, step tabs `KP.step` 1|2|3|m via `kpSteps`/`kpStepTo`; on step m piano clicks mark notes;
computer letters shown only while typing, `kpTyping`) and `KP.cueEl` (= `#kc`, filled by `kcRender`: pads, memory
list, loop/jump/quantize card, grid card with `KC.grid` disclosure, sticky save bar `.kc-save`); `kq(sel)` searches
all three. Re-appended into the mounts on every render (keeps piano and player state).
Plays through the global player (`playFile`, `PLAYER.audio`, `kpAudio()`); waveform canvases redrawn in a
rAF loop while the page is shown (`kpLoop`), detail = 12 s around the play head; Loop 8 s.
**The gapless loop** (web/pages/deckloop.js, `dl*`, state `DL`): while a loop plays, the sound is the decoded file
through Web Audio (`dlLoad`: `/api/file` + `decodeAudioData` in the piano's context, one file kept, after 1 s on Grid &
cues or at once when a loop is set), and a buffer source repeats the loop to the sample; the `<audio>` element runs along
at volume 0 and stays the play / pause state. `dlTick` (first in each frame) takes over once the play head is in
`KP.loop`, starts a new segment when the loop changes (`dlPlay`, 8 ms crossfade; loop off: straight on) and puts the
element back when it strays over 0.25 s; `plSeekTo` calls `dlSeek` before the element's seek; pause, another file and
`PAGES.keys.onHide` hand the sound back (`dlStop`). Every read of the deck's position goes through `kpAt` (what is
heard), and the metronome counts on the segment's clock. A file over 20 min or one that can't be decoded loops the old
way, `kpLoop` seeking the element. Piano = the "Ear
Piano" artifact ported (Web Audio, own context). Page keys: piano A…', W E T Y U O P, Z/X, Tab, Q drone,
[ ] prima, Enter, M, 1/2; Space and ←/→ stay the player's. Note naming styles: pl, us, hy(brid), both.
**Cues** (web/pages/cues.js, `KC`; a switch on top shows Cues & loops or Grid, `kcPart`, localStorage `djhq.keys.part`; the loop / jump / quantize card is moved into the deck's `#kp-cuebar` under the transport): hot cues A–H + memory cues (loops when `out`), a description (`comment`) per
cue, quantize (1/4, 1/2, 1 beat, bar), beat loops, `kcAuto` (a memory loop's auto switch), beat jump with sizes
`KC_JUMPS` (1…32 beats, 16/32 bars) remembered in localStorage `djhq.keys.jump`; keys with Shift/Alt only
(hot cue keys `hot.0…7` default Alt+1…8 and memory `cue.memory`, each deleted with its own modifier `mod.hotDel`/`mod.memDel` — `kbHot`/`kbMem`/`kbDerived` in shortcuts.js; Alt+L, Alt+[ ], Alt+Q, Alt+T, Alt+K, Alt+S (`cue.suggest`: Suggest cues, `ksugKey`), Alt+Shift+S (`cue.addAll`: Add all while suggestions show, `ksugAddAll`), Cmd/Ctrl+S (`cue.save`, `kcSaveByKey`: presses the open tab's button marked `data-save` (Save cues, Save phrases, the piano's Save key, or Remove cues, which asks); Save my cues has no key; the browser's own save never opens), Alt+−/=, Shift+←/→ jump, Shift+↑/↓ and Shift+[ ] jump size)
so the piano keeps the letters. Grid: rekordbox's ANLZ beats (read-only) else `core.guessGrid` (in `peaks().auto`, at the whole BPM under Settings, "round the tempo"; `peaks().guess` is the guess as found, which the Set builder plays, see `setbuilder.mix`) or one set by hand
(`STATE.grids`). Drafts in `STATE.cues` (see Drafts and the waiting list below). Routes: `/api/track` (trackOf), `/api/track/cues`, `/api/track/grid`,
`/api/track/phrase-bar` (`core.setTrackPhraseBar`, see Bar markers), `/api/track/rb-write` (rekordbox.writeCues: rekordbox closed — a failed running check blocks too —, backup once per
session; row-level: a cue already there (kind, in, out, comment) keeps its row and every column, only its colour may
change; unwanted rows DELETEd (rekordbox leaves no rb_local_deleted rows), new ones inserted as rekordbox writes them
(0 not NULL, '' comment, InFrame = floor(ms*150/1000), whole ms, CueMicrosec 0; `BeatLoopSize` = N*65536+1 for a new loop of exactly 8, 16, 32 or 64 beats of rekordbox's PQTZ grid, else 0: `beatLoopSize`), new hot cues get the pad colour; unmodelled Kinds untouched;
Kind 0 = memory, 1,2,3,5,6,7,8,9 = A–H; a memory loop's `active` (one per track, the "auto" switch on its chip)
= ActiveLoop 1, changed in place; DJ HQ's own player never arms it (rekordbox and the players turn it on, `kcLoad` leaves `KP.loop` alone). A cue's loop in KP.loop (`beats: -1`: that one, or one chosen from a cue) counts for beat jumps and the loop length only while the play head is in it (`kcLoopHere`); a new pad or + Memory cue takes a loop's start and length only from a loop of the Loop button (`kcMadeLoop`, not `beats: -1`), else it goes at the play head; either place is quantized (`kcCueAt`, `kcQ`, the resolution chosen now) only while Quantize is on, so a loop made while it was off still gives a snapped cue once it is on (`kcSetLoop` always sets `KC.loopBeats` but leaves a waiting loop as it is). The "loop = jump" link (`kcLinkSet`, `KC.link`) only makes `KC.loopBeats` the jump's size, on a jump size change (`kcJumpSize`) and when it is turned on: a loop in play is not resized and the play head stays; changing the loop size (`kcLoopSize`) with the link on halves or doubles the loop in play and sets the jump to its new length. A jump of the play head that lands outside the loop ends it (`kpLoop`), except a `beats: -1` loop still ahead when the jump stays before it; a click on the waveform outside any loop ends it (`kcLeaveLoop`). Cues show in two banks: Hot cue A–H and Memory cue 1–10
(KC_MEM_MAX = 10 added from DJ HQ; more read from rekordbox are still shown and kept). Undo type `rbcues` with `rows` = rekordbox.undoCues: deleted rows back with
every column, inserted removed, colours back; refused if any row changed since),
`/api/track/xml` (exportCuesXml → `<DATA_DIR>/rekordbox-cues.xml`, POSITION_MARK with Red/Green/Blue + TEMPO for
unanalysed files or a hand grid). Grid priority: hand > rekordbox ANLZ > guess. Colours: DJ HQ's `color` (#hex: shown,
xml); rekordbox's own `rb_color` [Color, ColorTableIndex] read and written back unchanged; a new cue gets the colour
this user's rekordbox uses most for that Kind (`slotColor`); Settings `cue_autosave`: `kcAutoSoon` writes the open file's cues 1.5 s after a change (`kcAutoRun`), and a file
left with a change not saved yet is written at once (`kcLeave`), only for files rekordbox has and never when
rekordbox holds the same (`kcAutoSkip`) or the save would remove all its cues. With rekordbox open the save goes on
the server's waiting list (`wait: true`, below); with the connection off only the draft is kept. The save bar
(`kcSaveState` → `kcActHtml`, `kcSayHtml`) says one state per file in two parts, the state in bold and then the
details: loading, not in rekordbox, not saved yet with what differs (`kcDiffCues`: new, changed, deleted; a hot cue
by its letter, a memory cue by its time), or Remove behind `kcRbClearAsk` when DJ HQ has none, waiting for rekordbox
to close (`Cancel save`, `kcCancelWait`; no Save button), rekordbox's cues changed too ("Save my cues" sends the ones
on screen as `seen`, and no button is lit), the connection off ("Turn on", `kcTurnOn`), the library unreadable or
missing (Read again), a failed save or wait (Retry save), matching or saved (Undo from the write's refs,
`kcUndoSave`), rekordbox's cues taken ("Undo: bring my cues back", `kcBack`, from `cue_prev`, so it outlives a
restart), and a draft that DJ HQ could not keep (Try again, `kcSend`). "Use cues from rekordbox" (`kcFromRb`) is
the quiet button, last. Colours are compared as rekordbox holds them, a palette index (`kcColIdx`/`kcPalIdx` with
`KEYS.palette`, `cueColorIdx` in src/core.ts). While something is not saved or waits, the page asks
`/api/track/pending` every 15 s and when the window gets the focus (`kcPending`, `kcPollSoon`): the open file is
read again when its wait ended or rekordbox changed it, never over an edit not sent yet. Each file has its own record (`kcF(path)` in `KC_F`): its edit counter `rev` and newest edit, the edit DJ HQ confirmed as its draft (`okRev`), its own 400 ms draft timer, the draft request on its way (one at a time per file, in edit order), the draft error and the edit it was for, a save into rekordbox on its way (`writing`, `autoBusy`) and its result (`say`, with the edit it saved). So an answer lands on the file and edit it was for: opening another file sends the last one's waiting draft at once, an older answer never confirms a newer edit, an autosave of one file never holds up another's, and a read after a save (`kcLoad`) keeps edits not yet confirmed (`kcDirty`). A save into rekordbox sends the waiting draft first (`kcFlush`); the autosave asks again once the draft has answered, right before its write (`autoBusy` is `draft` until then, `write` once sent): turned off or a newer edit call it off, and the newer edit is saved in turn; another file opened does not (the left file is saved too). `f.seen` is the base of the file's cues, the rekordbox state
they were edited from: a read never replaces it while an edit is not confirmed, and while a write is on its way (`kcWrite`)
no draft of the file goes, so an edit made meanwhile takes the written cues as its base; a newer change in rekordbox then
asks instead of being written over. The panel is drawn anew on each change; `kcFocusGet`/`kcFocusSet` put the focus back on the same control by what it is (a pad by slot, a memory cue by its time, the rest by id or data attributes). The ColorTableIndex→RGB table is unknown, so DJ HQ
colours never go into the database. Settings `cue_view` color|classic, `cue_colors` (8 hex). Close-up zoom
`KP.zoom` 0.1–48 s (≤ 6 s draws `/api/peaks/fine`, 1 ms bins from the cached 8 kHz audio; only files up to
`FINE_MAX_S` = 20 min, else `fine_too_long`); `/api/track/grid-detect` {path, from} detects on a ~40 s window from
the play head (so long files work too) (tempo from the <1.5 kHz onsets, beat phase from the >2 kHz click);
Narrow/Widen keep the beat at the play head; metronome `kcTick` from kpLoop; tap tempo; drag grid.
A drag on a waveform (grid, a phrase's start, the play head) belongs to the track it started on: opening another one ends it.
**Player controls on the deck** (cues.js, as a CDJ has them; all session only, nothing of it is a cue of the track or goes to rekordbox). *Reloop / Exit* (`kcReloop`, key `cue.reloop`, button `#kc-reloop` in the Loop group): in a loop in play (`kcLoopHere`) it ends it and the track plays on past its end; else it goes to the start of `KC.last` (or a cue's loop waiting in `KP.loop`) and engages a copy of it. `KC.last` is the object `KP.loop` was when the Loop button (`kcLoop`) or a cue (`kcGo`, `kcCallCue`) made it, kept when the loop ends, forgotten when another file opens (`kcLoad`); with none the button is off (`kcLoopInfo`). `kcLoopPatch` (from `kcTick`, every frame) keeps the Reloop / Exit label, the Loop button and the length selector true without a redraw. − / + (`kcLoopSize`): in a loop in play `kcLoopScale` halves or doubles it from its start (`kcLoopScaled`: 1/32 to 512 beats, not past the track's end; a Loop-button loop keeps its `beats`, a cue's loop stays `beats: -1` and the stored cue is not touched), the selector shows that loop's length, `KC.loopBeats` follows while it is one of the steps and the jump follows with "loop = jump"; with no loop in play they set the next loop's length as before (`kcSetLoop`). *CUE* (`#kp-cue` in the transport, key `cue.cuePoint`; `KC.cuePoint` in ms, a file opens with its first memory cue, else 0, `kcCueInit`): playing it returns to the cue point and pauses; paused away from it it sets the cue point at the play head (`kcQ` while Quantize is on) and goes there; paused on it it plays while it is held (`kcCueDown` / `kcCueUp`, pointer and key up) and goes back when let go, and Play pressed meanwhile (`togglePlay` asks `kcHoldPlay`) keeps it playing. The cue point is drawn on both waveforms in the `--blue` token. *CALL* (`#kc-callp` / `#kc-calln` in the Memory cues head, keys `cue.callPrev` / `cue.callNext`; keys `cue.mem1`…`cue.mem10`, default Mod+E R T U I O P and Alt+Shift+Q W Y because Mod+Q / W / Y are the system's, `kcCallN`): the previous or next memory cue (n-th in time order) from the play head: it goes there paused, becomes the cue point and its loop is armed in `KC.last` for Reloop, never engaged (and an auto loop is never engaged either). A click on a memory cue's row (`kcGoMemory`) goes there as before (a loop of the cue is engaged, a paused deck stays paused) and also makes it the cue point. A memory cue made while a loop is in play (`kcMemory`) is a loop memory cue: a cue's own loop (`beats: -1`) is copied exactly, a Loop-button loop (also one entered by Reloop) from its start on the Quantize grid as before; a point already there becomes the loop. Pads keep taking a point at the play head in a cue's loop.
**Drafts and the waiting list** (src/core.ts, by absolute path, this computer only: never synced or exported, and a
renamed, converted or moved file keeps them, `PATH_KEYED`, `syncfiles.remapRecords`, `syncmusic` `spellings`):
`cues` the draft; `cue_base` the cues rekordbox had when the draft was started; `cue_prev` `{cues, base}`, what "Use
cues from rekordbox" or cues taken from another copy replaced, until the next edit or save; `phr_draft` `{edits, sha}`,
phrases not saved, `sha` = the analysis they were made on; `rb_wait` `{at, cues?: {seen, list}, phr?: true, error?}`, what
waits for rekordbox to close, `seen` = rekordbox's cues as the page showed them at Save, `list` = the cues that Save
confirmed (changes made here go with it). A draft that is no longer `list`, such as one sync brought, waits no more
(`checkWait`, before every read and write of the entry).
Nothing held back is lost with the window: a reload posts the edits DJ HQ has not confirmed (`kcPagehide`, a
`keepalive` request), and a close, a quit and an update's install wait up to 3 s for `flushEdits` (`src/pageflush.ts`;
a quit then up to 3 s more for the sync folder), which also runs a scheduled autosave and sends an edit held back by a
save on its way. The edit routes (`/api/track/cues`, `phrase-draft`, `grid`, `phrase-bar`) are not queued, so a long
job does not hold them; a write that waits its turn, or is on its way, leaves a draft that came after it was asked for
(`core.EDITED`), with the base that draft came with. A version 1 configuration import keeps every record kept by path but the waiting list
(`core.keepPathRecords`).
`core.cueState(draft, base, rb)` says where a draft stands, lists compared by what rekordbox would hold (`cueSig`:
kind, pad, time, loop end, comment, palette colour, auto loop):

| state | when | meaning |
| --- | --- | --- |
| `none` | no draft, or rekordbox doesn't have the file or can't be read | nothing to save now |
| `same` | draft equals rekordbox | saved |
| `newer` | draft equals its base, rekordbox differs | no change in DJ HQ: `trackOf` answers `cues: null`, rekordbox's show |
| `unsaved` | rekordbox equals the base | can be saved |
| `ask` | anything else: also a draft without a base that differs (a cue of it may have been deleted in rekordbox since), and an empty draft where rekordbox has cues | the user decides |

`setTrackCues` keeps the base it is sent only when the draft is new (`keepDraft`). A draft without a base (made before
DJ HQ kept one) takes one when first looked at (`lookAt`): rekordbox's cues when they are the same, else the `after` of
the file's newest `rb_cues` history line not undone; without either it is `same` or `ask`, so it is never written unasked.
A draft made for a file rekordbox doesn't have takes no cues as its base; one made while rekordbox can't be read (or the
connection is off) has none, and so has a draft synced from another computer. A phrase draft whose `sha`
is the file's is `unsaved`, else `ask`.
Routes: `/api/track` also answers `state`, `prev` (boolean), `wait`, `phr_draft`, `phr_state`. `/api/track/cues` takes
`{path, cues, base}` (`keep_prev: true`: what was there can come back), `{path, take: "rb"}` (set the draft aside) and
`{path, take: "back"}`. `/api/track/phrase-draft` `{path, edits | null, sha}` (`setPhraseDraft`). `/api/track/rb-write`
takes `seen` and `wait`: rekordbox's cues that differ from `seen` and from the ones sent are `rb_cues_changed`, asked
again on the very rows `writeCues` changes; `wait: true` with rekordbox open (or not checkable) keeps the draft, puts
the file in `rb_wait` and answers `{waiting: true}` (the switch off is `rb_off`, never a wait). `/api/track/phrases`
takes `wait` the same way. `/api/track/pending`: `{op: "state"}` (not queued) answers `{files: {[path]: {cues, phr,
wait}}, unsaved, ask, wait, running}`; `{op: "save"}` (`rbSaveAll`, refused while another run is on) saves every file
that can lose nothing, or puts it on the list, and answers `{saved, waiting, ask, failed: [{name, code, message}],
undo}`; `{op: "cancel", path?}` takes one or all off the list. `/api/keys` adds `cs` and `ps` (the cue and phrase
state, or `wait`) to the rows that have them, with one read of rekordbox (`rekordbox.cuesOf`).
`core.rbWaitRun` writes what waits once rekordbox is closed: the server runs it through its write queue 2 s after the
start and every 15 s while something waits and the switch is on (not during a long run). Each file is saved with the
draft as it is at that moment and `seen` as the check, with one history line and Undo of its own. A renamed or converted
file whose new path rekordbox has not taken over yet (`rekordbox.renames`, held until confirmed if rekordbox was open)
is passed over and keeps waiting. The entry keeps rekordbox's row ID (`row`, `rekordbox.rowId`, which follows a queued
rename) of the confirmation, and the write goes to that row only: a path that is another row's by then (the rename was
left out) answers `rb_other_track`, and the draft loses its base, so it asks. `rb_running` leaves
the rest waiting; `rb_cues_changed` or `rb_phrases_changed` takes the entry off (the file then asks); another error
stays in `error` and the file waits no longer. An edit of a waiting file goes with it, an emptied draft cancels the
wait, and switching the connection off empties the list (`core.rbWaitClear`). Undo of a cue write keeps a draft that holds
changes made since (`newerDraft`: the draft is neither exactly what that write left nor what Undo would put there; a
record without `draft_after` tells the former for the usual case only, and anything else counts as changed): rekordbox goes back, the draft stays and asks, and the answer's
`undo_report.kept` names the file. It reads rekordbox as it is now
(`fresh`, not the periodic sync's copy) and has the write ask the database for the cues it left, also for records made
before they were kept in `rows`. A save asked for before that (in flight,
or still in the server's queue) neither writes nor waits afterwards, also with the switch on again: `rbWaitClear` counts
(`core.rbOffs`), the routes take the count when the request arrives and the save answers `rb_off`. After a write or its Undo the base is
what rekordbox holds then; `setMemoryCues` leaves a draft in conflict in conflict. Export XML writes rekordbox's cues
for a `newer` file. Tests: `npm run test:cue-drafts`.
**Bar markers** (cues.js, drawn by `kcDraw`): Settings `bar_marks` (default on) and `bar_phrase` (0 = off, 4, 8, 16, 32; default 8), in
the Key and waveform card, shared between computers like `wave_style` (`SHARED_SETTINGS`; `core.BAR_PHRASES`; `kcBarMarks`, `kcBarPhrase`).
The overview (`kcBarsDraw`) gets a short tick at the top for each bar start and a full-height line for each highlighted bar; both come from
`kcBarList(durMs)`, every bar start of the grid in use with its number as `kcBarOf` counts it (rekordbox's beats with `n === 1`, extended past
the last beat at its tempo; a flat grid from its first "one" at or after 0), kept in `KC.barList` until the grid or length changes, so a hand
grid correction moves the markers at the next frame and a frame allocates nothing. A highlighted bar is bar 1, 1 + N, 1 + 2N …
(`kcBarIsPhrase`: where 8-bar phrases start; from the file's phrase start bar when one is set, below). Bars closer than `KC_BAR_MIN_PX` (3 CSS px) are not drawn; then only the highlighted
ones, and none when even those are that close. The close-up keeps its beat and bar lines and colours a highlighted bar's line and number chip
(only while the markers are on). Colours are the tokens `--wave-bar` and `--wave-phrase` in app.css `:root` (the waveform panel is dark in every
mode, so one value), read once by `kcMarkCols`. **Phrase start bar and length** (where the highlighted bars begin and how long a phrase is, per file): `STATE.phrase_bar` (absolute path to a bar
number; bar 1 is the default and is not kept; 0 and below are kept: a phrase that began before the track's first bar, counting back to -31) and
`STATE.phrase_len` (absolute path to 4, 8, 16 or 32; none = Settings' `bar_phrase`, which may be off); this computer only, not synced, like `cue_suggest`;
no Undo, like the hand grid, and nothing goes into rekordbox. POST /api/track/phrase-bar {path, bar?, len?} (`core.setTrackPhraseBar`; whichever of
the two is sent is checked first and set together, neither = `bar` null; `bar` null or 1 and `len` null = the default and drop the record; a `bar`
that is not a whole number of -31 to 9999 (`PHRASE_BAR_MIN`, `PHRASE_BAR_MAX`) or a `len` not in `PHRASE_LENS` is `bad_request`; a string is no number, "" or
false never pass as 0) answers `{phrase_bar}` and/or `{phrase_len}` as sent, plus `unchanged: true` when nothing changed: nothing saved.
`trackOf` answers `phrase_bar` (1 when none) and `phrase_len` (null when none). `moveRecords` carries both with the cues and the hand grid (rename,
move, convert; `syncfiles` `keyed` for a moved folder, `syncmusic` `spellings`). They do not ride with the hand grid: a grid reset keeps them, and
a changed grid leaves the bar number as it is (the markers follow the new grid). Page: `KC.phr`, `KC.plen`; `kcPhraseLen()` is the file's length, else
the Settings' (`kcBarPhrase()`), 0 = no highlight, and what the overview, the close-up and the right-click use; `kcPhraseMin()` = 1 - length
(-7 for 8): `kcPhraseBar()` is clamped to the last bar of the grid in use once the overview has built `KC.barList`, and an anchor below the
minimum (a shorter phrase after a longer) stands the whole phrases later that fit (the same count); `kcBarIsPhrase(barNo, n)`: from an anchor
after bar 1, anchor + k*N, k >= 0 (nothing before it); from bar 1 or below the count runs on from the virtual start, every bar b >= 1 with
(b - anchor) % N = 0 (anchor 0, N = 8: bars 8, 16, 24; anchor -2, N = 4: 2, 6, 10), `kcPhraseFirst`; `kcPhraseSet(bar)` (clamps to
`kcPhraseMin()`..`kcBarLast()`, draws at once, then asks the server; the same bar asks nothing), `kcPhraseLenSet(len)` (sends the length, and
the moved start with it when there is one). The control is the row "Phrases start at bar" (`kcPhraseHtml`: - / + one bar, going on below 1 to 0, -1 …
with the line "Before the track starts"; Here = the bar under the play head `kcBarHere()`, which is 1 before the first bar; Back to bar 1; the select
"Phrase length": Default (n) or 4, 8, 16, 32 bars) at the top of the Beat grid tab's card, shown while the markers are on (a file's own length
turns the highlight on for it also when Settings has it off); a right-click on the close-up (`kcPhraseMenu`) offers "Start phrases at bar N" for
the real bar under the pointer (not reachable by keyboard; the row's controls are). Tests: test-shortcuts.js ("bar markers", "phrase start bar",
"phrase length"), test-cues.js (`setTrackPhraseBar`, the settings); screens KEY-04d, KEY-04e, KEY-04f.
**Phrases** (web/pages/phrases.js, `kph*`, a third part of the `kcPart` switch, `'phr'`): rekordbox's phrase
analysis (PSSI in the ANLZ `.EXT` file, read by src/phrases.ts `readPhrases`) as a band on the overview and a tint
on the close-up; edits where phrases start and which merge. Every edit is the file's phrase draft (`kphKeep`,
`kphSend` → `/api/track/phrase-draft`, 400 ms after the last one and at once when the file is left, in the file's
`kcF` record like the cues) and `kphLoad` brings it back, unless rekordbox's analysis changed since (then
rekordbox's phrases are drawn). The bar of the part is the same `.kc-save` element (`kphSaveState`): as
rekordbox has them, not saved, waiting, changed in rekordbox (Discard), connection off, failed. Save is by hand
only, POST /api/track/phrases with `wait` (`core.rbWritePhrases` → `rekordbox.writePhrases`: old file backed up,
Undo type `rbphrases` → `rekordbox.undoPhrases`); Revert and Discard drop the draft. Phrase starts are beats of
rekordbox's own grid.
Phrase corrections (`kphFix*`): while the part is selected and the analysis can be edited, `kphFixAsk` asks
`/api/track/suggest` once per file and analysis for its `fixes` (see Suggested cues); an error means none. `kphFixHtml`
lists the open ones under the phrases with Listen, Accept and Reject (`kphFixAct`), and `kphFixDraw` (from `kcDraw`)
marks each new start on both waveforms. A correction is open while its phrase is where rekordbox has it, the new start
fits between the neighbours (`kphFixes`) and it was not rejected (`KPH_NO`, until the page is loaded again). Accept is an
ordinary phrase edit, so it reaches rekordbox only through Save.
**Suggested cues**: POST /api/track/suggest {path} (`core.suggestCues`, never queued) answers `{suggestions: [{id, ms,
out, alt?, rule}], fixes: [{from, beat}], template: {id, name, rules, lib}}` and keeps nothing. The search is src/cuesuggest.ts (pure) over the `peaks()` bands, every
beat of the grid in use (grid priority as above), the drums and bass of each beat and rekordbox's phrases (as ms along
rekordbox's grid, also under a hand grid, with their end `end_beat`).
`beatLevels` reads drums and bass from the cached 8 kHz audio (`rawOf`): the bass is the low band between the kicks, the
drums the low band's punch at the beat or its click high up; 1 = the track's loud level, a bar has it from 0.35.
**Cue templates**: the suggestions follow a template, an ordered list of rules (`CueTemplate`, `CueRule`, `Place` in
cuesuggest.ts): a place (`intro_loop`, `entry`, `end_loop`, or a phrase name with its nth section, -1 the last; a section
is a run of consecutive phrases of one name, named by `phraseName(mood, kind)`, the mirror of `kphKind`), an offset in
bars, a loop length in beats (0 = a point), a hot cue pad or none, a memory cue, auto, an own colour and a name. One
search (`search`) finds the built-in places; `applyTemplate` adds each rule's offset and keeps the rule as long as
the cue (and a loop's end) lie inside the track, else the rule has no suggestion (the page says so); `alt` only for
`entry` with offset 0. `DEFAULT_TEMPLATE` (id `default`) gives exactly `suggest`'s three cues. `templateProblem` is the
one validator (settings and sync use it). Settings (shared, `SHARED_SETTINGS`): `cue_templates` (the user's, at most
20, never `default`), `cue_template` (the active id, an unknown one is `default`) and `cue_template_libs` (library uid
to template id: a playlist's own template); `getSettings` also answers `cue_template_default`. `setSettings` refuses an
invalid or duplicate list and drops, in the same save, an active id or a playlist entry naming a removed template.
`core.cueTemplateFor(path)` picks the template: a playlist with its own whose `buildView` has the file (the active
playlist first, else the sidebar order), else the active one; the answer's `template.lib` names that playlist.
The editor is web/pages/cuetpl.js (`ctplHtml(S)` at the end of Settings' Cues card, handlers `ctpl*`, state `CTPL`): a select of
the built-in template (read only, "Copy to change") and the user's, which is the template in use (`ctplPick` saves
`cue_template` at once when the template is saved); New copies the one shown, Rename, Delete (`ctplDelete`, `uiConfirm`);
the rules of the shown template, one row each (place, phrase and which one, offset in bars, point or loop, pad, memory,
auto (a checkbox, off with a hint until the rule is a memory loop), own colour, comment, Up / Down / Remove, with a preview line from `ctplPreview`/`ksugWhere`). Edits are a draft
(`CTPL.draft`; `ctplPaint` redraws the editor, `ctplSoft` the previews, problems and buttons while typing); problems
(`ctplProblems`: a pad used twice, two auto rules, a rule with neither pad nor memory, over 16 rules, no name) show in a
`role="alert"` line and keep Save off; Save sends `cue_templates` (and makes a template new in the draft the one in
use), Discard drops the draft. Below, one select per playlist (`DATA.libraries`) saves `cue_template_libs`.
`suggest`: `intro` is the last 4 bars before the intro's end (the first phrase after the Intro run), else, when that
gives no loop (the phrase ends before 16 beats, or leaves no room), before the entry (the first phrase start from which
bass and drums play together); earlier only when the low band is gone in at least 3 of them, never onto the first 4
bars; fill-ins don't move it. Bars that are quiet (under `QUIET` of the loud level) are left out of the start; when that
leaves less than 4 bars, again with `QUIET_SOFT` (about -34 dB), so a soft ambient intro counts and digital silence does
not. `in` is the first phrase start after the intro loop's end from which everything plays: the entry's rule (bass and
drums in 6 of 8 bars) and, over those 8 bars, the mids and the highs at `FULL_BAND` (0.3) of their loud level each
(`fuller`); with no such start in the track, the entry's rule alone. A candidate before the loop's end (the first one)
goes on the suggestion as `alt` (ms) when one after it is the cue; with only earlier ones, the earlier one is the cue and
there is no `alt`; with no intro loop, the first candidate and no `alt`. `out` is the latest 32-beat (8-bar) loop from and to a phrase
start (or a multiple of 8 bars into a phrase), after the entry, that stays loud and keeps its drums and bass to its end, so it stops
before a fade-out or a stripped tail (judged on its first 4 bars against the next 2 and the last 2); none passing, no `out`.
An `end_loop` rule with a longer loop (64 or 128 beats, as in templates saved before the built-in one became 32 beats) searches
that many beats the same way (`endFor`), so such a template keeps its place. Without phrases, phrase starts are every 8 bars from where
the sound changes most.
`phraseFixes`: a phrase start of rekordbox's the sound clearly contradicts, because it changes a whole number of bars (up
to 8) away; judged on rekordbox's own beats, also under a hand grid. `fixes` lists them (`from` the phrase, 1-based,
`beat` its new start); the suggestions already use the corrected starts. The first phrase never moves.
**A loop is exact**: a suggestion's ends are `loopEnds(beats, i, n)`: each end is its own beat's time rounded to the ms
(beat i and beat i + n of the grid in use: the hand grid, rekordbox's PQTZ list with its whole-ms times, or the guess), never
a start plus a length; so a loop is n beats to the ms (each end at most half a ms off its beat) and nothing adds up. The page
does the same: `kcBeatPos` / `kcBeatMs` are the grid as a line of beats (rekordbox's own beat times, a hand grid's tempo), and
`kcBeatsFrom(ms, n)` counts from the beat when `ms` is on one (`KC_ON_BEAT`, 1 ms) and ends on the beat n on, so the Loop
button, halve / double, `kcSetLoop`, Earlier / Later and the correction of a grid (`ksugGridDone`) give the same ends; before,
`kcBeatsFrom` was n times the length of the one beat there (468 or 469 ms), which is 8 ms off at 16 beats and wrong across a tempo
change. The loop's length shown (`kcBeatsOf` -> `kcLoopBeats`) is counted along the grid and is the whole number (or a 32nd) when
the end is that many beats on to within `KC_LOOP_TOL` (1.5 ms: what whole-ms ends can be); a loop that is not shows its true
length (16.01 for 6 ms off). Before, it was the length over the one beat's length at the start, which for a whole-ms grid is 16.01
or 15.97 at 126 BPM and 16.03 at 128 for a loop that was right. Stored loops are whole ms (rekordbox has no finer fields in use:
`CueMicrosec` is 0 in every row it wrote). Refused with `suggest_no_grid`, or `suggest_too_long` past `FINE_MAX_S`. Tests: scripts/test-cues.js (`npm run test:cues`; loops exact at
126, 128 and 174 BPM and on an uneven grid), scripts/test-shortcuts.js (the page's loop arithmetic and display), scripts/test-rekordbox.js (`writeCues`).
Settings `cue_suggest` ("Suggest cues by itself", off by default, per computer like `cue_autosave`, not synced): `ksugAuto` asks once per file and
page session (`SUG.auto`, so not again after the card was closed) when the open file is on Grid & cues, Cues & loops part, its cues
are read and it has a grid; an ask nobody made leaves no card for an error, "nothing found" or "all set". The phrase
corrections ask for themselves as before, whatever the setting.
The page side is web/pages/cuesuggest.js (`ksug*`, state `SUG.cur`), which cues.js calls through guarded hooks:
`ksugBtn` and `ksugCard` (the Suggest cues button and the card, in `kcRender`), `ksugBind`, `ksugAuto` (from `ksugBind` and `kpTab`),
`ksugDraw` (at the end of
`kcDraw`), `ksugGridStart` and `ksugGridDone` (`kcSetGrid`: a changed grid closes the card at once; once the
newest change of the open file is saved, so after a run of nudges or a drag only once, `ksugGridDone` moves the cues
added from suggestions in this page session and not changed since (`SUG.added`: kind, pad, place, loop end and description
as added, plus a loop's length in beats) to the nearest bar start of the new grid, a loop keeping its beats, as one
`kcChanged` with a toast naming how many; no Undo, as draft edits have none; cues not from a suggestion never move; then,
if the card was open or showed an error, it asks again). The phrase corrections need no new ask after a grid change: `fixes`
are judged on rekordbox's own beats, which a hand grid does not change.
`ksugDraw` puts the suggestions on both waveforms over the set cues and loops, in white with a dark edge, which no cue
has: a line at a point and at both ends of a loop, hatching inside a loop, a named bar or flag above the beat tags of the
close-up and a bar or flag above the track on the overview. The one last moved or listened to (`SUG.cur.sel`) has thicker
lines, a light fill and a filled name. Earlier and Later (`ksugMove`) move by the beat jump's length (`KC.jump`) and
their tooltips say how far. `ksugPlan` says what each row would add, by its rule (`s.rule`: pad `hot`, `memory`, `auto`,
`loop`, `color`, `name`; the card's rows and misses follow `cur.template.rules`, the answer's `template`; the header
hint names a non-default template and its playlist, `ksugTplNote`): a pad another cue has is never used or overwritten
(the row says `taken`, Add stays off; a rule's memory cue is still added, auto only while the track has no auto loop,
below `KC_MEM_MAX`); a row that adds a memory loop has an Auto loop switch (`ksugAutoSet`, `data-sa="auto"`, `aria-pressed`;
the rule's `auto` is the rule's default, `s.active` the user's choice for that suggestion, which `ksugPlan` reads as `auto`;
turning one on sets the others of the card off, as a track has one auto loop; disabled while the track has one already; none
on a point or on a loop whose rule has no memory cue, since rekordbox's ActiveLoop exists on memory cues only, see `writeCues`'
`activeOf`); Add then puts `active: true` on the memory loop; a rule with no pad adds a memory cue only; the cue's comment is the rule's name, else the text for
its place (`ksugNote`; a rule of a built-in rule's shape keeps the built-in row and miss texts, `ksugBuilt`; others use
`ksugWhere`, "2 bars after the 1st Chorus"), its colour the rule's own when set; a row whose cues are set is left out. A place
the search returned none for (`SUG.cur.got`) is a faint `.ksug-miss` line where its row would be (not a `.ksug-row`); none
at all keeps the plain "no good places" text. The second cue's `alt` makes an After / Before switch in its row
(`ksugAlt`, `data-sa` after / before, `aria-pressed`): the shown and the other place trade (`s.ms`, `s.alt`, `s.early`),
the focus stays on the pressed button, moving moves the shown one only. Add and Add all end in one `kcChanged`, so the added
cues are ordinary draft cues; Add all also shows a toast with Undo, as deleting a cue does (`kcUndoToast`, `kcUndoCues`: the
cues as before come back, also when another file is open; changed since, they stay). Listen (`ksugListen`) plays from the place (`kcGo`, a loop plays round; a paused file
starts): a file the player does not hold is loaded first (`kpToggle`) and goes there once its length is read
(`loadedmetadata`), unless another file was loaded or the row is gone by then. When Add, Skip or Close take the focused
button away, `ksugRefocus` puts the focus on the same button of the row now there, else of the last row, else on the
card's close button, else on Suggest cues; after a search it goes back to Suggest cues only if it was there when the
search began and is on nothing else now.

## Rekordbox playlists as the list's source

web/pages/keysrb.js, lang/*/keysrb.js (area `krb`), a little CSS in keys.css. The source button of the file list
(`#ka-src`, `kSrcOpen` in pages/keys.js) offers the whole collection, then a group "rekordbox playlists"; choosing one makes
the SAME list show that playlist's tracks.
There is one list, one deck counter and one queue. Reads go through the rekordbox page's route, `POST /api/rblib`
(`{op: 'tree'}` for the menu, `{op: 'list', id}` for the chosen playlist, `{op: 'collection', only: 'orphans'}` for the entry
below; no SQL on the page side, see [rekordbox.md](rekordbox.md)).
Read only.
- **When the group is there:** only where `KEYS.rb.on` (the page's own sign of rekordbox) and the tree answered. `rb_db_missing`
  and `rb_driver_missing` count as "no library": no group, no message. Any other failure gives the group one entry (alert,
  "Could not read the playlists", Try again: `data-retry`) that reads again without closing the menu. A library without
  playlists has no group. Nothing is read before the menu opens or a playlist is the filter (`krbEnsure`, `krbAfter`); the
  tree is cached (`KRB`) and read again when the page is shown again (`krbShow`) and the menu next opens.
- **The menu:** `kSrcHtml()` is "Whole collection", then `krbGroupHtml()`: a `.co-grp` heading (the same markup as Collection's
  "In" picker) with the number of playlists, then one `.co-opt.krb-pl` button per playlist in tree order, named as the path
  (`Sets / Warm up`) with rekordbox's track count; intelligent playlists are left out (rekordbox works their tracks out).
  While the tree is read the group is its heading and a disabled "Reading" line; when the answer comes the open menu is
  redrawn in place (`krbMenuRefresh`, focus kept on the same entry). Keyboard and focus are the menu's own (the checked
  entry takes focus on open; the entries are buttons).
- **"In no playlist":** the group's first entry (`.co-opt.krb-none`, `krbNone()`; its count is the tree's `collection.orphans`, its
  title the hint that intelligent playlists and rekordbox's own lists don't count) is `*none` (`KRB_NONE`): the tracks of
  rekordbox's collection that are in no normal playlist, read with `{op: 'collection', only: 'orphans'}`. It is chosen, shown
  and remembered like a playlist (the same rows, `krbRow` for any that is not a file of the collection).
- **The source:** `KRB_SRC` is empty (the whole collection) or a playlist's id (`kPl()`); every choice goes through
  `kSetSource`. The button shows the playlist's path. The choice is kept in localStorage `djhq.keys.rbpl`; a playlist that
  is gone from rekordbox, or when rekordbox can't be read, falls back to the whole collection (`krbFix`, called by
  `body()`), and is forgotten. Show, search and sort apply to a playlist too; while a filter is on, its rows without a file
  here are left out.
- **The list:** `kSource(q)` takes `krbEntries(q)`: each track of the playlist in its order as `{ f }` (its file is in
  `KEYS.files`: drawn by `kRow`, key badge, BPM, click loads with `kpSelect`) or `{ r }` (any other: `file` null, not in the
  collection, or its file gone, or a file the page does not list; `krbRow`): a dimmed `div.kp-row.off` with `aria-disabled`,
  no handler, no tab stop, and the reason ("Not in your collection" / "File missing") on the row and in its title. `KP.order`
  and the player's queue hold only the files, so ◀ ▶, Alt+←/→ and "n / N" follow the filtered list and skip the dimmed
  rows; the list's arrow keys skip them too (`.kp-row:not(.off)`). A search keeps files by name and other tracks by title or
  artist. While the tracks are read, or when that failed (Try again), `krbState()` is the list's content.
- **Tests:** `scripts/test-shortcuts.js` ("playlists group", "menu reads", "choosing a playlist", "the list says", "remembered"),
  screens `KEY-12a` to `KEY-12i` (`scripts/screens/scenarios/key.js`, answers of `POST /api/rblib` in `fixtures/key/data.js`);
  `KEY-06a` and `KEY-06b` cover the Show menu with and without rekordbox, `KEY-06c` the source list.
