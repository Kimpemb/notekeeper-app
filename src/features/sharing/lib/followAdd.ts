// src/features/sharing/lib/followAdd.ts
//
// Tier 2 (T2.7a): LIVE half of "Add N new notes". Creates clone notes for copies the author added
// since the clone was made. Never import this file from a test. Spec section 4.5.
//
// Per note, in this order: createNote under the clone of its parent (appended at the end), set the
// fork columns, write the follow row (base = what was written), then the same follow-ups the clone
// writer runs. Nothing the person already has is touched: only new notes are created, so there is
// no backup and no lock to take. If a note cannot be completed it is moved to the trash again and
// nothing under it is created, so a half-made note never stays behind and the next check offers it
// again. A new note whose parent is gone is skipped and reported.
//
// The new write path is its own file: cloneLive.ts and the publish engine are not edited.

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { nudgeIndexer } from "@/features/ai/lib/indexer";
import { createNote, trashNote } from "@/features/notes/db/queries";
import { generatePlaintextLive } from "@/features/sync/lib/reconcileDryRun";
import { collectSourceBlockIds } from "@/features/sharing/lib/copyContent";
import type { CloneSourceNote } from "@/features/sharing/lib/cloneCore";
import { insertCloneFollow } from "@/features/sharing/lib/cloneFollow";
import { planAddNotes } from "@/features/sharing/lib/followAddCore";
import { loadDismissedCopyIds, loadFollowRows } from "@/features/sharing/lib/followLive";
import { afterWrite, refreshStore } from "@/features/sharing/lib/followApply";
import type { AddOutcomeText } from "@/features/sharing/lib/followText";

const PAGE = 50; // same page size as the clone loader
const CHUNK = 400;

export interface AddTarget {
  shareRootId: string;
  /** Copy ids of the new notes, as the last check listed them. */
  copyIds: string[];
}

export type AddResult = { ok: true; outcome: AddOutcomeText } | { ok: false };

/** Fetches the new copies (content included). A failure stops the whole run: nothing is written. */
async function fetchNewCopies(shareRootId: string, ids: string[]): Promise<CloneSourceNote[] | null> {
  const out: CloneSourceNote[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const res = await supabase
      .from("notes")
      .select("id, title, content, parent_id, sort_order, tags, frontmatter, revision, owner_id")
      .in("id", ids.slice(i, i + PAGE))
      .eq("share_root_id", shareRootId)
      .is("deleted_at", null);
    if (res.error) {
      console.warn("[follow] fetching new notes failed:", classifyError(res.error, "load").kind);
      return null;
    }
    for (const r of (res.data ?? []) as Array<Record<string, unknown>>) {
      out.push({
        id: String(r.id),
        title: typeof r.title === "string" ? r.title : "",
        content: typeof r.content === "string" ? r.content : "{}",
        parent_id: typeof r.parent_id === "string" ? r.parent_id : null,
        sort_order: typeof r.sort_order === "number" ? r.sort_order : 0,
        tags: typeof r.tags === "string" ? r.tags : null,
        frontmatter: typeof r.frontmatter === "string" ? r.frontmatter : null,
        revision: typeof r.revision === "number" ? r.revision : null,
        owner_id: String(r.owner_id),
      });
    }
  }
  return out;
}

/** Block ids among `ids` that already exist in this vault: the block index and the revision snapshots. */
async function findTakenBlockIds(ids: string[]): Promise<Set<string>> {
  const db = await getDb();
  const taken = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    const a = await db.select<{ block_id: string }[]>(`SELECT block_id FROM note_blocks WHERE block_id IN (${marks})`, part);
    for (const r of a) taken.add(r.block_id);
    const b = await db.select<{ block_id: string }[]>(`SELECT DISTINCT block_id FROM block_revision_snapshots WHERE block_id IN (${marks})`, part);
    for (const r of b) taken.add(r.block_id);
  }
  return taken;
}

/** Adds the new upstream notes of the given shares. Never throws. */
export async function addNewNotes(targets: AddTarget[]): Promise<AddResult> {
  const outcome: AddOutcomeText = { added: 0, skippedNoParent: 0, failed: 0 };
  let touched = false;
  try {
    const db = await getDb();
    for (const t of targets) {
      // Notes the person trashed or deleted since the check are never brought back.
      const dismissed = await loadDismissedCopyIds();
      const wanted = t.copyIds.filter((id) => !dismissed.has(id));
      if (wanted.length === 0) continue;
      const notes = await fetchNewCopies(t.shareRootId, wanted);
      if (notes === null) return { ok: false };
      if (notes.length === 0) continue; // all gone since the check: the next check reports what is left

      const ids = new Set<string>();
      for (const n of notes) {
        try {
          for (const id of collectSourceBlockIds(n.content)) ids.add(id);
        } catch {
          // planAddNotes reports it
        }
      }
      const taken = await findTakenBlockIds([...ids]);
      const rows = await loadFollowRows(); // fresh, so a parent trashed since the check is not found
      const plan = planAddNotes({
        notes,
        rows: rows.map((r) => ({ noteId: r.noteId, sourceNoteId: r.sourceNoteId, cloneRootId: r.cloneRootId, state: r.state })),
        takenBlockIds: taken,
        newNoteId: () => crypto.randomUUID(),
        newBlockId: () => crypto.randomUUID(),
      });
      outcome.skippedNoParent += plan.skipped.filter((s) => s.reason === "no_parent").length;
      outcome.failed += plan.skipped.filter((s) => s.reason === "bad_content").length;

      const failedIds = new Set<string>();
      for (const n of plan.adds) {
        if (failedIds.has(n.parentNewId as string)) {
          failedIds.add(n.newId); // its parent could not be made, so it has nowhere to go
          outcome.skippedNoParent++;
          continue;
        }
        try {
          await createNote({
            id: n.newId,
            title: n.title,
            content: n.content,
            plaintext: generatePlaintextLive(n.content) ?? "",
            tags: n.tags,
            frontmatter: n.frontmatter,
            parent_id: n.parentNewId,
          });
        } catch (err) {
          console.warn("[follow] adding a new note failed:", n.sourceId, err);
          failedIds.add(n.newId);
          outcome.failed++;
          continue;
        }
        touched = true;
        try {
          await db.execute(`UPDATE notes SET forked_from_note_id = $1, forked_from_owner_id = $2, fork_base_revision = $3 WHERE id = $4`, [
            n.forkedFromNoteId,
            n.forkedFromOwnerId,
            n.forkBaseRevision,
            n.newId,
          ]);
          await insertCloneFollow(db, n, { cloneRootId: n.cloneRootId, regenerated: n.regenerated, shareRootId: t.shareRootId });
        } catch (err) {
          // A note without its fork columns and follow row would be offered again as new and
          // duplicated. Put it back in the trash (it is brand new and has nothing under it yet).
          console.warn("[follow] could not finish a new note, trashing it:", n.newId, err);
          try {
            await trashNote(n.newId);
          } catch (e) {
            console.warn("[follow] cleanup failed:", n.newId, e);
          }
          failedIds.add(n.newId);
          outcome.failed++;
          continue;
        }
        await afterWrite(n.newId, n.title, n.content);
        outcome.added++;
      }
    }
  } catch (err) {
    console.warn("[follow] adding new notes failed:", err);
    if (touched) await refreshStore();
    return { ok: false };
  }

  if (touched) {
    await refreshStore();
    if (useAIStore.getState().enabled) nudgeIndexer();
  }
  return { ok: true, outcome };
}
