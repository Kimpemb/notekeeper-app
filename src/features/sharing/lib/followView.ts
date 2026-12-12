// src/features/sharing/lib/followView.ts
//
// Tier 2 (T2.3 and T2.4): PURE derivations for the chip, the sidebar dot and the Updates dialog.
// Turns the local rows and the last check plan into what the screens show. No DB, no network, no
// store (node-testable).

import type { BlockDiffResult } from "@/features/notes/lib/threeWayDiff";
import { detailsNeedDecision, type DetailsDecision, type NoteDetails } from "@/features/sharing/lib/followDiff";
import {
  addCounts,
  type FollowCheckPlan,
  type FollowCounts,
  type FollowRow,
  type SharePlan,
  updateCount,
} from "@/features/sharing/lib/followCore";
import type { ChipState } from "@/features/sharing/lib/followText";
import type { NoteDiffSummary } from "@/features/sharing/lib/publishDiff";

/** A clone_follow row as the store loads it: the planner's fields plus who and where. */
export interface LoadedFollowRow extends FollowRow {
  cloneRootId: string;
  /** The author of the shared copy (for "@handle"). */
  ownerId: string;
  lastCheckedAt: number | null;
}

/** A local note that was cloned (it has forked_from_note_id). */
export interface ForkNote {
  id: string;
  parentId: string | null;
  ownerId: string | null;
  sourceNoteId: string;
  /** notes.fork_base_revision; null = no upstream tracking. Optional so older callers still compile. */
  forkBaseRevision?: number | null;
}

const ZERO: FollowCounts = { changed: 0, added: 0, removed: 0, moved: 0 };

export interface RootView {
  cloneRootId: string;
  ownerId: string;
  state: Exclude<ChipState, "untracked">;
  counts: FollowCounts;
  /** changed + new + removed (moves are information only). */
  updates: number;
  lastCheckedAt: number | null;
  /** Newest updated_at of the share's copies, as the listing gave it. DISPLAY ONLY. */
  publishedAt: string | number | null;
  shareRootId: string | null;
}

/**
 * One view per clone root that has at least one live row. `publishedByShare` is the newest
 * updated_at of each share's last listing. A share with no plan this session (not checked yet,
 * offline) shows its stored state and no counts.
 */
export function buildRootViews(
  rows: readonly LoadedFollowRow[],
  plan: FollowCheckPlan | null,
  publishedByShare: Readonly<Record<string, string | number | null>>
): Map<string, RootView> {
  const shares = new Map<string, SharePlan>((plan?.shares ?? []).map((p) => [p.shareRootId, p]));
  const rowByNote = new Map(rows.map((r) => [r.noteId, r]));
  const rowByCopy = new Map(rows.map((r) => [r.sourceNoteId, r]));

  const out = new Map<string, RootView>();
  for (const r of rows) {
    if (r.state === "stopped") continue;
    let v = out.get(r.cloneRootId);
    if (!v) {
      v = {
        cloneRootId: r.cloneRootId,
        ownerId: r.ownerId,
        state: "up_to_date",
        counts: { ...ZERO },
        updates: 0,
        lastCheckedAt: null,
        publishedAt: r.shareRootId ? (publishedByShare[r.shareRootId] ?? null) : null,
        shareRootId: r.shareRootId,
      };
      out.set(r.cloneRootId, v);
    }
    if (r.lastCheckedAt !== null && (v.lastCheckedAt === null || r.lastCheckedAt > v.lastCheckedAt)) v.lastCheckedAt = r.lastCheckedAt;
    if (!r.shareRootId || !shares.has(r.shareRootId)) {
      if (r.state === "paused") v.state = "paused";
    }
  }

  for (const sp of shares.values()) {
    const bump = (rootId: string | undefined, key: keyof FollowCounts): void => {
      const v = rootId ? out.get(rootId) : undefined;
      if (v) v.counts = { ...v.counts, [key]: v.counts[key] + 1 };
    };
    for (const id of sp.changed) bump(rowByNote.get(id)?.cloneRootId, "changed");
    for (const id of sp.removed) bump(rowByNote.get(id)?.cloneRootId, "removed");
    for (const id of sp.moved) bump(rowByNote.get(id)?.cloneRootId, "moved");
    for (const copyId of sp.added) bump(rowByCopy.get(sp.addedAnchor[copyId])?.cloneRootId, "added");
    if (sp.state === "paused") {
      for (const r of rows) if (r.shareRootId === sp.shareRootId) {
        const v = out.get(r.cloneRootId);
        if (v) v.state = "paused";
      }
    }
  }

  for (const v of out.values()) {
    v.updates = updateCount(v.counts);
    if (v.state !== "paused") v.state = v.updates > 0 ? "updates" : "up_to_date";
  }
  return out;
}

/** Total counts across all roots (for the palette and a possible badge). */
export function totalCounts(views: Iterable<RootView>): FollowCounts {
  let t = ZERO;
  for (const v of views) t = addCounts(t, v.counts);
  return t;
}

/**
 * Clone note id -> its clone root, for every note the sidebar dot goes on: changed or removed
 * upstream, and the nearest followed note above a new upstream note (the place it would be added). Moves do not count.
 */
