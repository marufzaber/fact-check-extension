// Fails when line coverage of a group of source files drops below the floor (SPEC #35).
// Usage: bun scripts/coverage-floor.ts [coverage/lcov.info]
//
// Bun's lcov only lists files that some test loaded. A source file no test
// loads would be invisible and inflate the number, so this script counts every
// such file as fully uncovered.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const FLOOR = 0.8;

export const GROUPS = [
  { name: "server", root: "server/src" },
  { name: "extension logic", root: "extension/lib" },
];

export interface FileLines {
  found: number;
  hit: number;
}

/** Parses lcov into per-file executable-line counts. */
export function parseLcov(text: string): Map<string, FileLines> {
  const files = new Map<string, FileLines>();
  let current: string | null = null;
  let found = 0;
  let hit = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("SF:")) {
      current = line.slice(3);
      found = 0;
      hit = 0;
    } else if (line.startsWith("DA:") && current !== null) {
      const count = Number(line.slice(3).split(",")[1]);
      found += 1;
      if (count > 0) hit += 1;
    } else if (line === "end_of_record" && current !== null) {
      files.set(current, { found, hit });
      current = null;
    }
  }
  return files;
}

const SOURCE = /\.(ts|js|mjs)$/;
const TEST = /\.(test|spec)\.(ts|js|mjs)$/;

/** Source files (not tests) under `root`, as repo-relative paths with forward slashes. */
export function listSources(root: string, base = "."): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: string[];
    try {
      entries = readdirSync(join(base, rel));
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      const child = `${rel}/${name}`;
      if (statSync(join(base, child)).isDirectory()) walk(child);
      else if (SOURCE.test(name) && !TEST.test(name)) out.push(child);
    }
  };
  walk(root);
  return out;
}

/** Rough count of code lines for a file no test loaded: non-blank, non-comment lines. */
export function countCodeLines(text: string): number {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("//") && !l.startsWith("/*") && !l.startsWith("*")).length;
}

export interface GroupResult {
  name: string;
  files: number;
  found: number;
  hit: number;
  unloaded: string[];
  ratio: number | null;
  ok: boolean;
}

export function checkGroup(
  group: { name: string; root: string },
  lcov: Map<string, FileLines>,
  base = ".",
  floor = FLOOR,
): GroupResult {
  const sources = listSources(group.root, base);
  let found = 0;
  let hit = 0;
  const unloaded: string[] = [];
  for (const file of sources) {
    const lines = lcov.get(file);
    if (lines) {
      found += lines.found;
      hit += lines.hit;
    } else {
      unloaded.push(file);
      found += countCodeLines(readFileSync(join(base, file), "utf8"));
    }
  }
  const ratio = found === 0 ? null : hit / found;
  return { name: group.name, files: sources.length, found, hit, unloaded, ratio, ok: ratio === null || ratio >= floor };
}

export function main(lcovPath = "coverage/lcov.info", base = "."): number {
  const lcov = parseLcov(readFileSync(lcovPath, "utf8"));
  let ok = true;
  for (const group of GROUPS) {
    const r = checkGroup(group, lcov, base);
    if (r.ratio === null) {
      console.log(`coverage ${r.name} (${group.root}): no source files yet`);
      continue;
    }
    const pct = (r.ratio * 100).toFixed(1);
    console.log(`coverage ${r.name} (${group.root}): ${pct}% lines (${r.hit}/${r.found}), floor ${FLOOR * 100}%`);
    for (const f of r.unloaded) console.log(`  no test loads ${f}: counted as uncovered`);
    if (!r.ok) {
      console.error(`FAIL: ${r.name} line coverage ${pct}% is below ${FLOOR * 100}%`);
      ok = false;
    }
  }
  return ok ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv[2]));
