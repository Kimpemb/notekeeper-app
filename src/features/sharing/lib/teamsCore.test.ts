// src/features/sharing/lib/teamsCore.test.ts
import { describe, expect, it } from "vitest";
import {
  TEAM_CAP,
  UNKNOWN_ROOT_TITLE,
  UNKNOWN_TEAM,
  buildAttachRows,
  buildTeamAttachments,
  buildTeams,
  checkTeamName,
  detachConfirmText,
  memberAddedLine,
  nothingChangedText,
  leaveTeamConfirmText,
  removeMemberConfirmText,
  teamErrorText,
  teamsAvailableToAttach,
} from "@/features/sharing/lib/teamsCore";

const profiles = [
  { user_id: "me", handle: "jay", display_name: "Jay" },
  { user_id: "u2", handle: "amy", display_name: null },
  { user_id: "u3", handle: "zed", display_name: "Zed Lee" },
];

describe("checkTeamName", () => {
  it("trims and accepts 1 to 60 characters", () => {
    expect(checkTeamName("  Design  ")).toEqual({ ok: true, name: "Design" });
    expect(checkTeamName("x".repeat(60))).toEqual({ ok: true, name: "x".repeat(60) });
  });
  it("refuses blank and too long", () => {
    expect(checkTeamName("   ")).toMatchObject({ ok: false });
    expect(checkTeamName("x".repeat(61))).toMatchObject({ ok: false });
  });
});

