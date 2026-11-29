import { describe, expect, test } from "bun:test";
import { defaultSelfHosts, describeVariant, loadConfig, officeHostOf, signInHint } from "../src/config.ts";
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
      selfHosts: [], // no ISOMUX_APP_URL: only the interface addresses are blocked (main.ts)
      warmIdleMs: 300_000,
      variant: { model: "sonnet", replaceSystemPrompt: false },
    });
  });

  test("FC_WARM_IDLE_MS: a positive number of ms, or 0 to start every check cold", () => {
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_WARM_IDLE_MS: "0" }).warmIdleMs).toBe(0);
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_WARM_IDLE_MS: "60000" }).warmIdleMs).toBe(60_000);
    for (const v of ["-1", "x", "1.5"]) expect(() => loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_WARM_IDLE_MS: v })).toThrow("FC_WARM_IDLE_MS");
  });

  test("FC_BENCH_* pick a speed variant; unset is today's behaviour", () => {
    const c = loadConfig({
      FC_ACCESS_KEY: TEST_KEY,
      FC_BENCH_MODEL: "haiku",
      FC_BENCH_EFFORT: "low",
      FC_BENCH_SYSTEM_PROMPT: "replace",
    });
    expect(c.variant).toEqual({ model: "haiku", effort: "low", replaceSystemPrompt: true });
    expect(describeVariant(c.variant)).toBe("model=haiku effort=low system_prompt=replace");
    const d = loadConfig({ FC_ACCESS_KEY: TEST_KEY, FC_BENCH_MODEL: "", FC_BENCH_SYSTEM_PROMPT: "append" });
    expect(describeVariant(d.variant)).toBe("model=sonnet effort=default system_prompt=append");
  });

  test("FC_BENCH_* reject anything outside their lists", () => {
    for (const [k, v] of [
      ["FC_BENCH_MODEL", "opus"],
      ["FC_BENCH_MODEL", "claude-sonnet-5-5 --dangerously-skip-permissions"],
      ["FC_BENCH_EFFORT", "none"],
      ["FC_BENCH_SYSTEM_PROMPT", "drop"],
    ] as const) {
      expect(() => loadConfig({ FC_ACCESS_KEY: TEST_KEY, [k]: v })).toThrow(k);
    }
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

  test("self hosts default to the app's own name and its office's, from ISOMUX_APP_URL (generic setup)", () => {
    const app = "https://fact-check.ai-bangla-techno-song.isomux.app";
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, ISOMUX_APP_URL: app }).selfHosts).toEqual([
      "fact-check.ai-bangla-techno-song.isomux.app",
      "ai-bangla-techno-song.isomux.app",
    ]);
    expect(defaultSelfHosts({ ISOMUX_APP_URL: "https://Fc.Other-Office.isomux.app/" })).toEqual(["fc.other-office.isomux.app", "other-office.isomux.app"]);
    // FC_OFFICE_HOST overrides the derived office; FC_SELF_HOSTS overrides everything.
    expect(defaultSelfHosts({ ISOMUX_APP_URL: app, FC_OFFICE_HOST: " Mine.example " })).toEqual(["fact-check.ai-bangla-techno-song.isomux.app", "mine.example"]);
    expect(defaultSelfHosts({ FC_OFFICE_HOST: "mine.example" })).toEqual(["mine.example"]);
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, ISOMUX_APP_URL: app, FC_SELF_HOSTS: "x.test" }).selfHosts).toEqual(["x.test"]);
    expect(loadConfig({ FC_ACCESS_KEY: TEST_KEY, ISOMUX_APP_URL: app, FC_SELF_HOSTS: "" }).selfHosts).toEqual([]);
    // Nothing usable: no names, and no crash.
    for (const u of [undefined, "", "not a url", "http://localhost:21000"]) expect(defaultSelfHosts({ ISOMUX_APP_URL: u })).toEqual(u === "http://localhost:21000" ? ["localhost"] : []);
  });

  test("signInHint: silent when the sign-in is there, otherwise points at the Office-wide card and FC_CLAUDE_CONFIG_DIR", () => {
    expect(signInHint("/home/x/.claude", (p) => p === "/home/x/.claude/.credentials.json")).toBeNull();
    const hint = signInHint("/home/x/.claude", () => false);
    expect(hint).toContain("no Claude sign-in in /home/x/.claude");
    expect(hint).toContain("Office-wide card");
    expect(hint).toContain("FC_CLAUDE_CONFIG_DIR");
  });

  test("officeHostOf drops the app's own label, and only from a name of 3+ labels", () => {
    expect(officeHostOf("fact-check.o.isomux.app")).toBe("o.isomux.app");
    expect(officeHostOf("isomux.app")).toBe("");
    expect(officeHostOf("")).toBe("");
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
