/** A playlist source: where a library's tracks come from (docs/arch/core.md "Track ids and sources").
 *  `Library.source` names one; absent means SoundCloud. */
import type { Playlist } from "../core";
import type { TrackId } from "../trackid";

export type SourceId = "soundcloud" | "youtube" | "tidal" | "apple";

/** what one read of a playlist link gives: the snapshot, how many tracks the service would not hand out, and
 *  the ids the link lists (handed out or not) */
export interface PlaylistRead {
  playlist: Playlist;
  unreadable: number;
  ids: TrackId[];
  /** SoundCloud's private-playlist query (a source with no such thing leaves it out) */
  via?: string;
}

export interface Recognised {
  /** what names the playlist whatever the spelling of the link (core.playlistKey) */
  key: string;
  /** the link as DJ HQ keeps it */
  url: string;
}

/** what the slow half of a read gives (`PlaylistSource.list`): everything the service said, as it is, with the login's
 *  epoch the read began under. Immutable: merge() turns it into rows and asks nothing. */
export interface Listed {
  readonly source: SourceId;
  /** the link as DJ HQ keeps it */
  readonly url: string;
}

export interface PlaylistSource {
  id: SourceId;
  /** Is this link a playlist of this source? No network. null: not its link. A link that is its own but can't be
   *  read (a YouTube mix) throws the error code that says why. */
  recognise(url: string): Recognised | null;
  /** Is this a link on one of this service's hosts, whatever it points at (a playlist or not)? No network. */
  isLink(url: string): boolean;
  /** Can anything be read now? Throws the error code that says why not (no login, login ended …). A source that
   *  needs nothing leaves it out. Asks no network. */
  ready?(): void;
  /** may a track or playlist link of this source go into a click handler or a document (nothing else does) */
  linkOk(url: string): boolean;
  /** Read the playlist behind a link. `prev` is the snapshot it replaces: its first-seen times are kept (none at all
   *  is a first read). */
  read(url: string, prev: Playlist | null): Promise<PlaylistRead>;
  /** A source with a slow read splits it: `list` asks the service (it may take minutes; nothing in DJ HQ waits for it)
   *  and gives an immutable result; `merge` is synchronous, asks nothing and turns it into the playlist, as `read`
   *  does (`read` is both). Without them the source's read runs as one piece. */
  list?(url: string): Promise<Listed>;
  merge?(listed: Listed, prev: Playlist | null): PlaylistRead;
}

/** a pasted link as a full one: an address copied without its https:// gets it */
export const withScheme = (raw: string): string => {
  const s = String(raw || "").trim();
  return !s || /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : "https://" + s;
};
