// src/features/sharing/lib/followRewrite.ts
//
// Tier 2: PURE. Rewrites a source (copy) note's content into the clone's note-id space, the way
// the clone writer did when the clone was made, so the diff and the apply step compare like with like.
//
// Why this is not just rewriteForCopy with an empty block map: with no block map, every block
// reference (an inline pointer to a block in another note) turns into the "[Reference to a note
// that is not shared]" placeholder, even when the note it points into is cloned. A tracked clone
// keeps the copy's block ids, so a reference into a cloned note keeps its block id too (the
// identity), and only its note id is remapped. A reference into a note that was not cloned still
// becomes the placeholder, as in the clone itself.
//
// No DB, no network, no store (node-testable). Throws on invalid JSON, like rewriteForCopy.

import { rewriteForCopy } from "@/features/sharing/lib/copyContent";
import { collectContentRefs } from "@/features/sharing/lib/followAddCore";

/** `noteIdMap`: copy note id -> clone note id, for every note that has a follow row. */
export function rewriteSourceForClone(contentJson: string, noteIdMap: ReadonlyMap<string, string>): string {
  const blockIdMap = new Map<string, string>();
  for (const ref of collectContentRefs(contentJson).blockRefs) {
    if (noteIdMap.has(ref.noteId)) blockIdMap.set(ref.blockId, ref.blockId);
  }
  return rewriteForCopy(contentJson, { noteIdMap, blockIdMap }).content;
}
