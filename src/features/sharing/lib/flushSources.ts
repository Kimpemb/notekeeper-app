// src/features/sharing/lib/flushSources.ts
//
// Q21: before Publish reads the source notes from the local database, make sure edits still
// sitting in an open editor have been saved. Autosave is a debounce (1 s by default, 30 s hard
// cap), so without this the last moments of typing could be missing from the published copy.
//
// PURE: every outside effect is passed in, so it is tested without the editor or the database.
// The live wiring is in flushSourcesLive.ts.

export interface FlushDeps {
  /** How many editors are open for this note (pendingSaves.openEditorCount). */
  openCount: (noteId: string) => number;
  /** Ask every mounted editor in an active tab to save now (the idemora:force-save event). */
  requestSave: () => void;
  sleep: (ms: number) => Promise<void>;
  /** Resolves true when no save of the note is in flight, false on timeout (pendingSaves.waitForSaves). */
  waitForSaves: (noteId: string, timeoutMs: number) => Promise<boolean>;
}

export interface FlushResult {
  /** Source notes that had an open editor and were waited for. */
  checked: string[];
  /** Notes whose save could not be confirmed within the wait. Publish goes ahead anyway. */
  unconfirmed: string[];
}

/**
 * A forced save only counts as pending once the editor's idle callback runs (up to 300 ms after
 * the request), so waiting at once would see "no save" and return too early. Hence the pause.
 */
export const FLUSH_PAUSE_MS = 400;
export const FLUSH_WAIT_MS = 8000;

export async function flushOpenSources(noteIds: string[], deps: FlushDeps): Promise<FlushResult> {
  const checked = noteIds.filter((id) => deps.openCount(id) > 0);
  if (checked.length === 0) return { checked: [], unconfirmed: [] };

  deps.requestSave();
  await deps.sleep(FLUSH_PAUSE_MS);

  const unconfirmed: string[] = [];
  for (const id of checked) {
    const done = await deps.waitForSaves(id, FLUSH_WAIT_MS);
    if (!done) unconfirmed.push(id);
  }
  return { checked, unconfirmed };
}
