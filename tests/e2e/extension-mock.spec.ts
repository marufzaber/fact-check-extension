// Extension e2e against the mock server (PLAN T2.3). Run with `make e2e`.
//
// Criteria covered (for tests/ACCEPTANCE.md):
//   live steps then the result in SPEC order ........... #3 (card state), #7, #8
//   more than 5 claims .................................. #10
//   source links ........................................ #18
//   two checks at once .................................. #20
//   Cancel (DOM + cancel request at the mock) ........... #21
//   Cancel during a slow image download (nothing sent) .. #21, #6
//   closing the panel (stream disconnect at the mock) ... #22
//   too short / too long / unreadable image ............. #4, #5, #6 (no POST /checks at the mock)
//   before setup ........................................ #26 (no request at the mock)
// Manual (the harness stubs the real right-click and sidePanel.open): #1, #2, #3's "within 1 s".
// No near-5 MB uploads here (they freeze GitHub's runner); #6's size limit is unit-tested.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { launchExtension, type Harness, type Panel } from "./helpers/extension.ts";
import { startMock } from "./helpers/mock.ts";

let mock: ReturnType<typeof startMock>;
let h: Harness;
let panel: Panel;

const requestsSince = async (n: number) => (await mock.log()).slice(n).filter((e) => e.type === "request");

beforeAll(async () => {
  mock = startMock({ key: "e2e-key" });
  h = await launchExtension();
  panel = await h.openPanel();
  await panel.setSettings(mock.url, mock.key);
}, 60_000);

afterAll(async () => {
  await h?.close();
  await mock?.stop();
});

