import { describe, expect, test } from "bun:test";
import { resultFor } from "../dev/mock-server.ts";
import { CONFIDENCE, NOT_CHECKABLE_TYPES, overallFromClaims, progressText, resultView, safeHref, VERDICTS } from "../lib/view.js";

describe("progressText (#7)", () => {
  test.each([
    [{ step: "finding_claims", detail: "Finding claims" }, "Finding claims…"],
    [{ step: "searching", detail: "Padma Bridge length" }, "Searching: Padma Bridge length…"],
    [{ step: "searching", detail: "  " }, "Searching…"],
    [{ step: "reading", detail: "en.wikipedia.org" }, "Reading: en.wikipedia.org…"],
    [{ step: "reading" }, "Reading…"],
    [{ step: "writing", detail: "Writing verdict" }, "Writing verdict…"],
    [{ step: "new_step", detail: "Thinking" }, "Thinking…"],
    [{ step: "new_step" }, "Working…"],
    [undefined, "Working…"],
  ])("%p → %p", (p, text) => expect(progressText(p)).toBe(text));
});

test("SPEC §3 labels, icons, confidence and not-checkable types", () => {
  expect(Object.fromEntries(Object.entries(VERDICTS).map(([k, v]) => [k, `${v.icon} ${v.label}`]))).toEqual({
    correct: "✅ Correct",
    incorrect: "❌ Incorrect",
    partly_correct: "⚠️ Partly correct / misleading",
    cant_verify_yet: "❔ Can't verify yet",
    not_checkable: "💬 Not checkable",
  });
  expect(Object.values(CONFIDENCE)).toEqual(["High", "Medium", "Low"]);
  expect(Object.values(NOT_CHECKABLE_TYPES)).toEqual(["personal claim", "opinion", "joke/satire", "prediction"]);
});

test("safeHref allows only http(s)", () => {
  expect(safeHref("https://a.example/x?y=1")).toBe("https://a.example/x?y=1");
  expect(safeHref("http://a.example")).toBe("http://a.example/");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "chrome://settings", "nope", null]) {
    expect(safeHref(bad)).toBeNull();
  }
});

describe("overallFromClaims: API.md rule 7 table, first matching row wins", () => {
  test.each([
    [["not_checkable"], "not_checkable"],
    [["not_checkable", "not_checkable"], "not_checkable"],
    [["partly_correct"], "partly_correct"],
    [["incorrect", "partly_correct"], "partly_correct"], // ❌ + ⚠️ → ⚠️ (row order)
    [["correct", "incorrect"], "partly_correct"],
    [["correct", "incorrect", "not_checkable"], "partly_correct"],
    [["incorrect"], "incorrect"],
    [["incorrect", "cant_verify_yet"], "incorrect"],
    [["incorrect", "not_checkable"], "incorrect"],
    [["correct"], "correct"],
    [["correct", "correct", "not_checkable"], "correct"],
    [["correct", "cant_verify_yet"], "cant_verify_yet"],
    [["cant_verify_yet"], "cant_verify_yet"],
    [["cant_verify_yet", "not_checkable"], "cant_verify_yet"],
  ])("%p → %p", (claims, overall) => expect(overallFromClaims(claims)).toBe(overall));
});

