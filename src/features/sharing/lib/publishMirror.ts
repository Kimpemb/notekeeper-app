// src/features/sharing/lib/publishMirror.ts
//
// M4.2b-2: the local side of publishing. Reads and writes the three mirror tables
// (publish_shares, publish_links, publish_block_map) that schema.ts created. No network.
//
// What the mirror is for:
//   - the note map and block map the next publish reuses (so republish updates the same copies)
//   - knowing which notes are copies, so the app can hide them (decision 174, built in M4.5)
//
// Writes are idempotent upserts and deletes in a safe order, with no BEGIN/COMMIT: the SQL
// plugin pools connections, so a transaction spread over several awaited calls is not reliable.
// If a write is interrupted, running the same publish again repairs the mirror.

import { getDb } from "@/features/notes/db/client";
import { getSetting, setSetting } from "@/features/notes/db/queries";
import type { PublishPlanResult } from "@/features/sharing/lib/publishPlan";

export const PUBLISHED_CONTAINER_KEY = "published_container_id";

/** The two calls this file needs, so a test can pass a fake. */
export interface MirrorDb {
  select<T>(sql: string, params?: unknown[]): Promise<T>;
  execute(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface PublishState {
  /** The "Published" container's note id, or null when it does not exist (or is in the trash). */
  containerId: string | null;
  /** Source note id -> copy note id, across all of this vault's shares. */
  links: Map<string, string>;
  /** Source note id -> root copy id of the linked share it belongs to. */
  linkRoots: Map<string, string>;
  /** Source block id -> copy block id, across all of this vault's shares. */
  blocks: Map<string, string>;
}

const CHUNK = 100;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** "($1,$2,$3),($4,$5,$6)" for `rows` rows of `cols` columns. */
export function valuesPlaceholders(rows: number, cols: number): string {
  const parts: string[] = [];
  let n = 1;
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < cols; c++) cells.push(`$${n++}`);
    parts.push(`(${cells.join(",")})`);
  }
  return parts.join(",");
}

/**
 * Finds the "Published" container: the stored id when that note exists and is not trashed,
 * else the parent of any share's root copy (self-healing on a device that never stored it),
 * else null.
 */
