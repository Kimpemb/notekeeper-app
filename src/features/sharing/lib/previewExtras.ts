// src/features/sharing/lib/previewExtras.ts
//
// M10: PURE. The extra preview facts the share dialog shows beside the counts: notes whose text
// looks like it holds a secret, links that become plain text, placeholders, and the full list of
// what is copied and skipped. No DB, no network. The secrets check only warns; it never blocks.

import type { PublishPlanResult } from "@/features/sharing/lib/publishPlan";
import type { SkipReason } from "@/features/sharing/lib/publishPlan";

export interface PreviewExtras {
  /** Titles of copied notes whose text looks like it contains a secret. */
  secretNotes: string[];
  /** Links to notes outside the share (they become plain text in the copy). */
  outsideLinks: number;
  /** Images, attachments and queries that become "not shared" placeholders. */
  placeholders: number;
  copied: string[];
  skipped: { title: string; reason: SkipReason; direct: boolean }[];
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z])(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)\s*[:=]\s*["']?[^\s"']{6,}/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bsk_live_[A-Za-z0-9]{16,}/,
  /\bghp_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bsb_secret_[A-Za-z0-9_-]{16,}/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

/** True when the text has a key-like string or a "password=value" style line. */
export function looksLikeSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

/** Every text node of a note's JSON content, one per line. Falls back to the raw string. */
export function plainTextOf(content: string): string {
  try {
    const out: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node === null || typeof node !== "object") return;
      const o = node as Record<string, unknown>;
      if (typeof o.text === "string") out.push(o.text);
      if (o.content !== undefined) walk(o.content);
    };
    walk(JSON.parse(content));
    return out.join("\n");
  } catch {
    return content;
  }
}

export function buildPreviewExtras(plan: PublishPlanResult): PreviewExtras | undefined {
  if (!plan.ok) return undefined;
  return {
    secretNotes: plan.notes.filter((n) => looksLikeSecret(plainTextOf(n.content))).map((n) => n.title || "Untitled"),
    outsideLinks: plan.stats.noteLinksFlattened,
    placeholders: plan.stats.imagesReplaced + plan.stats.attachmentsReplaced + plan.stats.queriesReplaced,
    copied: plan.notes.map((n) => n.title || "Untitled"),
    skipped: plan.skipped.map((s) => ({ title: s.title || "Untitled", reason: s.reason, direct: s.direct })),
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function secretsWarning(titles: readonly string[]): string | null {
  if (titles.length === 0) return null;
  const shown = titles.slice(0, 3).join(", ");
  const more = titles.length > 3 ? ` and ${titles.length - 3} more` : "";
  return `${plural(titles.length, "note", "notes")} may contain a password or key (${shown}${more}). Readers will see the text. Check before you share.`;
}

export function extraLines(e: PreviewExtras): string[] {
  const lines: string[] = [];
  if (e.outsideLinks > 0) {
    lines.push(`${plural(e.outsideLinks, "link", "links")} to notes outside this share will become plain text.`);
  }
  if (e.placeholders > 0) {
    lines.push(`${plural(e.placeholders, "image, attachment or query", "images, attachments or queries")} will show as "not shared".`);
  }
  return lines;
}

export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  ai_excluded: "excluded from search and AI",
  not_a_text_note: "not a text note",
  in_trash: "in the trash",
  unreadable_content: "could not be read",
};
