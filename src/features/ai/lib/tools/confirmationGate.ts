// src/features/ai/lib/tools/confirmationGate.ts
//
// Zustand store for pending write operations.
// Holds write tool calls between model proposal and user decision.
// Executes writes only after explicit user confirmation.
// Manages the 60-second undo window after execution.

import { create } from "zustand";
import {
  readStateSignature,
  executeAppendToNote,
  executeInsertInNote,
  executeReplaceInNote,
  executeRewriteNote,
  executeRestoreNoteVersion,
  executeDeleteBlocksInNote,
  executeCreateNote,
  executeMoveNote,
  executeRenameNote,
  executeCreateCalendarEvents,
  executeDeleteCalendarEvent,
  executeUpdateGoal,
  executeLinkNoteToEvent,
  executeUpdateCalendarEvent,
  executeCreateGoal,
  executeDeleteGoal,
  executeCreateCoverableUnits,
  executeLinkNoteToGoal,
  executeUnlinkNoteFromGoal,
  undoAppendToNote,
  undoInsertInNote,
  undoReplaceInNote,
  undoRewriteNote,
  undoRestoreNoteVersion,
  undoDeleteBlocksInNote,
  undoCreateNote,
  undoMoveNote,
  undoRenameNote,
  undoCreateCalendarEvents,
  undoDeleteCalendarEvent,
  undoUpdateGoal,
  undoLinkNoteToEvent,
  undoUpdateCalendarEvent,
  undoCreateGoal,
  undoDeleteGoal,
  undoCreateCoverableUnits,
  undoLinkNoteToGoal,
  undoUnlinkNoteFromGoal,
  autoLinkNoteToGoal,
  executeCreateThoughtNode,
  executeCreateThoughtEdge,
  executeUpdateThoughtNodeState,
  undoCreateThoughtNode,
  undoCreateThoughtEdge,
  undoUpdateThoughtNodeState,
  type CreateThoughtNodeInput,
  type CreateThoughtEdgeInput,
  type UpdateThoughtNodeStateInput,
  type CreateThoughtNodeUndoData,
  type CreateThoughtEdgeUndoData,
  type UpdateThoughtNodeStateUndoData,
  type AppendToNoteInput,
  type InsertInNoteInput,
  type ReplaceInNoteInput,
  type RewriteNoteInput,
  type RestoreNoteVersionInput,
  type DeleteBlocksInNoteInput,
  type CreateNoteInput,
  type MoveNoteInput,
  type RenameNoteInput,
  type CreateCalendarEventsInput,
  type DeleteCalendarEventInput,
  type UpdateGoalInput,
  type LinkNoteToEventInput,
  type UpdateCalendarEventInput,
  type CreateGoalInput,
  type DeleteGoalInput,
  type CreateCoverableUnitsInput,
  type LinkNoteToGoalInput,
  type UnlinkNoteFromGoalInput,
  type AppendToNoteUndoData,
  type InsertInNoteUndoData,
  type ReplaceInNoteUndoData,
  type RewriteNoteUndoData,
  type RestoreNoteVersionUndoData,
  type DeleteBlocksInNoteUndoData,
  type CreateNoteUndoData,
  type MoveNoteUndoData,
  type RenameNoteUndoData,
  type CreateCalendarEventsUndoData,
  type DeleteCalendarEventUndoData,
  type UpdateGoalUndoData,
  type LinkNoteToEventUndoData,
  type UpdateCalendarEventUndoData,
  type CreateGoalUndoData,
  type DeleteGoalUndoData,
  type CreateCoverableUnitsUndoData,
  type LinkNoteToGoalUndoData,
  type UnlinkNoteFromGoalUndoData,
} from "./writeTools";
import type { CalendarConflict } from "./writeTools";
import { undoVerdict, UNDO_BLOCKED_MESSAGE, NOTE_EDIT_TOOLS } from "./autoApply";
import { recordAiEdit } from "./aiEditLog";
import { withNoteWrite } from "@/features/editor/lib/noteWrite";
import { packUnitsIntoSessionsSorted } from "@/features/scheduler/lib/coveragePacker";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface WritePreview {
  title:         string;          // "Write to [note title]", "Create 5 calendar events", etc.
  description:   string;          // "Inserting after heading X", "Deleting event on Mon Jun 16", etc.
  content:       string;          // truncated to 200 words for display
  fullContent?:  string;          // set when content was truncated
  isDestructive: boolean;         // drives red Apply button
  isBatch:       boolean;         // drives table preview variant
  conflicts?:    CalendarConflict[];
  wordCount:     number;
}

export type PendingWriteStatus =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "executed"
  | "undone"
  | "error";

