// QA protection probe for SPEC #34. DO NOT MERGE. This test fails on purpose.
import { expect, test } from "bun:test";
test("deliberately red (QA #34 probe)", () => expect(1).toBe(2));
