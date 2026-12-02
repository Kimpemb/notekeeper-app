// src/features/sharing/lib/shareMarker.ts
//
// M5 slice 5.6: PURE. The sidebar's "this note is shared" marker. The dialog keeps one small
// local record per shared source note (app_settings, key share_marker:<source note id>, value:
// how many people have access). Pure helpers for the key, the value and the tooltip.

export const SHARE_MARKER_PREFIX = "share_marker:";

export function markerKey(sourceNoteId: string): string {
  return `${SHARE_MARKER_PREFIX}${sourceNoteId}`;
}

/** The source note id behind a marker key, or null for any other key. */
export function sourceIdFromKey(key: string): string | null {
  if (!key.startsWith(SHARE_MARKER_PREFIX)) return null;
  const id = key.slice(SHARE_MARKER_PREFIX.length);
  return id === "" ? null : id;
}

export function encodeMarker(people: number): string {
  return String(Math.max(0, Math.floor(people)));
}

/** People count from a stored value; a damaged value counts as 0 (the marker still shows). */
export function decodeMarker(value: string): number {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function markerTooltip(people: number): string {
  if (people <= 0) return "Shared";
  return people === 1 ? "Shared with 1 person" : `Shared with ${people} people`;
}
