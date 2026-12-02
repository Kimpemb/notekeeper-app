// src/features/sharing/store/useSharedReaderStore.ts
//
// M6 slice 6.4: in-memory store of the share being read (tree and current note). Never persisted;
// reset when the view closes or the selected share changes. The state machine lives in
// sharedReaderCore.ts (node-tested).

import { create } from "zustand";
import { loadShareTree, loadSharedNote } from "@/features/sharing/lib/sharedWithMeLive";
import { sharedReaderCreator, type ReaderState } from "@/features/sharing/lib/sharedReaderCore";

export const useSharedReaderStore = create<ReaderState>(
  sharedReaderCreator({ tree: loadShareTree, note: loadSharedNote })
);
