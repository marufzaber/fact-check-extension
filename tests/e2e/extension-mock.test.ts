// Extension e2e against the mock server (PLAN T2.3): the real unpacked
// extension in Playwright's Chromium. Run with `make e2e` (not part of `make check`).
//
// Two test-only changes are made to a temporary copy of extension/, never to
// the shipped files:
// - host access to 127.0.0.1 is granted up front, because headless Chromium
//   can't click Chrome's permission prompt;
// - the menu-click handler is exposed and sidePanel.open is stubbed, because a
//   test can't make a real right-click (sidePanel.open needs a user gesture).
// The panel page is opened as a tab, which runs the same code as the side panel.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { createMockServer } from "../../extension/dev/mock-server.ts";

// The extension's `chrome` API, used only inside page.evaluate (runs in the browser).
declare const chrome: any;

const KEY = "e2e-key";
let mock: ReturnType<typeof createMockServer>;
let ctx: BrowserContext;
let sw: Worker;
let extId: string;
let panel: Page;
let windowId: number;
const dirs: string[] = [];
const pageErrors: string[] = [];

async function openPanel(): Promise<Page> {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => pageErrors.push(e.message));
  await p.goto(`chrome-extension://${extId}/panel/panel.html`);
  windowId = await p.evaluate(async () => (await chrome.windows.getCurrent()).id!);
  return p;
}

function click(info: Record<string, unknown>) {
  return sw.evaluate(
    ([info, windowId]) => (globalThis as any).onMenuClick(info, { url: "https://news.example/a?utm=x", title: "News page", windowId }),
    [info, windowId] as const,
  );
}
const checkText = (text: string) => click({ menuItemId: "fact-check-text", selectionText: text, pageUrl: "https://news.example/a?utm=x" });

async function mockChecks(): Promise<any[]> {
  const res = await fetch(`${mock.url}/__mock/checks`, { headers: { Authorization: `Bearer ${KEY}` } });
  return ((await res.json()) as any).checks;
}

const cards = () => panel.locator("article.card");

/** Starts a text check and returns a locator pinned to its own new card. */
async function newCard(text: string) {
  const before = await cards().count();
  await checkText(text);
  await panel.waitForFunction((n) => document.querySelectorAll("article.card").length > n, before);
  const id = await cards().first().getAttribute("data-card-id");
  return panel.locator(`article.card[data-card-id="${id}"]`);
}
const finished = (card: ReturnType<Page["locator"]>, state = "done") =>
  card.and(panel.locator(`.${state}`)).waitFor({ timeout: 10_000 });

beforeAll(async () => {
  mock = createMockServer({ port: 0, key: KEY, stepMs: 250 });
  const ext = mkdtempSync(join(tmpdir(), "fc-e2e-ext-"));
  const profile = mkdtempSync(join(tmpdir(), "fc-e2e-profile-"));
  dirs.push(ext, profile);
  cpSync(join(import.meta.dir, "../../extension"), ext, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"];
  writeFileSync(join(ext, "manifest.json"), JSON.stringify(manifest));
  appendFileSync(join(ext, "background.js"), "\nglobalThis.onMenuClick = onMenuClick;\nchrome.sidePanel.open = async () => {};\n");

  ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  // Nothing outside the mock is fetched: source links get a stub page.
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "stub" }));
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  extId = new URL(sw.url()).host;
  panel = await openPanel();
  await panel.evaluate(([url, key]) => chrome.storage.local.set({ serverUrl: url, accessKey: key }), [mock.url, KEY] as const);
}, 60_000);

