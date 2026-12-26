# Sync between computers: the core and the engine

Verified at 6e9735b, 2026-12-11.

Settings, playlists and file records kept the same on several computers through a "DJ HQ Sync/" folder
inside a folder the user's cloud drive syncs. `djhq.db` never goes into the cloud: the sync folder holds
small JSON documents that each computer merges with its own database.

This file: the documents, the merge, the engine (`src/sync.ts`) and the API of the sync modules. The other
maps: [api.md](api.md) (the `/api/sync/*` HTTP contract and error codes), [music.md](music.md) (music
folders in a cloud drive: leases, moves, conflict copies), [ui.md](ui.md) (the screens, `web/sync.js`).

## Invariants

What every change to sync must keep (the tests check them; break one and data is lost on some computer):

- **Never read a document that isn't all there as deleted.** Only a readable, whole document (`ok`) is
  merged; one not downloaded yet, cut off, damaged or of a newer format waits. A missing document counts as
  absent only when the folder is healthy and the document was never there.
- **Never put `djhq.db`, or another computer's paths, into the shared documents.** Paths live only in a
  computer's own machine document; files are named by path key `@<root uid>/<rel>`.
- **A playlist of another source stays on this computer.** A library with `source: "youtube"`, `"tidal"` or `"apple"` is not in any
  document `encodeAll` writes, not in the playlist document list, not in `buildExport` or its `replaces`
  list (`syncsLibrary` in `src/trackid.ts`); records keyed by its ids are not written either. Applying a peer's
  documents, or importing a configuration, keeps this computer's YouTube, TIDAL and Apple Music playlists and their records
  (`keepLocalLibraries` in `src/config.ts`, with the records as the import moved them to the chosen folders). The cue template
  chosen for such a playlist (`cue_template_libs` of the settings document) is left out of what is written and kept when
  the others are applied (`localTemplates` in `src/syncdocs.ts`); removing the playlist (`libraryOp` `remove`) deletes its entry. SoundCloud ids in documents stay JSON numbers (`trackOut`,
  `trackIn`), so an older release reads them.
- **Never share private links without the user's yes** (`scrubSecrets`, `includePrivateLinks`).
- **Never settle a conflict without the user**, except the kinds `autoResolve` settles (snapshots, seen
  mark, Bandcamp lookups, release cards, hints, folder labels).
- **Never set up a folder again whose manifest went missing**, and never run a round while "is this a new
  computer?" waits.
- **Windows:** compare paths with the injected platform's rules (`pathKey`, `within`, `cmpPath`), never
  `p.startsWith(dir)`; a file another program holds (`EBUSY` / `EPERM`) is retried or reported, never
  dropped.
- **A computer without a playlist never deletes one.** A new install, or the wizard's removal of a never-read
  only playlist (`{op: "remove", setup: true}`), reads the folder's playlists as not synced here yet
  (`reconcileDoc`), so they come back; `applyDoc` never removes a computer's last playlist. The wizard's removal
  also writes the playlist's uid into the local-only `AppState.setup_removed` (never exported or synced), so
  `reconcileDoc` reads that uid as not synced here until the playlist is back or the folder's index no longer names
  it, even when another playlist was added before the next sync; the other computers keep their copy.
- **Tests** run in temp folders only: pretend cloud drives (`scripts/lib/fake-cloud.js`), synthetic WAVs.

## The sync folder

```
DJ HQ Sync/
  djhq-sync.json              manifest {format "djhq-sync", format_version, min_reader, min_writer, profile_id, created_at, created_by, app_version}
  README.txt                  "managed by DJ HQ; don't edit; never put djhq.db here" (EN + PL)
  shared/settings.json        {settings: {<shared setting>}, device, prefs: {theme, palette, lang, updateEvery, keys: {<id>: "Mod+…"}}}
  shared/collection.json      {roots: {<root uid>: {label}}, playlists: {<lib uid>: {pos}}, move_target?: "@<uid>/<rel>"}
  shared/tracks.json          {t: {<track id>: {pin, rejected, match_ok, override, edit, na, dl_dead, bandcamp, sc_card}}}
  shared/files.json           {f: {"@<root uid>/<rel>": {hint, found, no_sc, edit, cues, grid}}}
  shared/playlists/<uid>.json {url, snapshot: {at, playlist}, seen_mark, target?: "@<uid>/<rel>"}   (url, snapshot.playlist.url: SoundCloud's https links only, else "")
  shared/moves.json           {m: {<record id>: {from: "@<uid>/<rel>", to, kind: rename|move|convert, at, machine, size?}}}
  machines/<machine id>.json  {name, platform, app_version, last_seen, roots: {<uid>: {path, subfolders?, cloud?: {provider, rel}} | null}, inbox_dir?, inbox_cloud?, capabilities, synced?: {<doc>: <version id>}}
  locks/<root uid>.<machine id>.json   the music side's leases (one writer per file); never read as documents
```

