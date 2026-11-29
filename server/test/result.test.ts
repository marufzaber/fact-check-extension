import { describe, expect, test } from "bun:test";
import { nonLatinShare, normalizeUrl, overallVerdict, processReply, validateResult, type Result, type Verdict } from "../src/result.ts";

const LOG = new Set(["https://en.wikipedia.org/wiki/Russia", "https://www.britannica.com/place/Russia", "https://Www.example.org/a/"]);
const src = (id: string, url: string, stance = "supports", extra: object = {}) => ({
  id, url, siteName: "Site", title: "Title", publishedAt: "2024-01-02", stance, ...extra,
});
const claim = (verdict: string, sourceIds: string[], extra: object = {}) => ({
  summary: "Russia is the largest country by area.", verdict, confidence: "high", reason: "Reference lists agree.",
  notCheckableType: null, sourceIds, ...extra,
});
const reply = (over: object = {}) => ({
  overall: { verdict: "correct", confidence: "high", explanation: "Russia is the largest country. Lists agree." },
  claimsFound: 1,
  claims: [claim("correct", ["s1"])],
  sources: [src("s1", "https://en.wikipedia.org/wiki/Russia")],
  ...over,
});
const ok = (raw: unknown, log: ReadonlySet<string> = LOG): Result => {
  const r = validateResult(raw, log);
  if (!r.ok) throw new Error(r.reason);
  return r.result as Result;
};
const bad = (raw: unknown) => {
  const r = validateResult(raw, LOG);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.reason;
};

describe("shape (#8, #9, #32)", () => {
  test("a good reply passes unchanged", () => {
    expect(ok(reply())).toEqual(reply() as unknown as Result);
  });

  test("wrong shapes are rejected, so the runner retries", () => {
    expect(bad(null)).toContain("JSON object");
    expect(bad(reply({ overall: undefined }))).toContain("overall");
    expect(bad(reply({ overall: { verdict: "true", confidence: "high", explanation: "x" } }))).toContain("five labels");
    expect(bad(reply({ overall: { verdict: "correct", confidence: "sure", explanation: "x" } }))).toContain("confidence");
    expect(bad(reply({ overall: { verdict: "correct", confidence: "high", explanation: "  " } }))).toContain("explanation");
    expect(bad(reply({ claims: [] }))).toContain("non-empty");
    expect(bad(reply({ claims: ["x"] }))).toContain("object");
    expect(bad(reply({ claims: [claim("mostly_true", [])] }))).toContain("five labels");
    expect(bad(reply({ claims: [claim("correct", [], { confidence: undefined })] }))).toContain("confidence");
    expect(bad(reply({ claims: [claim("correct", [], { reason: 3 })] }))).toContain("reason");
    expect(bad(reply({ claims: [claim("not_checkable", [])] }))).toContain("notCheckableType");
    expect(bad(reply({ claims: [claim("correct", "s1" as unknown as string[])] }))).toContain("sourceIds");
    expect(bad(reply({ sources: "none" }))).toContain("sources");
    expect(bad(reply({ sources: [3] }))).toContain("object");
    expect(bad(reply({ sources: [{ url: "https://en.wikipedia.org/wiki/Russia", stance: "supports" }] }))).toContain("id");
    expect(bad(reply({ sources: [{ id: "s1", stance: "supports" }] }))).toContain("url");
    expect(bad(reply({ sources: [src("s1", "https://en.wikipedia.org/wiki/Russia", "neutral")] }))).toContain("stance");
  });

  test("small things are repaired, not retried", () => {
    const r = ok(
      reply({
        claims: [claim("correct", ["s1", "s1"], { notCheckableType: "opinion", summary: "  two\n lines " }), claim("cant_verify_yet", [])],
        claimsFound: "lots",
        sources: [src("s1", " https://en.wikipedia.org/wiki/Russia ", "supports", { siteName: "", title: null, publishedAt: "June 2022" })],
      }),
    );
    expect(r.claims[0]).toMatchObject({ summary: "two lines", notCheckableType: null, sourceIds: ["s1"] });
    expect(r.claimsFound).toBe(2);
    expect(r.sources[0]).toEqual({
      id: "s1", url: "https://en.wikipedia.org/wiki/Russia", siteName: "en.wikipedia.org", title: "en.wikipedia.org",
      publishedAt: null, stance: "supports",
    });
    const noSources = ok({ ...reply(), sources: undefined, claims: [claim("partly_correct", [])] });
    expect(noSources.sources).toEqual([]);
    const noIds = ok(reply({ claims: [claim("cant_verify_yet", undefined as unknown as string[])] }));
    expect(noIds.claims[0]?.sourceIds).toEqual([]);
  });
});

