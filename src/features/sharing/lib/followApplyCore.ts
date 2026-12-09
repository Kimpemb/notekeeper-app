// src/features/sharing/lib/followApplyCore.ts
//
// Tier 2 (T2.5): PURE decision for ONE followed note at apply time. Spec 4.9 and 4.10.
// Given the three versions (base, theirs, mine) it says what the apply step does: needs the
// person's decision (touch nothing), merge failed (touch nothing), nothing to write (only move
// the base up), or write (merged content and/or details, then move the base up).
// No DB, no network, no store (node-testable).
//
// Rule that keeps "keep mine" remembered (spec 3): the base moves to theirs ONLY for notes that
// were applied or had nothing to apply. A note that still needs a decision is never rebased, so
// its decision is not made for the person.

import { blockMapFromContent } from "@/features/sharing/lib/blockMaps";
import {
  applyDetails,
  decideDetails,
  detailsDiffer,
  detailsNeedDecision,
  diffFollow,
  type NoteDetails,
} from "@/features/sharing/lib/followDiff";
import { mergeFollow, nextBase, type FollowBase } from "@/features/sharing/lib/followMerge";

export interface ApplyNoteInput {
  /** The stored base (the copy as last seen, in the clone's id space), or null when none is stored. */
  base: { content: string; details: NoteDetails } | null;
  /** The copy now, rewritten into the clone's id space. */
  theirs: { content: string; details: NoteDetails; revision: number | null; parentId: string | null };
  /** The clone now, as saved. */
  mine: { content: string; details: NoteDetails };
}

export type ApplyNotePlan =
  /** Something needs the person's decision: write nothing, rebase nothing. */
  | { kind: "needs_decision" }
  /** The content merge could not be done: write nothing, rebase nothing. */
  | { kind: "merge_failed" }
  /** Nothing to write (unchanged, or only the clone changed): only move the base up. */
  | { kind: "rebase_only"; base: FollowBase | null }
  /** Write these fields (only the ones present), then move the base up. */
  | { kind: "write"; content?: string; details: Partial<NoteDetails>; base: FollowBase | null };

const FIELDS = ["title", "tags", "frontmatter"] as const;

export async function planApplyNote(input: ApplyNoteInput): Promise<ApplyNotePlan> {
  const details = decideDetails(input.base?.details ?? null, input.theirs.details, input.mine.details);
  const baseMap = input.base ? await blockMapFromContent(input.base.content) : null;
  const d = diffFollow(baseMap, await blockMapFromContent(input.theirs.content), await blockMapFromContent(input.mine.content), detailsDiffer(details));

  if (d.summary.status === "needs_review" || detailsNeedDecision(details)) return { kind: "needs_decision" };

  const base = nextBase({
    content: input.theirs.content,
    title: input.theirs.details.title,
    tags: input.theirs.details.tags,
    frontmatter: input.theirs.details.frontmatter,
    revision: input.theirs.revision,
    parentId: input.theirs.parentId,
  });

  let content: string | undefined;
  if (d.summary.status === "source_only" || d.summary.status === "both_mergeable") {
    const merged = mergeFollow(input.mine.content, input.theirs.content, d.results, false);
    if (!merged.ok) return { kind: "merge_failed" };
    if (merged.content !== input.mine.content) content = merged.content;
  }

  // Only a field that really changes is written (decide is excluded above, so takeSource is moot).
  const wanted = applyDetails(details, input.theirs.details, input.mine.details, false);
  const changed: Partial<NoteDetails> = {};
  for (const f of FIELDS) {
    if ((wanted[f] ?? "") !== (input.mine.details[f] ?? "")) (changed as Record<string, string | null>)[f] = wanted[f];
  }

  if (content === undefined && Object.keys(changed).length === 0) return { kind: "rebase_only", base };
  return { kind: "write", ...(content === undefined ? {} : { content }), details: changed, base };
}
