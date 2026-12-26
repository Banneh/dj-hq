# Data folder and storage

Verified at 6e9735b, 2026-12-11.

**Data folder** = `DJHQ_DATA_DIR`, else Electron `userData` (packaged; macOS
`~/Library/Application Support/DJ HQ/`), else the repo root (unpackaged and headless). Keep it on a local disk.
What is synced between computers: [sync/core.md](sync/core.md).

| Path in data dir | Owner | What |
| --- | --- | --- |
| `djhq.db` | store.ts | SQLite, exclusive lock (`db_in_use` when a second process opens it). Tables `meta`, `kv`, `prefs`, `libraries`, `tracks`, plus one table per map in `MAPS` (`MAPS` in `src/store.ts`: assigned, by_hand, overrides, edits, found, na, acquired, dur_cache, zip_cache); other `STATE` keys whole in `kv`. Schema v1 (`SCHEMA_VERSION`, unchanged by YouTube playlists: a SoundCloud track id is still a JSON number in `tracks.data` and an INTEGER in `tracks.track_id`, so the previous release opens the folder; a YouTube track's id is the text `youtube:<id>`, its rows are in `tracks.data` only, `idOut` / `idIn` of `src/trackid.ts`). |
| `backups/` | store.ts, sync.ts | pre-upgrade snapshots, `<time>-before-sync.djhq.db` |
| `originals/<lib>/` (+ `replaced/`) | core.ts | untouched originals of converted files (those of files in no playlist under `originals/_loose/`, `LOOSE_ID`: no playlist's Restore or Clean up owns them, Settings has a Clean up of its own, `AppState.loose_aiff_from` keeps their WAV-to-AIFF records); replaced MP3s, deleted files, undone AIFFs, copies from before Write tags in a file in no playlist or one whose own names were kept. A library also reads the folders of its `former_ids` (libraries joined into it, removed copies of its playlist). Removing a playlist leaves the folder: a copy of it that stays takes it over, else the same playlist added again has its id back (`AppState.removed_libs`); `AppState.backups_of` keeps the old folders that relative backup names of a handed-over id mean, and which files the backups are of (size and time, recorded when DJ HQ makes the backup). Renames reach these folders too; an original that may be another recording's by then (also a WAV whose converted AIFF's name the renamed file takes) goes to `@@/` there (`core.ts` `otherBackups`, `renameParked`). Clean up leaves what is under `@@/` and old relative names whose folders aren't known (`core.ts` `unplaced`) |
| `notices.json` | notices.ts | the notification list `{rev, seq, items}`. Not in `STATE` (a save of `STATE` starts a sync): not synced, exported or imported, each computer lists its own. Missing or damaged: empty |
| `tidal-login.json` | tidallogin.ts | the TIDAL login: `{v: 1, data}` with `data` the base64 of Electron's `safeStorage` encryption of the tokens, mode 0600, written atomically. Not in `STATE`, not synced, exported or imported; ignored by git (`.gitignore`). Where `safeStorage` has no safe place (or only Linux's plain-text store) nothing is written and the login lives in memory until quit; a file that can't be read on this computer is left as it is (`unreadable`) and a new login replaces it. |
| `link-lookups.json` | lookups.ts | the SoundCloud search's record per track (with the mark that Bandcamp has answered), the near misses of both searches and the pages the user took or refused; a file that does not parse counts as empty |
| `fingerprints.json` | core.ts | duplicate-detection fingerprints (`fpLoad`/`fpSaveSoon`) |
| `set-energy.json` | setbuilder.ts | the loudness of the files in the Set builder's sets, by absolute path with their size and time (the newest 5000). A file that does not parse counts as empty. Not synced |
| `sc-buy-lookups.json`, `beatport-lookups.json` | core.ts, beatport.ts | caches of look-ups: which tracks were asked about and, for Beatport, the page found and the ones rejected. A file that does not parse counts as empty. Not synced |
| `rekordbox.xml`, `rekordbox-cues.xml` | core.ts | XML exports (`exportRekordboxXml`, `exportCuesXml`) |
| `rekordbox-backups/` | rekordbox.ts | master.db backups before the first write per session (keep 5) |
| `rekordbox-sync/master.db` | rekordbox.ts | read copy of master.db (+WAL folded in): periodic with sync on, and on every read after a change while the rekordbox switch is off; every read goes through `readPath()` |
| `sync-base/`, `sync-conflicts/`, `sync-music.json` | sync.ts, syncmusic.ts | per-computer sync bookkeeping (bases, aliases, moves, queue; `own-links.json`: the private links this computer shared and those it took back, kept when sync is switched off, emptied when the computer gets a new id; `joined.json`: the playlists it joined lately) |
| `addons/` (packaged) / `addons-dev/<id>/` (unpackaged, `DJHQ_DATA_DIR`) | access.ts, main.ts | access key card: key, device key, stored build; the extension's own `settings.json` + `shared.json` |

**In memory:** `core.STATE` (`AppState` in `src/core.ts`; every field documented inline in the interface):
`libraries[]` (one SoundCloud, YouTube, TIDAL or Apple Music playlist each, with `playlist` snapshot; may be empty; a YouTube one has `source: "youtube"`, a TIDAL one `source: "tidal"`, an Apple Music one `source: "apple"`, and all three stay on this computer), `active` (a playlist's id,
or `"_all"`: the whole collection), `settings.sc_enabled` (false: SoundCloud turned off; absent: on; shared and
in configuration files), `collection.roots[]`, per-track
maps keyed by track id (`assigned`, `by_hand`, `rejected`, `match_ok`, `overrides`, `na`, `dl_dead`,
`sc_card`, `bandcamp` …), per-file maps keyed `"x:" + absolute path` (`found`, `no_sc`, `edits`, and `sc_look`, what Find all
saw: local to this computer, never synced, kept whole in `kv`),
`file_added` (when a file came, where a rewrite couldn't keep its creation date; local), `dl_origin` (which track a download was fetched for; `of` keeps the track itself), `history`, `settings`, `cues`, `grids`, `phrase_bar` (a file's phrase start bar, local to this computer), `phrase_len` (a file's phrase length),
`cue_base`, `cue_prev`, `phr_draft`, `rb_wait` (Track analysis drafts and what waits for rekordbox, local to this computer; [track-analysis](track-analysis.md)),
`set_plans` (the Set builder's saved set plans, `{name, plan}`; no paths; this computer only, an import or a sync neither brings nor takes them), `sets` (the Set builder page's sets by id: Bank, slots with their own target energy, the set plan (its base level and energy bands) and saved transitions, tracks by absolute path, `src/sets.ts`;
this computer only, kept whole in `kv`, never synced or exported; an import or a sync keeps them, `core.replaceState`;
renames, conversions and the sync's moves reach them, `remapSets`),
`conversions` (which run made each kept original,
and from which folder; never synced), `put_away` (the deleted and replaced files in `originals/<lib>/replaced/`: kind,
when, the request's run id, where each was; its `snap` keeps track ids as the text they are in memory; never synced or
exported), caches `dur_cache`/`zip_cache`. Every change →
`saveState()` → `store.save(STATE)` (diff, one transaction) → save hook → `sync.markDirty`.
UI prefs (theme, lang, `keys`, `newsSeen` …) are `getPrefs/setPrefs` (`POST /api/prefs`, not queued).

**rekordbox master.db**: SQLCipher, opened with `better-sqlite3-multiple-ciphers` (lazy `loadDriver`),
path `masterDbPath()` (`DJHQ_RB_DB` override, unpackaged only). What waits to be written is in
`settings.rekordbox` (`pending`, `renames`, `changed`, `before`, `others`, `held`, `analysis`; this computer only),
and the marks of files that replaced one with a rekordbox row (`replaced`: that row's path, where the new file is now, how many replacements). Writes only while rekordbox is closed,
after a backup. Tests must use a copy.

**Synced vs local** (sync on): shared docs `shared/settings` (`SHARED_SETTINGS`, `SHARED_PREFS` in
`src/syncdocs.ts`), `shared/collection` (roots by uid, labels only), `shared/tracks` (pins, rejected,
overrides, names, N/A, dead links, Bandcamp, release card), `shared/files` (by path key `@<root uid>/<rel>`:
found, no_sc, names, cues, hand grid), `shared/playlists/<uid>`, `shared/moves`, `shared/addon-<id>`,
`machines/<id>`. **Never synced:** absolute paths, downloads folder, rekordbox setup,
what happens to originals after conversion (`settings.originals`), history/Undo, caches, active playlist, `acquired`, `sets`, inbox hidden files and marks, `put_away`, `link-lookups.json`, djhq.db itself.

**Old fields:** data of an older DJ HQ may carry `do_all` (stored settings, a configuration file, a sync
machine document or lease claim); it loads and is ignored.

**Caches:** `dur_cache` (probe results per absolute path, in db), `zip_cache`, `COLL_CACHE` +
`COLL_VERSION` (collection index while `watch.ts` covers every root), `MATCH_CACHE` (`matchLib`),
`FP` fingerprints, peaks LRU (40), rekordbox `analysis()` cache by master.db size+mtime.

## src/store.ts (djhq.db)

SQLite via `node:sqlite` `DatabaseSync`, rollback journal, synchronous FULL, exclusive locking
(`db_in_use`). Tables: `meta`, `kv` (other top-level STATE keys as JSON), `prefs`, `libraries`, `tracks`,
and one table per map in `MAPS`. Maps not in `MAPS` (history, rejected, no_sc, …) are stored whole in `kv`.
`save(state)` diffs against an in-memory string shadow and writes only changed rows in one transaction.
`open()` imports legacy state.json/prefs.json once; damaged DB moved aside (`djhq.db.unreadable-*`);
`snapshot(dst)`; pre-upgrade snapshots in `<data>/backups/`. A new migration = new `vN` function +
`SCHEMA_VERSION`. This computer's id for sync: `machineId()`/`machineInfo()` (UUID in `meta`, with hostname,
platform and `hardwareKey()`, a hash of the OS's machine id: a data dir copied to another computer is
noticed by it → "new computer" while sync is on; hostname and platform are compared only while it is
unknown). Test knobs `DJHQ_TEST_FAIL_COMMIT`, `DJHQ_TEST_FAIL_IMPORT`, `DJHQ_MACHINE_HW`.
