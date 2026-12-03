// src/features/sharing/components/TeamsSection.tsx
//
// M9-C: the "Teams" block on Settings > Sync, under the handle card. Lists the teams I own or
// belong to (each a TeamCard) and creates a new one. Rendered by SignInPanel while signed in; it
// shows nothing until the person has a handle, because teammates find each other by handle and
// the handle card above is already asking for one.

import { useCallback, useEffect, useState } from "react";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { useProfileStore } from "@/features/sharing/store/useProfileStore";
import { createTeam, loadTeams, type TeamsResult } from "@/features/sharing/lib/teamsLive";
import { TEAM_NAME_MAX, teamCreatedLine } from "@/features/sharing/lib/teamsCore";
import { TeamCard } from "@/features/sharing/components/TeamCard";
import { BTN_PRIMARY, BTN_SECONDARY } from "@/features/sync/components/SyncRow";

const INPUT =
  "min-w-0 flex-1 rounded-md border border-idemora-border bg-idemora-bg-secondary px-3 py-2 text-sm text-idemora-text-normal outline-none focus:border-blue-500";

export function TeamsSection() {
  const userId = useSyncStore((s) => s.session?.user.id ?? null);
  const hasHandle = useProfileStore((s) => s.profile !== null);
  const [result, setResult] = useState<TeamsResult | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setResult(await loadTeams());
  }, []);

  useEffect(() => {
    if (!userId || !hasHandle) {
      setResult(null);
      return;
    }
    let cancelled = false;
    loadTeams().then((r) => {
      if (!cancelled) setResult(r);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, hasHandle]);

  async function create() {
    if (creating || name.trim() === "") return;
    setCreating(true);
    setError(null);
    setNotice(null);
    const r = await createTeam(name);
    if (!r.ok) {
      setCreating(false);
      setError(r.text);
      return;
    }
    setNotice(teamCreatedLine(r.name));
    setName("");
    await reload();
    setCreating(false);
  }

  if (!userId || !hasHandle) return null;

  return (
    <div>
      {/* Same look as SignInPanel's Heading (that one is not exported). */}
      <p className="mb-3 mt-6 text-[11px] font-semibold uppercase tracking-widest text-idemora-text-muted">Teams</p>
      <p className="mb-3 text-xs text-idemora-text-muted">
        A team is a named list of people. Share a note with a team and every member can read it; remove
        someone and they lose access at once.
      </p>

      {result === null && <p className="text-xs text-idemora-text-muted">Loading…</p>}
      {result !== null && !result.ok && (
        <div className="rounded-lg border border-idemora-border p-3">
          <p className="text-xs text-red-500">{result.text}</p>
          <button onClick={() => void reload()} className={`mt-3 ${BTN_SECONDARY}`}>
            Try again
          </button>
        </div>
      )}
      {result !== null && result.ok && (
        <div className="space-y-2">
          {result.teams.length === 0 && (
            <p className="text-xs text-idemora-text-muted">You are not in any team yet.</p>
          )}
          {result.teams.map((t) => (
            <TeamCard key={t.id} team={t} onChanged={reload} />
          ))}
        </div>
      )}

      <div className="mt-3 flex gap-2">
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void create();
            }
          }}
          maxLength={TEAM_NAME_MAX}
          placeholder="New team name"
          className={INPUT}
        />
        <button onClick={() => void create()} disabled={creating || name.trim() === ""} className={BTN_PRIMARY}>
          {creating ? "Creating…" : "Create team"}
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      {notice && <p className="mt-2 text-xs text-idemora-text-muted">{notice}</p>}
    </div>
  );
}
