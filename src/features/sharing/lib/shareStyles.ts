// src/features/sharing/lib/shareStyles.ts
//
// UI-C / UI-D: the button, row, chip and input styles of the share dialog, in one place.
//
// Hover rule (F137): the theme classes (bg-idemora-*, border-idemora-border, text-idemora-*) sit
// outside Tailwind's layers and beat hover: utilities on the same element. So a style that
// changes background, border or text colour on hover never carries a theme class for that same
// property. Hovers use the app's pair (black/6 on light, white/7 on dark) and `enabled:` so a
// disabled button never lights up.

export type BtnKind = "primary" | "secondary" | "ghost" | "danger" | "dangerSolid";
export type BtnSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex items-center justify-center rounded-md transition-colors duration-150 cursor-pointer " +
  "disabled:opacity-40 disabled:cursor-default";
const HOVER_TINT = "enabled:hover:bg-black/[0.06] dark:enabled:hover:bg-white/[0.07]";

const KIND: Record<BtnKind, string> = {
  primary: "text-white bg-blue-600 enabled:hover:bg-blue-500",
  secondary: `border border-idemora-border text-idemora-text-normal ${HOVER_TINT}`,
  ghost:
    "text-[color:var(--idemora-text-muted)] enabled:hover:text-[color:var(--idemora-text-normal)] " + HOVER_TINT,
  danger: "border border-red-500/50 text-red-600 dark:text-red-400 enabled:hover:bg-red-500/10",
  dangerSolid: "text-white bg-red-600 enabled:hover:bg-red-500",
};

const SIZE: Record<BtnSize, string> = {
  sm: "px-2.5 py-1 text-xs",
  md: "px-3 py-1.5 text-sm",
  lg: "px-4 py-2 text-sm",
};

/** The class string of a dialog button. */
export function btn(kind: BtnKind, size: BtnSize = "md"): string {
  return `${BASE} ${SIZE[size]} ${KIND[kind]}`;
}

/** Hover tint for a row or card that has no theme background of its own. */
export const ROW_HOVER = "hover:bg-black/[0.06] dark:hover:bg-white/[0.07]";

/** A full-width choice row that is a button (the team picker). */
export const ROW_BUTTON =
  "w-full flex items-center justify-between rounded-md border border-idemora-border px-3 py-2 text-sm " +
  "text-idemora-text-normal cursor-pointer transition-colors duration-150 " +
  "enabled:hover:bg-black/[0.06] dark:enabled:hover:bg-white/[0.07] disabled:opacity-40 disabled:cursor-default";

/** A small round icon button (remove person, remove pill). */
export const ICON_BTN =
  "shrink-0 h-7 w-7 inline-flex items-center justify-center rounded-md cursor-pointer transition-colors duration-150 " +
  "text-[color:var(--idemora-text-muted)] enabled:hover:text-[color:var(--idemora-text-normal)] " +
  "enabled:hover:bg-black/[0.08] dark:enabled:hover:bg-white/[0.1] disabled:opacity-40 disabled:cursor-default";

export const ICON_BTN_SM =
  "shrink-0 h-4 w-4 inline-flex items-center justify-center rounded-full cursor-pointer transition-colors duration-150 " +
  "text-[color:var(--idemora-text-muted)] hover:text-[color:var(--idemora-text-normal)] " +
  "hover:bg-black/[0.1] dark:hover:bg-white/[0.12]";

/** Text input. The focus state is a ring, because focus:border cannot beat the theme border. */
export const INPUT =
  "flex-1 min-w-0 px-3 py-2 rounded-md text-sm bg-idemora-bg-secondary border border-idemora-border " +
  "text-idemora-text-normal outline-none focus:ring-1 focus:ring-blue-500/60";

/** A bordered panel (confirmations, the changes list). No hover. */
export const PANEL = "rounded-md border border-idemora-border bg-idemora-bg-secondary p-3";

export const SECTION_LABEL = "text-xs font-medium text-idemora-text-muted";

