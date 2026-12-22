// src/features/sharing/components/ActiveShareView.tsx
//
// UI-C: the share dialog's screen for a note that is already shared (people, teams, Review
// changes, Unlink, Stop sharing, Publish all changes). Pulled out of ShareDialog.tsx (Q34): this
// component owns the state that only this screen uses (the add field, the remove and end
// confirmations, the notice) and asks the dialog only to reload the share info, publish, or
// switch to the not-shared screen. Hover and theme rules: shareStyles.ts.

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useSyncStore } from "@/features/sync/store/useSyncStore";
import type { PersonRow, ShareInfo } from "@/features/sharing/lib/shareInfo";
import { lookupHandle } from "@/features/sharing/lib/handlesLive";
import { checkAfterLookup, checkBeforeLookup, type Person } from "@/features/sharing/lib/sharePeople";
import { grantAccess, revokeAccess } from "@/features/sharing/lib/shareGrantsLive";
import { endShare } from "@/features/sharing/lib/shareEndLive";
import {
  addedLine,
  END_CONFIRM_TEXT,
  END_DONE_LINE,
  removeConfirmText,
  removedLine,
  type EndKind,
} from "@/features/sharing/lib/shareManage";
import {
  personInitial,
  PUBLISH_ALL_HINT,
  PUBLISH_ALL_TITLE,
  statusView,
} from "@/features/sharing/lib/shareStatusView";
import {
  btn,
  CARD,
  CARD_ROW,
  chip,
  DIALOG_BODY,
  DIALOG_FOOTER,
  DIALOG_HEADER,
  ICON_BTN,
  INPUT,
  PANE,
  PANEL,
  SECTION_LABEL,
} from "@/features/sharing/lib/shareStyles";
import { ReviewChangesRow } from "@/features/sharing/components/ReviewChangesRow";
import { ReviewChangesScreen } from "@/features/sharing/components/ReviewChangesScreen";
import { ShareTeamsBlock } from "@/features/sharing/components/ShareTeamsBlock";

interface Props {
  noteId: string;
  title: string;
  info: Extract<ShareInfo, { kind: "active" }>;
  onClose: () => void;
  /** Reload the share info (people, teams, changed count). */
  onRefresh: () => Promise<void>;
  /** Publish all changes (the dialog runs it and shows the result screen). */
  onPublishAll: () => void;
  /** Unlink or Stop sharing finished: the dialog switches to the not-shared screen with this line. */
  onEnded: (notice: string) => void;
  /** The dialog asks this on Escape: true when the screen handled it (it went back). */
  escapeRef: { current: (() => boolean) | null };
  /** What the run that brought the person here said (headline first). Null when there is none. */
  banner: string[] | null;
  onDismissBanner: () => void;
}

