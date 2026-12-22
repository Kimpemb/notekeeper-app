// src/features/sharing/components/ShareDialog.tsx
//
// M5 slice 5.3: the share dialog shell. Opens from the sidebar menu ("Share..."), the editor's
// Share button or Ctrl+Shift+D. Checks the two things that can block sharing before any form
// (signed in, vault gate open) and shows the blocked sentence from shareDialogText.
//
// UI-C / UI-D: the screen for a note that is already shared lives in ActiveShareView.tsx, the
// form for a note that is not shared yet in FirstShareForm.tsx. This file keeps the loading, the
// first-share run, Publish all changes and the result screens (Q34). Styles: shareStyles.ts.

import { useEffect, useRef, useState } from "react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import { isVaultGateOpen } from "@/features/sync/lib/vaultGate";
import { BLOCKED_TEXT, MIRROR_NOT_SYNCED_LINE, progressView, type ProgressLike } from "@/features/sharing/lib/shareDialogText";
import { dialogGate, type GateState, type HandleState } from "@/features/sharing/lib/shareEligibility";
import { useProfileStore } from "@/features/sharing/store/useProfileStore";
import { lookupHandle } from "@/features/sharing/lib/handlesLive";
import { loadSharePreview, hasLinkedShare } from "@/features/sharing/lib/sharePreviewLive";
import { publishAndShare, type PublishShareOutcome } from "@/features/sharing/lib/publishShare";
import { runScreen, shareButtonState, type RunScreen } from "@/features/sharing/lib/shareRun";
import { classifyError } from "@/features/sync/lib/classifyError";
import { loadShareInfo } from "@/features/sharing/lib/shareInfoLive";
import type { ShareInfo } from "@/features/sharing/lib/shareInfo";
import { useShareMarkerStore } from "@/features/sharing/store/useShareMarkerStore";
import type { PreviewSummary } from "@/features/sharing/lib/sharePreview";
import { checkAfterLookup, checkBeforeLookup, removePerson, type Person } from "@/features/sharing/lib/sharePeople";
import { shareWithPickedTeams } from "@/features/sharing/lib/shareTeamsRunLive";
import type { TeamPick } from "@/features/sharing/lib/shareTeamsRun";
import { btn, DIALOG_BODY, DIALOG_CARD, DIALOG_CARD_FIXED, DIALOG_FOOTER, DIALOG_HEADER } from "@/features/sharing/lib/shareStyles";
import { ActiveShareView } from "@/features/sharing/components/ActiveShareView";
import { FirstShareForm } from "@/features/sharing/components/FirstShareForm";

interface Props {
  noteId: string;
  onClose: () => void;
}

