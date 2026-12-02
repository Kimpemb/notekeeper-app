// src/features/sharing/store/useSharedWithMeStore.ts
//
// M6 slice 6.3: in-memory store of the "Shared with me" view. Never persisted; reset when the
// view closes. The state machine lives in sharedWithMeStoreCore.ts (node-tested).

import { create } from "zustand";
import { loadSharedWithMe } from "@/features/sharing/lib/sharedWithMeLive";
import {
  sharedWithMeCreator,
  type SharedWithMeState,
} from "@/features/sharing/lib/sharedWithMeStoreCore";

export const useSharedWithMeStore = create<SharedWithMeState>(sharedWithMeCreator(loadSharedWithMe));
