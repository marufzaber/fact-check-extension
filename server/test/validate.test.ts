import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { charCount, cleanPageUrl, matchesMagic, MAX_IMAGE_BYTES, MAX_TITLE, MAX_URL, redactEmails, validateCheck } from "../src/validate.ts";

const PNG = readFileSync(join(import.meta.dir, "fixtures/quote.png"));
const ctx = { pageUrl: "https://example.com/p", pageTitle: "Example", checkedAt: "2026-11-28T14:03:00+06:00" };
const text = (t: string) => ({ kind: "text", text: t, ...ctx });
const image = (mediaType: string, dataBase64: string) => ({ kind: "image", image: { mediaType, dataBase64 }, ...ctx });

describe("text checks (#4, #5)", () => {
  test("15 to 5000 code points after trimming pass, trimmed", () => {
    const v = validateCheck(text(`  ${"a".repeat(15)}  `));
    expect(v).toEqual({ ok: true, input: { kind: "text", text: "a".repeat(15), ...ctx } });
    expect(validateCheck(text("a".repeat(5000))).ok).toBe(true);
  });

  test("under 15 after trimming is text_too_short", () => {
    const v = validateCheck(text(`   ${"a".repeat(14)}   `));
    expect(v).toMatchObject({ ok: false, code: "text_too_short" });
  });

  test("over 5000 is text_too_long with the real count", () => {
    const v = validateCheck(text("a".repeat(5231)));
    expect(v).toMatchObject({ ok: false, code: "text_too_long" });
    if (!v.ok) expect(v.message).toBe("Selection too long (5,231 / 5,000 characters) — select a smaller part");
  });

  test("counts code points, not UTF-16 units (emoji, Bangla)", () => {
    expect(charCount("😀😀")).toBe(2);
    expect(validateCheck(text("😀".repeat(5000))).ok).toBe(true);
    expect(validateCheck(text("পদ্মা সেতু ৬.১৫ কিলোমিটার")).ok).toBe(true);
  });

  test("text must be a string", () => {
    expect(validateCheck({ ...text("x"), text: 5 })).toMatchObject({ ok: false, code: "invalid_input" });
  });
});

