// src/features/sharing/lib/copyFilter.test.ts
import { describe, expect, it } from "vitest";
import { withoutCopies } from "@/features/sharing/lib/copyFilter";

const n = (id: string) => ({ id, title: id });

describe("withoutCopies", () => {
  it("removes the notes whose ids are copies", () => {
    expect(withoutCopies([n("a"), n("b"), n("c")], new Set(["b"]))).toEqual([n("a"), n("c")]);
  });
  it("returns the very same array when there are no copies (keeps memoised lists stable)", () => {
    const list = [n("a")];
    expect(withoutCopies(list, new Set())).toBe(list);
  });
  it("does not change the input", () => {
    const list = [n("a"), n("b")];
    withoutCopies(list, new Set(["a"]));
    expect(list).toEqual([n("a"), n("b")]);
  });
  it("ignores copy ids that are not in the list", () => {
    expect(withoutCopies([n("a")], new Set(["zzz"]))).toEqual([n("a")]);
  });
  it("can return an empty list", () => {
    expect(withoutCopies([n("a")], new Set(["a"]))).toEqual([]);
  });
});
