import { expect, test } from "bun:test";
// CI probe (T0.5): must fail CI. Never merge.
test("deliberately failing", () => expect(1).toBe(2));
