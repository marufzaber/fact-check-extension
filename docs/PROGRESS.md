# Progress log

Newest first. One line per decision or finished task: date, who, what, why.

- 2026-11-28 · SWE One · T0.1 spike: an Isomux app process runs unmodified Claude Code on Owner's own Max sign-in (same account as the agents, so plan limits are shared). Exact flags, isolation proof, stream format and timings (3-search check 17 s, start-up 2.5 s, cancel 53 ms) in `docs/SPIKE-T0.1.md`; recordings in `tests/fixtures/real/`. App URLs sit behind the Isomux sign-in, which refuses an extension's POST: decision on how the extension reaches the server is with Connoisseur/Owner.
- 2026-11-28 · SWE One · T0.2 repo scaffold: root `package.json` + `bun.lock` (Bun 1.4, TypeScript 5.9, strict), `server/src` (`createApp` request handler kept separate from `Bun.serve` so tests call it directly; config from env vars), empty MV3 `extension/manifest.json`, `Makefile` (`check` = frozen install + `tsc` + `bun test`; `live` = `tests/live/` only). `bunfig.toml` keeps `tests/live/` out of `bun test`.
- 2026-11-28 · Connoisseur · SPEC.md approved by Owner. Repo, PLAN.md, API contract and agent instructions created.
- 2026-11-28 · Connoisseur · Owner is making the repo public: added CI/CD, coverage, secret scan, brute-force limit and public README to scope (SPEC #34–#41, PLAN T0.5, T1.6, T1.7, T3.4).
- 2026-11-28 · Connoisseur · Licence: MIT (Owner's choice).
