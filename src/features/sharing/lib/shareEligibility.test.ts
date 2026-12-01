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
  it("signed out is blocked whatever the gate says", () => {
    expect(dialogGate({ signedIn: false, gate: "open" })).toEqual({ kind: "blocked", blocked: "signed_out" });
    expect(dialogGate({ signedIn: false, gate: "checking" })).toEqual({ kind: "blocked", blocked: "signed_out" });
  });
  it("shows checking while the gate is being read", () => {
    expect(dialogGate({ signedIn: true, gate: "checking" })).toEqual({ kind: "checking" });
  });
  it("blocks with the sync-paused sentence when the gate is paused", () => {
    expect(dialogGate({ signedIn: true, gate: "paused" })).toEqual({ kind: "blocked", blocked: "sync_paused" });
  });
  it("is ready when signed in and the gate is open", () => {
    expect(dialogGate({ signedIn: true, gate: "open" })).toEqual({ kind: "ready" });
  });
});
