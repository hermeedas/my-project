/**
 * The previous live-feed mock showed fabricated payments, project amounts and
 * transaction events. There is no public activity feed backed by live events
 * yet, so intentionally render nothing rather than imply transactions occurred.
 * Reintroduce only after a privacy-reviewed, authenticated-source API exists.
 */
export function LiveCommunityFeed() {
  return null;
}

export default LiveCommunityFeed;
