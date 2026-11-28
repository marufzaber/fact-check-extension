// Every user-facing string, exactly as SPEC §4 or Connoisseur approved it.
import { expect, test } from "bun:test";
import { MESSAGES } from "../lib/messages.js";

test("SPEC and approved wording", () => {
  expect(MESSAGES).toMatchObject({
    setupNeeded: "Set up the server address and access key in Settings",
    unreachable: "Can't reach your fact-check server",
    signedOut: "The server's Claude sign-in needs renewing",
    somethingWrong: "Something went wrong — try again",
    connected: "Connected",
    wrongKey: "Wrong access key",
    wrongKeyCard: "Wrong access key — check it in Settings",
    rateLimited: "Too many wrong access keys — try again in 10 minutes",
    invalidAddress: "Enter the server address, starting with https://",
    missingKey: "Enter the access key",
    permissionDenied: "Chrome needs your permission to reach this server",
    checking: "Checking…",
    cancelled: "Cancelled",
    cancel: "Cancel",
    imageAccessNote: "Needed only to download an image you right-click. The extension never reads pages.",
  });
});
