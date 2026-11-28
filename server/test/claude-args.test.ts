import { expect, test } from "bun:test";
import { claudeArgs } from "../src/claude-args.ts";
import { claudeEnv } from "../src/claude-env.ts";

test("the exact flags from the spike, the system prompt last, nothing else in argv", () => {
  const args = claudeArgs("RULES");
  expect(args).toEqual([
    "-p", "--output-format", "stream-json", "--verbose", "--model", "sonnet",
    "--restricted", "--safe-mode",
    "--tools", "WebSearch,WebFetch,Read", "--allowedTools", "WebSearch,WebFetch,Read",
    "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands",
    "--no-session-persistence", "--no-chrome", "--permission-mode", "dontAsk", "--permission-prompts", "none",
    "--append-system-prompt", "RULES",
  ]);
});

test("claudeEnv routes everything through the proxy, with no bypass list and no access key", () => {
  const env = claudeEnv(
    { claudeConfigDir: "/c" },
    { PATH: "/bin", FC_ACCESS_KEY: "k", NO_PROXY: "localhost", no_proxy: "127.0.0.1", HTTPS_PROXY: "http://other", ALL_PROXY: "x" },
    "http://127.0.0.1:9",
  );
  expect(env).toEqual({
    PATH: "/bin",
    CLAUDE_CONFIG_DIR: "/c",
    HTTPS_PROXY: "http://127.0.0.1:9",
    HTTP_PROXY: "http://127.0.0.1:9",
    https_proxy: "http://127.0.0.1:9",
    http_proxy: "http://127.0.0.1:9",
    ALL_PROXY: "http://127.0.0.1:9",
    all_proxy: "http://127.0.0.1:9",
  });
});

test("claudeEnv is an allowlist: unknown variables, including any future secret, never reach Claude Code", () => {
  const env = claudeEnv(
    { claudeConfigDir: "/c" },
    { PATH: "/bin", HOME: "/h", LANG: "C.UTF-8", TZ: "UTC", SOME_NEW_SECRET: "s", ISOMUX_APP_TOKEN: "t", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "o" },
  );
  expect(env).toEqual({ PATH: "/bin", HOME: "/h", LANG: "C.UTF-8", TZ: "UTC", CLAUDE_CONFIG_DIR: "/c" });
});
