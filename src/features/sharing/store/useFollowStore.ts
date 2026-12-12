// src/features/sharing/store/useFollowStore.ts
//
// Tier 2 (T2.3 + T2.4): what the app knows about the clones it follows. Rows and the last check
// plan feed the editor chip, the sidebar dot and the Updates dialog. Nothing here writes a note.
// The pure rules live in followCore / followView / followSchedule.

import { create } from "zustand";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { isNoteOpen } from "@/features/sync/lib/pullFromHostedSync";
import { waitForEditorsClosed } from "@/features/editor/lib/pendingSaves";
import type { FollowCheckPlan } from "@/features/sharing/lib/followCore";
import { shouldRun, type CheckTrigger } from "@/features/sharing/lib/followSchedule";
import {
  buildRootViews,
  dotAncestors,
  dotRoots,
  untrackedTops,
  type ForkNote,
  type LoadedFollowRow,
  type NoteDiff,
  type RootView,
} from "@/features/sharing/lib/followView";
import { fetchHandles, loadFollowRows, loadForkNotes, loadRootDifferences, loadShareDiffs, runFollowCheck } from "@/features/sharing/lib/followLive";
import type { DifferenceList } from "@/features/sharing/lib/followDifferences";
import { applySafeUpdates } from "@/features/sharing/lib/followApply";
import { addNewNotes } from "@/features/sharing/lib/followAdd";
import { resolveRemoved } from "@/features/sharing/lib/followRemoved";
import { backfillExistingClones } from "@/features/sharing/lib/followExisting";
import { pendingBackfill } from "@/features/sharing/lib/followExistingCore";
import { stopFollowingNote, stopFollowingRoot } from "@/features/sharing/lib/followStop";
import type { RemovedChoice } from "@/features/sharing/lib/followRemovedCore";
import type { FollowChoice } from "@/features/sharing/lib/followApplyCore";
import { ADD_FAILED, APPLY_FAILED, REMOVED_FAILED, STOP_FAILED, addResultLines, removedResultLines, resultLines, stoppedLine } from "@/features/sharing/lib/followText";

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
  /** Note id -> clone root, for notes above a dotted note: shown only while that note is collapsed. */
  ancestorDots: Map<string, string>;
  /** Cloned notes with no follow row, by id (the plain "Cloned from" chip). */
  untracked: Map<string, ForkNote>;
  /** T2.8: a clone note made before Tier 2 (or synced from another device) still has no follow row. */
  pendingBackfill: boolean;
  handles: Record<string, string | null>;
  checking: boolean;
  lastRunAt: number | null;
  lastResult: "ok" | "partial" | "offline" | "error" | null;
  dialogRootId: string | null;
  diffs: Record<string, DiffState>;
  /** T2.6b: how each clone root's notes differ from the source as last seen (local only). */
  differences: Record<string, DifferenceList>;
  /** An apply is running. */
  applying: boolean;
  /** What the last apply of each clone root said, in plain lines (cleared when the dialog closes). */
  applyResults: Record<string, string[]>;

  reload: () => Promise<void>;
  check: (trigger: CheckTrigger) => Promise<void>;
  openDialog: (cloneRootId: string) => void;
  closeDialog: () => void;
  loadDiffs: (cloneRootId: string) => Promise<void>;
  /** T2.6b: reads the local differences of one clone root. Never writes. */
  loadDifferences: (cloneRootId: string) => Promise<void>;
  /** T2.5: applies the safe updates of one clone root, then checks again. */
  applySafe: (cloneRootId: string, closeOpen?: boolean) => Promise<void>;
  /** T2.6: applies the person's one choice to one note that needs a decision, then checks again. */
  applyChoice: (cloneRootId: string, noteId: string, choice: FollowChoice) => Promise<void>;
  /** T2.7a: adds the new upstream notes of one clone root, then checks again. */
  addNew: (cloneRootId: string) => Promise<void>;
  /** T2.7b: keeps (stops following) or trashes the given notes the source removed, then checks again. */
  resolveRemoved: (cloneRootId: string, noteIds: string[], choice: RemovedChoice) => Promise<void>;
  /** T2.8: stops following every note of one clone. Nothing in the notes changes. Closes the dialog. */
  stopRoot: (cloneRootId: string) => Promise<void>;
  /** T2.8: stops following one note. */
  stopNote: (cloneRootId: string, noteId: string) => Promise<void>;
}

