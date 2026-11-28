# Live suite

Tests here call **real Claude** on Owner's plan. They never run in CI or in `make check`.
Run them only with `make live`, at most 20 real checks per run, never in a loop (CLAUDE.md).
Name files `*.test.ts`; `bunfig.toml` keeps them out of the default `bun test`.
