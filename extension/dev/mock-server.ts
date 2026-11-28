// Mock fact-check server for building the extension without the real one.
// Follows docs/API.md exactly. Nothing here runs Claude.
//
//   bun extension/dev/mock-server.ts            # http://127.0.0.1:8787, key "dev-key"
//   MOCK_PORT=9000 MOCK_KEY=other bun extension/dev/mock-server.ts
//   MOCK_CLAUDE=signed_out ...                  # /health reports signed_out
//   GET /__mock/checks (with the key)           # dev only: how each check ended
//   GET /__mock/log (with the key)              # dev only: requests and stream disconnects, in order
//
// Pick a scenario per check by putting "[mock:<name>]" in the selected text
// (or the page title, for images). Names are listed in SCENARIOS below.
// The mock sends no CORS headers, like the real server: the extension reaches
// it through its host permission.

type Json = Record<string, unknown>;

export type MockOptions = {
  port?: number;
  hostname?: string;
  key?: string;
  claude?: "ready" | "signed_out";
  stepMs?: number;
  timeoutMs?: number;
  heartbeatMs?: number;
  forgetMs?: number;
  noStreamMs?: number;
  /** Scenario for checks with no "[mock:<name>]" marker (default "success"). */
  defaultScenario?: (typeof SCENARIOS)[number];
  maxRunning?: number;
};

export const SCENARIOS = [
  "success",
  "multi",
  "not_checkable",
  "plan_limit",
  "plan_limit_no_time",
  "signed_out",
  "bad_model_output",
  "internal",
  "slow",
  "timeout",
  "demo",
] as const;
type Scenario = (typeof SCENARIOS)[number];

const MEDIA_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_BODY_BYTES = 8 * 1024 * 1024; // same as the server

/** Decoded size from the base64 length, without decoding (like the server). */
export function base64DecodedSize(b64: string): number {
  const s = b64.replace(/\s+/g, "");
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - pad;
}

type Check = {
  id: string;
  scenario: Scenario;
  events: string[];
  ended: boolean;
  endedWith: string | null; // "result" or the error code
  everSubscribed: boolean;
  subscribers: Set<ReadableStreamDefaultController<Uint8Array>>;
  timers: ReturnType<typeof setTimeout>[];
};

const enc = new TextEncoder();

function json(status: number, body: Json): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function apiError(status: number, code: string, message: string, extra: Json = {}): Response {
  return json(status, { error: { code, message, ...extra } });
}

function sse(event: string, data: Json): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function pickScenario(text: string, fallback: Scenario = "success"): Scenario {
  const m = /\[mock:([a-z_]+)\]/.exec(text);
  const name = m?.[1] as Scenario | undefined;
  return name && (SCENARIOS as readonly string[]).includes(name) ? name : fallback;
}

function source(id: string, site: string, title: string, stance: string, publishedAt: string | null = null): Json {
  return {
    id,
    url: `https://${site}/${encodeURIComponent(title.toLowerCase().replace(/\s+/g, "-"))}`,
    siteName: site,
    title,
    publishedAt,
    stance,
  };
}

