# DJ HQ

[English](README.md) · **Polski**

**DJ HQ porządkuje twoją kolekcję muzyki i bibliotekę rekordboxa. Możesz podłączyć integracje z innymi aplikacjami.**

**[Strona pobierania](https://banneh.github.io/dj-hq-site/)** wybiera instalator pasujący do twojego komputera i prowadzi przez pierwsze uruchomienie.

![DJ HQ z listą Brakujące: każdy utwór, którego jeszcze potrzebujesz, z linkiem do pobrania albo do sklepu](docs/screens/missing-light.png)

DJ HQ to darmowa aplikacja na komputer dla DJ-ów. Pracuje na folderach,
w których trzymasz muzykę, i na twojej bibliotece rekordboxa: pokazuje tonację
i BPM utworów, poprawia tagi, konwertuje pliki, których twój odtwarzacz Pioneer
nie odtworzy, przenosi nowe pobrania do kolekcji i eksportuje playlisty
rekordbox. Wszystko działa na twoim komputerze i nic nie jest nigdzie wysyłane.

Aplikacja działa po polsku i po angielsku: domyślnie w języku twojego systemu,
a zmienisz to w **Ustawienia > Język**.

## Spis treści

- [Co robi DJ HQ](#co-robi-dj-hq)
  - [Integracje](#integracje)
- [Instalacja](#instalacja)
  - [Pobieranie](#pobieranie)
  - [Pierwsze uruchomienie](#pierwsze-uruchomienie)
  - [Aktualizacje](#aktualizacje)
- [Pierwsze kroki](#pierwsze-kroki)
- [Korzystanie z DJ HQ](#korzystanie-z-dj-hq)
  - [Brakujące: utwory, których jeszcze potrzebujesz](#brakujące-utwory-których-jeszcze-potrzebujesz)
  - [Mam: utwory, które już są w twoim folderze](#mam-utwory-które-już-są-w-twoim-folderze)
  - [Discover: SoundCloud w aplikacji](#discover-soundcloud-w-aplikacji)
  - [Twoje polubienia](#twoje-polubienia)
  - [Nowe: co się zmieniło od ostatniego razu](#nowe-co-się-zmieniło-od-ostatniego-razu)
  - [Pobrane: nowe pliki do kolekcji](#pobrane-nowe-pliki-do-kolekcji)
  - [Spoza playlisty: pliki, których SoundCloud nie zna](#spoza-playlisty-pliki-których-soundcloud-nie-zna)
  - [Przygotuj na odtwarzacz: tagi, konwersja i rekordbox](#przygotuj-na-odtwarzacz-tagi-konwersja-i-rekordbox)
  - [Wygląd, wyszukiwanie i pasek boczny](#wygląd-wyszukiwanie-i-pasek-boczny)
  - [Ustawienia](#ustawienia)
  - [Więcej niż jeden folder](#więcej-niż-jeden-folder)
  - [AIFF zamiast WAV i przeniesienie folderu](#aiff-zamiast-wav-i-przeniesienie-folderu)
  - [Więcej niż jedna playlista](#więcej-niż-jedna-playlista)
  - [Inny komputer albo kopia zapasowa](#inny-komputer-albo-kopia-zapasowa)
  - [Synchronizacja między komputerami](#synchronizacja-między-komputerami)
- [Wskazówki i rozwiązywanie problemów](#wskazówki-i-rozwiązywanie-problemów)
- [Twoje pliki i twoje dane](#twoje-pliki-i-twoje-dane)
- [Szczegóły techniczne (po angielsku)](README.md#technical-details)
- [Licencja](#licencja)

## Co robi DJ HQ

*Kolekcja* to folder (albo foldery), w którym trzymasz muzykę, a DJ HQ pracuje
na całej. Przełącznik na górze paska bocznego ma obok każdej podłączonej
playlisty pozycję **Cała kolekcja**. Strony **Kolekcja**, **Pobrane**,
**Analiza utworu**, **rekordbox**, **Kreator setów** i **Przygotuj na
odtwarzacz** działają tam bez żadnej playlisty.

- **Kolekcja** wypisuje twoje pliki i znajduje kopie jednego nagrania.
- **Pobrane** obserwuje twój folder Pobrane i jednym kliknięciem przenosi nowe
  pliki do kolekcji, bez zmiany nazw. DJ HQ zagląda do archiwów zip
  z Bandcamp.
- **Analiza utworu** pokazuje tonację i BPM utworów, pozwala sprawdzić je ze
  słuchu i ustawić beat grid oraz punkty cue.
- **rekordbox**: DJ HQ czyta tonacje, BPM, cue i playlisty z twojej biblioteki
  rekordboxa. Zapisuje w niej tylko za twoją zgodą, po kopii bazy i tylko wtedy,
  gdy rekordbox jest zamknięty.
- **Przygotuj na odtwarzacz** zapisuje tagi wykonawcy i tytułu tak, jak czyta
  je rekordbox, konwertuje pliki, których twój odtwarzacz Pioneer nie odtworzy
  (w tym samym miejscu, więc punkty cue przetrwają), i eksportuje playlistę
  rekordbox. W całej kolekcji zmienia tylko pliki albo folder, który wybierzesz.
- **Kreator setów** (beta) planuje set w fazach z zakresem energii, pokazuje, co
  pasuje dalej po tonacji, BPM i energii, i gra przejścia na dwóch deckach.
  Ustawione przejścia zapisują się same, a **Cofnij zmianę** cofa o jeden krok.
- Każdy plik można **odsłuchać** w aplikacji.
- **Synchronizacja między komputerami** sprawia, że twoje ustawienia, playlisty
  i to, co DJ HQ wie o twoich plikach, są takie same na każdym komputerze,
  którego używasz, dzięki folderowi na twoim dysku w chmurze.

### Integracje

SoundCloud to główna integracja. Wybierasz ją przy pierwszym
uruchomieniu i możesz to zmienić w **Ustawienia > Integracje**. Gdy jest
wyłączona, DJ HQ w ogóle nie łączy się z SoundCloud, a twoje playlisty zostają
w stanie z ostatniego wczytania. Przełącznik jest taki sam na wszystkich
synchronizowanych komputerach.

**Bez playlisty** strony **Discover** (soundcloud.com w aplikacji) i **Twoje
polubienia** są porównywane z twoją kolekcją, a utwór grający w Discover ma
przyciski **Za darmo** i **Kup**.

**Z playlistą** (publiczną, prywatną przez link udostępniania albo twoją stroną
polubień) DJ HQ porównuje też ją z twoją kolekcją, po nazwach i długościach.
Każda playlista jest dopasowywana do całej kolekcji, więc utwór, który jest na
trzech playlistach, to nadal jeden plik.

- **Brakujące** wypisuje każdy utwór z playlisty, którego jeszcze nie ma
  w twoim folderze, z przyciskiem **Za darmo** albo **Kup**, który otwiera
  bramkę pobierania albo sklep. Linki są szukane w przycisku
  pobierania utworu *i* w jego opisie.
- **Mam** pokazuje plik każdego utworu, który masz, i oznacza
  wszystko, co jeszcze wymaga tagów, konwersji albo można podmienić z MP3 na
  plik bezstratny. Taki utwór ma jeden przycisk **Lepsza wersja**, który
  otwiera sklep; darmowe pobieranie, często ten sam plik MP3, jest w menu
  **⋯** wiersza.
- **Nowe** zbiera utwory dodane do playlisty i pliki, które trafiły do twojego
  folderu od ostatniego razu.
- **Kolekcja** znajduje utwór dla plików, których nie ma jeszcze na żadnej
  playliście (**Pokaż > Bez playlisty**), żeby można było je dodać.
- W **Discover** jednym kliknięciem dodajesz albo lubisz to, czego słuchasz.
  Kliknięcie okładki w dowolnym miejscu DJ HQ odtwarza tam utwór.

Playlista jest sprawdzana ponownie co 15 minut, gdy okno jest otwarte, i za
każdym razem, gdy klikniesz **Odśwież**. DJ HQ zapisuje coś na SoundCloud tylko
wtedy, gdy poprosisz o to na stronie Discover, gdzie logujesz się na własne konto;
pozostałe odczyty z SoundCloud biorą tylko to, co widzi każdy z linkiem, i nie wymagają
logowania.

**Playlisty z YouTube, TIDAL i Apple Music** działają tak samo: wklej link
w **Dodaj playlistę**. Playlisty z YouTube i Apple Music muszą być publiczne,
a w TIDAL logujesz się na swoje konto. DJ HQ tylko je czyta, sprawdza zmiany
i trzyma na tym komputerze, poza synchronizacją. Apple Music pokazuje najwyżej
300 pierwszych utworów playlisty, a DJ HQ mówi o tym, gdy tak się stanie.

## Instalacja

### Pobieranie

Najprościej przez [stronę pobierania](https://banneh.github.io/dj-hq-site/):
rozpoznaje twój komputer i proponuje właściwy plik. Możesz też pobrać najnowszą
wersję ze [strony Releases](https://github.com/Banneh/dj-hq/releases/latest):

| Twój komputer | Plik do pobrania |
| --- | --- |
| Mac z Apple Silicon (M1 lub nowszy) | `DJ-HQ-<version>-mac-arm64.dmg` |
| Mac z procesorem Intel | `DJ-HQ-<version>-mac-x64.dmg` |
| Windows | `DJ-HQ-Setup-<version>.exe` |

> [!TIP]
> Nie wiesz, jakiego masz Maca? Otwórz menu Apple i wybierz **Ten Mac**. Jeśli widać
> *Czip: Apple M…*, potrzebujesz pliku dla Apple Silicon; jeśli
> *Procesor: Intel…*, pliku dla Intela.

Aplikacja na Maca wymaga macOS 13 lub nowszego (od wersji 3.8.3).

Nic więcej nie trzeba instalować; ffmpeg jest w zestawie.

DJ HQ jest na Maca i Windows.

### Pierwsze uruchomienie

**macOS**

Otwórz plik DMG, przeciągnij **DJ HQ** do folderu **Aplikacje** i kliknij dwa razy.
Aplikacja na Maca jest podpisana certyfikatem Apple Developer ID i notaryzowana
przez Apple (od wersji 3.7.4), więc macOS tylko raz zapyta, czy otworzyć aplikację
pobraną z internetu. Wersje sprzed 3.7.4 nie były podpisane: przy nich otwórz
**Ustawienia systemowe > Prywatność i ochrona** i kliknij **Otwórz mimo to** obok
komunikatu o zablokowaniu „DJ HQ”.

**Windows**

Instalator dla Windows nie jest jeszcze podpisany certyfikatem Microsoftu.

SmartScreen powie, że ochronił twój komputer. Kliknij **Więcej informacji**,
a potem **Uruchom mimo to**.

### Aktualizacje

DJ HQ sprawdza w serwisie GitHub, czy jest nowsza wersja, przy każdym uruchomieniu,
a potem tak często, jak ustawisz w **Ustawienia > O aplikacji** (co godzinę, co 6 godzin,
codziennie albo co tydzień; domyślnie codziennie), i pobiera ją w tle (od wersji 3.7.5). Mała informacja na dole paska bocznego pokazuje pobieranie,
a potem przycisk **Uruchom ponownie i zainstaluj**: kliknij go, żeby zainstalować
nową wersję od razu, albo pracuj dalej, a zainstaluje się, gdy zamkniesz DJ HQ.
Playlisty i ustawienia zostają tam, gdzie były. W wąskim oknie ta informacja jest
przyciskiem **Aktualizacja** w wierszu pod tytułem strony, z tymi samymi akcjami.
**⋯ > Sprawdź aktualizacje…** sprawdza od razu.

Jeśli aktualizacja nie może zainstalować się sama (wersje sprzed 3.7.5),
informacja ma zamiast tego przycisk **Pobierz**: zainstaluj nową wersję
w miejsce starej.

Pierwsze uruchomienie po aktualizacji pokazuje, co się zmieniło, wersja po wersji,
od tej, która była wcześniej. **⋯ > Co nowego…** (także w Ustawieniach) pokazuje całą
listę w dowolnej chwili.

## Pierwsze kroki

![Ekran powitalny prosi o folder z muzyką i link do playlisty](docs/screens/welcome.png)

Przy pierwszym uruchomieniu kliknij **Skonfiguruj DJ HQ**. Potem jest kilka
kroków:

1. **rekordbox.** DJ HQ szuka twojej biblioteki rekordboxa i ją czyta. Czytanie
   nigdy jej nie zmienia. Zapis jest wyłączony, dopóki nie włączysz **Aktualizuj
   rekordboxa razem z moimi plikami**; DJ HQ najpierw robi kopię bazy i zapisuje
   tylko wtedy, gdy rekordbox jest zamknięty.
2. **Foldery z muzyką.** DJ HQ proponuje foldery z twojej biblioteki
   rekordboxa. Wybierz je albo kliknij **Dodaj folder**. DJ HQ tylko je czyta,
   dopóki nie poprosisz go o zmianę pliku.
3. **SoundCloud.** Powiedz, czy z niego korzystasz. Po wybraniu **Tak,
   korzystam z SoundCloud** możesz wkleić link do playlisty albo zrobić to
   później: adres publicznej playlisty, link prywatnej playlisty z **Share**
   (kończy się na `/s-` i kodzie, a każdy, kto go ma, widzi playlistę, więc
   zachowaj go dla siebie) albo adres swojej strony polubień
   (`https://soundcloud.com/you/likes`). Po wybraniu **Nie, nie teraz** DJ HQ nie
   łączy się z SoundCloud.
4. **Zanim zaczniemy.** Do którego folderu trafiają pobrane pliki i czy
   dokładne dopasowania mogą same trafiać do kolekcji, na jakim odtwarzaczu
   grasz oraz WAV czy AIFF. Kliknij **Zacznij korzystać z DJ HQ**. Wszystko
   można potem zmienić w Ustawieniach.

Z playlistą DJ HQ wczytuje ją, skanuje foldery i dopasowuje pliki do utworów.
Przy kilkuset utworach trwa to kilka sekund. Jeśli SoundCloud nie udostępni niektórych
utworów (usuniętych, zablokowanych w twoim kraju albo prywatnych
i nieudostępnionych przez link), stan playlisty powie, ilu nie udało się odczytać.

Żeby później zmienić link playlisty, na przykład po ustawieniu jej jako
prywatnej, użyj **Ustawienia > Zmień link…**. Nowy link jest
najpierw wczytywany; twoje dopasowania, zmienione nazwy i oznaczenia nowości zostają,
a jeśli nowego linku nie da się odczytać, zostaje stary. Jeśli pod nowym
linkiem brakuje utworów, które są teraz na playliście (inna playlista albo utwory,
których nie da się odczytać), DJ HQ mówi, ilu, i pyta, zanim cokolwiek zmieni,
bo te utwory znikną z playlisty razem z dopasowaniami.

![Zanim zaczniemy: folder pobranych plików, docelowy odtwarzacz, podfoldery i wygląd, pytanie zadawane raz](docs/screens/setup.png)

Podczas uruchamiania okno pokazuje **Wczytywanie biblioteki…**, dopóki dane nie
będą gotowe. Z playlistą trafiasz na listę **Brakujące**, a pasek boczny
pokazuje, jaka część playlisty jest już w twoim folderze. Bez niej pracujesz na
całej kolekcji.

Za pierwszym razem DJ HQ proponuje minutowe oprowadzanie, które pokazuje, do
czego służy każda lista. Działa na kilku przykładowych utworach, więc możesz
je obejrzeć, zanim cokolwiek podłączysz (na ekranie powitalnym jest do tego
przycisk), a twoje playlisty i pliki zostają nietknięte. Kliknij **Nie teraz**,
żeby je pominąć; **⋯ > Oprowadź mnie** powtarza je w każdej chwili.

![Oprowadzanie: krótka karta objaśnia każdą część aplikacji na przykładowych danych, a reszta jest przygaszona](docs/screens/tour.png)

> [!NOTE]
> Na tym etapie nic nie jest przemianowywane, przenoszone ani nadpisywane.
> DJ HQ tylko czyta twój folder, dopóki nie poprosisz o zapisanie tagów,
> konwersję pliku albo przeniesienie pobranego pliku.

## Korzystanie z DJ HQ

### Brakujące: utwory, których jeszcze potrzebujesz

Na tej liście spędzisz najwięcej czasu: każdy utwór z playlisty, którego nie
ma w twoim folderze, z linkami, pod którymi go zdobędziesz.

- **Za darmo** to darmowe pobieranie: bramka w stylu Hypeddit, plik
  udostępniony na Dysku Google albo w Dropboksie, albo przycisk pobierania
  samego SoundCloud. Niebieski przycisk pobiera od razu, bez przeglądarki:
  pliki z Dysku i Dropboksa, linki wprost do pliku audio oraz przycisk
  SoundCloud po zalogowaniu na Discover. Bramka pobierania otwiera się
  w przeglądarce.
- **Kup** to sklep: Bandcamp, Beatport, Juno, Traxsource i podobne. Gdy utwór
  ma oba linki, „Kup” jest pierwszy, bo sklepy sprzedają pliki bezstratne,
  a darmowe pobieranie to często MP3. Najedź na przycisk, żeby zobaczyć, dokąd
  prowadzi.
- **Szukanie linków.** Gdy wgrywający nie podał linku do sklepu, DJ HQ szuka
  utworu na SoundCloud i Bandcamp w tle. Link pojawia się w wierszu tylko
  wtedy, gdy DJ HQ ma pewność. Na Bandcamp liczą się tylko strony wykonawcy,
  wgrywającego i wytwórni, nigdy cudze. Na SoundCloud bierze inną publikację
  tego samego nagrania z linkiem do sklepu albo z darmowym pobieraniem na
  stronie samego wykonawcy. Utwory, które masz tylko w pliku stratnym, są
  szukane na Bandcamp. Utwory bez żadnego linku idą pierwsze, postęp widać
  w okienku w rogu, a przycisk pojawia się w wierszu od razu po znalezieniu
  linku. Do SoundCloud i Bandcamp wysyłany jest wykonawca i tytuł, bez
  logowania. W Ustawienia > Szukanie linków wyłączysz szukanie, ustawisz, jak
  często ponawiać je dla nieznalezionych utworów (od codziennie do co miesiąc
  albo nigdy), i znajdziesz **Szukaj teraz**. **⋯ > Zły utwór z Bandcamp** albo
  **⋯ > Zły link** usuwa nietrafiony link, **⋯ > Szukaj linku** szuka jednego
  utworu ponownie.
- **Propozycje.** Strony podobne do brakującego utworu, których DJ HQ nie jest
  pewien, trafiają na stronę **Propozycje** na pasku bocznym. Przy każdej widać,
  skąd ta niepewność: inna wersja, inna długość, ta sama nazwa na innej stronie
  albo podobna nazwa. Posłuchaj jej albo ją otwórz, a potem wybierz **Użyj tego
  linku** albo **To nie ten utwór**. W komunikacie, który się pojawi, jest
  **Cofnij**. Przy utworze widać najpierw najwyżej trzy propozycje, a przycisk
  pod nimi pokazuje resztę. Na stronie Brakujące utwór bez linku ma przycisk
  **Znajdź link** albo **Propozycje**, jeśli jakieś się znalazły. Propozycja
  z Bandcamp gra w odtwarzaczu Bandcamp w rogu, a z SoundCloud tak jak po
  kliknięciu okładki utworu.

**Jak przejść przez listę**

1. Zawęź listę przyciskiem **Pokaż** nad nią: utwory z darmowym pobieraniem,
   z linkiem do sklepu, bez żadnego linku albo z nazwą do sprawdzenia. Możesz
   wybrać kilka naraz, a **Wyczyść** przywraca całą listę. Nad utworami bez
   linku wiersz mówi, ilu nie znaleziono, ile czeka w kolejce, ilu link przestał
   działać, a ilu jeszcze nie sprawdzono. Utwór, którego plik czeka już
   w Pobranych, się tam nie liczy.
2. Kliknij **Za darmo** albo **Kup**. Link otworzy się w przeglądarce
   (niebieski przycisk pobiera sam); plik jak zwykle trafi do folderu Pobrane.
3. Gdy pobierze się kilka plików, przejdź na pasku bocznym do **Pobrane**
   i stamtąd przenieś je do kolekcji (zobacz niżej).

**Długa lista po kolei**

![Przejdź po kolei: jeden brakujący utwór naraz, z linkiem i obserwowaniem folderu Pobrane](docs/screens/work-through.png)

**Przejdź po kolei** (w prawym górnym rogu) pokazuje listę po jednym utworze:
okładka, linki i obserwowanie folderu Pobrane. Otwórz link, pobierz plik
w przeglądarce, a gdy się pojawi, DJ HQ zaproponuje **Przenieś do kolekcji**
i przejdzie do następnego utworu. Gdy nowy plik ma inną nazwę, **Użyj tego
pliku** bierze go do tego utworu. Zanim plik, który masz, zostanie zastąpiony,
DJ HQ pyta. Enter otwiera link, strzałki przechodzą między utworami, N odkłada
utwór jako niedostępny, Esc zamyka.

**Co jeszcze można tu zrobić**

- **Kopiuj linki** kopiuje do schowka każdy utwór widoczny na ekranie, po
  jednym w wierszu: wykonawca i tytuł, tabulator, a potem link. Przydaje się na zakupy.
- Status utworu zmienisz ręcznie w jego menu **⋯** albo klikając status tam,
  gdzie wiersz go pokazuje. **Teraz niedostępny** odkłada utwór do osobnej
  sekcji na dole; wraca sam, gdy tylko pojawi się dla niego link. **Przywróć
  ustawienie automatyczne** cofa każdy status ustawiony ręcznie.
- **⋯** na końcu wiersza otwiera utwór na SoundCloud, kopiuje jego linki,
  ręcznie dopasowuje plik albo pozwala poprawić wykonawcę i tytuł.
- Kliknij okładkę, żeby posłuchać utworu na SoundCloud bez opuszczania listy.
  Wiersz grającego utworu jest zaznaczony, a `N` i `P` odtwarzają następny
  i poprzedni utwór z listy (zobacz [Discover](#discover-soundcloud-w-aplikacji)).

<p align="center"><img src="docs/screens/status-menu.png" width="420" alt="Menu
statusu: Mam, Brak, Teraz niedostępny albo powrót do automatycznego"></p>

### Mam: utwory, które już są w twoim folderze

![Lista Mam pokazuje dopasowany plik pod każdym utworem, z oznaczeniami tego, czego jeszcze potrzebuje](docs/screens/have.png)

Każdy utwór pokazuje plik, do którego go dopasowano, i małe oznaczenie, gdy
coś wymaga uwagi:

| Oznaczenie | Znaczenie |
| --- | --- |
| **Wymaga tagów** | Wykonawcy i tytułu w pliku brakuje albo różnią się od pokazanej nazwy, na przykład po zamianie lub edycji. |
| **Do konwersji · 24 bity** (albo 88,2 kHz, …) | Wybrany odtwarzacz nie odtworzy tego pliku w tej postaci. |
| **MP3** | Plik stratny. |
| **Dostępny bezstratny** | Masz plik MP3, a link do sklepu prowadzi do wersji bezstratnej. |
| **Dopasowany ręcznie** | Ten plik wybrano ręcznie. |
| **Sprawdź nazwę** | Wykonawca i tytuł mogą być zamienione miejscami albo podzielone w złym miejscu. Widoczne na każdej liście, także przy utworach, których jeszcze nie masz. |
| **Sprawdź plik** | Plik dopasowano automatycznie, ale bez pewności. Po najechaniu widać powód: inny plik lub utwór pasuje prawie tak samo, długość różni się o ponad 10 s (o ponad 60 s, gdy nazwa jest dokładnie nazwą utworu; nigdy przy pliku, który przyszedł z Free DL tego utworu) albo nazwa jest tylko częściowo podobna. Plik jest porównywany z tytułem z SoundCloud, nazwą konta + tytułem oraz wykonawcą – tytułem widocznym w wierszu (z poprawkami ze Sprawdź nazwę). |

**Sprawdź plik** pokazuje niepewne dopasowania jedno po drugim, z powodem i
odsłuchem: **To ten** potwierdza plik, **To nie ten plik** na stałe odsuwa go od
utworu, **Wybierz inny…** otwiera listę plików. Te same kroki są na stronie Mam,
pod **Pokaż > Sprawdź plik**, i w menu **Więcej działań** na stronie Przygotuj
na odtwarzacz. Dwie kopie tego samego nagrania (plik WAV i jego AIFF albo ten
sam plik w dwóch folderach albo dwa pliki nazwane dokładnie jak utwór, różniące
się długością najwyżej o 1 s) nie są powodem do wątpliwości: utwór dostaje
lepszą, bezstratną przed MP3, a WAV lub AIFF przed FLAC; spośród równych zostaje
plik, który już ma (a przy włączonym AIFF zamiast WAV — AIFF z pary o różnych
nazwach).

Przycisk **Cofnij** w wierszu mówi, jaki rodzaj zmiany cofa (Cofnij zmianę
nazwy, Cofnij dopasowanie), a jego podpowiedź opisuje tę zmianę w całości.

**Pokaż** nad listą wybiera, które utwory widać: **Dostępny bezstratny**,
**Wymaga tagów**, **Do konwersji**, **Nazwa do sprawdzenia** i **Sprawdź plik**,
także kilka naraz. Dopóki jakiś plik wymaga tagów, informacja nad playlistą
mówi, ile ich jest, i od razu proponuje **Zapisz tagi**, więc nie trzeba w tym
celu przechodzić do Przygotuj na odtwarzacz. Plik, który wymaga tagów, ale nie
jest na żadnej playliście, jest na stronie Kolekcja, pod **Pokaż > Tagi
i nazwy**.

Mały przycisk odtwarzania przed nazwą pliku włącza odsłuch w aplikacji; na
dole pojawia się pasek odtwarzania z osią czasu, którą można kliknąć albo
przeciągnąć, i wyciszeniem. To ten sam pasek, który pokazuje utwór grany na
SoundCloud, więc odtwarzacz jest zawsze jeden. Ten sam przycisk jest w oknie
dopasowania, więc niepewne dopasowanie można sprawdzić na słuch.

![Odsłuch pliku: pasek odtwarzania na dole okna](docs/screens/preview.png)

**Jak poprawić złe dopasowanie**

1. Kliknij nazwę pliku pod utworem albo wybierz **⋯ > Dopasuj do pliku
   lokalnego…**.
2. Wybierz właściwy plik. Najbardziej prawdopodobne są na początku; pliki
   dopasowane już do innego utworu są oznaczone, a wybranie takiego zwalnia
   tamten utwór do ponownego dopasowania.
3. Wybierz **Bez pliku**, jeśli utworu w ogóle nie ma w twoim folderze, albo
   **Dopasuj automatycznie**, żeby plik został dobrany automatycznie od nowa.

<p align="center"><img src="docs/screens/match-dialog.png" width="480" alt="Dopasuj do pliku lokalnego: pliki z twojego folderu, najbardziej prawdopodobne na początku"></p>

### Discover: SoundCloud w aplikacji

**Discover** to soundcloud.com w DJ HQ. Zaloguj się tam raz, tak jak
w przeglądarce (sesja należy do SoundCloud i zostaje na tym komputerze),
słuchaj tego, co proponuje SoundCloud, i dodawaj do playlisty to, co ci się podoba,
z paska nad stroną, bez wyskakującego okna przy każdym utworze.

Pasek pokazuje utwór, który gra w odtwarzaczu SoundCloud, z okładką, długością
i informacją, czy jest już na playliście:

- **Dodaj do playlisty** dodaje go do playlisty na SoundCloud, więc od razu
  trafia na stronę Brakujące. Gdy playlista śledzi twoje polubienia, Dodaj
  zamiast tego dodaje utwór do polubień.
- **Serce** dodaje utwór do polubień albo cofa polubienie. Gdy w Ustawieniach
  jest włączone **Dodawaj też do polubień utwory dodawane do playlisty**, dodany utwór trafia
  też do polubień, więc zostaje w nich ślad wszystkiego, co wybrano.
- **Podobne utwory** otwiera to, co SoundCloud proponuje po nim. **Wstecz**,
  **Główna** i **Playlista** poruszają się po stronie.

Odtwarzacz z paska reaguje też na klawiaturę, niezależnie od tego, czy
ostatnio kliknięto pasek, czy stronę SoundCloud (o ile nie piszesz w polu
tekstowym):

| Klawisz | Działanie |
| --- | --- |
| `Spacja` | odtwórz / pauza |
| `←` `→` | 10 sekund wstecz / do przodu |
| `N` `P` | następny / poprzedni utwór: na Discover w kolejce SoundCloud, a dla utworu uruchomionego z listy na liście widocznej na ekranie |
| `A` | dodaj grający utwór do playlisty (do polubień, gdy playlista je śledzi) |
| `Shift+A` | usuń grający utwór z playlisty (z polubień, gdy playlista je śledzi) |
| `L` | polub go / cofnij polubienie |

Przez siedem sekund po usunięciu utworu, klawiszem albo z menu **⋯** na
pasku, przywraca go **Cofnij**, a także `Cmd+Z` (`Ctrl+Z` na Windows).
Na playliście wraca na to samo miejsce.

Odtwarzacz z Discover obsługuje też resztę aplikacji. Kliknij okładkę utworu
na dowolnej liście, a zacznie grać na SoundCloud, podczas gdy ty zostajesz na
liście; pasek na dole okna pokazuje utwór z przyciskami odtwórz/pauza,
poprzedni i następny, sercem i **Dodaj do playlisty**, a jego przycisk
**Discover** otwiera stronę, na której jest utwór. Działają tam te same
klawisze, a następny i poprzedni trzymają się listy, na którą patrzysz:
wiersz grającego utworu jest zaznaczony, `N` odtwarza wiersz pod nim, a `P`
wiersz nad nim, w kolejności, w jakiej lista jest teraz wyświetlona. Gdy tego
utworu nie ma na stronie, przechodzą po kolejce SoundCloud.
Wyjście z Discover w trakcie odtwarzania nie przerywa muzyki,
a sterowanie przejmuje pasek; jego **×** pauzuje i ukrywa odtwarzanie. Menu
**⋯** wiersza ma też **Odtwórz**, **Otwórz na Discover** i **Podobne utwory na
Discover**. Mała strzałka, która pojawia się obok tytułu po najechaniu,
otwiera utwór w przeglądarce. Żeby wszystko otwierać w przeglądarce, przełącz
**Otwieranie utworów** w Ustawieniach; strzałka zmieni się wtedy w przycisk
odtwarzania na SoundCloud w aplikacji.

Po zalogowaniu **Dodaj do playlisty** na stronie Kolekcja też działa jednym
kliknięciem, bez otwierania strony SoundCloud. **Wyloguj się…** w Ustawieniach
usuwa sesję.

Od czasu do czasu ochrona SoundCloud przed botami prosi o udowodnienie, że
jesteś człowiekiem, i pokazuje na stronie weryfikację (captcha). Dopóki nie
zostanie rozwiązana, nic, co idzie przez Discover, nie działa: utwory nie
startują z twoich list, a Dodaj i serce zawodzą. DJ HQ to zauważa i na każdej
innej stronie pokazuje informację z przyciskiem **Otwórz Discover**; rozwiąż
tam weryfikację, a informacja sama zniknie. W tym czasie te działania od razu
o tym mówią, zamiast czekać.

Discover wymaga aplikacji na komputer. W karcie przeglądarki (tryb headless)
strona o tym mówi, a soundcloud.com otwierasz wtedy obok DJ HQ.

### Twoje polubienia

Każdy utwór polubiony przez zalogowane konto SoundCloud, porównany z plikami
w twojej kolekcji. **Pokaż** wybiera, co widać. **Do zdobycia** wypisuje
polubione utwory, których nie ma w żadnym z twoich folderów, z tymi samymi
linkami Za darmo i Kup co na stronie Brakujące. **W kolekcji** to te, które już
masz: przez playlistę, przez znaleziony plik albo przez plik o tej samej nazwie
i długości gdziekolwiek w kolekcji. **Spoza playlisty** to te, których brakuje
na aktywnej playliście, każdy z przyciskiem **Dodaj**; w komunikacie, który się
pojawi, jest **Cofnij**. Lista jest przechowywana przez kilka minut; **Odśwież**
czyta ją ponownie z SoundCloud. Playlista, która śledzi twoje polubienia,
z definicji jest tą listą, więc gdy jest aktywna, przycisk Dodaj jest ukryty.

### Nowe: co się zmieniło od ostatniego razu

![Lista Nowe: utwory dodane do playlisty i pliki, które trafiły do twojego folderu](docs/screens/new.png)

Utwory dodane do playlisty (**Nowy**) i pliki, które trafiły do twojego
folderu (**Nowy plik**), zbierają się tutaj, dopóki nie klikniesz **Oznacz
wszystko jako przejrzane**. To kliknięcie możesz cofnąć przyciskiem **Cofnij**.
Traktuj to jako listę zadań: zapisanie tagów, konwersja i import do rekordbox.
Gdy odświeżanie znajdzie zmiany, krótka informacja mówi, ile utworów dodano albo
usunięto.

### Pobrane: nowe pliki do kolekcji

![Lista Pobrane: pliki pasujące do utworów z playlisty, każdy z przyciskiem Przenieś do kolekcji](docs/screens/downloads.png)

DJ HQ obserwuje twój folder Pobrane. Pliki audio w nim są porównywane
z playlistą tak samo jak pliki w twojej kolekcji, a te, które pasują do utworu,
pojawiają się tutaj.

1. Sprawdź wiersz: pokazuje, do którego utworu należy plik, czy zgadza się
   długość i czy jest to plik MP3. Gdy to nie ten utwór, wybierz **⋯ > To nie
   ten utwór**.
2. Kliknij **Przenieś do kolekcji**. Plik jest przenoszony bez zmian, bez
   zmiany nazwy, i łączony z utworem. Znika ze strony Brakujące i pojawia się na stronie Mam.
3. Dla bezstratnego pliku do utworu, który był tylko w MP3, przycisk brzmi
   **Podmień na bezstratny**, a wiersz podaje plik, który zostanie zastąpiony.
   Stary plik MP3 trafia do folderu kopii zapasowych, nie do kosza. Gdy
   w kolekcji jest inny plik do tego utworu, **Użyj tego pliku…** w menu **⋯**
   wiersza pyta, zanim go zastąpi. Nic nie zajmuje miejsca pliku, który masz,
   bez twojej zgody.
4. **Przenieś dokładne** przenosi naraz wszystkie pewne dopasowania. Najpierw
   pokazuje, które pliki zostaną zastąpione, a które dopasowania są tylko
   bliskie i czym się różnią. Bliskie zostają w Pobranych, chyba że wybierzesz
   **Przenieś wszystkie**. W raporcie są **Cofnij** i **Przywróć oryginały**.

Pliki audio, które nie pasują do żadnego utworu z playlisty, są wypisane niżej,
w sekcji **Spoza playlisty**. **Przenieś** przenosi taki plik bez zmian do
twojej kolekcji; pojawia się na stronie Kolekcja. Żeby przenieść kilka, zaznacz
je i użyj paska na dole; **Inny folder…** na nim przenosi je w inne miejsce niż
zwykle. **Znajdź na SoundCloud** najpierw szuka utworu: wybierz właściwy wynik,
a plik trafi do kolekcji dopasowany do niego, a przy zaznaczonym polu (po
zalogowaniu na Discover) utwór w tym samym kroku trafi na playlistę na
SoundCloud, więc od razu pojawi się w Mam. Jeśli wynik jest już na playliście,
plik zostaje dopasowany do tego utworu, a gdy masz już do niego plik, DJ HQ
najpierw pyta.

Plik, którego nie chcesz widzieć na tej stronie, możesz ukryć: otwórz jego menu
**⋯** i wybierz **Nie pokazuj**. Ukryte pliki są w zwiniętej grupie **Ukryte**
poniżej; **Pokaż ponownie** przywraca plik na listę. Plik zostaje w folderze
Pobrane, a jeśli plik ukryty w sekcji **Spoza playlisty** będzie później pasował
do utworu z playlisty, pojawi się przy tym dopasowaniu jak zwykle.

Zakupy z Bandcamp przychodzą jako archiwa zip; DJ HQ zagląda do nich,
wypisuje utwory z playlisty (z oznaczeniem „z Album.zip”) i rozpakowuje tylko
je, a archiwum zostaje na swoim miejscu. Niedokończone pobieranie jest
pomijane; poczekaj, aż się skończy, i kliknij **Skanuj**. Pliki,
które są już w twojej kolekcji pod tą samą nazwą, są policzone, ale nie są
wypisane.

Gdy w Ustawieniach jest włączone **Automatycznie przenoś dokładne dopasowania do
kolekcji**, pobrany plik, który na pewno jest jednym z twoich utworów, sam
trafia do kolekcji w ciągu minuty, a aplikacja o tym informuje. To znaczy, że
zgadza się wykonawca, tytuł i wersja, długość różni się najwyżej o 2 sekundy,
a plik nie pasuje do żadnego innego utworu, albo że plik pochodzi z Free DL tego
utworu. Bliskie dopasowania zawsze czekają na twoje kliknięcie, tak samo jak
każdy plik, który zastąpiłby ten, który masz.

### Spoza playlisty: pliki, których SoundCloud nie zna

![Lista Spoza playlisty z przyciskiem Znajdź na SoundCloud przy każdym pliku](docs/screens/not-in-playlist.png)

Utwory w twoim folderze, które nie pasują do niczego na twoich playlistach. Są
na stronie **Kolekcja**, pod **Pokaż > Bez playlisty**. Chodzi o to, żeby dodać
je do playlisty, tak aby playlista nadal obejmowała wszystkie twoje utwory.

1. Kliknij **Znajdź wszystkie**, żeby wyszukać na SoundCloud wszystkie pliki,
   które pokazuje lista. Gdy jest ich ponad 300, DJ HQ najpierw pyta.
   **Zatrzymaj** kończy szukanie i zachowuje to, co znaleziono. Pewne
   dopasowania są od razu przyjmowane, reszta czeka na twój wybór. Każdy wiersz
   mówi, co zostało do rozstrzygnięcia: **Wybierz** (pasuje kilka utworów),
   **Potwierdź** (plik wygląda na utwór z playlisty) albo **Szukaj ponownie**
   (nic nie pasuje, a pod spodem jest **Nie ma na SoundCloud?**). **Pokaż >
   Wyniki z SoundCloud** je zbiera, a okno wyszukiwania otwiera się z tym, co
   znalazło „Znajdź wszystkie”.
2. Dla pozostałych kliknij przycisk w wierszu albo wybierz **⋯ > Znajdź na
   SoundCloud…**. Wyniki są wypisane z długością i stopniem dopasowania; wynik,
   który już jest na playliście, jest oznaczony, a jego wybór łączy plik z tym
   utworem. Jeśli nic nie pasuje, zmień wyszukiwany tekst: krótszy działa
   lepiej, więc usuń część z remiksem.
3. Wybierz wynik. Wiersz pokazuje teraz znaleziony utwór. Po zalogowaniu na
   Discover **Dodaj do playlisty** dodaje go jednym kliknięciem; bez logowania
   **Otwórz na SoundCloud** otwiera go, żeby można było samodzielnie dodać go do
   playlisty.
4. Przy następnym odświeżeniu plik zostanie automatycznie dopasowany do
   utworu i zniknie z tej listy.

<p align="center"><img src="docs/screens/find-dialog.png" width="480" alt="Znajdź na SoundCloud: wyniki z długością i dopasowaniem"></p>

Plik, którego w ogóle nie ma na SoundCloud, oznaczysz przez **⋯ > Nie ma na
SoundCloud** (albo tym samym przyciskiem w oknie wyszukiwania): „Znajdź wszystkie”
odtąd go pomija, a w wierszu zamiast przycisku wyszukiwania widać oznaczenie.
**⋯ > Szukaj go znów na SoundCloud** zdejmuje oznaczenie.

Strona Kolekcja pokazuje przy każdym pliku datę dodania, tonację, długość
i playlisty, a na początku są najnowsze pliki. Kliknij nazwę kolumny, żeby
według niej sortować. Zaznacz pliki, a pasek na dole zaproponuje **Zapisz
tagi**, **Zmień nazwy**, **Konwertuj** i **Usuń…** tylko dla nich. W raporcie,
który się pojawi, jest **Cofnij**.

**Pokaż > Duplikaty** w Kolekcji pokazuje kopie jednego nagrania, rozpoznane po
dźwięku, niezależnie od nazwy, tagów i formatu: pliki tej samej długości,
których dźwięk się zgadza (trzy krótkie fragmenty, porównane pasmo po paśmie).
Przy pierwszym otwarciu aplikacja liczy odciski plików w tle, co chwilę trwa.
Każda kopia wymienia pozostałe; zostaje ta z playlisty, a jeśli żadna nie jest
w playliście, najlepszy plik. **Usuń niedopasowane kopie** usuwa pozostałe,
których nie używa żadna playlista (najpierw pokazuje listę). Każda jest
wcześniej porównywana w całości z kopią, która zostaje; jeśli się różnią, nie
jest usuwana. **⋯ > Usuń plik…** usuwa dowolny plik spoza playlist. Usunięte
pliki trafiają do kopii zapasowych DJ HQ, więc **Cofnij** albo **Przywróć
oryginały** je przywraca; opróżnienie kopii usuwa je na dobre.

### Analiza utworu

Zakładka **Analiza utworu** pokazuje kolekcję z kluczem z tagu każdego pliku obok klucza
i BPM znalezionych przez rekordboxa (odczytanych z jego bazy, nic tam nie jest
zapisywane), więc możesz przejrzeć utwory przeanalizowane przez rekordboxa i
sprawdzić je na słuch albo znaleźć klucz pliku, który go nie ma. Nie trzeba znać
teorii muzyki: każdy krok jest opisany prostymi słowami.

Zakładki **Klucz** oraz **Grid i cue** są obok tytułu strony; lista utworów
(tytuł, wykonawca, klucz i BPM) zostaje obok decku na obu. W wąskim oknie lista
jest tuż pod transportem decku, więc utwór wybierzesz bez przewijania za
pianino; po wyborze **Zwiń listę** ją chowa, a **Pokaż listę utworów** przywraca.
Na liście strzałki, Page Up, Page Down, Home i End przesuwają zaznaczenie,
a Enter albo Spacja odtwarza utwór. Jej filtry rekordboxa widać tylko wtedy, gdy
analizę rekordboxa da się odczytać na tym komputerze.

Na takim komputerze przycisk **Utwory** nad listą ma też grupę **Playlisty
rekordboxa**: wybierz jedną ze swoich playlist rekordboxa, a ta sama lista
pokaże jej utwory w kolejności playlisty. Utwór, który nie jest plikiem z Twojej
kolekcji, zostaje na swoim miejscu, przyciemniony, z powodem, a ◀ ▶ w decku go
pomijają. Wybrana playlista jest zapamiętywana. Nic nie jest zapisywane
w rekordboxie.

Wybierz utwór: zagra w **decku** u góry (dolny pasek odtwarzacza na tej stronie
się chowa). Deck pokazuje
utwór, jego klucz i BPM, miejsce na liście (◀ 5 / 10 ▶), duży waveform (kliknij
albo przeciągnij, kółko przybliża; **Widok** na waveformie wybiera 3 pasma, RGB
albo niebieski i kolory cue) oraz miejsce głowicy na gridzie (TAKT 24.4). **?**
w decku pokazuje wszystkie skróty.

Na zakładce **Klucz** trzy karty pokazują klucz z tagu, klucz rekordboxa i ten
znaleziony na pianinie, z przyciskiem, który go zapisuje. Niżej pianino ustawia
się na klucz utworu, a kroki są w zakładkach, po jednym naraz:

1. **Dźwięk główny**: **Trzymaj nutę** gra jedną nutę pianina pod utworem;
   przechodź po nutach, aż któraś zleje się z muzyką i zabrzmi spokojnie.
2. **Wesoło czy smutno?**: posłuchaj obu kluczy na tej nucie razem z utworem (dur
   albo moll).
3. **Dźwięki klucza**: 7 pasujących nut i akordy.

**Nie wiesz? Zaznacz dźwięki**: na tej zakładce każda zagrana nuta zostaje
zaznaczona, a strona pokazuje klucze, w których są wszystkie. Każdy klawisz
pianina ma jedną nazwę nuty, pozostałe są w podpowiedzi; litery klawiatury
komputera widać, kiedy na niej grasz. **?** przy pianinie wyjaśnia nazwy nut
(Cis = Des = C♯, czemu polskie H to angielskie B). **Zapisz** wpisuje klucz do tagu pliku (WAV, AIFF, MP3; dźwięk
zostaje bit w bit taki sam), a Cofnij przywraca poprzedni. Ustawienia › Klucze
wybierają zapisywany format (Camelot, muzyczny, Open Key), nazwy nut (polskie,
angielskie, hybryda: litery angielskie z polskimi krzyżykami i bemolami, albo
obie) i wygląd waveformu.

Jeśli wykonawca albo tytuł pliku się nie zgadza (DJ HQ odczytuje je z nazwy
pliku), najpierw kliknij **⋯ > Edytuj wykonawcę / tytuł**; wyszukiwanie i tagi
biorą twoje wartości.

#### Grid i cue

Zakładka **Grid i cue** tego samego decku ustawia cue i sprawdza grid,
tak jak rekordbox, i zapisuje je prosto do rekordboxa. Jej pudełko ma trzy
części, **Cue i pętle**, **Grid** oraz **Frazy**; pętla, skok i kwantyzacja są w decku pod
waveformem, a to, co włączone, się podświetla:

- **Hot cue A–H** to osiem padów; pusty ustawia cue tam, gdzie gra utwór
  (Alt+1…8, o ile ich nie zmienisz), ustawiony skacze do niego. **Memory cue** (do 10) to dziesięć
  slotów, puste z przerywaną ramką (klik w pusty albo **+ Memory cue**, Alt+M, dodaje cue). Każdy cue może być pętlą, mieć opis (widać go w rekordboxie i na
  odtwarzaczach) i kolor (prawy klik); jedna pętla z memory cue może być
  **AUTO**, czyli włącza się sama po załadowaniu utworu.
- **Zaproponuj cue** proponuje cue dla utworu według szablonu cue. Wbudowany daje do trzech, zawsze na tych samych padach: pętlę na 4 takty na końcu intra (hot cue A), pierwsze miejsce po niej, w którym gra wszystko (hot cue B), i pętlę na 8 taktów pod koniec (hot cue C, też memory cue z **AUTO**). W **Ustawienia > Cue** możesz zrobić własne szablony: każda reguła stawia cue albo pętlę na pętli intra, tam, gdzie gra wszystko, na pętli końcowej albo na frazie z rekordboxa (pierwszy Chorus, ostatnie Outro), z przesunięciem w taktach, padem, memory cue, **AUTO**, kolorem i komentarzem; playlista może mieć własny szablon. Zajęty pad nie jest nigdy używany ani nadpisywany, a osobna linijka mówi, gdy w utworze nie ma miejsca na dane cue. Gdy drugie cue ma wcześniejszą propozycję, przełącznik **Po A** i **Przed A** wybiera między nimi. Posłuchaj każdego, przesuń o długość skoku i dodaj te, które chcesz.
- **Pętla**, **beat jump** (od 1 beatu do 32 taktów, Shift+← / Shift+→, długość
  Shift+↑ / Shift+↓) i **kwantyzacja** to opisane grupy i trzymają się gridu.
  Po zaznaczeniu **Pętla = skok** pętla i beat jump mają jedną długość (od 1/4
  beatu do 32 taktów): zmiana jednej zmienia obie, grająca pętla od razu.
- **Grid**: karta pokazuje tempo i skąd jest grid, z metronomem; **Popraw grid**
  otwiera narzędzia. Grid samego rekordboxa (z jego plików analizy) z numerami taktów na
  każdym „1”. Zbliżenie do dziesiątej części sekundy, a pasek **kontroli
  beatów** kładzie obok siebie kilkanaście beatów z całego utworu: jeśli stopa
  wszędzie zaczyna się na linii, grid trzyma. Dla pliku, którego rekordbox nie
  przeanalizował, DJ HQ zgaduje grid; **Wykryj**, **Tap**, metronom, ÷2 / ×2,
  „tu jest 1” oraz **Zwęź / Rozszerz** poprawiają go ręcznie. DJ HQ mówi też, jak
  daleko jego grid jest od gridu rekordboxa; to ucho decyduje, który zostaje.
- Pasek na dole mówi jednym zdaniem, jaki jest stan cue tego pliku (ile ich jest
  w DJ HQ i w rekordboxie, czekanie, zapisywanie, zapisano albo dlaczego się nie
  udało), i ma jeden podświetlony przycisk. **Zapisz cue w rekordboxie** wpisuje
  cue do bazy rekordboxa (rekordbox zamknięty; przed pierwszą zmianą w sesji
  kopia master.db). Gdy rekordbox jest otwarty, zapis czeka, a DJ HQ zrobi go
  sam po zamknięciu rekordboxa, także gdy masz już otwarty inny utwór. Zmienia
  się tylko to, co zmieniłeś, a Cofnij przywraca każdy wiersz takim, jaki był.
  Gdy utwór nie ma cue w DJ HQ, a rekordbox je ma, przycisk to **Usuń cue
  z rekordboxa** i najpierw pyta. Plik, którego nie ma jeszcze w rekordboxie, ma
  **Dodaj do rekordboxa**. **Użyj cue z rekordboxa** bierze cue z rekordboxa
  z powrotem do DJ HQ, a **Eksportuj XML** zapisuje cue jako XML rekordboxa.
  Twoje zmiany są przechowywane osobno dla każdego pliku, także po zamknięciu DJ
  HQ. Wiersz nad listą mówi, ile plików ma niezapisane cue, a **Zapisz
  wszystkie** zapisuje je razem. Gdy cue w rekordboxie zmieniły się
  w międzyczasie, nic nie jest nadpisywane i decydujesz ty: **Zapisz moje cue**
  albo **Użyj cue z rekordboxa**. Z **Ustawienia › Cue › Zapisuj cue
  w rekordboxie samo** zmiana trafia tam chwilę później, bez przycisku, tylko
  dla pliku, który edytowałeś, i tylko gdy to ustawienie jest włączone (czeka,
  gdy rekordbox jest otwarty, i mówi o tym; każdy zapis ma swoje Cofnij).
- Gdy rekordbox ma to samo nagranie pod inną ścieżką (np. kopię zapasową), karta
  pokazuje te ścieżki z ich cue, a **Weź te cue** je przenosi.
- **Frazy**: analiza fraz rekordboxa (Intro, Up, Down, Chorus, Outro, Verse,
  Bridge, z nastrojem utworu) jako pasek pod overview i podkolorowanie z nazwami na
  zbliżeniu, do tego lista z taktami każdej frazy. Fraza może zacząć się takt
  wcześniej lub później (Shift: beat), w miejscu głowicy, zmienić typ, zostać
  podzielona na dwie albo połączona z sąsiednią; na waveformie przeciągnij początek
  frazy (przyciąga do taktów, z Shift do beatów), a prawy klik na frazie daje to
  samo menu. **Zapisz w rekordboxie** wpisuje je do pliku analizy utworu w
  rekordboxie (rekordbox zamknięty; stary plik najpierw trafia do
  `rekordbox-backups/anlz/`, Cofnij go przywraca). Niezapisane frazy są
  przechowywane przy pliku, a zapis czeka na zamknięcie rekordboxa, tak jak przy
  cue. rekordbox nie ma edytora fraz, a jego XML fraz nie przenosi; ponowna
  analiza utworu w rekordboxie je zastąpi.

Nagłówek decku pokazuje całą ścieżkę pliku. Na zakładce Klucz **Cue** w **Widok**
ukrywa cue na jej waveformie.

Deck przechodzi przez tę samą listę: poprzedni / następny (Alt+← / Alt+→,
klawisze multimedialne) i kolejka jako menu (Alt+↑). **Pokaż** nad listą
wybiera, co na niej widać: pliki bez klucza, z innym kluczem niż w rekordboxie,
przeanalizowane, spoza rekordboxa, bez cue albo niezapisane w rekordboxie, także
kilka naraz. **Sortuj** zmienia kolejność.

**Synchronizacja z rekordboxem** (Ustawienia › Kolekcja rekordbox): wyłączona albo
co 1, 5, 15 lub 30 minut. Gdy jest włączona, DJ HQ czyta klucze, BPM, analizę i
cue z własnej kopii bazy rekordboxa, robionej według tego harmonogramu, gdy baza
się zmieniła (i od razu po każdym zapisie DJ HQ do rekordboxa). Kopia zrobiona w
trakcie zapisu rekordboxa jest odrzucana, a następna runda próbuje znowu, więc
dane w DJ HQ są zawsze całe; otwarta Analiza utworu sama przeładuje się po nowej
kopii. **Synchronizuj teraz** robi kopię od razu.

### Przygotuj na odtwarzacz: tagi, konwersja i rekordbox

![Strona Przygotuj na odtwarzacz: docelowy odtwarzacz, tagi, zgodność, eksport do rekordbox i pliki, które jeszcze czegoś wymagają](docs/screens/prepare.png)

1. **Wybierz swój odtwarzacz** na górze, przyciskiem **Zmień**. Kroki poniżej
   zależą od tego, co on odtwarza, według instrukcji Pioneera (dla XDJ-700
   obowiązuje 16 bitów: w praktyce odrzuca pliki 24-bitowe):

   | Odtwarzacz | WAV, AIFF | FLAC | ALAC | Najwyższa częstotliwość |
   | --- | --- | --- | --- | --- |
   | XDJ-700 / XDJ-1000 / CDJ-2000NXS | 16 bitów | nie | nie | 48 kHz |
   | XDJ-XZ / XDJ-RX3 | do 24 bitów | tak | nie | 48 kHz |
   | XDJ-1000MK2 | do 24 bitów | tak | tak | 48 kHz |
   | CDJ-2000NXS2 | do 24 bitów | tak | tak | 96 kHz |
   | CDJ-3000 / OPUS-QUAD | do 24 bitów | tak | tak | 96 kHz |
   | CDJ-3000X | do 32 bitów | tak | tak | 96 kHz |

   MP3 i AAC grają na każdym z nich przy 32, 44,1 albo 48 kHz. Odtwarzacze
   Pioneer aż po CDJ-3000 często odrzucają plik WAV z nagłówkiem WAVE_FORMAT_EXTENSIBLE
   (częstym w 24-bitowych plikach, także z Bandcampu), choć sam dźwięk jest
   w porządku: taki plik dostaje znacznik **nagłówek WAV**. Każdy plik WAV,
   który zapisuje DJ HQ, dostaje zwykły nagłówek.
2. **Zapisz tagi** zapisuje wykonawcę i tytuł tak, jak odczytuje je rekordbox
   (przy plikach WAV jest wymagający), w każdym pliku, w którym ich brakuje
   albo różnią się od nazw pokazywanych przez DJ HQ. Gatunkiem staje się
   nazwa playlisty. Cała reszta tagów pliku zostaje: tonacja i energia,
   komentarze i okładka. Tonacja jest widoczna obok nazwy pliku i trafia do
   eksportu rekordbox. Plik WAV liczy się jako otagowany dopiero wtedy, gdy
   nazwy są w jego bloku RIFF INFO, który czyta rekordbox; sam tag ID3 nie
   wystarcza.

   Gdy plik ma już tę samą nazwę zapisaną inaczej (wielkie litery,
   interpunkcja), zostaje pisownia z pliku. Gdy ma w tagach innego wykonawcę
   lub tytuł, **Zapisz tagi** najpierw wypisuje te pliki, każdy z tym, co jest
   teraz w tagach, i tym, co zostałoby zapisane, a ty wybierasz dla całej listy:
   - **Zachowaj nazwy z plików**: wykonawca i tytuł w tagach zostają, a DJ HQ
     też będzie je odtąd pokazywać. Brakujący wykonawca lub tytuł zostanie
     uzupełniony, a gatunkiem stanie się nazwa playlisty.
   - **Użyj nazw z DJ HQ**: wykonawca, tytuł i gatunek z DJ HQ zastąpią te
     w tagach.
   - **Anuluj**: nic nie zostanie zapisane.

   Zmieniają się tylko tagi, pliki na dysku nigdy nie zmieniają nazwy ani
   miejsca. Aby decydować o każdym osobno, użyj najpierw okna **Sprawdź
   nazwy**. Nazwy wpisane przez ciebie są
   zapisywane dokładnie tak, jak je wpisano, bez pytania. Tak samo nazwa
   zostawiona w oknie **Sprawdź nazwy**, gdy pokazywało ono inną nazwę z pliku.

   **Zapisz tagi we wszystkich plikach**, w menu **Więcej działań**, zapisuje
   nazwy jeszcze raz w każdym pliku z playlisty, także w tych, które już liczą
   się jako otagowane: to naprawa na wypadek, gdy inna aplikacja uszkodziła albo
   usunęła tagi, a DJ HQ tego nie zauważył. Obowiązują te same zasady, dźwięk
   zostaje nietknięty, a przycisk na bieżąco liczy pliki. Nazwy, które plik już
   ma, zostają w nim tak, jak są. Otagowany plik, w którym zapis straciłby coś
   innego (FLAC, M4A, OGG, niektóre tagi ID3v2.4 i pola INFO), zostaje bez
   zmian. Potem zaznacz utwory w rekordbox, kliknij je prawym przyciskiem
   i wybierz *Reload Tag*.

   **Dodaj okładki**, pod nim, zapisuje w każdym pliku okładkę jego utworu
   z SoundCloud jako przednią okładkę, jeśli plik nie ma jeszcze obrazka.
   Okładka jest pobierana w rozmiarze 500 x 500 pikseli, mniejszym tylko
   wtedy, gdy SoundCloud nie ma takiego (zwykłe pobranie publicznego obrazka,
   bez logowania). Obrazek, który plik już ma, nigdy nie jest zastępowany;
   nowy trafia do tagu ID3 pliku, a pozostałe tagi, bloki i dźwięk zostają
   co do bajtu. Okładkę dostają tylko otagowane pliki WAV, MP3 i AIFF z tagiem
   ID3v2.3 albo v2.4; potwierdzenie wymienia pozostałe i mówi dlaczego. Gdy
   pobieranie ciągle się nie udaje (brak sieci), DJ HQ przerywa i zostawia
   resztę na kolejną próbę. rekordbox może nie pokazywać obrazków
   w plikach WAV, a wtedy odtwarzacze też ich nie pokażą; w MP3 i AIFF je
   pokazuje. Potem użyj *Reload Tag* w rekordbox, co zastępuje też nazwy
   zmienione tam tymi z plików.

   Wykonawca i tytuł pochodzą z tytułu na SoundCloud: wykonawca przed
   myślnikiem, tytuł po nim. „Premiere:”, numer katalogowy albo strona winylu
   na początku i „Free DL” w dowolnej pisowni są pomijane, a półpauza liczy się
   jako myślnik. Gdy nazwa wgrywającego (albo pole wykonawcy na SoundCloud)
   stoi po prawej stronie myślnika, obie części są zamieniane. Remiks zachowuje
   oryginalnego wykonawcę; autor remiksu zostaje w tytule. Gdy nic nie
   potwierdza kolejności, utwór dostaje oznaczenie **Sprawdź nazwę**,
   a **Sprawdź nazwy** w menu **Więcej działań** przechodzi przez te nazwy po kolei:
   **Zostaw** (Enter), **Zamień** (S), **Edytuj** (E), pomijanie albo powrót
   strzałkami. Trafia tam też plik, który ma już inną nazwę: okno pokazuje ją
   w wierszu **Teraz w pliku**, a **Weź z pliku** (F) ją przejmuje. Przełącz na
   **Wszystkie nazwy**, żeby przejść przez całą playlistę. Twoje wybory są zapamiętywane i mają pierwszeństwo przed tym, co
   odczytuje DJ HQ; **Zapisz tagi** zapisuje je potem w plikach. **⋯ > Zamień
   wykonawcę z tytułem** w wierszu robi to samo dla jednego utworu.
3. **Konwertuj pliki** zamienia pliki, których twój odtwarzacz nie odtworzy, na
   takie, które odtworzy, w tym samym miejscu: ta sama nazwa pliku, ta sama
   długość, więc rekordbox zachowuje twoje punkty hot cue i siatki beatów.
   Plik WAV, któremu przeszkadza tylko nagłówek, dostaje zwykły nagłówek, a
   dźwięk jest kopiowany bajt w bajt. Plik FLAC albo ALAC o głębi lub
   częstotliwości, której odtwarzacz nie przyjmie, zostaje w swoim formacie.
   Format, którego odtwarzacz w ogóle nie czyta (na niektórych FLAC, ALAC
   albo OGG, MP3 o nietypowej częstotliwości), staje się plikiem AIFF albo WAV
   (zgodnie z regułami konwersji) z tymi samymi nazwami, tonacją i okładką.
   Zanim zacznie się konwersja, okno mówi, ile plików zachowa nazwę, ile zmieni
   format i dostanie nową nazwę oraz ile miejsca zajmą oryginały. **Zatrzymaj**
   kończy bieżący plik, a resztę zostawia bez zmian. Gdy włączone jest
   **Aktualizuj rekordboxa razem z moimi plikami** (Ustawienia > Kolekcja
   rekordbox), kolekcja rekordboxa przechodzi na nowe pliki; bez tego
   zaktualizuj potem eksport rekordbox przyciskiem **Zaktualizuj eksport
   z rekordbox…** w Ustawienia > Reguły konwersji plików. Przy konwersji dla
   odtwarzacza DJ HQ zawsze zachowuje oryginały. **Przywróć oryginały** (w menu
   **Więcej działań** i w Ustawienia > Kopie zapasowe) pokazuje je według
   playlist i konwersji i cofa jeden plik albo całą konwersję. Przekonwertowany
   plik, który znika z kolekcji, trafia do kopii zapasowych. **Przywróć
   oryginały** przywraca też pliki usunięte z kolekcji i zastąpione pobranymi.
   Raport zostaje na stronie, dopóki go nie zamkniesz: co przekonwertowano, co
   pominięto według reguł, co się nie udało i które pliki dostały nowe
   rozszerzenie. Przycisk **Cofnij konwersję…** w raporcie otwiera tę konwersję
   na liście.
4. **Eksportuj XML** zapisuje playlistę rekordbox ze wszystkimi dopasowanymi
   plikami i pokazuje, jak ją zaimportować. W rekordbox: *Preferences >
   Advanced > Database > rekordbox xml*, raz wskaż ten plik; w drzewie pojawi
   się pozycja *rekordbox xml*, a kliknięcie tam playlisty prawym przyciskiem
   da opcję **Import Playlist**. Utwory, które już są w twojej kolekcji rekordbox,
   zachowują punkty cue i siatki. Eksportuj ponownie przy każdej zmianie
   playlisty; ścieżka pliku się nie zmienia. Gdy DJ HQ sam zapisuje
   w rekordboxie (zobacz niżej), ten krok to **Zapisz nowe pliki
   w rekordboxie**, a **Eksportuj XML** jest w menu **Więcej działań**.

<p align="center"><img src="docs/screens/export-dialog.png" width="480" alt="Okno eksportu ze ścieżką pliku i trzema krokami importu w rekordbox"></p>

**Popraw cue…**, w menu **Więcej działań**, jest dla punktów cue, które Mixed In Key
zapisał w pliku XML rekordbox o jedno uderzenie za późno, na „2” taktu
rekordbox. Porównuje je z siatkami bitów utworów, które rekordbox już
przeanalizował, pokazuje, ile z nich się przesunie, i przesuwa każdy o jedno
uderzenie wcześniej, na „1”. Punkty cue na innych uderzeniach zostają na
miejscu, a plik sprzed zmiany zostaje obok. Potem zaimportuj utwory z węzła
*rekordbox xml* jeszcze raz (*Import To Collection*, odpowiedz **Yes**).

Strona pokazuje te działania jako kroki, w kolejności wykonywania, każdy
z liczbą plików, które zostały, i wyróżnia następny. Krokiem jest też **Zmień
nazwy plików**, a reszta jest w menu **Więcej działań**. Lista **Pliki
wymagające uwagi** pod krokami pokazuje pliki, które wciąż czegoś wymagają,
każdy z okładką, przyciskiem odtwarzania i tym, czego wymaga. W playliście
**Pokaż** i pole wyszukiwania nad listą zawężają też to, które pliki bierze
krok. W całej kolekcji zaznacz pliki albo wybierz folder i użyj paska na dole.

#### Zmiany zapisywane w rekordboxie

Gdy włączone jest **Aktualizuj rekordboxa razem z moimi plikami** (Ustawienia >
Kolekcja rekordbox), plik, który DJ HQ przenosi, przemianowuje, konwertuje albo
przywraca, jest aktualizowany także w rekordboxie, a utwór zachowuje playlisty,
punkty cue i siatkę. Przy zamkniętym rekordboxie dzieje się to od razu. Jeśli
rekordbox był otwarty, zmiany czekają i mówi o tym informacja na każdej stronie.
**Sprawdź i zapisz…** pokazuje je; nic nie zostaje zapisane, dopóki nie
wybierzesz **Zapisz w rekordboxie**, a **Nie zapisuj…** je porzuca.

Z nowymi utworami jest inaczej, bo autoanaliza rekordboxa może ustawić im
własną tonację, siatkę i punkty cue. DJ HQ pyta, zanim je doda, dopóki nie
zapamiętasz odpowiedzi. Ten wybór jest w Ustawienia > Kolekcja rekordbox.

Przy wyłączonym przełączniku DJ HQ tylko czyta rekordboxa. Niczego tam nie
zapisuje, także cue, fraz i playlist, a tego, co zapisał wcześniej, nie cofnie,
dopóki nie włączysz przełącznika z powrotem. Przy włączonym **Cofnij** wycofuje
zmianę w rekordboxie, chyba że te same cue, frazy albo playlisty zmieniły się
tam od tego czasu; wtedy nic nie jest nadpisywane.

### Wygląd, wyszukiwanie i pasek boczny

![DJ HQ w trybie ciemnym](docs/screens/missing-dark.png)

![Przewodnik: panel po prawej szczegółowo objaśnia stronę Brakujące](docs/screens/guide.png)

- Przycisk ze słońcem i księżycem na dole paska bocznego przełącza między
  trybem jasnym, ciemnym i „jak w systemie”.
- Pole wyszukiwania filtruje bieżącą listę po wykonawcy, tytule albo nazwie
  pliku. Naciśnij `/`, żeby do niego przejść.
- **Pokaż** nad listą wybiera, co na niej widać, także kilka filtrów naraz,
  a **Wyczyść** je zdejmuje. **Sortuj** albo kliknięcie nazwy kolumny zmienia
  kolejność. Strzałki, Page Up, Page Down, Home i End przechodzą po liście.
- Okna nie da się zmniejszyć poniżej 1440 x 800, chyba że ekran jest mniejszy.
- Przycisk **?** w prawym górnym rogu otwiera Przewodnik po stronie, na której
  jesteś: co znaczy każdy wiersz, oznaczenie, przycisk i filtr oraz co z nimi
  zrobić, dokładniej niż oprowadzanie. To samo daje naciśnięcie `?`.
- Karta na górze paska bocznego pokazuje aktywną playlistę i to, ile jej utworów
  jest w twojej kolekcji; liczniki przy każdej liście aktualizują się na bieżąco.
  **Wszystkie utwory** to cała playlista, a **Brakujące** i **Mam** dzielą ją
  na dwie części.
- Wiersz stanu na dole paska bocznego mówi, co DJ HQ wie o playliście: kiedy
  ostatnio sprawdził ją na SoundCloud, że właśnie ją pobiera, że odświeżenie się
  nie udało i widać zapisane dane albo ilu utworów nie udało się odczytać.
  W wąskim oknie pasek boczny ma do tego mały przycisk, a wiersz pod tytułem
  strony pokazuje tylko to, co wymaga twojej uwagi (nieudane odświeżenie,
  nieodczytane utwory, aktualizację). Te przyciski otwierają **Stan playlisty**
  z przyczyną, przyciskiem **Spróbuj ponownie** i folderami kolekcji.
- Przycisk **⋯** na dole paska bocznego otwiera playlistę na SoundCloud,
  ponownie skanuje folder z muzyką, eksportuje plik XML rekordbox, powtarza
  oprowadzanie, sprawdza aktualizacje oraz dodaje i usuwa playlisty. Zębatka
  obok otwiera Ustawienia.

### Ustawienia

![Ustawienia: foldery kolekcji, folder na nowe utwory i obserwowany folder pobranych z automatycznym przenoszeniem](docs/screens/settings.png)

Zębatka na dole paska bocznego. Karty są podzielone na sześć grup; spis po lewej
pokazuje karty każdej grupy i podświetla tę, którą czytasz. **Kolekcja**:
foldery kolekcji i folder na nowe utwory, obserwowany folder pobranych i
przełącznik automatycznego przenoszenia dokładnych dopasowań. **Playlisty**, gdy
jest wybrana playlista: jej link, jej własny folder na nowe utwory, **Usuń tę
playlistę…** i to, jak często playlista jest sprawdzana. **Pliki**: reguły
konwersji, w tym AIFF zamiast WAV (zobacz
[niżej](#aiff-zamiast-wav-i-przeniesienie-folderu)), oraz kopie zapasowe (ile
miejsca zajmują oryginały przekonwertowanych plików oraz pliki zastąpione i
usunięte, z przyciskiem **Wyczyść kopie zapasowe…**, gdy masz pewność, że nie
będą potrzebne). **Analiza utworu**: tonacja i przebieg oraz cue.
**Integracje**, między innymi: **Korzystaj z SoundCloud** (zob.
[Integracje](#integracje)), kolekcja rekordboxa, konto SoundCloud zalogowane na
Discover (wylogowanie i przełącznik, który dodaje do polubień każdy dodany
utwór) oraz to, gdzie otwierają się utwory (Discover albo przeglądarka).
**Aplikacja**: wygląd, język, skróty klawiszowe, [synchronizacja między
komputerami](#synchronizacja-między-komputerami), przenoszenie i kopia
konfiguracji (**Eksportuj konfigurację…** i **Importuj konfigurację…**) oraz
aktualizacje.

Każde ustawienie zapisuje się, gdy je zmienisz, a wiersz obok mówi **Zapisano**
(z wartością, jeśli w międzyczasie wpisałeś coś nowszego) albo że nie udało się
go zapisać, żebyś mógł spróbować ponownie.

**Skróty klawiszowe.** **Zmień skróty…** otwiera wszystkie klawisze, które
możesz zmienić: odtwarzacz i jego kolejkę, wyszukiwanie i Przewodnik, strony na
pasku bocznym, Discover, playlisty rekordboxa, Kreator setów oraz pianino i cue
w Analizie utworu. Kliknij klawisz, a potem naciśnij nowy, sam albo z dowolnymi
z: Shift, Alt / Option, Ctrl, Cmd (np. Cmd+→ dla beat jump); odrzucone są tylko
klawisze, bez których aplikacja i system się nie obejdą (Cmd+Q, Cmd+W, Cmd+C,
Cmd+V, Cmd+X, Cmd+A, Cmd+Z, Cmd+Tab, Cmd+Space; na Windows z Ctrl). Klawisz
z menu, który zajmiesz (Cmd+M minimalizuj, Cmd+H ukryj, Cmd+R przeładuj,
powiększenie, pełny ekran), robi wtedy Twój skrót. Esc anuluje. Na górze jest
pianino z literą na każdym klawiszu: kliknij klawisz pianina i naciśnij literę,
która ma go grać. Klawisz, który ma już inna akcja, zamienia się z nią po
potwierdzeniu (małe okno mówi, która akcja go teraz ma i jaki klawisz dostanie
w zamian), a taki, którego nie da się zamienić (nuty nie zagrasz z Alt), zostaje
odrzucony z wyjaśnieniem dlaczego. Każdy hot cue A–H ma własny klawisz (na start
Alt+1…8), tak samo memory cue (Alt+M). Usuwanie to modyfikator, który wybierasz
spośród Ctrl, Option / Alt, Shift i Cmd, pojedynczo albo razem: przytrzymany
z klawiszem cue usuwa to cue (przy hot cue na 1, W, 2, 3, E i Shift jako
modyfikatorze usuwania Shift+1 usuwa hot cue A, Shift+W hot cue B). Usuwany
memory cue to ten w miejscu odtwarzania albo najbliższy przed nim. Na zakładce
Klucz pierwszeństwo mają litery pianina, na zakładce Grid i cue klawisze cue.
Każdy klawisz ma własny przycisk cofnięcia, a **Przywróć wszystkie domyślne**
najpierw pyta, a potem przywraca klawisze, z którymi przyszedł DJ HQ. Wszystkie
podpowiedzi w aplikacji pokazują klawisze tak, jak je ustawisz, a **?**
w Analizie utworu wypisuje je w grupach. Klawisze są te same na każdym
komputerze: klawisz z Cmd na Macu to ten sam klawisz z Ctrl na Windows (Ctrl na
Macu zostaje Ctrl, a klawisz Windows też się nie zmienia). Klawisz, który inny
system zajmuje dla siebie (Alt+F4 na Windows, Shift+Cmd+3 na Macu), działa
tutaj, a znak ostrzeżenia w edytorze mówi, gdzie może nie działać.

**Język.** DJ HQ działa po angielsku i po polsku. Przy ustawieniu
**Automatycznie** aplikacja używa języka twojego komputera: po polsku
w polskim systemie, po angielsku w każdym innym. **English** albo **Polski**
ustawia język na stałe. Zmiana działa od razu, bez ponownego uruchamiania,
i obejmuje też Przewodnik, oprowadzanie i okna wyboru plików. Nazwy utworów,
wykonawców i plików oraz komunikaty samego SoundCloud zostają takie, jakie są.

**Klucz dostępu.** Jeśli masz klucz dostępu, wklej go w karcie **Klucz
dostępu** na dole Ustawień i naciśnij **Odblokuj**. Karta daje potem **Sprawdź teraz** i **Usuń z tego
komputera**; usunięcie klucza zwalnia go, więc można go użyć na innym
komputerze. Bez klucza nic się nie zmienia i nic nie jest nigdzie wysyłane.

### Więcej niż jeden folder

Twoje utwory mogą być rozrzucone po kilku folderach albo posortowane
w podfoldery. Oba przypadki działają:

- **Dodaj folder** na karcie Foldery kolekcji w Ustawieniach dodaje folder do
  kolekcji. Każda playlista jest dopasowywana do plików we wszystkich folderach
  kolekcji. Przycisk **×** obok folderu przestaje go obserwować; jego pliki
  zostają na miejscu. **Nowe utwory trafiają do** to folder, do którego
  przenoszone są pobrane pliki.
- **Uwzględnij podfoldery** przy każdym folderze skanuje też foldery wewnątrz
  niego. Domyślnie jest włączone.

Gdy w kolekcji jest więcej niż jeden folder, każdy plik jest wypisany z nazwą
swojego folderu na początku, na przykład `Deep/Artist - Title.wav` albo
`Vinyl rips/Artist - Title.wav`, żeby było widać, gdzie leży każdy z nich.
Tagi, konwersja, kopie zapasowe i przywracanie działają tak samo w każdym
folderze.

Pliki w podfolderach są wypisane razem z podfolderem, na przykład
`2024/Artist - Title.wav`. Na stronie Kolekcja lista **Zakres** pokazuje każdy
folder i podfolder z plikami: wybierz jeden razem z **Pokaż > Bez playlisty**,
żeby zobaczyć leżące tam pliki, które nie pasują do niczego w Twoich
playlistach.

### AIFF zamiast WAV i przeniesienie folderu

Ustawienia > **Reguły konwersji plików** to jedna reguła na format: WAV → AIFF, AIFF → WAV, FLAC i ALAC
zawsze na AIFF lub WAV albo tylko wtedy, gdy odtwarzacz ich nie czyta (Przygotuj › Konwertuj), oraz
MP3 / AAC / OGG tylko wtedy, gdy odtwarzacz ich nie czyta. Reguła „zawsze” działa przy przenoszeniu
pliku do kolekcji i po kliknięciu **Zastosuj teraz…**. **Oryginały po konwersji według tych reguł**
zostają w kopiach zapasowych (działa Cofnij i Przywróć oryginały), trafiają do
Kosza albo są usuwane. Wybierasz to osobno na każdym komputerze. Konwersja dla
odtwarzacza zawsze je zachowuje. Wybór **Usuń** najpierw pyta (**Włącz trwałe
usuwanie**): nic nie jest wtedy usuwane, ale od następnej konwersji według reguł
każdy oryginał jest usuwany na zawsze, gdy nowy plik zostanie sprawdzony, bez
Cofnij. Co jakiś czas DJ HQ proponuje wyczyszczenie kopii zapasowych, gdy
przekroczą 1 GB.

rekordbox pokazuje okładki plików AIFF, a plików WAV nie, dlatego DJ HQ może
zamieniać pliki WAV na pliki AIFF z tym samym dźwiękiem, tą samą
częstotliwością próbkowania i głębią bitową: włącz **Konwertuj nowe pliki WAV
do AIFF** w Ustawienia > Reguły konwersji plików dla nowych pobranych plików albo użyj
tam przycisku **Konwertuj pliki WAV do AIFF…** dla plików, które już masz.
Każda kopia jest porównywana z plikiem WAV, zanim plik WAV trafi do kopii
zapasowych. **Przywróć oryginały** na stronie Przygotuj to cofa: plik WAV
wraca, a plik AIFF trafia do kopii zapasowych. Gdy włączone jest **Aktualizuj
rekordboxa razem z moimi plikami**, kolekcja rekordboxa idzie za tym. Bez tego
rekordbox widzi potem nowe pliki bez punktów cue: wyeksportuj kolekcję
w rekordbox przez Plik > Eksportuj kolekcję w formacie xml, wybierz ten plik
przyciskiem **Zaktualizuj eksport z rekordbox…** i zaimportuj z nowego pliku,
który DJ HQ zapisuje obok, playlisty, które wymienia (utwory spoza playlist
trafiają do kolekcji rekordbox przez Wszystkie utwory). Jeśli folder kolekcji
został przeniesiony albo zmieniono jego nazwę, dodaj go w nowym miejscu
przyciskiem **Dodaj folder** w Ustawienia > Foldery kolekcji, a potem usuń stary
wiersz przyciskiem **×**. Żadne pliki nie są przenoszone, a utwór dopasowany do
pliku w starym folderze zachowa dopasowanie, gdy w kolekcji jest plik o tej
samej nazwie, także z innym rozszerzeniem. Dzięki temu, gdy kopie AIFF są
w innym folderze kolekcji, możesz usunąć folder z plikami WAV.

### Więcej niż jedna playlista

Kliknij **+ Dodaj playlistę** na pasku bocznym, żeby połączyć kolejną
playlistę SoundCloud z kolekcją, a między playlistami przełączaj się, klikając
nazwę na górze. Dopasowanie i zmieniona nazwa należą do utworu, więc są
wspólne dla wszystkich playlist, na których jest ten utwór; tylko oznaczenia
nowości każda playlista ma własne.

### Inny komputer albo kopia zapasowa

Eksport to twoja konfiguracja z jednej chwili. Żeby dwa komputery były cały
czas takie same, użyj zamiast tego
[synchronizacji między komputerami](#synchronizacja-między-komputerami).

**Ustawienia > Kopia konfiguracji > Eksportuj konfigurację…**
zapisuje jeden plik, `DJ HQ config <date>.djhq.json`, ze wszystkim, co DJ HQ
wie o twoich playlistach i kolekcji: link SoundCloud i listę utworów każdej playlisty,
jej dopasowania (ręczne i automatyczne), edytowane nazwy, oznaczenia Mam / Brak
/ niedostępny, nowości i twoje ustawienia (częstotliwość odświeżania,
automatyczne przenoszenie, wygląd, docelowy odtwarzacz). Zapisz go na
pamięci USB albo w folderze w chmurze (dla DJ HQ folder w chmurze to zwykły
folder na dysku) i zaimportuj na drugim komputerze, na komputerze z Windows albo
znowu na tym, jako kopię zapasową.

Czego nie ma w pliku: samej muzyki, oryginałów z kopii zapasowej (więc
*Przywróć oryginały* nie ma czego przywrócić na nowym komputerze), logowania
do SoundCloud, ustawienia języka i ścieżek z tego komputera: folder Pobrane
jest tam wyszukiwany od nowa. Pliki są zapisywane pod nazwą wewnątrz folderu
kolekcji, nigdy pełną ścieżką, więc plik z Maca da się zaimportować na
Windows i na odwrót.

Link udostępniania prywatnej playlisty działa jak hasło. Gdy playlista ma taki
link, eksport o tym mówi i proponuje **Nie zapisuj linków**; playlista trafia
wtedy na nowy komputer bez linku, mówi o tym na każdej stronie i nie jest
sprawdzana pod kątem zmian, dopóki nie wkleisz linku ponownie przez **Zmień
link…**. Cała reszta działa na podstawie listy utworów z pliku.

**Importuj konfigurację…** (także na ekranie powitalnym świeżej instalacji)
działa krokami i nic się nie zmienia przed ostatnim:

1. Wybierz plik. DJ HQ go czyta i sprawdza; plik z nowszej wersji DJ HQ, plik
   uszkodzony albo ucięty, a także plik z nazwami plików wskazującymi poza
   folder kolekcji, jest odrzucany.
2. Co jest w środku: dla każdej playlisty utwory, dopasowania (ręczne
   i znalezione przez DJ HQ), edytowane nazwy i oznaczenia oraz to, co import
   zastąpi na tym komputerze.
3. Foldery z muzyką: dla każdego folderu kolekcji folder na tym komputerze
   (Przeglądaj… albo wpisz ścieżkę). DJ HQ liczy, ile plików tego folderu tam
   znajduje, zanim cokolwiek zmieni. Pliki są znajdowane po nazwie, także gdy
   kopia zmieniła wielkość liter albo sposób zapisu liter z akcentami, oraz po
   nazwie pliku, która występuje w folderze dokładnie raz, gdziekolwiek (wtedy
   włącza się *Uwzględnij podfoldery*). Nazwa, która występuje dwa razy,
   zostaje bez dopasowania, zamiast zgadywania.
4. Potwierdź. Dopasowania, których pliku nie ma w folderze, są usuwane. Gdy
   nie ma tam jeszcze żadnego pliku z playlisty (nowy komputer, muzyka jeszcze
   nieskopiowana), nadal możesz ją zaimportować: playlista czeka wtedy na
   swoje pliki, zachowuje wszystkie dopasowania i wskazuje każdy plik, gdy się
   pojawi, dopóki nie klikniesz **Kopiowanie zakończone**. Nic, co wcześniej
   nie było nowe, nie pokaże się jako nowy plik.

Import zastępuje playlisty i foldery kolekcji na tym komputerze (dodawanie playlisty obok
istniejących pojawi się później). Zanim cokolwiek zapisze, robi kopię bieżących
danych (`<time>-before-import.djhq.db`) w `backups/` w folderze danych
(zachowywanych jest pięć ostatnich kopii i każda kopia z ostatniego tygodnia).
Żeby wrócić: zamknij DJ HQ, usuń `djhq.db-journal`, jeśli istnieje, i skopiuj
kopię zapasową na miejsce `djhq.db`. Kopia zrobiona przez DJ HQ 1.7 lub
starszy (`…-before-import.state.json`): zamknij DJ HQ, przenieś `djhq.db` poza
folder danych, skopiuj tam kopię zapasową jako `state.json` (a także
`…-before-import.prefs.json` z tego samego czasu, jeśli jest, jako
`prefs.json`, dla ustawień wyglądu) i uruchom DJ HQ; aplikacja przeniesie je do
nowej bazy danych.

### Synchronizacja między komputerami

Korzystaj z DJ HQ na więcej niż jednym komputerze, na przykład na Macu
w studiu i na laptopie z Windows: twoje ustawienia, playlisty i to, co DJ HQ
wie o twoich plikach, są takie same na każdym z nich dzięki folderowi na dysku
w chmurze, którego już używasz (Dysk Google, Dropbox, iCloud Drive, OneDrive,
Box, Nextcloud albo dowolny folder, który inna aplikacja utrzymuje taki sam na
twoich komputerach, na przykład Syncthing albo folder sieciowy). DJ HQ trzyma
tam swoje małe pliki, w folderze o nazwie `DJ HQ Sync`. Nigdy nie umieszcza tam
swojej bazy danych i nigdy nie kopiuje plików muzycznych.

**Włączanie.** **Ustawienia > Synchronizacja między komputerami > Włącz
synchronizację…** (w grupie Aplikacja) prowadzi przez kolejne kroki:

1. Folder w chmurze. DJ HQ pokazuje dyski w chmurze, które znalazł na tym
   komputerze; **Inny folder…** pozwala wybrać dowolny inny. Folder, w którym
   nie może być folderu synchronizacji (cały dysk, folder danych DJ HQ, folder
   wewnątrz twoich folderów z muzyką albo je zawierający), zostaje odrzucony
   z wyjaśnieniem dlaczego, a przy folderze, którego nie synchronizuje żaden
   znany DJ HQ dysk w chmurze, pojawia się ostrzeżenie.
2. Co synchronizować (zobacz niżej).
3. Trzymaj pliki na tym komputerze: ustaw folder synchronizacji tak, żeby
   trzymał pliki na tym komputerze, wtedy DJ HQ nigdy nie czeka, aż dysk je
   pobierze.

Na drugim komputerze wybierz ten sam folder w chmurze: na tej samej karcie albo
przez **Użyj mojej konfiguracji z folderu w chmurze** na ekranie powitalnym
świeżej instalacji. Potem dla każdego folderu z muzyką z twojej konfiguracji
wskazujesz, gdzie jest na tamtym komputerze. Folder na dysku w chmurze DJ HQ
proponuje po jego miejscu na dysku, a folder o tej samej nazwie co któryś
z konfiguracji po nazwie; zanim cokolwiek się zmieni, DJ HQ liczy, ile jego
plików rozpoznaje. **Nie ma go na tym komputerze** pomija folder: jego
informacje poczekają, a folder możesz wybrać później w **Ustawienia > Foldery
kolekcji**. O plik, którym może być więcej niż jeden plik na tamtym
komputerze, DJ HQ pyta, nigdy nie zgaduje. Jeśli tamten komputer ma już własne
dane, wybierasz, co się dzieje tam, gdzie różnią się od konfiguracji: **Pytaj
mnie o każdy**, **Zostaw wersje z tego komputera** albo weź wersje z drugiego
komputera. Folder Pobrane i połączenie z rekordboxem zwykle są inne na każdym
komputerze; zostają przejęte tylko wtedy, gdy je zaznaczysz.

**Co jest synchronizowane.** Trzy części, wybierane na każdym komputerze, gdy
zaczyna synchronizować; to, co wyłączysz, zostaje na tym komputerze takie,
jakie jest:

- **Ustawienia**: wygląd, język, skróty klawiszowe, zapis tonacji, model
  odtwarzacza, reguły konwersji i inne ustawienia całej aplikacji.
- **Playlisty**: twoje playlisty z SoundCloud z ostatnią kopią każdej, ich
  kolejność, statusy, poprawione nazwy oraz to, który plik jest którym
  utworem.
- **Informacje o plikach**: utwory znalezione na SoundCloud, oznaczenia „Nie ma
  na SoundCloud” oraz przygotowane punkty cue i siatki beatów.

Tylko na danym komputerze: położenie folderów z muzyką i folderu Pobrane,
połączenie z rekordboxem, automatyczny zapis cue, to, co dzieje się
z oryginałami po konwersji według reguł, historia z Cofnij oraz oryginały
zachowane przez DJ HQ. Pliki są zapisywane pod swoim folderem z muzyką i ścieżką
wewnątrz niego, nigdy pełną ścieżką, więc foldery mogą leżeć gdziekolwiek na
każdym komputerze, tak samo na Macu, jak i na komputerze z Windows. Plik zostaje
odnaleziony także wtedy, gdy jego nazwa różni się wielkością liter albo sposobem
zapisu liter z akcentami, po samej nazwie, gdy jego folder jest inaczej ułożony,
a po rozmiarze i długości, gdy tę samą nazwę ma więcej niż jeden plik.

**Na co dzień.** DJ HQ synchronizuje sam: kilka sekund po zmianie, gdy jego
okno wraca na wierzch, i gdy dysk w chmurze przyniesie coś nowego;
**Synchronizuj teraz** robi to od razu. Zmiany z innego komputera pojawiają się
bez ponownego uruchamiania („Dane zmieniły się na innym komputerze — wczytano
je ponownie”). Bez połączenia wszystko działa jak zwykle, a zmiany wychodzą,
gdy folder wróci. Karta pokazuje stan synchronizacji (**Aktualna**, **W toku**,
**Czeka na dysk**, **Nie pobrano** …), czas ostatniej synchronizacji i twoje
inne komputery.

**Różnice.** Gdy to samo zostało zmienione na dwa różne sposoby na dwóch
komputerach, zanim się zsynchronizowały (na przykład każdy przypiął do jednego
utworu inny plik), nic nie jest nadpisywane: informacja na górze strony mówi,
ile zmian się różni, a **Przejrzyj** pokazuje obie wersje i komputer, na którym
powstała każda z nich. Wybierz jedną przy każdej różnicy albo jedną stronę dla
wszystkich; do tego czasu każdy komputer zachowuje swoją. „Kopię konfliktową”,
którą dysk w chmurze zrobi z własnych plików DJ HQ, DJ HQ scala tak samo.

**Prywatne linki.** Link udostępniania prywatnej playlisty działa jak hasło,
a w folderze synchronizacji jest zapisany zwykłym tekstem. DJ HQ pyta, zanim
go udostępni: **Udostępnij je** albo **Zostaw je tutaj**; wtedy twoje inne
komputery dostaną playlistę bez linku (pokażą jej ostatnią kopię, ale nie
odświeżą jej). Ten wybór można później zmienić na karcie.

**Nic nie ginie.** Zanim synchronizacja cokolwiek zmieni na tym komputerze,
DJ HQ zapisuje kopię swojej bazy danych (`backups/<time>-before-sync.djhq.db`
w folderze danych; najwyżej jedną na sześć godzin, zachowywanych jest pięć
ostatnich). Plik folderu synchronizacji, którego jeszcze nie ma w całości
(wciąż się pobiera, jest ucięty), nigdy nie jest brany za usunięty. Gdy inny
komputer używa nowszej wersji DJ HQ, synchronizacja na tym zostaje wstrzymana
(albo tylko przyjmuje zmiany), dopóki nie zaktualizujesz DJ HQ; cała reszta
działa jak zwykle. Gdy folder danych został skopiowany z komputera, który już
synchronizuje (przywrócona kopia zapasowa, sklonowany dysk), DJ HQ pyta **Czy
to inny komputer?** i czeka na odpowiedź, żeby te dwa komputery nigdy nie
zapisywały jako jeden.

**Wyłącz synchronizację…** zostawia wszystko na tym komputerze tak, jak jest.
Do wyboru: zostawić folder synchronizacji (twoje inne komputery synchronizują
dalej), usunąć też ten komputer z listy w folderze albo usunąć cały folder
synchronizacji dla wszystkich komputerów (znikną tylko pliki DJ HQ; wszystko
inne w tym folderze zostanie).

**Muzyka na dysku w chmurze.** DJ HQ nie kopiuje muzyki: jeśli folder
z muzyką też jest na dysku w chmurze, dysk przenosi pliki na każdy komputer,
a DJ HQ je tam znajduje. W takim folderze:

- **Pliki tylko w chmurze.** Dysk w chmurze może trzymać niektóre pliki tylko
  online. DJ HQ nigdy ich nie pobiera, żeby je odczytać (pobrałaby się wtedy
  cała kolekcja naraz): taki plik ma oznaczenie **Tylko w chmurze**, jego tagi
  i format pokażą się, gdy będzie na tym komputerze, a zapis tagów, okładek
  i konwersja go pomijają i o tym mówią. Odtworzenie wybranego pliku działa
  (dysk pobierze ten jeden). Strona Kolekcja i Ustawienia > Foldery kolekcji
  liczą takie pliki, a **Jak?** pokazuje, jak zatrzymać pliki folderu na tym
  komputerze na Dysku Google, w Dropboksie, iCloud Drive, OneDrive i Box.
- **Jeden komputer w danej chwili.** Gdy synchronizacja jest włączona,
  komputer, który zmienia pliki w takim folderze (zapis tagów albo okładek,
  zmiana nazw, konwersja, przeniesienie pobranego pliku, usuwanie,
  przywracanie oryginałów, zapisanie tonacji w pliku, Cofnij), najpierw
  rezerwuje ten folder przez folder synchronizacji. Inny komputer, który w tym
  czasie spróbuje, dowie się, który komputer pracuje i nad czym, i może
  spróbować ponownie, gdy tamten skończy; odtwarzanie i przeglądanie działają
  dalej. Bez synchronizacji informacja ostrzega, że DJ HQ na dwóch komputerach
  mógłby zmienić jeden plik w tym samym czasie.
- **Zmiany nazw idą za plikami.** Plik, któremu zmieniono nazwę albo który
  przekonwertowano na jednym komputerze, zachowuje na pozostałych dopasowanie,
  oznaczenia, punkty cue i historię, gdy dysk go tam przyniesie (DJ HQ czeka na
  to do tygodnia).
- **Pobrane pliki trafiają w całości.** Pobrany plik przenoszony do takiego
  folderu jest kopiowany pod tymczasową nazwą i dostaje swoją nazwę dopiero
  w całości, a reguła konwersji „zawsze” konwertuje go, zanim trafi do
  folderu, więc inne komputery nigdy nie dostaną połowy pliku ani wersji sprzed
  konwersji.
- **Kopie konfliktowe.** Gdy dwa komputery zmieniły jeden plik muzyczny naraz,
  dysk może zachować obie wersje, jedną pod inną nazwą („Utwór (Jan's
  conflicted copy).mp3”, „Utwór 2.mp3”, „[Conflict] Utwór.mp3”). Informacja na
  stronie Kolekcja je wymienia: **Zostaw oba**, **Zostaw oryginał** albo
  **Zostaw kopię**. DJ HQ nigdy sam nie usuwa żadnej z nich: plik, który
  przestaje być potrzebny, trafia do `sync-conflicts/audio/` w folderze danych,
  a Cofnij go przywraca.
- **Cofnij najpierw pyta**, gdy plik zmienił się od tego czasu, może na innym
  komputerze (**Cofnąć mimo to?**): cofnięcie utraci tę późniejszą zmianę.

## Wskazówki i rozwiązywanie problemów

- **Dopasowanie jest złe.** Kliknij nazwę pliku pod utworem i wybierz
  właściwy plik albo *Bez pliku*. Menu **⋯** wiersza pozwala ręcznie ustawić Mam
  albo Brak.
- **Utwór nie ma przycisku Za darmo ani Kup.** Wgrywający nie ustawił linku do
  zakupu i nie podał go w opisie, a szukanie linków nie znalazło utworu na SoundCloud ani na Bandcamp. Jeśli SoundCloud
  pokazuje na stronie utworu przycisk Free DL, otwórz utwór raz na stronie Discover, a przycisk
  pojawi się też w DJ HQ. Menu **⋯** nadal otwiera utwór na
  SoundCloud.
- **Znajdź na SoundCloud nic nie znajduje.** Spróbuj krótszego tekstu i usuń
  część z remiksem. Niektórych wersji w ogóle nie ma na SoundCloud; **⋯ >
  Szukaj na soundcloud.com** otwiera wyszukiwarkę samej strony.
- **Kliknięcie okładki otwiera Discover, ale nic nie gra.** SoundCloud wymaga
  zalogowania, zanim cokolwiek odtworzy. Zaloguj się raz na stronie Discover;
  sesja zostaje zapamiętana.
- **„SoundCloud chce sprawdzić, czy jesteś człowiekiem”.** Ochrona SoundCloud
  przed botami pokazała weryfikację (captcha) na stronie Discover. Otwórz
  Discover, rozwiąż ją, a odtwarzanie, Dodaj i serce znowu zadziałają.
- **Pobrany plik się nie pojawia.** Niedokończone pobieranie jest pomijane:
  poczekaj, aż się skończy, i kliknij **Skanuj**. Plik, którego nazwa już
  istnieje w twoim folderze, liczy się jako „już w kolekcji”.
- **rekordbox po konwersji wciąż pokazuje starą głębię bitową.** Ta kolumna
  jest zapamiętana. Kliknij utwór prawym przyciskiem i wybierz *Analyze Track*
  (punkty hot cue przetrwają) albo to zignoruj: odtwarzanie używa prawdziwego
  pliku.
- **Tagi nie są widoczne przy utworach, które już są w rekordbox.** Zaznacz
  je, kliknij prawym przyciskiem i wybierz *Reload Tag*.
- **Playlista XML się zaimportowała, ale utwory wyglądają tak samo.** To
  kaprys rekordbox: import playlisty nie aktualizuje utworów, które już są
  w kolekcji. Kliknij prawym przyciskiem utwory w gałęzi *rekordbox xml*
  i zaimportuj także je.
- **„Nie można odczytać folderu z muzyką: operation not permitted” (macOS).** Daj
  aplikacji dostęp do folderu z muzyką: Ustawienia systemowe > Prywatność
  i ochrona > Pliki i foldery.
- **Synchronizacja pokazuje „Czeka na dysk”.** Folderu synchronizacji nie ma:
  czy aplikacja dysku w chmurze działa i jest zalogowana? DJ HQ działa dalej
  i zsynchronizuje, gdy folder wróci. **„Nie pobrano”**: dysk nie przeniósł
  jeszcze plików folderu synchronizacji na ten komputer; ustaw folder tak, żeby
  trzymał pliki na tym komputerze.
- **macOS mówi, że aplikacja jest „uszkodzona” i należy ją przenieść do
  Kosza.** Dzieje się tak, gdy narzędzie do pobierania usunie podpis aplikacji.
  Pobierz plik DMG ponownie przez Safari albo Chrome. Jeśli nadal widać
  komunikat o uszkodzeniu, jednorazowa poprawka w Terminalu to
  `xattr -cr "/Applications/DJ HQ.app"`.

## Twoje pliki i twoje dane

**DJ HQ ostrożnie obchodzi się z twoimi plikami.** Zapis tagów kopiuje dźwięk
bit w bit i sprawdza go przed zastąpieniem pliku; przy jakiejkolwiek
wątpliwości oryginał zostaje nietknięty. Konwersja dla odtwarzacza najpierw
zapisuje oryginał w kopii zapasowej, a potem sprawdza długość. Kopie zapasowe
zostają, dopóki ich nie wyczyścisz. Pobrany plik jest przenoszony, a nie
kopiowany: w folderze Pobrane nic po nim nie zostaje. Mimo to rób własne kopie
zapasowe.

**Gdzie co jest.** Aplikacja trzyma dane w systemowym folderze danych
użytkownika: `~/Library/Application Support/DJ HQ` na macOS
i `%APPDATA%\DJ HQ` w Windows. Uruchomiona ze źródeł używa zamiast tego
folderu projektu. W środku:

| | |
| --- | --- |
| `djhq.db` | baza danych: playlisty i ich kopie, foldery kolekcji, ręczne dopasowania, zmienione nazwy, oznaczenia nowości, ustawienia i wygląd (`djhq.db-journal` leży obok, gdy DJ HQ działa) |
| `originals/<playlist>/` | oryginały zapisane przed konwersją (`<playlist>` to wewnętrzny identyfikator playlisty) |
| `originals/<playlist>/replaced/` | pliki zastąpione przez pobrane i pliki usunięte z kolekcji |
| `rekordbox.xml` | ostatni eksport rekordbox |
| `link-lookups.json` | co szukanie linków znalazło na SoundCloud, podobne strony oraz te, które przyjąłeś albo odrzuciłeś |
| `backups/` | kopie `djhq.db` sprzed każdego importu konfiguracji (ostatnie pięć i wszystkie z ostatniego tygodnia) oraz sprzed zmian wprowadzonych przez synchronizację (`<time>-before-sync.djhq.db`, ostatnie pięć) |
| `sync-base/` | synchronizacja między komputerami: jej ustawienia na tym komputerze, ostatnia zsynchronizowana wersja każdego pliku folderu synchronizacji (z nią porównywana jest zmiana) i to, który plik na tym komputerze odpowiada każdej informacji o pliku |
| `sync-conflicts/` | różnice czekające na twój wybór, kopie konfliktowe z folderu synchronizacji po scaleniu, a w `audio/` pliki muzyczne odłożone przy kopiach konfliktowych |
| `sync-music.json` | zmiany nazw i konwersje z innych komputerów czekające, aż ich pliki tu dotrą, oraz kopie konfliktowe, przy których wybrano **Zostaw oba** |
| `state.json.imported-<time>` | `state.json` z DJ HQ 1.7 lub starszego, taki, jaki był w chwili przeniesienia do `djhq.db` (zachowany, nigdy więcej nie czytany; tak samo `prefs.json`) |
| `Partitions/` | sesja logowania do SoundCloud dla Discover (Ustawienia > Wyloguj się ją usuwa) |

Każdy zapis to jedna transakcja SQLite, która zapisuje tylko to, co się
zmieniło, i trafia na dysk, zanim DJ HQ pójdzie dalej, więc awaria albo zanik
zasilania zostawia dane z ostatniego zakończonego zapisu. Jeśli bazy danych
nie da się odczytać przy starcie, DJ HQ odkłada ją na bok jako
`djhq.db.unreadable-<time>`, zaczyna od nowa i o tym mówi, zamiast ją
nadpisać. Dane zapisane przez nowszą wersję DJ HQ są pokazywane, ale starsza
wersja nigdy ich nie zapisuje. Z jednego folderu danych może naraz korzystać
tylko jedna kopia DJ HQ (okno albo serwer headless); druga o tym mówi i się
zamyka.

Trzymaj folder danych na lokalnym dysku, nie w iCloud Drive, Dropboksie,
OneDrive ani na Dysku Google: klient synchronizacji, który kopiuje bazę danych
i jej dziennik w różnych chwilach, może ją uszkodzić. Żeby przenieść dane,
użyj **Eksportuj konfigurację** (zobacz wyżej); żeby korzystać z nich na
więcej niż jednym komputerze,
[synchronizacji między komputerami](#synchronizacja-między-komputerami).

**Powrót do starszej wersji.** DJ HQ 2.0 i nowsze trzymają dane w `djhq.db`;
pierwsze uruchomienie przenosi do niej `state.json` i `prefs.json` i zachowuje
te pliki jako `state.json.imported-<time>` (obok leży `state.json.README.txt`,
który mówi to samo). DJ HQ 1.7 i starsze nie czytają `djhq.db` i startują
puste. Żeby zabrać do takiej wersji bieżące dane: gdy DJ HQ jeszcze działa,
zapisz je przez **Ustawienia > Eksportuj surowe dane (JSON)** (albo
`GET /api/state/raw` w trybie headless); zamknij DJ HQ; umieść ten plik
w folderze danych jako `state.json`. Zmiana nazwy
`state.json.imported-<time>` z powrotem na `state.json` też działa, ale to są
dane sprzed aktualizacji. Surowy eksport pomija ustawienia wyglądu (motyw,
obejrzane oprowadzanie): żeby je zachować, zmień nazwę
`prefs.json.imported-<time>` z powrotem na `prefs.json`.

**Ponowne przejście na nowszą wersję.** Dopóki `djhq.db` zawiera dane,
DJ HQ 2.0 i nowsze dalej jej używają i nigdy więcej nie czytają `state.json`:
plik zapisany po przeniesieniu (przez starszą wersję DJ HQ albo przywrócony
surowy eksport) zostaje bez zmian, a informacja mówi, że nie jest używany.
Żeby zamiast tego pracować dalej na tym pliku: zamknij DJ HQ, przenieś
`djhq.db` poza folder danych i uruchom DJ HQ; aplikacja przeniesie `state.json` do
nowej bazy danych. Żeby zachować bazę danych, przenieś `state.json` poza folder
danych.

Gdy folderu kolekcji nie ma (odłączony dysk, folder w chmurze, który się
jeszcze nie zsynchronizował, folder o zmienionej nazwie), aplikacja o tym mówi
i niczego nie zapomina: ręczne dopasowania i oznaczenia nowości wracają razem
z folderem.

**O SoundCloud.** Nie ma klucza API: aplikacja czyta te same publiczne
adresy, których używa odtwarzacz SoundCloud w przeglądarce. Dziś to działa,
ale może przestać, gdy tylko SoundCloud zmieni swoją stronę. Działają
publiczne playlisty, a prywatne przez link udostępniania, który DJ HQ trzyma
w `djhq.db`. Aplikacja zapisuje coś na SoundCloud tylko z Discover, gdzie
logujesz się na własne konto, i tylko wtedy, gdy dodajesz albo usuwasz utwór lub
klikasz serce (nie zmieni playlisty, której nie widzi w całości, bo zapis usunąłby
utwory, których nie widzi); DJ HQ nigdy nie widzi twojego hasła, bo logowanie
odbywa się na soundcloud.com w aplikacji. Playlista jest wczytywana przy
starcie, co 15 minut, gdy okno jest otwarte, i gdy klikniesz Odśwież.
Wyszukiwanie utworów działa, gdy używasz Znajdź na SoundCloud albo Znajdź
wszystkie, oraz w tle przy szukaniu linków do brakujących utworów, bez
logowania (wyłączysz je w Ustawienia > Szukanie linków).

## Poza zakresem

Playlisty ze Spotify oraz prywatne playlisty czytane przez
logowanie do SoundCloud zamiast przez link udostępniania. Bramka pobierania
otwiera się w przeglądarce. Z włączonym **Aktualizuj rekordboxa razem z moimi
plikami** (Ustawienia > Integracje) DJ HQ dopisuje utwory przeniesione do
kolekcji i aktualizuje utwory, których pliki zmienia, konwertuje lub przywraca
(ścieżkę, typ, rozmiar i format pliku). Zapisuje tylko przy zamkniętym
rekordboxie, po zrobieniu kopii bazy. Nigdy nie usuwa utworu, a playlisty,
punkty cue i siatki zostają. Zgłoszenia i PR-y mile widziane.

## Szczegóły techniczne

Uruchamianie ze źródeł, tryb headless, budowa projektu, tłumaczenia (jak dodać
kolejny język), HTTP API i wydania są opisane po angielsku w README.md,
w rozdziale [Technical details](README.md#technical-details); o językach
w rozdziale [Languages](README.md#languages).

## Licencja

MIT, zobacz [LICENSE](LICENSE).
