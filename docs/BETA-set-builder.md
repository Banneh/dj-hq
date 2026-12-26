# Beta: Kreator setów

Nowa strona w DJ HQ do układania setów. Jest w menu po lewej, w grupie Crate, z dopiskiem BETA.

## Jak uruchomić

1. Weź najnowszy plik `DJ-HQ-3.11.0-beta…` z folderu `release/`.
2. Zamknij DJ HQ.
3. Otwórz plik i przeciągnij aplikację do folderu Aplikacje, zastępując starą.
4. Przy pierwszym uruchomieniu system może nie chcieć otworzyć aplikacji, bo beta nie ma notaryzacji. Wejdź wtedy
   w Ustawienia systemowe, Prywatność i ochrona, i wybierz „Otwórz mimo to”.

## Test odsłuchu (12 kroków)

Potrzebny jest set z trzema slotami i utworami w Banku (jak go ułożyć: „Układanie seta” niżej). Najlepiej weź dwa
utwory o różnym tempie, które znasz na pamięć.

1. **Posłuchaj razem.** Kliknij slot 1, a potem „Posłuchaj razem” między slotem 1 i 2. Jedno kliknięcie wystarcza:
   po chwili „Wczytywanie dźwięku…” grają oba utwory, w tempie seta, z beatami w tym samym miejscu. Posłuchaj
   przez co najmniej 32 takty. Beaty nie powinny się rozjeżdżać, a obok suwaków głośności „Rozjazd” powinien
   pokazywać najwyżej kilka milisekund.
2. **Spacja.** Kliknij w falę albo w puste miejsce panelu i naciśnij spację: odsłuch staje. Naciśnij jeszcze
   raz: rusza dokładnie z tego samego miejsca. Gdy wybrany jest przycisk, pole albo pole wyboru (np. „Cofnij
   zmianę”), spacja działa na nim, a nie na odsłuch, także gdy na dole widać pasek SoundCloud. Po
   przesunięciu crossfadera albo suwaka głośności spacja dalej zatrzymuje i wznawia odsłuch.
3. **Fragmenty.** Kliknij „Następny fragment”, potem „Poprzedni fragment”. Oba decki przeskakują o 16 taktów
   i dalej grają równo.
4. **Crossfader.** Przesuń suwak A i B pod falami w lewo (słychać tylko A), na środek (oba na pełnej głośności)
   i w prawo (tylko B). Dwuklik na suwaku wraca na środek.
5. **Tempo seta.** U góry strony zmień „Tempo seta” przyciskami + i − albo wpisz liczbę. Odsłuch przechodzi na
   nowe tempo bez zatrzymywania, a przy utworach widać, o ile procent zmieniają tempo (wyróżnione kolorem, gdy ponad
   8%). „Wróć do auto” przywraca medianę BPM głównych utworów. Jeśli kursor stał w polu tempa, gdy analiza się
   kończyła, nowe tempo pojawi się po wyjściu z pola.
6. **Zoom.** Przyciskami + i −, gestem na gładziku albo kółkiem z Cmd (Ctrl) przybliż i oddal fale. Beaty A i B
   stoją nad sobą przy każdym przybliżeniu. To, co jest pod kursorem, zostaje w miejscu, także na początku
   i końcu utworu (obok widać wtedy puste miejsce). Przybliż w czasie grania: fale dalej idą za muzyką.
   Przeciągnij jedną falę: z zaznaczonym „Przewijaj razem” druga idzie z nią.
7. **Kliknięcie w falę podczas grania.** Kliknij w dolną falę decku B. Przeskakuje tylko B i trafia w to samo
   miejsce taktu co A.
8. **Razem od głowic.** Przejdź na zakładkę „Przejście”. Kliknij falę A i falę B w dwóch miejscach, które chcesz
   porównać, i naciśnij „Razem od głowic”. Oba utwory słychać od razu, od tych miejsc.
9. **Pętla.** Kliknij „4 takty” przy „Pętla”. Oba decki kręcą ten sam czterotaktowy kawałek i przy powtórce beaty
   się nie przesuwają. Drugie kliknięcie wyłącza pętlę.
