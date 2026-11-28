import { expect, test } from "bun:test";
import { cleanPageTitle, cleanPageUrl, MAX_PAGE_TITLE, MAX_PAGE_URL, scrubEmails } from "../lib/page.js";
import { buildCheckRequest } from "../lib/request.js";

test.each([
  ["https://www.facebook.com/groups/123/posts/456?ref=share&fbclid=x#c9", "https://www.facebook.com/groups/123/posts/456"],
  ["https://user:pw@news.example:8443/a/b/", "https://news.example:8443/a/b/"],
  ["http://news.example", "http://news.example/"],
  ["https://mail.example/u/jane.doe@gmail.com/inbox", "https://mail.example/u/[email]/inbox"],
  ["https://site.example/profile/jane%40example.org?x=1", "https://site.example/profile/[email]"],
  ["file:///Users/someone/Downloads/report.pdf?page=2#p3", "file:///…/report.pdf"],
  ["file:///C:/Users/someone/Desktop/My%20Notes.pdf", "file:///…/My%20Notes.pdf"],
  ["file:///home/jane.doe@corp.example/x.pdf", "file:///…/x.pdf"],
  ["file:///report.pdf", "file:///…/report.pdf"],
  ["file:///Users/someone/", "file:///…/"],
  ["chrome-extension://abcdef/viewer.html?file=x", "chrome-extension:"],
  ["about:blank", "about:"],
  ["data:text/html;base64,PGgxPkhpPC9oMT4=", "data:"],
  ["blob:https://site.example/1b2c-3d", "blob:"],
  ["javascript:alert(document.cookie)", "javascript:"],
  ["", ""],
  [undefined, ""],
  ["not a url", ""],
])("cleanPageUrl(%p)", (raw, clean) => {
  expect(cleanPageUrl(raw)).toBe(clean);
});

test("long addresses are cut to 2,048 characters", () => {
  expect(cleanPageUrl("https://a.example/" + "x".repeat(5000))).toHaveLength(MAX_PAGE_URL);
});

test("titles: emails scrubbed, cut to 300", () => {
  expect(cleanPageTitle("Inbox (3) - jane.doe+news@mail.co.uk - Mail")).toBe("Inbox (3) - [email] - Mail");
  expect(cleanPageTitle("Padma Bridge - Wikipedia")).toBe("Padma Bridge - Wikipedia");
  expect(cleanPageTitle("t".repeat(400))).toHaveLength(MAX_PAGE_TITLE);
  expect(cleanPageTitle(undefined)).toBe("");
});

test("scrubEmails leaves non-emails alone", () => {
  expect(scrubEmails("@handle and a@b and price 5@3")).toBe("@handle and a@b and price 5@3");
  expect(scrubEmails("a.b@c.io, x@y.dev")).toBe("[email], [email]");
});

test("the request body carries the cleaned context", async () => {
  const r = await buildCheckRequest({
    kind: "text",
    text: "Russia is the largest country by area",
    pageUrl: "https://x.example/p?id=1#top",
    pageTitle: "From me@x.example",
  });
  expect(r.body).toMatchObject({ pageUrl: "https://x.example/p", pageTitle: "From [email]" });
});
