// src/features/sharing/components/ShareDialog.tsx
//
// M5 slice 5.3: the share dialog shell. Opens from the sidebar menu ("Share..."), checks the
// two things that can block sharing before any form (signed in, vault gate open) and shows
// the blocked sentence from shareDialogText. The sharing form itself (people, preview, Share)
// arrives in slice 5.4; until then the ready state only says what sharing will do.

import { useEffect, useRef, useState } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { BLOCKED_TEXT } from "@/features/sharing/lib/shareDialogText";
import { dialogGate, type GateState, type HandleState } from "@/features/sharing/lib/shareEligibility";
import { useProfileStore } from "@/features/sharing/store/useProfileStore";
import { lookupHandle } from "@/features/sharing/lib/handlesLive";
import { loadSharePreview, hasLinkedShare } from "@/features/sharing/lib/sharePreviewLive";
import { publishAndShare } from "@/features/sharing/lib/publishShare";
import { runScreen, shareButtonState, type RunScreen } from "@/features/sharing/lib/shareRun";
import { classifyError } from "@/features/sync/lib/classifyError";
import { loadShareInfo } from "@/features/sharing/lib/shareInfoLive";
import { activeStateLine, type PersonRow, type ShareInfo } from "@/features/sharing/lib/shareInfo";
import { grantAccess, revokeAccess } from "@/features/sharing/lib/shareGrantsLive";
import {
  addedLine,
  END_CONFIRM_TEXT,
  END_DONE_LINE,
  removeConfirmText,
  removedLine,
  type EndKind,
} from "@/features/sharing/lib/shareManage";
import { endShare } from "@/features/sharing/lib/shareEndLive";
import { useShareMarkerStore } from "@/features/sharing/store/useShareMarkerStore";
import type { PreviewSummary } from "@/features/sharing/lib/sharePreview";
import { PreviewExtrasView } from "@/features/sharing/components/PreviewExtrasView";
import {
  checkAfterLookup,
  checkBeforeLookup,
  personLabel,
  removePerson,
  type Person,
} from "@/features/sharing/lib/sharePeople";
import { ShareTeamsBlock } from "@/features/sharing/components/ShareTeamsBlock";
import { FirstShareTeams } from "@/features/sharing/components/FirstShareTeams";
import { ReviewChanges } from "@/features/sharing/components/ReviewChanges";
import { shareWithPickedTeams } from "@/features/sharing/lib/shareTeamsRunLive";
import type { TeamPick } from "@/features/sharing/lib/shareTeamsRun";

interface Props {
  noteId: string;
  onClose: () => void;
}

