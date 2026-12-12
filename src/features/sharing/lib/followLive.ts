// src/features/sharing/lib/followLive.ts
//
// Tier 2 (T2.3 + T2.4): LIVE half of following a source, READ-ONLY for the clone's notes. Reads
// clone_follow, lists each followed share (one paged listing per share), runs the pure planner,
// and records the result in clone_follow (state, last_checked_at, seen_parent_id: follow metadata,
// never a note). For the dialog it fetches the changed copies, rewrites them into the clone's id
// space and diffs them against the stored base and the clone. It never writes a note.
// Never import this file from a test.
//
// Spec sections 4.3 and 4.4. All Tier 2 code is author-side: no viewer file imports this.

import { getDb } from "@/features/notes/db/client";
import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import { checkReachable } from "@/features/sync/lib/reachabilityLive";
import { rewriteSourceForClone } from "@/features/sharing/lib/followRewrite";
import { blockMapFromContent } from "@/features/sharing/lib/blockMaps";
import {
  buildCopyToCloneMap,
  planFollowCheck,
  type FollowCheckPlan,
  type FollowState,
  type ListingRow,
  type ShareListing,
} from "@/features/sharing/lib/followCore";
import { decideDetails, detailsDiffer, diffFollow, isClearable, isSafeUpdate, sourceReplacesUntouched, type NoteDetails } from "@/features/sharing/lib/followDiff";
import { noteDifference, sortDifferences, type DifferenceList, type NoteDifference } from "@/features/sharing/lib/followDifferences";
import {
  blockChanges,
  detailLines,
  type ForkNote,
  type LoadedFollowRow,
  type NoteDiff,
} from "@/features/sharing/lib/followView";

const LIST_PAGE = 500; // supabase/config.toml max_rows is 1000; page well under it
const LIST_MAX_PAGES = 4; // a share is capped at 1,000 notes, so this is a runaway guard
const FETCH_PAGE = 50; // same page size as the clone loader
const CHUNK = 400;

const marks = (n: number, from = 1): string => Array.from({ length: n }, (_, i) => `$${i + from}`).join(",");

// ── Local reads ─────────────────────────────────────────────────────────────────────────────────

interface FollowDbRow {
  note_id: string;
  clone_root_id: string;
  source_note_id: string;
  source_owner_id: string;
  share_root_id: string | null;
  base_copy_revision: number | null;
  seen_parent_id: string | null;
  state: string;
  last_checked_at: number | null;
}

function asState(s: string): FollowState {
  return s === "paused" || s === "stopped" ? s : "following";
}

/** Every follow row whose clone note is not in the trash. Content is not loaded here. */
export async function loadFollowRows(): Promise<LoadedFollowRow[]> {
  const db = await getDb();
  const rows = await db.select<FollowDbRow[]>(
    `SELECT f.note_id, f.clone_root_id, f.source_note_id, f.source_owner_id, f.share_root_id,
            f.base_copy_revision, f.seen_parent_id, f.state, f.last_checked_at
       FROM clone_follow f JOIN notes n ON n.id = f.note_id
      WHERE n.deleted_at IS NULL`
  );
  return rows.map((r) => ({
    noteId: r.note_id,
    cloneRootId: r.clone_root_id,
    sourceNoteId: r.source_note_id,
    ownerId: r.source_owner_id,
    shareRootId: r.share_root_id,
    baseCopyRevision: r.base_copy_revision,
    seenParentId: r.seen_parent_id,
    state: asState(r.state),
    lastCheckedAt: r.last_checked_at,
  }));
}

/**
 * Copy ids whose clone note is in the trash or gone. The person removed those notes, so a check
 * must not offer them again as new (and a second row for the same copy would duplicate them).
 */
export async function loadDismissedCopyIds(): Promise<Set<string>> {
  const db = await getDb();
  const rows = await db.select<{ source_note_id: string }[]>(
    `SELECT f.source_note_id FROM clone_follow f LEFT JOIN notes n ON n.id = f.note_id
      WHERE n.id IS NULL OR n.deleted_at IS NOT NULL`
  );
  return new Set(rows.map((r) => r.source_note_id));
}

