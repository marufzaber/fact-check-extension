import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Writes an executable stand-in for `claude` that runs the given shell body. Returns its path. */
export function stubClaude(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "stub-claude-"));
  const path = join(dir, "claude");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
