import { describe, expect, test } from "bun:test";
import { errorView, formatResetTime } from "../lib/errors.js";

describe("errorView: SPEC §4 wording for every code", () => {
  test.each([
    ["cancelled", { state: "cancelled", message: "Cancelled" }], // #21
    ["unauthorized", { message: "Wrong access key — check it in Settings", settingsLink: true }],
    ["rate_limited", { message: "Too many wrong access keys — try again in 10 minutes" }], // #41
    ["unreachable", { message: "Can't reach your fact-check server" }], // #29
    ["timeout", { message: "This check took too long — try a shorter selection" }], // #23
    ["plan_limit", { message: "Your Claude plan limit is reached — try again later" }], // #30, no time
    ["claude_signed_out", { message: "The server's Claude sign-in needs renewing" }], // #31
    ["bad_model_output", { message: "Something went wrong — try again" }], // #32
    ["internal", { message: "Something went wrong — try again" }],
    ["invalid_input", { message: "Something went wrong — try again" }],
    ["not_found", { message: "Something went wrong — try again" }],
    ["some_new_code", { message: "Something went wrong — try again" }],
    ["too_many_running", { message: "3 checks are already running — wait for one to finish" }], // #33
    ["text_too_short", { message: "Select a full sentence or claim to check" }], // #4
    ["image_too_large", { message: "Can't read this image — try a screenshot" }], // #6
    ["image_unsupported", { message: "Can't read this image — try a screenshot" }],
  ])("%s", (code, view) => {
    expect(errorView({ code })).toEqual(view);
  });

  test("no error object at all → Something went wrong", () => {
    expect(errorView(undefined)).toEqual({ message: "Something went wrong — try again" });
  });

  test("text_too_long from the server uses the real count of what was sent (#5)", () => {
    expect(errorView({ code: "text_too_long" }, { body: { text: "x".repeat(5231) } })).toEqual({
      message: "Selection too long (5,231 / 5,000 characters) — select a smaller part",
    });
    expect(errorView({ code: "text_too_long" })).toEqual({ message: "Something went wrong — try again" });
  });

  test("plan_limit with a reset time shows it in the user's zone (#30)", () => {
    const now = new Date("2026-11-28T08:00:00Z");
    expect(errorView({ code: "plan_limit", resetsAt: "2026-11-28T12:30:00Z" }, { now, timeZone: "Asia/Dhaka" })).toEqual({
      message: "Your Claude plan limit is reached — resets at 6:30 PM",
    });
    expect(errorView({ code: "plan_limit", resetsAt: "not a time" }, { now })).toEqual({
      message: "Your Claude plan limit is reached — try again later",
    });
  });
});

describe("formatResetTime", () => {
  const now = new Date("2026-11-28T08:00:00Z"); // Saturday
  test("later today: time only", () => {
    expect(formatResetTime("2026-11-28T12:30:00Z", { now, timeZone: "Asia/Dhaka" })).toBe("6:30 PM");
    expect(formatResetTime("2026-11-28T09:05:00Z", { now, timeZone: "UTC" })).toBe("9:05 AM");
  });
  test("another day in the user's zone: weekday too", () => {
    expect(formatResetTime("2026-11-28T19:00:00Z", { now, timeZone: "Asia/Dhaka" })).toBe("Sun 1:00 AM");
    expect(formatResetTime("2026-11-30T09:00:00Z", { now, timeZone: "UTC" })).toBe("Mon 9:00 AM");
  });
  test("invalid → null; defaults to now and the local zone", () => {
    expect(formatResetTime("nope")).toBeNull();
    expect(formatResetTime(new Date(Date.now() + 60_000).toISOString())).toMatch(/^(\w{3} )?\d{1,2}:\d{2} [AP]M$/);
  });
});
