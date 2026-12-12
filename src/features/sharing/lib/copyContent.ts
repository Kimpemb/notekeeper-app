// src/features/sharing/lib/copyContent.ts
//
// M4.1: PURE content rewriting for published copies (and, in M7, clones).
// No DB, no network, no store, no supabaseClient import (node-testable).
//
// Input: one note's TipTap JSON (a string) plus a context that says which notes of the
// share exist as copies and which block ids the copy uses. Output: the copy's JSON.
//
// Two steps, so that a blockRef in note A can point at a block in note B of the same share:
//   1. buildBlockIdMap(allContents, known, newBlockId)  -> one tree-wide source->copy block map
//   2. rewriteForCopy(content, { noteIdMap, blockIdMap }) -> the copy's content, per note
//
// rewriteForCopy generates nothing random: the same inputs always give the same output, so
// the engine can skip a write when the new content equals the current content (no revision
// bump for unchanged notes). Fresh ids are made only in step 1, and only for blocks the
// `known` map (the stored publish_block_map) has not seen yet, so a republish reuses ids.
//
// What happens to each node type (nothing outside the share may leak into a copy):
//   - blockId on paragraph, heading, lists, codeBlock, blockquote, table, toggle: remapped
//   - noteLink to a note in the share: id remapped. To anything else: plain text of its label
//   - subPage / pdfLink to a note in the share: noteId remapped. Otherwise dropped (the child
//     is not copied: PDF, AI-excluded, trashed, etc.)
//   - blockRef to a block in the share: both ids remapped. A "((" picker key (<note id>-fts-<n>) to a
//     note in the share: the note id and the one inside the key are remapped, the saved text is kept.
//     Otherwise a "not shared" placeholder
//     (its stored snapshot text is NOT kept: it is text from a note outside the share)
//   - image, attachment, dataview: a "not shared" placeholder paragraph
//   - dateChip: calendarEventId cleared (it points at the author's own calendar)
//   - everything else (text, marks, web links, tables, callouts...): copied as is

import { BLOCK_ID_TARGET_TYPES } from "@/features/sync/lib/conflictCopy";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type JsonObject = { [k: string]: Json };

/** The key the "((" block picker stores: "<note id>-fts-<n>". Not a real block id. */
const FTS_KEY = /^(.+)-fts-(\d+)$/;

export const PLACEHOLDER_REF = "[Reference to a note that is not shared]";
export const PLACEHOLDER_IMAGE = "[Image not shared]";
export const PLACEHOLDER_ATTACHMENT = "[Attachment not shared]";
export const PLACEHOLDER_QUERY = "[Query not shared]";

export interface CopyContext {
  /** Every note in the share: source note id -> copy note id. */
  noteIdMap: ReadonlyMap<string, string>;
  /** Tree-wide source block id -> copy block id (from buildBlockIdMap). */
  blockIdMap: ReadonlyMap<string, string>;
}

export interface CopyStats {
  blocksRemapped: number;
  noteLinksRemapped: number;
  noteLinksFlattened: number;
  childBlocksRemapped: number;
  childBlocksDropped: number;
  blockRefsKept: number;
  blockRefsReplaced: number;
  imagesReplaced: number;
  attachmentsReplaced: number;
  queriesReplaced: number;
  calendarLinksCleared: number;
}

export interface CopyResult {
  content: string;
  stats: CopyStats;
}

function emptyStats(): CopyStats {
  return {
    blocksRemapped: 0,
    noteLinksRemapped: 0,
    noteLinksFlattened: 0,
    childBlocksRemapped: 0,
    childBlocksDropped: 0,
    blockRefsKept: 0,
    blockRefsReplaced: 0,
    imagesReplaced: 0,
    attachmentsReplaced: 0,
    queriesReplaced: 0,
    calendarLinksCleared: 0,
  };
}

function isObject(v: Json | undefined): v is JsonObject {
  return v !== null && v !== undefined && typeof v === "object" && !Array.isArray(v);
}

function strAttr(node: JsonObject, key: string): string {
  const attrs = node.attrs;
  if (!isObject(attrs)) return "";
  const v = attrs[key];
  return typeof v === "string" ? v : "";
}

/** The source block id of a node of a target type, or "" when it has none. */
function sourceBlockId(node: JsonObject): string {
  const type = typeof node.type === "string" ? node.type : "";
  if (!BLOCK_ID_TARGET_TYPES.has(type)) return "";
  return strAttr(node, "blockId");
}

function walkSourceIds(node: Json, out: string[]): void {
  if (Array.isArray(node)) {
    for (const n of node) walkSourceIds(n, out);
    return;
  }
  if (!isObject(node)) return;
  const id = sourceBlockId(node);
  if (id !== "") out.push(id);
  if (node.content !== undefined) walkSourceIds(node.content, out);
}

/** Source block ids of target types in one note's content, in document order (repeats kept). */
export function collectSourceBlockIds(contentJson: string): string[] {
  const out: string[] = [];
  walkSourceIds(JSON.parse(contentJson) as Json, out);
  return out;
}

/**
 * Step 1. Every block id found in `contents` (the source notes of one share) gets a copy id:
 * the one in `known` when there is one (republish reuses ids), else a fresh one. Ids in
 * `known` that no longer occur in `contents` are left out, so deleted blocks drop out of the
 * map. Throws on invalid JSON (the caller treats that as a failed plan and writes nothing).
 */
