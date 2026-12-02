// src/features/sharing/lib/publishPlan.test.ts

import { describe, it, expect } from "vitest";
import {
  planPublish,
  MAX_SHARE_NOTES,
  PUBLISHED_CONTAINER_TITLE,
  type SourceNote,
  type PublishInput,
} from "@/features/sharing/lib/publishPlan";

const counter = () => {
  let n = 0;
  return () => `new-${++n}`;
};

const para = (blockId: string, text = "x") => ({
  type: "paragraph",
  attrs: { blockId },
  content: [{ type: "text", text }],
});
const doc = (...content: unknown[]) => JSON.stringify({ type: "doc", content });

let order = 0;
const note = (id: string, parent: string | null, over: Partial<SourceNote> = {}): SourceNote => ({
  id,
  title: `T-${id}`,
  content: doc(para(`b-${id}`)),
  parent_id: parent,
  sort_order: order++,
  tags: null,
  frontmatter: null,
  source_type: "note",
  rag_excluded: 0,
  deleted_at: null,
  ...over,
});

const base = (vault: SourceNote[], over: Partial<PublishInput> = {}): PublishInput => ({
  rootId: "r",
  vault,
  containerId: null,
  existingLinks: new Map(),
  knownBlocks: new Map(),
  newId: counter(),
  ...over,
});

const ok = (r: ReturnType<typeof planPublish>) => {
  if (!r.ok) throw new Error(`expected ok, got ${r.reason}`);
  return r;
};

describe("planPublish: the tree", () => {
  it("copies the root and its children, parents before children", () => {
    order = 0;
    const vault = [note("c2", "r"), note("g1", "c1"), note("r", null), note("c1", "r")];
    const p = ok(planPublish(base(vault)));
    const ids = p.notes.map((n) => n.sourceId);
    expect(ids[0]).toBe("r");
    expect(ids.indexOf("c1")).toBeLessThan(ids.indexOf("g1"));
    expect(new Set(ids)).toEqual(new Set(["r", "c1", "c2", "g1"]));
  });

  it("orders siblings by sort_order", () => {
    order = 0;
    const vault = [note("r", null), note("b", "r", { sort_order: 2 }), note("a", "r", { sort_order: 1 })];
    const ids = ok(planPublish(base(vault))).notes.map((n) => n.sourceId);
    expect(ids).toEqual(["r", "a", "b"]);
  });

  it("puts the root copy under a new container and every other copy under its parent's copy", () => {
    order = 0;
    const p = ok(planPublish(base([note("r", null), note("c", "r")])));
    expect(p.container.create).toBe(true);
    expect(p.container.title).toBe(PUBLISHED_CONTAINER_TITLE);
    const root = p.notes.find((n) => n.sourceId === "r")!;
    const child = p.notes.find((n) => n.sourceId === "c")!;
    expect(root.parentCopyId).toBe(p.container.id);
    expect(child.parentCopyId).toBe(root.copyId);
    expect(p.rootCopyId).toBe(root.copyId);
  });

  it("uses an existing container without creating one", () => {
    order = 0;
    const vault = [note("r", null), note("box", null)];
    const p = ok(planPublish(base(vault, { containerId: "box" })));
    expect(p.container).toEqual({ id: "box", create: false, title: PUBLISHED_CONTAINER_TITLE });
  });

  it("ignores notes outside the subtree", () => {
    order = 0;
    const p = ok(planPublish(base([note("r", null), note("other", null), note("x", "other")])));
    expect(p.notes.map((n) => n.sourceId)).toEqual(["r"]);
  });

  it("survives a parent_id cycle in bad data", () => {
    order = 0;
    const vault = [note("r", null), note("a", "r"), note("b", "a")];
    vault[1] = { ...vault[1], parent_id: "b" }; // a -> b -> a, detached from r
    const p = ok(planPublish(base(vault)));
    expect(p.notes.map((n) => n.sourceId)).toEqual(["r"]);
  });

  it("copies title, tags, frontmatter and sort order", () => {
    order = 0;
    const vault = [note("r", null), note("c", "r", { title: "Child", tags: '["a"]', frontmatter: "k: v", sort_order: 7 })];
    const c = ok(planPublish(base(vault))).notes.find((n) => n.sourceId === "c")!;
    expect([c.title, c.tags, c.frontmatter, c.sortOrder]).toEqual(["Child", '["a"]', "k: v", 7]);
  });
});

