/**
 * The visitor's choice about optional visit counting, kept in this browser.
 * Senda sets no advertising or tracking cookies. The only optional thing is the
 * anonymous visit count (Vercel Web Analytics, which itself uses no cookies).
 */
export type CookieChoice = "all" | "needed";

export const CONSENT_KEY = "senda-cookies";
/** Fired on window when the choice changes. */
export const CONSENT_EVENT = "senda:cookies";
/** Fired on window to reopen the notice from a "Cookie settings" button. */
export const OPEN_EVENT = "senda:cookie-settings";

/**
 * Visits are counted until the visitor says "Only needed", because the count stores
 * nothing on their device and cannot identify them. Set this to false to count
 * nothing until the visitor presses "Accept all".
 */
export const COUNT_BEFORE_CHOICE = true;

// Private browsing can refuse storage. The choice then lasts for this visit only.
let remembered: CookieChoice | null = null;

export function parseChoice(v: unknown): CookieChoice | null {
  return v === "all" || v === "needed" ? v : null;
}

export function readChoice(): CookieChoice | null {
  try {
    return parseChoice(localStorage.getItem(CONSENT_KEY)) ?? remembered;
  } catch {
    return remembered;
  }
}

export function saveChoice(choice: CookieChoice) {
  remembered = choice;
  try { localStorage.setItem(CONSENT_KEY, choice); } catch { /* private mode: kept for this visit */ }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: choice }));
}

/** Whether a visit may be counted, given the choice made so far. */
export function countsVisits(choice: CookieChoice | null, beforeChoice = COUNT_BEFORE_CHOICE): boolean {
  if (choice === "needed") return false;
  if (choice === "all") return true;
  return beforeChoice;
}

/** Passes a visit event on, or drops it when the visitor chose "Only needed". */
export function filterVisit<T>(event: T, choice: CookieChoice | null = readChoice()): T | null {
  return countsVisits(choice) ? event : null;
}

export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}
