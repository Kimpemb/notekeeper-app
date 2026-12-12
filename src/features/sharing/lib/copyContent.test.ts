// src/features/sharing/lib/copyContent.test.ts

import { describe, it, expect } from "vitest";
import {
  buildBlockIdMap,
  collectSourceBlockIds,
  rewriteForCopy,
  PLACEHOLDER_REF,
  PLACEHOLDER_IMAGE,
  PLACEHOLDER_ATTACHMENT,
  PLACEHOLDER_QUERY,
} from "@/features/sharing/lib/copyContent";

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};

const doc = (...content: unknown[]) => JSON.stringify({ type: "doc", content });
const para = (blockId: string | null, text = "x") => ({
  type: "paragraph",
  ...(blockId ? { attrs: { blockId } } : {}),
  content: [{ type: "text", text }],
});

const run = (
  content: string,
  notes: [string, string][] = [],
  blocks: [string, string][] = []
) => rewriteForCopy(content, { noteIdMap: new Map(notes), blockIdMap: new Map(blocks) });

const parse = (s: string) => JSON.parse(s) as { content: any[] };

describe("buildBlockIdMap", () => {
  it("gives fresh ids to unseen blocks, nested ones included, in document order", () => {
    const c = doc(para("a"), {
      type: "toggle",
      attrs: { blockId: "t" },
      content: [{ type: "toggleBody", content: [para("p")] }],
    });
    const m = buildBlockIdMap([c], new Map(), counter());
    expect([...m.entries()]).toEqual([["a", "new-1"], ["t", "new-2"], ["p", "new-3"]]);
  });

  it("reuses known ids and only generates for new blocks", () => {
    const m = buildBlockIdMap([doc(para("a"), para("b"))], new Map([["a", "kept-a"]]), counter());
    expect(m.get("a")).toBe("kept-a");
    expect(m.get("b")).toBe("new-1");
  });

  it("drops known ids that no longer occur in the source", () => {
    const m = buildBlockIdMap([doc(para("a"))], new Map([["a", "ka"], ["gone", "kg"]]), counter());
    expect(m.has("gone")).toBe(false);
  });

  it("spans several notes with one map", () => {
    const m = buildBlockIdMap([doc(para("a")), doc(para("b"))], new Map(), counter());
    expect(m.size).toBe(2);
  });

  it("maps a repeated id to one copy id", () => {
    const m = buildBlockIdMap([doc(para("d"), para("d"))], new Map(), counter());
    expect(m.size).toBe(1);
  });

  it("ignores blockId on non-target nodes (a reference)", () => {
    const m = buildBlockIdMap(
      [doc({ type: "blockRef", attrs: { blockId: "other" } })],
      new Map(),
      counter()
    );
    expect(m.size).toBe(0);
  });

  it("throws on invalid JSON", () => {
    expect(() => buildBlockIdMap(["{nope"], new Map(), counter())).toThrow();
  });
});

describe("rewriteForCopy: block ids", () => {
  it("replaces ids from the map and leaves text and other attrs alone", () => {
    const c = doc({ type: "heading", attrs: { blockId: "h", level: 2 }, content: [{ type: "text", text: "T" }] });
    const r = run(c, [], [["h", "H2"]]);
    const out = parse(r.content);
    expect(out.content[0].attrs).toEqual({ blockId: "H2", level: 2 });
    expect(out.content[0].content[0].text).toBe("T");
    expect(r.stats.blocksRemapped).toBe(1);
  });

  it("leaves an id that is not in the map", () => {
    const out = parse(run(doc(para("zzz"))).content);
    expect(out.content[0].attrs.blockId).toBe("zzz");
  });

  it("is deterministic: the same input gives the same output", () => {
    const c = doc(para("a"), { type: "image", attrs: { src: "p.png" } });
    const a = run(c, [], [["a", "A"]]).content;
    const b = run(c, [], [["a", "A"]]).content;
    expect(a).toBe(b);
  });
});

