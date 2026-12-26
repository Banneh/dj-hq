/* DJ HQ strings: guide, English (the source). Owner: job E. */
I18N.add('en', 'guide', {
  kicker: 'Guide',
  ariaLabel: 'Guide: {title}',
  close: 'Close (Esc)',
  tourHint: 'A one-minute tour of the whole app, on sample data',
  manual: 'Full manual',
  manualHint: 'The full manual, on GitHub',
  manualUrl: 'https://github.com/Banneh/dj-hq#readme',

  all: {
    title: 'All tracks',
    lead: 'The whole playlist in playlist order, whatever the state of each track. Missing and Have split this same list in two.',
    s1: {
      h: 'What a row shows',
      i1: { name: 'Artwork', text: 'Click it to open the track on SoundCloud.' },
      i2: { name: 'Title and artist', text: 'Read from the SoundCloud title: artist before the dash, title after it, with “Premiere:”, catalogue numbers in front and “Free DL” left out. When the uploader’s name is on the right of the dash, the two are swapped. “via …” means the uploader isn’t the artist. <b>Edited</b> means you changed them by hand; the tags use your values.' },
      i3: { name: 'Check name', text: 'Nothing confirms which side of the dash is the artist, or the title was split at a “|” or a loose dash. It also shows when the file already carries a different name. Click the tag to go through these names one by one.' },
      i4: { name: 'File line', text: 'The file in your folder that was matched to the track, with a small tag when it still needs tags, must be converted for your player, is an MP3, or could be upgraded to lossless. The play button previews it; clicking the name matches a different file.' },
      i5: { name: 'Status pill', text: 'Have, Missing or N/A. Click it to set the status by hand or to go back to automatic.' },
      i6: { name: 'Get it', text: '<b>Buy</b> opens the shop, <b>Free DL</b> the download gate. Buy comes first, because shops sell lossless files. Hover a button to see where it goes.' },
      i7: { name: 'The ⋯ menu', text: 'Match a local file by hand, edit artist and title or swap the two, open the track on SoundCloud or copy its links.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'Press <kbd>{k_app_search}</kbd> to search by artist, title or file name. The search filters whichever list you are on.',
      t2: 'A yellow notice above the list means files still need tags; <b>Write tags</b> fixes them from right there.',
      t3: 'The counts in the sidebar are live: Have plus Missing is always All tracks.',
    },
  },

  missing: {
    title: 'Missing',
    lead: 'Every playlist track that isn’t in your collection yet, with the links to get it. You will spend most of your time on this list.',
    s1: {
      h: 'Getting a track',
      i1: { name: 'Free DL', text: 'A free download: a Hypeddit-style gate, a Drive or Dropbox share, or SoundCloud’s own download button. Often an MP3. A blue button downloads right here, without the browser: Drive and Dropbox files, and SoundCloud’s button when you are signed in on Discover.' },
      i2: { name: 'Buy', text: 'A shop: Bandcamp, Beatport, Juno, Traxsource and friends. Listed first when a track has both, because shops sell lossless files. When the uploader gave no link, DJ HQ looks on SoundCloud and Bandcamp by itself. If it found the wrong track, remove the link in the ⋯ menu. Hover a button to see where it goes.' },
      i3: { name: 'Work through', text: 'One track at a time: artwork, the links, and a watch on your Downloads folder. Open the link, grab the file, and when it lands DJ HQ offers <b>Move into collection</b> and steps on. A new file with another name is offered too: take it with <b>Use this file</b>. Enter opens the link, the arrow keys step, N parks the track as not available, Esc closes.' },
      i4: { name: 'Copy links', text: 'Puts every track on screen on your clipboard, one per line: artist and title, a tab, then the link. Handy for a shopping session in the browser.' },
    },
    s2: {
      h: 'Sorting the list',
      i1: { name: 'The Show menu', text: '<b>Free download</b>, <b>Shop link</b> and <b>No link</b> narrow the list. No link are the tracks you’ll have to find elsewhere. <b>Check name</b> shows the tracks whose artist and title may be the wrong way round.' },
      i2: { name: 'Not available now', text: 'In the status pill, <b>Not available now</b> parks a track in the quiet section at the bottom. It comes back on its own as soon as a link appears for it.' },
      i3: { name: 'Status by hand', text: '<b>Have</b> or <b>Missing</b> set from the pill overrides what the file match says; <b>Back to automatic</b> undoes it. Useful when you have a track under a different name, or want to ignore one.' },
    },
    s3: {
      h: 'Good to know',
      t1: 'Downloaded files show up on the <b>Downloads</b> page; move them into the collection from there. Nothing is renamed.',
      t2: 'Already have the track under another name? Use <b>Match to a local file…</b> in the ⋯ menu instead of downloading it again.',
      t3: 'A track with no link is still worth a click on the artwork: SoundCloud sometimes lists a shop in the description.',
    },
  },

  have: {
    title: 'Have',
    lead: 'Playlist tracks matched to a file in your collection. Each row shows the file and what it still needs before it’s ready for the booth.',
    s1: {
      h: 'The tags on a file',
      i1: { name: 'Needs tags', text: 'Artist and title in the file are missing or differ from the name shown, for example after you swapped or edited it. A WAV also needs them in the part of the file rekordbox reads, not only in its ID3 tag. <b>Write tags</b> fixes all of them at once.' },
      i2: { name: 'Convert · 24-bit, 88.2 kHz …', text: 'The player picked on Prepare for player can’t play the file as it is. <b>Convert</b> there turns it into one it can, in place.' },
      i3: { name: 'MP3', text: 'A lossy file. Fine for listening, not what you want on a USB stick if a lossless version exists.' },
      i4: { name: 'Lossless available', text: 'You have the MP3 and the shop link sells a lossless version. Buy it, and the download offers <b>Swap for lossless</b>, which keeps the old MP3 in the backups.' },
      i5: { name: 'Matched by hand · 97% match', text: 'How the file was matched. A percentage is how closely the file name and length fit the playlist entry; anything below 100 % is worth a look.' },
    },
    s2: {
      h: 'Fixing a match',
      i1: { name: 'Click the file name', text: 'Opens the match dialog: likely files first, files already taken by another track marked. <b>No file</b> says the track isn’t in your folder at all; <b>Auto-match</b> lets DJ HQ decide again.' },
      i2: { name: 'Preview', text: 'The play button in front of a file plays it in the app, both in the list and in the match dialog, so a shaky match can be checked by ear.' },
    },
    s3: {
      h: 'The Show menu',
      t1: '<b>Lossless available</b>, <b>Needs tags</b> and <b>Needs convert</b> show only those tracks. You can choose several at once.',
      t2: '<b>Check name</b> shows the tracks whose artist and title may be the wrong way round. Fix them before <b>Write tags</b>, so the right names go into the files.',
      t3: 'A file that needs the same work but isn’t in the playlist shows on the Collection page, where <b>Tags and names</b> in the <b>Show</b> menu lists every file that needs tags or a better name.',
    },
  },

  new: {
    title: 'New',
    lead: 'What changed since you last pressed Mark all as seen. Treat it as the to-do list for tagging, converting and importing into rekordbox.',
    s1: {
      h: 'The two kinds of new',
      i1: { name: 'New', text: 'The track was added to the playlist since the last mark. Hover the badge for the date.' },
      i2: { name: 'New file', text: 'A file for the track arrived in your folder since the last mark: downloaded, moved in from Downloads, or copied there by hand.' },
      i3: { name: 'Mark all as seen', text: 'Clears the list. Only the New marks change, nothing in your folder or the playlist.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'The badge next to New in the sidebar counts both kinds.',
      t2: 'When a refresh finds added or removed tracks, a short notice says how many.',
      t3: 'A file that arrives for a track also leaves Missing and appears in Have at the same time.',
    },
  },

  inbox: {
    title: 'Downloads',
    lead: 'DJ HQ keeps an eye on your Downloads folder. Audio files there are compared with the playlist the same way your collection is, and the ones that match a track show up here. With no playlist, every new download is listed, ready to move into your collection.',
    s1: {
      h: 'Moving files in',
      i1: { name: 'A row', text: 'Which track the file belongs to, whether the length matches the playlist entry, and whether it’s an MP3.' },
      i2: { name: 'Move to the collection', text: 'Moves the file as it is into the collection, to the folder for new tracks, without renaming, and links it to the track. It leaves Missing and appears in Have.' },
      i3: { name: 'Swap for lossless', text: 'A lossless download for a track you only had as an MP3. The old MP3 goes to the backup folder, not the bin.' },
      i4: { name: 'Zips', text: 'Bandcamp purchases arrive as zips. DJ HQ looks inside, lists the tracks that belong to the playlist (tagged “from Album.zip”) and unpacks only those. The zip stays where it is.' },
      i5: { name: 'Move exact', text: 'The exact matches at once. The question names the folder, lists every close match with what differs and every file of yours that would be replaced; you can move the close ones too.' },
    },
    s2: {
      h: 'Not in the playlist',
      i1: { name: 'Find on SoundCloud', text: 'For a download that matches no track: search for it, pick the right candidate, and the file moves in matched to that track. Tick the box and the track goes into the playlist on SoundCloud in the same step.' },
      i2: { name: 'Move', text: 'Moves such a file into your collection as it is. It shows up on the Collection page, where you can find and add it later.' },
    },
    s3: {
      h: 'Good to know',
      t1: 'Unfinished downloads are ignored. Let them finish, then click <b>Rescan</b>.',
      t2: 'Files that are already in your collection by name are counted at the top but not listed.',
      t3: 'With <b>Move exact matches into the collection automatically</b> on (Settings), a download whose name and length match a track exactly moves in on its own within a minute. Fuzzy matches and upgrades always wait for your click.',
      t4: 'Downloads land somewhere else? Change the watched folder in Settings.',
    },
  },

  extras: {
    title: 'Collection',
    lead: 'Every file in your collection, with the playlists it is in. Under <b>Show</b>, <b>In no playlist</b> leaves the files that aren’t in any playlist yet. Find them on SoundCloud and add them to the active playlist, so that your playlists list all your tracks.',
    s1: {
      h: 'Finding them on SoundCloud',
      i1: { name: 'Find all', text: 'Searches SoundCloud for every file in no playlist that the list shows. Sure matches are accepted on the spot; the rest are left for you. You can stop the search.' },
      i2: { name: 'Find on SoundCloud', text: 'Candidates with their length and how well they match. One that’s already in the active playlist is marked, and picking it links the file to that track. Nothing fits? Shorten the search text: drop the remix part.' },
      i3: { name: 'Add to playlist', text: 'Once a track is found, this adds it to the active playlist on SoundCloud with one click when you are signed in on Discover. Otherwise it opens the track there, so you can add it by hand. The file is then matched to its track, and its row shows the playlist’s name.' },
      i4: { name: 'Edit artist / title', text: 'When a file is in no playlist, DJ HQ reads them from the file name, which isn’t always right. Fix them from the ⋯ menu first, or swap the two for a file named “Title - Artist”; the search uses your values.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'A file can need tags or a conversion, and its row says so. <b>Write tags</b> and <b>Rename files</b> on Prepare for player cover files in no playlist too, and so does <b>Convert files</b> for files in a folder with the playlist’s files; the playlist’s genre goes only into those files too. A file whose artist DJ HQ doesn’t know waits until you name it.',
      t2: '<b>Forget this match</b> in the ⋯ menu drops a wrong pick so you can search again.',
      t3: 'Clicking a cover previews its file, handy when the file name tells you nothing.',
    },
  },

  prepare: {
    title: 'Prepare for player',
    lead: 'Follow the steps from top to bottom. Each shows how many files it has left, and the highlighted button is the next one. Write tags, Rename files and Convert files also cover files in no playlist that lie with the playlist’s files. The line under the title names your player, and <b>Change</b> picks another. In the whole collection, the steps work only on the files or the folder you pick.',
    s1: {
      h: 'The steps',
      i1: { name: 'Target player', text: 'What each player reads, from Pioneer’s manuals. Every one plays MP3, AAC, WAV and AIFF. The XDJ-700, XDJ-1000 and CDJ-2000NXS take only 16-bit WAV and AIFF at up to 48 kHz and read no FLAC or ALAC; the others take 24 bits. The XDJ-XZ and XDJ-RX3 add FLAC, the XDJ-1000MK2 FLAC and ALAC, all at up to 48 kHz. The CDJ-2000NXS2, CDJ-3000 and OPUS-QUAD play all of them at up to 96 kHz, and the CDJ-3000X also takes 32-bit files. Not sure? Keep the strictest: what it accepts plays everywhere.' },
      i2: { name: 'Check names', text: 'Goes through artist and title one at a time: the SoundCloud title, the uploader, what DJ HQ made of them and why it isn’t sure. <b>Keep</b> (Enter), <b>Swap</b> (S) or <b>Edit</b> (E); the arrow keys skip and go back. <b>Names to check</b> are the doubtful ones; <b>All names</b> walks through the whole playlist. When the file already has a different name, it is shown under <b>In the file now</b>, and <b>Use the file’s</b> (F) takes it. Your choices are kept, and Write tags uses them.' },
      i3: { name: 'Write tags', text: 'Writes artist and title into every file where they are missing or differ from the names here, the way rekordbox reads them (it is strict about WAVs). The genre becomes the playlist name; files in no playlist get it only when they lie in a folder with the playlist’s files. Titles you edited, swapped or kept in Check names are used; where the file only spells the same name differently, its spelling stays. Files with a different artist or title in their tags are listed first, and you choose: <b>Keep the files’ tags</b> leaves them and DJ HQ takes them over, <b>Write DJ HQ’s tags</b> replaces them. The files on disk are never renamed. The key and the other tags stay in the file.' },
      i4: { name: 'Write tags in every file', text: 'In <b>More actions</b>: writes the names again into every file of the playlist, also the ones that already count as tagged. It is the repair for when another app damaged or removed tags without DJ HQ noticing. The same rules apply as for Write tags, the audio is not touched, and the button counts the files as it goes. Names already in a file stay there, and a file whose other marks a rewrite would lose is left as it is. Afterwards select the tracks in rekordbox, right-click them and choose <b>Reload Tag</b>.' },
      i5: { name: 'Add cover art', text: 'In <b>More actions</b>: puts the artwork of each track on SoundCloud into its file, as the front cover, where the file has no picture yet. It is fetched at 500 x 500 pixels (smaller only when SoundCloud has no such size), the most rekordbox and the players need. A picture already in a file is never replaced, and the audio and the other tags are not touched. Only tagged WAV, MP3 and AIFF files with an ID3v2.3 or v2.4 tag get one; the confirmation lists the others and why. rekordbox may not show pictures in WAV files (and then the players don’t either); it does in MP3 and AIFF. Afterwards select the tracks in rekordbox, right-click them and choose <b>Reload Tag</b>. That also replaces names you changed in rekordbox with the names in the files.' },
      i6: { name: 'Convert files', text: 'Turns files your player can’t play into ones it can, in place: same file name, same length, so rekordbox keeps your hot cues and beat grids. A WAV with a header Pioneer players refuse (WAVE_FORMAT_EXTENSIBLE) only gets the plain header. A format the player can’t read at all (FLAC, ALAC or OGG on some players) becomes an AIFF or WAV file, as your conversion rules say. The original is always kept as a backup, whatever Settings says about originals. With the rekordbox connection on, your rekordbox collection follows the new files; without it, update your rekordbox export in the conversion settings after a new file format. The report stays on the page until you close it.' },
      i7: { name: 'Restore originals', text: 'Lists the kept originals by playlist and by conversion. <b>Undo</b> puts back one file or a whole conversion, and the converted file goes to the backups. <b>Clean up backups</b> in Settings frees the space once you’re sure you won’t need them.' },
      i8: { name: 'Export XML…', text: 'Writes a rekordbox playlist with every matched file. In rekordbox: <i>Preferences > Advanced > Database > rekordbox xml</i>, browse to the file once. The playlist then appears under <i>rekordbox xml</i> in the tree; right-click it and choose <b>Import Playlist</b>. Tracks already in your rekordbox collection keep their cues and grids. The file path stays the same, so export again whenever the playlist changes.' },
      i9: { name: 'Files needing attention', text: 'Every file that still needs something: a name to check, tags, a file name change or a conversion. The list holds the files of this playlist and the files in no playlist, and a file in no playlist that won’t play has its own <b>Convert</b> button. Each file has a play button, and each row shows the track, the file and what it needs.' },
      i10: { name: 'Convert rules', text: 'What a format the player can’t read at all becomes is set in Settings › File conversion rules: an AIFF or WAV copy, or left alone.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'Converting works one file at a time and can take a while for big WAVs. The window stays usable.',
      t2: 'Files in no playlist get tags from <b>Write tags</b> and a new name from <b>Rename files</b>. <b>Convert files</b> converts those in a folder with the playlist’s files too, keeping their originals in a folder of their own, and they join the rekordbox playlist only once they are matched to a track.',
      t3: 'Converting backs up the originals first, and <b>Restore originals</b> (in <b>More actions</b>, whether anything is left to convert or not) brings them back. <b>Fix cues…</b> is in <b>More actions</b> too.',
    },
  },

  settings: {
    title: 'Settings',
    lead: 'How DJ HQ works on this computer. Every change saves as you make it.',
    s1: {
      h: 'The cards',
      i1: { name: 'Collection folders · Playlist', text: '<b>Collection folders</b> lists the folders DJ HQ watches; every playlist is matched against all of them. <b>Add folder</b> adds one. Next to each folder, <b>Include subfolders</b> also scans the folders inside it, and the <b>×</b> stops watching it; its files stay. <b>New tracks go to</b> shows the folder downloads are moved into when a playlist has no folder of its own. The <b>Playlist</b> card holds the settings of the active playlist: <b>Change link…</b> points it at another SoundCloud link, such as the share link of a playlist you made private; matches and edits stay. <b>Change…</b> gives it a folder of its own for new tracks. <b>Remove this playlist…</b> forgets it in DJ HQ only; the files stay.' },
      i2: { name: 'Downloads', text: 'Which folder is watched for fresh downloads, and whether exact matches are moved into the collection automatically.' },
      i3: { name: 'Checking the playlist', text: 'How often SoundCloud is checked for changes while the window is open. <b>Refresh</b> in the top right checks right away and rescans the folders too.' },
      i4: { name: 'Appearance', text: 'Light, dark, or whatever your computer is using.' },
      i5: { name: 'Language', text: 'English or Polish. <b>Automatic</b> follows your computer’s language: Polish on a Polish system, English on any other. The app switches at once, without a restart.' },
      i6: { name: 'Backups', text: 'The untouched originals of converted files and the MP3s that lossless downloads replaced. <b>Clean up</b> deletes them; after that Restore originals can’t bring those files back.' },
      i7: { name: 'Back up your setup', text: '<b>Export configuration…</b> saves your playlists, matches, edits, marks and settings in one file; <b>Import configuration…</b> loads it on another computer, the Windows PC, or here again. On import you show DJ HQ where the collection folders are on this computer, and it counts the files it finds before anything changes. The music, the backed-up originals and the SoundCloud sign-in are not in the file. A private playlist link can be left out of the file; paste it again with <b>Change link…</b>.' },
      i8: { name: 'About', text: 'The version, a manual update check, the tour, and where DJ HQ keeps its data. <b>Export raw data (JSON)</b> saves the data DJ HQ has stored (all but the appearance settings) in one file, for support or to go back to an older DJ HQ; it contains your private playlist links.' },
      i9: { name: 'File conversion rules', text: 'One rule per format: WAV to AIFF (rekordbox shows covers of AIFF files), AIFF to WAV, FLAC and ALAC always or only when the player can’t read them, MP3 / AAC / OGG only then. <b>Apply now…</b> converts the playlist’s files by the rules; <b>Originals after conversion by these rules</b> keeps them in the backups (Undo works), moves them to the trash or deletes them.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'Another playlist? <b>Add another playlist…</b> links it to the same collection; switch playlists from the name at the top of the sidebar.',
      t2: 'The data folder holds the matches, edits and the backups. Deleting the app doesn’t touch it. Keep it on this computer’s own disk, not in a cloud folder.',
      t3: 'An import replaces the playlists and the collection folders on this computer. The data from before is saved first, in the <i>backups</i> folder inside the data folder.',
      t4: 'Imported before the music was copied? The playlist waits for its files and keeps every match until you press <b>The copy is complete</b>.',
      t5: 'Converted a file yourself, or changed its extension? DJ HQ keeps its match as long as one file with that name is in the folder.',
    },
  },

  keys: {
    title: 'Track analysis',
    lead: 'Find a track’s key by ear, compare it with the tag and with rekordbox, and set its cues.',
    s1: {
      h: 'What you can do here',
      i1: { name: 'Key', text: 'Play notes on the piano until they fit the track, then write the key into the file. WAV, AIFF and MP3 work, and every write has an Undo.' },
      i2: { name: 'Listening', text: 'The track plays while you use the piano. Click or drag the waveform to move in it.' },
      i3: { name: 'Hot cues and memory cues', text: 'Set them on the beat grid and save them to rekordbox while it is closed.' },
      i4: { name: 'Suggested cues', text: 'DJ HQ can suggest cues from the track’s structure. You decide which ones stay.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'The filter above the list finds tracks with no key, or with a key that differs from rekordbox.',
      t2: 'Change how keys are written in Settings.',
      t3: 'You can change the keys of the piano and the cues in Settings, under Keyboard shortcuts.',
    },
  },

  rblib: {
    title: 'rekordbox',
    lead: 'Your rekordbox playlists, folders and tags, and the place to change the playlists.',
    s1: {
      h: 'What you can do here',
      i1: { name: 'Two lists side by side', text: 'Pick a playlist in the tree, and choose on the left where the tracks come from. One list shows a single playlist.' },
      i2: { name: 'Show', text: 'Narrow the source to tracks that are not in this playlist, are in no playlist or have no cues. You can choose several at once.' },
      i3: { name: 'Adding and order', text: 'Drag tracks between the lists, or select them and use the buttons.' },
      i4: { name: 'Undo', text: 'Every change to a playlist can be undone.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'You can look around while rekordbox is open. Close it to change anything.',
      t2: 'Changes need the rekordbox connection to be on in Settings.',
      t3: 'Intelligent playlists show their rules. You change them in rekordbox.',
    },
  },

  setbuilder: {
    title: 'Set builder',
    lead: 'Collect tracks, put them in order and hear how two of them go together.',
    s1: {
      h: 'What you can do here',
      i1: { name: 'Bank', text: 'The tracks you may use in the set, from your collection or a playlist.' },
      i2: { name: 'The set', text: 'Every place has a main track and can hold alternatives.' },
      i3: { name: 'Hints', text: 'Tracks that suit the chosen place, with a score from 0 to 100.' },
      i4: { name: 'Listen together', text: 'Play two neighbouring tracks as a transition. What you set there is saved by itself.' },
      i5: { name: 'Export', text: 'Send the set to rekordbox, or save it as an M3U8 or TXT file.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'Set builder is in beta, so parts of it may still change.',
      t2: 'Building a set does not move or change your music files.',
      t3: '<kbd>{k_sb_slotPrev}</kbd> and <kbd>{k_sb_slotNext}</kbd> choose a slot, <kbd>{k_sb_slotUp}</kbd> and <kbd>{k_sb_slotDown}</kbd> move it, <kbd>{k_sb_slotRemove}</kbd> removes it.',
      t4: '<kbd>{k_sb_hintPrev}</kbd> and <kbd>{k_sb_hintNext}</kbd> play the hints one by one. <kbd>{k_sb_hintMain}</kbd> puts the one you hear into the slot, <kbd>{k_sb_hintAlt}</kbd> adds it as an alternative.',
      t5: '<kbd>{k_sb_listen}</kbd> plays both decks together, <kbd>{k_sb_preview}</kbd> plays the transition. You can change every shortcut in Settings.',
    },
  },

  proposals: {
    title: 'Suggestions',
    lead: 'Pages that look like tracks you are missing, but DJ HQ is not sure.',
    s1: {
      h: 'What you can do here',
      i1: { name: 'Listen first', text: 'Open the page and compare it with the track above it.' },
      i2: { name: 'Use this link', text: 'The link is added to the track on Missing.' },
      i3: { name: 'Not this track', text: 'The suggestion goes away and does not come back for this track.' },
    },
    s2: {
      h: 'Good to know',
      t1: 'The page shows in the sidebar with a number only while there is something to decide.',
      t2: 'Nothing is downloaded from here.',
    },
  },
});
