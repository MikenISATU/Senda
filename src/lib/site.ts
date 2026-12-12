/**
 * Public facts about the site, used for search and share tags.
 * Nothing here is secret. Set NEXT_PUBLIC_SITE_URL to use another public address.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://www.sendastellar.online").replace(/\/+$/, "");
export const SITE_NAME = "Senda";
export const SITE_TITLE = "Senda | Social wallet on Stellar. Send money, share moments.";
export const SITE_DESCRIPTION =
  "Senda is a social wallet on Stellar. Pay friends by username, tip creators, sell posts and hire people safely in one simple app. Try the free preview.";

export const X_HANDLE = "@SendaStellar";
export const X_URL = "https://x.com/SendaStellar";
export const FACEBOOK_URL = "https://www.facebook.com/profile.php?id=61597476959497";
export const GITHUB_URL = "https://github.com/MikenISATU/Senda";
/** Senda's contact address, and a link that opens a new Gmail message to it. */
export const CONTACT_EMAIL = "sendastellar@gmail.com";
export const EMAIL_COMPOSE_URL = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(CONTACT_EMAIL)}`;

/** Signed-in areas. Search engines are asked to stay out of these. */
export const PRIVATE_PATHS = ["/api/", "/home", "/explore", "/wallet", "/messages", "/notifications", "/jobs", "/earn", "/settings", "/admin", "/onboarding", "/u/", "/p/"];
