// src/features/sharing/lib/sharedRows.ts
//
// M6 slice 6.1: PURE shaping of what the hosted tables return into what the "Shared with me"
// view shows: the list of shares and the tree of one share. No DB, no network.
//
// Nothing here is ever written to the local notes table (M6 isolation rule).

import { authorLabel, byLine, updatedText, viaLabel } from "@/features/sharing/lib/sharedWithMeText";
import type { RootVia } from "@/features/sharing/lib/sharedVia";

export interface GrantRow {
  note_id: string;
  role: string;
}

/** One row of the server function my_share_roots(): a root I can read, direct or through a team. */
export interface MyRootRow {
  root_id: string;
  role: string;
}

/** The list builder's input shape. my_share_roots already dedupes; this keeps one row per root anyway. */
export function grantsFromRoots(rows: readonly MyRootRow[]): GrantRow[] {
  const seen = new Set<string>();
  const out: GrantRow[] = [];
  for (const r of rows) {
    if (seen.has(r.root_id)) continue;
    seen.add(r.root_id);
    out.push({ note_id: r.root_id, role: r.role });
  }
  return out;
}

export interface RootRow {
  id: string;
  title: string | null;
  owner_id: string;
}

export interface ProfileRow {
  user_id: string;
  handle: string | null;
  display_name: string | null;
}

export interface SharedShare {
  rootId: string;
  title: string;
  ownerId: string;
  role: string;
  authorHandle: string | null;
  authorName: string | null;
  /** "@amy", the display name, or "Unknown sender". */
  authorText: string;
  /** "by @amy". */
  byText: string;
  /** Newest change in the share's tree, ms; null when unknown. */
  updatedAt: number | null;
  /** "Updated 2 Dec 2026", or "" when unknown. */
  updatedText: string;
  /** M9-D: names of the teams this share reaches me through, sorted. Empty when direct only. */
  viaTeams: string[];
  /** M9-D: "via Design", "directly and via Design", or "" when no team is involved. */
  viaText: string;
}

/** Hosted timestamps are ISO strings; returns ms, or null when absent or unreadable. */
export function isoToMs(v: string | null | undefined): number | null {
  if (!v) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * One entry per grant whose root note could be read, newest change first (unknown last), ties
 * by title. A grant whose root was not returned (access removed or note gone between the two
 * queries) is dropped. Duplicate grants for one root show once.
 */
export function buildShareList(input: {
  grants: readonly GrantRow[];
  roots: readonly RootRow[];
  profiles: readonly ProfileRow[];
  /** Newest updated_at (ms) per root id, from the tree rows. */
  newestByRoot: ReadonlyMap<string, number>;
  /** M9-D: how each root reached me through teams (sharedVia.buildViaMap). Optional. */
  via?: ReadonlyMap<string, RootVia>;
}): SharedShare[] {
  const rootById = new Map(input.roots.map((r) => [r.id, r]));
  const profileById = new Map(input.profiles.map((p) => [p.user_id, p]));
  const seen = new Set<string>();
  const out: SharedShare[] = [];

  for (const g of input.grants) {
    if (seen.has(g.note_id)) continue;
    const root = rootById.get(g.note_id);
    if (!root) continue;
    seen.add(g.note_id);
    const p = profileById.get(root.owner_id);
    const author = { handle: p?.handle ?? null, displayName: p?.display_name ?? null };
    const updatedAt = input.newestByRoot.get(root.id) ?? null;
    const via = input.via?.get(root.id);
    out.push({
      rootId: root.id,
      title: root.title?.trim() ? root.title : "Untitled",
      ownerId: root.owner_id,
      role: g.role,
      authorHandle: author.handle,
      authorName: author.displayName,
      authorText: authorLabel(author),
      byText: byLine(author),
      updatedAt,
      updatedText: updatedText(updatedAt),
      viaTeams: via ? [...via.teamNames] : [],
      viaText: via ? viaLabel(via.teamNames, via.direct) : "",
    });
  }

  out.sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) {
      if (a.updatedAt === null) return 1;
      if (b.updatedAt === null) return -1;
      return b.updatedAt - a.updatedAt;
    }
    return a.title.localeCompare(b.title);
  });
  return out;
}

export interface TreeRow {
  id: string;
  title: string | null;
  parent_id: string | null;
  sort_order: number | null;
  updated_at: string | null;
}

export interface TreeNode {
  id: string;
  title: string;
  children: TreeNode[];
}

/**
 * The tree of one share, rooted at `rootId`. Children sort by sort_order, then title. A row
 * whose parent is not in the share, or that cannot be reached from the root (a loop), is shown
 * as a childless note directly under the root rather than lost. Returns null when the root row
 * itself is missing.
 */
export function buildShareTree(rows: readonly TreeRow[], rootId: string): TreeNode | null {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const root = byId.get(rootId);
  if (!root) return null;

  const titleOf = (r: TreeRow): string => (r.title?.trim() ? r.title : "Untitled");
  const order = (a: TreeRow, b: TreeRow): number => {
    const sa = a.sort_order ?? 0;
    const sb = b.sort_order ?? 0;
    return sa !== sb ? sa - sb : titleOf(a).localeCompare(titleOf(b));
  };

  const kids = new Map<string, TreeRow[]>();
  for (const r of rows) {
    if (r.id === rootId || r.parent_id === null || !byId.has(r.parent_id)) continue;
    const list = kids.get(r.parent_id) ?? [];
    list.push(r);
    kids.set(r.parent_id, list);
  }

  const visited = new Set<string>();
  const build = (r: TreeRow): TreeNode => {
    visited.add(r.id);
    const children: TreeNode[] = [];
    for (const c of (kids.get(r.id) ?? []).sort(order)) {
      if (!visited.has(c.id)) children.push(build(c));
    }
    return { id: r.id, title: titleOf(r), children };
  };

  const tree = build(root);
  const rest = rows.filter((r) => !visited.has(r.id)).sort(order);
  for (const r of rest) tree.children.push({ id: r.id, title: titleOf(r), children: [] });
  return tree;
}

/** Number of notes in a tree, the root included. */
export function countTree(node: TreeNode): number {
  return 1 + node.children.reduce((n, c) => n + countTree(c), 0);
}

/** Newest updated_at (ms) among rows, or null when none has a readable time. */
export function newestUpdated(rows: readonly TreeRow[]): number | null {
  let best: number | null = null;
  for (const r of rows) {
    const ms = isoToMs(r.updated_at);
    if (ms !== null && (best === null || ms > best)) best = ms;
  }
  return best;
}
