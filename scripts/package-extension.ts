// Builds dist/fact-check-extension.zip (SPEC #39) and its SHA-256 checksum file.
// Unzip it and use Chrome's "Load unpacked" on the folder.
//
// The zip is reproducible: files in sorted order, fixed timestamps, no extra
// fields, so the same commit always gives the same bytes and checksum.
// Left out: dev/ (mock server), test/ (unit tests), README.md and dotfiles.
//
//   bun scripts/package-extension.ts [extension dir] [out dir]

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";

export const ZIP_NAME = "fact-check-extension.zip";
const EXCLUDED_DIRS = new Set(["dev", "test"]);
const EXCLUDED_FILES = new Set(["README.md"]);
// DOS date/time for 1980-01-01 00:00:00, the earliest a zip can hold.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** Files that go into the zip, as sorted paths relative to the extension dir. */
export function listPackageFiles(extDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".")) continue;
      const full = join(dir, name);
      const rel = relative(extDir, full).split(sep).join("/");
      if (statSync(full).isDirectory()) {
        if (dir === extDir && EXCLUDED_DIRS.has(name)) continue;
        walk(full);
      } else if (!(dir === extDir && EXCLUDED_FILES.has(name))) {
        out.push(rel);
      }
    }
  };
  walk(extDir);
  return out.sort();
}

const u16 = (n: number) => Buffer.from([n & 0xff, (n >>> 8) & 0xff]);
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};

/** A deflate-compressed zip of these entries, byte-for-byte reproducible. */
export function buildZip(entries: { name: string; data: Uint8Array }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const crc = Bun.hash.crc32(data);
    // version needed 2.0, flags 0x0800 (UTF-8 names), method 8 (deflate)
    const common = Buffer.concat([u16(20), u16(0x0800), u16(8), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(packed.length), u32(data.length), u16(nameBytes.length), u16(0)]);
    const local = Buffer.concat([u32(0x04034b50), common, nameBytes, packed]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes]));
    parts.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(cd.length), u32(offset), u16(0)]);
  return Buffer.concat([...parts, cd, end]);
}

/** Reads a zip built by buildZip (or any plain deflate/store zip). For tests and checks. */
export function readZip(zip: Buffer): { name: string; data: Buffer }[] {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endAt < 0) throw new Error("not a zip");
  const count = zip.readUInt16LE(endAt + 10);
  let p = zip.readUInt32LE(endAt + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
    const method = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const packedSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const localAt = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataAt = localAt + 30 + zip.readUInt16LE(localAt + 26) + zip.readUInt16LE(localAt + 28);
    const raw = zip.subarray(dataAt, dataAt + packedSize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    if (data.length !== size || Bun.hash.crc32(data) !== crc) throw new Error(`corrupt entry ${name}`);
    out.push({ name, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Builds the zip and its checksum file into outDir. Returns their paths and the hash. */
export function packageExtension(extDir: string, outDir: string) {
  const files = listPackageFiles(extDir);
  if (!files.includes("manifest.json")) throw new Error("no manifest.json in " + extDir);
  const zip = buildZip(files.map((name) => ({ name, data: readFileSync(join(extDir, name)) })));
  mkdirSync(outDir, { recursive: true });
  const zipPath = join(outDir, ZIP_NAME);
  const sha256 = createHash("sha256").update(zip).digest("hex");
  writeFileSync(zipPath, zip);
  // The format `sha256sum -c` reads.
  writeFileSync(zipPath + ".sha256", `${sha256}  ${ZIP_NAME}\n`);
  return { zipPath, sumPath: zipPath + ".sha256", sha256, files };
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const [extDir = join(root, "extension"), outDir = join(root, "dist")] = process.argv.slice(2);
  const r = packageExtension(extDir, outDir);
  console.log(`${relative(process.cwd(), r.zipPath)}: ${r.files.length} files, sha256 ${r.sha256}`);
}