describe("planPublish: what is skipped", () => {
  it("skips an AI-excluded child and everything below it", () => {
    order = 0;
    const vault = [note("r", null), note("c", "r", { rag_excluded: 1 }), note("g", "c"), note("ok", "r")];
    const p = ok(planPublish(base(vault)));
    expect(p.notes.map((n) => n.sourceId).sort()).toEqual(["ok", "r"]);
    expect(p.skipped).toEqual([
      { id: "c", title: "T-c", reason: "ai_excluded", direct: true },
      { id: "g", title: "T-g", reason: "ai_excluded", direct: false },
    ]);
  });

  it("skips trashed notes, PDFs, notepads and unreadable content", () => {
    order = 0;
    const vault = [
      note("r", null),
      note("t", "r", { deleted_at: 5 }),
      note("p", "r", { source_type: "pdf" }),
      note("n", "r", { source_type: "notepad" }),
      note("bad", "r", { content: "{nope" }),
    ];
    const p = ok(planPublish(base(vault)));
    expect(p.notes).toHaveLength(1);
    const why = Object.fromEntries(p.skipped.map((s) => [s.id, s.reason]));
    expect(why).toEqual({ t: "in_trash", p: "not_a_text_note", n: "not_a_text_note", bad: "unreadable_content" });
  });

  it("skips a note whose source_type is not exactly 'note'", () => {
    order = 0;
    const p = ok(planPublish(base([note("r", null), note("c", "r", { source_type: "" })])));
    expect(p.skipped[0].reason).toBe("not_a_text_note");
  });
});

describe("planPublish: refusals", () => {
  it.each([
    ["root_in_trash", { deleted_at: 1 }],
    ["root_not_a_text_note", { source_type: "docx" }],
    ["root_ai_excluded", { rag_excluded: 1 }],
    ["root_unreadable_content", { content: "nope" }],
  ] as const)("refuses a root that is %s", (reason, over) => {
    order = 0;
    const r = planPublish(base([note("r", null, over as Partial<SourceNote>)]));
    expect(r).toEqual({ ok: false, reason });
  });

  it("refuses a missing root", () => {
    expect(planPublish(base([]))).toEqual({ ok: false, reason: "root_missing" });
  });

  it("refuses a note that is itself a copy", () => {
    order = 0;
    const r = planPublish(base([note("r", null)], { existingLinks: new Map([["src", "r"]]) }));
    expect(r).toEqual({ ok: false, reason: "root_is_a_copy" });
  });

  it("refuses a note inside the Published container, at any depth", () => {
    order = 0;
    const vault = [note("box", null), note("mid", "box"), note("r", "mid")];
    expect(planPublish(base(vault, { containerId: "box" }))).toEqual({ ok: false, reason: "root_inside_published" });
  });

  it("refuses more than the cap", () => {
    order = 0;
    const vault = [note("r", null)];
    for (let i = 0; i < MAX_SHARE_NOTES; i++) vault.push(note(`k${i}`, "r"));
    expect(planPublish(base(vault))).toEqual({ ok: false, reason: "too_many_notes" });
  });

  it("accepts exactly the cap", () => {
    order = 0;
    const vault = [note("r", null)];
    for (let i = 0; i < MAX_SHARE_NOTES - 1; i++) vault.push(note(`k${i}`, "r"));
    expect(planPublish(base(vault)).ok).toBe(true);
  });
});

describe("planPublish: republish", () => {
  it("reuses copy ids and block ids, and marks only new notes as new", () => {
    order = 0;
    const vault = [note("r", null), note("c", "r"), note("n", "r")];
    const p = ok(
      planPublish(
        base(vault, {
          containerId: "box",
          existingLinks: new Map([["r", "kr"], ["c", "kc"]]),
          knownBlocks: new Map([["b-r", "kb-r"], ["b-c", "kb-c"]]),
        })
      )
    );
    const byS = Object.fromEntries(p.notes.map((n) => [n.sourceId, n]));
    expect(byS.r.copyId).toBe("kr");
    expect(byS.c.copyId).toBe("kc");
    expect(byS.n.isNew).toBe(true);
    expect([byS.r.isNew, byS.c.isNew]).toEqual([false, false]);
    expect(p.blockMap.get("b-r")).toBe("kb-r");
    expect(p.blockMap.get("b-c")).toBe("kb-c");
    expect(p.blockMap.get("b-n")).not.toBeUndefined();
    expect(byS.r.content).toContain("kb-r");
  });

  it("gives the same plan twice for the same inputs (so unchanged notes can be skipped)", () => {
    order = 0;
    const vault = [note("r", null), note("c", "r")];
    const links = new Map([["r", "kr"], ["c", "kc"]]);
    const blocks = new Map([["b-r", "kb-r"], ["b-c", "kb-c"]]);
    const a = ok(planPublish(base(vault, { containerId: "box", existingLinks: links, knownBlocks: blocks })));
    const b = ok(planPublish(base(vault, { containerId: "box", existingLinks: links, knownBlocks: blocks })));
    expect(a.notes).toEqual(b.notes);
  });

  it("reports copies of notes that are no longer included", () => {
    order = 0;
    const vault = [note("r", null), note("c", "r", { rag_excluded: 1 })];
    const p = ok(
      planPublish(base(vault, { containerId: "box", existingLinks: new Map([["r", "kr"], ["c", "kc"]]) }))
    );
    expect(p.orphanedLinks).toEqual([{ sourceId: "c", copyId: "kc" }]);
  });

  it("drops block ids of blocks that were deleted from the source", () => {
    order = 0;
    const p = ok(
      planPublish(base([note("r", null)], { knownBlocks: new Map([["b-r", "kb-r"], ["gone", "kg"]]) }))
    );
    expect(p.blockMap.has("gone")).toBe(false);
  });
});

