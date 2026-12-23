import { describe, it, expect, vi, beforeEach } from "vitest";
import { addLiveEditor } from "./liveEditors";
import { withNoteWrite } from "./noteWrite";

const db = vi.hoisted(() => ({ content: "old" }));
vi.mock("@/features/notes/db/queries", () => ({
  getNoteById:    async () => ({ content: db.content }),
  syncNoteBlocks: vi.fn(),
}));
vi.mock("@/features/notes/lib/blockRevisioning", () => ({ writeBlockRevisionSnapshot: vi.fn() }));
vi.mock("@/features/sync/lib/pushToHostedSync",  () => ({ pushToHostedSync: vi.fn(async () => {}) }));
vi.mock("@/features/ai/store/useAIStore", () => ({ useAIStore: { getState: () => ({ enabled: false }) } }));

function fakeEditor(flush: () => Promise<void>, log: string[]) {
  return {
    setLocked: (l: boolean) => { log.push(l ? "lock" : "unlock"); },
    flush,
    reload: (c: string) => { log.push(`reload:${c}`); },
  };
}

describe("withNoteWrite", () => {
  beforeEach(() => { db.content = "old"; });

  it("saves pending typing before writing, then reloads the editor", async () => {
    const log: string[] = [];
    const remove = addLiveEditor("n", fakeEditor(async () => { db.content = "typed"; log.push("flush"); }, log));
    await withNoteWrite("n", async () => { log.push(`write over:${db.content}`); db.content = "typed+ai"; });
    remove();
    expect(log).toEqual(["lock", "flush", "write over:typed", "reload:typed+ai", "unlock"]);
  });

  it("writes nothing and unlocks when saving the typing fails", async () => {
    const log: string[] = [];
    const remove = addLiveEditor("n", fakeEditor(async () => { throw new Error("disk"); }, log));
    const write = vi.fn(async () => {});
    await expect(withNoteWrite("n", write)).rejects.toThrow("disk");
    remove();
    expect(write).not.toHaveBeenCalled();
    expect(log).toEqual(["lock", "unlock"]);
  });
});
