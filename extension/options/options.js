// Settings page (SPEC #24): save the server address and access key, and test
// the connection. Only these two values are stored (SPEC #27).

import { testConnection } from "../lib/health.js";
import { MESSAGES } from "../lib/messages.js";
import { loadSettings, originPattern, saveSettings, validateSettings } from "../lib/settings.js";

const form = document.getElementById("form");
const urlInput = document.getElementById("serverUrl");
const keyInput = document.getElementById("accessKey");
const statusEl = document.getElementById("status");
const allowBtn = document.getElementById("allow");

function show(message, kind) {
  statusEl.textContent = message;
  statusEl.className = kind ?? "";
  allowBtn.hidden = true;
}

// The permission message never shows without a way to act on it.
function showNeedsPermission() {
  show(MESSAGES.permissionDenied, "fail");
  allowBtn.hidden = false;
}

// Asks Chrome for access to this one server only. Must be called straight from
// the click, before anything async, because permission requests need a user gesture.
function requestAccess(serverUrl) {
  return chrome.permissions.request({ origins: [originPattern(serverUrl)] });
}

function readForm() {
  return validateSettings({ serverUrl: urlInput.value, accessKey: keyInput.value });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const v = readForm();
  if (!v.ok) return show(v.error, "fail");
  // Nothing async before the request, so the click still counts as a user gesture.
  const granted = await requestAccess(v.settings.serverUrl);
  // Save either way; without access, offer "Allow" instead of failing silently.
  await saveSettings(chrome.storage.local, v.settings);
  urlInput.value = v.settings.serverUrl;
  if (granted) show(MESSAGES.saved, "ok");
  else showNeedsPermission();
});

document.getElementById("test").addEventListener("click", async () => {
  const v = readForm();
  if (!v.ok) return show(v.error, "fail");
  const granted = await requestAccess(v.settings.serverUrl);
  if (!granted) return showNeedsPermission();
  show(MESSAGES.testing);
  const result = await testConnection(v.settings);
  show(result.message, result.ok ? "ok" : "fail");
});

allowBtn.addEventListener("click", async () => {
  const v = readForm();
  if (!v.ok) return show(v.error, "fail");
  if (await requestAccess(v.settings.serverUrl)) show("");
  else showNeedsPermission();
});

loadSettings(chrome.storage.local).then((s) => {
  urlInput.value = s.serverUrl;
  keyInput.value = s.accessKey;
});
