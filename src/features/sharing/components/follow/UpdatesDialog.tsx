// src/features/sharing/components/follow/UpdatesDialog.tsx
//
// Tier 2 (T2.4): "Updates from @amy". A fixed-size card in the style of the share dialog: a list
// of what changed in the source, and a slide-in screen for one note. Nothing changes without a
// click: "Apply safe updates" (T2.5) and the one choice per note (T2.6). Grouped as the spec says:
// Updated in the source, Changed in both places, Needs your decision, Title or tags changed, New in the source, Removed from the source,
// Moved in the source. Removed notes: Keep my copy (stops following it) or Move to trash (T2.7b).

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useNoteStore } from "@/features/notes/store/useNoteStore";
import { useUIStore } from "@/features/ui/store/useUIStore";
import { useFollowStore } from "@/features/sharing/store/useFollowStore";
import { CARD, CARD_ROW, DIALOG_BODY, DIALOG_CARD_FIXED, DIALOG_FOOTER, DIALOG_HEADER, INFO_BOX, PANE, ROW_ACTION, SECTION_LABEL, WARNING_BOX, btn, chip } from "@/features/sharing/lib/shareStyles";
import {
  CLOSE_AND_TRASH,
  CLOSE_AND_UPDATE,
  KEEP_ALL,
  KEEP_MY_COPY,
  MOVE_TO_TRASH,
  REMOVED_HINT,
  STOP_FOLLOWING,
  openNotesHint,
  CHECK_NOW,
  COULDNT_CHECK,
  EDITED_BY_YOU,
  FIRST_CHECK_LINE,
  DIFFERENT_HINT,
  GROUP_DIFFERENT,
  GROUP_MOVED,
  GROUP_NEW,
  NEW_HINT,
  GROUP_REMOVED,
  LOADING_UPDATES,
  NO_SAFE_UPDATES,
  NOTHING_TO_UPDATE,
  NOTHING_TO_UPDATE_BUT_DIFFERENT,
  PAUSED_LINE,
  REMOVED_ROW,
  UPDATES_FAILED,
  addNewButton,
  applyButton,
  checkedAgo,
  chipTooltip,
  listTitle,
  moreDifferences,
  publishedAgo,
  statusLabel,
  stopConfirm,
  summaryLine,
} from "@/features/sharing/lib/followText";
import { groupForDialog, type NoteDiff } from "@/features/sharing/lib/followView";
import { UpdateNoteScreen } from "@/features/sharing/components/follow/UpdateNoteScreen";

// The share dialog's fixed card, a little wider, because two block columns sit side by side.
const CARD_CLASS = DIALOG_CARD_FIXED.replace("w-[520px]", "w-[680px]") + " relative";

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <p className={`${SECTION_LABEL} mb-1.5`}>{title}</p>
      <div className={`${CARD} divide-y divide-idemora-border`}>{children}</div>
    </section>
  );
}

function NoteRow({ d, onOpen }: { d: NoteDiff; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={ROW_ACTION}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-idemora-text-normal truncate">{d.title}</span>
        <span className="block text-xs text-idemora-text-muted">{summaryLine(d.summary)}</span>
      </span>
      {d.summary.status === "both_mergeable" && <span className={chip("neutral")}>{EDITED_BY_YOU}</span>}
      <ChevronRight size={16} aria-hidden className="shrink-0 text-idemora-text-muted" />
    </button>
  );
}

