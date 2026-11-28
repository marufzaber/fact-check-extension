import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import { TEST_KEY } from "./helpers/keys.ts";

describe("loadConfig", () => {
  test("defaults", () => {
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, HOME: "/home/x" })).toEqual({
      port: 8787,
      accessKey: TEST_KEY,
      accessKeySource: "FC_ACCESS_KEY",
      claudePath: "claude",
      claudeConfigDir: "/home/x/.claude",
      checkTimeoutMs: 120_000,
      selfHosts: ["ai-bangla-techno-song.isomux.app"],
    });
  });

  test("reads PORT, CLAUDE_PATH and FC_CLAUDE_CONFIG_DIR", () => {
    expect(
      loadConfig({ FC_ACCESS_KEY: TEST_KEY, PORT: "9000", CLAUDE_PATH: "/x/claude", FC_CLAUDE_CONFIG_DIR: "/cfg" }),
    ).toMatchObject({ port: 9000, claudePath: "/x/claude", claudeConfigDir: "/cfg" });
  });

  test("reads FC_CHECK_TIMEOUT_MS and FC_SELF_HOSTS", () => {
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_CHECK_TIMEOUT_MS: "500", FC_SELF_HOSTS: " a.test, ,b.test " })).toMatchObject({
      checkTimeoutMs: 500,
      selfHosts: ["a.test", "b.test"],
    });
    for (const v of ["0", "-5", "1.5", "x"]) {
      expect(() => loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_CHECK_TIMEOUT_MS: v })).toThrow("FC_CHECK_TIMEOUT_MS");
    }
  });

  test("rejects a bad PORT", () => {
    for (const PORT of ["abc", "70000", "-1"]) {
      expect(() => loadConfig({ FC_ACCESS_KEY: TEST_KEY, PORT })).toThrow("PORT");
    }
  });

  test("refuses to start without a long enough access key, without echoing it", () => {
    expect(() => loadConfig({ HOME: "/h" })).toThrow("FC_ACCESS_KEY");
    let message = "";
    try {
      loadConfig({ FC_ACCESS_KEY: "short-secret-value" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("at least 32");
    expect(message).not.toContain("short-secret-value");
  });
});
