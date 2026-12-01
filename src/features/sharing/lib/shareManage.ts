// src/features/sharing/lib/shareManage.ts
//
// M5 slice 5.5b-1: PURE wording for changing who has access to an existing share. No DB, no
// network. The server error words come from share_grant and share_revoke (migration B2b).

/** "@amy" for a known handle, else a plain fallback. */
export function whoText(handle: string | null): string {
  return handle ? `@${handle}` : "that person";
}

export function addedLine(handle: string): string {
  return `Added @${handle}. They can read the published copy now.`;
}

export function removedLine(handle: string | null): string {
  return handle ? `Removed @${handle}.` : "Removed that person's access.";
}

export function removeConfirmText(handle: string | null): string {
  return `Remove ${whoText(handle)}? They lose access at once. Anything they already copied stays theirs.`;
}

/**
 * One sentence for a share_grant or share_revoke error the server answered with, or null when
 * the error is not one of those (the caller then uses classifyError for network problems).
 */
export function accessErrorText(err: { message?: string; code?: string | null }): string | null {
  const msg = err.message ?? "";
  if (msg.includes("not_signed_in")) return "You're signed out. Sign in under Settings, then Sync, and try again.";
  if (msg.includes("not_owner")) return "Only the owner of a note can change who has access.";
  if (msg.includes("not_a_share_root")) {
    return "This note is not shared any more. Close this window and open Share... again.";
  }
  if (msg.includes("cannot_grant_self")) return "That's you. You already have the note.";
  if (err.code === "23503") return "That person could not be found.";
  if (err.code === "23514") return "Something went wrong while sharing. Try again.";
  return null;
}
