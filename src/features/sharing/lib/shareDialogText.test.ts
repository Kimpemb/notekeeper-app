// src/features/sharing/lib/shareDialogText.test.ts
import { describe, expect, it } from "vitest";
import {
  AI_OFFLINE_NOTE,
  BLOCKED_TEXT,
  NEVER_COPIED_LINE,
  REFUSAL_TEXT,
  buildStateLine,
  countChangedSources,
  failureText,
  previewLines,
  progressView,
  shareErrorText,
  successLines,
  treeCountsText,
} from "@/features/sharing/lib/shareDialogText";

describe("treeCountsText", () => {
  it("lists only the non-zero counts, in a fixed order", () => {
    expect(treeCountsText({ total: 9, ai_excluded: 2, not_a_text_note: 1, trashed_or_purged: 0 })).toBe(
      "Some notes can't be shared: 2 excluded from search and AI, 1 is not a text note."
    );
  });
  it("uses plural wording for several non-text notes", () => {
    expect(treeCountsText({ not_a_text_note: 3 })).toBe("Some notes can't be shared: 3 are not text notes.");
  });
  it("falls back to a plain sentence when there are no counts", () => {
    expect(treeCountsText(null)).toBe("Some notes in this tree can't be shared.");
    expect(treeCountsText({ total: 4 })).toBe("Some notes in this tree can't be shared.");
  });
});

describe("shareErrorText", () => {
  it("maps every server error word to a sentence", () => {
    expect(shareErrorText({ code: "not_signed_in", counts: null })).toBe(REFUSAL_TEXT.not_signed_in);
    expect(shareErrorText({ code: "not_owner", counts: null })).toContain("owner");
    expect(shareErrorText({ code: "inside_another_share", counts: null })).toContain("another shared note");
    expect(shareErrorText({ code: "too_many_notes", counts: null })).toBe(REFUSAL_TEXT.too_many_notes);
    expect(shareErrorText({ code: "server_error", counts: null })).toContain("Try again");
  });
  it("includes the counts for tree_not_shareable", () => {
    expect(shareErrorText({ code: "tree_not_shareable", counts: { in_another_share: 1 } })).toBe(
      "Some notes can't be shared: 1 already in another share."
    );
  });
});

describe("failureText", () => {
  it("push_incomplete on a first share says nothing was shared", () => {
    expect(failureText({ reason: "push_incomplete", notSent: ["a", "b"] }, { isRepublish: false })).toBe(
      "2 notes could not be sent. Nothing was shared yet. Try again."
    );
  });
  it("push_incomplete on a republish warns about a mix and about people just added", () => {
    const t = failureText({ reason: "push_incomplete", notSent: ["a"] }, { isRepublish: true });
    expect(t).toContain("1 note could not be sent.");
    expect(t).toContain("mix of old and new copies");
    expect(t).toContain("Anyone you just added has not been given access yet.");
  });
  it("share_failed uses the share error wording", () => {
    expect(
      failureText(
        { reason: "share_failed", error: { code: "too_many_notes", counts: null } },
        { isRepublish: false }
      )
    ).toBe(REFUSAL_TEXT.too_many_notes);
  });
  it("planner refusals, sign-in and pause map to their sentences", () => {
    expect(failureText({ reason: "root_inside_published" }, { isRepublish: false })).toBe(
      REFUSAL_TEXT.root_inside_published
    );
    expect(failureText({ reason: "sync_paused" }, { isRepublish: false })).toBe(BLOCKED_TEXT.sync_paused);
    expect(failureText({ reason: "not_signed_in" }, { isRepublish: false })).toBe(REFUSAL_TEXT.not_signed_in);
  });
});

describe("successLines", () => {
  const base = { notes: 12, grantsTotal: 2, mirrorSynced: true, unflushedCount: 0, incomplete: false };
  it("is the headline plus the AI note when nothing went wrong", () => {
    expect(successLines(base)).toEqual(["Shared 12 notes with 2 people.", AI_OFFLINE_NOTE]);
  });
  it("uses singular wording", () => {
    expect(successLines({ ...base, notes: 1, grantsTotal: 1 })[0]).toBe("Shared 1 note with 1 person.");
  });
  it("names a team instead of saying 0 people (M9-E)", () => {
    expect(successLines({ ...base, grantsTotal: 0, teamNames: ["Design"] })[0]).toBe("Shared 12 notes with the team Design.");
    expect(successLines({ ...base, grantsTotal: 0, teamNames: ["Design", "Ops"] })[0]).toBe(
      "Shared 12 notes with the teams Design and Ops."
    );
    expect(successLines({ ...base, grantsTotal: 0, teamNames: ["A", "B", "C"] })[0]).toBe(
      "Shared 12 notes with the teams A, B and C."
    );
  });
  it("names people and teams together", () => {
    expect(successLines({ ...base, grantsTotal: 1, teamNames: ["Design"] })[0]).toBe(
      "Shared 12 notes with 1 person and the team Design."
    );
  });
  it("says nobody has access yet when no person and no team was reached", () => {
    expect(successLines({ ...base, grantsTotal: 0, teamNames: [] })[0]).toBe("Shared 12 notes. Nobody has access yet.");
    expect(successLines({ ...base, grantsTotal: 0 })[0]).toBe("Shared 12 notes. Nobody has access yet.");
  });
  it("puts a failed team's line right after the headline", () => {
    const lines = successLines({ ...base, teamNames: ["Ops"], teamFailures: ["Could not share with the team Design. x"] });
    expect(lines[1]).toBe("Could not share with the team Design. x");
    expect(lines[lines.length - 1]).toBe(AI_OFFLINE_NOTE);
  });
  it("adds each warning that applies, in order, before the AI note", () => {
    const lines = successLines({ ...base, mirrorSynced: false, unflushedCount: 1, incomplete: true });
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain("finish syncing");
    expect(lines[2]).toContain("recent edits");
    expect(lines[3]).toContain("Close the published copy");
    expect(lines[4]).toBe(AI_OFFLINE_NOTE);
  });
});

