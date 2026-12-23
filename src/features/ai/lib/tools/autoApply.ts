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

// ─── Undo safety (no 60-second window for auto-applied edits) ────────────────
// Undo writes the old content back over the note, so it is only safe while the note is
// still as the AI left it. We compare a signature of the note's text and block structure
// (not the raw JSON and not notes.revision: the editor re-saves a note on its own, which
// changes both without the user changing anything).

type Json = Record<string, unknown>;

const SIG_TEXTBLOCKS = new Set(["paragraph", "heading", "codeBlock"]);

function sigText(node: Json): string {
  if (node.type === "text") return typeof node.text === "string" ? node.text : "";
  const kids = Array.isArray(node.content) ? (node.content as Json[]) : [];
  return kids.map(sigText).join("");
}

/** One line per block: its type (and heading level) plus its whitespace-normalised text. Empty paragraphs are skipped. */
export function contentSignature(doc: unknown): string {
  const lines: string[] = [];
  const walk = (node: Json) => {
    if (!node || typeof node !== "object") return;
    const type = node.type as string | undefined;
    if (type && SIG_TEXTBLOCKS.has(type)) {
      const text = sigText(node).replace(/\s+/g, " ").trim();
      if (!text) return;
      const level = type === "heading" ? String((node.attrs as Json | undefined)?.level ?? "") : "";
      lines.push(`${type}${level}:${text}`);
      return;
    }
    if (type === "image" || type === "subPage" || type === "inlineMath" || type === "blockMath" || type === "table") {
      lines.push(type);
    }
    if (Array.isArray(node.content)) for (const k of node.content as Json[]) walk(k);
  };
  walk((doc ?? {}) as Json);
  return lines.join("\n");
}

export type UndoVerdict = "ok" | "changed" | "missing" | "unknown";

export function undoVerdict(signatureAfter: string | undefined, currentSignature: string | null): UndoVerdict {
  if (currentSignature === null) return "missing";
  if (signatureAfter === undefined) return "unknown";
  return signatureAfter === currentSignature ? "ok" : "changed";
}

export const UNDO_BLOCKED_MESSAGE: Record<Exclude<UndoVerdict, "ok">, string> = {
  changed: "The note changed after this edit, so undoing would overwrite newer changes. Use Versions to go back to an earlier copy.",
  missing: "The note no longer exists.",
  unknown: "Could not confirm the note is unchanged, so Undo is off. Use Versions instead.",
};

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function formatAgo(thenMs: number, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - thenMs) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
