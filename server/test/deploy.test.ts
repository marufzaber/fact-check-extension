import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");

test("deploy/run.sh starts the server the way the Isomux app does (only PORT and ISOMUX_APP_DATA_DIR set)", async () => {
  const data = mkdtempSync(join(tmpdir(), "run-sh-"));
  const proc = Bun.spawn(["sh", "deploy/run.sh"], {
    cwd: ROOT,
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
    expect(out).toContain(`access key from new key file ${join(data, "access-key")}`);
  } finally {
    proc.kill();
    await proc.exited;
  }
});

test("setup-caddy.sh installs exactly deploy/factcheck.caddy (comments aside)", () => {
  const strip = (s: string) =>
    s
      .split("\n")
      .filter((l) => l.trim() !== "" && !l.trim().startsWith("#"))
      .join("\n");
  const script = readFileSync(join(ROOT, "deploy/setup-caddy.sh"), "utf8");
  const embedded = script.slice(script.indexOf("<<'CADDY'\n") + 10, script.indexOf("\nCADDY\n"));
  expect(strip(embedded)).toBe(strip(readFileSync(join(ROOT, "deploy/factcheck.caddy"), "utf8")));
  // The guide's safety steps stay in the script.
  for (const s of ["caddy validate", "undo", "systemctl is-active", "/root/Caddyfile.before-factcheck"]) expect(script).toContain(s);
});
