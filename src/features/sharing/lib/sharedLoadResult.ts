// src/features/sharing/lib/sharedLoadResult.ts
//
// M6 slice 6.2: PURE. The result shapes the "Shared with me" loaders return, and the one place
// that turns a thrown or returned error into "offline or not". No DB, no network.
// The loaders never throw: every failure comes back as a value.

import { classifyError } from "@/features/sync/lib/classifyError";
import type { SharedShare, TreeNode } from "@/features/sharing/lib/sharedRows";

/** The load failed. `offline` picks the sentence (loadErrorText): true only for a request that failed at once. */
export interface LoadFailure {
  ok: false;
  reason: "error";
  offline: boolean;
}

/** The server answered, but there is nothing this person may read: access was removed or never existed. */
export interface NoAccess {
  ok: false;
  reason: "no_access";
}

export const NO_ACCESS: NoAccess = { ok: false, reason: "no_access" };

export function loadFailure(err: unknown): LoadFailure {
  return { ok: false, reason: "error", offline: classifyError(err, "load").kind === "offline" };
}

export type SharedListResult = { ok: true; items: SharedShare[] } | LoadFailure;

export type ShareTreeResult =
  | { ok: true; tree: TreeNode; /** newest updated_at in the share, in ms, or null */ updated: number | null }
  | NoAccess
  | LoadFailure;

export interface SharedNote {
  id: string;
  title: string;
  /** The hosted content as stored: a JSON string. The viewer parses it. */
  content: string;
  updatedAt: string | null;
  ownerId: string;
  shareRootId: string;
}

export type SharedNoteResult = { ok: true; note: SharedNote } | NoAccess | LoadFailure;