export function resultFor(scenario: Scenario): Json {
  if (scenario === "demo") {
    // For the README screenshots: a made-up post, example.com-style sources only.
    return {
      overall: {
        verdict: "partly_correct",
        confidence: "medium",
        explanation:
          "The height is right, but the tower was finished in 1889, not 1920. Whether it is the most beautiful building is a matter of taste.",
      },
      claimsFound: 3,
      claims: [
        {
          summary: "The Eiffel Tower is about 330 m tall",
          verdict: "correct",
          confidence: "high",
          reason: "Matches the height given by the tower's operator and encyclopedias.",
          notCheckableType: null,
          sourceIds: ["s1"],
        },
        {
          summary: "The Eiffel Tower was finished in 1920",
          verdict: "incorrect",
          confidence: "high",
          reason: "It was completed in March 1889, for the World's Fair.",
          notCheckableType: null,
          sourceIds: ["s2", "s1"],
        },
        {
          summary: "It is the most beautiful building in the world",
          verdict: "not_checkable",
          confidence: "high",
          reason: "A matter of opinion; no evidence could settle it.",
          notCheckableType: "opinion",
          sourceIds: [],
        },
      ],
      sources: [
        { id: "s1", url: "https://encyclopedia.example/eiffel-tower", siteName: "encyclopedia.example", title: "Eiffel Tower", publishedAt: "2025-03-14", stance: "supports" },
        { id: "s2", url: "https://history-archive.example/paris/1889-worlds-fair", siteName: "history-archive.example", title: "Building the tower for the 1889 World's Fair", publishedAt: null, stance: "contradicts" },
      ],
    };
  }
  if (scenario === "not_checkable") {
    return {
      overall: {
        verdict: "not_checkable",
        confidence: "high",
        explanation: "This is a personal claim. No public record could confirm or refute it.",
      },
      claimsFound: 1,
      claims: [
        {
          summary: "The author ate rice this morning",
          verdict: "not_checkable",
          confidence: "high",
          reason: "A personal claim with no public record.",
          notCheckableType: "personal",
          sourceIds: [],
        },
      ],
      sources: [],
    };
  }
  if (scenario === "multi") {
    const verdicts = ["correct", "incorrect", "partly_correct", "cant_verify_yet", "not_checkable"];
    const claims = verdicts.map((verdict, i) => ({
      summary: `Claim number ${i + 1}`,
      verdict,
      confidence: ["high", "medium", "low"][i % 3],
      reason: `Reason for claim ${i + 1}.`,
      notCheckableType: verdict === "not_checkable" ? "opinion" : null,
      sourceIds: verdict === "not_checkable" ? [] : ["s1"],
    }));
    return {
      overall: {
        verdict: "partly_correct",
        confidence: "medium",
        explanation: "Some claims hold up and some don't. The post mixes facts with a wrong conclusion.",
      },
      claimsFound: 8,
      claims,
      sources: [source("s1", "en.wikipedia.org", "Example article", "context", "2024-01-15")],
    };
  }
  return {
    overall: {
      verdict: "correct",
      confidence: "high",
      explanation: "Official figures and encyclopedias agree. The bridge's main span is 6.15 km.",
    },
    claimsFound: 1,
    claims: [
      {
        summary: "The Padma Bridge is 6.15 km long",
        verdict: "correct",
        confidence: "high",
        reason: "Matches the official length given by the bridge authority.",
        notCheckableType: null,
        sourceIds: ["s1", "s2"],
      },
    ],
    sources: [
      source("s1", "en.wikipedia.org", "Padma Bridge", "supports", "2022-06-25"),
      source("s2", "www.bbc.com", "Padma Bridge opens", "supports", null),
    ],
  };
}

/** POST /checks body checks, as in docs/API.md. Returns the 400 response, or null when valid. */
export function validate(body: any): Response | null {
  const ctx = typeof body?.pageUrl === "string" && typeof body?.pageTitle === "string" && typeof body?.checkedAt === "string";
  if (!body || typeof body !== "object" || !ctx) return apiError(400, "invalid_input", "Invalid request body.");
  if (body.kind === "text") {
    if (typeof body.text !== "string") return apiError(400, "invalid_input", "Missing text.");
    const len = [...body.text.trim()].length;
    if (len < 15) return apiError(400, "text_too_short", "Select a full sentence or claim to check");
    if (len > 5000) return apiError(400, "text_too_long", `Selection too long (${len.toLocaleString("en-US")} / 5,000 characters) — select a smaller part`);
    return null;
  }
  if (body.kind === "image") {
    const img = body.image;
    if (!img || typeof img.dataBase64 !== "string" || typeof img.mediaType !== "string") {
      return apiError(400, "invalid_input", "Missing image.");
    }
    if (!MEDIA_TYPES.has(img.mediaType)) return apiError(400, "image_unsupported", "Can't read this image — try a screenshot");
    if (base64DecodedSize(img.dataBase64) > MAX_IMAGE_BYTES) {
      return apiError(400, "image_too_large", "Can't read this image — try a screenshot");
    }
    return null;
  }
  return apiError(400, "invalid_input", "Unknown kind.");
}

