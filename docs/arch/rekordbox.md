# src/rekordbox.ts: the master.db bridge

Verified at 2b572b2, 2026-12-06.

master.db is SQLCipher-encrypted; driver `better-sqlite3-multiple-ciphers` loaded lazily (`loadDriver`,
null if missing), key de-obfuscated by `dbKey()`. `masterDbPath()` (the default place, or the moved database
below; `DJHQ_RB_DB` override when unpackaged), `openDb(readonly)` (readers open read-only), `checkSchema` (djmdContent columns). Writes only with the connection switch on (below) and while rekordbox isn't
running (`runningState`), after `backupMaster()` once per session and per database path (`<data>/rekordbox-backups/`, keep 5; a sweep
takes it only when `mightWrite`; `BACKED_UP_SESSION` / `BACKED_UP_PL` hold the path they backed up, so a moved
database takes a new backup before its first write). Each backup has a sidecar `<stamp>-master.db.src` with the
path of the database it was copied from (UTF-8, no newline), written BEFORE the copy is published (`-wal` / `-shm` /
the playlist file next, `master.db` last as `<stamp>-master.db.tmp` renamed at the end; a failure removes every file made
for that stamp, so a copy never shows without its record); a backup without a sidecar (an older version) counts as made
from the default place. `latestBackup(forPath)` is the newest backup of that database (default: the one in use;
`samePath` compares: case-insensitive and `\`-normalized on Windows, exact elsewhere), so `restoreBackup` and
the status's `backup` (what shows Restore) never offer another database's backup. `restoreBackup(shown)` restores exactly what the Settings card showed: op `restore` carries `backup` (the status's `backup`)
and `db_path` (its `db_path`), and `stRbxRestore` reads both before the confirmation. No other form exists. A `db_path` that is not a non-empty
absolute string is `bad_request`; a `backup` that is not a plain `*-master.db` name of a file in `<data>/rekordbox-backups` is `rb_no_backup`; a folder of `db_path`
that is gone is `rb_db_away` (connect the drive; nothing is written); `masterDbPath()` or the backup's recorded source (`sourceOf`, else the default place) that is not that `db_path` is
`rb_restore_changed` (nothing written). The same check runs again after the close check (`assertWritable`), and from then on nothing is
looked up again: `master.db`, its `-wal` / `-shm` and `masterPlaylists6.xml` are all written to the folder of that one `db_path`, so a drive that goes
meanwhile never sends a write to the default place (when the folder is gone during the writes the answer is `rb_db_away`). The named backup is
restored even if a newer one appeared meanwhile. It writes only a file named
`master.db` (else `rb_db_unreadable`): an existing one is replaced as it is, so a damaged one comes back too (the Settings button already
asks first); a missing one is made again only when its folder exists (else `rb_db_away`, no folder is made). Every file (master.db, then the
backup's `-wal` / `-shm` when it has them, then `masterPlaylists6.xml`) is first copied to `<name>.djhq-restore.tmp` in the database's own
folder, so a full drive (`ENOSPC`, answer `rb_restore_no_space`) or a drive that goes meanwhile (`rb_db_away`) replaces nothing and every temp
file is removed. Only then each is renamed into place (master.db first; a `-wal` / `-shm` the backup lacks is deleted from the folder; the
playlist file last). The answer is `{ restored }` only when the folder is still there and `master.db` is a file after the renames: the final check
is `rb_db_away` when the folder is gone, else `rb_db_missing`. After a refusal the card loads its status again. `backupMaster` takes the playlist file from the folder of the database it copies. `runningState()` → true/false/null (check failed); `assertWritable()` guards every write
(codes `rb_off`, `rb_running`, `rb_check_failed`). `addPaths` = INSERT into `djmdContent` (pyrekordbox add_content
fields, `djmdDevice`, `djmdMenuItems` usn); `renamePaths` = UPDATE FolderPath, FileNameL; `refreshRows` =
UPDATE FileType, FileSize, SampleRate, BitDepth (the last two from `dur_cache`, where the columns exist; a
row that says it already is left). All three find a row through `rowPath` (`pathForms`: as is, NFC, NFD,
Windows forward slashes). `renamePaths` and `refreshRows` write nothing for a file that is not there: it is
dropped, or kept in the queue (`away`) while its folder is missing too. `applyKey` (the four key pragmas) is exported for `openDb` and the tests;
`DJHQ_TEST_RB_RUNNING` (yes|no|unknown, unpackaged only) stands in for the process check.

Finding the database (`resolveMasterDb`, pure: files are read through the `env` it gets, and it uses `path.win32`
when `env.platform` is `win32`, so the suite tests Windows on any OS). The default place is
`~/Library/Pioneer/rekordbox/master.db` (macOS and any other platform) or `%APPDATA%\Pioneer\rekordbox\master.db`.
`db-path` in rekordbox's agent options file (`<home>/Library/Application Support/Pioneer/rekordboxAgent/storage/options.json`,
on Windows `%APPDATA%\Pioneer\rekordboxAgent\storage\options.json`) is the full path of the database file, as
pyrekordbox reads it; the JSON holds `"options": [["db-path", "<value>"], …]` or `"options": {"db-path": "<value>"}`.
A set `db-path` is always the database in use, plugged in or not, in four rules. First, a missing options file, unreadable text,
broken JSON, no `db-path`, or a value that is not a non-empty absolute string gives the default place with `moved: false`. Second, the target is
the value when its name is `master.db` (any letter case), else the value with `master.db` appended (a folder; so a value naming a `.wav` gives
`song.wav/master.db`, and Restore can never write the audio file); Windows takes `/` for `\`. Third, a target that is the default place
(`samePath`) is the default with `moved: false`. Fourth, any other target is `moved: true`, and also `away: true` when neither the file
nor its folder is there (the database's drive is not connected, also when the database sat at the root of the drive). A deleted `master.db` whose folder
is still there is therefore still the database in use (its backup shows and Restore makes the file again there). No rule turns a set `db-path`
into the default place unless it names it, because that would send a Restore to the wrong database. `status` resolves once (`resolved()`),
so its `db_path` and `backup` always belong together; it adds `db_away` (`away`) and then `backup` is null, so a backup of the default
place is never offered for a database whose drive is gone. The Settings card (`stRbxCard`) names that path (`settings.rbx.dbAway`) and has no
Restore button; the confirmation of `stRbxRestore` names the file it will overwrite (`db_path` of the status it showed). `resolved()` adds the real
`env` and reads the options text through a cache keyed by the file's mtime and size (`masterStamp` asks often);
with `DJHQ_RB_DB` set (unpackaged only) nothing real is read: no options file, no home folder, `moved` false. The
location and format of the options file and the name `datafile.edb` below are taken from pyrekordbox and Pioneer
support and are **unverified on a real install**.

`detect` (op `detect`, the first-run wizard; reads only) answers `{supported: false}` on any platform but macOS and
Windows, before anything is read; else `{supported: true, driver, db_found, db_path, db_moved, rb5, running, folders}`.
`rb5` = no master.db found and a `datafile.edb` (rekordbox 5's library) in the folder of the default master.db
(with `DJHQ_RB_DB`: next to that file). `running` = `runningState()` once the database is found, else false.
`folders` = `proposeFolders` over the paths of `readCollection()` when the driver loads and the database is found,
else `[]`. `proposeFolders(paths, env)` is pure too: each track's folder belongs to a top folder (home plus one
level; on macOS `/Volumes/<name>` plus one level; on Windows the drive plus one level; else the first level),
a group is offered as the deepest folder holding all its folders (`files` = its tracks), gone folders
(`env.exists`) are dropped, biggest first then by path, five at most. Windows paths are compared without regard
to letter case and the casing of the group's first track is shown.

**The switch off: nothing is written.** `mustBeOn()` (synchronous, throws `rb_off`) sits at the lowest common
points, so a writer added later is covered too: `openDb` for a writable open of the database in use (DJ HQ's sync
copy is another file and stays writable), `replaceFile` (the .EXT analysis files), `xmlSave`
(masterPlaylists6.xml), and `assertWritable`, which every writer passes before a backup or a file copy and which
asks again after the process list, since the switch can change meanwhile (`sweepNow` asks `stillOn` again the same
way). Off and on again is still off for what was asked before: `mustBeOn` also refuses once `core.rbOffs()` differs
from the count the work was asked at (`core.rbAsked`, an AsyncLocalStorage the server sets as a POST comes in, so it
holds through the wait in the queue; a write function called without one, and each timer's round, takes the count as
it starts). No writer takes the count as a parameter. The ways in, all of them: the waiting files (op `flush`, the background `sweep`, what op `set` on and op
`analysis` schedule), op `add`, op `restore`, /api/track/rb-write and /api/sets/cues (`writeCues`; `setMemoryCues`
keeps a draft instead and answers `off: true`), /api/track/phrases (`writePhrases`), /api/rblib/edit and
/api/sets/export (`editPlaylists`, `markComments`) and /api/undo of `rbcues`, `rbphrases`, `rbcomment` and `rbpl`
(a refused line stays, to be undone once the switch is on). Reading is never refused. The XML files DJ HQ exports
or rewrites are not the database and don't ask. Tested by `npm run test:rb-off`.

**A rekordbox started while a write is on its way.** `assertWritable` looks first; a backup of a large database takes
a while after it, so `openDb` looks again (`stillClosed`, synchronous) when it has a writable open of the database in
use, `replaceFile` before it writes an .EXT and `restoreBackup` between its copies and its renames. Every change then runs in `underLock` (`BEGIN IMMEDIATE`, the checks inside), so a database
someone else is writing answers `rb_running` with nothing changed, and what waits stays queued (a background sweep
holds it, as when rekordbox was open at the first look). Only the take-back of
a playlist edit that failed its own check skips the second look. What is left: a rekordbox started in the moment
between that look and the write. For the database its own lock keeps the two writes apart, but it may have read the
rows before the change; for the .EXT and masterPlaylists6.xml and a restore's renames there is no lock.

**The switch off: rekordbox's files are only copied, never opened.** Even a read-only open of a WAL database makes
or changes `master.db-wal` and `-shm`, so `openDb` answers a read of the database in use with `ownCopy()`, DJ HQ's
copy in `<data>/rekordbox-sync/` (`copyMaster`: plain file copies of master.db and its WAL, folded in on the copy;
a clone where the drive allows it). With sync off the copy is made again whenever master.db or its WAL changed, so
reads are as current as the database and the page says "live"; with sync on it follows the chosen interval. While
rekordbox is in the middle of writing, the last copy stays; with none yet, the read fails with what stood in the way.

Queue, wired in `init()`: `queueAdd(p, from, replaced)` (`core.setRbHook`: a file moved in; `from` = where it was in
Downloads, queued as a rename too; `replaced` = the move took another file away from `p`), `queueRename` (`setRbRenameHook`; also conversions and their undo via
`core.rbFollow`), `queueChanged` (`setRbChangeHook`: rewritten under its own name), `queueBack`
(`setRbBackHook`: a move undone; when the file it had replaced is back at the path, the row there is that
file's and stays, unless the row is the moved file's own: `queueAdd` answered at the move that rekordbox had nothing
there, or a write brought or added the row (`core.rbOwnRow`). The history line keeps that as `rb_own`, and
the row goes back with the moved file). Persisted in `settings.rekordbox.pending`/`renames`/`changed`;
`scheduleSweep` → `sweep(manual, confirm)` (renames, adds, `dropKnown`: a path rekordbox has leaves
`pending`, then `refreshRows` of changed and renamed paths;
what failed stays queued; errors `rb_off`, `rb_running`, `rb_check_failed`, `rb_plan_changed`; one at a
time, a manual one waits). A rename or an undone move of a path in `pending` is queued too unless rekordbox
certainly lacks that path (`absent`: its database as it is now has no row; DJ HQ's sync copy of an earlier
state, told by `masterStamp`, never says so). A sweep or `addOne` that changed a path saves it to `changed`
before it goes on.

A waiting rename is `Rename {from, to, via?, taken?, settled?, maybe?}`: `via` = names the file had on the way, where the row
may have appeared meanwhile (imported by hand), found by `renameRow`; `taken` = a row at `to` may be another
file's, so that name never joins `via`; `settled` = another file was moved in at `to`, so the row goes there and no further;
`maybe` = it waits only in case rekordbox has a row for it (`doubt`, also when an older copy shows one), and
`recheck` (each `status` and each new
sync copy) drops it once the database says no. `settings.rekordbox.others` = the paths in `pending` where a row
may be another file's. That is (`mayBeOthers`): a mark acts there (`markAt`), a row is really seen there, or
another waiting rename ends there. A copy that may be old, or a database that can't be read, says nothing about a
row it doesn't show.

**Replaced files.** `settings.rekordbox.replaced` is a list of marks `{row, file, n}` (an older list of paths is
still read, `marks`). `queueAdd` marks the path (`mark`) when the move took a file away from it and rekordbox
may have that file's row there: unless it certainly has none and no waiting rename ends there. `file` is where
the moved-in file is now: `queueRename` takes it on, and the mark acts only while it is `row`, so a rename undone
brings it back. `n` counts the moves that replaced a file there one over the other; `queueBack` takes off one
(`unmark`). A mark waits for nothing (no notice) and survives an empty queue. With "Don't add them" the new file
never gets a row of its own, so while a mark acts `queueRename` and `queueBack` leave the row there alone
(`leftBehind`; also `queueBack` of a second replacement, which brings the first moved-in file back and gives it
no row). A mark also goes when a write added the path or renamed a row onto it (not a `settled` rename, which
brings the replaced file's own row), on `addOne` for the path, and in `recheck` once rekordbox certainly has no
row there and no rename waits to bring one. `addOne` first moves a row that waits to come to
the path, then drops what waited for it and refreshes the row (a failed rename adds no second row and stays
queued, a failed refresh leaves the path in `changed`). `queueChanged` queues nothing when the row already says what the file
is (`rowState`), and a file back under its old name stays in `changed` when the row says something else
(`backAt`). Both read the rows once per database state (`rowsNow`). `settings.rekordbox.before` keeps a changed
file's stamp from before: back at it (an Undo), the file leaves `changed`.

**Held and new tracks.** An automatic sweep that finds rekordbox open sets `settings.rekordbox.held`; while
set only a manual flush writes (also after a restart). It goes after a sweep that didn't throw, or when the
queue is empty. `settings.rekordbox.analysis` ("add" | "skip" | absent = ask, because rekordbox's auto
analysis may change a new track's key, grid and cues): an automatic sweep adds tracks only with "add" and
writes nothing, not even a backup, when nothing else waits; with "skip" `queueAdd` queues no add, nothing is queued
for a file rekordbox certainly doesn't know (`leftOut`: a download moved in, a rename, a change), what can't be
told waits in doubt (`dropNeedless` takes it out again), and choosing it drops the new tracks
that wait (`dropNew`).
`core.setRbView` puts the view's `rb` `{on, waiting, held, ask, error}`; web/rbsave.js draws it. `core.setRbKnown`
takes `knownCount(paths)` (rows rekordbox has for those files, for a conversion's warning; reads only, also with the switch off). `op(data)` (POST
/api/rekordbox): status|set|plan|flush|discard|analysis|add|new_files|queue_new|restore|sync_set|sync|detect (`plan` adds
`{stamp, items: [{kind: path|add|file, name, path, from?, what: write|there|unknown|gone|format}], more,
new_tracks, error}`, `stamp` = hash of the three lists, `new_tracks` counted over the whole list; `flush
{stamp?, adds?, remember?}`, where a `stamp` with new tracks needs `adds` unless "add" is stored
(`rb_plan_changed`); `discard {stamp}`); `add` = `addOne(path)` (codes `rb_add_gone`,
`rb_add_format`). Prepare's rekordbox step: `new_files {paths}` answers `{paths, unreadable}`, the request's
collection files rekordbox can take, has no row for and no rename brings one to (reads only, also with the switch
off); `queue_new {paths}` (`rb_off` when off) puts exactly those into the queue, also with "skip" (the user asked
for them), and sweeps nothing: the Save window writes. Cues: `writeCues` / `undoCues` (a loop: whole-ms InMsec / OutMsec, frames floor(ms*150/1000), CueMicrosec 0, `BeatLoopSize` N*65536+1 for 8, 16, 32 or 64 beats of the PQTZ grid, else 0: `beatLoopSize`, `gridOf`; the Undo record keeps the inserted rows as written and the track's cues after the write, and `undoCues` refuses the whole Undo with `undo_cues_changed` unless the database itself still says both); phrases: `writePhrases` / `undoPhrases` (ANLZ .EXT via
phrases.ts; `writePhrases` takes the .EXT from the database itself at the moment of writing, never from the sync copy, and answers `rb_phrases_changed` when the copy the page read has another row or analysis path for the file). Tables touched: djmdContent, djmdDevice, djmdMenuItems, djmdCue. Comments: `markComments` / `undoComments` (a set's export with marked alternatives): Undo puts back every comment
still as written, leaves the others and then throws `undo_comments_left` with their file names, so the history line
stays to be undone; what went back leaves the record, so it is not touched again (the next Undo of that line, `HistEntry.named`, closes it with the changed ones left as they are, so
older lines can be undone); a comment already as before counts as back. `analysis()` reads
djmdContent ⨝ djmdKey for the Keys page (key ScaleName, BPM/100 and `cues`, the number of djmdCue rows of kinds DJ HQ models (memory 0, hot cues A-H) that are not deleted, counted in one grouped query, by `core.rbPathKey(FolderPath)`; on macOS paths are compared in NFC), cached by
master.db size+mtime. Periodic sync (`settings.rekordbox.sync_min` 1|5|15|30): `syncNow` copies master.db
with master.db-wal to `<data>/rekordbox-sync/master.db` (checkpoint on the copy; skipped while a -journal
has data or either file changed during the copy); every read (`analysis`, `trackInfo`) goes through
`readPath()`, which (the switch on; off: above) uses the copy only when its sidecar `<data>/rekordbox-sync/master.db.src` names the database
in use (else master.db itself; a copy without a sidecar is never read, and `syncNow` copies again when the sidecar is missing or the source path
changed; `syncNow` removes the old sidecar before it puts the new copy in place and writes the new one after); `afterWrite()` refreshes the copy. `trackInfo(p, hint)` also lists `others`: the same
recording under other paths, with their cues ("Take these cues"). Keys page polls status (`kRbWatch`) and
reloads on a new `sync.n`.

**Library read.** `readLibrary()`, `readPlaylist(id)` and `readCollection(only?, file?)` (the rekordbox page, `src/rblibrary.ts`, POST
/api/rblib) read djmdPlaylist, djmdSongPlaylist, djmdMyTag, djmdSongMyTag, djmdColor and, for a playlist's
tracks, djmdContent with djmdArtist and djmdKey. Read only, through `openDb(true, readPath())` (`readCollection`'s
`file` names another database, see the Set builder's export below): never
`assertWritable`, never `backupMaster`, so it works while rekordbox runs. Each table's columns are checked with
`PRAGMA table_info`; a table or column this rekordbox lacks goes into `missing` and its part is empty. The cache
(`LIB`) is named by the read file's size+mtime and, when master.db itself is read, its `-wal` size+mtime too
(unlike `analysis()`, which would miss a change that is only in the WAL). `cloud` is true when any of the five
tables has a row with `usn` set or `rb_local_synced = 1` (traces of Cloud Library Sync; `cloudTraces(db)`; the page only notes it).
`readPlaylist` rows carry `sid` (the `djmdSongPlaylist.ID`) and the answer a `ver` (sha1 of the sid order); `readLibrary` has `ver`
(sha1 of every node's ID, ParentID, Seq, Name, Attribute), `collection: {n, orphans}` and `schema` (the write columns of
`PL_NEEDED`/`SONGPL_NEEDED` and the update counter are all there). `readCollection` is every non-deleted `djmdContent` row
with `in_pl`, the number of playlists it is in; every row of `readPlaylist` and `readCollection` also carries `cues`, how many hot and memory cues
rekordbox has for the track (`cueCounts`, the one grouped query over djmdCue that `analysis()` shares; the rekordbox page's "Without cues" filter tests it); only normal playlists count (`Attribute` 0, not deleted, not `100000`/`200000`;
intelligent playlists and rekordbox's own lists don't), and "In no playlist" is `in_pl` 0 (`orphans: null` when the playlist
tables can't say).

**A set of the Set builder** (`POST /api/sets/export` → `setbuilder.exportSet`) is written by the playlist edits below: a
`create` on the top level (the set's name, else " 2", " 3"), then an `add` of its tracks in the order of the chosen mode
(`setbuilder.exportOrder`: main tracks alone, with each slot's alternatives under its main track, or with all
alternatives at the end; only the order differs, no track property is written), mapped to
ContentIDs through `readCollection` and `core.rbPathKey`. That one read is of master.db itself (`masterDbPath()`), not
`readPath()`: the ids are written there, and DJ HQ's periodic copy may be minutes old. Repeats and unknown tracks are left out and named. When the add
fails, the empty playlist is taken back with the create's Undo (`set_export_left` when that fails too); the answer carries
both refs, so one Undo removes the playlist.

**Playlist edits.** `editPlaylists(e)` (POST /api/rblib/edit through `rblibrary.edit`; Undo `undoPlaylists`, wired as
`core.setRbLib`, history key `rb:lib`, type `rbpl`, kinds `rb_pl_add|remove|reorder|create|rename|move|delete`) writes
djmdPlaylist, djmdSongPlaylist and `agentRegistry.localUpdateCount`, and edits `masterPlaylists6.xml` next to master.db.
Ops: `add {id, content_ids, at, ver}`, `remove {id, sids, ver}`, `reorder {id, order, ver}` (a permutation of the sids),
`create {parent, name, folder, at?, ver}`, `rename {id, name, ver}`, `move {id, parent, at, ver}` (`at` = the place in the new
level without the moved node), `delete {id, ver}` (a folder takes its whole subtree and their song rows); `ver` is the
tree's or the list's `ver` the page drew (a mismatch refreshes the sync copy and answers `rb_pl_changed`).
- **Guards**, in this order, before anything is written: `assertWritable` (`rb_off`, the connection switch; `rb_running`,
  `rb_check_failed`: refused, never queued, as cue writes are), `rb_schema_changed` (`PL_NEEDED`, `SONGPL_NEEDED`, the update
  counter row), `rb_cloud_sync` (`cloudTraces`), the view's `ver`, then the plan's own: `rb_pl_gone`, `rb_pl_special` (`100000`,
  `200000`, or a folder holding one or a node of another kind), `rb_pl_smart` (intelligent or unknown `Attribute`),
  `rb_pl_name_bad`, `rb_pl_name_taken` (same name and same kind under one parent), `rb_pl_bad_move` (a folder into itself or below),
  `rb_pl_xml_unreadable` (the file is there but is not a flat `<PLAYLISTS>` list of NODE tags), `bad_request`. Duplicates in the
  target and unknown ContentIDs are skipped (`skipped`), not refused.
- **Plan then write.** `planEdit(e, reader)` is pure (no SQL): it answers the row mutations (insert / update only the columns
  that differ / delete), the XML changes and what must hold after. A plan with no mutation answers `unchanged: true`: no backup, no
  usn, no line. Else `backupMaster()` once a session (`BACKED_UP_PL`; it copies masterPlaylists6.xml too as
  `<stamp>-masterPlaylists6.xml`, `restoreBackup` puts both back), then ONE transaction with ONE new update number
  (`localUpdateCount + 1` on every touched row and in the registry). New rows: playlist `ID` = a free random number as text,
  `ImagePath` and `SmartList` NULL, `UUID` v4, statuses 0, `usn` NULL, `rb_local_usn` = the number, `created_at` = `updated_at` =
  `rbNow()`; song rows `ID` and `UUID` two v4 UUIDs. `Seq` of every touched level and `TrackNo` of every touched playlist end as
  1..n; only rows whose value changed get `rb_local_usn` and `updated_at`. A playlist's own row is not touched when only its
  tracks change (its XML `Timestamp` is). `djmdCloudFilterPlaylist` and `contentCue` are never written.
- **The file** is edited as text, every other byte kept: a new `<NODE Id="<hex>" ParentId="<hex or 0>" Attribute Timestamp
  Lib_Type="0" CheckType="0"/>` after the last node, `ParentId` and `Timestamp` set in place, removed nodes cut out with the
  whitespace before them. A playlist without a node gets none (except on create); `Lib_Type="1"` nodes are never edited (`xmlFind`
  takes a node by its Id only when its `Lib_Type` is 0 or missing, since another library type may use the same Id). Written
  after the commit through a temp file and a rename, then read back.
- **Check and put back.** After the commit a new read-only connection checks the planned ContentID order and `TrackNo` /
  `Seq` 1..n of every touched list and level, parents are folders, names unique, `PRAGMA quick_check`; the file read back equals
  what was written. A failure (`rb_pl_verify_failed`, forced in tests by `DJHQ_TEST_RBPL_VERIFY_FAIL=yes`) applies the undo
  record at once and the old file; no history line.
- **Undo** (`PlUndo`: rows deleted whole, rows inserted as written, changed columns before and after, the lists' and levels'
  order right after the write, the XML nodes before and after): refused with `undo_pl_changed` when a touched row, list or level
  differs from the state the edit left, a deleted ID exists again or a node of the file changed, or Undo would leave a row
  without what holds it (`plOrphans`: a folder or playlist the edit made holds something put there since, or the folder or
  playlist a row goes back into is gone); else one transaction under a new
  number (restored rows get it and a new `updated_at`), checked inside it (a failed check rolls it back). The database and
  the playlist file change together: the database is opened and locked before the file is touched, the file is written
  inside the transaction, and any failure after that, the commit too, puts the file back byte for byte.
- **The page's Undo.** Only the rekordbox page's own edits carry `page: 1` in their undo record (`rblibrary.edit(data, {page: true})`,
  set by the route of `/api/rblib/edit`; a Set builder export goes without it). Every tree answer (`tree` and an edit's) has
  `last_undo`: `{key: "rb:lib", at, kind, vars}` of the newest line of `rb:lib` that has an Undo, when the page made it, else
  `null` (`lastUndo` in `src/rblibrary.ts`). It is cleared by undoing it, by a newer line of another writer (an export, marked
  comments), and by a refusal `undo_pl_changed`, which marks the line `stale`; the next edit of the page takes its place. An
  edit that changes nothing logs no line, so the offer stays.

