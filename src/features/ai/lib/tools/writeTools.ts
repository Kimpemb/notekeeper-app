// src/features/ai/lib/tools/writeTools.ts
//
// Write tool executors — called ONLY after user confirmation via the
// confirmation gate. Never called directly from the model response handler.
//
// Design: markdown round-trip for all note mutations.
//   Read:  prosemirrorBodyToMarkdown(note.content)  → markdown string
//   Edit:  text-level append / insert / replace in markdown space
//   Write: markdownToDoc(edited markdown) → TipTap JSON → updateNote
//
// This keeps the representation consistent with what executeGetNote and
// executeGetCurrentNote return to the model, so replaceInNote's old_content
// can exact-match what the model was shown.

import { getNoteById as dbGetNoteById, createNote as dbCreateNote, updateNote } from "@/features/notes/db/queries";
import { isAIHidden } from "@/features/notes/lib/aiHidden";

// Hidden notepads look exactly like missing notes to every write tool.
async function getNoteById(id: string) {
  const note = await dbGetNoteById(id);
  return isAIHidden(note) ? null : note;
}
import {
  createEvent,
  deleteEvent,
  getEvent,
  updateEvent,
  getEventsForDateRange,
  type CalendarEventInput,
  type CalendarEvent,
} from "@/features/calendar/db/calendarQueries";
import {
  getGoal,
  updateGoal as dbUpdateGoal,
  createGoal as dbCreateGoal,
  createMilestone as dbCreateMilestone,
  deleteGoal as dbDeleteGoal,
  getMilestonesForGoal,
  getGoalLinks,
  addGoalLink,
  removeGoalLink,
  type GoalInput,
  type MilestoneInput,
  type GoalLink,
  type GoalLinkSourceType,
} from "@/features/goals/db/goalQueries";
import {
  createCoverableUnits as dbCreateCoverableUnits,
  deleteCoverableUnitsByIds as dbDeleteCoverableUnitsByIds,
  type CoverableUnitCreateInput,
} from "@/features/scheduler/db/coverageQueries";
import {
  packUnitsIntoSessionsSorted,
  type CoverableUnitInput as PackerUnitInput,
  type SessionCapacityInput as PackerSessionInput,
} from "@/features/scheduler/lib/coveragePacker";
 
import { markdownToDoc }             from "@/features/ai/lib/save/parseMarkdown";
import {
  createThoughtNodeRow,
  deleteThoughtNodeRow,
  updateThoughtNodeStateRow,
  createThoughtEdgeRow,
  deleteThoughtEdgeRow,
  findThoughtNodeBySummary,
  findThoughtEdge,
  type ThoughtNodeType,
  type ThoughtNodeState,
  type ThoughtEdgeRelation,
} from "@/features/graph/db/thoughtGraphQueries";
import { resolveActiveThoughtGraphId, resolveNoteIdPrefix } from "./readTools";
import { assembleRewrite } from "./rewriteNote";
import { fingerprintDoc, compareFingerprints } from "./noteFidelity";
import { contentSignature, NOTE_EDIT_TOOLS } from "./autoApply";
// ─── Block-ID backfill for tool-generated nodes ──────────────────────────────
//
// Write-tool operations never pass through a mounted TipTap editor, so the
// BlockIdExtension appendTransaction plugin (which normally stamps a fresh
// blockId onto any indexable node missing one) never runs for content that
// markdownToDoc() produces here. Without this, every node an AI write inserts
// or replaces persists with blockId: null — permanently, unless the user later
// happens to edit that exact node inside the editor.
//
// Mirrors BlockIdExtension's TARGET_TYPES. TODO: extract to a single shared
// constant once BlockIdExtension.ts and this file can share an import without
// pulling ProseMirror/TipTap into the tool-execution bundle.
const BACKFILL_TARGET_TYPES = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "taskItem",
  "codeBlock",
  "blockquote",
  "table",
  "toggle",
]);

/**
 * Recursively stamp a fresh blockId onto any node of a target type that is
 * missing one. Mutates the nodes in place — safe because these nodes were
 * just produced by markdownToDoc() for this call and aren't shared elsewhere.
 */
function backfillBlockIds(nodes: unknown[]): void {
  for (const node of nodes) {
    const n = node as Record<string, unknown>;
    if (typeof n.type === "string" && BACKFILL_TARGET_TYPES.has(n.type)) {
      const attrs = (n.attrs ?? {}) as Record<string, unknown>;
      if (!attrs.blockId) {
        n.attrs = { ...attrs, blockId: crypto.randomUUID() };
      }
    }
    if (Array.isArray(n.content)) {
      backfillBlockIds(n.content as unknown[]);
    }
  }
}

// ─── Store refresh helpers ────────────────────────────────────────────────────

async function refreshNoteInStore(noteId: string): Promise<void> {
  try {
    const { useNoteStore } = await import("@/features/notes/store/useNoteStore");
    await useNoteStore.getState().refreshNote(noteId);
  } catch { /* non-fatal */ }
}

// refreshNotesListInStore was removed — it called loadNotes()/getAllNotesMeta(),
// which omits `content` and blanks every open editor when the result replaces
// the store's notes array. Use addNoteToStore/removeNoteFromStore for in-memory
// patches instead (see executeCreateNote / undoCreateNote below).

// ─── Result types ─────────────────────────────────────────────────────────────

export interface WriteToolResult {
  success:              boolean;
  error?:               string;
  noteId?:              string;
  noteTitle?:           string;
  undoData?:            unknown;        // tool-specific, opaque to the gate
  insertedViaFallback?: boolean;        // true when insertInNote fell back to append
  conflicts?:           CalendarConflict[];
  createdEvents?:       { id: string; title: string; date: string; time: string | null }[];
  coverageAssignments?: { eventId: string; unitTitles: string[] }[];
  unassignedUnitTitles?: string[];  // units the packer couldn't fit anywhere — surfaced, not dropped (§8.2)
  resultNote?:          string;     // plain-language detail the model should relay (e.g. what a rewrite kept)
}