/** Cloned notes (they have forked_from_note_id), for the plain "Cloned from" chip. */
export async function loadForkNotes(): Promise<ForkNote[]> {
  const db = await getDb();
  const rows = await db.select<{ id: string; parent_id: string | null; forked_from_owner_id: string | null; forked_from_note_id: string; fork_base_revision: number | null }[]>(
    `SELECT id, parent_id, forked_from_owner_id, forked_from_note_id, fork_base_revision FROM notes
      WHERE forked_from_note_id IS NOT NULL AND deleted_at IS NULL`
  );
  return rows.map((r) => ({ id: r.id, parentId: r.parent_id, ownerId: r.forked_from_owner_id, sourceNoteId: r.forked_from_note_id, forkBaseRevision: r.fork_base_revision }));
}

// ── Hosted reads ────────────────────────────────────────────────────────────────────────────────

type Failure = { offline: boolean };

/** share_root_id of copy notes the reader can read, for follow rows made before it was stored. */
export async function fetchShareRoots(sourceIds: string[]): Promise<{ ok: true; map: Map<string, string> } | ({ ok: false } & Failure)> {
  const map = new Map<string, string>();
  for (let i = 0; i < sourceIds.length; i += FETCH_PAGE) {
    const res = await supabase.from("notes").select("id, share_root_id").in("id", sourceIds.slice(i, i + FETCH_PAGE));
    if (res.error) return { ok: false, offline: classifyError(res.error, "load").kind === "offline" };
    for (const r of (res.data ?? []) as { id: string; share_root_id: string | null }[]) {
      if (r.share_root_id) map.set(r.id, r.share_root_id);
    }
  }
  return { ok: true, map };
}

/** One share's tree: id, parent, title, revision, updated_at, deleted_at. RLS shows only what the person may read. */
async function listShare(shareRootId: string): Promise<{ ok: true; rows: ListingRow[] } | ({ ok: false } & Failure)> {
  const out: ListingRow[] = [];
  for (let page = 0; page < LIST_MAX_PAGES; page++) {
    const res = await supabase
      .from("notes")
      .select("id, parent_id, title, revision, updated_at, deleted_at")
      .eq("share_root_id", shareRootId)
      .order("id")
      .range(page * LIST_PAGE, page * LIST_PAGE + LIST_PAGE - 1);
    if (res.error) return { ok: false, offline: classifyError(res.error, "load").kind === "offline" };
    const data = (res.data ?? []) as Array<Record<string, unknown>>;
    for (const r of data) {
      out.push({
        id: String(r.id),
        parent_id: typeof r.parent_id === "string" ? r.parent_id : null,
        title: typeof r.title === "string" ? r.title : null,
        revision: typeof r.revision === "number" ? r.revision : null,
        updated_at: typeof r.updated_at === "string" || typeof r.updated_at === "number" ? r.updated_at : null,
        deleted_at: typeof r.deleted_at === "string" || typeof r.deleted_at === "number" ? r.deleted_at : null,
      });
    }
    if (data.length < LIST_PAGE) break;
  }
  return { ok: true, rows: out };
}

/** Author handles for "@amy". A failure just leaves the handle out. */
export async function fetchHandles(ownerIds: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  if (ownerIds.length === 0) return out;
  try {
    const res = await supabase.rpc("get_profiles", { p_user_ids: ownerIds });
    if (res.error) return out;
    for (const p of (res.data ?? []) as { user_id: string; handle: string | null }[]) out[p.user_id] = p.handle ?? null;
  } catch {
    // leave the handles out
  }
  return out;
}

// ── The check ───────────────────────────────────────────────────────────────────────────────────

export type CheckOutcome =
  | {
      ok: true;
      plan: FollowCheckPlan;
      /** Newest updated_at of each listed share (display only). */
      publishedByShare: Record<string, string | number | null>;
      /** Titles of new upstream notes, by copy id (for the dialog). */
      addedTitles: Record<string, string>;
      /** True when some share could not be listed this time (it keeps its state). */
      partial: boolean;
    }
  | { ok: false; reason: "offline" | "error" };

