// Remembers where you left each note (editor scroll) and PDF (page), on this device only.
// One tiny app_settings row per note, read only when that note opens. Never synced.
import { getSetting, setSetting } from "@/features/notes/db/queries";
import { timed } from "@/lib/bootProfiler";

const SCROLL_PREFIX = "pos:scroll:";
const PDF_PREFIX    = "pos:pdf:";
const DEBOUNCE_MS   = 1000;

const timers  = new Map<string, ReturnType<typeof setTimeout>>();
const pending = new Map<string, string>();

function flushKey(key: string) {
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.delete(key);
  const value = pending.get(key);
  if (value === undefined) return;
  pending.delete(key);
  setSetting(key, value).catch((e) => console.warn("[positionMemory] save failed:", e));
}

function queueSave(key: string, value: string) {
  pending.set(key, value);
  const t = timers.get(key);
  if (t) clearTimeout(t);
  timers.set(key, setTimeout(() => flushKey(key), DEBOUNCE_MS));
}

async function readNumber(key: string): Promise<number | null> {
  try {
    const raw = await getSetting(key);
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}

export const getSavedScroll = (noteId: string) => readNumber(SCROLL_PREFIX + noteId);
/** Saved scroll for opening a note. Never waits longer than maxWaitMs: if the database is
 *  busy the note simply opens at the top. Resolves to 0 when nothing is saved. */
export function getSavedScrollFast(noteId: string, maxWaitMs = 150): Promise<number> {
  return timed("scroll: read saved position", () => new Promise<number>((resolve) => {
    const t = setTimeout(() => resolve(0), maxWaitMs);
    getSavedScroll(noteId).then((v) => { clearTimeout(t); resolve(v ?? 0); });
  }));
}
export const saveScroll     = (noteId: string, top: number) =>
  queueSave(SCROLL_PREFIX + noteId, String(Math.round(top)));
export const flushScroll    = (noteId: string) => flushKey(SCROLL_PREFIX + noteId);

export const getSavedPdfPage = (noteId: string) => readNumber(PDF_PREFIX + noteId);
export const savePdfPage     = (noteId: string, page: number) =>
  queueSave(PDF_PREFIX + noteId, String(page));
export const flushPdfPage    = (noteId: string) => flushKey(PDF_PREFIX + noteId);