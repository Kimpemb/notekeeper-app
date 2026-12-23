// src/features/ai/lib/tools/aiEditLog.ts
//
// In-memory record of when the AI started each edit to a note, this app session.
// A saved version's created_at is when its content was last edited, so the version
// "from before an AI edit" is the newest one with created_at below the moment that
// edit started. Edits from earlier sessions are not known; the AI is told to ask then.

const log = new Map<string, number[]>();

/** `startedAt` must be taken just BEFORE the write runs, so the state after the edit sorts after it. */
export function recordAiEdit(noteId: string, startedAt: number): void {
  const list = log.get(noteId) ?? [];
  list.push(startedAt);
  list.sort((a, b) => a - b);
  log.set(noteId, list);
}

/** Start times of this session's AI edits to a note, oldest first. */
export function getAiEditTimes(noteId: string): number[] {
  return [...(log.get(noteId) ?? [])];
}

export function clearAiEditLog(): void {
  log.clear();
}
