# Cloud-folder sync: the core (phases 1–2)

The plan is `plans/cloud-config-sync.md` (workspace, outside this repo). This document covers what
phases 1 and 2 built: identities, the pure libraries and their tests. **Nothing is wired yet**: no
orchestrator (`src/sync.ts`), no routes, no UI, no live pull. Every function below is ready for
the orchestrator, and `scripts/test-sync.js` drives them the way it will (`syncRound`).

`djhq.db` never goes into the cloud. The sync folder holds small JSON documents that each computer
merges with its own database.

## The sync folder

```
DJ HQ Sync/
  djhq-sync.json              manifest {format "djhq-sync", format_version, min_reader, min_writer, profile_id, created_at, created_by, app_version}
  README.txt                  "managed by DJ HQ; don't edit; never put djhq.db here" (EN + PL)
  shared/settings.json        {settings: {<shared setting>}, device, prefs: {theme, palette, lang, updateEvery, keys: {<id>: "Mod+…"}}}
  shared/collection.json      {roots: {<root uid>: {label}}, playlists: {<lib uid>: {pos}}, move_target?: "@<uid>/<rel>"}
  shared/tracks.json          {t: {<track id>: {pin, rejected, match_ok, override, edit, na, dl_dead, bandcamp, sc_card}}}
  shared/files.json           {f: {"@<root uid>/<rel>": {hint, found, no_sc, edit, cues, grid}}}
  shared/playlists/<uid>.json {url, snapshot: {at, playlist}, seen_mark, target?: "@<uid>/<rel>"}
  machines/<machine id>.json  {name, platform, app_version, last_seen, roots: {<uid>: {path, subfolders?, cloud?: {provider, rel}} | null}, inbox_dir?, capabilities}
```

