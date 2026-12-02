import { describe, expect, it } from "vitest";
import { EMPTY_DOC, prepareViewerDoc, type KnownTypes } from "@/features/sharing/lib/sharedDocContent";

const known: KnownTypes = {
  nodes: new Set(["doc", "paragraph", "text", "heading"]),
  marks: new Set(["bold"]),
};

describe("prepareViewerDoc", () => {
  it("treats empty text and {} as an empty note", () => {
    expect(prepareViewerDoc("", known)).toEqual({ ok: true, doc: EMPTY_DOC, dropped: 0 });
    expect(prepareViewerDoc("{}", known)).toEqual({ ok: true, doc: EMPTY_DOC, dropped: 0 });
  });

  it("fails on text that is not JSON", () => {
    expect(prepareViewerDoc("not json", known)).toEqual({ ok: false });
    expect(prepareViewerDoc("42", known)).toEqual({ ok: false });
  });

  it("an all-unknown document becomes an empty note, with the drops counted", () => {
    const raw = JSON.stringify({ type: "doc", content: [{ type: "image" }, { type: "video" }] });
    const res = prepareViewerDoc(raw, known);
    expect(res).toEqual({ ok: true, doc: EMPTY_DOC, dropped: 2 });
  });

  it("removes unknown nodes at any depth and unknown marks, keeps known ones", () => {
    const raw = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "hi", marks: [{ type: "bold" }, { type: "weird" }] },
            { type: "emoji" },
          ],
        },
      ],
    });
    const res = prepareViewerDoc(raw, known);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.dropped).toBe(1);
    expect(res.doc.content?.[0].content).toEqual([{ type: "text", text: "hi", marks: [{ type: "bold" }] }]);
  });

  it("drops a block the validity check rejects", () => {
    const raw = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "ok" }] },
        { type: "heading", attrs: { level: 99 } },
      ],
    });
    const res = prepareViewerDoc(raw, known, (b) => b.type !== "heading");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.doc.content).toHaveLength(1);
    expect(res.dropped).toBe(1);
  });
});
