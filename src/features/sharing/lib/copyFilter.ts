// src/features/sharing/lib/copyFilter.ts
//
// M4.5c: PURE filter for in-memory note lists. Published copies are hidden from the author's
// own suggestion lists (quick switcher, link pickers, similar notes, tags, recents), decision
// 174. The sidebar tree keeps showing them under "Published".

/** The notes that are not published copies. Returns the same array when there are no copies. */
export function withoutCopies<T extends { id: string }>(notes: T[], copyIds: ReadonlySet<string>): T[] {
  if (copyIds.size === 0) return notes;
  return notes.filter((n) => !copyIds.has(n.id));
}
