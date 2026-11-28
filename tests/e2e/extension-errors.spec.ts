// Extension e2e: each server error shows its SPEC wording on the card (PLAN T2.4).
// Run with `make e2e`.
//
// Criteria covered (for tests/ACCEPTANCE.md):
//   timeout ............................ #23
//   wrong key (card, with Settings) .... #24 (card side)
//   server unreachable within 10 s ..... #29
//   plan limit, with and without time .. #30
//   Claude signed out .................. #31
//   bad model output ................... #32
//   a 4th check while 3 run ............ #33 (nothing sent, at the mock)
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createMockServer } from "../../extension/dev/mock-server.ts";
import { launchExtension, type Harness, type Panel } from "./helpers/extension.ts";
import { startMock } from "./helpers/mock.ts";

let mock: ReturnType<typeof startMock>;
let h: Harness;
let panel: Panel;

const status = async (text: string) => {
  const card = await panel.checkText(text);
  await card.and(panel.page.locator(".error, .done, .cancelled")).waitFor({ timeout: 15_000 });
  return { card, text: await card.locator(".status").textContent() };
};

beforeAll(async () => {
  mock = startMock({ key: "e2e-key", stepMs: 100 });
  h = await launchExtension();
  panel = await h.openPanel();
  await panel.setSettings(mock.url, mock.key);
}, 60_000);

afterAll(async () => {
  await h?.close();
  await mock?.stop();
});

describe("error messages on cards", () => {
  test.each([
    ["timeout", "This check took too long — try a shorter selection"],
    ["plan_limit_no_time", "Your Claude plan limit is reached — try again later"],
    ["signed_out", "The server's Claude sign-in needs renewing"],
    ["bad_model_output", "Something went wrong — try again"],
    ["internal", "Something went wrong — try again"],
  ])("[mock:%s] → %p", async (scenario, message) => {
    expect((await status(`A long enough claim to check [mock:${scenario}]`)).text).toBe(message);
  });

  test("plan limit with a reset time shows it (#30)", async () => {
    expect((await status("A long enough claim to check [mock:plan_limit]")).text).toMatch(
      /^Your Claude plan limit is reached — resets at (\w{3} )?\d{1,2}:\d{2} [AP]M$/,
    );
  });

  test("a 4th check while 3 run says so and sends nothing (#33)", async () => {
    const slow = [];
    try {
      for (let i = 0; i < 3; i++) slow.push(await panel.checkText(`Slow claim number ${i + 1} [mock:slow]`));
      // Wait until all three are really running at the server (streams connected),
      // not just shown: the Cancel button appears before the request is sent.
      const deadline = Date.now() + 10_000;
      while ((await mock.checks()).filter((c) => c.scenario === "slow" && !c.ended && c.subscribers > 0).length < 3) {
        if (Date.now() > deadline) throw new Error("the 3 slow checks never started");
        await Bun.sleep(50);
      }
      const logAt = (await mock.log()).length;
      const { text } = await status("A fourth claim while three are running");
      expect(text).toBe("3 checks are already running — wait for one to finish");
      await panel.page.waitForTimeout(300);
      expect((await mock.log()).slice(logAt).filter((e) => e.type === "request")).toEqual([]);
    } finally {
      for (const c of slow) await c.locator(".cancel").click().catch(() => {});
      for (const c of slow) await panel.waitForState(c, "cancelled").catch(() => {});
    }
  });

  test("wrong key: the card says so and links to Settings", async () => {
    await panel.setSettings(mock.url, "not-the-key");
    const { card, text } = await status("Russia is the largest country by area");
    expect(text).toBe("Wrong access key — check it in Settings");
    expect(await card.locator(".settings-link").textContent()).toBe("Open Settings");
    await panel.setSettings(mock.url, mock.key);
  });

  test("server unreachable → the #29 message within 10 s", async () => {
    const gone = createMockServer({ port: 0 });
    const url = gone.url;
    await gone.stop();
    await panel.setSettings(url, "k");
    const t0 = Date.now();
    expect((await status("Russia is the largest country by area")).text).toBe("Can't reach your fact-check server");
    expect(Date.now() - t0).toBeLessThan(10_000);
    await panel.setSettings(mock.url, mock.key);
  });

  test("no page errors in the extension", () => {
    expect(h.pageErrors).toEqual([]);
  });
});
