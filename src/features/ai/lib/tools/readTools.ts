// src/features/ai/lib/tools/readTools.ts
//
// Read tool executors — called immediately when the model requests a read tool.
// Each function takes raw tool input and returns a ReadToolResult.
// All functions fail gracefully: { success: false, error } — never throw.
//
// Also exports classifyActionIntent, which routes messages to the tool loop
// vs the existing RAG pipeline.

import { getNoteById as dbGetNoteById, searchNotes, getNoteBlocksText, getPdfPages, getOpenEpisode } from "@/features/notes/db/queries";
import { isAIHidden } from "@/features/notes/lib/aiHidden";
import { notCopySql } from "@/features/sharing/lib/copyHidden";

// Hidden notepads look exactly like missing notes to every read tool.
async function getNoteById(id: string) {
  const note = await dbGetNoteById(id);
  return isAIHidden(note) ? null : note;
}
import { getEventsForDateRange }                from "@/features/calendar/db/calendarQueries";
import { listGoals }                            from "@/features/goals/db/goalQueries";
import { hybridSearch }                         from "@/features/ai/lib/search/hybrid";
import { promptProcessing }                     from "@/features/ai/lib/client";
import { ProcessingExhaustedError }             from "@/features/ai/lib/client";
import type { Note }                            from "@/types";
import type { GoalStatusFilter }                from "@/features/goals/db/goalQueries";
import type { LayerKey }                        from "@/features/calendar/db/calendarQueries";
import { prosemirrorBodyToMarkdown }            from "@/lib/exporters/markdown";
import { fingerprintDoc }                       from "@/features/ai/lib/tools/noteFidelity";
import { getSavedPdfPage }                      from "@/features/notes/lib/positionMemory";
import { getViewingPage }                       from "@/features/viewer/lib/viewingPage";
import { pdfHint }                              from "@/features/ai/lib/tools/pdfRoute";
import { noteTarget, narrow, noteHint, describeNotes, type TreeNote } from "@/features/ai/lib/tools/noteRoute";
import { formatPdfRead }                        from "@/features/importer/lib/pdfText";
import { getDb }                                from "@/features/notes/db/client";
import { pdfTarget, type PdfRef, type PdfTarget } from "@/features/ai/lib/tools/pdfRoute";
import { searchPages }                          from "@/features/importer/lib/pdfSearch";
import { readPdfOutline }                       from "@/features/importer/lib/pdfOutline";
import { getAiEditTimes }                       from "@/features/ai/lib/tools/aiEditLog";
import { describeVersionDifference, tagVersionsBeforeAiEdits } from "@/features/ai/lib/tools/versionCandidates";
import { selectRecent, notePath, firstLine, timeAgo, dayLabel, clampLimit, type RecentRow } from "@/features/ai/lib/tools/recentNotes";
import {
  getOrCreateThoughtGraphForEpisode,
  getThoughtGraphsForNote,
  getThoughtNodesForGraphs,
  getThoughtEdgesForGraphs,
} from "@/features/graph/db/thoughtGraphQueries";
import type { ConversationMessage }             from "@/features/ai/lib/search/intentDetection";
import { buildIntentContextBlock }              from "@/features/ai/lib/search/intentDetection";

// ─── Result type ──────────────────────────────────────────────────────────────

