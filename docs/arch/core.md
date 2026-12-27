# src/core.ts by section

Verified at 6e9735b, 2026-12-11.

The state and every action of the app. Overview and flows: [../ARCHITECTURE.md](../ARCHITECTURE.md) §4.

Sections are `// ---------------- name ----------------` comments: `/usr/bin/grep -n "^// ------" src/core.ts`
lists them. Each paragraph below is one section, in file order.

**ffmpeg binaries** — `FFMPEG`/`FFPROBE` (ffmpeg-static/ffprobe-static, asarUnpack'd), `run()` with
timeouts, `CHILDREN` and `LIVE_TMP` (killed/removed in `shutdown`).

**state** — interfaces `PlTrack` (`dur` whole seconds, `dur_ms` the source's own length, from SoundCloud, Apple Music and a TIDAL fraction; `was`: `Former`, the old uploads a row stands in for, see rule E), `Playlist`, `CollectionRoot {id:"r1".., path, subfolders?}`,
`Collection {roots, last_target?, move_target?}`, `Library` (one SoundCloud playlist; `dir/dirs/subfolders`
are legacy pre-collection fields; `former_ids`: libraries joined into this one, or removed copies of its
playlist, whose originals it reads (sync's `unjoinLate` moves a joined one's back with its playlist); `AppState.retired_ids`
keeps those ids when that library is removed too, `nextLibId(libs, retired)` never gives them again;
`AppState.removed_libs`: link key of a removed playlist to its ids that have backups under `originals/`
(and its `aiff_from`), written by `rememberRemoved(st, lib)` (`libraryOp` remove, sync's `applyDoc`). While
another library of the same link key is here, nothing is parked: that library takes the ids into its
`former_ids` and the `aiff_from` records (its own win; its Clean up deletes those originals too), and
`libraryOp` add of a playlist that is here takes over an entry an earlier DJ HQ left for it. An entry can
outlive its playlist being added again, so an id another library has is never handed over from one.
`AppState.backups_of` keeps, by library id, the pre-collection folders (`dir/dirs/subfolders`) of a library whose id
changes hands (`keepFolders`: removed, joined into another): the old relative keys of the backups under that id are
read with those wherever the id goes. Its `files` say which file the backups under an id are of (see file names);
all of it is only on this computer. A rename
reaches the originals and `aiff_from` kept in an entry, but only of a file that is surely still the one DJ HQ made
the backup of (`renameParked`); see file names for the originals it sets aside. A
playlist added again, or brought back by sync, gets its ids through `newLibIds(st, key)`, others never do,
and no new id is one with a folder under `originals/` already (whoever's);
a whole new state without them keeps the old one's, `replaceState`; one whose `removed_libs` is there but undefined
was emptied, and stays so; `AppState.setup_removed` the same: the uids the wizard took out as the last playlist, this computer's own,
carried by `replaceState`, ended by `reconcileDoc` once the playlist is back), `AppState` (all maps documented inline: `assigned`, `by_hand`,
`rejected`, `match_ok`, `overrides`, `edits`, `found`, `na`, `no_sc`, `sc_look`, `dl_origin`, `dl_dead`,
`inbox_hidden`, `inbox_marks`, `history`, `bandcamp`, `sc_card`, `settings`, `acquired`, `dur_cache`, `zip_cache` …).
Key conventions: track maps keyed by track id; local-file records keyed `"x:" + absolute path`;
history keys `"t:" + id` / `"f:" + file name`. File keys/names are absolute paths since the collection
model (`libPath` still resolves old relative keys via `legacyLibPath`).

**Playlists and the whole collection.** A state may have no playlist at all, and the whole collection can be
open while there are some (`STATE.active === ALL_ID`, `"_all"`): `collectionScope()`, where `activeLib()` is
null. `requireLib()` then throws `scope_playlist` and code that only needs a place for records uses
`workLib()` (`looseLib()` there). Runs over every file (tag, convert, AIFF, rename) work only on the files
the request names (`namedFiles`, else `scope_files`). `view.scope` says which of the two the page got. No
action removes the last playlist (`last_library`); only the first-run wizard's `{op: "remove", setup: true}` takes
out the only one, and only a never-read one (`playlist` null), after which the whole collection opens. Sync never
takes "no playlists here" as a removal, so that removal does not spread (`reconcileDoc`). Likes and the playing track
(the Discover bar) read a track that is a row of a playlist from that playlist's own match (`rowFiles`: the pins as
its view settles them (`settledPins`), the row that stands in for an old upload, "Not this file", Free DL records),
less a row set to missing by hand (`setMissingByHand`: Missing in `STATE.overrides`, or No file, a pin to "" in
`STATE.assigned`; the fallbacks below skip such a track too, listed or not) and less an automatic match whose
file's own records (`recordedTracks`: its pin in any entry of `STATE.assigned` (`pinsByFile`), else its found record,
else its `dl_origin` record) name another track than the row or an old upload the row stands in for; that file is free
for the track its records name. A track that is no row of any playlist, and a listed one its playlists left without a
file (not one set to missing by hand), is matched against the rest of the collection (`collectionHave`: a file's
recorded track by its exact id, else name and length, the closest fits first, the liked track's own fresh title; a
file the track said "Not this file" to, or the old upload it stands in for said no to (`heirRejects`), is never its
file; a record naming another track keeps the file out of the guessing; the files other rows of the playlists have are
excluded; the bar and Likes use one rule: a file any other playlist's row has is that row's, `scPlaying`'s `others`). `rowFiles` also says whether a row's match is one to check (`matchDoubted`, the test the view's
`check_match` uses: `matchFiles` doubts it, the user has neither confirmed that file (`STATE.match_ok`) nor set the
track to have it; a pin never): Likes and the bar give the playlist's file only for a pin, a confirmed match or one
without a doubt, so they never call owned what the playlist asks about. A doubted file (and the other file of a near
tie) stays the playlist row's: the collection fallback does not hand it to the track either. `scLikesCheck`
builds each playlist's view first; the bar reads the last scan and never starts one.
A configuration without playlists carries its per-file records in `orphans.files`. A v2 import (`config.ts`
`applyV2`) starts from a copy of this computer's state and replaces only what the file carries: the file's
playlists (only when it has some; they ask `confirm_replace`) with the records kept by track, its roots (a
file may have none, when the wizard skipped the music folders; the folders of this computer that no root of the file
maps to stay in the list, `keptRoots`, with their ids and places: a backup of an original is keyed by the root's id, so a chosen folder takes the id of the folder of this computer it replaces and only a folder new here gets a fresh one; a chosen folder inside a kept folder that scans its subfolders is refused, `folder_twice`, as `addRoot` does, while one beside a kept folder without subfolders, or around a kept folder, is added), its
per-file records (over this computer's of the same key), the portable settings it names and its device; cues, grids,
`no_sc`, `sc_look`, `dl_origin`, the other settings and, for a file without playlists, the playlists, the open one and every
per-track record stay, so sync does not read them as deleted. A root of this computer that the file's root of the same
uid (else the same folder) maps to another folder moves every remembered path under it to the same relative path in
the new folder (`remapPaths`: the keys of `found`, `edits`, `no_sc`, `sc_look`, `cues`, `grids`, `phrase_bar`,
`phrase_len`, `cue_base`, `cue_prev`, `phr_draft`, `rb_wait` and `dl_origin`, the values of `assigned` and `match_ok`, `rejected`, the sets, each playlist's `dir` and
`target`). A file path follows the file the import matched, not its old relative path, because the new folder may be
laid out differently and another recording may sit at the old relative path: `applyV2` lists the remembered files
(`rememberedFiles`, from the same lists `remapPaths` moves), resolves each by the import's own match of the file's keys
(`matches[i].map`) or by one more name match against the folder's unclaimed files (`movedFiles`) and hands the result
to `remapPaths` as `RootMove.files`; a file with no match stays where it was (a folder path keeps the join).
`rootsMoved(moves)` then tells the roots-moved hook, which sync uses to move its aliases the same way
(`Aliases.moveUnder`, through the same `files`; the undo passes them inverted), so the shared key of a file stays the one
the folder has and no new key is made for a pin that did not resolve. `replaceState(next, true)` keeps the
`next.sets` given (the remapped copy) instead of the old state's. Records of this computer only that are not moved
(`conversions`, `backups_of`, `loose_aiff_from`, `Library.aiff_from`) stay as they were.

**Track ids and sources.** `Library.source` (`"soundcloud"` | `"youtube"` | `"tidal"` | `"apple"`) says where a playlist comes from;
absent means SoundCloud. In memory every playlist track id is a **string** (`TrackId`, `src/trackid.ts`): a
SoundCloud id is its digits (`"12345"`), another source's is `"<source>:<id>"` (a YouTube video is
`"youtube:<11 characters>"`, a TIDAL track `"tidal:<id>"` with an id of `[A-Za-z0-9_-]` up to 64 characters,
kept as the text TIDAL gives, an Apple Music song `"apple:<digits>"`), so two services never meet in one key. On disk a SoundCloud id stays a JSON
number, as in every earlier release (`tracks.data`, snapshots, history records, configuration files, sync
documents), so the previous release opens a data folder this one saved: `idOut` writes, `idIn` reads
(`stateOut` / `stateIn` for the whole state, `trackOut` / `trackIn`, `foundOut` / `foundIn` for pieces;
`rows` of `src/store.ts` calls `stateOut`, `init` reads through `stateIn`). `tracks.track_id` stays an
INTEGER column and `SCHEMA_VERSION` is unchanged. A YouTube track's row id is its text in `STATE` and in the
view (`tracks[].id`); the page's handlers pass it as a quoted text (`idArg` in `web/app.js`). Other keys
that embed an id (`acquired["lib2:youtube:<id>"]`, the history key `"t:youtube:<id>"`) are split at the first
colon. `reqTrackId` of `src/core.ts` turns a request's id into that text or answers `bad_request`.

**Sources** (`src/sources/`). A source is a `PlaylistSource` (`src/sources/types.ts`): `recognise(url)` (no network; the
key that names the playlist whatever the link's spelling and the link DJ HQ keeps, or null; a link that is
the source's own but can't be read, such as a YouTube mix, throws its error code), `linkOk(url)` (may a track or
playlist link go into a click handler) and `read(url, prev)` (the snapshot, how many tracks the service would
not hand out, the ids the link lists). `src/sources/index.ts` has `SOURCES`, `sourceOf(library)` and `recogniseOther(url)`
(a link of a source other than SoundCloud) and `otherLinkSource(url)` (the source whose host the link has, playlist or not,
so an album link answers `url_not_full` before anything is asked). A source may also have `isLink(url)`, `ready()` (throws why a read can't start,
asks nobody; `libraryOp` calls it before anything changes) and a split read, `list(url)` (the slow asking) and `merge(listed, prev)` (synchronous,
makes the playlist), which `read` joins. `src/sources/soundcloud.ts` wraps the SoundCloud reader that stays in
`core.ts` (`readPlaylist`); `fetchPlaylist` keeps the SoundCloud logic (gone rows, private-playlist query)
and sends any other source through `fetchOther`. `playlistKey` is the SoundCloud key, else the source's.
`libraryOp` `add` takes a link of another source first (`recogniseOther`) and, with SoundCloud off, refuses anything
else with `url_not_full`; `set_url` refuses a link of the other service (`link_other_source`).

**YouTube** (`src/sources/youtube.ts`): public playlists by link, read without a key or an account through the
npm package `youtubei.js` (pinned exactly; the package is ESM only, so it is loaded when first needed). Only the
library's client and its `actions.execute("/browse", …)` are used: the rows come from YouTube's raw JSON, never from
the library's parser, so nothing depends on which nodes the parser knows. The network is touched in one place, the
fetch the client gets (`setFetch` replaces it in tests and in the probe); each request has its own deadline, and the
wrapper reads the body under it (`setTimeoutMs` in tests), so a connection that stalls or drops mid-answer is `yt_offline`. Page 1 asks for `VL<list>` with the params that
list hidden (unavailable) videos too; later pages follow the continuation token. A page's one list (`firstEntries`:
today the playlist tab's item section, the older layout a `playlistVideoListRenderer` in it; `nextEntries`: the one
append or reload action of a later page) holds video lockups, classic rows or Shorts (`entryOf`) and at most one
continuation, as its last entry; a lockup with no content type or an unknown one fails, a playlist, channel, album or
podcast lockup is no track (`OTHER_LOCKUPS`); the section list's own trailing continuation is no page of rows and is not followed.
A read is complete only when every page has exactly one such list with at least one row on it (a page with only a continuation fails too), every entry is a known row or a continuation,
every continuation is followed to the end with no token seen twice and under the page limit, and, when the header or
side bar states a total in its count fields, never a title (`statedTotal`: "62 videos", "1,560 videos", "87 episodes"), at least that many row entries
were listed (duplicates count, as YouTube counts them). Anything else fails with `yt_unreadable` and leaves the stored
playlist and the files pinned to its rows as they were. An empty playlist is one that states zero videos, has no alert
of any kind and a list that is empty or holds only messages saying there are no videos (`emptyPlaylist`); any other
page without rows (an unknown entry, a notice to sign in or that videos are hidden, a lone continuation) fails. Even an answer
that says it is empty fails when the stored playlist has tracks: they stay until the playlist lists a video again or is removed here. Rows keep the playlist's
order, one row per video (its first place); the length is the badge's text ("3:47", "1:02:03"), 0 without one; a
private or deleted video (no title, "No views") counts as unreadable and keeps the row it had; a lockup of a playlist
or a channel counts as unreadable. A missing playlist (an error alert, no contents) is `yt_not_found`, a failed
request `yt_offline`. All state of a read is its own: two reads at the same time share nothing. `recognise` takes only YouTube's
own hosts over http(s), no credentials or port; mixes (`RD…`), Liked videos, Liked music and Watch later
answer `yt_list_unsupported`. `ytTitle` (marks such as "(Official Video)") runs before `cleanTitle` in
`artistTitle` and `trackMatchNames`; only a "- Topic" channel is the artist (`pub_artist`; a collaboration's channel
text such as "A and 2 more" is none, and a title "Artist - Title" names the artist first). The matcher and its
doubts are the SoundCloud ones (`MATCH_DOUBT` unchanged): a radio edit against a longer file is matched and
marked "longer". A YouTube playlist is **local to this computer**: it is left out of every sync document and of
`buildExport`; see [sync/core.md](sync/core.md#invariants). It is refreshed by the same poller as a SoundCloud
one (`refresh_min`), is never offered Discover or Likes (`scCanWrite` answers `can_other_source`), and its
tracks open on YouTube in the browser (`window.open`), never in the SoundCloud player. Tests:
`scripts/test-sources.js` (the real client on raw answers in YouTube's shape, invented data); `scripts/probe-youtube.js`
is a hand-run check against the real service (it prints the stated total, the rows and the rows without a length).

**Apple Music** (`src/sources/apple.ts`): public playlists by link, read from the playlist's page on
`music.apple.com` without a key or an account: one request, and the JSON the page carries (`serialized-server-data`: the
header's title and `trackCount`, the `trackLockup` rows). The key is `apple:<pl.…>` whatever the country in the link; the link
kept is `https://music.apple.com/<country>/playlist/<id>`. Albums, artists, songs and the private library answer
`ap_list_unsupported`. A page counts as whole only when it is that playlist's and lists as many rows as it counts; anything else is
`ap_unreadable`, 404 `ap_not_found`, a lost connection, 429 or 5xx `ap_offline`, and the stored playlist stays; an empty list over a
playlist with tracks is not believed. **The page lists at most 300 tracks and never says that there are more** (its own count
says 300 too), so a read of 300 sets `Playlist.cut`, `libraries[].cut` in the view, and the page says so (`cutText` in
`web/app.js`). A stored row such a page doesn't list may only have moved past its end, so it stays, after the listed ones, with
the file chosen for it; only a read that isn't cut takes rows away (a new link to another playlist carries none over). A known song
listed without a name keeps the row it had. Music videos count as unreadable. The read is split (`list`, `merge`) as TIDAL's, so it waits outside the file
queue. `artistTitle` takes the artists and title Apple Music names. **Local to this computer**, read only, the same poller.
Tests: `scripts/test-apple.js` (made-up pages; the global `fetch` must never be called).

**TIDAL** (`src/sources/tidal.ts`, the login in `src/tidalauth.ts`, `src/tidallogin.ts`): playlists by link, and the tracks of the connected account's
collection (`https://tidal.com/my-collection/tracks#<user>`), read through TIDAL's official API (JSON:API, base
`https://openapi.tidal.com/v2`) with the user's own login. The login is Authorization Code with PKCE (S256) as a public client
(the client id is public and no secret exists in the program), scopes `playlists.read collection.read user.read`, redirect
`http://127.0.0.1`; it happens in a window of DJ HQ's own (`tidalWindow`, a session in memory that is wiped at the end), which
catches the redirect before anything is loaded (`tidalRedirect`). `tidalAuth(deps)` takes everything it touches as stand-ins
(`fetch`, clock, store, window), so `scripts/test-tidal.js` runs it without Electron: one sign-in at a time, `token()` refreshes one
request at a time 60 s early, only a dead refresh token ends the login (`expired`), `epoch()` grows with every change of the login.
Nothing is asked of TIDAL without a login: `ready()` answers `td_unavailable` (headless), `td_sign_in` or `td_expired`. The login is kept
encrypted by Electron's `safeStorage` in `tidal-login.json` (mode 0600, see [storage.md](storage.md)); where the system has no safe place
it lives in memory until DJ HQ quits (`kept: false`); there is no plain-text fallback. A disconnect removes the login only; the playlists
and their matches stay. A read is **split**: `list` asks TIDAL (one request at a time, at least 500 ms apart, 20 s limit, 429 and 5xx
waits) and records the login's epoch, `merge` (synchronous) makes the playlist and throws `td_changing` when the epoch moved, so
rows of one account never land in a playlist read for another. A read that can't be proven complete changes nothing: every page,
cursor and `itemId` is checked, the playlist's own record (`lastModifiedAt`, `numberOfItems`) must be the same before and after
the pages and the count it states must be there (one retry, then `td_changing` or `td_incomplete`). A track TIDAL no longer shows keeps
its previous row; a track listed twice is one row. `refreshAhead()` and `refresh(ahead)` of `src/core.ts` let `/api/refresh` run `list`
outside the file queue and only the merge inside it; `libraryAhead(data)` and `libraryOp(data, listed)` do the same for Add and Change link (a read in hand is merged before the first change, so one the merge rejects adds no folder or playlist and keeps the active one). A page of the list
whose `links` is missing or malformed (an empty one included: `links.self` must be there), whose `next` is no text, or that names a next cursor without a `next`, is a bad document (`td_unreadable`),
never "the end of the list" (the count TIDAL may leave out is not what saves a short list). A TIDAL playlist is **local to this computer** like a YouTube one (left out of every
sync document and of `buildExport`, kept on import) and read only: DJ HQ writes nothing to TIDAL. It is refreshed by the same poller
(`refresh_min`); `MATCH_DOUBT` is unchanged; `artistTitle` takes the artist and title TIDAL names. Errors are `td_*` codes (`web/lang/*/err.js`).
Tests: `scripts/test-tidal.js` (invented fixtures `scripts/fixtures/tidal/`; the global `fetch` must never be called), `scripts/test-tidal-login.js`
(the window and the file, in a hidden muted Electron).
- `STATE` (exported `let`), `DATA_DIR` (`dataDir()`), `init(dataDir, canPick, canReveal)` → `store.open`
  → `migrateToCollection()` (one-time: library folders → collection roots) → `ensureUids` → `migrateKeyPrefs`.
- `saveState()` → `store.save(STATE)` (diffs rows; no-op while `SAVE_BLOCKED`). `replaceState` (import),
  `writeFileAtomic`, `getPrefs/setPrefs`, `backupDb`.
- `appError(code, text, vars?)` → Error with stable `code`; `errItem(name, e)` → `ErrorItem` for per-file
  error lists (`*_report.error_items`). Every code needs a string in web/lang/{en,pl}/err.js (or an
  area's `code.*`); the UI resolves it with `errText` (see i18n).
- Settings: `getSettings()`, `setSettings(data)` (POST /api/settings; its saving half is `saveSettings`, with `saveDevice` for the player), `convertRules`, `allowedDirs()` (collection roots + inbox: what /api/file may serve).
- `activeLib()`, `libName()`, `requireLib()` (throws `no_library`). `DEV_MODE` env flag.

**the collection** — `collection()`, `collRoots()`, `rootOf(p)` (deepest root), `rootRelKey(p)` →
`"@r1/rel/path"` (backup keys), `backupKeyPath`, `collDisplay(p)` (rel path, root name prefixed when >1
root). Root ops: `collectionOp` (POST /api/collection: add_root, remove_root, subfolders, set_move_target,
rescan; `changeRoots` / `saveRoots` are the saving half without a scan), `addRoot`, `moveTargets`, `moveDest`.
Removing a folder, or turning its subfolders off, leaves the records of the tracks whose files are no longer in the
collection (`lostUnder`); turning subfolders off names them in `view.subfolders_report` `{lost, lost_count}`.

**soundcloud / account / likes** — `playlistKey(url)` (what names a playlist or likes page whatever the
link's spelling, null when it can't be told) and `libraryKey` (a library's, from its link or snapshot);
`fetchPlaylist`, `readPlaylist`, `trackFromApi`, `scrapeClientId`,
`withClientId`; tracks that vanished (`PlTrack.gone`: `lostRows` sorts the rows a read did not return, 404 / 410
for the track alone = gone and kept, alive (the answer is that very track) and not listed = removed, as is an
unlisted private track without asking (`PlTrack.priv`, set by `trackFromApi`, or a secret in its link; a listed
`priv` track whose link has no secret is not asked about at all), anything else kept unmarked, at most 20 asked one by one, the ones
left waiting first next time (`Library.gone_asked`, this computer's); `keepRows` puts kept rows back in place; `noteRead` writes the `sc_gone` and `pl_changed`
notifications; `goneForget` takes a gone row off, with Undo); Discover (`scMe`, `scSession` (from the token provider's answer, `src/sctoken.ts`: signed in, out
only for no session at all or a 401, or `unavailable` when the session or its user could not be read: no sign-out
is read into that), `scTokenUse` (the token for a signed-in call, or the error that says why there is none), `scNow`, `scRepairBarUrl` (the player bar's link with
"undefined" for the artist: repaired only from exactly one matching page, a cached repair only for the same badge,
`ScBarFix`; one left unrepaired is `unresolved`, so status gives no track and a removal refuses it), `scBadgeMatches` (a repaired link's track must have the badge's title and artist), `scCanWrite`,
`scSetInPlaylist` (refuses a write meant for another library or link; on a Likes library whether the track is
liked comes from the account's likes list (`likedIds`), not the library's snapshot, read again before every like and
unlike; a like it already has changes nothing, and its row keeps its added time and takes the account's place
(`placeIn`); SoundCloud takes the unlike of a track that is not liked, and its Undo would like it, so an unlike sent on "unknown" gets an Undo only when something says the track was liked (else
`sc_result.unsure`, no `sc_result.undo`); a list cut at 1,000 never proves a track is not liked, and then the write goes; the write goes through
`setLiked`, so the cached likes follow, also over a likes read still under way; a removal answers the track's
place, `sc_result.at`, an add with `at` puts it back there (one already there keeps its place on SoundCloud, and the
snapshot follows it; the row put back lands next to its neighbours from SoundCloud's list, `placeIn`); a removal also answers `sc_result.undo`, and an add with it puts back the track's `added` time
and the records pruned meanwhile (`putRemoved`; sent again, the row already there keeps that time); `sc_result.unchanged` when nothing was written; the route's `playing`,
when given, must name the track removed, and its check, run again through `meant.check` after the reads and once more when the page sends the request (`ScTransport`'s `before`), refuses a removal
with `track_changed` once SoundCloud's player has another track, or a repaired link's badge names another one or
has no artist), `ScTransport` via
`setScTransport` so api-v2 calls run inside the logged-in page); likes (`scSetLiked`, `scLikesCheck`; `likedIdsCached`
and `likesSay` give status its `liked`, null when the list can't tell). A read of the likes list for the same
account keeps the track data (`LikesSnap.tracks`) of the ids still liked, in the new order, for lookups only, so
`knownLink` keeps working after a quiet refresh; `LikesSnap.fresh` says the data was fetched for this read of the list
(`false` after each read). `likedTracks` returns the data only when it is fresh, else fetches every liked id
(40 per `tracks?ids=` request) once per read of the list, so a title or a Free DL link SoundCloud changed shows on the
Likes page after each read, forced or quiet. `setLiked` leaves `fresh` as it is. A read for another account starts with none.
`scLikesCheck`'s answer has `capped`: how many likes were read when there are more than the 1,000 a list is cut
at, else 0.

**music folders in a cloud drive** — `setSyncHooks`, `fileLease` (leases from syncmusic.ts; it also holds the files
from the background reads, `holdFiles`, see duplicates).

**local scan** — `LocalFile {name, base, path, dur, fmt:[codec,sr,bits], tags:[artist,title,genre], key,
pic, tagv, info?, id3?, wext?}`. `scanCollection(away?)` walks every root (subfolders per root), caches in
`COLL_CACHE` while `watch.ts` reports all roots watched (`setWatching`, `collDirty`), bumps `COLL_VERSION`.
`scanLocal()` = scanCollection (library arg historic). `scanFolder` probes new/changed files
(`refreshCache` → `probe` via ffprobe) and prunes `dur_cache`; skips dotfiles and `*.tmp.<ext>`
(removes stale ones >15 min, `staleTmp`). `folderTrouble`/`driveMissing` → `folders_away`.
`compatReason(fmt, device, wext)` = why a player can't read a file (`DEVICES`).
- **dur_cache** (`CacheEntry`, keyed by absolute path):
  `[size, mtimeSec, duration, [codec, sr, bits], [artist, title, genre], [key, pn, info, id3, pic, tagVer, wext]]`
  (older entries shorter; scanFolder fills the 6th element from tags without re-probing).

**matching** — `norm` (lowercase, NFKD, strips ext and words like mix/edit/feat/free/dl), `ratio`
(difflib port), `sim` (0.6 Jaccard + 0.4 ratio of norm'd strings), `cleanTitle` (free-DL junk in
brackets), name derivation `artistTitle`, `libraryNames`, `shownName`, `extraName`/`extraArtistTitle`
(names for files in no playlist: the file name, a number or key in front left out (`LEAD_MARK`; a number
joined to a word, as in "10-FEET", stays and asks for Check name until the file's artist tags say the same
whole credit, `JOINED_NUMBER`, `sameCredit`); a name with no artist
takes the file's own tags, else the SoundCloud track found for it; also used on downloads and a bare
`{base}`), `fileDiffers`, `tagPlan`, `nameSig`/`handEdit`.

**purchase / free-download links** — `extractLinks`, `classify`, `linkCandidates` → `trackLinks(t, skip)`
(one buy + one free; free tiers: direct file / SoundCloud download button > release card (`sc_card`) >
other gates; `dl_dead` links skipped so the next free link shows), `trackFreeUrls`, `linksOf`, `isPresave`,
`bareHttps` (scheme-less storefront links), `directKind`, `driveFileId`, `cardKind`, `unwrapSc`, `scCardSeen`, `knownLink`, `scDownloadUrl`, extension hooks
`setLinkClaim`/`setAddonViews`, `setSyncView`, Bandcamp hooks (`bandcampWanted/Found/Reject`).
What the link searches add (`src/lookups.ts`, hook `setFoundLinks`): `foundLink` builds such a link,
`withFound` adds it to a row, `linksOf` and `knownLink` only where no link of that kind is there yet (never
into `trackLinks`, `trackFreeUrls` or a "not available" signature), `rowProposals` gives a row its near misses: only those with a link to use (the one place that filters, so the Suggestions page, its nav count and the run's progress never see a linkless one, stored or new).
The Beatport hook `setBeatportLinks` (`src/beatport.ts`): a missing row without a Buy link gets its Beatport page
(`withBeatport`), on the row and in the link search's copy of it (`rowLinks`) only.
The release card over GraphQL: `scBuyLookup` (`POST /api/buy-lookup {ids}`) → `buyLookupWanted` (Missing,
no working free link or only the purchase-button gate) → `scGraph` (`TrackBuyModuleByPermalink`; client_id,
then the Discover transport on 401/403) → `buyModuleCard` → `keepCard`; ≤20 per call, 1.5 s apart, once a
week per track (`<DATA_DIR>/sc-buy-lookups.json`), an hour's pause after any failure.

**tagging & conversion** — `audioMd5(p)` (ffmpeg `-c copy -f md5`: MD5 of stored packets, not decoded
audio), `writeTags(p, artist, title, genre, same?, newKey?)` (temp `p.tmp.<ext>` → verify MD5 → rename; WAV
gets INFO + `id3 ` chunk, AIFF `ID3 ` chunk, MP3 leading tag, all via `mergedTag` = id3.ts `buildId3v23` with
`carriedFrames` so MIK key, PN marker, GEOB, COMM, cover survive; flac/m4a/ogg native tags),
`keepFileMeta` (mode, birthtime, xattrs; where the creation date can't be kept, `STATE.file_added[path]` remembers
it: `PATH_KEYED`, local, gone with the file, so a rewrite never makes a file "new" in Collection). **cover art**: `fetchArt`, `writePicture`, `artCounts`.

**view** — `backupDir(lib)` = `<DATA_DIR>/originals/<lib.id>/`; the originals of files in no playlist are under the id `LOOSE_ID` (`_loose`): `looseLib()` is a stand-in library (id and `aiff_from` = `AppState.loose_aiff_from`, never in `STATE.libraries`) and `backupLibs()` the playlists plus it while `originals/_loose/` exists, which `backupsView` (`loose: true`), `restoreAll`, `restoreOriginal`, `forgetBackups` and the rename code (`renameOne`, `otherBackups`, `aiffRecordsAt`) walk; `originals/<lib>/replaced/` holds
replaced MP3s, deleted files, AIFFs undone, and the copies Write tags makes of files in no playlist. `backupDirs(lib)`: that folder (new backups go there), then
those of `former_ids`; size, restore, clean up and rename cover them all, and a conversion asks all of
them (`backupThere`) before it writes a backup. `backupsUnder(id)`, `backupKeyPath(id, key)` (where a backup goes
back: an old relative key only through the folders of the id it is under, `foldersOf`; null when those aren't known
or it wouldn't be an absolute path, and Restore skips it), `backupEntries` (one per destination over several
folders, but one with a conversion's record always), `backupPlace` (where a backup goes back: its conversion's record
first, else its key), `backupKeyFor(p)` (`@rN/rel` or `@@/base`),
`aiffOfBackup`, `restorable(lib)` (one backup for each place, the latest conversion's), `restorableCount`. `unplaced(lib)`: what Restore has no place for and only the
user can put back (`@@/` keys, old relative keys whose folders aren't known, without a conversion's record), under any of its ids; `backupBytes`
doesn't count it and `cleanBackups` leaves it.
`keptOriginals(lib)` (every one, plus the recorded files
and the put-away files in `replaced/`; the rest of `replaced/` only counted), `keptByLib` (all of them; put-away files
of a removed playlist are listed with the files in no playlist) → `backupsView` (/api/backups: per playlist, grouped by
conversion, and by request for deleted and replaced files).
**put away (deleted and replaced files)** — `STATE.put_away` (`PutAway {kind: deleted|replaced, at, run, lib, from,
snap?, pending?}`, keyed by `backupId` of the file in `replaced/`): `putAway` writes one for every file that goes
there (a delete, a move that replaces, what Restore originals sets aside); `dropPutAway` removes it when the file goes back (`putBack`, `undoDelete`, `undoMove`), when
the backups are emptied (`forgetBackups`) and when `replacedName` gives the name out again. No limit of the history
applies. `buildPutAway` (in `init`) makes the records once from history lines of an older version. `putItem` says
whether the file can go back: `can`, `taken` (something is at `from`; nothing is ever written over) or `folder` (its
music folder is gone; a missing subfolder is made again). `putBack` (part of `restoreAll` with `ids`) applies `snap`
for a deleted file, never pins a replaced one again, and takes the Undo off the history line that moved it.
Never synced or exported (`replaceState` keeps it).
**the record first, then the disk** — a move into or out of the backups saves its record (put-away or conversion)
before the file moves (`putAway`, `takeOut`, `conversionFirst`; while nothing can be saved, `store_blocked` and no
move), with `pending`: the move's other file. `settlePending` (in `init`) finishes what a kill cut off: no backup, no
record; a file left half copied or twice keeps only the whole one; else the file is listed in Restore originals.
`FILE_RUN` (`claimFileRun`, claimed by the route) is the one
delete or bulk move going now, `GET /api/run/progress`.

**rule E** (extension does not matter) — `stemKey(key)` (extension-less NFC lowercase — "X.wav" ≡ "x.AIF"),
`moveRecords`/`renameRecords`/`followRenamed` (records follow renamed files), `matchKeys`, `listAudioKeys`,
`matchFiles` (the auto-matcher; `MATCH_DOUBT` thresholds → "Check file". A pair under `MATCH_MIN` is never read, so
`matchNamePart` compares letters (`ratio`, the costly part of `sim`) only where `ratioMost` says the pair can still get
there; each name is normalised once per run, `matchName`), `sameRecording(a,b)` (same stem
or norm name, dur ±2 s), `betterFile(a,b,cur,aiffFirst)` (lossless > lossy, PCM > FLAC/ALAC, higher res,
keep current, AIFF if aiff_auto), `COPY_MARK` (" (2)", " copy"), `trackMatchNames`, `dlBound`, `matchLib`.
A gone row whose recording a live row of the same playlist lists again (`goneDoubles`: length within 3 s and the
same uploader and title, or the same artist and title as shown) is an old upload, and the live row stands in for it.
`withFormer` writes that on the live row (`PlTrack.was`: the old id, when it was found gone, its match names) with
every read of the playlist and before `goneForget` takes a row off, so the link outlives the old row and a later
change of the new title; an old track listed alive again is its own. In matching (`standIns`, `forMatching`, in
`matchLib` and `inboxMatcher`) the old row sits out, and the new one is matched by the old names too, a Check names
edit included, gets its "Not this file" and its Free DLs, and uses its pin, unless it has a pin of its own (`""`
too) or rejected the file. No file choice is rewritten for that, so a playlist that lists only the old track and
every Undo find the pin where it was made; the records of an old upload stay while a row names it (`keptIds`, in
`buildView`'s pruning, the renames and the configuration export). `setAssign` and `inboxMoveIn` take a lent pin
(`lentPin`) into their snapshot; back to automatic marks the link `free` instead (`freePins`, `setFreed`, undone
with the line), so the row leaves the old pin in one step. Every other gone row keeps its file.

**duplicates** — fingerprint of 3×15 s windows (25/50/75 %), 3 bands, 50 ms frames: `FP_SR, FP_FRAME,
FP_WIN, FP_LAG, FP_SAME=0.75`; cache `FP` persisted to `<DATA_DIR>/fingerprints.json` (`fpLoad`,
`fpSaveSoon`, `fpOf` checks size+mtime); `soundPrint` (ffmpeg raw s16le), `fingerprintFile` (cached), `fpSimilarity`
(worst window's best lag correlation), `FP_PAIRS` memo, `DUP_JOB {running, done, total}` + `fpQueue`
(3 workers in background; each ffmpeg read goes through `readUnheld`), `dupGroups(files)` (only files of equal length ±1 s and >20 s compared;
union-find) → `{groups, pending}`. A fingerprint is not enough to call two files one recording for a rename:
`soundsLike` (is a backup surely of the recording a file is) compares all of both (`soundParts`: decoded at the file's
sample rate by one ffmpeg each, `soundRead` = `{parts, stop}`; `soundsAlike` compares the two, the whole band, every quarter of a second;
they may differ by a rounding step or two), and answers false when a file can't be decoded whole. Both reads have ended when it
answers, also when it stops early or one fails while the other waits for its next part: `stop` kills the process itself (a
generator's `return()` would wait behind that pending read), then waits for its `close`. A backup it tells apart is
set aside (moved) right after. A run that changes files holds them (`fileLease` → `holdFiles`, counted in `HELD`):
the reads of them in `READING` (a set per file; `readUnheld`) are stopped and have ended before the run goes on, and none starts until it
lets go (the stopped fingerprint is not kept; the next view queues it again). The reads someone waits for, the waveform
(`peaks`, `rawOf`, so the close zoom too), the grid (`detectGrid`) and the Set builder's loudness (`setbuilder.energy`), go through
`readWhenFree`: it waits while a run holds the file, and a read a run stopped starts again once it has let go, answering the file's
size and mtime from before that read (the caches are keyed by them). A move of a download under a numbered name
(`inboxMoveIn`) holds that final name too, from before the file is placed through its conversion. ffmpeg opens a file without letting others delete it,
so on Windows a rename, replace or delete of a file being read fails with EBUSY.

**buildView / collectionView** — `buildView(lib?, {plans?})`: THE view every route returns (tracks,
counts, `collection`, `can_pick`, `can_reveal`, `folders_away`, `art`, `aiff`, `convert_rules`, `addons`,
`sync` …). Restarts if `STATE_GEN` changed (state import). Built without `lib` (the active library) it
also carries `loose`, one `looseRow` per collection file matched to no track of any library
(`fileGenres`: `matchInput` per library, settled as that library's next view would: waiting pins
(`filesPending`), pins to files that are gone dropped, pins made of `found` records; `no_name`: nobody knows the artist, so it is neither tagged nor renamed), and `loose_untagged`, `loose_renames`, `loose_names`, and `incompatible_loose` (the loose files Convert would convert, `can_convert` on a row) with `loose_backup_dir`; a loose row also has `genre` (the open playlist's, only for a file in a folder that holds files of that playlist, `looseRow`; it counts in `tagged`) and, with `plans`, a `tag_plan` on tagged rows. The genre Write tags puts into a playlist's files is its name (`libGenre`); built without `lib`, a track's file
counts as tagged with the genre of any playlist it is on (`fileGenres` gives each file the genres of the libraries
that hold it), so Write tags in one playlist never undoes another's; a view of one library alone compares that
library's genre only, and Add cover art (`artRun`) works from the view without `lib`. That matches
every playlist again after any file change, so a step that only looks rows up, and runs once per file (`inboxMoveIn`),
passes the library. `untagged`, `renames` and
`name_checks` count the playlist only. `rename` on a row is the name Rename files would give it.
**picked files** (`picked: true` of /api/tag, /api/rename, /api/convert): `pickedRows(files)` reads each named file
as `collectionView` shows it (the `in[0]` playlist's row, else a `looseRow`) in every scope. Write tags copies each
of them first (`tagCopyPath`), so `tag_report.undo` takes back exactly that run; a file whose own names differ stays
(`kept`); a conversion keeps the original under that playlist and answers `undo`.
`collectionView()`: every file with `in`
(playlists using it, built by calling buildView per library; the active one first, and the row's names are
those of `in[0]`), names, `tagged`, `incompat`, `found`, `no_sc`,
`added` (ms, `LocalFile.added`: creation date, `file_added` wins) and `secs`,
`last_undo`, `dup {group, n, keep, others}` (keep = used by a playlist, else best non-copy file); totals
`dups`, `dups_pending`. `librariesInfo()` (`GET /api/libraries`, the Playlists screen): per library
`tracks`, `have`, `missing` (from its own buildView; null while never fetched), `snap_at`, and `same`:
the other libraries of the same SoundCloud playlist (`how: "link"`) or with exactly the same tracks
(`how: "tracks"`). Restarts like buildView.

**actions** — tag runs: `TAG_RUN {running, kind: tags|art|aiff|convert, done, total, report, run, started, stop}`,
`tagIdle()` (throws `tag_running`/`art_running`/`aiff_running`/`convert_running`), `claimTagRun(kind, run?)` (`run`: the
page's id for the attempt, else one made here; a refused claim leaves the last run's `run` and `report`),
`stopRun(run)` (POST `/api/tag/stop`: a conversion, `convert` or `aiff`, going under that id stops before its next
file; its report then has `cancelled: true, left`, while `stopped` still means a lost file lease),
`tagAll`/`tagRun` (preview, replace, keep_file, seen, all, only, loose; `tagTodo` takes the files in no
playlist with `loose` or `only`, also in the `all` run (the page sends `all` with `loose`), and writes the playlist's genre into those in a folder of its files only; before writing one,
or a file whose names `keep_file` takes over (not in the `all` run), it copies the file to a folder of its own in replaced/ (`tagCopyPath`), which its Undo puts back; `dropTagCopy` then
removes that copy and, when nothing else is in it, its folder; each name `keep_file` changes is a `name` line of the track's or
the file's history, first in `tag_report.undo`, where `original` marks a line whose Undo restores a conversion's backup),
`addArt`/`artRun`.
**originals**: Convert `convertAll({only?, files?, preview?})`/`convertRun` works on what `convertSelection` picks from `convertFilesOf`: the open playlist's matched files and the files in no playlist that lie in a folder of its files (`view.loose` rows with `near`, one rule with the genre: `dirsOfFiles`; `view.incompatible_loose` counts those), no longer `matchedFilesOf` alone (that stays for `aiffRun`, which takes the playlist's files only); `only` names one file of any folder, which may be another playlist's (its originals then go under that playlist), and the report then carries `undo` (the history refs); a loose file's original goes under `originals/_loose/` (`looseLib`, see storage). With a playlist open a `files` array cuts the work of `convertFilesOf` and `tagRun` down to those files (an empty one does nothing). `preview` (`convertPreview`, same selection, writes nothing and claims no run) answers `{total, same, renamed: [{from, to, n}], blocked, kept_rules, cloud_only, loose, bytes, loose_bytes, free_bytes, backup_dir, loose_backup_dir, rb_lost}`; `rb_lost` (also in the `/api/aiff` preview) is how many files that get a new name rekordbox has (`setRbKnown`, `knownCount` in `src/rekordbox.ts`; 0 without a database, null when it can't be read). (in place for readable FLAC/ALAC; `toCopy` → AIFF/WAV copy
next to it for unreadable formats, original to backups, `aiff_from` record), `previewAs` (ALAC → WAV for
preview), `coverFile`, `setTrash`. A conversion for a player always keeps the original;
`settings.originals` (`originalsPolicy`) decides only for the conversion rules (`wavToAiff`, `toCopy`'s
`keep`). `moving` (`wavToAiff`, `toCopy`, from `inboxMoveIn`) tells rekordbox nothing: the move itself names
the download and the final file. A different backup already under a file's name is left, the new original then goes to `replaced/`. Only a
byte-identical one (`sameBytes`) stands for the file, and takes its dates (`takeTimes`).

**conversion records** — `STATE.conversions` (`Conversion {run, at, kind: player|rules|move, device?, from,
to, root?}` (`root`: the uid of the folder of `from`), keyed by `backupId(path)` = the backup's path under `originals/`): `noteConversion` writes one while a
run holds `CONV` (else kind `move`, one run per day); `moveConversion`, `renameConversions` (rename) and
`dropConversions` (`replacedName`, `cleanBackups`) keep them in step. Assigned whole, never mutated. Local
only (`replaceState` keeps them). `backupItem` says where one kept original goes (its record's `from` when
that is in the collection, else its key's place, unless the root number in the key belongs to another folder
than the record's `root` by now) and what Undo does: `can`, `back` (it is already there:
`sameStamp`), `twin` (another extension has its place), `folder` (not there, or not in the collection any
more). A conversion's history line names its backup (`undo.backup`, `backupOf`; `moveConversion` takes it
along): `restoreOriginal` restores that one, and without it goes by the newest record naming the file, else
by the file's place.

**WAV to AIFF** — `wavToAiff` (PCM MD5 `pcmMd5` checked, `aiffSkip`), `aiffAll`/`aiffRun`, `backupMove`
(`moveNew` into or out of the backups), `replacedName(lib, base)` (free name in replaced/), `restoreEntry`,
`restoreAll` (/api/restore: all of the active playlist's, or the `ids` of `backupsView`, looked up, never
made into paths; `restoreEntry` moves a different file in the way to `replaced/` first; each restore that
changed something gets a `restore` line in the file's history, undone by `undoRestore`, which keeps a
file edited since in `replaced/`), `cleanBackups({loose?})` (deletes originals/<lib>/ incl. replaced/ and the `former_ids`
folders, but for `unplaced`; with `loose` it empties `originals/_loose/` instead, which no playlist's clean up touches; `forgetBackups`
then takes the Undo off history lines that need a deleted file (the copy of a `tags` line too), also when the clean up failed half way (one it only can't look
at keeps its Undo; a tag or cover line, which names no backup, keeps it while any playlist has a backup for its file), because `replacedName` gives the names out again; a move keeps its Undo, without the file it replaced), `libraryOp`
(POST /api/library ops; a playlist is here once: `add` of a link whose `playlistKey` a library has opens
that one and answers `library_known` (one without a snapshot is read again; a read that fails names the
library in the error's `library`; a folder that comes with `add` and can't join the collection
(`rootAt`: `folder_inside`, or what `ROOT_GUARD` refuses) is refused before anything is read), `set_url` to another library's
playlist throws `playlist_known`), `refresh`, `setDevice`, `setOverride`.

**history / Undo** — `HistEntry {at, kind, vars?, undo?, undone?}`; `logAction(key, kind, vars, undo?)`
(max 10 per item, 5000 items, debounced save; `historyRun` around Write tags, Rename files and Delete keeps every item of the
last such run, and `trimHistory` applies the 5000 to the others), `logSnap(key, kind, vars, snap)`; `snapOf([[map,key]…])`
captures previous values — only maps in `SNAP_MAPS` (assigned, by_hand, overrides, na, rejected, match_ok,
edits, dl_dead, found, dl_origin, no_sc, sc_look) can be restored by `putSnap`. `keptRef` / `answerWith`
(no-op ⇒ no Undo, `unchanged: true`). `lastUndo(keys)` → a row's own Undo chip: newest undoable entry
<24 h whose kind is in `ROW_UNDO_KINDS` (bulk runs like tags/convert stay out). `historyOf` (/api/history),
`historyUndo` (/api/undo, refs newest-last, only the newest undoable line per item; a refusal `undo_pl_changed` marks the line `stale`), `undoOne` types:
`snap`, `move` (`undoMove`), `original` (`restoreOriginal`), `restore` (`undoRestore`), `tags` (`undoTags`: Write tags in a file in
no playlist; the copy goes back when the audio is still the same, and a file changed since in any other
way only after `undo_file_changed` is confirmed), `rename` (`renameOne` back), `deleted`
(`undoDelete`), `key` (`undoKey`), `rbcues` (`undoRbCues`), `rbphrases` (`undoRbPhrases`), `gone` (`undoForget`: the forgotten row back, with the
records pruned since), `sync` (syncmusic hook). A line that names kept files (`keptNamed`) holds their size and time
(`kf`); another file under such a name refuses the Undo (`undo_backup_changed`; lines of 4.1.0 have no `kf`). History kind labels: `common.history.kind.<kind>` and
`common.undoShort.<kind>` in web/lang/*/common.js — add both languages for a new kind.
`undoMove` does all of it or nothing: it looks at everything first (the file, the replaced one's backup and its
place, the downloads folder; `undo_no_old`, `undo_old_taken`, `undo_no_folder`), makes a missing subfolder again, and
puts back what it moved when a later step fails. A file converted on the way in goes back as it came: the line's
`wav` names that backup (null: not converted; for a line of 4.1.0 only a conversion record made in that very move does),
the converted file goes to `replaced/`. A file out of a zip goes to `replaced/` only while the zip holds its very bytes (`zipStillHolds`); else
it goes into the downloads folder as a file of its own. Emptying the backups marks a line `lost`, which refuses.
What it is about to do is saved on the line first (`doing`, `UndoPlan`), so one the app was killed in goes on where it
was (`stillDue` settles a half or second copy): at start (`finishUndos`, queued by the server) or by the next Undo.
Nothing of it counts as made while a folder it concerns is away, and what left the collection only where the file is
seen at its new place.
Before anything, the file at `at` must be the one that was moved (`checkMovedFile`: size and time, as moved or as
DJ HQ's own last write left them (`own`, set by `restamp` and `convertedStamp`), else the audio checksum `sum`; a
line without one only when DJ HQ wrote tags, a cover or a key into it or converted it since; `undo_file_other`).
A file that gets another name (`moveRecords`, `syncfiles.remapRecords`) takes the line along (`followUndos`), except a
download converted on its way in. A rolled back Undo notes the time a file has now where a disk refused to keep it
(`keepTime`).
Other row actions here: `setDlDead`, `setAssign`/`assignFile`.

**file names** — `renameFiles`/`renameOne`/`renamePlanOf` (one pattern, `renameTo`; the playlist's files,
and the files in no playlist with `loose` or when `keys` names the files; `setRbRenameHook` → rekordbox
`queueRename`). The other rekordbox hooks: `rbFollow` (a conversion that made
another file, its undo, another computer's move), `setRbChangeHook` (rewritten in place, with the
`fileStamp` it had before), `setRbBackHook`
(`undoMove`), `setRbView` (the view's `rb`).
`nameTaken` guards the preview and the rename: a change of letter case alone goes
through only when no other file in the folder has the new name, by way of a short temporary name that is
new each time and not built on the file's (`renameCase`). A file in no playlist reads its names from its file name: when the new name would read
otherwise, `keepLooseName` stores them as an edit, which Undo takes back (`dropKeptName`).
`renameOne` takes along the originals' backups and
`aiff_from` records of every library, and those of the removed playlists (`removed_libs`). Backups are found by the
place they go back to, under every id (`backupsAt`: the `@rN/` key and, with the id's own folders, old relative keys)
and moved to the new name's key in the same folder (`moveBackups`). One that can't be (that key is taken, or two keys
meant the old place) goes under `@@/`, so none still goes back to the old name and none is written over. Before that,
`otherBackups` picks the ones that may be of another recording, and they go under `@@/` too (`setAside`): old relative
keys that go back to the old name, what a removed playlist's id (taken over or parked) has for the new name, and a WAV
of any playlist, here or removed, whose AIFF the file would pass for under the new name (`aiffRecordsAt`: its
`aiff_from` record names a file that is gone, and `aiffOfBackup` would find this one). Such a record is dropped as
well, unless a backup of it that is of this file's recording stays, or Restore would move the file out and Clean up
delete it. The backups are moved before the file: when one can't be, or the file can't, everything moved goes back and
the rename fails with nothing changed. A backup
stays when the id's record or the whole sound (`soundsLike`) says it is this file's; in doubt it goes. For a removed
playlist (`renameParked`) the original follows only when the file is the one the backup is of: `AppState.backups_of`
`files`, the file's size and time recorded when DJ HQ made the backup (`convertRun`, `toCopy`, `wavToAiff`) or
Restore put it back (`restoreEntry`), kept through DJ HQ's own rewrites (`restamp`, once the file was replaced), conversions
(`convertedStamp`) and renames (`followStamp`), and dropped by `cleanBackups`. When that isn't sure (another
recording has the name by now, or the backup is from an older DJ HQ) the backup goes under `@@/` in its folder,
where Restore originals leaves it for recovery by hand. The conversions' records
(`AppState.conversions`) go the same way: they follow the file where the backups do (`moveConversion`,
`renameConversions`), and one whose backup may be of another recording is dropped.

**soundcloud search** — `scApi`, `searchText` (strips URLs, BPM, bit depth, kbps, MASTER, Camelot/track
number prefixes, splits glued words), `extraQuery(f)`, `playlistCandidates` (active playlist first),
`surePlaylistHit`, `searchCandidates(lib, f, q, {broad, local})` (bracket-free query first, merged),
`confident`, `findTrack` (/api/find; without `broad` and with the file's own query it answers what Find all saw, `saved: true`), `setFound` (/api/found; a track already in the playlist becomes a
pin via setAssign), `setNoSc` (/api/no-sc: "Not on SoundCloud" mark `no_sc["x:"+path]`, drops `found`),
`deleteFiles` (/api/collection/delete: refuses used files `delete_used`, moves to replaced/, records it
(`notePutAway`), logs `delete` with undo `{type:"deleted", from, at, snap}`; with `keep_copy` a file goes only while
another member of its duplicate group is on disk and not in the request, else `delete_last_copy`, and the whole
recording is in one of those, else `delete_not_copy` (the decoded sound of the one that stays is reused only while its
path, size and time are the same): the same bytes, or `sameSound`, both decoded to the end and
compared half a second at a time, near exactly between lossless files and with room for a re-encoding), `undoDelete`, `findAll` (/api/find-all, in a playlist or the whole collection (`workLib`); `files`: exactly the open ones of
them, in that order; else cap `FIND_ALL.cap` = 300 a run, skips found/no_sc; files with no valid record first, then
the oldest `at`; candidates are judged best score first; every searched file's result is kept in `sc_look`,
`putLook`). One run at a time (`FIND_RUN`, `find_running`); it is not queued: the plan and each result take a turn
through the `turn` the server passes (`enqueue`), so SoundCloud never holds the queue, and a result for a file that
is gone, used or settled by then is dropped. `stopFindAll` (/api/find-all/stop) and three failures in a row of the
network or SoundCloud (`scTrouble`) end it; `find_report` has `total`, `looked`, `stopped`; a new `STATE_GEN` ends
it too.

**what Find all left (`sc_look`)** — `STATE.sc_look["x:"+path] = {at, q, c}`: the query used (`extraQuery`) and at most
`LOOK_KEEP` candidates, best score first, without `in_playlist` (worked out when read, against the active playlist:
`lookCandidates`, so another playlist's saved answer never reads as in-playlist). `validLook(f)` counts a record only
while `q` is still the file's query (an edited name drops it). `lookKind` is the one classification
(`playlist` / `pick` / `none`) that `findAll`'s report counters and the collection row's `look`
(`{kind, n, best}`, `rowLook`) share. Local to this computer: not in the sync documents or the configuration file;
follows renames and moves (`moveRecords`, `followRenamed`), pruned and removed with a deleted file (Undo brings it back)
where `no_sc` is. Stored whole in `kv` (not in `MAPS`). Test: `npm run test:find`.

**keys page** — `keyFormat()`/`keyNames()` (settings `key_format` camelot|musical|openkey,
`key_names` pl|us|hybrid|both, `wave_style` 3band|rgb|blue), `keysList(rbMap, rbError)` (every collection
file: tag key, rekordbox key/BPM/`cues` count, `differ`), `setFileKey` (POST /api/keys/set: `writeTags(p,"","","",undefined,key)`
writes only TKEY, verified; history kind `key`/`key_off`, undo type `key` → `undoKey`), `rbPathKey` (on macOS
paths are compared in NFC).

**track analysis** — `trackOf` (/api/track), `setTrackCues`, `setTrackGrid`, `setTrackPhraseBar`, `rbWriteCues`, `rbWritePhrases`,
`exportCuesXml` (→ `<DATA_DIR>/rekordbox-cues.xml`, `cuesXmlPath`), `peaks(p, round?)` (3-band waveform, ≤2400
columns, base64, LRU 40; `round` picks the rounded or exact guessed grid, default the setting), `peaksFine`, `detectGrid`, `guessGrid`. See [track-analysis.md](track-analysis.md).

**placing files** — every move and copy to a place claims the name instead of checking it first: `moveNew` and
`copyNew` use a hard link or an exclusive copy, so a file that came there in between is never written over
(`name_taken`). `renameNew` is the part that copies no audio (`syncmusic.moveAcross` copies off the app's thread
when it says it must). It takes a change of letter case as a plain rename, and first renames the source to itself,
so a file another program holds is refused before it has a second name. Across volumes and where the volume has no hard links the source goes only once the copy
holds the same bytes and the source is unchanged (`move_changed`). `restoreEntry` and `undoRestore` move what is at
the place to `replaced/` first and then claim the free name. A copy that fails is removed, so a retry finds the name
free; a disk that refuses to set a file's time keeps the copy with the time of now.
Accepted and not guarded against, as each needs another program to write at just the wrong moment (or a crash as
well): the destination swapped right after the hard link, or the source during the byte compare across volumes; a
target subfolder turned into a link while a conversion on the way into a cloud folder runs; a zip replaced by one of
the same size and time; a file swapped between the last check of a yes to replacing and the move. So is an empty file
another app is writing under the old name at a start after a crash: it is taken for half a copy and removed.

Before a file is written into a folder, where that folder leads is compared with where the collection folders
lead (`reallyInCollection`, `checkWritable`): a link or junction inside the collection that leads outside takes
nothing (`outside_collection`, or `target_outside_collection` as a move target), also on Undo and Restore
originals, and a collection folder reached through a link works as any other.

**rekordbox xml** — `exportRekordboxXml` → `<DATA_DIR>/rekordbox.xml` (`rekordboxXmlPath`), `rbLocation`.

**downloads inbox** — `scanInbox`, `scanInboxZips`, `inboxMatcher`, `inboxView`, `inboxMove`,
`inboxMoveOne` (calls the rekordbox hook `setRbHook`), `inboxMoveMany` (/api/inbox-move-many: the listed files,
`inbox_report`), `inboxMoveAll`, `inboxFind`, `setInboxHidden`, `setInboxNot`, `noteDownload` (dl_origin), `moveFile`, `resolveMoveDest`, `inboxDir`; also `markSeen` (/api/seen: answers
`seen_was` `{lib, was, mark}`; `{undo: seen_was}` restores `was` only while the library's mark is still `mark`),
`setEdit` (/api/edit: a track id, or a file name found among the view's `loose` rows; `lib` names the
playlist whose row Collection shows, so that name saved as it is changes nothing).
A download with a `dl_origin` record (`dlOriginKey`: the scanned path, either Unicode form) belongs to that
track: `inboxView` counts it as "already in the library" only when that track's own playlist row has a file of
its name, never because another track's file has it (generic names such as "Master.wav"); a record whose track has
no playlist row (the whole collection open) confirms nothing, so the download is listed in `unmatched` (or `hidden`)
with its `dl_track`, and `inboxMoveIn` moves it in as "<name> (2)" when the name is taken, with or without a playlist
track; any other download with a taken name stays `name_taken`. A 3.x record has no `of` (the track as it was): in the
collection scope `inboxMoveIn` resolves it from the playlists, the Likes and the playing track, else the record
moves with the file (`dl_origin` under its new path) so the found record can still be made later.
**What the list says of a matched file** (`items`): `same_name` (the track's own Free DL, from a zip only when it
holds one audio file, or `inboxSameName`: the score's name part is full; the title is in the name word for word
(`exactWords`: any alphabet, signs over letters kept, only "Original" / "Extended Mix" left out) with nothing
beside it but the track's artists (`onlyArtists`; where the tags give the artist and the whole title, accents of
Latin letters may be missing from the name); `versionSig` of both names agrees (`sameVersion`); no tag of
the file names another artist or version; every artist tag names one of the track's artists as a whole name, never a
part of one, and "/" joins names only with spaces around it), `exact` (`inboxExact`: `same_name` and the file's unrounded length surely within 2 s of the track's (`dur_ms`,
the source's own; a row with whole seconds only may be up to a second longer, so the second is unsure),
and, but for a Free DL's own file, no other track it could be (`couldBeExact`); of tracks the score cannot tell apart the matcher
takes the one the name is surely of, and of those one whose length fits; `dur_diff` over 2 s is rounded up), `best` (per track: exact first,
then `betterFile`, then the newer `added`), `rivals`, `added` (`fileAdded`), `move_error` (`MOVE_ERRORS`, in memory).
Auto-move and `inboxMoveAll` take `exact && best` with `action === "move"` only. After a move for a track the other
files listed for it (`LAST_INBOX`) are marked `spare` and answered in `spares` while the track has a file.
`STATE.inbox_marks` (`InboxMark`: `spare`, and `not`, the tracks `setInboxNot` said the file is not) is local, pruned
like `inbox_hidden`, part of `SNAP_MAPS`. `setInboxHidden` with an `id` keeps a matched file in `hidden`.
**Zip entries** — a download inside a zip is named by the archive and the entry's whole path (`entry`), with the
archive's size and time as read (`zip_stamp`): `inboxMoveIn` takes that very entry and only from that very archive
(`zip_changed`), and refuses a bare file name the zip holds twice (`zip_entry_ambiguous`). Marks are kept under
"<zip>|<file name>", under the entry's path where the name is there twice (`inboxKey`).
**Replacing** — `replacedBy` names the track's file a move would put into `originals/<lib>/replaced/`;
`inboxMoveIn` throws `would_replace` before touching anything unless the request's `replace` is that file's key and
`replace_stamp` its size and time as shown (`cur_stamp` of a listed item; asked again right before the file moves), lands
a file only where none is (`name_taken`, the old file goes back) and records the replaced one (`notePutAway`). The
track's own Free DL leaves a file only guessed by name, which needs no `replace`. A folder the system refuses is
`move_denied` / `move_denied_src` (`moveDenied`). The `would_replace` error carries them as `vars.key` and `vars.stamp`, so a
caller can ask and send the move again. A page sends a yes with the request only where the file that goes is on
screen (the Downloads row and the Move all question); everywhere else it lets the error ask. A folder picked for a move is not remembered.
Each item of `unmatched` and `hidden` carries `dl_track`: the id of the track its download was started for, from the
record above (null when the download has none), in a playlist's view and in the whole collection alike, so a page
can show which track a download belongs to although nothing is matched to it.

## Flows in detail

**Where-to-get-it links.** `linkCandidates(t)` collects every link of a track: the uploader's purchase
button (`buy_url`), description links (`extractLinks` + `classify`), the release card (`STATE.sc_card`,
the page's "Free Download" banner), SoundCloud's own download button (`sc_dl`, not for a gone track, whose
"not available now" mark only a file ends), the Bandcamp search's
find. `trackLinks(t, skip)` picks at most one Buy and one Free from them, skipping links marked
"doesn't work now" (`dl_dead`, checked against every free link via `trackFreeUrls`) so the next one shows.
Free tiers: a real file (SoundCloud's download button, a Drive / Dropbox / file link) > the release card >
other gates (purchase button, description); ranked by `linkRank` within a tier. The release card comes
from two places: read off the Discover page (`main.ts SC_CARD_JS`/`scCardWatch` → `core.scCardSeen`;
scheme-less storefront links are made https, `bareHttps`) and looked up over GraphQL:
`buyLookupRun` (app.js, after a refresh and after a dead mark) → `POST /api/buy-lookup {ids}` →
`core.scBuyLookup` asks graph.soundcloud.com `TrackBuyModuleByPermalink` (`scGraph`: client_id, then the
Discover transport on 401/403) for Missing tracks without a working free link or whose only one is the
purchase-button gate (`buyLookupWanted`); at most 20 per call, 1.5 s apart, once a week per track
(`<DATA_DIR>/sc-buy-lookups.json`), an hour's pause after any failure, errors stay quiet; `buyModuleCard`
parses, `keepCard` stores in `sc_card`. Test: `npm run test:links`.
Each free link gets `direct` (`directKind`: drive/dropbox/file/soundcloud) and, if the loaded extension claims it,
`via/badge/tone` (`freeProvider` → `claimFn`).

**Link search.** `bandcampRun` (app.js) → `POST /api/bandcamp/start` → `linksearch.start` over
`core.bandcampWanted` (missing tracks without a good link, and lossy files), progress
`GET /api/bandcamp/progress` (`linksearch.RUN`). One track: SoundCloud when due (`scDue`; missing tracks
only), then Bandcamp when due (`bcDue`) and no good Buy link is there (`core.goodBuy`). `scfind.find` asks
api-v2 without a token (`core.scSearchTracks`, `core.scTracksInfo`; at most one request per 1500 ms) and
takes an upload's link with `core.uploadLink` (never a purchase button to a social or streaming site,
`NOISE_HOSTS`); of the sure uploads a shop's release (`core.goodBuy`) goes before another Buy, then Free,
then the nearest length. The other uploads with a link are suggestions (a close upload with none is not). `bandcamp.find` gives a sure hit or near misses (only pages that can be bought or downloaded; with artist
and title swapped, sure only for the swapped name's page or artist at a near length). A SoundCloud find counts,
and stops `scDue`, only while the row shows it. `bcDue` asks again until Bandcamp itself has answered (the
`bc` mark of the record). Sure finds:
Bandcamp's in `STATE.bandcamp`, SoundCloud's in `link-lookups.json` (`lookups.setLooked`), near misses
there too (`setSeen`). A source that refuses is paused for an hour while the other goes on. The row's menu:
`linksearch.findOne`. Settings `bandcamp` / `bandcamp_days` govern both. Test: `npm run test:lookups`.

**Beatport links** (`src/beatport.ts`). Only from MusicBrainz's web service: `find` searches the recording
by title and artist, keeps the ones that fit (`sameTitle`, `artistOk` of `bandcamp.ts`, length), then reads
the web addresses of at most 2 recordings and 3 releases of each; a "purchase for download" address that
`beatportUrl` accepts is the hit. `start` goes over `bandcampWanted` tracks without a file, at most 100 a
run, one request per 1.1 s. A 429, a 5xx, a timeout or a non-data answer is asked again after 3, 10 and 30 s
(`call`); still nothing pauses the run for ten minutes, a 403 at once for an hour, and the page starts it
again after the pause (`bpFollow` in `web/beatport.js`). Switch and
interval are Bandcamp's (`bandcamp`, `bandcamp_days`). Results and rejected pages are in
`<DATA_DIR>/beatport-lookups.json`. `buildView` puts the link first on the row of a missing track without a
Buy link (`setBeatportLinks`, `src: "beatport"`); it is not one of `trackLinks`, so no part of a "not
available" signature, and `bandcampWanted` ignores it. Test: `npm run test:beatport`.

**Downloads + the Tasks queue.** Free DL button with `data-freedl` (link where `ownFetch(l)` = direct or
`via`) → `freeDownload(url, btn, opts)` (`web/app.js`) → `qTask(label, fn, {parent, task})` (
adds a row to `QUEUE`, `qRender()` redraws badge + panel, `qNotify` desktop notification) →
`POST /api/fetch-link {id, url}` → `core.knownLink` (only a link of a known track may be fetched) →
`directdl.download` (direct) or the extension host's `addons.download(via, …)` → `core.noteDownload` (`dl_origin`,
keyed `inboxDir()` + the file's name; it records the link `knownLink` checked at the start of the request, not a new lookup) → `inboxSoon()` → `loadInbox`. Until that look at the downloads folder has
seen the file, the row shows a disabled Downloaded button instead of its links (`FREEDL_GOT` in `web/app.js`,
`gotBtn` in `web/pages/playlist.js`, ended by `freeDlSeen`); then Move in (`waitingBtn`) or, after an auto-move,
Have takes over. Failed → toast with "mark dead" (`markDlDead` → `/api/dl-dead`, which also
kicks the link search) and the link opens in the browser. Stop: `dlStopAll` → `/api/free-download/stop`
→ `dlstop.stopAll`. `opts.parent`/`opts.bulk` group many downloads under one bulk task row (`qItemHtml`,
`qBulkResult`, `qRetry`; "Retry all failed" = `qRetryAll`, `task.width` at a time); no page in this repo
starts a bulk download itself. `qRender` updates the badge and coalesces panel paints to one per frame;
`qPaint` replaces only the rows that changed (keyed by `data-q`) and keeps the list's and an open track
list's scroll. Long every-file runs
(`/api/tag|art|convert|aiff`) use `qTask(…, {run:true})` with progress from `GET /api/tag/progress`
(`qProgress`).
