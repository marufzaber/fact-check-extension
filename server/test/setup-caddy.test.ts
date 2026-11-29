import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// deploy/setup-caddy.sh's argument handling and office-host detection, in dry-run mode
// (prints the rendered block, changes nothing). Root-only steps aren't run here.
setDefaultTimeout(20_000);
const SCRIPT = join(import.meta.dir, "../../deploy/setup-caddy.sh");
const root = mkdtempSync(join(tmpdir(), "setup-caddy-test-"));
let fcServer: ReturnType<typeof Bun.serve>; // answers /health with 401, like ours
let otherServer: ReturnType<typeof Bun.serve>; // something else on the port
let freePort = 0;

const sh = (cmd: string) => {
  const r = Bun.spawnSync(["sh", "-c", cmd], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr.toString()}`);
};
/** A self-signed certificate for the given DNS names, like the box's wildcard one. */
function cert(name: string, dns: string[]): string {
  const file = join(root, `${name}.pem`);
  const san = dns.map((d) => `DNS:${d}`).join(",");
  sh(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${join(root, `${name}.key`)} -out ${file} -days 1 -subj /CN=${dns[0]} -addext subjectAltName=${san} 2>/dev/null`);
  return file;
}
function caddyfile(name: string, body: string): string {
  const dir = join(root, name);
  sh(`mkdir -p ${dir}`);
  writeFileSync(join(dir, "Caddyfile"), body);
  return dir;
}

beforeAll(() => {
  fcServer = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("", { status: 401 }) });
  otherServer = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("hello") });
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
  freePort = s.port as number;
  s.stop(true);
});
afterAll(() => {
  fcServer.stop(true);
  otherServer.stop(true);
  rmSync(root, { recursive: true, force: true });
});

async function setup(args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawn(["bash", SCRIPT, ...args], {
    env: {
      PATH: process.env.PATH ?? "",
      FC_SETUP_DRY_RUN: "1",
      FC_CERT: join(root, "no-cert.pem"),
      FC_CADDY_DIR: join(root, "no-caddy"),
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text(), r.exited]);
  return { code, out, err };
}

describe("deploy/setup-caddy.sh <app port> [office host]", () => {
  test("renders the template with the port and factcheck.<office host>, and prints the address", async () => {
    const r = await setup([String(fcServer.port), "Office.Example.test"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("factcheck.office.example.test {");
    expect(r.out).toContain("http://factcheck.office.example.test {");
    expect(r.out).toContain(`reverse_proxy 127.0.0.1:${fcServer.port} {`);
    expect(r.out).toContain("header_up X-Forwarded-For {remote_host}");
    expect(r.out).not.toMatch(/FC_HOST|APP_PORT/);
    expect(r.out.trim().split("\n").at(-1)).toBe("ADDRESS: https://factcheck.office.example.test");
  });

  test("a missing, extra or bad port is refused with usage (exit 2)", async () => {
    const none = await setup([]);
    expect(none.code).toBe(2);
    expect(none.err).toContain("usage: bash setup-caddy.sh <app port> [office host]");
    expect((await setup(["1", "a.test", "extra"])).code).toBe(2);
    for (const p of ["abc", "0", "65536", "-1", "21000x"]) {
      const r = await setup([p, "office.test"]);
      expect(r.code).toBe(2);
      expect(r.err).toContain("not a port number");
    }
  });

  test("refuses when nothing answers on the port, or something that isn't our server does", async () => {
    const dead = await setup([String(freePort), "office.test"]);
    expect(dead.code).toBe(2);
    expect(dead.err).toContain(`nothing answers on 127.0.0.1:${freePort}/health`);
    const other = await setup([String(otherServer.port), "office.test"]);
    expect(other.code).toBe(2);
    expect(other.err).toContain("answered 200, not 401");
    expect(dead.out + other.out).not.toContain("ADDRESS");
  });

  test("a bad office host is refused", async () => {
    for (const h of ["office", "-x.test", "a b.test", "x.test;rm -rf /", "*.office.test", "office.test/"]) {
      const r = await setup([String(fcServer.port), h]);
      expect(r.code).toBe(2);
      expect(r.err).toContain("is not a host name");
    }
  });

  test("detects the office host from the wildcard certificate", async () => {
    const r = await setup([String(fcServer.port)], { FC_CERT: cert("one", ["My-Office.isomux.test", "*.My-Office.isomux.test"]) });
    expect(r.code).toBe(0);
    expect(r.out).toContain("ADDRESS: https://factcheck.my-office.isomux.test");
  });

  test("falls back to the Caddyfile's wildcard site when the certificate can't be read", async () => {
    const dir = caddyfile("caddy-one", "office.isomux.test {\n\treverse_proxy 127.0.0.1:4000\n}\n*.office.isomux.test {\n\ttls x y\n}\nimport /etc/caddy/factcheck.caddy\n");
    const r = await setup([String(fcServer.port)], { FC_CADDY_DIR: dir });
    expect(r.code).toBe(0);
    expect(r.out).toContain("ADDRESS: https://factcheck.office.isomux.test");
  });

  test("several wildcard names, or none, ask for the host instead of guessing", async () => {
    const two = await setup([String(fcServer.port)], { FC_CERT: cert("two", ["*.a.test", "*.b.test"]) });
    expect(two.code).toBe(2);
    expect(two.err).toContain("several: a.test b.test");
    const none = await setup([String(fcServer.port)], { FC_CADDY_DIR: caddyfile("caddy-none", "example.test {\n}\n") });
    expect(none.code).toBe(2);
    expect(none.err).toContain(`bash setup-caddy.sh ${fcServer.port} <office host>`);
    // An explicit host wins over detection.
    expect((await setup([String(fcServer.port), "mine.test"], { FC_CERT: cert("three", ["*.a.test", "*.b.test"]) })).out).toContain("ADDRESS: https://factcheck.mine.test");
  });

  test("outside dry-run mode it refuses to touch Caddy unless root", async () => {
    if (process.getuid?.() === 0) return; // CI and agents never run as root
    const r = await setup([String(fcServer.port), "office.test"], { FC_SETUP_DRY_RUN: "" });
    expect(r.code).toBe(1);
    expect(r.err).toContain("run this as root");
  });
});