function derive(rows: LoadedFollowRow[], forks: ForkNote[], plan: FollowCheckPlan | null, published: Record<string, string | number | null>) {
  // A stopped note no longer shows a dot, even before the next check drops it from the plan.
  const dots = dotRoots(rows.filter((r) => r.state !== "stopped"), plan);
  const parents = new Map(useNoteStore.getState().notes.map((n) => [n.id, n.parent_id]));
  return {
    views: buildRootViews(rows, plan, published),
    dots,
    ancestorDots: dotAncestors(dots, (id) => parents.get(id) ?? null),
    untracked: new Map(untrackedTops(forks, rows).map((f) => [f.id, f])),
    pendingBackfill: pendingBackfill(
      forks.map((f) => ({ id: f.id, parentId: f.parentId, sourceNoteId: f.sourceNoteId, ownerId: f.ownerId, forkBaseRevision: f.forkBaseRevision ?? null })),
      new Set(rows.map((r) => r.noteId))
    ),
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
  ancestorDots: new Map(),
  untracked: new Map(),
  pendingBackfill: false,
  handles: {},
  checking: false,
  lastRunAt: null,
  lastResult: null,
  dialogRootId: null,
  diffs: {},
  differences: {},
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
      hasRows: s.rows.some((r) => r.state !== "stopped") || s.pendingBackfill,
    });
    if (!ok) return;
    set({ checking: true });
    // T2.8: clones with no follow row yet (made before Tier 2, or from another device) get one first.
    // A failure here is not a failed check: the rest still runs, and the next check tries again.
    if (get().pendingBackfill) {
      const bf = await backfillExistingClones();
      if (bf.ok && bf.created > 0) await get().reload();
    }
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
      void get().loadDifferences(cloneRootId);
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
    void clearQuietly(cloneRootId, all);
    void get().loadDifferences(cloneRootId);
  },

  loadDifferences: async (cloneRootId) => {
    const { rows, plan } = get();
    // Notes flagged as changed upstream are shown by the update groups, not here.
    const changed = new Set((plan?.shares ?? []).flatMap((sp) => sp.changed));
    const list = await loadRootDifferences(rows, cloneRootId, changed);
    if (list) set((s) => ({ differences: { ...s.differences, [cloneRootId]: list } }));
  },

  applySafe: async (cloneRootId, closeOpen = false) => {
    const { plan, rows, applying } = get();
    if (!plan || applying) return;
    const byNote = new Map(rows.map((r) => [r.noteId, r]));
    const targets = plan.shares
      .map((sp) => ({ shareRootId: sp.shareRootId, noteIds: sp.changed.filter((id) => byNote.get(id)?.cloneRootId === cloneRootId), pendingNewCopyIds: sp.added }))
      .filter((t) => t.noteIds.length > 0);
    if (targets.length === 0) return;

    set({ applying: true });
    if (closeOpen) await closeOpenNotes(targets.flatMap((t) => t.noteIds));
    const res = await applySafeUpdates(targets);
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: res.ok ? resultLines(res.outcome) : [APPLY_FAILED] },
    }));

    await settle(cloneRootId);
  },

  applyChoice: async (cloneRootId, noteId, choice) => {
    const { rows, applying } = get();
    const row = rows.find((r) => r.noteId === noteId && r.cloneRootId === cloneRootId && r.state === "following");
    if (!row?.shareRootId || applying) return;
    set({ applying: true });
    await closeOpenNotes([noteId]); // the button said "Close it and apply"
    const pendingNewCopyIds = get().plan?.shares.find((sp) => sp.shareRootId === row.shareRootId)?.added ?? [];
    const res = await applySafeUpdates([{ shareRootId: row.shareRootId, noteIds: [noteId], choices: { [noteId]: choice }, pendingNewCopyIds }]);
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: res.ok ? resultLines(res.outcome) : [APPLY_FAILED] },
    }));
    await settle(cloneRootId);
  },

  addNew: async (cloneRootId) => {
    const { plan, rows, applying } = get();
    if (!plan || applying) return;
    const byCopy = new Map(rows.map((r) => [r.sourceNoteId, r]));
    const targets = plan.shares
      .map((sp) => ({ shareRootId: sp.shareRootId, copyIds: sp.added.filter((id) => byCopy.get(sp.addedAnchor[id])?.cloneRootId === cloneRootId) }))
      .filter((t) => t.copyIds.length > 0);
    if (targets.length === 0) return;

    set({ applying: true });
    const res = await addNewNotes(targets);
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: res.ok ? addResultLines(res.outcome) : [ADD_FAILED] },
    }));

    await settle(cloneRootId);
  },

  resolveRemoved: async (cloneRootId, noteIds, choice) => {
    const { plan, applying } = get();
    if (!plan || applying || noteIds.length === 0) return;
    const removedIds = new Set(plan.shares.flatMap((sp) => sp.removed));
    set({ applying: true });
    const res = await resolveRemoved({
      cloneRootId,
      requests: noteIds.map((noteId) => ({ noteId, choice })),
      removedIds,
      beforeTrash: closeOpenNotes, // the button said "Close it and move to trash"
    });
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: res.ok ? removedResultLines(res.outcome) : [REMOVED_FAILED] },
    }));
    await settle(cloneRootId);
  },

  stopRoot: async (cloneRootId) => {
    if (get().applying) return;
    set({ applying: true });
    const n = await stopFollowingRoot(cloneRootId);
    set({ applying: false });
    if (n === null) {
      set((s) => ({ applyResults: { ...s.applyResults, [cloneRootId]: [STOP_FAILED] } }));
      return;
    }
    set({ dialogRootId: null, applyResults: {} });
    await get().reload();
    await get().check("manual");
  },

  stopNote: async (cloneRootId, noteId) => {
    if (get().applying) return;
    set({ applying: true });
    const ok = await stopFollowingNote(noteId);
    set((s) => ({
      applying: false,
      applyResults: { ...s.applyResults, [cloneRootId]: [ok ? stoppedLine(1) : STOP_FAILED] },
    }));
    await settle(cloneRootId);
  },
}));

