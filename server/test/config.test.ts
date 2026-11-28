import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  test("defaults", () => {
    expect(loadConfig({})).toEqual({ port: 8787, claudePath: "claude" });
  });

  test("reads PORT and CLAUDE_PATH", () => {
    expect(loadConfig({ PORT: "9000", CLAUDE_PATH: "/x/claude" })).toEqual({
      port: 9000,
      claudePath: "/x/claude",
    });
  });

  test("rejects a bad PORT", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow("PORT");
    expect(() => loadConfig({ PORT: "70000" })).toThrow("PORT");
    expect(() => loadConfig({ PORT: "-1" })).toThrow("PORT");
  });
});
