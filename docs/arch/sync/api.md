# Sync between computers: the HTTP contract

Verified at 2b572b2, 2026-12-06.

The `/api/sync/*` routes (`src/server.ts`, work in `src/sync.ts`; the music side's in `src/syncmusic.ts`).
The contract is fixed: changes are only additive. The engine behind it: [core.md](core.md); the music side:
[music.md](music.md); what the page reads of it: [ui.md](ui.md).

All JSON. Errors: `{error: "<code>"}` with codes localized in `web/lang/en/err.js` and `web/lang/pl/err.js`.

```text
GET  /api/sync/status → {
  enabled, folder, provider, state: "off"|"synced"|"syncing"|"waiting_drive"|"not_downloaded"|"paused_update"|"read_only"|"conflicts"|"error",
  error?, last_sync, machine: {id, name, platform}, new_computer: bool,
  machines: [{id, name, platform, app_version, last_seen, self}],
  conflicts: n, scope: {settings, playlists, files}, private_links: "unset"|"accepted"|"declined",
  dormant: {roots: [{uid, label, hint: {machine, path, cloud?:{provider, rel}}}], files: n},
  locks: [{root_uid, label, machine, machine_name, op, since, expires, self}],
  cloud_only: {[root_uid]: n} }
POST /api/sync/detect {} → {candidates: [{provider, label, path}], data_dir_in_cloud: bool, roots_in_cloud: [root_uid]}
POST /api/sync/check {folder} → {ok, error?, profile?: {machines: [...], format_version, readable, writable}}
POST /api/sync/enable {folder, scope, private_links: "accepted"|"declined"} → status   (folder without profile: create; with profile: 409 {error:"sync_has_profile"} → use join)
POST /api/sync/join/plan {folder} → {roots: [{uid, label, others: [{machine_name, path, cloud?}], proposed_path|null, match_count}], files_ambiguous: [{key, candidates: [path]}], conflicts_preview: n}
POST /api/sync/join/probe {uid, path} → {match_count}
POST /api/sync/join/apply {folder, roots: {[uid]: path|null}, files: {[key]: path|null}, scope, private_links, bulk: "keep_local"|"keep_remote"|"ask"} → status
POST /api/sync/now {} → status
POST /api/sync/disable {remove: "none"|"machine"|"all"} → status
GET  /api/sync/conflicts → {items: [{id, doc, key, kind, label, local: {value, at, machine_name}, remote: {value, at, machine_name}}]}
POST /api/sync/conflicts/resolve {items: [{id, pick: "local"|"remote"}]} → {left: n}
POST /api/sync/private-links {accept: bool} → status
POST /api/sync/new-computer {is_new: bool} → status
POST /api/sync/roots/map {uid, path|null} → status          (map/unmap a shared music folder on this computer)
GET  /api/collection/availability → {roots: {[root_uid]: {local, online_only, unknown}}, scanning: bool}
GET  /api/sync/audio-conflicts → {items: [{root_uid, path, original, machine_hint}]}
POST /api/sync/audio-conflicts/resolve {items: [{path, action: "keep_both"|"keep_original"|"keep_copy"}]}
```

File operations blocked by another computer's lease return 423
`{error: "sync_locked", machine_name, op, since}`.

## Engine additions

Everything above holds; these are additions (`audio-conflicts` and `availability` are the music side's,
[music.md](music.md)).

**Errors of `/api/sync/*`:** `{error: "<code>", code: "<code>", vars?, message}` with an HTTP status:
`error` is the code (as above), `code` repeats it the way every other error of the app has it, `vars`
fills the text, `message` is English for logs.

| Code | HTTP | When |
| --- | --- | --- |
| `sync_folder_none` | 400 | no folder, or not an absolute path |
| `sync_folder_root`, `sync_folder_data_dir`, `sync_folder_in_collection`, `sync_folder_gvfs` | 400 | a folder that can't hold the sync folder (also `check.error`) |
| `sync_folder_not_found`, `sync_folder_offline`, `sync_folder_not_ready`, `sync_folder_error` | 400 | not there / not reachable / still downloading (or its manifest isn't here yet: never set up over it) / unreadable |
| `sync_has_profile` | 409 | `enable` on a folder with a profile: use join |
| `sync_no_profile` | 409 | `join/*` on a folder without one |
| `sync_update_needed` | 409 | `join/*` on a folder of a newer format than this DJ HQ reads |
| `sync_already_on` | 409 | `enable` / `join/apply` while sync is on |
| `sync_other_profile` | 409 | `disable {remove: "all"}` of a folder that holds another profile now |
| `sync_root_taken` | 409 | `join/apply`, `roots/map`: the folder or the uid is another shared folder's `{uid, dir}` |
| `folder_not_found` | 400 | `join/apply`, `roots/map`: not an existing absolute folder `{dir}` |
| `bad_request` | 400 | `roots/map` without a valid uid |
| `store_blocked` | 500 | nothing may be saved now |
| `sync_failed` | 500 | `enable`, `join/apply`, `disable`: what an earlier build remembered as shared can't be written to `own-links.json` yet; sync stays on and nothing is changed. `remove: "all"` goes through when it removes every file of DJ HQ's from the folder; when one of them can't be removed, the others are gone and sync stays on |
| `sync_locked` | 423 | a file operation another computer's lease blocks; also `machine_name, op, since` at the top |

`status.error` (state `error`): `sync_manifest_missing` (the folder lost its manifest: never set up
again), `sync_other_profile`, `sync_folder_error`, `sync_write_failed`, `sync_new_computer`,
`sync_backup_failed`, `store_blocked`, `sync_failed`.

**Another computer's data:** `new_computer` is true only while sync is on (rounds then stop with
`sync_new_computer` until `new-computer` is answered), and only then the status adds
`new_computer_names: {was, now}`: the short name of the computer the data was last used on, and this
computer's. With sync off nothing is asked: `enable` / `join/apply` take a new machine id quietly.

**`GET /api/sync/status`** adds: `data_gen` (n, goes up whenever a sync applied changes here) and
`data_changed_at`; `detail` (why it waits or syncs: `sync_folder_missing`, `sync_folder_offline`,
`sync_deferred` = applying waits for a tag run or "Do everything"); `private_links_count` (private
links in this computer's data, for the question); `syncing` (a round runs); `pending` (a change
here waits to go out); `read_only`; `waiting` (`["<doc>:<why>"]`, documents not merged yet: `missing`,
`not_downloaded`, `partial` (not here yet: never read as deleted), `newer` (a newer DJ HQ's),
`sync_invalid` (damaged), `foreign`, `error`, `writer` (shortcuts of a computer this one doesn't
know yet)); `profile_id`; `log` (`[{at, what}]`, newest first). `machine` is null while the
database can't say. `locks` and `cloud_only` come from the music side (empty without it).

**`GET /api/sync/conflicts`** items add: `path` (the record's path in the document), `copy` (the
conflict copy's file, null for the folder's document), `found_at`, and `absent` in `local` /
`remote` (deleted on that side).

**`POST /api/sync/check`** adds `folder` (the sync folder: "…/DJ HQ Sync" under the folder given,
or the folder itself when it is one), `warnings` (`not_cloud`, `data_dir_in_cloud`), `provider`, and
`profile.profile_id`, `profile.created_at`. `enable` / `join/*` take either folder too.

**`POST /api/sync/detect`** adds `candidates[].account?` and `candidates[].has_profile`.

**Page refresh:** every view (`/api/state` and the others built by `buildView`) has `sync: {state,
gen, conflicts} | null`; `gen` is `status.data_gen`. When it moves, data changed on another
computer: the page reloads what it shows (the server applied it with `core.replaceState`, as an
import does).
