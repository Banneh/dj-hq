/* Data for the group dsc (Discover and Likes): the answers of the SoundCloud routes and the Likes list.
 * Nothing here reaches the network: every /api/sc/* route is answered by a handler built from these. */
"use strict";
const { art } = require("../../profiles");

/** a track from outside the sample playlist, and one of it */
const OUTSIDE = { id: 900101, url: "https://soundcloud.com/rook-finch/velvet-hours", title: "Velvet Hours", user: "Rook & Finch", dur: 363, art: art("RF", 232) };
const OWN = { id: 900003, url: "https://soundcloud.com/velour-static/sirens-over-lisbon-club-edit", title: "Sirens Over Lisbon (Club Edit)", user: "Velour Static", dur: 425, art: art("VS", 198) };
/** two likes that are on no playlist (the Likes list offers Add for them) */
const LIKED_ONLY = [
  { id: 900201, url: "https://soundcloud.com/oriel-haze/low-tide-signal", title: "Low Tide Signal", user: "Oriel Haze", dur: "4:47", art: art("OH", 150) },
  { id: 900202, url: "https://soundcloud.com/nova-pulse/night-bus-home", title: "Night Bus Home", user: "Nova Pulse", dur: "6:52", art: art("NP", 262) },
];

const ME = { username: "djyou", avatar: "" };
const now = (t, inPl, extra) => ({ playing: true, url: t.url, title: t.title, artist: t.user, in_playlist: inPl, liked: false, pos: 84, track: { ...t }, ...extra });
/** the answer of POST /api/sc/status: signed in, can add; `o` changes any field */
const status = (o = {}) => ({ available: true, signed_in: true, me: ME, can: { ok: true, likes: false }, captcha: false,
  url: "https://soundcloud.com/discover", now: null, start: null, ...o });
const signedOut = () => status({ signed_in: false, me: null, can: null });

/** the rows of a Likes answer, built from the playlist rows the page holds (`rows`, the page's DATA.tracks,
 *  and `playlist`, its title). Picked by property, never by a title: rows that have a file (one lossy when
 *  there is one), rows that are missing (those with links first), the cases of a stress profile
 *  (`extraIds`), and two likes that are on no playlist. `mode`: "mixed", "allHave" or "noneHave" (the two
 *  lists of the states whose filter shows nothing). */
function likesAnswer({ rows, playlist, extraIds = [], mode = "mixed" }) {
  const have = rows.filter((r) => r.have && r.path && r.file_disp);
  const miss = rows.filter((r) => !r.have && !r.na);
  const byId = (id) => rows.find((r) => String(r.id) === String(id));
  const pick = [];
  const add = (r) => { if (r && !pick.includes(r)) pick.push(r); };
  if (mode === "allHave") have.slice(0, 5).forEach(add);
  else if (mode === "noneHave") miss.slice(0, 6).forEach(add);
  else {
    have.slice(0, 3).forEach(add); add(have.find((r) => r.lossy));
    miss.filter((r) => r.links && r.links.length).slice(0, 5).forEach(add);
    miss.filter((r) => !r.links || !r.links.length).slice(0, 2).forEach(add);
    extraIds.map(byId).forEach(add);
  }
  const out = pick.slice(0, 16).map((r) => ({
    n: 0, id: r.id, title: r.title, artist: r.artist, user: r.user, dur: r.dur, url: r.url, art: r.art, links: r.links || [],
    have: mode !== "noneHave" && r.have && r.path ? { lib: playlist, file: r.file_disp, path: r.path, lossy: !!r.lossy, score: r.score != null && r.score < 0.995 ? r.score : null } : null,
    in_playlist: [playlist], in_active: true }));
  if (mode === "mixed") {
    // a like on another playlist, and likes on none (Add shows for those)
    if (out.length) out[out.length - 1] = { ...out[out.length - 1], in_playlist: ["Warehouse Sets"], in_active: false };
    for (const t of LIKED_ONLY) out.push({ n: 0, id: t.id, title: t.title, artist: t.user, user: t.user, dur: t.dur, url: t.url, art: t.art,
      links: [], have: null, in_playlist: [], in_active: false });
  }
  out.forEach((r, i) => { r.n = i + 1; });
  const nHave = out.filter((r) => r.have).length;
  return { user: ME, fetched_at: 0, total: out.length, have: nHave, missing: out.length - nHave, likes_lib: false, tracks: out };
}
const EMPTY_LIKES = { user: ME, fetched_at: 0, total: 0, have: 0, missing: 0, likes_lib: false, tracks: [] };

module.exports = { OUTSIDE, OWN, LIKED_ONLY, ME, now, status, signedOut, likesAnswer, EMPTY_LIKES };
