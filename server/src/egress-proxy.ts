// The only way out to the network for Claude Code runs (#28, QA Q13).
// Claude Code gets HTTPS_PROXY pointing here. The proxy allows only CONNECT to
// port 443, resolves the name itself, refuses loopback, private, link-local,
// metadata and other special addresses (and this box's own public addresses),
// then connects to the exact address it checked, so DNS rebinding can't swap it.
import { lookup } from "node:dns/promises";
import { isIP, connect, createServer, type Server, type Socket } from "node:net";

export type Resolver = (host: string) => Promise<string[]>;

const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

function v4ToInt(ip: string): number {
  return ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);
}

// [network, prefix length]
const BLOCKED_V4: [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
];

function blockedV4(ip: string): boolean {
  const n = v4ToInt(ip);
  return BLOCKED_V4.some(([net, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4ToInt(net) & mask) >>> 0);
  });
}

/** Expands an IPv6 address to 8 groups of 16 bits. */
function v6Groups(ip: string): number[] {
  let s = ip.toLowerCase().split("%")[0] ?? "";
  // Embedded IPv4 tail (::ffff:1.2.3.4)
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4?.[1]) {
    const n = v4ToInt(v4[1]);
    s = s.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail !== "" ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array(8 - h.length - t.length).fill("0");
  return [...h, ...fill, ...t].map((g) => parseInt(g || "0", 16));
}

function blockedV6(ip: string): boolean {
  const g = v6Groups(ip);
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g6 = 0, h = 0] = g;
  const embedded = () => `${g6 >> 8}.${g6 & 255}.${h >> 8}.${h & 255}`;
  if (g.every((x) => x === 0)) return true; // ::
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && g6 === 0 && h === 1) return true; // ::1
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0)) return blockedV4(embedded()); // v4-mapped/compatible
  if (a === 0x64 && b === 0xff9b) return blockedV4(embedded()); // NAT64
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((a & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x2002) return blockedV4(`${b >> 8}.${b & 255}.${c >> 8}.${c & 255}`); // 6to4
  return false;
}

/**
 * True when `ip` is inside `cidr` ("1.2.3.0/24", "2a02:c207::/64", or a single address).
 * IPv4 and IPv6 never match each other here; v4-mapped forms are handled by isBlockedAddress.
 */
export function inCidr(ip: string, cidr: string): boolean {
  const [net = "", bitsRaw] = cidr.split("/");
  const v = isIP(ip);
  if (v === 0 || v !== isIP(net)) return false;
  const width = v === 4 ? 32 : 128;
  const bits = bitsRaw === undefined ? width : Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > width) return false;
  const toBits = (a: string) =>
    v === 4
      ? a.split(".").map((p) => Number(p).toString(2).padStart(8, "0")).join("")
      : v6Groups(a).map((g) => g.toString(2).padStart(16, "0")).join("");
  return toBits(ip).slice(0, bits) === toBits(net).slice(0, bits);
}

/** True when the proxy must never connect to this address. Anything that isn't an IP is blocked. */
export function isBlockedAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blockedV4(ip);
  if (v === 6) return blockedV6(ip);
  return true;
}

export interface EgressProxyOptions {
  resolver?: Resolver;
  /** This box's own addresses and networks (single IPs or CIDRs): blocked too, so Claude can't reach our own services. */
  extraBlocked?: string[];
  /** Called once per CONNECT, for the server log. Never gets a path or a body. */
  onConnect?: (host: string, allowed: boolean, reason?: string) => void;
  /** Port to connect to upstream; tests only. */
  upstreamPortOverride?: number;
  /** Which addresses are refused; tests only (to tunnel to a local echo server). */
  isBlocked?: (ip: string) => boolean;
  /** Called when a tunnel is cut by a timeout, for the server log. */
  onTimeout?: (host: string, kind: "connect" | "idle" | "lifetime") => void;
  /** Timeouts in ms; defaults below, overridable for tests. */
  connectMs?: number;
  idleMs?: number;
  lifetimeMs?: number;
}

/**
 * A web page that stops answering must not eat the whole check (QA live run 2: one
 * hung WebFetch ran into the 120 s check timeout). So a tunnel to a web host is cut
 * after this much silence, or after this long in total; WebFetch then fails and
 * Claude moves on. Claude Code's own service hosts are exempt from both: a model
 * reply may stream for longer than any page fetch should take.
 */
