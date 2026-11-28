// Settings: the server address and the access key, kept in chrome.storage.local
// and nothing else (SPEC #27). The storage area is injected so this module can be
// unit-tested without Chrome.

import { MESSAGES } from "./messages.js";

export const SETTINGS_KEYS = Object.freeze(["serverUrl", "accessKey"]);

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Validates and normalises a server address typed by the user: an origin with
 * no path (a trailing "/" is dropped). HTTPS only, so the key is never sent
 * unencrypted, except plain HTTP to localhost (the dev mock; it never leaves
 * this computer).
 * @returns {{ok: true, url: string} | {ok: false, error: string}}
 */
export function normalizeServerUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, error: MESSAGES.invalidAddress };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: MESSAGES.invalidAddress };
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  const okScheme = url.protocol === "https:" || (url.protocol === "http:" && isLocal);
  const hasPath = url.pathname !== "/";
  if (!okScheme || hasPath || url.username || url.password || url.search || url.hash || raw.endsWith("?") || raw.endsWith("#")) {
    return { ok: false, error: MESSAGES.invalidAddress };
  }
  return { ok: true, url: url.origin };
}

/** The host permission pattern Chrome needs to reach the server. */
export function originPattern(serverUrl) {
  return new URL(serverUrl).origin + "/*";
}

/** Validates the whole form. Returns cleaned values or the first error. */
export function validateSettings({ serverUrl, accessKey }) {
  const addr = normalizeServerUrl(serverUrl);
  if (!addr.ok) return addr;
  const key = String(accessKey ?? "").trim();
  if (!key) return { ok: false, error: MESSAGES.missingKey };
  return { ok: true, settings: { serverUrl: addr.url, accessKey: key } };
}

export function isConfigured(settings) {
  return Boolean(settings && settings.serverUrl && settings.accessKey);
}

/** @param {chrome.storage.StorageArea} area */
export async function loadSettings(area) {
  const got = await area.get([...SETTINGS_KEYS]);
  return { serverUrl: got.serverUrl ?? "", accessKey: got.accessKey ?? "" };
}

/** @param {chrome.storage.StorageArea} area */
export async function saveSettings(area, settings) {
  await area.set({ serverUrl: settings.serverUrl, accessKey: settings.accessKey });
}

// Host access for downloading right-clicked images, which live on any host
// (decision A, docs/PROGRESS.md). Optional: asked once, on Save.
export const IMAGE_ORIGINS = Object.freeze(["https://*/*", "http://*/*"]);

/** What Save asks Chrome for, in one prompt: the server, and image downloads. */
export function saveRequestOrigins(serverUrl) {
  return [originPattern(serverUrl), ...IMAGE_ORIGINS];
}