10. **Przejście.** Ustaw wyjście i wejście: kliknięciem cue albo sugestii pod falą, kliknięciem fali z klawiszem
    Alt (Option na Macu) albo przyciskiem „Ustaw wyjście tutaj” i „Ustaw wejście tutaj”. Wyłącz pętlę i naciśnij
    „Od początku przejścia”: B wchodzi dopiero w punkcie wejścia, równo z A. Wpisz notatkę. Przejście zapisuje
    się samo: obok notatki stoi „Zapisuje się samo”, a między utworami pojawia się znacznik „Zapisane”.
11. **Okładki.** Utwory z okładką w pliku mają ją w Kreatorze setów (klikasz ją, żeby posłuchać w dolnym
    odtwarzaczu), na deckach, na stronie rekordbox i w Analizie utworu. Bez okładki widać nutę.
12. **Eksport z alternatywami.** Zamknij rekordbox. Na osobnym secie testowym z alternatywami kliknij „Eksportuj
    do rekordboxa”, zostaw „Z alternatywami” i potwierdź. W rekordboxie pod każdym głównym utworem stoją jego
    alternatywy. Usuń playlistę, a potem sprawdź też „Tylko główne” albo „Alternatywy na końcu” i przycisk
    „Cofnij” w komunikacie na dole.

## Co się dzieje po kliknięciu Play

- **Razem.** „Posłuchaj razem” albo pierwsze „Odtwórz oba decki” wczytuje dźwięk obu plików i startuje je w tej
  samej chwili, oba w tempie seta, bez zmiany wysokości dźwięku. Na początku każdy utwór stoi w swoim punkcie
  startu: hot cue z komentarzem „groove”, bez niego hot cue B, potem pierwsza pełna fraza, a na końcu jedna
  trzecia utworu. B jest dosuwany do tego samego miejsca taktu co A (najwyżej o dwa beaty). Po zmianie głowic
  Play rusza od nich.
- **Przejście od głowic** („Graj od: głowic”). Oba decki ruszają dokładnie od swoich głowic (B nie jest
  dosuwany do taktu A), ale B słychać dopiero od chwili, gdy A dojdzie do punktu wyjścia. „Razem od głowic”
  robi to samo bez wyciszania B.
- **Rozbieg** („Graj od: rozbiegu przed przejściem”, ustawione na początku). A rusza tyle taktów przed wyjściem,
  ile wybrano w „Rozbieg” (domyślnie 16), a B tyle samo przed wejściem. B słychać od punktu wejścia.
- **Od początku przejścia.** Zawsze zaczyna od rozbiegu, także w trakcie grania. To samo dzieje się po zmianie
  wyjścia albo wejścia w trakcie grania, gdy wybrany jest rozbieg.
- **Pętla.** Obejmuje 4, 8 albo 16 taktów od taktu, w którym jest A, i zawraca oba decki w tej samej chwili.
  Kliknięcie w falę A albo przeskok o fragment przenosi ją w nowe miejsce. Wyłącza ją drugie kliknięcie albo
  przejście na zakładkę „Razem”.
- **Pauza i wznowienie.** Pauza zatrzymuje oba decki w tym samym miejscu, Play rusza z niego dalej. Jeśli w czasie
  pauzy zmienisz głowice, punkty, pętlę, tempo albo zakładkę, Play startuje od nowych głowic. Gdy oba utwory się
  skończą, głowice wracają do punktów startu, a następne Play zaczyna od nowa (w „Przejściu” z rozbiegiem od
  rozbiegu).

Inny dźwięk w aplikacji (dolny odtwarzacz, SoundCloud, odsłuch) zatrzymuje decki, a start decków zatrzymuje
tamten. Wybranie innego slotu też zatrzymuje odsłuch.

## Układanie seta

To działa jak w poprzedniej becie.

1. **Nowy set.** Otwórz „Kreator setów”, wybierz „Nowy set” i wpisz nazwę. Pojawią się trzy kolumny: Bank, Set
   i Podpowiedzi, a nad nimi panel „Odsłuch”. Bank i Podpowiedzi możesz zwinąć do paska z boku. W oknie węższym
   niż 1180 px po lewej są zakładki Podpowiedzi, Bank i Dodaj utwory.
2. **Utwory do Banku.** Na zakładce „Dodaj utwory” dodaj utwory przyciskiem „+” albo całą playlistę przyciskiem
   „Dodaj wszystkie widoczne”. Liczy on tylko utwory, których jeszcze nie ma w Banku. Utwory z playlisty, których
   nie masz w kolekcji, są tylko policzone.
