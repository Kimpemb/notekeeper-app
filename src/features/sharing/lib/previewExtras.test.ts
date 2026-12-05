// src/features/sharing/lib/previewExtras.test.ts

import { describe, it, expect } from "vitest";
import { planPublish, type SourceNote } from "@/features/sharing/lib/publishPlan";
import {
  buildPreviewExtras,
  extraLines,
  looksLikeSecret,
  plainTextOf,
  secretsWarning,
  type PreviewExtras,
} from "@/features/sharing/lib/previewExtras";

const docOf = (text: string) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", attrs: { blockId: "b" }, content: [{ type: "text", text }] }],
  });

let order = 0;
const note = (id: string, parent: string | null, text: string, over: Partial<SourceNote> = {}): SourceNote => ({
  id,
  title: `T-${id}`,
  content: docOf(text),
  parent_id: parent,
  sort_order: order++,
  tags: null,
  frontmatter: null,
  source_type: "note",
  rag_excluded: 0,
  deleted_at: null,
  ...over,
});

let n = 0;
const plan = (vault: SourceNote[]) =>
  planPublish({ rootId: "r", vault, containerId: null, existingLinks: new Map(), knownBlocks: new Map(), newId: () => `new-${++n}` });

describe("looksLikeSecret", () => {
  it.each([
    "password=hunter22",
    "DB_PASSWORD: s3cretvalue",
    "api_key = abcd1234efgh",
    "AKIAABCDEFGHIJKLMNOP",
    "sk-abcdefghijklmnopqrstuvwx",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "-----BEGIN RSA PRIVATE KEY-----",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkw.abcdefghijklmnop",
  ])("flags %s", (s) => expect(looksLikeSecret(s)).toBe(true));

  it.each([
    "Remember to change your password soon",
    "The token economy is interesting",
    "password: ab",
    "Meeting notes for Tuesday",
  ])("leaves %s alone", (s) => expect(looksLikeSecret(s)).toBe(false));
});

describe("plainTextOf", () => {
  it("joins the text nodes", () => {
    expect(plainTextOf(docOf("hello"))).toBe("hello");
  });
  it("falls back to the raw string for invalid JSON", () => {
    expect(plainTextOf("password=abcdef")).toBe("password=abcdef");
  });
});

describe("buildPreviewExtras", () => {
  it("is undefined for a refused plan", () => {
    expect(buildPreviewExtras({ ok: false, reason: "too_many_notes" })).toBeUndefined();
  });

  it("lists copied and skipped notes and names the note with a secret", () => {
    const vault = [
      note("r", null, "plain"),
      note("a", "r", "password=hunter22"),
      note("b", "r", "x", { rag_excluded: 1 }),
    ];
    const e = buildPreviewExtras(plan(vault));
    expect(e).toBeDefined();
    if (!e) return;
    expect(e.secretNotes).toEqual(["T-a"]);
    expect(e.copied).toEqual(["T-r", "T-a"]);
    expect(e.skipped).toEqual([{ title: "T-b", reason: "ai_excluded", direct: true }]);
    expect(e.outsideLinks).toBe(0);
    expect(e.placeholders).toBe(0);
  });
});

describe("wording", () => {
  const base: PreviewExtras = { secretNotes: [], outsideLinks: 0, placeholders: 0, copied: [], skipped: [] };

  it("has no warning without secrets", () => {
    expect(secretsWarning([])).toBeNull();
  });

  it("names up to three notes and counts the rest", () => {
    expect(secretsWarning(["A"])).toContain("1 note may contain");
    expect(secretsWarning(["A", "B", "C", "D", "E"])).toContain("(A, B, C and 2 more)");
  });

  it("adds a line for outside links and placeholders only when there are some", () => {
    expect(extraLines(base)).toEqual([]);
    const lines = extraLines({ ...base, outsideLinks: 1, placeholders: 3 });
    expect(lines[0]).toBe("1 link to notes outside this share will become plain text.");
    expect(lines[1]).toContain("3 images, attachments or queries");
  });
});
