// src/features/sharing/lib/shareActionsCore.test.ts
import { describe, expect, it } from "vitest";
import {
  classifySources,
  findOrphanCopies,
  mapUnshareError,
  orphanTops,
  type SourceFacts,
} from "@/features/sharing/lib/shareActionsCore";

const link = (c: string, s: string) => ({ copy_note_id: c, source_note_id: s });
const src = (id: string, p: Partial<SourceFacts> = {}): SourceFacts => ({
  id,
  deleted_at: null,
  source_type: "note",
  rag_excluded: 0,
  ...p,
});

describe("findOrphanCopies", () => {
  it("returns stored copies the plan does not include", () => {
    expect(findOrphanCopies([link("c1", "s1"), link("c2", "s2"), link("c3", "s3")], ["c1", "c3"])).toEqual(["c2"]);
  });
  it("returns nothing when the plan covers every stored copy", () => {
    expect(findOrphanCopies([link("c1", "s1")], new Set(["c1", "new"]))).toEqual([]);
  });
  it("returns everything when the plan is empty", () => {
    expect(findOrphanCopies([link("c1", "s1"), link("c2", "s2")], [])).toEqual(["c1", "c2"]);
  });
});

describe("orphanTops", () => {
  it("keeps only orphans whose parent is not an orphan", () => {
    const rows = [
      { id: "a", parent_id: "live" },
      { id: "b", parent_id: "a" },
      { id: "c", parent_id: "b" },
      { id: "d", parent_id: null },
    ];
    expect(orphanTops(rows)).toEqual(["a", "d"]);
  });
  it("returns nothing for no orphans", () => {
    expect(orphanTops([])).toEqual([]);
  });
  it("treats two separate orphans under live parents as two tops", () => {
    expect(orphanTops([{ id: "x", parent_id: "p" }, { id: "y", parent_id: "q" }])).toEqual(["x", "y"]);
  });
});

describe("classifySources", () => {
  const links = [link("c1", "s1"), link("c2", "s2"), link("c3", "s3"), link("c4", "s4"), link("c5", "s5")];
  const vault = [
    src("s1"),
    src("s2", { deleted_at: 5 }),
    src("s3", { source_type: "pdf" }),
    src("s4", { rag_excluded: 1 }),
    // s5 is not in the vault
  ];
  const result = classifySources(links, vault);

  it("marks a healthy source ok", () => expect(result.get("c1")).toBe("ok"));
  it("marks a trashed source", () => expect(result.get("c2")).toBe("trashed"));
  it("marks a source that is no longer a text note", () => expect(result.get("c3")).toBe("not_a_text_note"));
  it("marks an AI-excluded source", () => expect(result.get("c4")).toBe("ai_excluded"));
  it("marks a source that is not in the vault as missing", () => expect(result.get("c5")).toBe("missing"));
  it("checks trashed before the other reasons", () => {
    const r = classifySources([link("c", "s")], [src("s", { deleted_at: 1, rag_excluded: 1, source_type: "pdf" })]);
    expect(r.get("c")).toBe("trashed");
  });
  it("treats a null source_type as not a text note", () => {
    const r = classifySources([link("c", "s")], [src("s", { source_type: null })]);
    expect(r.get("c")).toBe("not_a_text_note");
  });
});

describe("mapUnshareError", () => {
  it.each(["not_signed_in", "not_owner", "not_a_share_root"])("recognises %s", (word) => {
    expect(mapUnshareError({ message: word })).toBe(word);
  });
  it("calls anything else a server error", () => {
    expect(mapUnshareError({ message: "boom" })).toBe("server_error");
    expect(mapUnshareError({})).toBe("server_error");
  });
});