afterAll(async () => {
  await ctx?.close();
  await mock?.stop();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("check cards against the mock", () => {
  test("live steps change, then the result in SPEC order (#3, #7, #8)", async () => {
    const card = await newCard("The Padma Bridge is 6.15 km long");
    expect(await card.locator(".status").textContent()).toBe("Checking…");
    const seen = new Set<string>();
    while (!(await card.evaluate((el) => el.classList.contains("done")))) {
      const t = (await card.locator(".step").textContent().catch(() => null)) ?? "";
      if (t) seen.add(t);
      await panel.waitForTimeout(50);
    }
    expect([...seen].some((t) => t.startsWith("Searching: ") || t.startsWith("Reading: "))).toBe(true);
    expect(seen.size).toBeGreaterThan(1);

    const order = await card.evaluate((el) => Array.from(el.children, (c) => c.className));
    expect(order).toEqual(["preview", "verdict", "confidence", "explanation", "section", "claims", "section", "sources"]);
    expect(await card.locator(".verdict").textContent()).toBe("✅Correct");
    expect(await card.locator(".confidence").first().textContent()).toBe("Confidence: High");
    const claim = card.locator(".claim").first();
    expect(await claim.locator(".claim-head").textContent()).toBe("✅Correct · High");
    expect(await claim.locator(".summary").textContent()).toBe("The Padma Bridge is 6.15 km long");
    expect(await claim.locator(".reason").textContent()).toBeTruthy();
  });

  test('more than 5 claims: exactly 5 shown and "Checked 5 of 8 claims" (#10)', async () => {
    const card = await newCard("Many claims in one post here [mock:multi]");
    await finished(card);
    expect(await card.locator(".claims-line").textContent()).toBe("Checked 5 of 8 claims");
    expect(await card.locator(".claim").count()).toBe(5);
    expect(await card.locator(".claim").nth(4).locator(".label").textContent()).toBe("Not checkable (opinion)");
  });

  test("sources show the site name and open in a new tab (#18)", async () => {
    const card = await newCard("The Padma Bridge is 6.15 km long, again");
    await finished(card);
    const links = await card.locator(".source-link").evaluateAll((as) =>
      as.map((a) => ({ href: (a as HTMLAnchorElement).href, target: (a as HTMLAnchorElement).target, rel: (a as HTMLAnchorElement).rel })),
    );
    expect(links.length).toBe(2);
    for (const l of links) {
      expect(l.href).toMatch(/^https:\/\//);
      expect(l).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    }
    expect(await card.locator(".source-meta").first().textContent()).toBe("en.wikipedia.org · 2022-06-25 · Supports");
    const [tab] = await Promise.all([ctx.waitForEvent("page"), card.locator(".source-link").first().click()]);
    expect(tab.url()).toBe(links[0]!.href);
    await tab.close();
  });

  test("two checks at once: two cards, newest on top, both finish (#20)", async () => {
    const first = await newCard("First claim of two: Russia is the largest country by area");
    const second = await newCard("Second claim of two: the Padma Bridge is 6.15 km long");
    // Both are running at once, and the newer one is on top.
    expect(await first.evaluate((el) => el.classList.contains("checking"))).toBe(true);
    expect(await cards().nth(0).locator(".preview").textContent()).toStartWith("Second claim");
    expect(await cards().nth(1).locator(".preview").textContent()).toStartWith("First claim");
    await finished(first);
    await finished(second);
  });

  test("Cancel stops the card within 3 s and the server stops the check (#21)", async () => {
    const card = await newCard("A slow claim that we will cancel [mock:slow]");
    await card.locator(".cancel").waitFor();
    await panel.waitForTimeout(300);
    const t0 = Date.now();
    await card.locator(".cancel").click();
    await card.and(panel.locator(".cancelled")).waitFor({ timeout: 3000 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(await card.locator(".status").textContent()).toBe("Cancelled");
    await panel.waitForTimeout(200);
    const slow = (await mockChecks()).filter((c) => c.scenario === "slow");
    expect(slow.at(-1)).toMatchObject({ ended: true, endedWith: "cancelled" });
  });

  test("too short and too long selections send nothing (#4, #5)", async () => {
    const before = (await mockChecks()).length;
    const short = await newCard("too short");
    const long = await newCard("x".repeat(5001));
    await finished(short, "error");
    await finished(long, "error");
    expect(await short.locator(".status").textContent()).toBe("Select a full sentence or claim to check");
    expect(await long.locator(".status").textContent()).toBe("Selection too long (5,001 / 5,000 characters) — select a smaller part");
    await panel.waitForTimeout(300);
    expect((await mockChecks()).length).toBe(before);
  });

  test("a check from a page whose address has a query string runs end to end", async () => {
    // The mock doesn't echo bodies; the page context is unit-tested in page.test.js.
    // Here: a check from a page with a query string still runs end to end.
    await finished(await newCard("Russia is the largest country by area, from a page"));
  });

  test("closing the panel cancels running checks; reopening shows an empty panel (#22)", async () => {
    const card = await newCard("A slow claim left running when the panel closes [mock:slow]");
    await card.locator(".cancel").waitFor();
    await panel.waitForTimeout(300);
    await panel.close();
    await Bun.sleep(500);
    const slow = (await mockChecks()).filter((c) => c.scenario === "slow");
    expect(slow.at(-1)).toMatchObject({ ended: true, endedWith: "cancelled" });

    panel = await openPanel();
    expect(await cards().count()).toBe(0);
    expect(await panel.locator("#empty").isVisible()).toBe(true);
  });

  test("before setup, a check shows the Settings message and sends nothing (#26)", async () => {
    await panel.evaluate(() => chrome.storage.local.clear());
    const before = (await mockChecks()).length;
    const card = await newCard("Russia is the largest country by area");
    await card.locator(".settings-link").waitFor();
    expect(await card.locator(".status").textContent()).toBe("Set up the server address and access key in Settings");
    expect(await card.locator(".settings-link").textContent()).toBe("Open Settings");
    expect((await mockChecks()).length).toBe(before);
    await panel.evaluate(([url, key]) => chrome.storage.local.set({ serverUrl: url, accessKey: key }), [mock.url, KEY] as const);
  });

  test("no page errors", () => {
    expect(pageErrors).toEqual([]);
  });
});