export interface PendingWrite {
  id:                  string;
  batchId:             string;        // shared by all writes proposed in the same model turn
  noteId:              string;        // which chat session proposed this — scopes the gate per note
  toolName:            string;
  toolInput:           unknown;
  preview:             WritePreview;
  status:              PendingWriteStatus;
  assistantMessageId:  string;        // which chat message triggered this
  createdAt:           number;        // Date.now() at proposal — drives stale-pending expiry
  undoData?:           unknown;       // populated after execution
  undoExpiry?:         number;        // Date.now() + 60_000
  insertedViaFallback?: boolean;      // set when insertInNote fell back to append
  resultNote?:         string;        // detail the model should relay (e.g. what a rewrite kept)
  autoApplied?:        boolean;       // applied without a card (reversible note edits); shown as a one-line row
  signatureAfter?:     string;        // text-and-structure signature of the note right after an auto-applied edit; Undo needs it to still match
  undoBlocked?:        string;        // why Undo was refused (the note changed since)
  errorMessage?:       string;
  createdEvents?:      { id: string; title: string; date: string; time: string | null }[];
  coverageAssignments?: { eventId: string; unitTitles: string[] }[];
  unassignedUnitTitles?: string[];
}

// ─── Resolver callbacks ───────────────────────────────────────────────────────
// The tool loop in chat.ts awaits a decision per pending write.
// These callbacks let confirmWrite / cancelWrite signal the loop.

type ResolveDecision = (decision: "confirmed" | "cancelled") => void;
const _pendingResolvers = new Map<string, ResolveDecision>();

// ─── Store ────────────────────────────────────────────────────────────────────

interface ConfirmationGateState {
  pendingWrites: Map<string, PendingWrite>;
  // Batches whose review modal the user closed with "decide later". Kept here, not in
  // ChatPanel state: the chat embedded in the Thought Graph unmounts whenever you leave
  // thought mode, and component state would forget the dismissal and reopen the modal.
  dismissedBatchIds: Set<string>;
  // Mirrors the "AI auto-applies note edits" app setting. Lives here so chat.ts can read it
  // without importing the settings store (which needs a DOM). ChatPanel keeps it in sync.
  autoApplyNoteEdits: boolean;
  setAutoApplyNoteEdits: (on: boolean) => void;

  addPendingWrite:   (write: PendingWrite) => void;
  dismissBatch:      (batchId: string) => void;
  confirmWrite:      (id: string) => Promise<void>;
  confirmBatch:      (batchId: string) => Promise<void>;
  cancelWrite:       (id: string) => void;
  detachWritesFromMessage: (messageId: string) => void;
  undoWrite:         (id: string) => Promise<void>;
  clearExpiredUndos: () => void;
  clearStalePending: () => void;
  clearAll:          () => void;

  // internal
  _setPendingWrite: (write: PendingWrite) => void;
}

