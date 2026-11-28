// Error body shape from docs/API.md: { error: { code, message, resetsAt? } }

export type ErrorCode =
  | "unauthorized"
  | "rate_limited"
  | "invalid_input"
  | "text_too_short"
  | "text_too_long"
  | "image_too_large"
  | "image_unsupported"
  | "too_many_running"
  | "not_found"
  | "internal";

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  extra: { resetsAt?: string } = {},
): Response {
  return Response.json({ error: { code, message, ...extra } }, { status });
}
