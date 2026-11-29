// Turns Claude's final reply into a Result that follows docs/API.md exactly
// (rules 1–7). A reply in the wrong shape, or not in English, is rejected so the
// runner retries once (#32). Everything else is repaired, never invented.
import type { ProcessResult } from "./checks.ts";
import { firstSentences } from "./sentences.ts";

export const VERDICTS = ["correct", "incorrect", "partly_correct", "cant_verify_yet", "not_checkable"] as const;
export const CONFIDENCES = ["high", "medium", "low"] as const;
export const NOT_CHECKABLE_TYPES = ["personal", "opinion", "satire", "prediction"] as const;
export const STANCES = ["supports", "contradicts", "context"] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface Source {
  id: string;
  url: string;
  siteName: string;
  title: string;
  publishedAt: string | null;
  stance: (typeof STANCES)[number];
}
export interface Claim {
  summary: string;
  verdict: Verdict;
  confidence: (typeof CONFIDENCES)[number];
  reason: string;
  notCheckableType: (typeof NOT_CHECKABLE_TYPES)[number] | null;
  sourceIds: string[];
}
export interface Result {
  overall: { verdict: Verdict; confidence: (typeof CONFIDENCES)[number]; explanation: string };
  claimsFound: number;
  claims: Claim[];
  sources: Source[];
}

export const MAX_CLAIMS = 5;
/** #8: the overall explanation is 2–4 sentences; a longer one keeps its first 4. */
export const MAX_EXPLANATION_SENTENCES = 4;
/** Share of letters allowed in non-Latin scripts before text counts as not English (#11, QA Q8). */
export const MAX_NON_LATIN_SHARE = 0.2;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

class Invalid extends Error {}
function need(cond: unknown, what: string): asserts cond {
  if (!cond) throw new Invalid(what);
}

function text(v: unknown, what: string, max: number): string {
  need(typeof v === "string" && v.trim() !== "", `${what} must be a non-empty string`);
  return (v as string).replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Letters in non-Latin scripts, as a share of all letters. Quoted or bracketed
 * words are left out, so quoting the original wording ("পদ্মা সেতু") stays English.
 */
export function nonLatinShare(s: string): number {
  const unquoted = s.replace(/"[^"]*"|“[^”]*”|‘[^’]*’|«[^»]*»|\([^)]*\)/g, " ");
  const letters = unquoted.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  return (letters.length - latin) / letters.length;
}

/** The form of a URL used to compare a cited link with the tool log. */
export function normalizeUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  // WebFetch upgrades http to https, so the scheme doesn't matter; neither do
  // the fragment, a default port, a trailing slash or one leading "www." (rule 3).
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  return `${host}${u.port ? `:${u.port}` : ""}${path}${u.search}`;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Source";
  }
}

/** Stray text before the JSON object that is tolerated (and dropped, never shown). */
export const MAX_STRAY_CHARS = 500;

/**
 * Parses the reply text: one JSON object, optionally in a ```json fence. A short
 * stray note before it (models sometimes remark on a tool's formatting reminder)
 * is dropped instead of costing a whole retry. Nothing but a closing fence may
 * follow the object: a note after it could retract the verdict. Anything else, a
 * longer note, or anything that isn't exactly one object counts as invalid (#32).
 */
export function parseReply(textIn: string): unknown {
  const text = textIn.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  try {
    return JSON.parse(fenced?.[1] ?? text);
  } catch (e) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) throw e;
    if (!/^\s*(?:```)?$/.test(text.slice(end + 1))) throw e;
    // An opening fence just before the object is fine; the note itself must be short.
    if (text.slice(0, start).replace(/```(?:json)?\s*$/, "").trim().length > MAX_STRAY_CHARS) throw e;
    return JSON.parse(text.slice(start, end + 1));
  }
}

/**
 * API rule 7: the overall verdict from the claims' verdicts (after rules 3 and 4).
 * 💬 claims don't count. Rows are checked top to bottom, as in docs/API.md.
 */
export function overallVerdict(verdicts: readonly Verdict[]): Verdict {
  const v = new Set(verdicts.filter((x) => x !== "not_checkable"));
  if (v.size === 0) return "not_checkable";
  if (v.has("partly_correct") || (v.has("correct") && v.has("incorrect"))) return "partly_correct";
  if (v.has("incorrect")) return "incorrect"; // no ✅ here, or the row above matched
  if (v.size === 1 && v.has("correct")) return "correct";
  return "cant_verify_yet";
}

export function validateResult(raw: unknown, toolLog: ReadonlySet<string>): ProcessResult {
  try {
    const notes: string[] = [];
    const result = build(raw, toolLog, notes);
    return notes.length ? { ok: true, result, notes } : { ok: true, result };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, reason: e.message };
    throw e;
  }
}

