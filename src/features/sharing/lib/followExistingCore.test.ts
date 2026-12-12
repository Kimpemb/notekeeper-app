// src/features/sharing/lib/followExistingCore.test.ts
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { INSERT_EXISTING_ROW_SQL, pendingBackfill, planExistingRows, type ExistingFork } from "@/features/sharing/lib/followExistingCore";

const f = (id: string, parentId: string | null, extra: Partial<ExistingFork> = {}): ExistingFork => ({
  id, parentId, sourceNoteId: `src-${id}`, ownerId: "amy", forkBaseRevision: 3, ...extra,
});
const roots = (ids: string[], root = "S") => new Map(ids.map((i) => [`src-${i}`, root]));

describe("planExistingRows", () => {
  it("makes one row per clone note under the top of the clone, with the real revision", () => {
    const forks = [f("top", null), f("a", "top"), f("b", "a", { forkBaseRevision: 7 })];
    const rows = planExistingRows(forks, [], roots(["top", "a", "b"]));
    expect(rows.map((r) => [r.noteId, r.cloneRootId, r.baseCopyRevision, r.shareRootId])).toEqual([
      ["top", "top", 3, "S"], ["a", "top", 3, "S"], ["b", "top", 7, "S"],
    ]);
  });
  it("skips regenerated clones (no revision), unknown owner, notes with a row of any state, and copies the server did not answer for", () => {
    const forks = [f("r", null, { forkBaseRevision: null }), f("o", null, { ownerId: null }), f("has", null), f("unk", null), f("ok", null)];
    const rows = planExistingRows(forks, [{ noteId: "has", cloneRootId: "has" }], roots(["r", "o", "has", "ok"]));
    expect(rows.map((r) => r.noteId)).toEqual(["ok"]);
  });
  it("joins the clone of a parent that already has a row", () => {
    const forks = [f("p", null), f("c", "p")];
    const rows = planExistingRows(forks, [{ noteId: "p", cloneRootId: "rootX" }], roots(["p", "c"]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ noteId: "c", cloneRootId: "rootX" });
  });
  it("does not join clones of another owner or another share", () => {
    const forks = [f("p", null), f("c", "p", { ownerId: "bob" }), f("d", "p")];
    const share = new Map([["src-p", "S"], ["src-c", "S"], ["src-d", "T"]]);
    const rows = planExistingRows(forks, [], share);
    expect(Object.fromEntries(rows.map((r) => [r.noteId, r.cloneRootId]))).toEqual({ p: "p", c: "c", d: "d" });
  });
  it("survives a parent loop", () => {
    const rows = planExistingRows([f("a", "b"), f("b", "a")], [], roots(["a", "b"]));
    expect(rows).toHaveLength(2);
  });
});

describe("pendingBackfill", () => {
  it("is true only for a tracked clone note with no row", () => {
    expect(pendingBackfill([f("a", null)], new Set())).toBe(true);
    expect(pendingBackfill([f("a", null)], new Set(["a"]))).toBe(false);
    expect(pendingBackfill([f("a", null, { forkBaseRevision: null })], new Set())).toBe(false);
  });
});

describe("INSERT_EXISTING_ROW_SQL", () => {
  it("writes an empty base and the revision, and never overwrites an existing row", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE clone_follow (note_id TEXT PRIMARY KEY, clone_root_id TEXT NOT NULL, source_note_id TEXT NOT NULL, source_owner_id TEXT NOT NULL,
      base_copy_revision INTEGER NOT NULL, base_title TEXT NOT NULL, base_content TEXT NOT NULL, base_tags TEXT, base_frontmatter TEXT, created_at INTEGER NOT NULL,
      share_root_id TEXT, state TEXT NOT NULL DEFAULT 'following')`);
    const run = (rev: number) => db.prepare(INSERT_EXISTING_ROW_SQL.replace(/\$(\d)/g, "?$1")).run("n", "r", "src", "amy", rev, 1, "S");
    run(3);
    db.prepare("UPDATE clone_follow SET base_content = 'real', state = 'stopped' WHERE note_id = 'n'").run();
    run(9);
    const row = db.prepare("SELECT * FROM clone_follow").get() as Record<string, unknown>;
    expect(row).toMatchObject({ base_copy_revision: 3, base_content: "real", state: "stopped" });
    db.exec("DELETE FROM clone_follow");
    run(5);
    expect(db.prepare("SELECT base_content, base_title, state, base_copy_revision FROM clone_follow").get()).toMatchObject({ base_content: "", base_title: "", state: "following", base_copy_revision: 5 });
  });
});
