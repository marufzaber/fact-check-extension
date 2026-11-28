// Side panel. State lives only in this page, so closing the panel forgets every
// card (SPEC #22).

import { initialCard } from "../lib/cards.js";
import { loadSettings } from "../lib/settings.js";

const cardsEl = document.getElementById("cards");
const emptyEl = document.getElementById("empty");

document.getElementById("open-settings").addEventListener("click", openSettings);

function openSettings(event) {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
}

function render(card) {
  const el = document.createElement("article");
  el.className = `card ${card.state}`;
  el.dataset.cardId = card.id;

  const preview = document.createElement("p");
  preview.className = "preview";
  preview.textContent = card.preview;

  const status = document.createElement("p");
  status.className = "status";
  status.textContent = card.message;

  el.append(preview, status);
  if (card.settingsLink) {
    const link = document.createElement("a");
    link.href = "#";
    link.textContent = "Open Settings";
    link.addEventListener("click", openSettings);
    el.append(link);
  }
  return el;
}

const windowId = chrome.windows.getCurrent().then((w) => w.id);

async function takePending() {
  const checks = await chrome.runtime.sendMessage({ type: "take-pending", windowId: await windowId });
  if (!Array.isArray(checks) || checks.length === 0) return;
  const settings = await loadSettings(chrome.storage.local);
  for (const check of checks) {
    cardsEl.prepend(render(initialCard(check, settings))); // newest on top
  }
  emptyEl.hidden = true;
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "checks-pending") return;
  windowId.then((id) => id === msg.windowId && takePending());
});

takePending();
