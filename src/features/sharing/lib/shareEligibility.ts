// src/features/sharing/lib/shareEligibility.ts
//
// M5 slice 5.3: PURE rules for the share dialog's entry point and blocked screen.
// No DB, no network (node-testable). The menu and the dialog call these; the engine and the
// server still enforce the real rules.

import type { BlockedKind } from "@/features/sharing/lib/shareDialogText";

/**
 * Whether the sidebar menu offers "Share..." for a note. Hidden (not disabled) for notes the
 * author can do nothing about: copies and the Published container, notepads, canvases, PDF,
 * Word and PowerPoint notes, and trashed notes.
 */
export function canOfferShare(n: {
  sourceType: string | undefined;
  isCanvas: boolean | undefined;
  isCopy: boolean;
  deleted: boolean;
}): boolean {
  return n.sourceType === "note" && !n.isCanvas && !n.isCopy && !n.deleted;
}

export type GateState = "checking" | "open" | "paused";

/**
 * Whether the signed-in author has chosen a handle. "unknown" means the profile could not be
 * read (for example offline): the dialog does not block on it, because sharing itself would
 * then fail with the usual connection sentence.
 */
export type HandleState = "checking" | "none" | "set" | "unknown";

export type DialogGate =
  | { kind: "checking" }
  | { kind: "blocked"; blocked: BlockedKind }
  | { kind: "ready" };

/**
 * What the dialog shows before any form: signed out wins over everything (nothing else can be
 * known without an account), then the vault gate, then the handle (M6-G: readers must be able
 * to see who shared a note), otherwise the dialog is ready.
 */
export function dialogGate(input: { signedIn: boolean; gate: GateState; handle: HandleState }): DialogGate {
  if (!input.signedIn) return { kind: "blocked", blocked: "signed_out" };
  if (input.gate === "checking") return { kind: "checking" };
  if (input.gate === "paused") return { kind: "blocked", blocked: "sync_paused" };
  if (input.handle === "checking") return { kind: "checking" };
  if (input.handle === "none") return { kind: "blocked", blocked: "no_handle" };
  return { kind: "ready" };
}
