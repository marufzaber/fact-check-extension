// The private access key (SPEC §5). Made by the server itself on first start and
// kept in the app's data folder, readable only by the app's user, so nobody has
// to invent one. Owner reads it once, over SSH, to paste into the extension.
// Never logged or printed by the server.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const KEY_BYTES = 32; // 256 bits → 43 base64url characters

export function newAccessKey(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(KEY_BYTES))).toString("base64url");
}

/** Reads the key file, or creates it (mode 600) when it doesn't exist yet. */
export function loadOrCreateKeyFile(path: string): { key: string; created: boolean } {
  if (existsSync(path)) {
    if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600); // never readable by others
    return { key: readFileSync(path, "utf8").trim(), created: false };
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const key = newAccessKey();
  // "wx": fail rather than overwrite if another process created it meanwhile.
  writeFileSync(path, `${key}\n`, { mode: 0o600, flag: "wx" });
  return { key, created: true };
}
