// src/features/sharing/store/useCopyIdStore.ts
//
// M4.5c: the ids of published copies on this device, read from the local mirror table
// publish_links. Loaded once on first use and reloaded after a publish or a mirror pull.

import { create } from "zustand";
import { listCopyNoteIds } from "@/features/sharing/lib/publishMirror";

interface CopyIdState {
  ids: ReadonlySet<string>;
  loaded: boolean;
  loading: boolean;
  load: () => Promise<void>;
}

export const useCopyIdStore = create<CopyIdState>((set, get) => ({
  ids: new Set<string>(),
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const ids = await listCopyNoteIds();
      set({ ids, loaded: true, loading: false });
    } catch (err) {
      // The mirror tables may not exist yet on a very old vault; nothing is hidden then.
      console.warn("[sharing] could not load the copy ids:", err);
      set({ loaded: true, loading: false });
    }
  },
}));
