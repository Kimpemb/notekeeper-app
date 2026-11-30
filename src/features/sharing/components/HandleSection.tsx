// src/features/sharing/components/HandleSection.tsx
//
// M3 (handles) - the "Your handle" card on Settings > Sync. With no handle yet it is the
// claim prompt (shown on first sign-in); with one it shows @handle and a Change button.
// Rendered by SignInPanel while signed in.

import { useEffect, useState } from "react";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useProfileStore } from "@/features/sharing/store/useProfileStore";
import { checkHandleFormat, DISPLAY_NAME_MAX, HANDLE_MAX } from "@/features/sharing/lib/handles";
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY } from "@/features/sync/components/SyncRow";

const INPUT =
  "w-full rounded-md border border-idemora-border bg-idemora-bg-secondary px-3 py-2 text-sm text-idemora-text-normal outline-none focus:border-blue-500";

export function HandleSection() {
  const userId = useSyncStore((s) => s.session?.user.id ?? null);
  const { profile, loaded, loadError, load, claim, clear } = useProfileStore();
  const [editing, setEditing] = useState(false);
  const [handle, setHandle] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Load on sign-in (and when the account changes); forget it on sign-out.
  useEffect(() => {
    if (!userId) {
      clear();
      return;
    }
    void load();
  }, [userId, load, clear]);

  function startEdit() {
    setHandle(profile?.handle ?? "");
    setDisplayName(profile?.displayName ?? "");
    setError(null);
    setEditing(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const check = checkHandleFormat(handle);
    if (!check.ok) {
      setError(check.text);
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await claim(handle, displayName);
    setSaving(false);
    if (err) setError(err);
    else setEditing(false);
  }

  if (loadError) {
    return (
      <div className="rounded-lg border border-idemora-border p-3">
        <p className="text-sm text-idemora-text-normal">Your handle</p>
        <p className="mt-0.5 text-xs text-idemora-text-muted">Could not load your handle. {loadError}</p>
        <button onClick={() => void load()} className={`mt-3 ${BTN_SECONDARY}`}>
          Try again
        </button>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="rounded-lg border border-idemora-border p-3">
        <p className="text-sm text-idemora-text-normal">Your handle</p>
        <p className="mt-0.5 text-xs text-idemora-text-muted">Loading…</p>
      </div>
    );
  }

  const showForm = editing || !profile;

  if (!showForm && profile) {
    return (
      <div className="rounded-lg border border-idemora-border p-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-idemora-text-normal">Your handle</p>
            <p className="mt-0.5 truncate text-sm text-idemora-text-normal">@{profile.handle}</p>
            {profile.displayName && (
              <p className="truncate text-xs text-idemora-text-muted">{profile.displayName}</p>
            )}
          </div>
          <button onClick={startEdit} className={`-mr-1 shrink-0 ${BTN_GHOST}`}>
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-idemora-border p-3">
      <p className="text-sm text-idemora-text-normal">
        {profile ? "Change your handle" : "Choose your handle"}
      </p>
      <p className="mt-0.5 text-xs text-idemora-text-muted">
        People find you by this exact handle when they share notes with you. Lower-case letters,
        digits and underscores, 3 to {HANDLE_MAX} characters.
      </p>
      <label className="mt-3 flex flex-col gap-1">
        <span className="text-xs text-idemora-text-muted">Handle</span>
        <input
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          placeholder="@yourname"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={INPUT}
        />
      </label>
      <label className="mt-3 flex flex-col gap-1">
        <span className="text-xs text-idemora-text-muted">Display name (optional)</span>
        <input
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          maxLength={DISPLAY_NAME_MAX}
          className={INPUT}
        />
      </label>
      {error && <p className="mt-3 text-xs text-red-500">{error}</p>}
      <div className="mt-3 flex items-center gap-2">
        <button type="submit" disabled={saving} className={BTN_PRIMARY}>
          {saving ? "Saving…" : "Save handle"}
        </button>
        {profile && (
          <button type="button" onClick={() => setEditing(false)} disabled={saving} className={BTN_SECONDARY}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
