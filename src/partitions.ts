/** Session partitions the app owns. The addon gets the SoundCloud one through its host. */

/** The app's own SoundCloud session (Discover, the player view, `sc.token()`). */
export const SC_PARTITION = "persist:soundcloud";

/** The window where the TIDAL login happens: a session of its own, in memory only (no `persist:`), emptied after every
 *  login. Nothing of it is kept, and it shares no cookie with the SoundCloud session. */
export const TIDAL_PARTITION = "tidal-login";
