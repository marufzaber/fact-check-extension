import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { connect, createServer, type Server } from "node:net";
import { EgressProxy, isBlockedAddress } from "../src/egress-proxy.ts";

describe("isBlockedAddress", () => {
  const blocked = [
    "127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1", "192.0.2.1",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1",
    "::ffff:10.0.0.1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "2001:db8::1", "fec0::1", "fe80::1%eth0",
    "localhost", "not-an-ip",
  ];
  const allowed = ["1.1.1.1", "93.184.215.14", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8", "2002:0808:0808::"];
  for (const ip of blocked) test(`blocks ${ip}`, () => expect(isBlockedAddress(ip)).toBe(true));
  for (const ip of allowed) test(`allows ${ip}`, () => expect(isBlockedAddress(ip)).toBe(false));
});

/** Sends raw bytes to the proxy and returns everything it answers until it closes or `until` matches. */
function talk(port: number, payload: string, until?: RegExp): Promise<string> {
  return new Promise((resolve) => {
    const s = connect(port, "127.0.0.1", () => s.write(payload));
    let out = "";
    const done = () => {
      s.destroy();
      resolve(out);
    };
    s.on("data", (d) => {
      out += d.toString("latin1");
      if (until?.test(out)) done();
    });
    s.on("close", done);
    s.on("error", done);
  });
}

describe("EgressProxy", () => {
  let echo: Server;
  let echoPort = 0;
  beforeAll(async () => {
    echo = createServer((s) => s.on("data", (d) => s.write(`echo:${d}`)));
    await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
    echoPort = (echo.address() as { port: number }).port;
  });
  afterAll(() => echo.close());

  async function withProxy(opts: ConstructorParameters<typeof EgressProxy>[0], fn: (p: EgressProxy, log: string[]) => Promise<void>) {
    const log: string[] = [];
    const p = new EgressProxy({ ...opts, onConnect: (h, ok, why) => log.push(`${h} ${ok ? "ok" : why}`) });
    await p.listen();
    expect(p.url).toBe(`http://127.0.0.1:${p.port}`);
    try {
      await fn(p, log);
    } finally {
      await p.close();
    }
  }

  test("tunnels an allowed CONNECT, including bytes sent along with the request", async () => {
    await withProxy(
      { resolver: async () => ["127.0.0.1"], isBlocked: () => false, upstreamPortOverride: echoPort },
      async (p, log) => {
        const out = await talk(p.port, "CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\nhello", /echo:hello/);
        expect(out).toStartWith("HTTP/1.1 200 Connection Established\r\n\r\n");
        expect(out).toContain("echo:hello");
        expect(log).toEqual(["allowed.test ok"]);
      },
    );
  });

  test("refuses private answers, mixed answers (rebinding), own addresses and bad requests", async () => {
    const answers: Record<string, string[]> = {
      "private.test": ["10.0.0.5"],
      "mixed.test": ["93.184.215.14", "127.0.0.1"],
      "self.test": ["37.60.255.43"],
      "empty.test": [],
    };
    await withProxy(
      {
        resolver: async (h) => {
          if (h === "fail.test") throw new Error("ENOTFOUND");
          return answers[h] ?? [];
        },
        extraBlocked: ["37.60.255.43"],
      },
      async (p, log) => {
        const status = async (req: string) => (await talk(p.port, req)).split("\r\n")[0];
        expect(await status("CONNECT private.test:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Address not allowed");
        expect(await status("CONNECT mixed.test:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Address not allowed");
        expect(await status("CONNECT self.test:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Address not allowed");
        expect(await status("CONNECT 169.254.169.254:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Address not allowed");
        expect(await status("CONNECT [::1]:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Address not allowed");
        expect(await status("CONNECT fail.test:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 502 Name not resolved");
        expect(await status("CONNECT empty.test:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 502 Name not resolved");
        expect(await status("CONNECT example.com:80 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 403 Only port 443 is allowed");
        expect(await status("GET http://example.com/ HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 405 Only CONNECT is allowed");
        expect(await status("CONNECT bad_host!:443 HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 400 Bad host");
        expect(await status("CONNECT nohostport HTTP/1.1\r\n\r\n")).toBe("HTTP/1.1 405 Only CONNECT is allowed");
        expect(await status(`CONNECT ${"a".repeat(300)}:443 HTTP/1.1\r\n\r\n`)).toBe("HTTP/1.1 400 Bad host");
        expect(await status(`CONNECT x:443 HTTP/1.1\r\nX: ${"a".repeat(9000)}`)).toBe("HTTP/1.1 400 header too large");
        expect(log).toContain("private.test Address not allowed");
      },
    );
  });

  test("an unreachable upstream gets 502", async () => {
    const closed = createServer();
    await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
    const deadPort = (closed.address() as { port: number }).port;
    await new Promise<void>((r) => closed.close(() => r()));
    await withProxy(
      { resolver: async () => ["127.0.0.1"], isBlocked: () => false, upstreamPortOverride: deadPort },
      async (p) => {
        expect((await talk(p.port, "CONNECT x.test:443 HTTP/1.1\r\n\r\n")).split("\r\n")[0]).toBe("HTTP/1.1 502 Upstream unreachable");
      },
    );
  });

  test("the default resolver resolves real names (localhost is refused)", async () => {
    await withProxy({}, async (p) => {
      expect((await talk(p.port, "CONNECT localhost:443 HTTP/1.1\r\n\r\n")).split("\r\n")[0]).toBe("HTTP/1.1 403 Address not allowed");
    });
  });

  test("close() drops open tunnels", async () => {
    await withProxy({ resolver: async () => ["127.0.0.1"], isBlocked: () => false, upstreamPortOverride: echoPort }, async (p) => {
      const s = connect(p.port, "127.0.0.1", () => s.write("CONNECT a.test:443 HTTP/1.1\r\n\r\n"));
      await new Promise((r) => s.once("data", r));
      const closed = new Promise((r) => s.once("close", r));
      await p.close();
      await closed;
      // withProxy's own close() runs again: must not throw
      p.close = async () => {};
    });
  });
});

describe("the box's own addresses (QA should-fix on #17)", () => {
  test("inCidr", async () => {
    const { inCidr } = await import("../src/egress-proxy.ts");
    expect(inCidr("2a02:c207:2374:1720::1", "2a02:c207:2374:1720::/64")).toBe(true);
    expect(inCidr("2a02:c207:2374:1720:ffff:1:2:3", "2a02:c207:2374:1720::/64")).toBe(true);
    expect(inCidr("2a02:c207:2374:1721::1", "2a02:c207:2374:1720::/64")).toBe(false);
    expect(inCidr("37.60.255.43", "37.60.255.43")).toBe(true);
    expect(inCidr("37.60.255.44", "37.60.255.43")).toBe(false);
    expect(inCidr("37.60.255.44", "37.60.255.0/24")).toBe(true);
    expect(inCidr("37.60.255.43", "2a02::/16")).toBe(false);
    expect(inCidr("nope", "1.2.3.4")).toBe(false);
    expect(inCidr("1.2.3.4", "1.2.3.4/33")).toBe(false);
    expect(inCidr("1.2.3.4", "0.0.0.0/0")).toBe(true);
  });

  test("selfBlockList: every interface address, each global IPv6 /64, and our host names", async () => {
    const { selfBlockList, prefix64 } = await import("../src/main.ts");
    expect(prefix64("2a02:c207:2374:1720::1")).toBe("2a02:c207:2374:1720::");
    expect(prefix64("2001:db8::")).toBe("2001:db8:0:0::");
    expect(prefix64("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::");
    const ifaces = {
      lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }, { address: "::1", family: "IPv6", internal: true }],
      eth0: [
        { address: "37.60.255.43", family: "IPv4", internal: false },
        { address: "2a02:c207:2374:1720::1", family: "IPv6", internal: false },
        { address: "fe80::250:56ff:fe69:5d72%eth0", family: "IPv6", internal: false },
      ],
    } as unknown as Parameters<typeof selfBlockList>[1];
    const list = await selfBlockList(["localhost", "does-not-resolve.invalid"], ifaces);
    for (const a of ["37.60.255.43", "2a02:c207:2374:1720::1", "2a02:c207:2374:1720::/64", "fe80::250:56ff:fe69:5d72", "127.0.0.1"]) {
      expect(list).toContain(a);
    }
    expect(list.some((a) => a.startsWith("fe80") && a.endsWith("/64"))).toBe(false);
  });

  test("the proxy refuses an answer inside a blocked /64", async () => {
    const p = new EgressProxy({ resolver: async () => ["2a02:c207:2374:1720:abcd::9"], extraBlocked: ["2a02:c207:2374:1720::/64"] });
    await p.listen();
    try {
      expect((await talk(p.port, "CONNECT box6.test:443 HTTP/1.1\r\n\r\n")).split("\r\n")[0]).toBe("HTTP/1.1 403 Address not allowed");
    } finally {
      await p.close();
    }
  });
});