3. **Sloty.** Przeciągnij utwór z Banku na listę setu, żeby powstał slot, a drugi na pole „Upuść tu alternatywę”.
   To samo zrobisz z menu przy utworze w Banku. „Ustaw jako główny” zamienia alternatywę z głównym utworem,
   a uchwyt z kropkami przestawia cały slot.
4. **Podpowiedzi.** Kliknij slot, który ma sąsiada z utworem. Utwory z Banku są ułożone od najlepiej pasującego,
   z wynikiem do 100. „Posłuchaj razem” przy podpowiedzi albo alternatywie gra ją z utworem tego slotu.
5. **Zapisane przejście.** Między utworami z zapisanym przejściem przycisk „Posłuchaj przejścia” ma pinezkę
   i znacznik „Zapisane”, a po najechaniu pokazuje notatkę. Po ponownym otwarciu punkty i notatka są takie jak
   przy zapisie.

## Test poprawionych ekranów

Zmiany w rekordboxie rób przy zamkniętym rekordboxie i tylko na playliście testowej, na przykład „Test DJ HQ”.

1. **Małe okno w Kreatorze setów.** Zmniejsz okno do najmniejszego rozmiaru. Bank i Set powinny stać obok siebie,
   więc utwór nadal da się przeciągnąć z Banku do slotu. Kliknij „Posłuchaj przejścia”: strona sama pokaże panel,
   a notatka i „Cofnij zmianę” trzymają się dolnej krawędzi okna.
2. **Wybór innej pary.** Na zakładce „Przejście” zmień punkt i dopisz coś w notatce, a potem od razu kliknij
   inny slot i wróć. Punkt i notatka są takie, jak je zostawiono, bo przejście zapisało się samo, a między utworami
   stoi znacznik „Zapisane”.
3. **Cofnięcie zmiany.** Kliknij „Cofnij zmianę”. Wraca stan sprzed ostatniej zmiany, a każde kolejne kliknięcie
   cofa o jedną zmianę dalej, aż przycisk zgaśnie.
4. **Głowica strzałkami.** Zaznacz dolną falę klawiszem Tab i naciśnij strzałkę w prawo, potem w lewo. Głowica
   przesuwa się o takt w przód i wraca, a z Shift o 16 taktów (bez beatgridu o sekundę, z Shift o 10 sekund).
   Dolny odtwarzacz nie przewija przy tym utworu.
5. **Strzałki przy pasku SoundCloud.** Włącz utwór w zakładce „Discover” i wróć do Kreatora setów, tak żeby na
   dole był pasek SoundCloud. Zaznacz falę klawiszem Tab. Strzałki przesuwają głowicę, a utwór na SoundCloud nie
   przewija się i nie zmienia na następny.
6. **Strzałki na początku i końcu utworu.** Zaznacz dolną falę i naciskaj strzałkę w lewo, aż głowica stanie na
   początku utworu, potem w prawo, aż stanie na końcu. Nigdy nie powinna skoczyć w przeciwną stronę niż strzałka.
7. **Wyczyszczenie przejścia.** Przy zapisanym przejściu kliknij „Wyczyść”. Wracają punkty domyślne i pusta
   notatka, a znacznik „Zapisane” między utworami znika. „Cofnij zmianę” albo „Cofnij” w komunikacie na dole (znika
   po kilku sekundach) przywraca zapisane punkty i notatkę.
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
   regułach ten sam hot cue. Pod regułami pojawi się komunikat z numerami obu reguł, a obie dostaną czerwoną
   kreskę z lewej. Zmień literę w jednej z nich: komunikat i kreski znikają. Na koniec kliknij „Odrzuć”.
12. **Zaokrąglanie tempa w trakcie analizy.** Zrób nowy set z utworów, których DJ HQ jeszcze nie analizował. Gdy
   ich tempo jest jeszcze czytane, wyłącz i po chwili włącz w Ustawieniach „Zaokrąglaj tempo do pełnych BPM”, po
   czym wróć do setu. „Tempo seta” ma być jedno, a każde przejście ma grać w tym samym tempie.
13. **Skróty SoundCloud po zmianie przejścia.** Z paskiem SoundCloud na dole kliknij „Cofnij zmianę”, a potem
   naciśnij N. SoundCloud przechodzi do następnego utworu. Spacja przy panelu nadal włącza i zatrzymuje decki.
