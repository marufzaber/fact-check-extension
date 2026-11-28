const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The address a request came from. The server listens on localhost behind a
 * reverse proxy (Caddy or the Isomux relay), which appends the real client to
 * X-Forwarded-For. Only a loopback peer is trusted to say so, and only the
 * last entry counts (the one our proxy added; earlier ones are client-supplied).
 */
export function clientIp(req: Request, peer: string | null | undefined): string {
  const direct = peer ?? "unknown";
  if (!LOOPBACK.has(direct)) return direct;
  const xff = req.headers.get("x-forwarded-for");
  if (!xff) return direct;
  const last = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
  return last || direct;
}
