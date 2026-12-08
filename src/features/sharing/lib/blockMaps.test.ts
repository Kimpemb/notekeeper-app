// src/features/sharing/lib/blockMaps.test.ts
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// blockRevisioning.ts imports the database client; stub it so the original can be compared.
vi.mock("@/features/notes/db/client", () => ({ getDb: async () => ({}) }));

import { computeBlockSnapshots, hashBlockContent } from "@/features/notes/lib/blockRevisioning";
import { blockListFromContent, blockMapFromContent, hashBlock } from "@/features/sharing/lib/blockMaps";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });

const nested = doc(
  para("a", "A"),
  { type: "bulletList", attrs: { blockId: "list" }, content: [{ type: "listItem", attrs: { blockId: "li1" }, content: [para("p1", "one")] }] },
  { type: "paragraph", content: [{ type: "text", text: "no id" }] }
);

describe("blockMaps (same results as blockRevisioning.ts)", () => {
  it("lists the same blocks in the same order as computeBlockSnapshots, nested ones included", () => {
    const mine = blockListFromContent(nested);
    expect(mine).toEqual(computeBlockSnapshots(nested));
    expect(mine.map((b) => b.blockId)).toEqual(["a", "list", "li1", "p1"]);
  });

  it("hashes exactly like hashBlockContent, and like a plain SHA-256 of the canonical JSON", async () => {
    const c = JSON.stringify({ z: 1, a: { y: [2, { b: 1, a: 2 }], x: null } });
    expect(await hashBlock(c)).toBe(await hashBlockContent(c));
    const canonical = JSON.stringify({ a: { x: null, y: [2, { a: 2, b: 1 }] }, z: 1 });
    expect(await hashBlock(c)).toBe(createHash("sha256").update(canonical).digest("hex"));
  });

  it("builds a map whose hashes ignore key order", async () => {
    const one = await blockMapFromContent(JSON.stringify({ type: "doc", content: [{ type: "paragraph", attrs: { blockId: "a" }, content: [] }] }));
    const two = await blockMapFromContent(JSON.stringify({ content: [{ content: [], attrs: { blockId: "a" }, type: "paragraph" }], type: "doc" }));
    expect(one.get("a")?.hash).toBe(two.get("a")?.hash);
  });

  it("gives an empty list and map for invalid JSON or a note with no block ids", async () => {
    expect(blockListFromContent("not json")).toEqual([]);
    expect((await blockMapFromContent("not json")).size).toBe(0);
    expect((await blockMapFromContent(doc({ type: "paragraph", content: [] }))).size).toBe(0);
  });
});
