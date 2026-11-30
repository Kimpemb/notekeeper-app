// src/features/sharing/lib/handles.ts
//
// M3 (handles) - PURE helpers. No DB, no network, no React, no supabaseClient import, so
// they run in the node test environment. The server (claim_handle, migration C) is the
// authority; these only give instant feedback and turn its error words into plain text.

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 30;
export const DISPLAY_NAME_MAX = 60;

const HANDLE_RE = /^[a-z0-9_]{3,30}$/;

/** What the server stores and what lookup compares: trimmed, lower case, no leading "@". */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@+/, "").toLowerCase();
}

export type HandleCheck = { ok: true; handle: string } | { ok: false; text: string };

/** Format check only. Reserved words and "taken" are decided by the server. */
export function checkHandleFormat(input: string): HandleCheck {
  const handle = normalizeHandle(input);
  if (handle.length < HANDLE_MIN) {
    return { ok: false, text: `Use at least ${HANDLE_MIN} characters.` };
  }
  if (handle.length > HANDLE_MAX) {
    return { ok: false, text: `Use at most ${HANDLE_MAX} characters.` };
  }
  if (!HANDLE_RE.test(handle)) {
    return { ok: false, text: "Use only letters a to z, digits and underscores." };
  }
  return { ok: true, handle };
}

/** Trimmed display name, or null when blank. */
export function normalizeDisplayName(input: string): string | null {
  const t = input.trim();
  return t === "" ? null : t;
}

/**
 * Plain sentence for an error from claim_handle. Matches on the server's error words
 * (the message is the code word). Anything else returns null so the caller can fall back
 * to classifyError for network and server problems.
 */
export function claimErrorText(message: string | null | undefined): string | null {
  const m = message ?? "";
  if (m.includes("handle_taken")) return "That handle is already taken. Try another.";
  if (m.includes("reserved_handle")) return "That handle is reserved. Try another.";
  if (m.includes("invalid_handle")) {
    return `Use ${HANDLE_MIN} to ${HANDLE_MAX} lower-case letters, digits or underscores.`;
  }
  if (m.includes("display_name_too_long")) {
    return `Keep the display name to ${DISPLAY_NAME_MAX} characters or fewer.`;
  }
  if (m.includes("not_signed_in")) return "You are signed out. Sign in again, then try again.";
  return null;
}