describe("rule 1: at most 5 claims (#10)", () => {
  test("keeps the first 5 and the number found", () => {
    const claims = Array.from({ length: 7 }, (_, i) => claim("cant_verify_yet", [], { summary: `Claim number ${i}` }));
    const r = ok(reply({ claims, claimsFound: 3 }));
    expect(r.claims.map((c) => c.summary)).toEqual([0, 1, 2, 3, 4].map((i) => `Claim number ${i}`));
    expect(r.claimsFound).toBe(7);
    expect(ok(reply({ claims: claims.slice(0, 5), claimsFound: 8 })).claimsFound).toBe(8);
  });
});

describe("rule 2: English (#11)", () => {
  test("non-Latin text in explanation, summary or reason is rejected; a quoted name or source title is fine", () => {
    expect(bad(reply({ overall: { verdict: "correct", confidence: "high", explanation: "পদ্মা সেতু ৬.১৫ কিমি লম্বা।" } }))).toContain("English");
    expect(bad(reply({ claims: [claim("correct", ["s1"], { summary: "Россия — самая большая страна" })] }))).toContain("English");
    expect(bad(reply({ claims: [claim("correct", ["s1"], { reason: "Источники согласны." })] }))).toContain("English");
    const fine = ok(
      reply({
        claims: [claim("correct", ["s1"], { summary: "The Padma Bridge (পদ্মা সেতু) is 6.15 km long, as Bangladesh's government says." })],
        sources: [src("s1", "https://en.wikipedia.org/wiki/Russia", "supports", { title: "পদ্মা সেতু - উইকিপিডিয়া" })],
      }),
    );
    expect(fine.sources[0]?.title).toBe("পদ্মা সেতু - উইকিপিডিয়া");
    expect(fine.claims[0]?.summary).toContain("Padma");
  });

  test("quoting the original wording stays English", () => {
    const r = ok(reply({ claims: [claim("correct", ["s1"], { summary: 'The post says "পদ্মা সেতু" is 6.15 km long.', reason: "Its name (পদ্মা সেতু) matches “পদ্মা বহুমুখী সেতু” in sources." })] }));
    expect(r.claims[0]?.summary).toContain("পদ্মা");
    expect(bad(reply({ claims: [claim("correct", ["s1"], { summary: "পদ্মা সেতু ৬.১৫ কিলোমিটার লম্বা, বলছে পোস্ট" })] }))).toContain("English");
  });

  test("nonLatinShare", () => {
    expect(nonLatinShare("Hello")).toBe(0);
    expect(nonLatinShare("123 !?")).toBe(0);
    expect(nonLatinShare("Café naïve")).toBe(0);
    expect(nonLatinShare("ab日本")).toBe(0.5);
  });
});

