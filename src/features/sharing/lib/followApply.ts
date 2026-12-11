// src/features/sharing/lib/followApply.ts
//
// Tier 2 (T2.5): LIVE half of "Apply safe updates". The first Tier 2 code that WRITES the
// cloner's notes. Never import this file from a test. Spec section 4.9.
//
// Per note, in this order: skip if locked, take the "reconcile" lock, re-read the clone under the
// lock, decide (pure: followApplyCore), and for a note that will change: skip it if it is open,
// take a backup ("follow" kind, restorable from Settings, Sync, Sync backups), write only the
// fields that change, run the same follow-ups the clone writer runs, and only THEN move the base
// up. A failure part-way leaves every other note consistent: applied notes are rebased, the rest
// are untouched. Nothing here touches the sync review queue, and the ordinary push syncs the
// written notes like any edit.
//
// A note that needs a decision and has no choice is never written and never rebased. With a choice
// (T2.6, "keep_mine" or "take_source") it goes through the same lock, open-tab skip, backup, write
// and rebase as any other note.

import { getDb } from "@/features/notes/db/client";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { nudgeIndexer } from "@/features/ai/lib/indexer";
import {
  extractNoteLinkIdsFromJson,
  getAllNotes,
  getTrashedNotes,
  syncBacklinks,
  syncNoteBlocks,
  updateNote,
  type UpdateNoteInput,
} from "@/features/notes/db/queries";
import { writeBlockRevisionSnapshot } from "@/features/notes/lib/blockRevisioning";
import { pendingSaveCount } from "@/features/editor/lib/pendingSaves";
import { generatePlaintextLive } from "@/features/sync/lib/reconcileDryRun";
import { tryLockNote } from "@/features/sync/lib/noteLock";
import { isNoteOpen } from "@/features/sync/lib/pullFromHostedSync";
import { writeBackup } from "@/features/sync/lib/reconcileStore";
import { rewriteForCopy } from "@/features/sharing/lib/copyContent";
import { buildCopyToCloneMap } from "@/features/sharing/lib/followCore";
import { referencesAny } from "@/features/sharing/lib/followAddCore";
import { fetchCopies, loadBases, loadFollowRows } from "@/features/sharing/lib/followLive";
import { planApplyNote, type FollowChoice } from "@/features/sharing/lib/followApplyCore";
import { rebaseFollow } from "@/features/sharing/lib/followRebase";
import type { FollowOutcomeText } from "@/features/sharing/lib/followText";

export interface ApplyTarget {
  shareRootId: string;
  /** Clone note ids the last check flagged as changed in this share. */
  noteIds: string[];
  /** T2.6: the person's one choice for a note that needs a decision, by clone note id. */
  choices?: Record<string, FollowChoice>;
  /**
   * T2.6b: only move the base up for notes with nothing to apply. A note that would need a write
   * or a decision under the fresh data is left alone and not counted. Never writes a note.
   */
  onlyRebase?: boolean;
  /**
   * T2.7a: copy ids of new upstream notes that have not been added yet. A source text that links to
   * one of them is held back (not written, not rebased): without a clone to point at, the link would
   * be dropped and the base moved up, and it would never come back. Add the new notes first.
   */
  pendingNewCopyIds?: string[];
}

export type ApplyResult = { ok: true; outcome: FollowOutcomeText } | { ok: false };

interface LocalRow {
  id: string;
  title: string;
  content: string;
  tags: string | null;
  frontmatter: string | null;
  parent_id: string | null;
  sort_order: number | null;
}

/** Best-effort follow-ups after a clone note's content is written. Never throws. Same as the clone writer. */
export async function afterWrite(noteId: string, title: string, content: string): Promise<void> {
  try {
    await writeBlockRevisionSnapshot(noteId, content);
  } catch (err) {
    console.warn("[follow] block snapshot failed:", noteId, err);
  }
  try {
    await syncBacklinks(noteId, extractNoteLinkIdsFromJson(content));
  } catch (err) {
    console.warn("[follow] backlinks failed:", noteId, err);
  }
  if (useAIStore.getState().enabled) {
    try {
      await syncNoteBlocks(noteId, content, "note", title);
    } catch (err) {
      console.warn("[follow] embedding enqueue failed:", noteId, err);
    }
  }
}

