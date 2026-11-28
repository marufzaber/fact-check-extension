// Turns server events into what a card shows (SPEC §3, #7, #8, #10, #18).
// A result that doesn't match docs/API.md is refused whole: no partial or
// made-up result is shown (#32).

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
  for (const s of r.sources) {
    if (!s || !isText(s.id) || sources.has(s.id) || !STANCES[s.stance] || !isText(s.siteName) || !isDate(s.publishedAt ?? null)) {
      return { ok: false };
    }
    const href = safeHref(s.url);
    if (!href) return { ok: false };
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
    if (!Array.isArray(c.sourceIds) || !c.sourceIds.every((id) => sources.has(id))) return { ok: false };
    const nc = c.verdict === "not_checkable" ? NOT_CHECKABLE_TYPES[c.notCheckableType] : undefined;
    if (c.verdict === "not_checkable" && !nc) return { ok: false };
    claims.push({
      ...VERDICTS[c.verdict],
      verdict: c.verdict,
      confidence: CONFIDENCE[c.confidence],
      summary: c.summary,
      reason: c.reason,
      notCheckableType: nc ?? null,
      sourceIds: c.sourceIds,
    });
  }

  return {
    ok: true,
    view: {
      overall: { ...VERDICTS[o.verdict], verdict: o.verdict, confidence: CONFIDENCE[o.confidence] },
      explanation: o.explanation,
      // #10: shown only when more claims were found than checked.
      claimsLine: r.claimsFound > r.claims.length ? `Checked ${r.claims.length} of ${r.claimsFound} claims` : null,
      claims,
      sources: [...sources.values()],
    },
  };
}
