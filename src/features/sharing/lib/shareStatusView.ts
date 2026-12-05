// src/features/sharing/lib/shareStatusView.ts
//
// UI-C: PURE. What the reopened share dialog shows in its header: who the note is shared with and
// the status chips. The words match the old one-line state line (buildStateLine) piece by piece.

import type { ChipTone } from "@/features/sharing/lib/shareStyles";

export interface StatusInput {
  people: number;
  teams: number;
  changed: number;
}

export interface StatusView {
  who: string;
  chips: { text: string; tone: ChipTone }[];
  upToDate: boolean;
}

function noun(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function statusView(s: StatusInput): StatusView {
  const targets = [
    ...(s.people > 0 ? [noun(s.people, "person", "people")] : []),
    ...(s.teams > 0 ? [noun(s.teams, "team", "teams")] : []),
  ];
  const who = targets.length === 0 ? "Shared with no one" : `Shared with ${targets.join(" and ")}`;
  const upToDate = s.changed === 0;
  return {
    who,
    upToDate,
    chips: [
      { text: "Linked", tone: "neutral" },
      upToDate
        ? { text: "Up to date", tone: "good" }
        : { text: `${noun(s.changed, "note", "notes")} changed`, tone: "warn" },
    ],
  };
}

/** The Review changes row: a count badge and one line of help. */
export function reviewRowView(changed: number | undefined): { subtitle: string; badge: string | null } {
  if (changed !== undefined && changed > 0) {
    return { subtitle: "Choose which changed notes to publish", badge: String(changed) };
  }
  return { subtitle: "Compare your note with the copy", badge: null };
}

/** The letter in a person's circle. */
export function personInitial(handle: string | null): string {
  const c = handle?.trim().charAt(0);
  return c ? c.toUpperCase() : "?";
}

export const PUBLISH_ALL_TITLE =
  "Publishes every change and ignores the ticks in Review changes. Edits made in the copy are overwritten.";

export const PUBLISH_ALL_HINT =
  "Publish all changes copies everything from your note and overwrites edits made in the copy. Use Review changes to publish only some notes.";
