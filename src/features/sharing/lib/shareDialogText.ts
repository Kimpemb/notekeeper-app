// src/features/sharing/lib/shareDialogText.ts
//
// M5 slice 5.1: PURE wording and small calculations for the share dialog. No DB, no network,
// no supabase import (node-testable). The dialog (later slices) turns engine results into
// sentences only through this file, so every sentence in the design doc lives in one place.
// Type-only imports keep this file free of live modules.

import type { PublishRefusal, SkipReason } from "@/features/sharing/lib/publishPlan";
import type { ShareErrorInfo } from "@/features/sharing/lib/publishShareCore";

const noun = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- blocked (screen A)

export type BlockedKind = "signed_out" | "sync_paused" | "no_handle" | "not_shareable";

export const BLOCKED_TEXT: Record<BlockedKind, string> = {
  signed_out: "Sign in under Settings, then Sync, to share notes.",
  sync_paused:
    "Syncing is paused on this device, so sharing is switched off. Open Settings, then Sync, to resume.",
  no_handle: "Choose a handle under Settings, then Sync, so readers can see who shared this.",
  not_shareable: "This note can't be shared from here.",
};

// ---------------------------------------------------------------- failures

export type RefusalKey = PublishRefusal | "not_signed_in" | "sync_paused";

export const REFUSAL_TEXT: Record<RefusalKey, string> = {
  root_missing: "This note could not be found.",
  root_in_trash: "This note is in the trash. Restore it to share it.",
  root_not_a_text_note: "Only text notes can be shared. This one is a different kind of note.",
  root_ai_excluded:
    "This note is excluded from search and AI, so it can't be shared. To share it, choose \"Include in search\" in its right-click menu.",
  root_unreadable_content: "This note's content could not be read, so it can't be shared.",
  root_is_a_copy: "This is a published copy. Share the original note instead.",
  root_inside_published: "Notes in the Published area can't be shared again. Share the original note instead.",
  too_many_notes: "This note has more than 1,000 notes under it. Share a smaller part.",
  overlaps_other_share: "This note, or a note under it, is already part of another share. Open that share to change it.",
  not_signed_in: "You're signed out. Sign in under Settings, then Sync, and try again.",
  sync_paused: BLOCKED_TEXT.sync_paused,
};

const TREE_COUNT_PARTS: ReadonlyArray<readonly [string, (n: number) => string]> = [
  ["ai_excluded", (n) => `${n} excluded from search and AI`],
  ["not_a_text_note", (n) => (n === 1 ? "1 is not a text note" : `${n} are not text notes`)],
  ["trashed_or_purged", (n) => `${n} in the trash`],
  ["in_another_share", (n) => `${n} already in another share`],
  ["source_type_null", (n) => `${n} not synced yet`],
];

/** Sentence for a tree_not_shareable error (counts come from the server's detail JSON). */
export function treeCountsText(counts: Record<string, number> | null): string {
  const parts: string[] = [];
  for (const [key, make] of TREE_COUNT_PARTS) {
    const n = counts?.[key] ?? 0;
    if (n > 0) parts.push(make(n));
  }
  if (parts.length === 0) return "Some notes in this tree can't be shared.";
  return `Some notes can't be shared: ${parts.join(", ")}.`;
}

/** Sentence for an error returned by share_note. */
export function shareErrorText(info: ShareErrorInfo): string {
  switch (info.code) {
    case "not_signed_in":
      return REFUSAL_TEXT.not_signed_in;
    case "not_owner":
      return "Only the owner of a note can share it.";
    case "inside_another_share":
      return "This note is already inside another shared note.";
    case "tree_not_shareable":
      return treeCountsText(info.counts);
    case "too_many_notes":
      return REFUSAL_TEXT.too_many_notes;
    case "server_error":
      return "Something went wrong while sharing. Try again.";
  }
}

/** The failure shapes of publishAndShare, reduced to what the wording needs. */
export type ShareFailureInput =
  | { reason: RefusalKey }
  | { reason: "push_incomplete"; notSent: readonly string[] }
  | { reason: "share_failed"; error: ShareErrorInfo };

