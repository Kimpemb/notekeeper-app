// The viewer's schema accepts every node and mark a copy can contain, and unknown types never
// blank a note (Q37).
import { describe, expect, it } from "vitest";
import { knownTypesOf, viewerSchema } from "@/features/sharing/lib/sharedViewerExtensions";
import { prepareViewerDoc, type JsonNode } from "@/features/sharing/lib/sharedDocContent";

const text = (t: string, marks?: JsonNode["marks"]): JsonNode => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const p = (...kids: JsonNode[]): JsonNode => ({ type: "paragraph", content: kids });

const SAMPLE: JsonNode = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [text("Title")] },
    p(
      text("bold", [{ type: "bold" }]),
      text("italic", [{ type: "italic" }]),
      text("under", [{ type: "underline" }]),
      text("strike", [{ type: "strike" }]),
      text("code", [{ type: "code" }]),
      text("link", [{ type: "link", attrs: { href: "https://example.com" } }]),
      text("color", [{ type: "textStyle", attrs: { color: "#ff0000" } }]),
      text("mark", [{ type: "highlight", attrs: { color: "#ffff00" } }]),
      { type: "hardBreak" },
      { type: "noteLink", attrs: { id: "n2", label: "Other" } },
      { type: "dateChip", attrs: { isoDate: "2026-12-02", displayDate: "2 Dec", time: "09:00" } },
      { type: "inlineMath", attrs: { latex: "x^2" } }
    ),
    { type: "bulletList", content: [{ type: "listItem", content: [p(text("a"))] }] },
    { type: "orderedList", content: [{ type: "listItem", content: [p(text("b"))] }] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p(text("t"))] }] },
    { type: "blockquote", content: [p(text("q"))] },
    { type: "horizontalRule" },
    { type: "codeBlock", attrs: { language: "js" }, content: [text("const a = 1;")] },
    { type: "callout", attrs: { type: "warning" }, content: [p(text("careful"))] },
    {
      type: "toggle",
      attrs: { open: false },
      content: [
        { type: "toggleSummary", content: [text("more")] },
        { type: "toggleBody", content: [p(text("hidden"))] },
      ],
    },
    {
      type: "table",
      content: [
        { type: "tableRow", content: [{ type: "tableHeader", content: [p(text("h"))] }] },
        { type: "tableRow", content: [{ type: "tableCell", content: [p(text("c"))] }] },
      ],
    },
    { type: "subPage", attrs: { noteId: "n3", title: "Child", mode: "display" } },
    { type: "pdfLink", attrs: { noteId: "n4", title: "Doc" } },
    { type: "blockRef", attrs: { sourceNoteId: "n2", blockId: "b1", snapshot: "quoted" } },
    { type: "blockMath", attrs: { latex: "E=mc^2" } },
  ],
};

function countTypes(n: JsonNode, into: Map<string, number> = new Map()): Map<string, number> {
  if (n.type) into.set(n.type, (into.get(n.type) ?? 0) + 1);
  for (const c of n.content ?? []) countTypes(c, into);
  return into;
}

const schema = viewerSchema();
const known = knownTypesOf(schema);
const valid = (b: JsonNode) => {
  try {
    schema.nodeFromJSON(b).check();
    return true;
  } catch {
    return false;
  }
};

describe("viewer schema", () => {
  it("keeps every node type of a full sample note (nothing is dropped)", () => {
    const res = prepareViewerDoc(JSON.stringify(SAMPLE), known, valid);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.dropped).toBe(0);
    expect(Object.fromEntries(countTypes(res.doc))).toEqual(Object.fromEntries(countTypes(SAMPLE)));
  });

  it("keeps the marks of the sample", () => {
    const res = prepareViewerDoc(JSON.stringify(SAMPLE), known, valid);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const marks = new Set<string>();
    const walk = (n: JsonNode) => {
      for (const m of n.marks ?? []) marks.add(m.type);
      for (const c of n.content ?? []) walk(c);
    };
    walk(res.doc);
    expect([...marks].sort()).toEqual(["bold", "code", "highlight", "italic", "link", "strike", "textStyle", "underline"]);
  });

  it("builds a real ProseMirror document from the sample", () => {
    expect(() => schema.nodeFromJSON(SAMPLE).check()).not.toThrow();
  });

  it("knows the nodes a copy can contain and none that it cannot", () => {
    for (const t of ["callout", "toggle", "toggleSummary", "toggleBody", "subPage", "pdfLink", "blockRef", "noteLink", "dateChip", "inlineMath", "blockMath", "taskList", "table"]) {
      expect(known.nodes.has(t), t).toBe(true);
    }
    for (const t of ["image", "attachment", "dataview"]) expect(known.nodes.has(t), t).toBe(false);
  });
});

describe("unknown types never blank a note (Q37)", () => {
  it("drops an unknown node and an unknown mark but keeps the rest", () => {
    const doc: JsonNode = {
      type: "doc",
      content: [
        p(text("kept", [{ type: "bold" }, { type: "sparkle" }])),
        { type: "image", attrs: { src: "x.png" } },
        { type: "dataview", attrs: {} },
        p(text("also kept")),
      ],
    };
    const res = prepareViewerDoc(JSON.stringify(doc), known, valid);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.dropped).toBe(2);
    expect(res.doc.content).toHaveLength(2);
    expect(res.doc.content?.[0].content?.[0].marks).toEqual([{ type: "bold" }]);
    expect(() => schema.nodeFromJSON(res.doc).check()).not.toThrow();
  });

  it("drops a top-level block that breaks the schema and keeps its neighbours", () => {
    const broken: JsonNode = { type: "toggle", attrs: { open: false }, content: [] }; // toggle without a summary
    const doc: JsonNode = { type: "doc", content: [p(text("one")), broken, p(text("two"))] };
    const res = prepareViewerDoc(JSON.stringify(doc), known, valid);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.doc.content).toHaveLength(2);
    expect(res.dropped).toBe(1);
  });
});
