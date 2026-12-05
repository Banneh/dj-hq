# DJ HQ cloud sync — HTTP API contract (wave 2, fixed; changes only additive)

All JSON. Errors: {error: "<code>"} with codes localized in web/lang/{en,pl}/err.js.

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

Page refresh: after a remote apply (replaceState) the server signals the page the same way it does after a config import (find that path); the shell shows "Data changed on another computer — reloaded".
File operations blocked by another computer's lock return 423 {error:"sync_locked", machine_name, op, since}.
