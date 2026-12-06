/* Where the app's own updates come from, and the order the feeds are asked in (no Electron here, so
   scripts/test-updater.js can drive it with a stub updater).
   DJ HQ moved from GitHub Banneh/playlist-app to Banneh/dj-hq. During the move every release is
   published to both repos (release.yml mirrors it), and a check asks dj-hq first; when that fails
   (network error, 404, no release yet, no latest*.yml) the same check asks playlist-app. To drop the
   fallback once the move is over, set LEGACY_FEED to null. */

export interface GithubFeed { provider: "github"; owner: string; repo: string }
export interface GenericFeed { provider: "generic"; url: string }
export type Feed = GithubFeed | GenericFeed;

export const PRIMARY_FEED: GithubFeed = { provider: "github", owner: "Banneh", repo: "dj-hq" };
/** the repo DJ HQ ≤ 3.8.0 was released from; null = no fallback */
export const LEGACY_FEED: GithubFeed | null = { provider: "github", owner: "Banneh", repo: "playlist-app" };

/** the feeds one check asks, in order. A DJHQ_UPDATE_FEED override (a generic feed for testing) is
 *  the only one: a test build never falls back to GitHub. */
export function feedsFor(override?: string): Feed[] {
  if (override) return [{ provider: "generic", url: override }];
  return LEGACY_FEED ? [PRIMARY_FEED, LEGACY_FEED] : [PRIMARY_FEED];
}

export function feedName(f: Feed): string {
  return f.provider === "github" ? `github ${f.owner}/${f.repo}` : `generic ${f.url}`;
}

/** the part of electron-updater's AppUpdater a check needs */
export interface FeedUpdater {
  setFeedURL(options: any): void;
  checkForUpdates(): Promise<any>;
}

export interface FeedHooks {
  /** true while a failure would still be followed by another feed: the updater's "error" event
   *  must then not reach the UI */
  quiet(on: boolean): void;
  log(msg: string): void;
}

/** One update check: each feed in turn until one answers (an answer is "newer version" or "up to
 *  date"; only a thrown error moves on). Resolves with the feed that answered and the updater's
 *  result, rejects with the last feed's error. */
export async function checkFeeds(au: FeedUpdater, feeds: Feed[], hooks: FeedHooks): Promise<{ feed: Feed; result: any }> {
  let last: unknown = new Error("no update feed");
  for (let i = 0; i < feeds.length; i++) {
    const feed = feeds[i], more = i < feeds.length - 1;
    hooks.quiet(more);
    try {
      au.setFeedURL(feed);
      const result = await au.checkForUpdates();
      const v = result?.updateInfo?.version;
      hooks.log(`[update] checked ${feedName(feed)}${i ? " (fallback)" : ""}${v ? `: latest ${v}` : ""}`);
      return { feed, result };
    } catch (e) {
      last = e;
      hooks.log(`[update] ${feedName(feed)} failed: ${String((e as any)?.message || e).slice(0, 200)}${more ? "; trying the next feed" : ""}`);
    } finally {
      hooks.quiet(false);
    }
  }
  throw last;
}
