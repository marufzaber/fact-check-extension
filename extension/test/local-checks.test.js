import { describe, expect, test } from "bun:test";
import { errorCard } from "../lib/cards.js";
import { downloadImage, ImageError, sniffMediaType, toBase64 } from "../lib/image.js";
import { charCount, checkText, localIsoTime, MAX_IMAGE_BYTES } from "../lib/limits.js";
import { MESSAGES, tooLongMessage } from "../lib/messages.js";
import { buildCheckRequest } from "../lib/request.js";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
const GIF = new TextEncoder().encode("GIF89a....");
const WEBP = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");

const imageFetch = (bytes, init = {}) => async () => new Response(bytes, { status: 200, ...init });

describe("text limits (#4, #5)", () => {
  test("SPEC wording", () => {
    expect(MESSAGES.tooShort).toBe("Select a full sentence or claim to check");
    expect(tooLongMessage(6234)).toBe("Selection too long (6,234 / 5,000 characters) — select a smaller part");
  });
  test("under 15 characters after trimming", () => {
    expect(checkText("   short one    ")).toEqual({ ok: false, message: MESSAGES.tooShort });
    expect(checkText(undefined)).toEqual({ ok: false, message: MESSAGES.tooShort });
  });
  test("exactly 15 and exactly 5000 pass, trimmed", () => {
    expect(checkText("  " + "a".repeat(15) + "\n")).toEqual({ ok: true, text: "a".repeat(15) });
    expect(checkText("a".repeat(5000)).ok).toBe(true);
  });
  test("5001 fails with the real count", () => {
    expect(checkText("a".repeat(5001))).toEqual({ ok: false, message: tooLongMessage(5001) });
  });
  test("counts code points, so emoji and Bangla count as people see them", () => {
    expect(charCount("😀".repeat(3))).toBe(3);
    expect(charCount("পদ্মা সেতু")).toBe(10);
  });
});

describe("localIsoTime", () => {
  test("has a UTC offset and matches the clock", () => {
    const d = new Date("2026-11-28T08:03:09Z");
    const s = localIsoTime(d);
    expect(s).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(new Date(s).getTime()).toBe(d.getTime());
  });
  test("defaults to now", () => {
    expect(Math.abs(new Date(localIsoTime()).getTime() - Date.now())).toBeLessThan(2000);
  });
});

describe("sniffMediaType", () => {
  test.each([
    [PNG, "image/png"],
    [JPEG, "image/jpeg"],
    [GIF, "image/gif"],
    [WEBP, "image/webp"],
    [new TextEncoder().encode("<svg xmlns="), null],
    [new Uint8Array(), null],
  ])("%#", (bytes, type) => expect(sniffMediaType(bytes)).toBe(type));
});

test("toBase64 round-trips large buffers", () => {
  const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
  expect(Buffer.from(toBase64(bytes), "base64").equals(Buffer.from(bytes))).toBe(true);
});

