// src/features/sharing/lib/blockMaps.ts
//
// Tier 2 (T2.2): PURE block maps. Same walk and the same hash as computeBlockSnapshots and
// hashBlockContent in notes/lib/blockRevisioning.ts, copied here because that file imports the
// database client, so a test (or any pure file) cannot import it. Keep the two in step: a base
// stored from one must compare equal to a "mine" built by the other.
//
// No DB, no network, no store. Uses crypto.subtle (webview and Node 22).

import type { BlockMap, BlockSnapshot } from "@/features/notes/lib/threeWayDiff";

interface DocNode {
  type?: string;
  attrs?: { blockId?: string | null; [k: string]: unknown };
  content?: DocNode[];
  [k: string]: unknown;
}

/** Every block-id-bearing node of a note's content JSON, in document order. Bad JSON gives []. */
export function blockListFromContent(contentJson: string): Array<{ blockId: string; content: string }> {
  let doc: DocNode;
  try {
    doc = JSON.parse(contentJson);
  } catch {
    return [];
  }
  const out: Array<{ blockId: string; content: string }> = [];
  const walk = (node: DocNode | undefined): void => {
    if (!node) return;
    if (node.attrs?.blockId) out.push({ blockId: node.attrs.blockId, content: JSON.stringify(node) });
    if (Array.isArray(node.content)) for (const c of node.content) walk(c);
  };
  walk(doc);
  return out;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/** SHA-256 hex of the canonical JSON of one block's content. */
export async function hashBlock(content: string): Promise<string> {
  let canonical: string;
  try {
    canonical = JSON.stringify(canonicalize(JSON.parse(content)));
  } catch {
    canonical = content;
  }
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** The BlockMap the three-way diff wants, from a note's content JSON. */
export async function blockMapFromContent(contentJson: string): Promise<BlockMap> {
  const map: BlockMap = new Map();
  for (const b of blockListFromContent(contentJson)) {
    const snap: BlockSnapshot = { blockId: b.blockId, content: b.content, hash: await hashBlock(b.content) };
    map.set(b.blockId, snap);
  }
  return map;
}
