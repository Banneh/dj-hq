# Cloud-folder sync: music folders in a cloud drive (phases 5a / 6a)

The plan is `plans/cloud-config-sync.md` §11 (workspace, outside this repo); the core it builds on is
`docs/cloud-sync-core.md`. The user's decisions (§11): files must stay usable offline and DJ HQ never
downloads a whole folder; file changes are coordinated by a **lease per music folder** in the sync
folder; originals (backups) stay local; the downloads folder stays local and **only finished files go
into a cloud music folder, atomically**.

Everything here works without the sync engine (`src/sync.ts`): with no provider wired in, no lease is
taken and no move is published, and every operation works as before. The pieces that need no engine
(files only in the cloud, conflict copies, finished files into cloud folders) work at once.

| File | What |
| --- | --- |
| `src/syncfiles.ts` | pure: `statAvailability`, `placeholderTarget`, the moves journal (`MoveEntry`, `cleanMove`, `appendMoves`, `moveId`), `collapsePairs` / `remapRecords`, `findConflictCopies` |
| `src/synclock.ts` | the lease protocol (`LeaseManager`) on an injectable `SyncFs`, clock, sleep and timing |
| `src/syncmusic.ts` | the glue: core's hooks, cloud folder detection, availability counts, leases for core's operations, moves out and in, conflict copies, `<data>/sync-music.json` |
| `src/core.ts` | `setSyncHooks` / `fileLease`; the scan of files only in the cloud; a lease in every file operation; whole-file copies; downloads converted on the way in; Undo stamps and the confirmation |
| `src/pipeline.ts` | Do everything holds the lease for its whole run, waiting for another computer |
| `src/server.ts` | HTTP 423 for `sync_locked`, the three routes below |
| `scripts/test-sync-music.js` | `npm run test:sync-music` |

## Wiring the sync engine (one line)

`syncmusic.init()` runs in `startServer` (after `core.init`). The engine hands itself over once it is
up, and again (or `null`) when sync is switched on, off or to another folder:

```ts
syncmusic.setSyncProvider(sync);   // sync.ts exports syncFolder(), machineInfo(), publishMoves(), machineNames?()
```

```ts
interface SyncProvider {
  syncFolder(): string | null;                       // "…/DJ HQ Sync" while sync is on, else null (no leases, no moves out)
  machineInfo(): { id: string; name?: string; hostname?: string } | null;   // id = store.machineId (UUID); name shown to others (hostname when none)
  publishMoves(entries: MoveEntry[]): unknown;       // append to shared/moves.json: appendMoves(current, entries), atomic write; may be async
  machineNames?(): string[];                         // names in machines/*.json: conflict copies named after a computer
  sharedRoots?(): string[];                          // root uids another computer's machine document maps: leased too
  applyInQueue?(fn): Promise<boolean>;               // the waiting moves' retry, run like a round's (queue, not busy, sync on)
}
```

Another provider, `null`, or the same one with `syncFolder()` null (sync off) lets go of this
computer's leases (an operation running goes on without one; its late release never touches a
newer claim). With sync on, this computer's leftover claims (a crash) are removed.

**What the engine calls:**

