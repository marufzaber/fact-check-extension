// Makes quote-card-10-percent.png: a self-made quote card with a false statistic
// (SPEC #19), used by the live suite. No third-party image, no real post.
// Run: bun tests/fixtures/images/make-quote-card.ts
import { chromium } from "playwright";
import { join } from "node:path";

const html = `<!doctype html><html><body style="margin:0">
<div style="width:800px;height:450px;display:flex;flex-direction:column;justify-content:center;
  align-items:center;background:#1d3557;color:#f1faee;font-family:Georgia,serif;text-align:center">
  <div style="font-size:46px;line-height:1.25;padding:0 60px">&ldquo;Humans only use 10% of their brains.&rdquo;</div>
  <div style="font-size:28px;margin-top:30px;font-style:italic">&mdash; Albert Einstein</div>
</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
await page.setContent(html);
await page.screenshot({ path: join(import.meta.dir, "quote-card-10-percent.png") });
await browser.close();
