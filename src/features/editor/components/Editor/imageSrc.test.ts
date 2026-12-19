// src/features/editor/components/Editor/imageSrc.test.ts
import { describe, it, expect } from "vitest";
import { isDirectImageSrc } from "./imageSrc";

describe("isDirectImageSrc", () => {
  it("accepts web, data and blob sources", () => {
    expect(isDirectImageSrc("https://upload.wikimedia.org/a.png?x=1")).toBe(true);
    expect(isDirectImageSrc("HTTP://example.com/a.png")).toBe(true);
    expect(isDirectImageSrc("data:image/png;base64,AAAA")).toBe(true);
    expect(isDirectImageSrc("blob:abc")).toBe(true);
  });

  it("rejects local file paths", () => {
    expect(isDirectImageSrc("C:\\Users\\Joshua\\attachments\\a.png")).toBe(false);
    expect(isDirectImageSrc("/home/u/a.png")).toBe(false);
    expect(isDirectImageSrc("")).toBe(false);
  });
});
