# Sync between computers: the user interface

The page side of cloud-folder sync (branch `feature/cloud-sync-ui`). It was built against the HTTP
contract in `docs/cloud-sync-api.md` (engine branch `feature/cloud-sync-engine`) and the music side's
`docs/cloud-sync-music.md` (branch `feature/cloud-sync-music`). It was tested against
`scripts/lib/sync-mock.js`, a stand-in for those routes, and never against the real engine.

The rest of this document covers:

- the files and their hooks into the existing pages;
- the screens;
- what the UI assumes of the server;
- the small server hooks it asks for;
- strings, tests and screenshots;
- open issues.

## Files

| File | What |
| --- | --- |
| `web/sync.js` | Everything the page shows of sync: status polling, the notes, the Settings card, the Collection parts, the setup and join dialogs, the differences, Stop syncing, conflict copies, keep-offline help, and the reload after data comes from another computer. It also teaches `I18N_ERR_VARS` how to word `sync_locked` and `sync_waiting`. |
| `web/sync.css` | Its styles. They use only the app's tokens, so light and dark both work. |
| `web/lang/{en,pl}/sync.js` | The `sync.*` area. |
| `web/lang/{en,pl}/err.js` | Every error code the engine and the music side send. |
| `web/lang/{en,pl}/common.js` | `common.undoChanged.*`, `common.cloud.*`, `common.runStopped`, and the history and Undo kinds `conflict_keep_original` and `conflict_keep_copy`. |
| `web/lang/{en,pl}/doall.js` | `doall.code.sync_waiting` and `doall.code.sync_locked`. These are full sentences, like the other Do everything codes. |
| `web/lang/{en,pl}/prepare.js` | `prepare.cloudOnly`. |
| `scripts/lib/sync-mock.js` | The routes as fixtures: off, join, off-private, race, synced, alone, syncing, conflicts, locked, dormant, unsynced, new-computer, private-unset, waiting, not-downloaded, paused, read-only, error. |
| `scripts/test-sync-ui.js` | `npm run test:sync-ui`. |
| `scripts/screens-sync.js` | `npm run screens:sync`. |

### Hooks into existing files

Every hook is guarded with `typeof … === 'function'`, so a page without `sync.js` works as before.

- **`index.html`** loads `sync.css`, both `lang/*/sync.js` files, and `sync.js` before `boot()`.
- **`app.js`**:
  - `api()` reads every error shape listed under "Errors" below. On a 423 it calls `syncLocked`.
  - `safetyNotesHtml` appends `syncNotesHtml()`.
  - The start-up calls `syncBoot()`.
  - `undoRefs` asks about `undo_report.changed`, then sends the refs again with `confirm_changed: true`.
  - `tagOne` refuses a file that is only in the cloud.
  - The rename report says why a run stopped early (`rename_report.stopped`).
- **`i18n.js`**: `I18N_ERR_VARS[code](vars)` lets a module make an error's vars readable before the sentence is filled.
- **`pages/settings.js`**:
  - `syncSettingsCard()` in Application.
  - `syncRootTags(r)` on every collection folder.
  - `syncCollHtml()` under the folders.
  - `syncPageShown()` when the Settings page opens.
  - WAV → AIFF: the preview and the report show `cloud_only` and `stopped`.
- **`pages/welcome.js`**: `syncWelcomeLink()`, the "Use my setup from a cloud folder" link.
- **`pages/config.js`**: `syncRebase()` around a configuration import, so the state it puts in place doesn't count as news from another computer.
- **`pages/extras.js`**:
  - `syncPageShown()` when the Collection page opens.
  - Collection rows pass `cloud_only` and `unprobed` to the labels.
- **`pages/playlist.js`**:
  - The `cloud` label in `fileIssues`.
  - `fileReportMore(r)` adds `cloud_only` and `stopped` to every run report (`fileReport`).
  - The Write tags and Add cover art previews say which files are left out.
- **`pages/prepare.js`**: the note about this playlist's files that are only in the cloud, and the label on its rows.
- **`pages/keys.js`** and **`keys.css`**: a small cloud marker on Track analysis rows.

## Screens

1. **Settings › Application › Sync between computers.** The card shows:
   - a state pill: Off, Up to date, Syncing, Waiting for the drive, Not downloaded, Paused, Read only, Differences, Stopped, Waiting for you, or On (a state from a newer server);
   - the folder, with Show in folder;
   - the last sync and this computer's name;
   - the other computers: platform, last seen, and the app version when it differs;
   - private links, with a share or keep choice;
   - the synced folders that aren't on this computer;
   - the buttons: Sync now, Review N differences and Stop syncing…;
   - a "What is synced" disclosure.

   While `new_computer` is set, the card asks "Is this a different computer?" with the Yes and No buttons. It doesn't show "Stopped": the engine reports `state: "error"` with `error: "sync_new_computer"` until the user answers.
