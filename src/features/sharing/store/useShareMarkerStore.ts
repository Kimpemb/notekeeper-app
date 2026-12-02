// src/features/sharing/store/useShareMarkerStore.ts
//
// M5 slice 5.6: which source notes are shared right now, and with how many people. Kept in
// app_settings (key share_marker:<source note id>) so the sidebar can show it at once and
// offline. The share dialog is the only writer: it sets the marker when it sees or creates an
// active share and clears it when it sees none or after Unlink / Stop sharing. If another device
// changes the share, the marker is corrected the next time the dialog is opened.

import { create } from "zustand";
import { getDb } from "@/features/notes/db/client";
import {
  SHARE_MARKER_PREFIX,
  decodeMarker,
  encodeMarker,
  markerKey,
  sourceIdFromKey,
} from "@/features/sharing/lib/shareMarker";

interface MarkerState {
  /** Source note id -> number of people with access. */
  marks: ReadonlyMap<string, number>;
  loaded: boolean;
  loading: boolean;
  load: () => Promise<void>;
  set: (sourceNoteId: string, people: number) => Promise<void>;
  clear: (sourceNoteId: string) => Promise<void>;
}

export const useShareMarkerStore = create<MarkerState>((set, get) => ({
  marks: new Map<string, number>(),
  loaded: false,
  loading: false,
  load: async () => {
    if (get().loading) return;
    set({ loading: true });
    try {
      const db = await getDb();
      const rows = await db.select<{ key: string; value: string }[]>(
        `SELECT key, value FROM app_settings WHERE substr(key, 1, $1) = $2`,
        [SHARE_MARKER_PREFIX.length, SHARE_MARKER_PREFIX]
      );
      const marks = new Map<string, number>();
      for (const r of rows) {
        const id = sourceIdFromKey(r.key);
        if (id) marks.set(id, decodeMarker(r.value));
      }
      set({ marks, loaded: true, loading: false });
    } catch (err) {
      console.warn("[sharing] could not load the share markers:", err);
      set({ loaded: true, loading: false });
    }
  },
  set: async (sourceNoteId, people) => {
    if (get().marks.get(sourceNoteId) === people) return;
    try {
      const db = await getDb();
      await db.execute(
        `INSERT INTO app_settings (key, value) VALUES ($1, $2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [markerKey(sourceNoteId), encodeMarker(people)]
      );
      const next = new Map(get().marks);
      next.set(sourceNoteId, people);
      set({ marks: next });
    } catch (err) {
      console.warn("[sharing] could not save a share marker:", err);
    }
  },
  clear: async (sourceNoteId) => {
    if (!get().marks.has(sourceNoteId)) return;
    try {
      const db = await getDb();
      await db.execute(`DELETE FROM app_settings WHERE key = $1`, [markerKey(sourceNoteId)]);
      const next = new Map(get().marks);
      next.delete(sourceNoteId);
      set({ marks: next });
    } catch (err) {
      console.warn("[sharing] could not clear a share marker:", err);
    }
  },
}));
