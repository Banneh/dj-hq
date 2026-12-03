/* DJ HQ strings: the Keys page (pages/keys.js) and its setting, Polish. */
I18N.add('pl', 'keys', {
  sub: {
    loading: 'Czytam kolekcję i rekordboxa…',
    failed: 'Nie udało się odczytać listy',
    files: { one: '<b>{n}</b> plik', few: '<b>{n}</b> pliki', many: '<b>{n}</b> plików', other: '<b>{n}</b> pliku' },
    rb: '<b>{n}</b> przeanalizowanych przez rekordboxa',
    noRb: 'na tym komputerze nie da się odczytać analizy rekordboxa',
    differ: '<b>{n}</b> z innym kluczem w rekordboxie',
  },
  failed: 'Nie udało się odczytać listy',
  reloadTip: 'Przeczytaj ponownie kolekcję i analizę rekordboxa',
  search: 'Szukaj w kolekcji…',
  listLabel: 'Pliki',
  more: 'Jeszcze {n}: zawęź listę wyszukiwaniem',
  emptyTitle: 'Brak plików',
  emptyText: 'Wybierz inny filtr powyżej.',
  state: {
    all: 'Wszystkie', allTip: 'Wszystkie pliki z kolekcji',
    nokey: 'Bez klucza', nokeyTip: 'Pliki bez klucza w tagu',
    differ: 'Inny niż w rekordboxie', differTip: 'Klucz w tagu różni się od tego, który znalazł rekordbox',
    rb: 'Przeanalizowane', rbTip: 'Pliki przeanalizowane przez rekordboxa: sprawdź jego klucz na słuch',
    norb: 'Poza rekordboxem', norbTip: 'Pliki, dla których rekordbox nie ma klucza',
  },
  tagTip: 'Klucz w tagu pliku',
  noTagTip: 'Tag pliku nie ma klucza',
  rbTip: 'Klucz znaleziony przez rekordboxa',
  pickTitle: 'Wybierz utwór z listy obok',
  pickText: 'Zagra tutaj, a pianino poniżej ustawi się na jego klucz.',
  prevTrack: 'Poprzedni utwór z listy', nextTrack: 'Następny utwór z listy',
  back: '10 s wstecz (←)',
  fwd: '10 s naprzód (→)',
  loop: 'Pętla 8 s',
  loopTip: 'Odtwarzaj w kółko kolejne 8 sekund, kiedy szukasz nut',
  wave: { loading: 'Rysuję waveform…', failed: 'Brak waveformu: {msg}' },
  cmp: {
    tag: 'W tagu', rb: 'rekordbox', ear: 'Na pianinie',
    none: 'Brak klucza', rbNone: 'Nie przeanalizowano', rbOff: 'Nie da się odczytać',
    useRb: 'Zapisz ten', inTag: 'Już jest w tagu',
    camelotTip: 'Zapis Camelot: liczba to miejsce na kole kluczy, A to klucz smutny (moll), B wesoły (dur). Utwory z tą samą liczbą albo sąsiednią (np. 8A, 7A, 9A, 8B) dobrze się ze sobą miksują.',
    write: 'Zapisz {key}', writeTip: '{key} trafi do tagu pliku. Dźwięk zostaje bez zmian, a Cofnij przywraca poprzedni klucz.',
    cantWrite: 'DJ HQ zapisuje klucze w plikach WAV, AIFF i MP3, nie w {ext}',
  },
  saved: 'Zapisano klucz {key}: {file}',
  same: 'Tag ma już {key}',
  piano: { octave: 'Oktawa', sustain: 'Pedał', sustainTip: 'Dźwięk brzmi dalej po puszczeniu klawisza',
    drone: 'Trzymaj nutę', droneTip: 'Pianino gra wybraną nutę „domową” bez przerwy, dopóki tego nie wyłączysz, a ty słuchasz jej razem z utworem. Jeśli pasuje, zlewa się z muzyką i brzmi spokojnie. Jeśli nie, zgrzyta.',
    names: 'Nazwy', volume: 'Głośność pianina' },
  names: {
    pl: 'Cis / H', plTip: 'Polskie: C D E F G A H, Cis / Des, B to H z bemolem',
    us: 'C♯ / B', usTip: 'Angielskie: C D E F G A B, C♯ / D♭',
    hybrid: 'Cis / B', hybridTip: 'Hybryda: litery angielskie (B), polskie krzyżyki i bemole (Fis, Des, Bes)',
    both: 'Obie', bothTip: 'Polskie nazwy, a pod nimi angielskie',
  },
  wstyle: { label: 'Waveform', tip: 'Wygląd waveformu, jak w rekordboxie', '3band': '3 pasma', rgb: 'RGB', blue: 'Niebieski' },
  ninfo: {
    btn: 'Skąd różne nazwy nut?',
    text: 'Nuty to siedem liter: <b>C D E F G A H</b> (po angielsku <b>C D E F G A B</b>). Czarne klawisze leżą między nimi i nie mają własnych liter: nazywa się je od sąsiada.'
      + '<br><br><b>Krzyżyk</b> to pół kroku w górę, <b>bemol</b> pół kroku w dół. Po polsku dodaje się końcówkę: <b>Cis</b> (C z krzyżykiem), <b>Des</b> (D z bemolem). Po angielsku znak: <b>C♯</b>, <b>D♭</b>. Ten sam czarny klawisz ma więc dwie nazwy, np. Cis = Des = C♯ = D♭: brzmi identycznie.'
      + '<br><br>Pułapka: polskie <b>H</b> to angielskie <b>B</b>, a polskie <b>B</b> to czarny klawisz pod nim (angielskie <b>B♭</b>). Dlatego „B-dur” u polskiego muzyka i „B major” w rekordboxie to dwa różne klucze.'
      + '<br><br><b>Cis / H</b>: po polsku. <b>C♯ / B</b>: po angielsku, jak w rekordboxie i Mixed In Key. <b>Cis / B</b>: litery angielskie, końcówki polskie (B to H, Bes to B♭). <b>Obie</b>: polska nazwa, a pod nią angielska. To zmienia tylko podpisy w DJ HQ; klucz w tagu zapisuje się w formacie z Ustawień (np. 8A).',
  },
  legend: { prima: 'nuta „domowa”', triad: 'jej akord', out: 'nie pasuje do klucza', marked: 'oznaczone przez ciebie' },
  step1: { title: '1. Znajdź nutę „domową”', hint: 'Każdy utwór krąży wokół jednej nuty, do której „wraca”. Włącz „Trzymaj nutę” (Q) i klikaj kolejne nuty poniżej (albo [ ]), aż któraś zleje się z utworem i zabrzmi spokojnie. Fachowo: prima.' },
  step2: { title: '2. Wesoło czy smutno?', hint: 'Ta sama nuta „domowa” może dać klucz wesoły albo smutny. Kliknij oba i posłuchaj z utworem: który brzmi bardziej jak on? Fachowo: dur (wesoły) i moll (smutny).', compare: 'Zagraj oba po kolei' },
  step3: { title: '3. Nuty tego klucza', play: 'Zagraj je po kolei', cadence: 'Zagraj typowe akordy', chordTip: 'Zagraj ten akord: trzy nuty klucza naraz', pattern: '{key}: te 7 nut pasuje do utworu, pozostałe będą zgrzytać. Fachowo: gama.' },
  mood: { dur: 'wesoły', moll: 'smutny', dim: 'napięty' },
  marks: {
    title: 'Nie wiesz? Oznacz nuty, które pasują',
    hint: 'Graj na pianinie razem z utworem i przy każdej nucie, która brzmi dobrze, naciśnij M (albo kliknij ją poniżej). Po prawej zobaczysz klucze, w których są wszystkie te nuty.',
    clear: 'Wyczyść', none: 'Nie oznaczono jeszcze żadnej nuty.', closest: 'Żaden klucz nie ma wszystkich {n}; najbliższe:',
  },
  help: '<div><b>A … \'</b> białe klawisze</div><div><b>W E T Y U O P</b> czarne klawisze</div><div><b>Z / X</b> oktawa niżej / wyżej</div><div><b>Tab</b> pedał</div><div><b>Q</b> trzymaj nutę „domową”</div><div><b>[ ]</b> poprzednia / następna nuta „domowa”</div><div><b>Enter</b> ostatnio zagrana nuta staje się „domową”</div><div><b>M</b> oznacz ostatnio zagraną nutę</div><div><b>1 / 2</b> posłuchaj: wesoło / smutno</div><div><b>Spacja</b> odtwarzaj / pauza</div><div><b>← →</b> 10 s wstecz / naprzód</div>',
});
I18N.add('pl', 'app', { nav: { keys: 'Analiza utworu' } });
I18N.add('pl', 'settings', {
  keys: {
    title: 'Klucze',
    text: 'Jak Analiza utworu zapisuje klucz w tagu pliku, jak nazywa nuty i jak rysuje waveform. rekordbox i Mixed In Key czytają wszystkie trzy formaty.',
    format: 'Format klucza w tagach',
    formats: { camelot: 'Camelot (8A)', musical: 'Muzyczny (Am, F#m)', openkey: 'Open Key (1m)' },
    names: 'Nazwy nut',
    nameOpts: { pl: 'Polskie (H, Cis, Des)', us: 'Angielskie (B, C♯, D♭)', hybrid: 'Hybryda (B, Fis, Des, Bes)', both: 'Polskie i angielskie' },
    saved: 'Zapisano',
  },
});
I18N.add('pl', 'common', {
  undoShort: { key: 'Cofnij klucz', key_off: 'Cofnij klucz' },
  history: { kind: { key: 'Zapisano klucz: {key}', key_off: 'Usunięto klucz z tagu' } },
});
I18N.add('pl', 'err', {
  key_file_gone: '{name} nie ma już w kolekcji',
  key_format_unsupported: 'DJ HQ zapisuje klucze w plikach WAV, AIFF i MP3, nie w {ext}',
  key_unreadable: '„{key}” to nie jest klucz, który DJ HQ potrafi odczytać',
  key_not_written: 'klucz nie trafił do tagu pliku, więc plik został bez zmian',
  undo_key_changed: 'klucz pliku {name} zmienił się w międzyczasie, więc zostaje',
  peaks_failed: 'nie udało się odczytać dźwięku pliku',
});