describe("buildTeams", () => {
  const teams = [
    { id: "t2", owner_id: "u2", name: "Alpha" },
    { id: "t1", owner_id: "me", name: "Zulu" },
  ];
  const members = [
    { team_id: "t1", user_id: "u3" },
    { team_id: "t1", user_id: "me" },
    { team_id: "t1", user_id: "u2" },
    { team_id: "t2", user_id: "u2" },
    { team_id: "t2", user_id: "me" },
    { team_id: "gone", user_id: "u3" },
  ];

  it("lists my own teams first, then by name", () => {
    const v = buildTeams({ me: "me", teams, members, profiles });
    expect(v.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(v[0].isOwner).toBe(true);
    expect(v[1].isOwner).toBe(false);
  });

  it("puts the owner first, then members by label, and counts them", () => {
    const [mine] = buildTeams({ me: "me", teams, members, profiles });
    expect(mine.members.map((m) => m.userId)).toEqual(["me", "u2", "u3"]);
    expect(mine.memberCount).toBe(3);
    expect(mine.countText).toBe("3 people");
  });

  it("offers Remove on others to the owner, never on the owner's own row", () => {
    const [mine] = buildTeams({ me: "me", teams, members, profiles });
    expect(mine.members.map((m) => m.action)).toEqual([null, "remove", "remove"]);
  });

  it("offers Leave to a member on their own row only", () => {
    const v = buildTeams({ me: "me", teams, members, profiles });
    const theirs = v[1];
    expect(theirs.members.find((m) => m.userId === "me")?.action).toBe("leave");
    expect(theirs.members.find((m) => m.userId === "u2")?.action).toBeNull();
  });

  it("ignores members of teams that were not returned, and duplicates", () => {
    const v = buildTeams({
      me: "me",
      teams: [teams[1]],
      members: [...members, { team_id: "t1", user_id: "u2" }],
      profiles,
    });
    expect(v).toHaveLength(1);
    expect(v[0].memberCount).toBe(3);
  });

  it("flags the cap at 25 people", () => {
    const many = Array.from({ length: TEAM_CAP }, (_, i) => ({ team_id: "t1", user_id: `x${i}` }));
    const [t] = buildTeams({ me: "me", teams: [teams[1]], members: many, profiles });
    expect(t.atCap).toBe(true);
    const [fewer] = buildTeams({ me: "me", teams: [teams[1]], members: many.slice(1), profiles });
    expect(fewer.atCap).toBe(false);
  });

  it("uses a fallback label when a profile is not visible", () => {
    const [t] = buildTeams({ me: "me", teams: [teams[1]], members: [{ team_id: "t1", user_id: "ghost" }], profiles });
    expect(t.members[0].handle).toBeNull();
    expect(t.members[0].label).toMatch(/name unavailable/);
  });
});

describe("buildAttachRows", () => {
  const teams = [
    { id: "t1", owner_id: "me", name: "Design" },
    { id: "t2", owner_id: "u2", name: "Alpha" },
  ];
  const counts = new Map([["t1", 4]]);

  it("shows one row per team with a count, sorted by name", () => {
    const rows = buildAttachRows({
      me: "me",
      attachments: [
        { team_id: "t1", shared_by: "me" },
        { team_id: "t2", shared_by: "u2" },
        { team_id: "t1", shared_by: "me" },
      ],
      teams,
      memberCounts: counts,
    });
    expect(rows.map((r) => r.name)).toEqual(["Alpha", "Design"]);
    expect(rows[1].label).toBe("Design · 4 people");
    expect(rows[0].label).toBe("Alpha");
  });

  it("still shows a team I can no longer see", () => {
    const rows = buildAttachRows({
      me: "me",
      attachments: [{ team_id: "hidden", shared_by: "me" }],
      teams: [],
      memberCounts: new Map(),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe(UNKNOWN_TEAM);
    expect(rows[0].memberCount).toBeNull();
  });

  it("lets the team owner or the person who attached it detach", () => {
    const rows = buildAttachRows({
      me: "me",
      attachments: [
        { team_id: "t1", shared_by: "u3" },
        { team_id: "t2", shared_by: "me" },
        { team_id: "t3", shared_by: "u3" },
      ],
      teams: [...teams, { id: "t3", owner_id: "u9", name: "Other" }],
      memberCounts: counts,
    });
    const by = new Map(rows.map((r) => [r.teamId, r.canDetach]));
    expect(by.get("t1")).toBe(true); // I own the team
    expect(by.get("t2")).toBe(true); // I attached it
    expect(by.get("t3")).toBe(false);
  });
});

describe("teamsAvailableToAttach", () => {
  it("leaves out teams the share is already attached to", () => {
    const views = buildTeams({
      me: "me",
      teams: [
        { id: "t1", owner_id: "me", name: "A" },
        { id: "t2", owner_id: "me", name: "B" },
      ],
      members: [],
      profiles,
    });
    const attached = buildAttachRows({
      me: "me",
      attachments: [{ team_id: "t1", shared_by: "me" }],
      teams: [{ id: "t1", owner_id: "me", name: "A" }],
      memberCounts: new Map(),
    });
    expect(teamsAvailableToAttach(views, attached).map((t) => t.id)).toEqual(["t2"]);
  });
});

describe("teamErrorText", () => {
  it("words the cap and sign-out for any action", () => {
    expect(teamErrorText({ message: "team_full", code: "P0001" }, "member_add")).toMatch(/at most 25/);
    expect(teamErrorText({ message: "not_signed_in" }, "attach")).toMatch(/signed out/);
  });
  it("words duplicates per action", () => {
    expect(teamErrorText({ code: "23505" }, "member_add")).toMatch(/already in the team/);
    expect(teamErrorText({ code: "23505" }, "attach")).toMatch(/already shared with that team/);
  });
  it("words a refused attach and a refused add", () => {
    expect(teamErrorText({ code: "42501" }, "attach")).toMatch(/your own notes/);
    expect(teamErrorText({ code: "42501" }, "member_add")).toMatch(/team owner/);
  });
  it("returns null for errors that are not ours, so the caller can classify them", () => {
    expect(teamErrorText({ message: "Failed to fetch" }, "create")).toBeNull();
    expect(teamErrorText({ code: "XX000" }, "detach")).toBeNull();
  });
});

describe("wording", () => {
  it("names the person and the team", () => {
    expect(memberAddedLine("amy", "Design")).toContain("@amy");
    expect(removeMemberConfirmText("amy", "Design")).toMatch(/lose access .* at once/);
    expect(removeMemberConfirmText(null, "Design")).toContain("that person");
    expect(detachConfirmText("Design")).toContain("Design");
  });
  it("uses the words on the screen, not the internal word detach", () => {
    expect(removeMemberConfirmText("amy", "Design").toLowerCase()).not.toContain("detach");
    expect(leaveTeamConfirmText("Design").toLowerCase()).not.toContain("detach");
    expect(removeMemberConfirmText("amy", "Design")).toContain("stop sharing");
  });
  it("has a distinct sentence for each delete that matched nothing", () => {
    const texts = (["member_remove", "detach", "delete", "rename"] as const).map(nothingChangedText);
    expect(new Set(texts).size).toBe(4);
  });
});

describe("buildTeamAttachments", () => {
  const base = {
    me: "me",
    teamOwnerId: "me",
    roots: [
      { id: "r1", title: "Specs" },
      { id: "r2", title: "   " },
    ],
    profiles,
  };

  it("shows title and who added it, sorted by title", () => {
    const rows = buildTeamAttachments({
      ...base,
      attachments: [
        { root_id: "r1", shared_by: "u2" },
        { root_id: "r2", shared_by: "me" },
      ],
    });
    expect(rows.map((r) => r.title)).toEqual(["Specs", "Untitled"]);
    expect(rows.map((r) => r.byText)).toEqual(["added by @amy", "added by you"]);
  });

  it("falls back when the root or the person cannot be read", () => {
    const rows = buildTeamAttachments({ ...base, attachments: [{ root_id: "gone", shared_by: "ghost" }] });
    expect(rows[0].title).toBe(UNKNOWN_ROOT_TITLE);
    expect(rows[0].byText).toBe("added by someone");
  });

  it("de-duplicates a root", () => {
    const rows = buildTeamAttachments({
      ...base,
      attachments: [
        { root_id: "r1", shared_by: "u2" },
        { root_id: "r1", shared_by: "u2" },
      ],
    });
    expect(rows).toHaveLength(1);
  });

  it("lets the team owner detach anything, a member only their own", () => {
    const attachments = [
      { root_id: "r1", shared_by: "u2" },
      { root_id: "r2", shared_by: "me" },
    ];
    const asOwner = buildTeamAttachments({ ...base, attachments });
    expect(asOwner.every((r) => r.canDetach)).toBe(true);
    const asMember = buildTeamAttachments({ ...base, teamOwnerId: "u2", attachments });
    expect(asMember.find((r) => r.rootId === "r1")?.canDetach).toBe(false);
    expect(asMember.find((r) => r.rootId === "r2")?.canDetach).toBe(true);
  });
});
