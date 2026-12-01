// src/features/sharing/lib/shareActionsCore.ts
//
// M4.4c: PURE helpers for the share lifecycle. No DB, no network (node-testable).
//   findOrphanCopies  copies a republish no longer plans (their source was excluded, trashed,
//                     purged or moved out of the tree)
//   orphanTops        the orphans whose parent is not itself an orphan (what to reparent)
//   classifySources   per copy, what state its source note is in (for "source missing" markers)
//   mapUnshareError   server error word of unshare_note

export interface StoredLink {
  copy_note_id: string;
  source_note_id: string;
}

/** Stored copies of one share that the new plan does not include. */
export function findOrphanCopies(stored: readonly StoredLink[], plannedCopyIds: Iterable<string>): string[] {
  const planned = new Set(plannedCopyIds);
  return stored.map((l) => l.copy_note_id).filter((id) => !planned.has(id));
}

/** Of a set of orphan notes, the ones whose parent is not also an orphan (the tops of orphan subtrees). */
export function orphanTops(orphans: readonly { id: string; parent_id: string | null }[]): string[] {
  const ids = new Set(orphans.map((o) => o.id));
  return orphans.filter((o) => o.parent_id === null || !ids.has(o.parent_id)).map((o) => o.id);
}

export interface SourceFacts {
  id: string;
  deleted_at: number | null;
  source_type: string | null;
  rag_excluded: number;
}

export type SourceStatus = "ok" | "missing" | "trashed" | "not_a_text_note" | "ai_excluded";

/**
 * Status of each copy's source. "missing" means the source id is not in the vault at all
 * (purged, or never existed here). Checked in this order: missing, trashed, not a text note,
 * AI-excluded. Keyed by copy note id.
 */
export function classifySources(
  links: readonly StoredLink[],
  vault: readonly SourceFacts[]
): Map<string, SourceStatus> {
  const byId = new Map(vault.map((n) => [n.id, n]));
  const out = new Map<string, SourceStatus>();
  for (const l of links) {
    const s = byId.get(l.source_note_id);
    let status: SourceStatus = "ok";
    if (!s) status = "missing";
    else if (s.deleted_at !== null) status = "trashed";
    else if (s.source_type !== "note") status = "not_a_text_note";
    else if (s.rag_excluded !== 0) status = "ai_excluded";
    out.set(l.copy_note_id, status);
  }
  return out;
}

export type UnshareFailure = "not_signed_in" | "not_owner" | "not_a_share_root" | "server_error";

export function mapUnshareError(err: { message?: string }): UnshareFailure {
  const msg = err.message ?? "";
  const known: UnshareFailure[] = ["not_signed_in", "not_owner", "not_a_share_root"];
  return known.find((k) => msg.includes(k)) ?? "server_error";
}
