// src/features/ai/lib/tools/rewriteNote.test.ts
import { describe, it, expect } from "vitest";
import { splitMarkers, assembleRewrite, preservedKey, repairImages } from "./rewriteNote";

const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
// Stand-in for markdownToDoc: one paragraph per non-empty line.
const parseMd = (md: string) =>
  md.split("\n").filter((l) => l.trim()).map(para);

const sub = (noteId: string, title: string, extra: Record<string, unknown> = {}) =>
  ({ type: "subPage", attrs: { noteId, title, ...extra } });

describe("splitMarkers", () => {
  it("splits markdown around a subpage marker", () => {
    const segs = splitMarkers('Intro\n<!-- subpage: {"noteId":"a","title":"A"} -->\nOutro');
    expect(segs.map((s) => s.kind)).toEqual(["md", "marker", "md"]);
    expect(segs[1]).toMatchObject({ type: "subPage", attrs: { noteId: "a", title: "A" } });
  });

  it("recognises dataview and blockref markers", () => {
    const segs = splitMarkers(
      '<!-- dataview: {"query":"q"} -->\n<!-- blockref: {"sourceNoteId":"n","blockId":"b"} -->'
    );
    expect(segs.map((s) => (s.kind === "marker" ? s.type : "md"))).toEqual(["dataview", "blockRef"]);
  });

  it("leaves a malformed marker as markdown", () => {
    const segs = splitMarkers("<!-- subpage: {oops} -->");
    expect(segs).toEqual([{ kind: "md", text: "<!-- subpage: {oops} -->" }]);
  });
});

const img = (src: string, extra: Record<string, unknown> = {}) =>
  ({ type: "image", attrs: { src, alt: "", width: null, align: "left", ...extra } });

describe("repairImages", () => {
  const good = "C:\\Users\\Joshua\\AppData\\Roaming\\app\\attachments\\abc123.png";

  it("restores a mangled path by file name and keeps width and align", () => {
    const orig = [img(good, { width: 320, align: "center" })];
    const next = [img("C:%5CUsers%5CJoshua%5Cattachments%5Cabc123.png")];
    expect(repairImages(orig, next)).toBe(1);
    expect(next[0].attrs).toMatchObject({ src: good, width: 320, align: "center" });
  });

  it("leaves a correct path alone but keeps width and align", () => {
    const orig = [img(good, { width: 200 })];
    const next = [img(good)];
    expect(repairImages(orig, next)).toBe(0);
    expect(next[0].attrs).toMatchObject({ src: good, width: 200 });
  });

  it("pairs the only remaining image on each side", () => {
    const orig = [img(good)];
    const next = [img("totally/different.png")];
    expect(repairImages(orig, next)).toBe(1);
    expect(next[0].attrs).toMatchObject({ src: good });
  });

  it("does not touch a genuinely new image when others already matched", () => {
    const other = "D:\\pics\\other.png";
    const orig = [img(good), img(other)];
    const next = [img(good), img(other), img("brand/new.png")];
    expect(repairImages(orig, next)).toBe(0);
    expect(next[2].attrs).toMatchObject({ src: "brand/new.png" });
  });

  it("is reported by assembleRewrite", () => {
    const orig = [img(good)];
    const r = assembleRewrite(orig, "text", () => [img("x/abc123.png")]);
    expect(r.repairedImages).toBe(1);
  });
});

describe("assembleRewrite", () => {
  it("keeps a subpage where the model placed it and reuses the original node", () => {
    const original = [para("old"), sub("a", "A", { blockId: "keep-me" })];
    const r = assembleRewrite(original, 'New top\n<!-- subpage: {"noteId":"a","title":"A"} -->\nNew bottom', parseMd);
    expect(r.keptAtEnd).toBe(0);
    expect(r.content).toHaveLength(3);
    expect(r.content[1]).toBe(original[1]);
  });

  it("re-adds a subpage the model left out, at the end", () => {
    const original = [para("old"), sub("a", "A"), sub("b", "B")];
    const r = assembleRewrite(original, 'Only text\n<!-- subpage: {"noteId":"b","title":"B"} -->', parseMd);
    expect(r.keptAtEnd).toBe(1);
    expect((r.content[r.content.length - 1] as { attrs: { noteId: string } }).attrs.noteId).toBe("a");
  });

  it("does not duplicate a subpage written twice", () => {
    const m = '<!-- subpage: {"noteId":"a","title":"A"} -->';
    const r = assembleRewrite([sub("a", "A")], `${m}\n${m}`, parseMd);
    expect(r.content).toHaveLength(1);
  });

  it("preserves unknown top-level node types", () => {
    const odd = { type: "fancyEmbed", attrs: { url: "x", blockId: "z" } };
    const r = assembleRewrite([para("a"), odd], "Rewritten", parseMd);
    expect(r.keptAtEnd).toBe(1);
    expect(r.content[r.content.length - 1]).toBe(odd);
  });

  it("does not re-add native nodes (they are rewritten from markdown)", () => {
    const r = assembleRewrite([para("a"), { type: "table", content: [] }], "Rewritten", parseMd);
    expect(r.keptAtEnd).toBe(0);
    expect(r.content).toHaveLength(1);
  });

  it("counts nested preserved nodes that disappear", () => {
    const toggle = { type: "toggle", content: [{ type: "toggleBody", content: [sub("n", "Nested")] }] };
    const r = assembleRewrite([toggle], "Flat text", parseMd);
    expect(r.lostNested).toBe(1);
    expect(r.keptAtEnd).toBe(0);
  });

  it("keys ignore blockId", () => {
    expect(preservedKey({ type: "attachment", attrs: { id: 1, blockId: "a" } }))
      .toBe(preservedKey({ type: "attachment", attrs: { id: 1, blockId: "b" } }));
  });
});
