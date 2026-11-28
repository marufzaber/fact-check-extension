import { describe, expect, test } from "bun:test";
import { claudeEnv } from "../src/claude-env.ts";
import { cachedStatus, claudeAuthStatus } from "../src/health.ts";
import { stubClaude } from "./helpers/stub-claude.ts";

const cfg = (claudePath: string) => ({ claudePath, claudeConfigDir: "/cfg/claude" });

describe("claudeAuthStatus", () => {
  test("ready when Claude Code says it is logged in, and it asked with the right command and config dir", async () => {
    const path = stubClaude(
      `[ "$1 $2 $3" = "auth status --json" ] && [ "$CLAUDE_CONFIG_DIR" = /cfg/claude ] && [ -z "$FC_ACCESS_KEY" ] && echo '{"loggedIn":true,"authMethod":"claude.ai"}' && exit 0; exit 3`,
    );
    const prev = process.env.FC_ACCESS_KEY;
    process.env.FC_ACCESS_KEY = "must-not-reach-claude";
    try {
      expect(await claudeAuthStatus(cfg(path))).toBe("ready");
    } finally {
      if (prev === undefined) delete process.env.FC_ACCESS_KEY;
      else process.env.FC_ACCESS_KEY = prev;
    }
  });

  test("signed_out when logged out, on a non-zero exit, on garbage, or when claude is missing", async () => {
    expect(await claudeAuthStatus(cfg(stubClaude(`echo '{"loggedIn":false}'`)))).toBe("signed_out");
    expect(await claudeAuthStatus(cfg(stubClaude(`echo '{"loggedIn":true}'; exit 1`)))).toBe("signed_out");
    expect(await claudeAuthStatus(cfg(stubClaude(`echo 'not json'`)))).toBe("signed_out");
    expect(await claudeAuthStatus(cfg("/nonexistent/claude"))).toBe("signed_out");
  });
});

describe("cachedStatus", () => {
  test("reuses the answer within the TTL", async () => {
    let calls = 0;
    let t = 0;
    const get = cachedStatus(async () => (++calls, "ready" as const), 1000, () => t);
    await get();
    t = 999;
    await get();
    expect(calls).toBe(1);
    t = 1000;
    expect(await get()).toBe("ready");
    expect(calls).toBe(2);
    get.invalidate();
    await get();
    expect(calls).toBe(3);
  });
});

describe("claudeEnv", () => {
  test("sets CLAUDE_CONFIG_DIR and drops the access key", () => {
    const env = claudeEnv({ claudeConfigDir: "/c" }, { FC_ACCESS_KEY: "k", PATH: "/bin", UNSET: undefined });
    expect(env).toEqual({ PATH: "/bin", CLAUDE_CONFIG_DIR: "/c" });
  });
});
