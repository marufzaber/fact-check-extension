// Sentence splitting for #8 ("a 2–4 sentence explanation"). The server trims to 4 with
// it, and the live suite counts with it, so both agree on what a sentence is.
//
// A sentence ends at . ! or ? (plus any closing quote or bracket), followed by
// whitespace and then a capital, a digit or an opening quote or bracket. Not at:
// a decimal ("6.15 km": no space), dotted abbreviations ("U.S.", "e.g.", "i.e."),
// single-letter initials ("J. K. Rowling") or common short abbreviations ("Dr.", "vs.").

const END = /[.!?]+["”’)\]]*(?=\s+["“‘'(\[]?[A-Z0-9])/g;
const ABBREVIATION =
  /(?:\b(?:[A-Za-z]\.){2,}|\b[A-Z]\.|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|Ft|vs|approx|ca|cf|al|No|Nos|Fig|Vol|pp|Inc|Ltd|Co|Corp|Gen|Lt|Col|Sgt|Capt|Gov|Sen|Rep|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.)$/;

/** The text's sentences, in order, each trimmed; whitespace-only text has none. */
export function splitSentences(text: string): string[] {
  const s = text.trim();
  if (!s) return [];
  const out: string[] = [];
  let start = 0;
  for (const m of s.matchAll(END)) {
    const end = (m.index ?? 0) + m[0].length;
    // A lone "." after an abbreviation or an initial doesn't end the sentence.
    if (m[0].startsWith(".") && !m[0].startsWith("..") && ABBREVIATION.test(s.slice(start, (m.index ?? 0) + 1))) continue;
    out.push(s.slice(start, end).trim());
    start = end;
  }
  const rest = s.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/** The first `max` sentences of the text, exactly as written; the text itself if it has no more. */
export function firstSentences(text: string, max: number): string {
  const all = splitSentences(text);
  if (all.length <= max) return text;
  return all.slice(0, max).join(" ");
}
