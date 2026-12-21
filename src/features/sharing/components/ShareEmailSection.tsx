// src/features/sharing/components/ShareEmailSection.tsx
//
// The "email me when someone shares a note" switch on Settings > Sync. The choice is stored
// on the server (notification_prefs), so it follows the account. No row means on.
// Rendered by SignInPanel while signed in.

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/features/sync/db/supabaseClient";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { BTN_GHOST } from "@/features/sync/components/SyncRow";

export function ShareEmailSection() {
  const userId = useSyncStore((s) => s.session?.user.id ?? null);
  // The value remembers whose it is, so one account never shows another's choice.
  const [pref, setPref] = useState<{ userId: string; on: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    setError(null);
    const { data, error: err } = await supabase
      .from("notification_prefs")
      .select("share_email")
      .eq("user_id", userId)
      .maybeSingle();
    if (err) setError("Could not load this setting.");
    else setPref({ userId, on: data?.share_email ?? true });
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!userId) return null;
  const loaded = pref?.userId === userId;
  const on = loaded ? pref.on : false;

  async function toggle() {
    if (!userId) return;
    setSaving(true);
    setError(null);
    const { error: err } = await supabase
      .from("notification_prefs")
      .upsert({ user_id: userId, share_email: !on }, { onConflict: "user_id" });
    setSaving(false);
    if (err) setError("Could not save. Check your connection and try again.");
    else setPref({ userId, on: !on });
  }

  return (
    <div className="mt-3 rounded-lg border border-idemora-border p-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-idemora-text-normal">Email me about shared notes</p>
          <p className="mt-0.5 text-xs text-idemora-text-muted">
            Get an email when someone shares a note with you.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Email me about shared notes"
          disabled={!loaded || saving}
          onClick={() => void toggle()}
          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
            on ? "bg-blue-500" : "bg-idemora-bg-primary"
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
              on ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>
      {error && (
        <p className="mt-2 text-xs text-red-500">
          {error}{" "}
          {!loaded && (
            <button type="button" onClick={() => void load()} className={BTN_GHOST}>
              Try again
            </button>
          )}
        </p>
      )}
    </div>
  );
}
