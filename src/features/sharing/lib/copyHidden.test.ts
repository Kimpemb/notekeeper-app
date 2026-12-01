// src/features/sharing/lib/copyHidden.test.ts
//
// Runs the real predicate against an in-memory SQLite (node:sqlite, Node 22.5+); the SQL-backed
// tests are skipped on a Node without it.

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { notCopySql } from "@/features/sharing/lib/copyHidden";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

describe("notCopySql", () => {
  it("is wrapped in parentheses so it is safe after OR", () => {
    const sql = notCopySql("n.id");
    expect(sql.startsWith("(")).toBe(true);
    expect(sql.endsWith(")")).toBe(true);
  });
  it("builds a predicate on the given column", () => {
    expect(notCopySql("n.id")).toContain("pl_hide.copy_note_id = n.id");
  });
  it("refuses anything that is not a plain column reference", () => {
    expect(() => notCopySql("n.id; DROP TABLE notes")).toThrow();
    expect(() => notCopySql("")).toThrow();
    expect(() => notCopySql("a.b.c")).toThrow();
  });
});

describe.skipIf(DatabaseSync === null)("notCopySql (real SQL)", () => {
  function makeDb() {
    const raw = new DatabaseSync!(":memory:");
    raw.exec(`
      CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, deleted_at INTEGER);
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE publish_links (copy_note_id TEXT PRIMARY KEY, root_copy_id TEXT, owner_id TEXT, source_note_id TEXT);
      CREATE TABLE note_blocks_like (block_id TEXT, note_id TEXT);
      INSERT INTO notes VALUES ('src', 'Source', NULL), ('copy', 'Source', NULL), ('other', 'Other', NULL);
      INSERT INTO publish_links VALUES ('copy', 'copy', 'u', 'src');
      INSERT INTO note_blocks_like VALUES ('b1', 'src'), ('b2', 'copy');
    `);
    return raw;
  }

  it("hides a copy and keeps its source and unrelated notes", () => {
    const rows = makeDb()
      .prepare(`SELECT n.id FROM notes n WHERE ${notCopySql("n.id")} ORDER BY n.id`)
      .all();
    expect(rows).toEqual([{ id: "other" }, { id: "src" }]);
  });

  it("works on an unaliased table reference", () => {
    const rows = makeDb()
      .prepare(`SELECT id FROM notes WHERE title = 'Source' AND ${notCopySql("notes.id")}`)
      .all();
    expect(rows).toEqual([{ id: "src" }]);
  });

  it("works on a note_id column of another table", () => {
    const rows = makeDb()
      .prepare(`SELECT block_id FROM note_blocks_like bf WHERE ${notCopySql("bf.note_id")}`)
      .all();
    expect(rows).toEqual([{ block_id: "b1" }]);
  });

  it("keeps hiding a copy after its share is unlinked (the link row stays)", () => {
    const raw = makeDb();
    const rows = raw.prepare(`SELECT id FROM notes WHERE ${notCopySql("notes.id")} AND id = 'copy'`).all();
    expect(rows).toEqual([]);
  });

  it("shows a note again once its link row is gone", () => {
    const raw = makeDb();
    raw.exec(`DELETE FROM publish_links WHERE copy_note_id = 'copy'`);
    const rows = raw.prepare(`SELECT id FROM notes WHERE ${notCopySql("notes.id")} ORDER BY id`).all();
    expect(rows).toEqual([{ id: "copy" }, { id: "other" }, { id: "src" }]);
  });

  it("hides the Published container, found through app_settings", () => {
    const raw = makeDb();
    raw.exec(`INSERT INTO app_settings VALUES ('published_container_id', 'other')`);
    const rows = raw.prepare(`SELECT id FROM notes WHERE ${notCopySql("notes.id")} ORDER BY id`).all();
    expect(rows).toEqual([{ id: "src" }]);
  });

  it("hides nothing extra when no container id is stored", () => {
    const raw = makeDb();
    const rows = raw.prepare(`SELECT id FROM notes WHERE ${notCopySql("notes.id")} ORDER BY id`).all();
    expect(rows).toEqual([{ id: "other" }, { id: "src" }]);
  });
});
