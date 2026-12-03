// src/features/sharing/lib/shareInfo.test.ts

import { describe, it, expect } from "vitest";
import { activeStateLine, buildPeopleRows, roleText, UNKNOWN_PERSON } from "@/features/sharing/lib/shareInfo";

describe("buildPeopleRows", () => {
  it("labels people by handle and display name, sorted", () => {
    const rows = buildPeopleRows(
      [
        { user_id: "u2", role: "read" },
        { user_id: "u1", role: "read" },
      ],
      [
        { user_id: "u1", handle: "zed", display_name: null },
        { user_id: "u2", handle: "amy", display_name: "Amy Lee" },
      ]
    );
    expect(rows).toEqual([
      { userId: "u2", handle: "amy", label: "@amy · Amy Lee", role: "Can read" },
      { userId: "u1", handle: "zed", label: "@zed", role: "Can read" },
    ]);
  });
  it("uses a fallback when the profile is not visible", () => {
    const rows = buildPeopleRows([{ user_id: "u9", role: "read" }], []);
    expect(rows[0].label).toBe(UNKNOWN_PERSON);
    expect(rows[0].handle).toBeNull();
  });
  it("returns nothing for no grants", () => {
    expect(buildPeopleRows([], [{ user_id: "u1", handle: "a", display_name: null }])).toEqual([]);
  });
});

describe("roleText", () => {
  it("words the three roles and passes others through", () => {
    expect(roleText("read")).toBe("Can read");
    expect(roleText("suggest")).toBe("Can suggest");
    expect(roleText("edit")).toBe("Can edit");
    expect(roleText("weird")).toBe("weird");
  });
});

describe("activeStateLine", () => {
  it("builds the linked state line", () => {
    const people = buildPeopleRows([{ user_id: "u1", role: "read" }], []);
    expect(activeStateLine({ kind: "active", rootCopyId: "c", people, teams: [], changed: 3 })).toBe(
      "Shared with 1 person · Linked · 3 notes changed since last publish"
    );
    expect(activeStateLine({ kind: "active", rootCopyId: "c", people, teams: [], changed: 0 })).toBe(
      "Shared with 1 person · Linked · Up to date"
    );
  });
});

describe("activeStateLine with teams", () => {
  it("says a team-only share is shared with a team, not with no one", () => {
    const teams = [{ teamId: "t1", name: "Design", memberCount: 3, label: "Design · 3 people", canDetach: true }];
    expect(activeStateLine({ kind: "active", rootCopyId: "c", people: [], teams, changed: 0 })).toBe(
      "Shared with 1 team · Linked · Up to date"
    );
  });
});
