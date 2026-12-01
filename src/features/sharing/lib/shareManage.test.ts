// src/features/sharing/lib/shareManage.test.ts

import { describe, it, expect } from "vitest";
import {
  accessErrorText,
  addedLine,
  endFailureText,
  END_CONFIRM_TEXT,
  END_DONE_LINE,
  removeConfirmText,
  removedLine,
  whoText,
} from "@/features/sharing/lib/shareManage";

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

describe("ending a share", () => {
  it("has the signed-off wording", () => {
    expect(END_CONFIRM_TEXT.unlink).toContain("This can't be undone.");
    expect(END_CONFIRM_TEXT.stop).toContain("The published copy stays in your vault, private.");
    expect(END_DONE_LINE.unlink).toBe("Unlinked. Readers keep the copy as it is.");
    expect(END_DONE_LINE.stop).toBe("Sharing stopped. Nobody else can see the copy now.");
  });
  it("maps the failure reasons and leaves server_error to the caller", () => {
    expect(endFailureText("not_owner")).toBe("Only the owner of a note can end a share.");
    expect(endFailureText("not_a_share_root")).toContain("not shared any more");
    expect(endFailureText("not_synced")).toBe("This share is not on the server yet. Publish it first.");
    expect(endFailureText("not_signed_in")).toContain("signed out");
    expect(endFailureText("server_error")).toBeNull();
  });
});