export type ChipTone = "neutral" | "good" | "warn" | "info" | "danger";

const CHIP_BASE = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs leading-4 whitespace-nowrap";
const CHIP: Record<ChipTone, string> = {
  neutral: "border-idemora-border text-idemora-text-muted",
  good: "border-green-600/30 bg-green-500/10 text-green-700 dark:text-green-400",
  warn: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  info: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  danger: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400",
};

export function chip(tone: ChipTone): string {
  return `${CHIP_BASE} ${CHIP[tone]}`;
}

/** The amber callout for the secrets warning. */
export const WARNING_BOX =
  "rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed " +
  "text-amber-700 dark:text-amber-300";

/** A grouped list: rounded card, hairline dividers between rows (rows carry their own padding). */
export const CARD =
  "rounded-xl border border-idemora-border overflow-hidden divide-y divide-black/10 dark:divide-white/10";

/** One row of a grouped list. */
export const CARD_ROW = `flex items-center gap-3 px-3 py-2 ${ROW_HOVER}`;

/** An on/off switch (Teams). The knob is SWITCH_KNOB inside it. */
export function switchClass(on: boolean): string {
  return (
    "relative shrink-0 h-6 w-10 rounded-full transition-colors duration-150 cursor-pointer " +
    "disabled:opacity-40 disabled:cursor-default focus-visible:ring-2 focus-visible:ring-blue-500/60 " +
    (on
      ? "bg-blue-600 enabled:hover:bg-blue-500"
      : "bg-black/20 dark:bg-white/25 enabled:hover:bg-black/30 dark:enabled:hover:bg-white/35")
  );
}

export function switchKnob(on: boolean): string {
  return (
    "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 " +
    (on ? "translate-x-4" : "translate-x-0")
  );
}

/** The dialog card: a column that never grows past the window, so its middle scrolls. */
export const DIALOG_CARD =
  "w-[520px] max-w-[calc(100vw-2rem)] max-h-[88vh] flex flex-col rounded-xl bg-idemora-bg-primary " +
  "border border-idemora-border shadow-2xl overflow-hidden select-text";
export const DIALOG_HEADER = "shrink-0 px-6 pt-5 pb-3 border-b border-idemora-border";
export const DIALOG_BODY = "flex-1 min-h-0 overflow-y-auto px-6 py-4";
export const DIALOG_FOOTER = "shrink-0 flex items-center justify-end gap-2 px-6 py-3 border-t border-idemora-border";

/** A tappable row that opens another screen (Review changes). */
export const ROW_ACTION =
  "flex w-full items-center gap-3 px-3 py-2.5 text-left cursor-pointer transition-colors duration-150 " +
  "enabled:hover:bg-black/[0.06] dark:enabled:hover:bg-white/[0.07] disabled:opacity-40 disabled:cursor-default";

/** A blue note box (the "no base" explanation). */
export const INFO_BOX =
  "rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs leading-relaxed " +
  "text-blue-800 dark:text-blue-200";

/** Two-option segmented control (keep the copy's version / take the source's). */
export const SEGMENT_BOX = "inline-flex rounded-md border border-idemora-border overflow-hidden text-xs";
export function segmentClass(active: boolean): string {
  return (
    "px-2.5 py-1 cursor-pointer transition-colors duration-150 disabled:cursor-default disabled:opacity-40 " +
    (active
      ? "bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300"
      : "text-[color:var(--idemora-text-muted)] enabled:hover:bg-black/[0.06] dark:enabled:hover:bg-white/[0.07]")
  );
}

/** The card of an already-shared note: a fixed height, so the Review changes screen slides in over
 *  the same window instead of resizing it. */
export const DIALOG_CARD_FIXED = `${DIALOG_CARD} h-[min(680px,88vh)]`;

/** One screen of the sliding stack inside the fixed card. */
export const PANE =
  "absolute inset-0 flex flex-col transition-[transform,opacity] duration-[260ms] ease-out motion-reduce:transition-none";
