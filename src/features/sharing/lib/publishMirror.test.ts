// src/features/sharing/lib/publishMirror.test.ts
//
// Runs the real SQL of publishMirror.ts against an in-memory SQLite (node:sqlite, Node 22.5+),
// using the real CREATE TABLE statements from schema.ts. Skipped on a Node without node:sqlite.

import { createRequire } from "node:module";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/features/notes/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/features/notes/db/queries", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

import { ALL_MIGRATIONS } from "@/features/notes/db/schema";
import {
  findContainerId,
  loadPublishState,
  recordPublish,
  listCopyNoteIds,
  valuesPlaceholders,
  PUBLISHED_CONTAINER_KEY,
  type MirrorDb,
} from "@/features/sharing/lib/publishMirror";
import { getSetting } from "@/features/notes/db/queries";
import { planPublish, type SourceNote } from "@/features/sharing/lib/publishPlan";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  // createRequire: vite strips the "node:" prefix from a plain import of node:sqlite and fails.
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

function makeDb(): MirrorDb & { raw: any } {
  const raw = new DatabaseSync!(":memory:");
  raw.exec(`CREATE TABLE notes (id TEXT PRIMARY KEY, parent_id TEXT, deleted_at INTEGER)`);
  raw.exec(`CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT)`);
  for (const sql of ALL_MIGRATIONS) {
    if (/publish_(shares|links|block_map)/.test(sql)) raw.exec(sql);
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

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};
const para = (blockId: string) => ({ type: "paragraph", attrs: { blockId }, content: [{ type: "text", text: "x" }] });
const doc = (...c: unknown[]) => JSON.stringify({ type: "doc", content: c });
let ord = 0;
const note = (id: string, parent: string | null, content = doc(para(`b-${id}`))): SourceNote => ({
  id,
  title: id,
  content,
  parent_id: parent,
  sort_order: ord++,
  tags: null,
  frontmatter: null,
  source_type: "note",
  rag_excluded: 0,
  deleted_at: null,
});

function plan(vault: SourceNote[], links = new Map<string, string>(), blocks = new Map<string, string>()) {
  const p = planPublish({
    rootId: "r",
    vault,
    containerId: "box",
    existingLinks: links,
    knownBlocks: blocks,
    newId: counter(),
  });
  if (!p.ok) throw new Error(p.reason);
  return p;
}

describe("valuesPlaceholders", () => {
  it("numbers parameters across rows", () => {
    expect(valuesPlaceholders(2, 3)).toBe("($1,$2,$3),($4,$5,$6)");
    expect(valuesPlaceholders(3, 1)).toBe("($1),($2),($3)");
  });
});

describe.skipIf(DatabaseSync === null)("publishMirror (real SQL)", () => {
  beforeEach(() => {
    ord = 0;
    vi.mocked(getSetting).mockReset();
  });

  it("records a first publish and loads it back as maps", async () => {
    const db = makeDb();
    const p = plan([note("r", null), note("c", "r")]);
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 1000 }, db);

    expect(db.raw.prepare("SELECT * FROM publish_shares").all()).toEqual([
      { root_copy_id: p.rootCopyId, owner_id: "u1", source_root_id: "r", state: "linked", created_at: 1000 },
    ]);
    vi.mocked(getSetting).mockResolvedValue(null);
    const s = await loadPublishState(db);
    expect([...s.links.keys()].sort()).toEqual(["c", "r"]);
    expect(s.blocks.get("b-r")).toBe(p.blockMap.get("b-r"));
    expect(await listCopyNoteIds(db)).toEqual(new Set(p.notes.map((n) => n.copyId)));
  });

  it("loadPublishState tells which share each linked note belongs to", async () => {
    const db = makeDb();
    const p = plan([note("r", null), note("c", "r")]);
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 1 }, db);
    vi.mocked(getSetting).mockResolvedValue(null);
    const s = await loadPublishState(db);
    expect(s.linkRoots.get("r")).toBe(p.rootCopyId);
    expect(s.linkRoots.get("c")).toBe(p.rootCopyId);
  });

  it("listCopyNoteIds also returns the stored Published container id", async () => {
    const db = makeDb();
    const p = plan([note("r", null)]);
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 1 }, db);
    db.raw.exec(`INSERT INTO app_settings VALUES ('published_container_id', 'cont')`);
    expect(await listCopyNoteIds(db)).toEqual(new Set([...p.notes.map((n) => n.copyId), "cont"]));
  });

  it("stores source revisions when given and 0 otherwise", async () => {
    const db = makeDb();
    const p = plan([note("r", null), note("c", "r")]);
    await recordPublish(
      { plan: p, ownerId: "u1", sourceRootId: "r", sourceRevisions: new Map([["r", 7]]), now: 1 },
      db
    );
    const rows = db.raw.prepare("SELECT source_note_id AS s, last_published_source_revision AS v FROM publish_links ORDER BY s").all();
    expect(rows).toEqual([{ s: "c", v: 0 }, { s: "r", v: 7 }]);
  });

  it("is idempotent: recording the same plan twice changes nothing", async () => {
    const db = makeDb();
    const p = plan([note("r", null), note("c", "r")]);
    const input = { plan: p, ownerId: "u1", sourceRootId: "r", now: 5 };
    await recordPublish(input, db);
    const before = JSON.stringify([
      db.raw.prepare("SELECT * FROM publish_links ORDER BY copy_note_id").all(),
      db.raw.prepare("SELECT * FROM publish_block_map ORDER BY copy_note_id, source_block_id").all(),
    ]);
    await recordPublish({ ...input, now: 99 }, db);
    const after = JSON.stringify([
      db.raw.prepare("SELECT * FROM publish_links ORDER BY copy_note_id").all(),
      db.raw.prepare("SELECT * FROM publish_block_map ORDER BY copy_note_id, source_block_id").all(),
    ]);
    expect(after).toBe(before);
    expect(db.raw.prepare("SELECT created_at FROM publish_shares").get()).toEqual({ created_at: 5 });
  });

  it("never resets an unlinked share back to linked", async () => {
    const db = makeDb();
    const p = plan([note("r", null)]);
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 1 }, db);
    db.raw.prepare("UPDATE publish_shares SET state = 'unlinked'").run();
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 2 }, db);
    expect(db.raw.prepare("SELECT state FROM publish_shares").get()).toEqual({ state: "unlinked" });
  });

  it("a republish reuses ids and removes links and block rows the plan no longer has", async () => {
    const db = makeDb();
    const first = plan([note("r", null), note("c", "r"), note("d", "r")]);
    await recordPublish({ plan: first, ownerId: "u1", sourceRootId: "r", now: 1 }, db);

    vi.mocked(getSetting).mockResolvedValue(null);
    const state = await loadPublishState(db);
    ord = 0;
    // d is gone, c lost its paragraph and gained another one
    const second = plan(
      [note("r", null), note("c", "r", doc(para("b-new")))],
      state.links,
      state.blocks
    );
    await recordPublish({ plan: second, ownerId: "u1", sourceRootId: "r", now: 2 }, db);

    const links = db.raw.prepare("SELECT source_note_id AS s FROM publish_links ORDER BY s").all();
    expect(links).toEqual([{ s: "c" }, { s: "r" }]);
    expect(second.notes.find((n) => n.sourceId === "c")!.copyId).toBe(first.notes.find((n) => n.sourceId === "c")!.copyId);

    const blocks = db.raw.prepare("SELECT source_block_id AS b FROM publish_block_map ORDER BY b").all();
    expect(blocks).toEqual([{ b: "b-new" }, { b: "b-r" }]);
  });

  it("handles more rows than one chunk", async () => {
    const db = makeDb();
    const vault = [note("r", null)];
    for (let i = 0; i < 250; i++) vault.push(note(`k${i}`, "r"));
    const p = plan(vault);
    await recordPublish({ plan: p, ownerId: "u1", sourceRootId: "r", now: 1 }, db);
    expect(db.raw.prepare("SELECT count(*) AS n FROM publish_links").get()).toEqual({ n: 251 });
    expect(db.raw.prepare("SELECT count(*) AS n FROM publish_block_map").get()).toEqual({ n: 251 });
  });
});

