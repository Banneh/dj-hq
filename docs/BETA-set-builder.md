# Beta: Kreator setów

Nowa strona w DJ HQ do układania setów. Jest w menu po lewej, w grupie Crate, z dopiskiem BETA.

## Jak uruchomić

1. Weź plik `DJ-HQ-3.11.0-beta.24-mac-arm64.dmg` z folderu `release/`.
2. Zamknij DJ HQ.
3. Otwórz plik i przeciągnij aplikację do folderu Aplikacje, zastępując starą.
4. Przy pierwszym uruchomieniu system może nie chcieć otworzyć aplikacji, bo beta nie ma notaryzacji. Wejdź wtedy
   w Ustawienia systemowe, Prywatność i ochrona, i wybierz „Otwórz mimo to”.

## Test w 10 krokach

1. **Nowy set.** Otwórz „Kreator setów”, wybierz „Nowy set” i wpisz nazwę. Powinny pojawić się trzy kolumny:
   Bank, Set i Podpowiedzi.
2. **Utwory do Banku.** Przejdź na zakładkę „Dodaj utwory”. Dodaj kilka utworów z całej kolekcji przyciskiem „+”,
   potem wybierz w polu „Źródło” playlistę i dodaj wszystkie widoczne. Dodane utwory dostają znacznik „W Banku”.
   Utwory z playlisty, których nie masz w kolekcji, są tylko policzone.
3. **Szybki odsłuch.** Kliknij trójkąt przy utworze. Utwór gra w dolnym odtwarzaczu, a pod jego wierszem pojawia
   się fala. Kliknięcie w falę przewija utwór.
4. **Sloty.** Przeciągnij utwór z Banku na listę setu, żeby powstał slot. Przeciągnij drugi utwór na pole „Upuść tu
   alternatywę”. Slot powinien mieć utwór główny i alternatywę. To samo zrobisz bez przeciągania, z menu przy
   utworze w Banku.
5. **Zamiana.** Przy alternatywie kliknij „Ustaw jako główny” (ikona dwóch strzałek). Utwory zamieniają się
   miejscami. Potem przeciągnij cały slot za uchwyt z kropkami na inne miejsce.
6. **Podpowiedzi.** Kliknij slot, który ma sąsiada z utworem. W prawej kolumnie utwory z Banku są ułożone od
   najlepiej pasującego. Przy każdym jest wynik do 100 i krótkie opisy: tonacja, BPM i energia.
7. **Przejście na cue.** Kliknij „Posłuchaj przejścia” między dwoma utworami, które mają cue. Na falach widać cue,
   pętle oraz punkty OUT i IN. Domyślnie aplikacja traktuje hot cue A jako wejście, a hot cue E jako wyjście.
   Kliknij „Odtwórz oba decki”. Odsłuch zaczyna się 16 taktów przed wyjściem z A. B słychać dopiero od jego punktu
   wejścia i powinien grać równo z A.
8. **Przejście bez cue.** Otwórz parę z utworem, który nie ma cue. Na fali widać przerywane linie z sugestiami
   (break, drop, outro). Kliknij blisko sugestii: punkt ustawi się dokładnie na niej. Kliknij w innym miejscu:
   punkt przyciągnie się do taktu. Z klawiszem Shift przyciągnie się do frazy 16 taktów.
9. **Zapis z notatką.** Wpisz notatkę, kliknij „Zapisz przejście” i zamknij panel. Między tymi utworami pojawi się
   ikona pinezki, a po najechaniu zobaczysz notatkę. Otwórz przejście ponownie: punkty i notatka są takie jak przy
   zapisie.
10. **Eksport i cofnięcie.** Zamknij rekordbox. Zrób osobny set testowy, kliknij „Eksportuj do rekordboxa”
    i potwierdź. Od razu kliknij „Cofnij” w komunikacie na dole: znika on po kilku sekundach. Potem wyeksportuj
    set jeszcze raz i otwórz rekordbox: powinna być nowa playlista o nazwie seta, z utworami w kolejności slotów.
    Na koniec usuń ją w rekordboxie.

## Znane ograniczenia

- Sety zostają na tym komputerze. Nie są synchronizowane ani przenoszone.
- Na starcie B może rozjeżdżać się o kilka setnych sekundy. Aplikacja sama to poprawia.
- Oszacowany beatgrid może mieć źle wskazane pierwsze uderzenie taktu.
- Sugestie punktów miksu potrzebują wyraźnej zmiany basu.
- Utwory dłuższe niż 20 minut nie dostają sugestii.
- Utworów bez tonacji lub BPM nie ma w podpowiedziach.
- Po dodaniu utworów energia pojawia się stopniowo.
- Z klawiatury można wybrać cue i sugestie, a dowolne miejsce przejścia ustawia się myszą.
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
