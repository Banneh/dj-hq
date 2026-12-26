/* DJ HQ strings: guide, Polish. Owner: job E. */
I18N.add('pl', 'guide', {
  kicker: 'Przewodnik',
  ariaLabel: 'Przewodnik: {title}',
  close: 'Zamknij (Esc)',
  tourHint: 'Minutowe oprowadzanie po całej aplikacji, na przykładowych danych',
  manual: 'Pełna instrukcja',
  manualHint: 'Pełna instrukcja w serwisie GitHub',
  manualUrl: 'https://github.com/Banneh/dj-hq/blob/main/README.pl.md',

  all: {
    title: 'Wszystkie utwory',
    lead: 'Cała playlista w jej kolejności, bez względu na stan poszczególnych utworów. Strony Brakujące i Mam dzielą tę samą listę na dwie części.',
    s1: {
      h: 'Co pokazuje wiersz',
      i1: { name: 'Okładka', text: 'Kliknij ją, żeby otworzyć utwór na SoundCloud.' },
      i2: { name: 'Tytuł i wykonawca', text: 'Odczytane z tytułu na SoundCloud: wykonawca przed myślnikiem, tytuł po nim, bez „Premiere:”, numerów katalogowych na początku i „Free DL”. Gdy nazwa wgrywającego stoi po prawej stronie myślnika, obie części są zamieniane. „wgrywający: …” oznacza, że wgrywający nie jest wykonawcą. <b>Edytowane</b> oznacza, że zmieniono je ręcznie; tagi biorą twoje wartości.' },
      i3: { name: 'Sprawdź nazwę', text: 'Nic nie potwierdza, po której stronie myślnika jest wykonawca, albo tytuł podzielono na znaku „|” lub na luźnym myślniku. Pojawia się też, gdy plik ma już inną nazwę. Kliknij oznaczenie, żeby przejrzeć te nazwy po kolei.' },
      i4: { name: 'Wiersz pliku', text: 'Plik z twojego folderu dopasowany do utworu, z małym oznaczeniem, gdy wciąż wymaga tagów, trzeba go przekonwertować na twój odtwarzacz, jest plikiem MP3 albo można go podmienić na bezstratny. Przycisk odtwarzania włącza odsłuch; kliknięcie nazwy dopasowuje inny plik.' },
      i5: { name: 'Status', text: 'Mam, Brak albo N/D. Kliknij, żeby ustawić status ręcznie albo wrócić do automatycznego.' },
      i6: { name: 'Zdobądź', text: '<b>Kup</b> otwiera sklep, <b>Za darmo</b> bramkę pobierania. Przycisk Kup jest pierwszy, bo sklepy sprzedają pliki bezstratne. Najedź na przycisk, żeby zobaczyć, dokąd prowadzi.' },
      i7: { name: 'Menu ⋯', text: 'Ręczne dopasowanie pliku lokalnego, edycja wykonawcy i tytułu albo zamiana ich miejscami, otwarcie utworu na SoundCloud i kopiowanie jego linków.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Naciśnij <kbd>{k_app_search}</kbd>, żeby szukać po wykonawcy, tytule albo nazwie pliku. Wyszukiwanie filtruje listę, na której jesteś.',
      t2: 'Żółta informacja nad listą oznacza, że pliki wciąż wymagają tagów; <b>Zapisz tagi</b> naprawia je od razu w tym miejscu.',
      t3: 'Liczniki na pasku bocznym aktualizują się na bieżąco: Mam plus Brakujące to zawsze Wszystkie utwory.',
    },
  },

  missing: {
    title: 'Brakujące',
    lead: 'Każdy utwór z playlisty, którego jeszcze nie ma w twojej kolekcji, z linkami, pod którymi go zdobędziesz. Na tej liście spędzisz najwięcej czasu.',
    s1: {
      h: 'Jak zdobyć utwór',
      i1: { name: 'Za darmo', text: 'Darmowe pobieranie: bramka w stylu Hypeddit, plik udostępniony na Dysku Google albo w Dropboksie, albo przycisk pobierania samego SoundCloud. Często plik MP3. Niebieski przycisk pobiera od razu, bez przeglądarki: pliki z Dysku i Dropboksa oraz przycisk SoundCloud, po zalogowaniu na Discover.' },
      i2: { name: 'Kup', text: 'Sklep: Bandcamp, Beatport, Juno, Traxsource i podobne. Gdy utwór ma oba linki, ten jest pierwszy, bo sklepy sprzedają pliki bezstratne. Jeśli wgrywający nie podał linku, DJ HQ sam szuka na SoundCloud i Bandcamp. Gdy znajdzie zły utwór, usuń link w menu ⋯. Najedź na przycisk, żeby zobaczyć, dokąd prowadzi.' },
      i3: { name: 'Przejdź po kolei', text: 'Jeden utwór naraz: okładka, linki i obserwowanie folderu Pobrane. Otwórz link, pobierz plik, a gdy się pojawi, DJ HQ zaproponuje <b>Przenieś do kolekcji</b> i przejdzie dalej. Nowy plik o innej nazwie też się pokaże: weźmiesz go przyciskiem <b>Użyj tego pliku</b>. Enter otwiera link, strzałki przechodzą między utworami, N odkłada utwór jako niedostępny, Esc zamyka.' },
      i4: { name: 'Kopiuj linki', text: 'Kopiuje do schowka każdy utwór widoczny na ekranie, po jednym w wierszu: wykonawcę i tytuł, tabulator, a potem link. Przydaje się na zakupy w przeglądarce.' },
    },
    s2: {
      h: 'Zawężanie listy',
      i1: { name: 'Menu Pokaż', text: '<b>Za darmo</b>, <b>Link do sklepu</b> i <b>Bez linku</b> zawężają listę. Bez linku to utwory, których trzeba poszukać gdzie indziej. <b>Nazwa do sprawdzenia</b> pokazuje utwory, w których wykonawca i tytuł mogą być zamienione miejscami.' },
      i2: { name: 'Teraz niedostępne', text: 'W menu statusu <b>Teraz niedostępny</b> odkłada utwór do osobnej sekcji na dole. Wraca sam, gdy tylko pojawi się dla niego link.' },
      i3: { name: 'Status ustawiony ręcznie', text: '<b>Mam</b> albo <b>Brak</b> ustawione w menu statusu ma pierwszeństwo przed dopasowaniem pliku; <b>Przywróć ustawienie automatyczne</b> to cofa. Przydaje się, gdy masz utwór pod inną nazwą albo chcesz któryś pominąć.' },
    },
    s3: {
      h: 'Warto wiedzieć',
      t1: 'Pobrane pliki pojawiają się na stronie <b>Pobrane</b>; stamtąd przenosi się je do kolekcji. Nazwy plików się nie zmieniają.',
      t2: 'Masz już ten utwór pod inną nazwą? Użyj <b>Dopasuj do pliku lokalnego…</b> w menu ⋯, zamiast pobierać go jeszcze raz.',
      t3: 'Utwór bez linku też warto otworzyć kliknięciem w okładkę: SoundCloud czasem podaje sklep w opisie.',
    },
  },

  have: {
    title: 'Mam',
    lead: 'Utwory z playlisty dopasowane do pliku w twojej kolekcji. Każdy wiersz pokazuje plik i to, czego jeszcze potrzebuje, zanim trafi do kabiny DJ-a.',
    s1: {
      h: 'Oznaczenia pliku',
      i1: { name: 'Wymaga tagów', text: 'Wykonawcy i tytułu w pliku brakuje albo różnią się od pokazanej nazwy, na przykład po zamianie lub edycji. Plik WAV musi je mieć także w tej części pliku, którą czyta rekordbox, a nie tylko w tagu ID3. <b>Zapisz tagi</b> naprawia wszystkie naraz.' },
      i2: { name: 'Do konwersji · 24 bity, 88,2 kHz …', text: 'Odtwarzacz wybrany na stronie Przygotuj na odtwarzacz nie odtworzy pliku w tej postaci. <b>Konwertuj</b> na tamtej stronie zamienia go na taki, który odtworzy, w tym samym miejscu.' },
      i3: { name: 'MP3', text: 'Plik stratny. Do słuchania wystarczy, ale do grania z pamięci USB lepsza jest wersja bezstratna, jeśli istnieje.' },
      i4: { name: 'Dostępny bezstratny', text: 'Masz plik MP3, a link do sklepu prowadzi do wersji bezstratnej. Kup ją, a pobrany plik zaproponuje <b>Podmień na bezstratny</b>; stary plik MP3 zostaje w kopiach zapasowych.' },
      i5: { name: 'Dopasowany ręcznie · 97% dopasowania', text: 'Sposób dopasowania pliku. Procent mówi, jak dobrze nazwa i długość pliku pasują do pozycji na playliście; wszystko poniżej 100% warto sprawdzić.' },
    },
    s2: {
      h: 'Poprawianie dopasowania',
      i1: { name: 'Kliknij nazwę pliku', text: 'Otwiera okno dopasowania: najpierw najbardziej prawdopodobne pliki, a pliki zajęte już przez inny utwór są oznaczone. <b>Bez pliku</b> mówi, że utworu w ogóle nie ma w twoim folderze; <b>Dopasuj automatycznie</b> pozwala DJ HQ zdecydować jeszcze raz.' },
      i2: { name: 'Odsłuch', text: 'Przycisk odtwarzania przed plikiem odtwarza go w aplikacji, zarówno na liście, jak i w oknie dopasowania, więc niepewne dopasowanie można sprawdzić na słuch.' },
    },
    s3: {
      h: 'Menu Pokaż',
      t1: '<b>Dostępny bezstratny</b>, <b>Wymaga tagów</b> i <b>Do konwersji</b> pokazują tylko takie utwory. Możesz wybrać kilka naraz.',
      t2: '<b>Nazwa do sprawdzenia</b> pokazuje utwory, w których wykonawca i tytuł mogą być zamienione miejscami. Popraw je przed <b>Zapisz tagi</b>, żeby do plików trafiły właściwe nazwy.',
      t3: 'Plik, który wymaga tego samego, ale nie jest na playliście, widać na stronie Kolekcja: opcja <b>Tagi i nazwy</b> w menu <b>Pokaż</b> pokazuje wszystkie pliki, którym brakuje tagów albo dobrej nazwy.',
    },
  },

  new: {
    title: 'Nowe',
    lead: 'Co się zmieniło od ostatniego kliknięcia <b>Oznacz wszystko jako przejrzane</b>. Traktuj to jako listę zadań: zapisanie tagów, konwersja i import do rekordbox.',
    s1: {
      h: 'Dwa rodzaje nowości',
      i1: { name: 'Nowy', text: 'Utwór dodano do playlisty od ostatniego oznaczenia. Najedź na oznaczenie, żeby zobaczyć datę.' },
      i2: { name: 'Nowy plik', text: 'Plik do utworu pojawił się w twoim folderze od ostatniego oznaczenia: pobrany, przeniesiony ze strony Pobrane albo skopiowany tam ręcznie.' },
      i3: { name: 'Oznacz wszystko jako przejrzane', text: 'Czyści listę. Zmieniają się tylko oznaczenia nowości, nic w twoim folderze ani na playliście.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Licznik przy Nowe na pasku bocznym obejmuje oba rodzaje.',
      t2: 'Gdy odświeżanie znajdzie dodane albo usunięte utwory, krótka informacja mówi, ile ich jest.',
      t3: 'Utwór, do którego przyszedł plik, jednocześnie znika ze strony Brakujące i pojawia się na stronie Mam.',
    },
  },

  inbox: {
    title: 'Pobrane',
    lead: 'DJ HQ obserwuje twój folder Pobrane. Pliki audio w nim są porównywane z playlistą tak samo jak pliki w twojej kolekcji, a te, które pasują do utworu, pojawiają się tutaj. Bez playlisty każde nowe pobranie jest na liście, gotowe do przeniesienia do kolekcji.',
    s1: {
      h: 'Przenoszenie plików',
      i1: { name: 'Wiersz', text: 'Do którego utworu należy plik, czy jego długość zgadza się z pozycją na playliście i czy jest to plik MP3.' },
      i2: { name: 'Przenieś do kolekcji', text: 'Przenosi plik do kolekcji, do folderu na nowe utwory, bez zmiany nazwy, i łączy go z utworem. Utwór znika ze strony Brakujące i pojawia się na stronie Mam.' },
      i3: { name: 'Podmień na bezstratny', text: 'Bezstratny plik do utworu, który był tylko w MP3. Stary plik MP3 trafia do folderu kopii zapasowych, nie do kosza.' },
      i4: { name: 'Archiwa zip', text: 'Zakupy z Bandcamp przychodzą jako archiwa zip. DJ HQ zagląda do środka, wypisuje utwory z playlisty (z oznaczeniem „z Album.zip”) i rozpakowuje tylko je. Archiwum zostaje na swoim miejscu.' },
      i5: { name: 'Przenieś dokładne', text: 'Wszystkie dokładne dopasowania naraz. Pytanie podaje folder, wypisuje każde bliskie dopasowanie z tym, czym się różni, i każdy twój plik, który zostałby zastąpiony. Bliskie też można przenieść.' },
    },
    s2: {
      h: 'Spoza playlisty',
      i1: { name: 'Znajdź na SoundCloud', text: 'Dla pobranego pliku, który nie pasuje do żadnego utworu: wyszukaj go, wybierz właściwy wynik, a plik zostanie przeniesiony i dopasowany do tego utworu. Zaznacz pole, a utwór w tym samym kroku trafi też na playlistę na SoundCloud.' },
      i2: { name: 'Przenieś', text: 'Przenosi taki plik bez zmian do twojej kolekcji. Pojawia się na stronie Kolekcja, gdzie można go później znaleźć i dodać.' },
    },
    s3: {
      h: 'Warto wiedzieć',
      t1: 'Niedokończone pobieranie jest pomijane. Poczekaj, aż się skończy, i kliknij <b>Skanuj</b>.',
      t2: 'Pliki, które są już w twojej kolekcji pod tą samą nazwą, są policzone na górze, ale nie są wypisane.',
      t3: 'Gdy w Ustawieniach jest włączone <b>Automatycznie przenoś dokładne dopasowania do kolekcji</b>, pobrany plik, którego nazwa i długość dokładnie pasują do utworu, sam trafia do kolekcji w ciągu minuty. Przybliżone dopasowania i podmiany na bezstratne zawsze czekają na twoje kliknięcie.',
      t4: 'Pliki pobierają się gdzie indziej? Zmień obserwowany folder w Ustawieniach.',
    },
  },

  extras: {
    title: 'Kolekcja',
    lead: 'Każdy plik w twojej kolekcji razem z playlistami, na których jest. W menu <b>Pokaż</b> opcja <b>Bez playlisty</b> zostawia pliki, których nie ma jeszcze na żadnej playliście. Znajdź je na SoundCloud i dodaj do aktywnej playlisty, tak aby playlisty obejmowały wszystkie twoje utwory.',
    s1: {
      h: 'Szukanie na SoundCloud',
      i1: { name: 'Znajdź wszystkie', text: 'Szuka na SoundCloud wszystkich plików z listy, których nie ma na żadnej playliście. Pewne dopasowania są od razu przyjmowane, reszta czeka na twój wybór. Wyszukiwanie można zatrzymać.' },
      i2: { name: 'Znajdź na SoundCloud', text: 'Wyniki z długością i stopniem dopasowania. Wynik, który już jest na aktywnej playliście, jest oznaczony, a jego wybór łączy plik z tym utworem. Nic nie pasuje? Skróć wyszukiwany tekst, na przykład usuń część z remiksem.' },
      i3: { name: 'Dodaj do playlisty', text: 'Gdy utwór zostanie znaleziony, ten przycisk po zalogowaniu na Discover dodaje go jednym kliknięciem do aktywnej playlisty na SoundCloud. Bez logowania otwiera go tam, żeby dodać go ręcznie. Potem plik zostanie dopasowany do utworu, a w jego wierszu pojawi się nazwa playlisty.' },
      i4: { name: 'Edytuj wykonawcę / tytuł', text: 'Gdy pliku nie ma na żadnej playliście, DJ HQ odczytuje je z jego nazwy, a ta nie zawsze się zgadza. Najpierw popraw je w menu ⋯ albo zamień miejscami dla pliku nazwanego „Tytuł - Wykonawca”; wyszukiwanie bierze twoje wartości.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Plik może wymagać tagów albo konwersji, a jego wiersz to pokazuje. <b>Zapisz tagi</b> i <b>Zmień nazwy plików</b> na stronie Przygotuj na odtwarzacz obejmują też pliki bez playlisty, podobnie jak <b>Konwertuj pliki</b> dla plików z folderu, w którym leżą pliki playlisty; gatunek playlisty trafia tylko do tych plików. Plik, którego wykonawcy DJ HQ nie zna, czeka, aż go nazwiesz.',
      t2: '<b>Usuń to dopasowanie</b> w menu ⋯ usuwa błędny wybór, żeby można było szukać jeszcze raz.',
      t3: 'Kliknięcie okładki włącza odsłuch pliku, co się przydaje, gdy jego nazwa nic nie mówi.',
    },
  },

  prepare: {
    title: 'Przygotuj na odtwarzacz',
    lead: 'Idź po krokach od góry do dołu. Każdy pokazuje, ile plików zostało, a podświetlony przycisk to następny krok. Zapisz tagi, Zmień nazwy plików i Konwertuj pliki obejmują też pliki bez playlisty, które leżą razem z plikami playlisty. Linia pod tytułem podaje twój odtwarzacz, a <b>Zmień</b> wybiera inny. W całej kolekcji kroki obejmują tylko zaznaczone pliki albo wybrany folder.',
    s1: {
      h: 'Kroki',
      i1: { name: 'Docelowy odtwarzacz', text: 'Co czyta każdy odtwarzacz, według instrukcji Pioneera. Każdy odtwarza MP3, AAC, WAV i AIFF. XDJ-700, XDJ-1000 i CDJ-2000NXS przyjmują tylko 16-bitowe WAV i AIFF do 48 kHz i nie czytają FLAC ani ALAC; pozostałe przyjmują 24 bity. XDJ-XZ i XDJ-RX3 dodają FLAC, a XDJ-1000MK2 FLAC i ALAC, wszystkie do 48 kHz. CDJ-2000NXS2, CDJ-3000 i OPUS-QUAD odtwarzają wszystkie te formaty do 96 kHz, a CDJ-3000X przyjmuje też pliki 32-bitowe. Nie masz pewności? Wybierz najbardziej wymagający: co on przyjmie, zagra wszędzie.' },
      i2: { name: 'Sprawdź nazwy', text: 'Przechodzi po kolei przez wykonawcę i tytuł: tytuł na SoundCloud, wgrywający, co DJ HQ z tego odczytał i dlaczego nie ma pewności. <b>Zostaw</b> (Enter), <b>Zamień</b> (S) albo <b>Edytuj</b> (E); strzałki pomijają i cofają. <b>Do sprawdzenia</b> to te wątpliwe; <b>Wszystkie nazwy</b> przechodzi przez całą playlistę. Gdy plik ma już inną nazwę, widać ją w wierszu <b>Teraz w pliku</b>, a <b>Weź z pliku</b> (F) ją przejmuje. Twoje wybory są zapamiętywane, a <b>Zapisz tagi</b> z nich korzysta.' },
      i3: { name: 'Zapisz tagi', text: 'Zapisuje wykonawcę i tytuł w każdym pliku, w którym ich brakuje albo różnią się od nazw tutaj, tak jak rekordbox je odczytuje (przy plikach WAV jest wymagający). Gatunkiem staje się nazwa playlisty; plik bez playlisty dostaje ją tylko wtedy, gdy leży w folderze z plikami playlisty. Używane są tytuły edytowane, zamienione albo zostawione w oknie <b>Sprawdź nazwy</b>; jeśli plik zapisuje tę samą nazwę tylko inaczej, zostaje jego pisownia. Pliki, które mają w tagach innego wykonawcę lub tytuł, są najpierw wypisane, a ty wybierasz: <b>Zostaw tagi z plików</b> zostawia je, a DJ HQ je przejmuje, <b>Zapisz tagi z DJ HQ</b> je zastępuje. Nazwy plików na dysku nigdy się nie zmieniają. Tonacja i pozostałe tagi zostają w pliku.' },
      i4: { name: 'Zapisz tagi we wszystkich plikach', text: 'W <b>Więcej działań</b>: zapisuje nazwy jeszcze raz w każdym pliku z playlisty, także w tych, które już liczą się jako otagowane. To naprawa na wypadek, gdy inna aplikacja uszkodziła albo usunęła tagi, a DJ HQ tego nie zauważył. Obowiązują te same zasady co przy Zapisz tagi, dźwięk zostaje nietknięty, a przycisk na bieżąco liczy pliki. Nazwy, które pliki już mają, zostają w nich, a plik, w którym zapis straciłby jakieś inne oznaczenie, zostaje bez zmian. Potem zaznacz utwory w rekordbox, kliknij je prawym przyciskiem i wybierz <b>Reload Tag</b>.' },
      i5: { name: 'Dodaj okładki', text: 'W <b>Więcej działań</b>: zapisuje w każdym pliku okładkę jego utworu z SoundCloud, jako przednią okładkę, jeśli plik nie ma jeszcze obrazka. Okładka jest pobierana w rozmiarze 500 x 500 pikseli (mniejszym tylko wtedy, gdy SoundCloud nie ma takiego), czyli tyle, ile potrzebują rekordbox i odtwarzacze. Obrazek, który plik już ma, nigdy nie jest zastępowany, a dźwięk i pozostałe tagi zostają nietknięte. Okładkę dostają tylko otagowane pliki WAV, MP3 i AIFF z tagiem ID3v2.3 albo v2.4; potwierdzenie wymienia pozostałe i mówi dlaczego. rekordbox może nie pokazywać obrazków w plikach WAV (a wtedy odtwarzacze też ich nie pokażą); w MP3 i AIFF je pokazuje. Potem zaznacz utwory w rekordbox, kliknij je prawym przyciskiem i wybierz <b>Reload Tag</b>. To zastępuje też nazwy zmienione w rekordbox tymi z plików.' },
      i6: { name: 'Konwertuj pliki', text: 'Zamienia pliki, których twój odtwarzacz nie odtworzy, na takie, które odtworzy, w tym samym miejscu: ta sama nazwa pliku, ta sama długość, więc rekordbox zachowuje twoje punkty hot cue i siatki beatów. Plik WAV z nagłówkiem, którego odtwarzacze Pioneer nie czytają (WAVE_FORMAT_EXTENSIBLE), dostaje tylko zwykły nagłówek. Format, którego odtwarzacz w ogóle nie czyta (na niektórych FLAC, ALAC albo OGG), staje się plikiem AIFF albo WAV zgodnie z regułami konwersji. Oryginał zawsze zostaje w kopii zapasowej, niezależnie od tego, co mówią Ustawienia o oryginałach. Przy włączonym połączeniu z rekordboxem jego kolekcja przechodzi na nowe pliki; bez niego po zmianie formatu zaktualizuj eksport rekordbox w ustawieniach konwersji. Raport zostaje na stronie, dopóki go nie zamkniesz.' },
      i7: { name: 'Przywróć oryginały', text: 'Pokazuje zachowane oryginały według playlist i konwersji. <b>Cofnij</b> przywraca jeden plik albo całą konwersję, a przekonwertowany plik trafia do kopii zapasowych. <b>Wyczyść kopie zapasowe</b> w Ustawieniach zwalnia miejsce, gdy masz pewność, że nie będą już potrzebne.' },
      i8: { name: 'Eksportuj XML…', text: 'Zapisuje playlistę rekordbox ze wszystkimi dopasowanymi plikami. W rekordbox: <i>Preferences > Advanced > Database > rekordbox xml</i>, raz wskaż ten plik. Playlista pojawi się w drzewie pod <i>rekordbox xml</i>; kliknij ją prawym przyciskiem i wybierz <b>Import Playlist</b>. Utwory, które już są w twojej kolekcji rekordboxa, zachowują punkty cue i siatki. Ścieżka pliku się nie zmienia, więc eksportuj ponownie przy każdej zmianie playlisty.' },
      i9: { name: 'Pliki wymagające uwagi', text: 'Wszystkie pliki, które jeszcze czegoś wymagają: sprawdzenia nazwy, tagów, zmiany nazwy pliku albo konwersji. Lista obejmuje pliki z tej playlisty i pliki bez playlisty, a plik bez playlisty, który się nie odtworzy, ma własny przycisk <b>Konwertuj</b>. Każdy plik ma przycisk odtwarzania, a każdy wiersz pokazuje utwór, plik i to, czego on wymaga.' },
      i10: { name: 'Reguły konwersji', text: 'Co dzieje się z formatem, którego odtwarzacz w ogóle nie czyta, ustawisz w Ustawienia › Reguły konwersji plików: kopia AIFF lub WAV albo bez zmian.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Konwersja idzie plik po pliku i przy dużych plikach WAV może chwilę potrwać. W tym czasie można normalnie korzystać z okna.',
      t2: 'Pliki bez playlisty też dostają tagi (<b>Zapisz tagi</b>) i nowe nazwy (<b>Zmień nazwy plików</b>). <b>Konwertuj pliki</b> obejmuje też te z folderów plików playlisty i zachowuje ich oryginały w osobnym folderze, a na playlistę rekordbox trafiają dopiero po dopasowaniu do utworu.',
      t3: 'Konwersja najpierw zapisuje kopię oryginałów, a <b>Przywróć oryginały</b> (w <b>Więcej działań</b>, niezależnie od tego, czy zostało coś do konwersji) przywraca je. <b>Popraw cue…</b> też jest w <b>Więcej działań</b>.',
    },
  },

  settings: {
    title: 'Ustawienia',
    lead: 'Jak DJ HQ działa na tym komputerze. Każda zmiana zapisuje się od razu.',
    s1: {
      h: 'Karty',
      i1: { name: 'Foldery kolekcji · Playlista', text: '<b>Foldery kolekcji</b> to foldery, które DJ HQ obserwuje; każda playlista jest dopasowywana do nich wszystkich. <b>Dodaj folder</b> dodaje kolejny. Przy każdym folderze <b>Uwzględnij podfoldery</b> skanuje też foldery wewnątrz niego, a <b>×</b> przestaje go obserwować; jego pliki zostają. Pole <b>Nowe utwory trafiają do</b> pokazuje folder, do którego przenoszone są pobrane pliki, gdy playlista nie ma własnego. Karta <b>Playlista</b> zawiera ustawienia aktywnej playlisty: <b>Zmień link…</b> ustawia dla niej inny link SoundCloud, na przykład link udostępniania playlisty, którą ustawiono jako prywatną; dopasowania i zmienione nazwy zostają. <b>Zmień…</b> daje jej własny folder na nowe utwory. <b>Usuń tę playlistę…</b> usuwa ją tylko z DJ HQ; pliki zostają.' },
      i2: { name: 'Pobieranie', text: 'Który folder jest obserwowany pod kątem nowych pobranych plików i czy dokładne dopasowania są automatycznie przenoszone do kolekcji.' },
      i3: { name: 'Sprawdzanie playlisty', text: 'Jak często DJ HQ sprawdza na SoundCloud zmiany, gdy okno jest otwarte. <b>Odśwież</b> w prawym górnym rogu sprawdza od razu i przy okazji ponownie skanuje foldery.' },
      i4: { name: 'Wygląd', text: 'Jasny, ciemny albo taki, jakiego używa twój komputer.' },
      i5: { name: 'Język', text: 'English albo Polski. <b>Automatycznie</b> oznacza język twojego komputera: polski w polskim systemie, angielski w każdym innym. Aplikacja przełącza się od razu, bez ponownego uruchamiania.' },
      i6: { name: 'Kopie zapasowe', text: 'Nietknięte oryginały przekonwertowanych plików i pliki MP3 zastąpione przez pobrane pliki bezstratne. <b>Wyczyść</b> je usuwa; potem Przywróć oryginały nie odzyska już tych plików.' },
      i7: { name: 'Kopia konfiguracji', text: '<b>Eksportuj konfigurację…</b> zapisuje twoje playlisty, dopasowania, zmienione nazwy, oznaczenia i ustawienia w jednym pliku; <b>Importuj konfigurację…</b> wczytuje go na innym komputerze, na komputerze z Windows albo znowu tutaj. Przy imporcie pokazujesz DJ HQ, gdzie na tym komputerze są foldery kolekcji, a DJ HQ liczy znalezione pliki, zanim cokolwiek zmieni. W pliku nie ma muzyki, oryginałów z kopii zapasowej ani logowania do SoundCloud. Link do prywatnej playlisty można pominąć w pliku; potem wklej go ponownie przez <b>Zmień link…</b>.' },
      i8: { name: 'Informacje', text: 'Wersja, ręczne sprawdzanie aktualizacji, oprowadzanie i miejsce, w którym DJ HQ trzyma swoje dane. <b>Eksportuj surowe dane (JSON)</b> zapisuje w jednym pliku dane zgromadzone przez DJ HQ (wszystko poza ustawieniami wyglądu), na potrzeby pomocy albo powrotu do starszej wersji DJ HQ; zawiera linki do twoich prywatnych playlist.' },
      i9: { name: 'Reguły konwersji plików', text: 'Jedna reguła na format: WAV na AIFF (rekordbox pokazuje okładki plików AIFF), AIFF na WAV, FLAC i ALAC zawsze albo tylko gdy odtwarzacz ich nie czyta, MP3 / AAC / OGG tylko wtedy. <b>Zastosuj teraz…</b> konwertuje pliki playlisty według reguł; <b>Oryginały po konwersji według tych reguł</b> zostają w kopiach zapasowych (działa Cofnij), trafiają do Kosza albo są usuwane.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Kolejna playlista? <b>Dodaj kolejną playlistę…</b> połączy ją z tą samą kolekcją; między playlistami przełączasz się, klikając nazwę na górze paska bocznego.',
      t2: 'Folder danych przechowuje dopasowania, zmienione nazwy i kopie zapasowe. Usunięcie aplikacji go nie rusza. Trzymaj go na dysku tego komputera, nie w folderze w chmurze.',
      t3: 'Import zastępuje playlisty i foldery kolekcji na tym komputerze. Wcześniejsze dane są najpierw zapisywane w folderze <i>backups</i> wewnątrz folderu danych.',
      t4: 'Import zrobiony, zanim skopiowano muzykę? Playlista czeka na swoje pliki i zachowuje wszystkie dopasowania, dopóki nie klikniesz <b>Kopiowanie zakończone</b>.',
      t5: 'Plik skonwertowany samodzielnie albo ze zmienionym rozszerzeniem? DJ HQ zachowuje jego dopasowanie, dopóki w folderze jest jeden plik o tej nazwie.',
    },
  },

  keys: {
    title: 'Analiza utworu',
    lead: 'Znajdź tonację utworu ze słuchu, porównaj ją z tagiem i z rekordboxem i ustaw cue.',
    s1: {
      h: 'Co tu zrobisz',
      i1: { name: 'Tonacja', text: 'Graj na pianinie, aż nuty pasują do utworu, a potem zapisz tonację w pliku. Działa dla WAV, AIFF i MP3, a każdy zapis można cofnąć.' },
      i2: { name: 'Odsłuch', text: 'Utwór gra, gdy używasz pianina. Kliknij lub przeciągnij falę, żeby się po nim przesuwać.' },
      i3: { name: 'Hot cue i memory cue', text: 'Ustaw je na siatce uderzeń i zapisz w rekordboxie, gdy jest zamknięty.' },
      i4: { name: 'Proponowane cue', text: 'DJ HQ może zaproponować cue na podstawie budowy utworu. Ty wybierasz, które zostają.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Filtr nad listą znajdzie utwory bez tonacji albo z inną tonacją niż w rekordboxie.',
      t2: 'Sposób zapisu tonacji zmienisz w Ustawieniach.',
      t3: 'Klawisze pianina i cue zmienisz w Ustawieniach, w Skrótach klawiszowych.',
    },
  },

  rblib: {
    title: 'rekordbox',
    lead: 'Twoje playlisty, foldery i tagi z rekordboxa oraz miejsce, w którym zmienisz playlisty.',
    s1: {
      h: 'Co tu zrobisz',
      i1: { name: 'Dwie listy obok siebie', text: 'Wybierz playlistę w drzewie, a po lewej wskaż, skąd mają pochodzić utwory. Jedna lista pokazuje samą playlistę.' },
      i2: { name: 'Pokaż', text: 'Zawęź źródło do utworów, których nie ma w tej playliście, nie ma w żadnej albo nie mają cue. Możesz wybrać kilka naraz.' },
      i3: { name: 'Dodawanie i kolejność', text: 'Przeciągaj utwory między listami albo zaznacz je i użyj przycisków.' },
      i4: { name: 'Cofnij', text: 'Każdą zmianę playlisty można cofnąć.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Przeglądać możesz przy otwartym rekordboxie. Żeby coś zmienić, zamknij go.',
      t2: 'Zmiany wymagają włączonego połączenia z rekordboxem w Ustawieniach.',
      t3: 'Inteligentne playlisty pokazują swoje reguły. Zmienisz je w rekordboxie.',
    },
  },

  setbuilder: {
    title: 'Kreator setów',
    lead: 'Zbierz utwory, ułóż ich kolejność i posłuchaj, jak dwa z nich do siebie pasują.',
    s1: {
      h: 'Co tu zrobisz',
      i1: { name: 'Bank', text: 'Utwory, których możesz użyć w secie, z kolekcji albo z playlisty.' },
      i2: { name: 'Set', text: 'Każde miejsce ma główny utwór i może mieć alternatywy.' },
      i3: { name: 'Podpowiedzi', text: 'Utwory, które pasują do wybranego miejsca, z oceną od 0 do 100.' },
      i4: { name: 'Posłuchaj razem', text: 'Odtwórz dwa sąsiednie utwory jako przejście. To, co tam ustawisz, zapisze się samo.' },
      i5: { name: 'Eksport', text: 'Wyślij set do rekordboxa albo zapisz go jako plik M3U8 lub TXT.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Kreator setów jest w wersji beta, więc może się jeszcze zmieniać.',
      t2: 'Układanie setu nie przenosi ani nie zmienia twoich plików z muzyką.',
      t3: '<kbd>{k_sb_slotPrev}</kbd> i <kbd>{k_sb_slotNext}</kbd> wybierają slot, <kbd>{k_sb_slotUp}</kbd> i <kbd>{k_sb_slotDown}</kbd> go przesuwają, a <kbd>{k_sb_slotRemove}</kbd> usuwa.',
      t4: '<kbd>{k_sb_hintPrev}</kbd> i <kbd>{k_sb_hintNext}</kbd> odtwarzają kolejne podpowiedzi. <kbd>{k_sb_hintMain}</kbd> wstawia słuchaną podpowiedź do slotu, a <kbd>{k_sb_hintAlt}</kbd> dodaje ją jako alternatywę.',
      t5: '<kbd>{k_sb_listen}</kbd> odtwarza oba decki razem, a <kbd>{k_sb_preview}</kbd> odtwarza przejście. Każdy skrót zmienisz w Ustawieniach.',
    },
  },

  proposals: {
    title: 'Propozycje',
    lead: 'Strony podobne do utworów, których ci brakuje, ale DJ HQ nie ma pewności.',
    s1: {
      h: 'Co tu zrobisz',
      i1: { name: 'Najpierw posłuchaj', text: 'Otwórz stronę i porównaj ją z utworem nad nią.' },
      i2: { name: 'Użyj tego linku', text: 'Link trafi do utworu na stronie Brakujące.' },
      i3: { name: 'To nie ten utwór', text: 'Propozycja znika i nie wraca przy tym utworze.' },
    },
    s2: {
      h: 'Warto wiedzieć',
      t1: 'Liczba przy tej stronie w pasku bocznym pojawia się tylko wtedy, gdy jest coś do sprawdzenia.',
      t2: 'Z tej strony nic się nie pobiera.',
    },
  },
});
