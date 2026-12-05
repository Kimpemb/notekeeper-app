// src/features/sharing/lib/sharedColumn.ts
//
// UI-B: PURE helpers for the "Shared with me" column and the breadcrumb of the shared preview.
// No DB, no network, no stores (node-testable). Viewer-side: nothing here may import the note
// store or features/notes.

import type { SharedShare, TreeNode } from "@/features/sharing/lib/sharedRows";
import { updatedText } from "@/features/sharing/lib/sharedWithMeText";

// ─── Grouping by author ──────────────────────────────────────────────────────

export interface ShareGroup {
  /** The author's user id. */
  key: string;
  /** "@amy", the display name, or "Unknown sender". */
  heading: string;
  shares: SharedShare[];
}

/**
 * One group per author. Groups appear in the order of their first share and shares keep their
 * incoming order, so with a newest-first list (buildShareList) the author with the newest share
 * comes first and each group is newest-first inside.
 */
export function groupSharesByAuthor(items: readonly SharedShare[]): ShareGroup[] {
  const byKey = new Map<string, ShareGroup>();
  const out: ShareGroup[] = [];
  for (const it of items) {
    let g = byKey.get(it.ownerId);
    if (!g) {
      g = { key: it.ownerId, heading: it.authorText, shares: [] };
      byKey.set(it.ownerId, g);
      out.push(g);
    }
    g.shares.push(it);
  }
  return out;
}

// ─── Relative "Updated ..." line ─────────────────────────────────────────────

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/**
 * "Updated just now", "Updated 5 min ago", "Updated 2 hours ago", "Updated 3 days ago"; a week
 * or older falls back to the dated form ("Updated 5 Dec 2026"). Unknown time gives "".
 */
export function relativeUpdated(ms: number | null | undefined, now: number): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  const diff = now - ms;
  if (diff < MIN) return "Updated just now"; // includes small clock differences (negative)
  if (diff < HOUR) return `Updated ${Math.floor(diff / MIN)} min ago`;
  if (diff < DAY) return `Updated ${plural(Math.floor(diff / HOUR), "hour")} ago`;
  if (diff < 7 * DAY) return `Updated ${plural(Math.floor(diff / DAY), "day")} ago`;
  return updatedText(ms);
}

// ─── Breadcrumb of the open shared note ──────────────────────────────────────

export interface Crumb {
  id: string;
  title: string;
}

/** The notes from the share root down to `id`, root first. Empty when `id` is not in the tree. */
export function pathToNode(tree: TreeNode | null, id: string | null): Crumb[] {
  if (!tree || !id) return [];
  const walk = (n: TreeNode, trail: Crumb[]): Crumb[] | null => {
    const here = [...trail, { id: n.id, title: n.title }];
    if (n.id === id) return here;
    for (const c of n.children) {
      const found = walk(c, here);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []) ?? [];
}

export interface CollapsedCrumbs {
  /** Always shown from the left. */
  head: Crumb[];
  /** Hidden ancestors, behind the "..." button. Empty when the path fits. */
  hidden: Crumb[];
  /** Always shown at the right, the open note last. Empty when the path fits. */
  tail: Crumb[];
}

const TAIL_COUNT = 2;

/**
 * A path of `maxShown` notes or fewer is shown whole. A longer one shows the first note, a "..."
 * for the middle, and the last two (same idea as the editor's breadcrumb).
 */
export function collapseCrumbs(path: readonly Crumb[], maxShown = 4): CollapsedCrumbs {
  if (path.length <= maxShown) return { head: [...path], hidden: [], tail: [] };
  return {
    head: path.slice(0, 1),
    hidden: path.slice(1, path.length - TAIL_COUNT),
    tail: path.slice(path.length - TAIL_COUNT),
  };
}