14. **Zbliżenie na samym brzegu utworu.** Na fali przewiń na sam początek utworu, ustaw wskaźnik myszy po lewej od
   początku i kilka razy przybliż. Kawałek fali (co najmniej ćwierć widoku) zostaje na ekranie.
15. **Kreator setów.** W angielskiej wersji „Set tempo” pokazuje liczbę z kropką, tak jak wiersze pod spodem. W
   podpowiedziach okładka stoi przy tytule. W „Dodaj utwory” przejdź klawiszem Tab do „+” i naciśnij Enter: fokus
   przechodzi na następny „+”. Pod falami zdanie „Kliknij falę, żeby przestawić głowicę” pojawia się raz.
16. **Strona rekordbox.** W układzie „Obok siebie”, zanim wybierzesz playlistę po prawej, nie ma przycisków
   dodawania i usuwania. Wykonawcy po lewej są czytelni, a filtry nad listą stoją na wspólnym pasku. Otwórz
   inteligentną playlistę z regułami z ostatnich miesięcy: „z ostatnich 2 miesięcy”.
17. **Playlisty.** Najedź na nazwę playlisty na karcie: zmienia kolor, bo kliknięcie ją rozwija.
18. **Analiza utworu.** Ustaw memory cue z pętlą i dopisz opis: widać go w wierszu. Klawiszem Tab przejdź po
   wierszu do „auto” i naciśnij Enter. Otwórz filtr listy i chodź po nim strzałkami. Na klawiaturze pianina litery
   poza tonacją są czytelne, a w polu „rekordbox” tonacja stoi w jednym wierszu.
19. **Kolekcja i Przygotuj.** Filtr mówi „Zakres Wszystkie”. Najedź na uciętego wykonawcę: widać całą nazwę. W
   oknie „Sprawdź nazwy” liczba przy „Wszystkie nazwy” jest czytelna w ciemnym motywie. W „Przygotuj” zdanie o
   konwersji mówi osobno o plikach spoza playlist.
20. **Ustawienia, szablony cue.** Pola wyboru stoją w linii z listami. Zmień coś w szablonie: „Zapisz” zostaje przy
   dolnej krawędzi, dopóki nie zapiszesz albo nie odrzucisz zmian.
21. **Klucz dostępu (tylko jeśli go używasz).** Kliknij „Usuń z tego komputera”: aplikacja najpierw pyta. Wybierz
   „Anuluj”, żeby nic nie usuwać.
22. **Memory cue z klawiatury.** W „Analizie utworu” kliknij „Memory cue”, żeby mieć co najmniej dwa, i naciskaj
   Tab. Fokus idzie przez wiersz, „auto” (przy pętli), ołówek, krzyżyk i dopiero potem do następnego wiersza, a
   Shift+Tab wraca tą samą drogą. Na krzyżyku naciśnij Enter: cue znika, a fokus zostaje na następnym wierszu.
23. **Strzałki w polu tempa.** W Kreatorze setów kliknij pole „Tempo seta” i naciśnij strzałkę w górę, potem w dół.
   Tempo zmienia się o pół BPM, a kursor zostaje w polu. Przyciski „−” i „+” nadal zmieniają o 1 BPM. Przytrzymaj
   strzałkę: każdy krok się liczy i liczba nie cofa się. Potem zrób nowy, pusty set i naciśnij strzałkę w górę w pustym
   polu: pojawia się 60. Wpisz 130 i od razu naciśnij strzałkę w górę: pojawia się 130,5 (po angielsku 130.5).
24. **Maksymalne oddalenie.** Na krótkim utworze (na przykład trzyminutowym) przybliż i oddalaj klawiszem „−” do
   końca, a potem przewiń na początek i na koniec. Utwór zawsze zajmuje co najmniej ćwierć fali.
25. **Przesunięcie decku (jog).** Pod suwakami decków stoją dwa paski z prążkami. Odtwórz oba decki razem i przeciągnij pasek
   decku B w prawo: B gra później (1 piksel to 0,5 ms, z Shiftem 0,1 ms), a odczyt obok pokazuje na przykład „+12,5 ms”.
   Strzałki na zaznaczonym pasku zmieniają o 1 ms (z Shiftem 0,1 ms), Home i podwójne kliknięcie zerują. Przesunięcie jest
   płynne i bez kliknięcia. Przesunięcie zapisuje się samo razem z przejściem, „Cofnij zmianę” przywraca poprzednie.