/** Applies every safe update among the notes the last check flagged. Never throws. */
export async function applySafeUpdates(targets: ApplyTarget[]): Promise<ApplyResult> {
  const outcome = { updated: 0, skippedOpen: 0, skippedBusy: 0, mergeFailed: 0, needsReview: 0, writeFailed: 0, keptMine: 0, waitingForNew: 0 };
  let touched = false;
  try {
    const db = await getDb();
    const rows = await loadFollowRows();
    const rowByNote = new Map(rows.map((r) => [r.noteId, r]));
    const noteIdMap = buildCopyToCloneMap(rows);

    for (const t of targets) {
      const wanted = t.noteIds.map((id) => rowByNote.get(id)).filter((r) => r !== undefined && r.state === "following");
      if (wanted.length === 0) continue;
      const fetched = await fetchCopies(t.shareRootId, wanted.map((r) => r!.sourceNoteId));
      if (!fetched.ok) return { ok: false };
      const bases = await loadBases(wanted.map((r) => r!.noteId));
      const pending = new Set(t.pendingNewCopyIds ?? []);

      for (const r of wanted) {
        if (!r) continue;
        const copy = fetched.copies.get(r.sourceNoteId);
        if (!copy) continue; // gone since the check: the next check reports it
        if (referencesAny(copy.content, pending)) {
          if (!t.onlyRebase) outcome.waitingForNew++; // add the new notes first, then this one updates
          continue;
        }

        let theirsContent: string;
        try {
          theirsContent = rewriteForCopy(copy.content, { noteIdMap, blockIdMap: new Map<string, string>() }).content;
        } catch {
          outcome.mergeFailed++; // unreadable copy: left as it was, not guessed
          continue;
        }

        if (pendingSaveCount(r.noteId) > 0) {
          outcome.skippedBusy++;
          continue;
        }
        const release = tryLockNote(r.noteId, "reconcile");
        if (!release) {
          outcome.skippedBusy++;
          continue;
        }
        try {
          // Read the clone under the lock, so the decision is made on what is saved right now.
          const rowsNow = await db.select<LocalRow[]>(
            `SELECT id, title, content, tags, frontmatter, parent_id, sort_order FROM notes WHERE id = $1 AND deleted_at IS NULL`,
            [r.noteId]
          );
          const local = rowsNow[0];
          if (!local) continue;

          const b = bases.get(r.noteId);
          const hasBase = r.baseCopyRevision !== null && b?.base_content != null;
          const plan = await planApplyNote({
            base: hasBase
              ? { content: b!.base_content as string, details: { title: b?.base_title ?? "", tags: b?.base_tags ?? null, frontmatter: b?.base_frontmatter ?? null } }
              : null,
            theirs: { content: theirsContent, details: { title: copy.title, tags: copy.tags, frontmatter: copy.frontmatter }, revision: copy.revision, parentId: copy.parent_id },
            mine: { content: local.content, details: { title: local.title, tags: local.tags, frontmatter: local.frontmatter } },
          }, t.choices?.[r.noteId]);

          if (t.onlyRebase && plan.kind !== "rebase_only") continue;
          if (plan.kind === "needs_decision") {
            outcome.needsReview++;
            continue;
          }
          if (plan.kind === "merge_failed") {
            outcome.mergeFailed++;
            continue;
          }
          if (plan.kind === "rebase_only") {
            if (plan.base) {
              await rebaseFollow(db, r.noteId, plan.base, null);
              if (plan.decided) outcome.keptMine++;
            } else if (plan.decided) {
              outcome.needsReview++; // no revision to record: the decision cannot be remembered yet
            }
            continue;
          }

          // plan.kind === "write"
          if (isNoteOpen(r.noteId)) {
            outcome.skippedOpen++; // never write to a note that is open in an editor
            continue;
          }
          try {
            await writeBackup(db, {
              noteId: r.noteId,
              kind: "follow",
              hostedRevision: copy.revision,
              mineTitle: local.title,
              mineContent: local.content,
              theirsTitle: copy.title,
              theirsContent,
              mineMeta: { parentId: local.parent_id, sortOrder: local.sort_order, tags: local.tags, frontmatter: local.frontmatter },
            });
          } catch (err) {
            console.warn("[follow] backup failed, note left as it was:", r.noteId, err); // no backup, no write
            outcome.writeFailed++;
            continue;
          }

          const input: UpdateNoteInput = {};
          if (plan.content !== undefined) {
            input.content = plan.content;
            input.plaintext = generatePlaintextLive(plan.content) ?? "";
          }
          if (plan.details.title !== undefined) input.title = plan.details.title;
          if ("tags" in plan.details) input.tags = plan.details.tags ?? null;
          if ("frontmatter" in plan.details) input.frontmatter = plan.details.frontmatter ?? null;

          try {
            await updateNote(r.noteId, input);
          } catch (err) {
            console.warn("[follow] write failed, note left as it was:", r.noteId, err);
            outcome.writeFailed++;
            continue;
          }
          touched = true;
          outcome.updated++;
          if (plan.content !== undefined) await afterWrite(r.noteId, input.title ?? local.title, plan.content);
          // The base moves up only after the write. If this fails, the next check sees the clone
          // already holds the upstream text (a converged edit) and moves the base then.
          if (plan.base) {
            try {
              await rebaseFollow(db, r.noteId, plan.base, Date.now());
            } catch (err) {
              console.warn("[follow] rebase failed:", r.noteId, err);
            }
          }
        } finally {
          release();
        }
      }
    }
  } catch (err) {
    console.warn("[follow] apply failed:", err);
    if (touched) await refreshStore();
    return { ok: false };
  }

  if (touched) {
    await refreshStore();
    if (useAIStore.getState().enabled) nudgeIndexer();
  }
  return { ok: true, outcome };
}

export async function refreshStore(): Promise<void> {
  try {
    const [notes, trashedNotes] = await Promise.all([getAllNotes(), getTrashedNotes()]);
    useNoteStore.setState({ notes, trashedNotes });
  } catch (err) {
    console.warn("[follow] store refresh failed:", err);
  }
}
