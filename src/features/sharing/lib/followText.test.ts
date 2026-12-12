// src/features/sharing/lib/followText.test.ts
import { describe, expect, it } from "vitest";
import { openNotesHint, removedResultLines, stoppedLine } from "@/features/sharing/lib/followText";
import type { NoteDiffSummary } from "@/features/sharing/lib/publishDiff";
import {
  addNewButton,
  addResultLines,
  applyButton,
  checkedAgo,
  chipTooltip,
  publishedAgo,
  toMillis,
  chipText,
  listTitle,
  resultLines,
  statusLabel,
  stopConfirm,
  summaryLine,
} from "@/features/sharing/lib/followText";

const sum = (o: Partial<NoteDiffSummary>): NoteDiffSummary => ({
  status: "source_only",
  hasBase: true,
  fromSource: 0,
  copyOnly: 0,
  conflicts: 0,
  removedInSource: 0,
  copyDeletedSourceEdited: 0,
  reviewBlockIds: [],
  ...o,
});

describe("chip and titles", () => {
  it("words each state as the spec does", () => {
    expect(chipText("amy", "up_to_date")).toBe("From @amy · Up to date");
    expect(chipText("amy", "updates", 3)).toBe("From @amy · 3 updates");
    expect(chipText("amy", "updates", 1)).toBe("From @amy · 1 update");
    expect(chipText("amy", "paused")).toBe("From @amy · Source unavailable");
    expect(chipText("amy", "untracked")).toBe("Cloned from @amy");
  });
  it("does not double an @ and copes with no handle", () => {
    expect(chipText("@amy", "up_to_date")).toBe("From @amy · Up to date");
    expect(chipText(null, "untracked")).toBe("Cloned from the source");
  });
  it("words the title, button and stop confirmation", () => {
    expect(listTitle("amy")).toBe("Updates from @amy");
    expect(applyButton(3)).toBe("Apply safe updates (3)");
    expect(stopConfirm("amy")).toBe("Stop following? Your notes stay exactly as they are. You won't see updates from @amy for them.");
  });
});

describe("checkedAgo", () => {
  const now = 10_000_000;
  it("covers never, just now, minutes, hours and days", () => {
    expect(checkedAgo(now, null)).toBe("Not checked yet");
    expect(checkedAgo(now, now - 20_000)).toBe("Checked just now");
    expect(checkedAgo(now, now - 60_000)).toBe("Checked 1 minute ago");
    expect(checkedAgo(now, now - 2 * 60_000)).toBe("Checked 2 minutes ago");
    expect(checkedAgo(now, now - 3 * 3_600_000)).toBe("Checked 3 hours ago");
    expect(checkedAgo(now, now - 49 * 3_600_000)).toBe("Checked 2 days ago");
    expect(checkedAgo(now, now + 5000)).toBe("Checked just now");
  });
});

describe("statusLabel and summaryLine", () => {
  it("labels every status", () => {
    expect(statusLabel("unchanged")).toBe("Up to date");
    expect(statusLabel("source_only")).toBe("Updated in the source");
    expect(statusLabel("copy_only")).toBe("You changed this");
    expect(statusLabel("both_mergeable")).toBe("Changed in both places");
    expect(statusLabel("needs_review")).toBe("Needs your decision");
    expect(statusLabel("details_only")).toBe("Title or tags changed");
  });
  it("describes what changed, with plurals", () => {
    expect(summaryLine(sum({ fromSource: 1 }))).toBe("1 block changed in the source");
    expect(summaryLine(sum({ fromSource: 2, copyOnly: 1 }))).toBe("2 blocks changed in the source · 1 block changed by you");
    expect(summaryLine(sum({ status: "needs_review", conflicts: 1, removedInSource: 1 }))).toBe("2 blocks need your decision");
    expect(summaryLine(sum({ status: "needs_review", conflicts: 1 }))).toBe("1 block needs your decision");
    expect(summaryLine(sum({ status: "details_only" }))).toBe("Title or tags changed");
    expect(summaryLine(sum({ status: "unchanged" }))).toBe("Up to date");
  });
});

describe("resultLines", () => {
  it("reports updates and skips", () => {
    expect(resultLines({ updated: 3, skippedOpen: 1, skippedBusy: 0, mergeFailed: 0 })).toEqual(["Updated 3 notes.", "1 note skipped because it is open."]);
    expect(resultLines({ updated: 1, skippedOpen: 2, skippedBusy: 1, mergeFailed: 2 })).toEqual([
      "Updated 1 note.",
      "2 notes skipped because they are open.",
      "1 note skipped because it is busy. Try again in a moment.",
      "2 notes could not be merged and were left as they were.",
    ]);
    expect(resultLines({ updated: 0, skippedOpen: 0, skippedBusy: 0, mergeFailed: 1 })).toEqual(["No notes were updated.", "1 note could not be merged and was left as it was."]);
    expect(resultLines({ updated: 1, skippedOpen: 0, skippedBusy: 0, mergeFailed: 0, needsReview: 2, writeFailed: 1 })).toEqual([
      "Updated 1 note.",
      "2 notes need your decision and were left as they were.",
      "1 note could not be saved and was left as it was.",
    ]);
  });
});

