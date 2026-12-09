// src/features/sharing/store/useFollowStore.ts
//
// Tier 2 (T2.3 + T2.4): what the app knows about the clones it follows. Rows and the last check
// plan feed the editor chip, the sidebar dot and the Updates dialog. Nothing here writes a note.
// The pure rules live in followCore / followView / followSchedule.

import { create } from "zustand";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import type { FollowCheckPlan } from "@/features/sharing/lib/followCore";
import { shouldRun, type CheckTrigger } from "@/features/sharing/lib/followSchedule";
import {
  buildRootViews,
  dotRoots,
  untrackedTops,
  type ForkNote,
  type LoadedFollowRow,
  type NoteDiff,
  type RootView,
} from "@/features/sharing/lib/followView";
import { fetchHandles, loadFollowRows, loadForkNotes, loadShareDiffs, runFollowCheck } from "@/features/sharing/lib/followLive";
import { applySafeUpdates } from "@/features/sharing/lib/followApply";
import { APPLY_FAILED, resultLines } from "@/features/sharing/lib/followText";

export interface DiffState {
  status: "loading" | "ready" | "error";
  notes: NoteDiff[];
}

interface FollowStore {
  rows: LoadedFollowRow[];
  forks: ForkNote[];
  plan: FollowCheckPlan | null;
  publishedByShare: Record<string, string | number | null>;
  addedTitles: Record<string, string>;
  views: Map<string, RootView>;
  /** Clone note id -> clone root, for the sidebar dot. */
  dots: Map<string, string>;
  /** Cloned notes with no follow row, by id (the plain "Cloned from" chip). */
  untracked: Map<string, ForkNote>;
  handles: Record<string, string | null>;
  checking: boolean;
  lastRunAt: number | null;
  lastResult: "ok" | "partial" | "offline" | "error" | null;
  dialogRootId: string | null;
  diffs: Record<string, DiffState>;
  /** An apply is running. */
  applying: boolean;
  /** What the last apply of each clone root said, in plain lines (cleared when the dialog closes). */
  applyResults: Record<string, string[]>;

  reload: () => Promise<void>;
  check: (trigger: CheckTrigger) => Promise<void>;
  openDialog: (cloneRootId: string) => void;
  closeDialog: () => void;
  loadDiffs: (cloneRootId: string) => Promise<void>;
  /** T2.5: applies the safe updates of one clone root, then checks again. */
  applySafe: (cloneRootId: string) => Promise<void>;
}

function derive(rows: LoadedFollowRow[], forks: ForkNote[], plan: FollowCheckPlan | null, published: Record<string, string | number | null>) {
  return {
    views: buildRootViews(rows, plan, published),
    dots: dotRoots(rows, plan),
    untracked: new Map(untrackedTops(forks, rows).map((f) => [f.id, f])),
  };
}

