// src/features/sharing/components/CloneButton.tsx
//
// M7: the Clone button in the viewer's reserved action area, and its confirmation dialog.
// Opening the dialog fetches the notes and plans (nothing is written); Clone writes them.

import { useState } from "react";
import { useSharedReaderStore } from "@/features/sharing/store/useSharedReaderStore";
import { useAIStore } from "@/features/ai/store/useAIStore";
import { subtreeIds, type CloneNotePlan } from "@/features/sharing/lib/cloneCore";
import { openClone, prepareClone, writeClone, type ClonePrepared } from "@/features/sharing/lib/cloneLive";
import { sharedLoadErrorText } from "@/features/sharing/lib/sharedWithMeText";
import {
  CLONE_BAD_CONTENT,
  CLONE_BUTTON,
  CLONE_CANCEL,
  CLONE_CHANGED,
  CLONE_CLONING,
  CLONE_CLOSE,
  CLONE_CONFIRM,
  CLONE_DIALOG_TITLE,
  CLONE_FAILED,
  CLONE_NO_ACCESS,
  CLONE_OPEN,
  CLONE_PREPARING,
  CLONE_TOO_BIG,
  CLONE_UNTRACKED,
  cloneDone,
  cloneIndexing,
  cloneSummary,
} from "@/features/sharing/lib/cloneText";

type Phase =
  | { kind: "closed" }
  | { kind: "preparing" }
  | { kind: "ready"; plan: ClonePrepared }
  | { kind: "cloning" }
  | { kind: "done"; count: number; rootId: string }
  | { kind: "error"; text: string };

interface Props {
  noteId: string;
  title: string;
}

export function CloneButton({ noteId, title }: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "closed" });

  async function start() {
    setPhase({ kind: "preparing" });
    const { rootId, tree } = useSharedReaderStore.getState();
    const ids = subtreeIds(tree, noteId);
    if (!rootId || ids.length === 0) {
      setPhase({ kind: "error", text: CLONE_CHANGED });
      return;
    }
    const res = await prepareClone({ shareRootId: rootId, ids, rootId: noteId });
    if (res.ok) {
      setPhase({ kind: "ready", plan: res });
      return;
    }
    const text =
      res.reason === "no_access"
        ? CLONE_NO_ACCESS
        : res.reason === "incomplete"
          ? CLONE_CHANGED
          : res.reason === "too_many_notes"
            ? CLONE_TOO_BIG
            : res.reason === "bad_content"
              ? CLONE_BAD_CONTENT
              : sharedLoadErrorText(res.offline ? "offline" : "other");
    setPhase({ kind: "error", text });
  }

  async function confirm(plan: ClonePrepared) {
    setPhase({ kind: "cloning" });
    const res = await writeClone(plan);
    if (res.ok) setPhase({ kind: "done", count: res.count, rootId: res.rootId });
    else setPhase({ kind: "error", text: CLONE_FAILED });
  }

  const close = () => setPhase({ kind: "closed" });
  const busy = phase.kind === "preparing" || phase.kind === "cloning";

  return (
    <>
      <button
        onClick={() => void start()}
        disabled={busy}
        className="px-2.5 py-1 text-sm rounded-md border border-idemora-border text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.07] disabled:opacity-50 transition-colors"
      >
        {CLONE_BUTTON}
      </button>
      {phase.kind !== "closed" && (
        <div
          data-overlay-sentinel className="fixed inset-0 flex items-center justify-center"
          style={{ zIndex: 60, background: "rgba(0,0,0,0.5)" }}
          onClick={() => !busy && close()}
        >
          <div
            className="w-[28rem] max-w-[90%] rounded-lg border border-idemora-border bg-idemora-bg-primary p-5 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-idemora-text-normal">{CLONE_DIALOG_TITLE}</h3>
            {body(phase, title)}
            <div className="flex justify-end gap-2 pt-1">{actions(phase, confirm, close)}</div>
          </div>
        </div>
      )}
    </>
  );
}

function body(phase: Phase, title: string) {
  const muted = "text-sm text-idemora-text-muted";
  if (phase.kind === "preparing") return <p className={muted}>{CLONE_PREPARING}</p>;
  if (phase.kind === "cloning") return <p className={muted}>{CLONE_CLONING}</p>;
  if (phase.kind === "error") return <p className="text-sm text-red-500">{phase.text}</p>;
  if (phase.kind === "done") return <p className="text-sm text-idemora-text-normal">{cloneDone(phase.count)}</p>;
  if (phase.kind === "ready") {
    const notes: CloneNotePlan[] = phase.plan.notes;
    return (
      <>
        <p className="text-sm text-idemora-text-normal truncate">{title}</p>
        <p className={muted}>{cloneSummary(notes.length)}</p>
        {useAIStore.getState().enabled && <p className={muted}>{cloneIndexing(notes.length)}</p>}
        {phase.plan.regenerated && <p className="text-sm text-idemora-text-normal">{CLONE_UNTRACKED}</p>}
      </>
    );
  }
  return null;
}

function actions(phase: Phase, confirm: (p: ClonePrepared) => Promise<void>, close: () => void) {
  const btn =
    "px-3 py-1 text-sm rounded-md border border-idemora-border text-idemora-text-normal hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-colors";
  if (phase.kind === "ready") {
    return (
      <>
        <button className={btn} onClick={close}>{CLONE_CANCEL}</button>
        <button className={btn} onClick={() => void confirm(phase.plan)}>{CLONE_CONFIRM}</button>
      </>
    );
  }
  if (phase.kind === "done") {
    return (
      <>
        <button className={btn} onClick={close}>{CLONE_CLOSE}</button>
        <button className={btn} onClick={() => openClone(phase.rootId)}>{CLONE_OPEN}</button>
      </>
    );
  }
  if (phase.kind === "error") return <button className={btn} onClick={close}>{CLONE_CLOSE}</button>;
  return null;
}
