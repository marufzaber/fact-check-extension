// README screenshots (T3.4): the real extension in Playwright's Chromium against
// the mock server, next to a plain made-up demo page. `make screenshots`.
//
// No real people, pages or logos, and no real server address: Settings shows
// https://your-server.example, which this script routes to the local mock.
// Writes docs/images/*.png (1280 px wide, each under 300 KB).
//
// The right-click menu is native Chrome UI, which Playwright can't capture,
// so there's no shot of it.
//
// Emoji: headless Linux often has no color emoji font, so the script uses Noto
// Color Emoji (SIL OFL), downloaded once into ~/.cache/fact-check/ and checked
// against a pinned SHA-256. Only this browser sees it, through a temporary
// fontconfig file (Chromium won't draw this color font as a web font).

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { createMockServer } from "../extension/dev/mock-server.ts";
import { makeTestExtension } from "../tests/e2e/helpers/extension.ts";

declare const chrome: any;

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "docs/images");
const SHOWN_SERVER = "https://your-server.example";
const WIDTH = 1280;
const PANEL_W = 400;
const MAX_BYTES = 300 * 1024;

const FONT = {
  url: "https://raw.githubusercontent.com/googlefonts/noto-emoji/v2026-09-24-unicode18_0/2D/fonts/NotoColorEmoji.ttf",
  sha256: "15671215ab769fdc7162a045d56fd7d7e477c51b04e6b3c761d914d8fdd6cc44",
  path: join(homedir(), ".cache/fact-check/NotoColorEmoji.ttf"),
};

const POST =
  "Just learned the Eiffel Tower is 330 m tall and was finished in 1920! Honestly it's the most beautiful building in the world.";

async function emojiFont(): Promise<string> {
  const ok = () => existsSync(FONT.path) && createHash("sha256").update(readFileSync(FONT.path)).digest("hex") === FONT.sha256;
  if (!ok()) {
    console.log("Downloading Noto Color Emoji (once)…");
    const res = await fetch(FONT.url);
    if (!res.ok) throw new Error(`font download failed: ${res.status}`);
    mkdirSync(join(FONT.path, ".."), { recursive: true });
    writeFileSync(FONT.path, Buffer.from(await res.arrayBuffer()));
    if (!ok()) throw new Error("font checksum mismatch");
  }
  return FONT.path;
}

/** The test copy of the extension, plus host access to the shown address. */
function screenshotExtension(): string {
  const dir = makeTestExtension();
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  manifest.host_permissions = [...manifest.host_permissions, `${SHOWN_SERVER}/*`];
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

/** A fontconfig setup: the system's fonts plus the emoji font. Returns the env var. */
async function fontEnv(): Promise<{ FONTCONFIG_FILE: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "fc-shots-fonts-"));
  copyFileSync(await emojiFont(), join(dir, "NotoColorEmoji.ttf"));
  writeFileSync(
    join(dir, "fonts.conf"),
    `<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>\n  <dir>${dir}</dir>\n  <cachedir>${dir}/cache</cachedir>\n</fontconfig>\n`,
  );
  return { FONTCONFIG_FILE: join(dir, "fonts.conf"), dir };
}

