// src/features/sharing/lib/sharedReaderCore.ts
//
// M6 slice 6.4: the state machine of the open share (its tree and the note being read), with the
// loaders INJECTED so it is node-testable. Memory only (decision 219). Nothing here touches the
// local database, the notes store or the tab stores (M6 isolation rule).

import type { StateCreator } from "zustand";
import type {
  ShareTreeResult,
  SharedNote,
  SharedNoteResult,
} from "@/features/sharing/lib/sharedLoadResult";
import type { TreeNode } from "@/features/sharing/lib/sharedRows";
import { collectTreeIds } from "@/features/sharing/lib/sharedTreeNav";

export type SharedErrorKind = "offline" | "other";
export type TreeStatus = "idle" | "loading" | "ready" | "error" | "no_access";
export type NoteStatus = "idle" | "loading" | "ready" | "error" | "no_access" | "gone";

export interface ReaderState {
  rootId: string | null;
  treeStatus: TreeStatus;
  tree: TreeNode | null;
  treeErrorKind: SharedErrorKind | null;
  noteId: string | null;
  noteStatus: NoteStatus;
  /** Kept while the next note loads, so the page does not flash empty. */
  note: SharedNote | null;
  noteErrorKind: SharedErrorKind | null;
  treeReq: number;
  noteReq: number;
  openShare: (rootId: string) => Promise<void>;
  selectNote: (noteId: string) => Promise<void>;
  /** Reloads the tree and the note being read. */
  refresh: () => Promise<void>;
  retryNote: () => Promise<void>;
  reset: () => void;
}

export interface ReaderLoaders {
  tree: (rootId: string) => Promise<ShareTreeResult>;
  note: (noteId: string) => Promise<SharedNoteResult>;
}

const FAIL: { ok: false; reason: "error"; offline: boolean } = { ok: false, reason: "error", offline: false };

export function sharedReaderCreator(loaders: ReaderLoaders): StateCreator<ReaderState> {
  return (set, get) => {
    async function loadTree(rootId: string): Promise<boolean> {
      const id = get().treeReq + 1;
      set({ treeReq: id, treeStatus: "loading", treeErrorKind: null });
      let res: ShareTreeResult;
      try {
        res = await loaders.tree(rootId);
      } catch {
        res = FAIL;
      }
      if (get().treeReq !== id || get().rootId !== rootId) return false; // superseded
      if (res.ok) {
        set({ treeStatus: "ready", tree: res.tree, treeErrorKind: null });
        return true;
      }
      if (res.reason === "no_access") {
        set({ treeStatus: "no_access", tree: null, note: null, noteId: null, noteStatus: "idle" });
      } else {
        set({
          treeStatus: "error",
          tree: null,
          note: null,
          noteId: null,
          noteStatus: "idle",
          treeErrorKind: res.offline ? "offline" : "other",
        });
      }
      return false;
    }

    return {
      rootId: null,
      treeStatus: "idle",
      tree: null,
      treeErrorKind: null,
      noteId: null,
      noteStatus: "idle",
      note: null,
      noteErrorKind: null,
      treeReq: 0,
      noteReq: 0,

      openShare: async (rootId) => {
        set({
          rootId,
          tree: null,
          note: null,
          noteId: null,
          noteStatus: "idle",
          noteErrorKind: null,
          noteReq: get().noteReq + 1,
        });
        if (await loadTree(rootId)) await get().selectNote(rootId);
      },

      selectNote: async (noteId) => {
        const { rootId, tree } = get();
        if (!rootId || !tree) return;
        const req = get().noteReq + 1;
        if (!collectTreeIds(tree).has(noteId)) {
          set({ noteReq: req, noteId, noteStatus: "gone", noteErrorKind: null });
          return;
        }
        set({ noteReq: req, noteId, noteStatus: "loading", noteErrorKind: null });
        let res: SharedNoteResult;
        try {
          res = await loaders.note(noteId);
        } catch {
          res = FAIL;
        }
        if (get().noteReq !== req) return; // a newer selection, a reset, or a refresh
        if (res.ok) {
          set({ note: res.note, noteStatus: "ready", noteErrorKind: null });
        } else if (res.reason === "no_access") {
          // The root itself being unreadable means the whole share is gone.
          if (noteId === rootId) set({ treeStatus: "no_access", tree: null, note: null, noteId: null, noteStatus: "idle" });
          else set({ note: null, noteStatus: "gone" });
        } else {
          set({ note: null, noteStatus: "error", noteErrorKind: res.offline ? "offline" : "other" });
        }
      },

      refresh: async () => {
        const { rootId, noteId } = get();
        if (!rootId) return;
        if (!(await loadTree(rootId))) return;
        const tree = get().tree;
        const keep = noteId && tree && collectTreeIds(tree).has(noteId) ? noteId : rootId;
        await get().selectNote(keep);
      },

      retryNote: async () => {
        const { noteId } = get();
        if (noteId) await get().selectNote(noteId);
      },

      reset: () =>
        set({
          rootId: null,
          treeStatus: "idle",
          tree: null,
          treeErrorKind: null,
          noteId: null,
          noteStatus: "idle",
          note: null,
          noteErrorKind: null,
          treeReq: get().treeReq + 1,
          noteReq: get().noteReq + 1,
        }),
    };
  };
}
