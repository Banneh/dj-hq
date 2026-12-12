/* DJ HQ strings: settings, English (the source). Owner: job D. */
I18N.add('en', 'settings', {
  // the Language card (core; keep it)
  lang: {
    text: 'The language DJ HQ is shown in. Automatic follows your computer: Polish when it is set to Polish, English otherwise.',
    autoNow: 'Now: {lang}',
    name: {
      en: 'English',
      pl: 'Polish',
    },
  },
  // a setting's own line while it is saved (stSave): next to the card it belongs to. A card with more
  // than one line names the setting ({name}: the label the card shows for it). When something newer was
  // typed into the field while it saved, the line names the value that was saved ({value})
  status: {
    saving: 'Saving…',
    saved: 'Saved',
    savedValue: 'Saved: {value}',
    failed: 'Could not save this setting. Try again.',
    savingNamed: 'Saving “{name}”…',
    savedNamed: 'Saved “{name}”',
    savedValueNamed: 'Saved “{name}”: {value}',
    failedNamed: 'Could not save “{name}”. Try again.',
  },

  title: 'Settings',
  sub: 'How DJ HQ works on this computer.',

  // the library card
  lib: {
    title: 'Playlist: {name}',
    fallbackName: 'Untitled',
    textOne: 'This playlist’s own settings. The playlist matches its tracks against the whole collection.',
    textMany: 'This playlist’s own settings. The playlist matches its tracks against the whole collection.',
    textOneLikes: 'This playlist follows your SoundCloud Likes and matches them against the whole collection.',
    textManyLikes: 'This playlist follows your SoundCloud Likes and matches them against the whole collection.',
    mainTag: 'main',
    mainHint: 'New downloads are moved into this folder',
    removeFolderHint: 'Stop scanning this folder (the files stay where they are)',
    addFolderPh: 'Add another folder to the collection…',
    addFolder: 'Add folder',
    subfoldersHint: 'Also look inside the folders within each collection folder. When this is off, only files directly in a collection folder count. Files in subfolders show up as <i>subfolder/file</i>.',
    changeLinkHint: 'Point this playlist at another SoundCloud link, e.g. its share link once it is private',
    changeMain: 'Change…',
    changeMainHint: 'Pick another folder for this playlist’s new tracks. No files are moved.',
    makeMain: 'Make main folder',
    makeMainHint: 'Send new tracks to this folder from now on. The current one stays in the collection. No files are moved.',
  },

  // the Finding links card
  bandcamp: {
    title: 'Finding links',
    text: 'Tracks you are missing are looked up on SoundCloud and Bandcamp when the uploader gave no shop link to them. Tracks you only have as a lossy file are looked up on Bandcamp.',
    on: 'Search for links in the background',
    hint: 'The artist and title of those tracks are sent to SoundCloud and Bandcamp, without opening a window. Tracks without any link come first.',
    again: 'Look again for tracks that were not found',
    now: 'Search now',
    nowHint: 'Looks for every track without a good link right away, also the ones not found before',
    nothing: 'Every track has a good link already',
    daysSaved: 'Tracks that were not found are looked up again: {when}',
    days: { 1: 'every day', 3: 'every 3 days', 7: 'every week', 14: 'every 2 weeks', 30: 'every month', 0: 'never' },
    toastOn: 'Link search on',
    toastOff: 'Link search off',
  },

  // the Watched downloads folder card
  inbox: {
    title: 'Downloads',
    text: 'DJ HQ watches this folder for fresh downloads that match a track in the playlist.',
    resetHint: 'Back to {dir}',
    reset: 'Use the default folder',
    folderPh: 'Type another folder…',
    autoMoveHint: 'Only a file whose name matches a playlist track exactly and whose length matches is moved. Files you already have are never replaced. The Downloads page shows what moved.',
  },
  // the Access key card (the last card, under About)
  access: {
    title: 'Access key',
    text: 'Got an access key? Paste it here.',
    unlock: 'Unlock',
    unlocked: 'Unlocked on this computer · key {n}.',
    checked: 'Checked {ago}.',
    // how many computers the key is active on, of how many it may be on (both from the key service)
    devices: {
      one: 'This key is active on {used} of {max} computer.',
      other: 'This key is active on {used} of {max} computers.',
    },
    build: 'Build {n}',
    check: 'Check now',
    checkedNow: 'Checked. Everything is up to date.',
    remove: 'Remove from this computer',
    restart: 'Restart DJ HQ',
    restartHint: 'An update is ready. It is used after a restart.',
    badFormat: 'That doesn’t look like a key. Check it for typos.',
    notAccepted: 'This key wasn’t accepted.',
    deviceLimit: 'This key is already active on the maximum number of computers. Remove it from one of them, then try again here.',
    inUse: 'This key is already used on another computer. Remove it there first, then try again here.',
    tooMany: 'Too many tries. Try again in an hour.',
    offline: 'Can’t reach the key service. Try again when you’re online.',
    refused: 'The key service didn’t take this request from this version of DJ HQ. Update DJ HQ, or try again later.',
    lapsed: 'Couldn’t check for updates since {since}. Connect to the internet.',
    revoked: 'This key was turned off.',
    released: 'This key was turned off on this computer.',
    updateApp: 'Update DJ HQ to use this again.',
    badBuild: 'A download couldn’t be verified and wasn’t used.',
    crashed: 'Turned off after an error. It comes back with the next update.',
    unavailable: 'An access key can only be used in the installed app.',
    removeHint: 'A key works on a limited number of computers at a time. Removing it here frees a place for another computer.',
    removed: 'Key removed. Its place is free for another computer.',
    removedOffline: 'Key removed from this computer, but the key service couldn’t be reached. This computer may still count toward the key’s limit; ask whoever gave you the key to free its place.',
    checking: 'Checking…',
    // the list of the key's computers (a code is the start of a computer's id)
    devList: 'Computers with this key',
    devLoading: 'Loading the list of computers…',
    devFailed: 'Couldn’t load the list of computers. Press Check now to try again.',
    devThis: 'This computer',
    devOther: 'Computer',
    devAdded: 'Added {date}.',
    devSeen: 'Last checked in {ago}.',
    devApp: 'DJ HQ {version}.',
    devStale: 'It hasn’t checked in for a long time, so it doesn’t count toward the limit.',
    devHint: 'To find out which computer a code belongs to, open this card on that computer.',
    deactivate: 'Deactivate',
    deactivateLabel: 'Deactivate the key on computer {code}',
    deactivateAsk: 'Deactivate the key on computer {code}?',
    deactivateText: 'The key stops working on that computer the next time DJ HQ checks it there: at the next start or within about 6 hours, once it is online. To use the key there again, paste it there.',
    deactivated: 'The key is deactivated on computer {code}.',
  },

  // the refresh interval card
  refresh: {
    title: 'Checking the playlist',
    text: 'How often DJ HQ looks at SoundCloud for changes while the window is open. Refresh in the top right checks right away.',
    label: 'Refresh interval',
  },
  interval: {
    label: {
      5: 'Every 5 minutes',
      15: 'Every 15 minutes',
      30: 'Every 30 minutes',
      60: 'Every hour',
      120: 'Every 2 hours',
    },
    saved: {
      5: 'Checking the playlist every 5 minutes',
      15: 'Checking the playlist every 15 minutes',
      30: 'Checking the playlist every 30 minutes',
      60: 'Checking the playlist every hour',
      120: 'Checking the playlist every 2 hours',
    },
  },

  // the SoundCloud account card
  account: {
    title: 'SoundCloud account',
    textLikes: 'The Discover page is signed in, so tracks can be added to your Likes with one click.',
    textPlaylist: 'The Discover page is signed in, so tracks can be added to the playlist with one click.',
    textSignedOut: 'Sign in on the Discover page to add tracks straight from the SoundCloud player. The session stays on this computer only.',
    cantAdd: 'Can’t add here',
    connected: 'Connected',
    signOut: 'Sign out…',
    likes: 'Your Likes',
    likeOnAdd: 'Also like tracks you add to the playlist',
    likeOnAddHint: 'Adding from the Discover bar (or the Collection page) likes the track on SoundCloud as well, so your Likes keep a record of everything you picked.',
  },

  // the Opening tracks card
  links: {
    title: 'Opening tracks',
    text: 'Where a track goes when you click its cover, Open playlist on SoundCloud, or a search: the Discover page inside DJ HQ, or your browser.',
    label: 'Open SoundCloud links',
    discover: 'On Discover',
    browser: 'In your browser',
  },

  // the Backups card
  backups: {
    nag: 'DJ HQ’s backups of replaced and converted files take {size}. Clean them up?',
    title: 'Backups',
    text: 'Before a file is converted, the untouched original is kept here, together with MP3s that a lossless download replaced. That is what Restore originals copies back.',
    cleanHint: 'Delete every backup of this playlist’s files',
    nothingHint: 'There is nothing to clean up',
    clean: 'Clean up backups…',
  },

  // the About card
  about: {
    title: 'About DJ HQ', versionText: 'Version {v}.',
    text: 'Keeps your music folders in sync with your SoundCloud playlists and gets your tracks ready for rekordbox.',
    checkUpdates: 'Check for updates',
    every: 'Check for updates',
    everyOpts: { h0: 'Only when DJ HQ starts', h1: 'Every hour', h6: 'Every 6 hours', h24: 'Every day', h168: 'Every week' },
    everyHint: 'Always also when DJ HQ starts.',
    everySaved: 'Saved: how often DJ HQ looks for updates',
    dataFolder: 'Data folder',
    rawExport: 'Export raw data (JSON)',
    rawHint: 'For support, or to go back to an older DJ HQ. Contains your private playlist links.',
  },

  // toasts and dialogs
  toast: {
    scanningToo: 'Now also scanning {dir}',
    folderRemoved: 'Folder removed from the collection',
    folderRemovedLost: {
      one: 'Folder removed from the collection. {n} track has no file now.',
      other: 'Folder removed from the collection. {n} tracks have no file now.',
    },
    subfoldersOn: 'Subfolders are scanned too',
    subfoldersOff: 'Only the folder itself is scanned',
    inboxReset: 'Watching the default downloads folder again',
    openBrowser: 'SoundCloud links open in your browser',
    openDiscover: 'SoundCloud links open on Discover',
    likeOnAddOn: 'Tracks you add are liked as well',
    likeOnAddOff: 'Adding no longer likes the track',
    autoMoveOn: 'Exact matches will be moved in automatically',
    autoMoveOff: 'Downloads wait for you again',
    rawDownloading: 'Downloading state.json',
    rawSaved: 'Saved to {path}',
    rawFailed: 'Couldn’t export the raw data: {msg}',
    freed: 'Freed {size}',
    cleanFailed: 'Couldn’t clean up: {msg}',
  },
  removeFolder: {
    title: 'Remove {dir} from the collection?',
    body: 'DJ HQ stops scanning this folder. The files in it stay exactly where they are. A track matched to one of them keeps its match when the collection has a file of the same name in another folder, also with another extension. The other tracks show as missing again.',
    ok: 'Remove folder',
  },
  cleanBackups: {
    title: 'Delete the backups?',
    body1: 'This frees <b>{size}</b> by deleting the backed-up originals of converted files, the MP3s that lossless downloads replaced and the copies kept from before tags were written into files in no playlist, or into playlist files after <b>Keep names from files</b>.',
    body2: 'Afterwards <b>Restore originals</b> won’t be able to bring those files back, and you won’t be able to undo the tags written into files in no playlist, or into playlist files after <b>Keep names from files</b>. The files in your music folder are not touched.',
    ok: 'Delete backups',
  },

  // Change link…
  link: {
    title: 'Change the SoundCloud link',
    sub: 'Made the playlist private? Paste the link from Share on SoundCloud. Matches, edits and everything else stay as they are. If the new link misses tracks the playlist has now, you are asked first.',
    label: 'SoundCloud link',
    hint: 'A public playlist link, or a private playlist’s share link: https://soundcloud.com/you/sets/your-playlist/s-…',
    use: 'Use this link',
    empty: 'Paste the link to your SoundCloud playlist.',
    notSoundCloud: 'That doesn’t look like a SoundCloud link. It should start with https://soundcloud.com/',
    fetching: 'Fetching the playlist from the new link…',
    failed: 'Couldn’t change the link, the old one stays: {msg}',
    notChanged: 'Link not changed',
    changed: 'Link changed{unread}',
    changedCount: {
      one: 'Link changed · {same} of {n} track was in the playlist before{unread}',
      other: 'Link changed · {same} of {n} tracks were in the playlist before{unread}',
    },
    confirm: {
      title: {
        one: '{n} track of {had} isn’t in the new link',
        other: '{n} tracks of {had} aren’t in the new link',
      },
      shows: {
        one: 'The new link shows {n} track, {same} of them already in this playlist.',
        other: 'The new link shows {n} tracks, {same} of them already in this playlist.',
      },
      unreadable: {
        one: '{n} track could not be read.',
        other: '{n} tracks could not be read.',
      },
      different: 'It looks like a different playlist.',
      leave: {
        one: 'If you use it, the {n} track that isn’t in it leaves this playlist, with its match; changing the link back won’t bring the match back.',
        other: 'If you use it, the {n} tracks that aren’t in it leave this playlist, with their matches; changing the link back won’t bring the matches back.',
      },
      ok: 'Use this link anyway',
    },
  },

  // a new main folder for the library (Change… on the Library card, or the folder was moved)
  main: {
    typeTitle: 'Where is the main folder now?',
    typePh: '/path/to/the/folder',
    typeNext: 'Next',
    checking: 'Looking at the folder…',
    title: 'Use {dir} as the main folder?',
    p1: 'DJ HQ moves no files. It only looks for the music in the new folder. Matches, pins, edits and backups carry over, also when a file has the same name with another extension.',
    counts: 'Tracks with a file now: <b>{before}</b>. In the new folder: <b>{after}</b>.',
    countsAway: 'The old folder is not there. Tracks that had a file when it was last seen: <b>{before}</b>. In the new folder: <b>{after}</b>.',
    otherExt: {
      one: '{n} match follows a file with another extension.',
      other: '{n} matches follow a file with another extension.',
    },
    loseHead: {
      one: '{n} track would lose its file:',
      other: '{n} tracks would lose their file:',
    },
    loseNone: 'No track loses its file.',
    more: {
      one: 'and {n} more',
      other: 'and {n} more',
    },
    empty: 'There are no audio files in this folder.',
    ok: 'Use this folder',
    done: 'Main folder changed to {dir}',
    // the folder is one of the library's extra folders: the two swap roles
    swapTitle: 'Make {dir} the main folder?',
    swapP1: 'DJ HQ moves no files. New tracks go to this folder from now on, and {old} stays in the collection. Matches, pins, edits and backups stay with their files.',
    swapOk: 'Make main folder',
    swapDone: 'New tracks go to {dir} now. {old} stays in the collection.',
    notChanged: 'The main folder was not changed',
    failed: 'The main folder could not be changed: {msg}',
  },

  // the AIFF instead of WAV card
  conv: {
    title: 'File conversion rules',
    text: 'What DJ HQ turns each format into. An <b>always</b> rule works when a file is moved into the collection and with Apply now; <b>when the player can’t read it</b> works in Prepare › Convert. A converted file replaces its original only after its sound has been compared, and keeps its tags and cover.',
    fmt: { wav: 'WAV', aiff: 'AIFF', flac: 'FLAC', alac: 'ALAC (Apple Lossless)', other: 'MP3, AAC, OGG' },
    opt: { keep: 'Leave as it is', alwaysAiff: 'Always to AIFF', alwaysWav: 'Always to WAV', autoAiff: 'To AIFF when the player can’t read it', autoWav: 'To WAV when the player can’t read it' },
    saved: 'Rule saved',
    originals: 'Originals after conversion by these rules',
    origHint: 'Converting for a player always keeps the originals.',
    orig: { keep: 'Keep in the backups (Undo works)', trash: 'Move to the trash', delete: 'Delete' },
    origSaved: { keep: 'Originals will be kept in the backups', trash: 'Originals will go to the trash', delete: 'Originals will be deleted after conversion.' },
    delAsk: {
      // the confirmation sets a rule for later conversions: nothing is deleted when it is chosen
      title: 'Permanently delete originals after conversion?',
      when: 'When these rules convert a file, DJ HQ will delete the original after checking the new file.',
      noUndo: 'You won’t be able to restore it in DJ HQ or undo the deletion.',
      ok: 'Enable permanent deletion',
    },
    origSaving: 'Saving setting…',
    origFailed: 'Couldn’t save the setting. Check the current rule.',
    todo: { one: 'These rules would convert {n} file of this playlist', other: 'These rules would convert {n} files of this playlist' },
    todoNone: 'Nothing on this playlist for these rules to convert',
    apply: 'Apply now…',
    none: 'No files for these rules to convert',
    done: { one: '{n} file converted', other: '{n} files converted' },
    ask: {
      title: { one: 'Convert {n} file?', other: 'Convert {n} files?' },
      p1: 'Each file is written in its new format at the same sample rate and bit depth, with its tags and cover. The sound of the copy is compared with the original, and the copy takes its place only when they match.',
      keep: 'The originals go to the backups ({size}). Restore originals on the Prepare page puts them back; Settings › Backups frees the space later.',
      trash: 'The originals go to the trash.',
      delete: 'The originals are <b>deleted</b>: no Undo and no Restore originals.',
      skip: { one: '{n} file stays as it is (its format can’t be converted, or a file with the new name is there):', other: '{n} files stay as they are (their format can’t be converted, or a file with the new name is there):' },
      p3: 'rekordbox sees converted files as new tracks. Afterwards, use Update a rekordbox export… to keep cue points and playlists.',
      ok: 'Convert',
    },
    report: {
      keptHead: { one: '{n} file stays as it is:', other: '{n} files stay as they are:' },
      failedHead: { one: '{n} file could not be converted and stays as it is:', other: '{n} files could not be converted and stay as they are:' },
    },
  },
  aiff: {
    title: 'AIFF instead of WAV',
    text: 'rekordbox shows cover art for AIFF files and not for WAV files. AIFF holds the same uncompressed audio at the same size. Nothing about the sound changes.',
    auto: 'Convert new WAV files to AIFF',
    autoHint: 'A WAV file that DJ HQ moves into the collection becomes an AIFF file. The audio is checked against the WAV first, and the WAV goes to the backups.',
    autoOn: 'New WAV files will be converted to AIFF',
    autoOff: 'New WAV files stay WAV',
    wavCount: {
      one: '{n} WAV file in this playlist',
      other: '{n} WAV files in this playlist',
    },
    wavNone: 'No WAV files in this playlist',
    convert: 'Convert WAV files to AIFF…',
    rekordbox: 'Update a rekordbox export…',
    rekordboxHint: 'Makes a copy of a collection exported from rekordbox in which converted or moved tracks point at their new files',
    ask: {
      title: {
        one: 'Convert {n} WAV file to AIFF?',
        other: 'Convert {n} WAV files to AIFF?',
      },
      p1: 'Each file is written as AIFF with the same sample rate and bit depth, with its tags and cover. The audio of the copy is compared with the WAV. Only when they are identical does the AIFF take the WAV’s place.',
      p2: 'The WAV files go to the backups ({size}). Restore originals on the Prepare page puts them back and moves the AIFF files to the backups. Free the space later in Settings > Backups.',
      free: 'Free space in the data folder: {size}.',
      skip: {
        one: '{n} file stays WAV (its format is not converted, or an AIFF with its name exists).',
        other: '{n} files stay WAV (their format is not converted, or an AIFF with their name exists).',
      },
      keptHead: {
        one: 'This file stays WAV:',
        other: 'These files stay WAV:',
      },
      p3: 'rekordbox sees the AIFF files as new tracks. Afterwards use Update a rekordbox export… to keep cue points and playlists.',
      ok: 'Convert',
    },
    none: 'No WAV file to convert',
    converting: 'Converting…',
    progress: 'Converting {done} of {total}…',
    done: {
      one: '{n} file converted to AIFF',
      other: '{n} files converted to AIFF',
    },
    kept: {
      one: '{n} file kept as WAV',
      other: '{n} files kept as WAV',
    },
    changed: {
      one: '{n} file changed meanwhile and was left for a later run',
      other: '{n} files changed meanwhile and were left for a later run',
    },
    report: {
      title: 'Conversion finished',
      keptHead: {
        one: '{n} file stays WAV:',
        other: '{n} files stay WAV:',
      },
      failedHead: {
        one: '{n} file could not be converted and stays WAV:',
        other: '{n} files could not be converted and stay WAV:',
      },
      changedHead: {
        one: '{n} file changed during the run and was left for a later run:',
        other: '{n} files changed during the run and were left for a later run:',
      },
    },
    busy: 'Wait until the conversion is done',
    resumed: 'WAV files are being converted to AIFF. Settings > AIFF instead of WAV shows how far it is.',
    failed: 'Conversion failed: {msg}',
    failedSome: {
      one: '{done} converted, {n} failed: {err}',
      other: '{done} converted, {n} failed, first: {err}',
    },
    rb: {
      title: 'rekordbox export updated',
      before: 'First export your collection in rekordbox: File > Export Collection in xml format. Then choose that file here.',
      pick: 'Choose the export…',
      typeTitle: 'Where is the exported collection file?',
      typePh: '/path/to/collection.xml',
      typeNext: 'Update',
      working: 'Updating the export…',
      none: 'No new file was written: no track of this export belongs to a file that DJ HQ converted or that moved with the main folder.',
      ownOnly: 'No new file was written: the new files of these tracks are in the export already, with cue points of their own, and no playlist lists the old entries.',
      own: {
        one: '{n} track has an entry for its new file with cue points of its own. Both entries stay, and the playlists list the new one.',
        other: '{n} tracks have an entry for their new file with cue points of their own. Both entries stay, and the playlists list the new ones.',
      },
      wrote: 'New file: <b>{file}</b>, next to your export. Your export was not changed.',
      counts: {
        one: '{n} track now points at its new file. Cue points kept: {cues}.',
        other: '{n} tracks now point at their new files. Cue points kept: {cues}.',
      },
      missing: {
        one: '{n} track was left as it is because no new file was found for it.',
        other: '{n} tracks were left as they are because no new file was found for them.',
      },
      dropped: {
        one: '{n} entry without cue points for the same file was left out.',
        other: '{n} entries without cue points for the same files were left out.',
      },
      stepsHead: 'In rekordbox',
      s1: 'Remove the new AIFF tracks from the collection if rekordbox already has them without cue points. If they stay, rekordbox may ignore the data in the file.',
      s2: 'Open Preferences > Advanced > Database > rekordbox xml and choose the new file.',
      s3: 'In the tree on the left open rekordbox xml > Playlists, right-click each of these playlists and choose Import Playlist:',
      s3loose: {
        one: '{n} track is in no playlist. Open rekordbox xml > All Tracks, find it, right-click it and choose Import To Collection.',
        other: '{n} tracks are in no playlist. Open rekordbox xml > All Tracks, select them, right-click and choose Import To Collection.',
      },
      s4: 'Check a few tracks, then delete the old playlists and the old WAV entries yourself. DJ HQ removes nothing in rekordbox.',
      failed: 'The export could not be updated: {msg}',
    },
  },
});