/** Closes the tabs of the given notes (when open) and waits for their editors to unmount, so the apply can write them. */
async function closeOpenNotes(noteIds: string[]): Promise<void> {
  const open = noteIds.filter((id) => isNoteOpen(id));
  if (open.length === 0) return;
  useUIStore.getState().closeTabsForNotes(new Set(open));
  const note = useNoteStore.getState();
  if (note.activeNoteId && open.includes(note.activeNoteId)) useNoteStore.setState({ activeNoteId: null });
  await Promise.all(open.map((id) => waitForEditorsClosed(id, 3000)));
}

/** After an apply: look again. The base moved, so what was applied no longer counts as changed. */
async function settle(cloneRootId: string): Promise<void> {
  useFollowStore.setState((s) => {
    const { [cloneRootId]: _gone, ...rest } = s.diffs;
    return { diffs: rest };
  });
  await useFollowStore.getState().reload();
  await useFollowStore.getState().check("manual");
  void useFollowStore.getState().loadDiffs(cloneRootId);
}

// Notes already tried this session, by note and source revision, so a note that cannot be cleared
// (no revision to record) is not tried again on every check.
const clearTried = new Set<string>();

/**
 * T2.6b: notes the last check flagged as changed whose content needs nothing (the clone and the
 * source agree, or only the clone changed) only have a stale base. Move it up so the dot and the
 * chip clear. Local bookkeeping only: no note is written, and a note that now needs more than that
 * is left alone. Runs when the dialog has loaded its diffs, so it never adds work to a background check.
 */
async function clearQuietly(cloneRootId: string, notes: readonly NoteDiff[]): Promise<void> {
  const fresh = notes.filter((d) => d.clearable && !clearTried.has(`${d.noteId}:${d.theirsRevision}`));
  if (fresh.length === 0) return;
  for (const d of fresh) clearTried.add(`${d.noteId}:${d.theirsRevision}`);
  const { rows } = useFollowStore.getState();
  const byShare = new Map<string, string[]>();
  for (const d of fresh) {
    const shareRootId = rows.find((r) => r.noteId === d.noteId)?.shareRootId;
    if (!shareRootId) continue;
    byShare.set(shareRootId, [...(byShare.get(shareRootId) ?? []), d.noteId]);
  }
  if (byShare.size === 0) return;
  const shares = useFollowStore.getState().plan?.shares ?? [];
  await applySafeUpdates(
    [...byShare].map(([shareRootId, noteIds]) => ({
      shareRootId,
      noteIds,
      onlyRebase: true,
      pendingNewCopyIds: shares.find((sp) => sp.shareRootId === shareRootId)?.added ?? [],
    }))
  );
  await settle(cloneRootId);
}