/** A plain, made-up social post with the claim selected. */
function demoPageHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin: 0; background: #f0f2f5; font: 16px/1.5 system-ui, sans-serif; color: #1c1e21; }
    .top { height: 48px; background: #fff; border-bottom: 1px solid #dddfe2; display: flex; align-items: center; padding: 0 20px; font-weight: 700; color: #555; }
    .post { width: 560px; margin: 40px auto; background: #fff; border-radius: 8px; padding: 16px 20px; box-shadow: 0 1px 2px rgba(0,0,0,.15); }
    .who { display: flex; gap: 10px; align-items: center; margin-bottom: 12px; }
    .avatar { width: 40px; height: 40px; border-radius: 50%; background: #b8c4d6; }
    .name { font-weight: 600; } .when { color: #65676b; font-size: 13px; }
    .bar { margin-top: 14px; padding-top: 10px; border-top: 1px solid #e4e6eb; color: #65676b; font-size: 14px; display: flex; gap: 40px; }
    ::selection { background: #b4d5fe; }
  </style></head><body>
    <div class="top">Example social site</div>
    <div class="post">
      <div class="who"><div class="avatar"></div><div><div class="name">A. Example</div><div class="when">2 h</div></div></div>
      <p id="claim">${POST}</p>
      <div class="bar"><span>Like</span><span>Comment</span><span>Share</span></div>
    </div></body></html>`;
}

async function demoPage(ctx: BrowserContext, height: number): Promise<Buffer> {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: WIDTH - PANEL_W, height });
  await page.setContent(demoPageHtml());
  await page.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById("claim")!);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
  });
  const png = await page.screenshot();
  await page.close();
  return png;
}

/** Puts the page and the side panel next to each other, like Chrome does. */
async function compose(ctx: BrowserContext, left: Buffer, right: Buffer, height: number): Promise<Buffer> {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: WIDTH, height });
  const img = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;
  await page.setContent(`<!doctype html><body style="margin:0;display:flex;background:#fff">
    <img src="${img(left)}" style="width:${WIDTH - PANEL_W}px;height:${height}px;display:block">
    <img src="${img(right)}" style="width:${PANEL_W - 1}px;height:${height}px;display:block;border-left:1px solid #c7c7c7">
  </body>`);
  const png = await page.screenshot();
  await page.close();
  return png;
}

function save(name: string, png: Buffer) {
  const path = join(OUT, name);
  writeFileSync(path, png);
  const size = statSync(path).size;
  if (size > MAX_BYTES) throw new Error(`${name} is ${size} bytes, over the 300 KB limit`);
  console.log(`docs/images/${name}: ${Math.round(size / 1024)} KB`);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const mock = createMockServer({ port: 0, key: "screenshot-key", stepMs: 1500, defaultScenario: "demo" });
  const ext = screenshotExtension();
  const fonts = await fontEnv();
  const profile = mkdtempSync(join(tmpdir(), "fc-shots-profile-"));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    deviceScaleFactor: 1,
    env: { ...process.env, FONTCONFIG_FILE: fonts.FONTCONFIG_FILE } as Record<string, string>,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  try {
    // The shown address goes to the local mock.
    await ctx.route(`${SHOWN_SERVER}/**`, async (route) => {
      const u = new URL(route.request().url());
      const response = await route.fetch({ url: mock.url + u.pathname + u.search });
      await route.fulfill({ response });
    });
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    const id = new URL(sw.url()).host;

    // (4) Settings: "Connected" for https://your-server.example.
    const opt = await ctx.newPage();
    await opt.setViewportSize({ width: WIDTH, height: 480 });
    await opt.goto(`chrome-extension://${id}/options/options.html`);
    await opt.fill("#serverUrl", SHOWN_SERVER);
    await opt.fill("#accessKey", "screenshot-key");
    await opt.click("#test");
    await opt.waitForFunction(() => document.getElementById("status")!.textContent === "Connected");
    await opt.locator("#accessKey").blur();
    save("settings-connected.png", await opt.screenshot());
    await opt.close();

    // The panel talks to the mock directly (its address isn't visible in the panel).
    const height = 800;
    const panel: Page = await ctx.newPage();
    await panel.setViewportSize({ width: PANEL_W, height });
    await panel.goto(`chrome-extension://${id}/panel/panel.html`);
    await panel.evaluate(([url]) => chrome.storage.local.set({ serverUrl: url, accessKey: "screenshot-key" }), [mock.url]);
    const windowId = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
    await sw.evaluate(
      ([text, windowId]) =>
        (globalThis as any).onMenuClick(
          { menuItemId: "fact-check-text", selectionText: text, pageUrl: "https://social.example/post/1" },
          { url: "https://social.example/post/1", title: "Example social site", windowId },
        ),
      [POST, windowId] as const,
    );
    const page = await demoPage(ctx, height);

    // (2) Mid-check, with a live step.
    await panel.waitForFunction(() => document.querySelector(".card .step")?.textContent?.startsWith("Searching: "));
    save("check-in-progress.png", await compose(ctx, page, await panel.screenshot(), height));

    // (3) The finished ⚠️ result: ✅, ❌ and 💬 claims, with sources.
    await panel.waitForSelector("article.card.done", { timeout: 20_000 });
    save("check-result.png", await compose(ctx, page, await panel.screenshot(), height));
  } finally {
    await ctx.close();
    await mock.stop();
    rmSync(ext, { recursive: true, force: true });
    rmSync(fonts.dir, { recursive: true, force: true });
    rmSync(profile, { recursive: true, force: true });
  }
}

await main();
