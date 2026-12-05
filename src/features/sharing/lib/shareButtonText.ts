// src/features/sharing/lib/shareButtonText.ts
//
// UI-A: PURE. What the Share icon button and the "Share..." menu row say. people is the count the
// share marker store holds for the note, or undefined when the note is not shared. A team-only
// share has 0 people.

import { markerTooltip } from "@/features/sharing/lib/shareMarker";

export interface ShareButtonView {
  shared: boolean;
  title: string;
  menuLabel: string;
}

export function shareButtonView(people: number | undefined): ShareButtonView {
  if (people === undefined) {
    return { shared: false, title: "Share this note", menuLabel: "Share..." };
  }
  return { shared: true, title: `${markerTooltip(people)}. Click to manage.`, menuLabel: "Sharing..." };
}
