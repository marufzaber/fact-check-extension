import { errorResponse } from "./errors.ts";

export interface AppConfig {
  /** Path of the `claude` executable. Tests point this at tests/fake-claude/claude. */
  claudePath: string;
}

/**
 * The request handler. Kept free of `Bun.serve` so tests can call it directly.
 * Routes from docs/API.md arrive in Milestone 1 (T1.1–T1.4).
 */
export function createApp(_config: AppConfig): (req: Request) => Promise<Response> {
  return async (_req: Request) => errorResponse(404, "not_found", "Not found");
}
