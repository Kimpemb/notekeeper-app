// src/features/sharing/lib/followRebase.test.ts
//
// Runs the real rebase SQL against an in-memory SQLite (node:sqlite, Node 22.5+) with the real
// clone_follow statements from schema.ts and a minimal notes table. Skipped without node:sqlite.

import { createRequire } from "node:module";
import { describe, it, expect } from "vitest";

import { ALL_MIGRATIONS } from "@/features/notes/db/schema";
import type { FollowDb } from "@/features/sharing/lib/cloneFollow";
import { rebaseFollow } from "@/features/sharing/lib/followRebase";
import type { FollowBase } from "@/features/sharing/lib/followMerge";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

function makeDb(): FollowDb & { raw: any } {
  const raw = new DatabaseSync!(":memory:");
  raw.exec(`CREATE TABLE notes (id TEXT PRIMARY KEY, fork_base_revision INTEGER)`);
  for (const sql of ALL_MIGRATIONS) {
    if (!/clone_follow/.test(sql)) continue;
    try {
      raw.exec(sql);
    } catch (e) {
      const msg = String(e);
      if (msg.includes("duplicate column name") || msg.includes("already exists")) continue;
      throw e;
    }
  }
  const toQ = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
  return { raw, execute: async (sql, params = []) => raw.prepare(toQ(sql)).run(...(params as never[])) };
}

const BASE: FollowBase = {
  baseContent: '{"type":"doc"}',
  baseTitle: "New title",
  baseTags: "x",
  baseFrontmatter: null,
  baseCopyRevision: 7,
  forkBaseRevision: 7,
  seenParentId: "P2",
};

function seed(db: ReturnType<typeof makeDb>) {
  db.raw.prepare(`INSERT INTO notes (id, fork_base_revision) VALUES ('n1', 2)`).run();
  db.raw
    .prepare(
      `INSERT INTO clone_follow (note_id, clone_root_id, source_note_id, source_owner_id, base_copy_revision, base_title, base_content, created_at, last_applied_at)
       VALUES ('n1', 'n1', 's1', 'u', 2, 'Old', '{}', 1, 100)`
    )
    .run();
}

describe.skipIf(!DatabaseSync)("rebaseFollow (SQL)", () => {
  it("moves the base, the seen parent and the synced fork revision, and stamps last_applied_at", async () => {
    const db = makeDb();
    seed(db);
    await rebaseFollow(db, "n1", BASE, 5000);
    const row = db.raw.prepare(`SELECT * FROM clone_follow WHERE note_id = 'n1'`).get();
    expect(row.base_content).toBe(BASE.baseContent);
    expect(row.base_title).toBe("New title");
    expect(row.base_tags).toBe("x");
    expect(row.base_copy_revision).toBe(7);
    expect(row.seen_parent_id).toBe("P2");
    expect(row.last_applied_at).toBe(5000);
    expect(db.raw.prepare(`SELECT fork_base_revision AS r FROM notes WHERE id = 'n1'`).get().r).toBe(7);
  });

  it("keeps last_applied_at when nothing was written (rebase only)", async () => {
    const db = makeDb();
    seed(db);
    await rebaseFollow(db, "n1", BASE, null);
    expect(db.raw.prepare(`SELECT last_applied_at AS t FROM clone_follow WHERE note_id = 'n1'`).get().t).toBe(100);
  });

  it("touches only the named note", async () => {
    const db = makeDb();
    seed(db);
    db.raw.prepare(`INSERT INTO notes (id, fork_base_revision) VALUES ('n2', 2)`).run();
    db.raw
      .prepare(`INSERT INTO clone_follow (note_id, clone_root_id, source_note_id, source_owner_id, base_copy_revision, base_title, base_content, created_at) VALUES ('n2','n1','s2','u',2,'Two','{}',1)`)
      .run();
    await rebaseFollow(db, "n1", BASE, 5000);
    expect(db.raw.prepare(`SELECT base_copy_revision AS r FROM clone_follow WHERE note_id = 'n2'`).get().r).toBe(2);
    expect(db.raw.prepare(`SELECT fork_base_revision AS r FROM notes WHERE id = 'n2'`).get().r).toBe(2);
  });
});
