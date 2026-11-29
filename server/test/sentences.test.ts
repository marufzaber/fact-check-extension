import { describe, expect, test } from "bun:test";
import { firstSentences, sentenceEnds, splitSentences } from "../src/sentences.ts";

describe("splitSentences (#8)", () => {
  test("ends at . ! ? followed by a space and a capital, digit or opening quote", () => {
    expect(splitSentences("One. Two! Three? 4 is a digit. “Quoted” starts here.")).toEqual([
      "One.", "Two!", "Three?", "4 is a digit.", "“Quoted” starts here.",
    ]);
    expect(splitSentences('He said "stop." Then he left.')).toEqual(['He said "stop."', "Then he left."]);
    expect(splitSentences("It ended (in 1998.) Then it began again.")).toEqual(["It ended (in 1998.)", "Then it began again."]);
  });

  test("decimals, dotted abbreviations, initials and titles don't end a sentence (Connoisseur's cases)", () => {
    expect(splitSentences("The Padma Bridge is 6.15 km long. It opened in 2022.")).toEqual(["The Padma Bridge is 6.15 km long.", "It opened in 2022."]);
    expect(splitSentences("The U.S. Army disagrees. So does the U.K. Met Office.")).toEqual(["The U.S. Army disagrees.", "So does the U.K. Met Office."]);
    expect(splitSentences("Some sources, e.g. Britannica, agree. Others, i.e. blogs, don't.")).toHaveLength(2);
    expect(splitSentences("J. K. Rowling wrote it. Dr. Smith reviewed it. It sold vs. Tolkien well.")).toEqual([
      "J. K. Rowling wrote it.", "Dr. Smith reviewed it.", "It sold vs. Tolkien well.",
    ]);
    expect(splitSentences("Wait... What happened? Nothing.")).toEqual(["Wait...", "What happened?", "Nothing."]);
  });

  test("QA's cases on #73: Mt./St./Dr. before a capital, No. 5, approx. 5, …, ?!, a closing quote, Bangla ।", () => {
    expect(splitSentences("Mt. Everest is 8,849 m tall. St. Paul agrees. Dr. Lee too.")).toEqual(["Mt. Everest is 8,849 m tall.", "St. Paul agrees.", "Dr. Lee too."]);
    expect(splitSentences("It is No. 5 on the list. It costs approx. 5 dollars.")).toEqual(["It is No. 5 on the list.", "It costs approx. 5 dollars."]);
    expect(splitSentences("Sources differ, e.g. Britannica. Others, i.e. NASA, agree.")).toHaveLength(2);
    expect(splitSentences("It went on… Then it stopped.")).toEqual(["It went on…", "Then it stopped."]);
    expect(splitSentences("Really?! Yes.")).toEqual(["Really?!", "Yes."]);
    expect(splitSentences("The minister said, “It is open.” Then the bridge closed.")).toEqual(["The minister said, “It is open.”", "Then the bridge closed."]);
    expect(splitSentences('He said "It is open." Then it closed.')).toEqual(['He said "It is open."', "Then it closed."]);
    expect(splitSentences("সেতুটি খোলা। The bridge is open.")).toEqual(["সেতুটি খোলা।", "The bridge is open."]);
  });

  test("QA's second probe on #73: lowercase single letters and est. don't end a sentence; No. only before a digit", () => {
    expect(splitSentences("The wall was built c. 1500 BC. It is long.")).toEqual(["The wall was built c. 1500 BC.", "It is long."]);
    expect(splitSentences("The firm, est. 1990 in Ohio, agrees. It is old.")).toEqual(["The firm, est. 1990 in Ohio, agrees.", "It is old."]);
    expect(splitSentences("See p. 12 of the report. It agrees.")).toEqual(["See p. 12 of the report.", "It agrees."]);
    expect(splitSentences("The Pacific (c. 165 million km²) is largest. Ok.")).toEqual(["The Pacific (c. 165 million km²) is largest.", "Ok."]);
    expect(splitSentences("Is it visible from the Moon? No. The wall is too narrow.")).toEqual(["Is it visible from the Moon?", "No.", "The wall is too narrow."]);
    expect(splitSentences("Russia is No. 1 by area. Canada is No. 2. Ok.")).toEqual(["Russia is No. 1 by area.", "Canada is No. 2.", "Ok."]);
    expect(splitSentences("The claim cites Fig. 2 of the paper. She was born Jan. 5 1990. Gen. Z disagrees.")).toHaveLength(3);
    expect(splitSentences("He scored 3 vs. 2. Then left.")).toEqual(["He scored 3 vs. 2.", "Then left."]);
    expect(splitSentences("Costs rose, incl. Taxes and excl. Fees, esp. In 2020. Ok.")).toEqual(["Costs rose, incl. Taxes and excl. Fees, esp. In 2020.", "Ok."]);
    expect(splitSentences("The poet (fl. 1200 AD) wrote it. Ok.")).toEqual(["The poet (fl. 1200 AD) wrote it.", "Ok."]);
    // A sentence-4 abbreviation is never cut off (the case that broke trimming).
    expect(firstSentences("One. Two. Three. The wall was built c. 700 BC. Five.", 4)).toBe("One. Two. Three. The wall was built c. 700 BC.");
    expect(firstSentences("One.\nTwo.\n\nThree. Four.  Five. Six.", 4)).toBe("One.\nTwo.\n\nThree. Four.");
  });

  test("sentenceEnds are offsets into the original string, after its leading space", () => {
    expect(sentenceEnds("  One. Two.  ")).toEqual([6, 11]);
    expect(sentenceEnds("")).toEqual([]);
  });

  test("lowercase after a stop, no final stop, and empty text", () => {
    expect(splitSentences("It is 3 p.m. now. later text.")).toEqual(["It is 3 p.m. now. later text."]);
    expect(splitSentences("No final stop here")).toEqual(["No final stop here"]);
    expect(splitSentences("   ")).toEqual([]);
  });
});

describe("firstSentences", () => {
  const five = "Russia is the largest country. Canada is second. The U.S. is third. China is fourth. Brazil is fifth.";
  test("keeps the first N sentences exactly as written", () => {
    expect(firstSentences(five, 4)).toBe("Russia is the largest country. Canada is second. The U.S. is third. China is fourth.");
    expect(splitSentences(firstSentences(five, 4))).toHaveLength(4);
  });
  test("exactly 4 sentences stay byte-identical, odd spacing and all", () => {
    const four = "One  is here.   Two is here! Three: “quoted.”  Four ends here…";
    expect(firstSentences(four, 4)).toBe(four);
  });

  test("the cut is the original string up to the end of sentence 4, never rejoined pieces", () => {
    const five = "One is here.  Two is here.\tThree is here. Four is here. Five goes.";
    expect(firstSentences(five, 4)).toBe("One is here.  Two is here.\tThree is here. Four is here.");
  });

  test("when it finds fewer than 2 sentences it never cuts (Connoisseur)", () => {
    expect(firstSentences("one long unpunctuated run of words", 1)).toBe("one long unpunctuated run of words");
  });

  test("returns shorter text unchanged", () => {
    expect(firstSentences("One. Two.", 4)).toBe("One. Two.");
    expect(firstSentences("Area is 17.1 million km². Lists agree.", 4)).toBe("Area is 17.1 million km². Lists agree.");
  });
});
