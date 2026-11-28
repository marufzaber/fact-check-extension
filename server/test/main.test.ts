import { expect, test } from "bun:test";
import { start } from "../src/main.ts";
import { auth, TEST_KEY } from "./helpers/keys.ts";
import { stubClaude } from "./helpers/stub-claude.ts";

const env = () => ({ PORT: "0", FC_ACCESS_KEY: TEST_KEY, CLAUDE_PATH: stubClaude(`echo '{"loggedIn":true}'`) });

test("start() serves the app over HTTP on localhost", async () => {
  const server = start(env());
  try {
    const base = `http://127.0.0.1:${server.port}`;
    expect((await fetch(`${base}/health`)).status).toBe(401);
    const ok = await fetch(`${base}/health`, { headers: auth() });
    expect(await ok.json()).toEqual({ ok: true, claude: "ready" });
    // Bodies over 8 MB are refused before they are read.
    const big = await fetch(`${base}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: "x".repeat(9 * 1024 * 1024),
    }).catch(() => null);
    expect(big === null || big.status === 413).toBe(true);
  } finally {
    await server.stop(true);
  }
});

// Smoke test: the entry point really starts when run as a program.
test("bun server/src/main.ts starts and logs its port, never the key", async () => {
  const proc = Bun.spawn(["bun", "server/src/main.ts"], {
    env: { ...process.env, ...env() },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    const reader = proc.stdout.getReader();
    let out = "";
    while (!/port (\d+)/.test(out)) {
      const { value, done } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
    }
    const port = out.match(/port (\d+)/)?.[1];
    expect(port).toBeDefined();
    expect(out).not.toContain(TEST_KEY);
    expect((await fetch(`http://127.0.0.1:${port}/health`, { headers: auth() })).status).toBe(200);
  } finally {
    proc.kill();
    await proc.exited;
  }
});

test("the entry point refuses to start without an access key", async () => {
  const proc = Bun.spawn(["bun", "server/src/main.ts"], {
    env: { ...process.env, PORT: "0", FC_ACCESS_KEY: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await proc.exited).not.toBe(0);
  expect(await new Response(proc.stderr).text()).toContain("FC_ACCESS_KEY");
});
