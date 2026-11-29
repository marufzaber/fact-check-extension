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

test("setup-caddy.sh renders deploy/factcheck.caddy itself (no embedded copy) and keeps its safety steps", () => {
  const script = readFileSync(join(ROOT, "deploy/setup-caddy.sh"), "utf8");
  const template = readFileSync(join(ROOT, "deploy/factcheck.caddy"), "utf8");
  // One source of truth: the block comes from the template (setup-caddy.test.ts checks the rendering).
  expect(script).not.toContain("<<'CADDY'");
  expect(script).toContain('TEMPLATE=${FC_TEMPLATE:-$HERE/factcheck.caddy}');
  for (const p of ["FC_HOST {", "http://FC_HOST {", "reverse_proxy 127.0.0.1:APP_PORT {", "header_up X-Forwarded-For {remote_host}"]) expect(template).toContain(p);
  // The guide's safety steps stay in the script.
  for (const s of ['"$CADDY" validate', "restore", '"$SYSTEMCTL" is-active', "CADDY=${FC_CADDY_CMD:-caddy}", "SYSTEMCTL=${FC_SYSTEMCTL_CMD:-systemctl}", "Caddyfile.before-factcheck", "BACKUP_DIR=${FC_BACKUP_DIR:-/root}"]) {
    expect(script).toContain(s);
  }
});
