// src/features/sharing/lib/shareRun.test.ts

import { describe, it, expect } from "vitest";
import { runScreen, shareButtonState } from "@/features/sharing/lib/shareRun";
import type { PublishShareOutcome } from "@/features/sharing/lib/publishShare";
import type { PreviewSummary } from "@/features/sharing/lib/sharePreview";

const okPreview: PreviewSummary = { ok: true, copyCount: 3, lines: ["3 notes will be copied."] };

describe("shareButtonState", () => {
  it("is off while the preview is loading or a lookup is running", () => {
    expect(shareButtonState({ peopleCount: 1, preview: null, lookupBusy: false })).toEqual({ enabled: false, hint: null });
    expect(shareButtonState({ peopleCount: 1, preview: okPreview, lookupBusy: true })).toEqual({ enabled: false, hint: null });
  });
  it("is off, without a hint, when the preview refuses or nothing can be copied", () => {
    expect(shareButtonState({ peopleCount: 1, preview: { ok: false, text: "x" }, lookupBusy: false })).toEqual({ enabled: false, hint: null });
    expect(shareButtonState({ peopleCount: 1, preview: { ok: true, copyCount: 0, lines: [] }, lookupBusy: false })).toEqual({ enabled: false, hint: null });
  });
  it("asks for a person when none was added", () => {
    expect(shareButtonState({ peopleCount: 0, preview: okPreview, lookupBusy: false })).toEqual({
      enabled: false,
      hint: "Add at least one person to share with.",
    });
  });
  it("is on with a preview and a person", () => {
    expect(shareButtonState({ peopleCount: 1, preview: okPreview, lookupBusy: false })).toEqual({ enabled: true });
  });
  it("is on with a ticked team and no person (M9-E)", () => {
    expect(shareButtonState({ peopleCount: 0, teamCount: 1, preview: okPreview, lookupBusy: false })).toEqual({ enabled: true });
  });
  it("mentions teams in the hint only when the form offers teams", () => {
    const off = shareButtonState({ peopleCount: 0, teamCount: 0, teamsOffered: false, preview: okPreview, lookupBusy: false });
    const on = shareButtonState({ peopleCount: 0, teamCount: 0, teamsOffered: true, preview: okPreview, lookupBusy: false });
    expect(off).toEqual({ enabled: false, hint: "Add at least one person to share with." });
    expect(on).toEqual({ enabled: false, hint: "Add at least one person, or tick a team, to share with." });
  });
  it("still stays off, without a hint, while the preview is loading, even with a team ticked", () => {
    expect(shareButtonState({ peopleCount: 0, teamCount: 1, preview: null, lookupBusy: false })).toEqual({ enabled: false, hint: null });
  });
});

const published = { incomplete: false } as never;

describe("runScreen", () => {
  it("builds the success lines", () => {
    const o: PublishShareOutcome = {
      ok: true,
      published,
      share: { notes: 4, grantsAdded: 1, grantsTotal: 2 },
      mirrorSynced: true,
      mirrorError: null,
      mirrorDone: Promise.resolve({ synced: true, error: null }),
      unflushed: [],
    };
    const s = runScreen(o, { isRepublish: false });
    expect(s.kind).toBe("done");
    if (s.kind === "done") expect(s.lines[0]).toBe("Shared 4 notes with 2 people.");
  });
  it("words a team-only share, and lists a team that could not be added (M9-E)", () => {
    const o: PublishShareOutcome = {
      ok: true,
      published,
      share: { notes: 4, grantsAdded: 0, grantsTotal: 0 },
      mirrorSynced: true,
      mirrorError: null,
      mirrorDone: Promise.resolve({ synced: true, error: null }),
      unflushed: [],
    };
    const s = runScreen(o, { isRepublish: false, teamNames: ["Design"], teamFailures: ["Could not share with the team Ops. x"] });
    expect(s.kind === "done" && s.lines[0]).toBe("Shared 4 notes with the team Design.");
    expect(s.kind === "done" && s.lines[1]).toBe("Could not share with the team Ops. x");
  });
  it("adds warnings for unsynced mirror, unflushed edits and skipped copies", () => {
    const o: PublishShareOutcome = {
      ok: true,
      published: { incomplete: true } as never,
      share: { notes: 1, grantsAdded: 1, grantsTotal: 1 },
      mirrorSynced: false,
      mirrorError: "x",
      mirrorDone: Promise.resolve({ synced: true, error: null }),
      unflushed: ["n1"],
    };
    const s = runScreen(o, { isRepublish: false });
    expect(s.kind === "done" && s.lines.length).toBe(5);
  });
  it("words a failed push by first share or republish", () => {
    const o: PublishShareOutcome = { ok: false, reason: "push_incomplete", published, notSent: ["a", "b"] };
    expect(runScreen(o, { isRepublish: false })).toEqual({
      kind: "failed",
      text: "2 notes could not be sent. Nothing was shared yet. Try again.",
    });
    const r = runScreen(o, { isRepublish: true });
    expect(r.kind === "failed" && r.text).toContain("mix of old and new copies");
  });
  it("leaves out the \"just added\" sentence when no one was being added", () => {
    const o: PublishShareOutcome = { ok: false, reason: "push_incomplete", published, notSent: ["a"] };
    const r = runScreen(o, { isRepublish: true, addingPeople: false });
    expect(r).toEqual({
      kind: "failed",
      text: "1 note could not be sent. Readers may see a mix of old and new copies. Try again.",
    });
  });
  it("maps a share_note error", () => {
    const o: PublishShareOutcome = {
      ok: false,
      reason: "share_failed",
      published,
      error: { code: "tree_not_shareable", counts: { ai_excluded: 2 } },
    };
    expect(runScreen(o, { isRepublish: false })).toEqual({
      kind: "failed",
      text: "Some notes can't be shared: 2 excluded from search and AI.",
    });
  });
  it("maps plain refusals", () => {
    expect(runScreen({ ok: false, reason: "sync_paused" }, { isRepublish: false }).kind).toBe("failed");
    const s = runScreen({ ok: false, reason: "root_inside_published" }, { isRepublish: false });
    expect(s.kind === "failed" && s.text).toContain("Published area");
  });
});
