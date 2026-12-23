import { describe, it, expect } from "vitest";
import { fitToTarget } from "./placement";

const item = { type: "listItem", attrs: { blockId: "i" }, content: [{ type: "paragraph" }] };
const doc = { type: "doc", content: [{ type: "bulletList", attrs: { blockId: "l" }, content: [item] }] };

describe("fitToTarget", () => {
  it("refuses a heading next to a list item", () => {
    expect(fitToTarget(doc, "i", [{ type: "heading" }])).toHaveProperty("error");
  });
  it("unwraps a list of the same kind into items", () => {
    expect(fitToTarget(doc, "i", [{ type: "bulletList", content: [item] }])).toEqual({ nodes: [item] });
  });
  it("leaves a heading next to the whole list alone", () => {
    expect(fitToTarget(doc, "l", [{ type: "heading" }])).toEqual({ nodes: [{ type: "heading" }] });
  });
});