| Function | For |
| --- | --- |
| `locksStatus(): Promise<LockInfo[]>` | `GET /api/sync/status` `locks`: `[{root_uid, label, machine, machine_name, op, since, expires, self}]`, one per music folder (the winning claim). Never throws. |
| `cloudOnlyCounts(): {[root_uid]: n}` | `GET /api/sync/status` `cloud_only` (folders with any), from the last scan |
| `applyRemoteMoves(entries, {resolve?})` | after reading `shared/moves.json`, **before** merging `files.json`. Pass the alias-aware key resolver as `resolve(key) → local path \| null` (default: the key's root path + rel). Idempotent (applied ids are kept); this computer's own entries are skipped. Returns `{applied, deferred, skipped}`. |
| `releaseAll()` | sync switched off or moved to another folder (also done by `setSyncProvider`) |
| `flushMoves()` | optional: moves are published 300 ms after they happen; this publishes now |

`MoveEntry` (one line of `shared/moves.json`): `{from: "@<root uid>/<rel>", to: "@<root uid>/<rel>", kind:
"rename" | "move" | "convert", at: ms, machine: <machine id>, size?: bytes after}`. `appendMoves` keeps the
journal at the newest 500 entries of the last 30 days, each once.

## Leases

**One claim file per computer and music folder:** `locks/<root uid>.<machine id>.json` =
`{kind: "djhq-lease", v: 1, root_uid, machine, name, op, since, expires, label?}`. *Deviation from the
plan*, which has one `locks/<root-uid>.json`: with one writer per file a cloud client never has two
versions of one file to choose between. Any other JSON in `locks/` (a conflicted copy of a claim) is
read for what it says.

Taking a lease (`LeaseManager.acquire(roots, op, {wait?, maxWaitMs?, onWait?, abort?})`):

1. Another computer's live claim (`expires > now`) is there: refused (`sync_locked`), or with `wait`
   looked at again every `pollMs` (`onWait(holder)` each time) until it is gone, `maxWaitMs` passes
   or `abort()` says stop. A refused computer writes nothing.
2. Write ours (atomic, read back), wait `settleMs` for the cloud client, read all claims again.
3. Of the live claims the **earliest `since` wins, a tie goes to the smaller machine id**. Lost: our
   claim is removed and the operation is refused (or waits).
4. Held: renewed every `renewMs` (new `expires`, same `since`) and looked at once early, after
   `recheckMs`. A claim that turned up late with an earlier `since` wins after all: the lease is
   **lost** and the operation stops at its next file (`check()`). A computer that overslept its
   own `expires` (asleep, hung) finds its lease lost too.
5. Released when the operation ends (kept `lingerMs` for the next one, so a row of single-file
   actions doesn't settle each time); removed synchronously when DJ HQ quits. A claim file another
   program holds for a moment (Windows: the cloud client, a virus scanner) is removed again after
   a pause, as a claim being written is renamed into place again. Claims of a crash
   expire after `ttlMs`; leftovers of this computer are removed at the next start, other computers'
   claims dead for over a week too.

Operations of one computer share its lease (re-entrant per folder; folders are taken in uid order).
A sync folder that can't be written (read-only, full, offline) doesn't block anything: the operation
goes on without a lease (`unavailable`). `DEFAULT_TIMING`: settle 3 s, ttl 10 min, renew 2 min,
recheck 15 s, linger 15 s, poll 5 s, I/O timeout 10 s; all injectable (`LeaseEnv.timing`,
`syncmusic.configure({timing})`).

**When a lease is needed:** for collection folders inside a detected cloud folder
(`cloudroots.candidates`, refreshed every 10 min), and for the ones another computer has a folder for
too (`sharedRoots()`: its machine document maps the uid; a drive not detected here, a network share),
only while the provider's `syncFolder()` is set.
A folder in a cloud drive while sync is off works as before; `availability().unsynced_cloud` lists
such folders for a warning.

| `op` | Operations (core.ts) |
| --- | --- |
| `tags` | Write tags (every file, one row's, the pipeline's `tagFile`) |
| `art` | Add cover art |
| `convert` | Convert for the player |
| `aiff` | WAV → AIFF |
| `rename` | Rename files |
| `move` | a download moved in (the target folder, and the folder of a file it replaces) |
| `delete` | Delete (to the backups) |
| `restore` | Restore originals |
| `undo` | Undo (the folders of the files the lines put back) |
| `key` | Track analysis: write a key into the file |
| `do_all` | a whole Do everything run (waits up to 30 min) |
| `conflicts` | resolving conflict copies |

Nothing that only reads takes one (scans, views, playing, the rekordbox database, cues and grids).

**Blocked:** HTTP **423** `{error: "sync_locked", code: "sync_locked", machine_name, op, since, vars:
{machine_name, machine, op, since, root_uid, label?}}`. Do everything shows `sync_waiting` on its
first open step while it waits; after 30 min (or a cancel) the step fails with `sync_locked` and
Retry failed starts it again. A run over many files that loses its lease stops before the next file
(`*_report.stopped = {code: "sync_locked", text, vars}`); the files done stay done.

## Files only in the cloud

`statAvailability(stat)`: a size of 4 KB or more with **no blocks on disk** is only in the cloud
(macOS File Provider "dataless" files, Windows Files On-Demand); no block count at all is `unknown`
and is read like any file. Placeholders in a listing stand for their files: iCloud stubs
`.X.mp3.icloud` (macOS) and Nextcloud / ownCloud virtual files `X.mp3.nextcloud`. Only `stat` and the
folder listing are used: nothing is opened, so nothing is downloaded.

The scan lists such a file under its real name (pins, names and history stay): from the probe cache
when size and mtime match (length, tags and key known; `avail: "online_only"`), else `unprobed`
(length 0, no format, no tags). It is never probed, and skipped by: key/tag reads, fingerprints (the
duplicates check), covers, Write tags / cover art / Convert / WAV → AIFF (counted as `cloud_only` in
their previews and reports), the Prepare counts, and the PN / MIK list. Allowed: **playing one file
the user picks** (`/api/file`: the cloud client fetches that one file), and renames in place (no
read). A delete (to the local backups) or a move out of the cloud folder makes the client download
that file first, as any app moving it would.

`availability()` and `cloudOnlyCounts()` count from the last scan. A download or an eviction by the
cloud client changes no content, so the folder watcher may not see it: counts are as of the last scan
(a rescan refreshes them).

## Moves

**Out:** core reports renames (Rename files, its Undo), conversions (WAV → AIFF, Convert's copies,
Restore originals), and conflict copies taking the original's name. Those inside cloud folders, with
sync on, go to `publishMoves` as path keys with the file's size after, 300 ms later in one call. A
download moved into the collection is a new file, not a move. A move out of a cloud folder into a
folder on this disk is not published (on the other computers the file is gone).

**In:** `applyRemoteMoves` turns the keys into this computer's paths and calls `remapRecords`. A move
is applied once its file is at the new path here **with the given size** (the cloud client has
brought it); until then it waits in `<data>/sync-music.json` and is tried again on every call and,
while sync is on, every minute through the engine (`SyncProvider.applyInQueue`: in the server's
request queue, never while a tag run or Do everything works; the timer goes when sync is switched
off), for 7 days at most. A chain (x → y → z) is applied as one step, and its moves wait
together. Records that follow: pins, "This is it" and "Not this file" (values); found, names,
"Not on SoundCloud", Free DL records, cues, beat grids, the probe cache (dropped for a conversion);
the file's history is merged. A record the new path has already is kept. Renames and moves (not
conversions) are queued for this computer's rekordbox like a rename made here (only while the
rekordbox link is on).

