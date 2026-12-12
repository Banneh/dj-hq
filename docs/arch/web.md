# web/: the shell and the pages

Verified at 6e9735b, 2026-12-11.

Conventions and "adding a page": [../../web/AGENTS.md](../../web/AGENTS.md).

## Files

| File | Responsibility / entry points |
| --- | --- |
| `index.html` | layout shell (the loading line `#boot`, sidebar with the status line `#sb-status` and the rail's `#btn-plstatus`, page head with `#ph-actions`/`#ph-tools` and the narrow window's strip `#ph-strip`, `#page-body`, `#player`, `#toast`) and the script order; ends with `boot()` |
| `app.js` | shell: `DATA`, `PAGE`, `PAGES`, `NAV`, `go`, `render`, `api`, `toast`, menus/`modal`/`dialog`/`uiConfirm`, Tasks queue (`qTask`, `qRender` → `qPaint`, `qPanelHtml`, `qRetry`, `qRetryAll`), free downloads (`freeDownload`, `ownFetch`, `dlStopAll`), release-card lookup (`buyLookupRun`), link search card (`bandcampRun`; `bcRows` puts the run's links, dates and suggestions into the rows), history/Undo (`undoAction`, `openHistory`, `undoChip`), switching and removing a playlist (`selectLibrary`, `removeLibrary(id)`: the confirmation says what goes), playlist refresh (`refreshPlaylist` → `refreshRun`) and its per-library status (`FRESH`, `plStatus`, `paintStatus`, the "Playlist status" popover `plStatusPop`), theme/lang, updates (`checkForUpdates`, `checkGithub` → `latestRelease` over `RELEASES_APIS`, `renderUpdate`, the narrow window's `updPop`, `updInstall`), the start (`boot` → `bootLoad` → `bootStart`; `bootRetry` on the load-error screen) |
| `beatport.js` | Beatport links: `beatportRun` (after a refresh, `POST /api/beatport/start`), `bpFollow` (Tasks row, `GET /api/beatport/progress`), `bpShow` (a rescan once nothing is mid-action), `beatportReject`. ⋯ > Search on Beatport only opens the browser (`rowMenu`) |
| `i18n.js` | `I18N.add/init`, `t`, `th`, `tn`, `tnh`, `errText`, `errHtml`, `errLine` |
| `lang/{en,pl}/<area>.js` | one `I18N.add(lang, area, {...})` each; areas: common, err, app, player, welcome, setup, tags, playlist, playlists, likes, inbox, extras, collection, keys, workthrough, names, prepare, backups, rb, settings, config, discover, guide, tour, news, demo, shortcuts, sync, notices, proposals, beatport |
| `shortcuts.js` | `KB_DEF` (all rebindable keys), `kbIs/kbFind/kbNote`, `kbUndo` (the system's undo key, by the layout's Z), `kbTell` (→ `POST /api/sc/keys`), Settings editor `openShortcuts`, `kbSettingsCard` |
| `addons.js` | `window.addonUI` (extension UI injection, [ARCHITECTURE §5](../ARCHITECTURE.md#5-host-api-for-extensions)), `loadAddonUI`, access key card (`accessSettingsCard`, `accessUnlock/CheckNow/Remove/Restart`, the key's computers: `accessDevicesLoad`, `accessDeactivate`; the key turned off: `accessTurnedOff`, and `accessOffShow` at the start after its reload) |
| `player.js` | bottom player bar: `playFile`, `togglePlay`, `plSetQueue`, `plStep`, `plMediaKeys`; local files via `/api/file`, SoundCloud via Discover |
| `sync.js` | the whole sync UI (`syncBoot`, `syncSettingsCard`, wizard, `syncReview`) ; map in [sync/ui.md](sync/ui.md) |
| `rbsave.js` | changes waiting for rekordbox: the note on every page (`rbNotice`, `rbNoteHtml` in `safetyNotesHtml`, event `djhq:notice`; while something waits it reads the status after 3 s and then every 15 s, `rbPoll`) and the dialog that saves or drops them (`openRbSave`); strings area `rb` in `lang/{en,pl}/rekordbox.js` |
| `notices.js` + `notices.css` | the Notifications panel behind the bell `#btn-notices`: `ntToggle`, `ntShow`, badge `ntSync`, finished tasks `ntTask`, `noticeAct`; below |
| `guide.js` / `tour.js` / `demo.js` / `news.js` | `?` Guide panel (`GUIDES`), guided tour on sample data (`demo.js`), What's new (`NEWS`, `maybeShowNews`) |
| `pages/playlist.js` | `PAGES.missing/have/all/new`: track rows, link buttons (`linkBtn`, `freeDlItem`, `linkBadge`), a missing track without a link (`noLinkState`: the No link chip, `noLinkLine` above its list and `noLinkNote` in the row all go by it), status/row menus, tag runs (`/api/tag`, `/api/art`) |
| `pages/proposals.js` | `PAGES.proposals` (Suggestions): the link search's near misses, each with a link to use (`proposalRows`; the view holds no other); Use this link / Not this track (`prpSay` → `/api/proposals`, Undo `prpUndo`; also the row menu's Wrong link), Bandcamp's embedded player in a card on the body (`bcpOpen`; `bcpClose` also from `playFile`, `scPlayBg` and, when SoundCloud plays, `plModel`) |
| `pages/playlists.js` | `PAGES.playlists`, the Playlists screen: one card per `DATA.libraries` entry (name, link, tags, duplicates, Open `selectLibrary`, Remove `removeLibrary(id)`, disabled for the only one); opened, its counts, destination and link buttons (`stChangeLink(id)`). Counts and duplicates come from `GET /api/libraries` (`plmRead`: on show and when ids or links change; a late older answer is dropped). `noData`: drawn also while the active playlist was never fetched. No `NAV` entry: reached from the switcher (`__manage`), `#btn-playlists`, `libraryMenu` and `stPlaylistControls` |
| `pages/rblib.js` | `PAGES.rblib`, the rekordbox page (sidebar, Crate group): rekordbox's library read only. Tree of folders and playlists (`rblTree`, folders fold with `rblFold`, kept in `RBL_SHUT`), My Tag under it (`rblTags`), and on the right the chosen node (`rblDetail`): a playlist's tracks matched to collection files (`rblTracks`), an intelligent playlist's rules as sentences (`rblSmart`, `rblRule`, `rblValue`), a folder's children. Reads `POST /api/rblib` `{op: "tree"}` on show and on Read again (`rblRead`), `{op: "list", id}` when a playlist is chosen (`rblReadList`: only the newest answer is drawn). `noData`. Strings: area `rblib` |
| `pages/extras.js` | `PAGES.collection` (Collection): `loadCollection` (only the newest read writes `COLL`), `exRow`, the edit form (`EDIT_ID` = 'x' + the file's name, `exEditFile`; `exKeepDraft` keeps what is typed through redraws), `openFind` (opens with the saved answer of Find all when the row has one), `markNoSc`, `coDelete`, `findAll` (its toast offers Show: `coShowDecide`, the state rail's To decide), `coPlaylists` (a row's found track, or the Find all look: Choose / Confirm / Search again) |
| `pages/inbox.js` | `PAGES.inbox` (Downloads): `loadInbox`, `inboxMove`, `inboxMoveAll`, `ibFind`, `ibSetHidden` |
| `pages/prepare.js` | `PAGES.prepare`: device (`ppSetDevice`), five steps in order (`ppStepsHtml`, focus `ppFocusStep`), after a check that failed, until one works (`ppUnchecked`): steps 1 to 4 say Not checked, a filled list is marked as the previous check's and the empty list's panel (`ppStateHtml`) is not drawn; the files needing attention (`ppAttention`, one row per file, this playlist's and `DATA.loose`; its length is the sidebar count), More actions in the page head (`ppMore`); names (`ppNames`), tags (`ppTag`) and rename (`ppRename`) cover files in no playlist, convert only the playlist's; convert (`ppConvert`, `ppConvertAsk`: the originals are always kept, report `ppConvOutHtml` with Undo conversion; after a failed request only the run with this attempt's id counts, `ppConvAfter`; an earlier run's report only behind Show the last report; the running count changes in place, `ppJobPaint`; once nothing is left to convert the focus goes to the next step), `exportXml`, `ppCueFix` |
| `pages/backups.js` | Restore originals (`openBackups(run)`, from More actions, a conversion's report and Settings › Backups): the kept originals per playlist and conversion, Undo of one (`bkUndo`) or of a conversion (`bkUndoAll`) |
| `pages/discover.js` | `PAGES.discover`: `dcShow/dcHide` (→ `/api/sc/show|hide|bounds`), `dcPoll` (`/api/sc/status`; only a status `scStatusOk` accepts is taken whole, `scTake`; from any other that has the player's part (`scPlayerOk`: the session is unavailable) only `now`, `url`, `start` and `captcha` are taken, `scTakePlayer`, so the bars follow SoundCloud and the account stays; the app's start and `scCheckSession` send `{wait: true}`; `scWho` names the account), sign-out `scSignOut` / `scCheckSession` (a confirmed sign-out moves `DC.outGen`, so an older poll is dropped), bar `scBarModel`, `dcKey`, `scAddUrl`, `dcLike` (on a Likes library a track the account certainly no longer likes gets Add again, `dcIn`); the remove key `dcRemoveLive` → `dcSet` (sends `playing`; on a Likes library it leaves to the server whether the track is liked); Remove from a list (Your Likes, a track row's ⋯ menu, `rowMenu` in `pages/playlist.js`) is `scRemoveUrl` → `dcSet` on the active playlist; whose toast offers Undo (on Discover in the bar's message line, `dcToast` with an action, `dcMsgAct`, since the native view covers toasts): `dcUndoRemove` (puts the track back at `at`, without a like; only for the account that removed it, and only for `DC_UNDO_MS` after the removal, button and key alike; a failed Undo is offered again for `DC_UNDO_MS`, `dcUndoOffer`), also on the system's undo key Mod+Z (`dcUndoKey`, reserved, no shortcut of its own; never while typing in a field; the SoundCloud page lets go of it when the offer ends, `dcUndoTell` → `/api/sc/undokey`); each button undoes only the removal it shows (`DC.undo.id`); any other SoundCloud write that changed something, or another account, drops the offer and hides its toast (`dcUndoDrop`) |
| `pages/likes.js` | `PAGES.likes`: `loadLikes` (`/api/sc/likes`; each read is bound to the account `scWho` names, `lkList` shows only that account's list, `lkForget` on a change of account or a removal made on another page), `lkAdd`, `lkRemove` (→ `scRemoveUrl`) where Add stood; a list keeps the library it was read for (`LIKES.lib`): Add and Remove show only while that one is active, and showing the page reads again otherwise; a removal or its Undo made on the page changes the row in place (`lkChanged`) while the list is read again |
| `pages/keys.js` + `cues.js` + `cuesuggest.js` + `phrases.js` + `deckloop.js` | `PAGES.keys` Track analysis ([track-analysis.md](track-analysis.md)); `pages/cuetpl.js` is the cue template editor Settings draws at the end of its Cues card |
| `pages/keysrb.js` | The rekordbox playlists in Track analysis' list filter ([track-analysis.md](track-analysis.md#rekordbox-playlists-in-the-lists-filter)): `krbGroupHtml` is the menu's last group (`kStateMenuHtml` in `pages/keys.js`), `kSetState` the filter's setter (a state or `pl:<id>`), `krbEntries`/`krbRow`/`krbState` the list's content, `krbFix`/`krbAfter`/`krbShow` the hooks `pages/keys.js` calls (each guarded by `typeof`); reads through `POST /api/rblib` (`tree`, `list`); state in `KRB`, the chosen playlist in localStorage `djhq.keys.rbpl`; strings `lang/*/keysrb.js` (area `krb`) |
| `pages/settings.js` | `PAGES.settings`: every card (`stCollectionCard`, rekordbox `stRbx*`, AIFF `stAiff*`, …), `plSettingsDialog`, the playlist's link as it is shown (`plLinkText`, `plLinkHtml`: a share link's secret reads `s-…`), `stChangeLink(id)` / `stSetLink`; each setting's own save line (`stTracked`, `ST_SAVES` by setting, typed drafts in `ST_DRAFT` kept through redraws, a save settles only the draft it was for, `stDraftSaved`, and its Saved line names the saved value while a newer one waits, `stSavePaint`); hosts extension cards via `addonCards(group)`; the Cues card ends with the cue template editor (`ctplHtml`, `pages/cuetpl.js`) |
| `pages/welcome.js` / `setup.js` | `PAGES.welcome` (no library yet, `uiAddLibrary`), `PAGES.setup` ("Before we start") |
| `pages/config.js` | export/import dialogs (`cfExport`, `cfImport`, `cfProbe`, `cfApply`) |
| `pages/names.js` / `checkfile.js` / `workthrough.js` | dialogs: Check names (`openCheckNames`, over the playlist's tracks and `DATA.loose`; `opts.files` = only tracks with a file; a start that is not listed says so in a toast), Check file (`openCheckMatch`), Work through (`openWorkThrough`) |

## The shell in detail

- **app.js**: `DATA` (last view; every mutating call returns a fresh one — assign `DATA = v; render()`),
  `PAGE`, `Q` (search), `PAGES` (page contract documented at the top of app.js: title, sub, actions, tools,
  body(q), search, after, onShow, onHide, place, placeBack, onCover, toast, noData), `NAV` (sidebar entries; label keys
  `app.nav.*`, `when`, `count`, `kind`), `go(page)` (remembers the page Settings was opened from, `SET_FROM`; `backHtml` draws the button back; the direct return to a page restores its scroll, and what its `place()` read, through `placeBack`), `render()`, `api(path, body?)` (POST when body given;
  throws Error with `.code/.vars` on `{error}`), `toast(msg, isErr, ms, action)`, `undoAction(refs, done)` (toast
  Undo button; `done` is said instead of "Undone" when the refs are only a part, as after a mixed `tagToast`), `undoRefs`, `openHistory`, `undoChip(last_undo)`, `revealItem(path)` (null unless
  `DATA.can_reveal`), `tagOne`, `showMenu`, `showPopover`, `modal`, `dialog`, `uiConfirm`, Tasks panel
  `qTask`/`qRender` (paints coalesced per frame; `qPaint` replaces only changed rows, keeps scroll)/`qRetryAll`, icons: `PATHS` (lucide paths) + `icon(name, cls)` + `I.<name>` proxy, helpers `$`, `esc`,
  `shortPath`, `fileNameHtml`, `fullPathHtml` (a file value in a dialog: name, folder, the whole value on
  demand; `fpToggle`, `fpFit`), `badge`, `noteHtml`, `emptyHtml`, `spin`.
- **Notifications** (notices.js; the list is `src/notices.ts`): `ntToggle` opens `.menu.ntpanel`, of the
  Tasks panel's family (`.q-*` classes), reads `GET /api/notices` with plain `fetch` (no busy count), then
  marks it read; what was unread says "new" while the panel is open. The badge comes from `DATA.notices`
  (`ntSync` in every `render()` that shows the header, only a newer `rev`; `refreshRun` also hands its answer to
  `ntKnow`, for a refresh that redraws nothing). A row's words are `notices.kind.<kind>.title` /
  `.text` (`ntWords`), else the entry's own `vars.label` / `vars.result` (a finished task, posted by `qTask`
  through `ntTask`). An item with `lib` (the playlist's uid, found in `DATA.libraries`) and `find` opens that playlist and searches
  All tracks (`ntGo`) for the current title of the row with the item's `track` id, for `find` without one;
  `noticeAct(kind, {label, run})` gives a kind's rows a button. The top of the file says how to add a source.
- **A track gone from SoundCloud** (a row with `gone`, pages/playlist.js): a tag in `trackRow`, a cover that
  opens nothing (`artHtml`), and in `rowMenu` its link and Forget (`forgetGone` → `POST /api/gone/forget`)
  in place of `scMenuItems`. A refresh that finds new ones says so in one toast (`refreshRun`).
- **Layers** (app.js): menus, popovers and the Tasks and Notifications panels share `placeLayer` (inside the window with 8 px
  to spare, the side with more room, one scroll list with edge strips, `layerEdges`); a menu has the menu
  keys (arrows, Home/End, Tab out, Esc back to its button) in one captured `keydown` listener, and items may
  carry `detail` lines and an `aria` name; a `checked` item is a radio of a set, with `toggle: true` an
  option of its own (`menuitemcheckbox`). `modal` keeps a stack (`MODALS`, `topOverlay`): Esc and the Tab
  trap act on the top dialog only, the dialog is named by its heading (`dlgName`), and on closing the focus
  goes back to the opener, found again after a redraw by `relocate`/`layerLoc` (same id, same onclick, same
  row). The trap goes through `tabStops` in `tabOrder` (a `<details>` summary is a stop, open or closed, a
  radio group one stop, the groups picked in one pass: SYN-review-many times Tab over 1000 differences) with
  `tabNext`, both ways, also from an element that is no stop. A dialog with its
  own keys on the document (Check names, Check file, Work through) asks `layerOwns(dlg)` first, so a
  confirmation or a menu over it gets Enter and Esc alone.
- **Collection page**: web/pages/extras.js (`PAGES.collection`, `COLL` = last /api/collection/view,
  `loadCollection({quiet})`, rows `exRow`, `openFind`, `markNoSc`, `coDelete` (the dialog closes on Delete; the names stay in `CO_DELETING`, rows busy, inert, with no edit form, and left out of `coSpares`, until the answer and the new read), `findAll`; a file in no playlist is tagged (`coTagItems`) and renamed (`openRename`) from its row, and its Check name opens at it (`coCheckName`, which reads the page's view again when it lags behind COLL)); strings
  `coll.*` in lang/*/collection.js and `extras.*` in lang/*/extras.js. After an Undo the shell reloads
  COLL if present.
- **player.js**: `PLAYER` state, `playFile(path, label, sub)`, `playBtn`, `togglePlay`, `stopPlayer`,
  `plSeekTo(secs)`; local files via `/api/file?path=`, SoundCloud via the Discover view. Queue for files:
  `plSetQueue({paths, info(p), open(p)})` (a page hands its list over), `plStep(±1)`, `plQueueMenu`,
  `plMediaKeys` (system media keys); Alt+←/→ prev/next, Alt+↑ or right-click on the bar = queue menu.
- **i18n.js**: `I18N.add(lang, area, obj)` (nested → dotted keys; `{one,few,many,other}` = plural),
  `t(key, vars)` (plain), `th` (safe html, only `<b><i><kbd><br>`), `tn/tnh(key, n, vars)` (plural),
  `I18N.num/time/date/list/bytes`, `I18N.has`, `I18N.lang`; errors: `errText(e, area)`, `errHtml`,
  `errLine(item)` look up `<area>.code.<code>`, `err.<code>`, `config.code.*`, falling back
  to the English text. Never call `t()` at a script's top level.
- **shortcuts.js**: `KB_DEF` (id, default combo `'Alt+Shift+KeyL'` = mods + `e.code`, ctx), user keys in
  `PREFS.keys`, `kbIs/kbFind/kbNote` for handlers, `kbText/kbKbd` for hints (`{k_cue_loop}` in any dictionary
  string), the Settings editor (piano for note letters, swap on clash). New key? add it to `KB_DEF`, never
  hard-code `e.key`. An action added to an existing group gets `late: true`: `kbGet` gives it no key ('') while a
  key saved for another action in an overlapping place is its default (`kbTaken`), and `kbSave` reads the map
  again so it gets its default once that key is free.
