# Beta: Kreator setów

Nowa strona w DJ HQ do układania setów. Jest w menu po lewej, w grupie Crate, z dopiskiem BETA.

## Jak uruchomić

1. Weź najnowszy plik `DJ-HQ-3.11.0-beta…` z folderu `release/`.
2. Zamknij DJ HQ.
3. Otwórz plik i przeciągnij aplikację do folderu Aplikacje, zastępując starą.
4. Przy pierwszym uruchomieniu system może nie chcieć otworzyć aplikacji, bo beta nie ma notaryzacji. Wejdź wtedy
   w Ustawienia systemowe, Prywatność i ochrona, i wybierz „Otwórz mimo to”.

## Test w 10 krokach

1. **Nowy set.** Otwórz „Kreator setów”, wybierz „Nowy set” i wpisz nazwę. Powinny pojawić się trzy kolumny:
   Bank, Set i Podpowiedzi.
2. **Utwory do Banku.** Przejdź na zakładkę „Dodaj utwory”. Dodaj kilka utworów z całej kolekcji przyciskiem „+”,
   potem wybierz w polu „Źródło” playlistę i dodaj wszystkie widoczne. Liczba przy „Dodaj wszystkie widoczne” mówi,
   ile utworów dojdzie: tych, które już są w Banku, nie liczy. Dodane utwory dostają znacznik „W Banku”.
   Utwory z playlisty, których nie masz w kolekcji, są tylko policzone.
3. **Szybki odsłuch.** Kliknij trójkąt przy utworze. Utwór gra w dolnym odtwarzaczu, a pod jego wierszem pojawia
   się fala. Kliknięcie w falę przewija utwór.
4. **Sloty.** Przeciągnij utwór z Banku na listę setu, żeby powstał slot. Przeciągnij drugi utwór na pole „Upuść tu
   alternatywę”. Slot powinien mieć utwór główny i alternatywę. To samo zrobisz bez przeciągania, z menu przy
   utworze w Banku.
5. **Zamiana.** Przy alternatywie kliknij „Ustaw jako główny” (ikona dwóch strzałek). Utwory zamieniają się
   miejscami. Potem przeciągnij cały slot za uchwyt z kropkami na inne miejsce.
6. **Podpowiedzi.** Kliknij slot, który ma sąsiada z utworem. W „Podpowiedziach” utwory z Banku są ułożone od
   najlepiej pasującego. Przy każdym jest wynik do 100 i krótkie opisy: tonacja, BPM i energia. Nie ma wśród nich
   utworów z tego slotu ani ze slotu tuż przed nim i tuż po nim. Utwór użyty gdzie indziej ma znacznik „W secie”.
7. **Przejście na cue.** Kliknij „Posłuchaj przejścia” między dwoma utworami, które mają cue. Na falach widać cue,
   pętle oraz punkty OUT i IN. Domyślnie aplikacja traktuje hot cue A jako wejście, a hot cue E jako wyjście.
   Kliknij „Odtwórz oba decki”. Odsłuch zaczyna się 16 taktów przed wyjściem z A. B słychać dopiero od jego punktu
   wejścia i powinien grać równo z A.
8. **Przejście bez cue.** Otwórz parę z utworem, który nie ma cue. Na fali widać przerywane linie z sugestiami
   (break, drop, outro). Kliknij blisko sugestii: punkt ustawi się dokładnie na niej. Kliknij w innym miejscu:
   punkt przyciągnie się do taktu. Z klawiszem Shift przyciągnie się do frazy 16 taktów. Z klawiatury: zaznacz
   falę klawiszem Tab i naciskaj strzałki w lewo i w prawo. Punkt przesuwa się o takt, a z Shift o 16 taktów
   (bez beatgridu o sekundę, z Shift o 10 sekund).
9. **Zapis z notatką.** Wpisz notatkę. Obok „Zapisz przejście” pojawi się „Jeszcze niezapisane” albo
   „Niezapisane zmiany”. Kliknij „Zapisz przejście”: napis zmieni się na „Zapisane”, a przycisk zapisu zgaśnie.
   Zamknij panel. Między tymi utworami przycisk odsłuchu ma ikonę pinezki i znacznik „Zapisane”, a po najechaniu
   zobaczysz notatkę. Otwórz przejście ponownie: punkty i notatka są takie jak przy zapisie.
