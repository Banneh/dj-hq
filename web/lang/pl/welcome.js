/* DJ HQ strings: welcome, Polish. Owner: job A. */
I18N.add('pl', 'welcome', {
  connecting: 'Podłączanie i wczytywanie playlisty…',
  or: 'albo',
  tour: 'Zacznij od minutowego oprowadzania',
  feat: {
    missingTitle: 'Znajdź, czego brakuje',
    missingText: 'Brakujące utwory z linkami do darmowego pobrania lub do sklepu',
    boothTitle: 'Gotowe do grania',
    boothText: 'Zapisuje tagi i konwertuje pliki dla odtwarzaczy Pioneer',
    rbTitle: 'Do rekordbox',
    rbText: 'Eksportuje playlistę do rekordbox',
  },
  privacy: 'Wszystko zostaje na tym komputerze. Nic nie jest wysyłane.',

  // the first-run wizard: the welcome step and the buttons of every step
  wz: {
    title: 'Witaj w DJ HQ',
    lead: 'DJ HQ porządkuje twoją kolekcję muzyki i bibliotekę rekordboxa. Możesz podłączyć integracje z innymi aplikacjami.',
    start: 'Skonfiguruj DJ HQ',
    step: 'Krok {n} z {total}',
    stepRb: 'rekordbox', stepFolders: 'Foldery', stepSc: 'SoundCloud', stepBasics: 'Podstawy',
    back: 'Wstecz',
    next: 'Dalej',
    finish: 'Zacznij korzystać z DJ HQ',
  },

  // the wizard's rekordbox step
  rb: {
    title: 'rekordbox',
    found: 'DJ HQ znalazł twoją bibliotekę rekordboxa: {path}',
    moved: 'Twoja biblioteka rekordboxa jest na innym dysku: {path}. DJ HQ będzie z niej korzystać tam.',
    read: 'DJ HQ czyta z rekordboxa tonacje, BPM, cue i playlisty. Czytanie nigdy nie zmienia twojej biblioteki.',
    write: 'Aktualizuj rekordboxa razem z moimi plikami',
    writeHint: 'DJ HQ doda nowe pliki, zmieni ścieżki plików po zmianie nazwy i konwersji oraz pozwoli ci edytować playlisty. Najpierw robi kopię bazy i zapisuje tylko wtedy, gdy rekordbox jest zamknięty. Możesz to zmienić później w Ustawieniach.',
    writeWarn: 'Gdy przełącznik jest wyłączony, DJ HQ niczego nie zapisuje w rekordboksie, także cue, fraz i playlist.',
    rb5: 'DJ HQ znalazł rekordboxa 5. Współpracuje z rekordboxem 6 i 7, więc tej biblioteki nie przeczyta.',
    none: 'DJ HQ nie znalazł rekordboxa na tym komputerze. Możesz korzystać z DJ HQ bez niego i podłączyć go później w Ustawieniach.',
    noDriver: 'Ta wersja DJ HQ nie może otworzyć bazy rekordboxa na tym komputerze.',
    running: 'rekordbox jest otwarty. DJ HQ zapisze dopiero po jego zamknięciu.',
    runningUnknown: 'DJ HQ nie wie, czy rekordbox jest otwarty. Zamknij go, zanim DJ HQ zacznie zapisywać.',
  },

  // the wizard's music folders step
  fold: {
    title: 'Foldery z muzyką',
    text: 'Wybierz foldery, w których trzymasz muzykę. DJ HQ tylko je czyta, dopóki nie poprosisz go o zmianę pliku.',
    fromRb: 'Z rekordboxa',
    files: { one: '{n} utwór', few: '{n} utwory', many: '{n} utworów', other: '{n} utworu' },
    added: 'Już w DJ HQ',
    add: 'Dodaj folder',
    scanning: 'Czytanie plików z muzyką: {probed} z {found}',
    later: 'Foldery możesz dodać później w Ustawieniach.',
  },

  // the wizard's streaming step
  sc: {
    other: 'Playlisty z YouTube, TIDAL i Apple Music dodasz później przyciskiem Dodaj playlistę.',
    title: 'Serwisy streamingowe',
    text: 'Korzystasz z SoundCloud? DJ HQ może porównać twoje playlisty i polubienia z SoundCloud z kolekcją i pokazać, skąd wziąć to, czego brakuje.',
    yes: 'Tak, korzystam z SoundCloud',
    yesSub: 'Zobacz, których utworów z playlist i polubień brakuje w kolekcji.',
    no: 'Nie, nie teraz',
    noSub: 'Pracuj tylko z folderami i rekordbox. Możesz to włączyć później.',
    noHint: 'DJ HQ nie będzie łączyć się z SoundCloud. Możesz to włączyć później w Ustawieniach, w grupie Integracje.',
    urlOptional: 'Opcjonalnie. Playlisty możesz dodać później.',
    signIn: 'Zaloguj się na stronie Discover, żeby zobaczyć polubienia.',
    held: 'Twoja odpowiedź jest już zapisana. DJ HQ sprawdza, czy synchronizacja przekazuje ją z innego komputera.',
  },

  // the folder + link fields (the Add a library dialog; the link also in the wizard)
  field: {
    dir: 'Folder z muzyką',
    dirOpt: 'Folder z muzyką (nieobowiązkowy)',
    dirHint: 'Tylko wtedy, gdy pliki tej playlisty są w folderze, którego nie ma jeszcze w kolekcji.',
    dirExample: '/Users/ty/Music/Trance',
    urlExample: 'https://soundcloud.com/ty/sets/twoja-playlista',
    url: 'Link do playlisty',
    urlSc: 'Link do playlisty SoundCloud',
    urlHintAll: 'Playlista albo strona polubień na SoundCloud, publiczna playlista z YouTube lub Apple Music albo playlista z TIDAL. Prywatna playlista SoundCloud działa z linkiem z przycisku Share (udostępnianie).',
    urlHintNoSc: 'Publiczna playlista z YouTube lub Apple Music albo playlista z TIDAL',
    urlHint: 'Publiczna playlista, link prywatnej playlisty z przycisku Share (udostępnianie) na SoundCloud albo twoja strona polubień: https://soundcloud.com/ty/likes',
    errUrl: 'Wklej link do swojej playlisty SoundCloud.',
    errUrlAny: 'Wklej link do swojej playlisty.',
    errNotLink: 'To nie wygląda na link do playlisty. Powinien zaczynać się od https://soundcloud.com/, https://www.youtube.com/, https://tidal.com/ albo https://music.apple.com/',
    errNotYt: 'To nie wygląda na link do playlisty z YouTube. Powinien zaczynać się od https://www.youtube.com/ i wskazywać playlistę (list=…).',
    errNoSc: 'To nie wygląda na link do playlisty z YouTube, TIDAL ani Apple Music. Powinien zaczynać się od https://www.youtube.com/, https://tidal.com/ albo https://music.apple.com/',
    errNotTd: 'To nie wygląda na link do playlisty z TIDAL. Powinien zaczynać się od https://tidal.com/browse/playlist/',
    errNotAm: 'To nie wygląda na link do publicznej playlisty z Apple Music. Powinien zaczynać się od https://music.apple.com/ i wskazywać playlistę (pl.…).',
    errNotSc: 'To nie wygląda na link SoundCloud. Powinien zaczynać się od https://soundcloud.com/',
  },

  // the Add a library dialog
  add: {
    checking: 'Sprawdzanie linku…',
    title: 'Dodaj playlistę',
    sub: 'Połącz kolejną playlistę z SoundCloud, YouTube, TIDAL albo Apple Music z kolekcją. Jeśli wybranego folderu nie ma jeszcze w kolekcji, zostanie dodany. Między playlistami przełączasz się na pasku bocznym.',
  },

  // choosing a TIDAL playlist in the Add a playlist dialog
  tidal: {
    choose: 'Wybierz z TIDAL…',
    title: 'Wybierz playlistę z TIDAL',
    filter: 'Szukaj playlist',
    collection: 'Utwory z twojej kolekcji',
    own: 'Twoja',
    saved: 'Zapisana',
    known: 'Już w DJ HQ',
    loading: 'Wczytywanie playlist z TIDAL',
    none: 'Nie znaleziono playlist',
    picked: 'Wybrano: {name}',
  },

  // a library whose playlist was never fetched
  noData: {
    textLib: 'Playlista <b>{name}</b> nie została jeszcze wczytana z SoundCloud. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    text: 'Playlista nie została jeszcze wczytana z SoundCloud. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    textLibYt: 'Playlista <b>{name}</b> nie została jeszcze wczytana z YouTube. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    textYt: 'Playlista nie została jeszcze wczytana z YouTube. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    hintPublicYt: 'Playlista musi być <b>publiczna</b> na YouTube. <b>Zmień link…</b> pozwala go podmienić.',
    changeLinkHintYt: 'Ustaw dla tej playlisty inny link do playlisty z YouTube',
    textLibTd: 'Playlista <b>{name}</b> nie została jeszcze wczytana z TIDAL. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    textTd: 'Playlista nie została jeszcze wczytana z TIDAL. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    hintTd: 'Playlista musi być widoczna dla połączonego konta TIDAL. <b>Zmień link…</b> pozwala ją podmienić.',
    changeLinkHintTd: 'Ustaw dla tej playlisty inny link do playlisty z TIDAL',
    textLibAm: 'Playlista <b>{name}</b> nie została jeszcze wczytana z Apple Music. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    textAm: 'Playlista nie została jeszcze wczytana z Apple Music. Wczytaj ją teraz, aby zobaczyć, które utwory są już w twoim folderze, a których wciąż brakuje.',
    hintPublicAm: 'Playlista musi być <b>publiczna</b> w Apple Music. <b>Zmień link…</b> pozwala ją podmienić.',
    changeLinkHintAm: 'Ustaw dla tej playlisty inny link do playlisty z Apple Music',
    fetch: 'Wczytaj playlistę',
    changeLinkHint: 'Ustaw dla tej playlisty inny link SoundCloud, np. link udostępniania, jeśli jest prywatna',
    hintPublic: 'Playlista musi być <b>publiczna</b> albo, jeśli jest prywatna, połączona linkiem z przycisku <b>Share</b> (udostępnianie) na SoundCloud. <b>Zmień link…</b> pozwala go podmienić.',
    hintNet: 'Pierwsze wczytanie wymaga połączenia z internetem. Potem zmiany są sprawdzane automatycznie co 15 minut.',
    hintFolder: {
      one: 'Folder kolekcji: {path}',
      few: 'Foldery kolekcji: {path}',
      many: 'Foldery kolekcji: {path}',
    },
  },

  // /api/state failed at launch
  loadError: {
    title: 'Nie udało się wczytać biblioteki.',
    perm: '<b>macOS blokuje dostęp do folderu z muzyką.</b> Otwórz Ustawienia systemowe > Prywatność i ochrona > Pliki i foldery, zezwól na dostęp dla DJ HQ i spróbuj ponownie.',
    permWin: '<b>Windows blokuje dostęp do folderu z muzyką.</b> Sprawdź, czy twoje konto może otworzyć ten folder. Jeśli w Zabezpieczeniach Windows działa kontrolowany dostęp do folderów, zezwól tam na DJ HQ i spróbuj ponownie.',
    permOther: '<b>System blokuje dostęp do folderu z muzyką.</b> Sprawdź uprawnienia do folderu i spróbuj ponownie.',
  },
});