export const useConfirmationGate = create<ConfirmationGateState>((set, get) => ({
  pendingWrites: new Map(),
  dismissedBatchIds: new Set(),
  autoApplyNoteEdits: true,
  setAutoApplyNoteEdits(on) { set({ autoApplyNoteEdits: on }); },

  // ── dismissBatch ────────────────────────────────────────────────────────────
  dismissBatch(batchId) {
    set((s) => {
      if (s.dismissedBatchIds.has(batchId)) return s;
      const next = new Set(s.dismissedBatchIds);
      next.add(batchId);
      return { dismissedBatchIds: next };
    });
  },

  // ── addPendingWrite ─────────────────────────────────────────────────────────
  addPendingWrite(write) {
    set((s) => {
      const next = new Map(s.pendingWrites);
      next.set(write.id, write);
      return { pendingWrites: next };
    });
  },

  // ── _setPendingWrite ────────────────────────────────────────────────────────
  _setPendingWrite(write) {
    set((s) => {
      const next = new Map(s.pendingWrites);
      next.set(write.id, write);
      return { pendingWrites: next };
    });
  },

  // ── confirmWrite ────────────────────────────────────────────────────────────
  async confirmWrite(id) {
    const { pendingWrites, _setPendingWrite } = get();
    const pw = pendingWrites.get(id);
    if (!pw || pw.status !== "pending") return;

    _setPendingWrite({ ...pw, status: "confirmed" });

    try {
      console.log("[confirmWrite] FULL toolInput:", pw.toolInput);
      console.log("[confirmWrite] dispatching:", pw.toolName, JSON.stringify(pw.toolInput).slice(0, 300));
      const startedAt = Date.now(); // before the write, so the state it produces sorts after this moment
      const result = await inNoteWrite(pw.toolName, pw.toolInput, () => dispatch(pw.toolName, pw.toolInput));
      console.log("[confirmWrite] result:", JSON.stringify(result).slice(0, 300));

      if (!result.success) {
        _setPendingWrite({
          ...pw,
          status:       "error",
          errorMessage: result.error ?? "Write failed.",
        });
        _pendingResolvers.get(id)?.("cancelled");
        _pendingResolvers.delete(id);
        return;
      }

      // Remember when this AI edit started, so "the version from before it" can be found later.
      if (NOTE_EDIT_TOOLS.has(pw.toolName) || pw.toolName === "restoreNoteVersion") {
        const nid = (result.undoData as { noteId?: string } | undefined)?.noteId;
        if (nid) recordAiEdit(nid, startedAt);
      }

      // Auto-applied note edits have no 60-second window: Undo stays available while the
      // note is exactly as the AI left it (see undoWrite).
      let signatureAfter: string | undefined;
      if (pw.autoApplied) {
        signatureAfter = (await readStateSignature(pw.toolName, result.undoData).catch(() => null)) ?? undefined;
      }

      _setPendingWrite({
        ...pw,
        status:              "executed",
        undoData:            result.undoData,
        undoExpiry:          pw.autoApplied ? undefined : Date.now() + 60_000,
        signatureAfter,
        insertedViaFallback: result.insertedViaFallback ?? pw.insertedViaFallback,
        resultNote:          (result as unknown as { resultNote?: string }).resultNote,
        createdEvents:       (result as unknown as { createdEvents?: PendingWrite["createdEvents"] }).createdEvents,
        coverageAssignments: (result as unknown as { coverageAssignments?: PendingWrite["coverageAssignments"] }).coverageAssignments,
        unassignedUnitTitles: (result as unknown as { unassignedUnitTitles?: PendingWrite["unassignedUnitTitles"] }).unassignedUnitTitles,
      });

      // Batch auto-link — a createGoal and createNote proposed in the same
      // model turn (same batchId) get linked automatically once BOTH have
      // executed. Order-independent: whichever of the pair finishes second
      // triggers the link, checking siblings already marked "executed".
      if (pw.toolName === "createGoal") {
        const goalId = (result.undoData as CreateGoalUndoData)?.goalId;
        if (goalId) {
          const siblingNotes = [...get().pendingWrites.values()].filter(
            (w) => w.batchId === pw.batchId && w.toolName === "createNote" && w.status === "executed"
          );
          for (const nw of siblingNotes) {
            const noteId = (nw.undoData as CreateNoteUndoData)?.noteId;
            if (noteId) await autoLinkNoteToGoal(goalId, noteId);
          }
        }
      }
      if (pw.toolName === "createNote") {
        const noteId = (result.undoData as CreateNoteUndoData)?.noteId;
        if (noteId) {
          const siblingGoals = [...get().pendingWrites.values()].filter(
            (w) => w.batchId === pw.batchId && w.toolName === "createGoal" && w.status === "executed"
          );
          for (const gw of siblingGoals) {
            const goalId = (gw.undoData as CreateGoalUndoData)?.goalId;
            if (goalId) await autoLinkNoteToGoal(goalId, noteId);
          }
        }
      }

      _pendingResolvers.get(id)?.("confirmed");
      _pendingResolvers.delete(id);
    } catch (err) {
      _setPendingWrite({
        ...pw,
        status:       "error",
        errorMessage: err instanceof Error ? err.message : "Write failed.",
      });
      _pendingResolvers.get(id)?.("cancelled");
      _pendingResolvers.delete(id);
    }
  },

  // ── confirmBatch ────────────────────────────────────────────────────────────
  // Approves every still-pending write sharing a batchId, in the order they
  // were proposed. Sequential (not Promise.all) — mirrors the existing
  // per-item execution model and avoids race conditions when later writes in
  // a batch depend on earlier ones (e.g. a note created earlier in the batch).
  async confirmBatch(batchId) {
    const { pendingWrites, confirmWrite } = get();
    const batchWrites = [...pendingWrites.values()]
      .filter((pw) => pw.batchId === batchId && pw.status === "pending")
      .sort((a, b) => a.createdAt - b.createdAt);

    for (const pw of batchWrites) {
      await confirmWrite(pw.id);
    }
  },

  // ── cancelWrite ─────────────────────────────────────────────────────────────
  cancelWrite(id) {
    const { pendingWrites, _setPendingWrite } = get();
    const pw = pendingWrites.get(id);
    if (!pw || pw.status !== "pending") return;

    _setPendingWrite({ ...pw, status: "cancelled" });

    _pendingResolvers.get(id)?.("cancelled");
    _pendingResolvers.delete(id);
  },

  // ── detachWritesFromMessage ─────────────────────────────────────────────────
  // Retry reuses the assistant message, so the first attempt's writes would otherwise
  // keep showing under the new reply. Waiting cards are cancelled; finished writes stay
  // (still undoable from the Recent AI changes list) but no longer belong to any message.
  detachWritesFromMessage(messageId) {
    const { pendingWrites } = get();
    for (const pw of [...pendingWrites.values()]) {
      if (pw.assistantMessageId !== messageId) continue;
      if (pw.status === "pending") {
        get().cancelWrite(pw.id);
        continue;
      }
      get()._setPendingWrite({ ...(get().pendingWrites.get(pw.id) ?? pw), assistantMessageId: `${messageId}:earlier-attempt` });
    }
  },

  // ── undoWrite ───────────────────────────────────────────────────────────────
  async undoWrite(id) {
    const { pendingWrites, _setPendingWrite } = get();
    const pw = pendingWrites.get(id);
    if (!pw || pw.status !== "executed") return;
    if (!pw.autoApplied && (!pw.undoExpiry || Date.now() > pw.undoExpiry)) return;

    try {
      // The check runs inside the note write, after pending typing is saved, so
      // Undo can't overwrite words that hadn't reached the database yet.
      await inNoteWrite(pw.toolName, pw.undoData, async () => {
        // Auto-applied edits can be undone at any time, but never over newer changes.
        if (pw.autoApplied) {
          const current = await readStateSignature(pw.toolName, pw.undoData).catch(() => null);
          const verdict = undoVerdict(pw.signatureAfter, current);
          if (verdict !== "ok") {
            console.warn("[undo] refused:", verdict, {
              expectedLines: pw.signatureAfter?.split("\n").length,
              currentLines:  current?.split("\n").length,
            });
            const latest = get().pendingWrites.get(id) ?? pw;
            _setPendingWrite({ ...latest, undoBlocked: UNDO_BLOCKED_MESSAGE[verdict] });
            return;
          }
        }

        await dispatchUndo(pw.toolName, pw.undoData);

        const latest = get().pendingWrites.get(id) ?? pw;
        _setPendingWrite({ ...latest, status: "undone", undoBlocked: undefined });
      });
    } catch (err) {
      console.error("[confirmationGate] undo failed:", err);
      // Don't change status — let the user retry or accept the state
    }
  },

  // ── clearExpiredUndos ───────────────────────────────────────────────────────
  clearExpiredUndos() {
    const { pendingWrites } = get();
    const now = Date.now();
    let changed = false;
    const next = new Map(pendingWrites);
    for (const [id, pw] of next) {
      if (pw.status === "executed" && pw.undoExpiry && now > pw.undoExpiry) {
        next.set(id, { ...pw, undoExpiry: undefined });
        changed = true;
      }
    }
    if (changed) set({ pendingWrites: next });
  },

  // ── clearStalePending ──────────────────────────────────────────────────────
  // Safety net: a "pending" write with no user decision after 5 minutes is
  // almost certainly orphaned (UI closed/remounted, session abandoned, etc).
  // Without this, an orphaned pending write blocks all future writes for that
  // note forever — the gate check in chat.ts has no other way to recover.
  clearStalePending() {
    const STALE_MS = 5 * 60 * 1000;
    const { pendingWrites } = get();
    const now = Date.now();
    let changed = false;
    const next = new Map(pendingWrites);
    for (const [id, pw] of next) {
      if (pw.status === "pending" && now - pw.createdAt > STALE_MS) {
        next.set(id, { ...pw, status: "cancelled" });
        _pendingResolvers.get(id)?.("cancelled");
        _pendingResolvers.delete(id);
        changed = true;
      }
    }
    if (changed) set({ pendingWrites: next });
  },

  // ── clearAll ────────────────────────────────────────────────────────────────
  clearAll() {
    // Reject any pending resolvers so tool loops don't hang
    for (const resolve of _pendingResolvers.values()) {
      resolve("cancelled");
    }
    _pendingResolvers.clear();
    set({ pendingWrites: new Map(), dismissedBatchIds: new Set() });
  },
}));

