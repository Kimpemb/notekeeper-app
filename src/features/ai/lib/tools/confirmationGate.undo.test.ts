// src/features/ai/lib/tools/confirmationGate.undo.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";

const { readNoteSignature, undoRewriteNote } = vi.hoisted(() => ({
  readNoteSignature: vi.fn(),
  undoRewriteNote:   vi.fn(async () => {}),
}));
vi.mock("./writeTools", () => ({ readNoteSignature, undoRewriteNote }));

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
  beforeEach(() => { gate().clearAll(); readNoteSignature.mockReset(); undoRewriteNote.mockClear(); });

  it("undoes long after the edit while the note is unchanged", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", Date.now() - 3 * 3_600_000)); // 3 hours old, no expiry
    readNoteSignature.mockResolvedValueOnce("sigA");
    await gate().undoWrite("a");
    expect(undoRewriteNote).toHaveBeenCalledTimes(1);
    expect(gate().pendingWrites.get("a")?.status).toBe("undone");
  });

  it("refuses to overwrite newer changes", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", 1));
    readNoteSignature.mockResolvedValueOnce("sigA plus the user's own words");
    await gate().undoWrite("a");
    expect(undoRewriteNote).not.toHaveBeenCalled();
    const w = gate().pendingWrites.get("a")!;
    expect(w.status).toBe("executed");
    expect(w.undoBlocked).toContain("changed after this edit");
  });

  it("refuses when the note is gone", async () => {
    gate().addPendingWrite(executed("a", "n", "sigA", 1));
    readNoteSignature.mockResolvedValueOnce(null);
    await gate().undoWrite("a");
    expect(undoRewriteNote).not.toHaveBeenCalled();
    expect(gate().pendingWrites.get("a")?.undoBlocked).toContain("no longer exists");
  });

  it("undoes two edits newest first, and refuses the older one while the newer is still applied", async () => {
    gate().addPendingWrite(executed("A", "n", "sigA", 1));
    gate().addPendingWrite(executed("B", "n", "sigB", 2));

    readNoteSignature.mockResolvedValueOnce("sigB"); // note is as B left it, A is buried
    await gate().undoWrite("A");
    expect(undoRewriteNote).not.toHaveBeenCalled();

    readNoteSignature.mockResolvedValueOnce("sigB");
    await gate().undoWrite("B");
    expect(gate().pendingWrites.get("B")?.status).toBe("undone");

    readNoteSignature.mockResolvedValueOnce("sigA"); // back to what A left
    await gate().undoWrite("A");
    expect(gate().pendingWrites.get("A")?.status).toBe("undone");
    expect(undoRewriteNote).toHaveBeenCalledTimes(2);
  });
});
