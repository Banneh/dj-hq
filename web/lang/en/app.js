/* DJ HQ strings: app, English (the source). Owner: job A. */
I18N.add('en', 'app', {
  // sidebar navigation (page names; other pages may use these)
  nav: {
    all: 'All tracks',
    missing: 'Missing',
    have: 'Have',
    discover: 'Discover',
    likes: 'Your Likes',
    new: 'New',
    inbox: 'Downloads',
    proposals: 'Suggestions',
    extras: 'Not in playlist',
    prepare: 'Prepare',
  },

  // the library card at the top of the sidebar
  lib: {
    select: 'Playlist',
    scope: 'Show',
    scopePl: 'Playlist',
    all: 'Whole collection',
    allSub: { one: '{n} file in your collection', other: '{n} files in your collection' },
    switch: 'Switch playlist',
    haveOf: '{have} of {n} in your folder',
    notFetched: 'Playlist not fetched yet',
    dirMore: '{dir} + {n} more',
    withSubfolders: '(including subfolders)',
    adding: 'Adding the playlist and fetching its tracks…',
    connected: 'Playlist connected',
    added: 'Playlist added',
    known: 'This playlist is already in DJ HQ',
    addFailed: 'Couldn’t add the playlist: {msg}',
    removeTitle: 'Remove “{name}”?',
    removeTitleAnon: 'Remove this playlist?',
    removeBody: 'The playlist is removed from DJ HQ only. Nothing changes on SoundCloud, and your music files stay exactly where they are.',
    removeLink: 'Link: {link}',
    removeMatches: 'Files you matched by hand to tracks that are only on this playlist lose that match.',
    removeSync: 'Sync is on, so the playlist also goes from your other computers.',
    removed: 'Playlist removed',
    rescanned: 'Folders rescanned',
    add: 'Add playlist',
    addHint: 'Link another SoundCloud, YouTube, TIDAL or Apple Music playlist to the collection',
    options: 'More',
  },

  // no collection folder yet (the whole collection)
  empty: {
    noRoots: 'Add a folder with your music to start.',
    addRoot: 'Add a music folder',
  },

  // the library menu (⋯ in the sidebar)
  libMenu: {
    discover: 'Discover: listen and add',
    rescan: 'Rescan music folders',
    exportXml: 'Export rekordbox XML…',
    checkUpdates: 'Check for updates…',
    thisVersion: 'This is DJ HQ {version}',
    settings: 'Settings…',
  },

  // the window before the data arrives
  boot: {
    loading: 'Loading library…',
  },

  // what DJ HQ knows about the active playlist: the sidebar's status line, the narrow window's strip, the popover
  fresh: {
    title: 'Playlist status',
    linkMissing: 'Playlist link missing.',
    fetching: 'Fetching playlist…',
    failed: 'Couldn’t fetch the playlist.',
    stale: 'Couldn’t refresh the playlist. Showing saved data.',
    never: 'Playlist hasn’t been fetched yet.',
    saved: 'Showing the saved playlist.',
    checked: 'Playlist checked at {time}.',
    partial: 'Checked at {time}. Unread tracks: {n}.',
    lastChecked: 'Last checked at {time}.',
    shortFailed: 'Refresh failed',
    shortUnread: 'Unread tracks: {n}',
    fetch: 'Fetch playlist',
    folders: { one: 'Collection folder', other: 'Collection folders' },
  },

  // the refresh toasts
  status: {
    unreadable: { one: '{n} track could not be read', other: '{n} tracks could not be read' },
    cut: { one: '{service} shows only the first track', other: '{service} shows only the first {n} tracks' },
    diff: '{added} new, {removed} removed',
    refreshed: 'Playlist and folder refreshed',
    refreshedDiff: 'Playlist and folder refreshed · {diff}',
    updated: 'Playlist updated: {diff}',
    fetchFailed: 'Couldn’t fetch the playlist: {msg}',
    reavailable: 'Back in Missing after a link appeared: {names}',
    reavailableMore: 'Back in Missing after a link appeared: {names} and {n} more',
  },

  // the Queue: the head's tasks icon and its list of running and recent tasks
  queue: {
    title: 'Tasks',
    empty: 'Nothing has run yet. Downloads, tag writing, cover art and conversions show up here.',
    clear: 'Clear finished',
    running: 'In progress',
    nRunning: { one: '{n} task running', other: '{n} tasks running' },
    allDone: 'All tasks finished',
    dismiss: 'Remove from the list',
    someFailed: 'A task failed. Click to see which',
    done: 'Done',
    failed: 'Failed: {msg}',
    noFile: 'no file came back, opened in the browser',
    download: 'Downloading {name}',
    tags: 'Writing tags to {lib}',
    art: 'Adding cover art to {lib}',
    aiff: 'Converting WAV files to AIFF',
    convert: 'Converting files for the players',
    restore: 'Restoring the original files',
    moveAll: 'Moving downloads into the collection',
    lib: 'your playlist',
    bandcamp: 'Looking for links to tracks',
    linkMiss: 'Nothing new',
    bandcampFound: { one: '{n} track found', other: '{n} tracks found' },
    bandcampStopped: '{name} asked for a break, DJ HQ goes on later.',
    noFileBulk: 'no file came back',
    saved: 'Saved',
    noFileShort: 'No file',
    retry: 'Retry',
    retryTip: 'Try this download again',
    retryAll: 'Retry all failed',
    retryAllTip: 'Try every download that brought no file again',
    openBrowser: 'Open in browser',
    openBrowserTip: 'Open the Free DL link in your browser',
    showItems: 'Show each track',
    hideItems: 'Hide the tracks',
    nDone: '{n} done',
    nMiss: '{n} not there',
    nFailed: '{n} failed',
    nRunning: '{n} in progress',
  },

  // the link search's card
  bc: {
    title: 'Searching for links: {n} of {total}',
    hide: 'Hide, the search goes on',
    end: 'Link search done: {found}',
  },

  // the green Free DL button: a link the app fetches itself
  freedl: {
    saved: 'Downloaded: {name}',
    noFile: 'No file came back. The page opens in your browser',
    noFileDirect: 'No file came back (it may be private or deleted). The page opens in your browser',
    failed: 'Free download failed: {msg}',
  },

  // the page head
  head: {
    search: 'Search artist or title…',
    refreshing: 'Refreshing…',
    refreshHint: 'Fetch the playlist from SoundCloud again and rescan the music folder (also happens automatically every 15 minutes)',
    guide: 'Guide to this page',
    guideHint: 'Guide to this page (?)',
    settings: 'Settings',
    backTo: 'Back to {page}',
    noData: 'No playlist data yet',
    fetchFailed: 'Couldn’t fetch the playlist: <b>{msg}</b>',
  },

  theme: {
    btnSystem: 'Appearance: follows the system',
    btnLight: 'Appearance: light',
    btnDark: 'Appearance: dark',
    followSystem: 'Follow the system',
  },

  // updates from GitHub
  scOff: {
    note: 'SoundCloud is turned off. Playlists show their last saved state and are not refreshed. You can turn it on in Settings, Integrations.',
    open: 'Open Settings',
  },

  update: {
    ghStatus: 'GitHub answered {status}',
    noRelease: 'no release found',
    upToDate: 'You’re up to date: DJ HQ {version}',
    available: 'DJ HQ {version} is available',
    failed: 'Couldn’t check for updates: {msg}',
    isOut: '<b>DJ HQ {version} is out</b>',
    directText: 'Download it and install it over this version. Your playlists and settings stay.',
    pageText: 'See what changed and download the new version on GitHub.',
    download: 'Download {version}',
    get: 'Download DJ HQ {version}',
    see: 'See DJ HQ {version}',
    install: 'Install DJ HQ {version}',
    openPage: 'Open release page',
    downloading: 'Downloading: {percent}%',
    readyText: 'Downloaded. Restart to install it now, or it installs when you quit DJ HQ. Your playlists and settings stay.',
    restart: 'Restart and install',
    title: 'DJ HQ update',
    short: 'Update {version}',
    later: 'Not now',
    checkFailed: 'Couldn’t check for updates.',
    restarting: 'Restarting to install the update…',
  },

  // copying to the clipboard
  copy: {
    nothing: 'Nothing to copy',
    noClipboard: 'Clipboard not available here',
    failed: 'Copy failed: {msg}',
  },

  // data safety notices on top of every page
  safety: {
    folderMissing: '<b>A collection folder isn’t available:</b> <b>{dir}</b>. Plug in the drive, let the cloud folder sync, or put the folder back where it was. Until then its tracks show as missing, and your matches and “new” marks are kept.',
    folderUnreadable: '<b>DJ HQ isn’t allowed to read a collection folder:</b> <b>{dir}</b>. Allow access to it (on a Mac: System Settings > Privacy & Security > Files and Folders), then look again. Your matches and “new” marks are kept meanwhile.',
    folderEmpty: '<b>A collection folder lists no audio files:</b> <b>{dir}</b>. A cloud folder may not have synced yet. Your matches and “new” marks are kept until the files are back.',
    folderWaiting: '<b>This playlist is waiting for its music files.</b> It was imported before the music was copied here. Copy the files into the collection folders. Every match is kept and follows its file as it arrives. Once the copy is complete, say so, and matches whose file still isn’t there are dropped.',
    filesReady: 'The copy is complete',
    filesReadyHint: 'Drop the matches whose file still isn’t in the folder',
    filesReadyTitle: 'Is the music copy complete?',
    filesReadyBody: 'Matches of files that still aren’t in the collection folders are dropped, as for any file that is gone. Files that arrive later are matched again by DJ HQ, or by you.',
    filesReadyOk: 'Yes, it’s complete',
    filesReadyDone: 'The music copy is complete',
    linkMissing: '<b>This playlist has no SoundCloud link yet.</b> It was imported without one, so it isn’t checked for changes. Everything else works with the track list from the file.',
    rescanned: 'Folders rescanned · this playlist has no SoundCloud link yet',
    lookAgain: 'Look again',
    lookAgainHint: 'Scan the collection folders again',
    folderGoneTitle: 'A collection folder is not there',
    folderGoneBody: 'DJ HQ can’t find <b>{dir}</b>. If you moved or renamed it, show DJ HQ where it is now. Your matches and edits are kept either way.',
    folderGoneLater: 'Leave it for later',
    folderGoneFind: 'Find the folder…',
    folderMoved: 'Folder moved…',
    folderMovedHint: 'Open Settings and add the folder where it is now',
    stateMoved: '<b>DJ HQ couldn’t read its saved data, so it started fresh.</b> The old file is kept untouched at <b>{file}</b>.',
    stateKept: '<b>DJ HQ couldn’t read its saved data.</b> The file is left untouched at <b>{file}</b> and nothing is saved over it, so changes made now are lost when you quit.',
    stateNewer: '<b>This data was saved by a newer version of DJ HQ.</b> Nothing is saved from this version, so changes made now are lost when you quit. Update DJ HQ to carry on.',
    stateImportFailed: '<b>DJ HQ couldn’t move its saved data into its new database.</b> Nothing was changed: the data is still at <b>{file}</b>. Changes made now are lost when you quit.',
    stateStoreFailed: '<b>DJ HQ can’t save to its database at {file}, so nothing is saved.</b> Changes made now are lost when you quit. Check that the data folder and the file can be written to, then start DJ HQ again.',
    stateDbReplaced: '<b>DJ HQ couldn’t read its database,</b> so it moved it to <b>{file}</b> and loaded the state.json it found in the data folder instead (now kept as <b>{from}</b>). That file may be older than your last changes.',
    stateJsonIgnored: '<b>A state.json in the data folder is not used:</b> <b>{file}</b>. It was saved after DJ HQ moved its data into its database (djhq.db), for example by an older DJ HQ, and DJ HQ keeps using the database. To use the file instead: quit DJ HQ, move djhq.db out of the data folder and start DJ HQ again. To keep things as they are, move the file out of the data folder.',
  },
});
