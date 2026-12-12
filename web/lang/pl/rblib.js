/* Teksty DJ HQ: strona rekordbox (pages/rblib.js), biblioteka tak, jak trzyma ją rekordbox, polski. */
I18N.add('pl', 'rblib', {
  readAgain: 'Wczytaj ponownie',
  readAgainTip: 'Wczytaj bibliotekę rekordboxa jeszcze raz',
  loading: 'Wczytuję bibliotekę rekordboxa…',
  sub: {
    live: 'Wczytane z rekordboxa przed chwilą',
    copy: 'Wczytane z kopii DJ HQ z {when}',
    playlists: { one: '<b>{n}</b> playlista', few: '<b>{n}</b> playlisty', many: '<b>{n}</b> playlist', other: '<b>{n}</b> playlisty' },
  },
  state: {
    missing: 'Na tym komputerze nie ma biblioteki rekordboxa',
    missingText: 'Ta strona pokazuje bibliotekę rekordboxa 6 lub 7 tak, jak ją trzyma rekordbox. DJ HQ tylko ją czyta.',
    none: 'Twoja biblioteka rekordboxa nie ma jeszcze playlist',
    noneText: 'Playlisty, które zrobisz w rekordboxie, pojawią się tutaj.',
  },
  note: {
    cloud: 'Ta biblioteka używa Cloud Library Sync. DJ HQ tylko ją pokazuje.',
    partial: 'Ten rekordbox trzyma część biblioteki inaczej: {list}',
  },
  tree: {
    label: 'Foldery i playlisty',
    fold: 'Zwiń: {name}',
    unfold: 'Rozwiń: {name}',
    smart: 'Inteligentna',
    special: 'Specjalna',
    other: 'Inna',
    empty: 'Pusta',
  },
  tags: {
    title: 'My Tag',
    none: 'Ta biblioteka nie ma My Tag',
    values: { one: '{n} utwór', few: '{n} utwory', many: '{n} utworów', other: '{n} utworu' },
  },
  pick: 'Wybierz playlistę po lewej, żeby zobaczyć jej utwory.',
  list: {
    reading: 'Wczytuję playlistę…',
    empty: 'Ta playlista nie ma utworów',
    more: 'Pokazuję pierwsze {n} utworów',
    tracks: { one: '{n} utwór', few: '{n} utwory', many: '{n} utworów', other: '{n} utworu' },
  },
  col: { no: '#', title: 'Tytuł', artist: 'Artysta', bpm: 'BPM', key: 'Tonacja', file: 'Plik w DJ HQ' },
  file: { none: 'Nie ma go w Twojej kolekcji', gone: 'Brak pliku' },
  folder: {
    inside: 'W tym folderze',
    empty: 'Ten folder jest pusty',
    items: { one: '{n} pozycja', few: '{n} pozycje', many: '{n} pozycji', other: '{n} pozycji' },
    open: 'Otwórz: {name}',
  },
  rules: {
    all: 'Utwory, które pasują do wszystkich tych reguł',
    any: 'Utwory, które pasują do którejkolwiek z tych reguł',
    none: 'Te reguły nie mają warunków',
    unreadable: 'DJ HQ nie potrafi odczytać tych reguł',
    note: 'Które utwory pasują, liczy rekordbox; DJ HQ pokazuje tylko reguły.',
    and: 'a',
    tagGone: 'My Tag, którego już nie ma',
    noColor: 'brak koloru',
    stars: { one: '{n} gwiazdka', few: '{n} gwiazdki', many: '{n} gwiazdek', other: '{n} gwiazdki' },
    lastDays: { one: '{n} dzień', few: '{n} dni', many: '{n} dni', other: '{n} dnia' },
    lastMonths: { one: '{n} miesiąc', few: '{n} miesiące', many: '{n} miesięcy', other: '{n} miesiąca' },
    unknownOp: 'operator {n}',
  },
  prop: {
    title: 'Tytuł', artist: 'Artysta', album: 'Album', genre: 'Gatunek', label: 'Wytwórnia', remixer: 'Remikser', composer: 'Kompozytor',
    comments: 'Komentarz', key: 'Tonacja', bpm: 'BPM', rating: 'Ocena', duration: 'Czas', time: 'Czas', bitrate: 'Przepływność', year: 'Rok',
    mytag: 'My Tag', grouping: 'Kolor', stockdate: 'Data dodania', datecreated: 'Data utworzenia',
  },
  op: {
    1: 'jest', 2: 'nie jest', 3: 'więcej niż', 4: 'mniej niż', 5: 'jest między', 6: 'jest z ostatnich', 7: 'nie jest z ostatnich',
    8: 'zawiera', 9: 'nie zawiera', 10: 'zaczyna się od', 11: 'kończy się na',
  },
});
I18N.add('pl', 'app', { nav: { rblib: 'rekordbox' } });
