// src/features/ai/lib/save/mathDelimiters.test.ts
import { describe, it, expect } from "vitest";
import { normaliseMathDelimiters } from "./mathDelimiters";

const isMath = (s: string) => s.includes('data-type="inline-math"');

describe("normaliseMathDelimiters: bare $...$", () => {
  it("leaves two prices in one paragraph as plain text", () => {
    const md = "for $200 million. [[5]](https://x.org/a#cite_note-5) Rogan renewed for an estimated $250 million, but";
    expect(normaliseMathDelimiters(md)).toBe(md);
  });

  it("leaves 'costs $5 and $10' alone", () => {
    const md = "It costs $5 and then $10 more.";
    expect(normaliseMathDelimiters(md)).toBe(md);
  });

  it("leaves a price followed by a parenthesised price alone", () => {
    const md = "Pay $5, ($10 later)";
    expect(normaliseMathDelimiters(md)).toBe(md);
  });

  it("still converts real inline math", () => {
    expect(isMath(normaliseMathDelimiters("Let $x^2 + y^2$ be the sum."))).toBe(true);
    expect(isMath(normaliseMathDelimiters("Single symbol $x$ here."))).toBe(true);
  });

  it("still converts $$block$$ math", () => {
    expect(normaliseMathDelimiters("$$a+b$$")).toContain('data-type="block-math"');
  });

  it("does not convert an escaped dollar", () => {
    const md = "Price \\$5 and \\$6";
    expect(isMath(normaliseMathDelimiters(md))).toBe(false);
  });
});
