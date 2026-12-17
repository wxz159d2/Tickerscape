// One wind for everything: grass, cloak, hair and petals read the same gust.

export const GUST_SECONDS = 7;

/**
 * The gust enters from the left edge and crosses the 1600 px wide picture in
 * about three seconds. Returns its centre, or a place far outside.
 */
export function gustFront(event: number): number {
  return event < 0 ? -9999 : -350 + event * 620;
}

/** 0..1 extra wind at picture column `x`. The shader repeats this formula. */
export function gustAt(x: number, front: number): number {
  const d = (x - front) / (x > front ? 160 : 620);
  return Math.exp(-d * d);
}