10. **Eksport i cofnięcie.** Zamknij rekordbox. Zrób osobny set testowy, kliknij „Eksportuj do rekordboxa”
    i potwierdź. Od razu kliknij „Cofnij” w komunikacie na dole: znika on po kilku sekundach. Potem wyeksportuj
    set jeszcze raz i otwórz rekordbox: powinna być nowa playlista o nazwie seta, z utworami w kolejności slotów.
    Na koniec usuń ją w rekordboxie.

## Test poprawionych ekranów

Zmiany w rekordboxie rób przy zamkniętym rekordboxie i tylko na playliście testowej, na przykład „Test DJ HQ”.

1. **Małe okno w Kreatorze setów.** Zmniejsz okno do najmniejszego rozmiaru. Bank i Set powinny stać obok siebie,
   więc utwór nadal da się przeciągnąć z Banku do slotu. Otwórz przejście: deck B, notatka i „Zapisz przejście”
   są w oknie bez szukania ich na dole strony.
2. **Wyjście bez zapisu.** Otwórz przejście, przesuń punkt, dopisz coś w notatce i zamknij panel bez zapisu. Otwórz
   tę samą parę jeszcze raz. Punkt i notatka powinny być takie jak przed zamknięciem, z napisem „Niezapisane zmiany”
   (dla przejścia, którego nigdy nie zapisano, „Jeszcze niezapisane”).
3. **Odrzucenie zmian.** Kliknij „Odrzuć zmiany”. Wracają zapisane punkty i notatka, a jeśli nic nie było zapisane,
   punkty domyślne i pusta notatka. Przycisk „Odrzuć zmiany” gaśnie.
4. **Punkt strzałkami.** Zaznacz falę klawiszem Tab i naciśnij strzałkę w prawo, potem w lewo. Punkt powinien
   przesunąć się o takt w przód i wrócić. Dolny odtwarzacz nie powinien przy tym przewijać utworu.
5. **Strzałki przy pasku SoundCloud.** Włącz utwór w zakładce „Discover” i wróć do Kreatora setów, tak żeby na
   dole był pasek SoundCloud. Zaznacz falę klawiszem Tab. Strzałka w prawo przesuwa punkt o takt, a z Shift
   o 16 taktów. Utwór na SoundCloud nie przewija się i nie zmienia na następny.
6. **Strzałki na początku i końcu utworu.** Kliknij górną falę (cały utwór) przy lewej krawędzi. Potem zaznacz
   klawiszem Tab dolną, przybliżoną falę i naciskaj strzałkę w lewo, aż punkt stanie na początku utworu. To samo
   zrób przy prawej krawędzi ze strzałką w prawo, aż punkt stanie na końcu. Punkt nigdy nie powinien skoczyć
   w przeciwną stronę niż strzałka.
7. **Wyczyszczenie przejścia.** Otwórz zapisane przejście i kliknij „Wyczyść”. Wracają punkty domyślne i pusta
   notatka, obok widać „Jeszcze niezapisane”, a „Odrzuć zmiany” jest wyłączone. Po zamknięciu i otwarciu panelu
   punkty są te same. Kliknij „Cofnij” w komunikacie na dole (znika po kilku sekundach): wracają zapisane punkty
   i notatka.
8. **Małe okno na stronie rekordbox.** Przy najmniejszym oknie wybierz w drzewie playlistę. Strona sama pokaże
   listy utworów: przy układzie „Obok siebie” obie obok siebie, przy „Jedna lista” wybraną. Nic nie powinno
   wychodzić poza okno w poziomie, także przy bardzo długiej nazwie playlisty.
9. **Zmiana playlisty obok siebie.** Zamknij rekordbox. Utwórz playlistę „Test DJ HQ” przyciskiem „Nowa playlista”
   i wybierz ją. W drzewie kolorem ma być wyróżniona tylko ona, a lista, z której bierzesz utwory, ma spokojny szary
   znacznik. Zaznacz utwór po lewej i kliknij „Dodaj do Test DJ HQ”. Utwór pojawia się po prawej. Kliknij „Cofnij”
   w komunikacie na dole: utwór znika. Potem usuń playlistę testową.
10. **Usunięcie powiadomienia.** Kliknij dzwonek i najedź na powiadomienie. Na końcu wiersza pojawi się krzyżyk
   „Usuń z listy”. Znaczek z przodu pokazuje tylko stan i klikany niczego nie usuwa. Kliknij krzyżyk: wiersz znika.
   Tego nie da się cofnąć. Tak samo działa lista zadań.
