import { useSyncExternalStore } from "react";
import { WINTER } from "@/lib/winter";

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
