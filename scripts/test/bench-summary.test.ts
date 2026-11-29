import { expect, test } from "bun:test";
import { endMs, row } from "../bench-summary.ts";

const entry = (name: string, overall: string | undefined, ms: number, timing: string[] = [], tools: string[] = []) => ({
  name,
  overall,
  runs: 1,
  tools,
  timing: [...timing, `end outcome=result attempts=1 ms=${ms}`],
});
const t = (rounds: number, init: number, writing: number) => `timing attempt=1 init=${init} first_output=1 tools=none rounds=${rounds} writing=${writing} result=9`;

test("median, nearest-rank p90, verdicts compared with the baseline, tool and run counts", () => {
  const base = { report: [entry("a", "correct", 10_000), entry("b", "incorrect", 12_000), entry("c", "correct", 20_000)] };
  const v = {
    bench: { FC_BENCH_MODEL: "haiku" },
    report: [
      entry("a", "correct", 4_000, [t(1, 800, 2000)], ["WebSearch", "WebFetch"]),
      entry("b", "partly_correct", 6_000, [t(2, 1000, 3000)], ["WebSearch", "WebSearch"]),
      { name: "c", error: "timeout", runs: 1, timing: ["end outcome=timeout attempts=1 ms=120000"] },
    ],
  };
  expect(row("haiku", v, base)).toBe("haiku | 6.0 s | 120.0 s | 1/3 | 3 | 1 | 1.5 | 0.9 | 2.5 | 3 | c:timeout");
  expect(row("baseline", base).split(" | ").slice(0, 4)).toEqual(["baseline", "12.0 s", "20.0 s", "3/3"]);
});

test("old reports without timing lines fall back to the client's seconds", () => {
  expect(endMs({ name: "x", seconds: 13 })).toBe(13_000);
  expect(endMs({ name: "x" })).toBeUndefined();
});
