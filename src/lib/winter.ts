import { useSyncExternalStore } from "react";

/**
 * Temporary winter look: snowfall, the pile along the bottom of the screen with
 * its snowballs and snowman, and snow on the footer wordmark.
 *
 * Set `enabled` to false to remove all of it at once. It also switches itself
 * off in the visitor's browser at `endsAt`, with no deploy needed.
 */
export const WINTER = {
  enabled: true,
  endsAt: "2027-02-15T00:00:00+05:30",
} as const;

const inSeason = () => WINTER.enabled && Date.now() < Date.parse(WINTER.endsAt);

const MOTION = "(prefers-reduced-motion: reduce)";
const snowSnapshot = () => inSeason() && !window.matchMedia(MOTION).matches;

function subscribe(cb: () => void) {
  const mq = window.matchMedia(MOTION);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** Whether snow falls: in season, and the visitor hasn't asked for reduced motion. */
export const useSnow = () =>
  useSyncExternalStore(subscribe, snowSnapshot, () => false);