/* cue templates (pages/cuetpl.js, in Settings > Cues) */
I18N.add('en', 'keys', { tpl: {
  title: 'Cue templates',
  hint: 'Suggest cues follows the template chosen here. Each rule puts one cue, or one loop, at a place of the track: the intro loop, where everything plays, the end loop or a phrase of rekordbox.',
  builtin: 'A, B, C (built in)', myName: 'My template',
  pick: 'Template used by Suggest cues', picked: 'Suggest cues now follows this template.',
  new: 'New', newTip: 'A new template, a copy of the one shown', rename: 'Rename', delete: 'Delete', copyToChange: 'Copy to change',
  name: 'Template name', done: 'Done',
  readOnly: 'The built-in template can\'t be changed: it gives a 4-bar loop at the end of the intro (hot cue A), the first place where everything plays (hot cue B) and a 32-bar loop near the end (hot cue C, also a memory cue with AUTO).',
  fresh: 'This template is new. Save to start using it.',
  deleteTitle: 'Delete this template?', deleteAsk: 'Delete the template "{name}"? Playlists that use it go back to the active template. This is saved with Save.', deleteOk: 'Delete',
  rule: 'Rule {n}', place: 'Place', phrase: 'Phrase', which: 'Which', bars: 'Offset in bars', loop: 'Cue', pad: 'Hot cue', padNone: 'None',
  memory: 'Memory cue', auto: 'Auto', autoTip: 'The memory loop turns on by itself when the track loads in rekordbox and on the players (Active Loop), not in the DJ HQ player. Only one rule can have it.', autoNeeds: 'Auto needs a memory cue and a loop.', color: 'Own colour', colorPad: 'The pad\'s colour', comment: 'Comment', commentPh: 'Default text',
  point: 'Point', loopN: { one: '{n}-beat loop', other: '{n}-beat loop' },
  at: { intro_loop: 'Intro loop', entry: 'Where everything plays', end_loop: 'End loop', phrase: 'Phrase' },
  up: 'Move rule up', down: 'Move rule down', remove: 'Remove rule', add: 'Add rule',
  preview: '{to}: {kind}, {where}', previewAt: '{to}: {kind} at {where}',
  p: { noName: 'The template needs a name.', noRules: 'The template needs at least one rule.', tooMany: 'A template has at most {n} rules.', padTwice: 'Hot cue {l} is used by more than one rule.',
    autoTwice: 'Only one rule can be the auto loop.', empty: 'Rule {n} has neither a hot cue nor a memory cue.', other: '{name}: {why}' },
  dirty: 'Unsaved changes', clean: 'Saved', save: 'Save', discard: 'Discard', saved: 'Cue templates saved.', activeSaved: 'Suggest cues now follows this template.',
  libsTitle: 'Playlists with their own template', libsHint: 'A file in such a playlist gets its cues by that playlist\'s template. A file in several of them follows the active playlist if it is one of them, else the first in the sidebar.',
  libActive: 'Active template', libLabel: 'Template for the playlist {name}', libSaved: 'Saved.',
} });
