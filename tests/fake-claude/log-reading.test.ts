// The e2e helper reads the fake's JSONL log while fakes append to it (CI flake, #59:
// "JSON Parse error: Unterminated string" from a half-written last line).
import { expect, test } from "bun:test";
import { completeLines } from "../e2e/helpers/server.ts";

test("completeLines keeps only lines that end in a newline", () => {
  expect(completeLines("")).toEqual([]);
  expect(completeLines('{"a":1}\n')).toEqual(['{"a":1}']);
  expect(completeLines('{"a":1}\n{"b":2}\n{"c":')).toEqual(['{"a":1}', '{"b":2}']); // last one still being written
  expect(completeLines('{"a":1}\n\n{"b":2}\n')).toEqual(['{"a":1}', '{"b":2}']);
  for (const l of completeLines('{"a":1}\n{"b":2}\n{"c":')) expect(() => JSON.parse(l)).not.toThrow();
});
