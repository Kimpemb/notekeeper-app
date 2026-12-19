// src/lib/noteSort.ts
//
// The sidebar's sort orders and the comparator behind them, shared so anything that needs
// "the order the sidebar shows" (for example Copy Vault Tree) uses the same rules.

export type SortOrder =
  | "alpha-asc"
  | "alpha-desc"
  | "modified-desc"
  | "modified-asc"
  | "created-desc"
  | "created-asc";

export const DEFAULT_SORT_ORDER: SortOrder = "modified-desc";

interface Sortable {
  title: string;
  updated_at: number;
  created_at: number;
}

/** Same rules as the sidebar's sortNotes. Ties keep their original order (stable sort). */
export function compareBySortOrder(order: SortOrder): (a: Sortable, b: Sortable) => number {
  switch (order) {
    case "alpha-asc":     return (a, b) => a.title.localeCompare(b.title);
    case "alpha-desc":    return (a, b) => b.title.localeCompare(a.title);
    case "modified-asc":  return (a, b) => a.updated_at - b.updated_at;
    case "created-desc":  return (a, b) => b.created_at - a.created_at;
    case "created-asc":   return (a, b) => a.created_at - b.created_at;
    case "modified-desc":
    default:              return (a, b) => b.updated_at - a.updated_at;
  }
}
