// src/features/sharing/lib/shareEligibility.test.ts
import { describe, expect, it } from "vitest";
import { canOfferShare, dialogGate } from "@/features/sharing/lib/shareEligibility";

const ok = { sourceType: "note", isCanvas: false, isCopy: false, deleted: false };

describe("canOfferShare", () => {
  it("offers Share for an ordinary text note", () => {
    expect(canOfferShare(ok)).toBe(true);
  });
  it("hides it for copies, including the Published container", () => {
    expect(canOfferShare({ ...ok, isCopy: true })).toBe(false);
  });
  it("hides it for notepads, PDF, Word and PowerPoint notes", () => {
    for (const sourceType of ["notepad", "pdf", "docx", "pptx"]) {
      expect(canOfferShare({ ...ok, sourceType })).toBe(false);
    }
  });
  it("hides it for canvases and trashed notes", () => {
    expect(canOfferShare({ ...ok, isCanvas: true })).toBe(false);
    expect(canOfferShare({ ...ok, deleted: true })).toBe(false);
  });
  it("hides it while the note is unknown", () => {
    expect(canOfferShare({ ...ok, sourceType: undefined })).toBe(false);
  });
});

describe("dialogGate", () => {
  const ok = { signedIn: true, gate: "open", handle: "set" } as const;
  it("signed out is blocked whatever else says", () => {
    expect(dialogGate({ ...ok, signedIn: false })).toEqual({ kind: "blocked", blocked: "signed_out" });
    expect(dialogGate({ ...ok, signedIn: false, gate: "checking", handle: "none" })).toEqual({ kind: "blocked", blocked: "signed_out" });
  });
  it("shows checking while the gate is being read", () => {
    expect(dialogGate({ ...ok, gate: "checking" })).toEqual({ kind: "checking" });
  });
  it("blocks with the sync-paused sentence when the gate is paused, even with no handle", () => {
    expect(dialogGate({ ...ok, gate: "paused" })).toEqual({ kind: "blocked", blocked: "sync_paused" });
    expect(dialogGate({ ...ok, gate: "paused", handle: "none" })).toEqual({ kind: "blocked", blocked: "sync_paused" });
  });
  it("shows checking while the handle is being read", () => {
    expect(dialogGate({ ...ok, handle: "checking" })).toEqual({ kind: "checking" });
  });
  it("blocks when the author has no handle (M6-G)", () => {
    expect(dialogGate({ ...ok, handle: "none" })).toEqual({ kind: "blocked", blocked: "no_handle" });
  });
  it("does not block when the handle could not be read", () => {
    expect(dialogGate({ ...ok, handle: "unknown" })).toEqual({ kind: "ready" });
  });
  it("is ready when signed in, the gate is open and a handle is set", () => {
    expect(dialogGate(ok)).toEqual({ kind: "ready" });
  });
});
