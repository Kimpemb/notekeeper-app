// src/features/sharing/components/TeamCard.tsx
//
// M9-C: one team on Settings > Sync. Collapsed: name, role, head count. Open: the members (the
// owner removes, a member leaves), an add-by-handle field for the owner, what the team has
// attached with a Stop sharing with team button (F117: a removed member's notes stay attached until detached),
// rename and delete for the owner, Leave for a member. Every destructive step asks inline first.
// All wording comes from teamsCore.ts; all server calls from teamsLive.ts.

import { useCallback, useEffect, useState } from "react";
import {
  deleteTeam,
  detachRoot,
  loadTeamAttachments,
  addMemberByHandle,
  removeMember,
  renameTeam,
  type TeamAttachmentsResult,
} from "@/features/sharing/lib/teamsLive";
import {
  TEAM_FULL_TEXT,
  deleteTeamConfirmText,
  detachConfirmText,
  detachedLine,
  leaveTeamConfirmText,
  memberAddedLine,
  memberRemovedLine,
  removeMemberConfirmText,
  teamLeftLine,
  type MemberView,
  type TeamAttachmentView,
  type TeamView,
} from "@/features/sharing/lib/teamsCore";
import { BTN_GHOST, BTN_SECONDARY } from "@/features/sync/components/SyncRow";

const INPUT =
  "min-w-0 flex-1 rounded-md border border-idemora-border bg-idemora-bg-secondary px-3 py-1.5 text-sm text-idemora-text-normal outline-none focus:border-blue-500";
const DANGER =
  "rounded-md bg-red-600 px-3 py-1.5 text-sm text-white transition-colors duration-150 hover:bg-red-500 disabled:opacity-50";

type Confirm =
  | { kind: "remove"; member: MemberView }
  | { kind: "leave" }
  | { kind: "delete" }
  | { kind: "detach"; row: TeamAttachmentView };

interface Props {
  team: TeamView;
  /** Reload the team list (member counts, a team that was deleted or left). */
  onChanged: () => Promise<void>;
}

