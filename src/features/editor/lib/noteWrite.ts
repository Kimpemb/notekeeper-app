// The one path for changing a note's content from outside the editor:
// lock open editors, save pending typing, write, reload the editors, then run
// the same follow-up steps a typed save gets.

import { liveEditorsFor } from "./liveEditors";
import { waitForSaves } from "./pendingSaves";

async function readContent(noteId: string): Promise<string | null> {
  try {
    const { getNoteById } = await import("@/features/notes/db/queries");
    return (await getNoteById(noteId))?.content ?? null;
  } catch {
    return null;
  }
}

async function runFollowUps(noteId: string, content: string): Promise<void> {
  const step = async (label: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (err) { console.warn(`[noteWrite] ${label} failed:`, err); }
  };
  await step("block revision snapshot", async () => {
    const { writeBlockRevisionSnapshot } = await import("@/features/notes/lib/blockRevisioning");
    await writeBlockRevisionSnapshot(noteId, content);
  });
  await step("hosted push", async () => {
    const { pushToHostedSync } = await import("@/features/sync/lib/pushToHostedSync");
    await pushToHostedSync(noteId);
  });
  await step("indexing", async () => {
    const { useAIStore } = await import("@/features/ai/store/useAIStore");
    if (!useAIStore.getState().enabled) return;
    const { syncNoteBlocks } = await import("@/features/notes/db/queries");
    const { nudgeIndexer } = await import("@/features/ai/lib/indexer");
    await syncNoteBlocks(noteId, content);
    nudgeIndexer();
  });
}

export async function withNoteWrite<T>(noteId: string, write: () => Promise<T>): Promise<T> {
  const editors = liveEditorsFor(noteId);
  editors.forEach((e) => e.setLocked(true));
  try {
    for (const e of editors) await e.flush();
    if (!(await waitForSaves(noteId))) {
      throw new Error("The note is still saving, so nothing was changed. Try again.");
    }
    const before = await readContent(noteId);
    const result = await write();
    const after = await readContent(noteId);
    if (after !== null && after !== before) {
      liveEditorsFor(noteId).forEach((e) => e.reload(after));
      void runFollowUps(noteId, after); // never delays or fails the write
    }
    return result;
  } finally {
    editors.forEach((e) => e.setLocked(false));
  }
}
