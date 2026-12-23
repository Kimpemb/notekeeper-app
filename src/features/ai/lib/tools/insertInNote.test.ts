// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getNoteById, updateNote } from "@/features/notes/db/queries";

vi.mock("@/features/notes/db/queries", async (orig) => ({
  ...(await orig<typeof import("@/features/notes/db/queries")>()),
  getNoteById: vi.fn(),
  updateNote:  vi.fn(),
}));

// Imported after matchMedia exists: the UI store reads it on load.
const load = async () => (await import("./writeTools")).executeInsertInNote;

const doc = { type: "doc", content: [
  { type: "heading", attrs: { level: 2, blockId: "h1" }, content: [{ type: "text", text: "First" }] },
] };

const savedTypes = () =>
  JSON.parse(vi.mocked(updateNote).mock.calls[0][1].content as string).content
    .map((n: { content: { text: string }[] }) => n.content[0].text);

describe("executeInsertInNote position", { timeout: 30000 }, () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn() });
    vi.mocked(updateNote).mockReset();
    vi.mocked(getNoteById).mockResolvedValue({ id: "n", title: "T", content: JSON.stringify(doc), plaintext: "First" } as never);
  });

  it("inserts above the first block with at_start", async () => {
    const executeInsertInNote = await load();
    const r = await executeInsertInNote({ note_id: "n", content: "# Alpha", at_start: true });
    expect(savedTypes()).toEqual(["Alpha", "First"]);
    expect(r.insertedViaFallback).toBe(false);
  });

  it("writes nothing when no position or an unknown block is given", async () => {
    const executeInsertInNote = await load();
    for (const at of [{}, { after_block_id: "nope" }]) {
      const r = await executeInsertInNote({ note_id: "n", content: "# Alpha", ...at });
      expect(r.success).toBe(false);
    }
    expect(updateNote).not.toHaveBeenCalled();
  });
});