export function ActiveShareView({ noteId, title, info, onClose, onRefresh, onPublishAll, onEnded, escapeRef, banner, onDismissBanner }: Props) {
  const myId = useSyncStore((s) => s.session?.user.id ?? null);
  const [input, setInput] = useState("");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [manageBusy, setManageBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PersonRow | null>(null);
  const [confirmEnd, setConfirmEnd] = useState<EndKind | null>(null);
  const [view, setView] = useState<"main" | "review">("main");
  // The Review changes pane stays mounted while it slides out, then unmounts (so it reloads fresh).
  const [showReview, setShowReview] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const slideTimer = useRef<number | null>(null);

  useEffect(() => () => { if (slideTimer.current !== null) window.clearTimeout(slideTimer.current); }, []);

  function openReview() {
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    setNotice(null);
    setShowReview(true);
    // Two frames, so the pane is drawn off to the right first and then slides in.
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => setView("review")));
  }

  function closeReview() {
    setView("main");
    if (slideTimer.current !== null) window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(() => setShowReview(false), 300);
  }

  // Escape on the Review changes screen goes back instead of closing the dialog.
  useEffect(() => {
    escapeRef.current =
      view === "review"
        ? () => {
            if (!reviewBusy) closeReview();
            return true;
          }
        : null;
    return () => {
      escapeRef.current = null;
    };
  }, [view, reviewBusy, escapeRef]);

  const status = statusView({ people: info.people.length, teams: info.teams.length, changed: info.changed });
  const busy = manageBusy || lookupBusy;
  const confirming = removing !== null || confirmEnd !== null;

  // The result banner has done its job once the person starts something else.
  useEffect(() => {
    if (banner && busy) onDismissBanner();
  }, [banner, busy, onDismissBanner]);

  /** Look up a handle and give that person read access (no publish, D-E). */
  async function grantPerson() {
    if (lookupBusy || manageBusy) return;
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
    await onRefresh();
    setManageBusy(false);
  }

  async function removeConfirmed() {
    if (!removing || manageBusy) return;
    const who = removing;
    setManageBusy(true);
    setFieldError(null);
    const r = await revokeAccess(info.rootCopyId, who.userId);
    if (!r.ok) { setManageBusy(false); setFieldError(r.text); setRemoving(null); return; }
    setNotice(removedLine(who.handle));
    setRemoving(null);
    await onRefresh();
    setManageBusy(false);
  }

  async function endConfirmed() {
    if (!confirmEnd || manageBusy) return;
    const kind = confirmEnd;
    setManageBusy(true);
    setFieldError(null);
    const r = await endShare(kind, info.rootCopyId);
    setManageBusy(false);
    setConfirmEnd(null);
    if (!r.ok) { setFieldError(r.text); return; }
    onEnded(END_DONE_LINE[kind]);
  }

  const main = (
    <>
      <div className={DIALOG_HEADER}>
        <p className="text-base font-semibold text-idemora-text-normal mb-1.5 break-words">Share &ldquo;{title}&rdquo;</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm text-idemora-text-muted mr-1">{status.who}</span>
          {status.chips.map((c) => (
            <span key={c.text} className={chip(c.tone)}>{c.text}</span>
          ))}
        </div>
      </div>

      <div className={DIALOG_BODY}>
        <ReviewChangesRow changed={info.changed} disabled={busy} onOpen={openReview} />

        {banner && banner.length > 0 && (
          <div className="mt-3 rounded-lg border border-idemora-border p-3 space-y-1" role="status">
            <p className="text-sm text-idemora-text-normal">{banner[0]}</p>
            {banner.slice(1).map((line) => (
              <p key={line} className="text-xs text-idemora-text-muted leading-relaxed">{line}</p>
            ))}
          </div>
        )}

        {notice && <p className="text-xs text-idemora-text-muted mt-3">{notice}</p>}

        <p className={`${SECTION_LABEL} mt-6 mb-2`}>People with access</p>
        {info.people.length === 0 ? (
          <p className="text-xs text-idemora-text-muted">{info.teams.length > 0 ? "No one directly." : "No one yet."}</p>
        ) : (
          <ul className={CARD}>
            {info.people.map((p) => (
              <li key={p.userId} className={CARD_ROW}>
                <span
                  aria-hidden
                  className="shrink-0 h-7 w-7 rounded-full flex items-center justify-center text-xs font-medium bg-blue-500/15 text-blue-700 dark:text-blue-300"
                >
                  {personInitial(p.handle)}
                </span>
                <span className="min-w-0 flex-1 text-sm text-idemora-text-normal break-words">{p.label}</span>
                <span className={chip("neutral")}>{p.role}</span>
                <button
                  type="button"
                  onClick={() => { setRemoving(p); setFieldError(null); setNotice(null); }}
                  disabled={manageBusy || confirming}
                  aria-label={`Remove ${p.label}`}
                  title="Remove access"
                  className={ICON_BTN}
                >
                  <X size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        {removing && (
          <div className={`mt-3 ${PANEL}`}>
            <p className="text-sm text-idemora-text-normal leading-relaxed">{removeConfirmText(removing.handle)}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setRemoving(null)} disabled={manageBusy} className={btn("ghost")}>
                Cancel
              </button>
              <button type="button" onClick={() => void removeConfirmed()} disabled={manageBusy} className={btn("dangerSolid")}>
                {manageBusy ? "Removing\u2026" : "Remove"}
              </button>
            </div>
          </div>
        )}

        {!confirming && (
          <div className="mt-2 flex gap-2">
            <input
              value={input}
              onChange={(e) => { setInput(e.target.value); setFieldError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void grantPerson(); } }}
              placeholder="Add a person by @handle"
              className={INPUT}
            />
            <button
              type="button"
              onClick={() => void grantPerson()}
              disabled={busy || input.trim() === ""}
              className={btn("secondary", "lg")}
            >
              {busy ? "Adding\u2026" : "Add"}
            </button>
          </div>
        )}
        {fieldError && <p className="text-xs text-red-500 dark:text-red-400 mt-1.5">{fieldError}</p>}

        <ShareTeamsBlock
          rootCopyId={info.rootCopyId}
          teams={info.teams}
          disabled={manageBusy || removing !== null || confirmEnd !== null}
          onChanged={onRefresh}
          onNotice={setNotice}
        />

        {confirmEnd && (
          <div className={`mt-6 ${PANEL}`}>
            <p className="text-sm text-idemora-text-normal leading-relaxed">{END_CONFIRM_TEXT[confirmEnd]}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmEnd(null)} disabled={manageBusy} className={btn("ghost")}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void endConfirmed()}
                disabled={manageBusy}
                className={confirmEnd === "stop" ? btn("dangerSolid") : btn("secondary")}
              >
                {manageBusy ? "Working\u2026" : confirmEnd === "stop" ? "Stop sharing" : "Unlink"}
              </button>
            </div>
          </div>
        )}

        {!confirming && (
          <>
            <p className={`${SECTION_LABEL} mt-6 mb-2`}>Manage</p>
            <ul className={CARD}>
              <li className={`${CARD_ROW} justify-between`}>
                <span className="min-w-0 text-xs text-idemora-text-muted">Readers keep the copy, but it stops updating from your note.</span>
                <button
                  type="button"
                  onClick={() => { setConfirmEnd("unlink"); setFieldError(null); setNotice(null); }}
                  disabled={manageBusy}
                  className={`shrink-0 ${btn("secondary")}`}
                >
                  Unlink
                </button>
              </li>
              <li className={`${CARD_ROW} justify-between`}>
                <span className="min-w-0 text-xs text-idemora-text-muted">Everyone loses access at once. The copy stays private.</span>
                <button
                  type="button"
                  onClick={() => { setConfirmEnd("stop"); setFieldError(null); setNotice(null); }}
                  disabled={manageBusy}
                  className={`shrink-0 ${btn("danger")}`}
                >
                  Stop sharing
                </button>
              </li>
            </ul>
            <p className="text-xs text-idemora-text-muted mt-4 leading-relaxed">{PUBLISH_ALL_HINT}</p>
          </>
        )}
      </div>

      <div className={DIALOG_FOOTER}>
        <button type="button" onClick={onClose} className={btn("ghost", "lg")}>Close</button>
        <button
          type="button"
          onClick={onPublishAll}
          disabled={manageBusy || confirming}
          title={PUBLISH_ALL_TITLE}
          className={status.upToDate ? btn("secondary", "lg") : btn("primary", "lg")}
        >
          Publish all changes
        </button>
      </div>
    </>
  );

  const inReview = view === "review";
  return (
    <div className="relative flex-1 min-h-0 overflow-hidden">
      <div
        inert={inReview}
        aria-hidden={inReview}
        className={`${PANE} ${inReview ? "-translate-x-1/4 opacity-0 pointer-events-none" : "translate-x-0 opacity-100"}`}
      >
        {main}
      </div>
      {showReview && (
        <div
          inert={!inReview}
          aria-hidden={!inReview}
          className={`${PANE} bg-idemora-bg-primary shadow-[-12px_0_24px_rgba(0,0,0,0.18)] ${inReview ? "translate-x-0" : "translate-x-full"}`}
        >
          <ReviewChangesScreen
            sourceRootId={noteId}
            onBack={closeReview}
            onPublished={() => void onRefresh()}
            onBusy={setReviewBusy}
          />
        </div>
      )}
    </div>
  );
}
