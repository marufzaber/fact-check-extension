import { expect, test } from "bun:test";
// Branch-protection probe (T0.5): must be blocked. Never merge.
test("deliberately failing", () => expect(1).toBe(2));
