# Manual check: README for strangers (#40)

SPEC #40: the README tells a stranger what the tool does, how it works, how to run their own copy **with their own Claude account**, how to run the tests, and the security notes, and it shows the CI status badge.

Read `README.md` on `main` as someone who has never seen the project. Each line passes only if a stranger could act on it without asking anyone.

| # | Check | Where |
|---|---|---|
| 1 | What it does: select text or right-click an image, get a verdict, a confidence level, claims and sources | top of README |
| 2 | How it works: extension → your server → Claude Code (unmodified, your account); the extension never sees Claude credentials | "How it works" |
| 3 | Run your own copy **with your own Claude account**: a from-scratch path with no Owner-specific host, key or port, and the warning not to share the server or key | "Set it up yourself on Isomux"; generic `docs/DEPLOY.md` for non-Isomux |
| 4 | Run the tests: `make check`, `make e2e`, `make live` (with its cost and its 20-check limit) | "Development" |
| 5 | Security notes: `SECURITY.md` linked; private reporting really enabled (`gh api repos/marufzaber/fact-check-extension/private-vulnerability-reporting` → `enabled: true`); claims match the code (what's stored, what's logged) | "Security", `SECURITY.md` |
| 6 | CI badge present, linking to the workflow, and it renders "passing" on `main` | first lines |

## Results

- 2026-11-29, QA Tester, `main` at `f772bb8` (after #55, #57, #60, #64): 1–6 ✓. Badge renders "passing", and private reporting returns `enabled: true`. The setup guide pins the root step to tag `v0.1.1`, whose `setup-caddy.sh` is generic (checked in the v0.1.1 release review). It runs from a fresh root-owned clone and has `--undo`. The README text is byte-identical to `c3754ca`, the head QA approved on #55.
