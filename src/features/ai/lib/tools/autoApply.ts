// src/features/ai/lib/tools/autoApply.ts
//
// Pure helpers for auto-applying reversible note edits. No app imports, so
// tests stay light. The gate (confirmationGate.ts) and chat.ts use these.

/** Note edits that apply without a card: each can be undone and the previous version is kept. */
export const AUTO_APPLY_TOOLS: ReadonlySet<string> = new Set([
  "appendToNote",
  "insertInNote",
  "replaceInNote",
  "rewriteNote",
]);

/** A turn that proposes more writes than this keeps cards for all of them. */
export const MAX_AUTO_APPLY_WRITES = 5;

export function shouldAutoApply(args: {
  enabled:       boolean;
  toolName:      string;
  writesInBatch: number; // every write in this request, including this one
}): boolean {
  if (!args.enabled) return false;
  if (!AUTO_APPLY_TOOLS.has(args.toolName)) return false;
  return args.writesInBatch <= MAX_AUTO_APPLY_WRITES;
}

/** Note title from a preview title like `Write to "Nudge test"`. */
export function noteTitleFromPreview(previewTitle: string): string {
  const m = /^[^"]*"(.*)"\s*$/.exec(previewTitle);
  return m && m[1] ? m[1] : "note";
}

/** Splits a write's resultNote into the fidelity summary and any warning text. */
export function parseWriteResultNote(note: string | undefined): { fidelity?: string; warning?: string } {
  if (!note) return {};
  const out: { fidelity?: string; warning?: string } = {};
  const f = /Fidelity check \(before to after\): (.*?)\.(?:\s|$)/.exec(note);
  if (f) out.fidelity = f[1];
  const w = /WARNING: (.*?)(?:\sTell the user this|$)/.exec(note);
  if (w && w[1].trim()) out.warning = w[1].trim();
  return out;
}
