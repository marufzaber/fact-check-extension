import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOrCreateKeyFile, newAccessKey } from "../src/access-key.ts";
import { loadConfig } from "../src/config.ts";

const dir = mkdtempSync(join(tmpdir(), "key-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("newAccessKey: 256 random bits as 43 base64url characters, different every time", () => {
  const a = newAccessKey();
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(newAccessKey()).not.toBe(a);
});

test("the key file is created once with mode 600 (and its folder 700), then reused", () => {
  const path = join(dir, "data", "access-key");
  const first = loadOrCreateKeyFile(path);
  expect(first.created).toBe(true);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(statSync(join(dir, "data")).mode & 0o777).toBe(0o700);
  expect(readFileSync(path, "utf8")).toBe(`${first.key}\n`);
  const again = loadOrCreateKeyFile(path);
  expect(again).toEqual({ key: first.key, created: false });
});

test("a key file readable by others is locked down to 600", () => {
  const path = join(dir, "loose-key");
  writeFileSync(path, "x".repeat(40));
  chmodSync(path, 0o644);
  expect(loadOrCreateKeyFile(path).key).toBe("x".repeat(40));
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("loadConfig: FC_ACCESS_KEY wins; otherwise the key file in ISOMUX_APP_DATA_DIR or FC_ACCESS_KEY_FILE", () => {
  const data = join(dir, "app-data");
  const c = loadConfig({ ISOMUX_APP_DATA_DIR: data });
  expect(c.accessKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(c.accessKeySource).toBe(`new key file ${join(data, "access-key")}`);
  expect(loadConfig({ ISOMUX_APP_DATA_DIR: data }).accessKeySource).toBe(`key file ${join(data, "access-key")}`);
  expect(loadConfig({ ISOMUX_APP_DATA_DIR: data }).accessKey).toBe(c.accessKey);
  const override = "o".repeat(40);
  expect(loadConfig({ ISOMUX_APP_DATA_DIR: data, FC_ACCESS_KEY: override })).toMatchObject({ accessKey: override, accessKeySource: "FC_ACCESS_KEY" });
  const other = join(dir, "elsewhere", "key");
  expect(loadConfig({ FC_ACCESS_KEY_FILE: other }).accessKeySource).toBe(`new key file ${other}`);
  const short = join(dir, "short-key");
  writeFileSync(short, "too-short\n", { mode: 0o600 });
  expect(() => loadConfig({ FC_ACCESS_KEY_FILE: short })).toThrow("at least 32");
});

test("the entry point with only ISOMUX_APP_DATA_DIR makes a key, logs where it is, never the key", async () => {
  const data = join(dir, "entry-data");
  const proc = Bun.spawn(["bun", "server/src/main.ts"], {
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", PORT: "0", ISOMUX_APP_DATA_DIR: data, FC_SELF_HOSTS: "localhost" },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    const reader = proc.stdout.getReader();
    let out = "";
    while (!/port \d+/.test(out)) {
      const { value, done } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
    }
    const key = readFileSync(join(data, "access-key"), "utf8").trim();
    expect(out).toContain(`access key from new key file ${join(data, "access-key")}`);
    expect(out).not.toContain(key);
    const port = out.match(/port (\d+)/)?.[1];
    expect((await fetch(`http://127.0.0.1:${port}/nope`, { headers: { Authorization: `Bearer ${key}` } })).status).toBe(404);
  } finally {
    proc.kill();
    await proc.exited;
  }
});