**Spelling:** a key is NFC in the letters of the computer that wrote it; here a name may be
decomposed (an old Mac disk's) or, on macOS and Windows, in other letter case. Records follow only
their own spelling, so `from` becomes the spelling the records here use (else the name on disk) and
`to` the name its folders list (`spellings()`). A rename by letter case only is "there" once its
folder lists the new spelling (macOS and Windows answer to both names at once): applied earlier,
the records would sit under a name the scan doesn't show yet. On Windows, `keyPath` gives no path
for a name no file there can have (`<>:"|?*`, a trailing dot or space, CON/NUL/COM1…): a Mac's
"Track: Remix.wav" would name a stream of the file "Track".

**Between the two:** the drive often brings the rename (the old name gone) before the journal. A
file gone from a folder another computer may change (one in a cloud drive, or one another computer
maps: the leases' folders) keeps what DJ HQ knows of it (pin, "This is it" / "Not this file", found,
"Not on SoundCloud", Free DL record) for `HOLD_GONE_MS` (30 min; `configure({holdGoneMs})`) from when
this computer saw it gone (`core.SyncHooks.holdGone`, in buildView); forgetting it at once would
delete it on every computer, and the journal's move would find nothing to take along. While sync is
off, and in a folder on this disk only, it is forgotten at once, as before. Meanwhile the track shows
its file as not here. In the documents, the old key's records go once the journal says the file
moved (`docs/cloud-sync-core.md`, Moves).

## Conflict copies of music files

`GET /api/sync/audio-conflicts` lists them from the scan (nothing is read), by name:

| Pattern | Example | Counts |
| --- | --- | --- |
| `conflicted_copy` | `X (Jan's conflicted copy 2026-12-01).mp3`, `X (conflicted copy …)`, `X (Case Conflict)`, `X (Selective Sync Conflict)` | always |
| `sync_conflict` | `X.sync-conflict-20261201-101500-ABCDEF7.mp3` (Syncthing) | always |
| `owncloud` | `X_conflict-20261201-101500.mp3` | always |
| `gdrive_conflict` | `[Conflict] X.mp3` | always |
| `machine_suffix` | `X-LAPTOP-7.mp3`, `X-DESKTOP-AB12CD3-2.mp3` | beside the original: one of the user's computers' names (any drive), or any Windows computer name in OneDrive |
| `number_suffix` | `X 2.mp3` | beside the original, iCloud and OneDrive |
| `numbered` | `X (1).mp3` | beside the original, Google Drive, Insync, Box (not Dropbox: a browser names a second download so) |

`machine_hint`: whose copy, when the name says (a computer or user name, a Syncthing device id).
Names compare without case on macOS and Windows, and in one Unicode form.

`POST /api/sync/audio-conflicts/resolve {items: [{path, action}]}`, inside the folders' leases, only as
the user says; **nothing is ever deleted**:

- `keep_both`: both stay; the copy is not listed again while it is unchanged (size and mtime in
  `<data>/sync-music.json`).
- `keep_original`: the copy goes to `<data>/sync-conflicts/audio/` (a free name); what DJ HQ knew
  about the copy goes to the original where the original has nothing. History kind
  `conflict_keep_original` {file}; Undo (type `deleted`) brings the copy and its records back.
- `keep_copy`: the original goes to `<data>/sync-conflicts/audio/`, the copy takes its name (published
  as a `convert` move, so the others drop their probe of it); the original's records stay with the
  name. History kind `conflict_keep_copy` {file}; Undo (type `sync`) puts both back. The original
  must be as the list showed it (none, or the same size and time): one the cloud client brought
  (back) since is never replaced (`conflict_changed`); one back in the instant after it was set
  aside stays, and the earlier one goes beside it under a free name (`conflict_original_back` {kept}).

A file that would be set aside but is only in the cloud is refused (`conflict_cloud_only`: moving
it out would read it whole, the client downloading it first). Across drives the move is a copy off
the app's thread (`fs.promises.copyFile` to a temp name, then renamed); a source that changed
during the copy stays and the copy is dropped (`conflict_changed`). A file another program holds
(Windows `EBUSY`) stays as it is and is reported in `error_items`; the others go on.

## Downloads into a cloud music folder

A move in is always whole: a rename on one drive; from another drive a copy to `<name>.tmp.<ext>` in
the target folder (the scan skips such names), then a rename; a zip entry is extracted to such a temp
name first. It takes the target folder's lease (`move`).

**Finished first:** when the target is in a cloud folder (sync on or not) and an "always" rule
converts the file (WAV → AIFF, AIFF → WAV, FLAC / ALAC → AIFF or WAV), the conversion reads the
download and writes the finished file into the folder (temp name, verified, renamed); the download
goes to the backups as before (or away, by the originals rule). The other computers never get the
download first. If the conversion fails, the download goes in as it is, as before.

## Undo of a file that changed since

Undo lines of file changes keep the file's stamp (`size:mtime`) after the change: tags, cover art,
Convert, WAV → AIFF (`original`), rename, a move in, keep the copy (`sync`). Undo of a file in a cloud
music folder whose stamp changed since (another computer changed it, or the cloud client brought
another version) is not done at once: `POST /api/undo` leaves that line, lists it in
`undo_report.changed: [{key, at, name}]` (code `undo_file_changed`), and does it when the same refs
come again with `confirm_changed: true`. Files outside cloud folders are undone as before.

## HTTP API (this part)

- `GET /api/collection/availability` → `{roots: {[root uid]: {local, online_only, unknown, label,
  cloud: {provider, label} | null, lease}}, scanning, unsynced_cloud: [root uid]}` (`lease`: its file
  operations take a lease; `scanning`: a scan runs now, or none was made yet).
- `GET /api/sync/audio-conflicts` → `{items: [{root_uid, path, original, machine_hint, pattern,
  original_exists, size, mtime, original_size, original_mtime}]}`.
- `POST /api/sync/audio-conflicts/resolve {items: [{path, action: "keep_both" | "keep_original" |
  "keep_copy"}]}` → `{items: [the copies left], report: {done: [{path, action}], errors, error_items,
  undo: [{key, at}]}}`. Refused during an every-file run (`tag_running` …), 423 while another computer
  holds the lease.
- Every blocked file operation: 423 as above. `POST /api/undo` takes `confirm_changed`.

## For the UI (web/**, both languages)

Not done here (web/** is the UI's): every string below needs `web/lang/en` and `web/lang/pl`.

- **Error codes** (`err.js`): `sync_locked` {machine_name, op, since} ("{machine_name} is working on
  files in this music folder ({op}). Try again when it is done."), `undo_file_changed` {name} ("{name}
  was changed since, maybe on another computer. Undo it anyway?"), `conflict_gone` {name} ("{name} is
  no longer a conflict copy in the collection.").
- **Do everything** (`doall.code.*`): `sync_waiting` {machine_name, op, since}, `sync_locked`
  {machine_name, op, since}; English texts in `pipeline.ts` `TEXT`.
- **`{op}` names**: tags, art, convert, aiff, rename, move, delete, restore, undo, key, do_all,
  conflicts (suggested: "writing tags", "adding cover art", "converting", "WAV to AIFF", "renaming
  files", "moving downloads in", "deleting files", "restoring originals", "undoing", "writing a key",
  "Do everything", "sorting out conflict copies").
- **History kinds** (`common.history.kind.*`, `common.undoShort.*`): `conflict_keep_original` {file},
  `conflict_keep_copy` {file}.
- **Fields**: track rows (`buildView`) and collection rows: `cloud_only`, `unprobed` (collection rows
  then have `tagged: null`, `incompat: null`); totals `cloud_only` in both; Track analysis rows
  `cloud_only`; previews and reports of tags / art / convert / aiff: `cloud_only` (left out) and
  `stopped` {code, text, vars}; `rename_report.stopped`; `undo_report.changed` (ask, then resend with
  `confirm_changed: true`).
- **Warnings / states**: `availability.unsynced_cloud` (a music folder in a cloud drive while sync is
  off: two computers changing the same files can lose a change); `online_only > 0` ("N files are only
  in the cloud: make the folder available offline in {cloud} to use them in DJ HQ and on the
  players"); `locks` with `self: false` (another computer is working on a folder: who, what, since).

## Tests

`npm run test:sync-music` (`scripts/test-sync-music.js`, 33 checks): availability and placeholder
rules; the moves journal; remap (swap, chains, deferral, existing records, histories, conversions,
Windows paths); conflict-copy names per provider, case and Unicode; leases in virtual time over an
in-memory cloud folder that brings changes late (one computer refused, two racing with a short and
a long lag, a tie, a hung computer's lease expiring, waiting, renewals, shared and unavailable
leases, EBUSY on the claim, a lease let go while held (sync off) and claimed again, junk and
copies in `locks/`, cleanup); then the server in-process on temp
folders: files only in the cloud never opened (scan, views, keys, covers, duplicates, a run; one file
played), availability over HTTP, 423 for delete / move in / rename / key / conflicts with sync on
and normal work with sync off or outside the cloud, releasing and cleaning claims, Do everything's
wait, a run stopping at a lost lease, a rename published and applied on a Windows computer, remote
moves (waiting for the file, once only, rekordbox queued), conflict copies resolved and undone (and
EBUSY), the whole-file move in (also across drives), a WAV entering as the finished AIFF (needs
ffmpeg, skipped without), and Undo asking about a changed file.

## Open issues

- **Clocks:** liveness uses the writer's `expires`; clocks more than a few minutes apart (or a claim
  file with a far-future `expires`) break it. A "take over" action (delete another computer's claim
  after asking) would help with the latter.
- A cloud client slower than the settle (3 s) is caught by the early look (15 s) and the renewals:
  two operations may run side by side until then; the later one stops at its next file.
- Zero blocks: a file compressed by the file system (macOS decmpfs) or an odd FUSE mount may report
  0 blocks and be taken as only in the cloud (left out, not harmed); a client whose placeholders
  report blocks isn't detected (read as local: a read downloads it).
- Availability counts are as of the last scan (see above).
- Keep the original / keep the copy where the file to set aside is only in the cloud: refused
  (`conflict_cloud_only`); on Windows (no block counts) such a file reads as unknown and is moved
  (the client downloads it; the copy runs off the app's thread).
- Temp files in a cloud folder may start to upload before their rename (clients handle renames).
- Do everything's tag, Platinum Notes and Mixed In Key steps write the files where they are (covered
  by the lease, not staged); PN and MIK write files themselves.
- Not following remote moves: `fingerprints.json`, backups (`originals/`), this computer's Undo lines
  naming the old path (their Undo reports the file gone), rekordbox for conversions.
- Conflict names of Dropbox (and others) in languages other than English aren't detected yet.
- OneDrive copies named after a computer are told by the name alone: `X-EDIT2.wav` beside `X.wav`
  in OneDrive is listed too (the user keeps both once; nothing happens without asking).
- Pipeline: the run's items are fixed before it waits for the lease.
