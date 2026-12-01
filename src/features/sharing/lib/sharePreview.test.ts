// src/features/sharing/lib/sharePreview.test.ts

import { describe, it, expect } from "vitest";
import { planPublish, type SourceNote } from "@/features/sharing/lib/publishPlan";
import { summarizePlan } from "@/features/sharing/lib/sharePreview";
import { NEVER_COPIED_LINE, REFUSAL_TEXT } from "@/features/sharing/lib/shareDialogText";

const doc = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph", attrs: { blockId: "b" }, content: [{ type: "text", text: "x" }] }],
});

let order = 0;
const note = (id: string, parent: string | null, over: Partial<SourceNote> = {}): SourceNote => ({
  id,
  title: `T-${id}`,
  content: doc,
  parent_id: parent,
  sort_order: order++,
  tags: null,
  frontmatter: null,
  source_type: "note",
  rag_excluded: 0,
  deleted_at: null,
  ...over,
});

let n = 0;
const plan = (vault: SourceNote[], rootId = "r") =>
  planPublish({
    rootId,
    vault,
    containerId: null,
    existingLinks: new Map(),
    knownBlocks: new Map(),
    newId: () => `new-${++n}`,
  });

describe("summarizePlan", () => {
  it("counts the notes that will be copied", () => {
    const s = summarizePlan(plan([note("r", null), note("a", "r"), note("b", "r")]));
    expect(s).toEqual({
      ok: true,
      copyCount: 3,
      lines: ["3 notes will be copied.", NEVER_COPIED_LINE],
    });
  });

  it("reports skipped notes and the notes below them", () => {
    const vault = [
      note("r", null),
      note("a", "r", { rag_excluded: 1 }),
      note("a1", "a"),
      note("b", "r"),
    ];
    const s = summarizePlan(plan(vault));
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.copyCount).toBe(2);
    expect(s.lines[0]).toBe("2 notes will be copied.");
    expect(s.lines[1]).toBe("Skipped: 1 excluded from search and AI (and 1 note below them).");
  });

  it("turns a refusal into its sentence", () => {
    const s = summarizePlan(plan([note("r", null, { rag_excluded: 1 })]));
    expect(s).toEqual({ ok: false, text: REFUSAL_TEXT.root_ai_excluded });
  });

  it("refuses a missing root", () => {
    expect(summarizePlan(plan([], "nope"))).toEqual({ ok: false, text: REFUSAL_TEXT.root_missing });
  });
});
