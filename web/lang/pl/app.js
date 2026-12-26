/* DJ HQ strings: app, Polish. Owner: job A. */
I18N.add('pl', 'app', {
  // sidebar navigation (page names; other pages may use these)
  nav: {
    all: 'Wszystkie utwory',
    missing: 'Brakujące',
    have: 'Mam',
    discover: 'Discover',
    likes: 'Twoje polubienia',
    new: 'Nowe',
    inbox: 'Pobrane',
    proposals: 'Propozycje',
    extras: 'Spoza playlisty',
    prepare: 'Przygotuj',
  },

  // the library card at the top of the sidebar
  lib: {
    select: 'Playlista',
    scope: 'Pokaż',
    scopePl: 'Playlista',
    all: 'Cała kolekcja',
    allSub: { one: '{n} plik w kolekcji', few: '{n} pliki w kolekcji', many: '{n} plików w kolekcji', other: '{n} pliku w kolekcji' },
    switch: 'Przełącz playlistę',
    haveOf: '{have} z {n} w twoim folderze',
    notFetched: 'Playlista nie jest jeszcze wczytana',
    dirMore: '{dir} + jeszcze {n}',
    withSubfolders: '(z podfolderami)',
    adding: 'Dodawanie playlisty i wczytywanie jej utworów…',
    connected: 'Podłączono playlistę',
    added: 'Dodano playlistę',
    known: 'Ta playlista jest już w DJ HQ',
    addFailed: 'Nie udało się dodać playlisty: {msg}',
    readingFolders: 'Czytanie folderów z muzyką',
    notAdded: 'Nie dodano playlisty: {msg}',
    fixLink: 'Popraw link',
    removeTitle: 'Usunąć „{name}”?',
    removeTitleAnon: 'Usunąć tę playlistę?',
    removeBody: 'Playlista zostanie usunięta tylko z DJ HQ. Na SoundCloud nic się nie zmieni, a twoje pliki z muzyką zostaną dokładnie tam, gdzie są.',
    removeLink: 'Link: {link}',
    removeMatches: 'Pliki dopasowane ręcznie do utworów, które są tylko na tej playliście, stracą to dopasowanie.',
    removeSync: 'Synchronizacja jest włączona, więc playlista zniknie też z twoich pozostałych komputerów.',
    removed: 'Usunięto playlistę',
    rescanned: 'Ponownie przeskanowano foldery',
    add: 'Dodaj playlistę',
    addHint: 'Połącz kolejną playlistę z SoundCloud, YouTube, TIDAL albo Apple Music z kolekcją',
    options: 'Więcej',
  },

  // no collection folder yet (the whole collection)
  empty: {
    noRoots: 'Dodaj folder z muzyką, żeby zacząć.',
    addRoot: 'Dodaj folder z muzyką',
  },

  // the library menu (⋯ in the sidebar)
  libMenu: {
    discover: 'Discover: słuchaj i dodawaj',
    rescan: 'Przeskanuj ponownie foldery z muzyką',
    exportXml: 'Eksportuj plik XML rekordbox…',
    checkUpdates: 'Sprawdź aktualizacje…',
    thisVersion: 'Twoja wersja: DJ HQ {version}',
    settings: 'Ustawienia…',
  },

  // the window before the data arrives
  boot: {
    loading: 'Wczytywanie biblioteki…',
  },

  // what DJ HQ knows about the active playlist: the sidebar's status line, the narrow window's strip, the popover
  fresh: {
    title: 'Stan playlisty',
    linkMissing: 'Brak linku do playlisty.',
    fetching: 'Pobieranie playlisty…',
    failed: 'Nie udało się pobrać playlisty.',
    stale: 'Nie udało się odświeżyć playlisty. Wyświetlam zapisane dane.',
    never: 'Playlista czeka na pobranie.',
    saved: 'Wyświetlam zapisaną playlistę.',
    checked: 'Sprawdzono playlistę o {time}.',
    partial: 'Sprawdzono o {time}. Nieodczytane utwory: {n}.',
    lastChecked: 'Ostatnie sprawdzenie: {time}.',
    shortFailed: 'Błąd odświeżania',
    shortUnread: 'Nieodczytane utwory: {n}',
    fetch: 'Pobierz playlistę',
    folders: { one: 'Folder kolekcji', few: 'Foldery kolekcji', many: 'Foldery kolekcji', other: 'Foldery kolekcji' },
  },

  // the refresh toasts
  status: {
    unreadable: {
      one: 'nie udało się odczytać {n} utworu',
      few: 'nie udało się odczytać {n} utworów',
      many: 'nie udało się odczytać {n} utworów',
    },
    cut: { one: '{service} pokazuje tylko pierwszy utwór', few: '{service} pokazuje tylko pierwsze {n} utwory', many: '{service} pokazuje tylko pierwsze {n} utworów' },
    diff: 'nowe: {added}, usunięte: {removed}',
    refreshed: 'Odświeżono playlistę i folder',
    refreshedDiff: 'Odświeżono playlistę i folder · {diff}',
    updated: 'Zaktualizowano playlistę: {diff}',
    fetchFailed: 'Nie udało się wczytać playlisty: {msg}',
    reavailable: 'Z powrotem na stronie Brakujące (pojawił się link): {names}',
    reavailableMore: 'Z powrotem na stronie Brakujące (pojawił się link): {names} i jeszcze {n}',
  },

  // Kolejka: ikona zadań w nagłówku i lista bieżących oraz ostatnich zadań
  queue: {
    title: 'Zadania',
    empty: 'Nic jeszcze nie działało. Pobieranie, zapis tagów, okładki i konwersje pojawią się tutaj.',
    clear: 'Wyczyść zakończone',
    running: 'W toku',
    nRunning: { one: '{n} zadanie w toku', few: '{n} zadania w toku', many: '{n} zadań w toku' },
    allDone: 'Wszystkie zadania zakończone',
    dismiss: 'Usuń z listy',
    someFailed: 'Jedno z zadań się nie udało. Kliknij, aby zobaczyć które',
    done: 'Gotowe',
    failed: 'Nie udało się: {msg}',
    noFile: 'nie przyszedł żaden plik, otwarto w przeglądarce',
    download: 'Pobieranie: {name}',
    tags: 'Zapis tagów: {lib}',
    art: 'Dodawanie okładek: {lib}',
    aiff: 'Konwersja plików WAV do AIFF',
    convert: 'Konwersja plików dla odtwarzaczy',
    restore: 'Przywracanie oryginalnych plików',
    lib: 'playlista',
    bandcamp: 'Szukanie linków do utworów',
    linkMiss: 'Nic nowego',
    bandcampFound: { one: 'znaleziono {n} utwór', few: 'znaleziono {n} utwory', many: 'znaleziono {n} utworów' },
    bandcampStopped: '{name}: przerwa w szukaniu. DJ HQ dokończy później.',
    noFileBulk: 'nie przyszedł żaden plik',
    saved: 'Zapisano',
    noFileShort: 'Brak pliku',
    retry: 'Ponów',
    retryTip: 'Spróbuj pobrać jeszcze raz',
    retryAll: 'Ponów wszystkie nieudane',
    retryAllTip: 'Spróbuj jeszcze raz pobrać każdy utwór, dla którego nie przyszedł plik',
    openBrowser: 'Otwórz w przeglądarce',
    openBrowserTip: 'Otwórz link Free DL w przeglądarce',
    showItems: 'Pokaż każdy utwór',
    hideItems: 'Ukryj utwory',
    nDone: 'gotowe: {n}',
    nMiss: 'brak: {n}',
    nFailed: 'nieudane: {n}',
    nRunning: 'w toku: {n}',
  },

  // the link search's card
  bc: {
    title: 'Szukam linków: {n} z {total}',
    hide: 'Ukryj, szukanie trwa dalej',
    end: 'Koniec szukania linków: {found}',
  },

  // niebieski przycisk Free DL: link, który aplikacja pobiera sama
  freedl: {
    saved: 'Pobrano: {name}',
    noFile: 'Nie przyszedł żaden plik. Strona otwiera się w przeglądarce',
    noFileDirect: 'Nie przyszedł żaden plik (może być prywatny albo usunięty). Strona otwiera się w przeglądarce',
    failed: 'Nie udało się pobrać za darmo: {msg}',
  },

  // the page head
  head: {
    search: 'Szukaj utworu…',
    refreshing: 'Odświeżanie…',
    refreshHint: 'Wczytaj playlistę z SoundCloud jeszcze raz i ponownie przeskanuj folder z muzyką (DJ HQ robi to też automatycznie co 15 minut)',
    guide: 'Przewodnik po tej stronie',
    guideHint: 'Przewodnik po tej stronie (?)',
    settings: 'Ustawienia',
    backTo: 'Wróć: {page}',
    noData: 'Nie ma jeszcze danych playlisty',
    fetchFailed: 'Nie udało się wczytać playlisty: <b>{msg}</b>',
  },

  theme: {
    btnSystem: 'Wygląd: jak w systemie',
    btnLight: 'Wygląd: jasny',
    btnDark: 'Wygląd: ciemny',
    followSystem: 'Jak w systemie',
  },

  // updates from GitHub
  scOff: {
    note: 'SoundCloud jest wyłączony. Playlisty pokazują ostatni zapisany stan i nie są odświeżane. Możesz go włączyć w Ustawieniach, w grupie Integracje.',
    open: 'Otwórz Ustawienia',
  },

  update: {
    ghStatus: 'GitHub odpowiedział kodem {status}',
    noRelease: 'nie znaleziono żadnego wydania',
    upToDate: 'Masz najnowszą wersję: DJ HQ {version}',
    available: 'Dostępna jest nowa wersja: DJ HQ {version}',
    failed: 'Nie udało się sprawdzić aktualizacji: {msg}',
    isOut: '<b>Jest nowa wersja: DJ HQ {version}</b>',
    directText: 'Pobierz ją i zainstaluj w miejsce obecnej wersji. Twoje playlisty i ustawienia zostaną zachowane.',
    pageText: 'Zobacz, co się zmieniło, i pobierz nową wersję z GitHub.',
    download: 'Pobierz {version}',
    get: 'Pobierz DJ HQ {version}',
    see: 'Zobacz DJ HQ {version}',
    install: 'Zainstaluj DJ HQ {version}',
    openPage: 'Otwórz stronę wydania',
    downloading: 'Pobieranie: {percent}%',
    readyText: 'Pobrana. Uruchom ponownie, żeby zainstalować ją teraz, albo zainstaluje się, gdy zamkniesz DJ HQ. Twoje playlisty i ustawienia zostaną zachowane.',
    restart: 'Uruchom ponownie i zainstaluj',
    title: 'Aktualizacja DJ HQ',
    short: 'Aktualizacja {version}',
    later: 'Później',
    checkFailed: 'Nie udało się sprawdzić aktualizacji.',
    restarting: 'Uruchamiam ponownie, żeby zainstalować aktualizację…',
  },

  // copying to the clipboard
  copy: {
    nothing: 'Nie ma nic do skopiowania',
    noClipboard: 'Schowek nie jest tu dostępny',
    failed: 'Nie udało się skopiować: {msg}',
  },

  // data safety notices on top of every page
  safety: {
    folderMissing: '<b>Folder kolekcji jest niedostępny:</b> <b>{dir}</b>. Podłącz dysk, poczekaj, aż folder w chmurze się zsynchronizuje, albo przywróć folder tam, gdzie był. Do tego czasu jego utwory są pokazywane jako brakujące, a twoje dopasowania i oznaczenia „nowe” zostają zachowane.',
    folderUnreadable: '<b>DJ HQ nie ma dostępu do folderu kolekcji:</b> <b>{dir}</b>. Zezwól na dostęp (na Macu: Ustawienia systemowe > Prywatność i ochrona > Pliki i foldery), a potem sprawdź jeszcze raz. Do tego czasu twoje dopasowania i oznaczenia „nowe” zostają zachowane.',
    folderEmpty: '<b>W folderze kolekcji nie ma plików audio:</b> <b>{dir}</b>. Folder w chmurze mógł się jeszcze nie zsynchronizować. Twoje dopasowania i oznaczenia „nowe” zostają zachowane, dopóki pliki nie wrócą.',
    folderWaiting: '<b>Ta playlista czeka na swoje pliki z muzyką.</b> Została zaimportowana, zanim skopiowano tu muzykę. Skopiuj pliki do folderów kolekcji. Każde dopasowanie zostaje zachowane i trafi do swojego pliku, gdy ten się pojawi. Gdy kopiowanie się skończy, daj znać, a dopasowania, których pliku nadal nie ma, zostaną usunięte.',
    filesReady: 'Kopiowanie zakończone',
    filesReadyHint: 'Usuń dopasowania, których pliku nadal nie ma w folderze',
    filesReadyTitle: 'Czy kopiowanie muzyki jest zakończone?',
    filesReadyBody: 'Dopasowania plików, których nadal nie ma w folderach kolekcji, zostaną usunięte, tak jak przy każdym pliku, który zniknął. Pliki, które pojawią się później, zostaną ponownie dopasowane przez DJ HQ albo przez ciebie.',
    filesReadyOk: 'Tak, zakończone',
    filesReadyDone: 'Kopiowanie muzyki zakończone',
    linkMissing: '<b>Ta playlista nie ma jeszcze linku SoundCloud.</b> Została zaimportowana bez niego, więc nie jest sprawdzana pod kątem zmian. Wszystko inne działa na liście utworów z pliku.',
    rescanned: 'Ponownie przeskanowano foldery · ta playlista nie ma jeszcze linku SoundCloud',
    lookAgain: 'Sprawdź ponownie',
    lookAgainHint: 'Przeskanuj ponownie foldery kolekcji',
    folderGoneTitle: 'Nie ma folderu kolekcji',
    folderGoneBody: 'DJ HQ nie może znaleźć <b>{dir}</b>. Jeśli folder został przeniesiony albo zmieniono jego nazwę, wskaż, gdzie jest teraz. Twoje dopasowania i poprawki zostają w obu przypadkach.',
    folderGoneLater: 'Zostaw na później',
    folderGoneFind: 'Wskaż folder…',
    folderMoved: 'Folder przeniesiony…',
    folderMovedHint: 'Otwórz Ustawienia i dodaj folder z nowego miejsca',
    stateMoved: '<b>Nie udało się odczytać zapisanych danych DJ HQ, więc aplikacja zaczęła od nowa.</b> Stary plik pozostaje nietknięty: <b>{file}</b>.',
    stateKept: '<b>Nie udało się odczytać zapisanych danych DJ HQ.</b> Plik pozostaje nietknięty (<b>{file}</b>) i nic go nie nadpisze, więc zmiany wprowadzone teraz przepadną po zamknięciu aplikacji.',
    stateNewer: '<b>Te dane zapisała nowsza wersja DJ HQ.</b> Ta wersja niczego nie zapisuje, więc zmiany wprowadzone teraz przepadną po zamknięciu aplikacji. Zaktualizuj DJ HQ, aby pracować dalej.',
    stateImportFailed: '<b>Nie udało się przenieść zapisanych danych DJ HQ do nowej bazy danych.</b> Nic nie zostało zmienione: dane nadal są w pliku <b>{file}</b>. Zmiany wprowadzone teraz przepadną po zamknięciu aplikacji.',
    stateStoreFailed: '<b>DJ HQ nie może zapisywać do swojej bazy danych ({file}), więc nic nie jest zapisywane.</b> Zmiany wprowadzone teraz przepadną po zamknięciu aplikacji. Sprawdź, czy w folderze danych i w tym pliku można zapisywać, a potem uruchom DJ HQ ponownie.',
    stateDbReplaced: '<b>Nie udało się odczytać bazy danych DJ HQ,</b> więc została przeniesiona do pliku <b>{file}</b>, a zamiast niej wczytano plik state.json znaleziony w folderze danych (teraz zachowany jako <b>{from}</b>). Ten plik może być starszy niż twoje ostatnie zmiany.',
    stateJsonIgnored: '<b>Plik state.json w folderze danych nie jest używany:</b> <b>{file}</b>. Został zapisany już po przeniesieniu danych DJ HQ do bazy danych (djhq.db), na przykład przez starszą wersję DJ HQ, a DJ HQ dalej używa bazy danych. Aby zamiast niej użyć tego pliku: zamknij DJ HQ, przenieś djhq.db poza folder danych i uruchom DJ HQ ponownie. Aby zostawić wszystko tak, jak jest, przenieś ten plik poza folder danych.',
  },
});
