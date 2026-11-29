import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// server/deploy.sh against a throwaway origin repo. Each commit carries health.json,
// which a stub /health serves from the deploy folder, so a commit can be "broken".
const SCRIPT = join(import.meta.dir, "../deploy.sh");
const root = mkdtempSync(join(tmpdir(), "deploy-test-"));
const origin = join(root, "origin.git");
const work = join(root, "work");
const dir = join(root, "deploy");
const keyFile = join(root, "key");
const sh = (cmd: string, cwd = root) => {
  const r = Bun.spawnSync(["sh", "-c", cmd], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
};
const READY = '{"ok":true,"claude":"ready"}';
const shas: Record<string, string> = {};
let stub: ReturnType<typeof Bun.serve>;
let alwaysDown = false;
let appInfo: object | null = null; // what the stub Isomux apps API says about the app

beforeAll(() => {
  writeFileSync(keyFile, "k".repeat(43));
  sh(`git init -q --bare ${origin} && git init -q -b main ${work} && git -C ${work} remote add origin ${origin}`);
  const commit = (name: string, health: string) => {
    writeFileSync(join(work, "health.json"), health);
    writeFileSync(join(work, "version"), name);
    sh(`git add -A && git -c user.email=t@t -c user.name=t commit -q -m ${name}`, work);
    shas[name] = sh("git rev-parse HEAD", work);
  };
  commit("A", READY);
  commit("B", READY);
  commit("C", '{"ok":true,"claude":"signed_out"}'); // a release whose health check fails
  sh(`git push -q origin main`, work);
  sh(`git checkout -q -b feature && echo x > x && git add x && git -c user.email=t@t -c user.name=t commit -q -m X && git push -q origin feature`, work);
  shas.X = sh("git rev-parse HEAD", work);
  sh(`git clone -q ${origin} ${dir} && git -C ${dir} checkout -q -B deploy ${shas.A}`);
  stub = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const { pathname } = new URL(req.url);
      if (pathname === "/public") return new Response("", { status: 401 });
      if (pathname === "/apps/fact-check/restart") return new Response("", { status: req.method === "POST" && req.headers.get("authorization") === `Bearer ${"t".repeat(40)}` ? 200 : 401 });
      if (pathname === "/apps/fact-check") return appInfo === null ? new Response("", { status: 404 }) : Response.json(appInfo);
      if (pathname === "/restart") return new Response("", { status: req.headers.get("authorization") === `Bearer ${"t".repeat(40)}` ? 200 : 401 });
      if (alwaysDown) return new Response("down", { status: 502 });
      if (req.headers.get("authorization") !== `Bearer ${"k".repeat(43)}`) return new Response("", { status: 401 });
      return new Response(await Bun.file(join(dir, "health.json")).text());
    },
  });
});
afterAll(() => {
  stub.stop(true);
  rmSync(root, { recursive: true, force: true });
});

// Async: the stub /health lives in this process, so the event loop must keep running.
async function deploy(sha: string, env: Record<string, string> = {}) {
  const r = Bun.spawn(["bash", SCRIPT, sha], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: root,
      FC_DEPLOY_DIR: dir,
      FC_KEY_FILE: keyFile,
      FC_HEALTH_URL: `http://127.0.0.1:${stub.port}/health`,
      FC_PUBLIC_URL: `http://127.0.0.1:${stub.port}/public`,
      FC_HEALTH_TRIES: "2",
      FC_HEALTH_SLEEP: "0.1",
      FC_RESTART_CMD: "true",
      FC_RESTART_URL: `http://127.0.0.1:${stub.port}/restart`, // never the real Isomux API
      FC_APPS_API: `http://127.0.0.1:${stub.port}/apps`,
      FC_INSTALL_CMD: "true",
      FC_CI_CMD: "exit 0",
      FC_CI_RETRY_SLEEP: "0",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(r.stdout).text(), new Response(r.stderr).text(), r.exited]);
  return { code, out: out + err, head: sh(`git -C ${dir} rev-parse HEAD`) };
}