11. **Ten sam hot cue dwa razy.** Wejdź w Ustawienia, kartę „Cue”, „Szablony cue”. Kliknij „Nowy” i ustaw w dwóch
   regułach ten sam hot cue. Pod regułami pojawi się komunikat z numerami obu reguł, a obie dostaną czerwone
   obramowanie. Zmień literę w jednej z nich: komunikat i obramowanie znikają. Na koniec kliknij „Odrzuć”.

## Znane ograniczenia

- Sety zostają na tym komputerze. Nie są synchronizowane ani przenoszone.
- Na starcie B może rozjeżdżać się o kilka setnych sekundy. Aplikacja sama to poprawia.
- Oszacowany beatgrid może mieć źle wskazane pierwsze uderzenie taktu.
- Sugestie punktów miksu potrzebują wyraźnej zmiany basu.
- Utwory dłuższe niż 20 minut nie dostają sugestii.
- Utworów bez tonacji lub BPM nie ma w podpowiedziach.
- Po dodaniu utworów energia pojawia się stopniowo.
- Niezapisane przejście jest pamiętane tylko do zamknięcia aplikacji.
- Po powrocie do starszej wersji aplikacji sety mogą się nie wyświetlać.

## Decyzje

- **D1. Sety są zapisane razem z innymi danymi DJ HQ.** Dzięki temu po zmianie nazwy pliku utwór zostaje w secie,
  a cofanie działa tak jak gdzie indziej.
- **D2. Edycja seta nie czeka na inne zadania.** Możesz układać set także wtedy, gdy w tle trwa tagowanie.
- **D3. Zapisane przejście należy do pary utworów w danym secie, nie do numerów slotów.** Zostaje po przestawieniu
  i zamianie slotów.
- **D4. Upuszczenie utworu na zajęte miejsce główne przenosi stary utwór na pierwszą alternatywę.** Nic nie ginie.
- **D5. Utwór wstawiony do slotu jest też zawsze w Banku.** Usunięcie go z Banku zostawia go w slocie.
- **D6. Usuwanie nie pyta o potwierdzenie, ale da się je cofnąć.** Cofnięcie jest odrzucane, jeśli set zmienił się
  później, bo skasowałoby nowsze zmiany.
- **D7. Tonacja pochodzi z tagu pliku, a bez niego z rekordboxa. BPM z ręcznie ustawionego beatgridu, a bez niego
  z rekordboxa.** Gdy któregoś brakuje, utwór ma znacznik „Brak analizy” i nie trafia do podpowiedzi.
- **D8. Energia jest liczona w porównaniu z utworami z Banku i slotów tego seta.** Pliki, które są tylko w chmurze,
  nie są w tym celu pobierane.
- **D9. Deck B milczy przed punktem wejścia.** Są dwa suwaki głośności ustawione na 80% i nie ma crossfadera.
- **D10. Przesunięcie punktu podczas grania zaczyna odsłuch od nowa,** od 16 taktów przed wyjściem z A, żeby od razu
  usłyszeć poprawione przejście.
- **D11. Cue bierzemy z Twojego szkicu w DJ HQ, a bez niego z rekordboxa. Beatgrid: ręczny, potem z rekordboxa,
  potem oszacowany przez DJ HQ.** Najpierw to, co ustawiono ręcznie.
- **D12. Oszacowany beatgrid nie wie, gdzie zaczyna się takt.** Przyjmujemy, że pierwsze uderzenie z bębnami to
  początek taktu.
- **D13. Eksport tworzy nową playlistę na najwyższym poziomie, o nazwie seta.** Gdy nazwa jest zajęta, dostaje
  dopisek 2, 3 i tak dalej. Żadna playlista nie jest nadpisywana.
- **D14. Utwór użyty dwa razy trafia na playlistę raz, w pierwszym miejscu.** Powtórki i utwory, których nie ma
  w rekordboxie, są wymienione w podsumowaniu.
- **D15. Pliki dłuższe niż 20 minut nie dostają sugestii punktów miksu,** bo to zwykle całe miksy.
- **D16. Strona nazywa się „Kreator setów” po polsku i „Set builder” po angielsku.**
- **D17. Niezapisane punkty i notatka czekają w pamięci, osobno dla każdego seta i pary utworów, do zamknięcia
  aplikacji.** Zamknięcie panelu niczego nie gubi i aplikacja o nic nie pyta.
