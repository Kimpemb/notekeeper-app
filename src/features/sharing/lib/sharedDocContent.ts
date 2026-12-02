// src/features/sharing/lib/sharedDocContent.ts
//
// M6 slice 6.4: PURE. Turns the stored content of a shared note (a JSON string) into a document
// the read-only viewer can show. No DB, no network, no editor import (node-testable).
//
// Why this exists: TipTap replaces a WHOLE document with an empty one when it meets one node or
// mark type its schema does not know. The viewer must instead show everything it can and skip the
// rest ("unknown node types render as nothing", Q37). So before the editor sees the document,
// unknown node and mark types are removed, and top-level blocks that still break the schema are
// dropped one at a time.

export interface KnownTypes {
  nodes: ReadonlySet<string>;
  marks: ReadonlySet<string>;
}

export interface JsonMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  marks?: JsonMark[];
  text?: string;
}

export const EMPTY_DOC: JsonNode = { type: "doc", content: [{ type: "paragraph" }] };

export type PreparedDoc = { ok: true; doc: JsonNode; dropped: number } | { ok: false };

function clean(node: JsonNode, known: KnownTypes, counter: { dropped: number }): JsonNode | null {
  if (!node || typeof node !== "object" || typeof node.type !== "string" || !known.nodes.has(node.type)) {
    counter.dropped += 1;
    return null;
  }
  const out: JsonNode = { type: node.type };
  if (node.attrs && typeof node.attrs === "object") out.attrs = node.attrs;
  if (typeof node.text === "string") out.text = node.text;
  if (Array.isArray(node.marks)) {
    const marks = node.marks.filter((m) => m && typeof m.type === "string" && known.marks.has(m.type));
    if (marks.length > 0) out.marks = marks;
  }
  if (Array.isArray(node.content)) {
    const kids: JsonNode[] = [];
    for (const child of node.content) {
      const c = clean(child, known, counter);
      if (c) kids.push(c);
    }
    out.content = kids;
  }
  return out;
}

/**
 * @param raw           the hosted content string ("" and "{}" mean an empty note)
 * @param known         the node and mark types of the viewer's schema
 * @param isValidBlock  optional: true when one top-level block fits the schema; blocks that do not
 *                      are dropped (so one broken block never hides the rest of the note)
 */
export function prepareViewerDoc(
  raw: string,
  known: KnownTypes,
  isValidBlock?: (block: JsonNode) => boolean
): PreparedDoc {
  const text = (raw ?? "").trim();
  if (text === "") return { ok: true, doc: EMPTY_DOC, dropped: 0 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false };
  const root = parsed as JsonNode;
  if (root.type !== "doc") return { ok: true, doc: EMPTY_DOC, dropped: 0 };

  const counter = { dropped: 0 };
  const blocks: JsonNode[] = [];
  for (const child of Array.isArray(root.content) ? root.content : []) {
    const c = clean(child, known, counter);
    if (!c) continue;
    if (isValidBlock && !isValidBlock(c)) {
      counter.dropped += 1;
      continue;
    }
    blocks.push(c);
  }
  if (blocks.length === 0) return { ok: true, doc: EMPTY_DOC, dropped: counter.dropped };
  return { ok: true, doc: { type: "doc", content: blocks }, dropped: counter.dropped };
}
