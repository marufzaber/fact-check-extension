// Service worker: right-click menu items, opening the side panel, and handing
// new checks to the panel of the window they were started in. Holds nothing but
// checks a panel hasn't picked up yet, and drops those after a few seconds.

import { MENU_ITEMS, pendingCheckFromClick } from "./lib/menus.js";
import { createPendingQueue } from "./lib/pending.js";

const pending = createPendingQueue();

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU_ITEMS) chrome.contextMenus.create({ ...item });
  });
});

function onMenuClick(info, tab) {
  const check = pendingCheckFromClick(info, tab);
  if (!check || tab?.windowId === undefined) return; // no window, no panel to show it in
  // sidePanel.open must run inside the user gesture, so call it before anything async.
  const opening = chrome.sidePanel.open({ windowId: tab.windowId });
  pending.add(check, tab.windowId);
  opening.then(
    // If the panel is already open it picks the check up now; otherwise it asks on load.
    () => chrome.runtime.sendMessage({ type: "checks-pending", windowId: tab.windowId }).catch(() => {}),
    () => pending.drop(check.id), // the panel didn't open: don't show this check later
  );
}

chrome.contextMenus.onClicked.addListener(onMenuClick);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (msg?.type === "take-pending" && Number.isInteger(msg.windowId)) {
    reply(pending.take(msg.windowId));
  }
});
