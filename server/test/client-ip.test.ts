import { expect, test } from "bun:test";
import { clientIp } from "../src/client-ip.ts";

const req = (xff?: string) => new Request("http://x/", { headers: xff ? { "x-forwarded-for": xff } : {} });

test("a non-loopback peer is the client, whatever it claims", () => {
  expect(clientIp(req("9.9.9.9"), "1.2.3.4")).toBe("1.2.3.4");
});

test("behind the local proxy, the last X-Forwarded-For entry is the client", () => {
  expect(clientIp(req("6.6.6.6, 1.2.3.4"), "127.0.0.1")).toBe("1.2.3.4");
  expect(clientIp(req("1.2.3.4"), "::1")).toBe("1.2.3.4");
});

test("a loopback peer without X-Forwarded-For, or no peer at all", () => {
  expect(clientIp(req(), "127.0.0.1")).toBe("127.0.0.1");
  expect(clientIp(req(" , "), "127.0.0.1")).toBe("127.0.0.1");
  expect(clientIp(req(), undefined)).toBe("unknown");
});