describe("check cards against the mock", () => {
  test("live steps change, then the result in SPEC order (#3, #7, #8)", async () => {
    const card = await panel.checkText("The Padma Bridge is 6.15 km long");
    expect(await card.locator(".status").textContent()).toBe("Checking…");
    // Record every step text in the page (a MutationObserver, not polling), and stop at ANY
    // final state (done, error, cancelled) or after 15 s, so a failure names what the card
    // showed instead of spinning to bun's timeout and cascading into the next tests.
    const end = await card.evaluate(
      (el) =>
        new Promise<{ state: string; status: string; steps: string[] }>((resolve) => {
          const steps: string[] = [];
          const finish = (state: string) => {
            obs.disconnect();
            clearTimeout(timer);
            resolve({ state, status: el.querySelector(".status")?.textContent ?? "", steps });
          };
          const look = () => {
            const t = el.querySelector(".step")?.textContent ?? "";
            if (t && !steps.includes(t)) steps.push(t);
            const state = ["done", "error", "cancelled"].find((s) => el.classList.contains(s));
            if (state) finish(state);
          };
          const obs = new MutationObserver(look);
          const timer = setTimeout(() => finish("still checking after 15 s"), 15_000);
          obs.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
          look();
        }),
    );
    expect({ state: end.state, status: end.status }).toEqual({ state: "done", status: "" });
    const seen = new Set(end.steps);
    expect([...seen].some((t) => t.startsWith("Searching: ") || t.startsWith("Reading: "))).toBe(true);
    expect(seen.size).toBeGreaterThan(1);

    const order = await card.evaluate((el) => Array.from(el.children, (c) => c.className));
    expect(order).toEqual(["preview", "verdict", "confidence", "explanation", "section", "claims", "section", "sources"]);
    expect(await card.locator(".verdict").textContent()).toBe("✅Correct");
    expect(await card.locator(".confidence").first().textContent()).toBe("Confidence: High");
    // Readable at a glance: Chrome's 75% default for extension pages must not shrink the main text.
    expect(await card.locator(".explanation").evaluate((el) => getComputedStyle(el).fontSize)).toBe("14px");
    const claim = card.locator(".claim").first();
    expect(await claim.locator(".claim-head").textContent()).toBe("✅Correct · High");
    expect(await claim.locator(".summary").textContent()).toBe("The Padma Bridge is 6.15 km long");
    expect(await claim.locator(".reason").textContent()).toBeTruthy();
  });

  test('more than 5 claims: exactly 5 shown and "Checked 5 of 8 claims" (#10)', async () => {
    const card = await panel.checkText("Many claims in one post here [mock:multi]");
    await panel.waitForState(card, "done");
    expect(await card.locator(".claims-line").textContent()).toBe("Checked 5 of 8 claims");
    expect(await card.locator(".claim").count()).toBe(5);
    expect(await card.locator(".claim").nth(4).locator(".label").textContent()).toBe("Not checkable (opinion)");
  });

  test("sources show the site name and open in a new tab (#18)", async () => {
    const card = await panel.checkText("The Padma Bridge is 6.15 km long, again");
    await panel.waitForState(card, "done");
    const links = await card.locator(".source-link").evaluateAll((as) =>
      as.map((a) => ({ href: (a as HTMLAnchorElement).href, target: (a as HTMLAnchorElement).target, rel: (a as HTMLAnchorElement).rel })),
    );
    expect(links.length).toBe(2);
    for (const l of links) {
      expect(l.href).toMatch(/^https:\/\//);
      expect(l).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    }
    expect(await card.locator(".source-meta").first().textContent()).toBe("en.wikipedia.org · 2022-06-25 · Supports");
    const [tab] = await Promise.all([h.ctx.waitForEvent("page"), card.locator(".source-link").first().click()]);
    expect(tab.url()).toBe(links[0]!.href);
    await tab.close();
  });

  test("two checks at once: two cards, newest on top, both finish (#20)", async () => {
    const first = await panel.checkText("First claim of two: Russia is the largest country by area");
    const second = await panel.checkText("Second claim of two: the Padma Bridge is 6.15 km long");
    expect(await first.evaluate((el) => el.classList.contains("checking"))).toBe(true);
    expect(await panel.cards().nth(0).locator(".preview").textContent()).toStartWith("Second claim");
    expect(await panel.cards().nth(1).locator(".preview").textContent()).toStartWith("First claim");
    await panel.waitForState(first, "done");
    await panel.waitForState(second, "done");
  });

  test("Cancel: the card says Cancelled within 3 s and the server gets the cancel (#21)", async () => {
    const card = await panel.checkText("A slow claim that we will cancel [mock:slow]");
    await card.locator(".cancel").waitFor();
    await panel.page.waitForTimeout(300);
    const logAt = (await mock.log()).length;
    const t0 = Date.now();
    await card.locator(".cancel").click();
    await panel.waitForState(card, "cancelled", 3000);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(await card.locator(".status").textContent()).toBe("Cancelled");
    await panel.page.waitForTimeout(300);
    const id = (await mock.checks()).filter((c) => c.scenario === "slow").at(-1)!.id;
    const after = (await mock.log()).slice(logAt);
    expect(after).toContainEqual(expect.objectContaining({ type: "request", method: "POST", path: `/checks/${id}/cancel`, status: 204 }));
    expect((await mock.checks()).find((c) => c.id === id)).toMatchObject({ ended: true, endedWith: "cancelled" });
  });

  test("Cancel during a slow image download: Cancelled within 3 s, nothing sent (#21, #6)", async () => {
    // An image host that never stalls but never finishes: 10 bytes every 50 ms.
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const drip = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(png);
            },
            async pull(c) {
              await Bun.sleep(50);
              c.enqueue(new Uint8Array(10));
            },
          }),
          { headers: { "Content-Type": "image/png" } },
        ),
    });
    try {
      const logAt = (await mock.log()).length;
      const card = await panel.checkImage(`http://127.0.0.1:${drip.port}/meme.png`);
      await card.locator(".cancel").waitFor();
      await panel.page.waitForTimeout(500); // well into the download
      const t0 = Date.now();
      await card.locator(".cancel").click();
      await panel.waitForState(card, "cancelled", 3000);
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(await card.locator(".status").textContent()).toBe("Cancelled");
      expect(await requestsSince(logAt)).toEqual([]);
    } finally {
      drip.stop(true);
    }
  });

  test("too short, too long and unreadable images send nothing (#4, #5, #6)", async () => {
    const logAt = (await mock.log()).length;
    const short = await panel.checkText("too short");
    const long = await panel.checkText("x".repeat(5001));
    const blob = await panel.checkImage("blob:https://news.example/1b2c");
    for (const c of [short, long, blob]) await panel.waitForState(c, "error");
    expect(await short.locator(".status").textContent()).toBe("Select a full sentence or claim to check");
    expect(await long.locator(".status").textContent()).toBe("Selection too long (5,001 / 5,000 characters) — select a smaller part");
    expect(await blob.locator(".status").textContent()).toBe("Can't read this image — try a screenshot");
    await panel.page.waitForTimeout(300);
    expect(await requestsSince(logAt)).toEqual([]);
  });

  test("a check from a page whose address has a query string runs end to end", async () => {
    await panel.waitForState(await panel.checkText("Russia is the largest country by area, from a page"), "done");
  });

  test("closing the panel drops the stream and the server cancels; reopening shows an empty panel (#22)", async () => {
    const card = await panel.checkText("A slow claim left running when the panel closes [mock:slow]");
    await card.locator(".cancel").waitFor();
    await panel.page.waitForTimeout(300);
    const id = (await mock.checks()).filter((c) => c.scenario === "slow").at(-1)!.id;
    await panel.page.close();
    await Bun.sleep(500);
    expect(await mock.log()).toContainEqual(expect.objectContaining({ type: "disconnect", path: `/checks/${id}/events` }));
    expect((await mock.checks()).find((c) => c.id === id)).toMatchObject({ ended: true, endedWith: "cancelled" });

    panel = await h.openPanel();
    expect(await panel.cards().count()).toBe(0);
    expect(await panel.page.locator("#empty").isVisible()).toBe(true);
  });

  test("before setup, a check shows the Settings message and sends nothing (#26)", async () => {
    await panel.clearSettings();
    const logAt = (await mock.log()).length;
    const card = await panel.checkText("Russia is the largest country by area");
    await card.locator(".settings-link").waitFor();
    expect(await card.locator(".status").textContent()).toBe("Set up the server address and access key in Settings");
    expect(await card.locator(".settings-link").textContent()).toBe("Open Settings");
    expect(await requestsSince(logAt)).toEqual([]);
    await panel.setSettings(mock.url, mock.key);
  });

  test("no page errors in the extension", () => {
    expect(h.pageErrors).toEqual([]);
  });
});
