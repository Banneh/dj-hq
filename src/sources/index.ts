/** The registry of playlist sources. SoundCloud is the one a library without `source` has. */
import { soundcloud } from "./soundcloud";
import { youtube } from "./youtube";
import { tidal } from "./tidal";
import { apple } from "./apple";
import type { PlaylistSource, SourceId } from "./types";

export type { PlaylistSource, SourceId, PlaylistRead, Recognised, Listed } from "./types";

export const SOURCES: Record<SourceId, PlaylistSource> = { soundcloud, youtube, tidal, apple };

/** the source of a library (absent: SoundCloud); undefined for a source this version does not know (a newer DJ HQ's) */
export const sourceOf = (lib: { source?: string } | null | undefined): PlaylistSource | undefined => {
  const id = lib?.source || "soundcloud";
  return Object.prototype.hasOwnProperty.call(SOURCES, id) ? SOURCES[id as SourceId] : undefined;
};

/** the source a link belongs to when it is not SoundCloud's: its key and link, null for any other link. A link that is
 *  a source's own but can't be read (a YouTube mix, a TIDAL album) throws the error code that says why. */
export function recogniseOther(url: string): { source: PlaylistSource; key: string; url: string } | null {
  for (const source of Object.values(SOURCES)) {
    if (source.id === "soundcloud") continue;
    const r = source.recognise(url);
    if (r) return { source, ...r };
  }
  return null;
}

/** the non-SoundCloud source whose host this link is on (whatever it points at), else null */
export function otherLinkSource(url: string): PlaylistSource | null {
  for (const source of Object.values(SOURCES)) if (source.id !== "soundcloud" && source.isLink(url)) return source;
  return null;
}
