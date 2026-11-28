import { describe, expect, test } from "bun:test";
import { initialCard, previewOf } from "../lib/cards.js";
import { MESSAGES } from "../lib/messages.js";
import { MENU_IMAGE, MENU_ITEMS, MENU_TEXT, pendingCheckFromClick } from "../lib/menus.js";

describe("menu items (#1, #2)", () => {
  test("text item shows only on a selection, image item only on an image", () => {
    expect(MENU_ITEMS).toEqual([
      { id: MENU_TEXT, title: "Fact Check", contexts: ["selection"] },
      { id: MENU_IMAGE, title: "Fact Check image", contexts: ["image"] },
    ]);
  });
});

describe("pendingCheckFromClick", () => {
  const tab = { url: "https://news.example/a", title: "A page", windowId: 1 };

  test("text click", () => {
    const c = pendingCheckFromClick({ menuItemId: MENU_TEXT, selectionText: "Russia is big", pageUrl: "https://news.example/a" }, tab);
    expect(c).toMatchObject({ kind: "text", text: "Russia is big", pageUrl: "https://news.example/a", pageTitle: "A page" });
    expect(c.id).toMatch(/^local-/);
  });

  test("image click", () => {
    const c = pendingCheckFromClick({ menuItemId: MENU_IMAGE, srcUrl: "https://cdn.example/x.png" }, tab);
    expect(c).toMatchObject({ kind: "image", srcUrl: "https://cdn.example/x.png", pageUrl: tab.url, pageTitle: "A page" });
  });

  test("missing fields default to empty strings", () => {
    expect(pendingCheckFromClick({ menuItemId: MENU_TEXT }, undefined)).toMatchObject({ text: "", pageUrl: "", pageTitle: "" });
    expect(pendingCheckFromClick({ menuItemId: MENU_IMAGE }, undefined)).toMatchObject({ srcUrl: "" });
  });

  test("ids are unique", () => {
    const a = pendingCheckFromClick({ menuItemId: MENU_TEXT }, tab);
    const b = pendingCheckFromClick({ menuItemId: MENU_TEXT }, tab);
    expect(a.id).not.toBe(b.id);
  });

  test("someone else's menu id → null", () => {
    expect(pendingCheckFromClick({ menuItemId: "other" }, tab)).toBeNull();
  });
});

describe("cards", () => {
  const ok = { serverUrl: "https://a.example", accessKey: "k" };

  test("previews collapse whitespace and truncate", () => {
    expect(previewOf({ kind: "text", text: "  a \n\n b  " })).toBe("a b");
    const long = previewOf({ kind: "text", text: "x".repeat(500) });
    expect(long.length).toBe(140);
    expect(long.endsWith("…")).toBe(true);
    expect(previewOf({ kind: "image" })).toBe("Image");
    expect(previewOf({ kind: "text" })).toBe("");
  });

  test("configured → Checking… card (#3)", () => {
    expect(initialCard({ id: "x", kind: "text", text: "hello" }, ok)).toEqual({
      id: "x",
      kind: "text",
      preview: "hello",
      state: "checking",
      message: MESSAGES.checking,
      steps: [],
    });
  });

  test("not configured → setup message with a Settings link (#26)", () => {
    const card = initialCard({ id: "x", kind: "image" }, { serverUrl: "", accessKey: "" });
    expect(card).toMatchObject({ state: "error", message: "Set up the server address and access key in Settings", settingsLink: true });
  });
});