describe("resultView", () => {
  test("a one-claim result, in SPEC order (#8)", () => {
    const r = resultView(resultFor("success"));
    expect(r.ok).toBe(true);
    expect(r.view.overall).toEqual({ icon: "✅", label: "Correct", verdict: "correct", confidence: "High" });
    expect(r.view.explanation).toMatch(/6\.15 km/);
    expect(r.view.claimsLine).toBeNull();
    expect(r.view.claims[0]).toMatchObject({ icon: "✅", label: "Correct", confidence: "High", summary: "The Padma Bridge is 6.15 km long", notCheckableType: null, sourceIds: ["s1", "s2"] });
    expect(r.view.sources.map((s) => [s.siteName, s.stance, s.publishedAt])).toEqual([
      ["en.wikipedia.org", "Supports", "2022-06-25"],
      ["www.bbc.com", "Supports", null],
    ]);
  });

  test('more than 5 claims found → "Checked 5 of N claims" (#10)', () => {
    const r = resultView(resultFor("multi"));
    expect(r.view.claims).toHaveLength(5);
    expect(r.view.claimsLine).toBe("Checked 5 of 8 claims");
    expect(r.view.claims.map((c) => c.icon)).toEqual(["✅", "❌", "⚠️", "❔", "💬"]);
    expect(r.view.claims[4].notCheckableType).toBe("opinion");
  });

  test("the demo result (README screenshots) is valid: ⚠️ with ✅, ❌ and 💬 claims", () => {
    const v = resultView(resultFor("demo")).view;
    expect(v.overall.icon).toBe("⚠️");
    expect(v.claims.map((c) => c.icon)).toEqual(["✅", "❌", "💬"]);
    expect(v.sources.map((s) => new URL(s.href).hostname.endsWith(".example"))).toEqual([true, true]);
  });

  test("not checkable shows its type", () => {
    expect(resultView(resultFor("not_checkable")).view.claims[0]).toMatchObject({ label: "Not checkable", notCheckableType: "personal claim" });
  });

  test("a source with no title falls back to the site name", () => {
    const r = resultFor("success");
    r.sources[0].title = "";
    expect(resultView(r).view.sources[0].title).toBe("en.wikipedia.org");
  });

  test("a ❌ claim losing its only source becomes ❔; the overall is re-derived (✅ + ❔ + 💬 → ❔) with confidence capped at Medium", () => {
    const r = resultFor("demo"); // ✅ (s1), ❌ (s2), 💬; overall ⚠️
    r.sources[1].url = "javascript:x"; // drops s2: the ❌ claim becomes ❔
    const v = resultView(r).view;
    expect(v.claims.map((c) => c.verdict)).toEqual(["correct", "cant_verify_yet", "not_checkable"]);
    expect(v.overall).toMatchObject({ verdict: "cant_verify_yet", confidence: "Medium" });
  });

  test("an overall verdict that already follows the table is kept, with its confidence", () => {
    const r = resultFor("multi");
    expect(resultView(r).view.overall).toMatchObject({ verdict: "partly_correct", confidence: "Medium" });
  });

  test("when the panel changes nothing, the server's overall verdict is shown as sent, even off the table", () => {
    const r = resultFor("success"); // one ✅ claim
    r.overall.verdict = "cant_verify_yet"; // not what the table gives; the server decides
    expect(resultView(r).view.overall).toMatchObject({ verdict: "cant_verify_yet", confidence: "High" });
  });

  test("a source with a non-http(s) link is dropped, not the whole result (QA #32 finding 3)", () => {
    const r = resultFor("success");
    r.sources[0].url = "javascript:alert(1)";
    const v = resultView(r).view;
    expect(v.sources.map((s) => s.id)).toEqual(["s2"]);
    expect(v.claims[0]).toMatchObject({ verdict: "correct", sourceIds: ["s2"] });
    expect(v.overall.verdict).toBe("correct");
  });

  test("a ✅ claim that loses all its sources becomes ❔, and so does a ✅ overall with no ✅/❌ claim left (API.md rules 3, 7)", () => {
    const r = resultFor("success");
    r.sources[0].url = "data:text/html,x";
    r.sources[1].url = "file:///etc/passwd";
    const v = resultView(r).view;
    expect(v.sources).toEqual([]);
    expect(v.claims[0]).toMatchObject({ verdict: "cant_verify_yet", icon: "❔", sourceIds: [] });
    expect(v.overall).toMatchObject({ verdict: "cant_verify_yet", label: "Can't verify yet", confidence: "Medium" }); // was High
  });

  const broken = {
    "not an object": () => null,
    "unknown overall verdict": (r) => (r.overall.verdict = "true"),
    "unknown confidence": (r) => (r.overall.confidence = "certain"),
    "empty explanation": (r) => (r.overall.explanation = " "),
    "no claims": (r) => (r.claims = []),
    "6 claims": (r) => (r.claims = Array(6).fill(r.claims[0]), (r.claimsFound = 6)),
    "claimsFound below claims": (r) => (r.claimsFound = 0),
    "claimsFound not an integer": (r) => (r.claimsFound = "1"),
    "sources missing": (r) => delete r.sources,
    "duplicate source id": (r) => (r.sources[1].id = "s1"),
    "unknown stance": (r) => (r.sources[0].stance = "maybe"),
    "no site name": (r) => (r.sources[0].siteName = ""),
    "bad date": (r) => (r.sources[0].publishedAt = "June 2022"),
    "unknown claim verdict": (r) => (r.claims[0].verdict = "mostly"),
    "empty claim reason": (r) => (r.claims[0].reason = ""),
    "dangling sourceId": (r) => (r.claims[0].sourceIds = ["s9"]),
    "sourceIds not a list": (r) => (r.claims[0].sourceIds = "s1"),
    "not_checkable without a type": (r) => ((r.claims[0].verdict = "not_checkable"), (r.claims[0].notCheckableType = null)),
    "a null claim": (r) => (r.claims[0] = null),
    "a null source": (r) => (r.sources[0] = null),
  };
  test.each(Object.keys(broken))("refuses the whole result (#32): %s", (name) => {
    const r = resultFor("success");
    const out = broken[name](r);
    expect(resultView(out === null ? null : r)).toEqual({ ok: false });
  });
});