export function ShareDialog({ noteId, onClose }: Props) {
  const title = useNoteStore((s) => s.notes.find((n) => n.id === noteId)?.title ?? "Untitled");
  const signedIn = useSyncStore((s) => s.session !== null);
  const [gate, setGate] = useState<GateState>("checking");
  const downOnBackdrop = useRef(false);
  const myId = useSyncStore((s) => s.session?.user.id ?? null);
  const [people, setPeople] = useState<Person[]>([]);
  const [input, setInput] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewSummary | null>(null);
  const [working, setWorking] = useState(false);
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [result, setResult] = useState<RunScreen | null>(null);
  const workingRef = useRef(false);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PersonRow | null>(null);
  const [manageBusy, setManageBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<EndKind | null>(null);
  const [pickedTeams, setPickedTeams] = useState<TeamPick[]>([]);
  const [teamsOffered, setTeamsOffered] = useState(false);

  // M6-G: sharing needs a handle, so readers can see who shared a note.
  const profile = useProfileStore((s) => s.profile);
  const profileLoaded = useProfileStore((s) => s.loaded);
  const profileError = useProfileStore((s) => s.loadError);
  const handle: HandleState = profileLoaded ? (profile ? "set" : "none") : profileError ? "unknown" : "checking";
  useEffect(() => {
    if (signedIn && !profileLoaded && !profileError) void useProfileStore.getState().load();
  }, [signedIn, profileLoaded, profileError]);

  useEffect(() => {
    let cancelled = false;
    isVaultGateOpen()
      .then((open) => { if (!cancelled) setGate(open ? "open" : "paused"); })
      .catch(() => { if (!cancelled) setGate("paused"); });
    return () => { cancelled = true; };
  }, []);

  const ready = dialogGate({ signedIn, gate, handle }).kind === "ready";
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setPreview(null);
    loadSharePreview(noteId).then((p) => { if (!cancelled) setPreview(p); });
    return () => { cancelled = true; };
  }, [ready, noteId]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setInfo(null);
    loadShareInfo(noteId).then((i) => { if (!cancelled) setInfo(i); });
    return () => { cancelled = true; };
  }, [ready, noteId]);

  // Keep the sidebar marker in step with what the dialog finds (5.6).
  useEffect(() => {
    if (!info) return;
    if (info.kind === "active") void useShareMarkerStore.getState().set(noteId, info.people.length);
    else if (info.kind === "none") void useShareMarkerStore.getState().clear(noteId);
  }, [info, noteId]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.preventDefault(); if (!workingRef.current) onClose(); }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const state = dialogGate({ signedIn, gate, handle });
  const button = shareButtonState({ peopleCount: people.length, teamCount: pickedTeams.length, teamsOffered, preview, lookupBusy });

  async function runShare() {
    if (workingRef.current || !button.enabled) return;
    workingRef.current = true;
    setWorking(true);
    setFieldError(null);
    let screen: RunScreen;
    try {
      const isRepublish = await hasLinkedShare(noteId);
      const outcome = await publishAndShare(noteId, { userIds: people.map((p) => p.userId) });
      const teamOpts = outcome.ok ? await shareWithPickedTeams(outcome.published.rootCopyId, pickedTeams) : {};
      screen = runScreen(outcome, { isRepublish, ...teamOpts });
      if (outcome.ok) void useShareMarkerStore.getState().set(noteId, outcome.share.grantsTotal);
    } catch (err) {
      console.warn("[share] run failed:", err);
      screen = { kind: "failed", text: classifyError(err, "apply").text };
    }
    workingRef.current = false;
    setWorking(false);
    setResult(screen);
  }

  async function refreshInfo() {
    const next = await loadShareInfo(noteId);
    setInfo(next);
  }

  /** Reopened screen: look up a handle and give that person read access (no publish, D-E). */
  async function grantPerson() {
    if (info?.kind !== "active" || lookupBusy || manageBusy) return;
    const existing: Person[] = info.people
      .filter((p) => p.handle !== null)
      .map((p) => ({ userId: p.userId, handle: p.handle as string, displayName: null }));
    const pre = checkBeforeLookup(input, existing);
    if (pre.kind === "reject") { setFieldError(pre.text); return; }
    if (pre.kind === "ignore") { setInput(""); setFieldError(null); return; }
    setLookupBusy(true);
    setFieldError(null);
    const { profile, error } = await lookupHandle(pre.handle);
    setLookupBusy(false);
    if (error) { setFieldError(error); return; }
    const post = checkAfterLookup(pre.handle, profile, { selfUserId: myId, added: existing });
    if (post.kind === "reject") { setFieldError(post.text); return; }
    if (post.kind === "ignore") { setInput(""); return; }
    setManageBusy(true);
    const r = await grantAccess(info.rootCopyId, post.person.userId);
    if (!r.ok) { setManageBusy(false); setFieldError(r.text); return; }
    setNotice(addedLine(post.person.handle));
    setInput("");
    setAdding(false);
    await refreshInfo();
    setManageBusy(false);
  }

  async function removeConfirmed() {
    if (info?.kind !== "active" || !removing || manageBusy) return;
    const who = removing;
    setManageBusy(true);
    setFieldError(null);
    const r = await revokeAccess(info.rootCopyId, who.userId);
    if (!r.ok) { setManageBusy(false); setFieldError(r.text); setRemoving(null); return; }
    setNotice(removedLine(who.handle));
    setRemoving(null);
    await refreshInfo();
    setManageBusy(false);
  }

  /** Unlink or Stop sharing, after the inline confirmation. The dialog stays open on the form. */
  async function endConfirmed() {
    if (info?.kind !== "active" || !confirmEnd || manageBusy) return;
    const kind = confirmEnd;
    setManageBusy(true);
    setFieldError(null);
    const r = await endShare(kind, info.rootCopyId);
    setManageBusy(false);
    setConfirmEnd(null);
    if (!r.ok) { setFieldError(r.text); return; }
    setNotice(END_DONE_LINE[kind]);
    setAdding(false);
    setInput("");
    setPeople([]);
    setPickedTeams([]);
    setInfo({ kind: "none" });
  }

  /** Reopened screen: publish again. Passes no one new: people are added with "Add people". */
  async function publishAgain() {
    if (workingRef.current || manageBusy) return;
    workingRef.current = true;
    setWorking(true);
    setFieldError(null);
    setNotice(null);
    let screen: RunScreen;
    try {
      const outcome = await publishAndShare(noteId, { userIds: [] });
      const teamNames = info?.kind === "active" ? info.teams.map((t) => t.name) : undefined;
      screen = runScreen(outcome, { isRepublish: true, addingPeople: false, teamNames });
      if (outcome.ok) void useShareMarkerStore.getState().set(noteId, outcome.share.grantsTotal);
    } catch (err) {
      console.warn("[share] publish again failed:", err);
      screen = { kind: "failed", text: classifyError(err, "apply").text };
    }
    workingRef.current = false;
    setWorking(false);
    setResult(screen);
  }

  async function addPerson() {
    if (lookupBusy) return;
    const pre = checkBeforeLookup(input, people);
    if (pre.kind === "reject") { setFieldError(pre.text); return; }
    if (pre.kind === "ignore") { setInput(""); setFieldError(null); return; }
    setLookupBusy(true);
    setFieldError(null);
    const { profile, error } = await lookupHandle(pre.handle);
    setLookupBusy(false);
    if (error) { setFieldError(error); return; }
    const post = checkAfterLookup(pre.handle, profile, { selfUserId: myId, added: people });
    if (post.kind === "reject") { setFieldError(post.text); return; }
    if (post.kind === "add") setPeople((list) => [...list, post.person]);
    setInput("");
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current && !workingRef.current) onClose(); }}
    >
      <div
        className="w-[440px] rounded-lg bg-idemora-bg-primary border border-idemora-border shadow-2xl overflow-hidden select-text"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 pt-6 pb-4">
          <p className="text-base font-medium text-idemora-text-normal mb-2 break-words">
            Share &ldquo;{title}&rdquo;
          </p>
          {state.kind === "checking" && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">Checking sync&hellip;</p>
          )}
          {state.kind === "blocked" && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">{BLOCKED_TEXT[state.blocked]}</p>
          )}
          {state.kind === "ready" && working && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">
              Sharing&hellip; This can take a moment. Keep this window open.
            </p>
          )}
          {state.kind === "ready" && !working && result?.kind === "done" && (
            <div className="space-y-1.5">
              {result.lines.map((line) => (
                <p key={line} className="text-sm text-idemora-text-muted leading-relaxed">{line}</p>
              ))}
            </div>
          )}
          {state.kind === "ready" && !working && result?.kind === "failed" && (
            <p className="text-sm text-red-400 leading-relaxed">{result.text}</p>
          )}
          {state.kind === "ready" && !working && result === null && info === null && (
            <p className="text-sm text-idemora-text-muted leading-relaxed">Checking sharing&hellip;</p>
          )}
          {state.kind === "ready" && !working && result === null && info?.kind === "error" && (
            <p className="text-sm text-red-400 leading-relaxed">{info.text}</p>
          )}
          {state.kind === "ready" && !working && result === null && info?.kind === "active" && (
            <>
              <p className="text-sm text-idemora-text-muted leading-relaxed">{activeStateLine(info)}</p>
              <ReviewChanges sourceRootId={noteId} disabled={working || manageBusy} onPublished={() => void refreshInfo()} />
              {notice && <p className="text-xs text-idemora-text-muted mt-2">{notice}</p>}
              <p className="text-xs font-medium text-idemora-text-muted mt-4 mb-1.5">People with access</p>
              {info.people.length === 0 ? (
                <p className="text-xs text-idemora-text-muted">{info.teams.length > 0 ? "No one directly." : "No one yet."}</p>
              ) : (
                <ul className="space-y-1">
                  {info.people.map((p) => (
                    <li key={p.userId} className="flex items-center justify-between text-sm text-idemora-text-normal">
                      <span className="break-all">{p.label}</span>
                      <span className="ml-3 flex shrink-0 items-center gap-2">
                        <span className="text-xs text-idemora-text-muted">{p.role}</span>
                        <button
                          onClick={() => { setRemoving(p); setFieldError(null); setNotice(null); }}
                          disabled={manageBusy}
                          aria-label={`Remove ${p.label}`}
                          className="text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
                        >
                          &times;
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {removing && (
                <div className="mt-3 rounded-md border border-idemora-border bg-idemora-bg-secondary p-3">
                  <p className="text-sm text-idemora-text-normal leading-relaxed">{removeConfirmText(removing.handle)}</p>
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      onClick={() => setRemoving(null)}
                      disabled={manageBusy}
                      className="px-3 py-1.5 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => void removeConfirmed()}
                      disabled={manageBusy}
                      className="px-3 py-1.5 rounded-md text-sm text-white bg-red-600 hover:bg-red-500 disabled:opacity-40"
                    >
                      {manageBusy ? "Removing\u2026" : "Remove"}
                    </button>
                  </div>
                </div>
              )}
              {!adding && !removing && (
                <button
                  onClick={() => { setAdding(true); setFieldError(null); setNotice(null); }}
                  className="mt-3 text-xs text-blue-400 hover:text-blue-300"
                >
                  Add people
                </button>
              )}
              {adding && !removing && (
                <div className="mt-3">
                  <div className="flex gap-2">
                    <input
                      value={input}
                      onChange={(e) => { setInput(e.target.value); setFieldError(null); }}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void grantPerson(); } }}
                      placeholder="Add a person by @handle"
                      autoFocus
                      className="flex-1 px-3 py-2 rounded-md text-sm bg-idemora-bg-secondary border border-idemora-border text-idemora-text-normal outline-none focus:border-blue-500/50"
                    />
                    <button
                      onClick={() => void grantPerson()}
                      disabled={lookupBusy || manageBusy || input.trim() === ""}
                      className="px-3 py-2 rounded-md text-sm text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border hover:border-blue-500/40 disabled:opacity-40"
                    >
                      {lookupBusy || manageBusy ? "Adding\u2026" : "Add"}
                    </button>
                  </div>
                  <button
                    onClick={() => { setAdding(false); setInput(""); setFieldError(null); }}
                    className="mt-1.5 text-xs text-idemora-text-muted hover:text-idemora-text-normal"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {fieldError && <p className="text-xs text-red-400 mt-1.5">{fieldError}</p>}
              <ShareTeamsBlock
                rootCopyId={info.rootCopyId}
                teams={info.teams}
                disabled={manageBusy || removing !== null || confirmEnd !== null}
                onChanged={refreshInfo}
                onNotice={setNotice}
              />
              {confirmEnd && (
                <div className="mt-3 rounded-md border border-idemora-border bg-idemora-bg-secondary p-3">
                  <p className="text-sm text-idemora-text-normal leading-relaxed">{END_CONFIRM_TEXT[confirmEnd]}</p>
                  <div className="mt-2 flex justify-end gap-2">
                    <button
                      onClick={() => setConfirmEnd(null)}
                      disabled={manageBusy}
                      className="px-3 py-1.5 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => void endConfirmed()}
                      disabled={manageBusy}
                      className={
                        confirmEnd === "stop"
                          ? "px-3 py-1.5 rounded-md text-sm text-white bg-red-600 hover:bg-red-500 disabled:opacity-40"
                          : "px-3 py-1.5 rounded-md text-sm text-idemora-text-normal bg-idemora-bg-primary border border-idemora-border hover:border-blue-500/40 disabled:opacity-40"
                      }
                    >
                      {manageBusy ? "Working\u2026" : confirmEnd === "stop" ? "Stop sharing" : "Unlink"}
                    </button>
                  </div>
                </div>
              )}
              {!confirmEnd && !removing && !adding && (
                <div className="mt-4 flex gap-4 text-xs">
                  <button
                    onClick={() => { setConfirmEnd("unlink"); setFieldError(null); setNotice(null); }}
                    disabled={manageBusy}
                    className="text-idemora-text-muted hover:text-idemora-text-normal disabled:opacity-40"
                  >
                    Unlink
                  </button>
                  <button
                    onClick={() => { setConfirmEnd("stop"); setFieldError(null); setNotice(null); }}
                    disabled={manageBusy}
                    className="text-red-400 hover:text-red-300 disabled:opacity-40"
                  >
                    Stop sharing
                  </button>
                </div>
              )}
            </>
          )}
          {state.kind === "ready" && !working && result === null && info?.kind === "none" && (
            <>
              {notice && <p className="text-sm text-idemora-text-normal leading-relaxed mb-3">{notice}</p>}
              <p className="text-sm text-idemora-text-muted leading-relaxed">
                This note and everything under it. Readers get a read-only copy. Your own note stays yours.
              </p>
              {preview === null && (
                <p className="text-xs text-idemora-text-muted mt-3">Counting notes&hellip;</p>
              )}
              {preview !== null && !preview.ok && (
                <p className="text-xs text-red-400 mt-3">{preview.text}</p>
              )}
              {preview !== null && preview.ok && (
                <div className="mt-3 space-y-1">
                  {preview.lines.map((line) => (
                    <p key={line} className="text-xs text-idemora-text-muted leading-relaxed">{line}</p>
                  ))}
                  <PreviewExtrasView extras={preview.extras} />
                </div>
              )}
              <p className="text-xs font-medium text-idemora-text-muted mt-4 mb-1.5">People</p>
              {people.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 mb-2">
                  {people.map((p) => (
                    <li
                      key={p.userId}
                      className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-xs text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border"
                    >
                      <span>{personLabel(p)}</span>
                      <button
                        onClick={() => setPeople((list) => removePerson(list, p.userId))}
                        aria-label={`Remove ${personLabel(p)}`}
                        className="text-idemora-text-muted hover:text-idemora-text-normal"
                      >
                        &times;
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2">
                <input
                  value={input}
                  onChange={(e) => { setInput(e.target.value); setFieldError(null); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addPerson(); } }}
                  placeholder="Add people by @handle"
                  autoFocus
                  className="flex-1 px-3 py-2 rounded-md text-sm bg-idemora-bg-secondary border border-idemora-border text-idemora-text-normal outline-none focus:border-blue-500/50"
                />
                <button
                  onClick={() => void addPerson()}
                  disabled={lookupBusy || input.trim() === ""}
                  className="px-3 py-2 rounded-md text-sm text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border hover:border-blue-500/40 disabled:opacity-40"
                >
                  {lookupBusy ? "Looking up\u2026" : "Add"}
                </button>
              </div>
              {fieldError && <p className="text-xs text-red-400 mt-1.5">{fieldError}</p>}
              <FirstShareTeams value={pickedTeams} onChange={setPickedTeams} onOffered={setTeamsOffered} disabled={working} />
            </>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 px-6 pb-6">
          {state.kind === "ready" && !working && result === null && info?.kind === "none" && !button.enabled && button.hint && (
            <span className="mr-auto text-xs text-idemora-text-muted">{button.hint}</span>
          )}
          {!working && (
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-md text-sm text-idemora-text-muted hover:text-idemora-text-normal transition-colors duration-150"
            >
              {result?.kind === "done" ? "Done" : "Close"}
            </button>
          )}
          {state.kind === "ready" && !working && result?.kind === "failed" && (
            <button
              onClick={() => setResult(null)}
              className="px-4 py-2 rounded-md text-sm text-idemora-text-normal bg-idemora-bg-secondary border border-idemora-border hover:border-blue-500/40"
            >
              Try again
            </button>
          )}
          {state.kind === "ready" && !working && result === null && info?.kind === "active" && (
            <button
              onClick={() => void publishAgain()}
              disabled={manageBusy || removing !== null || confirmEnd !== null}
              title="Publishes every change and ignores the ticks in Review changes. Edits made in the copy are overwritten."
              className="px-4 py-2 rounded-md text-sm text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600"
            >
              Publish all changes
            </button>
          )}
          {state.kind === "ready" && !working && result === null && info?.kind === "none" && (
            <button
              onClick={() => void runShare()}
              disabled={!button.enabled}
              className="px-4 py-2 rounded-md text-sm text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-600"
            >
              Share
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
