# DJ HQ

**English** · [Polski](README.pl.md)

**DJ HQ organises your music collection and your rekordbox library. You can connect integrations with other apps.**

**[Download page](https://banneh.github.io/dj-hq-site/)** picks the right installer for your computer and walks you through the first start.

![DJ HQ showing the Missing list: every track you still need, with its download or shop link](docs/screens/missing-light.png)

DJ HQ is a free desktop app for DJs. It works on the folders where your music
lives and on your rekordbox library: it shows the key and BPM of your tracks,
fixes tags, converts the files your Pioneer player can't play, moves new
downloads into your collection and exports rekordbox playlists. Everything runs
on your computer and nothing is uploaded.

The app speaks English and Polish: it follows your system language, and
**Settings > Language** changes it.

## Contents

- [What DJ HQ does](#what-dj-hq-does)
  - [Integrations](#integrations)
- [Install](#install)
  - [Download](#download)
  - [Opening the app for the first time](#opening-the-app-for-the-first-time)
  - [Updating](#updating)
- [Getting started](#getting-started)
- [Using DJ HQ](#using-dj-hq)
  - [Missing: tracks you still need](#missing-tracks-you-still-need)
  - [Have: tracks already in your folder](#have-tracks-already-in-your-folder)
  - [Discover: SoundCloud inside the app](#discover-soundcloud-inside-the-app)
  - [Your Likes](#your-likes)
  - [New: what changed since you last looked](#new-what-changed-since-you-last-looked)
  - [Downloads: moving new files into your collection](#downloads-moving-new-files-into-your-collection)
  - [Not in playlist: files SoundCloud doesn't know about](#not-in-playlist-files-soundcloud-doesnt-know-about)
  - [Prepare for player: tags, conversion and rekordbox](#prepare-for-player-tags-conversion-and-rekordbox)
  - [Appearance, search and the sidebar](#appearance-search-and-the-sidebar)
  - [Settings](#settings)
  - [More than one folder](#more-than-one-folder)
  - [AIFF instead of WAV, and moving a folder](#aiff-instead-of-wav-and-moving-a-folder)
  - [More than one playlist](#more-than-one-playlist)
  - [Moving to another computer, or a backup](#moving-to-another-computer-or-a-backup)
  - [Sync between computers](#sync-between-computers)
- [Tips and troubleshooting](#tips-and-troubleshooting)
- [Your files and your data](#your-files-and-your-data)
- [Technical details](#technical-details)
  - [Run from source](#run-from-source)
  - [Headless mode](#headless-mode)
  - [Project layout](#project-layout)
  - [Languages](#languages)
  - [HTTP API](#http-api)
  - [Releases](#releases)
  - [Out of scope](#out-of-scope)
- [License](#license)

## What DJ HQ does

Your *collection* is the folder (or folders) where your music lives, and DJ HQ
works on all of it. The switcher at the top of the sidebar offers **Whole
collection**, next to every playlist you connect. **Collection**, **Downloads**,
**Track analysis**, **rekordbox**, **Set builder** and **Prepare for player**
work there without any playlist.

- **Collection** lists your files and finds the copies of one recording.
- **Downloads** watches your Downloads folder and moves new files into your
  collection with one click, no renaming. Bandcamp zips are looked inside.
- **Track analysis** shows the key and BPM of your tracks, and lets you check
  them by ear and set beat grids and cue points.
- **rekordbox**: DJ HQ reads keys, BPM, cues and playlists from your rekordbox
  library. It writes there only with your consent, after a backup and only while
  rekordbox is closed.
- **Prepare for player** writes artist and title tags the way rekordbox reads
  them, converts files your Pioneer player can't play (in place, so your cues
  survive), and exports a rekordbox playlist. In the whole collection it changes
  only the files or the folder you pick.
- **Set builder** (beta) plans a set in phases with an energy range, shows what
  fits next by key, BPM and energy, and plays transitions on two decks. The
  transitions you set save by themselves, and **Undo change** goes back one
  step.
- Every file can be **previewed** in the app.
- **Sync between computers** keeps your settings, playlists and what DJ HQ
  knows about your files the same on every computer you use, through a folder
  of your cloud drive.

### Integrations

SoundCloud is the main integration. You choose it on the first
start and can change it in **Settings > Integrations**. While it is off, DJ HQ
never connects to SoundCloud, and the playlists you have stay as they were last
read. The switch is the same on all computers you sync.

**Without a playlist**, **Discover** (soundcloud.com inside the app) and **Your
Likes** are compared with your collection, and the track playing in Discover has
its **Free DL** and **Buy** buttons.

**With a playlist** (a public one, a private one through its share link, or your
Likes page) DJ HQ also compares it with your collection, by names and lengths.
Every playlist is matched against the whole collection, so a track that is in
three playlists is still one file.

- **Missing** lists every playlist track that isn't in your folder yet, with a
  **Free DL** or **Buy** button that opens the download gate or the shop. Links are found in the track's download button *and* in its
  description.
- **Have** shows the file behind each track you own, and flags anything that
  still needs tags, conversion, or could be upgraded from MP3 to lossless.
  Such a track gets one **Upgrade** button that opens the shop; its Free DL,
  often the same MP3, is in the row's **⋯** menu.
- **New** collects tracks added to the playlist and files that arrived in your
  folder since you last looked.
- **Collection** finds the track for files that are in no playlist yet (**Show >
  In no playlist**), so you can add them to one.
- On **Discover** you add or like what you hear with one click. Clicking a
  cover anywhere in DJ HQ plays the track there.

The playlist is checked again every 15 minutes while the window is open, and
whenever you press **Refresh**. DJ HQ writes to SoundCloud only when you ask it
to on Discover, signed in there as yourself; everything else on SoundCloud reads what anyone
with the link can see and needs no login.

**Playlists from YouTube, TIDAL and Apple Music** work the same way: paste the
link in **Add playlist**. YouTube and Apple Music playlists have to be public;
for TIDAL you sign in to your account. DJ HQ only reads them, checks them for
changes and keeps them on this computer, outside sync. Apple Music shows no more
than the first 300 tracks of a playlist, and DJ HQ says so when that happens.

## Install

### Download

The easiest way is the [download page](https://banneh.github.io/dj-hq-site/):
it detects your computer and offers the matching file. Or get the latest build
from the [Releases page](https://github.com/Banneh/dj-hq/releases/latest):

| Your computer | File to download |
| --- | --- |
| Mac with Apple Silicon (M1 or later) | `DJ-HQ-<version>-mac-arm64.dmg` |
| Mac with an Intel chip | `DJ-HQ-<version>-mac-x64.dmg` |
| Windows | `DJ-HQ-Setup-<version>.exe` |

> [!TIP]
> Not sure which Mac you have? Open the Apple menu and choose **About This
> Mac**. If it says *Chip: Apple M…* you want the Apple Silicon file; if it says
> *Processor: Intel…* you want the Intel one.

The Mac app needs macOS 13 or newer (since 3.8.3).

There's nothing else to install; ffmpeg comes bundled.

DJ HQ is made for Mac and Windows.

### Opening the app for the first time

**macOS**

Open the DMG, drag **DJ HQ** into **Applications** and double-click it. The Mac
app is signed with an Apple Developer ID certificate and notarized by Apple
(since 3.7.4), so macOS only asks once whether to open an app downloaded from
the internet. Versions before 3.7.4 were not signed: on those, open
**System Settings > Privacy & Security** and click **Open Anyway** next to
"DJ HQ was blocked".

**Windows**

The Windows installer isn't signed with a Microsoft code signing certificate yet.

SmartScreen says it protected your PC. Click **More info**, then
**Run anyway**.

### Updating

DJ HQ looks for a newer version on GitHub every time it starts, then as often as
**Settings > About DJ HQ** says (every hour, 6 hours, day or week; a day by default),
and downloads it in the background (since 3.7.5). A small notice at the bottom of the sidebar shows the
download, then **Restart and install**: click it to install the new version right
away, or just keep working and it installs when you quit DJ HQ. Your playlists and
settings stay where they are. In a narrow window the notice is an **Update** button
in the line under the page title, with the same actions. **⋯ > Check for updates…**
checks right away.

If the update can't be installed by itself (versions before 3.7.5), the notice
has a **Download** button instead: install the new version over the old one.

The first start after an update lists what changed, version by version, since the
one you had. **⋯ > What's new…** (also in Settings) shows the whole list any time.

## Getting started

![The welcome screen asks for your music folder and a playlist link](docs/screens/welcome.png)

On the first start, click **Set up DJ HQ**. A few steps follow:

1. **rekordbox.** DJ HQ looks for your rekordbox library and reads it. Reading
   never changes it. Writing stays off until you turn on **Update rekordbox
   together with my files**; DJ HQ backs up the database first and writes only
   while rekordbox is closed.
2. **Your music folders.** DJ HQ proposes folders from your rekordbox library.
   Pick them, or click **Add a folder**. DJ HQ only reads them until you ask it to
   change a file.
3. **SoundCloud.** Say whether you use it. With **Yes, use SoundCloud** you can
   paste a playlist link, or leave it for later: a public playlist's address, a
   private playlist's link from **Share** (it ends in `/s-` and a code, and
   anyone with it can see the playlist, so keep it to yourself) or your Likes
   page (`https://soundcloud.com/you/likes`). With **No, not now** DJ HQ does not
   connect to SoundCloud.
4. **Before we start.** The folder your downloads land in and whether exact
   matches move into the collection on their own, the player you play on, and
   WAV or AIFF. Click **Start using DJ HQ**. All of it can be changed in
   Settings later.

With a playlist, DJ HQ fetches it, scans the folders and matches files to
tracks. That takes a few seconds for a few hundred tracks. If SoundCloud won't hand out some
of the tracks (deleted, blocked in your country, or private and not shared
with the link), the playlist status says how many could not be read.

To point a playlist at another link later, for example after making it
private, use **Settings > Change link…**. The new link is fetched first; your
matches, edits and "new" marks stay, and the old link is kept if the new one
can't be read. If the new link misses tracks the playlist has (another playlist,
or tracks it can't read), DJ HQ says how many and asks before it changes
anything, since those tracks leave the playlist with their matches.

![Before we start: the downloads folder, the target player, subfolders and appearance, asked once](docs/screens/setup.png)

While DJ HQ starts, the window says **Loading library…** until your data is
there. With a playlist you land on the **Missing** list, and the sidebar shows
how much of the playlist is already in your folder. Without one you work with
the whole collection.

The first time, DJ HQ offers a one-minute tour that points out what each list
is for. It runs on a few sample tracks, so you can take it before connecting
anything (there's a button for it on the welcome screen) and your own
playlists and files stay untouched. Click **Not now** to skip it; **⋯ > Show me around**
replays it any time.

![The tour: a short card explains each part of the app on sample data while the rest is dimmed](docs/screens/tour.png)

> [!NOTE]
> Nothing is renamed, moved or rewritten at this point. DJ HQ only reads your
> folder until you ask it to write tags, convert a file or move a download.

## Using DJ HQ

### Missing: tracks you still need

This is the list you'll spend the most time in: every track from the playlist
that isn't in your folder, with the links to get it.

- **Free DL** is a free download: a Hypeddit-style gate, a Drive or Dropbox
  share, or SoundCloud's own download button. A blue button downloads right
  here, without the browser: Drive and Dropbox files, links straight to an
  audio file, and SoundCloud's button when you are signed in on Discover. A
  download gate opens in your browser.
- **Buy** is a shop: Bandcamp, Beatport, Juno, Traxsource and similar shops. When a
  track has both, Buy comes first, because shops sell lossless files and free
  downloads are often MP3s. Hover a button to see where it goes.
- **Link search.** When the uploader gave no shop link, DJ HQ looks for the
  track on SoundCloud and Bandcamp in the background. A link appears in the row
  only when DJ HQ is sure of it. On Bandcamp only the artist's or uploader's own
  page and labels count, never a stranger's. On SoundCloud it takes another upload
  of the same recording with a shop link, or with a free download on the artist's
  own page. Tracks you only have as a lossy file are looked up on Bandcamp. Tracks
  without any link come first, a card in the corner shows the progress, and the
  button appears in the row as soon as a link is found. It sends the artist and
  title to SoundCloud and Bandcamp, without signing in. Settings > Finding links
  switches it off, sets how often tracks that were not found are tried again
  (every day to every month, or never), and has **Search now**. **⋯ > Wrong
  Bandcamp track** or **⋯ > Wrong link** removes a link that is not the right
  one, **⋯ > Search for a link** looks one track up again.
- **Suggestions.** Pages that look close to a missing track, but that DJ HQ is
  not sure of, are listed on **Suggestions** in the sidebar. Each one says why:
  another version, another length, the same name on another page or a similar
  name. Play it or open it, then pick **Use this link** or **Not this track**.
  The message that follows has **Undo**. At most three are shown for a track at
  first, with a button for the rest. On Missing, a track without a link has the
  button **Find link**, or **Suggestions** when some were found. A Bandcamp
  suggestion plays in Bandcamp's own player in the corner, a SoundCloud one as a
  click on a track's artwork does.
- **Beatport.** DJ HQ also asks MusicBrainz, an open music database, whether it knows the track's Beatport page. **⋯ > Search on Beatport** opens Beatport's own search in your browser.

**To work through the list**

1. Use **Show** above the list to narrow it down: tracks with a free download,
   with a shop link, with no link at all or with a name to check. You can pick
   several at once, and **Clear** brings the whole list back. Above the tracks
   without a link, a line says how many were not found, are in the queue, have a
   link that stopped working or were not looked up yet. A track whose file
   already waits in Downloads is not counted there.
2. Click **Free DL** or **Buy**. The link opens in your browser (a blue button
   downloads by itself); the file ends up in your Downloads folder as usual.
3. Switch to **Downloads** in the sidebar once a few files have landed, and
   move them into your collection from there (see below).

**Working through a long list**

![Work through: one missing track at a time, with its link and a watch on the Downloads folder](docs/screens/work-through.png)

**Work through** (top right) takes the list one track at a time: artwork, the
links, and a watch on your Downloads folder. Open the link, grab the file in
your browser, and when it lands DJ HQ offers **Move into collection** and steps
to the next track. When the new file has another name, **Use this file** takes
it for this track. DJ HQ asks before a file you have is replaced. Enter opens
the link, the arrow keys step, N parks a track as not available, Esc closes.

**Other things you can do here**

- **Copy links** puts every track on screen on your clipboard, one per line:
  artist and title, a tab, then the link. Handy for a shopping session.
- Change a track's status by hand in its **⋯** menu, or click the status where
  the row shows one. **Not available now** parks a track in a quiet section at
  the bottom; it comes back on its own the moment a link appears for it. **Back
  to automatic** undoes any manual status.
- The **⋯** at the end of a row opens the track on SoundCloud, copies its
  links, matches a file by hand, or lets you fix the artist and title.
- Click the artwork to hear the track on SoundCloud without leaving the list.
  The row of the playing track is marked, and `N` and `P` play the next and the
  previous track of the list (see [Discover](#discover-soundcloud-inside-the-app)).

<p align="center"><img src="docs/screens/status-menu.png" width="420" alt="The
status menu: Have, Missing, Not available now, or back to automatic"></p>

### Have: tracks already in your folder

![The Have list shows the matched file under each track, with tags for anything it still needs](docs/screens/have.png)

Each track shows the file it was matched to, plus a small tag when something
needs attention:

| Tag | Meaning |
| --- | --- |
| **Needs tags** | Artist and title in the file are missing or differ from the name shown, for example after you swapped or edited it. |
| **Convert · 24-bit** (or 88.2 kHz, …) | The selected player can't play this file as it is. |
| **MP3** | A lossy file. |
| **Lossless available** | You have the MP3, and the shop link sells a lossless version. |
| **Matched by hand** | You picked this file yourself. |
| **Check name** | Artist and title may be the wrong way round, or split in the wrong place. Shown on every list, also for tracks you don't have yet. |
| **Check file** | The file was matched automatically but not with certainty. Hover over it to see why: another file or track fits almost as well, the length is more than 10 s off (60 s when the name is exactly the track's; never for a file the track's own Free DL brought), or the name is only partly alike. A file is compared with the SoundCloud title, the uploader + title and the artist – title the row shows (your Check names edits included). |

**Check file** opens the uncertain matches one at a time, with the reason and a
preview: **This is it** confirms the file, **Not this file** keeps it from the
track for good, **Pick another…** opens the file list. The same steps are on
Have, under **Show > Check file**, and in **More actions** on Prepare for
player. Two copies of one recording (a WAV and its AIFF, the same file in two
folders, or two files both named exactly like the track and no more than 1 s
apart) don't count as a doubt: the track gets the better one, lossless before
MP3 and WAV or AIFF before FLAC; between equals it keeps the file it has (and
takes the AIFF of a renamed pair when AIFF instead of WAV is on).

A row's **Undo** button names the kind of change it takes back (Undo rename,
Undo match), and its tooltip says the change in full.

**Show** above the list picks which tracks you see: **Lossless available**,
**Needs tags**, **Needs convert**, **Check name** and **Check file**, several at
once if you like. While any file still needs tags, a notice above the playlist
lists how many and offers **Write tags** right there, so you don't have to go to
Prepare for player for that. A file that needs tags but is in no playlist is on
the Collection page, under **Show > Tags and names**.

The small play button in front of a file name plays a preview in the app; a
player bar appears at the bottom with a seek line you can click or drag, and
mute. It is the same bar that shows a track playing on SoundCloud, so there is
only ever one player. The same button sits in
the match dialog, so you can check a shaky match by ear.

![Previewing a file: the player bar at the bottom of the window](docs/screens/preview.png)

**To fix a wrong match**

1. Click the file name under the track, or choose **⋯ > Match to a local
   file…**.
2. Pick the right file. Likely candidates are listed first; files already
   matched to another track are marked, and picking one frees that track to
   match again.
3. Choose **No file** if the track isn't in your folder at all, or
   **Auto-match** to let DJ HQ decide again.

<p align="center"><img src="docs/screens/match-dialog.png" width="480" alt="Match to a local file: the files in your folder, likely ones first"></p>

### Discover: SoundCloud inside the app

**Discover** is soundcloud.com inside DJ HQ. Sign in there once, the way you
would in a browser (the session is SoundCloud's own and stays on this
computer), listen to whatever it suggests, and add what you like to the
playlist from the bar above the page, without a popup for every track.

The bar shows the track SoundCloud's player is playing, with its cover, its
length and whether it's in the playlist already:

- **Add to playlist** puts it into the playlist on SoundCloud, so it lands in
  Missing right away. When the playlist follows your Likes, Add likes the
  track instead.
- The **heart** likes or unlikes it. With **Also like tracks you add to the
  playlist** turned on in Settings, adding likes it as well, so your Likes keep
  a record of everything you picked.
- **Related tracks** opens what SoundCloud suggests after it. **Back**,
  **Home** and **Playlist** step around the site.

The bar's player listens to the keyboard as well, whether you last clicked the
bar or the SoundCloud page (as long as you aren't typing in a field):

| Key | Does |
| --- | --- |
| `Space` | play / pause |
| `←` `→` | 10 seconds back / forward |
| `N` `P` | next / previous track: in SoundCloud's queue on Discover, in the list on screen for a track started from a list |
| `A` | add the playing track to the playlist (to your Likes when the playlist follows them) |
| `Shift+A` | remove the playing track from the playlist (from your Likes when the playlist follows them) |
| `L` | like / unlike it |

For seven seconds after you remove a track, with the key or from the bar's
**⋯** menu, **Undo** puts it back, and so does `Cmd+Z` (`Ctrl+Z` on
Windows). In a playlist it returns to the same place.

Discover's player also serves the rest of the app. Click a track's cover on
any list and it starts playing on SoundCloud while you stay on the list; a bar
at the bottom of the window shows the track with play/pause, previous and
next, the heart and **Add to playlist**, and its **Discover** button opens the
page the track is on. The same keys work there, and next and previous follow
the list you are looking at: the row of the playing track is marked, `N` plays
the row below it and `P` the row above, in the order the list shows right now.
When that track is not on the page, they go through SoundCloud's own queue.
Leaving Discover while
something plays keeps it playing, and the bar takes over; its **×** pauses and
hides it. The **⋯** menu of a row offers **Play**, **Open on Discover** and
**Related tracks on Discover** as well. A small arrow that appears next to the
title on hover opens the track in your browser instead. To open everything in
the browser, switch **Opening tracks** in Settings; the arrow then becomes a
play button for SoundCloud inside the app.

While you're signed in, **Add to playlist** on the Collection page is one click
too, instead of a trip to the site. **Sign out…** in Settings forgets the
session.

Now and then SoundCloud's bot protection asks you to prove you're human and
shows a check (a captcha) on the page. Until it is solved, nothing that goes
through Discover works: tracks don't start from your lists, and Add and the
heart fail. DJ HQ notices it and puts a note on top of every other page with
an **Open Discover** button; solve the check there and the note goes away by
itself. Meanwhile those actions say so at once instead of waiting.

Discover needs the desktop app. In a browser tab (headless mode) the page says
so, and you use soundcloud.com next to DJ HQ instead.

### Your Likes

Every track the signed-in SoundCloud account has liked, checked against the
files in your collection. **Show** picks what you see. **Still to get** lists
the liked tracks that are in none of your folders, with the same Free DL and Buy
links as Missing. **In your collection** are the ones you already have, through
the playlist, a found file, or a file with the same name and length anywhere in
your collection. **Not in the playlist** are those missing from the active
playlist, each with an **Add** button; the message that follows has **Undo**.
The list is cached for a few minutes; **Refresh** reads it from SoundCloud
again. A playlist that follows your Likes is this list by definition, so Add is
hidden while it is the active one.

### New: what changed since you last looked

![The New list: tracks added to the playlist and files that arrived in your folder](docs/screens/new.png)

Tracks added to the playlist (**New**) and files that arrived in your folder
(**New file**) collect here until you press **Mark all as seen**. **Undo** in
the message that follows takes that back. Treat it as the to-do list for
tagging, converting and importing into rekordbox. When a refresh finds changes,
a short notice tells you how many tracks were added or removed.

### Downloads: moving new files into your collection

![The Downloads list: files that match a playlist track, each with a Move to the
collection button](docs/screens/downloads.png)

DJ HQ watches your Downloads folder. Audio files there are compared
with the playlist the same way your collection is, and the ones that match a track
show up here.

1. Check the row: it shows which track the file belongs to, whether the length
   matches, and whether it's an MP3. When it is not that track, choose **⋯ > Not
   this track**.
2. Click **Move to the collection**. The file is moved as it is, no renaming,
   and linked to the track. It disappears from Missing and appears in Have.
3. For a lossless download of a track you only had as an MP3, the button reads
   **Swap for lossless**, and the row names the file it replaces. The old MP3
   goes to the backup folder, not the bin. When your collection has another file
   for the track, **Use this file instead…** in the row's **⋯** menu asks before
   it replaces that file. Nothing takes the place of a file you have without
   your yes.
4. **Move exact** moves all the sure matches at once. It first shows which files
   would be replaced and which are only close matches, with what differs. The
   close ones stay in Downloads unless you choose **Move all**. The report has
   **Undo** and **Restore originals**.

Audio that matches no track in the playlist is listed below, under **Not in the
playlist**. **Move** puts such a file into your collection as it is; it shows up
on the Collection page. To move several, tick them and use the bar at the
bottom; **Other folder…** there puts them somewhere else than usual. **Find on
SoundCloud** searches for the track first: pick the right candidate and the file
moves in matched to it, and, with the box ticked (signed in on Discover), the
track goes into the playlist on SoundCloud in the same step, so it lands in Have
right away. If the candidate is already in the playlist, the file is matched to
that track, and DJ HQ asks first when you already have a file for it.

A file you don't want to see on this page can be hidden: open its **⋯** menu and
choose **Don't show**. Hidden files are listed under **Hidden**, a folded group
below; **Show again** brings one back. The file stays in your Downloads folder,
and if a file hidden under **Not in the playlist** later matches a playlist
track it shows up with that match as usual.

Bandcamp purchases arrive as zips; DJ HQ looks inside them, lists the tracks
that belong to the playlist (tagged "from Album.zip") and unpacks only those,
leaving the zip where it is. Unfinished downloads are ignored; let them finish,
then click **Rescan**. Files that are already in your collection by name are
counted but not listed.

With **Move exact matches into the collection automatically** turned on in
Settings, a download that is surely one of your tracks moves in on its own
within a minute, and the app tells you. Sure means the same artist, title and
version, a length within 2 seconds and no other track it could be, or a file
from the track's own Free DL. Close matches always wait for your click, and so
does every file that would replace one you have.

### Not in playlist: files SoundCloud doesn't know about

![The Not in playlist list, with Find on SoundCloud for each file](docs/screens/not-in-playlist.png)

Tracks in your folder that match nothing in your playlists. They are on the
**Collection** page, under **Show > In no playlist**. The aim is to add them to
the playlist, so that the playlist keeps listing all your tracks.

1. Click **Find all** to search SoundCloud for every file the list shows. DJ HQ
   asks first when there are more than 300. **Stop** ends the search and keeps
   what it found. Sure matches are accepted automatically; the rest are left for
   you. Each row says what is left to decide: **Choose** (some tracks fit),
   **Confirm** (the file looks like a track of the playlist) or **Search again**
   (nothing fit, with **Not on SoundCloud?** under it). **Show > SoundCloud
   results** lists them, and Find opens with what Find all saw.
2. For the rest, click the button in the row, or choose **⋯ > Find on
   SoundCloud…**. Candidates are listed with their length and how well they
   match; a candidate already in the playlist is marked, and picking it links
   the file to that track. If nothing fits, edit the search text: shorter works
   better, so drop the remix part.
3. Pick a candidate. The row now shows the found track. When you are signed in
   on Discover, **Add to playlist** adds it with one click; otherwise **Open on
   SoundCloud** opens it, so you can add it to the playlist yourself.
4. On the next refresh the file is matched to its track automatically and
   leaves this list.

<p align="center"><img src="docs/screens/find-dialog.png" width="480" alt="Find on SoundCloud: candidates with their length and match"></p>

A file that isn't on SoundCloud at all can be marked with **⋯ > Not on
SoundCloud** (or the same button in the Find dialog): Find all skips it from then
on and its row shows the mark instead of Find. **⋯ > Look for it on SoundCloud
again** takes the mark off.

The Collection page shows the date each file was added, its key, length and
playlists, newest first. Click a column's name to sort by it. Tick files and the
bar at the bottom offers **Write tags**, **Rename**, **Convert** and **Delete…**
for just those. The report that follows has **Undo**.

**Show > Duplicates** on the Collection page lists the copies of one recording,
found by their audio, whatever their names, tags or formats: files of one length
whose sound matches (three short bits of each, compared band by band). The first
look at a collection fingerprints its files in the background, which takes a
while. Each copy names the others; the one a playlist uses (else the best file)
is the one that stays. **Delete unmatched copies** deletes the others that no
playlist uses, after showing the list. Each one is first compared, as a whole
recording, with a copy that stays; if they differ, it is not deleted. **⋯ >
Delete file…** deletes any file in no playlist. Deleted files go to DJ HQ's
backups, so **Undo** or **Restore originals** puts them back; emptying the
backups removes them for good.

### Track analysis

The **Track analysis** page lists the collection with the key in each file's tag next to
the key and BPM rekordbox found (read from rekordbox's database, nothing is
written there), so you can go through the tracks rekordbox analysed and check
them by ear, or find the key of a file that has none. No music theory needed:
the page explains each step in plain words.

The tabs **Key** and **Grid & cues** sit beside the page title; the list of
tracks (title, artist, key and BPM) stays beside the deck on both. In a narrow
window the list sits right under the deck's transport, so you can pick a track
without scrolling past the piano; once a track is chosen, **Collapse list**
folds it and **Show track list** brings it back. In the list the arrow keys,
Page Up, Page Down, Home and End move, Enter or Space plays the track. Its
rekordbox filters show only when rekordbox's analysis can be read on this
computer.

On such a computer the **Tracks** button above the list also has a **rekordbox
playlists** group: choose one of your rekordbox playlists and the same list
shows its tracks, in the playlist's order. A track that is not a file of your
collection stays in its place, dimmed, with the reason, and the deck's ◀ ▶ skip
it. The playlist you chose is remembered. Nothing is written to rekordbox.

Choose a track: it plays in the **deck** at the top (the player bar at the
bottom steps aside on this page). The deck
shows the track, its key and BPM, its place in the list (◀ 5 / 10 ▶), a big
waveform (click or drag it, the wheel zooms; **View** on the waveform chooses 3
bands, RGB or blue and the cue colours) and where the play head is on the grid
(BAR 24.4). The **?** in the deck lists every shortcut.

On the **Key** tab three cards show the key in the tag, rekordbox's and the one
you found on the piano, with the button that writes it. Below, the piano goes
to the track's key, and the steps sit in tabs, one at a time:

1. **Home note**: **Hold note** keeps one piano note sounding under the
   track; step through the notes until one blends in and sounds calm.
2. **Happy or sad?**: hear both keys on that note with the track (major or minor).
3. **The notes of the key**: the 7 notes that fit, and its chords.

**Not sure? Mark notes**: on this tab every note you play is marked, and the
page lists the keys that hold them all. Each piano key shows one note name, the
others in its tooltip; the computer keyboard's letters show while you play from
it. The **?** on the piano explains note names (C♯ = D♭, why the Polish H is
the English B). **Write** puts the key into the file's tag (WAV, AIFF, MP3; the
audio stays bit-for-bit the same) and Undo puts the old one back. Settings › Keys (Track analysis)
chooses the format written (Camelot, musical, Open Key), the note names (Polish,
English, mixed: English letters with Polish sharps and flats, or both) and the
waveform.

If a file's artist or title is wrong (DJ HQ reads them from the file name),
click **⋯ > Edit artist / title** first; the search and the tags use your
values.

#### Grid & cues

The **Grid & cues** tab of the same deck sets cues and checks the beat grid,
the way rekordbox does, and writes them straight into rekordbox. Its box has three
parts, **Cues & loops**, **Grid** and **Phrases**; the loop, jump and quantize controls sit in
the deck under the waveform, and what is on lights up:

- **Hot cues A–H** are eight pads; an empty one sets a cue where the track plays
  (Alt+1…8 unless you changed them), a set one jumps there. **Memory cues** (up to 10) are ten slots,
  the empty ones dashed (a click on one, or **+ Memory cue**, Alt+M, adds one). Any cue can be a loop, have a description (shown in rekordbox and on
  the players) and a colour (right-click); one memory loop can be **AUTO**, so
  it turns on by itself when the track loads.
- **Suggest cues** proposes cues for the track by a cue template. The built-in one gives up to three on fixed pads: a 4-bar loop at the end of the intro (hot cue A), the first place after it where everything plays (hot cue B) and an 8-bar loop near the end (hot cue C, also a memory cue with **AUTO**). Under **Settings > Cues** you can make your own templates: each rule puts a cue or a loop at the intro loop, where everything plays, the end loop or a rekordbox phrase (the 1st Chorus, the last Outro), with an offset in bars, a pad, a memory cue, **AUTO**, a colour and a comment; a playlist can have its own template. A pad that already holds a cue is never used or overwritten, and a line says when the track has no place for a cue. Where the second cue has an earlier candidate, **After A** and **Before A** switch between them. Listen to each, move it by the beat jump's length, then add the ones you want.
- **Loop**, **jump** (beat jump 1 beat to 32 bars, Shift+← / Shift+→, the length with
  Shift+↑ / Shift+↓) and **quantize** are labelled groups and snap to the grid.
  Tick **Loop = jump** and the loop and the beat jump share one length (a quarter
  beat to 32 bars): changing either changes both, a playing loop at once.
- **Grid**: the card shows the tempo and where the grid comes from, with the
  metronome; **Correct the grid** opens the tools. rekordbox's own beat grid (read from its analysis files) with bar
  numbers on every "1". Zoom in down to a tenth of a second, and the **beat
  check** strip lays a dozen beats from all over the track side by side: if the
  kick sits on the line in all of them, the grid holds. For a file rekordbox
  hasn't analysed DJ HQ guesses one; **Detect**, **Tap**, the metronome, ÷2 / ×2,
  "here is the 1" and **Narrow / Widen** fix it by hand. DJ HQ also says how far
  its own grid is from rekordbox's; the ear decides which to keep.
- A bar at the bottom says in one sentence how this file's cues stand (the
  number in DJ HQ and in rekordbox, waiting, saving, saved, or why it failed),
  with one lit button. **Save cues to rekordbox** puts the cues into rekordbox's
  database (rekordbox closed; master.db is backed up once a session first).
  While rekordbox is open the save waits, and DJ HQ writes it by itself once
  rekordbox is closed, also when you have moved on to another track. Only what
  changed is touched, and Undo puts every row back as it was. When the track has
  no cues in DJ HQ but rekordbox has some, the button is **Remove cues from
  rekordbox** and asks first. A file that isn't in rekordbox yet gets **Add to
  rekordbox**. **Use cues from rekordbox** takes rekordbox's cues back into DJ
  HQ, and **Export XML** writes them as a rekordbox XML instead. Your edits are
  kept for each file on its own, also after you close DJ HQ. A line above the
  list says how many files have unsaved cues, and **Save all** saves them
  together. When the cues in rekordbox changed in the meantime, nothing is
  overwritten and you decide: **Save my cues** or **Use cues from rekordbox**.
  With **Settings › Cues › Save cues into rekordbox by themselves** a change
  goes in a moment later without the button, only for the file you edited and
  only while that setting is on (it waits while rekordbox is open and says so;
  each save keeps its Undo).
- When rekordbox has the same recording under another path (a backup copy, say),
  a card lists those paths with their cues and **Take these cues** copies them.
- **Phrases**: rekordbox's phrase analysis (Intro, Up, Down, Chorus, Outro, Verse,
  Bridge, with the track's mood) as a band under the overview and a tint with names
  on the close-up, and a list with each phrase's bars. A phrase can start a bar
  earlier or later (Shift: a beat), at the play head, change its kind, be split in
  two or merged with its neighbour; on the waveform drag a phrase's start (it snaps
  to bars, Shift to beats) and right-click a phrase for the same menu. **Save to
  rekordbox** writes them into rekordbox's analysis file of the track (rekordbox
  closed; the old file goes to `rekordbox-backups/anlz/` first, Undo brings it
  back). Phrases you have not saved are kept with the file, and a save waits for
  rekordbox to close, as with cues. rekordbox has no phrase editor and its XML
  carries no phrases; analysing the track again in rekordbox replaces them.

The deck's head shows the file's whole path. On the Key tab, **Cues** in **View**
hides the cues on its waveform.

The deck goes through the same list: previous / next (Alt+← / Alt+→, the media
keys) and the queue as a menu (Alt+↑). **Show** above the list picks what it
lists: files with no key, with another key than rekordbox's, analysed by
rekordbox, not in rekordbox, without cues or not saved in rekordbox, several at
once if you like. **Sort** changes the order.

**Sync with rekordbox** (Settings › rekordbox collection): off, or every 1, 5, 15
or 30 minutes. With it on, DJ HQ reads keys, BPM, analysis and cues from its own
copy of rekordbox's database, taken again on that schedule when the database
changed (and at once after DJ HQ writes to rekordbox). A copy made while
rekordbox was writing is thrown away and the next round tries again, so the
data DJ HQ shows is always whole; an open Track analysis page reloads by itself
after a new copy. **Sync now** takes one at once.

### Prepare for player: tags, conversion and rekordbox

![The Prepare for player page: target player, tags, compatibility, rekordbox export and the files that still need something](docs/screens/prepare.png)

1. **Pick your player** at the top, with **Change**. Everything below adapts to
   what it can play, as Pioneer's manuals list it (the XDJ-700 is held to
   16-bit: in practice it refuses 24-bit files):

   | Player | WAV, AIFF | FLAC | ALAC | Highest rate |
   | --- | --- | --- | --- | --- |
   | XDJ-700 / XDJ-1000 / CDJ-2000NXS | 16-bit | no | no | 48 kHz |
   | XDJ-XZ / XDJ-RX3 | up to 24-bit | yes | no | 48 kHz |
   | XDJ-1000MK2 | up to 24-bit | yes | yes | 48 kHz |
   | CDJ-2000NXS2 | up to 24-bit | yes | yes | 96 kHz |
   | CDJ-3000 / OPUS-QUAD | up to 24-bit | yes | yes | 96 kHz |
   | CDJ-3000X | up to 32-bit | yes | yes | 96 kHz |

   MP3 and AAC play on all of them at 32, 44.1 or 48 kHz. Pioneer players
   up to the CDJ-3000 often refuse a WAV whose header is WAVE_FORMAT_EXTENSIBLE
   (common in 24-bit downloads, Bandcamp's among them), although the audio
   itself is fine: such a file gets a **WAV header** tag. DJ HQ writes the plain header into every
   WAV it writes.
2. **Write tags** writes the artist and title into every file where they are
   missing or differ from the names DJ HQ shows, the way rekordbox reads them
   (it is strict about WAV files). The genre becomes the playlist name.
   Everything else in the file's tags stays: the key and energy, comments and
   cover art. The key shows next to the file name and goes into the rekordbox export. A WAV counts as tagged only
   when the names are in its RIFF INFO chunk, the part rekordbox reads; an ID3
   tag alone isn't enough.

   When a file already has the same name in a different spelling (capitals,
   punctuation), the file's spelling stays. When it has a different artist or
   title in its tags, **Write tags** first lists those files, each with what is
   in the tags now and what would be written, and you choose for the whole list:
   - **Keep names from files**: the artist and title in the tags stay, and DJ HQ
     shows them from now on too. A missing artist or title is filled in, and the
     genre becomes the playlist name.
   - **Use names from DJ HQ**: the artist, title and genre from DJ HQ replace
     the ones in the tags.
   - **Cancel**: nothing is written.

   Only the tags change, the files on disk are never renamed or moved. To
   decide one by one, use **Check names** first. Names you typed yourself are
   written exactly as typed, without asking, and so is a name you kept in
   **Check names** while it showed the file's other name.

   **Write tags in every file**, in **More actions**, writes the names again
   into every file of the playlist, also the ones that already count as
   tagged: a repair for when another app damaged or removed tags without DJ HQ
   noticing. The same rules apply, the audio is not touched, and the button
   counts the files as it goes. Names a file already has stay in it as they
   are. A tagged file whose rewrite would lose something else (FLAC, M4A, OGG,
   some ID3v2.4 frames and INFO fields) is left as it is. Afterwards select the
   tracks in rekordbox, right-click them and choose *Reload Tag*.

   **Add cover art**, under it, puts the artwork of each track on SoundCloud
   into its file as the front cover, where the file has no picture yet. It is
   fetched at 500 x 500 pixels, smaller only when SoundCloud has no such size
   (a plain download of the public picture, no sign-in). A picture already in
   a file is never replaced; the new one is added to the file's ID3 tag and
   every other tag, chunk and the audio stay byte for byte. Only tagged WAV,
   MP3 and AIFF files with an ID3v2.3 or v2.4 tag get one; the confirmation
   lists the others and why. When the downloads keep failing (no network),
   the run stops and the rest is left for another try.
   rekordbox may not show pictures in WAV files, and then the players don't
   either; it does in MP3 and AIFF. Afterwards use *Reload Tag* in rekordbox,
   which also replaces names you changed there with the names in the files.

   Artist and title come from the SoundCloud title: artist before the dash,
   title after it. "Premiere:", a catalogue number or vinyl side in front, and
   "Free DL" in any spelling are left out, and an en dash counts as a dash.
   When the uploader's name (or SoundCloud's artist field) is on the right of
   the dash, the two are swapped. A remix keeps the original artist; the
   remixer stays in the title. When nothing confirms the order, the track gets
   a **Check name** tag, and **Check names** in **More actions** walks through
   those names one at a time: **Keep** (Enter), **Swap** (S), **Edit** (E),
   skip or go back with the arrow keys. A file that already carries a
   different name is listed there too: the dialog shows it under **In the file
   now**, and **Use the file's** (F) takes it. Switch to **All names** to go
   through the whole playlist. Your choices are kept and win over what DJ HQ reads;
   **Write tags** then puts them into the files. **⋯ > Swap artist and title**
   on a row does the same for one track.
3. **Convert files** turns files your player can't play into ones it can, in place:
   same file name, same length, so rekordbox keeps your hot cues and beat
   grids. A WAV with only the header problem gets the plain header, and its
   audio is copied byte for byte. A FLAC or ALAC file at a depth or rate the
   player can't take stays in its format. A format the player can't read at
   all (FLAC, ALAC or OGG on some players, an MP3 at an odd rate) becomes an
   AIFF or WAV file (as your conversion rules say) with the same names, key
   and cover. Before anything is converted, a window says how many files keep
   their name, how many become another format with a new name, and how much
   space the originals take. **Stop** finishes the file it is on and leaves the
   rest as they are. With **Update rekordbox together with my files** on
   (Settings > rekordbox collection), your rekordbox collection follows the new
   files; without it, update your rekordbox export afterwards with **Update a
   rekordbox export…** in Settings > File conversion rules. Converting for a
   player always keeps the originals. **Restore originals** (in **More
   actions**, and in Settings > Backups) lists them by playlist and by
   conversion, and undoes one file or a whole conversion. The converted file it
   replaces goes to the backups. **Restore originals** also brings back files
   you deleted from the collection or replaced with a download. The report stays
   on the page until you close it: what was converted, left alone by the rules
   or failed, and which files got a new extension. Its **Undo conversion…**
   opens that conversion in the list.
4. **Export XML** writes a rekordbox playlist with every matched file and
   shows you how to import it. In rekordbox: *Preferences > Advanced >
   Database > rekordbox xml*, browse to the file once; a *rekordbox xml* item
   then appears in the tree, and right-clicking the playlist there offers
   **Import Playlist**. Tracks already in your rekordbox collection keep their cues and
   grids. Export again whenever the playlist changes; the file path stays the
   same. When DJ HQ writes to rekordbox itself (see below), this step is **Save
   new files to rekordbox** instead, and **Export XML** is in **More actions**.

<p align="center"><img src="docs/screens/export-dialog.png" width="480" alt="The export dialog with the file path and the three rekordbox import steps"></p>

**Fix cues…**, in **More actions**, is for cue points that Mixed In Key wrote
into a rekordbox XML one beat late, on the 2 of rekordbox's bar. It compares
them with the beatgrids of the tracks rekordbox has analysed, shows how many
would move, and moves each of those one beat earlier, to the 1. Cue points on
any other beat stay where they are, and the file as it was is kept next to it.
Afterwards import the tracks from the *rekordbox xml* node again (*Import To
Collection*, answer **Yes**).

The page shows these actions as steps, in the order to do them, each with the
number of files left, and highlights the next one. **Rename files** is a step
too, and **More actions** holds the rest. The **Files needing attention** list
under the steps shows the files that still need something, each with its
artwork, a play button and what it needs. In a playlist, **Show** and the search
box above the list also narrow down which files a step takes. In the whole
collection, tick the files or pick a folder, and use the bar at the bottom.

#### Changes saved into rekordbox

With **Update rekordbox together with my files** on (Settings > rekordbox
collection), a file that DJ HQ moves, renames, converts or restores is updated
in rekordbox too, and the track keeps its playlists, cue points and grid. With
rekordbox closed this happens by itself. If rekordbox was open, the changes wait
and a note on every page says so. **Review and save…** lists them; nothing is
written until you choose **Save in rekordbox**, and **Don’t save…** drops them.

New tracks are different, because rekordbox’s auto analysis may set its own
key, beat grid and cue points for them. DJ HQ asks before it adds them, until
you choose to remember the answer. Settings > rekordbox collection holds that
choice.

With the switch off, DJ HQ only reads rekordbox. It writes nothing there, no
cues, phrases or playlists either, and it can't undo what it wrote before until
you turn the switch on again. With it on, **Undo** puts a change in rekordbox
back, unless the same cues, phrases or playlists were changed in rekordbox
since; then nothing is overwritten.

### Appearance, search and the sidebar

![DJ HQ in dark mode](docs/screens/missing-dark.png)

![The Guide: a panel on the right explains the Missing page in detail](docs/screens/guide.png)

- The sun-and-moon button at the bottom of the sidebar switches between light,
  dark and "follow the system".
- The search box filters the current list by artist, title or file name. Press
  `/` to jump to it.
- **Show** above a list picks what it lists, with several filters at once, and
  **Clear** takes them off. **Sort** or a click on a column's name changes the
  order. The arrow keys, Page Up, Page Down, Home and End move through a list.
- The window can't be made smaller than 1440 x 800, unless your screen is
  smaller.
- The **?** button in the top right opens the Guide for the page you're on: what
  every row, tag, button and filter means and what to do with it, in more detail
  than the tour. Press `?` for the same thing.
- The card at the top of the sidebar shows the active playlist and how many of
  its tracks are in your collection; the counts next to each list are live.
  **All tracks** is the whole playlist, **Missing** and **Have** split it.
- The status line at the bottom of the sidebar says what DJ HQ knows about the
  playlist: when it was last checked on SoundCloud, that it is being fetched,
  that a refresh failed and saved data is shown, or how many tracks could not
  be read. In a narrow window the sidebar keeps a small button for it, and a
  line under the page title shows only what needs you (a failed refresh,
  unread tracks, an update). Those buttons open **Playlist status**, with the
  reason, **Try again** and the collection folders.
- The **⋯** button at the bottom of the sidebar opens the playlist on
  SoundCloud, rescans the music folder, exports the rekordbox XML, replays the
  tour, checks for updates, and adds or removes playlists. The gear next to it
  opens Settings.

### Settings

![Settings: the collection folders, the folder for new tracks, and the watched downloads folder with auto-move](docs/screens/settings.png)

The gear at the bottom of the sidebar. The cards are in six groups; the index on
the left lists each group's cards and lights the one you are reading.
**Collection**: the collection folders and the folder for new tracks, the
watched downloads folder and the switch for moving exact matches automatically.
**Playlists**, when a playlist is chosen: its link, its own folder for new
tracks, **Remove this playlist…** and how often the playlist is checked.
**Files**: the conversion rules, with AIFF instead of WAV (see
[below](#aiff-instead-of-wav-and-moving-a-folder)), and backups (how much space
the originals of converted files and the replaced and deleted files take, with a
**Clean up backups…** button once you're sure you won't need them). **Track
analysis**: key and waveform, and cues. **Integrations**, among others: **Use
SoundCloud** (see [Integrations](#integrations)), the rekordbox collection, the
account signed in on Discover (sign out, and the switch that likes every track
you add) and where tracks open (Discover or your browser). **Application**:
appearance, language, keyboard shortcuts, [sync between
computers](#sync-between-computers), moving or backing up your setup (**Export
configuration…** and **Import configuration…**) and updates.

Each setting is saved when you change it, and a line next to it says
**Saved** (with the value, when you have typed something newer meanwhile) or
that it could not be saved, so you can try again.

**Keyboard shortcuts.** **Change shortcuts…** opens every key you can change:
the player and its queue, search and the Guide, the pages in the sidebar,
Discover, rekordbox playlists, Set builder, and the piano and the cues on Track
analysis. Click a key, then press the new one, on its own or with any of Shift,
Alt / Option, Ctrl and Cmd (e.g. Cmd+→ for a beat jump); only the keys the app
and the system can't do without (Cmd+Q, Cmd+W, Cmd+C, Cmd+V, Cmd+X, Cmd+A,
Cmd+Z, Cmd+Tab, Cmd+Space; Ctrl on Windows) are refused. A menu key you take
(Cmd+M minimise, Cmd+H hide, Cmd+R reload, zoom, full screen) then does your
shortcut instead. Esc cancels. At the top is a piano with a letter on each key:
click a key of the piano and press the letter that should play it. A key that
another action already has swaps with it once you confirm (a small window says
which action has it now and which key it gets instead), and a key that would
clash in a way that can't be swapped (a note can't be played with Alt) is
refused with a word on why. Each hot cue A–H has its own key (Alt+1…8 to start
with), and so has the memory cue (Alt+M). Their delete is a modifier you choose
from Ctrl, Option / Alt, Shift and Cmd, alone or together: held with the cue's
key it deletes that cue (with hot cues on 1, W, 2, 3, E and Shift as the delete
modifier, Shift+1 deletes hot cue A, Shift+W hot cue B). The memory cue deleted
is the one at the play head or the nearest before it. On the Key tab the piano's
letters come first; on Grid & cues the cue keys do. Each key has its own undo
button, and **Restore all defaults** asks first, then brings back the keys DJ HQ
came with. Every hint in the app shows the keys as you set them, and the **?**
on Track analysis lists them in groups. Your keys are the same on every
computer: a key with Cmd on a Mac is that key with Ctrl on Windows (Ctrl on a
Mac stays Ctrl, and the Windows key stays itself). A key that another system
keeps for itself (Alt+F4 on Windows, Shift+Cmd+3 on a Mac) still works here and
gets a warning mark in the editor that says where it may not.

**Language.** DJ HQ comes in English and Polish. On **Automatic** it follows
your computer's language: Polish on a Polish system, English on any other.
**English** or **Polski** fixes it. The switch takes effect at once, without a
restart, and covers the Guide, the tour and the file dialogs too. Track,
artist and file names, and messages from SoundCloud itself, stay as they are.

**Access key.** If you have an access key, paste it into the **Access key**
card at the bottom of Settings and press **Unlock**. The card then offers **Check now** and **Remove from this
computer**; removing the key frees it, so it can be used on another computer.
Without a key nothing changes and nothing is sent anywhere.

### More than one folder

Your tracks may be spread over several folders, or sorted into subfolders.
Both work:

- **Add folder** on the Collection folders card of Settings adds a folder to
  the collection. Every playlist is matched against the files in all
  collection folders. The **×** next to a folder stops watching it; its files
  stay where they are. **New tracks go to** is the folder downloads are moved
  into.
- **Include subfolders**, next to each folder, also scans the folders inside
  it. It is on unless you turn it off.

With more than one collection folder, every file is listed with its folder's
name in front, for example `Deep/Artist - Title.wav` or
`Vinyl rips/Artist - Title.wav`, so you can see where each one lives. Tags,
conversion, backups and restore work the same in every folder.

Files in subfolders are listed with their subfolder too, for example
`2024/Artist - Title.wav`. On the Collection page, **In** lists every folder and
subfolder that holds files: pick one together with **Show > In no playlist** to
see the files there that match nothing in your playlists.

### AIFF instead of WAV, and moving a folder

Settings > **File conversion rules** sets one rule per format: WAV → AIFF, AIFF → WAV, FLAC and ALAC
always to AIFF or WAV or only when the player can't read them (Prepare › Convert), and MP3 / AAC / OGG
only when the player can't read them. An "always" rule works when a file is moved into the collection
and with **Apply now…**. **Originals after conversion by these rules** keeps the originals in the
backups (Undo and Restore originals work), moves them to the trash, or deletes
them. You choose this on each computer separately. Converting for a player
always keeps them. Choosing **Delete** asks first (**Enable permanent
deletion**): nothing is deleted then, but from the next conversion by the rules
on each original is deleted for good once its new file is checked, with no Undo.
Now and then DJ HQ offers to clean up backups that have grown past 1 GB.

rekordbox shows cover art for AIFF files and not for WAV files, so DJ HQ can
turn WAV files into AIFF files with the same audio at the same sample rate and
bit depth: switch on **Convert new WAV files to AIFF** in Settings > AIFF
instead of WAV for new downloads, or use **Convert WAV files to AIFF…** there
for the files you have. Each copy is compared with its WAV before the WAV goes
to the backups. **Restore originals** on the Prepare page undoes it: the WAV
comes back and the AIFF goes to the backups. With **Update rekordbox together
with my files** on, the rekordbox collection follows. Without it, rekordbox sees
new files without cue points: export your collection in rekordbox with File >
Export Collection in xml format, choose that file with **Update a rekordbox
export…**, and import from the new file DJ HQ writes next to it the playlists it
names (tracks that are in no playlist come in through All Tracks). If you moved
or renamed a collection folder, add it at its new place with **Add folder** in
Settings > Collection folders, then remove the old row with its **×**. No files
are moved, and a track matched to a file in the old folder keeps its match when
the collection has a file of the same name, also with another extension. That
way, when the AIFF copies are in another collection folder, you can remove the
folder with the WAV files.

### More than one playlist

Click **+ Add playlist** in the sidebar to link another SoundCloud playlist to
the collection, and switch between playlists from the name at the top. A match
and an edited name belong to the track and are shared by every playlist that
has it; only the "new" marks are per playlist.

### Moving to another computer, or a backup

An export is your setup as it is at one moment. To keep two computers the same
all the time, use [Sync between computers](#sync-between-computers) instead.

**Settings > Back up your setup > Export configuration…** saves one
file, `DJ HQ config <date>.djhq.json`, with everything DJ HQ knows about your
playlists and your collection: each playlist's SoundCloud link and track list, its matches (by hand
and automatic), the names you edited, Have / Missing / not available marks,
what's new, and your settings (refresh interval, auto-move, appearance, the
target player). Save it on a USB stick or in a cloud folder (to DJ HQ a cloud
folder is a folder on disk like any other), and import it on the other computer, on the
Windows PC, or on this one again as a backup.

Not in the file: the music itself, the backed-up originals (so *Restore
originals* has nothing to restore on the new computer), the SoundCloud
sign-in, the language setting, and this computer's paths: the Downloads folder
is looked up again there.
Files are recorded by their name inside their collection folder, never by a full
path, so a Mac file imports on Windows and the other way round.

A private playlist's share link works like a password. When a playlist uses
one, the export says so and offers **Leave the links out**; the playlist then
arrives without its link, says so on every page, and isn't checked for
changes until you paste the link again with **Change link…**. Everything else
works from the track list in the file.

**Import configuration…** (also on the welcome screen of a fresh install)
goes in steps, and nothing changes before the last one:

1. Choose the file. DJ HQ reads and checks it; a file from a newer DJ HQ, a
   damaged or cut-off file, or one with file names pointing outside the
   collection folder is refused.
2. What's in it: per playlist the tracks, matches (by hand and found by DJ HQ),
   edited names and marks, and what the import replaces on this computer.
3. Music folders: for each collection folder, the folder on this computer
   (Browse… or type it). DJ HQ counts how many of that folder's files it finds
   there before anything is changed. Files are found by their name, also when
   the copy changed upper and lower case or the way accented letters are
   stored, and by a file name that appears once anywhere in the folder (then
   *Include subfolders* is switched on). A name that appears twice is left
   unmatched rather than guessed.
4. Confirm. Matches whose file isn't in the folder are dropped. When none of a
   playlist's files are there yet (a fresh computer, music not copied yet), you
   can still import it: the playlist then waits for its files, keeps every
   match and points it at each file as it arrives, until you press **The copy
   is complete**. Nothing shows as a new file that wasn't new before.

An import replaces the playlists and the collection folders on this computer (adding a playlist next to existing
ones comes later). Before it writes anything it saves a copy of the current
data (`<time>-before-import.djhq.db`) in `backups/` in the data folder (the
last five imports, and every import of the past week, are kept). To go back:
quit DJ HQ, delete `djhq.db-journal` if there is one, and copy the backup over
`djhq.db`. A backup made by DJ HQ 1.7 or older (`…-before-import.state.json`):
quit DJ HQ, move `djhq.db` out of the data folder, copy the backup in as
`state.json` (and the `…-before-import.prefs.json` of the same time, if there is
one, as `prefs.json`, for the appearance settings) and start DJ HQ, which moves
them into a new database.

### Sync between computers

Use DJ HQ on more than one computer, say a studio Mac and a Windows laptop:
your settings, playlists and what DJ HQ knows about your files stay the same
on each, through a folder of a cloud drive you already use (Google Drive,
Dropbox, iCloud Drive, OneDrive, Box, Nextcloud, or any folder another app
keeps the same on your computers, like Syncthing or a network folder). DJ HQ
keeps its own small files there, in a folder named `DJ HQ Sync`. It never puts
its database there and never copies music files.

**Turning it on.** **Settings > Sync between computers > Set up sync…** (in
the Application group) goes in steps:

1. The cloud folder. DJ HQ lists the cloud drives it finds on this computer;
   **Another folder…** takes any other. A folder that can't hold the sync
   folder (a whole disk, DJ HQ's own data folder, a folder in or around your
   music folders) is refused with a word on why, and one that no cloud drive
   DJ HQ knows keeps in sync gets a warning.
2. What to sync (see below).
3. Keep it on this computer: set the sync folder to keep its files on this
   computer, so DJ HQ never waits for the drive to download them.

On your other computer, choose the same cloud folder: in the same card, or
with **Use my setup from a cloud folder** on the welcome screen of a fresh
install. For each music folder of your setup you then say where it is on that
computer. A folder in the cloud drive is proposed by its place there, a
folder with the same name as one of the setup's by its name, and DJ HQ counts
how many of its files it recognises before anything changes. **Not on this
computer** leaves a folder out: its records wait, and you can choose the folder
later in **Settings > Collection folders**. A file that more than one file
there could be is asked about, never guessed. When that computer already has
data of its own, you choose what happens where it differs from the setup:
**Ask me about each**, **Keep this computer's**, or use the other computer's.
The downloads folder and the rekordbox connection usually differ between
computers; they are taken over only if you tick them.

**What is synced.** Three parts, chosen on each computer when it starts
syncing; whatever is off stays on that computer as it is:

- **Settings**: appearance, language, keyboard shortcuts, key notation, the
  player model, the conversion rules and the other app-wide choices.
- **Playlists**: your SoundCloud playlists with the last copy of each, their
  order, statuses, names you edited, and which file is which track.
- **File records**: tracks found on SoundCloud, "Not on SoundCloud" marks, and
  the cue points and beat grids you drafted.

Only on each computer: where your music folders and your downloads folder are,
the rekordbox connection, cue autosave, what happens to the originals after a
conversion by the rules, the history with Undo, and the originals DJ HQ kept.
Files are recorded by their music folder and their path inside it, never by a
full path, so the folders can be anywhere on each computer, on a Mac and a
Windows PC alike. A file is found again when its name differs in upper and lower
case or in how its accented letters are stored, by its name alone when its
folder is laid out another way, and by its size and length when more than one
file has that name.

**Day to day.** DJ HQ syncs by itself: a few seconds after a change, when its
window comes to the front, and when the cloud drive brings something new;
**Sync now** does it at once. Changes from another computer show up without a
restart ("Data changed on another computer — reloaded"). Without a connection
everything works as usual, and the changes go out once the folder is back. The
card shows how sync is doing (**Up to date**, **Syncing**, **Waiting for the
drive**, **Not downloaded** …), when it last synced, and your other computers.

**Differences.** When the same thing was changed in two different ways on two
computers before they synced (each pinned another file to one track, say),
nothing is overwritten: a note on top of the page says how many changes differ,
and **Review** shows both versions and which computer made each. Pick one per
difference, or one side for all of them; until then each computer keeps its
own. A "conflicted copy" the cloud drive makes of DJ HQ's own files is merged
the same way.

**Private links.** A private playlist's share link works like a password, and
the sync folder saves it as plain text. DJ HQ asks before it shares one:
**Share them**, or **Keep them here**, and then your other computers get the
playlist without its link (they show its last copy but can't refresh it). The
card changes the choice later.

**Nothing lost.** Before a sync changes anything on this computer, DJ HQ saves
a copy of its database (`backups/<time>-before-sync.djhq.db` in the data
folder; at most one every six hours, the last five kept). A file of the sync
folder that isn't all there yet (still downloading, cut off) is never taken
for deleted. When another computer uses a newer DJ HQ, sync pauses here (or
only takes changes in) until you update; everything else works as usual. A data
folder copied from a computer that already syncs (a restored backup, a cloned
disk) makes DJ HQ ask **Is this a different computer?** and wait for the
answer, so the two never write as one.

**Stop syncing…** leaves everything on this computer as it is. It keeps the
sync folder (your other computers go on syncing), also takes this computer off
the folder's list, or deletes the whole sync folder for every computer (only
DJ HQ's files go; anything else in the folder stays).

**Music in a cloud drive.** DJ HQ doesn't copy music: if your music folder is
in the cloud drive too, the drive brings the files to each computer and DJ HQ
finds them there. In such a folder:

- **Files only in the cloud.** A cloud drive may keep some files only online.
  DJ HQ never downloads them to read them (a whole collection would come down at
  once): such a file is marked **Only in the cloud**, its tags and format show
  once it is on this computer, and writing tags, cover art and converting leave
  it out and say so. Playing a file you pick works (the drive fetches that one).
  The Collection page and Settings > Collection folders count such files, and
  **How?** shows how to keep a folder's files on this computer in Google Drive,
  Dropbox, iCloud Drive, OneDrive and Box.
- **One computer at a time.** While sync is on, a computer that changes files
  in such a folder (writing tags or cover art, renaming, converting, moving a
  download in, deleting, restoring originals, writing a key, Undo) takes that
  folder's turn first, through the sync folder. Another computer that tries
  meanwhile is told which computer is at work and on what, and can try again
  when it is done; playing and browsing go on. Without sync, a note warns that
  DJ HQ on two computers could change one file at the same time.
- **Renames follow.** A file renamed or converted on one computer keeps its
  match, marks, cues and history on the others once the drive brings it there
  (DJ HQ waits up to a week for that).
- **Downloads go in whole.** A download moved into such a folder is copied
  under a temporary name and renamed when complete, and an "always"
  conversion rule converts it before it goes in, so the other computers never
  get half a file or the version before conversion.
- **Conflict copies.** When two computers changed one music file at once, the
  drive may keep both, one under another name ("Track (Jan's conflicted
  copy).mp3", "Track 2.mp3", "[Conflict] Track.mp3"). A note on the Collection
  page lists them: **Keep both**, **Keep the original** or **Keep the copy**.
  DJ HQ never deletes either by itself: the file that goes is kept in
  `sync-conflicts/audio/` in the data folder, and Undo brings it back.
- **Undo asks first** when the file was changed since, maybe on another
  computer (**Undo anyway?**): undoing loses that later change.

## Tips and troubleshooting

- **A match is wrong.** Click the file name under the track and pick the right
  file, or choose *No file*. The row's **⋯** menu lets you set Have or Missing
  by hand.
- **No Free DL or Buy button on a track.** The uploader set no purchase link
  and wrote none in the description, and the link search did not find the track on SoundCloud or Bandcamp. If SoundCloud
  shows a Free DL button on the track's page, open the track on the Discover page once and the
  button appears in DJ HQ too. The **⋯** menu still opens the track on
  SoundCloud.
- **Find on SoundCloud finds nothing.** Try shorter search text and drop the
  remix part. Some edits aren't on SoundCloud at all; **⋯ > Search on
  soundcloud.com** opens the site's own search.
- **Clicking a cover opens Discover but nothing plays.** SoundCloud asks for a
  sign-in before it plays anything. Sign in once on the Discover page; the
  session is kept.
- **"SoundCloud wants to check you are human".** SoundCloud's bot protection
  put a check (a captcha) on the Discover page. Open Discover, solve it, and
  playing, Add and the heart work again.
- **A download doesn't show up.** Unfinished downloads are ignored: let it
  finish, then **Rescan**. A file whose name already exists in your folder
  counts as "already in your collection".
- **rekordbox still shows the old bit depth after converting.** That column is
  cached. Right-click the track and choose *Analyze Track* (hot cues survive),
  or ignore it: playback uses the real file.
- **Tags don't show for tracks already in rekordbox.** Select them,
  right-click and choose *Reload Tag*.
- **The XML playlist imported but the tracks look unchanged.** A rekordbox
  quirk: importing a playlist doesn't update tracks already in the collection.
  Right-click the tracks inside the *rekordbox xml* node and import those too.
- **"Couldn't read your music folder: operation not permitted" (macOS).** Give the
  app access to your music folder in System Settings > Privacy & Security >
  Files and Folders.
- **Sync says "Waiting for the drive".** The sync folder isn't there: is the
  cloud drive's app running and signed in? DJ HQ goes on working and syncs
  when the folder is back. **"Not downloaded"**: the drive hasn't brought the
  sync folder's files to this computer yet; set the folder to keep its files on
  this computer.
- **macOS says the app is "damaged" and should go in the Bin.** That happens
  when a download tool strips the app's signature. Download the DMG again with
  Safari or Chrome. If it still says damaged, the one-time Terminal fix is
  `xattr -cr "/Applications/DJ HQ.app"`.

## Your files and your data

**DJ HQ is careful with your files.** Tag writes copy the audio bit for bit and
verify it before replacing the file; on any doubt the original stays untouched.
Conversions for your player back up the original first and verify the length
afterwards, and backups stay until you empty them. A download is moved, not
copied: nothing is left behind in Downloads. Keep your own backups as well.

**Where things live.** The app keeps its data in the OS user-data folder,
`~/Library/Application Support/DJ HQ` on macOS and `%APPDATA%\DJ HQ` on
Windows. Running from source uses the project folder instead. In there:

| | |
| --- | --- |
| `djhq.db` | the database: playlists and their snapshots, the collection folders, manual matches, edits, "new" marks, settings and appearance (`djhq.db-journal` sits next to it while DJ HQ runs) |
| `originals/<playlist>/` | originals backed up before a conversion (`<playlist>` is the playlist's internal id) |
| `originals/<playlist>/replaced/` | files replaced by a download and files you deleted from the collection |
| `rekordbox.xml` | the last rekordbox export |
| `link-lookups.json` | what the link search found on SoundCloud, the near misses and the pages you took or refused |
| `backups/` | copies of `djhq.db` from before each configuration import (the last five, and all of the past week) and before a sync changed something here (`<time>-before-sync.djhq.db`, the last five) |
| `sync-base/` | sync between computers: its settings on this computer, the last synced version of each of the sync folder's files (what a change is compared with), and which file here each file record was found as |
| `sync-conflicts/` | the differences waiting for your choice, the sync folder's conflicted copies once merged, and in `audio/` the music files set aside from conflict copies |
| `sync-music.json` | other computers' renames and conversions waiting for their files to arrive here, and the conflict copies kept with **Keep both** |
| `state.json.imported-<time>` | the `state.json` of DJ HQ 1.7 or older, as it was when it was moved into `djhq.db` (kept, never read again; `prefs.json` likewise) |
| `Partitions/` | the SoundCloud sign-in session behind Discover (Settings > Sign out clears it) |

Every save is one SQLite transaction that writes only what changed, flushed to
disk before DJ HQ goes on, so a crash or power cut leaves the data of the last
finished save. If the database can't be read at launch, DJ HQ moves it aside as
`djhq.db.unreadable-<time>`, starts fresh and says so, rather than saving over
it. Data saved by a newer DJ HQ is shown but never written by an older one.
Only one DJ HQ (window or headless server) can use a data folder at a time; a
second one says so and quits.

Keep the data folder on a local disk, not in iCloud Drive, Dropbox, OneDrive or
Google Drive: a sync client that copies the database and its journal at
different moments can damage it. To move your data, use **Export
configuration** (see above); to use it on more than one computer, [Sync
between computers](#sync-between-computers).

**Going back to an older version.** DJ HQ 2.0 and later keep their data in
`djhq.db`; the first start moves `state.json` and `prefs.json` into it and
keeps the files as `state.json.imported-<time>` (a `state.json.README.txt` next
to them says the same). DJ HQ 1.7 and older don't read `djhq.db` and start
empty. To take your current data back to one: while DJ HQ is still running,
save it with **Settings > Export raw data (JSON)** (or `GET /api/state/raw`
headless); quit DJ HQ; put that file into the data folder as `state.json`.
Renaming `state.json.imported-<time>` back to `state.json` works too, but that
is the data as it was before the upgrade. The raw export leaves out the
appearance settings (theme, tour seen): rename `prefs.json.imported-<time>`
back to `prefs.json` to keep them.

**Coming forward again.** While `djhq.db` holds data, DJ HQ 2.0 and later
keep using it and never read a `state.json` again: one saved after the move
(by an older DJ HQ, or a raw export put back) is left as it is, and a notice
says it isn't used. To carry on with that file instead: quit DJ HQ, move
`djhq.db` out of the data folder and start DJ HQ, which moves `state.json` into
a new database. To keep the database, move `state.json` out of the data folder.

When a collection folder isn't there (an unplugged drive, a cloud folder
that hasn't synced, a renamed folder), the app says so and forgets nothing:
manual matches and "new" marks come back with the folder.

**About SoundCloud.** There's no API key: the app reads the same public
endpoints the SoundCloud web player uses. That works today and may break
whenever SoundCloud changes their site. Public playlists work, and private ones
through their share link, which DJ HQ keeps in `djhq.db`. The app
writes to SoundCloud only from Discover, where you are signed in as yourself,
and only when you add, remove or like a track (it won't change a playlist it
can't see in full, since saving would drop the tracks it can't see); DJ HQ never sees your password,
since the sign-in happens on soundcloud.com inside the app. The playlist is
fetched on launch, every 15 minutes while the window is open, and when you
press Refresh. A track search runs when you use Find on SoundCloud or Find all,
and in the background link search for missing tracks, which does not sign in
(Settings > Finding links switches it off).

## Technical details

### Run from source

Needs [Node.js](https://nodejs.org) 22.13 or newer (headless mode uses its
built-in SQLite; the desktop app brings its own).

```
git clone https://github.com/Banneh/dj-hq.git
cd dj-hq
npm install
npm start
```

### Headless mode

The same interface in your browser, without the Electron window:

```
npm run headless        # then open http://localhost:8765
```

`DJHQ_PORT` and `DJHQ_DATA_DIR` override the port and the data folder.
*Show in folder* and the native folder picker only exist in the desktop app.

### Project layout

```
npm run build       # compile TypeScript to dist/
npm start           # build + open the Electron app
npm run headless    # build + serve the UI at http://localhost:8765
npm run dist        # build installers locally into release/
```

| Path | What it is |
| --- | --- |
| `src/core.ts` | state, SoundCloud access, matching, link classification, tagging, conversion, inbox, export |
| `src/store.ts` | the database (`djhq.db`, built-in `node:sqlite`): saving only what changed, the one-time import of `state.json`, damaged and newer databases |
| `src/server.ts` | the HTTP API and the static UI files |
| `src/main.ts` | the Electron shell |
| `src/id3.ts` | ID3v2 tag reader (key) and v2.3 writer, RIFF/AIFF chunk helpers |
| `src/shortcuts.ts` | how keyboard shortcuts are saved (Mod = Cmd on a Mac, Ctrl on Windows) and the one-time update of keys saved before that |
| `web/app.css` | design tokens and components for the light and dark themes |
| `web/app.js` | the UI shell: sidebar, routing, menus, dialogs |
| `web/pages/` | one file per page |
| `web/pages/discover.js` · `web/pages/likes.js` | the embedded SoundCloud page and Your Likes (desktop app only) |
| `web/tour.js` · `web/demo.js` | the guided tour and its sample data |
| `web/news.js` | What's new: the list of versions and the dialog after an update; the texts are in `web/lang/*/news.js` |
| `web/guide.js` | the Guide panel behind the ? button, one entry per page |
| `web/shortcuts.js` | keyboard shortcuts: every changeable key, its default, yours (`PREFS.keys`, the same on every computer), matching a keydown, the editor in Settings and its warnings about other systems' keys |
| `web/pages/setup.js` | the "Before we start" screen shown once after the first playlist |
| `web/player.js` | the preview player |
| `src/linksearch.ts` | the background link search: which tracks are due, SoundCloud then Bandcamp, and what is kept |
| `src/bandcamp.ts` | the Bandcamp lookup: artist and label pages, then the title, over plain HTTP |
| `src/scfind.ts` | the SoundCloud lookup: another upload of a missing track that says where to get it |
| `src/lookups.ts` | what the searches found and what you said about it (`link-lookups.json`) |
| `src/beatport.ts` | Beatport pages of missing tracks, asked of MusicBrainz |
| `web/beatport.js` | the page side of the Beatport links |
| `src/directdl.ts` | free downloads that need no page (Drive, Dropbox, audio files, SoundCloud's button) |
| `src/zip.ts` | minimal zip reader for Bandcamp downloads |
| `src/config.ts` | configuration export and import: the file format, its checks, re-pointing the collection folders, the backup before an import |
| `web/pages/config.js` | the Export / Import configuration dialogs and their Settings card |
| `src/sync.ts` | sync between computers: a sync round (read the sync folder, merge, put the changes in place, write), the `/api/sync/*` routes, the differences waiting for a choice |
| `src/syncdir.ts` | everything read from and written to the sync folder: files in an envelope with a checksum, atomic writes read back, cloud drives' placeholders and half-downloaded files |
| `src/syncdocs.ts` | this computer's data as the sync folder's files and back; a file named by its music folder and its path inside it, and found again on each computer |
| `src/syncmerge.ts` | the three-way merge, record by record |
| `src/cloudroots.ts` | where the cloud drives keep their folders on macOS and Windows; whether a folder can hold the sync folder |
| `src/syncmusic.ts` · `src/synclock.ts` · `src/syncfiles.ts` | music folders in a cloud drive: files only in the cloud, one computer at a time (leases in the sync folder), renames that follow, conflict copies |
| `src/doccheck.ts` · `src/uid.ts` | the checks for files from outside the app (configuration files, the sync folder); the ids music folders and playlists keep on every computer |
| `web/sync.js` | the sync screens: the Settings card, the set-up and join dialogs, the differences, the notes on top of the pages |
| `docs/arch/sync/*.md` | how sync works inside: the core, the HTTP API, the music side, the UI |
| `scripts/test-sync*.js` | the sync tests (`npm run test:sync`, `test:sync-int`, `test:sync-music`, `test:sync-ui`, `test:sync-e2e`); the last ones run two DJ HQ servers on a pretend cloud drive |
| `scripts/afterPack.js` | ad-hoc signs the macOS app after packaging when no Developer ID signs it |
| `scripts/screenshots.js` | regenerates the README screenshots from sample data (`npm run screens`) |
| `web/i18n.js` | the translation runtime: `t()` / `th()` / `tn()`, plural forms, number and date formats, the language choice |
| `web/lang/en/` · `web/lang/pl/` | every UI text, one file per area, in English (the source) and Polish |
| `src/lang.ts` | the few texts the Electron shell shows itself (file dialogs, the sign-in window), in English and Polish |

The UI is plain HTML, CSS and JavaScript with no build step. File-mutating
requests are queued and run one at a time. Errors meant for the user
carry a short `code` next to the English `error` text.

The screenshots in this README come from `npm run screens`: it builds a
throw-away home folder with a sample collection (real audio files, made-up
artists), runs the app against it and captures every screen, so nobody's
actual collection ends up in the pictures.

### Languages

DJ HQ is written in English; Polish is a full translation. With **Automatic**
(the default) the app follows the system language: Polish on a Polish system,
English on anything else. **Settings > Language** (and the "Before we start"
screen) can fix it to English or Polski; the choice is a preference like the
theme and takes effect without a restart. In the desktop app the system
language comes from Electron (`?syslang=` in the page URL); in headless mode it
is the browser's. `?lang=en` or `?lang=pl` in the URL forces a language for one
page load without saving it.

Every text lives in `web/lang/<language>/<area>.js`, one `I18N.add(lang, area,
{…})` call per file: `common`, `err` (the server's error codes), `app`,
`player`, `welcome`, `setup`, `tags`, `playlist`, `likes`, `inbox`, `extras`,
`workthrough`, `names`, `prepare`, `settings`, `config`, `sync`, `discover`,
`guide`, `tour`, `news` and `demo`. Strings are plain text with `{placeholders}` and,
where needed, `<b>`, `<i>`, `<kbd>` and `<br>` (nothing else is let through).
A plural is an object of forms (`one`/`other` in English, `one`/`few`/`many`
in Polish). The server keeps answering in English with a `code`; the UI
translates by that code and falls back to the English text.

To add a language:

1. Copy `web/lang/en/` to `web/lang/<code>/`, change `'en'` to the new code in
   the first line of each file, and translate the values (keys,
   `{placeholders}` and the allowed tags stay as they are).
2. Add a `<script src="lang/<code>/…">` tag for each of them to
   `web/index.html`, after the English ones.
3. Add the code to `LANGS`, the system-locale rule (`fromLocale`) and
   `normPref` in `web/i18n.js`, and a button for it next to English / Polski in
   `web/pages/settings.js`, `web/pages/setup.js` and the welcome screen's
   menu (`web/pages/welcome.js`), with its name in `common.lang`.
4. Add its texts to `src/lang.ts` and its rule to `mainLang` there.
5. Optionally translate this README as `README.<code>.md` and point
   `guide.manualUrl` at it.

Names of tracks, artists, files and folders, messages from SoundCloud or the
operating system, and the menu names of rekordbox are never
translated.

### HTTP API

Every call returns the full view (what the UI renders) unless noted. POST
bodies are JSON and must be sent with `Content-Type: application/json`. Every
route answers only when the `Host` header is `127.0.0.1` or `localhost`, and a
POST also only when its `Origin` is one of those (or absent, as with `curl`).

| Call | Body | Does |
| --- | --- | --- |
| `GET /api/state` | | current view |
| `GET /api/libraries` | | every playlist's numbers (not a view): `{libraries: [{id, tracks, have, missing, snap_at, same: [{id, how}]}]}`; the numbers are `null` for a playlist never fetched; `same` names the other playlists with the same SoundCloud link (`how: "link"`) or exactly the same tracks (`how: "tracks"`) |
| `GET /api/app` | | app version, platform and whether it runs packaged (not a view) |
| `POST /api/rblib` | `{op: "tree"}` · `{op: "list", id}` · `{op: "collection", only?: "orphans"}` | the rekordbox library, read only, also while rekordbox runs (not a view, not queued): `tree` answers `{source: "live"\|"copy", at, cloud, missing, nodes, tags}` (folders and playlists with their counts; an intelligent playlist's rules as `smart: {match, rules}`, or `null` when they can't be read; My Tag categories with values and counts), `tree` also answers `ver`, `collection: {n, orphans}`, `edit: {on, cloud, schema}` and `last_undo: {key: "rb:lib", at, kind, vars}` (the last change of the playlists that `POST /api/undo` can take back, or `null`); `list` answers a playlist's `{id, ver, rows}` in rekordbox's order, each row with its song row `sid`, the collection file it is (`file`, or `null`) and whether the file exists; `collection` answers `{id: "*all" \| "*none", rows}`, every track of rekordbox's collection (with `in_pl`, the number of playlists it is in) or only those in no playlist |
| `POST /api/rblib/edit` | `{op: "add" \| "remove" \| "reorder" \| "create" \| "rename" \| "move" \| "delete", ver, …}` | change rekordbox's playlists (needs the rekordbox connection on, `rb_off` otherwise, and rekordbox closed, `rb_running` otherwise, never queued; refused for a library with Cloud Library Sync traces and for intelligent and rekordbox's own lists); one action is one write and one Undo (history key `rb:lib`). `ver` is the tree's or the list's `ver` the page read (`rb_pl_changed` when rekordbox changed meanwhile). Answers the tree, the target's `list` for an op on tracks, `added`/`skipped` and `undo: [ref]`, or `unchanged: true` |
| `POST /api/refresh` | | fetch the playlist, then the view (with `fetch_report: {unreadable, gone}`: tracks SoundCloud wouldn't hand out, and tracks found gone from SoundCloud since the last fetch; the row of a gone track stays, with `gone` (ms when it was noticed)) |
| `POST /api/gone/forget` | `{id, lib?}` | take a gone track's row off the playlist (default: the active one); adds `undo_ref`, or `unchanged` when it isn't there; a track that is not gone is refused with `bad_request`; no file is touched |
| `POST /api/rescan` | | rescan the collection folders |
| `POST /api/scan/progress` | | how far the scan running now is: `{busy, found, probed}` (not a view, not queued) |
| `POST /api/rekordbox` | `{op: "detect"}` | looks for rekordbox's library on this computer, for the first start (not a view, not queued) |
| `GET /api/notices` · `POST /api/notices` | · `{op: "read"}` · `{op: "drop", id}` · `{op: "clear"}` · `{op: "add", kind: "task", vars?, tone?, items?}` | this computer's notification list `{rev, unread, items}`, newest first, kept across restarts (not synced or exported); `add` takes only what the page reports (a finished task) and stores it read; every view carries `notices: {rev, unread}` (not a view, not queued) |
| `POST /api/library` | `{op: "add", dir, url}` · `{op: "select", id}` · `{op: "remove", id}` · `{op: "add_folder", dir}` · `{op: "remove_folder", dir}` · `{op: "subfolders", on}` · `{op: "set_url", url, confirm?}` · `{op: "files_ready"}` · `{op: "set_dir", dir, confirm?}` | manage playlists, their SoundCloud link and folders (`select` with `id: "_all"` opens the whole collection; the folder ops, `set_url`, `set_dir` and `files_ready` take an optional `id`, default: the active playlist; `files_ready` ends an imported playlist's wait for its music; `set_dir` makes another folder the main folder, moving no files: without `confirm` it changes nothing and answers `{confirm: {dir, from, from_away, files, empty, before, after, lose, lose_count, gain, pins, records}}`, with it the view carries `main_report`; matches, edits and found tracks follow their files, also to the same name with another audio extension; for one of the extra folders the two folders swap roles, `swap: true` in the plan and in `main_report`; `remove_folder` moves a pin or record of a file in that folder to the one file of the same name left in the collection, also with another extension, and the view carries `remove_report: {dir, followed, before, after, lost, lost_count}`). `folders_away` entries carry `main: true` for the main folder and `drive: true` when its drive isn't mounted. The view carries `link_missing` for a playlist imported without its link (`/api/refresh` then refuses with that code) and `folders_away` entries with `why: "waiting"` while an imported playlist waits for its files. `add` and `set_url` add `fetch_report: {unreadable}`, `set_url` also `{same, of, had}`; a new link that misses tracks the playlist had changes nothing and answers `{confirm: report}` until it is sent again with `confirm: true` |
| `POST /api/device` | `{device}` | target player (`xdj-700`, `nxs2`, `cdj-3000`, `cdj-3000x`) |
| `POST /api/settings` | `{inbox_dir?, auto_move?, refresh_min?, like_on_add?, sc_open?, aiff_auto?, bandcamp?, bandcamp_days?, sc_enabled?}` | downloads folder (`""` = default), auto-move, check interval in minutes, like-on-add, where SoundCloud links open (`"discover"` or `"browser"`), whether WAV files moved into the collection become AIFF files (the move's view carries `move_report: {key, aiff_kept}`, Move all's `inbox_report` has `aiff_kept`); `sc_enabled: false` turns SoundCloud off |
| `POST /api/config/export-info` | | what the export dialog warns about: playlists with private links, folders that are away, `can_save` (not a view) |
| `POST /api/config/export` | `{leave_links_out?}` | Electron: a save dialog, then `{path}` or `{canceled}`; headless answers `unsupported` (not a view) |
| `GET /api/config/export?leave_links_out=1` | | the configuration file as a download (only for `Host` 127.0.0.1 / localhost) |
| `GET /api/state/raw` | | the saved data (all but the appearance settings), as the `state.json` of DJ HQ 1.7 and older, as a download (only for `Host` 127.0.0.1 / localhost) |
| `POST /api/state/raw` | | Electron: a save dialog for the same file, then `{path}` or `{canceled}`; headless answers `unsupported` (not a view) |
| `POST /api/config/import/plan` | `{text}` · `{pick: true}` | reads and checks a configuration file (or asks for one with a file dialog); writes nothing; answers a single-use `plan` id and a summary per playlist, plus what it `replaces` (not a view, not queued) |
| `POST /api/config/import/probe` | `{plan, lib, folder, dir}` | how many of that folder's matched and known files are in `dir` (names only, nothing changes; `problem` for a folder that can't be used) |
| `POST /api/config/import/apply` | `{plan, folders: [[main, extra \| null, …] per library], confirm_replace?, no_files?: [library index], machine?}` | saves a copy of `djhq.db` in `backups/`, replaces the playlists, the collection folders and settings, answers the view with `import_report`; refuses with `confirm_replace`, `no_files_found`, `folder_*`, `job_active`, `store_blocked` (nothing can be saved right now) |
| `GET /api/file?path=` | | streams a local audio file for the preview (collection and downloads folders only) |
| | | file keys (`file`, `name`) are relative to the collection folder, `/`-separated; files of an extra folder carry its name in front |
| `POST /api/backups` | | the kept originals of every playlist, the active one first: `{libs: [{id, name, active, groups: [{run, at, kind, device, files: [{id, name, from_ext, to_ext, bytes, state}]}], other: {files, bytes}}], bytes}`; `groups` are the conversions, the files deleted from the collection (`kind: "deleted"`) and those a download replaced (`kind: "replaced"`), newest first (`earlier`: originals without a record); `state` is `can`, `back`, `taken`, `twin` or `folder` (not a view) |
| `POST /api/restore` | `{ids?}` | puts originals back (adds `restore_report`): without `ids` every one of the active playlist, with `ids` (from `/api/backups`) exactly those that can be, of any playlist; a different file in an original's place is moved to `originals/<lib>/replaced/` first; deleted and replaced files come back only with `ids`, and never over another file |
| `POST /api/undo` | `{refs: [{key, at}], confirm_changed?}` | takes back changes DJ HQ logged (the `undo` references other calls answer), the last given first, each only while it is the newest one of its item; adds `undo_report: {done, errors, error_items, changed?, kept?}`. A change in rekordbox needs the connection on (`rb_off` otherwise) and is refused when the same thing changed there since (`undo_cues_changed`, `undo_phrases_changed`, `undo_pl_changed`) |
| `POST /api/clean-backups` | `{loose?}` | deletes the active playlist's backups (adds `clean_report`); `loose`: the originals of the files in no playlist instead |
| `POST /api/override` | `{id, status: "have" \| "missing" \| "na" \| null}` | status override / not available now |
| `POST /api/assign` | `{id, file}` (`""` = no file, `null` = automatic) | pin a file to a track |
| `POST /api/edit` | `{id, artist, title}` or `{file, artist, title}` | artist/title edit (track or local file) |
| `POST /api/fetch-link` | `{id, url}` | fetch one of that track's own links into the downloads folder (a Drive, Dropbox or audio file, SoundCloud's button); answers `{file}`, null when a page came back, or `{unsupported: true}` for a link the app can't fetch, which the page then opens in the browser (not a view, not queued) |
| `POST /api/free-download/stop` | | stops every download in flight |
| `POST /api/access/unlock` · `/check` · `/remove` | `{key}` · · | the Access key card in Settings (not in the headless server) |
| `POST /api/bandcamp/start` · `GET /api/bandcamp/progress` | `{force?}` | look for the active playlist's tracks without a good link on SoundCloud and Bandcamp, in the background (new ones join a run; `force`: also those not found before): `{running, done, total, found, error, now, now_id, paused_until, pending, links, log, stopped, checked, proposals}` (`stopped`: the sources that refused; `checked`: `{sc_at, bc_at}` per answered track) (not a view, not queued) |
| `POST /api/bandcamp/find` | `{id}` | look one track up now on both; answers `{found, title?, proposals}`, `proposals` the number of near misses (not a view, not queued) |
| `POST /api/bandcamp/reject` | `{id}` | the Bandcamp link found is not this track: removed, and that page is not offered again |
| `POST /api/proposals` | `{id, url, say: "yes" \| "no" \| null}` | use a suggested link, say a page is not this track, or take either back; the view plus `proposal_was` (the answer replaced), `unchanged` when nothing changed |
| `POST /api/beatport/start` · `GET /api/beatport/progress` | | ask MusicBrainz for the Beatport pages of the active playlist's missing tracks, in the background: `{running, done, total, found, error, paused_until}` (not a view, not queued) |
| `POST /api/beatport/reject` | `{id}` | the Beatport link is not this track: removed, and that page is not offered again |
| `POST /api/seen` | `{undo?}` | mark all as seen; adds `seen_was: {lib, was, mark}`, and the same sent back as `undo` brings the marks back (`unchanged` when they changed since) |
| `POST /api/tag` | `{preview?, replace?, keep_file?, seen?, all?, only?, loose?, files?, picked?}` | write tags (`files` cuts the run down to those files, with `picked: true` it takes exactly them, from any playlist or none; adds `tag_report`; files whose own different name would be replaced are left and listed in `kept` unless `replace`, or `keep_file` makes their names hand edits first; both apply only to the previewed replaces whose `sig` is in `seen`); `preview` writes nothing and answers `{writes, replaces}`; `all` takes every file of the active playlist, tagged or not (preview and `tag_report` add `left`: tagged files whose rewrite would lose something; `tag_report` also `all`, `total` and `changed`: files that changed on disk during the run), one run at a time: meanwhile every `/api/tag`, convert, restore and clean-backups is refused with code `tag_running` |
| `GET /api/tag/progress` | | `{running, kind, done, total, report, run, started, stopping}` of the `all` run, of `/api/art`, `/api/aiff` or `/api/convert` (`kind` `tags`, `art`, `aiff` or `convert`; not queued; `report`: the last run's report; `run`: the id of the attempt that started it, `started`: when; a refused request changes neither) |
| `POST /api/tag/stop` | `{run}` | stops the conversion going under that id (`/api/convert` or `/api/aiff`) before its next file; answers `{stopping}`, and the run's report has `cancelled: true` and `left` (not a view, not queued) |
| `GET /api/run/progress` | | how far a delete, a bulk move and Find all are: `{files: {running, kind: "delete" \| "move", done, total, run, stop}, find: {running, done, total, stop, report}}` (not a view, not queued) |
| `POST /api/art` | `{preview?}` | Add cover art: the track's SoundCloud artwork (500x500, then 300x300, then the stored link, each step only on a 404/410) goes into each matched file that is tagged, has an ID3v2.3/2.4 tag DJ HQ writes and no picture; adds `art_report` `{done, errors, error_items, changed, total, left, offline?}` (`offline`: files not tried after three links in a row failed to download); `preview` writes and downloads nothing and answers `{writes, wav, left}` (`left` by reason: `has_pic`, `untagged`, `format`, `no_art`, `extra`; the view's `art` has the same counts). One file-writing run at a time with Write tags in every file: while it runs those calls are refused with `art_running`, and it is refused with `tag_running` during theirs |
| `POST /api/convert` | `{run?, only?, files?, picked?, preview?}` | convert for the player: the open playlist's files and the files in no playlist, or with `files` those of them (`picked: true`: exactly them, from any playlist) (adds `convert_report`, with `loose` and `loose_backup_dir` when files in no playlist were converted; the originals are always kept, those of files in no playlist under `originals/_loose/`); `only`: the key of one file (a loose or a playlist's), and the report then has `undo`; `run`: the caller's id for this attempt (letters, digits, `.:_-`, at most 64), echoed in `/api/tag/progress`; `preview` changes nothing and answers `{total, same, renamed: [{from, to, n}], blocked, kept_rules, cloud_only, loose, bytes, loose_bytes, free_bytes, backup_dir, loose_backup_dir, rb_lost}` |
| `POST /api/aiff` | `{preview?}` | Convert WAV files to AIFF (16, 24 and 32 bit PCM only, same rate and depth; tags, cover and the other tag frames carried; decoded audio compared before the WAV goes to the backups); adds `aiff_report` `{done, total, kept, errors, error_items, changed, backup_dir}`; `preview` answers `{wav, convert, skip: {format, exists}, kept, bytes, free_bytes, backup_dir, rb_lost}` (`kept`: the files that stay WAV, with the reason; `rb_lost`: how many of the files that get a new name rekordbox has). `POST /api/restore` undoes a conversion: the WAV back, the AIFF to `originals/<lib>/replaced/`. An every-file run like `/api/art` (`kind` `aiff` in `/api/tag/progress`, refused with `aiff_running` meanwhile). The view's `aiff` is `{on, wav}` |
| `POST /api/aiff/rekordbox` | `{pick: true}` · `{path}` | writes `<export> AIFF.xml` (`<export> moved.xml` when no WAV became an AIFF) next to a collection exported from rekordbox, with converted or moved tracks pointing at their new files (cue points and grids kept, cue-less duplicates left out, an entry of the new file that has cue points of its own kept and listed in the playlists instead, changed playlists renamed with the same suffix); answers `{file, out, total, remapped, wav_to_aiff, folder_moved, missing, missing_names, dropped, own_cues, cues, no_cues, playlists, loose, suffix}` (`out` null when nothing needed it; `loose`: remapped tracks no playlist lists) |
| `POST /api/find` | `{file, q?, broad?}` | SoundCloud candidates for a local file (not a view); without `broad`, and for the file's own query, what Find all saw of it (`saved: true`) |
| `POST /api/found` | `{file, track \| null}` | remember / forget the picked track |
| `POST /api/find-all` | `{files?}` | search unresolved files (exactly `files`, in that order; without it 300 a run, the unseen and the oldest first), accept sure matches, keep what is left to decide for each row; adds `find_report: {total, looked, found, in_playlist, unsure, none, left, stopped, errors, error_items}`; one at a time (`find_running`) |
| `POST /api/find-all/stop` | | ends that search after the file it is on and keeps what it found; answers `{find}` as in `/api/run/progress` (not a view, not queued) |
| `POST /api/collection/delete` | `{files, keep_copy?}` | moves collection files to the backups (adds `delete_report: {done, undo, errors, error_items, run, stopped?}`); a file a playlist uses stays (`delete_used`); with `keep_copy` a file goes only when a copy that stays holds the whole recording (`delete_last_copy`, `delete_not_copy` otherwise); refused with `files_running` while another delete or bulk move goes |
| `POST /api/collection/delete/stop` | | ends that delete after the file it is on; answers `{files}` as in `/api/run/progress` (not a view, not queued) |
| `POST /api/inbox` | | downloads that match the playlist (`items`), audio that matches nothing (`unmatched`), files of a track that has another file already (`spares`) and those hidden with Don't show (`hidden`), including tracks inside zips (not a view; carries `moved` when auto-move acted). An item says `exact` (a sure match), `best` (the best of the files for its track), `rivals`, `added` (when it was downloaded) and, when it would replace a file, `cur_file` and `cur_stamp` |
| `POST /api/inbox-move` | `{file, id?, zip?, entry?, zip_stamp?, track?, dest?, replace?, replace_stamp?}` | move a download into the collection (unpacks from a zip when `zip` is given); without `id` the file is moved as it is, `track` (a search result) remembers it as found for that track; `dest`: another folder of the collection. A move that would take the place of a file changes nothing and is refused with `would_replace` (`vars` has the file as `key` and its `stamp`) until it is sent again with those as `replace` and `replace_stamp` |
| `POST /api/inbox-move-many` | `{items: [{file, id?, zip?, entry?, zip_stamp?, replace?, replace_stamp?}], dest?}` | the same for several files; one that can't go stays and the others go on; adds `inbox_report: {done, replaced, moved, errors, error_items, aiff_kept, undo, run}` |
| `POST /api/inbox-move-all` | | moves only the sure matches that replace nothing; adds `inbox_report` |
| `POST /api/inbox/not` | `{file, zip?, entry?, id, on?}` | this download is not that track: it is not matched with it again (`on: false` takes that back); adds `undo_ref`, or `unchanged` |
| `POST /api/inbox-find` | `{file, zip?, q?}` | search SoundCloud for an unmatched download, scored like `/api/find` |
| `POST /api/inbox/hide` | `{file, zip?, id?, hidden}` | Don't show (`hidden: true`) or Show again (`hidden: false`) for a download, with `id` for one shown with that track; a hidden one is listed in the inbox's `hidden` instead, and the app forgets it once the file leaves the downloads folder |
| `POST /api/track/cues` | `{path, cues, base?}` · `{path, take: "rb" \| "back"}` | keep DJ HQ's cues of a file, not yet in rekordbox (`base`: rekordbox's cues as they were read); `take: "rb"` sets them aside for rekordbox's, `"back"` brings them back (not a view, not queued) |
| `POST /api/track/phrase-draft` | `{path, edits: [{beat, from, kind?}] \| null, sha}` | keep the phrases being edited, not yet in rekordbox; `sha` is the analysis they were made on, `null` drops them (not a view, not queued) |
| `POST /api/track/rb-write` · `/api/track/phrases` | `{path, cues, seen?, wait?}` · `{path, phrases, sha, wait?}` | write the cues or the phrases into rekordbox; needs the connection on (`rb_off`); `rb_cues_changed` when rekordbox's cues are no longer `seen`, `rb_phrases_changed` when its analysis is not `sha`; with `wait: true` and rekordbox open they are kept, written once it closes, and the answer is `{waiting: true}` (not a view) |
| `POST /api/track/pending` | `{op: "state"}` · `{op: "save"}` · `{op: "cancel", path?, part?: "cues" \| "phr"}` | what is not saved in rekordbox yet: `state` answers `{files: {[path]: {cues, phr, wait}}, unsaved, ask, wait, running}`; `save` writes every file that loses nothing, or lets it wait for rekordbox to close, and answers `{saved, waiting, ask, failed, undo}` (`rb_off` when the connection is off); `cancel` ends the wait of one file or of all (not a view) |
| `POST /api/export-xml` | | write `rekordbox.xml` (returns path and counts) |
| `POST /api/reveal` · `/api/pick-folder` | `{path}` · | Electron only |
| `POST /api/sc/status` | | Discover: who is signed in (`session`: `in`, `out` or `unavailable`; `signed_in: null` with `session: "unavailable"` and the reason in `session_error` when the session or the account could not be read; `signed_in: false` only with no session at all or when SoundCloud refuses it), what the embedded player is playing and `captcha` (SoundCloud's bot check is up in the view). The answer does not wait long for a slow session (`session_error: "sc_slow"`; what the player has is in it all the same) unless the body has `wait: true` (not a view; `available: false` headless) |
| `POST /api/sc/add` · `/api/sc/remove` | `{url, like?, lib?, link?, at?, undo?, playing?}` | add a track to / remove it from the playlist on SoundCloud, signed in on Discover (adds `sc_result`); with `lib` (a playlist id) and `link` (its SoundCloud link) nothing is written when another playlist is active or the link has changed; a removal answers its place in the playlist (sc_result.at) and add puts a track back there with at; a removal also answers a number (sc_result.undo), and an add with that number in undo, the same at and like: false gives the track back its file choice and the date it was added; with playing, a removal writes nothing unless SoundCloud's player still has that track; sc_result.unchanged when nothing changed |
| `POST /api/sc/like` | `{url, on}` | like / unlike a track (adds `sc_like`) |
| `POST /api/sc/likes` | `{force?}` | the signed-in account's likes checked against the collection (not a view) |
| `POST /api/sc/show` · `/hide` · `/bounds` · `/nav` · `/signout` | | the embedded SoundCloud view (Electron only) |
| `GET /api/sync/status` | | sync between computers: `{enabled, folder, provider, state, error?, last_sync, machine, machines, new_computer, conflicts, scope, private_links, dormant, locks, cloud_only, …}`, `state` one of `off`, `synced`, `syncing`, `waiting_drive`, `not_downloaded`, `paused_update`, `read_only`, `conflicts`, `error`. The `/api/sync/*` calls answer no view; their errors are `{error, code, vars?, message}` with an HTTP status (400, 409, 423, 500). Every view carries `sync: {state, gen, conflicts}`: `gen` goes up when changes from another computer were put in place |
| `POST /api/sync/detect` · `/api/sync/check` | · `{folder}` | the cloud drives found on this computer; whether a folder can hold the sync folder (`DJ HQ Sync` in it, or that folder itself) and the setup it holds (`profile`) |
| `POST /api/sync/enable` | `{folder, scope: {settings, playlists, files}, private_links: "accepted" \| "declined"}` | turns sync on with a new setup in that folder (one that has a setup already: `sync_has_profile`, use join) |
| `POST /api/sync/join/plan` · `/join/probe` · `/join/apply` | `{folder}` · `{uid, path}` · `{folder, roots: {uid: path \| null}, files: {key: path \| null}, scope, private_links, bulk}` | uses the setup in a folder: `plan` proposes where each music folder is here and lists the files to confirm; `probe` counts the setup's files in a folder; `apply` sets it all and turns sync on (`bulk`: `ask`, `keep_local` or `keep_remote`, for records that differ) |
| `POST /api/sync/now` | | a sync round now |
| `POST /api/sync/disable` | `{remove: "none" \| "machine" \| "all"}` | stops sync here; `machine` also takes this computer off the folder, `all` deletes DJ HQ's files from the sync folder for every computer (anything else in it stays) |
| `GET /api/sync/conflicts` · `POST /api/sync/conflicts/resolve` | · `{items: [{id, pick: "local" \| "remote"}]}` | the differences between computers, with both values and which computer made each; resolve answers `{left}` |
| `POST /api/sync/private-links` | `{accept}` | shares private playlist links through the sync folder, or stops sharing them |
| `POST /api/sync/new-computer` | `{is_new}` | the answer to "Is this a different computer?" |
| `POST /api/sync/roots/map` | `{uid, path \| null}` | where a synced music folder is on this computer (`null`: not here) |
| `GET /api/collection/availability` | | per music folder (by uid) `{local, online_only, unknown, label, cloud, lease}`: files on this computer and only in the cloud, whether its file changes take turns with other computers; `scanning`, `unsynced_cloud` (not a view) |
| `GET /api/sync/audio-conflicts` · `POST /api/sync/audio-conflicts/resolve` | · `{items: [{path, action: "keep_both" \| "keep_original" \| "keep_copy"}]}` | conflict copies of music files a cloud drive made; nothing is deleted (the file that goes is kept in `sync-conflicts/audio/` in the data folder) |
| | | while another computer changes files in a music folder, a file operation there answers HTTP 423 `sync_locked` with `machine_name`, `op` and `since`; `POST /api/undo` takes `confirm_changed` to undo files changed since |
| | | with SoundCloud turned off, a call that needs it answers `sc_disabled`. In the whole collection a bulk run (`/api/tag`, `/api/convert`, `/api/aiff`) needs the files named (`files`, or `only` for one), else `scope_files`; a call that works on a playlist only answers `scope_playlist` |

### Releases

Add the new version to `NEWS` in `web/news.js` and its texts to
`web/lang/en/news.js` and `web/lang/pl/news.js`, then bump `version` in
`package.json` and `package-lock.json`.

Pushing a `v*` tag makes GitHub Actions build the installers on macOS (Apple
Silicon and Intel) and Windows and publish them to the Releases page.
The macOS apps are signed with the Developer ID certificate and notarized when the
repository's Apple secrets are set (see `.github/workflows/release.yml`); without
them, and in local beta builds, they are ad-hoc signed.

### Out of scope

Spotify playlists, and private playlists read through a SoundCloud
sign-in instead of their share link. A download gate opens in your browser. With
**Update rekordbox together with my files** on (Settings > Integrations), DJ HQ
adds the tracks it moves into the collection and updates the tracks whose files
it renames, converts or restores (the file's path, type, size and format). It
writes only while rekordbox is closed, after a backup of the database. It never
removes a track, and playlists, cue points and grids stay. Issues and PRs
welcome.

## License

MIT, see [LICENSE](LICENSE).