export function dotRoots(rows: readonly LoadedFollowRow[], plan: FollowCheckPlan | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!plan) return out;
  const rowByNote = new Map(rows.map((r) => [r.noteId, r]));
  const rowByCopy = new Map(rows.map((r) => [r.sourceNoteId, r]));
  for (const sp of plan.shares) {
    for (const id of [...sp.changed, ...sp.removed]) {
      const r = rowByNote.get(id);
      if (r) out.set(id, r.cloneRootId);
    }
    for (const copyId of sp.added) {
      const anchor = rowByCopy.get(sp.addedAnchor[copyId]);
      if (anchor) out.set(anchor.noteId, anchor.cloneRootId);
    }
  }
  return out;
}

/**
 * Notes above a dotted note, for the dot a COLLAPSED row shows so an update inside it is not hidden.
 * Note id -> the clone root to open. A note that already has its own dot is left out. `parentOf`
 * gives a note's parent id (null at the top). Cycle-safe and bounded.
 */
export function dotAncestors(dots: ReadonlyMap<string, string>, parentOf: (id: string) => string | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, root] of dots) {
    let cur = parentOf(id);
    for (let i = 0; cur !== null && i < 60; i++) {
      if (!dots.has(cur) && !out.has(cur)) out.set(cur, root);
      cur = parentOf(cur);
    }
  }
  return out;
}

/**
 * Cloned notes that are the top of their cloned part, have no follow row, and so show the plain
 * "Cloned from @handle" chip (a regenerated clone, or one made before Tier 2).
 */
export function untrackedTops(forks: readonly ForkNote[], rows: readonly { noteId: string; state?: string }[]): ForkNote[] {
  // A stopped note no longer follows, so it reads "Cloned from @handle" like an untracked clone (T2.8).
  const tracked = new Set(rows.filter((r) => r.state !== "stopped").map((r) => r.noteId));
  const forkIds = new Set(forks.map((f) => f.id));
  return forks.filter((f) => !tracked.has(f.id) && (f.parentId === null || !forkIds.has(f.parentId)));
}

// ── The Updates dialog: what one changed note shows ─────────────────────────────────────────────

export interface BlockChange {
  blockId: string;
  kind: "from_source" | "decision";
  label: string;
  /** The clone's text for this block, or null when the clone has no such block. */
  yours: string | null;
  /** The source's text, or null when the source removed the block. */
  source: string | null;
}

export interface NoteDiff {
  noteId: string;
  title: string;
  summary: NoteDiffSummary;
  details: DetailsDecision;
  detailLines: string[];
  changes: BlockChange[];
  /** True when the first check has no base, so everything is a decision. */
  noBase: boolean;
  theirsRevision: number | null;
  /** True when "Apply safe updates" may take this note without asking (T2.5 uses it). */
  safe: boolean;
  /** True when nothing needs applying or asking: only the stored base is stale (T2.6b). */
  clearable: boolean;
}

const SNIPPET_MAX = 280;
const CHANGES_MAX = 20;

interface TextNode {
  text?: unknown;
  content?: TextNode[];
}

/** Plain text of one block's JSON (what a person would read), shortened for a snippet. */
export function blockText(contentJson: string | undefined): string | null {
  if (contentJson === undefined) return null;
  let root: TextNode;
  try {
    root = JSON.parse(contentJson) as TextNode;
  } catch {
    return null;
  }
  const parts: string[] = [];
  const walk = (n: TextNode): void => {
    if (typeof n.text === "string") parts.push(n.text);
    if (Array.isArray(n.content)) for (const c of n.content) walk(c);
  };
  walk(root);
  const text = parts.join(" ").replace(/\s+/g, " ").trim();
  if (text === "") return "(empty)";
  return text.length > SNIPPET_MAX ? `${text.slice(0, SNIPPET_MAX - 1)}\u2026` : text;
}

/** The blocks a person can look at for one note, decisions first. Capped so a huge note stays light. */
export function blockChanges(results: readonly BlockDiffResult[]): BlockChange[] {
  const decisions: BlockChange[] = [];
  const fromSource: BlockChange[] = [];
  for (const r of results) {
    const yours = blockText(r.mine?.content);
    const source = blockText(r.theirs?.content);
    switch (r.classification) {
      case "conflict":
        decisions.push({ blockId: r.blockId, kind: "decision", label: "Changed in both places", yours, source });
        break;
      case "source_deleted":
        decisions.push({ blockId: r.blockId, kind: "decision", label: "Removed in the source", yours, source: null });
        break;
      case "mine_deleted_theirs_edited":
        decisions.push({ blockId: r.blockId, kind: "decision", label: "You removed it, the source changed it", yours: null, source });
        break;
      case "pulled_theirs":
        fromSource.push({ blockId: r.blockId, kind: "from_source", label: "Changed in the source", yours, source });
        break;
      case "added":
        if (r.theirs !== undefined) fromSource.push({ blockId: r.blockId, kind: "from_source", label: "New in the source", yours: null, source });
        break;
      default:
        break; // kept_mine and unchanged: nothing to show
    }
  }
  return [...decisions, ...fromSource].slice(0, CHANGES_MAX);
}