describe("image checks (#6)", () => {
  test("a real PNG passes and is decoded", () => {
    const v = validateCheck(image("image/png", PNG.toString("base64")));
    expect(v.ok).toBe(true);
    if (v.ok && v.input.kind === "image") expect(Buffer.from(v.input.image.bytes).equals(PNG)).toBe(true);
  });

  test("over 5 MB decoded is image_too_large, before decoding", () => {
    const big = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    PNG.copy(big);
    expect(validateCheck(image("image/png", big.toString("base64")))).toMatchObject({ ok: false, code: "image_too_large" });
    const exact = Buffer.alloc(MAX_IMAGE_BYTES);
    PNG.copy(exact);
    expect(validateCheck(image("image/png", exact.toString("base64"))).ok).toBe(true);
  });

  test("an unlisted type, or bytes that aren't the declared type, is image_unsupported", () => {
    expect(validateCheck(image("image/svg+xml", "PHN2Zz4="))).toMatchObject({ code: "image_unsupported" });
    expect(validateCheck(image("image/jpeg", PNG.toString("base64")))).toMatchObject({ code: "image_unsupported" });
  });

  test("bad base64 or a missing image object is invalid_input", () => {
    for (const data of ["", "abc", "ab$=", 7]) {
      expect(validateCheck(image("image/png", data as string))).toMatchObject({ code: "invalid_input" });
    }
    expect(validateCheck({ kind: "image", ...ctx })).toMatchObject({ code: "invalid_input" });
  });

  test("magic bytes for every allowed type", () => {
    const b = (...n: number[]) => new Uint8Array(n);
    expect(matchesMagic("image/jpeg", b(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(matchesMagic("image/gif", b(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe(true);
    expect(matchesMagic("image/webp", b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe(true);
    expect(matchesMagic("image/webp", b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBe(false);
    expect(matchesMagic("image/png", b(0x89, 0x50))).toBe(false);
  });
});

describe("cleaning helpers", () => {
  test("redactEmails and cleanPageUrl", () => {
    expect(redactEmails("write to a.b+c@mail.example.org now")).toBe("write to [email] now");
    expect(cleanPageUrl("about:blank")).toBe("about:");
    expect(cleanPageUrl("data:text/html,<p>secret@example.com</p>")).toBe("data:");
    expect(cleanPageUrl("blob:https://x.test/0b1c-uuid")).toBe("blob:");
    expect(cleanPageUrl("chrome-extension://abcdef/panel.html?id=1")).toBe("chrome-extension:");
    expect(cleanPageUrl("ftp://user:pw@files.test/a/b.txt")).toBe("ftp:");
    expect(cleanPageUrl("javascript:alert(document.cookie)")).toBe("javascript:");
    expect(cleanPageUrl("  https://x.test/p?q=1  ")).toBe("https://x.test/p");
  });
});

describe("page context and shape", () => {
  test("body must be an object with a known kind", () => {
    for (const body of [null, "x", [1], 3]) expect(validateCheck(body)).toMatchObject({ code: "invalid_input" });
    expect(validateCheck({ ...ctx, kind: "video" })).toMatchObject({ code: "invalid_input" });
  });

  test("page fields are cleaned and cut, never refused (Q14)", () => {
    const ok = (pageUrl: unknown, pageTitle: unknown = "T") => {
      const v = validateCheck({ ...text("a".repeat(20)), pageUrl, pageTitle });
      if (!v.ok) throw new Error(v.message);
      return v.input;
    };
    expect(ok("https://user:pw@www.facebook.com/groups/1/posts/2?token=abc#frag").pageUrl).toBe(
      "https://www.facebook.com/groups/1/posts/2",
    );
    expect(ok("http://x.test:8080/a").pageUrl).toBe("http://x.test:8080/a");
    expect(ok("file:///home/maruf/Documents/report.pdf").pageUrl).toBe("file:///…/report.pdf");
    expect(ok("file:///C:/Users/maruf/a%20b.pdf").pageUrl).toBe("file:///…/a%20b.pdf");
    expect(ok("file:///").pageUrl).toBe("file:///");
    expect(ok("").pageUrl).toBe("");
    expect(ok("not a url").pageUrl).toBe("");
    expect(ok(null, null)).toMatchObject({ pageUrl: "", pageTitle: "" });
    const missing = validateCheck({ kind: "text", text: "a".repeat(20), checkedAt: ctx.checkedAt });
    expect(missing).toMatchObject({ ok: true, input: { pageUrl: "", pageTitle: "" } });
    expect(ok(`https://x.test/${"a".repeat(5000)}`).pageUrl).toHaveLength(MAX_URL);
    expect(ok("https://x.test/", "t".repeat(1001)).pageTitle).toHaveLength(MAX_TITLE);
    expect(ok("https://x.test/", "  Inbox\n (3) — me@example.com  ").pageTitle).toBe("Inbox (3) — [email]");
    expect(ok("https://mail.test/u/jane.doe%40example.com/inbox").pageUrl).toBe("https://mail.test/u/[email]/inbox");
  });

  test("page fields of the wrong type are invalid_input", () => {
    expect(validateCheck({ ...text("a".repeat(20)), pageUrl: 5 })).toMatchObject({ code: "invalid_input" });
    expect(validateCheck({ ...text("a".repeat(20)), pageTitle: ["x"] })).toMatchObject({ code: "invalid_input" });
  });

  test("checkedAt must be ISO 8601 with a zone", () => {
    for (const checkedAt of ["2026-11-28T14:03:00Z", "2026-11-28T14:03:00.123+06:00", "2026-11-28T14:03-05:00"]) {
      expect(validateCheck({ ...text("a".repeat(20)), checkedAt }).ok).toBe(true);
    }
    for (const checkedAt of ["2026-11-28", "2026-11-28T14:03:00", "yesterday", "2026-13-45T99:99:00Z", 1]) {
      expect(validateCheck({ ...text("a".repeat(20)), checkedAt })).toMatchObject({ code: "invalid_input" });
    }
  });
});
