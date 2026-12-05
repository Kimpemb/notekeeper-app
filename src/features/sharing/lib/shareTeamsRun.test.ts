// src/features/sharing/lib/shareTeamsRun.test.ts
import { describe, expect, it } from "vitest";
import { attachAll, teamFailureLines, togglePick } from "@/features/sharing/lib/shareTeamsRun";

const design = { id: "t1", name: "Design" };
const ops = { id: "t2", name: "Ops" };

describe("togglePick", () => {
  it("ticks a team and keeps the order they were ticked in", () => {
    expect(togglePick(togglePick([], ops), design)).toEqual([ops, design]);
  });
  it("unticks a team that is already ticked", () => {
    expect(togglePick([design, ops], design)).toEqual([ops]);
  });
  it("does not change the list it was given", () => {
    const list = [design];
    togglePick(list, ops);
    expect(list).toEqual([design]);
  });
});

describe("attachAll", () => {
  it("adds every team and names the ones that worked", async () => {
    const calls: string[] = [];
    const run = await attachAll([design, ops], async (id) => {
      calls.push(id);
      return { ok: true };
    });
    expect(calls).toEqual(["t1", "t2"]);
    expect(run).toEqual({ attached: ["Design", "Ops"], failed: [] });
  });

  it("keeps going when one team fails", async () => {
    const run = await attachAll([design, ops], async (id) =>
      id === "t1" ? { ok: false, text: "No permission." } : { ok: true }
    );
    expect(run.attached).toEqual(["Ops"]);
    expect(run.failed).toEqual([{ name: "Design", text: "No permission." }]);
  });

  it("counts a call that throws as that team failing, not the whole run", async () => {
    const run = await attachAll([design, ops], async (id) => {
      if (id === "t1") throw new Error("boom");
      return { ok: true };
    });
    expect(run.attached).toEqual(["Ops"]);
    expect(run.failed).toHaveLength(1);
    expect(run.failed[0].name).toBe("Design");
  });

  it("does nothing for no teams", async () => {
    expect(await attachAll([], async () => ({ ok: true }))).toEqual({ attached: [], failed: [] });
  });
});

describe("teamFailureLines", () => {
  it("is empty when nothing failed", () => {
    expect(teamFailureLines([])).toEqual([]);
  });
  it("names each team, then says the note is shared and how to try again", () => {
    const lines = teamFailureLines([{ name: "Design", text: "No permission." }]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("Could not share with the team Design. No permission.");
    expect(lines[1]).toContain("The note itself is shared");
    expect(lines[1]).toContain("Share with a team");
  });
});