export interface ReadToolResult {
  success: boolean;
  data?:   unknown;
  error?:  string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface NodeIndexEntry {
  block_id:  string | null;
  type:      string;
  level?:    number;
  summary:   string;
  index:     number;                       // position in document order (top-level + recursed sequence)
  section_heading_block_id: string | null;  // block_id of the heading this entry logically falls under, or null
  last_block_id_in_section?: string | null; // only set on heading entries — block_id of the last item in its section
}

function buildNodeIndex(contentJson: string | null | undefined): NodeIndexEntry[] {
  if (!contentJson) return [];
  let doc: { type: string; content?: unknown[] };
  try { doc = JSON.parse(contentJson); } catch { return []; }

  const entries: NodeIndexEntry[] = [];
  let nextIndex = 0;

  // Tracks the heading section each entry currently falls under. A new heading
  // at level L closes out any open section at level >= L (matches the same
  // "section ends at next heading of equal-or-shallower level" rule used by
  // insertInNote's executor) and opens a new section keyed by its own block_id.
  const sectionStack: { blockId: string; level: number }[] = [];

  function currentSectionId(): string | null {
    return sectionStack.length > 0 ? sectionStack[sectionStack.length - 1].blockId : null;
  }

  function nodeText(node: Record<string, unknown>): string {
    if (node.type === "text" && typeof node.text === "string") return node.text;
    if (Array.isArray(node.content)) {
      return (node.content as Record<string, unknown>[]).map(nodeText).join("");
    }
    return "";
  }

  function walk(nodes: unknown[]) {
    for (const n of nodes) {
      const node = n as Record<string, unknown>;
      const attrs = (node.attrs ?? {}) as Record<string, unknown>;
      const blockId = typeof attrs.blockId === "string" ? attrs.blockId : null;
      const type = node.type as string;

      if (type === "table") {
        const rows = (node.content ?? []) as Record<string, unknown>[];
        const firstRow = rows[0];
        const headers = firstRow
          ? ((firstRow.content ?? []) as Record<string, unknown>[])
              .map((cell) =>
                nodeText((((cell.content ?? []) as Record<string, unknown>[])[0]) ?? {})
              )
              .filter(Boolean)
              .join(" | ")
          : "";
        entries.push({
          block_id: blockId,
          type:     "table",
          summary:  `Table: | ${headers} | (${rows.length} rows)`,
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });

      } else if (type === "heading") {
        const level = typeof attrs.level === "number" ? attrs.level : 1;
        // Close any open sections at this level or deeper
        while (sectionStack.length > 0 && sectionStack[sectionStack.length - 1].level >= level) {
          sectionStack.pop();
        }
        entries.push({
          block_id: blockId,
          type:     "heading",
          level,
          summary:  nodeText(node),
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });
        // Open this heading's own section for subsequent siblings, if it has a block_id
        if (blockId) {
          sectionStack.push({ blockId, level });
        }

      } else if (type === "toggle") {
        const inlineNodes = ((node.content ?? []) as Record<string, unknown>[])
          .filter((c) => c.type !== "toggleBody");
        const body = ((node.content ?? []) as Record<string, unknown>[])
          .find((c) => c.type === "toggleBody");
        const title = inlineNodes.map(nodeText).join("");
        entries.push({
          block_id: blockId,
          type:     "toggle",
          summary:  `Toggle: "${title}"`,
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });
        // Recurse into toggleBody so nested tables/headings are reachable
        if (body && Array.isArray((body as Record<string, unknown>).content)) {
          walk((body as Record<string, unknown>).content as unknown[]);
        }

      } else if (type === "bulletList" || type === "orderedList" || type === "taskList") {
        const items = (node.content ?? []) as Record<string, unknown>[];
        const preview = items
          .slice(0, 3)
          .map((item) => nodeText(item).trim())
          .filter(Boolean)
          .join("; ");
        entries.push({
          block_id: blockId,
          type,
          summary:  `${items.length} items — ${preview}${items.length > 3 ? "…" : ""}`,
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });

      } else if (type === "paragraph") {
        const text = nodeText(node).trim();
        if (text) {
          entries.push({
            block_id: blockId,
            type:     "paragraph",
            summary:  text.length > 120 ? text.slice(0, 120) + "…" : text,
            index:    nextIndex++,
            section_heading_block_id: currentSectionId(),
          });
        }

      } else if (type === "codeBlock") {
        const lang = typeof attrs.language === "string" ? attrs.language : "";
        const code = nodeText(node).trim();
        entries.push({
          block_id: blockId,
          type:     "codeBlock",
          summary:  `Code block (${lang || "no lang"}): ${code.slice(0, 60)}${code.length > 60 ? "…" : ""}`,
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });

      } else if (type === "blockquote") {
        entries.push({
          block_id: blockId,
          type:     "blockquote",
          summary:  nodeText(node).trim().slice(0, 120),
          index:    nextIndex++,
          section_heading_block_id: currentSectionId(),
        });

      } else if (Array.isArray((node as Record<string, unknown>).content)) {
        // Unknown container — recurse
        walk((node as Record<string, unknown>).content as unknown[]);
      }
    }
  }

  walk(doc.content ?? []);

  // Second pass: for each heading entry, compute the block_id of the LAST
  // entry that belongs to its section (highest index with matching
  // section_heading_block_id). Exposed as last_block_id_in_section so the
  // model can do a direct lookup instead of a search+filter+max computation —
  // models reliably read a precomputed field but unreliably perform that
  // computation inline from raw index/section data.
  for (const entry of entries) {
    if (entry.type !== "heading" || !entry.block_id) continue;
    let lastMatch: NodeIndexEntry | null = null;
    for (const candidate of entries) {
      if (candidate.section_heading_block_id === entry.block_id) {
        if (!lastMatch || candidate.index > lastMatch.index) {
          lastMatch = candidate;
        }
      }
    }
    entry.last_block_id_in_section = lastMatch ? lastMatch.block_id : entry.block_id;
  }

  return entries;
}

async function readPdfContent(note: Note, fromPage?: number): Promise<string> {
  let meta = {};
  try { meta = JSON.parse(note.source_meta ?? "{}") ?? {}; } catch { /* no metadata */ }
  return formatPdfRead(await getPdfPages(note.id), meta, fromPage);
}

async function readSubnotes(noteId: string): Promise<{ id: string; title: string }[]> {
  try {
    return (await readNoteTree()).filter((n) => n.parent_id === noteId).map(({ id, title }) => ({ id, title }));
  } catch {
    return [];
  }
}

async function noteToReadShape(note: Note, fromPage?: number) {
  const renderedContent = prosemirrorBodyToMarkdown(note.content ?? "");
  const content = renderedContent.trim()
    ? renderedContent
    : note.source_type === "pdf"
    ? await readPdfContent(note, fromPage)
    : await getNoteBlocksText(note.id);

  return {
    subnotes: await readSubnotes(note.id),
    id:          note.id,
    title:       note.title,
    content,
    nodes:       buildNodeIndex(note.content),
    nodes_note:
      "Each entry has a block_id and an index (document order). Heading entries also have " +
      "last_block_id_in_section — the block_id of the LAST item belonging to that heading's " +
      "section. To insert content at the END of a section (e.g. a new numbered subsection " +
      "like '6.5' as the last item under section 6), find section 6's heading entry and pass " +
      "ITS last_block_id_in_section as after_block_id — NOT the heading's own block_id, which " +
      "would insert right under the heading instead of at the end of its content. " +
      "To insert immediately after a specific item (not at section end), use that item's own " +
      "block_id directly. Never use heading text strings to target a position — always use block_id. " +
      "TOGGLE WRITE SYNTAX: the 'content' shown above for a toggle uses <details>/<summary> — " +
      "that is a DISPLAY-ONLY format for reading, not valid write syntax. To WRITE a toggle, use " +
      "exactly this HTML shape instead: " +
      "<div data-toggle=\"false\"><div data-toggle-summary>TITLE TEXT</div>" +
      "<div data-toggle-body>BODY CONTENT</div></div> " +
      "— where BODY CONTENT can contain any block markdown (paragraphs, tables, lists, even " +
      "another nested toggle in the same shape). Writing <details>/<summary> will silently fail " +
      "and produce plain flattened paragraphs instead of a real toggle.",
    frontmatter: note.frontmatter ?? null,
    updated_at:  note.updated_at,
  };
}

// ─── getNote ──────────────────────────────────────────────────────────────────

/**
 * The model sometimes passes a shortened id copied from a source list ("5c9feb91…").
 * Returns the full id when the prefix matches exactly one note, else null.
 */
export async function resolveNoteIdPrefix(id: string): Promise<string | null> {
  const prefix = id.replace(/[^0-9a-fA-F-]/g, "");
  if (prefix.length < 6 || prefix.length >= 36) return null;
  const { getDb } = await import("@/features/notes/db/client");
  const db = await getDb();
  const rows = await db.select<{ id: string }[]>(
    `SELECT id FROM notes WHERE id LIKE $1 AND deleted_at IS NULL LIMIT 2`,
    [prefix + "%"],
  );
  return rows.length === 1 ? rows[0].id : null;
}

export async function executeGetNote(input: {
  title?: string;
  id?:    string;
  from_page?: number;
}, currentNoteId: string | null = null): Promise<ReadToolResult> {
  try {
    // ID takes precedence
    if (input.id) {
      let note = await getNoteById(input.id);
      if (!note) {
        const full = await resolveNoteIdPrefix(input.id);
        if (full) note = await getNoteById(full);
      }
      if (!note || note.deleted_at !== null) {
        return { success: false, error: `Note with id "${input.id}" not found.` };
      }
      return { success: true, data: await noteToReadShape(note, input.from_page) };
    }

   if (input.title) {
  // Try exact match first (case-insensitive) before FTS
  const { getDb } = await import("@/features/notes/db/client");
  const db = await getDb();
  let exact = await db.select<{ id: string }[]>(
    `SELECT id FROM notes WHERE LOWER(title) = LOWER($1) AND deleted_at IS NULL AND ${notCopySql("id")}`,
    [input.title]
  );
  if (exact.length > 1) {
    // Same title in several places: use the open note to choose, else ask.
    const tree = await readNoteTree();
    const same = tree.filter((n) => exact.some((e) => e.id === n.id));
    const near = narrow("", same, tree, currentNoteId);
    if (near.length > 1) {
      const matches = describeNotes(near, tree);
      return { success: true, data: { ambiguous: true, matches, instruction: "Several notes have this title. List them with their location and ask which one. Do not pick." } };
    }
    if (near.length === 1) exact = near;
  }
  const topId = exact[0]?.id ?? (await searchNotes(input.title, 5))[0]?.id;
  if (!topId) {
    return { success: false, error: `No note found matching title "${input.title}".` };
  }
  const note = await getNoteById(topId);
      if (!note || note.deleted_at !== null) {
        return { success: false, error: `No note found matching title "${input.title}".` };
      }
      if (note.rag_excluded === 1) {
        return { success: false, error: `Note "${note.title}" is excluded from AI access (.env).` };
      }
      return { success: true, data: await noteToReadShape(note, input.from_page) };
    }

    return { success: false, error: "Provide either a note title or id." };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── openNote ─────────────────────────────────────────────────────────────────
//
// Read-only — resolves the note and returns { id, title } for the caller to
// act on. Does NOT open anything itself: chat.ts's tool-loop dispatcher
// fires the actual UI side effect (openTab/openTabInPane2) after a
// successful resolve, since this file has no access to the UI store.

export async function executeOpenNote(input: {
  title?: string;
  id?:    string;
}): Promise<ReadToolResult> {
  try {
    if (input.id) {
      let note = await getNoteById(input.id);
      if (!note) {
        const full = await resolveNoteIdPrefix(input.id);
        if (full) note = await getNoteById(full);
      }
      if (!note || note.deleted_at !== null) {
        return { success: false, error: `Note with id "${input.id}" not found.` };
      }
      return { success: true, data: { id: note.id, title: note.title } };
    }

    if (input.title) {
      const { getDb } = await import("@/features/notes/db/client");
      const db = await getDb();
      const exact = await db.select<{ id: string }[]>(
        `SELECT id FROM notes WHERE LOWER(title) = LOWER($1) AND deleted_at IS NULL AND ${notCopySql("id")} LIMIT 1`,
        [input.title]
      );
      const topId = exact[0]?.id ?? (await searchNotes(input.title, 5))[0]?.id;
      if (!topId) {
        return { success: false, error: `No note found matching title "${input.title}".` };
      }
      const note = await getNoteById(topId);
      if (!note || note.deleted_at !== null) {
        return { success: false, error: `No note found matching title "${input.title}".` };
      }
      return { success: true, data: { id: note.id, title: note.title } };
    }

    return { success: false, error: "Provide either a note title or id." };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── searchNotes ──────────────────────────────────────────────────────────────

export async function executeSearchNotes(input: {
  query: string;
  limit?: number;
}): Promise<ReadToolResult> {
  try {
    if (!input.query?.trim()) {
      return { success: false, error: "Search query must not be empty." };
    }

    // Try hybrid search first (semantic + keyword), fall back to keyword-only
    let results: { id: string; title: string; excerpt: string; updated_at: number }[] = [];

    try {
      const { results: hybridResults } = await hybridSearch(
        input.query,
        input.limit ?? 5,
      );

      // HybridResult carries no timestamp — look up real updated_at per unique
      // note_id (deduped, since multiple block hits can belong to the same note).
      // A single failed lookup must not sink the whole search.
      const uniqueNoteIds = [...new Set(hybridResults.map((r) => r.note_id))];
      const noteRows = await Promise.all(
        uniqueNoteIds.map((id) => getNoteById(id).catch(() => null)),
      );
      const updatedAtByNoteId = new Map<string, number>();
      noteRows.forEach((note, i) => {
        if (note) updatedAtByNoteId.set(uniqueNoteIds[i], note.updated_at);
      });

      results = hybridResults.map((r) => ({
        id:         r.note_id,
        title:      r.note_title,
        excerpt:    r.plaintext?.slice(0, 200) ?? "",
        updated_at: updatedAtByNoteId.get(r.note_id) ?? 0,
      }));
    } catch {
      // hybridSearch may fail if embeddings aren't ready — fall back to keyword
      const keyword = await searchNotes(input.query, input.limit ?? 5);
      // searchNotes doesn't filter rag_excluded — filter here to match hybridSearch behaviour
      const nonExcluded = await Promise.all(
        keyword.map(async (r) => {
          const note = await getNoteById(r.id);
          return !note || note.rag_excluded === 1 ? null : r;
        })
      );
      results = nonExcluded.filter(Boolean).map((r) => ({
        id:         r!.id,
        title:      r!.title,
        excerpt:    r!.snippet ?? "",
        updated_at: r!.updated_at,
      }));
    }

    return { success: true, data: results };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── getCalendarEvents ────────────────────────────────────────────────────────

const ALL_LAYERS: LayerKey[] = ["personal", "notes", "tasks", "goals", "cde"];

export async function executeGetCalendarEvents(input: {
  start_date: string;
  end_date:   string;
  layers?:    string;           // comma-separated from tool input
}): Promise<ReadToolResult> {
  try {
    if (!input.start_date || !input.end_date) {
      return { success: false, error: "start_date and end_date are required (YYYY-MM-DD)." };
    }

    let layers: LayerKey[] = ALL_LAYERS;
    if (input.layers) {
      const parsed = input.layers
        .split(",")
        .map((l) => l.trim())
        .filter((l): l is LayerKey =>
          ["personal", "notes", "tasks", "goals", "cde"].includes(l)
        );
      if (parsed.length > 0) layers = parsed;
    }

    const events = await getEventsForDateRange({
      startDate: input.start_date,
      endDate:   input.end_date,
      layers,
    });

    const data = events.map((e) => ({
      id:            e.id,
      title:         e.title,
      date:          e.date,
      time:          e.time,
      duration_mins: e.duration_mins,
      colour_state:  e.colour_state,
      category:      e.category,
      recurrence:    e.recurrence,
      occurrence_id: e.occurrence_id,
      is_recurring:  e.recurrence !== null,
    }));

    return { success: true, data };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── getGoals ─────────────────────────────────────────────────────────────────

const VALID_FILTERS = new Set<GoalStatusFilter>([
  "active", "upcoming", "completed", "missed", "unresolved",
]);

export async function executeGetGoals(input: {
  filter?: string;
}): Promise<ReadToolResult> {
  try {
    const filter =
      input.filter && VALID_FILTERS.has(input.filter as GoalStatusFilter)
        ? (input.filter as GoalStatusFilter)
        : null;

    const goals = await listGoals(filter);

    const data = goals.map((g) => ({
      id:           g.id,
      title:        g.title,
      target_date:  g.target_date,
      progress:     g.progress,
      colour_state: g.colour_state,
      category:     g.category,
    }));

    return { success: true, data };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── getCurrentNote ───────────────────────────────────────────────────────────

export async function executeGetCurrentNote(
  currentNote: Note | null | undefined,
): Promise<ReadToolResult> {
  if (!currentNote) {
    return { success: false, error: "no_note_open" };
  }

  // IMPORTANT: currentNote is sourced from the in-memory useNoteStore.notes
  // array via React state, not read fresh from the DB. useAutoSave's debounced
  // save calls updateNote(id, input, silent: true) — the `silent` flag
  // deliberately skips patching the store's `notes` array (to avoid a mounted
  // TipTap editor re-reading a stale `content` prop mid-keystroke and jumping
  // the cursor). That means a note edited and then immediately acted on via
  // chat in the same session can have its store copy still pointing at
  // whatever content it had at creation — stale/empty — even though the DB
  // (and the visible editor) has the real content. getNote/searchNotes/
  // getFileTree don't have this problem because they query the DB directly.
  // Re-fetch by id here so this tool is never fooled by a stale store entry.
  const fresh = await getNoteById(currentNote.id);
  if (!fresh || fresh.deleted_at !== null) {
    return { success: false, error: "no_note_open" };
  }
  if (fresh.rag_excluded === 1) {
    return { success: false, error: `The current note "${fresh.title}" is excluded from AI access (.env).` };
  }
  return { success: true, data: await noteToReadShape(fresh) };
}

// ─── Read tool dispatcher ─────────────────────────────────────────────────────

export async function executeGetFileTree(): Promise<ReadToolResult> {
  try {
    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const rows = await db.select<{ id: string; title: string; parent_id: string | null }[]>(
      `SELECT id, title, parent_id FROM notes WHERE deleted_at IS NULL AND ${notCopySql("id")} AND COALESCE(rag_excluded, 0) = 0 ORDER BY sort_order ASC, created_at ASC`
    );
    return { success: true, data: rows };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── getRecentNotes ───────────────────────────────────────────────────────────
// Which notes were edited (or created) most recently. The ranking and the "3 days ago"
// wording are computed here in code; the model only reads the result.
// Same visibility rules as getFileTree: no shared copies, no notes hidden from the AI.

export async function executeGetRecentNotes(input: {
  limit?:      number;
  sort?:       string;
  parent_id?:  string;
  since_days?: number;
}): Promise<ReadToolResult> {
  try {
    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const rows = await db.select<RecentRow[]>(
      `SELECT id, title, parent_id, updated_at, created_at, source_type FROM notes
       WHERE deleted_at IS NULL AND ${notCopySql("id")} AND COALESCE(rag_excluded, 0) = 0`
    );

    let parentId: string | undefined;
    if (input.parent_id) {
      parentId = rows.some((r) => r.id === input.parent_id)
        ? input.parent_id
        : (await resolveNoteIdPrefix(input.parent_id)) ?? undefined;
      if (!parentId || !rows.some((r) => r.id === parentId)) {
        return { success: false, error: `Parent note "${input.parent_id}" not found.` };
      }
    }

    const now  = Date.now();
    const sort = input.sort === "created" ? "created" : "modified";
    const days = typeof input.since_days === "number" && input.since_days > 0 ? input.since_days : undefined;
    const picked = selectRecent(rows, {
      limit:    input.limit,
      sort,
      parentId,
      sinceMs:  days ? now - days * 86_400_000 : undefined,
    });

    const snippets = new Map<string, string>();
    if (picked.length > 0) {
      const marks = picked.map((_, i) => `$${i + 1}`).join(",");
      const snips = await db.select<{ id: string; snip: string | null }[]>(
        `SELECT id, substr(plaintext, 1, 400) AS snip FROM notes WHERE id IN (${marks})`,
        picked.map((p) => p.id),
      );
      for (const s of snips) snippets.set(s.id, s.snip ?? "");
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const key  = sort === "created" ? "created_at" : "updated_at";
    return {
      success: true,
      data: {
        sorted_by: sort === "created" ? "creation time, newest first" : "last edit time, newest first",
        count:     picked.length,
        notes: picked.map((n) => ({
          id:         n.id,
          title:      n.title,
          path:       notePath(n.id, byId),
          type:       n.source_type ?? "note",
          updated_at: new Date(n.updated_at).toISOString(),
          updated_ago: timeAgo(n.updated_at, now),
          updated_day: dayLabel(n.updated_at, now),
          created_at: new Date(n.created_at).toISOString(),
          created_day: dayLabel(n.created_at, now),
          first_line: firstLine(snippets.get(n.id)),
          sort_time:  new Date(n[key]).toISOString(),
        })),
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── Version history read tools ───────────────────────────────────────────────
// Each saved version is the note's content as it stood BEFORE a later edit;
// saved_at is when that content was last edited. Only the newest 50 are kept.

const VERSION_TEXT_CAP = 60_000;

async function findVisibleNote(id: string) {
  let note = await getNoteById(id);
  if (!note) {
    const full = await resolveNoteIdPrefix(id);
    if (full) note = await getNoteById(full);
  }
  return note && note.deleted_at === null ? note : null;
}

export async function executeListNoteVersions(input: {
  note_id: string;
  limit?:  number;
}): Promise<ReadToolResult> {
  try {
    const note = await findVisibleNote(String(input.note_id ?? ""));
    if (!note) return { success: false, error: `Note "${input.note_id}" not found.` };

    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const limit = clampLimit(input.limit ?? 20);
    const rows = await db.select<{ id: string; created_at: number; plaintext: string | null; content: string | null }[]>(
      `SELECT id, created_at, plaintext, content FROM note_versions
       WHERE note_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [note.id, limit],
    );
    const now = Date.now();

    const currentFp = fingerprintDoc(safeParse(note.content));
    const aiEdits   = getAiEditTimes(note.id);
    const tagged    = tagVersionsBeforeAiEdits(rows, aiEdits);

    return {
      success: true,
      data: {
        note_id:    note.id,
        title:      note.title,
        edited_ago: timeAgo(note.updated_at, now),
        count:      rows.length,
        ai_edits_this_session:     aiEdits.length,
        likely_before_last_ai_edit: tagged.latestId,
        note:
          "Newest first. Each version is the content as it stood before a later edit; saved_at is when " +
          "that content was last edited. Only the newest 50 versions are kept. " +
          "differs_from_current says how the version differs from the note right now. " +
          "before_ai_edit_at marks the version that holds the note just before an AI edit made in this app session. " +
          "To restore 'the version from before the rewrite / your last edit': if likely_before_last_ai_edit is set, " +
          "use that version and tell the user which one it is (saved time, chars, what differs). If it is null, or the " +
          "request could match several versions, show up to 3 candidates and ask which one, once. " +
          "Only use version_id values from this list. " +
          "Use getNoteVersion to read one and restoreNoteVersion to bring one back.",
        versions: rows.map((v) => ({
          version_id: v.id,
          saved_at:   new Date(v.created_at).toISOString(),
          saved_ago:  timeAgo(v.created_at, now),
          saved_day:  dayLabel(v.created_at, now),
          chars:      (v.plaintext ?? "").length,
          first_line: firstLine(v.plaintext),
          differs_from_current: describeVersionDifference(fingerprintDoc(safeParse(v.content)), currentFp),
          ...(tagged.byVersion.has(v.id)
            ? { before_ai_edit_at: (tagged.byVersion.get(v.id) ?? []).map((t) => new Date(t).toISOString()) }
            : {}),
        })),
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function safeParse(json: string | null | undefined): unknown {
  try { return json ? JSON.parse(json) : null; } catch { return null; }
}

/** One-line description of a version about to be restored, for the confirmation card. */
export async function describeRestoreTarget(noteAnyId: string, versionAnyId: string): Promise<string | undefined> {
  try {
    const note = await findVisibleNote(String(noteAnyId ?? ""));
    const wanted = String(versionAnyId ?? "").replace(/[^0-9a-fA-F]/g, "");
    if (!note || wanted.length < 6) return undefined;
    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const rows = await db.select<{ created_at: number; plaintext: string | null; content: string | null }[]>(
      `SELECT created_at, plaintext, content FROM note_versions WHERE note_id = $1 AND id LIKE $2 LIMIT 2`,
      [note.id, wanted + "%"],
    );
    if (rows.length !== 1) return undefined;
    const v = rows[0];
    const when = new Date(v.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const diff = describeVersionDifference(fingerprintDoc(safeParse(v.content)), fingerprintDoc(safeParse(note.content)));
    return `Version saved ${when} (${(v.plaintext ?? "").length} characters). Compared with the note now: ${diff}.`;
  } catch {
    return undefined;
  }
}

export async function executeGetNoteVersion(input: {
  note_id:    string;
  version_id: string;
}): Promise<ReadToolResult> {
  try {
    const note = await findVisibleNote(String(input.note_id ?? ""));
    if (!note) return { success: false, error: `Note "${input.note_id}" not found.` };

    const wanted = String(input.version_id ?? "").replace(/[^0-9a-fA-F]/g, "");
    if (wanted.length < 6) {
      return { success: false, error: "version_id missing or too short. Call listNoteVersions first." };
    }
    const { getDb } = await import("@/features/notes/db/client");
    const db = await getDb();
    const rows = await db.select<{ id: string; created_at: number; content: string; plaintext: string | null }[]>(
      `SELECT id, created_at, content, plaintext FROM note_versions
       WHERE note_id = $1 AND id LIKE $2 LIMIT 2`,
      [note.id, wanted + "%"],
    );
    if (rows.length !== 1) {
      return {
        success: false,
        error: rows.length === 0
          ? `Version "${input.version_id}" not found for this note. Call listNoteVersions.`
          : `Version id "${input.version_id}" is ambiguous. Pass more characters.`,
      };
    }
    const v = rows[0];
    const rendered = prosemirrorBodyToMarkdown(v.content ?? "");
    const full     = rendered.trim() ? rendered : (v.plaintext ?? "");
    const truncated = full.length > VERSION_TEXT_CAP;
    const now = Date.now();
    return {
      success: true,
      data: {
        note_id:    note.id,
        title:      note.title,
        version_id: v.id,
        saved_at:   new Date(v.created_at).toISOString(),
        saved_ago:  timeAgo(v.created_at, now),
        content:    truncated ? full.slice(0, VERSION_TEXT_CAP) : full,
        truncated,
      },
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// ─── Thought Graph read tools ─────────────────────────────────────────────────

export async function executeGetThoughtGraph(input: {
  note_id: string;
}): Promise<ReadToolResult> {
  try {
    if (!input.note_id) {
      return { success: false, error: "note_id is required." };
    }
    const graphs = await getThoughtGraphsForNote(input.note_id);
    if (graphs.length === 0) {
      return { success: true, data: { graphs: [], nodes: [], edges: [] } };
    }
    const graphIds = graphs.map((g) => g.id);
    const [nodes, edges] = await Promise.all([
      getThoughtNodesForGraphs(graphIds),
      getThoughtEdgesForGraphs(graphIds),
    ]);
    return { success: true, data: { graphs, nodes, edges } };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function executeGetThoughtNodes(input: {
  graph_id: string;
}): Promise<ReadToolResult> {
  try {
    if (!input.graph_id) {
      return { success: false, error: "graph_id is required." };
    }
    const [nodes, edges] = await Promise.all([
      getThoughtNodesForGraphs([input.graph_id]),
      getThoughtEdgesForGraphs([input.graph_id]),
    ]);
    return { success: true, data: { nodes, edges } };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Resolves (or creates) the thought graph for a note's currently open
 * episode. Called by write-tool executors before inserting a node — a
 * thought graph must exist before a node can belong to one.
 */
export async function resolveActiveThoughtGraphId(noteId: string): Promise<string | null> {
  const episode = await getOpenEpisode(noteId);
  if (!episode) return null;
  const graph = await getOrCreateThoughtGraphForEpisode(episode.id);
  return graph.id;
}

export async function executeReadTool(
  toolName:    string,
  toolInput:   Record<string, unknown>,
  currentNote: Note | null | undefined,
): Promise<ReadToolResult> {
  switch (toolName) {
    case "getNote":
      return executeGetNote(toolInput as { title?: string; id?: string });

    case "searchNotes":
      return executeSearchNotes(toolInput as { query: string; limit?: number });

    case "getCalendarEvents":
      return executeGetCalendarEvents(
        toolInput as { start_date: string; end_date: string; layers?: string }
      );

    case "getGoals":
      return executeGetGoals(toolInput as { filter?: string });

    case "getCurrentNote":
      return executeGetCurrentNote(currentNote);

    case "getFileTree":
      return executeGetFileTree();

    case "getRecentNotes":
      return executeGetRecentNotes(
        toolInput as { limit?: number; sort?: string; parent_id?: string; since_days?: number }
      );

    case "listNoteVersions":
      return executeListNoteVersions(toolInput as { note_id: string; limit?: number });

    case "getNoteVersion":
      return executeGetNoteVersion(toolInput as { note_id: string; version_id: string });

    case "getThoughtGraph":
      return executeGetThoughtGraph(toolInput as { note_id: string });

    case "getThoughtNodes":
      return executeGetThoughtNodes(toolInput as { graph_id: string });

    default:
      return { success: false, error: `Unknown read tool: ${toolName}` };
  }
}

// ─── Action intent classifier ─────────────────────────────────────────────────//
// Routes messages to the tool loop (action mode) vs the existing RAG pipeline.
// Returns "chat" on any failure — never blocks the user-facing response.
// Threshold: confidence >= 0.85 required to route as "action".
//
// Context-aware as of the isDirectReply redesign — previously this classifier
// received ONLY the raw query, with no visibility into the conversation that
// preceded it. That blindness is what caused short replies answering an
// assistant's own question (e.g. "both please", "1, deep work blocks") to be
// misclassified as "action": with no context, they're structurally
// indistinguishable from a follow-up correction to an incomplete write (e.g.
// "do the other one too"), which INTENT_SYSTEM explicitly instructs the model
// to treat as high-confidence action. Reuses buildIntentContextBlock from
// intentDetection.ts rather than duplicating the truncation/formatting logic —
// one context-builder, not two copies that can drift.

const INTENT_SYSTEM = (contextBlock: string) => `You classify user messages as either "action" or "chat".
${contextBlock}
"action" = the user wants the AI to read or modify their notes, calendar, or goals.
Examples:
- "write the solution beneath question 2"
- "create a study plan note"
- "add 3 study blocks next week"
- "summarise this note and append it"
- "look at my automata assignment and solve question 1"
- "delete Tuesday's study block"
- "mark my physics goal as complete"
- "it happens twice, change both" (follow-up correction to a previous write)
- "do the other one too" (follow-up to complete a partial write)
- "now replace X with Y" (follow-up replacement)
- "you missed one, fix it" (follow-up correction)
- "change all instances" (follow-up to replace all)
- "do it for the other occurrence" (follow-up)
- "create a note under X" (needs getFileTree to find parent ID, not searchNotes)
- "what's free today" (needs getCalendarEvents to check availability)
- "when am I free this week" (needs getCalendarEvents)
- "do I have time for X on Thursday" (needs getCalendarEvents to check availability)
- "am I busy tomorrow" (needs getCalendarEvents)
- "what's on my calendar" (needs getCalendarEvents)
- "what did I edit recently" / "open my 5 newest notes" (needs getRecentNotes)
- "rewrite this note with proper headings" / "clean this note up" / "restore the earlier version" (whole-note rewrite or version history)
- "do I have any gaps this afternoon" (needs getCalendarEvents)

"chat" = everything else: questions, explanations, analysis, summarisation
without writing, general conversation. Pure questions with no write intent.

IMPORTANT: If the message is a follow-up that implies a previous write was
incomplete or needs correction, classify as "action" with high confidence.

IMPORTANT — disambiguating short replies: a short reply only counts as a
"follow-up correction to a previous write" if [RECENT CONTEXT] above shows the
assistant actually performed or proposed a WRITE (e.g. it called a write tool,
described creating/editing/deleting something, or asked which of several
pending changes to apply). If [RECENT CONTEXT] instead shows the assistant
asking a plain question or offering choices in ordinary conversation (no write
involved), a short reply answering that question — e.g. "both please", "1,
the second one", "yeah that one" — is "chat", not "action", even though it is
equally short and equally dependent on context. The dependency on context is
not itself evidence of write-intent; what matters is what the context shows
the assistant was doing. If there is no [RECENT CONTEXT] block at all, judge
the message on its own — it cannot be a follow-up to anything.

Respond ONLY with a JSON object: { "intent": "action" | "chat", "confidence": 0.0–1.0 }
No other text. No markdown.`;

export async function classifyActionIntent(
  query:            string,
  sessionMessages?: ConversationMessage[],
): Promise<{ intent: "action" | "chat"; confidence: number }> {
  const fallback = { intent: "chat" as const, confidence: 1.0 };

  try {
    const contextBlock = buildIntentContextBlock(sessionMessages);

    const raw = await promptProcessing(
      `Classify this message: "${query.slice(0, 500)}"`,
      INTENT_SYSTEM(contextBlock),
    );

    const cleaned = raw.replace(/```json|```/g, "").trim();
    const parsed  = JSON.parse(cleaned) as { intent: string; confidence: number };

    if (
      (parsed.intent === "action" || parsed.intent === "chat") &&
      typeof parsed.confidence === "number"
    ) {
      return { intent: parsed.intent, confidence: parsed.confidence };
    }

    return fallback;
  } catch (err) {
    if (err instanceof ProcessingExhaustedError) {
      return fallback;
    }
    return fallback;
  }
}
// ─── Which note is meant ──────────────────────────────────────────────────────

/** Every note the AI may see, as a tree. */
async function readNoteTree(): Promise<TreeNote[]> {
  const db = await getDb();
  return db.select<TreeNote[]>(
    `SELECT id, title, parent_id FROM notes
     WHERE deleted_at IS NULL AND COALESCE(rag_excluded, 0) = 0 AND ${notCopySql("notes.id")}
     ORDER BY sort_order ASC, created_at ASC`
  );
}

/**
 * Instructions for a question about a particular PDF or folder note, or null
 * for normal routing. Such questions go to the reading tools.
 */
export async function findReadTarget(
  query: string,
  currentNote: Note | null | undefined,
  sessionMessages: { role: string; content: string }[] = [],
): Promise<string | null> {
  const pdf = await findPdfTarget(query, currentNote, sessionMessages);
  if (pdf) return pdfHint(pdf);
  try {
    const target = noteTarget(query, await readNoteTree(), currentNote?.id ?? null);
    console.log(`[findReadTarget] ${target ? target.matches.map((m) => `${m.path} / ${m.title}`).join(" | ") : "no note target"}`);
    return target ? noteHint(target) : null;
  } catch (err) {
    console.warn("[findReadTarget] skipped:", err);
    return null;
  }
}

// ─── PDFs ─────────────────────────────────────────────────────────────────────

/** Whether this question is about a PDF, and which. Never throws: on failure, normal routing applies. */
export async function findPdfTarget(
  query: string,
  currentNote: Note | null | undefined,
  sessionMessages: { role: string; content: string }[] = [],
): Promise<PdfTarget | null> {
  try {
    const db = await getDb();
    const pdfs = await db.select<PdfRef[]>(
      `SELECT id, title FROM notes
       WHERE source_type = 'pdf' AND deleted_at IS NULL AND ${notCopySql("notes.id")}`
    );
    const current = currentNote?.source_type === "pdf" ? { id: currentNote.id, title: currentNote.title } : null;
    const earlier = sessionMessages.filter((m) => m.role === "user").map((m) => m.content);
    const target = pdfTarget(query, pdfs, current, earlier);
    // "this page" means the one open in the viewer.
    if (target && current && target.candidates[0].id === current.id) {
      const viewing = getViewingPage(current.id) ?? await getSavedPdfPage(current.id);
      if (viewing) target.viewing = Math.round(viewing);
      if (target.page === null && /\bthis page\b/i.test(query)) target.page = target.viewing ?? null;
    }
    console.log(`[findPdfTarget] ${pdfs.length} PDFs, matched: ${target?.candidates.map((c) => c.title).join(" | ") ?? "none"}`);
    return target;
  } catch (err) {
    console.warn("[findPdfTarget] skipped:", err);
    return null;
  }
}

async function findPdfNote(id: string): Promise<Note | null> {
  const note = await getNoteById(id);
  return note && note.deleted_at === null && note.source_type === "pdf" ? note : null;
}

export async function executeSearchPdf(input: { id?: string; query?: string }): Promise<ReadToolResult> {
  const note = input.id ? await findPdfNote(input.id) : null;
  if (!note) return { success: false, error: "No PDF with that id." };
  const pages = await getPdfPages(note.id);
  if (pages.length === 0) return { success: true, data: { title: note.title, content: await readPdfContent(note) } };
  return { success: true, data: { title: note.title, matches: searchPages(pages, input.query ?? "") } };
}

export async function executeGetPdfOutline(input: { id?: string }): Promise<ReadToolResult> {
  const note = input.id ? await findPdfNote(input.id) : null;
  if (!note?.source_file) return { success: false, error: "No PDF with that id." };
  let pageCount: number | undefined;
  try { pageCount = JSON.parse(note.source_meta ?? "{}")?.pageCount; } catch { /* unknown */ }
  try {
    const contents = await readPdfOutline(note.source_file);
    return {
      success: true,
      data: { title: note.title, pageCount, contents, ...(contents.length === 0 ? { note: "This PDF has no table of contents. Use searchPdf." } : {}) },
    };
  } catch (err) {
    return { success: false, error: `The PDF file could not be read: ${String(err)}` };
  }
}