export function UpdatesDialog({ rootId, onClose }: { rootId: string; onClose: () => void }) {
  const view = useFollowStore((s) => s.views.get(rootId));
  const diffState = useFollowStore((s) => s.diffs[rootId]);
  const differences = useFollowStore((s) => s.differences[rootId]);
  const plan = useFollowStore((s) => s.plan);
  const rows = useFollowStore((s) => s.rows);
  const addedTitles = useFollowStore((s) => s.addedTitles);
  const checking = useFollowStore((s) => s.checking);
  const applying = useFollowStore((s) => s.applying);
  const applyLines = useFollowStore((s) => s.applyResults[rootId]);
  const lastResult = useFollowStore((s) => s.lastResult);
  const handle = useFollowStore((s) => (view ? (s.handles[view.ownerId] ?? null) : null));
  const notes = useNoteStore((s) => s.notes);

  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const openIdRef = useRef<string | null>(null);
  openIdRef.current = openId;
  const downOnBackdrop = useRef(false);

  const titleOf = useMemo(() => {
    const m = new Map(notes.map((n) => [n.id, n.title]));
    return (id: string) => m.get(id)?.trim() || "Untitled";
  }, [notes]);

  const groups = useMemo(
    () => groupForDialog(rootId, diffState?.notes ?? [], plan, rows, addedTitles, titleOf),
    [rootId, diffState, plan, rows, addedTitles, titleOf]
  );
  const openDiff = openId ? (diffState?.notes.find((d) => d.noteId === openId) ?? null) : null;

  // When an apply finishes, go back to the list: its result lines are shown there.
  const wasApplying = useRef(false);
  useEffect(() => {
    if (wasApplying.current && !applying) setOpenId(null);
    wasApplying.current = applying;
  }, [applying]);

  useEffect(() => {
    void useFollowStore.getState().loadDiffs(rootId);
  }, [rootId, plan]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (openIdRef.current) setOpenId(null);
      else onClose();
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const now = Date.now();
  const status = chipTooltip(publishedAgo(now, view?.publishedAt ?? null), checkedAgo(now, view?.lastCheckedAt ?? null));
  const paused = view?.state === "paused";
  const loading = !paused && (diffState === undefined || diffState.status === "loading") && (view?.counts.changed ?? 0) > 0;
  const noteOpen = openDiff !== null;
  // Removed notes the person has edited since the last update: told apart so trashing is a clear choice.
  const editedIds = useMemo(() => new Set((differences?.items ?? []).map((x) => x.noteId)), [differences]);
  // Safe notes that are open in a tab: apply skips them, so offer to close them and update.
  const openTabIds = useUIStore((st) => [...st.tabs, ...st.pane2Tabs].map((t) => t.noteId).join("|"));
  const activeNoteId = useNoteStore((st) => st.activeNoteId);
  const openSafeCount = (diffState?.notes ?? []).filter((d) => d.safe && (openTabIds.split("|").includes(d.noteId) || activeNoteId === d.noteId)).length;

  return (
    <div
      data-overlay-sentinel className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-[2px]"
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnBackdrop.current) onClose(); }}
    >
      <div className={CARD_CLASS} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={listTitle(handle)}>
        {/* List screen */}
        <div className={`${PANE} ${noteOpen ? "-translate-x-1/4 opacity-0 pointer-events-none" : "translate-x-0 opacity-100"}`} aria-hidden={noteOpen}>
          <div className={DIALOG_HEADER}>
            <p className="text-base font-semibold text-idemora-text-normal truncate">{listTitle(handle)}</p>
            <div className="mt-0.5 flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-xs text-idemora-text-muted">
                {titleOf(rootId)}{status ? ` \u00b7 ${status}` : ""}
              </p>
              <button type="button" disabled={checking} onClick={() => void useFollowStore.getState().check("manual")} className={btn("ghost", "sm")}>
                {checking ? "Checking\u2026" : CHECK_NOW}
              </button>
            </div>
          </div>

          <div className={`${DIALOG_BODY} space-y-4`}>
            {applyLines && applyLines.length > 0 && (
              <div className={INFO_BOX}>
                {applyLines.map((line) => <p key={line}>{line}</p>)}
              </div>
            )}
            {paused && <p className={WARNING_BOX}>{PAUSED_LINE}</p>}
            {(lastResult === "offline" || lastResult === "error" || lastResult === "partial") && (
              <p className="text-xs text-idemora-text-muted">{COULDNT_CHECK}</p>
            )}
            {groups.noBase && <p className={INFO_BOX}>{FIRST_CHECK_LINE}</p>}
            {loading && <p className="text-sm text-idemora-text-muted">{LOADING_UPDATES}</p>}
            {diffState?.status === "error" && <p className="text-sm text-red-500 dark:text-red-400">{UPDATES_FAILED}</p>}

            {groups.updated.length > 0 && (
              <Group title={statusLabel("source_only")}>{groups.updated.map((d) => <NoteRow key={d.noteId} d={d} onOpen={() => setOpenId(d.noteId)} />)}</Group>
            )}
            {groups.both.length > 0 && (
              <Group title={statusLabel("both_mergeable")}>{groups.both.map((d) => <NoteRow key={d.noteId} d={d} onOpen={() => setOpenId(d.noteId)} />)}</Group>
            )}
            {groups.decide.length > 0 && (
              <Group title={statusLabel("needs_review")}>{groups.decide.map((d) => <NoteRow key={d.noteId} d={d} onOpen={() => setOpenId(d.noteId)} />)}</Group>
            )}
            {groups.details.length > 0 && (
              <Group title={statusLabel("details_only")}>{groups.details.map((d) => <NoteRow key={d.noteId} d={d} onOpen={() => setOpenId(d.noteId)} />)}</Group>
            )}
            {groups.added.length > 0 && (
              <Group title={GROUP_NEW}>
                <p className={`${CARD_ROW} text-xs text-idemora-text-muted`}>{NEW_HINT}</p>
                {groups.added.map((a) => <div key={a.copyId} className={CARD_ROW}><span className="text-sm text-idemora-text-normal truncate">{a.title}</span></div>)}
                <div className={`${CARD_ROW} justify-end`}>
                  <button
                    type="button"
                    disabled={paused || checking || applying}
                    onClick={() => void useFollowStore.getState().addNew(rootId)}
                    className={btn("secondary", "sm")}
                  >
                    {addNewButton(groups.added.length)}
                  </button>
                </div>
              </Group>
            )}
            {groups.removed.length > 0 && (
              <Group title={GROUP_REMOVED}>
                <p className={`${CARD_ROW} text-xs text-idemora-text-muted`}>{REMOVED_HINT}</p>
                {groups.removed.map((r) => (
                  <div key={r.noteId} className={CARD_ROW}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-idemora-text-normal truncate">{r.title}</span>
                      <span className="block text-xs text-idemora-text-muted">{REMOVED_ROW}</span>
                    </span>
                    {editedIds.has(r.noteId) && <span className={chip("neutral")}>{EDITED_BY_YOU}</span>}
                    <button
                      type="button"
                      disabled={paused || checking || applying}
                      onClick={() => void useFollowStore.getState().resolveRemoved(rootId, [r.noteId], "keep")}
                      className={btn("secondary", "sm")}
                    >
                      {KEEP_MY_COPY}
                    </button>
                    <button
                      type="button"
                      disabled={paused || checking || applying}
                      onClick={() => void useFollowStore.getState().resolveRemoved(rootId, [r.noteId], "trash")}
                      className={btn("ghost", "sm")}
                    >
                      {openTabIds.split("|").includes(r.noteId) || activeNoteId === r.noteId ? CLOSE_AND_TRASH : MOVE_TO_TRASH}
                    </button>
                  </div>
                ))}
                {groups.removed.length > 1 && (
                  <div className={`${CARD_ROW} justify-end`}>
                    <button
                      type="button"
                      disabled={paused || checking || applying}
                      onClick={() => void useFollowStore.getState().resolveRemoved(rootId, groups.removed.map((r) => r.noteId), "keep")}
                      className={btn("secondary", "sm")}
                    >
                      {KEEP_ALL}
                    </button>
                  </div>
                )}
              </Group>
            )}
            {groups.moved.length > 0 && (
              <Group title={GROUP_MOVED}>
                {groups.moved.map((m) => <div key={m.noteId} className={CARD_ROW}><span className="text-sm text-idemora-text-normal truncate">{m.title}</span></div>)}
              </Group>
            )}
            {!loading && !paused && groups.empty && diffState?.status !== "error" && (
              <p className="text-sm text-idemora-text-muted">{(differences?.items.length ?? 0) > 0 ? NOTHING_TO_UPDATE_BUT_DIFFERENT : NOTHING_TO_UPDATE}</p>
            )}
            {!paused && differences && differences.items.length > 0 && (
              <Group title={GROUP_DIFFERENT}>
                <p className={`${CARD_ROW} text-xs text-idemora-text-muted`}>{DIFFERENT_HINT}</p>
                {differences.items.map((x) => (
                  <div key={x.noteId} className={CARD_ROW}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-idemora-text-normal truncate">{x.title}</span>
                      {x.lines.map((line) => <span key={line} className="block text-xs text-idemora-text-muted">{line}</span>)}
                    </span>
                  </div>
                ))}
                {differences.more > 0 && <p className={`${CARD_ROW} text-xs text-idemora-text-muted`}>{moreDifferences(differences.more)}</p>}
              </Group>
            )}
          </div>

          <div className={DIALOG_FOOTER}>
            {confirmStop ? (
              <>
                <p className="mr-auto text-xs text-idemora-text-muted">{stopConfirm(handle)}</p>
                <button type="button" onClick={() => setConfirmStop(false)} className={btn("secondary")}>Cancel</button>
                <button type="button" disabled={applying} onClick={() => void useFollowStore.getState().stopRoot(rootId)} className={btn("primary")}>{STOP_FOLLOWING}</button>
              </>
            ) : (
              <>
                <button type="button" disabled={applying} onClick={() => setConfirmStop(true)} className={`${btn("ghost", "sm")} mr-auto`}>{STOP_FOLLOWING}</button>
                {!loading && !paused && groups.safeCount === 0 && groups.updated.length + groups.both.length + groups.decide.length + groups.details.length > 0 && (
                  <p className="text-xs text-idemora-text-muted">{NO_SAFE_UPDATES}</p>
                )}
                {!loading && !paused && openSafeCount > 0 && <p className="text-xs text-idemora-text-muted">{openNotesHint(openSafeCount)}</p>}
                <button type="button" onClick={onClose} className={btn("secondary")}>Close</button>
                {!loading && !paused && openSafeCount > 0 && (
                  <button
                    type="button"
                    disabled={checking || applying}
                    onClick={() => void useFollowStore.getState().applySafe(rootId, true)}
                    className={btn("secondary")}
                  >
                    {CLOSE_AND_UPDATE}
                  </button>
                )}
                <button
                  type="button"
                  disabled={groups.safeCount === 0 || loading || paused || checking || applying}
                  onClick={() => void useFollowStore.getState().applySafe(rootId)}
                  className={btn("primary")}
                >
                  {applying ? "Updating\u2026" : applyButton(groups.safeCount)}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Note screen */}
        <div
          className={`${PANE} bg-idemora-bg-primary shadow-[-12px_0_24px_rgba(0,0,0,0.18)] ${noteOpen ? "translate-x-0" : "translate-x-full pointer-events-none"}`}
          aria-hidden={!noteOpen}
        >
          {openDiff && (
            <UpdateNoteScreen
              diff={openDiff}
              onBack={() => setOpenId(null)}
              applying={applying}
              onStop={() => void useFollowStore.getState().stopNote(rootId, openDiff.noteId)}
              onApply={(choice) => void useFollowStore.getState().applyChoice(rootId, openDiff.noteId, choice)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