function newestUpdate(rows: readonly ListingRow[]): string | number | null {
  let best: string | number | null = null;
  let bestMs = -Infinity;
  for (const r of rows) {
    if (r.updated_at === null) continue;
    const ms = typeof r.updated_at === "number" ? (r.updated_at < 1e11 ? r.updated_at * 1000 : r.updated_at) : Date.parse(r.updated_at);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = r.updated_at;
    }
  }
  return best;
}

/**
 * One read-only check of every followed share. Never throws. Writes only clone_follow metadata
 * (state, last_checked_at, seen_parent_id, and share_root_id for rows that lacked it).
 */
export async function runFollowCheck(): Promise<CheckOutcome> {
  try {
    const probe = await checkReachable();
    if (probe.state === "offline") return { ok: false, reason: "offline" };

    const db = await getDb();
    let rows = await loadFollowRows();
    if (rows.length === 0) {
      return { ok: true, plan: { shares: [], unchecked: [], needsShareRoot: [], total: { changed: 0, added: 0, removed: 0, moved: 0 } }, publishedByShare: {}, addedTitles: {}, partial: false };
    }

    // Rows made before the share root was stored: derive it from the copy's hosted row.
    const lacking = rows.filter((r) => r.shareRootId === null && r.state !== "stopped");
    if (lacking.length > 0) {
      const roots = await fetchShareRoots(lacking.map((r) => r.sourceNoteId));
      if (!roots.ok) return { ok: false, reason: roots.offline ? "offline" : "error" };
      for (const r of lacking) {
        const root = roots.map.get(r.sourceNoteId);
        if (root) await db.execute(`UPDATE clone_follow SET share_root_id = $1 WHERE note_id = $2`, [root, r.noteId]);
      }
      rows = await loadFollowRows();
    }

    const shareIds = [...new Set(rows.filter((r) => r.state !== "stopped" && r.shareRootId !== null).map((r) => r.shareRootId as string))];
    const listings: ShareListing[] = [];
    const publishedByShare: Record<string, string | number | null> = {};
    let partial = false;
    for (const id of shareIds) {
      const res = await listShare(id);
      if (!res.ok) {
        if (res.offline) return { ok: false, reason: "offline" };
        partial = true; // this share keeps its state and shows no counts this time
        continue;
      }
      listings.push({ shareRootId: id, rows: res.rows });
      publishedByShare[id] = newestUpdate(res.rows);
    }

    const plan = planFollowCheck(listings, rows, await loadDismissedCopyIds());

    // Remember what the check saw. Follow metadata only; no note is touched.
    const now = Date.now();
    const byCopy = new Map(rows.map((r) => [r.sourceNoteId, r]));
    for (const sp of plan.shares) {
      await db.execute(
        `UPDATE clone_follow SET state = $1, last_checked_at = $2 WHERE share_root_id = $3 AND state != 'stopped'`,
        [sp.state, now, sp.shareRootId]
      );
      if (sp.state === "paused") continue;
      const listing = listings.find((l) => l.shareRootId === sp.shareRootId);
      for (const copy of listing?.rows ?? []) {
        const r = byCopy.get(copy.id);
        if (r && r.seenParentId === null && copy.parent_id !== null && r.state !== "stopped") {
          await db.execute(`UPDATE clone_follow SET seen_parent_id = $1 WHERE note_id = $2 AND seen_parent_id IS NULL`, [copy.parent_id, r.noteId]);
        }
      }
    }

    const addedTitles: Record<string, string> = {};
    for (const sp of plan.shares) {
      const listing = listings.find((l) => l.shareRootId === sp.shareRootId);
      const titleOf = new Map((listing?.rows ?? []).map((c) => [c.id, c.title]));
      for (const id of sp.added) addedTitles[id] = titleOf.get(id)?.trim() || "Untitled";
    }
    return { ok: true, plan, publishedByShare, addedTitles, partial };
  } catch (err) {
    console.warn("[follow] check failed:", err);
    return { ok: false, reason: classifyError(err, "load").kind === "offline" ? "offline" : "error" };
  }
}

