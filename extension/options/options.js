// Settings page (SPEC #24): save the server address and access key, and test
// the connection. Only these two values are stored (SPEC #27).

import { testConnection } from "../lib/health.js";
import { MESSAGES } from "../lib/messages.js";
import { loadSettings, originPattern, saveRequestOrigins, saveSettings, validateSettings } from "../lib/settings.js";

const form = document.getElementById("form");
const urlInput = document.getElementById("serverUrl");
const keyInput = document.getElementById("accessKey");
const statusEl = document.getElementById("status");
const allowBtn = document.getElementById("allow");
document.getElementById("image-access-note").textContent = MESSAGES.imageAccessNote;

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
  // One prompt for the server and image downloads. Nothing async before it, so
  // the click still counts as a user gesture. Declining still saves; images
  // then download only from hosts that allow it, else show the #6 message.
  await chrome.permissions.request({ origins: saveRequestOrigins(v.settings.serverUrl) });
  await saveSettings(chrome.storage.local, v.settings);
  urlInput.value = v.settings.serverUrl;
  const serverOk = await chrome.permissions.contains({ origins: [originPattern(v.settings.serverUrl)] });
  if (serverOk) show(MESSAGES.saved, "ok");
  else showNeedsPermission(); // "Allow" asks for the server only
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
