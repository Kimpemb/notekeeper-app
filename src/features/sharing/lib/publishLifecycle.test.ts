// src/features/sharing/lib/publishLifecycle.test.ts
//
// Real-SQL tests (node:sqlite, Node 22.5+) for the two mirror changes of M4.4c:
//   - loadPublishState ignores shares that have been unlinked
//   - recordPublish keeps links it is told to protect (orphan copies that could not be trashed)

import { createRequire } from "node:module";
import { describe, it, expect, vi } from "vitest";

vi.mock("@/features/notes/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/features/notes/db/queries", () => ({ getSetting: vi.fn(async () => null), setSetting: vi.fn() }));

import { ALL_MIGRATIONS } from "@/features/notes/db/schema";
import { loadPublishState, recordPublish, type MirrorDb } from "@/features/sharing/lib/publishMirror";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

function makeDb(): MirrorDb & { raw: any } {
  const raw = new DatabaseSync!(":memory:");
  raw.exec(
    `CREATE TABLE notes (id TEXT PRIMARY KEY, parent_id TEXT, deleted_at INTEGER, content TEXT, revision INTEGER NOT NULL DEFAULT 0)`
  );
  raw.exec(`CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT)`);
  for (const sql of ALL_MIGRATIONS) {
    if (/publish_(shares|links|block_map)/.test(sql) && !/TRIGGER/.test(sql)) raw.exec(sql);
  }
  const toQ = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
  return {
    raw,
    async select<T>(sql: string, params: unknown[] = []) {
      return raw.prepare(toQ(sql)).all(...params) as T;
    },
    async execute(sql: string, params: unknown[] = []) {
      return raw.prepare(toQ(sql)).run(...params);
    },
  };
}

function seedShare(db: ReturnType<typeof makeDb>, root: string, state: string, links: [string, string][]) {
  db.raw
    .prepare(`INSERT INTO publish_shares (root_copy_id, owner_id, source_root_id, state, created_at) VALUES (?, 'u', 's', ?, 1)`)
    .run(root, state);
  for (const [copy, source] of links) {
    db.raw
      .prepare(`INSERT INTO publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) VALUES (?, ?, 'u', ?)`)
      .run(copy, root, source);
    db.raw
      .prepare(`INSERT INTO publish_block_map (copy_note_id, source_block_id, copy_block_id) VALUES (?, ?, ?)`)
      .run(copy, "sb-" + source, "cb-" + copy);
  }
}

describe.skipIf(DatabaseSync === null)("publish lifecycle (real SQL)", () => {
  it("loadPublishState reuses links and blocks of linked shares only", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"]]);
    seedShare(db, "rc2", "unlinked", [["c2", "s2"]]);
    const s = await loadPublishState(db);
    expect([...s.links.keys()]).toEqual(["s1"]);
    expect([...s.blocks.keys()]).toEqual(["sb-s1"]);
  });

  it("an unlinked share's copies are still listed as copies (they stay hidden)", async () => {
    const db = makeDb();
    seedShare(db, "rc2", "unlinked", [["c2", "s2"]]);
    const rows = db.raw.prepare("SELECT copy_note_id FROM publish_links").all();
    expect(rows).toEqual([{ copy_note_id: "c2" }]);
  });

  const fakePlan = {
    ok: true,
    rootCopyId: "rc1",
    notes: [{ copyId: "c1", sourceId: "s1", content: "{}" }],
    blockRows: [{ copyNoteId: "c1", sourceBlockId: "sb-s1", copyBlockId: "cb-c1" }],
  } as never;

  it("recordPublish removes links the plan dropped", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    await recordPublish({ plan: fakePlan, ownerId: "u", sourceRootId: "s", now: 2 }, db);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_links ORDER BY 1").all()).toEqual([{ copy_note_id: "c1" }]);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_block_map WHERE copy_note_id = 'c2'").all()).toEqual([]);
  });

  it("recordPublish keeps a protected link and its block rows", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    await recordPublish(
      { plan: fakePlan, ownerId: "u", sourceRootId: "s", now: 2, keepLinks: new Set(["c2"]) },
      db
    );
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_links ORDER BY 1").all()).toEqual([
      { copy_note_id: "c1" },
      { copy_note_id: "c2" },
    ]);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_block_map WHERE copy_note_id = 'c2'").all()).toHaveLength(1);
  });

  it("Q24: recordPublish keeps the link and block rows of a trashed copy", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    db.raw.exec(`INSERT INTO notes (id, parent_id, deleted_at) VALUES ('c2', NULL, 5)`);
    await recordPublish({ plan: fakePlan, ownerId: "u", sourceRootId: "s", now: 2 }, db);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_links ORDER BY 1").all()).toEqual([
      { copy_note_id: "c1" },
      { copy_note_id: "c2" },
    ]);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_block_map WHERE copy_note_id = 'c2'").all()).toHaveLength(1);
  });

  it("Q24: a link of a copy that is no longer in the notes table (purged) is removed", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    await recordPublish({ plan: fakePlan, ownerId: "u", sourceRootId: "s", now: 2 }, db);
    expect(db.raw.prepare("SELECT copy_note_id FROM publish_links").all()).toEqual([{ copy_note_id: "c1" }]);
  });

  it("Q24: a restored copy (deleted_at cleared) keeps its link, so it stays a copy", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    db.raw.exec(`INSERT INTO notes (id, parent_id, deleted_at) VALUES ('c2', NULL, 5)`);
    await recordPublish({ plan: fakePlan, ownerId: "u", sourceRootId: "s", now: 2 }, db);
    db.raw.exec(`UPDATE notes SET deleted_at = NULL WHERE id = 'c2'`);
    const ids = db.raw.prepare("SELECT copy_note_id FROM publish_links").all().map((r: any) => r.copy_note_id);
    expect(ids).toContain("c2");
  });

  it("loadPublishState does not reuse a trashed copy for its source", async () => {
    const db = makeDb();
    seedShare(db, "rc1", "linked", [["c1", "s1"], ["c2", "s2"]]);
    db.raw.exec(`INSERT INTO notes (id, parent_id, deleted_at) VALUES ('c2', NULL, 5), ('c1', NULL, NULL)`);
    const s = await loadPublishState(db);
    expect([...s.links.keys()]).toEqual(["s1"]);
    expect([...s.blocks.keys()]).toEqual(["sb-s1"]);
  });
});
