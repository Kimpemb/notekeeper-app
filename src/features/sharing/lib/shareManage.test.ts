// src/features/sharing/lib/shareManage.test.ts

import { describe, it, expect } from "vitest";
import { accessErrorText, addedLine, removeConfirmText, removedLine, whoText } from "@/features/sharing/lib/shareManage";

describe("shareManage wording", () => {
  it("names people by handle, with a fallback", () => {
    expect(whoText("amy")).toBe("@amy");
    expect(whoText(null)).toBe("that person");
  });
  it("words the result lines", () => {
    expect(addedLine("amy")).toBe("Added @amy. They can read the published copy now.");
    expect(removedLine("amy")).toBe("Removed @amy.");
    expect(removedLine(null)).toBe("Removed that person's access.");
  });
  it("words the remove confirmation", () => {
    expect(removeConfirmText("amy")).toBe(
      "Remove @amy? They lose access at once. Anything they already copied stays theirs."
    );
    expect(removeConfirmText(null)).toContain("Remove that person?");
  });
});

describe("accessErrorText", () => {
  it("maps the server's error words", () => {
    expect(accessErrorText({ message: "not_owner" })).toBe("Only the owner of a note can change who has access.");
    expect(accessErrorText({ message: "not_a_share_root" })).toContain("not shared any more");
    expect(accessErrorText({ message: "cannot_grant_self" })).toBe("That's you. You already have the note.");
    expect(accessErrorText({ message: "not_signed_in" })).toContain("signed out");
  });
  it("maps the Postgres codes", () => {
    expect(accessErrorText({ message: "x", code: "23503" })).toBe("That person could not be found.");
    expect(accessErrorText({ message: "x", code: "23514" })).toBe("Something went wrong while sharing. Try again.");
  });
  it("returns null for anything else", () => {
    expect(accessErrorText({ message: "Failed to fetch" })).toBeNull();
  });
});
