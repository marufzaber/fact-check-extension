// Page context sent with a check (docs/API.md, Q14): only what Claude needs,
// with no query, fragment, login details or email addresses.

export const MAX_PAGE_URL = 2048;
export const MAX_PAGE_TITLE = 300;

// Also catches "%40", the encoded "@" common in URL paths.
const EMAIL = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

export function scrubEmails(text) {
  return String(text ?? "").replace(EMAIL, "[email]");
}

/**
 * http(s): scheme + host + path. Other pages (e.g. file: PDFs): scheme + path.
 * Anything unparseable becomes "".
 */
export function cleanPageUrl(raw) {
  let url;
  try {
    url = new URL(String(raw ?? ""));
  } catch {
    return "";
  }
  const isHttp = url.protocol === "https:" || url.protocol === "http:";
  const base = isHttp ? `${url.protocol}//${url.host}` : url.protocol + (url.href.startsWith(url.protocol + "//") ? "//" : "");
  return scrubEmails(base + url.pathname).slice(0, MAX_PAGE_URL);
}

export function cleanPageTitle(raw) {
  return scrubEmails(raw).slice(0, MAX_PAGE_TITLE);
}
