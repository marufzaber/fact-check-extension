import { describe, expect, test } from "bun:test";
import { hasValidKey, RateLimiter } from "../src/auth.ts";
import { TEST_KEY } from "./helpers/keys.ts";

const req = (authorization?: string) =>
  new Request("http://x/health", { headers: authorization ? { authorization } : {} });

describe("hasValidKey", () => {
  test("accepts exactly Bearer <key>", () => {
    expect(hasValidKey(req(`Bearer ${TEST_KEY}`), TEST_KEY)).toBe(true);
  });
  test("refuses missing, wrong, differently sized and non-Bearer keys", () => {
    expect(hasValidKey(req(), TEST_KEY)).toBe(false);
    expect(hasValidKey(req(`Bearer ${TEST_KEY.slice(0, -1)}x`), TEST_KEY)).toBe(false);
    expect(hasValidKey(req(`Bearer ${TEST_KEY}x`), TEST_KEY)).toBe(false);
    expect(hasValidKey(req(`Basic ${TEST_KEY}`), TEST_KEY)).toBe(false);
    expect(hasValidKey(req(TEST_KEY), TEST_KEY)).toBe(false);
  });
});

describe("RateLimiter (#41)", () => {
  const opts = { maxFailures: 10, windowMs: 60_000, blockMs: 600_000, maxTracked: 100 };

  test("ten wrong keys within a minute block the address for 10 minutes", () => {
    let t = 0;
    const rl = new RateLimiter(opts, () => t);
    for (let i = 0; i < 9; i++) {
      rl.recordFailure("1.2.3.4");
      t += 1000;
    }
    expect(rl.isBlocked("1.2.3.4")).toBe(false);
    rl.recordFailure("1.2.3.4");
    expect(rl.isBlocked("1.2.3.4")).toBe(true);
    expect(rl.isBlocked("5.6.7.8")).toBe(false);
    t += 600_000 - 1;
    expect(rl.isBlocked("1.2.3.4")).toBe(true);
    t += 1;
    expect(rl.isBlocked("1.2.3.4")).toBe(false);
    // Starts clean after the block: one more failure doesn't re-block.
    rl.recordFailure("1.2.3.4");
    expect(rl.isBlocked("1.2.3.4")).toBe(false);
  });

  test("failures older than the window don't count", () => {
    let t = 0;
    const rl = new RateLimiter(opts, () => t);
    for (let i = 0; i < 10; i++) {
      rl.recordFailure("1.2.3.4");
      t += 7000; // 10 failures over 70 s
    }
    expect(rl.isBlocked("1.2.3.4")).toBe(false);
  });

  test("tracks a bounded number of addresses", () => {
    const rl = new RateLimiter({ ...opts, maxTracked: 3 }, () => 0);
    for (const ip of ["a", "b", "c", "d", "e"]) rl.recordFailure(ip);
    expect(rl.size).toBe(3);
  });

  test("defaults to the SPEC numbers", () => {
    let t = 0;
    const rl = new RateLimiter(undefined, () => t);
    for (let i = 0; i < 10; i++) rl.recordFailure("x");
    expect(rl.isBlocked("x")).toBe(true);
    t = 10 * 60_000;
    expect(rl.isBlocked("x")).toBe(false);
  });
});