## Znane ograniczenia

- Sety zostają na tym komputerze. Nie są synchronizowane ani przenoszone.
- Beaty A i B stoją równo tylko na tyle, na ile dokładne są beatgridy obu utworów.
- Rozciąganie tempa brzmi tym gorzej, im dalej od tempa utworu.
- Alternatywy na wyeksportowanej playliście od głównych utworów różnią się tylko kolejnością.
- Plików dłuższych niż 20 minut nie da się odsłuchać w Kreatorze setów.
- Oszacowany beatgrid może mieć źle wskazane pierwsze uderzenie taktu.
- Sugestie punktów miksu potrzebują wyraźnej zmiany basu.
- Utwory dłuższe niż 20 minut nie dostają sugestii.
- Utworów bez tonacji lub BPM nie ma w podpowiedziach.
- Po dodaniu utworów energia pojawia się stopniowo.
- Gdy zapis przejścia się nie uda („Nie zapisano”), zmiany są pamiętane tylko do zamknięcia aplikacji.
- „Cofnij zmianę” pamięta poprzednie stany przejścia tylko do zamknięcia aplikacji.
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
- **D9. Deck B milczy przed punktem wejścia.** Są dwa suwaki głośności ustawione na 80% i nie ma crossfadera
  (od D29 crossfader jest).
- **D10. Przesunięcie punktu podczas grania zaczyna odsłuch od nowa,** od 16 taktów przed wyjściem z A, żeby od razu
  usłyszeć poprawione przejście (od D25 zależy to od „Graj od”).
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
- **D17. Zastąpione: przejście zapisuje się samo.** Wcześniej: niezapisane punkty i notatka czekają w pamięci, osobno dla każdego seta i pary utworów, do zamknięcia
  aplikacji. Wybranie innej pary niczego nie gubi i aplikacja o nic nie pyta.
- **D18. Zastąpione: zamiast „Odrzuć zmiany” jest „Cofnij zmianę”.** Wcześniej: panel przejścia ma skromny przycisk „Odrzuć zmiany”. Skoro szkic przeżywa wybór innej pary, sam powrót
  do pary nie przywraca zapisanych punktów.
- **D19. Na stronie rekordbox w układzie „Obok siebie” kolorem wyróżniona jest tylko zmieniana playlista.** Lista,
  z której bierzesz utwory, ma spokojny znacznik, żeby nie pomylić jednej z drugą.
- **D20. W szablonach cue długość pętli jest podana w beatach, a w nawiasie w taktach.**
- **D21. Powiadomienie i zadanie usuwa osobny krzyżyk na końcu wiersza,** widoczny po najechaniu myszą albo po
  wejściu klawiaturą. Znaczek stanu nie jest już przyciskiem.

- **D22. Oba decki grają w tempie seta.** To tempo wpisane ręcznie, a bez niego mediana BPM głównych utworów
  zaokrąglona do 0,5 („Auto”). BPM utworu to ten z rekordboxa albo z ręcznie ustawionej siatki, a bez niego ten
  z siatki wykrytej przez DJ HQ. Ta sama liczba stoi u góry strony i obowiązuje oba decki w każdej parze, a Play
  czeka, aż zostanie policzona. Po zmianie ustawienia „Zaokrąglaj tempo do pełnych BPM” wykryte tempa są liczone
  od nowa. Dopiero gdy żaden główny utwór nie ma BPM, liczy się siatka decku A. Zakres od
  60 do 200. Utwór w połówkowym albo podwójnym tempie jest liczony tak jak w podpowiedziach.
- **D23. Dźwięk obu decków liczy jeden zegar.** Własny silnik w aplikacji rozciąga tempo bez zmiany wysokości
  i nie pozwala deckom rozjechać się po starcie, przeskoku, pauzie ani w pętli.
- **D24. Panel „Odsłuch” jest zawsze nad kolumnami, jak decki w programach DJ-skich.** A to główny utwór wybranego slotu, B to ostatnio wybrany
  przyciskiem „Posłuchaj razem”, a bez wyboru główny utwór następnego slotu. Wybranie innego slotu zatrzymuje
  odsłuch, a sam z siebie nic nie gra.
