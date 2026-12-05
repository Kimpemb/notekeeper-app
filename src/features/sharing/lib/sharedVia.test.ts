// src/features/sharing/lib/sharedVia.test.ts
import { describe, expect, it } from "vitest";
import { buildViaMap } from "@/features/sharing/lib/sharedVia";

const teams = [
  { id: "t1", name: "Design" },
  { id: "t2", name: "Ops" },
];

describe("buildViaMap", () => {
  it("labels a share reached only through one team", () => {
    const m = buildViaMap({ teamRoots: [{ team_id: "t1", root_id: "r1" }], teams, directRootIds: new Set() });
    expect(m.get("r1")).toEqual({ teamNames: ["Design"], direct: false });
  });

  it("lists several teams sorted by name, once each", () => {
    const m = buildViaMap({
      teamRoots: [
        { team_id: "t2", root_id: "r1" },
        { team_id: "t1", root_id: "r1" },
        { team_id: "t1", root_id: "r1" },
      ],
      teams,
      directRootIds: new Set(),
    });
    expect(m.get("r1")?.teamNames).toEqual(["Design", "Ops"]);
  });

  it("marks a share I was also given directly", () => {
    const m = buildViaMap({
      teamRoots: [{ team_id: "t1", root_id: "r1" }],
      teams,
      directRootIds: new Set(["r1"]),
    });
    expect(m.get("r1")).toEqual({ teamNames: ["Design"], direct: true });
  });

  it("has no entry for a share reached only directly", () => {
    const m = buildViaMap({ teamRoots: [], teams, directRootIds: new Set(["r9"]) });
    expect(m.size).toBe(0);
  });

  it("skips a team whose name is unknown or blank, so a label never shows an id", () => {
    const m = buildViaMap({
      teamRoots: [
        { team_id: "ghost", root_id: "r1" },
        { team_id: "blank", root_id: "r2" },
        { team_id: "t1", root_id: "r3" },
      ],
      teams: [...teams, { id: "blank", name: "   " }, { id: "nullname", name: null }],
      directRootIds: new Set(),
    });
    expect(Array.from(m.keys())).toEqual(["r3"]);
  });

  it("keeps two teams that share a name as two entries", () => {
    const m = buildViaMap({
      teamRoots: [
        { team_id: "a", root_id: "r1" },
        { team_id: "b", root_id: "r1" },
      ],
      teams: [
        { id: "a", name: "Design" },
        { id: "b", name: "Design" },
      ],
      directRootIds: new Set(),
    });
    expect(m.get("r1")?.teamNames).toEqual(["Design", "Design"]);
  });
});
