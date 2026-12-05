// src/features/sharing/lib/changesList.ts
//
// M8.2: PURE row builder for the read-only Changes screen. No DB, no network, no store
// (node-testable). The live loader (changesLive.ts) turns each note into a ChangeInput; this
// file turns those into plain-wording rows and a summary line. Nothing here writes anything.

import { copyHasOwnEdits, wouldPublishChange, type NoteDiffSummary } from "@/features/sharing/lib/publishDiff";
import type { BlockDiffResult } from "@/features/notes/lib/threeWayDiff";

export type ChangeKind = "new" | "removed" | "existing";

export interface ChangeInput {
  /** Source note id (or the copy id for a removed source, which has none to show). */
  key: string;
  title: string;
  kind: ChangeKind;
  /** Null for "new" and "removed", which have no block diff. */
  summary: NoteDiffSummary | null;
  /** M8.2b: one short line per changed block (see blockLines). */
  blockLines?: string[];
}

export type ChangeTone = "source" | "copy" | "review" | "neutral";

export interface ChangeRow {
  key: string;
  title: string;
  kind: ChangeKind;
  /** Short main line, e.g. "Source changed". */
  headline: string;
  /** Extra plain lines under the headline. */
  details: string[];
  tone: ChangeTone;
  /** True when "Publish all" would destroy edits made in the copy. */
  overwritesCopyEdits: boolean;
  needsReview: boolean;
  /** M8.2b: what changed, as short text lines. */
  blockLines: string[];
  /** M8.3: true when "Publish selected" can write something for this note. */
  selectable: boolean;
}

export const NO_BASE_LINE = "No base: every difference needs review.";

const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function blockLine(n: number, what: string): string {
  return `${noun(n, "block", "blocks")} ${what}`;
}

/** One row for one note, or null when the note has nothing to show. */
export function buildChangeRow(c: ChangeInput): ChangeRow | null {
  if (c.kind === "new") {
    return {
      key: c.key, title: c.title, kind: "new", tone: "source", needsReview: false, overwritesCopyEdits: false, blockLines: [], selectable: true,
      headline: "New in the source",
      details: ["It is not in the copy yet."],
    };
  }
  if (c.kind === "removed") {
    return {
      key: c.key, title: c.title, kind: "removed", tone: "neutral", needsReview: false, overwritesCopyEdits: false, blockLines: [], selectable: false,
      headline: "Removed from the source",
      details: ["Publish all changes would remove it from the copy.", "Publish selected leaves it in the copy."],
    };
  }
  const s = c.summary;
  if (!s || s.status === "unchanged") return null;

  const details: string[] = [];
  let headline: string;
  let tone: ChangeTone;
  switch (s.status) {
    case "source_only":
      headline = "Source changed";
      tone = "source";
      break;
    case "copy_only":
      headline = "Your copy has its own edits";
      tone = "copy";
      break;
    case "both_mergeable":
      headline = "Source changed, and your copy has its own edits";
      tone = "source";
      break;
    case "needs_review":
      headline = "Needs review";
      tone = "review";
      break;
    default:
      headline = "Details changed";
      tone = "source";
      details.push("Title, tags or position differ.");
  }
  if (s.fromSource > 0) details.push(blockLine(s.fromSource, "changed in the source"));
  if (s.copyOnly > 0) details.push(blockLine(s.copyOnly, "edited only in the copy"));
  if (s.conflicts > 0) details.push(blockLine(s.conflicts, "changed on both sides"));
  if (s.removedInSource > 0) details.push(blockLine(s.removedInSource, "removed in the source but still in the copy"));
  if (s.copyDeletedSourceEdited > 0) details.push(blockLine(s.copyDeletedSourceEdited, "deleted in the copy but edited in the source"));
  if (!s.hasBase) details.push(NO_BASE_LINE);

  return {
    key: c.key, title: c.title, kind: "existing", headline, details, tone,
    overwritesCopyEdits: copyHasOwnEdits(s),
    needsReview: s.status === "needs_review",
    blockLines: c.blockLines ?? [],
    selectable: wouldPublishChange(s),
  };
}

