// src/features/sharing/lib/publishSelectedCore.ts
//
// M8.3: PURE pieces of "Publish selected". No DB, no network, no store (node-testable).
//   mergeCopyContent      merge the source into the copy by block (applyReconcile)
//   expandSelection       a new note needs its new parents
//   revisionsForRecord    F125: a note that was not written keeps its old recorded revision
//   selectedResultLines   plain wording for the outcome

import { applyReconcileJson, itemsFromDiff } from "@/features/notes/lib/applyReconcile";
import type { ReconcileAction } from "@/features/notes/lib/reconcileSession";
import type { BlockDiffResult } from "@/features/notes/lib/threeWayDiff";

export type MergeResult = { ok: true; content: string } | { ok: false; reason: string };

/**
 * Merges the source (theirs) into the copy (mine). Blocks only the source changed, and new
 * source blocks, are applied; blocks only the copy changed are kept. Blocks that need a
 * decision all get the same answer: `takeSource` false keeps the copy's version (the default),
 * true takes the source's (replace, remove, or restore).
 */
export function mergeCopyContent(
  mineContent: string,
  theirsContent: string,
  results: BlockDiffResult[],
  takeSource: boolean
): MergeResult {
  const choices: Record<string, ReconcileAction> = {};
  for (const r of results) {
    if (r.classification === "conflict") choices[r.blockId] = takeSource ? "take_theirs" : "keep_mine";
    else if (r.classification === "source_deleted") choices[r.blockId] = takeSource ? "remove_here_too" : "keep_local";
    else if (r.classification === "mine_deleted_theirs_edited") choices[r.blockId] = takeSource ? "restore_theirs" : "keep_local";
  }
  const res = applyReconcileJson(mineContent, theirsContent, itemsFromDiff(results, choices));
  if (!res.ok || res.content === undefined) return { ok: false, reason: res.ok ? "no_content" : res.reason };
  return { ok: true, content: res.content };
}

export interface SelectableNote {
  sourceId: string;
  copyId: string;
  parentCopyId: string;
  /** True when the copy does not exist yet. */
  isNew: boolean;
}

/**
 * Adds, for every selected new note, the new notes above it (a copy cannot be created before
 * its parent). Existing parents need nothing. Returns the source ids in plan order.
 */
export function expandSelection(notes: readonly SelectableNote[], selected: ReadonlySet<string>): string[] {
  const byCopy = new Map(notes.map((n) => [n.copyId, n]));
  const want = new Set(selected);
  for (const n of notes) {
    if (!selected.has(n.sourceId) || !n.isNew) continue;
    let p = byCopy.get(n.parentCopyId);
    while (p && p.isNew && !want.has(p.sourceId)) {
      want.add(p.sourceId);
      p = byCopy.get(p.parentCopyId);
    }
  }
  return notes.filter((n) => want.has(n.sourceId)).map((n) => n.sourceId);
}

/**
 * F125: which source revision to record for each planned note. A note whose copy was not
 * written keeps the revision recorded before (or nothing, which counts as "changed"), so it
 * still shows as changed and a later publish takes the right base.
 */
export function revisionsForRecord(
  planned: readonly { sourceId: string; copyId: string }[],
  notWrittenCopyIds: ReadonlySet<string>,
  revisionsNow: ReadonlyMap<string, number>,
  recordedBefore: ReadonlyMap<string, number>
): Map<string, number> {
  const out = new Map<string, number>();
  for (const n of planned) {
    if (notWrittenCopyIds.has(n.copyId)) {
      const was = recordedBefore.get(n.sourceId);
      if (was !== undefined) out.set(n.sourceId, was);
    } else {
      const now = revisionsNow.get(n.sourceId);
      if (now !== undefined) out.set(n.sourceId, now);
    }
  }
  return out;
}

export interface SelectedOutcomeText {
  written: number;
  notWritten: number;
  mergeFailed: number;
}

const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function selectedResultLines(o: SelectedOutcomeText): string[] {
  if (o.mergeFailed > 0) {
    return [`${noun(o.mergeFailed, "note", "notes")} could not be merged, so nothing was published. Open the note in the source and the copy and try again.`];
  }
  const lines = [`Published ${noun(o.written, "note", "notes")}.`];
  if (o.notWritten > 0) {
    lines.push(`${noun(o.notWritten, "note was", "notes were")} not written because ${o.notWritten === 1 ? "it is" : "they are"} open or busy. Close ${o.notWritten === 1 ? "it" : "them"} and publish again.`);
  }
  return lines;
}
