import { expect, test } from "bun:test";
import { createPendingQueue, PENDING_TTL_MS } from "../lib/pending.js";

const c = (id) => ({ id });

test("each window takes only its own checks, oldest first, once", () => {
  const q = createPendingQueue();
  q.add(c("a1"), 1);
  q.add(c("b1"), 2);
  q.add(c("a2"), 1);
  expect(q.take(1)).toEqual([c("a1"), c("a2")]);
  expect(q.take(1)).toEqual([]);
  expect(q.size).toBe(1);
  expect(q.take(2)).toEqual([c("b1")]);
});

test("drop removes a check whose panel failed to open", () => {
  const q = createPendingQueue();
  q.add(c("a"), 1);
  q.add(c("b"), 1);
  q.drop("a");
  expect(q.take(1)).toEqual([c("b")]);
});

test("checks nobody takes expire (#22)", () => {
  let t = 1000;
  const q = createPendingQueue({ ttlMs: 50, now: () => t });
  q.add(c("old"), 1);
  t += 49;
  q.add(c("new"), 1);
  t += 1;
  expect(q.take(1)).toEqual([c("new")]);
  q.add(c("x"), 1);
  t += 50;
  expect(q.size).toBe(0);
});

test("default TTL is a few seconds", () => {
  expect(PENDING_TTL_MS).toBe(10_000);
});
