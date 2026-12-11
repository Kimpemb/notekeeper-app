// src/features/sharing/lib/followDifferences.test.ts
import { describe, expect, it } from "vitest";
import { noteDifference, sortDifferences, type NoteDifference } from "@/features/sharing/lib/followDifferences";

const para = (id: string, text: string) => ({ type: "paragraph", attrs: { blockId: id }, content: [{ type: "text", text }] });
const doc = (...kids: unknown[]) => JSON.stringify({ type: "doc", content: kids });
const d = (title = "T", tags: string | null = null, frontmatter: string | null = null) => ({ title, tags, frontmatter });
const BASE = doc(para("a", "A"), para("b", "B"), para("c", "C"));

describe("noteDifference", () => {
  it("is null when the clone matches the source as last seen", async () => {
    expect(await noteDifference("n", "T", { content: BASE, details: d() }, { content: BASE, details: d() })).toBeNull();
  });

  it("treats null and empty tags as the same", async () => {
    expect(await noteDifference("n", "T", { content: BASE, details: d("T", null) }, { content: BASE, details: d("T", "") })).toBeNull();
  });

  it("reports a title that differs, with both titles", async () => {
    const r = await noteDifference("n", "Mine", { content: BASE, details: d("Source title") }, { content: BASE, details: d("My title") });
    expect(r?.lines).toEqual(["Title: yours \u201cMy title\u201d, the source \u201cSource title\u201d."]);
    expect(r?.hasDetails).toBe(true);
  });

  it("reports tags and properties", async () => {
    const r = await noteDifference("n", "T", { content: BASE, details: d("T", "a", "x") }, { content: BASE, details: d("T", null, "y") });
    expect(r?.lines).toEqual(["Tags: yours (none), the source \u201ca\u201d.", "Note properties differ."]);
  });

  it("counts the blocks the clone changed, added or removed", async () => {
    const changed = doc(para("a", "A"), para("b", "B mine"), para("c", "C"));
    expect((await noteDifference("n", "T", { content: BASE, details: d() }, { content: changed, details: d() }))?.lines).toEqual(["1 block differs from the source."]);
    const added = doc(para("a", "A"), para("b", "B"), para("c", "C"), para("z", "Z"));
    expect((await noteDifference("n", "T", { content: BASE, details: d() }, { content: added, details: d() }))?.lines).toEqual(["1 block differs from the source."]);
    const removed = doc(para("a", "A"), para("c", "C"));
    expect((await noteDifference("n", "T", { content: BASE, details: d() }, { content: removed, details: d() }))?.lines).toEqual(["1 block differs from the source."]);
    const two = doc(para("a", "A mine"), para("b", "B mine"), para("c", "C"));
    expect((await noteDifference("n", "T", { content: BASE, details: d() }, { content: two, details: d() }))?.lines).toEqual(["2 blocks differ from the source."]);
  });

  it("is quiet again once the base holds what the clone holds (a kept difference moved into the base)", async () => {
    const mine = doc(para("a", "A"), para("b", "B mine"), para("c", "C"));
    expect(await noteDifference("n", "T", { content: mine, details: d() }, { content: mine, details: d() })).toBeNull();
  });
});

describe("sortDifferences", () => {
  const item = (title: string, hasDetails: boolean): NoteDifference => ({ noteId: title, title, lines: ["x"], hasDetails });
  it("lists title and tag differences first, then by title", () => {
    const r = sortDifferences([item("b", false), item("c", true), item("a", false), item("a2", true)]);
    expect(r.items.map((i) => i.title)).toEqual(["a2", "c", "a", "b"]);
    expect(r.more).toBe(0);
  });
  it("caps the list and says how many more there were", () => {
    const many = Array.from({ length: 5 }, (_, i) => item(`n${i}`, false));
    const r = sortDifferences(many, 3);
    expect(r.items).toHaveLength(3);
    expect(r.more).toBe(2);
  });
});
