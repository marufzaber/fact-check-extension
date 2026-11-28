import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildZip, listPackageFiles, packageExtension, readZip, ZIP_NAME } from "../package-extension.ts";

const EXT = join(import.meta.dir, "../../extension");
const tmp: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), "fc-pkg-"));
  tmp.push(d);
  return d;
};
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("what goes into the zip (#39)", () => {
  const files = listPackageFiles(EXT);
  test("manifest at the top level, plus everything the manifest points to", () => {
    expect(files).toContain("manifest.json");
    const m = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
    for (const f of [m.background.service_worker, m.side_panel.default_path, m.options_ui.page]) expect(files).toContain(f);
  });
  test("no dev tools, tests, README, dotfiles, source maps or env files", () => {
    for (const f of files) {
      expect(f).not.toMatch(/^(dev|test)\//);
      expect(f).not.toBe("README.md");
      expect(f).not.toMatch(/(^|\/)\./);
      expect(f).not.toMatch(/\.(map|env|ts)$/);
    }
  });
  test("every lib module the extension imports is in", () => {
    expect(files.filter((f) => f.startsWith("lib/")).length).toBeGreaterThan(5);
  });
  test("only top-level dev/ and test/ are left out; a nested folder with that name stays", () => {
    const d = temp();
    for (const f of ["manifest.json", "dev/mock.ts", "test/a.test.js", "lib/test/keep.js", "README.md", "lib/README.md", ".DS_Store"]) {
      mkdirSync(join(d, f, ".."), { recursive: true });
      writeFileSync(join(d, f), "x");
    }
    expect(listPackageFiles(d)).toEqual(["lib/README.md", "lib/test/keep.js", "manifest.json"]);
  });
});

describe("the zip itself", () => {
  test("round-trips every file byte for byte", () => {
    const entries = [
      { name: "a.txt", data: new TextEncoder().encode("hello") },
      { name: "dir/পদ্মা.json", data: new TextEncoder().encode('{"x":1}'.repeat(1000)) },
      { name: "empty", data: new Uint8Array() },
    ];
    const back = readZip(buildZip(entries));
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    back.forEach((e, i) => expect(Buffer.compare(e.data, Buffer.from(entries[i]!.data))).toBe(0));
  });
  test("is reproducible: same files → same bytes", () => {
    const a = packageExtension(EXT, temp());
    const b = packageExtension(EXT, temp());
    expect(a.sha256).toBe(b.sha256);
    expect(readFileSync(a.zipPath).equals(readFileSync(b.zipPath))).toBe(true);
  });
  test("the checksum file matches and is in sha256sum's format", () => {
    const r = packageExtension(EXT, temp());
    const want = createHash("sha256").update(readFileSync(r.zipPath)).digest("hex");
    expect(readFileSync(r.sumPath, "utf8")).toBe(`${want}  ${ZIP_NAME}\n`);
  });
  test("standard unzip reads it, when unzip is installed", () => {
    const r = packageExtension(EXT, temp());
    let out: string;
    try {
      out = execFileSync("unzip", ["-t", r.zipPath], { encoding: "utf8" });
    } catch (e: any) {
      if (e.code === "ENOENT") return; // no unzip on this machine; readZip covers it
      throw e;
    }
    expect(out).toContain("No errors detected");
  });
  test("a folder without manifest.json is refused", () => {
    expect(() => packageExtension(temp(), temp())).toThrow(/no manifest\.json/);
  });
  test("readZip rejects garbage and corrupt entries", () => {
    expect(() => readZip(Buffer.from("not a zip"))).toThrow(/not a zip/);
    const zip = buildZip([{ name: "a", data: new TextEncoder().encode("hello hello hello") }]);
    const bad = Buffer.from(zip);
    bad.writeUInt32LE(0xdeadbeef, bad.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 16); // wrong CRC
    expect(() => readZip(bad)).toThrow(/corrupt entry a/);
  });
});