describe("rewriteForCopy: note links", () => {
  const link = (id: string, label = "Other") => ({
    type: "paragraph",
    content: [{ type: "noteLink", attrs: { id, label } }],
  });

  it("remaps a link to a note in the share", () => {
    const r = run(doc(link("src-2")), [["src-2", "copy-2"]]);
    const n = parse(r.content).content[0].content[0];
    expect(n).toEqual({ type: "noteLink", attrs: { id: "copy-2", label: "Other" } });
    expect(r.stats.noteLinksRemapped).toBe(1);
  });

  it("turns a link to a note outside the share into plain text", () => {
    const r = run(doc(link("outside", "Secret plan")));
    expect(parse(r.content).content[0].content).toEqual([{ type: "text", text: "Secret plan" }]);
    expect(r.stats.noteLinksFlattened).toBe(1);
  });

  it("keeps marks on a flattened link", () => {
    const c = doc({
      type: "paragraph",
      content: [{ type: "noteLink", attrs: { id: "x", label: "L" }, marks: [{ type: "bold" }] }],
    });
    expect(parse(run(c).content).content[0].content[0].marks).toEqual([{ type: "bold" }]);
  });

  it("drops a flattened link with an empty label", () => {
    const r = run(doc(link("outside", "")));
    expect(parse(r.content).content[0].content).toEqual([]);
  });

  it("flattens a link with no id", () => {
    const c = doc({ type: "paragraph", content: [{ type: "noteLink", attrs: { id: null, label: "L" } }] });
    expect(parse(run(c).content).content[0].content[0].text).toBe("L");
  });
});

describe("rewriteForCopy: sub-page and pdf blocks", () => {
  it("remaps a subPage to a copied child", () => {
    const c = doc({ type: "subPage", attrs: { noteId: "c1", title: "Child", mode: "display" } });
    const r = run(c, [["c1", "k1"]]);
    expect(parse(r.content).content[0].attrs).toEqual({ noteId: "k1", title: "Child", mode: "display" });
    expect(r.stats.childBlocksRemapped).toBe(1);
  });

  it("drops a subPage whose child is not copied", () => {
    const r = run(doc(para(null, "keep"), { type: "subPage", attrs: { noteId: "gone" } }));
    expect(parse(r.content).content).toHaveLength(1);
    expect(r.stats.childBlocksDropped).toBe(1);
  });

  it("drops a pdfLink (PDF notes are never copied)", () => {
    const r = run(doc({ type: "pdfLink", attrs: { noteId: "pdf1", title: "Doc" } }));
    expect(parse(r.content).content).toHaveLength(0);
  });

  it("finds sub-page blocks at any depth", () => {
    const c = doc({
      type: "toggle",
      content: [{ type: "toggleBody", content: [{ type: "subPage", attrs: { noteId: "deep" } }] }],
    });
    const r = run(c, [["deep", "deep-copy"]]);
    expect(parse(r.content).content[0].content[0].content[0].attrs.noteId).toBe("deep-copy");
  });
});

describe("rewriteForCopy: block references", () => {
  const ref = (note: string, block: string, snapshot = "secret text") => ({
    type: "blockRef",
    attrs: { sourceNoteId: note, blockId: block, snapshot },
  });

  it("remaps a reference to a block inside the share", () => {
    const r = run(doc(ref("n2", "b2")), [["n2", "k2"]], [["b2", "kb2"]]);
    expect(parse(r.content).content[0].attrs).toEqual({
      sourceNoteId: "k2",
      blockId: "kb2",
      snapshot: "secret text",
    });
    expect(r.stats.blockRefsKept).toBe(1);
  });

  it("replaces a reference to a note outside the share, and does not keep its snapshot", () => {
    const r = run(doc(ref("outside", "b9", "private words")));
    expect(r.content).not.toContain("private words");
    expect(parse(r.content).content[0].content[0].text).toBe(PLACEHOLDER_REF);
    expect(r.stats.blockRefsReplaced).toBe(1);
  });

  it("keeps a picker reference (<note id>-fts-<n>) to a note in the share, remapping both note ids and keeping its text", () => {
    const r = run(doc(ref("n2", "n2-fts-1", "quoted words")), [["n2", "k2"]], []);
    expect(parse(r.content).content[0].attrs).toEqual({ sourceNoteId: "k2", blockId: "k2-fts-1", snapshot: "quoted words" });
    expect(r.stats.blockRefsKept).toBe(1);
  });

  it("replaces a picker reference to a note outside the share, and a key that belongs to another note", () => {
    const outside = run(doc(ref("outside", "outside-fts-0", "private words")), [["n2", "k2"]], []);
    expect(outside.content).not.toContain("private words");
    expect(parse(outside.content).content[0].content[0].text).toBe(PLACEHOLDER_REF);
    const mismatch = run(doc(ref("n2", "other-fts-0")), [["n2", "k2"]], []);
    expect(parse(mismatch.content).content[0].content[0].text).toBe(PLACEHOLDER_REF);
  });

  it("replaces a reference whose note is in the share but whose block is not", () => {
    const r = run(doc(ref("n2", "missing")), [["n2", "k2"]], []);
    expect(parse(r.content).content[0].content[0].text).toBe(PLACEHOLDER_REF);
  });
});