const q = (s: string): string => `\u201c${s}\u201d`;

/** One line per title, tags or properties change the apply step would make, or ask about. */
export function detailLines(d: DetailsDecision, theirs: NoteDetails, mine: NoteDetails): string[] {
  const lines: string[] = [];
  const field = (label: string, verb: string, action: DetailsDecision["title"], yours: string, source: string): void => {
    if (action === "take_theirs") lines.push(`${label} ${verb} to ${source === "" ? "(empty)" : q(source)}.`);
    else if (action === "decide") lines.push(`${label} differs: yours ${yours === "" ? "(empty)" : q(yours)}, the source ${source === "" ? "(empty)" : q(source)}.`);
  };
  field("Title", "changes", d.title, mine.title, theirs.title);
  field("Tags", "change", d.tags, mine.tags ?? "", theirs.tags ?? "");
  if (d.frontmatter === "take_theirs") lines.push("Note properties change.");
  else if (d.frontmatter === "decide") lines.push("Note properties differ from the source.");
  return lines;
}

/** True when this note needs the person's one choice (a block or a detail), T2.6. */
export function needsDecision(d: Pick<NoteDiff, "summary" | "details">): boolean {
  return d.summary.status === "needs_review" || detailsNeedDecision(d.details);
}

// ── Grouping for the Updates dialog ─────────────────────────────────────────────────────────────

export interface DialogGroups {
  /** Updated in the source (applies cleanly). */
  updated: NoteDiff[];
  /** Changed in both places, no overlap (applies cleanly, your edits kept). */
  both: NoteDiff[];
  /** Needs your decision. */
  decide: NoteDiff[];
  /** Only the title, tags or properties changed. */
  details: NoteDiff[];
  added: { copyId: string; title: string }[];
  removed: { noteId: string; title: string }[];
  moved: { noteId: string; title: string }[];
  /** Notes "Apply safe updates" would take. */
  safeCount: number;
  /** Some note has no stored base, so its first check shows every difference. */
  noBase: boolean;
  /** True when nothing at all is listed. */
  empty: boolean;
}

/**
 * Sorts one clone root's loaded diffs, plus its new, removed and moved notes from the last plan,
 * into the dialog's groups. Notes whose diff came out as "unchanged" or "copy_only" are not listed
 * (nothing to update). `titleOf` gives a local note's title.
 */
export function groupForDialog(
  rootId: string,
  diffs: readonly NoteDiff[],
  plan: FollowCheckPlan | null,
  rows: readonly LoadedFollowRow[],
  addedTitles: Readonly<Record<string, string>>,
  titleOf: (noteId: string) => string
): DialogGroups {
  const rowByNote = new Map(rows.map((r) => [r.noteId, r]));
  const rowByCopy = new Map(rows.map((r) => [r.sourceNoteId, r]));
  const inRoot = (noteId: string): boolean => rowByNote.get(noteId)?.cloneRootId === rootId;

  const g: DialogGroups = { updated: [], both: [], decide: [], details: [], added: [], removed: [], moved: [], safeCount: 0, noBase: false, empty: true };
  for (const d of diffs) {
    if (!inRoot(d.noteId)) continue;
    if (d.noBase) g.noBase = true;
    if (needsDecision(d)) {
      g.decide.push(d); // also a title or tags difference that cannot be told apart from a conflict
      continue;
    }
    switch (d.summary.status) {
      case "source_only": g.updated.push(d); break;
      case "both_mergeable": g.both.push(d); break;
      case "details_only": g.details.push(d); break;
      default: break;
    }
    if (d.safe) g.safeCount++;
  }
  for (const sp of plan?.shares ?? []) {
    for (const id of sp.removed) if (inRoot(id)) g.removed.push({ noteId: id, title: titleOf(id) });
    for (const id of sp.moved) if (inRoot(id)) g.moved.push({ noteId: id, title: titleOf(id) });
    for (const copyId of sp.added) {
      const anchor = rowByCopy.get(sp.addedAnchor[copyId]);
      if (anchor && anchor.cloneRootId === rootId) g.added.push({ copyId, title: addedTitles[copyId] ?? "Untitled" });
    }
  }
  g.empty = !(g.updated.length || g.both.length || g.decide.length || g.details.length || g.added.length || g.removed.length || g.moved.length);
  return g;
}

/**
 * Which clone root "Show updates from sources" opens: the open note's own root when it is
 * followed, else the first root with updates, else the first followed root. null = nothing followed.
 */
export function pickFollowRoot(
  activeNoteId: string | null,
  rows: readonly Pick<LoadedFollowRow, "noteId" | "cloneRootId" | "state">[],
  views: ReadonlyMap<string, Pick<RootView, "updates">>
): string | null {
  const own = activeNoteId ? rows.find((r) => r.noteId === activeNoteId && r.state !== "stopped") : undefined;
  if (own && views.has(own.cloneRootId)) return own.cloneRootId;
  const roots = [...views.keys()];
  return roots.find((id) => (views.get(id)?.updates ?? 0) > 0) ?? roots[0] ?? null;
}
