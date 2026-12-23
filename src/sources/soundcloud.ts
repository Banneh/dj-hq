/** SoundCloud as a playlist source: the existing reading and naming in core.ts, behind the interface. The gone-row
 *  handling of a refresh stays in core.fetchPlaylist (it is SoundCloud's own). */
import * as core from "../core";
import { scLinkOk } from "../doccheck";
import type { PlaylistSource } from "./types";

export const soundcloud: PlaylistSource = {
  id: "soundcloud",
  recognise(url) {
    const key = core.scPlaylistKey(url);
    return key ? { key, url: core.normScUrl(url) } : null;
  },
  isLink: (url) => /^(https?:\/\/)?([a-z0-9-]+\.)?soundcloud\.com\//i.test(String(url || "").trim()),
  linkOk: (url) => scLinkOk(url),
  read: (url, prev) => core.readPlaylist(url, prev),
};