describe("previewLines", () => {
  it("counts copies and ends with the never-copied line", () => {
    expect(previewLines(12, [])).toEqual(["12 notes will be copied.", NEVER_COPIED_LINE]);
    expect(previewLines(1, [])[0]).toBe("1 note will be copied.");
  });
  it("groups direct skips by reason and counts the notes below them", () => {
    const lines = previewLines(5, [
      { reason: "ai_excluded", direct: true },
      { reason: "ai_excluded", direct: false },
      { reason: "ai_excluded", direct: false },
      { reason: "not_a_text_note", direct: true },
    ]);
    expect(lines[1]).toBe("Skipped: 1 excluded from search and AI, 1 is not a text note (and 2 notes below them).");
  });
  it("says so when nothing can be copied", () => {
    expect(previewLines(0, [{ reason: "in_trash", direct: true }])[0]).toBe("Nothing can be copied from this note.");
  });
});

describe("buildStateLine", () => {
  it("shows people, linked and the changed count", () => {
    expect(buildStateLine({ people: 2, state: "linked", changed: 3 })).toBe(
      "Shared with 2 people · Linked · 3 notes changed since last publish"
    );
  });
  it("says up to date when nothing changed, and handles one person and one note", () => {
    expect(buildStateLine({ people: 1, state: "linked", changed: 0 })).toBe(
      "Shared with 1 person · Linked · Up to date"
    );
    expect(buildStateLine({ people: 1, state: "linked", changed: 1 })).toContain("1 note changed");
  });
  it("shows an unlinked share without a changed count", () => {
    expect(buildStateLine({ people: 2, state: "unlinked", changed: 7 })).toBe(
      "Shared with 2 people · Unlinked · no longer updated"
    );
  });
  it("handles nobody", () => {
    expect(buildStateLine({ people: 0, state: "linked", changed: 0 })).toBe(
      "Shared with no one · Linked · Up to date"
    );
  });
  it("counts teams next to people (F116)", () => {
    expect(buildStateLine({ people: 2, teams: 1, state: "linked", changed: 0 })).toBe(
      "Shared with 2 people and 1 team · Linked · Up to date"
    );
    expect(buildStateLine({ people: 0, teams: 2, state: "linked", changed: 1 })).toBe(
      "Shared with 2 teams · Linked · 1 note changed since last publish"
    );
    expect(buildStateLine({ people: 1, teams: 0, state: "unlinked", changed: 0 })).toBe(
      "Shared with 1 person · Unlinked · no longer updated"
    );
  });
});

describe("countChangedSources", () => {
  const links = [
    { source_note_id: "a", last_published_source_revision: 3 },
    { source_note_id: "b", last_published_source_revision: 5 },
  ];
  it("counts new notes (no link) and notes whose revision moved up", () => {
    const revisions = new Map([["a", 4], ["b", 5], ["c", 1]]);
    expect(countChangedSources({ sourceIds: ["a", "b", "c"], links, revisions })).toBe(2);
  });
  it("is zero when every source is linked and unchanged", () => {
    const revisions = new Map([["a", 3], ["b", 5]]);
    expect(countChangedSources({ sourceIds: ["a", "b"], links, revisions })).toBe(0);
  });
  it("ignores links whose source is no longer in the list", () => {
    expect(countChangedSources({ sourceIds: ["a"], links, revisions: new Map([["a", 3]]) })).toBe(0);
  });
});

describe("progressView", () => {
  it("shows counts while uploading and stays within 0 to 1", () => {
    expect(progressView({ stage: "uploading", done: 6, total: 14 })).toEqual({
      text: "Uploading 6 of 14 notes\u2026",
      fraction: 6 / 14,
    });
    expect(progressView({ stage: "uploading", done: 20, total: 14 }).fraction).toBe(1);
    expect(progressView({ stage: "uploading", done: 0, total: 0 }).fraction).toBe(0);
  });

  it("has a line for every stage and for no progress yet", () => {
    for (const stage of ["preparing", "access", "teams", "finishing"] as const) {
      expect(progressView({ stage }).text.length).toBeGreaterThan(0);
    }
    expect(progressView(null).text).toBe("Sharing\u2026");
  });

  it("does not say '1 of 1 notes'", () => {
    expect(progressView({ stage: "uploading", done: 0, total: 1 }).text).toBe("Uploading\u2026");
  });
});