- **D25. Dwie zakładki.** „Razem” do zwykłego słuchania i „Przejście” z punktami, cue, sugestiami, notatką,
  rozbiegiem, pętlą i „Razem od głowic”.
- **D26. Zwykłe kliknięcie w falę przestawia głowicę** na najbliższy beat (z Shift na takt). Wyjście i wejście
  ustawia się przyciskiem cue albo sugestii, kliknięciem z Alt albo „Ustaw tutaj”. Strzałki przesuwają głowicę
  o takt, z Shift o 16 taktów.
- **D27. Punkt startu dla „Posłuchaj razem”:** hot cue z komentarzem „groove”, potem hot cue B, potem pierwsza
  pełna 16-taktowa fraza, na końcu jedna trzecia utworu. Zawsze na takcie.
- **D28. Kliknięcie w falę podczas grania przestawia tylko ten deck,** w to samo miejsce taktu co drugi. Przy
  wspólnym starcie na zakładce „Razem” przesuwa się B, najwyżej o dwa beaty; na „Przejściu” oba decki ruszają
  od swoich głowic.
- **D29. Crossfader:** na środku oba utwory są na pełnej głośności, w bok cichnie tylko ten po drugiej stronie.
  Suwaki głośności zostały (80%).
- **D30. Zoom jest wspólny i liczony w beatach seta,** więc beaty A i B stoją nad sobą. „Przewijaj razem” jest
  włączone. W czasie grania fale idą za głowicami, a ręczne przewinięcie zatrzymuje to do następnego Play albo
  kliknięcia w falę. Zoom tego nie zatrzymuje: miejsce pod kursorem zostaje, a fale dalej idą za głowicami. Przy
  największym i najmniejszym przybliżeniu kolejny zoom nic nie zmienia. Poza początkiem i końcem utworu widać
  puste miejsce.
- **D31. Siatka na fali:** beaty i takty tylko wtedy, gdy są od siebie o co najmniej 8 pikseli, frazy 16 taktów
  zawsze.
- **D32. Eksport pyta, co wstawić na playlistę:** z alternatywami (domyślnie), tylko główne albo alternatywy na
  końcu. Aplikacja pamięta wybór. Utwór, który stoi już wyżej, jest pominięty i wymieniony w podsumowaniu,
  a alternatywa będąca gdzieś głównym utworem zostaje tylko na swoim głównym miejscu.
- **D33. Okładki to obrazy zapisane w plikach.** W Kreatorze setów okładka jest przyciskiem odsłuchu, na deckach,
  stronie rekordbox i w Analizie utworu tylko się pokazuje.
- **D34. Linie taktów i fraz na falach decków.** Przed: białe o różnej jasności. Po: jak w Analizie utworu, jasna
  linia taktu i turkusowa linia frazy.
- **D34. Napisy na falach (cue, OUT, IN).** Przed: inna czcionka. Po: ta sama co na falach w Analizie utworu.
- **D34. Energia przy utworze.** Przed: cyfry różnej szerokości. Po: równe, jak BPM i czas obok.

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

## Audyt UX i UI 2 (design system)

Porównaliśmy zrzuty nowych i zmienionych ekranów bety (wymyślone dane, wszystkie palety, jasny i ciemny motyw, małe
okno) z resztą aplikacji i sprawdziliśmy przyczyny w kodzie; prawdziwego dźwięku, czytnika ekranu ani okien na
Windows i Linux nie sprawdzaliśmy.

### Co znaleźliśmy i poprawiliśmy

**Kreator setów**

- Tempo było analizowane różnie, gdy w trakcie przełączyło się zaokrąglanie. Teraz cały set ma jedno tempo.
- Gdy kliknęło się coś w panelu przejścia, skróty SoundCloud przestawały działać. Teraz działają, a panel zatrzymuje
  dla siebie tylko spację i klawisze fali.
- Przybliżenie na brzegu utworu potrafiło pokazać puste pole. Teraz zawsze widać kawałek fali.
- Tempo seta w wersji angielskiej miało przecinek. Teraz liczba jest zapisana w języku aplikacji.
- Okładka w podpowiedziach uciekała daleko pod tytuł. Teraz stoi przy nim.
- Po „+” klawiatura gubiła miejsce. Teraz przechodzi na sąsiedni przycisk.
- Błąd wczytywania setów nie miał własnego nagłówka, jedno zdanie pomocy powtarzało się dwa razy, nazwa playlisty
  po eksporcie zlewała się ze zdaniem, „Zmień nazwę” miało inną ikonę, długa nazwa seta łamała nagłówek, a kolumny
  nie miały cienia jak inne karty. Poprawione.

