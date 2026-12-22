// src/features/ai/lib/tools/autoApply.test.ts
import { describe, it, expect } from "vitest";
import { shouldAutoApply, noteTitleFromPreview, parseWriteResultNote, MAX_AUTO_APPLY_WRITES } from "./autoApply";

describe("shouldAutoApply", () => {
  const on = { enabled: true, writesInBatch: 1 };
  it("applies the four note-edit tools", () => {
    for (const toolName of ["appendToNote", "insertInNote", "replaceInNote", "rewriteNote"]) {
      expect(shouldAutoApply({ ...on, toolName })).toBe(true);
    }
  });
  it("keeps cards for deletes, calendar, goals, restores and creates", () => {
    for (const toolName of ["deleteBlocksInNote", "deleteCalendarEvent", "deleteGoal", "createCalendarEvents",
      "updateGoal", "updateCalendarEvent", "restoreNoteVersion", "createNote", "moveNote", "createThoughtNode"]) {
      expect(shouldAutoApply({ ...on, toolName })).toBe(false);
    }
  });
  it("respects the setting", () => {
    expect(shouldAutoApply({ enabled: false, toolName: "rewriteNote", writesInBatch: 1 })).toBe(false);
  });
  it("allows exactly 5 writes and keeps cards for 6", () => {
    expect(shouldAutoApply({ enabled: true, toolName: "appendToNote", writesInBatch: MAX_AUTO_APPLY_WRITES })).toBe(true);
    expect(shouldAutoApply({ enabled: true, toolName: "appendToNote", writesInBatch: MAX_AUTO_APPLY_WRITES + 1 })).toBe(false);
  });
});

describe("noteTitleFromPreview", () => {
  it("reads the quoted title", () => {
    expect(noteTitleFromPreview('Write to "Nudge test"')).toBe("Nudge test");
    expect(noteTitleFromPreview('Rewrite "A"')).toBe("A");
    expect(noteTitleFromPreview('Replace in "Say "hi" now"')).toBe('Say "hi" now');
  });
  it("falls back", () => expect(noteTitleFromPreview("Something else")).toBe("note"));
});

describe("parseWriteResultNote", () => {
  it("returns nothing for an empty note", () => expect(parseWriteResultNote(undefined)).toEqual({}));
  it("reads the fidelity line", () => {
    const r = parseWriteResultNote("Fidelity check (before to after): paragraphs 14 to 14, words 1034 to 1036, headings 5 to 6.");
    expect(r.fidelity).toBe("paragraphs 14 to 14, words 1034 to 1036, headings 5 to 6");
    expect(r.warning).toBeUndefined();
  });
  it("reads a warning without the instruction to the model", () => {
    const r = parseWriteResultNote(
      "Fidelity check (before to after): paragraphs 3 to 1, words 40 to 10. WARNING: links dropped from 2 to 0. word count changed by -30 (from 40 to 10). Tell the user this, and offer to restore the previous version if it was not intended."
    );
    expect(r.warning).toBe("links dropped from 2 to 0. word count changed by -30 (from 40 to 10).");
    expect(r.fidelity).toBe("paragraphs 3 to 1, words 40 to 10");
  });
});
