// src/features/ai/lib/tools/rewriteNote.ts
//
// Pure helpers for the whole-note rewrite tool (rewriteNote).
//
// The model reads a note as markdown, but a few node types have no markdown
// form (sub-page links, dataviews, block references, attachments). getNote
// shows the first three as <!-- subpage: {...} --> style comments. This module
// turns those comments back into real nodes and guarantees that a rewrite never
// silently drops a top-level node the model did not mention.

type Json = Record<string, unknown>;

/** Top-level node types that round-trip through markdown. Anything else at top level is preserved. */
export const MARKDOWN_NATIVE_TYPES = new Set([
  "paragraph", "heading", "bulletList", "orderedList", "taskList", "blockquote",
  "codeBlock", "horizontalRule", "image", "callout", "toggle", "table",
]);

/** Types that are always preserved, even when nested. */
const PRESERVE_TYPES = new Set(["subPage", "dataview", "blockRef", "attachment"]);

const MARKER_TYPES: Record<string, string> = {
  subpage:  "subPage",
  dataview: "dataview",
  blockref: "blockRef",
};

const MARKER_RE = /^[ \t]*<!--\s*(subpage|dataview|blockref):\s*(\{.*\})\s*-->[ \t]*$/;

export type Segment =
  | { kind: "md"; text: string }
  | { kind: "marker"; type: string; attrs: Json };

/** Split markdown into plain markdown chunks and marker lines for preserved nodes. */
export function splitMarkers(md: string): Segment[] {
  const segments: Segment[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) segments.push({ kind: "md", text: buf.join("\n") });
    buf = [];
  };
  for (const line of md.split("\n")) {
    const m = MARKER_RE.exec(line);
    if (m) {
      try {
        const attrs = JSON.parse(m[2]) as Json;
        if (attrs && typeof attrs === "object") {
          flush();
          segments.push({ kind: "marker", type: MARKER_TYPES[m[1]], attrs });
          continue;
        }
      } catch { /* not valid JSON: leave the line as markdown */ }
    }
    buf.push(line);
  }
  flush();
  return segments;
}

function isPreserved(node: Json, topLevel: boolean): boolean {
  const type = node.type;
  if (typeof type !== "string") return false;
  return PRESERVE_TYPES.has(type) || (topLevel && !MARKDOWN_NATIVE_TYPES.has(type));
}

/** Stable identity for a preserved node (ignores blockId). */
export function preservedKey(node: Json): string {
  const attrs = (node.attrs ?? {}) as Json;
  switch (node.type) {
    case "subPage":  return `subPage:${String(attrs.noteId)}`;
    case "dataview": return `dataview:${String(attrs.query)}`;
    case "blockRef": return `blockRef:${String(attrs.sourceNoteId)}:${String(attrs.blockId)}`;
    default: {
      const { blockId: _drop, ...rest } = attrs;
      void _drop;
      return `${String(node.type)}:${JSON.stringify(rest)}`;
    }
  }
}

function collectPreserved(nodes: unknown[], topLevel: boolean, out: Json[]): void {
  for (const raw of nodes) {
    const node = raw as Json;
    if (isPreserved(node, topLevel)) out.push(node);
    if (Array.isArray(node.content)) collectPreserved(node.content as unknown[], false, out);
  }
}

// ─── Image repair ─────────────────────────────────────────────────────────────
// Images are stored with a local file path. Round-tripping that path through
// markdown (and through the model) can alter it, which makes the editor show
// "Image not found". After parsing, point each image back at the original file.

function imageName(src: string): string {
  let s = src;
  try { s = decodeURIComponent(src); } catch { /* keep raw */ }
  return s.split(/[\\/]/).pop()!.toLowerCase();
}

function collectImages(nodes: unknown[], out: Json[]): void {
  for (const raw of nodes) {
    const node = raw as Json;
    if (node.type === "image") out.push(node);
    if (Array.isArray(node.content)) collectImages(node.content as unknown[], out);
  }
}

/**
 * Mutates image nodes in `newNodes`: an image whose src matches an original image keeps the
 * original src, width and align. Matching is by exact src, then by file name, then by
 * "the only image left on each side". Returns how many images were repaired.
 */
