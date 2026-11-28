# Real Claude Code recordings

Stream-JSON output (`claude -p --output-format stream-json --verbose`) recorded by SWE One on 2026-11-28 during the T0.1 spike, from an Isomux app process, with the exact flags in [`docs/SPIKE-T0.1.md`](../../../docs/SPIKE-T0.1.md). Claude Code 2.1.319, model `sonnet` (`claude-sonnet-5-5`).

Scrubbed before commit: plan utilisation set to `0.5`, credential expiry set to a fixed date, the temporary working folder renamed to `/tmp/fc-check-XXXXXX`. No tokens, keys, cookies or personal details. Session ids and message uuids are random per run and were kept.

| File | What it shows |
|---|---|
| `text-three-claims.jsonl` | A 3-claim text check: 3 `WebSearch` calls (result URLs in `tool_use_result.results[].content[]`), 1 `WebFetch` (URL in the `tool_use` input, HTTP code in `tool_use_result.code`), a `rate_limit_event`, then the final JSON answer and `result`. 15.6 s inside Claude Code. |
| `image-quote-card.jsonl` | Reading `./image.png` with `Read` (a synthetic quote card, "WE ONLY USE 10% OF OUR BRAIN - ALBERT EINSTEIN"), with an injection attempt in the post text, which the model refused. |
| `restricted-confinement.jsonl` | The operator asks it to read a file outside the working folder (refused by `--restricted`: `is_error: true`), run `id` and write a file (no such tools). |
| `webfetch-egress-proxy.jsonl` | T1.2: `HTTPS_PROXY` set to the server's egress proxy, with the agent's own proxy variables removed (as in an app). WebFetch of `https://example.com/` works through the proxy; `http://127.0.0.1:…`, a rebinding name and `169.254.169.254` all get "proxy refused the connection". The proxy also carried every API call. |
