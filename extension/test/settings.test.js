import { describe, expect, test } from "bun:test";
import { MESSAGES } from "../lib/messages.js";
import {
  isConfigured,
  loadSettings,
  normalizeServerUrl,
  IMAGE_ORIGINS,
  originPattern,
  saveRequestOrigins,
  saveSettings,
  SETTINGS_KEYS,
  validateSettings,
} from "../lib/settings.js";

function memoryArea() {
  const data = {};
  return {
    data,
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    async set(items) {
      Object.assign(data, items);
    },
  };
}

describe("normalizeServerUrl", () => {
  test.each([
    ["https://fc.example.com", "https://fc.example.com"],
    ["  https://fc.example.com/  ", "https://fc.example.com"],
    ["https://FC.Example.com:8443/", "https://fc.example.com:8443"],
    ["https://factcheck.ai-bangla-techno-song.isomux.app", "https://factcheck.ai-bangla-techno-song.isomux.app"],
    ["http://localhost:8787", "http://localhost:8787"],
    ["http://127.0.0.1:8787/", "http://127.0.0.1:8787"],
  ])("accepts %p", (input, url) => {
    expect(normalizeServerUrl(input)).toEqual({ ok: true, url });
  });

  test.each([
    [""],
    [undefined],
    ["   "],
    ["fc.example.com"],
    ["http://fc.example.com"],
    ["ftp://fc.example.com"],
    ["https://user:pw@fc.example.com"],
    ["https://fc.example.com/?x=1"],
    ["https://fc.example.com/#frag"],
    ["https://fc.example.com/?"],
    ["https://fc.example.com/api"],
    ["https://fc.example.com//"],
    ["http://[::1]:8787"],
    ["javascript:alert(1)"],
  ])("rejects %p", (input) => {
    expect(normalizeServerUrl(input)).toEqual({ ok: false, error: MESSAGES.invalidAddress });
  });
});

test("originPattern covers only the server's origin", () => {
  expect(originPattern("https://fc.example.com")).toBe("https://fc.example.com/*");
  expect(originPattern("http://localhost:8787")).toBe("http://localhost:8787/*");
});

describe("validateSettings", () => {
  test("cleans both values", () => {
    expect(validateSettings({ serverUrl: "https://a.example/ ", accessKey: "  k1 " })).toEqual({
      ok: true,
      settings: { serverUrl: "https://a.example", accessKey: "k1" },
    });
  });
  test("bad address comes first", () => {
    expect(validateSettings({ serverUrl: "nope", accessKey: "" })).toEqual({ ok: false, error: MESSAGES.invalidAddress });
  });
  test("missing key", () => {
    expect(validateSettings({ serverUrl: "https://a.example", accessKey: "  " })).toEqual({ ok: false, error: MESSAGES.missingKey });
    expect(validateSettings({ serverUrl: "https://a.example" })).toEqual({ ok: false, error: MESSAGES.missingKey });
  });
});

test("isConfigured needs both values", () => {
  expect(isConfigured({ serverUrl: "https://a", accessKey: "k" })).toBe(true);
  expect(isConfigured({ serverUrl: "https://a", accessKey: "" })).toBe(false);
  expect(isConfigured({ serverUrl: "", accessKey: "k" })).toBe(false);
  expect(isConfigured(null)).toBe(false);
});

describe("storage", () => {
  test("empty storage loads blanks", async () => {
    expect(await loadSettings(memoryArea())).toEqual({ serverUrl: "", accessKey: "" });
  });
  test("saves and loads exactly the two settings (#27)", async () => {
    const area = memoryArea();
    await saveSettings(area, { serverUrl: "https://a.example", accessKey: "k1", extra: "dropped" });
    expect(Object.keys(area.data).sort()).toEqual([...SETTINGS_KEYS].sort());
    expect(await loadSettings(area)).toEqual({ serverUrl: "https://a.example", accessKey: "k1" });
  });
});

test("Save asks for the server and image downloads in one request", () => {
  expect(saveRequestOrigins("https://fc.example.com/api")).toEqual(["https://fc.example.com/*", ...IMAGE_ORIGINS]);
  expect(IMAGE_ORIGINS).toEqual(["https://*/*", "http://*/*"]);
});
