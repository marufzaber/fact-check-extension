import { describe, expect, test } from "bun:test";
import { firstSentences, splitSentences } from "../src/sentences.ts";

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
  test("returns shorter text unchanged", () => {
    expect(firstSentences("One. Two.", 4)).toBe("One. Two.");
    expect(firstSentences("Area is 17.1 million km². Lists agree.", 4)).toBe("Area is 17.1 million km². Lists agree.");
  });
});
