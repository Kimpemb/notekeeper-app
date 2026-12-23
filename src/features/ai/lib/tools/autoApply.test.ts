// src/features/ai/lib/tools/autoApply.test.ts
import { describe, it, expect } from "vitest";
import {
  shouldAutoApply, noteTitleFromPreview, parseWriteResultNote, MAX_AUTO_APPLY_WRITES,
  undoVerdict, contentSignature, formatAgo, countAutoApplyItems, doneLabel,
} from "./autoApply";

describe("shouldAutoApply", () => {
  const on = { enabled: true, writesInBatch: 1 };
  it("applies note edits, calendar events and goals", () => {
    for (const toolName of ["appendToNote", "insertInNote", "replaceInNote", "rewriteNote",
      "createCalendarEvents", "updateCalendarEvent", "linkNoteToEvent", "createGoal", "updateGoal", "linkNoteToGoal"]) {
      expect(shouldAutoApply({ ...on, toolName })).toBe(true);
    }
  });
  it("keeps cards for deletes, unlinking, bulk units, restores and notes/thought-graph changes", () => {
    for (const toolName of ["deleteBlocksInNote", "deleteCalendarEvent", "deleteGoal", "unlinkNoteFromGoal",
      "createCoverableUnits", "restoreNoteVersion", "createNote", "moveNote", "renameNote", "createThoughtNode"]) {
      expect(shouldAutoApply({ ...on, toolName })).toBe(false);
    }
  });
  it("keeps the card when a calendar clash needs a decision", () => {
    expect(shouldAutoApply({ ...on, toolName: "createCalendarEvents", hasConflicts: true })).toBe(false);
    expect(shouldAutoApply({ ...on, toolName: "createCalendarEvents", hasConflicts: false })).toBe(true);
  });
  it("keeps the card when one write touches more than 5 items", () => {
    expect(shouldAutoApply({ ...on, toolName: "createCalendarEvents", items: 5 })).toBe(true);
    expect(shouldAutoApply({ ...on, toolName: "createCalendarEvents", items: 6 })).toBe(false);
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

describe("undoVerdict", () => {
  it("allows undo only when the note is as the AI left it", () => {
    expect(undoVerdict("a", "a")).toBe("ok");
    expect(undoVerdict("a", "b")).toBe("changed");
    expect(undoVerdict("a", null)).toBe("missing");
    expect(undoVerdict(undefined, "a")).toBe("unknown");
  });
});

describe("contentSignature", () => {
  const t = (text: string) => ({ type: "text", text });
  const para = (...c: unknown[]) => ({ type: "paragraph", content: c });
  const h = (level: number, text: string) => ({ type: "heading", attrs: { level }, content: [t(text)] });
  const doc = (...c: unknown[]) => ({ type: "doc", content: c });

  it("ignores empty paragraphs, block ids, whitespace and inline marks", () => {
    const a = doc(h(2, "Test note."), para(t("Hello "), t("world")));
    const b = doc(
      { type: "paragraph" },
      { ...h(2, "Test note."), attrs: { level: 2, id: "x1" } },
      para({ ...t("Hello "), marks: [{ type: "italic" }] }, t("  world ")),
    );
    expect(contentSignature(a)).toBe(contentSignature(b));
  });
  it("changes when words, block type or heading level change", () => {
    const base = contentSignature(doc(h(2, "Title"), para(t("Body"))));
    expect(contentSignature(doc(h(2, "Title"), para(t("Body!"))))).not.toBe(base);
    expect(contentSignature(doc(h(3, "Title"), para(t("Body"))))).not.toBe(base);
    expect(contentSignature(doc(para(t("Title")), para(t("Body"))))).not.toBe(base);
  });
  it("changes when blocks are reordered or images and tables are added", () => {
    const base = contentSignature(doc(para(t("one")), para(t("two"))));
    expect(contentSignature(doc(para(t("two")), para(t("one"))))).not.toBe(base);
    expect(contentSignature(doc(para(t("one")), para(t("two")), { type: "image" }))).not.toBe(base);
  });
  it("handles junk input", () => expect(contentSignature(null)).toBe(""));
});

describe("formatAgo", () => {
  const now = 1_000_000_000;
  it("formats ages", () => {
    expect(formatAgo(now - 10_000, now)).toBe("just now");
    expect(formatAgo(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(formatAgo(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(formatAgo(now - 2 * 86_400_000, now)).toBe("2 d ago");
  });
});

describe("countAutoApplyItems", () => {
  it("counts events, whether an array or a JSON string", () => {
    expect(countAutoApplyItems("createCalendarEvents", { events: [{}, {}, {}] })).toBe(3);
    expect(countAutoApplyItems("createCalendarEvents", { events: JSON.stringify([{}, {}]) })).toBe(2);
    expect(countAutoApplyItems("createCalendarEvents", { events: "not json" })).toBe(1);
  });
  it("counts a goal plus its milestones", () => {
    expect(countAutoApplyItems("createGoal", { title: "g" })).toBe(1);
    expect(countAutoApplyItems("createGoal", { milestones: JSON.stringify([{}, {}, {}, {}, {}]) })).toBe(6);
  });
  it("counts other writes as one", () => expect(countAutoApplyItems("updateGoal", {})).toBe(1));
});

describe("doneLabel", () => {
  it("words each kind of change in the past tense", () => {
    expect(doneLabel("rewriteNote", 'Rewrite "Nudge test"')).toBe("Edited \u201cNudge test\u201d");
    expect(doneLabel("createCalendarEvents", "Create 3 calendar events")).toBe("Added 3 calendar events");
    expect(doneLabel("updateGoal", 'Update "Exam prep"')).toBe('Updated "Exam prep"');
    expect(doneLabel("createGoal", 'Create goal "Learn Rust"')).toBe('Created goal "Learn Rust"');
    expect(doneLabel("linkNoteToGoal", 'Link "A" to goal "B"')).toBe('Linked "A" to goal "B"');
    expect(doneLabel("somethingElse", "Whatever")).toBe("Whatever");
  });
});