// ── The diffs for the dialog (read-only) ────────────────────────────────────────────────────────

export interface HostedCopy {
  id: string;
  title: string;
  content: string;
  tags: string | null;
  frontmatter: string | null;
  revision: number | null;
  parent_id: string | null;
}

export async function fetchCopies(shareRootId: string, ids: string[]): Promise<{ ok: true; copies: Map<string, HostedCopy> } | { ok: false }> {
  const copies = new Map<string, HostedCopy>();
  for (let i = 0; i < ids.length; i += FETCH_PAGE) {
    const res = await supabase
      .from("notes")
      .select("id, title, content, tags, frontmatter, revision, parent_id")
      .in("id", ids.slice(i, i + FETCH_PAGE))
      .eq("share_root_id", shareRootId)
      .is("deleted_at", null);
    if (res.error) return { ok: false };
    for (const r of (res.data ?? []) as Array<Record<string, unknown>>) {
      copies.set(String(r.id), {
        id: String(r.id),
        title: typeof r.title === "string" ? r.title : "",
        content: typeof r.content === "string" ? r.content : "{}",
        tags: typeof r.tags === "string" ? r.tags : null,
        frontmatter: typeof r.frontmatter === "string" ? r.frontmatter : null,
        revision: typeof r.revision === "number" ? r.revision : null,
        parent_id: typeof r.parent_id === "string" ? r.parent_id : null,
      });
    }
  }
  return { ok: true, copies };
}

interface LocalNote {
  id: string;
  title: string;
  content: string;
  tags: string | null;
  frontmatter: string | null;
}

async function loadLocal(ids: string[]): Promise<Map<string, LocalNote>> {
  const db = await getDb();
  const out = new Map<string, LocalNote>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const rows = await db.select<LocalNote[]>(`SELECT id, title, content, tags, frontmatter FROM notes WHERE id IN (${marks(part.length)})`, part);
    for (const r of rows) out.set(r.id, r);
  }
  return out;
}

export interface BaseRow {
  note_id: string;
  base_content: string | null;
  base_title: string | null;
  base_tags: string | null;
  base_frontmatter: string | null;
}

export async function loadBases(ids: string[]): Promise<Map<string, BaseRow>> {
  const db = await getDb();
  const out = new Map<string, BaseRow>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const rows = await db.select<BaseRow[]>(
      `SELECT note_id, base_content, base_title, base_tags, base_frontmatter FROM clone_follow WHERE note_id IN (${marks(part.length)})`,
      part
    );
    // T2.8: a row made for an existing clone keeps an EMPTY base (the columns are NOT NULL): that reads as "no base".
    for (const r of rows) out.set(r.note_id, r.base_content === "" ? { ...r, base_content: null } : r);
  }
  return out;
}

/**
 * Diffs the changed notes of one share: theirs (the copy, rewritten into the clone's note-id space
 * with block ids kept), mine (the clone as saved now) and base (the stored copy). READ-ONLY. A note
 * that is open and has unsaved typing may differ by a moment; the apply step (T2.5) flushes first.
 */
