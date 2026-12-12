// src/features/sharing/lib/followApplyCore.ts
//
// Tier 2 (T2.5): PURE decision for ONE followed note at apply time. Spec 4.9 and 4.10.
// Given the three versions (base, theirs, mine) it says what the apply step does: needs the
// person's decision (touch nothing), merge failed (touch nothing), nothing to write (only move
// the base up), or write (merged content and/or details, then move the base up).
// No DB, no network, no store (node-testable).
//
// Rule that keeps "keep mine" remembered (spec 3): the base moves to theirs ONLY for notes that
// were applied, had nothing to apply, or were decided by the person (T2.6: one choice per note,
// "keep_mine" or "take_source"). A note that still needs a decision and has no choice is never
// rebased, so its decision is not made for the person.

import { blockMapFromContent } from "@/features/sharing/lib/blockMaps";
import {
  applyDetails,
  decideDetails,
  detailsDiffer,
  detailsNeedDecision,
  diffFollow,
  sourceReplacesUntouched,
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

/** The person's one choice for a note that needs a decision (T2.6). */
export type FollowChoice = "keep_mine" | "take_source";

export type ApplyNotePlan =
  /** Something needs the person's decision and none was given: write nothing, rebase nothing. */
  | { kind: "needs_decision" }
  /** The content merge could not be done: write nothing, rebase nothing. */
  | { kind: "merge_failed" }
  /** Nothing to write (unchanged, or only the clone changed): only move the base up. */
  | { kind: "rebase_only"; base: FollowBase | null; decided: boolean }
  /** Write these fields (only the ones present), then move the base up. */
  | { kind: "write"; content?: string; details: Partial<NoteDetails>; base: FollowBase | null; decided: boolean };

const FIELDS = ["title", "tags", "frontmatter"] as const;

/**
 * `choice` answers every decision in this note at once (blocks and details). It is only used when
 * the note really needs a decision on the data in hand: if the note changed since the person
 * looked, a choice for something that no longer needs one changes nothing.
 */
export async function planApplyNote(input: ApplyNoteInput, choice?: FollowChoice): Promise<ApplyNotePlan> {
  const details = decideDetails(input.base?.details ?? null, input.theirs.details, input.mine.details);
  const baseMap = input.base ? await blockMapFromContent(input.base.content) : null;
  const wholesale = sourceReplacesUntouched(input.base?.content ?? null, input.mine.content, input.theirs.content);
  const d = diffFollow(baseMap, await blockMapFromContent(input.theirs.content), await blockMapFromContent(input.mine.content), detailsDiffer(details) || wholesale);

  const needsDecision = d.summary.status === "needs_review" || detailsNeedDecision(details);
  if (needsDecision && choice === undefined) return { kind: "needs_decision" };
  const takeSource = choice === "take_source";
  const decided = needsDecision;

  const base = nextBase({
    content: input.theirs.content,
    title: input.theirs.details.title,
    tags: input.theirs.details.tags,
    frontmatter: input.theirs.details.frontmatter,
    revision: input.theirs.revision,
    parentId: input.theirs.parentId,
  });

  let content: string | undefined;
  if (wholesale) {
    // The clone is untouched since the base: take the source exactly (positions, spacing, nodes without block ids).
    content = input.theirs.content;
  } else if (d.summary.status === "source_only" || d.summary.status === "both_mergeable" || d.summary.status === "needs_review") {
    const merged = mergeFollow(input.mine.content, input.theirs.content, d.results, takeSource);
    if (!merged.ok) return { kind: "merge_failed" };
    if (merged.content !== input.mine.content) content = merged.content;
  }

  // Only a field that really changes is written. A detail that needs a decision follows the choice.
  const wanted = applyDetails(details, input.theirs.details, input.mine.details, takeSource);
  const changed: Partial<NoteDetails> = {};
  for (const f of FIELDS) {
    if ((wanted[f] ?? "") !== (input.mine.details[f] ?? "")) (changed as Record<string, string | null>)[f] = wanted[f];
  }

  if (content === undefined && Object.keys(changed).length === 0) return { kind: "rebase_only", base, decided };
  return { kind: "write", ...(content === undefined ? {} : { content }), details: changed, base, decided };
}
