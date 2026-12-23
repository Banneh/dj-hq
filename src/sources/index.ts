/** The registry of playlist sources. SoundCloud is the one a library without `source` has. */
import { soundcloud } from "./soundcloud";
import { youtube } from "./youtube";
import type { PlaylistSource, SourceId } from "./types";

export type { PlaylistSource, SourceId, PlaylistRead, Recognised } from "./types";

export const SOURCES: Record<SourceId, PlaylistSource> = { soundcloud, youtube };

/** the source of a library (absent: SoundCloud) */
export const sourceOf = (lib: { source?: string } | null | undefined): PlaylistSource => SOURCES[lib?.source === "youtube" ? "youtube" : "soundcloud"];

/** the source a link belongs to when it is not SoundCloud's: its key and link, null for any other link */
export function recogniseOther(url: string): { source: PlaylistSource; key: string; url: string } | null {
  const r = youtube.recognise(url);
  return r ? { source: youtube, ...r } : null;
}
