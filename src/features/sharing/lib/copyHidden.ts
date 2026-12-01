// src/features/sharing/lib/copyHidden.ts
//
// M4.5: published copies are hidden from the author's own search, AI retrieval and indexing
// (decision 174). They are found through the local mirror table publish_links, at QUERY time.
// Not rag_excluded and not a source_type value, and not in the notes_fts triggers: the copies
// keep their note_blocks and index rows so they stay ordinary notes for everything else.
//
// Usage: put the result in a WHERE clause, passing the column that holds the note id:
//   WHERE ... AND ${notCopySql("n.id")}
//   WHERE ... AND ${notCopySql("bf.note_id")}
// A plain string with no parameters, so it can be dropped into any query.

export function notCopySql(noteIdColumn: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(noteIdColumn)) {
    throw new Error(`notCopySql: not a plain column reference: ${noteIdColumn}`);
  }
  // Two things are hidden: a published copy (it has a link row, which stays even when the copy
  // is trashed, Q24) and the "Published" container itself (its id is in app_settings).
  // Wrapped in parentheses so a caller that places it after OR cannot change its meaning.
  return (
    `(NOT EXISTS (SELECT 1 FROM publish_links pl_hide WHERE pl_hide.copy_note_id = ${noteIdColumn})` +
    ` AND ${noteIdColumn} <> COALESCE((SELECT value FROM app_settings WHERE key = 'published_container_id'), ''))`
  );
}