2. **The notes on top of every page.** They cover:
   - the new-computer question;
   - Paused, Read only, or Stopped with its reason;
   - differences, with Review or Later. Later waits until the count changes.
   - the private-links question. It is only asked while playlists are synced and `private_links_count` isn't 0.
   - another computer working in a music folder (`locks` with `self: false`).

   On the Collection page, these notes appear as well, also while sync is off:
   - files only in the cloud, with How?, which opens the keep-offline help for that drive;
   - synced folders that aren't here;
   - conflict copies of music files;
   - music folders in a cloud drive while sync is off (`unsynced_cloud`), with Set up sync and Got it. Got it lasts for that set of folders (`PREFS.syncUnsyncedSeen`).
3. **Settings › Collection.** Each folder gets a tag for its files that are only in the cloud, which opens the keep-offline help, and a tag when another computer is at work there. Under the folders:
   - each synced folder not on this computer, with "Not on this computer — choose folder" (`POST /api/sync/roots/map`) and where the other computers keep it;
   - the file records that wait for those folders;
   - the conflict copies.
4. **The setup dialog** (from the card): the cloud folder → what to sync → keep it offline → done.
   - The folder step shows the drives found, Another folder…, a typed path with its check, and warnings about the data folder and the collection being inside the cloud drive.
   - The what-to-sync step includes an explicit choice about private links: nothing private is sent without a yes.
   - A folder that already holds a setup becomes a join, also on a 409.
