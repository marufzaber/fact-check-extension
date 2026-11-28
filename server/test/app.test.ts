import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app.ts";

describe("createApp", () => {
  test("unknown routes get 404 in the API error shape", async () => {
    const app = createApp({ claudePath: "claude" });
    const res = await app(new Request("http://localhost/nope"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: "Not found" } });
  });
});
