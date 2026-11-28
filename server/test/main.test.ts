import { expect, test } from "bun:test";
import { join } from "node:path";
import { start } from "../src/main.ts";
import { auth, TEST_KEY } from "./helpers/keys.ts";

const FAKE = join(import.meta.dir, "../../tests/fake-claude/claude");
const env = () => ({ ...process.env, PORT: "0", FC_ACCESS_KEY: TEST_KEY, CLAUDE_PATH: FAKE, FC_SELF_HOSTS: "localhost,does-not-resolve.invalid" });
const ctx = { pageUrl: "https://example.com/p", pageTitle: "Example", checkedAt: "2026-11-28T14:03:00+06:00" };

test("start() serves the whole flow over HTTP: health, a check with its event stream, the body limit", async () => {
  const app = await start(env(), { claudeExtraEnv: { FAKE_CLAUDE_FIXTURE: "success", FAKE_CLAUDE_STEP_MS: "0" } });
  try {
    const base = `http://127.0.0.1:${app.server.port}`;
    expect(app.proxy.port).toBeGreaterThan(0);
    expect((await fetch(`${base}/health`)).status).toBe(401);
    expect(await (await fetch(`${base}/health`, { headers: auth() })).json()).toEqual({ ok: true, claude: "ready" });

    const res = await fetch(`${base}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ kind: "text", text: "Russia is the largest country by area.", ...ctx }),
    });
    expect(res.status).toBe(202);
    const { checkId } = (await res.json()) as { checkId: string };
    const events = await (await fetch(`${base}/checks/${checkId}/events`, { headers: auth() })).text();
    expect(events).toStartWith("event: progress\n");
    expect(events).toContain("event: result\n");

    const big = await fetch(`${base}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: "x".repeat(9 * 1024 * 1024),
    }).catch(() => null);
    expect(big === null || big.status === 413).toBe(true);
  } finally {
    await app.stop();
  }
});

// Smoke test: the entry point really starts when run as a program.
test("bun server/src/main.ts starts and logs its port, never the key", async () => {
  const proc = Bun.spawn(["bun", "server/src/main.ts"], { env: env(), stdout: "pipe", stderr: "pipe" });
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
  expect(await proc.exited).toBe(1);
  expect(await new Response(proc.stderr).text()).toContain("FC_ACCESS_KEY");
});

test("a check that finds Claude Code signed out makes the next /health say so at once (#31)", async () => {
  const extra: Record<string, string> = { FAKE_CLAUDE_STEP_MS: "0", FAKE_CLAUDE_FIXTURE: "signed-out" };
  const app = await start(env(), { claudeExtraEnv: extra });
  try {
    const base = `http://127.0.0.1:${app.server.port}`;
    expect(await (await fetch(`${base}/health`, { headers: auth() })).json()).toEqual({ ok: true, claude: "ready" });
    extra.FAKE_CLAUDE_AUTH = "signed_out"; // the sign-in expires
    const res = await fetch(`${base}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ kind: "text", text: "Russia is the largest country by area.", ...ctx }),
    });
    const { checkId } = (await res.json()) as { checkId: string };
    const events = await (await fetch(`${base}/checks/${checkId}/events`, { headers: auth() })).text();
    expect(events).toContain('"code":"claude_signed_out"');
    expect(await (await fetch(`${base}/health`, { headers: auth() })).json()).toEqual({ ok: true, claude: "signed_out" });
  } finally {
    await app.stop();
  }
});

test("a sign-out a check ran into sticks, even if auth status still says logged in, until the credentials change or a check works (QA #20 b)", async () => {
  const { mkdtempSync, writeFileSync, utimesSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const cfg = mkdtempSync(`${tmpdir()}/claude-cfg-`);
  const creds = `${cfg}/.credentials.json`;
  writeFileSync(creds, "{}");
  const extra: Record<string, string> = { FAKE_CLAUDE_STEP_MS: "0", FAKE_CLAUDE_FIXTURE: "signed-out" };
  const app = await start({ ...env(), FC_CLAUDE_CONFIG_DIR: cfg }, { claudeExtraEnv: extra });
  const base = `http://127.0.0.1:${app.server.port}`;
  const health = async () => ((await (await fetch(`${base}/health`, { headers: auth() })).json()) as { claude: string }).claude;
  const runCheck = async () => {
    const res = await fetch(`${base}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body: JSON.stringify({ kind: "text", text: "Russia is the largest country by area.", ...ctx }),
    });
    const { checkId } = (await res.json()) as { checkId: string };
    return (await fetch(`${base}/checks/${checkId}/events`, { headers: auth() })).text();
  };
  try {
    expect(await health()).toBe("ready"); // auth status says logged in (FAKE_CLAUDE_AUTH unset)
    expect(await runCheck()).toContain('"code":"claude_signed_out"');
    expect(await health()).toBe("signed_out"); // sticky, although auth status still says logged in
    expect(await health()).toBe("signed_out");
    utimesSync(creds, new Date(), new Date(Date.now() + 5000)); // Owner renews the sign-in
    expect(await health()).toBe("ready");

    expect(await runCheck()).toContain('"code":"claude_signed_out"');
    expect(await health()).toBe("signed_out");
    extra.FAKE_CLAUDE_FIXTURE = "success"; // a later check works
    expect(await runCheck()).toContain("event: result");
    expect(await health()).toBe("ready");
  } finally {
    await app.stop();
  }
});

test("a 5 MB image check over a real socket is accepted and parsed quickly (SWE Two's CI freeze report)", async () => {
  const app = await start(env(), { claudeExtraEnv: { FAKE_CLAUDE_FIXTURE: "slow", FAKE_CLAUDE_STEP_MS: "0" } });
  try {
    const bytes = new Uint8Array(5 * 1024 * 1024);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (let i = 8; i < bytes.length; i++) bytes[i] = (i * 31) & 255;
    const body = JSON.stringify({ kind: "image", image: { mediaType: "image/png", dataBase64: Buffer.from(bytes).toString("base64") }, ...ctx });
    const t0 = performance.now();
    const res = await fetch(`http://127.0.0.1:${app.server.port}/checks`, {
      method: "POST",
      headers: { ...auth(), "content-type": "application/json" },
      body,
    });
    const ms = performance.now() - t0;
    console.log(`5 MB image POST: ${res.status} in ${ms.toFixed(0)} ms (body ${(body.length / 1e6).toFixed(1)} MB)`);
    expect(res.status).toBe(202);
    const { checkId } = (await res.json()) as { checkId: string };
    await fetch(`http://127.0.0.1:${app.server.port}/checks/${checkId}/cancel`, { method: "POST", headers: auth() });
  } finally {
    await app.stop();
  }
}, 20000);