Every file is an envelope `{doc, format_version, rev, writer, written_at, sha256, parents?, data}`,
written as canonical JSON (sorted keys) + newline: the same data is the same bytes. `doc` names the
document, so a copy under any other name (a cloud client's conflict copy) is recognised by its
content; `sha256` (of canonical `data`) tells a whole file from a cut-off one. `parents` (up to 16)
names the versions this one was merged from, by **version id**: `versionId(env)` = sha256 of
canonical `[doc, rev, writer, written_at, sha256]` (not the data alone: a value set back to an
earlier one is another version).

Record values in detail:

| Record | Value | From the state |
| --- | --- | --- |
| `t.<id>.pin` | `{file: "@uid/rel" \| "", by_hand?: true}` | `assigned`, `by_hand` |
| `t.<id>.rejected.<key>` | `true` (one record per file) | `rejected` |
| `t.<id>.match_ok` | `"@uid/rel"` | `match_ok` |
| `t.<id>.override / edit / na / dl_dead / bandcamp / sc_card` | as in the state | `overrides`, `edits[id]`, `na`, `dl_dead`, `bandcamp`, `sc_card` |
| `f.<key>.found / no_sc / edit` | as in the state | `found`, `no_sc`, `edits` under `"x:" + path` |
| `f.<key>.cues / grid` | as in the state | `STATE.cues`, `STATE.grids` (by path) |
| `f.<key>.hint` | `{size?, dur?}` | `dur_cache` (size, length); written once, then it sticks |

**Shared settings**: `auto_move, refresh_min, like_on_add, sc_open, aiff_auto, convert_rules,
bandcamp, bandcamp_days, key_format, key_names, wave_style, cue_view, cue_colors, grid_round, bar_marks, bar_phrase, cue_templates, cue_template,
cue_template_libs`,
`STATE.device`, prefs `theme, palette, lang, updateEvery, keys`.

**Not shared: `originals`** (what happens to originals after conversion) is each computer's own. A
value an older DJ HQ put in `shared/settings` is a record of another version: it passes through
untouched. `originals_local` (never shared or exported) marks a choice made or checked here; at the
first start without it, with sync on, `trash` and `delete` go back to `keep` with a notice
(`claimOriginals` in `src/sync.ts`).

**Shortcuts** (`prefs.keys`): `{"$v": 2, "<id>": "Mod+KeyL"}` in the folder, `Mod` = the platform's
primary modifier. A set without `"$v"` (a DJ HQ that keeps physical modifiers) is read with its
writer's platform from the writer's machine document (`normalizeKeys`); while that computer isn't
known yet the settings document waits (`waiting: shared/settings:writer`), never guessed. A DJ HQ
whose own set has `"$v": 2` keeps the document's set as it is; one without converts it to its own
modifiers. A newer `"$v"` is carried, not read.

**Moves** (`shared/moves.json`): music files renamed, moved or converted inside cloud music folders,
so the other computers' records follow (the music side: [music.md](music.md)).
One record per entry under `moveRecordId` (sha256 of `machine|at|from|to`), merged like any
document, so two computers adding moves at once lose none. The journal keeps the newest 500 entries
of the last 30 days, each once (`appendMoveEntries` = the music side's `syncfiles.appendMoves`); an
entry that isn't one (`cleanMoveEntry`: two file keys that never leave their folder, a known kind) is
dropped, never a reason to refuse the rest.
The journal also tells the merge which keys are gone (`movedAway(entries)`: each key the journal took
elsewhere, with where its file is now; `CodecCtx.moved`): what was recorded under the old key went
with the file, so a record of it a computer hasn't got (any more) is deleted like any other, not
passed through as one it can't see (`applicable`), its hint isn't kept for it (`encodeAll`), and a
carried record of it isn't carried on (`reconcileDoc`). Without that the renaming computer would keep
the old key's records in `files.json` for ever. On a computer the move hasn't reached yet (the file
still at the old place here, not at the new one: the drive is still on it, or this computer's copy
isn't the one in the drive) the deletion of what it has there waits: `applyDoc` refuses it, the
base keeps the record (so the next sync finds the same deletion again and nothing goes back out),
and the music side takes the records along once the file moved here. The journal's keys are resolved
with the documents' (they don't count as files not here).

**Never in the documents** (per computer): paths (except in the computer's own machine document),
`settings.rekordbox`, `cue_autosave`, `cue_suggest`, `phrase_bar`, `phrase_len`, `cue_base`, `cue_prev`, `phr_draft`, `rb_wait`, `inbox_dir`, `history`, `dl_origin`, `inbox_hidden`,
`dur_cache`, `zip_cache`, `client_id`, `acquired`, `active`, `last_target`, `files_pending`, `acq_init`,
legacy library fields, prefs `newsSeen, setupDone, setupPending, setupWz`, an extension's own files (its shared
store is synced as `shared/addon-<id>`, `src/syncaddon.ts`).

## How one sync works (for the orchestrator)

Per round, for each document in `docIds(state)` order (settings, collection, playlists, tracks,
files), re-encoding after each apply:

1. `folderState(dir, {profileId})` must be `"ok"` (or `"read_only"`: merge and apply, don't write).
2. Read the folder's copy: `readDoc` → `ok` / `missing` / `not_downloaded` / `partial` / `newer` /
   `foreign`. Only `ok` is merged; `missing` counts as "doesn't exist" (`remote = null`) **only** when
   the folder is otherwise healthy and the document was never there; never treat `not_downloaded`
   or `partial` as missing (every record would look deleted). Run `validateDoc(doc, env.data)` on
   every document read (remote and conflict copies); a `sync_invalid` document is not merged.
3. Resolve the path keys of the folder's tracks and files documents once per round:
   `resolveKeys(keysIn(...), {roots: localRoots(st), list, hints: hintsOf(files), info:
   infoFromCache(st), aliases})`. `list` answers from listings made before the merge without
   blocking (`core.listAudioKeysAsync`, kept `LIST_TTL_MS` and while no scan found the collection
   changed, `core.COLL_VERSION`): the merge runs in the request queue and never walks a folder
   tree itself (nor do the join's plan, probe and preview).
4. `encodeAll(st, prefs, ctx, bases, there)` → this computer's data for every document, plus `origins`.
5. `reconcileDoc({doc, st: <a copy of STATE>, prefs, base, local, remote, carry, resolutions, env})`
   → `publish` (data to write, or null), new `base`, new `carry`, `conflicts`, `apply`
   (`prefs` patch, libraries added/removed). The state copy goes in with `core.replaceState`
   (after a `before-sync` backup, deferred while a tag run or `SAVE_BLOCKED` is on);
   the prefs patch with `store.setPrefs`.
6. Write `publish` with `makeEnvelope(doc, data, {rev: remote.rev + 1, writer: machineId})` +
   `writeDoc`. Keep the new `base` and `carry` only after the write is `ok` (`changed`: read and
   merge again).
7. Conflict copies (`listFolder().copies`): merge each like another remote, then `moveOut` to
   `<dataDir>/sync-conflicts/`.

Per computer, the orchestrator keeps (in `kv` or `<dataDir>/sync-base/`): the base of every
document, the carry of every document, `Aliases.toJSON()`, the conflict queue with the user's
`Resolution`s, the profile id, the folder path.

### Merge rules

- Per record, three-way: changed on one side → taken; deleted on one side (in the base, missing on
  that side) → deleted; changed differently on both → **conflict, always for the user**.
  Until chosen, each side keeps its own value, the folder keeps its value, the base keeps the old
  one, so the next merge finds the same conflict. A `Resolution` is bound to the two values it was
  made on (a later change asks again).
- Settled without asking (`autoResolve`; ties go to the smaller canonical JSON, so both computers
  choose alike): a playlist snapshot (newer `at` = `Library.snap_at`, the read that changed it), the
  seen mark (the later), a Bandcamp lookup and a release card (newer `at`; rejected Bandcamp pages
  of both kept), a file's hint and a folder's label (written once).
- **Carry**: a remote record this computer can't use now (a file it hasn't got, a folder it doesn't
  map, a shortcut its keyboard can't press, a player model or value of a newer DJ HQ, a playlist
  whose document isn't here yet) is never applied, never deleted and never overwritten by this
  computer. It passes through, and is tried again on every sync (when the file turns up, it is
  applied). If the user changes that value here, this computer's value is the newer one and is
  merged as a change.
- A computer deletes a file's records only when it can see the file: records of a missing file
  pass through, unless the moves journal took the key elsewhere (above).
- Unknown keys (a newer DJ HQ) pass through untouched; `validateDoc` allows them.
- Private links: without `includePrivateLinks` every share-link secret is cut out of
  what this computer writes, a short `on.soundcloud.com` link isn't written at all (a playlist's, and
  every one inside its snapshot or a found track: `cutSecrets`), and a secret
  another computer shared stays in the folder, from the round that brings the playlist in (its document
  is the base then, `bases` in `phaseB`) on, and where a computer that joins again (no bases) has the
  record with that very secret already (`encodeAll`, `there`; any other difference is merged two-way)
  (`keepSecrets` on apply puts this computer's own
  secrets back; a short link that became `""` too). The records this computer published with a
  secret while sharing are remembered per profile (`<data>/sync-base/own-links.json`, `ctx.ownSecret`;
  switching sync off keeps it, a new machine id drops it, as those were another computer's). A record is saved
  before the document that puts its secret into the folder is written (`noteAhead`; when `own-links.json` can't be
  written, that document waits and the round answers `sync_write_failed`), and forgotten only after a write: while the
  user doesn't share them (stopped sharing, or switched sync
  off and joined again without sharing) they leave the folder at the next sync without a question.
  `phaseB` merges the folder's version, its base and the conflict copies as if those records were cut
  out already (`withoutOwnSecrets`: cut out, a short link `""`, in the tracks document only the secret)
  and writes the document when something was cut; the join's conflict count does the same. The other
  computers keep what they got, and one that shares private links itself writes its own back.
  That also covers a playlist document with no library here any more (joined into another,
  removed): it is read and only those records are rewritten, only when something was
  cut. A conflict copy of such a playlist's document that holds a link this computer shared is taken out of
  the folder whole (`takeOutCopies`, into `<data>/sync-conflicts/`; another computer's copy after `COPY_GRACE`),
  in a round that read the collection document and doesn't find the playlist in it; the record of the link
  stays until no copy in the folder holds it. The hash of a record this computer forgets because a playlist's document
  no longer holds it as written is kept as withdrawn: a copy, or an old version of the document, that arrives later
  is treated the same way, but only for a playlist that is nowhere (no library here, not in the collection document
  that round read) and only with sharing off, so a playlist that exists keeps the link another computer shares.
  A document outside this computer's sync scope is neither read nor written. Spelling
  doesn't matter (`core.playlistKey`): without the user's yes the folder's link of the same playlist
  stays as written there (one another computer shared keeps its secret), and a secret here stays
  when the folder has the same address without it. This computer's short link stays when the
  folder only has that playlist's address without access; which playlist that is: the address in its
  snapshot, else the folder's link at the last sync, else (the first one it sees) the same title and
  every track of this computer's snapshot; otherwise the folder's link is taken.

- **One SoundCloud playlist, once** (`joinSame`, before the documents are merged; this computer's
  libraries and the folder's playlist index): uids naming the same playlist are joined. The same =
  the same link key (`core.playlistKey`: `<user>/sets/<name>` or `<user>/likes`, whatever the
  spelling or secret); one without a key (a short link not shared, a link left out) only when title
  and the set of track ids (at least one) are equal, and only when that points at one group. The uid
  that stays is the smallest the folder's index names; if it names none, the smallest of this computer
  that another computer isn't deleting (a uid in the base index that the folder no longer names never
  wins: the merge is about to remove it, and the playlist would be lost everywhere). It runs in every
  round (and does nothing when there is nothing to join), because an older DJ HQ on another computer
  can bring a duplicate back. A group waits while the index names one of its uids whose document can't
  be read now (the cloud is still downloading it: it may bring another link), and a playlist stays out while a
  conflict copy of its document names another playlist (until the user answers), also after `GRACE`, when this
  computer has written the document itself (`DocMem.stood_in`, cleared by `readRemote`, below). Not
  waiting: uids of the group that another computer already took out of the index (in the base index, not
  in the folder's) are joined at once into the smallest uid the index names, or the merge would delete
  them with their link and originals. In the index the other uids then read as deleted here; their documents
  stay in the folder. This computer's libraries become one under one of its library ids, the others
  kept in `Library.former_ids` (their backed-up originals); its link is one with a secret, else a short
  link, before an address without access. What was asked about their documents
  leaves the conflict list. No message and no Undo: the before-sync backup is the way back.
  A join can come before another computer's change of the kept playlist's link: this computer
  remembers each join it made (`SamePlaylists.took`, `<data>/sync-base/joined.json`), and when a version
  of the kept playlist's document (or a conflicted copy) names another playlist, the one that gave way
  comes back first (`unjoinLate`: its uid, the kept one's link and snapshot, and the library ids it had
  before the join with their originals; where the join kept a library of its, that library goes back to
  it, with its pre-collection folders, and the kept playlist takes up its own id), is not joined again in that round, and the kept one then
  takes the new link. That happens in the round that merges the version, with or without the collection
  document; while the playlist's own document isn't here, both wait. A link changed on
  this computer is deliberate and brings nothing back. The limit: a join is remembered for 30 days, and
  within them a deliberate link change on another computer brings the old playlist back too, listed next
  to the new one.

### Files on a different layout

A file is named `@<root uid>/<rel>` ("/", NFC). `resolveKeys` finds it here by: the remembered alias;
in its own folder (when mapped) the `core.matchKeys` ladder (exact, without case and composition,
a name unique in the folder, the same name without its audio extension: these last two only when the
key has no hint or the hint agrees, as below); then by name, then by name
without extension, in **every** mapped folder; ties decided by the hint (same size, else length
±1 s), and a single file of that name taken only when the key has no hint or the hint agrees (one
it contradicts, or a file not probed here yet, is `ambiguous`: the user confirms); otherwise dormant: `unmapped` (folder not here), `missing`, or `ambiguous` (with up to 20
candidates for the join wizard). One file answers at most one key. A file found under another
name or place is remembered in `Aliases`, and this computer then writes the other computers' key
for it, so the documents don't churn.

### Music folders in a cloud drive

A collection folder may live in a cloud drive. The machine document stores its place there,
`cloud: {provider, rel}` (`rel` relative to the detected cloud folder, "/", NFC; `cloudRef`). On
another computer, `proposeRoot(uid, machineDocs, candidates)` / `proposeRootPath(ref, candidates)`
propose the same folder in that computer's cloud folders of the same provider
(`~/Library/CloudStorage/GoogleDrive-…/My Drive/Music` ⇄ `G:\My Drive\Music`; Google's localized
"My Drive" names are matched). The layout under it is the same everywhere, so keys resolve exactly.

`fileAvailability(path)` tells `local | online_only | missing | unknown` from `stat` alone (never
reads, so never downloads): an iCloud `.name.icloud` stub (macOS), a Nextcloud/ownCloud placeholder,
or a size with no blocks on disk (File Provider "dataless" files on macOS, Files On-Demand on
Windows; files under 4 KB excluded, they can live in the file system's own records). The scan applies the
same rule to the stat it makes anyway (`statAvailability` in `src/syncfiles.ts`, [music.md](music.md)).

## The engine (src/sync.ts)

One **round** at a time (`runRound`; asked again while one runs: one more after it):

- **A, read** (async, every call time-limited, outside the request queue): `folderState`; the
  listing (`listFolder`; a document renamed by case only is put back first, `fixCase`); the machine
  documents; every document in scope (`readRemote`: `ok`, `absent` = never there, `base` = gone or
  cut off for longer than the grace: this computer's base stands in and it is written again,
  `skip` = not merged now: not here yet, newer, damaged). A document this computer never synced
  and doesn't find is `absent` (new) when this computer set the folder up or the other computers'
  machine documents (`synced`) don't name it; when one names it (or the collection names the
  playlist) it isn't downloaded yet and waits; with no word either way (machine documents of an
  earlier build, or none downloaded yet) it waits `GRACE`, then it is written as new. A document this
  computer wrote itself in place of a late one stays marked (`DocMem.stood_in`) until another computer
  wrote it or its machine document (`synced`) names the folder's version, the version from before comes
  back (an older one of this computer's history), or the folder's listing shows no other computer's
  machine document. The conflict copies: this computer's own
  at once, another computer's after `COPY_GRACE` (its client may still be uploading the original),
  one holding a queued conflict until the user chose.
- **B, merge and apply** (synchronous, inside the server's queue: no request sees half of it):
  the moves journal first, and other computers' new entries go to the music side
  (`applyRemoteMoves`, before the state is copied and `files.json` merged: the records that follow
  a move stay); then per document in `docIds` order the conflict copies (as this computer's own
  changes) and the folder's version, each against the base its lineage names (below); one
  `core.replaceState` (after a `before-sync` backup) and one preferences patch. Deferred while a
  tag run or a blocked store is on (`detail: sync_deferred`, tried again in 15 s).
- **C, write** (async): the manifest is read again (another profile or none: nothing is written,
  the round waits); every document with something new, `rev + 1`, its parents, atomically and read
  back (`writeDoc` never makes a folder: a vanished sync folder is never set up again by a write);
  the base and carry of a document are kept only after its write checked out; the conflict queue;
  the copies that merged clean go to `<data>/sync-conflicts/` (and with sharing off those that nothing
  merges but hold a link of this computer, [Merge rules](#merge-rules)); this computer's machine document
  (presence: at the start and the quit, when it changed, and with every round that wrote).

**Lineage:** this computer keeps the bases of its last 32 versions of each document (by version id;
a round that writes keeps two: the folder's version it merged and its own), the newest whole and the
older ones as patches; on top of these the versions the other computers say they synced last (their
machine documents' `synced`) and the newest version another computer wrote. A version that names
one of them (itself or in `parents`, first match) is merged against that base: a computer that
wrote from an older version doesn't make this computer's later changes look like conflicts or
deletions. A version that names none of them (written afresh by a computer that joined, or after
more than 16 versions with nothing in common named) is merged **two-way**: a record only one side
has is kept, a value both have differently is a conflict (asked; at a join the user's one answer).
Never against this computer's own last write: the other version's missing records would look
deleted and its older values like changes. A write's `parents` are the version it merged (or, for
a document written again from its base, that base's version), the clean conflict copies it took in,
their parents, and the versions the other computers synced last that this computer has merged
(at most 4: however long one computer's line of writes gets, the others find their own version in
it); 16 at most. A clean conflict copy leaves the folder only once a version in the folder names
it: the folder's own, or this round's write (made for it when nothing else changed).

**Triggers:** a save (core's save hook; debounced 5 s, at most 60 s, only when what this computer
would write changed), the start, "Sync now", the window's focus (not within 10 s of a round), a poll
every 45 s (a round when the folder's listing, sizes, times or manifest changed, or the state isn't
`synced`), `fs.watch` as a hint, a flush when the app quits (at most 3 s; the music side's waiting
moves first).

**Never** (see [Invariants](#invariants)): a document that isn't here yet read as deleted; a folder whose
manifest went missing set up again (`error: sync_manifest_missing`; back when the manifest is); a
conflict settled without the user (except the kinds `autoResolve` settles); a round while "is this a new
computer?" waits (`error: sync_new_computer`; the machine id may be another computer's too). The question
exists only while sync is on; switching sync on with another computer's data takes a new id quietly.

**Kept per computer:** `<data>/sync-base/` (`config.json`; `docs/<doc>.json` = `{hist: [{vid, base}],
carry, trouble_since}`; `aliases.json`; `moves.json`, this computer's copy of the journal;
`own-links.json` = `{v: 1, profiles: {<profile_id>: {<doc>: {<record>: <hash> | [<hash>, …]}}}, withdrawn?: (the
same shape)}`, the share-link secrets this computer published, and those it took back out of a playlist's
document: it stays when sync is switched off, a profile's entry goes only
with its whole sync folder (`disable {remove: "all"}`, when the folder is surely not there any more: it is gone
from a folder that answers), and all of it when DJ HQ gives this computer a new id (`takeNewMachineId`);
the `secrets` an earlier build kept in `docs/` are carried over at start (a write that fails then stops
nothing: the next round tries again before anything else, and until it is written those `docs/` files are
neither changed nor deleted, and sync isn't set up anew nor switched off, whatever is to be removed: `sync_failed`);
`joined.json` = `[{gone, kept, key, ids, at}]`, the joins of the last 30 days, gone when sync is switched
off or set up again),
`<data>/sync-conflicts/` (`queue.json` with the user's answers, the conflict copies taken out of
the folder), `<data>/backups/<time>-before-sync.djhq.db` (at most one per 6 hours, and one before
playlists of this computer are joined; the newest 5 kept). `.gitignore` has `sync-base/` and `sync-conflicts/` (the data folder is the project folder
when run from source).

**State** (`status.state`): `error` (`status.error`) before `paused_update` (a newer format) before
`waiting_drive` (folder offline or gone) before `not_downloaded` (documents still downloading) before
`read_only` before `conflicts` (unanswered) before `syncing` (a round runs, a change waits) before
`synced`; `off` while disabled. Shown as the last finished round found it.

**The music side** (`src/syncmusic.ts`, `src/syncfiles.ts`) is wired in once at start:
`sync.setMusicHooks(syncmusic, syncfiles)` (both optional; without them no lease is taken and no
move applied). The engine gives itself as the provider (`syncmusic.setSyncProvider`: `syncFolder()`,
`machineInfo()`, `publishMoves(entries)`, `machineNames()`) and tells it again whenever sync goes
on or off, to another folder or another machine id; `syncFolder()` is null while sync is off or the
new-computer question waits. The status asks it for `locks` (at most 1.5 s; the last answer stands
in) and `cloud_only`; sync off releases its leases while the folder is still there.
`publishMoves` takes the music side's entries (path keys; this computer's machine id is put on
each) or `[old, new]` absolute paths, and is a no-op (0) while sync is off or doesn't share files.

**Test knobs** (never read by a packaged app): `DJHQ_SYNC_DEBOUNCE_MS` (5000), `_MAX_WAIT_MS`
(60000), `_POLL_MS` (45000), `_TIMEOUT_MS` (10000, per file system call), `_GRACE_MS` (15 min),
`_COPY_GRACE_MS` (1 h), `_BACKUP_EVERY_MS` (6 h), `_LIST_TTL_MS` (30000), `_WATCH_MS` (1500),
`DJHQ_SYNC_MACHINE_NAME`, `DJHQ_SYNC_TEST_HANG_FILE` (a file holding a regular expression: reads of
matching sync-folder files never end), `DJHQ_SYNC_LOG` (notes to stdout), `DJHQ_CLOUD_ROOTS`,
`DJHQ_SYNC_LEASE_TIMING` (JSON of the leases' `LeaseTiming` numbers: settleMs, ttlMs, renewMs,
recheckMs, lingerMs, pollMs, ioTimeoutMs), `DJHQ_MACHINE_HW`.

## API

### src/uid.ts
| Export | |
| --- | --- |
| `UID_RE`, `newUid()`, `isUid(v)` | 16 lowercase hex digits: a root's or library's identity on every computer |
| `MACHINE_ID_RE`, `newMachineUuid()`, `isMachineId(v)` | a computer's id: random UUID, lower case |

### src/store.ts (sync parts; all SQL stays here)
| Export | |
| --- | --- |
| `interface HostInfo {hostname, platform, hw?}`, `thisHost()` | the computer running now; `hw` = `hardwareKey()` |
| `hardwareKey()` | a hash (32 hex) of the OS's id for the computer: macOS IOPlatformUUID, Windows MachineGuid (`reg.exe`); "" when unreadable or on another system (not compared); read once; kept only in `meta` (`machine_hw`), never in the sync folder; `DJHQ_MACHINE_HW` stands in (not packaged). Known on both sides, it alone says whether the data folder is on another computer: one copied to a computer with the same name (Migration Assistant) is noticed, a computer whose network name changes is not asked about; an id an earlier build made gets it noted on the first run that reads it |
| `interface MachineInfo {id, hostname, platform, since, changed}` | `changed`: null, `{hardware: true}` (the hardware id is known on both sides and differs: it alone decides) or `{hostname?: {was, now}, platform?: {was, now}}` (compared only while a hardware id is unknown) |
| `machineInfo(host?)` | the id (made once, with hostname/OS, in `meta`); with the same hardware id the stored hostname and OS follow the computer's, quietly (`since` stays); throws `store_blocked` if it must be made while nothing may be saved |
| `machineId(host?)` | the id only |
| `newMachineId(host?)` | "this is a new computer": a new id |
| `keepMachineId(host?)` | "the same computer": the id stays, the host is updated |

### src/core.ts (sync parts)
| Export | |
| --- | --- |
| `CollectionRoot.uid`, `Library.uid`, `Library.snap_at` | identities and the snapshot's read time |
| `ensureUids(state)` | gives every root and library a valid, unique uid; true when it changed anything (runs in `init` and `replaceState`) |
| `collectionOp({op: "add_root", dir, subfolders?, uid?})` | a given uid is kept unless invalid or taken |
| `cleanCues(list)` | exported for the codec |
| `setRootsMovedHook(fn)`, `rootsMoved(moves)` | a configuration import that maps a root to another folder (`remapPaths` moved the state's paths) tells `sync.init`'s hook (a move may carry `files`, old path to new path as the import matched them), which runs `Aliases.moveUnder`, saves `aliases.json` and marks sync dirty |
| `setSaveHook(fn)` | told after a save of the state that wrote a row (a save that changed nothing, as every scan ends with, is no change), every save of the preferences and `replaceState`; never throws into the save |
| `setSyncView(fn)` | the view's `sync` field (`{state, gen, conflicts}`) |

### src/doccheck.ts
`isObj`, `isStr`, `isNum`, `invalid(what)` (throws `config_invalid`), `relKeyOk(k)`, `TID`, `interface TrackRec`,
`checkEdit`, `scLinkOk`, `artOk`, `strOrNull`, `checkFound`, `checkTrack`, `checkPlaylist`, `linkOk`,
`isPrivateLink(u)`, `withoutSecret(u)`, `scrubSecrets(v)`. config.ts re-exports `relKeyOk`.

### src/syncmerge.ts (pure)
| Export | |
| --- | --- |
| `canonical(v)` | canonical JSON (sorted keys, undefined members left out) |
| `type FlatKey`, `type Flat`, `keyOf(path)`, `pathOf(key)` | records: Map of JSON-encoded paths to values |
| `flatten(data, isLeaf)`, `unflatten(flat)` | data ⇄ records (`__proto__` safe) |
| `interface Resolution {pick, local, remote}`, `ABSENT`, `sigOf(has, v)` | a user's choice, bound to two value signatures |
| `interface Conflict {key, path, base, local, remote, inBase, inLocal, inRemote, sigs}` | |
| `interface MergeOptions {foreign?, resolve?, resolutions?}`, `interface MergeResult {merged, local, base, conflicts, toLocal, toRemote, settled}` | |
| `merge3(base \| null, local, remote \| null, opts)` | the per-record three-way merge |

### src/syncdir.ts (all sync-folder I/O; async, time-limited, injectable `SyncFs`)
| Export | |
| --- | --- |
| `SYNC_DIR_NAME` ("DJ HQ Sync"), `MANIFEST_FILE`, `README_FILE`, `README_TEXT`, `SYNC_FORMAT`, `READ_VERSION`, `WRITE_VERSION`, `MAX_DOC_BYTES` | constants |
| `DOC`, `playlistDoc(uid)`, `machineDoc(id)`, `type DocKind`, `docKind(doc)`, `docFile(doc)`, `docOfFile(rel)` | document ids and file names |
| `interface SyncStat / SyncDirent / SyncFs`, `nodeSyncFs`, `interface IoOptions {fs?, timeoutMs?}` | the injected file system (default 10 s per call) |
| `interface Envelope`, `sha256Hex`, `dataHash`, `makeEnvelope(doc, data, {rev, writer, now?, parents?})`, `envelopeText(env)`, `type EnvelopeParse`, `parseEnvelope(text)` | envelopes (`partial` = cut off / bad hash, `newer`, `foreign`; a `parents` list that isn't one is left out) |
| `MAX_PARENTS` (16), `versionId(env)`, `parentsOf(env)` | the lineage: a version's id, and the parents a version merged from it names |
| `interface Manifest`, `newManifest({machine, profileId?, now?})`, `type ManifestParse`, `parseManifest(text)`, `manifestAccess(m)` → `ok \| read_only \| update_needed` | the manifest |
| `type DocRead`, `readDoc(dir, doc, o?)` | `ok \| missing \| not_downloaded (stub \| timeout) \| partial \| newer \| foreign \| error`; never throws |
| `type ManifestRead`, `readManifest(dir, o?)` | |
| `icloudStub(name)`, `icloudTarget(stub)` | `.name.icloud` |
| `writeAtomic(file, text, o?)` | temp file in the same folder, flush, rename (retried on EBUSY/EPERM/EACCES), temp removed on failure |
| `type WriteResult`, `writeDoc(dir, env, o?)` | atomic write + read-back compare: `ok \| changed \| error`; never throws; refuses (`sync_folder_missing`) when the folder isn't there |
| `writeManifest(dir, m, o?)`, `createFolder(dir, m, o?)` | `createFolder` refuses (`sync_folder_has_profile`) when a manifest exists or can't be told missing |
| `type FolderState`, `folderState(dir, {profileId?})` | `ok \| read_only \| update_needed \| offline \| no_folder \| manifest_missing \| not_downloaded \| partial \| other_profile \| error` |
| `interface FolderScan`, `listFolder(dir, o?)` | documents, conflict copies (by envelope `doc`, any `*.json` name), `variants` (a document's name in other letter case while the exact name isn't there), manifest copies, stubs, our temps, unknown, unreadable; only the folder, `shared/`, `shared/playlists/`, `machines/` (never `locks/`) |
| `fixCase(dir, rel, doc, o?)` | a case variant back under its own name (direct, else through a passing name); false when the exact name is taken meanwhile |
| `moveOut(dir, rel, toDir, o?)` | a merged copy to a local folder (written, read back, then deleted from the cloud folder) |
| `cleanTemps(dir, {olderThanMs?, now?})` | removes our stale temp files (default 15 min) |
| `type Availability`, `MIN_PLACEHOLDER_BYTES`, `fileAvailability(path, {fs?, platform?, timeoutMs?})` | `local \| online_only \| missing \| unknown`, stat only |

### src/cloudroots.ts
| Export | |
| --- | --- |
| `type Provider` | `gdrive, gdrive-shared, dropbox, onedrive, icloud, box, nextcloud, insync, other` |
| `interface CloudRoot {provider, label, path, account?}`, `interface CloudRef {provider, rel}` | |
| `interface DetectOptions {platform?, home?, env?, fs?, packaged?, timeoutMs?}` | |
| `interface Rule`, `RULES` | the per-OS table (macOS `~/Library/CloudStorage/*`, iCloud Mobile Documents, Dropbox `info.json`, `/Volumes/GoogleDrive*`; Windows OneDrive variables, Dropbox `info.json`, `~/Dropbox`, `iCloudDrive`, Google Drive's drive letter (streaming, G: by default; D:–Z: probed one at a time, a letter that doesn't answer skipped for 30 min, at most two per scan), its mirror folder `~/My Drive` and `~/Google Drive` (streamed into a folder: its My Drive / Shared drives; else Backup and Sync's, My Drive itself)) |
| `candidates(o?)` | the cloud folders, each once; `DJHQ_CLOUD_ROOTS` (JSON list) replaces detection only with `packaged: false` |
| `within(inner, outer, platform?)`, `cloudOf(p, roots, platform?)`, `cloudRef(p, roots, platform?)` | places in cloud folders (NFC; case ignored on Windows/macOS) |
| `dataDirInCloud(dataDir, roots, platform?)` | the cloud folder holding the data folder (a warning), else null |
| `proposeRootPath(ref, roots, {fs?, platform?})` | this computer's existing folders at `ref` (first = proposal) |
| `type SyncFolderCheck`, `checkSyncFolder(dir, {dataDir, roots, cloud?, platform?})` | refuses `sync_folder_none / _root / _data_dir / _in_collection`; warnings `not_cloud`, `data_dir_in_cloud` |

### src/syncdocs.ts (the codec)
| Export | |
| --- | --- |
| `interface LocalRoot {uid, path, subfolders?}`, `localRoots(state)` | |
| `parsePathKey(k)`, `fileKeyOk`, `pathKeyOk`, `pathKey(abs, roots, platform?)`, `keyPath(key, roots, platform?)` | path keys `@<uid>/<rel>` |
| `class Aliases(platform)`: `get, keyOf, set, delete, moveUnder, entries, size, toJSON, static from` | per-computer key ⇄ path memory; `moveUnder(moves)` moves the remembered paths of a root that was mapped to another folder (a configuration import), keeping each key; with a move's `files` a file moves only to where the import matched it, else it stays |
| `interface Hint`, `type ResolveHow`, `type Resolved`, `interface ResolveEnv`, `resolveKeys(keys, env)`, `resolveDir(key, roots, isDir, platform?)` | the resolver |
| `comboToShared(c, platform?)`, `comboFromShared(s, platform?)` | shortcuts with `Mod` (null where a keyboard can't press it) |
| `KEYS_V` (`"$v"`), `KEYS_FORMAT` (2), `keysFormat(keys)`, `neutralCombo(c, platform)`, `normalizeKeys(settingsDoc, writerPlatform)` → `{data, keys_ok}` | the shortcut set's format; a set without `"$v"` read with its writer's platform |
| `type MoveKind`, `interface MoveEntry`, `MOVE_KINDS`, `MOVES_MAX`, `MOVES_MAX_AGE_MS`, `cleanMoveEntry(e)`, `moveEntryId(e)`, `appendMoveEntries(list, add, {now?, max?, maxAgeMs?})`, `moveRecordId(e)`, `movesDoc(list)`, `movesList(doc)`, `movedAway(entries)` | the moves journal (the music side's rules); the keys it took elsewhere |
| `SHARED_SETTINGS`, `SHARED_PREFS` | |
| `leafRule(kind)`, `flatDoc(doc, data)`, `unflatten` | where records start |
| `hasPrivateLinks(state)`, `hasSecret(value)`, `keepSecrets(remote, local)`, `withoutOwnSecrets(doc, data, own)`, `scrubSecrets`, `isPrivateLink` | private links (Merge rules) |
| `interface CodecCtx {platform?, roots, aliases, includePrivateLinks?, info?}`, `interface Encoded {docs, origins, local_only}`, `encodeAll(state, prefs, ctx, bases?, there?)` | state → documents |
| `stickyPos(order, base)` | playlist positions that don't churn |
| `interface MachineData`, `encodeMachine(state, {name, platform, app_version, now?, known?, cloud?, inbox_dir?, capabilities?, synced?})`, `syncedOf(machineData, doc)`, `proposeRoot(uid, machineDocs, cloud, o?)` | the machine document |
| `type Carry`, `interface DocMerge`, `autoResolve(kind, path, c)`, `mergeDoc(doc, base, local, remote, {applicable, carry?, resolutions?})`, `nextCarry(local, merge, refused)` | merge with the codec's rules |
| `interface ApplyEnv` (+ `keysLocal`: this computer's shortcut format, `keysOk`: the document's set can be read), `applicable(doc, state, path, value, env)`, `interface Change`, `interface ApplyResult`, `changesOf(merge)`, `applyDoc(doc, state, prefs, changes, env, merged?)` | documents → state |
| `validateDoc(doc, data)` | throws `sync_invalid` `{doc, what}` |
| `interface SamePlaylists {uids, adopted, joined, took}`, `joinSame(state, {base, remote, env, apart?})` | one playlist once (Merge rules): `base` / `remote` = the collection document; changes this computer's libraries, answers which uids gave way, which of the folder's it took over, which libraries are gone, which joins this computer made itself; `apart`: uids left out this time (just brought back, or with a conflict copy that names another playlist: `namesAnother`); `ReconcileIn.same` |
| `interface JoinRecord {gone, kept, key, ids, at}`, `unjoinLate(state, records, docs)` | brings back a joined playlist when the kept one's document turns out to name another (Merge rules); changes the libraries, answers the records that still stand |
| `interface ReconcileIn / ReconcileOut`, `reconcileDoc(i)` | one document, start to end |
| `docIds(state)`, `keysIn(docs)`, `hintsOf(files)`, `infoFromCache(state)`, `dormantCounts(resolved)`, `isMachineId`, `keyOf`, `ABSENT` | helpers |

### src/sync.ts (the engine)
| Export | |
| --- | --- |
| `init({dataDir, packaged?, enqueue?})` | at start (server.ts): config and memory, core's save hook and view; a round 0.8 s later when sync is on |
| `status()` (async), `detect()`, `check(data)`, `enable(data)`, `joinPlan(data)`, `joinProbe(data)`, `joinApply(data)`, `now()`, `disable(data)`, `conflicts()`, `resolve(data)`, `privateLinks(data)`, `newComputer(data)`, `rootsMap(data)` | the routes' work ([api.md](api.md)); errors carry `code`, `status`, `vars` |
| `syncFolder()`, `syncState()`, `machineInfo()`, `machineNames()` | "…/DJ HQ Sync" or null; the state name; this computer `{id, name, platform}`; the user's computers' names |
| `publishMoves(entries)`, `readMoves()` | the moves journal (above) |
| `setMusicHooks(music, journalRules?)`, `interface MusicHooks`, `interface JournalHooks`, `interface SyncProvider`, `type MoveEntry` | the music side (above) |
| `lockedError({machine_name, op, since})` | an error the routes answer with 423 `{error: "sync_locked", machine_name, op, since}` |
| `pull(reason)`, `markDirty()`, `runRound(reason)`, `flush(ms)`, `wantsFlush()`, `stop()` | triggers and the quit (main.ts: on focus, before quit) |

### src/server.ts
`sync.init` in `startServer`; `GET /api/sync/status`, `GET /api/sync/conflicts` and the POST routes,
never queued (a round queues its own step B). `errBody` adds an error's `body` fields at the top and
answers `sync_locked` (also the music side's: code and vars only) as `{error: "sync_locked",
machine_name, op, since}`; `errStatus` takes an error's own `status`, else 423 for `sync_locked`, else
500. Headless: Ctrl+C / kill flushes (at most 3 s), then closes the database.

## Design choices

- **Track records live in `shared/tracks.json`**, not in each playlist document: the maps are keyed
  by track id across all playlists (one track can be in several), so one place avoids duplicates
  and contradictions.
- **`acquired` is not synced**: `buildView` creates and deletes it from local file presence, so two
  computers with different files would overwrite each other forever. Each computer sees its own
  files arrive.
- **`subfolders` is per computer** (machine document), not in `shared/collection.json`: with
  different layouts one computer's switch could hide another's files.
- **Removing a music folder on one computer doesn't remove it from the others**; a playlist removed
  on one computer is removed everywhere (the playlist index). A "forget on all computers" action is
  for the orchestrator/UI.
- **A few conflicts are settled without asking** besides snapshots: the seen mark, Bandcamp lookups,
  release cards (automatic data), hints and folder labels (derived). User edits always ask.
- The **playlist index** (`playlists` in `shared/collection.json`) is new: it tells a deleted
  playlist from a document that hasn't been downloaded yet.
- The library's `uid` field existed (the exporting computer's local id); it is now a real uid, and
  config export/import carry it.
- **The lineage names versions, not data:** `parents` hold version ids (the data hash alone made a
  value set back to an earlier one look like that earlier version, and two computers took a wrong
  base and wrote a document back and forth).
- **Shortcut sets carry their format** (`"$v": 2`), so a set written by a DJ HQ with physical
  modifiers is never misread.
- **`shared/moves.json` is a merged document** (an envelope, one record per entry), not a plain list:
  two computers appending at once lose nothing; the entries and the journal's limits are the music
  side's.
- **Conflict copies of another computer** are taken in after an hour (`COPY_GRACE`): its cloud
  client may still be uploading the original; this computer's own at once.

## Known limits

- A folder (not a document) renamed by case only inside the sync folder (`Shared/`) isn't repaired;
  its documents read as missing (never deleted) until it is renamed back.
- Clocks: `last_seen`, the 30 days of the moves journal and the backups' spacing use each
  computer's own clock.
- Path keys can't carry a file name with `\` (POSIX); such files stay local (`local_only`).
- Two keys that resolve to one local file leave both dormant (`ambiguous`); duplicates of one
  recording with one name in two folders need the hint (size or length) to differ.
- Windows was checked through injected platforms and file systems (paths, case, `EBUSY` / `EPERM` /
  `EACCES` renames and deletes, names Windows can't hold: `keyPath` gives null for them) and runs in
  CI after a merge; the integration test hard-stops servers there (no signals), so the quit flush is
  tested on macOS only. No run on a real Windows cloud client yet (OneDrive Files
  On-Demand, Google Drive's G: drive).

## Tests

- `npm run test:sync` (`scripts/test-sync.js`, temp folders and made-up data only; other OSes
  through an in-memory file system): the core, the helpers (shortcut formats, the moves
  journal, lineage ids, case variants, a vanished folder, held files), and the engine in-process
  with a fake music side.
- `npm run test:sync-int` (`scripts/test-sync-int.js`): two headless DJ HQs (own data folders,
  ports, machine names) and a pretend cloud drive (`scripts/lib/fake-cloud.js`: per-computer
  replicas, random delays and order, conflict copies named "(1)", "conflicted copy" and "name 2",
  cut-off files, iCloud stubs, reads that never end, the folder vanishing, the manifest arriving
  last, case-only renames), driven through `/api/sync/*`: enable, join (plan, probe, apply, the first
  merge's question), edits on both at once, the same record on both, shortcut sets of every format,
  documents deleted or renamed, conflicts surviving a restart, the quit flush, before-sync backups,
  switching off, `PRAGMA quick_check` of both databases and a backup.
- `npm run test:sync-e2e` (`scripts/test-sync-e2e.js`, the world in `scripts/lib/sync-world.js`):
  the same two servers with a music folder in the pretend Google Drive and a crate outside it laid
  out differently: join proposals, pins and cues on the other computer's files, leases, a rename
  followed through `shared/moves.json`, a file only in the cloud, a music conflict copy; nothing
  lost on either computer, no temp file left, `quick_check` of both databases.
- What CI runs: [../../generated/scripts.md](../../generated/scripts.md).
