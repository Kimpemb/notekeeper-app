// src/features/ai/lib/tools/confirmationGate.undo.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";

const { readStateSignature, undoRewriteNote, undoUpdateGoal } = vi.hoisted(() => ({
  readStateSignature: vi.fn(),
  undoRewriteNote:    vi.fn(async () => {}),
  undoUpdateGoal:     vi.fn(async () => {}),
}));
vi.mock("./writeTools", () => ({ readStateSignature, undoRewriteNote, undoUpdateGoal }));

import { useConfirmationGate, type PendingWrite } from "./confirmationGate";

function executed(id: string, noteId: string, signatureAfter: string, createdAt: number): PendingWrite {
  return {
    id, batchId: "b", noteId: "chat", toolName: "rewriteNote", toolInput: { note_id: noteId },
    preview: { title: 'Rewrite "X"', description: "", content: "", isDestructive: false, isBatch: false, wordCount: 0 },
    status: "executed", assistantMessageId: "m", createdAt, autoApplied: true,
    undoData: { noteId, originalContent: "{}", originalPlaintext: "" },
    signatureAfter,
  };
}
const gate = () => useConfirmationGate.getState();

describe("undo of auto-applied edits", () => {
  beforeEach(() => { gate().clearAll(); readStateSignature.mockReset(); undoRewriteNote.mockClear(); undoUpdateGoal.mockClear(); });

  it("undoes long after the edit while the note is unchanged", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", Date.now() - 3 * 3_600_000)); // 3 hours old, no expiry
    readStateSignature.mockResolvedValueOnce("sigA");
    await gate().undoWrite("a");
    expect(undoRewriteNote).toHaveBeenCalledTimes(1);
    expect(gate().pendingWrites.get("a")?.status).toBe("undone");
  });

  it("refuses to overwrite newer changes", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", 1));
    readStateSignature.mockResolvedValueOnce("sigA plus the user's own words");
    await gate().undoWrite("a");
    expect(undoRewriteNote).not.toHaveBeenCalled();
    const w = gate().pendingWrites.get("a")!;
    expect(w.status).toBe("executed");
    expect(w.undoBlocked).toContain("changed after this edit");
  });

  it("refuses when the note is gone", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", 1));
    readStateSignature.mockResolvedValueOnce(null);
    await gate().undoWrite("a");
    expect(undoRewriteNote).not.toHaveBeenCalled();
    expect(gate().pendingWrites.get("a")?.undoBlocked).toContain("no longer exists");
  });

  it("undoes two edits newest first, and refuses the older one while the newer is still applied", async () => {
    gate().addPendingWrite(executed("A", "n", "sigA", 1));
    gate().addPendingWrite(executed("B", "n", "sigB", 2));

    readStateSignature.mockResolvedValueOnce("sigB"); // note is as B left it, A is buried
    await gate().undoWrite("A");
    expect(undoRewriteNote).not.toHaveBeenCalled();

    readStateSignature.mockResolvedValueOnce("sigB");
    await gate().undoWrite("B");
    expect(gate().pendingWrites.get("B")?.status).toBe("undone");

    readStateSignature.mockResolvedValueOnce("sigA"); // back to what A left
    await gate().undoWrite("A");
    expect(gate().pendingWrites.get("A")?.status).toBe("undone");
    expect(undoRewriteNote).toHaveBeenCalledTimes(2);
  });

  it("guards goal edits the same way: undoes when unchanged, refuses when the user edited the goal", async () => {
    const goalWrite: PendingWrite = {
      ...executed("g", "n", "title=Exam", 1),
      toolName: "updateGoal",
      toolInput: { goal_id: "goal1" },
      undoData: { goalId: "goal1", originalFields: { title: "Old" } },
    };
    gate().addPendingWrite(goalWrite);

    readStateSignature.mockResolvedValueOnce("title=Exam edited by user");
    await gate().undoWrite("g");
    expect(undoUpdateGoal).not.toHaveBeenCalled();
    expect(gate().pendingWrites.get("g")?.undoBlocked).toContain("changed after this edit");

    readStateSignature.mockResolvedValueOnce("title=Exam");
    await gate().undoWrite("g");
    expect(undoUpdateGoal).toHaveBeenCalledTimes(1);
    expect(gate().pendingWrites.get("g")?.status).toBe("undone");
    // the guard reads the tool's own undo data, not a note id
    expect(readStateSignature).toHaveBeenCalledWith("updateGoal", { goalId: "goal1", originalFields: { title: "Old" } });
  });
});
