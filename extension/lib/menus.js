// Right-click menu items (SPEC #1, #2) and turning a click into a pending check.

export const MENU_TEXT = "fact-check-text";
export const MENU_IMAGE = "fact-check-image";

// Chrome shows a "selection" item only when text is selected, and an "image"
// item only on an image, so neither shows anywhere else (#2).
export const MENU_ITEMS = Object.freeze([
  Object.freeze({ id: MENU_TEXT, title: "Fact Check", contexts: ["selection"] }),
  Object.freeze({ id: MENU_IMAGE, title: "Fact Check image", contexts: ["image"] }),
]);

let counter = 0;
function localId() {
  counter += 1;
  return `local-${Date.now().toString(36)}-${counter}`;
}

/**
 * Turns a contextMenus click into a pending check for the side panel, or null
 * for a menu id that isn't ours. Validation and image download happen later.
 */
export function pendingCheckFromClick(info, tab) {
  const page = { pageUrl: info.pageUrl ?? tab?.url ?? "", pageTitle: tab?.title ?? "" };
  if (info.menuItemId === MENU_TEXT) {
    return { id: localId(), kind: "text", text: info.selectionText ?? "", ...page };
  }
  if (info.menuItemId === MENU_IMAGE) {
    return { id: localId(), kind: "image", srcUrl: info.srcUrl ?? "", ...page };
  }
  return null;
}
