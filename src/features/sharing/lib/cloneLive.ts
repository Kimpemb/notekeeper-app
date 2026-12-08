// src/features/sharing/lib/cloneLive.ts
//
// M7: LIVE half of "Clone to my vault". Reads the shared notes to clone (paged, in memory), checks
// which block ids the reader's vault already has, plans (cloneCore.ts), then writes the clone as
// ordinary local notes. The ordinary push then syncs them like any note of the reader's own.
// Never import this file from a test.
//
// Write sequence per note matches the publish writer: createNote, fork columns, block snapshot,
// backlinks, and the block index only when AI is on. A failure part-way moves what was created
// to the trash.

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { nudgeIndexer } from "@/features/ai/lib/indexer";
import {
  createNote,
  syncNoteBlocks,
  syncBacklinks,
  extractNoteLinkIdsFromJson,
  getAllNotes,
  getTrashedNotes,
  trashNote,
} from "@/features/notes/db/queries";
import { writeBlockRevisionSnapshot } from "@/features/notes/lib/blockRevisioning";
import { generatePlaintextLive } from "@/features/sync/lib/reconcileDryRun";
import { classifyError } from "@/features/sync/lib/classifyError";
import {
  collectCloneBlockIds,
  planClone,
  type CloneNotePlan,
  type CloneSourceNote,
} from "@/features/sharing/lib/cloneCore";
import { insertCloneFollow } from "@/features/sharing/lib/cloneFollow";

const PAGE = 50;

export type CloneFailure = { ok: false; reason: "no_access" | "incomplete" | "too_many_notes" | "bad_content" | "error"; offline?: boolean };

export interface ClonePrepared {
  ok: true;
  notes: CloneNotePlan[];
  regenerated: boolean;
  rootNewId: string;
  /** The shared copy's share root, kept so the clone's follow rows know which share to check. */
  shareRootId: string;
}

/** Fetches the notes (paged) and returns the plan. Writes nothing. Never throws. */
export async function prepareClone(args: {
  shareRootId: string;
  /** Ids to clone: the note and everything under it, from the viewer's tree. */
  ids: string[];
  rootId: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<ClonePrepared | CloneFailure> {
  try {
    const rows: CloneSourceNote[] = [];
    for (let i = 0; i < args.ids.length; i += PAGE) {
      const part = args.ids.slice(i, i + PAGE);
      const res = await supabase
        .from("notes")
        .select("id, title, content, parent_id, sort_order, tags, frontmatter, revision, owner_id")
        .in("id", part)
        .eq("share_root_id", args.shareRootId)
        .is("deleted_at", null);
      if (res.error) {
        return { ok: false, reason: "error", offline: classifyError(res.error, "load").kind === "offline" };
      }
      for (const r of (res.data ?? []) as Array<Record<string, unknown>>) {
        rows.push({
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
      args.onProgress?.(Math.min(i + PAGE, args.ids.length), args.ids.length);
    }
    if (rows.length === 0) return { ok: false, reason: "no_access" };
    if (rows.length !== args.ids.length || !rows.some((r) => r.id === args.rootId)) {
      return { ok: false, reason: "incomplete" };
    }

    const taken = await findTakenBlockIds(collectCloneBlockIds(rows));
    const plan = planClone({
      rootId: args.rootId,
      notes: rows,
      takenBlockIds: taken,
      newNoteId: () => crypto.randomUUID(),
      newBlockId: () => crypto.randomUUID(),
    });
    if (!plan.ok) {
      return { ok: false, reason: plan.reason === "root_missing" ? "incomplete" : plan.reason };
    }
    return { ok: true, notes: plan.notes, regenerated: plan.regenerated, rootNewId: plan.rootNewId, shareRootId: args.shareRootId };
  } catch (err) {
    console.warn("[clone] prepare failed:", err);
    return { ok: false, reason: "error", offline: classifyError(err, "load").kind === "offline" };
  }
}

/** Block ids that already exist in this vault: the block index and the revision snapshots. */
async function findTakenBlockIds(ids: string[]): Promise<Set<string>> {
  const db = await getDb();
  const taken = new Set<string>();
  const CHUNK = 400;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const marks = part.map((_, k) => `$${k + 1}`).join(",");
    const a = await db.select<{ block_id: string }[]>(
      `SELECT block_id FROM note_blocks WHERE block_id IN (${marks})`,
      part
    );
    for (const r of a) taken.add(r.block_id);
    const b = await db.select<{ block_id: string }[]>(
      `SELECT DISTINCT block_id FROM block_revision_snapshots WHERE block_id IN (${marks})`,
      part
    );
    for (const r of b) taken.add(r.block_id);
  }
  return taken;
}

async function afterWrite(noteId: string, title: string, content: string): Promise<void> {
  try {
    await writeBlockRevisionSnapshot(noteId, content);
  } catch (err) {
    console.warn("[clone] block snapshot failed:", noteId, err);
  }
  try {
    await syncBacklinks(noteId, extractNoteLinkIdsFromJson(content));
  } catch (err) {
    console.warn("[clone] backlinks failed:", noteId, err);
  }
  if (useAIStore.getState().enabled) {
    try {
      await syncNoteBlocks(noteId, content, "note", title);
    } catch (err) {
      console.warn("[clone] embedding enqueue failed:", noteId, err);
    }
  }
}

/** Writes the clone into the local vault. Never throws. */
export async function writeClone(
  plan: ClonePrepared
): Promise<{ ok: true; count: number; rootId: string } | { ok: false }> {
  const created: string[] = [];
  try {
    const db = await getDb();
    for (const n of plan.notes) {
      await createNote({
        id: n.newId,
        title: n.title,
        content: n.content,
        plaintext: generatePlaintextLive(n.content) ?? "",
        tags: n.tags,
        frontmatter: n.frontmatter,
        parent_id: n.parentNewId,
        ...(n.sortOrder === null ? {} : { sort_order: n.sortOrder }),
      });
      created.push(n.newId);
      await db.execute(
        `UPDATE notes SET forked_from_note_id = $1, forked_from_owner_id = $2, fork_base_revision = $3 WHERE id = $4`,
        [n.forkedFromNoteId, n.forkedFromOwnerId, n.forkBaseRevision, n.newId]
      );
      await insertCloneFollow(db, n, { cloneRootId: plan.rootNewId, regenerated: plan.regenerated, shareRootId: plan.shareRootId });
      await afterWrite(n.newId, n.title, n.content);
    }
    await refreshStore();
    if (useAIStore.getState().enabled) nudgeIndexer();
    return { ok: true, count: plan.notes.length, rootId: plan.rootNewId };
  } catch (err) {
    console.warn("[clone] write failed:", err);
    if (created.length > 0) {
      try {
        await trashNote(created[0]); // the root: trashes everything under it
      } catch (e) {
        console.warn("[clone] cleanup failed:", e);
      }
      await refreshStore();
    }
    return { ok: false };
  }
}

async function refreshStore(): Promise<void> {
  try {
    const [notes, trashedNotes] = await Promise.all([getAllNotes(), getTrashedNotes()]);
    useNoteStore.setState({ notes, trashedNotes });
  } catch (err) {
    console.warn("[clone] store refresh failed:", err);
  }
}

/** Opens the cloned root in a tab and closes the "Shared with me" view. */
export function openClone(rootId: string): void {
  const ui = useUIStore.getState();
  ui.openTab(rootId);
  ui.closeShared();
}
