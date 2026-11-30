// src/features/sharing/lib/handles.test.ts
import { describe, it, expect } from "vitest";
import {
  normalizeHandle,
  checkHandleFormat,
  normalizeDisplayName,
  claimErrorText,
} from "./handles";

describe("normalizeHandle", () => {
  it("trims, lower-cases and drops a leading @", () => {
    expect(normalizeHandle("  @Alice_1 ")).toBe("alice_1");
    expect(normalizeHandle("@@bob")).toBe("bob");
  });
});

describe("checkHandleFormat", () => {
  it("accepts 3 to 30 of a-z, 0-9, underscore, after normalising", () => {
    expect(checkHandleFormat("Abc")).toEqual({ ok: true, handle: "abc" });
    expect(checkHandleFormat("x".repeat(30)).ok).toBe(true);
    expect(checkHandleFormat("@jay_k9")).toEqual({ ok: true, handle: "jay_k9" });
  });
  it("refuses too short and too long", () => {
    expect(checkHandleFormat("ab").ok).toBe(false);
    expect(checkHandleFormat("x".repeat(31)).ok).toBe(false);
    expect(checkHandleFormat("   ").ok).toBe(false);
  });
  it("refuses other characters, including wildcards and non-ASCII", () => {
    for (const bad of ["bad-name", "with space", "bob%", "émile_x", "a.b.c"]) {
      expect(checkHandleFormat(bad).ok).toBe(false);
    }
  });
  it("allows a trailing underscore", () => {
    expect(checkHandleFormat("bob_").ok).toBe(true);
  });
});

describe("normalizeDisplayName", () => {
  it("returns null for blank and the trimmed text otherwise", () => {
    expect(normalizeDisplayName("   ")).toBeNull();
    expect(normalizeDisplayName("")).toBeNull();
    expect(normalizeDisplayName("  Jay K  ")).toBe("Jay K");
  });
});

describe("claimErrorText", () => {
  it("maps the server's error words", () => {
    expect(claimErrorText("handle_taken")).toMatch(/taken/);
    expect(claimErrorText("reserved_handle")).toMatch(/reserved/);
    expect(claimErrorText("invalid_handle")).toMatch(/3 to 30/);
    expect(claimErrorText("display_name_too_long")).toMatch(/60/);
    expect(claimErrorText("not_signed_in")).toMatch(/signed out/);
  });
  it("returns null for anything else", () => {
    expect(claimErrorText("Failed to fetch")).toBeNull();
    expect(claimErrorText(null)).toBeNull();
    expect(claimErrorText(undefined)).toBeNull();
  });
});