export async function findContainerId(db: MirrorDb, stored: string | null): Promise<string | null> {
  const alive = async (id: string): Promise<boolean> => {
    const rows = await db.select<{ id: string }[]>(
      `SELECT id FROM notes WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    return rows.length > 0;
  };
  if (stored !== null && (await alive(stored))) return stored;

  const rows = await db.select<{ parent_id: string | null }[]>(
    `SELECT n.parent_id AS parent_id
       FROM publish_shares s JOIN notes n ON n.id = s.root_copy_id
      WHERE n.parent_id IS NOT NULL LIMIT 1`
  );
  const found = rows[0]?.parent_id ?? null;
  if (found !== null && (await alive(found))) return found;
  return null;
}

export async function loadPublishState(db?: MirrorDb): Promise<PublishState> {
  const d: MirrorDb = db ?? (await getDb());
  const containerId = await findContainerId(d, await getSetting(PUBLISHED_CONTAINER_KEY));

  // A trashed copy is not reused: if its source comes back, the next publish makes a fresh copy
  // (otherwise the source would stay stuck on the trashed one). Its link row stays (Q24).
  const links = new Map<string, string>();
  const linkRoots = new Map<string, string>();
  for (const r of await d.select<{ source_note_id: string; copy_note_id: string; root_copy_id: string }[]>(
    `SELECT source_note_id, copy_note_id, root_copy_id FROM publish_links
     WHERE root_copy_id IN (SELECT root_copy_id FROM publish_shares WHERE state = 'linked')
       AND NOT EXISTS (SELECT 1 FROM notes tn WHERE tn.id = publish_links.copy_note_id AND tn.deleted_at IS NOT NULL)`
  )) {
    links.set(r.source_note_id, r.copy_note_id);
    linkRoots.set(r.source_note_id, r.root_copy_id);
  }

  const blocks = new Map<string, string>();
  for (const r of await d.select<{ source_block_id: string; copy_block_id: string }[]>(
    `SELECT source_block_id, copy_block_id FROM publish_block_map
     WHERE copy_note_id IN (
       SELECT copy_note_id FROM publish_links
       WHERE root_copy_id IN (SELECT root_copy_id FROM publish_shares WHERE state = 'linked')
         AND NOT EXISTS (SELECT 1 FROM notes tn WHERE tn.id = publish_links.copy_note_id AND tn.deleted_at IS NOT NULL))`
  )) {
    blocks.set(r.source_block_id, r.copy_block_id);
  }

  return { containerId, links, linkRoots, blocks };
}

/**
 * M8.1: SQL that pins a copy note's current revision as its published base, but only when the
 * copy's content is exactly what the plan wrote. A copy that was skipped (open, locked, in the
 * trash) or edited since keeps its old pin. $1 = copy note id, $2 = the planned content.
 */
export const PIN_COPY_REVISION_SQL = `UPDATE publish_links
   SET last_published_copy_revision = (
     SELECT n.revision FROM notes n WHERE n.id = publish_links.copy_note_id AND n.content = $2
   )
 WHERE copy_note_id = $1
   AND EXISTS (SELECT 1 FROM notes n WHERE n.id = $1 AND n.content = $2 AND n.deleted_at IS NULL)`;

/**
 * M8.1: the New-device download writes hosted link rows into the local mirror. An upsert, not
 * INSERT OR REPLACE: a replace would delete the row and lose the local-only
 * last_published_copy_revision. Five values per row: copy_note_id, root_copy_id, owner_id,
 * source_note_id, last_published_source_revision.
 */
export function pullLinksUpsertSql(rows: number): string {
  return `INSERT INTO publish_links
         (copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision)
       VALUES ${valuesPlaceholders(rows, 5)}
       ON CONFLICT(copy_note_id) DO UPDATE SET
         root_copy_id = excluded.root_copy_id,
         owner_id = excluded.owner_id,
         source_note_id = excluded.source_note_id,
         last_published_source_revision = excluded.last_published_source_revision`;
}

export async function rememberContainer(id: string): Promise<void> {
  await setSetting(PUBLISHED_CONTAINER_KEY, id);
}

export interface RecordPublishInput {
  plan: Extract<PublishPlanResult, { ok: true }>;
  ownerId: string;
  sourceRootId: string;
  /** Source note id -> revision at publish time. Missing ids are stored as 0. */
  sourceRevisions?: ReadonlyMap<string, number>;
  /** Unix ms; a parameter so tests are deterministic. */
  now: number;
  /** Copy ids to keep even though the plan lacks them (orphans that could not be trashed yet). */
  keepLinks?: ReadonlySet<string>;
}

/**
 * Records a plan that has been written to the notes table: the share row (created once, its
 * state is never reset), one link per copy note, the block rows, and removal of links and block
 * rows that the plan no longer has. Safe to run twice.
 */
export async function recordPublish(input: RecordPublishInput, db?: MirrorDb): Promise<void> {
  const d: MirrorDb = db ?? (await getDb());
  const { plan, ownerId, sourceRootId, sourceRevisions, now, keepLinks } = input;
  const rootCopyId = plan.rootCopyId;

  await d.execute(
    `INSERT INTO publish_shares (root_copy_id, owner_id, source_root_id, state, created_at)
     VALUES ($1, $2, $3, 'linked', $4)
     ON CONFLICT(root_copy_id) DO UPDATE SET owner_id = excluded.owner_id,
                                             source_root_id = excluded.source_root_id`,
    [rootCopyId, ownerId, sourceRootId, now]
  );

  for (const part of chunks(plan.notes, CHUNK)) {
    const params: unknown[] = [];
    for (const n of part) {
      params.push(n.copyId, rootCopyId, ownerId, n.sourceId, sourceRevisions?.get(n.sourceId) ?? 0);
    }
    await d.execute(
      `INSERT INTO publish_links
         (copy_note_id, root_copy_id, owner_id, source_note_id, last_published_source_revision)
       VALUES ${valuesPlaceholders(part.length, 5)}
       ON CONFLICT(copy_note_id) DO UPDATE SET
         root_copy_id = excluded.root_copy_id,
         source_note_id = excluded.source_note_id,
         last_published_source_revision = excluded.last_published_source_revision`,
      params
    );
  }

  // M8.1: remember which copy revision this publish produced (only where the copy now holds
  // exactly the planned content).
  for (const n of plan.notes) {
    await d.execute(PIN_COPY_REVISION_SQL, [n.copyId, n.content]);
  }

  for (const part of chunks(plan.blockRows, CHUNK)) {
    const params: unknown[] = [];
    for (const r of part) params.push(r.copyNoteId, r.sourceBlockId, r.copyBlockId);
    await d.execute(
      `INSERT INTO publish_block_map (copy_note_id, source_block_id, copy_block_id)
       VALUES ${valuesPlaceholders(part.length, 3)}
       ON CONFLICT(copy_note_id, source_block_id) DO UPDATE SET copy_block_id = excluded.copy_block_id`,
      params
    );
  }

  // Remove what this share no longer has. Done after the inserts so an interrupted run never
  // leaves the mirror with fewer rows than before.
  const keptCopyIds = new Set(plan.notes.map((n) => n.copyId));
  const staleCandidates = (
    await d.select<{ copy_note_id: string }[]>(
      `SELECT copy_note_id FROM publish_links WHERE root_copy_id = $1`,
      [rootCopyId]
    )
  )
    .map((r) => r.copy_note_id)
    .filter((id) => !keptCopyIds.has(id) && !keepLinks?.has(id));
  // Q24: a copy that is in the trash keeps its link row, so restoring it from the trash does not
  // unhide it. Only links of copies that are gone (purged) or never existed here are removed.
  const trashed = new Set<string>();
  for (const part of chunks(staleCandidates, CHUNK)) {
    const marks = valuesPlaceholders(part.length, 1).replace(/[()]/g, "");
    for (const r of await d.select<{ id: string }[]>(
      `SELECT id FROM notes WHERE deleted_at IS NOT NULL AND id IN (${marks})`,
      part
    )) {
      trashed.add(r.id);
    }
  }
  const staleLinks = staleCandidates.filter((id) => !trashed.has(id));
  for (const part of chunks(staleLinks, CHUNK)) {
    const marks = valuesPlaceholders(part.length, 1).replace(/[()]/g, "");
    await d.execute(`DELETE FROM publish_links WHERE copy_note_id IN (${marks})`, part);
    await d.execute(`DELETE FROM publish_block_map WHERE copy_note_id IN (${marks})`, part);
  }

  const keptBlocks = new Set(plan.blockRows.map((r) => `${r.copyNoteId}\u0000${r.sourceBlockId}`));
  const staleBlocks: { copy_note_id: string; source_block_id: string }[] = [];
  for (const part of chunks([...keptCopyIds], CHUNK)) {
    const marks = valuesPlaceholders(part.length, 1).replace(/[()]/g, "");
    const rows = await d.select<{ copy_note_id: string; source_block_id: string }[]>(
      `SELECT copy_note_id, source_block_id FROM publish_block_map WHERE copy_note_id IN (${marks})`,
      part
    );
    for (const r of rows) {
      if (!keptBlocks.has(`${r.copy_note_id}\u0000${r.source_block_id}`)) staleBlocks.push(r);
    }
  }
  for (const r of staleBlocks) {
    await d.execute(`DELETE FROM publish_block_map WHERE copy_note_id = $1 AND source_block_id = $2`, [
      r.copy_note_id,
      r.source_block_id,
    ]);
  }
}

/**
 * Ids of every note hidden from the author's own lists (M4.5): every published copy, plus the
 * "Published" container itself (4.5e). The name is kept; the container is the one non-copy.
 */
export async function listCopyNoteIds(db?: MirrorDb): Promise<Set<string>> {
  const d: MirrorDb = db ?? (await getDb());
  const rows = await d.select<{ copy_note_id: string }[]>(`SELECT copy_note_id FROM publish_links`);
  const ids = new Set(rows.map((r) => r.copy_note_id));
  const container = await d.select<{ value: string }[]>(
    `SELECT value FROM app_settings WHERE key = '${PUBLISHED_CONTAINER_KEY}'`
  );
  if (container[0]?.value) ids.add(container[0].value);
  return ids;
}
