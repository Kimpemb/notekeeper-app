// src/features/sharing/lib/sharedLoadResult.test.ts
import { describe, expect, it } from "vitest";
import { NO_ACCESS, loadFailure } from "@/features/sharing/lib/sharedLoadResult";

describe("loadFailure", () => {
  it("is offline for a request that failed at once", () => {
    expect(loadFailure(new Error("Failed to fetch"))).toEqual({ ok: false, reason: "error", offline: true });
  });
  it("reads the message of a plain error object, like the ones the Supabase client returns", () => {
    expect(loadFailure({ message: "TypeError: NetworkError when attempting to fetch resource." }).offline).toBe(true);
  });
  it("is not offline for a timeout, a server problem, a permission refusal or anything else", () => {
    expect(loadFailure(new Error("The operation was aborted")).offline).toBe(false);
    expect(loadFailure({ message: "Internal Server Error (500)" }).offline).toBe(false);
    expect(loadFailure({ message: "permission denied for table notes" }).offline).toBe(false);
    expect(loadFailure(new Error("boom")).offline).toBe(false);
  });
  it("never throws on odd input", () => {
    expect(loadFailure(undefined).reason).toBe("error");
    expect(loadFailure(null).ok).toBe(false);
  });
});

describe("NO_ACCESS", () => {
  it("is its own reason, apart from a load error", () => {
    expect(NO_ACCESS).toEqual({ ok: false, reason: "no_access" });
  });
});
