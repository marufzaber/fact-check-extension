import { expect, test } from "bun:test";

// Smoke test: the entry point really starts and serves.
test("main.ts starts a server that answers", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const proc = Bun.spawn(["bun", "server/src/main.ts"], {
    env: { ...process.env, PORT: String(port) },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    let res: Response | undefined;
    for (let i = 0; i < 50 && !res; i++) {
      res = await fetch(`http://127.0.0.1:${port}/nope`).catch(() => undefined);
      if (!res) await Bun.sleep(100);
    }
    expect(res?.status).toBe(404);
  } finally {
    proc.kill();
    await proc.exited;
  }
});
