import { describe, it, expect } from "vitest";
import { looksLikeApproval, awaitsApproval, withApprovalNudge, APPROVAL_NUDGE } from "./approvalNudge";

describe("looksLikeApproval", () => {
  it.each(["yes", "create it", "go ahead", "oh fuck me, CREATE IT", "ok do it", "Yes please do"])(
    "accepts %s", (t) => expect(looksLikeApproval(t)).toBe(true));
  it.each(["what is this", "", "   ", "tell me more about the drone swarm project", "no"])(
    "rejects %j", (t) => expect(looksLikeApproval(t)).toBe(false));
  it("rejects long messages even if they contain approval words", () => {
    expect(looksLikeApproval("yes but first explain how the batch confirmation modal handles cancelled items")).toBe(false);
  });
});

describe("awaitsApproval", () => {
  it("sees a proposal waiting for a yes", () => {
    expect(awaitsApproval("Here is where I suggest it goes. Ready to create it once you approve!")).toBe(true);
    expect(awaitsApproval("Should the event be 22:00 to 23:00?")).toBe(true);
    expect(awaitsApproval("I can create the note under AI-Action Layer.")).toBe(true);
  });
  it("ignores a plain statement and empty input", () => {
    expect(awaitsApproval("Done. The note is created.")).toBe(false);
    expect(awaitsApproval("")).toBe(false);
    expect(awaitsApproval(undefined)).toBe(false);
  });
});

describe("withApprovalNudge", () => {
  it("adds the reminder only for a short approval after a proposal", () => {
    expect(withApprovalNudge("create it", "Ready to create it once you approve!")).toBe(`create it\n\n${APPROVAL_NUDGE}`);
  });
  it("leaves other messages unchanged", () => {
    expect(withApprovalNudge("create it", "Done. The note is created.")).toBe("create it");
    expect(withApprovalNudge("what is this", "Ready to create it once you approve!")).toBe("what is this");
  });
});