export async function loadShareDiffs(
  shareRootId: string,
  changedCloneIds: string[],
  allRows: readonly LoadedFollowRow[]
): Promise<{ ok: true; diffs: NoteDiff[] } | { ok: false }> {
  try {
    const rowByNote = new Map(allRows.map((r) => [r.noteId, r]));
    const wanted = changedCloneIds.map((id) => rowByNote.get(id)).filter((r): r is LoadedFollowRow => !!r);
    if (wanted.length === 0) return { ok: true, diffs: [] };

    const fetched = await fetchCopies(shareRootId, wanted.map((r) => r.sourceNoteId));
    if (!fetched.ok) return { ok: false };
    const local = await loadLocal(wanted.map((r) => r.noteId));
    const bases = await loadBases(wanted.map((r) => r.noteId));
    const noteIdMap = buildCopyToCloneMap(allRows);

    const diffs: NoteDiff[] = [];
    for (const r of wanted) {
      const copy = fetched.copies.get(r.sourceNoteId);
      const mine = local.get(r.noteId);
      if (!copy || !mine) continue; // gone since the listing: the next check reports it
      let theirsContent: string;
      try {
        theirsContent = rewriteSourceForClone(copy.content, noteIdMap);
      } catch {
        continue; // unreadable copy: skipped, not guessed
      }
      const b = bases.get(r.noteId);
      const hasBase = r.baseCopyRevision !== null && b?.base_content != null;
      const baseMap = hasBase ? await blockMapFromContent(b!.base_content as string) : null;
      const theirsDetails: NoteDetails = { title: copy.title, tags: copy.tags, frontmatter: copy.frontmatter };
      const mineDetails: NoteDetails = { title: mine.title, tags: mine.tags, frontmatter: mine.frontmatter };
      const baseDetails: NoteDetails | null = hasBase ? { title: b?.base_title ?? "", tags: b?.base_tags ?? null, frontmatter: b?.base_frontmatter ?? null } : null;
      const details = decideDetails(baseDetails, theirsDetails, mineDetails);

      const wholesale = sourceReplacesUntouched(hasBase ? (b!.base_content as string) : null, mine.content, theirsContent);
      const d = diffFollow(baseMap, await blockMapFromContent(theirsContent), await blockMapFromContent(mine.content), detailsDiffer(details) || wholesale);
      diffs.push({
        noteId: r.noteId,
        title: mine.title.trim() || "Untitled",
        summary: d.summary,
        details,
        detailLines: detailLines(details, theirsDetails, mineDetails),
        changes: blockChanges(d.results),
        noBase: !hasBase,
        theirsRevision: copy.revision,
        safe: isSafeUpdate(d.summary, details),
        clearable: isClearable(d.summary, details),
      });
    }
    return { ok: true, diffs };
  } catch (err) {
    console.warn("[follow] diff failed:", err);
    return { ok: false };
  }
}

const DIFFERENCE_SCAN_MAX = 500;

/**
 * T2.6b: how the followed notes of one clone root differ from the source as last seen (title,
 * tags, properties, blocks). LOCAL ONLY: no network. Notes the last check flagged as changed
 * upstream are left out (the update groups already show them). A note with no stored base is left
 * out (nothing to compare with). At most 500 notes are looked at, so a huge clone stays quick.
 * READ-ONLY. Returns null if the local read failed.
 */
export async function loadRootDifferences(
  allRows: readonly LoadedFollowRow[],
  cloneRootId: string,
  skipNoteIds: ReadonlySet<string>
): Promise<DifferenceList | null> {
  try {
    const wanted = allRows
      .filter((r) => r.cloneRootId === cloneRootId && r.state === "following" && r.baseCopyRevision !== null && !skipNoteIds.has(r.noteId))
      .slice(0, DIFFERENCE_SCAN_MAX);
    if (wanted.length === 0) return { items: [], more: 0 };
    const ids = wanted.map((r) => r.noteId);
    const local = await loadLocal(ids);
    const bases = await loadBases(ids);
    const found: NoteDifference[] = [];
    for (const r of wanted) {
      const mine = local.get(r.noteId);
      const b = bases.get(r.noteId);
      if (!mine || !b || b.base_content == null) continue;
      const diff = await noteDifference(
        r.noteId,
        mine.title.trim() || "Untitled",
        { content: b.base_content, details: { title: b.base_title ?? "", tags: b.base_tags ?? null, frontmatter: b.base_frontmatter ?? null } },
        { content: mine.content, details: { title: mine.title, tags: mine.tags, frontmatter: mine.frontmatter } }
      );
      if (diff) found.push(diff);
    }
    return sortDifferences(found);
  } catch (err) {
    console.warn("[follow] differences failed:", err);
    return null;
  }
}
