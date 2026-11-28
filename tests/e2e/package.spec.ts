// The packaged zip unpacks and loads in Chromium as is (PLAN T1.7, SPEC #39).
// Run with `make e2e`. Unlike the other specs, nothing in the unzipped folder
// is changed: this is exactly what Owner loads with "Load unpacked".
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { packageExtension, readZip } from "../../scripts/package-extension.ts";

const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "fc-e2e-pkg-"));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("the unzipped package loads: service worker, side panel and settings pages, no errors (#39)", async () => {
  const { zipPath } = packageExtension(join(import.meta.dir, "../../extension"), temp());
  const unpacked = temp();
  for (const { name, data } of readZip(readFileSync(zipPath))) {
    mkdirSync(dirname(join(unpacked, name)), { recursive: true });
    writeFileSync(join(unpacked, name), data);
  }

  const ctx = await chromium.launchPersistentContext(temp(), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${unpacked}`, `--load-extension=${unpacked}`],
  });
  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    expect(sw.url()).toEndWith("/background.js");
    const id = new URL(sw.url()).host;
    const errors: string[] = [];
    for (const path of ["panel/panel.html", "options/options.html"]) {
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errors.push(`${path}: ${e.message}`));
      page.on("console", (m) => m.type() === "error" && errors.push(`${path}: ${m.text()}`));
      await page.goto(`chrome-extension://${id}/${path}`);
      await page.waitForLoadState("load");
      await page.waitForTimeout(300);
      await page.close();
    }
    expect(errors).toEqual([]);
    // The manifest Chrome loaded is the packaged one.
    const name = await sw.evaluate(() => (globalThis as any).chrome.runtime.getManifest().name);
    expect(name).toBe("Fact Check");
  } finally {
    await ctx.close();
  }
}, 60_000);
