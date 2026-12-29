/**
 * Rules for returning to the same place in a list (the feed, a profile's posts) after leaving it,
 * for example to open a post. Plain functions; the part that touches the browser is in
 * lib/client/useScrollMemory.ts.
 */

/** A remembered place is used for this long. After that the list opens at the top again. */
export const KEEP_MS = 30 * 60_000;
/** Trying to reach the remembered place stops after this many frames (about a second and a half). */
export const RESTORE_FRAMES = 90;
/** The place counts as reached once it has held for this many frames in a row. */
export const HOLD_FRAMES = 4;

export type Place = { y: number; at: number };

/**
 * Where to scroll when a list appears again, or null to leave the page where it is.
 * `toPart` is true when the address points at one part of the page (the Post button opens
 * the feed at the post box): then that part wins and nothing is restored.
 */
export function restoreTo(saved: Place | undefined, now: number, toPart: boolean): number | null {
  if (toPart || !saved) return null;
  if (!Number.isFinite(saved.y) || saved.y < 1) return null;
  if (now < saved.at || now - saved.at > KEEP_MS) return null;
  return Math.round(saved.y);
}

/**
 * True while it is worth another frame: either the page is not there yet (photos still loading make
 * it taller), or it is there but has not held long enough (the page change itself scrolls to the top
 * once, just after the list appears).
 */
export function keepTrying(at: number, want: number, tries: number, held: number): boolean {
  if (tries >= RESTORE_FRAMES) return false;
  return Math.abs(at - want) > 2 || held < HOLD_FRAMES;
}

/** Tapping the menu button of the page you are already on goes to its top, as phone apps do. */
export function goesToTop(here: string, href: string): boolean {
  return !href.includes("#") && here === href;
}
