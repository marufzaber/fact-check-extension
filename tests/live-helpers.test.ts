// Unit tests for the live suite's own checks (tests/live/helpers.ts). They run in make check; the
// live suite itself (real Claude) runs only via make live.
import { describe, expect, test } from "bun:test";
import { brokenEnding, sentences } from "./live/helpers.ts";

describe("brokenEnding (#8, independent of the server's splitter)", () => {
  test("real sentence ends pass", () => {
    for (const s of [
      "Russia is the largest country. Lists agree.",
      "It was visible? No.",
      "Sources disagree!",
      "He said \"stop.\"",
      "The area is 17.1 million km².",
      "The figure comes from the U.S.",
      "It was made by Apple Inc.",
      "It needs vitamin C.",
      "The wall is long (about 21,196 km).",
      "Wait…",
      "  Trailing spaces are fine.  ",
    ]) expect(brokenEnding(s)).toBeNull();
  });

  test("a cut on an abbreviation or an initial, or no final stop, fails", () => {
    expect(brokenEnding("The wall was begun c.")).toContain('"c."');
    expect(brokenEnding("See p.")).toContain('"p."');
    expect(brokenEnding("It was confirmed by Dr.")).toContain('"Dr."');
    expect(brokenEnding("The firm, est.")).toContain('"est."');
    expect(brokenEnding("Prices rose approx.")).toContain('"approx."');
    expect(brokenEnding("It is close to Mt.")).toContain('"Mt."');
    expect(brokenEnding("No final stop here")).toContain("doesn't end");
    expect(brokenEnding("Ends on a comma,")).toContain("doesn't end");
  });
});

describe("sentences (shared splitter, as the server trims)", () => {
  test("counts like the server", () => {
    expect(sentences("The wall was built c. 1500 BC. It is long.")).toBe(2);
    expect(sentences("One. Two. Three. Four.")).toBe(4);
  });
});
