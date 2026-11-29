// Sentence splitting for #8 ("a 2–4 sentence explanation"). The server trims to 4 with
// it, and the live suite counts with it, so both agree on what a sentence is.
//
// A sentence ends at . ! ? … or । (any run of them, plus closing quotes or brackets),
// followed by whitespace and then a capital, a digit or an opening quote or bracket.
// Not at: a decimal ("6.15 km": no space), dotted abbreviations ("U.S.", "e.g.", "i.e."),
// single letters ("J. K. Rowling", "c. 1500 BC", "p. 12") or common short abbreviations
// ("Mt.", "Dr.", "est. 1990", "approx. 5", and "No. 5" before a digit only). When unsure, it finds fewer sentences, never more: a
// sentence-final abbreviation ("…in the U.S. The bridge…") is read as one sentence.

const END = /[.!?…।]+["”’)\]]*(?=\s+["“‘'(\[]?[A-Z0-9])/g;
const ABBREVIATION =
  /(?:\b(?:[A-Za-z]\.){2,}|\b[A-Za-z]\.|\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|Ft|vs|approx|est|incl|excl|esp|fl|ca|cf|al|Fig|Figs|Vol|pp|Inc|Ltd|Co|Corp|Gen|Lt|Col|Sgt|Capt|Gov|Sen|Rep|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.)$/;
/** "No." / "Nos." abbreviate "number" only before a digit ("No. 5"); "…Moon? No. The wall…" is a sentence. */
const NUMBER_ABBREVIATION = /\bNos?\.$/;

/** Where each sentence ends: offsets into `text` just past its final punctuation (and quote), plus the text's end. */
export function sentenceEnds(text: string): number[] {
  const lead = text.length - text.trimStart().length;
  const s = text.trim();
  if (!s) return [];
  const ends: number[] = [];
  let start = 0;
  for (const m of s.matchAll(END)) {
    const at = m.index ?? 0;
    // A single "." after an abbreviation or an initial doesn't end the sentence.
    if (m[0][0] === "." && m[0][1] !== ".") {
      const upToStop = s.slice(start, at + 1);
      if (ABBREVIATION.test(upToStop)) continue;
      if (NUMBER_ABBREVIATION.test(upToStop) && /^\s+[0-9]/.test(s.slice(at + m[0].length))) continue;
    }
    start = at + m[0].length;
    ends.push(lead + start);
  }
  if (s.slice(start).trim()) ends.push(lead + s.length);
  return ends;
}

/** The text's sentences, in order, each trimmed; whitespace-only text has none. */
export function splitSentences(text: string): string[] {
  let from = 0;
  return sentenceEnds(text).map((end) => {
    const piece = text.slice(from, end).trim();
    from = end;
    return piece;
  });
}

/**
 * The text cut right after its `max`-th sentence: the original string, never rejoined.
 * The text itself when it has `max` sentences or fewer, or when fewer than 2 were found
 * (the splitter is unsure, and untrimmed beats broken text).
 */
export function firstSentences(text: string, max: number): string {
  const ends = sentenceEnds(text);
  if (ends.length <= max || ends.length < 2) return text;
  return text.slice(0, ends[max - 1]);
}
