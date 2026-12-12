// src/features/sharing/lib/followDiff.ts
//
// Tier 2 (T2.2): PURE diff roles for a clone that follows its source. Spec sections 3, 4.4, 4.10.
// No DB, no network, no store (node-testable).
//
//   theirs = the copy now, rewritten into the clone's id space (block ids kept)
//   mine   = the clone now
//   base   = the copy as the clone last agreed with it (clone_follow.base_*), or null
//
// Same shape as publishDiff.ts with the owners of the roles different. With base === null every
// difference is a decision: never guess.

import { diffNoteRevisions, type BlockDiffResult, type BlockMap } from "@/features/notes/lib/threeWayDiff";
import { summarizeDiff, type NoteChangeStatus, type NoteDiffSummary } from "@/features/sharing/lib/publishDiff";

export interface FollowDiff {
  summary: NoteDiffSummary;
  /** The per-block results, kept because the merge needs them. */
  results: BlockDiffResult[];
}

/** Runs the three-way diff for one followed note. `base` null means no base is stored. */
export function diffFollow(base: BlockMap | null, theirs: BlockMap, mine: BlockMap, detailsDiffer: boolean): FollowDiff {
  const results = diffNoteRevisions(base, theirs, mine);
  return { summary: summarizeDiff(results, base !== null, detailsDiffer), results };
}

export type FollowAction = "nothing" | "apply" | "keep" | "decide" | "details";

/** What the apply step does with each status (spec 4.4 table). */
export function followAction(status: NoteChangeStatus): FollowAction {
  switch (status) {
    case "unchanged":
      return "nothing";
    case "source_only":
    case "both_mergeable":
      return "apply";
    case "copy_only":
      return "keep";
    case "needs_review":
      return "decide";
    case "details_only":
      return "details";
  }
}

// ── Title, tags, frontmatter (spec 4.10) ────────────────────────────────────────────────────────

export interface NoteDetails {
  title: string;
  tags: string | null;
  frontmatter: string | null;
}

export type FieldAction = "same" | "take_theirs" | "keep_mine" | "decide";

export interface DetailsDecision {
  title: FieldAction;
  tags: FieldAction;
  frontmatter: FieldAction;
}

// null and "" mean the same thing for tags and frontmatter.
const norm = (v: string | null | undefined): string => v ?? "";

/**
 * One field. Upstream value is taken only when the clone still has the base value. If the cloner
 * changed it, theirs is ignored and mine is kept (no nagging). With no base, a difference is a
 * decision.
 */
export function decideField(base: string | null | undefined, theirs: string | null | undefined, mine: string | null | undefined, hasBase: boolean): FieldAction {
  if (norm(theirs) === norm(mine)) return "same";
  if (!hasBase) return "decide";
  if (norm(mine) === norm(base)) return "take_theirs";
  return "keep_mine";
}

export function decideDetails(base: NoteDetails | null, theirs: NoteDetails, mine: NoteDetails): DetailsDecision {
  const has = base !== null;
  return {
    title: decideField(base?.title, theirs.title, mine.title, has),
    tags: decideField(base?.tags, theirs.tags, mine.tags, has),
    frontmatter: decideField(base?.frontmatter, theirs.frontmatter, mine.frontmatter, has),
  };
}

const FIELDS = ["title", "tags", "frontmatter"] as const;

/** True when the apply step would write something to the details (feeds the diff's detailsDiffer). */
export function detailsDiffer(d: DetailsDecision): boolean {
  return FIELDS.some((f) => d[f] === "take_theirs" || d[f] === "decide");
}

/** True when a detail needs the person's decision. */
export function detailsNeedDecision(d: DetailsDecision): boolean {
  return FIELDS.some((f) => d[f] === "decide");
}

/**
 * The details to write. take_theirs takes upstream, keep_mine and same keep the clone's own, and
 * decide follows `takeSource` (false = keep mine, the default that never loses an edit).
 */
export function applyDetails(d: DetailsDecision, theirs: NoteDetails, mine: NoteDetails, takeSource = false): NoteDetails {
  const pick = <K extends keyof NoteDetails>(f: K): NoteDetails[K] => {
    const a = d[f];
    if (a === "take_theirs" || (a === "decide" && takeSource)) return theirs[f];
    return mine[f];
  };
  return { title: pick("title"), tags: pick("tags"), frontmatter: pick("frontmatter") };
}

/**
 * True when "Apply safe updates" may take this note without asking: upstream-only or
 * non-overlapping changes, or details that need no decision. Anything needing a decision is not safe.
 */
export function isSafeUpdate(summary: NoteDiffSummary, details?: DetailsDecision): boolean {
  if (summary.status === "source_only" || summary.status === "both_mergeable") {
    return details === undefined || !detailsNeedDecision(details);
  }
  if (summary.status === "details_only") return details !== undefined && !detailsNeedDecision(details);
  // Content with no upstream change can still carry a detail to take.
  if (summary.status === "copy_only" || summary.status === "unchanged") {
    return details !== undefined && detailsDiffer(details) && !detailsNeedDecision(details);
  }
  return false;
}

/**
 * True when this note has nothing to apply and nothing to ask (T2.6b): the clone and the source
 * agree, or only the clone changed, and no title, tags or properties need taking or deciding. Only
 * its bookkeeping is stale (the stored base is older than the source), so the base can be moved
 * up quietly. No note is written.
 */
export function isClearable(summary: NoteDiffSummary, details: DetailsDecision): boolean {
  return (summary.status === "unchanged" || summary.status === "copy_only") && !detailsDiffer(details);
}

// ── Untouched notes take the source exactly ────────────────────────────────────────────────────

function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v !== null && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) o[k] = canon((v as Record<string, unknown>)[k]);
    return o;
  }
  return v;
}

function sameDoc(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(canon(JSON.parse(a))) === JSON.stringify(canon(JSON.parse(b)));
  } catch {
    return false;
  }
}

/**
 * True when the clone has no edits of its own since the stored base (mine equals base) and the
 * source now reads differently. Then the right result is the source's text exactly: a block-by-block
 * merge cannot place nodes that have no block id (block references, sub-pages, old placeholders), so
 * it would leave stray lines and shifted positions. Nothing of the cloner's is lost, because mine is
 * what the base already holds. With no base this is false (never guess).
 */
export function sourceReplacesUntouched(baseContent: string | null, mineContent: string, theirsContent: string): boolean {
  if (baseContent === null) return false;
  return sameDoc(baseContent, mineContent) && !sameDoc(theirsContent, mineContent);
}