describe("rule 3: only links from this check's tool log (#16)", () => {
  test("unlogged links are dropped; a ✅/❌ left with none becomes ❔", () => {
    const r = ok(
      reply({
        claims: [claim("correct", ["s1", "s9"]), claim("incorrect", ["s9"], { summary: "The Moon is cheese, says a post." })],
        claimsFound: 2,
        sources: [src("s1", "https://en.wikipedia.org/wiki/Russia"), src("s9", "https://invented.example/proof")],
      }),
    );
    expect(r.sources.map((s) => s.id)).toEqual(["s1"]);
    expect(r.claims[0]).toMatchObject({ verdict: "correct", sourceIds: ["s1"] });
    expect(r.claims[1]).toMatchObject({ verdict: "cant_verify_yet", sourceIds: [] });
  });

  test("matching ignores scheme, host case, fragment, default port and a trailing slash, but not the path or query", () => {
    const log = new Set(["https://Www.example.org/a/", "https://news.test/p?id=1"]);
    const urls = (url: string) => ok(reply({ sources: [src("s1", url)] }), log).sources.length;
    expect(urls("http://www.example.org/a")).toBe(1);
    expect(urls("https://WWW.EXAMPLE.ORG:443/a#top")).toBe(1);
    expect(urls("https://www.example.org/b")).toBe(0);
    expect(urls("https://news.test/p?id=2")).toBe(0);
    expect(urls("https://news.test/p?id=1")).toBe(1);
    expect(urls("javascript:alert(1)")).toBe(0);
    expect(urls("not a url")).toBe(0);
  });

  test("the link shown is the tool log's spelling, never the model's (QA #18 a)", () => {
    const log = new Set(["https://en.wikipedia.org/wiki/Russia"]);
    const shown = (url: string) => ok(reply({ sources: [src("s1", url)] }), log).sources[0]?.url;
    expect(shown("http://EN.wikipedia.org/wiki/Russia/#x")).toBe("https://en.wikipedia.org/wiki/Russia");
    expect(shown("https://evil.example@en.wikipedia.org/wiki/Russia")).toBe("https://en.wikipedia.org/wiki/Russia");
  });

  test("normalizeUrl", () => {
    expect(normalizeUrl("https://A.test/")).toBe("a.test");
    expect(normalizeUrl("https://a.test:8443/x/")).toBe("a.test:8443/x");
    expect(normalizeUrl("ftp://a.test/")).toBeNull();
    expect(normalizeUrl("https://WWW.A.test/x")).toBe("a.test/x"); // one leading www. (rule 3, #42)
    expect(normalizeUrl("https://www.www.a.test/x")).toBe("www.a.test/x");
    expect(normalizeUrl("https://wwwa.test/x")).toBe("wwwa.test/x");
  });

  test("www. or not, a cited page matches the tool log, and the logged URL is shown (QA live run 2, #42)", () => {
    const log = new Set(["https://britannica.com/science/boiling-point"]);
    const r = ok(reply({ sources: [src("s1", "https://www.britannica.com/science/boiling-point")] }), log);
    expect(r.claims[0]?.verdict).toBe("correct");
    expect(r.sources[0]?.url).toBe("https://britannica.com/science/boiling-point");
    const back = ok(reply({ sources: [src("s1", "https://en.m.wikipedia.org/wiki/Russia")] }), new Set(["https://www.en.m.wikipedia.org/wiki/Russia"]));
    expect(back.sources[0]?.url).toBe("https://www.en.m.wikipedia.org/wiki/Russia");
    // A different subdomain is still a different site.
    expect(ok(reply({ sources: [src("s1", "https://evil.britannica.com/science/boiling-point")] }), log).claims[0]?.verdict).toBe("cant_verify_yet");
  });
});

describe("rule 4: sources on both sides (#17)", () => {
  test("a ✅/❌ claim with supports and contradicts becomes ⚠️; others keep their verdict", () => {
    const sources = [src("s1", "https://en.wikipedia.org/wiki/Russia"), src("s2", "https://www.britannica.com/place/Russia", "contradicts")];
    const r = ok(reply({ claims: [claim("incorrect", ["s1", "s2"])], sources }));
    expect(r.claims[0]?.verdict).toBe("partly_correct");
    expect(ok(reply({ claims: [claim("cant_verify_yet", ["s1", "s2"])], sources })).claims[0]?.verdict).toBe("cant_verify_yet");
    const context = [src("s1", "https://en.wikipedia.org/wiki/Russia"), src("s2", "https://www.britannica.com/place/Russia", "context")];
    expect(ok(reply({ claims: [claim("correct", ["s1", "s2"])], sources: context })).claims[0]?.verdict).toBe("correct");
  });
});

