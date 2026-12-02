// src/features/sync/lib/noteFlags.test.ts
import { describe, expect, it } from "vitest";
import { applyHostedFlags, inheritFlags } from "@/features/sync/lib/noteFlags";

describe("inheritFlags (Q16)", () => {
  it("is excluded when the local note is excluded", () => {
    expect(inheritFlags({ rag_excluded: 1, source_type: "note" }, { rag_excluded: false }).ragExcluded).toBe(true);
  });
  it("is excluded when only the hosted side is excluded", () => {
    expect(inheritFlags({ rag_excluded: 0 }, { rag_excluded: true }).ragExcluded).toBe(true);
  });
  it("is not excluded when no side is", () => {
    expect(inheritFlags({ rag_excluded: 0 }, { rag_excluded: false }, null).ragExcluded).toBe(false);
  });
  it("takes the first source type it finds, local first", () => {
    expect(inheritFlags({ source_type: "pdf" }, { source_type: "note" }).sourceType).toBe("pdf");
    expect(inheritFlags({ source_type: null }, { source_type: "docx" }).sourceType).toBe("docx");
  });
  it("defaults to note with nothing to inherit from", () => {
    expect(inheritFlags(null, undefined)).toEqual({ ragExcluded: false, sourceType: "note" });
  });
});

describe("applyHostedFlags (Q17)", () => {
  it("applies a hosted exclusion the device did not know about", () => {
    const r = applyHostedFlags({ rag_excluded: 0, source_type: "note" }, { rag_excluded: true, source_type: "note" });
    expect(r).toEqual({ ragExcluded: 1, sourceType: "note", ragChanged: true });
  });
  it("applies a hosted un-exclusion", () => {
    expect(applyHostedFlags({ rag_excluded: 1 }, { rag_excluded: false }).ragChanged).toBe(true);
  });
  it("reports no change when they agree", () => {
    expect(applyHostedFlags({ rag_excluded: 1, source_type: "note" }, { rag_excluded: true, source_type: "note" }).ragChanged).toBe(false);
  });
  it("applies a changed source type", () => {
    expect(applyHostedFlags({ source_type: "note" }, { rag_excluded: false, source_type: "pdf" }).sourceType).toBe("pdf");
  });
  it("keeps local values when the hosted row has none", () => {
    expect(applyHostedFlags({ rag_excluded: 1, source_type: "pdf" }, { rag_excluded: null, source_type: null })).toEqual({
      ragExcluded: 1,
      sourceType: "pdf",
      ragChanged: false,
    });
  });
});