describe("downloadImage (#6)", () => {
  const reason = async (p) => {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(ImageError);
      return e.reason;
    }
    throw new Error("did not throw");
  };

  test("ok: media type from the bytes, not the header", async () => {
    const r = await downloadImage("https://cdn.example/x", { fetch: imageFetch(PNG, { headers: { "Content-Type": "text/plain" } }) });
    expect(r).toEqual({ mediaType: "image/png", dataBase64: toBase64(PNG) });
  });
  test("fetch options: no cookies", async () => {
    let init;
    await downloadImage("https://cdn.example/x", { fetch: async (_u, i) => ((init = i), new Response(JPEG)) });
    expect(init.credentials).toBe("omit");
  });
  test("GET, no cookies, follows only http(s) redirects", async () => {
    let init;
    await downloadImage("http://cdn.example/x", { fetch: async (_u, i) => ((init = i), new Response(GIF)) });
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "follow" });
  });
  test("a redirect that ended on a non-http(s) URL → unreachable", async () => {
    const res = new Response(PNG);
    Object.defineProperty(res, "url", { value: "data:image/png;base64,AAAA" });
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: async () => res }))).toBe("unreachable");
  });

  test("declared size over 5 MB → too_large, without reading", async () => {
    const res = new Response(PNG, { headers: { "Content-Length": String(MAX_IMAGE_BYTES + 1) } });
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: async () => res }))).toBe("too_large");
  });
  test("streamed body over the limit → too_large, stops reading", async () => {
    let pulls = 0;
    const body = new ReadableStream({
      pull(c) {
        pulls += 1;
        c.enqueue(new Uint8Array(1024));
        if (pulls > 1000) c.close();
      },
    });
    const r = await reason(downloadImage("https://cdn.example/x", { fetch: async () => new Response(body), maxBytes: 4096 }));
    expect(r).toBe("too_large");
    expect(pulls).toBeLessThan(20);
  });
  test("exactly at the limit is fine", async () => {
    const bytes = new Uint8Array(64);
    bytes.set(PNG);
    expect((await downloadImage("https://cdn.example/x", { fetch: imageFetch(bytes), maxBytes: 64 })).mediaType).toBe("image/png");
  });
  test("body without a stream is read whole", async () => {
    const res = { ok: true, headers: new Headers(), body: null, arrayBuffer: async () => JPEG.buffer };
    expect((await downloadImage("https://cdn.example/x", { fetch: async () => res })).mediaType).toBe("image/jpeg");
  });
  test("not an image we can send → unsupported", async () => {
    expect(await reason(downloadImage("https://cdn.example/x.svg", { fetch: imageFetch("<svg/>") }))).toBe("unsupported");
  });
  test.each([
    ["blob:https://site.example/1234"],
    ["data:image/gif;base64,R0lGODlh"],
    ["file:///etc/passwd"],
    ["chrome://favicon/x"],
    ["not a url"],
    [""],
  ])("can't fetch %p → unreachable", async (src) => {
    expect(await reason(downloadImage(src, { fetch: imageFetch(PNG) }))).toBe("unreachable");
  });
  test("network error, HTTP error, broken body → unreachable", async () => {
    const boom = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: boom }))).toBe("unreachable");
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: imageFetch(PNG, { status: 403 }) }))).toBe("unreachable");
    const broken = new ReadableStream({ pull: (c) => c.error(new Error("reset")) });
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: async () => new Response(broken) }))).toBe("unreachable");
  });
  test("a slow but steady download finishes, even past the limit in total (Owner checklist step 7)", async () => {
    let n = 0;
    const body = new ReadableStream({
      async pull(c) {
        await Bun.sleep(25);
        if (n === 0) c.enqueue(PNG);
        else if (n < 12) c.enqueue(new Uint8Array(100));
        else c.close();
        n += 1;
      },
    });
    const t0 = Date.now();
    const r = await downloadImage("https://cdn.example/x", { fetch: async () => new Response(body), timeoutMs: 80 });
    expect(r.mediaType).toBe("image/png");
    expect(Date.now() - t0).toBeGreaterThan(80 * 2); // took well over one limit in total
  });

  test("a download that stalls midway → unreachable, never a cut-off image", async () => {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(PNG); // a valid start, then silence
      },
    });
    const t0 = Date.now();
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: async () => new Response(body), timeoutMs: 60 }))).toBe("unreachable");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  // A host that sends 10 bytes every 20 ms, forever: never stalls, never ends.
  const drip = () =>
    new ReadableStream({
      start(c) {
        c.enqueue(PNG);
      },
      async pull(c) {
        await Bun.sleep(20);
        c.enqueue(new Uint8Array(10));
      },
    });

  test("a host that drips bytes forever → unreachable at the total backstop (QA #49)", async () => {
    const t0 = Date.now();
    const r = await reason(downloadImage("https://cdn.example/x", { fetch: async () => new Response(drip()), timeoutMs: 100, totalMs: 300 }));
    expect(r).toBe("unreachable");
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  test("Cancel during a slow download → cancelled at once (QA #49, #21)", async () => {
    const ctrl = new AbortController();
    const p = downloadImage("https://cdn.example/x", { fetch: async () => new Response(drip()), signal: ctrl.signal });
    await Bun.sleep(100);
    const t0 = Date.now();
    ctrl.abort();
    expect(await reason(p)).toBe("cancelled");
    expect(Date.now() - t0).toBeLessThan(200);
  });

  test("Cancel before the server answers → cancelled; already cancelled → cancelled", async () => {
    const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
    const ctrl = new AbortController();
    const p = downloadImage("https://cdn.example/x", { fetch: hang, signal: ctrl.signal });
    ctrl.abort();
    expect(await reason(p)).toBe("cancelled");
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: hang, signal: ctrl.signal }))).toBe("cancelled");
  });

  test("slow server → unreachable after the timeout", async () => {
    const hang = (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
    expect(await reason(downloadImage("https://cdn.example/x", { fetch: hang, timeoutMs: 20 }))).toBe("unreachable");
  });
});

describe("buildCheckRequest", () => {
  const now = new Date("2026-11-28T08:03:00Z");
  const page = { pageUrl: "https://news.example/a", pageTitle: "A page" };

  test("text → API body with page context and local time", async () => {
    const r = await buildCheckRequest({ kind: "text", text: "  Russia is the largest country by area ", ...page }, { now });
    expect(r).toEqual({
      ok: true,
      body: { kind: "text", text: "Russia is the largest country by area", ...page, checkedAt: localIsoTime(now) },
    });
  });
  test("text too short / too long → message, no body", async () => {
    expect(await buildCheckRequest({ kind: "text", text: "hi", ...page })).toEqual({ ok: false, message: MESSAGES.tooShort });
    expect((await buildCheckRequest({ kind: "text", text: "a".repeat(9000), ...page })).message).toBe(tooLongMessage(9000));
  });
  test("image → API body", async () => {
    const r = await buildCheckRequest({ kind: "image", srcUrl: "https://cdn.example/x", ...page }, { now, fetch: imageFetch(JPEG) });
    expect(r.body).toEqual({ kind: "image", image: { mediaType: "image/jpeg", dataBase64: toBase64(JPEG) }, ...page, checkedAt: localIsoTime(now) });
  });
  test("a cancelled image download builds no body (the panel then shows Cancelled)", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const hang = (_u, init) => new Promise((_, rej) => (init.signal.aborted ? rej(new Error("aborted")) : init.signal.addEventListener("abort", () => rej(new Error("aborted")))));
    const r = await buildCheckRequest({ kind: "image", srcUrl: "https://cdn.example/x", ...page }, { fetch: hang, signal: ctrl.signal });
    expect(r.ok).toBe(false);
  });

  test("image that can't be read → SPEC message, no body", async () => {
    const r = await buildCheckRequest({ kind: "image", srcUrl: "blob:x", ...page });
    expect(r).toEqual({ ok: false, message: "Can't read this image — try a screenshot" });
  });
  test("missing page fields become empty strings; unknown kind is refused", async () => {
    expect((await buildCheckRequest({ kind: "text", text: "a".repeat(20) }, { now })).body).toMatchObject({ pageUrl: "", pageTitle: "" });
    expect(await buildCheckRequest({ kind: "video" })).toEqual({ ok: false, message: MESSAGES.somethingWrong });
  });
});

test("errorCard keeps the card's identity", () => {
  expect(errorCard({ id: "a", kind: "text", preview: "p", state: "checking" }, "m")).toEqual({
    id: "a",
    kind: "text",
    preview: "p",
    state: "error",
    message: "m",
  });
});
