// src/features/sharing/lib/cloneFollow.test.ts
//
// T2.1: runs the real SQL of cloneFollow.ts against an in-memory SQLite (node:sqlite, Node 22.5+),
// using the real clone_follow statements from schema.ts, with plans from the real planClone.
// Skipped on a Node without node:sqlite.

import { createRequire } from "node:module";
import { describe, it, expect } from "vitest";

import { ALL_MIGRATIONS } from "@/features/notes/db/schema";
import { planClone, type CloneSourceNote } from "@/features/sharing/lib/cloneCore";
import { followRowFor, insertCloneFollow, type FollowDb } from "@/features/sharing/lib/cloneFollow";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  // createRequire: vite strips the "node:" prefix from a plain import of node:sqlite and fails.
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

// Same tolerance as initDb: a repeated ALTER ADD COLUMN is not an error.
function runFollowMigrations(raw: any): void {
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
}

function makeDb(): FollowDb & { raw: any } {
  const raw = new DatabaseSync!(":memory:");
  runFollowMigrations(raw);
  const toQ = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
  return {
    raw,
    async execute(sql: string, params: unknown[] = []) {
      return raw.prepare(toQ(sql)).run(...params);
    },
  };
}

const para = (blockId: string, text = "x") => ({
  type: "paragraph",
  attrs: { blockId },
  content: [{ type: "text", text }],
});
const doc = (...c: unknown[]) => JSON.stringify({ type: "doc", content: c });

function src(id: string, parent: string | null, revision: number | null, extra: Partial<CloneSourceNote> = {}): CloneSourceNote {
  return {
    id,
    title: `Title ${id}`,
    content: doc(para(`blk-${id}`, `text ${id}`)),
    parent_id: parent,
    sort_order: 1,
    tags: null,
    frontmatter: null,
    revision,
    owner_id: "owner-1",
    ...extra,
  };
}

let n = 0;
function plan(notes: CloneSourceNote[], taken: string[] = []) {
  const p = planClone({
    rootId: "r",
    notes,
    takenBlockIds: new Set(taken),
    newNoteId: () => `new-${++n}`,
    newBlockId: () => `nb-${++n}`,
  });
  if (!p.ok) throw new Error("plan failed");
  return p;
}

const d = DatabaseSync ? describe : describe.skip;

describe("followRowFor (pure)", () => {
  it("builds a row from the planned content when block ids are kept", () => {
    const p = plan([src("r", null, 7, { tags: "a,b", frontmatter: "{\"k\":1}" })]);
    const row = followRowFor(p.notes[0], { cloneRootId: p.rootNewId, regenerated: p.regenerated });
    expect(row).toEqual({
      noteId: p.notes[0].newId,
      cloneRootId: p.rootNewId,
      shareRootId: null,
      sourceNoteId: "r",
      sourceOwnerId: "owner-1",
      baseCopyRevision: 7,
      baseTitle: "Title r",
      baseContent: p.notes[0].content,
      baseTags: "a,b",
      baseFrontmatter: "{\"k\":1}",
    });
  });

  it("gives no row for a regenerated clone", () => {
    const p = plan([src("r", null, 7)], ["blk-r"]);
    expect(p.regenerated).toBe(true);
    expect(followRowFor(p.notes[0], { cloneRootId: p.rootNewId, regenerated: p.regenerated })).toBeNull();
  });

  it("gives no row when the shared revision is unknown", () => {
    const p = plan([src("r", null, null)]);
    expect(p.regenerated).toBe(false);
    expect(followRowFor(p.notes[0], { cloneRootId: p.rootNewId, regenerated: false })).toBeNull();
  });
});

