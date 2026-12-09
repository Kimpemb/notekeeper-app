// src/features/sharing/lib/publishedGuard.test.ts
//
// Runs the real guard SQL against an in-memory SQLite (node:sqlite, Node 22.5+) with the real
// publish_links and app_settings statements from schema.ts and a minimal notes table.
// Skipped on a Node without node:sqlite.

import { createRequire } from "node:module";
import { describe, it, expect } from "vitest";

import { ALL_MIGRATIONS } from "@/features/notes/db/schema";
import {
  assertNotInsidePublished,
  isInsidePublished,
  NOT_INTO_PUBLISHED_MESSAGE,
  type PublishedGuardDb,
} from "@/features/sharing/lib/publishedGuard";

let DatabaseSync: (new (path: string) => any) | null = null;
try {
  DatabaseSync = createRequire(import.meta.url)("node:sqlite").DatabaseSync;
} catch {
  DatabaseSync = null;
}

function makeDb(): PublishedGuardDb & { raw: any } {
  const raw = new DatabaseSync!(":memory:");
  raw.exec(`CREATE TABLE notes (id TEXT PRIMARY KEY, parent_id TEXT)`);
  for (const sql of ALL_MIGRATIONS) {
    if (/CREATE TABLE IF NOT EXISTS (publish_links|app_settings)\b/.test(sql)) raw.exec(sql);
  }
  const toQ = (sql: string) => sql.replace(/\$(\d+)/g, "?$1");
  return {
    raw,
    select: async <T,>(sql: string, params: unknown[] = []) => raw.prepare(toQ(sql)).all(...params) as T,
  };
}

function seed(raw: any) {
  // container C > copy X > copy Y ; own notes: A (top), B under A, M (a note someone put under X)
  for (const [id, parent] of [["C", null], ["X", "C"], ["Y", "X"], ["A", null], ["B", "A"], ["M", "X"]] as const) {
    raw.prepare(`INSERT INTO notes (id, parent_id) VALUES (?1, ?2)`).run(id, parent);
  }
  raw.prepare(`INSERT INTO app_settings (key, value) VALUES ('published_container_id', 'C')`).run();
  for (const id of ["X", "Y"]) {
    raw
      .prepare(`INSERT INTO publish_links (copy_note_id, root_copy_id, owner_id, source_note_id) VALUES (?1, 'X', 'u', ?2)`)
      .run(id, "src-" + id);
  }
}

describe.skipIf(!DatabaseSync)("assertNotInsidePublished (SQL)", () => {
  it("refuses the container, a copy, a copy deeper in the tree, and a plain note below a copy", async () => {
    const db = makeDb();
    seed(db.raw);
    for (const target of ["C", "X", "Y", "M"]) {
      await expect(assertNotInsidePublished(db, target)).rejects.toThrow(NOT_INTO_PUBLISHED_MESSAGE);
    }
  });

  it("allows your own notes, at any depth", async () => {
    const db = makeDb();
    seed(db.raw);
    await expect(assertNotInsidePublished(db, "A")).resolves.toBeUndefined();
    await expect(assertNotInsidePublished(db, "B")).resolves.toBeUndefined();
  });

  it("allows everything when nothing is published yet", async () => {
    const db = makeDb();
    db.raw.prepare(`INSERT INTO notes (id, parent_id) VALUES ('A', NULL)`).run();
    await expect(assertNotInsidePublished(db, "A")).resolves.toBeUndefined();
  });

  it("does not loop on a parent cycle", async () => {
    const db = makeDb();
    db.raw.prepare(`INSERT INTO notes (id, parent_id) VALUES ('P', 'Q'), ('Q', 'P')`).run();
    await expect(assertNotInsidePublished(db, "P")).resolves.toBeUndefined();
  });
});

describe("isInsidePublished (pure)", () => {
  const parents: Record<string, string | null> = { C: null, X: "C", Y: "X", M: "X", A: null, B: "A" };
  const parentOf = (id: string) => parents[id] ?? null;
  const copyIds = new Set(["C", "X", "Y"]);

  it("is true for copies, the container and anything below them", () => {
    for (const id of ["C", "X", "Y", "M"]) expect(isInsidePublished(id, parentOf, copyIds)).toBe(true);
  });
  it("is false for own notes", () => {
    for (const id of ["A", "B"]) expect(isInsidePublished(id, parentOf, copyIds)).toBe(false);
  });
  it("stops on a cycle", () => {
    const cyc = (id: string) => (id === "P" ? "Q" : "P");
    expect(isInsidePublished("P", cyc, new Set())).toBe(false);
  });
});