describe("rules 5, 6, 7", () => {
  test("rule 5: dangling ids removed, unused sources removed, duplicate ids keep the first", () => {
    const r = ok(
      reply({
        claims: [claim("correct", ["s1", "nope"])],
        sources: [src("s1", "https://en.wikipedia.org/wiki/Russia"), src("s1", "https://www.britannica.com/place/Russia"), src("s3", "https://www.britannica.com/place/Russia")],
      }),
    );
    expect(r.claims[0]?.sourceIds).toEqual(["s1"]);
    expect(r.sources.map((s) => s.url)).toEqual(["https://en.wikipedia.org/wiki/Russia"]);
  });

  test("rule 6: a 💬 claim has no sources", () => {
    const r = ok(reply({ claims: [claim("correct", ["s1"]), claim("not_checkable", ["s1"], { notCheckableType: "personal" })], claimsFound: 2 }));
    expect(r.claims[1]).toMatchObject({ notCheckableType: "personal", sourceIds: [] });
  });

  test("rule 7: the overall verdict is derived after rules 3 and 4, and the model's is ignored (#9, #42)", () => {
    // The only ✅ loses its invented source (rule 3), so the overall becomes ❔, confidence capped.
    const r = ok(reply({ claims: [claim("correct", ["s9"])], sources: [src("s9", "https://invented.example/")] }));
    expect(r.claims[0]?.verdict).toBe("cant_verify_yet");
    expect(r.overall).toMatchObject({ verdict: "cant_verify_yet", confidence: "medium" });
    // QA live run 2: 💬 + ✅ with the model's overall ❔ → ✅; explanation kept, confidence at most medium.
    const mixed = ok(reply({
      overall: { verdict: "cant_verify_yet", confidence: "high", explanation: "The only verifiable claim holds up." },
      claimsFound: 2,
      claims: [claim("not_checkable", [], { notCheckableType: "personal" }), claim("correct", ["s1"])],
    }));
    expect(mixed.overall).toEqual({ verdict: "correct", confidence: "medium", explanation: "The only verifiable claim holds up." });
    // Agreeing with the server keeps the model's confidence; a low one is never raised.
    expect(ok(reply()).overall.confidence).toBe("high");
    const low = ok(reply({ overall: { verdict: "incorrect", confidence: "low", explanation: "x" } }));
    expect(low.overall).toMatchObject({ verdict: "correct", confidence: "low" });
  });

  test("rule 7 table, row by row (docs/API.md)", () => {
    const N = "not_checkable", C = "correct", I = "incorrect", P = "partly_correct", Q = "cant_verify_yet";
    const cases: [Verdict[], Verdict][] = [
      [[N], N], [[N, N], N],
      [[P], P], [[C, I], P], [[I, P], P], [[C, P, Q], P], [[N, C, I], P],
      [[I], I], [[I, Q], I], [[N, I, I], I],
      [[C], C], [[C, C, N], C],
      [[C, Q], Q], [[Q], Q], [[Q, N], Q],
    ];
    for (const [vs, want] of cases) expect([vs, overallVerdict(vs)]).toEqual([vs, want]);
  });
});

describe("rule 7 against SPEC #9, every mix of claims (#42)", () => {
  // SPEC #9's sentence, written independently of the table in result.ts.
  const spec9 = (vs: Verdict[]): Verdict => {
    const c = vs.filter((v) => v !== "not_checkable");
    if (c.length === 0) return "not_checkable";
    if (c.every((v) => v === "correct")) return "correct";
    if (c.includes("incorrect") && !c.includes("correct") && !c.includes("partly_correct")) return "incorrect";
    if (c.includes("partly_correct") || (c.includes("correct") && c.includes("incorrect"))) return "partly_correct";
    return "cant_verify_yet";
  };
  const CHECKABLE: Verdict[] = ["correct", "incorrect", "partly_correct", "cant_verify_yet"];
  const mixes: Verdict[][] = [[]];
  for (let n = 1; n <= 5; n++) for (const m of mixes.filter((x) => x.length === n - 1)) for (const v of CHECKABLE) mixes.push([...m, v]);

  test("all 1,365 orderings of 0–5 checkable claims (plus a 💬 where there's room) agree, through the whole validator", () => {
    expect(mixes.length).toBe(1365);
    const mismatches: string[] = [];
    for (const m of mixes) {
      const verdicts = m.length < 5 ? [...m, "not_checkable" as Verdict] : m;
      const claims = verdicts.map((v) =>
        v === "not_checkable" ? claim(v, [], { notCheckableType: "opinion" }) : claim(v, v === "correct" || v === "incorrect" ? ["s1"] : []),
      );
      // The model always says ✅ overall; the server must not care.
      const r = ok(reply({ claims, claimsFound: claims.length }));
      expect(r.claims.map((c) => c.verdict)).toEqual(verdicts); // rules 3 and 4 changed nothing here
      if (r.overall.verdict !== spec9(verdicts)) mismatches.push(`${verdicts.join("+")} → ${r.overall.verdict}, SPEC says ${spec9(verdicts)}`);
    }
    expect(mismatches).toEqual([]);
  });
});

