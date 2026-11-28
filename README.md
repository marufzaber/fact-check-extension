# Fact Check

A personal Chrome extension: select text (or right-click an image) on any website, choose **Fact Check**, and read a verdict, a short explanation and real source links in Chrome's side panel.

Checks run on the owner's Claude subscription, through unmodified Claude Code on the owner's Isomux server. Phase A is for the owner only.

| Path | What |
|---|---|
| `SPEC.md` | What we are building. Approved by Owner. The source of truth. |
| `PLAN.md` | Tasks, owners, order. |
| `CLAUDE.md` | Rules every agent on this project follows. |
| `docs/API.md` | Contract between the extension and the server. |
| `docs/PROGRESS.md` | Progress log and decisions. |
| `docs/agents/` | Instructions for the agents on this project. |
| `server/` | The fact-check service (Bun + TypeScript), run as an Isomux app. |
| `extension/` | The Chrome extension (Manifest V3, plain JavaScript, no build step). |
| `tests/` | Acceptance tests, fixtures, the fake Claude. |
