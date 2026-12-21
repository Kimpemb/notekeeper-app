// src/features/ai/lib/tools/noteFidelity.test.ts
import { describe, it, expect } from "vitest";
import { fingerprintDoc, compareFingerprints } from "./noteFidelity";

const t = (text: string, marks?: unknown[]) => (marks ? { type: "text", text, marks } : { type: "text", text });
const para = (...c: unknown[]) => ({ type: "paragraph", content: c });
const link = (href: string) => ({ type: "link", attrs: { href } });
const ital = { type: "italic" };

// Shaped like the Rogan note: italic link then italic full stop, a blockquote,
// one hard break paragraph, one empty paragraph, headings.
const rogan = (extra: unknown[] = []) => ({
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [t("Joe Rogan")] },
    para(t("Hosted on "), t("NewsRadio", [ital, link("https://e.com/a")]), t(".", [ital])),
    { type: "blockquote", content: [para(t("A quote here"))] },
    para({ type: "hardBreak" }),
    { type: "paragraph" },
    para(t("Second "), t("link", [link("https://e.com/a")]), t(" and "), t("other", [link("https://e.com/b")])),
    ...extra,
  ],
});

describe("fingerprintDoc", () => {
  it("counts a Rogan-shaped note", () => {
    const fp = fingerprintDoc(rogan());
    expect(fp.headings).toBe(1);
    expect(fp.blockquotes).toBe(1);
    expect(fp.paragraphs).toBe(3); // hard-break-only and empty paragraphs have no text
    expect(fp.links).toBe(2);      // distinct hrefs
  });

  it("does not add words when marks split a block into text nodes", () => {
    const split = fingerprintDoc({ type: "doc", content: [para(t("(1967"), t(")", [ital]), t(" next"))] });
    expect(split.words).toBe(2);
  });

  it("counts tables, images, sub-pages, math, code and list items", () => {
    const fp = fingerprintDoc({
      type: "doc",
      content: [
        { type: "table", content: [] },
        { type: "image", attrs: { src: "a.png" } },
        { type: "subPage", attrs: { noteId: "x" } },
        { type: "codeBlock", content: [t("a b c")] },
        { type: "bulletList", content: [{ type: "listItem", content: [para(t("one"))] }] },
        para({ type: "inlineMath", attrs: { latex: "x" } }),
        { type: "blockMath", attrs: { latex: "y" } },
      ],
    });
    expect(fp).toMatchObject({ tables: 1, images: 1, subPages: 1, codeBlocks: 1, listItems: 1, mathNodes: 2 });
    expect(fp.words).toBe(4);
  });

  it("handles junk input", () => {
    expect(fingerprintDoc(null).words).toBe(0);
    expect(fingerprintDoc({ type: "doc" }).paragraphs).toBe(0);
  });
});

describe("compareFingerprints", () => {
  it("reports an unchanged note with no warnings", () => {
    const a = fingerprintDoc(rogan());
    const r = compareFingerprints(a, a);
    expect(r.warnings).toEqual([]);
    expect(r.summary).toContain("paragraphs 3 to 3");
    expect(r.summary).toContain("links 2 to 2");
  });

  it("omits zero-count parts except paragraphs, words and headings", () => {
    const a = fingerprintDoc({ type: "doc", content: [para(t("hi"))] });
    const s = compareFingerprints(a, a).summary;
    expect(s).toContain("headings 0 to 0");
    expect(s).not.toContain("tables");
  });

  it("warns when a table, image, link, sub-page or math node is lost", () => {
    const before = fingerprintDoc({
      type: "doc",
      content: [{ type: "table", content: [] }, { type: "image" }, { type: "subPage" }, { type: "blockMath" }, para(t("x", [link("u")]))],
    });
    const after = fingerprintDoc({ type: "doc", content: [para(t("x"))] });
    const w = compareFingerprints(before, after).warnings.join(" ");
    for (const label of ["tables", "images", "links", "sub-pages", "math nodes"]) expect(w).toContain(label);
  });

  it("does not warn when those counts grow", () => {
    const before = fingerprintDoc({ type: "doc", content: [para(t("x"))] });
    const after = fingerprintDoc({ type: "doc", content: [para(t("x")), { type: "image" }] });
    expect(compareFingerprints(before, after).warnings).toEqual([]);
  });

  it("warns on word change above 2 percent, not below", () => {
    const words = (n: number) => ({ type: "doc", content: [para(t(Array(n).fill("w").join(" ")))] });
    const base = fingerprintDoc(words(1000));
    expect(compareFingerprints(base, fingerprintDoc(words(1015))).warnings).toEqual([]);
    expect(compareFingerprints(base, fingerprintDoc(words(1030))).warnings[0]).toContain("+30");
    expect(compareFingerprints(base, fingerprintDoc(words(950))).warnings[0]).toContain("-50");
  });

  it("allows a small absolute change on short notes", () => {
    const words = (n: number) => ({ type: "doc", content: [para(t(Array(n).fill("w").join(" ")))] });
    expect(compareFingerprints(fingerprintDoc(words(20)), fingerprintDoc(words(23))).warnings).toEqual([]);
    expect(compareFingerprints(fingerprintDoc(words(20)), fingerprintDoc(words(24))).warnings.length).toBe(1);
  });
});
