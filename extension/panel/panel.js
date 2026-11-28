// Side panel. State lives only in this page, so closing the panel forgets every
// card (SPEC #22).

import { errorCard, initialCard } from "../lib/cards.js";
import { buildCheckRequest } from "../lib/request.js";
import { loadSettings } from "../lib/settings.js";

const cardsEl = document.getElementById("cards");
const emptyEl = document.getElementById("empty");

document.getElementById("open-settings").addEventListener("click", openSettings);

function openSettings(event) {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
}

function render(card, el = document.createElement("article")) {
  el.replaceChildren();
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
  emptyEl.hidden = true;
  for (const check of checks) start(check, settings);
}

async function start(check, settings) {
  const card = initialCard(check, settings);
  const el = render(card);
  cardsEl.prepend(el); // newest on top
  if (card.state !== "checking") return;
  const req = await buildCheckRequest(check);
  if (!req.ok) {
    render(errorCard(card, req.message), el); // nothing is sent (#4–#6)
    return;
  }
  // T2.3 sends req.body to the server and streams the progress into this card.
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "checks-pending") return;
  windowId.then((id) => id === msg.windowId && takePending());
});

takePending();
