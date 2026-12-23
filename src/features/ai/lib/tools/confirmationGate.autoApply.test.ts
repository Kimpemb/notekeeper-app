// src/features/ai/lib/tools/confirmationGate.autoApply.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("./writeTools", () => ({}));

import { useConfirmationGate, awaitWriteDecision, type PendingWrite } from "./confirmationGate";

function write(id: string, status: PendingWrite["status"]): PendingWrite {
  return {
    id, batchId: "b", noteId: "n", toolName: "rewriteNote", toolInput: {},
    preview: { title: 'Rewrite "X"', description: "", content: "", isDestructive: false, isBatch: false, wordCount: 0 },
    status, assistantMessageId: "m", createdAt: Date.now(), autoApplied: true,
  };
}

// An auto-applied write is executed before the tool loop starts waiting on it.
describe("awaitWriteDecision for writes decided before the wait starts", () => {
  beforeEach(() => useConfirmationGate.getState().clearAll());

  it("resolves confirmed when the write already executed", async () => {
    useConfirmationGate.getState().addPendingWrite(write("a", "executed"));
    await expect(awaitWriteDecision("a")).resolves.toBe("confirmed");
  });
  it("resolves cancelled when the write already failed or was cancelled", async () => {
    useConfirmationGate.getState().addPendingWrite(write("b", "error"));
    useConfirmationGate.getState().addPendingWrite(write("c", "cancelled"));
    await expect(awaitWriteDecision("b")).resolves.toBe("cancelled");
    await expect(awaitWriteDecision("c")).resolves.toBe("cancelled");
  });
  it("still waits for a pending write", async () => {
    useConfirmationGate.getState().addPendingWrite(write("d", "pending"));
    let settled = false;
    const p = awaitWriteDecision("d").then((v) => { settled = true; return v; });
    await Promise.resolve();
    expect(settled).toBe(false);
    useConfirmationGate.getState().cancelWrite("d");
    await expect(p).resolves.toBe("cancelled");
  });
});

describe("auto-apply setting in the gate", () => {
  it("defaults to on and can be turned off", () => {
    expect(useConfirmationGate.getState().autoApplyNoteEdits).toBe(true);
    useConfirmationGate.getState().setAutoApplyNoteEdits(false);
    expect(useConfirmationGate.getState().autoApplyNoteEdits).toBe(false);
    useConfirmationGate.getState().setAutoApplyNoteEdits(true);
  });
});

describe("detachWritesFromMessage (retry)", () => {
  beforeEach(() => useConfirmationGate.getState().clearAll());

  it("cancels waiting cards and moves finished writes off the message", () => {
    const g = () => useConfirmationGate.getState();
    g().addPendingWrite({ ...write("p", "pending"), assistantMessageId: "m1" });
    g().addPendingWrite({ ...write("e", "executed"), assistantMessageId: "m1" });
    g().addPendingWrite({ ...write("u", "undone"), assistantMessageId: "m1" });
    g().addPendingWrite({ ...write("other", "executed"), assistantMessageId: "m2" });

    g().detachWritesFromMessage("m1");

    expect(g().pendingWrites.get("p")?.status).toBe("cancelled");
    expect(g().pendingWrites.get("e")?.status).toBe("executed"); // still undoable
    expect(g().pendingWrites.get("e")?.assistantMessageId).not.toBe("m1");
    expect(g().pendingWrites.get("u")?.assistantMessageId).not.toBe("m1");
    expect(g().pendingWrites.get("other")?.assistantMessageId).toBe("m2");
  });
});