export const CONNECT_TIMEOUT_MS = 10_000;
export const WEB_IDLE_TIMEOUT_MS = 20_000;
export const WEB_LIFETIME_MS = 60_000;
const SERVICE_HOST_RE = /(^|\.)(anthropic\.com|claude\.ai|claude\.com)$/;
// "api.anthropic.com." (a fully qualified name with its root dot) is the same host.
export const isServiceHost = (host: string) => SERVICE_HOST_RE.test(host.replace(/\.$/, ""));

const MAX_HEADER = 8192;
const HOST_RE = /^[a-z0-9.-]{1,253}$/i;

export class EgressProxy {
  private server: Server;
  private sockets = new Set<Socket>();
  port = 0;

  constructor(private opts: EgressProxyOptions = {}) {
    this.server = createServer((client) => this.handle(client));
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    const addr = this.server.address();
    this.port = typeof addr === "object" && addr ? addr.port : 0;
    return this.port;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async close(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private track(s: Socket) {
    this.sockets.add(s);
    s.on("close", () => this.sockets.delete(s));
  }

  private handle(client: Socket) {
    this.track(client);
    client.on("error", () => client.destroy());
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) {
        if (buf.length > MAX_HEADER) refuse(400, "header too large");
        return;
      }
      client.off("data", onData);
      client.pause();
      const head = buf.subarray(0, end).toString("latin1");
      const rest = buf.subarray(end + 4);
      void this.connectTunnel(client, head, rest);
    };
    const refuse = (code: number, why: string) => {
      client.off("data", onData);
      client.end(`HTTP/1.1 ${code} ${why}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    client.on("data", onData);
  }

  private async connectTunnel(client: Socket, head: string, rest: Buffer) {
    const refuse = (code: number, why: string, host = "?") => {
      this.opts.onConnect?.(host, false, why);
      client.end(`HTTP/1.1 ${code} ${why}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    const m = head.split("\r\n")[0]?.match(/^CONNECT ([^\s:]+|\[[0-9a-f:.]+\]):(\d+) HTTP\/1\.[01]$/i);
    if (!m?.[1] || !m[2]) return refuse(405, "Only CONNECT is allowed");
    const host = m[1].replace(/^\[|\]$/g, "").toLowerCase();
    if (m[2] !== "443") return refuse(403, "Only port 443 is allowed", host);
    if (!isIP(host) && !HOST_RE.test(host)) return refuse(400, "Bad host", host);

    let addresses: string[];
    try {
      addresses = isIP(host) ? [host] : await (this.opts.resolver ?? defaultResolver)(host);
    } catch {
      return refuse(502, "Name not resolved", host);
    }
    const extra = this.opts.extraBlocked ?? [];
    if (addresses.length === 0) return refuse(502, "Name not resolved", host);
    // Refuse if ANY answer is blocked: a mixed answer is a rebinding attempt.
    const blocked = this.opts.isBlocked ?? isBlockedAddress;
    if (addresses.some((a) => blocked(a) || extra.some((c) => inCidr(a, c)))) return refuse(403, "Address not allowed", host);

    const target = addresses[0] as string;
    const upstream = connect({ host: target, port: this.opts.upstreamPortOverride ?? 443 });
    this.track(upstream);
    let connected = false;
    let lifetime: ReturnType<typeof setTimeout> | undefined;
    const cut = (kind: "connect" | "idle" | "lifetime") => {
      this.opts.onTimeout?.(host, kind);
      if (!connected && !client.destroyed) refuse(504, "Upstream timed out", host);
      else client.destroy();
      upstream.destroy();
    };
    // Socket timeouts fire after inactivity, in either direction on that socket.
    upstream.setTimeout(this.opts.connectMs ?? CONNECT_TIMEOUT_MS, () => cut("connect"));
    upstream.once("connect", () => {
      connected = true;
      upstream.setTimeout(0);
      upstream.removeAllListeners("timeout");
      if (!isServiceHost(host)) {
        upstream.setTimeout(this.opts.idleMs ?? WEB_IDLE_TIMEOUT_MS, () => cut("idle"));
        lifetime = setTimeout(() => cut("lifetime"), this.opts.lifetimeMs ?? WEB_LIFETIME_MS);
      }
      this.opts.onConnect?.(host, true);
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (rest.length) upstream.write(rest);
      client.pipe(upstream);
      upstream.pipe(client);
      client.resume();
    });
    upstream.on("error", () => {
      if (!connected && !client.destroyed) refuse(502, "Upstream unreachable", host);
      else client.destroy();
    });
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => {
      clearTimeout(lifetime);
      client.destroy();
    });
  }
}