- **D18. Panel przejścia ma skromny przycisk „Odrzuć zmiany”.** Skoro szkic przeżywa zamknięcie panelu, samo
  zamknięcie i otwarcie nie przywraca już zapisanych punktów.
- **D19. Na stronie rekordbox w układzie „Obok siebie” kolorem wyróżniona jest tylko zmieniana playlista.** Lista,
  z której bierzesz utwory, ma spokojny znacznik, żeby nie pomylić jednej z drugą.
- **D20. W szablonach cue długość pętli jest podana w beatach, a w nawiasie w taktach.**
- **D21. Powiadomienie i zadanie usuwa osobny krzyżyk na końcu wiersza,** widoczny po najechaniu myszą albo po
  wejściu klawiaturą. Znaczek stanu nie jest już przyciskiem.

## Audyt UX i UI

Sprawdziliśmy ekrany bety na zrzutach z wymyślonymi danymi, w kodzie i małym pomiarem (położenie elementów
i kontrast napisów). Nie sprawdziliśmy prawdziwego dźwięku, czytnika ekranu ani prawdziwych okien na Windows i Linux.

### Co znaleźliśmy i poprawiliśmy

**Kreator setów**

- W małym oknie Bank, Set i Podpowiedzi stały jedne pod drugimi i nie dało się przeciągnąć utworu do slotu. Teraz
  stoją w dwóch kolumnach.
- Po otwarciu przejścia deck B, notatka i przycisk zapisu chowały się pod dolną krawędzią okna. Teraz są w widoku.
- Zamknięcie panelu kasowało punkty i notatkę. Teraz czekają na powrót.
- Nie było widać, czy przejście jest zapisane. Teraz mówi o tym napis obok przycisku zapisu, a zapis jest wyłączony,
  gdy nie ma czego zapisać.
- Podpowiedzi polecały utwór grający w sąsiednim slocie. Teraz go pomijają, a utwory użyte gdzie indziej są
  oznaczone.
- Punkt na fali dało się ustawić tylko myszą. Teraz działają też strzałki.
- Gdy na dole był pasek SoundCloud, strzałki na fali sterowały SoundCloud, a punkt stał w miejscu. Teraz
  przesuwają punkt, także gdy te same strzałki są w Ustawieniach przypisane do poprzedniego i następnego utworu.
- Na początku i końcu utworu strzałka potrafiła przesunąć punkt w przeciwną stronę. Teraz idzie tylko tam, gdzie
  strzałka, a na samym brzegu nic się nie zmienia.
- Po „Wyczyść” panel dalej pokazywał stare punkty i gubił je po zamknięciu. Teraz od razu pokazuje punkty
  domyślne, a „Cofnij” przywraca zapisane, także gdy fala utworu jeszcze się wczytuje albo się nie wczytała.
- Menu utworu w Banku zaczynało się od slotu 1, nawet gdy pracujesz na innym. Teraz wybrany slot jest na górze.
- Gdy nie udało się wczytać playlist rekordboxa, po prostu ich nie było. Teraz lista „Źródło” to mówi.
- „Dodaj wszystkie widoczne” liczyło także utwory, które już były w Banku. Teraz liczy tylko nowe.
- Wyłączony przycisk eksportu nie mówił dlaczego, a długa nazwa seta była ucięta bez podglądu. Teraz oba
  pokazują to po najechaniu.
- Zapisane przejście różniło się od innych tylko małą ikoną. Teraz ma też znacznik „Zapisane”.

**Strona rekordbox**

- Przy bardzo długiej nazwie playlisty przycisk dodawania wychodził poza okno. Teraz nazwa się skraca.
- W małym oknie po wybraniu playlisty na ekranie nic się nie zmieniało. Teraz listy są bliżej drzewa i strona
  sama je pokazuje.
- Strona twierdziła, że DJ HQ tylko czyta rekordboxa. Teraz mówi, że pozwala zmieniać playlisty.
- Pusta biblioteka nie miała przycisku „Nowa playlista”. Teraz go ma.
- Lista źródłowa i zmieniana playlista były podświetlone tak samo. Teraz tylko zmieniana ma kolor.
- Klawisz Tab przechodził przez każdy utwór osobno. Teraz każda lista to jeden przystanek, a po wierszach
  chodzisz strzałkami.