describe.skipIf(DatabaseSync === null)("findContainerId", () => {
  it("uses the stored id when that note is alive", async () => {
    const db = makeDb();
    db.raw.prepare("INSERT INTO notes (id, parent_id, deleted_at) VALUES ('box', NULL, NULL)").run();
    expect(await findContainerId(db, "box")).toBe("box");
  });

  it("ignores a stored id that is trashed or missing", async () => {
    const db = makeDb();
    db.raw.prepare("INSERT INTO notes (id, parent_id, deleted_at) VALUES ('box', NULL, 5)").run();
    expect(await findContainerId(db, "box")).toBeNull();
    expect(await findContainerId(db, "nope")).toBeNull();
  });

  it("finds the container through a share's root copy when nothing is stored", async () => {
    const db = makeDb();
    db.raw.prepare("INSERT INTO notes (id, parent_id, deleted_at) VALUES ('box', NULL, NULL), ('rc', 'box', NULL)").run();
    db.raw.prepare("INSERT INTO publish_shares (root_copy_id, owner_id, source_root_id, state, created_at) VALUES ('rc','u','r','linked',1)").run();
    expect(await findContainerId(db, null)).toBe("box");
  });

  it("returns null when there is nothing", async () => {
    expect(await findContainerId(makeDb(), null)).toBeNull();
  });

  it("uses the documented settings key", () => {
    expect(PUBLISHED_CONTAINER_KEY).toBe("published_container_id");
  });
});
