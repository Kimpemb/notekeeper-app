// src/features/sharing/lib/publishedGuard.ts
//
// A note must not be moved into the "Published" area (the Published container, a published copy,
// or anything below one). That area is rebuilt from the author's real notes by Publish all, and
// a note placed there is not a copy, so a later publish can trash it together with the copy above
// it. Copies are recognised by publish_links (not by tree position), so this rule looks at the
// target and its ancestors. Moving a note OUT of the Published area stays allowed: only the
// target is checked.

export const NOT_INTO_PUBLISHED_MESSAGE =
  "Published copies cannot hold other notes. Move it into one of your own notes instead.";

/** $1 = the target (new parent) id. Returns a row when the target or any ancestor is a copy or the container. */
export const INSIDE_PUBLISHED_SQL =
  `WITH RECURSIVE chain(id, parent_id, depth) AS (
     SELECT id, parent_id, 0 FROM notes WHERE id = $1
     UNION ALL
     SELECT n.id, n.parent_id, chain.depth + 1 FROM notes n JOIN chain ON n.id = chain.parent_id
     WHERE chain.depth < 200
   )
   SELECT 1 AS hit FROM chain
   WHERE id IN (SELECT copy_note_id FROM publish_links)
      OR id = COALESCE((SELECT value FROM app_settings WHERE key = 'published_container_id'), '')
   LIMIT 1`;

export interface PublishedGuardDb {
  select<T>(sql: string, params?: unknown[]): Promise<T>;
}

/** Throws NOT_INTO_PUBLISHED_MESSAGE when the target is inside the Published area. */
export async function assertNotInsidePublished(db: PublishedGuardDb, targetId: string): Promise<void> {
  const rows = await db.select<{ hit: number }[]>(INSIDE_PUBLISHED_SQL, [targetId]);
  if (rows.length > 0) throw new Error(NOT_INTO_PUBLISHED_MESSAGE);
}

/**
 * Pure twin of the SQL for the Move dialog, which already holds all notes in memory.
 * copyIds is the set from useCopyIdStore (copies plus the container).
 */
export function isInsidePublished(
  id: string,
  parentOf: (id: string) => string | null | undefined,
  copyIds: ReadonlySet<string>,
): boolean {
  const seen = new Set<string>();
  let cur: string | null | undefined = id;
  while (cur && !seen.has(cur)) {
    if (copyIds.has(cur)) return true;
    seen.add(cur);
    cur = parentOf(cur);
  }
  return false;
}
