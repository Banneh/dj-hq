# src/rekordbox.ts: the master.db bridge

Verified at 2b572b2, 2026-12-06.

master.db is SQLCipher-encrypted; driver `better-sqlite3-multiple-ciphers` loaded lazily (`loadDriver`,
null if missing), key de-obfuscated by `dbKey()`. `masterDbPath()` (`DJHQ_RB_DB` override when
unpackaged), `openDb(readonly)` (callers currently open read-write), `checkSchema` (djmdContent columns). Writes only while rekordbox isn't
running (`isRunning`), after `backupMaster()` once per session (`<data>/rekordbox-backups/`, keep 5; a sweep
takes it only when `mightWrite`;
`restoreBackup`). `runningState()` → true/false/null (check failed); `assertClosed()` guards every write
(codes `rb_running`, `rb_check_failed`). `addPaths` = INSERT into `djmdContent` (pyrekordbox add_content
fields, `djmdDevice`, `djmdMenuItems` usn); `renamePaths` = UPDATE FolderPath, FileNameL; `refreshRows` =
UPDATE FileType, FileSize, SampleRate, BitDepth (the last two from `dur_cache`, where the columns exist; a
row that says it already is left). All three find a row through `rowPath` (`pathForms`: as is, NFC, NFD,
Windows forward slashes). `renamePaths` and `refreshRows` write nothing for a file that is not there: it is
dropped, or kept in the queue (`away`) while its folder is missing too. `applyKey` (the four key pragmas) is exported for `openDb` and the tests;
`DJHQ_TEST_RB_RUNNING` (yes|no|unknown, unpackaged only) stands in for the process check.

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
`core.setRbView` puts the view's `rb` `{on, waiting, held, ask, error}`; web/rbsave.js draws it. `op(data)` (POST
/api/rekordbox): status|set|plan|flush|discard|analysis|add|restore|sync_set|sync (`plan` adds
`{stamp, items: [{kind: path|add|file, name, path, from?, what: write|there|unknown|gone|format}], more,
new_tracks, error}`, `stamp` = hash of the three lists, `new_tracks` counted over the whole list; `flush
{stamp?, adds?, remember?}`, where a `stamp` with new tracks needs `adds` unless "add" is stored
(`rb_plan_changed`); `discard {stamp}`); `add` = `addOne(path)` (codes `rb_add_gone`,
`rb_add_format`). Cues: `writeCues` / `undoCues`; phrases: `writePhrases` / `undoPhrases` (ANLZ .EXT via
phrases.ts). Tables touched: djmdContent, djmdDevice, djmdMenuItems, djmdCue. `analysis()` reads
djmdContent ⨝ djmdKey for the Keys page (key ScaleName, BPM/100 by `core.rbPathKey(FolderPath)`; on macOS paths are compared in NFC), cached by
master.db size+mtime. Periodic sync (`settings.rekordbox.sync_min` 1|5|15|30): `syncNow` copies master.db
with master.db-wal to `<data>/rekordbox-sync/master.db` (checkpoint on the copy; skipped while a -journal
has data or either file changed during the copy); every read (`analysis`, `trackInfo`) goes through
`readPath()`; `afterWrite()` refreshes the copy. `trackInfo(p, hint)` also lists `others`: the same
recording under other paths, with their cues ("Take these cues"). Keys page polls status (`kRbWatch`) and
reloads on a new `sync.n`.

**Library read.** `readLibrary()`, `readPlaylist(id)` and `readCollection(only?)` (the rekordbox page, `src/rblibrary.ts`, POST
/api/rblib) read djmdPlaylist, djmdSongPlaylist, djmdMyTag, djmdSongMyTag, djmdColor and, for a playlist's
tracks, djmdContent with djmdArtist and djmdKey. Read only, through `openDb(true, readPath())`: never
`assertClosed`, never `backupMaster`, so it works while rekordbox runs. Each table's columns are checked with
`PRAGMA table_info`; a table or column this rekordbox lacks goes into `missing` and its part is empty. The cache
(`LIB`) is named by the read file's size+mtime and, when master.db itself is read, its `-wal` size+mtime too
(unlike `analysis()`, which would miss a change that is only in the WAL). `cloud` is true when any of the five
tables has a row with `usn` set or `rb_local_synced = 1` (traces of Cloud Library Sync; `cloudTraces(db)`; the page only notes it).
`readPlaylist` rows carry `sid` (the `djmdSongPlaylist.ID`) and the answer a `ver` (sha1 of the sid order); `readLibrary` has `ver`
(sha1 of every node's ID, ParentID, Seq, Name, Attribute), `collection: {n, orphans}` and `schema` (the write columns of
`PL_NEEDED`/`SONGPL_NEEDED` and the update counter are all there). `readCollection` is every non-deleted `djmdContent` row
with `in_pl`, the number of playlists it is in; only normal playlists count (`Attribute` 0, not deleted, not `100000`/`200000`;
intelligent playlists and rekordbox's own lists don't), and "In no playlist" is `in_pl` 0 (`orphans: null` when the playlist
tables can't say).
