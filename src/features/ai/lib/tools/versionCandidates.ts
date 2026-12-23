// src/features/ai/lib/tools/versionCandidates.ts
//
// Pure helpers for choosing a version to restore: which saved versions sit just before
// an AI edit, and how a version differs from the note as it is now. No app imports.

import type { NoteFingerprint } from "./noteFidelity";

const DIFF_PARTS: [keyof NoteFingerprint, string, string][] = [
  ["words", "word", "words"],
  ["paragraphs", "paragraph", "paragraphs"],
  ["headings", "heading", "headings"],
  ["tables", "table", "tables"],
  ["images", "image", "images"],
  ["links", "link", "links"],
  ["listItems", "list item", "list items"],
  ["codeBlocks", "code block", "code blocks"],
  ["blockquotes", "blockquote", "blockquotes"],
  ["subPages", "sub-page", "sub-pages"],
  ["mathNodes", "math node", "math nodes"],
];

/** How a saved version differs from the note now, e.g. "1 fewer paragraph, 2 more headings". */
export function describeVersionDifference(version: NoteFingerprint, current: NoteFingerprint): string {
  const parts: string[] = [];
  for (const [key, one, many] of DIFF_PARTS) {
    const d = version[key] - current[key];
    if (d === 0) continue;
    const n = Math.abs(d);
    parts.push(`${n} ${d > 0 ? "more" : "fewer"} ${n === 1 ? one : many}`);
  }
  return parts.length ? parts.join(", ") : "same structure as the note now";
}

export interface VersionStub {
  id:         string;
  created_at: number;
}

/**
 * For each AI edit start time, the saved version that holds the note as it was just before
 * that edit: the newest version whose created_at is below the start time.
 * `latestId` is the one for the most recent AI edit (null if there is none, or it was pruned).
 */
export function tagVersionsBeforeAiEdits(
  versions: VersionStub[],
  aiEditStarts: number[],
): { byVersion: Map<string, number[]>; latestId: string | null } {
  const byVersion = new Map<string, number[]>();
  let latestId: string | null = null;
  let latestStart = -Infinity;

  for (const start of aiEditStarts) {
    let best: VersionStub | null = null;
    for (const v of versions) {
      if (v.created_at < start && (best === null || v.created_at > best.created_at)) best = v;
    }
    if (!best) continue;
    byVersion.set(best.id, [...(byVersion.get(best.id) ?? []), start]);
    if (start > latestStart) { latestStart = start; latestId = best.id; }
  }
  return { byVersion, latestId };
}