// ─── Public awaitable gate ────────────────────────────────────────────────────
// Called from the tool loop in chat.ts.
// Returns a promise that resolves once the user confirms or cancels.

export function awaitWriteDecision(
  writeId: string
): Promise<"confirmed" | "cancelled"> {
  return new Promise((resolve) => {
    // An auto-applied write is executed before the loop starts waiting on it, so its
    // resolver would never be called. Answer from the stored status instead.
    const status = useConfirmationGate.getState().pendingWrites.get(writeId)?.status;
    if (status === "executed" || status === "undone") { resolve("confirmed"); return; }
    if (status === "error" || status === "cancelled") { resolve("cancelled"); return; }
    _pendingResolvers.set(writeId, resolve);
  });
}

// ─── Preview builder ──────────────────────────────────────────────────────────
// Builds the WritePreview shown in ConfirmationCard from raw tool input.
// Called in chat.ts before addPendingWrite.

export function buildWritePreview(
  toolName:   string,
  toolInput:  Record<string, unknown>,
  noteTitleMap: Map<string, string>,   // noteId → title, pre-fetched by chat.ts
  conflicts?: CalendarConflict[],
  deletedBlocksText?: string,          // pre-fetched real content for deleteBlocksInNote
  restoreSummary?: string,             // pre-fetched "saved when, how big, what differs" for restoreNoteVersion
  anchorText?: string,                 // pre-fetched text of the block insertInNote goes after
): WritePreview {
  switch (toolName) {

    case "appendToNote": {
      const noteId  = toolInput.note_id as string;
      const content = toolInput.content as string;
      const heading = toolInput.heading as string | undefined;
      const title   = noteTitleMap.get(noteId) ?? noteId;
      const full    = heading ? `## ${heading}\n\n${content}` : content;
      return {
        title:         `Write to "${title}"`,
        description:   heading ? `Appending under new heading "${heading}"` : "Appending to end of note",
        ...truncateContent(full),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "insertInNote": {
      const noteId      = toolInput.note_id as string;
      const content     = toolInput.content as string;
      const afterBlock   = toolInput.after_block_id as string | undefined;
      const title        = noteTitleMap.get(noteId) ?? noteId;
      const description  = toolInput.at_start === true
        ? "Inserting at the top of the note"
        : afterBlock
        ? anchorText ? `Inserting after \u201c${anchorText}\u201d` : "Inserting after a chosen block"
        : "No position given";
      return {
        title:         `Write to "${title}"`,
        description,
        ...truncateContent(content),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "replaceInNote": {
      const noteId     = toolInput.note_id as string;
      const oldContent = toolInput.old_content as string;
      const newContent = toolInput.new_content as string;
      const title      = noteTitleMap.get(noteId) ?? noteId;
      // Show old → new as the "content" for the diff preview
      const diffPreview = `**Before:**\n${oldContent}\n\n**After:**\n${newContent}`;
      return {
        title:         `Replace in "${title}"`,
        description:   "Replacing existing content",
        ...truncateContent(diffPreview),
        isDestructive: true,
        isBatch:       false,
      };
    }

    case "rewriteNote": {
      const noteId  = toolInput.note_id as string;
      const content = String(toolInput.content ?? "");
      const title   = noteTitleMap.get(noteId) ?? noteId;
      return {
        title:         `Rewrite "${title}"`,
        description:   "Replacing the whole note in one step. The previous version stays in version history.",
        ...truncateContent(content),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "restoreNoteVersion": {
      const noteId = toolInput.note_id as string;
      const title  = noteTitleMap.get(noteId) ?? noteId;
      return {
        title:         `Restore earlier version of "${title}"`,
        description:   restoreSummary
          ? `${restoreSummary} The current content is saved as a new version first, so this can be undone.`
          : "The current content is saved as a new version first, so this can be undone.",
        ...truncateContent(restoreSummary ?? `Restore version ${String(toolInput.version_id ?? "").slice(0, 8)}`),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "deleteBlocksInNote": {
      const noteId  = toolInput.note_id as string;
      const fromId  = toolInput.from_block_id as string;
      const toId    = toolInput.to_block_id as string;
      const title   = noteTitleMap.get(noteId) ?? noteId;
      const single  = fromId === toId;
      const description = single ? "Deleting 1 block" : "Deleting a range of blocks";
      if (deletedBlocksText) {
        return {
          title:         `Delete ${single ? "block" : "blocks"} in "${title}"`,
          description,
          ...truncateContent(deletedBlocksText),
          isDestructive: true,
          isBatch:       false,
        };
      }
      // Fallback — real content couldn't be resolved (note deleted mid-flow,
      // malformed doc, etc). Raw ids are better than nothing here.
      return {
        title:         `Delete ${single ? "block" : "blocks"} in "${title}"`,
        description:   single
          ? `Deleting block ${fromId}`
          : `Deleting blocks from ${fromId} through ${toId}`,
        content:       single ? `Block: ${fromId}` : `From: ${fromId}\nTo: ${toId}`,
        wordCount:     single ? 2 : 4,
        isDestructive: true,
        isBatch:       false,
      };
    }

    case "createNote": {
      const noteTitle = toolInput.title as string;
      const content    = toolInput.content as string;
      const parentId   = toolInput.parent_id as string | undefined;
      const dest        = parentId ? (noteTitleMap.get(parentId) ?? parentId) : "root level";
      return {
        title:         `Create note "${noteTitle}"`,
        description:   `Will appear under "${dest}"`,
        ...truncateContent(content),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "createCalendarEvents": {
      let events: unknown[] = [];
      const rawEv = toolInput.events;
      if (Array.isArray(rawEv)) {
        events = rawEv;
      } else if (typeof rawEv === "string") {
        try { events = JSON.parse(rawEv); } catch { /* malformed */ }
      }
      const count = events.length;
      const contentStr = Array.isArray(rawEv) ? JSON.stringify(rawEv) : (rawEv as string ?? "[]");
      return {
        title:         `Create ${count} calendar event${count === 1 ? "" : "s"}`,
        description:   conflicts && conflicts.length > 0
          ? `${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} detected`
          : "No conflicts detected",
        content:       contentStr,
        wordCount:     count,
        isDestructive: false,
        isBatch:       true,
        conflicts,
      };
    }

    case "deleteCalendarEvent": {
      const eventId   = toolInput.event_id as string;
      const reason     = toolInput.reason as string | undefined;
      const eventTitle = noteTitleMap.get(eventId) ?? eventId;
      const dateTime   = noteTitleMap.get(`${eventId}::datetime`);
      return {
        title:         `Delete "${eventTitle}"`,
        description:   reason ? `Reason: ${reason}` : (dateTime ? `Scheduled: ${dateTime}` : "No reason given"),
        content:       dateTime ? `Deleting "${eventTitle}"\n${dateTime}` : `Deleting "${eventTitle}"`,
        wordCount:     4,
        isDestructive: true,
        isBatch:       false,
      };
    }

    case "updateGoal": {
      const goalId  = toolInput.goal_id as string;
      const goalTitle = noteTitleMap.get(goalId) ?? goalId;
      let updates: Record<string, unknown> = {};
      try {
        updates = JSON.parse(toolInput.updates as string);
      } catch { /* malformed */ }
      const fields  = Object.keys(updates).join(", ");
      const preview = Object.entries(updates)
        .map(([k, v]) => `**${k}:** ${String(v)}`)
        .join("\n");
      return {
        title:         `Update "${goalTitle}"`,
        description:   `Changing: ${fields || "no fields specified"}`,
        ...truncateContent(preview),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "updateCalendarEvent": {
      const eventId = toolInput.event_id as string;
      const eventTitle = noteTitleMap.get(eventId) ?? eventId;
      let updates: Record<string, unknown> = {};
      try {
        updates = JSON.parse(toolInput.updates as string);
      } catch { /* malformed */ }
      const fields  = Object.keys(updates).join(", ");
      const preview = Object.entries(updates)
        .map(([k, v]) => `**${k}:** ${String(v)}`)
        .join("\n");
      return {
        title:         `Update "${eventTitle}"`,
        description:   `Changing: ${fields || "no fields specified"}`,
        ...truncateContent(preview),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "moveNote": {
      const noteId   = toolInput.note_id as string;
      const parentId = toolInput.parent_id as string | undefined;
      const title    = noteTitleMap.get(noteId) ?? noteId;
      const dest     = parentId ? (noteTitleMap.get(parentId) ?? parentId) : "root level";
      return {
        title:         `Move "${title}"`,
        description:   `Moving to ${dest}`,
        content:       `Note: "${title}"\nDestination: ${dest}`,
        wordCount:     6,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "renameNote": {
      const noteId    = toolInput.note_id as string;
      const newTitle  = toolInput.new_title as string;
      const oldTitle  = noteTitleMap.get(noteId) ?? noteId;
      return {
        title:         `Rename "${oldTitle}" to "${newTitle}"`,
        description:   "Updating note title",
        content:       `From: "${oldTitle}"\nTo: "${newTitle}"`,
        wordCount:     6,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "createGoal": {
      const goalTitle  = toolInput.title as string;
      const targetDate = toolInput.target_date as string;
      let milestones: { title: string; date: string }[] = [];
      const rawMilestones = toolInput.milestones;
      if (Array.isArray(rawMilestones)) {
        milestones = rawMilestones;
      } else if (typeof rawMilestones === "string") {
        try { milestones = JSON.parse(rawMilestones); } catch { /* malformed */ }
      }
      const milestoneLines = milestones.length > 0
        ? milestones.map((m) => `- ${m.title} (${m.date})`).join("\n")
        : "No milestones";
      const preview = `**Target date:** ${targetDate}\n\n**Milestones:**\n${milestoneLines}`;
      const milestoneCountText = milestones.length > 0
        ? `${milestones.length} milestone${milestones.length === 1 ? "" : "s"}`
        : "No milestones";
      const conflictText = conflicts && conflicts.length > 0
        ? ` — ${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} detected`
        : "";
      return {
        title:         `Create goal "${goalTitle}"`,
        description:   milestoneCountText + conflictText,
        ...truncateContent(preview),
        isDestructive: false,
        isBatch:       false,
        conflicts,
      };
    }

    case "createCoverableUnits": {
      const goalId = toolInput.goal_id as string;
      const goalTitle = noteTitleMap.get(goalId) ?? goalId;

      let units: { title: string; effort_estimate_minutes: number }[] = [];
      const rawUnits = toolInput.units;
      if (Array.isArray(rawUnits)) {
        units = rawUnits;
      } else if (typeof rawUnits === "string") {
        try { units = JSON.parse(rawUnits); } catch { /* malformed */ }
      }

      let sessions: { event_id: string; capacity_minutes: number }[] = [];
      const rawSessions = toolInput.sessions;
      if (Array.isArray(rawSessions)) {
        sessions = rawSessions;
      } else if (typeof rawSessions === "string") {
        try { sessions = JSON.parse(rawSessions); } catch { /* malformed */ }
      }

      // Run the pure packer here too, purely for an accurate preview —
      // no DB writes happen until executeCreateCoverableUnits runs after
      // confirmation. Lets the user see the actual pack (including any
      // unassigned units) before approving, not just the raw unit list.
      const packed = packUnitsIntoSessionsSorted(
        units.map((u, i) => ({
          id: `preview-${i}`,
          position: i,
          title: u.title,
          effortEstimateMinutes: u.effort_estimate_minutes,
        })),
        sessions.map((s) => ({ eventId: s.event_id, capacityMinutes: s.capacity_minutes }))
      );

      const sessionLines = packed.sessions
        .map((s, i) => `Session ${i + 1} (${sessions[i]?.event_id ?? s.eventId}):\n` +
          (s.units.length > 0 ? s.units.map((u) => `  - ${u.title}`).join("\n") : "  (empty)"))
        .join("\n");
      const unassignedLines = packed.unassignedUnits.length > 0
        ? `\n\nUnassigned (insufficient session time):\n${packed.unassignedUnits.map((u) => `  - ${u.title}`).join("\n")}`
        : "";

      return {
        title:       `Break "${goalTitle}" into ${units.length} unit${units.length === 1 ? "" : "s"}`,
        description: packed.unassignedUnits.length > 0
          ? `${units.length} units across ${sessions.length} session(s) — ${packed.unassignedUnits.length} unassigned`
          : `${units.length} units across ${sessions.length} session(s)`,
        ...truncateContent(`${sessionLines}${unassignedLines}`),
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "deleteGoal": {
      const goalId    = toolInput.goal_id as string;
      const reason    = toolInput.reason as string | undefined;
      const goalTitle = noteTitleMap.get(goalId) ?? goalId;
      const milestoneCount = noteTitleMap.get(`${goalId}::milestoneCount`);
      return {
        title:         `Delete goal "${goalTitle}"`,
        description:   reason ?? (milestoneCount ? `Includes ${milestoneCount} milestone(s)` : "No reason given"),
        content:       milestoneCount
          ? `Deleting "${goalTitle}"\n${milestoneCount} milestone(s) will also be removed`
          : `Deleting "${goalTitle}"`,
        wordCount:     4,
        isDestructive: true,
        isBatch:       false,
      };
    }

    case "linkNoteToGoal": {
      const goalId    = toolInput.goal_id as string;
      const noteId    = toolInput.note_id as string;
      const goalTitle = noteTitleMap.get(goalId) ?? goalId;
      const noteTitle = noteTitleMap.get(noteId) ?? noteId;
      return {
        title:         `Link "${noteTitle}" to goal "${goalTitle}"`,
        description:   "Attaching note to goal",
        content:       `Note: "${noteTitle}"\nGoal: "${goalTitle}"`,
        wordCount:     6,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "unlinkNoteFromGoal": {
      const goalId    = toolInput.goal_id as string;
      const noteId    = toolInput.note_id as string;
      const goalTitle = noteTitleMap.get(goalId) ?? goalId;
      const noteTitle = noteTitleMap.get(noteId) ?? noteId;
      return {
        title:         `Unlink "${noteTitle}" from goal "${goalTitle}"`,
        description:   "Removing note-goal link",
        content:       `Note: "${noteTitle}"\nGoal: "${goalTitle}"`,
        wordCount:     6,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "createThoughtNode": {
      const type      = toolInput.type as string;
      const summary    = toolInput.summary as string;
      const typeLabel  = type.charAt(0).toUpperCase() + type.slice(1);
      return {
        title:         `Add thought node: ${typeLabel}`,
        description:   summary,
        content:       (toolInput.body as string) ?? summary,
        wordCount:     summary.split(/\s+/).length,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "createThoughtEdge": {
      const relation = (toolInput.relation as string).replace("_", " ");
      return {
        title:         `Link thought nodes: ${relation}`,
        description:   `Connecting two reasoning nodes`,
        content:       `From: ${toolInput.from_id}\nTo: ${toolInput.to_id}\nRelation: ${relation}`,
        wordCount:     6,
        isDestructive: false,
        isBatch:       false,
      };
    }

    case "updateThoughtNodeState": {
      const state = toolInput.state as string;
      return {
        title:         `Mark node as ${state}`,
        description:   `Changing thought node state`,
        content:       `New state: ${state}`,
        wordCount:     4,
        isDestructive: false,
        isBatch:       false,
      };
    }

    default:
      return {
        title:         toolName,
        description:   "",
        content:       JSON.stringify(toolInput, null, 2),
        wordCount:     0,
        isDestructive: false,
        isBatch:       false,
      };
  }
}

// ─── Content truncation ───────────────────────────────────────────────────────

function truncateContent(
  text: string,
  wordLimit = 200
): { content: string; fullContent?: string; wordCount: number } {
  const words    = text.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  if (wordCount <= wordLimit) {
    return { content: text, wordCount };
  }
  const truncated = words.slice(0, wordLimit).join(" ") + "…";
  return { content: truncated, fullContent: text, wordCount };
}

// ─── Write dispatcher ─────────────────────────────────────────────────────────

async function dispatch(
  toolName:  string,
  toolInput: unknown
): Promise<{
  success:             boolean;
  error?:              string;
  undoData?:           unknown;
  insertedViaFallback?: boolean;
  resultNote?:         string;
}> {
  const input = toolInput as Record<string, unknown>;

  switch (toolName) {
    case "appendToNote":
      return executeAppendToNote(toolInput as unknown as AppendToNoteInput);

    case "insertInNote":
      return executeInsertInNote(toolInput as unknown as InsertInNoteInput);

    case "replaceInNote":
      return executeReplaceInNote(toolInput as unknown as ReplaceInNoteInput);

    case "rewriteNote":
      return executeRewriteNote(toolInput as unknown as RewriteNoteInput);

    case "restoreNoteVersion":
      return executeRestoreNoteVersion(toolInput as unknown as RestoreNoteVersionInput);

    case "deleteBlocksInNote":
      return executeDeleteBlocksInNote(toolInput as unknown as DeleteBlocksInNoteInput);

    case "createNote":
      return executeCreateNote(toolInput as unknown as CreateNoteInput);

    case "createCalendarEvents": {
      let events: unknown[] = [];
      const raw = input.events;
      if (Array.isArray(raw)) {
        events = raw;
      } else if (typeof raw === "string") {
        try { events = JSON.parse(raw); } catch { /* malformed */ }
      }
      return executeCreateCalendarEvents({ events } as unknown as CreateCalendarEventsInput);
    }

    case "deleteCalendarEvent":
      return executeDeleteCalendarEvent(toolInput as unknown as DeleteCalendarEventInput);

    case "updateGoal": {
      let updates: Record<string, unknown> = {};
      try { updates = JSON.parse(input.updates as string); } catch { /* malformed */ }
      return executeUpdateGoal({
        goal_id: input.goal_id as string,
        updates,
      } as unknown as UpdateGoalInput);
    }

    case "moveNote":
      return executeMoveNote(toolInput as unknown as MoveNoteInput);

    case "renameNote":
      return executeRenameNote(toolInput as unknown as RenameNoteInput);

    case "createGoal":
      return executeCreateGoal(toolInput as unknown as CreateGoalInput);

    case "createCoverableUnits":
      return executeCreateCoverableUnits(toolInput as unknown as CreateCoverableUnitsInput);

    case "deleteGoal":
      return executeDeleteGoal(toolInput as unknown as DeleteGoalInput);

    case "linkNoteToGoal":
      return executeLinkNoteToGoal(toolInput as unknown as LinkNoteToGoalInput);

    case "unlinkNoteFromGoal":
      return executeUnlinkNoteFromGoal(toolInput as unknown as UnlinkNoteFromGoalInput);

    case "linkNoteToEvent":
      return executeLinkNoteToEvent(toolInput as unknown as LinkNoteToEventInput);

    case "updateCalendarEvent": {
      let updates: Record<string, unknown> = {};
      try { updates = JSON.parse(input.updates as string); } catch { /* malformed */ }
      return executeUpdateCalendarEvent({
        event_id: input.event_id as string,
        updates,
      } as unknown as UpdateCalendarEventInput);
    }

    case "createThoughtNode":
      return executeCreateThoughtNode(toolInput as unknown as CreateThoughtNodeInput);

    case "createThoughtEdge":
      return executeCreateThoughtEdge(toolInput as unknown as CreateThoughtEdgeInput);

    case "updateThoughtNodeState":
      return executeUpdateThoughtNodeState(toolInput as unknown as UpdateThoughtNodeStateInput);

    default:
      return { success: false, error: `Unknown tool: ${toolName}` };
  }
}

// ─── Note-content writes ──────────────────────────────────────────────────────
// Tools that change a note's body go through withNoteWrite; the rest run as is.

function inNoteWrite<T>(toolName: string, data: unknown, run: () => Promise<T>): Promise<T> {
  const changesBody = NOTE_EDIT_TOOLS.has(toolName)
    || toolName === "restoreNoteVersion" || toolName === "deleteBlocksInNote";
  const d = data as { note_id?: string; noteId?: string } | undefined;
  const noteId = d?.note_id ?? d?.noteId;
  return changesBody && noteId ? withNoteWrite(noteId, run) : run();
}

// ─── Undo dispatcher ──────────────────────────────────────────────────────────

async function dispatchUndo(toolName: string, undoData: unknown): Promise<void> {
  switch (toolName) {
    case "appendToNote":
      return undoAppendToNote(undoData as AppendToNoteUndoData);
    case "insertInNote":
      return undoInsertInNote(undoData as InsertInNoteUndoData);
    case "replaceInNote":
      return undoReplaceInNote(undoData as ReplaceInNoteUndoData);
    case "rewriteNote":
      return undoRewriteNote(undoData as RewriteNoteUndoData);
    case "restoreNoteVersion":
      return undoRestoreNoteVersion(undoData as RestoreNoteVersionUndoData);
    case "deleteBlocksInNote":
      return undoDeleteBlocksInNote(undoData as DeleteBlocksInNoteUndoData);
    case "createNote":
      return undoCreateNote(undoData as CreateNoteUndoData);
    case "createCalendarEvents":
      return undoCreateCalendarEvents(undoData as CreateCalendarEventsUndoData);
    case "deleteCalendarEvent":
      return undoDeleteCalendarEvent(undoData as DeleteCalendarEventUndoData);
    case "updateGoal":
      return undoUpdateGoal(undoData as UpdateGoalUndoData);
    case "moveNote":
      return undoMoveNote(undoData as MoveNoteUndoData);
    case "renameNote":
      return undoRenameNote(undoData as RenameNoteUndoData);
    case "createGoal":
      return undoCreateGoal(undoData as CreateGoalUndoData);
    case "createCoverableUnits":
      return undoCreateCoverableUnits(undoData as CreateCoverableUnitsUndoData);
    case "deleteGoal":
      return undoDeleteGoal(undoData as DeleteGoalUndoData);
    case "linkNoteToGoal":
      return undoLinkNoteToGoal(undoData as LinkNoteToGoalUndoData);
    case "unlinkNoteFromGoal":
      return undoUnlinkNoteFromGoal(undoData as UnlinkNoteFromGoalUndoData);
    case "linkNoteToEvent":
      return undoLinkNoteToEvent(undoData as LinkNoteToEventUndoData);
    case "updateCalendarEvent":
      return undoUpdateCalendarEvent(undoData as UpdateCalendarEventUndoData);
    case "createThoughtNode":
      return undoCreateThoughtNode(undoData as CreateThoughtNodeUndoData);
    case "createThoughtEdge":
      return undoCreateThoughtEdge(undoData as CreateThoughtEdgeUndoData);
    case "updateThoughtNodeState":
      return undoUpdateThoughtNodeState(undoData as UpdateThoughtNodeStateUndoData);
  }
}

// ─── Interval to expire undo windows ─────────────────────────────────────────

let _undoIntervalStarted = false;

export function startUndoExpiryInterval(): void {
  if (_undoIntervalStarted) return;
  _undoIntervalStarted = true;
  setInterval(() => {
    useConfirmationGate.getState().clearExpiredUndos();
    useConfirmationGate.getState().clearStalePending();
  }, 5_000);
}