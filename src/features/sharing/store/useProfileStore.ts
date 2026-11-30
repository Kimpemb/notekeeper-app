// src/features/sharing/store/useProfileStore.ts
//
// M3 (handles) - the signed-in user's own profile (handle and display name).
import { create } from "zustand";
import { claimHandle, fetchMyProfile, type Profile } from "@/features/sharing/lib/handlesLive";

interface ProfileStore {
  profile: Profile | null;
  /** true once a load finished (with or without a profile). */
  loaded: boolean;
  loading: boolean;
  /** Set when the last load failed; the claim form is not shown then. */
  loadError: string | null;

  load: () => Promise<void>;
  claim: (handle: string, displayName: string) => Promise<{ error: string | null }>;
  clear: () => void;
}

export const useProfileStore = create<ProfileStore>((set, get) => ({
  profile: null,
  loaded: false,
  loading: false,
  loadError: null,

  load: async () => {
    if (get().loading) return;
    set({ loading: true, loadError: null });
    const { profile, error } = await fetchMyProfile();
    if (error) set({ loading: false, loaded: false, loadError: error });
    else set({ profile, loaded: true, loading: false });
  },

  claim: async (handle, displayName) => {
    const { profile, error } = await claimHandle(handle, displayName);
    if (error || !profile) return { error: error ?? "Could not save the handle." };
    set({ profile, loaded: true, loadError: null });
    return { error: null };
  },

  clear: () => set({ profile: null, loaded: false, loading: false, loadError: null }),
}));