describe("rewriteForCopy: nodes that are never shared", () => {
  it("replaces an image with a placeholder and does not keep its path", () => {
    const r = run(doc({ type: "image", attrs: { src: "C:/Users/x/img.png", alt: "me" } }));
    expect(r.content).not.toContain("img.png");
    expect(parse(r.content).content[0].content[0].text).toBe(PLACEHOLDER_IMAGE);
    expect(r.stats.imagesReplaced).toBe(1);
  });

  it("replaces an attachment, a dataview and keeps the rest", () => {
    const r = run(
      doc(
        { type: "attachment", attrs: { src: "p.pdf", filename: "tax.pdf", kind: "pdf" } },
        { type: "dataview", attrs: { query: "TABLE ..." } },
        para(null, "after")
      )
    );
    const out = parse(r.content);
    expect(out.content[0].content[0].text).toBe(PLACEHOLDER_ATTACHMENT);
    expect(out.content[1].content[0].text).toBe(PLACEHOLDER_QUERY);
    expect(out.content[2].content[0].text).toBe("after");
    expect(r.content).not.toContain("tax.pdf");
  });

  it("clears calendarEventId on a date chip and keeps the date", () => {
    const chip = {
      type: "dateChip",
      attrs: { isoDate: "2026-12-01", displayDate: "Dec 1", calendarEventId: "ev1", time: null, durationMins: null },
    };
    const r = run(doc({ type: "paragraph", content: [chip] }));
    const a = parse(r.content).content[0].content[0].attrs;
    expect(a.calendarEventId).toBeNull();
    expect(a.isoDate).toBe("2026-12-01");
    expect(r.stats.calendarLinksCleared).toBe(1);
  });

  it("leaves a date chip without a calendar link untouched", () => {
    const chip = { type: "dateChip", attrs: { isoDate: "2026-12-01", calendarEventId: null } };
    expect(run(doc({ type: "paragraph", content: [chip] })).stats.calendarLinksCleared).toBe(0);
  });
});

describe("rewriteForCopy: everything else", () => {
  it("copies text, marks and web links as they are", () => {
    const c = doc({
      type: "paragraph",
      content: [
        { type: "text", text: "see ", marks: [{ type: "bold" }] },
        { type: "text", text: "site", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
      ],
    });
    expect(parse(run(c).content)).toEqual(JSON.parse(c));
  });

  it("keeps the doc root and handles an empty doc", () => {
    expect(parse(run(JSON.stringify({ type: "doc" })).content)).toEqual({ type: "doc" });
  });

  it("throws on invalid JSON", () => {
    expect(() => run("{nope")).toThrow();
  });
});

describe("collectSourceBlockIds", () => {
  it("lists ids of target types in document order, nested ones included, repeats kept", () => {
    const c = doc(para("a"), { type: "toggle", attrs: { blockId: "t" }, content: [para("p")] }, para("a"));
    expect(collectSourceBlockIds(c)).toEqual(["a", "t", "p", "a"]);
  });
  it("ignores a blockRef and throws on invalid JSON", () => {
    expect(collectSourceBlockIds(doc({ type: "blockRef", attrs: { blockId: "x" } }))).toEqual([]);
    expect(() => collectSourceBlockIds("{nope")).toThrow();
  });
});