- Gdy zmienianie playlist było wyłączone, nie było jak przejść do Ustawień. Teraz jest przycisk.
- Ostrzeżenie o My Tag pokazywało nazwy tabel i twierdziło, że My Tag nie ma. Teraz jest zwykłym zdaniem, a gdy
  nie udało się ich wczytać, strona nie mówi, że ich nie ma.
- Nazwy inteligentnych playlist ucinał napis „Inteligentna”. Teraz wystarcza ikona, a słowo jest po najechaniu.
- Tekst odsyłał do playlisty „po lewej”, choć w małym oknie jest wyżej, a przełącznik układu widniał na pustych
  stronach. Oba poprawione.
- Po nieudanym usuwaniu playlisty gubiło się wybrane miejsce. Teraz zostaje.

**Cała aplikacja i powiadomienia**

- Napis „Cofnij” w komunikacie na dole był słabo widoczny w jasnym motywie. Teraz jest ciemniejszy.
- W zwężonym menu „rekordbox” i „Przygotuj” miały tę samą ikonę. Teraz rekordbox ma własną.
- Niewybrane pola przełączników były za blade w ciemnych motywach i w jednej palecie. Teraz są czytelne.
- Gdy powiadomień nie udało się wczytać, aplikacja pisała, że nic nie ma. Teraz mówi o błędzie i pozwala spróbować
  ponownie.
- Znaczek stanu przy powiadomieniu i zadaniu był jednocześnie przyciskiem usuwania. Teraz usuwa osobny krzyżyk.
- Przy chodzeniu klawiszem Tab po Ustawieniach obwódka przełącznika przy dolnej krawędzi okna zostawała poza
  widokiem. Teraz strona przewija się tak, że widać cały przełącznik.

**Analiza utworu, Kolekcja, playlisty, Przygotuj i Ustawienia**

- Po „Znajdź wszystkie” komunikat wskazywał przycisk, którego w wierszu nie było. Teraz nazywa właściwy.
- W oknie „Znajdź na SoundCloud” przycisk „Anuluj” spadał do osobnego wiersza. Teraz mieści się w stopce.
- Błędy szablonu cue były tylko na dole listy. Teraz mówią, których reguł dotyczą, i te reguły są obramowane.
- Długość pętli była raz w beatach, raz w taktach, a wyłączone pole wyglądało na czynne. Teraz jednostka jest jedna,
  z taktami w nawiasie, a wyłączone pole jest wyszarzone.
- Podpowiedź obok przycisku odtwarzania w Analizie utworu była zawsze ucięta. Teraz jest krótsza, a pełna po
  najechaniu.
- Przycisk „Następny” w Analizie utworu był czynny przy pustej liście. Teraz jest wyłączony.
- Czerwone „Usuń” przy każdej playliście było mocniejsze niż „Otwórz”. Teraz robi się czerwone po najechaniu.
- Znaczniki w kolumnie „Do zrobienia” w „Przygotuj” nie zaczynały się pod nagłówkiem. Teraz są równo.

### Czego nie zmieniamy i dlaczego

- **„Następny” w Analizie utworu przy utworze odfiltrowanym z listy.** Przycisk zostaje czynny i otwiera pierwszy
  wynik wyszukiwania, tak jak było przed betą. To przydatne.
- **„Klucz” i „tonacja”.** Starsze określenie jest w dziesiątkach miejsc, to osobna decyzja o słowach.
- **„Energy boost” w polskich podpowiedziach.** To żargon DJ-ski, jak „cue” i „drop”.
- **Wyszarzone nuty spoza tonacji na klawiaturze pianina.** Szarość właśnie to znaczy, a klawisze dalej działają.
- **Małe przyciski z ikoną (20 do 22 px) w gęstych wierszach.** Tak jest w całej aplikacji.
- **Sugerowane cue wypychające deck z widoku przy najmniejszym oknie.** Listę można zwinąć przyciskiem
  „Zwiń listę”, a nowy układ byłby nową funkcją.
- **Ucięty napis „NAGŁ…” w „Przygotuj”.** W aplikacji napis „nagłówek WAV” jest cały. Ucięcie powstawało tylko
  w narzędziu do zrzutów.