**Strona rekordbox, playlisty i powiadomienia**

- Bez wybranej playlisty widniał przycisk „Dodaj do” bez nazwy. Teraz przycisków wtedy nie ma.
- Wykonawcy po lewej byli ucięci prawie w każdym wierszu. Teraz mieszczą się lepiej.
- Filtry wyglądały jak zwykły tekst albo luźne karty. Teraz stoją na pasku, jak w reszcie aplikacji.
- Reguła po polsku brzmiała „z ostatnich 2 miesiące”, nagłówki błędów zaczynały się małą literą, nieczytelne reguły
  były kartą w karcie, a nazwa playlisty na karcie nie reagowała na najechanie. Poprawione.
- Zbędny odstęp nad listami i przesunięty znacznik „nowe” w powiadomieniach. Poprawione.

**Analiza utworu**

- Błędu w filtrze listy nie dało się przeczytać, bo był ucięty. Teraz łamie się na kilka wierszy.
- Litery i numery oktaw na klawiaturze pianina były za blade. Teraz są czytelne; klawisze poza tonacją dalej są szare.
- Nazwa memory pętli była ucięta do jednej litery. Teraz widać własny opis w całości.
- Przełącznika „auto”, opisu i usuwania memory cue nie dało się obsłużyć klawiaturą, a filtr nie reagował na
  strzałki. Teraz działają.
- Pole wyboru wyglądało jak przełącznik jednej z opcji, tonacja łamała się na dwa wiersze, poprawki fraz były ramką
  w karcie, a playlista, której nie udało się odczytać, pokazywała „0”. Poprawione.

**Kolekcja, playlisty i Przygotuj**

- Liczba przy „Wszystkie nazwy” była za blada w ciemnym motywie. Teraz jest czytelna.
- Ucięty wykonawca nie miał podglądu, a komunikaty „Usuwanie plików” i „Ten plik jest na innej playliście” miały
  zielony znaczek sukcesu. Teraz jest podgląd i neutralny znaczek.
- „W Wszystkie”, „Otwórz Przygotowanie” i zdanie o plikach do konwersji brzmiały źle albo niejasno. Poprawione.
- Liczba i rozmiar kopii zapasowych czytały się jak jedna liczba z przecinkiem. Rozmiar jest w nawiasie.
- Ramki folderów dotykały tekstu, błąd sprawdzania plików miał małą literę po kropce, a przycisk w wąskim oknie
  spadał pod znacznik. Poprawione.

**Ustawienia**

- Usunięcie klucza dostępu działało jednym kliknięciem, a komunikat po nim znikał. Teraz aplikacja pyta i mówi, co
  się stało.
- Po usunięciu szablonu cue przycisk „Zapisz” był poza ekranem. Teraz zostaje w widoku, dopóki jest co zapisać.
- Reguły szablonu były ramkami w karcie, pola wyboru stały krzywo, przyciski obok pól były niższe od pól, a dwa
  zdania brzmiały niezgrabnie. Poprawione.

### Czego nie zmieniamy i dlaczego

- **Zmiana kolejności playlist i folderów w drzewie rekordboxa z klawiatury.** Dziś działa tylko przeciąganie.
  Trzeba by dodać do menu „Przenieś wyżej” i „Przenieś niżej”, a to nowa funkcja i Twoja decyzja.
- **Pusty kwadrat zamiast okładki, której nie da się wczytać.** Drobiazg; poprawka dotyka też Kolekcji.
- **Suwaki głośności opisane tylko „A” i „B”.** Drobiazg wymagający nowego napisu i układu.
- **Raport eksportu bez liczby utworów, które rekordbox sam pominął.** Może się zdarzyć tylko, gdy dwa pliki są
  w rekordboxie jednym utworem.
- **Zdanie o sugerowanych cue widoczne także, gdy nie ma czego dodać.** Drobiazg.
- **Blade komunikaty o aktualizacji i ponownym uruchomieniu na karcie klucza dostępu.** Drobiazg wymagający innego
  układu karty.
