// src/features/sharing/lib/sharePeople.ts
//
// M5 slice 5.4a: PURE rules for the "People" field of the share dialog. No DB, no network.
// The dialog does the lookup (handlesLive.lookupHandle) between the two checks below.

import { checkHandleFormat } from "@/features/sharing/lib/handles";

export interface Person {
  userId: string;
  handle: string;
  displayName: string | null;
}

export type BeforeLookup =
  | { kind: "lookup"; handle: string }
  | { kind: "reject"; text: string }
  | { kind: "ignore" };

/** What to do with the text typed in the field, before asking the server. */
export function checkBeforeLookup(input: string, added: readonly Person[]): BeforeLookup {
  if (input.trim() === "") return { kind: "ignore" };
  const c = checkHandleFormat(input);
  if (!c.ok) return { kind: "reject", text: c.text };
  if (added.some((p) => p.handle === c.handle)) return { kind: "ignore" };
  return { kind: "lookup", handle: c.handle };
}

export type AfterLookup =
  | { kind: "add"; person: Person }
  | { kind: "reject"; text: string }
  | { kind: "ignore" };

/** What to do with the server's answer. profile is null when nobody has that handle. */
export function checkAfterLookup(
  handle: string,
  profile: Person | null,
  ctx: { selfUserId: string | null; added: readonly Person[] }
): AfterLookup {
  if (!profile) return { kind: "reject", text: `No one has the handle @${handle}. Check the spelling.` };
  if (ctx.selfUserId !== null && profile.userId === ctx.selfUserId) {
    return { kind: "reject", text: "That's you. You already have the note." };
  }
  if (ctx.added.some((p) => p.userId === profile.userId)) return { kind: "ignore" };
  return { kind: "add", person: profile };
}

/** "Alice @alice", or "@alice" when there is no display name. */
export function personLabel(p: Person): string {
  return p.displayName ? `${p.displayName} @${p.handle}` : `@${p.handle}`;
}

export function removePerson(list: readonly Person[], userId: string): Person[] {
  return list.filter((p) => p.userId !== userId);
}
