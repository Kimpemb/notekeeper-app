// src/features/sharing/lib/sharedWithMeText.test.ts
import { describe, expect, it } from "vitest";
import {
  authorLabel,
  byLine,
  sharedByLine,
  sharedLoadErrorText,
  UNKNOWN_SENDER,
  updatedText,
  viaLabel,
} from "@/features/sharing/lib/sharedWithMeText";

describe("authorLabel (M6-F)", () => {
  it("prefers the handle, with an @", () => {
    expect(authorLabel({ handle: "amy", displayName: "Amy Lee" })).toBe("@amy");
  });
  it("falls back to the display name", () => {
    expect(authorLabel({ handle: null, displayName: "Amy Lee" })).toBe("Amy Lee");
    expect(authorLabel({ handle: "  ", displayName: "Amy Lee" })).toBe("Amy Lee");
  });
  it("falls back to Unknown sender", () => {
    expect(authorLabel({ handle: null, displayName: null })).toBe(UNKNOWN_SENDER);
    expect(authorLabel(null)).toBe("Unknown sender");
    expect(authorLabel(undefined)).toBe("Unknown sender");
  });
});

describe("lines", () => {
  it("builds the list and header lines", () => {
    expect(byLine({ handle: "amy", displayName: null })).toBe("by @amy");
    expect(byLine(null)).toBe("by Unknown sender");
    expect(sharedByLine({ handle: "amy", displayName: null })).toBe("Shared by @amy");
    expect(sharedByLine({ handle: "amy", displayName: null }, "via Design")).toBe("Shared by @amy \u00b7 via Design");
    expect(sharedByLine({ handle: "amy", displayName: null }, "  ")).toBe("Shared by @amy");
  });
});

describe("updatedText", () => {
  it("formats the reader's local day", () => {
    expect(updatedText(new Date(2026, 11, 2, 15, 30).getTime())).toBe("Updated 2 Dec 2026");
    expect(updatedText(new Date(2027, 0, 9).getTime())).toBe("Updated 9 Jan 2027");
  });
  it("is empty when the time is unknown", () => {
    expect(updatedText(null)).toBe("");
    expect(updatedText(undefined)).toBe("");
    expect(updatedText(Number.NaN)).toBe("");
  });
});

describe("sharedLoadErrorText", () => {
  it("uses the app's offline sentence", () => {
    expect(sharedLoadErrorText("offline")).toBe("No internet connection.");
  });
  it("uses a retry sentence otherwise", () => {
    expect(sharedLoadErrorText("other")).toBe("Something went wrong while loading shared notes. Try again.");
  });
});

import {
  SHARED_PICK,
  SHARED_REFRESH,
  SHARED_SIGNED_OUT,
  SHARED_TRY_AGAIN,
  SHARED_UNTITLED,
} from "@/features/sharing/lib/sharedWithMeText";

describe("shell wording (6.3)", () => {
  it("has the agreed sentences", () => {
    expect(SHARED_SIGNED_OUT).toBe("Sign in under Settings, then Sync, to see notes shared with you.");
    expect(SHARED_REFRESH).toBe("Refresh");
    expect(SHARED_TRY_AGAIN).toBe("Try again");
    expect(SHARED_PICK).toBe("Select a share to read it.");
    expect(SHARED_UNTITLED).toBe("Untitled");
  });
});

import { SHARED_NOTE_UNREADABLE } from "@/features/sharing/lib/sharedWithMeText";

describe("document wording (6.4)", () => {
  it("has the unreadable-note sentence", () => {
    expect(SHARED_NOTE_UNREADABLE).toBe("This note can't be shown here.");
  });
});

describe("viaLabel", () => {
  it("names one or several teams", () => {
    expect(viaLabel(["Design"], false)).toBe("via Design");
    expect(viaLabel(["Design", "Ops"], false)).toBe("via Design, Ops");
  });
  it("says so when the note was also shared directly", () => {
    expect(viaLabel(["Design"], true)).toBe("directly and via Design");
  });
  it("is empty when no team is involved, whatever the direct flag", () => {
    expect(viaLabel([], false)).toBe("");
    expect(viaLabel([], true)).toBe("");
    expect(viaLabel(["  "], true)).toBe("");
  });
});