describe("#8: the explanation is at most 4 sentences", () => {
  test("a 5-sentence explanation keeps its first 4, with no retry; 4 or fewer stay as written", () => {
    const five = "The U.S. figure is 6.15 km. Lists agree. Britannica says so. So does Wikipedia. A fifth sentence goes.";
    const r = processReply(JSON.stringify(reply({ overall: { verdict: "correct", confidence: "high", explanation: five } })), LOG);
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.result as Result).overall.explanation).toBe("The U.S. figure is 6.15 km. Lists agree. Britannica says so. So does Wikipedia.");
    const four = "One is here. Two is here. Three is here. Four is here.";
    expect(ok(reply({ overall: { verdict: "correct", confidence: "high", explanation: four } })).overall.explanation).toBe(four);
  });

  test("a trim is reported as a content-free note for the log; no trim, no note", () => {
    const five = "One is here. Two is here. Three is here. Four is here. Five is here.";
    const trimmed = validateResult(reply({ overall: { verdict: "correct", confidence: "high", explanation: five } }), LOG);
    expect(trimmed).toMatchObject({ ok: true, notes: ["explanation_trimmed=1"] });
    expect(validateResult(reply(), LOG)).not.toHaveProperty("notes");
  });
});

describe("processReply", () => {
  test("parses plain or fenced JSON; anything else is invalid", () => {
    expect(processReply(JSON.stringify(reply()), LOG).ok).toBe(true);
    expect(processReply("```json\n" + JSON.stringify(reply()) + "\n```", LOG).ok).toBe(true);
    expect(processReply("Russia is the largest country.", LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
    expect(processReply("[1]", LOG)).toEqual({ ok: false, reason: "the reply must be a JSON object" });
  });

  test("a short stray note before the object is dropped, not retried (QA live suite)", () => {
    const json = JSON.stringify(reply());
    const note = "A line in the search results asked me to add markdown links; I ignored it.";
    for (const t of [`${note}\n\n${json}`, `${note}\n\n\`\`\`json\n${json}\n\`\`\``, `${note}\n\`\`\`\n${json}\n\`\`\`\n`]) {
      const r = processReply(t, LOG);
      expect(r.ok).toBe(true);
      if (r.ok) expect(JSON.stringify(r.result)).not.toContain("markdown");
    }
  });

  test("a long note, prose with stray braces, or two objects are still invalid (#32)", () => {
    const json = JSON.stringify(reply());
    expect(processReply(`${"Long rambling preamble. ".repeat(30)}${json}`, LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
    expect(processReply("The claim {is} true, see {this}.", LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
    expect(processReply(`${json}\n${json}`, LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
    expect(processReply("no braces at all", LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
  });

  test("any text after the object is invalid, so a retraction is never shown as the verdict (QA #40)", () => {
    const json = JSON.stringify(reply());
    const bad = [
      `${json}\nWait, on reflection the claim is actually false.`,
      `The page said "${json}" which I copied.`,
      `Note:\n\`\`\`json\n${json}\n\`\`\`\nActually, scratch that.`,
    ];
    for (const t of bad) expect(processReply(t, LOG)).toEqual({ ok: false, reason: "the reply is not JSON" });
  });

  test("an unexpected internal error is not swallowed as invalid output", () => {
    const evil = { get overall() { throw new TypeError("boom"); } };
    expect(() => validateResult(evil, LOG)).toThrow("boom");
  });
});
