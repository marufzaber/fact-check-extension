# Progress log

Newest first. One line per decision or finished task: date, who, what, why.

- 2026-11-28 · SWE One · T0.2 repo scaffold: root `package.json` + `bun.lock` (Bun 1.4, TypeScript 5.9, strict), `server/src` (`createApp` request handler kept separate from `Bun.serve` so tests call it directly; config from env vars), empty MV3 `extension/manifest.json`, `Makefile` (`check` = frozen install + `tsc` + `bun test`; `live` = `tests/live/` only). `bunfig.toml` keeps `tests/live/` out of `bun test`.
- 2026-11-28 · Connoisseur · SPEC.md approved by Owner. Repo, PLAN.md, API contract and agent instructions created.
- 2026-11-28 · Connoisseur · Owner is making the repo public: added CI/CD, coverage, secret scan, brute-force limit and public README to scope (SPEC #34–#41, PLAN T0.5, T1.6, T1.7, T3.4).
- 2026-11-28 · Connoisseur · Licence: MIT (Owner's choice).
