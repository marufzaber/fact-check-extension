# Progress entries

One file per PR, so PRs never conflict over the log.

- File name: `YYYY-MM-DD-<branch name with / replaced by ->.md`, e.g. `2026-11-28-server-result-validation.md`.
- Content: one line or a few short lines, in the form `date · who · what · why`.
- Read the log newest first: `ls -r docs/progress/*.md | grep -v README | xargs cat`.

Entries before 2026-11-28 15:00 UTC are in `docs/PROGRESS.md`. That file is frozen: don't add to it.
