// src/features/sharing/lib/sharePeople.test.ts
import { describe, expect, it } from "vitest";
import {
  checkAfterLookup,
  checkBeforeLookup,
  personLabel,
  removePerson,
  type Person,
} from "@/features/sharing/lib/sharePeople";

const bob: Person = { userId: "u-bob", handle: "bob_test", displayName: "Bob" };
const ann: Person = { userId: "u-ann", handle: "ann_test", displayName: null };

describe("checkBeforeLookup", () => {
  it("ignores blank input", () => {
    expect(checkBeforeLookup("   ", [])).toEqual({ kind: "ignore" });
  });
  it("rejects a badly formed handle with the format sentence", () => {
    expect(checkBeforeLookup("ab", [])).toEqual({ kind: "reject", text: "Use at least 3 characters." });
    expect(checkBeforeLookup("bad-name", [])).toEqual({
      kind: "reject",
      text: "Use only letters a to z, digits and underscores.",
    });
  });
  it("normalises a leading @ and upper case before the lookup", () => {
    expect(checkBeforeLookup("  @Bob_Test ", [])).toEqual({ kind: "lookup", handle: "bob_test" });
  });
  it("ignores a handle that is already in the list", () => {
    expect(checkBeforeLookup("@bob_test", [bob])).toEqual({ kind: "ignore" });
  });
  it("asks the server for a new, well-formed handle", () => {
    expect(checkBeforeLookup("ann_test", [bob])).toEqual({ kind: "lookup", handle: "ann_test" });
  });
});

describe("checkAfterLookup", () => {
  it("rejects when nobody has the handle", () => {
    expect(checkAfterLookup("nobody", null, { selfUserId: "u-me", added: [] })).toEqual({
      kind: "reject",
      text: "No one has the handle @nobody. Check the spelling.",
    });
  });
  it("rejects the signed-in user's own handle", () => {
    expect(checkAfterLookup("bob_test", bob, { selfUserId: "u-bob", added: [] })).toEqual({
      kind: "reject",
      text: "That's you. You already have the note.",
    });
  });
  it("ignores a person already in the list, matched by user id", () => {
    const renamed = { ...bob, handle: "bob_new" };
    expect(checkAfterLookup("bob_new", renamed, { selfUserId: "u-me", added: [bob] })).toEqual({ kind: "ignore" });
  });
  it("adds a new person", () => {
    expect(checkAfterLookup("ann_test", ann, { selfUserId: "u-me", added: [bob] })).toEqual({
      kind: "add",
      person: ann,
    });
  });
  it("still adds when the signed-in user id is unknown", () => {
    expect(checkAfterLookup("ann_test", ann, { selfUserId: null, added: [] }).kind).toBe("add");
  });
});

describe("personLabel and removePerson", () => {
  it("shows the display name when there is one", () => {
    expect(personLabel(bob)).toBe("Bob @bob_test");
    expect(personLabel(ann)).toBe("@ann_test");
  });
  it("removes by user id and keeps the order of the rest", () => {
    expect(removePerson([bob, ann], "u-bob")).toEqual([ann]);
    expect(removePerson([bob, ann], "nope")).toEqual([bob, ann]);
  });
});
