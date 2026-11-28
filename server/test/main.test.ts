import { expect, test } from "bun:test";
import { start } from "../src/main.ts";

test("start() serves the app on the configured port", async () => {
  const server = start({ PORT: "0" });
  try {
    const res = await fetch(`http://127.0.0.1:${server.port}/nope`);
    expect(res.status).toBe(404);
  } finally {
    await server.stop(true);
  }
});

// Smoke test: the entry point really starts when run as a program.
test("bun server/src/main.ts starts and logs its port", async () => {
  const proc = Bun.spawn(["bun", "server/src/main.ts"], {
    env: { ...process.env, PORT: "0" },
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
    const res = await fetch(`http://127.0.0.1:${port}/nope`);
    expect(res.status).toBe(404);
  } finally {
    proc.kill();
    await proc.exited;
  }
});
