# src/rekordbox.ts: the master.db bridge

Verified at 2b572b2, 2026-12-06.

master.db is SQLCipher-encrypted; driver `better-sqlite3-multiple-ciphers` loaded lazily (`loadDriver`,
null if missing), key de-obfuscated by `dbKey()`. `masterDbPath()` (`DJHQ_RB_DB` override when
unpackaged), `openDb(readonly)` (callers currently open read-write), `checkSchema` (djmdContent columns). Writes only while rekordbox isn't
running (`isRunning`), after `backupMaster()` once per session (`<data>/rekordbox-backups/`, keep 5;
`restoreBackup`). `runningState()` → true/false/null (check failed); `assertClosed()` guards every write
(codes `rb_running`, `rb_check_failed`). `addPaths` = INSERT into `djmdContent` (pyrekordbox add_content
fields, `djmdDevice`, `djmdMenuItems` usn); `renamePaths` = UPDATE FolderPath. Queue: `queueAdd`/`queueRename`
(wired in `init()` via `core.setRbHook` / `setRbRenameHook`), persisted in `settings.rekordbox.pending`/
`renames`; `scheduleSweep` → `sweep(manual)` (errors `rb_off`, `rb_running`). `op(data)` (POST
/api/rekordbox): status|set|flush|add|restore|sync_set|sync; `add` = `addOne(path)` (codes `rb_add_gone`,
`rb_add_format`). Cues: `writeCues` / `undoCues`; phrases: `writePhrases` / `undoPhrases` (ANLZ .EXT via
phrases.ts). Tables touched: djmdContent, djmdDevice, djmdMenuItems, djmdCue. `analysis()` reads
djmdContent ⨝ djmdKey for the Keys page (key ScaleName, BPM/100 by `core.rbPathKey(FolderPath)`; on macOS paths are compared in NFC), cached by
master.db size+mtime. Periodic sync (`settings.rekordbox.sync_min` 1|5|15|30): `syncNow` copies master.db
with master.db-wal to `<data>/rekordbox-sync/master.db` (checkpoint on the copy; skipped while a -journal
has data or either file changed during the copy); every read (`analysis`, `trackInfo`) goes through
`readPath()`; `afterWrite()` refreshes the copy. `trackInfo(p, hint)` also lists `others`: the same
recording under other paths, with their cues ("Take these cues"). Keys page polls status (`kRbWatch`) and
reloads on a new `sync.n`.