export interface CalendarConflict {
  date:          string;
  time:          string | null;
  existingTitle: string;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

 

/**
 * Convert a markdown string back to TipTap JSON + plaintext.
 * markdownToDoc returns { type: "doc", content: [...] }.
 */
function markdownToNoteContent(md: string): { contentJson: string; plaintext: string } {
  const doc = markdownToDoc(md) as { type: string; content?: unknown[] }
  // createNote's initial content is written straight to the DB and never
  // passes through a mounted editor, so BlockIdExtension's appendTransaction
  // plugin never runs on it — every node would persist with blockId: null
  // forever, exactly as already guarded against for appendToNote/insertInNote/
  // replaceInNote's NEW content. createNote was missing that same guard for
  // a note's INITIAL content, which is why AI-created notes were completely
  // untargetable by every block-based write tool from the moment they existed.
  if (Array.isArray(doc.content)) {
    backfillBlockIds(doc.content)
  }
  const contentJson = JSON.stringify(doc)
  const plaintext   = extractPlaintext(doc)
  return { contentJson, plaintext }
}

/** Naive plaintext extractor — mirrors what the note store does for indexing. */
function extractPlaintext(doc: unknown): string {
  const lines: string[] = [];
  function walk(node: Record<string, unknown>) {
    if (node.type === "text" && typeof node.text === "string") {
      lines.push(node.text);
    }
    if (Array.isArray(node.content)) {
      (node.content as Record<string, unknown>[]).forEach(walk);
    }
  }
  walk(doc as Record<string, unknown>);
  return lines.join(" ").replace(/\s+/g, " ").trim();
}

// ─── appendToNote ─────────────────────────────────────────────────────────────

export interface AppendToNoteInput {
  note_id: string;
  content: string;
  heading?: string;
}

export interface AppendToNoteUndoData {
  noteId:          string;
  originalContent:  string;   // raw TipTap JSON
  originalPlaintext: string;
}

export async function executeAppendToNote(
  input: AppendToNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";

    // Parse existing doc to append at JSON level — preserves subpages,
    // backlinks, and other custom nodes that don't survive markdown round-trip.
    let doc: { type: string; content?: unknown[] };
    try {
      doc = note.content ? JSON.parse(note.content) : { type: "doc", content: [] };
    } catch {
      doc = { type: "doc", content: [] };
    }
    if (!Array.isArray(doc.content)) doc.content = [];

    // Build the nodes to append via markdownToDoc (only for the NEW content)
    const newMarkdown = input.heading
      ? `## ${input.heading}\n\n${input.content.trimStart()}`
      : input.content.trimStart();
    const newDoc = markdownToDoc(newMarkdown);
    const newNodes = (newDoc as { content?: unknown[] }).content ?? [];
    backfillBlockIds(newNodes);

    // Append new nodes to the existing doc
    const mergedDoc = { ...doc, content: [...doc.content, ...newNodes] };
    const contentJson = JSON.stringify(mergedDoc);
    const plaintext = extractPlaintext(mergedDoc);

    await updateNote(note.id, { content: contentJson, plaintext });

    // Refresh the store and notify editor
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:    true,
      noteId:     note.id,
      noteTitle:  note.title,
      undoData:   { noteId: note.id, originalContent, originalPlaintext } satisfies AppendToNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoAppendToNote(
  undoData: AppendToNoteUndoData
): Promise<void> {
  await updateNote(undoData.noteId, {
    content:   undoData.originalContent,
    plaintext: undoData.originalPlaintext,
  });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

// ─── insertInNote ─────────────────────────────────────────────────────────────

export interface InsertInNoteInput {
  note_id:        string;
  content:        string;
  after_block_id?: string;
  at_start?:       boolean;  // insert above the first block; wins over after_block_id
}

export interface InsertInNoteUndoData {
  noteId:           string;
  originalContent:  string;   // raw TipTap JSON
  originalPlaintext: string;
}

export async function executeInsertInNote(
  input: InsertInNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";
    let insertedViaFallback = false;

    // Resolution: fallback — append to end if no anchor block_id supplied
    if (!input.at_start && !input.after_block_id) {
      insertedViaFallback = true;
    }

    // Operate at JSON level to preserve custom nodes. Convert only the new
    // content through markdownToDoc, then splice into the existing doc JSON
    // rather than round-tripping the whole doc.
    let doc: { type: string; content?: unknown[] };
    try {
      doc = note.content ? JSON.parse(note.content) : { type: "doc", content: [] };
    } catch {
      doc = { type: "doc", content: [] };
    }
    if (!Array.isArray(doc.content)) doc.content = [];

    const newNodes = ((markdownToDoc(input.content) as { content?: unknown[] }).content ?? []);
    backfillBlockIds(newNodes);

    let mergedDoc: { type: string; content: unknown[] };

    if (input.at_start) {
      mergedDoc = { ...doc, content: [...newNodes, ...doc.content] };
    } else if (insertedViaFallback) {
      // Append to end
      mergedDoc = { ...doc, content: [...doc.content, ...newNodes] };
    } else {
      // Insert immediately after the block matching after_block_id. If the
      // block_id doesn't exist in the note (stale id, model error), this
      // falls back to append and reports found: false — surface that as
      // insertedViaFallback so the confirmation card and model response are
      // honest about what happened, instead of silently appending while
      // claiming a precise insertion.
      const { newDoc, found } = insertNodesAfterBlockId(
        doc as { type: string; content: unknown[] },
        input.after_block_id!,
        newNodes
      );
      mergedDoc = newDoc;
      if (!found) insertedViaFallback = true;
    }

    const contentJson = JSON.stringify(mergedDoc);
    const plaintext   = extractPlaintext(mergedDoc);
    await updateNote(note.id, { content: contentJson, plaintext });

    // Refresh the store and notify editor
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:              true,
      noteId:               note.id,
      noteTitle:            note.title,
      insertedViaFallback,
      undoData:             { noteId: note.id, originalContent, originalPlaintext } satisfies InsertInNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

 

export async function undoInsertInNote(
  undoData: InsertInNoteUndoData
): Promise<void> {
  await updateNote(undoData.noteId, {
    content:   undoData.originalContent,
    plaintext: undoData.originalPlaintext,
  });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

// ─── replaceInNote ────────────────────────────────────────────────────────────

export interface ReplaceInNoteInput {
  note_id:     string;
  block_id:    string;
  new_content: string;
}

export interface ReplaceInNoteUndoData {
  noteId:           string;
  originalContent:  string;   // raw TipTap JSON
  originalPlaintext: string;
}

export async function executeReplaceInNote(
  input: ReplaceInNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";

    let doc: { type: string; content?: unknown[] };
    try {
      doc = note.content ? JSON.parse(note.content) : { type: "doc", content: [] };
    } catch {
      doc = { type: "doc", content: [] };
    }
    if (!Array.isArray(doc.content)) doc.content = [];

    // Find the node by block_id — walk the full tree recursively
    const replacementNodes = (markdownToDoc(input.new_content) as { content?: unknown[] }).content ?? [];
    backfillBlockIds(replacementNodes);
    const { newDoc, found } = replaceNodeByBlockId(
      doc as { type: string; content: unknown[] },
      input.block_id,
      replacementNodes
    );

    if (!found) {
      return {
        success: false,
        error:   `block_not_found: No node with block_id "${input.block_id}" found in note. Call getNote to refresh the node list and try again.`,
      };
    }

    const contentJson = JSON.stringify(newDoc);
    const plaintext   = extractPlaintext(newDoc);

    await updateNote(note.id, { content: contentJson, plaintext });
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:   true,
      noteId:    note.id,
      noteTitle: note.title,
      undoData:  { noteId: note.id, originalContent, originalPlaintext } satisfies ReplaceInNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoReplaceInNote(
  undoData: ReplaceInNoteUndoData
): Promise<void> {
  await updateNote(undoData.noteId, {
    content:   undoData.originalContent,
    plaintext: undoData.originalPlaintext,
  });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

// ─── rewriteNote ──────────────────────────────────────────────────────────────
// Replaces the whole body in ONE write. That matters for version history: the DB
// keeps only the newest 50 versions per note, so a rewrite done as many block
// edits would push the user's real history out of the window.

export interface RewriteNoteInput {
  note_id: string;
  content: string;
}

export interface RewriteNoteUndoData {
  noteId:            string;
  originalContent:   string;
  originalPlaintext: string;
}

async function findNoteByAnyId(id: string) {
  let note = await getNoteById(id);
  if (!note) {
    const full = await resolveNoteIdPrefix(id);
    if (full) note = await getNoteById(full);
  }
  return note && note.deleted_at === null ? note : null;
}

/** Text-and-structure signature of a note (full or short id), or null if it is gone. Used to guard Undo. */
export async function readNoteSignature(anyId: string): Promise<string | null> {
  const note = await findNoteByAnyId(anyId);
  if (!note) return null;
  try {
    return contentSignature(JSON.parse(note.content));
  } catch {
    return `raw:${note.content}`;
  }
}

function pickFields(row: unknown, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (row as Record<string, unknown>)[k] ?? null;
  return out;
}

const EVENT_SIGNATURE_FIELDS = ["title", "date", "time", "duration_mins", "category", "notes"];
const GOAL_SIGNATURE_FIELDS  = ["title", "description", "start_date", "target_date", "colour_state", "category"];

/**
 * A string describing the part of an item an AI write changed, read right after the write and
 * again before Undo. Undo only runs when the two match, so it can never overwrite what the
 * user changed since. null means the item is gone.
 */
export async function readStateSignature(toolName: string, undoData: unknown): Promise<string | null> {
  const d = (undoData ?? {}) as Record<string, unknown>;
  if (NOTE_EDIT_TOOLS.has(toolName)) {
    return typeof d.noteId === "string" ? readNoteSignature(d.noteId) : null;
  }
  switch (toolName) {
    case "createCalendarEvents": {
      const ids = Array.isArray(d.eventIds) ? (d.eventIds as string[]) : [];
      const events = await Promise.all(ids.map((id) => getEvent(id)));
      if (events.every((e) => !e)) return null;
      return JSON.stringify(events.map((e) => (e ? pickFields(e, EVENT_SIGNATURE_FIELDS) : null)));
    }
    case "updateCalendarEvent": {
      const event = typeof d.eventId === "string" ? await getEvent(d.eventId) : null;
      if (!event) return null;
      return JSON.stringify(pickFields(event, Object.keys((d.originalFields ?? {}) as object)));
    }
    case "linkNoteToEvent": {
      const event = typeof d.eventId === "string" ? await getEvent(d.eventId) : null;
      return event ? `linked:${event.linked_note_id ?? ""}` : null;
    }
    case "updateGoal": {
      const goal = typeof d.goalId === "string" ? await getGoal(d.goalId) : null;
      if (!goal) return null;
      return JSON.stringify(pickFields(goal, Object.keys((d.originalFields ?? {}) as object)));
    }
    case "createGoal": {
      const goal = typeof d.goalId === "string" ? await getGoal(d.goalId) : null;
      if (!goal) return null;
      const milestones = await getMilestonesForGoal(goal.id);
      const links      = await getGoalLinks(goal.id);
      return JSON.stringify({
        goal:       pickFields(goal, GOAL_SIGNATURE_FIELDS),
        milestones: milestones.map((m) => [m.title, m.date]),
        links:      links.length,
      });
    }
    case "linkNoteToGoal":
      return "link"; // undo removes one link row; nothing else can have changed it
    default:
      return null;
  }
}

export async function executeRewriteNote(
  input: RewriteNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await findNoteByAnyId(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }
    if (typeof input.content !== "string" || !input.content.trim()) {
      return { success: false, error: "empty_rewrite: content is empty. Send the complete new body of the note." };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";

    let doc: { type: string; content?: unknown[] };
    try {
      doc = note.content ? JSON.parse(note.content) : { type: "doc", content: [] };
    } catch {
      doc = { type: "doc", content: [] };
    }
    if (!Array.isArray(doc.content)) doc.content = [];

    const { content, keptAtEnd, lostNested, repairedImages } = assembleRewrite(
      doc.content,
      input.content,
      (md) => {
        const nodes = (markdownToDoc(md) as { content?: unknown[] }).content ?? [];
        backfillBlockIds(nodes);
        return nodes;
      },
    );
    if (content.length === 0) {
      return { success: false, error: "empty_rewrite: the new content produced no blocks." };
    }

    const newDoc      = { ...doc, type: "doc", content };
    const contentJson = JSON.stringify(newDoc);
    const plaintext   = extractPlaintext(newDoc);

    await updateNote(note.id, { content: contentJson, plaintext });
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    const notes: string[] = [];
    if (keptAtEnd > 0) {
      notes.push(`${keptAtEnd} sub-page/embedded block(s) you did not include were kept and placed at the end of the note.`);
    }
    if (lostNested > 0) {
      notes.push(`${lostNested} sub-page/embedded block(s) that were nested inside other blocks are no longer in the note; the previous version is in version history.`);
    }

    if (repairedImages > 0) {
      notes.push(`${repairedImages} image path(s) were restored to the original files.`);
    }

    const fidelity = compareFingerprints(fingerprintDoc(doc), fingerprintDoc(newDoc));
    notes.push(`Fidelity check (before to after): ${fidelity.summary}.`);
    if (fidelity.warnings.length > 0) {
      notes.push(`WARNING: ${fidelity.warnings.join(" ")} Tell the user this, and offer to restore the previous version if it was not intended.`);
    }

    return {
      success:    true,
      noteId:     note.id,
      noteTitle:  note.title,
      resultNote: notes.join(" "),
      undoData:   { noteId: note.id, originalContent, originalPlaintext } satisfies RewriteNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoRewriteNote(undoData: RewriteNoteUndoData): Promise<void> {
  await updateNote(undoData.noteId, {
    content:   undoData.originalContent,
    plaintext: undoData.originalPlaintext,
  });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

// ─── restoreNoteVersion ───────────────────────────────────────────────────────

export interface RestoreNoteVersionInput {
  note_id:    string;
  version_id: string;
}

export type RestoreNoteVersionUndoData = RewriteNoteUndoData;

export async function executeRestoreNoteVersion(
  input: RestoreNoteVersionInput
): Promise<WriteToolResult> {
  try {
    const note = await findNoteByAnyId(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const wanted = String(input.version_id ?? "").replace(/[^0-9a-fA-F]/g, "");
    if (wanted.length < 6) {
      return { success: false, error: "version_id missing or too short. Call listNoteVersions and pass a version_id from it." };
    }
    const rows = await db.select<{ id: string; content: string; plaintext: string }[]>(
      `SELECT id, content, plaintext FROM note_versions WHERE note_id = $1 AND id LIKE $2 LIMIT 2`,
      [note.id, wanted + "%"],
    );
    if (rows.length === 0) {
      return { success: false, error: `Version ${input.version_id} not found for this note. Call listNoteVersions.` };
    }
    if (rows.length > 1) {
      return { success: false, error: `Version id ${input.version_id} is ambiguous. Pass more characters.` };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";

    await updateNote(note.id, { content: rows[0].content, plaintext: rows[0].plaintext });
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:    true,
      noteId:     note.id,
      noteTitle:  note.title,
      resultNote: "The content before the restore was saved as a new version, so the restore can be undone.",
      undoData:   { noteId: note.id, originalContent, originalPlaintext } satisfies RestoreNoteVersionUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoRestoreNoteVersion(undoData: RestoreNoteVersionUndoData): Promise<void> {
  return undoRewriteNote(undoData);
}

// ─── deleteBlocksInNote ───────────────────────────────────────────────────────

export interface DeleteBlocksInNoteInput {
  note_id:        string;
  from_block_id:  string;
  to_block_id:    string;
}

export interface DeleteBlocksInNoteUndoData {
  noteId:            string;
  originalContent:   string;   // raw TipTap JSON — full-content snapshot for undo
  originalPlaintext: string;
}

export async function executeDeleteBlocksInNote(
  input: DeleteBlocksInNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const originalContent   = note.content ?? JSON.stringify({ type: "doc", content: [] });
    const originalPlaintext = note.plaintext ?? "";

    let doc: { type: string; content?: unknown[] };
    try {
      doc = note.content ? JSON.parse(note.content) : { type: "doc", content: [] };
    } catch {
      doc = { type: "doc", content: [] };
    }
    if (!Array.isArray(doc.content)) doc.content = [];

    const { newDoc, found, error: rangeError } = deleteBlocksInRange(
      doc as { type: string; content: unknown[] },
      input.from_block_id,
      input.to_block_id
    );

    if (!found) {
      const detail =
        rangeError === "blocks_not_same_level"
          ? `Blocks "${input.from_block_id}" and "${input.to_block_id}" are not siblings at the same ` +
            `nesting level — a range delete can only span blocks that share the same parent container ` +
            `(e.g. both top-level, or both inside the same toggle/list item). ` +
            `Do NOT retry this same range with a different batch size — resizing does not fix a ` +
            `nesting-level mismatch. Instead, split the operation: (1) delete the top-level siblings ` +
            `in one call, then (2) delete the container itself (the toggle, list item, etc.) in a ` +
            `SEPARATE call, passing the container's own block_id as BOTH from_block_id and to_block_id — ` +
            `this removes the container and everything nested inside it in one operation.`
          : `Could not find a contiguous range from "${input.from_block_id}" to "${input.to_block_id}" ` +
            `in note. Call getNote to refresh the node list and try again.`;
      return {
        success: false,
        error: `${rangeError ?? "blocks_not_found"}: ${detail}`,
      };
    }

    const contentJson = JSON.stringify(newDoc);
    const plaintext   = extractPlaintext(newDoc);

    await updateNote(note.id, { content: contentJson, plaintext });
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:   true,
      noteId:    note.id,
      noteTitle: note.title,
      undoData:  { noteId: note.id, originalContent, originalPlaintext } satisfies DeleteBlocksInNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoDeleteBlocksInNote(
  undoData: DeleteBlocksInNoteUndoData
): Promise<void> {
  await updateNote(undoData.noteId, {
    content:   undoData.originalContent,
    plaintext: undoData.originalPlaintext,
  });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

/**
 * Walk the doc tree and remove every node from the one matching
 * fromBlockId through the one matching toBlockId, inclusive, at the
 * same sibling level. Mirrors the recursive shape of replaceNodeByBlockId
 * so nested containers (toggles, blockquotes, list items) are reachable
 * while searching — but once a range is "open" (deleting), sibling nodes
 * are removed as opaque units rather than recursed into, since a delete
 * range is expected to span whole top-level blocks.
 *
 * Returns found: true only if BOTH endpoints were matched in sequence.
 * On any incomplete match (from found but to never reached, or neither
 * found) the original doc is returned unchanged — no partial deletion.
 */
/**
 * Flatten the doc into an ordered list of (blockId, parent-siblings-array,
 * index-within-that-array) entries, then delete a contiguous range between
 * fromBlockId and toBlockId.
 *
 * The old implementation used a single mutable phase flag shared across the
 * whole recursive walk. Once it flipped to "deleting" it stopped recursing
 * into containers entirely, so any range whose endpoints didn't sit at the
 * exact same nesting depth either (a) never found the second endpoint and
 * silently reverted the whole delete, or (b) deleted a container as one
 * opaque unit while leaving a partially-matched sibling structure behind.
 *
 * This version identifies the endpoints first, requires them to be literal
 * siblings in the same content array, and reports *why* it failed
 * ("blocks_not_found" vs "blocks_not_same_level") instead of collapsing both
 * cases into one unhelpful error.
 */
function deleteBlocksInRange(
  doc: { type: string; content: unknown[] },
  fromBlockId: string,
  toBlockId: string
): { newDoc: { type: string; content: unknown[] }; found: boolean; error?: string } {
  interface FlatEntry {
    blockId: string | null;
    siblings: unknown[];
    index: number;
  }

  function flatten(nodes: unknown[], acc: FlatEntry[]): FlatEntry[] {
    nodes.forEach((node, i) => {
      const n = node as Record<string, unknown>;
      const attrs = (n.attrs ?? {}) as Record<string, unknown>;
      const blockId = typeof attrs.blockId === "string" ? attrs.blockId : null;
      acc.push({ blockId, siblings: nodes, index: i });
      if (Array.isArray(n.content)) {
        flatten(n.content as unknown[], acc);
      }
    });
    return acc;
  }

  const flat      = flatten(doc.content, []);
  const fromEntry = flat.find((e) => e.blockId === fromBlockId);
  const toEntry   = flat.find((e) => e.blockId === toBlockId);

  if (!fromEntry || !toEntry) {
    return { newDoc: doc, found: false, error: "blocks_not_found" };
  }
  if (fromEntry.siblings !== toEntry.siblings) {
    return { newDoc: doc, found: false, error: "blocks_not_same_level" };
  }

  const start = Math.min(fromEntry.index, toEntry.index);
  const end   = Math.max(fromEntry.index, toEntry.index);

  // Mutating the shared siblings array reference in place is safe here:
  // `doc` is a fresh JSON.parse result scoped to this single call and is
  // discarded (or persisted, but never reused) after this function returns.
  fromEntry.siblings.splice(start, end - start + 1);

  return { newDoc: doc, found: true };
}

// ─── createNote ───────────────────────────────────────────────────────────────

export interface CreateNoteInput {
  title:        string;
  content:      string;            // markdown
  frontmatter?: string | null;     // JSON string
  parent_id?:   string | null;
}

export interface CreateNoteUndoData {
  noteId: string;
}

export async function executeCreateNote(
  input: CreateNoteInput
): Promise<WriteToolResult> {
  try {
    // Validate parent_id exists before attempting insert
    if (input.parent_id) {
      const parent = await getNoteById(input.parent_id);
      if (!parent) {
        return { success: false, error: `Parent note ${input.parent_id} not found. Search for the correct note ID first.` };
      }
    }

    const { contentJson, plaintext } = markdownToNoteContent(input.content);

    // Parse frontmatter JSON string if provided
    let frontmatterStr: string | null = null;
    if (input.frontmatter) {
      try {
        JSON.parse(input.frontmatter); // validate — throws if malformed
        frontmatterStr = input.frontmatter;
      } catch {
        // malformed frontmatter — skip it silently
      }
    }

    const note = await dbCreateNote({
      title:      input.title,
      content:    contentJson,
      plaintext,
      frontmatter: frontmatterStr,
      parent_id:  input.parent_id ?? null,
    });

    // Patch the store in-memory — never call loadNotes()/getAllNotesMeta()
    // here, it would strip `content` from every note and blank all open
    // editors (same bug class as the moveNote editor-blanking issue).
    const { useNoteStore } = await import("@/features/notes/store/useNoteStore");
    useNoteStore.getState().addNoteToStore(note);
    window.dispatchEvent(new CustomEvent("idemora:note-created", { detail: { noteId: note.id } }));

    return {
      success:   true,
      noteId:    note.id,
      noteTitle: note.title,
      undoData:  { noteId: note.id } satisfies CreateNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoCreateNote(
  undoData: CreateNoteUndoData
): Promise<void> {
  const { trashNote } = await import("@/features/notes/db/queries");
  await trashNote(undoData.noteId);
  const { useNoteStore } = await import("@/features/notes/store/useNoteStore");
  useNoteStore.getState().removeNoteFromStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-deleted", { detail: { noteId: undoData.noteId } })
  );
}

// ─── createCalendarEvents ─────────────────────────────────────────────────────

export interface CreateCalendarEventsEventInput {
  title:         string;
  date:          string;           // YYYY-MM-DD
  time?:         string | null;    // HH:MM 24h
  duration_mins?: number | null;
  category?:     string | null;
  notes?:        string | null;
}

export interface CreateCalendarEventsInput {
  events: CreateCalendarEventsEventInput[];
}

export interface CreateCalendarEventsUndoData {
  eventIds: string[];
}

export async function executeCreateCalendarEvents(
  input: CreateCalendarEventsInput
): Promise<WriteToolResult> {
  try {
    const events = input.events;
    if (!events || events.length === 0) {
      return { success: false, error: "No events provided." };
    }

    // Conflict detection — check each event's date for existing events
    const conflicts = await findCalendarConflicts(events);

    // Create all events — conflicts are flagged but don't block creation
    const createdIds: string[] = [];
    for (const ev of events) {
      const id = await createEvent({
        title:        ev.title,
        date:         ev.date,
        time:         ev.time        ?? null,
        duration_mins: ev.duration_mins ?? null,
        category:     (ev.category as CalendarEventInput["category"]) ?? "personal",
        notes:        ev.notes ? `${ev.notes} [ai_created]` : "[ai_created]",
        colour_state: "blue",
      });

      // Log to score_event_log (anti-gaming — same as manual createEvent path)
      await logScoreEvent(id, ev.date);

      createdIds.push(id);
    }

    window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));

    return {
      success:   true,
      conflicts,
      undoData:  { eventIds: createdIds } satisfies CreateCalendarEventsUndoData,
      createdEvents: createdIds.map((id, i) => ({
        id,
        title: events[i].title,
        date:  events[i].date,
        time:  events[i].time ?? null,
      })),
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

/** Shape shared by anything we conflict-check against existing calendar events —
 *  satisfied structurally by both CreateCalendarEventsEventInput and
 *  CreateGoalMilestoneInput, no cast needed at either call site. */
interface TimedCandidate {
  date:           string;
  time?:          string | null;
  duration_mins?: number | null;
}

/** Checks a list of timed candidates (calendar events or hour-bound milestones)
 *  against existing calendar events on their respective dates. Shared by
 *  executeCreateCalendarEvents and executeCreateGoal so the two paths can't
 *  drift out of sync on what "conflict" means. */
async function findCalendarConflicts(
  candidates: TimedCandidate[]
): Promise<CalendarConflict[]> {
  const conflicts: CalendarConflict[] = [];
  for (const c of candidates) {
    if (!c.time) continue;
    const existing = await getEventsForDateRange({
      startDate: c.date,
      endDate:   c.date,
      layers:    ["personal", "notes", "tasks", "goals", "cde"],
    });
    for (const ex of existing) {
      if (ex.time && timesOverlap(c, ex)) {
        conflicts.push({
          date:          c.date,
          time:          c.time,
          existingTitle: ex.title,
        });
      }
    }
  }
  return conflicts;
}

/** Rough overlap check: two events on the same date overlap if their time windows intersect. */
function timesOverlap(
  a: TimedCandidate,
  b: CalendarEvent
): boolean {
  if (!a.time || !b.time) return false;
  const aStart = timeToMins(a.time);
  const aEnd   = aStart + (a.duration_mins ?? 60);
  const bStart = timeToMins(b.time);
  const bEnd   = bStart + (b.duration_mins ?? 60);
  return aStart < bEnd && bStart < aEnd;
}

function timeToMins(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Insert a row into score_event_log for a newly created event.
 * Mirrors the logic in the existing calendarQueries / score paths.
 * Uses a dynamic import to avoid a circular dependency between tools and score.
 */
async function logScoreEvent(eventId: string, date: string): Promise<void> {
  try {
    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    // Fetch the event to get title and category for the log row
const event = await getEvent(eventId);
if (event) {
  await db.execute(
    `INSERT OR IGNORE INTO score_event_log
       (id, score_date, event_id, event_title, category, colour_state, locked)
     VALUES ($1, $2, $3, $4, $5, $6, 0)`,
    [crypto.randomUUID(), date, eventId, event.title, event.category ?? "personal", event.colour_state ?? "blue"]
  );
}
  } catch (err) {
    // Non-fatal — log and continue. Score logging failure must not block event creation.
    console.warn("[writeTools] score_event_log insert failed:", err);
  }
}

export async function undoCreateCalendarEvents(
  undoData: CreateCalendarEventsUndoData
): Promise<void> {
  // Delete the created events. score_event_log rows survive (anti-gaming).
  for (const id of undoData.eventIds) {
    await deleteEvent(id);
  }
  window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));
}

// ─── deleteCalendarEvent ──────────────────────────────────────────────────────

export interface DeleteCalendarEventInput {
  event_id: string;
  reason?:  string;
}

export interface DeleteCalendarEventUndoData {
  event: CalendarEvent;
}

export async function executeDeleteCalendarEvent(
  input: DeleteCalendarEventInput
): Promise<WriteToolResult> {
  try {
    const event = await getEvent(input.event_id);
    if (!event) {
      return { success: false, error: `Event ${input.event_id} not found.` };
    }

    // Store full event data for undo (recreate on undo)
    const undoData: DeleteCalendarEventUndoData = { event };

    await deleteEvent(input.event_id);
    // score_event_log row intentionally survives — deleteEvent does not cascade to it.

    window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));

    return {
      success:  true,
      undoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoDeleteCalendarEvent(
  undoData: DeleteCalendarEventUndoData
): Promise<void> {
  const ev = undoData.event;
  // Recreate with original ID is not possible via createEvent (it generates a new UUID).
  // Best effort: recreate the event; the new ID will be different.
  // The original score_event_log row remains intact — no score change either way.
  await createEvent({
    title:        ev.title,
    date:         ev.date,
    time:         ev.time,
    duration_mins: ev.duration_mins,
    category:     ev.category,
    source_id:    ev.source_id,
    source_type:  ev.source_type,
    colour_state: ev.colour_state,
    recurrence:   ev.recurrence,
    recurrence_end: ev.recurrence_end,
    notes:        ev.notes,
    group_id:     ev.group_id,
    linked_note_id: ev.linked_note_id,
  });
  window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));
}

// ─── updateGoal ───────────────────────────────────────────────────────────────

export interface UpdateGoalInput {
  goal_id: string;
  updates: string | Partial<GoalInput>;   // JSON string from model, or parsed object
}

export interface UpdateGoalUndoData {
  goalId:         string;
  originalFields: Partial<GoalInput>;
}

export async function executeUpdateGoal(
  input: UpdateGoalInput
): Promise<WriteToolResult> {
  try {
    const goal = await getGoal(input.goal_id);
    if (!goal) {
      return { success: false, error: `Goal ${input.goal_id} not found.` };
    }

    // Parse updates — the model sends updates as a JSON string per the tool schema
    let updates: Partial<GoalInput>;
    if (typeof input.updates === "string") {
      try {
        updates = JSON.parse(input.updates);
      } catch {
        return { success: false, error: "updates field is not valid JSON." };
      }
    } else {
      updates = input.updates;
    }

    // Capture original values for the fields being changed (for undo)
    const originalFields: Partial<GoalInput> = {};
    const allowedKeys: (keyof GoalInput)[] = [
      "title", "description", "start_date", "target_date",
      "colour_state", "progress", "category",
      // Scheduler v1 fields — see Coverage Engine Handoff #1 §5.
      "goal_class", "significance", "estimated_duration_minutes", "deep_work_protected",
    ];
    for (const key of allowedKeys) {
      if (key in updates) {
        (originalFields as Record<string, unknown>)[key] =
          (goal as unknown as Record<string, unknown>)[key] ?? null;
      }
    }

    await dbUpdateGoal(input.goal_id, updates);

    // Refresh UI — GoalsPanel listens for this event
    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    return {
      success:  true,
      undoData: { goalId: input.goal_id, originalFields } satisfies UpdateGoalUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoUpdateGoal(
  undoData: UpdateGoalUndoData
): Promise<void> {
  await dbUpdateGoal(undoData.goalId, undoData.originalFields);
  // GoalsPanel only reloads on this event; without it the old title stays on screen.
  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── createGoal ───────────────────────────────────────────────────────────────

export interface CreateGoalMilestoneInput {
  title:         string;
  date:          string;
  time?:          string | null;  // "HH:MM" — omit/null for a date-only milestone
  duration_mins?: number | null;
  colour_state?: GoalInput["colour_state"];
}

export interface CreateGoalInput {
  title:        string;
  description?: string | null;
  start_date:   string;
  target_date:  string;
  colour_state?: GoalInput["colour_state"];
  category?:    string | null;
  milestones?:  string | CreateGoalMilestoneInput[];   // JSON string from model, or parsed array
  // Scheduler v1 fields — see Coverage Engine Handoff #1 §5.
  goal_class?:                  GoalInput["goal_class"];
  significance?:                GoalInput["significance"];
  estimated_duration_minutes?:  GoalInput["estimated_duration_minutes"];
  deep_work_protected?:         GoalInput["deep_work_protected"];
}

export interface CreateGoalUndoData {
  goalId: string;
}

export async function executeCreateGoal(
  input: CreateGoalInput
): Promise<WriteToolResult> {
  try {
    // Parse milestones — the model sends this as a JSON string per the tool schema
    let milestones: CreateGoalMilestoneInput[] = [];
    if (input.milestones) {
      if (typeof input.milestones === "string") {
        try {
          const parsed = JSON.parse(input.milestones);
          if (Array.isArray(parsed)) milestones = parsed;
        } catch {
          // malformed milestones JSON — proceed without milestones rather than failing the whole goal
        }
      } else {
        milestones = input.milestones;
      }
    }

    const goalId = await dbCreateGoal({
      title:        input.title,
      description:  input.description ?? null,
      start_date:   input.start_date,
      target_date:  input.target_date,
      colour_state: input.colour_state ?? "blue",
      progress:     0,
      category:     input.category ?? null,
      // Scheduler v1 fields — dbCreateGoal falls back to schema defaults
      // (flexible/5/null/protected) when these are omitted.
      goal_class:                 input.goal_class,
      significance:               input.significance,
      estimated_duration_minutes: input.estimated_duration_minutes,
      deep_work_protected:        input.deep_work_protected,
    });

    for (const m of milestones) {
      if (!m.title || !m.date) continue;
      await dbCreateMilestone({
        goal_id: goalId,
        title:   m.title,
        date:    m.date,
        time:          m.time ?? null,
        duration_mins: m.duration_mins ?? null,
        colour_state: m.colour_state ?? "blue",
      } satisfies MilestoneInput);
    }

    // Conflict detection — hour-bound milestones (exam times, hard deadlines)
    // checked the same way createCalendarEvents checks its events. Detected
    // after creation (goal/milestones already committed above) so a conflict
    // never blocks the write — matches createCalendarEvents' "flagged, not
    // blocking" behavior.
    const conflicts = await findCalendarConflicts(
      milestones.filter((m) => m.title && m.date && m.time)
    );

    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    return {
      success:  true,
      conflicts,
      undoData: { goalId } satisfies CreateGoalUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoCreateGoal(
  undoData: CreateGoalUndoData
): Promise<void> {
  // deleteGoal cascades to goal_milestones and goal_links — see goalQueries.ts
  await dbDeleteGoal(undoData.goalId);
  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── createCoverableUnits ───────────────────────────────────────────────────────
//
// See "Scheduler — Coverage Engine: Design & Handoff #1" §7 (new-tool
// decision), §8.1 (schema/tool sketch), §8.2 (packer contract). Separate
// from createGoal's `milestones` field on purpose — see §7 write-up: this
// creates coverable_units rows (content-aware, hour-precise, position-
// ordered), not goal_milestones rows (date-only checkpoints).

export interface CreateCoverableUnitsUnitInput {
  title:                    string;
  effort_estimate_minutes:  number;
}

export interface CreateCoverableUnitsSessionInput {
  event_id:          string;
  capacity_minutes:  number;
}

export interface CreateCoverableUnitsInput {
  goal_id:  string;
  units:    string | CreateCoverableUnitsUnitInput[];     // JSON string from model, or parsed array
  sessions: string | CreateCoverableUnitsSessionInput[];  // JSON string from model, or parsed array
}

export interface CreateCoverableUnitsUndoData {
  unitIds: string[];
}

export async function executeCreateCoverableUnits(
  input: CreateCoverableUnitsInput
): Promise<WriteToolResult> {
  try {
    const goal = await getGoal(input.goal_id);
    if (!goal) {
      return { success: false, error: `Goal ${input.goal_id} not found.` };
    }

    // Parse units — the model sends this as a JSON string per the tool schema
    let units: CreateCoverableUnitsUnitInput[];
    if (typeof input.units === "string") {
      try {
        const parsed = JSON.parse(input.units);
        if (!Array.isArray(parsed)) {
          return { success: false, error: "units must be a JSON array." };
        }
        units = parsed;
      } catch {
        return { success: false, error: "units field is not valid JSON." };
      }
    } else {
      units = input.units;
    }
    if (units.length === 0) {
      return { success: false, error: "units must be a non-empty array." };
    }

    // Parse sessions — same convention
    let sessions: CreateCoverableUnitsSessionInput[];
    if (typeof input.sessions === "string") {
      try {
        const parsed = JSON.parse(input.sessions);
        if (!Array.isArray(parsed)) {
          return { success: false, error: "sessions must be a JSON array." };
        }
        sessions = parsed;
      } catch {
        return { success: false, error: "sessions field is not valid JSON." };
      }
    } else {
      sessions = input.sessions;
    }

    // Verify every referenced session is a real calendar_events row rather
    // than trusting an event_id the model may have invented or misremembered
    // — §8.1's sketch takes *existing* calendar_events as input; nothing
    // here should silently create or assume one.
    for (const s of sessions) {
      const ev = await getEvent(s.event_id);
      if (!ev) {
        return { success: false, error: `Calendar event ${s.event_id} not found.` };
      }
    }

    // Pack — pure function, no DB access. Position is derived from array
    // index (caller-supplied order = position, per §8.1's sketch), so the
    // model's given order is exactly what gets stored.
    const packerUnits: PackerUnitInput[] = units.map((u, i) => ({
      id:                     `pending-${i}`, // placeholder; real ids come from the DB insert below
      position:               i,
      title:                  u.title,
      effortEstimateMinutes:  u.effort_estimate_minutes,
    }));
    const packerSessions: PackerSessionInput[] = sessions.map((s) => ({
      eventId:          s.event_id,
      capacityMinutes:  s.capacity_minutes,
    }));

    const packed = packUnitsIntoSessionsSorted(packerUnits, packerSessions);

    const assignedEventIdByPosition = new Map<number, string>();
    for (const session of packed.sessions) {
      for (const u of session.units) {
        assignedEventIdByPosition.set(u.position, session.eventId);
      }
    }

    const createInputs: CoverableUnitCreateInput[] = units.map((u, i) => ({
      title:                    u.title,
      effort_estimate_minutes:  u.effort_estimate_minutes,
      // Insufficient committed session time surfaces as assigned_event_id =
      // null, not as a dropped unit — see §8.2 and unassignedUnitTitles below.
      assigned_event_id:        assignedEventIdByPosition.get(i) ?? null,
    }));

    const created = await dbCreateCoverableUnits(input.goal_id, createInputs);

    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    const unassignedUnitTitles = packed.unassignedUnits.map((u) => u.title);

    return {
      success:  true,
      undoData: { unitIds: created.map((c) => c.id) } satisfies CreateCoverableUnitsUndoData,
      coverageAssignments: packed.sessions.map((s) => ({
        eventId:    s.eventId,
        unitTitles: s.units.map((u) => u.title),
      })),
      unassignedUnitTitles: unassignedUnitTitles.length > 0 ? unassignedUnitTitles : undefined,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoCreateCoverableUnits(
  undoData: CreateCoverableUnitsUndoData
): Promise<void> {
  // Deletes exactly this batch's ids — never the whole goal's units, since
  // an earlier batch (a different call to this tool) may already exist.
  await dbDeleteCoverableUnitsByIds(undoData.unitIds);
  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── deleteGoal ───────────────────────────────────────────────────────────────

export interface DeleteGoalInput {
  goal_id: string;
  reason?: string;
}

export interface DeleteGoalUndoData {
  goal:       GoalInput;
  milestones: Omit<MilestoneInput, "goal_id">[];
  links:      Omit<GoalLink, "id" | "goal_id" | "created_at">[];
}

export async function executeDeleteGoal(
  input: DeleteGoalInput
): Promise<WriteToolResult> {
  try {
    const goal = await getGoal(input.goal_id);
    if (!goal) {
      return { success: false, error: `Goal ${input.goal_id} not found.` };
    }

    // Snapshot everything needed to fully reconstruct the goal on undo —
    // deleteGoal cascades to goal_milestones and goal_links at the DB level,
    // so both must be captured here before the delete, not after.
    const milestones = await getMilestonesForGoal(input.goal_id);
    const links      = await getGoalLinks(input.goal_id);

    const undoData: DeleteGoalUndoData = {
      goal: {
        title:        goal.title,
        description:  goal.description,
        start_date:   goal.start_date,
        target_date:  goal.target_date,
        colour_state: goal.colour_state,
        progress:     goal.progress,
        category:     goal.category,
      },
      milestones: milestones.map((m) => ({
        title:        m.title,
        date:         m.date,
        time:          m.time,
        duration_mins: m.duration_mins,
        colour_state: m.colour_state,
      })),
      links: links.map((l) => ({
        source_id:   l.source_id,
        source_type: l.source_type,
        weight:      l.weight,
      })),
    };

    await dbDeleteGoal(input.goal_id);

    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    return {
      success:  true,
      undoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoDeleteGoal(
  undoData: DeleteGoalUndoData
): Promise<void> {
  // Recreate with original field values is not possible via createGoal (it
  // generates a new UUID) — same limitation as undoDeleteCalendarEvent.
  // Milestones and links are recreated pointing at the new goal id.
  const newGoalId = await dbCreateGoal(undoData.goal);

  for (const m of undoData.milestones) {
    await dbCreateMilestone({ goal_id: newGoalId, ...m } satisfies MilestoneInput);
  }

  for (const l of undoData.links) {
    await addGoalLink(newGoalId, l.source_id, l.source_type, l.weight);
  }

  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── linkNoteToGoal ───────────────────────────────────────────────────────────
//
// Mirrors executeLinkNoteToEvent's shape, but goal_links is a many-rows-per-goal
// join table (unlike linked_note_id, a single column on the event) — so undo
// removes the row just added rather than restoring a previous value, and a
// dedup check guards against the same note/goal pair being linked twice (e.g.
// once via autoLinkNoteToGoal below, once via an explicit follow-up call).

export interface LinkNoteToGoalInput {
  goal_id: string;
  note_id: string;
}

export interface LinkNoteToGoalUndoData {
  linkId:        string;
  preExisting?:  boolean;   // the note was already linked, so this write changed nothing and Undo must not remove the link
}

export async function executeLinkNoteToGoal(
  input: LinkNoteToGoalInput
): Promise<WriteToolResult> {
  try {
    const goal = await getGoal(input.goal_id);
    if (!goal) {
      return { success: false, error: `Goal ${input.goal_id} not found.` };
    }
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    // Dedup guard — don't insert a second row for a pair that's already linked.
    const existing = await getGoalLinks(input.goal_id);
    const already = existing.find(
      (l) => l.source_id === input.note_id && l.source_type === "note"
    );
    if (already) {
      return {
        success:  true,
        undoData: { linkId: already.id, preExisting: true } satisfies LinkNoteToGoalUndoData,
      };
    }

    const linkId = await addGoalLink(input.goal_id, input.note_id, "note");

    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    return {
      success:  true,
      undoData: { linkId } satisfies LinkNoteToGoalUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoLinkNoteToGoal(
  undoData: LinkNoteToGoalUndoData
): Promise<void> {
  if (undoData.preExisting) return;
  await removeGoalLink(undoData.linkId);
  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── unlinkNoteFromGoal ───────────────────────────────────────────────────────

export interface UnlinkNoteFromGoalInput {
  goal_id: string;
  note_id: string;
}

export interface UnlinkNoteFromGoalUndoData {
  goalId:     string;
  sourceId:   string;
  sourceType: GoalLinkSourceType;
  weight:     number;
}

export async function executeUnlinkNoteFromGoal(
  input: UnlinkNoteFromGoalInput
): Promise<WriteToolResult> {
  try {
    const links = await getGoalLinks(input.goal_id);
    const link  = links.find(
      (l) => l.source_id === input.note_id && l.source_type === "note"
    );
    if (!link) {
      return { success: false, error: `No link found between goal ${input.goal_id} and note ${input.note_id}.` };
    }

    await removeGoalLink(link.id);

    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));

    return {
      success:  true,
      undoData: {
        goalId:     input.goal_id,
        sourceId:   input.note_id,
        sourceType: "note",
        weight:     link.weight,
      } satisfies UnlinkNoteFromGoalUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoUnlinkNoteFromGoal(
  undoData: UnlinkNoteFromGoalUndoData
): Promise<void> {
  await addGoalLink(undoData.goalId, undoData.sourceId, undoData.sourceType, undoData.weight);
  window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
}

// ─── Auto-link helper (batch-detected note+goal pairing) ─────────────────────
//
// Called from confirmationGate.ts, never proposed as its own pending write —
// note_id and goal_id don't exist until createNote/createGoal have each
// actually executed, so there's no way to render this as a pre-confirmation
// card. Once both sides of a same-batch createNote/createGoal pair have
// executed, this links them silently. Reuses the same dedup guard as
// executeLinkNoteToGoal so a note already linked (e.g. by an explicit
// follow-up linkNoteToGoal call) is never double-linked.
export async function autoLinkNoteToGoal(
  goalId: string,
  noteId: string
): Promise<void> {
  try {
    const existing = await getGoalLinks(goalId);
    if (existing.some((l) => l.source_id === noteId && l.source_type === "note")) return;
    await addGoalLink(goalId, noteId, "note");
    window.dispatchEvent(new CustomEvent("idemora:goals-updated"));
  } catch (err) {
    console.warn("[writeTools] autoLinkNoteToGoal failed:", err);
  }
}

// ─── JSON-level node helpers ──────────────────────────────────────────────────

/**
 * Walk the full doc tree and replace the node whose attrs.blockId matches
 * targetBlockId with replacementNodes. Recurses into all container types
 * so nested nodes (inside toggles, blockquotes, list items) are reachable.
 * Returns { newDoc, found }.
 */
function replaceNodeByBlockId(
  doc: { type: string; content: unknown[] },
  targetBlockId: string,
  replacementNodes: unknown[]
): { newDoc: { type: string; content: unknown[] }; found: boolean } {
  let found = false;

  function walkNodes(nodes: unknown[]): unknown[] {
    const result: unknown[] = [];
    for (const node of nodes) {
      if (found) { result.push(node); continue; }
      const n = node as Record<string, unknown>;
      const attrs = (n.attrs ?? {}) as Record<string, unknown>;

      // Match on blockId attribute
      if (attrs.blockId === targetBlockId) {
        result.push(...replacementNodes);
        found = true;
        continue;
      }

      // Recurse into any node that has children
      if (Array.isArray(n.content)) {
        const newChildren = walkNodes(n.content as unknown[]);
        result.push({ ...n, content: newChildren });
        continue;
      }

      result.push(node);
    }
    return result;
  }

  const newNodes = walkNodes(doc.content);
  return { newDoc: { ...doc, content: newNodes }, found };
}

/**
 * Walk the full doc tree (recursing into containers, same shape as
 * replaceNodeByBlockId) and splice newNodes immediately after the node
 * whose attrs.blockId matches targetBlockId. Returns { newDoc, found }.
 *
 * This replaces the old heading-text matching approach. block_id is a
 * stable identifier the model reads directly from getNote's nodes array —
 * it never has to reconstruct or paraphrase a string to target a position,
 * which eliminates the class of bugs where a heading-text match failed
 * silently and content landed at the end of the note instead of where
 * the model believed it was inserting.
 */
function insertNodesAfterBlockId(
  doc: { type: string; content: unknown[] },
  targetBlockId: string,
  newNodes: unknown[]
): { newDoc: { type: string; content: unknown[] }; found: boolean } {
  let found = false;

  function walkNodes(nodes: unknown[]): unknown[] {
    const result: unknown[] = [];
    for (const node of nodes) {
      const n = node as Record<string, unknown>;
      const attrs = (n.attrs ?? {}) as Record<string, unknown>;

      if (Array.isArray(n.content)) {
        const newChildren = walkNodes(n.content as unknown[]);
        result.push({ ...n, content: newChildren });
      } else {
        result.push(node);
      }

      if (!found && attrs.blockId === targetBlockId) {
        result.push(...newNodes);
        found = true;
      }
    }
    return result;
  }

  const newContent = walkNodes(doc.content);
  return { newDoc: { ...doc, content: newContent }, found };
}

// ─── moveNote ─────────────────────────────────────────────────────────────────

export interface MoveNoteInput {
  note_id:   string;
  parent_id?: string | null;
}

export interface MoveNoteUndoData {
  noteId:          string;
  originalParentId: string | null;
}


export async function executeMoveNote(
  input: MoveNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    if (input.parent_id) {
      const parent = await getNoteById(input.parent_id);
      if (!parent) {
        return { success: false, error: `Parent note ${input.parent_id} not found. Call getFileTree to find the correct id.` };
      }
    }

    const originalParentId = note.parent_id ?? null;

    // Use the store action — updates parent_id in memory without calling
    // loadNotes() / getAllNotesMeta(), so note content is never wiped from
    // the store and open editors don't blank.
    const { useNoteStore } = await import("@/features/notes/store/useNoteStore");
    await useNoteStore.getState().moveNote(input.note_id, input.parent_id ?? null);

    return {
      success:   true,
      noteId:    note.id,
      noteTitle: note.title,
      undoData:  { noteId: note.id, originalParentId } satisfies MoveNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoMoveNote(
  undoData: MoveNoteUndoData
): Promise<void> {
  const { useNoteStore } = await import("@/features/notes/store/useNoteStore");
  await useNoteStore.getState().moveNote(undoData.noteId, undoData.originalParentId);
}

// ─── renameNote ───────────────────────────────────────────────────────────────

export interface RenameNoteInput {
  note_id:   string;
  new_title: string;
}

export interface RenameNoteUndoData {
  noteId:        string;
  originalTitle: string;
}

export async function executeRenameNote(
  input: RenameNoteInput
): Promise<WriteToolResult> {
  try {
    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const newTitle = input.new_title.trim();
    if (!newTitle) {
      return { success: false, error: "new_title cannot be empty." };
    }

    const originalTitle = note.title;

    await updateNote(note.id, { title: newTitle });

    // Refresh the store and notify editor — same pattern as append/insert/replace.
    await refreshNoteInStore(note.id);
    window.dispatchEvent(
      new CustomEvent("idemora:note-updated", { detail: { noteId: note.id } })
    );

    return {
      success:   true,
      noteId:    note.id,
      noteTitle: newTitle,
      undoData:  { noteId: note.id, originalTitle } satisfies RenameNoteUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoRenameNote(
  undoData: RenameNoteUndoData
): Promise<void> {
  await updateNote(undoData.noteId, { title: undoData.originalTitle });
  await refreshNoteInStore(undoData.noteId);
  window.dispatchEvent(
    new CustomEvent("idemora:note-updated", { detail: { noteId: undoData.noteId } })
  );
}

// ─── linkNoteToEvent ──────────────────────────────────────────────────────────

export interface LinkNoteToEventInput {
  event_id: string;
  note_id:  string;
}

export interface LinkNoteToEventUndoData {
  eventId:              string;
  originalLinkedNoteId: string | null;
}

export async function executeLinkNoteToEvent(
  input: LinkNoteToEventInput
): Promise<WriteToolResult> {
  try {
    const event = await getEvent(input.event_id);
    if (!event) {
      return { success: false, error: `Event ${input.event_id} not found.` };
    }

    const note = await getNoteById(input.note_id);
    if (!note) {
      return { success: false, error: `Note ${input.note_id} not found.` };
    }

    const originalLinkedNoteId = event.linked_note_id ?? null;

    await updateEvent(input.event_id, { linked_note_id: input.note_id });

    window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));

    return {
      success:  true,
      undoData: { eventId: input.event_id, originalLinkedNoteId } satisfies LinkNoteToEventUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoLinkNoteToEvent(
  undoData: LinkNoteToEventUndoData
): Promise<void> {
  await updateEvent(undoData.eventId, { linked_note_id: undoData.originalLinkedNoteId });
  window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));
}

// ─── updateCalendarEvent ──────────────────────────────────────────────────────

export interface UpdateCalendarEventInput {
  event_id: string;
  updates:  string | Partial<CalendarEventInput>;   // JSON string from model, or parsed object
}

export interface UpdateCalendarEventUndoData {
  eventId:        string;
  originalFields: Partial<CalendarEventInput>;
}

export async function executeUpdateCalendarEvent(
  input: UpdateCalendarEventInput
): Promise<WriteToolResult> {
  try {
    const event = await getEvent(input.event_id);
    if (!event) {
      return { success: false, error: `Event ${input.event_id} not found.` };
    }

    let updates: Partial<CalendarEventInput>;
    if (typeof input.updates === "string") {
      try {
        updates = JSON.parse(input.updates);
      } catch {
        return { success: false, error: "updates field is not valid JSON." };
      }
    } else {
      updates = input.updates;
    }

    // Capture original values for the fields being changed (for undo)
    const originalFields: Partial<CalendarEventInput> = {};
    const allowedKeys: (keyof CalendarEventInput)[] = [
      "title", "date", "time", "duration_mins", "category", "notes",
    ];
    for (const key of allowedKeys) {
      if (key in updates) {
        (originalFields as Record<string, unknown>)[key] =
          (event as unknown as Record<string, unknown>)[key] ?? null;
      }
    }

    await updateEvent(input.event_id, updates);

    window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));

    return {
      success:  true,
      undoData: { eventId: input.event_id, originalFields } satisfies UpdateCalendarEventUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}



export async function undoUpdateCalendarEvent(
  undoData: UpdateCalendarEventUndoData
): Promise<void> {
  await updateEvent(undoData.eventId, undoData.originalFields);
  window.dispatchEvent(new CustomEvent("idemora:calendar-updated"));
}

// ─── createThoughtNode ────────────────────────────────────────────────────────

export interface CreateThoughtNodeInput {
  note_id:      string;   // resolves to the active episode's graph
  type:         ThoughtNodeType;
  summary:      string;
  body?:        string;
  source_ref?:  string;
  source_kind?: "conversation" | "note" | "external";
  // Optional pre-generated id, set by the extraction pass before the tool
  // result is sent back to the model — see runThoughtExtractionPass in
  // chat.ts. Absent for writes proposed via the main tool loop.
  id?:          string;
}

export interface CreateThoughtNodeUndoData {
  nodeId: string;
}

export async function executeCreateThoughtNode(
  input: CreateThoughtNodeInput
): Promise<WriteToolResult> {
  try {
    const graphId = await resolveActiveThoughtGraphId(input.note_id);
    if (!graphId) {
      return { success: false, error: `No active conversation episode for note ${input.note_id}.` };
    }

    // Dedup guard — same-summary check within the graph (design doc §6).
    const existing = await findThoughtNodeBySummary(graphId, input.summary);
    if (existing) {
      return { success: true, undoData: { nodeId: existing.id } satisfies CreateThoughtNodeUndoData };
    }

    const node = await createThoughtNodeRow({
      id:          input.id,
      graphId,
      type:        input.type,
      summary:     input.summary,
      body:        input.body,
      sourceRef:   input.source_ref,
      sourceKind:  input.source_kind,
    });

    window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated", { detail: { graphId } }));

    return { success: true, undoData: { nodeId: node.id } satisfies CreateThoughtNodeUndoData };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoCreateThoughtNode(undoData: CreateThoughtNodeUndoData): Promise<void> {
  await deleteThoughtNodeRow(undoData.nodeId);
  window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated"));
}

// ─── createThoughtEdge ────────────────────────────────────────────────────────

export interface CreateThoughtEdgeInput {
  graph_id: string;
  from_id:  string;
  to_id:    string;
  relation: ThoughtEdgeRelation;
}

export interface CreateThoughtEdgeUndoData {
  edgeId: string;
}

export async function executeCreateThoughtEdge(
  input: CreateThoughtEdgeInput
): Promise<WriteToolResult> {
  try {
    const existing = await findThoughtEdge(input.graph_id, input.from_id, input.to_id, input.relation);
    if (existing) {
      return { success: true, undoData: { edgeId: existing.id } satisfies CreateThoughtEdgeUndoData };
    }

    const edge = await createThoughtEdgeRow({
      graphId:  input.graph_id,
      fromId:   input.from_id,
      toId:     input.to_id,
      relation: input.relation,
    });

    window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated", { detail: { graphId: input.graph_id } }));

    return { success: true, undoData: { edgeId: edge.id } satisfies CreateThoughtEdgeUndoData };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoCreateThoughtEdge(undoData: CreateThoughtEdgeUndoData): Promise<void> {
  await deleteThoughtEdgeRow(undoData.edgeId);
  window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated"));
}

// ─── updateThoughtNodeState ───────────────────────────────────────────────────

export interface UpdateThoughtNodeStateInput {
  node_id: string;
  state:   ThoughtNodeState;
}

export interface UpdateThoughtNodeStateUndoData {
  nodeId:         string;
  previousState:  ThoughtNodeState;
}

export async function executeUpdateThoughtNodeState(
  input: UpdateThoughtNodeStateInput
): Promise<WriteToolResult> {
  try {
    const result = await updateThoughtNodeStateRow(input.node_id, input.state);
    if (!result) {
      return { success: false, error: `Thought node ${input.node_id} not found.` };
    }
    window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated"));
    return {
      success:  true,
      undoData: { nodeId: input.node_id, previousState: result.previousState } satisfies UpdateThoughtNodeStateUndoData,
    };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

export async function undoUpdateThoughtNodeState(undoData: UpdateThoughtNodeStateUndoData): Promise<void> {
  await updateThoughtNodeStateRow(undoData.nodeId, undoData.previousState);
  window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated"));
}

// ─── Auto-link helper (same-turn reply adjacency) ─────────────────────────────
//
// Exported for future use but NOT wired into confirmationGate.ts's dispatch
// path in v1 — see implementation doc Step 6 for why the createGoal/createNote
// auto-link structural signal doesn't transfer to thought nodes.
export async function autoLinkThoughtNodes(
  graphId:  string,
  fromId:   string,
  toId:     string,
  relation: ThoughtEdgeRelation
): Promise<void> {
  try {
    const existing = await findThoughtEdge(graphId, fromId, toId, relation);
    if (existing) return;
    await createThoughtEdgeRow({ graphId, fromId, toId, relation });
    window.dispatchEvent(new CustomEvent("idemora:thought-graph-updated", { detail: { graphId } }));
  } catch (err) {
    console.warn("[writeTools] autoLinkThoughtNodes failed:", err);
  }
}