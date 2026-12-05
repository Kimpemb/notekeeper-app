// src/features/sharing/lib/shareTeamRows.test.ts
import { describe, expect, it } from "vitest";
import { teamRows } from "@/features/sharing/lib/shareTeamRows";
import type { TeamAttachRow, TeamView } from "@/features/sharing/lib/teamsCore";

const team = (id: string, name: string, n = 3): TeamView =>
  ({ id, name, ownerId: "o", isOwner: true, memberCount: n, atCap: false, countText: `${n} people`, members: [] });
const att = (teamId: string, name: string, canDetach: boolean, memberCount: number | null = 2): TeamAttachRow =>
  ({ teamId, name, memberCount, label: name, canDetach });

describe("teamRows", () => {
  it("lists every team I belong to and marks the attached ones", () => {
    const rows = teamRows([team("a", "Design"), team("b", "Dev")], [att("b", "Dev", true)]);
    expect(rows.map((r) => [r.name, r.shared, r.canToggle])).toEqual([
      ["Design", false, true],
      ["Dev", true, true],
    ]);
  });
  it("an attached team I may not detach cannot be switched off", () => {
    expect(teamRows([team("a", "Design")], [att("a", "Design", false)])[0]).toMatchObject({ shared: true, canToggle: false });
  });
  it("an attached team missing from my list is appended, with a count when known", () => {
    const rows = teamRows([team("a", "Design")], [att("z", "A team", false, 4), att("y", "A team", true, null)]);
    expect(rows.slice(1)).toEqual([
      { teamId: "z", name: "A team", countText: "4 people", shared: true, canToggle: false },
      { teamId: "y", name: "A team", countText: null, shared: true, canToggle: true },
    ]);
  });
  it("no teams gives no rows", () => {
    expect(teamRows([], [])).toEqual([]);
  });
});
