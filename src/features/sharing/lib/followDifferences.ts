// src/features/sharing/lib/followDifferences.ts
//
// Tier 2 (T2.6b): PURE "how does my note differ from the source as I last saw it". The stored base
// (clone_follow.base_*) is the source as last seen and it moves up after every update or decision,
// so a difference between a clone note and its base is exactly what the person wrote, renamed or
// kept. No network and no stored flag: it is always true and survives the base moving up.
// No DB, no network, no store (node-testable).

import { blockMapFromContent } from "@/features/sharing/lib/blockMaps";
import { diffFollow, type NoteDetails } from "@/features/sharing/lib/followDiff";
import { noun } from "@/features/sharing/lib/followText";

export interface NoteDifference {
  noteId: string;
  title: string;
  /** One quiet line per difference. */
  lines: string[];
  /** True when a title, tags or properties differ (listed before block-only differences). */
  hasDetails: boolean;
}

const q = (s: string): string => `\u201c${s}\u201d`;
const norm = (v: string | null | undefined): string => v ?? "";
const shown = (v: string | null | undefined): string => (norm(v) === "" ? "(none)" : q(norm(v)));

/**
 * The differences between a clone note (mine) and the source as last seen (base). Null when there
 * are none. `title` is only the label of the row.
 */
export async function noteDifference(
  noteId: string,
  title: string,
  base: { content: string; details: NoteDetails },
  mine: { content: string; details: NoteDetails }
): Promise<NoteDifference | null> {
  const lines: string[] = [];
  if (base.details.title !== mine.details.title) lines.push(`Title: yours ${shown(mine.details.title)}, the source ${shown(base.details.title)}.`);
  if (norm(base.details.tags) !== norm(mine.details.tags)) lines.push(`Tags: yours ${shown(mine.details.tags)}, the source ${shown(base.details.tags)}.`);
  if (norm(base.details.frontmatter) !== norm(mine.details.frontmatter)) lines.push("Note properties differ.");
  const hasDetails = lines.length > 0;

  // Same string: nothing to hash (the common case for a clone nobody has edited).
  if (base.content !== mine.content) {
    const baseMap = await blockMapFromContent(base.content);
    const mineMap = await blockMapFromContent(mine.content);
    // theirs := base, so every block the clone changed, added or removed comes out as "changed by you".
    const n = diffFollow(baseMap, baseMap, mineMap, false).summary.copyOnly;
    if (n > 0) lines.push(`${noun(n, "block differs", "blocks differ")} from the source.`);
  }
  return lines.length === 0 ? null : { noteId, title, lines, hasDetails };
}

export interface DifferenceList {
  items: NoteDifference[];
  /** How many more there were than the cap. */
  more: number;
}

/** Title, tags and properties first, then block-only differences, each by title. Capped. */
export function sortDifferences(items: readonly NoteDifference[], cap = 100): DifferenceList {
  const sorted = [...items].sort((a, b) => Number(b.hasDetails) - Number(a.hasDetails) || a.title.localeCompare(b.title));
  return { items: sorted.slice(0, cap), more: Math.max(0, sorted.length - cap) };
}
