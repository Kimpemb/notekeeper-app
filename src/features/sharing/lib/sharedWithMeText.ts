// src/features/sharing/lib/sharedWithMeText.ts
//
// M6 slice 6.1: ALL wording of the "Shared with me" view, plus the small pure helpers that
// turn raw values into sentences. No DB, no network (node-testable).

export const SHARED_TITLE = "Shared with me";

export const SHARED_EMPTY =
  "Nothing has been shared with you yet. When someone shares a note tree with you, it appears here.";

export const SHARED_LOADING = "Loading...";

export const SHARED_READ_ONLY_BANNER = "This is a read-only copy. You can't change it here.";

export const SHARED_NO_ACCESS = "You no longer have access to this share.";

export const SHARED_NOTE_GONE = "This note is no longer part of the share.";

export const UNKNOWN_SENDER = "Unknown sender";

/** Sentence for a failed load. "offline" is decided by the live layer (classifyError). */
export function sharedLoadErrorText(kind: "offline" | "other"): string {
  return kind === "offline"
    ? "No internet connection."
    : "Something went wrong while loading shared notes. Try again.";
}

export interface AuthorInfo {
  handle: string | null;
  displayName: string | null;
}

/** M6-F: handle, then display name, then "Unknown sender". Handle is shown with an @. */
export function authorLabel(a: AuthorInfo | null | undefined): string {
  const handle = a?.handle?.trim();
  if (handle) return `@${handle}`;
  const name = a?.displayName?.trim();
  if (name) return name;
  return UNKNOWN_SENDER;
}

/** List row line: "by @amy" (or "by Unknown sender"). */
export function byLine(a: AuthorInfo | null | undefined): string {
  return `by ${authorLabel(a)}`;
}

/**
 * Document header line: "Shared by @amy", or "Shared by @amy · via Design" when a team is
 * involved (UI-B, F124). "Read-only" is said once, in the banner across the top of the view.
 */
export function sharedByLine(a: AuthorInfo | null | undefined, viaText = ""): string {
  const via = viaText.trim();
  return via ? `Shared by ${authorLabel(a)} \u00b7 ${via}` : `Shared by ${authorLabel(a)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Updated 2 Dec 2026" in the reader's local day; an unknown time gives an empty string. */
export function updatedText(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return `Updated ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * M9-D: how a share reached me through teams, for the list row. "via Design", "via Design, Ops",
 * or "directly and via Design" when I was also given the note directly. "" when no team is involved.
 */
export function viaLabel(teamNames: readonly string[], alsoDirect: boolean): string {
  const names = teamNames.map((n) => n.trim()).filter((n) => n.length > 0);
  if (names.length === 0) return "";
  const list = names.join(", ");
  return alsoDirect ? `directly and via ${list}` : `via ${list}`;
}

/** M6 slice 6.3: shell wording. */
export const SHARED_SIGNED_OUT = "Sign in under Settings, then Sync, to see notes shared with you.";
export const SHARED_REFRESH = "Refresh";
export const SHARED_TRY_AGAIN = "Try again";
export const SHARED_PICK = "Select a share to read it.";
export const SHARED_UNTITLED = "Untitled";

/** M6 slice 6.4: document wording. */
export const SHARED_NOTE_UNREADABLE = "This note can't be shown here.";
