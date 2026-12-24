// The page each open PDF is showing right now, so the chat can resolve
// "this page" without waiting for the debounced position save.

const pages = new Map<string, number>();

export const setViewingPage = (noteId: string, page: number) => { pages.set(noteId, page); };
export const getViewingPage = (noteId: string): number | null => pages.get(noteId) ?? null;
