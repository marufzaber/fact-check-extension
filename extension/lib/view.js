// Turns server events into what a card shows (SPEC §3, #7, #8, #10, #18).
// A result that doesn't match docs/API.md is refused whole: no partial or
// made-up result is shown (#32). The one exception: a source whose link isn't
// http(s) is dropped (the server already filters these), and API.md rules 3
// and 7 are re-applied to what's left.

export const VERDICTS = Object.freeze({
  correct: { icon: "✅", label: "Correct" },
  incorrect: { icon: "❌", label: "Incorrect" },
  partly_correct: { icon: "⚠️", label: "Partly correct / misleading" },
  cant_verify_yet: { icon: "❔", label: "Can't verify yet" },
  not_checkable: { icon: "💬", label: "Not checkable" },
});

export const CONFIDENCE = Object.freeze({ high: "High", medium: "Medium", low: "Low" });

export const NOT_CHECKABLE_TYPES = Object.freeze({
  personal: "personal claim",
  opinion: "opinion",
  satire: "joke/satire",
  prediction: "prediction",
});

export const STANCES = Object.freeze({ supports: "Supports", contradicts: "Contradicts", context: "Context" });

/** The live step line (#7), e.g. "Searching: Padma Bridge length…". */
export function progressText({ step, detail } = {}) {
  const d = typeof detail === "string" ? detail.trim() : "";
  switch (step) {
    case "finding_claims":
      return "Finding claims…";
    case "searching":
      return d ? `Searching: ${d}…` : "Searching…";
    case "reading":
      return d ? `Reading: ${d}…` : "Reading…";
    case "writing":
      return "Writing verdict…";
    default:
      return d ? `${d}…` : "Working…";
  }
}

/** Only http(s) links are ever shown (Connoisseur's condition 4). */
export function safeHref(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

const DECISIVE = new Set(["correct", "incorrect"]);

/**
 * API.md rule 7: the overall verdict follows from the checkable claims (all but
 * 💬), first matching row wins. The server already does this; the panel applies
 * it again only after it drops a source itself, so the card can't contradict itself.
 */
export function overallFromClaims(verdicts) {
  const v = verdicts.filter((x) => x !== "not_checkable");
  const has = (x) => v.includes(x);
  if (v.length === 0) return "not_checkable";
  if (has("partly_correct") || (has("correct") && has("incorrect"))) return "partly_correct";
  if (has("incorrect") && !has("correct")) return "incorrect";
  if (v.every((x) => x === "correct")) return "correct";
  return "cant_verify_yet";
}
const isText = (v) => typeof v === "string" && v.trim() !== "";
const isDate = (v) => v === null || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));

/**
 * @returns {{ok: true, view: object} | {ok: false}}
 */
export function resultView(result) {
  const r = result;
  if (!r || typeof r !== "object") return { ok: false };
  const o = r.overall;
  if (!o || !VERDICTS[o.verdict] || !CONFIDENCE[o.confidence] || !isText(o.explanation)) return { ok: false };
  if (!Array.isArray(r.claims) || r.claims.length < 1 || r.claims.length > 5) return { ok: false };
  if (!Number.isInteger(r.claimsFound) || r.claimsFound < r.claims.length) return { ok: false };
  if (!Array.isArray(r.sources)) return { ok: false };

  const sources = new Map();
  const ids = new Set();
  for (const s of r.sources) {
    if (!s || !isText(s.id) || ids.has(s.id) || !STANCES[s.stance] || !isText(s.siteName) || !isDate(s.publishedAt ?? null)) {
      return { ok: false };
    }
    ids.add(s.id);
    const href = safeHref(s.url);
    if (!href) continue; // dropped, never shown as a link
    sources.set(s.id, {
      id: s.id,
      href,
      siteName: s.siteName,
      title: isText(s.title) ? s.title : s.siteName,
      publishedAt: s.publishedAt ?? null,
      stance: STANCES[s.stance],
    });
  }

  const claims = [];
  for (const c of r.claims) {
    if (!c || !VERDICTS[c.verdict] || !CONFIDENCE[c.confidence] || !isText(c.summary) || !isText(c.reason)) return { ok: false };
    if (!Array.isArray(c.sourceIds) || !c.sourceIds.every((id) => ids.has(id))) return { ok: false };
    const nc = c.verdict === "not_checkable" ? NOT_CHECKABLE_TYPES[c.notCheckableType] : undefined;
    if (c.verdict === "not_checkable" && !nc) return { ok: false };
    const sourceIds = c.sourceIds.filter((id) => sources.has(id));
    // API.md rule 3: a ✅/❌ claim left with no sources can't stand (#16).
    const verdict = DECISIVE.has(c.verdict) && sourceIds.length === 0 ? "cant_verify_yet" : c.verdict;
    claims.push({
      ...VERDICTS[verdict],
      verdict,
      confidence: CONFIDENCE[c.confidence],
      summary: c.summary,
      reason: c.reason,
      notCheckableType: nc ?? null,
      sourceIds,
    });
  }

  // The server's overall verdict is shown as sent. Only if the panel itself
  // changed a claim (a dropped source, rule 3 above) is rule 7 re-applied; if
  // that changes the verdict, confidence is at most medium.
  const changed = claims.some((c, i) => c.verdict !== r.claims[i].verdict);
  const overallVerdict = changed ? overallFromClaims(claims.map((c) => c.verdict)) : o.verdict;
  const confidence = overallVerdict !== o.verdict && o.confidence === "high" ? "medium" : o.confidence;

  return {
    ok: true,
    view: {
      overall: { ...VERDICTS[overallVerdict], verdict: overallVerdict, confidence: CONFIDENCE[confidence] },
      explanation: o.explanation,
      // #10: shown only when more claims were found than checked.
      claimsLine: r.claimsFound > r.claims.length ? `Checked ${r.claims.length} of ${r.claimsFound} claims` : null,
      claims,
      sources: [...sources.values()],
    },
  };
}
