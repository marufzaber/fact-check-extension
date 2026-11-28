import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkGroup, countCodeLines, listSources, main, parseLcov } from "../coverage-floor.ts";

const base = mkdtempSync(join(tmpdir(), "cov-floor-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

function write(rel: string, text: string) {
  const path = join(base, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

const lcov = (file: string, hits: number[]) =>
  `TN:\nSF:${file}\n${hits.map((h, i) => `DA:${i + 1},${h}`).join("\n")}\nLF:${hits.length}\nend_of_record\n`;

describe("parseLcov", () => {
  test("counts found and hit lines per file", () => {
    const m = parseLcov(lcov("a.ts", [1, 0, 3]) + lcov("b.ts", [0]));
    expect(m.get("a.ts")).toEqual({ found: 3, hit: 2 });
    expect(m.get("b.ts")).toEqual({ found: 1, hit: 0 });
  });
});

describe("countCodeLines", () => {
  test("skips blank and comment lines", () => {
    expect(countCodeLines("// c\n\nconst a = 1;\n/* x\n * y\n */\nexport {};\n")).toBe(2);
  });
});

describe("listSources", () => {
  test("finds sources recursively, skips tests, missing root is empty", () => {
    write("g1/a.ts", "x");
    write("g1/sub/b.js", "x");
    write("g1/a.test.ts", "x");
    write("g1/c.spec.js", "x");
    write("g1/readme.md", "x");
    expect(listSources("g1", base)).toEqual(["g1/a.ts", "g1/sub/b.js"]);
    expect(listSources("nope", base)).toEqual([]);
  });
});

describe("checkGroup", () => {
  test("passes at or above the floor", () => {
    write("g2/a.ts", "a\nb\nc\nd\ne\n");
    const r = checkGroup({ name: "g2", root: "g2" }, parseLcov(lcov("g2/a.ts", [1, 1, 1, 1, 0])), base);
    expect(r.ratio).toBe(0.8);
    expect(r.ok).toBe(true);
  });

  test("fails below the floor", () => {
    write("g3/a.ts", "a\n");
    const r = checkGroup({ name: "g3", root: "g3" }, parseLcov(lcov("g3/a.ts", [1, 0])), base);
    expect(r.ok).toBe(false);
  });

  test("a file no test loads counts as uncovered", () => {
    write("g4/a.ts", "a\n");
    write("g4/untested.ts", "const a = 1;\nconst b = 2;\n");
    const r = checkGroup({ name: "g4", root: "g4" }, parseLcov(lcov("g4/a.ts", [1, 1])), base);
    expect(r.unloaded).toEqual(["g4/untested.ts"]);
    expect(r.found).toBe(4);
    expect(r.ratio).toBe(0.5);
    expect(r.ok).toBe(false);
  });

  test("an empty group passes with no ratio", () => {
    const r = checkGroup({ name: "none", root: "none" }, new Map(), base);
    expect(r).toMatchObject({ ratio: null, ok: true, files: 0 });
  });
});

describe("main", () => {
  test("returns 0 when every group meets the floor and 1 otherwise", () => {
    write("m1/server/src/a.ts", "a\n");
    write("m1/good.info", lcov("server/src/a.ts", [1, 1, 1, 1, 1]));
    write("m1/bad.info", lcov("server/src/a.ts", [1, 0, 0, 0, 0]));
    expect(main(join(base, "m1/good.info"), join(base, "m1"))).toBe(0);
    expect(main(join(base, "m1/bad.info"), join(base, "m1"))).toBe(1);
  });

  test("reports files no test loads", () => {
    write("m2/server/src/a.ts", "a\n");
    write("m2/server/src/b.ts", "const x = 1;\n");
    write("m2/x.info", lcov("server/src/a.ts", [1, 1, 1, 1, 1, 1, 1, 1, 1]));
    expect(main(join(base, "m2/x.info"), join(base, "m2"))).toBe(0);
  });
});
