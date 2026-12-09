// src/features/sharing/lib/followSchedule.test.ts
import { describe, expect, it } from "vitest";
import { FOCUS_MIN_MS, TICK_MIN_MS, shouldRun, type ScheduleInput } from "@/features/sharing/lib/followSchedule";

const base: ScheduleInput = { trigger: "start", now: 1_000_000, lastRunAt: null, dialogOpen: false, signedIn: true, syncBusy: false, running: false, hasRows: true };
const t = (o: Partial<ScheduleInput>) => shouldRun({ ...base, ...o });

describe("shouldRun", () => {
  it("never runs signed out, with nothing followed, or while a check is running", () => {
    for (const trigger of ["start", "focus", "tick", "manual"] as const) {
      expect(t({ trigger, signedIn: false })).toBe(false);
      expect(t({ trigger, hasRows: false })).toBe(false);
      expect(t({ trigger, running: true })).toBe(false);
    }
  });
  it("start runs once, when no check has run yet and sync is idle", () => {
    expect(t({ trigger: "start" })).toBe(true);
    expect(t({ trigger: "start", syncBusy: true })).toBe(false);
    expect(t({ trigger: "start", lastRunAt: base.now - 1 })).toBe(false);
  });
  it("focus runs at most once every 5 minutes", () => {
    expect(t({ trigger: "focus", lastRunAt: base.now - FOCUS_MIN_MS + 1 })).toBe(false);
    expect(t({ trigger: "focus", lastRunAt: base.now - FOCUS_MIN_MS })).toBe(true);
    expect(t({ trigger: "focus", lastRunAt: null })).toBe(true);
    expect(t({ trigger: "focus", lastRunAt: null, syncBusy: true })).toBe(false);
  });
  it("tick runs only while the dialog is open, every 10 minutes", () => {
    expect(t({ trigger: "tick", dialogOpen: false, lastRunAt: base.now - TICK_MIN_MS })).toBe(false);
    expect(t({ trigger: "tick", dialogOpen: true, lastRunAt: base.now - TICK_MIN_MS + 1 })).toBe(false);
    expect(t({ trigger: "tick", dialogOpen: true, lastRunAt: base.now - TICK_MIN_MS })).toBe(true);
    expect(t({ trigger: "tick", dialogOpen: true, lastRunAt: base.now - TICK_MIN_MS, syncBusy: true })).toBe(false);
  });
  it("manual is the person's own request: it ignores timing and a busy sync", () => {
    expect(t({ trigger: "manual", lastRunAt: base.now, syncBusy: true })).toBe(true);
  });
});