/**
 * One sentence (or two) for a failed publishAndShare.
 * isRepublish: the share already existed, so readers already have access and may see a mix of
 * old and new copies after a partial push. share_note did not run, so people added in the same
 * run have not been given access.
 */
export function failureText(
  f: ShareFailureInput,
  opts: { isRepublish: boolean; addingPeople?: boolean }
): string {
  if (f.reason === "push_incomplete") {
    const n = f.notSent.length;
    const head = `${noun(n, "note", "notes")} could not be sent.`;
    if (!opts.isRepublish) return `${head} Nothing was shared yet. Try again.`;
    return opts.addingPeople === false
      ? `${head} Readers may see a mix of old and new copies. Try again.`
      : `${head} Readers may see a mix of old and new copies. Try again. Anyone you just added has not been given access yet.`;
  }
  if (f.reason === "share_failed") return shareErrorText(f.error);
  return REFUSAL_TEXT[f.reason];
}

// ---------------------------------------------------------------- success (screen D)

export const MIRROR_NOT_SYNCED_LINE = "The share worked. Publish again to finish syncing.";

export const AI_OFFLINE_NOTE =
  "If you exclude a note from search while offline, it stops being shared the next time you sync.";

export interface SuccessInput {
  notes: number;
  /** Total people with access to the share after this run. */
  grantsTotal: number;
  mirrorSynced: boolean;
  unflushedCount: number;
  /** True when some copies were not written (open in an editor, locked or in the trash). */
  incomplete: boolean;
  /** M9-E: teams the share reaches (just added, or already there). */
  teamNames?: readonly string[];
  /** M9-E: a line per team that could not be added (shareTeamsRun.teamFailureLines). */
  teamFailures?: readonly string[];
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** M9-E: who the share reaches, in words. "" when nobody. */
function withWhom(people: number, teams: readonly string[]): string {
  const t = teams.length === 0 ? "" : teams.length === 1 ? `the team ${teams[0]}` : `the teams ${joinNames(teams)}`;
  if (people > 0 && t) return `${noun(people, "person", "people")} and ${t}`;
  return people > 0 ? noun(people, "person", "people") : t;
}

/** Lines for the result screen: the headline first, then each warning that applies, then the AI note. */
export function successLines(s: SuccessInput): string[] {
  const who = withWhom(s.grantsTotal, s.teamNames ?? []);
  const lines = [
    who === ""
      ? `Shared ${noun(s.notes, "note", "notes")}. Nobody has access yet.`
      : `Shared ${noun(s.notes, "note", "notes")} with ${who}.`,
  ];
  for (const f of s.teamFailures ?? []) lines.push(f);
  if (!s.mirrorSynced) lines.push(MIRROR_NOT_SYNCED_LINE);
  if (s.unflushedCount > 0) {
    lines.push("Some recent edits in open notes may not be included yet. Publish again.");
  }
  if (s.incomplete) {
    lines.push("A published copy was open in an editor and was skipped. Close the published copy and publish again.");
  }
  lines.push(AI_OFFLINE_NOTE);
  return lines;
}

// ---------------------------------------------------------------- preview (screen B)

export const NEVER_COPIED_LINE =
  "Notepads, canvases, PDFs, Word and PowerPoint notes, and images are never copied.";

const SKIP_TEXT: Record<SkipReason, (n: number) => string> = {
  ai_excluded: (n) => `${n} excluded from search and AI`,
  not_a_text_note: (n) => (n === 1 ? "1 is not a text note" : `${n} are not text notes`),
  in_trash: (n) => `${n} in the trash`,
  unreadable_content: (n) => `${n} could not be read`,
};

const SKIP_ORDER: readonly SkipReason[] = ["ai_excluded", "not_a_text_note", "in_trash", "unreadable_content"];

/**
 * Counts-only preview lines. copyCount = notes the planner will copy. skipped = the planner's
 * skipped list: "direct" ones failed the test themselves, the others were skipped only because
 * an ancestor was.
 */
export function previewLines(
  copyCount: number,
  skipped: ReadonlyArray<{ reason: SkipReason; direct: boolean }>
): string[] {
  const lines: string[] = [];
  lines.push(
    copyCount === 0
      ? "Nothing can be copied from this note."
      : `${noun(copyCount, "note", "notes")} will be copied.`
  );
  if (skipped.length > 0) {
    const parts: string[] = [];
    for (const reason of SKIP_ORDER) {
      const n = skipped.filter((s) => s.direct && s.reason === reason).length;
      if (n > 0) parts.push(SKIP_TEXT[reason](n));
    }
    const below = skipped.filter((s) => !s.direct).length;
    let line = `Skipped: ${parts.join(", ")}`;
    if (below > 0) line += ` (and ${noun(below, "note", "notes")} below them)`;
    lines.push(`${line}.`);
  }
  lines.push(NEVER_COPIED_LINE);
  return lines;
}

// ---------------------------------------------------------------- state line (screen E)

export interface StateLineInput {
  people: number;
  /** Teams the share is attached to (M9). Defaults to 0. */
  teams?: number;
  state: "linked" | "unlinked";
  /** Source notes changed or added since the last publish (see countChangedSources). */
  changed: number;
}

/** "Shared with 2 people and 1 team · Linked · 3 notes changed since last publish" */
export function buildStateLine(s: StateLineInput): string {
  const teams = s.teams ?? 0;
  const targets = [
    ...(s.people > 0 ? [noun(s.people, "person", "people")] : []),
    ...(teams > 0 ? [noun(teams, "team", "teams")] : []),
  ];
  const who = targets.length === 0 ? "Shared with no one" : `Shared with ${targets.join(" and ")}`;
  if (s.state === "unlinked") return `${who} · Unlinked · no longer updated`;
  const what =
    s.changed === 0 ? "Up to date" : `${noun(s.changed, "note", "notes")} changed since last publish`;
  return `${who} · Linked · ${what}`;
}

/**
 * How many source notes need publishing. A source counts when it has no link yet (a new note) or
 * its current revision is higher than the one recorded at the last publish. Sources that were
 * trashed or removed are not counted (they are not in sourceIds).
 * sourceIds: the eligible source note ids under the shared root, as the caller sees them now.
 */
export function countChangedSources(input: {
  sourceIds: Iterable<string>;
  links: ReadonlyArray<{ source_note_id: string; last_published_source_revision: number }>;
  revisions: ReadonlyMap<string, number>;
}): number {
  const last = new Map<string, number>();
  for (const l of input.links) last.set(l.source_note_id, l.last_published_source_revision);
  let changed = 0;
  for (const id of input.sourceIds) {
    const was = last.get(id);
    if (was === undefined) changed++;
    else if ((input.revisions.get(id) ?? 0) > was) changed++;
  }
  return changed;
}

// ---------------------------------------------------------------- progress

export type ProgressLike =
  | { stage: "preparing" }
  | { stage: "uploading"; done: number; total: number }
  | { stage: "access" }
  | { stage: "teams" }
  | { stage: "finishing" };

/** The line shown while a share runs, and how far along it is (0 to 1), or null when unknown. */
export function progressView(p: ProgressLike | null): { text: string; fraction: number | null } {
  if (p === null) return { text: "Sharing\u2026", fraction: null };
  switch (p.stage) {
    case "preparing":
      return { text: "Preparing your notes\u2026", fraction: null };
    case "uploading": {
      const total = Math.max(p.total, 1);
      const done = Math.min(Math.max(p.done, 0), total);
      return {
        text: p.total <= 1 ? "Uploading\u2026" : `Uploading ${done} of ${p.total} notes\u2026`,
        fraction: done / total,
      };
    }
    case "access":
      return { text: "Giving access\u2026", fraction: 1 };
    case "teams":
      return { text: "Adding teams\u2026", fraction: 1 };
    case "finishing":
      return { text: "Almost done\u2026", fraction: 1 };
  }
}