d("clone_follow in SQLite", () => {
  it("creates one row per note, all pointing at the clone root, base = planned content", async () => {
    const db = makeDb();
    const p = plan([src("r", null, 3), src("a", "r", 5), src("b", "a", 9)]);
    for (const note of p.notes) {
      await insertCloneFollow(db, note, { cloneRootId: p.rootNewId, regenerated: p.regenerated, now: 111 });
    }
    const rows = db.raw.prepare(`SELECT * FROM clone_follow ORDER BY source_note_id`).all();
    expect(rows).toHaveLength(3);
    expect(rows.map((r: any) => r.source_note_id)).toEqual(["a", "b", "r"]);
    expect(new Set(rows.map((r: any) => r.clone_root_id))).toEqual(new Set([p.rootNewId]));
    for (const r of rows as any[]) {
      const planned = p.notes.find((x) => x.forkedFromNoteId === r.source_note_id)!;
      expect(r.note_id).toBe(planned.newId);
      expect(r.base_copy_revision).toBe(planned.forkBaseRevision);
      expect(r.base_content).toBe(planned.content);
      expect(r.base_title).toBe(planned.title);
      expect(r.source_owner_id).toBe("owner-1");
      expect(r.created_at).toBe(111);
    }
  });

  it("creates no rows for a regenerated clone", async () => {
    const db = makeDb();
    const p = plan([src("r", null, 3), src("a", "r", 5)], ["blk-a"]);
    expect(p.regenerated).toBe(true);
    for (const note of p.notes) {
      const wrote = await insertCloneFollow(db, note, { cloneRootId: p.rootNewId, regenerated: p.regenerated });
      expect(wrote).toBe(false);
    }
    expect(db.raw.prepare(`SELECT COUNT(*) AS c FROM clone_follow`).get().c).toBe(0);
  });

  it("keeps NULL tags and frontmatter as NULL", async () => {
    const db = makeDb();
    const p = plan([src("r", null, 1)]);
    await insertCloneFollow(db, p.notes[0], { cloneRootId: p.rootNewId, regenerated: false });
    const r = db.raw.prepare(`SELECT base_tags, base_frontmatter FROM clone_follow`).get();
    expect(r.base_tags).toBeNull();
    expect(r.base_frontmatter).toBeNull();
  });

  it("has both indexes, and running the migrations twice is harmless", () => {
    const db = makeDb();
    runFollowMigrations(db.raw);
    const idx = db.raw
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='clone_follow' AND name LIKE 'idx_%' ORDER BY name`)
      .all()
      .map((r: any) => r.name);
    expect(idx).toEqual([
      "idx_clone_follow_clone_root_id",
      "idx_clone_follow_share_root_id",
      "idx_clone_follow_source_note_id",
    ]);
  });

  it("stores the share root and starts every row as following with no check yet", async () => {
    const db = makeDb();
    const p = plan([src("r", null, 3), src("a", "r", 5)]);
    for (const note of p.notes) {
      await insertCloneFollow(db, note, { cloneRootId: p.rootNewId, regenerated: false, shareRootId: "share-9" });
    }
    const rows = db.raw.prepare(`SELECT * FROM clone_follow`).all() as any[];
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.share_root_id).toBe("share-9");
      expect(r.state).toBe("following");
      expect(r.seen_parent_id).toBeNull();
      expect(r.last_checked_at).toBeNull();
      expect(r.last_applied_at).toBeNull();
    }
  });

  it("upgrades a table made by T2.1 (old shape) without losing its rows", () => {
    const raw = new DatabaseSync!(":memory:");
    raw.exec(`CREATE TABLE clone_follow (
      note_id TEXT PRIMARY KEY, clone_root_id TEXT NOT NULL, source_note_id TEXT NOT NULL,
      source_owner_id TEXT NOT NULL, base_copy_revision INTEGER NOT NULL, base_title TEXT NOT NULL,
      base_content TEXT NOT NULL, base_tags TEXT, base_frontmatter TEXT, created_at INTEGER NOT NULL)`);
    raw.exec(`INSERT INTO clone_follow VALUES ('n1','n1','s1','o1',4,'T','{}',NULL,NULL,1)`);
    runFollowMigrations(raw);
    const r = raw.prepare(`SELECT note_id, share_root_id, state FROM clone_follow`).get();
    expect(r).toEqual({ note_id: "n1", share_root_id: null, state: "following" });
  });
});