/** `notes` collects fixed, content-free markers for the server log (e.g. "explanation_trimmed=1"). */
function build(raw: unknown, toolLog: ReadonlySet<string>, notes: string[] = []): Result {
  need(isObj(raw), "the reply must be a JSON object");
  const o = raw.overall;
  need(isObj(o), "overall is missing");
  need(oneOf(VERDICTS, o.verdict), "overall.verdict is not one of the five labels");
  need(oneOf(CONFIDENCES, o.confidence), "overall.confidence is invalid");
  // #8: at most 4 sentences. Trimmed here, never retried (Connoisseur, 2026-11-29).
  const written = text(o.explanation, "overall.explanation", 2000);
  const explanation = firstSentences(written, MAX_EXPLANATION_SENTENCES);
  if (explanation !== written) notes.push("explanation_trimmed=1");
  const overall = { verdict: o.verdict, confidence: o.confidence, explanation };

  need(Array.isArray(raw.claims) && raw.claims.length > 0, "claims must be a non-empty list");
  const allClaims = raw.claims as unknown[];
  // Rule 1: at most 5 claims; keep the first 5 and the count of claims found. No retry.
  const claims: Claim[] = allClaims.slice(0, MAX_CLAIMS).map((c, i) => {
    need(isObj(c), `claims[${i}] must be an object`);
    need(oneOf(VERDICTS, c.verdict), `claims[${i}].verdict is not one of the five labels`);
    need(oneOf(CONFIDENCES, c.confidence), `claims[${i}].confidence is invalid`);
    const notCheckable = c.verdict === "not_checkable";
    if (notCheckable) need(oneOf(NOT_CHECKABLE_TYPES, c.notCheckableType), `claims[${i}].notCheckableType is required for not_checkable`);
    need(c.sourceIds === undefined || (Array.isArray(c.sourceIds) && c.sourceIds.every((s) => typeof s === "string")), `claims[${i}].sourceIds must be a list of ids`);
    return {
      summary: text(c.summary, `claims[${i}].summary`, 300),
      verdict: c.verdict,
      confidence: c.confidence,
      reason: text(c.reason, `claims[${i}].reason`, 500),
      notCheckableType: notCheckable ? (c.notCheckableType as Claim["notCheckableType"]) : null,
      // Rule 6: a not_checkable claim has no sources.
      sourceIds: notCheckable ? [] : [...new Set((c.sourceIds as string[] | undefined) ?? [])],
    };
  });
  const found = typeof raw.claimsFound === "number" && Number.isInteger(raw.claimsFound) ? raw.claimsFound : 0;
  const claimsFound = Math.max(found, allClaims.length);

  // Rule 2: user-facing text in English.
  for (const [what, s] of [
    ["overall.explanation", overall.explanation],
    ...claims.flatMap((c, i) => [[`claims[${i}].summary`, c.summary], [`claims[${i}].reason`, c.reason]]),
  ] as [string, string][]) {
    need(nonLatinShare(s) <= MAX_NON_LATIN_SHARE, `${what} is not in English`);
  }

  need(raw.sources === undefined || Array.isArray(raw.sources), "sources must be a list");
  // Normalised form → the URL exactly as Claude Code got or opened it. The panel shows that one,
  // never the model's spelling (which could carry "user@host" tricks or http:// instead of https://).
  const logged = new Map<string, string>();
  for (const u of toolLog) {
    const n = normalizeUrl(u);
    if (n !== null && !logged.has(n)) logged.set(n, u);
  }
  const sources: Source[] = [];
  const seen = new Set<string>();
  for (const [i, s] of ((raw.sources as unknown[] | undefined) ?? []).entries()) {
    need(isObj(s), `sources[${i}] must be an object`);
    need(typeof s.id === "string" && s.id !== "", `sources[${i}].id is missing`);
    need(typeof s.url === "string", `sources[${i}].url is missing`);
    need(oneOf(STANCES, s.stance), `sources[${i}].stance is invalid`);
    if (seen.has(s.id as string)) continue;
    seen.add(s.id as string);
    // Rule 3: only links Claude actually got from a search or opened in this check.
    const norm = normalizeUrl(s.url as string);
    const url = norm === null ? undefined : logged.get(norm);
    if (url === undefined) continue;
    sources.push({
      id: s.id as string,
      url,
      siteName: typeof s.siteName === "string" && s.siteName.trim() ? s.siteName.trim().slice(0, 100) : hostLabel(url),
      title: typeof s.title === "string" && s.title.trim() ? s.title.replace(/\s+/g, " ").trim().slice(0, 300) : hostLabel(url),
      publishedAt: typeof s.publishedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt) ? s.publishedAt : null,
      stance: s.stance,
    });
  }

  // Rule 5: ids point at existing sources.
  const byId = new Map(sources.map((s) => [s.id, s]));
  for (const c of claims) c.sourceIds = c.sourceIds.filter((id) => byId.has(id));

  for (const c of claims) {
    // Rule 3: a ✅/❌ claim left with no sources can't stand.
    if ((c.verdict === "correct" || c.verdict === "incorrect") && c.sourceIds.length === 0) c.verdict = "cant_verify_yet";
    // Rule 4: sources on both sides can't give a ✅/❌.
    const stances = new Set(c.sourceIds.map((id) => byId.get(id)?.stance));
    if ((c.verdict === "correct" || c.verdict === "incorrect") && stances.has("supports") && stances.has("contradicts")) {
      c.verdict = "partly_correct";
    }
  }
  // Rule 7: the overall verdict follows from the claims, whatever the model said.
  const derived = overallVerdict(claims.map((c) => c.verdict));
  if (derived !== overall.verdict) {
    overall.verdict = derived;
    if (overall.confidence === "high") overall.confidence = "medium";
  }

  // Rule 5: drop sources no claim uses.
  const used = new Set(claims.flatMap((c) => c.sourceIds));
  return { overall, claimsFound, claims, sources: sources.filter((s) => used.has(s.id)) };
}

/** The runner's result processor: parse, then validate against the tool log. */
export function processReply(replyText: string, toolLog: ReadonlySet<string>): ProcessResult {
  let raw: unknown;
  try {
    raw = parseReply(replyText);
  } catch {
    return { ok: false, reason: "the reply is not JSON" };
  }
  return validateResult(raw, toolLog);
}