export function TeamCard({ team, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [attached, setAttached] = useState<TeamAttachmentsResult | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addInput, setAddInput] = useState("");
  const [renameValue, setRenameValue] = useState<string | null>(null);

  const reloadAttached = useCallback(async () => {
    setAttached(await loadTeamAttachments({ id: team.id, ownerId: team.ownerId }));
  }, [team.id, team.ownerId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadTeamAttachments({ id: team.id, ownerId: team.ownerId }).then((r) => {
      if (!cancelled) setAttached(r);
    });
    return () => {
      cancelled = true;
    };
  }, [open, team.id, team.ownerId]);

  function startConfirm(c: Confirm) {
    setConfirm(c);
    setError(null);
    setNotice(null);
  }

  async function addMember() {
    if (busy || team.atCap || addInput.trim() === "") return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const r = await addMemberByHandle(team.id, addInput);
    if (!r.ok) {
      setBusy(false);
      setError(r.text);
      return;
    }
    setNotice(memberAddedLine(r.handle, team.name));
    setAddInput("");
    await onChanged();
    setBusy(false);
  }

  async function confirmed() {
    if (!confirm || busy) return;
    const c = confirm;
    setBusy(true);
    setError(null);
    if (c.kind === "remove") {
      const r = await removeMember(team.id, c.member.userId);
      if (!r.ok) return fail(r.text);
      setNotice(memberRemovedLine(c.member.handle, team.name));
      await onChanged();
    } else if (c.kind === "leave") {
      const me = team.members.find((m) => m.isMe);
      if (!me) return fail("You are not in this team any more.");
      const r = await removeMember(team.id, me.userId);
      if (!r.ok) return fail(r.text);
      setNotice(teamLeftLine(team.name));
      await onChanged();
    } else if (c.kind === "delete") {
      const r = await deleteTeam(team.id);
      if (!r.ok) return fail(r.text);
      await onChanged();
    } else {
      const r = await detachRoot(team.id, c.row.rootId);
      if (!r.ok) return fail(r.text);
      setNotice(detachedLine(team.name));
      await reloadAttached();
    }
    setConfirm(null);
    setBusy(false);
  }

  function fail(text: string) {
    setBusy(false);
    setConfirm(null);
    setError(text);
  }

  async function saveRename() {
    if (renameValue === null || busy) return;
    setBusy(true);
    setError(null);
    const r = await renameTeam(team.id, renameValue);
    if (!r.ok) {
      setBusy(false);
      setError(r.text);
      return;
    }
    setRenameValue(null);
    await onChanged();
    setBusy(false);
  }

  const confirmText =
    confirm === null
      ? ""
      : confirm.kind === "remove"
        ? removeMemberConfirmText(confirm.member.handle, team.name)
        : confirm.kind === "leave"
          ? leaveTeamConfirmText(team.name)
          : confirm.kind === "delete"
            ? deleteTeamConfirmText(team.name)
            : detachConfirmText(team.name);
  const confirmLabel =
    confirm === null
      ? ""
      : confirm.kind === "remove"
        ? "Remove"
        : confirm.kind === "leave"
          ? "Leave team"
          : confirm.kind === "delete"
            ? "Delete team"
            : "Stop sharing";

  return (
    <div className="rounded-lg border border-idemora-border p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-idemora-text-normal">{team.name}</p>
          <p className="mt-0.5 text-xs text-idemora-text-muted">
            {team.isOwner ? "You own this team" : "You are a member"} · {team.countText}
          </p>
        </div>
        <button onClick={() => setOpen((v) => !v)} className={`-mr-1 shrink-0 ${BTN_GHOST}`}>
          {open ? "Hide" : "Manage"}
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-idemora-border pt-3">
          <p className="text-xs font-medium text-idemora-text-muted">Members</p>
          <ul className="mt-1.5 space-y-1">
            {team.members.map((m) => (
              <li key={m.userId} className="flex items-center justify-between gap-2 text-sm text-idemora-text-normal">
                <span className="min-w-0 break-all">
                  {m.label}
                  {m.isOwner && <span className="ml-2 text-xs text-idemora-text-muted">Owner</span>}
                  {m.isMe && <span className="ml-2 text-xs text-idemora-text-muted">You</span>}
                </span>
                {m.action && (
                  <button
                    onClick={() => startConfirm(m.action === "leave" ? { kind: "leave" } : { kind: "remove", member: m })}
                    disabled={busy}
                    className={`shrink-0 ${BTN_GHOST}`}
                  >
                    {m.action === "leave" ? "Leave" : "Remove"}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {team.isOwner && (
            <div className="mt-3">
              <div className="flex gap-2">
                <input
                  value={addInput}
                  onChange={(e) => {
                    setAddInput(e.target.value);
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addMember();
                    }
                  }}
                  disabled={team.atCap}
                  placeholder="Add a person by @handle"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className={INPUT}
                />
                <button
                  onClick={() => void addMember()}
                  disabled={busy || team.atCap || addInput.trim() === ""}
                  className={BTN_SECONDARY}
                >
                  {busy ? "Adding…" : "Add"}
                </button>
              </div>
              {team.atCap && <p className="mt-1.5 text-xs text-idemora-text-muted">{TEAM_FULL_TEXT}</p>}
            </div>
          )}

          <p className="mt-4 text-xs font-medium text-idemora-text-muted">Shared with this team</p>
          {attached === null && <p className="mt-1.5 text-xs text-idemora-text-muted">Loading…</p>}
          {attached !== null && !attached.ok && (
            <p className="mt-1.5 text-xs text-red-500">{attached.text}</p>
          )}
          {attached !== null && attached.ok && attached.rows.length === 0 && (
            <p className="mt-1.5 text-xs text-idemora-text-muted">
              Nothing yet. Open a note&apos;s Share… and choose this team.
            </p>
          )}
          {attached !== null && attached.ok && attached.rows.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {attached.rows.map((row) => (
                <li key={row.rootId} className="flex items-center justify-between gap-2 text-sm text-idemora-text-normal">
                  <span className="min-w-0">
                    <span className="break-all">{row.title}</span>
                    <span className="ml-2 text-xs text-idemora-text-muted">{row.byText}</span>
                  </span>
                  {row.canDetach && (
                    <button onClick={() => startConfirm({ kind: "detach", row })} disabled={busy} className={`shrink-0 ${BTN_GHOST}`}>
                      Stop sharing with team
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {confirm && (
            <div className="mt-3 rounded-md border border-idemora-border bg-idemora-bg-secondary p-3">
              <p className="text-sm leading-relaxed text-idemora-text-normal">{confirmText}</p>
              <div className="mt-2 flex justify-end gap-2">
                <button onClick={() => setConfirm(null)} disabled={busy} className={BTN_GHOST}>
                  Cancel
                </button>
                <button onClick={() => void confirmed()} disabled={busy} className={DANGER}>
                  {busy ? "Working…" : confirmLabel}
                </button>
              </div>
            </div>
          )}

          {error && <p className="mt-3 text-xs text-red-500">{error}</p>}
          {notice && <p className="mt-3 text-xs text-idemora-text-muted">{notice}</p>}

          {!confirm && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {team.isOwner && renameValue === null && (
                <button onClick={() => setRenameValue(team.name)} disabled={busy} className={BTN_GHOST}>
                  Rename
                </button>
              )}
              {team.isOwner && renameValue !== null && (
                <div className="flex w-full gap-2">
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void saveRename();
                      }
                    }}
                    autoFocus
                    className={INPUT}
                  />
                  <button onClick={() => void saveRename()} disabled={busy} className={BTN_SECONDARY}>
                    Save
                  </button>
                  <button onClick={() => setRenameValue(null)} disabled={busy} className={BTN_GHOST}>
                    Cancel
                  </button>
                </div>
              )}
              {team.isOwner && renameValue === null && (
                <button onClick={() => startConfirm({ kind: "delete" })} disabled={busy} className="rounded-md px-2 py-1 text-sm text-red-500 hover:text-red-400 disabled:opacity-50">
                  Delete team
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
