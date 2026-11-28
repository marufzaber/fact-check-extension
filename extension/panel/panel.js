// Side panel. All state lives in this page: closing the panel forgets every card
// and drops every event stream, so the server cancels running checks (#22).

import { initialCard } from "../lib/cards.js";
import { MESSAGES } from "../lib/messages.js";
import { buildCheckRequest } from "../lib/request.js";
import { runCheck } from "../lib/run.js";
import { loadSettings } from "../lib/settings.js";
import { progressText } from "../lib/view.js";
import { renderChecking, renderMessage, renderResult } from "./render.js";

const cardsEl = document.getElementById("cards");
const emptyEl = document.getElementById("empty");
const running = new Set(); // AbortControllers of running checks

document.getElementById("open-settings").addEventListener("click", openSettings);

function openSettings(event) {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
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
  const el = document.createElement("article");
  el.dataset.cardId = card.id;
  cardsEl.prepend(el); // newest on top (#20)
  if (card.state !== "checking") {
    renderMessage(el, card, { state: card.state, message: card.message, settingsLink: card.settingsLink, onSettings: openSettings });
    return;
  }

  const ctrl = new AbortController();
  running.add(ctrl);
  renderChecking(el, card, { step: "", onCancel: () => ctrl.abort(), cancelLabel: MESSAGES.cancel });
  const stepEl = () => el.querySelector(".step");

  try {
    const req = await buildCheckRequest(check);
    if (ctrl.signal.aborted) return renderMessage(el, card, { state: "cancelled", message: MESSAGES.cancelled });
    if (!req.ok) return renderMessage(el, card, { state: "error", message: req.message }); // nothing sent (#4–#6)

    const out = await runCheck({
      settings,
      body: req.body,
      signal: ctrl.signal,
      onProgress: (p) => {
        const s = stepEl();
        if (s) s.textContent = progressText(p); // #7
      },
    });
    if (out.state === "done") renderResult(el, card, out.view);
    else if (out.state === "cancelled") renderMessage(el, card, { state: "cancelled", message: MESSAGES.cancelled });
    else renderMessage(el, card, { state: "error", message: out.message });
  } finally {
    running.delete(ctrl);
  }
}

// Closing the panel: drop every stream now (the page going away does too).
addEventListener("pagehide", () => {
  for (const ctrl of running) ctrl.abort();
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "checks-pending") return;
  windowId.then((id) => id === msg.windowId && takePending());
});

takePending();