/** Rows for every note that has something to show. Notes needing review come first. */
export function buildChangeRows(inputs: readonly ChangeInput[]): ChangeRow[] {
  const rows: ChangeRow[] = [];
  for (const c of inputs) {
    const r = buildChangeRow(c);
    if (r) rows.push(r);
  }
  // Array.prototype.sort is stable: tree order is kept inside each group.
  return rows.sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
}

/** How many notes publishing would write something for (not counting removed sources). */
export function countWouldPublish(inputs: readonly ChangeInput[]): number {
  let n = 0;
  for (const c of inputs) {
    if (c.kind === "new") n++;
    else if (c.kind === "existing" && c.summary && wouldPublishChange(c.summary)) n++;
  }
  return n;
}

/** The line above the list. */
export function changesSummaryLine(rows: readonly ChangeRow[]): string {
  if (rows.length === 0) return "Nothing to publish. The copy matches the source.";
  const review = rows.filter((r) => r.needsReview).length;
  const overwrite = rows.filter((r) => r.overwritesCopyEdits).length;
  const parts = [`${noun(rows.length, "note differs", "notes differ")} between the source and the copy.`];
  if (review > 0) parts.push(`${noun(review, "needs", "need")} review.`);
  if (overwrite > 0) {
    parts.push(`Publish all would overwrite edits made in the copy of ${noun(overwrite, "note", "notes")}.`);
  }
  return parts.join(" ");
}

export const CHANGES_READ_ONLY_LINE = "This screen only shows differences. Nothing is changed.";
export const CHANGES_NO_BASE_NOTE =
  "Shares published before this version have no record of the last published copy, so every difference needs review until the next publish.";

// ---------------------------------------------------------------- M8.2b: what changed

const SNIPPET_MAX = 80;

/** The visible text of one block's stored JSON, or "[type]" when it has none (image, rule...). */
export function blockText(contentJson: string): string {
  let node: unknown;
  try {
    node = JSON.parse(contentJson);
  } catch {
    return "(unreadable)";
  }
  const parts: string[] = [];
  const walk = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    const o = n as { text?: unknown; content?: unknown };
    if (typeof o.text === "string") parts.push(o.text);
    if (Array.isArray(o.content)) o.content.forEach(walk);
  };
  walk(node);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  if (text === "") {
    const type = (node as { type?: unknown } | null)?.type;
    return `[${typeof type === "string" ? type : "block"}]`;
  }
  return text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}\u2026` : text;
}

const q = (s: string): string => `\u201c${s}\u201d`;

/** Plain lines for the blocks a diff found (source side first). At most `max`, then "and N more". */
export function blockLines(results: readonly BlockDiffResult[], max = 4): string[] {
  const out: string[] = [];
  for (const r of results) {
    const t = r.theirs ? blockText(r.theirs.content) : null;
    const m = r.mine ? blockText(r.mine.content) : null;
    const b = r.base ? blockText(r.base.content) : null;
    switch (r.classification) {
      case "pulled_theirs":
        out.push(`Source: ${q(t ?? "")}${b !== null && b !== t ? ` (was ${q(b)})` : ""}`);
        break;
      case "added":
        out.push(t !== null ? `New in source: ${q(t)}` : `Only in copy: ${q(m ?? "")}`);
        break;
      case "kept_mine":
        out.push(`Edited in copy: ${q(m ?? "")}`);
        break;
      case "conflict":
        out.push(`Both changed. Source: ${q(t ?? "")}. Copy: ${q(m ?? "")}`);
        break;
      case "source_deleted":
        out.push(`Removed in source, still in copy: ${q(m ?? b ?? "")}`);
        break;
      case "mine_deleted_theirs_edited":
        out.push(`Deleted in copy, edited in source: ${q(t ?? "")}`);
        break;
      default:
        break;
    }
  }
  if (out.length <= max) return out;
  return [...out.slice(0, max), `and ${out.length - max} more`];
}
