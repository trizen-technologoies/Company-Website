/**
 * Temporary winter look: snowfall, the pile along the bottom of the screen with
 * its snowballs and snowman, snow on the footer wordmark, and the logo wearing
 * a Santa hat.
 *
 * Set `enabled` to false to remove all of it at once. Each part also switches
 * itself off in the visitor's browser at its end time, with no deploy needed.
 */
export const WINTER = {
  enabled: true,
  /** Snow: through 14 February 2027, India time. */
  endsAt: "2027-02-15T00:00:00+05:30",
  /** Hat logo: through 6 January 2027, India time. */
  hatEndsAt: "2027-01-07T00:00:00+05:30",
} as const;