Every file is an envelope `{doc, format_version, rev, writer, written_at, sha256, data}`, written as
canonical JSON (sorted keys) + newline: the same data is the same bytes. `doc` names the document, so
a copy under any other name (a cloud client's conflict copy) is recognised by its content; `sha256`
(of canonical `data`) tells a whole file from a cut-off one.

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

**Shared settings**: `auto_move, refresh_min, like_on_add, sc_open, aiff_auto, convert_rules, originals,
bandcamp, bandcamp_days, key_format, key_names, wave_style, cue_view, cue_colors, grid_round`,
`STATE.device`, prefs `theme, palette, lang, updateEvery, keys`.

**Never in the documents** (per computer): paths (except in the computer's own machine document),
`settings.rekordbox`, `do_all`, `cue_autosave`, `inbox_dir`, `history`, `dl_origin`, `inbox_hidden`,
`dur_cache`, `zip_cache`, `client_id`, `acquired`, `active`, `last_target`, `files_pending`, `acq_init`,
legacy library fields, prefs `newsSeen, setupDone, setupPending`, the addon's files.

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
   `resolveKeys(keysIn(...), {roots: localRoots(st), list: (r) => core.listAudioKeys(r.path, true),
   hints: hintsOf(files), info: infoFromCache(st), aliases})`.
4. `encodeAll(st, prefs, ctx, bases)` → this computer's data for every document, plus `origins`.
5. `reconcileDoc({doc, st: <a copy of STATE>, prefs, base, local, remote, carry, resolutions, env})`
   → `publish` (data to write, or null), new `base`, new `carry`, `conflicts`, `apply`
   (`prefs` patch, libraries added/removed). The state copy goes in with `core.replaceState`
   (after a `before-sync` backup, deferred while a tag run, a pipeline or `SAVE_BLOCKED` is on);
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
  that side) → deleted; changed differently on both → **conflict, always for the user** (decision 6).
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
  pass through.
- Unknown keys (a newer DJ HQ) pass through untouched; `validateDoc` allows them.
- Private links (decision 3): without `includePrivateLinks` every share-link secret is cut out of
  what this computer writes, a short `on.soundcloud.com` link isn't written at all, and a secret
  another computer shared stays in the folder (`keepSecrets` on apply puts this computer's own
  secrets back).

### Files on a different layout (decision 2)

A file is named `@<root uid>/<rel>` ("/", NFC). `resolveKeys` finds it here by: the remembered alias;
in its own folder (when mapped) the `core.matchKeys` ladder (exact, without case and composition,
a name unique in the folder, the same name without its audio extension); then by name, then by name
without extension, in **every** mapped folder; ties decided by the hint (same size, else length
±1 s); otherwise dormant: `unmapped` (folder not here), `missing`, or `ambiguous` (with up to 20
candidates for the join wizard). One file answers at most one key. A file found under another
name or place is remembered in `Aliases`, and this computer then writes the other computers' key
for it, so the documents don't churn.

### Music folders in a cloud drive (plan §11)

A collection folder may live in a cloud drive. The machine document stores its place there,
`cloud: {provider, rel}` (`rel` relative to the detected cloud folder, "/", NFC; `cloudRef`). On
another computer, `proposeRoot(uid, machineDocs, candidates)` / `proposeRootPath(ref, candidates)`
propose the same folder in that computer's cloud folders of the same provider
(`~/Library/CloudStorage/GoogleDrive-…/My Drive/Music` ⇄ `G:\My Drive\Music`; Google's localized
"My Drive" names are matched). The layout under it is the same everywhere, so keys resolve exactly.

`fileAvailability(path)` tells `local | online_only | missing | unknown` from `stat` alone (never
reads, so never downloads): an iCloud `.name.icloud` stub (macOS), a Nextcloud/ownCloud placeholder,
or a size with no blocks on disk (File Provider "dataless" files on macOS, Files On-Demand on
Windows; files under 4 KB excluded, they can live in the file system's own records). Not wired into
scanning yet (phase 5a).

## API

### src/uid.ts
| Export | |
| --- | --- |
| `UID_RE`, `newUid()`, `isUid(v)` | 16 lowercase hex digits: a root's or library's identity on every computer |
| `MACHINE_ID_RE`, `newMachineUuid()`, `isMachineId(v)` | a computer's id: random UUID, lower case |

### src/store.ts (additions; all SQL stays here)
| Export | |
| --- | --- |
| `interface HostInfo {hostname, platform}`, `thisHost()` | the computer running now |
| `interface MachineInfo {id, hostname, platform, since, changed}` | `changed`: `{hostname?: {was, now}, platform?: {was, now}}` or null |
| `machineInfo(host?)` | the id (made once, with hostname/OS, in `meta`); throws `store_blocked` if it must be made while nothing may be saved |
| `machineId(host?)` | the id only |
| `newMachineId(host?)` | "this is a new computer": a new id |
| `keepMachineId(host?)` | "the same computer": the id stays, the host is updated |

### src/core.ts (additions)
| Export | |
| --- | --- |
| `CollectionRoot.uid`, `Library.uid`, `Library.snap_at` | identities and the snapshot's read time |
| `ensureUids(state)` | gives every root and library a valid, unique uid; true when it changed anything (runs in `init` and `replaceState`) |
| `collectionOp({op: "add_root", dir, subfolders?, uid?})` | a given uid is kept unless invalid or taken |
| `cleanCues(list)` | now exported |

### src/doccheck.ts (moved from config.ts unchanged)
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
| `interface Envelope`, `sha256Hex`, `dataHash`, `makeEnvelope(doc, data, {rev, writer, now?})`, `envelopeText(env)`, `type EnvelopeParse`, `parseEnvelope(text)` | envelopes (`partial` = cut off / bad hash, `newer`, `foreign`) |
| `interface Manifest`, `newManifest({machine, profileId?, now?})`, `type ManifestParse`, `parseManifest(text)`, `manifestAccess(m)` → `ok \| read_only \| update_needed` | the manifest |
| `type DocRead`, `readDoc(dir, doc, o?)` | `ok \| missing \| not_downloaded (stub \| timeout) \| partial \| newer \| foreign \| error`; never throws |
| `type ManifestRead`, `readManifest(dir, o?)` | |
| `icloudStub(name)`, `icloudTarget(stub)` | `.name.icloud` |
| `writeAtomic(file, text, o?)` | temp file in the same folder, flush, rename (retried on EBUSY/EPERM/EACCES), temp removed on failure |
| `type WriteResult`, `writeDoc(dir, env, o?)` | atomic write + read-back compare: `ok \| changed \| error`; never throws |
| `writeManifest(dir, m, o?)`, `createFolder(dir, m, o?)` | `createFolder` refuses (`sync_folder_has_profile`) when a manifest exists or can't be told missing |
| `type FolderState`, `folderState(dir, {profileId?})` | `ok \| read_only \| update_needed \| offline \| no_folder \| manifest_missing \| not_downloaded \| partial \| other_profile \| error` |
| `interface FolderScan`, `listFolder(dir, o?)` | documents, conflict copies (by envelope `doc`, any `*.json` name), manifest copies, stubs, our temps, unknown, unreadable |
| `moveOut(dir, rel, toDir, o?)` | a merged copy to a local folder (written, read back, then deleted from the cloud folder) |
| `cleanTemps(dir, {olderThanMs?, now?})` | removes our stale temp files (default 15 min) |
| `type Availability`, `MIN_PLACEHOLDER_BYTES`, `fileAvailability(path, {fs?, platform?, timeoutMs?})` | `local \| online_only \| missing \| unknown`, stat only |

### src/cloudroots.ts
| Export | |
| --- | --- |
| `type Provider` | `gdrive, gdrive-shared, dropbox, onedrive, icloud, box, nextcloud, insync, other` |
| `interface CloudRoot {provider, label, path, account?}`, `interface CloudRef {provider, rel}` | |
| `interface DetectOptions {platform?, home?, env?, fs?, packaged?, timeoutMs?}` | |
| `interface Rule`, `RULES` | the per-OS table (macOS `~/Library/CloudStorage/*`, iCloud Mobile Documents, Dropbox `info.json`, `/Volumes/GoogleDrive*`; Windows OneDrive variables, Dropbox `info.json`, `~/Dropbox`, `iCloudDrive`, Google Drive drive letters D:–Z:; Linux Dropbox `info.json`, `~/Dropbox`, `~/Insync/<account>/*`, `~/OneDrive`, `~/Nextcloud`, `~/Google Drive`; GNOME's gvfs mounts are not offered) |
| `candidates(o?)` | the cloud folders, each once; `DJHQ_CLOUD_ROOTS` (JSON list) replaces detection only with `packaged: false` |
| `within(inner, outer, platform?)`, `cloudOf(p, roots, platform?)`, `cloudRef(p, roots, platform?)` | places in cloud folders (NFC; case ignored on Windows/macOS) |
| `dataDirInCloud(dataDir, roots, platform?)` | phase-1 guard: the cloud folder holding the data folder (warn), else null |
| `proposeRootPath(ref, roots, {fs?, platform?})` | this computer's existing folders at `ref` (first = proposal) |
| `type SyncFolderCheck`, `checkSyncFolder(dir, {dataDir, roots, cloud?, platform?})` | refuses `sync_folder_none / _root / _data_dir / _in_collection / _gvfs`; warnings `not_cloud`, `data_dir_in_cloud` |

### src/syncdocs.ts (the codec)
| Export | |
| --- | --- |
| `interface LocalRoot {uid, path, subfolders?}`, `localRoots(state)` | |
| `parsePathKey(k)`, `fileKeyOk`, `pathKeyOk`, `pathKey(abs, roots, platform?)`, `keyPath(key, roots, platform?)` | path keys `@<uid>/<rel>` |
| `class Aliases(platform)`: `get, keyOf, set, delete, entries, size, toJSON, static from` | per-computer key ⇄ path memory |
| `interface Hint`, `type ResolveHow`, `type Resolved`, `interface ResolveEnv`, `resolveKeys(keys, env)`, `resolveDir(key, roots, isDir, platform?)` | the resolver |
| `comboToShared(c, platform?)`, `comboFromShared(s, platform?)` | shortcuts with `Mod` (null where a keyboard can't press it) |
| `SHARED_SETTINGS`, `SHARED_PREFS` | |
| `leafRule(kind)`, `flatDoc(doc, data)`, `unflatten` | where records start |
| `hasPrivateLinks(state)`, `keepSecrets(remote, local)`, `scrubSecrets`, `isPrivateLink` | decision 3 |
| `interface CodecCtx {platform?, roots, aliases, includePrivateLinks?, info?}`, `interface Encoded {docs, origins, local_only}`, `encodeAll(state, prefs, ctx, bases?)` | state → documents |
| `stickyPos(order, base)` | playlist positions that don't churn |
| `interface MachineData`, `encodeMachine(state, {name, platform, app_version, now?, known?, cloud?, inbox_dir?, capabilities?})`, `proposeRoot(uid, machineDocs, cloud, o?)` | the machine document |
| `type Carry`, `interface DocMerge`, `autoResolve(kind, path, c)`, `mergeDoc(doc, base, local, remote, {applicable, carry?, resolutions?})`, `nextCarry(local, merge, refused)` | merge with the codec's rules |
| `interface ApplyEnv`, `applicable(doc, state, path, value, env)`, `interface Change`, `interface ApplyResult`, `changesOf(merge)`, `applyDoc(doc, state, prefs, changes, env, merged?)` | documents → state |
| `validateDoc(doc, data)` | throws `sync_invalid` `{doc, what}` |
| `interface ReconcileIn / ReconcileOut`, `reconcileDoc(i)` | one document, start to end |
| `docIds(state)`, `keysIn(docs)`, `hintsOf(files)`, `infoFromCache(state)`, `dormantCounts(resolved)`, `isMachineId`, `keyOf`, `ABSENT` | helpers |

## Deviations from the plan

- **Track records live in `shared/tracks.json`**, not in each playlist document: the maps are keyed
  by track id across all playlists (one track can be in several), so one place avoids duplicates
  and contradictions.
- **`acquired` is not synced**: `buildView` creates and deletes it from local file presence, so two
  computers with different files would overwrite each other forever. Each computer sees its own
  files arrive.
- **`subfolders` is per computer** (machine document), not in `shared/collection.json`: with
  different layouts (decision 2) one computer's switch could hide another's files.
- **Removing a music folder on one computer doesn't remove it from the others**; a playlist removed
  on one computer is removed everywhere (the playlist index). A "forget on all computers" action is
  for the orchestrator/UI.
- **A few conflicts are settled without asking** besides snapshots: the seen mark, Bandcamp lookups,
  release cards (automatic data), hints and folder labels (derived). User edits always ask.
- The **playlist index** (`playlists` in `shared/collection.json`) is new: it tells a deleted
  playlist from a document that hasn't been downloaded yet.
- The library's `uid` field existed (the exporting computer's local id); it is now a real uid, and
  config export/import carry it.

## Open issues (for the next phases)

- Error codes `sync_invalid`, `sync_timeout`, `sync_folder_*` (incl. `sync_folder_has_profile`),
  `sync_write_check`, `sync_move_out_*` and `store_closed` have no UI strings yet
  (`web/lang/{en,pl}/err.js`; `store_blocked` has them); add them with the first route that returns them.
- The orchestrator decides where the base, carry, aliases and conflict queue are stored, the
  `before-sync` backups and their retention, debounce/polling, and when to treat a missing document
  as new.
- The join wizard: bulk "use the folder's / this computer's" resolutions on the first sync (every
  difference is a conflict without a base), confirming `ambiguous` candidates, and mapping roots
  (`proposeRoot`).
- Path keys can't carry a file name with `\` (POSIX); such files stay local (`local_only`).
- Two keys that resolve to one local file leave both dormant (`ambiguous`); duplicates of one
  recording with one name in two folders need the hint (size or length) to differ.
- Phase 5a/6a (§11): skipping `online_only` files in scans, leases in `locks/`, `moves.json`.

## Tests

`npm run test:sync` (`scripts/test-sync.js`, 43 checks, temp folders and made-up data only; other
OSes through an in-memory file system). CI: `.github/workflows/test.yml` runs `npm ci`, build,
`test:match` and `test:sync` on macOS, Windows and Ubuntu for branch pushes and pull requests.