export function createMockServer(opts: MockOptions = {}) {
  const key = opts.key ?? "dev-key";
  const claude = opts.claude ?? "ready";
  const stepMs = opts.stepMs ?? 700;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  const forgetMs = opts.forgetMs ?? 10 * 60_000;
  const noStreamMs = opts.noStreamMs ?? 30_000;
  const maxRunning = opts.maxRunning ?? 3;

  const checks = new Map<string, Check>();
  const failures = new Map<string, number[]>(); // ip -> times of wrong keys
  const blockedUntil = new Map<string, number>();
  let seq = 0;
  // Dev-only log for e2e tests: every API request, and every stream the client
  // closed. Bodies aren't kept, only method, path and (for POST /checks) kind.
  const log: { at: number; type: "request" | "disconnect"; method?: string; path: string; status?: number }[] = [];
  const forgetTimers = new Set<ReturnType<typeof setTimeout>>();
  const pings = new Set<ReturnType<typeof setInterval>>();

  const running = () => [...checks.values()].filter((c) => !c.ended).length;

  function emit(check: Check, chunk: string) {
    if (check.ended) return;
    check.events.push(chunk);
    for (const sub of check.subscribers) sub.enqueue(enc.encode(chunk));
  }

  function end(check: Check, event: "result" | "error", data: Json) {
    if (check.ended) return;
    emit(check, sse(event, data));
    check.ended = true;
    check.endedWith = event === "result" ? "result" : String(data.code);
    for (const t of check.timers) clearTimeout(t);
    for (const sub of check.subscribers) {
      try {
        sub.close();
      } catch {}
    }
    check.subscribers.clear();
    const forget = setTimeout(() => {
      forgetTimers.delete(forget);
      checks.delete(check.id);
    }, forgetMs);
    forgetTimers.add(forget);
  }

  function run(check: Check) {
    const demo = check.scenario === "demo";
    const steps: Json[] = [
      { step: "finding_claims", detail: "Finding claims" },
      { step: "searching", detail: demo ? "Eiffel Tower completion year" : "Padma Bridge length" },
      { step: "reading", detail: demo ? "history-archive.example" : "en.wikipedia.org" },
      { step: "writing", detail: "Writing verdict" },
    ];
    const at = (n: number, fn: () => void) => check.timers.push(setTimeout(fn, n * stepMs));
    check.timers.push(
      setTimeout(() => end(check, "error", { code: "timeout", message: "This check took too long — try a shorter selection" }), timeoutMs),
    );
    if (check.scenario === "slow") {
      at(0, () => emit(check, sse("progress", steps[0]!)));
      return;
    }
    if (check.scenario === "not_checkable") {
      at(0, () => emit(check, sse("progress", steps[0]!)));
      at(1, () => emit(check, sse("progress", steps[3]!)));
      at(2, () => end(check, "result", resultFor("not_checkable")));
      return;
    }
    steps.forEach((s, i) => at(i, () => emit(check, sse("progress", s))));
    const n = steps.length;
    switch (check.scenario) {
      case "plan_limit":
        return at(1, () =>
          end(check, "error", {
            code: "plan_limit",
            message: "Your Claude plan limit is reached",
            resetsAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
          }),
        );
      case "plan_limit_no_time":
        return at(1, () => end(check, "error", { code: "plan_limit", message: "Your Claude plan limit is reached" }));
      case "signed_out":
        return at(1, () => end(check, "error", { code: "claude_signed_out", message: "The server's Claude sign-in needs renewing" }));
      case "bad_model_output":
        return at(n, () => end(check, "error", { code: "bad_model_output", message: "Something went wrong — try again" }));
      case "internal":
        return at(n, () => end(check, "error", { code: "internal", message: "Something went wrong — try again" }));
      case "timeout": // as if 120 s had passed (#23)
        return at(2, () => end(check, "error", { code: "timeout", message: "This check took too long — try a shorter selection" }));
      default:
        return at(n, () => end(check, "result", resultFor(check.scenario)));
    }
  }

  function authorize(req: Request, ip: string): Response | null {
    const now = Date.now();
    if ((blockedUntil.get(ip) ?? 0) > now) {
      return apiError(429, "rate_limited", "Too many wrong access keys. Try again later.");
    }
    if (req.headers.get("Authorization") === `Bearer ${key}`) return null;
    const recent = (failures.get(ip) ?? []).filter((t) => now - t < 60_000);
    recent.push(now);
    failures.set(ip, recent);
    if (recent.length >= 10) {
      blockedUntil.set(ip, now + 10 * 60_000);
      failures.delete(ip);
    }
    return apiError(401, "unauthorized", "Missing or wrong access key.");
  }

  function stream(check: Check): Response {
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    let ping: ReturnType<typeof setInterval>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
        for (const e of check.events) c.enqueue(enc.encode(e));
        if (check.ended) return c.close();
        check.subscribers.add(c);
        check.everSubscribed = true;
        ping = setInterval(() => {
          try {
            c.enqueue(enc.encode(": ping\n\n"));
          } catch {
            clearInterval(ping);
            pings.delete(ping);
          }
        }, heartbeatMs);
        pings.add(ping);
      },
      cancel() {
        clearInterval(ping);
        pings.delete(ping);
        check.subscribers.delete(ctrl);
        log.push({ at: Date.now(), type: "disconnect", path: `/checks/${check.id}/events` });
        // API.md: the check is cancelled when its last subscriber disconnects.
        if (check.subscribers.size === 0) end(check, "error", { code: "cancelled", message: "Cancelled" });
      },
    });
    return new Response(body, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
    });
  }

  const server = Bun.serve({
    port: opts.port ?? 8787,
    hostname: opts.hostname ?? "127.0.0.1",
    idleTimeout: 0,
    maxRequestBodySize: MAX_BODY_BYTES,
    async fetch(req, srv) {
      const path = new URL(req.url).pathname;
      const res = await handle(req, srv.requestIP(req)?.address ?? "unknown");
      if (!path.startsWith("/__mock/")) log.push({ at: Date.now(), type: "request", method: req.method, path, status: res.status });
      return res;
    },
  });

  async function handle(req: Request, ip: string): Promise<Response> {
    {
      const denied = authorize(req, ip);
      if (denied) return denied;
      const url = new URL(req.url);
      const path = url.pathname;

      if (req.method === "GET" && path === "/health") return json(200, { ok: true, claude });

      // Dev-only (not in docs/API.md): how each check went, for e2e tests.
      if (req.method === "GET" && path === "/__mock/log") return json(200, { log });
      if (req.method === "GET" && path === "/__mock/checks") {
        return json(200, {
          checks: [...checks.values()].map((c) => ({ id: c.id, scenario: c.scenario, ended: c.ended, endedWith: c.endedWith, subscribers: c.subscribers.size })),
        });
      }

      if (req.method === "POST" && path === "/checks") {
        let body: any;
        try {
          body = await req.json();
        } catch {
          return apiError(400, "invalid_input", "Body is not JSON.");
        }
        const bad = validate(body);
        if (bad) return bad;
        if (running() >= maxRunning) {
          return apiError(429, "too_many_running", "3 checks are already running — wait for one to finish");
        }
        const id = `c_mock${(++seq).toString().padStart(4, "0")}`;
        const check: Check = {
          id,
          scenario: pickScenario(body.kind === "text" ? body.text : body.pageTitle, opts.defaultScenario),
          events: [],
          ended: false,
          endedWith: null,
          everSubscribed: false,
          subscribers: new Set(),
          timers: [],
        };
        checks.set(id, check);
        // API.md: a check with no stream connected within 30 s is cancelled.
        check.timers.push(
          setTimeout(() => {
            if (!check.everSubscribed) end(check, "error", { code: "cancelled", message: "Cancelled" });
          }, noStreamMs),
        );
        run(check);
        return json(202, { checkId: id });
      }

      const m = /^\/checks\/([^/]+)\/(events|cancel)$/.exec(path);
      if (m) {
        const check = checks.get(m[1]!);
        if (!check) return apiError(404, "not_found", "Unknown or expired check.");
        if (req.method === "GET" && m[2] === "events") return stream(check);
        if (req.method === "POST" && m[2] === "cancel") {
          end(check, "error", { code: "cancelled", message: "Cancelled" });
          return new Response(null, { status: 204 });
        }
      }
      return apiError(404, "not_found", "No such route.");
    }
  }

  return {
    url: `http://${opts.hostname ?? "127.0.0.1"}:${server.port}`,
    port: server.port,
    /** Stops the server and every timer, so nothing keeps the process alive. */
    stop: () => {
      for (const c of checks.values()) {
        for (const t of c.timers) clearTimeout(t);
        for (const sub of c.subscribers) {
          try {
            sub.close();
          } catch {}
        }
        c.subscribers.clear();
      }
      for (const t of forgetTimers) clearTimeout(t);
      forgetTimers.clear();
      for (const p of pings) clearInterval(p);
      pings.clear();
      checks.clear();
      return server.stop(true);
    },
  };
}

if (import.meta.main) {
  const env = process.env;
  const mock = createMockServer({
    port: env.MOCK_PORT ? Number(env.MOCK_PORT) : undefined,
    key: env.MOCK_KEY,
    claude: env.MOCK_CLAUDE === "signed_out" ? "signed_out" : "ready",
    stepMs: env.MOCK_STEP_MS ? Number(env.MOCK_STEP_MS) : undefined,
    timeoutMs: env.MOCK_TIMEOUT_MS ? Number(env.MOCK_TIMEOUT_MS) : undefined,
  });
  console.log(`Mock fact-check server on ${mock.url} (scenarios: ${SCENARIOS.join(", ")})`);
}
