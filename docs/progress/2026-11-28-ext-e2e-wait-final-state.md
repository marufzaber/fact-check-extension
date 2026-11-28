# 2026-11-28 · ext/e2e-wait-final-state (SWE Two)

**Test fix, no product change.** QA saw `extension-mock.spec.ts` flake in CI (on #51) and locally: the first test's
`while (!done)` poll only exited on `done`, so a card that ended in `error` or `cancelled`, or stayed stuck, spun until
bun's 30 s timeout. The loop kept running after teardown, and the next 8 tests failed with "Target page, context or
browser has been closed", and the log never said what the card showed.

Now the test records step texts with a MutationObserver in the page (as `real-server.spec.ts` does) and stops at any
final state (`done`, `error`, `cancelled`) or after 15 s. It then asserts `done` and prints the card's state and
`.status` text when it isn't. Assertions are unchanged; none were weakened.