describe("planPublish: content is rewritten for the whole share", () => {
  it("remaps a link between two notes of the share and flattens a link out of it", () => {
    order = 0;
    const link = (id: string) => ({ type: "paragraph", content: [{ type: "noteLink", attrs: { id, label: "L" } }] });
    const vault = [
      note("r", null, { content: doc(link("c"), link("outside")) }),
      note("c", "r"),
    ];
    const p = ok(planPublish(base(vault)));
    const rootCopy = p.notes.find((n) => n.sourceId === "r")!;
    const childCopy = p.notes.find((n) => n.sourceId === "c")!;
    const content = JSON.parse(rootCopy.content).content;
    expect(content[0].content[0].attrs.id).toBe(childCopy.copyId);
    expect(content[1].content[0]).toEqual({ type: "text", text: "L" });
    expect(p.stats.noteLinksRemapped).toBe(1);
    expect(p.stats.noteLinksFlattened).toBe(1);
  });

  it("remaps a block reference from one note of the share to a block in another", () => {
    order = 0;
    const ref = { type: "blockRef", attrs: { sourceNoteId: "c", blockId: "b-c", snapshot: "x" } };
    const vault = [note("r", null, { content: doc(ref) }), note("c", "r")];
    const p = ok(planPublish(base(vault)));
    const childCopy = p.notes.find((n) => n.sourceId === "c")!;
    const a = JSON.parse(p.notes[0].content).content[0].attrs;
    expect(a.sourceNoteId).toBe(childCopy.copyId);
    expect(a.blockId).toBe(p.blockMap.get("b-c"));
  });

  it("turns a link to a skipped child into plain text", () => {
    order = 0;
    const link = { type: "paragraph", content: [{ type: "noteLink", attrs: { id: "c", label: "Hidden" } }] };
    const vault = [note("r", null, { content: doc(link) }), note("c", "r", { rag_excluded: 1 })];
    const p = ok(planPublish(base(vault)));
    expect(JSON.parse(p.notes[0].content).content[0].content[0]).toEqual({ type: "text", text: "Hidden" });
  });
});

describe("planPublish: block rows", () => {
  it("has one row per block under the copy note that holds it, matching the block map", () => {
    order = 0;
    const vault = [
      note("r", null, { content: doc(para("a"), para("a"), para("b")) }),
      note("c", "r", { content: doc(para("z")) }),
    ];
    const p = ok(planPublish(base(vault)));
    const rootCopy = p.notes.find((n) => n.sourceId === "r")!.copyId;
    const childCopy = p.notes.find((n) => n.sourceId === "c")!.copyId;
    expect(p.blockRows).toHaveLength(3);
    expect(p.blockRows.filter((r) => r.copyNoteId === rootCopy).map((r) => r.sourceBlockId)).toEqual(["a", "b"]);
    expect(p.blockRows.filter((r) => r.copyNoteId === childCopy).map((r) => r.sourceBlockId)).toEqual(["z"]);
    for (const r of p.blockRows) expect(p.blockMap.get(r.sourceBlockId)).toBe(r.copyBlockId);
  });
});

describe("planPublish: one share per note (F93)", () => {
  const tree = () => {
    order = 0;
    return [note("r", null), note("c", "r"), note("g", "c")];
  };

  it("refuses a note that already sits inside another share", () => {
    const links = new Map([["r", "kr"], ["c", "kc"], ["g", "kg"]]);
    const roots = new Map([["r", "kr"], ["c", "kr"], ["g", "kr"]]);
    const r = planPublish(base(tree(), { rootId: "c", containerId: "box", existingLinks: links, linkRoots: roots }));
    expect(r).toEqual({ ok: false, reason: "overlaps_other_share" });
  });

  it("refuses a parent when a note under it already has its own share", () => {
    const links = new Map([["c", "kc"], ["g", "kg"]]);
    const roots = new Map([["c", "kc"], ["g", "kc"]]);
    const r = planPublish(base(tree(), { rootId: "r", containerId: "box", existingLinks: links, linkRoots: roots }));
    expect(r).toEqual({ ok: false, reason: "overlaps_other_share" });
  });

  it("still republishes a share at its own root", () => {
    const links = new Map([["r", "kr"], ["c", "kc"], ["g", "kg"]]);
    const roots = new Map([["r", "kr"], ["c", "kr"], ["g", "kr"]]);
    const r = planPublish(base(tree(), { rootId: "r", containerId: "box", existingLinks: links, linkRoots: roots }));
    expect(r.ok).toBe(true);
  });

  it("still republishes a child that is the root of its own share", () => {
    const links = new Map([["c", "kc"], ["g", "kg"]]);
    const roots = new Map([["c", "kc"], ["g", "kc"]]);
    const r = planPublish(base(tree(), { rootId: "c", containerId: "box", existingLinks: links, linkRoots: roots }));
    expect(r.ok).toBe(true);
  });
});