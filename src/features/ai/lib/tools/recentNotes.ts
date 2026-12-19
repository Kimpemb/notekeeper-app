// src/features/ai/lib/tools/recentNotes.ts
//
// Pure helpers behind the getRecentNotes tool. Sorting, filtering and date maths happen
// here, in plain code, so the model never has to rank notes or work out "3 days ago" itself.

export interface RecentRow {
  id:          string;
  title:       string;
  parent_id:   string | null;
  updated_at:  number;   // ms since epoch
  created_at:  number;   // ms since epoch
  source_type: string | null;
}

export interface RecentOptions {
  limit?:    number;                    // default 10, clamped to 1..50
  sort?:     "modified" | "created";    // default "modified"
  parentId?: string;                    // only notes inside this note (any depth)
  sinceMs?:  number;                    // only notes whose sort date is at or after this time
}

export const DEFAULT_RECENT_LIMIT = 10;
export const MAX_RECENT_LIMIT     = 50;

export function clampLimit(limit: unknown): number {
  const n = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_RECENT_LIMIT;
  return Math.min(MAX_RECENT_LIMIT, Math.max(1, n));
}

/** Ids of every note below `rootId`, at any depth. A parent loop cannot make it run forever. */
export function descendantIds(rows: readonly RecentRow[], rootId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.parent_id) continue;
    const list = kids.get(r.parent_id);
    if (list) list.push(r.id); else kids.set(r.parent_id, [r.id]);
  }
  const out = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    for (const k of kids.get(stack.pop()!) ?? []) {
      if (k === rootId || out.has(k)) continue;
      out.add(k);
      stack.push(k);
    }
  }
  return out;
}

/** The newest notes first, by edit time (or creation time). Ties keep their input order. */
export function selectRecent(rows: readonly RecentRow[], opts: RecentOptions = {}): RecentRow[] {
  const key = opts.sort === "created" ? "created_at" : "updated_at";
  let list = [...rows];
  if (opts.parentId) {
    const inside = descendantIds(rows, opts.parentId);
    list = list.filter((r) => inside.has(r.id));
  }
  if (typeof opts.sinceMs === "number") {
    const since = opts.sinceMs;
    list = list.filter((r) => r[key] >= since);
  }
  list.sort((a, b) => b[key] - a[key]);
  return list.slice(0, clampLimit(opts.limit));
}

/** "Parent / Child / Note", or just the title when the note is at the top level. */
export function notePath(id: string, byId: ReadonlyMap<string, { title: string; parent_id: string | null }>): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const n = byId.get(cur);
    if (!n) { parts.unshift("…"); break; }   // parent hidden from the AI or missing
    parts.unshift(n.title.trim() || "Untitled");
    cur = n.parent_id;
  }
  return parts.join(" / ");
}

/** First non-empty line of a text snippet, shortened to `max` characters. */
export function firstLine(text: string | null | undefined, max = 120): string {
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    return line.length > max ? line.slice(0, max).trimEnd() + "…" : line;
  }
  return "";
}

/** "just now", "5 minutes ago", "3 days ago", "2 months ago". */
export function timeAgo(ms: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ms) / 1000));
  if (sec < 60) return "just now";
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"} ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return unit(min, "minute");
  const hr = Math.floor(min / 60);
  if (hr < 24) return unit(hr, "hour");
  const day = Math.floor(hr / 24);
  if (day < 30) return unit(day, "day");
  if (day < 365) return unit(Math.floor(day / 30), "month");
  return unit(Math.floor(day / 365), "year");
}

/**
 * "Today", "Yesterday", "Wednesday, Dec 16" (same year) or "Dec 30, 2025", in the user's local
 * time, so the model never has to decide which calendar day an edit fell on.
 */
export function dayLabel(ms: number, now: number): string {
  const d = new Date(ms);
  const n = new Date(now);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(n) - startOf(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.getFullYear() === n.getFullYear()
    ? d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
