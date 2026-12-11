/**
 * The one clock the whole app reads.
 *
 * Live mode uses real time. Sample mode anchors the clock to the time the
 * samples were captured, so "last 24 hours" panels are populated by the
 * sample data instead of showing nothing, and the UI can say plainly that
 * it is showing a moment in the past.
 */
export interface Clock {
  readonly mode: 'live' | 'anchored';
  /** Set when anchored: the instant "now" is pinned to. */
  readonly anchor: Date | null;
  now(): Date;
}

export function liveClock(): Clock {
  return { mode: 'live', anchor: null, now: () => new Date() };
}

/**
 * An anchored clock still advances, so countdowns and animations move, but
 * from the anchor instead of from real time.
 */
export function anchoredClock(anchor: Date, startedAt: Date = new Date()): Clock {
  const offset = anchor.getTime() - startedAt.getTime();
  return { mode: 'anchored', anchor, now: () => new Date(Date.now() + offset) };
}
