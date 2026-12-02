// src/features/sharing/lib/sharedWithMeStoreCore.ts
//
// M6 slice 6.3: the state machine of the "Shared with me" view, with the list loader INJECTED so
// it is node-testable. Memory only (decision 219): nothing here is persisted, and nothing here
// touches the local database, the notes store or the tab stores (M6 isolation rule).

import type { StateCreator } from "zustand";
import type { SharedListResult } from "@/features/sharing/lib/sharedLoadResult";
import type { SharedShare } from "@/features/sharing/lib/sharedRows";

export type SharedViewStatus = "idle" | "loading" | "ready" | "error";
export type SharedErrorKind = "offline" | "other";

export interface SharedWithMeState {
  status: SharedViewStatus;
  /** Kept while a refresh is running; cleared on an error so nothing stale stays on screen. */
  items: SharedShare[];
  errorKind: SharedErrorKind | null;
  selectedRootId: string | null;
  /** Counts loads (and resets). An answer for an older request is ignored (6.3-C). */
  requestId: number;
  load: () => Promise<void>;
  select: (rootId: string) => void;
  reset: () => void;
}

export type ListLoader = () => Promise<SharedListResult>;

export function sharedWithMeCreator(loader: ListLoader): StateCreator<SharedWithMeState> {
  return (set, get) => ({
    status: "idle",
    items: [],
    errorKind: null,
    selectedRootId: null,
    requestId: 0,

    load: async () => {
      const id = get().requestId + 1;
      set({ requestId: id, status: "loading", errorKind: null });
      let res: SharedListResult;
      try {
        res = await loader();
      } catch {
        res = { ok: false, reason: "error", offline: false };
      }
      if (get().requestId !== id) return; // a newer load or a reset happened meanwhile
      if (res.ok) {
        const keep = res.items.some((i) => i.rootId === get().selectedRootId);
        set({
          status: "ready",
          items: res.items,
          errorKind: null,
          selectedRootId: keep ? get().selectedRootId : null,
        });
      } else {
        set({
          status: "error",
          items: [],
          errorKind: res.offline ? "offline" : "other",
          selectedRootId: null,
        });
      }
    },

    select: (rootId) => {
      if (get().items.some((i) => i.rootId === rootId)) set({ selectedRootId: rootId });
    },

    reset: () =>
      set({
        status: "idle",
        items: [],
        errorKind: null,
        selectedRootId: null,
        requestId: get().requestId + 1,
      }),
  });
}
