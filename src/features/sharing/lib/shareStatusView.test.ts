// src/features/sharing/lib/shareStatusView.test.ts
import { describe, expect, it } from "vitest";
import { personInitial, reviewRowView, statusView } from "@/features/sharing/lib/shareStatusView";

describe("statusView", () => {
  it("up to date, one person", () => {
    const v = statusView({ people: 1, teams: 0, changed: 0 });
    expect(v.who).toBe("Shared with 1 person");
    expect(v.upToDate).toBe(true);
    expect(v.chips).toEqual([
      { text: "Linked", tone: "neutral" },
      { text: "Up to date", tone: "good" },
    ]);
  });
  it("changed notes get a warning chip with the count", () => {
    expect(statusView({ people: 2, teams: 1, changed: 3 }).chips[1]).toEqual({ text: "3 notes changed", tone: "warn" });
    expect(statusView({ people: 2, teams: 1, changed: 1 }).chips[1].text).toBe("1 note changed");
  });
  it("people and teams are joined, and no one is worded plainly", () => {
    expect(statusView({ people: 2, teams: 1, changed: 0 }).who).toBe("Shared with 2 people and 1 team");
    expect(statusView({ people: 0, teams: 2, changed: 0 }).who).toBe("Shared with 2 teams");
    expect(statusView({ people: 0, teams: 0, changed: 0 }).who).toBe("Shared with no one");
  });
});

describe("reviewRowView", () => {
  it("shows a badge only when there are changes", () => {
    expect(reviewRowView(0)).toEqual({ subtitle: "Compare your note with the copy", badge: null });
    expect(reviewRowView(undefined).badge).toBeNull();
    expect(reviewRowView(4)).toEqual({ subtitle: "Choose which changed notes to publish", badge: "4" });
  });
});

describe("personInitial", () => {
  it("uppercases the first letter and falls back to a question mark", () => {
    expect(personInitial("amy")).toBe("A");
    expect(personInitial(null)).toBe("?");
    expect(personInitial("")).toBe("?");
  });
});