function WorkingView({ progress }: { progress: ProgressLike | null }) {
  const view = progressView(progress);
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <p className="text-sm text-idemora-text-normal leading-relaxed">{view.text}</p>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-idemora-border">
        <div
          className={`h-full rounded-full bg-blue-500 transition-all duration-300 ${view.fraction === null ? "w-1/3 animate-pulse" : ""}`}
          style={view.fraction === null ? undefined : { width: `${Math.round(view.fraction * 100)}%` }}
        />
      </div>
      <p className="text-xs text-idemora-text-muted">Keep this window open until it finishes.</p>
    </div>
  );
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
  const escapeRef = useRef<(() => boolean) | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pickedTeams, setPickedTeams] = useState<TeamPick[]>([]);
  const [teamsOffered, setTeamsOffered] = useState(false);
  const [progress, setProgress] = useState<ProgressLike | null>(null);
  // What the last run said, shown at the top of the shared screen instead of a dead-end screen.
  const [banner, setBanner] = useState<string[] | null>(null);
  const runId = useRef(0);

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
      if (e.key === "Escape") {
        e.preventDefault();
        if (workingRef.current) return;
        if (escapeRef.current?.()) return;
        onClose();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const state = dialogGate({ signedIn, gate, handle });
  const button = shareButtonState({ peopleCount: people.length, teamCount: pickedTeams.length, teamsOffered, preview, lookupBusy });
  const idle = state.kind === "ready" && !working && result === null;
  const activeInfo = idle && info?.kind === "active" ? info : null;
  const noneScreen = idle && info?.kind === "none";

  /**
   * After a run: on success go straight back to the shared screen (people, Add, Publish) with the
   * result as a banner, so sharing with someone else needs no reopening. Failures, and a success
   * whose share info cannot be reloaded, keep the result screen.
   */
  async function land(screen: RunScreen, outcome: PublishShareOutcome | null) {
    const mine = ++runId.current;
    if (screen.kind === "done") {
      setProgress({ stage: "finishing" });
      const next = await loadShareInfo(noteId);
      if (next.kind === "active") {
        setInfo(next);
        setBanner(screen.lines);
        screen = { kind: "done", lines: [] };
      }
    }
    workingRef.current = false;
    setWorking(false);
    setProgress(null);
    setResult(screen.kind === "done" && screen.lines.length === 0 ? null : screen);

    // The mirror finishes after the share returns; a late failure joins the same message.
    if (outcome && outcome.ok) {
      void outcome.mirrorDone.then((m) => {
        if (m.synced || runId.current !== mine) return;
        const add = (lines: string[]) =>
          lines.includes(MIRROR_NOT_SYNCED_LINE) ? lines : [lines[0] ?? "", MIRROR_NOT_SYNCED_LINE, ...lines.slice(1)];
        setBanner((b) => (b ? add(b) : b));
        setResult((r) => (r?.kind === "done" ? { kind: "done", lines: add(r.lines) } : r));
      });
    }
  }

  async function runShare() {
    if (workingRef.current || !button.enabled) return;
    workingRef.current = true;
    setWorking(true);
    setFieldError(null);
    setBanner(null);
    setProgress(null);
    let screen: RunScreen;
    let outcome: PublishShareOutcome | null = null;
    try {
      const isRepublish = await hasLinkedShare(noteId);
      outcome = await publishAndShare(noteId, { userIds: people.map((p) => p.userId), onProgress: setProgress });
      if (outcome.ok && pickedTeams.length > 0) setProgress({ stage: "teams" });
      const teamOpts = outcome.ok ? await shareWithPickedTeams(outcome.published.rootCopyId, pickedTeams) : {};
      screen = runScreen(outcome, { isRepublish, ...teamOpts });
      if (outcome.ok) void useShareMarkerStore.getState().set(noteId, outcome.share.grantsTotal);
    } catch (err) {
      console.warn("[share] run failed:", err);
      screen = { kind: "failed", text: classifyError(err, "apply").text };
    }
    await land(screen, outcome);
  }

  async function refreshInfo() {
    const next = await loadShareInfo(noteId);
    setInfo(next);
  }

  /** Reopened screen: publish again. Passes no one new: people are added with "Add". */
  async function publishAgain() {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(true);
    setFieldError(null);
    setNotice(null);
    setBanner(null);
    setProgress(null);
    let screen: RunScreen;
    let outcome: PublishShareOutcome | null = null;
    try {
      outcome = await publishAndShare(noteId, { userIds: [], onProgress: setProgress });
      const teamNames = info?.kind === "active" ? info.teams.map((t) => t.name) : undefined;
      screen = runScreen(outcome, { isRepublish: true, addingPeople: false, teamNames });
      if (outcome.ok) void useShareMarkerStore.getState().set(noteId, outcome.share.grantsTotal);
    } catch (err) {
      console.warn("[share] publish again failed:", err);
      screen = { kind: "failed", text: classifyError(err, "apply").text };
    }
    await land(screen, outcome);
  }

  /** Unlink or Stop sharing finished: back to the not-shared screen with the confirmation line. */
  function onEnded(line: string) {
    setNotice(line);
    setInput("");
    setFieldError(null);
    setPeople([]);
    setPickedTeams([]);
    setInfo({ kind: "none" });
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
      data-overlay-sentinel className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-[2px]"
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current && !workingRef.current) onClose(); }}
    >
      <div
        className={activeInfo ? DIALOG_CARD_FIXED : DIALOG_CARD}
        onClick={(e) => e.stopPropagation()}
      >
        {activeInfo ? (
          <ActiveShareView
            noteId={noteId}
            title={title}
            info={activeInfo}
            onClose={onClose}
            onRefresh={refreshInfo}
            onPublishAll={() => void publishAgain()}
            onEnded={onEnded}
            escapeRef={escapeRef}
            banner={banner}
            onDismissBanner={() => setBanner(null)}
          />
        ) : (
          <>
            <div className={DIALOG_HEADER}>
              <p className="text-base font-semibold text-idemora-text-normal break-words">
                Share &ldquo;{title}&rdquo;
              </p>
            </div>
            <div className={DIALOG_BODY}>
              {state.kind === "checking" && (
                <p className="text-sm text-idemora-text-muted leading-relaxed">Checking sync&hellip;</p>
              )}
              {state.kind === "blocked" && (
                <p className="text-sm text-idemora-text-muted leading-relaxed">{BLOCKED_TEXT[state.blocked]}</p>
              )}
              {state.kind === "ready" && working && (
                <WorkingView progress={progress} />
              )}
              {state.kind === "ready" && !working && result?.kind === "done" && (
                <div className="space-y-1.5">
                  {result.lines.map((line) => (
                    <p key={line} className="text-sm text-idemora-text-muted leading-relaxed">{line}</p>
                  ))}
                </div>
              )}
              {state.kind === "ready" && !working && result?.kind === "failed" && (
                <p className="text-sm text-red-500 dark:text-red-400 leading-relaxed">{result.text}</p>
              )}
              {idle && info === null && (
                <p className="text-sm text-idemora-text-muted leading-relaxed">Checking sharing&hellip;</p>
              )}
              {idle && info?.kind === "error" && (
                <p className="text-sm text-red-500 dark:text-red-400 leading-relaxed">{info.text}</p>
              )}
              {noneScreen && (
                <FirstShareForm
                  notice={notice}
                  preview={preview}
                  people={people}
                  onRemovePerson={(id) => setPeople((list) => removePerson(list, id))}
                  input={input}
                  onInput={(v) => { setInput(v); setFieldError(null); }}
                  onAdd={() => void addPerson()}
                  lookupBusy={lookupBusy}
                  fieldError={fieldError}
                  pickedTeams={pickedTeams}
                  onPickTeams={setPickedTeams}
                  onTeamsOffered={setTeamsOffered}
                  working={working}
                />
              )}
            </div>
            <div className={DIALOG_FOOTER}>
              {noneScreen && !button.enabled && button.hint && (
                <span className="mr-auto text-xs text-idemora-text-muted">{button.hint}</span>
              )}
              {!working && (
                <button type="button" onClick={onClose} className={btn("ghost", "lg")}>
                  {result?.kind === "done" ? "Done" : "Close"}
                </button>
              )}
              {state.kind === "ready" && !working && result?.kind === "failed" && (
                <button type="button" onClick={() => setResult(null)} className={btn("secondary", "lg")}>
                  Try again
                </button>
              )}
              {noneScreen && (
                <button type="button" onClick={() => void runShare()} disabled={!button.enabled} className={btn("primary", "lg")}>
                  Share
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
