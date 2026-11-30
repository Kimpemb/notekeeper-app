// src/features/sharing/lib/handlesLive.ts
//
// M3 (handles) - the network side. Thin wrappers over the server: the profiles table
// (own row only), claim_handle and find_profile_by_handle. Pure rules live in handles.ts.

import { supabase } from "@/features/sync/db/supabaseClient";
import { classifyError } from "@/features/sync/lib/classifyError";
import {
  checkHandleFormat,
  claimErrorText,
  normalizeDisplayName,
  normalizeHandle,
} from "./handles";

export interface Profile {
  userId: string;
  handle: string;
  displayName: string | null;
}

interface ProfileRow {
  user_id: string;
  handle: string;
  display_name: string | null;
}

function toProfile(r: ProfileRow): Profile {
  return { userId: r.user_id, handle: r.handle, displayName: r.display_name };
}

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : (err as { message?: string } | null)?.message;
  const code = (err as { code?: string } | null)?.code;
  if (code === "42501") return "Handles are not available on this server yet.";
  return claimErrorText(message) ?? classifyError(err, "other").text;
}

/** The signed-in user's own profile, or null when they have not claimed a handle yet. */
export async function fetchMyProfile(): Promise<{ profile: Profile | null; error: string | null }> {
  try {
    // RLS returns only the caller's own row, so no filter is needed.
    const { data, error } = await supabase
      .from("profiles")
      .select("user_id, handle, display_name")
      .maybeSingle();
    if (error) return { profile: null, error: errorText(error) };
    return { profile: data ? toProfile(data as ProfileRow) : null, error: null };
  } catch (err) {
    return { profile: null, error: errorText(err) };
  }
}

/** Claim a handle, or change the current one. Checks the format first (no network if bad). */
export async function claimHandle(
  handleInput: string,
  displayNameInput: string
): Promise<{ profile: Profile | null; error: string | null }> {
  const check = checkHandleFormat(handleInput);
  if (!check.ok) return { profile: null, error: check.text };
  try {
    const { data, error } = await supabase.rpc("claim_handle", {
      p_handle: check.handle,
      p_display_name: normalizeDisplayName(displayNameInput),
    });
    if (error) return { profile: null, error: errorText(error) };
    const row = data as ProfileRow;
    return { profile: toProfile(row), error: null };
  } catch (err) {
    return { profile: null, error: errorText(err) };
  }
}

/** Exact-handle lookup (what the share dialog will use). Null when nobody has that handle. */
export async function lookupHandle(
  input: string
): Promise<{ profile: Profile | null; error: string | null }> {
  const handle = normalizeHandle(input);
  if (!handle) return { profile: null, error: null };
  try {
    const { data, error } = await supabase.rpc("find_profile_by_handle", { p_handle: handle });
    if (error) return { profile: null, error: errorText(error) };
    const rows = (data ?? []) as ProfileRow[];
    return { profile: rows.length > 0 ? toProfile(rows[0]) : null, error: null };
  } catch (err) {
    return { profile: null, error: errorText(err) };
  }
}