export function buildBlockIdMap(
  contents: readonly string[],
  known: ReadonlyMap<string, string>,
  newBlockId: () => string
): Map<string, string> {
  const map = new Map<string, string>();
  for (const c of contents) {
    const found: string[] = [];
    walkSourceIds(JSON.parse(c) as Json, found);
    for (const id of found) {
      if (map.has(id)) continue;
      map.set(id, known.get(id) ?? newBlockId());
    }
  }
  return map;
}

function placeholder(text: string): JsonObject {
  return {
    type: "paragraph",
    content: [{ type: "text", text, marks: [{ type: "italic" }] }],
  };
}

/**
 * Step 2. Returns the copy's content for one source note. Throws on invalid JSON.
 * Block ids absent from `blockIdMap` are left as they are (callers build the map from the
 * same contents, so this only happens for a note passed in on its own).
 */
export function rewriteForCopy(contentJson: string, ctx: CopyContext): CopyResult {
  const root = JSON.parse(contentJson) as Json;
  const stats = emptyStats();

  const rewriteNode = (node: JsonObject): Json[] => {
    const type = typeof node.type === "string" ? node.type : "";

    switch (type) {
      case "noteLink": {
        const target = ctx.noteIdMap.get(strAttr(node, "id"));
        if (target !== undefined) {
          stats.noteLinksRemapped++;
          return [{ ...node, attrs: { ...(node.attrs as JsonObject), id: target } }];
        }
        stats.noteLinksFlattened++;
        const label = strAttr(node, "label");
        if (label === "") return [];
        const text: JsonObject = { type: "text", text: label };
        if (Array.isArray(node.marks)) text.marks = node.marks;
        return [text];
      }

      case "subPage":
      case "pdfLink": {
        const target = ctx.noteIdMap.get(strAttr(node, "noteId"));
        if (target === undefined) {
          stats.childBlocksDropped++;
          return [];
        }
        stats.childBlocksRemapped++;
        return [{ ...node, attrs: { ...(node.attrs as JsonObject), noteId: target } }];
      }

      case "blockRef": {
        const sourceNote = strAttr(node, "sourceNoteId");
        const note = ctx.noteIdMap.get(sourceNote);
        // The "((" picker stores a search key, "<note id>-fts-<n>", not a real block id, so it can
        // never be in the block map. Keep such a reference when its note is in the share: remap the
        // note id and the note id inside the key, and keep the saved text (it is text from a note
        // that is in the share). The editor and the viewer both show the saved text for these keys.
        const fts = FTS_KEY.exec(strAttr(node, "blockId"));
        if (note !== undefined && fts !== null && fts[1] === sourceNote) {
          stats.blockRefsKept++;
          return [{ ...node, attrs: { ...(node.attrs as JsonObject), sourceNoteId: note, blockId: `${note}-fts-${fts[2]}` } }];
        }
        const block = ctx.blockIdMap.get(strAttr(node, "blockId"));
        if (note !== undefined && block !== undefined) {
          stats.blockRefsKept++;
          return [
            { ...node, attrs: { ...(node.attrs as JsonObject), sourceNoteId: note, blockId: block } },
          ];
        }
        stats.blockRefsReplaced++;
        return [placeholder(PLACEHOLDER_REF)];
      }

      case "image":
        stats.imagesReplaced++;
        return [placeholder(PLACEHOLDER_IMAGE)];

      case "attachment":
        stats.attachmentsReplaced++;
        return [placeholder(PLACEHOLDER_ATTACHMENT)];

      case "dataview":
        stats.queriesReplaced++;
        return [placeholder(PLACEHOLDER_QUERY)];

      case "dateChip": {
        const attrs = node.attrs;
        if (isObject(attrs) && attrs.calendarEventId !== null && attrs.calendarEventId !== undefined) {
          stats.calendarLinksCleared++;
          return [{ ...node, attrs: { ...attrs, calendarEventId: null } }];
        }
        return [node];
      }

      default:
        break;
    }

    const out: JsonObject = { ...node };
    const old = sourceBlockId(node);
    if (old !== "") {
      const fresh = ctx.blockIdMap.get(old);
      if (fresh !== undefined) {
        out.attrs = { ...(node.attrs as JsonObject), blockId: fresh };
        stats.blocksRemapped++;
      }
    }
    if (out.content !== undefined) out.content = walk(out.content);
    return [out];
  };

  const walkList = (nodes: Json[]): Json[] => {
    const out: Json[] = [];
    for (const n of nodes) {
      if (isObject(n)) out.push(...rewriteNode(n));
      else out.push(n);
    }
    return out;
  };

  const walk = (node: Json): Json => {
    if (Array.isArray(node)) return walkList(node);
    if (!isObject(node)) return node;
    return rewriteNode(node)[0] ?? null;
  };

  // The root is the doc node: rewrite its children, never replace the root itself.
  let result: Json;
  if (isObject(root)) {
    const doc: JsonObject = { ...root };
    if (doc.content !== undefined) doc.content = walk(doc.content);
    result = doc;
  } else {
    result = root;
  }

  return { content: JSON.stringify(result), stats };
}
