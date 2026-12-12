// src/features/sharing/lib/followRemovedCore.test.ts
import { describe, expect, it } from "vitest";
import { planRemovedChoices, type RemovedRowLite } from "@/features/sharing/lib/followRemovedCore";

const row = (noteId: string, extra: Partial<RemovedRowLite> = {}): RemovedRowLite => ({ noteId, cloneRootId: "root", state: "following", ...extra });
const rows = [row("a"), row("b"), row("c"), row("x", { cloneRootId: "other" }), row("s", { state: "stopped" })];
const removed = new Set(["a", "b", "c", "x", "s"]);
const flat = () => null;

describe("planRemovedChoices", () => {
  it("splits keep and trash", () => {
    const p = planRemovedChoices(
      [{ noteId: "a", choice: "keep" }, { noteId: "b", choice: "trash" }],
      rows, removed, "root", flat
    );
    expect(p).toEqual({ keep: ["a"], trash: ["b"], ignored: 0 });
  });
  it("ignores notes of another clone, stopped rows, unknown notes and notes not removed upstream", () => {
    const p = planRemovedChoices(
      [{ noteId: "x", choice: "trash" }, { noteId: "s", choice: "trash" }, { noteId: "zzz", choice: "keep" }, { noteId: "a", choice: "keep" }],
      rows, new Set(["a", "x", "s"]), "root", flat
    );
    expect(p.keep).toEqual(["a"]);
    expect(p.trash).toEqual([]);
    expect(p.ignored).toBe(3);
  });
  it("never trashes a note the check did not list as removed", () => {
    const p = planRemovedChoices([{ noteId: "b", choice: "trash" }], rows, new Set(["a"]), "root", flat);
    expect(p.trash).toEqual([]);
    expect(p.ignored).toBe(1);
  });
  it("the last choice for a note wins", () => {
    const p = planRemovedChoices([{ noteId: "a", choice: "trash" }, { noteId: "a", choice: "keep" }], rows, removed, "root", flat);
    expect(p).toEqual({ keep: ["a"], trash: [], ignored: 0 });
  });
  it("drops a note from the trash list when its ancestor is trashed too, but keeps it when asked to keep", () => {
    const parents: Record<string, string> = { b: "a", c: "b" };
    const parentOf = (id: string) => parents[id] ?? null;
    const p = planRemovedChoices(
      [{ noteId: "a", choice: "trash" }, { noteId: "b", choice: "trash" }, { noteId: "c", choice: "keep" }],
      rows, removed, "root", parentOf
    );
    expect(p.trash).toEqual(["a"]);
    expect(p.keep).toEqual(["c"]);
  });
  it("survives a parent loop", () => {
    const p = planRemovedChoices([{ noteId: "a", choice: "trash" }], rows, removed, "root", (id) => (id === "a" ? "b" : "a"));
    expect(p.trash).toEqual(["a"]);
  });
});
