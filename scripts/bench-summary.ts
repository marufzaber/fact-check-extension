// Speed task (1f0c6395): turns live reports into one table row per report.
//   bun scripts/bench-summary.ts <baseline report.json> [variant report.json …]
// Time is the server's own `end … ms=` per check. p90 is nearest-rank (with 9 checks, the slowest).
// "Same verdict" compares each case's overall verdict with the first (baseline) report.
import { readFileSync } from "node:fs";

type Entry = { name: string; overall?: string; error?: string; runs?: number; tools?: string[]; timing?: string[]; seconds?: number };
type Report = { bench?: Record<string, string>; report: Entry[] };

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! : NaN;
};
const field = (line: string, k: string) => {
  const m = new RegExp(`(?:^| )${k}=(\\S+)`).exec(line);
  return m && m[1] !== "-" ? Number(m[1]) : undefined;
};
const sec = (ms: number) => (ms / 1000).toFixed(1);

export function endMs(e: Entry): number | undefined {
  const end = e.timing?.find((l) => l.startsWith("end "));
  return end ? field(end, "ms") : e.seconds !== undefined ? e.seconds * 1000 : undefined;
}

export function row(label: string, r: Report, base?: Report): string {
  const times = r.report.map(endMs).filter((x): x is number => x !== undefined);
  const runs = r.report.flatMap((e) => (e.timing ?? []).filter((l) => l.startsWith("timing ")));
  const avg = (k: string) => {
    const xs = runs.map((l) => field(l, k)).filter((x): x is number => x !== undefined);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
  };
  const tools = r.report.flatMap((e) => e.tools ?? []);
  const same = base
    ? r.report.filter((e) => base.report.find((b) => b.name === e.name)?.overall === e.overall && e.overall !== undefined).length
    : r.report.length;
  const failed = r.report.filter((e) => !e.overall).map((e) => `${e.name}${e.error ? `:${e.error}` : ""}`);
  return [
    label,
    `${sec(pct(times, 0.5))} s`,
    `${sec(pct(times, 0.9))} s`,
    `${same}/${r.report.length}`,
    String(tools.filter((t) => t === "WebSearch").length),
    String(tools.filter((t) => t === "WebFetch").length),
    avg("rounds").toFixed(1),
    sec(avg("init")),
    sec(avg("writing")),
    String(r.report.reduce((a, e) => a + (e.runs ?? 0), 0)),
    failed.join(", ") || "-",
  ].join(" | ");
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error("usage: bun scripts/bench-summary.ts <baseline.json> [variant.json …]");
  const reports = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as Report);
  console.log("| variant | median | p90 | same verdict as baseline | searches | fetches | tool rounds/run | start-up | writing | Claude runs | no result |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|");
  reports.forEach((r, i) => {
    const label = Object.entries(r.bench ?? {}).map(([k, v]) => `${k.replace("FC_BENCH_", "").toLowerCase()}=${v}`).join(" ") || "baseline";
    console.log(`| ${row(label, r, i ? reports[0] : undefined)} |`);
  });
}