export const useFollowStore = create<FollowStore>((set, get) => ({
  rows: [],
  forks: [],
  plan: null,
  publishedByShare: {},
  addedTitles: {},
  views: new Map(),
  dots: new Map(),
  untracked: new Map(),
  handles: {},
  checking: false,
  lastRunAt: null,
  lastResult: null,
  dialogRootId: null,
  diffs: {},
  applying: false,
  applyResults: {},

  reload: async () => {
    try {
      const [rows, forks] = await Promise.all([loadFollowRows(), loadForkNotes()]);
      const s = get();
      set({ rows, forks, ...derive(rows, forks, s.plan, s.publishedByShare) });
      const missing = [...new Set([...rows.map((r) => r.ownerId), ...forks.map((f) => f.ownerId).filter((x): x is string => !!x)])].filter((id) => !(id in get().handles));
      if (missing.length > 0 && useSyncStore.getState().session) {
        const found = await fetchHandles(missing);
        // Only record owners the server answered for, so a failed lookup is tried again later.
        if (Object.keys(found).length > 0) set((st) => ({ handles: { ...st.handles, ...found } }));
      }
    } catch (err) {
      console.warn("[follow] reload failed:", err);
    }
  },

  check: async (trigger) => {
    const s = get();
    const ok = shouldRun({
      trigger,
      now: Date.now(),
      lastRunAt: s.lastRunAt,
      dialogOpen: s.dialogRootId !== null,
      signedIn: useSyncStore.getState().session !== null,
      syncBusy: useUIStore.getState().syncBusy,
      running: s.checking,
      hasRows: s.rows.some((r) => r.state !== "stopped"),
    });
    if (!ok) return;
    set({ checking: true });
    const out = await runFollowCheck();
    if (!out.ok) {
      set({ checking: false, lastResult: out.reason });
      return;
    }
    const rows = await loadFollowRows().catch(() => get().rows);
    const forks = get().forks;
    set({
      checking: false,
      lastRunAt: Date.now(),
      lastResult: out.partial ? "partial" : "ok",
      plan: out.plan,
      publishedByShare: { ...get().publishedByShare, ...out.publishedByShare },
      addedTitles: { ...get().addedTitles, ...out.addedTitles },
      rows,
      diffs: {}, // what was loaded belongs to the previous check
      ...derive(rows, forks, out.plan, { ...get().publishedByShare, ...out.publishedByShare }),
    });
    const open = get().dialogRootId;
    if (open) void get().loadDiffs(open);
  },

  openDialog: (cloneRootId) => {
    set({ dialogRootId: cloneRootId });
    // First look this session: check now. Otherwise show what the last check found.
    if (get().lastRunAt === null) void get().check("manual");
    else void get().loadDiffs(cloneRootId);
  },

  closeDialog: () => set({ dialogRootId: null, applyResults: {} }),

  loadDiffs: async (cloneRootId) => {
    const { plan, rows, diffs } = get();
    if (!plan) return;
    if (diffs[cloneRootId]?.status === "loading" || diffs[cloneRootId]?.status === "ready") return;
    const byNote = new Map(rows.map((r) => [r.noteId, r]));
    const byShare = new Map<string, string[]>();
    for (const sp of plan.shares) {
      const ids = sp.changed.filter((id) => byNote.get(id)?.cloneRootId === cloneRootId);
      if (ids.length > 0) byShare.set(sp.shareRootId, ids);
    }
    if (byShare.size === 0) {
      set((s) => ({ diffs: { ...s.diffs, [cloneRootId]: { status: "ready", notes: [] } } }));
      return;
    }
    set((s) => ({ diffs: { ...s.diffs, [cloneRootId]: { status: "loading", notes: [] } } }));
    const all: NoteDiff[] = [];
    for (const [shareRootId, ids] of byShare) {
      const res = await loadShareDiffs(shareRootId, ids, rows);
      if (!res.ok) {
        set((s) => ({ diffs: { ...s.diffs, [cloneRootId]: { status: "error", notes: [] } } }));
        return;
      }
      all.push(...res.diffs);
    }
    set((s) => ({ diffs: { ...s.diffs, [cloneRootId]: { status: "ready", notes: all } } }));
  },

  applySafe: async (cloneRootId) => {
    const { plan, rows, applying } = get();
    if (!plan || applying) return;
    const byNote = new Map(rows.map((r) => [r.noteId, r]));
    const targets = plan.shares
      .map((sp) => ({ shareRootId: sp.shareRootId, noteIds: sp.changed.filter((id) => byNote.get(id)?.cloneRootId === cloneRootId) }))
      .filter((t) => t.noteIds.length > 0);
    if (targets.length === 0) return;

    set({ applying: true });
    const res = await applySafeUpdates(targets);
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: res.ok ? resultLines(res.outcome) : [APPLY_FAILED] },
    }));

    // Look again: the base moved, so what was applied no longer counts as changed.
    set((s) => {
      const { [cloneRootId]: _gone, ...rest } = s.diffs;
      return { diffs: rest };
    });
    await get().reload();
    await get().check("manual");
    void get().loadDiffs(cloneRootId);
  },
}));
