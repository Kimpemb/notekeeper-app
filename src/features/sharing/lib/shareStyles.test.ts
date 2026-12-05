// src/features/sharing/lib/shareStyles.test.ts
import { describe, expect, it } from "vitest";
import { btn, chip, CARD, CARD_ROW, ICON_BTN, ICON_BTN_SM, INPUT, ROW_ACTION, ROW_BUTTON, SEGMENT_BOX, segmentClass, switchClass, type BtnKind } from "@/features/sharing/lib/shareStyles";

const KINDS: BtnKind[] = ["primary", "secondary", "ghost", "danger", "dangerSolid"];

describe("share styles: theme classes never sit beside a hover of the same property (F137)", () => {
  const all = [
    ...KINDS.map((k) => btn(k)),
    ROW_BUTTON,
    ICON_BTN,
    ICON_BTN_SM,
    chip("neutral"),
    INPUT,
    CARD,
    CARD_ROW,
    switchClass(true),
    switchClass(false),
    ROW_ACTION,
    SEGMENT_BOX,
    segmentClass(true),
    segmentClass(false),
  ];
  it("no theme background beside a hover background", () => {
    for (const s of all) {
      if (/\bbg-idemora-/.test(s)) expect(s).not.toMatch(/hover:bg-/);
    }
  });
  it("no theme text colour beside a hover text colour", () => {
    for (const s of all) {
      if (/\btext-idemora-/.test(s)) expect(s).not.toMatch(/hover:text-/);
    }
  });
  it("no theme border beside a hover or focus border", () => {
    for (const s of all) {
      if (/\bborder-idemora-/.test(s)) expect(s).not.toMatch(/(hover|focus):border-/);
    }
  });
  it("every button hover is guarded by enabled:", () => {
    for (const k of KINDS) {
      const hovers = btn(k).split(" ").filter((c) => c.includes("hover:"));
      for (const h of hovers) expect(h).toContain("enabled:");
    }
  });
  it("a size never repeats padding from the kind", () => {
    for (const k of KINDS) expect(btn(k, "sm").match(/\bpx-/g)?.length).toBe(1);
  });
});
