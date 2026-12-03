/* DJ HQ strings: the Keys page (pages/keys.js) and its setting, English (the source). */
I18N.add('en', 'keys', {
  sub: {
    loading: 'Reading the collection and rekordbox…',
    failed: 'The list could not be read',
    files: { one: '<b>{n}</b> file', other: '<b>{n}</b> files' },
    rb: '<b>{n}</b> analysed by rekordbox',
    noRb: 'rekordbox’s analysis can’t be read on this computer',
    differ: '<b>{n}</b> with another key in rekordbox',
  },
  failed: 'The list could not be read',
  reloadTip: 'Read the collection and rekordbox’s analysis again',
  search: 'Search the collection…',
  listLabel: 'Files',
  more: '{n} more: search to narrow the list',
  emptyTitle: 'No files here',
  emptyText: 'Choose another filter above.',
  state: {
    all: 'All', allTip: 'Every file in the collection',
    nokey: 'No key', nokeyTip: 'Files whose tag has no key',
    differ: 'Not as rekordbox', differTip: 'The key in the tag is not the one rekordbox found',
    rb: 'Analysed', rbTip: 'Files rekordbox has analysed: check its key by ear',
    norb: 'Not in rekordbox', norbTip: 'Files rekordbox has no key for',
  },
  tagTip: 'The key in the file’s tag',
  noTagTip: 'The file’s tag has no key',
  rbTip: 'The key rekordbox found',
  pickTitle: 'Choose a track from the list',
  pickText: 'It plays here, and the piano below goes to its key.',
  prevTrack: 'Previous track in the list', nextTrack: 'Next track in the list',
  back: 'Back 10 s (←)',
  fwd: 'Forward 10 s (→)',
  loop: 'Loop 8 s',
  loopTip: 'Play the next 8 seconds over and over while you find the notes',
  wave: { loading: 'Drawing the waveform…', failed: 'No waveform: {msg}' },
  cmp: {
    tag: 'In the tag', rb: 'rekordbox', ear: 'On the piano',
    none: 'No key', rbNone: 'Not analysed', rbOff: 'Can’t be read',
    useRb: 'Write this one', inTag: 'Already in the tag',
    camelotTip: 'Camelot code: the number is a place on the wheel of keys, A is a sad (minor) key, B a happy (major) one. Tracks with the same or a neighbouring number (8A, 7A, 9A, 8B) mix well together.',
    write: 'Write {key}', writeTip: '{key} goes into the file’s tag. The audio stays as it is, and Undo puts the old key back.',
    cantWrite: 'DJ HQ writes keys into WAV, AIFF and MP3 files, not {ext}',
  },
  saved: 'Key {key} written: {file}',
  same: 'The tag says {key} already',
  piano: { octave: 'Octave', sustain: 'Sustain', sustainTip: 'Notes keep ringing after you let go',
    drone: 'Hold note', droneTip: 'The piano plays the chosen home note without stopping until you turn it off, and you listen to it with the track. If it fits, it blends in and sounds calm. If not, it clashes.',
    names: 'Names', volume: 'Piano volume' },
  names: {
    pl: 'Cis / H', plTip: 'Polish: C D E F G A H, Cis / Des, B for B flat',
    us: 'C♯ / B', usTip: 'English: C D E F G A B, C♯ / D♭',
    hybrid: 'Cis / B', hybridTip: 'Mixed: English letters (B), Polish sharps and flats (Fis, Des, Bes)',
    both: 'Both', bothTip: 'Polish names with the English ones under them',
  },
  wstyle: { label: 'Waveform', tip: 'How the waveform looks, as in rekordbox', '3band': '3 bands', rgb: 'RGB', blue: 'Blue' },
  ninfo: {
    btn: 'Why do notes have different names?',
    text: 'Notes are seven letters: <b>C D E F G A B</b>. The black keys sit between them and have no letters of their own: they are named after a neighbour.'
      + '<br><br>A <b>sharp</b> (♯) is half a step up, a <b>flat</b> (♭) half a step down. So one black key has two names, <b>C♯</b> = <b>D♭</b>: they sound exactly the same. In Polish (and German) the sign becomes an ending: <b>Cis</b> is C♯, <b>Des</b> is D♭.'
      + '<br><br>The trap: in Polish the note <b>B</b> is called <b>H</b>, and a Polish <b>B</b> is the black key below it (<b>B♭</b>). So a Polish “B-dur” is B♭ major, not B major.'
      + '<br><br><b>Cis / H</b>: Polish names. <b>C♯ / B</b>: English, as in rekordbox and Mixed In Key. <b>Cis / B</b>: English letters with Polish endings (Bes is B♭). <b>Both</b>: the Polish name with the English one under it. This only changes the labels in DJ HQ; the key in the tag is written in the format chosen in Settings (like 8A).',
  },
  legend: { prima: 'home note', triad: 'its chord', out: 'not in the key', marked: 'marked by you' },
  step1: { title: '1. Find the home note', hint: 'Every track circles around one note it keeps coming back to. Turn on Hold note (Q) and click the notes below (or [ ]) until one blends with the track and sounds calm. The musical term is the root.' },
  step2: { title: '2. Happy or sad?', hint: 'The same home note can make a happy key or a sad one. Click both and listen with the track: which one sounds more like it? The terms are major (happy) and minor (sad).', compare: 'Play both, one after the other' },
  step3: { title: '3. The notes of this key', play: 'Play them in a row', cadence: 'Play the usual chords', chordTip: 'Play this chord: three notes of the key at once', pattern: '{key}: these 7 notes fit the track, the others will clash. The term is the scale.' },
  mood: { dur: 'happy', moll: 'sad', dim: 'tense' },
  marks: {
    title: 'Not sure? Mark the notes that fit',
    hint: 'Play the piano along with the track and press M (or click the note below) on every note that sounds right. On the right you see the keys that hold all of them.',
    clear: 'Clear marks', none: 'No notes marked yet.', closest: 'No key holds all {n}; the closest:',
  },
  help: '<div><b>A … \'</b> white keys</div><div><b>W E T Y U O P</b> black keys</div><div><b>Z / X</b> octave down / up</div><div><b>Tab</b> sustain</div><div><b>Q</b> hold the home note</div><div><b>[ ]</b> previous / next home note</div><div><b>Enter</b> the last note played becomes the home note</div><div><b>M</b> mark the last note played</div><div><b>1 / 2</b> hear happy / sad</div><div><b>Space</b> play / pause the track</div><div><b>← →</b> 10 s back / forward</div>',
});
I18N.add('en', 'app', { nav: { keys: 'Track analysis' } });
I18N.add('en', 'settings', {
  keys: {
    title: 'Keys',
    text: 'How Track analysis writes a key into a file’s tag, names the notes and draws the waveform. rekordbox and Mixed In Key read all three formats.',
    format: 'Key format in tags',
    formats: { camelot: 'Camelot (8A)', musical: 'Musical (Am, F#m)', openkey: 'Open Key (1m)' },
    names: 'Note names',
    nameOpts: { pl: 'Polish (H, Cis, Des)', us: 'English (B, C♯, D♭)', hybrid: 'Mixed (B, Fis, Des, Bes)', both: 'Polish and English' },
    saved: 'Saved',
  },
});
I18N.add('en', 'common', {
  undoShort: { key: 'Undo key', key_off: 'Undo key' },
  history: { kind: { key: 'Key written: {key}', key_off: 'Key taken out of the tag' } },
});
I18N.add('en', 'err', {
  key_file_gone: '{name} is no longer in the collection',
  key_format_unsupported: 'DJ HQ writes keys into WAV, AIFF and MP3 files, not {ext}',
  key_unreadable: '“{key}” is not a key DJ HQ can read',
  key_not_written: 'the key did not come out in the file’s tag, so the file was left as it was',
  undo_key_changed: 'the key of {name} was changed since, so it stays',
  peaks_failed: 'the file’s audio could not be read',
});
