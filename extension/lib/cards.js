// Card view models for the side panel.

import { MESSAGES } from "./messages.js";
import { isConfigured } from "./settings.js";

const PREVIEW_CHARS = 140;

export function previewOf(check) {
  if (check.kind === "image") return "Image";
  const text = String(check.text ?? "").replace(/\s+/g, " ").trim();
  return text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS - 1) + "…" : text;
}

/** The first state of a new card (SPEC #3, #26). */
export function initialCard(check, settings) {
  const base = { id: check.id, kind: check.kind, preview: previewOf(check) };
  if (!isConfigured(settings)) {
    return errorCard(base, MESSAGES.setupNeeded, { settingsLink: true });
  }
  return { ...base, state: "checking", message: MESSAGES.checking, steps: [] };
}

/** A card that ended with a message instead of a result. */
export function errorCard(card, message, extra = {}) {
  return { id: card.id, kind: card.kind, preview: card.preview, state: "error", message, ...extra };
}
