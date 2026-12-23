// src/features/ai/lib/tools/versionCandidates.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { describeVersionDifference, tagVersionsBeforeAiEdits } from "./versionCandidates";
import { recordAiEdit, getAiEditTimes, clearAiEditLog } from "./aiEditLog";
import type { NoteFingerprint } from "./noteFidelity";

const fp = (o: Partial<NoteFingerprint> = {}): NoteFingerprint => ({
  words: 100, paragraphs: 10, headings: 3, listItems: 0, tables: 0, images: 0,
  links: 0, codeBlocks: 0, blockquotes: 0, subPages: 0, mathNodes: 0, ...o,
});

describe("describeVersionDifference", () => {
  it("says so when nothing differs", () => {
    expect(describeVersionDifference(fp(), fp())).toBe("same structure as the note now");
  });
  it("lists more and fewer, singular and plural", () => {
    expect(describeVersionDifference(fp({ paragraphs: 9, headings: 5, words: 101 }), fp()))
      .toBe("1 more word, 1 fewer paragraph, 2 more headings");
  });
  it("shows a table that the note lost since", () => {
    expect(describeVersionDifference(fp({ tables: 1 }), fp())).toBe("1 more table");
  });
});

describe("tagVersionsBeforeAiEdits", () => {
  // Versions are the note as it stood before a later edit; created_at = when that content was last edited.
  const versions = [
    { id: "v3", created_at: 3000 }, // state left by the AI edit that started at 2500 (written just after 2500)
    { id: "v2", created_at: 2000 }, // user's edit state, replaced by the AI edit at 2500
    { id: "v1", created_at: 1000 },
  ];

  it("picks the version just before an AI edit, not the state the edit produced", () => {
    const r = tagVersionsBeforeAiEdits(versions, [2500]);
    expect(r.latestId).toBe("v2");
    expect(r.byVersion.get("v2")).toEqual([2500]);
    expect(r.byVersion.has("v3")).toBe(false);
  });

  it("with two AI edits, flags both and reports the later one as the latest", () => {
    const r = tagVersionsBeforeAiEdits(versions, [1500, 3500]);
    expect(r.byVersion.get("v1")).toEqual([1500]);
    expect(r.byVersion.get("v3")).toEqual([3500]);
    expect(r.latestId).toBe("v3");
  });

  it("returns null when nothing is old enough (pruned or no AI edit)", () => {
    expect(tagVersionsBeforeAiEdits(versions, [500]).latestId).toBeNull();
    expect(tagVersionsBeforeAiEdits(versions, []).latestId).toBeNull();
  });
});

describe("aiEditLog", () => {
  beforeEach(() => clearAiEditLog());
  it("keeps start times per note, oldest first", () => {
    recordAiEdit("a", 30); recordAiEdit("a", 10); recordAiEdit("b", 5);
    expect(getAiEditTimes("a")).toEqual([10, 30]);
    expect(getAiEditTimes("b")).toEqual([5]);
    expect(getAiEditTimes("none")).toEqual([]);
  });
});