export function repairImages(originalNodes: unknown[], newNodes: unknown[]): number {
  const before: Json[] = [];
  const after:  Json[] = [];
  collectImages(originalNodes, before);
  collectImages(newNodes, after);
  if (before.length === 0 || after.length === 0) return 0;

  const srcOf = (n: Json) => String(((n.attrs ?? {}) as Json).src ?? "");
  const freeOriginals = new Set(before);
  const pending: Json[] = [];
  let repaired = 0;

  const adopt = (target: Json, source: Json) => {
    const t = (target.attrs ?? {}) as Json;
    const s = (source.attrs ?? {}) as Json;
    if (t.src !== s.src) repaired++;
    target.attrs = { ...t, src: s.src, width: s.width ?? t.width ?? null, align: s.align ?? t.align ?? "left" };
    freeOriginals.delete(source);
  };

  // 1. exact src
  for (const img of after) {
    const hit = [...freeOriginals].find((o) => srcOf(o) === srcOf(img));
    if (hit) adopt(img, hit); else pending.push(img);
  }
  // 2. same file name
  const stillPending: Json[] = [];
  for (const img of pending) {
    const name = imageName(srcOf(img));
    const hit = name ? [...freeOriginals].find((o) => imageName(srcOf(o)) === name) : undefined;
    if (hit) adopt(img, hit); else stillPending.push(img);
  }
  // 3. one image left on each side
  if (stillPending.length === 1 && freeOriginals.size === 1) {
    adopt(stillPending[0], [...freeOriginals][0]);
  }
  return repaired;
}

export interface AssembleResult {
  content:       unknown[];
  /** Top-level preserved nodes the model left out; they were re-added at the end. */
  keptAtEnd:     number;
  /** Nested preserved nodes (inside toggles etc.) that the rewrite no longer contains. */
  lostNested:    number;
  /** Images whose file path had been altered and was pointed back at the original file. */
  repairedImages: number;
}

/**
 * Build the new top-level node list.
 * parseMd turns a markdown chunk into nodes (markdownToDoc + blockId backfill in production).
 */
export function assembleRewrite(
  originalNodes: unknown[],
  newMarkdown:   string,
  parseMd:       (md: string) => unknown[],
): AssembleResult {
  const originalTop = new Map<string, Json>();
  for (const raw of originalNodes) {
    const node = raw as Json;
    if (isPreserved(node, true)) {
      const key = preservedKey(node);
      if (!originalTop.has(key)) originalTop.set(key, node);
    }
  }

  const used    = new Set<string>();
  const content: unknown[] = [];

  for (const seg of splitMarkers(newMarkdown)) {
    if (seg.kind === "md") {
      if (seg.text.trim()) content.push(...parseMd(seg.text));
      continue;
    }
    const candidate: Json = { type: seg.type, attrs: seg.attrs };
    const key = preservedKey(candidate);
    if (used.has(key)) continue;
    used.add(key);
    content.push(originalTop.get(key) ?? candidate);
  }

  let keptAtEnd = 0;
  for (const [key, node] of originalTop) {
    if (!used.has(key)) {
      content.push(node);
      keptAtEnd++;
    }
  }

  // Nested preserved nodes cannot be re-added safely (they may be inline), so just count them.
  const before: Json[] = [];
  collectPreserved(originalNodes, true, before);
  const after: Json[] = [];
  collectPreserved(content, true, after);
  const afterKeys = new Map<string, number>();
  for (const n of after) afterKeys.set(preservedKey(n), (afterKeys.get(preservedKey(n)) ?? 0) + 1);
  const topKeys = new Set(originalTop.keys());
  let lostNested = 0;
  for (const n of before) {
    const key = preservedKey(n);
    if (topKeys.has(key)) continue;
    const left = afterKeys.get(key) ?? 0;
    if (left > 0) afterKeys.set(key, left - 1);
    else lostNested++;
  }

  const repairedImages = repairImages(originalNodes, content);

  return { content, keptAtEnd, lostNested, repairedImages };
}
