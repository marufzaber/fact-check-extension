// The mock server for e2e specs, with its dev-only views of what it received.
import { createMockServer, type MockOptions } from "../../../extension/dev/mock-server.ts";

export type LogEntry = { at: number; type: "request" | "disconnect"; method?: string; path: string; status?: number };
export type MockCheck = { id: string; scenario: string; ended: boolean; endedWith: string | null; subscribers: number };

export function startMock(opts: MockOptions & { key: string }) {
  const mock = createMockServer({ port: 0, stepMs: 250, ...opts });
  const get = async (path: string) => (await fetch(mock.url + path, { headers: { Authorization: `Bearer ${opts.key}` } })).json() as Promise<any>;
  return {
    url: mock.url,
    key: opts.key,
    stop: () => mock.stop(),
    /** Every API request and client disconnect, oldest first. */
    log: async (): Promise<LogEntry[]> => (await get("/__mock/log")).log,
    checks: async (): Promise<MockCheck[]> => (await get("/__mock/checks")).checks,
  };
}
