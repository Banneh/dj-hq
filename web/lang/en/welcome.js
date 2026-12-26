/* DJ HQ strings: welcome, English (the source). Owner: job A. */
I18N.add('en', 'welcome', {
  connecting: 'Connecting and fetching the playlist…',
  or: 'or',
  tour: 'Take a one-minute tour first',
  feat: {
    missingTitle: 'Find what’s missing',
    missingText: 'Missing tracks with their free download or shop links',
    boothTitle: 'Ready for the booth',
    boothText: 'Tags and converts files for Pioneer players',
    rbTitle: 'Into rekordbox',
    rbText: 'Exports a rekordbox playlist',
  },
  privacy: 'Everything stays on this computer. Nothing is uploaded.',

  // the first-run wizard: the welcome step and the buttons of every step
  wz: {
    title: 'Welcome to DJ HQ',
    lead: 'DJ HQ organises your music collection and your rekordbox library. You can connect integrations with other apps.',
    start: 'Set up DJ HQ',
    step: 'Step {n} of {total}',
    stepRb: 'rekordbox', stepFolders: 'Music folders', stepSc: 'SoundCloud', stepBasics: 'Basics',
    back: 'Back',
    next: 'Next',
    finish: 'Start using DJ HQ',
  },

  // the wizard's rekordbox step
  rb: {
    title: 'rekordbox',
    found: 'DJ HQ found your rekordbox library: {path}',
    moved: 'Your rekordbox library is on another drive: {path}. DJ HQ will use it there.',
    read: 'DJ HQ reads keys, BPM, cues and playlists from rekordbox. Reading never changes your library.',
    write: 'Update rekordbox together with my files',
    writeHint: 'DJ HQ will add new files, change file paths after renaming and conversion, and let you edit playlists. It backs up the database first and writes only while rekordbox is closed. You can change this later in Settings.',
    writeWarn: 'When the switch is off, DJ HQ writes nothing to rekordbox, including cues, phrases and playlists.',
    rb5: 'DJ HQ found rekordbox 5. It works with rekordbox 6 and 7, so it will not read this library.',
    none: 'DJ HQ did not find rekordbox on this computer. You can use DJ HQ without it and connect it later in Settings.',
    noDriver: 'This version of DJ HQ cannot open the rekordbox database on this computer.',
    running: 'rekordbox is open. DJ HQ writes only after you close it.',
    runningUnknown: 'DJ HQ cannot tell whether rekordbox is open. Close it before DJ HQ writes.',
  },

  // the wizard's music folders step
  fold: {
    title: 'Your music folders',
    text: 'Pick the folders where you keep your music. DJ HQ only reads them until you ask it to change a file.',
    fromRb: 'From rekordbox',
    files: { one: '{n} track', other: '{n} tracks' },
    added: 'Already in DJ HQ',
    add: 'Add a folder',
    scanning: 'Reading your music: {probed} of {found} files',
    later: 'You can add folders later in Settings.',
  },

  // the wizard's streaming step
  sc: {
    other: 'You can add playlists from YouTube, TIDAL and Apple Music later with Add a playlist.',
    title: 'Streaming services',
    text: 'Do you use SoundCloud? DJ HQ can compare your SoundCloud playlists and likes with your collection and show where to get what is missing.',
    yes: 'Yes, use SoundCloud',
    yesSub: 'See which tracks from your playlists and likes are missing.',
    no: 'No, not now',
    noSub: 'Work with your folders and rekordbox only. You can turn it on later.',
    noHint: 'DJ HQ will not connect to SoundCloud. You can turn it on later in Settings, Integrations.',
    urlOptional: 'Optional. You can add playlists later.',
    signIn: 'Sign in on the Discover page to see your likes.',
    held: 'Your answer is already saved. DJ HQ is checking whether sync shares it from another computer.',
  },

  // the folder + link fields (the Add a library dialog; the link also in the wizard)
  field: {
    dir: 'Music folder',
    dirOpt: 'Music folder (optional)',
    dirHint: 'Only when the playlist’s files are in a folder that isn’t in the collection yet.',
    dirExample: '/Users/you/Music/Trance',
    urlExample: 'https://soundcloud.com/you/sets/your-playlist',
    url: 'Playlist link',
    urlSc: 'SoundCloud playlist link',
    urlHintAll: 'A SoundCloud playlist or Likes page, a public YouTube or Apple Music playlist, or a TIDAL playlist. A private SoundCloud playlist works with the link from Share.',
    urlHintNoSc: 'A public YouTube or Apple Music playlist, or a TIDAL playlist',
    urlHint: 'A public playlist, a private one’s link from Share on SoundCloud, or your Likes page: https://soundcloud.com/you/likes',
    errUrl: 'Paste the link to your SoundCloud playlist.',
    errUrlAny: 'Paste the link to your playlist.',
    errNotLink: 'That doesn’t look like a playlist link. It should start with https://soundcloud.com/, https://www.youtube.com/, https://tidal.com/ or https://music.apple.com/',
    errNotYt: 'That doesn’t look like a YouTube playlist link. It should start with https://www.youtube.com/ and name a playlist (list=…).',
    errNoSc: 'That doesn’t look like a YouTube, TIDAL or Apple Music playlist link. It should start with https://www.youtube.com/, https://tidal.com/ or https://music.apple.com/',
    errNotTd: 'That doesn’t look like a TIDAL playlist link. It should start with https://tidal.com/browse/playlist/',
    errNotAm: 'That doesn’t look like a public Apple Music playlist link. It should start with https://music.apple.com/ and name a playlist (pl.…).',
    errNotSc: 'That doesn’t look like a SoundCloud link. It should start with https://soundcloud.com/',
  },

  // the Add a library dialog
  add: {
    checking: 'Checking the link…',
    title: 'Add a playlist',
    sub: 'Link another SoundCloud, YouTube, TIDAL or Apple Music playlist to the collection. If the folder you pick isn’t in the collection yet, it is added. Switch between playlists from the sidebar.',
  },

  // choosing a TIDAL playlist in the Add a playlist dialog
  tidal: {
    choose: 'Choose from TIDAL…',
    title: 'Choose a TIDAL playlist',
    filter: 'Search playlists',
    collection: 'Tracks in your collection',
    own: 'Yours',
    saved: 'Saved',
    known: 'Already in DJ HQ',
    loading: 'Reading your TIDAL playlists',
    none: 'No playlists found',
    picked: 'Chosen: {name}',
  },

  // a library whose playlist was never fetched
  noData: {
    textLib: 'DJ HQ hasn’t loaded the playlist <b>{name}</b> from SoundCloud yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    text: 'DJ HQ hasn’t loaded the playlist from SoundCloud yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    textLibYt: 'DJ HQ hasn’t loaded the playlist <b>{name}</b> from YouTube yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    textYt: 'DJ HQ hasn’t loaded the playlist from YouTube yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    hintPublicYt: 'The playlist must be <b>public</b> on YouTube. <b>Change link…</b> swaps it.',
    changeLinkHintYt: 'Point this playlist at another YouTube playlist link',
    textLibTd: 'DJ HQ hasn’t loaded the playlist <b>{name}</b> from TIDAL yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    textTd: 'DJ HQ hasn’t loaded the playlist from TIDAL yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    hintTd: 'The playlist must be visible to your connected TIDAL account. <b>Change link…</b> swaps it.',
    changeLinkHintTd: 'Point this playlist at another TIDAL playlist link',
    textLibAm: 'DJ HQ hasn’t loaded the playlist <b>{name}</b> from Apple Music yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    textAm: 'DJ HQ hasn’t loaded the playlist from Apple Music yet. Fetch it now to see which tracks are in your folder and which are still missing.',
    hintPublicAm: 'The playlist must be <b>public</b> on Apple Music. <b>Change link…</b> swaps it.',
    changeLinkHintAm: 'Point this playlist at another Apple Music playlist link',
    fetch: 'Fetch playlist',
    changeLinkHint: 'Point this playlist at another SoundCloud link, e.g. its share link if it is private',
    hintPublic: 'The playlist must be <b>public</b>, or linked with the link from <b>Share</b> on SoundCloud if it is private. <b>Change link…</b> swaps it.',
    hintNet: 'The first fetch needs an internet connection. After that DJ HQ checks for changes every 15 minutes on its own.',
    hintFolder: { one: 'Collection folder: {path}', other: 'Collection folders: {path}' },
  },

  // /api/state failed at launch
  loadError: {
    title: 'Couldn’t load the library.',
    perm: '<b>macOS is blocking access to your music folder.</b> Open System Settings > Privacy & Security > Files and Folders, allow DJ HQ, then try again.',
    permWin: '<b>Windows is blocking access to your music folder.</b> Check that your account can open the folder. If Controlled folder access is on in Windows Security, allow DJ HQ there, then try again.',
    permOther: '<b>The system is blocking access to your music folder.</b> Check the folder’s permissions, then try again.',
  },
});
