// #23 against the REAL server: a check that runs over its time limit stops with
// SPEC's message, and Claude Code is stopped. The server runs with a 3 s limit
// (FC_CHECK_TIMEOUT_MS) so the test is quick; server tests check the 120 s default.
// QA, PLAN T3.1. Run with `make e2e`.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { launchExtension, type Harness, type Panel } from "./helpers/extension.ts";
import { startRealServer, waitUntil, type RealServer } from "./helpers/server.ts";

let server: RealServer;
let h: Harness;
let panel: Panel;

beforeAll(async () => {
  server = await startRealServer({ timeoutMs: 3_000 });
  h = await launchExtension();
  panel = await h.openPanel();
  await panel.setSettings(server.url, server.key);
}, 60_000);

afterAll(async () => {
  await h?.close();
  await server?.stop();
});

test("a check over the time limit says so, and Claude Code is stopped (#23)", async () => {
  const card = await panel.checkText("A claim that never finishes checking. fake-fixture:slow");
  await waitUntil(() => server.runs().length === 1, 5_000, "Claude Code to start");
  const pid = server.runs()[0]!.pid;
  await panel.waitForState(card, "error", 8_000);
  expect(await card.locator(".status").textContent()).toBe("This check took too long — try a shorter selection");
  await waitUntil(() => !server.livePids().includes(pid), 5_000, "the Claude Code process to exit");
  expect(h.pageErrors).toEqual([]);
});