// Each test runs the real script (git, a stub install, health tries), which is slow on a
// busy box. A test killed at bun's 5 s default would leave its lock held by children and
// fail the tests after it (QA flake report), so give every test room.
setDefaultTimeout(20_000);

describe("server/deploy.sh (#38)", () => {
  test("refuses anything that isn't a green commit on main", async () => {
    expect(await deploy("main")).toMatchObject({ code: 1, head: shas.A });
    expect(await deploy("f".repeat(40))).toMatchObject({ code: 1, head: shas.A });
    const notMain = await deploy(shas.X as string);
    expect(notMain).toMatchObject({ code: 1, head: shas.A });
    expect(notMain.out).toContain("not on main");
    const red = await deploy(shas.B as string, { FC_CI_CMD: "exit 1" });
    expect(red).toMatchObject({ code: 1, head: shas.A });
    expect(red.out).toContain("CI is not green");
  });

  test("CI that turns green on a second look is deployed; still red after 3 looks is refused", async () => {
    const n = join(root, "ci-calls");
    const looks = () => (Bun.spawnSync(["sh", "-c", `cat ${n} 2>/dev/null | wc -l`]).stdout.toString().trim());
    // Red on the first look, green on the second (the API trailing the webhook).
    sh(`rm -f ${n}`);
    const late = await deploy(shas.B as string, { FC_CI_CMD: `echo x >> ${n}; [ $(wc -l < ${n}) -ge 2 ]` });
    expect(late).toMatchObject({ code: 0, head: shas.B });
    expect(looks()).toBe("2");
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    sh(`rm -f ${n}`);
    const red = await deploy(shas.B as string, { FC_CI_CMD: `echo x >> ${n}; exit 1` });
    expect(red).toMatchObject({ code: 1, head: shas.A });
    expect(red.out).toContain("refused: CI is not green"); // not some other exit 1 (QA nit on #67)
    expect(looks()).toBe("3");
  });

  test("deploys a newer green commit and checks the public address", async () => {
    const r = await deploy(shas.B as string);
    expect(r).toMatchObject({ code: 0, head: shas.B });
    expect(r.out).toContain("claude: ready");
    expect(r.out).not.toContain("warning");
    expect((await deploy(shas.B as string)).out).toContain("already running");
    expect(await deploy(shas.A as string)).toMatchObject({ code: 0, head: shas.B }); // older: skipped
  });

  test("a release that fails its health check is rolled back (exit 2)", async () => {
    const r = await deploy(shas.C as string);
    expect(r).toMatchObject({ code: 2, head: shas.B });
    expect(r.out).toContain("ROLLING BACK");
    expect(r.out).toContain("NOT deployed");
  });

  test("if the previous version is unhealthy too, it says so (exit 3)", async () => {
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    alwaysDown = true;
    try {
      const r = await deploy(shas.B as string);
      expect(r.code).toBe(3);
      expect(r.head).toBe(shas.A as string);
      expect(r.out).toContain("ROLLBACK FAILED");
    } finally {
      alwaysDown = false;
    }
  });

  test("a failed install or app restart is rolled back too (exit 2, QA #34)", async () => {
    // Each fails only while B is checked out, so the rollback to A succeeds.
    const onB = `[ "$(cat ${join(dir, "version")})" != B ]`;
    for (const [env, msg] of [
      [{ FC_INSTALL_CMD: onB }, "install failed"],
      [{ FC_RESTART_CMD: onB }, "app restart failed"],
    ] as const) {
      sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
      const r = await deploy(shas.B as string, env);
      expect(r).toMatchObject({ code: 2, head: shas.A });
      expect(r.out).toContain(msg);
      expect(r.out).toContain("NOT deployed");
    }
    // If the previous version can't be installed either, that's exit 3.
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    expect((await deploy(shas.B as string, { FC_INSTALL_CMD: "exit 7" })).code).toBe(3);
    sh(`git -C ${dir} checkout -q -B deploy ${shas.B}`);
  });

  test("the access key and the Isomux token never reach curl's argv", async () => {
    // A curl shim first on PATH records every argument list, then runs the real curl.
    const bin = join(root, "bin");
    const argv = join(root, "curl-argv");
    const real = sh("command -v curl");
    sh(`mkdir -p ${bin} && printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> ${argv}\nexec ${real} "$@"\n' > ${bin}/curl && chmod +x ${bin}/curl`);
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    const r = await deploy(shas.B as string, {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      FC_RESTART_CMD: "",
      ISOMUX_AGENT_TOKEN: "t".repeat(40),
    });
    expect(r).toMatchObject({ code: 0, head: shas.B }); // both tokens reached the stub on stdin
    const args = await Bun.file(argv).text();
    expect(args).toContain("/health");
    expect(args).toContain("/restart");
    expect(args).not.toContain("k".repeat(43));
    expect(args).not.toContain("t".repeat(40));
    expect(r.out).not.toContain("t".repeat(40));
    sh(`git -C ${dir} checkout -q -B deploy ${shas.B}`);
  });

  test("the public address comes from FC_PUBLIC_URL, FC_OFFICE_HOST or the app's Isomux address (generic setup)", async () => {
    const at = async (env: Record<string, string>, info: object | null) => {
      sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
      appInfo = info;
      try {
        const r = await deploy(shas.B as string, env);
        expect(r).toMatchObject({ code: 0, head: shas.B });
        return r.out;
      } finally {
        appInfo = null;
      }
    };
    // The app is https://fact-check.office.invalid → the server's own address is factcheck.office.invalid.
    expect(await at({ FC_PUBLIC_URL: "" }, { name: "fact-check", shortUrl: "https://office.invalid/fact-check", url: "https://fact-check.office.invalid" }))
      .toContain("https://factcheck.office.invalid/health answered 000");
    expect(await at({ FC_PUBLIC_URL: "", FC_OFFICE_HOST: "mine.invalid" }, null)).toContain("https://factcheck.mine.invalid/health answered 000");
    // Unknown: skipped with a warning, and the deploy still counts.
    expect(await at({ FC_PUBLIC_URL: "" }, null)).toContain("public address unknown");
    expect(await at({ FC_PUBLIC_URL: "" }, { url: "https://localhost" })).toContain("public address unknown");
    sh(`git -C ${dir} checkout -q -B deploy ${shas.B}`);
  });

  test("with production defaults (no restart or health URL set) it uses the app's port and restart route from the Isomux API", async () => {
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    const prod = { FC_RESTART_CMD: "", FC_RESTART_URL: "", FC_HEALTH_URL: "", ISOMUX_AGENT_TOKEN: "t".repeat(40) };
    appInfo = { name: "fact-check", port: stub.port, url: "https://fact-check.office.invalid" };
    try {
      expect(await deploy(shas.B as string, prod)).toMatchObject({ code: 0, head: shas.B });
    } finally {
      appInfo = null;
    }
    // No Isomux token (say, a session without one): refuse before touching anything.
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    const noToken = await deploy(shas.B as string, { ...prod, ISOMUX_AGENT_TOKEN: "" });
    expect(noToken).toMatchObject({ code: 1, head: shas.A });
    expect(noToken.out).toContain("ISOMUX_AGENT_TOKEN is not set");
    // App unknown to the API: refuse before touching anything.
    sh(`git -C ${dir} checkout -q -B deploy ${shas.A}`);
    const r = await deploy(shas.B as string, prod);
    expect(r).toMatchObject({ code: 1, head: shas.A });
    expect(r.out).toContain("can't find app 'fact-check'");
    sh(`git -C ${dir} checkout -q -B deploy ${shas.B}`);
  });

  test("a second deploy while one runs is skipped, and the key never appears in the output", async () => {
    const lock = Bun.spawn(["flock", join(dir, ".deploy.lock"), "sleep", "2"]);
    await Bun.sleep(200);
    const r = await deploy(shas.B as string);
    lock.kill();
    await lock.exited;
    expect(r.code).toBe(0);
    expect(r.out).toContain("another deploy is running");
    expect((await deploy(shas.B as string)).out).not.toContain("k".repeat(43));
  });
});
