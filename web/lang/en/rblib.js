/* DJ HQ strings: the rekordbox page (pages/rblib.js), the library as rekordbox keeps it, English (the source). */
I18N.add('en', 'rblib', {
  readAgain: 'Read again',
  readAgainTip: 'Read rekordbox’s library again',
  loading: 'Reading the rekordbox library…',
  sub: {
    live: 'Read from rekordbox just now',
    copy: 'Read from DJ HQ’s copy of {when}',
    playlists: { one: '<b>{n}</b> playlist', other: '<b>{n}</b> playlists' },
  },
  state: {
    missing: 'No rekordbox library on this computer',
    missingText: 'This page shows the library of rekordbox 6 or 7 as rekordbox keeps it. DJ HQ only reads it.',
    none: 'Your rekordbox library has no playlists yet',
    noneText: 'Playlists you make in rekordbox show up here.',
  },
  note: {
    cloud: 'This library uses Cloud Library Sync. DJ HQ will only show it.',
    partial: 'This rekordbox keeps part of its library differently: {list}',
  },
  tree: {
    label: 'Folders and playlists',
    fold: 'Fold {name}',
    unfold: 'Unfold {name}',
    smart: 'Intelligent',
    special: 'Special',
    other: 'Other',
    empty: 'Empty',
  },
  tags: {
    title: 'My Tag',
    none: 'No My Tag in this library',
    values: { one: '{n} track', other: '{n} tracks' },
  },
  pick: 'Choose a playlist on the left to see its tracks.',
  list: {
    reading: 'Reading the playlist…',
    empty: 'This playlist has no tracks',
    more: 'Showing the first {n} tracks',
    tracks: { one: '{n} track', other: '{n} tracks' },
  },
  col: { no: '#', title: 'Title', artist: 'Artist', bpm: 'BPM', key: 'Key', file: 'DJ HQ file' },
  file: { none: 'Not in your collection', gone: 'File missing' },
  folder: {
    inside: 'Inside this folder',
    empty: 'This folder is empty',
    items: { one: '{n} item', other: '{n} items' },
    open: 'Open {name}',
  },
  rules: {
    all: 'Tracks that match all of these rules',
    any: 'Tracks that match any of these rules',
    none: 'These rules hold no conditions',
    unreadable: 'DJ HQ can’t read these rules',
    note: 'rekordbox works out which tracks match; DJ HQ only shows the rules.',
    and: 'and',
    tagGone: 'a My Tag that is gone',
    noColor: 'no colour',
    stars: { one: '{n} star', other: '{n} stars' },
    lastDays: { one: '{n} day', other: '{n} days' },
    lastMonths: { one: '{n} month', other: '{n} months' },
    unknownOp: 'operator {n}',
  },
  prop: {
    title: 'Title', artist: 'Artist', album: 'Album', genre: 'Genre', label: 'Label', remixer: 'Remixer', composer: 'Composer',
    comments: 'Comments', key: 'Key', bpm: 'BPM', rating: 'Rating', duration: 'Time', time: 'Time', bitrate: 'Bit rate', year: 'Year',
    mytag: 'My Tag', grouping: 'Colour', stockdate: 'Date added', datecreated: 'Date created',
  },
  op: {
    1: 'is', 2: 'is not', 3: 'is more than', 4: 'is less than', 5: 'is between', 6: 'is in the last', 7: 'is not in the last',
    8: 'contains', 9: 'doesn’t contain', 10: 'starts with', 11: 'ends with',
  },
});
I18N.add('en', 'app', { nav: { rblib: 'rekordbox' } });