- **„Klucz” i „tonacja”.** Jak w pierwszym audycie: to osobna decyzja o słowach.
- **Szare klawisze pianina.** Pierwszy audyt zostawił je z bladymi literami; litery są teraz ciemniejsze, bo nie dało
  się ich czytać, a szarość klawisza dalej znaczy „poza tonacją”.
- **D35. Strona układa się od listy setu.** Kolumny zajmują tyle wysokości, ile zostawia panel „Odsłuch”. Slot to
  jeden wiersz z numerem i uchwytem z lewej, wybrany slot jest podświetlony i przewija się do widoku.
  Utwory na deckach mają w wierszach literę A albo B.
- **D36. Panel „Odsłuch” jest niższy.** Pasek narzędzi, fale, a pod nimi jeden rząd: deck A, mikser (suwaki
  głośności, crossfader, blokada tonacji) i deck B. „Przewijaj razem” jest przyciskiem, a opis myszy
  i klawiatury jest pod znakiem zapytania.
- **D37. „Ukryj decki”.** Panel zwija się do paska z Play, dwoma utworami i przyciskiem „Pokaż decki”. Granie
  trwa dalej, a „Posłuchaj razem”, „Posłuchaj przejścia” i wybór utworu na decku B pokazują panel z powrotem.
  Panel jest domyślnie pokazany w każdym oknie (D39).
- **D38. Jeden układ.** Dawny wybór „Trzy kolumny” albo „Dwie kolumny” zniknął z menu „Więcej”. Zostają trzy kolumny od
  1180 px i zakładki po lewej w węższym oknie; zwijanie kolumn jest w D40.
- **D39. Panel „Odsłuch” jest zawsze na miejscu i domyślnie otwarty**, w oknie każdej wielkości. Bez utworu na decku zachowuje
  pełny układ i wysokość: puste pasy fal z jednym zdaniem, linie decków z kreską, Play wyłączony. „Ukryj decki” zostaje wyborem użytkownika.
- **D40. Zwijane kolumny.** Bank i Podpowiedzi (a w wąskim oknie lewa kolumna z zakładkami) mają przycisk zwijania. Zwinięta
  kolumna to pasek 40 px z przyciskiem „Pokaż” i nazwą napisaną pionowo; Set zajmuje wolne miejsce. Wybór jest zapamiętany osobno dla każdej kolumny.
- **D41. Tempo seta jest w panelu „Odsłuch”**, w pasku narzędzi i w pasku zwiniętego panelu, a nie w nagłówku strony. „Auto” to
  teraz przełącznik „Z utworów”: wciśnięty, gdy decki grają w tempie policzonym z utworów; wciśnięcie go przy stałym tempie wraca do liczonego.
- **D42. Set otwiera się na pierwszym slocie z głównym utworem.** Deck A ładuje ten utwór, deck B następny slot, nic nie gra.
  Slot wybrany przez użytkownika zostaje wybrany. Pusty set niczego nie wybiera.
- **D43. Czytelniejsze sloty, litery decków i przejście.** W slocie widać tylko numer, a uchwyt zajmuje jego miejsce po najechaniu;
  wybrany slot to jedno tło. Litery A i B to neutralna etykieta aplikacji. Na zakładce „Przejście” każdy deck ma jeden wiersz bez
  zawijania: tekst wyjścia lub wejścia, przycisk ustawiający punkt i punkty w jednej linii przewijanej w bok.
- **D44. Zgodność z systemem projektowym aplikacji.** Pasek panelu i wybory przejścia mają wygląd paska cue z Analizy utworu
  (grupy rozdzielone cienką linią, włączone pola w kolorze akcentu), Play jest okrągłym przyciskiem jak tam, liczby czytane przez DJ-a są
  czcionką mono, a wiersze utworów mają co najmniej 60 px (alternatywy 44 px).
- **D45. Przesunięcie decku (jog).** Każdy z dwóch decków ma pasek z prążkami (przeciągnięcie, strzałki, Home, podwójne
  kliknięcie) i odczyt w ms, od -250 do 250 ms. Dodatnia wartość oznacza, że deck gra później. Podczas grania to płynna zmiana
  prędkości (najwyżej 4 %, 10 ms trwa około 0,25 s) przez ten sam czytnik, więc blokada tonacji zostaje, a po zatrzymaniu
  przesuwa się głowica. Przesunięcia należą do pary i są zapisywane z przejściem (jak punkty i notatka); eksport do rekordboxa
  się nie zmienia.
