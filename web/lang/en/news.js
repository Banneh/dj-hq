/* DJ HQ strings: news, English (the source). What's new: the changes of every version (news.js). */
I18N.add('en', 'news', {
  title: 'What’s new',
  titleAfter: 'What’s new in DJ HQ {version}',
  subAll: 'The changes of every version. You have DJ HQ {version}.',
  subSince: 'Your last version was {version}. Here is what changed since then. You can open this list again from the ⋯ menu.',
  menu: 'What’s new…',
  v: {
    '4_2_0': {
      i1: '<b>One Show menu</b>: the filters above the lists are now in one menu, and you can turn on several at once. More lists can be sorted, and the arrow keys move through them.',
      i2: '<b>Collection</b>: pick many files and write tags, rename, convert or delete them together. You can sort by the date added. Deleted files go to the backups, and Undo puts them back.',
      i3: '<b>Safer Downloads</b>: DJ HQ asks before a download replaces a file you have. By itself it moves in only a file with the same artist, name and version as the track, and nearly the same length.',
      i4: '<b>Cues that wait for you</b>: Track analysis keeps the unsaved cues of every track and has <b>Save all</b>. If rekordbox is open, DJ HQ waits and saves them when you close it. If the cues changed in rekordbox too, you choose which ones stay.',
      i5: '<b>rekordbox stays untouched when you say so</b>: with the connection turned off in Settings, DJ HQ writes nothing to rekordbox’s database.',
      i6: '<b>Prepare for player</b>: before a conversion you see what will happen to your files, and you can stop it between files.',
      i7: '<b>Set builder</b>: transitions save by themselves, and Undo change takes them back one step at a time.',
      i8: '<b>Check one setting if you sync computers</b>: what happens to originals after conversion is now set on each computer, and it is back to keeping them.',
    },
    '4_1_0': {
      i1: '<b>Playlists from YouTube, TIDAL and Apple Music</b>: paste a playlist link and DJ HQ compares it with your collection and keeps checking it for changes. YouTube and Apple Music playlists have to be public; for TIDAL you sign in to your account. DJ HQ only reads them, and they stay on this computer. Apple Music shows no more than the first 300 tracks of a playlist.',
      i2: '<b>Set plan (beta)</b>: in Set builder, split a set into phases with a length and an energy range, and the hints show tracks that fit the phase.',
      i3: '<b>Better hints</b>: key and energy count the most, and you choose one of four rankings. Energy is measured from how the track sounds.',
      i4: '<b>Transitions with overlap and loops</b>: set how many bars the tracks play together and add loops at the way in and out.',
      i5: '<b>Saving a set</b>: as an M3U8 playlist or a text file, with transition points as memory cues in rekordbox.',
      i6: '<b>Beatport links</b>: when MusicBrainz is busy, DJ HQ goes back to searching by itself.',
    },
    '4_0_0': {
      i1: '<b>Works without SoundCloud</b>: DJ HQ now organises your music collection and your rekordbox library on its own. SoundCloud is an integration you turn on or off in Settings › Integrations; while it is off, DJ HQ doesn’t connect to it at all.',
      i2: '<b>Whole collection</b>: a switch at the top of the sidebar shows the whole collection or one playlist. Collection, Downloads, Track analysis, rekordbox, Set builder and Prepare work without any playlist.',
      i3: '<b>Set up DJ HQ</b>: on the first start a few steps find your rekordbox library, suggest music folders from it and ask whether you use SoundCloud. An existing setup opens as before.',
      i4: '<b>Set builder (beta)</b>: collect tracks in a Bank, lay them out in slots with alternatives and see what fits by key, BPM and energy. Listen together plays two tracks on two decks at the set tempo, and the set goes to a rekordbox playlist.',
      i5: '<b>rekordbox page</b>: your rekordbox folders, playlists, intelligent playlists and My Tag inside DJ HQ. Edit playlists side by side with drag and drop, with one Undo for each change.',
      i6: '<b>Suggested cues</b>: in Track analysis, Suggest cues (Alt+S) finds places for cues from the grid, the phrases and the loudness, following a cue template you set in Settings.',
      i7: '<b>rekordbox keeps up</b>: renamed, converted and restored files are updated in rekordbox after you review the changes. DJ HQ finds a database moved to another drive, and Restore the backup can bring back a deleted or damaged one.',
      i8: '<b>Links and Suggestions</b>: missing tracks are looked up on SoundCloud and Bandcamp, and on Beatport through MusicBrainz, and finds DJ HQ isn’t sure of wait on the new Suggestions page.',
    },
    '3_10_2': {
      i1: '<b>One playlist, once</b>: with sync on, the same SoundCloud playlist added on two computers, or twice on one, now becomes one playlist, including copies you already have. Update DJ HQ on all your computers.',
      i2: '<b>Adding it again</b>: a link that is already in DJ HQ now opens that playlist instead of adding a second one.',
      i3: '<b>Originals are not mixed up</b>: a new playlist no longer takes over the backed-up originals of a removed one.',
      i4: '<b>Private links</b>: with sync on, a computer that does not share them no longer removes the ones another computer shared.',
    },
    '3_10_1': {
      i1: '<b>“Is this a different computer?”</b> no longer shows up just because your computer got a new network name, for example from your router. DJ HQ now tells computers apart by their hardware, and asks only while sync is on.',
      i2: '<b>Both computers are named</b>: when DJ HQ does ask, it says which computer its data was last used on and which one this is.',
    },
    '3_10_0': {
      i1: '<b>Remove with a key</b>: on Discover, and on any page while the SoundCloud bar at the bottom is up, Shift+A removes the playing track from the playlist (from your Likes when the playlist follows them). You can change the key under Keyboard shortcuts in Settings. If Shift+A is already your key for something else, it stays that way and removing has no key until you choose one.',
      i2: '<b>Undo a removal</b>: for seven seconds after you remove a track, with the key or from the ⋯ menu, <b>Undo</b> puts it back, and so does Cmd+Z (Ctrl+Z on Windows and Linux). In a playlist it returns to the same place.',
    },
    '3_9_0': {
      i1: '<b>A calmer look</b>: one set of text sizes, no blur, and a clear focus ring on every control in every colour scheme.',
      i2: '<b>Menus and dialogs</b> fit in the window, keep their last command and their buttons in reach, and work with the keyboard. Long file names keep their extension in view.',
      i3: '<b>A status you can trust</b>: while DJ HQ starts the window says <b>Loading library…</b>, and the sidebar says when the playlist was last checked or why a refresh failed. In a narrow window what needs you shows in a line under the page title.',
      i4: '<b>Prepare for player</b> and <b>Track analysis</b> show your files first. The actions with files to take sit in a bar at the top with their number, the rest under <b>More actions</b>. In a narrow window the track list sits right under the player.',
      i5: '<b>Clearer texts</b>: a confirmation says what will happen before you decide, and a result says what happened. Deleting originals after conversion is now a distinct, permanent choice with its own confirmation.',
      i6: '<b>Safer saving</b>: cue edits are kept for each file, and saving by itself writes only the file you edited. Likes, sign-out and settings stay with their own account and setting, and DJ HQ no longer says you are signed out of SoundCloud when it simply could not check.',
    },
    '3_8_3': {
      i1: 'DJ HQ runs on a newer version of its built-in browser engine, with its latest security fixes. On a Mac it now needs macOS 13 or newer.',
      i2: '<b>Import configuration</b>: a folder picked with <b>Browse…</b> now stays in its field, so <b>Next</b> works.',
      i3: 'The update card in the narrow sidebar shows its whole title and the <b>Restart and update</b> button.',
    },
    '3_8_2': {
      i1: '<b>Free downloads</b> no longer get stuck in the downloads folder. A file named like a file of another track in your collection is now offered to move in, and when the name is taken it moves in as “name (2)”. The track is no longer left as Missing.',
      i2: 'Right after a free download the row shows a greyed out <b>Downloaded</b> button until DJ HQ has checked the downloads folder, so the same file isn’t downloaded twice.',
      i3: 'Downloads whose file names have accented letters are recognised reliably.',
    },
    '3_8_1': {
      i1: '<b>Free DL</b> finds the working link in SoundCloud’s “Free Download” panel on the track page, even when the buy link (the cart icon) is dead. A link straight to the file comes first, and a link marked as not working makes way for the next one.',
      i2: '<b>Tasks</b>: a failed download shows a red ✕, Retry no longer jumps the list back to the top, and long titles stay on one line, shortened with “…” (the full title on hover). The list redraws less, so it stays smooth with many tasks.',
      i3: '<b>Updates</b> now come from the app’s new home on GitHub (Banneh/dj-hq). Nothing changes for you.',
    },
    '3_8_0': {
      i1: '<b>Sync between computers</b>: Settings › App › Sync between computers keeps your setup in a folder on Google Drive, Dropbox, iCloud Drive or OneDrive: settings, playlists, marks, pinned files, cues and grids. Another computer joins with <b>Use my setup from a cloud folder</b>; its music may sit in other folders, DJ HQ finds the files by name. When both computers changed the same thing, DJ HQ asks which to keep and never overwrites without you.',
      i2: '<b>Music in a cloud drive</b>: a music folder can live on the same cloud drive. Renames and moves made on one computer carry their pins and cues to the others; while one computer writes tags or converts, the others wait for it. Files that are only in the cloud are counted and left alone until the folder is kept on this device.',
      i3: '<b>Keyboard shortcuts on every computer</b>: one set of keys works on Mac, Windows and Linux (⌘ on a Mac is Ctrl elsewhere), with a warning when a key belongs to the system on another one.',
      i4: '<b>Betas</b> now update to the release they lead to.',
    },
    '3_7_7': {
      i1: 'Small improvements and fixes.',
    },
    '3_7_6': {
      i1: '<b>How often to look for updates</b>: Settings › About DJ HQ lets you choose every hour, 6 hours, day or week, or only at start-up. DJ HQ always looks when it starts.',
    },
    '3_7_5': {
      i1: '<b>Automatic updates</b>: DJ HQ downloads a new version in the background and shows <b>Restart and update</b> in the sidebar; if you don’t click it, the update installs when you quit. From this version on there is nothing to download by hand.',
    },
    '3_7_4': {
      i1: '<b>Signed for macOS</b>: DJ HQ for Mac is now signed with an Apple Developer ID certificate and notarized by Apple, so it opens like any other app, without the “Open Anyway” step.',
    },
    '3_7_3': {
      i1: '<b>Phrases</b>: Track analysis › Grid & cues has a third part, Phrases. rekordbox’s phrase analysis (Intro, Up, Down, Chorus, Outro, Verse, Bridge) shows as a band under the overview and on the close-up. Drag a phrase’s start on the waveform (it snaps to bars, Shift to beats), right-click a phrase to change its kind, split or merge it, then Save to rekordbox: rekordbox closed, the old analysis file backed up, Undo brings it back.',
      i2: '<b>Beat check by keyboard</b>: with the beat check open, the hot cue keys (Option+1…8) go to boxes 1–8, with Shift to 9–12.',
      i3: '<b>Chords on the piano</b>: the dur / moll chord sounds all at once, for as long as you hold it.',
      i4: '<b>Space</b> plays and pauses anywhere on Track analysis; a click on a beat check box no longer changes the deck’s zoom.',
      i5: '<b>SoundCloud</b>: you stay signed in without opening Discover first; DJ HQ renews the session itself.',
      i6: '<b>Rename files</b> no longer counts names with accented letters (ä, ç, ę …) that are already right, and doesn’t show them as clashing with themselves. The AUTO chip of a memory loop fits its row.',
    },
    '3_7_2': {
      i1: '<b>Track analysis, the close-up</b>: bar numbers sit on one line at the top of the waveform, like on a player; at the bottom each beat of the bar has its chip, the 1 in red.',
      i2: '<b>Cues on the Key tab</b>: the switch is only in the View menu now, the piano bar is tidier.',
    },
    '3_7_1': {
      i1: '<b>File conversion rules</b>: Settings › File conversion rules sets one rule per format: WAV to AIFF, AIFF to WAV, FLAC and ALAC always or only when the player can’t read them, MP3 / AAC / OGG only then. Always-rules work when a file moves into the collection and with Apply now. Originals after conversion: keep them in the backups (Undo works), move them to the trash, or delete them.',
      i2: '<b>Backups</b>: when DJ HQ’s backups grow past 1 GB, it offers now and then to clean them up.',
      i3: '<b>Settings, regrouped</b>: Collection, Playlists, Files, Track analysis, Integrations and Application, each in one box; the index on the left follows the page and every card, the last ones too, scrolls to the top. The version card is now About DJ HQ.',
    },
    '3_7_0': {
      i1: '<b>Your own keyboard shortcuts</b>: Settings › Keyboard shortcuts changes every key, each hot cue and memory cue its own, the piano’s letters on a drawn piano; a key that is taken asks before it swaps. Shortcuts read like Option+M.',
      i2: '<b>Track analysis, one box per tab</b>: the loop, jump and quantize controls sit in the deck under the waveform and light up when on; Cues & loops and Grid share one box with a switch on top; ten memory cue slots (3 / 10) so nothing jumps; a smoother close-up waveform, a taller overview with cue letters side by side, and Cues on the piano bar hides them on the Key tab.',
      i3: '<b>rekordbox</b>: sync DJ HQ’s copy of rekordbox’s database every 1–30 minutes (newest changes included), Settings › Save cues into rekordbox by themselves, and when rekordbox has the same recording under another path, Take these cues copies them over. The deck shows the file’s whole path.',
      i4: '<b>Settings</b>: the index on the left lists every card of each group and lights the one you are reading.',
    },
    '3_6_0': {
      i1: '<b>Track analysis, redesigned</b>: the tabs sit beside the title, the list of tracks stays on both tabs with title, artist, key and BPM, and a deck at the top keeps playing in view while you scroll, with where you are on the grid (BAR 24.4) and every shortcut under its ?.',
      i2: '<b>Key</b>: three cards show the key in the tag, rekordbox’s and yours, with the button that writes it. The piano bar is slimmer, each key shows one note name, and the steps sit in tabs: on “Not sure?” every note you play is marked.',
      i3: '<b>Grid & cues</b>: hot cue pads with their names, memory cues as a list, labelled Loop / Jump / Quantize, a Grid card with the tempo and where it comes from, and a bar at the bottom that says in one sentence where the cues go.',
    },
    '3_5_0': {
      i1: '<b>Grid & cues</b>: a new tab in Track analysis. Hot cues A–H and up to 10 memory cues in two banks, loops, descriptions and colours, beat jump from 1 beat to 32 bars, quantize, and an auto loop that turns on when the track loads.',
      i2: '<b>Straight into rekordbox</b>: write the cues into rekordbox’s own database (rekordbox closed, backed up first); only what changed is touched and Undo puts it back exactly. A file that isn’t in rekordbox yet can be added to its collection from here.',
      i3: '<b>Beat grid</b>: see rekordbox’s grid with bar numbers, zoom in to a tenth of a second, a beat check strip, Detect grid, tap tempo, metronome, and Narrow / Widen to fix a drifting grid. DJ HQ says how far its own grid is from rekordbox’s; your ear decides.',
      i4: '<b>Player</b>: previous / next and a queue menu for files too (Alt+← / Alt+→, Alt+↑, the media keys), so you can go through the tracks without the list.',
    },
    '3_4_0': {
      i1: '<b>Track analysis</b>: a new page. A big player with a waveform (3 bands, RGB or blue), the key in the tag beside rekordbox’s, and a piano to check the key by ear, step by step, no music theory needed. Write the right key with one click; Undo puts the old one back.',
      i2: '<b>Duplicates by sound</b>: the Collection finds copies of one recording by their audio, not their names, so an MP3 and a WAV of one track under different names are found too. Delete the unused copies from the file’s menu.',
      i3: '<b>Collection</b>: subfolders in the file path, Show in folder, a Not on SoundCloud mark, and Find looks in the active playlist first.',
      i4: '<b>Undo</b>: actions that changed nothing leave no history line and no Undo.',
    },
    '3_3_6': {
      i1: '<b>Matching</b>: a file is also compared with the artist and title DJ HQ shows, your Check names edits included, so a track uploaded by a label no longer asks for a check.',
      i2: '<b>Check file</b>: a file named exactly like its track asks only when it is a minute longer or shorter, and a file you got through the track’s own Free DL never asks about its length.',
      i3: '<b>Copies</b>: an AIFF and a WAV of the same recording no longer ask which one is right. The track keeps the file it has, or takes the AIFF.',
    },
    '3_3_5': {
      i1: '<b>Fixes</b>: small fixes and improvements under the hood.',
    },
    '3_3_4': {
      i1: '<b>Check file</b>: two copies of one recording, like a WAV and an AIFF, no longer ask for a check. The track takes the better file. A real doubt now says why in one sentence.',
      i2: '<b>Check one by one</b>: go through every Check file track in a row, listen, and confirm it, reject it or pick another file. Enter, N and P do it from the keyboard.',
      i3: '<b>Undo</b> on a row now says what it undoes, like Undo rename.',
    },
    '3_3_3': {
      i1: '<b>Upgrade</b>: a track you have as an MP3 that a shop sells as a lossless file shows one Upgrade button. Its Free DL moved into the row’s ⋯ menu.',
      i2: '<b>Downloads</b>: Don’t show in a row’s menu hides a file from Not in the playlist. Hidden files wait in a folded Hidden list, where Show again brings them back.',
    },
    '3_3_2': {
      i1: '<b>Settings</b>: the Access key card now shows its icon.',
    },
    '3_3_1': {
      i1: '<b>Access key</b>: a key now unlocks on this computer. A key works on one computer at a time, and Remove from this computer frees it for another one.',
    },
    '3_3_0': {
      i1: '<b>Access key</b>: if you have one, paste it in the Access key card at the bottom of Settings.',
      i2: '<b>Free DL</b>: Drive and Dropbox files, links straight to an audio file and SoundCloud’s own download button download right here, also from Work through.',
      i3: '<b>Local server</b>: it now also checks the port, so only DJ HQ’s own window can send it changes.',
    },
    '3_2_2': {
      i1: '<b>Web pages</b>: the settings a web page carries are read as data, so a page can no longer run code inside the app.',
      i2: '<b>Local server</b>: it answers only this computer. A page open in a browser can no longer post to it, and a page using DNS rebinding can no longer read your data through it.',
    },
    '3_2_1': {
      i1: '<b>History and Undo</b>: every track and file keeps its last 10 changes (match, status, name, move, tags, cover art, convert). History… in a row’s menu lists them, and the newest one can be undone, also right on the row. A move out of the downloads folder can be undone too.',
      i2: '<b>Matching</b>: <b>Not this file</b> keeps a file from a track for good, and an uncertain auto-match asks for a look with <b>Check file</b>. On the collection page a file can be taken off a wrong playlist track with Unmatch.',
      i3: '<b>Rename file</b>: Prepare has a File names card (Artist - Title, Title - Artist, Key - Artist - Title) and a row’s menu has Rename file. With the rekordbox connection on, rekordbox follows the new name, so cues, beat grid and playlists stay.',
      i4: '<b>Free DL</b>: a downloaded file goes to its own track whatever its name, a Drive or Dropbox link is fetched as the file, and a Free DL that doesn’t work can be marked so, after which Bandcamp is searched to buy it.',
      i5: '<b>Downloads</b>: Stop ends every running download at once, and no download waits forever.',
    },
    '3_2_0': {
      i1: '<b>Discover</b>: a track that is already in the playlist says “In playlist ✓” where Add stood, and Remove moved into the ⋯ menu beside it, so a second click never takes a track out. The keys show while a track plays: A sits on Add, and <kbd>?</kbd> at the end of the bar lists them all.',
      i2: '<b>Playlist and collection</b>: the SoundCloud link you connect is a playlist everywhere, and your music folders with their files are the collection. In Settings the folder your browser saves to is the <b>Watched downloads folder</b>, and <b>New tracks go to</b> shows the real folder a move lands in.',
      i3: '<b>Lists</b>: the artist keeps its full width before the file name, the folder gives way first and the file’s extension always stays. Get it is as wide as its buttons, Missing and Have no longer repeat the page in a Status column, and a file that waits in Downloads moves in right from its row.',
      i4: '<b>One match label</b> on Downloads and in Work through: Exact match, or Close match with what differs. A file as long as the track counts as exact, as it does for auto-move. Once the file lands in Work through, <kbd>Enter</kbd> moves it into the collection.',
      i5: '<b>Prepare for player</b> puts the work first, and its file list starts with the track. <b>Tasks</b> opens a bulk action into its tracks, and a download that brought no file can be opened in the browser or tried again. Settings has an index of its sections, and on a Mac the window moves by the strip across its top.',
    },
    '3_1_0': {
      i1: 'A Bandcamp link is always <b>Buy</b>, name your price releases included, and a pre-save link is no longer shown as Free DL or Buy.',
      i2: 'The Collection page is tidier: shorter rows and the filters in two groups. Convert shows only in Prepare.',
    },
    '3_0_0': {
      i1: '<b>One collection, many playlists</b>: DJ HQ now watches a set of folders of your choice and every playlist matches its tracks against all of them. Folders no longer belong to a playlist, so several playlists can share one music folder tree, and files can lie wherever you keep them. Your folders and matches moved over by themselves, with a backup made first.',
      i2: '<b>Collection page</b>: every file of your folders in one place, with the playlists that use it, and filters for files in no playlist, files that need tags and files to convert. Fresh downloads show on their track as "in the downloads folder" before you move them, and moving lets you pick the destination folder.',
      i3: '<b>rekordbox connection</b>: files you move into the collection can be added to your rekordbox collection by themselves. Switched on in Settings > Integrations; writes happen only while rekordbox is closed, with a backup of its database first.',
      i4: '<b>A new look</b>: three color palettes (Cue, Waveform, Afterhours) and a new logo. Pick yours in Settings > Appearance.',
      i5: 'The sidebar follows the way a track travels: <b>Dig, Get, Crate, Ready</b>.',
    },
    '2_3_1': {
      i1: 'The XDJ-700, XDJ-1000 and CDJ-2000NXS are held to 16-bit WAV and AIFF again: the XDJ-700 refuses 24-bit files in practice, although the manual lists them. Convert turns 24-bit files into 16-bit ones for these players.',
    },
    '2_3_0': {
      i1: '<b>What’s new</b>: after an update DJ HQ shows what changed in each version. The whole list is in the ⋯ menu and in Settings.',
      i2: '<b>FLAC and ALAC</b>: Convert makes them fit your player. A player that reads the format keeps it, at the depth and rate it takes. One that can’t read it at all gets an AIFF file with the same names, key and cover, and so does OGG. The preview plays ALAC files too.',
      i3: '<b>WAV header</b>: Pioneer players often refuse 24-bit WAV files whose header is WAVE_FORMAT_EXTENSIBLE, Bandcamp downloads among them. Such files get a tag, Convert writes the plain header without touching the audio, and every WAV DJ HQ writes gets the plain header.',
      i4: '<b>Players as Pioneer’s manuals list them</b>: the XDJ-XZ / XDJ-RX3, XDJ-1000MK2 and OPUS-QUAD have their own entries. If you play on an XDJ-XZ, pick it again on Prepare for player.',
      i5: 'A ring next to <b>Tasks</b> shows how far running tasks are and turns into a green check when they finish.',
    },
    '2_2_1': {
      i1: '<b>Write tags</b> explains both choices when a file has a different artist or title in its tags. Only tags change, files are never renamed.',
    },
    '2_2_0': {
      i1: '<b>Bandcamp search</b>: DJ HQ looks for missing tracks without a shop link on Bandcamp in the background. Settings > Bandcamp switches it off.',
      i2: '<b>Downloads without the browser</b>: a blue Free DL button gets Drive and Dropbox files, links straight to an audio file and SoundCloud’s own downloads right in the app.',
    },
    '2_1_1': {
      i1: 'Tracks start from the lists again on SoundCloud’s new track page.',
      i2: '<kbd>N</kbd> and <kbd>P</kbd> play the next and the previous track of the list on screen, and the playing row is marked.',
    },
    '2_1_0': {
      i1: '<b>AIFF instead of WAV</b>: convert your WAV files, or every new one, to AIFF with the same audio. rekordbox shows artwork in AIFF files, and an updated rekordbox export keeps your cue points.',
      i2: '<b>Add cover art</b> puts the SoundCloud artwork into files that have no picture.',
      i3: '<b>Main folder</b>: choose another main folder for a library, or swap it with one of its extra folders. Your matches stay.',
      i4: '<b>CDJ-3000X</b> is a player of its own and takes 32-bit files.',
      i5: '<b>Fix cues</b> moves cue points that Mixed In Key wrote one beat late in a rekordbox XML.',
      i6: 'The preview plays AIFF files.',
    },
    '2_0_1': {
      i1: '<b>Write tags</b> keeps the spelling a file already has and asks before it replaces a different name.',
      i2: '<b>Write tags in every file</b> repairs tags that another app damaged or removed.',
      i3: 'WAV files get their tags in the part rekordbox reads, also after another app dropped it.',
    },
    '2_0_0': {
      i1: '<b>English and Polish</b>: DJ HQ follows your system language, and Settings > Language changes it.',
      i2: '<b>Private playlists</b> work through their share link, and <b>Change link</b> points a library at another playlist.',
      i3: '<b>Export and import configuration</b> moves your setup to another computer or keeps it as a backup.',
      i4: '<b>Check names</b> goes through names where artist and title may be the wrong way round.',
      i5: 'Writing tags keeps the key and energy from Mixed In Key, comments and cover art. The key goes into the rekordbox export.',
      i6: 'One player bar for SoundCloud and your files, with a seek line.',
      i7: 'Your data is now kept in a database, so a crash or power cut does not lose what was already saved.',
    },
    '1_7_0': {
      i1: 'Click a cover to play the track on SoundCloud without leaving the list.',
      i2: 'Downloads that match no track can be moved in, or found on SoundCloud and added to the playlist.',
      i3: 'Lists no longer jump to the top when the playlist is checked.',
    },
    '1_6_0': {
      i1: 'Keys for the Discover player: Space, the arrows, <kbd>N</kbd>, <kbd>P</kbd>, <kbd>A</kbd> and <kbd>L</kbd>.',
      i2: 'Coming back from Discover lands where you left the list.',
    },
    '1_5_0': {
      i1: '<b>Discover</b>: SoundCloud inside the app, with one click to add or like a track.',
      i2: '<b>Your Likes</b> checks the tracks you liked on SoundCloud against your libraries.',
      i3: 'The <b>Guide</b> behind the ? button explains every page.',
    },
    '1_4_0': {
      i1: '<b>Settings</b> page, with the option to move exact matches into the library automatically.',
      i2: '<b>Work through</b> takes the missing tracks one at a time.',
      i3: 'Bandcamp zips in Downloads are read and unpacked, and a library can follow your SoundCloud Likes.',
      i4: 'Play buttons preview your files in the app.',
    },
    '1_3_0': {
      i1: 'The theme and a skipped tour are remembered between starts.',
      i2: 'Write tags is also on the playlist pages, next to the number of files that need it.',
    },
  },
});