describe("resultLines after a choice (T2.6)", () => {
  it("reports a kept version without saying nothing was updated", () => {
    expect(resultLines({ updated: 0, skippedOpen: 0, skippedBusy: 0, mergeFailed: 0, keptMine: 1 })).toEqual(["Kept your version of 1 note."]);
    expect(resultLines({ updated: 1, skippedOpen: 0, skippedBusy: 0, mergeFailed: 0, keptMine: 2 })).toEqual(["Updated 1 note.", "Kept your version of 2 notes."]);
  });
});

describe("publishedAgo (display only)", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  it("reads an ISO string, milliseconds and seconds", () => {
    expect(publishedAgo(now, "2026-12-09T09:00:00Z")).toBe("Published 3 hours ago");
    expect(publishedAgo(now, now - 5 * 60_000)).toBe("Published 5 minutes ago");
    expect(publishedAgo(now, Math.floor((now - 2 * 86_400_000) / 1000))).toBe("Published 2 days ago");
  });
  it("is hidden when missing, unreadable or in the future", () => {
    expect(publishedAgo(now, null)).toBeNull();
    expect(publishedAgo(now, undefined)).toBeNull();
    expect(publishedAgo(now, "")).toBeNull();
    expect(publishedAgo(now, "not a date")).toBeNull();
    expect(publishedAgo(now, now + 3_600_000)).toBeNull();
  });
  it("a few minutes ahead (clock skew) reads as just now", () => {
    expect(publishedAgo(now, now + 60_000)).toBe("Published just now");
  });
  it("toMillis handles the three shapes", () => {
    expect(toMillis(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMillis(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toMillis("2026-12-09T12:00:00Z")).toBe(now);
  });
  it("chipTooltip joins what is known", () => {
    expect(chipTooltip("Published 3 hours ago", "Checked just now")).toBe("Published 3 hours ago · Checked just now");
    expect(chipTooltip(null, "Checked just now")).toBe("Checked just now");
    expect(chipTooltip(null, null)).toBe("");
  });
});


describe("adding new notes", () => {
  it("names the button with a plural", () => {
    expect(addNewButton(1)).toBe("Add 1 new note");
    expect(addNewButton(3)).toBe("Add 3 new notes");
  });
  it("reports what was added, skipped and failed, leaving empty parts out", () => {
    expect(addResultLines({ added: 2, skippedNoParent: 0, failed: 0 })).toEqual(["Added 2 new notes."]);
    expect(addResultLines({ added: 1, skippedNoParent: 0, failed: 0 })).toEqual(["Added 1 new note."]);
    expect(addResultLines({ added: 0, skippedNoParent: 1, failed: 0 })).toEqual([
      "No new notes were added.",
      "1 new note skipped because the note it belongs under is not in your notes.",
    ]);
    expect(addResultLines({ added: 3, skippedNoParent: 2, failed: 1 })).toEqual([
      "Added 3 new notes.",
      "2 new notes skipped because the notes they belong under are not in your notes.",
      "1 new note could not be added.",
    ]);
  });
  it("says which updates wait for the new notes", () => {
    const base = { updated: 0, skippedOpen: 0, skippedBusy: 0, mergeFailed: 0 };
    expect(resultLines({ ...base, waitingForNew: 1 })).toEqual(["No notes were updated.", "1 note will update after you add the new notes."]);
    expect(resultLines({ ...base, updated: 2, waitingForNew: 2 })).toEqual(["Updated 2 notes.", "2 notes will update after you add the new notes."]);
  });
});

describe("openNotesHint", () => {
  it("singular and plural", () => {
    expect(openNotesHint(1)).toBe("1 note is open, so it would be skipped.");
    expect(openNotesHint(3)).toBe("3 notes are open, so they would be skipped.");
  });
});

describe("removedResultLines", () => {
  const z = { kept: 0, trashed: 0, busy: 0, failed: 0, ignored: 0 };
  it("words keep and trash with plurals", () => {
    expect(removedResultLines({ ...z, kept: 1 })).toEqual(["Kept 1 note. It will not be checked again."]);
    expect(removedResultLines({ ...z, kept: 2, trashed: 1 })).toEqual(["Kept 2 notes. They will not be checked again.", "Moved 1 note to the trash."]);
  });
  it("reports busy and failed notes, and says so when nothing changed", () => {
    expect(removedResultLines({ ...z, busy: 1, failed: 2 })).toEqual([
      "1 note skipped because it is busy. Try again in a moment.",
      "2 notes could not be updated and were left as they were.",
    ]);
    expect(removedResultLines(z)).toEqual(["Nothing changed."]);
  });
});

describe("stoppedLine", () => {
  it("says nothing was changed, with plurals", () => {
    expect(stoppedLine(1)).toBe("Stopped following 1 note. It is unchanged.");
    expect(stoppedLine(3)).toBe("Stopped following 3 notes. They are unchanged.");
  });
});
