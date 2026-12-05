// src/features/sharing/lib/shareButtonText.test.ts

import { describe, it, expect } from "vitest";
import { shareButtonView } from "@/features/sharing/lib/shareButtonText";

describe("shareButtonView", () => {
  it("offers Share for a note that is not shared", () => {
    expect(shareButtonView(undefined)).toEqual({
      shared: false,
      title: "Share this note",
      menuLabel: "Share...",
    });
  });

  it("says how many people have access once shared", () => {
    const v = shareButtonView(2);
    expect(v.shared).toBe(true);
    expect(v.title).toBe("Shared with 2 people. Click to manage.");
    expect(v.menuLabel).toBe("Sharing...");
  });

  it("uses the singular for one person", () => {
    expect(shareButtonView(1).title).toBe("Shared with 1 person. Click to manage.");
  });

  it("reads plainly for a team-only share", () => {
    const v = shareButtonView(0);
    expect(v.shared).toBe(true);
    expect(v.title).toBe("Shared. Click to manage.");
  });
});
