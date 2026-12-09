// src/features/sharing/lib/followSchedule.ts
//
// Tier 2 (T2.3): PURE rules for when a check may run (spec 4.2, decision T2-6). No timers, no
// stores: the live host asks `shouldRun` with what it sees and runs the check when it says yes.
// Offline is handled live (a reachability probe), not here.

export type CheckTrigger = "start" | "focus" | "tick" | "manual";

/** On window focus, at most once every 5 minutes. */
export const FOCUS_MIN_MS = 5 * 60_000;
/** While the Updates dialog is open, every 10 minutes. */
export const TICK_MIN_MS = 10 * 60_000;

export interface ScheduleInput {
  trigger: CheckTrigger;
  now: number;
  /** When the last check finished (any trigger), or null if none has run this session. */
  lastRunAt: number | null;
  dialogOpen: boolean;
  signedIn: boolean;
  /** A sync drain is running (useUIStore.syncBusy). Checks never compete with it. */
  syncBusy: boolean;
  /** A check is already running. */
  running: boolean;
  /** There is at least one followed clone note. */
  hasRows: boolean;
}

export function shouldRun(s: ScheduleInput): boolean {
  if (s.running || !s.signedIn || !s.hasRows) return false;
  // "Check now" and the palette entry are the person's own request: run unless one is running.
  if (s.trigger === "manual") return true;
  if (s.syncBusy) return false;
  const since = s.lastRunAt === null ? Infinity : s.now - s.lastRunAt;
  switch (s.trigger) {
    case "start":
      return s.lastRunAt === null;
    case "focus":
      return since >= FOCUS_MIN_MS;
    case "tick":
      return s.dialogOpen && since >= TICK_MIN_MS;
  }
}