5. **The join dialog** (the welcome screen's link, or a folder that already holds a setup): the cloud folder → the music folders here → what to sync → keep it offline → done.
   - For each music folder: where the others keep it, a proposed path, a live count of matching files, Browse, or "Not on this computer".
   - Files that could be one of several: pick one.
   - The first sync's differences, with a bulk choice: ask, keep this computer's, or keep the other's.
   - The other computer's per-computer settings (downloads folder, rekordbox, Do everything) are offered unticked.
6. **Differences.** Each item shows this computer's value and the other computer's, side by side, grouped by document. Nothing is preselected, and Apply waits for a choice.
7. **Stop syncing.** Three choices: keep the sync folder, also take this computer out of it, or delete the whole sync folder for every computer. The last one names the computers it stops and asks again.
8. **Conflict copies of music files.** For each copy:
   - the original and the copy, with size and time;
   - why it counts as a copy (its name pattern) and whose it probably is;
   - three choices. If the original is gone, there are two: leave it, or give it the original's name.

   The report's toast offers Undo, after which the copies are listed again.
9. **Keep-offline help**, per cloud drive and per system.
10. **Files only in the cloud:**
    - a "Only in the cloud" label on track rows, Collection rows and Prepare rows, and a marker on Track analysis rows;
    - the Prepare note;
    - previews (`cloud_only`: "N files … are left out until they are on this computer") and reports ("… were left out", "It stopped early: …").
11. **Undo of a file that changed since:** "Undo anyway?" names the file. Cancel is the default.
12. **Data from another computer.** When `data_gen` changes, or `last_sync` moves while the view differs, the page reloads its view as it does after a configuration import, then says "Data changed on another computer — reloaded".

## What the UI assumes of the server

Everything follows `docs/cloud-sync-api.md`. Additions are only read when present, and the page works without them.

### Status: `GET /api/sync/status`

- **Contract fields:** the UI reads all of them.
- **Additions it reads** (the engine's, in `docs/cloud-sync-api.md` on `feature/cloud-sync`):
  - `data_gen`: the mark for data put in place from another computer.
  - `private_links_count`: 0 means there is nothing to ask.
  - `detail: "sync_deferred"` while syncing: the card says changes wait until a tag run or Do everything here is done.
- **Additions it doesn't read:** `data_changed_at`, `syncing`, `pending`, `read_only` (the state says it), `waiting`, `profile_id`, `log`, and `detail`'s `sync_folder_missing` / `sync_folder_offline` (the Waiting for the drive text covers both).
- **`error`:** a code, said through `sync.folder.<code>` or `err.<code>`. Unknown words are shown as they come.
- **`new_computer: true`:** the state is "Waiting for you", whatever `state` and `error` say.
- **Unknown `state`:** shown as "On".
- **404:** the server has no sync. No card, no notes, no welcome link.

### Errors

`api()` takes all four shapes:

| Shape | Source |
| --- | --- |
| `{error: code}` | the contract |
| `{error: code, code, vars?, message}` | the engine's `syncErrBody` |
| `{error: words, code, vars?}` | `errBody` |
| `{error: "sync_locked", code, machine_name, op, since, vars: {machine_name, machine, op, since, root_uid, label?}}` | the music side's 423 |

How `api()` reads them:

- **`err.code`:** `code`, or `error` when that is a code.
- **`err.message`:** `message` when `error` is a code.
- **`err.vars`:** the top-level details merged with `vars`.
- **Op names:** `I18N_ERR_VARS` turns `op` into words (`sync.op.*`: tags, art, convert, aiff, rename, move, delete, restore, undo, key, do_all, conflicts, other). An empty `machine_name` becomes "another computer".

### Routes

| Route | What the UI sends and reads |
| --- | --- |
| `detect` | `candidates[{provider, label, path, has_profile?}]`, `data_dir_in_cloud`, `roots_in_cloud`. A drive with `has_profile` gets a "Has a DJ HQ setup" tag. `account` isn't read: the engine's label already names it. |
| `check {folder}` | `ok`, `error`, `profile.machines`, and the additions `folder` (the sync folder itself) and `warnings`. The UI says where DJ HQ will keep its files: the server's `folder`, else `syncSubfolder()`, which adds "DJ HQ Sync" as the engine does. `not_cloud` adds a note that the folder must be kept in sync by something; it doesn't block. The folder sent to `enable` and `join/*` is the one the user chose. |
| `enable {folder, scope, private_links}` | A 409 `sync_has_profile` turns the dialog into a join. `private_links` is `declined` unless the user said yes, also when there is nothing private. |
| `join/plan {folder}` | `roots[{uid, label, others, proposed_path, match_count}]`, `files_ambiguous`, `conflicts_preview`. Optional `machine: {machine_name?, inbox_dir?, rekordbox?, do_all?}`, see the hooks below. |
| `join/probe {uid, path}` | `{match_count}`, and `path` when the server normalized it. |
| `join/apply` | `{folder, roots, files, scope, private_links, bulk}`, plus `machine: {inbox_dir, rekordbox, do_all}` when the plan offered it. |
| `now`, `disable {remove}`, `private-links {accept}`, `new-computer {is_new}`, `roots/map {uid, path}` | The UI reads the status that comes back. |
| `conflicts` | `items[{id, doc, key, kind, label, local, remote}]`, where `local` and `remote` are `{value, at, machine_name, absent?, text?}`. `absent: true` shows as "deleted". `text` is optional: the server's own words for the value, used instead of the UI's rendering. Cues (`[{kind, slot?, ms, out?, comment?}]`) show as their pads and times (hot cues first, five at most, `syncCuesHtml`), a grid (`{bpm, ms}`) as its tempo and first beat. Kinds come in both forms: the contract's (`pin`, `cues` …) and the engine's (`track_pin`, `file_cues`, `playlist_url`, `folder_label` …). `addon` and `other` get no kind tag. Add-on documents are grouped under "Other" and never named. |
| `conflicts/resolve {items[{id, pick}]}` | `{left}`. |
| `GET /api/collection/availability` | `roots{[uid]: {local, online_only, unknown, label, cloud: {provider, label} or null, lease}}`, `scanning` (the UI asks again every 3 s), `unsynced_cloud[uid]`. |
| `GET /api/sync/audio-conflicts` | `items[{root_uid, path, original, machine_hint, pattern, original_exists, size, mtime, original_size, original_mtime}]`. Times may be seconds, milliseconds or ISO. |
| `POST /api/sync/audio-conflicts/resolve` | Reads `{items: the copies left, report: {done, errors, error_items, undo}}`. |

### Views

- **Track, Collection and Track analysis rows:** `cloud_only` and `unprobed`. When `tagged` and `incompat` are null, no "Needs tags" or "Convert" label is shown.
- **Totals:** `cloud_only`.
- **Previews and reports** of tags, cover art, convert and WAV → AIFF: `cloud_only` and `stopped {code, text, vars}`. Also `rename_report.stopped`.
- **Undo:** `undo_report.changed[{key, at, name}]`, sent again with `confirm_changed: true`.
- **`sync: {state, gen, conflicts}` in every view** isn't read: the status poll's `data_gen` does that job, within 5 s.

## Server hooks asked for

These are small, additive, and owned by other agents. Until each is done, the page falls back as noted.

1. **`uid` on the view's collection roots.** In `/api/state`, `collection.roots`, and in `/api/collection/view`, `roots`: `coll.roots.map(r => ({ id: r.id, path: r.path, subfolders: !!r.subfolders }))` should add `uid: r.uid`. In `core.ts` this is `buildView` and `collectionView`, on every branch.

   Without it, the per-folder tags (files only in the cloud, another computer at work) can't be tied to a folder row. The Settings card then shows one total under the folders instead. `scripts/lib/sync-mock.js` adds the uids for the tests and screenshots.
2. **The join's per-computer things.** `join/plan` can say what the other computer has that belongs to one computer only, as `machine: {machine_name, inbox_dir: path or null, rekordbox: bool, do_all: bool}`. `join/apply` then takes `machine: {inbox_dir, rekordbox, do_all}`; all are false unless ticked.

   The engine ignores both today, so the step simply doesn't show. A downloads folder is only offered when its path can work on this system.
3. **Words for a difference's label.** For settings, the engine's `labelOf` returns the internal key, such as `refresh_min` or `keys.play`. Either a label in the app's language or `text` on each side would read better. Track, file, playlist and folder labels are names already and are fine.

## Strings

- **Coverage:** every string exists in en and pl, with the same keys and the same placeholders. Polish has `one`, `few` and `many` plural forms, the informal "ty", and „…” quotes.
- **`err.*`:** fragments without a full stop, lowercase unless they start with a name. They are used inside sentences such as "Sync stopped: {error}. …".
- **`doall.code.*`:** full sentences.
- **Codes covered:**
  - the contract's and the engine's: `sync_invalid`, `sync_timeout`, `sync_folder_*`, `sync_has_profile`, `sync_write_check`, `sync_move_out_*`, `sync_failed`, `sync_already_on`, `sync_backup_failed {error}`, `sync_manifest_missing`, `sync_new_computer`, `sync_no_profile`, `sync_other_profile`, `sync_root_taken {dir}`, `sync_update_needed`, `sync_write_failed`, `store_blocked`, `store_closed`;
  - the music side's: `sync_locked`, `sync_waiting`, `undo_file_changed {name}`, `conflict_gone {name}`.
- **The keep-offline help (`sync.keep.*`) uses the cloud apps' own menu names,** such as "Always keep on this device", "Offline access › Available offline" and "Keep Downloaded". The Polish text gives the Polish names, in places with the English name in brackets. They should be checked against the Polish versions of the apps; see the open issues.
- **Nothing about the private add-on appears anywhere.** No What's new entries yet: that is a release step.

## Tests and screenshots

- `npm run test:sync-ui` (also a CI step after `test:sync`) loads the page's own scripts in a node `vm` with the mock. It checks:
  - en/pl key and placeholder parity;
  - plural forms and typography;
  - every error code and op name;
  - every fixture rendered in both languages: balanced html, no missing key, no "undefined", no empty quotes;
  - `api()` with every error shape;
  - the status poll, and the reload after data from another computer;
  - the setup, join, differences and conflict-copy flows;
  - Undo of a changed file;
  - the files-only-in-the-cloud labels, reports, previews and Prepare note;
  - the note for a music folder in a cloud drive while sync is off;
  - the engine's additions: a check's sync folder and `not_cloud`, a drive with a setup, a record deleted on one side, a sync that waits.

  It uses no server, no data folder and no music file.
- `npm run screens:sync` (`DJHQ_SCREENS_LANG=pl` for Polish) runs a hidden Electron window over this branch's server, on the throwaway home from `scripts/sample-home.js`, with the mock answering the sync routes. It writes `review-screens/sync-<lang>/{light,dark}/NN-name.png`, 52 pictures per theme. That folder is git-ignored.

## Open issues

- **Settings differences** are labelled by their internal key (hook 3).
- **The welcome screen's footer** says "Everything stays on this computer. Nothing is uploaded." That stays true of DJ HQ itself, but once sync is set up the cloud drive uploads the "DJ HQ Sync" folder. The wording should be reconsidered (`welcome.privacy`).
- **The join's per-computer things** (hook 2) aren't in the engine yet.
- **View roots have no `uid`** (hook 1).
- **The Polish cloud-app menu names** in the keep-offline help were written from the apps' documentation. They need checking in the Polish versions of OneDrive, Google Drive, Dropbox, iCloud and Box.
- **The engine sends `local.at: null`,** so the differences dialog shows no time for this computer's side.
- **Not shown:** the 423's `label`, because the sentence says "this music folder"; the status's `log` and `waiting` (a "recent activity" list could use them later).
- **Do everything's waiting step** (`sync_waiting`) is drawn by `pages/doall.js` with the new strings. It is covered by the tests but not by a screenshot, because a real run is needed.
- **The Collection page has no filter** for files that are only in the cloud; they carry the label only.
- **The UI has only been run against the mock.** The next step is the merged branches.
