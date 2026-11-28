// Shared e2e harness: the real unpacked extension in Playwright's Chromium.
// Used by the mock specs (T2.3) and the real-server specs (T3.1).
//
// Test-only changes are made to a copy of extension/ in a temp dir, never to
// the shipped files:
// - host access to 127.0.0.1 is granted up front, because headless Chromium
//   can't click Chrome's permission prompt;
// - the menu-click handler is exposed and sidePanel.open is stubbed, because a
//   test can't make a real right-click (sidePanel.open needs a user gesture).
//   So #1, #2 and #3's "opens within 1 s" stay manual checks.
// The panel page is opened as a tab: it runs the same code as the side panel.
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Locator, type Page, type Worker } from "playwright";

// The extension's `chrome` API, used only inside page.evaluate (runs in the browser).
declare const chrome: any;

export const EXTENSION_DIR = join(import.meta.dir, "../../../extension");

export type Harness = {
  ctx: BrowserContext;
  sw: Worker;
  extId: string;
  /** Errors thrown in any extension page. Should stay empty. */
  pageErrors: string[];
  openPanel(): Promise<Panel>;
  close(): Promise<void>;
};

export type Panel = {
  page: Page;
  windowId: number;
  cards(): Locator;
  /** Simulates choosing "Fact Check" on a text selection; returns that check's own card. */
  checkText(text: string, page?: { url?: string; title?: string }): Promise<Locator>;
  /** Simulates choosing "Fact Check image"; returns that check's own card. */
  checkImage(srcUrl: string, page?: { url?: string; title?: string }): Promise<Locator>;
  /** Waits until the card reaches a state: "done", "error" or "cancelled". */
  waitForState(card: Locator, state: string, timeout?: number): Promise<void>;
  setSettings(serverUrl: string, accessKey: string): Promise<void>;
  clearSettings(): Promise<void>;
};

/** Copies extension/ to a temp dir with the test-only changes above. */
export function makeTestExtension(): string {
  const dir = mkdtempSync(join(tmpdir(), "fc-e2e-ext-"));
  cpSync(EXTENSION_DIR, dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  appendFileSync(join(dir, "background.js"), "\nglobalThis.onMenuClick = onMenuClick;\nchrome.sidePanel.open = async () => {};\n");
  return dir;
}

export async function launchExtension(): Promise<Harness> {
  const ext = makeTestExtension();
  const profile = mkdtempSync(join(tmpdir(), "fc-e2e-profile-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  // Nothing outside 127.0.0.1 is fetched: other pages (source links) get a stub.
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "stub" }));
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const extId = new URL(sw.url()).host;
  const pageErrors: string[] = [];

  async function openPanel(): Promise<Panel> {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(`chrome-extension://${extId}/panel/panel.html`);
    const windowId: number = await page.evaluate(async () => (await chrome.windows.getCurrent()).id);
    const cards = () => page.locator("article.card");

    async function click(info: Record<string, unknown>, from: { url?: string; title?: string } = {}) {
      const before = await cards().count();
      const tab = { url: from.url ?? "https://news.example/a?utm=x", title: from.title ?? "News page", windowId };
      await sw.evaluate(([info, tab]) => (globalThis as any).onMenuClick({ pageUrl: tab.url, ...info }, tab), [info, tab] as const);
      await page.waitForFunction((n) => document.querySelectorAll("article.card").length > n, before);
      const id = await cards().first().getAttribute("data-card-id");
      return page.locator(`article.card[data-card-id="${id}"]`);
    }

    return {
      page,
      windowId,
      cards,
      checkText: (text, from) => click({ menuItemId: "fact-check-text", selectionText: text }, from),
      checkImage: (srcUrl, from) => click({ menuItemId: "fact-check-image", srcUrl }, from),
      waitForState: (card, state, timeout = 10_000) => card.and(page.locator(`.${state}`)).waitFor({ timeout }),
      setSettings: (serverUrl, accessKey) =>
        page.evaluate(([serverUrl, accessKey]) => chrome.storage.local.set({ serverUrl, accessKey }), [serverUrl, accessKey] as const),
      clearSettings: () => page.evaluate(() => chrome.storage.local.clear()),
    };
  }

  return {
    ctx,
    sw,
    extId,
    pageErrors,
    openPanel,
    async close() {
      await ctx.close();
      rmSync(ext, { recursive: true, force: true });
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
